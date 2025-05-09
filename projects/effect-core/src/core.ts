import {
    taskQueue,
    currentTaskRef,
    awaitingContinuations,
    clearSchedulerState as clearSchedulerStateInternal,
    TaskEntry
} from './scheduler';

const EffectMark = Symbol('effect-mark');

/**
 * Special symbol yielded by `handle` when an effect handler is invoked
 * but doesn't call `resume` synchronously (e.g., for async simulation like AWAIT_EFFECT).
 * This signals the scheduler to pause the current computation path.
 */
export const EFFECT_PAUSE = Symbol("EFFECT_HANDLED_AWAITING_RESUME");

export type ResumeFn<R = any> = (valueToResumeWith?: R) => void;
export type HandlerFn<P extends any[] = any[], R = any> = (resume: ResumeFn<R>, ...payloads: P) => void;
// Effect types are symbols, ensuring uniqueness and allowing for string-based creation via Symbol.for()
export type Handler = Record<symbol, HandlerFn<any[], any>>;

export interface EffectSignal<P extends any[] = any[]> {
    [EffectMark]: true;
    type: symbol;
    payloads: P;
}

export function isEffect(o: any): o is EffectSignal {
    return o && typeof o === 'object' && o[EffectMark] === true;
}

// A computation is a generator function that can yield effects or other values.
export type Computation<TResult = any, TYield = EffectSignal | any, TNext = any> =
    () => Generator<TYield, TResult, TNext>;

/**
 * Creates an effect signal.
 * @param type Name of the effect. If a string, Symbol.for(type) is used to create/retrieve the symbol.
 * @param payloads Payloads for the effect.
 */
export function raise<P extends any[]>(type: string | symbol, ...payloads: P): EffectSignal<P> {
    const effectTypeSymbol = typeof type === 'string' ? Symbol.for(type) : type;
    return {[EffectMark]: true, type: effectTypeSymbol, payloads};
}

/**
 * Handles effects raised by a computation.
 * @param computationGenFunc The generator function representing the computation.
 * @param handler An object mapping effect types (symbols) to handler functions.
 */
export function* handle<TResult>(
    computationGenFunc: Computation<TResult>,
    handler: Handler
): Generator<EffectSignal | typeof EFFECT_PAUSE | any, TResult, any> {
    const gen = computationGenFunc();
    const oldCurrentTask = currentTaskRef.current; // Save outer task context
    currentTaskRef.current = gen; // Set current task for this handle scope

    let lastValue: any = undefined; // Value to send to gen.next()

    try {
        while (true) {
            const result = gen.next(lastValue);

            if (result.done) {
                return result.value as TResult;
            }

            const yieldedValue = result.value;

            if (isEffect(yieldedValue)) {
                const effectSignal = yieldedValue;
                const effectHandlerFn = handler[effectSignal.type];

                if (effectHandlerFn) {
                    let wasResumed = false;
                    let resumedValue: any;

                    const resumeContinuation: ResumeFn = (valueToGen?: any) => {
                        if (wasResumed) {
                            console.warn(`[EFFECT CORE] Resume called multiple times for effect type "${String(effectSignal.type)}". Ignoring.`);
                            return;
                        }
                        wasResumed = true;
                        resumedValue = valueToGen;
                    };

                    // Ensure currentTaskRef.current is this generator (`gen`) when handler is called
                    const taskForHandler: any = currentTaskRef.current;
                    currentTaskRef.current = gen;
                    effectHandlerFn(resumeContinuation, ...effectSignal.payloads);
                    currentTaskRef.current = taskForHandler; // Restore after handler call

                    if (wasResumed) {
                        lastValue = resumedValue; // Next iteration will send this to `gen`
                    } else {
                        // Handler didn't call resume (e.g., AWAIT_EFFECT). Pause this generator.
                        // `handle` yields EFFECT_PAUSE. `run` (or an outer `handle`) will see this.
                        // When this `handle` generator is resumed, the value it's resumed with becomes `lastValue`.
                        lastValue = yield EFFECT_PAUSE;
                    }
                } else {
                    // Effect not handled at this level. Propagate upwards.
                    lastValue = yield effectSignal;
                }
            } else {
                // Not an effect signal (e.g. raw yield for runGenerator). Propagate upwards.
                lastValue = yield yieldedValue;
            }
        }
    } finally {
        currentTaskRef.current = oldCurrentTask; // Restore outer task context when this handle scope exits
    }
}

/**
 * Runs the root computation and manages the scheduler.
 * @param rootComputationGenFunc The main generator function to execute.
 * @returns A Promise that resolves with the result of the computation or rejects on error/unhandled effect.
 */
export function run<TResult>(
    rootComputationGenFunc: Computation<TResult>
): Promise<TResult> {
    return new Promise<TResult>((resolve, reject) => {
        const rootGen = rootComputationGenFunc();
        taskQueue.push({
            gen: rootGen,
            nextValue: undefined,
            isRoot: true,
            resolveRoot: resolve,
            rejectRoot: reject
        });

        // Main scheduler loop
        while (taskQueue.length > 0) {
            const taskEntry = taskQueue.shift();
            if (!taskEntry) continue;

            const {gen, nextValue, isRoot, resolveRoot, rejectRoot} = taskEntry;

            currentTaskRef.current = gen; // Set current task for effects like AWAIT_EFFECT

            let result;
            try {
                result = gen.next(nextValue);
            } catch (e) { // Catch JavaScript errors thrown directly from generator's code
                currentTaskRef.current = null; // Clear before potential rejection
                if (isRoot && rejectRoot) {
                    rejectRoot(e);
                    clearSchedulerStateInternal();
                    return;
                } else {
                    console.error("[EFFECT CORE] Uncaught JS error in forked/non-root task:", e);
                    // This task has crashed. If it was awaited, its AWAKE_EFFECT should carry an error.
                }
                continue; // Move to the next task in the queue
            }

            if (result.done) {
                if (isRoot && resolveRoot) {
                    resolveRoot(result.value);
                    clearSchedulerStateInternal();
                    return; // Root computation finished, exit scheduler.
                }
                // Non-root task finished. Its result should have been communicated (e.g., via AWAKE_EFFECT).
            } else {
                const yieldedValue = result.value;

                if (yieldedValue === EFFECT_PAUSE) {
                    // Task is legitimately paused by a handler (e.g. AWAIT_EFFECT).
                    // It will be re-added to taskQueue by the effect that resumes it (e.g. AWAKE_EFFECT).
                } else if (isEffect(yieldedValue)) {
                    // An unhandled effect reached the top (`run`). This is a runtime error.
                    const error = new Error(`[EFFECT CORE] Unhandled effect: ${String(yieldedValue.type)} payloads: ${JSON.stringify(yieldedValue.payloads)}`);
                    if (isRoot && rejectRoot) {
                        rejectRoot(error);
                        clearSchedulerStateInternal();
                        return;
                    } else {
                        console.error(error); // Unhandled effect in a forked task.
                    }
                } else {
                    // A raw value was yielded to `run`. This is unexpected for the main runner.
                    const error = new Error(`[EFFECT CORE] Computation yielded unexpected raw value to 'run': ${yieldedValue}`);
                    if (isRoot && rejectRoot) {
                        rejectRoot(error);
                        clearSchedulerStateInternal();
                        return;
                    } else {
                        console.error(error);
                    }
                }
            }
        }
        // If taskQueue is empty and the root promise is not settled, it implies a deadlock
        // or all tasks are legitimately paused waiting for external events not bridgeable by this system.
        // The promise will remain pending.
    });
}

// Export clearSchedulerState for external use, e.g., in tests between runs.
export const clearSchedulerState = clearSchedulerStateInternal;
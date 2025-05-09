// File: asynchronous.ts
import { Handler, ResumeFn, raise as coreRaise, Computation, EffectSignal, EFFECT_PAUSE } from './core';
import { taskQueue, currentTaskRef, awaitingContinuations } from './scheduler';

// Effect Type Symbols for Asynchronous Operations
export const ASYNC_EFFECT = Symbol.for('effect:async:async');       // Launch a task, returns a promiseId.
export const AWAIT_EFFECT = Symbol.for('effect:async:await');       // Pause current task until promiseId resolves/rejects.
export const AWAKE_EFFECT = Symbol.for('effect:async:awake');       // Internal effect: signals a promiseId has completed.
export const BLOCK_EFFECT = Symbol.for('effect:async:block');       // Run task, block current fiber, return result.
export const FIRE_FORGET_EFFECT = Symbol.for('effect:async:fireAndForget'); // Launch task, no promiseId, no await.

// Helper raise functions for asynchronous effects
export function asyncEffect<TResult>(taskFnToRun: Computation<TResult>) {
    return coreRaise(ASYNC_EFFECT, taskFnToRun);
}
export function awaitEffect(promiseId: symbol) {
    return coreRaise(AWAIT_EFFECT, promiseId);
}
// AWAKE_EFFECT is typically internal, used by ASYNC_EFFECT and BLOCK_EFFECT wrappers.
function awakeEffect(promiseId: symbol, value: any, status: 'resolve' | 'reject') {
    return coreRaise(AWAKE_EFFECT, promiseId, value, status);
}
export function blockEffect<TResult>(taskFnToRun: Computation<TResult>) {
    return coreRaise(BLOCK_EFFECT, taskFnToRun);
}
export function fireAndForgetEffect<TResult>(taskFnToRun: Computation<TResult>) {
    return coreRaise(FIRE_FORGET_EFFECT, taskFnToRun);
}

export const asynchronousHandlers: Handler = {
    [ASYNC_EFFECT]: (
        resumeAsyncEffectCall: ResumeFn<symbol>, // Resumes `yield asyncEffect(...)` with promiseId
        taskFnToRun: Computation<any>
    ) => {
        const promiseId = Symbol('async_promise_id');

        const wrapperTaskFn = function*() { // This generator runs the user's task
            let result;
            let errored = false;
            try {
                result = yield* taskFnToRun();
            } catch (e) {
                result = e;
                errored = true;
            }
            // Signal completion by "awaking" the promiseId
            yield awakeEffect(promiseId, result, errored ? 'reject' : 'resolve');
        };

        taskQueue.push({ gen: wrapperTaskFn(), nextValue: undefined });
        resumeAsyncEffectCall(promiseId); // Immediately resume the caller of ASYNC_EFFECT with the promiseId
    },

    [AWAIT_EFFECT]: (
        resumeAwaitEffectCall: ResumeFn<any>, // Resumes `yield awaitEffect(...)` with the result
        promiseId: symbol
    ) => {
        if (!currentTaskRef.current) {
            console.error("[EFFECT ASYNC] AWAIT_EFFECT called outside of a managed task context.");
            // Resume with error to avoid hanging, though this indicates a misuse.
            resumeAwaitEffectCall(new Error("AWAIT_EFFECT context error: current task is null."));
            return;
        }
        // Check if already awaiting (simple overwrite, could be enhanced for multiple awaiters)
        if (awaitingContinuations.has(promiseId)) {
            console.warn(`[EFFECT ASYNC] Multiple awaiters for promiseId ${String(promiseId)}. Behavior for multiple awaiters can be refined.`);
        }
        awaitingContinuations.set(promiseId, {
            waitingGen: currentTaskRef.current,    // The generator that is now paused
            resumeCallback: resumeAwaitEffectCall, // The function to call to resume it with a value
        });
        // CRUCIAL: DO NOT CALL resumeAwaitEffectCall here.
        // This leaves `wasResumed = false` in `handle`, causing `handle` to yield `EFFECT_PAUSE`.
        // The current generator (currentTaskRef.current) is thus paused.
    },

    [AWAKE_EFFECT]: (
        resumeAwakeEffectCallItself: ResumeFn<void>, // Resumes `yield awakeEffect(...)`
        promiseId: symbol,
        value: any, // The result or error from the completed async task
        status: 'resolve' | 'reject' // Indicates if 'value' is a resolution or rejection
    ) => {
        if (awaitingContinuations.has(promiseId)) {
            const { waitingGen, resumeCallback } = awaitingContinuations.get(promiseId)!;
            awaitingContinuations.delete(promiseId); // Consume the awaiter

            // resumeCallback is the `resumeAwaitEffectCall` (or similar for BLOCK_EFFECT)
            // This will "send" the `value` to the `yield awaitEffect(...)` expression.
            resumeCallback(value);

            // Add the now-unblocked (awakened) generator back to the task queue to continue its execution.
            // The `value` is passed as `nextValue` so `gen.next(value)` is called by the scheduler.
            // This is consistent with how `handle` sets `lastValue = resumedValue`.
            taskQueue.push({ gen: waitingGen, nextValue: value });
        } else {
            // No one was awaiting this promiseId, or it was already awakened. This can be normal.
            // console.warn(`[EFFECT ASYNC] AWAKE_EFFECT for promiseId "${String(promiseId)}" had no active awaiter.`);
        }
        resumeAwakeEffectCallItself(); // The `yield awakeEffect(...)` line itself completes.
    },

    [BLOCK_EFFECT]: (
        resumeBlockEffectCall: ResumeFn<any>, // Resumes `yield blockEffect(...)` with the result
        taskFnToBlockOn: Computation<any>
    ) => {
        const internalPromiseId = Symbol('block_internal_promise_id');

        if (!currentTaskRef.current) {
            console.error("[EFFECT ASYNC] BLOCK_EFFECT called outside of a managed task context.");
            resumeBlockEffectCall(new Error("BLOCK_EFFECT context error: current task is null."));
            return;
        }

        // Store the continuation for the original `blockEffect` call.
        // This `resumeBlockEffectCall` will be invoked when the internal task completes.
        awaitingContinuations.set(internalPromiseId, {
            waitingGen: currentTaskRef.current, // The generator that called `blockEffect`
            resumeCallback: resumeBlockEffectCall, // This function resumes `yield blockEffect(...)`
        });

        // Wrapper task to run the user's computation and then "awake" the internal promise.
        const wrapperTaskFn = function*() {
            let result;
            let errored = false;
            try {
                result = yield* taskFnToBlockOn();
            } catch (e) {
                result = e;
                errored = true;
            }
            // This AWAKE_EFFECT will be handled by the AWAKE_EFFECT handler above.
            // It will find `internalPromiseId`, call its `resumeCallback` (which is `resumeBlockEffectCall(result)`),
            // and add the original `blockEffect` generator back to the taskQueue.
            yield awakeEffect(internalPromiseId, result, errored ? 'reject' : 'resolve');
        };

        taskQueue.push({ gen: wrapperTaskFn(), nextValue: undefined });

        // CRUCIAL: DO NOT CALL resumeBlockEffectCall here.
        // This pauses the generator that called `blockEffect` until `wrapperTaskFn` completes
        // and triggers the AWAKE_EFFECT for `internalPromiseId`.
    },

    [FIRE_FORGET_EFFECT]: (
        resumeFireForgetEffectCall: ResumeFn<void>, // Resumes `yield fireAndForgetEffect(...)`
        taskFnToRun: Computation<any>
    ) => {
        const wrapperTaskFn = function*() {
            try {
                yield* taskFnToRun();
            } catch (e) {
                console.error("[EFFECT ASYNC] Error in fire-and-forget task:", e);
            }
        };
        taskQueue.push({ gen: wrapperTaskFn(), nextValue: undefined });
        resumeFireForgetEffectCall(); // The `fireAndForgetEffect` call itself completes immediately.
    }
};
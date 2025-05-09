// File: main.ts (Example Usage)
import { run, handle, raise, clearSchedulerState, Computation, Handler, EFFECT_PAUSE, EffectSignal, isEffect, ResumeFn } from '@valkyrie-language/effect-system';
import { consoleHandlers, logEffect, errorEffect } from 'effect-example/effect-system';
import {
    asynchronousHandlers,
    asyncEffect,
    awaitEffect,
    blockEffect,
    fireAndForgetEffect
} from '@valkyrie-language/effect-system/asynchronous';
import {
    controlFlowHandlers, // Currently empty
    YIELD_EFFECT,        // Symbol for yield effect
    runGenerator,
    yieldEffect as originalYieldEffect, // Renamed for clarity
    breakEffect,
    continueEffect
} from '@valkyrie-language/effect-system/control-flow';

// --- Example: State Handler (can be in its own file e.g., state.ts) ---
const GET_STATE_EFFECT = Symbol.for('effect:example:state:get');
const SET_STATE_EFFECT = Symbol.for('effect:example:state:set');

function getStateEffect<S>() { return raise(GET_STATE_EFFECT); } // Type S inferred by usage
function setStateEffect<S>(newState: S) { return raise(SET_STATE_EFFECT, newState); }

function exampleStateHandler<S>(initialState: S): Handler {
    let S_val = initialState; // Closure for state
    return {
        [GET_STATE_EFFECT]: (resume: ResumeFn<S>) => {
            resume(S_val);
        },
        [SET_STATE_EFFECT]: (resume: ResumeFn<void>, newState: S) => {
            S_val = newState;
            resume();
        },
    };
}

// --- Combine Common Handlers ---
const commonHandlers: Handler = {
    ...consoleHandlers,
    ...asynchronousHandlers,
    ...controlFlowHandlers, // controlFlowHandlers is empty, YIELD_EFFECT handled by runGenerator
};

// --- Test Programs ---

function* stateTestProgram(): Computation<number> {
    yield setStateEffect(10);
    yield logEffect('Counter set to 10');
    const currentCount: number = yield getStateEffect();
    yield setStateEffect(currentCount + 5);
    return yield getStateEffect<number>();
}

function* asyncFeaturesTestProgram(): Computation<string> {
    yield logEffect('Async Features Test Program Started.');

    yield logEffect('Testing BLOCK_EFFECT...');
    const blockedResult: string = yield blockEffect(function*() {
        yield logEffect('[Inside Block] Task started.');
        yield fireAndForgetEffect(function*() {
            yield logEffect('[Inside Block -> FireForget] Background log from block.');
        });
        yield logEffect('[Inside Block] Task finishing...');
        return "Result from blocked task";
    });
    yield logEffect(`BLOCK_EFFECT completed. Result: ${blockedResult}`);

    yield logEffect('Testing ASYNC_EFFECT & AWAIT_EFFECT...');
    const promiseId1 = yield asyncEffect(function*() {
        yield logEffect('[Async 1] Task started.');
        return "Result from async task 1";
    });
    yield logEffect(`asyncEffect for Task 1 returned promiseId: ${String(promiseId1).slice(0,15)}...`);

    const promiseId2 = yield asyncEffect(function*() {
        yield logEffect('[Async 2] Task started. This will run concurrently in scheduler.');
        return "Result from async task 2";
    });

    yield logEffect('Awaiting async task 1...');
    const result1: string = yield awaitEffect(promiseId1);
    yield logEffect(`Async task 1 awaited. Result: ${result1}`);

    yield logEffect('Awaiting async task 2...');
    const result2: string = yield awaitEffect(promiseId2);
    yield logEffect(`Async task 2 awaited. Result: ${result2}`);

    yield logEffect('Testing FIRE_FORGET_EFFECT...');
    yield fireAndForgetEffect(function*() {
        yield logEffect('[FireForget] This task runs and exits. No one awaits it.');
        let s=0; for(let i=0;i<100000;i++) s+=Math.sqrt(i); // Simulate some work
        yield logEffect('[FireForget] Task finished.');
    });
    yield logEffect('fireAndForgetEffect was called. Main flow continues.');

    return "Async Features Tests Done";
}

function* numberEmitterForRunGenerator(): Computation<string, EffectSignal | number> {
    yield logEffect('Number emitter (for runGenerator) starting');
    const externalVal1: string = yield originalYieldEffect(100); // Yields 100 out, gets string back
    yield logEffect(`Number emitter received from outside: ${externalVal1}`);
    const externalVal2: string = yield originalYieldEffect(200);
    yield logEffect(`Number emitter received from outside: ${externalVal2}`);
    return "EmitterFinished";
}

// --- Main Execution ---
async function executeAllTests() {
    console.log("--- Running State Test Program ---");
    try {
        const stateHandlers = exampleStateHandler(0);
        const counterResult = await run(() => handle(stateTestProgram(), { ...commonHandlers, ...stateHandlers }));
        console.log(`State test final count: ${counterResult}`); // Expected: 15
    } catch (e) {
        console.error("State test failed:", e);
    }
    clearSchedulerState();

    console.log("\n--- Running Async Features Test Program ---");
    try {
        const asyncTestResult = await run(() => handle(asyncFeaturesTestProgram(), commonHandlers));
        console.log(`Async features test finished with: ${asyncTestResult}`);
    } catch (e) {
        console.error("Async features test failed:", e);
    }
    clearSchedulerState();

    console.log("\n--- Running Generator (runGenerator) Test Program ---");
    // `runGenerator` itself is a generator. If it or its computation uses async effects
    // that pause (yield EFFECT_PAUSE), then `runGenerator` must be driven by the main `run` scheduler.
    const runGeneratorTask = function*() {
        yield logEffect("Starting runGenerator via main scheduler...");
        // The computation for runGenerator might use effects handled by commonHandlers (e.g., logEffect)
        const gen = runGenerator(numberEmitterForRunGenerator, commonHandlers);

        let nextValForComputation: any = "Initial value from runner";
        let iterResult = gen.next(nextValForComputation);

        while (!iterResult.done) {
            const yieldedFromGenRunner = iterResult.value;

            if (yieldedFromGenRunner === EFFECT_PAUSE) {
                yield logEffect(`runGenerator itself paused (due to its computation pausing). Propagating pause.`);
                nextValForComputation = yield EFFECT_PAUSE; // Propagate pause to main scheduler
                yield logEffect(`runGenerator resumed by scheduler with: ${nextValForComputation}`);
            } else if (isEffect(yieldedFromGenRunner)) {
                // An effect bubbled out of runGenerator (e.g., unhandled by commonHandlers inside runGenerator's scope)
                yield logEffect(`runGenerator yielded an effect: ${String(yieldedFromGenRunner.type)}. Re-yielding to main handler.`);
                nextValForComputation = yield yieldedFromGenRunner; // Let main `run`'s handler deal with it
            } else {
                // This is a value yielded by `originalYieldEffect` from the computation
                yield logEffect(`[runGenerator MAIN LOOP] Value yielded from computation: ${yieldedFromGenRunner}`);
                nextValForComputation = `Runner echoing ${yieldedFromGenRunner}`; // Send new value back
            }
            iterResult = gen.next(nextValForComputation);
        }
        yield logEffect(`runGenerator finished. Final result from computation: ${iterResult.value}`);
        return iterResult.value; // Final result from runGenerator's computation
    };

    try {
        // `runGeneratorTask` is run by the main `run`, and its effects are handled by `commonHandlers`.
        const finalGenRunResult = await run(() => handle(runGeneratorTask, commonHandlers));
        console.log("runGenerator test completed with final result from its computation:", finalGenRunResult);
    } catch (e) {
        console.error("runGenerator test failed:", e);
    }
    clearSchedulerState();

    console.log("\n--- Testing Unhandled Effect Rejection ---");
    try {
        await run(function*() {
            yield logEffect("This log should appear before unhandled effect.");
            yield raise("THIS_EFFECT_IS_NOT_HANDLED", "some payload");
            return "Should not reach here if unhandled effect works";
        }); // No handler for "THIS_EFFECT_IS_NOT_HANDLED" provided to this run
        console.error("ERROR: Unhandled effect test did not reject as expected.");
    } catch (e: any) {
        if (e.message && e.message.includes("Unhandled effect: Symbol(THIS_EFFECT_IS_NOT_HANDLED)")) {
            console.log("SUCCESS: Unhandled effect test correctly rejected:", e.message);
        } else {
            console.error("ERROR: Unhandled effect test rejected with an unexpected error:", e);
        }
    }
    clearSchedulerState();

    console.log("\n--- Testing Lambda/Closure in Handlers (Configurable Handler) ---");
    function createConfigurableHandler(prefix: string): { handler: Handler, effectType: symbol } {
        let callCount = 0; // Closure variable
        const DYNAMIC_LOG_EFFECT = Symbol.for(`effect:example:configLog:${prefix}`);
        return {
            handler: {
                [DYNAMIC_LOG_EFFECT]: (resume: ResumeFn<number>, message: string) => {
                    callCount++;
                    const logFn = (txt: string) => console.log(txt); // Lambda
                    logFn(`[${prefix} #${callCount}] ${message}`);   // Closure over prefix and callCount
                    resume(callCount); // Resume with the current call count
                }
            },
            effectType: DYNAMIC_LOG_EFFECT
        };
    }
    const myAppConfig = createConfigurableHandler("MY-APP");

    try {
        const finalCount = await run(function*() {
            // Handle with common handlers plus the dynamically created one
            return yield* handle(function*() {
                const c1: number = yield raise(myAppConfig.effectType, "First dynamic log call");
                const c2: number = yield raise(myAppConfig.effectType, "Second dynamic log call");
                return `Final dynamic log count was ${c2} (first was ${c1}).`;
            }, { ...commonHandlers, ...myAppConfig.handler });
        });
        console.log("SUCCESS: Lambda/Closure test completed:", finalCount);
    } catch (e) {
        console.error("ERROR: Lambda/Closure test failed:", e);
    }
    clearSchedulerState();

    console.log("\nAll tests seem to be set up. Output order will vary due to cooperative scheduling.");
}

executeAllTests().catch(e => console.error("Critical error during test execution:", e));
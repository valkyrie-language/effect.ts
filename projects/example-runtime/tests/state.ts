import {
    raise,
    Handler,
    Computation,
    ResumeFn, handle,
    run, clearSchedulerState
} from '@valkyrie-language/effect-system';
import {consoleHandlers, logEffect, errorEffect} from '@/console.js';

// --- Example: State Handler (can be in its own file e.g., state.ts) ---
const GET_STATE_EFFECT = Symbol.for('effect:example:state:get');
const SET_STATE_EFFECT = Symbol.for('effect:example:state:set');

function getStateEffect<S>() {
    return raise(GET_STATE_EFFECT);
}

function setStateEffect<S>(newState: S) {
    return raise(SET_STATE_EFFECT, newState);
}

// --- Test Programs ---

function* stateTestProgram(): Computation<number> {
    yield setStateEffect(10);
    yield logEffect('Counter set to 10');
    const currentCount: number = yield getStateEffect();
    yield setStateEffect(currentCount + 5);
    return yield getStateEffect<number>();
}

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

console.log("--- Running State Test Program ---");
try {
    const stateHandlers = exampleStateHandler(0);
    const counterResult = await run(() => handle(stateTestProgram(), {
        ...consoleHandlers,
        ...stateHandlers
    }));
    console.log(`State test final count: ${counterResult}`); // Expected: 15
} catch (e) {
    console.error("State test failed:", e);
}
clearSchedulerState();


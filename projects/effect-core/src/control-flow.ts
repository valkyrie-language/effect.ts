// File: control-flow.ts
import { Handler, Computation, EffectSignal, EFFECT_PAUSE, isEffect, raise as coreRaise } from './core';

// Effect Type Symbols for Control Flow
export const YIELD_EFFECT = Symbol.for('effect:control:yield');     // For runGenerator-like scenarios.
export const BREAK_EFFECT = Symbol.for('effect:control:break');     // Signals loop break (requires custom loop handler).
export const CONTINUE_EFFECT = Symbol.for('effect:control:continue'); // Signals loop continue (requires custom loop handler).

// Helper raise functions
export function yieldEffect<TVal>(valueToYield: TVal) { // TNext is implied by context
    return coreRaise(YIELD_EFFECT, valueToYield);
}
export function breakEffect() {
    return coreRaise(BREAK_EFFECT);
}
export function continueEffect() {
    return coreRaise(CONTINUE_EFFECT);
}

// `controlFlowHandlers` is often minimal or empty for general use with `run`.
// These effects are typically handled by specialized runners (like `runGenerator`)
// or custom composed handlers (like a `forEachHandler`).
export const controlFlowHandlers: Handler = {
    // No default handler for YIELD_EFFECT, BREAK_EFFECT, CONTINUE_EFFECT here.
    // They are intended to be caught by more specific handlers or runners.
    // If they reach `run` unhandled, they will cause an error.
};

/**
 * A runner for computations that use `yieldEffect` to behave like standard JS generator `yield`.
 * This function itself is a generator and can be run by the main `run` scheduler if its
 * computation uses asynchronous effects that cause `EFFECT_PAUSE`.
 */
export function* runGenerator<TResult, TYield = any, TNext = any>(
    computationGenFunc: Computation<TResult, EffectSignal | TYield, TNext>,
    baseHandler: Handler = {} // Other handlers the computation might need
): Generator<TYield | EffectSignal | typeof EFFECT_PAUSE, TResult, TNext> {

    // `handle` will process effects based on `baseHandler`.
    // YIELD_EFFECT signals should ideally not be in `baseHandler` if `runGenerator`
    // is to intercept them for its special `yield` behavior.
    const effectionGen = handle(computationGenFunc, baseHandler);
    let lastSentValue: any = undefined; // This will be TNext, value sent back into the computation

    while (true) {
        const result = effectionGen.next(lastSentValue);

        if (result.done) {
            return result.value as TResult;
        }

        const yieldedValue = result.value;

        if (yieldedValue === EFFECT_PAUSE) {
            // The computation paused due to an async effect (handled by `baseHandler`).
            // `runGenerator` must propagate this pause. The main `run` scheduler will manage it.
            lastSentValue = yield EFFECT_PAUSE; // Yield PAUSE, expect scheduler to resume `runGenerator`
        } else if (isEffect(yieldedValue) && yieldedValue.type === YIELD_EFFECT) {
            // This is the special `yield` case for `runGenerator`.
            // Yield the payload out of `runGenerator`. The external iterator will receive this.
            lastSentValue = yield yieldedValue.payloads[0] as TYield;
        } else if (isEffect(yieldedValue)) {
            // Another effect (not YIELD_EFFECT) bubbled up, unhandled by `baseHandler`.
            // Propagate it further up. An outer handler or `run` must deal with it.
            lastSentValue = yield yieldedValue;
        } else {
            // A raw value was yielded from `computationGenFunc` (and passed through `handle`).
            // `runGenerator` should also yield it out.
            lastSentValue = yield yieldedValue as TYield;
        }
    }
}
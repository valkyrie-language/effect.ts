// File: console.ts
import { Handler, ResumeFn, raise as coreRaise } from './core';

// Define effect type symbols for console operations
export const LOG_EFFECT = Symbol.for('effect:console:log');
export const ERROR_EFFECT = Symbol.for('effect:console:error');

// Helper functions to raise these specific effects (optional, but good practice for type safety)
export function logEffect(message: string) {
    return coreRaise(LOG_EFFECT, message);
}
export function errorEffect(message: string) {
    return coreRaise(ERROR_EFFECT, message);
}

export const consoleHandlers: Handler = {
    [LOG_EFFECT]: (resume: ResumeFn<void>, message: string) => {
        console.log(`[EFFECT LOG] ${message}`);
        resume();
    },
    [ERROR_EFFECT]: (resume: ResumeFn<void>, message: string) => {
        console.error(`[EFFECT ERROR] ${message}`);
        resume();
    },
};
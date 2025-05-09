import {Handler, ResumeFn} from '@valkyrie-language/effect-system';
import {raise} from "@valkyrie-language/effect-system";

// Define effect type symbols for console operations
export const LOG_EFFECT = Symbol.for('effect:console:log');
export const ERROR_EFFECT = Symbol.for('effect:console:error');

// Helper functions to raise these specific effects (optional, but good practice for type safety)
export function logEffect(message: string) {
    return raise(LOG_EFFECT, message);
}

export function errorEffect(message: string) {
    return raise(ERROR_EFFECT, message);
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
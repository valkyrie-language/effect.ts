import type {EffectSignal, EFFECT_PAUSE, ResumeFn} from './core';

export interface TaskEntry {
    gen: Generator<EffectSignal | typeof EFFECT_PAUSE | any, any, any>;
    nextValue: any; // Value to send to gen.next() on its next run
    isRoot?: boolean;
    resolveRoot?: (value: any) => void;
    rejectRoot?: (error: any) => void;
}

export const taskQueue: TaskEntry[] = [];

// Reference to the generator instance currently being executed by the scheduler or a handler.
export const currentTaskRef: { current: Generator | null } = {
    current: null,
};

// Stores continuations for tasks paused by AWAIT_EFFECT or BLOCK_EFFECT's internal await.
export const awaitingContinuations = new Map<symbol, {
    waitingGen: Generator;
    resumeCallback: ResumeFn; // The resume function for the paused generator
}>();

export function clearSchedulerState() {
    taskQueue.length = 0;
    currentTaskRef.current = null;
    awaitingContinuations.clear();
}
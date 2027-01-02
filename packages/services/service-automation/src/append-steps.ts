// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { StepLogEntry } from './engine.js';

/**
 * Append `added` to `steps`, in order.
 *
 * ⛔ Never `steps.push(...added)`: a spread hands each step over as one argument
 * of the call, every argument takes room on the stack, and V8 throws
 * `Maximum call stack size exceeded` above roughly 120,000. A loop's step list
 * grows with its items (up to `LOOP_MAX_ITERATIONS_CEILING` passes of a body of
 * any size), so the run failed after all of its work was done.
 */
export function appendSteps(steps: StepLogEntry[], added: readonly StepLogEntry[]): void {
    for (const step of added) steps.push(step);
}

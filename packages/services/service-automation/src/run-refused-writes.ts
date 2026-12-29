// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { FlowRefusedWritesSchema, type FlowRefusedWrites } from '@objectstack/spec/automation';
import type { DroppedFieldsEvent } from '@objectstack/spec/data';
import type { StepLogEntry } from './engine.js';
import { dropEventsOf, foldDropEvents } from './run-dropped-fields.js';

/**
 * Fold the refused records a run answers for into one list, an entry per
 * object (`AutomationResult.refusedWrites`).
 *
 * A `create_record` step with a list goes on past a record the platform
 * refuses, so the run can succeed with nothing stored; without this the only
 * trace is the step's own output variable. Every list goes through here: the
 * steps' of a run, a `map` entry's items', a child's credited to the step that
 * awaited it.
 *
 * The counts add up, so a step that ran again counts each time, as `acted`
 * does. `first` is the first refusal of the object that carries one: a refusal
 * with no code (a crashed hook) does not hide the reason of the next.
 *
 * Total, never throwing, for the reason `foldDropEvents` gives: an entry that
 * is not well-typed is skipped, since a host-registered executor's reaches the
 * step unchecked. An entry whose `first` alone is off the shape (a code outside
 * the wire vocabulary) keeps its counts and goes without a reason. No input is
 * mutated. `undefined`, never `[]`, when nothing
 * was refused.
 */
export function foldRefusedWrites(lists: Iterable<unknown>): FlowRefusedWrites[] | undefined {
    const byObject = new Map<string, FlowRefusedWrites>();
    for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (const raw of list) {
            const entry = refusedWritesEntry(raw);
            if (!entry) continue;
            const held = byObject.get(entry.object);
            if (!held) {
                byObject.set(entry.object, entry);
                continue;
            }
            held.total += entry.total;
            held.written += entry.written;
            held.refused += entry.refused;
            if (!held.first && entry.first) held.first = entry.first;
        }
    }
    return byObject.size > 0 ? [...byObject.values()] : undefined;
}

function refusedWritesEntry(raw: unknown): FlowRefusedWrites | undefined {
    const parsed = FlowRefusedWritesSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    return FlowRefusedWritesSchema.safeParse({ ...(raw as object | null), first: undefined }).data;
}

/** What a run's write steps report beside their success, on its terminal answer. */
export interface WriteReports {
    droppedFields?: DroppedFieldsEvent[];
    refusedWrites?: FlowRefusedWrites[];
}

/** {@link WriteReports} of several runs or steps as one; a member is absent when it has nothing to say. */
export function foldWriteReports(reports: readonly WriteReports[]): WriteReports {
    const droppedFields = foldDropEvents(reports.map((r) => r.droppedFields));
    const refusedWrites = foldRefusedWrites(reports.map((r) => r.refusedWrites));
    return { ...(droppedFields ? { droppedFields } : {}), ...(refusedWrites ? { refusedWrites } : {}) };
}

/**
 * The spread every exit applies that answers `success: true` for a run that
 * has ended, a `refused` one included: one rule for both members.
 */
export function withWriteReports(steps: readonly StepLogEntry[]): WriteReports {
    const droppedFields = dropEventsOf(steps);
    const refusedWrites = foldRefusedWrites(steps.map((step) => step.refusedWrites));
    return { ...(droppedFields ? { droppedFields } : {}), ...(refusedWrites ? { refusedWrites } : {}) };
}

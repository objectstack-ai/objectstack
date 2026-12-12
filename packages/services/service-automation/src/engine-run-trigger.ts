// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [#38667] The run trigger: `buildRunTrigger` and `missedRunId`: top-level
// declarations of `engine.ts`, moved out of it whole.
//
// A MOVE, not a redesign: each declaration below is the text it had in
// `engine.ts`, in the same order, comments and docblocks included, unedited
// but for an `export` on a declaration another module now reads. `engine.ts`
// re-exports every name it exported before, so `index.ts` and every module
// that imports `./engine.js` read what they read.

import type { AutomationContext } from '@objectstack/spec/contracts';
import { runOriginOf, runTriggerUserId } from './runtime-identity.js';

/**
 * Build a run's trigger attribution block from its {@link AutomationContext} —
 * **the one place `ExecutionLogEntry.trigger` is constructed** (#7533).
 *
 * It is a chokepoint rather than an object literal per call site because the
 * literal was copied eight times (three on the `execute` path, three on
 * `resume`, one on `failSuspendedRun`, one on `cancelRun`) and every copy
 * populated `type` / `userId` / `object` and silently omitted `recordId`. The
 * field was declared in `ExecutionLogSchema` from the start and never written
 * by anything, so a `record_change` run — the platform's most common kind —
 * could not be correlated back to the record that caused it: "which record
 * provoked this run?" and "which runs did this record provoke?" were both
 * unanswerable from the run log. Eight literals is eight chances to omit the
 * next field too; one function is one.
 *
 * `recordId` is read off `context.record.id` rather than a context field of its
 * own: `record` is the declared carrier of the triggering row
 * ({@link AutomationContext.record}, populated by the record-change trigger's
 * `buildContext`) and `id` is the platform primary key. Empty-string and
 * nullish ids are dropped rather than persisted, mirroring
 * `FlowEvaluation#expandDeclaredLookups`'s guard on the same read — a
 * blank `recordId` would read as an attribution the row does not have.
 *
 * [ADR-0138] A run that began for the guest principal shows it, as
 * `metadata.origin: 'guest'` (`ExecutionLogSchema.trigger.metadata`, the
 * declared home of trigger context beyond the four fields above): such a run
 * names no trigger user, and without it reads as system work that began for
 * no one. Read off the run's context ({@link runOriginOf}), which keeps it
 * through a pause and a decision, so every entry of the run shows it.
 */
export function buildRunTrigger(
    context: AutomationContext | undefined,
): { type: string; userId?: string; object?: string; recordId?: string; metadata?: { origin: 'guest' } } {
    const rawId = (context?.record as Record<string, unknown> | undefined)?.id;
    const recordId =
        typeof rawId === 'string'
            ? rawId || undefined
            : typeof rawId === 'number'
                ? String(rawId)
                : undefined;
    return {
        type: context?.event ?? 'manual',
        // The run's TRIGGER user, which a decision switch (ruling A on
        // `FlowSchema.runAs`) moves out of `userId` and keeps here.
        userId: runTriggerUserId(context),
        object: context?.object,
        recordId,
        ...(runOriginOf(context) ? { metadata: { origin: 'guest' as const } } : {}),
    };
}

/**
 * The run id of a `missed` entry ({@link AutomationEngine.recordMissedRun}):
 * one per (flow, due time), the same on every replica, so a silence two
 * replicas both detect is one history row.
 */
export function missedRunId(flowName: string, dueAt: string): string {
    const ms = Date.parse(dueAt);
    return `run_missed_${flowName}_${Number.isFinite(ms) ? ms : dueAt}`;
}

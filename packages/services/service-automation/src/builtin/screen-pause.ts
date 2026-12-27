// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { AutomationContext } from '@objectstack/spec/contracts';

/**
 * Whether a flat `screen` (no `objectName`) stops the run to be shown — the
 * one rule the executor and the step counter (`readScreenProgress`'s role
 * reading) both ask, so the two cannot count a screen differently. Whether a
 * screen with fields the CALLER already answered still stops is a separate
 * question (#15705, `judgeHeadlessScreen`), asked after this one.
 *
 * - `waitForInput: true` always stops; `waitForInput: false` never does.
 * - With `waitForInput` unset, a screen with fields stops.
 * - With `waitForInput` unset and no fields, a screen that has a title or a
 *   body text stops when a person started the run ({@link runHasPerson}): a
 *   confirmation the author wrote is meant to be read. A run with no person
 *   behind it passes through, so that no unattended run waits for nobody.
 *   A field-less screen with neither text passes through on every run: it
 *   has nothing to show.
 */
export function screenWantsPause(
    config: { fields?: unknown; waitForInput?: unknown; title?: unknown; description?: unknown },
    context: AutomationContext | undefined,
): boolean {
    if (config.waitForInput === true) return true;
    if (config.waitForInput === false) return false;
    if (Array.isArray(config.fields) && config.fields.length > 0) return true;
    return (hasText(config.title) || hasText(config.description)) && runHasPerson(context);
}

/**
 * Whether a person started this run: the trigger door and the action door
 * (REST and MCP `run_action`) start a run with no trigger event, or the
 * trigger door's `'manual'`, which is also what the run log records for one
 * (`buildRunTrigger`). Every unattended start stamps its own event: a record
 * change (`record-*`), a schedule (`'schedule'`), a time-relative sweep
 * (`'time_relative'`), a webhook (`'api'`), a declared `type: 'flow'`
 * endpoint (`'api'` too, `ENDPOINT_RUN_EVENT` in the runtime: the
 * maintainer's ruling A on #43807), and the schedule and sweep also
 * mark `startedBySystem`. A `subflow` / `map` child carries its parent's
 * context, so it answers as its parent does, through a pause too.
 */
export function runHasPerson(context: AutomationContext | undefined): boolean {
    if (context?.startedBySystem === true) return false;
    const event = context?.event;
    return event === undefined || event === 'manual';
}

function hasText(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0;
}

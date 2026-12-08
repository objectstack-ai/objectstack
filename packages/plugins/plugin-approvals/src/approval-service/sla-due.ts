// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// A request's SLA deadline on the wall clock ({@link slaDueAt}), whether its
// escalation counts working time instead ({@link escalationCountsWorkingTime}),
// and the served form of a working calendar's refusal to count the deadline
// ({@link slaDueRefusalOf}). A leaf module: it imports
// nothing from `../approval-service.ts`, which imports what it reads from here.

import type { ApprovalRequestRow } from '@objectstack/spec/contracts';

/**
 * `created_at + escalation.timeoutHours`, when the node declares an SLA on the
 * `wall_clock` clock (the default, and every snapshot stored before
 * `escalation.clock` existed).
 *
 * Wall-clock hours, by construction: the hours are added as elapsed
 * milliseconds, so the deadline does not skip nights, weekends or holidays.
 * This is the one runtime site that turns the declared number into a
 * wall-clock deadline; the sweep and the `sla_due_at` read projection both
 * reach it through {@link ApprovalService.slaDeadline}, and
 * `approval-service-sla-calendar-clock.test.ts` pins the clock (a request
 * opened Friday 17:00 with `timeoutHours: 4` is due Friday 21:00; a 168-hour
 * deadline spans the weekend; a DST transition changes nothing, because the
 * arithmetic is elapsed time, not local calendar time). The same sentence
 * lives in the declaration's `describe` text on `ApprovalEscalationSchema`.
 *
 * A `working_time` escalation has no wall-clock deadline: it answers
 * `undefined` here, and only the working calendar counts it (ADR-0157 D2 — no
 * silent fallback to wall-clock time).
 */
export function slaDueAt(createdAt: unknown, cfg: any): string | undefined {
  if (escalationCountsWorkingTime(cfg)) return undefined;
  const hours = cfg?.escalation?.timeoutHours;
  if (typeof hours !== 'number' || hours <= 0 || !createdAt) return undefined;
  const t = Date.parse(String(createdAt));
  if (Number.isNaN(t)) return undefined;
  return new Date(t + hours * 3600_000).toISOString();
}

/**
 * [ADR-0157 D5] Does the escalation count its hours on a working calendar? Only
 * an explicit `clock: 'working_time'`: a snapshot stored before the key existed
 * carries none, and the schema default is `wall_clock`.
 */
export function escalationCountsWorkingTime(cfg: any): boolean {
  return cfg?.escalation?.clock === 'working_time';
}

/** [ADR-0157 D9] What a request's read serves when its calendar cannot count the deadline. */
export type SlaDueRefusal = NonNullable<ApprovalRequestRow['sla_due_refusal']>;

/** The SLA deadline of one stored request, or why its working calendar cannot count it. */
export type SlaDeadline = { due: string } | { refusal: SlaDueRefusal };

/** The served form of a calendar refusal (`isWorkCalendarRefusal`): its code and the facts it names. */
export function slaDueRefusalOf(err: { code: SlaDueRefusal['code']; message: string }): SlaDueRefusal {
  const e = err as { reason?: unknown; calendar?: unknown; date?: unknown };
  return {
    code: err.code,
    ...(typeof e.reason === 'string' ? { reason: e.reason as SlaDueRefusal['reason'] } : {}),
    ...(typeof e.calendar === 'string' ? { calendar: e.calendar } : {}),
    ...(typeof e.date === 'string' ? { date: e.date } : {}),
    message: err.message,
  };
}

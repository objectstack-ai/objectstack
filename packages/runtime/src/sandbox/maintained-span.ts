// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The span a working calendar is maintained for, as the refusal of a date
 * outside it carries it (`ERR_WORK_CALENDAR_NOT_MAINTAINED`, ADR-0157 D8).
 *
 * A body that asks for the working days of a span past that one is refused, and
 * reads on the error which part it may ask for. An error crosses into the VM,
 * and between a job's thread and the server's, by an allowlist of its fields;
 * this module is that allowlist's one entry for the span, read the same way at
 * both crossings. It loads nothing, because every job run's worker loads it.
 */

/** The two bounds, named as the door's answer names them. */
export interface MaintainedSpan {
  maintained_from: string;
  maintained_through: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: unknown): value is string => typeof value === 'string' && DAY.test(value);

/** The maintained span `err` carries, or `undefined` when it does not carry two days. */
export function maintainedSpanOf(err: unknown): MaintainedSpan | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const { maintained_from, maintained_through } = err as Partial<Record<keyof MaintainedSpan, unknown>>;
  return isDay(maintained_from) && isDay(maintained_through) ? { maintained_from, maintained_through } : undefined;
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx.workCalendar.workingDays` (capability `calendar.read`): the working days
 * of a span, for a script body that plans many dates in one run. The third
 * platform door, beside the two of `body-doors.ts`; it only reads.
 *
 * ## One place counts
 *
 * The calendar comes from the kernel's calendar service (`IWorkCalendarService`,
 * ADR-0157), and each day is judged by `isWorkingDay` (`@objectstack/formula`),
 * the test `addWorkingDays` and `workingDaysBetween` step with. So the days
 * agree with what a formula counts, and nothing here reads a calendar row.
 *
 * ## Whose calendar
 *
 * The body names a calendar by its code, or none for the default (D2). The
 * ORGANIZATION is the host's (`organizationId` below) and is no input. The
 * service reads in that organization elevated, as it does for a formula, so a
 * member who cannot open the calendar's records is still answered. A call with
 * no organization gets the service's own refusal (`no_organization`) in every
 * tenancy posture but `single`.
 *
 * ## Refusals
 *
 * The service's own, with their codes. A span outside the maintained one is
 * refused whole (D8), and the error carries the two bounds
 * (`maintained-span.ts`) so the body can ask again for the maintained part.
 *
 * ## Where it does not read
 *
 * The service reads the calendar through the engine when it holds none yet.
 * Two places cannot wait for that read and are refused at once
 * (`refuseWhereReadCannotBeAwaited`, `body-doors.ts`).
 */

import { isWorkingDay, isWorkCalendarRefusal } from '@objectstack/formula';
import {
  BODY_WORKING_DAYS_SPAN_LIMIT,
  BodyWorkingDaysInputSchema,
  WORK_CALENDAR_NOT_MAINTAINED_CODE,
  utcInstantMs,
  type BodyWorkingDays,
  type BodyWorkingDaysInput,
} from '@objectstack/spec/data';
import { WORK_CALENDAR_SERVICE, type IWorkCalendarService } from '@objectstack/spec/contracts';
import { doorError, kernelService, parseInput, refuseWhereReadCannotBeAwaited, type ReadingDoorPlace } from './body-doors.js';
import type { MaintainedSpan } from './maintained-span.js';

const DOOR = 'ctx.workCalendar.workingDays';
const DAY_MS = 86_400_000;

/** What the body runner hands {@link buildWorkCalendarDoor} for one invocation. */
export interface WorkCalendarDoorOptions extends ReadingDoorPlace {
  /** Kernel service lookup, read at call time; `undefined` when the runner was built without one. */
  getService?: (name: string) => unknown;
  /** The organization whose calendar is read, as the host resolved it; `undefined` when the call has none. */
  organizationId: string | undefined;
}

/** The host seam installed on the body's `ctx`. */
export interface WorkCalendarDoor {
  workingDays(input: unknown): Promise<BodyWorkingDays>;
}

/** Every day from `from` to `through`, both included; refuses what is no day, an inverted span and one over the limit. */
function daysOfSpan({ from, through }: BodyWorkingDaysInput): string[] {
  const midnight = (name: string, day: string): number => {
    const at = utcInstantMs(day);
    if (at === null) throw doorError('VALIDATION_ERROR', `${DOOR}: \`${name}\` is ${day}, and there is no such day.`);
    return at;
  };
  const start = midnight('from', from);
  const length = (midnight('through', through) - start) / DAY_MS + 1;
  if (length < 1) {
    throw doorError('VALIDATION_ERROR', `${DOOR}: \`through\` (${through}) is before \`from\` (${from}).`);
  }
  if (length > BODY_WORKING_DAYS_SPAN_LIMIT) {
    throw doorError(
      'VALIDATION_ERROR',
      `${DOOR}: the span from ${from} through ${through} is ${length} days, and one call covers at most ` +
        `${BODY_WORKING_DAYS_SPAN_LIMIT}. Ask for a part of it at a time.`,
    );
  }
  return Array.from({ length }, (_, i) => new Date(start + i * DAY_MS).toISOString().slice(0, 10));
}

/** The refusal of D8 with its two bounds named as the answer names them; any other error as it is. */
function withMaintainedSpan(err: unknown): unknown {
  if (!isWorkCalendarRefusal(err) || err.code !== WORK_CALENDAR_NOT_MAINTAINED_CODE) return err;
  const { maintainedFrom, maintainedThrough } = err as unknown as { maintainedFrom: string; maintainedThrough: string };
  return Object.assign(err, { maintained_from: maintainedFrom, maintained_through: maintainedThrough } satisfies MaintainedSpan);
}

/** Build the calendar door for one body invocation. */
export function buildWorkCalendarDoor(opts: WorkCalendarDoorOptions): WorkCalendarDoor {
  return {
    async workingDays(input: unknown) {
      const { from, through, calendar } = parseInput<BodyWorkingDaysInput>(BodyWorkingDaysInputSchema as any, input, DOOR);
      const span = daysOfSpan({ from, through });
      refuseWhereReadCannotBeAwaited(DOOR, { reads: 'the calendar', answer: 'the working days' }, opts);
      const service = kernelService<IWorkCalendarService>(opts.getService, WORK_CALENDAR_SERVICE);
      if (!service || typeof service.resolve !== 'function') {
        throw doorError('NOT_IMPLEMENTED', `${DOOR}: this deployment has no working-calendar service.`);
      }
      try {
        const cal = await service.resolve({ organizationId: opts.organizationId, calendar: calendar ?? undefined });
        return {
          code: cal.code,
          maintained_from: cal.maintainedFrom,
          maintained_through: cal.maintainedThrough,
          // The first day outside the maintained span throws, so no part of the span is answered.
          days: span.filter((day) => isWorkingDay(cal, day)),
        };
      } catch (err) {
        throw withMaintainedSpan(err);
      }
    },
  };
}

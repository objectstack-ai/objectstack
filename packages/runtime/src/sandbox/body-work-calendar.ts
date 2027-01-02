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
 * Two places cannot wait for that read, and are refused at once instead of
 * waiting until the body's time ends:
 *
 *  - beside a transaction the read cannot join: it would ask the driver for a
 *    second connection, which a SQLite database does not have while the
 *    transaction holds the one it has. (Inside `ctx.api.transaction` of the
 *    body itself the sandbox refuses the call, `quickjs-runner.ts`.)
 *  - in a hook that fires on a read of a platform table: a hook on `*` also
 *    fires on the service's own read of the calendar, and would wait for itself.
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
import { doorError, kernelService, parseInput, type BodyDoorTransaction } from './body-doors.js';
import type { MaintainedSpan } from './maintained-span.js';

const DOOR = 'ctx.workCalendar.workingDays';
const DAY_MS = 86_400_000;

/** What the body runner hands {@link buildWorkCalendarDoor} for one invocation. */
export interface WorkCalendarDoorOptions {
  /** Kernel service lookup, read at call time; `undefined` when the runner was built without one. */
  getService?: (name: string) => unknown;
  /** The organization whose calendar is read, as the host resolved it; `undefined` when the call has none. */
  organizationId: string | undefined;
  /** Where the write that runs this body stands with respect to a transaction, read at call time. */
  openTransaction: () => BodyDoorTransaction;
  /** Does this body run in, or under, a hook that fires on a read of a platform table? */
  underPlatformRead: boolean;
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

/** Refuse where the calendar's own read could not be waited for (see the module note). */
function refuseWhereNoRead(opts: WorkCalendarDoorOptions): void {
  if (opts.openTransaction().kind === 'separate') {
    throw doorError(
      'RESOURCE_CONFLICT',
      `${DOOR} cannot be called here: this body runs inside a transaction that the calendar's read cannot join. ` +
        'Read the working days before the transaction starts.',
    );
  }
  if (opts.underPlatformRead) {
    throw doorError(
      'RESOURCE_CONFLICT',
      `${DOOR} cannot be called from a hook that fires on a read of a platform table: ` +
        "reading the calendar is such a read, so the hook would wait for itself. Name the hook's own objects in `object`.",
    );
  }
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
      refuseWhereNoRead(opts);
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

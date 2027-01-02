// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The working calendars a formula's working-day functions count with (ADR-0157 D2, D4, D8)
 *
 * `addWorkingDays()`, `workingDaysBetween()` and `addWorkingHours()`
 * (`@objectstack/formula`) compute synchronously over the calendars an
 * evaluation is handed (`EvalContext.workCalendars`); the calendar service
 * (`WorkCalendarService`, `work-calendar-service.ts`) resolves asynchronously.
 * This module is where the engine resolves, before a formula plan is
 * evaluated, exactly the calendars the plan's expressions name
 * (`workingDayCalendarNeeds`: the organization default for a call with no
 * code, each code a call spells as a quoted literal, and each code the rows
 * hold in a field a call names, `record.calendar_code`).
 *
 * ## A code from the record
 *
 * Read off the row before its formulas run: a row with no value there takes the
 * organization default, and a code no calendar has is that row's refusal, never
 * the default. Calendars are keyed by organization and code, so each distinct
 * one is resolved once per call however many rows name it, and the codes no
 * calendar has are found with one read for all of them. A field a formula of
 * the same plan computes is not on the row yet; the lint refuses it as the
 * code, and a stored one that reaches here counts only when its code was loaded
 * and refuses otherwise.
 *
 * ## In which organization (open point 4)
 *
 * The record's own: `organization_id` on the row, else the read's tenant
 * (`ExecutionContext.tenantId`, the organization a row read under a wall
 * belongs to when its projection left the column out). The service refuses a
 * computation that names no organization outside the `single` posture, so a
 * system read across organizations that names none gets that refusal, never a
 * calendar of whichever organization holds one.
 *
 * A projection never decides it: a read that names fields and a formula
 * widens to every stored column the object declares (`planFormulaProjection`),
 * `organization_id` included, and cuts the widening back off the answer, so a
 * row reads the same with `fields: ['id', 'due']` as with no projection.
 *
 * ## The cache, and a calendar edit
 *
 * The service's own (one entry per organization and code, dropped on every
 * calendar or exception write on this node, at most its TTL elsewhere): this
 * module keeps nothing between evaluations. A refusal is never cached there,
 * so the read after an administrator's fix counts.
 *
 * ## Where the service is held
 *
 * Beside the engine, not on it: the plugin installs the kernel's service
 * ({@link setFormulaWorkCalendarService}) and each formula path reaches it
 * through its host's `facade` ({@link formulaWorkCalendarsFor}), so the
 * engine facade gains no member for it.
 *
 * ## A refusal is data
 *
 * A calendar that did not resolve is handed to the evaluation as its refusal,
 * which the function throws: the formula reads blank, and the engine logs one
 * line naming the object, the field and the refusal (D8) through its formula
 * fault sink. A kernel without the calendar service holds no calendar, and
 * refuses as the service refuses then.
 */

import type { WorkCalendarRef } from '@objectstack/spec/contracts';
import type { WorkCalendar } from '@objectstack/spec/data';
import {
  WorkCalendarUnresolvedError,
  workingDayCalendarNeeds,
  type EvalWorkCalendar,
  type EvalWorkCalendars,
} from '@objectstack/formula';

/** The slice of the calendar service this module reads. */
export interface FormulaWorkCalendarResolver {
  resolve(ref: WorkCalendarRef): Promise<WorkCalendar>;
  /** The refusal of each of `codes` no calendar of the organization has, found with one read (`WorkCalendarService.refusalsOf`). */
  refusalsOf?(organizationId: string | undefined, codes: Iterable<string>): Promise<ReadonlyMap<string, Error>>;
}

/** The calendars of one row's organization, or `undefined` when the plan calls no working-day function. */
export type FormulaWorkCalendars = (row: Record<string, unknown>) => EvalWorkCalendars | undefined;

/** The slice of a formula plan entry this module reads: its expression. */
interface PlannedExpression {
  readonly expression: unknown;
}

function sourceOf(expression: unknown): string | undefined {
  const expr = expression as { source?: unknown; dialect?: unknown } | string | undefined;
  if (typeof expr === 'string') return expr;
  if (expr && typeof expr === 'object' && (expr.dialect === undefined || expr.dialect === 'cel')) {
    return typeof expr.source === 'string' ? expr.source : undefined;
  }
  return undefined;
}

/** What a plan's expressions name: the default calendar, codes, and the fields of the row that hold one. */
interface PlanWorkCalendarNeeds {
  readonly default: boolean;
  readonly codes: readonly string[];
  readonly codeFields: readonly string[];
}

/** The union of the calendars every entry of `plan` names, or `undefined` when none calls a working-day function. */
export function planWorkCalendarNeeds(plan: ReadonlyArray<PlannedExpression>): PlanWorkCalendarNeeds | undefined {
  const found = plan.map((entry) => workingDayCalendarNeeds(sourceOf(entry.expression))).filter((needs) => needs !== undefined);
  if (found.length === 0) return undefined;
  return {
    default: found.some((needs) => needs.default),
    codes: [...new Set(found.flatMap((needs) => needs.codes))],
    codeFields: [...new Set(found.flatMap((needs) => needs.codeFields.map(({ field }) => field)))],
  };
}

function organizationOf(value: unknown): string | undefined {
  return value === undefined || value === null || value === '' ? undefined : String(value);
}

/** One resolution, settled: the calendar, or the refusal it met, as data. */
async function settle(service: FormulaWorkCalendarResolver | undefined, ref: WorkCalendarRef): Promise<EvalWorkCalendar> {
  const code = typeof ref.calendar === 'string' ? ref.calendar : undefined;
  // A kernel without the service holds no calendar: the service's own refusal then.
  if (!service) return new WorkCalendarUnresolvedError(code === undefined ? 'no_default' : 'not_found', code);
  try {
    return await service.resolve(ref);
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

/**
 * Resolve the calendars `plan` names for each organization `rows` belong to,
 * and answer each row's binding. `undefined` when no entry of `plan` calls a
 * working-day function, so a read whose formulas call none pays one source
 * scan per formula and nothing else.
 */
export async function resolveFormulaWorkCalendars(
  service: FormulaWorkCalendarResolver | undefined,
  plan: ReadonlyArray<PlannedExpression>,
  rows: ReadonlyArray<Record<string, unknown> | null | undefined>,
  context: { tenantId?: unknown } | undefined,
): Promise<FormulaWorkCalendars | undefined> {
  const needs = planWorkCalendarNeeds(plan);
  if (!needs) return undefined;
  const fallback = organizationOf(context?.tenantId);
  const orgOf = (row: Record<string, unknown> | null | undefined): string | undefined =>
    organizationOf(row?.organization_id) ?? fallback;
  const keyOf = (org: string | undefined) => org ?? '';
  const organizations = new Map<string, { organizationId: string | undefined; default: boolean; codes: Set<string> }>();
  const wantedIn = (organizationId: string | undefined) => {
    const key = keyOf(organizationId);
    let wanted = organizations.get(key);
    if (!wanted) organizations.set(key, wanted = { organizationId, default: needs.default, codes: new Set(needs.codes) });
    return wanted;
  };
  for (const row of rows) {
    if (row == null) continue;
    const wanted = wantedIn(orgOf(row));
    for (const field of needs.codeFields) {
      const code = row[field];
      if (code === undefined || code === null || (typeof code === 'string' && code.trim() === '')) wanted.default = true;
      else if (typeof code === 'string') wanted.codes.add(code);
    }
  }
  if (organizations.size === 0) wantedIn(fallback);
  const bindings = new Map<string, EvalWorkCalendars>();
  await Promise.all([...organizations].map(async ([key, { organizationId, default: usesDefault, codes }]) => {
    const resolveNamed = async () => {
      const refusals = await service?.refusalsOf?.(organizationId, codes);
      return Promise.all([...codes].map(async (calendar) =>
        [calendar, refusals?.get(calendar) ?? await settle(service, { organizationId, calendar })] as const));
    };
    const [defaultCalendar, named] = await Promise.all([
      usesDefault ? settle(service, { organizationId }) : Promise.resolve(undefined),
      resolveNamed(),
    ]);
    // No prototype: a code is data, and `__proto__` is a code no calendar has, like any other.
    const byCode: Record<string, EvalWorkCalendar> = Object.create(null);
    for (const [code, calendar] of named) byCode[code] = calendar;
    bindings.set(key, defaultCalendar === undefined ? { byCode } : { default: defaultCalendar, byCode });
  }));
  return (row) => bindings.get(keyOf(orgOf(row)));
}

/** The calendar service each engine's working-day formulas count through, installed by the engine plugin. */
const servicesByEngine = new WeakMap<object, FormulaWorkCalendarResolver>();

/** Install (or, with `undefined`, remove) the calendar service `engine`'s working-day formulas resolve through. */
export function setFormulaWorkCalendarService(engine: object, service: FormulaWorkCalendarResolver | undefined): void {
  if (service) servicesByEngine.set(engine, service);
  else servicesByEngine.delete(engine);
}

/**
 * {@link resolveFormulaWorkCalendars} through the service installed for
 * `engine` (the formula path's host `facade`); without one, every call refuses
 * as a kernel without calendars does.
 */
export function formulaWorkCalendarsFor(
  engine: object,
  plan: ReadonlyArray<PlannedExpression>,
  rows: ReadonlyArray<Record<string, unknown> | null | undefined>,
  context: { tenantId?: unknown } | undefined,
): Promise<FormulaWorkCalendars | undefined> {
  return resolveFormulaWorkCalendars(servicesByEngine.get(engine), plan, rows, context);
}

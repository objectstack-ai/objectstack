// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R4, R8, #46056] The one moment a restore goes back to,
 * and the numbers that go back with their unit.
 *
 * **The moment** is before the save that started the approval, for every
 * field. For a field that save changed, the held set is that value. For one
 * first changed in a revise window the set holds the value read at the
 * send-back, which the approval's own flow may have written: the submitted
 * record (`payload_json`, the run's copy of the record as saved) holds the
 * value from before the save, since the save left the field alone.
 *
 * Nothing is stored for this, so a request that was open when it was released
 * is put back by it too. Where a request does not say which of its values a
 * send-back read (it was opened before requests recorded the names, and its
 * approval was sent back since), a value a send-back read as well may be of
 * either kind: it stays as held.
 *
 * **A number means nothing without its unit.** What a number is in are the
 * fields its declaration names: its unit (`unitConfig.unitField`), its currency
 * (`currencyConfig.currencyField`), and what converts it into a base unit (the
 * app's factor and the base unit, `unitConfig.baseQuantity`). They and all the
 * numbers in them are one group ({@link unitGroupsOf}). Where the restore
 * concerns a group and its unit has to go back, the whole group goes back or
 * the whole group stays ({@link withUnits}):
 *  - the unit goes back to the moment;
 *  - a number goes back to the last value the approvals read of it in that
 *    unit: the one the set holds, where that was read in it, else the last one
 *    read before that. A number outside the set goes back to the last one read;
 *  - it stays where no such value was read, where somebody changed a member
 *    since the request opened, or where an approval that keeps its changes
 *    changed the unit.
 * Where the unit holds its value, each number is on its own.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import { carriedPriorValues, heldFieldKindOf, isFieldNameList, sameHeldValue, storedHeldReadings } from './held-readings-store.js';
import type { ApprovalEngine } from './options.js';
import { parseJson } from './parse-json.js';

type Values = Record<string, unknown>;

const isValues = (v: unknown): v is Values => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What the record held at one moment. */
export interface Moment {
  at: number;
  /** Which came first of two at one instant: before a save, as saved, as its request opened, as it was sent back. */
  order: 0 | 1 | 2 | 3;
  /** The record then, as far as it is known. */
  record: Values;
}

/** Oldest first. */
export const byTime = (a: Moment, b: Moment): number => a.at - b.at || a.order - b.order;

/** One value to put back. */
export interface PutBackValue {
  value: unknown;
  /** The moment it is from; none where the request does not tell which it is. */
  moment?: Moment;
  /** The moment the approval's set took its value of the field from, just before it changed. */
  read?: Moment;
}

/** The values to put back, by field. */
export type PutBackSet = Record<string, PutBackValue>;

/** What a restore puts back, and what is known of the record over the time of its approvals. */
export interface PutBack {
  set: PutBackSet;
  /** What the approvals read of the record, oldest first. */
  readings: readonly Moment[];
  /** When the approval of a value without a moment opened. */
  openedAt?: number;
  /** Whether an approval that keeps its changes changed `field` since. */
  kept?(field: string, since: number): boolean;
}

/** The held set of an approval, told apart by when its values were read. */
export interface HeldBeforeSave {
  /** The record before the save that started the approval; a field whose value then is not known is left out. */
  moment: Moment;
  /** The fields of the set that joined it as a revise window closed. */
  joined: ReadonlySet<string>;
}

/**
 * The record before the save that started the approval of `requests` (oldest
 * first), whose held set is `set`. `grown` names the fields that joined the set
 * since a request stored it.
 */
export function heldBeforeSave(requests: readonly unknown[], set: Values, at: number, grown: readonly string[] = []): HeldBeforeSave {
  const helds = requests.map((r) => storedHeldReadings(r) ?? {});
  const joined = new Set(helds.flatMap((h) => (isFieldNameList(h.prior_values_from_send_back) ? h.prior_values_from_send_back : [])).concat(grown));
  // Where a request records no names, a value a send-back read as well may be the save's or the window's.
  const named = helds.every((h) => !isValues(h.prior_values) || isFieldNameList(h.prior_values_from_send_back));
  const untold = (f: string, v: unknown) => !named && !joined.has(f)
    && helds.some((h) => h.send_back_reading && f in h.send_back_reading && sameHeldValue(h.send_back_reading[f], v));

  const submitted = parseJson<unknown>((requests[0] as Values | undefined)?.payload_json, undefined);
  const record: Values = isValues(submitted) ? { ...submitted } : {};
  for (const [f, v] of Object.entries(set)) {
    if (untold(f, v)) delete record[f];
    else if (!joined.has(f)) record[f] = v;
  }
  return { moment: { at, order: 0, record }, joined };
}

/** The record as the save that started the approval of `requests` left it, before anything else wrote on it. */
export function asSaved(requests: readonly unknown[]): Moment[] {
  const first = requests[0] as Values | undefined;
  const record = parseJson<unknown>(first?.payload_json, undefined);
  return isValues(record) ? [{ at: timeOf(first!.created_at), order: 1, record }] : [];
}

/** What the requests of one approval read of the record, oldest first. */
export function readingsOf(requests: readonly unknown[]): Moment[] {
  return requests.flatMap((r): Moment[] => {
    const { opening_reading: opening, send_back_reading: sentBack, send_back_read_at: at } = storedHeldReadings(r) ?? {};
    return [
      ...(opening ? [{ at: timeOf((r as Values).created_at), order: 2 as const, record: opening }] : []),
      ...(sentBack ? [{ at: timeOf(at), order: 3 as const, record: sentBack }] : []),
    ];
  }).filter((m) => Number.isFinite(m.at)).sort(byTime);
}

const timeOf = (v: unknown): number => (v == null ? NaN : new Date(v as string).getTime());

/**
 * What the approval of `requests` (oldest first) puts back by itself: `set`,
 * its held set, each value as the record held it before the save, where that is
 * known, else as held.
 */
export function putBackOf(requests: readonly unknown[], set: Values, at: number, grown: readonly string[] = []): PutBack {
  const { moment, joined } = heldBeforeSave(requests, set, at, grown);
  const readings = readingsOf(requests);
  // The first send-back of a request whose set holds the field: the window after it changed the field first.
  const readAt = (f: string, v: unknown) => (joined.has(f) ? requests
    .filter((r) => grown.includes(f) || f in (storedHeldReadings(r)?.prior_values ?? {}))
    .flatMap((r) => readingsOf([r]).filter((m) => m.order === 3 && f in m.record && sameHeldValue(m.record[f], v)))
    .sort(byTime)[grown.includes(f) ? 'pop' : 'shift']() : moment);
  return {
    readings: [moment, ...readings].sort(byTime),
    openedAt: at,
    set: Object.fromEntries(Object.entries(set).map(([f, value]): [string, PutBackValue] => {
      const read = readAt(f, value);
      return [f, f in moment.record ? { value: moment.record[f] ?? null, moment, ...(read ? { read } : {}) } : { value }];
    })),
  };
}

/** A number, and what it is in. */
export interface UnitNumber {
  field: string;
  /** Its unit or currency, the app's factor of that unit, and the field of its base unit. */
  within: string[];
  /** The fields the engine writes from it: the base quantity or home amount, and the factor or rate used. */
  outputs: string[];
}

/** Fields that say what numbers are in, and those numbers. */
export interface UnitGroup {
  within: string[];
  numbers: UnitNumber[];
  /** Those of `within` that hold an app's factor. The engine refuses a new unit beside a factor that is not sent with it. */
  factors: string[];
}

/** The fields of `group` a person or a flow writes. */
export const inputsOf = (group: UnitGroup): string[] => [...group.within, ...group.numbers.map((n) => n.field)];

/**
 * The numbers of `object` that name their unit or currency in another field of
 * the same record, grouped by what they are in. A currency named on the parent
 * (`order.currency_code`) is another record's, and no approval puts that back.
 */
export function unitGroupsOf(engine: Pick<ApprovalEngine, 'getSchema'>, object: string, statusField?: string | null): UnitGroup[] {
  const kind = heldFieldKindOf(engine, object, statusField);
  if (!kind) return [];
  const { fields } = engine.getSchema!(object) as { fields: Record<string, any> };
  const named = (names: readonly unknown[]): string[] => names.filter((n): n is string => typeof n === 'string' && kind.includes(n));
  const numbers: UnitNumber[] = [];
  const factors: string[] = [];
  for (const field of kind) {
    const { unitConfig, currencyConfig } = fields[field] ?? {};
    const unit = unitConfig?.unitMode === 'record' ? unitConfig.unitField
      : currencyConfig?.currencyMode === 'record' ? currencyConfig.currencyField : undefined;
    if (unit === field || named([unit]).length === 0) continue;
    const base = unitConfig?.baseQuantity;
    const home = currencyConfig?.homeAmount;
    const baseUnit = fields[base?.field]?.unitConfig;
    factors.push(...named([base?.factorField]));
    numbers.push({
      field,
      within: named([unit, base?.factorField, baseUnit?.unitMode === 'record' ? baseUnit.unitField : undefined]),
      outputs: named([base?.field, base?.factorUsedField, home?.field, home?.rateField]),
    });
  }
  const outputs = new Set(numbers.flatMap((n) => n.outputs));
  const groups: UnitGroup[] = [];
  for (const number of numbers) {
    // What the engine computes follows the number it is computed from.
    if (outputs.has(number.field)) continue;
    const joined = groups.filter((g) => g.within.some((f) => number.within.includes(f)));
    for (const g of joined) groups.splice(groups.indexOf(g), 1);
    const within = [...new Set([...joined.flatMap((g) => g.within), ...number.within])];
    groups.push({ within, numbers: [...joined.flatMap((g) => g.numbers), number], factors: within.filter((f) => factors.includes(f)) });
  }
  return groups;
}

/** Fields that are put back together or not at all. */
export interface Together {
  /** The members to record, each in the set. */
  fields: string[];
  /** The members of the set the engine computes: they follow, and decide nothing. */
  outputs: string[];
  /** They stay as they are. */
  stays?: boolean;
  /** Members that hold their value and are sent beside a unit that is written. */
  beside: Values;
}

/**
 * `putBack` with the units of its numbers and the numbers of its units, and the
 * fields that then go back together or not at all, by the rule in the header.
 * `same` compares two stored values of a field; `moved` says that somebody
 * changed a field since the request opened.
 */
export function withUnits(
  { set, readings, openedAt = -Infinity, kept }: PutBack,
  live: Values,
  groups: readonly UnitGroup[],
  same: (field: string, a: unknown, b: unknown) => boolean,
  moved: (field: string) => boolean,
): { set: PutBackSet; together: Together[] } {
  const out: PutBackSet = { ...set };
  const together: Together[] = [];
  const isIn = (within: readonly string[], record: Values, target: Values) => within.every((f) => f in record && same(f, record[f], target[f]));
  for (const group of groups) {
    const { within, numbers, factors } = group;
    const concerned = inputsOf(group).filter((f) => f in set);
    if (concerned.length === 0) continue;
    const outputs = numbers.flatMap((n) => n.outputs).filter((f) => f in set);
    const stay = (fields: string[]) => together.push({ fields, outputs, stays: true, beside: {} });
    const moments = concerned.map((f) => set[f].moment);
    const moment = moments.includes(undefined) ? undefined : (moments as Moment[]).reduce((a, b) => (byTime(b, a) < 0 ? b : a));
    if (!moment || !within.every((f) => f in moment.record)) {
      // Not known what the values were in: each is on its own only where that never changed since the approval opened.
      const since = Math.min(...moments.map((m) => m?.at ?? openedAt));
      if (!readings.every((m) => m.at < since || isIn(within, m.record, live))) stay(concerned);
      continue;
    }
    const target = moment.record;
    /** The last value read of `number` in the unit that goes back, before the approval changed it. */
    const lastIn = ({ field, within: its }: UnitNumber): Moment | undefined => {
      const read = set[field]?.read;
      return readings.concat(read ?? []).filter((m) => (!read || byTime(m, read) <= 0) && field in m.record && isIn(its, m.record, target))
        .sort(byTime).pop();
    };
    if (isIn(within, live, target) && !within.some(moved)) {
      for (const number of numbers.filter((n) => n.field in set && !isIn(n.within, set[n.field].moment!.record, target))) {
        const last = lastIn(number);
        if (last) out[number.field] = { value: last.record[number.field] ?? null, moment: last };
        else together.push({ fields: [number.field], outputs: number.outputs.filter((f) => f in set), stays: true, beside: {} });
      }
      continue;
    }
    const values = new Map<string, Moment | undefined>(within.map((f) => [f, moment]));
    for (const number of numbers) {
      const last = lastIn(number);
      values.set(number.field, last);
      for (const f of number.outputs) if (f in set && last && f in last.record) out[f] = { value: last.record[f] ?? null, moment: last };
    }
    const recorded = [...values].filter(([f, m]) => f in set || moved(f) || !m || !same(f, live[f], m.record[f])).map(([f]) => f);
    for (const f of recorded) {
      const from = values.get(f);
      out[f] = from ? { value: from.record[f] ?? null, moment: from } : { value: live[f] ?? null };
    }
    if ([...values.values()].includes(undefined) || within.some((f) => kept?.(f, moment.at))) stay(recorded);
    else together.push({ fields: recorded, outputs, beside: Object.fromEntries(factors.filter((f) => live[f] != null).map((f) => [f, target[f] ?? null])) });
  }
  return { set: out, together };
}

/**
 * What the record may hold once the approval of `requests` (oldest first) was
 * put back, on the fields its restore may write: before its save, those of its
 * set and of the units and numbers beside them; and these last at every value
 * it read of them. Empty where its set holds nothing or is not recorded.
 */
export function heldOncePutBack(
  engine: Pick<ApprovalEngine, 'getSchema'>, object: string, requests: readonly Values[], statusField?: string | null,
): Values[] {
  const set = carriedPriorValues(requests)?.carried;
  if (!isValues(set)) return [];
  const { moment } = heldBeforeSave(requests, set, timeOf(requests[0].created_at));
  const members = unitGroupsOf(engine, object, statusField)
    .map((g) => [...inputsOf(g), ...g.numbers.flatMap((n) => n.outputs)]).filter((all) => all.some((f) => f in set)).flat();
  const only = (record: Values, fields: readonly string[]): Values =>
    Object.fromEntries(fields.filter((f) => f in record).map((f) => [f, record[f] ?? null]));
  return [only(moment.record, [...Object.keys(set), ...members]), ...readingsOf(requests).map((m) => only(m.record, members))];
}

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
 * either kind: it stays as held, and its number and unit are not paired.
 *
 * **A number and its unit are one value.** A field that declares the field its
 * unit or currency stands in (`unitConfig.unitField`, `currencyConfig.currencyField`)
 * is a number of that unit. Where the restore concerns either, and the unit no
 * longer holds its value from that moment, both go back to it, or neither does
 * ({@link withUnits}). Where the unit holds it, each number is on its own.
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
  /** The record then, as far as it is known. */
  record: Values;
}

/** One value to put back, and the moment it is from; no moment where the request does not tell which it is. */
export interface PutBackValue {
  value: unknown;
  moment?: Moment;
}

/** The values to put back, by field. */
export type PutBackSet = Record<string, PutBackValue>;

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
  return { moment: { at, record }, joined };
}

/** `set` as the values to put back: each as the record held it at `moment`, where that is known, else as held. */
export function putBackAt(set: Values, moment: Moment): PutBackSet {
  return Object.fromEntries(Object.entries(set).map(([f, value]): [string, PutBackValue] =>
    [f, f in moment.record ? { value: moment.record[f] ?? null, moment } : { value }]));
}

/** A unit or currency field, and the fields whose numbers are in it. */
export interface UnitGroup {
  unit: string;
  numbers: string[];
}

/**
 * The numbers of `object` that name their unit or currency in another field of
 * the same record. A currency named on the parent (`order.currency_code`) is
 * another record's, and no approval puts that back.
 */
export function unitGroupsOf(engine: Pick<ApprovalEngine, 'getSchema'>, object: string, statusField?: string | null): UnitGroup[] {
  const kind = heldFieldKindOf(engine, object, statusField);
  if (!kind) return [];
  const { fields } = engine.getSchema!(object) as { fields: Record<string, any> };
  const groups = new Map<string, string[]>();
  for (const number of kind) {
    const { unitConfig, currencyConfig } = fields[number] ?? {};
    const unit = unitConfig?.unitMode === 'record' ? unitConfig.unitField
      : currencyConfig?.currencyMode === 'record' ? currencyConfig.currencyField : undefined;
    if (typeof unit === 'string' && unit !== number && kind.includes(unit)) groups.set(unit, [...(groups.get(unit) ?? []), number]);
  }
  return [...groups].map(([unit, numbers]) => ({ unit, numbers }));
}

/**
 * `set` with each number's unit, and each unit's numbers, beside it where the
 * unit no longer holds its value; and the fields that then go back together or
 * not at all. The values of one group are from one moment: the earliest one of
 * those the restore concerns. `same` compares two stored values of a field.
 */
export function withUnits(
  set: PutBackSet,
  live: Values,
  groups: readonly UnitGroup[],
  same: (field: string, a: unknown, b: unknown) => boolean,
): { set: PutBackSet; together: string[][] } {
  const out: PutBackSet = { ...set };
  const together: string[][] = [];
  for (const { unit, numbers } of groups) {
    const concerned = [unit, ...numbers].filter((f) => f in set);
    const moments = concerned.map((f) => set[f].moment);
    if (concerned.length === 0 || moments.some((m) => m === undefined)) continue;
    const moment = (moments as Moment[]).reduce((a, b) => (b.at < a.at ? b : a));
    if (!(unit in moment.record) || same(unit, live[unit], moment.record[unit])) continue;
    const group = [unit, ...numbers].filter((f) => f in moment.record && (f in set || !same(f, live[f], moment.record[f])));
    for (const f of group) out[f] = { value: moment.record[f] ?? null, moment };
    together.push(group);
  }
  return { set: out, together };
}

/**
 * What the record holds once the approval of `requests` (oldest first) was put
 * back, on the fields its restore may write: those of its held set, and those
 * that go back with them ({@link withUnits}). `undefined` where its set holds
 * nothing or is not recorded.
 */
export function heldOncePutBack(
  engine: Pick<ApprovalEngine, 'getSchema'>, object: string, requests: readonly Values[], statusField?: string | null,
): Values | undefined {
  const set = carriedPriorValues(requests)?.carried;
  if (!isValues(set)) return undefined;
  const { moment } = heldBeforeSave(requests, set, Date.parse(String(requests[0].created_at)));
  const fields = new Set(Object.keys(set));
  for (const { unit, numbers } of unitGroupsOf(engine, object, statusField)) {
    // A value whose moment is not known is put back alone.
    const concerned = [unit, ...numbers].filter((f) => f in set);
    if (concerned.length > 0 && concerned.every((f) => f in moment.record)) for (const f of [unit, ...numbers]) fields.add(f);
  }
  return Object.fromEntries([...fields].filter((f) => f in moment.record).map((f) => [f, moment.record[f] ?? null]));
}

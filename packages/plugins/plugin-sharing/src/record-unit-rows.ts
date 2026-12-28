// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] Make the rows that rules which take their unit from the record
 * (`record-unit-rule.ts`) have on some records what those records are owed now: for each
 * rule and record every other row goes, one of a kind the rule had before included, and
 * the one owed is added where it is missing.
 *
 * ⛔ In the open transaction, which holds the records and the lock of their object, with
 * `rules` read under that lock (`record-unit-lock.ts`). Without the lock only `withdraw`
 * may be asked for: rows go and none is written.
 */

import { runInSavepoint } from '@objectstack/objectql';
import type { DriverQuery, SharingRuleRow } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { namesUndeclaredField } from './declared-rule-reconcile.js';
import {
  addRows, idOf, inTransaction, ROW_FIELDS, SHARE_TABLE, SYSTEM_CTX, unitRow, unitRowChange, unitRowVerdict, unitRuleDriver,
  type OwedRow, type Row, type UnitRuleEngine, type UnitRuleRead,
} from './unit-rule-pass.js';
import type { UnitRuleHost } from './unit-rule-rows.js';

/** Records asked about in one statement. */
export const RECORDS_AT_ONCE = 200;

export interface RecordUnitHost extends Pick<UnitRuleHost, 'engine' | 'logger' | 'criteriaRefused'> {
  /** How the rows of one rule read its object ({@link UnitRuleRead}). */
  readsFor(rules: readonly SharingRuleRow[]): Promise<readonly UnitRuleRead[]>;
}

export interface SettleOptions {
  /** Without the object's lock: remove what is no longer given, write nothing. */
  readonly withdraw?: boolean;
  /** Leave out a row another transaction holds, and answer its rule, in place of waiting for it. */
  readonly skipHeld?: boolean;
}

/** The rules with a row left out, or not written, so that a pass has to finish them. */
export type Unsettled = ReadonlySet<string>;

/** `rules`, one or more rows for each rule, by the rule. */
export function byRule(rules: readonly SharingRuleRow[]): Map<string, SharingRuleRow[]> {
  const grouped = new Map<string, SharingRuleRow[]>();
  for (const rule of rules) grouped.set(rule.id, [...(grouped.get(rule.id) ?? []), rule]);
  return grouped;
}

/** Settle `records` of `object` for `rules`. A read or a write that fails rejects, and the transaction must not be stored. */
export async function settleRecordUnitRows(
  host: RecordUnitHost, context: ExecutionContext, object: string, records: readonly string[], rules: readonly SharingRuleRow[],
  options: SettleOptions = {},
): Promise<Unsettled> {
  const unsettled = new Set<string>();
  const grouped = [...byRule(rules).values()];
  if (grouped.length === 0) return unsettled;
  // How the rules read the object is worked out once, however many the records are.
  const served: ServedRule[] = [];
  for (const rows of grouped) {
    const active = rows.filter((row) => row.active);
    served.push({ rule: active[0] ?? rows[0]!, reads: active.length > 0 ? await host.readsFor(active) : [] });
  }
  for (let i = 0; i < records.length; i += RECORDS_AT_ONCE) {
    await settleSome(host, context, object, records.slice(i, i + RECORDS_AT_ONCE), served, options, unsettled);
  }
  return unsettled;
}

/** A rule and how it reads the object; none for one that is off, which owes no record a row. */
interface ServedRule { readonly rule: SharingRuleRow; readonly reads: readonly UnitRuleRead[] }

async function settleSome(
  host: RecordUnitHost, context: ExecutionContext, object: string, records: readonly string[],
  served: readonly ServedRule[],
  { withdraw, skipHeld }: SettleOptions, unsettled: Set<string>,
): Promise<void> {
  const engine: UnitRuleEngine = host.engine;
  const stored = new Map<string, Row[]>();
  const keyOf = (rule: unknown, record: unknown): string => `${String(rule)} ${String(record)}`;
  for (const row of await engine.find(SHARE_TABLE, {
    where: { object_name: object, record_id: { $in: records }, source: 'rule', source_id: { $in: served.map(({ rule }) => rule.id) } },
    fields: [...ROW_FIELDS, 'source_id'],
    context: SYSTEM_CTX,
  }) as Row[]) {
    const key = keyOf(row.source_id, row.record_id);
    stored.set(key, [...(stored.get(key) ?? []), row]);
  }

  const remove = new Map<string, string>();
  const fix: Array<{ id: string; rule: SharingRuleRow; owed: OwedRow }> = [];
  const add = new Map<string | null, Row[]>();
  for (const { rule, reads } of served) {
    const owed = await owedTo(host, object, records, rule, reads);
    for (const record of records) {
      const row = owed.get(record);
      const verdict = unitRowVerdict(rule, row, stored.get(keyOf(rule.id, record)) ?? []);
      for (const gone of verdict.remove) remove.set(idOf(gone), rule.id);
      if (row === undefined || (verdict.keep && !verdict.fix)) continue;
      if (withdraw) unsettled.add(rule.id);
      else if (verdict.keep) fix.push({ id: idOf(verdict.keep), rule, owed: row });
      else add.set(row.organization, [...(add.get(row.organization) ?? []), unitRow(rule, record, row)]);
    }
  }

  const free = skipHeld ? await notHeld(host, context, [...remove.keys(), ...fix.map(({ id }) => id)]) : undefined;
  const mine = (id: string, rule: string): boolean => {
    if (free === undefined || free.has(id)) return true;
    unsettled.add(rule);
    return false;
  };
  const going = [...remove].filter(([id, rule]) => mine(id, rule)).map(([id]) => id);
  for (let i = 0; i < going.length; i += RECORDS_AT_ONCE) {
    await engine.delete(SHARE_TABLE, { where: { id: { $in: going.slice(i, i + RECORDS_AT_ONCE) } }, multi: true, context: SYSTEM_CTX });
  }
  for (const { id, rule, owed } of fix) {
    if (mine(id, rule.id)) await engine.update(SHARE_TABLE, unitRowChange(rule, owed.organization), { where: { id }, context: SYSTEM_CTX });
  }
  for (const [organization, rows] of add) {
    // ⛔ In no savepoint: a row without an organization is refused before its insert is sent, so the transaction goes on.
    if (await addRows(engine, organization, rows)) continue;
    host.logger?.warn?.(
      '[sharing-rule] rows refused by the engine organization rule: no organization is known for these records, so their rules do not share them',
      { object, records: rows.slice(0, 20).map((row) => row.record_id), count: rows.length, rules: [...new Set(rows.map((row) => row.source_id))] },
    );
  }
}

/** The row each of `records` is owed by one rule, as they are stored now. */
async function owedTo(
  { engine, criteriaRefused }: RecordUnitHost, object: string, records: readonly string[], rule: SharingRuleRow, reads: readonly UnitRuleRead[],
): Promise<Map<string, OwedRow>> {
  const owed = new Map<string, OwedRow>();
  for (const read of reads) {
    const find = () => engine.find(object, {
      filter: { $and: [read.filter, { id: { $in: records } }] }, fields: read.fields, limit: records.length, context: read.context,
    }) as Promise<Row[]>;
    let matched: Row[];
    try {
      matched = await (namesUndeclaredField(engine.getSchema?.(object), rule.criteria, read.fields) ? runInSavepoint(engine, find) : find());
    } catch (error) {
      // Criteria that can never be read match nothing.
      if (!criteriaRefused(rule, error, read.fields)) throw error;
      return new Map();
    }
    for (const [record, row] of await read.owed(matched)) owed.set(record, row);
  }
  return owed;
}

/** Those of the grant rows `ids` this transaction could lock without waiting. */
async function notHeld({ engine }: RecordUnitHost, context: ExecutionContext, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const free = new Set<string>();
  for (let i = 0; i < ids.length; i += RECORDS_AT_ONCE) {
    const query = { object: SHARE_TABLE, where: { id: { $in: ids.slice(i, i + RECORDS_AT_ONCE) } }, fields: ['id'] } as DriverQuery;
    for (const row of await unitRuleDriver(engine, SHARE_TABLE).find(
      SHARE_TABLE, query, { ...inTransaction(context), lockRows: true, skipLockedRows: true },
    ) as Row[]) free.add(idOf(row));
  }
  return free;
}

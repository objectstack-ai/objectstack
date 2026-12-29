/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Moving records to another company in the Console (objectstack#44086): which
 * records offer it, what a preview says a move would change, and a move of any
 * size.
 *
 * Offered where the record has a company to show, which is the one rule of the
 * company column (`offersOwningCompany`: an organization with two or more
 * companies, an object of the platform's own tables), and where the explain
 * engine answers the `transfer` operation with a definite allow.
 *
 * `userActions.transfer`, the object's switch for Change Owner, is not asked.
 * It is off by default on a detail under a master, whose owner means nothing,
 * while its company does. The server does not ask it either.
 *
 * ⛔ No permission arithmetic here, and nothing is allowed or refused by the
 * company a record is in. The server judges each record again and reports every
 * one that did not move.
 */

import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { offersOwningCompany } from '@object-ui/core';
import { useRecordVerdict } from '@object-ui/plugin-detail';
import { ownerIdOf, useObjectTransferAllowed, CHANGE_OWNER_FIELD } from './changeOwner.js';

/** The column that names a record's company. */
export const COMPANY_FIELD = 'owning_company_id';
/** The most records one call takes. */
const CALL_CAP = 500;

type ClientData = ReturnType<ObjectStackAdapter['getClient']>['data'];
export type MoveCompanyPreview = Awaited<ReturnType<ClientData['previewMoveToCompany']>>;
export type MoveCompanyReport = Awaited<ReturnType<ClientData['moveToCompany']>> & {
  /** What a later call failed with: the report holds what moved before it. */
  stopped?: string;
};
type DetailPreview = MoveCompanyPreview['details'][number];
type DetailOutcome = NonNullable<MoveCompanyReport['details']>[number];

/** The slice of an object definition the move reads. */
export interface MoveCompanyObjectDef {
  name?: string;
  label?: unknown;
  fields?: Record<string, unknown> | unknown[];
  [key: string]: unknown;
}

/** Do the records of this object have a company to show, and so one to change? */
export function recordsHaveCompany(objectDef: unknown): boolean {
  const fields = (objectDef as MoveCompanyObjectDef | null | undefined)?.fields;
  if (!fields || Array.isArray(fields)) return false;
  return offersOwningCompany(COMPANY_FIELD, fields[COMPANY_FIELD], objectDef);
}

/** What the record page's header reads to draw the action. */
export interface RecordMoveCompanyOffer {
  offered: boolean;
  /** Whether the record's transfer verdict is worth asking at all. */
  asks: boolean;
}

/**
 * The record page's gate. A record without an owner needs one question more:
 * its transfer verdict may be a claim (anybody the sharing model lets edit it
 * may take it), which needs no transfer grant. Moving it to another company
 * does, so there the answer for the object has to be an allow too.
 */
export function useRecordMoveCompanyOffer(
  objectDef: MoveCompanyObjectDef | null | undefined,
  recordId: string | undefined,
  record: Record<string, unknown> | null | undefined,
): RecordMoveCompanyOffer {
  const asks = recordsHaveCompany(objectDef) && !!objectDef?.name && !!recordId;
  const verdict = useRecordVerdict(objectDef?.name, recordId, 'transfer', asks);
  const unowned = asks && !!record && ownerIdOf(record[CHANGE_OWNER_FIELD]) === undefined;
  const granted = useObjectTransferAllowed(objectDef?.name, unowned && verdict === true);
  return { offered: asks && !!record && verdict === true && (!unowned || granted), asks };
}

/** A list's gate, asked for the object once a selection is open (see `useListChangeOwnerOffered`). */
export function useListMoveCompanyOffered(objectDef: MoveCompanyObjectDef | null | undefined, wanted: boolean): boolean {
  return useObjectTransferAllowed(objectDef?.name, recordsHaveCompany(objectDef) && wanted);
}

/** What moving the previewed records to one company would change. */
export interface MoveCompanyPlan {
  /** Records that would move. */
  records: number;
  /** Records that are in that company already. */
  unchanged: number;
  /** The details that could go along, each with how many, or that stay. */
  details: Array<DetailPreview & { movable: number }>;
  /** Everything that would move: the records, and the details that are ticked. */
  total: number;
}

export function moveCompanyPlan(preview: MoveCompanyPreview, companyId: string, ticked: ReadonlySet<string>): MoveCompanyPlan {
  const elsewhere = (counts: ReadonlyArray<{ companyId: string | null; count: number }>) =>
    counts.reduce((sum, entry) => (entry.companyId === companyId ? sum : sum + entry.count), 0);
  const all = preview.records.reduce((sum, entry) => sum + entry.count, 0);
  const away = elsewhere(preview.records);
  const records = away - (preview.unreached?.ids.length ?? 0);
  const details = preview.details
    .map((detail) => ({ ...detail, movable: elsewhere(detail.byCompany) - (detail.unreached?.count ?? 0) }))
    .filter((detail) => detail.movable > 0 || detail.unreached || detail.other > 0 || detail.none > 0);
  const along = details.reduce((sum, detail) => (ticked.has(detail.object) ? sum + detail.movable : sum), 0);
  return { records, unchanged: all - away, details, total: records + along };
}

export function failureText(err: unknown): string {
  const message = (err as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' && message ? message : String(err);
}

function chunksOf(ids: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let at = 0; at < ids.length; at += CALL_CAP) out.push(ids.slice(at, at + CALL_CAP));
  return out;
}

/**
 * The previews of a selection of any size, as one. With a company, they also
 * name the records it cannot take, because it holds their value of a field that
 * is unique inside a company (objectstack#44085). Two records of the selection
 * that hold one value and are asked in two calls are not found; the move finds
 * the later one.
 */
export async function previewInFull(
  preview: ClientData['previewMoveToCompany'], object: string, ids: readonly string[], companyId?: string,
): Promise<MoveCompanyPreview> {
  let whole: MoveCompanyPreview | undefined;
  for (const chunk of chunksOf(ids)) {
    const part = await preview(object, chunk, companyId === undefined ? {} : { companyId });
    if (!whole) { whole = part; continue; }
    whole = {
      ...whole,
      records: addCounts(whole.records, part.records),
      unavailable: whole.unavailable + part.unavailable,
      ...joined(whole, part),
      ...(part.unreached ? { unreached: { ...part.unreached, ids: [...whole.unreached?.ids ?? [], ...part.unreached.ids] } } : {}),
      details: part.details.reduce((details, more) => {
        const known = details.find((detail) => detail.object === more.object);
        if (!known) return [...details, more];
        const sum = {
          ...known, byCompany: addCounts(known.byCompany, more.byCompany), none: known.none + more.none, other: known.other + more.other,
          ...joined(known, more),
          ...(more.unreached ? { unreached: { ...more.unreached, count: (known.unreached?.count ?? 0) + more.unreached.count } } : {}),
          ...(more.notCompared === undefined ? {} : { notCompared: (known.notCompared ?? 0) + more.notCompared }),
        };
        return details.map((detail) => (detail === known ? sum : detail));
      }, whole.details),
    };
  }
  return whole!;
}

/** The duplicates two answers name; the key stays absent where neither has it. */
function joined<T>(a: { duplicates?: T[] }, b: { duplicates?: T[] }): { duplicates?: T[] } {
  return a.duplicates || b.duplicates ? { duplicates: [...a.duplicates ?? [], ...b.duplicates ?? []] } : {};
}

function addCounts(a: MoveCompanyPreview['records'], b: MoveCompanyPreview['records']): MoveCompanyPreview['records'] {
  const sum = new Map(a.map((entry) => [entry.companyId, entry.count]));
  for (const entry of b) sum.set(entry.companyId, (sum.get(entry.companyId) ?? 0) + entry.count);
  return [...sum].map(([companyId, count]) => ({ companyId, count }));
}

/**
 * Move a selection of any size, with the ticked details, and answer one report.
 *
 * One call takes 500 records and starts at most 500 details; the ones it did
 * not start it counts. Those are asked for again, naming the company they are
 * still in, until none is left or a call moves nothing more. A detail that is
 * refused is met again by each of those calls and is reported once.
 *
 * Only a first call that fails throws. After it records have moved, so a later
 * failure ends the move and the report says what had moved by then (`stopped`).
 */
export async function moveInFull(
  move: ClientData['moveToCompany'], object: string, ids: readonly string[], companyId: string, details: readonly string[],
): Promise<MoveCompanyReport> {
  let whole: MoveCompanyReport | undefined;
  const outcomes = new Map<string, DetailOutcome>();
  const add = (more: readonly DetailOutcome[]): void => {
    for (const outcome of more) {
      const known = outcomes.get(outcome.object);
      if (!known) { outcomes.set(outcome.object, outcome); continue; }
      const seen = new Set(known.failures.map((f) => f.id));
      const failures = [...known.failures, ...outcome.failures.filter((f) => !seen.has(f.id))];
      const readFailure = known.readFailure ?? outcome.readFailure;
      outcomes.set(outcome.object, {
        ...known, updated: known.updated + outcome.updated, remaining: known.remaining + outcome.remaining,
        failures, failed: failures.length, ...(readFailure ? { readFailure } : {}),
      });
    }
  };
  /** Ask again for what a call left; the count of its last answer stands. */
  const goOn = async (left: DetailOutcome[], masters: ReadonlyMap<string | null, string[]>): Promise<void> => {
    const names = left.filter((outcome) => outcome.remaining > 0).map((outcome) => outcome.object);
    add(left.map((outcome) => ({ ...outcome, remaining: 0 })));
    if (names.length === 0) return;
    for (const [from, group] of masters) {
      for (;;) {
        const { details: more = [] } = await move(object, group, { companyId, details: names, from });
        const again = more.some((outcome) => outcome.remaining > 0) && more.some((outcome) => outcome.updated > 0);
        add(again ? more.map((outcome) => ({ ...outcome, remaining: 0 })) : more);
        if (!again) break;
      }
    }
  };
  let stopped: string | undefined;
  for (const chunk of chunksOf(ids)) {
    try {
      const part = await move(object, chunk, { companyId, ...(details.length > 0 ? { details: [...details] } : {}) });
      whole = whole
        ? {
            ...whole, updated: whole.updated + part.updated, unchanged: whole.unchanged + part.unchanged, failed: whole.failed + part.failed,
            failures: [...whole.failures, ...part.failures], moved: [...whole.moved, ...part.moved],
          }
        : part;
      const masters = new Map<string | null, string[]>();
      for (const { id, from } of part.moved) masters.set(from, [...(masters.get(from) ?? []), id]);
      if (part.details) await goOn(part.details, masters);
    } catch (err) {
      if (!whole) throw err;
      stopped = failureText(err);
      break;
    }
  }
  return { ...whole!, ...(outcomes.size > 0 ? { details: [...outcomes.values()] } : {}), ...(stopped === undefined ? {} : { stopped }) };
}

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A business unit that gets another kind or another parent (objectstack#44086):
 * which writes are worth asking about, and the move of the records the person
 * ticked, after the write is stored.
 *
 * What the save would do is the server's answer (`previewUnitCompanyChange`).
 * The records are moved through the door every move takes (`moveInFull`), as the
 * person, so nothing here decides who may move what.
 */

import { getRecordDisplayName } from '@object-ui/core';
import type { ObjectStackAdapter, PendingWrite } from '@object-ui/data-objectstack';
import { COMPANY_FIELD, failureText, moveInFull, type MoveCompanyReport } from './moveCompany.js';

const PARENT_FIELD = 'parent_business_unit_id';
const OWNER_FIELD = 'owner_id';
const PRIMARY_UNIT_FIELD = 'primary_business_unit_id';

type ClientData = ReturnType<ObjectStackAdapter['getClient']>['data'];
export type UnitCompanyChange = Parameters<ClientData['previewUnitCompanyChange']>[0][number];
export type UnitCompanyPreview = Awaited<ReturnType<ClientData['previewUnitCompanyChange']>>;
export type UnitCompanyGroup = UnitCompanyPreview['groups'][number];

/** How many records one page of a move holds: what one call of the move takes. */
const PAGE = 500;
/** How many ids one filter names. */
const IDS = 200;
/** How many records that did not move are shown by name. */
export const NAMED_FAILURES = 50;

/** The id a reference holds in a write: bare, expanded, or `null` for a cleared one. */
function referenceId(value: unknown): string | null {
  const id = value && typeof value === 'object' ? (value as { id?: unknown }).id : value;
  return typeof id === 'string' && id !== '' ? id : typeof id === 'number' ? String(id) : null;
}

/**
 * The changes in a write of business units that can move anybody to another
 * company, and per change the place of its record in the write.
 */
export function unitChangesOf(records: PendingWrite['records']): { changes: UnitCompanyChange[]; at: number[] } {
  const changes: UnitCompanyChange[] = [];
  const at: number[] = [];
  records.forEach(({ id, data }, index) => {
    if (!('kind' in data || PARENT_FIELD in data)) return;
    changes.push({
      unitId: id,
      ...(typeof data.kind === 'string' && data.kind !== '' ? { kind: data.kind } : {}),
      ...(PARENT_FIELD in data ? { parentId: referenceId(data[PARENT_FIELD]) } : {}),
    });
    at.push(index);
  });
  return { changes, at };
}

/** The records a group means. */
export const recordCount = (group: UnitCompanyGroup): number => group.objects.reduce((sum, entry) => sum + entry.count, 0);

/** Of one object: what moved, and every record that did not. */
export interface UnitMoveOutcome {
  object: string;
  label: string;
  company: string;
  report: MoveCompanyReport;
  /** The names of the first records that did not move, by id. */
  names: ReadonlyMap<string, string>;
}

function plus(a: MoveCompanyReport | undefined, b: MoveCompanyReport): MoveCompanyReport {
  if (!a) return b;
  const details = new Map((a.details ?? []).map((outcome) => [outcome.object, outcome]));
  for (const outcome of b.details ?? []) {
    const known = details.get(outcome.object);
    details.set(outcome.object, known ? {
      ...known, updated: known.updated + outcome.updated, failed: known.failed + outcome.failed, remaining: known.remaining + outcome.remaining,
      failures: [...known.failures, ...outcome.failures], ...(known.readFailure ?? outcome.readFailure ? { readFailure: known.readFailure ?? outcome.readFailure } : {}),
    } : outcome);
  }
  return {
    ...a, updated: a.updated + b.updated, unchanged: a.unchanged + b.unchanged, failed: a.failed + b.failed,
    failures: [...a.failures, ...b.failures], moved: [...a.moved, ...b.moved], ...(details.size > 0 ? { details: [...details.values()] } : {}),
    ...(b.stopped === undefined ? {} : { stopped: b.stopped }),
  };
}

/** Did everything go as asked? */
export function movedInFull({ report }: UnitMoveOutcome): boolean {
  return report.stopped === undefined && report.failed === 0 && !report.details?.some((outcome) => outcome.failed > 0 || outcome.remaining > 0 || outcome.readFailure);
}

/** So many of `ids` at a time. */
const chunks = (ids: string[]): string[][] =>
  Array.from({ length: Math.ceil(ids.length / IDS) }, (_, index) => ids.slice(index * IDS, (index + 1) * IDS));

/** The ids `where` matches, a page at a time in their order, each page after the last id. */
async function* idPages(data: ClientData, object: string, where: Record<string, unknown>): AsyncGenerator<string[]> {
  let last: string | undefined;
  for (;;) {
    const { records } = await data.query<{ id: string }>(object, {
      where: last === undefined ? where : { ...where, id: { $gt: last } },
      fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }], limit: PAGE,
    });
    const ids = records.map((record) => String(record.id));
    if (ids.length > 0) yield ids;
    if (ids.length < PAGE) return;
    last = ids[ids.length - 1];
  }
}

/** The records a group means, as filters: by company, or by its people too. The server's preview says why their ids are read first. */
async function filtersOf(data: ClientData, { reason, from, unitIds = [] }: UnitCompanyGroup): Promise<Array<Record<string, unknown>>> {
  const company = { [COMPANY_FIELD]: from?.id ?? null };
  if (reason === 'unit') return [company];
  const owners: string[] = [];
  for (const units of chunks(unitIds)) {
    for await (const ids of idPages(data, 'sys_user', { [PRIMARY_UNIT_FIELD]: { $in: units } })) owners.push(...ids);
  }
  return chunks(owners).map((ids) => ({ [OWNER_FIELD]: { $in: ids }, ...company }));
}

/**
 * Move the records a group means to `company`. They are read again here: a moved
 * one stops matching and a refused one does not, so a page starts after the last
 * id and never at an offset.
 *
 * A call that fails ends the move: the last outcome then says so (`stopped`), and
 * holds what had moved of its object by then.
 */
export async function moveGroup(
  adapter: Pick<ObjectStackAdapter, 'getClient' | 'getObjectSchema'>,
  group: UnitCompanyGroup,
  company: { id: string; name: string },
  onProgress: (records: number) => void,
): Promise<UnitMoveOutcome[]> {
  const { data } = adapter.getClient();
  let filters: Array<Record<string, unknown>> | undefined;
  const out: UnitMoveOutcome[] = [];
  for (const { object, label, along } of group.objects) {
    let report: MoveCompanyReport | undefined;
    try {
      filters ??= await filtersOf(data, group);
      move: for (const filter of filters) {
        for await (const ids of idPages(data, object, filter)) {
          report = plus(report, await moveInFull((o, some, request) => data.moveToCompany(o, some, request), object, ids, company.id, along.map((detail) => detail.object)));
          onProgress(ids.length);
          if (report.stopped !== undefined) break move;
        }
      }
    } catch (err) {
      const none = { object, field: COMPANY_FIELD, companyId: company.id, updated: 0, unchanged: 0, failed: 0, failures: [], moved: [] };
      report = { ...(report ?? none), stopped: failureText(err) };
    }
    if (!report) continue;
    out.push({ object, label, company: company.name, report, names: await namesOf(adapter, object, report.failures.slice(0, NAMED_FAILURES).map((f) => f.id)) });
    if (report.stopped !== undefined) break;
  }
  return out;
}

/** What people call these records; one that cannot be read is left out. */
async function namesOf(adapter: Pick<ObjectStackAdapter, 'getClient' | 'getObjectSchema'>, object: string, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  try {
    const [schema, { records }] = await Promise.all([
      adapter.getObjectSchema(object),
      adapter.getClient().data.query<Record<string, unknown>>(object, { where: { id: { $in: ids } }, limit: ids.length }),
    ]);
    return new Map(records.map((record) => [String(record.id), getRecordDisplayName(schema as never, record)]));
  } catch {
    return new Map();
  }
}

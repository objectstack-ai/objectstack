// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7] The primary-record arm of the private read scope of
 * `sys_task` and `sys_note`: whoever may read the record a task or a note
 * names (`object_name` + `record_id`) reads the row.
 *
 * One more disjunct per parent object P of the `$or`
 * `SharingService.buildReadFilter` answers, beside the owner match, the queue
 * match, the share-grant leaf and the pending-approval ids:
 *
 *     { object_name: P, record_id: { $in: ReadableIds.of(P) } }
 *
 * The leaf is the engine's (ADR-0139 D1, D2): composed from P's own
 * `canReadObject` and `getReadFilter`, so the record's grant, sharing, RLS and
 * tenant wall decide who reads through it, and no second derivation of "may
 * read the record" exists here. READ only: `buildWriteFilter`, `checkEdit`
 * and `checkDelete` read no pointer, so a derived reader edits and deletes
 * nothing, the pointer included.
 *
 * The arm WIDENS, so every closed answer leaves it out and the row stays
 * private (creator, assignee, share), decided up front and ⛔ never by
 * catching a refusal:
 *
 *  - an EXTERNAL principal derives nothing (D7.6, ADR-0099 D3);
 *  - a driver that compiles no leaf gets no arm (D7.4), asked of the engine;
 *  - a parent that would close a cycle, pass the depth bound or sit in one of
 *    D5's classes gets no arm (D7.2, D7.3; `judgePrimaryRecordParents`,
 *    `@objectstack/core`).
 *
 * One failure is NOT closed by omission: the object names the pointers hold
 * (D7.5). A scope without its arms, served as the whole answer, is a short
 * list, so a failure to obtain the names throws and the sharing scope fails
 * with it.
 */

import { ReadableIds } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  derivesReadFromPrimaryRecord,
  isExternalAudienceContext,
  judgePrimaryRecordParents,
  withheldPrimaryRecordParents,
  PRIMARY_RECORD_READ_OBJECTS,
  type ParentReadPlanEngine,
  type PrimaryRecordParentRefusal,
} from '@objectstack/core';

/** The pointer pair's object column. */
const POINTER_OBJECT_COLUMN = 'object_name';
/** The pointer pair's record column. */
const POINTER_RECORD_COLUMN = 'record_id';
const HELD_COUNT_ALIAS = 'held';
const SYSTEM_CTX = { isSystem: true } as const;

/** The engine slice the arm reads. */
export type PrimaryRecordArmEngine = ParentReadPlanEngine & {
  /**
   * [ADR-0139 D7.4] Whether the driver that stores an object compiles a
   * composed leaf (`IObjectQLEngine.compilesReadableIdsLeafFor`). Optional:
   * an engine without it cannot say, and no arm is written.
   */
  compilesReadableIdsLeafFor?(object: string): boolean;
  /** ObjectQL `aggregate`: the grouped read the held names are obtained by. */
  aggregate?(object: string, query: any, options?: any): Promise<any[]>;
  /** The driver of an object, named in the boot report. */
  getDriverForObject?(object: string): { readonly name?: unknown } | undefined;
};

/**
 * [ADR-0139 D7.5] The object names the `object_name` column of `object`
 * holds, as of this read: one grouped read under the system context, over
 * the `(object_name, record_id)` index both objects declare. Never cut at a
 * bound, and complete for the rows stored when it runs (ADR-0139 O6: a name
 * set the pointer's writer keeps would have to be stored to hold across
 * nodes; the read is answered by that index alone). It reads across
 * organizations: a superset is correct, because an arm for a name no row of
 * the caller's holds selects nothing.
 *
 * Throws when the engine cannot run the read or the read fails: the caller's
 * scope fails with it (module header).
 */
export async function heldPrimaryRecordObjects(engine: PrimaryRecordArmEngine, object: string): Promise<string[]> {
  if (typeof engine.aggregate !== 'function') {
    throw new Error(
      `[sharing] the read scope of '${object}' needs the object names its ${POINTER_OBJECT_COLUMN} column holds ` +
        '(ADR-0139 D7.5), and this engine has no aggregate() to read them with',
    );
  }
  const groups = await engine.aggregate(
    object,
    {
      where: { [POINTER_OBJECT_COLUMN]: { $ne: null } },
      groupBy: [POINTER_OBJECT_COLUMN],
      // Counted over the pointer column itself, so the index alone answers:
      // counting `id` reads every pointed row's table page as well (about
      // eight times the cost on SQLite; PostgreSQL and MySQL not measured).
      aggregations: [{ function: 'count', field: POINTER_OBJECT_COLUMN, alias: HELD_COUNT_ALIAS }],
    },
    { context: SYSTEM_CTX },
  );
  const names = new Set<string>();
  for (const group of Array.isArray(groups) ? groups : []) {
    const name = (group as Record<string, unknown> | null)?.[POINTER_OBJECT_COLUMN];
    if (typeof name === 'string' && name !== '') names.add(name);
  }
  return [...names].sort();
}

/**
 * The arms of one read of `object` by `context`: empty for every object but
 * `sys_task` and `sys_note`, for an external principal, on a driver that
 * compiles no leaf, and when no pointer names a parent an arm can be written
 * for. Throws when the held names cannot be obtained.
 */
export async function primaryRecordReadArms(
  engine: PrimaryRecordArmEngine,
  object: string,
  context: ExecutionContext,
): Promise<Array<Record<string, unknown>>> {
  if (!derivesReadFromPrimaryRecord(object)) return [];
  if (isExternalAudienceContext(context)) return [];
  if (typeof engine.compilesReadableIdsLeafFor !== 'function' || engine.compilesReadableIdsLeafFor(object) !== true) {
    return [];
  }
  const held = await heldPrimaryRecordObjects(engine, object);
  if (held.length === 0) return [];
  const judged = judgePrimaryRecordParents(engine, object, held);
  if (judged === null) return [];
  return judged.parents.map((parent) => ({
    [POINTER_OBJECT_COLUMN]: parent,
    [POINTER_RECORD_COLUMN]: { $in: ReadableIds.of(parent) },
  }));
}

/** What boot says about one work object: the driver that gets no arm, or the objects that are never its parents. */
export interface PrimaryRecordArmReport {
  object: string;
  /** Set when the object's driver compiles no leaf: no arm is written at all (D7.4). */
  driverWithoutLeaf?: string;
  /** The engine has no `compilesReadableIdsLeafFor` to ask: no arm is written for this object. */
  engineWithoutMember?: true;
  /** Registered, served by the data door, and never a parent (D7.2, D7.3). */
  withheld: PrimaryRecordParentRefusal[];
}

/**
 * [ADR-0139 D7.2, D7.3, D7.4] The boot report's reading, per registered work
 * object: registry, registrations, bindings and the driver's declaration
 * only. An instrument, never a gate: the arm is judged again on every read.
 */
export function primaryRecordArmReport(engine: PrimaryRecordArmEngine): PrimaryRecordArmReport[] {
  const reports: PrimaryRecordArmReport[] = [];
  const registered = new Set(
    (engine.registry?.getAllObjects?.() ?? []).map((schema) => (schema as { name?: unknown } | null)?.name),
  );
  for (const object of PRIMARY_RECORD_READ_OBJECTS) {
    if (!registered.has(object)) continue;
    // An engine without the member writes no arm either (`primaryRecordReadArms`
    // asks for the function first), so boot says that too: the withheld-objects
    // line below would read as if every other object derived.
    if (typeof engine.compilesReadableIdsLeafFor !== 'function') {
      reports.push({ object, engineWithoutMember: true, withheld: [] });
      continue;
    }
    if (engine.compilesReadableIdsLeafFor(object) !== true) {
      let driver: { readonly name?: unknown } | undefined;
      try {
        driver = engine.getDriverForObject?.(object);
      } catch {
        driver = undefined;
      }
      const name = typeof driver?.name === 'string' && driver.name !== '' ? driver.name : 'unknown';
      reports.push({ object, driverWithoutLeaf: name, withheld: [] });
      continue;
    }
    reports.push({ object, withheld: withheldPrimaryRecordParents(engine, object) ?? [] });
  }
  return reports;
}

/** The boot report's log. */
export interface PrimaryRecordArmBootLog {
  info?: (message: string, meta?: Record<string, unknown>) => void;
  warn?: (message: string, meta?: Record<string, unknown>) => void;
}

/** Why an object is never a parent, as the boot report words it. */
const WITHHELD_BECAUSE: Readonly<Record<string, string>> = {
  'work-object': 'a task or a note is never read through a task or a note',
  'reaches-work-object': 'its own read access is derived from a task or a note',
  'chain-depth': 'its chain of derived read access is too deep to compose once a task is read through it',
  'object-middleware': 'it, or an object its read access is derived from, is narrowed by an object-scoped read middleware',
  'federated-parent': 'it, or an object its read access is derived from, is stored on another datasource',
  'storage-name': 'it, or an object its read access is derived from, is stored under another name than its own (the legacy namespace__name form)',
  'cannot-classify': 'it, or an object its read access is derived from, cannot be classified',
};

/**
 * [ADR-0139 D7.2, D7.3, D7.4] Say once, at `kernel:bootstrapped`, where a task
 * or a note derives no read access from its primary record: on a driver that
 * compiles no leaf, and through each object that is never a parent. A
 * functional narrowing the deployment can see (a row there is read by its
 * creator, its assignee and a share), so `warn` for the driver and `info` for
 * the objects, and ⛔ never a refusal: a detail mastered by `sys_task` is
 * legal metadata, and only the derivation through it is withheld. Returns
 * what it read.
 */
export function reportPrimaryRecordArmAtBoot(
  engine: PrimaryRecordArmEngine | undefined,
  log?: PrimaryRecordArmBootLog,
): PrimaryRecordArmReport[] {
  if (!engine) return [];
  const reports = primaryRecordArmReport(engine);
  for (const report of reports) {
    if (report.engineWithoutMember === true) {
      log?.warn?.(
        `SharingServicePlugin: this engine has no compilesReadableIdsLeafFor(), so whether the driver that stores ` +
          `'${report.object}' compiles a readable-ids subquery cannot be asked, and a row there is not read through ` +
          'its primary record: it is read by its creator, its assignee and a share, as before (ADR-0139 D7.4).',
        { object: report.object },
      );
      continue;
    }
    if (report.driverWithoutLeaf !== undefined) {
      log?.warn?.(
        `SharingServicePlugin: '${report.object}' is stored by driver '${report.driverWithoutLeaf}', which compiles no ` +
          'readable-ids subquery (its supports.readableIdsLeaf is not declared), so a row there is not read through ' +
          'its primary record: it is read by its creator, its assignee and a share, as before (ADR-0139 D7.4). ' +
          `Store '${report.object}' on a driver that declares it (the SQL drivers do) to have a reader of the ` +
          'record read the row.',
        { object: report.object, driver: report.driverWithoutLeaf },
      );
      continue;
    }
    if (report.withheld.length === 0) continue;
    log?.info?.(
      `SharingServicePlugin: a row of '${report.object}' whose primary record is of one of these objects is not ` +
        'read through that record; it is read by its creator, its assignee and a share (ADR-0139 D7.2, D7.3): ' +
        report.withheld.map((r) => `'${r.object}' (${WITHHELD_BECAUSE[r.why] ?? r.why})`).join('; ') + '.',
      { object: report.object, withheld: report.withheld },
    );
  }
  return reports;
}

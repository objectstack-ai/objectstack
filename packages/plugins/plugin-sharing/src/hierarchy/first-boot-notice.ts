// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The line of the first boot on which the record depths `unit`,
 * `unit_and_below` and `own_and_reports` apply without a distribution's
 * resolver (ADR-0057).
 *
 * A deployment that declared one of them and had no resolver kept every person
 * to their own records. From this release the resolver comes with the platform,
 * so the declared depth begins to apply at the upgrade. This names the
 * permission sets and objects it begins to apply on, once per deployment.
 *
 * ## Once, by the deployment ledger
 *
 * The row {@link RECORD_DEPTHS_APPLY_ID} in `sys_migration` records that it was
 * settled, and how. It is a receipt: `verified_at: null`, `blocking: 0`. No
 * reader takes it for a migration that ran or is owed: each asks the ledger for
 * its own id, and no gate passes on a row that is not verified. Settled without a word:
 *
 *  - a database this boot created from empty: nothing ran before it;
 *  - a deployment whose distribution registered its own resolver: the depths
 *    applied already;
 *  - no permission set that declares one of the depths.
 *
 * Whatever cannot be read or recorded is told, not assumed: with no ledger, or
 * one that cannot be read or written, the line comes again at the next boot. If
 * the permission sets cannot be read, nothing is recorded and the next boot
 * asks again. A receipt the store refuses is logged, unless another replica wrote
 * it first.
 *
 * Only the boot that created the database can tell that it is new: to the next one
 * it is a database an earlier release made. So on a new database
 * (`isNewDatabase`) the caller settles the notice before the boot ends, where a
 * shutdown cannot drop it (`hierarchy-wiring.ts`).
 */

import { securityCatalogReaderOf } from '@objectstack/core';
import { findHierarchyScopeGrants } from '@objectstack/spec/security';
import type { DATA_MIGRATION_FLAG_OBJECT, DataMigrationFlag } from '@objectstack/spec/system';

/**
 * The ledger row of this notice. Spelled here, not in `@objectstack/spec/system`:
 * the writer and the only reader are this module.
 */
export const RECORD_DEPTHS_APPLY_ID = 'sharing-record-depths-apply';

/** The deployment ledger; the type ties it to the spec's name for it. */
const LEDGER: typeof DATA_MIGRATION_FLAG_OBJECT = 'sys_migration';

/** How many permission sets the line names; the ledger row holds them all. */
const NAMED_SETS = 20;
/** How many objects it names beside each. */
const NAMED_OBJECTS = 10;

const SYSTEM = { isSystem: true } as const;

/** The engine surface the notice needs; each part is optional and its absence is read as "cannot say". */
export interface NoticeEngine {
  getObject?(name: string): unknown;
  findOne?(object: string, query: Record<string, unknown>): Promise<unknown>;
  insert?(object: string, row: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  getDriverForObject?(object: string): { getSchemaSyncStats?(): { created: number; existing: number } | undefined } | undefined;
}

export interface FirstBootNoticeInput {
  readonly engine: NoticeEngine;
  /** The metadata service, asked for the permission sets where no security catalog is bound to the engine. */
  readonly metadata?: { list?(type: string): Promise<unknown> | unknown } | null;
  /** Does a distribution's own resolver answer on this deployment? */
  readonly distributionResolver: boolean;
  readonly logger: { warn(message: string): void };
  readonly now?: Date;
}

/** A permission set with the objects it declares a hierarchy depth on. */
export interface DeclaredDepths {
  readonly permissionSet: string;
  readonly objects: readonly string[];
}

export type FirstBootNoticeOutcome =
  /** The ledger holds the row already. */
  | 'settled_before'
  | 'new_database'
  | 'distribution_resolver'
  | 'nothing_declared'
  /** The permission sets could not be read: nothing was recorded. */
  | 'unreadable'
  | 'told';

/** The permission sets that declare a hierarchy depth, by name, with their objects. */
export function declaredDepths(permissionSets: readonly unknown[]): DeclaredDepths[] {
  const bySet = new Map<string, Set<string>>();
  for (const { permissionSet, object } of findHierarchyScopeGrants(permissionSets)) {
    bySet.set(permissionSet, (bySet.get(permissionSet) ?? new Set()).add(object));
  }
  return [...bySet].map(([permissionSet, objects]) => ({ permissionSet, objects: [...objects].sort() }))
    .sort((a, b) => a.permissionSet.localeCompare(b.permissionSet));
}

/** `names`, the first `most` of them and how many are left out. */
const listed = (names: readonly string[], most: number, separator: string): string =>
  names.slice(0, most).join(separator) + (names.length > most ? `${separator}and ${names.length - most} more` : '');

/** The line itself. */
export function recordDepthsApplyNotice(declared: readonly DeclaredDepths[]): string {
  const sets = declared.map(({ permissionSet, objects }) => `'${permissionSet}' (${listed(objects, NAMED_OBJECTS, ', ')})`);
  return (
    '[sharing] the record depths unit, unit_and_below and own_and_reports apply on this deployment from now on. ' +
    'If it ran without a hierarchy resolver before, the people who hold these permission sets were kept to their own ' +
    `records and now reach what the depth declares: ${listed(sets, NAMED_SETS, '; ')}. ` +
    "To keep a set to a person's own records, set its depth on the object to 'own'. " +
    '`os migrate record-depth` lists the change for each person.'
  );
}

/** Every permission set of the deployment, or `null` when they cannot be read. */
export async function readPermissionSets({ engine, metadata }: Pick<FirstBootNoticeInput, 'engine' | 'metadata'>): Promise<unknown[] | null> {
  try {
    const catalog = securityCatalogReaderOf(engine);
    if (catalog) return (await catalog.list('permission')).map((entry) => ({ ...entry.definition, name: entry.name }));
    const sets = await metadata?.list?.('permission');
    return Array.isArray(sets) ? sets : null;
  } catch {
    return null;
  }
}

/** Is the notice settled on this deployment? "Cannot say" is no. */
async function isSettled(engine: NoticeEngine): Promise<boolean> {
  try {
    if (!engine.getObject?.(LEDGER)) return false;
    const row = await engine.findOne?.(LEDGER, { where: { id: RECORD_DEPTHS_APPLY_ID }, context: SYSTEM });
    return (row as { id?: unknown } | null | undefined)?.id === RECORD_DEPTHS_APPLY_ID;
  } catch {
    return false;
  }
}

/** Did this boot create the store that holds the ledger? It asks the driver's tally, not the database. "Cannot say" is no. */
export function isNewDatabase(engine: NoticeEngine): boolean {
  try {
    if (!engine.getObject?.(LEDGER)) return false;
    const stats = engine.getDriverForObject?.(LEDGER)?.getSchemaSyncStats?.();
    return stats !== undefined && stats.existing === 0 && stats.created > 0;
  } catch {
    return false;
  }
}

/**
 * Write the receipt. One that cannot be written is logged and never thrown: the
 * next boot asks the question again. Another replica that wrote the row first
 * settled it as well, so its refusal of ours is no failure.
 */
async function settle({ engine, logger, now = new Date() }: FirstBootNoticeInput, outcome: FirstBootNoticeOutcome, declared: readonly DeclaredDepths[] = []): Promise<void> {
  const at = now.toISOString();
  const row: DataMigrationFlag = {
    id: RECORD_DEPTHS_APPLY_ID, last_run_at: at, applied_at: at, verified_at: null, blocking: 0,
    details: JSON.stringify({ outcome, ...(declared.length > 0 ? { permissionSets: declared } : {}) }),
  };
  try {
    if (!engine.getObject?.(LEDGER)) return;
    await engine.insert?.(LEDGER, { ...row, created_at: at, updated_at: at }, { context: SYSTEM });
  } catch (error) {
    if (await isSettled(engine)) return;
    logger.warn(
      `[sharing] the receipt '${RECORD_DEPTHS_APPLY_ID}' (${outcome}) could not be written to ${LEDGER}: ` +
        `${error instanceof Error ? error.message : String(error)}. Nothing else depends on it; until it is written, ` +
        'a later boot can say again, or for the first time, that the record depths begin to apply.',
    );
  }
}

/** Say the line if it is owed, and record that it is settled (module doc). Never throws. */
export async function noticeRecordDepthsApply(input: FirstBootNoticeInput): Promise<FirstBootNoticeOutcome> {
  if (await isSettled(input.engine)) return 'settled_before';
  const quiet = input.distributionResolver ? 'distribution_resolver' : isNewDatabase(input.engine) ? 'new_database' : null;
  if (quiet) {
    await settle(input, quiet);
    return quiet;
  }
  const sets = await readPermissionSets(input);
  if (sets === null) return 'unreadable';
  const declared = declaredDepths(sets);
  const outcome = declared.length > 0 ? 'told' : 'nothing_declared';
  if (declared.length > 0) input.logger.warn(recordDepthsApplyNotice(declared));
  await settle(input, outcome, declared);
  return outcome;
}

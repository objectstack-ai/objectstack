// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Generated indexes a platform release stopped declaring, named one by one,
 * whose drop the orphan arm of `diffManagedIndexes` reports as `safe`.
 *
 * The orphan arm reports every undeclared index with ObjectStack's generated
 * naming as a `destructive` `drop_index`, and it is right to: a generated name
 * is a heuristic, and an index the differ could not recreate is never proposed
 * for deletion on a guess (the rule stated beside the arm). That stays the
 * answer for every orphan this list does not name, a UNIQUE one above all,
 * which enforces a constraint.
 *
 * An entry here is the opposite case, known rather than guessed: the platform
 * itself generated the index, a platform release removed its declaration, and
 * the index is a plain lookup index (never UNIQUE) over a column the table
 * keeps. Dropping it removes no row, no value and no constraint, and the
 * additive sync builds it again under the same name if a later declaration
 * asks for it. Left `destructive`, every database that predates the release
 * meets a step labelled destructive in `os migrate plan`, a `[schema-drift]`
 * line on every boot, and a `--allow-destructive` run to clear something the
 * platform knows is harmless. As `safe`, a plain `os migrate apply` drops it,
 * and dev `autoMigrate: 'safe'` drops it at boot.
 *
 * Matched exactly: the table, the physical name, the key columns in order,
 * non-unique, no partial predicate, no expression key part, no hash shadow.
 * An index that differs in any of those is not the one this release retired,
 * and keeps the general arm's answer.
 *
 * ⛔ Never add a UNIQUE index here, or a name derived by pattern: one entry per
 * retired index, each with the release that retired it and the reason in the
 * operator's words.
 */

import type { PhysicalIndex } from './schema-drift.js';

/** One generated index a platform release stopped declaring. */
export interface RetiredGeneratedIndex {
  table: string;
  /** The physical name the sync gave it (`buildIndexName(table, columns, false)`). */
  indexName: string;
  columns: readonly string[];
  /** Always `false`: a UNIQUE index enforces a constraint and is never declared safe to drop here. */
  unique: false;
  /** The release that stopped declaring it, as the operator upgrades to it. */
  retiredIn: string;
  /** Why nothing reads it any more, in the operator's words; completes "…no longer declares it: <why>". */
  why: string;
}

export const RETIRED_GENERATED_INDEXES: readonly RetiredGeneratedIndex[] = Object.freeze([
  {
    // plugin-sharing's assignment rule stopped declaring its own
    // `organization_id` and its `{ fields: ['organization_id'] }` index: the
    // column is the platform's tenant column since, and the platform declares
    // that column's index only on a walled deployment (`provisionTenantScopeIndex`
    // in `@objectstack/objectql`). There the index is declared again under this
    // same name and never reaches the orphan arm; on an unwalled deployment
    // nothing filters by organization and the index is dead weight.
    table: 'sys_assignment_rule',
    indexName: 'idx_sys_assignment_rule_organization_id',
    columns: ['organization_id'],
    unique: false,
    retiredIn: '19.0',
    why:
      "the rule's organization became the platform's tenant column, which the platform indexes only on a deployment " +
      'that walls organizations apart, and this one does not',
  },
  {
    // plugin-audit's amendment ledger keys one chain by `(sealed_object,
    // chain_key)` since. MySQL and MariaDB refuse the three-column key in
    // utf8mb4 (3,076 bytes against a limit of 3,072), so the databases that
    // have this index are mostly on other servers.
    table: 'sys_audit_amendment',
    indexName: 'idx_sys_audit_amendment_sealed_object_chain_key_kind',
    columns: ['sealed_object', 'chain_key', 'kind'],
    unique: false,
    retiredIn: '19.1',
    why: 'an index on its first two columns takes its place, because MySQL and MariaDB cannot build the three-column one',
  },
]);

/**
 * The {@link RETIRED_GENERATED_INDEXES} entry this physical index on `table`
 * is, or `undefined` when it is not exactly one of them.
 */
export function retiredGeneratedIndex(table: string, index: PhysicalIndex): RetiredGeneratedIndex | undefined {
  if (index.unique || index.primary || index.partial) return undefined;
  if ((index.expressions?.length ?? 0) > 0 || (index.nullSafeColumns?.length ?? 0) > 0 || index.shadowKey) return undefined;
  return RETIRED_GENERATED_INDEXES.find(
    (r) =>
      r.table === table &&
      r.indexName === index.name &&
      r.columns.length === index.columns.length &&
      r.columns.every((c, i) => index.columns[i] === c),
  );
}

/** The drift message for the drop of a retired generated index: what it is, why it goes, and the command. */
export function retiredGeneratedIndexDropMessage(r: RetiredGeneratedIndex): string {
  return (
    `${r.table}: index '${r.indexName}' (${r.columns.join(', ')}) was generated by an earlier release, and ${r.retiredIn} ` +
    `no longer declares it: ${r.why}. It is a plain lookup index that enforces no constraint, so dropping it loses no ` +
    `data. Expected after upgrading to ${r.retiredIn} — "os migrate apply" drops it.`
  );
}

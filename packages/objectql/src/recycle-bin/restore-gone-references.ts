// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47088, ADR-0148 D2] What a restore does with an OPTIONAL reference whose
 * target is gone: the row comes back with the field empty, and the restore's
 * answer names it. A required lookup refuses instead (`restore.ts`).
 *
 * ## The rule
 *
 * A delete empties every live reference to the record it removes. A row that
 * was itself in the recycle bin then was not live, so that delete passed it by.
 * The restore clears it as a `set_null` delete clears a live one, whatever the
 * delete rule of the field: a single-valued field becomes `null`, and a
 * multi-valued one loses that member and keeps the rest, `null` when none is left.
 *
 * Gone is neither live nor a row of the same entry, as it is for a required
 * lookup. When ANOTHER entry holds the target, the emptied reference is added to
 * that entry's `clearedReferences`, so restoring the target fills the field
 * again while nothing has changed it, as it does for a row that was live. Two
 * restores that add to one entry at the same moment can lose one of the two
 * additions; that field then stays empty, as the answer said.
 *
 * ## Which fields
 *
 * `lookup` and `tree` fields that are not `required`. Left as they stood:
 *
 *   - a `master_detail`, and a required `lookup`: they refuse. A required `tree`
 *     does neither, and is written as it was;
 *   - a `user` field, which a delete leaves alone unless it declares otherwise;
 *   - the platform's own columns (`created_by`, `owner_id`, the organization and
 *     its siblings): who made a record, and whose it is, comes back as it was;
 *   - a field whose column refuses `null` (`storage.notNull`): an empty value
 *     would keep the whole entry from coming back;
 *   - the lookup of an amount's `homeAmount.rateFrom`: empty, it would convert the
 *     amount at another rate, and the engine never falls back to that rate by
 *     itself ([ADR-0144 D5]). A write that converts the amount refuses until
 *     somebody clears or corrects the lookup;
 *   - a reference whose target cannot be checked: its object is not registered,
 *     or the read of it fails, which is logged. An optional field refuses
 *     nothing, so the restore goes on.
 */

import { homeAmountRateFromOf, injectedSystemColumnDefs, type RecycleBinClearedReference, type RecycleBinSnapshotRow } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { Logger } from '@objectstack/core';
import { redactBoundStatement } from '@objectstack/types';
import { resolveTenantFieldName } from '../tenancy/system-write-organization.js';

/** A field that came back empty, or without one of its records, because that record is gone. */
export interface EmptiedReference {
  readonly object: string;
  readonly id: string;
  readonly field: string;
}

/** An emptied reference and the object it links to. */
export interface GoneReference extends EmptiedReference {
  readonly target: string;
}

/** What {@link emptyGoneReferences} answers. */
export interface GoneReferences {
  /** The entry's rows as they are written: a row that lost no reference is the snapshot's own. */
  readonly rows: RecycleBinSnapshotRow[];
  readonly emptied: readonly GoneReference[];
  /** The emptied references whose target another entry holds, by that entry's id. */
  readonly handedOver: ReadonlyMap<string, readonly RecycleBinClearedReference[]>;
}

interface ReferenceHost {
  readonly _registry: { getObject(name: string): unknown };
  readonly logger: Pick<Logger, 'warn'>;
  find(object: string, query?: any): Promise<any[]>;
}

/** How many ids one read of {@link liveTargets} asks for. */
const TARGET_PROBE_SIZE = 200;

const keyOf = (object: string, id: string) => `${object}\u0000${id}`;

/** The ids a stored reference holds, one or several. An expanded record is not an id. */
export function storedReferenceIds(stored: unknown): string[] {
  return (Array.isArray(stored) ? stored : [stored])
    .filter((v) => v !== null && v !== undefined && v !== '' && typeof v !== 'object')
    .map(String);
}

/**
 * Which of the `asked` ids, by object, exist. The question is whether the record
 * exists, not whether the caller may read it, so the read is the system's, over
 * every organization. An object whose read fails is absent from the answer and
 * logged, unless `refuses` says that its error ends the restore.
 */
export async function liveTargets(
  host: ReferenceHost,
  asked: ReadonlyMap<string, ReadonlySet<string>>,
  context: ExecutionContext | undefined,
  refuses: (error: unknown) => boolean,
): Promise<Map<string, ReadonlySet<string>>> {
  const system = { ...(context?.transaction !== undefined ? { transaction: context.transaction } : {}), isSystem: true } as ExecutionContext;
  const live = new Map<string, ReadonlySet<string>>();
  for (const [target, wanted] of asked) {
    const ids = [...wanted];
    const found = new Set<string>();
    try {
      for (let i = 0; i < ids.length; i += TARGET_PROBE_SIZE) {
        const chunk = ids.slice(i, i + TARGET_PROBE_SIZE);
        for (const record of await host.find(target, { where: { id: { $in: chunk } }, fields: ['id'], limit: chunk.length, context: system })) {
          found.add(String(record.id));
        }
      }
      live.set(target, found);
    } catch (error) {
      if (refuses(error)) throw error;
      host.logger.warn('[recycle-bin] the records a restored row must name could not be read, so the restore did not check that they exist', {
        object: target, error: redactBoundStatement(error),
      });
    }
  }
  return live;
}

/** Empty the optional references of `rows` whose target is gone. Reads only. */
export async function emptyGoneReferences(
  host: ReferenceHost,
  rows: RecycleBinSnapshotRow[],
  /** The other entries that hold the given records, keyed `object\u0000id`. */
  entriesHolding: (targets: Array<{ object: string; id: string }>) => Promise<ReadonlyMap<string, string>>,
  context: ExecutionContext | undefined,
): Promise<GoneReferences> {
  const inEntry = new Set(rows.map((r) => keyOf(r.object, r.id)));
  const named: Array<{ row: RecycleBinSnapshotRow; field: string; target: string; ids: string[] }> = [];
  const asked = new Map<string, Set<string>>();
  for (const row of rows) {
    const schema = host._registry.getObject(row.object);
    const fields = (schema as { fields?: Record<string, { type?: unknown; reference?: unknown; required?: unknown; storage?: { notNull?: unknown } } | undefined> } | undefined)?.fields ?? {};
    const platformColumns = injectedSystemColumnDefs(schema);
    const tenantField = resolveTenantFieldName(schema);
    const rateSources = new Set(Object.values(fields).flatMap((def) => homeAmountRateFromOf(def)?.via ?? []));
    for (const [field, def] of Object.entries(fields)) {
      if ((def?.type !== 'lookup' && def?.type !== 'tree') || def.required === true || def.storage?.notNull === true) continue;
      if (Object.prototype.hasOwnProperty.call(platformColumns, field) || field === tenantField || rateSources.has(field)) continue;
      // A `tree` names its own object, spelled or not.
      const target = typeof def.reference === 'string' ? def.reference : def.type === 'tree' ? row.object : undefined;
      if (target === undefined || !host._registry.getObject(target)) continue;
      const ids = storedReferenceIds(row.values[field]).filter((id) => !inEntry.has(keyOf(target, id)));
      if (ids.length === 0) continue;
      named.push({ row, field, target, ids });
      const ofTarget = asked.get(target) ?? new Set<string>();
      for (const id of ids) ofTarget.add(id);
      asked.set(target, ofTarget);
    }
  }
  const live = await liveTargets(host, asked, context, () => false);
  const gone = named
    .map((n) => ({ ...n, ids: n.ids.filter((id) => live.get(n.target)?.has(id) === false) }))
    .filter((n) => n.ids.length > 0);
  if (gone.length === 0) return { rows, emptied: [], handedOver: new Map() };

  const wanted = new Map(gone.flatMap((g) => g.ids.map((id) => [keyOf(g.target, id), { object: g.target, id }] as const)));
  const heldBy = await entriesHolding([...wanted.values()]);
  const written = new Map<RecycleBinSnapshotRow, Record<string, unknown>>();
  const handedOver = new Map<string, RecycleBinClearedReference[]>();
  for (const { row, field, target, ids } of gone) {
    const values = written.get(row) ?? { ...row.values };
    const stored = values[field];
    const rest = Array.isArray(stored) ? stored.filter((v) => !ids.includes(String(v))) : [];
    values[field] = rest.length > 0 ? rest : null;
    written.set(row, values);
    for (const value of ids) {
      const entry = heldBy.get(keyOf(target, value));
      if (entry === undefined) continue;
      const references = handedOver.get(entry) ?? [];
      references.push({ object: row.object, id: row.id, field, value });
      handedOver.set(entry, references);
    }
  }
  return {
    rows: rows.map((row) => { const values = written.get(row); return values ? { ...row, values } : row; }),
    emptied: gone.map(({ row, field, target }) => ({ object: row.object, id: row.id, field, target })),
    handedOver,
  };
}

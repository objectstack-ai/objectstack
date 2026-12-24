// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which stored id does each reference in a seed dataset's match key stand for?
 *
 * A seed names a reference by the target's natural key and the loader stores
 * the target's id, so a row matched on a reference column is found only once
 * the authored value is read as the id it resolves to. This is that reading for
 * the package upgrade plan (`package-upgrade-environment.ts`), over all
 * organizations at once.
 *
 * The rule is the loader's (`SeedLoaderService.resolveReferenceItem`,
 * `@objectstack/metadata-protocol`): the key the load's own datasets of the
 * target declare, then `name` where the target has that column, then `id`; and
 * a target answers only for its own organization.
 */

import { resolveTenantFieldName } from '@objectstack/core';
import { REFERENCE_VALUE_TYPES, referenceTargetOf } from '@objectstack/spec/data';
import { SystemObjectName } from '@objectstack/spec/system';
import { isFederatedUnprovisionedInjectedColumn } from './federated-object.js';

type Bag = Record<string, any>;

/** For each reference field of a match key: stored target id → the value the seed authors for it. */
export type SeedKeyReferences = ReadonlyMap<string, ReadonlyMap<string, string>>;

export interface SeedKeyReferenceInput {
  /** The dataset's object as the environment serves it. */
  definition: unknown;
  keyFields: readonly string[];
  records: readonly Bag[];
  /** The incoming version's datasets: the ones the replay loads together. */
  datasets: Iterable<{ object: string; externalId: string | string[] }>;
  getObject?: (name: string) => unknown;
  find: (object: string, query: Bag) => Promise<Bag[]>;
}

const fieldsOf = (definition: unknown): Bag | undefined => (definition as { fields?: Bag } | null | undefined)?.fields;

/** Read what the references of a match key resolve to. Empty for a key without one; a failed read throws. */
export async function readSeedKeyReferences(input: SeedKeyReferenceInput): Promise<SeedKeyReferences> {
  const out = new Map<string, ReadonlyMap<string, string>>();
  for (const field of input.keyFields) {
    const def = fieldsOf(input.definition)?.[field];
    const target = REFERENCE_VALUE_TYPES.has(def?.type) ? referenceTargetOf(def) : undefined;
    if (target === undefined) continue;
    const authored = [...new Set(input.records.map((r) => r[field]).filter((v): v is string => typeof v === 'string' && v.trim() !== ''))];
    out.set(field, authored.length === 0 ? new Map() : await readTargets(input, target, authored));
  }
  return out;
}

async function readTargets(input: SeedKeyReferenceInput, target: string, authored: string[]): Promise<Map<string, string>> {
  const definition = input.getObject?.(target);
  const fields = fieldsOf(definition);
  // Only a single-field key names a target: a reference is one value.
  const probes = new Set<string>();
  for (const { object, externalId } of input.datasets) {
    if (object === target && typeof externalId === 'string') probes.add(externalId);
  }
  if (fields === undefined || 'name' in fields) probes.add('name');
  probes.add('id');

  // A person or an organization carries no organization column, yet resolves per
  // organization (through membership; as itself): same-named ones all stand.
  const everyMatch = target === SystemObjectName.USER || target === SystemObjectName.ORGANIZATION;
  // A federated target's remote table has no column the platform only injected.
  const tenantColumn = resolveTenantFieldName(definition);
  const organizationColumn = tenantColumn !== null && !isFederatedUnprovisionedInjectedColumn(definition, tenantColumn) ? tenantColumn : null;
  const idToAuthored = new Map<string, string>();
  const answered = new Set<string>();
  for (const probe of probes) {
    const rows = await input.find(target, {
      where: { [probe]: { $in: authored } },
      fields: [...new Set(['id', probe, ...(organizationColumn ? [organizationColumn] : [])])],
    });
    for (const row of rows) {
      const value = String(row[probe]);
      // The loader takes the first answer of the first probe that has one.
      const slot = JSON.stringify([organizationColumn ? row[organizationColumn] ?? null : null, value]);
      if (answered.has(slot) && !everyMatch) continue;
      answered.add(slot);
      const id = String(row.id);
      if (!idToAuthored.has(id)) idToAuthored.set(id, value);
    }
  }
  return idToAuthored;
}

/**
 * `row` with each reference of the key spelled as the seed authors it. An id no
 * authored value resolves to stays, and matches nothing but a seed that authors
 * that very id. So does the text an earlier version stored in a `tree` column,
 * which the loader matches too.
 */
export function asAuthoredKey(row: Bag, references: SeedKeyReferences): Bag {
  const out = { ...row };
  for (const [field, idToAuthored] of references) out[field] = idToAuthored.get(String(row[field])) ?? row[field];
  return out;
}

/** The stored values rows may hold in `field` for the authored ones: themselves, and the ids they resolve to. */
export function storedKeyValues(field: string, authored: readonly unknown[], references: SeedKeyReferences): unknown[] {
  return [...new Set([...authored, ...(references.get(field)?.keys() ?? [])])];
}

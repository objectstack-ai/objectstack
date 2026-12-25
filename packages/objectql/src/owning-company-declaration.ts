// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] What the registry does with an object's say about the company its
 * records belong to:
 *
 *  - {@link objectOwningCompanyColumnRefusal}: the registration-door refusal of
 *    an object's own field under the platform column's name;
 *  - {@link withoutExtensionOwningCompanyColumn}: the same for an extension's
 *    field, dropped at the fold;
 *  - {@link foldInheritFrom}: an extension's `owningBusinessUnit.inheritFrom`
 *    entries put into the served object's list.
 *
 * The parse refuses all of it at the authoring doors
 * (`packages/spec/src/data/owning-business-unit.ts`); a manifest's body and a
 * stored row reach the registry unparsed.
 */

import {
  OWNING_BUSINESS_UNIT_FIELD_DEF,
  declaresOwnOwningCompanyColumn,
  isInjectedColumnDefinition,
  isPlatformOwningCompanyColumn,
  owningCompanyColumnReserved,
  platformProvisionsStorage,
  resolveInjectedSystemColumns,
} from '@objectstack/spec/data';
import type { ServiceObject } from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import { inPlacementOrder, placeInRounds, placementAnchorOf } from '@objectstack/metadata-core';
import type { PlacementJob, PlacementSlot } from '@objectstack/metadata-core';
import type { ExtensionPlacementNote } from './registry-extension-placement.js';
import type { ObjectContributor } from './registry-top-level.js';

const COLUMN = SystemFieldName.OWNING_BUSINESS_UNIT_ID;

type AnyRecord = Record<string, unknown>;

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * An object whose records have an owner declares a field of its own named
 * `owning_business_unit_id`. `INVALID_METADATA`, as `ObjectQueueColumnRefusedError`
 * is: a body this registry cannot register as written. ⛔ Not a new code; the
 * condition is named by the error's `name`.
 */
export class ObjectOwningCompanyColumnRefusedError extends Error {
  readonly code = 'INVALID_METADATA' as const;
  readonly status = 422;
  /** The same number under ADR-0112 D5's spelling, which a consumer holding the thrown error reads. */
  readonly httpStatus = 422;
  readonly fieldName = COLUMN;

  constructor(readonly objectName: string) {
    super(owningCompanyColumnReserved(`Object "${objectName}"`));
    this.name = 'ObjectOwningCompanyColumnRefusedError';
  }
}

/** The registration door's check: the refusal, or `null`. A base layer only; an extension's field is dropped at the fold. */
export function objectOwningCompanyColumnRefusal(schema: unknown): Error | null {
  if (!declaresOwnOwningCompanyColumn(schema)) return null;
  const name = (schema as { name?: unknown }).name;
  return new ObjectOwningCompanyColumnRefusedError(typeof name === 'string' ? name : '(unnamed)');
}

/**
 * The platform's column, to win over the one `schema` carries where that is an
 * earlier version's own definition (a stored document). Empty where there is
 * nothing to replace.
 */
export function currentOwningCompanyColumn(schema: unknown): AnyRecord {
  const held = (schema as { fields?: AnyRecord } | undefined)?.fields?.[COLUMN];
  if (!isPlatformOwningCompanyColumn(held) || isInjectedColumnDefinition(held, OWNING_BUSINESS_UNIT_FIELD_DEF)) return {};
  if (!platformProvisionsStorage(schema) || !resolveInjectedSystemColumns(schema).owningBusinessUnit) return {};
  return { [COLUMN]: { ...OWNING_BUSINESS_UNIT_FIELD_DEF } };
}

/** Does the platform write a company on this object's records? The objects the insert's stamp covers (`carriesOwningCompany`), read off the declaration. */
function writesCompany(schema: unknown): boolean {
  return resolveInjectedSystemColumns(schema).owner && platformProvisionsStorage(schema);
}

/** Is this field one a new record can take its company from? The parse's rule for a list's entry: a single-value lookup. */
export function isCompanySource(field: unknown): boolean {
  return isRecord(field) && field.type === 'lookup' && field.multiple !== true;
}

const from = (packageId: string | undefined): string => (packageId ? ` from package "${packageId}"` : '');

/**
 * An extension's body without a field of its own under the column's name, for a
 * base whose records' company the platform writes there; the body itself when it
 * declares none. The note names a field that was dropped.
 */
export function withoutExtensionOwningCompanyColumn(
  base: ServiceObject,
  extension: ServiceObject,
  packageId: string | undefined,
): { extension: ServiceObject; notes: ExtensionPlacementNote[] } {
  const fields = extension.fields as AnyRecord | undefined;
  if (!fields || !Object.prototype.hasOwnProperty.call(fields, COLUMN)) return { extension, notes: [] };
  if (!writesCompany(base)) return { extension, notes: [] };
  const { [COLUMN]: declared, ...rest } = fields;
  const kept = { ...extension, fields: rest } as ServiceObject;
  if (isPlatformOwningCompanyColumn(declared)) return { extension: kept, notes: [] };
  const message = `[Registry] ${owningCompanyColumnReserved(`An extension of object "${String(base.name)}"${from(packageId)}`)} `
    + "The extension's field is ignored and the platform's column stands.";
  return { extension: kept, notes: [{ key: `${String(base.name)}|${packageId ?? ''}|${COLUMN}`, packageId, message }] };
}

/** The entries of an object's own list that the insert does not follow, each named: a body registered unparsed can carry them. */
function unfollowedSources(object: ServiceObject): ExtensionPlacementNote[] {
  const list = (object as { owningBusinessUnit?: { inheritFrom?: unknown } }).owningBusinessUnit?.inheritFrom;
  if (!Array.isArray(list)) return [];
  const fields = (object.fields ?? {}) as AnyRecord;
  return list.filter((name) => typeof name !== 'string' || !isCompanySource(fields[name])).map((name) => {
    const message = `[Registry] Object "${String(object.name ?? '')}" lists \`${String(name)}\` in \`owningBusinessUnit.inheritFrom\`, `
      + 'which is not a single-value `lookup` field of it, so it is not asked for the company of a new record.';
    return { key: message, packageId: undefined, message };
  });
}

/**
 * Put every extension's `owningBusinessUnit.inheritFrom` entries into the served
 * object's list, in placement order (ascending priority, then package id) and by
 * the anchor rules of `place` (`placeInRounds`). A name the list already holds
 * keeps its place, so a body that carries the entries folds to itself. An entry
 * naming anything but a single-value lookup its extension adds is skipped, one
 * whose anchor nobody lists goes last, and on an object the platform writes no
 * company for nothing is added; each is named, and so is an entry of the
 * object's own list that the insert does not follow. The object by reference
 * when nothing applies.
 */
export function foldInheritFrom(
  object: ServiceObject,
  contributors: readonly ObjectContributor[],
): { object: ServiceObject; notes: ExtensionPlacementNote[] } {
  const adding = contributors.flatMap((contributor) => {
    const declared = contributor.ownership === 'extend'
      ? (contributor.definition as { owningBusinessUnit?: { inheritFrom?: unknown } }).owningBusinessUnit?.inheritFrom
      : undefined;
    return Array.isArray(declared) && declared.length > 0
      ? [{ packageId: contributor.packageId, priority: contributor.priority, fields: contributor.definition.fields as AnyRecord | undefined, declared }]
      : [];
  });
  const notes = unfollowedSources(object);
  if (adding.length === 0) return { object, notes };
  const objectName = String(object.name ?? '');
  const own = (object as { owningBusinessUnit?: { inheritFrom?: unknown } }).owningBusinessUnit;
  const slots: PlacementSlot<string>[] = (Array.isArray(own?.inheritFrom) ? own.inheritFrom : [])
    .filter((name): name is string => typeof name === 'string')
    .map((name) => ({ name, value: name }));
  const listed = new Set(slots.map((slot) => slot.name));
  const jobs: PlacementJob<string>[] = [];
  for (const { packageId, fields, declared } of inPlacementOrder(adding)) {
    const note = (message: string): void => {
      const text = `[Registry] An extension of object "${objectName}"${from(packageId)} ${message}`;
      notes.push({ key: text, packageId, message: text });
    };
    if (!writesCompany(object)) {
      note("adds lookups to `owningBusinessUnit.inheritFrom`, but the platform writes no company on this object's records, so they are not applied.");
      continue;
    }
    for (const entry of declared) {
      if (!isRecord(entry) || typeof entry.field !== 'string') continue;
      const name = entry.field;
      if (!fields || !Object.prototype.hasOwnProperty.call(fields, name)) {
        note(`lists \`${name}\` in \`owningBusinessUnit.inheritFrom\`, which is not a field this extension adds, so the entry is not applied.`);
        continue;
      }
      if (!isCompanySource(fields[name])) {
        note(`lists \`${name}\` in \`owningBusinessUnit.inheritFrom\`, which is not a single-value \`lookup\`, so the entry is not applied.`);
        continue;
      }
      if (listed.has(name)) continue;
      listed.add(name);
      const { after, before } = placementAnchorOf(entry);
      jobs.push({
        slots, name, value: name, after, before, endIndex: () => slots.length,
        placed: (anchored) => {
          if (anchored) return;
          note(`places \`${name}\` ${after !== undefined ? `after \`${after}\`` : `before \`${before}\``} in ` +
            '`owningBusinessUnit.inheritFrom`, but the list has no such lookup, so it is asked last.');
        },
      });
    }
  }
  if (jobs.length === 0) return { object, notes };
  placeInRounds(jobs);
  return {
    object: { ...object, owningBusinessUnit: { ...own, inheritFrom: slots.map((slot) => slot.value) } } as ServiceObject,
    notes,
  };
}

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a record page's Duplicate opens the create form with
 * (objectstack-ai/objectstack#43804). Pure: a source row in, the form's
 * opening values and the facts its notice states out. Nothing here writes.
 *
 * A copy is a new record, so the create form decides what may be carried:
 * only the fields it lists ({@link recordFormFieldNames}), so nothing the
 * person cannot see is saved, and of those only the ones it would save
 * (`createKeepsField`), which leaves out what the server numbers, computes or
 * owns, what the author locked, and what this caller may not write on create.
 * Three rules are the copy's own:
 *
 *  - a field its author keeps out of copies (`clone: false`) opens as on a new
 *    record, as in the server's clone (objectstack#48461);
 *  - a unique field is left empty, because the source already holds the value;
 *  - a field a state machine governs starts over at its create-time value,
 *    whatever state the source reached.
 *
 * And a value that was not readable is never carried as if it were one: a
 * field this caller may not read, a secret or password (its read answers a
 * placeholder), and a masked value (`138****5678`).
 *
 * One kind of value is carried although the form does not list it: a setting
 * that narrows whom the record reaches ({@link NARROWING_SETTINGS}).
 *
 * An empty field of the source is left out, so the form's own default fills
 * it, as the server's clone does with a stored `null`.
 */

import {
  isRuntimeDefault,
  isStateMachineField,
  stateMachineInitialValues,
  withoutDeniedFields,
} from '@object-ui/core';
import { MASKED_FIELD_TYPES, fileIdOf } from '@object-ui/fields';
import { createKeepsField, optionListDefault } from '@object-ui/plugin-form/core';
import { FILE_REFERENCE_TYPES } from '@objectstack/spec/browser-safe';
import { getRecordDisplayName } from './index.js';
import { recordFormFieldNames } from './recordFormFields.js';
import type { RecordDuplicateNotice } from './recordFormNavigation.js';

/** The slice of a served object a copy reads. */
export interface DuplicableObject {
  name: string;
  fields?: unknown;
  indexes?: unknown;
  validations?: unknown;
}

interface FieldDef {
  name?: string;
  type?: string;
  unique?: unknown;
  clone?: unknown;
  maskingRule?: unknown;
  reference?: unknown;
  defaultValue?: unknown;
  [key: string]: unknown;
}

/**
 * Settings, by object, that narrow whom a record gives access to or whose data
 * it sends out, and that its create form does not list, or lists only for some
 * people. A copy without one would reach further than its source, and nothing on
 * the form would say so.
 *
 * A sharing rule's `recipient_expand_as` says what its recipient is: without it,
 * a rule for the business unit on the record would become one for a user.
 *
 * Named one by one: a field's definition does not tell a setting from what the
 * system or a person recorded about this one record (`certified_by` of
 * `sys_user_position`), which a copy must not claim. An entry goes only when
 * the create form ALWAYS lists the field. The Console shows a choice about
 * companies from the second company on (`owning-company-offer.ts` in
 * `@object-ui/core`), so a field shown that way stays here.
 */
const NARROWING_SETTINGS: Readonly<Record<string, readonly string[]>> = {
  sys_sharing_rule: ['within_record_company', 'recipient_expand_as'],
  sys_webhook: ['record_company_id'],
};

/** Types whose value is a record id, served as the record when it is expanded. */
const REFERENCE_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail', 'user', 'tree']);

/** The character the server writes over the hidden part of a masked value. */
const MASK_CHARACTER = '*';

function fieldDefsOf(fields: unknown): Record<string, FieldDef> {
  if (!fields || typeof fields !== 'object') return {};
  if (!Array.isArray(fields)) return fields as Record<string, FieldDef>;
  return Object.fromEntries(
    (fields as FieldDef[]).filter((f) => typeof f?.name === 'string').map((f) => [f.name as string, f]),
  );
}

/** The fields one record may hold a value of: `unique` on the field, or a unique index over it alone. */
function uniqueFieldNames(object: DuplicableObject, defs: Record<string, FieldDef>): ReadonlySet<string> {
  const names = Object.keys(defs).filter((name) => !!defs[name]?.unique);
  const indexes = Array.isArray(object.indexes) ? object.indexes : [];
  for (const index of indexes as Array<{ fields?: unknown; unique?: unknown } | null>) {
    if (index?.unique && Array.isArray(index.fields) && index.fields.length === 1) names.push(String(index.fields[0]));
  }
  return new Set(names);
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
}

function isMaskedValue(def: FieldDef, value: unknown): boolean {
  if (def.maskingRule == null) return false;
  const holdsMask = (v: unknown) => typeof v === 'string' && v.includes(MASK_CHARACTER);
  return Array.isArray(value) ? value.some(holdsMask) : holdsMask(value);
}

/** Applies `read` to a value, or to each item of a multi-value one, dropping what it answers `undefined` for. */
function mapStored(value: unknown, read: (item: unknown) => unknown): unknown {
  return Array.isArray(value) ? value.map(read).filter((item) => item !== undefined) : read(value);
}

/**
 * The stored form of a file: its id, which a create accepts, never the
 * expanded object a read serves, which it refuses. A file whose details this
 * caller may not read is left out.
 */
function storedFile(item: unknown): unknown {
  if (item && typeof item === 'object') {
    return (item as { metadataRefused?: unknown }).metadataRefused === true ? undefined : fileIdOf(item);
  }
  return item ?? undefined;
}

function storedReference(item: unknown): unknown {
  if (item && typeof item === 'object') return (item as { id?: unknown }).id ?? undefined;
  return item ?? undefined;
}

function storedValue(def: FieldDef, value: unknown): unknown {
  const type = def.type ?? '';
  if (FILE_REFERENCE_TYPES.has(type)) return mapStored(value, storedFile);
  if (REFERENCE_TYPES.has(type)) return mapStored(value, storedReference);
  return value;
}

/**
 * The state a new record of this object starts in, as far as the client can
 * say: the field's own default, else the one state its machine lets a record
 * be created in. `undefined` when only the server knows, or nobody declared it.
 */
function startingState(object: DuplicableObject, name: string, def: FieldDef): { value: unknown; seeded: boolean } {
  const declared = def.defaultValue ?? optionListDefault(def);
  if (!isEmpty(declared)) return { value: isRuntimeDefault(declared) ? undefined : declared, seeded: true };
  const initial = stateMachineInitialValues(object, name);
  return { value: initial?.size === 1 ? [...initial][0] : undefined, seeded: false };
}

/**
 * The records a copy of `record` becomes a child of (objectstack#45676): the
 * ones its `master_detail` fields point at, which own it. With none declared,
 * the ones its form's single-value lookups point at, less those whose related
 * list is off. A field a copy does not take (`clone: false`) names no parent of
 * the copy. The first rule is `findRelationshipField`'s preference
 * (`@object-ui/plugin-form`), the second the related lists' own. An unset
 * field names no parent.
 */
export function duplicateParents(
  object: DuplicableObject,
  record: Record<string, unknown>,
): Array<{ o: string; i: string }> {
  const defs = fieldDefsOf(object.fields);
  const owning = Object.keys(defs).filter((name) => defs[name]?.type === 'master_detail');
  const names = owning.length > 0
    ? owning
    : recordFormFieldNames(object.fields, 'create').filter((name) =>
        defs[name]?.type === 'lookup' && defs[name].multiple !== true && defs[name].relatedList !== false);
  return names.filter((name) => defs[name]?.clone !== false).flatMap((name) => {
    const target = defs[name].reference;
    const id = storedReference(record[name]);
    return typeof target === 'string' && target !== '' && (typeof id === 'string' || typeof id === 'number') && id !== ''
      ? [{ o: target, i: String(id) }]
      : [];
  });
}

export interface RecordDuplicateDraft {
  /** The create form's opening values, by field. */
  values: Record<string, unknown>;
  /** What the form says about where they came from. */
  notice: Pick<RecordDuplicateNotice, 'source' | 'restarted'>;
}

export function buildRecordDuplicate(opts: {
  object: DuplicableObject;
  /** The source row as the data API answers it to this caller, without `$expand`. */
  source: Record<string, unknown>;
  perms: Parameters<typeof withoutDeniedFields>[1] & Parameters<typeof createKeepsField>[3];
}): RecordDuplicateDraft {
  const { object, perms } = opts;
  const source = withoutDeniedFields(opts.source, perms, object.name);
  const defs = fieldDefsOf(object.fields);
  const unique = uniqueFieldNames(object, defs);
  const values: Record<string, unknown> = {};
  const restarted: RecordDuplicateNotice['restarted'] = [];

  for (const name of recordFormFieldNames(object.fields, 'create')) {
    const def = defs[name];
    if (!def || def.clone === false) continue;
    const kept = () => createKeepsField(object, object.name, name, perms);

    if (isStateMachineField(object, name)) {
      const start = startingState(object, name, def);
      if (start.value === undefined) continue;
      if (!start.seeded && kept()) values[name] = start.value;
      if (!isEmpty(source[name]) && String(source[name]) !== String(start.value)) {
        restarted.push({ field: name, value: String(start.value) });
      }
      continue;
    }

    const held = source[name];
    if (isEmpty(held) || unique.has(name)) continue;
    // A masked type's read answers a placeholder, never the stored value.
    if (MASKED_FIELD_TYPES.has(def.type ?? '') || isMaskedValue(def, held)) continue;
    if (!kept()) continue;
    const value = storedValue(def, held);
    if (!isEmpty(value)) values[name] = value;
  }

  for (const name of NARROWING_SETTINGS[object.name] ?? []) {
    const held = source[name];
    // A switch that is off narrows nothing. A field the form lists is carried above.
    if (name in values || !defs[name] || isEmpty(held) || held === false) continue;
    if (createKeepsField(object, object.name, name, perms)) values[name] = storedValue(defs[name], held);
  }

  const title = getRecordDisplayName(object, source);
  return {
    values,
    notice: { source: title && title !== 'Untitled' ? title : String(source.id ?? ''), restarted },
  };
}

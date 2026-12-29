/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Which fields of a related record a list reads, so that it asks for those and
 * not for the whole record (`QueryParams.$expandFields`).
 *
 * A list draws little of the record a lookup points at: its name, a person's
 * face, the currency code of an amount that follows its parent, and the
 * columns the list shows of it (`related-column.ts`). A rule on a button reads
 * none of it, it sees the id (`predicate-record.ts`).
 *
 * The set is worked out per TARGET OBJECT, not per lookup. The server reads the
 * records of several lookups in one go only when they ask for the same fields
 * of the same object, so an owner, a creator and an editor each asking for
 * their own fields would make three reads of the user object out of one.
 */

import type { DataSource, ExpandedRecordFields, QueryParams } from '@object-ui/types';
import { referenceTargetOf } from '@objectstack/spec/browser-safe';
import { parentRelationshipFieldDef } from './parent-scope.js';
import type { FieldContainerLike } from './predicate-record.js';
import { declaredNameField, deriveTitleField, resolveNameField } from './record-title.js';
import { parseRelatedColumn } from './related-column.js';

/** What {@link relatedReadFields} works from. */
export interface RelatedReadFieldsInput {
  /** The listed object's definition. */
  objectDef: unknown;
  /** The relations the read expands. */
  expand: readonly string[];
  /** The list's columns, as authored. */
  columns: readonly unknown[] | undefined;
  /** A target object's definition, `undefined` while it is not known. */
  definitionOf: (target: string) => unknown;
}

/** The people object: a person is drawn with a face beside the name. */
const USER_OBJECT = 'sys_user';
const PERSON_FACE_FIELDS = ['image'] as const;

/**
 * The names a record is called by when its declared name is empty: every key
 * the readers of a related record fall back to (`record-title.ts`, and
 * `pickRecordDisplayName` in `@object-ui/fields`).
 */
const FALLBACK_NAME_FIELDS: ReadonlySet<string> = new Set([
  'name', 'full_name', 'fullname', 'display_name', 'displayname', 'title', 'subject', 'label', 'username',
  'salutation', 'first_name', 'last_name', 'email',
]);
const FALLBACK_NAME_AFFIX = /^name_|_(name|title|number|code|label)$/;

const PATH = /[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/g;

/** A target's fields by name; the document's order is kept. */
function declaredFields(targetDef: unknown): Map<string, unknown> {
  const fields = (targetDef as { fields?: unknown } | null | undefined)?.fields;
  const entries: Array<[unknown, unknown]> = Array.isArray(fields)
    ? fields.map((def) => [(def as { name?: unknown } | null)?.name, def])
    : Object.entries((fields as Record<string, unknown> | null | undefined) ?? {});
  // A field only the draft holds is unknown to the data door (`_draftOnly`).
  return new Map(entries.filter((entry): entry is [string, unknown] => typeof entry[0] === 'string'
    && (entry[1] as { _draftOnly?: unknown } | null)?._draftOnly !== true));
}

/** Calls `visit` with every dotted path (`a.b.c`, as its segments) and bare name written in `value`. */
function eachPathIn(value: unknown, visit: (segments: string[]) => void, depth = 0): void {
  if (typeof value === 'string') {
    for (const [path] of value.matchAll(PATH)) visit(path.split('.'));
  } else if (value && typeof value === 'object' && depth < 8) {
    for (const member of Object.values(value)) eachPathIn(member, visit, depth + 1);
  }
}

/** The object a relation points at, `undefined` when it names none. */
function targetOf(def: unknown): string | undefined {
  try {
    return referenceTargetOf(def);
  } catch {
    return undefined;
  }
}

/** What a list reads of one target object, through all its relations to it. */
interface TargetReads {
  /** Fields named outright: a lookup's display field, `<relation>.<field>` in a definition. */
  asked: Set<string>;
  /** Fields shown as related columns. */
  columns: Set<string>;
}

/** The fields one target is asked for, or `undefined` when its name cannot be worked out. */
function fieldsOfTarget(target: string, targetDef: object, { asked, columns }: TargetReads): string[] | undefined {
  const declared = declaredFields(targetDef);
  const { titleFormat } = targetDef as { titleFormat?: unknown };
  const pointer = declaredNameField(targetDef);
  const nameField = resolveNameField(targetDef);
  const titleFields: string[] = [];
  eachPathIn(titleFormat, ([head]) => titleFields.push(head));
  if (typeof pointer === 'string' && pointer !== '' && !declared.has(pointer)) return undefined;
  if (nameField === undefined && !titleFields.some((name) => declared.has(name))) return undefined;

  const wanted = new Set<string>([...asked, ...columns, ...titleFields]);
  // The derived name too: a record whose declared name is empty is called by it.
  for (const name of [nameField, deriveTitleField(targetDef)]) if (name !== undefined) wanted.add(name);
  if (target === USER_OBJECT) for (const name of PERSON_FACE_FIELDS) wanted.add(name);
  // The related record picks its unit's row by its organization (`unit-display.ts`).
  if (columns.size > 0) wanted.add('organization_id');
  // What the shown field's own definition names: its currency or unit code,
  // the fields its rules read.
  for (const name of columns) eachPathIn(declared.get(name), (path) => path.forEach((part) => wanted.add(part)));
  // In the definition's order, the one order every lookup to this target gives.
  // The id first: a cell links to its record by it, and the server leaves it
  // out of a related record that does not ask for it.
  return ['id', ...[...declared.keys()].filter((name) => {
    const plain = name.toLowerCase();
    return name !== 'id' && (wanted.has(name) || FALLBACK_NAME_FIELDS.has(plain) || FALLBACK_NAME_AFFIX.test(plain));
  })];
}

/**
 * How much of each expanded record to ask for, as `QueryParams.$expandFields`.
 *
 * A relation asks for its whole record while its target's definition is not
 * known, and when the definition does not say how a record is named.
 * `undefined`, whole records all round, when no relation can be narrowed or
 * one names no object.
 */
export function relatedReadFields({
  objectDef, expand, columns, definitionOf,
}: RelatedReadFieldsInput): Record<string, ExpandedRecordFields> | undefined {
  const { fields, titleFormat, highlightFields, actions } = (objectDef ?? {}) as
    { fields?: FieldContainerLike; titleFormat?: unknown; highlightFields?: unknown; actions?: unknown };
  const targets = new Map<string, TargetReads>();
  const byRelation = new Map<string, { target: string; held: TargetReads }>();
  for (const relation of expand) {
    const def = parentRelationshipFieldDef(fields, relation) as
      { displayField?: unknown; reference_field?: unknown } | undefined;
    const target = targetOf(def);
    if (target === undefined) return undefined;
    const held = targets.get(target) ?? { asked: new Set<string>(), columns: new Set<string>() };
    for (const name of [def?.displayField, def?.reference_field]) if (typeof name === 'string') held.asked.add(name);
    targets.set(target, held);
    byRelation.set(relation, { target, held });
  }
  for (const column of columns ?? []) {
    const related = parseRelatedColumn(column, fields);
    if (related) byRelation.get(related.lookup)?.held.columns.add(related.field);
  }
  // Whatever names `<relation>.<field>`: an amount that follows its parent's
  // currency code, a token of the row's own title, an action's address.
  eachPathIn([columns, fields, titleFormat, highlightFields, actions], (path) => path.forEach((part, i) => {
    if (i + 1 < path.length) byRelation.get(part)?.held.asked.add(path[i + 1]);
  }));

  const narrowed = new Map<string, string[]>();
  for (const [target, held] of targets) {
    const targetDef = definitionOf(target);
    const names = targetDef && typeof targetDef === 'object' ? fieldsOfTarget(target, targetDef, held) : undefined;
    if (names !== undefined) narrowed.set(target, names);
  }
  if (narrowed.size === 0) return undefined;
  return Object.fromEntries([...byRelation].map(([relation, { target: object }]) => {
    const names = narrowed.get(object);
    return [relation, names ? { object, fields: names } : { object }];
  }));
}

/**
 * Do rows read with `held` carry every related field `asked` asks for? Both
 * as {@link relatedReadFields} answers them; `undefined` is whole records.
 */
export function carriesRelatedFields(
  held: QueryParams['$expandFields'], asked: QueryParams['$expandFields'],
): boolean {
  return Object.entries(held ?? {}).every(([relation, { fields }]) =>
    !fields || !!asked?.[relation]?.fields?.every((name) => fields.includes(name)));
}

/**
 * The definitions `dataSource` has in hand, for {@link relatedReadFields}. One
 * that is not is fetched for the next read, and this read does not wait for it.
 */
export function definitionsInHand(
  dataSource: Pick<DataSource, 'getObjectSchema' | 'peekObjectSchema'>,
): (target: string) => unknown {
  return (target) => {
    if (typeof dataSource.peekObjectSchema !== 'function') return undefined;
    const held = dataSource.peekObjectSchema(target);
    // A definition that cannot be read leaves the record asked for whole.
    if (held === undefined) void dataSource.getObjectSchema(target).catch(() => undefined);
    return held;
  };
}

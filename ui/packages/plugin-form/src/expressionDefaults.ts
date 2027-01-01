/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the server would store in the fields a create leaves out, worked out on
 * the form (objectstack#44589).
 *
 * `ObjectQL.applyFieldDefaults` takes the payload and walks the object's
 * fields ONCE, in declared order; each expression default reads the values
 * resolved so far. {@link resolveCreateDefaults} is that walk over the payload
 * this form would send. So a chain (a period, then a date worked out from it)
 * settles in one pass, a default that reads a field declared after it faults
 * here as it does there, and two defaults that read each other stop where the
 * server stops.
 *
 * Only expression defaults are answered. A static default, a marked option and
 * `current_user` are opening values (`schemaDefaults.ts`); the walk still
 * resolves them, because an expression may read one the person emptied. The
 * `NOW()` token is never answered: the instant of the insert is not the
 * instant the form shows.
 *
 * What the form cannot know it does not show, and neither does it show a
 * default that reads it: `@object-ui/core`'s `evaluateExpressionDefault` says
 * which those are. The server stays the one authority for them.
 */

import { evaluateExpressionDefault, isRuntimeDefault } from '@object-ui/core';
import { isCurrentUserDefaultToken, isRuntimeDefaultToken } from '@objectstack/spec/browser-safe';
import { isStoredAsNull } from './insertBlanks';
import { SERVER_OWNED_FIELD_NAMES } from './sanitize';
import { optionListDefault } from './schemaDefaults';

interface DefaultedField {
  type?: unknown;
  defaultValue?: unknown;
  options?: unknown;
  multiple?: unknown;
  system?: unknown;
}

/** An object definition as the walk reads it. */
export interface CreateDefaultsSchema {
  name?: string;
  fields?: Record<string, DefaultedField | undefined>;
  /** Read for the unique constraints that decide a text field's blank. */
  indexes?: unknown;
}

/** What the form knows about the insert it is about to ask for. */
export interface CreateDefaultsFacts {
  /** The acting user's id, for the `current_user` token. */
  readonly currentUserId?: string | null;
  /** The predicate scope: its `current_user` is bound in the expressions. */
  readonly scope?: Readonly<Record<string, unknown>> | null;
  /** The organization's time zone, when known: the zone of `today()`. */
  readonly timeZone?: string | null;
  readonly now?: Date;
  /** Fields whose value the caller cannot know: a new line's reference to a parent not saved yet. */
  readonly unknownFields?: readonly string[];
}

/**
 * A column the server fills or refuses by itself on an insert. Its value is
 * not the form's to preview, and a default that reads it cannot be worked out.
 */
function isServerStamped(name: string, field: DefaultedField | undefined): boolean {
  return field?.system === true || SERVER_OWNED_FIELD_NAMES.has(name);
}

function isExpressionDefault(defaultValue: unknown): boolean {
  return isRuntimeDefault(defaultValue) && !isRuntimeDefaultToken(defaultValue);
}

/** The fields of an object whose default is an expression a form may show. */
export function expressionDefaultFields(objectSchema: CreateDefaultsSchema | null | undefined): string[] {
  const fields = objectSchema?.fields;
  if (!fields || typeof fields !== 'object') return [];
  return Object.keys(fields).filter(
    (name) => isExpressionDefault(fields[name]?.defaultValue) && !isServerStamped(name, fields[name]),
  );
}

/**
 * The value of each expression default `payload` leaves out, by field. A field
 * whose value the form cannot know, or whose default comes to nothing, is
 * absent; {@link settleCreateDefaults} tells the two apart.
 */
export function resolveCreateDefaults(
  objectSchema: CreateDefaultsSchema | null | undefined,
  payload: Readonly<Record<string, unknown>>,
  facts: CreateDefaultsFacts,
): Record<string, unknown> {
  const answers = settleCreateDefaults(objectSchema, payload, facts);
  return Object.fromEntries(Object.entries(answers).filter(([, value]) => value !== null));
}

/**
 * {@link resolveCreateDefaults}, with `null` for a default the insert leaves
 * unset too: it evaluates to nothing, or not at all, over this record
 * (objectstack#47726). Only a field the server may still fill is absent.
 */
export function settleCreateDefaults(
  objectSchema: CreateDefaultsSchema | null | undefined,
  payload: Readonly<Record<string, unknown>>,
  facts: CreateDefaultsFacts,
): Record<string, unknown> {
  const fields = objectSchema?.fields;
  const answers: Record<string, unknown> = {};
  if (!fields || typeof fields !== 'object') return answers;
  const record: Record<string, unknown> = { ...payload };
  const unknown = new Set([
    ...Object.keys(fields).filter((name) => isServerStamped(name, fields[name])),
    ...(facts.unknownFields ?? []),
  ]);
  for (const name of unknown) delete record[name];
  // A control nobody touched holds `undefined`, a key the insert is not sent;
  // and the insert settles its blanks before its defaults run.
  for (const name of Object.keys(record)) {
    if (record[name] === undefined) delete record[name];
    else if (isStoredAsNull(name, record[name], { fields, indexes: objectSchema?.indexes })) record[name] = null;
  }
  const unknownField = (name: string): boolean =>
    unknown.has(name) || !Object.prototype.hasOwnProperty.call(fields, name);
  const now = facts.now ?? new Date();

  for (const [name, field] of Object.entries(fields)) {
    if (!field || unknown.has(name) || record[name] != null) continue;
    const { defaultValue } = field;
    if (defaultValue == null) {
      const marked = optionListDefault(field);
      if (marked !== undefined) record[name] = marked;
    } else if (isCurrentUserDefaultToken(defaultValue)) {
      if (facts.currentUserId) record[name] = facts.currentUserId;
      else unknown.add(name);
    } else if (isRuntimeDefaultToken(defaultValue)) {
      unknown.add(name);
    } else if (!isRuntimeDefault(defaultValue)) {
      record[name] = defaultValue;
    } else {
      const answer = evaluateExpressionDefault(defaultValue, {
        objectName: objectSchema?.name,
        fieldType: field.type,
        record,
        unknownField,
        scope: facts.scope,
        timeZone: facts.timeZone,
        now,
      });
      if (answer.status === 'unknown') {
        unknown.add(name);
        continue;
      }
      answers[name] = answer.status === 'value' ? answer.value : null;
      if (answer.status === 'value') record[name] = answer.value;
    }
  }
  return answers;
}

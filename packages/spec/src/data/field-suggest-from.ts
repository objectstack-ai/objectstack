// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { strictObject } from '../shared/strict-object';

// The field key `suggestFrom` (ruling A on objectstack#39156, record
// 7382065140, 「A 加通用声明,自动生成」): a field declares that a record create
// form may suggest its value from another field of the same object through a
// named transform, until the person edits it. Declared in its own module,
// outside the `data` barrel, beside `field.zod.ts` and `object.zod.ts`, which
// each carry one call into it: the shape and the field half are read by
// `FieldSchema`, the sibling half by `ObjectSchema`.
//
// Ruled terms the shape and the two refusals carry:
//  (1) the key sits on the TARGET field and names a source field of the same
//      object and a transform from a closed enum that opens with the slug
//      transform only; a second transform is added when an object asks for
//      it, not before;
//  (2) the parse refuses an unknown transform, a source that is not a field
//      of the object, a target that is read-only or computed, and a field
//      that names itself; the contract review of PR #41877 (L2 S1, S2) reads
//      "read-only" as `uiReadonly: true` too, and refuses a target that is
//      not a `text` field, the one type a slug suggestion fits;
//  (3) a create-time suggestion only: it stops once the person edits the
//      target, never runs on edit, and no server door reads it;
//  (4) the description claims exactly the create surfaces that honour it —
//      the record create form the UI form renderer draws (renderer fork
//      ruled B, record 7878869573): in a page, a dialog or a drawer, in its
//      simple, tabbed or wizard layout; a board quick-add, a calendar quick
//      create and a line-item row draw no such form and do not honour it.

/**
 * The closed transform vocabulary. Opens with `slugify` only — the same word,
 * and the same behaviour, as the Studio create form's derive rule
 * (`CreateDeriveRule.transform` in the console's metadata-admin registry).
 */
export const SUGGEST_FROM_TRANSFORMS = ['slugify'] as const;

/** The field-key grammar (`FieldSchema.name`, `FieldNameKeySchema`). */
const FIELD_KEY_GRAMMAR = /^[a-z_][a-z0-9_]*$/;

/**
 * `FieldSchema.suggestFrom` — `{ field, transform }`. A closed shape from its
 * first release: a misspelt key would otherwise parse and suggest nothing.
 */
export const SuggestFromSchema = strictObject({
  surface: "this field's `suggestFrom` declaration",
  history:
    'A new shape, closed from its first release: a misspelt key would otherwise parse and suggest nothing.',
  aliases: {
    source: 'field', from: 'field', sourceField: 'field', fromField: 'field',
    using: 'transform', via: 'transform', fn: 'transform', transformer: 'transform',
  },
}, {
  field: z.string().regex(FIELD_KEY_GRAMMAR).describe(
    'The SOURCE field: another field of the same object whose value the suggestion is computed from '
    + "(snake_case machine name), e.g. `'label'`.",
  ),
  transform: z.enum(SUGGEST_FROM_TRANSFORMS).describe(
    "How the source value becomes the suggestion. Closed set: `'slugify'` — a machine name: Chinese "
    + 'characters romanised as pinyin first, accents dropped, lowercased, every run of other characters '
    + 'one `_`, no leading or trailing `_`, a leading digit prefixed `n_`, at most 64 characters '
    + '(`Sales Order` → `sales_order`); a source whose slug comes out empty suggests nothing.',
  ),
});

/** Field types whose stored value the engine computes, so a suggested value never stands. */
const SUGGEST_FROM_COMPUTED_TYPES: ReadonlySet<string> = new Set(['formula', 'summary', 'autonumber']);

/**
 * Target types a suggestion fits. Opens with `text` alone, as the transform
 * set opens with `slugify` alone: the slug is a machine-name string, and a
 * control that cannot hold it (a number box, a checkbox, a picker) would leave
 * each create surface to invent its own rule. Widened when an object asks.
 */
const SUGGEST_FROM_TARGET_TYPES: ReadonlySet<string> = new Set(['text']);

/** The slice of a parsed field the field half reads. */
interface SuggestFromTargetField {
  readonly type?: unknown;
  readonly readonly?: unknown;
  readonly uiReadonly?: unknown;
  readonly expression?: unknown;
  readonly suggestFrom?: unknown;
}

/**
 * The FIELD half, called once from `FieldSchema`'s superRefine: the declaring
 * field is the target, so it must be a `text` field a person writes on a
 * create form. Refused, one issue at `['suggestFrom']`, when the field:
 *
 *  - is computed — `formula`, `summary`, `autonumber`, or a stored field with
 *    an `expression` (the engine writes it, so a suggested value never stands);
 *  - is of any other type than `text` (the slug is a machine-name string, and
 *    only a `text` field takes one);
 *  - is `readonly: true` (a non-system write drops it, so the suggestion is
 *    never saved);
 *  - is `uiReadonly: true` (the create dialog leaves it off and out of its
 *    payload, so the suggestion is never shown). Its conditional twins,
 *    `readonlyWhen` and `uiReadonlyWhen`, are per-record predicates that parse
 *    cannot judge on a create, and stay accepted.
 *
 * The sibling half — the source is a declared field of the same object, and
 * not the field itself — needs the object's field map and lives in
 * {@link refuseDishonestSuggestFrom}.
 */
export function refuseSuggestFromOnUnwritableField(field: SuggestFromTargetField, ctx: z.RefinementCtx): void {
  if (field.suggestFrom === undefined) return;
  const refuse = (reason: string): void => {
    ctx.addIssue({
      code: 'custom',
      path: ['suggestFrom'],
      message:
        `\`suggestFrom\` is not valid on ${reason} It declares the value a create form suggests for THIS field `
        + 'from another field of the same object, until the person edits it; only a field a person writes can '
        + 'take a suggestion. Drop the key, or declare it on the field the person types the machine name into.',
    });
  };
  if (typeof field.type === 'string' && SUGGEST_FROM_COMPUTED_TYPES.has(field.type)) {
    refuse(`a \`${field.type}\` field: the engine computes its value, so a suggested value never stands.`);
    return;
  }
  if (typeof field.type === 'string' && !SUGGEST_FROM_TARGET_TYPES.has(field.type)) {
    refuse(`a \`${field.type}\` field: the suggestion is a machine-name string, and only a \`text\` field takes one.`);
    return;
  }
  if (field.expression !== undefined) {
    refuse('a field computed from its `expression` on every write: a suggested value never stands.');
    return;
  }
  if (field.readonly === true) {
    refuse('a `readonly` field: a non-system write drops it from the payload, so a suggested value is never saved.');
    return;
  }
  if (field.uiReadonly === true) {
    refuse('a `uiReadonly` field: the create dialog leaves it off and out of its payload, so a suggested value is never shown.');
  }
}

/**
 * The SIBLING half, called once from `ObjectSchema`'s superRefine: each
 * `suggestFrom.field` names a declared field of THIS object other than the
 * declaring field. Refused, one issue at
 * `['fields', <field>, 'suggestFrom', 'field']`, naming the object, the field
 * and the source, when the source:
 *
 *  - is the declaring field itself (a field cannot be suggested from its own
 *    value);
 *  - names no declared field of this object.
 *
 * Judged at parse, so every door — `defineStack`, a raw `.parse()`, the save
 * door — refuses it; the key is new, so no metadata at rest carries it.
 */
export function refuseDishonestSuggestFrom(ownName: unknown, fields: unknown, ctx: z.RefinementCtx): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  const fieldMap = fields as Record<string, unknown>;
  for (const [fieldName, fieldDef] of Object.entries(fieldMap)) {
    const declared = (fieldDef as { suggestFrom?: unknown } | null)?.suggestFrom;
    const source = (declared as { field?: unknown } | null | undefined)?.field;
    if (typeof source !== 'string') continue;
    const where = `Field \`${fieldName}\` on object \`${objectName}\` declares \`suggestFrom.field: '${source}'\``;
    const prescription =
      '`suggestFrom.field` must name another field of this object, the one the suggestion is computed from '
      + "(e.g. `{ field: 'label', transform: 'slugify' }` on a `name` field).";
    const refuse = (reason: string): void => {
      ctx.addIssue({
        code: 'custom',
        path: ['fields', fieldName, 'suggestFrom', 'field'],
        message: `${where}, ${reason} ${prescription}`,
      });
    };
    if (source === fieldName) {
      refuse('which is the field itself: a field cannot be suggested from its own value.');
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(fieldMap, source)) {
      refuse(`but the object declares no field \`${source}\`.`);
    }
  }
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35897 · #35899] The words an `ObjectSchema.relatedLists` entry may say,
 * and the one reading of an entry's name.
 *
 * Since #35897 a declared `relatedLists` is the record page's TAB LIST: only
 * the relationships it names are shown as tabs, in its order. Three of its
 * words are not relationships but the record page's three BUILT-IN tabs,
 * named by the platform object each one draws:
 *
 *  - `sys_attachment` — the attachments tab (file rows), drawn only when the
 *    object enables files (`enable.files`);
 *  - `sys_approval_request` — the approvals tab (approval steps), drawn only
 *    when the record has approval requests;
 *  - `sys_activity` — the activity stream tab: ONE stream merging the
 *    activities, the discussion and the field changes (each part still
 *    switched by the object's own `enable` keys and `trackHistory`).
 *
 * A built-in is drawn by its own renderer, never queried as a child table, so
 * it is written only as its bare name: an object entry naming one is refused
 * at parse (it would carry a label or columns no built-in renderer reads).
 *
 * A fourth word names a long-text field's tab (#40473): `field:FIELD`
 * (`RECORD_PAGE_FIELD_TAB_ENTRY_PREFIX`), for a `markdown` / `richtext` /
 * `html` field the default record page draws as a tab of its own. Written
 * only bare, like a built-in. Unlisted, such a tab leads the tabs (in
 * field-definition order), so leaving it out never hides it; listed, it sits
 * at its entry's position, which is how design mode moves it.
 *
 * `sys_comment` and `sys_audit_log` are parts of the activity stream, not tabs
 * of their own; an entry naming one draws nothing, so `@objectstack/lint`
 * (`validate-related-list-refs`) warns and prescribes `sys_activity`.
 *
 * Readers: the record page (objectui `deriveRelatedLists` and the synthesized
 * page's tab list), Studio's related-list editor, `defineStack`'s name check
 * and the lint rule, each through these exports, so no second list exists.
 */

import type { MetadataReadDecoration } from '../kernel/metadata-read-decorations';

/** The record page's three built-in tabs, by the platform object each draws, in their default order. */
export const RECORD_PAGE_BUILTIN_TABS = ['sys_attachment', 'sys_approval_request', 'sys_activity'] as const;

/** One of the record page's built-in tab names. */
export type RecordPageBuiltinTab = (typeof RECORD_PAGE_BUILTIN_TABS)[number];

const BUILTIN_TAB_SET: ReadonlySet<string> = new Set(RECORD_PAGE_BUILTIN_TABS);

/** Is `name` one of the record page's built-in tabs (`sys_attachment`, `sys_approval_request`, `sys_activity`)? */
export function isRecordPageBuiltinTab(name: unknown): name is RecordPageBuiltinTab {
  return typeof name === 'string' && BUILTIN_TAB_SET.has(name);
}

/**
 * The platform objects that are PARTS of a built-in tab rather than tabs of
 * their own, each mapped to the built-in that draws it.
 */
export const RELATED_LIST_BUILTIN_PART_OF: Readonly<Record<string, RecordPageBuiltinTab>> = Object.freeze({
  sys_comment: 'sys_activity',
  sys_audit_log: 'sys_activity',
});

/**
 * The field types the default record page draws as a tab of their own: long
 * content (`markdown`, `richtext`, `html`). Each such field of the object is
 * drawn in its own tab beside the overview, labelled with the field's label,
 * ahead of the related and built-in tabs in field-definition order, and not
 * in the overview's field groups. `textarea` is not one of them.
 */
export const RECORD_PAGE_LONG_TEXT_FIELD_TYPES = ['markdown', 'richtext', 'html'] as const;

const LONG_TEXT_FIELD_TYPE_SET: ReadonlySet<string> = new Set(RECORD_PAGE_LONG_TEXT_FIELD_TYPES);

/** Is `type` a field type the default record page draws as a tab of its own (`markdown`, `richtext`, `html`)? */
export function isRecordPageLongTextFieldType(type: unknown): boolean {
  return typeof type === 'string' && LONG_TEXT_FIELD_TYPE_SET.has(type);
}

/**
 * The prefix of a `relatedLists` entry naming a long-text field's tab:
 * `field:FIELD` (e.g. `field:body`). The same word is the tab's address on
 * the record page. A colon is in no object or field name, so the entry can
 * never be read as a child object.
 */
export const RECORD_PAGE_FIELD_TAB_ENTRY_PREFIX = 'field:' as const;

/** The `relatedLists` entry (and tab address) of the long-text field `fieldName`'s tab: `field:FIELD`. */
export function recordPageFieldTabEntry(fieldName: string): string {
  return `${RECORD_PAGE_FIELD_TAB_ENTRY_PREFIX}${fieldName}`;
}

/**
 * The field a long-text tab entry names (`field:body` → `body`), or
 * `undefined` when `name` is not such an entry. The ONE reading of the entry
 * form, for every reader of `relatedLists` (the record page, design mode,
 * `defineStack`'s name check, the lint rule): an entry it answers for is a
 * tab of the page itself, never a child object.
 */
export function recordPageFieldTabEntryField(name: unknown): string | undefined {
  if (typeof name !== 'string' || !name.startsWith(RECORD_PAGE_FIELD_TAB_ENTRY_PREFIX)) return undefined;
  const field = name.slice(RECORD_PAGE_FIELD_TAB_ENTRY_PREFIX.length);
  return field.length > 0 ? field : undefined;
}

/**
 * What is wrong with the `relatedLists` long-text tab entries of an object
 * whose fields are `fields` (by name, as the object declares them): an entry
 * naming no field of the object, or a field whose type is not drawn as a tab
 * (`RECORD_PAGE_LONG_TEXT_FIELD_TYPES`). Each verdict carries the entry's
 * index and the sentence. Entries of any other form are not judged here.
 */
export function relatedListFieldTabRefusals(
  relatedLists: unknown,
  fields: unknown,
): Array<{ index: number; message: string }> {
  if (!Array.isArray(relatedLists)) return [];
  const byName = typeof fields === 'object' && fields !== null && !Array.isArray(fields)
    ? (fields as Record<string, unknown>)
    : {};
  const out: Array<{ index: number; message: string }> = [];
  relatedLists.forEach((entry: unknown, index: number) => {
    const field = recordPageFieldTabEntryField(entry);
    if (field === undefined) return;
    const def = byName[field];
    const types = RECORD_PAGE_LONG_TEXT_FIELD_TYPES.join(', ');
    if (typeof def !== 'object' || def === null) {
      out.push({
        index,
        message:
          `relatedLists[${index}] '${entry as string}' names no field of this object: a 'field:' entry places the tab ` +
          `of one of the object's own long-text fields (${types}). Name a declared field, or remove the entry.`,
      });
      return;
    }
    const type = (def as { type?: unknown }).type;
    if (!isRecordPageLongTextFieldType(type)) {
      out.push({
        index,
        message:
          `relatedLists[${index}] '${entry as string}' names the field '${field}' of type '${String(type)}', which the ` +
          `record page draws among the overview's fields, not as a tab: only ${types} fields have a tab of their own. ` +
          'Remove the entry.',
      });
    }
  });
  return out;
}

/** One `relatedLists` entry in its object form: the relationship named, with its own title and columns. */
export interface RelatedListEntryObject {
  readonly list: string;
  readonly label?: string;
  readonly columns?: readonly string[];
}

/** One `relatedLists` entry: the bare name, or the object form. */
export type RelatedListEntryInput = string | RelatedListEntryObject;

/**
 * [ADR-0146 D10] One entry of the paired `.custom` package's
 * `ObjectExtensionSchema.relatedLists`, in its object form: the object's entry
 * plus `hidden`. Only that arrangement writes `hidden`; an object's own
 * `relatedLists` hides a tab by leaving it out.
 */
export interface ObjectExtensionRelatedListEntryObject extends RelatedListEntryObject {
  readonly hidden?: boolean;
}

/**
 * The name one `relatedLists` entry gives: the bare string itself, or the
 * object form's `list`. `undefined` for anything else (a value the parse
 * refuses; a reader of a stored row places nothing for it).
 */
export function relatedListEntryName(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry;
  if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
    const list = (entry as { list?: unknown }).list;
    if (typeof list === 'string') return list;
  }
  return undefined;
}

/**
 * [ADR-0146 D10] Does one entry of the paired `.custom` package's
 * `relatedLists` hide its list (`{ list, hidden: true }`)? `false` for the
 * bare name and for every other value.
 */
export function relatedListEntryHidden(entry: unknown): boolean {
  return typeof entry === 'object' && entry !== null && !Array.isArray(entry)
    && typeof (entry as { list?: unknown }).list === 'string'
    && (entry as { hidden?: unknown }).hidden === true;
}

/**
 * [ADR-0146 D10] Does the entry name `entry` cover the list `name` whole?
 * The same name, or a bare child, which names every list of that child
 * (`task` covers `task` and `task.account`). One relationship does not cover
 * its child (`task.account` covers neither `task` nor `task.owner`).
 *
 * The ONE reading of "this entry speaks for that list", for the paired
 * `.custom` arrangement: a hidden entry hides the lists it covers, and an
 * entry of the arrangement it replaces is carried over unless an entry
 * covers it.
 */
export function relatedListNameCovers(entry: string, name: string): boolean {
  return entry === name || (!entry.includes('.') && name.startsWith(`${entry}.`));
}

/**
 * [ADR-0146 D10] The key of the read decoration a served `object` carries when
 * the paired `.custom` package arranges its record-page tabs (a member of
 * `METADATA_READ_DECORATIONS`, `@objectstack/spec/kernel`): derived on every
 * read, stripped on every write, never authorable.
 */
export const RELATED_LISTS_ARRANGEMENT_DECORATION = '_relatedListsArrangement' as const satisfies MetadataReadDecoration;

/**
 * [ADR-0146 D10] What the served `relatedLists` cannot say about a tab list
 * the paired `.custom` package declares.
 *
 * The served `relatedLists` keeps the meaning it has on every object: the
 * lists it names are the tabs, in its order. The registry fold writes the
 * `.custom` arrangement into it (the entries it shows, then the entries of
 * the arrangement it replaces that it does not name). Two things are left for
 * the reader, because only the reader knows which lists exist for the user:
 *
 *  - `hidden` — the lists the arrangement hides, as entry names (`task`, or
 *    `task.account`). A list one of them names is not drawn, also a list
 *    another package brings, which a served `relatedLists` never hides by
 *    leaving it out;
 *  - `unlisted` — what happens to a related list no served entry names.
 *    `'shown'`: it follows the listed tabs, and so does the attachments tab
 *    (where the object enables files); set where the arrangement replaced the
 *    AUTOMATIC tab list, in which every list shows. `'hidden'`: the served
 *    list's own rule (a list of the object's own package shows only when
 *    named, another package's shows at the end); set where the arrangement
 *    replaced a DECLARED tab list, whose unnamed entries the fold already
 *    appended. The rule holds for an EMPTY served list too: where the
 *    arrangement hides every tab of a declared list, nothing is left to
 *    serve, and an empty `relatedLists` on its own reads as "none declared,
 *    every list shows". Beside `'hidden'` it is a declared list that names
 *    nothing, so a list the owner hid by leaving it out stays hidden.
 */
export interface RelatedListsArrangement {
  /** The `.custom` package whose object extension declares the tab list. */
  readonly packageId: string;
  /** The lists the arrangement hides, as entry names (a child object, or object.field). */
  readonly hidden: readonly string[];
  /** Whether a related list no served entry names is shown after the listed tabs, or follows the served list's own rule (also where that list is empty). */
  readonly unlisted: 'shown' | 'hidden';
}

/**
 * [ADR-0146 D10] The {@link RelatedListsArrangement} a served object carries,
 * or `undefined` when no `.custom` package arranges its tabs (or the value is
 * not the decoration's shape). The ONE reading of the decoration, for the
 * record page (objectui `deriveRelatedLists` and the synthesized page's tab
 * list): with `undefined`, a reader behaves exactly as it did before the
 * decoration existed.
 */
export function readRelatedListsArrangement(object: unknown): RelatedListsArrangement | undefined {
  if (typeof object !== 'object' || object === null || Array.isArray(object)) return undefined;
  const value = (object as Record<string, unknown>)[RELATED_LISTS_ARRANGEMENT_DECORATION];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { packageId, hidden, unlisted } = value as { packageId?: unknown; hidden?: unknown; unlisted?: unknown };
  if (typeof packageId !== 'string' || packageId === '') return undefined;
  return {
    packageId,
    hidden: Array.isArray(hidden) ? hidden.filter((name): name is string => typeof name === 'string' && name !== '') : [],
    unlisted: unlisted === 'shown' ? 'shown' : 'hidden',
  };
}

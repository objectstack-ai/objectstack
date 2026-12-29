/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `referenceVia` pointer pair on a record form: one control for two columns.
 *
 * `@objectstack/spec`'s `FieldSchema.referenceVia` declares a `text` field as
 * the id half of a pointer pair (ADR-0052 §5): its value is a record id of the
 * object the sibling column names on the same row (`sys_task.record_id` with
 * `referenceVia: 'object_name'`). The rule that reads a pair is
 * `resolveRecordPointer` in `@object-ui/fields`; this module only decides how a
 * record form draws and writes one. It is pure: it registers nothing, so the
 * write step can import it without pulling a widget in.
 *
 * Invariants:
 * - Drawing ({@link foldRecordPointerPairs}). A drawn id half becomes the
 *   pointer control ({@link RECORD_POINTER_WIDGET_TYPE}), and its object half,
 *   when drawn too, is folded into it and not drawn as a text box of its own.
 *   Generic: every pair the object declares, never a named object.
 * - The control is told the pair the form OPENED with, and the names of both
 *   halves, by a stamp only this module issues ({@link openingRecordPointerOf}).
 *   A value under the stamp key that arrived as data is not one.
 * - Picking ({@link pickedRecordPointerPatch}). A pick writes both halves in
 *   one change; the live pair is read back from the form's record
 *   ({@link liveRecordPointerOf}).
 * - An id half whose author chose a `widget` keeps it: nothing is folded.
 * - The control is locked when either half is locked: clearing writes both.
 * - Writing ({@link withClearedPointerObjects}). When a save clears an id half
 *   the form opened with, it clears the object half in the same write, so the
 *   pair stays "both or neither". Only a clear does this: a stored row that
 *   holds an object half with no id is left as it is.
 */

import { resolveRecordPointer, type RecordPointer } from '@object-ui/fields';

/** The widget type a folded id half is drawn with (`field:record-pointer`). */
export const RECORD_POINTER_WIDGET_TYPE = 'record-pointer';

/** The key the form stamps the opening pair under, on the field's metadata. */
export const RECORD_POINTER_STAMP_KEY = 'recordPointerOpening';

/** The form's statement of the pair it opened with. */
export interface RecordPointerOpening {
  /** The pair, or `null` when the form opened with no complete pair. */
  pointer: RecordPointer | null;
  /** The id half's field name. */
  idField: string;
  /** The object half's field name: the id half's `referenceVia`. */
  objectField: string;
}

/** Every stamp this module issued; nothing parsed from JSON is ever in it. */
const ISSUED = new WeakSet<object>();

type Def = Record<string, unknown>;

const isDef = (v: unknown): v is Def => !!v && typeof v === 'object' && !Array.isArray(v);

/** Blank as the server reads a pointer half: absent, `null`, or only whitespace. */
export function isBlankPointerHalf(value: unknown): boolean {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

/** One declared pair: the id half's name, its object half's name, its definition. */
interface PointerPair {
  id: string;
  object: string;
  def: Def;
}

/** The pairs `objectFields` declares: `text` fields naming a sibling in `referenceVia`. */
function pointerPairsOf(objectFields: Readonly<Record<string, unknown>> | null | undefined): PointerPair[] {
  if (!isDef(objectFields)) return [];
  const pairs: PointerPair[] = [];
  for (const [name, def] of Object.entries(objectFields)) {
    if (!isDef(def) || def.type !== 'text') continue;
    const via = def.referenceVia;
    if (typeof via !== 'string' || via === '' || via === name) continue;
    pairs.push({ id: name, object: via, def });
  }
  return pairs;
}

/** The stamp the pointer control reads, or `undefined` when the form issued none. */
export function openingRecordPointerOf(field: unknown): RecordPointerOpening | undefined {
  if (!isDef(field)) return undefined;
  const stamp = field[RECORD_POINTER_STAMP_KEY];
  return isDef(stamp) && ISSUED.has(stamp) ? (stamp as unknown as RecordPointerOpening) : undefined;
}

function issueStamp(pointer: RecordPointer | null, pair: PointerPair): RecordPointerOpening {
  const stamp: RecordPointerOpening = { pointer, idField: pair.id, objectField: pair.object };
  ISSUED.add(stamp);
  return stamp;
}

/**
 * The pair the form now holds, for a control stamped `opening` whose id half
 * holds `value`, read against `liveValues` (the form's in-progress record).
 *
 * - The pair the form opened with, while both halves still hold it: the
 *   opening pair is returned as stamped (it carries `deletedLabel`).
 * - Otherwise the live pair: the id half's `value` and the object half's live
 *   value, both non-blank, as `resolveRecordPointer` reads a pair.
 * - `null` when either half is blank, or no live record was handed in and the
 *   id is not the one the form opened with.
 */
export function liveRecordPointerOf(
  opening: RecordPointerOpening,
  value: unknown,
  liveValues: Readonly<Record<string, unknown>> | null | undefined,
): RecordPointer | null {
  if (isBlankPointerHalf(value)) return null;
  const recordId = String(value);
  const known = opening.pointer;
  const liveObject = isDef(liveValues) ? liveValues[opening.objectField] : undefined;
  if (known && known.recordId === recordId && (liveObject === undefined || liveObject === known.objectName)) {
    return known;
  }
  if (typeof liveObject !== 'string' || isBlankPointerHalf(liveObject)) return null;
  return { objectName: liveObject, recordId };
}

/** The one write a pick makes: both halves of the pair, object half first. */
export function pickedRecordPointerPatch(
  opening: RecordPointerOpening,
  picked: { objectName: string; recordId: string } | null,
): Record<string, string | null> {
  return {
    [opening.objectField]: picked ? picked.objectName : null,
    [opening.idField]: picked ? picked.recordId : null,
  };
}

const hasWidgetHint = (f: Def): boolean =>
  (typeof f.widget === 'string' && f.widget !== '')
  || (isDef(f.field) && typeof f.field.widget === 'string' && f.field.widget !== '');

/**
 * `fields` as a record form draws them, with every drawn `referenceVia` id
 * half turned into the pointer control and its drawn object half folded in.
 *
 * `openingValues` is what the form opened with (the record read, or a create
 * form's seed); the pair in it is stamped on the control. Fields come back as
 * the same objects when the object declares no pair, or none is drawn.
 */
export function foldRecordPointerPairs<T extends Record<string, any>>(
  fields: T[] | undefined,
  objectFields: Readonly<Record<string, unknown>> | null | undefined,
  openingValues: Readonly<Record<string, unknown>> | null | undefined,
): T[] | undefined {
  if (!Array.isArray(fields)) return fields;
  const pairs = pointerPairsOf(objectFields);
  if (pairs.length === 0) return fields;
  const drawn = new Map<string, T>();
  for (const f of fields) if (isDef(f) && typeof f.name === 'string') drawn.set(f.name, f);

  const folded = new Set<string>();
  const replaced = new Map<string, T>();
  for (const pair of pairs) {
    const idField = drawn.get(pair.id);
    if (!idField || hasWidgetHint(idField)) continue;
    const objectField = drawn.get(pair.object);
    const pointer = resolveRecordPointer(
      {
        name: pair.id,
        type: 'text',
        referenceVia: pair.object,
        referenceDeletedWhen: pair.def.referenceDeletedWhen as never,
      },
      openingValues ?? null,
      (sibling) => {
        const options = isDef(objectFields?.[sibling]) ? (objectFields![sibling] as Def).options : undefined;
        return Array.isArray(options) ? options : null;
      },
    );
    const locked = idField.disabled === true || objectField?.disabled === true;
    const meta = isDef(idField.field) ? idField.field : {};
    replaced.set(pair.id, {
      ...idField,
      type: RECORD_POINTER_WIDGET_TYPE,
      ...(locked ? { disabled: true } : {}),
      field: { ...meta, [RECORD_POINTER_STAMP_KEY]: issueStamp(pointer, pair) },
    });
    if (objectField) folded.add(pair.object);
  }
  if (replaced.size === 0) return fields;
  const out: T[] = [];
  for (const f of fields) {
    const name = isDef(f) && typeof f.name === 'string' ? f.name : undefined;
    if (name !== undefined && folded.has(name)) continue;
    out.push(name !== undefined && replaced.has(name) ? replaced.get(name)! : f);
  }
  return out;
}

/**
 * `payload` with the object half of every pair whose id half it clears set to
 * `null` too.
 *
 * - `baseline` is what the form opened with: the record an edit form read, or
 *   a create form's seed. A clear is an id half non-blank there and blank in
 *   `payload`.
 * - Only a half `payload` carries is written: an object half the save strips
 *   (a field the caller may not edit) stays off the wire, and the server
 *   refuses the half pair as it would without this step.
 * - No baseline, or no pair declared, returns `payload` itself.
 */
export function withClearedPointerObjects(
  payload: Record<string, unknown>,
  baseline: Readonly<Record<string, unknown>> | null | undefined,
  objectFields: Readonly<Record<string, unknown>> | null | undefined,
): Record<string, unknown> {
  if (!isDef(payload) || !isDef(baseline)) return payload;
  let out: Record<string, unknown> | null = null;
  for (const pair of pointerPairsOf(objectFields)) {
    if (!Object.prototype.hasOwnProperty.call(payload, pair.id)) continue;
    if (!isBlankPointerHalf(payload[pair.id]) || isBlankPointerHalf(baseline[pair.id])) continue;
    if (!Object.prototype.hasOwnProperty.call(payload, pair.object)) continue;
    if (payload[pair.object] === null) continue;
    out ??= { ...payload };
    out[pair.object] = null;
  }
  return out ?? payload;
}

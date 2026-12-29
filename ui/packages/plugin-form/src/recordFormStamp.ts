/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record form's statement that one record is being edited here
 * (`withRecordBeingEdited` in `@object-ui/fields`), applied ONCE to the
 * resolved field list, at the step every `ObjectForm` layout draws its fields
 * through (`gateFormFields`).
 *
 * Invariants:
 * - Every field a record form draws is a field of the record being edited,
 *   whatever produced it: generated from the object schema, a `customFields`
 *   member, an inline section entry. So every one is stamped the same way,
 *   here, after the merge and the section expansion, never per source.
 * - Only this step writes the key. A field that arrives carrying it — a
 *   document's inline member, an object field — has it dropped before the
 *   stamp is applied, so what the widget reads is the form's statement, not
 *   the author's.
 * - Both faces a widget may read are handled: the runtime field itself and the
 *   object-field metadata it carries under `field`. Each is stamped on its own
 *   `lookupFilters`, so the face the widget reads carries its own stamp.
 * - A field whose faces neither read `{ $record }` nor carry the key comes
 *   back as the same object.
 * - A lookup declaring `lookupAutofill` also carries the definitions of its
 *   targets (`withLookupAutofillTargets`), read off the same field map: a
 *   pick copies an amount only into a target in the same currency
 *   (objectstack#36249), and a target's currency is its definition's. A
 *   target the form draws carries the name the form shows for it, so the
 *   note about a target it did not fill names it the same way. The stamp is
 *   written on every lookup declaring pairs, an empty one when the field map
 *   names none of its targets: it is also the form's statement that the pick
 *   may fill at all.
 * - A `tree` field on an edit form also leaves out the record being edited: a
 *   record is never its own parent, so its picker does not list it
 *   (`withoutEditedRecord`). The records below it are still listed. Only the
 *   choice is narrowed; whether a parent may be saved is the server's answer.
 * - A unit code field a quantity of the object points at says so on the face
 *   the widget reads (`withObjectUnitCode`, objectstack#45200), so the text
 *   widget draws the unit picker. The object's fields are asked, not the
 *   drawn ones: a read-only quantity names its unit field too, and the form
 *   does not draw it. A standalone `form` node still reads its own fields.
 * - The hosts this reaches are every record-form layout: `ObjectForm`'s
 *   simple and sectioned arms, `TabbedForm`, `WizardForm`, `ModalForm` and
 *   `DrawerForm`, and the forms drawn through `ObjectForm` (`MasterDetailForm`'s
 *   header and line form, `EmbeddableForm`). A line-item grid judges its own
 *   picks (`GridField`). A standalone `form` node drawn outside these hosts
 *   holds no object field map and is not stamped, so a `lookupAutofill`
 *   written by hand on its field fills nothing: the pairs are an object fact,
 *   run where the object is read.
 */
import { withObjectUnitCode } from '@object-ui/core';
import { RECORD_BEING_EDITED_KEY, withLookupAutofillTargets, withRecordBeingEdited } from '@object-ui/fields';
import type { Field as SpecField } from '@objectstack/spec/data';

type Def = Record<string, unknown>;

const isDef = (v: unknown): v is Def => !!v && typeof v === 'object' && !Array.isArray(v);

/** `face` without an authored stamp, then stamped by the form. */
function restamp(
  face: Def,
  objectFields: Readonly<Record<string, unknown>> | null | undefined,
  labels: Readonly<Record<string, string>>,
): Def {
  let clean = face;
  if (Object.prototype.hasOwnProperty.call(face, RECORD_BEING_EDITED_KEY)) {
    const { [RECORD_BEING_EDITED_KEY]: _authored, ...rest } = face;
    clean = rest;
  }
  return withLookupAutofillTargets(withRecordBeingEdited(clean, objectFields), objectFields, labels);
}

/** One entry of a field's `lookupFilters`. */
type LookupFilterEntry = NonNullable<SpecField['lookupFilters']>[number];

/** `face` with one more `lookupFilters` entry: every record but `recordId`. */
function withoutEditedRecord(face: Def, recordId: string | number): Def {
  const authored = Array.isArray(face.lookupFilters) ? (face.lookupFilters as LookupFilterEntry[]) : [];
  const notItself: LookupFilterEntry = { field: 'id', operator: 'ne', value: recordId };
  return { ...face, lookupFilters: [...authored, notItself] };
}

/**
 * `fields` as a record form draws them: each one stamped as a field of the
 * record being edited, with the object each `{ $record }` hop's lookup points
 * at read off `objectFields` (the edited object's field map; absent while the
 * schema loads, or on a form with no metadata source, when a hop names no
 * object and is left out). `editedRecordId` is the stored id of the record an
 * edit form holds; absent on a create form, and while the record loads.
 */
export function stampRecordFormFields<T extends Record<string, any>>(
  fields: T[] | undefined,
  objectFields: Readonly<Record<string, unknown>> | null | undefined,
  editedRecordId?: unknown,
): T[] | undefined {
  if (!Array.isArray(fields)) return fields;
  // Each drawn field's name as the form shows it (already translated), for a
  // lookup's note about a target it did not fill (objectstack#36249).
  const labels: Record<string, string> = {};
  for (const f of fields) {
    if (isDef(f) && typeof f.name === 'string' && typeof f.label === 'string' && f.label !== '') labels[f.name] = f.label;
  }
  const ownId = typeof editedRecordId === 'number' || (typeof editedRecordId === 'string' && editedRecordId !== '')
    ? editedRecordId
    : undefined;
  return fields.map((f) => {
    if (!isDef(f)) return f;
    const declared = typeof f.name === 'string' ? objectFields?.[f.name] : undefined;
    const pointsAtOwnObject = isDef(declared) && declared.type === 'tree';
    const stamp = (face: Def): Def => {
      const stamped = restamp(face, objectFields, labels);
      return pointsAtOwnObject && ownId !== undefined ? withoutEditedRecord(stamped, ownId) : stamped;
    };
    // The widget reads the metadata under `field`, or the field itself without it.
    const asUnitCode = (face: Def): Def =>
      typeof f.name === 'string' ? withObjectUnitCode(face, f.name, objectFields) : face;
    const outer = isDef(f.field) ? stamp(f) : asUnitCode(stamp(f));
    const inner = outer.field;
    const field = isDef(inner) ? asUnitCode(stamp(inner)) : inner;
    if (outer === f && field === inner) return f;
    return (field === inner ? outer : { ...outer, field }) as T;
  });
}

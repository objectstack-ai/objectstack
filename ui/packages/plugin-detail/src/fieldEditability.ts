/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * May THIS reader edit THIS field in place on the details body? The one answer
 * `DetailSection` draws a row by, and the one the title's row is offered by
 * while the record is edited (`./titleRowInEdit`), so a name field the row
 * would only print again is never offered.
 */
import { fieldReadOnlyByHand, resolveFieldAffordance } from '@object-ui/core';
import type { usePermissions } from '@object-ui/permissions';
import type { DetailViewField } from '@object-ui/types';
import { isComputedDetailField, isInlineExcludedDetailFieldType } from './fieldEnrichment';
import { NON_EDITABLE_SYSTEM_FIELDS } from './systemFields';

/** What a field's in-place edit is judged against. */
export interface FieldEditabilityInput {
  /** The object's definition. */
  objectSchema: any;
  objectName: string | undefined;
  /** The record as edited: the saved row under the draft. */
  data: any;
  /** The host predicate scope (`usePredicateScope()`). */
  scope: Record<string, unknown>;
  perms: ReturnType<typeof usePermissions>;
}

export interface FieldEditability {
  /** Everything but the type allows it: not locked, computed or system, and the caller may write it. */
  writable: boolean;
  /** `writable`, and of a type the page can edit in place. */
  editable: boolean;
}

export function detailFieldEditability(
  field: Pick<DetailViewField, 'name' | 'type' | 'readonly'>,
  { objectSchema, objectName, data, scope, perms }: FieldEditabilityInput,
): FieldEditability {
  const objectDefField = objectSchema?.fields?.[field.name];
  // Read the authored view type and the object type SEPARATELY — the gate is
  // the UNION of the two, so an authored display `type` (which still drives
  // renderer/editor selection through `enrichedField.type`) can narrow
  // editability but never widen it (objectui#3355). Shared with
  // HeaderHighlight via `isComputedDetailField` so the two can't drift.
  // A stored field carrying an `expression` is computed too (objectstack#31759).
  const isComputed = isComputedDetailField(field.type, objectDefField);
  // Honor the OBJECT metadata's read-only flag too — the row's enrichment
  // intentionally doesn't copy `readonly` into enrichedField, so read it
  // straight off objectDefField (covers formula / non-updateable fields the
  // framework flags `readonly:true` even when the view schema doesn't). And
  // never offer inline edit on immutable audit/identity fields by name
  // (created_at / id / …), in case a schema surfaces one as a section row.
  // The object field's lock goes through the one hand-lock verdict — `readonly`,
  // `readonlyWhen`, `uiReadonly`, `uiReadonlyWhen` over this record
  // (`fieldReadOnlyByHand`, `@object-ui/core`) — never `readonly` alone.
  const isReadonly =
    field.readonly === true || fieldReadOnlyByHand(objectDefField, data, { object: objectSchema, scope });
  const isSystem = NON_EDITABLE_SYSTEM_FIELDS.has(field.name);
  // The CALLER's write grant on this field (objectui#12103): the field
  // question of the `recordEdit` row of the affordance-to-grant map, the same
  // `write` question an edit form asks (`fieldWriteGate`). A field the
  // permission set marks `editable: false` — or the owner field without the
  // transfer grant — stays a read display, so in-place edit never offers a
  // write the server refuses with 403. The flags above are the object's; this
  // one is the principal's, and it only narrows.
  const isWriteGranted = !objectName || resolveFieldAffordance('recordEdit', perms, objectName, field.name);
  const writable = !isReadonly && !isComputed && !isSystem && isWriteGranted;
  // Types the fields package excludes from in-place editing — the SAME
  // alias-aware contract the grid consults, not a second list (objectui#4221).
  // `password` / `secret` are masked on read, so the row has no real value to
  // seed an editor with and the fallback below is a PLAIN TEXT input: it
  // rendered the mask as the value and wrote it back over the credential.
  // The container family rode the same fallback with an object-shaped value.
  // Read as the same narrow-only UNION as `isComputedFieldType` (#3355).
  const isInlineExcluded = isInlineExcludedDetailFieldType(field.type, objectDefField?.type);
  return { writable, editable: writable && !isInlineExcluded };
}

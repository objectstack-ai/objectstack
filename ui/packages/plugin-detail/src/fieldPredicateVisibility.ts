/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * A field's own `visibleWhen` on the record surfaces of this package — the ONE
 * implementation every surface that draws a record's fields calls: the details
 * body (`record:details`), the header highlights strip (`HeaderHighlight`, for
 * `record:highlights` and `DetailView`'s own strip) and `DetailView`'s body and
 * summary chips (the `detail-view` node and the record drawer).
 *
 * While the record is edited in place, all of them judge the values being
 * edited, as the entry form does ({@link recordPredicateGate}), and the saves
 * leave out what a rule has hidden ({@link draftToWrite}).
 *
 * Module-internal, except `draftToWrite`: the record page's edit state
 * (`@object-ui/app-shell`) saves the same draft.
 */

import {
  columnIdentity,
  evalFieldPredicate,
  isMissingForRequired,
  planObjectFormulas,
  resolveFieldRuleState,
  toPredicateRecord,
  type FieldRulePredicate,
} from '@object-ui/core';
import { withStoredFiles } from '@object-ui/fields';
import { draftHoldsChanges } from '@object-ui/react';
import { deriveFieldGroupDetailEntries } from './synth/buildDefaultPageSchema';

type Row = Record<string, unknown>;

/**
 * The record a field's or a field group's `visibleWhen` is evaluated against —
 * assembled the way the entry form assembles its own (objectui#11630).
 *
 * The form's `ruleRecord` (`@object-ui/components`' form renderer) seeds every
 * declared field to `null` and then overlays the DEFINED values it holds, so a
 * predicate naming a column the read did not return compares against `null`
 * instead of faulting on a missing key. This does the same over the object's
 * declared fields and the bound record.
 *
 * Relations are collapsed back to their stored foreign key first
 * (`toPredicateRecord`): the edit form reads its record without `$expand`, so
 * `record.owner == 'u1'` sees the id there, while a record page's record may
 * arrive expanded. Without the collapse one predicate would reach two verdicts
 * on the same record.
 */
export function assemblePredicateRecord(
  data: Record<string, unknown> | null | undefined,
  objectFields: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (objectFields && typeof objectFields === 'object' && !Array.isArray(objectFields)) {
    for (const name of Object.keys(objectFields)) out[name] = null;
  }
  const row = toPredicateRecord(data ?? {}, objectFields) as Record<string, unknown>;
  for (const key of Object.keys(row)) {
    if (row[key] !== undefined) out[key] = row[key];
  }
  return out;
}

/**
 * Does a field GROUP's `visibleWhen` admit the group on this record? The one
 * call `record:details` makes for a `{ group }` section (its
 * `sectionPredicateVisible` docblock says why: the form's engine, the form's
 * three inputs, fail-CLOSED), and the one the laid-out record page makes for
 * a field tab's groups before it draws the tab (objectstack#37802).
 */
export function fieldGroupPredicateVisible(
  visibleWhen: FieldRulePredicate,
  gate: RecordPredicateGate,
  where: string,
): boolean {
  return evalFieldPredicate(visibleWhen, gate.record(), false, gate.previous(), gate.scope, {
    context: `visibleWhen of ${where} — fail-closed, the group is hidden`,
  });
}

/** What a record surface's `visibleWhen` predicates are judged against. */
export interface RecordPredicateGate {
  /** `record`: the saved record, or while it is edited in place the values being edited. */
  record: () => Row;
  /** `previous`: the saved record, always. */
  previous: () => Row;
  /** The host predicate scope (`usePredicateScope()`): `current_user`, `features`. */
  scope: Row;
}

/**
 * The gate of the record `saved`, under an in-place edit's `draft` when there
 * is one (`useInlineEdit()?.draft`; objectstack#45513). The two records are
 * the edit form's: `record` is the live values over the persisted row, with
 * the object's formulas computed over them, and `previous` the persisted row.
 * With nothing edited both are the saved record.
 *
 * A value typed into a field that is hidden again is not one of the live
 * values ({@link draftWithoutHidden}), so what it admitted is hidden with it.
 *
 * Each record is assembled on first use and then reused, so a surface whose
 * fields declare no predicate does no extra work.
 */
export function recordPredicateGate(
  saved: Row | null | undefined,
  objectFields: Record<string, unknown> | undefined,
  scope: Row,
  draft?: Readonly<Row> | null,
): RecordPredicateGate {
  let previous: Row | undefined;
  const persisted = () => (previous ??= assemblePredicateRecord(saved, objectFields));
  if (!draft || Object.keys(draft).length === 0) return { record: persisted, previous: persisted, scope };
  let record: Row | undefined;
  return {
    record: () => (record ??= draftWithoutHidden(saved, objectFields, scope, draft).record),
    previous: persisted,
    scope,
  };
}

/**
 * The draft less every value typed into a field its own `visibleWhen` now
 * hides, and the record that is left. Leaving one out can hide the next (a
 * field shown by the value just left out), so it repeats until none is hidden.
 *
 * Kept, although the field is hidden: a value that hides its own field (an
 * unticked box shown only while ticked), and the emptying of a stored value.
 * Those are changes the reader made to the record, not leftovers.
 */
function draftWithoutHidden(
  saved: Row | null | undefined,
  objectFields: Record<string, unknown> | undefined,
  scope: Row,
  draft: Readonly<Row>,
): { draft: Row; record: Row } {
  const plan = planObjectFormulas(objectFields, scope);
  const previous = assemblePredicateRecord(saved, objectFields);
  const live = (values: Row): Row => {
    const row = assemblePredicateRecord({ ...saved, ...values }, objectFields);
    return plan ? plan.compute(row) : row;
  };
  let kept: Row = { ...draft };
  for (;;) {
    const hidden = Object.keys(kept).filter((name) => {
      const visibleWhen = declaredVisibleWhen(objectFields, name);
      if (visibleWhen == null) return false;
      if (isMissingForRequired(kept[name]) && !isMissingForRequired(saved?.[name])) return false;
      const { [name]: _own, ...others } = kept;
      return !fieldPredicateVisible(visibleWhen, { record: () => live(others), previous: () => previous, scope }, `field '${name}'`);
    });
    if (hidden.length === 0) return { draft: kept, record: live(kept) };
    kept = Object.fromEntries(Object.entries(kept).filter(([name]) => !hidden.includes(name)));
  }
}

/** What {@link draftToWrite} reads of the record being saved. */
export interface DraftToWriteInput {
  /** The saved record the draft was typed over. */
  saved: Readonly<Record<string, unknown>> | null | undefined;
  /** The object's definition: its fields and field groups. */
  objectSchema: unknown;
  /** The host predicate scope (`usePredicateScope()`). */
  scope: Record<string, unknown>;
}

/**
 * The part of an in-place edit's draft a save writes (objectstack#45513): the
 * draft less what was typed into fields the edit has hidden again, so a
 * required field that was never filled in does not refuse the save from out of
 * sight. A change to the saved record stays, hidden or not: a stored value the
 * reader emptied, and a changed member of a hidden group.
 *
 * - A value typed into a field its own `visibleWhen` now hides is left out, as
 *   the form clears it ({@link draftWithoutHidden}).
 * - A member of a hidden field GROUP keeps its value, as a hidden form
 *   section's values still submit; one that changes nothing (typed, then
 *   emptied) is left out, because a required field would refuse the empty value.
 */
export function draftToWrite(
  draft: Readonly<Record<string, unknown>>,
  { saved, objectSchema, scope }: DraftToWriteInput,
): Record<string, unknown> {
  const def = objectSchema as { fields?: Record<string, unknown> } | null | undefined;
  if (!def?.fields) return { ...draft };
  const { draft: kept, record } = draftWithoutHidden(saved, def.fields, scope, draft);
  const gate: RecordPredicateGate = { ...recordPredicateGate(saved, def.fields, scope), record: () => record };
  for (const entry of deriveFieldGroupDetailEntries(def as Parameters<typeof deriveFieldGroupDetailEntries>[0]) ?? []) {
    if (entry.visibleWhen == null) continue;
    const staged = (entry.section.fields as unknown[])
      .map((field) => columnIdentity(field))
      .filter((name): name is string => !!name && name in kept);
    if (staged.length === 0) continue;
    if (fieldGroupPredicateVisible(entry.visibleWhen as FieldRulePredicate, gate, `group '${entry.key ?? ''}'`)) continue;
    for (const name of staged) {
      if (!draftHoldsChanges({ [name]: kept[name] }, saved ?? {})) delete kept[name];
    }
  }
  // A file is held as it was read and written as its id (objectstack#47935).
  return withStoredFiles(kept, def.fields);
}

/**
 * Does a FIELD's own `visibleWhen` (`@objectstack/spec` `Field.visibleWhen`:
 * "field is shown only when TRUE (else hidden)") admit its row on this record?
 *
 * ⭐ The form's judge, called the form's way: `resolveFieldRuleState` from
 * `@object-ui/core`, the call the form renderer makes for a field's
 * `visibleWhen`, so the fault direction is the field rule's
 * (`VISIBLE_WHEN_FAULTED`, ADR-0137 D3): a predicate that cannot be evaluated
 * SHOWS the field and warns once. That is the opposite of a field group's gate
 * (fail-closed, `record:details`' `sectionPredicateVisible`), deliberately —
 * each slot keeps the direction the form gives it. `record` and `previous` are
 * the gate's ({@link recordPredicateGate}).
 *
 * Display only, as on the form: the record API serves the field either way.
 */
export function fieldPredicateVisible(
  visibleWhen: FieldRulePredicate,
  gate: RecordPredicateGate,
  where: string,
): boolean {
  return resolveFieldRuleState({ visibleWhen }, gate.record(), {}, gate.previous(), gate.scope, where).visible;
}

/** The OBJECT's declared `visibleWhen` of field `name`, if it declares one. */
function declaredVisibleWhen(
  objectFields: Record<string, unknown> | null | undefined,
  name: string,
): FieldRulePredicate | undefined {
  const declared = objectFields?.[name] as { visibleWhen?: FieldRulePredicate | null } | undefined;
  return declared?.visibleWhen ?? undefined;
}

/** What {@link dropFieldPredicateHidden} judges a list against. */
export interface FieldPredicateGate {
  /** The OBJECT's field declarations — where a field's `visibleWhen` is read, by name. */
  objectFields: Record<string, unknown> | null | undefined;
  /** The record, as {@link recordPredicateGate} hands it: asked only when a predicate is declared. */
  gate: RecordPredicateGate;
  /** Names the surface in the one-time fault warning, for the field `name`. */
  where: (name: string) => string;
}

/**
 * Drop every entry whose field's own `visibleWhen` is FALSE for the record —
 * see {@link fieldPredicateVisible}. An entry is a field name, a `{ name }` or
 * a `{ field }` descriptor (`columnIdentity`); the predicate is the OBJECT's
 * declaration of that field, never a key on the entry. An entry whose field
 * declares no predicate, or that names no field, is kept as it is.
 */
export function dropFieldPredicateHidden<T>(list: T[], against: FieldPredicateGate): T[];
export function dropFieldPredicateHidden<T>(list: T[] | undefined, against: FieldPredicateGate): T[] | undefined;
export function dropFieldPredicateHidden<T>(list: T[] | undefined, against: FieldPredicateGate): T[] | undefined {
  if (!list) return list;
  return list.filter((entry) => {
    const name = columnIdentity(entry);
    const visibleWhen = name ? declaredVisibleWhen(against.objectFields, name) : undefined;
    if (visibleWhen === undefined) return true;
    return fieldPredicateVisible(visibleWhen, against.gate, against.where(name!));
  });
}

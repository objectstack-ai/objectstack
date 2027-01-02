/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * 「May this caller write this field through this form?」 — asked once, of the
 * resolver that owns the answer (`80c54122e`), with the question the form's
 * mode asks (objectui#12082).
 *
 * ## The one answer, and where it lives
 *
 * `checkField(object, field, action)` in `@object-ui/permissions` IS that
 * resolver: `MePermissionsProvider` reads the server's `/me/permissions`
 * envelope, looks the caller's field-level grant up by `"<object>.<field>"`,
 * and falls back to the object-level grant for a field the permission set
 * never mentions. WHICH question a form asks is not this module's to decide
 * either: it is the form's row in the affordance-to-grant map
 * (`AFFORDANCE_GRANTS` in `@object-ui/core`, read through
 * `formFieldsAffordance` / `resolveFieldAffordance`). A create form asks
 * `create` — the server's insert rule, whose fallback is `allowCreate` — and
 * every other form that writes asks `write`, whose fallback is `allowEdit`.
 * Asking `write` in create mode was objectui#12082: a create-only role met a
 * create form with every field disabled and a save that posted `{}`.
 * ⛔ Nothing in this module re-derives any rung of it. It only ADAPTS that one
 * verdict into the shapes a form container needs:
 *
 *  - {@link fieldWriteGate} — the predicate `sanitizeFormData` takes, so the
 *    OUTBOUND payload never carries a field the caller may read but not edit;
 *  - {@link applyFieldPermissions} — the field-list pass that decides what
 *    RENDERS, so the form does not offer an affordance whose write the server
 *    will refuse;
 *  - {@link lineFieldAccess} — the same verdict for the lines of a line-items
 *    grid (objectui#10163, objectstack#45309).
 *
 * And one form-level step built on the render pass: {@link gateFormFields},
 * which adds the form-wide lock to it — the form's affordance closed by the
 * ADR-0092 D4 managed-object policy, the effective API operation set or the
 * caller's object grant (objectui#12082). It is the ONE step
 * every `ObjectForm` layout draws its resolved fields through (objectui#10612).
 *
 * ## Why both halves live in one module
 *
 * They express ONE invariant — *a form never submits a field it refuses to
 * render editable* — and that is the same invariant `sanitize.ts` states for
 * the server-owned roster. Spelling it separately at each container is how it
 * drifted: `ObjectForm` and `ModalForm` each carried their own copy of the
 * outbound strip and of the render pass, and `DrawerForm` — the third
 * container of the same family, reachable from the same authored
 * `formType: 'drawer'` metadata — carried NEITHER. Measured before this
 * module existed: the same edit, on the same record, with the same permission
 * set, sent `score` (field-level `editable: false`) from the drawer and
 * withheld it from the other two, and the drawer rendered it as an enabled
 * input while the other two rendered it disabled. One family, three answers.
 *
 * ## Fail-open is preserved, deliberately
 *
 * With no `PermissionProvider` / `MePermissionsProvider` mounted (`isLoaded`
 * false) every function here is a no-op and the form behaves exactly as it did
 * before permissions existed. That is the standing contract of this seam — a
 * standalone form, a designer preview and a public/guest surface have no
 * resolvable principal, and the server still enforces. Tightening it here
 * would brick those surfaces without adding any security the server does not
 * already provide.
 *
 * ⚠️ The form-wide lock {@link gateFormFields} adds is only PARTLY a
 * per-principal answer, and only that part fails open: its first input is the
 * object's own `managedBy` bucket and `userActions`, read with no principal at
 * all, exactly as the default arm has always read it. Its second input — the
 * server's effective API operation set — is absent without a provider, and
 * absent leaves the bucket's answer standing; its third — the caller's object
 * grant, `can` — answers `true` without a provider.
 */

import {
  formFieldsAffordance,
  fieldStaticallyReadOnlyByHand,
  isExpressionComputedField,
  resolveAffordance,
  resolveFieldAffordance,
  type SchemaLike,
} from '@object-ui/core';
import type { LineFieldAccess } from '@object-ui/fields';
import { narrowStateMachineOptions } from './stateMachineOptions';
import { stampRecordFormFields } from './recordFormStamp';
import { foldRecordPointerPairs } from './recordPointerPair';

/**
 * The permission surface this module consumes — structurally the subset of
 * `usePermissions()` that answers the write question. Declared structurally so
 * `@object-ui/plugin-form` binds to the two members it actually reads rather
 * than to the whole context type.
 */
export interface FieldWritePrincipal {
  isLoaded: boolean;
  checkField(object: string, field: string, action: 'read' | 'write' | 'create'): boolean;
}

/** A field-name predicate: `true` when the caller may write that field. */
export type FieldWriteGate = (fieldName: string) => boolean;

/**
 * Build the outbound write gate for one object, or `undefined` when there is
 * no resolved principal to ask.
 *
 * `undefined` rather than an always-true function on purpose: the callers hand
 * this straight to `sanitizeFormData`, whose option is absent-or-predicate, so
 * an unresolved principal produces the byte-identical payload it produced
 * before this gate existed.
 *
 * `mode` is required, not optional: it picks the question (objectui#12082),
 * and a container that forgot it would silently strip a create-only caller's
 * whole body again. A mode that writes nothing (`view`) gets the edit
 * question, the stricter of the two.
 */
export function fieldWriteGate(
  perms: FieldWritePrincipal | null | undefined,
  objectName: string,
  mode: string | undefined,
): FieldWriteGate | undefined {
  if (!perms?.isLoaded) return undefined;
  const affordance = formFieldsAffordance(mode) ?? 'editFormFields';
  return (fieldName: string) => resolveFieldAffordance(affordance, perms, objectName, fieldName);
}

export interface ApplyFieldPermissionsOptions {
  perms: FieldWritePrincipal | null | undefined;
  objectName: string;
  /**
   * The form's mode, which picks the field question (objectui#12082): `create`
   * asks the insert rule, any other mode but `view` the update rule. A
   * `view`-mode form renders everything read-only already.
   */
  mode?: string;
  /**
   * Optional hint placed on a field the caller may read but not edit, used
   * only when the field declares no description of its own. `ObjectForm`'s
   * simple variant is the one container that shows it.
   */
  deniedDescription?: string;
}

/**
 * The render half for a FORM: drop what the caller may not READ, and mark what
 * they may read but not WRITE as non-editable.
 *
 * Entries with no `name` (a section divider, a string field reference the
 * container has not resolved yet) pass through untouched — there is nothing to
 * ask the resolver about.
 */
export function applyFieldPermissions<T extends Record<string, any>>(
  fields: T[] | undefined,
  { perms, objectName, mode, deniedDescription }: ApplyFieldPermissionsOptions,
): T[] | undefined {
  if (!Array.isArray(fields)) return fields;
  if (!perms?.isLoaded) return fields;
  // The form's row in the affordance-to-grant map: `undefined` for a `view`
  // form, which asks no write question at all.
  const affordance = formFieldsAffordance(mode);
  const out: T[] = [];
  for (const f of fields) {
    if (!f?.name) { out.push(f); continue; }
    if (!perms.checkField(objectName, f.name, 'read')) continue; // omit entirely
    if (affordance && !resolveFieldAffordance(affordance, perms, objectName, f.name)) {
      out.push(
        deniedDescription
          ? { ...f, readOnly: true, disabled: true, description: f.description ?? deniedDescription }
          : { ...f, readOnly: true, disabled: true },
      );
      continue;
    }
    out.push(f);
  }
  return out;
}

/**
 * The principal surface {@link gateFormFields} reads: the field-level resolver,
 * the server's effective API operation set for an object (`/me/permissions`
 * `apiOperations`, objectstack#3391; `undefined` means "no effective set",
 * which leaves the object's own affordance standing), and the caller's object
 * grant (`usePermissions().can`, objectui#12082).
 */
export interface FormFieldPrincipal extends FieldWritePrincipal {
  can(object: string, action: 'create' | 'update' | 'delete'): boolean;
  getObjectApiOperations?: (object: string) => readonly string[] | undefined;
  /**
   * The verdict `can` is read from, with its reason. Read only to say WHY an
   * edit form's lock engaged: below `RecordFieldAccessScope`
   * (`@object-ui/permissions`) a row that refuses the update answers `update`
   * refused with a row reason (objectstack#27138).
   */
  check?(object: string, action: 'update'): { allowed: boolean; reason?: string };
}

export interface GateFormFieldsOptions extends ApplyFieldPermissionsOptions {
  perms: FormFieldPrincipal | null | undefined;
  /**
   * The object schema the form resolved (its `managedBy` bucket and
   * `userActions` opt-ins). `null` while it has not loaded, or when the form
   * has no metadata source, reads as the default bucket.
   */
  objectSchema: SchemaLike | null | undefined;
  /**
   * The persisted record an edit form holds — the row as the server last
   * stored it, the same value the arm hands its renderer as `previousValues`.
   * With it, a select governed by a blocking `state_machine` offers only the
   * moves the server accepts from that stored value (#25933). Absent while
   * the record has not loaded, and always absent on a create form.
   */
  previousValues?: Record<string, unknown> | null;
  /**
   * The values a create form opens with — its seeded defaults overlaid with
   * the caller's pre-fill. On a create form a select governed by a blocking
   * `state_machine` that declares `initialStates` offers only those, plus the
   * value it opens on (#27763). Ignored on every other mode.
   */
  openingValues?: Record<string, unknown> | null;
}

/**
 * The form-wide lock: `true` when the form's affordance is CLOSED — the
 * `createFormFields` row for a create form, `editFormFields` for an edit form,
 * resolved through the affordance-to-grant map (`resolveAffordance` in
 * `@object-ui/core`, objectui#12082).
 *
 * That resolver is the SAME one the record header, the list toolbar, the
 * related lists and the grids read, so a form cannot disagree with the button
 * that opened it. Three layers, intersected:
 *
 *  - the managed-object policy (ADR-0092 D4 / ADR-0103): `platform` and
 *    admin-editable `config` resolve open; the engine-owned buckets
 *    (`engine-owned`, `append-only`, `better-auth`) resolve closed unless the
 *    object OPENED per-record writing via `userActions.{edit,create}` (e.g.
 *    sys_user opens `edit` for its profile fields);
 *  - the server's effective API operation set for the object (objectstack#3546),
 *    so the lock engages when the server denies `update` (edit) or `create`
 *    (create);
 *  - the caller's object grant (objectui#12082): `allowEdit` for an edit form,
 *    `allowCreate` for a create form. Before the map, the edit form's half of
 *    this reached the fields only through the field question's `allowEdit`
 *    fallback, and the create form's half not at all.
 *
 * Any other mode never locks here: a `view` form disables every field on its
 * own, and a form with no declared mode was never locked by the default arm.
 * The server-side write guard remains the real boundary; this is UX only.
 */
function managedModeLocked(
  objectSchema: SchemaLike | null | undefined,
  perms: FormFieldPrincipal | null | undefined,
  objectName: string,
  mode: string | undefined,
): boolean {
  if (mode !== 'edit' && mode !== 'create') return false;
  const affordance = formFieldsAffordance(mode);
  if (!affordance) return false;
  return !resolveAffordance(affordance, { objectSchema, objectName, perms }).allowed;
}

/**
 * Why {@link closedFormAffordance} found the form's affordance closed: the
 * mode's affordance for the object (`create`, `edit`), or, on an edit form,
 * THIS record refusing the update while the object allows it (objectstack#27138)
 * — `record` when the server's record projection answered `writable: false`
 * (sharing, ownership, row-level security), `approval` when the host reported
 * a pending approval that locks the record, `closed` when the host reported
 * the record closed (ADR-0162: a closed state of its object holds).
 */
export type ClosedFormAffordance = 'create' | 'edit' | 'record' | 'approval' | 'closed';

/**
 * The row reasons `RecordFieldAccessScope` (`@object-ui/permissions`) answers
 * a refused `update` with, mapped to the affordance they close. Spelled in
 * both packages; the scope tests here mount the real scope, so a rename on
 * either side reds them.
 */
const ROW_REFUSALS: ReadonlyMap<string, ClosedFormAffordance> = new Map<string, ClosedFormAffordance>([
  ['record-not-writable', 'record'],
  ['record-locked-by-approval', 'approval'],
  ['record-closed', 'closed'],
]);

/**
 * Whether the form's lock is THIS record refusing the update. Such a record
 * takes no edit at all, so a container does not offer its Save: there is
 * nothing on the form the server would accept (objectstack#27138).
 */
export function closedForRecord(affordance: ClosedFormAffordance | undefined): boolean {
  return affordance === 'record' || affordance === 'approval' || affordance === 'closed';
}

/**
 * Which affordance the form-wide lock found CLOSED for this form, or
 * `undefined` when the lock does not engage (objectui#11000) — closed by the
 * managed-object policy, the effective API operation set or, since
 * objectui#12082, the caller's object grant.
 *
 * It is {@link managedModeLocked}, the very predicate {@link gateFormFields}
 * disables every drawn field on, read for its reason: `create` for a create
 * form, `edit` for an edit form, and `record` / `approval` / `closed` for an edit form
 * whose own row refuses the update (the reason the scoped `check` gave). The
 * locked form's notice
 * (`ClosedAffordanceNotice`) and the wizard's navigation gate read THIS, not a
 * verdict of their own, so a form cannot explain a lock it did not draw, nor
 * draw one it does not explain.
 *
 * A per-field lock never answers here: a field the caller may read but not
 * edit ({@link applyFieldPermissions}) or a field declared `readonly` locks
 * that one field while the form's affordance stays open.
 */
export function closedFormAffordance({
  perms,
  objectName,
  mode,
  objectSchema,
}: Pick<GateFormFieldsOptions, 'perms' | 'objectName' | 'mode' | 'objectSchema'>):
  | ClosedFormAffordance
  | undefined {
  if (!managedModeLocked(objectSchema, perms, objectName, mode)) return undefined;
  if (mode !== 'edit') return 'create';
  const reason = perms?.check?.(objectName, 'update')?.reason;
  return (reason !== undefined && ROW_REFUSALS.get(reason)) || 'edit';
}

/**
 * `face` without the `lookupAutofill` pairs whose target `mayWrite` refuses;
 * `face` itself when it declares none.
 */
function withoutRefusedPairs<T extends Record<string, any>>(face: T, mayWrite: FieldWriteGate): T {
  const pairs: unknown = face.lookupAutofill;
  if (!Array.isArray(pairs)) return face;
  const kept = pairs.filter((pair) => typeof pair?.target !== 'string' || mayWrite(pair.target));
  return kept.length === pairs.length ? face : { ...face, lookupAutofill: kept };
}

/**
 * `fields` with each lookup's `lookupAutofill` pairs narrowed to the targets
 * this person may write (objectstack#45325). The save leaves a refused field
 * out, so a pick that filled it would show a value nobody stores.
 *
 * - Only the person's permission is asked: `mayWrite`, the predicate the save
 *   strips by. A field only the author locked keeps its pair: a pick fills one
 *   that is `readonly` in the layout, and leaves one that `readonlyWhen` locks
 *   alone, which the form renderer judges at the pick (`pickTargetLocked`,
 *   objectstack#45719) since the rule reads live values.
 * - The pair is dropped before the lookup is stamped, so every reader of the
 *   declaration agrees: a pick, the fill of a create form's opening value and
 *   the currency judgement of the other targets. A refused target the form
 *   does not draw is covered too.
 * - Both faces a widget may read are narrowed: the field and its `field`.
 */
function withoutRefusedPickTargets<T extends Record<string, any>>(
  fields: T[] | undefined,
  mayWrite: FieldWriteGate | undefined,
): T[] | undefined {
  if (!mayWrite || !Array.isArray(fields)) return fields;
  return fields.map((f) => {
    if (!f || typeof f !== 'object') return f;
    const outer = withoutRefusedPairs(f, mayWrite);
    const inner: unknown = outer.field;
    if (!inner || typeof inner !== 'object') return outer;
    const field = withoutRefusedPairs(inner as Record<string, any>, mayWrite);
    return field === inner ? outer : { ...outer, field };
  });
}

/**
 * The ONE field-gate step every `ObjectForm` layout draws its RESOLVED fields
 * through (objectui#10612): the default arm (flat and sectioned), `DrawerForm`
 * and `ModalForm` (sections, derived field groups and flat), and `TabbedForm`
 * and `WizardForm` (sections).
 *
 * Two gates, in one pass, so no layout can apply one and skip the other:
 *
 *  1. field-level security — {@link applyFieldPermissions}: drop what the
 *     caller may not READ, lock what they may read but not WRITE;
 *  2. the form-wide lock — every drawn field is `disabled` when
 *     {@link managedModeLocked} says the mode's affordance is closed. Only
 *     `disabled`, not `readOnly`: the default arm's lock always drew a
 *     disabled input, and the submit button is left as it is.
 *
 * Between the two, a select governed by a blocking `state_machine` keeps only
 * the values the server accepts ({@link narrowStateMachineOptions}): on an
 * edit form handed its persisted record (`previousValues`), the moves from the
 * stored value (#25933); on a create form, the machine's `initialStates` plus
 * the value the form opens with (`openingValues`, #27763). It lives in this step for the
 * same reason the lock does: every layout draws through here, so no arm can
 * offer a move another arm withholds.
 *
 * Before this step the lock was stamped by the default arm's field generator
 * alone, so the drawer, modal, tabbed, split and wizard layouts drew live
 * inputs on a managed object whose write the server refuses (objectui#10613,
 * folded into objectui#10612). It runs on the resolved list rather than in a
 * generator, so every drawn field is locked — an inline `customFields` member
 * and an already-built section entry as much as a field generated from the
 * object — which is what "blanket" says.
 *
 * A lookup's pick fills no field the caller may not write
 * ({@link withoutRefusedPickTargets}); the pairs are narrowed before the stamp.
 *
 * For the same reason, the record form's stamp is applied here first
 * ({@link stampRecordFormFields}): every drawn field is a field of the record
 * being edited, so a `{ $record }` lookup filter resolves whatever produced the
 * field, and an authored stamp is dropped before the form writes its own.
 *
 * Entries with no `name` pass through untouched, as in the render pass.
 */
export function gateFormFields<T extends Record<string, any>>(
  fields: T[] | undefined,
  { objectSchema, previousValues, openingValues, ...options }: GateFormFieldsOptions,
): T[] | undefined {
  // Every drawn field is a field of the record being edited, whatever
  // produced it (generated, a `customFields` member, an inline section entry):
  // the form's stamp is applied here, once, after the merge and the section
  // expansion (`recordFormStamp.ts`).
  const stamped = stampRecordFormFields(
    withoutRefusedPickTargets(fields, fieldWriteGate(options.perms, options.objectName, options.mode)),
    (objectSchema as { fields?: Record<string, unknown> } | null | undefined)?.fields,
    options.mode === 'edit' ? previousValues?.id : undefined,
  );
  const permitted = applyFieldPermissions(stamped, options);
  if (!Array.isArray(permitted)) return permitted;
  const narrowed = narrowStateMachineOptions(permitted, {
    objectSchema,
    mode: options.mode,
    previousValues,
    openingValues,
  });
  const locked = managedModeLocked(objectSchema, options.perms, options.objectName, options.mode)
    ? narrowed.map((f) => (f?.name ? { ...f, disabled: true } : f))
    : narrowed;
  // A `referenceVia` pair is drawn as one control, last, so the control is
  // locked whenever either half came out of the steps above locked
  // (`recordPointerPair.ts`).
  return foldRecordPointerPairs(
    locked,
    (objectSchema as { fields?: Record<string, unknown> } | null | undefined)?.fields,
    openingValues ?? previousValues,
  );
}

/**
 * The same answer for the LINES under a record: what the save writes for this
 * person, as the grid and the hosts' own totals ask it (`LineFieldAccess`,
 * `@object-ui/fields`). A `readonly` or `uiReadonly` field is one the save
 * leaves out for everyone (`sanitizeFormData`), so nobody may write it, with a
 * resolved principal or without (objectstack#46429). `undefined` when neither
 * says anything. It holds the two questions of {@link fieldWriteGate}: a new line is saved as a
 * create and a stored one as an edit (`toWritable` in `masterDetailTx.ts`), so a
 * grid that holds both locks and fills each line by its own.
 *
 * `childSchema` is the child object's served definition: the server works out a
 * field that carries an `expression` on every write, whoever saves. A caller
 * must memoize the answer, which the grid compares by its members.
 */
export function lineFieldAccess(
  perms: FieldWritePrincipal | null | undefined,
  childObject: string,
  childSchema: { fields?: unknown } | null | undefined,
): LineFieldAccess | undefined {
  const mayCreate = fieldWriteGate(perms, childObject, 'create');
  const mayEdit = fieldWriteGate(perms, childObject, 'edit');
  const fields = childSchema?.fields as Record<string, unknown> | undefined;
  const lockedForAll = (fieldName: string) => fieldStaticallyReadOnlyByHand(fields?.[fieldName] as never);
  const leftOutOfCopy = (fieldName: string) => (fields?.[fieldName] as { clone?: unknown } | undefined)?.clone === false;
  if ((!mayCreate || !mayEdit) && !Object.keys(fields ?? {}).some((name) => lockedForAll(name) || leftOutOfCopy(name))) return undefined;
  return {
    mayWrite: (fieldName, line) => !lockedForAll(fieldName) && ((line === 'new' ? mayCreate : mayEdit)?.(fieldName) ?? true),
    serverComputes: (fieldName) => isExpressionComputedField(fields?.[fieldName]),
    lockedForAll,
    leftOutOfCopy,
  };
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30237, ADR-0148 D2] The recycle bin's restore: one entry written back
 * under its original ids, its cleared references re-linked, its roll-ups
 * recomputed, and `data.record.restored` published for every row that came
 * back.
 *
 * ## One verb: `restore`
 *
 * `ObjectQL.restore(entryId)` is dispatched through the middleware chain as the
 * `restore` operation, on the BUSINESS object the entry's master row belongs
 * to, with no `ast` and no id, as `purge(entryId)` is (`purge.ts`). [#45882] It
 * names a hook pair, `beforeRestore` / `afterRestore`, dispatched once for each
 * row of the entry on the row's own object (`restore-hooks.ts`).
 *
 * ## Who may restore (ADR-0148 D5, #30237)
 *
 * Two halves. `@objectstack/plugin-security` maps the verb to
 * `allowRestoreOwnDeleted` at the object gate: a caller whose object
 * permission folds to it (`objectPermissionGrants`, ruling Q5 = A: read bounds
 * it, `manageRecycleBin` and `modifyAllRecords` imply it) passes the chain.
 * The engine then asks whose entry it is ({@link assertCallerMayRestoreEntry}):
 * the caller restores an entry it deleted (`deleted_by` is its `userId`), and
 * any other entry only when it holds `manageRecycleBin` on the object, asked
 * of the registered effective-permission resolver. With no resolver, or one
 * that fails, the answer is no: fail closed. The system restores any entry.
 *
 * The tenant wall is the removal side's (`purge.ts`,
 * {@link recycleBinWallDenies}): a caller the wall denies sees no entry, and
 * the restore answers `null`.
 *
 * ## The entry is the unit (ADR-0148 D2)
 *
 * Every row of the entry comes back, the master first and its details after it
 * in the order the snapshot lists them, or none does. A restore that would
 * write something it should not refuses BEFORE it writes, and the entry stays.
 * A reason that an edit is refused for is answered as the write doors answer it
 * (below); these are the 409 codes (`RECYCLE_BIN_RESTORE_REFUSAL_CODES`):
 *
 *   - `RESTORE_PACKAGE_UNINSTALLED`: an object of the entry is no longer
 *     registered;
 *   - `RESTORE_APPROVAL_CANCELLED`: a row was deleted while its approval was
 *     in progress (a request pending, or between two of its steps), that
 *     delete ended the approval, and the row would come back
 *     still reading the pending status with no request left to decide it. The
 *     approvals plugin judges it, through the internal engine slot
 *     {@link APPROVAL_CANCELLED_RESTORE_JUDGE}; with no judge bound there is
 *     no such refusal;
 *   - `RESTORE_PARENT_PURGED`: a row's master-detail parent is neither live, nor
 *     a row of this entry, nor held by another entry (as its master or as a row
 *     of its cascade), or its object is no longer registered;
 *   - `RESTORE_PARENT_IN_RECYCLE_BIN`: a row's master-detail parent is not live
 *     but is held by another entry; the refusal names that entry, and restoring
 *     it first lets this one through. It is answered only when none of the
 *     permanent refusals stands for any row. Either way a detail is never
 *     written back under a parent that is not there;
 *   - `RESTORE_UNIQUE_VALUE_TAKEN`: a live row now holds a unique value of a
 *     snapshotted row, or its id. The probe reads as the caller; a value held
 *     where the caller cannot read (a `unique: 'global'` field across
 *     organizations) is refused by the store's own constraint at the write, and
 *     that violation is answered with the same code.
 *
 * [#47070] A required `lookup` whose target is gone is a 400 too, as a create
 * with the same values is: `VALIDATION_FAILED`, one `reference_not_found` on the
 * field, in a restore's own words ({@link lookupTargetRefusal}). Gone is neither
 * live nor a row of this entry. A target another entry holds is said to be in
 * the recycle bin, and restoring it first lets this one through; that answer,
 * like `RESTORE_PARENT_IN_RECYCLE_BIN`, comes only when nothing permanent stands
 * for any row. A multi-valued field is refused when none of its targets is left.
 *
 * [#47088] An OPTIONAL lookup to a record that is gone refuses nothing: the row
 * comes back with that field empty (a multi-valued one without that record), and the answer names it
 * ({@link RecycleBinRestoreResult.emptied}). `restore-gone-references.ts` holds
 * the rule. Every step after the checks reads the rows with those fields empty.
 *
 * [#47716] A cleared reference whose row is itself in the bin by now is filled in
 * the row as that row's entry holds it, so the row comes back with it:
 * `restore-held-references.ts`. `relinked` counts live rows only, so not this one.
 *
 * A re-link to a restored row the caller cannot read is refused 400 by the
 * `engine.update` that writes it, `reference_not_found` on the field, and what
 * the restore wrote before it is undone.
 *
 * [#44008] A loop is a 400 too: a row that would come back
 * below itself through a `tree` field is refused `400 VALIDATION_FAILED`, one
 * `invalid_value` on the field, as an edit that closes a loop is
 * (`tree-parent-cycle.ts`), in a restore's own words. The entry's rows and its
 * re-links are judged together, as the restore would leave them: a row alone
 * can close one (its parent moved below a record that still names the row), and
 * so can a re-link. A loop that was stored when the rows were deleted is
 * refused the same way, never repaired. The refusal names a record the restore
 * does not bring back only when the caller's own read returns it, and tells a
 * caller who may not query the field no parent of any record
 * ({@link readableRecords}). Nothing is locked between this check and the
 * writes: each re-link is judged once more when it is written, by
 * `engine.update`, and a row alone is not. A record moved in between, or by a
 * hook of that update, is refused there in the edit's words, and the restore
 * undone.
 *
 * The writes then run in one unit of work: in one transaction when every
 * object involved is stored by the bin's driver, and otherwise with each write
 * undone on failure, as the capture compensates (`capture.ts`).
 *
 * [#48054] The roll-up totals of the parents are stored in that transaction, so
 * nobody reads a total without a record that is back. Without one, or where a
 * parent is stored by another driver, they follow the unit ({@link totalsRideUnit}).
 * A total that cannot be stored is answered as a create answers it in its unit:
 * the rows stay, and `ERR_SUMMARY_RECOMPUTE` is thrown after the commit.
 *
 * ## Why raw
 *
 * The rows are written through each object's driver, not `engine.insert`: a
 * restore is not a create (ADR-0148 D2), so no insert hook runs, no default or
 * autonumber is issued and `created_by` / `created_at` stand as the snapshot
 * holds them. An app's rule about a restored row stands on `beforeRestore`
 * (`restore-hooks.ts`). The re-link of a cleared reference is the opposite
 * case: it edits a live row, so it goes through `engine.update` with the
 * restore's context, as the delete's `set_null` clear went
 * (`engine-cascade-planning.ts`).
 */

import { judgeClosedStateRestore } from '../closed-state-lock.js';
import {
  RECYCLE_BIN_GRANT_KEYS,
  RECYCLE_BIN_OBJECT,
  RecycleBinSnapshotSchema,
  isCompanyUnique,
  isUniqueDeclared,
  type EngineQueryOptions,
  type RecycleBinClearedReference,
  type RecycleBinSnapshotRow,
} from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SystemFieldName } from '@objectstack/spec/system';
import type { Logger } from '@objectstack/core';
import { isUniqueViolationError, keysetWalk, redactBoundStatement, uniqueViolationField } from '@objectstack/types';
import { objectPermissionGrants, type EffectiveObjectPermission, type TenantLayer0Verdict } from '@objectstack/spec/security';
import { isReadRefusal } from '../engine-file-reference-hydration.js';
import type { InsertHost } from '../engine-insert.js';
import type { EffectiveObjectPermissionsResolver } from '../engine-security-resolvers.js';
import type { OperationContext, ReferentialClearOption } from '../engine-top-level.js';
import { REFERENTIAL_CLEAR_OPTION, declaredMultiValued } from '../engine-top-level.js';
import { SummaryRecomputeError, type SummaryRecomputeFailure } from '../summary-errors.js';
import { isDeclaredReadFault } from '../engine-referential-integrity.js';
import { displayLabels } from '../duplicate-record-error.js';
import { ValidationError, resolveFieldLabel, type ValidationMessageContext } from '../validation/record-validator.js';
import { resolveTenantFieldName } from '../tenancy/system-write-organization.js';
import { treeParentGuard, type TreeRelink } from '../tree-parent-cycle.js';
import { recycleBinTakesObject } from './capture.js';
import { recycleBinCallRefusal, recycleBinWallDenies } from './purge.js';
import { emptyGoneReferences, liveTargets, storedReferenceIds, type EmptiedReference, type GoneReferences } from './restore-gone-references.js';
import { referencesHeldInBin, rowsWithReferences } from './restore-held-references.js';
import { restoreHooksFor, type RestoreHookHost, type RestoreHooks } from './restore-hooks.js';

const OWNING_COMPANY = SystemFieldName.OWNING_COMPANY_ID;

/**
 * [ADR-0148 D2 risk list; rulings 7837998442 Q1 = A, Q2 = A] The engine slot
 * the approvals plugin fills with its restore judge
 * (`@objectstack/plugin-approvals` `restore-judge-producer.ts`), read at use
 * and never cached. Internal to the two packages: not exported from this
 * package's entry, and spelled there by the same `Symbol.for` key, as
 * `APPROVAL_RECORD_LOCK_PRODUCER` is (`record-lock-read.ts`). `Symbol.for`
 * because the package ships an ESM and a CJS build and a process may load
 * both.
 */
export const APPROVAL_CANCELLED_RESTORE_JUDGE: unique symbol = Symbol.for('objectstack.objectql.approvalCancelledRestoreJudge');

/** A row the approvals judge says would come back reading a cancelled approval's pending status, and the status field. */
export interface ApprovalCancelledRow {
  readonly object: string;
  readonly id: string;
  readonly field: string;
}

/**
 * The approvals plugin's judgement over an entry's rows: the rows whose
 * approval the entry's delete ended (a pending request cancelled, or an
 * approval between two of its steps marked abandoned) and whose snapshot
 * still reads the pending status in that approval's status field. A row
 * absent from the answer is not refused. `deletedAt` is the entry's
 * `deleted_at`, the instant the delete operation opened its capture, before
 * its cascade walk (`capture.ts`): no effect of this delete, on any row of
 * the entry, is stamped earlier. The judge reads its own bookkeeping; a read
 * it cannot make is thrown, never answered as "nothing to refuse".
 */
export type ApprovalCancelledRestoreJudge = (
  rows: ReadonlyArray<{ readonly object: string; readonly id: string; readonly values: Readonly<Record<string, unknown>> }>,
  deletedAt: string | undefined,
) => Promise<ReadonlyArray<ApprovalCancelledRow>>;

/** What {@link restoreRecycleBinEntry} reads off the engine. */
export interface RecycleBinRestoreHost {
  readonly _registry: { getObject(name: string): unknown };
  readonly logger: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
  /**
   * The approvals plugin's restore judge, read off the engine's
   * {@link APPROVAL_CANCELLED_RESTORE_JUDGE} slot at use; `undefined` when no
   * approvals plugin bound one.
   */
  readonly approvalCancelledRestoreJudge: ApprovalCancelledRestoreJudge | undefined;
  /**
   * The registered effective object-permission resolver
   * (`ObjectQL.registerEffectiveObjectPermissionsResolver`); `undefined` when
   * none is registered.
   */
  readonly effectiveObjectPermissionsResolver: EffectiveObjectPermissionsResolver | undefined;
  getDriver(object: string): any;
  buildDriverOptions(object: string, execCtx?: ExecutionContext): any;
  executeWithMiddleware(ctx: OperationContext, executor: () => Promise<any>): Promise<any>;
  /** The Layer 0 verdict over the engine's own facts (`engine-driver-options.ts`). */
  engineLayer0Verdict(execCtx: ExecutionContext | undefined, activeOrganization: string | undefined): TenantLayer0Verdict;
  transaction<T>(callback: (trxCtx: any) => Promise<T>, baseContext?: any): Promise<T>;
  find(object: string, query?: EngineQueryOptions): Promise<any[]>;
  update(object: string, data: any, options?: any): Promise<unknown>;
  recomputeSummaries(childObject: string, records: any, previous: any, execCtx?: ExecutionContext): Promise<SummaryRecomputeFailure[]>;
  publishDataEvent(
    action: 'restored',
    object: string,
    input: { recordId: unknown; after?: unknown; organizationRow?: unknown; context?: ExecutionContext },
  ): Promise<void>;
  /** The caller's locale and translator, which a refusal names a field's label in (`engine-validation-messages.ts`). */
  validationMessageContext(object: string, context?: { locale?: string }): ValidationMessageContext;
  /** [#45882] The insert members the hook contexts of a restore are built from. */
  readonly hookHost: RestoreHookHost & Pick<InsertHost, 'getSummaryDescriptors'>;
  /** [#45882] Does a hook on `event` match `object`? */
  hasHooksFor(event: string, object: string): boolean;
}

/** The options `ObjectQL.restore` takes. */
export interface RecycleBinRestoreOptions {
  /** The caller; it scopes the entry to its organization and is authorized for `restore`. */
  context?: ExecutionContext;
  /**
   * The object the caller addresses the entry under (the REST door's
   * `/data/:object/recycle-bin/:entryId`). When given, an entry of another
   * object is not found: the restore answers `null` and dispatches nothing.
   */
  object?: string;
}

/** What `ObjectQL.restore` answers for an entry it wrote back. */
export interface RecycleBinRestoreResult {
  /** The entry that was restored, and is now removed. */
  readonly entryId: string;
  /** The object of the entry's master row. */
  readonly object: string;
  /** The id of the entry's master row, restored unchanged. */
  readonly recordId: string;
  /** Every row written back, the master first: object and id. */
  readonly rows: ReadonlyArray<{ readonly object: string; readonly id: string }>;
  /** How many cleared references of live rows were re-linked. */
  readonly relinked: number;
  /**
   * [#47088] The optional references that lost a record that is gone: the field
   * came back empty, or, multi-valued, without that record. Absent when there is
   * none to tell. A field the caller may not query is left out.
   */
  readonly emptied?: readonly EmptiedReference[];
}

/** A field as the restore reads it off an object's schema. */
interface FieldDef {
  readonly type?: unknown;
  readonly reference?: unknown;
  readonly unique?: unknown;
  readonly multiple?: unknown;
  readonly required?: unknown;
  readonly label?: string;
}

function fieldsOf(schema: unknown): Record<string, FieldDef> {
  const fields = (schema as { fields?: unknown } | undefined)?.fields;
  return fields && typeof fields === 'object' ? (fields as Record<string, FieldDef>) : {};
}

/** A stored value that holds something: not `null`, `undefined` or `''`. */
function holdsValue(value: unknown): boolean {
  return value !== null && value !== undefined && value !== '';
}

/** The refusal envelope every restore refusal shares (ADR-0112, status 409). */
function stampRefusal(err: any, message: string, developerMessage: string, details: Record<string, unknown>): Error {
  err.message = message;
  err.developerMessage = developerMessage;
  err.status = 409;
  err.httpStatus = 409;
  for (const [key, value] of Object.entries(details)) if (value !== undefined) err[key] = value;
  return err;
}

/** `RESTORE_PACKAGE_UNINSTALLED`: an object of the entry is no longer registered. */
function packageUninstalledRefusal(entryId: string, object: string): Error {
  const err: any = new Error();
  err.code = 'RESTORE_PACKAGE_UNINSTALLED';
  return stampRefusal(
    err,
    `This record cannot be restored: '${object}' no longer exists, because the package that defined it was uninstalled.`,
    `Recycle-bin entry '${entryId}' holds rows of '${object}', which the registry no longer has. ` +
      'A restore writes nothing for an object that does not exist; reinstall its package to restore the entry, or purge it.',
    { object, entryId },
  );
}

/**
 * `RESTORE_APPROVAL_CANCELLED`: a row was deleted while its approval was in
 * progress, the delete ended that approval, and the row would come back
 * reading the pending status in `field`, which no request will ever decide.
 * Permanent: ADR-0148 D2 writes a row back as it stood, so the restore cannot
 * put the record back as not submitted.
 */
function approvalCancelledRefusal(entryId: string, row: ApprovalCancelledRow): Error {
  const err: any = new Error();
  err.code = 'RESTORE_APPROVAL_CANCELLED';
  return stampRefusal(
    err,
    `This cannot be restored: the '${row.object}' record '${row.id}' it would bring back was deleted while its approval ` +
      `was in progress, and the delete ended that approval. Create that '${row.object}' record again and submit it for approval.`,
    `Recycle-bin entry '${entryId}' holds '${row.object}' '${row.id}', whose '${row.field}' reads the pending status of an ` +
      "approval that this entry's delete ended (a pending request cancelled with reason 'record_deleted', or an approval " +
      'between two of its steps marked abandoned). A restore writes a row back as it stood, so the record would come back ' +
      'in approval with no request left to decide it.',
    { object: row.object, recordId: row.id, field: row.field, entryId },
  );
}

/**
 * `RESTORE_PARENT_PURGED`: a row's master-detail parent is neither live nor in
 * the recycle bin, or its object is no longer registered (`objectGone`): the
 * parent can come back in neither case.
 */
function parentPurgedRefusal(
  entryId: string,
  row: { object: string; id: string },
  field: string,
  parent: { object: string; id: string },
  objectGone = false,
): Error {
  const err: any = new Error();
  err.code = 'RESTORE_PARENT_PURGED';
  return stampRefusal(
    err,
    objectGone
      ? `This record cannot be restored: the record it belongs to was a '${parent.object}', which no longer exists, because the package that defined it was uninstalled.`
      : 'This record cannot be restored: the record it belongs to was deleted for good.',
    `Recycle-bin entry '${entryId}' holds '${row.object}' '${row.id}', whose master-detail parent ` +
      `'${parent.object}' '${parent.id}' (field '${field}') ` +
      (objectGone
        ? `cannot come back: the registry no longer has '${parent.object}'. `
        : 'is neither live, nor a row of this entry, nor held by another recycle-bin entry. ') +
      'A detail is never written back under a parent that is not there.',
    { object: row.object, recordId: row.id, field, entryId, parentObject: parent.object, parentId: parent.id },
  );
}

/**
 * `RESTORE_PARENT_IN_RECYCLE_BIN`: a row's master-detail parent is not live but
 * is held by ANOTHER recycle-bin entry, as its master or as a row of its cascade. Unlike the other three, the
 * refusal is not permanent: it names that entry (`parentEntryId`), and
 * restoring it first lets this one through (ruling 6710220841 on #30237).
 */
function parentInRecycleBinRefusal(
  entryId: string,
  row: { object: string; id: string },
  field: string,
  parent: { object: string; id: string },
  parentEntryId: string,
): Error {
  const err: any = new Error();
  err.code = 'RESTORE_PARENT_IN_RECYCLE_BIN';
  return stampRefusal(
    err,
    'This record cannot be restored yet: the record it belongs to is in the recycle bin. Restore that record first.',
    `Recycle-bin entry '${entryId}' holds '${row.object}' '${row.id}', whose master-detail parent ` +
      `'${parent.object}' '${parent.id}' (field '${field}') is not live: recycle-bin entry '${parentEntryId}' holds it. ` +
      `Restore that entry first; a detail is never written back under a parent that is not there.`,
    { object: row.object, recordId: row.id, field, entryId, parentObject: parent.object, parentId: parent.id, parentEntryId },
  );
}

/**
 * `RESTORE_UNIQUE_VALUE_TAKEN`: a live row holds a unique value of a snapshotted row.
 *
 * `field` is the field the conflict is about, when it is known: the probe
 * names the field it read, and a store's own violation at the write names it
 * only when `uniqueViolationField` determinably does (an organization-scoped
 * unique field's `(organization_id, FIELD)` key names FIELD; an index name or a
 * composite of authored columns names none, and the refusal then names no
 * field). `fieldLabel` is its display name in the caller's locale, resolved as
 * the engine's unique envelope resolves it (`displayLabels`), and only when it
 * has one: the user-facing `message` names the field by it, `developerMessage`
 * by its API name.
 */
function uniqueValueTakenRefusal(
  entryId: string,
  row: { object: string; id: string },
  field: string | undefined,
  fieldLabel: string | undefined,
  cause?: unknown,
): Error {
  const err: any = new Error();
  err.code = 'RESTORE_UNIQUE_VALUE_TAKEN';
  const named = field !== undefined ? `'${field}'` : 'a unique value';
  stampRefusal(
    err,
    field === 'id'
      ? `This record cannot be restored: a record with its id exists again.`
      : `This record cannot be restored: another record now holds a value it must keep unique (${fieldLabel !== undefined ? `'${fieldLabel}'` : named}).`,
    `Recycle-bin entry '${entryId}' holds '${row.object}' '${row.id}', and a live row of '${row.object}' now holds ` +
      `${field === 'id' ? 'its id' : `its value of ${named}`}. A restore never forces a write over a live row: change ` +
      'or delete that row, then restore the entry again.',
    { object: row.object, recordId: row.id, field, fieldLabel: field !== undefined ? fieldLabel : undefined, entryId },
  );
  if (cause !== undefined) err.cause = redactBoundStatement(cause);
  return err;
}

/** A required `lookup` of a row of the entry, none of whose targets is live or in the entry. */
interface MissingLookupTarget {
  readonly row: RecycleBinSnapshotRow;
  readonly field: string;
  readonly target: string;
  readonly ids: readonly string[];
}

/**
 * [#47070] The refusal of a restore whose row would come back with a required
 * lookup to a record that is gone: the code of a create with the same values
 * (`400 VALIDATION_FAILED`, `reference_not_found` on the field), naming the row,
 * the field and, when `heldBy` is given, the recycle-bin entry to restore first
 * (`constraint.recycleBinEntryId`). The target's id is told only to a caller who
 * may query the field ({@link readableRecords}): it is a stored value of it.
 */
async function lookupTargetRefusal(
  this: Pick<RecycleBinRestoreHost, '_registry' | 'validationMessageContext' | 'find' | 'logger'>,
  missing: MissingLookupTarget,
  heldBy: { id: string; entryId: string } | undefined,
  context: ExecutionContext | undefined,
): Promise<Error> {
  const { row, field, target } = missing;
  const messages = this.validationMessageContext(row.object, context);
  const label = resolveFieldLabel(field, fieldsOf(this._registry.getObject(row.object))[field], messages);
  const named = (await readableRecords.call(this, row.object, field, [row.id], context)) !== undefined;
  const value = heldBy?.id ?? missing.ids[0];
  const shown = named ? ` ('${value}')` : '';
  const message = heldBy
    ? `This record cannot be restored yet: the ${label}${shown} of '${row.object}' '${row.id}' is in the recycle bin. Restore that record first.`
    : `This record cannot be restored: the ${label}${shown} of '${row.object}' '${row.id}' no longer exists, and ${label} is required. `
      + `Create the record again with another ${label}.`;
  return new ValidationError([{
    field,
    code: 'reference_not_found',
    message,
    label,
    constraint: { target, ...(heldBy ? { recycleBinEntryId: heldBy.entryId } : {}) },
    ...(named ? { value } : {}),
  }]);
}

/** The display label of an object's field in the caller's locale, or `undefined` when it has none (no field, or no label declared or translated). */
function fieldLabelOf(
  this: Pick<RecycleBinRestoreHost, '_registry' | 'validationMessageContext'>,
  object: string,
  field: string | undefined,
  context: ExecutionContext | undefined,
): string | undefined {
  if (field === undefined) return undefined;
  return displayLabels(this._registry.getObject(object), object, field, this.validationMessageContext(object, context)).field;
}

/** A stored snapshot, read off a driver that may hand JSON back as text; `undefined` when it does not parse. */
/** The entry's stored snapshot, parsed, or `undefined` when it does not parse (`list.ts` serves it as this answers it). */
export function parseSnapshot(stored: unknown) {
  let value = stored;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { value = undefined; }
  }
  const parsed = RecycleBinSnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** The entry's stored snapshot; an entry whose snapshot does not parse cannot be restored. */
function readSnapshot(entryId: string, stored: unknown) {
  const snapshot = parseSnapshot(stored);
  if (snapshot === undefined) {
    // The bin is engine-owned and its snapshot engine-written: an entry that
    // does not parse is a defect in the store, not a caller's mistake.
    const err: any = new Error(`Recycle-bin entry '${entryId}' holds a snapshot that does not parse, so it cannot be restored.`);
    err.entryId = entryId;
    throw err;
  }
  return snapshot;
}

/**
 * The live value a re-link writes, or `undefined` when the reference has been
 * changed since the delete and stays as it is (ADR-0148 D2: "only if nothing
 * has changed it since"):
 *
 *   - single-valued: re-linked while the field still holds no value;
 *   - multi-valued: the delete removed one member and kept the rest
 *     (`remainderAfterMemberRemoval`), so the member is added back while the
 *     field no longer holds it.
 */
export function relinkedValue(field: FieldDef | undefined, current: unknown, value: string): unknown {
  if (declaredMultiValued(field as { type?: unknown; multiple?: unknown } | undefined)) {
    const members: unknown[] = Array.isArray(current) ? current : holdsValue(current) ? [current] : [];
    if (members.some((m) => String(m) === value)) return undefined;
    return [...members, value];
  }
  return holdsValue(current) ? undefined : value;
}

/**
 * The refusal of a restore of an entry the caller did not delete, to a caller
 * that does not manage the object's recycle bin (ADR-0148 D5): `403
 * PERMISSION_DENIED`, the code the security layer's object gate answers.
 */
function notOwnEntryRefusal(entryId: string, object: string, unanswered: boolean): Error {
  const err: any = new Error(
    'You can restore only the records you deleted. Restoring a record someone else deleted needs the recycle-bin manager permission on this object.',
  );
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.httpStatus = 403;
  err.developerMessage =
    `Recycle-bin entry '${entryId}' of '${object}' was not deleted by this caller, and restoring another ` +
    `caller's entry needs '${RECYCLE_BIN_GRANT_KEYS.manage}' on '${object}' (ADR-0148 D5). ` +
    (unanswered
      ? 'No effective-permission resolver answered for this caller, so the restore failed closed.'
      : `The caller's effective permission on '${object}' does not grant it.`);
  err.object = object;
  err.entryId = entryId;
  return err;
}

/**
 * [#30237, ADR-0148 D5] Whose entry a restore may write back. The security
 * layer's object gate has already admitted the caller for `restore`
 * (`allowRestoreOwnDeleted`, or a grant that implies it); this asks the half
 * the gate cannot, since the dispatch carries no entry:
 *
 *   - the system restores any entry;
 *   - a caller restores an entry whose `deleted_by` is its own `userId`
 *     (`attributedUserId` is attribution only and authorizes nothing);
 *   - any other entry needs `manageRecycleBin` on the entry's object, folded
 *     by the spec's `objectPermissionGrants` over the caller's effective
 *     permission, as the registered resolver answers what the permission sets
 *     grant ({@link RECYCLE_BIN_MANAGEMENT_QUESTIONS}). No resolver
 *     registered, a resolver that throws, or a map with no entry for the
 *     object: refused. Fail closed.
 */
export async function assertCallerMayRestoreEntry(
  this: Pick<RecycleBinRestoreHost, 'effectiveObjectPermissionsResolver' | 'logger'>,
  entry: { id: string; object: string; deletedBy: unknown },
  context: ExecutionContext | undefined,
): Promise<void> {
  if (context?.isSystem === true) return;
  const caller = context?.userId;
  if (typeof caller === 'string' && caller !== '' && entry.deletedBy === caller) return;
  const answer = await callerRecycleBinManagement.call(this, 'restore', entry.object, context, entry.id);
  if (answer !== 'manages') throw notOwnEntryRefusal(entry.id, entry.object, answer === 'unanswered');
}

/**
 * The two acts that ask whether a caller manages an object's recycle bin, and
 * the permissions each reads:
 *
 *   - `listing` shows the object's entries and their stored values, so it reads
 *     the caller's effective permissions, the object's own
 *     `requiredPermissions` applied: a caller who may not read the object does
 *     not manage its listing;
 *   - `restore` (of an entry someone else deleted) reads what the caller's
 *     permission sets grant. The object gate has asked the object's
 *     `requiredPermissions` for the `restore` verb before it.
 */
export const RECYCLE_BIN_MANAGEMENT_QUESTIONS = {
  listing: { act: 'listing', permissions: { grantsOnly: false } },
  restore: { act: 'restore of another caller\'s entry', permissions: { grantsOnly: true } },
} as const;

/**
 * [#30237, ADR-0148 D5] Whether the caller manages the recycle bin of
 * `object`: whether the permissions `question` reads
 * ({@link RECYCLE_BIN_MANAGEMENT_QUESTIONS}) grant `manageRecycleBin` on it,
 * folded by the spec's `objectPermissionGrants` over the map the registered
 * resolver answers. The question comes first and has no default: every caller
 * names its own. `'unanswered'` when no resolver is registered or it throws,
 * which every caller refuses: fail closed. Asks nothing about the system; each
 * caller answers the system first.
 */
export async function callerRecycleBinManagement(
  this: Pick<RecycleBinRestoreHost, 'effectiveObjectPermissionsResolver' | 'logger'>,
  question: keyof typeof RECYCLE_BIN_MANAGEMENT_QUESTIONS,
  object: string,
  context: ExecutionContext | undefined,
  entryId?: string,
): Promise<'manages' | 'not-granted' | 'unanswered'> {
  const resolver = this.effectiveObjectPermissionsResolver;
  if (!resolver) return 'unanswered';
  const { act, permissions: asked } = RECYCLE_BIN_MANAGEMENT_QUESTIONS[question];
  let permissions: unknown;
  try {
    permissions = await resolver(context, asked);
  } catch (error) {
    this.logger.warn(`[recycle-bin] the effective-permission resolution failed, so the ${act} is refused (failed closed)`, {
      object, ...(entryId !== undefined ? { entryId } : {}), error,
    });
    return 'unanswered';
  }
  const permission =
    permissions !== null && typeof permissions === 'object' && Object.prototype.hasOwnProperty.call(permissions, object)
      ? (permissions as Record<string, unknown>)[object]
      : undefined;
  const manages =
    permission !== null && typeof permission === 'object' &&
    objectPermissionGrants(permission as EffectiveObjectPermission, RECYCLE_BIN_GRANT_KEYS.manage);
  return manages ? 'manages' : 'not-granted';
}

/**
 * The body of `ObjectQL.restore`: write one recycle-bin entry back. Answers
 * what came back, or `null` when no entry with that id is visible to the
 * caller's organization, or the composition registers no bin.
 */
export async function restoreRecycleBinEntry(
  this: RecycleBinRestoreHost,
  entryId: string | number,
  options?: RecycleBinRestoreOptions,
): Promise<RecycleBinRestoreResult | null> {
  if (!((typeof entryId === 'string' && entryId !== '') || (typeof entryId === 'number' && Number.isFinite(entryId)))) {
    throw recycleBinCallRefusal(
      'A restore names the recycle-bin entry by its id.',
      `ObjectQL.restore(entryId) takes the entry id as a non-empty string or a number; got ${JSON.stringify(entryId)}.`,
      undefined,
      'entryId',
    );
  }
  if (!this._registry.getObject(RECYCLE_BIN_OBJECT)) return null;
  const context = options?.context;
  if (recycleBinWallDenies.call(this, context)) return null;
  const binDriver = this.getDriver(RECYCLE_BIN_OBJECT);
  const found = ((await binDriver.find(
    RECYCLE_BIN_OBJECT,
    { object: RECYCLE_BIN_OBJECT, where: { id: entryId }, fields: ['id', 'object_name', 'record_id', 'snapshot', 'deleted_by', 'deleted_at'], limit: 1 },
    this.buildDriverOptions(RECYCLE_BIN_OBJECT, context),
  )) ?? []) as Array<Record<string, unknown>>;
  const entry = found[0];
  if (entry?.id == null || typeof entry.object_name !== 'string' || entry.object_name === '') return null;
  if (options?.object !== undefined && entry.object_name !== options.object) return null;
  const id = String(entry.id);
  const snapshot = readSnapshot(id, entry.snapshot);
  const opCtx: OperationContext = { object: entry.object_name, operation: 'restore', options: { context }, context };
  return await this.executeWithMiddleware(opCtx, async () => {
    if (recycleBinWallDenies.call(this, opCtx.context, opCtx.tenantLayer0Verdict)) return null;
    await assertCallerMayRestoreEntry.call(this, { id, object: entry.object_name as string, deletedBy: entry.deleted_by }, opCtx.context);
    await judgeRestore.call(this, id, snapshot.rows, snapshot.clearedReferences, instantOf(entry.deleted_at), opCtx.context);
    const gone = await emptyGoneReferences(this, snapshot.rows, (targets) => parentEntriesOf.call(this, targets, id, opCtx.context, 'answer'), opCtx.context);
    const { rows } = gone;
    const { told: emptied, untold } = await emptiedToTell.call(this, gone.emptied, opCtx.context);
    const hooks = await restoreHooksFor(this.hookHost, (event, object) => this.hasHooksFor(event, object), rows, opCtx.context);
    const heldInBin = await referencesHeldInBin(this, rows, snapshot.clearedReferences, (held) => parentEntriesOf.call(this, held, id, opCtx.context, 'answer'), opCtx.context);
    // Roll-ups recompute from the rows that are back (ADR-0148 D2), one call
    // per object, as an insert recomputes from the rows it wrote.
    const byObject = new Map<string, Array<Record<string, unknown>>>();
    for (const row of rows) {
      const record = { ...row.values, id: row.id };
      const records = byObject.get(row.object);
      if (records) records.push(record); else byObject.set(row.object, [record]);
    }
    const failures: SummaryRecomputeFailure[] = [];
    const recompute = async (inUnit?: (object: string) => boolean): Promise<void> => {
      for (const [object, records] of byObject) {
        if (inUnit && !inUnit(object)) continue;
        failures.push(...await this.recomputeSummaries(object, records, null, opCtx.context));
        byObject.delete(object);
      }
    };
    const relinked = await writeBack.call(this, id, rows, snapshot.clearedReferences, { handedOver: gone.handedOver, heldInBin }, hooks?.context ?? opCtx.context, hooks, recompute);
    if (untold.length > 0) {
      this.logger.info('[recycle-bin] a restore emptied references to records that are gone, and its answer does not name these fields', {
        entryId: id, count: untold.length, fields: [...new Set(untold.map((e) => `${e.object}.${e.field}`))],
      });
    }

    // What the unit did not store with the rows.
    await recompute();

    // One `data.record.restored` per row that came back: a restore is its own
    // event, never a create (ADR-0148 D2), so a record-created trigger does not fire.
    for (const row of rows) {
      const record = { ...row.values, id: row.id };
      await this.publishDataEvent('restored', row.object, { recordId: row.id, after: record, organizationRow: record, context: opCtx.context });
    }

    const result: RecycleBinRestoreResult = {
      entryId: id,
      object: entry.object_name as string,
      recordId: typeof entry.record_id === 'string' ? entry.record_id : rows[0].id,
      rows: rows.map((r) => ({ object: r.object, id: r.id })),
      relinked,
      ...(emptied.length > 0 ? { emptied } : {}),
    };
    if (failures.length > 0) throw new SummaryRecomputeError(failures, result);
    return result;
  });
}

/**
 * [#47088] The emptied references, split into those of a field the caller may
 * query ({@link readableRecords}), which the answer names, and the rest, which
 * the log counts once the restore has landed. A read that fails is a no: what
 * the answer names never ends the restore.
 */
async function emptiedToTell(
  this: Pick<RecycleBinRestoreHost, 'find' | 'logger'>,
  emptied: readonly EmptiedReference[],
  context: ExecutionContext | undefined,
): Promise<{ told: EmptiedReference[]; untold: EmptiedReference[] }> {
  const answers = new Map<string, boolean>();
  for (const { object, id, field } of emptied) {
    const key = `${object}\u0000${field}`;
    if (answers.has(key)) continue;
    try {
      answers.set(key, (await readableRecords.call(this, object, field, [id], context)) !== undefined);
    } catch (error) {
      this.logger.warn('[recycle-bin] the caller\'s read of a field a restore emptied failed, so its answer does not name the field', {
        object, field, error: redactBoundStatement(error),
      });
      answers.set(key, false);
    }
  }
  const named = (e: EmptiedReference) => answers.get(`${e.object}\u0000${e.field}`) === true;
  return { told: emptied.filter(named), untold: emptied.filter((e) => !named(e)) };
}

/** A stored instant as ISO text: a driver may hand a timestamp back as text or as a `Date`. */
function instantOf(value: unknown): string | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * Refuse, before anything is written, a restore that would write what it
 * should not. Reads only, as the caller; the approvals judge reads its own
 * bookkeeping by its own rules, and {@link missingLookupTargets} asks as the
 * system whether a target exists.
 *
 * Every row is judged for the PERMANENT refusals first (package uninstalled,
 * approval cancelled, parent purged, id or unique value taken, target of a
 * required lookup purged), and only then is a parent, or such a target, that is
 * in the bin answered: `RESTORE_PARENT_IN_RECYCLE_BIN` tells the caller that
 * restoring another entry first lets this one through, which is false while a
 * permanent reason stands, so it never hides one. A parent loop is judged
 * between the two: a person can open one by moving a record, but restoring
 * another entry does not.
 *
 * The parents and targets that are neither live nor in this entry are collected across
 * every row and field first, and the bin is asked about all of them at once
 * ({@link parentEntriesOf}): an entry of 500 details under one missing parent
 * reads the bin once, not 500 times.
 */
async function judgeRestore(
  this: RecycleBinRestoreHost,
  entryId: string,
  rows: RecycleBinSnapshotRow[],
  clearedReferences: RecycleBinClearedReference[],
  deletedAt: string | undefined,
  context: ExecutionContext | undefined,
): Promise<void> {
  // 1. Every object of the entry still exists.
  for (const row of rows) {
    if (!this._registry.getObject(row.object)) throw packageUninstalledRefusal(entryId, row.object);
  }
  // 1b. No row comes back reading the pending status of an approval its own
  //     delete ended. Asked of the approvals plugin once for every row (a
  //     detail row can carry its own approval); the first refused row in
  //     snapshot order is named. No judge bound: no approvals, nothing to refuse.
  const judge = this.approvalCancelledRestoreJudge;
  if (typeof judge === 'function') {
    const refused = await judge(rows, deletedAt);
    if (refused.length > 0) {
      const named = rows
        .map((r) => refused.find((x) => x.object === r.object && x.id === r.id))
        .find((x): x is ApprovalCancelledRow => x !== undefined) ?? refused[0];
      throw approvalCancelledRefusal(entryId, named);
    }
  }
  const keyOf = (object: string, id: string) => `${object}\u0000${id}`;
  const inEntry = new Set(rows.map((r) => keyOf(r.object, r.id)));
  const isLive = async (object: string, where: Record<string, unknown>): Promise<boolean> => {
    const live = ((await this.getDriver(object).find(
      object,
      { object, where, fields: ['id'], limit: 1 },
      this.buildDriverOptions(object, context),
    )) ?? []) as unknown[];
    return live.length > 0;
  };
  /** Each master-detail reference whose parent is not live, in row order, and each such parent once. */
  const missing: Array<{ row: RecycleBinSnapshotRow; field: string; parent: { object: string; id: string } }> = [];
  const missingParents = new Map<string, { object: string; id: string }>();
  /** [ADR-0162 D7] Each live master a row of the entry comes back under, for the closed-state lock. */
  const liveParents: Array<{ object: string; field: string; master: string; id: string }> = [];
  for (const row of rows) {
    const schema = this._registry.getObject(row.object);
    const fields = fieldsOf(schema);
    // 2. Every master-detail parent is live, or comes back with this entry.
    for (const [field, def] of Object.entries(fields)) {
      if (def?.type !== 'master_detail' || typeof def.reference !== 'string') continue;
      const value = row.values[field];
      if (!holdsValue(value)) continue;
      const parent = { object: def.reference, id: String(value) };
      const key = keyOf(parent.object, parent.id);
      if (inEntry.has(key)) continue;
      // A parent whose object is no longer registered can be neither live nor
      // restored (its own entry would refuse RESTORE_PACKAGE_UNINSTALLED), so it
      // is gone for good, whatever the bin holds.
      if (!this._registry.getObject(parent.object)) throw parentPurgedRefusal(entryId, row, field, parent, true);
      if (!missingParents.has(key) && await isLive(parent.object, { id: parent.id })) {
        liveParents.push({ object: row.object, field, master: parent.object, id: parent.id });
        continue;
      }
      missing.push({ row, field, parent });
      missingParents.set(key, parent);
    }
    // 3. No live row holds its id, or a unique value of it.
    if (await isLive(row.object, { id: row.id })) throw uniqueValueTakenRefusal(entryId, row, 'id', fieldLabelOf.call(this, row.object, 'id', context));
    const tenantField = resolveTenantFieldName(schema);
    for (const [field, def] of Object.entries(fields)) {
      if (field === 'id' || !isUniqueDeclared(def?.unique)) continue;
      const value = row.values[field];
      if (!holdsValue(value) || (typeof value === 'object')) continue;
      const where: Record<string, unknown> = { [field]: value };
      // A per-organization unique value is unique within the row's own organization.
      if (def.unique !== 'global' && tenantField && holdsValue(row.values[tenantField])) where[tenantField] = row.values[tenantField];
      // …and a per-company one within the row's own company; the rows without one are one group (ADR-0120, note of 2026-12-27).
      if (isCompanyUnique(def.unique)) where[OWNING_COMPANY] = row.values[OWNING_COMPANY] ?? null;
      if (await isLive(row.object, where)) throw uniqueValueTakenRefusal(entryId, row, field, fieldLabelOf.call(this, row.object, field, context));
    }
  }
  // [ADR-0162 D7] Then: no row comes back under a LIVE master that is closed
  //    and not part of the entry: that is adding a line to a closed document
  //    through another door. Judged before anything is written; a restore in
  //    a system context passes.
  await judgeClosedStateRestore.call(this, liveParents, context);
  const missingTargets = await missingLookupTargets.call(this, rows, inEntry, context);
  // 4. The bin, asked once about every missing parent and lookup target: one not
  //    held is purged (permanent); then, nothing permanent standing, one held is
  //    the reason.
  const wanted = new Map(missingParents);
  for (const m of missingTargets) for (const id of m.ids) wanted.set(keyOf(m.target, id), { object: m.target, id });
  const heldBy = wanted.size === 0 ? new Map<string, string>() : await parentEntriesOf.call(this, [...wanted.values()], entryId, context);
  for (const m of missing) {
    if (!heldBy.has(keyOf(m.parent.object, m.parent.id))) throw parentPurgedRefusal(entryId, m.row, m.field, m.parent);
  }
  const heldTargetOf = (m: MissingLookupTarget) => m.ids.find((targetId) => heldBy.has(keyOf(m.target, targetId)));
  const purgedTarget = missingTargets.find((m) => heldTargetOf(m) === undefined);
  if (purgedTarget) throw await lookupTargetRefusal.call(this, purgedTarget, undefined, context);
  await judgeParentLoops.call(this, rows, clearedReferences, context);
  if (missing.length > 0) {
    const first = missing[0];
    throw parentInRecycleBinRefusal(entryId, first.row, first.field, first.parent, heldBy.get(keyOf(first.parent.object, first.parent.id))!);
  }
  if (missingTargets.length > 0) {
    const targetId = heldTargetOf(missingTargets[0])!;
    throw await lookupTargetRefusal.call(this, missingTargets[0], { id: targetId, entryId: heldBy.get(keyOf(missingTargets[0].target, targetId))! }, context);
  }
}

/**
 * [#47070] The required `lookup` fields of the entry's rows that name only
 * records that are gone, in row order. Each target is asked for once, however
 * many rows name it.
 *
 * The question is whether the record exists, not whether the caller may read
 * it: a restored row keeps a reference its restorer cannot read, so the read is
 * the system's, over every organization. As on a write
 * (`assertReferencesResolve`), a target that cannot be checked refuses nothing:
 * its object is not registered, or the read of it fails. A fault the store
 * declares to be the server's ({@link isDeclaredReadFault}) is thrown on, as a
 * create throws it: the restore can be sent again once the store answers.
 */
async function missingLookupTargets(
  this: Pick<RecycleBinRestoreHost, '_registry' | 'find' | 'logger'>,
  rows: RecycleBinSnapshotRow[],
  inEntry: ReadonlySet<string>,
  context: ExecutionContext | undefined,
): Promise<MissingLookupTarget[]> {
  const named: MissingLookupTarget[] = [];
  const asked = new Map<string, Set<string>>();
  for (const row of rows) {
    for (const [field, def] of Object.entries(fieldsOf(this._registry.getObject(row.object)))) {
      if (def?.type !== 'lookup' || def.required !== true || typeof def.reference !== 'string') continue;
      const target = def.reference;
      if (!this._registry.getObject(target)) continue;
      const ids = storedReferenceIds(row.values[field]);
      if (ids.length === 0 || ids.some((id) => inEntry.has(`${target}\u0000${id}`))) continue;
      named.push({ row, field, target, ids });
      const ofTarget = asked.get(target) ?? new Set<string>();
      for (const id of ids) ofTarget.add(id);
      asked.set(target, ofTarget);
    }
  }
  const live = await liveTargets(this, asked, context, isDeclaredReadFault);
  return named.filter(({ target, ids }) => {
    const found = live.get(target);
    return found !== undefined && !ids.some((id) => found.has(id));
  });
}

/**
 * [#44008] Refuse a restore that would put a record below itself through a
 * `tree` field, judged on the rows and the re-links together
 * (`TreeParentGuard.judgeRestore`). Read through the driver, as the writes go:
 * a record the caller may not read still closes a loop.
 */
async function judgeParentLoops(
  this: RecycleBinRestoreHost,
  rows: RecycleBinSnapshotRow[],
  clearedReferences: RecycleBinClearedReference[],
  context: ExecutionContext | undefined,
): Promise<void> {
  for (const object of new Set(rows.map((r) => r.object))) {
    const schema = this._registry.getObject(object);
    const driver = this.getDriver(object);
    const driverOptions = this.buildDriverOptions(object, context);
    const guard = treeParentGuard(
      schema as Parameters<typeof treeParentGuard>[0],
      async (_object, { where, fields, limit }) => (await driver.find(object, { object, where, fields, limit }, driverOptions)) ?? [],
      context,
      this.validationMessageContext(object, context),
    );
    if (!guard) continue;
    // A `tree` field names its own object, so only that object's references count.
    const relinks: TreeRelink[] = [];
    for (const ref of clearedReferences) {
      if (ref.object !== object || fieldsOf(schema)[ref.field]?.type !== 'tree') continue;
      const relink = await pendingRelink.call(this, ref, driverOptions);
      if (relink) relinks.push({ id: ref.id, field: ref.field, parent: relink.next });
    }
    await guard.judgeRestore(rows.filter((r) => r.object === object), relinks, (field, ids) => readableRecords.call(this, object, field, ids, context));
  }
}

/**
 * [#44008] Which of `ids`, records of `object`, the caller's own read returns,
 * for a parent-loop refusal to name; `undefined` when the caller may not query
 * `field`, and the refusal then tells no parent of any record. The read is the
 * engine's, as the caller, and sorts by `field`, so it is refused as a listing
 * sorted by it is, whether or not the ids are stored. A refusal of the caller's
 * read ({@link isReadRefusal}), or a row answered without the field, gives
 * `undefined`. A read that fails for any other reason is an error: it is thrown
 * on, and the restore ends with it before it writes. The system's own read
 * returns every stored one; a call with no context has no caller to read as,
 * and may name all.
 */
async function readableRecords(
  this: Pick<RecycleBinRestoreHost, 'find' | 'logger'>,
  object: string,
  field: string,
  ids: readonly string[],
  context: ExecutionContext | undefined,
): Promise<ReadonlySet<string> | undefined> {
  if (!context) return new Set(ids);
  try {
    const rows = await this.find(object, { where: { id: { $in: [...ids] } }, fields: ['id', field], orderBy: [{ field }], limit: ids.length, context });
    return rows.every((row) => Object.prototype.hasOwnProperty.call(row, field)) ? new Set(rows.map((row) => String(row.id))) : undefined;
  } catch (error) {
    if (!isReadRefusal(error)) throw error;
    this.logger.debug(`[recycle-bin] the caller's read of '${object}' by '${field}' was refused, so the refusal of this restore names no parent`, {
      object, field, error: (error as Error)?.message ?? String(error),
    });
    return undefined;
  }
}

/**
 * What re-linking `ref` would write now: the value the field holds and the one
 * it gets, or `undefined` when the restore leaves it as it is (the object or
 * the row is gone, or the reference was changed since, {@link relinkedValue}).
 */
async function pendingRelink(
  this: RecycleBinRestoreHost,
  ref: RecycleBinClearedReference,
  driverOptions: unknown,
): Promise<{ previous: unknown; next: unknown } | undefined> {
  const schema = this._registry.getObject(ref.object);
  if (!schema) return undefined;
  const live = ((await this.getDriver(ref.object).find(
    ref.object,
    { object: ref.object, where: { id: ref.id }, fields: ['id', ref.field], limit: 1 },
    driverOptions,
  )) ?? []) as Array<Record<string, unknown>>;
  if (live.length === 0) return undefined;
  const previous = live[0][ref.field];
  const next = relinkedValue(fieldsOf(schema)[ref.field], previous, ref.value);
  return next === undefined ? undefined : { previous, next };
}

/** How many entries one page of {@link parentEntriesOf}'s snapshot walk reads. */
const PARENT_SCAN_PAGE_SIZE = 200;

/** How many entries that walk reads at most for a restore that goes through whatever it finds. */
const OPTIONAL_SCAN_MAX = 2_000;

/**
 * The OTHER entries that hold the given parents, as their master or as a row
 * of their cascade, keyed `object\u0000id`; a parent no entry holds is absent.
 * Reads the entries the caller can see.
 *
 * A parent is the master of an entry when it was deleted by id, and a detail
 * of one when it went with ITS master's cascade (`account ← contact ← task`:
 * the task deleted alone, then the account, whose entry holds the contact). The
 * first is one indexed read per parent object (`object_name` / `record_id`);
 * the second has no column to read, so the parents still unanswered are looked
 * for in ONE walk over the entries, a page at a time by key, each snapshot's
 * rows searched, stopping once every parent is answered.
 *
 * It runs where a row names a record that is gone: before a refusal, and, for an
 * optional reference (#47088) or a cleared one whose row is gone (#47716), on a
 * restore that goes through. A record removed
 * for good is in no entry, so that walk reads {@link OPTIONAL_SCAN_MAX} entries at
 * most: a large bin must not keep the entry from coming back. An object the bin
 * never takes is not looked for.
 *
 * `cutOff` says what a walk that did not finish does. A refusal needs the
 * answer, so that walk has no bound and the restore fails. An optional reference refuses nothing: it takes
 * the entries found, and the log says that the walk was cut off.
 */
async function parentEntriesOf(
  this: RecycleBinRestoreHost,
  parents: Array<{ object: string; id: string }>,
  entryId: string,
  context: ExecutionContext | undefined,
  cutOff: 'fail' | 'answer' = 'fail',
): Promise<Map<string, string>> {
  const keyOf = (object: string, id: string) => `${object}\u0000${id}`;
  const driver = this.getDriver(RECYCLE_BIN_OBJECT);
  const driverOptions = this.buildDriverOptions(RECYCLE_BIN_OBJECT, context);
  const held = new Map<string, string>();
  const idsByObject = new Map<string, string[]>();
  for (const p of parents) idsByObject.set(p.object, [...(idsByObject.get(p.object) ?? []), p.id]);
  for (const [object, ids] of idsByObject) {
    const asMaster: Array<Record<string, unknown>> = [];
    for (let i = 0; i < ids.length; i += PARENT_SCAN_PAGE_SIZE) {
      const chunk = ids.slice(i, i + PARENT_SCAN_PAGE_SIZE);
      asMaster.push(...((await driver.find(
        RECYCLE_BIN_OBJECT,
        { object: RECYCLE_BIN_OBJECT, where: { object_name: object, record_id: { $in: chunk } }, fields: ['id', 'record_id'], limit: chunk.length },
        driverOptions,
      )) ?? []));
    }
    for (const entry of asMaster) {
      if (entry.id == null || entry.record_id == null || String(entry.id) === entryId) continue;
      const key = keyOf(object, String(entry.record_id));
      if (!held.has(key)) held.set(key, String(entry.id));
    }
  }
  const wanted = new Set(parents.filter((p) => recycleBinTakesObject(p.object)).map((p) => keyOf(p.object, p.id)).filter((k) => !held.has(k)));
  if (wanted.size === 0) return held;
  const walk = keysetWalk<Record<string, unknown>>(
    async (q) => ((await driver.find(
      RECYCLE_BIN_OBJECT,
      { object: RECYCLE_BIN_OBJECT, ...(q.where !== undefined ? { where: q.where } : {}), orderBy: q.orderBy, limit: q.limit, fields: ['id', 'snapshot'] },
      driverOptions,
    )) ?? []) as Array<Record<string, unknown>>,
    { pageSize: PARENT_SCAN_PAGE_SIZE, ...(cutOff === 'answer' ? { max: OPTIONAL_SCAN_MAX } : {}) },
  );
  for await (const page of walk.pages()) {
    for (const entry of page) {
      if (entry.id == null || String(entry.id) === entryId) continue;
      for (const r of parseSnapshot(entry.snapshot)?.rows ?? []) {
        const key = keyOf(r.object, r.id);
        if (!wanted.has(key)) continue;
        held.set(key, String(entry.id));
        wanted.delete(key);
      }
      if (wanted.size === 0) return held;
    }
  }
  if (walk.truncated && cutOff === 'answer') {
    this.logger.warn('[recycle-bin] the walk over the recycle bin was cut off, so a field that came back empty may not be filled when its record is restored', {
      entryId, scanned: walk.scanned,
    });
    return held;
  }
  if (walk.truncated) {
    // A store that did not apply the seek stopped the walk before the end of
    // the bin: a defect in the store, so the restore fails rather than refuse
    // with a reason it did not establish.
    const err: any = new Error(
      `Recycle-bin entry '${entryId}' cannot be judged: the walk over the recycle bin for its missing parents ` +
        `stopped after ${walk.scanned} entries, because the store did not apply the walk's key predicate.`,
    );
    err.entryId = entryId;
    throw err;
  }
  return held;
}

/**
 * [#48054] Do the roll-ups over `object` go into the restore's transaction? Only
 * when the rows, the bin and every parent up the roll-up graph ride it: the
 * engine refuses a write on another driver inside one (`enforceTransactionOrigin`),
 * and that total would be stale for good. A driver without transactions has none.
 */
function totalsRideUnit(this: RecycleBinRestoreHost, object: string, writeContext: ExecutionContext | undefined): boolean {
  const reached = new Set([RECYCLE_BIN_OBJECT, object]);
  for (const from of reached) {
    if (from !== RECYCLE_BIN_OBJECT) for (const { parentObject } of this.hookHost.getSummaryDescriptors(from)) reached.add(parentObject);
  }
  return [...reached].every((name) => this.buildDriverOptions(name, writeContext)?.transaction != null);
}

/** One write the unit made, and how to undo it when no transaction covers it. */
interface Done {
  readonly covered: boolean;
  undo(): Promise<void>;
}

/**
 * Write the entry back in one unit of work: the `beforeRestore` hooks; the
 * rows, master first; the re-links; the references other entries take over,
 * emptied here or held there; the `afterRestore` hooks; the entry's removal; the
 * parents' totals, where they ride the unit ({@link totalsRideUnit}). Answers how
 * many references were re-linked.
 */
async function writeBack(
  this: RecycleBinRestoreHost,
  entryId: string,
  rows: RecycleBinSnapshotRow[],
  clearedReferences: RecycleBinClearedReference[],
  /** The references other entries take over, by entry: to re-link later, and into the rows they hold. */
  { handedOver, heldInBin }: Pick<GoneReferences, 'handedOver'> & { heldInBin: GoneReferences['handedOver'] },
  context: ExecutionContext | undefined,
  hooks: RestoreHooks | undefined,
  /** Recompute the roll-ups over the objects of the entry `inUnit` admits. */
  recompute: (inUnit: (object: string) => boolean) => Promise<void>,
): Promise<number> {
  const binDriver = this.getDriver(RECYCLE_BIN_OBJECT);
  const objects = new Set<string>([...rows.map((r) => r.object), ...clearedReferences.map((r) => r.object)]);
  const oneStore = [...objects].every((o) => !this._registry.getObject(o) || this.getDriver(o) === binDriver);
  const run = async (writeContext: ExecutionContext | undefined): Promise<number> => {
    const done: Done[] = [];
    try {
      await hooks?.before(writeContext);
      const stored: unknown[] = [];
      for (const row of rows) {
        const driver = this.getDriver(row.object);
        const driverOptions = this.buildDriverOptions(row.object, writeContext);
        try {
          stored.push(await driver.create(row.object, { ...row.values, id: row.id }, driverOptions));
        } catch (error) {
          if (isUniqueViolationError(error)) {
            // The refusal's question, not a routing one: `uniqueViolationField`
            // sets an organization-scoped unique field's implied
            // `organization_id` key part aside, so it names the field.
            const field = uniqueViolationField(error);
            throw uniqueValueTakenRefusal(entryId, row, field, fieldLabelOf.call(this, row.object, field, context), error);
          }
          throw error;
        }
        done.push({
          covered: driverOptions?.transaction != null,
          undo: async () => { await driver.delete(row.object, row.id, driverOptions); },
        });
      }
      let relinked = 0;
      for (const ref of clearedReferences) {
        const schema = this._registry.getObject(ref.object);
        if (!schema) continue;
        const field = fieldsOf(schema)[ref.field];
        const driver = this.getDriver(ref.object);
        const driverOptions = this.buildDriverOptions(ref.object, writeContext);
        const pending = await pendingRelink.call(this, ref, driverOptions);
        if (!pending) continue;
        const { previous, next } = pending;
        // The re-link is the engine's referential write, the inverse of the
        // delete walk's `set_null` clear, so it rides the same module-private
        // channel (`REFERENTIAL_CLEAR_OPTION`): `update()` leaves exactly this
        // key on this row, at the value written here, to the engine, so a
        // `readonly` or `readonlyWhen`-locked lookup is re-linked rather than
        // stripped as a caller forgery under the caller's context. ⛔ Not
        // `isSystem`, and ⛔ not the `__referentialFieldClear` context marker.
        // The holder's hooks are told by the declared
        // `HookContext.referentialFieldRestore`, which `update()` reads off it.
        // The undo below is the same kind of write and carries the same channel.
        const relink: ReferentialClearOption = { kind: 'relink', object: ref.object, id: ref.id, field: ref.field };
        await this.update(ref.object, { id: ref.id, [ref.field]: next }, { context: writeContext, [REFERENTIAL_CLEAR_OPTION]: relink });
        // Through `engine.update`, so the re-link publishes `data.record.updated`
        // when it lands, and its undo publishes one more: a restore that fails
        // after a re-link outside a transaction leaves two update events for a
        // row that ends as it began.
        done.push({
          covered: driverOptions?.transaction != null,
          undo: async () => { await this.update(ref.object, { id: ref.id, [ref.field]: previous ?? null }, { context: writeContext, [REFERENTIAL_CLEAR_OPTION]: relink }); },
        });
        // `relinked` counts a re-link that LANDED, read back from the store:
        // a write a strip or a hook took the key out of answers success too,
        // and counting it reported a link the row does not hold.
        const after = ((await driver.find(
          ref.object,
          { object: ref.object, where: { id: ref.id }, fields: ['id', ref.field], limit: 1 },
          driverOptions,
        )) ?? []) as Array<Record<string, unknown>>;
        if (after.length > 0 && relinkedValue(field, after[0][ref.field], ref.value) === undefined) relinked += 1;
      }
      for (const holder of new Set([...handedOver.keys(), ...heldInBin.keys()])) {
        const binOptions = this.buildDriverOptions(RECYCLE_BIN_OBJECT, writeContext);
        const [held] = ((await binDriver.find(
          RECYCLE_BIN_OBJECT,
          { object: RECYCLE_BIN_OBJECT, where: { id: holder }, fields: ['id', 'snapshot'], limit: 1 },
          binOptions,
        )) ?? []) as Array<Record<string, unknown>>;
        const snapshot = parseSnapshot(held?.snapshot);
        // Restored or purged since it was read: nothing is left to fill the field again.
        if (!snapshot) continue;
        const references = handedOver.get(holder) ?? [];
        const filled = rowsWithReferences(snapshot.rows, heldInBin.get(holder) ?? [], (ref, current) => {
          const field = fieldsOf(this._registry.getObject(ref.object))[ref.field];
          return field === undefined ? undefined : relinkedValue(field, current, ref.value);
        });
        if (references.length === 0 && filled === undefined) continue;
        await binDriver.update(RECYCLE_BIN_OBJECT, holder, {
          snapshot: { ...snapshot, rows: filled ?? snapshot.rows, clearedReferences: [...snapshot.clearedReferences, ...references] },
        }, binOptions);
        done.push({
          covered: binOptions?.transaction != null,
          undo: async () => { await binDriver.update(RECYCLE_BIN_OBJECT, holder, { snapshot }, binOptions); },
        });
      }
      await hooks?.after(writeContext, stored);
      // The entry goes last: a restore that did not land keeps its entry, one
      // that an `afterRestore` hook refused included.
      await binDriver.delete(RECYCLE_BIN_OBJECT, entryId, this.buildDriverOptions(RECYCLE_BIN_OBJECT, writeContext));
      await recompute((object) => totalsRideUnit.call(this, object, writeContext));
      return relinked;
    } catch (error) {
      for (const step of done.reverse()) {
        if (step.covered) continue;
        try {
          await step.undo();
        } catch (undoError) {
          const redacted = redactBoundStatement(undoError);
          this.logger.error(
            '[recycle-bin] a restore failed and undoing one of its writes failed too; a restored row or a re-linked reference stays',
            redacted instanceof Error ? redacted : undefined,
            { entry: entryId },
          );
        }
      }
      throw error;
    }
  };
  if (!oneStore) {
    this.logger.warn('[recycle-bin] this restore spans more than one datasource, so it runs without a transaction; a failed write is undone write by write', {
      entry: entryId, objects: [...objects],
    });
    return run(context);
  }
  return this.transaction(async (trxCtx: ExecutionContext) => run(trxCtx), context);
}

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The affordance-to-grant map (objectui#12082): ONE table naming, for every
 * console affordance that offers a write, the grant the caller must hold for
 * it — and ONE resolver every such affordance reads.
 *
 * ## The family this closes
 *
 * Each console surface used to decide on its own which grant its affordance
 * reads, and each surface that decided wrongly was found and fixed alone
 * (objectui#4296, #10107, #11000, #12047). objectui#12082 is the member that
 * hurt most: a create form gated its fields on the EDIT grant, so a
 * create-only role could not fill the form it was allowed to submit. The same
 * pass found the record header not reading the update grant at all, and a
 * lookup offering "Create new" with no grant read either (objectui#12081). The
 * cause is one shape — an affordance spelling its own permission logic — so
 * the fix is one table every affordance reads, not another one-off repair.
 *
 * ## What a row says
 *
 * `crud` — the resolved CRUD-affordance bit the affordance also needs: the
 * object's managed-object policy (ADR-0103, the spec's
 * `resolveCrudAffordances`) intersected with the server's effective API
 * operation set (`/me/permissions` `apiOperations`, objectstack#3391), both
 * through {@link resolveEffectiveCrudAffordances}. `null` for an affordance
 * whose write does not go through the object's generic data door (an
 * attachment upload goes through the storage route; the import template has
 * its own endpoint), so that door's operation set says nothing about it.
 *
 * `grant` — the caller's object grant it exercises, asked as `can(object,
 * grant)` (`MePermissionsProvider` maps `create` → `allowCreate`, `update` →
 * `allowEdit`, `delete` → `allowDelete`).
 *
 * `field` — for an affordance that offers FIELDS to write, the field-level
 * question asked of each one: `create` for an insert, `write` for an update.
 * They differ only for a field the permission set does not mention, which the
 * server's field step lets through so that object admission decides: on an
 * insert that is `allowCreate`, on an update `allowEdit`. A field the set marks
 * `editable: false` is refused on both, and the resolver answers that the same
 * way for both questions. So a create form follows what the server enforces on
 * insert, and adds no rule the server does not have.
 *
 * The `write` question is the server's whole update rule for the field, so it
 * also carries the one field whose update needs an OBJECT grant beyond
 * `allowEdit`: the record's owner, the field the spec's `SystemFieldName`
 * constant names `OWNER_ID`. The server refuses an update that writes it without
 * the transfer grant (`allowTransfer`, or `modifyAllRecords`), so the resolver
 * answers `write` for it with that grant too (objectui#12103). Every row that
 * asks `write` therefore offers the owner field only to a caller who may
 * transfer the record — the in-place edit, the list's in-cell edit and an edit
 * form alike, with no row of its own to forget.
 *
 * ## The verdict
 *
 * An affordance shows when the managed-object policy, the effective API
 * operation set AND the caller's grant all allow it ({@link resolveAffordance}).
 * Its `userActions` predicates (the #2614 object form) are surfaced only then:
 * a predicate narrows, and never re-opens what policy, operation set or grant
 * closed.
 *
 * ## Fail-open, as before
 *
 * With no permission provider mounted, `usePermissions()` answers `can` with
 * `true` and `isLoaded` with `false`, so every grant here reads open and the
 * field question is not asked at all — a standalone embed, a designer preview
 * and a public surface behave as they did before permissions existed, and the
 * server still enforces (the `fieldWriteGate.ts` contract in
 * `@object-ui/plugin-form`). The policy half is not a per-principal answer and
 * does not fail open with it, exactly as `resolveEffectiveCrudAffordances`
 * never did.
 *
 * ## Adding an affordance
 *
 * Add its row here and read it through {@link resolveAffordance} (or
 * {@link resolveFieldAffordance} for fields). The enumeration pin in
 * `@object-ui/plugin-form` (`affordanceGrantMap-12082.test.tsx`) runs every row
 * against four grant shapes and holds the row set to its own expectation table,
 * and its census refuses a console source file that reads a CRUD grant without
 * this map.
 *
 * An affordance that reads NO grant is invisible to a census of grant reads —
 * the calendar's quick-create and drag-to-reschedule and the kanban card move
 * were such affordances until they gained their rows. So the same pin also
 * counts the WRITES: every call site that invokes a create, update or delete on
 * a data source has an entry there naming the row it sits behind and the file
 * that reads it, or the reason it has none. A write site added without an entry
 * turns that pin red.
 */

import {
  hasPlatformObjectPrefix,
  objectPermissionGrants,
  platformProvisionsStorage,
  SystemFieldName,
} from '@objectstack/spec/browser-safe';
import type { EffectiveObjectPermission } from '@objectstack/spec/security';
import {
  resolveEffectiveCrudAffordances,
  type CrudAffordances,
  type RowCrudPredicates,
  type SchemaLike,
} from './managedBy.js';

/** The caller's object grant an affordance exercises. */
export type AffordanceGrant = 'create' | 'update' | 'delete';

/**
 * The field-level question a field affordance asks: `create` follows the
 * server's insert rule, `write` its update rule.
 */
export type FieldAffordanceGrant = 'create' | 'write';

/** One row of {@link AFFORDANCE_GRANTS}. */
export interface AffordanceGrantRow {
  /** The resolved CRUD-affordance bit it also needs, or `null` for none. */
  readonly crud: 'create' | 'import' | 'edit' | 'delete' | null;
  /** The caller's object grant it exercises. */
  readonly grant: AffordanceGrant;
  /** For an affordance that offers fields to write: the field-level question. */
  readonly field?: FieldAffordanceGrant;
}

/**
 * Every console affordance that offers a write → the grant it reads. Each
 * row's comment names the affordance and the object the grant is asked of;
 * where no object is named, it is the object the surface shows.
 */
export const AFFORDANCE_GRANTS = {
  /** A create form's fields (every `ObjectForm` layout) and its form-wide lock. */
  createFormFields: { crud: 'create', grant: 'create', field: 'create' },
  /** An edit form's fields (every `ObjectForm` layout) and its form-wide lock. */
  editFormFields: { crud: 'edit', grant: 'update', field: 'write' },
  /**
   * The record page's Edit — the header CTA and the record body's in-place
   * editing (the details body and the highlights strip), each of whose fields
   * asks the update question (objectui#12103) — and the record overlay's
   * inline edit, the same body in the overlay the calendar, kanban and gantt
   * open (`RecordDetailPanel` in `@object-ui/plugin-detail`).
   */
  recordEdit: { crud: 'edit', grant: 'update', field: 'write' },
  /** The record page's Delete. */
  recordDelete: { crud: 'delete', grant: 'delete' },
  /**
   * The record page's Duplicate (objectstack#43804): it opens the object's
   * create form filled from the record, and the form's own Create writes.
   */
  recordDuplicate: { crud: 'create', grant: 'create' },
  /**
   * An object list's New: the console list page's toolbar button and phone
   * "+", and the `object-view` node's toolbar button (`@object-ui/plugin-view`).
   */
  listNew: { crud: 'create', grant: 'create' },
  /** An object list's Import, and the import wizard's writable target fields. */
  listImport: { crud: 'import', grant: 'create', field: 'create' },
  /** The import wizard's template download — its endpoint answers 403 without the create grant. */
  importTemplate: { crud: null, grant: 'create' },
  /**
   * A list's inline (in-cell) editing, each of whose cells asks the update
   * question (objectui#12103) — and a timesheet's retyped one-record cell,
   * which updates that record's value field (#34382).
   */
  listInlineEdit: { crud: 'edit', grant: 'update', field: 'write' },
  /** A list's bulk Delete. */
  listBulkDelete: { crud: 'delete', grant: 'delete' },
  /**
   * A grid row's Edit — and the writes that update the same rows in place: a
   * grid's bulk field update (a `bulkActionDefs` `update` operation, with its
   * undo and retry), and a gantt task's in-chart edits (a bar's drag, resize
   * and progress, its title edited in place, and its dependency links).
   */
  rowEdit: { crud: 'edit', grant: 'update' },
  /** A grid row's Delete — and a gantt row's Delete, and a timesheet's cleared one-record cell (#34382). */
  rowDelete: { crud: 'delete', grant: 'delete' },
  /** A grid's inline add-record row — and a timesheet's empty cell typed into, and its Add row (#34382). */
  gridAddRow: { crud: 'create', grant: 'create' },
  /**
   * A related list's "+ New", asked of the CHILD object — and a line-items
   * panel's or a master-detail form's add-a-line (its Add, entry row and
   * Duplicate), which creates a child under the same parent.
   */
  relatedNew: { crud: 'create', grant: 'create' },
  /** A related list row's Edit, asked of the child object. */
  relatedRowEdit: { crud: 'edit', grant: 'update' },
  /**
   * A related list row's Delete, asked of the child object — and a line-items
   * panel's or a master-detail EDIT form's remove-a-line, which deletes that
   * child on Save.
   */
  relatedRowDelete: { crud: 'delete', grant: 'delete' },
  /**
   * Setup's Clone of a declared item (objectui#12982): a declared sharing
   * rule's Clone creates an organization rule, asked of the object the
   * environment authors such items as (`sys_sharing_rule`).
   */
  declarationClone: { crud: 'create', grant: 'create' },
  /** A lookup picker's "Create new", asked of the TARGET object. */
  lookupCreateNew: { crud: 'create', grant: 'create' },
  /** The record Attachments panel's Upload, asked of `sys_attachment` (storage route, not the data door). */
  attachmentUpload: { crud: null, grant: 'create' },
  /**
   * The record Attachments panel's per-row delete of ANOTHER user's upload,
   * asked of `sys_attachment`: that delete goes through the data door, which
   * needs the grant. The caller's own upload is removed through the storage
   * service's removal door (`DELETE /api/v1/attachments/:id`), which needs
   * none, so the panel asks this row only for rows the caller did not upload.
   */
  attachmentDelete: { crud: null, grant: 'delete' },
  /**
   * The same panel's per-row Rename on ANOTHER user's upload, asked of
   * `sys_attachment` (objectstack#35724). The rename door
   * (`PATCH /api/v1/attachments/:id`, the storage service, not the data door)
   * writes such a rename through the engine as the caller, which needs the edit
   * grant; the uploader's own rename needs none, so the panel asks this row
   * only for rows the caller did not upload.
   */
  attachmentRename: { crud: null, grant: 'update' },
  /**
   * The record feed's comment composer and its reply composer, asked of
   * `sys_comment`: each creates a comment row.
   */
  feedComment: { crud: 'create', grant: 'create' },
  /**
   * The record feed's reaction control, adding the caller's reaction (its Add
   * button, or an emoji the caller has not reacted with), asked of
   * `sys_comment_reaction`: it creates the caller's own reaction row.
   */
  feedReactionAdd: { crud: 'create', grant: 'create' },
  /**
   * The same control taking the caller's reaction back, asked of
   * `sys_comment_reaction`: it removes the caller's own reaction row through
   * the unreact door (`DELETE /api/v1/comments/reactions/:id`), not the data
   * door, so no CRUD bit is read. That door admits exactly the caller's own
   * row and needs no `delete` grant, which no every-member set may carry
   * (ADR-0090 D5), so the take-back asks the grant the reaction was added
   * under: whoever may react may take their own reaction back. Whose reaction
   * it is decides which chips offer it; the door's own rule decides the write.
   */
  feedReactionRemove: { crud: null, grant: 'create' },
  /**
   * The same control on a deployment with no `sys_comment_reaction` (the
   * reactions column store), asked of `sys_comment`: a click updates the
   * comment's `reactions` column.
   */
  feedReactionColumn: { crud: 'edit', grant: 'update' },
  /**
   * The record feed's Edit on a comment or reply the caller wrote, asked of
   * `sys_comment`: it updates that comment row (objectui#12268). Whose comment
   * it is decides only which rows offer it; the server's own rule decides the
   * write.
   */
  feedCommentEdit: { crud: 'edit', grant: 'update' },
  /** The same rows' Delete, asked of `sys_comment`: it deletes that comment row. */
  feedCommentDelete: { crud: 'delete', grant: 'delete' },
  /**
   * The same Delete for a caller who holds no `delete` grant on `sys_comment`,
   * asked of `sys_comment`: it removes the caller's own comment through the
   * own-comment delete door (`DELETE /api/v1/comments/:id`), not the data
   * door, so no CRUD bit is read. That door admits exactly the caller's own
   * comment, and only one nobody replied under, and needs no `delete` grant,
   * which no every-member set may carry (ADR-0090 D5), so it asks the grant
   * the comment was posted under: whoever may comment may take their own
   * comment back, as `feedReactionRemove` asks for a reaction.
   */
  feedCommentDeleteOwn: { crud: null, grant: 'create' },
  /**
   * The record page's Delete for a caller who holds no `delete` grant on an
   * object with an owner's delete door ({@link OWN_ROW_DELETE_DOORS}): it
   * removes the caller's own row through that door
   * (`DELETE /api/v1/work/tasks/:id`, `DELETE /api/v1/work/notes/:id`), not
   * the data door, so no CRUD bit is read. That door admits exactly the row
   * whose owner is the caller and needs no `delete` grant, which no
   * every-member set may carry (ADR-0090 D5), so it asks the grant the row was
   * written under: whoever may create a task or note may take their own back,
   * as `feedCommentDeleteOwn` asks for a comment. Whose row it is decides
   * which rows offer it ({@link ownsOwnRowDoorRow}); the door's own rule
   * decides the write.
   */
  recordDeleteOwn: { crud: null, grant: 'create' },
  /** The same Delete on a grid row (its menu, its context menu, a one-row selection), asked as `recordDeleteOwn`. */
  rowDeleteOwn: { crud: null, grant: 'create' },
  /** The same Delete on a list's selection (one door call per row), asked as `recordDeleteOwn`. */
  listBulkDeleteOwn: { crud: null, grant: 'create' },
  /** A calendar's quick-create: an empty-day click, or a time-range drag in the week / day grid. */
  calendarQuickCreate: { crud: 'create', grant: 'create' },
  /** A calendar's drag-to-reschedule: moving or resizing an event writes its date fields. */
  calendarReschedule: { crud: 'edit', grant: 'update' },
  /** A kanban's card move: a cross-column drop writes the record's `groupBy` field. */
  kanbanCardMove: { crud: 'edit', grant: 'update' },
  /**
   * The workbench home's "Add a task" under My tasks (objectstack#39873):
   * creates a `sys_task` through the data door, asked of `sys_task`.
   */
  workbenchTaskQuickAdd: { crud: 'create', grant: 'create' },
} as const satisfies Record<string, AffordanceGrantRow>;

/** A console affordance with a row in {@link AFFORDANCE_GRANTS}. */
export type ConsoleAffordance = keyof typeof AFFORDANCE_GRANTS;

/** The affordances that offer fields to write. */
export type FieldAffordance = {
  [K in ConsoleAffordance]: (typeof AFFORDANCE_GRANTS)[K] extends { field: FieldAffordanceGrant } ? K : never;
}[ConsoleAffordance];

/**
 * The principal surface {@link resolveAffordance} reads — structurally the
 * subset of `usePermissions()` that answers it, declared here so this module
 * stays React-free and binds to no provider.
 */
export interface AffordanceGrantPrincipal {
  /** `usePermissions().can` — `true` for every grant with no provider mounted. */
  can(object: string, grant: AffordanceGrant): boolean;
  /** The server's effective API operation set for an object; `undefined` leaves the policy as it is. */
  getObjectApiOperations?(object: string): readonly string[] | undefined;
  /** The served effective object permissions (`/me/permissions` `objects`); `undefined` with no provider. */
  readonly effectiveObjects?: Readonly<Record<string, unknown>>;
}

/** The principal surface {@link resolveFieldAffordance} reads. */
export interface FieldAffordancePrincipal {
  /** `false` with no provider mounted: no field question is asked. */
  isLoaded: boolean;
  checkField(object: string, field: string, action: FieldAffordanceGrant): boolean;
}

/** What an affordance is resolved against. */
export interface AffordanceSource {
  /** The schema of the object the grant is asked of; `null` reads as the default bucket. */
  objectSchema?: SchemaLike | null;
  /** That object's name. Absent: no grant and no operation set can be asked, so both read open. */
  objectName?: string | null;
  /** The caller's permissions; absent reads open, as no provider does. */
  perms?: AffordanceGrantPrincipal | null;
}

/** One affordance's verdict. */
export interface AffordanceVerdict {
  /** Policy ∧ effective API operation set ∧ the caller's grant. */
  readonly allowed: boolean;
  /** The row's `userActions` predicate envelope — only when {@link allowed}. */
  readonly predicates?: RowCrudPredicates;
}

const PREDICATES: Record<NonNullable<AffordanceGrantRow['crud']>, keyof CrudAffordances> = {
  create: 'createPredicates',
  import: 'importPredicates',
  edit: 'editPredicates',
  delete: 'deletePredicates',
};

/**
 * Resolve one affordance: its row's CRUD-affordance bit (managed-object policy
 * ∧ the effective API operation set) AND the caller's grant.
 */
export function resolveAffordance(
  affordance: ConsoleAffordance,
  { objectSchema, objectName, perms }: AffordanceSource = {},
): AffordanceVerdict {
  const row: AffordanceGrantRow = AFFORDANCE_GRANTS[affordance];
  let predicates: RowCrudPredicates | undefined;
  if (row.crud !== null) {
    const ops = objectName ? perms?.getObjectApiOperations?.(objectName) : undefined;
    const crud = resolveEffectiveCrudAffordances(objectSchema, ops);
    if (!crud[row.crud]) return { allowed: false };
    predicates = crud[PREDICATES[row.crud]] as RowCrudPredicates | undefined;
  }
  if (!resolveAffordanceGrant(affordance, { objectName, perms })) return { allowed: false };
  return predicates ? { allowed: true, predicates } : { allowed: true };
}

/**
 * The grant half of {@link resolveAffordance} alone, for a surface that tells a
 * missing grant from an object that allows no such write (objectstack#35684).
 */
export function resolveAffordanceGrant(
  affordance: ConsoleAffordance,
  { objectName, perms }: AffordanceSource = {},
): boolean {
  return !(objectName && perms && !perms.can(objectName, AFFORDANCE_GRANTS[affordance].grant));
}

/**
 * The objects whose rows their owner removes through an owner's delete door,
 * and the column that names the owner — the platform's tasks and notes
 * (objectstack#40996; the doors are `@objectstack/plugin-auth`'s
 * `task-note-routes.ts`). A caller with the object's `delete` grant deletes
 * through the data door as before; a caller without it is offered Delete on
 * the rows they own, through the door ({@link resolveOwnRowDelete}).
 */
export const OWN_ROW_DELETE_DOORS: Readonly<Record<string, { readonly ownerField: string }>> = Object.freeze({
  sys_task: Object.freeze({ ownerField: 'owner_id' }),
  sys_note: Object.freeze({ ownerField: 'owner_id' }),
});

/** The rows that offer a Delete through an owner's delete door. */
export type OwnRowDeleteAffordance = 'recordDeleteOwn' | 'rowDeleteOwn' | 'listBulkDeleteOwn';

/** The generic Delete each own-row Delete stands in for. */
const GENERIC_DELETE: Record<OwnRowDeleteAffordance, ConsoleAffordance> = {
  recordDeleteOwn: 'recordDelete',
  rowDeleteOwn: 'rowDelete',
  listBulkDeleteOwn: 'listBulkDelete',
};

/**
 * Whether a surface offers its Delete through the owner's delete door instead
 * of the data door: the object has a door, the caller holds no `delete` grant
 * on it (with the grant, the generic Delete is offered as before and this
 * answers `false`), the caller holds the row's own grant (`create`), and the
 * caller is known (`userId`), since only their own rows offer it. With no
 * permission provider every grant reads open, so this answers `false` and the
 * generic Delete stands.
 */
export function resolveOwnRowDelete(
  affordance: OwnRowDeleteAffordance,
  { objectName, perms, userId }: AffordanceSource & { userId?: string | null },
): boolean {
  if (!objectName || !perms || !userId || !OWN_ROW_DELETE_DOORS[objectName]) return false;
  if (resolveAffordanceGrant(GENERIC_DELETE[affordance], { objectName, perms })) return false;
  return resolveAffordanceGrant(affordance, { objectName, perms });
}

/**
 * Whether `row` of `objectName` is the caller's own, by its door's owner
 * column: stored as the user id, or expanded to the user (`{ id }`). `false`
 * for an object with no door, a row with no owner, or no caller.
 */
export function ownsOwnRowDoorRow(
  objectName: string | null | undefined,
  row: Record<string, unknown> | null | undefined,
  userId: string | null | undefined,
): boolean {
  const door = objectName ? OWN_ROW_DELETE_DOORS[objectName] : undefined;
  return !!door && ownerIs(row, door.ownerField, userId);
}

/** Whether `row`'s owner column names `userId`: the stored id, or the expanded user (`{ id }`). */
function ownerIs(
  row: Record<string, unknown> | null | undefined,
  ownerField: string,
  userId: string | null | undefined,
): boolean {
  if (!row || !userId) return false;
  const value = row[ownerField];
  const owner = value !== null && typeof value === 'object'
    ? (value as { id?: unknown; _id?: unknown }).id ?? (value as { _id?: unknown })._id
    : value;
  return (typeof owner === 'string' || typeof owner === 'number') && String(owner) === userId;
}

/** The Delete of a caller who may delete only the records they own. */
export interface OwnRowDelete {
  /**
   * The write it runs. `door`: the object's owner's delete door
   * ({@link OWN_ROW_DELETE_DOORS}), whose own rule decides it, so the record's
   * explain verdict, which answers the data door, is not asked. `data`: the
   * data door, as any Delete, on the `allowDeleteOwn` grant (ADR-0148 D2); the
   * record's explain verdict answers for this caller and is still asked.
   */
  readonly through: 'door' | 'data';
  /** The surface's Delete, on the rows {@link owns} admits: always allowed, with the object's own row predicates. */
  readonly verdict: AffordanceVerdict;
  /** Whether the caller owns `row`: only such a row offers the Delete. */
  owns(row: Record<string, unknown> | null | undefined): boolean;
}

/**
 * The Delete `affordance`'s surface offers a caller on the rows they own, or
 * `null` where it offers none: the caller holds the object's `delete` grant
 * (the generic Delete stands, on every row), or has no say in their own rows
 * either. Two things give that say:
 *
 *  - the object's owner's delete door ({@link resolveOwnRowDelete});
 *  - the `allowDeleteOwn` grant (ADR-0148 D2), read as the server reads it
 *    (`own-delete-admission.ts` in `@objectstack/plugin-security`): stated on
 *    the object's own entry, never on `'*'`; not on a platform object, which
 *    the recycle bin does not take; not on a detail its master controls, which
 *    is owned with its master; and only where records carry an `owner_id`. The
 *    object's policy and API operations still close it, as they close the
 *    generic Delete. What this cannot see (a store that cannot delete by a
 *    condition) the record's explain verdict answers.
 *
 * `relatedRowDelete` has no door of its own: a related list deletes through
 * the data door.
 */
export function ownRowDeleteOf(
  affordance: OwnRowDeleteAffordance | 'relatedRowDelete',
  source: AffordanceSource & { userId?: string | null },
): OwnRowDelete | null {
  const { objectSchema, objectName, perms, userId } = source;
  if (affordance !== 'relatedRowDelete' && resolveOwnRowDelete(affordance, source)) {
    return { through: 'door', verdict: { allowed: true }, owns: (row) => ownsOwnRowDoorRow(objectName, row, userId) };
  }
  if (!deletesOwnRowsOnly(source) || !recordsHaveAnOwner(objectSchema)) return null;
  const generic = affordance === 'relatedRowDelete' ? affordance : GENERIC_DELETE[affordance];
  const verdict = resolveAffordance(generic, {
    objectSchema,
    objectName,
    // The grant half is the key, asked above; the policy and the operations are the generic Delete's.
    perms: { can: () => true, getObjectApiOperations: (object) => perms?.getObjectApiOperations?.(object) },
  });
  return verdict.allowed
    ? { through: 'data', verdict, owns: (row) => ownerIs(row, SystemFieldName.OWNER_ID, userId) }
    : null;
}

/**
 * Whether the caller's whole say in deleting `objectName`'s records is
 * `allowDeleteOwn`: no `delete` grant, and the key stated on the object. The
 * object's definition is not read, so a surface whose definition is still
 * loading can already hold a Delete it was handed to the caller's own rows.
 */
export function deletesOwnRowsOnly(
  { objectName, perms, userId }: Pick<AffordanceSource, 'objectName' | 'perms'> & { userId?: string | null },
): boolean {
  if (!objectName || !perms || !userId || hasPlatformObjectPrefix(objectName)) return false;
  if (perms.can(objectName, 'delete')) return false;
  const entry = perms.effectiveObjects?.[objectName.toLowerCase()] ?? perms.effectiveObjects?.[objectName];
  return objectPermissionGrants(entry as EffectiveObjectPermission | undefined, 'allowDeleteOwn');
}

/**
 * The field a list has to fetch to tell the caller's own rows
 * ({@link deletesOwnRowsOnly}), whether or not a column shows it. `undefined`
 * where the caller's Delete does not turn on it, and where the platform does
 * not know the column is stored: an external table holds an owner only when
 * its `columnMap` names one, and a query for a column it lacks fails the list.
 */
export function ownRowDeleteField(
  source: Pick<AffordanceSource, 'objectSchema' | 'objectName' | 'perms'> & { userId?: string | null },
): string | undefined {
  const { objectSchema } = source;
  if (!deletesOwnRowsOnly(source) || !recordsHaveAnOwner(objectSchema)) return undefined;
  if (platformProvisionsStorage(objectSchema)) return SystemFieldName.OWNER_ID;
  const columnMap = (objectSchema as { external?: { columnMap?: unknown } }).external?.columnMap;
  return columnMap !== null && typeof columnMap === 'object' && Object.values(columnMap).includes(SystemFieldName.OWNER_ID)
    ? SystemFieldName.OWNER_ID
    : undefined;
}

/** Whether the object's records carry an owner of their own: not a detail its master controls, and with an `owner_id` field. */
function recordsHaveAnOwner(objectSchema: SchemaLike | null | undefined): boolean {
  if (!objectSchema) return false;
  const { fields, sharingModel, security } = objectSchema as {
    fields?: unknown;
    sharingModel?: unknown;
    security?: { sharingModel?: unknown };
  };
  if ((sharingModel ?? security?.sharingModel) === 'controlled_by_parent') return false;
  if (Array.isArray(fields)) return fields.some((field) => field?.name === SystemFieldName.OWNER_ID);
  return fields !== null && typeof fields === 'object' && Object.prototype.hasOwnProperty.call(fields, SystemFieldName.OWNER_ID);
}

/**
 * The field-level half of a field affordance: may the caller write `field`
 * through it? Asks the resolver the row's question (`create` or `write`); with
 * no provider mounted (`isLoaded` false) it asks nothing and answers `true`.
 */
export function resolveFieldAffordance(
  affordance: FieldAffordance,
  perms: FieldAffordancePrincipal | null | undefined,
  objectName: string,
  field: string,
): boolean {
  if (!perms?.isLoaded) return true;
  return perms.checkField(objectName, field, AFFORDANCE_GRANTS[affordance].field);
}

/**
 * The form row for a form's mode: a create form's fields ask the create
 * question, every other form that writes asks the edit question, and a `view`
 * form writes nothing (`undefined`).
 */
export function formFieldsAffordance(
  mode: string | undefined,
): 'createFormFields' | 'editFormFields' | undefined {
  if (mode === 'view') return undefined;
  return mode === 'create' ? 'createFormFields' : 'editFormFields';
}

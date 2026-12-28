// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Package-scoped slice merge for the permission matrix (ADR-0086 P0).
 *
 * A Permission Set / Profile is a single metadata record whose `objects` and
 * `fields` maps accumulate authorization rows contributed by many packages.
 * When the Access matrix is opened inside a package context it must:
 *
 *   1. show only the objects that package declares (scope), and
 *   2. on Save write back ONLY that slice — leaving every row contributed by
 *      other packages byte-for-byte intact.
 *
 * Overwriting the whole record (the pre-P0 behavior) silently drops the rows
 * other packages contributed. {@link mergePermissionSlice} rebuilds the record
 * from a freshly-read base, keeping every out-of-scope row, and overlaying the
 * in-scope rows plus every facet the editor can author
 * ({@link EDITOR_AUTHORED_KEYS}).
 */

import type { HierarchyScope } from '@objectstack/spec/contracts';
import { objectPermissionGrants, customizationBasePackageId } from '@objectstack/spec/browser-safe';
import type { ObjectAccessScope } from '@objectstack/spec/security';
import { readFieldRow } from './field-row-bits.js';

export interface ObjectPerm {
  allowCreate?: boolean;
  allowRead?: boolean;
  allowEdit?: boolean;
  allowDelete?: boolean;
  /**
   * Delete a record the person owns, by its id (objectstack#40588). A cell of
   * its own, drawn from {@link ownDeleteCellOf} and written by
   * {@link setOwnDelete} with {@link allowRestoreOwnDeleted}, its pair.
   */
  allowDeleteOwn?: boolean;
  /** Bulk export of the object's records — an opt-in grant no bulk button sets. */
  allowExport?: boolean;
  allowTransfer?: boolean;
  // `allowRestore` / `allowPurge` were REMOVED here (objectui#6595). Both claimed
  // to gate `restore` / `purge` ObjectQL operations that did not exist then — a
  // dispatched restore/purge was denied unconditionally by the evaluator's
  // fail-closed destructive-operation backstop — so the matrix authored two
  // checkboxes no runtime ever read. `@objectstack/spec` retired both keys
  // as `retiredKey()` tombstones (objectstack#12497; maintainer ruling
  // 2026-08-26 accepting objectstack#1883 recommendation B, ADR-0049
  // enforce-or-remove).
  //
  // NO RETURN PATH: the keys stay retired. The operations now exist with the
  // recycle bin (ADR-0148), and their grants are the NEW keys
  // `allowRestoreOwnDeleted` (restore the entries you deleted) and
  // `manageRecycleBin` (restore any entry, purge, empty) — ADR-0148 D5. Any
  // matrix support for the bin belongs to those two keys, never to these
  // spellings.
  //
  // A value written by an older editor is not modelled here and not authorable.
  // It is carried through save untouched, as any key this editor does not model
  // is (`PermissionSetDraft`'s index signature below states that rule for the
  // record; `updateObjectPerm`'s spread applies it per row). Stripping it is
  // NOT this editor's job: the spec tolerates only the retired `false` residue
  // (objectstack#12840) and refuses every other value with the tombstone's
  // prescription, and sources are rewritten by `os migrate meta` (conversion
  // `permission-allow-restore-purge-removed`).
  /**
   * Restore what the person deleted themselves (ADR-0148 D5). No column: it is
   * granted with {@link allowDeleteOwn} and withdrawn with it.
   */
  allowRestoreOwnDeleted?: boolean;
  viewAllRecords?: boolean;
  modifyAllRecords?: boolean;
  /**
   * objectstack#26187 — the record-scope (access DEPTH, ADR-0057 D1) columns
   * ADR-0084 declares for the matrix. Authored by the row's two pickers. The
   * BASE schema refuses `readScope` beside either super-user bit and
   * `writeScope` beside `modifyAllRecords` (#16870), so the matrix greys the
   * pickers on those bits and drops the scope when it grants one.
   */
  readScope?: ObjectAccessScope;
  writeScope?: ObjectAccessScope;
}

/** The boolean columns of a row — every {@link ObjectPerm} key but the two scopes. */
export type ObjectPermFlag = Exclude<keyof ObjectPerm, 'readScope' | 'writeScope'>;

/**
 * What the "delete their own" cell of an object row draws (objectstack#40588),
 * for the Studio matrix and Setup's table alike:
 *
 *  - `implied`: the row deletes every record it reaches (`allowDelete`, or
 *    `modifyAllRecords`), which covers the person's own. The cell is drawn
 *    ticked and takes no click; what is stored under it is kept.
 *  - `granted` / `none`: the key itself.
 *
 * The all-objects entry has no such cell: the spec refuses the key on `'*'`,
 * and one stored there grants nothing.
 */
export type OwnDeleteCell = 'implied' | 'granted' | 'none';

/** The bits {@link ownDeleteCellOf} reads and {@link setOwnDelete} writes. */
type OwnDeleteRow = Pick<ObjectPerm, 'allowDelete' | 'modifyAllRecords' | 'allowDeleteOwn' | 'allowRestoreOwnDeleted'>;

export function ownDeleteCellOf(row: OwnDeleteRow, fromWildcard = false): OwnDeleteCell {
  if (row.allowDelete === true || row.modifyAllRecords === true) return 'implied';
  return row.allowDeleteOwn === true && !fromWildcard ? 'granted' : 'none';
}

/**
 * Give or withdraw the delete of one's own records on `row` (a copy the caller
 * owns). The way back comes and goes with it: the maintainer's ruling pairs the
 * two (「认所有者，配套恢复」, ADR-0148 D2), and without the pair the person
 * could delete a record and not undo it. A row that still deletes every record
 * keeps its restore, which then belongs to that grant as well.
 */
export function setOwnDelete(row: OwnDeleteRow, on: boolean): void {
  row.allowDeleteOwn = on;
  if (on) row.allowRestoreOwnDeleted = true;
  else if (row.allowRestoreOwnDeleted && ownDeleteCellOf(row) !== 'implied') row.allowRestoreOwnDeleted = false;
}

/**
 * The `objects` key whose entry a permission set applies to an object it has
 * no entry of its own for (ADR-0066 D2, `resolveObjectPermission` in
 * `@objectstack/plugin-security`'s `permission-evaluator.ts`).
 */
export const OBJECT_WILDCARD_KEY = '*';

/** An object's `access.default` posture, as the object catalog serves it. */
export type ObjectAccessDefault = 'public' | 'private';

/**
 * objectstack#27010 — what one object row of the matrix draws: the entry the
 * runtime applies for this object, resolved exactly as `resolveObjectPermission`
 * resolves it.
 *
 * - The object's own entry, when the set has one (any entry, `{}` included:
 *   the resolver returns it and never merges two entries).
 * - Otherwise the `'*'` entry, for an object whose `access.default` is not
 *   `'private'` (the runtime reads exactly `access.default === 'private'`).
 *   For a private object, only a `'*'` entry carrying `viewAllRecords` or
 *   `modifyAllRecords` applies.
 * - Otherwise nothing.
 *
 * `inherited` marks the second case: the row has no entry of its own and draws
 * the `'*'` entry. The row draws that entry's bits as an entry of its own
 * would, so the boxes and the scope pickers read the same keys either way.
 *
 * The runtime half of this reading is pinned in plugin-security's
 * `object-grant-wildcard.test.ts`; change the two together.
 */
export interface ObjectRuleCell {
  /** Where the drawn entry comes from: the object's own, the `'*'` entry, or none applies. */
  source: 'entry' | 'wildcard' | 'none';
  /** `source === 'wildcard'`: no entry of its own, and the row draws the `'*'` entry. */
  inherited: boolean;
  perm: ObjectPerm;
}

export function objectRuleCell(
  objects: Readonly<Record<string, ObjectPerm>> | undefined,
  objectName: string,
  accessDefault: ObjectAccessDefault | undefined,
): ObjectRuleCell {
  const entry = objects?.[objectName];
  if (entry) return { source: 'entry', inherited: false, perm: entry };
  const wildcard = objects?.[OBJECT_WILDCARD_KEY];
  if (wildcard && (accessDefault !== 'private' || wildcard.viewAllRecords || wildcard.modifyAllRecords)) {
    return { source: 'wildcard', inherited: true, perm: wildcard };
  }
  return { source: 'none', inherited: false, perm: {} };
}

/**
 * The entry an edit of an object row starts from: what the row draws
 * ({@link objectRuleCell}), as a fresh copy. On a row without an entry of its
 * own, the first edit writes the drawn bits with the one change the admin made,
 * so every other bit is written as the admin saw it.
 */
export function objectRuleSeed(
  objects: Readonly<Record<string, ObjectPerm>> | undefined,
  objectName: string,
  accessDefault: ObjectAccessDefault | undefined,
): ObjectPerm {
  return { ...objectRuleCell(objects, objectName, accessDefault).perm };
}

/**
 * Does the row grant anything at all? The "Only granted" filter and the
 * granted-object count read the row as it is drawn ({@link objectRuleCell}).
 */
export function objectRowGrantsAny(perm: ObjectPerm): boolean {
  return Object.values(perm).some(Boolean);
}

/**
 * objectstack#26187 — `ObjectAccessScopeSchema`'s values, narrowest first, in
 * the spec's own order. Restated rather than imported for the reason
 * `useTenancyPosture` gives: the `@objectstack/spec/security` value entry adds
 * its schema modules to the console bundle for a six-value list. The type is
 * the spec's, so a value the spec does not declare does not compile, and
 * `PermissionMatrixEditor.recordScope-26187.test.tsx` compares this list with
 * the schema's `options`, so one the spec adds fails CI here.
 */
export const OBJECT_ACCESS_SCOPES: readonly ObjectAccessScope[] = [
  'own',
  'own_and_reports',
  'unit',
  'unit_and_below',
  'company',
  'org',
];

/**
 * The three scopes only a hierarchy resolver enforces (`HierarchyScope`):
 * `hierarchy-security`, an enterprise capability. The open runtime resolves
 * them to the owner alone (fails closed), so the pickers keep them selectable
 * and say so.
 */
export const HIERARCHY_SCOPES: ReadonlySet<HierarchyScope> = new Set<HierarchyScope>([
  'own_and_reports',
  'unit',
  'unit_and_below',
]);

export function isHierarchyScope(value: string | undefined): boolean {
  return value !== undefined && (HIERARCHY_SCOPES as ReadonlySet<string>).has(value);
}

export interface FieldPerm {
  readable?: boolean;
  editable?: boolean;
  /**
   * objectstack#25866 — a row condition on the EDIT vote, in the CEL of
   * `rowLevelSecurity[].using`. The entry votes as declared on a row the
   * condition matches and is absent on every other row. The spec refuses it
   * beside `readable: false`, so the matrix clears it when Read is switched
   * off and never authors that shape.
   */
  when?: string;
  /**
   * The authoring-time acknowledgement `os lint` reads on a set's entry for a
   * roll-up `summary` column (`FieldPermissionSchema` in `@objectstack/spec`):
   * why holders of the set are meant to read the roll-up although they cannot
   * read the child data it aggregates. The spec refuses it beside
   * `readable: false` (that entry declares no read to acknowledge), so the
   * matrix drops it in the same edit that switches Read off, and keeps it
   * whenever Read stays on.
   */
  rollupSourceUnreadableReason?: string;
}

/**
 * objectstack#26597 — what one field row of the matrix draws.
 *
 * A set's `fields` map constrains only the fields it names (ADR-0066 ⑧): the
 * write gate refuses a field only on an entry that is not `editable`, the read
 * mask hides one only on an entry that is not `readable`, and a field the set
 * does not name passes both, so the object grant alone decides
 * (`FieldMasker.detectForbiddenWrites` / `maskResults` in
 * `@objectstack/plugin-security`). A row WITHOUT an entry therefore draws the
 * object row's own Read and Edit, read through the spec's
 * `objectPermissionGrants` (the fold the evaluator answers from, the
 * super-user bits included), and is marked `inherited`.
 *
 * A row WITH an entry draws the entry's bits, read as the runtime's merge reads
 * them ({@link readFieldRow}: a schema-accepted entry takes the spec default for
 * a bit it omits, a schema-refused one counts only a bit spelled `true`). A bit the
 * entry grants and the object row does not is `capped`: the entry still votes
 * in the most-permissive merge across a holder's sets, but on its own it opens
 * nothing, because the object grant is judged first.
 *
 * The runtime half of this reading is pinned in plugin-security's
 * `field-rule-object-grant.test.ts`; change the two together.
 */
export interface FieldRuleCell {
  /** No entry: the row draws the object grant and writes nothing until changed. */
  inherited: boolean;
  readable: boolean;
  editable: boolean;
  /** The entry grants Read and the object row does not. */
  readCapped: boolean;
  /** The entry grants Edit and the object row does not. */
  editCapped: boolean;
}

export function fieldRuleCell(entry: FieldPerm | undefined, objectPerm: ObjectPerm | undefined): FieldRuleCell {
  // The spec fold takes an open record; an interface carries no implicit index
  // signature (and `check:designer-field-key-parity` reads `ObjectPerm` as an
  // interface), so the row is handed over as a shallow copy.
  const row = objectPerm ? { ...objectPerm } : undefined;
  const objectRead = objectPermissionGrants(row, 'allowRead');
  const objectEdit = objectPermissionGrants(row, 'allowEdit');
  if (!entry) {
    return { inherited: true, readable: objectRead, editable: objectEdit, readCapped: false, editCapped: false };
  }
  const { readable, editable } = readFieldRow(entry);
  return {
    inherited: false,
    readable,
    editable,
    readCapped: readable && !objectRead,
    editCapped: editable && !objectEdit,
  };
}

/**
 * The entry a click on a field row starts from: exactly the bits the row
 * draws, so a click changes only the box it lands on and every other bit is
 * written as the admin saw it. An entry keeps its other keys (a row condition
 * included) and gains both bits spelled out: a stored row that omits one is
 * never written back still omitting it.
 */
export function fieldRuleSeed(entry: FieldPerm | undefined, objectPerm: ObjectPerm | undefined): FieldPerm {
  const cell = fieldRuleCell(entry, objectPerm);
  if (entry && entry.readable === cell.readable && entry.editable === cell.editable) return entry;
  return { ...(entry && typeof entry === 'object' ? entry : {}), readable: cell.readable, editable: cell.editable };
}

/**
 * objectstack#25866 — a bulk shortcut rewrites the two booleans and keeps an
 * authored row condition, so it never silently widens a conditioned entry into
 * an unconditioned one. Clearing a condition is its own act, in the row.
 *
 * It keeps an authored `rollupSourceUnreadableReason` while the entry stays
 * readable, so a shortcut never silently withdraws the acknowledgement, and
 * drops it only when the entry goes `readable: false`, the shape the spec
 * refuses it beside.
 */
export function withFieldBits(cur: FieldPerm | undefined, readable: boolean, editable: boolean): FieldPerm {
  const next: FieldPerm = { readable, editable };
  if (cur?.when !== undefined) next.when = cur.when;
  if (readable && cur?.rollupSourceUnreadableReason !== undefined) {
    next.rollupSourceUnreadableReason = cur.rollupSourceUnreadableReason;
  }
  return next;
}

/** The field sub-table's bulk shortcuts: read-only, read and edit, or drop the rules. */
export type FieldBulkAction = 'readable' | 'writable' | 'clear';

/**
 * objectstack#26597 — a field bulk shortcut over `fieldNames` (the rows the
 * filter leaves visible). `readable` moves each row to Read on / Edit off and
 * `writable` to Read on / Edit on; a row that already DRAWS the target
 * ({@link fieldRuleCell}) is left exactly as it is, an inherited row included,
 * so the shortcut writes only the rows whose boxes change on screen. `clear`
 * drops the entries, and those rows draw the object grant again. Returns the
 * next `fields` map; `fields` is not mutated.
 */
export function applyFieldBulk(
  fields: Record<string, FieldPerm>,
  objectName: string,
  objectPerm: ObjectPerm | undefined,
  action: FieldBulkAction,
  fieldNames: readonly string[],
): Record<string, FieldPerm> {
  const next = { ...fields };
  const editable = action === 'writable';
  for (const fieldName of fieldNames) {
    const key = `${objectName}.${fieldName}`;
    if (action === 'clear') {
      delete next[key];
      continue;
    }
    const cell = fieldRuleCell(next[key], objectPerm);
    if (cell.readable && cell.editable === editable) continue;
    next[key] = withFieldBits(next[key], true, editable);
  }
  return next;
}

export interface PermissionSetDraft {
  name: string;
  label?: string;
  isDefault?: boolean;   // install-time suggestion (ADR-0090 D5); packageId is provenance
  objects: Record<string, ObjectPerm>;
  fields?: Record<string, FieldPerm>;
  systemPermissions?: string[];
  tabPermissions?: Record<string, 'visible' | 'hidden' | 'default_on' | 'default_off'>;
  rowLevelSecurity?: unknown[];
  adminScope?: Record<string, unknown>;
  // Any extra keys are carried through untouched on save.
  [extra: string]: unknown;
}

/**
 * The facets the Access matrix editor can AUTHOR — the keys {@link
 * mergePermissionSlice} must take from the edited draft rather than from the
 * freshly-read base (objectui#4302).
 *
 * This list is the whole contract of the package door's save: a facet the
 * editor can author and this list does not name is silently reverted on Save,
 * with a 200 and no error anywhere — which is how a row-level-security policy
 * authored in Studio was discarded while the surface showed it as configured.
 * `permission-slice.authoredKeys.test.ts` scans the editor sources for the keys
 * their `setDraft(...)` updaters write and fails if any is missing here, so the
 * next facet added to the editor cannot repeat that silently.
 *
 * `objects` / `fields` are authored too, but only within the package's scope —
 * {@link mergePermissionSlice} carries them through its row-level merge instead
 * of wholesale, so other packages' contributions survive (ADR-0086 P0).
 */
export const EDITOR_AUTHORED_KEYS = [
  'name',
  'label',
  'isDefault',
  'objects',
  'fields',
  'systemPermissions',
  'rowLevelSecurity',
  'tabPermissions',
  'adminScope',
] as const;

/**
 * Object name embedded in a `${object}.${field}` field-permission key. Object
 * and field names are field-name-safe (snake_case, no dots), so the object is
 * everything up to the first dot.
 */
export function fieldKeyObject(key: string): string {
  const dot = key.indexOf('.');
  return dot === -1 ? key : key.slice(0, dot);
}

function asScopeSet(scope: Iterable<string>): Set<string> {
  return scope instanceof Set ? scope : new Set(scope);
}

/**
 * objectstack#29674 (ADR-0146 D3) — the packages whose objects a set saved at
 * `packageId` is scoped to, in the order their rows are listed: the package
 * itself first. A paired `<base>.custom` package receives the permission sets
 * FOR its base ("New similar" copies of the base's sets, and sets created
 * there), and a pair declares none of the base's objects, so its sets are
 * scoped to the base's objects as well as its own. Scoped to the pair alone, a
 * copy granting 8 base objects listed none of them and read "0 objects
 * granted". Every other package is scoped to itself.
 */
export function permissionObjectScopePackages(packageId: string): string[] {
  const base = customizationBasePackageId(packageId);
  return base === null ? [packageId] : [packageId, base];
}

/**
 * Narrow a permission set down to just the rows whose object is in `scope`.
 * Used to drive the matrix display so a package panel lists only its own
 * objects (and their field overrides), never the whole environment.
 *
 * objectstack#27010 — the `'*'` entry is kept beside them: the runtime applies
 * it to the package's objects too, and a row without an entry of its own draws
 * it ({@link objectRuleCell}). It is display input only. The matrix has no row
 * that edits it, and {@link mergePermissionSlice} takes it from the fresh base
 * like every other key outside the scope.
 */
export function scopePermissionSet(
  set: Pick<PermissionSetDraft, 'objects' | 'fields'>,
  scope: Iterable<string>,
): { objects: Record<string, ObjectPerm>; fields: Record<string, FieldPerm> } {
  const scopeSet = asScopeSet(scope);
  const objects: Record<string, ObjectPerm> = {};
  for (const [k, v] of Object.entries(set.objects ?? {})) {
    if (scopeSet.has(k) || k === OBJECT_WILDCARD_KEY) objects[k] = v;
  }
  const fields: Record<string, FieldPerm> = {};
  for (const [k, v] of Object.entries(set.fields ?? {})) {
    if (scopeSet.has(fieldKeyObject(k))) fields[k] = v;
  }
  return { objects, fields };
}

/**
 * Merge the edited in-scope slice back onto a freshly-read full `base`.
 *
 * Out-of-scope rows (other packages' contributions) are copied verbatim from
 * `base`; in-scope rows are taken entirely from `edited` (so removing a grant
 * in the package panel deletes only that package's row).
 *
 * Everything else follows one rule (objectui#4302): a facet the editor can
 * author ({@link EDITOR_AUTHORED_KEYS}) comes from `edited`; `base` supplies
 * only what the editor cannot author. It used to be the other way round — five
 * named keys from `edited` and every remaining facet from `base` — which meant
 * `rowLevelSecurity`, `tabPermissions` and `adminScope` were reverted to the
 * stored values the moment they were edited under a package, with a 200 and no
 * error. The scoping the package door needs is `objects` / `fields` and nothing
 * else: the load path narrows exactly those two maps and hands every other
 * facet to the editors unscoped, so a facet held back here protected no one and
 * only discarded the author's work.
 *
 * A key ABSENT from `edited` still comes from `base`. Absence means "this
 * caller does not model the facet", not "the author cleared it" — the facet
 * editors always write a value (an emptied policy list is `[]`, present), so
 * clearing still persists as clearing.
 */
export function mergePermissionSlice(
  base: PermissionSetDraft,
  edited: PermissionSetDraft,
  scope: Iterable<string>,
): PermissionSetDraft {
  const scopeSet = asScopeSet(scope);

  const objects: Record<string, ObjectPerm> = {};
  for (const [k, v] of Object.entries(base.objects ?? {})) {
    if (!scopeSet.has(k)) objects[k] = v; // preserve other packages' rows
  }
  for (const [k, v] of Object.entries(edited.objects ?? {})) {
    if (scopeSet.has(k)) objects[k] = v; // write this package's slice
  }

  const fields: Record<string, FieldPerm> = {};
  for (const [k, v] of Object.entries(base.fields ?? {})) {
    if (!scopeSet.has(fieldKeyObject(k))) fields[k] = v;
  }
  for (const [k, v] of Object.entries(edited.fields ?? {})) {
    if (scopeSet.has(fieldKeyObject(k))) fields[k] = v;
  }

  const merged: PermissionSetDraft = { ...base };
  for (const key of EDITOR_AUTHORED_KEYS) {
    if (key in edited) {
      (merged as Record<string, unknown>)[key] = (edited as Record<string, unknown>)[key];
    }
  }
  // …except `objects` / `fields`, which are authored per-row: the maps built
  // above already carry the in-scope rows from `edited` and every out-of-scope
  // row from `base`, so they override the wholesale copies the loop made.
  merged.objects = objects;
  merged.fields = fields;
  return merged;
}

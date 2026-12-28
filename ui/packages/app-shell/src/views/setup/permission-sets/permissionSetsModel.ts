// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets: the pure reading of what the server serves and of
 * the edits the editor makes, so every rule the pages draw by is pinned
 * without a render (objectstack#41280, epic objectstack#41276 phase 1).
 *
 * What is the server's and only placed here:
 *  - which positions grant a set in force and how many distinct people it
 *    reaches — `GET /meta/permission?include=usage` (`_usedByPositions`,
 *    `_holderCount`, `_directHolderCount`), read where the authorization
 *    resolver enforces them. ⛔ No count is summed here: a person holding two
 *    positions that grant one set is one person, which only the server knows.
 *  - where a set comes from — `positionsModel.ts`'s `sourceOf`, shared with the
 *    positions pages.
 *  - what makes a set too dangerous for 全体成员 / 访客 —
 *    `@objectstack/spec/security`'s `anchorForbiddenBitOf`, the predicate the
 *    runtime anchor gate and the security linter ask. It is asked here, never
 *    restated: this module only words its code.
 *
 * What is decided here is presentation only: the order, the search, the
 * editor's draft and the words a rule reads as.
 */

import { anchorForbiddenBitOf, highPrivilegeBitOf, type AnchorForbiddenBit } from '@objectstack/spec/security';
import { EVERYONE_POSITION, GUEST_POSITION } from '@objectstack/spec/identity';
import {
  adjustmentOf,
  declaredSetsOf,
  isEditableSource,
  type PositionSource,
  type ServedPermissionSet,
  type ServedPosition,
} from '../positions/positionsModel.js';
import { readFieldRow } from '../../metadata-admin/field-row-bits.js';
import { setOwnDelete } from '../../metadata-admin/permission-slice.js';

export type { ServedPermissionSet };

/** One permission set as `GET /meta/permission?include=usage` serves it. */
export interface ServedPermissionSetUsage extends ServedPermissionSet {
  _usedByPositions?: unknown;
  _holderCount?: number | null;
  _directHolderCount?: number | null;
}

/** The positions the server says grant the set in force; `null` when it served none. */
export function usedByPositionsOf(set: ServedPermissionSetUsage): string[] | null {
  const value = set._usedByPositions;
  if (!Array.isArray(value)) return null;
  return value.filter((v): v is string => typeof v === 'string' && v !== '');
}

/**
 * May a position hand the set out, in force or not? The delete door counts a
 * switched-off position too, which `_usedByPositions` leaves out, so each
 * position's own list is read beside it: what its definition names, less what
 * the customer removed, plus what they added. Unknown (no usage served, or no
 * position list) answers `true`, and so does a position naming another
 * package's set of the name: this only holds an offer back.
 */
export function mayBeHandedOut(set: ServedPermissionSetUsage, positions: readonly ServedPosition[]): boolean {
  const used = usedByPositionsOf(set);
  if (used === null || used.length > 0 || positions.length === 0) return true;
  return positions.some((position) => {
    const adjustment = adjustmentOf(position);
    if (adjustment?.addedSets.some((added) => added.name === set.name)) return true;
    return declaredSetsOf(position).includes(set.name) && !adjustment?.removedSets.includes(set.name);
  });
}

/** The served count of distinct people, or `null` when no count is a fact (never 0). */
export function setHolderCountOf(set: ServedPermissionSetUsage): number | null {
  const n = set._holderCount;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** The served count of people holding the set by a direct grant, or `null`. */
export function directHolderCountOf(set: ServedPermissionSetUsage): number | null {
  const n = set._directHolderCount;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** Whether the set is granted to an audience anchor (全体成员 / 访客), by the served positions. */
export function anchorsOf(set: ServedPermissionSetUsage): Array<'everyone' | 'guest'> {
  const used = usedByPositionsOf(set) ?? [];
  const out: Array<'everyone' | 'guest'> = [];
  if (used.includes(EVERYONE_POSITION)) out.push('everyone');
  if (used.includes(GUEST_POSITION)) out.push('guest');
  return out;
}

/**
 * The high-privilege mark of the list and the header: the platform rule
 * (`highPrivilegeBitOf`), with the app-declared capabilities of this stack
 * excused as the `everyone` tier excuses them. The platform floor stays in the
 * predicate: a platform capability is never excused.
 */
export function isHighPrivilege(definition: unknown, declaredCapabilities: readonly string[]): boolean {
  return highPrivilegeBitOf(definition, { declaredCapabilities }) !== null;
}

/** The bit that makes a set high privilege (the save bar's 「这次修改让它变成了高权限（含…）」), or `null`. */
export function highPrivilegeBitOfSet(definition: unknown, declaredCapabilities: readonly string[]): AnchorForbiddenBit | null {
  return highPrivilegeBitOf(definition, { declaredCapabilities });
}

/**
 * The guard a save asks (objectstack#41280 "High-privilege guard"): a set that
 * sits in 全体成员 or 访客 may not carry a bit the anchor's tier forbids. The
 * verdict is the predicate's code, worded by the page; `null` lets the save go.
 * `guest` is judged with no excusal (ADR-0090 D9), as the predicate does.
 */
export function anchorGuardOf(
  definition: unknown,
  anchors: ReadonlyArray<'everyone' | 'guest'>,
  declaredCapabilities: readonly string[],
): { anchor: 'everyone' | 'guest'; bit: AnchorForbiddenBit } | null {
  for (const anchor of anchors) {
    const bit = anchorForbiddenBitOf(definition, anchor, { declaredCapabilities });
    if (bit) return { anchor, bit };
  }
  return null;
}

/** Whether the page offers edits on a set of this source (the server decides each write). */
export function isEditableSetSource(source: PositionSource): boolean {
  return isEditableSource(source);
}

const SOURCE_ORDER: Record<PositionSource['kind'], number> = { platform: 0, builtin: 0, app: 1, own: 2 };

/** The list's order: the platform's sets, then the apps', then the organization's own, each in served order. */
export function orderSets<T extends ServedPermissionSet>(sets: readonly T[], sourceOfSet: (s: T) => PositionSource): T[] {
  return sets
    .map((s, i) => ({ s, i, k: SOURCE_ORDER[sourceOfSet(s).kind] }))
    .sort((x, y) => x.k - y.k || x.i - y.i)
    .map((x) => x.s);
}

/**
 * The search: a set matches when its label, name, description, its source's
 * app name, or the label of a position that uses it contains the query, case
 * ignored.
 */
export function matchesSetSearch(
  set: ServedPermissionSetUsage,
  query: string,
  ctx: { source: PositionSource; positionLabel: (name: string) => string },
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay: string[] = [set.name, String(set.label ?? ''), String(set.description ?? '')];
  if (ctx.source.kind === 'app') hay.push(ctx.source.app);
  for (const p of usedByPositionsOf(set) ?? []) hay.push(p, ctx.positionLabel(p));
  return hay.some((h) => h.toLowerCase().includes(q));
}

/** A set's display label: its served label, else its name. */
export function permissionSetLabelOf(set: { name: string; label?: unknown }): string {
  return typeof set.label === 'string' && set.label ? set.label : set.name;
}

// ─── The editor's draft ────────────────────────────────────────────────────

/** One object row of a permission set, as `ObjectPermissionSchema` spells it. */
export type ObjectGrant = Record<string, unknown> & {
  allowRead?: boolean;
  allowCreate?: boolean;
  allowEdit?: boolean;
  allowDelete?: boolean;
  allowDeleteOwn?: boolean;
  allowRestoreOwnDeleted?: boolean;
  allowExport?: boolean;
  allowTransfer?: boolean;
  viewAllRecords?: boolean;
  modifyAllRecords?: boolean;
  readScope?: string;
  writeScope?: string;
};

/** The boolean columns of the object table, in the mockup's order. */
export const OBJECT_FLAG_COLUMNS = [
  'allowRead',
  'allowCreate',
  'allowEdit',
  'allowDelete',
  'allowDeleteOwn',
] as const;
export const OBJECT_EXTRA_COLUMNS = ['allowExport', 'allowTransfer', 'viewAllRecords', 'modifyAllRecords'] as const;
export type ObjectFlag = (typeof OBJECT_FLAG_COLUMNS)[number] | (typeof OBJECT_EXTRA_COLUMNS)[number];

/**
 * The record depths a set may name (`ObjectAccessScopeSchema`), after "the
 * object's default" (the key left out): 本人 / 本人及下属 / 本部门 / 本部门及下级 / 本公司 / 全组织.
 */
export const RECORD_SCOPES = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'] as const;
export type RecordScope = (typeof RECORD_SCOPES)[number];

/** The editor's working copy of a set's definition (decorations stripped). */
export type SetDefinition = Record<string, unknown> & {
  name: string;
  label?: string;
  description?: string;
  objects?: Record<string, ObjectGrant>;
  fields?: Record<string, { readable?: boolean; editable?: boolean } & Record<string, unknown>>;
  systemPermissions?: string[];
  tabPermissions?: Record<string, TabVisibility>;
  rowLevelSecurity?: RecordRule[];
};

export type TabVisibility = 'visible' | 'hidden' | 'default_on' | 'default_off';
/** The app-visibility choices, in the mockup's order; `unset` leaves the app out of `tabPermissions`. */
export const APP_VISIBILITY = ['unset', 'hidden', 'visible', 'default_on', 'default_off'] as const;
export type AppVisibilityChoice = (typeof APP_VISIBILITY)[number];

/** A row-level policy (`RowLevelSecurityPolicySchema`), as the set carries it. */
export type RecordRule = Record<string, unknown> & {
  name: string;
  object: string;
  operation?: string;
  using?: string;
  check?: string;
  enabled?: boolean;
  label?: string;
};

/** The object rows of a definition, in its own order. */
export function objectGrantsOf(def: SetDefinition): Array<[string, ObjectGrant]> {
  const objects = def.objects && typeof def.objects === 'object' ? def.objects : {};
  return Object.entries(objects).filter(([, g]) => g && typeof g === 'object') as Array<[string, ObjectGrant]>;
}

/**
 * One object column toggled. The implications the schema refuses otherwise are
 * kept: edit and delete need read; turning read off clears what needs it;
 * Modify All implies View All and delete (an explicit `allowDelete: false`
 * beside it is refused by the schema). What the Modify All tick turned on goes
 * back when Modify All goes off, by its own box or by View All's or Delete's.
 * "Delete their own" needs read too, and gives and withdraws its restore with
 * it ({@link setOwnDelete}); the all-objects entry has no such cell.
 */
export function withObjectFlag(def: SetDefinition, object: string, flag: ObjectFlag, on: boolean): SetDefinition {
  if (flag === 'allowDeleteOwn' && object === '*') return def;
  const objects = { ...(def.objects ?? {}) };
  const before: ObjectGrant = objects[object] ?? {};
  const row: ObjectGrant = { ...before };
  row[flag] = on;
  if (on) keepAsOwnGrant(row, flag);
  if (flag === 'allowDeleteOwn') setOwnDelete(row, on);
  if (on && (flag === 'allowEdit' || flag === 'allowDelete' || flag === 'allowDeleteOwn' || flag === 'allowExport' || flag === 'allowTransfer')) {
    row.allowRead = true;
    keepAsOwnGrant(row, 'allowRead');
  }
  if (!on && flag === 'allowRead') {
    for (const dependent of ['allowEdit', 'allowDelete', 'allowExport', 'allowTransfer'] as const) row[dependent] = false;
    if (row.allowDeleteOwn) setOwnDelete(row, false);
  }
  if (on && flag === 'modifyAllRecords') {
    row.viewAllRecords = true;
    row.allowRead = true;
    row.allowDelete = true;
  }
  if (!on && flag === 'viewAllRecords') row.modifyAllRecords = false;
  if (!on && flag === 'allowDelete') row.modifyAllRecords = false;
  if (before.modifyAllRecords !== true && row.modifyAllRecords === true) stashFlagsBeforeModifyAll(row, before);
  if (before.modifyAllRecords === true && row.modifyAllRecords !== true) restoreFlagsBeforeModifyAll(row);
  // A depth beside View All / Modify All is never consulted (the schema refuses it): drop it,
  // and bring it back when the box is unticked in the same edit.
  stashOrRestoreDepth(row, 'readScope', row.viewAllRecords === true);
  stashOrRestoreDepth(row, 'writeScope', row.modifyAllRecords === true);
  objects[object] = row;
  return { ...def, objects };
}

/** A shortcut over a whole object row. Export is a grant of its own: only its own box turns it on. */
export type ObjectBulkAction = 'all' | 'read' | 'crud' | 'none';
const BULK_GRANTS: Record<Exclude<ObjectBulkAction, 'none'>, readonly ObjectFlag[]> = {
  read: ['allowRead'],
  crud: ['allowRead', 'allowCreate', 'allowEdit', 'allowDelete'],
  all: ['allowRead', 'allowCreate', 'allowEdit', 'allowDelete', 'allowTransfer', 'viewAllRecords', 'modifyAllRecords'],
};
/** What a shortcut clears, in an order in which no box brings back one already cleared. */
const BULK_CLEARS: readonly ObjectFlag[] = [
  'modifyAllRecords',
  'viewAllRecords',
  'allowTransfer',
  'allowDelete',
  'allowEdit',
  'allowCreate',
];

/**
 * One object row set by a shortcut, box by box, so it holds what the boxes
 * would: a depth goes only where View All or Modify All is ticked, and every
 * key the table does not draw stays. `none` leaves an empty row, since nothing
 * is granted that a depth or Export could narrow.
 */
export function withObjectBulk(def: SetDefinition, object: string, action: ObjectBulkAction): SetDefinition {
  if (action === 'none') return { ...def, objects: { ...(def.objects ?? {}), [object]: {} } };
  const grants = BULK_GRANTS[action];
  let next = def;
  for (const flag of BULK_CLEARS) {
    if (!grants.includes(flag) && next.objects?.[object]?.[flag] === true) next = withObjectFlag(next, object, flag, false);
  }
  for (const flag of grants) next = withObjectFlag(next, object, flag, true);
  // Delete covers "delete their own", so only `read` withdraws it.
  if (action === 'read' && next.objects?.[object]?.allowDeleteOwn) next = withObjectFlag(next, object, 'allowDeleteOwn', false);
  return next;
}

/**
 * The depths View All / Modify All dropped from a row, kept on the row under a
 * symbol key: object spread carries it from edit to edit, while the saved body
 * (JSON) and the dirty mark ({@link definitionsDiffer}, `Object.entries`) never
 * see it. A row that lost it (a reload, a clone) only loses the restore.
 */
const DROPPED_DEPTHS: unique symbol = Symbol('permissionSets.droppedDepths');
type DroppedDepths = { readScope?: string; writeScope?: string };

function stashOrRestoreDepth(row: ObjectGrant, key: 'readScope' | 'writeScope', all: boolean): void {
  const dropped = (row as Record<symbol, DroppedDepths | undefined>)[DROPPED_DEPTHS];
  let next: DroppedDepths | undefined;
  if (all) {
    if (row[key] === undefined) return;
    next = { ...dropped, [key]: row[key] };
    delete row[key];
  } else {
    if (!dropped || dropped[key] === undefined) return;
    if (row[key] === undefined) row[key] = dropped[key];
    next = { ...dropped };
    delete next[key];
  }
  if (next && Object.keys(next).length > 0) (row as Record<symbol, DroppedDepths>)[DROPPED_DEPTHS] = next;
  else delete (row as Record<symbol, DroppedDepths | undefined>)[DROPPED_DEPTHS];
}

/**
 * The flags the Modify All tick changed, each with the value it had before
 * (`undefined`: the key was left out), kept on the row as {@link DROPPED_DEPTHS}
 * is. A flag that was already on is not in it, so it stays on after the untick.
 */
const FLAGS_BEFORE_MODIFY_ALL: unique symbol = Symbol('permissionSets.flagsBeforeModifyAll');
const MODIFY_ALL_FLAGS = ['modifyAllRecords', 'viewAllRecords', 'allowRead', 'allowDelete'] as const;
type FlagsBeforeModifyAll = Partial<Record<ObjectFlag, boolean | undefined>>;
type RowWithFlagStash = { [FLAGS_BEFORE_MODIFY_ALL]?: FlagsBeforeModifyAll };

function stashFlagsBeforeModifyAll(row: ObjectGrant, before: ObjectGrant): void {
  const stash: FlagsBeforeModifyAll = {};
  for (const flag of MODIFY_ALL_FLAGS) if (before[flag] !== true) stash[flag] = before[flag];
  (row as RowWithFlagStash)[FLAGS_BEFORE_MODIFY_ALL] = stash;
}

/** A flag the administrator turns on while Modify All is on is their own grant: the untick leaves it. */
function keepAsOwnGrant(row: ObjectGrant, flag: ObjectFlag): void {
  const stash = (row as RowWithFlagStash)[FLAGS_BEFORE_MODIFY_ALL];
  if (!stash || !(flag in stash)) return;
  const next = { ...stash };
  delete next[flag];
  (row as RowWithFlagStash)[FLAGS_BEFORE_MODIFY_ALL] = next;
}

function restoreFlagsBeforeModifyAll(row: ObjectGrant): void {
  const stash = (row as RowWithFlagStash)[FLAGS_BEFORE_MODIFY_ALL];
  if (!stash) return;
  for (const flag of MODIFY_ALL_FLAGS) {
    if (!(flag in stash)) continue;
    if (stash[flag] === undefined) delete row[flag];
    else row[flag] = stash[flag];
  }
  delete (row as RowWithFlagStash)[FLAGS_BEFORE_MODIFY_ALL];
}

/** One record depth set (`undefined`: the object's default, the key left out). */
export function withObjectScope(
  def: SetDefinition,
  object: string,
  key: 'readScope' | 'writeScope',
  scope: RecordScope | undefined,
): SetDefinition {
  const objects = { ...(def.objects ?? {}) };
  const row: ObjectGrant = { ...(objects[object] ?? {}) };
  if (scope === undefined) delete row[key];
  else row[key] = scope;
  objects[object] = row;
  return { ...def, objects };
}

/** An object added with read access, the mockup's starting point. */
export function withObject(def: SetDefinition, object: string): SetDefinition {
  if (def.objects?.[object]) return def;
  return { ...def, objects: { ...(def.objects ?? {}), [object]: { allowRead: true } } };
}

/**
 * The field rows of one object, by field name (`object.field` keys of `fields`),
 * each read as the runtime's field merge reads the stored row ({@link readFieldRow}).
 */
export function fieldRowsOf(def: SetDefinition, object: string): Map<string, { readable: boolean; editable: boolean }> {
  const out = new Map<string, { readable: boolean; editable: boolean }>();
  const prefix = `${object}.`;
  for (const [key, row] of Object.entries(def.fields ?? {})) {
    if (!key.startsWith(prefix) || !row || typeof row !== 'object') continue;
    out.set(key.slice(prefix.length), readFieldRow(row));
  }
  return out;
}

/** How many fields of an object the set restricts (a row hiding or locking it). */
export function restrictedFieldCount(def: SetDefinition, object: string): number {
  let n = 0;
  for (const row of fieldRowsOf(def, object).values()) if (!row.readable || !row.editable) n += 1;
  return n;
}

/**
 * One field's access set. `visible: true, editable: true` removes the row (the
 * field follows the object's access), so a set never carries a row that
 * restricts nothing.
 */
export function withFieldAccess(
  def: SetDefinition,
  object: string,
  field: string,
  access: 'edit' | 'read' | 'none',
): SetDefinition {
  const fields = { ...(def.fields ?? {}) };
  const key = `${object}.${field}`;
  if (access === 'edit') delete fields[key];
  else fields[key] = { ...(fields[key] ?? {}), readable: access === 'read', editable: false };
  return { ...def, fields };
}

/** The row condition of one field entry; `''` when it has none. */
export function fieldConditionOf(def: SetDefinition, object: string, field: string): string {
  const when = def.fields?.[`${object}.${field}`]?.when;
  return typeof when === 'string' ? when : '';
}

/** One field entry's row condition, on a row the set already names. A blank one is taken off: the spec refuses it. */
export function withFieldCondition(def: SetDefinition, object: string, field: string, when: string): SetDefinition {
  const key = `${object}.${field}`;
  const row = def.fields?.[key];
  if (!row) return def;
  const { when: _dropped, ...rest } = row;
  return { ...def, fields: { ...def.fields, [key]: when.trim() === '' ? rest : { ...rest, when } } };
}

/**
 * {@link withFieldAccess} where the table draws the condition too: Edit ticked
 * on a conditional row keeps the row, which now grants the edit on the records
 * the condition matches, and Read taken off takes the condition with it (the
 * spec refuses one beside Read off).
 */
export function withConditionalFieldAccess(
  def: SetDefinition,
  object: string,
  field: string,
  access: 'edit' | 'read' | 'none',
): SetDefinition {
  if (fieldConditionOf(def, object, field) === '' || access === 'read') return withFieldAccess(def, object, field, access);
  if (access === 'none') return withFieldAccess(withFieldCondition(def, object, field, ''), object, field, access);
  const key = `${object}.${field}`;
  return { ...def, fields: { ...def.fields, [key]: { ...def.fields?.[key], readable: true, editable: true } } };
}

/** The system functions granted, as a set of names. */
export function systemPermissionsOf(def: SetDefinition): string[] {
  return Array.isArray(def.systemPermissions) ? def.systemPermissions.filter((s) => typeof s === 'string') : [];
}

export function withSystemPermission(def: SetDefinition, name: string, on: boolean): SetDefinition {
  const current = systemPermissionsOf(def).filter((s) => s !== name);
  return { ...def, systemPermissions: on ? [...current, name] : current };
}

/** An app's visibility choice in this set. */
export function appVisibilityOf(def: SetDefinition, app: string): AppVisibilityChoice {
  const value = def.tabPermissions?.[app];
  return value === 'hidden' || value === 'visible' || value === 'default_on' || value === 'default_off' ? value : 'unset';
}

export function withAppVisibility(def: SetDefinition, app: string, choice: AppVisibilityChoice): SetDefinition {
  const tabs = { ...(def.tabPermissions ?? {}) };
  if (choice === 'unset') delete tabs[app];
  else tabs[app] = choice;
  return { ...def, tabPermissions: tabs };
}

/** The set's row-level rules, in its own order. */
export function recordRulesOf(def: SetDefinition): RecordRule[] {
  return Array.isArray(def.rowLevelSecurity)
    ? def.rowLevelSecurity.filter((r): r is RecordRule => !!r && typeof r === 'object' && typeof (r as RecordRule).name === 'string')
    : [];
}

/**
 * A rule the three dropdowns express: one comparison of a record field with
 * one field of the current user, `field == current_user.attr` or `!=`, on a
 * `select` (读取) or `update` (修改) rule with no separate `check`. Every other
 * rule is shown read-only, with its expression (card "Known gaps").
 */
export interface SimpleRule {
  field: string;
  op: '==' | '!=';
  userField: string;
}

const SIMPLE_USING = /^\s*([a-z_][a-z0-9_]*)\s*(==|!=)\s*current_user\.([a-z_][a-z0-9_]*)\s*$/i;

export function simpleRuleOf(rule: RecordRule): SimpleRule | null {
  if (rule.operation !== 'select' && rule.operation !== 'update') return null;
  if (typeof rule.check === 'string' && rule.check.trim() && rule.check.trim() !== String(rule.using ?? '').trim()) return null;
  if (typeof rule.using !== 'string') return null;
  const m = SIMPLE_USING.exec(rule.using);
  if (!m) return null;
  return { field: m[1], op: m[2] as '==' | '!=', userField: m[3] };
}

export function usingOf(rule: SimpleRule): string {
  return `${rule.field} ${rule.op} current_user.${rule.userField}`;
}

/** A rule name for a new rule: `<object>_<field>_<n>`, unique in the set. */
export function newRuleName(def: SetDefinition, object: string, field: string): string {
  const taken = new Set(recordRulesOf(def).map((r) => r.name));
  const stem = `${object}_${field}`.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z_]+/, '');
  let n = 1;
  while (taken.has(`${stem}_${n}`)) n += 1;
  return `${stem}_${n}`;
}

export function withRecordRule(def: SetDefinition, rule: RecordRule, replacing?: string): SetDefinition {
  const rules = recordRulesOf(def);
  const at = replacing ? rules.findIndex((r) => r.name === replacing) : -1;
  const next = at >= 0 ? rules.map((r, i) => (i === at ? rule : r)) : [...rules, rule];
  return { ...def, rowLevelSecurity: next };
}

export function withoutRecordRule(def: SetDefinition, name: string): SetDefinition {
  return { ...def, rowLevelSecurity: recordRulesOf(def).filter((r) => r.name !== name) };
}

/** Whether two definitions differ (the save bar's dirty mark). Key order is not a change. */
export function definitionsDiffer(a: unknown, b: unknown): boolean {
  return stableStringify(a) !== stableStringify(b);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * A permission-set name generated from its label: ASCII words lower-cased and
 * joined by `_`, under `permset_`; a label with no ASCII word gets a short
 * random suffix. Always `^[a-z][a-z0-9_]*$`.
 */
export function generatedSetName(label: string, random: () => number = Math.random): string {
  const words = label
    .normalize('NFKD')
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  const stem = words && words.length > 0 ? words.join('_').slice(0, 40) : Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0');
  return `permset_${stem}`;
}

export function isValidSetName(name: string): boolean {
  return /^[a-z][a-z0-9_]*$/.test(name) && name.length >= 2;
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets, phase 2 (objectstack#41801, epic objectstack#41276,
 * ADR-0168 D3.3): the pure reading behind an app set's 「调整」 mode.
 *
 * The server's, only placed here: the set in force and each cell's source and
 * app value (the usage list's `_adjustment`; the saved marks, the header count
 * and 「对照应用默认」 read nothing else, risk R1), and the row a save stores
 * (the page sends the edited set whole; ⛔ nothing here computes a row).
 * Decided here, as presentation: which cells of an UNSAVED edit differ from
 * the app's set (read as a permission set reads: a missing bit is `false`, a
 * field the set does not name follows its object's grant — the door's
 * reading), what a 「恢复」 puts back, and which choices a select offers.
 */

import {
  PERMISSION_EXTENSION_FIELD_CELLS,
  PERMISSION_EXTENSION_OBJECT_CELLS,
} from '@objectstack/spec/security';
import type { EffectiveObjectPermission } from '@objectstack/spec/security';
import { carriesAdministratorCapability } from '@object-ui/fields';
import { objectPermissionGrants } from '@objectstack/spec/browser-safe';
import { definitionOf } from '../positions/positionsModel.js';
import { RECORD_SCOPES } from './permissionSetsModel.js';
import type { ObjectGrant, RecordScope, ServedPermissionSetUsage, SetDefinition, TabVisibility } from './permissionSetsModel.js';

// ─── What the server serves ────────────────────────────────────────────────

export type AdjustmentCellKind = 'object' | 'field' | 'systemPermission' | 'tab';

/** One cell of the set in force and where its value comes from (`PermissionSetCellSummary`). */
export interface AdjustmentCell {
  kind: AdjustmentCellKind;
  /** The object, the `object.field` key, the system permission or the app. */
  target: string;
  /** The entry key for `object` / `field` cells. */
  cell?: string;
  source: 'app' | 'adjusted' | 'added';
  value: unknown;
  /** The app's value, for an `adjusted` cell. */
  appValue?: unknown;
}

/** A set's adjustment as the usage list serves it (`_adjustment`). */
export interface SetAdjustment {
  /** `none` — the app's set; `adjusted` — the customer's difference applies; `unreadable` — the row cannot be read and the set grants nothing. */
  status: 'none' | 'adjusted' | 'unreadable';
  /** The paired `.custom` package whose row was read. */
  packageId?: string;
  /** For `unreadable`: what failed. */
  reason?: string;
  /** The granting part of the set in force (adjusted), or nothing (unreadable). */
  composed?: Pick<SetDefinition, 'objects' | 'fields' | 'systemPermissions' | 'tabPermissions'>;
  cells: AdjustmentCell[];
}

const STATUSES = new Set(['none', 'adjusted', 'unreadable']);
const KINDS = new Set(['object', 'field', 'systemPermission', 'tab']);
const SOURCES = new Set(['app', 'adjusted', 'added']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const recordOf = (value: unknown): Record<string, Record<string, unknown>> =>
  isRecord(value) ? (value as Record<string, Record<string, unknown>>) : {};

/** The served `_adjustment`, or `null` when the server described none (an older server, or no include). */
export function adjustmentOf(set: ServedPermissionSetUsage): SetAdjustment | null {
  const raw = (set as { _adjustment?: unknown })._adjustment;
  if (!isRecord(raw) || typeof raw.status !== 'string' || !STATUSES.has(raw.status)) return null;
  const cells: AdjustmentCell[] = [];
  for (const c of Array.isArray(raw.cells) ? raw.cells : []) {
    if (!isRecord(c) || typeof c.kind !== 'string' || !KINDS.has(c.kind)) continue;
    if (typeof c.target !== 'string' || typeof c.source !== 'string' || !SOURCES.has(c.source)) continue;
    cells.push({
      kind: c.kind as AdjustmentCellKind,
      target: c.target,
      ...(typeof c.cell === 'string' ? { cell: c.cell } : {}),
      source: c.source as AdjustmentCell['source'],
      value: c.value,
      ...('appValue' in c ? { appValue: c.appValue } : {}),
    });
  }
  const composed = isRecord(raw.composed) ? (raw.composed as SetAdjustment['composed']) : undefined;
  return {
    status: raw.status as SetAdjustment['status'],
    ...(typeof raw.packageId === 'string' && raw.packageId ? { packageId: raw.packageId } : {}),
    ...(typeof raw.reason === 'string' && raw.reason ? { reason: raw.reason } : {}),
    ...(composed ? { composed } : {}),
    cells,
  };
}

/** The cells the organization changed or added — the served ones whose source is not the app. */
export function adjustedCellsOf(adjustment: SetAdjustment | null): AdjustmentCell[] {
  if (!adjustment || adjustment.status !== 'adjusted') return [];
  return adjustment.cells.filter((cell) => cell.source !== 'app');
}

/** The header's and the list's 「已调整 N 处」: how many cells the server says differ. */
export function adjustedCountOf(adjustment: SetAdjustment | null): number {
  return adjustedCellsOf(adjustment).length;
}

// ─── The definitions the page draws ────────────────────────────────────────

/** The four maps an adjustment covers, in the door's body order. */
export const ADJUSTABLE_KEYS = ['objects', 'fields', 'systemPermissions', 'tabPermissions'] as const;

/** The app's own set: the served item, which stays the app's original. */
export function appDefinitionOf(set: ServedPermissionSetUsage): SetDefinition {
  return definitionOf(set) as SetDefinition;
}

/**
 * The set in force: the app's set with the four adjustable maps the server
 * composed in place of the app's own (`adjusted`), or with nothing in them
 * (`unreadable`: the set grants nothing until it is repaired). Everything
 * else (name, label, row-level rules) is the app's.
 */
export function inForceDefinitionOf(set: ServedPermissionSetUsage, adjustment: SetAdjustment | null): SetDefinition {
  const app = appDefinitionOf(set);
  if (!adjustment || adjustment.status === 'none') return app;
  const composed = adjustment.composed ?? { objects: {} };
  const out: SetDefinition = { ...app };
  for (const key of ADJUSTABLE_KEYS) {
    if (composed[key] === undefined) delete out[key];
    else (out as Record<string, unknown>)[key] = composed[key];
  }
  return out;
}

/**
 * Whether the set, as it is in force, carries the capability whose holder
 * counts as an administrator: giving it to a person or a position shows
 * `AdministratorCapabilityNotice` before the save.
 */
export function setCarriesAdministratorCapability(set: ServedPermissionSetUsage): boolean {
  return carriesAdministratorCapability(inForceDefinitionOf(set, adjustmentOf(set)).systemPermissions);
}

/**
 * What an adjustment edit starts from: the set in force, or — when the row
 * cannot be read — the app's set, so a save of it (全部恢复) repairs the set.
 */
export function adjustBaseOf(set: ServedPermissionSetUsage, adjustment: SetAdjustment | null): SetDefinition {
  return adjustment?.status === 'unreadable' ? appDefinitionOf(set) : inForceDefinitionOf(set, adjustment);
}

/** The door's body: the edited set's four adjustable maps, whole. */
export function adjustableContentOf(def: SetDefinition): {
  objects?: Record<string, ObjectGrant>;
  fields?: SetDefinition['fields'];
  systemPermissions?: string[];
  tabPermissions?: Record<string, TabVisibility>;
} {
  const out: Record<string, unknown> = {};
  for (const key of ADJUSTABLE_KEYS) if (def[key] !== undefined) out[key] = def[key];
  return out;
}

// ─── Marks ─────────────────────────────────────────────────────────────────

/** The address of one cell: `object:crm_account:allowExport`, `systemPermission:setup.access`. */
export function cellKey(kind: AdjustmentCellKind, target: string, cell?: string): string {
  return cell === undefined ? `${kind}:${target}` : `${kind}:${target}:${cell}`;
}

/** One marked cell: the organization changed it (`adjusted`) or added it (`added`), and the app's value. */
export interface CellMark {
  source: 'adjusted' | 'added';
  /** The app's value (`undefined` when the app carries no such cell). */
  appValue: unknown;
}

export type CellMarks = ReadonlyMap<string, CellMark>;

/** The marks of the SAVED state: the served cells, as the server sourced them. */
export function marksFromServed(adjustment: SetAdjustment | null): CellMarks {
  const out = new Map<string, CellMark>();
  for (const cell of adjustedCellsOf(adjustment)) {
    out.set(cellKey(cell.kind, cell.target, cell.cell), {
      source: cell.source as CellMark['source'],
      appValue: cell.source === 'adjusted' ? cell.appValue : undefined,
    });
  }
  return out;
}

const SCOPE_CELLS = new Set(['readScope', 'writeScope']);

/** An object cell read the way a permission set reads it: a missing bit is `false`, a missing scope is unset. */
function objectCellValue(entry: Record<string, unknown> | undefined, cell: string): unknown {
  const v = entry?.[cell];
  if (SCOPE_CELLS.has(cell)) return typeof v === 'string' ? v : undefined;
  return v === true;
}

/** A field entry's cell read the way a permission set reads it: readable unless `false`, editable only when `true`. */
function fieldCellValue(entry: Record<string, unknown>, cell: string): boolean {
  if (cell === 'readable') return entry.readable !== false;
  return entry.editable === true;
}

/** The object entry a set answers `object` with: its own entry, otherwise its `'*'` entry. */
function objectEntryIn(objects: Record<string, unknown>, object: string): Record<string, unknown> | undefined {
  const own = objects[object];
  if (isRecord(own)) return own;
  const wild = objects['*'];
  return isRecord(wild) ? wild : undefined;
}

/**
 * A field cell of a set, read the way the door reads it: a field the set
 * names reads its entry ({@link fieldCellValue}); a field it does not name
 * follows its object — readable where the set's entry for the object (else
 * its `'*'` entry) grants read, editable where it grants edit, through the
 * spec's `objectPermissionGrants`. Its absent bits read `false`, as the
 * object entry's defaults do, so the raw entry needs no schema.
 */
function fieldValueIn(def: Pick<SetDefinition, 'objects' | 'fields'>, key: string, cell: string): boolean {
  const entry = recordOf(def.fields)[key];
  if (isRecord(entry)) return fieldCellValue(entry, cell);
  const dot = key.indexOf('.');
  const object = objectEntryIn(recordOf(def.objects), dot < 0 ? key : key.slice(0, dot));
  return objectPermissionGrants(object as EffectiveObjectPermission | undefined, cell === 'readable' ? 'allowRead' : 'allowEdit');
}

function systemPermissionsIn(def: SetDefinition): Set<string> {
  return new Set(Array.isArray(def.systemPermissions) ? def.systemPermissions.filter((s) => typeof s === 'string') : []);
}

/**
 * The marks of an UNSAVED edit: each cell of `edited` that differs from the
 * app's set. Presentation only — the row a save stores is the server's.
 * Agrees with {@link marksFromServed} on a saved state (pinned).
 */
export function marksFromEdit(app: SetDefinition, edited: SetDefinition): CellMarks {
  const out = new Map<string, CellMark>();
  const appObjects = isRecord(app.objects) ? app.objects : {};
  for (const [object, raw] of Object.entries(isRecord(edited.objects) ? edited.objects : {})) {
    if (!isRecord(raw)) continue;
    const appEntry = isRecord(appObjects[object]) ? (appObjects[object] as Record<string, unknown>) : undefined;
    for (const cell of PERMISSION_EXTENSION_OBJECT_CELLS) {
      const value = objectCellValue(raw, cell);
      if (!appEntry) {
        if (value === true || typeof value === 'string') out.set(cellKey('object', object, cell), { source: 'added', appValue: undefined });
        continue;
      }
      const appValue = objectCellValue(appEntry, cell);
      if (value === appValue) continue;
      const appHas = appEntry[cell] !== undefined;
      out.set(cellKey('object', object, cell), appHas ? { source: 'adjusted', appValue: appEntry[cell] } : { source: 'added', appValue: undefined });
    }
  }
  const appFields = isRecord(app.fields) ? app.fields : {};
  for (const [key, raw] of Object.entries(isRecord(edited.fields) ? edited.fields : {})) {
    if (!isRecord(raw)) continue;
    const appEntry = isRecord(appFields[key]) ? (appFields[key] as Record<string, unknown>) : undefined;
    for (const cell of PERMISSION_EXTENSION_FIELD_CELLS) {
      // A field the app's set does not name follows its object's grant in the app's set.
      if (fieldCellValue(raw, cell) === fieldValueIn(app, key, cell)) continue;
      if (!appEntry) {
        out.set(cellKey('field', key, cell), { source: 'added', appValue: undefined });
        continue;
      }
      const appHas = appEntry[cell] !== undefined;
      out.set(cellKey('field', key, cell), appHas ? { source: 'adjusted', appValue: appEntry[cell] } : { source: 'added', appValue: undefined });
    }
  }
  const appSys = systemPermissionsIn(app);
  const editedSys = systemPermissionsIn(edited);
  for (const name of editedSys) if (!appSys.has(name)) out.set(cellKey('systemPermission', name), { source: 'added', appValue: false });
  for (const name of appSys) if (!editedSys.has(name)) out.set(cellKey('systemPermission', name), { source: 'adjusted', appValue: true });
  const appTabs = isRecord(app.tabPermissions) ? app.tabPermissions : {};
  for (const [tab, value] of Object.entries(isRecord(edited.tabPermissions) ? edited.tabPermissions : {})) {
    if (appTabs[tab] === value) continue;
    out.set(cellKey('tab', tab), appTabs[tab] === undefined ? { source: 'added', appValue: undefined } : { source: 'adjusted', appValue: appTabs[tab] });
  }
  return out;
}

/**
 * The mark of one object or field row, for its 「已调整 / 本组织添加 · 恢复」 line.
 * `added` is for a row the app's set does not name: where the app names it, the
 * organization changed the app's grant, also when every changed cell is one the
 * app's entry leaves out (its cell mark stays `added`: the app has no such cell).
 */
export function rowMarkOf(marks: CellMarks, app: SetDefinition, kind: 'object' | 'field', target: string): 'adjusted' | 'added' | null {
  const prefix = `${kind}:${target}:`;
  if (![...marks.keys()].some((key) => key.startsWith(prefix))) return null;
  const named = kind === 'object' ? app.objects : app.fields;
  return isRecord(named) && isRecord(named[target]) ? 'adjusted' : 'added';
}

// ─── Restore ───────────────────────────────────────────────────────────────

function withoutKey<T extends Record<string, unknown>>(record: T, key: string): T {
  const out = { ...record };
  delete out[key];
  return out;
}

/**
 * One cell put back to the app's value in an edit: the app's own value when
 * it carries the cell, otherwise the cell taken out (an object entry the app
 * does not carry goes with its last cell). A field the app's set does not
 * name has a value there all the same, its object's grant ({@link fieldValueIn}):
 * the cell takes that value, and the entry goes once neither cell differs.
 */
export function withCellRestored(
  def: SetDefinition,
  app: SetDefinition,
  kind: AdjustmentCellKind,
  target: string,
  cell?: string,
): SetDefinition {
  if (kind === 'systemPermission') {
    const appHas = systemPermissionsIn(app).has(target);
    const current = (Array.isArray(def.systemPermissions) ? def.systemPermissions : []).filter((s) => s !== target);
    return { ...def, systemPermissions: appHas ? [...current, target] : current };
  }
  if (kind === 'tab') {
    const appValue = isRecord(app.tabPermissions) ? app.tabPermissions[target] : undefined;
    const tabs = { ...(def.tabPermissions ?? {}) };
    if (appValue === undefined) delete tabs[target];
    else tabs[target] = appValue;
    return { ...def, tabPermissions: tabs };
  }
  if (cell === undefined) return def;
  const mapKey = kind === 'object' ? 'objects' : 'fields';
  const map = { ...((def[mapKey] as Record<string, Record<string, unknown>> | undefined) ?? {}) };
  const appEntry = (app[mapKey] as Record<string, Record<string, unknown>> | undefined)?.[target];
  const entry = { ...(map[target] ?? {}) };
  if (kind === 'field' && !isRecord(appEntry)) {
    entry[cell] = fieldValueIn(app, target, cell);
    const differs = PERMISSION_EXTENSION_FIELD_CELLS.some((c) => fieldCellValue(entry, c) !== fieldValueIn(app, target, c));
    if (differs) return { ...def, fields: { ...map, [target]: entry } };
    // The last entry gone: no `fields` map at all, as a set that never named one reads.
    const rest = withoutKey(map, target);
    if (Object.keys(rest).length > 0) return { ...def, fields: rest };
    const out = { ...def };
    delete out.fields;
    return out;
  }
  if (appEntry && appEntry[cell] !== undefined) entry[cell] = appEntry[cell];
  else delete entry[cell];
  const keepsSomething = appEntry !== undefined || Object.values(entry).some((v) => v === true || typeof v === 'string' || v === false);
  if (!appEntry && !keepsSomething) return { ...def, [mapKey]: withoutKey(map, target) };
  map[target] = entry;
  return { ...def, [mapKey]: map };
}

/** One object or field entry put back to the app's: the app's entry, or the entry taken out when the app has none. */
export function withRowRestored(def: SetDefinition, app: SetDefinition, kind: 'object' | 'field', target: string): SetDefinition {
  const mapKey = kind === 'object' ? 'objects' : 'fields';
  const map = { ...((def[mapKey] as Record<string, Record<string, unknown>> | undefined) ?? {}) };
  const appEntry = (app[mapKey] as Record<string, Record<string, unknown>> | undefined)?.[target];
  if (appEntry) map[target] = { ...appEntry };
  else delete map[target];
  return { ...def, [mapKey]: map };
}

// ─── Adjust-mode edits ─────────────────────────────────────────────────────

/**
 * One field's two cells set in an adjustment. Unlike an own set's editor,
 * which drops a row that restricts nothing, an entry the app carries is kept
 * with both cells written: the door refuses an edit that leaves out content the
 * app's set carries. An entry the app does not carry, set back to the object's
 * access (readable and editable), is taken out.
 */
export function withFieldCells(
  def: SetDefinition,
  app: SetDefinition,
  object: string,
  field: string,
  access: 'edit' | 'read' | 'none',
): SetDefinition {
  const key = `${object}.${field}`;
  const fields = { ...(def.fields ?? {}) };
  const appHas = isRecord(app.fields) && isRecord(app.fields[key]);
  if (access === 'edit' && !appHas) {
    delete fields[key];
    return { ...def, fields };
  }
  fields[key] = { ...(fields[key] ?? {}), readable: access !== 'none', editable: access === 'edit' };
  return { ...def, fields };
}

/** Whether the app's set carries this field entry. */
export function appCarriesField(app: SetDefinition, object: string, field: string): boolean {
  return isRecord(app.fields) && isRecord(app.fields[`${object}.${field}`]);
}

/** Whether the app sets this record scope (a scope the app sets can be changed, not taken off). */
export function appSetsScope(app: SetDefinition, object: string, key: 'readScope' | 'writeScope'): boolean {
  const entry = isRecord(app.objects) ? app.objects[object] : undefined;
  return isRecord(entry) && typeof entry[key] === 'string';
}

/** Whether the app's set names this app's visibility (an adjustment changes it, never leaves it out). */
export function appNamesTab(app: SetDefinition, tab: string): boolean {
  return isRecord(app.tabPermissions) && typeof app.tabPermissions[tab] === 'string';
}

/**
 * The record depths a scope select offers in an adjustment (risk R12). Without
 * the enterprise hierarchy resolver the hierarchy depths (本人及下属 / 本部门 /
 * 本部门及下级) are evaluated as owner-only, and the adjustment door refuses
 * them. Discovery's `capabilities.hierarchyScopes` says whether this
 * deployment mounts it (`useHierarchyScopesEnforced`, the object tab's read).
 * `hierarchyEnforced: true` lists every depth. Otherwise — the key `false`,
 * absent or unreadable, or not yet answered — the select offers only the
 * depths every build enforces, and keeps the depth already in force so a
 * save never rewrites it silently. ⛔ Never offer a hierarchy depth the
 * server has not said is enforced, unless it is already the cell's value.
 */
export const ENFORCED_SCOPES: readonly RecordScope[] = ['own', 'company', 'org'];

export function scopeChoicesOf(current: unknown, hierarchyEnforced = false): RecordScope[] {
  if (hierarchyEnforced) return [...RECORD_SCOPES];
  const out: RecordScope[] = [...ENFORCED_SCOPES];
  if (typeof current === 'string' && !out.includes(current as RecordScope)) out.splice(1, 0, current as RecordScope);
  return out;
}

// ─── The list's supplemental set (objectstack#41800) ───────────────────────

const SUPPLEMENTAL = /^position_(.+)_extra$/;

/**
 * The position a supplemental set 「〈岗位〉· 补充权限」 belongs to, when the set
 * is one: named `position_<position>_extra`, in the organization's own
 * customization package, and listed among the sets that position's adjustment
 * added. `null` otherwise.
 */
export function supplementalPositionOf(
  set: ServedPermissionSetUsage,
  positionAdds: (position: string) => readonly string[] | null,
  organizationPackageId: string,
): string | null {
  const m = SUPPLEMENTAL.exec(set.name);
  if (!m) return null;
  if (set._packageId !== organizationPackageId) return null;
  const adds = positionAdds(m[1]);
  return adds && adds.includes(set.name) ? m[1] : null;
}

// ─── The change log (「调整记录」) ──────────────────────────────────────────

/** One changed cell with the value in force before and after, as the save dialog lists it. */
export interface LoggedCellChange {
  kind: AdjustmentCellKind;
  target: string;
  cell?: string;
  from: unknown;
  to: unknown;
  /** The change gives the holders more (printed 「放宽」 in bold). */
  widened: boolean;
}

/** The four maps of a `permission_extension` row (`PermissionExtensionSchema`), as a version stores them. */
export interface ExtensionCells {
  objects?: Record<string, Record<string, unknown>>;
  fields?: Record<string, Record<string, unknown>>;
  systemPermissions?: { add?: string[]; remove?: string[] };
  tabPermissions?: Record<string, string>;
}

const SCOPE_RANK: Record<string, number> = { own: 0, own_and_reports: 1, unit: 2, unit_and_below: 3, company: 4, org: 5 };
const TAB_RANK: Record<string, number> = { hidden: 0, default_off: 1, visible: 2, default_on: 3 };

/** Whether `to` gives more than `from` for this cell — the log's reading, for print only (the door judges saves). */
function widens(kind: AdjustmentCellKind, cell: string | undefined, from: unknown, to: unknown): boolean {
  if (kind === 'tab') return typeof from === 'string' && typeof to === 'string' && (TAB_RANK[to] ?? -1) > (TAB_RANK[from] ?? -1);
  if (cell && SCOPE_CELLS.has(cell)) {
    if (typeof from !== 'string' || typeof to !== 'string') return false;
    // `company` goes by the record's company, a unit scope by its owner: neither covers the other, so a change widens.
    return (SCOPE_RANK[to] ?? -1) > (SCOPE_RANK[from] ?? -1) || (from === 'company' && to !== 'company' && to !== 'own');
  }
  return from !== true && to === true;
}

/**
 * A changed cell of the log: what the two stored rows say of it, and nothing
 * the app's set of today says. An app upgrade changes that set, never the
 * rows, so an entry reads the same after every upgrade.
 */
export interface LoggedRowChange extends LoggedCellChange {
  /** The rows do not say the value before: only the value set is printed, and `widened` is `false`. */
  fromUnknown?: true;
  /** The cell left the row and follows the app's set from then on; its value then is not stored, so `widened` is `false`. */
  toApp?: true;
}

/**
 * The cells one saved version changed, from the two stored rows beside it
 * (the version before, `null` when the set was the app's). ⛔ It never takes
 * the app's set: the page has only the installed version's, which is not the
 * one an older entry was saved against. Per cell:
 *
 *  - both rows carry it: the two stored values;
 *  - only the version carries it: the save set it. The adjustment door stores
 *    a cell that differs from the app's value at the save and keeps the ones
 *    stored before (`derivePermissionSetAdjustment` and `keepStoredCells`,
 *    `@objectstack/core`, ADR-0168 D2), so for an object bit or a system
 *    function the value before was the other one. Not said (`fromUnknown`)
 *    for a record scope or an app's visibility, which have more than two
 *    values; for a field, whose entry can spell a cell the save left as it
 *    was; for a closed bit in a version that carries a `'*'` entry, since the
 *    door also stores a `false` against what the edited `'*'` gives; and for a
 *    version the door did not save (`savedByDoor`);
 *  - only the version before carries it: it follows the app again (`toApp`).
 *
 * Print only: the stored rows are the server's, and nothing here is written back.
 */
export function loggedCellChanges(
  before: ExtensionCells | null,
  after: ExtensionCells | null,
  { savedByDoor = true }: { savedByDoor?: boolean } = {},
): LoggedRowChange[] {
  const out: LoggedRowChange[] = [];
  /** `from` / `to` are the stored values, `undefined` where the row does not carry the cell. */
  const push = (kind: AdjustmentCellKind, target: string, cell: string | undefined, from: unknown, to: unknown, provesOpposite: boolean) => {
    if (from === to) return;
    const address = { kind, target, ...(cell ? { cell } : {}) };
    if (to === undefined) out.push({ ...address, from, to, widened: false, toApp: true });
    else if (from !== undefined) out.push({ ...address, from, to, widened: widens(kind, cell, from, to) });
    else if (provesOpposite && savedByDoor) out.push({ ...address, from: !to, to, widened: widens(kind, cell, !to, to) });
    else out.push({ ...address, from, to, widened: false, fromUnknown: true });
  };
  const stored = (
    row: Record<string, Record<string, unknown>>,
    target: string,
    cell: string,
    read: (entry: Record<string, unknown>, cell: string) => unknown,
  ): unknown => (row[target]?.[cell] === undefined ? undefined : read(row[target], cell));

  const beforeObjects = recordOf(before?.objects);
  const afterObjects = recordOf(after?.objects);
  for (const object of new Set([...Object.keys(beforeObjects), ...Object.keys(afterObjects)])) {
    for (const cell of new Set([...Object.keys(beforeObjects[object] ?? {}), ...Object.keys(afterObjects[object] ?? {})])) {
      const from = stored(beforeObjects, object, cell, objectCellValue);
      const to = stored(afterObjects, object, cell, objectCellValue);
      const closedAgainstEvery = to === false && afterObjects['*'] !== undefined;
      push('object', object, cell, from, to, !SCOPE_CELLS.has(cell) && !closedAgainstEvery);
    }
  }
  const beforeFields = recordOf(before?.fields);
  const afterFields = recordOf(after?.fields);
  for (const key of new Set([...Object.keys(beforeFields), ...Object.keys(afterFields)])) {
    for (const cell of new Set([...Object.keys(beforeFields[key] ?? {}), ...Object.keys(afterFields[key] ?? {})])) {
      push('field', key, cell, stored(beforeFields, key, cell, fieldCellValue), stored(afterFields, key, cell, fieldCellValue), false);
    }
  }
  const held = (row: ExtensionCells | null, name: string): boolean | undefined => {
    if (row?.systemPermissions?.remove?.includes(name)) return false;
    return row?.systemPermissions?.add?.includes(name) ? true : undefined;
  };
  const named = new Set([before, after].flatMap((row) => [...(row?.systemPermissions?.add ?? []), ...(row?.systemPermissions?.remove ?? [])]));
  for (const name of named) push('systemPermission', name, undefined, held(before, name), held(after, name), true);
  const beforeTabs = isRecord(before?.tabPermissions) ? before!.tabPermissions! : {};
  const afterTabs = isRecord(after?.tabPermissions) ? after!.tabPermissions! : {};
  for (const tab of new Set([...Object.keys(beforeTabs), ...Object.keys(afterTabs)])) {
    push('tab', tab, undefined, beforeTabs[tab], afterTabs[tab], false);
  }
  return out;
}

/**
 * The two rows beside a version, from the server's top-level comparison of
 * them (`GET /meta/permission_extension/:name/diff`): each of the four maps
 * the comparison names, on each side. A map it does not name is the same on
 * both sides and changed nothing.
 */
export function rowsOfDiff(diff: unknown): { before: ExtensionCells; after: ExtensionCells } {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const keys = new Set<string>(ADJUSTABLE_KEYS);
  const d = isRecord(diff) ? diff : {};
  for (const e of Array.isArray(d.added) ? d.added : []) if (isRecord(e) && keys.has(String(e.path))) after[String(e.path)] = e.value;
  for (const e of Array.isArray(d.removed) ? d.removed : []) if (isRecord(e) && keys.has(String(e.path))) before[String(e.path)] = e.value;
  for (const e of Array.isArray(d.changed) ? d.changed : []) {
    if (!isRecord(e) || !keys.has(String(e.path))) continue;
    before[String(e.path)] = e.from;
    after[String(e.path)] = e.to;
  }
  return { before: before as ExtensionCells, after: after as ExtensionCells };
}

/** One cell's value in a definition, read the way a permission set reads it. */
export function cellValueIn(def: SetDefinition, kind: AdjustmentCellKind, target: string, cell?: string): unknown {
  if (kind === 'systemPermission') return systemPermissionsIn(def).has(target);
  if (kind === 'tab') return isRecord(def.tabPermissions) ? def.tabPermissions[target] : undefined;
  if (kind === 'field') return fieldValueIn(def, target, cell ?? 'readable');
  return objectCellValue(recordOf(def.objects)[target], cell ?? 'allowRead');
}

/**
 * The cells an unsaved edit changes against the set in force, for the save
 * dialog's list (print only: which of them widen is the door's answer, and the
 * row a save stores is the server's).
 */
export function changedCellsBetween(before: SetDefinition, after: SetDefinition): LoggedCellChange[] {
  const keys = new Map<string, { kind: AdjustmentCellKind; target: string; cell?: string }>();
  const parse = (key: string) => {
    const [kind, ...rest] = key.split(':');
    if (kind === 'systemPermission' || kind === 'tab') return { kind: kind as AdjustmentCellKind, target: rest.join(':') };
    const cell = rest.pop();
    return { kind: kind as AdjustmentCellKind, target: rest.join(':'), ...(cell ? { cell } : {}) };
  };
  for (const key of [...marksFromEdit(before, after).keys(), ...marksFromEdit(after, before).keys()]) keys.set(key, parse(key));
  const out: LoggedCellChange[] = [];
  for (const { kind, target, cell } of keys.values()) {
    const from = cellValueIn(before, kind, target, cell);
    const to = cellValueIn(after, kind, target, cell);
    if (from === to) continue;
    out.push({ kind, target, ...(cell ? { cell } : {}), from, to, widened: widens(kind, cell, from, to) });
  }
  return out;
}

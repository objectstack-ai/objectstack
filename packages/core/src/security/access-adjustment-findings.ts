// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2, D4 decisions 2, 3 and 7] What an app upgrade does to the
 * customer's access adjustments — THE one classification the package upgrade
 * plan (`planPackageUpgrade`, `@objectstack/objectql`, before the upgrade) and
 * the access upgrade boot report (`access-upgrade-report.ts`,
 * `@objectstack/plugin-security`, after it) both read. The two packages share
 * no dependency edge, so the rule lives here, once.
 *
 * ## What it reads
 *
 * The three adjustment rows of an app's paired `.custom` package (ADR-0168
 * D3), as the engine registry holds them ({@link readAccessAdjustmentRows}):
 * an `object_extension` that writes `sharingModel`, a `position_extension`
 * and a `permission_extension`. Each is compared with ONE version of the app,
 * read off a package body ({@link appAccessSideOf}): the plan hands it the
 * incoming body, the boot report the body the registry installed. A field cell
 * is judged against the object as it is served, so beside that body each
 * version carries the fields the object holds from elsewhere: a field a
 * customer added, another package's, the environment's own definition of the
 * object (`fieldsBesideApp`, `access-adjustment-fields.ts`), and the columns
 * the platform adds to it. So the plan computed before an upgrade and the boot
 * report after it give the same findings. The plan also hands the installed
 * body as the previous version, which only it has:
 * {@link AccessAdjustmentFinding.appValueBefore} and the `vendor_added_set`
 * class come from it.
 *
 * ## The classes, in the order they are listed
 *
 *  1. `orphan_tightening_lost` — the row's target is gone from the app, the
 *     cell withheld something, and the evidence says the target may live on
 *     under another name: the tightening no longer takes effect (risk R4).
 *  2. `in_force_wider_than_app` — the customer's value is in force and grants
 *     more than the app's value (risk R2: an app tightening does not reach it).
 *  3. `unreadable` — the row cannot be read, or composes into a set its own
 *     shape check refuses: the target grants nothing (D4.7).
 *  4. `in_force_narrower_than_app` — in force, and grants less than the app's.
 *  5. `equal_to_app` — the customer's value is now the app's: cleanable, and
 *     never cleaned by an upgrade (a later version may change the app's value
 *     again, design §2.1 consequence 1).
 *  6. `orphan_harmless` — the target is gone and nothing it withheld comes
 *     back: the adjustment no longer has any effect. A field is gone when
 *     neither the app's version nor anything beside it carries it; where what
 *     is beside it could not be read, no field is taken for gone (one case of
 *     class 1 apart: the rename evidence, below).
 *  7. `vendor_added_set` — information: the app added a set to a position the
 *     customer adjusted, and it is in force (decision 2).
 *
 * The first two are the fail-open classes: they come first, and
 * {@link AccessAdjustmentFinding.requiresAcknowledgement} marks them.
 *
 * ## An object of the pair's own (objectstack#47920)
 *
 * A permission cell on an object the pair itself created, or on a field of
 * one, adjusts nothing of the app: a caller that hands
 * {@link AccessAdjustmentSides.ownedByPair} gets no finding for it while the
 * app ships the set. Where the set is gone, the row is judged whole, like any
 * other (the set rename rule below). An object the version judged ships is the
 * app's, whoever owns it now: installing that version makes the app its owner.
 * The row still composes and parses whole: a row such a cell makes unreadable
 * closes the app's set, and is listed.
 *
 * ## The rename evidence (what tells "renamed" from "deleted")
 *
 *  - A field and a position declare their earlier names (`renamedFrom`). A
 *    cell on a field or position the app no longer ships is
 *    `orphan_tightening_lost` when a surviving field of the object, or a
 *    surviving position, declares the old name AND the cell withheld
 *    something (a field cell `false`; a position row that removes a set);
 *    otherwise `orphan_harmless`. With no declaration it was deleted:
 *    harmless. A field another package added and renamed is read the same way.
 *    A rename is evidence only where the old name is gone. While the object
 *    still carries a field of that name, the platform moves no values off it
 *    (`renamedFrom`, `field.zod.ts`), so its cells are judged on that field.
 *    Where what is beside the app could not be read, a rename the app itself
 *    declares may or may not have moved them: a closed cell is then
 *    `orphan_tightening_lost`, the class that asks for acknowledgement, and
 *    any other cell is judged as on a field that is there.
 *  - A permission set declares no earlier name, so nothing tells a deleted set
 *    from a renamed one. A `permission_extension` row whose set the app no
 *    longer ships is `orphan_tightening_lost` whenever any of its cells
 *    withholds (a `false` bit, a record scope, a field `false`, a removed
 *    feature permission, a hidden tab); otherwise `orphan_harmless`. The same
 *    rule judges a position's `removeSets` name the app no longer ships at
 *    all; a name the app still ships but no longer puts on the position is the
 *    app's own removal, and the customer's removal is harmless.
 *
 * ## What one upgrade changes
 *
 * The class says what a value is against one version, never whether this
 * upgrade made it so. {@link classifyAccessUpgradeAdjustments} answers that for
 * the upgrade plan and the install door: it judges the same rows against the
 * installed version too, and marks each finding that version already gave
 * ({@link AccessAdjustmentFinding.unchanged}). Every finding stays listed; only
 * a fail-open one the upgrade changes needs acknowledging (ruling 7882563871,
 * 「全部列出,只确认有变化的」).
 *
 * After the upgrade only the new version is installed, so that answer is read
 * back from what the install door recorded: {@link readAccessAdjustmentStanding}
 * puts it on the findings, for the findings door and the boot report alike, and
 * {@link isOwedAccessAdjustment} says which findings an administrator still has
 * to hear about.
 *
 * ## What it does not do
 *
 * It writes nothing and rewrites no row: the upgrade never cleans, migrates or
 * re-targets an adjustment. Every next step is the administrator's, in Setup.
 */

import {
  CUSTOM_SHARING_MODELS,
  extensionAccessKeys,
  isCustomSharingModel,
  defaultVisibilityReach,
  splitSharingModel,
  objectDefaultVisibilityUnavailability,
  resolveInjectedSystemColumns,
} from '@objectstack/spec/data';
import { PositionExtensionSchema } from '@objectstack/spec/identity';
import { customizationBasePackageId, customizationPackageId, isCustomizationPackage } from '@objectstack/spec/kernel';
import { PermissionExtensionSchema, type PermissionExtensionParsed } from '@objectstack/spec/security';
import { resolveStackCollection } from '../stack-collections.js';
import type { FieldsBesideApp } from './access-adjustment-fields.js';
import { composePermissionSetDefinition, PERMISSION_EXTENSION_TYPE } from './permission-set-adjustment.js';
import { fieldValuesIn, recordScopeGivesMore } from './permission-set-adjustment-diff.js';
import { declaredPositionSetNames, POSITION_EXTENSION_TYPE } from './position-granted-sets.js';

/** The metadata type of an object extension (the row that carries `sharingModel`). */
export const OBJECT_EXTENSION_TYPE = 'object_extension' as const;

/** The classes, in the order a plan and a report list them (module doc). */
export const ACCESS_ADJUSTMENT_CLASSES = [
  'orphan_tightening_lost',
  'in_force_wider_than_app',
  'unreadable',
  'in_force_narrower_than_app',
  'equal_to_app',
  'orphan_harmless',
  'vendor_added_set',
] as const;
export type AccessAdjustmentClass = (typeof ACCESS_ADJUSTMENT_CLASSES)[number];

/** The fail-open classes: listed first, and an upgrade asks for their acknowledgement. */
export const ACKNOWLEDGED_ACCESS_ADJUSTMENT_CLASSES: readonly AccessAdjustmentClass[] = ['orphan_tightening_lost', 'in_force_wider_than_app'];

export type AccessAdjustmentRowType = typeof OBJECT_EXTENSION_TYPE | typeof POSITION_EXTENSION_TYPE | typeof PERMISSION_EXTENSION_TYPE;

/** One adjustment row of an app's pair, as the registry holds it. */
export interface AccessAdjustmentRow {
  readonly type: AccessAdjustmentRowType;
  /** The object, position or permission set the row is filed under. */
  readonly name: string;
  /** The app package the pair adjusts. */
  readonly base: string;
  /** The pair that wrote it (`<base>.custom`). */
  readonly pair: string;
  /** The row's body without its `name` and `_` envelope; `undefined` when the stored body is not an object. */
  readonly body: Readonly<Record<string, unknown>> | undefined;
}

/** One finding: a cell (or a whole row) of an adjustment, classified. */
export interface AccessAdjustmentFinding {
  readonly class: AccessAdjustmentClass;
  readonly type: AccessAdjustmentRowType;
  /** The object, position or permission set the row is filed under. */
  readonly name: string;
  /** The app package. */
  readonly package: string;
  /**
   * The cell, as the row names it: `sharingModel`; `objects.<object>.<cell>`;
   * `fields.<object.field>.<readable|editable>`; `systemPermissions.<name>`;
   * `tabPermissions.<app>`; `addSets.<set>`; `removeSets.<set>`. Absent for a
   * finding about the whole row.
   */
  readonly cell?: string;
  /** The customer's value of the cell. */
  readonly value?: unknown;
  /**
   * The app's value of the cell in the version compared. For a cell on an
   * object or a field the app's set does not name: what the set gives there
   * without the cell.
   */
  readonly appValue?: unknown;
  /** The plan only: the app's value in the installed version, when it differs. */
  readonly appValueBefore?: unknown;
  /** An orphan: what the app no longer ships (an object, field, position or set name). */
  readonly missing?: string;
  /** An orphan with a declared rename: the name it lives on under. */
  readonly renamedTo?: string;
  /**
   * `unreadable`: why. An `object_extension` orphan on an object the app still
   * ships: why the object takes no default visibility from an adjustment
   * (`objectDefaultVisibilityUnavailability`, `@objectstack/spec/data`).
   */
  readonly reason?: string;
  /** `vendor_added_set`: the set the app added. */
  readonly set?: string;
  /** A fail-open class (module doc). */
  readonly requiresAcknowledgement: boolean;
  /**
   * The upgrade that brought the version compared left this finding as the
   * version before it gave it: same class, same values. Set by
   * {@link classifyAccessUpgradeAdjustments}, and by the findings door from the
   * install door's record. Absent: changed, new, or not known.
   */
  readonly unchanged?: true;
}

type Bag = Record<string, unknown>;
const isBag = (value: unknown): value is Bag => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One version of an app, as the classification reads it. */
export interface AppAccessSide {
  /** Object name → its declaration (`fields`, `sharingModel`). */
  readonly objects: ReadonlyMap<string, Bag>;
  /** Position name → its declaration (`permissionSets`, `renamedFrom`). */
  readonly positions: ReadonlyMap<string, Bag>;
  /** Permission set name → its definition. */
  readonly permissionSets: ReadonlyMap<string, Bag>;
  /** The fields each object carries beside this version of the app (`fieldsBesideApp`). Absent: not read, as an `undefined` answer. */
  readonly fieldsBeside?: FieldsBesideApp;
}

function byName(items: unknown[]): Map<string, Bag> {
  const out = new Map<string, Bag>();
  for (const item of items) {
    if (isBag(item) && typeof item.name === 'string' && item.name !== '' && !out.has(item.name)) out.set(item.name, item);
  }
  return out;
}

/** `objects` as an array, or a record keyed by name (the two forms a body carries). */
function objectList(body: unknown): unknown[] {
  const listed = resolveStackCollection(body, 'objects');
  if (listed.length > 0) return listed;
  const record = isBag(body) ? body.objects : undefined;
  if (!isBag(record)) return [];
  return Object.entries(record).map(([name, def]) => (isBag(def) ? { name, ...def } : def));
}

/**
 * The bodies an app's items are read from: its own, and each nested
 * `plugins[]` entry's. The registry files a nested plugin's objects, positions
 * and permission sets under the app itself (ObjectQL's `registerPlugin`).
 */
function itemBodies(body: unknown): unknown[] {
  return [body, ...(isBag(body) && Array.isArray(body.plugins) ? body.plugins.filter(isBag) : [])];
}

/**
 * One app version read off a package body (a manifest, an artifact's package
 * body), with what its objects carry beside it. A caller that reads field
 * cells hands `fieldsBesideApp` (`access-adjustment-fields.ts`); without it
 * nothing beside the app was read, so no field cell is taken for an orphan but
 * a closed one on a field the app declares as renamed (module doc).
 */
export function appAccessSideOf(body: unknown, fieldsBeside?: FieldsBesideApp): AppAccessSide {
  const bodies = itemBodies(body);
  return {
    objects: byName(bodies.flatMap(objectList)),
    positions: byName(bodies.flatMap((from) => resolveStackCollection(from, 'positions'))),
    permissionSets: byName(bodies.flatMap((from) => resolveStackCollection(from, 'permissions'))),
    ...(fieldsBeside !== undefined ? { fieldsBeside } : {}),
  };
}

/** The registry reads {@link readAccessAdjustmentRows} and `fieldsBesideApp` make — ObjectQL's `SchemaRegistry` carries them. */
export interface AccessAdjustmentRegistry {
  listItems(type: string): readonly unknown[];
  getObjectExtensionsOf?(packageId: string): ReadonlyArray<Record<string, unknown>>;
  getAllPackages?(): ReadonlyArray<{ manifest?: unknown }>;
  isPackageDisabled?(packageId?: string): boolean;
  getPackage?(packageId: string): { manifest?: unknown } | undefined;
  /** The layers an object is served from: its owner's, each extension's, and the environment's overlay. */
  getObjectContributors?(object: string): ReadonlyArray<{ packageId?: string; ownership: string; definition?: unknown }>;
}

/** Does the package `pair` itself own `object`? */
export type ObjectOwnedByPair = (pair: string, object: string) => boolean;

/**
 * [objectstack#47920, #44913] THE reading of "an object of the pair's own": the
 * pair holds the object's `own` layer. An object of the app's, or of another
 * package's, that the pair extends is not one: the pair is then a layer of it.
 */
export function objectsOwnedByPair(registry: Pick<AccessAdjustmentRegistry, 'getObjectContributors'>): ObjectOwnedByPair {
  return (pair, object) =>
    (registry.getObjectContributors?.(object) ?? []).some((layer) => layer.ownership === 'own' && layer.packageId === pair);
}

function rowBody(item: Bag): Bag {
  const body: Bag = {};
  for (const [key, value] of Object.entries(item)) if (key !== 'name' && !key.startsWith('_')) body[key] = value;
  return body;
}

/**
 * The adjustment rows of the pairs of `bases` (every app with a pair when
 * `bases` is omitted), as the registry serves them: a disabled pair's rows are
 * not listed, so a disabled pair adjusts nothing. Only the pair's own rows: a
 * row another package wrote is not the customer's difference. An
 * `object_extension` counts only when it writes `sharingModel`.
 */
export function readAccessAdjustmentRows(registry: AccessAdjustmentRegistry, bases?: Iterable<string>): AccessAdjustmentRow[] {
  const wanted = bases === undefined ? undefined : new Set(bases);
  const out: AccessAdjustmentRow[] = [];
  const pairs = new Set<string>();
  for (const type of [POSITION_EXTENSION_TYPE, PERMISSION_EXTENSION_TYPE] as const) {
    for (const item of registry.listItems(type) ?? []) {
      if (!isBag(item) || typeof item.name !== 'string' || item.name === '') continue;
      const pair = item._packageId;
      const base = customizationBasePackageId(pair);
      if (base === null || (wanted && !wanted.has(base))) continue;
      pairs.add(pair as string);
      out.push({ type, name: item.name, base, pair: pair as string, body: item._unreadableBody === true ? undefined : rowBody(item) });
    }
  }
  if (typeof registry.getObjectExtensionsOf === 'function') {
    if (wanted) {
      for (const base of wanted) {
        const pair = customizationPackageId(base);
        if (pair.ok) pairs.add(pair.value);
      }
    }
    for (const pkg of registry.getAllPackages?.() ?? []) {
      const id = isBag(pkg.manifest) ? pkg.manifest.id : undefined;
      if (typeof id === 'string' && isCustomizationPackage(id)) pairs.add(id);
    }
    for (const pair of [...pairs].sort()) {
      const base = customizationBasePackageId(pair);
      if (base === null || (wanted && !wanted.has(base)) || registry.isPackageDisabled?.(pair) === true) continue;
      for (const extension of registry.getObjectExtensionsOf(pair) ?? []) {
        if (!isBag(extension) || typeof extension.extend !== 'string' || extensionAccessKeys(extension).length === 0) continue;
        out.push({ type: OBJECT_EXTENSION_TYPE, name: extension.extend, base, pair, body: rowBody(extension) });
      }
    }
  }
  return out;
}

// ── the cell orders ─────────────────────────────────────────────────────────

/** How far each default visibility reaches, for reading and for changing apart: the values have no one order. */
const SHARING_RANK = new Map<unknown, ReturnType<typeof defaultVisibilityReach>>(CUSTOM_SHARING_MODELS.map((model) => [model, defaultVisibilityReach(model)]));
/** Held sets merge a tab by rank, highest wins (`PermissionSetSchema.tabPermissions`). */
const TAB_RANK: Readonly<Record<string, number>> = { hidden: 0, default_off: 1, visible: 2, default_on: 3 };
const SCOPE_CELLS = new Set(['readScope', 'writeScope']);

/** `1`: the customer's value grants more; `-1`: less; `0`: the same. */
function compareGrant(value: unknown, appValue: unknown, rank?: Readonly<Record<string, number>>): number {
  if (value === appValue) return 0;
  if (rank) return Math.sign((rank[String(value)] ?? -1) - (rank[String(appValue)] ?? -1));
  return value === true ? 1 : appValue === true ? -1 : 0;
}

/** {@link compareGrant} for a default visibility: one that opens reading or changing further than the app's grants more. */
function compareVisibility(value: unknown, appValue: unknown): number {
  const own = SHARING_RANK.get(value) ?? SHARING_RANK.get('private')!;
  const app = SHARING_RANK.get(appValue) ?? SHARING_RANK.get('private')!;
  if (own.read > app.read || own.write > app.write) return 1;
  return own.read < app.read || own.write < app.write ? -1 : 0;
}

/** {@link compareGrant} for a record scope. */
function compareScope(value: unknown, appValue: unknown): number {
  if (value === appValue) return 0;
  return recordScopeGivesMore(String(appValue), String(value)) ? 1 : -1;
}

function scalarClass(order: number): AccessAdjustmentClass {
  return order > 0 ? 'in_force_wider_than_app' : order < 0 ? 'in_force_narrower_than_app' : 'equal_to_app';
}

/** `extension` without its cells on the objects `leftOut` names, and on their fields. */
function withoutObjects(extension: PermissionExtensionParsed, leftOut: (object: string) => boolean): PermissionExtensionParsed {
  const kept = <T>(cells: Record<string, T> | undefined, objectOf: (key: string) => string): Record<string, T> =>
    Object.fromEntries(Object.entries(cells ?? {}).filter(([key]) => !leftOut(objectOf(key))));
  return {
    ...extension,
    objects: kept(extension.objects, (key) => key),
    fields: kept(extension.fields, (key) => key.slice(0, key.indexOf('.'))),
  };
}

/** Does a parsed permission extension withhold anything (module doc, the set rename rule)? */
function withholds(extension: PermissionExtensionParsed): boolean {
  for (const cells of Object.values(extension.objects ?? {})) {
    for (const [cell, value] of Object.entries(cells as Bag)) if (value === false || (SCOPE_CELLS.has(cell) && value !== undefined)) return true;
  }
  for (const cells of Object.values(extension.fields ?? {})) {
    if (Object.values(cells as Bag).some((value) => value === false)) return true;
  }
  if ((extension.systemPermissions?.remove ?? []).length > 0) return true;
  return Object.values(extension.tabPermissions ?? {}).some((value) => value === 'hidden');
}

/** The one of `fields` that declares `field` an earlier key, if one does. */
function renamedField(fields: Iterable<readonly [string, unknown]>, field: string): string | undefined {
  for (const [key, def] of fields) {
    if (isBag(def) && Array.isArray(def.renamedFrom) && def.renamedFrom.includes(field)) return key;
  }
  return undefined;
}

/**
 * A field the app's version of an object it ships does not declare: whether
 * the object carries it all the same (from beside the app, or as a column the
 * platform adds), and, when it does not, the field it lives on under where a
 * rename is declared (module doc, the rename evidence). A field the app
 * declares, and one of an object the app does not ship, is served. Where what
 * is beside the app could not be read, a field counts as served, and
 * `renamed` names the field it may live on under by the app's own rename.
 */
function fieldStanding(side: AppAccessSide, objectName: string, field: string): { served: boolean; renamed?: string } {
  const object = side.objects.get(objectName);
  const declared = isBag(object?.fields) ? object.fields : {};
  if (object === undefined || Object.prototype.hasOwnProperty.call(declared, field)) return { served: true };
  const beside = side.fieldsBeside?.(objectName);
  if (beside?.has(field) || resolveInjectedSystemColumns(object).names.has(field)) return { served: true };
  const renamed = renamedField(Object.entries(declared), field);
  return beside === undefined ? { served: true, renamed } : { served: false, renamed: renamed ?? renamedField(beside, field) };
}

/** The position that declares `name` an earlier name, if one does. */
function renamedPosition(side: AppAccessSide, name: string): string | undefined {
  for (const [key, def] of side.positions) if (Array.isArray(def.renamedFrom) && def.renamedFrom.includes(name)) return key;
  return undefined;
}

/**
 * The app's value of one permission-set cell (unset bits grant nothing; an
 * unlisted field is readable, and editable where the object is). An object
 * the set does not name is answered by the set's `'*'` entry, so a `value`
 * that closes (a `false` bit, the `own` scope) is compared with what that
 * entry gives as the customer set it: in `inForce`, the set composed with the
 * row (the app's own where it does not compose). A `value` that grants is not: the evaluator withholds a plain `'*'`
 * entry from a private object, where the customer's entry is the only grant.
 */
function appPermissionCell(set: Bag | undefined, section: 'objects' | 'fields' | 'tabPermissions', target: string, cell: string, value: unknown, inForce: Bag | undefined): unknown {
  if (!set) return undefined;
  if (section === 'tabPermissions') return (isBag(set.tabPermissions) ? set.tabPermissions[target] : undefined) ?? 'visible';
  if (section === 'objects') {
    const objects = isBag(set.objects) ? set.objects : {};
    const wildcard = (isBag(inForce?.objects) ? inForce.objects : objects)['*'];
    const answers = isBag(objects[target]) || !(value === false || value === 'own') ? objects[target] : wildcard;
    const entry = isBag(answers) ? answers : undefined;
    if (SCOPE_CELLS.has(cell)) return entry?.[cell] ?? 'own';
    return entry?.[cell] === true;
  }
  const entry = isBag(set.fields) && isBag(set.fields[target]) ? set.fields[target] as Bag : undefined;
  if (entry) return cell === 'readable' ? entry.readable !== false : entry.editable === true;
  if (cell === 'readable') return true;
  const object = target.slice(0, target.indexOf('.'));
  return isBag(set.objects) && isBag(set.objects[object]) && (set.objects[object] as Bag).allowEdit === true;
}

// ── the classification ─────────────────────────────────────────────────────

/** The sides a classification compares each row with, per app package. */
export interface AccessAdjustmentSides {
  /** The app version the rows are judged against (the plan: incoming; the boot report: installed). */
  current(base: string): AppAccessSide | undefined;
  /** The plan only: the installed version, for `appValueBefore` and `vendor_added_set`. */
  previous?(base: string): AppAccessSide | undefined;
  /** {@link objectsOwnedByPair}: no finding for a permission cell on such an object (module doc). Absent: every cell is judged. */
  readonly ownedByPair?: ObjectOwnedByPair;
}

const finding = (f: Omit<AccessAdjustmentFinding, 'requiresAcknowledgement'>): AccessAdjustmentFinding => ({
  ...f,
  requiresAcknowledgement: ACKNOWLEDGED_ACCESS_ADJUSTMENT_CLASSES.includes(f.class),
});

const issueText = (issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }>): string => {
  const first = issues[0];
  return first ? `${first.path.map(String).join('.') || '(root)'}: ${first.message}` : 'does not parse';
};

function classifyObjectRow(row: AccessAdjustmentRow, side: AppAccessSide, previous: AppAccessSide | undefined, out: AccessAdjustmentFinding[]): void {
  const base = { type: row.type, name: row.name, package: row.base, cell: 'sharingModel' } as const;
  const value = row.body?.sharingModel;
  const object = side.objects.get(row.name);
  if (!object) {
    out.push(finding({ ...base, class: 'orphan_harmless', value, missing: row.name }));
    return;
  }
  if (!isCustomSharingModel(value)) {
    out.push(finding({ ...base, class: 'unreadable', value, reason: `sharingModel ${JSON.stringify(value)} is not one of ${CUSTOM_SHARING_MODELS.join(', ')}` }));
    return;
  }
  // The app made the object one that takes no default visibility from an
  // adjustment: the app's own model serves, and a value that withheld is lost.
  const unavailable = objectDefaultVisibilityUnavailability(object);
  if (unavailable !== undefined) {
    out.push(finding({
      ...base, class: splitSharingModel(value).bucket === 'public' ? 'orphan_harmless' : 'orphan_tightening_lost', value,
      ...(typeof object.sharingModel === 'string' ? { appValue: object.sharingModel } : {}), reason: unavailable,
    }));
    return;
  }
  const appValue = typeof object.sharingModel === 'string' ? object.sharingModel : 'private';
  const before = previous?.objects.get(row.name);
  const appValueBefore = before ? (typeof before.sharingModel === 'string' ? before.sharingModel : 'private') : undefined;
  out.push(finding({
    ...base, class: scalarClass(compareVisibility(value, appValue)), value, appValue,
    ...(appValueBefore !== undefined && appValueBefore !== appValue ? { appValueBefore } : {}),
  }));
}

function classifyPositionRow(row: AccessAdjustmentRow, side: AppAccessSide, previous: AppAccessSide | undefined, out: AccessAdjustmentFinding[]): void {
  const base = { type: row.type, name: row.name, package: row.base } as const;
  const parsed = row.body === undefined ? undefined : PositionExtensionSchema.safeParse(row.body);
  if (!parsed?.success || parsed.data.extend !== row.name) {
    const reason = !parsed ? '(root): the stored body is not an object'
      : !parsed.success ? issueText(parsed.error.issues) : `extend: names '${parsed.data.extend}', but the row is filed under '${row.name}'`;
    out.push(finding({ ...base, class: 'unreadable', reason }));
    return;
  }
  const removes = parsed.data.removeSets ?? [];
  const adds = parsed.data.addSets ?? [];
  const position = side.positions.get(row.name);
  if (!position) {
    const renamedTo = renamedPosition(side, row.name);
    out.push(finding({
      ...base, class: renamedTo !== undefined && removes.length > 0 ? 'orphan_tightening_lost' : 'orphan_harmless',
      missing: row.name, ...(renamedTo !== undefined ? { renamedTo } : {}),
    }));
    return;
  }
  const declared = declaredPositionSetNames(position);
  const prior = previous?.positions.get(row.name);
  const declaredBefore = prior ? declaredPositionSetNames(prior) : undefined;
  for (const set of removes) {
    const cell = `removeSets.${set}`;
    if (declared.includes(set)) {
      out.push(finding({ ...base, class: 'in_force_narrower_than_app', cell, value: false, appValue: true }));
    } else if (side.permissionSets.has(set)) {
      out.push(finding({ ...base, class: 'orphan_harmless', cell, value: false, appValue: false, missing: set }));
    } else {
      out.push(finding({ ...base, class: 'orphan_tightening_lost', cell, value: false, missing: set }));
    }
  }
  for (const entry of adds) {
    const cell = `addSets.${entry.name}`;
    const appValue = declared.includes(entry.name);
    out.push(finding({
      ...base, class: appValue ? 'equal_to_app' : 'in_force_wider_than_app', cell, value: true, appValue,
      ...(declaredBefore && declaredBefore.includes(entry.name) !== appValue ? { appValueBefore: !appValue } : {}),
    }));
  }
  // [decision 2] A set the app adds to an adjusted position arrives on its own: information.
  if (declaredBefore) {
    for (const set of declared) {
      if (!declaredBefore.includes(set) && !adds.some((a) => a.name === set)) out.push(finding({ ...base, class: 'vendor_added_set', set }));
    }
  }
}

function parsePermissionRow(row: AccessAdjustmentRow): { ok: true; extension: PermissionExtensionParsed } | { ok: false; reason: string } {
  if (row.body === undefined) return { ok: false, reason: '(root): the stored body is not an object' };
  const parsed = PermissionExtensionSchema.safeParse(row.body);
  if (!parsed.success) return { ok: false, reason: issueText(parsed.error.issues) };
  if (parsed.data.extend !== row.name) return { ok: false, reason: `extend: names '${parsed.data.extend}', but the row is filed under '${row.name}'` };
  if (parsed.data.package !== row.base) return { ok: false, reason: `package: names '${parsed.data.package}', but the set is shipped by '${row.base}'` };
  return { ok: true, extension: parsed.data };
}

function classifyPermissionRow(
  row: AccessAdjustmentRow, side: AppAccessSide, previous: AppAccessSide | undefined, ownedByPair: ObjectOwnedByPair | undefined, out: AccessAdjustmentFinding[],
): void {
  const base = { type: row.type, name: row.name, package: row.base } as const;
  const read = parsePermissionRow(row);
  if (!read.ok) {
    out.push(finding({ ...base, class: 'unreadable', reason: read.reason }));
    return;
  }
  const stored = read.extension;
  const ext = ownedByPair ? withoutObjects(stored, (object) => ownedByPair(row.pair, object) && !side.objects.has(object)) : stored;
  const set = side.permissionSets.get(row.name);
  if (!set) {
    out.push(finding({ ...base, class: withholds(stored) ? 'orphan_tightening_lost' : 'orphan_harmless', missing: row.name }));
    return;
  }
  // [D4.7, S35 case 3] A composition the set's own shape refuses closes the whole set.
  const composed = composePermissionSetDefinition(set, stored);
  if (!composed.ok) {
    out.push(finding({ ...base, class: 'unreadable', reason: composed.reason }));
    return;
  }
  const before = previous?.permissionSets.get(row.name);
  const composedBefore = before ? composePermissionSetDefinition(before, stored) : undefined;
  const setCell = (app: Bag | undefined, inForce: Bag | undefined, section: 'objects' | 'fields' | 'tabPermissions', target: string, cell: string, value: unknown): unknown => {
    const own = appPermissionCell(app, section, target, cell, value, inForce);
    if (section !== 'fields' || own !== value || !inForce || (isBag(app?.fields) && isBag(app.fields[target]))) return own;
    // Equal to the app's reading of a field its set does not name: the field
    // follows its object, so the cell changes nothing only where the object as
    // the customer set it gives the same.
    return fieldValuesIn({ fields: {}, objects: isBag(inForce.objects) ? inForce.objects : {} }, target)[cell as 'readable' | 'editable'];
  };
  const scalar = (section: 'objects' | 'fields' | 'tabPermissions', target: string, cell: string, value: unknown, compare: (value: unknown, appValue: unknown) => number) => {
    const appValue = setCell(set, composed.definition, section, target, cell, value);
    const appValueBefore = setCell(before, composedBefore?.ok ? composedBefore.definition : undefined, section, target, cell, value);
    out.push(finding({
      ...base, class: scalarClass(compare(value, appValue)), cell: `${section}.${target}${cell ? `.${cell}` : ''}`, value, appValue,
      ...(before && appValueBefore !== appValue ? { appValueBefore } : {}),
    }));
  };
  for (const [object, cells] of Object.entries(ext.objects ?? {})) {
    for (const [cell, value] of Object.entries(cells as Bag)) {
      if (value !== undefined) scalar('objects', object, cell, value, SCOPE_CELLS.has(cell) ? compareScope : compareGrant);
    }
  }
  for (const [key, cells] of Object.entries(ext.fields ?? {})) {
    const dot = key.indexOf('.');
    const objectName = key.slice(0, dot);
    const field = key.slice(dot + 1);
    const { renamed, served } = fieldStanding(side, objectName, field);
    for (const [cell, value] of Object.entries(cells as Bag)) {
      if (value === undefined) continue;
      // Served, unless the object could not be read and a rename may have taken a closed cell's field away.
      if (served && !(renamed !== undefined && value === false)) {
        scalar('fields', key, cell, value, compareGrant);
        continue;
      }
      out.push(finding({
        ...base, class: renamed !== undefined && value === false ? 'orphan_tightening_lost' : 'orphan_harmless',
        cell: `fields.${key}.${cell}`, value, missing: key, ...(renamed !== undefined ? { renamedTo: `${objectName}.${renamed}` } : {}),
      }));
    }
  }
  const appSystem = new Set((Array.isArray(set.systemPermissions) ? set.systemPermissions : []).filter((n): n is string => typeof n === 'string'));
  for (const name of ext.systemPermissions?.add ?? []) {
    out.push(finding({ ...base, class: appSystem.has(name) ? 'equal_to_app' : 'in_force_wider_than_app', cell: `systemPermissions.${name}`, value: true, appValue: appSystem.has(name) }));
  }
  for (const name of ext.systemPermissions?.remove ?? []) {
    out.push(finding({ ...base, class: appSystem.has(name) ? 'in_force_narrower_than_app' : 'equal_to_app', cell: `systemPermissions.${name}`, value: false, appValue: appSystem.has(name) }));
  }
  for (const [app, value] of Object.entries(ext.tabPermissions ?? {})) scalar('tabPermissions', app, '', value, (next, was) => compareGrant(next, was, TAB_RANK));
}

const CLASS_ORDER = new Map<AccessAdjustmentClass, number>(ACCESS_ADJUSTMENT_CLASSES.map((c, i) => [c, i]));
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The listing order: the class, then the row type, name, and cell. */
export function compareAccessAdjustmentFindings(a: AccessAdjustmentFinding, b: AccessAdjustmentFinding): number {
  return (CLASS_ORDER.get(a.class)! - CLASS_ORDER.get(b.class)!)
    || text(a.package).localeCompare(text(b.package))
    || a.type.localeCompare(b.type)
    || a.name.localeCompare(b.name)
    || text(a.cell).localeCompare(text(b.cell))
    || text(a.set).localeCompare(text(b.set));
}

/**
 * Classify every row against its app (module doc), in listing order. A row
 * whose app {@link AccessAdjustmentSides.current} answers no side for is
 * judged against an empty app: every target is gone.
 */
export function classifyAccessAdjustments(rows: readonly AccessAdjustmentRow[], sides: AccessAdjustmentSides): AccessAdjustmentFinding[] {
  const empty = appAccessSideOf(undefined);
  const out: AccessAdjustmentFinding[] = [];
  // Each app's sides are read once, however many rows its pair holds.
  const read = new Map<string, { side: AppAccessSide; previous: AppAccessSide | undefined }>();
  for (const row of rows) {
    if (!read.has(row.base)) read.set(row.base, { side: sides.current(row.base) ?? empty, previous: sides.previous?.(row.base) });
    const { side, previous } = read.get(row.base)!;
    if (row.type === OBJECT_EXTENSION_TYPE) classifyObjectRow(row, side, previous, out);
    else if (row.type === POSITION_EXTENSION_TYPE) classifyPositionRow(row, side, previous, out);
    else classifyPermissionRow(row, side, previous, sides.ownedByPair, out);
  }
  return out.sort(compareAccessAdjustmentFindings);
}

// ── what one upgrade changes ───────────────────────────────────────────────

/** What identifies a finding across two versions: the cell of the row. */
const findingIdentity = (f: AccessAdjustmentFinding): string => JSON.stringify([f.package, f.type, f.name, f.cell ?? null, f.set ?? null]);
/** What the finding says of it: its class and the values it was judged on. */
const findingJudgement = (f: AccessAdjustmentFinding): string =>
  JSON.stringify([f.class, f.value ?? null, f.appValue ?? null, f.missing ?? null, f.renamedTo ?? null, f.reason ?? null]);

/**
 * The findings of `incoming` (the rows judged against the incoming version)
 * that `installed` (the same rows judged against the installed version) holds
 * identically: same cell, same class, same values.
 */
function unchangedAccessAdjustments<T extends AccessAdjustmentFinding>(incoming: readonly T[], installed: readonly AccessAdjustmentFinding[]): Set<T> {
  const before = new Set(installed.map((f) => `${findingIdentity(f)}\u0000${findingJudgement(f)}`));
  return new Set(incoming.filter((f) => before.has(`${findingIdentity(f)}\u0000${findingJudgement(f)}`)));
}

/**
 * [ruling 7882563871] The fail-open findings of `incoming` this upgrade
 * changes: those `installed` holds no identical finding for — new at that
 * cell, or with another class or value. Every fail-open finding when there is
 * no installed version (`undefined`). Pure; in `incoming`'s order.
 */
export function accessAdjustmentsToAcknowledge<T extends AccessAdjustmentFinding>(
  incoming: readonly T[],
  installed: readonly AccessAdjustmentFinding[] | undefined,
): T[] {
  const unchanged = installed === undefined ? undefined : unchangedAccessAdjustments(incoming, installed);
  return incoming.filter((f) => f.requiresAcknowledgement && unchanged?.has(f) !== true);
}

/** The two versions an upgrade is judged between, per app package. */
export interface AccessUpgradeSides {
  /** The incoming version. */
  current(base: string): AppAccessSide | undefined;
  /** The installed version; `undefined` when nothing holds its body. */
  previous(base: string): AppAccessSide | undefined;
  /** As {@link AccessAdjustmentSides.ownedByPair}. */
  readonly ownedByPair?: ObjectOwnedByPair;
}

/**
 * {@link classifyAccessAdjustments} for one upgrade: every finding against the
 * incoming version, each the installed version already gave marked
 * `unchanged`. A row whose app has no installed version to compare is never
 * marked: nothing can be shown unchanged.
 */
export function classifyAccessUpgradeAdjustments(rows: readonly AccessAdjustmentRow[], sides: AccessUpgradeSides): AccessAdjustmentFinding[] {
  const findings = classifyAccessAdjustments(rows, sides);
  const compared = rows.filter((row) => sides.previous(row.base) !== undefined);
  // Both versions are judged over the same cells: one on an object the incoming version ships is the app's in both.
  const baseOf = new Map(compared.map((row) => [row.pair, row.base]));
  const ownedByPair: ObjectOwnedByPair = (pair, object) =>
    sides.ownedByPair?.(pair, object) === true && sides.current(baseOf.get(pair)!)?.objects.has(object) !== true;
  const unchanged = unchangedAccessAdjustments(findings, classifyAccessAdjustments(compared, { current: (base) => sides.previous(base), ownedByPair }));
  return findings.map((f) => (unchanged.has(f) ? { ...f, unchanged: true } : f));
}

// ── after the upgrade ──────────────────────────────────────────────────────

/** An adjusted cell an app's last upgrade left as it was, as the install door recorded it: the row's cell and the `basedOn` it had then. */
export interface UnchangedAdjustmentCell {
  readonly type: string;
  readonly name: string;
  readonly cell: string;
  readonly basedOn: string;
}

/** A finding with the `basedOn` of the row it was read from: the app version the row was last written or kept under. Absent when the row records none. */
export type AccessAdjustmentStanding = AccessAdjustmentFinding & { readonly basedOn?: string };

/**
 * `findings` (of `rows`), in their order, each with its row's `basedOn`, and
 * `unchanged` where `recorded` names its cell at that `basedOn`. A record made
 * before the row was last written marks nothing, and neither does an app with
 * no record.
 */
export function readAccessAdjustmentStanding(
  findings: readonly AccessAdjustmentFinding[],
  rows: readonly AccessAdjustmentRow[],
  recorded: (base: string) => readonly UnchangedAdjustmentCell[] | undefined,
): AccessAdjustmentStanding[] {
  const rowKey = (type: string, base: string, name: string): string => JSON.stringify([type, base, name]);
  const cellKey = (base: string, f: { type: string; name: string; cell?: string }, basedOn: string): string =>
    JSON.stringify([base, f.type, f.name, f.cell ?? null, basedOn]);
  const basedOnOf = new Map<string, string>();
  for (const row of rows) {
    const basedOn = row.body?.basedOn;
    if (typeof basedOn === 'string' && basedOn !== '') basedOnOf.set(rowKey(row.type, row.base, row.name), basedOn);
  }
  const unchanged = new Set<string>();
  for (const base of new Set(rows.map((row) => row.base))) {
    for (const cell of recorded(base) ?? []) unchanged.add(cellKey(base, cell, cell.basedOn));
  }
  return findings.map((f) => {
    const basedOn = basedOnOf.get(rowKey(f.type, f.package, f.name));
    if (basedOn === undefined) return f;
    return { ...f, basedOn, ...(unchanged.has(cellKey(f.package, f, basedOn)) ? { unchanged: true as const } : {}) };
  });
}

/**
 * Is the finding about a value the installed app takes? Saving or keeping its
 * row settles such a finding. An orphan and an unreadable row are not: a
 * tightening the row still holds and the app no longer takes stays lost
 * whatever version the row was last written on.
 */
function isAccessAdjustmentInForce(finding: AccessAdjustmentFinding): boolean {
  return finding.class === 'in_force_wider_than_app' || finding.class === 'in_force_narrower_than_app'
    || finding.class === 'equal_to_app' || finding.class === 'vendor_added_set';
}

/**
 * Is the administrator still to hear about this finding after an upgrade? Not
 * when the app's upgrades left the cell as it was, and not when it is about a
 * value in force ({@link isAccessAdjustmentInForce}) on a row written or kept
 * under the version installed now. Saving one cell stamps the whole row, so
 * the row's version alone settles no orphan and no unreadable row. A row that
 * records no `basedOn`, or an app whose installed version is not known, is
 * owed: what is not known is never taken for settled.
 */
export function isOwedAccessAdjustment(finding: AccessAdjustmentStanding, installedVersion: unknown): boolean {
  if (finding.unchanged) return false;
  return finding.basedOn === undefined || finding.basedOn !== installedVersion || !isAccessAdjustmentInForce(finding);
}

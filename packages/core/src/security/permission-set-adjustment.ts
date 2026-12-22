// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3, D4.7] The composition of an app's permission set with the
 * customer's difference (`permission_extension`) — what the security catalog
 * answers for the set wherever it answers one.
 *
 * ## The composition
 *
 * A permission set an app package ships carries every cell; the customer
 * changes some of them through ONE `permission_extension` item of the app's
 * paired `.custom` package, filed under the set's name (ADR-0168 D3). The
 * effective set, per cell (ADR-0168 D2): the extension's value where it names
 * the cell, the app's current value everywhere else —
 *
 *  - `objects.<object>.<bit or scope>` and `fields.<object.field>.<readable |
 *    editable>`: the extension's value over the app's entry (an object or a
 *    field the app does not carry gets an entry of the extension's cells);
 *  - `systemPermissions`: the app's list less `remove`, then `add`;
 *  - `tabPermissions.<app>`: the extension's value over the app's.
 *
 * Every other key — `name`, `label`, `isDefault`, `adminScope`,
 * `rowLevelSecurity`, the envelope, `_packageId` — is the app's, so the set's
 * address `(package, name)` is unchanged: grant rows
 * (`sys_user_permission_set.permission_set_package`) and the activation
 * ledger keep matching. A cell the customer did not write follows the app's
 * next version; a cell the customer wrote never does.
 *
 * ## Where (ADR-0168 D3.3)
 *
 * Only in the catalog read (`security-catalog.ts`,
 * `createSecurityCatalogReader`): `resolveReference` and `list` hand every
 * permission entry through {@link PermissionSetComposer.compose}, so a listing
 * and a read by name never disagree, and both authorization chains — the
 * resolve stage (`catalogSetBody`) and the enforcement stage (the security
 * plugin's `catalogSetLoader`) — see the composed set with no further change.
 * The `permission_extension` item doors call
 * {@link composePermissionSetDefinition} too, only to refuse a body whose
 * composition fails the set's own shape check before it is stored; they serve
 * nothing.
 *
 * ## The catalog definition identity rule (ADR-0168 R6)
 *
 * The composed definition is a NEW object, cached by the identity of (the
 * app's definition object, the extension row object): the same two objects
 * always answer the same composed object, and either one replaced by the
 * registry (an upgrade, a save, a delete) composes afresh. No position
 * definition is touched — the scope a position's set names resolve from
 * (`referenceCaller`'s `getArtifactItem` identity compare) reads positions
 * only, so it is unchanged.
 *
 * ## Who writes, and what is not a difference (ADR-0168 D3, D4.7)
 *
 *  - Only the pair of the set's package counts. A row another package wrote
 *    is not the customer's difference: it is skipped, and the boot report
 *    names it ({@link PermissionSetComposer.findings}).
 *  - A set no difference may target is never adjusted: a platform package's
 *    set (namespace `sys`, ADR-0168 D5 row 2), an environment-authored set,
 *    a set of a `.custom` package or of the organization customization
 *    package (the customer edits those directly). A row aimed at one is
 *    skipped and named, and closes nothing.
 *  - The pair's own row that does not parse as `PermissionExtensionSchema`
 *    (an unknown cell name included), that names another package or another
 *    set than its address, or whose composed cells fail the set's own shape
 *    check (edit without read, a record scope beside a super-user bit) is
 *    UNREADABLE (D4.7): the set grants NOTHING — never the app's value, which
 *    could widen. The closed set keeps the app's name, labels and address,
 *    the app's row policies, which no difference touches, and what the set
 *    denies: closing field rows and hidden tabs, what the row names included;
 *    nothing that grants ({@link closedPermissionSet}).
 */

import {
  FieldPermissionSchema,
  ObjectPermissionSchema,
  PermissionExtensionSchema,
  type PermissionExtensionParsed,
} from '@objectstack/spec/security';
import {
  customizationBasePackageId,
  customizationPackageId,
  isCustomizationPackage,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
} from '@objectstack/spec/kernel';
import { KERNEL_NAMESPACE, isPlatformRequestedBareName } from '@objectstack/metadata-core';
import type { PermissionSetAdjustmentSummary, PermissionSetCellSummary } from '@objectstack/spec/contracts';
import { AuthzStoreUnavailableError } from './authz-store-unavailable.js';
import { fieldPermissionVote } from './effective-object-permissions.js';

/** The metadata type of a permission extension (ADR-0168 D3.3). */
export const PERMISSION_EXTENSION_TYPE = 'permission_extension' as const;

/** The `_packageId` a row rehydrated from `sys_metadata` with no package carries: not a package. */
const OVERLAY_PROVENANCE_SENTINEL = 'sys_metadata';

type Definition = Record<string, unknown>;

/** The registry reads the composition makes — ObjectQL's `SchemaRegistry` carries them. */
export interface PermissionSetAdjustmentRegistry {
  listItems(type: string): readonly unknown[];
  getPackage?(id: string): { manifest?: unknown } | undefined;
}

/**
 * What the catalog says about a permission set it composed, beside the entry:
 * `adjusted` — the pair's difference applies; `unreadable` — the pair's row
 * cannot be read and the set grants nothing (D4.7).
 */
export interface PermissionSetAdjustment {
  readonly status: 'adjusted' | 'unreadable';
  /** The pair whose row was read. */
  readonly packageId: string;
  /** For `unreadable`: what failed, `<path>: <message>`. */
  readonly reason?: string;
  /** For `adjusted`: the difference as parsed. */
  readonly extension?: PermissionExtensionParsed;
  /** The app's own definition, as the catalog resolved it before composition. */
  readonly original: Readonly<Definition>;
}

/** One `permission_extension` row as the catalog reads it — the readable list the upgrade report and notices consume. */
export interface PermissionExtensionFinding {
  /** The set the row is filed under. */
  readonly permissionSet: string;
  /** The package that wrote the row (`null`: none). */
  readonly packageId: string | null;
  /**
   * `adjusted` — composed into the set; `unreadable` — the set grants nothing;
   * `skipped` — not the customer's difference (another package's row, or one
   * aimed at a set no difference may target); `orphan` — the pair's row names
   * a set its app no longer ships, and adjusts nothing.
   */
  readonly status: 'adjusted' | 'unreadable' | 'skipped' | 'orphan';
  readonly reason?: string;
}

const isRecord = (value: unknown): value is Definition =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const ownerOf = (definition: Readonly<Definition>): string | undefined => {
  const owner = definition._packageId;
  return typeof owner === 'string' && owner !== '' && owner !== OVERLAY_PROVENANCE_SENTINEL ? owner : undefined;
};

/**
 * [#41797 S38, for #41798's floor check] Is `name` a permission set a GUEST
 * door requests by its spelling? The public form doors' submit context
 * carries `permissions: ['guest_portal']` (`packages/rest/src/form-routes.ts`)
 * and reads that set's `fields`, with no caller package: the set an
 * anonymous visitor's write is judged by. It is recognised by the platform's
 * own list of names it requests bare (`PLATFORM_REQUESTED_BARE_NAMES_BY_TYPE`,
 * `@objectstack/metadata-core`), never by a second spelling here, so a new
 * guest-requested name joins both at once.
 *
 * An app may ship a set of that name, so its pair may adjust it; whether an
 * adjustment of it may widen what a guest reaches is the floor check's
 * question (ADR-0168 D5), not this read's.
 */
export function isGuestDoorRequestedPermissionSet(name: unknown): boolean {
  return typeof name === 'string' && isPlatformRequestedBareName('permission', name);
}

/**
 * The package whose pair may adjust a permission set held by `packageId`, or
 * `undefined` when no difference may target it (module doc): no package (the
 * environment's own set), a `.custom` package or the organization
 * customization package (the customer's own sets, edited directly), and a
 * platform package (namespace `sys`, ADR-0168 D5 row 2).
 */
export function adjustablePermissionSetOwner(
  registry: Partial<Pick<PermissionSetAdjustmentRegistry, 'getPackage'>> | undefined,
  packageId: string | null | undefined,
): string | undefined {
  if (typeof packageId !== 'string' || packageId === '' || packageId === OVERLAY_PROVENANCE_SENTINEL) return undefined;
  if (isCustomizationPackage(packageId) || packageId === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID) return undefined;
  let namespace: unknown;
  try {
    namespace = (registry?.getPackage?.(packageId)?.manifest as { namespace?: unknown } | undefined)?.namespace;
  } catch {
    namespace = undefined;
  }
  if (namespace === KERNEL_NAMESPACE) return undefined;
  return packageId;
}

/** The body of a stored or declared row with what the registry adds peeled off (its `name` and the `_` envelope). */
function rowBody(item: Readonly<Definition>): Definition {
  const body: Definition = {};
  for (const [key, value] of Object.entries(item)) {
    if (key === 'name' || key.startsWith('_')) continue;
    body[key] = value;
  }
  return body;
}

const firstIssue = (issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }>, prefix: string): string => {
  const first = issues[0];
  if (!first) return `${prefix}: does not parse`;
  const at = [prefix, ...first.path.map(String)].filter((p) => p !== '').join('.');
  return `${at || '(root)'}: ${first.message}`;
};

/** The verdict on the pair's row: the parsed difference, or why it cannot be read. */
function readOwnRow(
  row: Readonly<Definition>,
  setName: string,
  appPackageId: string,
): { ok: true; extension: PermissionExtensionParsed } | { ok: false; reason: string } {
  if (row._unreadableBody === true) return { ok: false, reason: '(root): the stored body is not an object' };
  const parsed = PermissionExtensionSchema.safeParse(rowBody(row));
  if (!parsed.success) return { ok: false, reason: firstIssue(parsed.error.issues, '') };
  if (parsed.data.extend !== setName) {
    return { ok: false, reason: `extend: names '${parsed.data.extend}', but the row is filed under '${setName}'` };
  }
  if (parsed.data.package !== appPackageId) {
    return { ok: false, reason: `package: names '${parsed.data.package}', but the set is shipped by '${appPackageId}'` };
  }
  return { ok: true, extension: parsed.data };
}

/**
 * Compose the app's definition with a parsed difference (module doc). The
 * composed cells are judged by the set's own shapes (`ObjectPermissionSchema`,
 * `FieldPermissionSchema`); a cell the difference makes contradictory is the
 * unreadable case, answered as `{ ok: false }`.
 */
export function composePermissionSetDefinition(
  app: Readonly<Definition>,
  extension: PermissionExtensionParsed,
): { ok: true; definition: Definition } | { ok: false; reason: string } {
  const composed: Definition = { ...app };
  if (extension.objects && Object.keys(extension.objects).length > 0) {
    const objects: Definition = { ...(isRecord(app.objects) ? app.objects : {}) };
    for (const [object, cells] of Object.entries(extension.objects)) {
      const entry = { ...(isRecord(objects[object]) ? objects[object] as Definition : {}), ...definedOnly(cells) };
      const judged = ObjectPermissionSchema.safeParse(entry);
      if (!judged.success) return { ok: false, reason: firstIssue(judged.error.issues, `objects.${object}`) };
      objects[object] = entry;
    }
    composed.objects = objects;
  }
  if (extension.fields && Object.keys(extension.fields).length > 0) {
    const fields: Definition = { ...(isRecord(app.fields) ? app.fields : {}) };
    for (const [field, cells] of Object.entries(extension.fields)) {
      const entry = { ...(isRecord(fields[field]) ? fields[field] as Definition : {}), ...definedOnly(cells) };
      const judged = FieldPermissionSchema.safeParse(entry);
      if (!judged.success) return { ok: false, reason: firstIssue(judged.error.issues, `fields.${field}`) };
      fields[field] = entry;
    }
    composed.fields = fields;
  }
  const add = extension.systemPermissions?.add ?? [];
  const remove = new Set(extension.systemPermissions?.remove ?? []);
  if (add.length > 0 || remove.size > 0) {
    const app_ = (Array.isArray(app.systemPermissions) ? app.systemPermissions : []).filter((n): n is string => typeof n === 'string');
    const kept = app_.filter((name) => !remove.has(name));
    for (const name of add) if (!kept.includes(name) && !remove.has(name)) kept.push(name);
    composed.systemPermissions = kept;
  }
  if (extension.tabPermissions && Object.keys(extension.tabPermissions).length > 0) {
    composed.tabPermissions = { ...(isRecord(app.tabPermissions) ? app.tabPermissions : {}), ...extension.tabPermissions };
  }
  return { ok: true, definition: composed };
}

/**
 * [ADR-0168 D3.3, scope 5] A composed catalog entry described for Setup: the
 * set in force and, per cell, its source — `app`, `adjusted` (the customer
 * changed the app's value, which is given) or `added` (the app has no such
 * cell). Read off the entry the catalog composed, never composed again.
 */
export function describePermissionSetAdjustment(
  entry: { readonly definition: Readonly<Definition>; readonly adjustment?: PermissionSetAdjustment } | undefined,
): PermissionSetAdjustmentSummary {
  const adjustment = entry?.adjustment;
  if (!entry || !adjustment) return { status: 'none', adjusted: false, cells: [] };
  if (adjustment.status === 'unreadable') {
    return {
      status: 'unreadable', adjusted: true, packageId: adjustment.packageId,
      ...(adjustment.reason ? { reason: adjustment.reason } : {}),
      composed: { objects: {} }, cells: [],
    };
  }
  const app = adjustment.original;
  const ext = adjustment.extension;
  const composed = entry.definition;
  const cells: PermissionSetCellSummary[] = [];
  const entries = (kind: 'object' | 'field', key: 'objects' | 'fields') => {
    const named = (isRecord(ext?.[key]) ? ext![key] : {}) as Record<string, Definition>;
    const appMap = (isRecord(app[key]) ? app[key] : {}) as Record<string, Definition>;
    for (const [target, cellsOf] of Object.entries(isRecord(composed[key]) ? composed[key] as Record<string, unknown> : {})) {
      if (!isRecord(cellsOf)) continue;
      for (const [cell, value] of Object.entries(cellsOf)) {
        const appEntry = isRecord(appMap[target]) ? appMap[target] : undefined;
        const inApp = appEntry !== undefined && Object.prototype.hasOwnProperty.call(appEntry, cell);
        const changed = isRecord(named[target]) && named[target][cell] !== undefined;
        cells.push({
          kind, target, cell, value,
          source: !changed ? 'app' : inApp ? 'adjusted' : 'added',
          ...(changed && inApp ? { appValue: appEntry![cell] } : {}),
        });
      }
    }
  };
  entries('object', 'objects');
  entries('field', 'fields');
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : []);
  const appSystem = strings(app.systemPermissions);
  const inForce = strings(composed.systemPermissions);
  for (const name of appSystem) {
    const kept = inForce.includes(name);
    cells.push({ kind: 'systemPermission', target: name, value: kept, source: kept ? 'app' : 'adjusted', ...(kept ? {} : { appValue: true }) });
  }
  for (const name of inForce) if (!appSystem.includes(name)) cells.push({ kind: 'systemPermission', target: name, value: true, source: 'added' });
  const appTabs = (isRecord(app.tabPermissions) ? app.tabPermissions : {}) as Definition;
  const namedTabs = (isRecord(ext?.tabPermissions) ? ext!.tabPermissions : {}) as Definition;
  for (const [target, value] of Object.entries(isRecord(composed.tabPermissions) ? composed.tabPermissions as Definition : {})) {
    const inApp = Object.prototype.hasOwnProperty.call(appTabs, target);
    const changed = namedTabs[target] !== undefined;
    cells.push({
      kind: 'tab', target, value,
      source: !changed ? 'app' : inApp ? 'adjusted' : 'added',
      ...(changed && inApp ? { appValue: appTabs[target] } : {}),
    });
  }
  const granting: NonNullable<PermissionSetAdjustmentSummary['composed']> = {
    objects: (isRecord(composed.objects) ? composed.objects : {}) as Record<string, Record<string, unknown>>,
  };
  if (isRecord(composed.fields)) granting.fields = composed.fields as Record<string, Record<string, unknown>>;
  if (Array.isArray(composed.systemPermissions)) granting.systemPermissions = inForce;
  if (isRecord(composed.tabPermissions)) granting.tabPermissions = composed.tabPermissions as Record<string, string>;
  return { status: 'adjusted', adjusted: true, packageId: adjustment.packageId, composed: granting, cells };
}

/** The cells a difference names with a value (an explicit `undefined` is no cell). */
function definedOnly(cells: Readonly<Record<string, unknown>>): Definition {
  const out: Definition = {};
  for (const [key, value] of Object.entries(cells)) if (value !== undefined) out[key] = value;
  return out;
}

/**
 * The names an unreadable row carries under `key`, or `undefined` when they
 * cannot be read: they count as read only when the row's `key` is present and
 * is a record. A row registered under the unreadable mark carries its names
 * beside the mark (`_unreadableFields`, `_unreadableTabs`, the metadata
 * protocol's), never cells.
 */
function namesOf(row: Readonly<Definition> | undefined, key: 'fields' | 'tabPermissions'): readonly string[] | undefined {
  if (row === undefined) return undefined;
  if (row._unreadableBody === true) {
    const names = key === 'fields' ? row._unreadableFields : row._unreadableTabs;
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : undefined;
  }
  const named = row[key];
  return isRecord(named) ? Object.keys(named) : undefined;
}

/**
 * [D4.7] The fields a closed set keeps a closing row for: every field the
 * app's set hides or locks (a row-conditioned entry is its lock, as every
 * reader that holds no row votes it) and every field the row names; when the
 * row's names cannot be read, every field the app's set names.
 */
function closedFieldNames(app: Readonly<Definition>, row: Readonly<Definition> | undefined): Set<string> {
  const appFields = isRecord(app.fields) ? app.fields : {};
  const named = namesOf(row, 'fields');
  if (named === undefined) return new Set(Object.keys(appFields));
  const closes = (entry: unknown): boolean => {
    if (!isRecord(entry)) return true;
    const vote = fieldPermissionVote(entry, 'unjudged');
    return vote === null || !vote.readable || !vote.editable;
  };
  return new Set([...Object.keys(appFields).filter((key) => closes(appFields[key])), ...named]);
}

/**
 * [D4.7] The set an unreadable difference (`row`) leaves: the app's name,
 * labels and address (so it still lists, and grant rows and the ledger still
 * match it), the app's row policies (`rowLevelSecurity`, which no difference
 * touches), what the set denies, and nothing that grants — no object,
 * feature, shown tab or delegated-administration scope.
 *
 * What it denies: a closing row, `{ readable: false, editable: false }`, for
 * each field of {@link closedFieldNames}, and `hidden` for each tab the app's
 * set hides and each tab the row names (when those names cannot be read, the
 * app's hidden tabs alone): a denial is kept as the row the field and tab
 * merges read. A closing row
 * never votes a bit open, a locked field's read included: the set grants
 * nothing. Another held set's own vote on the field still counts, as beside
 * any set.
 */
export function closedPermissionSet(app: Readonly<Definition>, row?: Readonly<Definition>): Definition {
  const closed: Definition = { objects: {} };
  for (const [key, value] of Object.entries(app)) {
    if (key === 'name' || key === 'label' || key === 'description' || key === 'packageId' || key === 'rowLevelSecurity'
      || key.startsWith('_')) {
      closed[key] = value;
    }
  }
  const fields = closedFieldNames(app, row);
  if (fields.size > 0) {
    closed.fields = Object.fromEntries([...fields].map((key) => [key, { readable: false, editable: false }]));
  }
  const appTabs = isRecord(app.tabPermissions) ? app.tabPermissions : {};
  const tabs = new Set([...Object.keys(appTabs).filter((key) => appTabs[key] === 'hidden'), ...(namesOf(row, 'tabPermissions') ?? [])]);
  if (tabs.size > 0) closed.tabPermissions = Object.fromEntries([...tabs].map((key) => [key, 'hidden']));
  return closed;
}

/** One composition, as the cache keeps it. */
interface Composed {
  readonly definition: Readonly<Definition>;
  readonly adjustment: PermissionSetAdjustment;
}

/** What {@link createPermissionSetComposer} answers. */
export interface PermissionSetComposer {
  /**
   * The definition the catalog serves for an app's set `definition` held by
   * `packageId`, and the adjustment beside it; `undefined` when the set
   * carries no difference (serve `definition` as it is). Cached by the
   * identity of (`definition`, the pair's row).
   *
   * Throws {@link AuthzStoreUnavailableError} when the registry cannot be
   * read: an outage is never "no difference".
   */
  compose(definition: Readonly<Definition>, packageId: string | undefined): Composed | undefined;
  /**
   * Every `permission_extension` row the registry holds, each with its
   * verdict — `shipped(packageId, name)` answers the app's definition of the
   * set, or `undefined` when the app no longer ships it (the catalog's own
   * package-scoped read). The boot report names the unreadable, skipped and
   * orphan rows.
   */
  findings(shipped: (packageId: string, name: string) => Readonly<Definition> | undefined): PermissionExtensionFinding[];
}

/** Build the composer over the engine registry (module doc). One per catalog reader. */
export function createPermissionSetComposer(registry: PermissionSetAdjustmentRegistry): PermissionSetComposer {
  const cache = new WeakMap<object, WeakMap<object, Composed>>();

  const rows = (): Definition[] => {
    let listed: readonly unknown[];
    try {
      listed = registry.listItems(PERMISSION_EXTENSION_TYPE) ?? [];
    } catch (error) {
      throw new AuthzStoreUnavailableError(`security catalog: registry (${PERMISSION_EXTENSION_TYPE})`, error);
    }
    return listed.filter(isRecord);
  };

  const compose = (definition: Readonly<Definition>, packageId: string | undefined): Composed | undefined => {
    const name = definition.name;
    if (typeof name !== 'string' || name === '') return undefined;
    const owner = adjustablePermissionSetOwner(registry, packageId ?? ownerOf(definition));
    if (owner === undefined) return undefined;
    const pair = customizationPackageId(owner);
    if (!pair.ok) return undefined;
    const own = rows().find((row) => row.name === name && ownerOf(row) === pair.value);
    if (own === undefined) return undefined;
    const byRow = cache.get(definition) ?? new WeakMap<object, Composed>();
    const cached = byRow.get(own);
    if (cached) return cached;
    let composed: Composed;
    const read = readOwnRow(own, name, owner);
    const result = read.ok ? composePermissionSetDefinition(definition, read.extension) : read;
    if (result.ok) {
      composed = {
        definition: result.definition,
        adjustment: { status: 'adjusted', packageId: pair.value, extension: (read as { extension: PermissionExtensionParsed }).extension, original: definition },
      };
    } else {
      composed = {
        definition: closedPermissionSet(definition, own),
        adjustment: { status: 'unreadable', packageId: pair.value, reason: result.reason, original: definition },
      };
    }
    byRow.set(own, composed);
    cache.set(definition, byRow);
    return composed;
  };

  const findings = (shipped: (packageId: string, name: string) => Readonly<Definition> | undefined): PermissionExtensionFinding[] => {
    const out: PermissionExtensionFinding[] = [];
    for (const row of rows()) {
      const name = typeof row.name === 'string' ? row.name : '';
      const writer = ownerOf(row) ?? null;
      const base = customizationBasePackageId(writer) ?? undefined;
      if (base === undefined) {
        out.push({ permissionSet: name, packageId: writer, status: 'skipped', reason: 'written by a package that is not an app\'s paired `.custom` package (ADR-0168 D3)' });
        continue;
      }
      if (adjustablePermissionSetOwner(registry, base) === undefined) {
        out.push({ permissionSet: name, packageId: writer, status: 'skipped', reason: 'aimed at a set no difference may target: a platform, environment or customer-authored set (ADR-0168 D5 row 2)' });
        continue;
      }
      const app = shipped(base, name);
      const composed = app ? compose(app, base) : undefined;
      if (!composed) {
        out.push({ permissionSet: name, packageId: writer, status: 'orphan', reason: `'${base}' ships no permission set '${name}', so the row adjusts nothing` });
        continue;
      }
      out.push(composed.adjustment.status === 'adjusted'
        ? { permissionSet: name, packageId: writer, status: 'adjusted' }
        : { permissionSet: name, packageId: writer, status: 'unreadable', reason: composed.adjustment.reason });
    }
    return out;
  };

  return { compose, findings };
}

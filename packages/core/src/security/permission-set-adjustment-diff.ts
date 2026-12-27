// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The save side of a permission-set adjustment: an
 * administrator's EDITED WHOLE SET, compared with the app's own set, gives
 * the sparse `permission_extension` row the catalog composes
 * (`permission-set-adjustment.ts`). The adjustment door
 * (`PUT /security/permission-sets/:name/adjustment`, `@objectstack/runtime`)
 * asks this module two things:
 *
 *  - {@link derivePermissionSetAdjustment} — the row, the cells that widen
 *    what the holders have now, and the refusals that are the request's
 *    fault. Pure: it reads only the three definitions it is handed;
 *  - {@link describePermissionSetHolders} — who holds the set, as the floor
 *    and the confirmation need it: the audiences it is bound to, a guest door
 *    that requests it by name, external members who hold it through a
 *    position, and the delegated administrators who may hand it out.
 *
 * ## The edited set is read as a permission set (ADR-0168 D2)
 *
 * Each object and field entry is the entry as the administrator wants it: a
 * cell left out is the permission set's own default (`false`; a field's
 * `readable: true`), exactly as a permission set reads. A cell is a
 * difference when its value differs from the app's own value read the same
 * way; a cell equal to the app's is dropped, so a row only ever holds what the
 * customer changed, and content equal to the app's whole set leaves no row.
 * What this module derives knows no stored row: a cell the row already holds
 * and the request leaves alone is kept by
 * `permission-set-adjustment-kept-cells.ts`, which the door asks next.
 *
 * A field the set does NOT name is read as authorization reads it: no row
 * restricts it, so it follows its object — readable where the set grants read
 * on the object, editable where it grants edit (`objectPermissionGrants`, the
 * object gate's fold; the set's own entry for the object, otherwise its `'*'`
 * entry). So on an object the app's set lets its holders edit, an unnamed
 * field made read-only is a difference (`editable: false` is stored), and one
 * sent readable and editable is none; on an object the set grants no read, an
 * unnamed field sent hidden is none, and one sent readable is a difference.
 *
 * An entry the app's set does not carry is also compared with what the edited
 * set would give without it, so that the set reads as the edit after the save:
 * an object entry stores `false` for a bit it closes that the set's `'*'`
 * entry gives, and a field entry stores a cell that its object, as edited,
 * gives otherwise. A field entry that is stored spells each cell whose default
 * is not what the edit says. The row comes from the app's set and the edit
 * alone, never from the set in force, so the same edit sent again gives the
 * same row.
 *
 * Content a row cannot say is refused rather than guessed: an entry the
 * app's set carries and the edit leaves out (an extension never takes an
 * entry away, so the request is told to untick its cells), and a record scope
 * the app sets and the edit leaves out (a scope can be changed, not taken
 * off).
 *
 * An entry the CUSTOMER added (the app's set carries none) is the row's, and
 * the edit may leave it out: the entry leaves the row, and what the set says
 * without it is judged like any other change — restoring the app's set is a
 * save too, and widens what it lifts.
 *
 * ## Widening is judged against the set in force
 *
 * A change widens when it gives the holders more than the set grants NOW —
 * the composed set the catalog serves, not the app's: restoring an app value
 * the customer had narrowed widens, and keeping a widening the customer
 * already confirmed does not. Per cell: a bit turned on; a record scope
 * deeper than the one in force under either of its two readings (below); a
 * field made readable or editable that the set in force does not leave
 * readable or editable — a field it does not name read as following its
 * object, as above, so an unnamed field sent editable on an object the set in
 * force lets its holders edit widens no edit cell; a feature permission held
 * that was not; a tab ranked higher (`hidden` < `default_off` < `visible` <
 * `default_on`, the merge rank).
 *
 * A first entry for a field the app's set does not declare (neither the app's
 * set nor the set in force carries an entry for it) that votes read is a
 * readable widening and needs confirmation. Every stored field entry votes
 * read unless it spells `readable: false`, so a first entry stored as
 * `{ editable: false }` counts; `from` is absent there (no such cell) unless
 * the set in force leaves the field unreadable (`from: false`).
 *
 * What the edit leaves out of the set in force widens too:
 *
 *  - a customer-added object entry dropped: the object falls back to the
 *    set's `'*'` entry, when it has one — each bit or scope that gives more;
 *  - a customer-added field entry dropped: the field follows the object grant
 *    again, so each of its cells the set in force holds `false` is lifted
 *    (`to` absent: no such cell); a first entry on a field the set did not
 *    declare counts as a read widening and needs confirmation;
 *  - a record scope dropped from an entry (`to` absent);
 *  - a customer-added tab dropped while it hides the app: an app no set names
 *    is shown (`/me/apps` hides only `hidden`).
 *
 * A record scope has two readings of "unset", and a change widens when it
 * gives more under either: a member's own reads take an unset scope as the
 * owner-only baseline (`getEffectiveScope`), and a delegated read takes a set
 * silent about depth as no ceiling at all (`intersectDelegatedScope`). So
 * `own` set where none was widens nothing, `unit` set where none was widens
 * the member's reads, and any scope taken off widens a delegated read.
 * `company` goes by a record's company and the unit scopes by its owner, so
 * each reaches records the other does not: a change between them widens.
 *
 * ## Refused here (ADR-0168 D3.3 rules 3–5, D5)
 *
 *  - an entry for a platform object (`sys_`, `cloud_`, `ai_`) the app's set
 *    does not carry, with cells to store — one the app's set ships may be
 *    adjusted; a `'*'` entry the app's set does not carry likewise, since the
 *    evaluator applies `'*'` to every object, platform objects included;
 *  - a field key that is not `object.field`;
 *  - an entry the set's own shape check refuses once composed: edit or
 *    delete without read, a record scope beside a super-user bit.
 *
 * The audience floor is the door's, over {@link describePermissionSetHolders}.
 */

import {
  BUILTIN_IDENTITY_ORG_EXTERNAL,
  mapMembershipRole,
} from '@objectstack/spec';
import { hasPlatformObjectPrefix } from '@objectstack/spec/system';
import {
  FieldPermissionSchema,
  ObjectPermissionSchema,
  objectPermissionGrants,
  PERMISSION_EXTENSION_OBJECT_CELLS,
  PermissionExtensionSchema,
  type EffectiveObjectPermission,
  type PermissionExtensionParsed,
  type PermissionSetAdjustmentChangeParsed,
  type PermissionSetAdjustmentContentParsed,
  type PermissionSetAdjustmentHoldersParsed,
} from '@objectstack/spec/security';
import { composePermissionSetDefinition, isGuestDoorRequestedPermissionSet } from './permission-set-adjustment.js';
import { catalogEntryAddress, readPositionGrantsInForce } from './resolve-authz-context.js';
import { resolveCatalogReference, securityCatalogReaderOf } from './security-catalog.js';
import { isGrantActive } from './grant-validity.js';

type Definition = Record<string, unknown>;

const isRecord = (value: unknown): value is Definition =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The record scopes, narrowest first; `company` is beside the three before it ({@link recordScopeGivesMore}). */
const SCOPE_ORDER: readonly string[] = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'];
/** The scopes that go by a record's owner. `company` goes by the record's company, so neither covers the other. */
const OWNER_SCOPES: ReadonlySet<string> = new Set(['own_and_reports', 'unit', 'unit_and_below']);
const SCOPE_CELLS: ReadonlySet<string> = new Set(['readScope', 'writeScope']);
/** The tab visibilities by merge rank, narrowest first. */
const TAB_RANK: Readonly<Record<string, number>> = { hidden: 0, default_off: 1, visible: 2, default_on: 3 };
/** A field entry's keys that are not cells: the app's, never adjusted. */
const FIELD_NON_CELLS: readonly string[] = ['when', 'rollupSourceUnreadableReason'];
const FIELD_CELLS: readonly string[] = ['readable', 'editable'];
const QUALIFIED_FIELD_KEY = /^[^.\s]+\.[^.\s]+$/;

/** Why a request is refused, with the path of the content it is about. */
export interface PermissionSetAdjustmentRefusal {
  /**
   * `unknown_cell` — a key that is no cell of its entry; `not_adjustable` — a
   * key of the app's the edit changes; `left_out` — content the app's set
   * carries that the edit leaves out; `field_key` — a field key not
   * `object.field`; `platform_object` — an entry added for a platform object;
   * `shape` — the composed entry fails the set's own shape check.
   */
  readonly reason: 'unknown_cell' | 'not_adjustable' | 'left_out' | 'field_key' | 'platform_object' | 'shape';
  /** `objects.<object>[.<cell>]`, `fields.<key>[.<cell>]`, `systemPermissions`, `tabPermissions.<app>`. */
  readonly path: string;
  readonly message: string;
}

/** The cells of a row, as {@link derivePermissionSetAdjustment} derives them (no `extend` / `package`). */
export type PermissionExtensionCells = Pick<PermissionExtensionParsed, 'objects' | 'fields' | 'systemPermissions' | 'tabPermissions'>;

/** What an edited set comes to. */
export interface PermissionSetAdjustmentDerivation {
  /** The cells that differ from the app's set; empty when the edit equals it. */
  readonly cells: PermissionExtensionCells;
  /** No cell differs: the row is deleted, the app's set applies. */
  readonly empty: boolean;
  /** The app's set composed with {@link cells} — the set in force after a save. */
  readonly composed: Definition;
  /** The cells that give the holders more than the set in force grants now. */
  readonly widened: PermissionSetAdjustmentChangeParsed[];
}

const refusal = (reason: PermissionSetAdjustmentRefusal['reason'], path: string, message: string) =>
  ({ ok: false as const, refusal: { reason, path, message } });

/** An object entry read as the permission set reads it (defaults applied); an absent entry grants nothing. */
export function objectEntryValues(raw: unknown): Definition {
  const parsed = ObjectPermissionSchema.safeParse(isRecord(raw) ? raw : {});
  return parsed.success ? parsed.data as Definition : (isRecord(raw) ? raw : {});
}

/** A field entry's two cells as the permission set reads them (`readable` defaults to true). */
function fieldEntryValues(raw: unknown): { readable: boolean; editable: boolean } {
  const entry = isRecord(raw) ? raw : {};
  return { readable: entry.readable !== false, editable: entry.editable === true };
}

/**
 * The object entry a set answers `object` with: its own entry, otherwise its
 * `'*'` wildcard — the lookup the evaluator takes per set
 * (`resolveObjectPermission`, `@objectstack/plugin-security`;
 * `holdsSuperuserBypass`, `effective-object-permissions.ts`). The private posture, which withholds a
 * plain wildcard from a private object, is not known to this pure module, so a
 * wildcard is read as reaching every object: on a private object it can only
 * make a restriction stored that the evaluator would not need, never a grant
 * dropped.
 */
export function objectEntryIn(objects: Readonly<Definition>, object: string): Definition | undefined {
  const own = objects[object];
  if (isRecord(own)) return objectEntryValues(own);
  const wild = objects['*'];
  return isRecord(wild) ? objectEntryValues(wild) : undefined;
}

/**
 * A field's two cells in a set, as authorization reads them for the set's
 * holders (module doc). A field the set names reads its entry
 * ({@link fieldEntryValues}). A field it does not name has no row to restrict
 * it, so it follows its object: readable where the set grants read on the
 * object and editable where it grants edit, both through the spec's
 * `objectPermissionGrants`, the fold the evaluator's object gate asks. That is
 * the evaluator's own reading of an unnamed field: `getFieldPermissions` and
 * `buildEffectiveFieldPermissions` give it no entry, and the field mask locks
 * and hides only the fields an entry names.
 */
export function fieldValuesIn(set: { fields: Readonly<Definition>; objects: Readonly<Definition> }, key: string): { readable: boolean; editable: boolean } {
  const raw = set.fields[key];
  if (isRecord(raw)) return fieldEntryValues(raw);
  const entry = objectEntryIn(set.objects, key.slice(0, key.indexOf('.'))) as EffectiveObjectPermission | undefined;
  return { readable: objectPermissionGrants(entry, 'allowRead'), editable: objectPermissionGrants(entry, 'allowEdit') };
}

const scopeOf = (entry: Definition, cell: string): string | undefined =>
  (typeof entry[cell] === 'string' ? entry[cell] as string : undefined);

const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? [...new Set(value.filter((n): n is string => typeof n === 'string'))] : []);

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const has = (map: Readonly<Definition>, key: string): boolean => Object.prototype.hasOwnProperty.call(map, key);

/** Does the record scope `to` reach a record `from` may not? Two of which neither covers the other each do. */
export const recordScopeGivesMore = (from: string, to: string): boolean =>
  SCOPE_ORDER.indexOf(to) > SCOPE_ORDER.indexOf(from) || (from === 'company' && OWNER_SCOPES.has(to));

/** Does a record scope going from `from` to `to` give more, under each reading of unset (module doc): the owner-only baseline, and no ceiling? */
const scopeWidens = (from: string | undefined, to: string | undefined): boolean =>
  from !== to && (recordScopeGivesMore(from ?? 'own', to ?? 'own') || recordScopeGivesMore(from ?? 'org', to ?? 'org'));

/**
 * The object cells that give more going from `now` to `after`, both read as
 * the permission set reads an entry. `after` undefined: the set grants
 * nothing on the object afterwards, so nothing widens.
 */
function objectWidenings(object: string, now: Definition, after: Definition | undefined): PermissionSetAdjustmentChangeParsed[] {
  if (after === undefined) return [];
  const out: PermissionSetAdjustmentChangeParsed[] = [];
  for (const cell of PERMISSION_EXTENSION_OBJECT_CELLS) {
    if (SCOPE_CELLS.has(cell)) {
      const from = scopeOf(now, cell);
      const to = scopeOf(after, cell);
      if (scopeWidens(from, to)) out.push({ kind: 'object', target: object, cell, from, to });
      continue;
    }
    if (after[cell] === true && now[cell] !== true) out.push({ kind: 'object', target: object, cell, from: false, to: true });
  }
  return out;
}

/** The shape check's refusal, in the words the administrator acts on. */
function shapeRefusal(object: string, issue: { path: readonly PropertyKey[]; message: string } | undefined) {
  const at = issue?.path.map(String).filter((p) => p !== '') ?? [];
  const cell = at[0];
  if ((cell === 'allowEdit' || cell === 'allowDelete' || cell === 'allowDeleteOwn') && /without read/.test(issue?.message ?? '')) {
    return refusal('shape', `objects.${object}.allowRead`,
      `Object '${object}': read is unticked while ${cell === 'allowEdit' ? 'edit' : cell === 'allowDelete' ? 'delete' : 'delete of own records'} stays ticked. A permission set `
      + 'never edits or deletes records it cannot read, so the set\'s own check refuses the entry: untick edit as well '
      + '(and delete, if ticked), or keep read ticked. Nothing was saved.');
  }
  return refusal('shape', ['objects', object, ...at].join('.'),
    `Object '${object}': ${issue?.message ?? 'the entry does not hold the permission set\'s own shape'} Nothing was saved.`);
}

/**
 * The row an edited set comes to, the set it composes, and its widenings
 * (module doc). `app` is the app's own definition of the set (the registry's
 * shipped item, never a served read); `inForce` is the set the catalog serves
 * now — the app's own when the set carries no difference.
 */
export function derivePermissionSetAdjustment(input: {
  readonly name: string;
  readonly app: Readonly<Definition>;
  readonly inForce: Readonly<Definition>;
  readonly edited: PermissionSetAdjustmentContentParsed;
}): { ok: true; derivation: PermissionSetAdjustmentDerivation } | { ok: false; refusal: PermissionSetAdjustmentRefusal } {
  const { app, inForce, edited } = input;
  const widened: PermissionSetAdjustmentChangeParsed[] = [];
  const cells: { objects?: Record<string, Definition>; fields?: Record<string, Definition>; systemPermissions?: { add?: string[]; remove?: string[] }; tabPermissions?: Record<string, string> } = {};

  // ── objects ──────────────────────────────────────────────────────────────
  const appObjects = isRecord(app.objects) ? app.objects : {};
  const inForceObjects = isRecord(inForce.objects) ? inForce.objects : {};
  const editedObjects = edited.objects ?? {};
  for (const object of Object.keys(appObjects)) {
    if (!Object.prototype.hasOwnProperty.call(editedObjects, object)) {
      return refusal('left_out', `objects.${object}`,
        `The edited set leaves out object '${object}', which the app's set carries. Send the whole set: every entry the `
        + 'app\'s set carries, with its cells as you want them (untick a cell to take it away). Nothing was saved.');
    }
  }
  for (const [object, rawEntry] of Object.entries(editedObjects)) {
    const unknown = Object.keys(rawEntry).find((k) => !(PERMISSION_EXTENSION_OBJECT_CELLS as readonly string[]).includes(k));
    if (unknown !== undefined) {
      return refusal('unknown_cell', `objects.${object}.${unknown}`,
        `\`${unknown}\` is not a cell of object '${object}': an object entry's cells are ${PERMISSION_EXTENSION_OBJECT_CELLS.join(', ')}. Nothing was saved.`);
    }
    const parsed = ObjectPermissionSchema.safeParse(rawEntry);
    if (!parsed.success) return shapeRefusal(object, parsed.error.issues[0]);
    const want = parsed.data as Definition;
    if (object === '*' && want.allowDeleteOwn === true) {
      return refusal('shape', 'objects.*.allowDeleteOwn',
        'Object \'*\': delete of own records is granted object by object, never on the \'*\' entry (ADR-0090 D5). '
        + 'Tick it on each object whose owner may delete their own records. Nothing was saved.');
    }
    const inApp = Object.prototype.hasOwnProperty.call(appObjects, object);
    const appValues = objectEntryValues(appObjects[object]);
    const nowValues = objectEntryValues(inForceObjects[object]);
    // What the edited set gives an object the app's set does not name, with no entry for it.
    const wildcard = !inApp && object !== '*' && isRecord(editedObjects['*']) ? objectEntryValues(editedObjects['*']) : undefined;
    const changed: Definition = {};
    for (const cell of PERMISSION_EXTENSION_OBJECT_CELLS) {
      if (SCOPE_CELLS.has(cell)) {
        const appScope = scopeOf(appValues, cell);
        const wantScope = scopeOf(want, cell);
        if (appScope !== undefined && wantScope === undefined) {
          return refusal('left_out', `objects.${object}.${cell}`,
            `Object '${object}': the app's set sets \`${cell}: '${appScope}'\`, and the edited entry leaves it out. A record `
            + `scope can be changed, not taken off: send the scope you want ('${appScope}' keeps the app's). Nothing was saved.`);
        }
        if (wantScope !== appScope) changed[cell] = wantScope;
        continue;
      }
      const wantBit = want[cell] === true;
      if (wantBit !== (appValues[cell] === true) || (!wantBit && wildcard?.[cell] === true)) changed[cell] = wantBit;
    }
    widened.push(...objectWidenings(object, nowValues, want));
    if (Object.keys(changed).length === 0) continue;
    if (!inApp && object === '*') {
      return refusal('platform_object', 'objects.*',
        'The app\'s set carries no \'*\' entry, and \'*\' applies to every object, platform objects included: an adjustment '
        + 'may change a \'*\' entry the app ships, never add one. Grant broad access through a set you create. Nothing was saved.');
    }
    if (!inApp && hasPlatformObjectPrefix(object)) {
      return refusal('platform_object', `objects.${object}`,
        `'${object}' is a platform object, and the app's set carries no entry for it: an adjustment may change a platform `
        + 'object entry the app ships, never add one, whether it gives access or closes it. Leave the entry out, and set access '
        + 'to a platform object in a set you create. Nothing was saved.');
    }
    (cells.objects ??= {})[object] = changed;
  }

  // ── fields ───────────────────────────────────────────────────────────────
  const appFields = isRecord(app.fields) ? app.fields : {};
  const inForceFields = isRecord(inForce.fields) ? inForce.fields : {};
  const editedFields = edited.fields ?? {};
  for (const key of Object.keys(appFields)) {
    if (!Object.prototype.hasOwnProperty.call(editedFields, key)) {
      return refusal('left_out', `fields.${key}`,
        `The edited set leaves out field '${key}', which the app's set carries. Send the whole set: every entry the app's `
        + 'set carries, with its cells as you want them. Nothing was saved.');
    }
  }
  for (const [key, rawEntry] of Object.entries(editedFields)) {
    if (!QUALIFIED_FIELD_KEY.test(key)) {
      return refusal('field_key', `fields.${key}`,
        `Field key '${key}' is not \`object.field\`: a permission set names a field with its object, and a key without one `
        + 'matches no field. Nothing was saved.');
    }
    const appEntry = isRecord(appFields[key]) ? appFields[key] as Definition : undefined;
    for (const k of Object.keys(rawEntry)) {
      if (FIELD_CELLS.includes(k)) continue;
      if (!FIELD_NON_CELLS.includes(k)) {
        return refusal('unknown_cell', `fields.${key}.${k}`,
          `\`${k}\` is not a cell of field '${key}': a field entry's cells are readable and editable. Nothing was saved.`);
      }
      if (!sameJson(rawEntry[k], appEntry?.[k])) {
        return refusal('not_adjustable', `fields.${key}.${k}`,
          `\`${k}\` of field '${key}' is the app's and is not adjustable: leave it out, or send it as the app's set has it. Nothing was saved.`);
      }
    }
    const judged = FieldPermissionSchema.safeParse({
      ...Object.fromEntries(FIELD_NON_CELLS.filter((k) => appEntry?.[k] !== undefined).map((k) => [k, appEntry![k]])),
      ...Object.fromEntries(FIELD_CELLS.filter((k) => rawEntry[k] !== undefined).map((k) => [k, rawEntry[k]])),
    });
    if (!judged.success) {
      const issue = judged.error.issues[0];
      return refusal('shape', ['fields', key, ...(issue?.path.map(String) ?? [])].join('.'),
        `Field '${key}': ${issue?.message ?? 'the entry does not hold the permission set\'s own shape'} Nothing was saved.`);
    }
    const want = fieldEntryValues(judged.data);
    const appValues = fieldValuesIn({ fields: appFields, objects: appObjects }, key);
    // What the edited set gives a field the app's set does not name, with no entry for it.
    const without = appEntry === undefined ? fieldValuesIn({ fields: {}, objects: editedObjects }, key) : undefined;
    const nowValues = fieldValuesIn({ fields: inForceFields, objects: inForceObjects }, key);
    const changed: Definition = {};
    for (const cell of FIELD_CELLS as ('readable' | 'editable')[]) {
      if (want[cell] !== appValues[cell] || (without !== undefined && want[cell] !== without[cell])) changed[cell] = want[cell];
    }
    // Stored, the entry reads a cell it does not spell by its default.
    if (without !== undefined && Object.keys(changed).length > 0) {
      const byDefault = fieldEntryValues({});
      for (const cell of FIELD_CELLS as ('readable' | 'editable')[]) if (want[cell] !== byDefault[cell]) changed[cell] = want[cell];
    }
    const stored = Object.keys(changed).length > 0;
    // A first entry for a field the app's set does not declare, when it votes
    // read, is a readable widening (module doc). Every stored entry votes read
    // unless it spells `readable: false`.
    const firstEntryVotesRead = stored && appEntry === undefined && !isRecord(inForceFields[key]) && changed.readable !== false;
    for (const cell of FIELD_CELLS as ('readable' | 'editable')[]) {
      if (want[cell] && !nowValues[cell]) widened.push({ kind: 'field', target: key, cell, from: false, to: true });
      else if (cell === 'readable' && firstEntryVotesRead) widened.push({ kind: 'field', target: key, cell, from: undefined, to: true });
    }
    if (!stored) continue;
    const object = key.slice(0, key.indexOf('.'));
    if (appEntry === undefined && !Object.prototype.hasOwnProperty.call(appObjects, object) && hasPlatformObjectPrefix(object)) {
      return refusal('platform_object', `fields.${key}`,
        `'${object}' is a platform object, and the app's set carries no entry for it or its field: an adjustment may change `
        + 'what the app ships for a platform object, never add to it. Nothing was saved.');
    }
    (cells.fields ??= {})[key] = changed;
  }

  // ── feature permissions ──────────────────────────────────────────────────
  const appSystem = strings(app.systemPermissions);
  if (edited.systemPermissions === undefined && appSystem.length > 0) {
    return refusal('left_out', 'systemPermissions',
      'The edited set leaves out `systemPermissions`, which the app\'s set carries. Send the whole list the set should '
      + 'hold (an empty list takes every one away). Nothing was saved.');
  }
  const wantSystem = strings(edited.systemPermissions);
  const nowSystem = strings(inForce.systemPermissions);
  const add = wantSystem.filter((n) => !appSystem.includes(n));
  const remove = appSystem.filter((n) => !wantSystem.includes(n));
  if (add.length > 0 || remove.length > 0) {
    cells.systemPermissions = { ...(add.length > 0 ? { add } : {}), ...(remove.length > 0 ? { remove } : {}) };
  }
  for (const n of wantSystem) {
    if (!nowSystem.includes(n)) widened.push({ kind: 'systemPermission', target: n, from: false, to: true });
  }

  // ── tabs ─────────────────────────────────────────────────────────────────
  const appTabs = isRecord(app.tabPermissions) ? app.tabPermissions : {};
  const nowTabs = isRecord(inForce.tabPermissions) ? inForce.tabPermissions : {};
  const wantTabs = edited.tabPermissions ?? {};
  for (const tab of Object.keys(appTabs)) {
    if (!Object.prototype.hasOwnProperty.call(wantTabs, tab)) {
      return refusal('left_out', `tabPermissions.${tab}`,
        `The edited set leaves out tab '${tab}', which the app's set carries. Send every tab the app's set names, with the `
        + 'visibility you want. Nothing was saved.');
    }
  }
  for (const [tab, visibility] of Object.entries(wantTabs)) {
    if (visibility !== appTabs[tab]) (cells.tabPermissions ??= {})[tab] = visibility;
    const now = typeof nowTabs[tab] === 'string' ? nowTabs[tab] as string : undefined;
    if ((TAB_RANK[visibility] ?? 0) > (TAB_RANK[now ?? 'hidden'] ?? 0)) {
      widened.push({ kind: 'tab', target: tab, from: now, to: visibility });
    }
  }

  // ── the row, judged as the item doors judge it ───────────────────────────
  const empty = cells.objects === undefined && cells.fields === undefined
    && cells.systemPermissions === undefined && cells.tabPermissions === undefined;
  let composedDefinition: Definition = { ...app };
  if (!empty) {
    const extension = PermissionExtensionSchema.safeParse({ extend: input.name, package: '(app)', ...cells });
    if (!extension.success) {
      const issue = extension.error.issues[0];
      return refusal('shape', issue?.path.map(String).join('.') ?? '', `${issue?.message ?? 'The adjustment does not parse.'} Nothing was saved.`);
    }
    const composed = composePermissionSetDefinition(app, extension.data);
    if (!composed.ok) {
      const at = composed.reason.indexOf(': ');
      return refusal('shape', at > 0 ? composed.reason.slice(0, at) : '', `${composed.reason}. Nothing was saved.`);
    }
    composedDefinition = composed.definition;
  }

  // ── what the edit leaves out of the set in force (module doc) ────────────
  // Only an entry the customer added gets here: one the app's set carries and
  // the edit leaves out was refused above.
  const afterObjects = isRecord(composedDefinition.objects) ? composedDefinition.objects : {};
  for (const [object, raw] of Object.entries(inForceObjects)) {
    if (has(editedObjects, object) || has(appObjects, object)) continue;
    const fallback = object !== '*' && isRecord(afterObjects['*']) ? objectEntryValues(afterObjects['*']) : undefined;
    widened.push(...objectWidenings(object, objectEntryValues(raw), fallback));
  }
  for (const [key, raw] of Object.entries(inForceFields)) {
    if (has(editedFields, key) || has(appFields, key)) continue;
    const now = fieldEntryValues(raw);
    for (const cell of FIELD_CELLS as ('readable' | 'editable')[]) {
      if (!now[cell]) widened.push({ kind: 'field', target: key, cell, from: false, to: undefined });
    }
  }
  for (const [tab, now] of Object.entries(nowTabs)) {
    if (has(wantTabs, tab) || has(appTabs, tab)) continue;
    if (now === 'hidden') widened.push({ kind: 'tab', target: tab, from: now, to: undefined });
  }

  return empty
    ? { ok: true, derivation: { cells: {}, empty: true, composed: composedDefinition, widened } }
    : { ok: true, derivation: { cells: cells as PermissionExtensionCells, empty: false, composed: composedDefinition, widened } };
}

/** The address of a permission set: the package that holds it (`null`: the environment's own) and its name. */
export interface PermissionSetHolderAddress {
  readonly packageId: string | null;
  readonly name: string;
}

const sameAddress = (a: { packageId: string | null; name: string }, b: PermissionSetHolderAddress): boolean =>
  a.name === b.name && (a.packageId ?? null) === (b.packageId ?? null);

/** The columns of a `sys_member` row the external reading decides on. */
const MEMBER_COLUMNS = ['user_id', 'organization_id', 'role', 'valid_from', 'valid_until'];

async function findRows(ql: any, object: string, where: Definition, limit: number, fields?: string[]): Promise<any[]> {
  let rows = await ql.find(object, { where, limit, context: { isSystem: true, tenantId: where.organization_id }, ...(fields ? { fields } : {}) });
  if (rows && (rows as any).value) rows = (rows as any).value;
  return Array.isArray(rows) ? rows : [];
}

/**
 * The positions external members of organization `tenantId` hold, each with
 * how many of them hold it: `org_external` (every external member, the
 * projection of `sys_member.role = external`) and each position an active
 * `sys_user_position` row of the organization gives one of them. Read as the
 * resolver reads a principal's rows: a row outside its validity window gives
 * nothing, and only the organization's own rows apply. `null` when no count
 * is a fact: a read that failed or came back at its limit.
 */
async function externalMemberPositions(ql: any, tenantId: string, nowMs: number, limit: number): Promise<Map<string, number> | null> {
  try {
    const members = await findRows(ql, 'sys_member', { organization_id: tenantId }, limit, MEMBER_COLUMNS);
    if (members.length >= limit) return null;
    const external = new Set<string>();
    for (const row of members) {
      if (!isGrantActive(row, nowMs) || typeof row.user_id !== 'string' || typeof row.role !== 'string') continue;
      if (row.role.split(',').map((r: string) => mapMembershipRole(r.trim())).includes(BUILTIN_IDENTITY_ORG_EXTERNAL)) {
        external.add(row.user_id);
      }
    }
    const held = new Map<string, Set<string>>();
    if (external.size === 0) return new Map();
    held.set(BUILTIN_IDENTITY_ORG_EXTERNAL, new Set(external));
    const assignments = await findRows(ql, 'sys_user_position', { organization_id: tenantId }, limit);
    if (assignments.length >= limit) return null;
    for (const row of assignments) {
      if (!external.has(row.user_id) || !isGrantActive(row, nowMs) || typeof row.position !== 'string' || row.position === '') continue;
      if ((row.organization_id ?? null) !== tenantId) continue;
      const users = held.get(row.position) ?? new Set<string>();
      users.add(row.user_id);
      held.set(row.position, users);
    }
    return new Map([...held].map(([position, users]) => [position, users.size]));
  } catch {
    return null;
  }
}

/**
 * Who holds the set at `address` (module doc): the audience anchors whose
 * definitions grant it in force, whether a guest door requests its name, the
 * positions external members of `tenantId` hold it through (null with no
 * organization, or when no count is a fact), and the sets whose
 * delegated-administration scope lists it, its name resolved from the scope
 * set's own package as the delegated-admin gate resolves it.
 *
 * Throws when no security catalog is bound to `ql`, or the catalog cannot be
 * read: an outage is never "held by nobody".
 */
export async function describePermissionSetHolders(
  ql: unknown,
  address: PermissionSetHolderAddress,
  opts: { tenantId?: string; nowMs?: number; limit?: number } = {},
): Promise<PermissionSetAdjustmentHoldersParsed> {
  const catalog = securityCatalogReaderOf(ql);
  if (!catalog) throw new Error('No security catalog is bound to this data engine, so who holds the permission set cannot be read.');
  const nowMs = opts.nowMs ?? Date.now();
  const limit = opts.limit ?? 10000;

  const anchorGrants = await readPositionGrantsInForce(ql, ['everyone', 'guest']);
  const anchors = (['everyone', 'guest'] as const)
    .filter((anchor) => (anchorGrants.addresses.get(anchor) ?? []).some((a) => sameAddress(a, address)));

  let externalMembers: PermissionSetAdjustmentHoldersParsed['externalMembers'] = null;
  if (opts.tenantId) {
    const held = await externalMemberPositions(ql, opts.tenantId, nowMs, limit);
    if (held !== null) {
      const grants = held.size > 0 ? await readPositionGrantsInForce(ql, [...held.keys()]) : undefined;
      const positions = [...held]
        .filter(([position]) => (grants?.addresses.get(position) ?? []).some((a) => sameAddress(a, address)))
        .map(([position, people]) => ({ position, people }))
        .sort((a, b) => a.position.localeCompare(b.position));
      externalMembers = { held: positions.length > 0, positions };
    }
  }

  const scopes: { permissionSet: string; package: string | null }[] = [];
  for (const entry of await catalog.list('permission')) {
    const listed = (entry.definition as { adminScope?: { assignablePermissionSets?: unknown } }).adminScope?.assignablePermissionSets;
    if (!Array.isArray(listed) || !listed.includes(address.name)) continue;
    const resolved = await resolveCatalogReference(catalog, 'permission', address.name, { callerPackageId: entry.packageId ?? null });
    if (resolved.status !== 'resolved' || !sameAddress(catalogEntryAddress(resolved.entry), address)) continue;
    scopes.push({ permissionSet: entry.name, package: entry.packageId ?? null });
  }

  return {
    anchors: [...anchors],
    guestDoorRequested: isGuestDoorRequestedPermissionSet(address.name),
    externalMembers,
    delegatedAdmins: { assignable: scopes.length > 0, scopes },
  };
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The in-memory store's slot for a by-package type (ADR-0150 D3/D4)
 *
 * `MetadataManager` keeps its in-memory items as `type → key → item`. For
 * every type the key is the item's name — except a type listed in
 * {@link PACKAGE_SLOTTED_STORE_TYPES}, whose items are addressed by
 * `(package, name)`: each package's item has its own slot, so one package's
 * item can never overwrite another package's same-named item before any
 * reader sees it.
 *
 * The rules live here, once, and the manager asks them at every seam that
 * writes, reads, enumerates or removes a stored item:
 *
 *  - **write** ({@link storeWriteKey}): an item that carries its package
 *    (`packageId` on its stored envelope, or the registry's `_packageId`
 *    stamp) fills that package's slot. An item that carries none, under a
 *    name exactly one package holds here, is that holder's customization
 *    (D4: a package-less row bearing a package-held name is never a second
 *    item) and fills the holder's slot; otherwise it fills the name's bare
 *    slot, the environment's own item (D1 bucket 4). A package's item written
 *    while the name has only a bare slot replaces it, as the bare-name map did.
 *    With one holder per name the store therefore holds exactly the one item
 *    the bare-name map held.
 *  - **read** ({@link readStoreEntry}): a read naming a package is that
 *    package's slot — ⛔ never another package's item; a read naming none is
 *    D3 for a caller with no package (`@objectstack/core`'s one rule): the
 *    environment's own item, else the unique holder, else a refusal naming
 *    every holder ({@link PackageScopedNameRefusedError}, `409`).
 *  - **enumerate**: every slot of a name answers to that name
 *    ({@link storedNameOf}, {@link storeKeysNamed}).
 *  - **remove** ({@link storeRemovalKeys}): a removal naming a package drops
 *    every slot that package holds of the name (an action's object-bound ones
 *    included) — ⛔ never another package's item; a removal naming none drops
 *    every slot of the name while at most one package holds any of them, and
 *    is refused naming every holder when two or more do (D3), so it never
 *    takes both and never picks one.
 *
 * [#37013] The platform's record — an item its own code registers, stamped
 * {@link PLATFORM_PROVENANCE} ({@link isPlatformOrigin}) — is no package's
 * customization: it fills the name's bare slot whatever packages hold the
 * name, a package's first item never takes that slot over, and the
 * platform's removal drops that slot only ({@link storePlatformRemovalKeys}).
 * So a package's skill named like a platform skill stays beside it.
 *
 * [#32246] The loaders under the registry hold these types by the same rules:
 * the artifact door's `MemoryLoader` under these keys, `DatabaseLoader` one
 * row per `(package, name)`; and a read the registry cannot answer reads the
 * loaders' stored items of the name through {@link readStoreEntry}
 * ({@link slotStoreOf}). A loader's own unscoped read still answers the item
 * of a name written last ({@link lastWrittenOf}), as it did. [#32560] A read
 * naming no package of an action name a package holds in the registry is
 * judged over the registry's and the loaders' slots together
 * ({@link judgesLoaderSlots}), and a package-less registry slot no loader
 * stores is the platform's, not the environment's ({@link platformSlotsOf}).
 *
 * [#32517] A bundled type (`isBundledStoreType`: `email_template`, one member
 * per `locale`) holds several members in one slot, as `DatabaseLoader` holds a
 * row per member since #32214: each member has its own key under its slot
 * ({@link memberKeyOf}; the canonical member keeps the slot's own key), so a
 * second locale of one package's item never overwrites the first. The slot
 * rules above count SLOTS, never members: one package's two locales are one
 * holder (no D3 refusal), a package-less member under a one-holder name is
 * that holder's member (D4), a removal naming a package drops every member of
 * its slot, and a read of a slot answers its member written last.
 *
 * ⛔ `api`'s endpoint matcher keys its routes by METHOD + path (bucket 1);
 * nothing here resolves a path. What changes is that the matcher now sees
 * every package's endpoint instead of the last one registered under a name.
 *
 * ## Which types
 *
 * `api` (#32069), and every type whose one-holder rule has narrowed to the
 * namespace — objectql's `NAMESPACE_SCOPED_BARE_NAME_TYPES`, today `agent`,
 * `skill` (#31701), `tool` (#31985), `action` (#31697, below),
 * `email_template` (#31699) and `flow` (#31696) and the picklist family's
 * `picklist`, `mapping` and `dataset` (#31700). Two packages of two
 * namespaces may each install such a name, so a store keyed by bare name
 * would keep whichever registered last:
 * the artifact door registers every package body's items here, and a read
 * naming the other package (`get(type, name, packageId)`, the `/meta` code
 * layer) was served the survivor. ⛔ A type joins the narrowed set only in the
 * same change that adds it here: objectql pins the superset
 * (`registry-bare-name-one-holder-ai-family.test.ts`), since this package
 * cannot import objectql (objectql depends on it).
 *
 * `action` (#31697) joins with one difference: an action's identity is
 * `(package, owning object, name)`, not `(package, name)` — two actions of one
 * name bound to two objects are two names that never meet (objectql's
 * `actionOwnerScopedRegistry`). So an action BOUND to an object is slotted by
 * its object and name ({@link slotIdentityOf}); an object-less action by its
 * name alone, exactly as `api`. [#32540] `DatabaseLoader` keeps a row per
 * such binding too: its rows of a `(package, name)` slot are told apart by
 * `sys_metadata.bundle_member`, which holds the bound object
 * ({@link storedRowMemberOf}). A write's and a by-identity read's D3 refusal
 * fires only among slots of one identity: two packages on the object-less
 * name, or on one object and name. A removal counts packages over every
 * identity of the name instead ({@link storeRemovalKeys}), as `DatabaseLoader`'s
 * one row per `(package, name)` does.
 * A by-name read that cannot see the object, of a name bound to more than one
 * owner, answers the item written last under the name — what the bare-name
 * map answered — when one package holds every one of them; it refuses when
 * one identity among them is itself a two-holder name, and [#32244] when the
 * name's owners belong to two or more packages, naming each package with its
 * object ({@link readStoreEntry}).
 *
 * `permission` (#32162): two packages of two namespaces may each ship a
 * permission set of one name once its one-holder rule narrows (#31698), and
 * the security registrars write each package's set here — the artifact door
 * stamped with `_packageId`, the stack registrar (`AppPlugin`) likewise for
 * this type — so a read naming one package (`/meta/permission/NAME?package=`)
 * is served that package's grants, never the set registered last.
 *
 * `picklist`, `mapping` and `dataset` (#31700) join in the change that
 * narrows their one-holder rule to the namespace, with `api` (already here)
 * and the engine's functions (which are no metadata type: the engine keeps
 * their holders per package itself). The artifact door registers each
 * package's item stamped with `_packageId`, so two namespaces' same-named
 * lists, mappings or datasets keep a slot each; a read naming no package of
 * such a name answers D3's refusal naming both, never the one registered
 * last.
 *
 * `job` (ADR-0153 D11) joins with the pull job a runtime writer may store: two
 * packages may each hold one of a name, each with a schedule of its own, so its
 * history and rollback say whose version they serve.
 */

import {
  PackageScopedNameRefusedError,
  packageScopedActionOwnersSentence,
  packageScopedHolderSource,
  packageScopedRefusalMessage,
  resolvePackageScopedHolders,
  type PackageScopedHolder,
  type PackageScopedRefusal,
  type PackageScopedResolvableType,
} from '@objectstack/core';
import { ITEM_KEY_DISCRIMINATORS, SysMetadataObject, itemDiscriminator } from '@objectstack/metadata-core';
import { peelStoredEnvelope, STORED_BODY_KEY } from './stored-envelope.js';
import { PACKAGE_SLOTTED_METADATA_TYPES } from '@objectstack/spec/api';

/**
 * The types whose in-memory items are stored per `(package, name)`: `api`,
 * then every namespace-scoped type (#32151, #31697; see "Which types" above):
 * `agent`, `skill`, the object-less `action`, and `email_template` (#31699,
 * ADR-0150 child B), which joins in the same change that adds it to
 * `NAMESPACE_SCOPED_BARE_NAME_TYPES`; then `permission` (#32162); then `flow`
 * (#31696), which joins in the same change that adds it to that set; then the
 * picklist family's `picklist`, `mapping` and `dataset` (#31700); then
 * `webhook` (#31699 PR 2), so a host with no registry lists each package's
 * declaration of one name; then `tool` (#31985, ADR-0150 child B), likewise
 * in the change that narrows it; and last `connector` (#31699 PR 3), in the
 * change that narrows it. The list itself is `@objectstack/spec`'s
 * `PACKAGE_SLOTTED_METADATA_TYPES` (#32905), so a client that names a package
 * on the history and rollback doors reads the same one; a type joins there.
 */
export const PACKAGE_SLOTTED_STORE_TYPES: ReadonlySet<string> = new Set(PACKAGE_SLOTTED_METADATA_TYPES);

/** The provenance sentinel a rehydrated row carries in place of a package. */
const OVERLAY_SENTINEL = 'sys_metadata';

const SLOT_SEPARATOR = '\u0000';

/** Between an action's owning object and its name in a slot identity. */
const OWNER_SEPARATOR = '\u0001';

/** [#32517] Between a slot and a bundled type's non-canonical member in a store key. */
const MEMBER_SEPARATOR = '\u0002';

/** The types whose slot identity carries the owning object besides the name. */
const OWNER_KEYED_SLOT_TYPES: ReadonlySet<string> = new Set(['action']);

/**
 * The types whose name is unique per owning object, never across objects: two
 * files may each hold one name when each names its own object
 * (`metadata-file-identity.ts`), so every plural read answers both.
 */
export const OBJECT_OWNED_TYPES: ReadonlySet<string> = new Set([...OWNER_KEYED_SLOT_TYPES, 'field']);

/**
 * The spellings of the object-LESS owner an action may carry: objectql's
 * `GLOBAL_ACTION_OBJECT_KEY` and the legacy wildcard (this package cannot
 * import objectql, which depends on it).
 */
const OBJECT_LESS_OWNERS: ReadonlySet<string> = new Set(['global', '*']);

/** The object an action item is bound to (its stored envelope peeled); `undefined` for an object-less one. */
export function boundObjectOf(data: unknown): string | undefined {
  const body = peelStoredEnvelope(data).body as { objectName?: unknown; object?: unknown } | null | undefined;
  if (!body || typeof body !== 'object') return undefined;
  for (const owner of [body.objectName, body.object]) {
    if (typeof owner === 'string' && owner !== '') return OBJECT_LESS_OWNERS.has(owner) ? undefined : owner;
  }
  return undefined;
}

/**
 * The identity a write of `(type, name, data)` is slotted under: the name, or,
 * for an action bound to an object, its object and name.
 */
function slotIdentityOf(type: string, name: string, data: unknown): string {
  if (!OWNER_KEYED_SLOT_TYPES.has(type)) return name;
  return ownedIdentityOf(type, name, boundObjectOf(data));
}

/**
 * [#32681] The identity of `name` bound to `owner` (an object, or `null` /
 * `undefined` for an object-less item), for a type whose identity carries
 * its owner ({@link slotIdentityOf}); the name for every other type.
 */
function ownedIdentityOf(type: string, name: string, owner: string | null | undefined): string {
  return OWNER_KEYED_SLOT_TYPES.has(type) && typeof owner === 'string' ? `${owner}${OWNER_SEPARATOR}${name}` : name;
}

/**
 * [#32517] The slot a store key addresses: the key without a bundled type's
 * member — the key itself for every other key.
 */
export function slotOfKey(key: string): string {
  const at = key.indexOf(MEMBER_SEPARATOR);
  return at === -1 ? key : key.slice(0, at);
}

/** [#32517] The member part of a store key (`''` for a slot's own key), to address the same member of another slot. */
export function memberSuffixOf(key: string): string {
  return key.slice(slotOfKey(key).length);
}

/**
 * [#32517] The store key of `data` in `slot`: for a bundled type stored per
 * `(package, name)`, the slot and the member the item holds
 * ({@link storedBundleMemberOf}) — the canonical member keeps the slot's own
 * key, so a one-locale bundle is keyed as before; every other type, the slot.
 */
export function memberKeyOf(type: string, slot: string, data: unknown): string {
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type) || !isBundledStoreType(type)) return slot;
  const member = storedBundleMemberOf(type, data);
  return member === null || member === undefined ? slot : `${slot}${MEMBER_SEPARATOR}${member}`;
}

/**
 * [#32351 S4] The store key of the environment's (package-less) item of
 * `(type, name, data)`: the bare slot (with the member a bundled type's item
 * holds, {@link memberKeyOf}), whoever else holds the name. A write
 * addressed to the environment goes here, where {@link storeWriteKey} would
 * file a package-less body under the name's one package slot.
 */
export function environmentStoreKey(type: string, name: string, data: unknown): string {
  // [#32517] …and the member the item holds, as every other write of a
  // bundled type is keyed: a non-canonical locale keeps its own key.
  return memberKeyOf(type, slotIdentityOf(type, name, data), data);
}

/** The identity a store key addresses: the key without its package (and without its member). */
export function keyIdentityOf(key: string): string {
  const slot = slotOfKey(key);
  const at = slot.indexOf(SLOT_SEPARATOR);
  return at === -1 ? slot : slot.slice(at + 1);
}

/**
 * [#31697] The order the store's keys were last written in, per store: a
 * by-name read of an action name bound to more than one owner answers the one
 * written last, as the bare-name map did. Recorded by {@link recordStoreWrite}.
 */
const writeOrder = new WeakMap<ReadonlyMap<string, unknown>, Map<string, number>>();
let writeSequence = 0;
/**
 * [#32517, #32714] The stores that are VIEWS: assembled from what other stores
 * hold ({@link newSlotView}), never written through {@link recordStoreWrite}.
 * {@link latestMemberOf} reads a view's first member of a slot where the view
 * has no write order for it; every other store answers by its write order.
 */
const slotViews = new WeakSet<ReadonlyMap<string, unknown>>();

/**
 * [#32714] A new, empty view: a store a reader assembles from other stores'
 * items (the manager's view of a name over the registry and the loaders,
 * {@link slotStoreOf}'s map of the loaders' stored items). It is declared a
 * view here, where it is made, so {@link latestMemberOf} never has to infer it
 * from a missing write order. Its sources hand each slot's member written last
 * first, so the view's first member of a slot is that member.
 */
export function newSlotView<T>(): Map<string, T> {
  const view = new Map<string, T>();
  slotViews.add(view);
  return view;
}

/** Record that `key` of `store` was just written ({@link readStoreEntry}'s "written last"). */
export function recordStoreWrite(store: ReadonlyMap<string, unknown>, key: string): void {
  let order = writeOrder.get(store);
  if (!order) writeOrder.set(store, (order = new Map()));
  order.set(key, ++writeSequence);
}

/** Of `keys`, the one written last (the last in the store's order when none was recorded). */
export function lastWrittenKeyOf(store: ReadonlyMap<string, unknown>, keys: readonly string[]): string {
  return writtenLast(store, keys);
}

function writtenLast(store: ReadonlyMap<string, unknown>, keys: readonly string[]): string {
  const order = writeOrder.get(store);
  let best = keys[keys.length - 1]!;
  let bestAt = order?.get(best) ?? 0;
  for (const key of keys) {
    const at = order?.get(key) ?? 0;
    if (at > bestAt) { best = key; bestAt = at; }
  }
  return best;
}

/**
 * [ADR-0150 D3, #32560] Give `view` (a store assembled from `from`'s slots and
 * others) `from`'s write order for the keys it took from it, so a read over
 * the view answers "written last" as the read over `from` does. A key `from`
 * does not hold counts as written before every key it does.
 */
export function inheritStoreWriteOrder(view: ReadonlyMap<string, unknown>, from: ReadonlyMap<string, unknown> | undefined): void {
  // [#32517] A store that takes another's order is a view: a slot none of
  // whose members came from `from` still answers its first member in it
  // ({@link latestMemberOf}).
  slotViews.add(view);
  const order = from ? writeOrder.get(from) : undefined;
  if (!order) return;
  const inherited = new Map<string, number>();
  for (const key of view.keys()) {
    const at = order.get(key);
    if (at !== undefined && view.get(key) === from!.get(key)) inherited.set(key, at);
  }
  writeOrder.set(view, inherited);
}

/** The store key of `packageId`'s item of `name`. */
function slotKey(packageId: string, name: string): string {
  return `${packageId}${SLOT_SEPARATOR}${name}`;
}

/** The name a store key addresses: the key itself, or the name of a package slot (an action's without its object). */
export function storedNameOf(key: string): string {
  const identity = keyIdentityOf(key);
  const at = identity.lastIndexOf(OWNER_SEPARATOR);
  return at === -1 ? identity : identity.slice(at + 1);
}

/** The package of a package slot's key; `undefined` for a bare key. */
export function slotPackageOf(key: string): string | undefined {
  const at = key.indexOf(SLOT_SEPARATOR);
  return at === -1 ? undefined : key.slice(0, at);
}

/**
 * [#32246] The store key of `data`, an item of `name` held for `packageId`:
 * that package's slot of the item's identity ({@link slotIdentityOf} — the
 * name, or an object-bound action's object and name), or the identity's bare
 * slot when it is held for no package; [#32517] a bundled type's member keyed
 * under its slot ({@link memberKeyOf}).
 */
export function storeSlotKey(type: string, name: string, packageId: string | null | undefined, data: unknown): string {
  const identity = PACKAGE_SLOTTED_STORE_TYPES.has(type) ? slotIdentityOf(type, name, data) : name;
  return memberKeyOf(type, isPackageCaller(packageId) ? slotKey(packageId, identity) : identity, data);
}

/**
 * [#32246] The key of a `DatabaseLoader` row of `name` held for `packageId`:
 * one slot per `(package, name)`, whatever object an action is bound to
 * (a write's holders are counted per {@link storeRowSlotKey} instead,
 * #32681). [#32540] A slot holds a row per member
 * ({@link storedRowMemberOf}): each object an action of the package is bound
 * to, as each member of a bundled type.
 */
export function storeRowKey(name: string, packageId: string | null | undefined): string {
  return isPackageCaller(packageId) ? slotKey(packageId, name) : name;
}

/**
 * [#32681, ADR-0150 D4] The key of a `DatabaseLoader` row of `name` held for
 * `packageId` whose member is `member` ({@link storedRowMemberOf}), keyed as
 * the in-memory store keys the item ({@link storeSlotKey}): an action bound
 * to an object by its package, object and name, so its write counts the
 * holders of that `(object, name)` ({@link storeRowWriteKey}), never the
 * packages binding the name to other objects. Every other row: its package's
 * slot of the name ({@link storeRowKey}).
 */
export function storeRowSlotKey(type: string, name: string, packageId: string | null | undefined, member: string | null | undefined): string {
  const identity = ownedIdentityOf(type, name, member);
  return isPackageCaller(packageId) ? slotKey(packageId, identity) : identity;
}

/**
 * [ADR-0150 D3/D4, #32246] Loaders' stored items of `name` (one loader's, or
 * every loader's in precedence order), keyed the way the in-memory store keys
 * them ({@link storeSlotKey}), the first item of a slot (a bundled type: of a
 * slot's member) kept. The store's own
 * rule ({@link readStoreEntry}) then answers for the loaders exactly as it
 * answers for the registry, so the rule stays here, once.
 */
export function slotStoreOf<T>(
  type: string,
  name: string,
  items: Iterable<{ readonly packageId?: string; readonly data: T }>,
): Map<string, T> {
  const store = newSlotView<T>();
  for (const { packageId, data } of items) {
    const key = storeSlotKey(type, name, packageId, data);
    if (!store.has(key)) store.set(key, data);
  }
  return store;
}

/**
 * [#32246] The item of `name` written last among every slot of it — what a
 * store keyed by bare name held. The loaders' own unscoped reads (`load`,
 * `loadMany`, `loadManyKeyed`) answer it, as they answered before they kept a
 * slot per package; `undefined` when no slot of the name is held.
 */
export function lastWrittenOf(store: ReadonlyMap<string, unknown> | undefined, type: string, name: string): unknown {
  const keys = storeKeysNamed(store, type, name);
  return keys.length === 0 ? undefined : store!.get(writtenLast(store!, keys));
}

/**
 * [ADR-0150 D4, child E6] The package a stored or registered item carries:
 * its stored envelope's `packageId` (flat or under the publish envelope), else
 * the registry's `_packageId` stamp on the body; `undefined` for an item bound
 * to no package (the `sys_metadata` provenance sentinel included).
 */
export function storedItemPackageId(item: unknown): string | undefined {
  const peeled = peelStoredEnvelope(item);
  const fromEnvelope = (peeled.envelope as { packageId?: unknown }).packageId;
  const body = peeled.body as { _packageId?: unknown } | null | undefined;
  const stamped = body && typeof body === 'object' ? body._packageId : undefined;
  for (const candidate of [fromEnvelope, stamped]) {
    if (typeof candidate === 'string' && candidate !== '' && candidate !== OVERLAY_SENTINEL) return candidate;
  }
  return undefined;
}

/**
 * [#32717, ADR-0150 D3/D4] `item`, a body a by-package rollback writes into
 * the row slot of `slotPackage` (`undefined`: the environment's package-less
 * row), with each package stamp {@link storedItemPackageId} reads (the
 * envelope's `packageId`, the body's `_packageId`) that names another package
 * replaced by the slot's: re-stamped with `slotPackage`, or removed from a
 * body the environment's row stores. The slot is who the row is, and a stamp
 * in the body would say otherwise: a `sys_metadata` row whose column names no
 * package is keyed by the package its body names, so a foreign stamp written
 * into the environment's row hands the row to that package, and one written
 * into a package's row is served as another package's item. A body naming no
 * package, or the slot's own, is returned unchanged (the same object), so a
 * version's snapshot is restored byte for byte whenever it already agrees.
 */
export function stampedForSlot(item: unknown, slotPackage: string | undefined): unknown {
  const restamp = (holder: Record<string, unknown>, key: string): Record<string, unknown> => {
    if (!isPackageCaller(holder[key] as string | undefined) || holder[key] === slotPackage) return holder;
    if (slotPackage !== undefined) return { ...holder, [key]: slotPackage };
    const { [key]: _foreign, ...rest } = holder;
    return rest;
  };
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
  const peeled = peelStoredEnvelope(item);
  const outer = restamp(item as Record<string, unknown>, 'packageId');
  if (!peeled.wrapped) return restamp(outer, '_packageId');
  const body = peeled.body;
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return outer;
  const inner = restamp(body as Record<string, unknown>, '_packageId');
  return inner === body ? outer : { ...outer, [STORED_BODY_KEY]: inner };
}

/**
 * [#31699 R3-B, epic ruling 6796068023] A bundled type — one that declares an
 * item-key discriminator (`ITEM_KEY_DISCRIMINATORS`, `@objectstack/metadata-core`:
 * `email_template`'s `locale`) — holds several members under one
 * `(package, name)`, each its own stored row. A loader's unscoped read of
 * such a type keeps one entry per `(package, name, member)`, never one per
 * name or per slot, so no member of a bundle is dropped.
 */
export function isBundledStoreType(type: string): boolean {
  return ITEM_KEY_DISCRIMINATORS[type] !== undefined;
}

/**
 * The bundle member a stored item of `type` holds, spelled as the store's
 * `bundle_member` column spells it (`overlayMemberValue`, metadata-protocol's
 * `migrations/overlay-index.ts`): `null` for the canonical member, the trimmed
 * value for any other, `undefined` for a type that declares no discriminator.
 * A non-empty `column` (the row's `bundle_member`) is read first; else the
 * body declares it (`itemDiscriminator`), a body that declares none being the
 * canonical member.
 */
export function storedBundleMemberOf(type: string, item: unknown, column?: unknown): string | null | undefined {
  const disc = ITEM_KEY_DISCRIMINATORS[type];
  if (!disc) return undefined;
  const declared = typeof column === 'string' && column.trim() !== ''
    ? column.trim()
    : itemDiscriminator(type, peelStoredEnvelope(item).body) ?? '';
  return declared === '' || declared === disc.canonical ? null : declared;
}

/**
 * [#32540, ADR-0150 D4/D6] The member a stored row of `type` holds within its
 * `(package, name)` slot, spelled as `sys_metadata.bundle_member` spells it —
 * the store's unique key `(type, name, package_id, bundle_member)` keeps one
 * row per member:
 *
 *  - a bundled type: its bundle member ({@link storedBundleMemberOf});
 *  - `action`: the object an object-bound action is bound to, `null` for an
 *    object-less one. One package may bind one action name to several objects
 *    (D6), and each binding is its own item (D4: `(package, objectName,
 *    name)`), so each keeps its own row. A non-empty `column` is read first;
 *    else the body's object (a row written before the loader named it); the
 *    object-less owners (`global`, `*`) read as `null` either way. ⛔ Never
 *    through `ITEM_KEY_DISCRIMINATORS`: an action has no canonical member and
 *    no `?member=` address (ruling on #32540, C1) — the column is shared, the
 *    reading is this type's own;
 *  - every other type: `undefined`, one row per slot.
 */
export function storedRowMemberOf(type: string, item: unknown, column?: unknown): string | null | undefined {
  if (isBundledStoreType(type)) return storedBundleMemberOf(type, item, column);
  if (!OWNER_KEYED_SLOT_TYPES.has(type)) return undefined;
  if (typeof column === 'string' && column.trim() !== '') {
    const owner = column.trim();
    return OBJECT_LESS_OWNERS.has(owner) ? null : owner;
  }
  return boundObjectOf(item) ?? null;
}

/** [#32540 C8] The longest member `sys_metadata.bundle_member` stores (its declared `maxLength`). */
export const STORED_MEMBER_MAX_LENGTH = SysMetadataObject.fields.bundle_member.maxLength as number;

/**
 * [#32540 C3/C8] The `bundle_member` an action row holds once the loader has
 * named it, as the store's unique key reads it: the object it is bound to
 * ({@link storedRowMemberOf}) when the column can store that name, else `null`.
 * A row written before the loader named objects, bound to an object longer
 * than {@link STORED_MEMBER_MAX_LENGTH}, cannot be named: it keeps the
 * object-less binding's place in its package's bucket of the key, and only a
 * write into that place collides with it. `undefined` for every other type.
 */
export function namedRowColumnOf(type: string, item: unknown, column?: unknown): string | null | undefined {
  if (!OWNER_KEYED_SLOT_TYPES.has(type)) return undefined;
  const member = storedRowMemberOf(type, item, column);
  return typeof member === 'string' && member.length <= STORED_MEMBER_MAX_LENGTH ? member : null;
}

/**
 * The key a plural read keeps one entry of a type stored by NAME per (every
 * type outside {@link PACKAGE_SLOTTED_STORE_TYPES}): the name, and for a
 * `field` bound to an object its object and name. {@link storedNameOf} reads
 * the name back. The registry itself still holds such a type by name alone,
 * so a reader keys what it takes from the registry with this too.
 */
export function namedEntryKey(type: string, name: string, data: unknown): string {
  const owner = OBJECT_OWNED_TYPES.has(type) ? boundObjectOf(data) : undefined;
  return owner === undefined ? name : `${owner}${OWNER_SEPARATOR}${name}`;
}

/**
 * [#31699 R3-B] The identity an unscoped plural read keeps one entry per, for
 * a bundled type stored per `(package, name)`: `(package, name, member)`, the
 * package being `packageId` else the one the item carries
 * ({@link storedItemPackageId}). `undefined` for every other type, whose
 * unscoped reads keep their own identity.
 */
export function bundleEntryKey(type: string, name: string, data: unknown, packageId?: string): string | undefined {
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type) || !isBundledStoreType(type)) return undefined;
  return JSON.stringify([packageId ?? storedItemPackageId(data) ?? null, name, storedBundleMemberOf(type, data) ?? null]);
}

/**
 * [#32517] The identity each entry of an unscoped plural read (`loadMany`,
 * `loadManyKeyed`) is kept once per, over every loader's entries in loader
 * order; `undefined` for an entry with no name (always kept).
 *
 *  - a type outside {@link PACKAGE_SLOTTED_STORE_TYPES}: its name, and for a
 *    `field` bound to an object its object and name ({@link namedEntryKey});
 *  - a bundled type: `(package, name, member)` ({@link bundleEntryKey}), as
 *    before;
 *  - an unbundled type stored per `(package, name)`: `(package, name)`, so two
 *    packages' items of one name are both kept, where a key of the name alone
 *    kept the first loader's one. An entry that carries no package, under a
 *    name exactly one package holds among the entries, is that holder's (D4:
 *    its customization, never a second item), so a one-holder name keeps one
 *    entry — the first, as before. One package's action bound to several
 *    objects is one `(package, name)` in a stored-row loader's own unscoped
 *    read (the binding saved last), on the `MemoryLoader` and on
 *    `DatabaseLoader` (whose rows are one per binding since #32651, its
 *    unscoped reads one per name); `list` and the loaders' `loadManySlots`
 *    serve every binding. With `perObject`, which the manager's reads over
 *    the loaders pass, an object-bound action is keyed by its object and name
 *    instead: two items a loader answers on two objects are two legal items
 *    (two files, each naming its object), and only an item of the same object
 *    and name is a duplicate across loaders.
 *
 * [#32681, ADR-0150 D4] For a type whose identity carries its owner
 * (`action`), an entry that carries no package is the name's one holder's
 * only when that holder binds the name to the entry's own object (or holds
 * the object-less name, for an object-less entry) — the holders of its
 * `(object, name)` ({@link entryIdentitiesOf}), as the store's write rule
 * counts them ({@link storeWriteKey}). Bound to an object no package binds
 * the name to, it is the environment's own item and keeps a key of its own.
 * FROM the name's one holder whatever object it was bound to: beside ALPHA's
 * `approve` on `account`, a package-less `approve` on `contact` was folded
 * into ALPHA's entry, so the unscoped read kept one of the two rows (the one
 * saved last), and the boot priming pass registered the `contact` row alone
 * (in the bare slot, a read naming ALPHA then answered it) or ALPHA's alone.
 * Under a name two or more packages hold the entry keeps a key of its own as
 * before ({@link pluralEntryCustomizedHolders} names the holder it customizes).
 */
export function pluralEntryKeys(
  type: string,
  entries: ReadonlyArray<{ readonly name: unknown; readonly data: unknown; readonly packageId?: string; readonly member?: string | null }>,
  options?: { readonly perObject?: boolean },
): Array<string | undefined> {
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type) || isBundledStoreType(type)) {
    return entries.map(({ name, data, packageId }) => (typeof name !== 'string'
      ? undefined
      : bundleEntryKey(type, name, data, packageId) ?? namedEntryKey(type, name, data)));
  }
  const packageOf = entries.map(({ data, packageId }) => (isPackageCaller(packageId) ? packageId : storedItemPackageId(data)));
  const holders = new Map<string, Set<string>>();
  entries.forEach(({ name }, at) => {
    const holder = packageOf[at];
    if (typeof name !== 'string' || holder === undefined) return;
    let held = holders.get(name);
    if (!held) holders.set(name, (held = new Set()));
    held.add(holder);
  });
  const identities = OWNER_KEYED_SLOT_TYPES.has(type) ? entryIdentitiesOf(type, entries, packageOf) : undefined;
  return entries.map(({ name }, at) => {
    if (typeof name !== 'string') return undefined;
    const identity = identities?.of[at] ?? name;
    const held = holders.get(name);
    const sole = held?.size === 1 ? [...held][0] : undefined;
    const customizes = sole !== undefined && (identities === undefined || identities.holders.get(identity)?.has(sole) === true);
    // [#37013] The platform's record is never a holder's customization: it
    // keeps a key of its own beside the holder's item.
    const holder = packageOf[at] ?? (customizes && !isPlatformOrigin(entries[at]!.data) ? sole : undefined);
    return JSON.stringify([holder ?? null, options?.perObject === true ? identity : name]);
  });
}

/**
 * [#32681] Each plural-read entry's identity for a type whose identity
 * carries its owner — the row's member (`storedRowMemberOf`, its column
 * first), else its body's object — and the packages holding each identity
 * among the entries (`packageOf`: each entry's package, `undefined` for none).
 */
function entryIdentitiesOf(
  type: string,
  entries: ReadonlyArray<{ readonly name: unknown; readonly data: unknown; readonly member?: string | null }>,
  packageOf: ReadonlyArray<string | undefined>,
): { of: Array<string | undefined>; holders: Map<string, Set<string>> } {
  const of = entries.map(({ name, data, member }) => (typeof name !== 'string'
    ? undefined
    : ownedIdentityOf(type, name, member !== undefined ? member : storedRowMemberOf(type, data))));
  const holders = new Map<string, Set<string>>();
  entries.forEach((_, at) => {
    const holder = packageOf[at];
    const identity = of[at];
    if (identity === undefined || holder === undefined) return;
    let held = holders.get(identity);
    if (!held) holders.set(identity, (held = new Set()));
    held.add(holder);
  });
  return { of, holders };
}

/**
 * [#32681, ADR-0150 D4] Of an unscoped plural read's `entries` (and the keys
 * {@link pluralEntryKeys} gave them), the package each entry that carries none
 * is the customization of, as the in-memory store files it once the boot
 * priming pass has registered the entries: an action bound to an object that
 * exactly one package binds the name to, under a name two or more packages
 * hold (each bound elsewhere). Such an entry keeps a key of its own in the
 * plural read, and the pass registers it after the packages' items, so the
 * store's write rule ({@link storeWriteKey}, by `(object, name)`) files it
 * into that holder's slot: a read naming the holder answers it. `undefined`
 * for every other entry — one with a package, one the plural read already
 * folded into its holder's entry (a name one package holds, bound to that
 * package's object), one no package or two packages hold the
 * `(object, name)` of, and every entry of a type whose identity is its name
 * (a name two packages hold has two holders of that identity too).
 */
export function pluralEntryCustomizedHolders(
  type: string,
  entries: ReadonlyArray<{ readonly name: unknown; readonly data: unknown; readonly packageId?: string; readonly member?: string | null }>,
  keys: ReadonlyArray<string | undefined>,
): Array<string | undefined> {
  if (!OWNER_KEYED_SLOT_TYPES.has(type)) return entries.map(() => undefined);
  const packageOf = entries.map(({ data, packageId }) => (isPackageCaller(packageId) ? packageId : storedItemPackageId(data)));
  const identities = entryIdentitiesOf(type, entries, packageOf);
  return entries.map(({ name }, at) => {
    if (typeof name !== 'string' || packageOf[at] !== undefined || keys[at] !== JSON.stringify([null, name])) return undefined;
    const held = identities.holders.get(identities.of[at]!);
    return held?.size === 1 ? [...held][0] : undefined;
  });
}

/** Every key of `store` addressing `name`: its bare slot and each package's slot. */
export function storeKeysNamed(store: ReadonlyMap<string, unknown> | undefined, type: string, name: string): string[] {
  if (!store) return [];
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type)) return store.has(name) ? [name] : [];
  return [...store.keys()].filter((key) => storedNameOf(key) === name);
}

/**
 * The packages holding a slot of `identity`, in the store's order, each once
 * ([#32517] a package holding several members of a bundle is one holder).
 */
function packageSlotsOf(store: ReadonlyMap<string, unknown>, identity: string): string[] {
  const holders: string[] = [];
  for (const key of store.keys()) {
    const packageId = slotPackageOf(key);
    if (packageId !== undefined && keyIdentityOf(key) === identity && !holders.includes(packageId)) holders.push(packageId);
  }
  return holders;
}

/** [#32517] Whether `store` holds any member of `slot`. */
function holdsSlot(store: ReadonlyMap<string, unknown>, slot: string): boolean {
  for (const key of store.keys()) if (slotOfKey(key) === slot) return true;
  return false;
}

/** [#37013] Whether `slot` (a package-less one) holds the platform's record, on any member. */
function holdsPlatformSlot(store: ReadonlyMap<string, unknown>, slot: string): boolean {
  for (const [key, item] of store) if (slotOfKey(key) === slot && isPlatformSlot(key, item)) return true;
  return false;
}

/**
 * [#32517] Of `slot`'s members in `store`, the key written last
 * ({@link writtenLast}) — the one item the slot held before a bundle's members
 * had keys of their own; the slot itself when none is held.
 *
 * A VIEW ({@link newSlotView}: a store assembled from what others hold, the
 * manager's view of a name the registry cannot answer) answers its first
 * member of the slot, the item that view kept for the slot when one key held
 * it. Its sources hand a slot's member written last first (the registry by
 * its write order, the `MemoryLoader`'s `loadSlots`), so the view answers what
 * they answer. [#32560] A view that inherited the registry's write order
 * ({@link inheritStoreWriteOrder}) answers by it for a slot the registry
 * holds, and its first member for a slot only a loader holds.
 *
 * [#32714] A view is declared where it is made, never inferred from a store
 * no write was recorded on: a store that is not a view answers by its write
 * order, as {@link lastWrittenKeyOf} does (the last member in the store's
 * order when none was recorded).
 */
export function latestMemberOf(store: ReadonlyMap<string, unknown>, slot: string): string {
  const members = [...store.keys()].filter((key) => slotOfKey(key) === slot);
  if (members.length === 0) return slot;
  const order = writeOrder.get(store);
  if (slotViews.has(store) && !members.some((key) => order?.has(key) === true)) return members[0]!;
  return writtenLast(store, members);
}

/**
 * [#32517] `keys` with each slot's member written last ({@link latestMemberOf})
 * moved in front of that slot's other members, slots in the order of their
 * first key. Unbundled keys come back in their order.
 */
export function latestMembersFirst(store: ReadonlyMap<string, unknown>, keys: readonly string[]): string[] {
  const ordered: string[] = [];
  for (const slot of new Set(keys.map(slotOfKey))) {
    const members = keys.filter((key) => slotOfKey(key) === slot);
    const latest = members.length > 1 ? writtenLast(store, members) : members[0]!;
    ordered.push(latest, ...members.filter((key) => key !== latest));
  }
  return ordered;
}

/**
 * [ADR-0150 D3, #32560] Whether a read naming no package of an action name
 * must be judged over the loaders' stored slots beside `store`'s (the
 * registry): `store` holds a package's slot of the name. The registry alone
 * then cannot say whether another package holds the name in a loader only (a
 * read would pick between two packages), nor whether the environment's own
 * item stands beside the package in a loader (it answers first), nor whether
 * a package-less slot of the registry is the environment's or the
 * platform's ({@link platformSlotsOf}). A name no package holds in the
 * registry is read there alone, as before: the extra loader read is spent on
 * the bare action reads that hit a package's slot in memory, and no other.
 */
export function judgesLoaderSlots(
  store: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
  packageId: string | null | undefined,
): boolean {
  return OWNER_KEYED_SLOT_TYPES.has(type) && !isPackageCaller(packageId)
    && storeKeysNamed(store, type, name).some((key) => slotPackageOf(key) !== undefined);
}

/**
 * [ADR-0150 D3, #32560] Of `registry`'s package-less slots of an action name,
 * the platform's: those no loader stores (`loaderStore`, the loaders' slots of
 * the name keyed as the store keys them, {@link slotStoreOf}). An item the
 * environment authored is stored, so a loader holds it on the same object; an
 * item only registered in memory (host code or a plugin) is the platform's,
 * as the protocol's bare action read tells them apart by the environment's
 * stored row. Empty for every other type.
 */
export function platformSlotsOf(
  registry: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
  loaderStore: ReadonlyMap<string, unknown>,
): Set<string> {
  if (!OWNER_KEYED_SLOT_TYPES.has(type)) return new Set();
  // [#37013] A slot the platform's registration stamped is the platform's
  // even where a loader stores it (`register` persists it).
  return new Set(storeKeysNamed(registry, type, name)
    .filter((key) => slotPackageOf(key) === undefined && (isPlatformOrigin(registry!.get(key)) || !loaderStore.has(key))));
}

/**
 * Where a write of `(type, name, data)` lands: the key it fills, and the keys
 * it replaces besides that one (the bare slot a package's first item takes
 * over). See the module doc's **write** rule. [#32517] A bundled type's
 * member fills its own key under the slot ({@link memberKeyOf}), and a
 * package's first item takes over the bare slot's SAME member only, as
 * `DatabaseLoader` binds the package-less row of the member it writes.
 */
export function storeWriteKey(
  store: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
  data: unknown,
): { key: string; replaces: string[] } {
  return slottedWriteKey(store, type, name, data, slotIdentityOf(type, name, data), true);
}

/**
 * {@link storeWriteKey} over `identity`; `members` keys a bundled type's
 * member under its slot ({@link memberKeyOf}), off for a store that holds
 * one entry per slot ({@link storeRowWriteKey}).
 */
function slottedWriteKey(
  store: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
  data: unknown,
  identity: string,
  members: boolean,
  platformSlot: (key: string) => boolean = (key) => isPlatformOrigin(store?.get(key)),
): { key: string; replaces: string[] } {
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type)) return { key: name, replaces: [] };
  const keyed = (slot: string): string => (members ? memberKeyOf(type, slot, data) : slot);
  if (!store) {
    const packageId = storedItemPackageId(data);
    return { key: keyed(packageId === undefined ? identity : slotKey(packageId, identity)), replaces: [] };
  }
  const holders = packageSlotsOf(store, identity);
  const packageId = storedItemPackageId(data);
  if (packageId === undefined) {
    // [#37013] The platform's record fills the name's bare slot, whatever
    // package holds the name: it is no package's customization (D4), and
    // ⛔ a package's slot of the name is never written by it.
    if (isPlatformOrigin(data)) return { key: keyed(identity), replaces: [] };
    return { key: keyed(holders.length === 1 ? slotKey(holders[0]!, identity) : identity), replaces: [] };
  }
  const others = holders.filter((holder) => holder !== packageId);
  const bare = keyed(identity);
  // [#37013] …and a package's first item takes over the bare slot only when
  // the environment's item is there: ⛔ never the platform's record, which
  // stays beside the package's.
  const takesOver = others.length === 0 && store.has(bare) && !platformSlot(bare);
  return { key: keyed(slotKey(packageId, identity)), replaces: takesOver ? [bare] : [] };
}

/**
 * [#32246] {@link storeWriteKey} for `DatabaseLoader`'s rows, which
 * `sys_metadata`'s unique key `(type, name, package_id, bundle_member)` holds
 * once per package of a name and member. [#32540] The row within the slot is
 * the one of the written body's member ({@link storedRowMemberOf}).
 *
 * [#32681, ADR-0150 D4] `store` is keyed by {@link storeRowSlotKey}, and the
 * write's holders are counted over its identity as {@link storeWriteKey}
 * counts them ({@link slotIdentityOf}): an action bound to an object by the
 * packages binding the name to THAT object. FROM by every package holding the
 * name, whatever object it binds it to: a package-less action bound to
 * `account` beside one package's `account` binding and another package's
 * `contact` one went into a package-less row (two holders), not the `account`
 * holder's row (its customization, D4); beside one package's `contact`
 * binding alone it went into that package's row, bound to `account`, a
 * binding the package never declared; and a package's first `account`
 * binding beside a package-less `account` row and another package's
 * `contact` binding was inserted beside the package-less row instead of
 * taking it over.
 */
export function storeRowWriteKey(
  store: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
  data: unknown,
  platformRow: (key: string) => boolean = () => false,
): { key: string; replaces: string[] } {
  // [#37013] `store`'s values are rows, not items: `platformRow` says which
  // row holds the platform's record, read off its body by the loader.
  return slottedWriteKey(store, type, name, data, slotIdentityOf(type, name, data), false, platformRow);
}

/**
 * [#37013] The `_provenance` a record the platform's own code registers
 * carries (`MetadataProvenanceSchema`, `@objectstack/spec/kernel`): a built-in
 * the host's code registers at boot, as cloud's AI runtime registers its
 * skills, agents and tools. ⛔ Only {@link MetadataManager.register} called
 * with `origin: 'platform'` stamps it. Every other write the metadata service
 * and the metadata protocol make strips it ({@link withoutPlatformOrigin}):
 * `register` without the option, `registerInMemory`, `save`, `rollback`, the
 * protocol's save door and its restore doors. A restore whose row is the
 * platform's own record is refused, never written, at all three restore
 * doors: the metadata service's `rollback`, and the protocol's
 * `rollbackMetaItem` and the restore limb of `revertCommit`
 * (`refusePlatformRecordRestore`), and so is a restore of a version the
 * platform registered into a package's row. Two undo writes of the metadata protocol
 * put a row back as the same operation found it, byte for byte: the undo of a
 * refused batch publish's landed promotions (`undoLandedPromotions`) and the
 * undo of a batch row the registry refused (`undoBatchRowWrite`); the mark
 * comes back only where the row held it. A stored row the boot pass
 * re-registers keeps it only when the row held it as read. A served body
 * carries it on its top level only when the stored item does (`getPublished`
 * included: the platform's own record's publish snapshot, served as the
 * answer, keeps the mark it carries at its top), and never on a snapshot
 * nested inside the answer.
 */
export const PLATFORM_PROVENANCE = 'platform';

/**
 * [#37013] The one place the platform's mark lives on an item, for every
 * metadata type: the item's own top-level `_provenance` key. ⛔ Never a key
 * nested in the body (an authored `metadata` record, a publish envelope's
 * body): what sits there is the author's data, not the mark. The store's
 * predicate, its stamp and strip, and every door that refuses or strips the
 * mark ({@link carriesPlatformStamp}, {@link withoutPlatformOrigin}) read
 * this one place, so a door and the store cannot disagree about it.
 */
function stampHolderOf(item: unknown): Record<string, unknown> | undefined {
  return item !== null && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : undefined;
}

/**
 * [#37013] Whether `item` carries the platform's mark at its one place
 * ({@link stampHolderOf}), whatever package it names. A door that stores an
 * authored body asks this to refuse the mark; the store's own reading of
 * whose item it is stays {@link isPlatformOrigin}.
 */
export function carriesPlatformStamp(item: unknown): boolean {
  return stampHolderOf(item)?._provenance === PLATFORM_PROVENANCE;
}

/**
 * [#37013] Whether `item` is a record the platform registered: its body
 * carries {@link PLATFORM_PROVENANCE} and it carries no package. A positive
 * mark, ⛔ never read off a missing package stamp: the environment's own item
 * carries no package either. A body naming a package is that package's item,
 * whatever `_provenance` it carries.
 */
export function isPlatformOrigin(item: unknown): boolean {
  return stampHolderOf(item)?._provenance === PLATFORM_PROVENANCE && storedItemPackageId(item) === undefined;
}

/**
 * [#37013] `item` with the platform origin stamped on its body: a copy, the
 * caller's object untouched. Any package stamp is left as it is, and then
 * the item is that package's ({@link isPlatformOrigin}).
 */
export function withPlatformOrigin(item: unknown): unknown {
  const body = stampHolderOf(item);
  if (!body || body._provenance === PLATFORM_PROVENANCE) return item;
  return { ...body, _provenance: PLATFORM_PROVENANCE };
}

/**
 * [#37013] `item` without the platform origin: a write that is not the
 * platform's never stores it. A copy when there was one to remove; the same
 * object otherwise, so an item carrying no such stamp is written as it was.
 */
export function withoutPlatformOrigin(item: unknown): unknown {
  const body = stampHolderOf(item);
  if (!body || body._provenance !== PLATFORM_PROVENANCE) return item;
  const { _provenance: _platform, ...rest } = body;
  return rest;
}

/**
 * [#37013] Of a name's slots, the platform's record: the package-less slot
 * whose item the platform registered ({@link isPlatformOrigin}), its member
 * written last for a bundled type. ⛔ Never a package's item, and never the
 * environment's own: `{ found: false }` when the platform holds no slot of
 * the name.
 */
export function readPlatformEntry(
  store: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
): { found: true; data: unknown } | { found: false } {
  if (!store) return { found: false };
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type)) {
    return store.has(name) && isPlatformOrigin(store.get(name)) ? { found: true, data: store.get(name) } : { found: false };
  }
  const keys = storeKeysNamed(store, type, name).filter((key) => slotPackageOf(key) === undefined && isPlatformOrigin(store.get(key)));
  return keys.length === 0 ? { found: false } : { found: true, data: store.get(writtenLast(store, keys)) };
}

/**
 * [#37013] Whether `key`, a slot of a by-package type holding `item`, is the
 * platform's record: package-less, and the item the platform registered.
 */
export function isPlatformSlot(key: string, item: unknown): boolean {
  return slotPackageOf(key) === undefined && isPlatformOrigin(item);
}

/**
 * [#37013] What a removal the platform makes takes out of the store: the
 * name's package-less slots that hold the platform's record
 * ({@link isPlatformSlot}), and ⛔ never a package's slot of the name nor the
 * environment's own item in the bare slot, however many packages hold the
 * name (nothing is refused: the removal names whose item it is).
 * `platformOnly` carries that scope to each loader's delete and each cluster
 * peer. A type outside {@link PACKAGE_SLOTTED_STORE_TYPES} keeps one item per
 * name, and the platform's removal takes it only when the platform's
 * registration wrote it: ⛔ never an item another writer stored under the name.
 */
export function storePlatformRemovalKeys(
  store: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
): { keys: string[]; platformOnly?: true } {
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type)) {
    return { keys: storeKeysNamed(store, type, name).filter((key) => isPlatformOrigin(store!.get(key))), platformOnly: true };
  }
  return { keys: storeKeysNamed(store, type, name).filter((key) => isPlatformSlot(key, store!.get(key))), platformOnly: true };
}

/** Whether a package id names a caller with a package (not empty, not the provenance sentinel). */
export function isPackageCaller(packageId: string | null | undefined): packageId is string {
  return typeof packageId === 'string' && packageId !== '' && packageId !== OVERLAY_SENTINEL;
}

/**
 * [ADR-0150 D3/D4, #32198] What a removal of `(type, name)` takes out of the
 * store: the keys it drops, and — for a type stored per `(package, name)`
 * removed by one package — that package, which the storage half deletes by
 * and the `deleted` announcement names.
 *
 *  - **naming a package**: every slot that package holds of the name — for an
 *    action, its object-less slot and each object-bound one (#32352), as
 *    `DatabaseLoader`'s one row per `(package, name)` and the door's
 *    `MemoryLoader` hold them; [#32517] a bundled type's every member of the
 *    slot; no key when it holds no slot of the name.
 *    ⛔ Never another package's item, and never the name's bare slot (the
 *    environment's own item, or a customization of a holder).
 *  - **naming none**: every slot of the name while at most one package holds
 *    it — the one item the bare-name map held, removed as it was. With two or
 *    more package holders the removal is refused before anything is touched,
 *    naming every holder ({@link PackageScopedNameRefusedError},
 *    `ambiguous-in-environment`, `409`): it never takes both, and it never
 *    picks one — not even where a read naming no package would resolve to a
 *    unique non-baseline holder, because a removal acts on what it names.
 *    [#32352] Holders are counted by PACKAGE over every slot of the name: an
 *    action two packages hold — on one object, on two objects, or one bound
 *    and one object-less — is two holders, as the by-name read counts them
 *    ({@link readStoreEntry}) and as `DatabaseLoader`'s row key `(package,
 *    name)` counts them, so the manager's judgment and the loader's own
 *    refusal agree. Over a store of items (the registry, the door's
 *    `MemoryLoader`, the manager's view of every loader) the refusal also
 *    names the object each package binds the name to; over `DatabaseLoader`'s
 *    row store, whose values are rows, it names the packages only. One
 *    package binding the name to several objects is one holder, and [#32517]
 *    one package holding several members of a bundle is one holder.
 *
 * A type outside {@link PACKAGE_SLOTTED_STORE_TYPES} keeps one item per name:
 * the name's key, whatever package is named, and no package to delete by.
 *
 * @throws {PackageScopedNameRefusedError} a removal naming no package of a
 *   name two or more packages hold.
 */
export function storeRemovalKeys(
  store: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
  packageId?: string | null,
  platformKeys?: ReadonlySet<string>,
): { keys: string[]; packageId?: string; packagelessOnly?: true } {
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type)) return { keys: storeKeysNamed(store, type, name) };
  const keys = storeKeysNamed(store, type, name);
  if (isPackageCaller(packageId)) {
    return { keys: keys.filter((key) => slotPackageOf(key) === packageId), packageId };
  }
  if (store) refuseSeveralPackages(store, type, name, keys, platformKeys);
  // [ADR-0150 D3, #32560] A removal naming none removes what a read naming
  // none answers: beside ONE package, an action name's package-less slots
  // (the environment's own item, which that read answers first) — never the
  // package's item the read does not answer. `packagelessOnly` says so, so
  // a store holding the package's item alone keeps it when the judgment is
  // carried to it (`MetadataLoaderDeleteOptions.packagelessOnly`).
  if (OWNER_KEYED_SLOT_TYPES.has(type)) {
    const packageless = keys.filter((key) => slotPackageOf(key) === undefined);
    if (packageless.length > 0 && packageless.length < keys.length) return { keys: packageless, packagelessOnly: true };
  }
  return { keys };
}

/**
 * [ADR-0150 D3, #32198, #32352] Refuse a removal naming no package of a name
 * `keys` (every slot of it) show two or more packages holding — on any of the
 * name's identities. Each package is named in the store's order; an action's
 * refusal also names the object each package binds the name to, when any slot
 * is bound (the by-name read's sentence, {@link refuseAcrossOwners}).
 *
 * @throws {PackageScopedNameRefusedError} two or more packages hold the name.
 */
function refuseSeveralPackages(
  store: ReadonlyMap<string, unknown>,
  type: string,
  name: string,
  keys: readonly string[],
  platformKeys?: ReadonlySet<string>,
): void {
  const objectsOf = new Map<string, Array<string | undefined>>();
  for (const key of keys) {
    const holder = slotPackageOf(key);
    if (holder === undefined) continue;
    const objects = objectsOf.get(holder) ?? [];
    objects.push(OWNER_KEYED_SLOT_TYPES.has(type) ? boundObjectOf(store.get(key)) : undefined);
    objectsOf.set(holder, objects);
  }
  // [#32560] An action name's package-less slots are holders too: the
  // platform's beside any package is refused, as the read refuses it, and
  // the environment's is named beside two packages, as the read names it.
  const packageless = OWNER_KEYED_SLOT_TYPES.has(type) ? keys.filter((key) => slotPackageOf(key) === undefined) : [];
  const platformBeside = objectsOf.size > 0 && packageless.some((key) => platformKeys?.has(key));
  if (objectsOf.size < 2 && !platformBeside) return;
  const others = packagelessHolders(store, packageless, platformKeys);
  const base: Omit<PackageScopedRefusal, 'message'> = {
    status: 'refused',
    reason: 'ambiguous-in-environment',
    type: type as PackageScopedResolvableType,
    name,
    callerPackageId: null,
    candidates: [
      ...[...objectsOf.keys()].map((holder) => ({ kind: 'package' as const, packageId: holder })),
      ...others.candidates,
    ],
  };
  const anyBound = [...objectsOf.values()].some((objects) => objects.some((object) => object !== undefined));
  const sentences = [...(anyBound ? [packageScopedActionOwnersSentence(objectsOf)] : []), ...others.sentences];
  const message = packageScopedRefusalMessage(base);
  throw new PackageScopedNameRefusedError({
    ...base,
    message: sentences.length > 0 ? `${message} ${sentences.join(' ')}` : message,
  });
}

/**
 * [ADR-0150 D3, #32365, #32560] How a refusal names an action name's
 * package-less slots `keys`: the environment's own item, and the platform's
 * for the keys `platformKeys` holds ({@link platformSlotsOf}), each with the
 * sentence naming the object(s) it binds the name to. Over `DatabaseLoader`'s
 * row store (whose values are rows, not items) a holder is named without its
 * sentence: a row does not say which object it binds.
 */
function packagelessHolders(
  store: ReadonlyMap<string, unknown>,
  keys: readonly string[],
  platformKeys: ReadonlySet<string> | undefined,
): { candidates: PackageScopedHolder[]; sentences: string[] } {
  const candidates: PackageScopedHolder[] = [];
  const sentences: string[] = [];
  const environment = keys.filter((key) => !platformKeys?.has(key));
  const platform = keys.filter((key) => platformKeys?.has(key) === true);
  const objectsOf = (held: readonly string[]): Array<string | undefined> | undefined =>
    held.some((key) => Array.isArray(store.get(key))) ? undefined : held.map((key) => boundObjectOf(store.get(key)));
  for (const [held, holder, whose] of [
    [environment, { kind: 'environment' as const }, 'The environment\'s own item'],
    [platform, { kind: 'platform' as const }, 'The platform\'s item'],
  ] as const) {
    if (held.length === 0) continue;
    candidates.push(holder);
    const objects = objectsOf(held);
    if (objects) sentences.push(packagelessOwnerSentence(whose, objects));
  }
  return { candidates, sentences };
}

/**
 * [ADR-0150 D3, #32246 R1/R1b] Refuse a write by name that cannot tell which
 * slot of `name` it means: `store` holds more than one slot of the name — two
 * packages', or a package's beside the name's package-less slot. The refusal
 * names every holder in the store's order (each package, and the environment
 * for the package-less slot), and nothing picks one. `DatabaseLoader`'s
 * rollback by name asks it over the name's rows. [#32517] Slots are counted,
 * never a bundle's members: one slot's two locales are one holder.
 *
 * @throws {PackageScopedNameRefusedError} two or more slots of the name.
 */
export function refuseSeveralSlots(store: ReadonlyMap<string, unknown> | undefined, type: string, name: string): void {
  const keys = [...new Set(storeKeysNamed(store, type, name).map(slotOfKey))];
  if (keys.length <= 1) return;
  const base: Omit<PackageScopedRefusal, 'message'> = {
    status: 'refused',
    reason: 'ambiguous-in-environment',
    type: type as PackageScopedResolvableType,
    name,
    callerPackageId: null,
    candidates: keys.map((key) => {
      const packageId = slotPackageOf(key);
      return packageId === undefined ? { kind: 'environment' as const } : { kind: 'package' as const, packageId };
    }),
  };
  throw new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
}

/**
 * [ADR-0150 D3/D4, #32351] Refuse a write that addresses `packageId` (the
 * package a rollback names, or the package whose version it restores; `null`
 * for the environment's package-less slot) when `store` holds no slot of
 * `name` for it: no row is that holder's to write, and ⛔ never another
 * holder's. The refusal names every holder of the name once, packages first,
 * then the environment (the exact-qualifier door's order). The caller answers a
 * name with no slot at all as its own miss and never asks this.
 *
 * @throws {PackageScopedNameRefusedError} always (`not-held-by-qualifier`).
 */
export function refuseSlotNotHeld(store: ReadonlyMap<string, unknown> | undefined, type: string, name: string, packageId: string | null): never {
  // [#32714] Each holder once, as `packageSlotsOf` and `refuseSeveralSlots`
  // count them: one package's two members of a bundle (or two bindings of an
  // action) are one holder, never two candidates.
  const holders = [...new Set(storeKeysNamed(store, type, name).map(slotPackageOf))];
  const base: Omit<PackageScopedRefusal, 'message'> = {
    status: 'refused',
    reason: 'not-held-by-qualifier',
    type: type as PackageScopedResolvableType,
    name,
    callerPackageId: packageId,
    candidates: [
      ...holders.filter((holder): holder is string => holder !== undefined).map((holder) => ({ kind: 'package' as const, packageId: holder })),
      ...(holders.includes(undefined) ? [{ kind: 'environment' as const }] : []),
    ],
  };
  throw new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
}

/**
 * The in-memory answer to a by-name read of `(type, name)`.
 *
 *  - `{ found: true, data }` — the store answers;
 *  - `{ found: false, settled: false }` — the store holds nothing for the
 *    read, and the loaders are asked as before;
 *  - `{ found: false, settled: true }` — the read names a package and only
 *    OTHER packages hold the name here: no item answers, and no loader's
 *    by-name copy is served in its place (⛔ never another package's item).
 *
 * For an action name bound to more than one owner (two objects, or an object
 * and the object-less key) the read cannot see the object: it answers the slot
 * written last among those it may read (a read naming a package: that
 * package's slots; one naming none: every identity's D3 answer), as the
 * bare-name map did. [#32244] A read naming none whose answers belong to two
 * or more packages is refused instead ({@link refuseAcrossOwners}): it would
 * pick one package's action over another's. [#32365] Otherwise a read naming
 * none answers a package-less slot first (the environment's own item, D3),
 * and a read naming a package answers that package's own slots first; the
 * slot written last decides only among those, except that one package's action
 * bound to no object answers before its actions bound to one
 * ({@link packageAnswerOf}). [#32517] A slot that holds a
 * bundle's members answers its member written last, as the slot keyed by
 * `(package, name)` alone held it.
 *
 * @throws {PackageScopedNameRefusedError} a read naming no package of a name
 *   two or more packages hold on one identity, or each on its own object
 *   (D3, `ambiguous-in-environment`).
 */
export function readStoreEntry(
  store: ReadonlyMap<string, unknown> | undefined,
  type: string,
  name: string,
  packageId?: string | null,
  platformKeys?: ReadonlySet<string>,
): { found: true; data: unknown } | { found: false; settled: boolean } {
  if (!store) return { found: false, settled: false };
  if (!PACKAGE_SLOTTED_STORE_TYPES.has(type)) {
    return store.has(name) ? { found: true, data: store.get(name) } : { found: false, settled: false };
  }
  const identities = [...new Set(storeKeysNamed(store, type, name).map(keyIdentityOf))];
  if (identities.length === 0) return { found: false, settled: false };
  const answers = identities.map((identity) => readIdentity(store, type, name, identity, packageId, platformKeys));
  const found = answers.filter((answer): answer is { key: string } => answer !== undefined && answer !== 'settled');
  if (found.length === 0) {
    return { found: false, settled: answers.some((answer) => answer === 'settled') };
  }
  // [#32517] Each slot answers its member written last; the picks below
  // judge slots, never members.
  const keys = found.map((answer) => latestMemberOf(store, answer.key));
  if (!isPackageCaller(packageId)) {
    refuseAcrossOwners(store, type, name, keys, platformKeys);
    // [ADR-0150 D3, #32365] The environment's own item answers first: a
    // package-less slot beside one package's answers, whatever object each
    // binds the name to, never the one written last between them.
    const packageless = keys.filter((key) => slotPackageOf(key) === undefined);
    if (packageless.length > 0) return { found: true, data: store.get(writtenLast(store, packageless)) };
    return { found: true, data: store.get(packageAnswerOf(store, type, keys)) };
  } else {
    // [#32365] …and a read naming a package is served that package's own
    // item first (D3 step 1), never the environment's item on another object
    // because it was written last; the package-less slot answers only where
    // the package holds no slot of the name.
    const own = keys.filter((key) => slotPackageOf(key) === packageId);
    if (own.length > 0) return { found: true, data: store.get(packageAnswerOf(store, type, own)) };
  }
  return { found: true, data: store.get(writtenLast(store, keys)) };
}

/**
 * [ADR-0150 D4] Which of one package's slots of a name a by-name read answers:
 * the action bound to no object, the one item the name alone is the whole key
 * of, else the slot written last. The schema registry's by-name read answers
 * the same one (`ItemsFacet.placePackageAction` in `@objectstack/objectql`).
 */
function packageAnswerOf(store: ReadonlyMap<string, unknown>, type: string, keys: readonly string[]): string {
  const objectLess = OWNER_KEYED_SLOT_TYPES.has(type)
    ? keys.find((key) => boundObjectOf(store.get(key)) === undefined)
    : undefined;
  return objectLess ?? writtenLast(store, keys);
}

/**
 * [ADR-0150 D3, #32244] A read naming no package of an action name that two
 * or more packages each hold on its own object (or one on an object and one
 * object-less): every identity has one holder, so no identity refuses, yet the
 * read cannot see the object and answered the one written last, which is a
 * pick between two packages' actions. Refused here, naming each package with
 * the object it binds the name to (`ambiguous-in-environment`, `409`).
 *
 * One package binding the name to two objects is one holder: the read answers
 * one of them ({@link packageAnswerOf}). A package-less item beside one package's
 * is not two packages: [#32365] it answers first ({@link readStoreEntry}).
 * Beside two packages it is named too (`environment`).
 *
 * @throws {PackageScopedNameRefusedError} when `keys` span two or more packages.
 */
function refuseAcrossOwners(
  store: ReadonlyMap<string, unknown>,
  type: string,
  name: string,
  keys: readonly string[],
  platformKeys?: ReadonlySet<string>,
): void {
  if (!OWNER_KEYED_SLOT_TYPES.has(type) || keys.length < 2) return;
  const objectsOf = new Map<string, Array<string | undefined>>();
  const packageless: string[] = [];
  for (const key of keys) {
    const packageId = slotPackageOf(key);
    if (packageId === undefined) {
      packageless.push(key);
      continue;
    }
    const objects = objectsOf.get(packageId) ?? [];
    objects.push(boundObjectOf(store.get(key)));
    objectsOf.set(packageId, objects);
  }
  // [#32560] The platform's item beside any package answers no one either:
  // it is not the environment's own item, which alone answers first.
  const platformBeside = objectsOf.size > 0 && packageless.some((key) => platformKeys?.has(key));
  if (objectsOf.size < 2 && !platformBeside) return;
  // [#32365] …and the package-less item beside them is named too: a refusal
  // names every candidate, and with two packages it answers no one.
  const others = packagelessHolders(store, packageless, platformKeys);
  const base: Omit<PackageScopedRefusal, 'message'> = {
    status: 'refused',
    reason: 'ambiguous-in-environment',
    type: type as PackageScopedResolvableType,
    name,
    callerPackageId: null,
    candidates: [
      ...[...objectsOf.keys()].map((packageId) => ({ kind: 'package' as const, packageId })),
      ...others.candidates,
    ],
  };
  const sentences = [packageScopedActionOwnersSentence(objectsOf), ...others.sentences];
  throw new PackageScopedNameRefusedError({
    ...base,
    message: `${packageScopedRefusalMessage(base)} ${sentences.join(' ')}`,
  });
}

/** [#32365, #32560] The sentence a refusal appends for the environment's own (or the platform's) item(s) of an action name. */
function packagelessOwnerSentence(whose: string, objects: ReadonlyArray<string | undefined>): string {
  const named = [...new Set(objects)].map((object) => (object === undefined ? 'no object' : `object "${object}"`));
  return `${whose} binds it to ${named.join(' and ')}.`;
}

/**
 * One identity's answer to a by-name read: the slot that answers, `'settled'`
 * when the read names a package and only other packages hold the identity, or
 * `undefined` when nothing does. See the module doc's **read** rule.
 */
function readIdentity(
  store: ReadonlyMap<string, unknown>,
  type: string,
  name: string,
  identity: string,
  packageId: string | null | undefined,
  platformKeys?: ReadonlySet<string>,
): { key: string } | 'settled' | undefined {
  const holders = packageSlotsOf(store, identity);
  // [#37013] The platform's record answers no read naming a package: it is
  // never that package's item, and the package's own item may be stored in a
  // loader the caller reads next.
  if (holders.length === 0) {
    return holdsSlot(store, identity) && !(isPackageCaller(packageId) && holdsPlatformSlot(store, identity)) ? { key: identity } : undefined;
  }
  if (isPackageCaller(packageId)) {
    return holders.includes(packageId) ? { key: slotKey(packageId, identity) } : 'settled';
  }
  const resolution = resolvePackageScopedHolders(
    { type: type as PackageScopedResolvableType, name, callerPackageId: null },
    packageScopedHolderSource(holders.map((holder) => [holder, slotKey(holder, identity)] as const)),
    () => new Set<string>(),
  );
  if (resolution.status === 'refused') {
    // [ADR-0150 D3, #32365] An action name's package-less slot — on this
    // identity (a customization it cannot say whose) or on another object —
    // answers no one beside two packages either, and the refusal names it:
    // every candidate is named.
    const packageless = OWNER_KEYED_SLOT_TYPES.has(type)
      ? storeKeysNamed(store, type, name).filter((key) => slotPackageOf(key) === undefined)
      : [];
    if (packageless.length === 0) throw new PackageScopedNameRefusedError(resolution);
    const others = packagelessHolders(store, packageless, platformKeys);
    const base: Omit<PackageScopedRefusal, 'message'> = {
      ...resolution,
      candidates: [...resolution.candidates, ...others.candidates],
    };
    throw new PackageScopedNameRefusedError({
      ...base,
      message: `${packageScopedRefusalMessage(base)} ${others.sentences.join(' ')}`,
    });
  }
  return resolution.status === 'resolved' ? { key: resolution.item as string } : undefined;
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a package answer carries of an installed package, and how a served
 * package saved back keeps what the answer withheld.
 *
 * A package is a container: its manifest holds items of most metadata types,
 * and each type already states what of an item is a credential
 * (`metadata-type-redaction.ts`). This module applies those same statements
 * inside the container, so a package answer and the item's own door give one
 * verdict. It is the built-in redactor of the type `package`; the lookup comes
 * in as a parameter, because the registry that owns the lookup imports this
 * module.
 *
 * Where no schema can say which key is a credential, the value is withheld
 * whole, ⛔ never served on a guess:
 *
 *  - a manifest or record key nobody declares, or whose declaration was
 *    removed ({@link PACKAGE_MANIFEST_SERVED_KEYS},
 *    {@link PACKAGE_RECORD_SERVED_KEYS});
 *  - the `config` of a datasource whose driver ships no contract here;
 *  - an entry of a collection whose type has a redactor, when the entry is not
 *    a shape that redactor reads;
 *  - an install's `settings`, an open record.
 *
 * Seed `records` are withheld too: they are an app's data, read through the
 * data doors under the caller's record access. An entry keeps its address (the
 * object, the key, the mode).
 *
 * A withheld value is ABSENT from the answer, or emptied in place (a seed's
 * `records: []`, an unreadable `config: {}`), never a mask string, which is the
 * posture of every redactor: such a place means "unchanged" when the served
 * form is saved back ({@link restorePackageValues}).
 */

import { resolveDriverId } from '../data/driver/config-registry.zod';
import { PLURAL_TO_SINGULAR } from '../meta-spelling/manifest-collection-spelling';
import { METADATA_READ_DECORATIONS } from './metadata-read-decorations';
import { METADATA_PROTECTION_FIELD_KEYS } from './protection-field-keys';
import type { MetadataCarryForwardRetirement, MetadataRedactionResult, MetadataTypeRedactor } from './metadata-type-redaction';

/** Answers the read-path redactor of a metadata type, `getMetadataTypeRedactor`'s contract. */
type RedactorLookup = (type: string) => MetadataTypeRedactor | undefined;

/** Answers what an incoming body retires, `getMetadataTypeCarryForwardRetirement`'s contract. */
type RetirementLookup = (type: string) => MetadataCarryForwardRetirement | undefined;

type Dict = Record<string, unknown>;

/**
 * The manifest keys a package answer carries: the keys
 * `AssembledPackageBodySchema` declares and still accepts. Written out, and
 * held equal to the schema by a test, so a key added to the manifest is served
 * by a decision taken here and never by default.
 */
export const PACKAGE_MANIFEST_SERVED_KEYS: readonly string[] = [
  'id', 'namespace', 'defaultDatasource', 'version', 'type', 'scope', 'installModes', 'name', 'description',
  'permissions', 'objects', 'datasources', 'dependencies', 'contributes', 'data', 'capabilities',
  'navigationContributions', 'engine', 'engines', 'runtime', 'packaging', 'main', 'integrity', 'functions',
  'datasourceMapping', 'translations', 'objectExtensions', 'picklists', 'picklistExtensions', 'apps', 'views',
  'forms', 'pages', 'dashboards', 'reports', 'datasets', 'actions', 'flows', 'jobs', 'emailTemplates', 'docs',
  'books', 'positions', 'positionExtensions', 'permissionExtensions', 'sharingRules', 'queues',
  'assignmentRules', 'apis', 'webhooks', 'agents', 'tools', 'skills', 'aiContexts', 'knowledgeSources', 'hooks',
  'mappings', 'analyticsCubes', 'connectors', 'requires', 'tiers',
];

/**
 * The keys of an installed-package RECORD a package answer carries: what
 * `InstalledPackageSchema` declares but `settings`, and the two verdicts the
 * doors stamp beside it.
 */
export const PACKAGE_RECORD_SERVED_KEYS: readonly string[] = [
  'manifest', 'source', 'status', 'enabled', 'installedAt', 'updatedAt', 'installedVersion', 'previousVersion',
  'statusChangedAt', 'errorMessage', 'upgradeHistory', 'registeredNamespaces', 'writable', 'disableable',
];

/** The platform's own annotations, on a record and on a manifest alike. */
const ANNOTATION_KEYS: readonly string[] = [...METADATA_PROTECTION_FIELD_KEYS, ...METADATA_READ_DECORATIONS];

const MANIFEST_KEYS = new Set<string>([...PACKAGE_MANIFEST_SERVED_KEYS, ...ANNOTATION_KEYS]);
const RECORD_KEYS = new Set<string>([...PACKAGE_RECORD_SERVED_KEYS, ...ANNOTATION_KEYS]);

/** The manifest key holding seeds: not a metadata collection, so no type redactor reads it. */
const SEED_COLLECTION = 'data';

const isDict = (value: unknown): value is Dict => !!value && typeof value === 'object' && !Array.isArray(value);

/** The metadata type a manifest key collects, by OWN key. */
const collectionType = (key: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(PLURAL_TO_SINGULAR, key) ? PLURAL_TO_SINGULAR[key] : undefined;

/** One entry as served, `undefined` when it is withheld whole. */
type ServedEntry = { value: unknown; redactedKeys: string[]; notCarriedForwardKeys?: readonly string[] };

/** Apply `serve` to each entry of a collection, written as a list or as a map. */
function serveEntries(
  collection: unknown,
  path: string,
  redactedKeys: string[],
  serve: (entry: unknown) => ServedEntry | undefined,
): unknown {
  const one = (entry: unknown, at: string, keep: (value: unknown) => void): boolean => {
    const served = serve(entry);
    if (!served) {
      redactedKeys.push(at);
      return true;
    }
    keep(served.value);
    redactedKeys.push(...served.redactedKeys.map((key) => (key ? `${at}.${key}` : at)));
    return served.value !== entry;
  };
  let changed = false;
  if (Array.isArray(collection)) {
    const out: unknown[] = [];
    collection.forEach((entry, index) => {
      changed = one(entry, `${path}.${index}`, (value) => out.push(value)) || changed;
    });
    return changed ? out : collection;
  }
  const out: Dict = {};
  for (const [name, entry] of Object.entries(collection as Dict)) {
    changed = one(entry, `${path}.${name}`, (value) => { out[name] = value; }) || changed;
  }
  return changed ? out : collection;
}

function serveSeed(entry: unknown): ServedEntry | undefined {
  if (!isDict(entry)) return undefined;
  if (entry.records === undefined || (Array.isArray(entry.records) && entry.records.length === 0)) {
    return { value: entry, redactedKeys: [] };
  }
  return { value: { ...entry, records: [] }, redactedKeys: ['records'] };
}

function serveItem(type: string, redactor: MetadataTypeRedactor, entry: unknown): ServedEntry | undefined {
  // A path or glob names a file of the package; the items are not in it.
  if (typeof entry === 'string') return { value: entry, redactedKeys: [] };
  if (!isDict(entry)) return undefined;
  let item: Dict = entry;
  const redactedKeys: string[] = [];
  if (type === 'datasource' && entry.config !== undefined && resolveDriverId(entry.driver) === undefined
    && !(isDict(entry.config) && Object.keys(entry.config).length === 0)) {
    item = { ...entry, config: {} };
    redactedKeys.push('config');
  }
  const result = redactor(item);
  return {
    value: result.redactedKeys.length > 0 ? result.item : item,
    redactedKeys: [...redactedKeys, ...result.redactedKeys],
    notCarriedForwardKeys: result.notCarriedForwardKeys,
  };
}

function redactManifest(manifest: Dict, prefix: string, redactorFor: RedactorLookup): MetadataRedactionResult {
  const redactedKeys: string[] = [];
  const out: Dict = {};
  for (const [key, value] of Object.entries(manifest)) {
    if (value === undefined) {
      out[key] = value;
      continue;
    }
    if (!MANIFEST_KEYS.has(key)) {
      redactedKeys.push(`${prefix}${key}`);
      continue;
    }
    const type = collectionType(key);
    const redactor = type === undefined ? undefined : redactorFor(type);
    if (key !== SEED_COLLECTION && !redactor) {
      out[key] = value;
      continue;
    }
    if (typeof value !== 'object' || value === null) {
      redactedKeys.push(`${prefix}${key}`);
      continue;
    }
    out[key] = serveEntries(value, `${prefix}${key}`, redactedKeys, (entry) =>
      key === SEED_COLLECTION ? serveSeed(entry) : serveItem(type!, redactor!, entry));
  }
  return redactedKeys.length > 0 ? { item: out, redactedKeys } : { item: manifest, redactedKeys };
}

/**
 * The redactor of the type `package`: an installed-package record (its
 * `manifest` and the lifecycle around it), or a manifest on its own.
 *
 * Pure and idempotent; a body with nothing to withhold is answered by
 * reference.
 */
export function redactPackageItem(item: Dict, redactorFor: RedactorLookup): MetadataRedactionResult {
  if (!('manifest' in item)) {
    const served = redactManifest(item, '', redactorFor);
    return { item: served.item, redactedKeys: served.redactedKeys.sort() };
  }
  const redactedKeys: string[] = [];
  const out: Dict = {};
  for (const [key, value] of Object.entries(item)) {
    if (value !== undefined && (!RECORD_KEYS.has(key) || (key === 'manifest' && value !== null && !isDict(value)))) {
      redactedKeys.push(key);
      continue;
    }
    if (key === 'manifest' && isDict(value)) {
      const served = redactManifest(value, 'manifest.', redactorFor);
      out[key] = served.item;
      redactedKeys.push(...served.redactedKeys);
      continue;
    }
    out[key] = value;
  }
  return redactedKeys.length > 0 ? { item: out, redactedKeys: redactedKeys.sort() } : { item, redactedKeys };
}

// ---------------------------------------------------------------------------
// The way back
// ---------------------------------------------------------------------------

/** Structural equality over JSON-shaped values. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => same(value, b[i]));
  }
  if (!isDict(a) || !isDict(b)) return false;
  const keys = Object.keys(a).filter((key) => a[key] !== undefined);
  return keys.length === Object.keys(b).filter((key) => b[key] !== undefined).length
    && keys.every((key) => same(a[key], b[key]));
}

/** An entry's identity in its list: its `id`, or what a package author names it by. */
function identityOf(entry: unknown): string | undefined {
  if (typeof entry === 'string') return `glob:${entry}`;
  if (!isDict(entry)) return undefined;
  for (const key of ['id', 'name', 'key', 'object']) {
    const value = entry[key];
    if (typeof value === 'string' && value !== '') return `${key}:${value}`;
  }
  return undefined;
}

/** Where the entry of each identity stands; an identity two entries share names neither. */
function placesByIdentity(entries: readonly unknown[]): Map<string, number> {
  const found = new Map<string, number>();
  const shared = new Set<string>();
  entries.forEach((entry, index) => {
    const identity = identityOf(entry);
    if (identity === undefined) return;
    if (found.has(identity)) shared.add(identity);
    found.set(identity, index);
  });
  for (const identity of shared) found.delete(identity);
  return found;
}

/** Whether `shown` can be `full` with parts left out. */
function isPartOf(shown: unknown, full: unknown): boolean {
  if (Array.isArray(shown) && Array.isArray(full)) {
    let next = 0;
    for (const entry of full) if (next < shown.length && isPartOf(shown[next], entry)) next += 1;
    return next === shown.length;
  }
  if (!isDict(shown) || !isDict(full)) return shown === full;
  return Object.entries(shown).every(([key, value]) =>
    value === undefined || (full[key] !== undefined && isPartOf(value, full[key])));
}

/** Where an entry stands in the shown list, `null` when it was left out, `undefined` when nothing tells. */
type Place = number | null | undefined;

/**
 * The line-up that keeps the order and has the most entries shown unchanged:
 * where one entry holds every field of another, the one shown in full is the
 * one that was served. `undefined` when no line-up places every shown entry.
 */
function lineUpInOrder(full: readonly unknown[], shown: readonly unknown[]): Place[] | undefined {
  const leftOut = full.length - shown.length;
  if (leftOut < 0) return undefined;
  // `best[at][skipped]`: the unchanged entries from `at` on, with `skipped` left out before it; -1 when none fits.
  const best = Array.from({ length: full.length + 1 }, () => new Array<number>(leftOut + 2).fill(-1));
  best[full.length]![leftOut] = 0;
  const taken = (at: number, skipped: number): number => {
    const after = best[at + 1]![skipped]!;
    if (at < skipped || after < 0 || !isPartOf(shown[at - skipped], full[at])) return -1;
    return after + (same(shown[at - skipped], full[at]) ? 1 : 0);
  };
  for (let at = full.length - 1; at >= 0; at -= 1) {
    for (let skipped = Math.min(at, leftOut); skipped >= 0; skipped -= 1) {
      best[at]![skipped] = Math.max(taken(at, skipped), best[at + 1]![skipped + 1]!);
    }
  }
  if (best[0]![0]! < 0) return undefined;
  let skipped = 0;
  return full.map((_entry, at) => {
    if (taken(at, skipped) === best[at]![skipped]) return at - skipped;
    skipped += 1;
    return null;
  });
}

/** Lines the entries of `full` up with `shown`: the same list in the same order, some entries left out and others narrowed. */
function lineUp(full: readonly unknown[], shown: readonly unknown[]): Place[] {
  if (full.length === shown.length) return full.map((_entry, index) => index);
  const places = lineUpInOrder(full, shown);
  if (places) return places;
  const fullAt = placesByIdentity(full);
  const shownAt = placesByIdentity(shown);
  return full.map((entry) => {
    const identity = identityOf(entry);
    if (identity === undefined || !fullAt.has(identity)) return undefined;
    return shownAt.get(identity) ?? (shown.some((other) => identityOf(other) === identity) ? undefined : null);
  });
}

/** Gives one place its withheld value back: what was sent, what is stored, what the read served of it. */
type Restore = (incoming: unknown, stored: unknown, served: unknown) => unknown;

function restoreDict(incoming: Dict, stored: Dict, served: Dict, restore: Restore = restoreValue): Dict {
  const out: Dict = { ...incoming };
  for (const [key, value] of Object.entries(stored)) {
    if (value === undefined) continue;
    if (served[key] === undefined) {
      if (incoming[key] === undefined) out[key] = value;
    } else if (incoming[key] !== undefined) {
      out[key] = restore(incoming[key], value, served[key]);
    }
  }
  return out;
}

/**
 * An entry is known by its identity. One that has none, or shares it, is known
 * by being sent back exactly as served, wherever it stands; ⛔ where that could
 * be more than one stored entry, nothing is given back, because a value never
 * goes to an entry it may not belong to.
 */
function restoreList(
  incoming: readonly unknown[],
  stored: readonly unknown[],
  served: readonly unknown[],
  places: readonly Place[],
  restore: Restore = restoreValue,
): unknown[] {
  const storedAt = placesByIdentity(stored);
  const incomingAt = placesByIdentity(incoming);

  /** The stored entry an entry sent as served stands for: the first of two alike is the first of the two stored. */
  const sentAsServed = (entry: unknown, index: number): number | undefined => {
    const alike = stored.flatMap((_entry, at) => {
      const place = places[at];
      return typeof place === 'number' && same(entry, served[place]) ? [at] : [];
    });
    const sent = incoming.flatMap((other, at) => (same(entry, other) ? [at] : []));
    if (alike.length === sent.length) return alike[sent.indexOf(index)];
    return sent.length < alike.length && alike.every((at) => same(stored[at], stored[alike[0]!])) ? alike[0] : undefined;
  };

  const out: Array<{ value: unknown; from: number | undefined }> = incoming.map((entry, index) => {
    const identity = identityOf(entry);
    const named = identity === undefined ? undefined : storedAt.get(identity);
    const from = named ?? sentAsServed(entry, index);
    const place = from === undefined ? undefined : places[from];
    // Two entries sent under one stored identity cannot be told apart.
    const known = typeof place === 'number' && (named === undefined || incomingAt.has(identity!));
    return { value: known ? restore(entry, stored[from!], served[place]) : entry, from };
  });

  // An entry left out whole is kept, behind the one it stood behind.
  stored.forEach((entry, at) => {
    if (places[at] !== null) return;
    const identity = identityOf(entry);
    const named = identity !== undefined && storedAt.has(identity);
    if (incoming.some((sent) => (named ? identityOf(sent) === identity : same(sent, entry)))) return;
    let index = out.length;
    while (index > 0 && !((out[index - 1]!.from ?? Infinity) < at)) index -= 1;
    if (index === 0) index = out.findIndex(({ from }) => from !== undefined);
    out.splice(index < 0 ? out.length : index, 0, { value: entry, from: at });
  });
  return out.map(({ value }) => value);
}

function restoreValue(incoming: unknown, stored: unknown, served: unknown): unknown {
  if (same(stored, served)) return incoming;
  if (same(incoming, served)) return stored;
  if (isDict(incoming) && isDict(stored) && isDict(served)) return restoreDict(incoming, stored, served);
  if (Array.isArray(incoming) && Array.isArray(stored) && Array.isArray(served)) {
    return restoreList(incoming, stored, served, lineUp(stored, served));
  }
  return incoming;
}

/**
 * `stored` as far as it may be given back to this caller: a part their own
 * answer did not carry, and that they send all the same, holds only what its
 * masked form shows, so nothing is completed there. A part they do not send is
 * whole, and is kept.
 */
function withinAnswer(stored: unknown, masked: unknown, served: unknown, sent: unknown): unknown {
  if (sent === undefined || same(masked, served)) return stored;
  if (served === undefined) return masked;
  if (isDict(stored) && isDict(masked) && isDict(served) && isDict(sent)) {
    const out: Dict = {};
    for (const [key, value] of Object.entries(stored)) {
      out[key] = masked[key] === undefined ? value : withinAnswer(value, masked[key], served[key], sent[key]);
    }
    return out;
  }
  if (Array.isArray(stored) && Array.isArray(masked) && Array.isArray(served) && Array.isArray(sent)) {
    const maskedAt = lineUp(stored, masked);
    const servedAt = lineUp(masked, served);
    return stored.map((entry, index) => {
      const at = maskedAt[index];
      if (typeof at !== 'number') return entry;
      const place = servedAt[at];
      const identity = identityOf(entry);
      const match = sent.find((other) =>
        (identity !== undefined && identityOf(other) === identity) || same(other, masked[at]));
      return withinAnswer(entry, masked[at], typeof place === 'number' ? served[place] : undefined, match);
    });
  }
  return masked;
}

/** Every list element inside `item` that carries an `id`, by the key of its list and the `id`; one two elements share is left out. */
function elementsById(item: unknown): Map<string, Dict> {
  const found = new Map<string, Dict>();
  const shared = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isDict(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (Array.isArray(value)) {
        for (const element of value) {
          if (!isDict(element) || typeof element.id !== 'string' || element.id === '') continue;
          const address = `${key}:${element.id}`;
          if (found.has(address)) shared.add(address);
          found.set(address, element);
        }
      }
      visit(value);
    }
  };
  visit(item);
  for (const address of shared) found.delete(address);
  return found;
}

/**
 * An element the author MOVED inside the item (a flow node taken into a loop
 * body) keeps its `id` and what was withheld from it, while the place it was
 * stored at no longer holds it. It is found by that `id` among the lists of
 * the same key, exactly one or none.
 */
function restoreMoved(item: unknown, stored: unknown, served: unknown): unknown {
  const storedBy = elementsById(stored);
  const servedBy = elementsById(served);
  const withheldFrom = [...storedBy.keys()].filter((address) =>
    servedBy.has(address) && !same(storedBy.get(address), servedBy.get(address)));
  if (withheldFrom.length === 0) return item;
  const itemBy = elementsById(item);
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (!isDict(node)) return node;
    const out: Dict = {};
    for (const [key, value] of Object.entries(node)) {
      out[key] = Array.isArray(value)
        ? value.map((element) => {
          const address = isDict(element) ? `${key}:${String(element.id)}` : '';
          return visit(withheldFrom.includes(address) && itemBy.has(address)
            ? restoreValue(element, storedBy.get(address), servedBy.get(address))
            : element);
        })
        : visit(value);
    }
    return out;
  };
  return visit(item);
}

/** `stored` with the value the read served at the dotted `path`: a retired value is not there to be given back. */
function withoutRetired(stored: unknown, served: unknown, path: string): unknown {
  const segments = path.split('.');
  // A key may itself hold a dot, so the shortest key the body holds is tried first.
  for (let cut = 1; cut <= segments.length; cut += 1) {
    const key = segments.slice(0, cut).join('.');
    const rest = segments.slice(cut).join('.');
    if (Array.isArray(stored)) {
      if (!Object.prototype.hasOwnProperty.call(stored, key) || !Array.isArray(served)) return stored;
      return stored.map((value, index) => (String(index) === key ? withoutRetired(value, served[index], rest) : value));
    }
    if (!isDict(stored)) return stored;
    if (!Object.prototype.hasOwnProperty.call(stored, key)) continue;
    const shown = isDict(served) ? served[key] : undefined;
    if (rest === '') {
      const { [key]: _retired, ...kept } = stored;
      return shown === undefined ? kept : { ...kept, [key]: shown };
    }
    const next = withoutRetired(stored[key], shown, rest);
    if (next !== stored[key]) return { ...stored, [key]: next };
  }
  return stored;
}

/**
 * ⛔ A value given back never lands where the next read would SERVE it.
 *
 * What a redactor withholds follows from the item it is handed (a flow node's
 * kind, a datasource's driver), and the author may have changed that. So a
 * value given back is kept only where the next read shows exactly what the
 * author sent; anywhere else the author's own value stands.
 */
function keptWhereWithheld(restored: unknown, sent: unknown, shown: unknown): unknown {
  if (same(restored, sent) || same(shown, sent)) return restored;
  if (isDict(restored) && isDict(sent) && isDict(shown)) {
    const out: Dict = {};
    for (const [key, value] of Object.entries(restored)) {
      if (sent[key] !== undefined) out[key] = keptWhereWithheld(value, sent[key], shown[key]);
      else if (shown[key] === undefined) out[key] = value;
    }
    return out;
  }
  if (Array.isArray(restored) && Array.isArray(sent) && Array.isArray(shown)
    && restored.length === sent.length && restored.length === shown.length) {
    return restored.map((value, index) => keptWhereWithheld(value, sent[index], shown[index]));
  }
  return sent;
}

/** Give one item of a collection its credentials back, under the rules its own type's save follows. */
function restoreItem(type: string, redactor: MetadataTypeRedactor, retirement: MetadataCarryForwardRetirement | undefined): Restore {
  return (sent, stored, served) => {
    if (same(stored, served) || !isDict(sent) || !isDict(stored)) return restoreValue(sent, stored, served);
    const masked = serveItem(type, redactor, stored);
    const retired = [...(masked?.notCarriedForwardKeys ?? []), ...(retirement?.(sent, stored) ?? [])];
    // A config withheld whole belongs to the driver it was written for.
    const driverOf = (item: Dict) => resolveDriverId(item.driver) ?? item.driver;
    if (type === 'datasource' && driverOf(sent) !== driverOf(stored) && resolveDriverId(stored.driver) === undefined) {
      retired.push('config');
    }
    const kept = retired.reduce<unknown>((item, path) => withoutRetired(item, served, path), stored);
    let restored = restoreMoved(restoreValue(sent, kept, served), kept, served);
    // Taking a value out can change what is withheld beside it, so to a fixed point; each round only takes out.
    for (;;) {
      const next = keptWhereWithheld(restored, sent, serveItem(type, redactor, restored)?.value);
      if (same(next, restored)) return restored;
      restored = next;
    }
  };
}

/**
 * What to store when a served package comes back: `incoming`, with the stored
 * value at every place the read withheld it and the author left as served.
 *
 * `served` is what the read gives THIS caller for `stored`, so a part the
 * caller was not served is kept as well. Everything the author changed is
 * their word: a new value is stored as sent, a part or an entry they were
 * served and removed stays removed.
 *
 * An item follows the rules its own type's save follows (the carry-forward of
 * `@objectstack/metadata-protocol`), read from the same three facts:
 *
 *  - a position the redactor names in `notCarriedForwardKeys`, and one the
 *    incoming body retires (`getMetadataTypeCarryForwardRetirement`: a
 *    datasource that names another driver, or binds
 *    `external.credentialsRef`), is not given back. The answer of a package
 *    save does not name it;
 *  - a value is given back only where the next read withholds it again
 *    ({@link keptWhereWithheld});
 *  - an element moved inside its item is followed by its `id`.
 *
 * Two limits, both on the side of giving nothing back: an entry with no
 * identity of its own is followed only while it is sent exactly as served
 * ({@link restoreList}), and a part this caller was not served is stored as
 * they send it ({@link withinAnswer}).
 *
 * Reads three JSON-shaped values and changes none of them. The two lookups
 * come in as parameters, for the reason the module note gives.
 */
export function restorePackageValues(
  incoming: Dict,
  stored: Dict,
  served: Dict,
  redactorFor: RedactorLookup,
  retirementFor: RetirementLookup,
): Dict {
  // First what this caller alone was not served, still without its credentials.
  const masked = redactManifest(stored, '', redactorFor).item;
  const sent = restoreDict(incoming, masked, served);
  const out: Dict = { ...sent };
  for (const [key, value] of Object.entries(withinAnswer(stored, masked, served, incoming) as Dict)) {
    if (value === undefined) continue;
    if (masked[key] === undefined) {
      if (sent[key] === undefined) out[key] = value;
      continue;
    }
    if (sent[key] === undefined) continue;
    const type = collectionType(key);
    const redactor = type === undefined ? undefined : redactorFor(type);
    const seeds = key === SEED_COLLECTION;
    // A collection whose type withholds nothing is served as it is stored.
    if (!seeds && !redactor) continue;
    // Seed records are withheld whatever the seed says, so they need no second look.
    const restore = seeds ? restoreValue : restoreItem(type!, redactor!, retirementFor(type!));
    const [now, shown] = [sent[key], masked[key]];
    if (Array.isArray(now) && Array.isArray(value) && Array.isArray(shown)) {
      let next = 0;
      const places = value.map((entry) => (isDict(entry) || (!seeds && typeof entry === 'string') ? next++ : null));
      out[key] = restoreList(now, value, shown, places, restore);
    } else if (isDict(now) && isDict(value) && isDict(shown)) {
      out[key] = restoreDict(now, value, shown, restore);
    }
  }
  return out;
}

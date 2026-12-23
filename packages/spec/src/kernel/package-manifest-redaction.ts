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
 * A withheld value is ABSENT from the answer, never a mask string, which is
 * the posture of every redactor: absence means "unchanged" when the served
 * form is saved back ({@link restoreWithheldPackageValues}).
 */

import { refusedCredentialKeys } from '../data/datasource-credential-redaction';
import { resolveDriverId } from '../data/driver/config-registry.zod';
import { PLURAL_TO_SINGULAR } from '../meta-spelling/manifest-collection-spelling';
import { METADATA_READ_DECORATIONS } from './metadata-read-decorations';
import { METADATA_PROTECTION_FIELD_KEYS } from './protection-field-keys';
import type { MetadataRedactionResult, MetadataTypeRedactor } from './metadata-type-redaction';

/** Answers the read-path redactor of a metadata type, `getMetadataTypeRedactor`'s contract. */
type RedactorLookup = (type: string) => MetadataTypeRedactor | undefined;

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
type ServedEntry = { value: unknown; redactedKeys: string[] };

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
  return { value: result.redactedKeys.length > 0 ? result.item : item, redactedKeys: [...redactedKeys, ...result.redactedKeys] };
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

/** An entry's identity in its list: what a package author names it by. */
function identityOf(entry: unknown): string | undefined {
  if (typeof entry === 'string') return `glob:${entry}`;
  if (!isDict(entry)) return undefined;
  for (const key of ['name', 'id', 'key', 'object']) {
    const value = entry[key];
    if (typeof value === 'string' && value !== '') return `${key}:${value}`;
  }
  return undefined;
}

/** The entries by identity; an identity two entries share names neither. */
function byIdentity(entries: readonly unknown[]): Map<string, unknown> {
  const found = new Map<string, unknown>();
  const shared = new Set<string>();
  for (const entry of entries) {
    const identity = identityOf(entry);
    if (identity === undefined) continue;
    if (found.has(identity)) shared.add(identity);
    found.set(identity, entry);
  }
  for (const identity of shared) found.delete(identity);
  return found;
}

function restoreDict(incoming: Dict, stored: Dict, served: Dict): Dict {
  const out: Dict = { ...incoming };
  for (const [key, value] of Object.entries(stored)) {
    if (value === undefined) continue;
    if (served[key] === undefined) {
      if (incoming[key] === undefined) out[key] = value;
    } else if (incoming[key] !== undefined) {
      out[key] = restoreValue(incoming[key], value, served[key]);
    }
  }
  return out;
}

function restoreList(incoming: readonly unknown[], stored: readonly unknown[], served: readonly unknown[]): unknown[] {
  const storedBy = byIdentity(stored);
  const servedBy = byIdentity(served);
  const incomingBy = byIdentity(incoming);
  const out = incoming.map((entry, index) => {
    const identity = identityOf(entry);
    if (identity !== undefined && storedBy.has(identity) && servedBy.has(identity) && incomingBy.has(identity)) {
      return restoreValue(entry, storedBy.get(identity), servedBy.get(identity));
    }
    // No identity to go by: only an entry still standing where it was served.
    return stored.length === served.length && same(entry, served[index])
      ? restoreValue(entry, stored[index], served[index])
      : entry;
  });
  for (const [identity, entry] of storedBy) {
    if (!servedBy.has(identity) && !incoming.some((sent) => identityOf(sent) === identity)
      && !served.some((shown) => identityOf(shown) === identity)) {
      out.push(entry);
    }
  }
  return out;
}

function restoreValue(incoming: unknown, stored: unknown, served: unknown): unknown {
  if (same(stored, served)) return incoming;
  if (same(incoming, served)) return stored;
  if (isDict(incoming) && isDict(stored) && isDict(served)) return restoreDict(incoming, stored, served);
  if (Array.isArray(incoming) && Array.isArray(stored) && Array.isArray(served)) {
    return restoreList(incoming, stored, served);
  }
  return incoming;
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
 * A credential belongs to the connection it was given for, so a datasource
 * that names another driver than the stored one gets nothing back, and one
 * that binds `external.credentialsRef` does not get its inline credentials
 * back: the rules the datasource's own save follows.
 *
 * Reads three JSON-shaped values and changes none of them.
 */
export function restoreWithheldPackageValues(incoming: Dict, stored: Dict, served: Dict): Dict {
  const restored = restoreDict(incoming, stored, served);
  if (Array.isArray(incoming.datasources) && Array.isArray(stored.datasources) && Array.isArray(restored.datasources)) {
    const incomingBy = byIdentity(incoming.datasources);
    const storedBy = byIdentity(stored.datasources);
    restored.datasources = restored.datasources.map((entry) => {
      const identity = identityOf(entry);
      const sent = identity === undefined ? undefined : incomingBy.get(identity);
      const had = identity === undefined ? undefined : storedBy.get(identity);
      if (!isDict(entry) || !isDict(sent) || !isDict(had)) return entry;
      const driverOf = (item: Dict) => resolveDriverId(item.driver) ?? item.driver;
      if (driverOf(sent) !== driverOf(had)) return sent;
      const bound = isDict(sent.external) && typeof sent.external.credentialsRef === 'string' && sent.external.credentialsRef !== '';
      if (!bound || !isDict(entry.config)) return entry;
      // A bound reference replaces the inline credential slots, and only those.
      const config: Dict = { ...entry.config };
      const sentConfig = isDict(sent.config) ? sent.config : {};
      for (const key of resolveDriverId(sent.driver) === undefined ? Object.keys(config) : refusedCredentialKeys(sent.driver)) {
        if (sentConfig[key] === undefined) delete config[key];
      }
      return { ...entry, config };
    });
  }
  return restored;
}

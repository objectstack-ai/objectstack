// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5, D7] What `os push` sends, worked out before anything is
 * written, and the sending.
 *
 * Every write is conditional on what was read: a save and a delete carry the
 * version they replace, a new item says it is new. The changed files go up as
 * drafts and are published in one batch, all or nothing. Until that batch is
 * accepted, nobody sees any of it, and a refusal takes the drafts back.
 */

import { documentKeyOfItem, documentsOf, itemKey, itemsOf, sameDocument, sameItem, sameValue, type StoredItem, type StoredItems } from './documents.js';
import { describeDocument, documentKey, readPackageSource, type Document, type FolderFiles, type PackageSource } from './package-source.js';
import { SyncRequestError, issueLines, type ServedPackage, type ServerDraft, type SyncServer } from './server.js';
import { PACKAGE_INDEX_FILE, type SourceReader } from './source-file.js';
import { SYNCED_MANIFEST_KEYS, syncedManifest, type SyncState } from './state.js';
import { SYNCED_TYPES, type SyncedFolder } from './synced-types.js';
import { newPackageFolder, withBarrelLine } from './write-source.js';

/** One item the push saves. */
export interface PushedItem extends Pick<StoredItem, 'type' | 'name' | 'body'> {
  /** The version it replaces, or null when it is new. */
  replaces: string | null;
  file: string;
}

export interface PushPlan {
  create: boolean;
  /** The manifest keys to change on the server, when any does. */
  manifest: Record<string, unknown> | null;
  save: PushedItem[];
  remove: StoredItem[];
  /** The items that already are what the files say, as the server holds them. */
  settled: StoredItems;
  /** What a person reads before saying yes, a line each. */
  lines: string[];
}

/** Why nothing can be pushed as things stand, a line for each reason. */
export class PushStop extends Error {
  constructor(message: string, readonly reasons: readonly string[], readonly remedy?: string) {
    super(message);
  }
}

export interface PushInput {
  id: string;
  source: PackageSource;
  state: SyncState | null;
  /** What the server holds, or null when it holds no such package. */
  served: ServedPackage | null;
  replace: boolean;
}

export function planPush({ id, source, state, served, replace }: PushInput): PushPlan {
  const manifest = source.manifest.value;
  const namespace = String(manifest.namespace ?? '');
  const items: StoredItems = served?.items ?? new Map();
  const now = documentsOf(items, source.docs, true);
  // An absent package is created whole, whatever the last sync recorded.
  const was = served && state ? documentsOf(state.items, source.docs, true).docs : null;

  const held = syncedManifest(served?.manifest ?? {});
  const declared = syncedManifest(manifest);
  if (served) {
    const fixed = Object.keys(manifest).filter((key) => key !== 'syncable' && !(SYNCED_MANIFEST_KEYS as readonly string[]).includes(key) && !sameValue(manifest[key], served.manifest[key]));
    if (fixed.length > 0) {
      throw new PushStop(`These keys of the manifest are fixed when a package is created, and the server holds another value:`, fixed.map((key) => `${key}: ${JSON.stringify(manifest[key])} in the files, ${JSON.stringify(served.manifest[key]) ?? 'nothing'} on the server`));
    }
  }

  const send = new Set<string>();
  const drop = new Set<string>();
  const notPulled: string[] = [];
  for (const key of new Set([...source.docs.keys(), ...now.docs.keys(), ...(was?.keys() ?? [])])) {
    const here = source.docs.get(key);
    const there = now.docs.get(key);
    if (sameDocument(here?.value, there?.value) && (here === undefined) === (there === undefined)) continue;
    const before = was?.get(key);
    // With no sync recorded nobody can tell which side is newer, an item that only the files hold included.
    const moved = was ? !sameDocument(before?.value, there?.value) || (before === undefined) !== (there === undefined) : served !== null;
    if (moved && !replace) notPulled.push(nameOf(key));
    else if (here) send.add(key);
    else if (there) drop.add(key);
  }
  if (!replace) for (const { item } of now.refused) notPulled.push(`${item.type} '${item.name}'`);
  const manifestDiffers = served !== null && !sameValue(held, declared);
  if (manifestDiffers && !replace && !(state && sameValue(state.manifest, held))) notPulled.push('the manifest');
  if (notPulled.length > 0) {
    throw state
      ? new PushStop('The server holds changes that are not in these files:', notPulled, 'Pull first, then push again.')
      : new PushStop('The files and the server both hold this package, they differ, and no earlier sync is recorded here:', notPulled, "Pass --replace to make the server equal to the files. Pull with --replace to do the opposite.");
  }

  const save: PushedItem[] = [];
  const remove = [...items.values()].filter((item) => drop.has(documentKeyOfItem(item)) || (replace && now.refused.some((r) => r.item === item)));
  const settled: StoredItems = new Map();
  for (const doc of source.docs.values()) {
    const wanted = itemsOf(doc, namespace, items);
    const names = new Set(wanted.map(itemKey));
    for (const item of wanted) {
      const stored = items.get(itemKey(item));
      if (stored && (!send.has(documentKey(doc)) || sameItem(item.type, item.body, stored.body))) settled.set(itemKey(item), stored);
      else save.push({ ...item, replaces: stored?.version ?? null, file: doc.file });
    }
    if (!send.has(documentKey(doc))) continue;
    for (const item of items.values()) if (documentKeyOfItem(item) === documentKey(doc) && !names.has(itemKey(item)) && !remove.includes(item)) remove.push(item);
  }
  // What names another item goes before the item it names.
  const rank = (item: StoredItem): number => -SYNCED_TYPES.findIndex((f) => f.type === item.type);
  remove.sort((a, b) => rank(a) - rank(b));

  // A key the files do not declare any more is emptied: that door takes no removal.
  const taken = Object.fromEntries(Object.keys(held).filter((key) => !(key in declared)).map((key) => [key, key === 'dependencies' ? {} : '']));
  const patch = served && (manifestDiffers || served.manifest.syncable !== true) ? { ...declared, ...taken, syncable: true } : null;
  return {
    create: served === null,
    manifest: patch,
    save,
    remove,
    settled,
    lines: [
      ...(served ? [] : [`create the package '${id}'`]),
      ...(manifestDiffers ? [`change the manifest (${SYNCED_MANIFEST_KEYS.filter((k) => !sameValue(held[k], declared[k])).join(', ')})`] : patch ? ['mark the package as synced (`syncable: true`)'] : []),
      ...save.map((item) => `${items.has(itemKey(item)) ? 'change' : 'add'} ${item.type} '${item.name}'`),
      ...remove.map((item) => `delete ${item.type} '${item.name}'${item.type === 'object' ? ' (its table and records stay in the database)' : ''}`),
    ],
  };
}

const nameOf = (key: string): string => describeDocument({ type: key.slice(0, key.indexOf('/')) as Document['type'], name: key.slice(key.indexOf('/') + 1) });

export interface Refusal {
  what: string;
  file?: string;
  message: string;
  details: readonly string[];
}

export interface PushOutcome {
  /** Set when the publish may have happened and the server did not say: why, and the changes in question. */
  unknown?: { message: string; changes: string[] };
  /** Set when the batch was refused: what was wrong, and nothing of the package's items changed. */
  refused?: { reasons: Refusal[]; undiscarded: string[] };
  /** Deletes that did not go through: the publish stands. */
  undeleted: Refusal[];
  commitId?: string;
  /** Objects the server published and could not take into use at once. */
  unregistered: string[];
}

export interface SendInput {
  id: string;
  server: SyncServer;
  reader: SourceReader;
  source: PackageSource;
  folder: FolderFiles;
  state: SyncState | null;
  served: ServedPackage | null;
  /** The pending drafts that are this push's own, by item key, with their versions. */
  adopted: ReadonlyMap<string, string | null>;
  /** `object/NAME` of each change that may lose data. */
  allowDataLoss: ReadonlySet<string>;
  record(state: SyncState): void;
}

/**
 * The pending drafts a push may publish as its own: each is exactly what the
 * files send. Any other stops it, because the batch publishes every draft of
 * the package.
 */
export async function adoptDrafts(id: string, server: SyncServer, plan: PushPlan, drafts: readonly ServerDraft[]): Promise<Map<string, string | null>> {
  const adopted = new Map<string, string | null>();
  const foreign: string[] = [];
  for (const { type, name } of drafts) {
    const mine = plan.save.find((item) => item.type === type && item.name === name);
    const draft = mine && await server.draft(id, type, name);
    if (mine && draft && sameItem(mine.type, mine.body, (draft.body ?? {}) as Record<string, unknown>)) adopted.set(itemKey(mine), draft.version);
    else foreign.push(`${type} '${name}'`);
  }
  if (foreign.length > 0) {
    throw new PushStop('The server holds drafts that a push would publish with its own changes:', foreign, 'Publish or discard them in Studio, then push again.');
  }
  return adopted;
}

export async function sendPush(plan: PushPlan, input: SendInput): Promise<PushOutcome> {
  const { id, server, reader, source, folder, served, record } = input;
  const manifest = source.manifest.value;
  const pkg = `package=${encodeURIComponent(id)}`;
  const itemPath = (item: Pick<StoredItem, 'type' | 'name'>, query = ''): string => `/meta/${item.type}/${encodeURIComponent(item.name)}?${pkg}${query}`;
  let state: SyncState = served && input.state ? input.state : { items: new Map(), manifest: syncedManifest(served?.manifest ?? {}), files: newPackageFolder(manifest) };
  const keep = (next: Partial<SyncState>): void => record(state = { ...state, ...next });

  if (plan.create) {
    await server.request('POST', '/packages', { manifest });
    keep({ manifest: syncedManifest(manifest) });
  } else if (plan.manifest) {
    const again = await server.package(id);
    if (!again || !sameValue(syncedManifest(again.manifest), syncedManifest(served!.manifest))) {
      throw new PushStop('The package was changed on the server while this ran:', ['the manifest'], 'Pull first, then push again.');
    }
    await server.request('PATCH', `/packages/${encodeURIComponent(id)}`, plan.manifest);
    keep({ manifest: syncedManifest(manifest), files: new Map(state.files).set(PACKAGE_INDEX_FILE, folder.get(PACKAGE_INDEX_FILE)!) });
  }

  const outcome: PushOutcome = { undeleted: [], unregistered: [] };
  /** The drafts this push wrote or took over, with the version a discard answers to. */
  const drafts = new Map(input.adopted);
  const refuse = async (reasons: Refusal[]): Promise<PushOutcome> => {
    const undiscarded: string[] = [];
    for (const [key, version] of drafts) {
      const item = plan.save.find((i) => itemKey(i) === key)!;
      try {
        await server.request('DELETE', itemPath(item, '&state=draft'), undefined, version ? { 'If-Match': version } : {});
      } catch (error) {
        undiscarded.push(`${item.type} '${item.name}': ${(error as Error).message}`);
      }
    }
    return { ...outcome, refused: { reasons, undiscarded } };
  };

  if (plan.save.length > 0) {
    const refusals: Refusal[] = [];
    for (const item of plan.save) {
      if (drafts.has(itemKey(item))) continue;
      try {
        const { version } = await saveDraft(server, item, itemPath(item, `&mode=draft${item.replaces === null ? '&createOnly=true' : ''}`), input.allowDataLoss);
        drafts.set(itemKey(item), typeof version === 'string' ? version : null);
      } catch (error) {
        if (!(error instanceof SyncRequestError)) throw error;
        refusals.push(refusalOf(item, error));
        // With no answer the next request gets none either.
        if (error.status === 0) break;
      }
    }
    if (refusals.length > 0) return refuse(refusals);

    const failed = (error: unknown): Refusal[] => {
      if (!(error instanceof SyncRequestError)) throw error;
      return [{ what: 'the publish', message: error.message, details: error.issues }];
    };
    let moved: string[];
    try {
      moved = await movedSince(id, server, served, drafts);
    } catch (error) {
      return refuse(failed(error));
    }
    if (moved.length > 0) return refuse(moved.map((what) => ({ what, message: 'It changed on the server while this ran. Pull first, then push again.', details: [] })));

    // The next push compares afresh, and takes over the drafts of this one that are still there.
    const unknown = (message: string): PushOutcome => ({ ...outcome, unknown: { message, changes: plan.save.map((i) => `${i.type} '${i.name}'`) } });
    let answer: Record<string, unknown>;
    try {
      answer = await server.request('POST', `/packages/${encodeURIComponent(id)}/publish-drafts`, { message: 'os push' });
    } catch (error) {
      const reasons = failed(error);
      // Only a 4xx says that the server did not do it.
      const { status } = error as SyncRequestError;
      return status >= 400 && status < 500 ? refuse(reasons) : unknown(reasons[0]!.message);
    }
    if (answer.outcome === 'nothing_to_publish') {
      return unknown('The server found no draft of this push. Somebody published or discarded them while it ran.');
    }
    if (answer.outcome === 'refused' || (answer.success === false && answer.outcome !== 'published_unregistered')) {
      const items = (Array.isArray(answer.failed) ? answer.failed : []) as Array<Record<string, unknown>>;
      return refuse(items.map((f) => {
        const item = plan.save.find((i) => i.type === f.type && i.name === f.name);
        const details = issueLines(f.issues);
        return { what: `${String(f.type)} '${String(f.name)}'`, ...(item ? { file: item.file } : {}), message: details.length > 0 ? details[0]! : String(f.error), details: details.slice(1) };
      }));
    }
    if (answer.success !== true && answer.outcome !== 'published_unregistered') return unknown(`${server.url} answered the publish without saying what it did.`);
    const versions = new Map((Array.isArray(answer.published) ? answer.published as StoredItem[] : []).map((p) => [`${p.type}/${p.name}`, p.version]));
    if (typeof answer.commitId === 'string') outcome.commitId = answer.commitId;
    outcome.unregistered = (Array.isArray(answer.unregistered) ? answer.unregistered as Array<Record<string, unknown>> : []).map((i) => `${String(i.type)} '${String(i.name)}'`);
    for (const { type, name, body } of plan.save) plan.settled.set(`${type}/${name}`, { type, name, body, version: versions.get(`${type}/${name}`) ?? drafts.get(`${type}/${name}`) ?? null });
  }

  const owed = new Map(plan.remove.map((item) => [itemKey(item), item]));
  const settle = (): void => keep({
    items: new Map([...plan.settled, ...owed]),
    files: withUndeleted(reader, id, folder, input.state?.files, [...owed.values()]),
  });
  settle();
  for (const item of plan.remove) {
    try {
      await server.request('DELETE', itemPath(item), undefined, item.version ? { 'If-Match': item.version } : {});
      owed.delete(itemKey(item));
      settle();
    } catch (error) {
      if (!(error instanceof SyncRequestError)) throw error;
      outcome.undeleted.push(refusalOf(item, error));
    }
  }
  return outcome;
}

async function saveDraft(server: SyncServer, item: PushedItem, path: string, allow: ReadonlySet<string>): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = item.replaces === null ? {} : { 'If-Match': item.replaces };
  try {
    return await server.request('PUT', path, item.body, headers);
  } catch (error) {
    if (!(error instanceof SyncRequestError) || !losesData(error) || !allow.has(itemKey(item))) throw error;
    return server.request('PUT', `${path}&force=true`, item.body, headers);
  }
}

const losesData = (error: SyncRequestError): boolean => error.code === 'DESTRUCTIVE_CHANGE';

function refusalOf(item: Pick<StoredItem, 'type' | 'name'> & { file?: string }, error: SyncRequestError): Refusal {
  const base = { what: `${item.type} '${item.name}'`, ...(item.file === undefined ? {} : { file: item.file }) };
  if (losesData(error)) {
    return { ...base, message: 'It would lose data, or hide it:', details: [...error.issues, `If that is meant, pass --allow-data-loss ${itemKey(item)}`] };
  }
  if (error.code === 'METADATA_CONFLICT') return { ...base, message: 'It changed on the server while this ran. Pull first, then push again.', details: [] };
  return { ...base, message: error.message, details: error.issues };
}

/** The items, and the drafts, that are not as they were read when the push began. */
async function movedSince(id: string, server: SyncServer, served: ServedPackage | null, drafts: ReadonlyMap<string, string | null>): Promise<string[]> {
  const before = served?.items ?? new Map<string, StoredItem>();
  const now = await server.items(id);
  const moved = [...new Set([...before.keys(), ...now.keys()])].filter((key) => before.get(key)?.version !== now.get(key)?.version);
  const foreign: ServerDraft[] = [];
  for (const { type, name } of await server.drafts(id)) {
    const mine = drafts.get(`${type}/${name}`);
    if (mine === undefined || (mine !== null && await server.draftVersion(id, type, name) !== mine)) foreign.push({ type, name });
  }
  return [...moved.map((key) => `${key.slice(0, key.indexOf('/'))} '${key.slice(key.indexOf('/') + 1)}'`), ...foreign.map(({ type, name }) => `a draft of ${type} '${name}'`)];
}

/**
 * The folder a push records as synced: as it is, with the files whose items
 * are still on the server, so that the next push sees them as deleted again.
 */
function withUndeleted(reader: SourceReader, id: string, folder: FolderFiles, before: FolderFiles | undefined, owed: readonly StoredItem[]): FolderFiles {
  let files = folder;
  const was = before && owed.length > 0 ? readPackageSource(reader, id, before).docs : new Map<string, never>();
  for (const item of owed) {
    const doc = was.get(documentKeyOfItem(item));
    if (!doc || files.has(doc.file)) continue;
    const [dir, name] = doc.file.split('/') as [SyncedFolder, string];
    files = withBarrelLine(reader, new Map(files).set(doc.file, before!.get(doc.file)!), dir, doc.exportName, name);
  }
  return files;
}

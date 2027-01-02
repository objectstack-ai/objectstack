// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5, D7] What `os push` sends, worked out before anything is
 * written, and the sending.
 *
 * Every write is conditional on what was read: a save and a delete carry the
 * version they replace, a new item says it is new. The changed files go up as
 * drafts and are published in one batch, all or nothing. The batch names them,
 * each with the versions this push saw, so nobody else's draft goes with it and
 * nobody's save is lost under it. Until it is accepted, nobody sees any of it,
 * and a refusal takes the drafts back. What is sent is written down first, so
 * that the next command settles a push that was cut off.
 */

import { documentKeyOfItem, documentsOf, itemKey, itemsOf, sameItem, sameMeaning, sameValue, type StoredItem, type StoredItems } from './documents.js';
import { describeKey, documentKey, readPackageSource, type FolderFiles, type PackageSource } from './package-source.js';
import { accessLines, quoted } from './access.js';
import { differencesOf } from './differences.js';
import { addressNote, scriptNote } from './scripts.js';
import { SyncRequestError, each, issueLines, type ServedPackage, type ServerDraft, type SyncServer } from './server.js';
import { PACKAGE_INDEX_FILE, type SourceReader } from './source-file.js';
import { NO_COMMON_SYNC_REMEDY, SYNCED_MANIFEST_KEYS, noCommonSync, syncedManifest, type SyncState, type UnfinishedPush } from './state.js';
import { readAs } from './stored-form.js';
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

/** A stop because the server is not as it was read, or as the last sync left it: a pull brings the files up to it. */
export class MovedStop extends PushStop {
  constructor(message: string, reasons: readonly string[]) {
    super(message, reasons, 'Pull first, then push again.');
  }
}

export interface PushInput {
  id: string;
  source: PackageSource;
  state: SyncState | null;
  /** What the server holds, or null when it holds no such package. */
  served: ServedPackage | null;
  replace: boolean;
  /** Set when there is a record of a sync and the server is not the one it was made with. */
  elsewhere?: boolean;
  /** The items that may lose data, by item key. */
  allowDataLoss?: ReadonlySet<string>;
}

export function planPush({ id, source, state, served, replace, elsewhere = false, allowDataLoss }: PushInput): PushPlan {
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
    if (sameMeaning(here, there)) continue;
    const before = was?.get(key);
    // With no sync recorded nobody can tell which side is newer, an item that only the files hold included.
    const moved = was ? !sameMeaning(before, there) : served !== null;
    if (moved && !replace) notPulled.push(describeKey(key));
    else if (here) send.add(key);
    else if (there) drop.add(key);
  }
  if (!replace) for (const { item } of now.refused) notPulled.push(`${item.type} '${item.name}'`);
  const manifestDiffers = served !== null && !sameValue(held, declared);
  if (manifestDiffers && !replace && !(state && sameValue(state.manifest, held))) notPulled.push('the manifest');
  if (notPulled.length > 0) {
    throw state
      ? new MovedStop('The server holds changes that are not in these files:', notPulled)
      : new PushStop(`${noCommonSync(elsewhere)}:`, notPulled, NO_COMMON_SYNC_REMEDY);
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

  /** The rights an item gives and takes, or what changes of one whose loss a flag allows: the yes is to these lines. */
  const detailsOf = (item: PushedItem): string[] => {
    const stored = items.get(itemKey(item));
    const access = accessLines(item, stored);
    if (access.length > 0 || !stored || !(replace || allowDataLoss?.has(itemKey(item)))) return access;
    return differencesOf(readAs(item.type, stored.body), readAs(item.type, item.body));
  };

  const deleteNote = (item: StoredItem): string => {
    if (item.type === 'object') return ' (its table and records stay in the database)';
    if (item.type === 'permission' || item.type === 'position') return ' (refused by the server while anybody holds it)';
    return item.type === 'form' ? addressNote(undefined, item.body) : '';
  };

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
      ...save.flatMap((item) => [
        `${items.has(itemKey(item)) ? 'change' : 'add'} ${item.type} '${item.name}'${scriptNote(item, items.get(itemKey(item)))}`,
        ...detailsOf(item).map((line) => `  ${line}`),
      ]),
      ...remove.map((item) => `delete ${item.type} '${item.name}'${deleteNote(item)}`),
    ],
  };
}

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
  /** Drafts of others that a server too old to publish a part of a package published with the push. */
  alsoPublished: string[];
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
  /** The drafts of an earlier push that say something else than the files do now. */
  stale: readonly StaleDraft[];
  /** `object/NAME` of each change that may lose data. */
  allowDataLoss: ReadonlySet<string>;
  record(state: SyncState): void;
  /** Write down what is sent next, or, with null, that the end of it is known. */
  note(push: UnfinishedPush | null): void;
}

export interface StaleDraft extends ServerDraft {
  version: string | null;
}

/**
 * The pending drafts a push may publish as its own: each is exactly what the
 * files send. A draft that says what an `unfinished` push sent, and the files
 * do not any more, is `stale`: this push takes it back. Any other draft of an
 * item the push changes or deletes stops it. A draft of any other item is
 * `left`: the batch names its own drafts, so that one stays as it is.
 */
export async function adoptDrafts(id: string, server: SyncServer, plan: PushPlan, drafts: readonly ServerDraft[], unfinished: UnfinishedPush | null = null): Promise<{ adopted: Map<string, string | null>; stale: StaleDraft[]; left: string[] }> {
  const adopted = new Map<string, string | null>();
  const stale: StaleDraft[] = [];
  const foreign: string[] = [];
  const left: string[] = [];
  for (const { type, name } of drafts) {
    const key = `${type}/${name}`;
    const mine = plan.save.find((item) => itemKey(item) === key);
    const sent = unfinished?.sent.get(key);
    const draft = mine || sent ? await server.draft(id, type, name) : undefined;
    const says = (item: Pick<StoredItem, 'type' | 'body'> | undefined): boolean => item !== undefined && sameItem(item.type, item.body, (draft!.body ?? {}) as Record<string, unknown>);
    if (says(mine)) adopted.set(key, draft!.version);
    else if (says(sent)) stale.push({ type, name, version: draft!.version });
    else (mine || plan.remove.some((item) => itemKey(item) === key) ? foreign : left).push(whatOf(key));
  }
  if (foreign.length > 0) throw draftedByAnother(foreign);
  return { adopted, stale, left };
}

const draftedByAnother = (what: readonly string[]): PushStop =>
  new PushStop('Somebody drafted another change of what this push changes, and did not publish it:', what, 'Publish or discard it in Studio, then run this again.');

export async function sendPush(plan: PushPlan, input: SendInput): Promise<PushOutcome> {
  const { id, server, reader, source, folder, served, record, note } = input;
  const manifest = source.manifest.value;
  const pkg = `package=${encodeURIComponent(id)}`;
  const itemPath = (item: Pick<ServerDraft, 'type' | 'name'>, query = ''): string => `/meta/${item.type}/${encodeURIComponent(item.name)}?${pkg}${query}`;
  const discard = (item: ServerDraft, version: string | null | undefined): Promise<unknown> => server.request('DELETE', itemPath(item, '&state=draft'), undefined, version ? { 'If-Match': version } : {});
  let state: SyncState = { ...(served && input.state ? input.state : { items: new Map(), manifest: syncedManifest(served?.manifest ?? {}), files: newPackageFolder(manifest) }), entry: served?.entry };
  const keep = (next: Partial<SyncState>): void => record(state = { ...state, ...next });

  for (const draft of input.stale) {
    try {
      await discard(draft, draft.version);
    } catch (error) {
      // Somebody edited it since it was read: it is theirs now.
      if (error instanceof SyncRequestError && error.code === 'METADATA_CONFLICT') throw draftedByAnother([whatOf(`${draft.type}/${draft.name}`)]);
      throw error;
    }
  }

  if (plan.create) {
    const created = { manifest: syncedManifest(manifest) };
    note({ sent: new Map(), done: { ...state, ...created } });
    try {
      await server.request('POST', '/packages', { manifest });
    } catch (error) {
      if (error instanceof SyncRequestError && error.saidNo) note(null);
      throw error;
    }
    keep(created);
  } else if (plan.manifest) {
    const again = await server.package(id);
    if (!again || !sameValue(syncedManifest(again.manifest), syncedManifest(served!.manifest))) {
      throw new MovedStop('The package was changed on the server while this ran:', ['the manifest']);
    }
    await server.request('PATCH', `/packages/${encodeURIComponent(id)}`, plan.manifest);
    keep({ manifest: syncedManifest(manifest), files: new Map(state.files).set(PACKAGE_INDEX_FILE, folder.get(PACKAGE_INDEX_FILE)!) });
  }

  const outcome: PushOutcome = { undeleted: [], unregistered: [], alsoPublished: [] };
  const owed = new Map(plan.remove.map((item) => [itemKey(item), item]));
  /** What the record says once the batch is published. */
  const published = (): Pick<SyncState, 'items' | 'manifest' | 'files'> => ({
    items: new Map([...plan.settled, ...owed]),
    manifest: syncedManifest(manifest),
    files: withUndeleted(reader, id, folder, input.state?.files, [...owed.values()]),
  });
  /** The drafts this push wrote or took over, with the version a discard answers to. */
  const drafts = new Map(input.adopted);
  const refuse = async (reasons: Refusal[]): Promise<PushOutcome> => {
    const undiscarded: string[] = [];
    for (const [key, version] of drafts) {
      const item = plan.save.find((i) => itemKey(i) === key)!;
      try {
        await discard(item, version);
      } catch (error) {
        // Another version of it is there now: that draft is somebody else's.
        if (error instanceof SyncRequestError && error.code === 'METADATA_CONFLICT') continue;
        undiscarded.push(`${item.type} '${item.name}': ${(error as Error).message}`);
      }
    }
    if (undiscarded.length === 0 && !unsure) note(null);
    return { ...outcome, refused: { reasons, undiscarded } };
  };

  /** Whether a draft may be there though the server did not say so. */
  let unsure = false;
  if (plan.save.length > 0) {
    note({ sent: new Map(plan.save.map(({ type, name, body }) => [`${type}/${name}`, { type, name, body, version: null }])), done: { ...state, ...published() } });
    const refusals: Refusal[] = [];
    /** The objects that lose something with nobody asked, since they hold no record, each with what the server said of it. */
    const unasked = new Map<PushedItem, SyncRequestError>();
    for (const item of plan.save) {
      const adopted = drafts.has(itemKey(item));
      // What an object loses is asked with each save, and a draft that is taken over was saved at another time.
      if (adopted && (item.type !== 'object' || item.replaces === null)) continue;
      try {
        const pin = adopted ? drafts.get(itemKey(item))! : item.replaces;
        const { version } = await saveDraft(server, item, itemPath(item, `&mode=draft${item.replaces === null ? '&createOnly=true' : ''}`), pin, input.allowDataLoss, unasked);
        drafts.set(itemKey(item), typeof version === 'string' ? version : null);
      } catch (error) {
        if (!(error instanceof SyncRequestError)) throw error;
        refusals.push(refusalOf(item, error));
        if (!error.saidNo) unsure = true;
        // With no answer the next request gets none either.
        if (error.status === 0) break;
      }
    }
    if (refusals.length > 0) return refuse(refusals);

    const failed = (error: SyncRequestError): Refusal[] => [{ what: 'the publish', message: error.message, details: error.issues }];
    let moved: string[];
    try {
      for (const item of plan.save) {
        const asks = item.body.requiredPermissions;
        if (Array.isArray(asks) && asks.length > 0 && !await server.showsDraft(id, item.type, item.name)) refusals.push(asksTooMuch(item, asks.map(String)));
      }
      if (refusals.length > 0) return refuse(refusals);
      moved = await movedSince(id, server, served, drafts, new Set(plan.remove.map(itemKey)));
      // Last before the publish: somebody may have added the first record since the save.
      refusals.push(...(await each([...unasked], async ([item, error]) => (await server.hasNoRecords(item.name) ? [] : [refusalOf(item, error)]))).flat());
    } catch (error) {
      if (!(error instanceof SyncRequestError)) throw error;
      return refuse(failed(error));
    }
    if (moved.length > 0) return refuse(moved.map((what) => ({ what, message: MOVED, details: [] })));
    if (refusals.length > 0) return refuse(refusals);

    // The next push compares afresh, and takes over the drafts of this one that are still there.
    const unknown = (message: string): PushOutcome => ({ ...outcome, unknown: { message, changes: plan.save.map((i) => `${i.type} '${i.name}'`) } });
    let answer: Record<string, unknown>;
    try {
      answer = await server.request('POST', `/packages/${encodeURIComponent(id)}/publish-drafts`, {
        message: 'os push',
        // The server judges both pins with the write, so nothing saved since the read above is lost.
        items: plan.save.map((item) => {
          const draftVersion = drafts.get(itemKey(item));
          return { type: item.type, name: item.name, ...(draftVersion ? { draftVersion } : {}), parentVersion: item.replaces };
        }),
      });
    } catch (error) {
      if (!(error instanceof SyncRequestError)) throw error;
      return error.saidNo ? refuse(failed(error)) : unknown(error.message);
    }
    const failures = (Array.isArray(answer.failed) ? answer.failed : []) as Array<Record<string, unknown>>;
    if (answer.outcome === 'nothing_to_publish' || failures.some((f) => f.code === 'NO_DRAFT')) {
      return unknown('The server found no draft of this push. Somebody published or discarded them while it ran.');
    }
    if (answer.outcome === 'refused' || (answer.success === false && answer.outcome !== 'published_unregistered')) {
      // The rest of the batch is named too, each as not published because of these.
      const causes = failures.filter((f) => f.code !== 'BATCH_ABORTED');
      return refuse((causes.length > 0 ? causes : failures).map((f) => {
        const item = plan.save.find((i) => i.type === f.type && i.name === f.name);
        const details = f.code === 'METADATA_CONFLICT' ? [MOVED] : issueLines(f.issues);
        return { what: `${String(f.type)} '${String(f.name)}'`, ...(item ? { file: item.file } : {}), message: details.length > 0 ? details[0]! : String(f.error), details: details.slice(1) };
      }));
    }
    if (answer.success !== true && answer.outcome !== 'published_unregistered') return unknown(`${server.url} answered the publish without saying what it did.`);
    const asked = new Set(plan.save.map(itemKey));
    outcome.alsoPublished = (Array.isArray(answer.published) ? answer.published as StoredItem[] : []).map(itemKey).filter((key) => !asked.has(key)).map(whatOf);
    if (typeof answer.commitId === 'string') outcome.commitId = answer.commitId;
    outcome.unregistered = (Array.isArray(answer.unregistered) ? answer.unregistered as Array<Record<string, unknown>> : []).map((i) => `${String(i.type)} '${String(i.name)}'`);
    // A server may keep a body another way than it was sent. Without a version the next run reads what it has.
    for (const { type, name, body } of plan.save) plan.settled.set(`${type}/${name}`, { type, name, body, version: null });
  }

  keep(published());
  note(null);
  for (const item of plan.remove) {
    try {
      // It held none when the push began, or a flag names it.
      if (item.type === 'object' && !input.allowDataLoss.has(itemKey(item)) && !await server.hasNoRecords(item.name)) {
        outcome.undeleted.push({ what: whatOf(itemKey(item)), message: 'It held no record when this began, and may hold one now, so it stays.', details: [] });
        continue;
      }
      await server.request('DELETE', itemPath(item), undefined, item.version ? { 'If-Match': item.version } : {});
      owed.delete(itemKey(item));
      keep(published());
    } catch (error) {
      if (!(error instanceof SyncRequestError)) throw error;
      outcome.undeleted.push(refusalOf(item, error));
    }
  }
  // A new database had no entry before this push: the record names one that the push added.
  keep({ entry: await server.newestEntry().catch(() => state.entry) });
  return outcome;
}

/** Saves a draft over the version `pin`, or as a new one. An object that loses something without a flag goes to `unasked`. */
async function saveDraft(server: SyncServer, item: PushedItem, path: string, pin: string | null, allow: ReadonlySet<string>, unasked: Map<PushedItem, SyncRequestError>): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = pin === null ? {} : { 'If-Match': pin };
  try {
    return await server.request('PUT', path, item.body, headers);
  } catch (error) {
    if (!(error instanceof SyncRequestError) || !losesData(error) || error.unforceable) throw error;
    if (!allow.has(itemKey(item))) {
      if (item.type !== 'object' || !await server.hasNoRecords(item.name)) throw error;
      unasked.set(item, error);
    }
    return server.request('PUT', `${path}&force=true`, item.body, headers);
  }
}

/** What a refusal says of an item that somebody else changed. */
export const MOVED = 'It changed on the server while this ran. Pull first, then push again.';

/** `object/leave` as it is printed: `object 'leave'`. */
const whatOf = (key: string): string => `${key.slice(0, key.indexOf('/'))} '${key.slice(key.indexOf('/') + 1)}'`;

const losesData = (error: SyncRequestError): boolean => error.code === 'DESTRUCTIVE_CHANGE';

function refusalOf(item: Pick<StoredItem, 'type' | 'name'> & { file?: string }, error: SyncRequestError): Refusal {
  const base = { what: `${item.type} '${item.name}'`, ...(item.file === undefined ? {} : { file: item.file }) };
  // Beside a loss too: the flag would not let the save through.
  if (error.unforceable) return { ...base, message: 'It cannot be saved over the stored records:', details: error.issues };
  if (losesData(error)) {
    return { ...base, message: 'It would lose data, or hide it:', details: [...error.issues, `If that is meant, a person runs this on a terminal with --allow-data-loss ${itemKey(item)}`] };
  }
  if (error.code === 'METADATA_CONFLICT') return { ...base, message: MOVED, details: [] };
  return { ...base, message: error.message, details: error.issues };
}

/** Published so, the item would be gone for the one who pushes it, and no later sync could tell it from a deleted one. */
const asksTooMuch = ({ type, name, file }: PushedItem, asks: readonly string[]): Refusal => ({
  what: `${type} '${name}'`, file,
  message: `Its \`requiredPermissions\` ask for ${quoted(asks)}, and you do not hold all of that, so the server would not show it to you any more.`,
  details: ['Leave `requiredPermissions` out for now. Put it back when you hold a permission set with them in `systemPermissions`: a person gives it to you in Setup.'],
});

/** The items, and the drafts of what the push changes or deletes, that are not as they were read when it began. */
async function movedSince(id: string, server: SyncServer, served: ServedPackage | null, drafts: ReadonlyMap<string, string | null>, removed: ReadonlySet<string>): Promise<string[]> {
  const before = served?.items ?? new Map<string, StoredItem>();
  const now = await server.items(id, before);
  const moved = [...new Set([...before.keys(), ...now.keys()])].filter((key) => before.get(key)?.version !== now.get(key)?.version);
  const foreign: ServerDraft[] = [];
  for (const { type, name } of await server.drafts(id)) {
    const key = `${type}/${name}`;
    const mine = drafts.get(key);
    if (mine === undefined ? removed.has(key) : mine !== null && await server.draftVersion(id, type, name) !== mine) foreign.push({ type, name });
  }
  return [...moved.map(whatOf), ...foreign.map(({ type, name }) => `a draft of ${type} '${name}'`)];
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

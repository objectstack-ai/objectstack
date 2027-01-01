// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5, D6] What the sync commands ask of a server, over the doors
 * it already has.
 *
 * An item is read through `/layers`, the read an editor starts from: `overlay`
 * is the item as it was saved, untranslated and without the columns and
 * defaults a served read adds, and `overlayVersion` is what a save's
 * `If-Match` answers to.
 */

import { pluralToSingular } from '@objectstack/spec/shared';
import { hasPlatformObjectPrefix } from '@objectstack/spec/system';
import { ASSEMBLED_VIEW_ITEMS_KEY } from '@objectstack/spec/ui';
import { itemKey, type StoredItem, type StoredItems } from './documents.js';
import type { HistoryEntry } from './live-versions.js';
import { SYNCED_TYPES, type SyncedType } from './synced-types.js';

/** A request the server refused, or that never got an answer (`status` 0). */
export class SyncRequestError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string, readonly issues: readonly string[] = [], readonly unforceable = false) {
    super(message);
  }

  /** Whether the server said no. After any other error it may have done what was asked. */
  get saidNo(): boolean {
    return this.status >= 400 && this.status < 500;
  }
}

export interface ServerDraft {
  type: string;
  name: string;
}

export interface ServedPackage {
  manifest: Record<string, unknown>;
  items: StoredItems;
  drafts: ServerDraft[];
  /** What the package holds beside the synced types, an entry for each item: `job 'remind'`. */
  others: string[];
  /** What the package holds and the server does not show to the caller, in words. */
  hidden: string[];
  /** The newest entry of the server's metadata history when this was read, see {@link SyncServer.newestEntry}. */
  entry?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** At most this many reads at once. */
const READS = 6;

/** What `work` makes of each element, {@link READS} at a time. */
export async function each<T, R>(list: readonly T[], work: (element: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  for (let i = 0; i < list.length; i += READS) done.push(...await Promise.all(list.slice(i, i + READS).map(work)));
  return done;
}

/** The records of a page. Where a server allows none so long (`OS_DATA_MAX_PAGE_SIZE`), a sync does without these lists. */
const PAGE = 200;
/** The names or ids in one filter: an address has a longest length. */
const ASKED = 50;
/** The pages that are read of one history, and of the recycle bin. */
const PAGES = 10;

/** A body without what a read adds to it. */
const ownKeys = (body: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(body).filter(([key]) => !key.startsWith('_')));

const HISTORY = 'sys_metadata_history';

/** The keys of a package export that describe the package rather than list items. */
const EXPORT_IDENTITY = new Set(['id', 'name', 'version', 'namespace', 'type', 'scope', 'description', 'dependencies', 'engines', 'leftOut', 'withheldMaps', 'syncable']);

export class SyncServer {
  /** The key of {@link signIn}, or undefined where it got none. */
  private admin: Promise<string | undefined> | undefined;

  /** `onSignIn` is set where this may sign in by itself ({@link signIn}), and is told the account. */
  constructor(readonly url: string, private token: string | undefined, private readonly fetchImpl: typeof fetch = fetch, private readonly onSignIn?: (email: string) => void) {}

  /**
   * Sign in, once, as the administrator that a development server makes for its
   * new database. Such a server tells its own sign-in page the account and the
   * password, for as long as nobody changed that password. Resolves whether
   * there is another key now than the `refused` one.
   */
  async signIn(refused?: string): Promise<boolean> {
    if (!this.onSignIn) return false;
    const key = await (this.admin ??= this.seededAdmin(this.onSignIn));
    if (key === undefined || key === refused) return false;
    this.token = key;
    return true;
  }

  private async seededAdmin(onSignIn: (email: string) => void): Promise<string | undefined> {
    const door = new SyncServer(this.url, undefined, this.fetchImpl);
    try {
      const { devSeedAdmin } = await door.request('GET', '/auth/config');
      if (!isRecord(devSeedAdmin)) return undefined;
      const { email, password } = devSeedAdmin;
      const { token } = await door.request('POST', '/auth/sign-in/email', { email, password }, { Origin: this.url });
      if (typeof token !== 'string') return undefined;
      onSignIn(String(email));
      return token;
    } catch (error) {
      if (error instanceof SyncRequestError && error.status > 0) return undefined;
      throw error;
    }
  }

  /** End the session that {@link signIn} opened, if it opened one. */
  async signOut(): Promise<void> {
    if (await this.admin?.catch(() => undefined)) await this.request('POST', '/auth/sign-out', {}).catch(() => undefined);
  }

  /** One request. Resolves with the answer's `data` when it is wrapped in one; throws {@link SyncRequestError}. */
  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Record<string, unknown>> {
    const { token } = this;
    let res: Response;
    let text: string;
    try {
      res = await this.fetchImpl(`${this.url}/api/v1${path}`, {
        method,
        headers: { ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      text = await res.text();
    } catch (error) {
      const cause = (error as { cause?: { message?: string; code?: string } }).cause;
      throw new SyncRequestError(0, undefined, `No answer from ${this.url} (${cause?.code ?? cause?.message ?? (error as Error).message}).${isLoopbackAddress(this.url) ? ' Is it running? `os dev` starts it.' : ''}`);
    }
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new SyncRequestError(res.status, undefined, `${this.url} answered ${res.status} with something that is not JSON. Is it an ObjectStack server?`);
    }
    const answer = isRecord(json) ? json : {};
    if (!res.ok) {
      const error = isRecord(answer.error) ? answer.error : answer;
      const code = typeof error.code === 'string' ? error.code : undefined;
      const said = typeof error.message === 'string' ? error.message : typeof answer.error === 'string' ? answer.error : 'no reason given';
      if (res.status === 401) {
        // The key of `os login` ends with the database it was made in, and a developer replaces that often.
        if (await this.signIn(token)) return this.request(method, path, body, headers);
        throw new SyncRequestError(res.status, code, `${this.url} does not accept this key or sign-in: ${said.replace(/\.$/, '')}. Sign in again with \`os login --url ${this.url} --force\`, or pass an API key of that server with --token.`);
      }
      throw new SyncRequestError(res.status, code, `${said} (${[res.status, code].filter(Boolean).join(' ')})`, issueLines(answer.issues ?? error.issues), hasUnforceableIssue(answer.issues ?? error.issues));
    }
    return isRecord(answer.data) ? answer.data : answer;
  }

  /**
   * `hook` and `action`, where the server says that it runs no script of the
   * type that was written in the environment. An older server does not say.
   */
  async unrunScripts(): Promise<ReadonlySet<string>> {
    const { entries } = await this.request('GET', '/meta/types');
    return new Set((Array.isArray(entries) ? entries : []).filter(isRecord).filter((entry) => entry.runsAuthoredBodies === false).map((entry) => String(entry.type)));
  }

  /** Whether the server runs flows at all. An older server that does not say is taken to. */
  async runsFlows(): Promise<boolean> {
    const { capabilities } = await this.request('GET', '/discovery');
    const automation = isRecord(capabilities) ? capabilities.automation : undefined;
    return !(isRecord(automation) && automation.enabled === false);
  }

  /** The names of every permission set the server holds, whoever made it. */
  async permissionSets(): Promise<Set<string>> {
    const { items } = await this.request('GET', '/meta/permission');
    return new Set((Array.isArray(items) ? items : []).filter(isRecord).map((item) => String(item.name)));
  }

  /** The package as the server records it, or null when it holds none of that id. */
  async package(id: string): Promise<{ manifest: Record<string, unknown>; writable: boolean } | null> {
    try {
      const { manifest, writable } = await this.request('GET', `/packages/${encodeURIComponent(id)}`);
      return { manifest: isRecord(manifest) ? manifest : {}, writable: writable === true };
    } catch (error) {
      if (error instanceof SyncRequestError && error.status === 404 && error.code === 'RESOURCE_NOT_FOUND') return null;
      throw error;
    }
  }

  /** The names of the package's items of one type. */
  private async names(id: string, type: SyncedType): Promise<string[]> {
    const { items } = await this.request('GET', `/meta/${type}?package=${encodeURIComponent(id)}`);
    return (Array.isArray(items) ? items : [])
      .filter((item): item is Record<string, unknown> => isRecord(item) && item._packageId === id)
      .map((item) => String(item.name));
  }

  /** What an editor starts from: an item as it was saved, and its pending draft. */
  private async layers(id: string, type: string, name: string): Promise<Record<string, unknown>> {
    try {
      return await this.request('GET', `/meta/${type}/${encodeURIComponent(name)}/layers?package=${encodeURIComponent(id)}`);
    } catch (error) {
      if (!(error instanceof SyncRequestError) || error.status !== 403) throw error;
      throw new SyncRequestError(error.status, error.code, `${this.url} does not show you ${type} '${name}', or a draft of it. ${SHOWN_TO_HOLDERS}`);
    }
  }

  /** One item as it was saved, or null when nothing of the package is published under the name. */
  async item(id: string, type: SyncedType, name: string): Promise<StoredItem | null> {
    const { overlay, overlayVersion } = await this.layers(id, type, name);
    return isRecord(overlay) ? { type, name, body: ownKeys(overlay), version: typeof overlayVersion === 'string' ? overlayVersion : null } : null;
  }

  /** A pending draft as it was saved, with the version a discard of it answers to. */
  async draft(id: string, type: string, name: string): Promise<{ body: unknown; version: string | null }> {
    const { draft } = await this.layers(id, type, name);
    return { body: draft, version: await this.draftVersion(id, type, name) };
  }

  async draftVersion(id: string, type: string, name: string): Promise<string | null> {
    const { version } = await this.request('GET', `/meta/${type}/${encodeURIComponent(name)}?package=${encodeURIComponent(id)}&state=draft`);
    return typeof version === 'string' ? version : null;
  }

  /** Whether the server shows a draft to this key. An app or a dashboard it shows only to who holds all its `requiredPermissions`, the one who saved it included. */
  async showsDraft(id: string, type: string, name: string): Promise<boolean> {
    try {
      await this.draftVersion(id, type, name);
      return true;
    } catch (error) {
      if (error instanceof SyncRequestError && error.status === 403) return false;
      throw error;
    }
  }

  async drafts(id: string): Promise<ServerDraft[]> {
    const { drafts } = await this.request('GET', `/meta/_drafts?package=${encodeURIComponent(id)}`);
    return (Array.isArray(drafts) ? drafts : []).filter(isRecord).map((d) => ({ type: String(d.type), name: String(d.name) }));
  }

  /**
   * The published items of the synced types. One whose version is in `known`
   * is taken from there and not read: a version is the checksum of the body.
   */
  async items(id: string, known: StoredItems = new Map()): Promise<StoredItems> {
    const [names, versions] = await Promise.all([
      each(SYNCED_TYPES, async ({ type }) => (await this.names(id, type)).map((name) => ({ type, name }))),
      known.size > 0 ? this.versions(id) : undefined,
    ]);
    const read = await each(names.flat(), async (item) => {
      const held = known.get(itemKey(item));
      return held?.version && versions?.get(itemKey(item)) === held.version ? held : this.item(id, item.type, item.name);
    });
    return new Map(read.filter((item) => item !== null).map((item) => [itemKey(item), item]));
  }

  /** The versions of the package's published items, from one list, or undefined where this key may not read it. */
  private async versions(id: string): Promise<Map<string, unknown> | undefined> {
    const rows = await this.records('sys_metadata', { select: 'type,name,checksum', filter: { package_id: id, state: 'active' }, sort: 'id' });
    const versions = new Map<string, unknown>();
    // Two rows of one name are for the server to choose from.
    for (const { type, name, checksum } of rows ?? []) versions.set(`${String(type)}/${String(name)}`, versions.has(`${String(type)}/${String(name)}`) ? undefined : checksum);
    return rows && versions;
  }

  /**
   * The newest entry of the server's metadata history, or undefined where there
   * is none or this key may not read it. Each saved change adds an entry, so a
   * server that holds an entry has the database it was read from, in a state no
   * older than it had then. That a server without it has another one relies on
   * nothing pruning the history, as today: `HistoryCleanupManager`
   * (`packages/metadata`) would, and nothing starts it. Were it turned on, the
   * entry of a package that was quiet for long could be gone, and a sync
   * would stop as on another database. Nothing is lost that way.
   */
  async newestEntry(): Promise<string | undefined> {
    const id = (await this.page(HISTORY, { select: 'id', sort: '-event_seq', limit: '1' }))?.[0]?.id;
    return typeof id === 'string' ? id : undefined;
  }

  /** Whether the metadata history holds an entry; undefined where that cannot be told. */
  async holdsEntry(id: string): Promise<boolean | undefined> {
    const found = await this.page(HISTORY, { select: 'id', filter: JSON.stringify(['id', '=', id]), limit: '1' });
    return found && found.length > 0;
  }

  /** The entries of the metadata history for items of some names, newest first, or undefined where this key may not read them. */
  async historyOf(id: string, names: readonly string[]): Promise<HistoryEntry[] | undefined> {
    const entries: HistoryEntry[] = [];
    for (let i = 0; i < names.length; i += ASKED) {
      const rows = await this.records(HISTORY, {
        select: 'id,event_seq,type,name,operation_type,checksum,previous_checksum,change_note,package_id',
        filter: { name: { $in: names.slice(i, i + ASKED) } }, sort: '-event_seq',
      }, PAGES);
      if (!rows) return undefined;
      const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
      // An object's entries name no package.
      for (const row of rows) {
        if (text(row.package_id) !== null && row.package_id !== id) continue;
        entries.push({
          id: String(row.id), seq: Number(row.event_seq), type: String(row.type), name: String(row.name), operation: String(row.operation_type),
          checksum: text(row.checksum), replaced: text(row.previous_checksum), note: text(row.change_note),
        });
      }
    }
    return entries.sort((a, b) => b.seq - a.seq);
  }

  /** The bodies that entries of the metadata history hold, by the entry's id. */
  async bodiesOf(ids: readonly string[]): Promise<Map<string, Record<string, unknown>>> {
    const bodies = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < ids.length; i += ASKED) {
      for (const { id, metadata } of await this.page(HISTORY, { select: 'id,metadata', filter: JSON.stringify({ id: { $in: ids.slice(i, i + ASKED) } }), limit: String(ASKED) }) ?? []) {
        const body: unknown = typeof metadata === 'string' ? JSON.parse(metadata) : metadata;
        if (isRecord(body)) bodies.set(String(id), ownKeys(body));
      }
    }
    return bodies;
  }

  /** The records of an object that a filter matches, or undefined where the server does not let this key read them. */
  private async records(object: string, { select, filter, sort }: { select: string; filter: unknown; sort: string }, pages = Infinity): Promise<Array<Record<string, unknown>> | undefined> {
    const found: Array<Record<string, unknown>> = [];
    for (let page = 0; page < pages; page += 1) {
      const more = await this.page(object, { select, filter: JSON.stringify(filter), sort, limit: String(PAGE), offset: String(page * PAGE) });
      if (!more) return undefined;
      found.push(...more);
      if (more.length < PAGE) break;
    }
    return found;
  }

  private async page(object: string, query: Record<string, string>): Promise<Array<Record<string, unknown>> | undefined> {
    try {
      const { records } = await this.request('GET', `/data/${object}?${new URLSearchParams(query).toString()}`);
      return Array.isArray(records) ? records.filter(isRecord) : undefined;
    } catch (error) {
      if (error instanceof SyncRequestError && error.saidNo) return undefined;
      throw error;
    }
  }

  /**
   * Whether an object holds no record, so that no change of it can lose any:
   * no live one, and none that can still be restored. Resolves false unless
   * that is certain: this key has to see every record there is, whoever owns
   * it, and every entry of the recycle bin that may hold one.
   */
  async hasNoRecords(object: string): Promise<boolean> {
    try {
      const { allowed, readFilter, layers } = await this.request('GET', `/security/explain?object=${encodeURIComponent(object)}&operation=read`);
      const seesAll = (Array.isArray(layers) ? layers : []).some((layer) => isRecord(layer) && layer.layer === 'vama_bypass' && layer.verdict === 'widens');
      if (allowed !== true || readFilter !== null || !seesAll) return false;
      const { total } = await this.request('GET', `/data/${encodeURIComponent(object)}?select=id&limit=1`);
      return total === 0 && await this.restoresNone(object);
    } catch (error) {
      if (error instanceof SyncRequestError && error.saidNo) return false;
      throw error;
    }
  }

  /**
   * Whether no entry of the recycle bin brings back a record of an object. One
   * that was deleted with another, as a line is with its document, is in the
   * entry of that other one, so the entries of every object are looked through.
   * That list leaves out, without a word, what this key is not shown. So it is
   * asked for the bin of each object whose deletion takes these records along,
   * which is refused when it is not shown.
   */
  private async restoresNone(object: string): Promise<boolean> {
    const { features } = await this.request('GET', '/auth/config');
    // Where organizations are kept apart, a key is shown the entries of one.
    if (!isRecord(features) || features.tenancyPosture !== 'single') return false;
    const takers = [object];
    for (const name of takers) {
      if (!hasPlatformObjectPrefix(name)) await this.request('GET', `/data/${encodeURIComponent(name)}/recycle-bin?limit=1`);
      const { item } = await this.request('GET', `/meta/object/${encodeURIComponent(name)}`);
      if (!isRecord(item) || !isRecord(item.fields)) return false;
      for (const field of Object.values(item.fields).filter(isRecord)) {
        const takes = typeof field.reference === 'string' && (field.type === 'master_detail' || field.deleteBehavior === 'cascade');
        if (takes && !takers.includes(String(field.reference))) takers.push(String(field.reference));
      }
    }
    const readable = (entry: unknown): entry is { rows: unknown[] } => isRecord(entry) && Array.isArray(entry.rows) && entry.rows.length === entry.recordCount;
    for (let page = 0; page < PAGES; page += 1) {
      const { entries, hasMore } = await this.request('GET', `/data/recycle-bin?limit=${PAGE}&offset=${page * PAGE}`);
      if (!Array.isArray(entries) || !entries.every((entry) => readable(entry) && !entry.rows.some((row) => !isRecord(row) || row.object === object))) return false;
      if (hasMore === false) return true;
    }
    return false;
  }

  /**
   * Whether the server lets this key change no metadata. To such a caller it
   * serves a menu without the entries they may not open, which would read as
   * entries somebody deleted.
   *
   * The package's access census asks the question every save is asked before it
   * reads anything, writes nothing, and answers a key as it answers a session.
   * `/auth/me/permissions` does not: it describes a session, and tells a key
   * that nobody is signed in.
   */
  async refusesChanges(id: string): Promise<boolean> {
    try {
      await this.request('GET', `/security/package-access-census?package=${encodeURIComponent(id)}`);
      return false;
    } catch (error) {
      if (error instanceof SyncRequestError && error.status === 403) return true;
      throw error;
    }
  }

  /**
   * Everything a sync compares. The manifest is the one `package` answered, and
   * `known` the items of the last sync. A
   * list leaves out what the caller may not see as it leaves out what is gone;
   * the package's export is the door that tells the two apart.
   */
  async read(id: string, manifest: Record<string, unknown>, known?: StoredItems): Promise<ServedPackage> {
    const entry = await this.newestEntry();
    const [items, drafts, content] = await Promise.all([this.items(id, known), this.drafts(id), this.request('GET', `/packages/${encodeURIComponent(id)}/export`)]);
    const synced = new Set<string>([...SYNCED_TYPES.map((f) => f.folder), ASSEMBLED_VIEW_ITEMS_KEY]);
    const others = Object.entries(content)
      .filter(([key, value]) => !synced.has(key) && !EXPORT_IDENTITY.has(key) && (Array.isArray(value) ? value.length > 0 : isRecord(value) && Object.keys(value).length > 0))
      .flatMap(([key, value]) => {
        if (!Array.isArray(value)) return [key];
        const type = pluralToSingular(key);
        const named = value.filter((item): item is { name: string } => isRecord(item) && typeof item.name === 'string');
        return [...named.map(({ name }) => `${type} '${name}'`), ...(named.length < value.length ? [howMany(value.length - named.length, type)] : [])];
      });
    // An app that needs a service the server lacks is in the export and in no list.
    const hidden = (Array.isArray(content.apps) ? content.apps : [])
      .filter((app): app is Record<string, unknown> => isRecord(app) && !items.has(itemKey({ type: 'app', name: String(app.name) })))
      .map((app) => `app '${String(app.name)}'${typeof app.requiresService === 'string' ? `, which needs the service '${app.requiresService}'` : ''}`);
    for (const left of (Array.isArray(content.leftOut) ? content.leftOut : []).filter(isRecord)) {
      if (left.type === 'syncable') continue;
      const what = howMany(typeof left.count === 'number' ? left.count : undefined, String(left.type));
      if (left.reason === 'not_readable') hidden.push(what);
      else others.push(what);
    }
    return { manifest, items, drafts, others, hidden, entry };
  }
}

/** Why a server leaves an item out for one person and not for another. */
export const SHOWN_TO_HOLDERS = 'An item with `requiredPermissions` is shown only to a person who holds all of them: use the key of such a person.';

/** Items that a server counts and does not name. */
const howMany = (count: number | undefined, type: string): string => (count === undefined ? type : count === 1 ? `1 ${type}` : `${count} items of the type ${type}`);

/**
 * Whether a `409 DESTRUCTIVE_CHANGE` holds the one finding that `force` does
 * not lift: a new unique rule over stored rows that repeat the key.
 */
export function hasUnforceableIssue(issues: unknown): boolean {
  return Array.isArray(issues) && issues.some((i) => isRecord(i) && i.code === 'unique_over_duplicates'); // adr0112-ok: D6 field-addressed finding code of the refusal's issues[], not an error.code
}

/** What a refusal says is wrong, an entry each: its message, and its hint where it has one. */
export function issueLines(issues: unknown): string[] {
  return (Array.isArray(issues) ? issues : []).filter(isRecord).filter((i) => typeof i.message === 'string')
    .map((i) => `${String(i.message)}${typeof i.hint === 'string' ? ` ${i.hint}.`.replace(/\.\.$/, '.') : ''}`);
}

/** Whether an address is this machine: a write there asks nobody. */
export function isLoopbackAddress(server: string): boolean {
  const host = new URL(server).hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127(\.\d+){3}$/.test(host);
}

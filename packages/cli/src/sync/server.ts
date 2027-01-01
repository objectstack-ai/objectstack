// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5, D6] What the two sync commands ask of a server, over the doors
 * it already has.
 *
 * An item is read through `/layers`, the read an editor starts from: `overlay`
 * is the item as it was saved, untranslated and without the columns and
 * defaults a served read adds, and `overlayVersion` is what a save's
 * `If-Match` answers to.
 */

import { pluralToSingular } from '@objectstack/spec/shared';
import { ASSEMBLED_VIEW_ITEMS_KEY } from '@objectstack/spec/ui';
import { itemKey, type StoredItem, type StoredItems } from './documents.js';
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

/** The keys of a package export that describe the package rather than list items. */
const EXPORT_IDENTITY = new Set(['id', 'name', 'version', 'namespace', 'type', 'scope', 'description', 'dependencies', 'engines', 'leftOut', 'withheldMaps', 'syncable']);

export class SyncServer {
  constructor(readonly url: string, private readonly token: string, private readonly fetchImpl: typeof fetch = fetch) {}

  /** One request. Resolves with the answer's `data` when it is wrapped in one; throws {@link SyncRequestError}. */
  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Record<string, unknown>> {
    let res: Response;
    let text: string;
    try {
      res = await this.fetchImpl(`${this.url}/api/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      text = await res.text();
    } catch (error) {
      const cause = (error as { cause?: { message?: string; code?: string } }).cause;
      throw new SyncRequestError(0, undefined, `No answer from ${this.url} (${cause?.code ?? cause?.message ?? (error as Error).message}).`);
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

  /** One item as it was saved, or null when nothing of the package is published under the name. */
  async item(id: string, type: SyncedType, name: string): Promise<StoredItem | null> {
    const { overlay, overlayVersion } = await this.request('GET', `/meta/${type}/${encodeURIComponent(name)}/layers?package=${encodeURIComponent(id)}`);
    if (!isRecord(overlay)) return null;
    const body = Object.fromEntries(Object.entries(overlay).filter(([key]) => !key.startsWith('_')));
    return { type, name, body, version: typeof overlayVersion === 'string' ? overlayVersion : null };
  }

  /** A pending draft as it was saved, with the version a discard of it answers to. */
  async draft(id: string, type: string, name: string): Promise<{ body: unknown; version: string | null }> {
    const { draft } = await this.request('GET', `/meta/${type}/${encodeURIComponent(name)}/layers?package=${encodeURIComponent(id)}`);
    return { body: draft, version: await this.draftVersion(id, type, name) };
  }

  async draftVersion(id: string, type: string, name: string): Promise<string | null> {
    const { version } = await this.request('GET', `/meta/${type}/${encodeURIComponent(name)}?package=${encodeURIComponent(id)}&state=draft`);
    return typeof version === 'string' ? version : null;
  }

  async drafts(id: string): Promise<ServerDraft[]> {
    const { drafts } = await this.request('GET', `/meta/_drafts?package=${encodeURIComponent(id)}`);
    return (Array.isArray(drafts) ? drafts : []).filter(isRecord).map((d) => ({ type: String(d.type), name: String(d.name) }));
  }

  /** The published items of the synced types. */
  async items(id: string): Promise<StoredItems> {
    const wanted: Array<{ type: SyncedType; name: string }> = [];
    for (const { type } of SYNCED_TYPES) for (const name of await this.names(id, type)) wanted.push({ type, name });
    const read: Array<StoredItem | null> = [];
    for (let i = 0; i < wanted.length; i += READS) {
      read.push(...await Promise.all(wanted.slice(i, i + READS).map(({ type, name }) => this.item(id, type, name))));
    }
    return new Map(read.filter((item): item is StoredItem => item !== null).map((item) => [itemKey(item), item]));
  }

  /**
   * The newest entry of the server's metadata history, or undefined where there
   * is none or this key may not read it. Each saved change adds an entry, so a
   * server that holds an entry has the database it was read from, in a state no
   * older than it had then. That a server without it has another one relies on
   * nothing pruning the history, as today: `HistoryCleanupManager`
   * (`packages/metadata`) would, and nothing starts it. Were it turned on, the
   * entry of a package that was quiet for long could be gone, and both commands
   * would stop as on another database. Nothing is lost that way.
   */
  async newestEntry(): Promise<string | undefined> {
    const id = (await this.entries('sort=-event_seq&limit=1'))?.[0]?.id;
    return typeof id === 'string' ? id : undefined;
  }

  /** Whether the metadata history holds an entry; undefined where that cannot be told. */
  async holdsEntry(id: string): Promise<boolean | undefined> {
    const found = await this.entries(`filter=${encodeURIComponent(JSON.stringify(['id', '=', id]))}&limit=1`);
    return found && found.length > 0;
  }

  /** Entries of the metadata history, or undefined where the server does not let this key read them. */
  private async entries(query: string): Promise<Array<Record<string, unknown>> | undefined> {
    try {
      const { records } = await this.request('GET', `/data/sys_metadata_history?select=id&${query}`);
      return Array.isArray(records) ? records.filter(isRecord) : undefined;
    } catch (error) {
      if (error instanceof SyncRequestError && error.saidNo) return undefined;
      throw error;
    }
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
   * Everything a sync compares. The manifest is the one `package` answered. A
   * list leaves out what the caller may not see as it leaves out what is gone;
   * the package's export is the door that tells the two apart.
   */
  async read(id: string, manifest: Record<string, unknown>): Promise<ServedPackage> {
    const entry = await this.newestEntry();
    const items = await this.items(id);
    const drafts = await this.drafts(id);
    const content = await this.request('GET', `/packages/${encodeURIComponent(id)}/export`);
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

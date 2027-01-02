// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash, randomUUID } from 'node:crypto';
import { ActionSchema } from '@objectstack/spec/ui';
import { ID } from './sync-46467.fixture.js';

/** What the save door keeps of a body: an action as its schema's parse, a page with the type it has by default, any other as it was sent. */
function kept(key: string, body: any): any {
  const parsed = (action: unknown) => ActionSchema.parse(action);
  if (key.startsWith('page/')) return structuredClone({ ...body, type: body.type ?? 'record' });
  return structuredClone(key.startsWith('action/') ? parsed(body) : Array.isArray(body?.actions) ? { ...body, actions: body.actions.map(parsed) } : body);
}

/** A version is the checksum of what is kept. */
const versionOf = (body: unknown): string => createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);

/** An entry of the metadata history, as the server lists it. */
export interface HistoryRow {
  id: string;
  event_seq: number;
  type: string;
  name: string;
  operation_type: 'create' | 'update' | 'publish' | 'delete';
  checksum: string | null;
  previous_checksum: string | null;
  change_note: string | null;
  package_id: string | null;
  metadata: string | null;
}

/** The records that a list request asks for. */
export function listed(rows: readonly object[], query: URLSearchParams): Array<Record<string, unknown>> {
  const filter = JSON.parse(query.get('filter') ?? '{}');
  const wanted: Array<[string, unknown]> = Array.isArray(filter) ? [[filter[0], filter[2]]] : Object.entries(filter);
  const sort = query.get('sort') ?? '';
  const key = sort.replace('-', '');
  const found = (rows as Array<Record<string, any>>).filter((row) => wanted.every(([at, value]) => ((value as { $in?: unknown[] })?.$in ?? [value]).includes(row[at])))
    .sort((a, b) => (!sort ? 0 : (a[key] < b[key] ? -1 : 1) * (sort.startsWith('-') ? -1 : 1)));
  const offset = Number(query.get('offset') ?? 0);
  return found.slice(offset, offset + Number(query.get('limit'))).map((row) => Object.fromEntries(query.get('select')!.split(',').map((at) => [at, row[at]])));
}

/** A server's package doors, in memory, for one package. */
export class Doors {
  constructor(readonly id: string = ID) {}

  manifest: Record<string, unknown> | null = null;
  readonly items = new Map<string, { body: any; version: string }>();
  readonly drafts = new Map<string, { body: any; version: string }>();
  readonly writes: string[] = [];
  /** Runs before a request, to let somebody else change something. */
  before: (method: string, path: string) => void = () => undefined;
  /** Items a publish refuses. */
  readonly invalid = new Set<string>();
  readonly undeletable = new Set<string>();
  /** Items whose new unique rule the stored rows break: `force` does not lift that. */
  readonly repeated = new Set<string>();
  /** Items of another package. */
  readonly others = new Set<string>();
  /** Items that the list of versions has two rows of. */
  readonly twice = new Set<string>();
  /** A server that does not read which drafts a publish names: it publishes them all, unpinned. */
  publishesAll = false;
  /** What the publish door answers instead of publishing. */
  publishing: (() => { status: number; body: unknown }) | undefined;
  /** The types the server says it runs no script of; `undefined` is a server that does not say. */
  unrun: readonly string[] | undefined;
  /** Whether the server's config turns flows on; `undefined` is a server that does not say. */
  automation: boolean | undefined;
  /** The metadata history, an entry for each save, publish and delete, oldest first. Null where this key may not read it. */
  history: HistoryRow[] | null = [];
  /** How many records each object holds, for a key that sees them all. No key sees all of an object that is not here. */
  readonly records = new Map<string, number>();
  /** The recycle bin, an entry for each deletion: the object it was made in, and those of the records that went, its own first. No `rows` is an entry the server cannot read. */
  readonly bin: Array<{ object: string; rows?: readonly string[] }> = [];
  /** Objects whose recycle bin the server does not show to this key. Its list of every bin leaves them out without a word. */
  readonly closedBins = new Set<string>();
  /** Whether the server keeps organizations apart, in the words of its public configuration. */
  posture = 'single';
  /** Items the server does not show to this key, as it does an app whose `requiredPermissions` the caller lacks. */
  readonly unseen = new Set<string>();
  /** The administrator that a development server seeded, and the keys it takes. Without it every key is good. */
  seeded: { email: string; password: string; keys: Set<string> } | undefined;
  /** The request at which the line to the server goes dead, and whether the server still does it. No later request gets through. */
  cut: { at: (method: string, path: string) => boolean; done: boolean } | undefined;
  private dead = false;
  private n = 0;

  /** Somebody saves an item, which publishes it at once. */
  save(key: string, body: unknown): void {
    this.publish(key, kept(key, body), this.items.has(key) ? 'update' : 'create');
  }

  /** Somebody deletes an item in Studio. */
  remove(key: string): void {
    this.log(key, 'delete', null, this.items.get(key)!.version, null);
    this.items.delete(key);
  }

  private publish(key: string, body: unknown, operation: HistoryRow['operation_type'], note: string | null = null): void {
    const [version, live] = [versionOf(body), this.items.get(key)?.version ?? null];
    if (version === live) return;
    this.items.set(key, { body, version });
    this.log(key, operation, version, live, note, body);
  }

  private log(key: string, operation_type: HistoryRow['operation_type'], checksum: string | null, previous_checksum: string | null, change_note: string | null, body?: unknown): void {
    const [type, name] = key.split('/') as [string, string];
    // An object is no package's in the history.
    this.history?.push({ id: `${key} ${randomUUID()}`, event_seq: ++this.n, type, name, operation_type, checksum, previous_checksum, change_note, package_id: type === 'object' ? null : this.id, metadata: body === undefined ? null : JSON.stringify(body) });
  }

  /** The line is back after a {@link cut}. */
  back(): void {
    this.cut = undefined;
    this.dead = false;
  }

  fetch = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const path = decodeURIComponent(url.pathname.replace('/api/v1', ''));
    this.before(method, path);
    const cut = !this.dead && this.cut?.at(method, path);
    if (cut) this.dead = true;
    if (this.dead && !(cut && this.cut!.done)) throw new TypeError('fetch failed');
    if (method !== 'GET') this.writes.push(`${method} ${path}${url.search.replace(/[?&]package=[^&]*/, '').replace(/^&/, '?')}`);
    const headers = new Headers(init.headers);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const answer = this.signing(path, body, headers) ?? this.answer(method, path, url.searchParams, body, headers.get('If-Match'));
    if (cut) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  };

  /** The sign-in doors, and the refusal of a key that is not one of {@link seeded}. */
  private signing(path: string, body: any, headers: Headers): { status: number; body: unknown } | undefined {
    const { seeded } = this;
    if (path === '/auth/config') return { status: 200, body: { data: { features: { tenancyPosture: this.posture }, ...(seeded ? { devSeedAdmin: { email: seeded.email, password: seeded.password } } : {}) } } };
    if (!seeded) return undefined;
    if (path === '/auth/sign-in/email') {
      const token = `session-${seeded.keys.size + 1}`;
      if (body.password !== seeded.password || !headers.get('Origin')) return { status: 401, body: { message: 'Invalid email or password' } };
      seeded.keys.add(token);
      return { status: 200, body: { token } };
    }
    const key = headers.get('Authorization')?.replace('Bearer ', '') ?? '';
    if (!seeded.keys.has(key)) return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'No session.' } } };
    if (path !== '/auth/sign-out') return undefined;
    seeded.keys.delete(key);
    return { status: 200, body: { success: true } };
  }

  private answer(method: string, path: string, query: URLSearchParams, body: any, pin: string | null): { status: number; body: unknown } {
    const ok = (data: unknown) => ({ status: 200, body: data });
    const no = (status: number, code: string, issues?: unknown) => ({ status, body: { error: code.toLowerCase(), code, issues } });
    const [, root, type, name, tail] = path.split('/');
    if (root === 'security') {
      const sees = this.records.has(query.get('object') ?? '');
      return ok({ data: type === 'explain' ? { allowed: true, readFilter: sees ? null : { owner_id: 'me' }, layers: [{ layer: 'vama_bypass', verdict: sees ? 'widens' : 'not_applicable' }] } : {} });
    }
    if (root === 'discovery') return ok({ data: { capabilities: this.automation === undefined ? {} : { automation: { enabled: this.automation } } } });
    if (root === 'data' && type === 'sys_metadata_history') return this.history ? ok({ records: listed(this.history, query) }) : no(403, 'PERMISSION_DENIED');
    if (root === 'data' && type === 'sys_metadata') {
      if (!this.history) return no(403, 'PERMISSION_DENIED');
      const rows = [...this.items].map(([key, { version }]) => ({ id: key, type: key.split('/')[0], name: key.split('/')[1], checksum: version, state: 'active', package_id: this.others.has(key) ? 'com.acme.other' : this.id }));
      return ok({ records: listed([...rows, ...rows.filter(({ id }) => this.twice.has(id))], query) });
    }
    if (root === 'data' && (type === 'recycle-bin' || name === 'recycle-bin')) {
      if (this.closedBins.has(type!)) return no(403, 'PERMISSION_DENIED');
      const [offset, limit] = [Number(query.get('offset') ?? 0), Number(query.get('limit') ?? 50)];
      const shown = this.bin.filter(({ object }) => !this.closedBins.has(object) && (type === 'recycle-bin' || type === object))
        .map(({ object, rows }) => ({ object, recordCount: rows?.length ?? 1, rows: (rows ?? []).map((of) => ({ object: of })) }));
      return ok({ entries: shown.slice(offset, offset + limit), hasMore: shown.length > offset + limit });
    }
    if (root === 'data') return ok({ records: [], total: this.records.get(type!) });
    if (root === 'packages') {
      if (!type) { this.manifest = body.manifest; return ok({ data: {} }); }
      if (!this.manifest) return no(404, 'RESOURCE_NOT_FOUND');
      if (name === 'export') return ok({ data: { id: this.id, objects: [{}], viewItems: [{}], leftOut: [{ type: 'syncable', count: 1 }] } });
      if (name === 'publish-drafts') {
        if (this.publishing) return this.publishing();
        const items: any[] = this.publishesAll ? [...this.drafts.keys()].map((key) => ({ type: key.split('/')[0], name: key.split('/')[1] })) : body.items;
        const keyed = new Map(items.map((item) => [`${item.type}/${item.name}`, item]));
        const failure = (code: string) => ({ error: code.toLowerCase(), code });
        const why = (key: string, { draftVersion, parentVersion }: any): Record<string, unknown> | undefined => {
          if (!this.drafts.has(key)) return failure('NO_DRAFT');
          if (draftVersion !== undefined && draftVersion !== this.drafts.get(key)!.version) return failure('METADATA_CONFLICT');
          if (parentVersion !== undefined && parentVersion !== (this.items.get(key)?.version ?? null)) return failure('METADATA_CONFLICT');
          return this.invalid.has(key) ? { error: 'no', issues: [{ message: 'Wrong column.', hint: 'Drop it' }] } : undefined;
        };
        const refused = [...keyed].some(([key, item]) => why(key, item));
        if (refused) return ok({ data: { success: false, outcome: 'refused', failed: [...keyed].map(([key, item]) => ({ type: item.type, name: item.name, ...(why(key, item) ?? failure('BATCH_ABORTED')) })) } });
        const published = [...keyed].map(([key, { type: t, name: n }]) => { this.publish(key, this.drafts.get(key)!.body, 'publish', body.message ?? null); this.drafts.delete(key); return { type: t, name: n, version: this.items.get(key)!.version }; });
        return ok({ data: { success: true, outcome: 'published', published, commitId: 'c1' } });
      }
      if (method === 'PATCH') Object.assign(this.manifest, body);
      return ok({ data: { manifest: { ...this.manifest }, writable: true } });
    }
    const key = `${type}/${name}`;
    if (type === '_drafts') return ok({ drafts: [...this.drafts.keys()].map((k) => ({ type: k.split('/')[0], name: k.split('/')[1] })) });
    if (type === 'types') return ok({ types: [], entries: ['hook', 'action', 'flow', 'view'].map((t) => ({ type: t, ...(this.unrun && t !== 'view' ? { runsAuthoredBodies: !this.unrun.includes(t) } : {}) })) });
    if (!name) return ok({ items: [...this.items.keys()].filter((k) => k.startsWith(`${type}/`)).map((k) => ({ name: k.split('/')[1], _packageId: this.others.has(k) ? 'com.acme.other' : this.id })) });
    const [live, draft] = [this.items.get(key), this.drafts.get(key)];
    if (method === 'GET' && this.unseen.has(key)) return no(403, 'PERMISSION_DENIED');
    if (tail === 'layers') return ok({ overlay: live?.body, overlayVersion: live?.version, draft: draft?.body ?? null });
    if (method === 'GET' && query.get('state') === 'draft') return ok({ version: draft?.version });
    if (method === 'GET') return live ? ok({ item: live.body }) : no(404, 'RESOURCE_NOT_FOUND');
    if (method === 'DELETE') {
      const map = query.get('state') === 'draft' ? this.drafts : this.items;
      if (map === this.items && this.undeletable.has(key)) return no(403, 'FORBIDDEN');
      if (map.get(key)?.version !== pin) return no(409, 'METADATA_CONFLICT');
      map.delete(key);
      if (map === this.items) this.log(key, 'delete', null, pin, null);
      return ok({});
    }
    // A draft is saved over the one that is there, and a first one over what is live.
    if (query.get('createOnly') ? live || draft : (draft ?? live)?.version !== pin) return no(409, 'METADATA_CONFLICT');
    if (this.repeated.has(key)) return no(409, 'DESTRUCTIVE_CHANGE', [{ code: 'unique_over_duplicates', message: 'Two rows repeat it.' }]); // adr0112-ok: D6 field-addressed finding code of the refusal's issues[], not an error.code
    const lost = type === 'object' && live && Object.keys(live.body.fields).find((f) => !body.fields[f]);
    if (lost && query.get('force') !== 'true') return no(409, 'DESTRUCTIVE_CHANGE', [{ message: `Field '${lost}' removed.` }]);
    const saved = kept(key, body);
    const version = versionOf(saved);
    this.drafts.set(key, { body: saved, version });
    this.log(key, live || draft ? 'update' : 'create', version, draft?.version ?? null, null, saved);
    return ok({ version });
  }
}

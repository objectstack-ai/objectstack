// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5, D7] What a push plans and sends, against a server that keeps
 * the rules its doors have: versions, drafts, the all-or-nothing batch. What
 * the real doors answer is pinned by their own tests.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { PushStop, adoptDrafts, planPush, sendPush, type PushOutcome } from './push.js';
import { readPackageSource, type FolderFiles } from './package-source.js';
import { SyncRequestError, SyncServer } from './server.js';
import { syncedManifest, type SyncState } from './state.js';
import { FILES, ID, folderWith, reader, swap } from './sync-46467.fixture.js';

/** A server's package doors, in memory. */
class Doors {
  manifest: Record<string, unknown> | null = null;
  readonly items = new Map<string, { body: any; version: string }>();
  readonly drafts = new Map<string, { body: any; version: string }>();
  readonly writes: string[] = [];
  /** Runs before a request, to let somebody else change something. */
  before: (method: string, path: string) => void = () => undefined;
  /** Items a publish refuses. */
  readonly invalid = new Set<string>();
  readonly undeletable = new Set<string>();
  private n = 0;

  save(key: string, body: unknown): void {
    this.items.set(key, { body: structuredClone(body), version: `p${++this.n}` });
  }

  fetch = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const path = decodeURIComponent(url.pathname.replace('/api/v1', ''));
    this.before(method, path);
    if (method !== 'GET') this.writes.push(`${method} ${path}${url.search.replace(/[?&]package=[^&]*/, '').replace(/^&/, '?')}`);
    const answer = this.answer(method, path, url.searchParams, init.body ? JSON.parse(String(init.body)) : undefined, new Headers(init.headers).get('If-Match'));
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  };

  private answer(method: string, path: string, query: URLSearchParams, body: any, pin: string | null): { status: number; body: unknown } {
    const ok = (data: unknown) => ({ status: 200, body: data });
    const no = (status: number, code: string, issues?: unknown) => ({ status, body: { error: code.toLowerCase(), code, issues } });
    const [, root, type, name, tail] = path.split('/');
    if (root === 'packages') {
      if (!type) { this.manifest = body.manifest; return ok({ data: {} }); }
      if (!this.manifest) return no(404, 'RESOURCE_NOT_FOUND');
      if (name === 'export') return ok({ data: { id: ID, objects: [{}], viewItems: [{}], leftOut: [{ type: 'syncable', count: 1 }] } });
      if (name === 'publish-drafts') {
        const failed = [...this.drafts.keys()].filter((key) => this.invalid.has(key));
        if (failed.length > 0) return ok({ data: { success: false, outcome: 'refused', failed: failed.map((key) => ({ type: key.split('/')[0], name: key.split('/')[1], error: 'no', issues: [{ message: 'Wrong column.', hint: 'Drop it' }] })) } });
        const published = [...this.drafts].map(([key, { body: b }]) => { this.save(key, b); return { type: key.split('/')[0], name: key.split('/')[1], version: this.items.get(key)!.version }; });
        this.drafts.clear();
        return ok({ data: { success: true, outcome: 'published', published, commitId: 'c1' } });
      }
      if (method === 'PATCH') Object.assign(this.manifest, body);
      return ok({ data: { manifest: { ...this.manifest }, writable: true } });
    }
    const key = `${type}/${name}`;
    if (type === '_drafts') return ok({ drafts: [...this.drafts.keys()].map((k) => ({ type: k.split('/')[0], name: k.split('/')[1] })) });
    if (!name) return ok({ items: [...this.items.keys()].filter((k) => k.startsWith(`${type}/`)).map((k) => ({ name: k.split('/')[1], _packageId: ID })) });
    const [live, draft] = [this.items.get(key), this.drafts.get(key)];
    if (tail === 'layers') return ok({ overlay: live?.body, overlayVersion: live?.version, draft: draft?.body ?? null });
    if (method === 'GET') return ok({ version: draft?.version });
    if (method === 'DELETE') {
      const map = query.get('state') === 'draft' ? this.drafts : this.items;
      if (map === this.items && this.undeletable.has(key)) return no(403, 'FORBIDDEN');
      if (map.get(key)?.version !== pin) return no(409, 'METADATA_CONFLICT');
      map.delete(key);
      return ok({});
    }
    if (query.get('createOnly') ? live || draft : live?.version !== pin) return no(409, 'METADATA_CONFLICT');
    const lost = type === 'object' && live && Object.keys(live.body.fields).find((f) => !body.fields[f]);
    if (lost && query.get('force') !== 'true') return no(409, 'DESTRUCTIVE_CHANGE', [{ message: `Field '${lost}' removed.` }]);
    this.drafts.set(key, { body, version: `d${++this.n}` });
    return ok({ version: `d${this.n}` });
  }
}

let doors: Doors;
let server: SyncServer;
let state: SyncState | null;
beforeEach(() => {
  doors = new Doors();
  server = new SyncServer('http://localhost:1', 'key', doors.fetch as typeof fetch);
  state = null;
});

async function push(folder: FolderFiles, options: { replace?: boolean; allow?: string[] } = {}): Promise<PushOutcome & { lines: string[] }> {
  const source = readPackageSource(reader, ID, folder);
  expect(source.findings).toEqual([]);
  const held = await server.package(ID);
  const served = held && await server.read(ID, held.manifest);
  const plan = planPush({ id: ID, source, state, served, replace: options.replace ?? false });
  const adopted = await adoptDrafts(ID, server, plan, served?.drafts ?? []);
  const outcome = await sendPush(plan, { id: ID, server, reader, source, folder, state, served, adopted, allowDataLoss: new Set(options.allow), record: (next) => { state = next; } });
  return { ...outcome, lines: plan.lines };
}

const stopped = async (run: Promise<unknown>): Promise<readonly string[]> => {
  const error = await run.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(PushStop);
  return (error as PushStop).reasons;
};

it('creates an absent package with the key, publishes in one batch, and has nothing to send after it', async () => {
  const outcome = await push(folderWith());
  expect(outcome).toMatchObject({ commitId: 'c1', undeleted: [], unregistered: [] });
  expect(doors.manifest).toMatchObject({ id: ID, syncable: true });
  expect(doors.writes).toEqual([
    'POST /packages',
    ...['object/leave_request', 'object/leave_type', 'view/leave_request.all', 'view/leave_request.approved', 'app/leave_app', 'translation/leave_zh_hans'].map((key) => `PUT /meta/${key}?mode=draft&createOnly=true`),
    `POST /packages/${ID}/publish-drafts`,
  ]);
  expect(state!.items.size).toBe(6);
  expect((await push(folderWith())).lines).toEqual([]);
  // Gone from the server, whatever the state says: created again, whole.
  doors.manifest = null;
  doors.items.clear();
  expect((await push(folderWith())).lines).toHaveLength(7);
});

it('sends the changed items alone, each pinned to the version it replaces', async () => {
  await push(folderWith());
  doors.writes.length = 0;
  const folder = folderWith({ 'views/leave_request.view.ts': swap("label: 'Approved'", "label: 'Granted'"), 'index.ts': swap("name: 'Leave'", "name: 'Absence', description: 'Time off'") });
  expect((await push(folder)).lines).toEqual(['change the manifest (name, description)', "change view 'leave_request.approved'"]);
  expect(doors.writes).toEqual([`PATCH /packages/${ID}`, 'PUT /meta/view/leave_request.approved?mode=draft', `POST /packages/${ID}/publish-drafts`]);
  expect((await push(folder)).lines).toEqual([]);
  // A key taken out of the files is emptied there, and stays settled.
  expect((await push(folderWith({ 'views/leave_request.view.ts': swap("label: 'Approved'", "label: 'Granted'") }))).lines).toEqual(['change the manifest (name, description)']);
  expect(doors.manifest).toMatchObject({ name: 'Leave', description: '' });
  expect((await push(folderWith({ 'views/leave_request.view.ts': swap("label: 'Approved'", "label: 'Granted'") }))).lines).toEqual([]);
});

it('keeps what the interface alone says of a list view, and sends another order of the views', async () => {
  await push(folderWith());
  doors.save('view/leave_request.approved', { ...doors.items.get('view/leave_request.approved')!.body, isPinned: true });
  const all = /    all: \{[\s\S]*?\n    \},\n/.exec(FILES['views/leave_request.view.ts']!)![0];
  const folder = folderWith({ 'views/leave_request.view.ts': (t) => t.replace(all, '').replace(/(    approved: \{[\s\S]*?\n    \},\n)/, `$1${all}`) });
  expect((await push(folder)).lines).toEqual(["change view 'leave_request.approved'", "change view 'leave_request.all'"]);
  expect(doors.items.get('view/leave_request.approved')!.body).toMatchObject({ isPinned: true, isDefault: true, order: 0 });
  expect(doors.items.get('view/leave_request.all')!.body).toMatchObject({ order: 1 });
  expect(doors.items.get('view/leave_request.all')!.body).not.toHaveProperty('isDefault');
  expect((await push(folder)).lines).toEqual([]);
});

describe('stops before it writes', () => {
  beforeEach(async () => { await push(folderWith()); doors.writes.length = 0; });
  const edited = folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") });

  it('on a change of the server that was not pulled, wherever it is', async () => {
    doors.save('object/leave_type', { ...doors.items.get('object/leave_type')!.body, label: 'Kind' });
    doors.save('view/leave_request.mine', { name: 'leave_request.mine', object: 'leave_request', viewKind: 'list', label: 'Mine', config: { type: 'grid' } });
    doors.manifest!.name = 'Absence';
    expect(await stopped(push(edited))).toEqual(["object 'leave_type'", "the list views of 'leave_request'", 'the manifest']);
    doors.items.delete('translation/leave_zh_hans');
    expect(await stopped(push(edited))).toContain("the 'zh-Hans' translations");
    expect(doors.writes).toEqual([]);
  });

  it('but not on one that is what the files say anyway', async () => {
    doors.save('app/leave_app', { ...doors.items.get('app/leave_app')!.body, label: 'Time off' });
    expect((await push(edited)).lines).toEqual([]);
  });

  it('on a draft of somebody else; a draft equal to the file is taken over', async () => {
    doors.drafts.set('translation/leave_zh_hans', { body: { locale: 'zh-Hans' }, version: 'd' });
    expect(await stopped(push(edited))).toEqual(["translation 'leave_zh_hans'"]);
    doors.drafts.clear();
    doors.drafts.set('app/leave_app', { body: { ...doors.items.get('app/leave_app')!.body, label: 'Time off' }, version: 'd' });
    await push(edited);
    expect(doors.writes).toEqual([`POST /packages/${ID}/publish-drafts`]);
  });

  it('on a manifest key that is fixed at creation', async () => {
    expect(await stopped(push(folderWith({ 'index.ts': swap("type: 'app'", "type: 'module'") })))).toEqual(['type: "module" in the files, "app" on the server']);
  });

  it('when no sync is recorded and both sides differ; `--replace` makes the server equal to the files', async () => {
    state = null;
    doors.save('object/leave_extra', { name: 'leave_extra', label: 'Extra', fields: {} });
    expect(await stopped(push(edited))).toEqual(["app 'leave_app'", "object 'leave_extra'"]);
    expect((await push(edited, { replace: true })).lines).toEqual(["change app 'leave_app'", "delete object 'leave_extra' (its table and records stay in the database)"]);
    expect(doors.items.has('object/leave_extra')).toBe(false);
  });
});

describe('a refusal', () => {
  beforeEach(async () => { await push(folderWith()); doors.writes.length = 0; });

  it('of a save that would lose data takes every draft back, and `--allow-data-loss` for that item lets it through', async () => {
    const folder = folderWith({ 'objects/leave_request.object.ts': swap("    days: Field.number({ label: 'Days', scale: 1 }),\n", ''), 'views/leave_request.view.ts': swap("        { field: 'days' },\n", '') });
    const before = new Map(doors.items);
    const { refused } = await push(folder, { allow: ['object/leave_type'] });
    expect(refused!.reasons).toMatchObject([{ what: "object 'leave_request'", file: 'objects/leave_request.object.ts', details: ["Field 'days' removed.", expect.stringContaining('--allow-data-loss object/leave_request')] }]);
    expect(doors.drafts.size).toBe(0);
    expect(doors.items).toEqual(before);
    expect((await push(folder, { allow: ['object/leave_request'] })).refused).toBeUndefined();
    expect(doors.writes.filter((w) => w.includes('force'))).toEqual(['PUT /meta/object/leave_request?mode=draft&force=true']);
  });

  it('of the batch leaves nothing live and no draft behind, and the next push sends it all again', async () => {
    doors.invalid.add('view/leave_request.approved');
    const folder = folderWith({ 'views/leave_request.view.ts': swap("label: 'Approved'", "label: 'Granted'"), 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") });
    const recorded = state;
    const { refused } = await push(folder);
    expect(refused).toEqual({ undiscarded: [], reasons: [{ what: "view 'leave_request.approved'", file: 'views/leave_request.view.ts', message: 'Wrong column. Drop it.', details: [] }] });
    expect(doors.drafts.size).toBe(0);
    expect(state).toBe(recorded);
    doors.invalid.clear();
    expect((await push(folder)).lines).toHaveLength(2);
  });

  it('when somebody saves while it runs, or drafts something, publishes nothing', async () => {
    const folder = folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") });
    for (const other of [
      () => doors.save('object/leave_type', { ...doors.items.get('object/leave_type')!.body, label: 'Kind' }),
      () => doors.drafts.set('object/leave_type', { body: {}, version: 'theirs' }),
    ]) {
      doors.before = (method, path) => { if (method === 'PUT' && path.endsWith('leave_app')) other(); };
      const { refused } = await push(folder);
      expect(refused!.reasons).toMatchObject([{ what: expect.stringContaining("object 'leave_type'") }]);
      expect([...doors.drafts.keys()].filter((k) => k !== 'object/leave_type')).toEqual([]);
      expect(doors.items.get('app/leave_app')!.body.label).toBe('Leave');
      doors.before = () => undefined;
      doors.drafts.clear();
      state = { ...state!, items: new Map([...await server.items(ID)]) };
    }
  });
});

it('deletes last, and a delete that fails is owed to the next push', async () => {
  await push(folderWith());
  const folder = folderWith({
    'objects/leave_type.object.ts': null, 'objects/index.ts': swap("export { LeaveType } from './leave_type.object.js';\n", ''),
    'objects/leave_request.object.ts': swap("    leave_type: Field.lookup('leave_type', { label: 'Type' }),\n", ''),
    'translations/zh-Hans.translation.ts': null, 'translations/index.ts': 'export {};\n',
  });
  doors.undeletable.add('object/leave_type');
  doors.writes.length = 0;
  const outcome = await push(folder, { allow: ['object/leave_request'] });
  expect(outcome.undeleted).toMatchObject([{ what: "object 'leave_type'" }]);
  expect(doors.writes.slice(-3)).toEqual([`POST /packages/${ID}/publish-drafts`, 'DELETE /meta/translation/leave_zh_hans', 'DELETE /meta/object/leave_type']);
  expect([...state!.items.keys()]).toContain('object/leave_type');
  expect([...state!.items.keys()]).not.toContain('translation/leave_zh_hans');
  // The record still has the file, so a pull does not see the object as new.
  expect(state!.files.get('objects/leave_type.object.ts')).toBe(FILES['objects/leave_type.object.ts']);
  expect(readPackageSource(reader, ID, state!.files).findings).toEqual([]);
  doors.undeletable.clear();
  expect((await push(folder)).lines).toEqual(["delete object 'leave_type' (its table and records stay in the database)"]);
  expect((await push(folder)).lines).toEqual([]);
});

it('an interrupted first push goes on: the created package is recorded, and holds nothing of anybody else', async () => {
  doors.before = (method, path) => { if (method === 'PUT' && path.includes('/view/')) throw new TypeError('fetch failed'); };
  const { refused } = await push(folderWith());
  expect(refused!.reasons.at(-1)!.message).toContain('No answer from');
  expect(state).toMatchObject({ manifest: syncedManifest(doors.manifest!), items: new Map() });
  doors.before = () => undefined;
  expect((await push(folderWith())).lines).toHaveLength(6);
});

it('says what a server that is no ObjectStack server answered', async () => {
  const other = new SyncServer('http://localhost:1', 'k', (async () => new Response('<html>', { status: 200 })) as typeof fetch);
  await expect(other.package(ID)).rejects.toThrow('not JSON');
  await expect(other.package(ID)).rejects.toBeInstanceOf(SyncRequestError);
});

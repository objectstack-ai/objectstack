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
import { syncedManifest, type SyncState, type UnfinishedPush } from './state.js';
import { Doors } from './doors-46467.fixture.js';
import { FILES, ID, folderWith, reader, swap } from './sync-46467.fixture.js';

let doors: Doors;
let server: SyncServer;
let state: SyncState | null;
let unfinished: UnfinishedPush | null;
beforeEach(() => {
  doors = new Doors();
  server = new SyncServer('http://localhost:1', 'key', doors.fetch as typeof fetch);
  state = null;
  unfinished = null;
});

async function push(folder: FolderFiles, options: { replace?: boolean; allow?: string[] } = {}): Promise<PushOutcome & { lines: string[]; left: string[] }> {
  const source = readPackageSource(reader, ID, folder);
  expect(source.findings).toEqual([]);
  const held = await server.package(ID);
  const served = held && await server.read(ID, held.manifest);
  const plan = planPush({ id: ID, source, state, served, replace: options.replace ?? false });
  const { adopted, stale, left } = await adoptDrafts(ID, server, plan, served?.drafts ?? [], unfinished);
  const outcome = await sendPush(plan, {
    id: ID, server, reader, source, folder, state, served, adopted, stale, allowDataLoss: new Set(options.allow),
    record: (next) => { state = next; }, note: (next) => { unfinished = next; },
  });
  return { ...outcome, lines: plan.lines, left };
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

  it('on a change beside what the server filled in or spelled its own way, and not on that alone', async () => {
    const close = `import * as UI from '@objectstack/spec/ui';\n\nexport const Close: UI.Action = {\n  name: 'close',\n  label: 'Close',\n  objectName: 'leave_request',\n  locations: ['record_page'],\n  operation: 'update',\n  patch: { status: 'approved' },\n};\n`;
    const [action, view] = ['action/close', 'view/leave_request.approved'];
    const folder = (label = 'Close'): FolderFiles => folderWith({
      'actions/close.action.ts': close.replace("'Close'", `'${label}'`), 'actions/index.ts': "export { Close } from './close.action.js';\n",
      'index.ts': (t) => t.replace("import * as apps", "import * as actions from './actions/index.js';\nimport * as apps").replace('  apps:', '  actions: exportsOf(actions),\n  apps:'),
      'views/leave_request.view.ts': swap("operator: 'equals'", "operator: 'eq'"),
    });
    await push(folder());
    const body = (key: string) => doors.items.get(key)!.body;
    const filter = (value: string) => ({ ...body(view), config: { ...body(view).config, filter: [{ field: 'status', operator: 'equals', value }] } });
    doors.save(view, filter('approved'));
    expect(body(action)).toHaveProperty('refreshAfter');
    expect((await push(folder())).lines).toEqual([]);

    doors.writes.length = 0;
    doors.save(action, { ...body(action), refreshAfter: !body(action).refreshAfter });
    doors.save(view, filter('draft'));
    expect(await stopped(push(folder('Shut')))).toEqual(["action 'close'", "the list views of 'leave_request'"]);
    // A body that the schema refuses is compared as it stands.
    doors.items.set(action, { body: { ...body(action), refreshAfter: 'sometimes' }, version: 'p99' });
    expect(await stopped(push(folder()))).toContain("action 'close'");
    expect(doors.writes).toEqual([]);
  });

  it('but not on one that is what the files say anyway', async () => {
    doors.save('app/leave_app', { ...doors.items.get('app/leave_app')!.body, label: 'Time off' });
    expect((await push(edited)).lines).toEqual([]);
  });

  it('on a draft somebody else made of what it changes or deletes; a draft equal to the file is taken over', async () => {
    doors.drafts.set('app/leave_app', { body: { ...doors.items.get('app/leave_app')!.body, label: 'Leave desk' }, version: 'd' });
    expect(await stopped(push(edited))).toEqual(["app 'leave_app'"]);
    doors.drafts.clear();
    doors.drafts.set('translation/leave_zh_hans', { body: { locale: 'zh-Hans' }, version: 'd' });
    expect(await stopped(push(folderWith({ 'translations/zh-Hans.translation.ts': null, 'translations/index.ts': 'export {};\n' })))).toEqual(["translation 'leave_zh_hans'"]);
    expect(doors.writes).toEqual([]);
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
    doors.records.set('leave_extra', 0);
    expect(await stopped(push(edited))).toEqual(["app 'leave_app'", "object 'leave_extra'"]);
    expect((await push(edited, { replace: true })).lines).toEqual(["change app 'leave_app'", '  `label`: "Leave", now "Time off"', "delete object 'leave_extra' (its table and records stay in the database)"]);
    expect(doors.items.has('object/leave_extra')).toBe(false);
  });

  it('when no sync is recorded and only the files hold something: it may have been deleted there', async () => {
    state = null;
    doors.items.delete('app/leave_app');
    expect(await stopped(push(folderWith()))).toEqual(["app 'leave_app'"]);
    expect(doors.writes).toEqual([]);
    expect((await push(folderWith(), { replace: true })).lines).toEqual(["add app 'leave_app'"]);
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

  it('of a new unique rule over repeated rows is not offered `--allow-data-loss`, and is not sent again with it', async () => {
    const folder = folderWith({ 'objects/leave_request.object.ts': swap("label: 'Days'", "label: 'Days off'") });
    doors.repeated.add('object/leave_request');
    for (const allow of [[], ['object/leave_request']]) {
      doors.writes.length = 0;
      const { refused } = await push(folder, { allow });
      expect(refused!.reasons).toMatchObject([{ what: "object 'leave_request'", details: ['Two rows repeat it.'] }]);
      expect(doors.writes.filter((w) => w.includes('force'))).toEqual([]);
    }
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

  const renamed = folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") });

  it.each([
    ['the publish door refuses the request', () => { doors.publishing = () => ({ status: 403, body: { code: 'FORBIDDEN', error: 'Not you.' } }); }, 'Not you.'],
    ['the last look before it fails', () => { doors.before = (method, path) => { if (path.endsWith('/_drafts') && doors.drafts.size > 0 && method === 'GET') throw new TypeError('fetch failed'); }; }, 'No answer from'],
  ])('when %s: takes every draft back', async (_, arrange, said) => {
    arrange();
    const { refused, unknown } = await push(renamed);
    expect(refused!.reasons).toMatchObject([{ what: 'the publish', message: expect.stringContaining(said) }]);
    expect([unknown, refused!.undiscarded, doors.drafts.size]).toEqual([undefined, [], 0]);
  });

  it.each([
    ['published', true, 502],
    ['published', true, 500],
    ['did not', false, 500],
    ['did not', false, 200],
  ])('is not claimed when the server %s (%s) and answered %i without saying so; the next push is right', async (_, landed, status) => {
    doors.publishing = () => {
      if (landed) { for (const [key, { body }] of doors.drafts) doors.save(key, body); doors.drafts.clear(); }
      return { status, body: undefined };
    };
    const { refused, unknown } = await push(renamed);
    expect(refused).toBeUndefined();
    expect(unknown!.changes).toEqual(["app 'leave_app'"]);
    doors.publishing = undefined;
    expect((await push(renamed)).lines).toEqual(landed ? [] : ["change app 'leave_app'"]);
    expect([doors.items.get('app/leave_app')!.body.label, doors.drafts.size]).toEqual(['Time off', 0]);
  });

  it('when somebody saves another item while it runs, publishes nothing', async () => {
    doors.before = (method, path) => { if (method === 'PUT' && path.endsWith('leave_app')) doors.save('object/leave_type', { ...doors.items.get('object/leave_type')!.body, label: 'Kind' }); };
    const { refused } = await push(renamed);
    expect(refused!.reasons).toMatchObject([{ what: "object 'leave_type'" }]);
    expect(doors.drafts.size).toBe(0);
    expect(doors.items.get('app/leave_app')!.body.label).toBe('Leave');
  });

  it.each([
    ['saves the item', () => doors.save('app/leave_app', { ...doors.items.get('app/leave_app')!.body, label: 'Desk' }), 'Desk', 0],
    ['changes the draft', () => doors.drafts.set('app/leave_app', { body: {}, version: 'theirs' }), 'Leave', 1],
  ])('when somebody %s in the moment before the publish, keeps what they did and asks for a pull', async (_, other, label, drafts) => {
    const folder = folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'"), 'views/leave_request.view.ts': swap("label: 'Approved'", "label: 'Granted'") });
    doors.before = (method, path) => { if (method === 'POST' && path.endsWith('/publish-drafts')) other(); };
    const { refused } = await push(folder);
    // The view is not named: nothing is wrong with it. A draft of somebody else is not this push's to take back.
    expect(refused).toEqual({ undiscarded: [], reasons: [{ what: "app 'leave_app'", file: 'apps/leave_app.app.ts', message: expect.stringContaining('Pull first'), details: [] }] });
    expect([doors.items.get('app/leave_app')!.body.label, doors.drafts.size]).toEqual([label, drafts]);
  });
});

it('is not claimed either when somebody published or discarded the drafts before the publish', async () => {
  await push(folderWith());
  doors.before = (method, path) => { if (method === 'POST' && path.endsWith('/publish-drafts')) doors.drafts.clear(); };
  const { refused, unknown } = await push(folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") }));
  expect([refused, unknown!.message]).toEqual([undefined, expect.stringContaining('found no draft')]);
});

describe('a draft of an item the push does not touch', () => {
  const renamed = folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") });
  const theirs = { body: { name: 'leave_type', label: 'Kind' }, version: 'theirs' };
  beforeEach(async () => { await push(folderWith()); });

  it.each([
    ['before it', () => doors.drafts.set('object/leave_type', theirs), ["object 'leave_type'"]],
    ['while it runs', () => { doors.before = (method) => { if (method === 'PUT') doors.drafts.set('object/leave_type', theirs); }; }, []],
  ])('made %s, stays a draft and stops nothing', async (_, arrange, left) => {
    arrange();
    const outcome = await push(renamed);
    expect([outcome.refused, outcome.left, outcome.alsoPublished]).toEqual([undefined, left, []]);
    expect([...doors.drafts]).toEqual([['object/leave_type', theirs]]);
    expect([doors.items.get('app/leave_app')!.body.label, doors.items.get('object/leave_type')!.body.label]).toEqual(['Time off', 'Leave type']);
  });

  it('is named when a server that knows no part of a package published it too', async () => {
    doors.publishesAll = true;
    doors.drafts.set('object/leave_type', theirs);
    expect((await push(renamed)).alsoPublished).toEqual(["object 'leave_type'"]);
  });
});

it('names only the objects that the server published and did not take into use', async () => {
  doors.publishing = () => {
    return { status: 200, body: { data: { success: false, outcome: 'published_unregistered', commitId: 'c', published: [], unregistered: [{ type: 'object', name: 'leave_type', rule: 'object-registry-refused' }] } } };
  };
  expect((await push(folderWith())).unregistered).toEqual(["object 'leave_type'"]);
});

it('deletes last, and a delete that fails is owed to the next push', async () => {
  await push(folderWith());
  const folder = folderWith({
    'objects/leave_type.object.ts': null, 'objects/index.ts': swap("export { LeaveType } from './leave_type.object.js';\n", ''),
    'objects/leave_request.object.ts': swap("    leave_type: Field.lookup('leave_type', { label: 'Type' }),\n", ''),
    'translations/zh-Hans.translation.ts': null, 'translations/index.ts': 'export {};\n',
  });
  doors.undeletable.add('object/leave_type');
  doors.records.set('leave_type', 0);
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

it('the record keeps the file of the owed item alone, not of a sibling that was deleted', async () => {
  const more = (name: string, konst: string): string => FILES['objects/leave_type.object.ts']!.replaceAll('LeaveType', konst).replaceAll('leave_type', name);
  await push(folderWith({
    'objects/leave_one.object.ts': () => more('leave_one', 'LeaveOne'), 'objects/leave_two.object.ts': () => more('leave_two', 'LeaveTwo'),
    'objects/index.ts': (t) => `${t}export { LeaveOne } from './leave_one.object.js';\nexport { LeaveTwo } from './leave_two.object.js';\n`,
  }));
  doors.undeletable.add('object/leave_one');
  doors.records.set('leave_one', 0).set('leave_two', 0);
  await push(folderWith());
  expect([state!.files.has('objects/leave_one.object.ts'), state!.files.has('objects/leave_two.object.ts')]).toEqual([true, false]);
  expect(readPackageSource(reader, ID, state!.files).findings).toEqual([]);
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

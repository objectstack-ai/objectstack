// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D4, D5] `os push` as a command, on a project folder on disk and a
 * server that answers from memory: whom it asks, what no flag answers, what it
 * says and how it exits. What a push plans and sends is `push-46467.test.ts`.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config } from '@oclif/core';
import { Doors } from './doors-46467.fixture.js';
import { ID, folderWith, swap } from './sync-46467.fixture.js';

const terminal = vi.hoisted(() => ({ present: false, answer: false, asked: [] as string[] }));
vi.mock('../utils/terminal-confirm.js', () => ({
  canAskOnTerminal: () => terminal.present,
  askYesNo: async (question: string) => { terminal.asked.push(question); return terminal.answer; },
}));
const { default: Push } = await import('../commands/push.js');
const { default: Pull } = await import('../commands/pull.js');
const { isExitSignal } = await import('../utils/format.js');

const config = await Config.load({ root: resolve(dirname(fileURLToPath(import.meta.url)), '../..') });
const root = mkdtempSync(join(tmpdir(), 'os-push-command-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const LOCAL = 'http://localhost:4000';
const REMOTE = 'https://leave.example.com';

let project: string;
let doors: Doors;
let made = 0;

beforeEach(() => {
  project = join(root, String(made++));
  mkdirSync(project);
  doors = new Doors();
  Object.assign(terminal, { present: false, answer: false, asked: [] });
  vi.spyOn(process, 'cwd').mockReturnValue(project);
  vi.stubGlobal('fetch', doors.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Makes the folder on disk `files`, and nothing else. */
function put(files: ReadonlyMap<string, string>): void {
  const folder = join(project, 'packages', ID);
  rmSync(folder, { recursive: true, force: true });
  for (const [file, text] of files) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
}

const push = (...argv: string[]): Promise<{ exit: number; said: string }> => run((args) => Push.run(args, config), argv);
const pull = (): Promise<{ exit: number; said: string }> => run((args) => Pull.run(args, config), []);
async function run(command: (args: string[]) => Promise<unknown>, argv: string[]): Promise<{ exit: number; said: string }> {
  const said: string[] = [];
  const spies = (['log', 'warn', 'error'] as const).map((face) => vi.spyOn(console, face).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' '))));
  const args = argv.includes('--url') ? argv : [...argv, '--url', LOCAL];
  try {
    await command([ID, '--token', 'key-1234', ...args]);
    return { exit: 0, said: said.join('\n') };
  } catch (error) {
    if (!isExitSignal(error)) throw error;
    return { exit: (error as unknown as { oclif: { exit: number } }).oclif.exit, said: said.join('\n') };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

const withoutType = folderWith({
  'objects/leave_type.object.ts': null, 'objects/index.ts': swap("export { LeaveType } from './leave_type.object.js';\n", ''),
  'objects/leave_request.object.ts': swap("    leave_type: Field.lookup('leave_type', { label: 'Type' }),\n", ''),
  'translations/zh-Hans.translation.ts': null, 'translations/index.ts': 'export {};\n',
});
const DELETE_IT = ['--allow-data-loss', 'object/leave_type', '--allow-data-loss', 'object/leave_request'];

describe('the yes it waits for', () => {
  it('nobody is asked on this machine, and a second push has nothing to do', async () => {
    put(folderWith());
    expect(await push()).toMatchObject({ exit: 0, said: expect.stringContaining("add object 'leave_type'") });
    expect(await push()).toMatchObject({ exit: 0, said: expect.stringContaining('already holds everything') });
    expect(terminal.asked).toEqual([]);
  });

  it('a remote server is written after a yes or `--yes`; a no exits 0 and writes nothing', async () => {
    put(folderWith());
    terminal.present = true;
    expect(await push('--url', REMOTE)).toMatchObject({ exit: 0, said: expect.stringContaining('Nothing was sent') });
    expect([doors.writes, terminal.asked.length]).toEqual([[], 1]);
    terminal.present = false;
    expect((await push('--url', REMOTE, '--yes')).exit).toBe(0);
    expect(doors.items.size).toBeGreaterThan(0);
  });

  it('a deleted object stops it until it is named, and then neither `--yes` nor this machine answers', async () => {
    put(folderWith());
    await push();
    doors.writes.length = 0;
    put(withoutType);
    expect(await push('--yes')).toMatchObject({ exit: 1, said: expect.stringContaining('--allow-data-loss object/leave_type') });
    expect(await push('--yes', ...DELETE_IT)).toMatchObject({ exit: 1, said: expect.stringContaining('needs a yes on a terminal') });
    terminal.present = true;
    expect((await push(...DELETE_IT)).exit).toBe(0);
    expect(doors.writes).toEqual([]);
    terminal.answer = true;
    expect((await push(...DELETE_IT)).exit).toBe(0);
    expect(doors.items.has('object/leave_type')).toBe(false);
    expect(terminal.asked).toHaveLength(2);
  });

  it('says what would be lost before it needs the yes, with a terminal and without one (#47287)', async () => {
    put(folderWith());
    await push();
    put(folderWith({ 'objects/leave_request.object.ts': swap("    leave_type: Field.lookup('leave_type', { label: 'Type' }),\n", '') }));
    const flags = ['--allow-data-loss', 'object/leave_request'];
    const lines = "change object 'leave_request'\n      `fields.leave_type`: removed";
    const refused = await push(...flags);
    expect(refused).toMatchObject({ exit: 1, said: expect.stringContaining(lines) });
    expect(refused.said).toContain('needs a yes on a terminal');
    terminal.present = true;
    expect(await push(...flags)).toMatchObject({ exit: 0, said: expect.stringContaining(lines) });
    // A push that loses nothing says no more than that the item changes.
    put(folderWith({ 'objects/leave_request.object.ts': swap("label: 'Days'", "label: 'Days off'") }));
    expect((await push()).said).not.toContain('`fields.days.label`');
  });

  it('an object that holds no record loses a field, or goes, with nobody asked (#47779)', async () => {
    put(folderWith());
    await push();
    for (const object of ['leave_type', 'leave_request']) doors.records.set(object, { live: 0, deleted: 0 });
    put(withoutType);
    expect((await push()).exit).toBe(0);
    expect(doors.items.has('object/leave_type')).toBe(false);
    expect(doors.items.get('object/leave_request')!.body.fields).not.toHaveProperty('leave_type');
  });

  it.each([
    ['one record', { live: 1, deleted: 0 }],
    ['a deleted record that can be restored', { live: 0, deleted: 1 }],
  ])('an object that holds %s does not', async (_, records) => {
    put(folderWith());
    await push();
    doors.records.set('leave_type', { live: 0, deleted: 0 }).set('leave_request', records);
    put(withoutType);
    expect(await push()).toMatchObject({ exit: 1, said: expect.stringContaining("Field 'leave_type' removed.\n      If that is meant, a person runs this on a terminal with --allow-data-loss object/leave_request") });
    expect([doors.items.has('object/leave_type'), doors.drafts.size]).toEqual([true, 0]);
  });

  it('`--allow-data-loss` for an item that this push does not touch asks nothing', async () => {
    put(folderWith());
    await push();
    put(folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") }));
    expect((await push(...DELETE_IT)).exit).toBe(0);
  });

  it('`--replace` asks on this machine too, and `--yes` does not answer it', async () => {
    put(folderWith());
    await push();
    doors.save('app/leave_app', { ...doors.items.get('app/leave_app')!.body, label: 'Absence' });
    doors.writes.length = 0;
    expect((await push()).exit).toBe(1);
    const replaced = await push('--replace', '--yes');
    expect(replaced).toMatchObject({ exit: 1, said: expect.stringContaining('needs a yes on a terminal') });
    expect(replaced.said).toContain('`label`: "Absence", now "Leave"');
    expect(doors.writes).toEqual([]);
    Object.assign(terminal, { present: true, answer: true });
    expect((await push('--replace')).exit).toBe(0);
    expect(doors.items.get('app/leave_app')!.body.label).toBe('Leave');
  });
});

describe('says which scripts the server will not run', () => {
  const body = (source: string): string => `body: { language: 'js', source: '${source}', capabilities: [] }`;
  const scripted = (source: string): ReadonlyMap<string, string> => folderWith({
    'index.ts': (text) => text.replace("import * as objects from './objects/index.js';", "import * as objects from './objects/index.js';\nimport * as hooks from './hooks/index.js';\nimport * as flows from './flows/index.js';").replace('  objects: exportsOf(objects),', '  objects: exportsOf(objects),\n  hooks: exportsOf(hooks),\n  flows: exportsOf(flows),'),
    'flows/index.ts': "export { CountFlow } from './count.flow.js';\n",
    'flows/count.flow.ts': `import * as Automation from '@objectstack/spec/automation';\n\nexport const CountFlow: Automation.Flow = {\n  name: 'count',\n  label: 'Count',\n  type: 'autolaunched',\n  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'one', type: 'script', label: 'One', config: { ${body(source)} } }],\n  edges: [{ id: 'e1', source: 'start', target: 'one' }],\n};\n`,
    'hooks/index.ts': "export { CheckDaysHook } from './check_days.hook.js';\n",
    'hooks/check_days.hook.ts': `import * as Data from '@objectstack/spec/data';\n\nexport const CheckDaysHook: Data.Hook = {\n  name: 'check_days',\n  object: 'leave_request',\n  events: ['beforeInsert'],\n  ${body(source)},\n};\n`,
    'objects/leave_type.object.ts': swap('  fields: {', `  actions: [\n    { name: 'recount', label: 'Recount', type: 'script', ${body(source)} },\n  ],\n  fields: {`),
  });

  it.each([
    [['hook', 'action'], ["hook or action script", "    object 'leave_type'\n    hook 'check_days'", 'with OS_DISABLE_AUTHORED_HOOKS and OS_DISABLE_AUTHORED_ACTIONS.']],
    [['hook'], ["runs no hook script", ":\n    hook 'check_days'\n", 'with OS_DISABLE_AUTHORED_HOOKS.']],
    [['action'], ["runs no action script", ":\n    object 'leave_type'\n", 'with OS_DISABLE_AUTHORED_ACTIONS.']],
    [['flow'], ['runs no flow script', ":\n    flow 'count'\n", 'with OS_DISABLE_AUTHORED_FLOW_SCRIPTS.']],
  ])('%j, before it asks, and pushes them all the same', async (unrun, lines) => {
    doors.unrun = unrun;
    put(scripted('return 1;'));
    terminal.present = true;
    const { exit, said } = await push('--url', REMOTE);
    expect([exit, doors.writes, terminal.asked.length]).toEqual([0, [], 1]);
    for (const line of lines) expect(said).toContain(line);
    expect((await push()).exit).toBe(0);
    expect(doors.items.has('hook/check_days')).toBe(true);
  });

  it('only of what the push sends, and nothing on a server that runs them or does not say', async () => {
    for (const unrun of [undefined, []]) {
      doors.unrun = unrun;
      put(scripted(`return ${unrun?.length};`));
      expect((await push()).said).not.toContain('will not run');
    }
    doors.unrun = ['hook', 'action', 'flow'];
    put(new Map(scripted('return 0;')).set('apps/leave_app.app.ts', folderWith().get('apps/leave_app.app.ts')!.replace("label: 'Leave'", "label: 'Time off'")));
    expect(await push()).toMatchObject({ exit: 0, said: expect.not.stringContaining('will not run') });
  });

  it('names a flow on a server whose config turns flows off, and pushes it all the same', async () => {
    const withFlow = (label: string): ReadonlyMap<string, string> => folderWith({
      'index.ts': (text) => text.replace("import * as objects from './objects/index.js';", "import * as objects from './objects/index.js';\nimport * as flows from './flows/index.js';").replace('  objects: exportsOf(objects),', '  objects: exportsOf(objects),\n  flows: exportsOf(flows),'),
      'flows/index.ts': "export { TidyFlow } from './tidy.flow.js';\n",
      'flows/tidy.flow.ts': `import * as Automation from '@objectstack/spec/automation';\n\nexport const TidyFlow: Automation.Flow = {\n  name: 'tidy',\n  label: '${label}',\n  type: 'autolaunched',\n  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],\n  edges: [{ id: 'e1', source: 'start', target: 'end' }],\n};\n`,
    });
    doors.automation = false;
    put(withFlow('Tidy'));
    const { exit, said } = await push();
    expect([exit, doors.items.has('flow/tidy')]).toEqual([0, true]);
    expect(said).toContain("runs no flows. These are saved there, and will not run:\n    flow 'tidy'\n");
    expect(said).toContain("`requires: ['automation', 'triggers']`");
    for (const automation of [true, undefined]) {
      doors.automation = automation;
      put(withFlow(`Tidy ${automation}`));
      expect(await push()).toMatchObject({ exit: 0, said: expect.not.stringContaining('will not run') });
    }
  });
});

describe('a position that gives a permission set of nobody', () => {
  const withPosition = (sets: string, label = 'Clerk'): ReadonlyMap<string, string> => folderWith({
    'index.ts': (text) => text.replace("import * as objects from './objects/index.js';", "import * as objects from './objects/index.js';\nimport * as permissions from './permissions/index.js';\nimport * as positions from './positions/index.js';")
      .replace('  objects: exportsOf(objects),', '  objects: exportsOf(objects),\n  permissions: exportsOf(permissions),\n  positions: exportsOf(positions),'),
    'permissions/index.ts': "export { LeaveStaff } from './leave_staff.permission.js';\n",
    'permissions/leave_staff.permission.ts': "import * as Security from '@objectstack/spec/security';\n\nexport const LeaveStaff: Security.PermissionSet = {\n  name: 'leave_staff',\n  label: 'Staff',\n  objects: { leave_request: { allowRead: true } },\n};\n",
    'positions/index.ts': "export { LeaveClerk } from './leave_clerk.position.js';\n",
    'positions/leave_clerk.position.ts': `import * as Identity from '@objectstack/spec/identity';\n\nexport const LeaveClerk: Identity.Position = {\n  name: 'leave_clerk',\n  label: '${label}',\n  permissionSets: [${sets}],\n};\n`,
  });

  it('is named before the question, and pushed all the same', async () => {
    put(withPosition("'leave_staff', 'leave_staf', 'crm_staff'"));
    const { exit, said } = await push();
    expect([exit, doors.items.has('position/leave_clerk')]).toEqual([0, true]);
    expect(said).toMatch(/Neither these files nor \S+ holds a permission set of this name[^\n]*:\n    position 'leave_clerk' names 'leave_staf', 'crm_staff'\n/);
    expect(said.indexOf('Neither these files')).toBeLessThan(said.indexOf('now holds'));
  });

  it('is not said of a set that the server holds, whoever made it', async () => {
    doors.save('permission/crm_staff', { name: 'crm_staff', label: 'CRM', objects: {} });
    doors.others.add('permission/crm_staff');
    put(withPosition("'leave_staff', 'crm_staff'"));
    expect(await push()).toMatchObject({ exit: 0, said: expect.not.stringContaining('Neither these files') });
  });
});

it('an app that asks for a permission its pusher lacks is refused, with the permission and what to do (#47779)', async () => {
  put(folderWith());
  await push();
  put(folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave',", "label: 'Leave',\n  requiredPermissions: ['manage_leave'],") }));
  // The server hides it from the one who saved it, and lets them take the draft back.
  doors.before = (method, path) => void (method === 'PUT' && path === '/meta/app/leave_app' && doors.unseen.add('app/leave_app'));
  expect(await push()).toMatchObject({ exit: 1, said: expect.stringMatching(/app 'leave_app' \(packages\/com\.acme\.leave\/apps\/leave_app\.app\.ts\): Its `requiredPermissions` ask for 'manage_leave', [^]* Leave `requiredPermissions` out for now\./) });
  expect([doors.items.get('app/leave_app')!.body, doors.drafts.size]).toMatchObject([expect.not.objectContaining({ requiredPermissions: expect.anything() }), 0]);
  expect(await push()).toMatchObject({ exit: 1, said: expect.stringContaining(`${LOCAL} does not show you app 'leave_app', or a draft of it. An item with \`requiredPermissions\` is shown only to`) });
});

describe('exits 1', () => {
  beforeEach(async () => { put(folderWith()); await push(); });

  it('on a refusal, names the file, and says that the change of the manifest stays', async () => {
    doors.invalid.add('app/leave_app');
    put(folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'"), 'index.ts': swap("name: 'Leave'", "name: 'Absence'") }));
    const { exit, said } = await push();
    expect(exit).toBe(1);
    expect(said).toContain('The change of the manifest was made and stays');
    expect(said).toContain(`app 'leave_app' (packages/${ID}/apps/leave_app.app.ts): Wrong column. Drop it.`);
  });

  it('on a publish that does not say whether it happened, and claims nothing', async () => {
    doors.publishing = () => ({ status: 504, body: {} });
    put(folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") }));
    const { exit, said } = await push();
    expect(exit).toBe(1);
    expect(said).toContain('It is not known whether these changes are live');
    expect(said).not.toContain('was not published');
  });

  it('on a delete that is owed', async () => {
    doors.undeletable.add('object/leave_type');
    Object.assign(terminal, { present: true, answer: true });
    put(withoutType);
    expect(await push(...DELETE_IT)).toMatchObject({ exit: 1, said: expect.stringContaining('The next push tries again') });
  });
});

describe('a push whose end nobody saw', () => {
  /** Both items say `label`. */
  const saying = (label: string): ReadonlyMap<string, string> => folderWith({
    'apps/leave_app.app.ts': swap("label: 'Leave'", `label: '${label}'`), 'objects/leave_type.object.ts': swap('Leave type', `${label} type`),
  });
  const live = (): unknown[] => ['app/leave_app', 'object/leave_type'].map((key) => doors.items.get(key)!.body.label);
  const isPublish = (method: string, path: string): boolean => method === 'POST' && path.endsWith('/publish-drafts');
  /** Pushes `files`, and loses the line to the server on the way. */
  async function cutOff(files: ReadonlyMap<string, string>, at: (method: string, path: string) => boolean, done: boolean): Promise<void> {
    put(files);
    doors.cut = { at, done };
    expect((await push()).exit).toBe(1);
    doors.back();
  }

  it.each([
    ['the server went away before the second draft', 2, false],
    ['the answer to a saved draft was lost', 1, true],
  ])('when %s: the next push goes on with what the files say by then', async (_, nth, done) => {
    put(folderWith());
    await push();
    let saves = 0;
    await cutOff(saying('Absence'), (method) => method === 'PUT' && (saves += 1) === nth, done);
    expect([doors.drafts.size, live()]).toEqual([1, ['Leave', 'Leave type']]);

    put(saying('Time off'));
    const next = await push();
    expect(next.exit, next.said).toBe(0);
    expect([doors.drafts.size, live()]).toEqual([0, ['Time off', 'Time off type']]);
    expect((await push()).said).toContain('already holds everything');
  });

  it.each([
    ['before the publish', false, 'Leave'],
    ['with the answer to the publish', true, 'Absence'],
  ])('when the line went dead %s: the next push goes on with what the files say by then', async (_, done, meanwhile) => {
    put(folderWith());
    await push();
    await cutOff(saying('Absence'), isPublish, done);
    expect([doors.drafts.size, live()[0]]).toEqual([done ? 0 : 2, meanwhile]);

    put(saying('Time off'));
    const next = await push();
    expect(next.exit, next.said).toBe(0);
    expect([doors.drafts.size, live()]).toEqual([0, ['Time off', 'Time off type']]);
  });

  it('a pull after one that went through merges from what it sent, and finds no conflict', async () => {
    put(folderWith());
    await push();
    await cutOff(saying('Absence'), isPublish, true);
    doors.save('object/leave_request', { ...doors.items.get('object/leave_request')!.body, label: 'Request' });

    put(saying('Time off'));
    const pulled = await pull();
    expect(pulled.exit, pulled.said).toBe(0);
    expect(pulled.said).toContain("object 'leave_request'");
    expect((await push()).exit).toBe(0);
    expect([...live(), doors.items.get('object/leave_request')!.body.label]).toEqual(['Time off', 'Time off type', 'Request']);
  });

  it('a draft of it that the files no longer ask for is taken back, and a pull between the two changes nothing about that', async () => {
    put(folderWith());
    await push();
    await cutOff(saying('Absence'), isPublish, false);
    put(folderWith());
    expect((await pull()).exit).toBe(0);
    doors.writes.length = 0;
    expect(await push()).toMatchObject({ exit: 0, said: expect.stringContaining("take back the draft of app 'leave_app' that an earlier push left") });
    expect([doors.drafts.size, live(), doors.writes.some((w) => w.startsWith('POST'))]).toEqual([0, ['Leave', 'Leave type'], false]);
    expect((await push()).said).toContain('already holds everything');
  });

  it('a draft of it that somebody changed since is theirs', async () => {
    put(folderWith());
    await push();
    await cutOff(saying('Absence'), isPublish, false);
    const theirs = { body: { ...doors.drafts.get('app/leave_app')!.body, label: 'Desk' }, version: 'theirs' };
    doors.drafts.set('app/leave_app', theirs);
    put(saying('Time off'));
    expect(await push()).toMatchObject({ exit: 1, said: expect.stringContaining('Somebody drafted another change') });
    expect(doors.drafts.get('app/leave_app')).toBe(theirs);
  });

  it('a package it created is its own, though the answer was lost', async () => {
    await cutOff(folderWith(), (method, path) => method === 'POST' && path === '/packages', true);
    expect([doors.manifest?.id, doors.items.size]).toEqual([ID, 0]);
    put(saying('Time off'));
    const next = await push();
    expect(next.exit, next.said).toBe(0);
    expect(live()).toEqual(['Time off', 'Time off type']);
  });
});

it('a record of another database behind the same address does not count: a push undoes nothing there', async () => {
  put(folderWith());
  await push();
  const first = doors;
  doors = new Doors();
  vi.stubGlobal('fetch', doors.fetch);
  doors.manifest = { ...first.manifest };
  for (const [key, { body }] of first.items) doors.save(key, key === 'app/leave_app' ? { ...body, label: 'Absence' } : body);

  expect(await push()).toMatchObject({ exit: 1, said: expect.stringMatching(/the server is not the one of the last sync: [^]*app 'leave_app'/) });
  expect(doors.writes).toEqual([]);
});

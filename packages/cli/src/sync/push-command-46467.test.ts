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

async function push(...argv: string[]): Promise<{ exit: number; said: string }> {
  const said: string[] = [];
  const spies = (['log', 'warn', 'error'] as const).map((face) => vi.spyOn(console, face).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' '))));
  const args = argv.includes('--url') ? argv : [...argv, '--url', LOCAL];
  try {
    await Push.run([ID, '--token', 'key-1234', ...args], config);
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
    expect(await push('--url', REMOTE)).toMatchObject({ exit: 0, said: expect.stringContaining('Nothing was changed') });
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

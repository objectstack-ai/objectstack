// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D7] `os sync`, `os pull` and `os push` where the record of the last
 * sync does not say what both sides started from: in a new clone, and after
 * git took files back or brought newer ones. On a real git repository and a
 * server that answers from memory and keeps its history.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Config } from '@oclif/core';
import { Doors } from './doors-46467.fixture.js';
import { ID, folderWith, swap } from './sync-46467.fixture.js';

vi.mock('../utils/terminal-confirm.js', () => ({ canAskOnTerminal: () => false, askYesNo: async () => false }));
const commands = { sync: (await import('../commands/sync.js')).default, pull: (await import('../commands/pull.js')).default, push: (await import('../commands/push.js')).default };
const { isExitSignal } = await import('../utils/format.js');

const config = await Config.load({ root: resolve(dirname(fileURLToPath(import.meta.url)), '../..') });
const root = mkdtempSync(join(tmpdir(), 'os-starting-point-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const LOCAL = 'http://localhost:4000';
const TYPE = 'objects/leave_type.object.ts';
const REQUEST = 'objects/leave_request.object.ts';
const VIEWS = 'views/leave_request.view.ts';

let project: string;
let doors: Doors;
let made = 0;

const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const at = (file: string): string => join(project, 'packages', ID, file);
const read = (file: string): string => readFileSync(at(file), 'utf8');
function put(files: Iterable<readonly [string, string]>): void {
  for (const [file, text] of files) {
    mkdirSync(dirname(at(file)), { recursive: true });
    writeFileSync(at(file), text);
  }
}
const edit = (file: string, from: string, to: string): void => writeFileSync(at(file), swap(from, to)(read(file)));
function commit(): void {
  git('add', '-A');
  git('commit', '-q', '-m', 'work');
}
const live = (key: string): any => doors.items.get(key)?.body;
/** Somebody changes an item in Studio. */
function change(key: string, by: (body: any) => void): void {
  const body = structuredClone(live(key));
  by(body);
  doors.save(key, body);
}
/** The project as a clone of its repository on another machine has it. */
function clone(...args: string[]): void {
  const next = join(root, String(made++));
  git('clone', '-q', ...args, pathToFileURL(project).href, next);
  const linked = existsSync(join(project, 'node_modules'));
  project = next;
  if (linked) link();
}

async function run(command: keyof typeof commands, ...argv: string[]): Promise<{ exit: number; said: string }> {
  const said: string[] = [];
  const spies = (['log', 'warn', 'error'] as const).map((face) => vi.spyOn(console, face).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' '))));
  doors.writes.length = 0;
  try {
    await commands[command].run(['--token', 'key-1234', '--url', LOCAL, ...argv], config);
    return { exit: 0, said: said.join('\n') };
  } catch (error) {
    if (!isExitSignal(error)) throw error;
    return { exit: (error as unknown as { oclif: { exit: number } }).oclif.exit, said: said.join('\n') };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

beforeEach(async () => {
  project = join(root, String(made++));
  mkdirSync(project);
  doors = new Doors();
  vi.spyOn(process, 'cwd').mockImplementation(() => project);
  vi.stubGlobal('fetch', doors.fetch);
  git('init', '-q');
  writeFileSync(join(project, '.gitignore'), '.objectstack/\nnode_modules\n');
  put(folderWith());
  commit();
  expect(await run('sync')).toMatchObject({ exit: 0 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
/** A folder with all its documents, and its lines in `index.ts`. */
function takeAway(folder: string): void {
  rmSync(at(folder), { recursive: true });
  writeFileSync(at('index.ts'), read('index.ts').split('\n').filter((line) => !line.includes(`./${folder}/index.js`) && !line.startsWith(`  ${folder}:`)).join('\n'));
}
/** Another machine pulls a change made in Studio, sends one, and commits both; `git pull` brings them here. */
async function syncElsewhere(): Promise<void> {
  const first = project;
  clone();
  await run('sync');
  change('object/leave_type', (body) => { body.label = 'Kind'; });
  edit(REQUEST, "label: 'Leave request'", "label: 'Time off'");
  expect((await run('sync')).exit).toBe(0);
  commit();
  const second = project;
  project = first;
  git('pull', '-q', second, 'main');
}
/** The project sees this package's own dependencies, which the check of `logic/` needs. */
const link = (): void => symlinkSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../node_modules'), join(project, 'node_modules'));

describe('on a machine with no record', () => {
  it('a change made in Studio and one made here come together, and nobody is asked', async () => {
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    edit(TYPE, "label: 'Name'", "label: 'Title'");
    edit(REQUEST, "label: 'Leave request'", "label: 'Time off'");
    commit();
    clone();
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(0);
    expect(said).toContain('No sync is recorded on this machine, so git and the history on the server say');
    expect(read(TYPE)).toBe(swap("label: 'Name'", "label: 'Title'")(swap('Leave type', 'Kind')(folderWith().get(TYPE)!)));
    expect([live('object/leave_type').label, live('object/leave_type').fields.name.label, live('object/leave_request').label]).toEqual(['Kind', 'Title', 'Time off']);
    expect(doors.writes.filter((write) => write.startsWith('PUT')).sort()).toEqual(['PUT /meta/object/leave_request?mode=draft', 'PUT /meta/object/leave_type?mode=draft']);
    expect(await run('sync')).toMatchObject({ exit: 0, said: expect.stringContaining('hold the same') });
    expect(doors.writes).toEqual([]);
  });

  it('a place that both sides changed is marked, that place alone, and nothing is sent', async () => {
    change('object/leave_type', (body) => { body.label = 'Kind'; body.fields.days = { type: 'number', label: 'Days' }; });
    edit(TYPE, "label: 'Leave type'", "label: 'Sort'");
    commit();
    clone();
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(1);
    expect(said).toMatch(/changed in these files:\n\s+`label`: "Leave type", now "Sort"\n\s+changed on the server:\n\s+`label`: "Leave type", now "Kind"/);
    expect(read(TYPE)).toContain("  name: 'leave_type',\n<<<<<<< these files\n  label: 'Sort',\n=======\n  label: 'Kind',\n>>>>>>> the server\n  sharingModel");
    expect(read(TYPE)).toContain("days: Field.number({ label: 'Days' }),");
    expect(doors.writes).toEqual([]);
  });

  it('what was made or deleted on one side comes, goes, or is sent', async () => {
    doors.save('object/leave_balance', { name: 'leave_balance', label: 'Balance', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } });
    doors.remove('app/leave_app');
    doors.remove('view/leave_request.approved');
    takeAway('translations');
    commit();
    clone();
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(0);
    expect([existsSync(at('objects/leave_balance.object.ts')), existsSync(at('apps/leave_app.app.ts'))]).toEqual([true, false]);
    expect(read('views/leave_request.view.ts')).not.toContain('approved: {');
    expect(doors.writes).toEqual(['DELETE /meta/translation/leave_zh_hans']);
  });

  it('what both sides made has marks where they differ, and the fields of both', async () => {
    doors.save('object/leave_balance', { name: 'leave_balance', label: 'Balance', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' }, days: { type: 'number', label: 'Days' } } });
    put([['objects/leave_balance.object.ts', `import { ObjectSchema, Field } from '@objectstack/spec/data';

export const LeaveBalance = ObjectSchema.create({
  name: 'leave_balance',
  label: 'Leave balance',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name' }), // who
    left: Field.number({ label: 'Left' }),
  },
});
`]]);
    edit('objects/index.ts', 'export { LeaveType }', "export { LeaveBalance } from './leave_balance.object.js';\nexport { LeaveType }");
    commit();
    clone();
    expect((await run('sync')).exit).toBe(1);
    const text = read('objects/leave_balance.object.ts');
    expect(text.match(/<<<<<<<[\s\S]*?>>>>>>> the server/g)).toEqual(["<<<<<<< these files\n  label: 'Leave balance',\n=======\n  label: 'Balance',\n>>>>>>> the server"]);
    for (const field of ["name: Field.text({ label: 'Name' }), // who", "left: Field.number({ label: 'Left' }),", "days: Field.number({ label: 'Days' }),"]) expect(text).toContain(field);
  });

  it('the manifest is put together key by key', async () => {
    Object.assign(doors.manifest!, { name: 'Time off', description: 'Who is away' });
    edit('index.ts', "version: '1.0.0', // raised by hand", "version: '1.1.0', // raised by hand");
    commit();
    clone();
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(0);
    for (const line of ["name: 'Time off'", "description: 'Who is away'", "version: '1.1.0', // raised by hand"]) expect(read('index.ts')).toContain(line);
    expect(doors.manifest).toMatchObject({ name: 'Time off', description: 'Who is away', version: '1.1.0' });
  });

  it('nobody has to commit before the first sync, nor have git at all', async () => {
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    edit(REQUEST, "label: 'Leave request'", "label: 'Time off'");
    edit('index.ts', "version: '1.0.0', // raised by hand", "version: '1.1.0', // raised by hand");
    rmSync(join(project, '.git'), { recursive: true });
    rmSync(join(project, '.objectstack'), { recursive: true });
    const { exit, said } = await run('sync');
    // What the file says is no version that the server ever had.
    expect(exit, said).toBe(1);
    expect(read(TYPE)).toContain("label: 'Kind'");
    expect(read(REQUEST)).toMatch(/<<<<<<< these files\n {2}label: 'Time off',\n=======\n {2}label: 'Leave request',\n>>>>>>> the server/);
    expect(read('index.ts')).toMatch(/<<<<<<< these files\n {4}version: '1.1.0', \/\/ raised by hand\n=======\n {4}version: '1.0.0',/);
  });

  it('what the server has in a form that no file holds is named, and the files\' version of it stays one that was changed here', async () => {
    doors.save('view/leave_request.old', { name: 'leave_request.old', object: 'leave_request', type: 'grid', columns: ['name'] });
    edit(VIEWS, "label: 'Approved'", "label: 'Agreed'");
    for (const folder of ['.git', '.objectstack']) rmSync(join(project, folder), { recursive: true });
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(1);
    expect(said).toContain("view 'leave_request.old': It is stored in an older form.");
    expect(doors.writes).toEqual([]);
    // Somebody tidies up in Studio, and the two sides can be compared again.
    doors.remove('view/leave_request.old');
    change('view/leave_request.approved', (body) => { body.label = 'Granted'; });
    expect((await run('sync')).exit).toBe(1);
    expect(read(VIEWS)).toMatch(/<<<<<<< these files\n +label: 'Agreed',\n=======\n +label: 'Granted',\n>>>>>>> the server/);
  });

  it('a version that the text of the file does not take is as good as none: both sides are marked', async () => {
    change('object/leave_request', (body) => { body.label = 'Leave'; });
    edit(REQUEST, "Field.number({ label: 'Days', scale: 1 })", "Field.text({ label: 'Days' /* or half a day */ })");
    commit();
    clone();
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(1);
    const [here, there] = read(REQUEST).split('\n=======\n');
    expect(here).toMatch(/<<<<<<< these files\n[^]*Field\.text\(\{ label: 'Days' \/\* or half a day \*\/ \}\)/);
    expect(there).toMatch(/label: 'Leave',\n[^]*Field\.number\(\{ label: 'Days', scale: 1 \}\)[^]*>>>>>>> the server/);
    expect(doors.writes).toEqual([]);
  });

  it('a clone with Windows line ends, and a git worktree', async () => {
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    const first = project;
    clone('-c', 'core.autocrlf=true');
    expect((await run('sync')).exit).toBe(0);
    expect(read(TYPE)).toBe(swap('Leave type', 'Kind')(folderWith().get(TYPE)!).replace(/\n/g, '\r\n'));
    project = first;
    const next = join(root, String(made++));
    git('worktree', 'add', '-q', '-b', 'session', next);
    project = next;
    expect((await run('sync')).exit).toBe(0);
    expect(read(TYPE)).toBe(swap('Leave type', 'Kind')(folderWith().get(TYPE)!));
  });

  it('a clone that lacks the older commits asks where they would tell, and says how to get them', async () => {
    edit(REQUEST, "label: 'Leave request'", "label: 'Time off'");
    commit();
    clone('--depth', '1');
    const shallow = await run('sync');
    expect(shallow).toMatchObject({ exit: 1, said: expect.stringContaining('`git fetch --unshallow`') });
    git('checkout', '-q', '--', '.');
    rmSync(join(project, '.objectstack'), { recursive: true });
    git('fetch', '-q', '--unshallow');
    expect((await run('sync')).exit).toBe(0);
    expect(live('object/leave_request').label).toBe('Time off');
  });

  it('a key that may not read the history stops where the sides differ, and goes on where they do not', async () => {
    doors.history = null;
    clone();
    expect((await run('sync')).exit).toBe(0);
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    clone();
    const { exit, said } = await run('sync');
    expect(exit).toBe(1);
    expect(said).toContain("object 'leave_type': not the same on both sides");
    expect(git('status', '--short')).toBe('');
  });

  it('`os push` sends what the files changed, and stops at what the server did', async () => {
    edit(REQUEST, "label: 'Leave request'", "label: 'Time off'");
    commit();
    clone();
    const { exit, said } = await run('push');
    expect(exit, said).toBe(0);
    expect(live('object/leave_request').label).toBe('Time off');
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    clone();
    expect(await run('push')).toMatchObject({ exit: 1, said: expect.stringContaining("object 'leave_type'") });
    expect(doors.writes).toEqual([]);
  });
});

describe('a script that `logic/` makes, on a machine with no record', () => {
  const HOOK = 'hooks/check_days.hook.ts';
  const RULES = 'logic/rules.ts';
  const script = (): string => live('hook/check_days').body.source;
  beforeEach(async () => {
    link();
    put(new Map([
      ['hooks/index.ts', "export { CheckDays } from './check_days.hook.js';\n"],
      [HOOK, "import * as Data from '@objectstack/spec/data';\nimport { checkDays } from '../logic/rules.js';\n\nexport const CheckDays: Data.Hook = {\n  name: 'check_days',\n  object: 'leave_request',\n  events: ['beforeInsert'],\n  handler: checkDays,\n  capabilities: [],\n};\n"],
      [RULES, "import type { HookContext } from '@objectstack/spec/data';\n\nexport function checkDays(ctx: HookContext): void {\n  if (Number(ctx.input.days) <= 0) throw new Error('Too short');\n}\n"],
    ]));
    edit('index.ts', 'import * as views', "import * as hooks from './hooks/index.js';\nimport * as views");
    edit('index.ts', '  views:', '  hooks: exportsOf(hooks),\n  views:');
    commit();
    expect(await run('sync')).toMatchObject({ exit: 0 });
  });

  it('changed here since a push: sent', async () => {
    edit(RULES, 'Too short', 'Too few days');
    commit();
    change('hook/check_days', (body) => { body.priority = 50; });
    clone();
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(0);
    expect(script()).toContain('Too few days');
    expect([read(HOOK).includes('priority: 50'), live('hook/check_days').priority]).toEqual([true, 50]);
  });

  it('deleted here since a push: deleted', async () => {
    takeAway('hooks');
    commit();
    clone();
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(0);
    expect(doors.writes).toEqual(['DELETE /meta/hook/check_days']);
  });

  it('edited on the server: told once, and the next sync puts the text of `logic/` back', async () => {
    change('hook/check_days', (body) => { body.body.source = body.body.source.replace('Too short', 'Too few days'); });
    clone();
    const { exit, said } = await run('sync');
    expect(exit).toBe(1);
    expect(said).toContain("hook 'check_days', from `checkDays` in `logic/rules.ts`: the server's text is in .objectstack/sync/");
    expect([doors.writes, script().includes('Too few days')]).toEqual([[], true]);
    expect((await run('sync')).exit).toBe(0);
    expect(script()).toContain('Too short');
  });
});

describe('beside a record', () => {
  it('files that git took back: nothing is sent, and the change they would undo is named', async () => {
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    expect((await run('sync')).exit).toBe(0);
    commit();
    git('checkout', 'HEAD~1', '--', '.');
    edit(REQUEST, "label: 'Leave request'", "label: 'Time off'");
    const { exit, said } = await run('sync');
    expect(exit).toBe(1);
    expect(said).toMatch(/Changed here, and not on \S+ yet:\n\s+object 'leave_request'\n\s+`label`: "Leave request", now "Time off"\n/);
    expect(said).toMatch(/These files went back to an older version[^\n]*\n\s+object 'leave_type'\n\s+`label`: "Kind", now "Leave type"\n/);
    expect(said).toContain(`\`os pull ${ID}\` brings the change into the files again, \`os push ${ID}\` undoes it on the server.`);
    expect([doors.writes, live('object/leave_type').label]).toEqual([[], 'Kind']);
    // It says so until somebody decides.
    expect((await run('sync')).exit).toBe(1);
  });

  it('`os pull` brings that change into the files again', async () => {
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    await run('sync');
    commit();
    git('checkout', 'HEAD~1', '--', '.');
    expect((await run('pull')).exit).toBe(0);
    expect(read(TYPE)).toContain("label: 'Kind'");
    expect((await run('sync')).exit).toBe(0);
    expect(doors.writes).toEqual([]);
  });

  it('`os push` undoes it on the server, and says so', async () => {
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    await run('sync');
    commit();
    git('checkout', 'HEAD~1', '--', '.');
    const { exit, said } = await run('push');
    expect(exit, said).toBe(0);
    expect(said).toMatch(/this undoes what was changed on the server after it:\n\s+object 'leave_type'\n\s+`label`: "Kind", now "Leave type"/);
    expect(live('object/leave_type').label).toBe('Leave type');
  });

  it('another branch: what it does not have yet is not deleted on the server, nor its manifest put back', async () => {
    git('branch', 'older');
    doors.save('object/leave_balance', { name: 'leave_balance', label: 'Balance', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } });
    Object.assign(doors.manifest!, { name: 'Time off' });
    await run('sync');
    commit();
    git('checkout', '-q', 'older');
    const { exit, said } = await run('sync');
    expect(exit).toBe(1);
    expect(said).toMatch(/These files went back to an older version[^\n]*\n\s+object 'leave_balance': only on the server\n\s+the manifest\n\s+`name`: "Time off", now "Leave"/);
    expect(doors.writes).toEqual([]);
    git('checkout', '-q', 'main');
    expect(await run('sync')).toMatchObject({ exit: 0, said: expect.stringContaining('hold the same') });
  });

  it('what was pushed from here may be taken back: only the change of a person is asked about', async () => {
    edit(TYPE, "label: 'Leave type'", "label: 'Sort'");
    commit();
    await run('sync');
    git('checkout', 'HEAD~1', '--', '.');
    expect((await run('sync')).exit).toBe(0);
    expect(live('object/leave_type').label).toBe('Leave type');
  });

  it('without git nothing goes back: what is deleted here is meant to go', async () => {
    rmSync(join(project, '.git'), { recursive: true });
    doors.save('position/leave_clerk', { name: 'leave_clerk', label: 'Clerk' });
    expect((await run('sync')).exit).toBe(0);
    takeAway('positions');
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(0);
    expect(doors.writes).toEqual(['DELETE /meta/position/leave_clerk']);
  });

  it('`git pull` of what another machine synced: nothing to do', async () => {
    await syncElsewhere();
    expect(await run('sync')).toMatchObject({ exit: 0, said: expect.stringContaining('hold the same') });
    expect(doors.writes).toEqual([]);
  });

  it('an edit on top of what another machine synced is sent, committed or not', async () => {
    await syncElsewhere();
    edit(TYPE, "label: 'Kind'", "label: 'Sort'");
    edit(REQUEST, "label: 'Time off'", "label: 'Absence'");
    git('add', `packages/${ID}/${REQUEST}`);
    git('commit', '-q', '-m', 'work');
    const { exit, said } = await run('sync');
    expect(exit, said).toBe(0);
    expect([live('object/leave_type').label, live('object/leave_request').label]).toEqual(['Sort', 'Absence']);
  });

  it('only what changed is read, and no history where the record and the newest commit say the same', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (input: unknown, init?: RequestInit) => (asked.push(decodeURIComponent(String(input)).replaceAll('+', ' ')), doors.fetch(input, init)));
    const read = (): string[] => asked.splice(0).filter((url) => /\/layers|\$in/.test(url)).map((url) => url.replace(/^.*\/meta\/|\?.*$/g, ''));
    // What a push sent is read once, as the server stored it.
    await run('sync');
    expect(read()).toHaveLength(doors.items.size);
    await run('sync');
    expect(read()).toEqual([]);
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    edit(REQUEST, "label: 'Leave request'", "label: 'Time off'");
    expect((await run('sync')).exit).toBe(0);
    expect(read()).toEqual(['object/leave_type/layers']);
  });
});

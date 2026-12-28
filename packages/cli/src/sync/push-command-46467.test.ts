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

  it('`--allow-data-loss` for an item that this push does not touch asks nothing', async () => {
    put(folderWith());
    await push();
    put(folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") }));
    expect((await push(...DELETE_IT)).exit).toBe(0);
  });

  it('`--replace` asks on this machine too, and `--yes` does not answer it', async () => {
    put(folderWith());
    await push();
    doors.save('object/leave_extra', { name: 'leave_extra', label: 'Extra', fields: {} });
    doors.writes.length = 0;
    const flags = ['--replace', '--allow-data-loss', 'object/leave_extra'];
    expect((await push()).exit).toBe(1);
    expect(await push(...flags, '--yes')).toMatchObject({ exit: 1, said: expect.stringContaining('needs a yes on a terminal') });
    expect(doors.writes).toEqual([]);
    Object.assign(terminal, { present: true, answer: true });
    expect((await push(...flags)).exit).toBe(0);
    expect(doors.items.has('object/leave_extra')).toBe(false);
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

  it('on a publish without an answer, and claims nothing', async () => {
    doors.publishing = () => ({ status: 504, body: {} });
    put(folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") }));
    const { exit, said } = await push();
    expect(exit).toBe(1);
    expect(said).toContain('it is not known whether these changes are live');
    expect(said).not.toContain('was not published');
  });

  it('on a delete that is owed', async () => {
    doors.undeletable.add('object/leave_type');
    Object.assign(terminal, { present: true, answer: true });
    put(withoutType);
    expect(await push(...DELETE_IT)).toMatchObject({ exit: 1, said: expect.stringContaining('The next push tries again') });
  });
});

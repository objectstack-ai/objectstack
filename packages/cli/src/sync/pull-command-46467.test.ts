// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D3, D4, D6, D7] `os pull` as a command, on a project folder on disk
 * and a server that answers from memory: what it stops on before it writes,
 * whom it asks, which files it writes and removes, and how it exits. What a
 * pull makes of the texts is `pull-46467.test.ts`.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config } from '@oclif/core';
import type { StoredItems } from './documents.js';
import { ID, folderWith, saved, storedFrom, swap } from './sync-46467.fixture.js';
import { readSyncState, syncStateFile } from './state.js';

const terminal = vi.hoisted(() => ({ present: false, answer: false, asked: [] as string[], meanwhile: () => undefined as void }));
vi.mock('../utils/terminal-confirm.js', () => ({
  canAskOnTerminal: () => terminal.present,
  askYesNo: async (question: string) => { terminal.asked.push(question); terminal.meanwhile(); return terminal.answer; },
}));
const { default: Pull } = await import('../commands/pull.js');
const { isExitSignal } = await import('../utils/format.js');

const config = await Config.load({ root: resolve(dirname(fileURLToPath(import.meta.url)), '../..') });
const root = mkdtempSync(join(tmpdir(), 'os-pull-command-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const LOCAL = 'http://localhost:4000';
const REMOTE = 'https://leave.example.com';
const MANIFEST = { id: ID, namespace: 'leave', version: '1.0.0', type: 'app', name: 'Leave', syncable: true };

let project: string;
let held: { manifest: Record<string, unknown>; writable: boolean; items: StoredItems } | null;
let writes: Array<{ request: string; body: unknown }>;
/** The ids of the server's metadata history, or null when this key may not read it. */
let history: string[] | null;
/** Runs when the server is asked for a path. */
let onRead: (path: string) => void;
let made = 0;

beforeEach(() => {
  project = join(root, String(made++));
  mkdirSync(project);
  held = { manifest: { ...MANIFEST }, writable: true, items: storedFrom(folderWith()) };
  writes = [];
  history = ['first'];
  onRead = () => undefined;
  Object.assign(terminal, { present: false, answer: false, asked: [], meanwhile: () => undefined });
  vi.spyOn(process, 'cwd').mockReturnValue(project);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = decodeURIComponent(new URL(url).pathname.replace('/api/v1', ''));
    const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
    if (init.method !== 'GET') {
      writes.push({ request: `${init.method} ${path}`, body: JSON.parse(String(init.body)) });
      Object.assign(held!.manifest, JSON.parse(String(init.body)));
      return answer(200, {});
    }
    onRead(path);
    if (path === '/data/sys_metadata_history') {
      if (!history) return answer(403, { code: 'PERMISSION_DENIED', error: 'no' });
      const filter = new URL(url).searchParams.get('filter');
      return answer(200, { records: (filter ? history.filter((id) => id === JSON.parse(filter)[2]) : history.slice(-1)).map((id) => ({ id })) });
    }
    if (path === `/packages/${ID}`) return held ? answer(200, { data: { manifest: held.manifest, writable: held.writable } }) : answer(404, { code: 'RESOURCE_NOT_FOUND', error: 'none' });
    if (path === '/security/package-access-census') return answer(200, { data: {} });
    if (path.endsWith('/export')) return answer(200, { data: {} });
    if (path === '/meta/_drafts') return answer(200, { drafts: [] });
    const [, , type, name] = path.split('/');
    if (!name) return answer(200, { items: [...held!.items.values()].filter((i) => i.type === type).map((i) => ({ name: i.name, _packageId: ID })) });
    const item = held!.items.get(`${type}/${name}`)!;
    return answer(200, { overlay: item.body, overlayVersion: item.version });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const inPackage = (file: string): string => join(project, 'packages', ID, file);
function put(files: Iterable<[string, string]>): void {
  for (const [file, text] of files) {
    mkdirSync(dirname(inPackage(file)), { recursive: true });
    writeFileSync(inPackage(file), text);
  }
}
/** Whether the folder on disk is `files`, and holds nothing of the fixture's beside them. */
function expectFolder(files: ReadonlyMap<string, string>): void {
  for (const [file, text] of files) expect(readFileSync(inPackage(file), 'utf8'), file).toBe(text);
  for (const file of folderWith().keys()) expect(existsSync(inPackage(file)), file).toBe(files.has(file));
}

const pull = (...argv: string[]): Promise<{ exit: number; said: string }> => pullOf(ID, ...argv);
async function pullOf(id: string, ...argv: string[]): Promise<{ exit: number; said: string }> {
  const said: string[] = [];
  const spies = (['log', 'warn', 'error'] as const).map((face) => vi.spyOn(console, face).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' '))));
  const args = argv.includes('--url') ? argv : [...argv, '--url', LOCAL];
  try {
    await Pull.run([id, '--token', 'key-1234', ...args], config);
    return { exit: 0, said: said.join('\n') };
  } catch (error) {
    if (!isExitSignal(error)) throw error;
    return { exit: (error as unknown as { oclif: { exit: number } }).oclif.exit, said: said.join('\n') };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe('what it writes', () => {
  it('a change into its file alone, the file of a deleted item away, and the record of the sync', async () => {
    put(folderWith());
    expect((await pull()).exit).toBe(0);
    held!.items = saved(held!.items, 'object/leave_type', (b) => { b.label = 'Kind'; });
    held!.items.delete('app/leave_app');
    held!.items.delete('translation/leave_zh_hans');

    const { exit, said } = await pull();

    expect(exit, said).toBe(0);
    expect(existsSync(inPackage('apps/leave_app.app.ts'))).toBe(false);
    expect(readFileSync(inPackage('objects/leave_type.object.ts'), 'utf8')).toBe(swap('Leave type', 'Kind')(folderWith().get('objects/leave_type.object.ts')!));
    expect(readFileSync(inPackage('objects/leave_request.object.ts'), 'utf8')).toBe(folderWith().get('objects/leave_request.object.ts'));
    expect(writes).toEqual([]);
    const record = syncStateFile(project, LOCAL, ID);
    expect([...readSyncState(record)!.items.keys()]).not.toContain('app/leave_app');
    expect(readFileSync(record, 'utf8')).not.toContain('key-1234');
  });

  it('exits 1 when something could not be pulled, and names it', async () => {
    put(folderWith());
    await pull();
    held!.items = new Map(held!.items).set('app/leave_two', { type: 'app', name: 'leave_two', body: { name: 'leave_two', label: 'Two', navigation: [] }, version: 'v' });
    const { exit, said } = await pull();
    expect(exit).toBe(1);
    expect(said).toContain("app 'leave_two'");
    expectFolder(folderWith());
  });

  it('git marks where both sides changed one place, exits 1, and does not go on until they are gone', async () => {
    put(folderWith());
    await pull();
    held!.items = saved(held!.items, 'object/leave_type', (b) => { b.label = 'Kind'; });
    put(folderWith({ 'objects/leave_type.object.ts': swap('Leave type', 'Sort') }));

    expect((await pull()).exit).toBe(1);
    expect(readFileSync(inPackage('objects/leave_type.object.ts'), 'utf8')).toMatch(/<<<<<<< these files[\s\S]*'Sort'[\s\S]*'Kind'[\s\S]*>>>>>>> the server/);
    const again = await pull();
    expect(again.exit).toBe(1);
    expect(again.said).toContain('objects/leave_type.object.ts');
  });

  it('says what each side changed in a file it marks', async () => {
    put(folderWith());
    await pull();
    held!.items = saved(held!.items, 'object/leave_type', (b) => { b.label = 'Kind'; });
    put(folderWith({ 'objects/leave_type.object.ts': swap('Leave type', 'Sort') }));
    const { said } = await pull();
    expect(said).toMatch(/changed in these files:\n\s+`label`: "Leave type", now "Sort"\n\s+changed on the server:\n\s+`label`: "Leave type", now "Kind"/);
  });

  it('an older version of the files is not called up to date: what a push would undo is listed', async () => {
    put(folderWith());
    await pull();
    held!.items = saved(held!.items, 'object/leave_type', (b) => { b.label = 'Kind'; });
    expect((await pull()).said).toContain('now holds the changes made on');
    // What `git checkout` of an earlier commit leaves: the old files beside the newer record of the sync.
    put(folderWith());
    const { exit, said } = await pull();
    expect(exit).toBe(0);
    expect(said).not.toContain('already holds everything');
    expect(said).toMatch(/object 'leave_type'\n\s+`label`: "Kind", now "Leave type"/);
    expect(said).toContain('os pull --replace');
    expectFolder(folderWith());
  });
});

describe('a file saved while it runs', () => {
  const edited = swap("name: Field.text({ label: 'Name', required: true }),", "name: Field.text({ label: 'Title', required: true }),");

  it('is read again: both changes are in the file', async () => {
    put(folderWith());
    await pull();
    held!.items = saved(held!.items, 'object/leave_type', (b) => { b.label = 'Kind'; });
    onRead = (path) => { if (path.endsWith('/export')) put(folderWith({ 'objects/leave_type.object.ts': edited })); };
    const { exit, said } = await pull();
    expect(exit, said).toBe(0);
    expect(readFileSync(inPackage('objects/leave_type.object.ts'), 'utf8')).toBe(swap('Leave type', 'Kind')(edited(folderWith().get('objects/leave_type.object.ts')!)));
  });

  it('again and again: gives up after three readings and writes nothing', async () => {
    put(folderWith({ 'objects/leave_type.object.ts': swap('Leave type', 'Sort') }));
    let saves = 0;
    Object.assign(terminal, { present: true, answer: true, meanwhile: () => put(folderWith({ 'objects/leave_type.object.ts': swap('Leave type', `Sort ${saves += 1}`) })) });
    expect(await pull('--replace')).toMatchObject({ exit: 1, said: expect.stringContaining('keep changing while this runs') });
    expect(saves).toBe(3);
    expectFolder(folderWith({ 'objects/leave_type.object.ts': swap('Leave type', 'Sort 3') }));
    expect(existsSync(syncStateFile(project, LOCAL, ID))).toBe(false);
  });
});

describe('stops, and changes no file', () => {
  const stops = async (said: string, ...argv: string[]): Promise<void> => {
    const run = await pull(...argv);
    expect(run.exit, run.said).toBe(1);
    expect(run.said).toContain(said);
    expect(writes).toEqual([]);
  };

  it('when the server holds no such package', async () => {
    put(folderWith());
    held = null;
    await stops('nothing to pull');
    expectFolder(folderWith());
  });

  it('when the server holds it as code', async () => {
    held!.writable = false;
    await stops('read-only');
    expect(existsSync(join(project, 'packages'))).toBe(false);
  });

  it('when the project config imports the folder', async () => {
    put(folderWith());
    writeFileSync(join(project, 'objectstack.config.ts'), `import leave from './packages/${ID}/index.js';\nexport default leave;\n`);
    await stops('objectstack.config.ts:1');
  });

  it('when the folder is gone and was synced before, until `--replace` writes it again', async () => {
    put(folderWith());
    await pull();
    rmSync(join(project, 'packages'), { recursive: true });
    await stops('synced before and is gone');
    expect(existsSync(join(project, 'packages'))).toBe(false);
    expect((await pull('--replace')).exit).toBe(0);
    expect(existsSync(inPackage('objects/leave_type.object.ts'))).toBe(true);
  });

  it.each([
    ['cannot be read', '{'],
    ['another version', '{"format":0}'],
  ])('when the record of the last sync %s', async (said, text) => {
    put(folderWith());
    const record = syncStateFile(project, LOCAL, ID);
    mkdirSync(dirname(record), { recursive: true });
    writeFileSync(record, text);
    await stops(said);
    expectFolder(folderWith());
  });

  it('when another database answers at the address, or an older copy of it: what it holds is no change', async () => {
    put(folderWith());
    await pull();
    const newer = folderWith({ 'objects/leave_type.object.ts': swap('Leave type', 'Kind') });
    put(newer);
    held!.items = storedFrom(newer);
    history!.push('second');
    await pull();

    history = ['first'];
    held!.items = storedFrom(folderWith());
    await stops('the server is not the one of the last sync');
    expectFolder(newer);

    // With a key that may not read the history nobody can tell, and the record counts as it did.
    history = null;
    expect((await pull()).exit).toBe(0);
    expectFolder(folderWith());
  });

  it('for the changes made to an installed package, and for something that is no address', async () => {
    expect(await pullOf('com.acme.crm.custom')).toMatchObject({ exit: 1, said: expect.stringContaining('installed package') });
    await stops('not a server address', '--url', 'leave.example.com');
  });
});

describe('the yes it waits for', () => {
  const unmarked = (): void => { delete held!.manifest.syncable; };

  it('nobody is asked on this machine: a package made in Studio is marked there and its folder written', async () => {
    unmarked();
    expect((await pull()).exit).toBe(0);
    expect(writes).toEqual([{ request: `PATCH /packages/${ID}`, body: { syncable: true } }]);
    expect(readFileSync(inPackage('index.ts'), 'utf8')).toContain('syncable: true');
    expect(terminal.asked).toEqual([]);
  });

  it('a remote server is marked after a yes or `--yes`; a no ends the run without an error, and writes nothing', async () => {
    unmarked();
    terminal.present = true;
    expect(await pull('--url', REMOTE)).toMatchObject({ exit: 0, said: expect.stringContaining('Nothing was changed') });
    expect([writes, existsSync(join(project, 'packages')), terminal.asked.length]).toEqual([[], false, 1]);
    terminal.answer = true;
    expect((await pull('--url', REMOTE)).exit).toBe(0);
    expect(writes).toHaveLength(1);
  });

  it('`--replace` asks on this machine too, and `--yes` does not answer it', async () => {
    const edited = folderWith({ 'objects/leave_type.object.ts': swap('Leave type', 'Sort') });
    put(edited);
    const refused = await pull('--replace', '--yes');
    expect(refused).toMatchObject({ exit: 1, said: expect.stringContaining('needs a yes on a terminal') });
    expectFolder(edited);
    terminal.present = true;
    expect((await pull('--replace')).exit).toBe(0);
    expectFolder(edited);
    terminal.answer = true;
    expect((await pull('--replace')).exit).toBe(0);
    expectFolder(folderWith());
    expect(terminal.asked).toHaveLength(2);
  });
});

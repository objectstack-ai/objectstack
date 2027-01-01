// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D4] `os sync` as a command, on a project folder on disk and a
 * server that answers from memory: what it does in one run, what it stops on
 * before anything is sent, and when it starts over. What one half does by
 * itself is in the tests of `os pull` and `os push`.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config } from '@oclif/core';
import { Doors } from './doors-46467.fixture.js';
import { ID, folderWith, swap } from './sync-46467.fixture.js';

const person = vi.hoisted(() => ({ asked: undefined as string[] | undefined }));
// With no person there is no terminal; the one there is says no.
vi.mock('../utils/terminal-confirm.js', () => ({ canAskOnTerminal: () => person.asked !== undefined, askYesNo: async (question: string) => { person.asked!.push(question); return false; } }));
const { default: Sync } = await import('../commands/sync.js');
const { isExitSignal } = await import('../utils/format.js');

const config = await Config.load({ root: resolve(dirname(fileURLToPath(import.meta.url)), '../..') });
const root = mkdtempSync(join(tmpdir(), 'os-sync-command-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const LOCAL = 'http://localhost:4000';
/** A second package, which the first one depends on, though its id comes after. */
const BASE = 'com.acme.people';
const TYPE = 'objects/leave_type.object.ts';
const REQUEST = 'objects/leave_request.object.ts';

let project: string;
let doors: Doors;
let base: Doors;
let made = 0;

beforeEach(() => {
  project = join(root, String(made++));
  mkdirSync(project);
  [doors, base] = [new Doors(), new Doors(BASE)];
  person.asked = undefined;
  vi.spyOn(process, 'cwd').mockReturnValue(project);
  // One server with both packages.
  vi.stubGlobal('fetch', (input: unknown, init: RequestInit = {}) => (`${String(input)} ${String(init.body)}`.includes(BASE) && !String(init.body).includes(`"id":"${ID}"`) ? base : doors).fetch(input, init));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const at = (file: string, id = ID): string => join(project, 'packages', id, file);
const read = (file: string, id = ID): string => readFileSync(at(file, id), 'utf8');
function put(files: Iterable<readonly [string, string]>, id = ID): void {
  for (const [file, text] of files) {
    mkdirSync(dirname(at(file, id)), { recursive: true });
    writeFileSync(at(file, id), text);
  }
}
const edit = (file: string, from: string, to: string): void => writeFileSync(at(file), swap(from, to)(read(file)));
const live = (key: string): any => doors.items.get(key)?.body;
/** Somebody changes an item in Studio. */
function change(key: string, by: (body: any) => void): void {
  const body = structuredClone(live(key));
  by(body);
  doors.save(key, body);
}

async function sync(...argv: string[]): Promise<{ exit: number; said: string }> {
  const said: string[] = [];
  const spies = (['log', 'warn', 'error'] as const).map((face) => vi.spyOn(console, face).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' '))));
  try {
    await Sync.run(['--token', 'key-1234', '--url', LOCAL, ...argv], config);
    return { exit: 0, said: said.join('\n') };
  } catch (error) {
    if (!isExitSignal(error)) throw error;
    return { exit: (error as unknown as { oclif: { exit: number } }).oclif.exit, said: said.join('\n') };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

/** The project and the server hold the same, and no request of that is counted. */
async function begin(): Promise<void> {
  put(folderWith());
  expect(await sync()).toMatchObject({ exit: 0, said: expect.stringContaining(`✓ packages/${ID} and ${LOCAL} hold the same`) });
  doors.writes.length = 0;
}

describe('in one run', () => {
  it('brings in what the server changed, sends what the files changed, and reads the package once before it sends', async () => {
    await begin();
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    change('object/leave_request', (body) => { body.label = 'Time off'; });
    edit(REQUEST, "label: 'Days'", "label: 'Days off'");
    const reads: string[] = [];
    doors.before = (method, path) => void (path.endsWith('/export') && reads.push(path));
    const { exit, said } = await sync();
    expect(exit).toBe(0);
    expect(said).toContain("    Changed: object 'leave_type'\n");
    expect(said).toContain(`    Files it changed:\n      packages/${ID}/${REQUEST}\n      packages/${ID}/${TYPE}\n`);
    expect(said).toContain(`Changed here, and not on ${LOCAL} yet:\n    object 'leave_request'\n      \`fields.days.label\`: "Days", now "Days off"`);
    expect(read(TYPE)).toContain("label: 'Kind'");
    expect(live('object/leave_request')).toMatchObject({ label: 'Time off', fields: { days: { label: 'Days off' } } });
    expect(reads).toHaveLength(1);
    expect(await sync()).toMatchObject({ exit: 0, said: expect.not.stringContaining('this will:') });
  });

  it('writes the folder of a package that only the server holds, and says when nobody holds it', async () => {
    await begin();
    rmSync(join(project, 'packages'), { recursive: true });
    rmSync(join(project, '.objectstack'), { recursive: true });
    expect(await sync()).toMatchObject({ exit: 1, said: expect.stringContaining('so name the package by its id') });
    // Made in Studio, so nobody said yet that it is synced.
    delete doors.manifest!.syncable;
    expect((await sync(ID)).exit).toBe(0);
    expect(read(TYPE)).toContain("name: 'leave_type'");
    expect(read('index.ts')).toContain('syncable: true');
    expect(doors.writes).toEqual([`PATCH /packages/${ID}`]);
    expect(await sync('com.acme.nowhere')).toMatchObject({ exit: 1 });
  });

  it('creates in a new database what an earlier sync had in the old one, and does not bring back what somebody deleted', async () => {
    await begin();
    const { history } = doors;
    doors = new Doors();
    doors.history.push(...history);
    expect(await sync()).toMatchObject({ exit: 1, said: expect.stringContaining(`Somebody deleted the package '${ID}' on ${LOCAL}.\n    Delete packages/${ID} too, or create the package there again with \`os push ${ID}\`.`) });
    expect(doors.writes).toEqual([]);
    doors = new Doors();
    expect(await sync()).toMatchObject({ exit: 0, said: expect.stringContaining(`create the package '${ID}'`) });
  });
});

describe('sends nothing', () => {
  it('while both sides changed one place', async () => {
    await begin();
    change('object/leave_type', (body) => { body.label = 'Kind'; });
    edit(TYPE, "label: 'Leave type'", "label: 'Sort'");
    edit(REQUEST, "label: 'Days'", "label: 'Days off'");
    expect(await sync()).toMatchObject({ exit: 1, said: expect.stringContaining('Nothing was sent. Settle what is listed above, then run `os sync` again.') });
    expect(read(TYPE)).toContain('<<<<<<< these files');
    expect(await sync()).toMatchObject({ exit: 1, said: expect.stringContaining(`packages/${ID}/${TYPE}:`) });
    expect(doors.writes).toEqual([]);
    writeFileSync(at(TYPE), read(TYPE).replace(/<<<<<<<[^]*>>>>>>> the server/, "  label: 'Kind or sort',"));
    expect((await sync()).exit).toBe(0);
    expect(live('object/leave_type').label).toBe('Kind or sort');
    expect(live('object/leave_request').fields.days.label).toBe('Days off');
  });

  it.each([
    ['the server deleted what the files changed', () => { doors.items.delete('app/leave_app'); doors.items.delete('translation/zh-Hans'); edit('apps/leave_app.app.ts', "label: 'Leave'", "label: 'Time off'"); }, 'deleted on the server and edited here', 'Time off'],
    ['the files deleted what the server changed', () => {
      change('app/leave_app', (body) => { body.label = 'Holidays'; });
      put(folderWith({ 'apps/index.ts': 'export {};\n', 'translations/index.ts': 'export {};\n' }));
      for (const file of ['apps/leave_app.app.ts', 'translations/zh-Hans.translation.ts']) rmSync(at(file));
    }, 'deleted here and changed on the server', 'Holidays'],
  ])('when %s, and goes on with the changed one when it runs again', async (_, meanwhile, said, label) => {
    await begin();
    meanwhile();
    expect(await sync()).toMatchObject({ exit: 1, said: expect.stringContaining(said) });
    expect(doors.writes).toEqual([]);
    expect((await sync()).exit).toBe(0);
    expect(read('apps/leave_app.app.ts')).toContain(`label: '${label}'`);
    expect(live('app/leave_app').label).toBe(label);
  });

  it('when one package of two cannot be synced, and names it', async () => {
    await begin();
    edit(REQUEST, "label: 'Days'", "label: 'Days off'");
    put([['index.ts', baseIndex()], ['objects/index.ts', "export { Person } from './people_person.object.js';\n"], ['objects/people_person.object.ts', PERSON.replace("label: 'Person'", 'label: LABEL')]], BASE);
    expect(await sync()).toMatchObject({ exit: 1, said: expect.stringContaining(`packages/${BASE}/objects/people_person.object.ts:5`) });
    expect([doors.writes, base.writes]).toEqual([[], []]);
  });
});

it('a loss of data goes with a yes on a terminal only, and a no sends nothing and is no failure', async () => {
  await begin();
  doors.records.set('leave_request', { live: 1, deleted: 0 });
  put(folderWith({ [REQUEST]: (text) => text.replace(/^ {4}days: .*\n/m, '') }));
  const allow = ['--allow-data-loss', 'object/leave_request', '--yes'];
  expect(await sync(...allow)).toMatchObject({ exit: 1, said: expect.stringContaining('needs a yes on a terminal') });
  person.asked = [];
  expect(await sync(...allow)).toMatchObject({ exit: 0, said: expect.stringContaining('Stopped. Nothing was sent.') });
  expect(person.asked).toHaveLength(1);
  expect(doors.writes).toEqual([]);
});

const PERSON = `import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Person = ObjectSchema.create({
  name: 'people_person',
  label: 'Person',
  sharingModel: 'private',
  fields: { name: Field.text({ label: 'Name' }) },
});
`;
const baseIndex = (): string => folderWith().get('index.ts')!
  .replace(/import \* as (views|apps|translations).*\n/g, '').replace(/ {2}(views|apps|translations): .*\n/g, '')
  .replace("id: 'com.acme.leave'", `id: '${BASE}'`).replace("namespace: 'leave'", "namespace: 'people'").replace("name: 'Leave'", "name: 'People'");

it('sends a package after the one it depends on, whatever their names', async () => {
  put(folderWith({ 'index.ts': swap('    syncable: true,', `    dependencies: { '${BASE}': '^1.0.0' },\n    syncable: true,`) }));
  put([['index.ts', baseIndex()], ['objects/index.ts', "export { Person } from './people_person.object.js';\n"], ['objects/people_person.object.ts', PERSON]], BASE);
  const order: string[] = [];
  doors.before = (method) => void (method === 'POST' && order.push(ID));
  base.before = (method) => void (method === 'POST' && order.push(BASE));
  const { exit, said } = await sync();
  expect(said).toContain(`✓ packages/${BASE} and ${LOCAL} hold the same\n`);
  expect(exit).toBe(0);
  expect(order).toEqual([BASE, BASE, ID, ID]);
  expect(base.items.has('object/people_person')).toBe(true);
});

describe('starts over', () => {
  it('when somebody saves in Studio what it is about to replace: both changes are on both sides', async () => {
    await begin();
    edit(REQUEST, "label: 'Days'", "label: 'Days off'");
    let once = true;
    doors.before = (_method, path) => {
      if (!path.endsWith('/publish-drafts') || !once) return;
      once = false;
      change('object/leave_request', (body) => { body.label = 'Time off'; });
    };
    expect(await sync()).toMatchObject({ exit: 0, said: expect.stringContaining('Something changed while this ran, so it starts over.') });
    expect(live('object/leave_request')).toMatchObject({ label: 'Time off', fields: { days: { label: 'Days off' } } });
    expect(read(REQUEST)).toContain("label: 'Time off'");
    expect(doors.drafts.size).toBe(0);
  });

  it('when a file is saved while it sends', async () => {
    await begin();
    edit(REQUEST, "label: 'Days'", "label: 'Days off'");
    doors.before = (_method, path) => void (path.endsWith('/publish-drafts') && !read(TYPE).includes('Sort') && edit(TYPE, "label: 'Leave type'", "label: 'Sort'"));
    expect((await sync()).exit).toBe(0);
    expect(live('object/leave_type').label).toBe('Sort');
  });

  it('three times at most', async () => {
    await begin();
    edit(REQUEST, "label: 'Days'", "label: 'Days off'");
    let saves = 0;
    doors.before = (_method, path) => void (path.endsWith('/publish-drafts') && change('object/leave_request', (body) => { body.label = `Time off ${++saves}`; }));
    expect(await sync()).toMatchObject({ exit: 1, said: expect.stringContaining('The files or the server keep changing while this runs.') });
    expect(saves).toBe(3);
  });
});

it('one sync at a time: a lock that is still held stops it, and it leaves none behind', async () => {
  await begin();
  const lock = join(project, '.objectstack', 'sync', '.lock');
  expect(existsSync(lock)).toBe(false);
  doors.before = () => void expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
  expect((await sync()).exit).toBe(0);
  expect(existsSync(lock)).toBe(false);
});

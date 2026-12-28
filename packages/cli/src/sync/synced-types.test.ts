// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] The round trip that lets a type in, held for every row of
 * `SYNCED_TYPES`: pushed twice, the same body; pushed and pulled, the same
 * file; a change made in the interface arrives alone. A new row needs a case.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Doors } from './doors-46467.fixture.js';
import { checkPackageSource, readPackageSource, type FolderFiles } from './package-source.js';
import { computePull, type PullResult } from './pull.js';
import { adoptDrafts, planPush, sendPush } from './push.js';
import { SyncServer } from './server.js';
import type { SyncState } from './state.js';
import { FILES, ID, folderWith, reader } from './sync-46467.fixture.js';
import { SYNCED_TYPES, SYNCED_TYPES_IN_WORDS, type SyncedType } from './synced-types.js';

interface Case {
  file: string;
  /** The stored item an interface saves, and what it changes. */
  item: string;
  change: (body: any) => void;
  /** The line that goes, and the one that comes in its place. */
  line: [string, string];
  /** The files that name it, which go when it goes. */
  needs?: string[];
}

const CASES: Record<SyncedType, Case> = {
  object: {
    file: 'objects/leave_request.object.ts', item: 'object/leave_request',
    change: (b) => { b.fields.days.label = 'Length'; },
    line: ["days: Field.number({ label: 'Days', scale: 1 }),", "days: Field.number({ label: 'Length', scale: 1 }),"],
    needs: ['views/leave_request.view.ts', 'apps/leave_app.app.ts'],
  },
  view: {
    file: 'views/leave_request.view.ts', item: 'view/leave_request.all',
    change: (b) => { b.config.columns[0].width = 300; },
    line: ["{ field: 'name', width: 240 },", "{ field: 'name', width: 300 },"],
  },
  app: {
    file: 'apps/leave_app.app.ts', item: 'app/leave_app',
    change: (b) => { b.label = 'Time off'; },
    line: ["label: 'Leave',", "label: 'Time off',"],
  },
  translation: {
    file: 'translations/zh-Hans.translation.ts', item: 'translation/leave_zh_hans',
    change: (b) => { b.apps.leave_app.label = '休假'; },
    line: ["apps: { leave_app: { label: '请假' } }, // 菜单里的名字", "apps: { leave_app: { label: '休假' } }, // 菜单里的名字"],
  },
};

const scratch = mkdtempSync(join(tmpdir(), 'os-types-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let doors: Doors;
let server: SyncServer;
let state: SyncState | null;
beforeEach(() => {
  doors = new Doors();
  server = new SyncServer('http://localhost:1', 'key', doors.fetch as typeof fetch);
  state = null;
});

async function push(folder: FolderFiles): Promise<readonly string[]> {
  const source = readPackageSource(reader, ID, folder);
  expect(await checkPackageSource(source)).toEqual([]);
  const held = await server.package(ID);
  const served = held && await server.read(ID, held.manifest);
  const plan = planPush({ id: ID, source, state, served, replace: false });
  const adopted = await adoptDrafts(ID, server, plan, served?.drafts ?? []);
  await sendPush(plan, { id: ID, server, reader, source, folder, state, served, adopted, allowDataLoss: new Set(), record: (next) => { state = next; } });
  return plan.lines;
}

async function pull(folder: FolderFiles | null): Promise<PullResult> {
  const held = await server.package(ID);
  const result = await computePull({ reader, id: ID, folder, state, served: await server.read(ID, held!.manifest), replace: false, scratch: join(scratch, 'work') });
  expect(result.unpulled).toEqual([]);
  state = result.state;
  return result;
}

/** The folder without a file and its line in the barrel. */
function removed(files: FolderFiles, file: string): FolderFiles {
  const [folder, name] = file.split('/') as [string, string];
  const rest = files.get(`${folder}/index.ts`)!.split('\n').filter((l) => !l.includes(`./${name.replace(/\.ts$/, '')}.js`)).join('\n');
  const out = new Map(files).set(`${folder}/index.ts`, rest || 'export {};\n');
  out.delete(file);
  return out;
}

const bodies = (): Record<string, unknown> => Object.fromEntries([...doors.items].map(([key, { body }]) => [key, structuredClone(body)]));

describe.each(SYNCED_TYPES.map(({ type, folder, ending }) => ({ type, folder, ending })))('$type', ({ type, folder, ending }) => {
  const { file, item, change, line, needs = [] } = CASES[type];

  it('is the same body when it is pushed twice, and the same file when it is pulled back', async () => {
    expect(file.startsWith(`${folder}/`) && file.endsWith(ending)).toBe(true);
    await push(folderWith());
    const first = bodies();
    expect(first).toHaveProperty([item]);
    expect(await push(folderWith())).toEqual([]);
    expect((await pull(folderWith())).files).toEqual(folderWith());
    // The server holds it as it came, so another folder may write it again.
    state = null;
    expect(await push(folderWith())).toEqual([]);
    expect(bodies()).toEqual(first);
  });

  it('brings a change of the interface alone, and has nothing to send after it', async () => {
    await push(folderWith());
    const body = structuredClone(doors.items.get(item)!.body);
    change(body);
    doors.save(item, body);
    const { files, changes } = await pull(folderWith());
    expect(changes).toHaveLength(1);
    expect(files).toEqual(folderWith({ [file]: FILES[file]!.replace(line[0], line[1]) }));
    expect(files).not.toEqual(folderWith());
    expect(await push(files)).toEqual([]);
  });

  it('is written into a file of its own when no folder holds it yet, which pushes back unchanged', async () => {
    await push(folderWith());
    const first = bodies();
    state = null;
    const { files } = await pull(null);
    expect([...files.keys()].filter((name) => name.startsWith(`${folder}/`))).toEqual(expect.arrayContaining([file, `${folder}/index.ts`]));
    expect(await push(files)).toEqual([]);
    state = null;
    expect(await push(files)).toEqual([]);
    expect(bodies()).toEqual(first);
  });

  it('goes from either side when the other side deleted it', async () => {
    const without = [file, ...needs].reduce(removed, folderWith());
    await push(without);
    const rest = bodies();
    [doors.manifest, state] = [null, null];
    doors.items.clear();

    await push(folderWith());
    const gone = [...doors.items.keys()].filter((key) => !(key in rest));
    expect(gone).toContain(item);
    expect(await push(without)).toEqual(expect.arrayContaining(gone.map((key) => expect.stringContaining(`delete ${key.replace('/', " '")}'`))));
    expect(bodies()).toEqual(rest);

    await push(folderWith());
    for (const key of gone) doors.items.delete(key);
    expect((await pull(folderWith())).files).toEqual(without);
  });
});

it('names every type in one sentence', () => {
  expect(SYNCED_TYPES_IN_WORDS).toBe('objects with their fields, list views, apps and translations');
});

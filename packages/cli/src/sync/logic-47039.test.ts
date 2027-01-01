// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2, D6] A hook and an action whose script is a function in the
 * package's `logic/`: pushed as the text that is made of it, pulled back
 * without it, and never overwritten in silence on either side.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '@objectstack/spec/system';
import { bundledScriptOrigin } from '@objectstack/spec/data';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { generateTypesFromConfig } from '../commands/generate.js';
import { locateBodies, bodyChecksum } from '../utils/body-maps.js';
import { Doors } from './doors-46467.fixture.js';
import { makeScripts, pushedMapsFolder, writePushedMaps } from './logic.js';
import { checkPackageSource, readPackageSource, storedSource, type FolderFiles } from './package-source.js';
import { NoCommonSync, computePull, type PullResult } from './pull.js';
import { PushStop, adoptDrafts, planPush, sendPush } from './push.js';
import { SyncServer } from './server.js';
import { objectsOfSyncablePackages } from './session.js';
import type { SyncState } from './state.js';
import { ID, folderWith, reader, swap } from './sync-46467.fixture.js';

const HOOK = 'hooks/check_days.hook.ts';
const ACTION = 'actions/approve_leave.action.ts';
const RULES = 'logic/rules.ts';
const FOLDER = folderWith({
  'index.ts': (text) => text
    .replace('import * as views', "import * as hooks from './hooks/index.js';\nimport * as actions from './actions/index.js';\nimport * as views")
    .replace('  views:', '  hooks: exportsOf(hooks),\n  actions: exportsOf(actions),\n  views:'),
  'hooks/index.ts': "export { CheckDaysHook } from './check_days.hook.js';\n",
  [HOOK]: `import * as Data from '@objectstack/spec/data';
import { checkDays } from '../logic/rules.js';

export const CheckDaysHook: Data.Hook = {
  name: 'check_days',
  object: 'leave_request',
  events: ['beforeInsert'],
  priority: 100, // before the others
  timeoutMs: 2000,
  handler: checkDays,
  capabilities: [],
};
`,
  'actions/index.ts': "export { ApproveLeaveAction } from './approve_leave.action.js';\n",
  [ACTION]: `import * as UI from '@objectstack/spec/ui';
import { approve as approveLeave } from '../logic/rules.js';

export const ApproveLeaveAction: UI.Action = {
  name: 'approve_leave',
  label: 'Approve',
  objectName: 'leave_request',
  locations: ['record_page'],
  type: 'script',
  timeoutMs: 5000,
  handler: approveLeave,
  capabilities: ['api.write'],
};
`,
  [RULES]: `import type { HookContext } from '@objectstack/spec/data';
import type { ActionContext } from '@objectstack/spec/ui';
import { LEAST } from './shared/limits.js';

export function checkDays(ctx: HookContext): void {
  if (Number(ctx.input.days) < LEAST) throw new Error('Too short');
}

export async function approve(_input: unknown, ctx: ActionContext<string, any>): Promise<void> {
  await ctx.api.object('leave_request').update({ id: ctx.recordId, status: 'approved' });
}
`,
  'logic/shared/limits.ts': 'export const LEAST = 0.5;\n',
});

const root = mkdtempSync(join(tmpdir(), 'os-logic-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const packageDir = join(root, 'packages', ID);

let doors: Doors;
let server: SyncServer;
let state: SyncState | null;
beforeEach(() => {
  doors = new Doors();
  server = new SyncServer('http://localhost:1', 'key', doors.fetch as typeof fetch);
  state = null;
});

/** The folder on disk, as the bundler reads it, and its documents in both forms. */
async function read(files: FolderFiles) {
  rmSync(packageDir, { recursive: true, force: true });
  for (const [rel, text] of files) {
    mkdirSync(dirname(join(packageDir, rel)), { recursive: true });
    writeFileSync(join(packageDir, rel), text);
  }
  const source = readPackageSource(reader, ID, files);
  const made = await makeScripts(packageDir, source.docs);
  const stored = storedSource(source, made);
  return { made, stored, findings: await checkPackageSource(stored) };
}

const findingsOf = async (files: FolderFiles): Promise<string[]> => (await read(files)).findings.map(({ file, line, message }) => `${file}:${line} ${message}`);

async function push(files: FolderFiles): Promise<readonly string[]> {
  const { stored: source, findings } = await read(files);
  expect(findings).toEqual([]);
  const held = await server.package(ID);
  const served = held && await server.read(ID, held.manifest);
  const plan = planPush({ id: ID, source, state, served, replace: false });
  const { adopted } = await adoptDrafts(ID, server, plan, served?.drafts ?? []);
  await sendPush(plan, { id: ID, server, reader, source, folder: files, state, served, adopted, stale: [], allowDataLoss: new Set(), record: (next) => { state = next; }, note: () => undefined });
  return plan.lines;
}

async function pull(files: FolderFiles | null, replace = false): Promise<PullResult> {
  const made = files && (await read(files)).made.scripts;
  const held = await server.package(ID);
  const result = await computePull({ reader, id: ID, folder: files, state, served: await server.read(ID, held!.manifest), replace, ...(made ? { made } : {}), scratch: join(root, 'work') });
  state = result.state;
  return result;
}

const saved = (key: string): any => structuredClone(doors.items.get(key)!.body);
const edit = (key: string, change: (body: any) => void): void => {
  const body = saved(key);
  change(body);
  doors.save(key, body);
};
const changed = (file: string, from: string, to: string, files = FOLDER): FolderFiles => new Map(files).set(file, swap(from, to)(files.get(file)!));

describe('a function in `logic/`', () => {
  it('is stored as the script made of it, and is the same when it is pushed twice or pulled', async () => {
    expect(await push(FOLDER)).toEqual(expect.arrayContaining([
      "add hook 'check_days' (its script is new, may use no capability)",
      "add action 'approve_leave' (its script is new, may use api.write, runs as the system)",
    ]));
    const { body: hook, ...rest } = saved('hook/check_days');
    expect(rest).toEqual({ name: 'check_days', object: 'leave_request', events: ['beforeInsert'], priority: 100, timeoutMs: 2000 });
    expect(hook).toMatchObject({ language: 'js', capabilities: [], timeoutMs: 2000 });
    expect(bundledScriptOrigin(hook.source)).toEqual({ file: RULES, name: 'checkDays' });
    expect(hook.source).toContain('LEAST = 0.5');
    expect(saved('action/approve_leave')).toMatchObject({ type: 'script', body: { capabilities: ['api.write'], timeoutMs: 5000 } });
    expect(saved('action/approve_leave')).not.toHaveProperty('timeoutMs');

    expect(await push(FOLDER)).toEqual([]);
    const pulled = await pull(FOLDER);
    expect(pulled).toMatchObject({ changes: [], edited: [], unpushed: [], conflicts: [], unpulled: [] });
    expect(pulled.files).toEqual(FOLDER);
    state = null;
    expect(await push(FOLDER)).toEqual([]);
  });

  it('runs', async () => {
    await push(FOLDER);
    const run = (days: number): Promise<unknown> => new Function('ctx', `return (async () => {${saved('hook/check_days').body.source}})()`)({ input: { days } });
    await expect(run(1)).resolves.toBeUndefined();
    await expect(run(0.4)).rejects.toThrow('Too short');
  });

  it('is sent again when a file it imports changes, and a pull before that says so', async () => {
    await push(FOLDER);
    const next = changed('logic/shared/limits.ts', '0.5', '1');
    expect((await pull(next)).unpushed).toEqual([{ what: "hook 'check_days'", differences: ['its script, which `checkDays` in `logic/rules.ts` makes: changed'] }]);
    expect(await push(next)).toEqual(["change hook 'check_days' (its script changes, may use no capability)"]);
  });

  it('keeps its file through a change of the settings on the server', async () => {
    await push(FOLDER);
    edit('hook/check_days', (b) => { b.priority = 50; b.label = 'Check'; });
    edit('action/approve_leave', (b) => { b.label = 'Approve it'; b.body.timeoutMs = 9000; b.body.capabilities.push('log'); });
    const { files, edited, changes } = await pull(FOLDER);
    expect(edited).toEqual([]);
    expect(changes).toEqual(["changed: hook 'check_days'", "changed: action 'approve_leave'"]);
    expect(files.get(HOOK)).toBe(FOLDER.get(HOOK)!.replace('priority: 100,', 'priority: 50,').replace('  capabilities: [],\n', "  capabilities: [],\n  label: 'Check',\n"));
    expect(files.get(ACTION)).toBe(FOLDER.get(ACTION)!.replace("'Approve'", "'Approve it'").replace('5000', '9000').replace("['api.write']", "['api.write', 'log']"));
    expect(await push(files)).toEqual([]);
  });

  it('names a script that was edited on the server, keeps its text, and is put back by the next push', async () => {
    await push(FOLDER);
    edit('hook/check_days', (b) => { b.body.source += '\n// by hand'; b.priority = 5; });
    await expect(push(FOLDER)).rejects.toThrow(PushStop);
    const first = await pull(FOLDER);
    expect(first.edited).toEqual([{ key: 'hook/check_days', what: "hook 'check_days'", type: 'hook', name: 'check_days', from: '`checkDays` in `logic/rules.ts`', source: expect.stringMatching(/\n\/\/ by hand$/) }]);
    expect(first.files.get(HOOK)).toContain('priority: 5,');
    for (const file of [RULES, 'logic/shared/limits.ts']) expect(first.files.get(file)).toBe(FOLDER.get(file));
    expect(first.unpushed).toEqual([]);
    const second = await pull(first.files);
    expect(second.edited).toEqual([]);
    expect(second.unpushed).toHaveLength(1);
    expect(await push(first.files)).toEqual(["change hook 'check_days' (its script changes, may use no capability)"]);
    expect(saved('hook/check_days').body.source).not.toContain('by hand');
  });

  it('is not called edited when another machine pushed the same `logic/`', async () => {
    await push(FOLDER);
    const before = state;
    const next = changed('logic/shared/limits.ts', '0.5', '1');
    await push(next);
    state = before;
    expect(await pull(next)).toMatchObject({ edited: [], unpushed: [], unpulled: [] });
  });

  it('counts as a difference where no sync is recorded', async () => {
    await push(FOLDER);
    edit('hook/check_days', (b) => { b.body.source += '\n// by hand'; });
    state = null;
    const stop = await pull(FOLDER).catch((error: unknown) => error);
    expect(stop).toBeInstanceOf(NoCommonSync);
    expect((stop as NoCommonSync).differences).toEqual(["the script of hook 'check_days': not the same on both sides"]);
    expect((await pull(FOLDER, true)).edited).toHaveLength(1);
  });

  it('is text in a folder written from the server, with the line that says where it was written', async () => {
    await push(FOLDER);
    state = null;
    const { files, unpulled } = await pull(null);
    expect(unpulled).toEqual([]);
    expect(files.get(HOOK)).toContain('source: `// Made by \\`os push\\` from checkDays in logic/rules.ts.');
    expect(await push(files)).toEqual([]);
  });

  it('is found from a line of a server log', async () => {
    const { made } = await read(FOLDER);
    writePushedMaps(root, ID, made);
    const { source } = made.scripts.get('hook/check_days')!;
    const lines = source.split('\n');
    const line = lines.findIndex((text) => text.includes('Too short'));
    const log = `[BodyRunner] at hook 'check_days' line ${line + 1}, column ${lines[line]!.indexOf('throw') + 1} checksum=${bodyChecksum(source).slice(0, 12)}`;
    expect(locateBodies(log, join(root, 'dist'), pushedMapsFolder(root))[0]?.places).toEqual([expect.stringMatching(new RegExp(`^packages/${ID}/logic/rules\\.ts:6:`))]);
  });

  it('has the names of the package objects in the types that `os generate types` writes', async () => {
    await read(FOLDER);
    mkdirSync(join(root, 'packages', 'com.acme.code'), { recursive: true });
    writeFileSync(join(root, 'packages', 'com.acme.code', 'index.ts'), 'export default {};\n');
    const synced = await objectsOfSyncablePackages(root);
    const types = generateTypesFromConfig({ objects: [{ name: 'host_note', label: 'Note', fields: {} }] }, synced);
    for (const name of ['host_note', 'leave_request', 'leave_type']) expect(types).toContain(`    ${name}: { read: `);
    expect(await objectsOfSyncablePackages(join(root, 'nowhere'))).toEqual([]);
  });
});

describe('what a `handler` may not be, at its line', () => {
  it.each([
    ['a function in the file itself', HOOK, 'handler: checkDays', 'handler: () => undefined', "10 `handler` names a function that a file in the package's `logic/` exports"],
    ['a text', HOOK, 'handler: checkDays', "handler: 'checkDays'", "10 `handler` names a function that a file in the package's `logic/` exports"],
    ['a function of another folder', HOOK, '../logic/rules.js', '../../../src/logic/rules.js', '2 A definition file imports from `@objectstack/spec`, and the function of its `handler` from `logic/`'],
    ['one with no `capabilities`', HOOK, '  capabilities: [],\n', '', '10 Add `capabilities` beside `handler`'],
    ['one beside a `body`', HOOK, '  capabilities: [],\n', "  capabilities: [],\n  body: { language: 'js', source: 'return;', capabilities: [] },\n", '10 It holds a `body` and a `handler`'],
    ['one of a missing file', HOOK, '../logic/rules.js', '../logic/rule.js', '10 It names `checkDays` in `logic/rule.ts`, and there is no such file.'],
    ['a name that is no plain name', HOOK, 'import { checkDays }', "import { 'x\\nsteal();//' as checkDays }", '2 Export the function under a plain name'],
    ['a file whose path is more than a path', HOOK, '../logic/rules.js', '../logic/x\\nsteal();.js', '2 A definition file imports from `@objectstack/spec`, and the function of its `handler` from `logic/`'],
    ['a name the file does not export', HOOK, 'import { checkDays }', 'import { check as checkDays }', '10 hook "check_days" (logic/rules.ts, check): '],
    ['one whose capability is not declared', ACTION, "['api.write']", '[]', '11 action "approve_leave" (logic/rules.ts, approve): logic/rules.ts:10: calls `ctx.api.object(…).update`, which needs `api.write`.'],
    ['one that imports a package', RULES, "import { LEAST } from './shared/limits.js';", "import { LEAST } from 'left-pad';", '10 hook "check_days" (logic/rules.ts, checkDays): logic/rules.ts:3 imports the package `left-pad`.'],
    ['one that imports a file outside `logic/`', RULES, './shared/limits.js', '../objects/index.js', '10 hook "check_days" (logic/rules.ts, checkDays): logic/rules.ts:3 imports objects/index.ts, which is outside `logic/`.'],
  ])('%s', async (_what, file, from, to, message) => {
    const found = await findingsOf(changed(file, from, to));
    expect(found.join('\n')).toContain(`${file === ACTION ? ACTION : HOOK}:${message}`);
  });

  it('an action inside an object file', async () => {
    const found = await findingsOf(changed('objects/leave_type.object.ts', '  fields: {', "  actions: [{ name: 'recount', label: 'Recount', type: 'script', handler: recount, capabilities: [] }],\n  fields: {"));
    expect(found).toEqual(['objects/leave_type.object.ts:7 An action that names a function has a file of its own, `actions/NAME.action.ts`, with `objectName` for the object it belongs to.']);
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 100 — five real boots (two `os dev`, then two `os start` and one `os dev` on the files) and two real builds, with a real compile child behind each publish; the two projects run side by side, and so do the last three boots

/**
 * `os dev --studio-files`, on the shipped command, over the doors Studio uses.
 *
 * One project with the switch on: a package created in it gets its
 * `packages/ID/index.ts`; a publish writes one file per item and is served by
 * the same process, records kept; an edit to a file is served too; no published
 * definition is in `sys_metadata`. Then `os build` and `os start` serve the app
 * on the project's own development database, records included, and, from a copy
 * of the files alone, on an empty one; that copy under `os dev --studio-files`
 * can go on publishing it.
 *
 * And one project without the switch: the same calls leave the project's files
 * alone and store the definitions, as they always have.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  childEnv, E2E_AUTH_SECRET, E2E_SECRET_KEY, KERNEL_ASSIGNED_PORT, readKernelAssignedPort, requireBuiltCli, RUN_JS_RESOLVES_FROM_DIST,
} from './helpers/serve-process.js';
import { linkSpec } from './helpers/define-stack-fixture.js';

const CLI = resolve(fileURLToPath(import.meta.url), '../../bin/run.js');
const READY = /Press Ctrl\+C to stop/;
const PACKAGE = 'com.acme.leave';
const OBJECT = 'leave_request';

interface Live { child: ChildProcess; base: string; output: () => string; token: string }

const dirs: string[] = [];
const children: ChildProcess[] = [];

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'studio-files-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'desk', private: true, type: 'module' }));
  linkSpec(dir);
  writeFileSync(join(dir, 'objectstack.config.ts'), `import { defineStack } from '@objectstack/spec';
export default defineStack({
  manifest: { id: 'com.acme.desk', namespace: 'desk', version: '0.1.0', type: 'app', name: 'Desk', engines: { protocol: '^19' } },
});
`);
  return dir;
}

const ENV = {
  NO_COLOR: '1', OS_CLOUD_URL: 'off', OS_DISABLE_CONSOLE: '1', OS_SECRET_KEY: E2E_SECRET_KEY, OS_AUTH_SECRET: E2E_AUTH_SECRET,
  OS_LOG_LEVEL: 'warn', OS_DATABASE_URL: undefined, OS_ARTIFACT_URL: undefined, OS_ARTIFACT_PATH: undefined, OS_MODE: undefined,
  OS_PORT: undefined, PORT: undefined,
};

async function boot(cwd: string, args: string[], env: Record<string, string> = {}): Promise<Live> {
  const child = spawn(process.execPath, [CLI, ...args, '-p', KERNEL_ASSIGNED_PORT], {
    cwd, env: childEnv({ ...ENV, ...env, NODE_ENV: undefined }), stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  children.push(child);
  let out = '';
  const port = await new Promise<number>((done, fail) => {
    const onData = (chunk: unknown): void => {
      out += String(chunk);
      if (!READY.test(out)) return;
      const read = readKernelAssignedPort(out, args.join(' '));
      if (read instanceof Error) fail(read);
      else done(read);
    };
    child.stdout!.on('data', onData);
    child.stderr!.on('data', onData);
    child.on('exit', (code) => fail(new Error(`os ${args.join(' ')} exited ${String(code)}\n${out.slice(-4000)}`)));
  });
  return { child, base: `http://localhost:${port}`, output: () => out, token: '' };
}

async function stop({ child }: Live): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((done) => child.once('exit', done));
  process.kill(-child.pid!, 'SIGTERM');
  await gone;
}

async function call(live: Live, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(`${live.base}/api/v1${path}`, {
    method,
    headers: { origin: live.base, 'content-type': 'application/json', ...(live.token ? { authorization: `Bearer ${live.token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: any = text;
  try { parsed = JSON.parse(text); } catch { /* the text is the answer */ }
  return { status: response.status, body: parsed };
}

/** One command to its end: `0`, or everything it printed. */
function run(cwd: string, args: string[], input?: string): 0 | string {
  const done = spawnSync(process.execPath, [CLI, ...args], { cwd, env: childEnv({ ...ENV, NODE_ENV: undefined }), encoding: 'utf8', input });
  return done.status === 0 ? 0 : `${done.stdout}\n${done.stderr}`;
}

async function signIn(live: Live, password = 'admin123'): Promise<void> {
  const answer = await call(live, 'POST', '/auth/sign-in/email', { email: 'admin@objectos.ai', password });
  if (typeof answer.body?.token !== 'string') throw new Error(`sign-in answered ${answer.status}: ${JSON.stringify(answer.body)}`);
  live.token = answer.body.token;
}

const at = (type: string, name: string, query = ''): string => `/meta/${type}/${name}?package=${PACKAGE}${query}`;
const publish = (live: Live) => call(live, 'POST', `/packages/${PACKAGE}/publish-drafts`, {});
const served = async (live: Live, type: string, name: string): Promise<any> => (await call(live, 'GET', at(type, name))).body?.item;

/** The calls Studio makes to create a package and publish an object, a list view and an app in it. */
async function createAndPublish(live: Live): Promise<{ status: number; body: any }> {
  const created = await call(live, 'POST', '/packages', { manifest: { id: PACKAGE, name: 'Leave', version: '0.1.0', type: 'app', namespace: 'leave' } });
  if (created.status !== 201) throw new Error(`create answered ${created.status}: ${JSON.stringify(created.body)}`);
  for (const [type, body] of [
    ['object', { name: OBJECT, label: 'Leave Request', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' }, days: { type: 'number', label: 'Days' } } }],
    ['view', { name: `${OBJECT}.all`, object: OBJECT, viewKind: 'list', label: 'All', config: { type: 'grid', data: { provider: 'object', object: OBJECT }, columns: ['name', 'days'] } }],
    ['app', { name: 'leave_app', label: 'Leave', navigation: [{ id: 'nav_leave', type: 'object', label: 'Requests', objectName: OBJECT }] }],
  ] as const) {
    const saved = await call(live, 'PUT', at(type, body.name, '&mode=draft'), body);
    if (saved.status !== 200) throw new Error(`draft of ${type} answered ${saved.status}: ${JSON.stringify(saved.body)}`);
  }
  return publish(live);
}

/** The package's files under `packages/`, each with its text and when it was written. */
function files(root: string): Record<string, string> {
  const base = join(root, 'packages');
  if (!existsSync(base)) return {};
  return Object.fromEntries((readdirSync(base, { recursive: true }) as string[])
    .filter((file) => statSync(join(base, file)).isFile()).sort()
    .map((file) => [file, `${statSync(join(base, file)).mtimeMs}\n${readFileSync(join(base, file), 'utf8')}`]));
}
const changed = (before: Record<string, string>, after: Record<string, string>): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((file) => before[file] !== after[file]).sort();

/** The definitions of the package the project's database stores, by state. */
function stored(root: string): Array<{ type: string; name: string; state: string }> {
  const Database = createRequire(import.meta.url)('better-sqlite3');
  const db = new Database(join(root, '.objectstack', 'data', 'objectstack.db'), { readonly: true });
  try {
    return db.prepare('select type, name, state from sys_metadata where package_id = ? order by type').all(PACKAGE);
  } finally {
    db.close();
  }
}

async function until<T>(read: () => Promise<T>, holds: (value: T) => boolean): Promise<T> {
  for (;;) {
    const value = await read();
    if (holds(value)) return value;
    await new Promise((done) => setTimeout(done, 150));
  }
}

const OBJECT_FILE = `${PACKAGE}/objects/${OBJECT}.object.ts`;
const facts: Record<string, any> = {};

async function withSwitch(): Promise<void> {
  const root = project();
  const live = await boot(root, ['dev', '--studio-files']);
  await signIn(live);
  facts.published = (await createAndPublish(live)).body?.data;
  facts.files = files(root);
  facts.rows = stored(root);
  facts.record = (await call(live, 'POST', `/data/${OBJECT}`, { name: 'Ana', days: 2 })).status;

  // The change of one item, and then a publish that changes nothing.
  const object = await served(live, 'object', OBJECT);
  await call(live, 'PUT', at('object', OBJECT, '&mode=draft'), { ...object, fields: { ...object.fields, reason: { type: 'text', label: 'Reason' } } });
  await publish(live);
  facts.filesAfterField = files(root);
  facts.withReason = (await call(live, 'POST', `/data/${OBJECT}`, { name: 'Ben', days: 1, reason: 'Move' })).body?.record?.reason;
  await call(live, 'PUT', at('object', OBJECT, '&mode=draft'), await served(live, 'object', OBJECT));
  facts.unchanged = (await publish(live)).body?.data;
  facts.filesAfterNothing = files(root);

  // A field with data taken out: asked about first, as in a stored package.
  const { reason: _reason, ...kept } = (await served(live, 'object', OBJECT)).fields;
  const without = { ...await served(live, 'object', OBJECT), fields: kept };
  const asked = await call(live, 'PUT', at('object', OBJECT, '&mode=draft'), without);
  facts.dropAsked = { status: asked.status, error: JSON.stringify(asked.body), files: files(root), rows: stored(root) };
  facts.dropConfirmed = (await call(live, 'PUT', at('object', OBJECT, '&mode=draft&force=true'), without)).status;
  facts.dropPublished = (await publish(live)).body?.data?.outcome;
  facts.filesAfterDrop = files(root);

  // A type with no file, and a file edited while a draft of it is open.
  await call(live, 'PUT', at('page', 'leave_page', '&mode=draft'), { name: 'leave_page', label: 'Page', type: 'app', regions: [] });
  facts.page = (await publish(live)).body?.data;
  await call(live, 'DELETE', at('page', 'leave_page', '&state=draft'));
  await call(live, 'PUT', at('object', OBJECT, '&mode=draft'), { ...await served(live, 'object', OBJECT), label: 'Lost' });
  const file = join(root, 'packages', OBJECT_FILE);
  writeFileSync(file, readFileSync(file, 'utf8').replace("label: 'Days'", "label: 'Working days'"));
  facts.byHand = (await until(() => served(live, 'object', OBJECT), (o) => o?.fields?.days?.label === 'Working days')).fields.days.label;
  facts.conflict = (await publish(live)).body?.data;
  facts.afterConflict = readFileSync(file, 'utf8');
  await call(live, 'DELETE', at('object', OBJECT, '&state=draft'));

  facts.deleted = (await call(live, 'DELETE', at('view', `${OBJECT}.all`))).status;
  facts.filesAfterDelete = Object.keys(files(root));
  facts.viewAfterDelete = (await call(live, 'GET', at('view', `${OBJECT}.all`))).status;
  facts.records = (await call(live, 'GET', `/data/${OBJECT}`)).body?.total;
  facts.named = live.output().split('took the change in packages/')[1];
  facts.boots = live.output().match(/Server is ready/g)?.length;
  facts.rowsAtTheEnd = stored(root);
  await stop(live);

  // The project itself, built and started on its own development database. The
  // development sign-in is refused there until its password is set.
  const database = `file:${join(root, '.objectstack', 'data', 'objectstack.db')}`;
  facts.buildInPlace = run(root, ['build']);
  facts.password = run(root, ['user', 'set-password', 'admin@objectos.ai', '--password-stdin', '--database-url', database], 'a-long-Password-1\n');
  // And the files alone: a copy of the project, on databases that never saw it.
  const copy = project();
  cpSync(join(root, 'packages'), join(copy, 'packages'), { recursive: true });
  const build = spawnSync(process.execPath, [CLI, 'build'], { cwd: copy, env: childEnv({ ...ENV, NODE_ENV: undefined }), encoding: 'utf8' });
  facts.build = { status: build.status, output: build.stdout + build.stderr };
  const json = spawnSync(process.execPath, [CLI, 'build', '--json'], { cwd: copy, env: childEnv({ ...ENV, NODE_ENV: undefined }), encoding: 'utf8' });
  facts.buildJson = { success: JSON.parse(json.stdout).success, stderr: json.stderr };
  const [own, started, cloned] = await Promise.all([
    boot(root, ['start'], { OS_DATABASE_URL: database }),
    boot(copy, ['start'], { OS_DATABASE_URL: `file:${join(copy, 'start.db')}` }),
    boot(copy, ['dev', '--studio-files', '--no-compile']),
  ]);
  const signedUp = await call(started, 'POST', '/auth/sign-up/email', { email: 'first@example.com', password: 'a-long-Password-1', name: 'First' });
  started.token = signedUp.body?.token ?? '';
  facts.started = { app: (await served(started, 'app', 'leave_app'))?.label, days: (await served(started, 'object', OBJECT))?.fields?.days?.label };
  await signIn(own, 'a-long-Password-1');
  facts.startedInPlace = {
    app: (await served(own, 'app', 'leave_app'))?.label, days: (await served(own, 'object', OBJECT))?.fields?.days?.label,
    names: (await call(own, 'GET', `/data/${OBJECT}`)).body?.records?.map((r: any) => r.name).sort(),
    created: (await call(own, 'POST', `/data/${OBJECT}`, { name: 'Cleo', days: 3 })).status,
  };
  await signIn(cloned);
  facts.cloned = (await served(cloned, 'app', 'leave_app'))?.label;
  await call(cloned, 'PUT', at('app', 'leave_app', '&mode=draft'), { ...await served(cloned, 'app', 'leave_app'), label: 'Time off' });
  facts.clonePublish = (await publish(cloned)).body?.data?.outcome;
  facts.cloneFile = readFileSync(join(copy, 'packages', PACKAGE, 'apps', 'leave_app.app.ts'), 'utf8');
  await Promise.all([stop(own), stop(started), stop(cloned)]);
}

async function withoutSwitch(): Promise<void> {
  const root = project();
  const live = await boot(root, ['dev']);
  await signIn(live);
  facts.off = { outcome: (await createAndPublish(live)).body?.data?.outcome, files: files(root), rows: stored(root), entries: readdirSync(root).sort() };
  await stop(live);
}

beforeAll(async () => {
  requireBuiltCli(RUN_JS_RESOLVES_FROM_DIST);
  await Promise.all([withSwitch(), withoutSwitch()]);
}, 240_000);

afterAll(() => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* gone already */ }
    }
  }
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('os dev --studio-files', () => {
  it('writes one file per published item, and stores no published definition', () => {
    expect(facts.published).toMatchObject({ outcome: 'published', publishedCount: 3 });
    expect(Object.keys(facts.files)).toEqual([
      `${PACKAGE}/apps/leave_app.app.ts`, `${PACKAGE}/index.ts`, OBJECT_FILE, `${PACKAGE}/views/${OBJECT}.all.view.ts`,
    ]);
    expect(facts.files[OBJECT_FILE]).toContain(`export const ${OBJECT} = ObjectSchema.create({`);
    expect(facts.rows).toEqual([]);
    expect(facts.rowsAtTheEnd).toEqual([]);
  });

  it('serves a publish and an edit of a file in the same process, records kept', () => {
    expect(facts.record).toBe(201);
    expect(changed(facts.files, facts.filesAfterField)).toEqual([OBJECT_FILE]);
    expect(facts.withReason).toBe('Move');
    expect(facts.byHand).toBe('Working days');
    expect(facts.named).toContain(`Loaded with no import in objectstack.config.ts: packages/${PACKAGE}.`);
    expect(facts.records).toBe(2);
    expect(facts.boots).toBe(1);
  });

  it('leaves every file as it was when nothing changed', () => {
    expect(facts.unchanged).toMatchObject({ outcome: 'published' });
    expect(facts.filesAfterNothing).toEqual(facts.filesAfterField);
  });

  it('asks before it drops a field that holds data, and writes nothing until it is confirmed', () => {
    expect(facts.dropAsked).toMatchObject({ status: 409, error: expect.stringMatching(/DESTRUCTIVE_CHANGE.*reason/), rows: [] });
    expect(facts.dropAsked.files).toEqual(facts.filesAfterNothing);
    expect([facts.dropConfirmed, facts.dropPublished]).toEqual([200, 'published']);
    expect(changed(facts.filesAfterNothing, facts.filesAfterDrop)).toEqual([OBJECT_FILE]);
    expect(facts.filesAfterField[OBJECT_FILE]).toContain('reason');
    expect(facts.filesAfterDrop[OBJECT_FILE]).not.toContain('reason');
  });

  it('deletes the file of a deleted item and stops serving it', () => {
    expect(facts.deleted).toBe(200);
    expect(facts.filesAfterDelete).toEqual([`${PACKAGE}/apps/leave_app.app.ts`, `${PACKAGE}/index.ts`, OBJECT_FILE]);
    expect(facts.viewAfterDelete).toBe(404);
  });

  it('refuses what it cannot write, naming the item or the file', () => {
    expect(facts.page).toMatchObject({ outcome: 'refused', failed: [{ type: 'page', name: 'leave_page', code: 'NOT_CREATABLE' }] });
    expect(facts.conflict).toMatchObject({ outcome: 'refused', failed: [{ code: 'METADATA_CONFLICT', error: expect.stringContaining(`packages/${OBJECT_FILE}`) }] });
    expect(facts.afterConflict).toContain("label: 'Working days'");
    expect(facts.afterConflict).not.toContain('Lost');
  });

  it('builds and starts on the project\'s own development database, with its records', () => {
    expect([facts.buildInPlace, facts.password]).toEqual([0, 0]);
    expect(facts.startedInPlace).toEqual({ app: 'Leave', days: 'Working days', names: ['Ana', 'Ben'], created: 201 });
  });

  it('gives files that build, start and can be published from, on an empty database', () => {
    expect(facts.build).toMatchObject({ status: 0, output: expect.stringContaining(`Loaded with no import in objectstack.config.ts: packages/${PACKAGE}.`) });
    expect(facts.buildJson).toMatchObject({ success: true, stderr: expect.stringContaining(`Loaded with no import in objectstack.config.ts: packages/${PACKAGE}.`) });
    expect(facts.started).toEqual({ app: 'Leave', days: 'Working days' });
    expect(facts.cloned).toBe('Leave');
    expect(facts.clonePublish).toBe('published');
    expect(facts.cloneFile).toContain("label: 'Time off'");
  });
});

describe('os dev without the switch', () => {
  it('stores what Studio publishes and writes nothing into the project', () => {
    expect(facts.off.outcome).toBe('published');
    expect(facts.off.files).toEqual({});
    expect(facts.off.entries).not.toContain('packages');
    expect(facts.off.rows).toEqual([
      { type: 'app', name: 'leave_app', state: 'active' },
      { type: 'object', name: OBJECT, state: 'active' },
      { type: 'view', name: `${OBJECT}.all`, state: 'active' },
    ]);
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45495] Switching a package off stops its object hooks, on a real boot: the
// hooks a module of the app ships on the app's object, and the hooks another
// package holds as saved metadata on it. Both packages hold a hook of ONE name.
//
// A `beforeInsert` hook writes its mark into the record's `trail`; an
// `afterInsert` hook writes one line to `acme_log`. So a record says which
// hooks ran on it, and how often.
//
// FROM (measured on main 20b70f44 over these doors): both packages' hooks went
// on after `PATCH /packages/ID/disable` had answered 200, and after a restart.
// TO: none of the switched-off package's hooks runs, live and after a restart;
// the other package's hook of the same name goes on; and enabling the package
// starts its hooks again with no restart.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CASE_LIMIT = 120_000;
const APP = 'com.dogfood.acme45495';
const MODULE = 'com.dogfood.module45495';
const SAVED = 'com.dogfood.saved45495';

const object = (name: string, fields: Record<string, unknown> = {}) => ({
  name, label: name, nameField: 'title', sharingModel: 'public_read_write',
  fields: { title: { type: 'text', label: 'Title' }, trail: { type: 'text', label: 'Trail' }, ...fields },
});
/** The two hooks `mark`'s package holds on `target`. The first has the same name in both packages. */
const before = (mark: string, priority: number, target = 'acme_ping', name = 'stamp_trail') => ({
  name, label: `${mark} stamps`, object: target, events: ['beforeInsert'], priority,
  body: { language: 'js', source: `ctx.input.trail = (ctx.input.trail || '') + '${mark};';` },
});
const after = (mark: string) => ({
  name: `${mark}_logs`, label: `${mark} logs`, object: 'acme_ping', events: ['afterInsert'],
  body: {
    language: 'js', capabilities: ['api.write'],
    source: `await ctx.api.object('acme_log').insert({ title: '${mark}', ping: ctx.result.id });`,
  },
});
const app = { id: APP, name: 'acme', namespace: 'acme', version: '1.0.0', type: 'app' };
const artifact = {
  manifest: app, objects: [], views: [], apps: [], flows: [], requires: [],
  packages: [
    { manifest: { ...app, objects: [object('acme_ping'), object('acme_log', { ping: { type: 'text', label: 'Ping' } })] } },
    {
      manifest: {
        id: MODULE, name: 'module', namespace: 'module', version: '1.0.0', type: 'module', dependencies: { [APP]: '*' },
        objects: [object('module_ping')],
        hooks: [before('module', 100), after('module'), before('module', 100, 'module_ping', 'stamp_own')],
      },
    },
  ],
};

describe('the object hooks of a switched-off package (#45495)', () => {
  let root: string;
  let savedHome: string | undefined;
  let stack: VerifyStack | undefined;
  let admin: string;

  /** Boot the app over the one database; called again, it is a restart. */
  async function boot(): Promise<void> {
    await stack?.stop();
    stack = await bootStack({ manifest: app } as never, {
      hostRoot: root, artifact: 'objectstack.json', databaseFile: join(root, 'verify.db'),
    } as never);
    admin = await stack.signIn();
  }
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dogfood-45495-'));
    // The disable door records its choice under OS_HOME, never this machine's.
    savedHome = process.env.OS_HOME;
    process.env.OS_HOME = join(root, 'home');
    writeFileSync(join(root, 'objectstack.json'), JSON.stringify(artifact));
    await boot();
  }, CASE_LIMIT);
  afterAll(async () => {
    await stack?.stop();
    if (savedHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }, CASE_LIMIT);

  const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await stack!.apiAs(admin, method, path, body as never);
    const answer = (await res.json().catch(() => ({}))) as any;
    expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
    return answer.data ?? answer;
  };
  /** The hooks that ran on one new `acme_ping`: the `beforeInsert` marks, then the `afterInsert` ones. */
  const ran = async (): Promise<string> => {
    const created = await ok('POST', '/data/acme_ping', { title: 'by hand' });
    const { id, trail } = created.record ?? created;
    const logs = await ok('GET', `/data/acme_log?limit=200&ping=${id}`);
    return `${trail ?? ''} ${(logs.records as { title: string; ping: string }[]).filter((log) => log.ping === id).map((log) => log.title).sort().join(',')}`;
  };
  /** The marks on a record the platform itself writes to the module's own object. */
  const ownTrail = async (): Promise<string | null> => {
    const ql = await stack!.kernel.getServiceAsync<any>('objectql');
    return (await ql.insert('module_ping', { title: 'in process' }, { context: { isSystem: true } })).trail ?? null;
  };
  const toggle = (id: string, act: 'enable' | 'disable') => ok('PATCH', `/packages/${id}/${act}`);
  const BOTH = 'saved;module; module,saved';

  it('none runs while the package is off, live and after a restart; the other package\'s hook of the name goes on; enabling starts them again', async () => {
    await ok('POST', '/packages', { id: SAVED, name: 'saved', namespace: 'saved', version: '1.0.0', type: 'app' });
    for (const hook of [before('saved', 50), after('saved')]) await ok('PUT', `/meta/hook/${hook.name}?package=${SAVED}`, hook);
    // The re-bind a hook's save raises is not awaited by its door.
    await expect.poll(ran, { timeout: 10_000 }).toBe(BOTH);
    expect(await ownTrail()).toBe('module;');
    const seen: Record<string, unknown> = {};
    const see = async (when: string) => { seen[when] = [await ran(), await ownTrail()]; };

    await toggle(MODULE, 'disable');
    await see('the module is off');
    await toggle(MODULE, 'enable');
    await see('the module is on again');
    await toggle(SAVED, 'disable');
    await see('the other package is off');
    await toggle(MODULE, 'disable');
    await see('both are off');

    await boot();
    await see('both are off, restarted');
    await toggle(SAVED, 'enable');
    await see('the other package is on again, restarted');
    await toggle(MODULE, 'enable');
    await see('both are on again, restarted');

    expect(seen).toEqual({
      'the module is off': ['saved; saved', null],
      'the module is on again': [BOTH, 'module;'],
      'the other package is off': ['module; module', 'module;'],
      'both are off': [' ', null],
      'both are off, restarted': [' ', null],
      'the other package is on again, restarted': ['saved; saved', null],
      'both are on again, restarted': [BOTH, 'module;'],
    });
  }, CASE_LIMIT);
});

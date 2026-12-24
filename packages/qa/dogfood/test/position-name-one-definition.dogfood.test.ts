// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A position's name has one definition per environment (ADR-0150 D7), over a
// booted showcase, its own HTTP doors and a restart, in both organization
// postures. A second package, or a package beside the environment, is refused
// `422 NAMESPACE_CONFLICT` naming the holder at the save, the draft save, the
// per-item publish, the package publish, the version rollback and the commit
// revert (into an app's paired `.custom` package too), and a package duplicate
// refuses the position it cannot rename. A database that stores two definitions
// has one of them in force, which the boot report names; it takes no edit of
// either, and is repaired by deleting one.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { afterBootSettled, resolveUserAuthzGrants, type Plugin, type PluginContext } from '@objectstack/core';
import type { VerifyStack } from '@objectstack/verify';
import { ensurePair } from './customization-pair.js';
import { bootShowcase } from './showcase-boot.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
const FIRST = 'app.poslead';
const SECOND = 'app.posdesk';
const SHOWCASE = 'com.example.showcase';
const FIRST_SET = 'poslead_reader';
const SECOND_SET = 'posdesk_reader';
const HOLDER_EMAIL = 'position.one.definition@example.com';

interface Engine {
  find(object: string, options?: unknown): Promise<Array<Record<string, unknown>>>;
  insert(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
  delete(object: string, options?: unknown): Promise<unknown>;
  registry: { registerItem(type: string, item: unknown, keyField: string, packageId: string): void };
}

/** Every console line written while `run` is in flight. */
async function captured<T>(run: () => Promise<T>): Promise<{ value: T; output: string }> {
  const chunks: string[] = [];
  const restore: Array<() => void> = [];
  for (const stream of [process.stdout, process.stderr] as any[]) {
    const write = stream.write;
    stream.write = (chunk: unknown, ...rest: unknown[]) => { chunks.push(String(chunk)); return write.call(stream, chunk, ...rest); };
    restore.push(() => { stream.write = write; });
  }
  for (const level of ['log', 'warn', 'error'] as const) {
    const write = console[level];
    console[level] = (...args: unknown[]) => { chunks.push(`${args.map(String).join(' ')}\n`); write(...args); };
    restore.push(() => { console[level] = write; });
  }
  try {
    return { value: await run(), output: chunks.join('') };
  } finally {
    for (const undo of restore) undo();
  }
}

describe.each(['single', 'isolated'] as const)('a position\'s name has one definition (%s posture)', { timeout: 60_000 }, (posture) => {
  let dir: string;
  let stack: VerifyStack;
  let admin: string;
  let ql: Engine;
  let holder: string;
  let organizationId: string | undefined;
  let bootOutput = '';

  const boot = async () => {
    const { value, output } = await captured(async () => {
      let context: PluginContext | undefined;
      const contextOf: Plugin = { name: 'qa.after-boot-reader', version: '1.0.0', async init(ctx) { context = ctx; } };
      const booted = await bootShowcase({
        databaseFile: join(dir, 'positions.db'),
        ...(posture === 'isolated' ? { multiTenant: 'posture-only' as const } : {}),
        extraPlugins: [contextOf],
      });
      await afterBootSettled(context!);
      return booted;
    });
    stack = value;
    bootOutput = output;
    admin = await stack.signIn();
    ql = (await stack.kernel.getServiceAsync('objectql')) as unknown as Engine;
  };
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    const text = await res.text();
    let json: any = {};
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  };
  const at = (name: string, pkg: string, more = '') => `/meta/position/${name}?package=${encodeURIComponent(pkg)}${more}`;
  const body = (name: string, set: string, label = name) => ({ name, label, permissionSets: [set] });
  const save = (name: string, pkg: string, more = '', label?: string) =>
    call('PUT', at(name, pkg, more), body(name, pkg === FIRST ? FIRST_SET : SECOND_SET, label));
  /** Which packages store an active definition of the name (`null`: the environment). */
  const holdersOf = async (name: string) =>
    (await ql.find('sys_metadata', { where: { type: 'position', name, state: 'active' }, context: SYSTEM_CTX }))
      .map((row) => (row.package_id ?? null) as string | null).sort();
  /** The sets of this file a holder of `name` is granted. */
  const granted = async (name: string) => {
    const id = `usp_${name}`;
    await ql.insert('sys_user_position', {
      id, user_id: holder, position: name, ...(posture === 'isolated' ? { organization_id: organizationId } : {}),
    }, { context: SYSTEM_CTX });
    try {
      const grants = await resolveUserAuthzGrants(ql as never, holder, { tenantId: organizationId } as never);
      return (grants as { permissions: string[] }).permissions.filter((set) => set === FIRST_SET || set === SECOND_SET);
    } finally {
      await ql.delete('sys_user_position', { where: { id }, context: SYSTEM_CTX });
    }
  };
  const expectRefusal = (answer: { status: number; json: any; text: string }, holderNamed: string) => {
    expect([answer.status, answer.json?.error?.code ?? answer.json?.code], answer.text).toEqual([422, 'NAMESPACE_CONFLICT']);
    expect(answer.text).toContain(holderNamed);
  };
  /** A definition written to the store itself, as a database that holds two of a name has it. */
  const store = async (name: string, pkg: string | null, set: string, version = 1) => {
    const now = new Date().toISOString();
    await ql.insert('sys_metadata', {
      type: 'position', name, package_id: pkg, scope: 'platform', state: 'active', version, checksum: null,
      created_at: now, updated_at: now, metadata: JSON.stringify(body(name, set)),
    }, { context: SYSTEM_CTX });
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-position-one-definition-'));
    await boot();
    for (const [id, namespace, set] of [[FIRST, 'poslead', FIRST_SET], [SECOND, 'posdesk', SECOND_SET]] as const) {
      const created = await call('POST', '/packages', { manifest: { id, name: namespace, version: '0.1.0', type: 'app', namespace } });
      expect(created.status, created.text).toBe(201);
      const saved = await call('PUT', `/meta/permission/${set}?package=${id}`, { name: set, label: set, objects: {} });
      expect(saved.status, saved.text).toBe(200);
    }
    if (posture === 'isolated') {
      const created = await call('POST', '/auth/organization/create', { name: 'One definition', slug: 'one-definition' });
      expect(created.status, created.text).toBeLessThan(300);
      organizationId = String(created.json?.id ?? created.json?.data?.id);
    } else {
      organizationId = (await (await stack.kernel.getServiceAsync<any>('tenancy')).defaultOrgId()) ?? undefined;
    }
    await stack.signUp(HOLDER_EMAIL);
    const [user] = await ql.find('sys_user', { where: { email: HOLDER_EMAIL }, limit: 1, context: SYSTEM_CTX });
    holder = String(user.id);
    if (posture === 'isolated') {
      await ql.insert('sys_member', { user_id: holder, organization_id: organizationId, role: 'member' }, { context: SYSTEM_CTX });
    }
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it('a second package is refused at the live save and the draft save, and the holder still edits its own', async () => {
    const name = 'region_lead';
    expect((await save(name, FIRST)).status).toBe(200);
    expectRefusal(await save(name, SECOND), FIRST);
    expectRefusal(await save(name, SECOND, '&mode=draft'), FIRST);
    const edited = await save(name, FIRST, '', 'Region lead');
    expect(edited.status, edited.text).toBe(200);
    expect(await holdersOf(name)).toEqual([FIRST]);
    expect(await granted(name)).toEqual([FIRST_SET]);
  });

  it('a draft whose name another package defined since is refused at both publishes', async () => {
    const name = 'region_drafted';
    const draft = await save(name, SECOND, '&mode=draft');
    expect(draft.status, draft.text).toBe(200);
    expect((await save(name, FIRST)).status).toBe(200);

    expectRefusal(await call('POST', `/meta/position/${name}/publish?package=${SECOND}`, {}), FIRST);
    const batch = await call('POST', `/packages/${SECOND}/publish-drafts`, {});
    expect(batch.json?.data, batch.text).toMatchObject({ outcome: 'refused', publishedCount: 0 });
    expect(batch.json.data.failed).toEqual([expect.objectContaining({ type: 'position', name, code: 'NAMESPACE_CONFLICT' })]);
    expect(await granted(name)).toEqual([FIRST_SET]);
    expect((await call('DELETE', at(name, SECOND, '&state=draft'))).status).toBe(200);
  });

  it('a commit revert does not bring back a name another package defines now', async () => {
    const name = 'region_reverted';
    for (const label of ['One', 'Two']) {
      expect((await save(name, SECOND, '&mode=draft', label)).status).toBe(200);
      const published = await call('POST', `/packages/${SECOND}/publish-drafts`, {});
      expect(published.json?.data?.publishedCount, published.text).toBe(1);
    }
    const [latest] = (await call('GET', `/packages/${SECOND}/commits`)).json.data.commits;
    expect((await call('DELETE', at(name, SECOND))).status).toBe(200);
    expect((await save(name, FIRST)).status).toBe(200);

    const reverted = await call('POST', `/packages/${SECOND}/commits/${latest.id}/revert`, {});
    expect(reverted.json?.data?.failed, reverted.text).toEqual([expect.objectContaining({ type: 'position', name, code: 'NAMESPACE_CONFLICT' })]);
    expect(await holdersOf(name)).toEqual([FIRST]);
    expect(await granted(name)).toEqual([FIRST_SET]);
  });

  it('neither a commit revert nor a rollback brings a version back into the paired package of the app that ships the name', async () => {
    const name = 'region_paired';
    const pair = await ensurePair(stack, admin, SHOWCASE);
    for (const label of ['One', 'Two']) {
      const drafted = await call('PUT', at(name, pair, '&mode=draft'), body(name, SECOND_SET, label));
      expect(drafted.status, drafted.text).toBe(200);
      const published = await call('POST', `/packages/${pair}/publish-drafts`, {});
      expect(published.json?.data?.publishedCount, published.text).toBe(1);
    }
    const [latest] = (await call('GET', `/packages/${pair}/commits`)).json.data.commits;
    const expectRevertRefused = async () => {
      const reverted = await call('POST', `/packages/${pair}/commits/${latest.id}/revert`, {});
      expect(reverted.json?.data?.failed, reverted.text).toEqual([expect.objectContaining({ type: 'position', name, code: 'NAMESPACE_CONFLICT' })]);
    };
    // The pair gives the name up, and the app's next version ships it.
    expect((await call('DELETE', at(name, pair))).status).toBe(200);
    ql.registry.registerItem('position', { name, label: 'Shipped' }, 'name', SHOWCASE);

    // The save keeps the 403 of a position an app ships; the restores answer the rule's 422.
    const saved = await call('PUT', at(name, pair), body(name, SECOND_SET));
    expect([saved.status, saved.json?.error?.code ?? saved.json?.code], saved.text).toEqual([403, 'NOT_OVERRIDABLE']);
    await expectRevertRefused();
    expect(await holdersOf(name)).toEqual([]);
    expect(await granted(name)).toEqual([]);

    // A database that holds the pair's definition beside the shipped one takes no older version of it either.
    await store(name, pair, SECOND_SET, 4);
    expectRefusal(await call('POST', `/meta/position/${name}/rollback`, { toVersion: 1 }), SHOWCASE);
    await expectRevertRefused();
    const stored = await ql.find('sys_metadata', { where: { type: 'position', name, state: 'active' }, context: SYSTEM_CTX });
    expect(stored.map((row) => [row.package_id, row.version])).toEqual([[pair, 4]]);
    expect(await granted(name)).toEqual([]);
    expect((await call('DELETE', at(name, pair))).status).toBe(200);
  });

  it('a package duplicate copies a prefixed position under its own name and refuses one it cannot rename', async () => {
    const source = 'app.possource';
    const created = await call('POST', '/packages', { manifest: { id: source, name: 'possource', version: '0.1.0', type: 'app', namespace: 'possource' } });
    expect(created.status, created.text).toBe(201);
    for (const name of ['possource_lead', 'plain_lead']) expect((await call('PUT', at(name, source), { name, label: name })).status).toBe(200);

    const copied = await call('POST', `/packages/${source}/duplicate`, {
      targetPackageId: 'app.poscopy', targetName: 'Copy', targetNamespace: 'poscopy',
    });
    expect(copied.status, copied.text).toBe(200);
    expect(copied.json.data.copied).toEqual([{ type: 'position', name: 'poscopy_lead' }]);
    expect(copied.json.data.failed).toEqual([expect.objectContaining({ type: 'position', name: 'plain_lead' })]);
    expect(await holdersOf('plain_lead')).toEqual([source]);
    expect(await holdersOf('poscopy_lead')).toEqual(['app.poscopy']);
  });

  it('a stored pair of definitions is reported at boot with the one in force, and is repaired by a delete', async () => {
    const pair = 'region_pair';
    const beside = 'region_beside_environment';
    await store(pair, FIRST, FIRST_SET);
    await store(pair, SECOND, SECOND_SET);
    await store(beside, null, FIRST_SET);
    await store(beside, FIRST, FIRST_SET);
    await stack.stop();
    await boot();

    const inForce = await granted(pair);
    expect(inForce).toHaveLength(1);
    const reported = bootOutput.split('\n').filter((line) => line.includes(`"${pair}" is defined by`));
    expect(reported.length).toBeGreaterThan(0);
    for (const named of [FIRST, SECOND, FIRST_SET, SECOND_SET, `"${beside}" is defined by`]) expect(reported[0]).toContain(named);
    expect(reported[0]).toMatch(new RegExp(`"${pair}" is defined by [^;]*; in force: package "${inForce[0] === FIRST_SET ? FIRST : SECOND}"`));

    expectRefusal(await save(pair, FIRST), SECOND);
    expectRefusal(await save(pair, SECOND), FIRST);
    expectRefusal(await save(beside, FIRST), 'the environment catalog');
    expect(await granted(pair)).toEqual(inForce);
    expect(await holdersOf(pair)).toEqual([SECOND, FIRST].sort());

    const removed = await call('DELETE', at(pair, SECOND));
    expect(removed.status, removed.text).toBe(200);
    expect(await granted(pair)).toEqual([FIRST_SET]);
    expect((await save(pair, FIRST)).status).toBe(200);
    expect((await call('DELETE', at(beside, FIRST))).status).toBe(200);
    expect(await holdersOf(beside)).toEqual([null]);

    await stack.stop();
    await boot();
    expect(bootOutput).not.toContain(' is defined by ');
    expect(await granted(pair)).toEqual([FIRST_SET]);
  }, 240_000);
});

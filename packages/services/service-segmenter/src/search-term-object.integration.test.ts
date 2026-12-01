// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 检索词条 (`sys_search_term`) as `SegmenterServicePlugin` registers it, on a
 * REAL stack: `ObjectQL` over a real SQL driver (better-sqlite3 in memory) and
 * the real security layer (`SecurityPlugin`), with the object taken from the
 * bundle the plugin hands the manifest service.
 *
 * What is pinned:
 *
 * - the plugin registers the object, and no Setup entry with it (nothing reads
 *   a record until step 2 of objectstack#38710, so no screen is offered yet);
 * - writes are the platform administrator's: a caller without
 *   `manage_platform_settings` is refused create, update and read with the
 *   permission envelope (`PERMISSION_DENIED`, 403), even with a full CRUD
 *   grant; a caller holding it creates and updates;
 * - one set for the deployment: no organization column, and a row written
 *   under one organization's caller is the row every organization's
 *   administrator reads;
 * - a platform word cannot be disabled (the seat's cut): refused by the
 *   engine's validation, while making it a stop word, disabling a platform
 *   stop word and disabling an administrator's own word are stored;
 * - the fields are the contract's entry one to one: records read back and
 *   passed as `entries` change the service's answer as the contract says.
 *   (Who reads the records for a search, and how a source's records are
 *   picked, is step 2; this pins only that the shapes meet.)
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SysSearchTerm } from '@objectstack/platform-objects/system';
import type { SegmenterEntry } from '@objectstack/spec/contracts';
import { SEARCH_TERM_BUNDLE_ID, SegmenterServicePlugin } from './segmenter-service-plugin.js';
import { createSegmenterService } from './segmenter-service.js';

const OBJECT = 'sys_search_term';

/** A full CRUD grant on every object, without the platform capability. */
const MEMBER_SET = {
  name: 'member_default',
  label: 'Member',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
};
/** The same grant, plus the capability. */
const PLATFORM_ADMIN_SET = {
  name: 'platform_admin',
  label: 'Platform administrator',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  systemPermissions: ['manage_platform_settings'],
};

const SYS_CTX = { isSystem: true, userId: 'usr_system' };
const member = (tenantId = 'org_a') => ({ userId: 'usr_member', tenantId, positions: [], permissions: [MEMBER_SET.name] });
const admin = (tenantId = 'org_a') => ({
  userId: 'usr_admin', tenantId, positions: [], permissions: [PLATFORM_ADMIN_SET.name],
});

const DENIED = { name: 'PermissionDeniedError', code: 'PERMISSION_DENIED', status: 403 };

interface Booted {
  engine: ObjectQL;
  bundles: Array<Record<string, any>>;
}

async function boot(): Promise<Booted> {
  const bundles: Array<Record<string, any>> = [];
  const services: Record<string, unknown> = { manifest: { register: (m: Record<string, any>) => bundles.push(m) } };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const ctx = {
    logger,
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  await new SegmenterServicePlugin().init(ctx as never);

  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never),
    true,
  );
  await engine.init();
  for (const bundle of bundles) engine.registerApp(bundle as never);
  await engine.syncSchemas();

  services.objectql = engine;
  services.metadata = {
    get: async (type: string, name: string) =>
      (type === 'permission' ? [MEMBER_SET, PLATFORM_ADMIN_SET].find((s) => s.name === name) : engine.getSchema(name)) ?? null,
    list: async () => [MEMBER_SET, PLATFORM_ADMIN_SET],
  };
  const security = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await security.init(ctx as never);
  await security.start(ctx as never);
  (engine as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.objectql.securityServiceSource')] = () =>
    services.security;
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
  return { engine, bundles };
}

describe('sys_search_term, registered by SegmenterServicePlugin, on a real stack', () => {
  let stack: Booted;
  beforeAll(async () => {
    stack = await boot();
  });

  it('is registered by the plugin, with no Setup entry', () => {
    const mine = stack.bundles.filter((b) => b.id === SEARCH_TERM_BUNDLE_ID);
    expect(mine).toHaveLength(1);
    const [bundle] = mine;
    expect(bundle).toMatchObject({ id: SEARCH_TERM_BUNDLE_ID, namespace: 'sys', scope: 'system' });
    expect(bundle.objects).toEqual([SysSearchTerm]);
    expect(bundle.navigationContributions).toBeUndefined();
    expect(stack.engine.getSchema(OBJECT)).toBeDefined();
  });

  it('refuses create, update and read to a caller without manage_platform_settings, whatever its grant', async () => {
    const { engine } = stack;
    await expect(
      engine.insert(OBJECT, { term: '明规条款', kind: 'word' }, { context: member() } as never),
    ).rejects.toMatchObject(DENIED);

    const seeded = (await engine.insert(OBJECT, { term: '制度汇编', kind: 'word' }, { context: SYS_CTX } as never)) as { id: string };
    await expect(
      engine.update(OBJECT, { id: seeded.id, kind: 'stop_word' }, { context: member() } as never),
    ).rejects.toMatchObject(DENIED);
    await expect(engine.find(OBJECT, { context: member() } as never)).rejects.toMatchObject(DENIED);

    // Nothing the refused caller sent landed.
    const rows = (await engine.find(OBJECT, { where: { id: seeded.id }, context: SYS_CTX } as never)) as Array<Record<string, any>>;
    expect(rows[0]).toMatchObject({ term: '制度汇编', kind: 'word' });
  });

  it('lets a caller holding manage_platform_settings create and update, one set for every organization', async () => {
    const { engine } = stack;
    const created = (await engine.insert(OBJECT, { term: '明规条款', kind: 'word', note: 'policy name' }, { context: admin('org_a') } as never)) as Record<string, any>;
    // The declared defaults: knowledge retrieval, enabled.
    expect(created).toMatchObject({ term: '明规条款', kind: 'word', purpose: 'knowledge' });
    expect(Boolean(created.enabled)).toBe(true);
    // No organization is stamped: the deployment holds one set.
    expect(created.organization_id).toBeUndefined();

    await engine.update(OBJECT, { id: created.id, kind: 'stop_word' }, { context: admin('org_a') } as never);
    // Another organization's administrator reads the same row.
    const seen = (await engine.find(OBJECT, { where: { id: created.id }, context: admin('org_b') } as never)) as Array<Record<string, any>>;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ term: '明规条款', kind: 'stop_word' });
  });

  it('refuses a record that disables a platform word, and stores what the cut keeps', async () => {
    const { engine } = stack;
    const refusal = await engine
      .insert(OBJECT, { term: '年假', kind: 'word', enabled: false }, { context: admin() } as never)
      .then(() => null, (e: unknown) => e as Record<string, any>);
    expect(refusal).not.toBeNull();
    // The engine's validation refusal, attached to the field the rule names.
    expect(refusal).toMatchObject({ code: 'VALIDATION_FAILED', fields: [expect.objectContaining({ field: 'enabled' })] });

    // Kept by the cut: the platform word made a stop word, a platform stop
    // word disabled, and an administrator's own word disabled.
    for (const row of [
      { term: '年假', kind: 'stop_word' },
      { term: '是否', kind: 'stop_word', enabled: false },
      { term: '自建词', kind: 'word', enabled: false },
    ]) {
      await expect(engine.insert(OBJECT, row, { context: admin() } as never)).resolves.toMatchObject({ term: row.term });
    }
    // An update that disables a platform word is refused the same way.
    const word = (await engine.insert(OBJECT, { term: '脱密期', kind: 'word' }, { context: admin() } as never)) as { id: string };
    await expect(
      engine.update(OBJECT, { id: word.id, enabled: false }, { context: admin() } as never),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [expect.objectContaining({ field: 'enabled' })] });
  });

  it("maps a record onto the contract's entry one to one", async () => {
    // Its own stack and its own rows: no order dependence on the cases above.
    const { engine } = await boot();
    for (const row of [{ term: '年假', kind: 'stop_word' }, { term: '是否', kind: 'stop_word', enabled: false }]) {
      await engine.insert(OBJECT, row, { context: admin() } as never);
    }
    const rows = (await engine.find(OBJECT, { where: { term: { $in: ['年假', '是否'] } }, context: SYS_CTX } as never)) as Array<Record<string, any>>;
    const entries: SegmenterEntry[] = rows.map((r) => ({
      term: r.term, kind: r.kind, purpose: r.purpose, enabled: Boolean(r.enabled),
    }));
    expect(entries).toEqual(expect.arrayContaining([
      { term: '年假', kind: 'stop_word', purpose: 'knowledge', enabled: true },
      { term: '是否', kind: 'stop_word', purpose: 'knowledge', enabled: false },
    ]));
    const segmenter = await createSegmenterService();
    const question = '一年有几天年假，是否可以调休';
    const before = segmenter.keywordTerms(question);
    const after = segmenter.keywordTerms(question, { entries });
    // The platform word made a stop word is dropped; the platform stop word
    // the administrator disabled is a term again.
    expect(before).toContain('年假');
    expect(before).not.toContain('是否');
    expect(after).not.toContain('年假');
    expect(after).toContain('是否');
  });
});

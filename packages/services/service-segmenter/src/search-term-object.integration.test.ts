// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 检索词条 (`sys_search_term`) as `SegmenterServicePlugin` registers it, on a
 * REAL stack: `ObjectQL` over a real SQL driver (better-sqlite3 in memory) and
 * the real security layer (`SecurityPlugin`) under the `isolated` tenancy
 * wall, with the object taken from the bundle the plugin hands the manifest
 * service.
 *
 * What is pinned:
 *
 * - the plugin registers the object with its Setup entry, which lands with
 *   the knowledge service's reader, so no screen is offered that does nothing;
 * - one entry per term and source: the plugin's hooks store the term's key
 *   (`keyOf`) and an empty source as `''`, under a unique index;
 * - reads and writes are the platform administrator's: a caller without
 *   `manage_platform_settings` is refused create, update, delete and read
 *   with the permission envelope (`PERMISSION_DENIED`, 403), even with a full
 *   CRUD grant and even holding `modifyAllRecords`; a caller holding it
 *   creates and updates;
 * - one set for the deployment: no organization column, so under a wall that
 *   scopes every read by organization (the system context's included), a row
 *   written under one organization's caller is the row another organization
 *   reads;
 * - a platform word cannot be disabled (the seat's cut): refused by the
 *   engine's validation, which the HTTP boundary answers 400
 *   `VALIDATION_FAILED`, while making it a stop word, disabling a platform
 *   stop word and disabling an administrator's own word are stored;
 * - the fields are the contract's entry one to one: records read back and
 *   passed as `entries` change the service's answer as the contract says.
 *   (Who reads the records for a search, and how a source's records are
 *   picked, is the knowledge service's; this pins only that the shapes meet.)
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SysSearchTerm } from '@objectstack/platform-objects/system';
import type { SegmenterEntry } from '@objectstack/spec/contracts';
import { resolveThrownHttpError } from '@objectstack/types';
import { SEARCH_TERM_BUNDLE_ID, SegmenterServicePlugin } from './segmenter-service-plugin.js';
import { createSegmenterService, keyOf } from './segmenter-service.js';

const OBJECT = 'sys_search_term';

/** A full CRUD grant on every object, without the platform capability. */
const MEMBER_SET = {
  name: 'member_default',
  label: 'Member',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
};
/** The superuser bits on every object, without the platform capability. */
const MODIFY_ALL_SET = {
  name: 'modify_all',
  label: 'Modify all records',
  objects: {
    '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true },
  },
};
/** The same grant as the member's, plus the capability. */
const PLATFORM_ADMIN_SET = {
  name: 'platform_admin',
  label: 'Platform administrator',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  systemPermissions: ['manage_platform_settings'],
};

const SETS = [MEMBER_SET, MODIFY_ALL_SET, PLATFORM_ADMIN_SET];

const SYS_CTX = { isSystem: true, userId: 'usr_system' };
const member = (tenantId = 'org_a') => ({ userId: 'usr_member', tenantId, positions: [], permissions: [MEMBER_SET.name] });
const modifyAll = (tenantId = 'org_a') => ({ userId: 'usr_modify_all', tenantId, positions: [], permissions: [MODIFY_ALL_SET.name] });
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
  const services: Record<string, unknown> = {
    manifest: { register: (m: Record<string, any>) => bundles.push(m) },
    // The organization wall on: every read is scoped to the caller's
    // organization, the driver's own scoping included, so a row only one
    // organization's caller wrote is invisible to another organization's
    // unless the object has no organization column.
    tenancy: { posture: 'isolated', isolationActive: true },
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const ctx = {
    logger,
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never),
    true,
  );
  await engine.init();
  // The engine first, as the kernel orders it (the plugin's optional dependency): the plugin binds its hooks on it.
  services.objectql = engine;
  await new SegmenterServicePlugin().init(ctx as never);
  for (const bundle of bundles) engine.registerApp(bundle as never);
  await engine.syncSchemas();

  services.metadata = {
    get: async (type: string, name: string) =>
      (type === 'permission' ? SETS.find((s) => s.name === name) : engine.getSchema(name)) ?? null,
    list: async () => SETS,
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

  it('is registered by the plugin, with its Setup entry for the platform administrator', () => {
    const mine = stack.bundles.filter((b) => b.id === SEARCH_TERM_BUNDLE_ID);
    expect(mine).toHaveLength(1);
    const [bundle] = mine;
    expect(bundle).toMatchObject({ id: SEARCH_TERM_BUNDLE_ID, namespace: 'sys', scope: 'system' });
    expect(bundle.objects).toEqual([SysSearchTerm]);
    // The knowledge service reads the records (step 2), so the screen lands with the reader.
    expect(bundle.navigationContributions).toEqual([
      expect.objectContaining({
        app: 'setup',
        items: [expect.objectContaining({ type: 'object', objectName: OBJECT, requiresObject: OBJECT, requiredPermissions: ['manage_platform_settings'] })],
      }),
    ]);
    expect(stack.engine.getSchema(OBJECT)).toBeDefined();
  });

  it('stores one entry per normalised term and source: NFKC, trimmed, lower case; no source stored as empty', async () => {
    const { engine } = await boot();
    const created = (await engine.insert(OBJECT, { term: 'ＯＡ审批', kind: 'word' }, { context: admin() } as never)) as Record<string, any>;
    expect(created).toMatchObject({ term: 'ＯＡ审批', term_key: keyOf('ＯＡ审批'), knowledge_source: '' });
    expect(keyOf('ＯＡ审批')).toBe('oa审批');
    // The same term under another spelling, for every source: refused by the unique key.
    await expect(engine.insert(OBJECT, { term: 'oa审批', kind: 'stop_word', knowledge_source: null }, { context: admin() } as never)).rejects.toBeDefined();
    // For one source it is another entry.
    await expect(engine.insert(OBJECT, { term: 'oa审批', kind: 'stop_word', knowledge_source: 'handbook' }, { context: admin() } as never))
      .resolves.toMatchObject({ term_key: 'oa审批', knowledge_source: 'handbook' });
    // A rename of the term moves its key.
    await engine.update(OBJECT, { id: created.id, term: '明规条款' }, { context: admin() } as never);
    const [row] = (await engine.find(OBJECT, { where: { id: created.id }, context: SYS_CTX } as never)) as Array<Record<string, any>>;
    expect(row).toMatchObject({ term: '明规条款', term_key: '明规条款', knowledge_source: '' });
  });

  it('refuses create, update, delete and read to a caller without manage_platform_settings, whatever its grant', async () => {
    const { engine } = stack;
    const seeded = (await engine.insert(OBJECT, { term: '制度汇编', kind: 'word' }, { context: SYS_CTX } as never)) as { id: string };
    // A full CRUD grant, and the superuser bits: neither is the capability.
    for (const [who, caller] of [['member', member()], ['modifyAllRecords', modifyAll()]] as const) {
      await expect(
        engine.insert(OBJECT, { term: '明规条款', kind: 'word' }, { context: caller } as never), who,
      ).rejects.toMatchObject(DENIED);
      await expect(
        engine.update(OBJECT, { id: seeded.id, kind: 'stop_word' }, { context: caller } as never), who,
      ).rejects.toMatchObject(DENIED);
      await expect(engine.delete(OBJECT, { where: { id: seeded.id }, context: caller } as never), who).rejects.toMatchObject(DENIED);
      await expect(engine.find(OBJECT, { context: caller } as never), who).rejects.toMatchObject(DENIED);
    }

    // Nothing the refused callers sent landed, and the seeded row stands.
    const rows = (await engine.find(OBJECT, { where: { term: { $in: ['制度汇编', '明规条款'] } }, context: SYS_CTX } as never)) as Array<Record<string, any>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: seeded.id, term: '制度汇编', kind: 'word' });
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
    // Another organization reads the same row. Under the isolated wall a
    // read is scoped to the caller's organization, the capability holder's
    // and the system context's alike (measured: with an organization column,
    // each caller below reads none). So each reads the row only because the
    // object has no organization column.
    for (const [who, caller] of [['org_b administrator', admin('org_b')], ['org_b system', { ...SYS_CTX, tenantId: 'org_b' }]] as const) {
      const seen = (await engine.find(OBJECT, { where: { id: created.id }, context: caller } as never)) as Array<Record<string, any>>;
      expect(seen, who).toHaveLength(1);
      expect(seen[0], who).toMatchObject({ term: '明规条款', kind: 'stop_word' });
    }
  });

  it('refuses a record that disables a platform word, and stores what the cut keeps', async () => {
    const { engine } = stack;
    const refusal = await engine
      .insert(OBJECT, { term: '年假', kind: 'word', enabled: false }, { context: admin() } as never)
      .then(() => null, (e: unknown) => e as Record<string, any>);
    expect(refusal).not.toBeNull();
    // The engine's validation refusal, attached to the field the rule names,
    // and the answer the HTTP boundary gives it.
    expect(refusal).toMatchObject({ code: 'VALIDATION_FAILED', fields: [expect.objectContaining({ field: 'enabled' })] });
    expect(resolveThrownHttpError(refusal)).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });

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
    const updateRefusal = await engine
      .update(OBJECT, { id: word.id, enabled: false }, { context: admin() } as never)
      .then(() => null, (e: unknown) => e as Record<string, any>);
    expect(updateRefusal).toMatchObject({ code: 'VALIDATION_FAILED', fields: [expect.objectContaining({ field: 'enabled' })] });
    expect(resolveThrownHttpError(updateRefusal)).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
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

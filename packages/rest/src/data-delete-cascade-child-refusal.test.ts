// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45044] A delete refused because the caller may not delete a record its
 * cascade removes says so, naming that record's OBJECT by its label.
 *
 * ## The defect, measured before this file was written
 *
 * A sales manager may delete leads and may not delete campaign members, which
 * a lead's delete removes with it. `DELETE /data/crm_lead/:id` answered `403
 * PERMISSION_DENIED` with "You do not have permission to perform this action"
 * and `object: 'crm_lead'`, the one object they may delete. Only the server
 * log named the campaign members.
 *
 * ## What is pinned, on the by-id door and on `deleteMany`
 *
 * - the child is named by its label, in the caller's language, or in the
 *   workspace's when the platform has no text in the caller's;
 * - a grandchild two levels down is the one named, not the child between;
 * - a caller who may not READ the child gets the sentence that names nothing;
 * - CONTROL: a delete refused on the record's own object keeps the sentence it
 *   had, and so does a refusal raised inside a child's hook about another
 *   object's record;
 * - code, status, body keys and the stored rows do not move, and no position,
 *   permission set or API name of the child is on the wire.
 *
 * Real `RestServer` routes over the real protocol, `ObjectQL`, `SqlDriver` and
 * `SecurityPlugin`.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysUser } from '@objectstack/platform-objects/identity';
import { RestServer } from './rest-server';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const SYS = { context: { isSystem: true, userId: 'usr_system', tenantId: DEFAULT_ORGANIZATION_ID } } as never;

const LEAD = 'dcc_lead';
const MEMBER = 'dcc_campaign_member';
const SCAN = 'dcc_badge_scan';
const NOTE = 'dcc_note';

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const NO_DELETE = { ...CRUD, allowDelete: false };
const HIDDEN = { allowRead: false, allowCreate: false, allowEdit: false, allowDelete: false };

const set = (name: string, objects: Record<string, unknown>) => PermissionSetSchema.parse({ name, label: name, objects });
/** The card's role: deletes leads, reads and edits campaign members, never deletes them. */
const MANAGER = set('dcc_manager', { [LEAD]: CRUD, [MEMBER]: NO_DELETE, [SCAN]: CRUD, [NOTE]: CRUD });
/** Deletes leads and campaign members, not the scans under a campaign member. */
const DEEP = set('dcc_deep', { [LEAD]: CRUD, [MEMBER]: CRUD, [SCAN]: NO_DELETE, [NOTE]: CRUD });
/** Deletes leads and may not read campaign members at all. */
const BLIND = set('dcc_blind', { [LEAD]: CRUD, [MEMBER]: HIDDEN, [SCAN]: CRUD, [NOTE]: CRUD });
/** May not delete leads themselves. */
const READER = set('dcc_reader', { [LEAD]: NO_DELETE, [MEMBER]: CRUD, [SCAN]: CRUD, [NOTE]: CRUD });
/** Deletes everything but notes, which a hook of the campaign member's delete deletes. */
const HOOKED = set('dcc_hooked', { [LEAD]: CRUD, [MEMBER]: CRUD, [SCAN]: CRUD, [NOTE]: NO_DELETE });
/** Every caller holds the fallback set beside their own, so it grants nothing. */
const FLOOR = set('dcc_floor', {});
const SETS = [MANAGER, DEEP, BLIND, READER, HOOKED, FLOOR];

const text = (label: string) => ({ type: 'text', label });
const OBJECTS = [
  SysUser,
  { name: LEAD, label: 'Lead', sharingModel: 'public_read_write', fields: { name: text('Name') } },
  {
    name: MEMBER, label: 'Campaign Member', sharingModel: 'public_read_write',
    fields: { name: text('Name'), lead: { type: 'lookup', reference: LEAD, deleteBehavior: 'cascade', label: 'Lead' } },
  },
  {
    name: SCAN, label: 'Badge Scan', sharingModel: 'public_read_write',
    fields: { name: text('Name'), member: { type: 'lookup', reference: MEMBER, deleteBehavior: 'cascade', label: 'Member' } },
  },
  { name: NOTE, label: 'Note', sharingModel: 'public_read_write', fields: { name: text('Name') } },
];

const ZH = { objects: { [MEMBER]: { label: '活动成员' }, [SCAN]: { label: '签到扫码' } } };
const I18N = {
  t: (key: string) => key,
  getLocales: () => ['en', 'zh-CN'],
  getTranslations: (locale: string) => (locale === 'zh-CN' ? ZH : {}),
};

const NAMED = (label: string) =>
  `This record cannot be deleted because its related ${label} records would be deleted with it, and you do not have permission to delete them. Contact your administrator if you need access.`;
const EN = BUILTIN_OPERATION_MESSAGES.en;

interface Caller { set: string; locale?: string; workspaceLocale?: string }
interface Answer { status: number; body: any }

describe('[#45044] REST: a delete refused for a record its cascade removes names that record\'s object', () => {
  let engine: ObjectQL;
  let door: (method: 'DELETE' | 'POST', path: string, as: Caller, req: Record<string, unknown>) => Promise<Answer>;

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(
      new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any),
      true,
    );
    await engine.init();
    engine.setI18nService(I18N as never);
    engine.registerApp({
      id: 'com.objectstack.qa.delete-cascade-child-refusal',
      name: 'Cascaded child refusal',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      objects: OBJECTS,
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() },
      objectql: engine,
      i18n: I18N,
      metadata: {
        get: async (type: string, name: string) =>
          (type === 'permission' ? SETS.find((s) => s.name === name) : engine.getSchema(name)) ?? null,
        list: async () => SETS,
      },
    };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      registerService: (name: string, svc: unknown) => { services[name] = svc; },
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    const plugin = new SecurityPlugin({ fallbackPermissionSet: FLOOR.name });
    await plugin.init(ctx as never);
    await plugin.start(ctx as never);

    // A campaign member's own delete removes the note of the same id, with the caller's rights.
    engine.registerHook('beforeDelete', async (hook: any) => {
      const id = `${String(hook?.input?.id)}_note`;
      if (await engine.findOne(NOTE, { where: { id }, ...(SYS as object) } as never)) {
        await engine.delete(NOTE, { where: { id }, context: AS(HOOKED.name) } as never);
      }
    }, { object: MEMBER, packageId: 'qa.dcc' } as never);

    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const noop = () => {};
    const rest = new RestServer(
      { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} } as any,
      protocol as any,
      { api: { requireAuth: false } } as any,
    );
    let caller: Record<string, unknown> = {};
    (rest as any).resolveExecCtx = async () => caller;
    rest.registerRoutes();
    door = async (method, path, as, req) => {
      caller = AS(as.set, as);
      const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
      expect(route, `${method} ${path}`).toBeDefined();
      let status = 200;
      let body: any;
      const res: any = {
        write: () => true, end: () => {}, header: () => res,
        status: (code: number) => { status = code; return res; },
        json: (sent: any) => { body = sent; return res; },
      };
      await route!.handler({ params: {}, query: {}, headers: {}, ...req } as any, res);
      return { status, body };
    };
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const AS = (permissionSet: string, { locale, workspaceLocale }: Omit<Caller, 'set'> = {}) => ({
    userId: 'usr_dcc', positions: ['dcc_position'], permissions: [permissionSet], posture: 'MEMBER',
    tenantId: DEFAULT_ORGANIZATION_ID, org_user_ids: ['usr_dcc'], ...(locale ? { locale } : {}),
    ...(workspaceLocale ? { workspaceLocale } : {}),
  });

  /** A lead with one campaign member, which has one badge scan. */
  const seed = async (id: string) => {
    await engine.insert(LEAD, { id, name: id, owner_id: 'usr_dcc' }, SYS);
    await engine.insert(MEMBER, { id: `${id}_m`, lead: id, owner_id: 'usr_dcc' }, SYS);
    await engine.insert(SCAN, { id: `${id}_s`, member: `${id}_m`, owner_id: 'usr_dcc' }, SYS);
  };
  const stored = async (id: string) => {
    const left: string[] = [];
    for (const object of [LEAD, MEMBER, SCAN]) {
      const rows = (await engine.find(object, SYS)) as Array<{ id: string }>;
      left.push(...rows.map((r) => r.id).filter((rowId) => rowId === id || rowId.startsWith(`${id}_`)));
    }
    return left;
  };
  const remove = (id: string, as: Caller) =>
    door('DELETE', '/api/v1/data/:object/:id', as, { params: { object: LEAD, id } });

  const CASES: Array<Caller & { name: string; error: string }> = [
    { name: 'the child is named by its label', set: MANAGER.name, error: NAMED('Campaign Member') },
    {
      name: 'the child is named by its translated label, in the caller\'s language', set: MANAGER.name, locale: 'zh-CN',
      error: '无法删除该记录：相关的活动成员记录会一并删除，而您没有删除这些记录的权限，如需访问请联系管理员。',
    },
    {
      name: 'the workspace\'s language when the platform has no text in the caller\'s', set: MANAGER.name, locale: 'fr', workspaceLocale: 'zh-CN',
      error: '无法删除该记录：相关的活动成员记录会一并删除，而您没有删除这些记录的权限，如需访问请联系管理员。',
    },
    { name: 'English when the platform has no text in either', set: MANAGER.name, locale: 'fr', workspaceLocale: 'de', error: NAMED('Campaign Member') },
    { name: 'a grandchild two levels down is the one named', set: DEEP.name, error: NAMED('Badge Scan') },
    { name: 'a caller who may not read the child is told of no object', set: BLIND.name, error: EN.cascade_delete_denied_opaque },
    { name: 'CONTROL: refused on the record\'s own object, today\'s sentence', set: READER.name, error: EN.permission_denied },
  ];

  CASES.forEach((c, i) => {
    it(`DELETE /:object/:id: ${c.name}`, async () => {
      const id = `one${i}`;
      await seed(id);

      const got = await remove(id, c);

      // The whole body: no key, position, permission set or child API name beside the sentence.
      expect(got).toEqual({ status: 403, body: { error: c.error, code: 'PERMISSION_DENIED', object: LEAD } });
      expect(await stored(id)).toEqual([id, `${id}_m`, `${id}_s`]);
    });

    it(`POST /:object/deleteMany: ${c.name}`, async () => {
      const ids = [`many${i}a`, `many${i}b`];
      for (const id of ids) await seed(id);

      const got = await door('POST', '/api/v1/data/:object/deleteMany', c, {
        params: { object: LEAD }, body: { ids, options: { continueOnError: true } },
      });

      const rows = (got.body?.data?.results ?? got.body?.results) as Array<{ success: boolean; errors: Array<{ code: string; message: string }> }>;
      expect(rows, JSON.stringify(got)).toHaveLength(2);
      for (const row of rows) {
        expect(row.success).toBe(false);
        expect(row.errors[0]).toMatchObject({ code: 'PERMISSION_DENIED', message: c.error });
      }
      expect(await stored(ids[0])).toHaveLength(3);
    });
  });

  it('CONTROL: a refusal a child\'s hook met on another object is not laid on the child', async () => {
    await seed('hooked');
    await engine.insert(NOTE, { id: 'hooked_m_note', owner_id: 'usr_dcc' }, SYS);

    const got = await remove('hooked', { set: HOOKED.name });

    expect(got).toEqual({ status: 403, body: { error: EN.permission_denied, code: 'PERMISSION_DENIED', object: LEAD } });
  });

  it('CONTROL: a caller who may delete every record of the cascade deletes them', async () => {
    await seed('ok');

    expect((await remove('ok', { set: HOOKED.name })).status).toBe(200);
    expect(await stored('ok')).toEqual([]);
  });
});

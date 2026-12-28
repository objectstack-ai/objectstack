// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44692] A row the platform refuses shows the sentence the refusal wrote for
 * the person (`userMessage`), not its developer message. Driven through the
 * import route and the create route over a real {@link ObjectQL}, the real
 * `SecurityPlugin` and SQLite: the row's text is the create door's
 * `userMessage`, for the field-write refusal and for a hook that declares one.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SecurityPlugin } from '@objectstack/plugin-security';
import type { PermissionSet } from '@objectstack/spec/security';
import { RestServer } from './rest-server';

const LINE = 'erp_line_44692';
const ORG = 'org_alpha';

/** May create and edit every record, and may not write two of the line's fields. */
const CLERK = {
  name: 'member_default',
  label: 'Clerk',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  fields: {
    [`${LINE}.unit_cost`]: { readable: true, editable: false },
    [`${LINE}.internal_code`]: { readable: true, editable: false },
  },
} as unknown as PermissionSet;

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()?.destroy();
});

async function boot(locale?: string) {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registry.registerObject({
    name: LINE,
    label: 'Stock Movement Line',
    fields: {
      id: { name: 'id', type: 'text', primaryKey: true },
      name: { name: 'name', type: 'text', label: 'Name' },
      unit_cost: { name: 'unit_cost', type: 'number', label: 'Unit Cost' },
      internal_code: { name: 'internal_code', type: 'text' },
    },
  } as any);
  await engine.syncSchemas();

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) => (type === 'permission' ? (name === CLERK.name ? CLERK : null) : engine.getSchema(name)) ?? null,
      list: async () => [CLERK],
    },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const security = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await security.init(ctx as never);
  await security.start(ctx as never);
  await engine.insert(LINE, { id: 'old', name: 'seeded', organization_id: ORG }, { context: { isSystem: true } } as never);

  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'usr_clerk', tenantId: ORG, positions: [], permissions: [], ...(locale ? { locale } : {}) });
  rest.registerRoutes();
  const post = async (path: string, body: unknown) => {
    const res: any = { header: () => res, status: (c: number) => { res._status = c; return res; }, json: (b: any) => { res._json = b; return res; } };
    await rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === path)!
      .handler({ params: { object: LINE }, body, query: {}, headers: {} } as any, res);
    return res._json;
  };
  return {
    engine,
    create: (row: unknown) => post('/api/v1/data/:object', row),
    importRows: (body: Record<string, unknown>) => post('/api/v1/data/:object/import', { format: 'json', ...body }),
  };
}

describe('[#44692] an import row refused by the platform shows the sentence for people', () => {
  it.each([
    ['en', undefined, 'Unit Cost'],
    ['zh-CN', 'zh-CN', '您无权编辑'],
  ] as const)('a field the person may not write: a created row, in %s', async (_label, locale, says) => {
    const door = await boot(locale);
    const refused = await door.create({ id: 'a', name: 'A', unit_cost: 5 });
    expect(refused.code).toBe('PERMISSION_DENIED');
    expect(refused.userMessage).toContain(says);

    const report = await door.importRows({ rows: [{ id: 'a', name: 'A', unit_cost: 5 }, { id: 'b', name: 'B' }] });
    expect(report.results[0]).toEqual({ row: 1, ok: false, action: 'failed', code: 'PERMISSION_DENIED', error: refused.userMessage });
    expect(report.results[1]).toMatchObject({ row: 2, ok: true, action: 'created' });
  });

  it('a field the person may not write: an updated row', async () => {
    const door = await boot();
    const report = await door.importRows({ writeMode: 'update', matchFields: ['id'], rows: [{ id: 'old', unit_cost: 5 }] });
    expect(report.results[0]).toMatchObject({ row: 1, ok: false, code: 'PERMISSION_DENIED' });
    expect(report.results[0].error).toContain('Unit Cost');
    expect(report.results[0].error).not.toMatch(/\[Security\]|unit_cost|erp_line/);
  });

  it('a field with no label: the row names no API name', async () => {
    const door = await boot();
    const report = await door.importRows({ rows: [{ id: 'a', name: 'A', internal_code: 'x' }] });
    expect(report.results[0]).toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });
    expect(report.results[0].error).not.toMatch(/\[Security\]|internal_code|erp_line/);
  });

  // The create door carries the sentence beside whatever code and status the
  // refusal declared, so the row reads it under the same three shapes.
  it.each([
    ['a declared 4xx', { code: 'RECORD_LOCKED', status: 409 }],
    ['a verdict the row takes from the create door', { code: 'INVALID_FIELD', status: 400, field: 'name' }],
    ['no code at all', {}],
  ])('a hook refusal with a sentence for people: %s', async (_label, declared) => {
    const door = await boot();
    door.engine.registerHook('beforeInsert', async () => {
      throw Object.assign(new Error('period 2026-11 closed (ledger_guard)'), declared, { userMessage: 'November is closed. Ask accounting.' });
    }, { object: LINE });
    const refused = await door.create({ id: 'a', name: 'A' });
    const report = await door.importRows({ rows: [{ id: 'a', name: 'A' }] });
    expect(refused.userMessage).toBe('November is closed. Ask accounting.');
    expect(report.results[0]).toMatchObject({ ok: false, error: refused.userMessage });
  });
});

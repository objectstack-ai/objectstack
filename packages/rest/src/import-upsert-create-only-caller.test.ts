// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41614 follow-up, ruling record 7787619400 (E1)] The import door's half of
 * "matching needs object-level read": a caller who may create records of an
 * object but not read them, importing with `writeMode: 'upsert'` and
 * `matchFields`, gets every row failed and nothing written — never "no match,
 * so create". The batch upsert's `matchFields` answers the same caller the
 * same way (`plugin-security` `batch-upsert-match-fields.test.ts`); this pin
 * makes the parity the ruling names explicit on the import side.
 *
 * Measured on one live stack: real `ObjectQL`, real SQLite, the real
 * `SecurityPlugin` in front, the real protocol and the real
 * `POST /data/:object/import` route. The controls show the refusal is the
 * match's: the same caller's plain insert import creates the rows, and a
 * caller who may also read gets the upsert.
 *
 * The same live stack carries the import door's half of ruling 7792937708
 * (#39764 R-c): a row whose match value is an object or an array fails
 * `NON_SCALAR_MATCH_KEY` and is never matched or created, on a dry run as on
 * the import — in a typed (number, date) key column as in a text one.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { RestServer } from './rest-server';

const ORG = 'org_alpha';
const INVOICE = 'qa_imp_invoice';
const SYS_CTX = { isSystem: true, tenantId: ORG };

interface Grant { allowRead: boolean; allowCreate: boolean; allowEdit: boolean }

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

async function boot(grant: Grant) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registry.registerObject({
    name: INVOICE,
    label: 'Invoice',
    sharingModel: 'public_read_write',
    fields: {
      id: { name: 'id', type: 'text', primaryKey: true },
      erp_ref: { name: 'erp_ref', type: 'text', label: 'ERP reference', unique: true },
      amount: { name: 'amount', type: 'number', label: 'Amount' },
      due: { name: 'due', type: 'date', label: 'Due' },
    },
  } as any);
  await engine.syncSchemas();

  const set = PermissionSetSchema.parse({ name: 'qa_imp_set', objects: { [INVOICE]: grant } });
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? [set].find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [set],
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
  const security = new SecurityPlugin({ fallbackPermissionSet: 'qa_imp_set' });
  await security.init(ctx as never);
  await security.start(ctx as never);
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
  await engine.insert(INVOICE, { id: 'inv_1', erp_ref: 'ERP-1', amount: 1, organization_id: ORG }, { context: SYS_CTX } as never);

  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({
    userId: 'usr_integration', tenantId: ORG, positions: [], permissions: ['qa_imp_set'], posture: 'MEMBER',
  });
  rest.registerRoutes();
  const route = rest.getRoutes().find(
    (r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import',
  ) as any;

  const imp = async (body: Record<string, unknown>) => {
    const res = makeRes();
    await route.handler({ params: { object: INVOICE }, body, headers: {} } as any, res);
    return { status: res._status, body: res._json };
  };
  const stored = async () => {
    const rows = await engine.find(INVOICE, { context: SYS_CTX } as never) as Array<Record<string, any>>;
    return rows.map((r) => ({ id: r.id, erp_ref: r.erp_ref, amount: r.amount })).sort((a, b) => String(a.erp_ref).localeCompare(String(b.erp_ref)));
  };
  return { imp, stored };
}

const ROWS = [
  { erp_ref: 'ERP-1', amount: 10 }, // a key a stored record carries
  { erp_ref: 'ERP-2', amount: 20 }, // a key no record carries yet
];

describe('[#41614 E1] import upsert by matchFields needs object read: a create-only caller writes nothing', () => {
  it('every row fails PERMISSION_DENIED (403), none is created or updated', async () => {
    const door = await boot({ allowRead: false, allowCreate: true, allowEdit: false });
    const before = await door.stored();

    const { body } = await door.imp({ format: 'json', writeMode: 'upsert', matchFields: ['erp_ref'], rows: ROWS });

    expect(body.results).toHaveLength(ROWS.length);
    for (const result of body.results) {
      expect(result).toMatchObject({ ok: false, action: 'failed', code: 'PERMISSION_DENIED' });
    }
    expect(body).toMatchObject({ created: 0, updated: 0 });
    expect(await door.stored()).toEqual(before);
  });

  it('control: the same caller\'s insert import creates the rows — the refusal is the match\'s', async () => {
    const door = await boot({ allowRead: false, allowCreate: true, allowEdit: false });

    const { body } = await door.imp({ format: 'json', writeMode: 'insert', rows: [{ erp_ref: 'ERP-3', amount: 30 }] });

    expect(body.results[0]).toMatchObject({ ok: true, action: 'created' });
  });

  it('control: a caller who may also read and edit gets the upsert — one update, one create', async () => {
    const door = await boot({ allowRead: true, allowCreate: true, allowEdit: true });

    const { body } = await door.imp({ format: 'json', writeMode: 'upsert', matchFields: ['erp_ref'], rows: ROWS });

    expect(body.results.map((r: any) => r.action)).toEqual(['updated', 'created']);
    expect((await door.stored()).map((r) => [r.erp_ref, r.amount])).toEqual([['ERP-1', 10], ['ERP-2', 20]]);
  });
});

describe('[#39764 R-c] import by matchFields: a match value that is an object or an array (ruling 7792937708)', () => {
  const FULL: Grant = { allowRead: true, allowCreate: true, allowEdit: true };

  it.each([
    ['upsert', false],
    ['upsert', true],
    ['update', false],
  ] as const)('writeMode %s (dryRun %s): the row fails NON_SCALAR_MATCH_KEY, matches nothing and creates nothing', async (writeMode, dryRun) => {
    const door = await boot(FULL);
    const before = await door.stored();

    const { body } = await door.imp({
      format: 'json', writeMode, dryRun, matchFields: ['erp_ref'],
      rows: [
        { erp_ref: { $ne: null }, amount: 90 }, // would reach the lookup as an operator, and hit ERP-1
        { erp_ref: ['ERP-1'], amount: 91 },
        { erp_ref: ['ERP-1'], amount: 92 }, // the same value again: the row's own refusal, not a duplicate key
      ],
    });

    expect(body.results).toHaveLength(3);
    for (const result of body.results) {
      expect(result).toMatchObject({ ok: false, action: 'failed', code: 'NON_SCALAR_MATCH_KEY', field: 'erp_ref' });
    }
    expect(body).toMatchObject({ created: 0, updated: 0 });
    expect(await door.stored()).toEqual(before);
  });

  it('control: a scalar value in the same request is matched and written as before', async () => {
    const door = await boot(FULL);

    const { body } = await door.imp({
      format: 'json', writeMode: 'upsert', matchFields: ['erp_ref'],
      rows: [{ erp_ref: { $ne: null }, amount: 90 }, { erp_ref: 'ERP-1', amount: 11 }],
    });

    expect(body.results.map((r: any) => [r.action, r.code])).toEqual([['failed', 'NON_SCALAR_MATCH_KEY'], ['updated', undefined]]);
    expect((await door.stored()).map((r) => [r.erp_ref, r.amount])).toEqual([['ERP-1', 11]]);
  });
});

describe('[#39764 R-c N3] import by matchFields: an object or an array in a typed key column (number, date)', () => {
  // Measured at 2a745661: cell coercion passes an object or an array in a
  // number or date column through without a cell error, so the row reaches
  // the match step and carries NON_SCALAR_MATCH_KEY, never a coercion code.
  const FULL: Grant = { allowRead: true, allowCreate: true, allowEdit: true };

  it.each([
    ['number', 'amount'],
    ['date', 'due'],
  ] as const)('a %s key: the row fails NON_SCALAR_MATCH_KEY, and nothing is matched or created', async (_type, field) => {
    const door = await boot(FULL);
    const before = await door.stored();
    const { body } = await door.imp({
      format: 'json', writeMode: 'upsert', matchFields: [field],
      rows: [{ erp_ref: 'ERP-9', [field]: { $ne: null } }, { erp_ref: 'ERP-8', [field]: ['2026-01-02'] }],
    });
    expect(body.results).toHaveLength(2);
    for (const result of body.results) {
      expect(result).toMatchObject({ ok: false, action: 'failed', code: 'NON_SCALAR_MATCH_KEY', field });
    }
    expect(body).toMatchObject({ created: 0, updated: 0 });
    expect(await door.stored()).toEqual(before);
  });
});

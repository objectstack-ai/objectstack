// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43831] `GET /data/:object/export` serves `<lookup>.<field>` columns: one
 * field of the related record, headed and formatted as the related field is,
 * in csv, xlsx and json.
 *
 * Driven through the real route over a real engine, protocol, sqlite driver
 * and `SecurityPlugin`, so what a member may not read is withheld by the same
 * layer that withholds it on a deployed server. The member reads the deals and
 * most accounts; not account `a_hidden` (its row), not `tax_id` (its field),
 * and nothing of the vault object. The member reads the sites too, but not
 * their `door_code`, and holds no export permission on them. Two more objects
 * have their own export switched off for everyone: `erc_plan` is not on the API
 * at all, and `erc_quote` leaves `list` out of its API methods. The member reads
 * both, but not the twin of each (`*_shut`).
 *
 * `POST` on the same path runs the same handler; its two cases hold the dotted
 * name and the refusal through a JSON body.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { SysUser } from '@objectstack/platform-objects/identity';
import { RestServer } from './rest-server';
import { judgeRelatedExport, planRelatedColumns } from './export-related-columns.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { loadXlsxWorkbook } from './xlsx-test-loader.js';

const SYS_CTX = { isSystem: true, userId: 'usr_system', tenantId: DEFAULT_ORGANIZATION_ID };
const MEMBER_SET = PermissionSetSchema.parse({
  name: 'member_default',
  label: 'Member',
  objects: {
    '*': { allowRead: true, allowExport: true },
    erc_vault: { allowRead: false },
    erc_site: { allowRead: true },
    erc_plan_shut: { allowRead: false },
    erc_quote_shut: { allowRead: false },
  },
  fields: {
    'erc_account.tax_id': { readable: false, editable: false },
    'erc_site.door_code': { readable: false, editable: false },
  },
  rowLevelSecurity: [{ name: 'erc_account_scope', object: 'erc_account', operation: 'all', using: "record.region != 'HIDDEN'" }],
});
const MEMBER_CTX = {
  userId: 'usr_member', positions: [], permissions: [MEMBER_SET.name], posture: 'MEMBER',
  tenantId: DEFAULT_ORGANIZATION_ID, org_user_ids: ['usr_member'],
};

/** The objects of an order: two whose own API settings switch their export off, and the unreadable twin of each. */
const SWITCHED_OFF = [
  ...['erc_plan', 'erc_plan_shut'].map((name) => ({ name, enable: { apiEnabled: false } })),
  ...['erc_quote', 'erc_quote_shut'].map((name) => ({ name, enable: { apiMethods: ['get'] } })),
].map((o) => ({
  ...o, label: o.name, sharingModel: 'public_read_write', nameField: 'title',
  fields: {
    title: { name: 'title', type: 'text', label: 'Title' }, tier: { name: 'tier', type: 'text', label: 'Tier' },
  },
}));

const OBJECTS = [
  SysUser,
  ...SWITCHED_OFF,
  {
    name: 'erc_order', label: 'Order', sharingModel: 'public_read_write',
    fields: {
      name: { name: 'name', type: 'text', label: 'Name' },
      ...Object.fromEntries(['plan', 'plan_shut', 'quote', 'quote_shut', 'account'].map((name) =>
        [name, { name, type: 'lookup', label: name, reference: `erc_${name}` }])),
    },
  },
  {
    name: 'erc_account', label: 'Account', sharingModel: 'public_read_write', nameField: 'name',
    fields: {
      name: { name: 'name', type: 'text', label: 'Name' },
      region: { name: 'region', type: 'text', label: 'Region' },
      industry: {
        name: 'industry', type: 'select', label: 'Industry',
        options: [{ value: 'tech', label: 'Technology', color: '#2563eb' }, { value: 'retail', label: 'Retail' }],
      },
      founded: { name: 'founded', type: 'date', label: 'Founded' },
      key_account: { name: 'key_account', type: 'boolean', label: 'Key account' },
      revenue: { name: 'revenue', type: 'number', label: 'Revenue' },
      remark: { name: 'remark', type: 'text', label: 'Remark' },
      tax_id: { name: 'tax_id', type: 'text', label: 'Tax ID' },
      headline: {
        name: 'headline', type: 'formula', label: 'Headline', returnType: 'text',
        expression: { dialect: 'cel', source: 'record.name + " / " + record.region' },
      },
      parent_account: { name: 'parent_account', type: 'lookup', label: 'Parent', reference: 'erc_account' },
    },
  },
  {
    name: 'erc_vault', label: 'Vault', sharingModel: 'public_read_write',
    fields: { title: { name: 'title', type: 'text', label: 'Title' }, secret: { name: 'secret', type: 'text', label: 'Secret' } },
  },
  {
    name: 'erc_site', label: 'Site', sharingModel: 'public_read_write', nameField: 'title',
    fields: {
      title: { name: 'title', type: 'text', label: 'Title' },
      city: { name: 'city', type: 'text', label: 'City' },
      dock_no: { name: 'dock_no', type: 'text' },
      door_code: { name: 'door_code', type: 'text', label: 'Door code' },
    },
  },
  {
    name: 'erc_deal', label: 'Deal', sharingModel: 'public_read_write',
    fields: {
      name: { name: 'name', type: 'text', label: 'Name' },
      account: { name: 'account', type: 'lookup', label: 'Account', reference: 'erc_account' },
      partner: { name: 'partner', type: 'lookup', label: 'Partner', reference: 'erc_account', referenceNameVisible: true },
      vault: { name: 'vault', type: 'lookup', label: 'Vault', reference: 'erc_vault' },
      site: { name: 'site', type: 'lookup', label: 'Site', reference: 'erc_site' },
      ship_to: { name: 'ship_to', type: 'lookup', reference: 'erc_account' },
      members: { name: 'members', type: 'lookup', label: 'Members', reference: 'erc_account', multiple: true },
      owner_user: { name: 'owner_user', type: 'user', label: 'Owner' },
      approver: { name: 'approver', type: 'lookup', label: 'Approver', reference: 'sys_user' },
    },
  },
];

const ZH = {
  objects: {
    erc_account: {
      label: '客户',
      fields: {
        industry: { label: '行业', options: { tech: '科技', retail: '零售' } },
        founded: { label: '成立日期' },
        key_account: { label: '重点客户' },
      },
    },
    erc_deal: { label: '商机', fields: { name: { label: '名称' }, account: { label: '所属客户' } } },
  },
};
const BUNDLE: Record<string, unknown> = { en: {}, 'zh-CN': ZH };
const I18N = {
  getLocales: () => Object.keys(BUNDLE),
  getTranslations: (locale: string) => BUNDLE[locale],
  getDefaultLocale: () => 'en',
};

function makeRes() {
  const chunks: Buffer[] = [];
  const headers: Record<string, string> = {};
  const res: any = {
    write: (c: any) => { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; },
    end: () => {},
    header: (n: string, v: string) => { headers[n] = v; return res; },
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return { res, headers, buffer: () => Buffer.concat(chunks) };
}

let engine: ObjectQL;
let rest: RestServer;
let route: any;
let postRoute: any;
let caller: Record<string, unknown> = MEMBER_CTX;
let findData: ReturnType<typeof vi.spyOn>;
/** The security service the door asks, `undefined` where none is registered. */
let security: any;
const audited: any[] = [];

async function ask(query: Record<string, unknown>, headers: Record<string, string> = {}, object = 'erc_deal') {
  const { res, headers: sent, buffer } = makeRes();
  await route.handler({ params: { object }, query: { orderby: 'name:asc', ...query }, headers } as any, res);
  return { status: res._status ?? 200, body: res._json, headers: sent, buffer: buffer() };
}
async function post(body: Record<string, unknown>, object = 'erc_deal') {
  const { res, headers, buffer } = makeRes();
  await postRoute.handler({ params: { object }, query: {}, body: { orderby: { name: 'asc' }, ...body }, headers: {} } as any, res);
  return { status: res._status ?? 200, body: res._json, headers, buffer: buffer() };
}
const csv = async (fields: string, headers?: Record<string, string>) => {
  const { status, body, buffer } = await ask({ format: 'csv', fields }, headers);
  expect(status, JSON.stringify(body)).toBe(200);
  return buffer.toString('utf8').replace(/^\uFEFF/, '').split('\r\n').slice(0, -1).map((line) => line.split(','));
};
const json = async (fields: string) => JSON.parse((await ask({ format: 'json', fields })).buffer.toString('utf8')) as Array<Record<string, unknown>>;
const sheet = async (fields: string, headers?: Record<string, string>) =>
  (await loadXlsxWorkbook((await ask({ format: 'xlsx', fields }, headers)).buffer)).worksheets[0];

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any), true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.export-related-columns-43831', name: 'Export related columns',
    version: '1.0.0', type: 'plugin', scope: 'system', objects: OBJECTS,
  } as never);
  // The stored-metadata family the protocol reads, registered as a boot does.
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine);

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? [MEMBER_SET].find((s) => s.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER_SET],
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
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  (engine as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.objectql.securityServiceSource')] = () => services.security;
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

  const system = { context: SYS_CTX } as never;
  await engine.insert('sys_user', [{ id: 'usr_member', name: 'Me', email: 'me@example.test' }], system);
  await engine.insert('erc_account', [
    { id: 'a_tech', name: 'Acme', region: 'NA', industry: 'tech', founded: '1999-04-01', key_account: true, revenue: 12, remark: '=1+HYPERLINK("x")', tax_id: 'TAX-ACME' },
    { id: 'a_bare', name: 'Bare', region: 'NA', key_account: false },
    { id: 'a_hidden', name: 'Hidden Co', region: 'HIDDEN', industry: 'retail', founded: '2001-01-01', key_account: true, tax_id: 'TAX-HIDDEN' },
  ], system);
  await engine.insert('erc_vault', [{ id: 'v1', title: 'Vault One', secret: 'vault-secret' }], system);
  await engine.insert('erc_site', [{ id: 's1', title: 'North Yard', city: 'Oslo', door_code: '4711' }], system);
  await engine.insert('erc_deal', [
    { id: 'd1', name: 'D1', account: 'a_tech', partner: 'a_tech', vault: 'v1', site: 's1', members: ['a_tech'], owner_user: 'usr_member' },
    { id: 'd2', name: 'D2', account: 'a_bare' },
    { id: 'd3', name: 'D3' },
    { id: 'd4', name: 'D4', account: 'a_hidden', partner: 'a_hidden' },
  ], system);

  for (const { name } of SWITCHED_OFF) await engine.insert(name, [{ id: 'x1', title: 'Held', tier: 'gold' }], system);
  await engine.insert('erc_order', [
    { id: 'o1', name: 'O1', plan: 'x1', plan_shut: 'x1', quote: 'x1', quote_shut: 'x1', account: 'a_tech' },
    { id: 'o2', name: 'O2' },
  ], system);

  const protocol = new ObjectStackProtocolImplementation(engine as any);
  findData = vi.spyOn(protocol as any, 'findData');
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => caller;
  security = services.security;
  (rest as any).resolveSecurityService = async () => security;
  (rest as any).resolveI18nService = async () => I18N;
  (rest as any).resolveAuditService = async () => ({ recordDataExport: async (event: unknown) => { audited.push(event); } });
  rest.registerRoutes();
  const exportRoute = (method: string) => rest.getRoutes().find((r: any) => r.method === method && r.path === '/api/v1/data/:object/export')!;
  route = exportRoute('GET');
  postRoute = exportRoute('POST');
});

beforeEach(() => {
  caller = MEMBER_CTX;
  audited.length = 0;
  findData.mockClear();
});
afterAll(async () => { await engine?.destroy(); });

const TYPED = 'name,account.industry,account.founded,account.key_account';

describe('[#43831] a related column is written as the related field is', () => {
  it('csv: header, option label, date and yes / no words in the request\'s language', async () => {
    expect((await csv(TYPED)).slice(0, 3)).toEqual([
      ['Name', 'Account › Industry', 'Account › Founded', 'Account › Key account'],
      ['D1', 'Technology', '1999-04-01', 'yes'],
      ['D2', '', '', 'no'],
    ]);
    expect((await csv(TYPED, { 'accept-language': 'zh-CN' })).slice(0, 3)).toEqual([
      ['名称', '所属客户 › 行业', '所属客户 › 成立日期', '所属客户 › 重点客户'],
      ['D1', '科技', '1999-04-01', '是'],
      ['D2', '', '', '否'],
    ]);
  });

  it('xlsx: the same cells, the option in its colour', async () => {
    const ws = await sheet(TYPED, { 'accept-language': 'zh-CN' });
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual(['名称', '所属客户 › 行业', '所属客户 › 成立日期', '所属客户 › 重点客户']);
    expect((ws.getRow(2).values as unknown[]).slice(1)).toEqual(['D1', '科技', '1999-04-01', '是']);
    expect((ws.getRow(2).getCell(2).font?.color as any)?.argb).toBe('FF2563EB');
  });

  it('json: under the dotted name, in list order, a number kept a number', async () => {
    const [first] = await json('account.revenue,name,account.industry');
    expect(Object.entries(first)).toEqual([['account.revenue', 12], ['name', 'D1'], ['account.industry', 'Technology']]);
  });

  it('csv: a related text cell a spreadsheet would run is marked as text', async () => {
    const { buffer } = await ask({ format: 'csv', fields: 'account.remark' });
    expect(buffer.toString('utf8')).toContain('"\'=1+HYPERLINK(""x"")"');
  });

  it('beside its own lookup, which is still named by its title; a formula field too', async () => {
    expect((await csv('account,account.headline')).slice(1, 4)).toEqual([['Acme', 'Acme / NA'], ['Bare', 'Bare / NA'], ['', '']]);
  });

  it('a field with no label is headed as the list heads it, by its name read as words', async () => {
    caller = SYS_CTX; // exports the sites
    expect((await csv('ship_to.industry,site.dock_no'))[0]).toEqual(['Ship to › Industry', 'Site › Dock no']);
  });

  it('zero rows: the header row stands', async () => {
    const { buffer } = await ask({ format: 'csv', fields: TYPED, filter: '{"name":"none"}' });
    expect(buffer.toString('utf8')).toBe('\uFEFFName,Account › Industry,Account › Founded,Account › Key account\r\n');
  });
});

describe('[#43831] what the caller may not read leaves the same cell as an empty value', () => {
  // d1 readable, d2 the field is empty, d3 no related record, d4 a record the member may not read.
  it('a related record: no value, and nothing that tells it from an empty one', async () => {
    expect((await csv('name,account.industry')).slice(1)).toEqual([['D1', 'Technology'], ['D2', ''], ['D3', ''], ['D4', '']]);
    expect((await json('account.industry')).slice(1)).toEqual(Array(3).fill({ 'account.industry': null }));
    caller = SYS_CTX;
    expect((await csv('name,account.industry'))[4], 'control: the record holds a value').toEqual(['D4', 'Retail']);
  });

  it('a related field: as empty for every record, under the same header', async () => {
    const [header, ...rows] = await csv('account.tax_id,account.industry');
    expect(header).toEqual(['Account › Tax ID', 'Account › Industry']);
    expect(rows.map((row) => row[0])).toEqual(['', '', '', '']);
    expect(rows[0][1], 'the readable column beside it is served').toBe('Technology');
    expect(await json('account.tax_id')).toEqual(Array(4).fill({ 'account.tax_id': null }));
    caller = SYS_CTX;
    expect((await csv('account.tax_id'))[1], 'control: the field holds a value').toEqual(['TAX-ACME']);
  });

  it('a related object: as a related record', async () => {
    expect((await csv('vault.secret')).slice(1)).toEqual([[''], [''], [''], ['']]);
    caller = SYS_CTX;
    expect((await csv('vault.secret'))[1]).toEqual(['vault-secret']);
  });

  it('a record served by its name only (`referenceNameVisible`) gives its name to the lookup and to no related column', async () => {
    const rows = await csv('partner,partner.name,partner.industry');
    expect(rows[1]).toEqual(['Acme', 'Acme', 'Technology']);
    expect(rows[4]).toEqual(['Hidden Co', '', '']);
  });
});

describe('[#43831] the export permission of the related object', () => {
  type Question = 'canExport' | 'canReadObject';
  const spies: Array<{ mockRestore: () => void }> = [];
  afterEach(() => { for (const spy of spies.splice(0)) spy.mockRestore(); });
  /** The objects one question of the security service is asked of. */
  const asked = (question: Question) => {
    const spy = vi.spyOn(security, question);
    spies.push(spy);
    return () => spy.mock.calls.map(([object]) => object);
  };
  /** Make one question throw, for one object, the first time it is asked. */
  const failOnce = (question: Question, object: string) => {
    const real = security[question].bind(security);
    let failed = false;
    spies.push(vi.spyOn(security, question).mockImplementation(async (...args: any[]) => {
      if (args[0] !== object || failed) return real(...args);
      failed = true;
      throw new Error('store down');
    }));
  };

  it.each(['csv', 'xlsx', 'json'])('%s: a related object the caller may read but not export refuses the file before its first byte', async (format) => {
    const own = await ask({ format }, {}, 'erc_site');
    expect(own, 'control: the door\'s own refusal').toMatchObject({ status: 403, body: { code: 'EXPORT_NOT_PERMITTED', object: 'erc_site' } });
    const { status, body, headers, buffer } = await ask({ format, fields: 'name,account.industry,site.city' });
    expect({ status, body }).toEqual({
      status: 403,
      body: {
        code: 'EXPORT_NOT_PERMITTED',
        error: `${own.body.error}, so the column "site.city" cannot be exported`,
        object: 'erc_site',
        column: 'site.city',
      },
    });
    expect(headers).not.toHaveProperty('Content-Disposition');
    expect(buffer).toHaveLength(0);
    expect(findData).not.toHaveBeenCalled();
    expect(audited, 'a refused request is no export').toEqual([]);
  });

  it('the same caller exports without that column, the lookup itself included', async () => {
    expect((await csv('name,site,account.industry'))[1]).toEqual(['D1', 'North Yard', 'Technology']);
  });

  it.each([
    ['a related object the caller may neither read nor export', 'vault.secret'],
    ['a related field the caller may not read, on an object the caller may not export', 'site.door_code'],
  ])('%s: the bytes of an empty value, never a refusal', async (_what, fields) => {
    for (const format of ['csv', 'json']) {
      const [held, none] = await Promise.all(['D1', 'D3'].map((name) => ask({ format, fields, filter: JSON.stringify({ name }) })));
      expect(held).toMatchObject({ status: 200, body: undefined });
      expect(held.buffer.toString('utf8')).toBe(none.buffer.toString('utf8'));
    }
    const ws = await sheet(fields);
    expect(ws.getRow(2).getCell(1).value).toBe(ws.getRow(4).getCell(1).value);
    caller = SYS_CTX;
    expect((await csv(fields))[1], 'control: the record holds a value').not.toEqual(['']);
  });

  it('names the column the caller may read when another of that object is withheld', async () => {
    expect((await ask({ fields: 'site.door_code,site.title' })).body.column).toBe('site.title');
  });

  it('is asked once for each related object, whatever the columns and rows', async () => {
    const exported = asked('canExport');
    expect(await csv('name,account.industry,account.founded,partner.industry,partner.name')).toHaveLength(5);
    expect(exported()).toEqual(['erc_deal', 'erc_account']);
    // A granted export is the whole answer: the read questions are not asked.
    const service = vi.fn();
    const columns = ['x', 'y'].map((field) => ({ name: `a.${field}`, lookup: 'a', field, object: 't' }));
    expect(await judgeRelatedExport(columns, 'deal', async () => null, service, undefined)).toEqual({ empty: new Set() });
    expect(service).not.toHaveBeenCalled();
  });

  it('is not asked when no related column is named, nor again for the exported object itself', async () => {
    const exported = asked('canExport');
    await csv('name,account,site');
    expect(exported()).toEqual(['erc_deal']);
    const { status } = await ask({ fields: 'name,parent_account.industry' }, {}, 'erc_account');
    expect(status).toBe(200);
    expect(exported()).toEqual(['erc_deal', 'erc_account']);
  });

  it('a throw denies the export question', async () => {
    failOnce('canExport', 'erc_account');
    expect(await ask({ fields: 'account.industry' })).toMatchObject({ status: 403, body: { object: 'erc_account' } });
  });

  it('a throw of the read question is a no: the column is empty, though the read serves the value', async () => {
    failOnce('canReadObject', 'erc_site');
    expect((await csv('name,site,site.city'))[1]).toEqual(['D1', 'North Yard', '']);
  });

  it('with no security service registered, every related column is written', async () => {
    const registered = security;
    security = undefined;
    try {
      expect((await csv('site.city'))[1]).toEqual(['Oslo']);
    } finally {
      security = registered;
    }
  });

  it('a service without `canReadObject` answers through `explain`; one that cannot say leaves the column empty', async () => {
    const column = { name: 'a.x', lookup: 'a', field: 'x', object: 't' };
    const refused = { refused: { column, denial: 'no' } };
    const judge = (answers: object) => judgeRelatedExport([column], 'deal', async () => 'no', async () => answers, undefined);
    const explain = (allowed: boolean) => vi.fn(async () => ({ allowed }) as never);
    const yes = explain(true);
    expect(await judge({ explain: yes, getReadableFields: async () => ['x'] })).toEqual(refused);
    expect(yes).toHaveBeenCalledWith({ object: 't', operation: 'read' }, undefined);
    expect(await judge({ explain: explain(false) })).toEqual({ empty: new Set(['a.x']) });
    expect(await judge({})).toEqual({ empty: new Set(['a.x']) });
    // The object is readable, so a refusal gives nothing away: no answer about the field refuses.
    for (const getReadableFields of [undefined, async () => undefined, async () => { throw new Error('store down'); }]) {
      expect(await judge({ canReadObject: async () => true, getReadableFields })).toEqual(refused);
    }
  });
});

describe('[#43831] a related object whose own API settings switch its export off', () => {
  const REQUESTS = [
    ['csv', (fields: string[], filter?: object) => ask({ format: 'csv', fields: fields.join(','), ...(filter && { filter: JSON.stringify(filter) }) }, {}, 'erc_order')],
    ['xlsx', (fields: string[], filter?: object) => ask({ format: 'xlsx', fields: fields.join(','), ...(filter && { filter: JSON.stringify(filter) }) }, {}, 'erc_order')],
    ['json', (fields: string[], filter?: object) => ask({ format: 'json', fields: fields.join(','), ...(filter && { filter: JSON.stringify(filter) }) }, {}, 'erc_order')],
    ['POST', (fields: string[], filter?: object) => post({ format: 'csv', fields, ...(filter && { filter }) }, 'erc_order')],
  ] as const;

  describe.each([
    ['`apiEnabled: false`', 'plan', 404, 'OBJECT_API_DISABLED', 'x1'],
    ['`apiMethods` without the export', 'quote', 405, 'OBJECT_API_METHOD_NOT_ALLOWED', 'Held'],
  ])('%s', (_what, lookup, code, word, lookupCell) => {
    it.each(REQUESTS)('%s: refuses the file before its first byte with the answer of a direct export, column named', async (_format, request) => {
      const own = await ask({}, {}, `erc_${lookup}`);
      expect(own, 'control: the direct export').toMatchObject({ status: code, body: { code: word, object: `erc_${lookup}` } });
      const { status, body, headers, buffer } = await request(['name', 'account.industry', `${lookup}.tier`]);
      expect({ status, body }).toEqual({
        status: code,
        body: { ...own.body, error: `${own.body.error}, so the column "${lookup}.tier" cannot be exported`, column: `${lookup}.tier` },
      });
      expect(headers).not.toHaveProperty('Content-Disposition');
      expect(buffer).toHaveLength(0);
      expect(findData).not.toHaveBeenCalled();
      expect(audited).toEqual([]);
    });

    it.each(REQUESTS)('%s: a caller who may not read the object gets the bytes of an empty value', async (format, request) => {
      const [held, none] = await Promise.all(['O1', 'O2'].map((name) => request([`${lookup}_shut.tier`], { name })));
      expect(held).toMatchObject({ status: 200, body: undefined });
      if (format === 'xlsx') {
        const cells = await Promise.all([held, none].map(async ({ buffer }) =>
          (await loadXlsxWorkbook(buffer)).worksheets[0].getSheetValues()));
        expect(cells[0]).toEqual(cells[1]);
      } else {
        expect(held.buffer.toString('utf8')).toBe(none.buffer.toString('utf8'));
      }
      expect(held.buffer.toString('utf8')).not.toContain('gold');
    });

    // An object that is not on the API is never expanded, so its lookup writes the id it holds.
    it('the lookup itself writes what it always wrote', async () => {
      const { status, buffer } = await ask({ fields: `name,${lookup}` }, {}, 'erc_order');
      expect(status).toBe(200);
      expect(buffer.toString('utf8')).toContain(`O1,${lookupCell}\r\n`);
    });

    it('refuses with no security service registered too, as the direct export does', async () => {
      const registered = security;
      security = undefined;
      try {
        expect(await ask({ fields: `${lookup}.tier` }, {}, 'erc_order')).toMatchObject({ status: code, body: { code: word } });
      } finally {
        security = registered;
      }
    });
  });

  it('is asked once for each related object, and of the exported object alone when no related column is named', async () => {
    const read = vi.spyOn(rest as any, 'loadObjectItem');
    const asked = () => read.mock.calls.splice(0).map(([, , object]) => object);
    try {
      await ask({ fields: 'name,account.industry,account.founded,plan_shut.tier,plan_shut.title' }, {}, 'erc_order');
      expect(asked()).toEqual(['erc_order', 'erc_account', 'erc_plan_shut']);
      await ask({ fields: 'name,account,plan' }, {}, 'erc_order');
      expect(asked()).toEqual(['erc_order']);
      await ask({ fields: 'parent_account.industry' }, {}, 'erc_account');
      expect(asked(), 'the exported object was judged at the door').toEqual(['erc_account']);
    } finally {
      read.mockRestore();
    }
  });
});

describe('[#43831] a dotted name that is no related column is a 400 before anything is written', () => {
  it.each([
    ['an undeclared field', 'account.industri'],
    ['a lookup of several records', 'members.name'],
    ['a user field', 'owner_user.name'],
    ['a lookup at the user object', 'approver.name'],
    ['two relationships', 'account.parent_account.name'],
    ['a path past the related field', 'account.industry.label'],
    ['a related reference', 'account.parent_account'],
    ['the id of the related record', 'account.id'],
    ['a field that is no reference', 'name.length'],
    ['an undeclared lookup', 'acount.industry'],
    ['no field', 'account.'],
  ])('%s: %s', async (_what, name) => {
    const requests = [
      ...['csv', 'xlsx', 'json'].map((format) => () => ask({ format, fields: `name,${name}` })),
      () => post({ format: 'csv', fields: ['name', name] }),
    ];
    for (const request of requests) {
      const { status, body, headers, buffer } = await request();
      expect({ status, code: body?.error?.code }).toEqual({ status: 400, code: 'INVALID_FIELD' });
      expect(body.error.message).toContain(JSON.stringify(name));
      expect(body.error.details, 'the column, for a client to name in its own words').toEqual({ column: name });
      expect(headers).not.toHaveProperty('Content-Disposition');
      expect(buffer).toHaveLength(0);
    }
    expect(findData).not.toHaveBeenCalled();
    expect(audited, 'a refused request is no export').toEqual([]);
  });

  it('the related object the caller may not read answers no more: the refusal is the one sentence for every reason', async () => {
    const sentence = async (name: string) => (await ask({ fields: name })).body.error.message.replace(JSON.stringify(name), 'NAME');
    const answers = new Set(await Promise.all(['vault.nope', 'account.nope', 'members.name', 'owner_user.name'].map(sentence)));
    expect(answers.size).toBe(1);
  });
});

describe('[#43831] the same request in a POST body', () => {
  it.each(['csv', 'json'])('%s: a dotted name in the `fields` list writes the file the GET writes', async (format) => {
    const fields = ['name', 'account.industry'];
    const sent = await post({ format, fields });
    expect(sent).toMatchObject({ status: 200, body: undefined });
    expect(sent.buffer.toString('utf8')).toContain('Technology');
    expect(sent.buffer.toString('utf8')).toBe((await ask({ format, fields: fields.join(',') })).buffer.toString('utf8'));
  });

  it('is refused where the related object may be read but not exported, before its first byte', async () => {
    const { status, body, headers, buffer } = await post({ format: 'csv', fields: ['name', 'site.city'] });
    expect({ status, body }).toMatchObject({ status: 403, body: { code: 'EXPORT_NOT_PERMITTED', object: 'erc_site', column: 'site.city' } });
    expect(headers).not.toHaveProperty('Content-Disposition');
    expect(buffer).toHaveLength(0);
    expect(findData).not.toHaveBeenCalled();
    expect(audited).toEqual([]);
  });
});

describe('[#43831] the read', () => {
  const expandAsked = () => (findData.mock.calls[0][0] as any).query.expand;

  it('asks for the related fields it writes and what names a written lookup, and for no other relation', async () => {
    await csv('name,account.industry,account.founded');
    expect(expandAsked()).toEqual({ account: { object: 'account', fields: ['industry', 'founded'] } });
    findData.mockClear();
    await csv('account,account.industry,members');
    expect(expandAsked()).toEqual({
      account: { object: 'account', fields: ['industry', 'name', 'id'] },
      members: { object: 'members', fields: ['name', 'id'] },
    });
  });

  it('without a related column asks what it always asked, columns named or not', async () => {
    const whole = Object.fromEntries(['account', 'partner', 'vault', 'site', 'ship_to', 'members', 'owner_user', 'approver'].map((r) => [r, { object: r }]));
    for (const query of [{}, { fields: 'name,account' }]) {
      findData.mockClear();
      await ask(query);
      expect(expandAsked()).toMatchObject(whole);
      for (const entry of Object.values(expandAsked())) expect(entry).not.toHaveProperty('fields');
    }
  });

  it('reads a target with no known title whole, since the cell names it by whatever the record carries', async () => {
    const meta = new Map([['a', { name: 'a', type: 'lookup', reference: 't' }]]);
    const plan = await planRelatedColumns(['a', 'a.x'], meta, async () => ({ fields: { x: { type: 'text' } } }));
    expect(plan).toMatchObject({ expand: { a: { object: 'a' } } });
    expect((plan as any).expand.a).not.toHaveProperty('fields');
  });

  it('leaves the ledger the row it always left', async () => {
    await csv('name');
    await csv('name,account.industry');
    expect(audited).toHaveLength(2);
    expect(audited[1]).toEqual(audited[0]);
    expect(audited[1]).toMatchObject({ objectName: 'erc_deal', rowCount: 4, truncated: false, outcome: 'succeeded' });
  });
});

describe('[#43831] the default columns', () => {
  it('hold no related column, in any format', async () => {
    const { buffer } = await ask({ format: 'csv' });
    expect(buffer.toString('utf8').split('\r\n')[0]).not.toContain('›');
    const rows = JSON.parse((await ask({ format: 'json' })).buffer.toString('utf8'));
    expect(Object.keys(rows[0]).filter((key) => key.includes('.'))).toEqual([]);
  });

  it('leave a field declared under a dotted name the object\'s own column', async () => {
    const own = new Map([['a.b', { name: 'a.b', type: 'text' }]]);
    expect(await planRelatedColumns(['a.b'], own, async () => undefined)).toBeUndefined();
  });
});

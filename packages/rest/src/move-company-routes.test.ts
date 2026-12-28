// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// [#44086] The REST face of moving records to another company: the move, its
// preview, and the company a create form starts from.

import { describe, expect, it, vi } from 'vitest';
// The first load of the engine is paid at collection, not inside a test's clock:
// the server under test reaches it through dynamic imports.
import '@objectstack/objectql';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { asksToMoveOwningCompany, recordNotFoundError } from '@objectstack/core';
import { OWNER_FIELD_DEF, OWNING_COMPANY_FIELD_DEF } from '@objectstack/spec/data';
import { RestServer } from './rest-server';

const CALLER = { userId: 'u_manager', tenantId: 'org_1' };
const EAST = 'bu_east';
const SOUTH = 'bu_south';

const owned = { owner_id: OWNER_FIELD_DEF, owning_company_id: OWNING_COMPANY_FIELD_DEF };
const SCHEMAS: Record<string, unknown> = {
  account: { name: 'account', label: 'Account', fields: { name: { type: 'text' }, ...owned } },
  contract: { name: 'contract', label: 'Contract', fields: { account: { type: 'master_detail', reference: 'account' }, ...owned } },
  invoice: { name: 'invoice', label: 'Invoice', fields: { number: { type: 'text', unique: 'company' }, ...owned } },
  setting: { name: 'setting', ownership: 'org', fields: { name: { type: 'text' } } },
};

const transferDenied = () => Object.assign(
  new Error("[Security] Access denied: 'owning_company_id' on 'account' is system-managed"),
  { name: 'PermissionDeniedError', code: 'PERMISSION_DENIED', status: 403 },
);

function mockEngine(refuse: (id: string) => unknown = () => undefined) {
  const tables: Record<string, Record<string, any>[]> = {
    account: [{ id: 'a1', owning_company_id: EAST }, { id: 'a2', owning_company_id: EAST }],
    contract: [{ id: 'c1', account: 'a1', owning_company_id: EAST }],
    invoice: [
      { id: 'i1', number: 'INV-001', owning_company_id: EAST }, { id: 'i2', number: 'INV-002', owning_company_id: EAST },
      { id: 'j1', number: 'INV-001', owning_company_id: SOUTH },
    ],
  };
  const matches = (r: any, where: any) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`mock find: the ${k} combinator is not implemented`);
    if (v !== null && typeof v === 'object') {
      const [[op, operand], ...more] = Object.entries(v as Record<string, any>);
      if (more.length > 0 || (op !== '$in' && op !== '$gt')) throw new Error('mock find: only $in and $gt are implemented');
      return op === '$gt' ? String(r[k]) > operand : operand.includes(r[k]);
    }
    return (r[k] ?? null) === v;
  });
  return {
    tables,
    getSchema: vi.fn((name: string) => SCHEMAS[name]),
    getConfigs: () => SCHEMAS,
    owningCompanyTargets: vi.fn(async () => [{ id: EAST, name: 'East' }, { id: SOUTH, name: 'South' }]),
    defaultOwningCompany: vi.fn(async (): Promise<string | null> => EAST),
    count: vi.fn(async (o: string, q: any) => (tables[o] ?? []).filter((r) => matches(r, q.where)).length),
    find: vi.fn(async (o: string, q: any) => {
      const start = q.offset ?? 0;
      return (tables[o] ?? []).filter((r) => matches(r, q.where)).slice(start, start + (q.limit ?? Infinity));
    }),
    update: vi.fn(async (o: string, data: any, opts: any) => {
      assertEngineUpdateDispatch(data, opts);
      const row = (tables[o] ?? []).find((r) => r.id === opts.where.id);
      if (!row) throw recordNotFoundError(o, String(opts.where.id), opts.context);
      const refusal = refuse(row.id);
      if (refusal) throw refusal;
      Object.assign(row, data);
      return row;
    }),
  };
}

const PATHS = {
  move: '/api/v1/data/:object/move-company',
  preview: '/api/v1/data/:object/move-company/preview',
  default: '/api/v1/data/:object/move-company/default',
  unit: '/api/v1/data/sys_business_unit/company-change/preview',
} as const;

function buildServer(engine: any, opts: { caller?: any; requireAuth?: boolean; security?: unknown } = {}) {
  const server: any = Object.fromEntries(['get', 'post', 'put', 'delete', 'patch', 'use', 'listen', 'close'].map((m) => [m, vi.fn()]));
  const protocol: any = {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
    getMetaTypes: vi.fn().mockResolvedValue([]), getMetaItems: vi.fn().mockResolvedValue([]),
  };
  const rest = new RestServer(
    server, protocol, { api: { requireAuth: opts.requireAuth ?? false } } as any,
    undefined, undefined, undefined, undefined, engine === undefined ? undefined : async () => engine,
  );
  if ('security' in opts) vi.spyOn(rest as any, 'resolveSecurityService').mockResolvedValue(opts.security);
  vi.spyOn(rest as any, 'resolveExecCtx').mockResolvedValue('caller' in opts ? opts.caller : CALLER);
  rest.registerRoutes();
  const routes = rest.getRoutes();
  const call = async (door: keyof typeof PATHS, object: string, body: unknown, query: Record<string, unknown> = {}) => {
    const res: any = { statusCode: 200, body: undefined };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.header = vi.fn(() => res);
    res.end = vi.fn(() => res);
    const route = routes.find((r) => r.method === 'POST' && r.path === PATHS[door])!;
    expect(route, PATHS[door]).toBeTruthy();
    await route.handler({ method: 'POST', params: { object }, headers: {}, query, body } as any, res);
    return res;
  };
  return { call, routes };
}

describe('[#44086] POST /data/:object/move-company', () => {
  it('moves each record as the caller and answers the report', async () => {
    const engine = mockEngine();
    const res = await buildServer(engine).call('move', 'account', { ids: ['a1', 'a2'], companyId: SOUTH, details: ['contract'] });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        object: 'account', field: 'owning_company_id', companyId: SOUTH, updated: 2, unchanged: 0, failed: 0, failures: [],
        moved: [{ id: 'a1', from: EAST }, { id: 'a2', from: EAST }],
        details: [{ object: 'contract', field: 'account', updated: 1, failed: 0, failures: [], remaining: 0 }],
      },
    });
    for (const [, , options] of engine.update.mock.calls) {
      expect(options.context).toBe(CALLER);
      expect(asksToMoveOwningCompany(options)).toBe(true);
    }
  });

  it('a refused record is worded as the /data door words it, and the others move', async () => {
    const engine = mockEngine((id) => (id === 'a1' ? transferDenied() : undefined));
    const res = await buildServer(engine).call('move', 'account', { ids: ['a1', 'a2', 'gone'], companyId: SOUTH });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ updated: 1, failed: 2 });
    expect(res.body.data.failures.map((f: any) => [f.id, f.code])).toEqual([['a1', 'PERMISSION_DENIED'], ['gone', 'RECORD_NOT_FOUND']]);
    expect(engine.tables.account![0]!.owning_company_id).toBe(EAST);
  });

  it("a refused record says the person's own sentence where the refusal carries one", async () => {
    const engine = mockEngine((id) => (id === 'a1' ? Object.assign(transferDenied(), { userMessage: 'You may not move this record.' }) : undefined));
    const res = await buildServer(engine).call('move', 'account', { ids: ['a1', 'a2'], companyId: SOUTH });
    expect(res.body.data.failures).toEqual([{ id: 'a1', code: 'PERMISSION_DENIED', message: 'You may not move this record.' }]);
  });

  it('[#44085] a number the company already has is a 409 of that one record, in the general sentence', async () => {
    const engine = mockEngine((id) => (id === 'i1' ? Object.assign(new Error('UNIQUE constraint failed: index \'uniq_invoice_number\''), { code: 'SQLITE_CONSTRAINT_UNIQUE' }) : undefined));
    const res = await buildServer(engine).call('move', 'invoice', { ids: ['i1', 'i2'], companyId: SOUTH });
    expect(res.body.data).toMatchObject({ updated: 1, failed: 1, moved: [{ id: 'i2' }], failures: [{ id: 'i1', code: 'UNIQUE_VIOLATION' }] });
    // Neither the index nor the other company's record is named.
    expect(res.body.data.failures[0].message).not.toMatch(/uniq_invoice|j1|South/);
  });

  it('goes on with the details an earlier call left behind', async () => {
    const engine = mockEngine();
    engine.tables.account![0]!.owning_company_id = SOUTH;
    const res = await buildServer(engine).call('move', 'account', { ids: ['a1'], companyId: SOUTH, details: ['contract'], from: EAST });
    expect(res.body.data).toMatchObject({ updated: 0, unchanged: 1, details: [{ updated: 1 }] });
  });

  it.each([
    ['no body', undefined],
    ['an unknown key', { ids: ['a1'], companyId: SOUTH, notify: true }],
    ['no ids', { companyId: SOUTH }],
    ['ids that are no strings', { ids: [1], companyId: SOUTH }],
    ['no company', { ids: ['a1'] }],
    ['an empty company', { ids: ['a1'], companyId: '' }],
    ['details that are no list of names', { ids: ['a1'], companyId: SOUTH, details: [{ object: 'contract' }] }],
    ['a `from` that is no company', { ids: ['a1'], companyId: SOUTH, from: 7 }],
    ['a company that is not on offer', { ids: ['a1'], companyId: 'bu_group' }],
  ])('refuses %s with 400 and writes nothing', async (_name, body) => {
    const engine = mockEngine();
    const res = await buildServer(engine).call('move', 'account', body);
    expect([res.statusCode, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    expect(engine.update).not.toHaveBeenCalled();
  });

  it('refuses a query parameter, an unknown object, and an object whose records have no company', async () => {
    const { call } = buildServer(mockEngine());
    const body = { ids: ['a1'], companyId: SOUTH };
    expect((await call('move', 'account', body, { dryRun: '1' })).statusCode).toBe(400);
    expect((await call('move', 'nope', body)).body.error.code).toBe('OBJECT_NOT_FOUND');
    expect((await call('move', 'setting', body)).body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('[#44086] POST /data/:object/move-company/preview', () => {
  it('answers what would change and changes nothing', async () => {
    const engine = mockEngine();
    const res = await buildServer(engine).call('preview', 'account', { ids: ['a1', 'a2'] });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual({
      object: 'account',
      companies: [{ id: EAST, name: 'East' }, { id: SOUTH, name: 'South' }],
      records: [{ companyId: EAST, count: 2 }],
      unavailable: 0,
      details: [{
        object: 'contract', label: 'Contract', field: 'account',
        byCompany: [{ companyId: EAST, count: 1 }], none: 0, other: 0, below: [],
      }],
    });
    expect(engine.update).not.toHaveBeenCalled();
  });

  it('refuses a key it does not know, and a company that is none or not on offer', async () => {
    const { call } = buildServer(mockEngine());
    for (const more of [{ details: ['contract'] }, { companyId: '' }, { companyId: null }, { companyId: 'bu_group' }]) {
      const res = await call('preview', 'account', { ids: ['a1'], ...more });
      expect([res.statusCode, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    }
  });

  it('[#44085] with the company, names the records whose number that company already has', async () => {
    const { call } = buildServer(mockEngine());
    const body = { ids: ['i1', 'i2'], companyId: SOUTH };
    expect((await call('preview', 'invoice', body)).body.data.duplicates).toEqual(['i1']);
    expect('duplicates' in (await call('preview', 'invoice', { ids: body.ids })).body.data).toBe(false);
  });

  it('[#44085] names them to a holder of the transfer grant only, and to nobody where the grants cannot be read', async () => {
    const ask = async (grants: () => Promise<unknown>) => {
      const security = { getEffectiveObjectPermissions: vi.fn(grants) };
      const res = await buildServer(mockEngine(), { security }).call('preview', 'invoice', { ids: ['i1'], companyId: SOUTH });
      expect(res.statusCode).toBe(200);
      expect(security.getEffectiveObjectPermissions).toHaveBeenCalledWith(CALLER);
      return res.body.data.duplicates;
    };
    const edit = { allowRead: true, allowEdit: true };
    expect(await ask(async () => ({ invoice: { ...edit, allowTransfer: true } }))).toEqual(['i1']);
    expect(await ask(async () => ({ invoice: { modifyAllRecords: true } }))).toEqual(['i1']);
    for (const grants of [{ invoice: edit }, {}, { account: { ...edit, allowTransfer: true } }]) {
      expect(await ask(async () => grants)).toBeUndefined();
    }
    expect(await ask(async () => { throw new Error('store'); })).toBeUndefined();

    const older = await buildServer(mockEngine(), { security: {} }).call('preview', 'invoice', { ids: ['i1'], companyId: SOUTH });
    expect(older.body.data.duplicates).toBeUndefined();
  });

  it('[#44085] names none on a delegated call: the move asks the person behind it too', async () => {
    const security = { getEffectiveObjectPermissions: vi.fn(async () => ({ invoice: { modifyAllRecords: true } })) };
    const engine = mockEngine();
    const caller = { ...CALLER, onBehalfOf: { userId: 'u_other' } };
    const res = await buildServer(engine, { security, caller }).call('preview', 'invoice', { ids: ['i1'], companyId: SOUTH });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ records: [{ companyId: EAST, count: 1 }] });
    expect('duplicates' in res.body.data).toBe(false);
    expect(engine.find.mock.calls.filter(([, q]) => q.context?.isSystem === true)).toEqual([]);
  });

  it('[#44085] answers a guest nothing, whatever it is granted: 401 before any read', async () => {
    const security = { getEffectiveObjectPermissions: vi.fn(async () => ({ invoice: { modifyAllRecords: true } })) };
    const engine = mockEngine();
    const caller = { principalKind: 'guest', positions: ['guest'], tenantId: 'org_1' };
    const res = await buildServer(engine, { security, caller }).call('preview', 'invoice', { ids: ['i1'], companyId: SOUTH });
    expect(res.statusCode).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('i1');
    expect(engine.find).not.toHaveBeenCalled();
  });
});

describe('[#44086] POST /data/:object/move-company/default', () => {
  it('answers the company the create would be given, and the ones to choose from', async () => {
    const engine = mockEngine();
    const res = await buildServer(engine).call('default', 'contract', { record: { account: 'a1' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual({ companyId: EAST, companies: [{ id: EAST, name: 'East' }, { id: SOUTH, name: 'South' }] });
    expect(engine.defaultOwningCompany).toHaveBeenCalledWith('contract', { account: 'a1' }, CALLER);
  });

  it('answers for the organization the form names where the caller\'s context names none, the list included', async () => {
    const engine = mockEngine();
    const nowhere = { userId: 'u_manager' };
    await buildServer(engine, { caller: nowhere }).call('default', 'account', { record: { organization_id: 'org_1' } });
    expect(engine.owningCompanyTargets).toHaveBeenCalledWith('account', { organizationId: 'org_1', context: nowhere });
  });

  it('asks whether the caller may create such a record, and names no company where they may not read the column', async () => {
    const security = (creates: () => Promise<boolean>, fields: string[] | undefined) =>
      ({ canWriteObject: vi.fn(creates), getReadableFields: vi.fn(async () => fields) });
    const all = ['id', 'name', 'owning_company_id'];
    const ask = async (service: ReturnType<typeof security>) => {
      const engine = mockEngine();
      const res = await buildServer(engine, { security: service }).call('default', 'account', { record: {} });
      return { res, engine };
    };
    const allowed = security(async () => true, all);
    expect((await ask(allowed)).res.body.data.companyId).toBe(EAST);
    expect(allowed.canWriteObject).toHaveBeenCalledWith('account', 'insert', CALLER);

    for (const refused of [security(async () => false, all), security(async () => { throw new Error('store'); }, all)]) {
      const { res, engine } = await ask(refused);
      expect([res.statusCode, res.body.error.code]).toEqual([403, 'PERMISSION_DENIED']);
      expect(engine.defaultOwningCompany).not.toHaveBeenCalled();
    }
    for (const fields of [['id', 'name'], undefined]) {
      const { res, engine } = await ask(security(async () => true, fields));
      expect(res.body.data.companyId).toBeNull();
      expect(engine.defaultOwningCompany).not.toHaveBeenCalled();
    }
  });

  it('answers none where the create would be given none, and an empty form is a record too', async () => {
    const engine = mockEngine();
    engine.defaultOwningCompany.mockResolvedValueOnce(null);
    const res = await buildServer(engine).call('default', 'account', { record: {} });
    expect(res.body.data.companyId).toBeNull();
  });

  it('[#46272] names the company the record gets where the caller could not choose it', async () => {
    const engine = mockEngine();
    engine.defaultOwningCompany.mockResolvedValue('bu_hk');
    Object.assign(engine.tables, { sys_business_unit: [{ id: 'bu_hk', name: 'Hong Kong' }] });
    const ask = async () => (await buildServer(engine).call('default', 'account', { record: {} })).body.data;
    expect(await ask()).toMatchObject({ companyId: 'bu_hk', companyName: 'Hong Kong' });
    // One they cannot read stays an id.
    Object.assign(engine.tables, { sys_business_unit: [] });
    expect(await ask()).not.toHaveProperty('companyName');
  });

  it('[#46272] says that the caller belongs to no company, where there are several and none can be told', async () => {
    const engine = mockEngine();
    engine.defaultOwningCompany.mockResolvedValue(null);
    engine.getSchema.mockImplementation((name) => SCHEMAS[name] ?? { name, fields: {} });
    const unit = (id: string) => ({ id, name: id, kind: 'company', parent_business_unit_id: null, organization_id: 'org_1', active: true });
    const ask = async (units: unknown[], members: unknown[] = []) => {
      Object.assign(engine.tables, { sys_business_unit: units, sys_business_unit_member: members });
      return (await buildServer(engine).call('default', 'account', { record: {} })).body.data;
    };
    expect(await ask([unit(EAST), unit(SOUTH)])).toMatchObject({ companyId: null, noOwnCompany: true });
    expect(await ask([unit(EAST), unit(SOUTH)], [{ user_id: 'u_manager', business_unit_id: EAST, organization_id: 'org_1' }])).not.toHaveProperty('noOwnCompany');
    expect(await ask([unit(EAST)])).not.toHaveProperty('noOwnCompany');

    // One whose positions cover some companies on the object chooses, though they belong to none.
    const nameableOwningCompanies = vi.fn(async (_object: string, _options: unknown) => ({ every: false }));
    Object.assign(engine, { nameableOwningCompanies });
    expect(await ask([unit(EAST), unit(SOUTH)])).not.toHaveProperty('noOwnCompany');
    expect(nameableOwningCompanies.mock.calls[0]).toEqual(['account', { context: CALLER }]);
    nameableOwningCompanies.mockResolvedValue({ every: true });
    expect(await ask([unit(EAST), unit(SOUTH)])).toMatchObject({ noOwnCompany: true });
  });

  it.each([[undefined], [{}], [{ record: [] }], [{ record: {}, ids: [] }]])('refuses %j', async (body) => {
    expect((await buildServer(mockEngine()).call('default', 'account', body)).statusCode).toBe(400);
  });
});

describe('[#44086] every door', () => {
  const BODIES = { move: { ids: ['a1'], companyId: SOUTH }, preview: { ids: ['a1'] }, default: { record: {} } } as const;
  it.each(Object.keys(BODIES) as Array<keyof typeof BODIES>)('%s: refuses an anonymous caller, and answers 501 without an engine', async (door) => {
    const engine = mockEngine();
    const anonymous = await buildServer(engine, { caller: undefined, requireAuth: true }).call(door, 'account', BODIES[door]);
    expect(anonymous.statusCode).toBe(401);
    expect(engine.find).not.toHaveBeenCalled();
    expect((await buildServer(undefined).call(door, 'account', BODIES[door])).statusCode).toBe(501);
  });

  it('registers before the greedy CRUD matchers', () => {
    const { routes } = buildServer(mockEngine());
    const crud = routes.findIndex((r) => r.path === '/api/v1/data/:object/:id');
    for (const path of Object.values(PATHS)) {
      const at = routes.findIndex((r) => r.path === path);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(crud === -1 || at < crud).toBe(true);
    }
  });
});

describe('[#44086] POST /data/sys_business_unit/company-change/preview', () => {
  const unit = (id: string, kind: string, parent: string | null) => ({ id, name: id, kind, parent_business_unit_id: parent, organization_id: 'org_1' });
  const withUnits = () => {
    const engine = mockEngine();
    Object.assign(engine.tables, {
      sys_business_unit: [unit('group', 'company', null), unit(EAST, 'company', 'group'), unit(SOUTH, 'company', 'group')],
      sys_user: [{ id: 'u1', primary_business_unit_id: EAST }],
    });
    return engine;
  };

  it('answers what the change would do, and writes nothing', async () => {
    const engine = withUnits();
    const res = await buildServer(engine).call('unit', 'sys_business_unit', { changes: [{ unitId: EAST, kind: 'department' }] });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.groups).toEqual([{
      reason: 'unit', from: { id: EAST, name: EAST }, to: null, people: 1,
      objects: [
        { object: 'account', label: 'Account', count: 2, along: [] }, { object: 'contract', label: 'Contract', count: 1, along: [] },
        { object: 'invoice', label: 'Invoice', count: 2, along: [] },
      ],
    }]);
    expect(res.body.data.companies).toEqual([{ id: SOUTH, name: SOUTH }]);
    expect(engine.update).not.toHaveBeenCalled();
    for (const [, query] of [...engine.find.mock.calls, ...engine.count.mock.calls]) expect(query.context).toBe(CALLER);
  });

  it.each([
    ['no list', {}],
    ['an empty list', { changes: [] }],
    ['a change that is no object', { changes: ['x'] }],
    ['a change without a unit', { changes: [{ kind: 'company' }] }],
    ['a unit that does not exist yet', { changes: [{ unitId: null, kind: 'company' }] }],
    ['an unknown member', { changes: [{ unitId: EAST, name: 'x' }] }],
    ['a kind that is no text', { changes: [{ unitId: EAST, kind: 3 }] }],
    ['a parent that is no id', { changes: [{ unitId: EAST, parentId: 3 }] }],
    ['a unit nobody can see', { changes: [{ unitId: 'gone', kind: 'company' }] }],
    ['an unknown key', { changes: [{ unitId: EAST, kind: 'company' }], ids: [] }],
  ])('refuses %s', async (_name, body) => {
    const res = await buildServer(withUnits()).call('unit', 'sys_business_unit', body);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses a caller who is not signed in where the deployment asks for one', async () => {
    const res = await buildServer(withUnits(), { caller: undefined, requireAuth: true }).call('unit', 'sys_business_unit', { changes: [{ unitId: EAST, kind: 'team' }] });
    expect(res.statusCode).toBe(401);
  });
});

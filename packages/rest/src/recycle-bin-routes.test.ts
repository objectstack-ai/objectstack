// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// [#30237 PR 5, ADR-0148] The recycle bin's REST doors under `{data}/:object/recycle-bin`.

import { describe, it, expect, vi } from 'vitest';
// Pays `@objectstack/objectql`'s first load at collection, never inside a clocked case
// (the route modules import it lazily).
import '@objectstack/objectql';
import { RestServer } from './rest-server';

function mockServer() {
  return {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
    use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
}
function mockProtocol() {
  return { getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }), getMetaTypes: vi.fn().mockResolvedValue([]), getMetaItems: vi.fn().mockResolvedValue([]) };
}
function mockRes() {
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn((b: any) => { res.body = b; return res; });
  res.end = vi.fn(() => res);
  return res;
}

const CALLER = { userId: 'u_admin', tenantId: 'org_1' };

const ENTRY = {
  id: 'e1',
  object: 'account',
  recordId: 'a1',
  recordCount: 2,
  snapshot: {
    rows: [
      { object: 'account', id: 'a1', values: { id: 'a1', name: 'Acme', revenue: 900, ssn: '123-45-6789' } },
      { object: 'contact', id: 'c1', values: { id: 'c1', name: 'Ann', phone: '555' } },
    ],
    clearedReferences: [{ object: 'deal', id: 'd1', field: 'account', value: 'a1' }],
  },
  deletedBy: 'u_bob',
  deletedAt: '2026-11-03T00:00:00.000Z',
  retentionDays: 30,
  purgeAfter: '2026-12-03T00:00:00.000Z',
};

/** The slice of the engine the doors call. */
function mockEngine() {
  return {
    listRecycleBin: vi.fn(async (object: string) => ({ object, entries: [ENTRY], hasMore: true })),
    restore: vi.fn(async (entryId: string, opts: any) => ({
      entryId, object: opts.object, recordId: 'a1', rows: [{ object: 'account', id: 'a1' }], relinked: 0,
    })),
    purge: vi.fn(async () => true),
    empty: vi.fn(async () => 3),
    getSchema: vi.fn((object: string) => (object === 'account'
      ? { fields: { name: {}, revenue: {}, ssn: { maskingRule: { type: 'partial' } } } }
      : { fields: { name: {}, phone: {} } })),
  };
}

function buildServer(engine: any, opts: { caller?: any; security?: any; objects?: Record<string, any> } = {}) {
  const rest = new RestServer(
    mockServer() as any, mockProtocol() as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined,
    engine === undefined ? undefined : async () => engine,
  );
  vi.spyOn(rest as any, 'resolveExecCtx').mockResolvedValue(opts.caller === undefined ? CALLER : opts.caller);
  vi.spyOn(rest as any, 'resolveSecurityService').mockResolvedValue(opts.security);
  const loadObjectItem = vi.spyOn(rest as any, 'loadObjectItem').mockImplementation(async (...a: any[]) => {
    const item = opts.objects?.[a[2]];
    if (item instanceof Error) throw item;
    return item;
  });
  rest.registerRoutes();
  const routes = rest.getRoutes();
  const find = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)!;
  return {
    routes,
    loadObjectItem,
    list: find('GET', '/api/v1/data/:object/recycle-bin'),
    empty: find('DELETE', '/api/v1/data/:object/recycle-bin'),
    restore: find('POST', '/api/v1/data/:object/recycle-bin/:entryId/restore'),
    purge: find('DELETE', '/api/v1/data/:object/recycle-bin/:entryId'),
  };
}

const call = async (route: any, req: { params: any; query?: any }) => {
  const res = mockRes();
  await route.handler({ headers: {}, query: {}, ...req } as any, res);
  return res;
};

describe('[#30237] the recycle-bin doors are mounted before the greedy CRUD routes', () => {
  it('registers GET / DELETE {data}/:object/recycle-bin ahead of GET / DELETE {data}/:object/:id', () => {
    const { routes } = buildServer(mockEngine());
    const at = (method: string, path: string) => routes.findIndex((r) => r.method === method && r.path === path);
    expect(at('GET', '/api/v1/data/:object/recycle-bin')).toBeGreaterThanOrEqual(0);
    expect(at('GET', '/api/v1/data/:object/recycle-bin')).toBeLessThan(at('GET', '/api/v1/data/:object/:id'));
    expect(at('DELETE', '/api/v1/data/:object/recycle-bin')).toBeLessThan(at('DELETE', '/api/v1/data/:object/:id'));
  });
});

describe('[#30237] GET {data}/:object/recycle-bin', () => {
  it("lists the object's entries as the caller, with each row's values cut to the fields it may query on", async () => {
    const engine = mockEngine();
    const security = {
      canReadObject: vi.fn(async () => true),
      getQueryableFields: vi.fn(async (object: string) => (object === 'account' ? ['id', 'name'] : ['id', 'name', 'phone'])),
    };
    const { list } = buildServer(engine, { security });
    const res = await call(list, { params: { object: 'account' }, query: { limit: '10', offset: '20' } });

    expect(res.statusCode).toBe(200);
    expect(engine.listRecycleBin).toHaveBeenCalledWith('account', { context: CALLER, limit: 10, offset: 20 });
    expect(res.body).toEqual({
      success: true,
      data: {
        object: 'account',
        hasMore: true,
        entries: [{
          id: 'e1',
          object: 'account',
          recordId: 'a1',
          recordCount: 2,
          deletedBy: 'u_bob',
          deletedAt: '2026-11-03T00:00:00.000Z',
          retentionDays: 30,
          purgeAfter: '2026-12-03T00:00:00.000Z',
          rows: [
            { object: 'account', id: 'a1', values: { id: 'a1', name: 'Acme' } },
            { object: 'contact', id: 'c1', values: { id: 'c1', name: 'Ann', phone: '555' } },
          ],
        }],
      },
    });
    expect(security.getQueryableFields).toHaveBeenCalledTimes(2);
  });

  it("with only a read projection, withholds every field that declares a maskingRule", async () => {
    const engine = mockEngine();
    const security = { canReadObject: vi.fn(async () => true), getReadableFields: vi.fn(async () => ['id', 'name', 'revenue', 'ssn', 'phone']) };
    const { list } = buildServer(engine, { security });
    const res = await call(list, { params: { object: 'account' } });
    expect(res.body.data.entries[0].rows[0].values).toEqual({ id: 'a1', name: 'Acme', revenue: 900 });
  });

  it('keeps only the id of a row whose object the security service gives no answer for', async () => {
    const engine = mockEngine();
    const security = { canReadObject: vi.fn(async () => true), getQueryableFields: vi.fn(async (object: string) => (object === 'account' ? undefined : ['id', 'name'])) };
    const { list } = buildServer(engine, { security });
    const res = await call(list, { params: { object: 'account' } });
    expect(res.body.data.entries[0].rows).toEqual([
      { object: 'account', id: 'a1', values: { id: 'a1' } },
      { object: 'contact', id: 'c1', values: { id: 'c1', name: 'Ann' } },
    ]);
  });

  it('serves the values as the engine answered them where no security service is registered', async () => {
    const { list } = buildServer(mockEngine());
    const res = await call(list, { params: { object: 'account' } });
    expect(res.body.data.entries[0].rows[0].values).toEqual({ id: 'a1', name: 'Acme', revenue: 900, ssn: '123-45-6789' });
  });

  it('does not serve the references the delete cleared', async () => {
    const { list } = buildServer(mockEngine());
    const res = await call(list, { params: { object: 'account' } });
    expect(res.body.data.entries[0]).not.toHaveProperty('clearedReferences');
    expect(res.body.data.entries[0]).not.toHaveProperty('snapshot');
  });

  it.each<[Record<string, unknown>, string]>([
    [{ object: 'account' }, 'an unknown parameter'],
    [{ limit: ['1', '2'] }, 'a repeated parameter'],
  ])('refuses %j (%s), 400, and lists nothing', async (query) => {
    const engine = mockEngine();
    const { list } = buildServer(engine);
    const res = await call(list, { params: { object: 'account' }, query });
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(engine.listRecycleBin).not.toHaveBeenCalled();
  });

  it.each<[Record<string, string>, string, string]>([
    [{ limit: 'ten' }, 'limit', 'a limit that is not a number'],
    [{ limit: '1.5' }, 'limit', 'a limit that is not whole'],
    [{ limit: '0' }, 'limit', 'a limit under 1'],
    [{ limit: '201' }, 'limit', 'a limit over 200'],
    [{ limit: '' }, 'limit', 'an empty limit'],
    [{ offset: '-1' }, 'offset', 'a negative offset'],
  ])('refuses %j through its declaration (%s), 400 naming the parameter, and lists nothing', async (query, param) => {
    const engine = mockEngine();
    const { list } = buildServer(engine);
    const res = await call(list, { params: { object: 'account' }, query });
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body.error)).toContain(`"field":"${param}"`);
    expect(engine.listRecycleBin).not.toHaveBeenCalled();
  });

  it("answers the engine's 403 for a caller that does not manage the object's bin", async () => {
    const engine = mockEngine();
    engine.listRecycleBin.mockRejectedValueOnce(Object.assign(new Error('Listing the recycle bin of this object needs the recycle-bin manager permission on it.'), {
      code: 'PERMISSION_DENIED', status: 403, httpStatus: 403, object: 'account',
    }));
    const { list } = buildServer(engine);
    const res = await call(list, { params: { object: 'account' } });
    expect(res.statusCode).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toMatchObject({ code: 'PERMISSION_DENIED', details: { object: 'account' } });
  });

  it('an anonymous caller is refused before anything is listed', async () => {
    const engine = mockEngine();
    const { list } = buildServer(engine, { caller: null });
    const res = await call(list, { params: { object: 'account' } });
    expect(res.statusCode).toBe(401);
    expect(engine.listRecycleBin).not.toHaveBeenCalled();
  });

  it('answers 405 for an object whose API exposes no operation, and lists nothing', async () => {
    const engine = mockEngine();
    const { list } = buildServer(engine, { objects: { account: { name: 'account', enable: { apiMethods: [] } } } });
    const res = await call(list, { params: { object: 'account' } });
    expect(res.statusCode).toBe(405);
    expect(engine.listRecycleBin).not.toHaveBeenCalled();
  });

  it('answers 501 when the engine has no recycle bin', async () => {
    const { list } = buildServer({ find: vi.fn() });
    const res = await call(list, { params: { object: 'account' } });
    expect(res.statusCode).toBe(501);
    expect(res.body.error.code).toBe('NOT_IMPLEMENTED');
  });
});

describe('a row inside an entry is served by its own object: values only where its API exposes `get`, to a caller who may read it by a grant', () => {
  /** A second entry with rows of the same two objects, so one request judges each object over several rows. */
  const SECOND = {
    ...ENTRY, id: 'e2', recordId: 'a2',
    snapshot: {
      rows: [
        { object: 'account', id: 'a2', values: { id: 'a2', name: 'Bolt', revenue: 1 } },
        { object: 'contact', id: 'c2', values: { id: 'c2', name: 'Ben', phone: '556' } },
      ],
      clearedReferences: [],
    },
  };
  const fields = { getQueryableFields: async (object: string) => (object === 'account' ? ['id', 'name'] : ['id', 'name', 'phone']) };
  const MASTERS = [{ id: 'a1', name: 'Acme' }, { id: 'a2', name: 'Bolt' }];
  const DETAILS = [{ id: 'c1', name: 'Ann', phone: '555' }, { id: 'c2', name: 'Ben', phone: '556' }];
  const IDS = [{ id: 'c1' }, { id: 'c2' }];
  const MASTER_IDS = [{ id: 'a1' }, { id: 'a2' }];
  /** The question the door asks `canReadObject`: no row scope is applied to a snapshot. */
  const BY_GRANT = { byGrant: true };

  /**
   * Both listings' answers, each as the masters' values and the details' values.
   * `objects` is the metadata by name; `loads` collects the names each request loads.
   */
  const served = async (security: any, caller?: any, objects?: Record<string, any>, loads?: string[][]) => {
    const engine: any = mockEngine();
    engine.listRecycleBin.mockResolvedValue({ object: 'account', entries: [ENTRY, SECOND], hasMore: false });
    engine.listRecycleBinOverview = vi.fn(async () => ({ counts: [{ object: 'account', count: 2 }], entries: [ENTRY, SECOND], hasMore: false }));
    const { list, routes, loadObjectItem } = buildServer(engine, { security, caller, objects });
    const overview = routes.find((r) => r.method === 'GET' && r.path === '/api/v1/data/recycle-bin')!;
    const out = [];
    for (const [door, params] of [[list, { object: 'account' }], [overview, {}]] as const) {
      loadObjectItem.mockClear();
      const res = await call(door, { params });
      loads?.push(loadObjectItem.mock.calls.map((a: any[]) => a[2]));
      expect(res.statusCode).toBe(200);
      const rows = res.body.data.entries.flatMap((e: any) => e.rows);
      expect(rows.map((r: any) => [r.object, r.id])).toEqual([['account', 'a1'], ['contact', 'c1'], ['account', 'a2'], ['contact', 'c2']]);
      out.push({
        masters: rows.filter((r: any) => r.object === 'account').map((r: any) => r.values),
        details: rows.filter((r: any) => r.object === 'contact').map((r: any) => r.values),
      });
    }
    expect(out[1]).toEqual(out[0]);
    return out[0];
  };
  const about = (answer: (object: string) => unknown) => async (object: string) => (object === 'account' ? true : answer(object)) as boolean;

  it.each<[string, () => unknown]>([
    ['no', () => false],
    ['absent', () => undefined],
    ['something other than a plain yes', () => 'yes'],
    ['a throw', () => { throw new Error('grants store down'); }],
  ])('keeps the id alone of a detail row when the answer about its object is %s', async (_label, answer) => {
    expect(await served({ ...fields, canReadObject: about(answer) })).toEqual({ masters: MASTERS, details: IDS });
  });

  it('serves the queryable fields of a detail row whose object the caller may read by a grant, asking once per object per request', async () => {
    const security = { canReadObject: vi.fn(about(() => true)), explain: vi.fn(), getQueryableFields: vi.fn(fields.getQueryableFields) };
    expect(await served(security)).toEqual({ masters: MASTERS, details: DETAILS });
    // Two requests, each with two rows of each object.
    expect(security.canReadObject.mock.calls).toEqual([
      ['account', CALLER, BY_GRANT], ['contact', CALLER, BY_GRANT], ['account', CALLER, BY_GRANT], ['contact', CALLER, BY_GRANT],
    ]);
    expect(security.getQueryableFields).toHaveBeenCalledTimes(4);
    expect(security.explain).not.toHaveBeenCalled();
  });

  it('keeps the id alone of a detail row whose object the caller is admitted to without a grant', async () => {
    const reads = (granted: boolean) => ({
      ...fields,
      canReadObject: async (object: string, _context: unknown, question?: { byGrant?: boolean }) =>
        object === 'account' || granted || question?.byGrant !== true,
    });
    expect(await served(reads(false))).toEqual({ masters: MASTERS, details: IDS });
    // CONTROL: the same service about a caller who holds the grant.
    expect(await served(reads(true))).toEqual({ masters: MASTERS, details: DETAILS });
  });

  it('keeps the id alone of every row where the service has no `canReadObject`: an `explain` yes does not answer the by-grant question', async () => {
    const explain = vi.fn(async () => ({ allowed: true }));
    expect(await served({ ...fields, explain })).toEqual({ masters: MASTER_IDS, details: IDS });
    expect(explain).not.toHaveBeenCalled();
    expect(await served(fields)).toEqual({ masters: MASTER_IDS, details: IDS });
  });

  it('serves every value where no security service is registered', async () => {
    expect(await served(undefined)).toEqual({
      masters: [{ id: 'a1', name: 'Acme', revenue: 900, ssn: '123-45-6789' }, { id: 'a2', name: 'Bolt', revenue: 1 }],
      details: DETAILS,
    });
  });

  it('serves the system, whom the service answers yes about every object', async () => {
    const canReadObject = async (_object: string, context: any) => context?.isSystem === true;
    expect(await served({ ...fields, canReadObject }, { isSystem: true })).toEqual({ masters: MASTERS, details: DETAILS });
    // CONTROL: the same service about a caller.
    expect(await served({ ...fields, canReadObject })).toEqual({ masters: [{ id: 'a1' }, { id: 'a2' }], details: IDS });
  });

  describe("and by its own object's API exposure, judged as `get`", () => {
    const contact = (enable: unknown) => ({ contact: { name: 'contact', enable } });
    /** The masters' values where no security service is registered. */
    const STORED_MASTERS = [{ id: 'a1', name: 'Acme', revenue: 900, ssn: '123-45-6789' }, { id: 'a2', name: 'Bolt', revenue: 1 }];

    it.each<[string, Record<string, any>]>([
      ['is closed', contact({ apiEnabled: false })],
      ['has `apiMethods` that leave out `get`', contact({ apiMethods: ['list', 'create', 'update', 'delete'] })],
      ['cannot be read off its metadata', { contact: new Error('metadata read failed') }],
    ])('keeps the id alone of a detail row whose object\'s API %s, whoever may read the object', async (_label, objects) => {
      const security = { canReadObject: vi.fn(async () => true), getQueryableFields: vi.fn(fields.getQueryableFields) };
      expect(await served(security, undefined, objects)).toEqual({ masters: MASTERS, details: IDS });
      // The exposure is asked first: the service is asked about the master alone.
      expect(security.canReadObject.mock.calls).toEqual([['account', CALLER, BY_GRANT], ['account', CALLER, BY_GRANT]]);
      expect(security.getQueryableFields).toHaveBeenCalledTimes(2);
      // The system, and a deployment with no security service.
      expect(await served(security, { isSystem: true }, objects)).toEqual({ masters: MASTERS, details: IDS });
      expect(await served(undefined, undefined, objects)).toEqual({ masters: STORED_MASTERS, details: IDS });
    });

    it('serves the queryable fields of a detail row whose object exposes `get`, and still asks who may read it', async () => {
      const exposed = contact({ apiMethods: ['get'] });
      expect(await served({ ...fields, canReadObject: async () => true }, undefined, exposed)).toEqual({ masters: MASTERS, details: DETAILS });
      expect(await served({ ...fields, canReadObject: about(() => false) }, undefined, exposed)).toEqual({ masters: MASTERS, details: IDS });
      expect(await served(undefined, undefined, exposed)).toEqual({ masters: STORED_MASTERS, details: DETAILS });
    });

    it("judges the entry's own object as `restore`: `apiMethods` that expose `delete` and leave out `get` serve its values", async () => {
      const objects = { account: { name: 'account', enable: { apiMethods: ['list', 'delete'] } } };
      expect(await served({ ...fields, canReadObject: async () => true }, undefined, objects)).toEqual({ masters: MASTERS, details: DETAILS });
    });

    it('judges an object that heads one entry and is a detail in another by its place in each', async () => {
      const own = { ...ENTRY, id: 'e3', object: 'contact', recordId: 'c3', snapshot: { rows: [{ object: 'contact', id: 'c3', values: { id: 'c3', name: 'Cy' } }] } };
      const engine: any = mockEngine();
      engine.listRecycleBinOverview = vi.fn(async () => ({ counts: [], entries: [own, ENTRY, { ...own, id: 'e4' }], hasMore: false }));
      const { routes } = buildServer(engine, {
        security: { ...fields, canReadObject: async () => true }, objects: contact({ apiMethods: ['list', 'delete'] }),
      });
      const res = await call(routes.find((r) => r.method === 'GET' && r.path === '/api/v1/data/recycle-bin')!, { params: {} });
      expect(res.body.data.entries.map((e: any) => e.rows.map((r: any) => r.values))).toEqual([
        [{ id: 'c3', name: 'Cy' }], [MASTERS[0], { id: 'c1' }], [{ id: 'c3', name: 'Cy' }],
      ]);
    });

    it('loads the metadata of each object once per request', async () => {
      const loads: string[][] = [];
      await served({ ...fields, canReadObject: async () => true }, undefined, contact({ apiMethods: ['get'] }), loads);
      // The per-object listing's own gate loads the master; two rows of the detail load it once.
      expect(loads).toEqual([['account', 'contact'], ['contact']]);
    });
  });
});

describe('[#30237] DELETE {data}/:object/recycle-bin (empty)', () => {
  it('empties the object as the caller and answers how many entries went', async () => {
    const engine = mockEngine();
    const { empty } = buildServer(engine);
    const res = await call(empty, { params: { object: 'account' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, data: { object: 'account', removed: 3 } });
    expect(engine.empty).toHaveBeenCalledWith('account', { context: CALLER });
  });

  it('refuses any query parameter, 400, and empties nothing', async () => {
    const engine = mockEngine();
    const { empty } = buildServer(engine);
    const res = await call(empty, { params: { object: 'account' }, query: { all: 'true' } });
    expect(res.statusCode).toBe(400);
    expect(engine.empty).not.toHaveBeenCalled();
  });

  it("answers the security layer's 403 refusal of the `purge` verb at its own status", async () => {
    const engine = mockEngine();
    engine.empty.mockRejectedValueOnce(Object.assign(new Error("[Security] Access denied: purge on 'account'"), { code: 'PERMISSION_DENIED', status: 403 }));
    const { empty } = buildServer(engine);
    const res = await call(empty, { params: { object: 'account' } });
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('PERMISSION_DENIED');
  });
});

describe('[#30237] POST {data}/:object/recycle-bin/:entryId/restore', () => {
  it('restores the entry under the addressed object, as the caller, and answers what came back', async () => {
    const engine = mockEngine();
    const { restore } = buildServer(engine);
    const res = await call(restore, { params: { object: 'account', entryId: 'e1' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { entryId: 'e1', object: 'account', recordId: 'a1', rows: [{ object: 'account', id: 'a1' }], relinked: 0 },
    });
    expect(engine.restore).toHaveBeenCalledWith('e1', { context: CALLER, object: 'account' });
  });

  it('answers a receipt, never a record body: a member the report carries beyond its five is not served (#8497)', async () => {
    const engine = mockEngine();
    engine.restore.mockResolvedValueOnce({
      entryId: 'e1', object: 'account', recordId: 'a1', relinked: 0,
      rows: [{ object: 'account', id: 'a1', values: { ssn: '123-45-6789' } }],
      record: { id: 'a1', ssn: '123-45-6789' },
    } as any);
    const { restore } = buildServer(engine);
    const res = await call(restore, { params: { object: 'account', entryId: 'e1' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual({ entryId: 'e1', object: 'account', recordId: 'a1', rows: [{ object: 'account', id: 'a1' }], relinked: 0 });
    expect(JSON.stringify(res.body)).not.toContain('123-45-6789');
  });

  it('[#47088] names the references that came back empty, and only their object, id and field', async () => {
    const engine = mockEngine();
    const report = { entryId: 'e1', object: 'account', recordId: 'a1', relinked: 0, rows: [{ object: 'account', id: 'a1' }] };
    const { restore } = buildServer(engine);
    engine.restore.mockResolvedValueOnce({ ...report, emptied: [{ object: 'account', id: 'a1', field: 'parent', value: 'gone_1' }] } as any);
    const named = await call(restore, { params: { object: 'account', entryId: 'e1' } });
    expect(named.body.data).toEqual({ ...report, emptied: [{ object: 'account', id: 'a1', field: 'parent' }] });

    engine.restore.mockResolvedValueOnce({ ...report, emptied: [] } as any);
    const none = await call(restore, { params: { object: 'account', entryId: 'e1' } });
    expect(none.body.data).toEqual(report);
  });

  it('answers 404 when no entry of that object is visible to the caller', async () => {
    const engine = mockEngine();
    engine.restore.mockResolvedValueOnce(null as any);
    const { restore } = buildServer(engine);
    const res = await call(restore, { params: { object: 'account', entryId: 'nope' } });
    expect(res.statusCode).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'RECORD_NOT_FOUND', details: { object: 'account', entryId: 'nope' } });
  });

  it('answers a 409 refusal with its code and the entry it names, so the caller can restore the parent first', async () => {
    const engine = mockEngine();
    engine.restore.mockRejectedValueOnce(Object.assign(new Error("The parent of this record is in the recycle bin: restore it first."), {
      code: 'RESTORE_PARENT_IN_RECYCLE_BIN', status: 409, httpStatus: 409,
      entryId: 'e1', object: 'contact', recordId: 'c1', field: 'account', parentObject: 'account', parentId: 'a0', parentEntryId: 'e0',
    }));
    const { restore } = buildServer(engine);
    const res = await call(restore, { params: { object: 'contact', entryId: 'e1' } });
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'RESTORE_PARENT_IN_RECYCLE_BIN',
      details: { entryId: 'e1', object: 'contact', recordId: 'c1', field: 'account', parentObject: 'account', parentId: 'a0', parentEntryId: 'e0' },
    });
  });

  it('answers a unique-value refusal with the field and its label, so the caller can name what is taken', async () => {
    const engine = mockEngine();
    engine.restore.mockRejectedValueOnce(Object.assign(new Error("This record cannot be restored: another record now holds a value it must keep unique ('Invoice Number')."), {
      code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, httpStatus: 409,
      entryId: 'e1', object: 'invoice', recordId: 'inv1', field: 'invoice_no', fieldLabel: 'Invoice Number',
    }));
    const { restore } = buildServer(engine);
    const res = await call(restore, { params: { object: 'invoice', entryId: 'e1' } });
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'RESTORE_UNIQUE_VALUE_TAKEN',
      details: { entryId: 'e1', object: 'invoice', recordId: 'inv1', field: 'invoice_no', fieldLabel: 'Invoice Number' },
    });
  });

  it("answers the engine's 403 for another member's entry", async () => {
    const engine = mockEngine();
    engine.restore.mockRejectedValueOnce(Object.assign(new Error('You can restore only the records you deleted.'), {
      code: 'PERMISSION_DENIED', status: 403, httpStatus: 403, object: 'account', entryId: 'e1',
    }));
    const { restore } = buildServer(engine);
    const res = await call(restore, { params: { object: 'account', entryId: 'e1' } });
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('PERMISSION_DENIED');
  });

  it("answers the restore's own success when only a roll-up could not recompute after it", async () => {
    const engine = mockEngine();
    const written = { entryId: 'e1', object: 'account', recordId: 'a1', rows: [{ object: 'account', id: 'a1' }], relinked: 0 };
    engine.restore.mockRejectedValueOnce(Object.assign(new Error('Roll-up summary recompute failed'), {
      code: 'ERR_SUMMARY_RECOMPUTE', failures: [{ parentObject: 'account', field: 'total', childObject: 'contact' }], written,
    }));
    const { restore } = buildServer(engine);
    const res = await call(restore, { params: { object: 'account', entryId: 'e1' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, data: written });
  });

  // [#48178] The shape the sandbox runner throws: `message` is its wrapper, `innerMessage` the hook's sentence.
  const fromHook = (innerMessage: string, carried: Record<string, unknown> = {}) =>
    Object.assign(new Error(`hook 'no_way_back' threw: ${innerMessage}`), { name: 'SandboxError', innerMessage, code: 'VALIDATION_FAILED', ...carried });
  const refusedBy = async (error: Error) => {
    const engine = mockEngine();
    engine.restore.mockRejectedValueOnce(error);
    return call(buildServer(engine).restore, { params: { object: 'account', entryId: 'e1' } });
  };

  it("[#48178] answers a hook's VALIDATION_FAILED with its sentence, at the 400 a create answers", async () => {
    const res = await refusedBy(fromHook('This one stays deleted.', { status: 422, userMessage: 'This one stays deleted.' }));
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toEqual({
      code: 'VALIDATION_FAILED', message: 'This one stays deleted.', userMessage: 'This one stays deleted.', details: { fields: [] },
    });
  });

  it("[#48178] keeps the fields of a validation failure that came through a hook's own write", async () => {
    const fields = [{ field: 'revenue', code: 'invalid_number', message: 'Revenue must be a number' }];
    const res = await refusedBy(fromHook('Revenue must be a number', { fields }));
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toEqual({ code: 'VALIDATION_FAILED', message: 'Revenue must be a number', details: { fields } });
  });

  it('[#48178] answers a hook that crashed as 500 without its words, whatever code it carried', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await refusedBy(fromHook("TypeError: cannot read property 'total' of undefined"));
    logged.mockRestore();
    expect(res.statusCode).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/TypeError|no_way_back/);
  });

  it('CONTROL a validation failure of the platform is answered as before', async () => {
    const fields = [{ field: 'name', code: 'required', message: 'Name is required' }];
    const res = await refusedBy(Object.assign(new Error('Name is required'), { name: 'ValidationError', code: 'VALIDATION_FAILED', fields }));
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toEqual({ code: 'VALIDATION_FAILED', message: 'Name is required', details: { fields } });
  });

  it('answers an unexpected fault as 500 without its message', async () => {
    const engine = mockEngine();
    engine.restore.mockRejectedValueOnce(new Error('driver exploded: SELECT * FROM secret'));
    const { restore } = buildServer(engine);
    const res = await call(restore, { params: { object: 'account', entryId: 'e1' } });
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });
});

describe('[#30237] DELETE {data}/:object/recycle-bin/:entryId (purge)', () => {
  it('purges the entry under the addressed object, as the caller', async () => {
    const engine = mockEngine();
    const { purge } = buildServer(engine);
    const res = await call(purge, { params: { object: 'account', entryId: 'e1' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, data: { object: 'account', entryId: 'e1', purged: true } });
    expect(engine.purge).toHaveBeenCalledWith('e1', { context: CALLER, object: 'account' });
  });

  it('answers 404 when no entry of that object is visible to the caller', async () => {
    const engine = mockEngine();
    engine.purge.mockResolvedValueOnce(false);
    const { purge } = buildServer(engine);
    const res = await call(purge, { params: { object: 'account', entryId: 'e9' } });
    expect(res.statusCode).toBe(404);
    expect(res.body.error.code).toBe('RECORD_NOT_FOUND');
  });

  it('refuses any query parameter, 400, and purges nothing', async () => {
    const engine = mockEngine();
    const { purge } = buildServer(engine);
    const res = await call(purge, { params: { object: 'account', entryId: 'e1' }, query: { permanent: 'true' } });
    expect(res.statusCode).toBe(400);
    expect(engine.purge).not.toHaveBeenCalled();
  });
});

describe('[#30237] the doors follow the object\'s API exposure: restore / purge derive from `delete`', () => {
  const EXPOSES_DELETE = { account: { name: 'account', enable: { apiMethods: ['get', 'list', 'delete'] } } };
  const WITHHOLDS_DELETE = { account: { name: 'account', enable: { apiMethods: ['get', 'list', 'update'] } } };

  it('serves every door of an object whose API exposes `delete`', async () => {
    const engine = mockEngine();
    const doors = buildServer(engine, { objects: EXPOSES_DELETE });
    expect((await call(doors.list, { params: { object: 'account' } })).statusCode).toBe(200);
    expect((await call(doors.restore, { params: { object: 'account', entryId: 'e1' } })).statusCode).toBe(200);
    expect((await call(doors.purge, { params: { object: 'account', entryId: 'e1' } })).statusCode).toBe(200);
    expect((await call(doors.empty, { params: { object: 'account' } })).statusCode).toBe(200);
  });

  it('answers 405 at every door of an object whose API withholds `delete`, and calls no engine verb', async () => {
    const engine = mockEngine();
    const doors = buildServer(engine, { objects: WITHHOLDS_DELETE });
    for (const [door, params] of [
      [doors.list, { object: 'account' }],
      [doors.restore, { object: 'account', entryId: 'e1' }],
      [doors.purge, { object: 'account', entryId: 'e1' }],
      [doors.empty, { object: 'account' }],
    ] as const) {
      expect((await call(door, { params })).statusCode).toBe(405);
    }
    expect(engine.listRecycleBin).not.toHaveBeenCalled();
    expect(engine.restore).not.toHaveBeenCalled();
    expect(engine.purge).not.toHaveBeenCalled();
    expect(engine.empty).not.toHaveBeenCalled();
  });
});

/**
 * [#39474] The overview across objects, within the ruling on #39409 item 1
 * (option A of analysis 7397866372): "only objects whose bin the admin
 * manages, unreadable objects omitted, field-level masking applied, no
 * purge-all". The engine builds the managed set (objectql
 * `recycle-bin/list.test.ts`); this door narrows it by each object's API
 * exposure, masks every row by its own object, and adds no cross-object act.
 */
describe('[#39474] GET {data}/recycle-bin (the overview)', () => {
  const CONTACT_ENTRY = {
    ...ENTRY,
    id: 'e2',
    object: 'contact',
    recordId: 'c9',
    recordCount: 1,
    snapshot: { rows: [{ object: 'contact', id: 'c9', values: { id: 'c9', name: 'Cy', phone: '777' } }], clearedReferences: [] },
  };
  /** An engine whose managed set is account + contact; it asks `admit` as the real one does, and narrows by `object`. */
  function overviewEngine() {
    const engine: any = mockEngine();
    engine.listRecycleBinOverview = vi.fn(async (opts: any) => {
      const set: string[] = [];
      for (const o of ['account', 'contact']) if (!opts?.admit || (await opts.admit(o))) set.push(o);
      const counts = set.map((object) => ({ object, count: object === 'account' ? 2 : 1 }));
      const entries = [CONTACT_ENTRY, ENTRY].filter((e) => set.includes(e.object) && (opts?.object === undefined || e.object === opts.object));
      return { counts, entries, hasMore: false };
    });
    return engine;
  }
  const overviewOf = (routes: any[]) => routes.find((r) => r.method === 'GET' && r.path === '/api/v1/data/recycle-bin')!;

  it('is mounted ahead of the greedy GET {data}/:object, and is the only door on its path: no cross-object empty or purge', () => {
    const { routes } = buildServer(overviewEngine());
    const at = (method: string, path: string) => routes.findIndex((r) => r.method === method && r.path === path);
    expect(at('GET', '/api/v1/data/recycle-bin')).toBeGreaterThanOrEqual(0);
    expect(at('GET', '/api/v1/data/recycle-bin')).toBeLessThan(at('GET', '/api/v1/data/:object'));
    expect(routes.filter((r) => r.path.startsWith('/api/v1/data/recycle-bin')).map((r) => `${r.method} ${r.path}`))
      .toEqual(['GET /api/v1/data/recycle-bin']);
  });

  it("serves the managed objects' entries and counts as the caller, each row masked by its own object's queryable fields", async () => {
    const engine = overviewEngine();
    const security = {
      canReadObject: vi.fn(async () => true),
      getQueryableFields: vi.fn(async (object: string) => (object === 'account' ? ['id', 'name'] : ['id', 'name'])),
    };
    const { routes } = buildServer(engine, { security });
    const res = await call(overviewOf(routes), { params: {}, query: { limit: '10', offset: '20' } });

    expect(res.statusCode).toBe(200);
    expect(engine.listRecycleBinOverview).toHaveBeenCalledWith(expect.objectContaining({ context: CALLER, limit: 10, offset: 20 }));
    expect(engine.listRecycleBinOverview.mock.calls[0][0]).not.toHaveProperty('object');
    expect(res.body.data.counts).toEqual([{ object: 'account', count: 2 }, { object: 'contact', count: 1 }]);
    expect(res.body.data.hasMore).toBe(false);
    expect(res.body.data.entries.map((e: any) => e.rows)).toEqual([
      [{ object: 'contact', id: 'c9', values: { id: 'c9', name: 'Cy' } }],
      [
        { object: 'account', id: 'a1', values: { id: 'a1', name: 'Acme' } },
        { object: 'contact', id: 'c1', values: { id: 'c1', name: 'Ann' } },
      ],
    ]);
    expect(res.body.data.entries[0]).not.toHaveProperty('snapshot');
    // One field answer per object, however many rows name it.
    expect(security.getQueryableFields).toHaveBeenCalledTimes(2);
  });

  it('withholds every maskingRule field with only a read projection, and keeps only the id where no field answer comes', async () => {
    const engine = overviewEngine();
    const security = { canReadObject: vi.fn(async () => true), getReadableFields: vi.fn(async (object: string) => (object === 'account' ? ['id', 'name', 'revenue', 'ssn'] : undefined)) };
    const { routes } = buildServer(engine, { security });
    const res = await call(overviewOf(routes), { params: {} });
    const account = res.body.data.entries.find((e: any) => e.object === 'account');
    expect(account.rows[0].values).toEqual({ id: 'a1', name: 'Acme', revenue: 900 });
    expect(account.rows[1].values).toEqual({ id: 'c1' });
  });

  it("passes the `object` filter to the engine, which narrows the entries", async () => {
    const engine = overviewEngine();
    const { routes } = buildServer(engine);
    const res = await call(overviewOf(routes), { params: {}, query: { object: 'contact' } });
    expect(engine.listRecycleBinOverview).toHaveBeenCalledWith(expect.objectContaining({ object: 'contact' }));
    expect(res.body.data.entries.map((e: any) => e.id)).toEqual(['e2']);
  });

  it.each<[string, Record<string, any>]>([
    ['hidden from the API', { contact: { name: 'contact', enable: { apiEnabled: false } } }],
    ["whose apiMethods leave out 'restore'", { contact: { name: 'contact', enable: { apiMethods: ['list', 'get'] } } }],
  ])('omits an object %s, as the per-object listing refuses it: no entry and no count', async (_label, objects) => {
    const engine = overviewEngine();
    const { routes, list } = buildServer(engine, { objects });
    const res = await call(overviewOf(routes), { params: {} });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.counts).toEqual([{ object: 'account', count: 2 }]);
    expect(res.body.data.entries.map((e: any) => e.object)).toEqual(['account']);
    // The control: the per-object door refuses that object.
    const perObject = await call(list, { params: { object: 'contact' } });
    expect([404, 405]).toContain(perObject.statusCode);
  });

  it.each<[Record<string, unknown>, string]>([
    [{ entryId: 'e1' }, 'an unknown parameter'],
    [{ object: ['account', 'contact'] }, 'a repeated parameter'],
  ])('refuses %j (%s), 400, and lists nothing', async (query) => {
    const engine = overviewEngine();
    const { routes } = buildServer(engine);
    const res = await call(overviewOf(routes), { params: {}, query });
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(engine.listRecycleBinOverview).not.toHaveBeenCalled();
  });

  it.each<[Record<string, string>, string]>([
    [{ object: '' }, 'object'],
    [{ object: 'Account' }, 'object'],
    [{ limit: '201' }, 'limit'],
    [{ offset: '-1' }, 'offset'],
  ])('refuses %j through its declaration, 400 naming the parameter, and lists nothing', async (query, param) => {
    const engine = overviewEngine();
    const { routes } = buildServer(engine);
    const res = await call(overviewOf(routes), { params: {}, query });
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body.error)).toContain(`"field":"${param}"`);
    expect(engine.listRecycleBinOverview).not.toHaveBeenCalled();
  });

  it("answers the engine's 403 when no permission resolver answers", async () => {
    const engine = overviewEngine();
    engine.listRecycleBinOverview.mockRejectedValueOnce(Object.assign(new Error('Listing the recycle bin across objects needs the recycle-bin manager permission, and it could not be read.'), {
      code: 'PERMISSION_DENIED', status: 403, httpStatus: 403,
    }));
    const { routes } = buildServer(engine);
    const res = await call(overviewOf(routes), { params: {} });
    expect(res.statusCode).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('an anonymous caller is refused, 401, before anything is listed', async () => {
    const engine = overviewEngine();
    const { routes } = buildServer(engine, { caller: null });
    const res = await call(overviewOf(routes), { params: {} });
    expect(res.statusCode).toBe(401);
    expect(engine.listRecycleBinOverview).not.toHaveBeenCalled();
  });

  it('answers 501 when the engine has no overview (an older engine) or no recycle bin', async () => {
    const older = buildServer(mockEngine());
    expect((await call(overviewOf(older.routes), { params: {} })).statusCode).toBe(501);
    const none = buildServer({ find: vi.fn() });
    expect((await call(overviewOf(none.routes), { params: {} })).statusCode).toBe(501);
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The environment half of the package upgrade plan (epic cloud#3652 Q3,
 * #30884), read through the real `ObjectQL` engine over an in-memory driver:
 * rows in each column the upgrade touches, and rows a customer edited that the
 * seed replay overwrites.
 */

import { describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';
import { planPackageUpgrade } from './package-upgrade-environment.js';
import { isEmptyPackageUpgradePlan } from '@objectstack/metadata-core';

type Row = Record<string, unknown>;

/** In-memory driver: equality, `$in` and `$ne` WHERE; `find` honours `limit`. */
function makeDriver(rowsByObject: Record<string, Row[]>) {
  const matches = (row: Row, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k === '$and' && Array.isArray(v)) {
        if (!v.every((w: any) => matches(row, w))) return false;
        continue;
      }
      if (k.startsWith('$')) continue;
      const value = row[k] === undefined ? null : row[k];
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
        if (!(v as any).$in.includes(value)) return false;
        continue;
      }
      if (v && typeof v === 'object' && '$ne' in (v as any)) {
        if (value === (v as any).$ne) return false;
        continue;
      }
      if (value !== (v === undefined ? null : v)) return false;
    }
    return true;
  };
  const rowsOf = (object: string) => (rowsByObject[object] ?? []).map((row) => ({ ...row }));
  return {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      const rows = rowsOf(object).filter((row) => matches(row, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(object: string, ast: any) { return rowsOf(object).find((row) => matches(row, ast?.where)) ?? null; },
    async count(object: string, ast: any) { return rowsOf(object).filter((row) => matches(row, ast?.where)).length; },
    async create(_o: string, d: any) { return d; },
    async update(_o: string, _id: string, d: any) { return d; },
    async delete() { return true; },
    async bulkCreate(_o: string, r: any[]) { return r; },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
}

async function makeEngine(objects: Array<{ name: string; fields: Record<string, unknown> }>, rows: Record<string, Row[]>) {
  const engine = new ObjectQL();
  engine.registerDriver(makeDriver(rows) as any, true);
  await engine.init();
  for (const object of objects) (engine.registry as any).registerObject(object);
  return engine;
}

const STAGE_FIELDS = { name: { type: 'text' }, label: { type: 'text' }, probability: { type: 'number' }, color: { type: 'text' } };
const STAGE = { name: 'acme_stage', fields: STAGE_FIELDS };

const stages = (labels: Record<string, string>) =>
  Object.entries(labels).map(([name, label]) => ({ name, label, probability: 10, color: 'grey' }));

describe('rows a customer edited that the seed replay overwrites', () => {
  it('a seeded upsert dataset with one row edited reports that row', async () => {
    const installed = { objects: [STAGE], data: [{ object: 'acme_stage', mode: 'upsert', records: stages({ new: 'New', won: 'Won', lost: 'Lost' }) }] };
    // The new version relabels `lost`, and changes nothing a customer touched.
    const incoming = { objects: [STAGE], data: [{ object: 'acme_stage', mode: 'upsert', records: stages({ new: 'New', won: 'Won', lost: 'Closed lost' }) }] };
    const engine = await makeEngine([STAGE], {
      acme_stage: [
        { id: 's1', name: 'new', label: 'New', probability: 10, color: 'grey' },
        // The customer's edit, which the replay writes `Won` back over.
        { id: 's2', name: 'won', label: 'Won (signed)', probability: 10, color: 'grey' },
        // As seeded: the replay's new label is an upgrade, not an erased edit.
        { id: 's3', name: 'lost', label: 'Lost', probability: 10, color: 'grey' },
      ],
    });

    const { plan, environment } = await planPackageUpgrade(engine, installed, incoming, { getObject: (n) => engine.registry.getObject(n) });

    expect(plan.seeds.changed.map((d) => d.key)).toEqual(['acme_stage']);
    expect(environment.seeds).toEqual([
      { key: 'acme_stage', object: 'acme_stage', mode: 'upsert', changed: true, matchedRows: 3, editedRows: 1, editedKeys: ['won'] },
    ]);
  });

  it('an unchanged upsert dataset overwrites the same edits, and says it is unchanged', async () => {
    const body = { objects: [STAGE], data: [{ object: 'acme_stage', mode: 'upsert', records: stages({ won: 'Won' }) }] };
    const engine = await makeEngine([STAGE], { acme_stage: [{ id: 's2', name: 'won', label: 'Signed', probability: 10, color: 'grey' }] });
    const { environment } = await planPackageUpgrade(engine, body, structuredClone(body));
    expect(environment.seeds).toEqual([expect.objectContaining({ changed: false, matchedRows: 1, editedRows: 1 })]);
  });

  it("an ignore dataset never writes over a matched row, so it is not read; nor is a column declared applyOn: 'create'", async () => {
    const engine = await makeEngine([STAGE], {
      acme_stage: [{ id: 's2', name: 'won', label: 'Won', probability: 90, color: 'grey' }],
      acme_tier: [{ id: 't1', name: 'gold', label: 'Platinum' }],
    });
    const { environment } = await planPackageUpgrade(
      engine,
      { data: [
        { object: 'acme_stage', mode: 'upsert', columns: { probability: { applyOn: 'create' } }, records: stages({ won: 'Won' }) },
        { object: 'acme_tier', records: [{ name: 'gold', label: 'Gold' }] },
      ] },
      { data: [
        { object: 'acme_stage', mode: 'upsert', columns: { probability: { applyOn: 'create' } }, records: stages({ won: 'Won' }) },
        { object: 'acme_tier', records: [{ name: 'gold', label: 'Gold tier' }] },
      ] },
      { getObject: (n) => engine.registry.getObject(n) },
    );
    expect(environment.seeds).toEqual([
      { key: 'acme_stage', object: 'acme_stage', mode: 'upsert', changed: false, matchedRows: 1, editedRows: 0, editedKeys: [] },
    ]);
  });

  it('a seeded parent of a tree field is no edit: the seed names it, the row holds its id (#44373)', async () => {
    const GROUP = { name: 'acme_group', fields: { name: { type: 'text' }, label: { type: 'text' }, parent: { type: 'tree', reference: 'acme_group' } } };
    const body = {
      objects: [GROUP],
      data: [{ object: 'acme_group', mode: 'upsert', records: [
        { name: 'Materials', label: 'Materials' },
        { name: 'Boards', label: 'Boards', parent: 'Materials' },
        { name: 'Panels', label: 'Panels', parent: 'Materials' },
      ] }],
    };
    const engine = await makeEngine([GROUP], {
      acme_group: [
        { id: 'g1', name: 'Materials', label: 'Materials', parent: null },
        { id: 'g2', name: 'Boards', label: 'Boards', parent: 'g1' },
        // CONTROL: an edit of a compared column on such a row still counts.
        { id: 'g3', name: 'Panels', label: 'Wall panels', parent: 'g1' },
      ],
    });
    const { environment } = await planPackageUpgrade(engine, body, structuredClone(body), { getObject: (n) => engine.registry.getObject(n) });
    expect(environment.seeds).toEqual([expect.objectContaining({ matchedRows: 3, editedRows: 1, editedKeys: ['Panels'] })]);
  });

  describe('a dataset keyed on a reference is matched by the id the replay resolves (#44613)', () => {
    const ACCOUNT = { name: 'acme_account', fields: { code: { type: 'text' }, name: { type: 'text' } } };
    const LINE = { name: 'acme_line', fields: { name: { type: 'text' }, account: { type: 'lookup', reference: 'acme_account' }, note: { type: 'text' } } };
    const bodyOf = (externalId: string | string[], records: Row[]) => ({
      objects: [ACCOUNT, LINE],
      data: [
        { object: 'acme_account', externalId: 'code', records: [{ code: 'C1', name: 'One' }, { code: 'C2', name: 'Two' }] },
        { object: 'acme_line', mode: 'upsert', externalId, records },
      ],
    });
    const linesOf = async (rows: Record<string, Row[]>, body: ReturnType<typeof bodyOf>, objects: any[] = [ACCOUNT, LINE], warn = vi.fn()) => {
      const engine = await makeEngine(objects, rows);
      const { environment } = await planPackageUpgrade(engine, body, structuredClone(body), { getObject: (n) => engine.registry.getObject(n), warn });
      return environment.seeds;
    };
    const ACCOUNTS = [{ id: 'a1', code: 'C1', name: 'One' }, { id: 'a2', code: 'C2', name: 'Two' }];

    it.each([
      ['the reference alone', 'account', ['C1']],
      ['the reference first', ['account', 'name'], ['C1+Line']],
      ['the reference last', ['name', 'account'], ['Line+C1']],
    ])('%s: the edited row is counted and named as the seed names it', async (_label, externalId, editedKeys) => {
      const seeds = await linesOf({
        acme_account: ACCOUNTS,
        acme_line: [
          { id: 'l1', name: 'Line', account: 'a1', note: 'by hand' },
          { id: 'l2', name: 'Line', account: 'a2', note: 'seeded' },
          // A person's own row under an account no record of the dataset names.
          { id: 'l3', name: 'Line', account: 'a9', note: 'by hand' },
        ],
      }, bodyOf(externalId, [{ name: 'Line', account: 'C1', note: 'seeded' }, { name: 'Line', account: 'C2', note: 'seeded' }]));
      expect(seeds).toEqual([expect.objectContaining({ matchedRows: 2, editedRows: 1, editedKeys })]);
    });

    it("the target's declared key answers before its name, so a row under the account NAMED so is not taken", async () => {
      const seeds = await linesOf({
        acme_account: [...ACCOUNTS, { id: 'a3', code: 'X', name: 'C1' }],
        acme_line: [{ id: 'l1', account: 'a1', note: 'seeded' }, { id: 'l3', account: 'a3', note: 'by hand' }],
      }, bodyOf('account', [{ account: 'C1', note: 'seeded' }]));
      expect(seeds).toEqual([expect.objectContaining({ matchedRows: 1, editedRows: 0 })]);
    });

    it('a target the seed names by its name or by its id is found as well', async () => {
      const seeds = await linesOf({
        acme_account: ACCOUNTS,
        acme_line: [{ id: 'l1', account: 'a1', note: 'by hand' }, { id: 'l2', account: 'a2', note: 'by hand' }],
      }, bodyOf('account', [{ account: 'One', note: 'seeded' }, { account: 'a2', note: 'seeded' }]));
      expect(seeds).toEqual([expect.objectContaining({ matchedRows: 2, editedRows: 2, editedKeys: ['One', 'a2'] })]);
    });

    it('an external target is not asked for the organization column its remote table does not have', async () => {
      const remote = { ...ACCOUNT, external: { remoteName: 'accounts' } };
      const engine = await makeEngine([remote, LINE], { acme_account: ACCOUNTS, acme_line: [{ id: 'l1', account: 'a1', note: 'by hand' }] });
      const find = vi.spyOn(engine, 'find');
      const body = bodyOf('account', [{ account: 'C1', note: 'seeded' }]);
      const { environment } = await planPackageUpgrade(engine, body, structuredClone(body), { getObject: (n) => engine.registry.getObject(n) });
      expect(environment.seeds).toEqual([expect.objectContaining({ matchedRows: 1, editedRows: 1 })]);
      const fieldsRead = find.mock.calls.filter(([object]) => object === 'acme_account').map(([, query]) => (query as { fields: string[] }).fields);
      expect(fieldsRead).toEqual([['id', 'code'], ['id', 'name'], ['id']]);
    });

    it('a target that cannot be read leaves the counts null, never zero, and is told', async () => {
      const warn = vi.fn();
      const engine = await makeEngine([ACCOUNT, LINE], { acme_line: [{ id: 'l1', account: 'a1', note: 'by hand' }] });
      const find = engine.find.bind(engine);
      vi.spyOn(engine, 'find').mockImplementation((async (object: string, ...rest: [any, any]) => {
        if (object === 'acme_account') throw new Error('connection lost reading acme_account');
        return find(object, ...rest);
      }) as typeof engine.find);
      const body = bodyOf('account', [{ account: 'C1', note: 'seeded' }]);
      const { environment } = await planPackageUpgrade(engine, body, structuredClone(body), { getObject: (n) => engine.registry.getObject(n), warn });
      expect(environment.seeds).toEqual([expect.objectContaining({ matchedRows: null, editedRows: null })]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('answered null, never zero'), expect.objectContaining({ object: 'acme_line' }));
    });
  });

  it('a reading that fails is null, never zero, and is told', async () => {
    const warn = vi.fn();
    const body = { objects: [STAGE], data: [{ object: 'acme_stage', mode: 'upsert', records: stages({ won: 'Won' }) }] };
    const engine = await makeEngine([STAGE], {});
    vi.spyOn(engine, 'find').mockRejectedValue(new Error('connection lost reading acme_stage'));
    const { environment } = await planPackageUpgrade(engine, body, structuredClone(body), { warn });
    expect(environment.seeds).toEqual([expect.objectContaining({ matchedRows: null, editedRows: null })]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('answered null, never zero'), expect.objectContaining({ object: 'acme_stage' }));
  });
});

describe('rows in each column the upgrade touches', () => {
  const lead = (fields: Record<string, unknown>) => ({ name: 'acme_lead', fields });

  it('removed, suspected-rename, renamed and retyped columns, each with its rows; a removed object with its rows', async () => {
    const before = lead({
      company: { type: 'text' }, legacy: { type: 'text' }, amount: { type: 'text' }, total: { type: 'formula' }, region: { type: 'select' },
    });
    const after = lead({
      account_name: { type: 'text' }, amount_value: { type: 'number', renamedFrom: ['amount'] }, total: { type: 'number' }, area: { type: 'select', renamedFrom: ['region'] },
    });
    // The registry holds the installed object's stored columns (the computed
    // `total` and the option-less `region` would only add boot-log noise here).
    const registered = lead({ company: { type: 'text' }, legacy: { type: 'text' }, amount: { type: 'text' }, region: { type: 'text' } });
    const engine = await makeEngine([registered, { name: 'acme_old', fields: { x: { type: 'text' } } }], {
      acme_lead: [
        { id: 'l1', company: 'Acme', legacy: null, amount: '10', region: 'emea' },
        { id: 'l2', company: 'Globex', legacy: 'x', amount: null, region: null },
        { id: 'l3', company: null, legacy: null, amount: '7', region: 'apac' },
      ],
      acme_old: [{ id: 'o1', x: 'a' }, { id: 'o2', x: 'b' }],
    });

    const { environment } = await planPackageUpgrade(
      engine,
      { objects: [before, { name: 'acme_old', fields: { x: { type: 'text' } } }] },
      { objects: [after] },
    );

    expect(environment.columns).toEqual([
      { object: 'acme_lead', field: 'company', reasons: ['removed', 'suspected_rename'], rows: 2 },
      { object: 'acme_lead', field: 'legacy', reasons: ['removed', 'suspected_rename'], rows: 1 },
      { object: 'acme_lead', field: 'amount', reasons: ['renamed', 'type_change'], rows: 2 },
      { object: 'acme_lead', field: 'region', reasons: ['renamed'], rows: 2 },
    ]);
    // `total` was computed (formula → number is `safe`): no stored column to count.
    expect(environment.removedObjects).toEqual([{ object: 'acme_old', rows: 2 }]);
  });

  it('an identical pair reads nothing', async () => {
    const engine = await makeEngine([lead({ company: { type: 'text' } })], { acme_lead: [{ id: 'l1', company: 'Acme' }] });
    const body = { objects: [lead({ company: { type: 'text' } })] };
    // `overrides: null`: no override reader was given, so the advisory class was not read.
    // `accessAdjustments: []`: the engine's registry was read, and holds no adjustment row.
    expect((await planPackageUpgrade(engine, body, structuredClone(body))).environment)
      .toEqual({ columns: [], removedObjects: [], seeds: [], overrides: null, accessAdjustments: [] });
  });
});

describe("the `manifest` service's planUpgrade", () => {
  it('folds a multi-package artifact with the platform reader and reads through the engine', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    try {
      const ql = kernel.getService<ObjectQL>('objectql');
      ql.registerDriver(makeDriver({ acme_lead: [{ id: 'l1', company: 'Acme' }, { id: 'l2', company: null }] }) as any, true);
      (ql.registry as any).registerObject({ name: 'acme_lead', fields: { company: { type: 'text' } } });
      const artifact = (fields: Record<string, unknown>) => ({
        packages: [{ manifest: { id: 'com.acme.crm', name: 'crm', version: '1.0.0', type: 'app', objects: [{ name: 'acme_lead', fields }] } }],
      });

      const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): ReturnType<typeof planPackageUpgrade> }>('manifest');
      const { plan, environment } = await manifest.planUpgrade(artifact({ company: { type: 'text' } }), artifact({ account_name: { type: 'text' } }));

      expect(plan.suspectedRenames.map((s) => `${s.field}→${s.candidates.map((c) => c.field).join('|')}`)).toEqual(['company→account_name']);
      expect(environment.columns).toEqual([{ object: 'acme_lead', field: 'company', reasons: ['removed', 'suspected_rename'], rows: 1 }]);
    } finally {
      await kernel.shutdown();
    }
  });
});

describe('overrides of the base, as advice (ADR-0146 D2, as amended)', () => {
  const BASE = 'com.acme.crm';
  const LEAD = { name: 'acme_lead', fields: { name: { type: 'text' } } };
  // A view container, as a package ships it: its list view `all` is the item `acme_lead.all`.
  const view = (label: string) => ({ object: 'acme_lead', listViews: { all: { type: 'grid', label, columns: ['name'] } } });
  const crm = (version: string, views: unknown[], extra: Record<string, unknown> = {}) =>
    ({ id: BASE, version, objects: [LEAD], views, ...extra });
  const override = (basedOn: string) => ({ type: 'view', name: 'acme_lead.all', basedOn });
  const reader = (entries: Array<Record<string, unknown>>) => vi.fn(async (_packageId: string) => entries as any);

  it('v1 → v2 changes an overridden view: one finding that hides the change; the schema plan is untouched', async () => {
    const engine = await makeEngine([LEAD], {});
    const listOverrides = reader([override('1.0.0')]);

    const { plan, environment } = await planPackageUpgrade(engine, crm('1.0.0', [view('Leads')]), crm('2.0.0', [view('All leads')]), { listOverrides });

    expect(listOverrides).toHaveBeenCalledWith(BASE);
    expect(environment.overrides?.hidesChange).toEqual([expect.objectContaining({
      package: BASE, type: 'view', name: 'acme_lead.all', basedOn: '1.0.0', installedVersion: '1.0.0', incomingVersion: '2.0.0', change: 'changed',
    })]);
    expect(environment.overrides?.hidesChange[0].next).toMatch(/Studio/);
    expect(environment.overrides?.stale).toEqual([]);
    // Advice only: the comparison a refusal reads names nothing.
    expect(isEmptyPackageUpgradePlan(plan)).toBe(true);
  });

  it('a `list` v2 adds takes the default from the overridden list on the package\'s own object only (#45030)', async () => {
    const engine = await makeEngine([LEAD], {});
    const withList = { ...view('Leads'), list: { type: 'grid', label: 'Everything', columns: ['name'] } };
    const found = async (objects: unknown[]) => (await planPackageUpgrade(
      engine, crm('1.0.0', [view('Leads')], { objects }), crm('2.0.0', [withList], { objects }), { listOverrides: reader([override('1.0.0')]) },
    )).environment.overrides?.hidesChange.map((f) => `${f.name}:${f.change}`);
    expect(await found([LEAD])).toEqual(['acme_lead.all:changed']);
    expect(await found([])).toEqual([]);
  });

  it('v2 leaves the overridden view as it was: no finding', async () => {
    const engine = await makeEngine([LEAD], {});
    const { environment } = await planPackageUpgrade(engine, crm('1.0.0', [view('Leads')]), crm('2.0.0', [view('Leads')]), {
      listOverrides: reader([override('1.0.0')]),
    });
    expect(environment.overrides).toEqual({ hidesChange: [], stale: [] });
  });

  it('an override whose basedOn is not the installed version is stale, whether or not the upgrade changes its item', async () => {
    const engine = await makeEngine([LEAD], {});
    const { environment } = await planPackageUpgrade(engine, crm('1.2.0', [view('Leads')]), crm('2.0.0', [view('Leads')]), {
      listOverrides: reader([override('1.0.0')]),
    });
    expect(environment.overrides?.hidesChange).toEqual([]);
    expect(environment.overrides?.stale).toEqual([expect.objectContaining({
      package: BASE, type: 'view', name: 'acme_lead.all', basedOn: '1.0.0', installedVersion: '1.2.0', incomingVersion: '2.0.0',
    })]);
    expect(environment.overrides?.stale[0]).not.toHaveProperty('change');
  });

  it('the container itself, overridden under its object, and a base item the new version removes', async () => {
    const engine = await makeEngine([LEAD], {});
    const { environment } = await planPackageUpgrade(
      engine,
      crm('1.0.0', [view('Leads')], { dashboards: [{ name: 'acme_home', label: 'Home', widgets: [] }] }),
      crm('2.0.0', [view('All leads')]),
      { listOverrides: reader([{ type: 'view', name: 'acme_lead' }, { type: 'dashboard', name: 'acme_home', basedOn: '1.0.0' }]) },
    );
    expect(environment.overrides?.hidesChange.map((f) => `${f.type}:${f.name}:${f.change}`)).toEqual([
      'view:acme_lead:changed', 'dashboard:acme_home:removed',
    ]);
  });

  it('an overridden app of apps[] that v2 changes: one finding; an unchanged one: none', async () => {
    const engine = await makeEngine([LEAD], {});
    const app = (label: string) => ({ name: 'acme_sales', label, navigation: [{ id: 'leads', type: 'object', objectName: 'acme_lead' }] });
    const listOverrides = reader([{ type: 'app', name: 'acme_sales', basedOn: '1.0.0' }]);
    const changed = await planPackageUpgrade(engine, crm('1.0.0', [], { apps: [app('Sales')] }), crm('2.0.0', [], { apps: [app('Sales hub')] }), { listOverrides });
    expect(changed.environment.overrides?.hidesChange.map((f) => `${f.type}:${f.name}:${f.change}`)).toEqual(['app:acme_sales:changed']);
    const same = await planPackageUpgrade(engine, crm('1.0.0', [], { apps: [app('Sales')] }), crm('2.0.0', [], { apps: [app('Sales')] }), { listOverrides });
    expect(same.environment.overrides).toEqual({ hidesChange: [], stale: [] });
  });

  it('a body the engine registers as its own app: a changed navigation is one finding, the version bump alone is none', async () => {
    const engine = await makeEngine([LEAD], {});
    const selfApp = (version: string, label: string) => ({
      id: BASE, name: 'acme_crm', version, objects: [LEAD], navigation: [{ id: 'leads', type: 'object', objectName: 'acme_lead', label }],
    });
    const listOverrides = reader([{ type: 'app', name: 'acme_crm', basedOn: '1.0.0' }]);
    const changed = await planPackageUpgrade(engine, selfApp('1.0.0', 'Leads'), selfApp('2.0.0', 'All leads'), { listOverrides });
    expect(changed.environment.overrides?.hidesChange.map((f) => `${f.type}:${f.name}:${f.change}`)).toEqual(['app:acme_crm:changed']);
    const bumped = await planPackageUpgrade(engine, selfApp('1.0.0', 'Leads'), selfApp('2.0.0', 'Leads'), { listOverrides });
    expect(bumped.environment.overrides).toEqual({ hidesChange: [], stale: [] });
  });

  it('loader stamps that name the version an item came with are not a change', async () => {
    const engine = await makeEngine([LEAD], {});
    const stamped = (version: string) => ({ ...view('Leads'), _packageId: BASE, _packageVersion: version });
    // The container carries the stamps (its expanded items are fresh documents): override it as well as its item.
    const { environment } = await planPackageUpgrade(engine, crm('1.0.0', [stamped('1.0.0')]), crm('2.0.0', [stamped('2.0.0')]), {
      listOverrides: reader([override('1.0.0'), { type: 'view', name: 'acme_lead', basedOn: '1.0.0' }]),
    });
    expect(environment.overrides).toEqual({ hidesChange: [], stale: [] });
  });

  it('no reader: the class is null, never an empty answer; a reading that fails is null and told', async () => {
    const engine = await makeEngine([LEAD], {});
    const v1 = crm('1.0.0', [view('Leads')]);
    const v2 = crm('2.0.0', [view('All leads')]);
    expect((await planPackageUpgrade(engine, v1, v2)).environment.overrides).toBeNull();

    const warn = vi.fn();
    const failing = vi.fn(async () => { throw new Error('sys_metadata unreachable'); });
    expect((await planPackageUpgrade(engine, v1, v2, { listOverrides: failing, warn })).environment.overrides).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('overrides'), expect.objectContaining({ package: BASE }));
  });
});

describe("the `manifest` service's planUpgrade reads the protocol's served overrides", () => {
  it('a protocol registered after the engine is asked when the plan is, for each base the artifact delivers', async () => {
    const listServedOverrides = vi.fn(async ({ packageId }: { packageId: string }) =>
      packageId === 'com.acme.crm' ? [{ type: 'view', name: 'acme_lead.all', basedOn: '1.0.0' }] : []);
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new ObjectQLPlugin({ registerProtocol: false } as any));
    await kernel.use({
      name: 'test.protocol', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
      init: async (ctx: any) => { ctx.registerService('protocol', { listServedOverrides }); },
    } as any);
    await kernel.bootstrap();
    try {
      const ql = kernel.getService<ObjectQL>('objectql');
      ql.registerDriver(makeDriver({}) as any, true);
      const artifact = (version: string, label: string) => ({
        packages: [{ manifest: { id: 'com.acme.crm', name: 'crm', version, type: 'app', views: [{ object: 'acme_lead', listViews: { all: { type: 'grid', label, columns: ['name'] } } }] } }],
      });

      const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): ReturnType<typeof planPackageUpgrade> }>('manifest');
      const { environment } = await manifest.planUpgrade(artifact('1.0.0', 'Leads'), artifact('2.0.0', 'All leads'));

      expect(listServedOverrides).toHaveBeenCalledWith({ packageId: 'com.acme.crm' });
      expect(environment.overrides?.hidesChange.map((f) => `${f.package} ${f.type}:${f.name} ${f.installedVersion}→${f.incomingVersion}`))
        .toEqual(['com.acme.crm view:acme_lead.all 1.0.0→2.0.0']);
    } finally {
      await kernel.shutdown();
    }
  });
});

describe('objectExtensions: an extension field is planned and its column read like an owned one (#34095)', () => {
  // HotCRM 6.2.0 → 6.4.0's shape: the core package owns `crm_account`, the
  // o2c package of the same artifact adds its receivables figures through
  // `objectExtensions`.
  const SUMMARY = { type: 'summary', summaryOperations: { object: 'crm_invoice', field: 'amount', function: 'sum' } };
  const artifact = (extensionFields?: Record<string, unknown>) => ({
    packages: [
      { manifest: { id: 'com.acme.crm', name: 'crm', version: '1.0.0', type: 'app', objects: [{ name: 'crm_account', fields: { name: { type: 'text' } } }] } },
      {
        manifest: {
          id: 'com.acme.o2c', name: 'o2c', version: '1.0.0', type: 'app',
          ...(extensionFields ? { objectExtensions: [{ extend: 'crm_account', fields: extensionFields }] } : {}),
        },
      },
    ],
  });

  async function withPlanUpgrade(rows: Row[], served: Record<string, unknown>, run: (planUpgrade: (a: unknown, b: unknown) => ReturnType<typeof planPackageUpgrade>) => Promise<void>) {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    try {
      const ql = kernel.getService<ObjectQL>('objectql');
      ql.registerDriver(makeDriver({ crm_account: rows }) as any, true);
      (ql.registry as any).registerObject({ name: 'crm_account', fields: served });
      const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): ReturnType<typeof planPackageUpgrade> }>('manifest');
      await run((a, b) => manifest.planUpgrade(a, b));
    } finally {
      await kernel.shutdown();
    }
  }

  it('the upgrade that adds extension fields lists them in fields.added', async () => {
    await withPlanUpgrade([{ id: 'a1', name: 'Acme' }], { name: { type: 'text' } }, async (planUpgrade) => {
      const { plan, environment } = await planUpgrade(artifact(), artifact({ invoiced_amount: SUMMARY, received_amount: SUMMARY }));
      expect(plan.fields.added.map((f) => `${f.object}.${f.field}`)).toEqual(['crm_account.invoiced_amount', 'crm_account.received_amount']);
      expect(plan.objects).toEqual({ added: [], removed: [] });
      expect(environment.columns).toEqual([]);
    });
  });

  it('the rollback lists them in fields.removed and counts the rows holding a value', async () => {
    const served = { name: { type: 'text' }, invoiced_amount: { type: 'number' } };
    const rows = [{ id: 'a1', name: 'Acme', invoiced_amount: 120 }, { id: 'a2', name: 'Globex', invoiced_amount: null }];
    await withPlanUpgrade(rows, served, async (planUpgrade) => {
      const { plan, environment } = await planUpgrade(artifact({ invoiced_amount: SUMMARY }), artifact());
      expect(plan.fields.removed.map((f) => `${f.object}.${f.field}`)).toEqual(['crm_account.invoiced_amount']);
      expect(environment.columns).toEqual([{ object: 'crm_account', field: 'invoiced_amount', reasons: ['removed'], rows: 1 }]);
    });
  });

  it('a retyped extension field is a type change whose column is read', async () => {
    const served = { name: { type: 'text' }, tier: { type: 'text' } };
    const rows = [{ id: 'a1', name: 'Acme', tier: 'gold' }, { id: 'a2', name: 'Globex', tier: 'silver' }];
    await withPlanUpgrade(rows, served, async (planUpgrade) => {
      const { plan, environment } = await planUpgrade(artifact({ tier: { type: 'text' } }), artifact({ tier: { type: 'number' } }));
      expect(plan.typeChanges).toEqual([{ object: 'crm_account', field: 'tier', from: 'text', to: 'number', category: 'needs_confirm' }]);
      expect(environment.columns).toEqual([{ object: 'crm_account', field: 'tier', reasons: ['type_change'], rows: 2 }]);
    });
  });
});

// [ADR-0168 D2, D4] The customer's access adjustments, classified against the
// incoming version BEFORE the upgrade: the design's S8, S9, S32, the five S34
// orphans, the three S35 cases and S36, over the real engine registry the
// app and its code pair register into. The rows are never written.
describe('the access adjustments of an upgraded app (ADR-0168 D2, D4)', () => {
  const CRM = 'com.example.crm';
  const PAIR = 'com.example.crm.custom';
  const text = { type: 'text' };
  const app = (version: string, extra: Record<string, unknown>) => ({ id: CRM, name: CRM, version, type: 'app', namespace: 'crm', ...extra });
  const V400 = app('4.0.0', {
    objects: [
      { name: 'crm_account', sharingModel: 'public_read_write', fields: { name: text, phone: text, fax: text } },
      { name: 'crm_opportunity', sharingModel: 'private', fields: { name: text } },
      { name: 'crm_lead', fields: { name: text } },
      { name: 'crm_case', fields: { name: text } },
    ],
    positions: [
      { name: 'crm_sales_rep', label: 'Sales rep', permissionSets: ['crm_sales_user'] },
      { name: 'sales_manager', label: 'Sales manager', permissionSets: ['crm_sales_user', 'crm_manager'] },
    ],
    permissions: [
      { name: 'crm_sales_user', objects: { crm_account: { allowRead: true, allowEdit: true, allowExport: true } } },
      { name: 'crm_lead_user', objects: { crm_lead: { allowRead: true } } },
      { name: 'crm_service_user', objects: { crm_case: { allowRead: true, allowDelete: true } } },
      { name: 'crm_manager', objects: { crm_account: { allowRead: true } } },
      { name: 'crm_sales_old', objects: { crm_account: { allowRead: true, allowExport: true } } },
      { name: 'crm_legacy', objects: { crm_account: { allowRead: true } } },
      { name: 'crm_quote_user', objects: { crm_account: { allowRead: true } } },
    ],
  });
  const V410 = app('4.1.0', {
    objects: [
      { name: 'crm_account', sharingModel: 'private', fields: { name: text, mobile: { type: 'text', renamedFrom: ['phone'] } } },
      { name: 'crm_opportunity', sharingModel: 'public_read', fields: { name: text } },
      { name: 'crm_lead', fields: { name: text } },
      { name: 'crm_case', fields: { name: text } },
    ],
    positions: [
      { name: 'crm_sales_rep', label: 'Sales rep', permissionSets: ['crm_sales_user', 'crm_quote_user'] },
      { name: 'crm_sales_manager', label: 'Sales manager', renamedFrom: ['sales_manager'], permissionSets: ['crm_sales_user', 'crm_manager'] },
    ],
    permissions: [
      { name: 'crm_sales_user', objects: { crm_account: { allowRead: true, allowEdit: true, allowExport: false } } },
      { name: 'crm_lead_user', objects: {} },
      { name: 'crm_service_user', objects: { crm_case: { allowRead: true, allowDelete: false } } },
      { name: 'crm_manager', objects: { crm_account: { allowRead: true } } },
      { name: 'crm_sales', objects: { crm_account: { allowRead: true, allowExport: true } } },
      { name: 'crm_quote_user', objects: { crm_account: { allowRead: true } } },
    ],
  });
  const PAIR_BODY = {
    id: PAIR, name: PAIR, version: '1.0.0', type: 'app', namespace: 'crm_custom', dependencies: { [CRM]: '^4.0.0' },
    objectExtensions: [
      { extend: 'crm_account', sharingModel: 'public_read' }, // S8
      { extend: 'crm_opportunity', sharingModel: 'private' }, // S9
    ],
    positionExtensions: [
      { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] }, // S32
      { extend: 'sales_manager', removeSets: ['crm_manager'] }, // S34: a renamed position
    ],
    permissionExtensions: [
      // S36 (and S34's two field cases): export off; a renamed field and a deleted one hidden.
      { extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowExport: false } }, fields: { 'crm_account.phone': { readable: false }, 'crm_account.fax': { readable: false } } },
      { extend: 'crm_lead_user', package: CRM, objects: { crm_lead: { allowDelete: true } } }, // S35 case 3
      { extend: 'crm_service_user', package: CRM, objects: { crm_case: { allowDelete: true } } }, // S35 case 1
      { extend: 'crm_sales_old', package: CRM, objects: { crm_account: { allowExport: false } } }, // S34: a renamed set
      { extend: 'crm_legacy', package: CRM, objects: { crm_account: { allowEdit: true } } }, // S34: a deleted set
    ],
  };

  async function installed() {
    const engine = await makeEngine([], {});
    (engine.registry as { logLevel?: string }).logLevel = 'silent';
    engine.registerApp(V400 as any);
    engine.registerApp(PAIR_BODY as any);
    return engine;
  }
  const storedRows = (engine: ObjectQL) => JSON.stringify([
    engine.registry.listItems('position_extension'),
    engine.registry.listItems('permission_extension'),
    engine.registry.getObjectExtensionsOf(PAIR),
  ]);

  it('lists every scenario\'s class before the upgrade, the fail-open classes first and marked; no row is written', async () => {
    const engine = await installed();
    const before = storedRows(engine);
    const { environment } = await planPackageUpgrade(engine, V400, V410);
    expect(environment.accessAdjustments?.map((f) => [f.class, f.type, f.name, f.cell ?? f.set ?? null, f.requiresAcknowledgement])).toEqual([
      ['orphan_tightening_lost', 'permission_extension', 'crm_sales_old', null, true],
      ['orphan_tightening_lost', 'permission_extension', 'crm_sales_user', 'fields.crm_account.phone.readable', true],
      ['orphan_tightening_lost', 'position_extension', 'sales_manager', null, true],
      ['in_force_wider_than_app', 'object_extension', 'crm_account', 'sharingModel', true],
      ['in_force_wider_than_app', 'permission_extension', 'crm_service_user', 'objects.crm_case.allowDelete', true],
      ['in_force_wider_than_app', 'position_extension', 'crm_sales_rep', 'addSets.showcase_contributor', true],
      ['unreadable', 'permission_extension', 'crm_lead_user', null, false],
      ['in_force_narrower_than_app', 'object_extension', 'crm_opportunity', 'sharingModel', false],
      ['equal_to_app', 'permission_extension', 'crm_sales_user', 'objects.crm_account.allowExport', false],
      ['orphan_harmless', 'permission_extension', 'crm_legacy', null, false],
      ['orphan_harmless', 'permission_extension', 'crm_sales_user', 'fields.crm_account.fax.readable', false],
      ['vendor_added_set', 'position_extension', 'crm_sales_rep', 'crm_quote_user', false],
    ]);
    // The set the customer added to the sales rep is wider than 4.0.0 too: this upgrade does not change it. The
    // legacy set was shipped by 4.0.0, so its orphan is this upgrade's.
    expect(environment.accessAdjustments?.filter((f) => f.unchanged).map((f) => [f.name, f.cell])).toEqual([
      ['crm_sales_rep', 'addSets.showcase_contributor'],
    ]);
    const byName = (name: string, cell?: string) => environment.accessAdjustments!.find((f) => f.name === name && (cell === undefined || f.cell === cell));
    expect(byName('crm_account')).toMatchObject({ value: 'public_read', appValue: 'private', appValueBefore: 'public_read_write' });
    expect(byName('sales_manager')).toMatchObject({ missing: 'sales_manager', renamedTo: 'crm_sales_manager' });
    expect(byName('crm_sales_user', 'fields.crm_account.phone.readable')).toMatchObject({ renamedTo: 'crm_account.mobile' });
    expect(byName('crm_lead_user')?.reason).toMatch(/^objects\.crm_lead/);
    expect(storedRows(engine)).toBe(before);
  });

  it('[#47920] leaves out a permission cell on an object the pair itself created; one on an object of the app, extended, dropped or a third package\'s stays, and so does a row of a dropped set', async () => {
    const engine = await makeEngine([], {});
    (engine.registry as { logLevel?: string }).logLevel = 'silent';
    const fields = { name: text };
    const gone = { name: 'crm_gone', sharingModel: 'private', fields };
    const before = { ...V400, objects: [...(V400 as any).objects, gone] };
    engine.registerApp(before as any);
    engine.registerApp({ id: 'com.example.scale', name: 'scale', version: '1.0.0', type: 'app', namespace: 'scale', objects: [{ name: 'scale_reading', sharingModel: 'private', fields }] } as any);
    const visit = { crm_custom_visit: { allowRead: true, allowExport: false } };
    const closed = { readable: false };
    engine.registerApp({
      ...PAIR_BODY, positionExtensions: [], objects: [{ name: 'crm_custom_visit', sharingModel: 'private', fields }],
      objectExtensions: [{ extend: 'crm_account', fields: { region__c: text } }],
      permissionExtensions: [
        {
          extend: 'crm_manager', package: CRM,
          objects: { ...visit, crm_account: { allowEdit: true }, crm_gone: { allowRead: true }, scale_reading: { allowRead: true } },
          fields: { 'crm_custom_visit.name': closed, 'crm_account.region__c': closed },
        },
        { extend: 'crm_legacy', package: CRM, objects: visit, fields: { 'crm_custom_visit.name': closed } },
      ],
    } as any);
    const { environment } = await planPackageUpgrade(engine, before, V410);
    expect(environment.accessAdjustments?.map((f) => [f.class, f.name, f.cell ?? null, f.requiresAcknowledgement])).toEqual([
      ['orphan_tightening_lost', 'crm_legacy', null, true],
      ['in_force_wider_than_app', 'crm_manager', 'objects.crm_account.allowEdit', true],
      ['in_force_wider_than_app', 'crm_manager', 'objects.crm_gone.allowRead', true],
      ['in_force_wider_than_app', 'crm_manager', 'objects.scale_reading.allowRead', true],
      ['in_force_narrower_than_app', 'crm_manager', 'fields.crm_account.region__c.readable', false],
    ]);
  });

  describe('a cell on a field added to the app\'s object is judged against the object as it is served', () => {
    const ADDON = 'com.example.scoring';
    const closed = { readable: false, editable: false };
    /** The pair adds a field to the account, and closes the cells named. */
    const pairWith = (fields: Record<string, unknown>, extension: Record<string, unknown> = { region__c: text }) => ({
      ...PAIR_BODY, positionExtensions: [], objectExtensions: [{ extend: 'crm_account', fields: extension }],
      permissionExtensions: [{ extend: 'crm_sales_user', package: CRM, fields }],
    });
    const addon = (version: string, fields: Record<string, unknown>) => ({
      id: ADDON, name: ADDON, version, type: 'app', namespace: 'scoring', objectExtensions: [{ extend: 'crm_account', fields }],
    });
    async function engineWith(...bodies: unknown[]) {
      const engine = await makeEngine([], {});
      (engine.registry as { logLevel?: string }).logLevel = 'silent';
      for (const body of bodies) engine.registerApp(body as any);
      return engine;
    }
    const planned = async (engine: ObjectQL, before: unknown, after: unknown) =>
      (await planPackageUpgrade(engine, before as any, after as any)).environment.accessAdjustments
        ?.map((f) => [f.class, f.cell, f.unchanged ?? null]);

    it('a customer\'s field: closed or read-only, it stays in force through an upgrade that leaves the object alone, and is listed as it was', async () => {
      const next = { ...V400, version: '4.0.1' };
      expect(await planned(await engineWith(V400, pairWith({ 'crm_account.region__c': closed })), V400, next)).toEqual([
        ['in_force_narrower_than_app', 'fields.crm_account.region__c.editable', true],
        ['in_force_narrower_than_app', 'fields.crm_account.region__c.readable', true],
      ]);
      expect(await planned(await engineWith(V400, pairWith({ 'crm_account.region__c': { editable: false } })), V400, next)).toEqual([
        ['in_force_narrower_than_app', 'fields.crm_account.region__c.editable', true],
      ]);
    });

    it('a field the incoming version drops keeps its finding, beside added fields, although the installed version still serves it', async () => {
      const engine = await engineWith(V400, addon('1.0.0', { score: text }), pairWith({
        'crm_account.region__c': { readable: false }, 'crm_account.score': { readable: false }, 'crm_account.created_by': { readable: false },
        'crm_account.fax': { readable: false }, 'crm_account.phone': { readable: false },
      }));
      expect(engine.registry.getObject('crm_account')?.fields).toMatchObject({ fax: {}, phone: {}, score: {}, region__c: {}, created_by: {} });
      const found = await planned(engine, V400, V410);
      expect(found).toEqual(expect.arrayContaining([
        ['orphan_tightening_lost', 'fields.crm_account.phone.readable', null],
        ['orphan_harmless', 'fields.crm_account.fax.readable', null],
        ['in_force_narrower_than_app', 'fields.crm_account.region__c.readable', true],
        ['in_force_narrower_than_app', 'fields.crm_account.score.readable', true],
        ['in_force_narrower_than_app', 'fields.crm_account.created_by.readable', true],
      ]));
      expect(found).toHaveLength(5);
    });

    it('an artifact of two packages: the extension its other member brings is read from the artifact, as the registry holds it after the upgrade', async () => {
      const pair = pairWith({ 'crm_account.score': { readable: false }, 'crm_account.grade': { readable: false } });
      const suite = (version: string, app: Record<string, unknown>, member?: Record<string, unknown>) => ({
        ...app, version, packages: [{ manifest: { ...app, version } }, ...(member ? [{ manifest: member }] : [])],
      });
      const before = suite('4.0.0', V400, addon('1.0.0', { score: text, grade: text }));
      const engine = await engineWith(V400, addon('1.0.0', { score: text, grade: text }), pair);
      expect(await planned(engine, before, suite('4.0.1', V400, addon('1.1.0', { score: text })))).toEqual([
        ['in_force_narrower_than_app', 'fields.crm_account.score.readable', true],
        ['orphan_harmless', 'fields.crm_account.grade.readable', null],
      ]);
      // The member leaves the artifact: neither field stays.
      expect((await planned(engine, before, suite('4.0.1', V400)))?.map(([cls]) => cls)).toEqual(['orphan_harmless', 'orphan_harmless']);
    });
  });

  it('a reading of the same version lists the standing adjustments and no information line', async () => {
    const engine = await installed();
    const { environment } = await planPackageUpgrade(engine, V400, structuredClone(V400));
    expect(environment.accessAdjustments?.some((f) => f.class === 'vendor_added_set')).toBe(false);
    expect(environment.accessAdjustments?.every((f) => f.unchanged === true)).toBe(true);
    expect(environment.accessAdjustments?.find((f) => f.name === 'crm_account')).toMatchObject({ class: 'in_force_narrower_than_app', appValue: 'public_read_write' });
  });

  it('no registry: the class is null, never an empty answer; a registry that fails is null and told', async () => {
    const engine = await installed();
    const bare = { count: engine.count.bind(engine), find: engine.find.bind(engine) };
    expect((await planPackageUpgrade(bare, V400, V410)).environment.accessAdjustments).toBeNull();

    const warn = vi.fn();
    const broken = { count: bare.count, find: bare.find, registry: { listItems: () => { throw new Error('registry gone'); } } };
    expect((await planPackageUpgrade(broken, V400, V410, { warn })).environment.accessAdjustments).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('access adjustments'), expect.objectContaining({ error: 'registry gone' }));
  });
});

describe('the incoming sets above the AI ceiling that an AI account holds (ADR-0151 D3, ruling 7880044818 B)', () => {
  const LEAD = { name: 'acme_lead', fields: { name: { type: 'text' } } };
  const crm = (version: string) => ({ id: 'com.acme.crm', version, objects: [LEAD], permissions: [{ name: 'acme_ai_reader' }] });
  const CLAMP = {
    set: 'acme_ai_reader', packageId: 'com.acme.crm', items: ['objects.acme_lead.viewAllRecords'],
    accounts: [{ id: 'usr_bot', displayName: 'Field Assistant', direct: true, positions: [] }], remedy: { readScope: 'org' as const },
  };

  it('with the plan service: its answer, asked with the INCOMING artifact; the schema plan is untouched', async () => {
    const engine = await makeEngine([LEAD], {});
    const agentCeilingPlan = vi.fn(async () => [CLAMP]);
    const v2 = crm('2.0.0');
    const { plan, environment } = await planPackageUpgrade(engine, crm('1.0.0'), v2, { agentCeilingPlan });
    expect(agentCeilingPlan).toHaveBeenCalledWith(v2);
    expect(environment.agentCeilingClamps).toEqual([CLAMP]);
    // Advice only: the comparison a refusal reads names nothing.
    expect(isEmptyPackageUpgradePlan(plan)).toBe(true);
  });

  it('without the service the class is absent, never an empty answer; a reading that fails is null and told', async () => {
    const engine = await makeEngine([LEAD], {});
    expect((await planPackageUpgrade(engine, crm('1.0.0'), crm('2.0.0'))).environment).not.toHaveProperty('agentCeilingClamps');

    const warn = vi.fn();
    const agentCeilingPlan = vi.fn(async () => { throw new Error('sys_user_permission_set unreachable'); });
    expect((await planPackageUpgrade(engine, crm('1.0.0'), crm('2.0.0'), { agentCeilingPlan, warn })).environment.agentCeilingClamps).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('AI service accounts'), expect.objectContaining({ error: 'sys_user_permission_set unreachable' }));
  });

  it("the `manifest` service's planUpgrade asks the service a plugin registered after the engine, when the plan is asked", async () => {
    const planAgentCeiling = vi.fn(async () => [CLAMP]);
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new ObjectQLPlugin({ registerProtocol: false } as any));
    await kernel.use({
      name: 'test.security', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
      init: async (ctx: any) => { ctx.registerService('security.agentCeilingPlan', { planAgentCeiling }); },
    } as any);
    await kernel.bootstrap();
    try {
      kernel.getService<ObjectQL>('objectql').registerDriver(makeDriver({}) as any, true);
      const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): ReturnType<typeof planPackageUpgrade> }>('manifest');
      const v2 = crm('2.0.0');
      const { environment } = await manifest.planUpgrade(crm('1.0.0'), v2);
      expect(planAgentCeiling).toHaveBeenCalledWith(v2);
      expect(environment.agentCeilingClamps).toEqual([CLAMP]);
    } finally {
      await kernel.shutdown();
    }
  });

  it("CONTROL: a composition without the service — the `manifest` service's plan carries no such class", async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new ObjectQLPlugin({ registerProtocol: false } as any));
    await kernel.bootstrap();
    try {
      kernel.getService<ObjectQL>('objectql').registerDriver(makeDriver({}) as any, true);
      const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): ReturnType<typeof planPackageUpgrade> }>('manifest');
      expect((await manifest.planUpgrade(crm('1.0.0'), crm('2.0.0'))).environment).not.toHaveProperty('agentCeilingClamps');
    } finally {
      await kernel.shutdown();
    }
  });
});

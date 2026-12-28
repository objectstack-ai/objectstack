// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D9] A write that would give an organization one company more than it
 * may have is REFUSED, on every write shape the engine has, and no other write
 * of a business unit is.
 *
 * On a REAL engine (ObjectQL + SqlDriver over in-memory SQLite) with the SHIPPED
 * `SysBusinessUnit`, bound the way the plugin binds it, so the per-row fan-out,
 * the batch scope and the transaction are the engine's own. Two writes at the
 * same moment are in `company-limit-concurrency.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysOrganization } from '@objectstack/platform-objects/identity';
import { MULTI_COMPANY_GATE_SERVICE, type IMultiCompanyGate, type MultiCompanyAnswer } from '@objectstack/spec/contracts';
import { mapDataError, resolveThrownHttpError } from '@objectstack/types';
import { bindCompanyLimitGuard, type CompanyLimitEngine } from './company-limit-guard.js';
import { SharingServicePlugin } from './index.js';

const BU = 'sys_business_unit';
const ORG = 'org_a';
const OTHER = 'org_b';
const inOrg = (organization: string) => ({ isSystem: true, tenantId: organization, positions: [], permissions: [] }) as any;
const SYS = inOrg(ORG);

const engines: ObjectQL[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.destroy().catch(() => {});
});

interface Boot { organizations?: string[]; gate?: () => MultiCompanyAnswer | Promise<MultiCompanyAnswer>; guard?: boolean; requireTransaction?: boolean; starting?: boolean }

async function boot({ organizations = [ORG, OTHER], gate, guard = true, requireTransaction = true, starting = false }: Boot = {}) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const def of [SysOrganization, SysBusinessUnit]) engine.registry.registerObject(def as never, 'platform-objects', 'sys');
  await engine.syncSchemas();
  for (const id of organizations) await engine.insert('sys_organization', { id, name: id, slug: id }, { context: inOrg(id) });

  const asked: unknown[] = [];
  const reads: string[] = [];
  const service: IMultiCompanyGate | undefined = gate && { companiesAllowed: (question) => { asked.push(question.organizationId); return gate(); } };
  const warn = vi.fn();
  const info = vi.fn();
  const debug = vi.fn();
  const find = engine.find.bind(engine);
  const bind = () => bindCompanyLimitGuard(
    { ...(engine as any), registerHook: engine.registerHook.bind(engine), unregisterHooksByPackage: engine.unregisterHooksByPackage.bind(engine),
      getDriverForObject: engine.getDriverForObject.bind(engine), getSchema: engine.getSchema.bind(engine), systemWriteOrganization: engine.systemWriteOrganization.bind(engine),
      find: (object: string, query: any, options: any) => { reads.push(object); return find(object, query, options); } } as unknown as CompanyLimitEngine,
    { gate: async () => service, requireTransaction, starting, logger: { warn, info, debug } },
  );
  if (guard) bind();
  return { engine, asked, reads, warn, info, debug, bind };
}
type Booted = Awaited<ReturnType<typeof boot>>;

const unit = (id: string, kind: string, parent: string | null = null, organization = ORG) =>
  ({ id, name: id, kind, parent_business_unit_id: parent, organization_id: organization });
const add = (engine: ObjectQL, id: string, kind: string, parent: string | null = null, organization = ORG) =>
  engine.insert(BU, unit(id, kind, parent, organization), { context: inOrg(organization) });
const change = (engine: ObjectQL, id: string, patch: Record<string, unknown>, context: any = SYS) =>
  engine.update(BU, { id, ...patch }, { where: { id }, context });
const ids = async (engine: ObjectQL) =>
  ((await engine.find(BU, { where: {}, context: { isSystem: true } })) as any[]).map((row) => row.id).sort();

/** The refusal as every door answers it. */
async function refused(write: Promise<unknown>, numbers: Record<string, unknown> = { reason: 'company_limit', allowed: 1, current: 1 }): Promise<any> {
  const error: any = await write.then(() => { throw new Error('the write was not refused'); }, (e) => e);
  expect(error.code, error.message).toBe('COMPANY_LIMIT_REACHED');
  expect(resolveThrownHttpError(error)).toMatchObject({ status: 403, code: 'COMPANY_LIMIT_REACHED', details: numbers });
  expect(mapDataError(error, BU)).toMatchObject({ status: 403, body: { code: 'COMPANY_LIMIT_REACHED', details: numbers, error: error.message } });
  return error;
}

/** Three companies under a group, written before the guard was there. */
async function groupOfThree(options: Boot = {}): Promise<Booted> {
  const booted = await boot({ ...options, guard: false });
  await add(booted.engine, 'group', 'company');
  for (const id of ['one', 'two', 'three']) await add(booted.engine, id, 'company', 'group');
  await add(booted.engine, 'dept', 'department', 'one');
  booted.bind();
  return booted;
}

describe('with no gate, an organization has one company', () => {
  it('the first is created and the second refused, with the sentence a person reads', async () => {
    const { engine } = await boot();
    await add(engine, 'acme', 'company');
    const error = await refused(add(engine, 'globex', 'company'));
    expect(error.message).toBe(
      'This edition allows one company in an organization. Adding a company needs an Enterprise licence. The companies you have are not affected.',
    );
    expect(error.userMessage).toBe(error.message);
    expect(await ids(engine)).toEqual(['acme']);
  });

  it('speaks the language of the person', async () => {
    const { engine } = await boot();
    await add(engine, 'acme', 'company');
    const error = await refused(engine.insert(BU, unit('globex', 'company'), { context: { ...SYS, locale: 'zh-CN' } }));
    expect(error.message).toBe('这个版本一个组织只能有一家公司。要增加公司，需要企业版许可。已有的公司不受影响。');
  });

  it('a change of kind that makes a second company is refused', async () => {
    const { engine } = await boot();
    await add(engine, 'acme', 'company');
    await add(engine, 'globex', 'department');
    await refused(change(engine, 'globex', { kind: 'company' }));
  });

  it('a lone company gets a first company below it, and the second below is refused', async () => {
    const { engine } = await boot();
    await add(engine, 'group', 'company');
    await add(engine, 'acme', 'company', 'group');
    await refused(add(engine, 'globex', 'company', 'group'));
    // Below a department of the group just the same.
    await add(engine, 'region', 'division', 'group');
    await refused(add(engine, 'globex', 'company', 'region'));
  });

  it('moving a unit is refused where the move itself adds a company', async () => {
    const { engine } = await boot();
    await add(engine, 'group', 'company');
    await add(engine, 'acme', 'company', 'group');
    // At the top `acme` is a company, and so is `group`, which has none below it any more.
    await refused(change(engine, 'acme', { parent_business_unit_id: null }));
    // The same with a department in between.
    await add(engine, 'region', 'division', 'group');
    await change(engine, 'acme', { parent_business_unit_id: 'region' });
    await refused(change(engine, 'region', { parent_business_unit_id: null }));
  });

  it('a unit moved into another organization counts there', async () => {
    const { engine } = await boot();
    await add(engine, 'acme', 'company');
    await add(engine, 'globex', 'company', null, OTHER);
    const person = { userId: 'u1', positions: [], permissions: [], tenantId: ORG } as any;
    await refused(change(engine, 'acme', { organization_id: OTHER }, person));
    expect((await engine.find(BU, { where: { id: 'acme' }, context: SYS }) as any[])[0].organization_id).toBe(ORG);
  });

  it('a unit that leaves an organization is counted in the one it leaves too', async () => {
    const { engine } = await boot();
    await add(engine, 'group', 'company');
    await add(engine, 'region', 'division', 'group');
    await add(engine, 'acme', 'company', 'region');
    // Without `region` between them, `group` and `acme` are two companies.
    const person = { userId: 'u1', positions: [], permissions: [], tenantId: ORG } as any;
    await refused(change(engine, 'region', { organization_id: OTHER, parent_business_unit_id: null }, person));
    // Taking the company itself away leaves one.
    await change(engine, 'acme', { organization_id: OTHER, parent_business_unit_id: null }, person);
  });

  it.each([
    ['in the context', SYS, {}],
    ['on the unit', { isSystem: true }, { organization_id: ORG }],
    ['nowhere, by the system', { isSystem: true }, {}],
    ['nowhere, by a person', { userId: 'u1', positions: [], permissions: [] }, {}],
    ['nowhere, with no context', undefined, {}],
  ])('a unit is counted in the organization it is stored in, which the write names %s', async (_name, context, organization) => {
    const { engine, warn, info, debug } = await boot({ organizations: [ORG] });
    const write = (id: string) => engine.insert(BU, { id, name: id, kind: 'company', ...organization }, { context } as { context: any });
    await write('acme');
    expect((await engine.find(BU, { where: { id: 'acme' }, context: SYS }) as any[])[0].organization_id).toBe(ORG);
    await refused(write('globex'));
    await refused(add(engine, 'initech', 'company'));
    expect(await ids(engine)).toEqual(['acme']);
    expect([...warn.mock.calls, ...info.mock.calls, ...debug.mock.calls], 'its organization was held').toEqual([]);
  });

  it('other kinds are neither counted nor refused', async () => {
    const { engine, reads } = await boot();
    await add(engine, 'acme', 'company');
    reads.length = 0;
    for (const kind of ['department', 'division', 'office', 'cost_center']) {
      await add(engine, `${kind}_1`, kind);
      await add(engine, `${kind}_2`, kind, 'acme');
    }
    expect(reads, 'a new unit of another kind reads nothing').toEqual([]);
    await change(engine, 'office_2', { parent_business_unit_id: null });
    await change(engine, 'office_1', { kind: 'division' });
  });

  it('each organization is counted on its own', async () => {
    const { engine } = await boot();
    await add(engine, 'acme', 'company');
    await add(engine, 'globex', 'company', null, OTHER);
    await refused(add(engine, 'initech', 'company', null, OTHER));
  });

  it('a system write is not judged in an organization its context does not name', async () => {
    const { engine, reads } = await boot();
    await add(engine, 'globex', 'company', null, OTHER);
    reads.length = 0;
    const writes = [
      () => change(engine, 'globex', { parent_business_unit_id: 'nowhere' }, SYS),
      () => change(engine, 'globex', { organization_id: ORG }, SYS),
      () => engine.insert(BU, unit('initech', 'company', null, OTHER), { context: SYS }),
    ];
    for (const write of writes) {
      const error: any = await write().then(() => undefined, (e) => e);
      expect(error).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'organization_id' }] });
    }
    expect(reads).toEqual([]);
  });

  it('an inactive company counts, and switching one on or off changes nothing', async () => {
    const { engine, reads } = await boot();
    await add(engine, 'acme', 'company');
    await change(engine, 'acme', { active: false });
    await refused(add(engine, 'globex', 'company'));
    reads.length = 0;
    await change(engine, 'acme', { active: true });
    expect(reads).toEqual([]);
  });
});

describe('an organization that has more keeps them', () => {
  it('rename, deactivate, move, send the stored values again and delete all work; a fourth is refused', async () => {
    const { engine, asked } = await groupOfThree({ gate: () => ({ allowed: 1 }) });
    await change(engine, 'one', { name: 'Renamed', kind: 'company', parent_business_unit_id: 'group' });
    await change(engine, 'two', { active: false });
    await change(engine, 'two', { active: true });
    await change(engine, 'three', { parent_business_unit_id: 'two' });
    expect(asked, 'none of them adds a company').toEqual([]);
    await refused(add(engine, 'four', 'company', 'group'), { reason: 'company_limit', allowed: 1, current: 3 });
    await refused(change(engine, 'dept', { kind: 'company' }), { reason: 'company_limit', allowed: 1, current: 3 });
    expect(asked).toEqual([ORG, ORG]);
    await engine.delete(BU, { where: { id: 'three' }, context: SYS });
    expect(await ids(engine)).toEqual(['dept', 'group', 'one', 'two']);
  });

  it('a company given another kind may not be made a company again while there are too many', async () => {
    const { engine } = await groupOfThree();
    await change(engine, 'three', { kind: 'department' });
    await refused(change(engine, 'three', { kind: 'company' }), { reason: 'company_limit', allowed: 1, current: 2 });
  });
});

describe('rows written together', () => {
  it('two companies in one insert: neither is written', async () => {
    const { engine } = await boot();
    await refused(engine.insert(BU, [unit('acme', 'company'), unit('globex', 'company')], { context: SYS }));
    expect(await ids(engine)).toEqual([]);
  });

  it('a group and its company in one insert are one company, also through a department', async () => {
    const { engine } = await boot();
    await engine.insert(BU, [unit('group', 'company'), unit('region', 'division', 'group'), unit('acme', 'company', 'region')], { context: SYS });
    expect(await ids(engine)).toEqual(['acme', 'group', 'region']);
  });

  it('rows without an id are counted too', async () => {
    const { engine } = await boot();
    const { id: _a, ...first } = unit('a', 'company');
    const { id: _b, ...second } = unit('b', 'company');
    await refused(engine.insert(BU, [first, second], { context: SYS }));
  });

  it('an update by condition that makes two companies is refused, and nothing is written', async () => {
    const { engine } = await boot();
    await add(engine, 'x', 'department');
    await add(engine, 'y', 'department');
    await refused(engine.update(BU, { kind: 'company' }, { where: { id: { $in: ['x', 'y'] } }, multi: true, context: SYS }));
    const kinds = ((await engine.find(BU, { where: {}, context: SYS })) as any[]).map((row) => row.kind);
    expect(kinds).toEqual(['department', 'department']);
  });

  it('writes in one transaction see each other', async () => {
    const { engine } = await boot();
    await refused(engine.transaction(async (context) => {
      await engine.insert(BU, unit('acme', 'company'), { context });
      await engine.insert(BU, unit('globex', 'company'), { context });
    }, SYS));
    expect(await ids(engine)).toEqual([]);
  });
});

describe('the gate', () => {
  it('is not asked for the first company, nor for the group above it', async () => {
    const { engine, asked } = await boot({ gate: () => { throw new Error('no licence file'); } });
    await add(engine, 'group', 'company');
    await add(engine, 'acme', 'company', 'group');
    expect(asked).toEqual([]);
  });

  it('a number allows as many', async () => {
    const { engine } = await boot({ gate: async () => ({ allowed: 2 }) });
    await add(engine, 'a', 'company');
    await add(engine, 'b', 'company');
    const error = await refused(add(engine, 'c', 'company'), { reason: 'company_limit', allowed: 2, current: 2 });
    expect(error.message).toMatch(/^Your licence allows 2 companies/);
  });

  it('no limit allows any number', async () => {
    const { engine } = await boot({ gate: () => ({ allowed: 'unlimited' }) });
    for (const id of ['a', 'b', 'c']) await add(engine, id, 'company');
  });

  it.each([
    ['says so', () => ({ allowed: 'unconfirmed' })],
    ['throws', () => { throw new Error('licence file is unreadable'); }],
    ['rejects', async () => { throw new Error('licence file is unreadable'); }],
    ['answers nothing', () => undefined],
    ['answers a word', () => ({ allowed: 'many' })],
    ['answers a fraction', () => ({ allowed: 2.5 })],
  ])('adds no company when it %s', async (_name, gate) => {
    const { engine, warn } = await boot({ gate: gate as any });
    await add(engine, 'a', 'company');
    const error = await refused(add(engine, 'b', 'company'), { reason: 'license_unconfirmed', current: 1 });
    expect(error.message).toMatch(/^The licence could not be confirmed/);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('an ended licence is named as the reason', async () => {
    const { engine } = await groupOfThree({ gate: () => ({ allowed: 1, licenseEnded: true }) });
    const error = await refused(add(engine, 'four', 'company', 'group'), { reason: 'license_ended', allowed: 1, current: 3 });
    expect(error.message).toBe('Your Enterprise licence has ended, so no company can be added. The companies you have are not affected.');
  });

  it.each([[5], ['unlimited' as const]])('an ended licence adds none beyond the first, also beside %s', async (allowed) => {
    const { engine } = await boot({ gate: () => ({ allowed, licenseEnded: true }) });
    await add(engine, 'a', 'company');
    await refused(add(engine, 'b', 'company'), { reason: 'license_ended', allowed: 1, current: 1 });
  });

  it('a number below one is one', async () => {
    const { engine } = await boot({ gate: () => ({ allowed: 0 }) });
    await add(engine, 'a', 'company');
    await refused(add(engine, 'b', 'company'));
  });

  it('is asked again at every write', async () => {
    let allowed = 2;
    const { engine } = await boot({ gate: () => ({ allowed }) });
    await add(engine, 'a', 'company');
    await add(engine, 'b', 'company');
    allowed = 1;
    await refused(add(engine, 'c', 'company'), { reason: 'company_limit', allowed: 1, current: 2 });
  });
});

describe('a count that nothing holds is in the log, once', () => {
  it('as a warning where the organization is not found', async () => {
    const { engine, warn } = await boot();
    await add(engine, 'acme', 'company', null, 'org_gone');
    await refused(add(engine, 'globex', 'company', null, 'org_gone'));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('the organization the unit names was not found');
  });

  it('as information where a write of a unit has no transaction', async () => {
    const { engine, warn, info, debug } = await boot({ requireTransaction: false });
    await add(engine, 'acme', 'company');
    expect([...warn.mock.calls, ...debug.mock.calls]).toEqual([]);
    expect(info.mock.calls.map(([message]) => message)).toEqual([expect.stringContaining('a write of a business unit has no transaction here')]);
  });

  it('at debug level while the server starts, and not at all where it is held', async () => {
    const starting = await boot({ requireTransaction: false, starting: true });
    await add(starting.engine, 'acme', 'company');
    expect(starting.warn).not.toHaveBeenCalled();
    expect(starting.debug.mock.calls.map(([message]) => message)).toEqual([expect.stringContaining('the server is starting')]);
    const held = await boot();
    await add(held.engine, 'acme', 'company');
    expect(held.warn).not.toHaveBeenCalled();
    expect(held.debug).not.toHaveBeenCalled();
  });
});

describe('bound by the plugin', () => {
  const databasePlugin: Plugin = {
    name: 'test.company-limit-db', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: PluginContext) => {
      const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
      await driver.connect();
      ctx.registerService('driver.default', driver);
      ctx.getService<{ register(m: unknown): void }>('manifest').register({
        id: 'test.company-limit-objects', name: 'Objects', version: '1.0.0', type: 'plugin', scope: 'system', namespace: 'sys', objects: [SysOrganization],
      });
    },
  } as Plugin;

  async function kernelWith(extra: Plugin[]) {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(databasePlugin);
    await kernel.use(new SharingServicePlugin());
    for (const plugin of extra) await kernel.use(plugin);
    await kernel.bootstrap();
    return { kernel, engine: kernel.getService<ObjectQL>('objectql') };
  }

  it('in force without any configuration, and the registered gate opens it', async () => {
    const closed = await kernelWith([]);
    await closed.engine.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
    await add(closed.engine, 'a', 'company');
    await refused(add(closed.engine, 'b', 'company'));
    await closed.kernel.shutdown();

    const open = await kernelWith([{
      name: 'test.gate', version: '1.0.0',
      init: async (ctx: PluginContext) => { ctx.registerService(MULTI_COMPANY_GATE_SERVICE, { companiesAllowed: () => ({ allowed: 'unlimited' }) } satisfies IMultiCompanyGate); },
    } as Plugin]);
    await open.engine.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
    await add(open.engine, 'a', 'company');
    await add(open.engine, 'b', 'company');
    await open.kernel.shutdown();
  });

  it('a gate that is registered and cannot be built is no answer, never "none registered"', async () => {
    const { kernel, engine } = await kernelWith([{
      name: 'test.broken-gate', version: '1.0.0',
      init: async (ctx: PluginContext) => { ctx.registerServiceFactory(MULTI_COMPANY_GATE_SERVICE, () => { throw new Error('no licence reader'); }); },
    } as Plugin]);
    await engine.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
    await add(engine, 'a', 'company');
    await refused(add(engine, 'b', 'company'), { reason: 'license_unconfirmed', current: 1 });
    await kernel.shutdown();
  });

  it('is in force while the plugins start, when seed data is written', async () => {
    let outcome: unknown;
    const seeding = {
      name: 'test.seeding', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
      init: async () => {},
      start: async (ctx: PluginContext) => {
        const engine = ctx.getService<ObjectQL>('objectql');
        await engine.syncSchemas();
        await engine.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
        await add(engine, 'a', 'company');
        outcome = add(engine, 'b', 'company');
        await (outcome as Promise<unknown>).catch(() => {});
      },
    } as unknown as Plugin;
    const { kernel } = await kernelWith([seeding]);
    await refused(outcome as Promise<unknown>);
    await kernel.shutdown();
  });
});

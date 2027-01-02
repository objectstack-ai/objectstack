// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] A record moved to another company says so in its history:
 * who moved it, when, from which company and to which. Its company is a column
 * the platform keeps (hidden, read-only, system), and those are left out of an
 * activity entry; this one is let through on a change, and only on a change.
 * The text of the entry names neither company: it can be searched, and a search
 * tells what it finds to people who may not see business units.
 *
 * The real engine over a real SQLite driver with the real `AuditPlugin`: the
 * move is `moveRecordsToCompany`'s, the entry is read back as a person reads it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectKernel, moveRecordsToCompany, type MoveCompanyEngine } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AuditPlugin } from './audit-plugin.js';
import { titleSourceFieldsOf } from './parent-field-query-guard.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ACTIVITY = 'sys_activity';
const DEAL = 'acm_deal';
const UNIT = 'sys_business_unit';
const USER = 'sys_user';
const COLUMN = 'owning_company_id';
const PACKAGE = 'com.objectstack.audit.test.activity-company-move';
const SYS = { isSystem: true } as const;

type Row = Record<string, any>;
const meta = (r: Row) => JSON.parse(r.metadata);

describe('[#44086] the history of a record that was moved to another company', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let organizationId = '';
  let deal = '';

  const fieldsOf = (object: string) => Object.keys((engine as any).getSchema(object)?.fields ?? {});
  const security = {
    getReadableFields: async (object: string, context: any) => fieldsOf(object).filter((f) => context?.userId !== 'u_narrowed' || f !== COLUMN),
    getQueryableFields: async (object: string, context: any) => security.getReadableFields(object, context),
    canReadObject: async () => true,
    getReadFilter: async () => undefined,
  };
  const person = () => ({ userId: 'u_zhang', tenantId: organizationId, positions: ['org_member'], permissions: [] });
  const entries = (context: any) => engine.find(ACTIVITY, {
    where: { object_name: DEAL, record_id: deal }, orderBy: [{ field: 'timestamp', order: 'asc' }], context,
  }) as Promise<Row[]>;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use({
      name: 'test.security-double', version: '0.0.0',
      init: async (ctx: any) => ctx.registerService('security', security),
      start: async () => {},
    } as any);
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    const text = (label: string) => ({ type: 'text', label });
    engine.registry.registerObject({
      name: UNIT, label: 'Business Unit', nameField: 'name',
      fields: { name: text('Name'), kind: text('Kind'), parent_business_unit_id: { type: 'lookup', reference: UNIT, label: 'Parent' } },
    } as any, PACKAGE);
    if (!engine.registry.getObject(USER)) {
      engine.registry.registerObject({
        name: USER, label: 'User', nameField: 'name', ownership: 'none',
        fields: { name: text('Name'), primary_business_unit_id: { type: 'lookup', reference: UNIT, label: 'Primary Unit' } },
      } as any, PACKAGE);
    }
    engine.registry.registerObject({ name: DEAL, label: 'Deal', fields: { name: text('Name') } } as any, PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    organizationId = String((await engine.find('sys_organization', { context: { ...SYS, positions: [], permissions: [] } }) as Row[])[0]!.id);
    const unit = async (id: string, name: string, parent?: string) => {
      await engine.insert(UNIT, {
        id, name, kind: 'company', organization_id: organizationId, ...(parent ? { parent_business_unit_id: parent } : {}),
      }, { context: SYS });
    };
    await unit('bu_group', 'Apex Group');
    await unit('bu_east', 'East Co', 'bu_group');
    await unit('bu_south', 'South Co', 'bu_group');
    deal = String((await engine.insert(DEAL, { name: 'Contoso', [COLUMN]: 'bu_east' }, { context: person() } as any) as Row).id);
    const report = await moveRecordsToCompany(engine as unknown as MoveCompanyEngine, DEAL, [deal], 'bu_south', person());
    expect(report).toMatchObject({ updated: 1, failures: [] });
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('has an entry with the person, the time, and both companies by id', async () => {
    const moved = (await entries(person())).filter((r) => r.type === 'updated');
    expect(moved).toHaveLength(1);
    const [entry] = moved as [Row];
    expect(entry.actor_id).toBe('u_zhang');
    expect(entry.timestamp).toBeTruthy();
    expect(meta(entry).old).toEqual({ [COLUMN]: 'bu_east' });
    expect(meta(entry).new).toEqual({ [COLUMN]: 'bu_south' });
  });

  it('its text says that the company changed and names neither, so a search of the texts finds no company', async () => {
    const [entry] = (await entries(SYS)).filter((r) => r.type === 'updated') as [Row];
    expect(entry.summary).toBe('Updated Deal "Contoso": Owning Company');
    expect(meta(entry).summary_message).toMatchObject({ key: 'activityUpdatedFields' });
    expect(JSON.stringify(entry)).not.toMatch(/East Co|South Co/);
    expect(titleSourceFieldsOf((engine as any).getSchema(DEAL))).not.toContain(COLUMN);
  });

  it('a reader who may not read the column gets no entry of the move, as for any change that is all withheld', async () => {
    const served = await entries({ ...person(), userId: 'u_narrowed' });
    expect(served.map((r) => r.type)).toEqual(['created']);
    expect((await entries(person())).map((r) => r.type)).toEqual(['created', 'updated']);
  });

  it('the entry of the new record says nothing about its company, as before', async () => {
    const created = (await entries(SYS)).find((r) => r.type === 'created')!;
    expect(Object.keys(meta(created).new)).toContain('name');
    expect(Object.keys(meta(created).new)).not.toContain(COLUMN);
  });

  it('[#47830] a record without a company that gets its owner names both in one entry, one by one and many at once', async () => {
    await engine.insert(USER, { id: 'u_li', name: 'Li', primary_business_unit_id: 'bu_south' }, { context: SYS });
    const waiting = async (name: string) => String((await engine.insert(
      DEAL, { name, organization_id: organizationId }, { context: SYS } as any) as Row).id);
    const one = await waiting('One');
    const many = [await waiting('Many 1'), await waiting('Many 2')];
    await engine.update(DEAL, { id: one, owner_id: 'u_li' }, { context: person() } as any);
    await engine.update(DEAL, { owner_id: 'u_li' }, { where: { id: { $in: many } }, multi: true, context: person() } as any);
    for (const id of [one, ...many]) {
      const updated = await engine.find(ACTIVITY, {
        where: { object_name: DEAL, record_id: id, type: 'updated' }, context: SYS,
      }) as Row[];
      expect(updated).toHaveLength(1);
      expect(meta(updated[0]!).old).toEqual({ owner_id: null, [COLUMN]: null });
      expect(meta(updated[0]!).new).toEqual({ owner_id: 'u_li', [COLUMN]: 'bu_south' });
      expect(JSON.stringify(updated[0])).not.toMatch(/South Co/);
    }
  });
});

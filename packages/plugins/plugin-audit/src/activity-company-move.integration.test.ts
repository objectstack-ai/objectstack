// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] A record moved to another company says so in its history:
 * who moved it, when, from which company and to which. Its company is a column
 * the platform keeps (hidden, read-only, system), and those are left out of an
 * activity entry; this one is let through on a change, and only on a change.
 *
 * The real engine over a real SQLite driver with the real `AuditPlugin`: the
 * move is `moveRecordsToCompany`'s, the entry is read back as a person reads it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectKernel, moveRecordsToCompany, type MoveCompanyEngine } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AuditPlugin } from './audit-plugin.js';
import { readerWithheldReferencedTitle, titleSourceFieldsOf } from './parent-field-query-guard.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ACTIVITY = 'sys_activity';
const DEAL = 'acm_deal';
const UNIT = 'sys_business_unit';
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
    getReadableFields: async (object: string) => fieldsOf(object),
    getQueryableFields: async (object: string) => fieldsOf(object),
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

  it('has an entry with the person, the time, and both companies by name', async () => {
    const moved = (await entries(person())).filter((r) => r.type === 'updated');
    expect(moved).toHaveLength(1);
    const [entry] = moved as [Row];
    expect(entry.actor_id).toBe('u_zhang');
    expect(entry.timestamp).toBeTruthy();
    expect(meta(entry).old).toEqual({ [COLUMN]: 'bu_east' });
    expect(meta(entry).new).toEqual({ [COLUMN]: 'bu_south' });
    expect(meta(entry).summary_message.changes).toEqual([{ field: COLUMN, from: { text: 'East Co' }, to: { text: 'South Co' } }]);
    expect(entry.summary).toMatch(/East Co.*South Co/);
  });

  it('the entry of the new record says nothing about its company, as before', async () => {
    const created = (await entries(SYS)).find((r) => r.type === 'created')!;
    expect(Object.keys(meta(created).new)).toContain('name');
    expect(Object.keys(meta(created).new)).not.toContain(COLUMN);
  });

  it('a system without business units is not asked about the company: no text there names one', async () => {
    const asked: string[][] = [];
    const titles = async (_parent: string, sources: readonly string[]) => { asked.push([...sources]); return true; };
    const registry = (known: boolean) => ({
      getSchema: (name: string) => (name === UNIT && !known ? undefined : (engine as any).getSchema(name)),
    });
    await readerWithheldReferencedTitle(registry(true) as any, titles, DEAL);
    await readerWithheldReferencedTitle(registry(false) as any, titles, DEAL);
    await readerWithheldReferencedTitle({ getSchema: (name: string) => { if (name === UNIT) throw new Error('down'); return (engine as any).getSchema(name); } } as any, titles, DEAL);
    const [withUnits, without, unreadable] = asked as [string[], string[], string[]];
    expect(withUnits).toContain(COLUMN);
    expect(without).toEqual(withUnits.filter((field) => field !== COLUMN));
    // A registry that cannot answer keeps it judged.
    expect(unreadable).toEqual(withUnits);
  });

  it('a search of the texts asks whether the reader may see the companies they name', () => {
    const sources = titleSourceFieldsOf((engine as any).getSchema(DEAL));
    expect(sources).toContain(COLUMN);
    expect(sources).not.toContain('owning_business_unit_id');
    expect(sources).not.toContain('organization_id');
  });
});

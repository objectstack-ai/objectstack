// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D4] `UnitGrantReader`: what each grant row that names a business
 * unit gives a person, for the access explanation. On a REAL engine (ObjectQL +
 * SqlDriver over in-memory SQLite); the rows are held to the drivers' own
 * reading of the same rule, `unitGrantFilters` run as a query.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysBusinessUnitMember, SysOrganization } from '@objectstack/platform-objects/identity';
import { SysRecordShare } from './objects/sys-record-share.object.js';
import { CallerUnits } from './caller-units.js';
import { UnitGrantReader, unitGrantFilters } from './unit-grant-reader.js';
import type { SharingEngine } from './sharing-service.js';

const A = 'org_a';
const B = 'org_b';
const SYSTEM = { isSystem: true };
const OBJECT = 'deal';

let driver: SqlDriver;
let ql: ObjectQL;
let rows: Array<Record<string, unknown> & { id: string }>;

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.registerApp({
    id: 'com.objectstack.qa.unit-grant-reader', name: 'unit grant reader', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [SysOrganization, SysBusinessUnit, SysBusinessUnitMember, SysRecordShare],
  } as never);
  await ql.syncSchemas();
  const unit = (id: string, organization_id: string, parent: string | null = null) =>
    driver.create('sys_business_unit', { id, name: `The ${id} unit`, kind: 'department', active: true, parent_business_unit_id: parent, organization_id } as never);
  await unit('top', A);
  await unit('mid', A, 'top');
  await unit('low', A, 'mid');
  await unit('far', B);
  for (const [unitId, organization_id] of [['mid', A], ['far', B]] as const) {
    await driver.create('sys_business_unit_member', { id: `ann-${unitId}`, user_id: 'ann', business_unit_id: unitId, organization_id } as never);
  }
  // Every unit, by each row type, source and organization, and two rows that name no unit.
  let n = 0;
  const grant = (recipient_type: string, recipient_id: string, source: string, organization_id: string) => driver.create('sys_record_share', {
    id: `s${String(++n).padStart(2, '0')}`, grant_key: `k${n}`, object_name: 'deal', record_id: 'r1', recipient_type, recipient_id,
    access_level: 'read', source, organization_id,
  } as never);
  for (const type of ['business_unit', 'unit_and_subordinates']) {
    for (const id of ['top', 'mid', 'low', 'far', 'gone']) {
      for (const source of ['rule', 'manual']) for (const organization of [A, B]) await grant(type, id, source, organization);
    }
  }
  await grant('user', 'ann', 'manual', A);
  await grant('position', 'mid', 'rule', A);
  rows = await ql.find('sys_record_share', { orderBy: [{ field: 'id', order: 'asc' }] }, { context: SYSTEM } as never) as never;
});
afterAll(async () => { await ql.destroy(); });

const readWith = (engine: unknown, askedBy: unknown) =>
  new UnitGrantReader(engine as SharingEngine).read({ object: OBJECT, userId: 'ann', rows, askedBy });

describe('[ADR-0170 D4] what a unit row gives a person', () => {
  it('says "reaches" for exactly the rows the same rule finds as a query', async () => {
    const answers = await readWith(ql, SYSTEM);
    const reached = rows.filter((_row, index) => answers[index]?.outcome === 'reaches').map(({ id }) => id);
    const found = await ql.find('sys_record_share', {
      where: { $or: unitGrantFilters(await new CallerUnits(ql as never).of('ann')) }, fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }],
    }, { context: SYSTEM } as never);
    expect(reached).toEqual(found.map(({ id }) => id));
    expect(rows.filter(({ id }) => reached.includes(id)).map((r) => `${r.recipient_type}:${r.recipient_id}@${r.organization_id}`)).toEqual([
      `business_unit:mid@${A}`, `business_unit:far@${B}`,
      `unit_and_subordinates:top@${A}`, `unit_and_subordinates:mid@${A}`, `unit_and_subordinates:far@${B}`,
    ]);
  });

  it('says of every other unit row whether it is outside, or written by no rule, and nothing of a row that names no unit', async () => {
    const answers = await readWith(ql, SYSTEM);
    rows.forEach((row, index) => {
      const named = `${row.recipient_type}:${row.recipient_id} ${row.source}`;
      if (row.recipient_type === 'user' || row.recipient_type === 'position') expect(answers[index], named).toBeNull();
      else if (row.source === 'manual') expect(answers[index]?.outcome, named).toBe('not_by_rule');
      else expect(['reaches', 'outside'], named).toContain(answers[index]?.outcome);
    });
  });

  it('names a unit the asker may read, and only then', async () => {
    const find = vi.fn(async (object: string, query: any) => {
      if (object === 'sys_business_unit' && query.context?.userId === 'asker') return [{ id: 'mid', name: 'The mid unit' }];
      if (object === 'sys_business_unit' && query.context?.userId === 'refused') throw new Error('no access');
      return ql.find(object, query);
    });
    const engine = new Proxy(ql, { get: (target, key) => (key === 'find' ? find : Reflect.get(target, key, target)) });
    const namesFor = async (askedBy: unknown) => [...new Set((await readWith(engine, askedBy)).flatMap((a) => a?.unitName ?? []))].sort();
    expect(await namesFor(SYSTEM)).toEqual(['The far unit', 'The low unit', 'The mid unit', 'The top unit']);
    expect(await namesFor({ userId: 'asker' })).toEqual(['The mid unit']);
    expect(await namesFor({ userId: 'refused' })).toEqual([]);
    expect(await namesFor(undefined)).toEqual([]);
  });

  it('admits nobody when the units cannot be read, says so, and logs it once', async () => {
    const find = async (object: string, query: any) => {
      if (object === 'sys_business_unit_member') throw new Error('the database did not answer');
      return ql.find(object, query);
    };
    const engine = new Proxy(ql, { get: (target, key) => (key === 'find' ? find : Reflect.get(target, key, target)) });
    const warn = vi.fn();
    const answers = await new UnitGrantReader(engine as never, { warn }).read({ object: OBJECT, userId: 'ann', rows, askedBy: SYSTEM });
    const outcomes = new Set(answers.map((a) => a?.outcome ?? null));
    expect(outcomes).toEqual(new Set(['units_unread', 'not_by_rule', null]));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('says that no row gives anything on an object where unit rows do not count', async () => {
    const engine = new Proxy(ql, { get: (target, key) => (key === 'getDriverForObject' ? () => undefined : Reflect.get(target, key, target)) });
    expect(new Set((await readWith(engine, SYSTEM)).map((answer) => answer?.outcome))).toEqual(new Set(['not_counted', undefined]));
  });

  it('reads a person\'s units once for all the records of one operation', async () => {
    const reads: string[] = [];
    const find = async (object: string, query: any) => { reads.push(object); return ql.find(object, query); };
    const reader = new UnitGrantReader(new Proxy(ql, { get: (target, key) => (key === 'find' ? find : Reflect.get(target, key, target)) }) as never);
    const first = await reader.read({ object: OBJECT, userId: 'ann', rows, askedBy: SYSTEM });
    const cost = reads.length;
    expect(await reader.read({ object: OBJECT, userId: 'ann', rows, askedBy: SYSTEM })).toEqual(first);
    expect(reads.slice(cost)).toEqual(['sys_business_unit']); // the names alone
  });

  it('gives a caller with no person nothing, and reads nothing when no row names a unit', async () => {
    const answers = await new UnitGrantReader(ql as never).read({ object: OBJECT, userId: null, rows, askedBy: SYSTEM });
    expect(answers.some((a) => a?.outcome === 'reaches')).toBe(false);
    const find = vi.fn();
    expect(await new UnitGrantReader({ find } as never).read({ object: OBJECT, userId: 'ann', rows: [{ recipient_type: 'user', recipient_id: 'ann' }], askedBy: SYSTEM })).toEqual([null]);
    expect(find).not.toHaveBeenCalled();
  });
});

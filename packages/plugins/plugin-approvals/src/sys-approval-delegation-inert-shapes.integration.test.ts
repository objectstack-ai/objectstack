// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An out-of-office delegation that could never reroute an approval is refused
 * at the write, naming the field.
 *
 * Two shapes used to land and then do nothing: a validity window that ends at
 * or before it starts (`isGrantActive` drops the row at every routing), and a
 * delegate who is the delegator (rerouting a slot onto the same person moves
 * nothing, so no substitute is recorded). Both were stored, and the delegator
 * believed their approvals were covered while they were not.
 *
 * The refusals are the object's declared `validations`, so every engine write
 * path judges them. An insert is judged by its own values, an update by the
 * stored row overlaid with the patch; an update that moves neither compared
 * column is not judged, so a row stored before the refusals existed keeps
 * taking unrelated edits.
 *
 * Measured on a REAL `ObjectQL` engine over a real SQL driver, with the
 * plugin's own delegation write guard bound: the guard stamps an omitted
 * delegator in `beforeInsert`, before validation, so a self-delegation that
 * leaves the delegator to the stamp is judged too. Refusals are read through
 * their ADR-0112 envelope (`resolveThrownHttpError`, the resolver both HTTP
 * doors answer with), never a bare `toThrow()`.
 *
 * The last block holds the same guard's rule on UPDATE, on the same harness: a
 * person other than the delegator may only end a delegation early or delete it.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';

import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { bindDelegationWriteGuard } from './lifecycle-hooks.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const DELEGATIONS = 'sys_approval_delegation';
const SYS = { isSystem: true, positions: [], permissions: [] } as const;
const ALICE = { userId: 'u_alice', positions: [], permissions: [] } as const;

const T0 = '2026-11-01T00:00:00.000Z';
const T1 = '2026-12-01T00:00:00.000Z';
const T2 = '2027-01-01T00:00:00.000Z';

const sysUser = {
  name: 'sys_user',
  label: 'User',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
  },
};

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  for (const def of [sysUser, SysApprovalDelegation]) {
    engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine as any);
  for (const id of ['u_alice', 'u_bob']) await engine.insert('sys_user', { id, name: id }, { context: SYS } as any);
  bindDelegationWriteGuard(engine as any);
  engines.push(engine);
  return { engine, driver };
}

type Harness = Awaited<ReturnType<typeof boot>>;

async function refusalOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the write to be refused, but it succeeded');
}

const ruleMessage = (name: string) =>
  (SysApprovalDelegation.validations as unknown as Array<{ name: string; message: string }>)
    .find((r) => r.name === name)!.message;

/** The ADR-0112 envelope an HTTP door answers this throw with, and the field the rule named. */
function expectRefusal(err: unknown, field: string, rule: string): void {
  const r = resolveThrownHttpError(err);
  const fields = (r.details?.fields ?? []) as any[];
  expect([r.status, r.code]).toEqual([400, 'VALIDATION_FAILED']);
  expect(fields.map((f) => [f.field, f.code])).toEqual([[field, 'rule_violation']]);
  expect(fields[0].constraint?.reason).not.toBe('unevaluable');
  const message = ruleMessage(rule);
  expect(String(fields[0].message).slice(0, message.length)).toBe(message);
}

const expectWindowRefusal = (err: unknown) => expectRefusal(err, 'valid_until', 'validity_window_order');
const expectSelfRefusal = (err: unknown) => expectRefusal(err, 'delegate_id', 'delegate_not_delegator');

async function rowsOf(h: Harness, id: string): Promise<any[]> {
  const rows = await h.engine.find(DELEGATIONS, { where: { id }, context: SYS as any } satisfies EngineQueryOptions);
  return Array.isArray(rows) ? rows : [];
}

const instant = (v: unknown) => (v == null ? v : new Date(v as string).toISOString());
const shapeOf = (row: any) => ({
  delegator_id: row?.delegator_id,
  delegate_id: row?.delegate_id,
  valid_from: instant(row?.valid_from),
  valid_until: instant(row?.valid_until),
});

describe('an insert that could never reroute an approval is refused', () => {
  for (const [who, context] of [['the delegator', ALICE], ['a system writer', SYS]] as const) {
    it(`NEGATIVE — ${who}: valid_until before valid_from is refused 400 on valid_until; nothing is stored`, async () => {
      const h = await boot();
      const err = await refusalOf(() => h.engine.insert(DELEGATIONS, {
        id: 'd_inv', delegator_id: 'u_alice', delegate_id: 'u_bob', valid_from: T1, valid_until: T0,
      }, { context } as any));
      expectWindowRefusal(err);
      expect(await rowsOf(h, 'd_inv')).toHaveLength(0);
    });

    it(`NEGATIVE — ${who}: the delegator as their own delegate is refused 400 on delegate_id; nothing is stored`, async () => {
      const h = await boot();
      const err = await refusalOf(() => h.engine.insert(DELEGATIONS, {
        id: 'd_self', delegator_id: 'u_alice', delegate_id: 'u_alice', valid_from: T0, valid_until: T1,
      }, { context } as any));
      expectSelfRefusal(err);
      expect(await rowsOf(h, 'd_self')).toHaveLength(0);
    });
  }

  it('NEGATIVE — equal bounds are refused: a window from t until t is empty', async () => {
    const h = await boot();
    const err = await refusalOf(() => h.engine.insert(DELEGATIONS, {
      id: 'd_eq', delegate_id: 'u_bob', valid_from: T1, valid_until: T1,
    }, { context: ALICE } as any));
    expectWindowRefusal(err);
    expect(await rowsOf(h, 'd_eq')).toHaveLength(0);
  });

  it('NEGATIVE — a self-delegation that leaves the delegator to the write guard\'s stamp is refused', async () => {
    const h = await boot();
    const err = await refusalOf(() => h.engine.insert(DELEGATIONS, {
      id: 'd_stamped', delegate_id: 'u_alice', valid_from: T0, valid_until: T1,
    }, { context: ALICE } as any));
    expectSelfRefusal(err);
    expect(await rowsOf(h, 'd_stamped')).toHaveLength(0);
  });

  it('CONTROL — a valid window and a different delegate lands', async () => {
    const h = await boot();
    await h.engine.insert(DELEGATIONS, { id: 'd_ok', delegate_id: 'u_bob', valid_from: T0, valid_until: T1 }, { context: ALICE } as any);
    expect(shapeOf((await rowsOf(h, 'd_ok'))[0])).toEqual({ delegator_id: 'u_alice', delegate_id: 'u_bob', valid_from: T0, valid_until: T1 });
  });

  it('CONTROL — an open-ended window lands: either bound alone, or none', async () => {
    const h = await boot();
    await h.engine.insert(DELEGATIONS, { id: 'd_from', delegate_id: 'u_bob', valid_from: T1 }, { context: ALICE } as any);
    await h.engine.insert(DELEGATIONS, { id: 'd_until', delegate_id: 'u_bob', valid_until: T0 }, { context: ALICE } as any);
    await h.engine.insert(DELEGATIONS, { id: 'd_none', delegate_id: 'u_bob' }, { context: ALICE } as any);
    expect(shapeOf((await rowsOf(h, 'd_from'))[0])).toMatchObject({ valid_from: T1, valid_until: null });
    expect(shapeOf((await rowsOf(h, 'd_until'))[0])).toMatchObject({ valid_from: null, valid_until: T0 });
    expect(shapeOf((await rowsOf(h, 'd_none'))[0])).toMatchObject({ valid_from: null, valid_until: null });
  });
});

describe('an update is judged by the stored row overlaid with the patch', () => {
  async function stored(h: Harness, id: string) {
    await h.engine.insert(DELEGATIONS, { id, delegate_id: 'u_bob', valid_from: T1, valid_until: T2 }, { context: ALICE } as any);
  }
  const STORED = { delegator_id: 'u_alice', delegate_id: 'u_bob', valid_from: T1, valid_until: T2 };

  it('NEGATIVE — moving valid_until to before the stored valid_from is refused; the row is unchanged', async () => {
    const h = await boot();
    await stored(h, 'd_move_until');
    expectWindowRefusal(await refusalOf(() => h.engine.update(DELEGATIONS, { id: 'd_move_until', valid_until: T0 }, { context: ALICE } as any)));
    expect(shapeOf((await rowsOf(h, 'd_move_until'))[0])).toEqual(STORED);
  });

  it('NEGATIVE — changing the delegate to the delegator is refused; the row is unchanged', async () => {
    const h = await boot();
    await stored(h, 'd_move_delegate');
    expectSelfRefusal(await refusalOf(() => h.engine.update(DELEGATIONS, { id: 'd_move_delegate', delegate_id: 'u_alice' }, { context: ALICE } as any)));
    expect(shapeOf((await rowsOf(h, 'd_move_delegate'))[0])).toEqual(STORED);
  });

  it('CONTROL — moving a bound within a valid window lands', async () => {
    const h = await boot();
    await stored(h, 'd_extend');
    await h.engine.update(DELEGATIONS, { id: 'd_extend', valid_from: T0 }, { context: ALICE } as any);
    expect(shapeOf((await rowsOf(h, 'd_extend'))[0])).toEqual({ ...STORED, valid_from: T0 });
  });

  it('a row stored inert before the refusals existed takes an unrelated edit; repairing it lands', async () => {
    const h = await boot();
    // Stored beneath the engine, the way a row written before the refusals
    // existed sits in a deployed table.
    await h.driver.create(DELEGATIONS, {
      id: 'd_legacy', delegator_id: 'u_alice', delegate_id: 'u_alice', valid_from: T2, valid_until: T1,
      organization_id: 'org_default',
    });
    await h.engine.update(DELEGATIONS, { id: 'd_legacy', reason: 'unrelated edit' }, { context: ALICE } as any);
    expect((await rowsOf(h, 'd_legacy'))[0]).toMatchObject({ reason: 'unrelated edit' });

    await h.engine.update(DELEGATIONS, { id: 'd_legacy', delegate_id: 'u_bob', valid_until: T2.replace('2027', '2028') }, { context: ALICE } as any);
    expect(shapeOf((await rowsOf(h, 'd_legacy'))[0])).toEqual({
      delegator_id: 'u_alice', delegate_id: 'u_bob', valid_from: T2, valid_until: '2028-01-01T00:00:00.000Z',
    });
  });
});

/**
 * A delegation is self-managed, on the real update path: a person other than
 * the delegator may end it (an earlier `valid_until`, and nothing else) or
 * delete it. The write guard judges the STORED row, which the engine binds as
 * `previous` on a by-id update and, per matched row, on a predicate update.
 *
 * No permission engine is composed here, so every row reaches the guard: who
 * may reach a row at all is `approval-delegation-own-rows.dogfood.test.ts`'s.
 */
describe('a delegation is self-managed: someone else may only end it early or delete it', () => {
  const OTHER = { userId: 'u_other', positions: [], permissions: [] } as const;
  const MID = '2026-12-15T00:00:00.000Z';
  const LATER = '2027-06-01T00:00:00.000Z';
  const ROW = { delegator_id: 'u_alice', delegate_id: 'u_bob', valid_from: T1, valid_until: T2, reason: 'leave' };

  async function bootWith(row: Record<string, unknown> = {}) {
    const h = await boot();
    for (const id of ['u_other', 'u_cara']) await h.engine.insert('sys_user', { id, name: id }, { context: SYS } as any);
    await h.engine.insert(DELEGATIONS, { id: 'd1', ...ROW, ...row }, { context: SYS } as any);
    return h;
  }
  const write = (h: Harness, context: unknown, patch: Record<string, unknown>) =>
    h.engine.update(DELEGATIONS, { id: 'd1', ...patch }, { context } as any);
  const storedRow = async (h: Harness, id = 'd1') => (await rowsOf(h, id))[0];

  /** Refused with the ADR-0112 envelope and an end-user sentence, and the row is byte-for-byte what it was. */
  async function expectSelfManagedRefusal(h: Harness, run: () => Promise<unknown>, ids = ['d1']) {
    const before = await Promise.all(ids.map((id) => storedRow(h, id)));
    const err = await refusalOf(run);
    const r = resolveThrownHttpError(err);
    expect([r.status, r.code]).toEqual([403, 'FORBIDDEN']);
    expect((err as any).userMessage).toBe(BUILTIN_OPERATION_MESSAGES.en.approval_delegation_not_delegator);
    expect(await Promise.all(ids.map((id) => storedRow(h, id)))).toEqual(before);
  }

  it.each([
    ['the delegate', { delegate_id: 'u_cara' }],
    ['the start', { valid_from: T0 }],
    ['a cleared start', { valid_from: null }],
    ['the reason', { reason: 'edited' }],
    ['a cleared reason', { reason: null }],
    ['the organization', { organization_id: null }],
    ['the delegator, to themselves', { delegator_id: 'u_other' }],
    ['a later end', { valid_until: LATER }],
    ['a cleared end', { valid_until: null }],
    ['a blank end', { valid_until: '' }],
    ['an unparseable end', { valid_until: 'soon' }],
    ['an earlier end together with the delegate', { valid_until: MID, delegate_id: 'u_cara' }],
    ['an earlier end together with the start', { valid_until: MID, valid_from: T0 }],
    ['an earlier end together with the delegator', { valid_until: MID, delegator_id: 'u_other' }],
  ])('NEGATIVE — someone else changing %s is refused; the row is unchanged', async (_what, patch) => {
    const h = await bootWith();
    await expectSelfManagedRefusal(h, () => write(h, OTHER, patch));
  });

  it('someone else ends it early: only the end moves', async () => {
    const h = await bootWith();
    await write(h, OTHER, { valid_until: MID });
    expect(await storedRow(h)).toMatchObject({ delegator_id: 'u_alice', delegate_id: 'u_bob', reason: 'leave' });
    expect(shapeOf(await storedRow(h))).toMatchObject({ valid_from: T1, valid_until: MID });
  });

  it('an open-ended delegation takes any end from someone else', async () => {
    const h = await bootWith({ valid_until: null });
    await write(h, OTHER, { valid_until: LATER });
    expect(shapeOf(await storedRow(h))).toMatchObject({ valid_from: T1, valid_until: LATER });
  });

  it('compares instants, not spellings: the same characters in another zone are a later end', async () => {
    const h = await bootWith();
    // As text this sorts before the stored end; as an instant it is one hour after it.
    await expectSelfManagedRefusal(h, () => write(h, OTHER, { valid_until: '2026-12-31T23:00:00-02:00' }));
    await write(h, OTHER, { valid_until: '2027-01-01T01:00:00+02:00' });
    expect(shapeOf(await storedRow(h)).valid_until).toBe('2026-12-31T23:00:00.000Z');
  });

  it('a column resent with its stored value is not a change', async () => {
    const h = await bootWith();
    await write(h, OTHER, { ...ROW, valid_from: '2026-12-01T01:00:00+01:00', valid_until: MID });
    expect(await storedRow(h)).toMatchObject({ delegator_id: 'u_alice', delegate_id: 'u_bob', reason: 'leave' });
    expect(shapeOf(await storedRow(h))).toMatchObject({ valid_from: T1, valid_until: MID });
    await expectSelfManagedRefusal(h, () => write(h, OTHER, { ...ROW, valid_until: T0.replace('2026', '2028') }));
  });

  it('someone else deletes it', async () => {
    const h = await bootWith();
    await h.engine.delete(DELEGATIONS, { where: { id: 'd1' }, context: OTHER } as any);
    expect(await rowsOf(h, 'd1')).toEqual([]);
  });

  it('a predicate update over the caller\'s own rows and another person\'s is refused whole', async () => {
    const h = await bootWith();
    await h.engine.insert(DELEGATIONS, { id: 'd2', ...ROW, delegator_id: 'u_other' }, { context: SYS } as any);
    const multi = (patch: Record<string, unknown>, where: unknown = { delegate_id: 'u_bob' }) =>
      h.engine.update(DELEGATIONS, patch, { where, multi: true, context: OTHER } as any);
    await expectSelfManagedRefusal(h, () => multi({ reason: 'bulk' }), ['d1', 'd2']);
    await expectSelfManagedRefusal(h, () => multi({ valid_until: LATER }), ['d1', 'd2']);
    await expectSelfManagedRefusal(h, () => multi({ delegate_id: 'u_cara' }, undefined), ['d1', 'd2']);
    await expectSelfManagedRefusal(h, () => multi({ delegate_id: 'u_cara' }, { id: { $in: ['d1', 'd2'] } }), ['d1', 'd2']);
    // CONTROL — their own rows alone, and an earlier end on every row.
    await multi({ reason: 'bulk' }, { delegator_id: 'u_other' });
    expect((await storedRow(h, 'd2')).reason).toBe('bulk');
    await multi({ valid_until: MID });
    for (const id of ['d1', 'd2']) expect(shapeOf(await storedRow(h, id)).valid_until).toBe(MID);
  });

  it('CONTROL — the delegator and a system writer change every column', async () => {
    for (const context of [ALICE, SYS]) {
      const h = await bootWith();
      await write(h, context, { delegate_id: 'u_cara', valid_from: T0, valid_until: LATER, reason: 'edited' });
      expect(await storedRow(h)).toMatchObject({ delegate_id: 'u_cara', reason: 'edited' });
      expect(shapeOf(await storedRow(h))).toMatchObject({ valid_from: T0, valid_until: LATER });
      await write(h, context, { valid_until: null });
      expect(shapeOf(await storedRow(h)).valid_until).toBeNull();
    }
  });

  it('a row that does not exist answers not-found, not the refusal', async () => {
    const h = await bootWith();
    const err = await refusalOf(() => h.engine.update(DELEGATIONS, { id: 'd_none', reason: 'x' }, { context: OTHER } as any));
    const r = resolveThrownHttpError(err);
    expect([r.status, r.code]).toEqual([404, 'RECORD_NOT_FOUND']);
  });
});

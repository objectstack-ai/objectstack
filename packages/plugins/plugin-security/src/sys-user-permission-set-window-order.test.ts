// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0091 D1/D2] A permission-set assignment's validity window is half-open,
 * `[valid_from, valid_until)`, so a window whose end is not after its start is
 * empty: the grant can never confer anything. `sys_user_permission_set` refuses
 * to store one.
 *
 * What the write door did before the object declared the refusal (measured on
 * this harness): every write below landed — an inverted or empty window was
 * stored, from a system and a non-system writer alike, and the resolver then
 * dropped the grant at every evaluation, so an administrator who mistyped a
 * date was told nothing.
 *
 * The refusal judges the window the write leaves behind: an insert by its own
 * two bounds, an update by the stored row overlaid with the patch. An update
 * that moves neither bound is not judged, so a row stored before the refusal
 * existed does not block an unrelated edit — repairing it is the only write
 * that has to state a valid window.
 *
 * An insert is judged with `previous` bound to `null` — the clause
 * `previous == null` is how the rule says "this write makes the window" — so
 * the refusal carries the rule's own message on insert exactly as on update.
 *
 * Measured on a REAL `ObjectQL` engine over a real SQL driver with the REAL
 * `SecurityPlugin` started on it, the harness `grant-permission-set-name.test.ts`
 * uses: what is pinned is what the write door does, and a double would answer
 * for none of it. Refusals are identified by their ADR-0112 envelope — `code`
 * and `status`, read through `resolveThrownHttpError`, the resolver both HTTP
 * doors answer with — never by a bare `toThrow()`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import type { PermissionSet } from '@objectstack/spec/security';

import { SecurityPlugin } from './security-plugin.js';
import { SysUser, SysMember } from '@objectstack/platform-objects/identity';
import { SysPosition } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';
import { provisionRigUsers } from './__tests__/rig-users.testkit.js';

const MEMBER_DEFAULT = { name: 'member_default', label: 'Member', objects: {} } as unknown as PermissionSet;
const QA_ADMIN = {
  name: 'qa_admin',
  label: 'QA Admin',
  objects: {
    '*': {
      allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true,
      viewAllRecords: true, modifyAllRecords: true,
    },
  },
} as unknown as PermissionSet;

const SYS = { isSystem: true } as const;
const ADMIN = { userId: 'u_admin', positions: [], permissions: ['qa_admin'] };
const GRANTS = 'sys_user_permission_set';

// Far ahead, so what is judged is the ORDER of the bounds: a new grant whose end
// has already passed is refused on its own (`grant-exception-terms.test.ts`).
const T0 = '2098-11-01T00:00:00.000Z';
const T1 = '2098-12-01T00:00:00.000Z';
const T2 = '2099-01-01T00:00:00.000Z';

/** [#29029] Every user this suite's writes name or act as: each gets a `sys_user` row. */
const RIG_USERS = [
  'u_admin', 'u_b1', 'u_b2', 'u_eq', 'u_from', 'u_g_from', 'u_g_m1', 'u_g_m2', 'u_g_move',
  'u_g_until', 'u_inv', 'u_legacy', 'u_none', 'u_ok', 'u_until',
];

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.grant-window-order',
    name: 'Grant window order',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [SysPosition, SysUserPosition, SysPermissionSet, SysPositionPermissionSet, SysUserPermissionSet, SysMember],
  } as any);
  await engine.syncSchemas();
  // The organization-less holdings and rows below exist only on a store built
  // before 18.x (ADR-0131 D1 makes a fresh tenant column NOT NULL): this is it.
  await relaxTenantColumns(engine, ['sys_user_permission_set']);
  for (const o of [SysUser, SysMember]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as never, 'qa.authz-read-set');
  }
  // [#29029] Each grant's holder is a user the writer reads, so the window
  // order is what is measured.
  await provisionRigUsers(engine, RIG_USERS);
  engines.push(engine);

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      // The catalog reads a set by name (ADR-0150 D3): served from the same list.
      get: async (type: string, name: string) =>
        (type === 'permission' ? ([MEMBER_DEFAULT, QA_ADMIN]).find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER_DEFAULT, QA_ADMIN],
    },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: vi.fn(),
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx);
  await plugin.start(ctx);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);

  // [ADR-0131 D3/D4] The set a grant names lives in the catalog (the registry).
  engine.registry.registerItem('permission', { name: 'qa_alpha', label: 'qa_alpha' } as any, 'name' as any, 'qa.window-order');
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

/** The ADR-0112 envelope an HTTP door answers this throw with. */
function envelopeOf(e: unknown) {
  const r = resolveThrownHttpError(e);
  return { status: r.status, code: r.code, fields: (r.details?.fields ?? []) as any[] };
}

/** The rule's own declared message — read off the object, never retyped here. */
const WINDOW_ORDER_MESSAGE = (SysUserPermissionSet.validations as unknown as Array<{ name: string; message: string }>)
  .find((r) => r.name === 'validity_window_order')!.message;

/** An administrator's grant states a reason; it is not what this suite measures. */
const REASON = 'QA fixture grant';

/**
 * The refusal is the RULE's verdict: its own message, and no `unevaluable`
 * reason. `rule_violation` alone does not say that — a rule that could not be
 * evaluated refuses under the same code, naming the CEL fault instead. On
 * insert that is what this rule answered while the insert path left `previous`
 * unbound: `previous == null` faulted `Unknown variable: previous`, and the
 * administrator read a fault where the rule's sentence belongs.
 */
function expectWindowRefusal(err: unknown): void {
  const env = envelopeOf(err);
  expect([env.status, env.code]).toEqual([400, 'VALIDATION_FAILED']);
  expect(env.fields.map((f) => [f.field, f.code])).toEqual([['valid_until', 'rule_violation']]);
  expect(env.fields[0].constraint?.reason).not.toBe('unevaluable');
  // Its opening: a multi-row update appends the row it refused, `(record ID)`.
  expect(String(env.fields[0].message).slice(0, WINDOW_ORDER_MESSAGE.length)).toBe(WINDOW_ORDER_MESSAGE);
}

async function grantsOf(h: Harness, userId: string): Promise<any[]> {
  const rows = await h.engine.find(GRANTS, { where: { user_id: userId }, context: SYS });
  return Array.isArray(rows) ? rows : [];
}

const instant = (v: unknown) => (v == null ? v : new Date(v as string).toISOString());
const windowOf = (row: any) => ({ valid_from: instant(row?.valid_from), valid_until: instant(row?.valid_until) });

describe('an insert is judged by the window it stores', () => {
  for (const [who, context] of [['a system writer', SYS], ['an administrator', ADMIN]] as const) {
    it(`NEGATIVE — ${who}: valid_until before valid_from is refused 400 VALIDATION_FAILED; nothing is stored`, async () => {
      const h = await boot();
      const err = await refusalOf(() => h.engine.insert(
        GRANTS, { user_id: 'u_inv', permission_set: 'qa_alpha', reason: REASON, valid_from: T1, valid_until: T0 }, { context } as any,
      ));
      expectWindowRefusal(err);
      expect(await grantsOf(h, 'u_inv')).toHaveLength(0);
    });
  }

  it('NEGATIVE — equal bounds are refused: [t, t) is empty', async () => {
    const h = await boot();
    const err = await refusalOf(() => h.engine.insert(
      GRANTS, { user_id: 'u_eq', permission_set: 'qa_alpha', reason: REASON, valid_from: T1, valid_until: T1 }, { context: ADMIN } as any,
    ));
    expectWindowRefusal(err);
    expect(await grantsOf(h, 'u_eq')).toHaveLength(0);
  });

  it('NEGATIVE — a batch with one inverted row is refused whole; nothing is stored', async () => {
    const h = await boot();
    const err = await refusalOf(() => h.engine.insert(GRANTS, [
      { user_id: 'u_b1', permission_set: 'qa_alpha', reason: REASON, valid_from: T0, valid_until: T1 },
      { user_id: 'u_b2', permission_set: 'qa_alpha', reason: REASON, valid_from: T2, valid_until: T1 },
    ], { context: ADMIN } as any));
    expectWindowRefusal(err);
    expect(await grantsOf(h, 'u_b1')).toHaveLength(0);
    expect(await grantsOf(h, 'u_b2')).toHaveLength(0);
  });

  it('a valid window lands', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, { user_id: 'u_ok', permission_set: 'qa_alpha', reason: REASON, valid_from: T0, valid_until: T1 }, { context: ADMIN } as any);
    expect(windowOf((await grantsOf(h, 'u_ok'))[0])).toEqual({ valid_from: T0, valid_until: T1 });
  });

  // An administrator's grant must state its end (`grant-exception-terms.ts`), so
  // the two rows with none are a system writer's.
  it('one bound alone lands, either one; no window at all lands', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, { user_id: 'u_from', permission_set: 'qa_alpha', valid_from: T1 }, { context: SYS } as any);
    await h.engine.insert(GRANTS, { user_id: 'u_until', permission_set: 'qa_alpha', reason: REASON, valid_until: T0 }, { context: ADMIN } as any);
    await h.engine.insert(GRANTS, { user_id: 'u_none', permission_set: 'qa_alpha' }, { context: SYS } as any);
    expect(windowOf((await grantsOf(h, 'u_from'))[0])).toEqual({ valid_from: T1, valid_until: null });
    expect(windowOf((await grantsOf(h, 'u_until'))[0])).toEqual({ valid_from: null, valid_until: T0 });
    expect(windowOf((await grantsOf(h, 'u_none'))[0])).toEqual({ valid_from: null, valid_until: null });
  });
});

describe('an update is judged by the stored row overlaid with the patch', () => {
  async function stored(h: Harness, id: string, window: Record<string, string>) {
    await h.engine.insert(GRANTS, { id, user_id: `u_${id}`, permission_set: 'qa_alpha', ...window }, { context: SYS } as any);
  }

  it('NEGATIVE — moving valid_until to before the stored valid_from is refused; the stored row is unchanged', async () => {
    const h = await boot();
    await stored(h, 'g_until', { valid_from: T1, valid_until: T2 });
    const err = await refusalOf(() => h.engine.update(GRANTS, { id: 'g_until', valid_until: T0 }, { context: ADMIN } as any));
    expectWindowRefusal(err);
    expect(windowOf((await grantsOf(h, 'u_g_until'))[0])).toEqual({ valid_from: T1, valid_until: T2 });
  });

  it('NEGATIVE — moving valid_from to the stored valid_until is refused (a system writer too); the stored row is unchanged', async () => {
    const h = await boot();
    await stored(h, 'g_from', { valid_from: T0, valid_until: T1 });
    const err = await refusalOf(() => h.engine.update(GRANTS, { id: 'g_from', valid_from: T1 }, { context: SYS } as any));
    expectWindowRefusal(err);
    expect(windowOf((await grantsOf(h, 'u_g_from'))[0])).toEqual({ valid_from: T0, valid_until: T1 });
  });

  it('NEGATIVE — a multi-row update that inverts the windows it matches is refused; no row moves', async () => {
    const h = await boot();
    await stored(h, 'g_m1', { valid_from: T1, valid_until: T2 });
    await stored(h, 'g_m2', { valid_from: T1 });
    const err = await refusalOf(() => h.engine.update(
      GRANTS, { valid_until: T0 }, { where: { permission_set: 'qa_alpha' }, multi: true, context: SYS } as any,
    ));
    expectWindowRefusal(err);
    expect(windowOf((await grantsOf(h, 'u_g_m1'))[0])).toEqual({ valid_from: T1, valid_until: T2 });
    expect(windowOf((await grantsOf(h, 'u_g_m2'))[0])).toEqual({ valid_from: T1, valid_until: null });
  });

  it('moving a bound within a valid window lands', async () => {
    const h = await boot();
    await stored(h, 'g_move', { valid_from: T0, valid_until: T1 });
    await h.engine.update(GRANTS, { id: 'g_move', valid_until: T2 }, { context: ADMIN } as any);
    expect(windowOf((await grantsOf(h, 'u_g_move'))[0])).toEqual({ valid_from: T0, valid_until: T2 });
  });

  it('a row stored with an inverted window does not block an update that moves neither bound; repairing it lands', async () => {
    const h = await boot();
    // A row the refusal never judged — stored beneath the engine, the way a
    // row written before the refusal existed sits in a deployed table.
    await h.driver.create(GRANTS, {
      id: 'g_legacy', user_id: 'u_legacy', permission_set: 'qa_alpha', valid_from: T1, valid_until: T0,
    });
    expect(windowOf((await grantsOf(h, 'u_legacy'))[0]), 'the legacy row is stored inverted').toEqual({ valid_from: T1, valid_until: T0 });

    await h.engine.update(GRANTS, { id: 'g_legacy', reason: 'unrelated edit' }, { context: ADMIN } as any);
    expect((await grantsOf(h, 'u_legacy'))[0]).toMatchObject({ reason: 'unrelated edit' });

    // Moving one bound still leaves it inverted: refused.
    expectWindowRefusal(await refusalOf(() => h.engine.update(GRANTS, { id: 'g_legacy', valid_until: T0.replace('11-01', '11-15') }, { context: ADMIN } as any)));
    // Moving it past the other bound repairs it.
    await h.engine.update(GRANTS, { id: 'g_legacy', valid_until: T2 }, { context: ADMIN } as any);
    expect(windowOf((await grantsOf(h, 'u_legacy'))[0])).toEqual({ valid_from: T1, valid_until: T2 });
  });
});

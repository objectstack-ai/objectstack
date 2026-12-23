// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A permission set granted to a person directly states its end date and its
 * reason, and has not ended already ([ADR-0091 D1/D2] such a grant would confer
 * nothing). Measured on a REAL `ObjectQL`
 * engine over a real SQL driver with the REAL `SecurityPlugin` started on it,
 * the harness `sys-user-permission-set-window-order.test.ts` uses.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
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
import { markAccountCreationGrant } from '@objectstack/core';
import {
  GRANT_END_PASSED_COPY, GRANT_END_REQUIRED_COPY, GRANT_REASON_REQUIRED_COPY, grantEndPassedMessage,
} from './grant-exception-terms.js';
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


/** [#29029] Every user this suite's writes name or act as: each gets a `sys_user` row. */
const RIG_USERS = ['u_admin', 'u_1', 'u_2'];

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot(grantObject: unknown = SysUserPermissionSet) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.grant-exception-terms',
    name: 'Grant exception terms',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [SysPosition, SysUserPosition, SysPermissionSet, SysPositionPermissionSet, grantObject, SysMember],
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
  for (const name of ['qa_alpha', 'qa_beta']) {
    engine.registry.registerItem('permission', { name, label: name } as any, 'name' as any, 'qa.exception-terms');
  }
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

const HOUR = 3_600_000;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const REASON = 'Quarter-end close';
/** A grant that states a reason; the end date is each case's own. */
const row = (extra: Record<string, unknown>, user_id = 'u_1') =>
  ({ user_id, permission_set: 'qa_alpha', reason: REASON, ...extra });

async function grantsOf(h: Harness, userId = 'u_1'): Promise<any[]> {
  return (await h.engine.find(GRANTS, { where: { user_id: userId }, context: SYS })) as any[];
}

function expectFaults(err: unknown, faults: Array<[string, string]>, label?: string): void {
  const env = envelopeOf(err);
  expect([env.status, env.code], label).toEqual([400, 'VALIDATION_FAILED']);
  expect(env.fields.map((f) => [f.field, f.code]), label).toEqual(faults);
}

const expectEndPassed = (err: unknown): void => expectFaults(err, [['valid_until', 'invalid_value']]);

const NO_END: [string, string] = ['valid_until', 'required'];
const NO_REASON: [string, string] = ['reason', 'required'];

describe('a new grant that leaves its end date or its reason unsaid', () => {
  it('is refused 400 VALIDATION_FAILED, required at each one missing; nothing is stored', async () => {
    const h = await boot();
    const base = { user_id: 'u_1', permission_set: 'qa_alpha' };
    const cases: Array<[Record<string, unknown>, Array<[string, string]>]> = [
      [{}, [NO_END, NO_REASON]],
      [{ valid_until: null, reason: null }, [NO_END, NO_REASON]],
      [{ reason: REASON }, [NO_END]],
      [{ reason: REASON, valid_from: at(HOUR) }, [NO_END]],
      [{ valid_until: at(HOUR) }, [NO_REASON]],
      [{ valid_until: at(HOUR), reason: '   ' }, [NO_REASON]],
      [{ valid_until: at(-HOUR) }, [NO_REASON, ['valid_until', 'invalid_value']]],
    ];
    for (const [terms, faults] of cases) {
      expectFaults(
        await refusalOf(() => h.engine.insert(GRANTS, { ...base, ...terms }, { context: ADMIN } as any)),
        faults,
        JSON.stringify(terms),
      );
    }
    expect(await grantsOf(h)).toHaveLength(0);
  });

  it('refuses the whole array insert when one row carries it', async () => {
    const h = await boot();
    expectFaults(await refusalOf(() => h.engine.insert(
      GRANTS, [row({ valid_until: at(HOUR) }), row({}, 'u_2')], { context: ADMIN } as any,
    )), [NO_END]);
    expect(await grantsOf(h)).toHaveLength(0);
  });

  it("answers each field in the writer's language", async () => {
    const h = await boot();
    const err = await refusalOf(() => h.engine.insert(
      GRANTS, { user_id: 'u_1', permission_set: 'qa_alpha' }, { context: { ...ADMIN, locale: 'zh-CN' } } as any,
    ));
    expect(envelopeOf(err).fields.map((f) => f.message))
      .toEqual([GRANT_END_REQUIRED_COPY['zh-CN'], GRANT_REASON_REQUIRED_COPY['zh-CN']]);
  });

  it('a grant naming no permission set is told that, by the engine', async () => {
    const h = await boot();
    const env = envelopeOf(await refusalOf(() => h.engine.insert(GRANTS, { user_id: 'u_1' }, { context: ADMIN } as any)));
    expect(env.fields.map((f) => [f.field, f.code])).toEqual([['permission_set', 'required']]);
  });
});

describe("the set a new account starts with (Create User, Add SSO users)", () => {
  const starts = { user_id: 'u_1', permission_set: 'qa_alpha' };

  it('is stored with no end date and no reason when the write is marked for that user', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, starts, { context: markAccountCreationGrant(ADMIN, 'u_1') } as any);
    expect(await grantsOf(h)).toHaveLength(1);
  });

  it('the mark speaks for no one else, and excuses no passed end date', async () => {
    const h = await boot();
    const context = markAccountCreationGrant(ADMIN, 'u_1');
    expectFaults(await refusalOf(() => h.engine.insert(GRANTS, { ...starts, user_id: 'u_2' }, { context } as any)), [NO_END, NO_REASON]);
    expectEndPassed(await refusalOf(() => h.engine.insert(GRANTS, { ...starts, valid_until: at(-HOUR) }, { context } as any)));
  });

  it('nothing a request body can carry sets it: the same words in JSON are refused', async () => {
    const h = await boot();
    const context = JSON.parse(JSON.stringify({ ...ADMIN, accountCreationGrant: 'u_1', 'objectstack.core.accountCreationGrant': 'u_1' }));
    expectFaults(await refusalOf(() => h.engine.insert(GRANTS, starts, { context } as any)), [NO_END, NO_REASON]);
  });

  it('is stored as one; a grant made any other way is not, whatever the caller sends', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, starts, { context: markAccountCreationGrant(ADMIN, 'u_1') } as any);
    await h.engine.insert(GRANTS, row({ valid_until: at(HOUR), granted_at_account_creation: true }, 'u_2'), { context: ADMIN } as any);
    expect((await grantsOf(h)).map((g) => g.granted_at_account_creation)).toEqual([true]);
    const [other] = await grantsOf(h, 'u_2');
    expect(other).toBeDefined();
    expect(other.granted_at_account_creation ?? null).toBeNull();
  });

  it('a later write neither claims nor clears the record; pointing the grant at another set clears it', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, { id: 'g_new', ...starts }, { context: markAccountCreationGrant(ADMIN, 'u_1') } as any);
    await h.engine.insert(GRANTS, { id: 'g_old', ...starts, user_id: 'u_2' }, { context: SYS } as any);
    const patch = (id: string, data: Record<string, unknown>) => h.engine.update(GRANTS, { id, ...data }, { context: ADMIN } as any);
    const recorded = async (userId: string) => (await grantsOf(h, userId))[0].granted_at_account_creation ?? null;

    await patch('g_new', { reason: 'Starts with it', granted_at_account_creation: false });
    await patch('g_old', { reason: 'Before the rule', granted_at_account_creation: true });
    expect([await recorded('u_1'), await recorded('u_2')]).toEqual([true, null]);

    await patch('g_new', { permission_set: 'qa_beta', valid_until: at(HOUR), reason: REASON });
    expect((await grantsOf(h))[0].permission_set).toBe('qa_beta');
    expect(await recorded('u_1')).toBeNull();
  });

  it('a table declared without the column takes the grant with no record of it', async () => {
    const { granted_at_account_creation: _omitted, ...fields } = SysUserPermissionSet.fields as Record<string, unknown>;
    const h = await boot({ ...SysUserPermissionSet, fields });
    await h.engine.insert(GRANTS, starts, { context: markAccountCreationGrant(ADMIN, 'u_1') } as any);
    const [stored] = await grantsOf(h);
    expect(stored.permission_set).toBe('qa_alpha');
    expect(stored).not.toHaveProperty('granted_at_account_creation');
  });
});

describe('an update', () => {
  /** An open-ended grant with no reason, as rows written before this rule are stored. */
  const legacy = (h: Harness, id: string, user_id = 'u_1') =>
    h.engine.insert(GRANTS, { id, user_id, permission_set: 'qa_alpha' }, { context: SYS } as any);
  const patch = (h: Harness, id: string, data: Record<string, unknown>) =>
    h.engine.update(GRANTS, { id, ...data }, { context: ADMIN } as any);

  it('that clears an end date or a reason the row has is refused; the row is unchanged', async () => {
    const h = await boot();
    const until = at(HOUR);
    await h.engine.insert(GRANTS, { id: 'g_1', ...row({ valid_until: until }) }, { context: ADMIN } as any);
    expectFaults(await refusalOf(() => patch(h, 'g_1', { valid_until: null })), [NO_END]);
    expectFaults(await refusalOf(() => patch(h, 'g_1', { reason: '' })), [NO_REASON]);
    expectFaults(await refusalOf(() => patch(h, 'g_1', { valid_until: null, reason: null })), [NO_END, NO_REASON]);
    expectFaults(await refusalOf(() => h.engine.update(
      GRANTS, { reason: null }, { where: { permission_set: 'qa_alpha' }, multi: true, context: ADMIN } as any,
    )), [NO_REASON], 'by predicate');
    const [stored] = await grantsOf(h);
    expect([new Date(stored.valid_until).toISOString(), stored.reason]).toEqual([until, REASON]);
  });

  it('of a row that has neither lands: an unrelated edit, an echo of the empty terms, and filling in one of them', async () => {
    const h = await boot();
    await legacy(h, 'g_1');
    await patch(h, 'g_1', { valid_from: at(-HOUR) });
    await patch(h, 'g_1', { user_id: 'u_1', permission_set: 'qa_alpha', valid_until: null, reason: null });
    const until = at(HOUR);
    await patch(h, 'g_1', { valid_until: until });
    const [stored] = await grantsOf(h);
    expect([new Date(stored.valid_until).toISOString(), stored.reason ?? null]).toEqual([until, null]);
  });

  it('that points a grant at another user or another set is judged as a new grant, on the row it leaves', async () => {
    const h = await boot();
    await legacy(h, 'g_1');
    expectFaults(await refusalOf(() => patch(h, 'g_1', { user_id: 'u_2' })), [NO_END, NO_REASON]);
    expectFaults(await refusalOf(() => patch(h, 'g_1', { permission_set: 'qa_beta', reason: REASON })), [NO_END]);
    expect((await grantsOf(h))[0]).toMatchObject({ user_id: 'u_1', permission_set: 'qa_alpha' });

    await patch(h, 'g_1', { user_id: 'u_2', valid_until: at(HOUR), reason: REASON });
    expect(await grantsOf(h, 'u_2')).toHaveLength(1);
    // Both terms are on the row by now, so naming another set needs neither again.
    await patch(h, 'g_1', { permission_set: 'qa_beta' });
    expect((await grantsOf(h, 'u_2'))[0]).toMatchObject({ permission_set: 'qa_beta', reason: REASON });
  });

  it('that points an ended grant at another user is refused: it would give no access', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, { id: 'g_1', ...row({ valid_until: at(-HOUR) }) }, { context: SYS } as any);
    expectEndPassed(await refusalOf(() => patch(h, 'g_1', { user_id: 'u_2' })));
  });

  it("a system writer's is not judged", async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, { id: 'g_1', ...row({ valid_until: at(HOUR) }) }, { context: SYS } as any);
    await h.engine.update(GRANTS, { id: 'g_1', valid_until: null, reason: null }, { context: SYS } as any);
    expect((await grantsOf(h))[0].valid_until ?? null).toBeNull();
  });
});

describe('a new grant whose end date has already passed', () => {
  it('is refused 400 VALIDATION_FAILED at valid_until, with or without a start; nothing is stored', async () => {
    const h = await boot();
    for (const window of [{ valid_until: at(-HOUR) }, { valid_from: at(-2 * HOUR), valid_until: at(-HOUR) }]) {
      expectEndPassed(await refusalOf(() => h.engine.insert(GRANTS, row(window), { context: ADMIN } as any)));
    }
    expect(await grantsOf(h)).toHaveLength(0);
  });

  it('refuses the whole array insert when one row carries it', async () => {
    const h = await boot();
    expectEndPassed(await refusalOf(() => h.engine.insert(
      GRANTS, [row({ valid_until: at(HOUR) }), row({ valid_until: at(-HOUR) }, 'u_2')], { context: ADMIN } as any,
    )));
    expect(await grantsOf(h)).toHaveLength(0);
    expect(await grantsOf(h, 'u_2')).toHaveLength(0);
  });

  it("answers in the writer's language", async () => {
    const h = await boot();
    const err = await refusalOf(() => h.engine.insert(
      GRANTS, row({ valid_until: at(-HOUR) }), { context: { ...ADMIN, locale: 'zh-CN' } } as any,
    ));
    expectEndPassed(err);
    expect(envelopeOf(err).fields[0].message).toBe(GRANT_END_PASSED_COPY['zh-CN']);
  });
});

/**
 * A datetime written with no zone is stored as UTC, whatever zone the server
 * runs in. Each case runs in a process zone east and west of UTC, so the answer
 * does not depend on the runner's own zone.
 */
describe.each(['Asia/Shanghai', 'America/New_York'])('an end date written with no zone, on a server in %s', (zone) => {
  const realZone = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = zone;
    expect(new Date().getTimezoneOffset(), 'the process zone took effect').not.toBe(0);
  });
  afterEach(() => {
    if (realZone === undefined) delete process.env.TZ;
    else process.env.TZ = realZone;
  });

  /** The two zone-less spellings of one UTC instant: `…T…` and `… …`. */
  const zoneless = (offsetMs: number) => {
    const iso = at(offsetMs).slice(0, 19);
    return [iso, iso.replace('T', ' ')];
  };

  it('is refused once its UTC instant has passed', async () => {
    const h = await boot();
    for (const valid_until of zoneless(-HOUR)) {
      expectEndPassed(await refusalOf(() => h.engine.insert(GRANTS, row({ valid_until }), { context: ADMIN } as any)));
    }
    expect(await grantsOf(h)).toHaveLength(0);
  });

  it('lands while its UTC instant is still ahead, and is stored as that instant', async () => {
    const h = await boot();
    const [first, second] = zoneless(HOUR);
    await h.engine.insert(GRANTS, row({ valid_until: first }), { context: ADMIN } as any);
    await h.engine.insert(GRANTS, row({ valid_until: second }, 'u_2'), { context: ADMIN } as any);
    for (const user of ['u_1', 'u_2']) {
      expect(new Date((await grantsOf(h, user))[0].valid_until).toISOString()).toBe(`${first}.000Z`);
    }
  });

  it('is compared by instant with a start, written with a zone or without', async () => {
    const h = await boot();
    const [valid_until] = zoneless(-HOUR);
    for (const valid_from of [at(-2 * HOUR), ...zoneless(-2 * HOUR)]) {
      expectEndPassed(await refusalOf(() => h.engine.insert(GRANTS, row({ valid_from, valid_until }), { context: ADMIN } as any)));
    }
    // The other way round: a start with no zone beside an end that has one.
    expectEndPassed(await refusalOf(() => h.engine.insert(
      GRANTS, row({ valid_from: zoneless(-2 * HOUR)[0], valid_until: at(-HOUR) }), { context: ADMIN } as any,
    )));
  });
});

describe('what stays accepted, or keeps its own answer', () => {
  it('a grant with a future end date and a reason lands', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, row({ valid_until: at(HOUR) }), { context: ADMIN } as any);
    expect(await grantsOf(h)).toHaveLength(1);
  });

  it('an update that ends a stored grant lands: that is how a grant is ended', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, { id: 'g_1', ...row({ valid_until: at(HOUR) }) }, { context: ADMIN } as any);
    const ended = at(-1000);
    await h.engine.update(GRANTS, { id: 'g_1', valid_until: ended }, { context: ADMIN } as any);
    expect(new Date((await grantsOf(h))[0].valid_until).toISOString()).toBe(ended);
  });

  it('a system writer stores the window it was given, open-ended included', async () => {
    const h = await boot();
    await h.engine.insert(GRANTS, row({ valid_until: at(-HOUR) }), { context: SYS } as any);
    await h.engine.insert(GRANTS, { user_id: 'u_2', permission_set: 'qa_alpha' }, { context: SYS } as any);
    expect(await grantsOf(h)).toHaveLength(1);
    expect((await grantsOf(h, 'u_2'))[0].valid_until ?? null).toBeNull();
  });

  it('a window that ends before it starts, and a value that is no datetime, keep the answers they had', async () => {
    const h = await boot();
    for (const [window, code] of [
      [{ valid_from: at(-HOUR), valid_until: at(-2 * HOUR) }, 'rule_violation'],
      [{ valid_until: 'yesterday' }, 'invalid_date'],
    ] as const) {
      const env = envelopeOf(await refusalOf(() => h.engine.insert(GRANTS, row(window), { context: ADMIN } as any)));
      expect(env.fields.map((f) => [f.field, f.code])).toContainEqual(['valid_until', code]);
      expect(env.fields.map((f) => f.code)).not.toContain('invalid_value');
    }
  });
});

describe('the sentence', () => {
  it('every refusal is written in the same languages', () => {
    for (const copy of [GRANT_END_REQUIRED_COPY, GRANT_REASON_REQUIRED_COPY]) {
      expect(Object.keys(copy)).toEqual(Object.keys(GRANT_END_PASSED_COPY));
    }
  });

  it('folds a regional tag to its platform locale, and falls back to English', () => {
    expect(grantEndPassedMessage('zh-TW')).toBe(GRANT_END_PASSED_COPY['zh-Hant']);
    expect(grantEndPassedMessage('xx')).toBe(GRANT_END_PASSED_COPY.en);
    expect(grantEndPassedMessage()).toBe(GRANT_END_PASSED_COPY.en);
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 items 11-20, amended 2026-12-23] A bare day that bounds a
 * declared `datetime` is the day of the organization's time zone, on the rows
 * a caller gets back: real `ObjectQL`, real `SqlDriver` on SQLite, and for row
 * access the real `SecurityPlugin`.
 *
 * - The reference-zone axis (`TEMPORAL_ZONE_AXIS`, one zone east of UTC and one
 *   west) through the engine's seam, on every read verb; and its no-zone half,
 *   `TEMPORAL_CASES`, unchanged with no zone and with `UTC`.
 * - A bulk update and a bulk delete reach exactly the rows a list under the
 *   same filter shows (item 18).
 * - Row access: a rule's `using`, its `check` and a membership key's roster
 *   filter read the day in that same zone. Item 20's open question is measured
 *   here: `check` judges a raw write payload, in each spelling a caller sends,
 *   as `using` judges the row that payload stores.
 * - A context rebuilt for another person takes the live request's zone: the
 *   delegator's half of a delegated read, and the person an explanation is about.
 * - A caller judged through the `security` service with no zone on their context
 *   is completed by the engine's step (`engine-context-timezone.ts`), and so is
 *   a person explained in no organization.
 * - The write check asked without a write, by the service's `canWriteObject`
 *   and by the `validate()` preview, reads a field permission's `when` on the
 *   day the insert reads it.
 * - Both, and the service's other answers, come back inside a transaction the
 *   context names only by its handle, on SQLite's one connection.
 * - Item 20's year edge: `1000-01-01` east of UTC is anchored in year 999.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { EngineAggregateOptions, EngineQueryOptions, FilterCondition } from '@objectstack/spec/data';
import { TEMPORAL_CASES, TEMPORAL_NOW, TEMPORAL_ROWS, TEMPORAL_ZONE_AXIS } from '@objectstack/spec/data';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { SysPosition, SysPermissionSet, SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';

const OBJECT = 'qa_zone_event';
const ROSTER = 'qa_zone_roster';
const LOCKED = 'qa_zone_locked';
const EAST = 'Asia/Shanghai';
const WEST = 'America/New_York';

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const engine of engines.splice(0)) {
    try { await engine.destroy(); } catch { /* noop */ }
  }
});

type Table = (name: string) => { insert(rows: Array<Record<string, unknown>>): Promise<unknown> };
type Row = { id: string };
const idsOf = (rows: unknown): string[] => (rows as Row[]).map((r) => r.id).sort();

async function bootEngine() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.organization-day', name: 'Organization day', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysUser, SysOrganization, SysMember, SysUserPosition, SysUserPermissionSet,
      {
        name: OBJECT, label: 'Event', tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          at: { name: 'at', type: 'datetime' },
          on: { name: 'on', type: 'date' },
          note: { name: 'note', type: 'text' },
        },
      },
      {
        name: ROSTER, label: 'Roster', tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          user: { name: 'user', type: 'text' },
          event: { name: 'event', type: 'text' },
          since: { name: 'since', type: 'datetime' },
        },
        membershipKeys: { zone_event_ids: { userField: 'user', valueField: 'event', filter: "since >= '2026-07-29'", label: 'Events' } },
      },
      {
        name: LOCKED, label: 'Locked', tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          at: { name: 'at', type: 'datetime' },
          note: { name: 'note', type: 'text' },
          roster: { name: 'roster', type: 'lookup', reference: ROSTER },
        },
        // The preview resolves this related read only for a caller its write gate admits.
        validations: [{ type: 'script', name: 'qa_zone_roster_open', message: 'closed', condition: "record.roster.user == 'nobody'" }],
      },
    ],
  } as never);
  await engine.syncSchemas();
  for (const o of [SysPosition, SysPermissionSet, SysPositionPermissionSet]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as never, 'qa.authz-read-set');
  }
  // Seeded as each row's writer population writes it (ISO text, or a `Date`).
  for (const r of TEMPORAL_ROWS) {
    await engine.insert(OBJECT, { id: r.id, at: r.writerForm === 'native' ? new Date(r.at) : r.at, on: r.on }, { context: { isSystem: true } } as never);
  }
  return { engine, driver };
}

const pinNow = () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(TEMPORAL_NOW));
};
const system = (timezone?: string) => ({ isSystem: true, ...(timezone === undefined ? {} : { timezone }) });

describe('the reference-zone axis, through the engine on SQLite', () => {
  it('every entry, literal and in tokens, on find, count and a per-aggregation filter', async () => {
    const { engine } = await bootEngine();
    pinNow();
    for (const c of TEMPORAL_ZONE_AXIS) {
      const context = system(c.timezone);
      const read = async (where: FilterCondition) => idsOf(await engine.find(OBJECT, { where, context } as EngineQueryOptions));
      expect(await read(c.filter), c.name).toEqual(c.expected);
      if (c.tokenFilter) expect(await read(c.tokenFilter), `${c.name}, tokens`).toEqual(c.expected);
      expect(await engine.count(OBJECT, { where: c.filter, context } as never), `${c.name}, count`).toBe(c.expected.length);
      const [row] = await engine.aggregate(OBJECT, {
        aggregations: [{ function: 'count', alias: 'n', filter: c.filter }], context,
      } as unknown as EngineAggregateOptions) as Array<{ n: number }>;
      expect(row.n, `${c.name}, aggregation filter`).toBe(c.expected.length);
    }
  });

  it('its no-zone half: TEMPORAL_CASES answer unchanged with no zone and with UTC', async () => {
    const { engine } = await bootEngine();
    for (const timezone of [undefined, 'UTC']) {
      for (const c of TEMPORAL_CASES) {
        const rows = await engine.find(OBJECT, { where: c.filter, context: system(timezone) } as EngineQueryOptions);
        expect(idsOf(rows), `${timezone}: ${c.name}`).toEqual([...c.expected].sort());
      }
    }
  });

  it('a bulk update and a bulk delete reach the rows a list under the same filter shows', async () => {
    for (const timezone of [EAST, WEST]) {
      const { engine } = await bootEngine();
      const where = { at: { $gte: '2026-07-28', $lte: '2026-07-28' } };
      const context = system(timezone);
      const listed = idsOf(await engine.find(OBJECT, { where, context } as EngineQueryOptions));
      expect(listed).toHaveLength(timezone === EAST ? 2 : 3);
      await engine.update(OBJECT, { note: 'moved' }, { where, multi: true, context } as never);
      expect(idsOf(await engine.find(OBJECT, { where: { note: 'moved' }, context } as EngineQueryOptions))).toEqual(listed);
      await engine.delete(OBJECT, { where, multi: true, context } as never);
      const left = idsOf(await engine.find(OBJECT, { context } as EngineQueryOptions));
      expect(left).toEqual(TEMPORAL_ROWS.map((r) => r.id).filter((id) => !listed.includes(id)).sort());
    }
  });

  it('the year edge: 1000-01-01 east of UTC, anchored in year 999, still bounds nothing below it out', async () => {
    const { engine } = await bootEngine();
    const context = system(EAST);
    const all = TEMPORAL_ROWS.map((r) => r.id).sort();
    expect(idsOf(await engine.find(OBJECT, { where: { at: { $gte: '1000-01-01' } }, context } as EngineQueryOptions))).toEqual(all);
    expect(idsOf(await engine.find(OBJECT, { where: { at: { $lt: '1000-01-01' } }, context } as EngineQueryOptions))).toEqual([]);
  });
});

const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const DAY_RULE = "at >= '2026-07-28' && at <= '2026-07-28'";
const DAY_SET = PermissionSetSchema.parse({
  name: 'qa_zone_day', label: 'Day', objects: { [OBJECT]: FULL },
  rowLevelSecurity: [{ name: 'qa_zone_day_rule', object: OBJECT, operation: 'all', using: DAY_RULE, check: DAY_RULE }],
}) as PermissionSet;
const KEY_SET = PermissionSetSchema.parse({
  name: 'qa_zone_key', label: 'Key', objects: { [OBJECT]: { allowRead: true } },
  rowLevelSecurity: [{ name: 'qa_zone_key_rule', object: OBJECT, operation: 'select', using: 'id in current_user.zone_event_ids' }],
}) as PermissionSet;

const LOCK_SET = PermissionSetSchema.parse({
  name: 'qa_zone_lock', label: 'Lock', objects: { [LOCKED]: FULL, [ROSTER]: FULL },
  fields: { [`${LOCKED}.note`]: { readable: true, editable: false, when: DAY_RULE } },
}) as PermissionSet;

const ADMIN_SET = PermissionSetSchema.parse({
  name: 'qa_zone_admin', label: 'Admin', objects: {}, systemPermissions: ['manage_users'],
}) as PermissionSet;

async function bootSecured(baseline: string | null = null) {
  const { engine, driver } = await bootEngine();
  const sets = [DAY_SET, KEY_SET, LOCK_SET, ADMIN_SET];
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? sets.find((s) => s.name === name) : engine.getSchema(name)) ?? null,
      list: async () => sets,
    },
  };
  let security: any;
  const plugin = new SecurityPlugin({ defaultPermissionSets: sets, fallbackPermissionSet: baseline });
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: (name: string, impl: unknown) => { if (name === 'security') security = impl; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  return { engine, security, table: (driver as unknown as { knex: Table }).knex };
}

const member = (set: string, timezone?: string) => ({
  userId: 'u_x', positions: [] as string[], permissions: [set], posture: 'MEMBER', ...(timezone ? { timezone } : {}),
});

describe('row access reads the day in the organization\'s zone', () => {
  const VISIBLE: ReadonlyArray<[string | undefined, string[]]> = [
    [undefined, ['c_open', 'd_mid', 'e_late']],
    ['UTC', ['c_open', 'd_mid', 'e_late']],
    [EAST, ['c_open', 'd_mid']],
    [WEST, ['d_mid', 'e_late', 'f_next']],
  ];

  it('`using`: the rows a rule shows are the zone\'s day', async () => {
    const { engine } = await bootSecured();
    for (const [timezone, expected] of VISIBLE) {
      const rows = await engine.find(OBJECT, { context: member(DAY_SET.name, timezone) } as EngineQueryOptions);
      expect(idsOf(rows), String(timezone)).toEqual(expected);
    }
  });

  it('`check` admits a payload exactly when `using` shows the row it stores, in every spelling', async () => {
    const { engine } = await bootSecured();
    let n = 0;
    for (const [timezone, visible] of VISIBLE) {
      const context = member(DAY_SET.name, timezone);
      for (const r of TEMPORAL_ROWS) {
        const instant = new Date(r.at);
        const offset = `${new Date(instant.getTime() + 8 * 3_600_000).toISOString().slice(0, -1)}+08:00`;
        // The offset spelling of the last day names the year 10000, which no door accepts.
        for (const at of [r.at, instant, ...(r.id === 'z_last' ? [] : [offset])]) {
          const admitted = await engine.insert(OBJECT, { id: `w_${n++}`, at, on: r.on }, { context } as never)
            .then(() => true, (e: { code?: string }) => { expect(e.code).toBe('PERMISSION_DENIED'); return false; });
          expect(admitted, `${timezone}: ${r.id} as ${String(at)}`).toBe(visible.includes(r.id));
        }
      }
    }
  });

  it('a membership key\'s roster filter reads the same day as the rule that reads the key', async () => {
    const { engine, table } = await bootSecured();
    // The 29th in Shanghai, still the 28th in UTC and in New York.
    await table(ROSTER).insert([{ id: 'r1', user: 'u_x', event: 'd_mid', since: '2026-07-28T18:00:00.000Z' }]);
    for (const [timezone, expected] of [[undefined, []], [EAST, ['d_mid']], [WEST, []]] as const) {
      const rows = await engine.find(OBJECT, { context: member(KEY_SET.name, timezone) } as EngineQueryOptions);
      expect(idsOf(rows), String(timezone)).toEqual(expected);
    }
  });

  it('a delegated read and an explanation of another person use the live request\'s zone', async () => {
    // Every person holds the day rule through the baseline set.
    const { engine, security, table } = await bootSecured(DAY_SET.name);
    await table('sys_user').insert([{ id: 'u_d', name: 'Delegator', email: 'u_d@example.test' }]);
    const context = { ...member(DAY_SET.name, WEST), onBehalfOf: { userId: 'u_d' } };
    // A delegator's half left on the UTC day would drop f_next.
    expect(idsOf(await engine.find(OBJECT, { context } as EngineQueryOptions))).toEqual(['d_mid', 'e_late', 'f_next']);
    const explained = await security.explain({ object: OBJECT, operation: 'read', userId: 'u_d' }, {
      ...member(ADMIN_SET.name, WEST), systemPermissions: ['manage_users'],
    });
    expect(JSON.stringify(explained.readFilter)).toContain('2026-07-28T04:00:00.000Z');
  });

  it('a caller the service judges without a zone, and a person explained in no organization, get theirs from the engine', async () => {
    const { engine, security, table } = await bootSecured(DAY_SET.name);
    // The engine's own step, as `ObjectQLPlugin` wires it: `org_west` set New York, the deployment Shanghai.
    (engine as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.objectql.contextTimezone')] =
      async (context: { tenantId?: string }) => ({ ...context, timezone: context.tenantId === 'org_west' ? WEST : EAST });
    const eastStart = '2026-07-27T16:00:00.000Z';
    const westStart = '2026-07-28T04:00:00.000Z';
    const west = { ...member(DAY_SET.name), tenantId: 'org_west' };
    const east = member(DAY_SET.name);

    expect(JSON.stringify(await security.getReadFilter(OBJECT, east))).toContain(eastStart);
    expect(JSON.stringify(await security.getReadFilter(OBJECT, west))).toContain(westStart);
    expect(JSON.stringify(await security.getReadFilter(OBJECT, { ...east, timezone: 'UTC' }))).toContain("\"2026-07-28\"");
    expect(JSON.stringify(await security.getAuthoredRowWriteFilter(OBJECT, 'update', east))).toContain(eastStart);
    // f_next is New York's 28th only.
    expect(await security.checkAuthoredRowWrite(OBJECT, 'f_next', 'update', west)).toBe('admit');
    expect(await security.checkAuthoredRowWrite(OBJECT, 'f_next', 'update', east)).toBe('abstain');

    // The caller runs in org_west; u_d is a member of no organization, so their requests run on the deployment's zone.
    await table('sys_user').insert([{ id: 'u_d', name: 'Outsider', email: 'u_d@example.test' }]);
    const explained = await security.explain({ object: OBJECT, operation: 'read', userId: 'u_d' }, {
      ...member(ADMIN_SET.name, WEST), tenantId: 'org_west', systemPermissions: ['manage_users'],
    });
    expect(JSON.stringify(explained.readFilter)).toContain(eastStart);
  });

  it('the write check asked without a write answers what the insert answers, for a caller without a zone', async () => {
    const { engine, security, table } = await bootSecured();
    (engine as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.objectql.contextTimezone')] =
      async (context: { tenantId?: string }) => ({ ...context, timezone: context.tenantId === 'org_west' ? WEST : EAST });
    await table(ROSTER).insert([{ id: 'r1', user: 'u_y', event: 'd_mid' }]);
    // `note` is locked on the 28th. Each instant is on the 28th in one or two of the three zones.
    const INSTANTS = ['2026-07-27T18:00:00.000Z', '2026-07-28T02:00:00.000Z', '2026-07-28T21:40:00.000Z', '2026-07-29T02:00:00.000Z'];
    const caller = member(LOCK_SET.name);
    let n = 0;
    for (const [name, context, admits] of [
      ['no zone, the deployment is on Shanghai', caller, [false, false, true, true]],
      ['no zone, the organization is on New York', { ...caller, tenantId: 'org_west' }, [true, true, false, false]],
      ['its own zone, UTC', { ...caller, timezone: 'UTC' }, [true, false, false, true]],
    ] as const) {
      for (const [i, at] of INSTANTS.entries()) {
        const row = { at, note: 'x', roster: 'r1' };
        const inserted = await engine.insert(LOCKED, { id: `l_${n++}`, ...row }, { context: { ...context } } as never)
          .then(() => true, (e: { code?: string }) => { expect(e.code).toBe('PERMISSION_DENIED'); return false; });
        const preview = await engine.validate(LOCKED, row, { mode: 'insert', context: { ...context } } as never);
        expect({
          inserted, service: await security.canWriteObject(LOCKED, 'insert', { ...context }, row), preview: preview.valid,
        }, `${name}: ${at}`).toEqual({ inserted: admits[i], service: admits[i], preview: admits[i] });
      }
    }
  });

  it('a caller without a zone is answered inside a transaction named only by its handle, on one connection', async () => {
    const { engine, security, table } = await bootSecured();
    // The step as `ObjectQLPlugin` wires it, over settings that read the database.
    let zoneReads = 0;
    const settings = {
      getMany: async () => {
        zoneReads++;
        await engine.find(ROSTER, { context: { isSystem: true } } as EngineQueryOptions);
        return { timezone: { value: EAST } };
      },
      get: async () => undefined,
    };
    await new ObjectQLPlugin(engine).init({
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      registerService: vi.fn(), hook: vi.fn(), trigger: vi.fn(),
      getService: (name: string) => {
        if (name !== 'settings') throw new Error(`service not registered: ${name}`);
        return settings;
      },
    } as never);
    await table(ROSTER).insert([{ id: 'r1', user: 'u_y', event: 'd_mid' }]);
    // The 29th in Shanghai, still the 28th in UTC: only the zone admits it.
    const row = { at: '2026-07-28T21:40:00.000Z', note: 'x', roster: 'r1' };
    const scoped = engine.createContext(member(LOCK_SET.name) as never);
    const trx = await scoped.beginTransaction();
    try {
      // A person of their own for each answer: a zone is read once per person, then remembered.
      const context = (set: string, userId: string) => ({ ...member(set), userId, transaction: trx?.handle });
      const within = (answer: Promise<unknown>) => Promise.race([
        answer, new Promise((resolve) => { setTimeout(() => resolve('waited for the connection'), 1_000); }),
      ]);
      expect({
        service: await within(security.canWriteObject(LOCKED, 'insert', context(LOCK_SET.name, 'u_1'), row)),
        preview: await within(engine.validate(LOCKED, row, { mode: 'insert', context: context(LOCK_SET.name, 'u_2') } as never).then((r) => r.valid)),
        filter: JSON.stringify(await within(security.getReadFilter(OBJECT, context(DAY_SET.name, 'u_3')))),
      }).toEqual({ service: true, preview: true, filter: expect.stringContaining('2026-07-27T16:00:00.000Z') });
      expect(zoneReads).toBe(3);
    } finally {
      await scoped.rollbackTransaction(trx?.handle);
    }
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0057 §3.3, #45486] The platform's clean-up of an expired record writes no
// ledger row and no activity row, whoever declared the object. Real-engine pins
// in their own file, as `audit-writers.own-ui-state` keeps its kernel load out
// of `audit-writers.test.ts`. That each delete path of the lifecycle service
// carries the mark is pinned in objectql
// (`lifecycle-service.expired-row-delete.test.ts`).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

/**
 * `ObjectKernel` + `ObjectQLPlugin` + `AuditPlugin` over a real SQLite driver,
 * both audit tables read at rest. Every "no row" case also reads a delete the
 * writer DOES record on the same engine, so it cannot pass on a writer that
 * never ran.
 */
describe('audit writers — the clean-up of expired records is not recorded (#45486)', () => {
  const NOTICE = 'swp_notice';
  const LINE = 'swp_line';
  const NOTE = 'swp_note';
  const TRACE = 'swp_trace';
  const OWNER = 'u_alice';
  const HARNESS_PACKAGE = 'com.objectstack.audit.test.lifecycle-sweep';
  const PASSED = '2020-01-01T00:00:00.000Z';

  const text = (name: string, label: string) => ({ name, label, type: 'text' as const });
  const lookup = (deleteBehavior: 'cascade' | 'set_null') =>
    ({ name: 'notice', label: 'Notice', type: 'lookup' as const, reference: NOTICE, deleteBehavior });
  const objects = [
    {
      name: NOTICE,
      label: 'Notice',
      fields: { name: text('name', 'Name'), over_since: { name: 'over_since', label: 'Over since', type: 'datetime' as const } },
      lifecycle: { class: 'transient', ttl: { field: 'over_since', expireAfter: '90d' } },
    },
    // Neither declares a time of its own: business records that point at one that does.
    { name: LINE, label: 'Line', fields: { name: text('name', 'Name'), notice: lookup('cascade') } },
    { name: NOTE, label: 'Note', fields: { name: text('name', 'Name'), notice: lookup('set_null') } },
    { name: TRACE, label: 'Trace', fields: { name: text('name', 'Name') } },
  ];

  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let rowsAbout: (table: 'sys_audit_log' | 'sys_activity', recordId: string) => Promise<Record<string, unknown>[]>;

  const AS_OWNER = { context: { userId: OWNER } } as any;
  const SYSTEM = { context: { isSystem: true, positions: [], permissions: [] } } as any;

  const create = async (object: string, data: Record<string, unknown>) =>
    String(((await engine.insert(object, data, AS_OWNER)) as { id: unknown }).id);
  const sweep = () => kernel.getService<{ sweep(): Promise<any> }>('lifecycle').sweep();
  const exists = async (object: string, id: string) =>
    (await engine.find(object, { where: { id }, ...SYSTEM })).length === 1;
  /** The ledger's actions and the feed's types about one record, in the words of each. */
  const recorded = async (id: string) => ({
    ledger: (await rowsAbout('sys_audit_log', id)).map((row) => row.action).sort(),
    feed: (await rowsAbout('sys_activity', id)).map((row) => row.type).sort(),
  });
  const CREATED_ONLY = { ledger: ['create'], feed: ['created'] };
  const CREATED_AND_DELETED = { ledger: ['create', 'delete'], feed: ['created', 'deleted'] };

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    for (const o of objects) engine.registry.registerObject(o as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    // An app's own hook on the expired record: what it writes is the app's.
    engine.registerHook('afterDelete', async (ctx: any) => {
      await ctx.api.sudo().object(TRACE).create({ name: `gone:${ctx.previous.name}` });
    }, { object: NOTICE, packageId: HARNESS_PACKAGE });

    rowsAbout = async (table, recordId) => {
      const result = await (driver as unknown as { execute(s: string, b: unknown[]): Promise<unknown> }).execute(
        `SELECT * FROM "${table}" WHERE record_id = ?`,
        [recordId],
      );
      // knex wraps some results as `[rows]`; normalize both shapes.
      const list = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
      expect(Array.isArray(list)).toBe(true);
      return list as Record<string, unknown>[];
    };
  }, 120_000);

  afterAll(async () => {
    if (kernel) {
      await Promise.race([kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
    }
  }, 30_000);

  it('an expired record of an app\'s object leaves no row; one whose time is not over stays', async () => {
    const expired = [await create(NOTICE, { name: 'e1', over_since: PASSED }), await create(NOTICE, { name: 'e2', over_since: PASSED })];
    const current = await create(NOTICE, { name: 'c1', over_since: new Date().toISOString() });

    const report = await sweep();

    expect(report.errors).toEqual([]);
    expect(report.swept.find((s: any) => s.object === NOTICE)?.deleted).toBe(2);
    for (const id of expired) {
      expect(await exists(NOTICE, id)).toBe(false);
      expect(await recorded(id)).toEqual(CREATED_ONLY);
    }
    expect(await exists(NOTICE, current)).toBe(true);
  });

  it('any other delete of the same object is recorded: a person\'s, and a system one shaped like the clean-up\'s', async () => {
    const byPerson = await create(NOTICE, { name: 'p1', over_since: PASSED });
    const bySystem = await create(NOTICE, { name: 's1', over_since: PASSED });
    const byFilter = await create(NOTICE, { name: 's2', over_since: PASSED });

    await engine.delete(NOTICE, { where: { id: byPerson }, ...AS_OWNER });
    await engine.delete(NOTICE, { where: { id: bySystem }, multi: true, ...SYSTEM });
    await engine.delete(NOTICE, { where: { name: 's2' }, multi: true, ...SYSTEM });

    for (const id of [byPerson, bySystem, byFilter]) expect(await recorded(id)).toEqual(CREATED_AND_DELETED);
    const [row] = (await rowsAbout('sys_audit_log', byPerson)).filter((r) => r.action === 'delete');
    expect(row).toMatchObject({ user_id: OWNER });
  });

  it('what goes with an expired record is recorded: a child it cascades to, a lookup it clears, an app\'s hook\'s write', async () => {
    const parent = await create(NOTICE, { name: 'withdependents', over_since: PASSED });
    const line = await create(LINE, { name: 'l1', notice: parent });
    const note = await create(NOTE, { name: 'n1', notice: parent });

    expect((await sweep()).errors).toEqual([]);

    expect(await exists(NOTICE, parent)).toBe(false);
    expect(await recorded(parent)).toEqual(CREATED_ONLY);
    expect(await exists(LINE, line)).toBe(false);
    expect(await recorded(line)).toEqual(CREATED_AND_DELETED);
    expect(await recorded(note)).toEqual({ ledger: ['create', 'update'], feed: ['created', 'updated'] });
    const [trace] = await engine.find(TRACE, { where: { name: 'gone:withdependents' }, ...SYSTEM });
    expect(await recorded(String(trace.id))).toEqual(CREATED_ONLY);
  });

  it.each(['beforeDelete', 'afterDelete'] as const)(
    'a record an app\'s %s hook deletes during the clean-up is recorded, of another object and of the same one',
    async (phase) => {
      const other = await create(TRACE, { name: `${phase}-other` });
      const same = await create(NOTICE, { name: `${phase}-same`, over_since: new Date().toISOString() });
      const expired = await create(NOTICE, { name: `${phase}-expired`, over_since: PASSED });
      const hookPackage = `${HARNESS_PACKAGE}.${phase}`;
      engine.registerHook(phase, async (ctx: any) => {
        if (String(ctx.input.id) !== expired) return;
        await engine.delete(TRACE, { ...ctx.input.options, where: { id: other } });
        await engine.delete(NOTICE, { ...ctx.input.options, where: { id: same } });
      }, { object: NOTICE, packageId: hookPackage });
      try {
        expect((await sweep()).errors).toEqual([]);
      } finally {
        engine.unregisterHooksByPackage(hookPackage);
      }

      for (const [object, id] of [[NOTICE, expired], [TRACE, other], [NOTICE, same]]) expect(await exists(object, id)).toBe(false);
      expect(await recorded(expired)).toEqual(CREATED_ONLY);
      expect(await recorded(other)).toEqual(CREATED_AND_DELETED);
      expect(await recorded(same)).toEqual(CREATED_AND_DELETED);
    },
  );
});

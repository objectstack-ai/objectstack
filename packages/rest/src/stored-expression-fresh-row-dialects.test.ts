// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44638] After a by-id update a stored expression agrees with the row as it
 * is stored, also when another update of that row committed while this one
 * waited or ran. Through a real `ObjectQL` on real databases, at three doors:
 * the engine, REST `PATCH`, and a hook's `ctx.api`.
 *
 * ## The dialect axis of THIS file
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are a named skip
 * otherwise. CI sets both. Each live cell owns its tables, dropped before and
 * after.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const LINE = 'rest_fresh_row_line_44638';
const PACKAGE = 'com.objectstack.qa.stored-expression-fresh-row';
const SYS = { context: { isSystem: true } };
const cel = (source: string) => ({ dialect: 'cel' as const, source });

const OBJECT = {
  name: LINE, label: 'Count line',
  fields: {
    title: { name: 'title', type: 'text' as const },
    counted: { name: 'counted', type: 'number' as const },
    system: { name: 'system', type: 'number' as const },
    difference: { name: 'difference', type: 'number' as const, expression: cel('record.counted - record.system') },
  },
  // Refuses a fresh result beside an old input: what the rules read has to be one row.
  validations: [{
    name: 'one_row', type: 'script' as const, severity: 'error' as const, events: ['update'] as const,
    message: 'The difference does not belong to its inputs.',
    condition: 'record.difference != record.counted - record.system',
  }],
};

type Data = Record<string, unknown>;

/** Holds one update inside its `beforeUpdate` hook until it is let go. */
function gate() {
  let arrived!: () => void;
  let open!: () => void;
  const at = new Promise<void>((resolve) => { arrived = resolve; });
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { at, open, pass: async () => { arrived(); await opened; } };
}

interface Cell { id: 'sqlite' | 'pg' | 'mysql'; label: string; env: string | null; config: () => Record<string, unknown> | null }
const CELLS: readonly Cell[] = [
  { id: 'sqlite', label: 'sqlite', env: null, config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  { id: 'pg', label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null) },
  { id: 'mysql', label: 'live mysql', env: 'OS_TEST_MYSQL_URL', config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null) },
];

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#44638] a stored expression agrees with its stored inputs — ${cell.label}${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let engine: ObjectQL;
      let driver: SqlDriver;
      let patch: (data: Data) => Promise<unknown>;
      let onAfter: ((ctx: any) => unknown) | undefined;
      /** The update running in this scope waits at its gate; every other one passes. */
      const held = new AsyncLocalStorage<ReturnType<typeof gate>>();
      const reads: string[] = [];
      const LISTENER = `${PACKAGE}.listener`;
      const listen = () => engine.registerHook('afterUpdate', async (ctx: any) => { await onAfter?.(ctx); }, { object: LINE, packageId: LISTENER });

      const dropTable = async () => {
        if (cell.id !== 'sqlite') await driver.execute(`drop table if exists ${LINE}`).catch(() => {});
      };
      const stored = async () => {
        const row = (await engine.findOne(LINE, { where: { id: 'l1' } } as never)) as Data;
        return [Number(row.counted), Number(row.system), Number(row.difference)];
      };
      const doors: Record<string, (data: Data) => Promise<unknown>> = {
        engine: (data) => engine.update(LINE, { id: 'l1', ...data }, SYS as never),
        REST: (data) => patch(data),
        'ctx.api': (data) => (engine as any).buildHookApi(SYS.context).object(LINE).update({ id: 'l1', ...data }),
      };

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTable();
        engine = new ObjectQL();
        engine.registerDriver(driver as never, true);
        await engine.init();
        engine.registry.registerObject(OBJECT as any);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        engine.registerHook('beforeUpdate', async () => { await held.getStore()?.pass(); }, { object: LINE, packageId: PACKAGE });
        listen();
        (driver as any).knex.on('query', (q: { sql: string }) => { if (/^\s*select/i.test(q.sql)) reads.push(q.sql); });

        const noop = () => {};
        const http: any = Object.fromEntries(['get', 'post', 'put', 'delete', 'patch', 'use'].map((m) => [m, noop]));
        http.listen = http.close = async () => {};
        const rest: any = new RestServer(
          http, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any,
          undefined, undefined, undefined, undefined, async () => engine as any,
        );
        rest.resolveExecCtx = async () => ({ userId: 'u1', isSystem: true });
        rest.registerRoutes();
        const route = rest.getRoutes().find((r: any) => r.method === 'PATCH' && r.path.endsWith('/data/:object/:id'));
        patch = async (data) => {
          let status = 200;
          let body: unknown;
          const res: any = { write: () => true, end: noop, header: () => res, status: (s: number) => { status = s; return res; }, json: (b: unknown) => { body = b; return res; } };
          await route.handler({ method: 'PATCH', params: { object: LINE, id: 'l1' }, query: {}, headers: {}, body: data }, res);
          if (status >= 300) throw new Error(`PATCH answered ${status}: ${JSON.stringify(body)}`);
          return body;
        };
      });

      beforeEach(async () => {
        onAfter = undefined;
        await engine.delete(LINE, { where: { id: { $ne: '' } }, multi: true, ...SYS } as never);
        await engine.insert(LINE, { id: 'l1', title: 'Bolt', counted: 97, system: 100 } as never, SYS as never);
        expect(await stored()).toEqual([97, 100, -3]);
      });

      afterAll(async () => {
        await dropTable();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      /** Start `waiting`, let `other` commit while it waits in its hook, then let it go on. */
      const overtaken = async (update: (data: Data) => Promise<unknown>, waiting: Data, other: Data) => {
        const g = gate();
        const first = held.run(g, () => update(waiting));
        await Promise.race([g.at, first]);
        try { await update(other); } finally { g.open(); }
        return first;
      };

      describe.each(Object.keys(doors))('through %s', (door) => {
        const update = (data: Data) => doors[door]!(data);

        it('two updates of different inputs at the same moment', async () => {
          for (let round = 0; round < 15; round += 1) {
            await update({ counted: 97, system: 100 });
            await Promise.all([update({ counted: 98 }), update({ system: 101 })]);
            expect(await stored()).toEqual([98, 101, -3]);
          }
        });

        it.each([
          ['one input waits, the other commits', { counted: 98 }, { system: 105 }, [98, 105, -7]],
          ['the other order', { system: 105 }, { counted: 98 }, [98, 105, -7]],
          ['the waiting one resends the value it read', { counted: 97 }, { counted: 98 }, [97, 100, -3]],
          ['the waiting one touches no input', { title: 'Nut' }, { counted: 98 }, [98, 100, -2]],
        ])('%s', async (_label, waiting, other, expected) => {
          await overtaken(update, waiting, other);
          expect(await stored()).toEqual(expected);
        });
      });

      it('`previous` after the write is the row that was replaced', async () => {
        const seen: number[][] = [];
        onAfter = (ctx) => { seen.push([ctx.previous, ctx.result].flatMap((r) => [Number(r.counted), Number(r.system), Number(r.difference)])); };
        await overtaken(doors.engine!, { counted: 98 }, { system: 105 });
        expect(seen).toEqual([[97, 100, -3, 97, 105, -8], [97, 105, -8, 98, 105, -7]]);
      });

      it('a row deleted while the update waited is not found', async () => {
        const g = gate();
        const first = held.run(g, () => doors.engine!({ counted: 98 }));
        const answer = first.then(() => 'stored', (e: any) => e.code);
        await g.at;
        await engine.delete(LINE, { where: { id: 'l1' }, ...SYS } as never);
        g.open();
        expect(await answer).toBe('RECORD_NOT_FOUND');
      });

      it("in a caller's own transaction the change is rolled back with it", async () => {
        await expect(engine.transaction(async (trx: any) => {
          await engine.update(LINE, { id: 'l1', counted: 50 }, { context: { ...SYS.context, ...trx } } as never);
          throw new Error('caller gave up');
        })).rejects.toThrow('caller gave up');
        expect(await stored()).toEqual([97, 100, -3]);
      });

      it('an update that touches no input and that no after hook hears of reads no more than before, any other once more', async () => {
        const count = async (data: Data) => { reads.length = 0; await doors.engine!(data); return reads.length; };
        engine.unregisterHooksByPackage(LISTENER);
        let plain: number;
        try {
          plain = await count({ title: 'Nut' });
          expect(plain).toBe(2);
          expect(await count({ counted: 91 })).toBe(plain + 1);
        } finally { listen(); }
        // [#47837] An after hook is handed the row as it is right before the statement: the same read, never a second one.
        expect(await count({ title: 'Bolt' })).toBe(plain + 1);
        expect(await count({ counted: 90 })).toBe(plain + 1);
      });
    },
  );
}

/**
 * An `increment` never reads its row a second time. On the default datasource
 * it holds the row; on another one its statement compares, the inputs of the
 * expression included, so the late one is refused and nothing old is stored.
 */
for (const cell of CELLS) for (const locked of [true, false]) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#44638] an \`increment\` of an input — ${cell.label}, ${locked ? 'row lock' : 'second datasource, compare'}${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      const ITEM = 'rest_fresh_row_increment_44638';
      const AT = '2026-12-24T08:00:00.123Z';
      let engine: ObjectQL;
      let driver: SqlDriver;
      const held = new AsyncLocalStorage<ReturnType<typeof gate>>();
      const dropTable = async () => {
        if (cell.id !== 'sqlite') await driver.execute(`drop table if exists ${ITEM}`).catch(() => {});
      };
      const numbers = (row: any) => [row.counted, row.system, row.difference].map(Number);
      const stored = async () => (await engine.findOne(ITEM, { where: { id: 'l1' } } as never)) as Data;
      const update = (data: Data) => engine.update(ITEM, { id: 'l1', ...data }, SYS as never);
      const increment = (data: Data = {}) => engine.update(ITEM, { id: 'l1', ...data }, { ...SYS, increment: { counted: { by: 1 } } } as never);

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTable();
        engine = new ObjectQL();
        if (locked) {
          engine.registerDriver(driver as never, true);
        } else {
          engine.registerDriver(new SqlDriver(CELLS[0]!.config() as any) as never, true);
          Object.defineProperty(driver, 'name', { value: 'second' });
          engine.registerDriver(driver as never);
        }
        await engine.init();
        const text = (source: string) => ({ type: 'text' as const, expression: cel(source) });
        engine.registry.registerObject({
          ...OBJECT, name: ITEM, ...(locked ? {} : { datasource: 'second' }),
          fields: {
            ...OBJECT.fields,
            // Inputs of the other column types a condition compares, set and empty.
            rate: { name: 'rate', type: 'number' as const },
            unit: { name: 'unit', type: 'select' as const, options: [{ label: 'Box', value: 'box' }] },
            active: { name: 'active', type: 'boolean' as const },
            due: { name: 'due', type: 'date' as const },
            seen: { name: 'seen', type: 'datetime' as const },
            note: { name: 'note', type: 'text' as const },
            line: { name: 'line', ...text("string(record.counted) + ' ' + string(record.rate) + ' ' + record.unit + ' ' + string(record.active) + ' ' + string(record.due) + ' ' + string(record.seen) + ' ' + (record.note == null ? '-' : record.note)") },
          },
        } as any);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        engine.registerHook('beforeUpdate', async () => { await held.getStore()?.pass(); }, { object: ITEM, packageId: PACKAGE });
      });

      beforeEach(async () => {
        await engine.delete(ITEM, { where: { id: { $ne: '' } }, multi: true, ...SYS } as never);
        await engine.insert(ITEM, { id: 'l1', title: 'Bolt', counted: 97, system: 100, rate: 0.1, unit: 'box', active: true, due: '2026-12-31', seen: AT, note: null } as never, SYS as never);
      });

      afterAll(async () => {
        await dropTable();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      it('goes through when nobody else writes, whatever the types of the inputs', async () => {
        const before = String((await stored()).line);
        expect(before).toContain('97');
        const row = (await increment()) as Data;
        expect(numbers(row)).toEqual([98, 100, -2]);
        expect((await stored()).line).toBe(before.replace('97', '98'));
        expect(numbers(await increment({ system: 105, note: 'late' }))).toEqual([99, 105, -6]);
        expect(numbers(await increment())).toEqual([100, 105, -5]);
      });

      it('beside a plain update of another input, the stored row agrees with itself', async () => {
        for (let round = 0; round < 25; round += 1) {
          await update({ counted: 97, system: 100 });
          const [first, second] = await Promise.allSettled([increment(), update({ system: 101 })]);
          const [counted, system, difference] = numbers(await stored());
          expect(difference).toBe(counted! - system!);
          expect([second!.status, system]).toEqual(['fulfilled', 101]);
          if (first!.status === 'rejected') expect(first!.reason).toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
          expect(counted).toBe(first!.status === 'fulfilled' ? 98 : 97);
          if (locked) expect(first!.status).toBe('fulfilled');
        }
      });

      // The locked one holds the row while its hook waits, so nothing can overtake it.
      it.skipIf(locked)('held in its hook while the other commits, it is refused and stores nothing', async () => {
        for (const other of [{ system: 105 }, { rate: 0.2 }, { active: false }, { due: '2027-01-01' }, { seen: '2026-12-24T08:00:00.124Z' }, { note: 'late' }]) {
          const g = gate();
          const first = held.run(g, () => increment()).then(() => 'stored', (e: any) => e.code);
          await g.at;
          await update(other);
          g.open();
          expect([await first, Object.keys(other)[0]]).toEqual(['CONCURRENT_UPDATE', Object.keys(other)[0]]);
        }
        const row = await stored();
        expect(numbers(row)).toEqual([97, 105, -8]);
        expect(String(row.line)).toContain('late');
      });

      it.skipIf(locked)('a field no expression reads does not refuse it', async () => {
        const g = gate();
        const first = held.run(g, () => increment());
        await g.at;
        await update({ title: 'Nut' });
        g.open();
        expect(numbers(await first)).toEqual([98, 100, -2]);
      });
    },
  );
}

describe('[#44638] what runs after the write', () => {
  it('the after hook, the event and the roll-up see the row as this write stored it', async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    const engine = new ObjectQL();
    try {
      engine.registerDriver(driver as never, true);
      await engine.init();
      const SHEET = 'rest_fresh_row_sheet_44638';
      engine.registry.registerObject({
        name: SHEET, label: 'Count sheet',
        fields: {
          name: { name: 'name', type: 'text' },
          off: { name: 'off', type: 'summary', summaryOperations: { object: LINE, field: 'difference', function: 'sum' } },
        },
      } as any);
      engine.registry.registerObject({ ...OBJECT, fields: { ...OBJECT.fields, sheet: { name: 'sheet', type: 'master_detail', reference: SHEET } } } as any);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      const numbers = (row: any) => [row.counted, row.system, row.difference].map(Number);
      const held = new AsyncLocalStorage<ReturnType<typeof gate>>();
      const hooks: number[][][] = [];
      const events: number[][] = [];
      await engine.insert(SHEET, { id: 's1', name: 'Shelf' } as never, SYS as never);
      await engine.insert(LINE, { id: 'l1', sheet: 's1', counted: 97, system: 100 } as never, SYS as never);
      await engine.insert(LINE, { id: 'l2', sheet: 's1', counted: 9, system: 10 } as never, SYS as never);
      engine.registerHook('beforeUpdate', async () => { await held.getStore()?.pass(); }, { object: LINE, packageId: PACKAGE });
      engine.registerHook('afterUpdate', async (ctx: any) => { hooks.push([numbers(ctx.previous), numbers(ctx.result)]); }, { object: LINE, packageId: PACKAGE });
      engine.setRealtimeService({
        publish: async (event: any) => { if (event.object === LINE) events.push(numbers(event.payload.after)); },
        subscribe: async () => 'none', unsubscribe: async () => {},
      } as any);

      const g = gate();
      const first = held.run(g, () => engine.update(LINE, { id: 'l1', counted: 98 }, SYS as never));
      await g.at;
      await engine.update(LINE, { id: 'l1', system: 105 }, SYS as never);
      g.open();
      const answer = await first;

      const row = await engine.findOne(LINE, { where: { id: 'l1' } } as never);
      expect(numbers(row)).toEqual([98, 105, -7]);
      expect(numbers(answer)).toEqual([98, 105, -7]);
      expect(hooks).toEqual([[[97, 100, -3], [97, 105, -8]], [[97, 105, -8], [98, 105, -7]]]);
      expect(events).toEqual([[97, 105, -8], [98, 105, -7]]);
      const sheet = (await engine.findOne(SHEET, { where: { id: 's1' } } as never)) as Data;
      expect(Number(sheet.off)).toBe(-8);
    } finally {
      await engine.destroy().catch(() => {});
    }
  });
});

describe('[#44638] an object on a second datasource', () => {
  it('is held on its own datasource, and its inner reads do not wait for the held connection', async () => {
    const sqlite = () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const first = new SqlDriver(sqlite() as any);
    const second = new SqlDriver(sqlite() as any);
    Object.defineProperty(second, 'name', { value: 'second' });
    const engine = new ObjectQL();
    try {
      engine.registerDriver(first as never, true);
      engine.registerDriver(second as never);
      await engine.init();
      const RATE = 'rest_fresh_row_rate_44638';
      engine.registry.registerObject({ name: RATE, label: 'Rate', datasource: 'second', fields: { name: { name: 'name', type: 'text' } } } as any);
      engine.registry.registerObject({
        ...OBJECT, datasource: 'second',
        // The write checks this reference while it holds the row.
        fields: { ...OBJECT.fields, rate: { name: 'rate', type: 'lookup', reference: RATE } },
      } as any);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      expect(engine.getDriverForObject(LINE), 'the control: the line lives on the second datasource').toBe(second);
      await engine.insert(RATE, { id: 'r1', name: 'A' } as never, SYS as never);
      await engine.insert(LINE, { id: 'l1', counted: 97, system: 100 } as never, SYS as never);
      const opened: string[] = [];
      for (const [name, d] of [['first', first], ['second', second]] as const) {
        const begin = d.beginTransaction.bind(d);
        (d as any).beginTransaction = async (...a: []) => { opened.push(name); return begin(...a); };
      }
      await Promise.all([
        engine.update(LINE, { id: 'l1', counted: 98, rate: 'r1' }, SYS as never),
        engine.update(LINE, { id: 'l1', system: 105 }, SYS as never),
      ]);
      const row = (await engine.findOne(LINE, { where: { id: 'l1' } } as never)) as Data;
      expect([row.counted, row.system, row.difference, row.rate].map(String)).toEqual(['98', '105', '-7', 'r1']);
      expect(opened).toEqual(['second', 'second']);
    } finally {
      await engine.destroy().catch(() => {});
    }
  });
});

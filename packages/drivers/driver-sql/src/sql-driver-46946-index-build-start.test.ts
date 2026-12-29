// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A boot that builds an index on a large PostgreSQL table comes up (#46946).
 *
 * The boot builds inside a plugin's `start()`, which the kernel ends after a
 * fixed time. Two things made that end a healthy start: a build that simply
 * takes longer, and one open transaction, which a concurrent build waits for as
 * long as the whole start could last. Here a real kernel starts a plugin that
 * syncs a real driver, with a limit of two seconds:
 *
 *   - a build that works for longer than the limit does not end the start, and
 *     its index is valid when the start is done;
 *   - an older transaction puts the build off with a line that names the index,
 *     the table and the session, every other missing index with it, and the next
 *     start builds them all;
 *   - a session that has stopped answering ends the start with its timeout.
 *
 * `ObjectQLPlugin`'s half, that it adds the driver's `heldOutMs` to its limit,
 * is pinned in `packages/objectql/src/plugin-46946-index-build-start.test.ts`;
 * {@link starting} below reads it as that plugin does.
 *
 * How long the slow build takes is chosen, not hoped for: the column is of a
 * type whose comparison keeps the processor busy for a set time.
 */

import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import knexFactory, { type Knex } from 'knex';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver, expectedIndexes } from '../src/index.js';
import { declareDialectCell, PG_CELL, type DialectCell } from './live-dialect-matrix.testkit.js';
import { BOOT_LOCK_WAIT_MS, lockWaitBoundMs } from './pg-concurrent-index.js';
import { IndexBuildClock, STILL_LIMIT_MS } from './pg-index-build-watch.js';

// ── The arithmetic, on a clock moved by hand ─────────────────────────────────

describe('the time a build holds out of the start (#46946)', () => {
  const SECOND = 1_000;
  const reading = (signature: string, onCpu = false) => ({ signature, onCpu });

  it('is all of it while every reading shows movement', () => {
    const clock = new IndexBuildClock();
    clock.begin(0);
    for (let t = 1; t <= 600; t++) clock.sample(t * SECOND, reading(`blocks ${t}`));
    clock.end(600 * SECOND + 400);
    expect(clock.heldOutMs(9_999_999)).toBe(600 * SECOND + 400);
  });

  it('counts a build on the processor as moving, though no counter does (a sort reports none)', () => {
    const clock = new IndexBuildClock();
    clock.begin(0);
    for (let t = 1; t <= 600; t++) clock.sample(t * SECOND, reading('sorting', true));
    expect(clock.heldOutMs(600 * SECOND)).toBe(600 * SECOND);
  });

  it('stops for a build that has not moved for the whole still limit, and goes on when it moves again', () => {
    const clock = new IndexBuildClock();
    clock.begin(0);
    for (let t = 1; t <= 900; t++) clock.sample(t * SECOND, reading('stuck'));
    // The first reading is a change, so the limit runs from there.
    expect(clock.heldOutMs(900 * SECOND)).toBe(STILL_LIMIT_MS);
    clock.sample(901 * SECOND, reading('moving'));
    clock.sample(902 * SECOND, reading('moving on'));
    expect(clock.heldOutMs(902 * SECOND)).toBe(STILL_LIMIT_MS + 2 * SECOND);
  });

  it('is nothing for a session that is idle, gone or not readable', () => {
    const clock = new IndexBuildClock();
    clock.begin(0);
    for (let t = 1; t <= 300; t++) clock.sample(t * SECOND, null);
    clock.end(300 * SECOND + 400);
    expect(clock.heldOutMs(400 * SECOND)).toBe(0);
  });

  it('takes no more than two readings on trust when none comes back', () => {
    const clock = new IndexBuildClock();
    clock.begin(0);
    clock.sample(1 * SECOND, reading('blocks 1'));
    expect(clock.heldOutMs(500 * SECOND)).toBe(3 * SECOND);
  });

  it('adds up over the builds of one driver', () => {
    const clock = new IndexBuildClock();
    for (const at of [0, 10_000, 20_000]) {
      clock.begin(at);
      clock.end(at + 700);
    }
    expect(clock.heldOutMs(60_000)).toBe(2_100);
  });

  it("a boot waits a fraction of its start for a transaction, an operator's run the driver's own bound", () => {
    const state = { deferredBy: null, deferredUntil: 0, lockWaitMs: 120_000 };
    expect(lockWaitBoundMs(state, false)).toBe(BOOT_LOCK_WAIT_MS);
    // `ObjectQLPlugin.startupTimeout`.
    expect(BOOT_LOCK_WAIT_MS).toBeLessThanOrEqual(120_000 / 4);
    expect(lockWaitBoundMs(state, true)).toBe(120_000);
  });
});

// ── A real start on live PostgreSQL ──────────────────────────────────────────

const JOB = 'os46946_job';
const TASK = 'os46946_task';
const LIMIT_MS = 2_000;

const objectOf = (name: string, keys: string[] = []) => ({
  name,
  tenancy: { enabled: false },
  fields: { code: { type: 'text', maxLength: 100 }, stage: { type: 'text', maxLength: 100 } },
  indexes: keys.map((key) => ({ fields: [key] })),
});

/** The name the driver gives the index on `key`. */
const nameOf = (table: string, key: string): string => {
  const object = objectOf(table, [key]);
  const [entry] = expectedIndexes({
    table, fields: object.fields, tenantField: null, declaredIndexes: object.indexes,
    physicalColumns: new Set(['id', 'code', 'stage']),
  });
  return entry.name;
};

/** `text` in a type whose comparison costs `ms` of processor time. */
const slowType = (ms: number) => `
  create type slow as (v text);
  create function slow_cmp(a slow, b slow) returns int language plpgsql immutable strict as $$
    declare until timestamptz := clock_timestamp() + interval '${ms} ms';
    begin while clock_timestamp() < until loop end loop;
    return case when a.v < b.v then -1 when a.v > b.v then 1 else 0 end; end $$;
  ${['<', '<=', '=', '>=', '>'].map((op, i) => `
    create function slow_op${i}(a slow, b slow) returns bool language sql immutable strict as $$ select a.v ${op} b.v $$;
    create operator ${op}~ (leftarg = slow, rightarg = slow, function = slow_op${i});`).join('')}
  create operator class slow_ops default for type slow using btree as
    operator 1 <~, operator 2 <=~, operator 3 =~, operator 4 >=~, operator 5 >~, function 1 slow_cmp(slow, slow);`;

function declareStarts(cell: DialectCell): void {
  describe(`a start that builds indexes — ${cell.label} (#46946)`, () => {
    let other: Knex;
    let drivers: SqlDriver[];

    const run = async (statement: string, bindings: readonly unknown[] = []) => (await other.raw(statement, bindings as any)).rows;
    const validity = async (name: string): Promise<boolean | null> => {
      const [row] = await run(
        `select i.indisvalid as valid from pg_index i join pg_class c on c.oid = i.indexrelid
          where c.relname = ? and c.relnamespace = current_schema()::regnamespace`,
        [name],
      );
      return row ? row.valid : null;
    };
    const dropAll = async () => {
      for (const table of [JOB, TASK]) await other.raw(`drop table if exists ?? cascade`, [table]);
      await other.raw('drop type if exists slow cascade');
    };

    /** One boot of a fresh process: how it ended (`null`: it came up) and what the driver logged. */
    const starting = async (objects: unknown[], config = cell.config() as any): Promise<{ ended: string | null; log: string }> => {
      const driver = new SqlDriver(config);
      drivers.push(driver);
      const lines: string[] = [];
      const write = (line: string) => void lines.push(line);
      (driver as any).logger = { info: write, warn: write, error: write, debug() {} };
      // The relation of the two in production, where both are 120 s: no wait for
      // a transaction may be left to outlast the start.
      (driver as any).concurrentIndexState.lockWaitMs = LIMIT_MS;
      const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false, skipSystemValidation: true });
      await kernel.use({
        name: 'syncs-the-schema', version: '1.0.0',
        get startupTimeout() { return LIMIT_MS + ((driver as any).concurrentIndexState.heldOutMs?.() ?? 0); },
        init: async () => {},
        start: () => driver.initObjects(objects as any),
      } as any);
      return kernel.bootstrap().then(
        () => ({ ended: null, log: lines.join('\n') }),
        (e: Error) => ({ ended: e.message, log: lines.join('\n') }),
      );
    };

    beforeEach(async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      drivers = [];
      other = knexFactory(cell.config() as any);
      await dropAll();
      expect((await starting([objectOf(JOB), objectOf(TASK)])).ended).toBeNull();
      await run(`insert into ${JOB} (id, code, stage) select 'i' || g, 'c' || g, 's' || (g * 7919 % 80) from generate_series(1, 80) g`);
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await Promise.all(drivers.map((driver) => driver.disconnect().catch(() => {})));
      await dropAll().catch(() => {});
      await other.destroy();
    });

    const makeSlow = async (ms: number) => {
      await run(slowType(ms));
      await run(`alter table ${JOB} alter column stage type slow using row(stage)::slow`);
    };

    it('a build that works for longer than the limit does not end the start, and the index is valid', async () => {
      await makeSlow(5);
      const began = Date.now();
      const { ended, log } = await starting([objectOf(JOB, ['stage'])]);
      expect(ended).toBeNull();
      // The case is the one meant: the build did outlast the limit.
      expect(Date.now() - began).toBeGreaterThan(LIMIT_MS);
      expect(await validity(nameOf(JOB, 'stage'))).toBe(true);
      expect(log).toContain(`building index '${nameOf(JOB, 'stage')}' on "${JOB}"`);
    }, 60_000);

    it('an older transaction puts every missing index off, and the next start builds them', async () => {
      const base = cell.config() as any;
      const reader = knexFactory({ ...base, connection: { connectionString: base.connection, application_name: 'os46946_backup' } });
      const wanted = [objectOf(JOB, ['stage', 'code']), objectOf(TASK, ['stage'])];
      const names = [nameOf(JOB, 'stage'), nameOf(JOB, 'code'), nameOf(TASK, 'stage')];
      const held = await reader.transaction({ isolationLevel: 'repeatable read' });
      try {
        const [{ pid }] = (await held.raw(`select pg_backend_pid() as pid, 'a_value_of_a_caller' as v`)).rows;
        const { ended, log } = await starting(wanted);
        expect(ended).toBeNull();
        expect(await Promise.all(names.map(validity))).toEqual([false, null, null]);
        const session = `session ${pid} (application "os46946_backup"`;
        expect(log).toContain(`building index '${names[0]}' on "${JOB}": it waits for ${session}`);
        const putOff = log.split('\n').filter((line) => line.includes('was NOT built'));
        expect(putOff).toHaveLength(3);
        expect(putOff[0]).toContain(`index '${names[0]}' on "${JOB}" was NOT built: the concurrent build timed out`);
        expect(putOff[0]).toContain(session);
        expect(log).not.toContain('a_value_of_a_caller');
      } finally {
        await held.commit();
        await reader.destroy();
      }
      expect((await starting(wanted)).ended).toBeNull();
      expect(await Promise.all(names.map(validity))).toEqual([true, true, true]);
    }, 60_000);

    it('a boot that applies drift entries (`bootRun`) keeps the window, and waits as a boot', async () => {
      const driver = new SqlDriver(cell.config() as any);
      drivers.push(driver);
      (driver as any).logger = { info() {}, warn() {}, error() {}, debug() {} };
      const state = (driver as any).concurrentIndexState;
      const armed: unknown[] = [];
      (driver as any).knex.on('query', (q: any) => {
        if (/set_config\('lock_timeout'/.test(q.sql) && q.bindings[0] !== '0') armed.push(q.bindings[0]);
      });
      const entriesFor = (key: string) =>
        (driver as any).detectTableDrift(JOB, objectOf(JOB).fields, objectOf(JOB, [key]).indexes);

      state.bootRun = true;
      state.deferredBy = 'an index of this start';
      state.deferredUntil = Date.now() + 60_000;
      expect(await driver.applyMigrationEntries(await entriesFor('stage'))).toMatchObject({ applied: [], skipped: [{}] });
      expect(state.deferredBy).toBe('an index of this start');
      expect(armed).toEqual([]);

      state.deferredBy = null;
      expect((await driver.applyMigrationEntries(await entriesFor('stage'))).applied).toHaveLength(1);
      state.bootRun = false;
      expect((await driver.applyMigrationEntries(await entriesFor('code'))).applied).toHaveLength(1);
      expect(armed).toEqual([`${BOOT_LOCK_WAIT_MS}ms`, `${state.lockWaitMs}ms`]);
      expect(state.lockWaitMs).toBeGreaterThan(BOOT_LOCK_WAIT_MS);
    }, 60_000);

    it('a build whose answer never comes still ends the start', async () => {
      await makeSlow(1);
      // A network that keeps the connection open and drops what comes back on
      // it, from the moment it carries the build. PostgreSQL finishes; this
      // process never hears of it.
      const target = new URL(cell.url!);
      const sockets: net.Socket[] = [];
      const proxy = net.createServer((client) => {
        const server = net.connect(Number(target.port || 5432), target.hostname);
        let silent = false;
        sockets.push(client, server);
        for (const socket of [client, server]) socket.on('error', () => {});
        client.on('data', (sent) => {
          silent ||= sent.includes('INDEX CONCURRENTLY');
          server.write(sent);
        });
        server.on('data', (answer) => void (silent || client.write(answer)));
        client.on('close', () => server.destroy());
        server.on('close', () => client.destroy());
      });
      await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
      try {
        const through = new URL(target);
        through.hostname = '127.0.0.1';
        through.port = String((proxy.address() as net.AddressInfo).port);
        const { ended } = await starting([objectOf(JOB, ['stage'])], { ...(cell.config() as any), connection: through.href });
        expect(ended).toMatch(/syncs-the-schema start timeout after \d+ms/);
      } finally {
        for (const socket of sockets) socket.destroy();
        await new Promise((resolve) => proxy.close(resolve));
      }
    }, 60_000);
  });
}

declareDialectCell(PG_CELL, 'a start that builds indexes (#46946)', declareStarts);

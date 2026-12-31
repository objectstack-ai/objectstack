// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43202] Two cross-object batches (`POST {basePath}/batch`) holding one
 * version of one record, sent at once: one answers 200, the other
 * `409 CONCURRENT_UPDATE`. Before, the version phase only read, so both passed
 * it and the later batch overwrote the earlier one with a 200.
 *
 * Real servers, because the defect needs two connections: SQLite's pool holds
 * one, so its second batch never starts before the first commits. Real engine,
 * real protocol, real `RestServer` route.
 *
 * The overlap is arranged, not hoped for: every invoice write waits in a
 * `beforeUpdate` hook until a second one arrives or {@link OVERLAP_MS} has
 * passed. Two batches that both passed the version phase therefore meet there
 * and both commit (what the code before the locks did, every time); with the
 * locks the second is still waiting in the phase, and the first goes on alone.
 *
 * [#47276] Each server twice: as the engine's primary, and as the default
 * datasource a project declares (`datasourceMapping` with `default: true`)
 * beside a primary that holds none of the objects. The transaction opens on the
 * declared one there, so the locks have to be asked of that driver too.
 *
 * Needs `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` and reports a named SKIP
 * for the one that is missing; `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns that
 * into a red.
 *
 * CI runs both cells on live servers. What needs no server, the lock request
 * itself, is in `cross-object-batch-expected-version.test.ts`.
 *
 * [#46331] The same cells also pin `installDefaultOrganization`: the live files
 * of one CI step share a database and call it at the same moment. It is pinned
 * here because this file has a schema and a database of its own to empty.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const NAMESPACE = 'os_43202_batch_version_lock';
const OVERLAP_MS = 400;

const INVOICE = {
  name: 'bvl_invoice', label: 'Invoice',
  fields: {
    memo: { name: 'memo', type: 'text' as const },
    quantity_sum: { name: 'quantity_sum', type: 'summary' as const, summaryOperations: { object: 'bvl_line', function: 'sum', field: 'quantity' } },
  },
};
const LINE = {
  name: 'bvl_line', label: 'Line',
  fields: {
    invoice: { name: 'invoice', type: 'lookup' as const, reference: 'bvl_invoice' },
    quantity: { name: 'quantity', type: 'number' as const },
  },
};

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;

const CELLS = [
  {
    label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', url: PG_URL,
    admin: () => ({ client: 'pg', connection: PG_URL }),
    config: () => ({ client: 'pg', connection: PG_URL, searchPath: [NAMESPACE] }),
    drop: `drop schema if exists ${NAMESPACE} cascade`, create: `create schema ${NAMESPACE}`,
  },
  {
    label: 'live mysql', env: 'OS_TEST_MYSQL_URL', url: MYSQL_URL,
    admin: () => ({ client: 'mysql2', connection: MYSQL_URL }),
    config: () => {
      const url = new URL(MYSQL_URL!);
      url.pathname = `/${NAMESPACE}`;
      return { client: 'mysql2', connection: url.toString() };
    },
    drop: `drop database if exists ${NAMESPACE}`, create: `create database ${NAMESPACE}`,
  },
];

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

type Answer = { status: number; body: any };

for (const cell of CELLS) {
  if (!cell.url) {
    if (process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1') {
      it(`${cell.env} must be set: this runner declared it provisioned a server`, () => {
        throw new Error(`OS_EXPECT_LIVE_DIALECT_MATRIX=1 without ${cell.env}: the ${cell.label} cell did not run`);
      });
    } else {
      it.skip(`${cell.label}: set ${cell.env} to run this cell`, () => {});
    }
    continue;
  }

  describe.each([
    ['the primary', false],
    ['a declared default', true],
  ] as const)(`[#43202] concurrent batches holding one version (${cell.label}, as %s)`, { timeout: 60_000 }, (_as, declared) => {
    let admin: SqlDriver;
    let engine: ObjectQL;
    let send: (method: string, path: string, req: { params?: object; body?: unknown; headers?: object }) => Promise<Answer>;
    /** Invoice writes now waiting in the hook, each released by a second arrival or the timeout. */
    let waiting: Array<() => void> = [];
    let overlap = false;

    beforeAll(async () => {
      admin = new SqlDriver(cell.admin() as any);
      await admin.execute(cell.drop);
      await admin.execute(cell.create);
      engine = new ObjectQL();
      const server = new SqlDriver(cell.config() as any);
      if (declared) {
        Object.defineProperty(server, 'name', { value: 'home' });
        engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
        engine.registerDriver(server as any);
        engine.setDatasourceMapping([{ default: true, datasource: 'home' }]);
      } else {
        engine.registerDriver(server as any, true);
      }
      await engine.init();
      engine.registry.registerObject(INVOICE as any);
      engine.registry.registerObject(LINE as any);
      await engine.syncSchemas();
      await installDefaultOrganization(engine as any);
      engine.registerHook('beforeUpdate', async () => {
        if (!overlap) return;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, OVERLAP_MS);
          waiting.push(() => { clearTimeout(timer); resolve(); });
          if (waiting.length >= 2) for (const release of waiting.splice(0)) release();
        });
      }, { object: 'bvl_invoice' });

      const rest = new RestServer(
        createMockServer() as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any,
        undefined, undefined, undefined, undefined,
        (async () => engine) as any,
      );
      (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
      rest.registerRoutes();
      send = async (method, path, req) => {
        const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
        expect(route, `${method} ${path}`).toBeDefined();
        const answer: Answer = { status: 200, body: undefined };
        const res: any = {
          write: () => true, end: () => {}, header: () => res,
          status: (code: number) => { answer.status = code; return res; },
          json: (body: any) => { answer.body = body; return res; },
        };
        await route!.handler({ method, params: {}, query: {}, headers: {}, ...req } as any, res);
        return answer;
      };
    });

    afterAll(async () => {
      await engine?.destroy();
      await admin?.execute(cell.drop);
      await admin?.disconnect();
    });

    const token = async (object: string, id: string) =>
      new Date(((await engine.findOne(object, { where: { id } })) as any).updated_at).toISOString();
    let version: { invoice: string; line: string };
    beforeEach(async () => {
      overlap = false;
      waiting = [];
      await engine.delete('bvl_line', { where: {}, multi: true });
      await engine.delete('bvl_invoice', { where: {}, multi: true });
      await engine.insert('bvl_invoice', { id: 'inv-1', memo: 'first' });
      await engine.insert('bvl_line', { id: 'line-1', invoice: 'inv-1', quantity: 1 });
      version = { invoice: await token('bvl_invoice', 'inv-1'), line: await token('bvl_line', 'line-1') };
      // The clock moves past the stamp both writers hold.
      await new Promise((r) => setTimeout(r, 5));
      overlap = true;
    });

    const batch = (operations: unknown[]) => send('POST', '/api/v1/batch', { body: { operations } });
    const header = (memo: string) => ({ object: 'bvl_invoice', action: 'update', id: 'inv-1', data: { memo }, expectedVersion: version.invoice });
    const line = (quantity: number) => ({ object: 'bvl_line', action: 'update', id: 'line-1', data: { quantity }, expectedVersion: version.line });
    const stored = async () => ({
      memo: ((await engine.findOne('bvl_invoice', { where: { id: 'inv-1' } })) as any).memo,
      quantity: Number(((await engine.findOne('bvl_line', { where: { id: 'line-1' } })) as any).quantity),
    });

    /** Exactly one 200; the other is the stale version's 409, and the store holds the winner's values. */
    const expectOneWinner = async (answers: Answer[], values: Array<{ memo: string; quantity: number }>) => {
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      const lost = answers.find((a) => a.status === 409)!;
      expect(lost.body.code).toBe('CONCURRENT_UPDATE');
      const winner = answers.findIndex((a) => a.status === 200);
      expect(await stored()).toEqual(values[winner]);
      expect(lost.body.currentVersion).not.toBe(version.invoice);
      return lost;
    };

    it('the same two operations in each batch: one 200, one 409 CONCURRENT_UPDATE, and nothing of the loser is stored', async () => {
      const answers = await Promise.all([batch([header('A'), line(2)]), batch([header('B'), line(3)])]);
      const lost = await expectOneWinner(answers, [{ memo: 'A', quantity: 2 }, { memo: 'B', quantity: 3 }]);
      expect(lost.body.failedOperation).toEqual({ index: 0, object: 'bvl_invoice' });
      expect(['A', 'B']).toContain(lost.body.currentRecord?.memo);
    });

    it('twenty pairs in a row: each has one 200 and one 409', async () => {
      overlap = false;
      const answered: number[][] = [];
      for (let round = 0; round < 20; round++) {
        version = { invoice: await token('bvl_invoice', 'inv-1'), line: await token('bvl_line', 'line-1') };
        await new Promise((resolve) => setTimeout(resolve, 5));
        const answers = await Promise.all([batch([header(`A${round}`)]), batch([header(`B${round}`)])]);
        answered.push(answers.map((a) => a.status).sort());
      }
      expect(answered).toEqual(Array.from({ length: 20 }, () => [200, 409]));
    });

    it('the operations in opposite orders: the loser is told its version is stale, not that it lost a deadlock', async () => {
      const answers = await Promise.all([batch([line(2), header('A')]), batch([header('B'), line(3)])]);
      await expectOneWinner(answers, [{ memo: 'A', quantity: 2 }, { memo: 'B', quantity: 3 }]);
    });

    it('a second row judged after the wait is read as the winner left it', async () => {
      // The batches share only a line, which the lock order puts last: the
      // loser's own row must not be compared (which on MySQL fixes the
      // transaction's snapshot) before the wait for the shared one is over.
      // The line belongs to no invoice, so writing it recomputes no header the
      // other batch holds (a cycle the database breaks: 409 LOCK_CONFLICT).
      await engine.insert('bvl_invoice', { id: 'inv-2', memo: 'other' });
      await engine.insert('bvl_line', { id: 'line-2', quantity: 1 });
      const other = await token('bvl_invoice', 'inv-2');
      const shared = await token('bvl_line', 'line-2');
      const sharedLine = (quantity: number) => ({ object: 'bvl_line', action: 'update', id: 'line-2', data: { quantity }, expectedVersion: shared });
      const answers = await Promise.all([
        batch([header('A'), sharedLine(2)]),
        batch([{ object: 'bvl_invoice', action: 'update', id: 'inv-2', data: { memo: 'B' }, expectedVersion: other }, sharedLine(3)]),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      expect(answers.find((a) => a.status === 409)!.body.code).toBe('CONCURRENT_UPDATE');
      const line2: any = await engine.findOne('bvl_line', { where: { id: 'line-2' } });
      expect(Number(line2.quantity)).toBe(answers[0]!.status === 200 ? 2 : 3);
    });

    it('a batch beside a single-record PATCH with If-Match: one of the two is refused', async () => {
      const answers = await Promise.all([
        batch([header('A'), line(2)]),
        send('PATCH', '/api/v1/data/:object/:id', { params: { object: 'bvl_invoice', id: 'inv-1' }, headers: { 'if-match': version.invoice }, body: { memo: 'B' } }),
      ]);
      await expectOneWinner(answers, [{ memo: 'A', quantity: 2 }, { memo: 'B', quantity: 1 }]);
    });

    it('control: batches with no version both commit', async () => {
      const unguarded = (memo: string) => [{ object: 'bvl_invoice', action: 'update', id: 'inv-1', data: { memo } }];
      const answers = await Promise.all([batch(unguarded('A')), batch(unguarded('B'))]);
      expect(answers.map((a) => a.status)).toEqual([200, 200]);
    });
  });

  describe(`[#46331] two engines install the default organization at once (${cell.label})`, { timeout: 60_000 }, () => {
    type Engine = Parameters<typeof installDefaultOrganization>[0];
    type Driver = NonNullable<ReturnType<Engine['getDriverForObject']>>;
    let admin: SqlDriver;
    let engines: ObjectQL[] = [];

    beforeEach(async () => {
      admin = new SqlDriver(cell.admin() as any);
      await admin.execute(cell.drop);
      await admin.execute(cell.create);
      engines = [];
      for (let i = 0; i < 2; i++) {
        const engine = new ObjectQL();
        engine.registerDriver(new SqlDriver(cell.config() as any), true);
        await engine.init();
        engines.push(engine);
      }
      // The table is there before the race: creating it is not the kit's step.
      await installDefaultOrganization(engines[0] as any);
      await driverOf(engines[0]!).deleteMany('sys_organization', { where: {} });
    });

    afterEach(async () => {
      for (const engine of engines) await engine.destroy();
      await admin.execute(cell.drop);
      await admin.disconnect();
    });

    const driverOf = (engine: ObjectQL) => (engine as any).getDriverForObject('sys_organization') as SqlDriver;
    const readRow = (engine: ObjectQL) => driverOf(engine).findOne('sys_organization', { where: { id: DEFAULT_ORGANIZATION_ID } });
    /** `engine` as the kit sees it, with `over` in place of those calls of its driver. */
    const withDriver = (engine: ObjectQL, over: Partial<Driver>): Engine => ({
      registry: engine.registry as any,
      getSchema: (object) => engine.getSchema(object),
      syncSchemas: () => engine.syncSchemas(),
      getDriverForObject: () => ({
        create: (object, data) => driverOf(engine).create(object, data),
        findOne: () => readRow(engine),
        ...over,
      }),
    });
    const stored = async () => (await driverOf(engines[0]!).find('sys_organization', { where: {} })).map((row: any) => row.id);

    it('both read "not there" before either inserts: both return, and one row is stored', async () => {
      const firstReads: unknown[] = [];
      let release!: () => void;
      const bothRead = new Promise<void>((resolve) => { release = resolve; });
      const held = (engine: ObjectQL) => {
        let first = true;
        return withDriver(engine, {
          findOne: async () => {
            const row = await readRow(engine);
            if (!first) return row;
            first = false;
            firstReads.push(row ?? null);
            if (firstReads.length === 2) release();
            await bothRead;
            return row;
          },
        });
      };
      const calls = await Promise.allSettled(engines.map((engine) => installDefaultOrganization(held(engine))));
      expect(firstReads).toEqual([null, null]);
      expect(calls).toEqual([{ status: 'fulfilled', value: undefined }, { status: 'fulfilled', value: undefined }]);
      expect(await stored()).toEqual([DEFAULT_ORGANIZATION_ID]);
    });

    it('an insert the database refuses for another reason still fails the setup, with that error', async () => {
      const engine = engines[0]!;
      let refusal: unknown;
      const refused = withDriver(engine, {
        create: (object, data) => driverOf(engine).create(object, { ...data, no_such_column: 1 }).catch((error) => {
          refusal = error;
          throw error;
        }),
      });
      const failure = await installDefaultOrganization(refused).then(() => 'returned', (error) => error);
      expect(refusal).toBeInstanceOf(Error);
      expect(failure).toBe(refusal);
      expect(await readRow(engine)).toBeFalsy();
    });
  });
}

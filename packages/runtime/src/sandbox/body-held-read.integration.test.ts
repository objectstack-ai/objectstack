// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hook or action body holds a record for the rest of its transaction with
 * `find` / `findOne({ …, lockRows: true })`, without writing to it.
 *
 * A real `ObjectQL` on a real `SqlDriver`, and the real `QuickJSScriptRunner`
 * behind the real body factories. Each cell runs the same bodies. SQLite always
 * runs, and shows that they run there; the PostgreSQL and MySQL cells also boot
 * a second engine on the same database, the other server, and run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set, in CI by the
 * `Temporal Conformance (live PG + MySQL)` job.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const ORDER = 'bhr_order';
const LINE = 'bhr_line';
const GATE = 'bhr_gate';
const SEEN = 'bhr_seen';
const OBJECTS = [
  { name: ORDER, fields: { state: { type: 'text', name: 'state' }, rank: { type: 'number', name: 'rank' } } },
  { name: LINE, fields: { order: { type: 'text', name: 'order' } } },
  /** An insert here waits until the test lets it go: a body stops inside its transaction. */
  { name: GATE, fields: { name: { type: 'text', name: 'name' } } },
  { name: SEEN, fields: { answer: { type: 'text', name: 'answer' } } },
];
const SYS = { context: { isSystem: true } } as const;
const ALL = ['api.read', 'api.write', 'api.transaction'];

const CELLS = [
  { label: 'sqlite', env: null, config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', config: { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } },
  { label: 'live mysql', env: 'OS_TEST_MYSQL_URL', config: { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } },
] as const;

/** A line may only be added to a draft order. */
const LINE_HOOK = `
  const order = await ctx.api.object('${ORDER}').findOne({ where: { id: ctx.input.order }, lockRows: true });
  if (!order || order.state !== 'draft') throw new Error('Order is ' + (order && order.state));`;

/** An after hook that cannot abort its write runs in no transaction, unless it opens one. */
const LOG_HOOK = `
  const hold = () => ctx.api.object('${ORDER}').findOne({ where: { id: 'a' }, lockRows: true });
  let answer;
  try { answer = (await hold()).state; } catch (e) { answer = e.status + ' ' + e.code; }
  const own = await ctx.api.transaction(hold);
  await ctx.api.object('${SEEN}').insert({ answer: answer + ', then ' + own.state });`;

/** Hold the orders of `query`, then stop at the gate while holding them. */
const holdAtGate = (query: string) => `
  return await ctx.api.transaction(async () => {
    const held = await ctx.api.object('${ORDER}').find(${query});
    await ctx.api.object('${GATE}').insert({ name: 'held' });
    return held.map((r) => r.id + ':' + r.state);
  });`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** `'waiting'` while `run` has not settled after a third of a second. */
const settledYet = (run: Promise<unknown>) =>
  Promise.race([run.then(() => 'settled', () => 'settled'), wait(350).then(() => 'waiting')]);

function serverOn(driver: any) {
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  const hookRuns: string[] = [];
  let release = () => {};
  let arrived = () => {};
  const gate = { reached: new Promise<void>((resolve) => { arrived = resolve; }), open: () => release() };
  const opened = new Promise<void>((resolve) => { release = resolve; });
  const start = async () => {
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(object as any);
    engine.registerHook('beforeInsert', async () => { arrived(); await opened; }, { object: GATE, packageId: 'bhr_gate' });
    for (const event of ['beforeUpdate', 'afterUpdate']) {
      engine.registerHook(event, async () => { hookRuns.push(event); }, { object: ORDER, packageId: 'bhr_count' });
    }
    const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bhr' });
    bindHooksToEngine(engine, [{
      name: 'bhr_line_needs_draft', object: LINE, events: ['beforeInsert'], onError: 'abort',
      body: { language: 'js', source: LINE_HOOK, capabilities: ALL },
    }, {
      name: 'bhr_gate_logs', object: GATE, events: ['afterDelete'], onError: 'log',
      body: { language: 'js', source: LOG_HOOK, capabilities: ALL },
    }] as any, { packageId: 'bhr', bodyRunner });
  };
  const context = { userId: 'u_bhr', isSystem: true };
  const run = (source: string, capabilities = ALL): Promise<any> =>
    actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'bhr' })({
      name: 'bhr_action', objectName: ORDER, type: 'script', body: { language: 'js', source, capabilities },
    })!({ recordId: 'a', record: {}, executionContext: context, api: engine.createContext(context as any) } as any);
  const addLine = (order: string) => engine.insert(LINE, { order }, SYS);
  const order = async (id: string) => (await engine.findOne(ORDER, { where: { id } }, SYS)) as any;
  return { engine, start, run, addLine, order, gate, hookRuns };
}

/** Update an order on `server` in a transaction that stays open until `commit`. */
async function writeAndPause(server: ReturnType<typeof serverOn>, data: Record<string, unknown>) {
  let commit = () => {};
  const paused = new Promise<void>((resolve) => { commit = resolve; });
  await new Promise<void>((written, failed) => {
    server.engine.transaction(async (trx: any) => {
      await server.engine.update(ORDER, data, { context: { ...trx, isSystem: true } });
      written();
      await paused;
    }, SYS.context as any).catch(failed);
  });
  return { commit };
}

for (const cell of CELLS) {
  describe.skipIf(cell.env !== null && !process.env[cell.env])(
    `a body holds records without writing them — ${cell.label}${cell.env ? ` (needs ${cell.env})` : ''}`,
    () => {
      const servers: Array<ReturnType<typeof serverOn>> = [];
      afterEach(async () => {
        for (const server of servers.splice(0)) {
          server.gate.open();
          await server.engine.destroy().catch(() => {});
        }
        const cleaner = new SqlDriver(cell.config as any);
        for (const { name } of OBJECTS) await cleaner.execute(`drop table if exists ${name}`).catch(() => {});
        await cleaner.disconnect().catch(() => {});
      });

      async function boot(count = 1) {
        const driver = new SqlDriver(cell.config as any);
        for (const { name } of OBJECTS) await driver.execute(`drop table if exists ${name}`);
        await driver.initObjects(OBJECTS as any);
        for (let i = 0; i < count; i++) {
          const server = serverOn(i === 0 ? driver : new SqlDriver(cell.config as any));
          await server.start();
          servers.push(server);
        }
        for (const [i, id] of ['a', 'b', 'c'].entries()) {
          await servers[0]!.engine.insert(ORDER, { id, state: 'draft', rank: 3 - i }, SYS);
        }
        return servers;
      }

      it('answers the records in the order asked for, and writes nothing', async () => {
        const [server] = await boot();
        const before = await server!.order('a');
        server!.gate.open();
        await expect(server!.run(holdAtGate("{ orderBy: [{ field: 'rank' }], limit: 2, lockRows: true }"))).resolves.toEqual(['c:draft', 'b:draft']);
        await expect(server!.run(holdAtGate("{ where: { id: { $in: ['a', 'c'] } }, orderBy: [{ field: 'rank', order: 'desc' }], fields: ['id', 'state'], lockRows: true }"))).resolves.toEqual(['a:draft', 'c:draft']);
        await expect(server!.run(holdAtGate("{ where: { state: 'gone' }, lockRows: true }"))).resolves.toEqual([]);
        expect(await server!.order('a')).toEqual(before);
        expect(server!.hookRuns).toEqual([]);
      }, 30_000);

      it("a hook body runs in its write's transaction, so it can hold there", async () => {
        const [server] = await boot();
        await expect(server!.addLine('a')).resolves.toMatchObject({ order: 'a' });
        await server!.engine.update(ORDER, { id: 'b', state: 'confirmed' }, SYS);
        await expect(server!.addLine('b')).rejects.toThrow(/Order is confirmed/);
        await expect(server!.addLine('none')).rejects.toThrow(/Order is null/);
      }, 30_000);

      it('a hook that cannot abort its write opens the transaction itself', async () => {
        const [server] = await boot();
        server!.gate.open();
        const { id } = (await server!.engine.insert(GATE, { name: 'x' }, SYS)) as any;
        await server!.engine.delete(GATE, { where: { id }, ...SYS });
        expect(await server!.engine.find(SEEN, {}, SYS)).toMatchObject([{ answer: '428 PRECONDITION_REQUIRED, then draft' }]);
      }, 30_000);

      it('is refused outside a transaction, with the code a body can branch on', async () => {
        const [server] = await boot();
        const answer = await server!.run(`
          try { await ctx.api.object('${ORDER}').findOne({ where: { id: 'a' }, lockRows: true }); }
          catch (e) { return { code: e.code, status: e.status }; }`);
        expect(answer).toEqual({ code: 'PRECONDITION_REQUIRED', status: 428 });
      }, 30_000);

      it('is a write to the sandbox: a body without `api.write` is refused, and reads as before without the option', async () => {
        const [server] = await boot();
        const read = (option: string) => server!.run(
          `return await ctx.api.transaction(async () => (await ctx.api.object('${ORDER}').findOne({ where: { id: 'a' }${option} })).state);`,
          ['api.read', 'api.transaction'],
        );
        await expect(read(', lockRows: true')).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES', status: 403 });
        await expect(read(', lockRows: false')).resolves.toBe('draft');
        await expect(read('')).resolves.toBe('draft');
      }, 30_000);

      describe.skipIf(cell.env === null)('beside another server', () => {
        it('a hook body waits for a write another transaction has made, and reads what it committed', async () => {
          const [here, there] = await boot(2);
          const write = await writeAndPause(there!, { id: 'a', state: 'confirmed' });
          const adding = here!.addLine('a');
          expect(await settledYet(adding)).toBe('waiting');
          write.commit();
          await expect(adding).rejects.toThrow(/Order is confirmed/);
        }, 30_000);

        it('another update waits until the body ends, and a reader does not', async () => {
          const [here, there] = await boot(2);
          const body = here!.run(holdAtGate("{ where: { state: 'draft' }, orderBy: [{ field: 'rank' }], limit: 2, lockRows: true }"));
          await here!.gate.reached;
          const held = there!.engine.update(ORDER, { id: 'c', state: 'confirmed' }, SYS);
          expect(await settledYet(held)).toBe('waiting');
          expect((await there!.order('c')).state).toBe('draft');
          // `a` is the one the page left out.
          await there!.engine.update(ORDER, { id: 'a', state: 'confirmed' }, SYS);
          here!.gate.open();
          await expect(body).resolves.toEqual(['c:draft', 'b:draft']);
          await held;
          expect((await there!.order('c')).state).toBe('confirmed');
        }, 30_000);

        it('leaves out a record that stopped matching while it waited', async () => {
          const [here, there] = await boot(2);
          const other = there!.run(`
            return await ctx.api.transaction(async () => {
              await ctx.api.object('${ORDER}').update({ id: 'b', state: 'confirmed' });
              await ctx.api.object('${GATE}').insert({ name: 'held' });
            });`);
          await there!.gate.reached;
          here!.gate.open();
          const body = here!.run(holdAtGate("{ where: { state: 'draft' }, orderBy: [{ field: 'rank' }], lockRows: true }"));
          expect(await settledYet(body)).toBe('waiting');
          there!.gate.open();
          await other;
          await expect(body).resolves.toEqual(['c:draft', 'a:draft']);
        }, 30_000);

        it('two bodies that ask for the same records in opposite orders do not deadlock', async () => {
          const [here, there] = await boot(2);
          for (let i = 0; i < 5; i++) await here!.engine.insert(ORDER, { id: `m${i}`, state: 'many', rank: i }, SYS);
          here!.gate.open();
          there!.gate.open();
          // Another transaction has the middle record, so both bodies are part of the way through their list when it ends.
          const middle = await writeAndPause(here!, { id: 'm2', state: 'many' });
          const both = Promise.all([
            here!.run(holdAtGate("{ where: { state: 'many' }, orderBy: [{ field: 'rank' }], lockRows: true }")),
            there!.run(holdAtGate("{ where: { state: 'many' }, orderBy: [{ field: 'rank', order: 'desc' }], lockRows: true }")),
          ]);
          expect(await settledYet(both)).toBe('waiting');
          middle.commit();
          const [one, two] = await both;
          expect(one).toEqual(['m0:many', 'm1:many', 'm2:many', 'm3:many', 'm4:many']);
          expect(two).toEqual([...one].reverse());
        }, 60_000);
      });
    },
  );
}

describe('a body holds records — a driver without row locks', () => {
  it('is refused, never answered unlocked', async () => {
    const driver = new SqlDriver(CELLS[0].config as any);
    Object.defineProperty(driver, 'supports', { value: { ...driver.supports, lockRows: false } });
    await driver.initObjects(OBJECTS as any);
    const server = serverOn(driver);
    await server.start();
    try {
      const answer = await server.run(`
        return await ctx.api.transaction(async () => {
          try { await ctx.api.object('${ORDER}').find({ where: { id: 'a' }, lockRows: true }); }
          catch (e) { return { code: e.code, status: e.status }; }
        });`);
      expect(answer).toEqual({ code: 'NOT_IMPLEMENTED', status: 501 });
    } finally {
      await server.engine.destroy();
    }
  }, 30_000);
});

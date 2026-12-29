// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46621] The flows that the rows of one bulk write start take turns: one
 * works, and the next goes on while it waits for an outside service. The write
 * still answers when all of them have returned.
 *
 * A real kernel, SQLite with its one connection, the `http` step and a server
 * that answers late. `count` is the step that shows an overlap: it reads a
 * number, waits a moment and writes it back one higher, so two runs at work at
 * once lose one of the two.
 *
 * `@objectstack/service-automation` resolves to its BUILT `dist/`, as in the
 * other end-to-end files of this package.
 */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTriggerPlugin } from './plugin.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const execution = { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID };
const sys = { context: execution } as never;
const AT_ONCE = 10;

const open: Array<() => unknown> = [];
afterEach(async () => {
  while (open.length) await open.pop()?.();
  vi.unstubAllEnvs();
});

/**
 * A server that knows how many calls it had open at once. It answers after
 * `delayMs`, or as soon as `together` calls are open: a count that does not
 * depend on how fast the machine is.
 */
async function serve(delayMs: number, together = Infinity) {
  const seen = { received: 0, most: 0, url: '' };
  const waiting = new Set<() => void>();
  const server = createServer((_req, res) => {
    seen.received++;
    const answer = () => { if (waiting.delete(answer)) res.writeHead(200).end('{}'); };
    waiting.add(answer);
    seen.most = Math.max(seen.most, waiting.size);
    if (waiting.size >= together) for (const each of [...waiting]) each();
    else setTimeout(answer, delayMs);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(() => { server.closeAllConnections(); return new Promise((done) => server.close(done)); });
  seen.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  return seen;
}

type Row = { id: string; title: string };
const rows = (count: number, prefix = 't') => Array.from({ length: count }, (_, i) => ({ title: `${prefix}${i}` }));
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function boot() {
  vi.stubEnv('OS_EGRESS_ALLOWED_TARGETS', '127.0.0.1');
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  open.push(() => driver.disconnect());
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin());
  await kernel.use(new RecordChangeTriggerPlugin());
  await kernel.bootstrap();
  open.push(() => kernel.shutdown());

  const ql = kernel.getService<ObjectQL>('objectql');
  ql.registerDriver(driver as never, true);
  for (const name of ['task', 'part', 'counter']) {
    ql.registry.registerObject({
      name, label: name,
      fields: { title: { name: 'title', type: 'text' }, total: { name: 'total', type: 'number' } },
    } as never, 'test', 'test');
  }
  await installDefaultOrganization(ql as never);
  await ql.syncSchemas();
  const counter = (await ql.insert('counter', { title: 'c', total: 0 }, sys) as Row).id;
  const total = async () => Number((await ql.findOne('counter', { where: { id: counter }, ...(sys as object) } as never) as { total: number }).total);

  const automation = kernel.getService<AutomationEngine>('automation');
  /** What the `count` steps saw: the record's title and the run's caller, in the order they ended. */
  const counted: string[] = [];
  automation.registerNodeExecutor({
    type: 'count',
    async execute(_node, variables, context) {
      const before = await total();
      await pause(2);
      await ql.update('counter', { id: counter, total: before + 1 }, sys);
      counted.push(`${(variables.get('$record') as Row).title}:${(context as { userId?: string }).userId ?? ''}`);
      return { success: true };
    },
  });
  /** A flow made of `nodes`, joined in a line unless `edges` says otherwise. */
  const flow = (event: string, nodes: Array<Record<string, unknown>>, more: { name?: string; object?: string; edges?: Array<[from: string, to: string, type?: string]> } = {}) => {
    const { name = 'on_task', object = 'task' } = more;
    const all = [{ id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: event } }, ...nodes, { id: 'end', type: 'end', label: 'End' }];
    const edges = more.edges ?? all.slice(1).map((node, i): [string, string] => [all[i]!.id as string, node.id as string]);
    automation.registerFlow(name, {
      name, label: name, type: 'record_change', status: 'active', nodes: all,
      edges: edges.map(([source, target, type], i) => ({ id: `e${i}`, source, target, ...(type ? { type } : {}) })),
    } as never);
  };
  const failed = async (name = 'on_task') => (await automation.listRuns(name, { limit: 200 })).filter((run) => run.status !== 'completed').length;
  return { driver, ql, automation, flow, total, counted, failed };
}

const call = (url: string, more: Record<string, unknown> = {}) => ({ id: 'call', type: 'http', label: 'Call', config: { url, method: 'POST' }, ...more });
const count = { id: 'count', type: 'count', label: 'Count', config: {} };

type Door = (ql: ObjectQL) => Promise<unknown>;
const doors: Array<[string, string, Door]> = [
  ['a bulk create', 'record-after-create', (ql) => ql.insert('task', rows(25), sys)],
  ['a bulk create in a transaction', 'record-after-create', (ql) => ql.transaction(
    async (trx: unknown) => { for (const row of rows(25)) await ql.insert('task', row, { context: trx } as never); }, execution)],
  ['a bulk update', 'record-after-update', (ql) => ql.update('task', { total: 1 }, { where: {}, multi: true, ...(sys as object) } as never)],
  ['a bulk delete', 'record-after-delete', (ql) => ql.delete('task', { where: {}, multi: true, ...(sys as object) } as never)],
];

describe('#46621 — the flows of one bulk write take turns', () => {
  it.each(doors)('%s: calls wait side by side up to the limit, no update is lost, and the write waits for all', async (_name, event, write) => {
    const server = await serve(500, AT_ONCE);
    const { ql, flow, total, failed } = await boot();
    if (event !== 'record-after-create') await ql.insert('task', rows(25), sys);
    flow(event, [{ ...count, id: 'before' }, call(server.url), count]);
    await write(ql);
    expect(await total()).toBe(50);
    expect([server.received, server.most, await failed()]).toEqual([25, AT_ONCE, 0]);
  });

  it('flows that wait for nothing outside run one after another, in row order', async () => {
    const { ql, flow, total, counted } = await boot();
    flow('record-after-create', [count]);
    await ql.insert('task', rows(15), sys);
    expect(counted).toEqual(rows(15).map((row) => `${row.title}:`));
    expect(await total()).toBe(15);
  });

  it('a parallel block keeps the turn while one of its branches works', async () => {
    const server = await serve(300, 2);
    const { ql, flow, total, failed } = await boot();
    const region = (...nodes: unknown[]) => ({ nodes, edges: [] });
    flow('record-after-create', [{
      id: 'both', type: 'parallel', label: 'Both',
      config: { branches: [region(call(server.url)), region(count)] },
    }, { ...count, id: 'after' }]);
    await ql.insert('task', rows(12), sys);
    expect([await total(), await failed()]).toEqual([24, 0]);
    expect(server.most).toBeGreaterThan(1);
  });

  it('so does a step with two ways out', async () => {
    const server = await serve(300, 2);
    const { ql, flow, total, failed } = await boot();
    flow('record-after-create', [count, call(server.url)], { edges: [['start', 'count'], ['start', 'call'], ['count', 'end']] });
    await ql.insert('task', rows(8), sys);
    expect([await total(), await failed()]).toEqual([8, 0]);
    expect(server.most).toBeGreaterThan(1);
  });

  it('a step given up at its time limit leaves the run with its turn, whatever its call does later', async () => {
    const server = await serve(120);
    const { ql, flow, total, counted } = await boot();
    // The call is still open when the run goes on, and ends while a run is at work.
    flow('record-after-create', [call(server.url, { timeoutMs: 40 }), count, { ...count, id: 'again' }, { ...count, id: 'last' }], {
      edges: [['start', 'call'], ['call', 'end'], ['call', 'count', 'fault'], ['count', 'again'], ['again', 'last'], ['last', 'end']],
    });
    await ql.insert('task', rows(20), sys);
    expect([counted.length, await total(), server.received]).toEqual([60, 60, 20]);
    expect(server.most).toBeGreaterThan(1);
  });

  it.each([['the step that calls', false], ['a block around it', true]])(
    'the time a run stands in line does not count against the time limit of %s',
    async (_name, block) => {
      const server = await serve(100, AT_ONCE);
      const { ql, automation, flow, failed } = await boot();
      // Ten rows of it are longer than the limit; one answer is far from it.
      automation.registerNodeExecutor({ type: 'work', async execute() { await pause(150); return { success: true }; } });
      const calling = block
        ? { id: 'both', type: 'parallel', label: 'Both', timeoutMs: 700, config: { branches: [1, 2].map((n) => ({ nodes: [call(server.url, { id: `call${n}` })], edges: [] })) } }
        : call(server.url, { timeoutMs: 700 });
      flow('record-after-create', [calling, { id: 'work', type: 'work', label: 'Work', config: {} }]);
      await ql.insert('task', rows(12), sys);
      expect([await failed(), server.received]).toEqual([0, block ? 24 : 12]);
    },
  );

  it('two flows on one record keep their order and never overlap', async () => {
    const server = await serve(20);
    const { ql, automation, flow } = await boot();
    const log: string[] = [];
    automation.registerNodeExecutor({
      type: 'note',
      async execute(node, variables) { log.push(`${(variables.get('$record') as Row).title} ${node.label}`); return { success: true }; },
    });
    const note = (label: string) => ({ id: label, type: 'note', label, config: {} });
    flow('record-after-create', [note('a+'), call(server.url), note('a-')], { name: 'first' });
    flow('record-after-create', [note('b+'), call(server.url), note('b-')], { name: 'second' });
    await ql.insert('task', rows(4), sys);
    for (const { title } of rows(4)) {
      expect(log.filter((line) => line.startsWith(title))).toEqual(['a+', 'a-', 'b+', 'b-'].map((what) => `${title} ${what}`));
    }
  });

  it('a run that updates another row starts that row\'s run, while the row\'s own first run waits outside', async () => {
    const server = await serve(300, 8);
    const { ql, automation, flow, failed } = await boot();
    const ran: string[] = [];
    const ids = new Map<string, string>();
    ql.registerHook('afterInsert', (ctx) => { const row = ctx.result as Row; ids.set(row.title, row.id); }, { object: 'task', packageId: 'test:ids' });
    automation.registerNodeExecutor({
      type: 'touch_next',
      async execute(_node, variables) {
        const { title, total } = variables.get('$record') as Row & { total?: number | null };
        ran.push(`${title} ${total ?? 'new'}`);
        const next = `t${(Number(title.slice(1)) + 1) % 8}`;
        if (total == null) await ql.update('task', { id: ids.get(next), total: 1 }, sys);
        return { success: true };
      },
    });
    flow('record-after-write', [{ id: 'touch', type: 'touch_next', label: 'Touch', config: {} }, call(server.url)]);
    await ql.insert('task', rows(8), sys);
    expect(ran.slice().sort()).toEqual(rows(8).flatMap(({ title }) => [`${title} 1`, `${title} new`]).sort());
    expect(await failed()).toBe(0);
  });

  it('two bulk creates at once: each run keeps the caller of its own write', async () => {
    const server = await serve(20);
    const { ql, flow, counted } = await boot();
    flow('record-after-create', [call(server.url), count]);
    const as = (userId: string, prefix: string) => ql.insert('task', rows(12, prefix), { context: { ...execution, userId } } as never);
    await Promise.all([as('user_a', 'a'), as('user_b', 'b')]);
    expect(counted.slice().sort()).toEqual([...rows(12, 'a').map((r) => `${r.title}:user_a`), ...rows(12, 'b').map((r) => `${r.title}:user_b`)].sort());
  });

  it('a handler that throws at the third row does not cost the two before it their flows', async () => {
    const server = await serve(10);
    const { ql, flow, counted } = await boot();
    flow('record-after-create', [call(server.url), count]);
    ql.registerHook('afterInsert', (ctx) => { if ((ctx.result as Row).title === 't2') throw new Error('refused'); }, { object: 'task', packageId: 'test:late', priority: -1 } as never);
    await expect(ql.insert('task', rows(5), sys)).rejects.toThrow('refused');
    expect(counted).toEqual(['t0:', 't1:']);
  });

  it('a write that a handler makes has its flows run before it answers', async () => {
    const server = await serve(10);
    const { ql, flow, counted } = await boot();
    flow('record-after-create', [call(server.url), count], { object: 'part' });
    const seen: number[] = [];
    ql.registerHook('afterInsert', async (ctx) => {
      const { title } = ctx.result as Row;
      await ql.insert('part', rows(2, `${title}-`), sys);
      seen.push(counted.length);
    }, { object: 'task', packageId: 'test:parts' });
    await ql.insert('task', rows(3), sys);
    expect(seen).toEqual([2, 4, 6]);
  });

  it('a run that waits outside inside a transaction keeps its turn: the next one would need its connection', async () => {
    const server = await serve(20);
    const { ql, automation, flow, failed } = await boot();
    // The step's own write to `part` runs a before-flow, in the step's transaction.
    flow('record-before-create', [call(server.url)], { name: 'before_part', object: 'part' });
    automation.registerNodeExecutor({
      type: 'in_transaction',
      async execute() {
        await ql.transaction(async (trx: unknown) => { await ql.insert('part', { title: 'p' }, { context: trx } as never); }, execution);
        return { success: true };
      },
    });
    flow('record-after-create', [{ id: 'tx', type: 'in_transaction', label: 'Tx', config: {} }]);
    await ql.insert('task', rows(5), sys);
    expect([await failed(), server.received, server.most]).toEqual([0, 5, 1]);
    expect(await ql.find('part', sys)).toHaveLength(5);
  });

  it('in a transaction opened on the driver, whose end the engine is never told, the runs stay in the row\'s place', async () => {
    const server = await serve(10);
    const { driver, ql, flow } = await boot();
    flow('record-after-create', [call(server.url)]);
    const trx = await driver.beginTransaction();
    await ql.insert('task', rows(4), { context: { ...execution, transaction: trx } } as never);
    expect([server.received, server.most]).toEqual([4, 1]);
    await driver.commit(trx);
  });
});

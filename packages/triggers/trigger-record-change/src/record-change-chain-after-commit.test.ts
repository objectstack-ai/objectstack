// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #42804 beside the record-change chain limit (`record-change-chain.ts` in
 * `@objectstack/service-automation`): an after-event flow waits for the commit
 * of the unit its write is in, and a run started from that queue is still the
 * next link of the chain of the run that wrote the record. A loop therefore
 * stops at the limit on an object whose writes open a unit, as it does on one
 * whose writes open none.
 *
 * The real automation engine, the real trigger, and the real engine over
 * SQLite. A blocking `afterInsert` hook declared in metadata makes every write
 * of both objects open a unit.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { Hook } from '@objectstack/spec/data';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTrigger, type RecordChangeDataEngine } from './record-change-trigger.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const LIMIT = 4;
/** Stops a loop whose limit does not hold, so a red run ends. */
const RUNAWAY = 15;

const execution = { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID };
const sys = { context: execution } as never;

const open: SqlDriver[] = [];
afterEach(async () => {
  while (open.length) await open.pop()?.disconnect();
});

type Write = (ql: ObjectQL, object: string) => Promise<unknown>;

async function boot(write: Write, opts: { hooks: boolean; onTask?: string }) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  open.push(driver);
  const silent = { info() {}, warn() {}, debug() {}, error() {} };
  const ql = new ObjectQL({ logger: silent } as never);
  ql.registerDriver(driver as never, true);
  for (const name of ['task', 'other']) {
    ql.registry.registerObject({ name, label: name, fields: { title: { name: 'title', type: 'text' } } } as never, 'test', 'test');
  }
  await installDefaultOrganization(ql as never);

  /** What happened, in order: each run as it starts, each unit as it commits. */
  const log: string[] = [];
  const commit = driver.commit.bind(driver);
  driver.commit = async (...args: Parameters<typeof commit>) => { await commit(...args); log.push('commit'); };

  const refusals: string[] = [];
  const engine = new AutomationEngine(
    { ...silent, error: (_m: string, _e?: unknown, meta?: unknown) => {
      const said = JSON.stringify(meta ?? '');
      if (said.includes('Record-change chain limit reached')) refusals.push(said);
    } } as never,
    undefined,
    { maxRecordChangeChainDepth: LIMIT },
  );
  engine.registerTrigger(new RecordChangeTrigger(ql as unknown as RecordChangeDataEngine, silent) as never);
  const ran: string[] = [];
  engine.registerNodeExecutor({
    type: 'write_to',
    async execute(node, variables) {
      const flow = String(variables.get('$flowName'));
      ran.push(flow);
      log.push(flow);
      if (ran.length < RUNAWAY) await write(ql, (node.config as { object: string }).object);
      return { success: true };
    },
  });
  for (const [name, on, to] of [['on_task', 'task', 'other'], ['on_other', 'other', 'task']] as const) {
    engine.registerFlow(name, {
      name, label: name, type: 'record_change', status: 'active',
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: on, triggerType: on === 'task' ? opts.onTask ?? 'record-after-create' : 'record-after-create' } },
        { id: 'write', type: 'write_to', label: 'Write', config: { object: to } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'write' }, { id: 'e2', source: 'write', target: 'end' }],
    } as never);
  }
  if (opts.hooks) {
    bindHooksToEngine(ql, ['task', 'other'].map((object) => ({
      name: `${object}_guard`, object, events: ['afterInsert'], priority: 900, handler: () => {},
    } as unknown as Hook)), { packageId: 'app:t' });
  }
  return { ql, engine, ran, refusals, log };
}

const plain: Write = (ql, object) => ql.insert(object, { title: 'x' }, sys);

const writes: Array<[string, boolean, Write]> = [
  ['a plain write that opens no unit', false, plain],
  ['a plain write whose hook opens a unit', true, plain],
  ['an atomic batch', true, (ql, object) => ql.transaction(
    async (trx) => ql.insert(object, [{ title: 'x' }], { context: trx } as never), execution)],
  ['ctx.api.transaction(...)', true, (ql, object) => ql.createContext(execution as never).transaction(
    async (trx) => trx.object(object).insert({ title: 'x' }))],
  ['a transaction begun and committed in separate calls, as a sandboxed body does', true, async (ql, object) => {
    const api = ql.createContext(execution as never);
    const unit = await api.beginTransaction();
    try {
      await unit!.ctx.object(object).insert({ title: 'x' });
    } catch (err) {
      await api.rollbackTransaction(unit!.handle);
      throw err;
    }
    await api.commitTransaction(unit!.handle);
  }],
];

describe('a run started after the commit is still a link of the chain of the run that wrote the record', () => {
  for (const [title, hooks, write] of writes) {
    it(`a loop stops at the limit: ${title}`, async () => {
      const { ql, engine, ran, refusals, log } = await boot(write, { hooks });

      await write(ql, 'task');

      expect(ran).toEqual(['on_task', 'on_other', 'on_task', 'on_other']);
      expect(refusals).toHaveLength(1);
      expect(refusals[0]).toContain('on_task → on_other → on_task → on_other → on_task');
      // The write past the limit is refused: its row is not stored, its unit does
      // not commit, and the failed run is the one that wrote.
      expect(await ql.find('task', { ...(sys as object) } as never)).toHaveLength(2);
      expect((await engine.listRuns('on_task')).filter((r) => r.status === 'failed')).toHaveLength(0);
      expect((await engine.listRuns('on_other')).filter((r) => r.status === 'failed')).toHaveLength(1);
      // Each run starts from the queue: the unit of the write before it has committed.
      if (hooks) expect(log).toEqual(['commit', 'on_task', 'commit', 'on_other', 'commit', 'on_task', 'commit', 'on_other']);
    });
  }

  it('keeps the chain when the unit was opened outside the run that wrote the record', async () => {
    // `on_task` runs BEFORE its row is stored, inside the unit its caller
    // opened, so what it writes waits for a commit made outside its own run.
    const inUnit = writes.find(([title]) => title === 'an atomic batch')![2];
    const { ql, ran, refusals, log } = await boot(inUnit, { hooks: false, onTask: 'record-before-create' });

    await inUnit(ql, 'task');

    expect(ran).toEqual(['on_task', 'on_other', 'on_task', 'on_other']);
    expect(refusals).toHaveLength(1);
    expect(log.slice(0, 3)).toEqual(['on_task', 'commit', 'on_other']);
  });

  it('two writes a person makes in one unit start a chain each', async () => {
    const { ql, ran, refusals } = await boot(plain, { hooks: true });

    await ql.transaction(async (trx) => {
      await ql.insert('task', { title: 'a' }, { context: trx } as never);
      await ql.insert('task', { title: 'b' }, { context: trx } as never);
    }, execution);

    expect(ran).toHaveLength(2 * LIMIT);
    expect(refusals).toHaveLength(2);
  });
});

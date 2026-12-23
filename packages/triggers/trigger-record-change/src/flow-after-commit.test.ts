// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #42804 — an after-event record-change flow runs once the triggering write's
 * unit of work has committed, and the write still answers only when the run
 * has returned.
 *
 * Over the real SQLite driver, whose pool holds ONE connection: a flow run
 * inside the unit kept it for as long as the flow's outside call took, and
 * every other request waited. The object carries a blocking `afterInsert` hook
 * declared in metadata, which is what makes the write door open a unit.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { Hook } from '@objectstack/spec/data';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RecordChangeTrigger, type RecordChangeDataEngine } from './record-change-trigger.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const silent = { info() {}, warn() {}, debug() {}, error() {} };
const sys = { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } } as never;

const open: SqlDriver[] = [];
afterEach(async () => {
  while (open.length) await open.pop()?.disconnect();
});

async function boot(opts: { veto?: boolean; event?: string; flow: (ctx: AutomationContext, ql: ObjectQL) => Promise<void> }) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  open.push(driver);
  const ql = new ObjectQL({ logger: silent } as never);
  ql.registerDriver(driver as never, true);
  for (const name of ['task', 'other']) {
    ql.registry.registerObject({ name, label: name, fields: { title: { name: 'title', type: 'text' }, code: { name: 'code', type: 'text', unique: true } } } as never, 'test', 'test');
  }
  await installDefaultOrganization(ql as never);
  const failures: string[] = [];
  const trigger = new RecordChangeTrigger(ql as unknown as RecordChangeDataEngine, { ...silent, error: (m: string) => { failures.push(m); } });
  // The flow's hook runs first (it was registered first), so the metadata
  // hook's refusal comes after the flow was dispatched.
  trigger.start({ flowName: 'f', object: 'task', event: opts.event ?? 'record-after-create' }, (ctx) => opts.flow(ctx, ql));
  bindHooksToEngine(ql, [{
    name: 'task_guard', object: 'task', events: ['afterInsert'], priority: 900,
    handler: () => { if (opts.veto) throw new Error('refused by the guard'); },
  } as unknown as Hook], { packageId: 'app:t' });
  return { ql, failures };
}

describe('#42804 — the flow runs after the write commits, and the write waits for it', () => {
  it('another read is answered while the flow is still running, and the write is not', async () => {
    let release!: () => void;
    const outsideCall = new Promise<void>((r) => { release = r; });
    let running!: () => void;
    const started = new Promise<void>((r) => { running = r; });
    const { ql } = await boot({ flow: async () => { running(); await outsideCall; } });

    let answered = false;
    const write = ql.insert('task', [{ title: 'a' }, { title: 'b' }], sys).then((rows) => { answered = true; return rows; });
    await started;
    // Inside the unit this read waited for the pool's one connection, and so for the flow.
    const seen = await ql.find('task', sys);
    expect(seen.map((r) => (r as { title: string }).title).sort()).toEqual(['a', 'b']);
    expect(answered).toBe(false);
    release();
    expect(await write).toHaveLength(2);
  });

  it('runs one flow per row, in row order, all before the write answers', async () => {
    const ran: unknown[] = [];
    const { ql } = await boot({
      flow: async (ctx) => { await new Promise((r) => setTimeout(r, 2)); ran.push((ctx.record as { title: string }).title); },
    });
    await ql.insert('task', [{ title: 'a' }, { title: 'b' }, { title: 'c' }], sys);
    expect(ran).toEqual(['a', 'b', 'c']);
  });

  it('a write refused after the dispatch rolls back, and its flow never runs', async () => {
    let ran = 0;
    const { ql } = await boot({ veto: true, flow: async () => { ran++; } });
    await expect(ql.insert('task', { title: 'a' }, sys)).rejects.toThrow('refused by the guard');
    expect(await ql.find('task', sys)).toHaveLength(0);
    expect(ran).toBe(0);
  });

  it('a flow whose own write is refused leaves the triggering write stored', async () => {
    const { ql, failures } = await boot({
      flow: async (_ctx, engine) => { await engine.insert('other', { title: 'again', code: 'DUP' }, sys); },
    });
    await ql.insert('other', { title: 'first', code: 'DUP' }, sys);
    await ql.insert('task', { title: 'a' }, sys);
    expect(await ql.find('task', sys)).toHaveLength(1);
    expect(failures).toHaveLength(1);
  });

  it('the run may still set the save notice: the write has not answered', async () => {
    const heard: unknown[] = [];
    const { ql } = await boot({ flow: async (ctx) => { ctx.saveNotice!.set('sent for approval'); } });
    await ql.insert('task', { title: 'a' }, { ...(sys as object), onNotice: (m: unknown) => heard.push(m) } as never);
    expect(heard).toEqual(['sent for approval']);
  });

  it('a before-event flow still runs before the row is stored', async () => {
    let storedAtRun = -1;
    const { ql } = await boot({ event: 'record-before-create', flow: async (_ctx, engine) => { storedAtRun = (await engine.find('task', sys)).length; } });
    await ql.insert('task', { title: 'a' }, sys);
    expect(storedAtRun).toBe(0);
  });
});

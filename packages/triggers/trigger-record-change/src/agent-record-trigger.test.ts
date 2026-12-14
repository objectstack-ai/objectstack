// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D1–D3] The agent record trigger, against the real ObjectQL engine
 * (its hook dispatch, its `previous` binding and its after-commit deferral)
 * and the real automation engine's condition evaluator. Only the driver is a
 * memory double, and only the dispatcher is the host's stand-in.
 *
 * What is pinned, one case each: a create hands over once; an update hands
 * over once; a condition that does not hold hands nothing over; an update
 * that touched only the write-back field hands nothing over; `skipTriggers`
 * and `skipAutomations` hand nothing over; a dispatcher that throws or
 * rejects leaves the save standing; a rolled-back unit hands nothing over,
 * and a committed one hands over only once it commits; a condition that
 * faults hands nothing over and is logged; a switched-off agent hands
 * nothing over; and the plugin binds nothing, saying so once, where no
 * dispatcher is registered.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { AutomationEngine } from '@objectstack/service-automation';
import { AGENT_RUN_DISPATCHER_SERVICE, type AgentRunDispatch, type IAgentRunDispatcher } from '@objectstack/spec/contracts';
import { AgentRecordTrigger, agentTriggerBindingOf, changedBeyondWriteBack, type AgentTriggerDataEngine } from './agent-record-trigger.js';
import { RecordChangeTrigger } from './record-change-trigger.js';
import { RecordChangeTriggerPlugin } from './plugin.js';

/** A few macrotask turns: the hand-over runs after the hook returns, off the save's path. */
const settle = () => new Promise((r) => setTimeout(r, 15));

/** Memory driver with transaction handles, so a unit opens, commits and rolls back. */
function makeDriver(): any {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  let n = 0;
  const matches = (row: any, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k.startsWith('$')) continue;
      const exp = v && typeof v === 'object' && '$eq' in (v as any) ? (v as any).$eq : v;
      if ((row[k] ?? null) !== (exp ?? null)) return false;
    }
    return true;
  };
  const sel = (o: string, ast: any) => [...storeFor(o).values()].filter((r) => matches(r, ast?.where));
  return {
    name: 'memory', version: '0', supports: { transactions: true },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; }, async syncSchema() {},
    async create(o: string, data: any) {
      n += 1; const id = data.id ?? `r_${n}`;
      const full = { ...data, id }; storeFor(o).set(id, full); return { ...full };
    },
    async update(o: string, id: string, data: any) {
      const cur = storeFor(o).get(id) ?? {}; const u = { ...cur, ...data, id };
      storeFor(o).set(id, u); return { ...u };
    },
    async find(o: string, ast: any) {
      const rows = sel(o, ast);
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      return page.map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any) { const [r] = sel(o, ast); return r ? { ...r } : null; },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return sel(o, ast).length; },
    async upsert(o: string, d: any) { return this.create(o, d); },
    async bulkCreate(o: string, rows: any[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async updateMany(o: string, ast: any, data: any) {
      const rows = sel(o, ast);
      for (const r of rows) storeFor(o).set(r.id as string, { ...r, ...data, id: r.id });
      return rows.length;
    },
    async deleteMany(o: string, ast: any) {
      const rows = sel(o, ast);
      for (const r of rows) storeFor(o).delete(r.id as string);
      return rows.length;
    },
    async beginTransaction() { return { tx: Symbol('tx') }; },
    async commit() {}, async rollback() {},
  };
}

const TICKET = {
  name: 'ticket',
  label: 'Ticket',
  fields: {
    title: { type: 'text', label: 'Title' },
    status: { type: 'text', label: 'Status' },
    summary: { type: 'textarea', label: 'Summary' },
    stamp: { type: 'text', label: 'Stamp', readonly: true, system: true },
  },
};

const ACTIVATION = {
  name: 'sys_metadata_activation',
  label: 'Activation',
  fields: {
    metadata_type: { type: 'text', label: 'Type' },
    name: { type: 'text', label: 'Name' },
    package_id: { type: 'text', label: 'Package' },
    active: { type: 'boolean', label: 'Active' },
  },
};

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeDispatcher(impl?: (m: AgentRunDispatch) => void | Promise<void>) {
  const sent: AgentRunDispatch[] = [];
  const dispatcher: IAgentRunDispatcher = {
    dispatch: vi.fn(async (m: AgentRunDispatch) => {
      sent.push(m);
      if (impl) await impl(m);
    }),
    refuse: vi.fn(),
  };
  return { dispatcher, sent };
}

async function rig(opts: { agent?: Record<string, unknown>; dispatch?: (m: AgentRunDispatch) => void | Promise<void>; activation?: boolean } = {}) {
  const engine = new ObjectQL();
  engine.registerDriver(makeDriver(), true);
  await engine.init();
  engine.registry.registerObject(TICKET as any, 'test');
  if (opts.activation) engine.registry.registerObject(ACTIVATION as any, 'test');
  const logger = makeLogger();
  const { dispatcher, sent } = makeDispatcher(opts.dispatch);
  const automation = new AutomationEngine(logger as any);
  const roots = new RecordChangeTrigger(engine as unknown as AgentTriggerDataEngine, logger);
  const trigger = new AgentRecordTrigger(engine as unknown as AgentTriggerDataEngine, dispatcher, logger, {
    evaluator: () => automation,
    conditionRoots: (o, c, s) => roots.conditionRoots(o, c, s),
  });
  trigger.sync([
    opts.agent ?? {
      name: 'ticket_summary',
      label: 'Summary',
      instructions: 'Summarise.',
      writeBack: { object: 'ticket', field: 'summary' },
      trigger: { on: 'write' },
    },
  ]);
  const ctx = { userId: 'u1', tenantId: 'org_1' };
  return { engine, logger, dispatcher, sent, trigger, ctx };
}

describe('[ADR-0165 D3] a save hands the dispatcher one message, after it commits', () => {
  it('a create hands over once, with the agent, object, record id, event and organization', async () => {
    const r = await rig();
    await r.engine.insert('ticket', { id: 't1', title: 'Printer on fire', status: 'open' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([{ agent: 'ticket_summary', object: 'ticket', recordId: 't1', event: 'create', organizationId: 'org_1' }]);
  });

  it('an update hands over once, as `update`', async () => {
    const r = await rig();
    await r.engine.insert('ticket', { id: 't1', title: 'A', status: 'open' }, { context: { ...r.ctx, skipTriggers: true } } as any);
    await r.engine.update('ticket', { status: 'closed' }, { where: { id: 't1' }, context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([{ agent: 'ticket_summary', object: 'ticket', recordId: 't1', event: 'update', organizationId: 'org_1' }]);
  });

  it("`on: 'create'` does not fire on an update, and `on: 'update'` does not fire on a create", async () => {
    const c = await rig({ agent: { name: 'a', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'create' } } });
    await c.engine.insert('ticket', { id: 't1', title: 'A' }, { context: c.ctx } as any);
    await c.engine.update('ticket', { title: 'B' }, { where: { id: 't1' }, context: c.ctx } as any);
    await settle();
    expect(c.sent.map((m) => m.event)).toEqual(['create']);
    const u = await rig({ agent: { name: 'a', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'update' } } });
    await u.engine.insert('ticket', { id: 't1', title: 'A' }, { context: u.ctx } as any);
    await u.engine.update('ticket', { title: 'B' }, { where: { id: 't1' }, context: u.ctx } as any);
    await settle();
    expect(u.sent.map((m) => m.event)).toEqual(['update']);
  });

  it('a rolled-back unit hands nothing over; a committed unit hands over only once it commits', async () => {
    const r = await rig();
    // The engine's ambient unit (ADR-0034): a write inside the callback joins it.
    await expect(r.engine.transaction(async () => {
      await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
      throw new Error('undo');
    })).rejects.toThrow('undo');
    await settle();
    expect(r.sent).toEqual([]);

    let seenInsideUnit = -1;
    await r.engine.transaction(async () => {
      await r.engine.insert('ticket', { id: 't2', title: 'B' }, { context: r.ctx } as any);
      await settle();
      seenInsideUnit = r.sent.length;
    });
    await settle();
    expect(seenInsideUnit).toBe(0);
    expect(r.sent.map((m) => m.recordId)).toEqual(['t2']);
  });
});

describe('[ADR-0165 D2] the per-save checks', () => {
  it('a condition that does not hold hands nothing over; one that holds hands over', async () => {
    const r = await rig({
      agent: {
        name: 'a',
        writeBack: { object: 'ticket', field: 'summary' },
        trigger: { on: 'write', condition: "record.status == 'open' && previous.status != 'open'" },
      },
    });
    await r.engine.insert('ticket', { id: 't1', title: 'A', status: 'new' }, { context: r.ctx } as any);
    await r.engine.update('ticket', { title: 'B' }, { where: { id: 't1' }, context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([]);
    await r.engine.update('ticket', { status: 'open' }, { where: { id: 't1' }, context: r.ctx } as any);
    await settle();
    expect(r.sent.map((m) => [m.recordId, m.event])).toEqual([['t1', 'update']]);
  });

  it('a condition that faults hands nothing over and is logged with its source', async () => {
    const r = await rig({
      agent: { name: 'a', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'create', condition: 'record.status ==' } },
    });
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([]);
    const logged = r.logger.error.mock.calls.map((c) => String(c[0]));
    expect(logged.some((l) => l.includes("agent 'a'") && l.includes('source: `record.status ==`'))).toBe(true);
  });

  it('an update that touched only the write-back field hands nothing over (the agent\'s own answer, or a person correcting it)', async () => {
    const r = await rig();
    await r.engine.insert('ticket', { id: 't1', title: 'A', status: 'open' }, { context: { ...r.ctx, skipTriggers: true } } as any);
    await r.engine.update('ticket', { summary: 'The printer is on fire.' }, { where: { id: 't1' }, context: r.ctx } as any);
    // A platform-stamped field (readonly + system) changing beside it is not counted either.
    await r.engine.update('ticket', { summary: 'Fixed.', stamp: 'x' }, { where: { id: 't1' }, context: { ...r.ctx, isSystem: true } } as any);
    // Writing a field to the value it already holds is no change.
    await r.engine.update('ticket', { summary: 'Again.', title: 'A' }, { where: { id: 't1' }, context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([]);
    await r.engine.update('ticket', { summary: 'Both.', title: 'B' }, { where: { id: 't1' }, context: r.ctx } as any);
    await settle();
    expect(r.sent.map((m) => m.event)).toEqual(['update']);
  });

  it('`skipTriggers` and `skipAutomations` hand nothing over', async () => {
    const r = await rig();
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: { ...r.ctx, skipTriggers: true } } as any);
    await r.engine.insert('ticket', { id: 't2', title: 'B' }, { context: { ...r.ctx, isSystem: true, skipAutomations: true } } as any);
    await settle();
    expect(r.sent).toEqual([]);
  });

  it('a switched-off agent hands nothing over; switched back on, it does', async () => {
    const r = await rig({ activation: true });
    await r.engine.insert('sys_metadata_activation', { id: 'act1', metadata_type: 'agent', name: 'ticket_summary', active: false }, { context: { isSystem: true } } as any);
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([]);
    await r.engine.update('sys_metadata_activation', { active: true }, { where: { id: 'act1' }, context: { isSystem: true } } as any);
    await r.engine.insert('ticket', { id: 't2', title: 'B' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent.map((m) => m.recordId)).toEqual(['t2']);
  });
});

describe('[ADR-0165 D3] a dispatch that fails never fails the save', () => {
  it('a dispatcher that throws: the save succeeds, the row is stored, and the failure is logged', async () => {
    const r = await rig({ dispatch: () => { throw new Error('queue down'); } });
    const saved = await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(saved).toMatchObject({ id: 't1' });
    expect(await r.engine.findOne('ticket', { where: { id: 't1' }, context: { isSystem: true } } as any)).toMatchObject({ title: 'A' });
    expect(r.dispatcher.dispatch).toHaveBeenCalledTimes(1);
    expect(r.logger.error.mock.calls.some((c) => String(c[0]).includes('queue down'))).toBe(true);
  });

  it('a dispatcher that rejects: the save succeeds and the failure is logged', async () => {
    const r = await rig({ dispatch: async () => { throw new Error('quota'); } });
    await expect(r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any)).resolves.toMatchObject({ id: 't1' });
    await settle();
    expect(r.logger.error.mock.calls.some((c) => String(c[0]).includes('quota'))).toBe(true);
  });
});

describe('[ADR-0165 D2 line 2] what is bound', () => {
  it('binds a published trigger with a writeBack; skips an inactive agent, one with no trigger, and residue with no writeBack', () => {
    expect(agentTriggerBindingOf({ name: 'a', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'update' } }).binding)
      .toEqual({ agent: 'a', on: 'update', object: 'ticket', field: 'summary' });
    expect(agentTriggerBindingOf({ name: 'a', active: false, writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'update' } })).toEqual({});
    expect(agentTriggerBindingOf({ name: 'a', writeBack: { object: 'ticket', field: 'summary' } })).toEqual({});
    expect(agentTriggerBindingOf({ name: 'a', trigger: { on: 'create' } }).skip).toContain('no writeBack');
    expect(agentTriggerBindingOf({ name: 'a', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'delete' } }).skip).toContain('`on`');
  });

  it('sync unbinds an agent that left the published set, and an inactive one', async () => {
    const r = await rig();
    expect(r.trigger.boundAgents()).toEqual(['ticket_summary']);
    r.trigger.sync([{ name: 'ticket_summary', active: false, writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'write' } }]);
    expect(r.trigger.boundAgents()).toEqual([]);
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([]);
  });

  it('changedBeyondWriteBack: no pre-image means a payload naming a counted field is a change', () => {
    expect(changedBeyondWriteBack({ input: { data: { summary: 'x' } } } as any, 'summary')).toBe(false);
    expect(changedBeyondWriteBack({ input: { data: { summary: 'x', title: 'y' } } } as any, 'summary')).toBe(true);
    expect(changedBeyondWriteBack({ input: { data: { updated_at: new Date() } }, previous: { updated_at: null } } as any, 'summary')).toBe(false);
    expect(changedBeyondWriteBack({ input: { data: { due: new Date('2026-01-01T00:00:00.000Z') } }, previous: { due: '2026-01-01T00:00:00.000Z' } } as any, 'summary')).toBe(false);
  });
});

describe('[ADR-0165 D3] the plugin binds only where a dispatcher is registered', () => {
  const AGENTS = [{ name: 'ticket_summary', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'create' } }];

  /** The plugin started on a hand-built context: its services, its hooks, its logger. */
  async function start(services: Record<string, unknown>) {
    const engine = new ObjectQL();
    engine.registerDriver(makeDriver(), true);
    await engine.init();
    engine.registry.registerObject(TICKET as any, 'test');
    const hooks = new Map<string, Array<() => Promise<void>>>();
    const logger = makeLogger();
    const all: Record<string, unknown> = { objectql: engine, ...services };
    const ctx = {
      hook: (name: string, fn: () => Promise<void>) => { hooks.set(name, [...(hooks.get(name) ?? []), fn]); },
      getService: (name: string) => {
        if (!(name in all)) throw new Error(`no ${name}`);
        return all[name];
      },
      logger,
    };
    const plugin = new RecordChangeTriggerPlugin();
    await plugin.start(ctx as any);
    for (const fn of hooks.get('kernel:ready') ?? []) await fn();
    return { engine, plugin, logger, hooks };
  }

  const agentHooks = (engine: ObjectQL) =>
    ['afterInsert', 'afterUpdate'].flatMap((e) => ((engine as any).hooks.get(e) ?? []) as Array<{ packageId?: string }>)
      .filter((h) => String(h.packageId ?? '').startsWith('com.objectstack.trigger.agent-record'));

  it('no dispatcher: no hook bound for any agent, the agents are not even read, and one log line says so', async () => {
    const protocol = { getMetaItemsForExecution: vi.fn(async () => ({ items: AGENTS })) };
    const { engine, plugin, logger } = await start({ protocol });
    expect((plugin as any).agentTrigger).toBeUndefined();
    expect(protocol.getMetaItemsForExecution).not.toHaveBeenCalled();
    expect(agentHooks(engine)).toEqual([]);
    const lines = [...logger.info.mock.calls, ...logger.warn.mock.calls].map((c) => String(c[0]))
      .filter((l) => l.includes('agent-run dispatcher'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('no agent runs in the background');
  });

  it('a dispatcher: the published agent with a trigger is bound, a draft changes nothing, a delete re-syncs it away', async () => {
    let listener: ((evt: unknown) => void) | undefined;
    let agents: unknown[] = AGENTS;
    const protocol = {
      getMetaItemsForExecution: vi.fn(async () => ({ items: agents })),
      onMetadataMutation: (l: (evt: unknown) => void) => { listener = l; return () => { listener = undefined; }; },
    };
    const { dispatcher, sent } = makeDispatcher();
    const { engine, plugin } = await start({ protocol, [AGENT_RUN_DISPATCHER_SERVICE]: dispatcher });
    expect(protocol.getMetaItemsForExecution).toHaveBeenCalledWith({ type: 'agent' });
    expect(agentHooks(engine)).toHaveLength(1);
    await engine.insert('ticket', { id: 't1', title: 'A' }, { context: { userId: 'u1' } } as any);
    await settle();
    expect(sent.map((m) => m.recordId)).toEqual(['t1']);

    agents = [];
    listener!({ type: 'agent', name: 'ticket_summary', state: 'draft' });
    await settle();
    expect(agentHooks(engine)).toHaveLength(1);
    listener!({ type: 'agent', name: 'ticket_summary', state: 'deleted' });
    await settle();
    expect(agentHooks(engine)).toEqual([]);

    await plugin.destroy();
    expect(listener).toBeUndefined();
  });
});

beforeEach(() => {
  vi.restoreAllMocks();
});

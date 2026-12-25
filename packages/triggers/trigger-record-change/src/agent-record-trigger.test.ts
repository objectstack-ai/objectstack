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
 * nothing over, and a disable switch that cannot be read hands nothing over
 * and is logged; a save of an object whose package is disabled hands nothing
 * over; an update of the write-back field alone on an object with a non-null
 * formula hands nothing over; a condition written as a `{ dialect: 'cel',
 * source }` envelope binds and fires; and the plugin binds nothing, saying so
 * once, where no dispatcher is registered, re-reads the agents on
 * `metadata:reloaded`, and binds nothing from a re-read that lands after it
 * was destroyed. Two packages' agents of one name are bound side by side and
 * each asks its own package's switch (ADR-0150 D4): one package's switched
 * off never stops the other's. `today()` in a condition is the day in the
 * save's organization (ADR-0053 D-D1 item 16).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { AutomationEngine } from '@objectstack/service-automation';
import {
  AGENT_CHAIN_MAX_RUNS,
  AGENT_RUN_DISPATCHER_SERVICE,
  type AgentRunDispatch,
  type AgentRunRefusal,
  type IAgentRunDispatcher,
} from '@objectstack/spec/contracts';
import { agentSwitchedOff, continueAgentChain } from '@objectstack/core';
import { AgentRecordTrigger, agentChainBoundOf, agentTriggerBindingOf, changedBeyondWriteBack, type AgentTriggerDataEngine } from './agent-record-trigger.js';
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

/**
 * The ticket with a read-time `formula`: the engine hydrates it onto the
 * after-row of every write (`hydrateWriteFormulas`) and never onto the
 * pre-image it binds as `previous` (a raw read). Non-null on every row.
 */
const TICKET_WITH_FORMULA = {
  ...TICKET,
  fields: {
    ...TICKET.fields,
    is_open: { type: 'formula', label: 'Open', expression: { dialect: 'cel', source: "record.status == 'open'" } },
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

/** The registry's package-lifecycle members the disabled-package pin drives — public on the concrete registry. */
type PackageLifecycleRegistry = {
  installPackage(manifest: Record<string, unknown>, source: 'code'): unknown;
  disablePackage(id: string): unknown;
  enablePackage(id: string): unknown;
};

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeDispatcher(impl?: (m: AgentRunDispatch) => void | Promise<void>, refuseImpl?: (r: AgentRunRefusal) => void | Promise<void>) {
  const sent: AgentRunDispatch[] = [];
  const refused: AgentRunRefusal[] = [];
  const dispatcher: IAgentRunDispatcher = {
    dispatch: vi.fn(async (m: AgentRunDispatch) => {
      sent.push(m);
      if (impl) await impl(m);
    }),
    refuse: vi.fn(async (r: AgentRunRefusal) => {
      refused.push(r);
      if (refuseImpl) await refuseImpl(r);
    }),
  };
  return { dispatcher, sent, refused };
}

async function rig(opts: {
  agent?: Record<string, unknown>;
  dispatch?: (m: AgentRunDispatch) => void | Promise<void>;
  refuse?: (r: AgentRunRefusal) => void | Promise<void>;
  /** Several agents to bind, in place of the one `agent`. */
  agents?: Array<Record<string, unknown>>;
  activation?: boolean;
  /** The ticket's definition; `TICKET` by default. */
  object?: Record<string, unknown>;
  /** Register the ticket under this installed package instead of the bare `test` owner. */
  pkg?: string;
} = {}) {
  const engine = new ObjectQL();
  engine.registerDriver(makeDriver(), true);
  await engine.init();
  if (opts.pkg) {
    (engine.registry as unknown as PackageLifecycleRegistry).installPackage(
      { id: opts.pkg, name: opts.pkg, version: '1.0.0', type: 'module' },
      'code',
    );
  }
  engine.registry.registerObject((opts.object ?? TICKET) as any, opts.pkg ?? 'test');
  if (opts.activation) engine.registry.registerObject(ACTIVATION as any, 'test');
  const logger = makeLogger();
  const { dispatcher, sent, refused } = makeDispatcher(opts.dispatch, opts.refuse);
  const automation = new AutomationEngine(logger as any);
  const roots = new RecordChangeTrigger(engine as unknown as AgentTriggerDataEngine, logger);
  const trigger = new AgentRecordTrigger(engine as unknown as AgentTriggerDataEngine, dispatcher, logger, {
    evaluator: () => automation,
    conditionRoots: (o, c, s) => roots.conditionRoots(o, c, s),
  });
  trigger.sync(opts.agents ?? [
    opts.agent ?? {
      name: 'ticket_summary',
      label: 'Summary',
      instructions: 'Summarise.',
      writeBack: { object: 'ticket', field: 'summary' },
      trigger: { on: 'write' },
    },
  ]);
  const ctx = { userId: 'u1', tenantId: 'org_1' };
  return { engine, logger, dispatcher, sent, refused, trigger, ctx };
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

  it('several write-back fields (#41535): the binding carries the set; an update within it hands nothing over, one outside it hands over', async () => {
    const agent = {
      name: 'ticket_triage',
      writeBack: { object: 'ticket', fields: [{ field: 'summary' }, { field: 'status', allowedValues: ['open'] }] },
      trigger: { on: 'update' },
    };
    expect(agentTriggerBindingOf(agent).binding).toEqual({ agent: 'ticket_triage', on: 'update', object: 'ticket', field: 'summary', fields: ['summary', 'status'] });
    const r = await rig({ agent });
    expect(r.trigger.boundAgents()).toEqual(['ticket_triage']);
    await r.engine.insert('ticket', { id: 't1', title: 'A', status: 'new' }, { context: { ...r.ctx, skipTriggers: true } } as any);
    // The agent's own answer: both write-back fields, nothing else.
    await r.engine.update('ticket', { summary: 'On fire.', status: 'open' }, { where: { id: 't1' }, context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([]);
    // A field outside the set changed beside them.
    await r.engine.update('ticket', { status: 'closed', title: 'B' }, { where: { id: 't1' }, context: r.ctx } as any);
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

  it('a disable switch that cannot be read hands nothing over (fails closed), and the error is logged', async () => {
    const r = await rig({ activation: true });
    const find = r.engine.find.bind(r.engine);
    vi.spyOn(r.engine, 'find').mockImplementation(async (object: string, ...rest: any[]) => {
      if (object === 'sys_metadata_activation') throw new Error('ledger unreachable');
      return (find as any)(object, ...rest);
    });
    const saved = await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(saved).toMatchObject({ id: 't1' });
    expect(r.dispatcher.dispatch).not.toHaveBeenCalled();
    const logged = r.logger.error.mock.calls.map((c) => String(c[0]));
    expect(logged.some((l) => l.includes("agent 'ticket_summary'") && l.includes('disable switch could not be read') && l.includes('ledger unreachable')))
      .toBe(true);
  });

  it("a save of an object whose package is disabled hands nothing over; re-enabled, it does (D2 line 4)", async () => {
    const PKG = 'com.qa.agent_trigger';
    const r = await rig({ pkg: PKG });
    const lifecycle = r.engine.registry as unknown as PackageLifecycleRegistry;
    expect(lifecycle.disablePackage(PKG), 'precondition: disabled').toBeTruthy();
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([]);
    expect(await r.engine.findOne('ticket', { where: { id: 't1' }, context: { isSystem: true } }), 'the save itself stands').toMatchObject({ title: 'A' });
    expect(lifecycle.enablePackage(PKG), 'precondition: enabled').toBeTruthy();
    await r.engine.insert('ticket', { id: 't2', title: 'B' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent.map((m) => m.recordId)).toEqual(['t2']);
  });

  it('an update of the write-back field alone hands nothing over on an object with a non-null formula; a real change hands over one', async () => {
    const r = await rig({ object: TICKET_WITH_FORMULA });
    await r.engine.insert('ticket', { id: 't1', title: 'A', status: 'open' }, { context: { ...r.ctx, skipTriggers: true } } as any);
    // The precondition the pin stands on: the engine serves the formula, non-null.
    expect(await r.engine.findOne('ticket', { where: { id: 't1' }, context: { isSystem: true } })).toMatchObject({ is_open: true });
    // The agent's own answer landing: the write-back field alone.
    await r.engine.update('ticket', { summary: 'The printer is on fire.' }, { where: { id: 't1' }, context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([]);
    await r.engine.update('ticket', { title: 'B' }, { where: { id: 't1' }, context: r.ctx } as any);
    await settle();
    expect(r.sent.map((m) => [m.recordId, m.event])).toEqual([['t1', 'update']]);
  });

  it("a condition written as a `{ dialect: 'cel', source }` envelope binds and is evaluated like the bare string", async () => {
    const r = await rig({
      agent: {
        name: 'a',
        writeBack: { object: 'ticket', field: 'summary' },
        trigger: { on: 'create', condition: { dialect: 'cel', source: "record.status == 'open'" } },
      },
    });
    expect(r.trigger.boundAgents()).toEqual(['a']);
    await r.engine.insert('ticket', { id: 't1', title: 'A', status: 'new' }, { context: r.ctx } as any);
    await r.engine.insert('ticket', { id: 't2', title: 'B', status: 'open' }, { context: r.ctx } as any);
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
    expect(await r.engine.findOne('ticket', { where: { id: 't1' }, context: { isSystem: true } })).toMatchObject({ title: 'A' });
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

  it('reads the condition in both evaluated-slot shapes, and skips a blank or non-CEL residue rather than binding a trigger that never fires', () => {
    const wb = { object: 'ticket', field: 'summary' };
    expect(agentTriggerBindingOf({ name: 'a', writeBack: wb, trigger: { on: 'update', condition: "record.x == 1" } }).binding?.condition)
      .toBe('record.x == 1');
    expect(agentTriggerBindingOf({ name: 'a', writeBack: wb, trigger: { on: 'update', condition: { dialect: 'cel', source: 'record.x == 1' } } }).binding?.condition)
      .toBe('record.x == 1');
    for (const condition of ['   ', '', { dialect: 'cel', source: ' \t ' }, { dialect: 'template', source: 'x' }, { dialect: 'cel', ast: {} }]) {
      const read = agentTriggerBindingOf({ name: 'a', writeBack: wb, trigger: { on: 'update', condition } });
      expect(read.binding, JSON.stringify(condition)).toBeUndefined();
      expect(read.skip, JSON.stringify(condition)).toContain('`condition`');
    }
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

  it('changedBeyondWriteBack: several write-back fields are none of them counted (#41535)', () => {
    expect(changedBeyondWriteBack({ input: { data: { summary: 'x', status: 'open' } }, previous: {} } as any, ['summary', 'status'])).toBe(false);
    expect(changedBeyondWriteBack({ input: { data: { summary: 'x', title: 'y' } }, previous: {} } as any, ['summary', 'status'])).toBe(true);
  });

  it('changedBeyondWriteBack: no pre-image means a payload naming a counted field is a change', () => {
    expect(changedBeyondWriteBack({ input: { data: { summary: 'x' } } } as any, 'summary')).toBe(false);
    expect(changedBeyondWriteBack({ input: { data: { summary: 'x', title: 'y' } } } as any, 'summary')).toBe(true);
    expect(changedBeyondWriteBack({ input: { data: { updated_at: new Date() } }, previous: { updated_at: null } } as any, 'summary')).toBe(false);
    expect(changedBeyondWriteBack({ input: { data: { due: new Date('2026-01-01T00:00:00.000Z') } }, previous: { due: '2026-01-01T00:00:00.000Z' } } as any, 'summary')).toBe(false);
  });

  it('changedBeyondWriteBack: compares only the fields the write named; a value hydrated onto the after-row alone, and a computed field, are not changes', () => {
    const declared = { is_open: { type: 'formula' }, total: { type: 'summary' }, title: { type: 'text' } };
    // The after-row carries a formula the pre-image does not: the write named only the write-back field.
    // Judged with no declared fields, so the payload-keys rule alone answers it.
    expect(changedBeyondWriteBack({
      input: { data: { summary: 'x' } }, result: { id: 't1', summary: 'x', is_open: true, title: 'A' }, previous: { id: 't1', summary: null, title: 'A' },
    } as any, 'summary')).toBe(false);
    // A computed field named in the payload is not counted either.
    expect(changedBeyondWriteBack({ input: { data: { summary: 'x', total: 3 } }, previous: { total: 1 } } as any, 'summary', declared)).toBe(false);
    // A named field whose stored value moved is a change, judged by the after-row's value.
    expect(changedBeyondWriteBack({
      input: { data: { summary: 'x', title: 'b' } }, result: { title: 'B' }, previous: { title: 'A' },
    } as any, 'summary', declared)).toBe(true);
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

  it('`metadata:reloaded` re-reads the published agents and re-binds: a trigger published by a reload is bound, one removed is unbound', async () => {
    let agents: unknown[] = [];
    // No mutation signal: the reload is the only way this protocol's change is seen.
    const protocol = { getMetaItemsForExecution: vi.fn(async () => ({ items: agents })) };
    const { dispatcher, sent } = makeDispatcher();
    const { engine, plugin, hooks } = await start({ protocol, [AGENT_RUN_DISPATCHER_SERVICE]: dispatcher });
    expect(agentHooks(engine)).toEqual([]);

    const reload = async () => { for (const fn of hooks.get('metadata:reloaded') ?? []) await fn(); };
    agents = AGENTS;
    await reload();
    expect(protocol.getMetaItemsForExecution).toHaveBeenCalledTimes(2);
    expect(agentHooks(engine)).toHaveLength(1);
    await engine.insert('ticket', { id: 't1', title: 'A' }, { context: { userId: 'u1' } } as any);
    await settle();
    expect(sent.map((m) => m.recordId)).toEqual(['t1']);

    agents = [];
    await reload();
    expect(agentHooks(engine)).toEqual([]);

    // After destroy a reload binds nothing.
    await plugin.destroy();
    agents = AGENTS;
    await reload();
    expect(agentHooks(engine)).toEqual([]);
  });

  it('a re-read still in flight when the plugin is destroyed binds nothing once it lands', async () => {
    let release: (() => void) | undefined;
    const protocol = {
      getMetaItemsForExecution: vi.fn(async () => ({ items: [] as unknown[] })),
    };
    const { dispatcher } = makeDispatcher();
    const { engine, plugin, hooks } = await start({ protocol, [AGENT_RUN_DISPATCHER_SERVICE]: dispatcher });
    protocol.getMetaItemsForExecution.mockImplementationOnce(
      () => new Promise((resolve) => { release = () => resolve({ items: AGENTS }); }),
    );
    const reloading = Promise.all((hooks.get('metadata:reloaded') ?? []).map((fn) => fn()));
    await settle();
    expect(release, 'precondition: the re-read is in flight').toBeTypeOf('function');
    await plugin.destroy();
    release!();
    await reloading;
    expect(agentHooks(engine)).toEqual([]);
  });
});

beforeEach(() => {
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────
// [ADR-0165 D6] The agent chain's bounds 1 and 2, asked last, in the hook
// ─────────────────────────────────────────────────────────────────────────────

/** A write an agent run makes, as its host's envelope stamps it: `performedBy` and the chain, equal in run and agent. */
function agentWrite(base: Record<string, unknown>, agentChain: Record<string, unknown>) {
  return { ...base, performedBy: { agentId: agentChain.agentId, runId: agentChain.runId }, agentChain };
}

/** Settle until the hand-overs stop arriving: a host below writes again from inside a dispatch. */
async function settleAll(r: { sent: unknown[]; refused: unknown[] }) {
  let last = -1;
  for (let i = 0; i < 40 && last !== r.sent.length + r.refused.length; i += 1) {
    last = r.sent.length + r.refused.length;
    await settle();
  }
}

describe('[ADR-0165 D6] the agent chain: what a chained write hands over', () => {
  it('a write another agent\'s run made hands over a message carrying its chain', async () => {
    const r = await rig();
    const chain = { rootRunId: 'run_0', runId: 'run_1', agentId: 'ticket_triage', length: 2 };
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: agentWrite(r.ctx, chain) } as any);
    await settle();
    expect(r.sent).toEqual([{ agent: 'ticket_summary', object: 'ticket', recordId: 't1', event: 'create', organizationId: 'org_1', chain }]);
    expect(r.refused).toEqual([]);
  });

  it('a write no agent run led to hands over a message with no chain (CONTROL)', async () => {
    const r = await rig();
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent).toHaveLength(1);
    expect('chain' in r.sent[0]).toBe(false);
    expect(r.refused).toEqual([]);
  });

  it('bound 1: a write whose nearest run ran this agent hands over a refusal by the same agent, in place of the message', async () => {
    const r = await rig();
    const chain = { rootRunId: 'run_0', runId: 'run_1', agentId: 'ticket_summary', length: 1 };
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: agentWrite(r.ctx, chain) } as any);
    await settle();
    expect(r.sent).toEqual([]);
    expect(r.refused).toEqual([{
      agent: 'ticket_summary', object: 'ticket', recordId: 't1', event: 'create', organizationId: 'org_1', chain, bound: 'same_agent',
    }]);
  });

  it('bound 1 reads the nearest run only: A, then B, then A again is a hand-over back, and is handed over', async () => {
    const r = await rig();
    const chain = { rootRunId: 'run_a', runId: 'run_b', agentId: 'ticket_triage', length: 2 };
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: agentWrite(r.ctx, chain) } as any);
    await settle();
    expect(r.sent.map((m) => m.chain)).toEqual([chain]);
    expect(r.refused).toEqual([]);
  });

  it(`bound 2: a chain that already holds ${AGENT_CHAIN_MAX_RUNS} runs hands over a refusal by the cap; one run short is handed over`, async () => {
    const r = await rig();
    const full = { rootRunId: 'run_0', runId: 'run_5', agentId: 'ticket_triage', length: AGENT_CHAIN_MAX_RUNS };
    const short = { ...full, runId: 'run_4', length: AGENT_CHAIN_MAX_RUNS - 1 };
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: agentWrite(r.ctx, full) } as any);
    await r.engine.insert('ticket', { id: 't2', title: 'B' }, { context: agentWrite(r.ctx, short) } as any);
    await settle();
    expect(r.refused.map((x) => [x.recordId, x.bound, x.chain.length])).toEqual([['t1', 'chain_cap', AGENT_CHAIN_MAX_RUNS]]);
    expect(r.sent.map((m) => [m.recordId, m.chain?.length])).toEqual([['t2', AGENT_CHAIN_MAX_RUNS - 1]]);
  });

  it('a write that meets both bounds is refused by bound 1, asked first', () => {
    const chain = { rootRunId: 'r0', runId: 'r5', agentId: 'a', length: AGENT_CHAIN_MAX_RUNS };
    expect(agentChainBoundOf(chain, 'a')).toBe('same_agent');
    expect(agentChainBoundOf(chain, 'b')).toBe('chain_cap');
    expect(agentChainBoundOf({ ...chain, length: 1 }, 'b')).toBeUndefined();
  });
});

describe('[ADR-0165 D2 line 7] a refusal is handed over only for a save that passed every other line, after the commit', () => {
  const MINE = { rootRunId: 'run_0', runId: 'run_1', agentId: 'ticket_summary', length: 1 };

  it('a condition that does not hold, an edit of the write-back field alone, and skipTriggers hand over no refusal', async () => {
    const r = await rig({
      agent: { name: 'ticket_summary', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'write', condition: "record.status == 'open'" } },
    });
    await r.engine.insert('ticket', { id: 't1', title: 'A', status: 'new' }, { context: agentWrite(r.ctx, MINE) } as any);
    await r.engine.update('ticket', { status: 'open' }, { where: { id: 't1' }, context: { ...r.ctx, skipTriggers: true } } as any);
    await r.engine.update('ticket', { summary: 'my answer' }, { where: { id: 't1' }, context: agentWrite(r.ctx, MINE) } as any);
    await r.engine.update('ticket', { title: 'B' }, { where: { id: 't1' }, context: { ...agentWrite(r.ctx, MINE), skipTriggers: true } } as any);
    await settle();
    expect(r.refused).toEqual([]);
    expect(r.sent).toEqual([]);
    // CONTROL: the same agent's write that passes every other line is refused.
    await r.engine.update('ticket', { title: 'C' }, { where: { id: 't1' }, context: agentWrite(r.ctx, MINE) } as any);
    await settle();
    expect(r.refused.map((x) => x.bound)).toEqual(['same_agent']);
  });

  it('a switched-off agent hands over no refusal either', async () => {
    const r = await rig({ activation: true });
    await r.engine.insert('sys_metadata_activation', { id: 'act1', metadata_type: 'agent', name: 'ticket_summary', active: false }, { context: { isSystem: true } } as any);
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: agentWrite(r.ctx, MINE) } as any);
    await settle();
    expect(r.refused).toEqual([]);
    expect(r.sent).toEqual([]);
  });

  it('a rolled-back unit hands over no refusal; a committed one hands it over only once it commits', async () => {
    const r = await rig();
    await expect(r.engine.transaction(async () => {
      await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: agentWrite(r.ctx, MINE) } as any);
      throw new Error('undo');
    })).rejects.toThrow('undo');
    await settle();
    expect(r.refused).toEqual([]);
    let seenInsideUnit = -1;
    await r.engine.transaction(async () => {
      await r.engine.insert('ticket', { id: 't2', title: 'B' }, { context: agentWrite(r.ctx, MINE) } as any);
      await settle();
      seenInsideUnit = r.refused.length;
    });
    await settle();
    expect(seenInsideUnit).toBe(0);
    expect(r.refused.map((x) => x.recordId)).toEqual(['t2']);
  });

  it('a chain that is there and malformed hands nothing over, and is logged: it is never read as no chain', async () => {
    const r = await rig();
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: { ...r.ctx, agentChain: { rootRunId: 'run_0', runId: 'run_1', agentId: 'x', length: 0 } } } as any);
    await settle();
    expect(r.sent).toEqual([]);
    expect(r.refused).toEqual([]);
    expect(r.logger.error).toHaveBeenCalledWith(expect.stringContaining('carried an agent chain that is not one'));
  });

  it('a dispatcher whose refuse throws: the save stands, and the unrecorded refusal is logged', async () => {
    const r = await rig({ refuse: () => { throw new Error('run store down'); } });
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: agentWrite(r.ctx, MINE) } as any);
    await settle();
    expect(await r.engine.findOne('ticket', { where: { id: 't1' }, context: { isSystem: true } })).toMatchObject({ id: 't1' });
    expect(r.logger.error).toHaveBeenCalledWith(expect.stringContaining('refusal (same_agent) was not recorded'));
  });
});

describe('[ADR-0165 D6, "What follows"] two agents that watch each other stop at the cap', () => {
  /**
   * The host, as far as the chain goes: a dispatched run of `agent` writes its
   * answer into its write-back field, on an envelope stamped as an agent run's
   * — `performedBy` and the chain it continues (`continueAgentChain`, the rule
   * the background entrance stamps by).
   */
  function host(r: () => { engine: ObjectQL; ctx: Record<string, unknown> }, fields: Record<string, string>) {
    let n = 0;
    return async (m: AgentRunDispatch) => {
      n += 1;
      const runId = `run_${n}`;
      const agentChain = continueAgentChain(m.chain, { runId, agentId: m.agent });
      await r().engine.update('ticket', { [fields[m.agent]]: `${m.agent} answer ${n}` }, {
        where: { id: m.recordId },
        context: { userId: 'u_bot', tenantId: 'org_1', performedBy: { agentId: m.agent, runId }, agentChain },
      } as any);
    };
  }
  const AGENT_A = { name: 'agent_a', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'write' } };
  const AGENT_B = { name: 'agent_b', writeBack: { object: 'ticket', field: 'status' }, trigger: { on: 'update' } };
  const FIELDS = { agent_a: 'summary', agent_b: 'status' };

  it(`A ↔ B: ${AGENT_CHAIN_MAX_RUNS} runs, then one refusal by the cap, and nothing more`, async () => {
    let rr!: Awaited<ReturnType<typeof rig>>;
    // One host for every dispatch, so its run ids are unique.
    const run = host(() => rr, FIELDS);
    rr = await rig({ agents: [AGENT_A, AGENT_B], dispatch: run });
    await rr.engine.insert('ticket', { id: 't1', title: 'A person\'s ticket' }, { context: rr.ctx } as any);
    await settleAll(rr);
    expect(rr.sent.map((m) => [m.agent, m.chain?.length ?? 0])).toEqual([
      ['agent_a', 0], ['agent_b', 1], ['agent_a', 2], ['agent_b', 3], ['agent_a', 4],
    ]);
    expect(rr.refused.map((x) => [x.agent, x.bound, x.chain.length, x.chain.rootRunId])).toEqual([
      ['agent_b', 'chain_cap', AGENT_CHAIN_MAX_RUNS, 'run_1'],
    ]);
  });

  it('two agents with no condition on one object: one edit is ten runs and two refusals by the cap', async () => {
    let rr!: Awaited<ReturnType<typeof rig>>;
    const both = [AGENT_A, { ...AGENT_B, trigger: { on: 'write' } }];
    const run = host(() => rr, FIELDS);
    rr = await rig({ agents: both, dispatch: run });
    await rr.engine.insert('ticket', { id: 't1', title: 'A' }, { context: { ...rr.ctx, skipTriggers: true } } as any);
    await rr.engine.update('ticket', { title: 'edited by a person' }, { where: { id: 't1' }, context: rr.ctx } as any);
    await settleAll(rr);
    expect(rr.sent).toHaveLength(2 * AGENT_CHAIN_MAX_RUNS);
    expect(rr.refused.map((x) => x.bound)).toEqual(['chain_cap', 'chain_cap']);
  });
});

describe('[ADR-0150 D4] a name two packages hold: each holder asks its own switch', () => {
  const PKG_A = 'com.acme.alpha';
  const PKG_B = 'com.acme.beta';
  /** One agent name, shipped by two packages: the published bodies carry the registry's holder tag. */
  const holderOf = (packageId: string) => ({
    name: 'ticket_summary',
    writeBack: { object: 'ticket', field: 'summary' },
    trigger: { on: 'create' },
    _packageId: packageId,
  });
  const offLog = (r: Awaited<ReturnType<typeof rig>>, packageId: string) =>
    r.logger.debug.mock.calls.some((c) => String(c[0]).includes(`of package '${packageId}' is switched off`));

  it("package A's agent switched off, package B's of the same name on: B's trigger hands over, A's does not", async () => {
    const r = await rig({ activation: true, agents: [holderOf(PKG_A), holderOf(PKG_B)] });
    expect(r.trigger.boundAgents(), 'both holders are bound').toEqual(['ticket_summary', 'ticket_summary']);
    await r.engine.insert(
      'sys_metadata_activation',
      { id: 'act_a', metadata_type: 'agent', name: 'ticket_summary', package_id: PKG_A, active: false },
      { context: { isSystem: true } } as any,
    );
    // The state the pin stands on: asked by the name alone, the switch reads off.
    expect(await agentSwitchedOff(r.engine, 'ticket_summary')).toBe(true);
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent).toEqual([{ agent: 'ticket_summary', packageId: PKG_B, object: 'ticket', recordId: 't1', event: 'create', organizationId: 'org_1' }]);
    expect(offLog(r, PKG_A), "A's trigger read A's switch off").toBe(true);
    expect(offLog(r, PKG_B), "B's trigger never read A's switch as its own").toBe(false);
  });

  it("the other way round: B's switched off, A's on, and A's trigger is the one that hands over", async () => {
    const r = await rig({ activation: true, agents: [holderOf(PKG_A), holderOf(PKG_B)] });
    await r.engine.insert(
      'sys_metadata_activation',
      { id: 'act_b', metadata_type: 'agent', name: 'ticket_summary', package_id: PKG_B, active: false },
      { context: { isSystem: true } } as any,
    );
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent.map((m) => m.recordId)).toEqual(['t1']);
    expect(offLog(r, PKG_B)).toBe(true);
    expect(offLog(r, PKG_A)).toBe(false);
  });

  it('the binding carries the holder; sync binds the two side by side and unbinds one without touching the other', async () => {
    expect(agentTriggerBindingOf(holderOf(PKG_A)).binding).toEqual({
      agent: 'ticket_summary', packageId: PKG_A, on: 'create', object: 'ticket', field: 'summary',
    });
    const r = await rig({ agents: [holderOf(PKG_A), holderOf(PKG_B)] });
    r.trigger.sync([holderOf(PKG_B)]);
    expect(r.trigger.boundAgents()).toEqual(['ticket_summary']);
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent.map((m) => m.recordId), "B's hooks survived A's unbinding").toEqual(['t1']);
    r.trigger.stopAll();
    expect(r.trigger.boundAgents()).toEqual([]);
  });

  /** A body of the same name that names no package. */
  const packageLess = () => {
    const { _packageId: _dropped, ...body } = holderOf(PKG_A);
    return body;
  };
  const handedOver = async (r: Awaited<ReturnType<typeof rig>>, id: string) => {
    await r.engine.insert('ticket', { id, title: 'A' }, { context: r.ctx } as any);
    await settle();
    return r.sent.filter((m) => m.recordId === id).length;
  };

  it("unbind naming no package still reaches the name's sole holder, as when the bound set was keyed by name", async () => {
    const r = await rig({ agents: [holderOf(PKG_A)] });
    r.trigger.unbind('ticket_summary');
    expect(r.trigger.boundAgents()).toEqual([]);
    expect(await handedOver(r, 't1'), "A's hooks are gone").toBe(0);
  });

  it('unbind naming no package takes the package-less holder when one is bound, and no guess between two packaged holders', async () => {
    const mixed = await rig({ agents: [holderOf(PKG_A), packageLess()] });
    mixed.trigger.unbind('ticket_summary');
    expect(mixed.trigger.boundAgents()).toEqual(['ticket_summary']);
    expect(await handedOver(mixed, 't1'), "A's hooks stay").toBe(1);
    const two = await rig({ agents: [holderOf(PKG_A), holderOf(PKG_B)] });
    two.trigger.unbind('ticket_summary');
    expect(two.trigger.boundAgents()).toEqual(['ticket_summary', 'ticket_summary']);
  });

  it("bind naming no package replaces the name's sole packaged holder rather than binding a second", async () => {
    const r = await rig({ agents: [holderOf(PKG_A)] });
    const { binding } = agentTriggerBindingOf(packageLess());
    r.trigger.bind(binding!);
    expect(r.trigger.boundAgents()).toEqual(['ticket_summary']);
    expect(await handedOver(r, 't1'), 'one save, one hand-over').toBe(1);
  });

  it('sync binds a package-less body and a packaged body of one name side by side, whatever their order', async () => {
    for (const agents of [[holderOf(PKG_A), packageLess()], [packageLess(), holderOf(PKG_A)]]) {
      const r = await rig({ agents });
      expect(r.trigger.boundAgents()).toEqual(['ticket_summary', 'ticket_summary']);
      expect(await handedOver(r, 't1')).toBe(2);
    }
  });

  it('both holders on: one save hands over two messages the host tells apart by their package', async () => {
    const r = await rig({ agents: [holderOf(PKG_A), holderOf(PKG_B)] });
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    expect(r.sent.map((m) => [m.agent, m.packageId, m.recordId]).sort()).toEqual([
      ['ticket_summary', PKG_A, 't1'],
      ['ticket_summary', PKG_B, 't1'],
    ]);
  });

  it('a body that names no package hands over a message with no package (CONTROL), beside a packaged holder that does', async () => {
    const r = await rig({ agents: [holderOf(PKG_A), packageLess()] });
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: r.ctx } as any);
    await settle();
    const [none, held] = [r.sent.filter((m) => !('packageId' in m)), r.sent.filter((m) => 'packageId' in m)];
    expect(none, 'the package-less holder').toHaveLength(1);
    expect(held.map((m) => m.packageId), 'the packaged holder').toEqual([PKG_A]);
  });

  it("a refusal by a bound carries its holder's package too", async () => {
    const r = await rig({ agents: [holderOf(PKG_B)] });
    const chain = { rootRunId: 'run_0', runId: 'run_1', agentId: 'ticket_summary', length: 1 };
    await r.engine.insert('ticket', { id: 't1', title: 'A' }, { context: agentWrite(r.ctx, chain) } as any);
    await settle();
    expect(r.sent).toEqual([]);
    expect(r.refused).toEqual([{
      agent: 'ticket_summary', packageId: PKG_B, object: 'ticket', recordId: 't1', event: 'create', organizationId: 'org_1', chain, bound: 'same_agent',
    }]);
  });
});

describe('[#44539] the checks and the message are about the stored record, whatever an app\'s hook answers', () => {
  const answering = async (events: string[], hook: (c: any) => void, priority: number, agent?: Record<string, unknown>) => {
    const r = await rig({
      agent: agent ?? {
        name: 'ticket_summary', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'write', condition: "record.status == 'open'" },
      },
    });
    for (const event of events) r.engine.registerHook(event, hook, { object: 'ticket', priority });
    return r;
  };

  it.each([1, 100, 1_000_000])('the condition and the record id, at priority %s', async (priority) => {
    const hook = (c: any): void => {
      const status = c.result.status === 'open' ? 'closed' : 'open';
      c.result = { ...c.result, id: 'other', status };
      c.input.id = 'other';
      if (c.previous) c.previous.id = 'other';
    };
    const { engine, sent, ctx } = await answering(['afterInsert', 'afterUpdate'], hook, priority);
    await engine.insert('ticket', { id: 't1', title: 'a', status: 'open' }, { context: ctx } as any);
    await engine.insert('ticket', { id: 't2', title: 'a', status: 'closed' }, { context: ctx } as any);
    await engine.update('ticket', { id: 't1', title: 'b' }, { context: ctx } as any);
    await engine.update('ticket', { id: 't2', title: 'b' }, { context: ctx } as any);
    await settle();
    expect(sent.map((m) => [m.event, m.recordId])).toEqual([['create', 't1'], ['update', 't1']]);
  });

  it('an answer that is `null`, and one that undoes the change or invents one', async () => {
    const { engine, sent, ctx } = await answering(['afterInsert', 'afterUpdate'], (c) => {
      if (c.result.title === 'null') { c.result = null; return; }
      if (c.previous) c.previous.title = c.result.title === c.previous.title ? 'INVENTED' : c.result.title;
    }, 1, { name: 'ticket_summary', writeBack: { object: 'ticket', field: 'summary' }, trigger: { on: 'write' } });
    await engine.insert('ticket', { id: 't1', title: 'null', status: 'open' }, { context: ctx } as any);
    await engine.update('ticket', { id: 't1', title: 'b' }, { context: ctx } as any);
    await engine.update('ticket', { id: 't1', title: 'b', summary: 's' }, { context: ctx } as any);
    await settle();
    expect(sent.map((m) => [m.event, m.recordId])).toEqual([['create', 't1'], ['update', 't1']]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// [ADR-0053 D-D1 item 16] `today()` in a condition: the organization's day
// ─────────────────────────────────────────────────────────────────────────────

describe('[ADR-0053 D-D1 item 16] a condition names the day in the save\'s organization', () => {
  /** The slot the data engine fills with its reading of a context's zone (`context-timezone.ts`, `@objectstack/objectql`). */
  const SLOT = Symbol.for('objectstack.objectql.contextTimezone');
  /** 2026-10-02 01:00 in Shanghai. */
  const NOW = '2026-10-01T17:00:00.000Z';
  const UTC_DAY = '2026-10-01';
  const LOCAL_DAY = '2026-10-02';
  const ZONES: Record<string, string> = { org_shanghai: 'Asia/Shanghai' };

  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) }); });
  afterEach(() => { vi.useRealTimers(); });

  type ZoneRead = (context: { tenantId?: string; timezone?: string }) => Promise<{ timezone?: string }>;

  /** An agent that starts when a ticket's title is today; the engine reads zones through `read`. */
  async function dayRig(read?: ZoneRead) {
    const r = await rig({
      agent: {
        name: 'due_today',
        writeBack: { object: 'ticket', field: 'summary' },
        trigger: { on: 'write', condition: 'record.title == isoDate(today())' },
      },
    });
    if (read) (r.engine as unknown as Record<symbol, unknown>)[SLOT] = read;
    return r;
  }
  const byOrganization: ZoneRead = async (context) => ({ ...context, timezone: ZONES[context.tenantId ?? ''] });
  /** Save a ticket for each day, and answer the days that started the agent. */
  async function startedBy(r: Awaited<ReturnType<typeof dayRig>>, context?: Record<string, unknown>) {
    for (const day of [UTC_DAY, LOCAL_DAY]) await r.engine.insert('ticket', { id: day, title: day }, { context } as any);
    await settle();
    return r.sent.map((m) => m.recordId);
  }

  it.each([
    ['org_shanghai', LOCAL_DAY],
    ['org_utc', UTC_DAY],
  ])('%s: a create on %s starts the agent, and the neighbouring day does not', async (tenantId, day) => {
    expect(await startedBy(await dayRig(byOrganization), { userId: 'u1', tenantId })).toEqual([day]);
  });

  it('an update is judged on the organization\'s day too', async () => {
    const r = await dayRig(byOrganization);
    const context = { userId: 'u1', tenantId: 'org_shanghai' };
    await r.engine.insert('ticket', { id: 't1', title: 'later' }, { context } as any);
    await r.engine.update('ticket', { title: UTC_DAY }, { where: { id: 't1' }, context } as any);
    await settle();
    expect(r.sent).toEqual([]);
    await r.engine.update('ticket', { title: LOCAL_DAY }, { where: { id: 't1' }, context } as any);
    await settle();
    expect(r.sent.map((m) => m.event)).toEqual(['update']);
  });

  it('the zone is asked as the system, for the save\'s organization and user, and for a save that names neither', async () => {
    const asked: unknown[] = [];
    const r = await dayRig(async (context) => { asked.push(context); return { ...context, timezone: 'Asia/Shanghai' }; });
    await r.engine.insert('ticket', { id: 'a', title: LOCAL_DAY }, { context: { userId: 'u1', tenantId: 'org_shanghai' } } as any);
    await r.engine.insert('ticket', { id: 'b', title: LOCAL_DAY }, { context: { isSystem: true } } as any);
    await settle();
    expect(r.sent.map((m) => m.recordId)).toEqual(['a', 'b']);
    expect(asked).toEqual(expect.arrayContaining([{ isSystem: true, tenantId: 'org_shanghai', userId: 'u1' }, { isSystem: true }]));
  });

  it('a zone that cannot be read is UTC, as it is for a flow: the save is judged on the UTC day, and the log says so', async () => {
    // Only the trigger's own ask fails: the engine asks through the step too, for the caller, as itself.
    const r = await dayRig(async (context) => {
      if ('userId' in context && 'isSystem' in context) throw new Error('settings are down');
      return context;
    });
    expect(await startedBy(r, { userId: 'u1', tenantId: 'org_shanghai' })).toEqual([UTC_DAY]);
    const logged = r.logger.warn.mock.calls.map((c) => String(c[0]));
    expect(logged.filter((l) => l.includes("agent 'due_today'") && l.includes('time zone') && l.includes('settings are down'))).toHaveLength(2);
    expect(r.logger.error).not.toHaveBeenCalled();
  });

  it('an engine with no such step names the UTC day', async () => {
    expect(await startedBy(await dayRig(), { userId: 'u1', tenantId: 'org_shanghai' })).toEqual([UTC_DAY]);
  });
});

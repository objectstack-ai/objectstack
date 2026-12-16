// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D6] The agent chain on the engine: `ExecutionContext.agentChain`
 * surfaced to hooks as `provenance.agentChain`, and kept by every api a hook
 * writes through.
 *
 *  - The engine copies the chain onto the provenance of every hook dispatch
 *    of the write that carries it, from any context (it is provenance, not a
 *    system-only mark), as a copy of its four members.
 *  - A value that is there and is not a chain is handed to the hook as it is,
 *    so its reader fails closed on it rather than reading "no chain".
 *  - A hook's write keeps the chain whichever api it goes through: its
 *    `ctx.api`, the api's `sudo()`, and the platform's own system api, which
 *    takes the flow run ids off and keeps this key (ADR-0165 D6, point 3).
 *
 * Real `ObjectQL`, real hook dispatch, a stub driver.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { ObjectQL } from './engine.js';
import { platformSystemApi } from './platform-system-api.js';

function stubDriver() {
  const store = new Map<string, Map<string, any>>();
  const storeFor = (o: string) => { if (!store.has(o)) store.set(o, new Map()); return store.get(o)!; };
  let nextId = 0;
  const d: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; }, async syncSchema() {},
    async find(o: string) { return Array.from(storeFor(o).values()); },
    async findOne(o: string, ast: any) {
      for (const r of storeFor(o).values()) if (!ast?.where?.id || r.id === ast.where.id) return r;
      return null;
    },
    async create(o: string, data: Record<string, unknown>) {
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row = { ...data, id }; storeFor(o).set(id, row); return row;
    },
    async update(o: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(o); const cur = s.get(id) ?? { id };
      const u = { ...cur, ...data, id }; s.set(id, u); return u;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string) { return storeFor(o).size; },
    async bulkCreate(o: string, rows: any[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async updateMany() { return 0; }, async deleteMany() { return 0; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return d;
}

const FIELDS = { title: { name: 'title', type: 'text' } };
const CHAIN = { rootRunId: 'run_0', runId: 'run_1', agentId: 'ticket_triage', length: 2 } as const;
const AGENT_WRITE: ExecutionContext = {
  userId: 'u_bot', positions: [], permissions: [], principalKind: 'agent',
  performedBy: { agentId: 'ticket_triage', runId: 'run_1' },
  agentChain: { ...CHAIN },
} as any;

describe('[ADR-0165 D6] the agent chain on the engine', () => {
  let engine: ObjectQL;
  let provenance: Record<string, any[]>;
  let contexts: Record<string, any[]>;
  let writeNote: ((api: any) => Promise<unknown>) | undefined;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(stubDriver(), true);
    await engine.init();
    engine.registry.registerObject({ name: 'chain_ticket', label: 'Ticket', fields: FIELDS } as any);
    engine.registry.registerObject({ name: 'chain_note', label: 'Note', fields: FIELDS } as any);
    provenance = { chain_ticket: [], chain_note: [] };
    contexts = { chain_ticket: [], chain_note: [] };
    writeNote = undefined;
    engine.registerMiddleware(async (opCtx: any, next: any) => {
      (contexts[opCtx.object] ??= []).push(opCtx.context);
      return next();
    });
    engine.registerHook('afterInsert', async (ctx: any) => {
      provenance.chain_ticket.push(ctx.provenance);
      if (writeNote) await writeNote(ctx.api);
    }, { object: 'chain_ticket' });
    engine.registerHook('beforeInsert', async (ctx: any) => {
      provenance.chain_note.push(ctx.provenance);
    }, { object: 'chain_note' });
  });

  it('a write carrying a chain surfaces it to its hooks as provenance.agentChain, a copy of the four members', async () => {
    await engine.insert('chain_ticket', { id: 't1', title: 'A' }, { context: AGENT_WRITE } as any);
    expect(provenance.chain_ticket[0].agentChain).toEqual(CHAIN);
    expect(provenance.chain_ticket[0].agentChain).not.toBe((AGENT_WRITE as any).agentChain);
    expect(provenance.chain_ticket[0].performedByRunId).toBe(CHAIN.runId);
  });

  it('a chain alone is provenance: a context carrying nothing else still surfaces it (the system arm included)', async () => {
    await engine.insert('chain_ticket', { id: 't1', title: 'A' }, { context: { isSystem: true, agentChain: { ...CHAIN } } } as any);
    expect(provenance.chain_ticket).toEqual([{ agentChain: CHAIN }]);
  });

  it('a write carrying no chain surfaces none (CONTROL)', async () => {
    await engine.insert('chain_ticket', { id: 't1', title: 'A' }, { context: { userId: 'u1', positions: [], permissions: [] } } as any);
    expect(provenance.chain_ticket[0]?.agentChain).toBeUndefined();
  });

  it('a malformed chain reaches the hook as it is, never as no chain', async () => {
    const bad = { rootRunId: 'run_0', runId: 'run_1', agentId: 'a', length: 0 };
    await engine.insert('chain_ticket', { id: 't1', title: 'A' }, { context: { isSystem: true, agentChain: bad } } as any);
    expect(provenance.chain_ticket[0]?.agentChain).toEqual(bad);
  });

  it("a hook's write keeps the chain through its api, its sudo() and the platform's system api", async () => {
    const through: Array<[string, (api: any) => any]> = [
      ['ctx.api', (api) => api],
      ['ctx.api.sudo()', (api) => api.sudo()],
      ['platformSystemApi(ctx.api)', (api) => platformSystemApi(api)],
    ];
    const inFlow = { ...AGENT_WRITE, flowRunId: 'fr_1', flowRootRunId: 'fr_0' } as any;
    for (const [i, [, pick]] of through.entries()) {
      writeNote = (api) => pick(api).object('chain_note').insert({ id: `n${i}`, title: 'set off by the agent' });
      await engine.insert('chain_ticket', { id: `t${i}`, title: 'A' }, { context: inFlow } as any);
    }
    expect(contexts.chain_note).toHaveLength(through.length);
    for (const [i, [name]] of through.entries()) {
      expect(contexts.chain_note[i]?.agentChain, name).toEqual(CHAIN);
      expect(provenance.chain_note[i]?.agentChain, name).toEqual(CHAIN);
    }
    // CONTROL: the platform's system api did take the flow run ids off.
    expect(contexts.chain_note[2]).not.toHaveProperty('flowRunId');
    expect(contexts.chain_note[0]?.flowRunId).toBe('fr_1');
  });
});

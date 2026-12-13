// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R4 ▲5, #40399] The approval's own-write mark on the
 * engine: `approvalRestoreRequestId` and `approvalRestoreFlowName` on the
 * execution context of the approvals plugin's restore.
 *
 *  - The engine surfaces the mark to hooks as provenance from a SYSTEM context
 *    alone, the context the restore writes under: an ordinary caller's
 *    context naming it surfaces nothing, and the flow's name rides only
 *    beside the request id.
 *  - The mark is spent on the write that carries it: a hook's write made
 *    through its `ctx.api`, the api's `sudo()` or the platform's own system
 *    api while the restore runs is an ordinary write, with no mark on its
 *    context or its provenance.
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

const FIELDS = { discount: { name: 'discount', type: 'number' }, title: { name: 'title', type: 'text' } };
const MARK = { approvalRestoreRequestId: 'areq_1', approvalRestoreFlowName: 'discount_review' } as const;
const RESTORE: ExecutionContext = { isSystem: true, userId: 'approver', positions: [], permissions: [], ...MARK } as any;

describe('#40399 the approval\'s own-write mark on the engine', () => {
  let engine: ObjectQL;
  /** The provenance each hook dispatch saw, per object. */
  let provenance: Record<string, unknown[]>;
  /** The context each write reached the middleware chain with, per object. */
  let contexts: Record<string, any[]>;
  /** How the restore hook writes the note, if at all. */
  let writeNote: ((api: any) => Promise<unknown>) | undefined;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(stubDriver(), true);
    await engine.init();
    engine.registry.registerObject({ name: 'mark_quote', label: 'Quote', fields: FIELDS } as any);
    engine.registry.registerObject({ name: 'mark_note', label: 'Note', fields: FIELDS } as any);
    provenance = { mark_quote: [], mark_note: [] };
    contexts = { mark_quote: [], mark_note: [] };
    writeNote = undefined;
    engine.registerMiddleware(async (opCtx: any, next: any) => {
      (contexts[opCtx.object] ??= []).push(opCtx.context);
      return next();
    });
    engine.registerHook('afterUpdate', async (ctx: any) => {
      provenance.mark_quote.push(ctx.provenance);
      if (writeNote) await writeNote(ctx.api);
    }, { object: 'mark_quote' });
    engine.registerHook('beforeInsert', async (ctx: any) => {
      provenance.mark_note.push(ctx.provenance);
    }, { object: 'mark_note' });
    await engine.insert('mark_quote', { id: 'q1', discount: 40, title: 'Q' }, { context: { isSystem: true } });
    contexts.mark_quote = [];
  });

  const restore = (context: ExecutionContext) =>
    engine.update('mark_quote', { discount: 30 }, { where: { id: 'q1' }, context } as any);

  it('the restore\'s system context surfaces the mark to the hooks of its own write', async () => {
    await restore(RESTORE);
    expect(provenance.mark_quote).toEqual([MARK]);
  });

  it('a forged mark is ignored: an ordinary caller\'s context naming it surfaces nothing', async () => {
    await restore({ userId: 'u1', positions: [], permissions: [], ...MARK } as any);
    // A non-system context is an ordinary caller's: no provenance at all.
    expect(provenance.mark_quote).toEqual([undefined]);
  });

  it('the flow\'s name rides only beside the request id', async () => {
    await restore({ isSystem: true, approvalRestoreFlowName: 'discount_review' } as any);
    expect(provenance.mark_quote).toEqual([undefined]);
  });

  it('a hook\'s write while the restore runs does not carry the mark: its api, its sudo() and the platform\'s system api', async () => {
    const through: Array<[string, (api: any) => any]> = [
      ['ctx.api', (api) => api],
      ['ctx.api.sudo()', (api) => api.sudo()],
      ['platformSystemApi(ctx.api)', (api) => platformSystemApi(api)],
    ];
    for (const [i, [, pick]] of through.entries()) {
      writeNote = (api) => pick(api).object('mark_note').insert({ id: `n${i}`, title: 'set off by the restore' });
      await restore(RESTORE);
    }
    // The restore's own write kept the mark each time; each note write was ordinary.
    expect(provenance.mark_quote).toEqual([MARK, MARK, MARK]);
    expect(contexts.mark_note).toHaveLength(through.length);
    for (const [i, [name]] of through.entries()) {
      expect(contexts.mark_note[i], name).not.toHaveProperty('approvalRestoreRequestId');
      expect(contexts.mark_note[i], name).not.toHaveProperty('approvalRestoreFlowName');
      expect(provenance.mark_note[i] ?? {}, name).not.toHaveProperty('approvalRestoreRequestId');
      expect(provenance.mark_note[i] ?? {}, name).not.toHaveProperty('approvalRestoreFlowName');
    }
    // CONTROL: the rest of the hook's context is kept (the api still writes as the system).
    expect(contexts.mark_note.every((c) => c?.isSystem === true)).toBe(true);
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #45666: a delete by a filter asks about the approvals of its records in
 * blocks, not twice for each record, and still ends every approval that a
 * delete ends record by record, one opened while the delete runs included.
 *
 * Real ObjectQL engine over driver-sql (better-sqlite3 `:memory:`), real
 * approval service: how many times the hook runs, and what it is handed, is the
 * engine's to say. Only the case of a record another writer took away first
 * drives the two handlers directly, because that is a race inside the engine.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { EngineCountOptions, EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { bindRecordDeleteCancelHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const SUBMITTER = { userId: 'submitter', positions: [], permissions: [] } as any;
const OBJECT = 'plan_line';
const REQUEST = 'sys_approval_request';

const planLine = {
  name: OBJECT,
  label: 'Plan Line',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    run: { name: 'run', label: 'Run', type: 'text' as const },
  },
};
const config = { approvers: [{ type: 'user' as const, value: 'approver' }], behavior: 'first_response' as const, lockRecord: true };
const idOf = (n: number) => `L${String(n).padStart(5, '0')}`;

describe('a delete of many records asks about their approvals in blocks (#45666)', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [planLine, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation]) {
      engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    svc = new ApprovalService({
      engine: engine as any,
      automation: {
        resume: async () => ({ status: 'completed' }), cancelRun: async () => true,
        getRun: async (id: string) => ({ id, status: 'suspended' }),
      } as any,
    });
    bindRecordDeleteCancelHook(engine as any, svc);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const seed = async (count: number, run = 'old') => {
    const rows = Array.from({ length: count }, (_, i) => ({ id: idOf(i), run }));
    for (let i = 0; i < rows.length; i += 100) await engine.insert(OBJECT, rows.slice(i, i + 100), { context: SYSTEM } as any);
  };
  const open = (recordId: string) => svc.openNodeRequest({
    object: OBJECT, recordId, runId: `run_${recordId}`, nodeId: 'review', flowName: 'line_approval',
    config, submitterId: 'submitter', record: { id: recordId },
  }, SUBMITTER) as Promise<any>;
  /** The request of a record between two steps: decided, and nobody has judged yet what follows. */
  const openPassage = async (recordId: string) => {
    const { id } = await open(recordId);
    await engine.update(REQUEST, { id, status: 'approved', unjudged_since: new Date().toISOString() }, { context: SYSTEM } as any);
  };
  const requestOf = async (recordId: string) => (await engine.find(REQUEST, {
    where: { object_name: OBJECT, record_id: recordId }, context: SYSTEM,
  } satisfies EngineQueryOptions) as any[])[0];
  const deleteWhere = (where: Record<string, unknown>) =>
    engine.delete(OBJECT, { where, multi: true, context: SYSTEM } as any);
  /** The reads of the requests that `body` sends. */
  const readsOf = async (body: () => Promise<unknown>): Promise<number> => {
    const find = vi.spyOn(engine, 'find');
    await body();
    const reads = find.mock.calls.filter(([object]) => object === REQUEST).length;
    find.mockRestore();
    return reads;
  };

  it('200 records without an approval: two reads, and a delete of one record sends the two it always did', async () => {
    await seed(203);
    expect(await readsOf(() => engine.delete(OBJECT, { where: { id: idOf(200) }, context: SYSTEM } as any)), 'by id').toBe(2);
    expect(await readsOf(() => deleteWhere({ id: { $in: [idOf(201)] } })), 'a filter that matches one').toBe(2);
    expect(await readsOf(() => deleteWhere({ id: { $lt: idOf(200) } })), '200 by a filter').toBe(2);
    expect(await engine.count(OBJECT, { context: SYSTEM } satisfies EngineCountOptions)).toBe(1);
  });

  it('a few under approval among 1,100: each is ended, pending or between two steps, and no other', async () => {
    await seed(1_101);
    const pending = [0, 499, 500, 777, 1_099].map(idOf);
    const passage = [1, 998].map(idOf);
    for (const id of pending) await open(id);
    for (const id of passage) await openPassage(id);
    await open(idOf(1_100));

    const reads = await readsOf(() => deleteWhere({ id: { $lt: idOf(1_100) } }));

    for (const id of pending) expect(await requestOf(id), id).toMatchObject({ status: 'cancelled', cancel_reason: 'record_deleted' });
    for (const id of passage) expect(await requestOf(id), id).toMatchObject({ status: 'approved', unjudged_since: null });
    expect((await requestOf(idOf(1_100))).status, 'its record was not deleted').toBe('pending');
    // Two for each of the three blocks, and the service's own on the seven records.
    expect(reads).toBeLessThan(40);
  });

  it('an approval opened while the delete runs is ended, before its record\'s turn or after it', async () => {
    await seed(20);
    const opened: string[] = [];
    engine.registerHook('afterDelete', async (ctx: any) => {
      const at = { [idOf(3)]: idOf(12), [idOf(15)]: idOf(2) }[String(ctx.input.id)];
      if (at) { await open(at); opened.push(at); }
    }, { object: OBJECT });
    await deleteWhere({ run: 'old' });
    expect(opened).toEqual([idOf(12), idOf(2)]);
    for (const id of opened) expect((await requestOf(id)).status, id).toBe('cancelled');
  });

  it('a question that fails puts the records back on their own reads', async () => {
    await seed(5);
    await open(idOf(3));
    const find = engine.find.bind(engine);
    let failed = 0;
    vi.spyOn(engine, 'find').mockImplementation((async (object: string, query: any, ...rest: any[]) => {
      if (object === REQUEST && query?.where?.record_id?.$in) { failed++; throw new Error('store unavailable'); }
      return (find as any)(object, query, ...rest);
    }) as any);
    await deleteWhere({ run: 'old' });
    vi.restoreAllMocks();
    expect(failed).toBe(1);
    expect((await requestOf(idOf(3))).status).toBe('cancelled');
    expect(await engine.count(OBJECT, { context: SYSTEM } satisfies EngineCountOptions)).toBe(0);
  });

  it('a record another writer took away first is not touched, and the records before it are still asked about again', async () => {
    const handlers: Record<string, (ctx: any) => unknown> = {};
    bindRecordDeleteCancelHook({
      registerHook: (event: string, handler: any) => { handlers[event] = handler; },
      find: engine.find.bind(engine),
    } as any, svc);
    const scope = {};
    const ctxOf = (n: number) => ({ object: OBJECT, input: { id: idOf(n) }, previous: { id: idOf(n) }, dispatch: { mode: 'per-row', index: 0, scope } });
    for (let n = 0; n < 502; n++) await handlers.beforeDelete!(ctxOf(n));
    await open(idOf(499));
    for (let n = 0; n < 502; n++) {
      if (n === 499) continue;
      if (n === 498) await open(idOf(7));
      await handlers.afterDelete!(ctxOf(n));
    }
    expect((await requestOf(idOf(499))).status).toBe('pending');
    expect((await requestOf(idOf(7))).status).toBe('cancelled');
  });
});

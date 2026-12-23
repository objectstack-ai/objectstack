// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  buildRecycleBinRemovalAuditRow,
  installRecycleBinRemovalAudit,
  recycleBinRemovalsOf,
} from './recycle-bin-removal-audit.js';
import { isLedgerRowAboutNoRecord } from './audit-log-read-visibility.js';

/**
 * A recycle-bin purge and an empty each write one `purge` ledger row naming the
 * caller. Neither runs a hook, so before this writer the ledger named who
 * deleted a record and never who removed it for good.
 *
 * The engine here is a double of the two seams the writer uses: the middleware
 * chain (`registerMiddleware`, run by `dispatch`) and the ledger insert. The
 * same acts through the real engine, the real plugin and a real driver are in
 * `recycle-bin-removal-audit.integration.test.ts`.
 */
type Middleware = (opCtx: any, next: () => Promise<void>) => Promise<void>;

function engineDouble(insertFails = false) {
  const middlewares: Middleware[] = [];
  const inserted: Array<{ object: string; row: Record<string, any>; options: any }> = [];
  const engine = {
    registerMiddleware: (fn: Middleware) => middlewares.push(fn),
    getSchema: (name: string) => ({ name, fields: { actor: { type: 'text' } } }),
    insert: async (object: string, row: Record<string, any>, options: any) => {
      if (insertFails) throw new Error('no such table: sys_audit_log');
      inserted.push({ object, row, options });
      return row;
    },
    /** Run one operation through the chain, as the engine dispatches it. */
    async dispatch(opCtx: any, executor: () => Promise<unknown>) {
      let i = 0;
      const run = async (): Promise<void> => {
        const mw = middlewares[i++];
        if (mw) return mw(opCtx, run);
        opCtx.result = await executor();
      };
      await run();
      return opCtx.result;
    },
  };
  return { engine, inserted };
}

const caller = { userId: 'usr_dana', tenantId: 'org_caller' };
const purgeOf = (context: unknown = caller) => ({
  operation: 'purge',
  object: 'biz_company',
  context,
  options: { context, recycleBin: { kind: 'purge', entryId: 'bin_1', recordId: 'c1', recordCount: 3, organizationId: 'org_entry' } },
});
type Removals = Array<{ organizationId?: string; removed: number }>;
const emptyOf = (context: unknown = caller, removals: Removals = []) => ({
  operation: 'purge',
  object: 'biz_company',
  context,
  options: { context, recycleBin: { kind: 'empty', removals } },
});

describe('recycle-bin removal audit', () => {
  it('a purge writes one row naming the caller, the record and the entry, under the entry\'s organization', async () => {
    const { engine, inserted } = engineDouble();
    expect(installRecycleBinRemovalAudit(engine)).toBe(true);
    await engine.dispatch(purgeOf(), async () => true);
    expect(inserted).toHaveLength(1);
    const { metadata, ...row } = inserted[0].row;
    expect(inserted[0].object).toBe('sys_audit_log');
    expect(inserted[0].options).toEqual({ context: { isSystem: true } });
    expect(row).toEqual({
      action: 'purge', user_id: 'usr_dana', actor: 'usr_dana', object_name: 'biz_company', record_id: 'c1',
      old_value: null, new_value: null, tenant_id: 'org_entry',
    });
    expect(JSON.parse(metadata)).toEqual({ event: 'recycle_bin.purge', entry_id: 'bin_1', record_count: 3 });
  });

  it('an empty writes one row with the number removed and no record, under the entries\' organization', async () => {
    const { engine, inserted } = engineDouble();
    installRecycleBinRemovalAudit(engine);
    await engine.dispatch(emptyOf(caller, [{ organizationId: 'org_entry', removed: 4 }]), async () => 4);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].row).toMatchObject({
      action: 'purge', user_id: 'usr_dana', actor: 'usr_dana', object_name: 'biz_company', record_id: null,
      old_value: null, new_value: null, tenant_id: 'org_entry',
    });
    expect(JSON.parse(inserted[0].row.metadata)).toEqual({ event: 'recycle_bin.empty', removed: 4 });
  });

  const rowsOf = (inserted: Array<{ row: Record<string, any> }>) =>
    inserted.map(({ row }) => [row.user_id, row.tenant_id, JSON.parse(row.metadata).removed]);

  it('an empty across organizations writes one row in each, with its own count; entries of none go under the caller\'s', async () => {
    const { engine, inserted } = engineDouble();
    installRecycleBinRemovalAudit(engine);
    const removals = [{ organizationId: 'org_a', removed: 2 }, { organizationId: 'org_b', removed: 1 }, { removed: 5 }];
    await expect(engine.dispatch(emptyOf(caller, removals), async () => 8)).resolves.toBe(8);
    expect(rowsOf(inserted)).toEqual([['usr_dana', 'org_a', 2], ['usr_dana', 'org_b', 1], ['usr_dana', 'org_caller', 5]]);
  });

  it('an empty that fails part way records what it had removed, and still fails with its own error', async () => {
    const { engine, inserted } = engineDouble();
    installRecycleBinRemovalAudit(engine);
    const removals: Removals = [];
    await expect(
      engine.dispatch(emptyOf(caller, removals), async () => {
        removals.push({ organizationId: 'org_a', removed: 2 });
        throw new Error('connection lost');
      }),
    ).rejects.toThrow('connection lost');
    expect(rowsOf(inserted)).toEqual([['usr_dana', 'org_a', 2]]);
  });

  it('nothing removed, nothing recorded: no such entry, an empty bin, and a refusal', async () => {
    const { engine, inserted } = engineDouble();
    installRecycleBinRemovalAudit(engine);
    await expect(engine.dispatch(purgeOf(), async () => false)).resolves.toBe(false);
    await expect(engine.dispatch(emptyOf(), async () => 0)).resolves.toBe(0);
    for (const act of [purgeOf(), emptyOf()]) {
      await expect(
        engine.dispatch(act, async () => { throw Object.assign(new Error('denied'), { code: 'PERMISSION_DENIED', status: 403 }); }),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
    expect(inserted).toEqual([]);
  });

  it('leaves out every other operation, and a permanent delete, whose delete hooks write its row', async () => {
    const { engine, inserted } = engineDouble();
    installRecycleBinRemovalAudit(engine);
    await engine.dispatch({ ...purgeOf(), operation: 'delete' }, async () => true);
    await engine.dispatch(
      { operation: 'purge', object: 'biz_company', context: caller, options: { where: { id: 'c1' }, permanent: true } },
      async () => true,
    );
    expect(inserted).toEqual([]);
  });

  it('a failed ledger insert never fails the removal, and is reported once per cause, at error', async () => {
    const { engine } = engineDouble(true);
    const errors: string[] = [];
    installRecycleBinRemovalAudit(engine, { logger: { error: (m) => errors.push(m), warn: () => {} } });
    await expect(engine.dispatch(purgeOf(), async () => true)).resolves.toBe(true);
    await expect(engine.dispatch(purgeOf(), async () => true)).resolves.toBe(true);
    expect(errors).toHaveLength(1);
  });

  it('names who acted for the caller: the impersonating administrator, and the agent or client', () => {
    const [removal] = recycleBinRemovalsOf({ ...purgeOf(), result: true });
    const row = buildRecycleBinRemovalAuditRow(removal, {
      ...caller, impersonatedBy: 'usr_admin', performedBy: { clientId: 'client_1' },
    });
    expect(row).toMatchObject({ user_id: 'usr_dana', actor: 'usr_dana' });
    expect(JSON.parse(row.metadata as string)).toMatchObject({
      impersonated_by: 'usr_admin', performed_by: 'client_1', on_behalf_of: 'usr_dana',
    });
  });

  it('a system caller is no person: `user_id` is null', () => {
    const row = buildRecycleBinRemovalAuditRow({ kind: 'empty', object: 'a', removed: 1 }, undefined, { hasActorColumn: false });
    expect(row).toMatchObject({ user_id: null, tenant_id: null });
    expect(row).not.toHaveProperty('actor');
  });

  it('on read, a purge row is judged by its record and an empty\'s row is about none', () => {
    const purge = buildRecycleBinRemovalAuditRow(recycleBinRemovalsOf({ ...purgeOf(), result: true })[0], caller);
    const empty = buildRecycleBinRemovalAuditRow(recycleBinRemovalsOf(emptyOf(caller, [{ removed: 2 }]))[0], caller);
    expect(isLedgerRowAboutNoRecord(purge)).toBe(false);
    expect(isLedgerRowAboutNoRecord(empty)).toBe(true);
  });
});

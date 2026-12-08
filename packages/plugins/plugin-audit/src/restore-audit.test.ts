// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { installRestoreAudit, buildRestoreAuditRow, restoredRecordsOf, RESTORE_AUDIT_ACTION } from './restore-audit.js';
import { LEDGER_RECORD_ACTIONS } from './audit-log-read-visibility.js';

/**
 * #40300 — a recycle-bin restore writes a `restore` ledger row per restored
 * record (ADR-0148 D2). A restore runs no hook, so before this writer the
 * ledger showed a record deleted and never back.
 *
 * The engine here is a double of the two seams the writer uses: the middleware
 * chain (`registerMiddleware`, run by `dispatch`) and the ledger insert, plus
 * the system read-back by id that names the record's organization.
 */
type Middleware = (opCtx: any, next: () => Promise<void>) => Promise<void>;

function engineDouble(stored: Record<string, Array<Record<string, unknown>>> = {}) {
  const middlewares: Middleware[] = [];
  const inserted: Array<{ object: string; row: Record<string, any> }> = [];
  const engine = {
    registerMiddleware: (fn: Middleware) => middlewares.push(fn),
    getSchema: (name: string) =>
      name === 'sys_audit_log'
        ? { name, fields: { actor: { type: 'text' } } }
        : { name, fields: { organization_id: { type: 'lookup', reference: 'sys_organization' } } },
    insert: async (object: string, row: Record<string, any>) => {
      inserted.push({ object, row });
      return row;
    },
    find: async (object: string, query: { where?: Record<string, any>; limit?: number } = {}) => {
      const where = query.where ?? {};
      const rows = (stored[object] ?? []).filter((r) => matchesWhere(r, where));
      return typeof query.limit === 'number' ? rows.slice(0, query.limit) : rows;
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

/** The double's WHERE: `id: { $in }` and plain equality; any other operator or combinator is refused. */
function matchesWhere(row: Record<string, any>, where: Record<string, any>): boolean {
  for (const [key, value] of Object.entries(where)) {
    if (key.startsWith('$')) throw new Error(`double: unsupported where key ${key}`);
    if (value && typeof value === 'object') {
      for (const op of Object.keys(value)) {
        if (key !== 'id' || op !== '$in') throw new Error(`double: unsupported operator ${op}`);
      }
      if (!value.$in.includes(row[key])) return false;
    } else if (row[key] !== value) {
      return false;
    }
  }
  return true;
}

const caller = { userId: 'usr_owner', tenantId: 'org_caller' };

describe('restore audit (#40300)', () => {
  it('writes one restore row per restored record, master first, naming the entry and the caller', async () => {
    const { engine, inserted } = engineDouble({
      biz_company: [{ id: 'c1', organization_id: 'org_record' }],
      biz_contact: [{ id: 'k1', organization_id: 'org_record' }],
    });
    expect(installRestoreAudit(engine)).toBe(true);
    await engine.dispatch({ operation: 'restore', object: 'biz_company', context: caller }, async () => ({
      entryId: 'bin_1',
      object: 'biz_company',
      recordId: 'c1',
      rows: [{ object: 'biz_company', id: 'c1' }, { object: 'biz_contact', id: 'k1' }],
    }));
    expect(inserted.map((i) => i.object)).toEqual(['sys_audit_log', 'sys_audit_log']);
    const [master, detail] = inserted.map((i) => i.row);
    expect(master).toMatchObject({
      action: 'restore',
      object_name: 'biz_company',
      record_id: 'c1',
      user_id: 'usr_owner',
      actor: 'usr_owner',
      tenant_id: 'org_record',
      old_value: null,
      new_value: null,
    });
    expect(JSON.parse(master.metadata)).toEqual({ event: 'recycle_bin.restore', entry_id: 'bin_1' });
    expect(detail).toMatchObject({ action: 'restore', object_name: 'biz_contact', record_id: 'k1' });
  });

  it('writes nothing for any other operation, nor for a restore that refused', async () => {
    const { engine, inserted } = engineDouble();
    installRestoreAudit(engine);
    await engine.dispatch({ operation: 'insert', object: 'biz_company', context: caller }, async () => ({ id: 'c1' }));
    await expect(
      engine.dispatch({ operation: 'restore', object: 'biz_company', context: caller }, async () => {
        throw Object.assign(new Error('taken'), { code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409 });
      }),
    ).rejects.toMatchObject({ code: 'RESTORE_UNIQUE_VALUE_TAKEN' });
    expect(inserted).toEqual([]);
  });

  it('falls back to the caller organization when the record cannot be read back', async () => {
    const { engine, inserted } = engineDouble();
    installRestoreAudit(engine);
    await engine.dispatch({ operation: 'restore', object: 'biz_company', context: caller }, async () => ({
      entryId: 'bin_2',
      rows: [{ object: 'biz_company', id: 'gone' }],
    }));
    expect(inserted[0]?.row.tenant_id).toBe('org_caller');
  });

  it('leaves out an object the CRUD mirror leaves out (its delete wrote no row)', async () => {
    const { engine, inserted } = engineDouble();
    installRestoreAudit(engine);
    await engine.dispatch({ operation: 'restore', object: 'sys_job', context: caller }, async () => ({
      rows: [{ object: 'sys_job', id: 'j1' }],
    }));
    expect(inserted).toEqual([]);
  });

  it('a restore that landed with a stale roll-up still records its rows, keeps the entry id, and rethrows', async () => {
    const { engine, inserted } = engineDouble({ biz_company: [{ id: 'c1', organization_id: 'org_record' }] });
    installRestoreAudit(engine);
    // The engine's SummaryRecomputeError: `written` IS the restore result the call would have answered.
    const refusal = Object.assign(new Error('roll-up stale'), {
      code: 'ERR_SUMMARY_RECOMPUTE',
      written: { entryId: 'bin_3', object: 'biz_company', recordId: 'c1', rows: [{ object: 'biz_company', id: 'c1' }] },
    });
    await expect(
      engine.dispatch({ operation: 'restore', object: 'biz_company', context: caller }, async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].row).toMatchObject({ action: 'restore', object_name: 'biz_company', record_id: 'c1', tenant_id: 'org_record' });
    expect(JSON.parse(inserted[0].row.metadata)).toEqual({ event: 'recycle_bin.restore', entry_id: 'bin_3' });
  });

  it('a recording step that throws before the insert never fails the restore, nor masks a stale-roll-up refusal', async () => {
    const { engine } = engineDouble();
    engine.getSchema = () => {
      throw new Error('schema registry down');
    };
    installRestoreAudit(engine);
    const answer = await engine.dispatch({ operation: 'restore', object: 'biz_company', context: caller }, async () => ({
      rows: [{ object: 'biz_company', id: 'c1' }],
    }));
    expect(answer).toMatchObject({ rows: [{ object: 'biz_company', id: 'c1' }] });
    const refusal = Object.assign(new Error('roll-up stale'), {
      code: 'ERR_SUMMARY_RECOMPUTE',
      written: { entryId: 'bin_4', rows: [{ object: 'biz_company', id: 'c1' }] },
    });
    await expect(
      engine.dispatch({ operation: 'restore', object: 'biz_company', context: caller }, async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
  });

  it('a failed ledger insert never fails the restore', async () => {
    const { engine } = engineDouble();
    engine.insert = async () => {
      throw new Error('no such table: sys_audit_log');
    };
    installRestoreAudit(engine);
    const answer = await engine.dispatch({ operation: 'restore', object: 'biz_company', context: caller }, async () => ({
      rows: [{ object: 'biz_company', id: 'c1' }],
    }));
    expect(answer).toMatchObject({ rows: [{ object: 'biz_company', id: 'c1' }] });
  });

  it('the row is judged by the record it names on read', () => {
    expect(LEDGER_RECORD_ACTIONS).toContain(RESTORE_AUDIT_ACTION);
    expect(restoredRecordsOf({ rows: [{ object: 'a', id: 7 }, { object: '', id: 'x' }, null] })).toEqual([{ object: 'a', id: '7' }]);
    expect(buildRestoreAuditRow({ object: 'a', id: '1' }, undefined, { hasActorColumn: false })).not.toHaveProperty('actor');
  });
});

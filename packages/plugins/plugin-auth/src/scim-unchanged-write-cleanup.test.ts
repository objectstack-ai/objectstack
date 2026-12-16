// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The judgement behind a SCIM Users write that leaves a person inactive, on
 * an adapter double: which person is judged inactive, and that the judging
 * reads are made on the transaction that runs the clean-up. The end-to-end
 * cases, through the vendor and a real engine, are in
 * `scim-deactivation-reconcile-user.test.ts`.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  rerunCleanupAfterUnchangedScimWrite,
  type UnchangedWriteAdapter,
  type UnchangedWriteCleanupDeps,
} from './scim-unchanged-write-cleanup.js';

interface Rows {
  scimUser: Array<{ id: string; userId: string; connectionId: string; provisioningDomainId: string; active: boolean }>;
  scimConnectionBinding: Array<{ connectionId: string; decommissionStatus?: string }>;
}

type Where = { field: string; value: unknown; operator?: string }[];

/** Answers `findOne` / `findMany` over `rows` with the equality and `in` filters the judgement uses. */
function reader(rows: Rows, reads: string[], label: string) {
  const matches = (row: Record<string, unknown>, where: Where) =>
    where.every((w) => (w.operator === 'in' ? (w.value as unknown[]).includes(row[w.field]) : row[w.field] === w.value));
  const table = (model: string) => (rows as unknown as Record<string, Record<string, unknown>[]>)[model] ?? [];
  return {
    async findOne<T>(q: { model: string; where: Where }): Promise<T | null> {
      reads.push(`${label}:${q.model}`);
      return (table(q.model).find((r) => matches(r, q.where)) ?? null) as T | null;
    },
    async findMany<T>(q: { model: string; where: Where; limit?: number }): Promise<T[]> {
      reads.push(`${label}:${q.model}`);
      return table(q.model).filter((r) => matches(r, q.where)) as T[];
    },
  };
}

/**
 * An adapter whose reads outside a transaction throw: every judging read must
 * be made on the transaction handle the clean-up then runs in.
 */
function adapterDouble(rows: Rows) {
  const reads: string[] = [];
  const trx = reader(rows, reads, 'trx');
  const adapter: UnchangedWriteAdapter = {
    findOne: () => Promise.reject(new Error('read outside the clean-up transaction')),
    findMany: () => Promise.reject(new Error('read outside the clean-up transaction')),
    transaction: (callback) => callback(trx as never),
  };
  const reconcile = vi.fn<UnchangedWriteCleanupDeps['reconcile']>(async () => undefined);
  const deleteUserSessions = vi.fn(async () => undefined);
  const logger = { error: vi.fn(), warn: vi.fn() };
  const deps: UnchangedWriteCleanupDeps = {
    getContext: async () => ({ adapter, deleteUserSessions }),
    reconcile,
    logger,
  };
  return { deps, trx, reads, reconcile, deleteUserSessions, logger };
}

const TARGET = { scimUserId: 'scim_ada', connectionId: 'okta' };
const ada = (over: Partial<Rows['scimUser'][number]> = {}) => ({
  id: 'scim_ada',
  userId: 'usr_ada',
  connectionId: 'okta',
  provisioningDomainId: 'dom_okta',
  active: false,
  ...over,
});
const LIVE_BINDINGS = [{ connectionId: 'okta', decommissionStatus: 'active' }, { connectionId: 'entra', decommissionStatus: 'active' }];

describe('a SCIM write that leaves a person inactive is judged on the transaction that runs the clean-up', () => {
  it('an inactive person: every judging read is on the clean-up transaction, the callback gets that transaction, and sessions end after it', async () => {
    const d = adapterDouble({ scimUser: [ada()], scimConnectionBinding: LIVE_BINDINGS });

    expect(await rerunCleanupAfterUnchangedScimWrite(d.deps, TARGET)).toBe('reran');

    expect(d.reads).toEqual(['trx:scimUser', 'trx:scimUser', 'trx:scimConnectionBinding']);
    expect(d.reconcile).toHaveBeenCalledTimes(1);
    expect(d.reconcile.mock.calls[0]![0]).toEqual({
      userId: 'usr_ada',
      active: false,
      sources: [{ id: 'scim_ada', connectionId: 'okta', provisioningDomainId: 'dom_okta', active: false }],
    });
    expect(d.reconcile.mock.calls[0]![1]).toEqual({ database: d.trx });
    expect(d.deleteUserSessions.mock.calls).toEqual([['usr_ada']]);
    expect(d.logger.error).not.toHaveBeenCalled();
  });

  it('another active source on a connection that takes part runs nothing extra', async () => {
    const d = adapterDouble({
      scimUser: [ada(), ada({ id: 'scim_ada_entra', connectionId: 'entra', provisioningDomainId: 'dom_entra', active: true })],
      scimConnectionBinding: LIVE_BINDINGS,
    });

    expect(await rerunCleanupAfterUnchangedScimWrite(d.deps, TARGET)).toBe('active-or-absent');
    expect(d.reconcile).not.toHaveBeenCalled();
    expect(d.deleteUserSessions).not.toHaveBeenCalled();
  });

  it('an active source on a decommissioned connection does not count: the clean-up runs over the sources that take part', async () => {
    const d = adapterDouble({
      scimUser: [ada(), ada({ id: 'scim_ada_entra', connectionId: 'entra', provisioningDomainId: 'dom_entra', active: true })],
      scimConnectionBinding: [{ connectionId: 'okta', decommissionStatus: 'active' }, { connectionId: 'entra', decommissionStatus: 'decommissioned' }],
    });

    expect(await rerunCleanupAfterUnchangedScimWrite(d.deps, TARGET)).toBe('reran');
    expect(d.reconcile.mock.calls[0]![0].sources.map((s) => s.id)).toEqual(['scim_ada']);
  });

  it('CONTROL: the written source itself active, or gone, runs nothing', async () => {
    const active = adapterDouble({ scimUser: [ada({ active: true })], scimConnectionBinding: LIVE_BINDINGS });
    expect(await rerunCleanupAfterUnchangedScimWrite(active.deps, TARGET)).toBe('active-or-absent');
    const gone = adapterDouble({ scimUser: [], scimConnectionBinding: LIVE_BINDINGS });
    expect(await rerunCleanupAfterUnchangedScimWrite(gone.deps, TARGET)).toBe('active-or-absent');
    expect([active.reconcile.mock.calls.length, gone.reconcile.mock.calls.length]).toEqual([0, 0]);
  });
});

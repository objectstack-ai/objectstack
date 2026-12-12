// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R4, R5, R7, #40399] The restore's own rules, on the
 * leaf module (`prior-values-restore.ts`, `restore-refused-notice.ts`) with a
 * stub host: the earliest-held order across parallel steps each revised
 * twice, a closed prior value, the conditional update that meets an edit
 * between the moved-value read and the write, and the administrators' notice
 * of a refused restore.
 */

import { describe, it, expect } from 'vitest';
import { restorePriorValues, type PriorValuesRestoreHost } from './prior-values-restore.js';
import { noticeRefusedRestore } from './restore-refused-notice.js';
import { assertEngineUpdateDispatch, type EngineUpdateDispatchInput } from '@objectstack/metadata-core';

const OBJECT = 'fin_expense';
const SYS = { isSystem: true } as any;
const SCHEMA = { name: OBJECT, fields: { amount: { type: 'currency' }, category: { type: 'select' }, note: { type: 'textarea' } } };

const held = (prior: Record<string, unknown>, opening: Record<string, unknown>) =>
  JSON.stringify({ prior_values: prior, opening_reading: opening });

function makeHost(record: Record<string, any> = { id: 'x1' }, requests: any[] = [], opts: { closed?: Record<string, string[]>; onUpdate?: (n: number) => number | undefined } = {}) {
  const updates: Array<{ data: any; where: any }> = [];
  const actions: any[] = [];
  const engine = {
    getSchema: (o: string) => (o === OBJECT ? SCHEMA : undefined),
    async find(object: string, q: any = {}) {
      const table = object === OBJECT ? [record] : object === 'sys_approval_action' ? actions
        : object === 'sys_approval_request' ? requests : [];
      const where: Record<string, unknown> = q?.where ?? {};
      let rows = table.filter((r: any) => Object.entries(where).every(([k, v]) => {
        if (k.startsWith('$') || (v !== null && typeof v === 'object')) throw new Error(`stub engine: unsupported filter ${k}`);
        return r[k] === v;
      })).map((r: any) => ({ ...r }));
      if (object === 'sys_approval_request') rows = rows.sort((a: any, b: any) => (a.created_at < b.created_at ? 1 : -1));
      return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
    },
    async update(_object: string, data: any, options?: EngineUpdateDispatchInput) {
      const dispatch = assertEngineUpdateDispatch(data, options);
      if (dispatch.kind !== 'multi') throw new Error('the restore writes by a predicate update');
      const where = (options as any).where as Record<string, unknown>;
      updates.push({ data: { ...data }, where: { ...where } });
      const forced = opts.onUpdate?.(updates.length);
      if (forced !== undefined) return forced;
      const matches = Object.entries(where).every(([k, v]) => {
        if (k.startsWith('$') || (v !== null && typeof v === 'object')) throw new Error(`stub engine: unsupported filter ${k}`);
        return record[k] === v;
      });
      if (!matches) return 0;
      Object.assign(record, data);
      return 1;
    },
    async insert(object: string, row: any) { if (object === 'sys_approval_action') actions.push(row); return row; },
  };
  const host: PriorValuesRestoreHost = {
    engine: engine as any,
    systemContext: SYS,
    now: () => '2026-12-12T00:00:00.000Z',
    actionRow: async (_req, row) => row,
    writeContext: async () => SYS,
    closedValuesOf: (_o, field) => opts.closed?.[field] ?? [],
  };
  return { host, updates, actions };
}

describe('#40399 the restore module', () => {
  it('parallel steps each revised twice: a reject at the later step puts back the value from before the triggering save', async () => {
    const opening = { amount: 950, category: 'meals', note: 'revised' };
    const record = { id: 'x1', ...opening };
    const base = { object_name: OBJECT, record_id: 'x1', root_run_id: 'root1', status: 'rejected' };
    // Rounds of step A and step B, oldest first. The approval's set is the
    // triggering save's (`amount: 500`); each round's growth joins later
    // values of fields the set did not hold yet. B's last round, the one
    // rejected, holds a later value of `amount` its sibling's growth joined.
    const requests = [
      { ...base, id: 'a1', created_at: '2026-12-11T00:00:01Z', prior_values_json: held({ amount: 500 }, {}) },
      { ...base, id: 'b1', created_at: '2026-12-11T00:00:02Z', prior_values_json: held({ amount: 500 }, {}) },
      { ...base, id: 'a2', created_at: '2026-12-11T00:00:03Z', prior_values_json: held({ amount: 500, category: 'travel' }, {}) },
      { ...base, id: 'b2', created_at: '2026-12-11T00:00:04Z', prior_values_json: held({ amount: 500, note: 'n1' }, {}) },
      { ...base, id: 'a3', created_at: '2026-12-11T00:00:05Z', prior_values_json: held({ amount: 500, category: 'travel' }, {}) },
      { ...base, id: 'b3', created_at: '2026-12-11T00:00:06Z', prior_values_json: held({ amount: 700, category: 'lodging', note: 'n1' }, opening) },
    ];
    const { host, updates } = makeHost(record, requests);
    const outcome = await restorePriorValues(host, { request: requests[5], movedTest: true, actorId: 'u2' });
    expect(updates[0].data).toEqual({ amount: 500, category: 'travel', note: 'n1' });
    expect(record).toMatchObject({ amount: 500, category: 'travel', note: 'n1' });
    expect(outcome?.status).toBe('restored');
  });

  it('a closed prior value is never written, and is recorded as such (R7)', async () => {
    const record = { id: 'x1', amount: 900, category: 'open' };
    const req = {
      id: 'r1', object_name: OBJECT, record_id: 'x1', created_at: '2026-12-11T00:00:01Z', status: 'rejected',
      prior_values_json: held({ amount: 500, category: 'closed' }, { amount: 900, category: 'open' }),
    };
    const { host, updates, actions } = makeHost(record, [req], { closed: { category: ['closed'] } });
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    expect(updates[0].data).toEqual({ amount: 500 });
    expect(record.category).toBe('open');
    expect(outcome?.skipped).toEqual([{ field: 'category', reason: 'closed_value' }]);
    expect(JSON.parse(actions[0].restore_outcome)).toEqual({ amount: 'restored', category: 'closed_value' });
  });

  it('the write is conditional on the reading it decided on: an edit in between is read again and kept as moved', async () => {
    const record: Record<string, any> = { id: 'x1', amount: 900, updated_at: 't1' };
    const req = {
      id: 'r1', object_name: OBJECT, record_id: 'x1', created_at: '2026-12-11T00:00:01Z', status: 'rejected',
      prior_values_json: held({ amount: 500 }, { amount: 900 }),
    };
    const { host, updates } = makeHost(record, [req], {
      // Another writer lands between the read and the first write: the stamp moves.
      onUpdate: (n) => { if (n === 1) { Object.assign(record, { amount: 950, updated_at: 't2' }); return 0; } return undefined; },
    });
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    expect(updates).toHaveLength(1);
    expect(updates[0].where).toEqual({ id: 'x1', updated_at: 't1' });
    expect(record.amount).toBe(950);
    expect(outcome).toEqual({ status: 'unchanged', restored: [], skipped: [{ field: 'amount', reason: 'moved' }] });
  });

  it('a record that keeps changing under every attempt ends refused with nothing put back', async () => {
    const record: Record<string, any> = { id: 'x1', amount: 900, updated_at: 't1' };
    const req = {
      id: 'r1', object_name: OBJECT, record_id: 'x1', created_at: '2026-12-11T00:00:01Z', status: 'recalled',
      prior_values_json: held({ amount: 500 }, { amount: 900 }),
    };
    const { host, updates } = makeHost(record, [req], { onUpdate: () => 0 });
    const outcome = await restorePriorValues(host, { request: req, movedTest: false, actorId: null });
    expect(updates).toHaveLength(3);
    expect(outcome?.status).toBe('refused');
    expect(outcome?.restored).toEqual([]);
  });

  it('a refused restore is told to the organization\'s administrators; a restore that landed is not', async () => {
    const sent: any[] = [];
    const host = {
      holders: { organizationAdministrators: async () => ({ ids: ['admin1'] }) },
      notifier: { notify: async (n: any) => { sent.push(n); } },
    } as any;
    const request = { id: 'r1', object_name: OBJECT, record_id: 'x1', organization_id: 'org1' };
    await noticeRefusedRestore(host, request, { status: 'restored', restored: ['amount'], skipped: [] });
    expect(sent).toHaveLength(0);
    await noticeRefusedRestore(host, request, { status: 'refused', restored: [], skipped: [], refusal: 'Amount may not go down' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ audience: ['admin1'], organizationId: 'org1', dedupKey: 'approval-restore-refused-r1' });
  });
});

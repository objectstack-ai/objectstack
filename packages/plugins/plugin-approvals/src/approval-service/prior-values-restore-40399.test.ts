// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R4, R5, R7, #40399] The restore's own rules, on the
 * leaf module (`prior-values-restore.ts`, `restore-refused-notice.ts`) with a
 * stub host: the earliest-held order across parallel steps each revised
 * twice, a closed prior value, the conditional update that meets an edit
 * between the moved-value read and the write, the outcome that follows the
 * read-back, the write no condition can name, and the administrators' notice
 * of a refused restore.
 */

import { describe, it, expect } from 'vitest';
import { restorePriorValues, type PriorValuesRestoreHost } from './prior-values-restore.js';
import { noticeRefusedRestore } from './restore-refused-notice.js';
import { assertEngineUpdateDispatch, type EngineUpdateDispatchInput } from '@objectstack/metadata-core';

const OBJECT = 'fin_expense';
const SYS = { isSystem: true } as any;
const SCHEMA = { name: OBJECT, fields: { amount: { type: 'currency' }, category: { type: 'select' }, note: { type: 'textarea' }, tags: { type: 'json' } } };

const held = (prior: Record<string, unknown>, opening: Record<string, unknown>) =>
  JSON.stringify({ prior_values: prior, opening_reading: opening });

function makeHost(record: Record<string, any> = { id: 'x1' }, requests: any[] = [], opts: { closed?: Record<string, string[]>; onUpdate?: (n: number) => unknown } = {}) {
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
      const where = (options as any).where as Record<string, unknown>;
      updates.push({ data: { ...data }, where: { ...where } });
      const forced = opts.onUpdate?.(updates.length);
      if (forced !== undefined) return forced;
      // A pure-id `where` is a by-id write on the real engine, `multi` or not:
      // it lands whatever the row holds now.
      if (dispatch.kind === 'by-id') { Object.assign(record, data); return 1; }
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

  it('#40399 an update that answers no count and lands nothing reads back as not landed, and the outcome says unchanged', async () => {
    const record: Record<string, any> = { id: 'x1', amount: 900, updated_at: 't1' };
    const req = {
      id: 'r1', object_name: OBJECT, record_id: 'x1', created_at: '2026-12-11T00:00:01Z', status: 'rejected',
      prior_values_json: held({ amount: 500 }, { amount: 900 }),
    };
    // The engine answers something other than a count and writes nothing.
    const { host, updates, actions } = makeHost(record, [req], { onUpdate: () => ({}) });
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    expect(updates).toHaveLength(1);
    expect(record.amount).toBe(900);
    expect(outcome).toEqual({ status: 'unchanged', restored: [], skipped: [{ field: 'amount', reason: 'not_landed' }] });
    expect(JSON.parse(actions[0].restore_outcome)).toEqual({ amount: 'not_landed' });
  });

  for (const [title, prior, opening, live] of [
    ['a JSON value alone', { tags: ['a'] }, { tags: ['b'] }, { tags: ['b'] }],
    ['a JSON value beside a guarded number', { amount: 500, tags: ['a'] }, { amount: 900, tags: ['b'] }, { amount: 900, tags: ['b'] }],
  ] as const) {
    it(`#40399 on a record with no updated_at, a write of ${title} is never issued unguarded: refused, nothing written`, async () => {
      const record: Record<string, any> = { id: 'x1', ...structuredClone(live) };
      const req = {
        id: 'r1', object_name: OBJECT, record_id: 'x1', created_at: '2026-12-11T00:00:01Z', status: 'rejected',
        prior_values_json: held(prior as Record<string, unknown>, opening as Record<string, unknown>),
      };
      const { host, updates, actions } = makeHost(record, [req]);
      const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
      expect(updates).toHaveLength(0);
      expect(record).toEqual({ id: 'x1', ...live });
      expect(outcome?.status).toBe('refused');
      expect(outcome?.restored).toEqual([]);
      expect(typeof outcome?.refusal).toBe('string');
      expect(actions).toHaveLength(1);
    });
  }

  it('#40399 on a record with no updated_at, a write of primitive values is conditional on each value as read', async () => {
    const record: Record<string, any> = { id: 'x1', amount: 900, note: null };
    const req = {
      id: 'r1', object_name: OBJECT, record_id: 'x1', created_at: '2026-12-11T00:00:01Z', status: 'rejected',
      prior_values_json: held({ amount: 500, note: 'n0' }, { amount: 900, note: null }),
    };
    const { host, updates } = makeHost(record, [req]);
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    expect(updates[0].where).toEqual({ id: 'x1', amount: 900, note: null });
    expect(outcome).toEqual({ status: 'restored', restored: ['amount', 'note'], skipped: [] });
  });

  it('#40399 a refusal that names its rule as constraint.rule: the trail holds the fixed sentence and the rule\'s name', async () => {
    const record: Record<string, any> = { id: 'x1', amount: 900, updated_at: 't1' };
    const req = { id: 'r1', object_name: OBJECT, record_id: 'x1', created_at: '2026-12-11T00:00:01Z', status: 'rejected', prior_values_json: held({ amount: 500 }, { amount: 900 }) };
    const unevaluable = Object.assign(new Error("Validation rule 'amount_cap' could not be evaluated"), {
      fields: [{ field: 'amount', code: 'rule_violation', constraint: { rule: 'amount_cap', reason: 'unevaluable' } }],
    });
    const { host, actions } = makeHost(record, [req], { onUpdate: () => { throw unevaluable; } });
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    expect(outcome?.refusal).toBe(unevaluable.message);
    expect(actions[0].comment).toBe("The values before submission were not put back: the write was refused by rule 'amount_cap'.");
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

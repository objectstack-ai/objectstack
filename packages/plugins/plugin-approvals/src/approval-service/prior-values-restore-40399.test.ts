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
import {
  restorePriorValues,
  restoreRefusalCause,
  restoreRefusalCauseOfNote,
  restoreRefusedNoteText,
  restoreRefusedRuleOfNote,
  RESTORE_PLATFORM_REFUSALS,
  type PriorValuesRestoreHost,
  type RestoreRefusalCause,
} from './prior-values-restore.js';
import { noticeRefusedRestore } from './restore-refused-notice.js';
import { canonicalFieldValue, fieldTypesOf, sameFieldValue } from './stored-value-equality.js';
import { carriedPriorValues, heldReadingsAtSendBack } from './held-readings-store.js';
import { approvalActivityRow, localizeApprovalActivityRow } from '../approval-activity-feed.js';
import { interpolate } from '../approval-notification-text.js';
import { approvalMessages } from '../translations/messages.js';
import type { ReaderLabels } from '../reader-locale-labels.js';
import { assertEngineUpdateDispatch, type EngineUpdateDispatchInput } from '@objectstack/metadata-core';

const OBJECT = 'fin_expense';
const SYS = { isSystem: true } as any;
const SCHEMA = { name: OBJECT, fields: { amount: { type: 'currency' }, category: { type: 'select' }, note: { type: 'textarea' }, tags: { type: 'json' },
  weight: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit' } }, tare: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit' } }, unit: { type: 'text' },
  price: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'money' } }, money: { type: 'text' },
} };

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

// ── PR 3 of #40399 ─────────────────────────────────────────────────────────────

/** A stored request of `OBJECT` on record `x1`. */
const requestOf = (over: Record<string, unknown>): Record<string, any> => ({
  id: 'r1', object_name: OBJECT, record_id: 'x1', created_at: '2026-12-11T00:00:01Z', status: 'rejected', ...over,
});

/** The administrators' notice as sent, for `outcome`. */
async function noticeFor(outcome: any): Promise<{ title: string; body: string; bodyKey?: string } | undefined> {
  const sent: any[] = [];
  const host = {
    holders: { organizationAdministrators: async () => ({ ids: ['admin1'] }) },
    notifier: { notify: async (n: any) => { sent.push(n); } },
  } as any;
  await noticeRefusedRestore(host, requestOf({ organization_id: 'org1' }), outcome);
  if (!sent[0]) return undefined;
  const text = sent[0].text({ object: 'Expense', record: 'EXP-1' });
  return { title: text.title, body: text.body, bodyKey: text.keyedText?.bodyKey };
}

describe('#40399 N1: each cause of a refused restore has its own sentence', () => {
  const restoreOf = async (record: Record<string, any> | null, opts: { onUpdate?: (n: number) => unknown; prior?: any; opening?: any } = {}) => {
    const req = requestOf({ prior_values_json: held(opts.prior ?? { amount: 500 }, opts.opening ?? { amount: 900 }) });
    const { host, actions } = makeHost(record ?? { id: 'other' }, [req], { onUpdate: opts.onUpdate });
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    return { outcome, row: actions[0] };
  };

  it('the record could not be read: the platform\'s sentence, on the answer and on the trail', async () => {
    const { outcome, row } = await restoreOf(null);
    expect(outcome).toMatchObject({ status: 'refused', refusal: RESTORE_PLATFORM_REFUSALS.unreadable });
    expect(row.comment).toBe('The values before submission were not put back: the record could not be read.');
    expect(restoreRefusalCauseOfNote(row.comment)).toBe('unreadable');
  });

  it('the record kept changing through three attempts: its own sentence', async () => {
    const { outcome, row } = await restoreOf({ id: 'x1', amount: 900, updated_at: 't1' }, { onUpdate: () => 0 });
    expect(outcome).toMatchObject({ status: 'refused', refusal: RESTORE_PLATFORM_REFUSALS.kept_changing });
    expect(row.comment).toBe('The values before submission were not put back: the record kept changing through three attempts.');
    expect(restoreRefusalCauseOfNote(row.comment)).toBe('kept_changing');
  });

  it('a write no condition can name: its own sentence', async () => {
    const { outcome, row } = await restoreOf({ id: 'x1', tags: ['b'] }, { prior: { tags: ['a'] }, opening: { tags: ['b'] } });
    expect(outcome).toMatchObject({ status: 'refused', refusal: RESTORE_PLATFORM_REFUSALS.unguarded });
    expect(restoreRefusalCauseOfNote(row.comment)).toBe('unguarded');
  });

  it('a rule of the app: the rule\'s own message on the answer, the app\'s sentence on the trail', async () => {
    const { outcome, row } = await restoreOf({ id: 'x1', amount: 900, updated_at: 't1' }, {
      onUpdate: () => { throw new Error('Amount may not go down'); },
    });
    expect(outcome).toMatchObject({ status: 'refused', refusal: 'Amount may not go down' });
    expect(row.comment).toBe('The values before submission were not put back: the write was refused.');
    expect(restoreRefusalCauseOfNote(row.comment)).toBe('app');
    expect(restoreRefusalCause(outcome?.refusal)).toBe('app');
  });

  it('the rule an app refusal names reads back off the sentence that names it, and off no other', () => {
    for (const rule of ['lock_amount', "o'brien_rule", 'rule by rule \'x\'']) {
      const note = restoreRefusedNoteText({ constraint: { rule } });
      expect(restoreRefusalCauseOfNote(note)).toBe('app');
      expect(restoreRefusedRuleOfNote(note)).toBe(rule);
    }
    // A field's constraint names it too, as restoreRefusedNoteText reads it.
    expect(restoreRefusedRuleOfNote(restoreRefusedNoteText({ fields: [{ constraint: { rule: 'min_amount' } }] }))).toBe('min_amount');
    expect(restoreRefusedRuleOfNote(restoreRefusedNoteText(new Error('Amount may not go down')))).toBeUndefined();
    for (const cause of ['unreadable', 'kept_changing', 'unguarded'] as const) {
      expect(restoreRefusedRuleOfNote(restoreRefusedNoteText(undefined, cause))).toBeUndefined();
    }
    for (const other of [undefined, null, '', 'by rule \'x\'.', 42]) expect(restoreRefusedRuleOfNote(other)).toBeUndefined();
  });

  it('the administrators\' notice: four causes, four bodies, in English and in Chinese; only the app\'s blames a rule or a hook', async () => {
    const refusals = [RESTORE_PLATFORM_REFUSALS.unreadable, RESTORE_PLATFORM_REFUSALS.kept_changing, RESTORE_PLATFORM_REFUSALS.unguarded, 'Amount may not go down'];
    const notices = await Promise.all(refusals.map((refusal) => noticeFor({ status: 'refused', restored: [], skipped: [], refusal })));
    const keys = notices.map((n) => n?.bodyKey);
    expect(keys).toEqual([
      'messages.approvalRestoreRefusedUnreadableBody',
      'messages.approvalRestoreRefusedKeptChangingBody',
      'messages.approvalRestoreRefusedUnguardedBody',
      'messages.approvalRestoreRefusedBody',
    ]);
    for (const n of notices.slice(0, 3)) {
      expect(n!.body).toContain('Expense EXP-1 was not put back');
      expect(n!.body).toContain('No rule or hook of the app is involved.');
    }
    expect(notices[3]!.body).toContain('a rule or hook of the app refused the write: Amount may not go down');
    const zh = keys.map((k) => approvalMessages['zh-CN'][k!.slice('messages.'.length) as keyof (typeof approvalMessages)['zh-CN']]);
    expect(new Set(zh).size).toBe(4);
    for (const line of zh.slice(0, 3)) expect(line).toContain('与应用的规则或钩子无关');
    expect(zh[3]).toContain('应用自己的规则或钩子拒绝了这次写入');
  });
});

describe('#40399 N2: order is set aside only on a multi-value field', () => {
  it('a json or text list that differs only in order is a different value; a multi-select\'s is the same', () => {
    expect(sameFieldValue('json', ['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameFieldValue('text', '["a","b"]', '["b","a"]')).toBe(false);
    expect(sameFieldValue('multiselect', ['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameFieldValue({ type: 'lookup', multiple: true }, ['u1', 'u2'], '["u2","u1"]')).toBe(true);
    expect(sameFieldValue({ type: 'lookup', multiple: false }, ['u1', 'u2'], ['u2', 'u1'])).toBe(false);
    expect(canonicalFieldValue('json', ['b', 'a'])).toEqual(['b', 'a']);
  });

  it('fieldTypesOf reads `multiple` beside the type', () => {
    const engine = { getSchema: () => ({ fields: { owners: { type: 'lookup', multiple: true }, tags: { type: 'json' } } }) };
    expect(fieldTypesOf(engine, 'any')).toEqual({ owners: { type: 'lookup', multiple: true }, tags: { type: 'json', multiple: false } });
  });

  it('a json value that differs from its prior value only in order is put back, not counted as already there', async () => {
    const record: Record<string, any> = { id: 'x1', tags: ['b', 'a'], updated_at: 't1' };
    const req = requestOf({ prior_values_json: held({ tags: ['a', 'b'] }, { tags: ['b', 'a'] }) });
    const { host, updates } = makeHost(record, [req]);
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    expect(updates).toHaveLength(1);
    expect(updates[0].data).toEqual({ tags: ['a', 'b'] });
    expect(record.tags).toEqual(['a', 'b']);
    expect(outcome).toEqual({ status: 'restored', restored: ['tags'], skipped: [] });
  });
});

describe('#40399 N4: where side-by-side revise windows overlap, the earliest reading by time wins', () => {
  // Step B's request opened first and step A's second; A was sent back first
  // (09:00, `amount: 600`) and B second (10:00, `amount: 700`). Each window
  // joined `amount`, which the triggering save did not change, from its own
  // send-back reading. Opened order says B's 700; reading time says A's 600.
  const windowRow = (readAt: string, amount: number) => JSON.stringify({
    prior_values: { note: 'n1', amount },
    opening_reading: {},
    send_back_reading: { note: 'n2', amount },
    send_back_read_at: readAt,
  });
  const rows = [
    requestOf({ id: 'b1', created_at: '2026-12-11T08:00:01Z', status: 'returned', prior_values_json: windowRow('2026-12-11T10:00:00Z', 700) }),
    requestOf({ id: 'a1', created_at: '2026-12-11T08:00:02Z', status: 'returned', prior_values_json: windowRow('2026-12-11T09:00:00Z', 600) }),
  ];

  it('the carry keeps the reading taken first, whichever request opened first', () => {
    expect(carriedPriorValues(rows)).toEqual({ carried: { note: 'n1', amount: 600 } });
  });

  it('a reject of a later round puts back the earliest reading', async () => {
    const record: Record<string, any> = { id: 'x1', note: 'n3', amount: 950, updated_at: 't1' };
    const later = requestOf({ id: 'a2', created_at: '2026-12-11T11:00:00Z', prior_values_json: held({ note: 'n1', amount: 600 }, { note: 'n3', amount: 950 }) });
    const { host, updates } = makeHost(record, [...rows, later]);
    await restorePriorValues(host, { request: later, movedTest: true, actorId: 'u2' });
    expect(updates[0].data).toEqual({ note: 'n1', amount: 600 });
  });

  it('where a reading\'s time is not recorded, the request that opened first keeps its value', () => {
    const untimed = rows.map((r) => ({ ...r, prior_values_json: JSON.stringify({ ...JSON.parse(r.prior_values_json as string), send_back_read_at: undefined }) }));
    expect(carriedPriorValues(untimed)).toEqual({ carried: { note: 'n1', amount: 700 } });
  });

  it('a send-back stamps when its reading was taken', async () => {
    const engine = { getSchema: () => undefined, find: async () => [{ id: 'x1', amount: 1 }] } as any;
    const col = await heldReadingsAtSendBack(engine, requestOf({ prior_values_json: held({ amount: 0 }, {}) }), null);
    const parsed = JSON.parse(col!);
    expect(parsed.send_back_reading).toEqual({ amount: 1 });
    expect(Number.isFinite(Date.parse(parsed.send_back_read_at))).toBe(true);
  });
});

describe('#46056 a number and its unit go back together or stay together', () => {
  /** A save from 500 to 600 gram; the flow wrote it as 0.6 kilogram before the request opened. */
  const SAVED = { weight: 600, tare: 20, unit: 'GRM' };
  const FLOW_WROTE = { weight: 0.6, tare: 0.02, unit: 'KGM' };
  const restoreOf = async (over: {
    live?: Record<string, unknown>; set?: Record<string, unknown>; opening?: Record<string, unknown>; saved?: Record<string, unknown>;
    names?: string[] | null; sentBackOn?: Record<string, unknown>; closed?: Record<string, string[]>; onUpdate?: (n: number) => unknown;
  } = {}) => {
    const record: Record<string, any> = { id: 'x1', updated_at: 't1', ...(over.live ?? FLOW_WROTE) };
    const req = requestOf({
      payload_json: JSON.stringify({ id: 'x1', ...(over.saved ?? SAVED) }),
      prior_values_json: JSON.stringify({
        prior_values: over.set ?? { weight: 500 }, opening_reading: over.opening ?? FLOW_WROTE,
        ...(over.names === null ? {} : { prior_values_from_send_back: over.names ?? [] }),
        ...(over.sentBackOn ? { send_back_reading: over.sentBackOn, send_back_read_at: '2026-12-11T00:00:02Z' } : {}),
      }),
    });
    const { host, updates, actions } = makeHost(record, [req], { closed: over.closed, onUpdate: over.onUpdate });
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    const { id: _id, updated_at: _at, ...values } = record;
    return { values, updates, outcome, fields: JSON.parse(actions[0]?.restore_outcome ?? '{}') };
  };

  it('puts back the number, its unit, and the other number in that unit, in one write', async () => {
    const { values, updates, fields } = await restoreOf();
    expect(updates.map((u) => u.data)).toEqual([{ weight: 500, tare: 20, unit: 'GRM' }]);
    expect(values).toEqual({ weight: 500, tare: 20, unit: 'GRM' });
    expect(fields).toEqual({ weight: 'restored', tare: 'restored', unit: 'restored' });
  });

  it('puts back an amount with its currency', async () => {
    const { values } = await restoreOf({
      live: { price: 90, money: 'EUR' }, opening: { price: 90, money: 'EUR' }, saved: { price: 120, money: 'USD' }, set: { price: 100 },
    });
    expect(values).toEqual({ price: 100, money: 'USD' });
  });

  it.each(['ERR_EXCHANGE_RATE_MISSING', 'ERR_HOME_CURRENCY_UNSET', 'ERR_CURRENCY_CODE_REQUIRED'])('leaves an amount and its currency where the engine refuses them, and puts the note back: %s', async (code) => {
    const live = { price: 90, money: 'EUR', note: 'new' };
    const { values, fields } = await restoreOf({
      live, opening: live, saved: { price: 120, money: 'USD', note: 'new' }, set: { price: 100, note: 'old' },
      onUpdate: (n) => { if (n === 1) throw Object.assign(new Error('refused'), { code, object: OBJECT, field: 'price' }); return undefined; },
    });
    expect(values).toEqual({ ...live, note: 'old' });
    expect(fields).toEqual({ price: 'closed_value', money: 'closed_value', note: 'restored' });
  });

  it('puts back the number alone where its unit did not change', async () => {
    const { updates, fields } = await restoreOf({ live: SAVED, opening: SAVED });
    expect(updates.map((u) => u.data)).toEqual([{ weight: 500 }]);
    expect(fields).toEqual({ weight: 'restored' });
  });

  it('writes neither where a rule on the unit refuses the write', async () => {
    const { values, updates, outcome, fields } = await restoreOf({ onUpdate: () => { throw new Error('the unit may not go back'); } });
    expect(updates).toHaveLength(1);
    expect(values).toEqual(FLOW_WROTE);
    expect(outcome).toEqual({ status: 'refused', restored: [], skipped: [], refusal: 'the unit may not go back' });
    expect(fields).toEqual({});
  });

  it.each<[half: string, closed: Record<string, string[]>]>([['the unit', { unit: ['GRM'] }], ['the number', { weight: ['500'] }]])('writes neither where the prior value of %s is closed', async (_half, closed) => {
    const { values, updates, fields } = await restoreOf({ closed });
    expect(updates).toEqual([]);
    expect(values).toEqual(FLOW_WROTE);
    expect(fields).toEqual({ weight: 'closed_value', tare: 'closed_value', unit: 'closed_value' });
  });

  it('writes the other half where one holds its prior value already, and counts both as put back', async () => {
    const wrote = { weight: 500, tare: 20, unit: 'KGM' };
    const { values, updates, fields } = await restoreOf({ live: wrote, opening: wrote });
    expect(updates.map((u) => u.data)).toEqual([{ unit: 'GRM' }]);
    expect(values).toEqual({ weight: 500, tare: 20, unit: 'GRM' });
    expect(fields).toEqual({ weight: 'restored', unit: 'restored' });
  });

  it.each<[what: string, live: Record<string, unknown>]>([
    ['the unit alone', { ...FLOW_WROTE, unit: 'TNE' }],
    ['the number alone', { ...FLOW_WROTE, weight: 0.7 }],
    ['the number alone, to its prior value', { ...FLOW_WROTE, weight: 500 }],
  ])('leaves both where somebody else changed %s since the request opened', async (_what, live) => {
    const { values, updates, fields } = await restoreOf({ live });
    expect(updates).toEqual([]);
    expect(values).toEqual(live);
    expect(new Set(Object.values(fields))).toEqual(new Set(['moved']));
  });

  it('puts a field first changed in a revise window back to before the save, not to what the send-back read', async () => {
    const { values } = await restoreOf({
      live: { weight: 500, unit: 'GRM', note: 'revised' }, opening: { weight: 500, unit: 'GRM', note: 'revised' }, saved: { weight: 600, unit: 'GRM', note: 'before' },
      set: { weight: 500, note: 'by the flow' }, names: ['note'], sentBackOn: { weight: 600, unit: 'GRM', note: 'by the flow' },
    });
    expect(values).toEqual({ weight: 500, unit: 'GRM', note: 'before' });
  });

  it('leaves a number and its unit where an older request does not say which of two units the number was in', async () => {
    const live = { weight: 0.7, unit: 'KGM', note: 'revised' };
    const { values, fields } = await restoreOf({
      set: { weight: 0.6, note: 'by the flow' }, names: null, sentBackOn: { ...FLOW_WROTE, note: 'by the flow' },
      live, opening: live, saved: { ...SAVED, note: 'before' },
    });
    expect(values).toEqual({ ...live, note: 'by the flow' });
    expect(fields).toEqual({ weight: 'moved', note: 'restored' });
  });

  it('puts the number of such a request back as held where its unit never changed', async () => {
    const { values } = await restoreOf({
      set: { weight: 600 }, names: null, sentBackOn: SAVED, live: { ...SAVED, weight: 700 }, opening: { ...SAVED, weight: 700 },
    });
    expect(values).toEqual({ ...SAVED, weight: 600 });
  });

  it('leaves the whole group where somebody set another number of it to its old value after it was converted', async () => {
    const live = { ...FLOW_WROTE, tare: 20 };
    const { values, updates, fields } = await restoreOf({ live });
    expect(updates).toEqual([]);
    expect(values).toEqual(live);
    expect(fields).toEqual({ weight: 'moved', tare: 'moved', unit: 'moved' });
  });

  it('puts another number back to the last value read of it in the unit that goes back', async () => {
    // Somebody set the tare to 30 gram before the send-back; the submitter converted everything in the window.
    const { values } = await restoreOf({
      set: { weight: 500, tare: 30, unit: 'GRM' }, names: ['tare', 'unit'], sentBackOn: { weight: 600, tare: 30, unit: 'GRM' },
    });
    expect(values).toEqual({ weight: 500, tare: 30, unit: 'GRM' });
  });

  it('does not take the submitter\'s own revision for the value to go back to', async () => {
    // The flow had converted before the send-back, and the submitter wrote gram again with another tare.
    const revised = { weight: 650, tare: 25, unit: 'GRM' };
    const { values } = await restoreOf({ set: { weight: 500, tare: 0.02, unit: 'KGM' }, names: ['tare', 'unit'], sentBackOn: FLOW_WROTE, live: revised, opening: revised });
    expect(values).toEqual({ weight: 500, tare: 20, unit: 'GRM' });
  });

  it.each<[what: string, written: Record<string, unknown>, live: Record<string, unknown>]>([
    ['the number that is written', { weight: 500 }, SAVED],
    ['the number and the unit that are written', { weight: 500, unit: 'GRM' }, { weight: 0.6, tare: 20, unit: 'KGM' }],
  ])('names every number and the unit in the condition of a write on a record with no updated_at, beside %s', async (_what, written, live) => {
    const { updates } = await restoreOf({ live: { ...live, updated_at: null }, opening: live });
    expect(updates).toEqual([{ data: written, where: { id: 'x1', ...live } }]);
  });

  const lockedError = (...fields: string[]) => Object.assign(new Error('locked'), { code: 'ERR_READONLY_FIELD_REJECTED', fields });
  it('asks the lock with the write itself, and writes no half of a number whose unit is locked', async () => {
    SCHEMA.fields.unit = { type: 'text', readonlyWhen: 'record.note == "x"' } as any;
    try {
      const live = { ...FLOW_WROTE, note: 'new' };
      const { values, updates, fields } = await restoreOf({
        live, opening: live, saved: { ...SAVED, note: 'new' }, set: { weight: 500, note: 'old' }, onUpdate: (n) => { if (n === 1) throw lockedError('unit'); return undefined; },
      });
      expect(updates.map((u) => u.data)).toEqual([{ weight: 500, tare: 20, unit: 'GRM', note: 'old' }, { note: 'old' }]);
      expect(values).toEqual({ ...FLOW_WROTE, note: 'old' });
      expect(fields).toEqual({ weight: 'not_landed', tare: 'not_landed', unit: 'not_landed', note: 'restored' });
    } finally { SCHEMA.fields.unit = { type: 'text' }; }
  });

  it('pairs an older request that was never sent back', async () => {
    const { values } = await restoreOf({ names: null });
    expect(values).toEqual({ weight: 500, tare: 20, unit: 'GRM' });
  });
});

describe('#40399 N7: an empty set known before the read restores nothing, and reads nothing', () => {
  it('an unreadable record with an empty set, outside the revise window: no row, no answer, no notice', async () => {
    const req = requestOf({ prior_values_json: held({}, {}) });
    const { host, actions } = makeHost({ id: 'not-this-record' }, [req]);
    const reads: string[] = [];
    const find = host.engine.find.bind(host.engine);
    (host.engine as any).find = async (object: string, q: any) => { reads.push(object); return find(object, q); };
    const outcome = await restorePriorValues(host, { request: req, movedTest: true, actorId: null });
    expect(outcome).toBeUndefined();
    expect(actions).toHaveLength(0);
    expect(reads).not.toContain(OBJECT);
    expect(await noticeFor(outcome)).toBeUndefined();
  });
});

describe('#40399 R5: the activity entry of a restore', () => {
  const restoreRow = (over: Record<string, unknown>) => ({
    action: 'restore', object_name: OBJECT, record_id: 'x1', request_id: 'r1', actor_id: null,
    created_at: '2026-12-12T00:00:00.000Z', ...over,
  });
  const zhLabels: ReaderLabels = {
    flowLabel: () => undefined, stepLabel: () => undefined, groupLabel: () => undefined, objectLabel: () => undefined, fieldLabels: () => undefined, positionLabel: () => undefined, queueLabel: () => undefined,
    sentence: (key, params) => {
      const id = key.slice('messages.'.length) as keyof (typeof approvalMessages)['zh-CN'];
      const pack = approvalMessages['zh-CN'];
      return id in pack ? interpolate(pack[id], params) : undefined;
    },
  };
  const served = (row: Record<string, unknown> | null) => {
    const copy = { ...row! };
    localizeApprovalActivityRow(copy, zhLabels);
    return { en: row!.summary, zh: copy.summary, metadata: JSON.parse(String(row!.metadata)) };
  };
  const none = { name: null, avatarUrl: null };

  it('a restore that put a field back is drawn as restored', () => {
    const entry = served(approvalActivityRow(restoreRow({ restore_outcome: JSON.stringify({ amount: 'restored', note: 'moved' }) }), none));
    expect(entry.en).toBe('Restored to the values before submission');
    expect(entry.zh).toBe('已恢复为提交前的值');
  });

  it('an outcome that put back no field is NOT drawn as restored', () => {
    const entry = served(approvalActivityRow(restoreRow({ restore_outcome: JSON.stringify({ amount: 'moved', note: 'not_landed' }) }), none));
    expect(entry.en).toBe('No value was put back to before submission');
    expect(entry.zh).toBe('没有字段恢复为提交前的值');
    expect(entry.metadata).toMatchObject({ action: 'restore', variant: 'unchanged' });
    expect(entry.metadata).not.toHaveProperty('refused');
  });

  it('a refused entry says the values were not put back, with the platform\'s cause in its own line', () => {
    const app = served(approvalActivityRow(restoreRow({ comment: 'The values before submission were not put back: the write was refused.', restore_outcome: '{}' }), none));
    expect(app.en).toBe('The values before submission were not put back');
    expect(app.zh).toBe('未能恢复为提交前的值');
    expect(app.metadata).toMatchObject({ refused: true, variant: 'refused' });
    const unreadable = served(approvalActivityRow(restoreRow({ comment: 'The values before submission were not put back: the record could not be read.', restore_outcome: '{}' }), none));
    expect(unreadable.en).toBe('The values before submission were not put back: the record could not be read');
    expect(unreadable.zh).toBe('未能恢复为提交前的值：无法读取记录');
    expect(unreadable.metadata).toMatchObject({ refused: true, variant: 'refused_unreadable' });
  });

  it('an entry stored before the variant was recorded keeps its refused line on read', () => {
    const row = approvalActivityRow(restoreRow({ comment: 'The values before submission were not put back: the write was refused.' }), none)!;
    const metadata = JSON.parse(String(row.metadata));
    delete metadata.variant;
    const copy: Record<string, unknown> = { ...row, metadata: JSON.stringify(metadata) };
    localizeApprovalActivityRow(copy, zhLabels);
    expect(copy.summary).toBe('未能恢复为提交前的值');
  });
});

describe('a refused restore\'s stored sentence is a stored format: rows of any age read back their cause and rule', () => {
  // The ledger of every sentence a release may have stored as a refused
  // `restore` row's `comment`, written out in full, never built from the
  // module's constants. APPEND-ONLY: an entry is a row some database may
  // hold. A rewording of the writer fails the first test below; the way out
  // is a new entry beside the old one, never an edit of it, and the second
  // test then holds the readers to every older entry.
  const STORED_SENTENCES: ReadonlyArray<{ comment: string; cause: string; rule?: string }> = [
    { comment: 'The values before submission were not put back: the record could not be read.', cause: 'unreadable' },
    { comment: 'The values before submission were not put back: the record kept changing through three attempts.', cause: 'kept_changing' },
    {
      comment: 'The values before submission were not put back: the record has no updated_at stamp and a value to put back '
        + 'is one no condition can name, so it was not written unguarded.',
      cause: 'unguarded',
    },
    { comment: 'The values before submission were not put back: the write was refused.', cause: 'app' },
    { comment: "The values before submission were not put back: the write was refused by rule 'lock_amount'.", cause: 'app', rule: 'lock_amount' },
  ];
  const ledger = new Set(STORED_SENTENCES.map((s) => s.comment));

  it('every sentence the writer stores today is in the ledger, byte for byte', () => {
    // Each platform cause the module knows (a new one joins by itself), and the app's two shapes.
    const written = [
      ...Object.keys(RESTORE_PLATFORM_REFUSALS).map((cause) => restoreRefusedNoteText(undefined, cause as RestoreRefusalCause)),
      restoreRefusedNoteText(new Error('Amount may not go down')),
      restoreRefusedNoteText({ constraint: { rule: 'lock_amount' } }),
    ];
    for (const comment of written) expect(ledger.has(comment), `not in the stored-sentence ledger: ${comment}`).toBe(true);
  });

  it('every sentence in the ledger reads back the cause and the rule it was stored with', () => {
    for (const { comment, cause, rule } of STORED_SENTENCES) {
      expect(restoreRefusalCauseOfNote(comment), comment).toBe(cause);
      expect(restoreRefusedRuleOfNote(comment), comment).toBe(rule);
    }
  });
});

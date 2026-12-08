// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, D9] The passage arm of the approvals producer for the data
 * layer's one lock read (`record-lock-producer.ts`: `recordsHeldInPassage`,
 * `detailRowsHeldInPassage`).
 *
 * A passage is the time from a step's decision until the next request of the
 * approval opens on the record. No request is pending in it, so the pending
 * arm sees nothing; on an object that declares `closedStates` the producer
 * reads the request that carries the mark (`unjudged_since`) instead.
 *
 * ## What each pin holds
 *
 *  - a record whose latest request of the approval is a marked decision is
 *    held, `'record'`;
 *  - a `master_detail` line of such a master is held with it, `'master'`;
 *  - the hold lets go in the revise window: a later returned request of the
 *    same approval, not marked, is the approval's newer state;
 *  - the hold lets go while a later request is pending under a node that
 *    declares `lockRecord: false`: not marked, and not pending-locking;
 *  - controls: an approval marked abandoned holds nothing, and an object with
 *    no `closedStates` is never read for a passage;
 *  - a line whose masters declare no `closedStates` is not read again for a
 *    passage: its foreign keys are read once, by the pending arm.
 *
 * ## The rig
 *
 * A stand-in engine over in-memory rows: `getSchema` answers the declared
 * objects and `find` filters by the `where` shapes the producer's reads send
 * (equality, `$in`, `$null`), and `limit` after the filter. The real-engine rig for the pending arm is
 * `record-lock-one-read-37770.integration.test.ts`; this file holds the arm it
 * does not drive.
 */

import { describe, it, expect } from 'vitest';
import { approvalRecordLocks } from './record-lock-producer.js';
import { ABANDONED_SNAPSHOT_KEY } from './lifecycle-hooks.js';

const INVOICE = 'passage_invoice';
const LINE = 'passage_invoice_line';
const MEMO = 'passage_memo';
const MEMO_LINE = 'passage_memo_line';

const SCHEMAS: Record<string, any> = {
  [INVOICE]: {
    name: INVOICE,
    closedStates: { stage: ['done'] },
    fields: { id: { name: 'id', type: 'text' }, stage: { name: 'stage', type: 'select' } },
  },
  [LINE]: {
    name: LINE,
    fields: {
      id: { name: 'id', type: 'text' },
      invoice: { name: 'invoice', type: 'master_detail', reference: INVOICE },
    },
  },
  [MEMO]: { name: MEMO, fields: { id: { name: 'id', type: 'text' } } },
  [MEMO_LINE]: {
    name: MEMO_LINE,
    fields: {
      id: { name: 'id', type: 'text' },
      memo: { name: 'memo', type: 'master_detail', reference: MEMO },
    },
  },
};

function matches(row: Record<string, unknown>, where: Record<string, unknown> | undefined): boolean {
  for (const [key, cond] of Object.entries(where ?? {})) {
    // The producer's reads send no combinator; refuse one rather than read it as a field.
    if (key.startsWith('$')) throw new Error(`stand-in engine: combinator ${key} is not implemented`);
    const value = row[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      const c = cond as Record<string, unknown>;
      if ('$in' in c && !(c.$in as unknown[]).map(String).includes(String(value))) return false;
      if ('$null' in c && (value === null || value === undefined) !== c.$null) return false;
    } else if (String(value) !== String(cond)) {
      return false;
    }
  }
  return true;
}

/** The stand-in engine; `reads` records which objects were read. */
function engineOver(tables: Record<string, Array<Record<string, unknown>>>) {
  const reads: string[] = [];
  const engine = {
    getSchema: (name: string) => SCHEMAS[name],
    find: async (object: string, opts: { where?: Record<string, unknown>; limit?: number } = {}) => {
      reads.push(object);
      const rows = (tables[object] ?? []).filter((row) => matches(row, opts.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
  };
  return { engine: engine as any, reads };
}

const ROOT = 'run_root_1';

/** A decided request of the approval that carries the mark. */
function marked(object: string, recordId: string, createdAt: string, extra: Record<string, unknown> = {}) {
  return {
    id: `req_marked_${recordId}`,
    object_name: object,
    record_id: recordId,
    status: 'approved',
    root_run_id: ROOT,
    created_at: createdAt,
    unjudged_since: createdAt,
    node_config_json: JSON.stringify({ lockRecord: true }),
    ...extra,
  };
}

/** A later request of the same approval on the record, not marked. */
function later(object: string, recordId: string, status: 'returned' | 'pending', lockRecord: boolean) {
  return {
    id: `req_later_${recordId}`,
    object_name: object,
    record_id: recordId,
    status,
    root_run_id: ROOT,
    created_at: '2026-12-07T10:05:00.000Z',
    unjudged_since: null,
    node_config_json: JSON.stringify({ lockRecord }),
  };
}

const T0 = '2026-12-07T10:00:00.000Z';

describe('approvals producer — the passage arm', () => {
  it('holds a record whose latest request of the approval is a marked decision', async () => {
    const { engine } = engineOver({ sys_approval_request: [marked(INVOICE, 'inv_1', T0)] });
    const locks = await approvalRecordLocks(engine, INVOICE, ['inv_1', 'inv_2']);
    expect([...locks]).toEqual([['inv_1', 'record']]);
  });

  it('holds a master_detail line of a master in passage, as `master`', async () => {
    const { engine } = engineOver({
      sys_approval_request: [marked(INVOICE, 'inv_1', T0)],
      [LINE]: [
        { id: 'line_1', invoice: 'inv_1' },
        { id: 'line_2', invoice: 'inv_2' },
      ],
    });
    const locks = await approvalRecordLocks(engine, LINE, ['line_1', 'line_2']);
    expect([...locks]).toEqual([['line_1', 'master']]);
  });

  it('lets go in the revise window: a later returned request is the newer state', async () => {
    const { engine } = engineOver({
      sys_approval_request: [marked(INVOICE, 'inv_1', T0), later(INVOICE, 'inv_1', 'returned', true)],
      [LINE]: [{ id: 'line_1', invoice: 'inv_1' }],
    });
    expect([...(await approvalRecordLocks(engine, INVOICE, ['inv_1']))]).toEqual([]);
    expect([...(await approvalRecordLocks(engine, LINE, ['line_1']))]).toEqual([]);
  });

  it('lets go while a later request is pending under a `lockRecord: false` node', async () => {
    const { engine } = engineOver({
      sys_approval_request: [marked(INVOICE, 'inv_1', T0), later(INVOICE, 'inv_1', 'pending', false)],
      [LINE]: [{ id: 'line_1', invoice: 'inv_1' }],
    });
    expect([...(await approvalRecordLocks(engine, INVOICE, ['inv_1']))]).toEqual([]);
    expect([...(await approvalRecordLocks(engine, LINE, ['line_1']))]).toEqual([]);
  });

  it('control: the same later request under a locking node holds by the pending arm', async () => {
    const { engine } = engineOver({
      sys_approval_request: [marked(INVOICE, 'inv_1', T0), later(INVOICE, 'inv_1', 'pending', true)],
    });
    expect([...(await approvalRecordLocks(engine, INVOICE, ['inv_1']))]).toEqual([['inv_1', 'record']]);
  });

  it('control: an approval marked abandoned holds nothing', async () => {
    const abandoned = marked(INVOICE, 'inv_1', T0, {
      node_config_json: JSON.stringify({ lockRecord: true, [ABANDONED_SNAPSHOT_KEY]: T0 }),
    });
    const { engine } = engineOver({ sys_approval_request: [abandoned] });
    expect([...(await approvalRecordLocks(engine, INVOICE, ['inv_1']))]).toEqual([]);
  });

  it('control: an object with no closedStates is never read for a passage', async () => {
    const { engine } = engineOver({ sys_approval_request: [marked(MEMO, 'memo_1', T0)] });
    expect([...(await approvalRecordLocks(engine, MEMO, ['memo_1']))]).toEqual([]);
  });

  it('reads a line under a master with no closedStates once, for the pending arm only', async () => {
    const { engine, reads } = engineOver({
      sys_approval_request: [marked(MEMO, 'memo_1', T0)],
      [MEMO_LINE]: [{ id: 'ml_1', memo: 'memo_1' }],
    });
    expect([...(await approvalRecordLocks(engine, MEMO_LINE, ['ml_1']))]).toEqual([]);
    expect(reads.filter((o) => o === MEMO_LINE)).toHaveLength(1);
  });
});

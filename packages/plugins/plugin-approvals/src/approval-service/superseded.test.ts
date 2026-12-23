// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rule behind `viewer.superseded` and `assertLatestForRun`, read by read:
 * what one list call costs (#41042), and which newer request on the run
 * supersedes a returned one (#42184, #42873). The rule through the real service and
 * automation engine is pinned in `approval-revise.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { SysApprovalAction } from '../sys-approval-action.object.js';
import { SysApprovalRequest } from '../sys-approval-request.object.js';
import { RUN_READS_AT_ONCE, newestRequestByRun, supersededIds, supersededReturnedIds } from './superseded.js';

/** A `find`-only reader over `tables` that counts reads in flight (the module calls nothing else). */
function countingReader(tables: Record<string, any[]>) {
  let inFlight = 0;
  let peak = 0;
  const asked: Array<{ object: string; opts: any }> = [];
  return {
    asked,
    peak: () => peak,
    async find(object: string, opts: any) {
      const where = Object.entries(opts?.where ?? {});
      if (!where.length || where.some(([key, v]) => key.startsWith('$') || typeof v !== 'string')) {
        throw new Error(`unsupported where ${JSON.stringify(opts?.where)}`);
      }
      asked.push({ object, opts });
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight -= 1;
      let rows = (tables[object] ?? []).filter((row) => where.every(([key, v]) => row[key] === v));
      for (const { field, order } of [...(opts.orderBy ?? [])].reverse()) {
        const dir = order === 'desc' ? -1 : 1;
        rows = [...rows].sort((a, b) => (a[field] < b[field] ? -dir : a[field] > b[field] ? dir : 0));
      }
      return rows.slice(0, opts.limit);
    },
  };
}

const at = (second: number) => `2026-12-01T00:00:${String(second).padStart(2, '0')}.000Z`;
const request = (id: string, node: string | null, second: number, status = 'returned', run = 'run_1') =>
  ({ id, flow_run_id: run, flow_node_id: node, created_at: at(second), status });
const resubmit = (requestId: string, second: number) =>
  ({ id: `act_${requestId}_${second}`, request_id: requestId, action: 'resubmit', created_at: at(second) });
/** The `recall` row of a closed request: `actor` null where the platform closed it. */
const recall = (requestId: string, actor: string | null) =>
  ({ id: `act_${requestId}_recall`, request_id: requestId, action: 'recall', actor_id: actor, created_at: at(9) });

describe('newestRequestByRun (#41042)', () => {
  it('reads each distinct run once, limit 1, projected, and never more than RUN_READS_AT_ONCE at a time', async () => {
    const runs = Array.from({ length: 30 }, (_, i) => `run_${i}`);
    const reader = countingReader({
      sys_approval_request: runs.flatMap((run) => [
        request(`${run}_1`, 'a', 1, 'returned', run), request(`${run}_2`, 'a', 2, 'pending', run),
      ]),
    });
    // Duplicates and an empty id cost nothing extra.
    const newest = await newestRequestByRun(reader as any, [...runs, runs[0], '']);

    expect(reader.asked).toHaveLength(30);
    expect(reader.peak()).toBeGreaterThan(1);
    expect(reader.peak()).toBeLessThanOrEqual(RUN_READS_AT_ONCE);
    for (const { opts } of reader.asked) {
      expect(opts.limit).toBe(1);
      expect(opts.fields).toEqual(['id', 'flow_run_id', 'flow_node_id', 'status', 'created_at']);
      expect(opts.orderBy).toEqual([{ field: 'created_at', order: 'desc' }, { field: 'id', order: 'desc' }]);
    }
    expect(newest.size).toBe(30);
    expect(newest.get('run_7')?.id).toBe('run_7_2');
  });

  it('two requests stamped the same instant read in one order, whichever was stored first', async () => {
    const [lo, hi] = [request('req_a', 'a', 1), request('req_b', 'a', 1)];
    for (const stored of [[lo, hi], [hi, lo]]) {
      const newest = await newestRequestByRun(countingReader({ sys_approval_request: stored }) as any, ['run_1']);
      expect(newest.get('run_1')?.id).toBe('req_b');
    }
  });

  it('the objects declare the indexes the reads seek by', () => {
    const indexed = (object: any) => (object.indexes ?? []).map((i: any) => i.fields.join(','));
    expect(indexed(SysApprovalRequest)).toContain('flow_run_id,created_at');
    expect(indexed(SysApprovalAction)).toContain('request_id,created_at');
  });
});

describe('which newer request supersedes a returned one (#42184, #42873)', () => {
  const cases: Array<[string, any[], any[], boolean, number]> = [
    ['nothing newer', [], [], false, 1],
    ['a sibling on another node, no resubmit', [request('b', 'other', 3, 'recalled')], [], false, 3],
    ['the next round, same node', [request('r2', 'step', 3, 'pending')], [resubmit('r1', 2)], true, 1],
    ['a newer request on the node with no resubmit recorded', [request('r2', 'step', 3, 'pending')], [], true, 1],
    ['a later node after the resubmit', [request('n', 'other', 3, 'pending')], [resubmit('r1', 2)], true, 2],
    ['a later node stamped with the resubmit', [request('n', 'other', 2, 'pending')], [resubmit('r1', 2)], true, 2],
    ['a sibling from before a resubmit that opened nothing', [request('b', 'other', 2, 'recalled')], [resubmit('r1', 3)], false, 3],
    ['a later node past an unrecorded round of the node',
      [request('r2', 'step', 2, 'approved'), request('n', 'other', 3, 'pending')], [], true, 3],
    ['a newer request that names no node', [request('x', null, 3, 'pending')], [], true, 1],
    // A second branch reached the same step while the run stood in the window.
    ['a request on the node closed by nobody, no resubmit', [request('v', 'step', 3, 'recalled')], [recall('v', null)], false, 4],
    ['two of them', [request('v', 'step', 3, 'recalled'), request('w', 'step', 4, 'recalled')],
      [recall('v', null), recall('w', null)], false, 5],
    ['one of them from before a resubmit that opened nothing', [request('v', 'step', 2, 'recalled')],
      [recall('v', null), resubmit('r1', 3)], false, 4],
    ['one of them over an unrecorded round of the node',
      [request('r2', 'step', 2, 'approved'), request('v', 'step', 3, 'recalled')], [recall('v', null)], true, 4],
    ['the next round, closed by nobody when its run ended', [request('r2', 'step', 3, 'recalled')],
      [resubmit('r1', 2), recall('r2', null)], true, 2],
    ['an unrecorded round its submitter recalled', [request('r2', 'step', 3, 'recalled')], [recall('r2', 'submitter')], true, 4],
    ['a recalled request on the node that says not who closed it', [request('r2', 'step', 3, 'recalled')], [], true, 4],
  ];

  it.each(cases)('%s', async (_name, others, actions, superseded, reads) => {
    const r1 = request('r1', 'step', 1);
    const reader = countingReader({ sys_approval_request: [r1, ...others], sys_approval_action: actions });
    expect((await supersededIds(reader as any, [r1])).has('r1')).toBe(superseded);
    expect(reader.asked).toHaveLength(reads);
    // One row each, but for the requests of the one step, which are bounded.
    for (const { opts } of reader.asked) expect(opts.limit).toBe(opts.where.flow_node_id ? 100 : 1);
  });

  it('a request of another status is superseded by any newer one, and the served leaf never asks about it', async () => {
    const done = request('r1', 'step', 1, 'approved');
    const reader = countingReader({ sys_approval_request: [done, request('n', 'other', 2, 'pending')] });
    expect([...await supersededIds(reader as any, [done])]).toEqual(['r1']);
    reader.asked.length = 0;
    expect([...await supersededReturnedIds(reader as any, [done])]).toEqual([]);
    expect(reader.asked).toHaveLength(0);
  });

  it('a page of returned requests keeps its follow-up reads within RUN_READS_AT_ONCE', async () => {
    const page = Array.from({ length: 30 }, (_, i) => request(`r${i}`, 'step', 1, 'returned', `run_${i}`));
    const reader = countingReader({
      sys_approval_request: page.flatMap((r) => [r, request(`${r.id}_b`, 'other', 2, 'recalled', r.flow_run_id)]),
    });
    expect((await supersededReturnedIds(reader as any, page)).size).toBe(0);
    expect(reader.asked).toHaveLength(90);
    expect(reader.peak()).toBeLessThanOrEqual(RUN_READS_AT_ONCE);
  });
});

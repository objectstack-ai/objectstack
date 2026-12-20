// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41042 — the newest-request-per-run read behind `viewer.superseded` and
 * `assertLatestForRun`: what one list call costs. The rule itself is pinned
 * through the real service in `approval-revise.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { SysApprovalRequest } from '../sys-approval-request.object.js';
import { RUN_READS_AT_ONCE, newestRequestIdByRun } from './superseded.js';

/** A `find`-only reader of `sys_approval_request` that counts reads in flight (the module calls nothing else). */
function countingReader(rowsByRun: Record<string, Array<{ id: string; created_at: string }>>) {
  let inFlight = 0;
  let peak = 0;
  const asked: any[] = [];
  return {
    asked,
    peak: () => peak,
    async find(object: string, opts: any) {
      if (object !== 'sys_approval_request') throw new Error(`unexpected object ${object}`);
      const keys = Object.keys(opts?.where ?? {});
      if (keys.length !== 1 || keys[0] !== 'flow_run_id' || typeof opts.where.flow_run_id !== 'string') {
        throw new Error(`unsupported where ${JSON.stringify(opts?.where)}`);
      }
      asked.push(opts);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight -= 1;
      const run = opts.where.flow_run_id;
      const rows = [...(rowsByRun[run] ?? [])]
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
        .map((r) => ({ ...r, flow_run_id: run }));
      return rows.slice(0, opts.limit);
    },
  };
}

describe('newestRequestIdByRun (#41042)', () => {
  it('reads each distinct run once, limit 1, projected, and never more than RUN_READS_AT_ONCE at a time', async () => {
    const rowsByRun: Record<string, Array<{ id: string; created_at: string }>> = {};
    const runs: string[] = [];
    for (let i = 0; i < 30; i++) {
      runs.push(`run_${i}`);
      rowsByRun[`run_${i}`] = [
        { id: `r${i}_1`, created_at: '2026-12-01T00:00:00Z' },
        { id: `r${i}_2`, created_at: '2026-12-02T00:00:00Z' },
      ];
    }
    const reader = countingReader(rowsByRun);
    // Duplicates and an empty id cost nothing extra.
    const newest = await newestRequestIdByRun(reader as any, [...runs, runs[0], '']);

    expect(reader.asked).toHaveLength(30);
    expect(reader.peak()).toBeGreaterThan(1);
    expect(reader.peak()).toBeLessThanOrEqual(RUN_READS_AT_ONCE);
    for (const opts of reader.asked) {
      expect(opts.limit).toBe(1);
      expect(opts.fields).toEqual(['id', 'flow_run_id', 'created_at']);
      expect(opts.orderBy).toEqual([{ field: 'created_at', order: 'desc' }]);
    }
    expect(newest.size).toBe(30);
    expect(newest.get('run_7')).toBe('r7_2');
  });

  it('sys_approval_request declares the index the read seeks by', () => {
    const indexed = (SysApprovalRequest.indexes ?? []).map((i: any) => i.fields.join(','));
    expect(indexed).toContain('flow_run_id,created_at');
  });
});

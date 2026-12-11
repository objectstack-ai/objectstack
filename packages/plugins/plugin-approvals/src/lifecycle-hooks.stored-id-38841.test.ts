// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38841] The record-lock write hook asks the request table by the stored
 * row's id as well as by the writer's spelling of it.
 *
 * A driver can match a by-id write more loosely than the request table's
 * `record_id` text match: a numeric key asked as `"07"` reaches row `7`, and a
 * case-insensitive collation lets `"ABC"` reach `abc`. The engine binds the row
 * it read for the write as `previous` before the hook runs, so the hook has the
 * stored spelling. These cases drive the REAL handler `bindApprovalLockHook`
 * registers, over a fake engine whose request table matches `record_id`
 * exactly, the way a text column does.
 */

import { describe, it, expect } from 'vitest';
import { bindApprovalLockHook } from './lifecycle-hooks.js';

/** A pending, record-locking request filed under `recordId`. */
const pendingFor = (recordId: string) => ({
  id: `req_${recordId}`,
  object_name: 'invoice',
  record_id: recordId,
  status: 'pending',
  node_config_json: JSON.stringify({ lockRecord: true }),
});

/** The handler the real binder registers, over a request table holding `requests`. */
function bindOver(requests: Array<Record<string, unknown>>) {
  let handler!: (ctx: any) => Promise<void>;
  const matches = (want: unknown, have: unknown): boolean =>
    want && typeof want === 'object' && Array.isArray((want as any).$in)
      ? (want as any).$in.includes(have)
      : want === have;
  bindApprovalLockHook({
    registerHook: (_event: string, h: any) => { handler = h; },
    unregisterHooksByPackage: () => 0,
    getSchema: (name: string) => (name === 'invoice' ? { name: 'invoice', label: 'Invoice' } : undefined),
    find: async (object: string, args: any) => {
      if (object !== 'sys_approval_request') return [];
      const where = args?.where ?? {};
      const rows = requests.filter((r) =>
        Object.entries(where).every(([k, v]) => {
          // This double matches plain field equality and `$in` only: refuse a combinator, never read it as a field.
          if (k.startsWith('$')) throw new Error(`fake find: combinator '${k}' is not implemented`);
          return k === 'unjudged_since' ? false : matches(v, r[k]);
        }),
      );
      return typeof args?.limit === 'number' ? rows.slice(0, args.limit) : rows;
    },
  } as any);
  return handler;
}

async function outcome(handler: (ctx: any) => Promise<void>, ctx: any): Promise<any> {
  try {
    await handler(ctx);
    return null;
  } catch (e) {
    return e;
  }
}

describe('[#38841] a by-id write is held by a request filed under the stored id', () => {
  const write = (id: unknown, previousId: unknown) => ({
    object: 'invoice',
    input: { id, data: { amount: 2 } },
    previous: { id: previousId, amount: 1 },
  });

  it('control: the write spelling the stored id is refused RECORD_LOCKED', async () => {
    const thrown = await outcome(bindOver([pendingFor('7')]), write('7', 7));
    expect(thrown?.code).toBe('RECORD_LOCKED');
    expect(thrown?.statusCode).toBe(409);
  });

  it('a numeric key asked as "07" is refused too: the stored row is 7, and the request names 7', async () => {
    const thrown = await outcome(bindOver([pendingFor('7')]), write('07', 7));
    expect(thrown?.code).toBe('RECORD_LOCKED');
    expect(thrown?.statusCode).toBe(409);
  });

  it('a case-insensitive match is refused too: "ABC" reached the stored row abc', async () => {
    const thrown = await outcome(bindOver([pendingFor('abc')]), write('ABC', 'abc'));
    expect(thrown?.code).toBe('RECORD_LOCKED');
  });

  it('a request filed under the writer\'s spelling still holds the write: no spelling is dropped', async () => {
    const thrown = await outcome(bindOver([pendingFor('07')]), write('07', 7));
    expect(thrown?.code).toBe('RECORD_LOCKED');
  });

  it('a write to a row no request holds passes, under either spelling', async () => {
    expect(await outcome(bindOver([pendingFor('8')]), write('07', 7))).toBeNull();
  });
});

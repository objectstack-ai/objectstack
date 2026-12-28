/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37195 — the record page's approvals read keeps the lock's
 * `lockSource`, which approval holds the record: its own (`'record'`) or, for
 * a master-detail line, its master's (`'master'`). The composite payload
 * (`POST /data/:object/:id/page`) answers the lock beside the rows whether or
 * not a pending request decides it, so the kind is kept beside a pending
 * request too — a self-held line under a held master answers `'master'`.
 *
 * objectstack#37773 — the same payload carries the data layer's one lock read
 * (`dataLock`, ADR-0162 D9), which the seeded read publishes as `dataLock` in
 * the same publish and asks NO lock door for: the record page open stays one
 * request. The affordances read that one: `recordClosedByLock`,
 * `openApprovalOf`. A read the hook sends itself (`refresh()`) asks
 * `GET /data/:object/:id/lock`.
 */

import * as React from 'react';
import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { AdapterCtx } from '@object-ui/react';
import {
  __resetRecordApprovalsStore,
  openApprovalOf,
  recordClosedByLock,
  recordLockAnswerOf,
  seedRecordApprovals,
  useRecordApprovals,
  type DataRecordLock,
  type SeededRecordApprovals,
} from './useRecordApprovals';

const OBJECT = 'order_line';
const RECORD = 'line_1';
const PENDING_ROW = {
  id: 'req_line',
  process_name: 'flow:line_review',
  object_name: OBJECT,
  record_id: RECORD,
  status: 'pending',
  lock_record: true,
};

/** What the data layer's lock door answers; set per test. */
let dataLock: Record<string, unknown> = { locked: false };
const dataLockGets: string[] = [];
// Installed once for the whole file: it counts every ask of the data lock door
// (a seeded read must send none), and no read may reach a socket after a test
// returns.
vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.endsWith(`/data/${OBJECT}/${RECORD}/lock`)) {
    dataLockGets.push(url);
    return new Response(JSON.stringify({ success: true, data: dataLock }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
}));
afterAll(() => vi.unstubAllGlobals());

afterEach(() => {
  __resetRecordApprovalsStore();
  dataLock = { locked: false };
  dataLockGets.length = 0;
});

async function seeded(answer: SeededRecordApprovals, dataLockPart?: Promise<DataRecordLock | null>) {
  let resolve!: (a: SeededRecordApprovals) => void;
  seedRecordApprovals(OBJECT, RECORD, new Promise((r) => { resolve = r; }), dataLockPart);
  // Mounted as the console mounts it, under an adapter, so a read of the
  // hook's own WOULD ask the data lock door.
  const hook = renderHook(() => useRecordApprovals(OBJECT, RECORD), { wrapper: withAdapter });
  await act(async () => { resolve(answer); });
  await waitFor(() => expect(hook.result.current.answered).toBe(true));
  return Object.assign(hook.result.current, { hook });
}

function withAdapter({ children }: { children: React.ReactNode }) {
  return <AdapterCtx.Provider value={{} as never}>{children}</AdapterCtx.Provider>;
}

describe('useRecordApprovals — the composite lock\'s `lockSource` (objectstack#37195)', () => {
  it('a record held by its own approval: locked, `record`', async () => {
    const out = await seeded({ requests: [], lock: { locked: true, lockSource: 'record' } });
    expect(out.recordLock).toEqual({ locked: true, lockSource: 'record' });
    expect(out.lockSource).toBe('record');
  });

  it('a line of a held master: locked, `master`', async () => {
    const out = await seeded({ requests: [], lock: { locked: true, lockSource: 'master' } });
    expect(out.recordLock).toEqual({ locked: true, lockSource: 'master' });
    expect(out.lockSource).toBe('master');
  });

  it('a self-held line under a held master: the pending row decides the lock, and the kind is still `master`', async () => {
    const out = await seeded({ requests: [PENDING_ROW], lock: { locked: true, lockSource: 'master' } });
    expect(out.pendingRequest?.id).toBe('req_line');
    expect(out.recordLock).toBeNull();
    expect(out.lockSource).toBe('master');
  });

  it('an unheld record, and a deployment that answers no lock: no kind', async () => {
    expect((await seeded({ requests: [], lock: { locked: false } })).lockSource).toBeNull();
    __resetRecordApprovalsStore();
    const none = await seeded({ requests: [], lock: null });
    expect(none.recordLock).toBeNull();
    expect(none.lockSource).toBeNull();
  });
});

describe('recordLockAnswerOf — the two bits the lock doors serve, as the grid reads them', () => {
  it('keeps a named kind on a locked answer only', () => {
    expect(recordLockAnswerOf({ locked: true, lockSource: 'master', requestId: 'r' } as any)).toEqual({ locked: true, lockSource: 'master' });
    expect(recordLockAnswerOf({ locked: true, lockSource: 'record' })).toEqual({ locked: true, lockSource: 'record' });
    expect(recordLockAnswerOf({ locked: true, lockSource: 'package' })).toEqual({ locked: true });
    expect(recordLockAnswerOf({ locked: false, lockSource: 'master' })).toEqual({ locked: false });
    expect(recordLockAnswerOf(null)).toEqual({ locked: false });
  });
});

describe('useRecordApprovals — the data lock off the record page payload (objectstack#37773)', () => {
  it('a closed record: `dataLock` names `closed_state`, so the record reads closed and no approval opens — and no lock door is asked', async () => {
    const out = await seeded(
      { requests: [], lock: { locked: false } },
      Promise.resolve({ locked: true, lockSource: 'record', lockReason: 'closed_state' }),
    );
    const now = out.hook.result.current;
    expect(now.dataLock).toEqual({ locked: true, lockSource: 'record', lockReason: 'closed_state' });
    expect(recordClosedByLock(now)).toBe(true);
    expect(openApprovalOf(now)).toBeNull();
    // The approvals panel's lock is the payload's approvals part, untouched.
    expect(now.recordLock).toEqual({ locked: false });
    // The payload answered it: the open sent no lock read of its own.
    expect(dataLockGets).toEqual([]);
  });

  it('the data lock lands in the same publish as the approvals answer: no render sees one without the other', async () => {
    let resolveAnswer!: (a: SeededRecordApprovals) => void;
    const answer = new Promise<SeededRecordApprovals>((r) => { resolveAnswer = r; });
    const closed: DataRecordLock = { locked: true, lockSource: 'record', lockReason: 'closed_state' };
    seedRecordApprovals(OBJECT, RECORD, answer, answer.then(() => closed));
    const seen: Array<[boolean, boolean]> = [];
    const hook = renderHook(() => {
      const r = useRecordApprovals(OBJECT, RECORD);
      seen.push([r.answered, r.dataLock !== null]);
      return r;
    }, { wrapper: withAdapter });
    await act(async () => { resolveAnswer({ requests: [], lock: { locked: false } }); });
    await waitFor(() => expect(hook.result.current.answered).toBe(true));
    expect(seen.some(([answered]) => answered)).toBe(true);
    expect(seen.filter(([answered, locked]) => answered !== locked)).toEqual([]);
    expect(dataLockGets).toEqual([]);
  });

  it('a record held by an approval the reader cannot see: the data lock opens it, whatever the approvals-family lock says', async () => {
    const out = await seeded(
      { requests: [], lock: { locked: false } },
      Promise.resolve({ locked: true, lockSource: 'record', lockReason: 'approval' }),
    );
    expect(recordClosedByLock(out)).toBe(false);
    expect(openApprovalOf(out)).toEqual({ locked: true });
  });

  it('CONTROL: the approvals-family lock alone opens no approval for the affordances', async () => {
    const out = await seeded({ requests: [], lock: { locked: true, lockSource: 'record' } }, Promise.resolve({ locked: false }));
    expect(out.recordLock).toEqual({ locked: true, lockSource: 'record' });
    expect(openApprovalOf(out)).toBeNull();
  });

  it("a refresh after the open is the hook's own read: it asks the data lock door once, and takes its answer", async () => {
    const out = await seeded({ requests: [], lock: { locked: false } }, Promise.resolve({ locked: false }));
    expect(dataLockGets).toEqual([]);
    dataLock = { locked: true, lockSource: 'record', lockReason: 'closed_state' };
    await act(async () => { await out.hook.result.current.refresh(); });
    expect(dataLockGets).toHaveLength(1);
    expect(recordClosedByLock(out.hook.result.current)).toBe(true);
  });

  it('a payload whose engine has no lock read (part refused 501): no answer, and a later refresh does not ask the door either', async () => {
    const refused = Promise.reject(Object.assign(new Error('Data lock refused'), { status: 501, code: 'NOT_IMPLEMENTED' }));
    refused.catch(() => undefined);
    const out = await seeded({ requests: [], lock: { locked: false } }, refused);
    expect(out.hook.result.current.dataLock).toBeNull();
    await act(async () => { await out.hook.result.current.refresh(); });
    expect(dataLockGets).toEqual([]);
    expect(out.hook.result.current.dataLock).toBeNull();
  });
});

describe("useRecordApprovals — a read of the hook's own beside a pending request keeps the kind (objectstack#38841)", () => {
  it('a self-held line under a held master: `refresh()` with the request still pending keeps `master`', async () => {
    const out = await seeded({ requests: [PENDING_ROW], lock: { locked: true, lockSource: 'master' } });
    expect(out.hook.result.current.lockSource).toBe('master');
    // The hook's own read lists the request (still pending) and asks no approvals lock door beside it.
    const wire = vi.mocked(fetch);
    const original = wire.getMockImplementation()!;
    const asked: string[] = [];
    wire.mockImplementation(async (input, init) => {
      const url = String(input);
      asked.push(url);
      if (url.includes('/approvals/requests?')) {
        return new Response(JSON.stringify({ data: [PENDING_ROW] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return original(input, init);
    });
    try {
      await act(async () => { await out.hook.result.current.refresh(); });
    } finally {
      wire.mockImplementation(original);
    }
    expect(asked.some((url) => url.includes('/approvals/requests?'))).toBe(true);
    expect(asked.filter((url) => url.includes('/approvals/records/'))).toEqual([]);
    expect(out.hook.result.current.pendingRequest?.id).toBe('req_line');
    expect(out.hook.result.current.recordLock).toBeNull();
    expect(out.hook.result.current.lockSource).toBe('master');
  });

  it('CONTROL: once no request is pending, the read asks the door and its answer replaces the kept kind', async () => {
    const out = await seeded({ requests: [PENDING_ROW], lock: { locked: true, lockSource: 'master' } });
    expect(out.hook.result.current.lockSource).toBe('master');
    // No pending row now; the approvals lock door (not stubbed: answers `{ data: [] }`) names no kind.
    await act(async () => { await out.hook.result.current.refresh(); });
    expect(out.hook.result.current.pendingRequest).toBeNull();
    expect(out.hook.result.current.lockSource).toBeNull();
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
 * objectstack#37773 — beside the payload's approvals lock, the hook asks the
 * data layer's one lock read (`GET /data/:object/:id/lock`, ADR-0162 D9),
 * which the payload does not carry, and hands it back as `dataLock` in the
 * same publish. The affordances read that one: `recordClosedByLock`,
 * `openApprovalOf`.
 */

import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import {
  __resetRecordApprovalsStore,
  openApprovalOf,
  recordClosedByLock,
  recordLockAnswerOf,
  seedRecordApprovals,
  useRecordApprovals,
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
// Installed once for the whole file: the seeded read asks the data lock door
// beside the payload, and no read may reach a socket after a test returns.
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

async function seeded(answer: SeededRecordApprovals) {
  let resolve!: (a: SeededRecordApprovals) => void;
  seedRecordApprovals(OBJECT, RECORD, new Promise((r) => { resolve = r; }));
  const hook = renderHook(() => useRecordApprovals(OBJECT, RECORD));
  await act(async () => { resolve(answer); });
  await waitFor(() => expect(hook.result.current.answered).toBe(true));
  return hook.result.current;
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

describe('useRecordApprovals — the data layer\'s lock read beside the payload (objectstack#37773)', () => {
  it('a closed record: `dataLock` names `closed_state`, so the record reads closed and no approval opens', async () => {
    dataLock = { locked: true, lockSource: 'record', lockReason: 'closed_state' };
    const out = await seeded({ requests: [], lock: { locked: false } });
    expect(dataLockGets).toHaveLength(1);
    expect(out.dataLock).toEqual({ locked: true, lockSource: 'record', lockReason: 'closed_state' });
    expect(recordClosedByLock(out)).toBe(true);
    expect(openApprovalOf(out)).toBeNull();
    // The approvals panel's lock is the payload's, untouched.
    expect(out.recordLock).toEqual({ locked: false });
  });

  it('a record held by an approval the reader cannot see: the data lock opens it, whatever the approvals-family lock says', async () => {
    dataLock = { locked: true, lockSource: 'record', lockReason: 'approval' };
    const out = await seeded({ requests: [], lock: { locked: false } });
    expect(recordClosedByLock(out)).toBe(false);
    expect(openApprovalOf(out)).toEqual({ locked: true });
  });

  it('CONTROL: the approvals-family lock alone opens no approval for the affordances', async () => {
    dataLock = { locked: false };
    const out = await seeded({ requests: [], lock: { locked: true, lockSource: 'record' } });
    expect(out.recordLock).toEqual({ locked: true, lockSource: 'record' });
    expect(openApprovalOf(out)).toBeNull();
  });
});

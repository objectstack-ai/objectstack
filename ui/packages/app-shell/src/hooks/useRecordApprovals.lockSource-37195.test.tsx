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
 */

import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import {
  __resetRecordApprovalsStore,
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

afterEach(() => {
  __resetRecordApprovalsStore();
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

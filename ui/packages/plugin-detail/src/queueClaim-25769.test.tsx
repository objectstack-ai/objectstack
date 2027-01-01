/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The Claim affordance on a record sitting in a queue (objectstack ADR-0142
 * D3/D4). The server is the only judge, so what is pinned here is that the
 * client asks it and reports its answer, never that it decides:
 *
 *  - the render condition: a record SITS in a queue only with no owner and a
 *    named queue; only then is the server asked;
 *  - the request: `POST /api/v1/security/explain` with `operation: 'transfer'`
 *    for THIS record, and the button only on a `queue_claim` rule that
 *    `admits` — any other answer, a refusal, or no answer leaves no button;
 *  - the write: `{ owner_id: <self> }` and nothing else, with a lost race's
 *    `409 CONCURRENT_UPDATE` reported as "taken", not as a generic failure;
 *  - its version: the one the page loaded, so the holder of `allowTransfer`,
 *    whose write the server does not condition, loses like anybody else.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import {
  recordSitsInQueue,
  queueClaimAdmitted,
  useQueueClaimOffered,
  claimQueuedRecord,
} from './queueClaim';

function me(userId: string): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId,
    tenantId: 't1',
    hasAnyQueue: false,
    objectsUsingQueues: [],
    positions: [],
    permissionSets: [],
    objects: { ticket: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
    fields: {},
  };
}

function signedInAs(userId: string) {
  return ({ children }: { children: React.ReactNode }) => (
    <MePermissionsProvider initialPermissions={me(userId)}>{children}</MePermissionsProvider>
  );
}

/** An explain decision whose sharing layer reports the claim attribution. */
function decision(effect: 'admits' | 'neutral') {
  return {
    allowed: true,
    layers: [
      { layer: 'object', record: { rules: [] } },
      { layer: 'sharing', record: { rules: [{ kind: 'queue_claim', effect, queue: 'support_intake' }] } },
    ],
  };
}

function explainAnswering(body: unknown, ok = true) {
  return vi.fn(async () => ({ ok, json: async () => body })) as any;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('recordSitsInQueue — is there anything to ask about? (ADR-0142 D3)', () => {
  it('names the queue of an unowned record with a queue', () => {
    expect(recordSitsInQueue({ owner_id: null, queue: 'support_intake' })).toBe('support_intake');
    expect(recordSitsInQueue({ owner_id: '', queue: 'support_intake' })).toBe('support_intake');
    expect(recordSitsInQueue({ queue: 'support_intake' })).toBe('support_intake');
  });

  it('answers null for an owned record (its queue is only its home), and for no queue', () => {
    expect(recordSitsInQueue({ owner_id: 'u_1', queue: 'support_intake' })).toBeNull();
    expect(recordSitsInQueue({ owner_id: null, queue: null })).toBeNull();
    expect(recordSitsInQueue({ owner_id: null, queue: '' })).toBeNull();
    expect(recordSitsInQueue(null)).toBeNull();
  });
});

describe('queueClaimAdmitted — reads the server’s claim attribution, nothing else', () => {
  it('is true only on a queue_claim rule that admits', () => {
    expect(queueClaimAdmitted(decision('admits'))).toBe(true);
    expect(queueClaimAdmitted(decision('neutral'))).toBe(false);
  });

  it('does not read a visible transfer or a membership rule as a claim admission', () => {
    expect(queueClaimAdmitted({ allowed: true, record: { recordId: 'r1', visible: true } })).toBe(false);
    expect(queueClaimAdmitted({
      layers: [{ record: { rules: [{ kind: 'queue_membership', effect: 'admits' }] } }],
    })).toBe(false);
  });

  it('reads the record page verdict form\'s queueClaim as the same fact (objectstack#41787)', () => {
    const verdict = { allowed: true, object: 'case', operation: 'transfer', record: { recordId: 'r1', visible: true } };
    expect(queueClaimAdmitted({ ...verdict, queueClaim: true })).toBe(true);
    expect(queueClaimAdmitted({ ...verdict, queueClaim: false })).toBe(false);
    // The form's own fact wins over any trace beside it.
    expect(queueClaimAdmitted({ ...decision('admits'), queueClaim: false })).toBe(false);
  });

  it('is false on a malformed answer', () => {
    expect(queueClaimAdmitted(null)).toBe(false);
    expect(queueClaimAdmitted({ queueClaim: 'yes' })).toBe(false);
    expect(queueClaimAdmitted({ layers: 'x' })).toBe(false);
    expect(queueClaimAdmitted({ layers: [null, { record: null }] })).toBe(false);
  });
});

describe('useQueueClaimOffered — the button renders only where the server admits the claim', () => {
  it('asks the explain engine about a transfer of THIS record, and offers on admits', async () => {
    const fetchSpy = explainAnswering(decision('admits'));
    vi.stubGlobal('fetch', fetchSpy);
    const { result } = renderHook(() => useQueueClaimOffered('ticket', 'r1', true), { wrapper: signedInAs('u_me') });

    await waitFor(() => expect(result.current).toBe(true));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/v1/security/explain');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ object: 'ticket', operation: 'transfer', recordId: 'r1' });
  });

  it('offers nothing when the server does not admit the claim', async () => {
    const fetchSpy = explainAnswering(decision('neutral'));
    vi.stubGlobal('fetch', fetchSpy);
    const { result } = renderHook(() => useQueueClaimOffered('ticket', 'r1', true), { wrapper: signedInAs('u_me') });

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(false);
  });

  it('fails closed: a refused or failed probe leaves no button', async () => {
    const refused = explainAnswering(decision('admits'), false);
    vi.stubGlobal('fetch', refused);
    const a = renderHook(() => useQueueClaimOffered('ticket', 'r1', true), { wrapper: signedInAs('u_me') });
    await waitFor(() => expect(refused).toHaveBeenCalledTimes(1));
    expect(a.result.current).toBe(false);

    const broken = vi.fn(async () => { throw new Error('network'); }) as any;
    vi.stubGlobal('fetch', broken);
    const b = renderHook(() => useQueueClaimOffered('ticket', 'r2', true), { wrapper: signedInAs('u_me') });
    await waitFor(() => expect(broken).toHaveBeenCalledTimes(1));
    expect(b.result.current).toBe(false);
  });

  it('asks nothing for a record that sits in no queue, or with no known user', async () => {
    const fetchSpy = explainAnswering(decision('admits'));
    vi.stubGlobal('fetch', fetchSpy);
    const notSitting = renderHook(() => useQueueClaimOffered('ticket', 'r1', false), { wrapper: signedInAs('u_me') });
    const anonymous = renderHook(() => useQueueClaimOffered('ticket', 'r1', true));
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(notSitting.result.current).toBe(false);
    expect(anonymous.result.current).toBe(false);
  });
});

describe('claimQueuedRecord — one write, the server’s answer reported as given (ADR-0142 D4)', () => {
  it('sends { owner_id: <self> } and nothing else through update', async () => {
    const writer = { update: vi.fn(async () => ({})) };
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_me')).resolves.toEqual({ outcome: 'claimed' });
    expect(writer.update).toHaveBeenCalledWith('ticket', 'r1', { owner_id: 'u_me' });
  });

  it('reports a lost race (409 CONCURRENT_UPDATE) as taken', async () => {
    const lost = Object.assign(
      new Error('The record was taken: another user changed it first. Reload it to see who has it now.'),
      { name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE' },
    );
    const writer = { update: vi.fn(async () => { throw lost; }) };
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_me')).resolves.toEqual({ outcome: 'taken' });
  });

  it('carries any other refusal through as refused, with its error', async () => {
    const invalid = Object.assign(new Error('Validation failed'), { httpStatus: 400, code: 'VALIDATION_FAILED' });
    const writer = { update: vi.fn(async () => { throw invalid; }) };
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_me')).resolves.toEqual({ outcome: 'refused', error: invalid });
  });
});

/**
 * objectstack#39065, ruling B: a claim whose server check runs after another
 * member's claim committed is answered as any request is at that moment:
 * `404 RECORD_NOT_FOUND` when the record left the caller's sight, `403
 * PERMISSION_DENIED` when the caller can still read it. Straight after a claim
 * either answer means one thing to the user: the record is no longer waiting
 * to be claimed. The client does not tell a lost race from a deleted record;
 * it reports `unavailable`, and the page reloads the record.
 */
describe('claimQueuedRecord — a 404 or 403 straight after a claim is "no longer waiting" (objectstack#39065)', () => {
  const refusedWith = (status: number, code: string, message: string) =>
    Object.assign(new Error(message), { httpStatus: status, code });

  it('reports 404 RECORD_NOT_FOUND as unavailable, with its error', async () => {
    const gone = refusedWith(404, 'RECORD_NOT_FOUND', 'This record does not exist, or you do not have access to it.');
    const writer = { update: vi.fn(async () => { throw gone; }) };
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_me')).resolves.toEqual({ outcome: 'unavailable', error: gone });
  });

  it('reports 403 PERMISSION_DENIED as unavailable, with its error', async () => {
    const denied = refusedWith(403, 'PERMISSION_DENIED', 'You do not have permission to change this record.');
    const writer = { update: vi.fn(async () => { throw denied; }) };
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_me')).resolves.toEqual({ outcome: 'unavailable', error: denied });
  });

  it('reads the status a raw fetch caller carries too (status, statusCode)', async () => {
    for (const refusal of [
      Object.assign(new Error('Forbidden'), { status: 403 }),
      Object.assign(new Error('Not Found'), { statusCode: 404 }),
    ]) {
      const writer = { update: vi.fn(async () => { throw refusal; }) };
      await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_me')).resolves.toEqual({ outcome: 'unavailable', error: refusal });
    }
  });

  it('keeps a 409 CONCURRENT_UPDATE as taken and a 401 as refused', async () => {
    const lost = Object.assign(new Error('taken'), { httpStatus: 409, code: 'CONCURRENT_UPDATE' });
    const unauthenticated = refusedWith(401, 'UNAUTHENTICATED', 'Sign in again.');
    const outcomes: unknown[] = [];
    for (const err of [lost, unauthenticated]) {
      outcomes.push(await claimQueuedRecord({ update: vi.fn(async () => { throw err; }) }, 'ticket', 'r1', 'u_me'));
    }
    expect(outcomes).toEqual([{ outcome: 'taken' }, { outcome: 'refused', error: unauthenticated }]);
  });
});

/**
 * objectstack#47606: for a holder of `allowTransfer` the same update is a
 * transfer, which the server does not condition on an empty owner. The version
 * the page loaded is what makes their claim lose to an earlier one.
 */
describe('claimQueuedRecord — a claim is made at the version the page shows (objectstack#47606)', () => {
  const seen = { id: 'r1', owner_id: null, queue: 'support_intake', updated_at: 'v1' };
  const conflict = (currentRecord: Record<string, unknown> | null, currentVersion?: string) =>
    Object.assign(new Error('The record was changed by another user.'), {
      httpStatus: 409, code: 'CONCURRENT_UPDATE', currentRecord, currentVersion,
    });
  const answering = (...answers: unknown[]) => ({
    update: vi.fn(async (_object: string, _id: string, _data: Record<string, unknown>, _opts?: { ifMatch?: string }) => {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer instanceof Error) throw answer;
      return answer;
    }),
  });
  const versionsSent = (writer: ReturnType<typeof answering>) => writer.update.mock.calls.map((c) => c[3]?.ifMatch);

  it('sends the version beside the same payload', async () => {
    const writer = answering({});
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_lead', seen)).resolves.toEqual({ outcome: 'claimed' });
    expect(writer.update.mock.calls).toEqual([['ticket', 'r1', { owner_id: 'u_lead' }, { ifMatch: 'v1' }]]);
  });

  it('leaves a record somebody claimed since to them, and says it is taken', async () => {
    const writer = answering(conflict({ ...seen, owner_id: 'u_agent' }, 'v2'));
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_lead', seen)).resolves.toEqual({ outcome: 'taken' });
    expect(versionsSent(writer)).toEqual(['v1']);
  });

  it('claims a record in which only something else changed, at its current version', async () => {
    const writer = answering(conflict({ ...seen }, 'v2'), conflict({ ...seen, owner_id: '' }, 'v3'), {});
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_lead', seen)).resolves.toEqual({ outcome: 'claimed' });
    expect(versionsSent(writer)).toEqual(['v1', 'v2', 'v3']);
  });

  it('reports a record the user claimed in another tab as claimed', async () => {
    const writer = answering(conflict({ ...seen, owner_id: 'u_lead' }, 'v2'));
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_lead', seen)).resolves.toEqual({ outcome: 'claimed' });
    expect(writer.update).toHaveBeenCalledTimes(1);
  });

  it('says a record moved out of its queue, still without an owner, is no longer waiting', async () => {
    const moved = conflict({ ...seen, queue: null }, 'v2');
    const writer = answering(moved);
    await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_lead', seen)).resolves.toEqual({ outcome: 'unavailable', error: moved });
    expect(writer.update).toHaveBeenCalledTimes(1);
  });

  it('names no claimant where the answer does not show the owner, and gives up on a record that keeps changing', async () => {
    const { owner_id: _hidden, ...withoutOwner } = seen;
    const hidden = conflict(withoutOwner, 'v2');
    const hiding = answering(hidden);
    await expect(claimQueuedRecord(hiding, 'ticket', 'r1', 'u_lead', seen)).resolves.toEqual({ outcome: 'refused', error: hidden });
    expect(hiding.update).toHaveBeenCalledTimes(1);

    const moving = conflict({ ...seen }, 'v2');
    const busy = answering(moving);
    await expect(claimQueuedRecord(busy, 'ticket', 'r1', 'u_lead', seen)).resolves.toEqual({ outcome: 'refused', error: moving });
    expect(busy.update).toHaveBeenCalledTimes(5);
  });

  it('sends the plain write for a record with no version', async () => {
    for (const record of [{ ...seen, updated_at: undefined }, { ...seen, updated_at: '' }, null]) {
      const writer = answering({});
      await expect(claimQueuedRecord(writer, 'ticket', 'r1', 'u_me', record)).resolves.toEqual({ outcome: 'claimed' });
      expect(writer.update.mock.calls).toEqual([['ticket', 'r1', { owner_id: 'u_me' }]]);
    }
  });
});

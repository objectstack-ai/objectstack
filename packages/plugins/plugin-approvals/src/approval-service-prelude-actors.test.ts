// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38665 step 0a-3a] The action-page and actor declarations moved out of
 * `approval-service.ts` into `approval-service/action-page.ts` and
 * `approval-service/actors.ts`. These pins drive each moved helper through its
 * own module, and pin that the service file still exports the three names it
 * exported before, as the same values.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import * as service from './approval-service.js';
import {
  ACTION_PAGE_PATH,
  ACTION_TOKEN_TTL_MS,
  actionPageResponse,
  actionRedemptionPage,
  rejectReasonIssues,
} from './approval-service/action-page.js';
import {
  actingUserId,
  actsAsSubmitter,
  delegationMembersOf,
  impersonatorOf,
  overrideApprovesOwnRequest,
  recordedActor,
  slotsName,
} from './approval-service/actors.js';
import { REJECT_REASON_REQUIRED_COPY } from './action-link-pages.js';

const ctx = (over: Record<string, unknown>): ExecutionContext => over as unknown as ExecutionContext;

const request = {
  id: 'req_1', object_name: 'expense', record_id: 'rec_1', status: 'pending',
} as unknown as ApprovalRequestRow;

describe('approval-service.ts keeps its exports after the move', () => {
  it('re-exports the same action-page values', () => {
    expect(service.ACTION_TOKEN_TTL_MS).toBe(ACTION_TOKEN_TTL_MS);
    expect(service.actionRedemptionPage).toBe(actionRedemptionPage);
    expect(ACTION_TOKEN_TTL_MS).toBe(72 * 60 * 60 * 1000);
  });
});

describe('action-page.ts', () => {
  const approverName = vi.fn(async (_slot: string) => 'Ann Lee');
  beforeEach(() => { approverName.mockClear(); });

  it('answers a page as text/html with the given status', async () => {
    const res = actionPageResponse('<p>x</p>', 400);
    expect(res.status).toBe(400);
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(await res.text()).toBe('<p>x</p>');
    expect(actionPageResponse('').status).toBe(200);
    expect(ACTION_PAGE_PATH).toBe('/api/v1/approvals/act');
  });

  it('refuses a missing, blank or non-string reject reason, and admits a written one', () => {
    expect(rejectReasonIssues('over budget')).toEqual([]);
    for (const bad of [undefined, '', '   ', 3]) expect(rejectReasonIssues(bad).length).toBeGreaterThan(0);
  });

  it('renders a decided outcome as the 200 result page', async () => {
    const out = await actionRedemptionPage(
      { ok: true, action: 'approve', request, approverId: 'u1' },
      { token: 't', actPath: ACTION_PAGE_PATH, inboxHref: '/console/system/approvals', approverName },
    );
    expect(out.status).toBe(200);
    expect(out.html).toContain('Approved');
    expect(out.html).toContain('/console/system/approvals');
  });

  it('renders a dead link as a 200 result page, never an error status, and reads no name for it', async () => {
    const out = await actionRedemptionPage(
      { ok: false, reason: 'expired', request },
      { token: 't', actPath: ACTION_PAGE_PATH, inboxHref: '/system/approvals', approverName },
    );
    expect(out.status).toBe(200);
    expect(out.html).toContain('Link expired');
    expect(approverName).not.toHaveBeenCalled();
  });

  it('answers a reject with no reason with the confirm page again, 400, carrying the token, the refusal and the name', async () => {
    const out = await actionRedemptionPage(
      { ok: false, reason: 'reason_required', action: 'reject', request, approverId: 'u1' },
      { token: 'tok_live', actPath: ACTION_PAGE_PATH, inboxHref: '/system/approvals', approverName },
    );
    expect(out.status).toBe(400);
    expect(out.html).toContain('value="tok_live"');
    expect(out.html).toContain(`action="${ACTION_PAGE_PATH}"`);
    expect(out.html).toContain('role="alert"');
    expect(out.html).toContain('<b>Ann Lee</b>');
    expect(approverName).toHaveBeenCalledWith('u1');
    expect(out.html).toContain(REJECT_REASON_REQUIRED_COPY.split(' · ')[0]);
  });
});

describe('actors.ts', () => {
  it('actingUserId and recordedActor read only a non-blank session user id', () => {
    expect(actingUserId(ctx({ userId: 'u1' }))).toBe('u1');
    expect(recordedActor(ctx({ userId: 'u1' }))).toBe('u1');
    for (const c of [undefined, ctx({}), ctx({ userId: '' }), ctx({ userId: 7 }), ctx({ isSystem: true, positions: [], permissions: [] })]) {
      expect(actingUserId(c)).toBeNull();
      expect(recordedActor(c)).toBeNull();
    }
  });

  it('impersonatorOf trims and answers undefined for blank or non-string', () => {
    expect(impersonatorOf(ctx({ impersonatedBy: '  admin_1 ' }))).toBe('admin_1');
    expect(impersonatorOf(ctx({ impersonatedBy: '   ' }))).toBeUndefined();
    expect(impersonatorOf(ctx({ impersonatedBy: 1 }))).toBeUndefined();
    expect(impersonatorOf(undefined)).toBeUndefined();
  });

  it('delegationMembersOf rebuilds a delegation signal, and is empty without a delegator', () => {
    expect(delegationMembersOf({ onBehalfOf: { userId: 'u1' }, performedBy: { clientId: 'c1' } }))
      .toMatchObject({ onBehalfOf: { userId: 'u1' }, performedBy: { clientId: 'c1' } });
    expect(delegationMembersOf({})).toEqual({});
  });

  it('actsAsSubmitter: a request with no submitter is no one\'s', () => {
    expect(actsAsSubmitter({ submitter_id: 'u1' }, 'u1')).toBe(true);
    expect(actsAsSubmitter({ submitter_id: 'u1' }, 'u2')).toBe(false);
    expect(actsAsSubmitter({ submitter_id: null }, '')).toBe(false);
    expect(actsAsSubmitter({}, undefined)).toBe(false);
  });

  it('overrideApprovesOwnRequest: a context that vouches for nobody owns no request', () => {
    expect(overrideApprovesOwnRequest({ submitter_id: 'u1' }, 'u1')).toBe(true);
    expect(overrideApprovesOwnRequest({ submitter_id: 'u1' }, null)).toBe(false);
    expect(overrideApprovesOwnRequest({ submitter_id: null }, 'u1')).toBe(false);
  });

  it('slotsName matches ids and literals exactly, emails in any letter case', () => {
    const slots = ['u1', 'position:mgr', 'Ann@Example.com'];
    expect(slotsName(slots, 'u1')).toBe(true);
    expect(slotsName(slots, 'U1')).toBe(false);
    expect(slotsName(slots, 'position:mgr')).toBe(true);
    expect(slotsName(slots, 'ann@example.COM')).toBe(true);
    expect(slotsName(slots, 'bob@example.com')).toBe(false);
  });
});

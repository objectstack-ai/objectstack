// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The ADR-0043 action page's declarations: the action-link token's lifetime,
// the page's path, the outcome a redemption answers, and the page that outcome
// renders. A leaf module: it imports nothing from `../approval-service.ts`,
// which re-exports every name here it exported before.

import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import { validateActionParams } from '@objectstack/spec/ui';
import { renderConfirmPage, renderResultPage } from '../action-link-pages.js';

/** Default lifetime of an actionable-link token (ADR-0043). */
export const ACTION_TOKEN_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * The ADR-0043 action page's path: where {@link ApprovalService.actionLinkUrl}
 * points, and where the confirm page's form posts the token back. Relative on
 * purpose, as the self-hosted mount's form action is.
 */
export const ACTION_PAGE_PATH = '/api/v1/approvals/act';

/** An action page, answered the way the self-hosted mount answers it. */
export function actionPageResponse(html: string, status = 200): Response {
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/** Outcome of redeeming (or peeking) an actionable-link token. */
export type ActionTokenOutcome =
  | { ok: true; action: 'approve' | 'reject'; request: ApprovalRequestRow; approverId: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'consumed' | 'not_pending' | 'not_approver'; request?: ApprovalRequestRow }
  // A reject link's form came back with no reason. The link is still live —
  // nothing was consumed or decided — so the page asks again.
  | { ok: false; reason: 'reason_required'; action: 'reject'; request: ApprovalRequestRow; approverId: string };

/**
 * The issues a reject's reason raises — empty when it may be recorded. The ONE
 * judge for every door that records a reject: {@link ApprovalService.decide}
 * and the action link's {@link ApprovalService.redeemActionToken} both ask it,
 * by the rules the `approval_reject` action door applies to its required
 * `textarea` param (`validateActionParams`): missing, blank, or not a string
 * is refused.
 */
export function rejectReasonIssues(comment: unknown) {
  return validateActionParams([{ name: 'comment', required: true, type: 'textarea' }], { comment });
}

/**
 * The page a POST to the ADR-0043 action page answers, from its redemption
 * outcome — built once, so the plugin's self-hosted mount and
 * {@link ApprovalService.handleActionPage} answer the same status and bytes.
 *
 *  - decided: the result page, `200`;
 *  - a dead link: its explanatory result page, `200` (ADR-0043 tells a dead
 *    link on the page, never as an error status);
 *  - a reject sent with no reason: the same confirm page again, carrying the
 *    refusal, `400` — the link is live, and what was refused is the input.
 */
export function actionRedemptionPage(
  out: ActionTokenOutcome,
  page: { token: string; actPath: string; inboxHref: string },
): { status: number; html: string } {
  if (out.ok) {
    return { status: 200, html: renderResultPage(out.action === 'approve' ? 'approved' : 'rejected', out.request, page.inboxHref) };
  }
  if (out.reason === 'reason_required') {
    return {
      status: 400,
      html: renderConfirmPage({
        request: out.request, action: out.action, approverId: out.approverId,
        token: page.token, actPath: page.actPath, refusal: 'reason_required',
      }),
    };
  }
  return { status: 200, html: renderResultPage(out.reason, out.request, page.inboxHref) };
}

// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The ADR-0043 action page's declarations: the action-link token's lifetime,
// the page's path, the outcome a redemption answers, and the page that outcome
// renders. A leaf module: it imports nothing from `../approval-service.ts`,
// which re-exports every name here it exported before.

import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import { validateActionParams } from '@objectstack/spec/ui';
import { renderConfirmPage, renderResultPage } from '../action-link-pages.js';
import { isPlatformAdminAddress } from '../approver-address.js';
import { enMessages, zhCNMessages } from '../translations/messages.js';
import type { ApprovalDisplay } from './approval-display.js';

/** Default lifetime of an actionable-link token (ADR-0043). */
export const ACTION_TOKEN_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * The ADR-0043 action page's path: where a link carrying a raw token
 * (`?token=`) points, and where the confirm page's form posts the token back.
 * Relative on purpose, as the self-hosted mount's form action is.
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
  // Nothing was decided and the link is not spent. `outputs_required`: an
  // approve the step takes only with information this page cannot collect.
  // `refused`: the decision was refused for any other reason.
  | { ok: false; reason: 'outputs_required' | 'refused'; request: ApprovalRequestRow }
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
 * Can this link's decision never be taken here, because the step takes an
 * approve only with decision outputs filled in? The page has no field for
 * them, so it is told before the link is spent, on the confirm page already.
 * {@link ApprovalService.decideNode} holds the rule; a reject needs none.
 */
export function approveNeedsOutputs(action: string, request: ApprovalRequestRow): boolean {
  return action === 'approve' && (request.decision_output_defs ?? []).some((d) => d.required === true);
}

/** A decision refused before anything was written, by the prefix the REST door reads it by too. */
export function isDecisionRefusal(err: unknown): boolean {
  return /^(VALIDATION_FAILED|INVALID_STATE|FORBIDDEN|RESUME_TARGET_LOST)\b/.test(String((err as Error)?.message ?? ''));
}

/** Reads the name a link's confirm page gives the approver slot it binds. */
export type ConfirmPageApproverName = (slot: string) => Promise<string | undefined>;

/**
 * The name of the approver `slot` binds, for the confirm page of its link: the
 * name the service gives that person everywhere (`resolveUserNames`), and for
 * the platform administrators' slot what it is called. `undefined` when no
 * name could be read; the page then says so in words, never the slot.
 */
export async function confirmPageApproverName(
  display: Pick<ApprovalDisplay, 'resolveUserNames'>,
  slot: string,
): Promise<string | undefined> {
  if (isPlatformAdminAddress(slot)) {
    return `${enMessages.approvalPlatformAdminSlotLabel} · ${zhCNMessages.approvalPlatformAdminSlotLabel}`;
  }
  return (await display.resolveUserNames([slot])).get(slot);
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
export async function actionRedemptionPage(
  out: ActionTokenOutcome,
  page: { token: string; actPath: string; inboxHref: string; approverName: ConfirmPageApproverName },
): Promise<{ status: number; html: string }> {
  if (out.ok) {
    return { status: 200, html: renderResultPage(out.action === 'approve' ? 'approved' : 'rejected', out.request, page.inboxHref) };
  }
  if (out.reason === 'reason_required') {
    return {
      status: 400,
      html: renderConfirmPage({
        request: out.request, action: out.action, approverName: await page.approverName(out.approverId),
        token: page.token, actPath: page.actPath, refusal: 'reason_required',
      }),
    };
  }
  return { status: 200, html: renderResultPage(out.reason, out.request, page.inboxHref) };
}

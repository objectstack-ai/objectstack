// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#42272] Send back is offered only where the send-back door takes it.
//
// The door (`ApprovalService.sendBack`) refuses, before any mutation, a step
// its flow gives no revise window: `ApprovalRuns.assertReviseEdge` wants a
// `revise` out-edge from the request's approval node into an
// `approval_revise` node (ADR-0044, #3823). A `revise` edge is optional, so an
// ordinary approve / reject flow has none. This module carries that one check
// to the page and to the caller who still reaches the door:
//
//  - `attachCanSendBack` serves `viewer.can_send_back` — true only for a
//    viewer `attachViewers` served `can_act` (the door's slot test) on a step
//    `assertReviseEdge` accepts. It ASKS `assertReviseEdge` itself, so the leaf
//    and the door cannot disagree on what a revise window is; any refusal,
//    an unreadable flow included, serves `false` (fail closed: the button is
//    hidden where the door would refuse).
//  - `sendBackRefused` is the refusal the door throws: the developer's English
//    `message`, unchanged, and the approver's half in their language as the
//    error's `userMessage` (`approvalSendBackUnsupported`), the channel the
//    reassign and remind refusals ride (`reassign-refusal-user-message.ts`,
//    `no-approver-note.ts`).
//
// A leaf module: it imports nothing from `../approval-service.ts`.

import type { ApprovalSentenceRender } from '../admin-rescue-note.js';
import { approvalMessageKey, interpolate } from '../approval-notification-text.js';
import { enMessages } from '../translations/messages.js';

/** The node a send-back of the stored request `raw` is judged at — the one `sendBack` passes `assertReviseEdge`. */
export function sendBackNodeOf(raw: any): string | null {
  return raw?.flow_node_id ?? raw?.current_step ?? null;
}

/**
 * The approver's sentence for a step whose flow gives no revise window. With
 * `render`, the reader's language; a pack that lacks it answers in English.
 */
export function sendBackUnsupportedUserMessage(render?: ApprovalSentenceRender): string {
  return (render ? render(approvalMessageKey('approvalSendBackUnsupported'), {}) : undefined)
    ?? interpolate(enMessages.approvalSendBackUnsupported, {});
}

/** The send-back door's refusal of such a step: `message` for the developer and the log, `userMessage` for the approver. */
export function sendBackRefused(message: string, render?: ApprovalSentenceRender): Error & { userMessage: string } {
  const err = new Error(message) as Error & { userMessage: string };
  err.userMessage = sendBackUnsupportedUserMessage(render);
  return err;
}

/** How many of the door's flow checks one read runs at once (a list read can serve hundreds of rows). */
export const SEND_BACK_CHECKS_AT_ONCE = 8;

/** The stored requests of a list whose viewer may decide them: those {@link attachCanSendBack} asks the door's check about. */
export function askedToSendBack(rows: readonly any[], raws: readonly any[]): any[] {
  return raws.filter((raw, i) => raw && rows[i]?.viewer?.can_act === true);
}

/**
 * Serve `viewer.can_send_back` on rows `attachViewers` has already decorated:
 * `rows[i]` was served from the stored `raws[i]`. Only a row whose viewer
 * `can_act` asks the door's check, so a list read asks it once per request the
 * caller may decide, never for the rest, and at most
 * {@link SEND_BACK_CHECKS_AT_ONCE} at a time.
 */
export async function attachCanSendBack(
  rows: readonly any[],
  raws: readonly any[],
  assertReviseEdge: (raw: any, nodeId: string | null) => Promise<void>,
): Promise<void> {
  const asked: number[] = [];
  rows.forEach((row, i) => {
    const viewer = row?.viewer;
    if (!viewer || typeof viewer !== 'object') return;
    viewer.can_send_back = false;
    if (viewer.can_act === true && raws[i]) asked.push(i);
  });
  for (let at = 0; at < asked.length; at += SEND_BACK_CHECKS_AT_ONCE) {
    await Promise.all(asked.slice(at, at + SEND_BACK_CHECKS_AT_ONCE).map(async (i) => {
      try {
        await assertReviseEdge(raws[i], sendBackNodeOf(raws[i]));
        rows[i].viewer.can_send_back = true;
      } catch {
        // Refused, or the flow could not be read: the door would refuse too.
      }
    }));
  }
}

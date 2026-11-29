// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7; #37766 slice N45] The publish gates that
 * report the opening check's conditions where a flow or an object goes
 * `active` (`approval-publish-check.ts` says what is judged).
 *
 * Added beside each type's owner gate through the metadata protocol's
 * `addAuthoringGate`: plugin-security owns the `object` slot, and the slot of
 * `registerAuthoringGate` holds one gate per type. An added gate runs on every
 * save and restore the owner gate runs on, and on the promotion of a draft,
 * which the owner gate does not run on. It judges an `active` write only.
 *
 * The refusal is a 400 `VALIDATION_FAILED`: `message` in `en`, the
 * diagnostic, and `userMessage` in the first locale the write door states
 * (`userTextLocales`), from the plugin's own catalog. A judge that fails is
 * logged and refuses nothing: the report is early notice, and the first
 * request is the rule.
 */

import type { OpeningGap } from './approval-opening-check.js';
import { publishRefusalText } from './approval-opening-refusal.js';
import type { PublishJudgement, PublishedItem } from './approval-publish-check.js';
import { MAX_PUBLISH_ROOTS } from './approval-publish-check.js';

/** The write context the gate reads: the slice of the protocol's `MetadataAuthoringGateContext` it consumes. */
export interface ApprovalPublishGateContext {
  type: string;
  name: string;
  state: 'draft' | 'active';
  body: unknown;
  userTextLocales?: readonly string[];
  /** A package publish's other `object` and `flow` drafts, which go `active` with this one. */
  pending?: { objects?: readonly unknown[]; flows?: readonly unknown[] };
}

/** The publish of a flow or an object that an approval could not open on is refused. */
export class ApprovalPublishRefusedError extends Error {
  readonly code = 'VALIDATION_FAILED';
  readonly status = 400;
  readonly statusCode = 400;
  /** The refusal addressed to the author, in the first locale the write door states; `message` stays in `en`. */
  readonly userMessage: string;
  readonly gaps: readonly OpeningGap[];

  constructor(gaps: readonly OpeningGap[], subject: { type: string; name: string }, userTextLocales?: readonly string[]) {
    super(publishRefusalText(gaps, subject, 'en'));
    this.name = 'ApprovalPublishRefusedError';
    this.gaps = gaps;
    const locale = userTextLocales?.find((l) => typeof l === 'string' && l.length > 0);
    this.userMessage = publishRefusalText(gaps, subject, locale ?? 'en');
  }
}

/** The protocol members the registration reads. */
interface PublishGateProtocol {
  addAuthoringGate?(type: string, gate: (ctx: ApprovalPublishGateContext) => Promise<void>): void;
}

/**
 * Add the `flow` and `object` publish gates to `protocol`. Feature-detected: a
 * protocol with no `addAuthoringGate` gets none, and the first request still
 * refuses. Returns `true` when added.
 */
export function registerApprovalPublishGates(
  protocol: unknown,
  judge: (item: PublishedItem) => Promise<PublishJudgement>,
  logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void },
): boolean {
  const p = protocol as PublishGateProtocol | null | undefined;
  if (!p || typeof p.addAuthoringGate !== 'function') return false;
  for (const type of ['flow', 'object'] as const) {
    p.addAuthoringGate(type, async (ctx) => {
      if (ctx.state !== 'active') return;
      let judgement: PublishJudgement;
      try {
        judgement = await judge({ type, name: ctx.name, body: ctx.body, ...(ctx.pending ? { pending: ctx.pending } : {}) });
      } catch (err: any) {
        logger?.warn?.('[approvals] the publish check could not judge a write; it is not refused, and the approval\'s first request still judges it (ADR-0162 item 7)', {
          type, name: ctx.name, error: err?.message ?? String(err),
        });
        return;
      }
      if (judgement.capped) {
        logger?.warn?.(`[approvals] the publish check judged the first ${MAX_PUBLISH_ROOTS} approval flows this write reaches and stopped; the rest are not judged here, and each approval's first request still judges it (ADR-0162 item 7)`, {
          type, name: ctx.name,
        });
      }
      if (judgement.gaps.length > 0) {
        throw new ApprovalPublishRefusedError(judgement.gaps, { type, name: ctx.name }, ctx.userTextLocales);
      }
    });
  }
  return true;
}

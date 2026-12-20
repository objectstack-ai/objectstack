// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Decision admissions — the check the service that owns an approval step
 * runs BEFORE a decision on it is recorded (ruling record 7344644972, option
 * A; the contract is `ApprovalDecisionAdmission` in
 * `@objectstack/spec/contracts`).
 *
 * The approvals service records a decision and only then resumes the owning
 * flow, so a rule the flow enforces in a node after the approval met a
 * decision already written: it could only fail the resume (`500
 * RESUME_FAILED`), leaving the request reading decided and the submitter
 * told nothing. An admission moves that rule in front of the record.
 *
 * Kept out of `approval-service.ts` (a new concern beside a file far past the
 * size where new concerns get their own module); the service holds one
 * {@link DecisionAdmissions} and asks it from `decideNode`, `sendBack` and
 * `recall` (ruling record 7447207335, letter A), after their own refusals and
 * before their first write.
 */

import type {
  ApprovalDecisionAdmission,
  ApprovalDecisionAdmissionInput,
  ApprovalDecisionVerb,
} from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';

/** The facts of a pending request an admission is asked about, as the row stores them. */
interface PendingRequestFacts {
  id?: unknown;
  process_name?: unknown;
  process_package?: unknown;
  flow_node_id?: unknown;
  current_step?: unknown;
  flow_run_id?: unknown;
  object_name?: unknown;
  record_id?: unknown;
  organization_id?: unknown;
  submitter_id?: unknown;
}

/** The decision being asked about, beside the request. */
export interface DecisionUnderAdmission {
  decision: ApprovalDecisionVerb;
  actorId: string | null;
  viaOverride: boolean;
  comment?: string;
}

const FLOW_PREFIX = 'flow:';

/** The flow name a request row's `process_name` (`flow:<name>`) carries, or `undefined`. */
function flowNameOf(raw: PendingRequestFacts): string | undefined {
  const process = raw.process_name;
  if (typeof process !== 'string' || !process.startsWith(FLOW_PREFIX)) return undefined;
  const name = process.slice(FLOW_PREFIX.length);
  return name === '' ? undefined : name;
}

const textOrNull = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

/** A non-blank string, trimmed of nothing, or `undefined` — the marking rule `userMessage` is read by. */
const marked = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/**
 * The refusal a decision admission answers: `403 FORBIDDEN` (the approvals
 * doors map the `FORBIDDEN:` prefix, and `status` / `code` ride the error for
 * every door that reads them), its English rule as the message and the
 * check's `userMessage` as the end user's text.
 */
export function decisionAdmissionRefusal(
  flow: string,
  decision: ApprovalDecisionVerb,
  refusal: unknown,
): Error & { status: number; code: string; userMessage?: string } {
  const r = (refusal ?? {}) as { userMessage?: unknown; message?: unknown };
  const userMessage = marked(r.userMessage);
  const rule = marked(r.message) ?? userMessage;
  // A recall is a withdrawal, not an approver's verdict: named as itself, and
  // a recall from the revision window leaves the request `returned`, not pending.
  const what = decision === 'recall' ? 'recall' : `${decision === 'revise' ? 'send-back' : decision} decision`;
  const state = decision === 'recall' ? 'the request is unchanged' : 'the request is still pending';
  const err = new Error(
    `FORBIDDEN: the service that owns flow '${flow}' refused this ${what} before it was recorded`
    + `${rule !== undefined ? `: ${rule}` : ''}${rule !== undefined && /[.!?。！？]$/.test(rule) ? '' : '.'}`
    + ` Nothing was recorded and ${state}.`,
  ) as Error & { status: number; code: string; userMessage?: string };
  err.status = 403;
  err.code = 'FORBIDDEN';
  if (userMessage !== undefined) err.userMessage = userMessage;
  return err;
}

/** The admissions one approvals service holds, keyed by the name of the flow each guards. */
export class DecisionAdmissions {
  private readonly byFlow = new Map<string, ApprovalDecisionAdmission>();

  /**
   * Register `admission`. One owner per flow: a second registration for a
   * flow name already held throws and replaces nothing. Returns the function
   * that removes this registration (and only this one).
   */
  register(admission: ApprovalDecisionAdmission): () => void {
    const flow = admission?.flow;
    if (typeof flow !== 'string' || flow.trim() === '') {
      throw new TypeError('registerDecisionAdmission: `flow` must name the flow whose approval steps the check guards');
    }
    if (typeof admission.check !== 'function') {
      throw new TypeError(`registerDecisionAdmission: the admission for flow '${flow}' declares no \`check\` function`);
    }
    if (this.byFlow.has(flow)) {
      throw new Error(
        `registerDecisionAdmission: flow '${flow}' already has a decision admission; one service owns a flow's `
        + 'approval steps, so the second registration is refused and the first one stands',
      );
    }
    this.byFlow.set(flow, admission);
    return () => {
      if (this.byFlow.get(flow) === admission) this.byFlow.delete(flow);
    };
  }

  /**
   * Ask the admission registered for the request's flow about one decision.
   * Resolves when it is admitted (or no admission guards the flow); throws
   * {@link decisionAdmissionRefusal} when it refuses. A check that throws
   * fails closed: its throw propagates as thrown. Asked BEFORE any write —
   * the caller's contract, not this function's.
   */
  async admit(raw: PendingRequestFacts, under: DecisionUnderAdmission, context: ExecutionContext): Promise<void> {
    const flow = flowNameOf(raw);
    if (flow === undefined) return;
    const admission = this.byFlow.get(flow);
    if (!admission) return;
    const input: ApprovalDecisionAdmissionInput = {
      requestId: String(raw.id ?? ''),
      flow,
      packageId: textOrNull(raw.process_package),
      nodeId: textOrNull(raw.flow_node_id ?? raw.current_step),
      runId: textOrNull(raw.flow_run_id),
      object: String(raw.object_name ?? ''),
      recordId: String(raw.record_id ?? ''),
      organizationId: textOrNull(raw.organization_id),
      submitterId: textOrNull(raw.submitter_id),
      decision: under.decision,
      actorId: under.actorId,
      viaOverride: under.viaOverride,
      ...(typeof under.comment === 'string' ? { comment: under.comment } : {}),
      context,
    };
    const refusal = await admission.check(input);
    if (refusal == null) return;
    throw decisionAdmissionRefusal(flow, under.decision, refusal);
  }
}

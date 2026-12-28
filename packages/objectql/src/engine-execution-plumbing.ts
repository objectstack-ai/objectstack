// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25522 cut 9] The caller-envelope builders of `ObjectQL`'s execution
 * plumbing, moved out of `engine.ts` whole: `buildSession` (the
 * `HookContext.session` a hook reads, WHO is calling), `buildProvenance` (the
 * `HookContext.provenance` envelope, WHERE a write came from), `buildEvalUser`
 * (the ADR-0068 `current_user` validation-time predicates read) and
 * `buildUser` (the `HookContext.user` shortcut).
 *
 * A MOVE, not a redesign. Each exported function below is the body of the
 * `ObjectQL` method of the same name as it stood, re-indented one level and
 * otherwise unedited: the same copy list, the same flags carried only when
 * set, and the same `undefined` for a context with nothing to say. Each
 * method's docblock stays on the method in `engine.ts`, which is still the
 * contract.
 *
 * What stays in the class: `executeWithMiddleware`, because ADR-0139 cites it
 * by `engine.ts#executeWithMiddleware`; `buildReferentialFieldClear` and
 * `claimReferentialCascadeDelete`, whose bodies are no longer than the call
 * (and, for the second, the host literal) moving them would cost.
 *
 * ## How the moved bodies reach the class
 *
 * None of the four reads a member of the engine: each is a function of the
 * `ExecutionContext` it is handed. So there is no host object here — there
 * is no shared state to hand over — and each method keeps its name,
 * modifiers, signature, docblock and position and calls the function of the
 * same name directly, as the member-free bodies of earlier cuts do
 * (`engine-validation-messages.ts#objectDisplayLabel`).
 *
 * This module imports nothing from the engine, so there is no module cycle at
 * run time, and nothing re-exports it, so the published surface does not
 * move.
 *
 * [#30053 codemod] A PRIVATE method's docblock has since moved here,
 * onto its function (`--hand-docs`, split by #30341),
 * and the class keeps none for it; a public or protected method's docblock
 * stays on the class, the contract, and its function keeps the placeholder.
 */

import { carryAdmittedSession, isRunCallerGuest, markRunCaller, readAgentChain, runCallerOf } from '@objectstack/core';
import type { HookContext } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';

/**
 * Build a HookContext.session from ExecutionContext — WHO is calling.
 *
 * Returns `undefined` when the context yields nothing session-worthy, which
 * keeps `!ctx.session` meaning exactly one thing for hooks: "no identity
 * envelope was supplied" — the bare-kernel / programmatic call that
 * caller-gating hooks skip for. A context carrying only write PROVENANCE
 * (`{ flowRunId }`, all an identity-less flow run has — #3712) is such a
 * case: it says what produced the write, not who is calling, and surfaces
 * through {@link buildProvenance} instead. Every real transport resolves
 * `positions` into the context, so an anonymous HTTP request still yields a
 * session and stays gated.
 */
export function buildSession(execCtx?: ExecutionContext): HookContext['session'] {
  if (!execCtx) return undefined;
  const session = {
    userId: execCtx.userId,
    // `organizationId` is the blessed developer-facing name for the caller's
    // active org (matches the `organization_id` column, `current_user`
    // RLS shape, and seed rows). It comes from `execCtx.tenantId`, which the
    // kernel resolves from `session.activeOrganizationId`. The deprecated
    // `session.tenantId` alias (#3280) was removed here in v16 (#3290) — the
    // driver-layer `execCtx.tenantId` knob is a separate axis and stays.
    organizationId: execCtx.tenantId,
    positions: execCtx.positions,
    accessToken: execCtx.accessToken,
    // Propagate system-elevated flag so hooks can distinguish engine
    // self-writes (e.g. approval status mirror) from genuine user writes.
    ...((execCtx as any).isSystem ? { isSystem: true } : {}),
    // Propagate the service-principal label (`ExecutionContext.actor`,
    // e.g. `svc:flow:<name>`) so a non-user write stays attributable in the
    // audit log — the writer's `userId ?? session.actor` fallback is dead
    // without this hop (the `ExecutionContext.actor` audit-attribution
    // contract, `@objectstack/spec` kernel/execution-context.zod.ts; #4366).
    ...(typeof (execCtx as any).actor === 'string' && (execCtx as any).actor
      ? { actor: (execCtx as any).actor }
      : {}),
    // Propagate the automation-suppression flag so the record-change trigger
    // can skip flow dispatch for seed/bulk writes (ADR: seed loads end-state
    // data, not user events). `skipAutomations` implies `skipTriggers` —
    // suppressing metadata hooks while still dispatching flows would leave
    // the "run automations & triggers" opt-out half-working (#2922).
    ...((execCtx as any).skipTriggers || (execCtx as any).skipAutomations ? { skipTriggers: true } : {}),
    // Propagate the full automation opt-out so `triggerHooks` can skip
    // metadata-bound hooks (import with "run automations" unchecked, undo).
    ...((execCtx as any).skipAutomations ? { skipAutomations: true } : {}),
    // Propagate the historical-import audit-preservation flag so the built-in
    // audit hook keeps a client-supplied updated_at/updated_by instead of
    // stamping now (#3493). Opt-in, server-set only.
    ...((execCtx as any).preserveAudit ? { preserveAudit: true } : {}),
  } as HookContext['session'];
  // Nothing to say about the caller → say nothing. An object whose every
  // property is `undefined` conveys no more than no session at all, and
  // returning it would turn "no caller" into "an anonymous caller".
  if (!Object.values(session as Record<string, unknown>).some((v) => v !== undefined)) return undefined;
  // [#26170] The caller's locale rides on a session that exists, so the
  // sandboxed body runner can answer a declared hook refusal in the caller's
  // language. It is asked AFTER the presence test on purpose: a locale alone
  // says how to speak, not who is speaking, and must not turn "no caller"
  // into a session either.
  const locale = (execCtx as { locale?: unknown }).locale;
  if (typeof locale === 'string' && locale.length > 0) (session as { locale?: string }).locale = locale;
  // [ADR-0151 D5 · O4] The principal's kind rides on the same existing session,
  // copied verbatim — never defaulted to 'human', so a context that lost its
  // kind reads as unstated rather than as a person — and asked after the
  // presence test for the reason `locale` is: what sort of caller is not who.
  const principalKind = execCtx.principalKind;
  if (principalKind !== undefined) session!.principalKind = principalKind;
  // [ADR-0095 D1] A write of a decided flow segment whose run began for no
  // caller: its `userId` is the decider, the segment's attribution user, and
  // the run-caller mark (`@objectstack/core`) says the run has no caller. The
  // mark rides the session so a run this write starts (the record-change
  // trigger) begins for no caller too; nothing else reads it here.
  // [ADR-0138] So does the guest the mark names for a run a guest's write
  // began: a run this write starts began for that guest too, with the guest's
  // organization facts the mark carries.
  const runCaller = runCallerOf(execCtx);
  const carried = runCaller === null || isRunCallerGuest(runCaller)
    ? markRunCaller(session as object, runCaller)
    : (session as object);
  // Which session admitted the caller, for a hook that asks whether it still
  // holds (`admitted-session.ts`, `@objectstack/core`).
  return carryAdmittedSession(execCtx, carried) as HookContext['session'];
}

/**
 * Build the HookContext.provenance envelope — WHERE this write came from.
 *
 * Deliberately separate from {@link buildSession}: provenance is server-
 * stamped, evaluated by no security middleware, and can exist with no
 * identity beside it. A schedule-triggered flow run resolves no principal
 * yet still owns its writes, and that is the case the approvals record lock
 * needs to recognize (#3456 / #3712).
 *
 * `attributedUserId` rides the SAME envelope for the same reason (#4586):
 * a better-auth-originated write authorizes as the system, so the human who
 * triggered it must reach the audit writer WITHOUT appearing in `session` —
 * where every caller-gating hook would read them as the caller. Attribution
 * here, authorization in `session`/`isSystem`, never the two mixed.
 *
 * `performedByClientId` rides it for the THIRD time on the same reasoning
 * (#17022, ADR-0090 D10 rule 4): an MCP OAuth agent's write authorizes as
 * the human it acts for, so the acting client can only reach the audit
 * writer through a channel that is not `session` — putting it there would
 * make every caller-gating hook read the client as the caller, which is the
 * opposite of what the delegation means. This copy list is the whole reason
 * the field is not inert: `HookContext` is built from a CLOSED literal whose
 * `provenance` value is exactly what this function returns, so a key
 * declared on `hook.zod.ts` and missing here is declared and never
 * populated (ADR-0049).
 *
 * `impersonatedBy` rides it for the FOURTH time: an impersonation session's
 * write authorizes as the impersonated user, so the administrator at the
 * keyboard reaches the audit writer here and never through `session`, where
 * every caller-gating hook would read the administrator as the caller.
 *
 * `performedByAgentId`, `performedByConversationId` and
 * `performedByConfirmationId` ride it on the reasoning of
 * `performedByClientId`: the server-constructed in-product AI path writes AS
 * the signed-in person, so the AI that performed the write reaches the audit
 * writer here, never through `session` (ADR-0090 D10 rule 4, as the owner's
 * ruling on objectstack-ai/cloud#3826 reads it; #33786). Each is copied from
 * its `ExecutionContext.performedBy` sibling and nothing else.
 *
 * `performedByRunId` rides beside `performedByAgentId` on the same reasoning
 * (ADR-0164 D6, #40904): an agent run writes AS the person who started it,
 * and the run id is what tells that write from a chat's in the audit row.
 *
 * `agentChain` rides it as one object (ADR-0165 D6): the agent runs a write
 * descends from, which the agent record trigger reads for its bounds. It is
 * provenance and nothing in `session` needs it; the record-change trigger
 * copies it into a flow run's context from here.
 *
 * `approvalRestoreRequestId` and `approvalRestoreFlowName` ride it so the
 * record-change trigger can tell an approval's restore of its record, and
 * hold back that approval's own flow from it (ADR-0019 amendment R4 ▲5).
 * Server-set by the approvals plugin on its one system-context update; read
 * here from a system context alone, and spent on that write
 * ({@link withoutApprovalRestoreMark}).
 */
export function buildProvenance(execCtx?: ExecutionContext): HookContext['provenance'] {
  const flowRunId = (execCtx as any)?.flowRunId;
  // [ADR-0162 D5, "the hold"] The root run of `flowRunId`'s tree rides beside
  // it, and only beside it: a root run id with no run id is no run's write.
  const flowRootRunId = flowRunId ? (execCtx as any)?.flowRootRunId : undefined;
  const attributedUserId = (execCtx as any)?.attributedUserId;
  const performedBy = (execCtx as any)?.performedBy;
  const performedByClientId = performedBy?.clientId;
  const performedByAgentId = performedBy?.agentId;
  const performedByConversationId = performedBy?.conversationId;
  const performedByConfirmationId = performedBy?.confirmationId;
  const performedByRunId = performedBy?.runId;
  const impersonatedBy = (execCtx as any)?.impersonatedBy;
  // [ADR-0019 amendment R4 ▲5, #40399] The approval's own write: surfaced
  // only from a system context, which the approvals plugin's restore writes
  // under, so an ordinary caller's context naming it surfaces nothing; the
  // own flow's name rides only beside the request id.
  const approvalRestoreRequestId = execCtx?.isSystem === true ? (execCtx as any)?.approvalRestoreRequestId : undefined;
  const approvalRestoreFlowName = approvalRestoreRequestId ? (execCtx as any)?.approvalRestoreFlowName : undefined;
  // [ADR-0165 D6] The agent chain, copied unchanged: a well-formed chain as a
  // copy of its four members, anything else that is there as it is, so the
  // agent record trigger (its one reader) sees a malformed value and fails
  // closed on it rather than reading "no chain" and restarting the count.
  const agentChain = agentChainForHook(execCtx?.agentChain);
  if (
    !flowRunId && !attributedUserId && !performedByClientId && !performedByAgentId
    && !performedByConversationId && !performedByConfirmationId && !performedByRunId && !impersonatedBy
    && !approvalRestoreRequestId && agentChain === undefined
  ) return undefined;
  return {
    ...(flowRunId ? { flowRunId: String(flowRunId) } : {}),
    ...(flowRootRunId ? { flowRootRunId: String(flowRootRunId) } : {}),
    ...(approvalRestoreRequestId ? { approvalRestoreRequestId: String(approvalRestoreRequestId) } : {}),
    ...(approvalRestoreFlowName ? { approvalRestoreFlowName: String(approvalRestoreFlowName) } : {}),
    ...(attributedUserId ? { attributedUserId: String(attributedUserId) } : {}),
    ...(performedByClientId ? { performedByClientId: String(performedByClientId) } : {}),
    ...(performedByAgentId ? { performedByAgentId: String(performedByAgentId) } : {}),
    ...(performedByConversationId ? { performedByConversationId: String(performedByConversationId) } : {}),
    ...(performedByConfirmationId ? { performedByConfirmationId: String(performedByConfirmationId) } : {}),
    ...(performedByRunId ? { performedByRunId: String(performedByRunId) } : {}),
    ...(impersonatedBy ? { impersonatedBy: String(impersonatedBy) } : {}),
    ...(agentChain !== undefined ? { agentChain } : {}),
  };
}

/**
 * [ADR-0165 D6] The hook face of `ExecutionContext.agentChain`: `undefined`
 * when the envelope carries none, a copy holding the four members when it
 * carries a chain, and the value as it is otherwise (`readAgentChain`).
 */
function agentChainForHook(value: unknown): NonNullable<HookContext['provenance']>['agentChain'] | undefined {
  const reading = readAgentChain(value);
  if (reading.kind === 'none') return undefined;
  if (reading.kind === 'chain') return { ...reading.chain };
  return value as NonNullable<HookContext['provenance']>['agentChain'];
}

/**
 * Build the acting-user object (ADR-0068 EvalUser shape) surfaced to
 * validation-time predicates as `current_user` — notably per-option
 * `visibleWhen` authorization gating (objectui#2284). Returns undefined for
 * system / unauthenticated writes, where membership predicates then fail-open.
 */
export function buildEvalUser(
  execCtx?: ExecutionContext,
): { id: string; positions: string[]; organizationId: string | null } | undefined {
  if (!execCtx || execCtx.userId == null) return undefined;
  return {
    id: String(execCtx.userId),
    positions: execCtx.positions ?? [],
    organizationId: execCtx.tenantId != null ? String(execCtx.tenantId) : null,
  };
}

/**
 * Build the `HookContext.user` shortcut — the ergonomic "current user"
 * object surfaced to JS hooks. Carries `organizationId` (the blessed name
 * for the caller's active org, identical to `session.organizationId` and
 * `current_user.organizationId`) so a hook author who needs "the current org
 * to filter by" writes `ctx.user.organizationId` with zero relearning (#3280).
 *
 * Returns undefined for system / unauthenticated writes (no acting user) —
 * hooks that need an org regardless of a resolved user read
 * `ctx.session.organizationId`, which is populated whenever a session is.
 */
export function buildUser(execCtx?: ExecutionContext): HookContext['user'] {
  if (!execCtx || execCtx.userId == null) return undefined;
  return {
    id: String(execCtx.userId),
    ...(execCtx.email ? { email: execCtx.email } : {}),
    // Always equals `session.organizationId` (both from `execCtx.tenantId`).
    // Undefined on unscoped (platform/community) calls.
    ...(execCtx.tenantId != null ? { organizationId: String(execCtx.tenantId) } : {}),
  };
}

/**
 * [ADR-0019 amendment R4 ▲5, #40399] `context` without the approval's
 * own-write mark (`approvalRestoreRequestId`, `approvalRestoreFlowName`):
 * the same object when it carries neither, else a copy with every other key.
 * The mark is spent on the update the approvals plugin names it on: every
 * repository a scoped api builds over a context (a hook's `ctx.api`, its
 * `sudo()`, the platform's own system api) writes without it, so a write a
 * hook makes while the restore runs is an ordinary write.
 */
export function withoutApprovalRestoreMark<T extends ExecutionContext | undefined>(context: T): T {
  if (!context || (context.approvalRestoreRequestId === undefined && context.approvalRestoreFlowName === undefined)) return context;
  const { approvalRestoreRequestId: _request, approvalRestoreFlowName: _flow, ...rest } = context;
  return rest as T;
}

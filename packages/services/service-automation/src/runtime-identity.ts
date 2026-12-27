// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { AutomationContext } from '@objectstack/spec/contracts';
import { recordChangeTriggerHookEvents } from '@objectstack/spec/automation';
import { SystemFieldName } from '@objectstack/spec/system';
import { AuthzPostureSchema, type AuthzPosture } from '@objectstack/spec/security';
import type { ExecutionContext, PermissionSetAddressParsed } from '@objectstack/spec/kernel';
import { appAutomationOwnerOf, markFlowWriteReferenceCheck, markRunCaller, runCallerGuest, withAppAutomationOwner, withTriggeringRecord, type RunCaller, type TriggeringRecord } from '@objectstack/core';
import { markGuardRefusal } from './guard-refusal.js';
import { readRootRun, recordOf } from './root-run.js';
import { runAgentChain } from './run-agent-chain.js';

/**
 * [ADR-0090 D10] The delegation a run started by an OAuth-delegated agent
 * carries: the person the agent acts for, in the kernel
 * `ExecutionContext.onBehalfOf` shape ({@link runOnBehalfOf}).
 */
export type RunDelegation = NonNullable<ExecutionContext['onBehalfOf']>;

/**
 * The IDENTITY envelope a flow's data nodes pass to ObjectQL as
 * `options.context` when the run resolves a principal. A structural subset of
 * the kernel `ExecutionContext`, so it is directly assignable to the engine's
 * `context` option: always `isSystem`, plus the optional `userId`/`tenantId` of
 * the acting user, and the `positions` / `permissions` the security middleware
 * reads for a non-system principal — always on a `runAs:'user'` run, on a
 * user-less `runAs:'system'` run, and never on a `runAs:'system'` run that
 * names a user (see {@link positions}).
 */
export interface RunIdentityContext {
  /** Elevated, RLS-bypassing system principal (full access) when true. */
  isSystem: boolean;
  /**
   * Service-principal label for audit attribution (`ExecutionContext.actor`,
   * ADR-0014 D2): `svc:flow:<flowName>` on a `runAs:'system'` run. It names
   * WHICH automation performed the write (ADR-0118 D5's "related field", not a
   * second actor spelling); the acting human, when the trigger resolved one,
   * rides {@link userId} beside it. Without at least one of the two the audit
   * writer records `user_id=null, actor=null` and the history UI renders
   * "Unknown user" (#4366). Attribution only — no security middleware keys on
   * it.
   */
  actor?: string;
  /**
   * Acting user id. On a `runAs:'user'` run it drives owner/role RLS. On a
   * `runAs:'system'` run it is carried through from the trigger when one
   * resolved a user (#5494), and after an approval decision it is the decider
   * (ruling 6267719791 Q1 A): elevation and anonymity are separate choices
   * (ADR-0073's authorization-vs-attribution axes; the #3783 approvals-mirror
   * `{ isSystem: true, userId }` shape), and the security middleware's
   * `isSystem` short-circuit precedes every gate that reads `userId`, so under
   * elevation it grants nothing — it only keeps the run's writes attributable
   * (`created_by`/`updated_by` audit stamps, `sys_audit_log` actor) and lets
   * record-change flows fired by those writes resolve the same triggering
   * human instead of being refused user-less (#3760).
   */
  userId?: string;
  /**
   * Acting user's role names (RLS parity with a direct REST request). Always
   * present on a `runAs:'user'` run, and `[]` on a user-less `runAs:'system'`
   * run. ABSENT on a `runAs:'system'` run that names a user, with
   * {@link permissions}: the run's own operations never read them (the
   * security middleware's `isSystem` short-circuit precedes every gate that
   * does), and a `runAs:'user'` hook fired by one of its writes de-elevates to
   * this context, whose carried arrays the hook keeps verbatim. Carried empty,
   * they ran that hook on the member baseline; absent, the hook resolves the
   * named user's own grants in {@link tenantId}, as that user's own request
   * resolves them (ruling 6271152775 on the approvals writes, applied here).
   */
  positions?: string[];
  /**
   * Acting user's explicit permission-set names. Present and absent exactly as
   * {@link positions} is: the hook seed resolves a user's grants only when
   * this one is absent.
   */
  permissions?: string[];
  /**
   * [ADR-0150 D3] The `(package, name)` address of each permission set the
   * acting user holds, the kernel `ExecutionContext.permissionSetAddresses`:
   * the security plugin resolves {@link permissions} through it, so a name two
   * packages ship resolves to the set the user was granted. Carried with
   * {@link permissions} and only with them ({@link runPermissionSetAddresses}).
   */
  permissionSetAddresses?: PermissionSetAddressParsed[];
  /**
   * The acting user's fellow-organization peers, the user included: the value
   * RLS reads as `current_user.org_user_ids` (`sys_user_org_members` and every
   * other `id in current_user.org_user_ids` policy). Present on a
   * `runAs:'user'` run whose setup seeded it ({@link runOrgUserIds}); a policy
   * that reads it compiles `unresolved-variable` and drops out without it, so
   * the run would see only the rows its other policies admit. Never set on a
   * `runAs:'system'` run, whose `isSystem` short-circuit precedes every policy.
   */
  org_user_ids?: string[];
  /**
   * The acting user's unique email: the value RLS reads as
   * `current_user.email` (an owner policy such as
   * `assignee == current_user.email`). Present on a `runAs:'user'` run whose
   * context carries it ({@link AutomationContext.email}, seeded at run setup);
   * a policy that reads it drops out without it, so the run would be refused
   * on every row only such a policy admits. Never set on a `runAs:'system'`
   * run, whose `isSystem` short-circuit precedes every policy.
   */
  email?: string;
  /**
   * The acting user's posture rung (ADR-0095 D2/D3), the kernel
   * `ExecutionContext.posture`: what the readers keyed on the rung read, the
   * ledger's deployment-level rows among them (`PLATFORM_ADMIN` alone is
   * served those). Present on a `runAs:'user'` run whose setup seeded it
   * ({@link runPosture}); without it every such reader answers as for a
   * principal below the rung, which narrows. On a `runAs:'system'` run that
   * names a user it is carried when the run context carries it: the
   * organization wall (plugin-security) judges such a run by that user's
   * door, the platform operator's crossing included, while every other reader
   * stands down for `isSystem`.
   */
  posture?: AuthzPosture;
  /**
   * [ADR-0151 D3] `'agent'` when the acting user is an AI service account, the
   * kernel `ExecutionContext.principalKind`: the security plugin then applies
   * the agent ceiling and withholds the member baseline. Present on a
   * `runAs:'user'` run whose setup seeded it ({@link runPrincipalKind}).
   *
   * [ADR-0151 Non-goals; ruling record 6812617393] Present on a
   * `runAs:'system'` run too, when the run context carries it: the account a
   * door admitted to start the elevated run stays named as an agent on every
   * write the run makes. Attribution there, like {@link actor}: the
   * `isSystem` short-circuit precedes every gate that reads the kind, so it
   * narrows and widens nothing for the run's own operations; a hook reads it
   * off its session (ADR-0151 D5), and a `runAs:'user'` hook one of the
   * run's writes fires de-elevates to an agent's context, never a person's.
   *
   * [ADR-0138] `'guest'` on a `runAs:'system'` run that began for the guest
   * principal and names no user ({@link SeededRunContext.beganForGuest}): the
   * organization wall (plugin-security) judges the run's operations as the
   * guest entry, the caller its elevated hook under the same write is judged
   * as.
   */
  principalKind?: 'agent' | 'guest';
  /**
   * [ADR-0090 D10] The person an OAuth-delegated agent acts for, the kernel
   * `ExecutionContext.onBehalfOf`: a run a delegated agent started runs as that
   * delegation, so the security plugin bounds each of its data operations by
   * the agent's scope ceiling ({@link permissions}, with
   * {@link principalKind} `'agent'`) AND by the delegator's own grants, the
   * intersection the same agent's direct request meets. Present on both arms
   * when the run context carries it ({@link runOnBehalfOf}). On a
   * `runAs:'system'` run it is attribution and the organization wall's
   * delegator, beside the ceiling a `runAs:'user'` hook the run's writes fire
   * de-elevates to: that hook keeps the carried ceiling verbatim, so it is
   * bounded as the agent is, never by the delegator's grants alone.
   */
  onBehalfOf?: RunDelegation;
  /**
   * [ADR-0090 D10 rule 4] The OAuth client of the delegated agent that
   * started the run, the kernel `ExecutionContext.performedBy` in the shape
   * the /mcp OAuth door stamps on that agent's own request: ObjectQL copies
   * it onto each write's provenance, and the audit writer records it as
   * `performed_by` beside the person as `on_behalf_of`, as it records the
   * agent's direct write. Carried on both arms, and only beside
   * {@link onBehalfOf} ({@link runPerformedBy}). Attribution only: no
   * security middleware reads it, so it neither widens nor narrows what the
   * run may touch.
   */
  performedBy?: { clientId: string };
  /**
   * [ADR-0093 D8.1, as amended] Every organization the acting user holds a
   * current membership in, the kernel `ExecutionContext.accessible_org_ids`:
   * what the organization wall reads, under every posture — a person's data
   * access requires a current membership in the organization. Present on a
   * `runAs:'user'` run whose context carries it (the launch door hands the
   * request's; run setup resolves it otherwise, {@link runAccessibleOrgIds});
   * the wall then judges the run as it judges the same user's request. On a
   * `runAs:'system'` run that names a user it is carried when the run context
   * carries it: elevation lifts the user's business rules, never the
   * organization wall, which plugin-security holds the run to (ADR-0095 D1),
   * and under `group` the engine scopes the run's driver calls by this set.
   */
  accessible_org_ids?: string[];
  /** Acting user's tenant/org id. */
  tenantId?: string;
  /**
   * The run performing this operation (#3456). Provenance only — it is not part
   * of the identity the security middleware evaluates, so it neither widens nor
   * narrows what the run may touch. Hooks use it to recognize a run's writes to
   * state that run itself opened (the approvals record lock).
   */
  flowRunId?: string;
  /**
   * The root run of the tree {@link flowRunId} belongs to (ADR-0162 Execution
   * item 7, "The root run"), carried as the kernel
   * `ExecutionContext.flowRootRunId`. Provenance only, like
   * {@link flowRunId}: the approvals plugin's hold between two steps lets
   * through the writes of any run of the approval, which it knows by this id
   * (ADR-0162 D5). Carried only beside {@link flowRunId}, and absent on a run
   * the engine could not place in a tree.
   */
  flowRootRunId?: string;
  /**
   * The administrator who made the write that started this run from an
   * impersonation session ({@link AutomationContext.impersonatedBy}), carried
   * as the kernel `ExecutionContext.impersonatedBy` so the audit writer names
   * them on the run's writes. Attribution only, like {@link flowRunId}: it
   * neither widens nor narrows what the run may touch.
   */
  impersonatedBy?: string;
  /**
   * [ADR-0165 D6] The agent chain the write that started this run descended
   * from ({@link AutomationContext.agentChain}), carried as the kernel
   * `ExecutionContext.agentChain` onto every data operation of the run, on
   * both arms, so a write the run makes is known as one an agent run led to.
   * Provenance only, like {@link flowRunId}: it neither widens nor narrows
   * what the run may touch. Absent on a run no chained write started, and on
   * every segment a person's decision resumed.
   */
  agentChain?: AutomationContext['agentChain'];
}

/**
 * Thrown when a run whose effective identity is the #1888 *unscoped* case tries
 * to perform a data operation (#3760).
 *
 * The refusal is the point: an effective `runAs:'user'` with no resolvable
 * trigger user used to execute its data nodes UNSCOPED — the data security
 * middleware then skipped a context with no principal, so the run read and
 * wrote EVERY row of EVERY tenant. Since ADR-0096 D5 that middleware refuses
 * such a context itself (`403 PERMISSION_DENIED`, every verb); this refusal
 * runs first, names the run and the remedy, and holds on a kernel with no
 * security plugin. `runAs:'user'` is an access-NARROWING declaration, and
 * ADR-0049's standing rule is that failing to resolve a narrowing declaration
 * must never resolve to a grant. So the operation is refused instead.
 *
 * Note this is strictly narrower than elevating to `isSystem`: the security
 * middleware's `isSystem` short-circuit fires BEFORE the package-managed-row,
 * system-row, audience-anchor and delegated-admin gates, so "unscoped" was
 * never equivalent to "system" and quietly re-badging these runs as system
 * would have WIDENED them.
 */
export class UnscopedRunDataAccessError extends Error {
  readonly code = 'AUTOMATION_UNSCOPED_RUN_DATA_ACCESS';

  constructor(context?: AutomationContext) {
    const where = [
      context?.object ? `object '${context.object}'` : undefined,
      context?.event ? `event '${context.event}'` : undefined,
      context?.flowRunId ? `run '${context.flowRunId}'` : undefined,
    ]
      .filter(Boolean)
      .join(', ');
    super(
      `[runAs] refusing a data operation${where ? ` (${where})` : ''}: this run's effective runAs is ` +
        `'user' but no trigger user could be resolved, so the operation cannot be restricted to a user. Without one it would carry no principal: ` +
        `refused by the security plugin where one is composed, unscoped where none is. Declare \`runAs: 'system'\` on the ` +
        `flow to make the elevation explicit and intended, or arrange for the trigger to supply a user ` +
        `(a write made with a system context carries none). (ADR-0049)`,
    );
    this.name = 'UnscopedRunDataAccessError';
    // #3863 — a guard refusal, so a `fault` edge must not route it. Elevation
    // is the thing being refused; letting a handler swallow it would turn one
    // declared edge into an opt-out from the ADR-0049 scoping check.
    markGuardRefusal(this);
  }
}

/**
 * What a flow's data nodes pass to ObjectQL as `options.context`: exactly the
 * envelope {@link resolveRunDataContext} returns — `isSystem: true` for a
 * `runAs:'system'` run, the triggering user's principal for a `runAs:'user'`
 * run. A run that resolves no principal is handed no context at all; it is
 * refused ({@link UnscopedRunDataAccessError}).
 */
export interface RunDataContext extends RunIdentityContext {
  /**
   * The run's {@link AutomationContext.locale} — the language of the person
   * who started it — carried as `ExecutionContext.locale`, the field a record
   * door's write carries. The engine words a refused write in it through its
   * one translation hook (an authored rule's
   * `objects.<o>._validations.<rule>.message`, the built-in catalog, a
   * `DELETE_RESTRICTED` sentence's labels), so a flow's write node meets the
   * refusal the same request's record save would, and hands it to the run's
   * caller as `innerRefusal.message`. Nothing here translates: absent on a run
   * no person started, which keeps the authored text. Presentation, not
   * identity: no security middleware keys on it, on either `runAs` arm.
   */
  locale?: string;
}

/**
 * A flow run's {@link AutomationContext} as run setup leaves it: the context
 * the trigger supplied, plus the identity facts the engine seeds for a
 * `runAs:'user'` run. `FlowEvaluation#resolveRunContext` is the only writer.
 *
 * `org_user_ids` is the request path's peer list, from the same resolver: the
 * automation plugin bridges the engine's grants resolver to
 * `@objectstack/core`'s `resolveUserAuthzGrants`, which `resolveAuthzContext`
 * also seeds a request's `org_user_ids` through. So it is the members of the
 * run's organization (`tenantId`) plus the acting user, or the acting user
 * alone when the run has no organization, exactly as a request in that
 * organization answers. It rides the run context from setup on: into every
 * data node through {@link resolveRunDataContext}, into a `subflow` / `map`
 * child with the rest of the parent's context, and through a suspension with
 * the persisted context, the way `positions` / `permissions` do.
 */
export interface SeededRunContext extends AutomationContext {
  org_user_ids?: string[];
  /**
   * [ADR-0093 D8.1, as amended] The acting user's membership set, as the
   * same resolver reports it (`resolveUserAuthzGrants`' `accessible_org_ids`,
   * which `resolveAuthzContext` copies onto a request's context). A context
   * that already carries one keeps it — the launch door hands the request's,
   * and a `subflow` / `map` child inherits its parent's — and run setup
   * resolves it for one that does not, taking an empty set when that
   * resolution fails (a membership it cannot read is not a current one). It
   * is the acting user's fact, so the decision switch removes it with the rest
   * and resolves the decider's.
   */
  accessible_org_ids?: string[];
  /**
   * [ADR-0150 D3] The acting user's permission-set addresses, as the same
   * resolver reports them (`resolveUserAuthzGrants`' own field). Seeded with
   * the positions and permission sets, and removed with them by the decision
   * switch: they address those names and nothing else. The posts each one
   * states are dropped when the run goes on after a pause
   * (`resumed-run-posts.ts`).
   */
  permissionSetAddresses?: PermissionSetAddressParsed[];
  /**
   * The acting user's posture rung, as the same resolver derives it for the
   * same user's request (`resolveUserAuthzGrants`, which
   * `resolveAuthzContext` copies onto a request's `ExecutionContext.posture`).
   * Seeded with the positions and permission sets it was derived from, and
   * only with them: a context that carries its own grants (a door's resolved
   * envelope, an agent's narrowed ceiling) gets no rung from a re-resolution,
   * so a rung never stands beside grants it was not derived from. It rides
   * the run context as `org_user_ids` does, and the decision switch removes
   * it with the rest of the trigger user's facts.
   */
  posture?: AuthzPosture;
  /**
   * [ADR-0151 D3] `'agent'` when the acting user is an AI service account, as
   * the same resolver reports it (`resolveUserAuthzGrants`' `principalKind`).
   * Seeded with the positions and permission sets, and removed with them by
   * the decision switch: it is the acting user's fact. A `runAs:'system'` run
   * resolves no grants, so the kind its launch door forwarded is the one it
   * keeps (`seedRunGrants`), until a decision moves the run to a decider.
   */
  principalKind?: 'agent';
  /**
   * [ADR-0090 D10] The person an OAuth-delegated agent acts for, forwarded by
   * the launch door beside the agent's scope ceiling (its `permissions`) and
   * {@link principalKind} `'agent'`: the run runs as that delegation, on both
   * arms, through a pause and into every `subflow` / `map` child, which
   * inherit the parent's context. Run setup never resolves the person's own
   * grants in the ceiling's place (`seedRunGrants`): a delegated run that
   * carries no ceiling runs on an empty one. Removed, with the rest of the
   * trigger's facts, by a decision that moves the run to a decider, who acts
   * for themselves.
   */
  onBehalfOf?: RunDelegation;
  /**
   * [ADR-0090 D10] The OAuth client of the delegated agent that started the
   * run, forwarded by the launch door beside {@link onBehalfOf}. Read by the
   * resume doors (`suspendedRunDelegation`): a delegated agent resumes only a
   * run that carries its own delegation. Carried onto every data operation
   * beside the delegation as the performer the audit row names
   * ({@link RunIdentityContext.performedBy}, ADR-0090 D10 rule 4). Removed
   * with {@link onBehalfOf} by a decision, and set to the deciding agent's
   * client by a decision that agent makes.
   */
  performedBy?: { clientId: string };
  /**
   * Who TRIGGERED the run, recorded when a human decision moved the run's
   * acting identity (`userId`) to the decider (ruling A on `FlowSchema.runAs`;
   * `FlowEvaluation#resolveDecisionSegmentContext` is the only writer).
   * `null` when the trigger resolved no user. Set on the first switch and kept
   * by every later one, and persisted with the rest of the context through a
   * later pause, so the run's history names its trigger however many
   * decisions it has passed. Absent until a switch: `userId` is then still the
   * trigger user ({@link runTriggerUserId}).
   */
  triggerUserId?: string | null;
  /**
   * The run began for no caller although it names a user: a run that a write
   * of a decided segment of a run that began for no caller started (the
   * record-change trigger sets it, from the run-caller mark on the write's hook
   * session). Its `userId` is that writer — its attribution user and, for every
   * reader of the run's trigger user (`runTriggerUserId`: an approval's
   * submitter, the run-state reader, the run history), its trigger user, as on
   * any run a write starts. Only the organization wall reads this fact: the run
   * is not judged by the writer's wall, and run setup and the run's data
   * context take none of the writer's organization facts. Persisted with the
   * run's context; no launch door can spell it.
   */
  beganForNoCaller?: true;
  /**
   * [ADR-0138] The run began for the guest principal: a record-change run
   * fired by a write the guest made (a public form submission, a write through
   * an anonymous door). The record-change trigger sets it, beside the guest's
   * own organization facts ({@link tenantId}, {@link accessible_org_ids}) as the
   * write carried them. The run still runs its own declared posture: a
   * `runAs: 'system'` run's steps run elevated, and each is judged at the
   * organization wall as the guest's elevated hook under the same write is
   * ({@link resolveRunDataContext} names the guest as the caller). The run
   * shows it as its origin ({@link runOriginOf}). Persisted with the run's
   * context and kept by a decision that moves the run to a decider; no launch
   * door spells it.
   */
  beganForGuest?: true;
  /**
   * [ADR-0138] The organization facts of the guest a run began for, kept under
   * their own key once the run names a user who is not its caller: a decision
   * that moves the run to a decider records them here as the run carried them
   * (`tenantId`, `accessible_org_ids`), and the record-change trigger sets them
   * on a run that a write of such a segment starts. The organization wall
   * judges every such segment at the guest's boundary with these facts
   * ({@link runDecidedSegmentCaller}); the decider is the segment's
   * attribution user only, and the decider's organizations never stand in
   * for them. Persisted with the run's context; no launch door spells it.
   */
  guestOrganization?: { tenantId?: string; accessible_org_ids?: string[] };
}

/**
 * The guest's organization facts a decision keeps for a run that began for the
 * guest ({@link SeededRunContext.guestOrganization}): the ones already kept,
 * else the facts the run carries while it runs for the guest. `undefined` for
 * a run no guest's write began.
 */
export function runGuestOrganization(
  context: AutomationContext | undefined,
): { tenantId?: string; accessible_org_ids?: string[] } | undefined {
  if (!runBeganForGuest(context)) return undefined;
  const seeded = context as SeededRunContext;
  const kept = seeded.guestOrganization;
  const source = kept && typeof kept === 'object' ? kept : runIsForGuest(context) ? seeded : {};
  const guest = runCallerGuest(source);
  return {
    ...(guest.tenantId !== undefined ? { tenantId: guest.tenantId } : {}),
    ...(guest.accessible_org_ids !== undefined ? { accessible_org_ids: [...guest.accessible_org_ids] } : {}),
  };
}

/** Did the run begin for no caller although it names a user ({@link SeededRunContext.beganForNoCaller})? */
export function runBeganForNoCaller(context: AutomationContext | undefined): boolean {
  return (context as SeededRunContext | undefined)?.beganForNoCaller === true;
}

/** Did the run begin for the guest principal ({@link SeededRunContext.beganForGuest})? */
export function runBeganForGuest(context: AutomationContext | undefined): boolean {
  return (context as SeededRunContext | undefined)?.beganForGuest === true;
}

/**
 * Does the run run for the guest as its own user: it began for the guest
 * principal ({@link runBeganForGuest}) and names no user and no caller a
 * decision recorded ({@link runDecidedSegmentCaller}), so it is the run up to
 * a human decision. The data context a `runAs: 'system'` run's operations are
 * judged in then names the guest itself ({@link resolveRunDataContext}); once
 * the run names a user (a decider, or the writer of a decided segment whose
 * write started it), it carries the guest as its run-caller mark instead, and
 * is judged at the same boundary. A `subflow` or `map` step reads the wider
 * fact, {@link runBeganForGuest}, in every segment
 * (`child-flow-start-admission.ts`).
 */
export function runIsForGuest(context: AutomationContext | undefined): boolean {
  if (!runBeganForGuest(context)) return false;
  if (typeof context?.userId === 'string' && context.userId !== '') return false;
  if (runBeganForNoCaller(context)) return false;
  return !Object.prototype.hasOwnProperty.call(context, 'triggerUserId');
}

/**
 * The origin a run shows on its record and in its history: `'guest'` for a
 * run that began for the guest principal ({@link runBeganForGuest}), and
 * `undefined` for every other run, whose trigger user (or its absence) says
 * who it began for.
 */
export function runOriginOf(context: AutomationContext | undefined): 'guest' | undefined {
  return runBeganForGuest(context) ? 'guest' : undefined;
}

/**
 * The run's trigger user: {@link SeededRunContext.triggerUserId} once a
 * decision switch recorded it (`undefined` for a trigger that resolved no
 * user), and `userId` before any switch — when the two are the same person by
 * construction. Attribution of the run, not of its writes: the writes of the
 * current segment are `userId`'s.
 */
/**
 * The caller a decided segment's run began for: the guest, with the guest's
 * organization facts, for a run a guest's write began
 * ({@link SeededRunContext.guestOrganization}); the trigger's user a decision
 * recorded when it switched the segment to its decider (`triggerUserId`); or
 * `null` when the trigger resolved none. `undefined` on a segment no decision
 * switched, whose own `userId` is the caller (or, for a run that began for the
 * guest and names no user, whose own context names the guest).
 */
export function runDecidedSegmentCaller(context: AutomationContext | undefined): RunCaller | undefined {
  const seeded = context as SeededRunContext | undefined;
  // A run that began for no caller names none, in every segment.
  if (runBeganForNoCaller(seeded)) return null;
  // A run that began for the guest is the guest's in every segment: once it
  // names a user, that user is its attribution user, and the guest, with the
  // guest's own organization facts, its caller.
  if (runBeganForGuest(seeded) && !runIsForGuest(seeded)) return runCallerGuest(seeded?.guestOrganization ?? {});
  if (!seeded || !Object.prototype.hasOwnProperty.call(seeded, 'triggerUserId')) return undefined;
  return typeof seeded.triggerUserId === 'string' && seeded.triggerUserId !== '' ? seeded.triggerUserId : null;
}

/**
 * [ADR-0117] The stored record the run was started on, which a record that a
 * `runAs: 'system'` run creates takes its company from
 * (`triggering-record.ts`, `@objectstack/core`). `undefined` for a run with no
 * object or no record id: a schedule, a webhook, whose body is a request's own
 * words, a start by name; and for a record its caller could not read
 * ({@link AutomationContext.recordLoadDenied}). Read off the run's context, so
 * a run that goes on after a pause answers the same.
 */
function runTriggeringRecord(context: AutomationContext): TriggeringRecord | undefined {
  const { object, recordId } = recordOf(context);
  if (object === null || recordId === null || context.recordLoadDenied) return undefined;
  const deletes = recordChangeTriggerHookEvents(context.event).some((event) => event.endsWith('Delete'));
  const company = deletes ? context.record?.[SystemFieldName.OWNING_COMPANY_ID] : undefined;
  return { object, id: recordId, ...(typeof company === 'string' && company !== '' ? { deletedCompany: company } : {}) };
}

export function runTriggerUserId(context: AutomationContext | undefined): string | undefined {
  const seeded = context as SeededRunContext | undefined;
  if (seeded && Object.prototype.hasOwnProperty.call(seeded, 'triggerUserId')) {
    return typeof seeded.triggerUserId === 'string' && seeded.triggerUserId !== '' ? seeded.triggerUserId : undefined;
  }
  return context?.userId;
}

/**
 * The peer list run setup seeded on `context` ({@link SeededRunContext}), or
 * `undefined` when there is none. `undefined` is never widened into a list:
 * the policies that read it drop out instead, which narrows (fail closed).
 */
export function runOrgUserIds(context: AutomationContext | undefined): string[] | undefined {
  const peers = (context as SeededRunContext | undefined)?.org_user_ids;
  return Array.isArray(peers) ? peers : undefined;
}

/**
 * [ADR-0093 D8.1, as amended] The membership set the run context carries
 * ({@link SeededRunContext.accessible_org_ids}), or `undefined` when it carries
 * none. An empty set is carried as such: it is the answer "no current
 * membership", which the organization wall reads.
 */
export function runAccessibleOrgIds(context: AutomationContext | undefined): string[] | undefined {
  const orgIds = (context as SeededRunContext | undefined)?.accessible_org_ids;
  return Array.isArray(orgIds) ? orgIds : undefined;
}

/**
 * The posture rung run setup seeded on `context` ({@link SeededRunContext}),
 * or `undefined` when there is none or it names no rung. `undefined` is never
 * filled in: every reader of the rung then answers as for a principal below
 * it, which narrows (fail closed).
 */
export function runPosture(context: AutomationContext | undefined): AuthzPosture | undefined {
  const parsed = AuthzPostureSchema.safeParse((context as SeededRunContext | undefined)?.posture);
  return parsed.success ? parsed.data : undefined;
}

/**
 * [ADR-0150 D3] The permission-set addresses run setup seeded on `context`
 * ({@link SeededRunContext.permissionSetAddresses}), or `undefined` when it
 * carries none: the names then resolve caller-less, as before.
 */
export function runPermissionSetAddresses(
  context: AutomationContext | undefined,
): PermissionSetAddressParsed[] | undefined {
  const addresses = (context as SeededRunContext | undefined)?.permissionSetAddresses;
  return Array.isArray(addresses) ? addresses : undefined;
}

/**
 * [ADR-0090 D10] The delegation the run context carries
 * ({@link SeededRunContext.onBehalfOf}): the person an OAuth-delegated agent
 * acts for, or `undefined` when the run acts for no one but its own user. A
 * delegator is a non-empty user id; the kind is the person's (`'human'`), as
 * the request's envelope states it.
 */
export function runOnBehalfOf(context: AutomationContext | undefined): RunDelegation | undefined {
  const delegation = (context as SeededRunContext | undefined)?.onBehalfOf as { userId?: unknown } | undefined;
  const userId = delegation?.userId;
  return typeof userId === 'string' && userId !== '' ? { userId, principalKind: 'human' } : undefined;
}

/**
 * [ADR-0090 D10 rule 4] The performer the run context carries
 * ({@link SeededRunContext.performedBy}): the OAuth client of the delegated
 * agent the run acts as, in the `ExecutionContext.performedBy` shape, or
 * `undefined`. Read only beside a delegation ({@link runOnBehalfOf}): a run
 * that acts for no one but its own user names no performer, whatever its
 * context says. A client is a non-empty string.
 */
export function runPerformedBy(context: AutomationContext | undefined): { clientId: string } | undefined {
  if (!runOnBehalfOf(context)) return undefined;
  const clientId = (context as { performedBy?: { clientId?: unknown } | null } | undefined)?.performedBy?.clientId;
  return typeof clientId === 'string' && clientId !== '' ? { clientId } : undefined;
}

/**
 * `'agent'` when the run's acting principal is an agent, `undefined` for a
 * person. Read by both arms of {@link resolveRunDataContext}.
 *
 *  - [ADR-0151 D3] run setup or the launch door seeded the acting user as an
 *    AI service account ({@link SeededRunContext.principalKind});
 *  - [ADR-0090 D10] the run carries a delegation ({@link runOnBehalfOf}): an
 *    agent acting for a person is an agent whatever else the context says, so
 *    the agent ceiling holds and the member baseline is withheld.
 */
export function runPrincipalKind(context: AutomationContext | undefined): 'agent' | undefined {
  if ((context as SeededRunContext | undefined)?.principalKind === 'agent') return 'agent';
  return runOnBehalfOf(context) ? 'agent' : undefined;
}

/**
 * Translate a flow run's {@link AutomationContext} into the ObjectQL `context`
 * its CRUD nodes must pass, honoring `runAs` (ADR-0049 / #1888):
 *
 *  - `runAs:'system'` → `{ isSystem: true, actor: 'svc:flow:<flowName>' }`,
 *    PLUS the trigger's `userId` / `tenantId` when the trigger resolved them
 *    (#5494; after an approval decision `userId` is the decider, the run's
 *    elevation unchanged) — the security middleware short-circuits on `isSystem`, so the
 *    run bypasses RLS (its business rules: object and field permissions,
 *    ownership, sharing) — but not the organization wall: its reads and writes
 *    are judged by the organization wall of the user it runs for
 *    (plugin-security's app-automation wall; a run that began for no caller is
 *    not judged by it, and one that began for the guest is judged as the
 *    guest entry, {@link SeededRunContext.beganForGuest}) —
 *    and save its writes to the
 *    identity-assignment objects (`sys_user_position`, `sys_user_permission_set`,
 *    `sys_invitation`, `sys_member`), which plugin-security refuses for a system
 *    context that carries a `flowRunId` (#25251), so assigning authority from a
 *    flow takes `runAs:'user'` and the delegated-administration gate; the `actor` label and
 *    the carried-through acting user keep those writes attributable in the
 *    audit log and in the rows' own `created_by`/`updated_by` stamps
 *    (ADR-0014 D2, #4366), and the carried org lets the driver's tenant
 *    machinery fill `organization_id` on born rows like any user-path insert.
 *    `runAs` declares the run's AUTHORIZATION posture, not its identity
 *    (ADR-0073 D2) — discarding the trigger identity here is what used to
 *    insert rows with all three platform columns NULL: outside the org
 *    partition, and untouchable even by the triggering member (the default
 *    `owner_only_writes` RLS keys on `created_by`). Same envelope shape as
 *    the action-body seam's `{ ...caller, isSystem: true }` (the
 *    hotcrm#548-family fix in @objectstack/runtime) — one platform posture
 *    for "elevated, user-triggered" writers. A run that names a user carries
 *    no `positions` / `permissions`, so a `runAs:'user'` hook its writes fire
 *    resolves that user's own grants instead of running on the member
 *    baseline (see {@link RunIdentityContext.positions}). A run whose trigger
 *    genuinely resolved no user (a schedule) stays user-less and keeps them
 *    empty: the actor label + `flowRunId` are its provenance, and ADR-0118 D1
 *    forbids inventing a sentinel or pseudo-user in its place.
 *  - `runAs:'user'` (default) → the triggering user's identity
 *    (`{ userId, positions, permissions, org_user_ids?, accessible_org_ids?, email?, posture?, tenantId? }`), so the
 *    security middleware enforces that user's row-level security. The run can
 *    never exceed the triggering user's grants. Empty `positions` falls back to
 *    the platform's baseline permission set, exactly like a fresh member's own
 *    REST request. `org_user_ids` is the peer list run setup seeded
 *    ({@link SeededRunContext}): with it, `sys_user` answers the acting user and
 *    their organization's members, as the same user's request does; without
 *    it, every policy that reads it drops out. `email` is the user's, run setup
 *    seeded or the trigger carried ({@link AutomationContext.email}): with it,
 *    an owner policy on `current_user.email` admits the rows it admits for the
 *    same user's request; without it, that policy drops out. `posture` is the
 *    rung run setup seeded ({@link runPosture}): with it, a reader keyed on the
 *    rung answers as for the same user's request; without it, as for a
 *    principal below the rung. `accessible_org_ids` is the user's membership
 *    set ({@link runAccessibleOrgIds}): the organization wall judges the run
 *    by it, as it judges the same user's request (ADR-0093 D8.1, as amended).
 *  - neither (an effective `runAs:'user'` run with no trigger user) → **throws**
 *    {@link UnscopedRunDataAccessError} (#3760). This used to return a
 *    provenance-only envelope and let the run proceed UNSCOPED — the #1888
 *    fail-open. A schedule is only the most obvious source of a user-less run;
 *    the commonest is a record-change flow fired by a write that carried no
 *    user (any `isSystem` plugin/service write, or a `runAs:'system'` flow's own
 *    data node — `isSystem` does NOT suppress trigger dispatch, only
 *    `skipTriggers` does). None of those are decidable at authoring time, which
 *    is why the refusal has to live here.
 *
 *    Elevation and anonymity are separate choices, and a service that elevates
 *    for a reason usually still knows who it is acting for. The approvals status
 *    mirror was the motivating example on both sides: it has to stay `isSystem`
 *    (the record is locked while its approval is live) but it now names the
 *    deciding user, so approvals cascades resolve here instead of being refused
 *    (#3783). Only its machine-driven sweeps stay user-less.
 *
 * Both principal arms also carry the run's `locale` when it has one
 * ({@link RunDataContext.locale}), so a refused write is worded for the
 * person who started the run, as their own record save would be.
 *
 * The engine sets {@link AutomationContext.runAs} on the run context at setup;
 * this function is the single place that maps it to an ObjectQL context, shared
 * by every data-touching node so the policy can't drift between node types —
 * which is exactly why the refusal belongs here and not in each executor.
 *
 * @throws {UnscopedRunDataAccessError} when the run resolves no principal.
 */
export function resolveRunDataContext(context: AutomationContext | undefined): RunDataContext | undefined {
  const flowRunId = context?.flowRunId;
  // [ADR-0162 D5, "the hold"] The root run the engine stamps on every run of a
  // tree (`root-run.ts`), beside the run id and only beside it.
  const flowRootRunId = flowRunId ? readRootRun(context)?.runId : undefined;
  // The starter's language rides into every write, on both arms — see
  // RunDataContext.locale.
  const locale = typeof context?.locale === 'string' && context.locale.length > 0 ? context.locale : undefined;
  // The administrator at the keyboard of the impersonation session whose write
  // started this run, onto every write the run makes, on both arms — see
  // RunIdentityContext.impersonatedBy.
  const impersonatedBy =
    typeof context?.impersonatedBy === 'string' && context.impersonatedBy.trim()
      ? context.impersonatedBy.trim()
      : undefined;
  // [ADR-0090 D10] The person an OAuth-delegated agent started this run for,
  // carried on both arms — see RunIdentityContext.onBehalfOf.
  const delegation = runOnBehalfOf(context);
  // [ADR-0090 D10 rule 4] The agent's client beside that delegation, on both
  // arms — see RunIdentityContext.performedBy.
  const performedBy = runPerformedBy(context);
  // [ADR-0165 D6] The agent chain the run's trigger carried, onto every write
  // the run makes, on both arms — see RunIdentityContext.agentChain.
  const agentChain = runAgentChain(context);
  if (context?.runAs === 'system') {
    // Name the flow as the acting service principal (`svc:flow:<name>`,
    // ADR-0014 D2) — the audit writer falls back to `session.actor` when
    // `userId` is absent, which is what keeps a genuinely user-less run's
    // writes attributable instead of "Unknown user" (#4366).
    const actor = `svc:flow:${context.flowName ?? 'automation'}`;
    // The run's caller as the run-caller mark reads it: `undefined` where the
    // run's own user is its caller.
    const caller = runDecidedSegmentCaller(context);
    // [ADR-0138] A run that began for the guest and names no user runs for
    // the guest: the organization wall judges its operations as the guest
    // entry, with the guest's organization facts the run context carries, as
    // it judges the guest's elevated hook under the same write. Elevation
    // lifts the guest's business rules, as it lifts any caller's; never the
    // wall.
    const guestCaller = runIsForGuest(context);
    // [#28881] Elevation is for authorization, not for links to rows that do
    // not exist: the mark keeps the engine's write-time reference check on
    // this run's record writes (`reference_not_found`, as on the user path),
    // while `isSystem` keeps every authorization exemption below. Not an
    // authorable key; see `markFlowWriteReferenceCheck` (@objectstack/core).
    const elevated = markFlowWriteReferenceCheck<RunDataContext>(withTriggeringRecord(withAppAutomationOwner<RunDataContext>({
      isSystem: true,
      actor,
      // #5494 — elevation is not anonymity. When the trigger resolved a user
      // (a manual run, a record-change fired by a user's write), carry them
      // through: `isSystem` alone decides authorization (the middleware
      // short-circuits before any gate reads `userId`), while the user drives
      // the platform's attribution stamps — `created_by`/`updated_by` via the
      // engine's audit hook — and downstream record-change dispatch, exactly
      // like the #3783 approvals mirror's `{ isSystem: true, userId }` writes.
      // A schedule-shaped trigger resolves no user and stays user-less; per
      // ADR-0118 D1 its actor representation IS null (never a sentinel).
      ...(context.userId ? { userId: context.userId } : {}),
      // #5494 — and elevation is not org-lessness either. The trigger's org
      // rides along, which is what makes the driver's tenant machinery treat
      // this run's INSERTs exactly like a user-path insert: `organization_id`
      // filled on rows that omit it (per-table opt-outs respected), autonumber
      // sequences org-scoped. Without it, every row a user-triggered system
      // sweep created was born org-NULL — outside the org partition, where
      // unique indexes don't bite and org-scoped queries don't look. Reads /
      // updates / deletes org-scope to `org = trigger-org` at the driver
      // (ADR-0131 D8 — no NULL arm) — the same posture the action-body seam
      // ships for its `{ ...caller, isSystem: true }` envelope (the
      // hotcrm#548-family fix): the tenant wall survives elevation for an
      // org-triggered run.
      // A run that must genuinely cross orgs is a user-less one (a schedule
      // carries no org, nothing narrows). A run for a user does not: naming
      // another organization in a written row is judged against that user's
      // organization wall (plugin-security), as the user's own request is.
      ...(context.tenantId ? { tenantId: context.tenantId } : {}),
      // Elevation grants this run everything, so no `positions` /
      // `permissions` are read for its own operations. They matter only to a
      // `runAs:'user'` hook one of its writes fires: that hook de-elevates to
      // this context and keeps any arrays it carries verbatim (a narrowed
      // ceiling is never re-broadened), resolving the user's grants only when
      // none are carried. So a run that names a user carries none, and such a
      // hook runs on that user's own grants in `tenantId`, exactly as the
      // user's own request would — never on the member baseline that empty
      // arrays left it with. After an approval decision the user is the
      // decider, so the hooks the post-decision writes fire run on the
      // decider's grants. A user-less run (a schedule) keeps the empty arrays:
      // there is no user to resolve, and a `runAs:'user'` hook it fires is
      // refused for want of one.
      //
      // [ADR-0090 D10] A run an OAuth-delegated agent started is the one
      // exception among runs that name a user: it carries the agent's ceiling
      // (no positions, the scope-derived sets), so such a hook keeps that
      // ceiling verbatim and meets the delegator intersection, as the agent's
      // own request does, instead of resolving the person's grants.
      ...(delegation
        ? { positions: [], permissions: Array.isArray(context.permissions) ? [...context.permissions] : [] }
        : context.userId
          ? {}
          : { positions: [], permissions: [] }),
      // [ADR-0151 Non-goals; ruling record 6812617393] Elevation is not a
      // change of kind either. An AI service account a door admitted to start
      // this run (the author's `ai.exposed` opt-in, flow start admission's
      // rule 2) stays an agent on every write the run makes, as on the user
      // arm below: a hook reads the kind off its session (ADR-0151 D5), which
      // is how the governance seam tells an agent-started elevated run from a
      // person's. `isSystem` has answered before any gate reads it, so for
      // the run's own operations it is attribution and nothing else.
      ...(runPrincipalKind(context)
        ? { principalKind: 'agent' as const }
        : guestCaller
          ? { principalKind: 'guest' as const }
          : {}),
      // [ADR-0090 D10] The delegation stays named on every write of the
      // elevated run: attribution to the person the agent acted for, and the
      // delegation a hook the run's writes fire de-elevates to.
      ...(delegation ? { onBehalfOf: delegation } : {}),
      // [ADR-0090 D10 rule 4] And the agent that performed them, so the audit
      // row names it beside the person, as on the agent's own write.
      ...(performedBy ? { performedBy } : {}),
      // [ADR-0095 D1, ADR-0123 D2] Elevation lifts the user's business rules,
      // never the organization wall: plugin-security holds a system run to the
      // wall of the user it runs for, and reads that user's membership set and
      // posture rung for it, as the user's own request would carry them. The
      // engine scopes the run's driver calls by the same set under `group`.
      // Carried only when the run context carries them; the wall resolves them
      // for the user otherwise.
      // The run user's organization facts, for the wall the run meets — only
      // where that user is the run's caller: none for a decided segment, a run
      // that began for no caller, or a child run of either (`caller` below).
      ...((context.userId || guestCaller) && caller === undefined && runAccessibleOrgIds(context)
        ? { accessible_org_ids: runAccessibleOrgIds(context) }
        : {}),
      ...(context.userId && caller === undefined && runPosture(context) ? { posture: runPosture(context) } : {}),
      ...(flowRunId ? { flowRunId } : {}),
      ...(flowRootRunId ? { flowRootRunId } : {}),
      ...(locale ? { locale } : {}),
      ...(impersonatedBy ? { impersonatedBy } : {}),
      ...(agentChain !== undefined ? { agentChain } : {}),
      // Whose flow this run is, beside the run id that says it is a flow's
      // (`flow-body-owner.ts`): the ledger an app owns takes that app's inserts.
      // Beside it, the record the run was started on: whose company a record
      // the run creates is, where nothing nearer says ({@link runTriggeringRecord}).
    }, appAutomationOwnerOf(context)), runTriggeringRecord(context)));
    // Wherever the run's own user is not its caller — a decided segment (its
    // user is the decider, attribution only), a run recorded as begun for no
    // caller, in every segment, and a child run of either — the run carries
    // the run-caller mark: the wall goes on judging the run by the user it
    // began for, and a run that began for no caller stays unjudged. The run
    // context records the trigger's user (`triggerUserId`, `null` for none)
    // when a decision switches the user.
    return caller === undefined ? elevated : markRunCaller(elevated, caller);
  }
  if (!context?.userId) {
    // #3760 — FAIL CLOSED. There is no identity to present. Presenting none
    // used to mean the data security middleware skipped every principal gate
    // and ran the operation unscoped; since ADR-0096 D5 it refuses that context
    // instead, but only where a security plugin is composed, and with a 403 that
    // names neither the run nor `runAs`. `runAs:'user'` asked for restriction;
    // silently delivering elevation is the fail-open ADR-0049 forbids. Refuse
    // here, on every kernel, with the remedy.
    //
    // Deliberately NOT `{ isSystem: true }`: the middleware's isSystem
    // short-circuit precedes the package-managed-row / system-row /
    // audience-anchor / delegated-admin gates that a principal-less context
    // still has to clear, so re-badging these runs as system would GRANT them
    // powers they never had (e.g. writing sys_user_position) rather than
    // preserving the status quo.
    throw new UnscopedRunDataAccessError(context);
  }
  // `context` is now narrowed to a defined AutomationContext with a userId.
  const out: RunDataContext = {
    isSystem: false,
    userId: context.userId,
    positions: Array.isArray(context.positions) ? context.positions : [],
    permissions: Array.isArray(context.permissions) ? context.permissions : [],
  };
  const addresses = Array.isArray(context.permissions) ? runPermissionSetAddresses(context) : undefined;
  if (addresses) out.permissionSetAddresses = addresses;
  const orgUserIds = runOrgUserIds(context);
  if (orgUserIds) out.org_user_ids = orgUserIds;
  // [ADR-0093 D8.1, as amended] The acting user's membership set, so the
  // organization wall judges this run's data operations as it judges the
  // same user's request.
  const accessibleOrgIds = runAccessibleOrgIds(context);
  if (accessibleOrgIds) out.accessible_org_ids = accessibleOrgIds;
  if (context.email) out.email = context.email;
  const posture = runPosture(context);
  if (posture) out.posture = posture;
  if (runPrincipalKind(context)) out.principalKind = 'agent';
  // [ADR-0090 D10] The delegator: the security plugin intersects the agent's
  // ceiling above with this person's own grants on every operation.
  if (delegation) out.onBehalfOf = delegation;
  // [ADR-0090 D10 rule 4] The agent's client, the performer the audit row
  // names beside the delegator, as on the agent's own write.
  if (performedBy) out.performedBy = performedBy;
  if (context.tenantId) out.tenantId = context.tenantId;
  if (flowRunId) out.flowRunId = flowRunId;
  if (flowRootRunId) out.flowRootRunId = flowRootRunId;
  if (locale) out.locale = locale;
  if (impersonatedBy) out.impersonatedBy = impersonatedBy;
  if (agentChain !== undefined) out.agentChain = agentChain;
  return out;
}

/**
 * Fill `owner_id` on a `runAs:'system'` create's payload from the run's acting
 * user, when the run has one and the flow did not set an owner itself (#5494).
 *
 * The ownership anchor is normally stamped by the security middleware ("an
 * empty `owner_id` is auto-stamped to the acting user", #3004 step 3.5), but
 * that middleware — including the stamp — short-circuits on `isSystem`, so for
 * a system-elevated write the payload is the only channel. Left NULL, the row
 * is born outside every owner-scoped grant: nobody's `own`-depth write scope
 * matches it, and repairing it needs a transfer grant the affected users may
 * not hold — #5494's "born untouchable even by admin". Stamping the ACTING
 * USER restores exactly the default the same trigger would have produced under
 * `runAs:'user'`; it does not put a system identity in the column (ADR-0118 D6
 * keeps `owner_id` a business-ownership axis — the system never owns records,
 * and ADR-0073 D3 forbids force-owning rows to an automation principal).
 *
 * Fill-only and schema-guarded:
 *  - an author-set `owner_id` in the node's `fields` wins (flow logic sets
 *    ownership explicitly — ADR-0073 D3), matching the middleware's own
 *    "empty means stamp" test (`null`/`''` count as empty);
 *  - objects that do not carry the column (`ownership: 'org' | 'none'`,
 *    platform-managed tables) are left alone — stamping would make the driver
 *    INSERT a column the table does not have. Same duck-typed `getSchema`
 *    posture as the engine's audit hook and plugin-security: no schema
 *    surface → no stamp (today's behavior, not an error).
 *  - a user-less system run (a schedule) stamps nothing: there is no acting
 *    user, and ADR-0118 D1 forbids a sentinel or pseudo-user in its place.
 */
export function stampSystemInsertOwner(
  fields: Record<string, unknown>,
  dataCtx: RunDataContext | undefined,
  data: unknown,
  objectName: string,
): void {
  if (!dataCtx || (dataCtx as RunIdentityContext).isSystem !== true) return;
  const userId = (dataCtx as RunIdentityContext).userId;
  if (!userId) return;
  // Own-property test + the middleware's own "empty" definition: a present,
  // non-empty owner is the author's explicit choice and is never overwritten.
  if (
    Object.prototype.hasOwnProperty.call(fields, 'owner_id') &&
    fields.owner_id != null &&
    fields.owner_id !== ''
  ) {
    return;
  }
  const getSchema = (data as { getSchema?: (o: string) => unknown } | null | undefined)?.getSchema;
  if (typeof getSchema !== 'function') return;
  try {
    const schema = getSchema.call(data, objectName) as { fields?: Record<string, unknown> } | null | undefined;
    const schemaFields = schema?.fields;
    if (!schemaFields || typeof schemaFields !== 'object') return;
    if (!Object.prototype.hasOwnProperty.call(schemaFields, 'owner_id')) return;
  } catch {
    return;
  }
  fields.owner_id = userId;
}

/**
 * Node types that perform an ObjectQL data operation — the ones that thread
 * {@link resolveRunDataContext} into the data engine as `options.context`. A
 * run's `runAs` only has teeth for a flow that contains at least one of these:
 * a flow that merely sends email / waits / branches touches no data, so its
 * execution identity is moot.
 */
export const DATA_NODE_TYPES: ReadonlySet<string> = new Set([
  'get_record',
  'create_record',
  'update_record',
  'delete_record',
]);

/** True when `flow` contains at least one data-operation node ({@link DATA_NODE_TYPES}). */
export function flowTouchesData(flow: { nodes?: ReadonlyArray<{ type?: string }> } | undefined): boolean {
  return !!flow?.nodes?.some((n) => typeof n?.type === 'string' && DATA_NODE_TYPES.has(n.type));
}

/**
 * True when a run has NO resolvable principal: an effective `runAs:'user'`
 * (explicit or defaulted) with no trigger user (#1888).
 *
 * A schedule is the shape the docs have always led with, but it is not the
 * common one. ANY run whose trigger resolved no user lands here — most often a
 * record-change flow fired by a write that carried no user, since `isSystem`
 * does not suppress trigger dispatch (only `skipTriggers` does). `time_relative`
 * and `api` triggers likewise supply no user.
 *
 * Since #3760 such a run may not touch data at all: {@link resolveRunDataContext}
 * throws {@link UnscopedRunDataAccessError} rather than handing the data engine
 * a principal-less context (which the security middleware used to wave straight
 * through, and since ADR-0096 D5 refuses). The engine uses this predicate to
 * warn at run SETUP — before any node executes — that a data-touching run is
 * going to be refused, so the failure is diagnosable rather than a surprise
 * mid-flow. The build-time lint
 * `flow-runas-unscoped` rejects the statically-decidable shapes at
 * publish time. Declaring `runAs:'system'` makes the elevation explicit and
 * intended (ADR-0049).
 */
export function runIsUnscopedUserMode(context: AutomationContext | undefined): boolean {
  return context?.runAs !== 'system' && !context?.userId;
}

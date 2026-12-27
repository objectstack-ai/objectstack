// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Who the caller is, and when a request's SLA falls due: the override gate, the
// acting-identity check, the submitter's slots, the platform-administrator
// standing (memoized per request context) and the slot a caller takes, plus the
// SLA deadline the escalation sweep and the read projection share. `ApprovalService`
// builds exactly one `ApprovalActors` and calls it for every door. A module of the
// service: it imports nothing from `../approval-service.ts` and never calls back
// into the service except through the one callback the host hands it
// (`accountEmail`, the read of a caller's own account, which reads as the system
// and so stays on the service).

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ApprovalRequestRow, IWorkCalendarService } from '@objectstack/spec/contracts';
// [#15981 / #16166] Every built-in identity NAME is deliberately absent here:
// both arms of `isOverrideActor` read an ADR-0095 capability rung, never a name.
// `BUILTIN_IDENTITY_PLATFORM_ADMIN` went with the platform arm's name read and
// `BUILTIN_IDENTITY_ORG_OWNER` / `_ORG_ADMIN` with the tenant arm's — see that
// predicate's doc block.
import { ADMIN_FULL_ACCESS } from '@objectstack/spec/identity';
import { normalizeTenancyPosture, postureEnforcesWall } from '@objectstack/spec/security';
import { WorkCalendarUnresolvedError, isWorkCalendarRefusal } from '@objectstack/formula';
import { admitsOrganizationRecord, hasPlatformAdminStanding, holdsPlatformPermissionSet } from '@objectstack/core';
import {
  actingAddresses,
  heldSlot,
  isPlatformAdminAddress,
  positionAddresses,
  slateHoldsPlatformAdminAddress,
  type ActingCaller,
} from '../approver-address.js';
import type { ApprovalEngine, ApprovalServiceOptions } from './options.js';
import { actingUserId } from './actors.js';
import { holdsTenantAdminRung } from './approver-directory.js';
import { parseJson } from './parse-json.js';
import { escalationCountsWorkingTime, slaDueAt, slaDueRefusalOf, type SlaDeadline } from './sla-due.js';

/** What `ApprovalService` hands its one {@link ApprovalActors}. */
export interface ApprovalActorsDeps {
  readonly engine: ApprovalEngine;
  readonly logger?: ApprovalServiceOptions['logger'];
  /**
   * The ADR-0105 D9 posture in force, asked on every call: the host's provider
   * is late-bound and replaceable (`attachTenancyPosture`), so the module never
   * keeps the provider it saw at construction.
   */
  readonly tenancyPosture: () => string | undefined;
  /** [ADR-0157 D5] The working-calendar service a `working_time` escalation counts through, asked on every call. */
  readonly workCalendar: () => Pick<IWorkCalendarService, 'addWorkingHours'> | undefined;
  /**
   * The email `userId`'s own account carries, or `null` (`ApprovalService.callerAccountEmail`).
   * It stays on the service because it reads the account as the system.
   */
  readonly accountEmail: (userId: string) => Promise<string | null>;
}

export class ApprovalActors {
  private readonly engine: ApprovalEngine;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly tenancyPosture: () => string | undefined;
  private readonly workCalendar: () => Pick<IWorkCalendarService, 'addWorkingHours'> | undefined;
  private readonly callerAccountEmail: (userId: string) => Promise<string | null>;
  /** {@link ApprovalActors.platformAdminStanding}'s answers, kept per request context and user. */
  private readonly platformAdminStandings = new WeakMap<object, Map<string, Promise<boolean>>>();

  constructor(deps: ApprovalActorsDeps) {
    this.engine = deps.engine;
    this.logger = deps.logger;
    this.tenancyPosture = deps.tenancyPosture;
    this.workCalendar = deps.workCalendar;
    this.callerAccountEmail = deps.accountEmail;
  }

  /**
   * Does `context` act with the platform's own standing: the system, or a
   * platform administrator (the `PLATFORM_ADMIN` rung, or the platform's
   * `admin_full_access` held)? The arms of {@link ApprovalActors.isOverrideActor}
   * that cross the tenant wall, whose reasons are stated inside it. That
   * standing is the deployment's and not a membership, so the rule "who decides
   * on a request is a member of its organization" does not bound it.
   */
  isPlatformActor(context: ExecutionContext): boolean {
    if (!context) return false;
    if (context.isSystem) return true;
    // [ADR-0150 D3] The name read is the PLATFORM's `admin_full_access` only.
    const permissions = Array.isArray(context.permissions) ? context.permissions : [];
    const held = { permissions, permissionSetAddresses: context.permissionSetAddresses };
    return context.posture === 'PLATFORM_ADMIN' || holdsPlatformPermissionSet(this.engine, held, ADMIN_FULL_ACCESS);
  }

  /**
   * Privileged-override gate (#3424). A stuck approval — one routed to a
   * position/team with no holders (so its `pending_approvers` is only an
   * unresolvable `type:value` literal) or to approvers who have all since left —
   * is otherwise undecidable: no concrete user is in the slate, so every normal
   * `decide` / `reassign` / `recall` is `FORBIDDEN` and (with `lockRecord`) the
   * record stays locked forever with no in-product recovery. A platform or
   * tenant admin — the same posture the engine's superuser bypass already
   * trusts — may always act on a PENDING request to release it: approve, reject,
   * reassign it to a real approver, or recall it.
   *
   * A platform admin crosses the tenant wall (matching the unscoped
   * `admin_full_access` evidence); a tenant admin may override only within their
   * own org. A request that carries no organization belongs to no organization's
   * administrator: under a walled posture only a platform admin or a system
   * context acts on it, and under `single` a tenant admin still may
   * ({@link ApprovalActors.organizationWallStands}). A system context always passes. Signals are
   * read defensively off the resolved exec context (`permissions` and the derived
   * `posture`, ADR-0095) so any transport that resolves through the shared authz
   * resolver lights this up without extra wiring. ⛔ NOT `positions` — on BOTH
   * rungs now: that array carries names, and a name is not an authority (see the
   * two blocks inside).
   *
   * [#34218] `pendingSlate` is passed by the override ADMISSIONS only (decide,
   * reassign, recall and the `viewer.can_override` flag they agree with), never
   * by a read grant. A slate holding the platform administrators' slot
   * (`platform_admin:*`) closes the TENANT arm: such a step exists so that
   * someone outside the request's organization decides it, and an override
   * finalizes the whole request (it is not one vote among the slate), so an
   * organization administrator overriding it would decide the platform's step
   * for their own organization, on a mixed slate as on a pure one. The platform
   * arm and the system context are unchanged.
   */
  isOverrideActor(
    context: ExecutionContext,
    requestOrg?: string | null,
    pendingSlate?: readonly string[],
  ): boolean {
    if (!context) return false;
    const perms = Array.isArray(context.permissions) ? context.permissions : [];
    // [#7135] A DECLARED read. `posture` (ADR-0095 D2) is resolved by
    // `resolveAuthzContext` and is a field of the envelope the contract has
    // named here since commit aa4b90d9a — the doc block above already says it is the
    // intended signal. Until this parameter widened, reading it meant an
    // unchecked `as any` on an enforcement input: a typo (`postures`,
    // `'PLATFORM-ADMIN'`) would have compiled and silently denied every
    // override, leaving a stuck approval with no in-product recovery.
    //
    // ⛔ [#15981] The rung and the capability name are the whole platform test:
    // there is NO `positions.includes(BUILTIN_IDENTITY_PLATFORM_ADMIN)` arm any
    // more, and reading the rung FIRST never made one safe — an OR is only as
    // strong as its weakest arm. `positions[]` is the security axis and carries
    // ADR-0057 D4 `sys_user_position` names; that table is `apiEnabled` with
    // unconstrained `position` values, so a tenant could mint a row spelling
    // that built-in and `resolveUserAuthzGrants` §4 would push it onto the
    // array. `resolve-authz-context.ts` states the rule at
    // `hasPlatformAdminStanding`, whose answer IS `posture === 'PLATFORM_ADMIN'`.
    //
    // This arm is the one that CROSSES THE TENANT WALL (the tenant-admin arm
    // below is confined to the actor's own org), so the minted row bought a
    // member of one tenant the power to decide another tenant's pending
    // request. Driven in `approval-positions-name-authority.test.ts`.
    const posture = context.posture;
    if (this.isPlatformActor(context)) return true;
    const held = { permissions: perms, permissionSetAddresses: context.permissionSetAddresses };
    // ⛔ [#16166] The tenant counterpart of the platform rule above — and
    // deliberately NOT the same expression. ADR-0095 D3 derives `TENANT_ADMIN`
    // in `derivePosture` from `ORGANIZATION_ADMIN_GRANTS.some(n =>
    // permissions.includes(n))` and from nothing else, and
    // `packages/spec/src/identity/eval-user.zod.ts` declares those two grants
    // the source of truth for that rung. So the two arms below are ONE authority
    // read in two spellings — kept apart only so a transport that never resolved
    // `posture` still reads the held capability — and neither of them is the
    // platform side's literal copied across.
    //
    // There is NO `positions.includes(BUILTIN_IDENTITY_ORG_OWNER | _ORG_ADMIN)`
    // arm any more, for the same reason the platform arm lost its name read:
    // ADR-0068 D2 declares those names a normalized PROJECTION into `positions`
    // whose sources of truth are elsewhere (`sys_member.role`), while the same
    // array also carries ADR-0057 D4 `sys_user_position` values — so a stored
    // row spelling one arrived here with no authority behind it, and an OR is
    // only as strong as its weakest arm. The write door refuses such a row today
    // (`plugin-security`'s `reserved_identity_position` rule), but that ruling
    // refused new writes WITHOUT a migration, so rows predating it still resolve
    // on every request — and a reader that trusts a name is not an invariant in
    // any case. Driven in `approval-tenant-positions-name-authority.test.ts`.
    // [#22824] `holdsTenantAdminRung` is that same grant read, shared with the
    // administrators' slate an empty `admin_rescue` request opens on.
    const isTenantAdmin = posture === 'TENANT_ADMIN'
      || holdsTenantAdminRung(this.engine, held);
    if (!isTenantAdmin) return false;
    if (pendingSlate !== undefined && slateHoldsPlatformAdminAddress(pendingSlate)) return false;
    // An organization's administrator is a current member of it, and one who is
    // a member of no organization administers none.
    if (!admitsOrganizationRecord(context, requestOrg)) return false;
    // A tenant admin's authority stops at their own org. [ADR-0131 D1] NULL is
    // not a state and names no owner, so a request with no organization is no
    // organization administrator's to act on: under a walled posture it is the
    // platform admin's or the system's alone (the arms above). Under `single`
    // there is no wall and one organization's administrators administer the
    // deployment, so the tenant admin keeps it there.
    if (requestOrg == null) return !this.organizationWallStands();
    // Only the `tenantId` half of this read lost its cast: `tenantId` is a
    // declared field of the envelope, `organizationId` is not a field of it at
    // ALL. That spelling has its own history (#5858 / `check:org-identifier`)
    // and was explicitly held out of this change (#7070) — so it stays cast,
    // and the asymmetry is now the visible marker of which of the two names
    // the contract actually knows.
    const actorTenant = context.tenantId ?? (context as any).organizationId ?? null;
    return actorTenant != null && String(requestOrg) === String(actorTenant);
  }

  /**
   * [ADR-0105 D1] Does the posture in force enforce an organization wall?
   * `postureEnforcesWall` over the tenancy service's posture — the shared
   * predicate, never a second spelling of it. A stack with no tenancy service
   * has no wall anywhere, so an absent posture answers `false` — the reading
   * `vetOrganizationClaim` takes for an absent posture. An unrecognised value
   * answers `false` too, which `normalizeTenancyPosture` returns as absent.
   */
  organizationWallStands(): boolean {
    const posture = normalizeTenancyPosture(this.tenancyPosture?.());
    return posture !== undefined && postureEnforcesWall(posture);
  }

  /**
   * Pin the acting identity to the AUTHENTICATED CALLER (#3800).
   *
   * Every public entrypoint accepts an `actorId`, and the REST routes fill it
   * from `body.actorId ?? body.actor_id ?? context.userId` — so before this
   * gate the body won. The authorization checks downstream all read that value
   * (`pending_approvers.includes(input.actorId)`, `submitter_id === actorId`),
   * which made the body-supplied string not merely the audit label but the key
   * that opens the door: any authenticated user could name a pending approver
   * and have that approver's decision recorded and the owning flow resumed.
   * #3783 drew this line for the data-write identity ({@link actingUserId});
   * this closes the authorization half.
   *
   * A caller may still name an identity OTHER than their bare user id, because
   * a slot legitimately can be keyed by one: `resolveApproverSpec` stores the
   * `type:value` literal when a graph lookup yields nothing, and an author may
   * write an email as a `user` approver. So the rule is not "actorId must equal
   * userId" — it is **"actorId must be an identity the SERVER can prove belongs
   * to the caller"**. Anything else is `FORBIDDEN`.
   *
   * A system context is exempt and keeps its explicit actor: the SLA sweep
   * passes its acting identity `SLA_ACTOR_ID`, and the ADR-0043 action
   * link passes the approver slot its single-use token is cryptographically
   * bound to (having put the person behind that slot on the context —
   * `personForTokenSlot`). Those are the only two callers that hold a
   * trustworthy actor with no session behind them. The actor is the ADDRESS
   * acted under; the person an action row records is the context's
   * (`recordedActor`) — `null` for the sweep, which vouches for nobody.
   *
   * A caller with NO identity at all cannot act. Belt-and-suspenders: the REST
   * anonymous-deny now denies every anonymous request (#3963), but this service
   * must not rely on a caller upstream — an anonymous actor could otherwise
   * decide approvals outright by naming one.
   */
  async resolveActor(
    actorId: string | undefined,
    context: ExecutionContext,
  ): Promise<string> {
    // The machine callers — their actor is server-minted, not caller-supplied.
    if (context?.isSystem) {
      if (!actorId) throw new Error('VALIDATION_FAILED: actorId is required');
      return actorId;
    }
    const uid = actingUserId(context);
    if (!uid) {
      throw new Error('FORBIDDEN: an approval action requires an authenticated caller');
    }
    // The common case: no actor named, or the caller named themselves.
    if (!actorId || String(actorId) === uid) return uid;

    // Named something else — allow it ONLY if the server can prove the caller
    // holds that identity. `positions` is resolved by the shared authz resolver
    // (never client-supplied), and a held position is named `position:<p>`:
    // the address comes from `positionAddresses` — the one equivalence every
    // reader takes (`approver-address.ts`). `role:<p>` names no position
    // (ADR-0090 D3, no alias window), so it is refused here like any other
    // identity the caller cannot prove. Which SLOT the admitted actor then
    // takes is the decision methods' question (`takenSlot`).
    const named = String(actorId);
    for (const position of context.positions ?? []) {
      if (positionAddresses(position).includes(named)) return named;
    }
    // The platform administrators' slot: admitted only while the server finds
    // the caller in that standing, asked now (`hasPlatformAdminStanding`, the
    // one per-user predicate), never read off the envelope.
    if (isPlatformAdminAddress(named) && await this.platformAdminStanding(context, uid)) return named;
    // Email last — it costs a read, so only when nothing cheaper matched.
    if (named.includes('@') && await this.callerHasEmail(uid, named)) return named;

    throw new Error(
      `FORBIDDEN: cannot act as '${named}' — an approval action is recorded against the authenticated caller`,
    );
  }

  /** Does `userId`'s own account carry `email`? (Slots keyed by email, #3800.) */
  async callerHasEmail(userId: string, email: string): Promise<boolean> {
    const own = await this.callerAccountEmail(userId);
    return !!own && own.toLowerCase() === email.toLowerCase();
  }

  /**
   * [#25573] The slate slots a step that sets `excludeSubmitter: true` keeps
   * its submitter out of: the addresses the submitter acts under without
   * naming one (`actingAddresses`: the user id and the account's email). None
   * when the step does not set it, or the request has no submitter. Read by
   * every writer of a slate — the open, the reassign door and the SLA
   * escalation — so the three keep the same person off it.
   */
  async excludedSubmitterSlots(
    config: { excludeSubmitter?: unknown } | null | undefined,
    submitterId: unknown,
  ): Promise<string[]> {
    if (config?.excludeSubmitter !== true) return [];
    return this.submitterSlots(submitterId);
  }

  /**
   * The slate slots the submitter `submitterId` acts under without naming one
   * (`actingAddresses`: the user id and the account's email), or none for a
   * request with no submitter. {@link ApprovalActors.excludedSubmitterSlots} reads it for a
   * step that sets `excludeSubmitter: true`, and the reassign door reads it
   * for a hand-off admitted only through the override
   * (`ApprovalService.assertReassignTargetIsNotSubmitter`).
   */
  async submitterSlots(submitterId: unknown): Promise<string[]> {
    if (submitterId == null || String(submitterId) === '') return [];
    const userId = String(submitterId);
    return actingAddresses({ userId, email: await this.callerAccountEmail(userId) });
  }

  /**
   * The caller's server-resolved acting identity (`approver-address.ts`'s
   * `ActingCaller`): the context's user id, the email that user's own account
   * carries, and `context.positions` — or `null` for a context with no user id,
   * which acts under nothing. The one context that names a user beside the
   * system flag — the ADR-0043 action link, which puts the token's bound
   * approver on it — reads that approver's own account, which is the identity
   * the token proves.
   */
  async actingCaller(context: ExecutionContext): Promise<ActingCaller | null> {
    const userId = context?.userId != null ? String(context.userId) : '';
    if (!userId) return null;
    const email = await this.callerAccountEmail(userId);
    const platformAdmin = await this.platformAdminStanding(context, userId);
    return { userId, email, positions: context?.positions ?? [], platformAdmin };
  }

  /**
   * Is `userId` in platform-administrator standing right now? The answer of
   * `hasPlatformAdminStanding` (`@objectstack/core`), the platform's one
   * per-user predicate: the stored cross-tenant grant and the verified
   * configured owner both meet there. It is read from the stored rows, never
   * from the envelope's `posture`, so a revoked administrator holding a
   * session opened before the revocation acts under nothing, and it decides
   * whether the caller acts under `PLATFORM_ADMIN_ADDRESS`.
   *
   * Asked once per execution context (the object a transport builds per
   * request) and user: the inbox read, the decision's actor check and its slot
   * test share one answer. Fail-closed: the predicate answers `false` on any
   * unreadable lookup, and on no user.
   *
   * ⚠️ The memo has no time bound. It is right only because every transport
   * builds a fresh execution context per request, so an answer lives as long
   * as the request that asked it. A context object kept across requests would
   * carry one request's answer into the next, a revocation included, and must
   * not reach this service.
   */
  async platformAdminStanding(context: ExecutionContext, userId: string): Promise<boolean> {
    if (!userId) return false;
    const key = context && typeof context === 'object' ? (context as object) : undefined;
    const memo = key ? this.platformAdminStandings.get(key) : undefined;
    const known = memo?.get(userId);
    if (known) return known;
    const asked = hasPlatformAdminStanding(this.engine, userId);
    if (key) {
      const perUser = memo ?? new Map<string, Promise<boolean>>();
      perUser.set(userId, asked);
      if (!memo) this.platformAdminStandings.set(key, perUser);
    }
    return asked;
  }

  /**
   * The pending slot `actorId` takes on `pending`, or `undefined` — the ONE
   * slot test (`heldSlot`, `approver-address.ts`) every decision method reads,
   * with `actorId` exactly as {@link ApprovalActors.resolveActor} returned it.
   *
   * The default actor (the caller's own user id) takes a slot under their user
   * id, their account's email or the `position:<p>` address of a position they
   * hold; a named position address takes its position's slot. That is the set
   * `resolveActor` already admitted — a holder could always decide a
   * `position:<p>` slot by naming that exact spelling — so this widens nobody:
   * it makes the default actor reach the same slot. A user who holds a
   * different position takes nothing.
   *
   * ⭐ What a slot-gated action records: TWO facts, each in its own column.
   * `sys_approval_action.acted_as` is the slot it was admitted under — the
   * slot's own stored spelling — and `actor_id` is the person
   * (`recordedActor`). The slot has to be recorded in its stored
   * spelling: the multi-approver tally (`decideNode`, `attachDecisionProgress`)
   * counts approvals by matching `acted_as` against the slate's slots, so a
   * decision recorded under any other spelling would leave its slot pending
   * after its holder approved. The already-acted probe in `visibleRequestIds`
   * reads the same addresses back from `acted_as`. ⛔ No slot reader falls back
   * to `actor_id` (#21411).
   */
  async takenSlot(
    pending: readonly string[],
    actorId: string,
    context: ExecutionContext,
    caller?: ActingCaller | null,
  ): Promise<string | undefined> {
    // `caller`: the {@link ApprovalActors.actingCaller} a method already resolved for this
    // context, so a method that reads it twice (reassign) asks once.
    return heldSlot(pending, actorId, caller !== undefined ? caller : await this.actingCaller(context));
  }

  /**
   * The SLA deadline of one stored request — the ONE function the sweep and
   * the `sla_due_at` read projection share (ADR-0157 D12), so the displayed due
   * time is the one the sweep acts on. `undefined` when the node declares no
   * SLA.
   *
   * `wall_clock` (the default): {@link slaDueAt}, unchanged. `working_time`:
   * `timeoutHours` working hours after `created_at` on the request
   * organization's calendar, named by `escalation.calendar` or else its default
   * (D2), recomputed on every call and never stored (D12). A calendar refusal
   * (none resolves, or it is not maintained that far, D8) answers
   * `{ refusal }` instead of a deadline (D9); every other failure throws, and
   * each caller costs only that row its deadline: the sweep skips it until the
   * next pass, {@link ApprovalActors.projectWorkingTimeDue} serves it with none.
   */
  async slaDeadline(raw: any, cfg: any): Promise<SlaDeadline | undefined> {
    if (!escalationCountsWorkingTime(cfg)) {
      const due = slaDueAt(raw?.created_at, cfg);
      return due ? { due } : undefined;
    }
    const esc = cfg.escalation;
    const hours = esc.timeoutHours;
    if (typeof hours !== 'number' || hours <= 0 || !raw?.created_at) return undefined;
    const start = Date.parse(String(raw.created_at));
    if (Number.isNaN(start)) return undefined;
    const calendar = typeof esc.calendar === 'string' && esc.calendar.trim() !== '' ? esc.calendar.trim() : undefined;
    try {
      const service = this.workCalendar?.();
      if (!service) throw new WorkCalendarUnresolvedError(calendar === undefined ? 'no_default' : 'not_found', calendar);
      const due = await service.addWorkingHours(
        { organizationId: raw.organization_id ? String(raw.organization_id) : undefined, calendar },
        start,
        hours,
      );
      return { due: new Date(due).toISOString() };
    } catch (err) {
      if (isWorkCalendarRefusal(err)) return { refusal: slaDueRefusalOf(err) };
      throw err;
    }
  }

  /**
   * [ADR-0157 D9, D12] Serve each `working_time` row's deadline, or why its
   * calendar cannot count it, through {@link ApprovalActors.slaDeadline}. `raws[i]` is the
   * stored row `rows[i]` was mapped from; a `wall_clock` row already carries
   * its deadline from the synchronous mapper and is left alone.
   *
   * A calendar read that errors (not a refusal) costs only its own row the
   * deadline: it is logged and that row is served with none, never a
   * wall-clock one (D2). Every caller serves a row that is already written —
   * `openNodeRequest` after the insert and the approvers' notices, the list
   * and single reads — so the error never fails the write or the other rows.
   * The sweep reads {@link ApprovalActors.slaDeadline} itself and retries the row next pass.
   */
  async projectWorkingTimeDue(raws: readonly any[], rows: ApprovalRequestRow[]): Promise<void> {
    for (let i = 0; i < rows.length; i++) {
      const cfg = parseJson<any>(raws[i]?.node_config_json, undefined);
      if (!escalationCountsWorkingTime(cfg)) continue;
      let deadline: SlaDeadline | undefined;
      try {
        deadline = await this.slaDeadline(raws[i], cfg);
      } catch (err: any) {
        this.logger?.warn?.('[approvals] working-time SLA deadline could not be computed; the request is served without one', {
          request: raws[i]?.id, error: err?.message ?? String(err),
        });
        continue;
      }
      if (!deadline) continue;
      if ('refusal' in deadline) rows[i]!.sla_due_refusal = deadline.refusal;
      else rows[i]!.sla_due_at = deadline.due;
    }
  }
}

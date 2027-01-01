// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Who an approver slot resolves to, around the group reads: a step's slate,
// expanded spec by spec (`expandApprovers`), each spec resolved to its people
// (`resolveApproverSpec`); which
// organization's directory an approver is looked up in (ADR-0105 D9), an
// `expression` approver's evaluation and expansion, the out-of-office
// delegation a person's slot is rerouted along, whether an address names an
// account, and the warnings a slot logs when it resolves to nobody or its read
// fails. `ApprovalService` builds exactly one `ApproverResolver` and asks it
// wherever a slate is resolved. A module of the service: it imports nothing
// from `../approval-service.ts` and declares no execution context of its own.
// The group reads go through the service's one {@link ApproverHolders}, handed
// in; the one read made here (the delegation lookup) is the system's read,
// made with the one system context the host hands it (`systemContext`), so the
// service's declaration stays the only one.

import { approverTypeIsOrgScoped, canonicalApproverType } from '@objectstack/spec/automation';
import { ExpressionEngine, collectCelRootIdentifiers } from '@objectstack/formula';
import { isGrantActive } from '@objectstack/core';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  filterApproversWhoCanRead,
  resolveApproverDirectoryOrg,
  type ApproverOrgScopeDeps,
  type ApproverOrgScopeEngine,
} from '../approver-org-scope.js';
import {
  PLATFORM_ADMIN_ADDRESS,
  readsAsPlatformAdminAddress,
  withoutPlatformAdminAddress,
} from '../approver-address.js';
import {
  approverOriginRef,
  recordApproverOrigin,
  recordOriginLabel,
  resolveQueueOriginLabel,
} from '../approver-origins.js';
import type { ApprovalClock, ApprovalEngine, ApprovalServiceOptions } from './options.js';
import {
  APPROVER_EXPRESSION_ROOTS,
  ApproverDirectoryUnreadableError,
  type ApproverExpressionContext,
  crossOrgFilterReadFailure,
  DIRECTORY_REFUSING_APPROVER_TYPES,
  GRAPH_APPROVER_TYPES,
  OOO_MAX_CHAIN,
  type OooSubstitution,
  PERSON_APPROVER_TYPES,
} from './approver-directory.js';
import type { ApprovalSubject } from './approver-company-levels.js';
import type { ApproverHolders } from './approver-holders.js';
import type { SlateMembership } from './current-members.js';
import { organizationNamed } from './ids.js';
import type { AddressedAccount } from './person-address.js';
import { csvSplit } from './rows.js';

/**
 * An approver entry that cannot be answered as it is written: its `expression`
 * does not parse, reads what is not bound, cannot be evaluated or yields
 * something that is no id, or the resolver refuses what the entry declares
 * (`resolveAs`, `organization`).
 *
 * The class says where the failure comes from, so nobody has to read the
 * message: a failed read of an approver's people is never one of these. A step
 * that opens fails on both alike. The second look-up of an open step
 * (`approver-reresolution.ts`) asks the other entries after this one, and nobody
 * after a failed read.
 */
export class UnanswerableApproverError extends Error {}

/** A person an authored value names: `slot` as the slate stores them, `asked` as a look-up by user id takes them. */
interface NamedPerson {
  readonly slot: string;
  readonly asked: string;
}

/** What `ApprovalService` hands its one {@link ApproverResolver}. */
export interface ApproverResolverDeps {
  readonly engine: ApprovalEngine;
  readonly logger?: ApprovalServiceOptions['logger'];
  /**
   * The host's one system context, which the delegation read here
   * ({@link ApproverResolver.lookupActiveDelegation}) is made with. Passed in,
   * never declared or built here: the service's declaration is the only one.
   */
  readonly systemContext: ExecutionContext;
  /**
   * The service's one {@link ApproverHolders}, which every group read a slot
   * expands through is asked of. Passed in, never built here: one holders
   * instance per service.
   */
  readonly holders: ApproverHolders;
  /**
   * [ADR-0105 D9] The tenancy posture provider the org-scope helpers ask,
   * asked on every call: the host's slot is late-bound
   * (`attachTenancyPosture`), so the module never keeps the provider it saw at
   * construction.
   */
  readonly tenancyPosture: () => string | undefined;
  /**
   * The host's clock, asked on every call for the instant a slate resolved
   * without one ({@link ApproverResolver.expandApprovers}' `now`) is judged
   * at. A getter: the host assigns its clock after it builds this module.
   */
  readonly clock: () => ApprovalClock;
}

export class ApproverResolver {
  private readonly engine: ApprovalEngine;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly systemContext: ExecutionContext;
  private readonly holders: ApproverHolders;
  private readonly tenancyPosture: () => string | undefined;
  private readonly clock: () => ApprovalClock;

  constructor(deps: ApproverResolverDeps) {
    this.engine = deps.engine;
    this.logger = deps.logger;
    this.systemContext = deps.systemContext;
    this.holders = deps.holders;
    this.tenancyPosture = deps.tenancyPosture;
    this.clock = deps.clock;
  }

  /** Deps bundle for the ADR-0105 D9 org-scope helpers. */
  get orgScopeDeps(): ApproverOrgScopeDeps {
    return {
      engine: this.engine as unknown as ApproverOrgScopeEngine,
      posture: this.tenancyPosture,
      logger: this.logger,
    };
  }

  /**
   * [ADR-0105 D9] Which organization's directory resolves ONE approver spec.
   * Absent declaration ⇒ the request's own organization (unchanged, no reads).
   */
  async directoryOrgFor(a: any, requestOrgId: string | null | undefined): Promise<string | null | undefined> {
    const rawType = String(a?.type ?? '');
    try {
      return await resolveApproverDirectoryOrg(
        this.orgScopeDeps,
        a?.organization,
        requestOrgId,
        rawType,
        approverTypeIsOrgScoped(rawType),
      );
    } catch (err) {
      // It throws only to refuse the declaration. A read of the organizations that fails there is
      // answered as an organization that does not exist, and is refused in the same words.
      throw new UnanswerableApproverError(err instanceof Error ? err.message : String(err));
    }
  }

  /** One warning for an approver entry whose resolution reached the platform administrators' slot. */
  warnPlatformSlotNotOpened(type: string, index: number): void {
    this.logger?.warn?.(
      `[approvals] approver #${index} ('${type}') resolved to the platform administrators' slot, which only an `
      + `approver of type 'platform_admin' opens. It adds no slot to this request; a slate left naming no one is `
      + `decided by the node's onEmptyApprovers.`,
      { type, index },
    );
  }

  /**
   * [#29362, #29606] The one warning an approver slot logs when its expansion
   * FAILED — a directory or read-filter lookup threw — rather than came back
   * empty: the slot falls back to its literal, and the line carries the error.
   * Shared by the static graph types ({@link ApproverResolver.resolveApproverSpec}) and an
   * `expression` approver's `resolveAs` values ({@link ApproverResolver.resolveExpressionApprovers},
   * which passes its source as `expression`), so the two cannot drift.
   */
  warnExpansionFailed(
    type: string,
    value: unknown,
    organizationId: string | null | undefined,
    error: string,
    expression?: string,
  ): void {
    this.logger?.warn?.(
      `[approvals] approver '${type}:${value}' could not be expanded — a directory or read-filter lookup failed, so the `
      + `slot falls back to its literal rather than route to part of its people. Fix the read (see error); `
      + `a slate left naming no one is decided by the node's onEmptyApprovers.`,
      {
        type, value, organizationId: organizationId ?? null, error,
        ...(expression === undefined ? {} : { expression }),
      },
    );
  }

  /**
   * Resolve an `expression` approver (#3447 P2): evaluate its CEL source at
   * node entry against the three explicit roots — `current` (live record),
   * `trigger` (submit snapshot), `vars` (flow variables) — then expand the
   * result into people per `resolveAs`. `today()` is the day in the run's zone
   * ({@link ApproverExpressionContext.timezone}).
   *
   * Every failure here THROWS (config/parse errors as `VALIDATION_FAILED`,
   * evaluation faults as `EXPRESSION_FAILED`, both as
   * {@link UnanswerableApproverError}) so the approval node fails
   * loudly instead of opening a request routed to nobody — an approver
   * expression that cannot run is a routing bug, never "condition not met".
   * Error messages carry the correct spelling because their primary reader is
   * the AI author fixing the flow on the next validate pass.
   *
   * Returns `slots` (approver id + optional per_group sub-key) and `raw` (the
   * expression's own values, pre-expansion) for the `__resolvedFrom` audit.
   */
  async resolveExpressionApprovers(
    a: any,
    liveRecord: any,
    organizationId: string | null | undefined,
    now: number,
    substitutions?: OooSubstitution[],
    exprCtx?: ApproverExpressionContext,
    onDirectoryFailure: 'refuse' | 'literal' = 'refuse',
    slotsFollowDelegation = true,
    subject?: ApprovalSubject,
  ): Promise<{ slots: Array<{ id: string; subGroup?: string }>; raw: string[] }> {
    const source = String(a.value ?? '').trim();
    if (!source) {
      throw new UnanswerableApproverError('VALIDATION_FAILED: expression approver has an empty expression');
    }

    // Closed-root pre-check. The runtime env resolves ANY unknown root as dyn →
    // null, so `record.x` / a bare field would silently yield an empty slate;
    // reject it here with the correct spelling instead.
    const parsed = collectCelRootIdentifiers(source);
    if (!parsed.ok) {
      throw new UnanswerableApproverError(`VALIDATION_FAILED: expression approver does not parse: ${parsed.error} — source: \`${source}\``);
    }
    const illegal = parsed.roots.filter(r => !APPROVER_EXPRESSION_ROOTS.has(r));
    if (illegal.length) {
      const hint = illegal.includes('record') || illegal.includes('previous')
        ? `\`record\`/\`previous\` are not bound here — write \`current.<field>\` for the record's live state `
          + `at node entry, or \`trigger.<field>\` for the submit-time snapshot (\`vars.previous\` carries the pre-update row)`
        : `did you mean \`current.<field>\` (live record), \`trigger.<field>\` (submit snapshot), or \`vars.<name>\` (flow variable)?`;
      throw new UnanswerableApproverError(
        `VALIDATION_FAILED: expression approver references \`${illegal.join('`, `')}\` — `
        + `only \`current.*\`, \`trigger.*\` and \`vars.*\` are available; ${hint}. Source: \`${source}\``,
      );
    }

    const result = ExpressionEngine.evaluate(
      { dialect: 'cel', source },
      {
        extra: { current: liveRecord ?? {}, trigger: exprCtx?.trigger ?? {}, vars: exprCtx?.vars ?? {} },
        ...(exprCtx?.timezone ? { timezone: exprCtx.timezone } : {}),
      },
    );
    if (!result.ok) {
      throw new UnanswerableApproverError(
        `EXPRESSION_FAILED: expression approver failed to evaluate (${result.error.kind}): `
        + `${result.error.message} — source: \`${source}\``,
      );
    }

    // Normalize to a string list: a user-id/CSV string, an array of ids, or
    // null/empty (an EMPTY slate — legal, handled by onEmptyApprovers). Any
    // other shape is a config bug, rejected loudly.
    const value = result.value as unknown;
    let raw: string[];
    if (value == null || value === '') {
      raw = [];
    } else if (typeof value === 'string') {
      raw = csvSplit(value);
    } else if (Array.isArray(value)) {
      const bad = value.find(v => v != null && typeof v !== 'string' && typeof v !== 'number');
      if (bad !== undefined) {
        throw new UnanswerableApproverError(
          `EXPRESSION_FAILED: expression approver must yield ids (string / CSV / string array), `
          + `got an array containing ${typeof bad} — source: \`${source}\``,
        );
      }
      raw = value.map(v => String(v ?? '').trim()).filter(Boolean);
    } else {
      throw new UnanswerableApproverError(
        `EXPRESSION_FAILED: expression approver must yield ids (string / CSV / string array), `
        + `got ${typeof value} — source: \`${source}\``,
      );
    }

    // `resolveAs` expansion. `user` (default): each value IS a person —
    // individually routed, so OOO delegation applies (#1322). Graph kinds
    // re-expand each value through the same lookups the static types use; a
    // group still has its other members, so like the static graph types they
    // are NOT OOO-substituted, and with per_group each intermediate value
    // forms its own sub-group (one sign-off per returned department). A value
    // whose expansion is empty keeps a `<kind>:<value>` literal slot — same
    // unstaffed-target behaviour (and #3424 admin rescue) as the static types.
    const resolveAs = String(a.resolveAs ?? 'user');
    if (resolveAs === 'user') {
      // #27879: each value takes the `field` treatment (#27752) — the slot is
      // the id only when an account carries it. One that resolves to no one
      // warns and adds no slot, so a slate it leaves empty reaches the node's
      // onEmptyApprovers; a failed read keeps the slot.
      const slots: Array<{ id: string }> = [];
      const named = await this.namedPeople(raw);
      const membership = await this.membershipOf(named.map(({ asked }) => asked), organizationId);
      for (const person of named) {
        const id = person.slot;
        const routed = await this.routeOf(
          person, now, organizationId, substitutions, membership, slotsFollowDelegation,
        );
        if (routed.length === 1 && routed[0] === id && !id.includes(':') && await this.namesNoAccount(id)) {
          this.logger?.warn?.(
            `[approvals] approver 'expression' id '${id}' expanded to nobody — the slot names no one, so no `
            + `one is asked through it. Staff it or re-point the expression; a slate left naming no one is decided `
            + `by the node's onEmptyApprovers.`,
            { type: 'expression', value: source, id, organizationId: organizationId ?? null },
          );
          continue;
        }
        for (const r of routed) slots.push({ id: r });
      }
      return { slots, raw };
    }
    // [ADR-0105 D9] An expression that re-expands into a graph kind consults the
    // same org-scoped directories the static types do, so it honours the same
    // targeting. Resolved once for the whole slate, before the per-value loop —
    // the declaration is a property of the spec, not of what the CEL returned.
    const directoryOrg = await this.directoryOrgFor(a, organizationId);
    const crossOrg = directoryOrg !== organizationId;
    // Whose members the expansion screens to; a cross-organization slate is
    // screened to the request's below.
    const memberOf = crossOrg ? null : directoryOrg;
    const slots: Array<{ id: string; subGroup: string }> = [];
    for (const key of raw) {
      let users: string[] = [];
      try {
        if (resolveAs === 'department') users = await this.holders.expandBusinessUnitUsers(key, directoryOrg, memberOf, now);
        else if (resolveAs === 'position') {
          users = await this.holders.expandPositionUsers(key, directoryOrg, memberOf, crossOrg ? undefined : subject);
        }
        // #10230: `directoryOrg` and NOT the request org, the opposite of the
        // static `team` branch — and deliberately so. `expression` IS org-scoped
        // (APPROVER_ORG_SCOPED), so a declaration here resolves to a legitimately
        // retargeted sibling organization and the team must belong to the
        // directory actually being consulted. `filterApproversWhoCanRead` below
        // then applies the D2 read screen to what comes back, exactly as it
        // already does for the other `resolveAs` kinds.
        else if (resolveAs === 'team') users = await this.holders.expandTeamUsers(key, directoryOrg, memberOf);
        else {
          throw new UnanswerableApproverError(
            `VALIDATION_FAILED: expression approver has unknown resolveAs '${resolveAs}' — `
            + `use 'user', 'department', 'position', or 'team'`,
          );
        }
      } catch (err: any) {
        if (String(err?.message ?? '').startsWith('VALIDATION_FAILED')) throw err;
        // [ADR-0142 D6 as amended; ruling record 6599731698, letter B] A
        // `team` or `position` value is read through the same expanders as the
        // static types, and refuses the node the same way.
        if (onDirectoryFailure === 'refuse' && DIRECTORY_REFUSING_APPROVER_TYPES.has(resolveAs)) {
          throw new ApproverDirectoryUnreadableError({
            type: resolveAs, value: key, organizationId: directoryOrg,
            failedRead: err instanceof Error ? err.message : String(err), expression: source, cause: err,
          });
        }
        // [#29606] The literal slot below is the same fallback the static graph
        // types take, and it says why exactly as they do: a failed read is not
        // an unstaffed value, so an operator is pointed at the read rather than
        // at staffing it.
        this.warnExpansionFailed(resolveAs, key, organizationId, err instanceof Error ? err.message : String(err), source);
        users = [];
      }
      if (crossOrg && users.length) {
        try {
          users = await filterApproversWhoCanRead(this.orgScopeDeps, users, organizationId, {
            approverType: resolveAs, value: key, directoryOrgId: directoryOrg,
          });
        } catch (err) {
          // [#29604] The read filter is a read behind a `team` or `position`
          // value as much as the expansion is: it refuses the node the same
          // way, naming the filter's read as the static resolver's `bounded`
          // does. Every other case fails as it always did.
          if (onDirectoryFailure === 'refuse' && DIRECTORY_REFUSING_APPROVER_TYPES.has(resolveAs)) {
            throw new ApproverDirectoryUnreadableError({
              type: resolveAs, value: key, organizationId: directoryOrg,
              failedRead: crossOrgFilterReadFailure(directoryOrg, organizationId, err), expression: source, cause: err,
            });
          }
          throw err;
        }
      }
      if (!users.length) {
        slots.push({ id: `${resolveAs}:${key}`, subGroup: key });
        continue;
      }
      for (const u of users) slots.push({ id: u, subGroup: key });
    }
    return { slots, raw };
  }

  /**
   * Out-of-office auto-skip (#1322 M1). Given an individually-routed approver
   * id, follow any active `sys_approval_delegation` chain and return the id the
   * slot should actually go to — the delegate acts under their own identity, so
   * no impersonation is involved. Returns `[userId]` unchanged when there is no
   * active delegation. Each hop is appended to `collector` (when supplied) so
   * the caller can audit + notify (M4).
   *
   * The chain (A out → B, B out → C, …) is bounded by {@link OOO_MAX_CHAIN} and
   * stops on a self-reference or a cycle, so a mis-declared loop degrades to the
   * last reachable delegate rather than hanging.
   *
   * Whoever decides on a request is a member of its organization, on both sides
   * of every hop. A `userId` who is not a current member opens no slot, and a
   * delegation they declared hands nothing on: the answer is EMPTY. A chain
   * that meets a delegate who is not one is broken: the slot stays with the
   * original approver, as for a delegate no account carries.
   * `membership` is the slate's one reading (`current-members.ts`), which says
   * when nobody is judged; a caller that resolves several people primes it with
   * all of them first ({@link ApproverResolver.membershipOf}).
   *
   * `slotsFollowDelegation: false` (`expandApprovers`' option of that name)
   * reads no delegation: a member's slot is their own.
   */
  async applyOooDelegation(
    userId: string,
    now: number,
    organizationId?: string | null,
    collector?: OooSubstitution[],
    membership: SlateMembership = this.holders.slateMembership(organizationId),
    slotsFollowDelegation = true,
  ): Promise<string[]> {
    const start = String(userId ?? '').trim();
    if (!start) return [];
    if (await this.isOutsideSlateOrganization(start, membership)) {
      this.logger?.warn?.(
        `[approvals] '${start}' takes no approver slot — they hold no current membership in the request's `
        + `organization '${organizationId}', and whoever decides on a request is a member of its organization. `
        + `Grant them a membership in it, or re-point the approver; a slate left naming no one is decided by the `
        + `node's onEmptyApprovers.`,
        { userId: start, requestOrganizationId: organizationId ?? null },
      );
      return [];
    }
    if (!slotsFollowDelegation) return [start];
    const mark = collector?.length ?? 0;
    let current = start;
    const visited = new Set<string>([current]);
    for (let hop = 0; hop < OOO_MAX_CHAIN; hop++) {
      const del = await this.lookupActiveDelegation(current, now, organizationId);
      if (!del) break;
      const named = String(del.delegate_id ?? '').trim();
      const to = (await this.accountForEmail(named))?.email ?? named;
      if (!to || to === current || visited.has(to)) break; // no-op / self / cycle
      if (!readsAsPlatformAdminAddress(to) && await this.isOutsideSlateOrganization(to, membership)) {
        this.logger?.warn?.(
          `[approvals] out-of-office delegate '${to}' of '${start}' holds no current membership in the request's `
          + `organization '${organizationId}', so the slot stays with '${start}'. Point the delegation at a member `
          + `of that organization, or delete it.`,
          { delegatorId: start, delegateId: to, requestOrganizationId: organizationId ?? null },
        );
        if (collector) collector.length = mark;
        return [start];
      }
      collector?.push({ from: current, to, reason: del.reason != null ? String(del.reason) : null });
      visited.add(to);
      current = to;
    }
    // #27752: a delegate no account carries is a slot no one can take. The
    // original approver is a person the route already named, and delegation is
    // only their convenience, so a broken one routes back to them — never to
    // no slot — with the "expanded to nobody" warning, and its hops leave the
    // collector so no substitution is audited or notified. A failed read
    // proves nothing, so the delegate stays.
    // A delegation hands a slot to a person. The platform administrators' slot
    // is opened only by the approver type that names them, so the slot stays
    // with the original approver and the hops are not audited.
    if (current !== start && readsAsPlatformAdminAddress(current)) {
      this.logger?.warn?.(
        `[approvals] out-of-office delegate of '${start}' is the platform administrators' slot, which a delegation `
        + `cannot hand a request to, so the slot stays with '${start}'. Point the delegation at a person, or `
        + `delete it.`,
        { delegatorId: start, organizationId: organizationId ?? null },
      );
      if (collector) collector.length = mark;
      return [start];
    }
    if (current !== start && !current.includes(':') && await this.namesNoAccount(current)) {
      this.logger?.warn?.(
        `[approvals] out-of-office delegate '${current}' of '${start}' expanded to nobody — the delegation `
        + `names no account, so the slot stays with '${start}'. Point the delegation at a current user, or `
        + `delete it.`,
        { delegatorId: start, delegateId: current, organizationId: organizationId ?? null },
      );
      if (collector) collector.length = mark;
      return [start];
    }
    return [current];
  }

  /**
   * The membership reading of a slate built in `organizationId`, primed with
   * the people `ids` names in ONE read. An address (`kind:value`) names no
   * person and an email is read as the account carrying it, so neither is
   * asked here.
   */
  private async membershipOf(ids: readonly string[], organizationId: string | null | undefined): Promise<SlateMembership> {
    const membership = this.holders.slateMembership(organizationId);
    await membership.prime(ids.filter((id) => !id.includes(':') && !id.includes('@')));
    return membership;
  }

  /**
   * Is the person `value` names (a user id, or the email an account carries)
   * outside the organization the slate is built in? An address, and an email
   * no account carries, name no person to judge.
   */
  private async isOutsideSlateOrganization(value: string, membership: SlateMembership): Promise<boolean> {
    if (!membership.organizationId || value.includes(':')) return false;
    const person = value.includes('@') ? (await this.accountForEmail(value))?.id : value;
    return person !== undefined && membership.isOutside(person);
  }

  /**
   * Whether no account carries `value` — the {@link ApproverHolders.reassignTargetRefusal}
   * predicate asked with NO organization, as a `user` approver asks it
   * (#27397). A failed read proves nothing, so it answers `false`.
   */
  async namesNoAccount(value: string): Promise<boolean> {
    try { return (await this.holders.reassignTargetRefusal(value, null)) !== undefined; } catch { return false; }
  }

  /**
   * The account the email `value` names, in any letter case
   * ({@link ApproverHolders.accountOfAddress}), or `undefined` when `value` is
   * not an email, names no one account, or the read fails: the addressing path
   * fails open, so a failed read leaves the value as is.
   */
  async accountForEmail(value: string): Promise<AddressedAccount | undefined> {
    try { return await this.holders.accountOfAddress(value); } catch { return undefined; }
  }

  /**
   * The people `values` name, each as its slot stores it and as a look-up asks
   * for it: an email is stored in the spelling of the account it names, and
   * asked as that account's id. Everything else is both as written.
   */
  private async namedPeople(values: readonly string[]): Promise<NamedPerson[]> {
    const out: NamedPerson[] = [];
    for (const value of values) {
      const account = await this.accountForEmail(value);
      out.push(account ? { slot: account.email, asked: account.id } : { slot: value, asked: value });
    }
    return out;
  }

  /**
   * Where the slot of `person` goes ({@link ApproverResolver.applyOooDelegation}).
   * A delegation names its delegator by user id, so an email is asked as the
   * id of the account carrying it; a route that ends on that id (no
   * delegation, or one that routes back) keeps the address, in the account's
   * own spelling: every reader of a slot compares it by exact text.
   */
  private async routeOf(
    person: NamedPerson,
    now: number,
    organizationId: string | null | undefined,
    collector: OooSubstitution[] | undefined,
    membership: SlateMembership | undefined,
    slotsFollowDelegation: boolean,
  ): Promise<string[]> {
    const routed = await this.applyOooDelegation(
      person.asked, now, organizationId, collector, membership, slotsFollowDelegation,
    );
    return routed.map((id) => (id === person.asked ? person.slot : id));
  }

  /**
   * The active OOO delegation for a delegator at `now`, or null. Validity is the
   * shared `isGrantActive` half-open window (ADR-0091 D2), enforced here at
   * resolution time — never by a background job. When several rows are active,
   * the one expiring soonest wins (the most specific coverage window).
   *
   * **A delegation applies only in its own organization (ADR-0131).** A row
   * reroutes a request's approver only when the row's `organization_id` is the
   * request's organization: the rule `grantAppliesInTenant`
   * (`@objectstack/core`, `resolve-authz-context.ts`) applies to a stored
   * position or permission-set grant, read the same way here.
   *
   *  - A delegation of another organization reroutes nothing in this one.
   *  - An organization-less delegation reroutes nothing anywhere. "NULL means
   *    every organization" is the reading ADR-0131 retired (D1: nothing reads a
   *    NULL tenant value as an owner). Under a wall no write produces such a row
   *    any more: a session insert is stamped with its active organization, an
   *    elevated insert with none is refused (D9), and the write wall refuses an
   *    update that empties the column. What remains is stored state from before.
   *    The D10 ceremony attributes it to the Default Organization under
   *    `single`; under a wall it has no anchor, so the ceremony reports it and
   *    leaves it NULL. Such a row is reported here at `warn` with its remedy,
   *    because its author still sees it in Setup and nothing else says it has
   *    stopped applying.
   *  - A request with no organization takes no delegation: a missing
   *    organization has no "every organization" reading either.
   *
   * The rule is the same in every posture (ADR-0131 D11). Under `single`, D9
   * stamps the Default Organization on the delegation its author writes and on
   * the record a request is about, and the request takes its record's
   * organization, so a delegation written there applies as it did before.
   */
  async lookupActiveDelegation(
    delegatorId: string,
    now: number,
    organizationId?: string | null,
  ): Promise<any | null> {
    if (!delegatorId) return null;
    let rows: any[] = [];
    try {
      rows = await this.engine.find('sys_approval_delegation', {
        where: { delegator_id: delegatorId },
        fields: ['id', 'delegator_id', 'delegate_id', 'valid_from', 'valid_until', 'reason', 'organization_id'],
        limit: 50,
        context: this.systemContext,
      } satisfies EngineQueryOptions);
    } catch { return null; } // table absent on minimal stacks — no OOO, resolve as-is
    const requestOrg = organizationNamed(organizationId);
    const active: any[] = [];
    for (const r of rows ?? []) {
      if (!isGrantActive(r, now)) continue;
      const rowOrg = organizationNamed(r?.organization_id);
      if (rowOrg === null) {
        this.logger?.warn?.(
          `[approvals] out-of-office delegation '${r?.id}' (${delegatorId} → ${r?.delegate_id}) names no `
          + `organization, so it reroutes no approval: a delegation applies only to approvals in the `
          + `organization it belongs to. Create it again while signed in to the organization whose `
          + `approvals it should cover, and delete this one; on a single-organization deployment, `
          + `'os migrate organization-ownership --apply' attributes it to the Default Organization instead.`,
          { delegationId: r?.id, delegatorId, delegateId: r?.delegate_id, requestOrganizationId: requestOrg },
        );
        continue;
      }
      if (rowOrg === requestOrg) active.push(r);
    }
    if (!active.length) return null;
    active.sort((a: any, b: any) => {
      const au = a.valid_until ? Date.parse(String(a.valid_until)) : Number.POSITIVE_INFINITY;
      const bu = b.valid_until ? Date.parse(String(b.valid_until)) : Number.POSITIVE_INFINITY;
      return au - bu;
    });
    return active[0];
  }

  /**
   * Expand the approvers on an Approval node into user IDs by querying the
   * graph tables for `team:` / `department:` / `position:` /
   * `org_membership_level:` / `manager:` approver types. A GROUP type whose
   * lookup produces nothing falls back to a prefixed literal (`type:value`) —
   * for `position` that literal is the address a holder staffed later decides
   * under. A PERSON type (`manager`, `field`) that resolves to nobody adds no
   * slot at all ({@link PERSON_APPROVER_TYPES}, #22558): its literal could be
   * taken by no one.
   *
   * **Graph semantics:**
   *   - `team`       → flat members of `sys_team` (better-auth; no BFS)
   *   - `department` → recursive BFS of `sys_business_unit.parent_business_unit_id`
   *                    → members of every descendant via `sys_business_unit_member`
   *   - `position`   → holders at the nearest company level of `opts.subject`'s
   *                    record where the organization has several companies, else
   *                    every holder: `sys_user_position` ∪ `sys_member.role`
   *                    transition source (ADR-0090 D3 / ADR-0057 D4)
   *   - `org_membership_level`
   *                  → users with `sys_member.role = value` in tenant — the
   *                    better-auth MEMBERSHIP TIER (owner/admin/member), not a
   *                    position; author `position` for org positions
   *   - `queue`      → the queue's members at node entry, through the
   *                    `ownership-queue` service (ADR-0142 D6); an empty
   *                    expansion adds no slot, like a PERSON type
   *   - `manager`    → `sys_user.manager_id` of `record[value] ?? record.owner_id`
   *   - `field`      → literal user id stored in `record[value]`
   *   - `user`       → literal value
   *
   * `role` is accepted as the deprecated spelling of `org_membership_level`
   * (ADR-0090 D3) for one window: it resolves identically — the empty-lookup
   * fallback literal included — and logs a warning.
   *
   * **Out-of-office (#1322 M1):** individually-routed approvers — the ones that
   * resolve to a specific person (`user` / `field` / `manager`) — are passed
   * through {@link ApproverResolver.applyOooDelegation}, which reroutes them onto
   * an active delegate when the resolved user has declared OOO. Group/graph
   * approvers (`team` / `department` / `position` / `org_membership_level`) are
   * left untouched: a group still has its other members, and position-routed
   * leave is already covered by ADR-0091 job delegation. Pass an `opts.now` /
   * `opts.substitutions` collector to record the hops for audit + notification.
   * `opts.slotsFollowDelegation: false` is for a slate addressed to a role
   * whose holders the caller expanded itself (the organization's
   * administrators), which keeps its whole membership as a group type does.
   */
  async expandApprovers(
    step: any,
    record?: any,
    organizationId?: string | null,
    opts?: {
      now?: number;
      substitutions?: OooSubstitution[];
      groups?: Record<string, string[]>;
      /**
       * Collector: the `queue` / `position` reference each expanded slot came
       * from (`approver-origins.ts`), snapshotted as the request opens.
       */
      origins?: Record<string, string[]>;
      /** Collector: the label each queue origin resolved to for the step (`approver-origins.ts`). */
      originLabels?: Record<string, string | null>;
      /** #3447 P2: `trigger`/`vars` roots, and the run's zone, for `expression` approvers. */
      exprCtx?: ApproverExpressionContext;
      /**
       * #3447 P2 audit collector: what each dynamic spec resolved FROM (the
       * live field value / the expression's intermediate values), snapshotted
       * as `__resolvedFrom` so "why these people" stays answerable later.
       */
      resolvedFrom?: Record<string, unknown>;
      /**
       * [ADR-0142 D6 as amended] What a failed directory read behind a
       * `queue` / `team` / `position` approver does: `'refuse'` (the default)
       * throws {@link ApproverDirectoryUnreadableError}, so a node never opens on
       * a slate it could not read; `'literal'` keeps the slot's `type:value`
       * literal, for the one reader that re-resolves a slate AFTER a decision
       * was recorded and must not fail it (`decide`'s pre-snapshot tally).
       */
      onDirectoryFailure?: 'refuse' | 'literal';
      /**
       * [ADR-0150 D3] The package the step is declared in — its flow's
       * (`ApprovalRuns.flowPackageOf`) — which a `queue` approver's name is read
       * from. `null` / omitted: environment-wide, as before.
       */
      callerPackageId?: string | null;
      /**
       * Does a slot naming a person follow that person's out-of-office
       * delegation? `true` when omitted.
       */
      slotsFollowDelegation?: boolean;
      /**
       * The record the approval is about, by whose company a position's holders
       * are looked up (`ApproverHolders.expandPositionUsers`). Omitted: every
       * holder in the organization.
       */
      subject?: ApprovalSubject;
    },
  ): Promise<string[]> {
    if (!step || !Array.isArray(step.approvers)) return [];
    const onDirectoryFailure = opts?.onDirectoryFailure ?? 'refuse';
    const now = opts?.now ?? this.clock().now().getTime();
    const slotsFollowDelegation = opts?.slotsFollowDelegation ?? true;
    const out: string[] = [];
    // A person is a member of a per_group group once (#28684): the tally sizes
    // each group and counts each approval by these tags, so a repeated tag let
    // one signature count twice toward `minApprovals`.
    const tag = (id: string, group: string): void => {
      if (!opts?.groups) return;
      const tags = (opts.groups[id] ??= []);
      if (!tags.includes(group)) tags.push(group);
    };
    const specs: any[] = step.approvers;
    for (let idx = 0; idx < specs.length; idx++) {
      const a = specs[idx];
      if (!a) continue;
      // #28684: the slate ONE spec builds names each resolved person once, in
      // first-appearance order, and only AFTER resolution, so out-of-office
      // delegation is included: an expression yielding `['u2', 'u2']`, a field
      // holding `'u2,u2'`, two ids delegated to the same delegate, or one
      // member of two departments a `resolveAs` expression returned, each
      // opens one slot. Every group the person resolved into is still tagged.
      // Across specs the slate is unchanged: a person two specs name stands
      // once per spec, as `pending_approvers` always recorded.
      const named = new Set<string>();
      // Approvers without an explicit `group` each form their own group keyed
      // by position (#3266), so a plain per-approver list behaves predictably.
      const groupKey = a.group != null && String(a.group) !== '' ? String(a.group) : `#${idx}`;

      // #3447 P2: `expression` approvers resolve OUTSIDE resolveApproverSpec —
      // a graph-expanded expression (resolveAs: department/…) must key each
      // intermediate value as its own per_group group, which the flat string[]
      // contract of resolveApproverSpec cannot carry.
      if (canonicalApproverType(String(a.type)) === 'expression') {
        const resolved = await this.resolveExpressionApprovers(
          a, record, organizationId, now, opts?.substitutions, opts?.exprCtx, onDirectoryFailure, slotsFollowDelegation,
          opts?.subject,
        );
        if (opts?.resolvedFrom) opts.resolvedFrom[`expression#${idx}`] = resolved.raw;
        const kept = resolved.slots.filter((entry) => !!entry.id);
        // The platform administrators' slot, judged on the slate as the doors
        // read it back ({@link withoutPlatformAdminAddress}).
        const opened = withoutPlatformAdminAddress(kept.map((entry) => entry.id));
        if (opened.length !== kept.length) this.warnPlatformSlotNotOpened('expression', idx);
        for (const entry of kept) {
          if (!opened.includes(entry.id)) continue;
          tag(entry.id, entry.subGroup ? `${groupKey}:${entry.subGroup}` : groupKey);
          if (named.has(entry.id)) continue;
          named.add(entry.id);
          out.push(entry.id);
        }
        continue;
      }

      if (opts?.resolvedFrom && canonicalApproverType(String(a.type)) === 'field' && a.value != null) {
        opts.resolvedFrom[`field:${a.value}`] = (record as any)?.[a.value] ?? null;
      }
      const resolvedIds = await this.resolveApproverSpec(
        a, record, organizationId, now, opts?.substitutions, onDirectoryFailure, opts?.callerPackageId ?? null,
        slotsFollowDelegation, opts?.subject,
      );
      // The platform administrators' slot is opened by the approver type that
      // names them, and by nothing else: the slot is judged on the slate as
      // every door reads it back once stored ({@link readStoredSlate}), not on
      // the string a resolution produced. An entry that reads back as the slot
      // adds nothing. Who may name the type itself is judged at node entry
      // (`ApprovalService.platformAdminApproverRefusal`).
      const ids = canonicalApproverType(String(a.type)) === 'platform_admin'
        ? resolvedIds
        : withoutPlatformAdminAddress(resolvedIds);
      if (ids.length !== resolvedIds.length) this.warnPlatformSlotNotOpened(canonicalApproverType(String(a.type)), idx);
      // per_group (#3266): tag each resolved id with this spec's group.
      for (const u of ids) {
        if (!u) continue;
        tag(u, groupKey);
        recordApproverOrigin(opts?.origins, canonicalApproverType(String(a.type)), a.value, u);
        if (named.has(u)) continue;
        named.add(u);
        out.push(u);
      }
      if (opts?.originLabels && canonicalApproverType(String(a.type)) === 'queue' && ids.some((u) => !!u && !u.includes(':'))) {
        recordOriginLabel(opts.originLabels, approverOriginRef('queue', a.value), await resolveQueueOriginLabel(
          this.holders.queueSource(), String(a.value), (await this.directoryOrgFor(a, organizationId)) ?? null, opts.callerPackageId ?? null,
        ));
      }
    }
    return out.filter(Boolean);
  }

  /**
   * Resolve ONE approver spec to concrete approver identities, applying OOO
   * substitution (#1322) to individually-routed types. Extracted from
   * {@link ApproverResolver.expandApprovers} so the caller can tag each spec's
   * resolved ids with a group (#3266) without duplicating the resolution logic.
   * Returns the `type:value` literal as a single-element fallback when a GROUP
   * lookup yields nothing, and an empty list when a PERSON type
   * ({@link PERSON_APPROVER_TYPES}) does (#22558) or a `user` names no
   * account (#27397).
   */
  async resolveApproverSpec(
    a: any,
    record: any,
    organizationId: string | null | undefined,
    now: number,
    substitutions?: OooSubstitution[],
    onDirectoryFailure: 'refuse' | 'literal' = 'refuse',
    callerPackageId: string | null = null,
    slotsFollowDelegation = true,
    subject?: ApprovalSubject,
  ): Promise<string[]> {
    // ADR-0090 D3: `role` is the deprecated spelling of `org_membership_level`.
    // Resolve on the canonical type, and write the canonical type in the
    // `type:value` fallback below too: no path writes a `role:` slot, a
    // spelling no reader addresses (`approver-address.ts`). A slot stored under
    // it by a 15.x-era request stays as stored, decidable by the privileged
    // override — no stored slot is rewritten.
    const type = canonicalApproverType(String(a.type));
    if (type !== a.type) {
      this.logger?.warn?.(
        `[approvals] approver type '${a.type}' is deprecated (ADR-0090 D3) — author '${type}' instead`,
        { deprecated: a.type, canonical: type },
      );
    }
    // [ADR-0105 D9] WHERE this approver is looked up — the request's own
    // organization unless the spec targets another one in the same group.
    //
    // Resolved HERE, above the `user` / `field` / `manager` early returns,
    // because refusing a declaration on a directory-less type is one of the
    // things this resolution DOES (those types name a person outright, so
    // `organization` on them cannot narrow anything and an author who wrote it
    // misunderstood the field). Resolving it after those returns made the
    // refusal unreachable and the declaration silently inert — exactly the
    // "ignored, not refused" behaviour ADR-0105 D9 rules out, and what the
    // cloud group-posture dogfood caught.
    //
    // Costs nothing on the overwhelmingly common path: with no `organization`
    // declared, the resolver returns the request org without reading anything.
    const directoryOrg = await this.directoryOrgFor(a, organizationId);
    const crossOrg = directoryOrg !== organizationId;
    // Whose members the expansions below screen to; a cross-organization slate
    // is screened to the request's by `bounded`.
    const memberOf = crossOrg ? null : directoryOrg;

    // The platform administrators: ONE address slot, never the people in it.
    // Who may name this type is judged once, at node entry, before any slate
    // is resolved (`ApprovalService.platformAdminApproverRefusal`); who takes the slot
    // is judged per caller, live, at the inbox and at each decision.
    if (type === 'platform_admin') return [PLATFORM_ADMIN_ADDRESS];

    if (type === 'user') {
      // #27397: the value is the slot only when an account carries it — asked
      // through the ONE "does this address resolve to a person" predicate the
      // reassign door asks ({@link ApproverHolders.reassignTargetRefusal}): a `sys_user` row
      // carries the id (or the email, in any letter case). Asked with NO organization,
      // so it asks about the account alone: whether that person is a current
      // member of the request's organization is judged with the hop, in
      // {@link ApproverResolver.applyOooDelegation}, for this type as for every
      // other. A banned account still resolves, as a banned team or unit member
      // does (neither expansion reads the flag). What is asked is the slot the
      // route ENDS on: an out-of-office hop that carries the request to a
      // delegate has named someone (a delegate no account carries routes back
      // here, #27752).
      // One that resolves to no one falls through to the graph types'
      // "expanded to nobody" warning below and adds no slot, so a slate it
      // leaves empty reaches the node's onEmptyApprovers. A failed read proves
      // nothing, so the slot stays: this file's addressing-path posture (fail
      // open, never empty a live slate on a hiccup). A value spelled as a
      // `type:value` literal is not asked: `slateNamesAPerson` already reads it
      // as naming no one.
      const [person] = await this.namedPeople([String(a.value)]);
      const value = person.slot;
      const routed = await this.routeOf(person, now, organizationId, substitutions, undefined, slotsFollowDelegation);
      // No route: the person is not a member here, so the value names no one
      // who could decide, as one no account carries.
      if (routed.length) {
        if (routed.length !== 1 || routed[0] !== value || value.includes(':')) return routed;
        if (!await this.namesNoAccount(value)) return routed;
      }
    }
    if (type === 'field' && record) {
      // #3447: a record field can name MANY approvers — a multi-select user
      // field arrives as an array (or a legacy CSV string). Fan each out into
      // its own slot and OOO-substitute per person; collapsing to `String(...)`
      // (→ `'u1,u2'`) would mint one bogus approver id and skip every delegate.
      //
      // #27752: each id takes the `user` treatment above — the slot is the id
      // only when an account carries it. One that resolves to no one warns as
      // `user` does and adds no slot, so a slate it leaves empty reaches the
      // node's onEmptyApprovers; a failed read keeps the slot.
      const out: string[] = [];
      const named = await this.namedPeople(csvSplit((record as any)[a.value]));
      const membership = await this.membershipOf(named.map(({ asked }) => asked), organizationId);
      for (const person of named) {
        const id = person.slot;
        const routed = await this.routeOf(person, now, organizationId, substitutions, membership, slotsFollowDelegation);
        if (routed.length === 1 && routed[0] === id && !id.includes(':') && await this.namesNoAccount(id)) {
          this.logger?.warn?.(
            `[approvals] approver 'field:${a.value}' id '${id}' expanded to nobody — the slot names no one, so no `
            + `one is asked through it. Staff it or re-point the approver; a slate left naming no one is decided `
            + `by the node's onEmptyApprovers.`,
            { type, value: a.value, id, organizationId: organizationId ?? null },
          );
          continue;
        }
        out.push(...routed);
      }
      return out;
    }
    // `directoryOrg` / `crossOrg` were resolved at the TOP of this method, so
    // the refusal reaches directory-less types too. Resolution failures
    // propagate: they are routing bugs, and that call sits OUTSIDE the
    // swallowing try below on purpose (see the catch's comment).
    //
    // A cross-org slate is filtered to the people who can actually READ the
    // request (D2 union); same-org routing is untouched and does no extra read.
    //
    // [#29604] A failure of the read filter itself is named as that read, not
    // as the directory's, so the warning and the node's refusal below say which
    // read could not be done.
    const bounded = async (users: string[]): Promise<string[]> => {
      if (!crossOrg) return users;
      try {
        return await filterApproversWhoCanRead(this.orgScopeDeps, users, organizationId, {
          approverType: type, value: a.value != null ? String(a.value) : undefined,
          directoryOrgId: directoryOrg,
        });
      } catch (err) {
        throw Object.assign(new Error(crossOrgFilterReadFailure(directoryOrg, organizationId, err)), { cause: err });
      }
    };

    // The user a `manager` approver resolved FROM, kept for the warning below
    // when no manager comes back.
    let managerSubject: unknown;
    // [#29362] The directory failure the catch below took, kept so the warning
    // can say the read FAILED rather than that the slot expanded to nobody.
    let directoryFailure: string | undefined;
    try {
      if (type === 'team') {
        // #10230: the request's OWN organization, not `directoryOrg`. They are
        // provably equal on this branch (`team` is not org-scoped, so an
        // `organization` declaration is refused above), and naming the request
        // org says what the screen asserts: tenancy of the record being
        // approved, never an ADR-0105 D9 retarget this type does not have.
        const users = await this.holders.expandTeamUsers(String(a.value), organizationId);
        if (users.length) return users;
      } else if (type === 'department' || type === 'business_unit' || type === 'bu') {
        const users = await bounded(await this.holders.expandBusinessUnitUsers(String(a.value), directoryOrg, memberOf, now));
        if (users.length) return users;
      } else if (type === 'position') {
        const users = await bounded(await this.holders.expandPositionUsers(
          String(a.value), directoryOrg, memberOf, crossOrg ? undefined : subject,
        ));
        if (users.length) return users;
      } else if (type === 'org_membership_level') {
        const users = await bounded(await this.holders.expandMembershipTierUsers(String(a.value), directoryOrg));
        if (users.length) return users;
      } else if (type === 'queue') {
        // [ADR-0142 D6] The queue's members at node entry, in the directory
        // organization (a queue is an organization's: APPROVER_ORG_SCOPED), on
        // the ADDRESSING purpose — the slate routes work, so the holders of a
        // switched-off position stay on it (D2).
        const users = await bounded(await this.holders.expandQueueUsers(String(a.value), directoryOrg, callerPackageId, memberOf));
        if (users.length) return users;
      } else if (type === 'manager' && record) {
        const subject = (record as any)[a.value] ?? (record as any).owner_id;
        managerSubject = subject;
        if (subject) {
          // #10153: the request's OWN organization, not `directoryOrg`. They are
          // provably equal on this branch (`manager` is not org-scoped, so a
          // `organization` declaration is refused above), and naming the request
          // org says what the screen asserts: tenancy of the request, never an
          // ADR-0105 D9 retarget this type does not have.
          const mgr = await this.holders.lookupManager(String(subject), organizationId);
          if (mgr) return this.applyOooDelegation(
            mgr, now, organizationId, substitutions, undefined, slotsFollowDelegation,
          );
        }
      }
    } catch (err) {
      // A directory lookup failed → handled below as resolving to nobody, and
      // the graph-type warning names the failure (#29362).
      directoryFailure = err instanceof Error ? err.message : String(err);
      // [ADR-0142 D6 as amended; ruling record 6599731698, letter B] …unless
      // the approver names a directory SET: then the node refuses to open,
      // before any `onEmptyApprovers` policy can act on a slate missing the
      // people who could not be read. Ahead of the `queue` branch's "expanded to
      // nobody" return below, which would otherwise answer an unreadable queue
      // as an empty one.
      if (onDirectoryFailure === 'refuse' && DIRECTORY_REFUSING_APPROVER_TYPES.has(type)) {
        throw new ApproverDirectoryUnreadableError({
          type, value: a.value, organizationId: directoryOrg, failedRead: directoryFailure, cause: err,
        });
      }
    }
    // #22558: a PERSON type that resolved to nobody contributes NO slot — see
    // PERSON_APPROVER_TYPES for why its `type:value` literal could never be
    // taken. With nothing else on the slate, the request reaches the node's
    // `onEmptyApprovers` policy on an EMPTY `pending_approvers`; beside other
    // entries, those entries carry it.
    //
    // `field` is silent, exactly as it already is when the record is present
    // and the field is empty (that path returns `[]` above): it reaches here
    // only without a record. `manager` keeps the warning it had as a graph
    // type, because an unset `sys_user.manager_id` is the common cause and
    // nothing else on the request names it.
    if (PERSON_APPROVER_TYPES.has(type)) {
      if (type === 'manager') {
        this.logger?.warn?.(
          `[approvals] approver 'manager' resolved to nobody, so it adds no slot to this request — no manager `
          + `could be resolved for the record's subject user (sys_user.manager_id is unset, the manager is outside `
          + `this organization, or the directory could not be read). The node's onEmptyApprovers policy decides `
          + `a slate this leaves empty; declare onEmptyApprovers: 'fallback' with fallbackApprovers to route it `
          + `to named people instead.`,
          {
            type, value: a.value ?? null,
            subject: managerSubject != null ? String(managerSubject) : null,
            organizationId: organizationId ?? null,
          },
        );
      }
      return [];
    }
    // [ADR-0142 D6] A queue that expanded to nobody warns as the graph types
    // do and then contributes NO slot, as the person types do — a combination
    // of its own. The `queue:<name>` literal is never written: no acting path
    // admits a caller under it (`approver-address.ts`), and the queue's members
    // are read at node entry, so a member who joins later is not owed this
    // request. A `queue:` slot a stored request already holds stays as stored,
    // decidable by the override (the ADR-0090 D3 `role:` precedent).
    //
    // A queue whose read FAILED reaches here only on the `'literal'` reader (a
    // refusing one threw above); it still writes no slot, and its warning says
    // the read failed rather than that the queue is empty.
    if (type === 'queue') {
      if (directoryFailure !== undefined) {
        this.logger?.warn?.(
          `[approvals] approver 'queue:${a.value}' could not be expanded — a directory or read-filter lookup failed. `
          + `It adds no slot to this slate, as an empty queue adds none; fix the read (see error).`,
          { type, value: a.value ?? null, organizationId: directoryOrg ?? null, error: directoryFailure },
        );
        return [];
      }
      this.logger?.warn?.(
        `[approvals] approver 'queue:${a.value}' expanded to nobody — `
        + (this.holders.queueSource()
          ? `the queue has no members in this organization, or no queue of that name exists there`
          : `no ownership-queue service is registered, so no queue can be expanded`)
        + `. It adds no slot to this request; a slate left naming no one is decided by the node's onEmptyApprovers.`,
        { type, value: a.value ?? null, organizationId: directoryOrg ?? null },
      );
      return [];
    }
    if (GRAPH_APPROVER_TYPES.has(type) || type === 'user') {
      // #3807 follow-up — every OTHER way to land here is a graph type whose
      // lookup produced nobody, and the literal below is a slot no user can
      // ever act on. That silence is what let #3807 hide: a `department`
      // approver pointing at a seeded (env-wide) unit resolved to
      // `department:<id>` on every request, the request opened with an empty
      // slate, and nothing in the logs said so — the first symptom was a
      // permanently stuck approval (#3424). The fallback itself stays (a
      // literal keeps 15.x slots and substring fixtures working); it just
      // stops being invisible.
      //
      // [#23556] The line states the SLOT, never the request's fate. This
      // resolver sees one approver entry, not the slate: whether the request
      // opens on the slate's other people, or the slate names no one and the
      // node's `onEmptyApprovers` decides (by default `admin_rescue`, which
      // opens on the organization's administrators, #22824), is only known
      // to `openNodeRequest`, which logs that decision itself on the line that
      // follows. The old ending ("the request cannot advance until someone is
      // added") restated a fate this resolver cannot know, and was false on
      // the default path.
      if (directoryFailure !== undefined) {
        // [#29362] A failed read is not an unstaffed approver: say which one
        // this is, and carry the error, so an operator does not go staffing a
        // position whose holders simply could not be read. The try above also
        // wraps the cross-org read filter (`bounded`), so the line names both.
        this.warnExpansionFailed(type, a.value, organizationId, directoryFailure);
      } else {
        this.logger?.warn?.(
          `[approvals] approver '${type}:${a.value}' expanded to nobody — the slot names no one, so no one is `
          + `asked through it. Staff it or re-point the approver; a slate left naming no one is decided by the `
          + `node's onEmptyApprovers.`,
          { type, value: a.value, organizationId: organizationId ?? null },
        );
      }
    }
    // #27397: a `user` that resolved to no one adds no slot — `user:<value>`
    // is no acting address (`approver-address.ts`), and the bare value is the
    // phantom slot the existence check above exists to keep off the slate.
    if (type === 'user') return [];
    return [`${type}:${a.value}`];
  }
}

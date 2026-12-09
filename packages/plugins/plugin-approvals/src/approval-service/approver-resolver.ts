// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Who an approver slot resolves to, around the group reads: which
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

import { approverTypeIsOrgScoped } from '@objectstack/spec/automation';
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
import { readsAsPlatformAdminAddress } from '../approver-address.js';
import type { ApprovalEngine, ApprovalServiceOptions } from './options.js';
import {
  APPROVER_EXPRESSION_ROOTS,
  ApproverDirectoryUnreadableError,
  type ApproverExpressionContext,
  crossOrgFilterReadFailure,
  DIRECTORY_REFUSING_APPROVER_TYPES,
  OOO_MAX_CHAIN,
  type OooSubstitution,
} from './approver-directory.js';
import type { ApproverHolders } from './approver-holders.js';
import { organizationNamed } from './ids.js';
import { csvSplit } from './rows.js';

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
}

export class ApproverResolver {
  private readonly engine: ApprovalEngine;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly systemContext: ExecutionContext;
  private readonly holders: ApproverHolders;
  private readonly tenancyPosture: () => string | undefined;

  constructor(deps: ApproverResolverDeps) {
    this.engine = deps.engine;
    this.logger = deps.logger;
    this.systemContext = deps.systemContext;
    this.holders = deps.holders;
    this.tenancyPosture = deps.tenancyPosture;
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
    return resolveApproverDirectoryOrg(
      this.orgScopeDeps,
      a?.organization,
      requestOrgId,
      rawType,
      approverTypeIsOrgScoped(rawType),
    );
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
   * Shared by the static graph types (`ApprovalService.resolveApproverSpec`) and an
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
   * result into people per `resolveAs`.
   *
   * Every failure here THROWS (config/parse errors as `VALIDATION_FAILED`,
   * evaluation faults as `EXPRESSION_FAILED`) so the approval node fails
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
  ): Promise<{ slots: Array<{ id: string; subGroup?: string }>; raw: string[] }> {
    const source = String(a.value ?? '').trim();
    if (!source) {
      throw new Error('VALIDATION_FAILED: expression approver has an empty expression');
    }

    // Closed-root pre-check. The runtime env resolves ANY unknown root as dyn →
    // null, so `record.x` / a bare field would silently yield an empty slate;
    // reject it here with the correct spelling instead.
    const parsed = collectCelRootIdentifiers(source);
    if (!parsed.ok) {
      throw new Error(`VALIDATION_FAILED: expression approver does not parse: ${parsed.error} — source: \`${source}\``);
    }
    const illegal = parsed.roots.filter(r => !APPROVER_EXPRESSION_ROOTS.has(r));
    if (illegal.length) {
      const hint = illegal.includes('record') || illegal.includes('previous')
        ? `\`record\`/\`previous\` are not bound here — write \`current.<field>\` for the record's live state `
          + `at node entry, or \`trigger.<field>\` for the submit-time snapshot (\`vars.previous\` carries the pre-update row)`
        : `did you mean \`current.<field>\` (live record), \`trigger.<field>\` (submit snapshot), or \`vars.<name>\` (flow variable)?`;
      throw new Error(
        `VALIDATION_FAILED: expression approver references \`${illegal.join('`, `')}\` — `
        + `only \`current.*\`, \`trigger.*\` and \`vars.*\` are available; ${hint}. Source: \`${source}\``,
      );
    }

    const result = ExpressionEngine.evaluate(
      { dialect: 'cel', source },
      { extra: { current: liveRecord ?? {}, trigger: exprCtx?.trigger ?? {}, vars: exprCtx?.vars ?? {} } },
    );
    if (!result.ok) {
      throw new Error(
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
        throw new Error(
          `EXPRESSION_FAILED: expression approver must yield ids (string / CSV / string array), `
          + `got an array containing ${typeof bad} — source: \`${source}\``,
        );
      }
      raw = value.map(v => String(v ?? '').trim()).filter(Boolean);
    } else {
      throw new Error(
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
      for (const id of raw) {
        const routed = await this.applyOooDelegation(id, now, organizationId, substitutions);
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
    const slots: Array<{ id: string; subGroup: string }> = [];
    for (const key of raw) {
      let users: string[] = [];
      try {
        if (resolveAs === 'department') users = await this.holders.expandBusinessUnitUsers(key, directoryOrg);
        else if (resolveAs === 'position') users = await this.holders.expandPositionUsers(key, directoryOrg);
        // #10230: `directoryOrg` and NOT the request org, the opposite of the
        // static `team` branch — and deliberately so. `expression` IS org-scoped
        // (APPROVER_ORG_SCOPED), so a declaration here resolves to a legitimately
        // retargeted sibling organization and the team must belong to the
        // directory actually being consulted. `filterApproversWhoCanRead` below
        // then applies the D2 read screen to what comes back, exactly as it
        // already does for the other `resolveAs` kinds.
        else if (resolveAs === 'team') users = await this.holders.expandTeamUsers(key, directoryOrg);
        else {
          throw new Error(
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
   */
  async applyOooDelegation(
    userId: string,
    now: number,
    organizationId?: string | null,
    collector?: OooSubstitution[],
  ): Promise<string[]> {
    const start = String(userId ?? '').trim();
    if (!start) return [];
    const mark = collector?.length ?? 0;
    let current = start;
    const visited = new Set<string>([current]);
    for (let hop = 0; hop < OOO_MAX_CHAIN; hop++) {
      const del = await this.lookupActiveDelegation(current, now, organizationId);
      if (!del) break;
      const to = String(del.delegate_id ?? '').trim();
      if (!to || to === current || visited.has(to)) break; // no-op / self / cycle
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
   * Whether no account carries `value` — the {@link ApproverHolders.reassignTargetRefusal}
   * predicate asked with NO organization, as a `user` approver asks it
   * (#27397). A failed read proves nothing, so it answers `false`.
   */
  async namesNoAccount(value: string): Promise<boolean> {
    try { return (await this.holders.reassignTargetRefusal(value, null)) !== undefined; } catch { return false; }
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
}

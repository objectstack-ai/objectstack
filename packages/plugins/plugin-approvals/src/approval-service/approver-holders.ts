// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Who holds a group an approver names: a team's members (screened to the
// request's organization, team and members both), a business unit's subtree
// members, a queue's members through the ownership-queue service, a
// position's holders and a membership tier's, a person's manager (screened to
// the request's organization), the organization's administrators, whether a
// reassign target resolves to anyone, and the one keyset walk every holder
// read takes to completion. `ApprovalService` builds exactly one
// `ApproverHolders` and asks it wherever a slot expands. A module of the
// service: it imports nothing from `../approval-service.ts` and declares no
// execution context of its own. Every read here is the system's read, made
// with the one system context the host hands it (`systemContext`), so the
// service's declaration stays the only one.

import { resolveUserAuthzGrants } from '@objectstack/core';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { isObjectAbsentError, keysetWalk } from '@objectstack/types';
import { addressedPosition, readsAsPlatformAdminAddress } from '../approver-address.js';
import type { ApprovalEngine, ApprovalServiceOptions, ApproverQueueSource } from './options.js';
import {
  type ApproverDirectoryUnreadableError,
  CHILD_UNIT_PAGE_ROWS,
  HOLDER_PAGE_ROWS,
  holderReadRefusal,
  holdsTenantAdminRung,
  MEMBER_SCREEN_READ_LIMIT,
} from './approver-directory.js';
import { teamOrganizationOf } from './ids.js';

/** What `ApprovalService` hands its one {@link ApproverHolders}. */
export interface ApproverHoldersDeps {
  readonly engine: ApprovalEngine;
  readonly logger?: ApprovalServiceOptions['logger'];
  /**
   * The host's one system context, which every holder read here is made with.
   * Passed in, never declared or built here: the service's declaration is the
   * only one.
   */
  readonly systemContext: ExecutionContext;
  /**
   * [ADR-0142 D6] The `ownership-queue` service a `queue` approver expands
   * through, asked on every call: the host's slot is late-bound, so the module
   * never keeps the service it saw at construction.
   */
  readonly ownershipQueues: () => ApproverQueueSource | undefined;
  /**
   * The bound of the membership read behind
   * {@link ApproverHolders.organizationAdministrators}: the service's one
   * approver-index window, passed in so the module keeps no copy of it.
   */
  readonly approverIndexCap: number;
}

export class ApproverHolders {
  private readonly engine: ApprovalEngine;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly systemContext: ExecutionContext;
  private readonly ownershipQueues: () => ApproverQueueSource | undefined;
  private readonly approverIndexCap: number;

  constructor(deps: ApproverHoldersDeps) {
    this.engine = deps.engine;
    this.logger = deps.logger;
    this.systemContext = deps.systemContext;
    this.ownershipQueues = deps.ownershipQueues;
    this.approverIndexCap = deps.approverIndexCap;
  }

  /**
   * Flat team — `sys_team` is better-auth's collaboration grouping (no hierarchy).
   *
   * Takes an organization for the reason every sibling expansion does
   * ({@link ApproverHolders.expandBusinessUnitUsers}, {@link ApproverHolders.expandPositionUsers},
   * {@link ApproverHolders.expandMembershipTierUsers}): an approver expansion answers "who, in
   * THIS organization". Before #10230 this one did not ask, and it was the last
   * expansion that did not — a `team` approver naming ANOTHER organization's
   * team routed that organization's people an approval over a record they are
   * not a tenant of.
   *
   * TWO screens run here, and they assert different things (#10230, #10547):
   *
   *   1. the TEAM must not provably belong to another organization
   *      ({@link ApproverHolders.teamIsProvablyOutsideOrg}) — `sys_team` carries
   *      `organization_id` outright
   *      (`packages/platform-objects/src/identity/sys-team.object.ts`), so a
   *      team id transitively names exactly one organization and ONE row
   *      answers the question;
   *   2. each expanded MEMBER must not provably hold membership only in other
   *      organizations ({@link ApproverHolders.dropMembersProvablyOutsideOrg}) —
   *      `sys_team_member` carries `team_id` and `user_id` and NO tenancy
   *      column at all, so passing (1) says nothing whatever about the people
   *      it lists.
   *
   * #10230 landed (1) alone and deferred (2) on purpose. What closed the
   * deferral is that (1) does not imply (2) even a little: a member removed
   * from the organization but left on the team, a team re-parented across
   * organizations (`/organization/update-team` accepts `organizationId` in its
   * partial body), or a `sys_team_member` row written by a seed rather than
   * through better-auth all produce a team that passes (1) carrying a user who
   * is provably a tenant of somewhere else. Measured on this tree, not read off
   * the schema — the probe is quoted in `team-member-org-screen.test.ts`.
   *
   * (2) is the SAME assertion as {@link ApproverHolders.managerIsProvablyOutsideOrg}, one hop
   * further out, and it is asserted the same way: `sys_user` carries no tenancy
   * fact, so `sys_member` rows are the only evidence that a person is placed
   * anywhere. Like that screen, this one grants no reads and applies no read
   * screen to any approver type that lacks one today, so it decides nothing
   * #7497 (does approver routing imply record read visibility?) asks.
   */
  async expandTeamUsers(teamId: string, organizationId?: string | null): Promise<string[]> {
    if (!teamId) return [];
    if (await this.teamIsProvablyOutsideOrg(teamId, organizationId)) return [];
    // [#29503] Every member, read to completion — or a refusal that
    // `ApproverResolver.resolveApproverSpec`'s directory catch reports as a failed read,
    // never "expanded to nobody". A stack with no `sys_team_member` has none.
    const users = await this.readHoldersToCompletion(
      'sys_team_member', { team_id: teamId }, `the members of team '${teamId}'`,
    );
    // #10547: the TEAM proved its tenancy above; its members have not proved
    // theirs, and `sys_team_member` holds no fact that could. One read.
    return await this.dropMembersProvablyOutsideOrg(teamId, users, organizationId);
  }

  /**
   * Is `teamId` PROVABLY a team of a DIFFERENT organization? (#10230)
   *
   * "Provably" carries the same posture the sibling screen states at length in
   * {@link ApproverHolders.managerIsProvablyOutsideOrg}, for the same reasons:
   *
   *   - the team row carries an `organization_id` and it is not the request's
   *       ⇒ the tenancy fact is present and NEGATIVE ⇒ screen it out;
   *   - the row carries no `organization_id`, does not exist, or the read failed
   *       ⇒ the tenancy fact is ABSENT ⇒ leave routing exactly as it was.
   *
   * The `organization_id = null` limb is not timidity — it is the reading
   * {@link ApproverHolders.businessUnitOrgScope} held for the identical shape until ADR-0131
   * D8 retired its NULL arm: null on a platform object meant "owned by no organization", which is
   * what a seed writes because a seed cannot know the organization id the
   * runtime mints at boot. Treating null as "not mine" would delete every
   * seeded team approver at once — a larger behaviour change than the hole
   * being closed. Measured, and not hypothetically: this package's own
   * `team_ok` expansion fixture is exactly such a stack (it has
   * `sys_team_member` rows, a request carrying an organization, and no
   * `sys_team` row at all).
   *
   * Screening the TEAM before reading its members is also what keeps the cost
   * at one row: a team that fails the screen never fans out.
   */
  async teamIsProvablyOutsideOrg(
    teamId: string,
    organizationId?: string | null,
  ): Promise<boolean> {
    const requestOrg = organizationId ? String(organizationId) : '';
    // No organization on the request ⇒ nothing to screen against, and no read.
    // The ordinary single-organization / embedded stack costs nothing here.
    if (!requestOrg) return false;
    let row: any;
    try {
      row = await this.readTeamRow(teamId);
    } catch { return false; } // team unreadable — see the fail-open note above
    const teamOrg = teamOrganizationOf(row);
    if (!teamOrg) return false;                  // no tenancy fact on this team
    if (teamOrg === requestOrg) return false;    // it is this org's team — route as before
    this.logger?.warn?.(
      `[approvals] team '${teamId}' was dropped from the approver slate — `
      + `'sys_team.organization_id' is '${teamOrg}', not the request's organization `
      + `'${requestOrg}', so routing this approval to its members would put approval `
      + `authority over the record outside its tenant. Point the approver at a team in `
      + `this organization, or route this step with an approver type that names someone in it.`,
      { teamId, teamOrganizationId: teamOrg, requestOrganizationId: requestOrg },
    );
    return true;
  }

  /**
   * The `sys_team` row `teamId` names, or `null` when none does. The one read
   * behind {@link ApproverHolders.teamIsProvablyOutsideOrg} and the check a `team` decision
   * output's value passes (#28658). A failed read throws: each caller decides
   * what an unreadable directory means.
   */
  async readTeamRow(teamId: string): Promise<any | null> {
    // No `as any` on this options bag — #4918's ratchet grandfathers this
    // file for its EXISTING erasures only, and a NEW one must carry the
    // declared type. `ApprovalEngine.find` already accepts it as written.
    const rows = await this.engine.find('sys_team', {
      where: { id: teamId },
      fields: ['id', 'organization_id'],
      limit: 1,
      context: this.systemContext,
    });
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  /**
   * Drop the expanded team members who are PROVABLY tenants of other
   * organizations and not of `organizationId`. (#10547)
   *
   * Returns the survivors, in the order they were expanded.
   *
   * Posture — identical to {@link ApproverHolders.managerIsProvablyOutsideOrg} and
   * {@link ApproverHolders.teamIsProvablyOutsideOrg}, deliberately, because it is the same
   * assertion about the same table:
   *
   *   - membership rows exist for this user, none in `organizationId`
   *       ⇒ the tenancy fact is present and NEGATIVE ⇒ drop him;
   *   - no membership rows at all for him, the read failed, or the request
   *     carries no organization
   *       ⇒ the tenancy fact is ABSENT ⇒ leave routing exactly as it was.
   *
   * The absent limb is load-bearing rather than timid, and #3807 is the recorded
   * cost of getting it wrong: a stack that stamps an organization on requests
   * but never materializes `sys_member` rows would otherwise lose EVERY team
   * approver at once. This package's own `team_ok` expansion fixture and
   * #10230's T2/T3 fixtures are exactly such stacks — they carry team rows and
   * a request organization and no `sys_member` table at all — so the absent
   * limb is exercised by neighbours on every run of this suite.
   *
   * ONE read for the whole slate, never one per person: the expansion is capped
   * at 10000 members and a per-user query would turn a single team approver
   * into 10000 round trips.
   *
   * ⚠️ A TRUNCATED read fails open, and that is the subtle half. This read is
   * the only evidence that a member IS a tenant here, so a result cut off at
   * the limit could be missing the very row that keeps a legitimate approver on
   * the slate — screening him out on missing evidence, which inverts the
   * posture into fail-CLOSED precisely where it must not. When the read comes
   * back at the cap it is treated as no evidence at all.
   */
  async dropMembersProvablyOutsideOrg(
    teamId: string,
    userIds: string[],
    organizationId?: string | null,
  ): Promise<string[]> {
    const requestOrg = organizationId ? String(organizationId) : '';
    // No organization on the request ⇒ nothing to screen against, and no read.
    // The ordinary single-organization / embedded stack costs nothing here.
    if (!requestOrg || !userIds.length) return userIds;
    let rows: any[] = [];
    try {
      // No `as any` on this options bag — #4918's ratchet grandfathers this
      // file for its EXISTING erasures only, and a NEW one must carry the
      // declared type. `ApprovalEngine.find` already accepts it as written.
      rows = await this.engine.find('sys_member', {
        where: { user_id: { $in: userIds } },
        fields: ['user_id', 'organization_id'],
        limit: MEMBER_SCREEN_READ_LIMIT,
        context: this.systemContext,
      });
    } catch { return userIds; } // membership unreadable — see the fail-open note
    if ((rows?.length ?? 0) >= MEMBER_SCREEN_READ_LIMIT) {
      // Possibly truncated ⇒ the evidence is incomplete ⇒ no evidence.
      this.logger?.warn?.(
        `[approvals] the membership screen for team '${teamId}' read `
        + `${rows.length} 'sys_member' rows, at or above its ${MEMBER_SCREEN_READ_LIMIT}-row `
        + `cap, so the result may be truncated. Routing is left unchanged rather than risk `
        + `dropping a member whose proof of membership fell outside the read.`,
        { teamId, requestOrganizationId: requestOrg, rowsRead: rows.length },
      );
      return userIds;
    }
    const orgsByUser = new Map<string, string[]>();
    for (const r of rows ?? []) {
      const uid = String((r as any)?.user_id ?? '');
      const org = String((r as any)?.organization_id ?? '');
      if (!uid || !org) continue;
      const seen = orgsByUser.get(uid);
      if (seen) seen.push(org); else orgsByUser.set(uid, [org]);
    }
    const kept: string[] = [];
    const dropped: Array<{ userId: string; organizationIds: string[] }> = [];
    for (const uid of userIds) {
      const orgs = orgsByUser.get(uid);
      if (!orgs?.length) { kept.push(uid); continue; }        // no tenancy fact recorded
      if (orgs.includes(requestOrg)) { kept.push(uid); continue; } // a member here
      dropped.push({ userId: uid, organizationIds: orgs });
    }
    if (dropped.length) {
      this.logger?.warn?.(
        `[approvals] ${dropped.length} member(s) of team '${teamId}' were dropped from `
        + `the approver slate — ${dropped.map(d => `'${d.userId}'`).join(', ')} hold membership `
        + `in other organization(s), none of them the request's organization '${requestOrg}', so `
        + `routing this approval to them would put approval authority over the record outside its `
        + `tenant. The TEAM itself belongs to this organization; its 'sys_team_member' rows carry `
        + `no organization of their own. Remove them from the team, grant them a membership in `
        + `this organization, or route this step with an approver type that names someone in it.`,
        {
          teamId,
          requestOrganizationId: requestOrg,
          droppedUserIds: dropped.map(d => d.userId),
          droppedMemberOrganizationIds: dropped.map(d => d.organizationIds),
        },
      );
    }
    return kept;
  }

  /**
   * Tenant scope for a `sys_business_unit` read: the request's organization,
   * a STRICT equality.
   *
   * [ADR-0131 D1/D8] This was "this org ∪ env-wide" (#3807): an `$or` with an
   * `organization_id = null` arm, because an app's org tree was seeded before
   * the runtime minted the organization id, so every seeded unit carried no
   * organization and a strict equality resolved every department approver to
   * nobody. The organization-ownership ceremony attributes `sys_business_unit`
   * before a deployment is certified (D10), and from then on a write with no
   * organization is stamped with the derivable one or refused (D9) — a fresh
   * install's seed included. No layer keeps a NULL arm (D8), so the unit
   * screen is the same equality as the member screen below.
   *
   * No `organizationId` (a request with no directory organization) keeps the
   * unfiltered read: there is no organization to screen by.
   */
  businessUnitOrgScope(
    filter: Record<string, unknown>,
    organizationId?: string | null,
  ): Record<string, unknown> {
    if (!organizationId) return filter;
    return { ...filter, organization_id: organizationId };
  }

  /**
   * Tenant scope for the `sys_business_unit_member` read — a STRICT equality
   * (#14946).
   *
   * The two screens answer different questions, and both are strict now. The
   * UNIT is the anchor the approver NAMES ({@link ApproverHolders.businessUnitOrgScope}, which
   * admitted a NULL organization until ADR-0131 retired that arm). The MEMBER
   * rows are the SET BEING ROUTED TO — enumerated by the platform, never named
   * by anyone — and a seeded unit id exists identically in every tenant. Before this screen the
   * member read carried no organization predicate at all, under
   * the host's `systemContext`, which carries no tenant either, so tenant A's request
   * resolved the shared unit and then collected EVERY tenant's membership rows
   * hanging off it: approval authority over A's record, routed to B's users.
   *
   * Why the null arm is NOT copied here — measured on this tree:
   *   - `sys_business_unit_member` declares no `organization_id`; the column
   *     is injected (`applySystemFields`) and the tenancy census lists it in;
   *   - REST / session writes fill it (`SqlDriver.injectTenantOnInsert`);
   *   - seed replay and elevated system-context inserts fill it too since
   *     ADR-0131: the seed loader stamps every seed row with the resolved
   *     organization (C1), and an organization-less system insert on any
   *     object with a tenant column takes the derived organization or is
   *     refused (D9, `Engine.resolveSystemInsertOrganization`) — judged by
   *     the schema, with no per-table exemption left (D13);
   *   - so a NULL on a member row is residue written before 18.0 (which the
   *     ownership ceremony attributes) or a lean composition that registers
   *     no organization object at all.
   * Either way a NULL means UNKNOWN tenancy, not "platform-global", and
   * unknown tenancy is not a member of this organization. This is the
   * ruling `plugin-sharing`'s `memberScope` already applies to the same rows
   * (#14547 / #14949), and the posture this file already takes for
   * `sys_team_member` and `sys_user_position`.
   *
   * The cost is declared, not hidden: an organization whose MEMBERSHIP rows
   * still carry no organization expands to nobody even on a unit it can
   * see. That is not silent — the graph-type fallback in `expandApprover`
   * warns `expanded to nobody` (#3807) and `onEmptyApprovers` governs the
   * request as for any unstaffed target — and the repair is to stamp the
   * membership rows, never to widen this screen. ⛔ Keep the two screens two
   * methods: they guard different reads, and a change to one must not
   * silently move the other.
   */
  businessUnitMemberScope(
    filter: Record<string, unknown>,
    organizationId?: string | null,
  ): Record<string, unknown> {
    if (!organizationId) return filter;
    return { ...filter, organization_id: organizationId };
  }

  /**
   * Recursive department — walks `sys_business_unit.parent_business_unit_id`.
   *
   * Two tenant screens, both strict: the UNIT rows (seed check and descent)
   * go through {@link ApproverHolders.businessUnitOrgScope}; the MEMBER read goes through
   * {@link ApproverHolders.businessUnitMemberScope}. `organizationId` is the DIRECTORY
   * organization the approver resolves in (ADR-0105 D9), for both.
   */
  async expandBusinessUnitUsers(businessUnitId: string, organizationId?: string | null): Promise<string[]> {
    if (!businessUnitId) return [];
    const inOrg = organizationId ? ` in organization '${organizationId}'` : '';
    // Seed sanity check: skip if dept doesn't exist or is inactive within tenant.
    // [#29655] A failed seed read refuses — the slot then says the read failed
    // rather than "expanded to nobody". A stack with no `sys_business_unit`
    // has no departments.
    let live: boolean;
    try {
      live = await this.businessUnitIsLive(businessUnitId, organizationId);
    } catch (err) {
      if (isObjectAbsentError(err, 'sys_business_unit')) return [];
      throw holderReadRefusal(`business unit '${businessUnitId}'${inOrg}`, err);
    }
    if (!live) return [];

    const seen = new Set<string>([businessUnitId]);
    const queue: string[] = [businessUnitId];
    while (queue.length) {
      const parent = queue.shift()!;
      // [#29655] Every active child unit, read to completion — or a refusal.
      // It read once at a 1,000-row bound and answered `[]` on any failure:
      // a child past the bound, or every child of a parent whose read failed,
      // left the slate with its members and no signal.
      const kids = await this.readRowsToCompletion(
        'sys_business_unit',
        this.businessUnitOrgScope({ parent_business_unit_id: parent, active: { $ne: false } }, organizationId),
        [],
        `the child units of business unit '${parent}'${inOrg}`,
        CHILD_UNIT_PAGE_ROWS,
      );
      for (const k of kids ?? []) {
        const kid = String(k?.id ?? '');
        if (kid && !seen.has(kid)) { seen.add(kid); queue.push(kid); }
      }
    }
    // [#29606] Every member of the subtree, read to completion — or a refusal
    // that `ApproverResolver.resolveApproverSpec`'s directory catch reports as a failed
    // read, never "expanded to nobody". It read once at a 10,000-row bound and
    // answered `[]` on any failure: past the bound the slate silently lost the
    // rest, and a failed read logged as an unstaffed unit. A stack with no
    // `sys_business_unit_member` has no members.
    return this.readHoldersToCompletion(
      'sys_business_unit_member',
      // #14946: tenant-screened — {@link ApproverHolders.businessUnitMemberScope} is STRICT
      // on purpose and is not {@link ApproverHolders.businessUnitOrgScope}. The units above
      // proved their tenancy; these rows have not, and the
      // shared seeded unit id is exactly where other tenants' rows sit.
      this.businessUnitMemberScope({ business_unit_id: { $in: Array.from(seen) } }, organizationId),
      `the members of business unit '${businessUnitId}' and its descendant units${inOrg}`,
    );
  }

  /**
   * Does `businessUnitId` name an active department of `organizationId`'s
   * directory? The seed check of {@link ApproverHolders.expandBusinessUnitUsers}, and the
   * check a `department` decision output's value passes (#28658). A failed
   * read throws: each caller decides what an unreadable directory means.
   */
  async businessUnitIsLive(businessUnitId: string, organizationId?: string | null): Promise<boolean> {
    const seed = await this.engine.find('sys_business_unit', {
      where: this.businessUnitOrgScope({ id: businessUnitId }, organizationId),
      fields: ['id', 'active'],
      limit: 1,
      context: this.systemContext,
    });
    const seedRow: any = Array.isArray(seed) ? seed[0] : null;
    return !!seedRow && seedRow.active !== false;
  }

  /**
   * [ADR-0142 D6] The live `ownership-queue` service, or `undefined` when none
   * is registered (or the registered one has no `expandMembers`).
   */
  queueSource(): ApproverQueueSource | undefined {
    try {
      const svc = this.ownershipQueues?.();
      return svc && typeof svc.expandMembers === 'function' ? svc : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * [ADR-0142 D6] A `queue` approver's slate: the members of the queue named
   * `queueName` in `organizationId`, through the queue service's one expander
   * on the ADDRESSING purpose (D2 — the approver slate routes work, so the
   * holders of a switched-off position are kept; dropping them would be
   * fail-open). The service resolves the name registry-first, then the
   * organization's own `sys_queue` row, and answers `[]` for a name that
   * resolves nowhere. With no service registered there is nothing to expand.
   *
   * [#29604] `onFailedRead: 'refuse'` (D2 as amended): a failed read behind the
   * queue rejects instead of answering "nobody", and `ApproverResolver.resolveApproverSpec`'s
   * catch turns that rejection into the node's {@link ApproverDirectoryUnreadableError},
   * so the slate is never opened without the people who could not be read. An
   * axis of its own beside `purpose`.
   *
   * [ADR-0150 D3] `callerPackageId` is the package the step is declared in
   * (`ApprovalRuns.flowPackageOf`): the name resolves from it — its own queue, else
   * the one holder in its declared dependencies — through the queue service,
   * the one resolver. A name it cannot pick rejects under `'refuse'` with the
   * refusal naming every candidate, which the node answers as it answers a
   * failed read: the slate is never opened on a guess. No package: the
   * environment-wide read, as before.
   */
  async expandQueueUsers(queueName: string, organizationId?: string | null, callerPackageId?: string | null): Promise<string[]> {
    if (!queueName) return [];
    const queues = this.queueSource();
    if (!queues) return [];
    return queues.expandMembers(queueName, organizationId ?? null, {
      purpose: 'addressing', onFailedRead: 'refuse', ...(callerPackageId ? { callerPackageId } : {}),
    });
  }

  /**
   * Position holders (ADR-0090 D3): `sys_user_position` is the platform-owned
   * assignment table, keyed by the position's machine name (ADR-0057 D4),
   * unioned with the better-auth membership string (`sys_member.role`) as a
   * transition source.
   *
   * ⚠️ This is a ROUTING read (approver slates and escalation targets), and it
   * is deliberately NOT the same read as `PositionGraphService` in
   * `plugin-sharing`, whatever the shared method name suggests. Both answer
   * "who holds position P"; this one reads the directory RAW — neither the
   * ADR-0091 D2 validity window nor the `sys_position.active` catalogue flag is
   * applied. Maintainer ruling, 2026-08-15 (commit 04d03c3a0, inheriting #8613), verbatim:
   *
   * > Access-conferring paths filter deactivated positions; addressing paths
   * > do not.
   *
   * Routing is an addressing path, so dropping a holder here is fail-OPEN, not
   * fail-closed: an expansion that comes back empty does not narrow the slate,
   * it falls through to the literal `position:` slot no user can ever act on —
   * the permanently stuck request of #3807 / #3424. A step routing to nobody is
   * worse than one routing to a lapsed holder, so the lapsed holder stays.
   *
   * Where the two implementations actually stand, per source. Both limbs are
   * listed because a statement about one of them is not a statement about this
   * method:
   *
   *  1. `sys_user_position` — sharing projects `valid_from` / `valid_until` and
   *     drops rows on `isGrantActive` inside its own helper; we project
   *     `user_id` alone, so an assignment that expired last month still routes.
   *     This divergence is the intended one.
   *  2. `sys_member.role` — no validity or catalogue filter on either
   *     side, but the value is matched differently:
   *     `TeamGraphService.expandRoleUsers` reads the column as a
   *     comma-separated list of tiers, and we compare the whole value, so a
   *     member stored as `admin,member` holds both tiers there and neither
   *     here. The table carries no window columns at all and `isGrantActive`
   *     reads an absent bound as unbounded, so there is nothing a filter could
   *     do here; membership tier names have no `sys_position`
   *     row either (commit 04d03c3a0's "a name with no row is untouched" fallback), so no
   *     catalogue flag either. This limb cannot be brought into parity by
   *     adding a filter — see {@link ApproverHolders.expandMembershipTierUsers}.
   *  3. `sys_position.active` — the sharing engine's gate for it lives at the
   *     RULE EVALUATOR's call site (`positionConfersAccess` in
   *     `sharing-rule-service.ts`), not inside `PositionGraphService`; the same
   *     ruling gives it no counterpart on this path.
   *
   * The omission is per-READ, not a missing dependency: `isGrantActive` is
   * imported by the sibling `approver-resolver.ts` and IS applied to `sys_approval_delegation` in
   * `ApproverResolver.lookupActiveDelegation`. ⛔ So do not "fix" this by adding the window
   * filter here — that is the option the ruling (commit 04d03c3a0) rejected, on the reasoning above.
   */
  async expandPositionUsers(positionName: string, organizationId?: string | null): Promise<string[]> {
    if (!positionName) return [];
    const filter: Record<string, unknown> = { position: positionName };
    if (organizationId) filter.organization_id = organizationId;
    // [#29503] Every assignment, read to completion — or a refusal, never the
    // tier limb below alone (a shrunk slate that looks complete). A stack with
    // no `sys_user_position` has no assignment holders; the union source below
    // still applies.
    const users = new Set<string>(await this.readHoldersToCompletion(
      'sys_user_position', filter,
      `the assignments of position '${positionName}'${organizationId ? ` in organization '${organizationId}'` : ''}`,
    ));
    // ADR-0057 D4 transition source: pre-migration stacks still carry the
    // position name in better-auth's `sys_member.role` column, so the same
    // lookup serves a position name here and a membership tier for
    // `org_membership_level` — the column is one, the two concepts are not.
    for (const uid of await this.expandMembershipTierUsers(positionName, organizationId)) users.add(uid);
    return Array.from(users);
  }

  /**
   * [#22824] The organization's administrators: the slate an empty
   * `onEmptyApprovers: 'admin_rescue'` request opens on.
   *
   * "Administrator" has ONE meaning here, the authority the tenant arm of
   * `ApprovalActors.isOverrideActor` already trusts: a person holding
   * the `TENANT_ADMIN` rung of THIS organization (ADR-0095 D3), which is
   * {@link holdsTenantAdminRung} over the grants `resolveUserAuthzGrants`
   * resolves for them with the organization as the active tenant. That is the
   * resolver every authorization envelope comes from, so a grant window, a
   * deactivated set, an organization-scoped grant of another organization and
   * a position-bound set all answer here exactly as they answer when the
   * person acts. Nothing reads a better-auth membership role as authority: the
   * owner/admin role is only the provisioning source of the grant.
   *
   * ⛔ Platform administrators are not added for being platform
   * administrators: that standing crosses the tenant wall, and a rescue slate
   * is the organization's own. One who also holds this organization's rung
   * (an owner of it, say) is on the slate for that rung.
   *
   * The candidates are the organization's members, `sys_member.organization_id`
   * being this file's answer to "who is in this organization" (see
   * {@link ApproverHolders.lookupManager}); each is then asked the rung
   * question. No organization means no tenant administrators: the request
   * keeps the slate that names no one, for the override.
   *
   * A read that fails answers `{ failure }`, never an invented "nobody": the
   * caller then opens the request on the slate that names no one and says the
   * read failed. That is the rescue path's own fallback — killing the run here
   * is the one outcome `admin_rescue` exists to avoid.
   */
  async organizationAdministrators(
    organizationId: string | null | undefined,
  ): Promise<{ ids: string[] } | { failure: string }> {
    if (!organizationId) return { ids: [] };
    const org = String(organizationId);
    try {
      const rows = await this.engine.find('sys_member', {
        where: { organization_id: org }, fields: ['user_id'],
        limit: this.approverIndexCap, context: this.systemContext,
      });
      const list: any[] = Array.isArray(rows) ? rows : [];
      if (list.length >= this.approverIndexCap) {
        this.logger?.warn?.('[approvals] organization-administrator probe hit its window — results may be truncated', {
          cap: this.approverIndexCap, organizationId: org,
        });
      }
      const members = [...new Set(list.map((r) => String(r?.user_id ?? r?.userId ?? '')).filter(Boolean))];
      const administrators: string[] = [];
      // A few resolutions at a time: each is the full grant resolution an
      // acting request pays, and an organization may have many members.
      for (let at = 0; at < members.length; at += 8) {
        const batch = members.slice(at, at + 8);
        const verdicts = await Promise.all(batch.map(async (userId) => {
          const grants = await resolveUserAuthzGrants(this.engine, userId, { tenantId: org });
          return holdsTenantAdminRung(this.engine, grants);
        }));
        batch.forEach((userId, i) => { if (verdicts[i]) administrators.push(userId); });
      }
      return { ids: administrators };
    } catch (err: any) {
      return { failure: err?.message ?? String(err) };
    }
  }

  /**
   * better-auth org-membership tier (`sys_member.role`: owner/admin/member) —
   * NOT positions. Named for the projection (`org_membership_level`, ADR-0057
   * D7 / ADR-0090 D3), not for better-auth's column: the column name is theirs
   * and stays, the platform-facing word does not.
   *
   * Read RAW, like every routing read here, and with nothing available to
   * filter even if it were not: `sys_member` carries no ADR-0091 D2 window
   * columns, and a tier name has no `sys_position` row to read `active` off.
   * {@link ApproverHolders.expandPositionUsers} carries the ruling both reads inherit
   * (#8613 / commit 04d03c3a0) — this method is also the second limb of that union, so a
   * change here changes position routing too.
   *
   * [#29362] Read to COMPLETION, or refused — never a shortened or an invented
   * empty slate. Pages of {@link HOLDER_PAGE_ROWS} through the platform's
   * one keyset walk (`keysetWalk`, `@objectstack/types`), ordered by `id`, so a
   * tier held past the bound routes to every holder rather than the first
   * 10,000 rows. A read that fails, or a walk that cannot vouch for completion
   * (a row without an `id`, a page that did not honour the cursor), THROWS:
   * `ApproverResolver.resolveApproverSpec`'s directory catch then lets the slot fall back
   * to its literal and says the read failed. Answering `[]` instead routed a
   * `position` approver to its assignment holders alone — a shrunk slate that
   * looks complete — and logged an `org_membership_level` one as "expanded to
   * nobody", indistinguishable from a tier no one holds. A membership object
   * that does not exist is the one failure that IS an answer (a stack that never
   * materialises `sys_member` has no tier holders) and keeps answering `[]`;
   * see {@link ApproverHolders.readHoldersToCompletion}.
   */
  async expandMembershipTierUsers(tier: string, organizationId?: string | null): Promise<string[]> {
    if (!tier) return [];
    const filter: Record<string, unknown> = { role: tier };
    if (organizationId) filter.organization_id = organizationId;
    return this.readHoldersToCompletion(
      'sys_member', filter,
      `the holders of membership tier '${tier}'${organizationId ? ` in organization '${organizationId}'` : ''}`,
    );
  }

  /**
   * `sys_user.manager_id`, screened to the request's organization (#10153).
   *
   * Takes an organization argument for the same reason its siblings do
   * ({@link ApproverHolders.expandPositionUsers}, {@link ApproverHolders.expandMembershipTierUsers}): an
   * approver expansion answers "who, in THIS organization". Before #10153 this
   * one did not ask, and it was the only expansion that did not — a
   * `manager_id` pointing at a person in another organization routed that
   * person an approval over a record they are not a tenant of.
   *
   * ⚠️ The screen reads `sys_member`, which LOOKS like the D2 read-visibility
   * filter next to it (`filterApproversWhoCanRead`). It is not, and this
   * comment exists so the next reader does not conclude that #7497 (does
   * approver routing imply record read visibility?) was settled here. It was
   * not. Two facts make this the SIBLING treatment rather than a
   * read-visibility ruling:
   *
   *   1. Two of the three org-scoped expansions already screen on exactly this
   *      column — `expandMembershipTierUsers` filters `sys_member.organization_id`
   *      outright, and it is also the second limb of `expandPositionUsers`. So
   *      `sys_member.organization_id` is already this file's answer to "which
   *      organization is this person in", independent of what they may read.
   *   2. `sys_user` carries no `organization_id` at all. It is a GLOBAL identity
   *      table, so a membership row is the only tenancy fact that exists for a
   *      user — there is no other read this screen could have been written with.
   *
   * This change grants no reads and applies no read screen to any type that
   * lacks one today, so it decides nothing #7497 asks.
   */
  async lookupManager(userId: string, organizationId?: string | null): Promise<string | null> {
    try {
      const rows = await this.engine.find('sys_user', {
        where: { id: userId }, fields: ['id', 'manager_id'], limit: 1, context: this.systemContext,
      } satisfies EngineQueryOptions);
      const row: any = Array.isArray(rows) ? rows[0] : null;
      const managerId = row?.manager_id ? String(row.manager_id) : null;
      if (!managerId) return null;
      if (await this.managerIsProvablyOutsideOrg(managerId, organizationId)) return null;
      return managerId;
    } catch { return null; }
  }

  /**
   * Is `managerId` PROVABLY a member of other organizations and not of
   * `organizationId`? (#10153)
   *
   * "Provably" is the whole shape of this screen, and it is deliberate rather
   * than a weaker version of "must prove membership":
   *
   *   - membership rows exist for this user, none in the request's org
   *       ⇒ the tenancy fact is present and NEGATIVE ⇒ screen him out;
   *   - no membership rows at all, or the read failed
   *       ⇒ the tenancy fact is ABSENT ⇒ leave routing exactly as it was.
   *
   * The fail-open half is not timidity, it is this file's ruled posture on
   * addressing paths, stated twice already: `filterApproversWhoCanRead`
   * refuses to empty a live slate on an infrastructure hiccup, and
   * {@link ApproverHolders.expandPositionUsers} carries "a step routing to nobody is worse than
   * one routing to a lapsed holder". It is also load-bearing in practice — a
   * stack that stamps an organization on its requests but does not materialize
   * `sys_member` rows would otherwise lose every manager approver at once,
   * which is a bigger behaviour change than the hole being closed. Measured:
   * this repo's own `type:manager` out-of-office fixture is such a stack.
   *
   * Screening the MANAGER only, before OOO delegation, is deliberate too: the
   * delegate arrives from `sys_approval_delegation`, whose rows already carry
   * (and are already filtered by) an `organization_id` in
   * `ApproverResolver.lookupActiveDelegation`. This card is about `sys_user.manager_id`.
   */
  async managerIsProvablyOutsideOrg(
    managerId: string,
    organizationId?: string | null,
  ): Promise<boolean> {
    const requestOrg = organizationId ? String(organizationId) : '';
    // No organization on the request ⇒ nothing to screen against, and no read.
    // The ordinary single-organization / embedded stack costs nothing here.
    if (!requestOrg) return false;
    let rows: any[] = [];
    try {
      // No `as any` on this options bag — #4918's ratchet grandfathers this
      // file for its EXISTING erasures only, and a NEW one must carry the
      // declared type. `ApprovalEngine.find` already accepts it as written.
      rows = await this.engine.find('sys_member', {
        where: { user_id: managerId },
        fields: ['user_id', 'organization_id'],
        limit: 1000,
        context: this.systemContext,
      });
    } catch { return false; } // membership unreadable — see the fail-open note above
    const orgs = (rows ?? [])
      .map((r: any) => String(r?.organization_id ?? ''))
      .filter(Boolean);
    if (!orgs.length) return false;          // no tenancy fact recorded for this user
    if (orgs.includes(requestOrg)) return false; // he is a member here — route as before
    this.logger?.warn?.(
      `[approvals] manager '${managerId}' was dropped from the approver slate — `
      + `'sys_user.manager_id' points across an organization boundary. He holds membership in `
      + `${orgs.length} organization(s), none of them the request's organization '${requestOrg}', `
      + `so routing this approval to him would put approval authority over the record outside its `
      + `tenant. Fix the 'manager_id' link, grant him a membership in this organization, or route `
      + `this step with an approver type that names someone in it.`,
      { managerId, requestOrganizationId: requestOrg, managerOrganizationIds: orgs },
    );
    return true;
  }

  /**
   * Why `to` resolves to no one in `organizationId` — the sentence a refusal
   * carries — or `undefined` when someone can take a slot under it. The ONE
   * predicate behind `ApprovalService.assertReassignTargetResolves` (the door),
   * `ApprovalService.escalateRequest`'s `reassign` (the SLA sweep, #25598) and a `user`
   * approver's resolution in `ApproverResolver.resolveApproverSpec` (#27397); its contract
   * is that docblock's.
   */
  async reassignTargetRefusal(to: string, organizationId: string | null): Promise<string | undefined> {
    // Judged first, on the slate as the doors read it back once `to` is stored
    // on it: a hand-off never puts the platform administrators' slot there.
    if (readsAsPlatformAdminAddress(to)) {
      return 'it is the platform administrators\' slot, which only an approval step that names them opens.';
    }
    const position = addressedPosition(to);
    if (position !== undefined) {
      if ((await this.expandPositionUsers(position, organizationId)).length) return undefined;
      return `no one holds position '${position}' in this request's organization.`;
    }
    if (to.includes(':')) {
      return 'it is a slot literal no approver acts under, so no one could ever decide the request.';
    }
    const noUser = 'it names no user in this request\'s organization.';
    const rows = await this.engine.find('sys_user', {
      where: to.includes('@') ? { email: to } : { id: to },
      fields: ['id'], limit: 1, context: this.systemContext,
    });
    const userId = Array.isArray(rows) && rows[0]?.id != null ? String(rows[0].id) : '';
    if (!userId) return noUser;
    if (!organizationId) return undefined;
    let memberships: any[] = [];
    try {
      memberships = await this.engine.find('sys_member', {
        where: { user_id: userId }, fields: ['organization_id'], limit: 1000, context: this.systemContext,
      });
    } catch { return undefined; } // membership unreadable ⇒ no tenancy fact, as in the sibling screens
    const orgs = (memberships ?? []).map((r: any) => String(r?.organization_id ?? '')).filter(Boolean);
    return orgs.length && !orgs.includes(String(organizationId)) ? noUser : undefined;
  }

  /**
   * [#29362, #29503] The `user_id`s of every `object` row matching `where`,
   * read to COMPLETION — or a refusal, never a shortened or an invented empty
   * slate. The one read behind the membership tier, the position assignments,
   * the team members and the business-unit members (#29606).
   *
   * Pages of {@link HOLDER_PAGE_ROWS} through the platform's one keyset walk
   * (`keysetWalk`, `@objectstack/types`), ordered by `id`, so a group held past
   * the bound routes to every holder rather than the first 10,000 rows. A read
   * that fails, or a walk that cannot vouch for completion (a row without an
   * `id`, a page that did not honour the cursor), THROWS:
   * `ApproverResolver.resolveApproverSpec`'s directory catch then lets the slot fall back
   * to its literal and says the read failed. An object that does not exist on
   * this stack is the one failure that IS an answer (no holders through it) and
   * answers `[]` — `isObjectAbsentError` (`@objectstack/types`) decides that,
   * attributed to `object`, so an absence of another object is still loud.
   */
  async readHoldersToCompletion(object: string, where: Record<string, unknown>, scope: string): Promise<string[]> {
    const rows = await this.readRowsToCompletion(object, where, ['user_id'], scope, HOLDER_PAGE_ROWS);
    const users = new Set<string>();
    for (const row of rows ?? []) {
      const uid = String(row?.user_id ?? '');
      if (uid) users.add(uid);
    }
    return Array.from(users);
  }

  /**
   * [#29362, #29503, #29655] Every `object` row matching `where` (its `id`
   * plus `fields`), read to COMPLETION through the platform's one keyset walk
   * — or a refusal; `null` when `object` does not exist on this stack, so each
   * caller says what absence means for it. The one walk behind
   * {@link ApproverHolders.readHoldersToCompletion} and the business-unit descent of
   * {@link ApproverHolders.expandBusinessUnitUsers}.
   */
  async readRowsToCompletion(
    object: string,
    where: Record<string, unknown>,
    fields: readonly string[],
    scope: string,
    pageSize: number,
  ): Promise<Record<string, unknown>[] | null> {
    const rows: Record<string, unknown>[] = [];
    const walk = keysetWalk<Record<string, unknown>>(
      (page) => this.engine.find(object, { ...page, fields: ['id', ...fields], context: this.systemContext }),
      { where, pageSize },
    );
    try {
      for await (const page of walk.pages()) rows.push(...page);
    } catch (err) {
      if (isObjectAbsentError(err, object)) return null;
      throw holderReadRefusal(scope, err);
    }
    if (walk.truncated) {
      throw new Error(
        `[approvals] ${scope} could not be read to completion: the read by id could not continue past a page `
        + '(a row without an id, or a page that repeated the cursor). Routing to a shortened slate would leave '
        + 'holders unasked, so the expansion refuses instead.',
      );
    }
    return rows;
  }
}

// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Who holds a group an approver names: a team's members (screened to the
// request's organization, team and members both), a business unit's subtree
// members, a queue's members through the ownership-queue service, and the one
// keyset walk every holder read takes to completion. `ApprovalService` builds
// exactly one `ApproverHolders` and asks it wherever a slot expands. A module
// of the service: it imports nothing from `../approval-service.ts` and declares
// no execution context of its own. Every read here is the system's read, made
// with the one system context the host hands it (`systemContext`), so the
// service's declaration stays the only one.

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { isObjectAbsentError, keysetWalk } from '@objectstack/types';
import type { ApprovalEngine, ApprovalServiceOptions, ApproverQueueSource } from './options.js';
import {
  type ApproverDirectoryUnreadableError,
  CHILD_UNIT_PAGE_ROWS,
  HOLDER_PAGE_ROWS,
  holderReadRefusal,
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
}

export class ApproverHolders {
  private readonly engine: ApprovalEngine;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly systemContext: ExecutionContext;
  private readonly ownershipQueues: () => ApproverQueueSource | undefined;

  constructor(deps: ApproverHoldersDeps) {
    this.engine = deps.engine;
    this.logger = deps.logger;
    this.systemContext = deps.systemContext;
    this.ownershipQueues = deps.ownershipQueues;
  }

  /**
   * Flat team — `sys_team` is better-auth's collaboration grouping (no hierarchy).
   *
   * Takes an organization for the reason every sibling expansion does
   * ({@link ApproverHolders.expandBusinessUnitUsers}, `ApprovalService.expandPositionUsers`,
   * `ApprovalService.expandMembershipTierUsers`): an approver expansion answers "who, in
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
   * (2) is the SAME assertion as `ApprovalService.managerIsProvablyOutsideOrg`, one hop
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
    // `ApprovalService.resolveApproverSpec`'s directory catch reports as a failed read,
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
   * `ApprovalService.managerIsProvablyOutsideOrg`, for the same reasons:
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
   * Posture — identical to `ApprovalService.managerIsProvablyOutsideOrg` and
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
    // that `ApprovalService.resolveApproverSpec`'s directory catch reports as a failed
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
   * queue rejects instead of answering "nobody", and `ApprovalService.resolveApproverSpec`'s
   * catch turns that rejection into the node's {@link ApproverDirectoryUnreadableError},
   * so the slate is never opened without the people who could not be read. An
   * axis of its own beside `purpose`.
   *
   * [ADR-0150 D3] `callerPackageId` is the package the step is declared in
   * (`ApprovalService.flowPackageOf`): the name resolves from it — its own queue, else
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
   * `ApprovalService.resolveApproverSpec`'s directory catch then lets the slot fall back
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

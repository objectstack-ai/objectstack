// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { isUnitMembershipActive, UNIT_MEMBERSHIP_DATE_COLUMNS } from '@objectstack/core';
import type { IBusinessUnitGraphService } from '@objectstack/spec/contracts';
import type { SharingEngine } from './sharing-service.js';
import { TeamGraphService, managerIsProvablyOutsideOrg, readMembershipToCompletion, type HeldBy } from './team-graph.js';

/**
 * [#29655] Rows per page of a child-unit read — the bound the read always
 * carried, so a parent with fewer children issues the one read it always did,
 * and one with more is read in further pages rather than cut.
 */
const CHILD_UNIT_PAGE_ROWS = 1000;

/**
 * Rows per page of the reads behind {@link BusinessUnitGraphService.unitsOfUser}
 * and {@link BusinessUnitGraphService.reachesUser}: one person's memberships, and
 * the units above them.
 */
const PERSON_CHECK_PAGE_ROWS = 1000;

type DeptCache = {
  descendants?: Map<string, string[]>;
  expandUsers?: Map<string, string[]>;
  /**
   * [#7807] Members of exactly one unit — a SEPARATE map from
   * {@link DeptCache.expandUsers} on purpose. Both are keyed by business-unit
   * id but answer different questions, so sharing one map would let a narrow
   * `business_unit` expansion be served a cached subtree answer (re-opening
   * the over-grant this issue closed) or vice versa, depending only on which
   * recipient kind happened to be evaluated first in the pass.
   */
  unitMembers?: Map<string, string[]>;
  head?: Map<string, string | null>;
};

export interface BusinessUnitGraphOptions {
  engine: SharingEngine;
  /** Optional tenant scope; null means cross-tenant lookups. */
  organizationId?: string | null;
  /** Optional shared cache across one evaluator pass. */
  cache?: DeptCache;
  /**
   * Optional team-graph instance to share role / manager lookups with —
   * department graph proxies `managerOf` through so callers only need one
   * service.
   */
  teamGraph?: TeamGraphService;
}

/**
 * Default {@link IBusinessUnitGraphService} implementation.
 *
 * Walks `sys_business_unit.parent_business_unit_id` for hierarchy and
 * `sys_business_unit_member` for member expansion. Treats the optional
 * `active` flag as a hard filter (inactive departments contribute no
 * members and stop BFS descent into their subtrees). A membership counts
 * within its dates (`isUnitMembershipActive`, `@objectstack/core`): one that
 * ended or has not begun contributes nobody, as if its row did not exist. That
 * is judged at expansion time; stored grants follow when a date passes with no
 * write through `passed-date-recompute.ts`.
 *
 * Two DIFFERENT widths live here, and keeping them distinct is the point
 * (#7807):
 *   - {@link BusinessUnitGraphService.expandUsers} — the unit PLUS every
 *     descendant unit (the `IBusinessUnitGraphService` contract; drives the
 *     `unit_and_subordinates` recipient).
 *   - {@link BusinessUnitGraphService.expandUnitMembers} — exactly that one
 *     unit's members (drives the `business_unit` recipient).
 *
 * Two tenant screens live here, and BOTH are strict equalities:
 *   - {@link BusinessUnitGraphService.orgScope} screens `sys_business_unit`,
 *     the ANCHOR the rule names;
 *   - `memberScope` screens `sys_business_unit_member`, the SET BEING GRANTED,
 *     added by #14949 and kept (a NULL organization there means unknown
 *     tenancy, and a grant fails closed on it).
 * Each method carries the measurement it rests on. ⛔ They are not one method,
 * and ⛔ neither one gets a NULL arm — see {@link BusinessUnitGraphService.orgScope}.
 *
 * Reuses {@link TeamGraphService.managerOf} for user-level manager
 * lookup so callers can use this single service in approval / sharing
 * pipelines.
 */
export class BusinessUnitGraphService implements IBusinessUnitGraphService {
  private readonly engine: SharingEngine;
  private readonly organizationId: string | null;
  private readonly cache: DeptCache;
  private readonly teamGraph?: TeamGraphService;

  constructor(opts: BusinessUnitGraphOptions) {
    this.engine = opts.engine;
    this.organizationId = opts.organizationId ?? null;
    this.cache = opts.cache ?? {};
    this.cache.descendants ??= new Map();
    this.cache.expandUsers ??= new Map();
    this.cache.unitMembers ??= new Map();
    this.cache.head ??= new Map();
    this.teamGraph = opts.teamGraph;
  }

  async descendants(businessUnitId: string): Promise<string[]> {
    if (!businessUnitId) return [];
    const cached = this.cache.descendants!.get(businessUnitId);
    if (cached) return cached;

    // Verify seed itself is active + within tenant scope. [#29655] A failed
    // seed read throws, so nothing is cached for it.
    const seedActive = await this.seedIsUsable(businessUnitId);
    if (!seedActive) {
      this.cache.descendants!.set(businessUnitId, []);
      return [];
    }

    const seen = new Set<string>([businessUnitId]);
    const queue: string[] = [businessUnitId];
    while (queue.length) {
      const parent = queue.shift()!;
      for (const cid of await this.readChildUnits(parent)) {
        if (!seen.has(cid)) {
          seen.add(cid);
          queue.push(cid);
        }
      }
    }
    const out = Array.from(seen);
    this.cache.descendants!.set(businessUnitId, out);
    return out;
  }

  /**
   * [#29655] The ids of every active child unit of `parent`, read to
   * completion through the one walk the member reads share
   * ({@link readMembershipToCompletion}) — or a refusal.
   *
   * It read once at a 1,000-row bound and answered `[]` on any failure, and
   * the subtree feeds the `unit_and_subordinates` member read: a child past
   * the bound, or every child of a parent whose read failed, dropped out of
   * the subtree with its members, and the reconcilers revoked their grants. A
   * failed read, or a walk that cannot vouch for completion, now throws before
   * {@link descendants} caches anything; a stack that never materialises
   * `sys_business_unit` has no child units.
   */
  private async readChildUnits(parent: string): Promise<string[]> {
    const rows = await readMembershipToCompletion(this.engine, {
      object: 'sys_business_unit',
      where: this.orgScope({ parent_business_unit_id: parent, active: { $ne: false } }),
      fields: [],
      subject: `the child units of business unit '${parent}'`,
      pageRows: CHILD_UNIT_PAGE_ROWS,
    });
    if (!rows) return [];
    return rows.map((r) => String(r?.id ?? '')).filter(Boolean);
  }

  /**
   * Is the seed unit itself active and inside the tenant scope?
   *
   * Shared by both widths so they agree on what an unusable seed is: a unit
   * that does not exist, sits in another organization, or carries
   * `active: false` contributes NOBODY — it is never merely "expanded without
   * its descendants".
   *
   * [#29655] A read that FAILS is not an unusable seed: it throws, so neither
   * width caches an answer for it. It answered `false` ("fail closed: an
   * unreadable unit must not grant"), but that `false` was cached as nobody
   * for the pass, and a business-unit graph write's recompute read it as
   * "this rule now reaches nobody" and revoked every grant the rule gave. A
   * refusal grants nothing either, and revokes nothing. A stack that never
   * materialises `sys_business_unit` has no usable seed and answers `false`.
   */
  private async seedIsUsable(businessUnitId: string): Promise<boolean> {
    const seedRows = await readMembershipToCompletion(this.engine, {
      object: 'sys_business_unit',
      where: this.orgScope({ id: businessUnitId }),
      fields: ['active'],
      subject: `business unit '${businessUnitId}'`,
    });
    const seedRow = seedRows?.[0];
    if (!seedRow) return false;
    if (seedRow.active === false) return false;
    return true;
  }

  /**
   * [#7807] Members of EXACTLY ONE business unit — no subtree descent.
   *
   * This is the enforcement of the `business_unit` sharing-rule recipient,
   * which the spec (`ShareRecipientType`), the lint red-line table and
   * ADR-0057 D5 all declare as "exactly one business unit's members (no
   * subtree)". Until #7807 the runtime routed it through
   * {@link BusinessUnitGraphService.expandUsers} instead, so a rule anchored
   * at a division silently reached every department and office beneath it —
   * an over-grant, and one that made the strictly-wider `unit_and_subordinates`
   * kind not wider at all.
   *
   * Deliberately NOT a variant of `expandUsers`: that method is the
   * `IBusinessUnitGraphService` contract's SUBTREE expansion ("all user ids in
   * `businessUnitId` or any descendant business unit") and keeps that meaning
   * for `unit_and_subordinates`, the `bu:` approver prefix and org rollups.
   * The two widths are now two methods rather than one method and two
   * comments.
   */
  async expandUnitMembers(businessUnitId: string): Promise<string[]> {
    if (!businessUnitId) return [];
    const cached = this.cache.unitMembers!.get(businessUnitId);
    if (cached) return cached;

    if (!(await this.seedIsUsable(businessUnitId))) {
      this.cache.unitMembers!.set(businessUnitId, []);
      return [];
    }

    // [#29606] Read to completion, and a failed or incomplete read throws — so
    // nothing is cached for it, and the next caller reads again. A stack with
    // no `sys_business_unit_member` has no unit members.
    const users = await this.readMembers(
      // [#14547] Tenant-screened — see {@link memberScope}, which is STRICT
      // on purpose and is not {@link orgScope}.
      this.memberScope({ business_unit_id: businessUnitId }),
      `the members of business unit '${businessUnitId}'`,
    );
    this.cache.unitMembers!.set(businessUnitId, users);
    return users;
  }

  async expandUsers(businessUnitId: string): Promise<string[]> {
    if (!businessUnitId) return [];
    const cached = this.cache.expandUsers!.get(businessUnitId);
    if (cached) return cached;

    const units = await this.descendants(businessUnitId);
    if (units.length === 0) return [];

    // [#29606] Read to completion, and a failed or incomplete read throws —
    // nothing is cached for it. A stack with no `sys_business_unit_member` has
    // no members in the subtree.
    const users = await this.readMembers(
      // [#14547] Tenant-screened — see {@link memberScope}. The WIDE width
      // needs the screen exactly as much as the narrow one: the reported
      // reproduction used `unit_and_subordinates`, and a subtree walk that
      // now admits org-less (seeded) units reaches MORE unscreened member
      // rows than the single-unit read, not fewer.
      this.memberScope({ business_unit_id: { $in: units } }),
      `the members of business unit '${businessUnitId}' and its descendant units`,
    );
    this.cache.expandUsers!.set(businessUnitId, users);
    return users;
  }

  /**
   * [#29606] The `user_id`s of every `sys_business_unit_member` row matching
   * `where` whose dates it is within now, read to completion through the one walk the team, role and
   * position reads share ({@link readMembershipToCompletion}) — or a refusal,
   * never a shortened or an invented empty set.
   *
   * Both widths read here. They read once at a 10,000-row bound and answered
   * `[]` on any failure, and the set feeds sharing GRANTS that the reconcilers
   * diff against it: a member past the bound lost the grant, and a failed read
   * revoked every member's. A failed read, or a walk that cannot vouch for
   * completion, now throws; a stack that never materialises the object has no
   * members through it and answers `[]`.
   */
  private async readMembers(where: Record<string, unknown>, subject: string): Promise<string[]> {
    const rows = await readMembershipToCompletion(this.engine, {
      object: 'sys_business_unit_member',
      where,
      fields: ['user_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS],
      subject,
    });
    if (!rows) return [];
    const nowMs = Date.now();
    return Array.from(new Set(
      rows.filter((r) => isUnitMembershipActive(r, nowMs)).map((r) => String(r?.user_id ?? '')).filter(Boolean),
    ));
  }

  /**
   * The units one person is in, all at once:
   *
   *  - `direct`: every active unit in which a membership of theirs is in force
   *    now;
   *  - `reach`: `direct`, and every active unit above one of those, climbing
   *    only through active units.
   *
   * It is the two expansions read from the person's side: `direct` holds
   * exactly the units whose {@link expandUnitMembers} names the person, and
   * `reach` those whose {@link expandUsers} does. {@link reachesUser} is the
   * same climb asked about one unit.
   *
   * It answers for this instance's organization screen. The reads are one of
   * the memberships and one per level climbed, whatever the size of the units.
   * Nothing is cached, and a failed or incomplete read refuses, so a caller
   * never holds a set that is short.
   */
  async unitsOfUser(userId: string): Promise<{ direct: string[]; reach: string[] }> {
    if (!userId) return { direct: [], reach: [] };
    const subject = `the business units of user '${userId}'`;
    const levels: string[][] = [];
    for await (const level of this.climbFrom(await this.unitsNamedFor(userId, subject), subject)) levels.push(level);
    return { direct: [...(levels[0] ?? [])], reach: levels.flat() };
  }

  /**
   * Is `userId` among the people `businessUnitId` reaches at the given width?
   * The person-scoped twin of {@link expandUnitMembers} (`unit`) and
   * {@link expandUsers} (`subtree`): the answer is `(await expansion).includes(userId)`,
   * read from the person's own memberships upwards instead of from the unit's
   * whole member list downwards. So a pass over a few people costs those
   * people's rows and the units above them, whatever the size of the unit.
   *
   * One climb serves this and {@link unitsOfUser}; this one stops at the unit
   * it was asked about. Uncached, and a failed read refuses, for the reasons
   * `PositionGraphService.holdsPosition` gives.
   */
  async reachesUser(businessUnitId: string, userId: string, width: 'unit' | 'subtree'): Promise<boolean> {
    if (!businessUnitId || !userId) return false;
    const subject = `whether user '${userId}' is in business unit '${businessUnitId}'${width === 'subtree' ? ' or a unit under it' : ''}`;
    const named = await this.unitsNamedFor(userId, subject);
    if (width === 'unit' && !named.includes(businessUnitId)) return false;
    for await (const level of this.climbFrom(named, subject)) {
      if (level.includes(businessUnitId)) return true;
      if (width === 'unit') return false;
    }
    return false;
  }

  /**
   * [#46325] {@link reachesUser} for several units, `direct` ones at the width
   * `unit` and `subtree` ones at theirs, in one climb. It stops when every unit
   * asked about is found, and a level that cannot be read refuses only for the
   * units not found below it.
   */
  async unitsReaching(userId: string, asked: { readonly direct: readonly string[]; readonly subtree: readonly string[] }): Promise<{ direct: HeldBy; subtree: HeldBy }> {
    const subject = `which business units reach user '${userId}'`;
    const direct = new Set<string>();
    const reach = new Set<string>();
    let failed: { readonly err: unknown } | undefined;
    let levels = 0;
    const missing = (): boolean => asked.subtree.some((id) => !reach.has(id));
    try {
      for await (const level of this.climbFrom(await this.unitsNamedFor(userId, subject), subject)) {
        for (const id of level) {
          if (levels === 0) direct.add(id);
          reach.add(id);
        }
        levels += 1;
        if (!missing()) break;
      }
    } catch (err) {
      failed = { err };
    }
    return {
      direct: (id) => {
        if (levels === 0 && failed) throw failed.err;
        return direct.has(id);
      },
      subtree: (id) => {
        if (reach.has(id)) return true;
        if (failed) throw failed.err;
        return false;
      },
    };
  }

  /**
   * The unit ids `userId`'s memberships in force now name, whether or not such
   * a unit exists or is active: {@link climbFrom} judges the units.
   */
  private async unitsNamedFor(userId: string, subject: string): Promise<string[]> {
    const rows = await readMembershipToCompletion(this.engine, {
      object: 'sys_business_unit_member',
      where: this.memberScope({ user_id: userId }),
      fields: ['user_id', 'business_unit_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS],
      subject,
      pageRows: PERSON_CHECK_PAGE_ROWS,
      kind: 'check',
    });
    const nowMs = Date.now();
    return [...new Set((rows ?? [])
      .filter((r) => String(r?.user_id ?? '') === userId && isUnitMembershipActive(r, nowMs))
      .map((r) => String(r?.business_unit_id ?? ''))
      .filter(Boolean))];
  }

  /**
   * The one climb: the active, in-scope units among `named`, then those among
   * their parents, and so on, a level at a time and each unit once.
   *
   * It agrees with the descent by construction. {@link descendants} enters a
   * child that is active and in scope, so the climb leaves a unit only when the
   * unit is; and a unit is yielded on the test {@link seedIsUsable} makes of
   * the unit an expansion starts from. The set of ids already asked about ends
   * the climb on a parent link that loops.
   */
  private async *climbFrom(named: readonly string[], subject: string): AsyncGenerator<string[]> {
    const seen = new Set<string>(named);
    let level = [...seen];
    while (level.length > 0) {
      const units = await readMembershipToCompletion(this.engine, {
        object: 'sys_business_unit',
        where: this.orgScope({ id: { $in: level }, active: { $ne: false } }),
        fields: ['parent_business_unit_id'],
        subject,
        pageRows: PERSON_CHECK_PAGE_ROWS,
        kind: 'check',
      }) ?? [];
      yield units.map((unit) => String(unit?.id ?? '')).filter(Boolean);
      level = [];
      for (const unit of units) {
        const parent = String(unit?.parent_business_unit_id ?? '');
        if (!parent || seen.has(parent)) continue;
        seen.add(parent);
        level.push(parent);
      }
    }
  }

  /**
   * The unit's head (`manager_user_id`), or `null` when the unit has none.
   *
   * [#29713] Read through the walk {@link seedIsUsable} uses
   * ({@link readMembershipToCompletion}), so a read that FAILS throws and
   * nothing is cached for it. It caught any error to `null` and cached that
   * for the pass: a consumer naming a unit's head would have dropped the head
   * on an outage, and kept dropping it after the read recovered. A unit that
   * does not exist, sits in another organization or names no head answers
   * `null`, and so does a stack that never materialises `sys_business_unit`.
   */
  async headOf(businessUnitId: string): Promise<string | null> {
    if (!businessUnitId) return null;
    if (this.cache.head!.has(businessUnitId)) return this.cache.head!.get(businessUnitId) ?? null;
    const rows = await readMembershipToCompletion(this.engine, {
      object: 'sys_business_unit',
      where: this.orgScope({ id: businessUnitId }),
      fields: ['manager_user_id'],
      subject: `the head of business unit '${businessUnitId}'`,
      kind: 'lookup',
    });
    const row = rows?.[0];
    const head = row?.manager_user_id ? String(row.manager_user_id) : null;
    this.cache.head!.set(businessUnitId, head);
    return head;
  }

  /**
   * [#10231] Honours the declared `organizationId` on BOTH limbs.
   *
   * The delegating limb always did, by construction — it hands the argument to
   * {@link TeamGraphService.managerOf}, which now screens. The STANDALONE
   * fallback below did not, and that gap was the whole risk: the fallback is
   * reached exactly when no `teamGraph` was supplied, so a caller could get the
   * unscreened answer from the same method name purely by how the service
   * happened to be constructed. A screen that depends on a constructor option
   * is not a screen.
   *
   * [#29713] The standalone fallback's `sys_user` read goes through
   * {@link readMembershipToCompletion}: a read that FAILS throws, where it
   * answered `null` ("no manager"); a stack that never materialises
   * `sys_user` has no manager on file and answers `null`. The fallback caches
   * nothing, before or after. The organization screen keeps its ruled
   * fail-open posture ({@link managerIsProvablyOutsideOrg}), and the
   * delegating limb is {@link TeamGraphService.managerOf}'s own answer.
   * [#29792] That answer now refuses on a failed read too, so both limbs
   * agree on the failure as well as on the screen.
   */
  async managerOf(userId: string, organizationId?: string): Promise<string | null> {
    if (this.teamGraph) return this.teamGraph.managerOf(userId, organizationId);
    // Standalone fallback: read sys_user.manager_id directly.
    if (!userId) return null;
    const org = organizationId ?? this.organizationId;
    const rows = await readMembershipToCompletion(this.engine, {
      object: 'sys_user',
      where: { id: userId },
      fields: ['manager_id'],
      subject: `the manager of user '${userId}'`,
      kind: 'lookup',
    });
    const row = rows?.[0];
    const managerId = row?.manager_id ? String(row.manager_id) : null;
    if (!managerId) return null;
    // The SAME screen the delegating limb applies — one implementation,
    // imported rather than restated, so the two limbs cannot drift.
    if (await managerIsProvablyOutsideOrg(this.engine, managerId, org)) return null;
    return managerId;
  }

  /**
   * [v18 org-ownership decision · PR #14976 · D8] The UNIT screen — STRICT equality, as 17.2.0 ships it.
   *
   * ⛔ Do NOT re-add a NULL arm here. #14949 briefly made this `$or` the rule's
   * own organization together with a second arm matching an unset
   * `organization_id`, so that an org-stamped rule could name a seeded
   * (org-less) `sys_business_unit` row — the shape
   * `SqlDriver.applyTenantScope` writes. That was reverted before 17.3 was cut on
   * the maintainer's ruling: it re-implements, a second time and in a second
   * place, the very predicate `SqlDriver.applyTenantScope` already owns — the
   * duplication the v18 org-ownership decision (PR #14976) exists to retire (#10103 cause 1) — and it had not
   * shipped, so reverting cost nothing while shipping it would have owed v18 a
   * breaking change plus a migration.
   *
   * #14547 therefore REMAINS as in 17.2.0: an org-stamped rule naming a seeded
   * unit expands to nobody. That is a real defect and it is not fixed here.
   * (#14547 is CLOSED as completed — by #14949, whose unit half this reverts —
   * so its tracker state no longer matches the runtime; reopening it is the
   * maintainer's call.)
   * Its root cause is the seed loader's `sys_` exemption plus first-boot
   * ordering, and it is fixed STRUCTURALLY on the v18 line by the v18 org-ownership decision (PR #14976), C1 —
   * the Default Organization exists before application seed datasets load, and
   * the seed loader stamps `sys_business_unit` seeds — so the row this screen
   * reads carries an organization and no screen has to special-case it.
   * `SharingRuleService.warnOnEmptyUnitExpansion` (#14949's other half, kept)
   * is what keeps the 17.x symptom LOUD instead of silent.
   */
  private orgScope(filter: Record<string, unknown>): Record<string, unknown> {
    if (this.organizationId) return { ...filter, organization_id: this.organizationId };
    return filter;
  }

  /**
   * [#14949, KEPT] The MEMBER screen — STRICT equality.
   *
   * ⚠️ This half is NOT part of the the v18 org-ownership decision (PR #14976), D8 revert that restored
   * {@link orgScope} to a strict equality. It is kept, and it is load-bearing
   * on its own.
   *
   * ## Why the member rows are screened at all
   *
   * Both member reads used to carry no organization predicate whatever, under
   * a system context that carries no tenant either — so the query was
   * completely unscoped by organization: any unit an org-stamped rule could
   * see handed back EVERY tenant's membership rows hanging off it, and tenant
   * A's rule materialised real `sys_record_share` rows for tenant B's users.
   * A strict {@link orgScope} narrows which units are reachable but does not
   * close that: `sys_business_unit_member` rows of another organization sit on
   * org-stamped units too, and those units are exactly the visible ones. This
   * screen is the only thing that answers there.
   *
   * ## Why STRICT
   *
   * A member row is part of the SET BEING GRANTED — enumerated by the platform
   * rather than named by anyone — and its organization is the only tenancy
   * fact it carries.
   *
   * Which write paths stamp `sys_business_unit_member.organization_id`, on
   * this tree since ADR-0131:
   *
   *   - REST / session writes — the engine threads the caller's `tenantId`
   *     into `DriverOptions` and `SqlDriver.injectTenantOnInsert` fills the
   *     injected `organization_id` column;
   *   - SEED replay — the seed loader stamps every seed row with the resolved
   *     organization, platform namespaces included (C1);
   *   - ELEVATED (system-context) inserts — an organization-less one takes the
   *     derived organization or is refused (D9,
   *     `Engine.resolveSystemInsertOrganization`), judged by the object's
   *     tenant column alone: no per-table exemption is left (D13);
   *   - `driver-memory` / `driver-mongodb` never stamp a tenant column at all
   *     (both refuse to boot multi-tenant, which is what makes that safe).
   *
   * What can still hold a NULL is residue written before 18.0 (the ownership
   * ceremony attributes it) or a lean composition that registers no
   * organization object. Either way a NULL organization on a member row does
   * not mean "platform-global", it means UNKNOWN TENANCY — and admitting an identity of unknown tenancy into
   * an org-stamped grant is the same cross-tenant over-grant, arriving by the
   * other door. A grant fails CLOSED: unknown tenancy is not a member here.
   * The sibling recipient widths already read their membership rows this way —
   * `TeamGraphService` screens `sys_team_member` and `PositionGraphService`
   * screens `sys_user_position`, both with a strict equality.
   *
   * ⚠️ The cost is declared, not hidden: a rule stamped with an organization
   * whose memberships carry no organization expands to nobody even on a unit
   * it can see.
   * That outcome is LOUD — `SharingRuleService.expandRecipient` warns once per
   * rule, naming the rule and the unit — where before it was silent, and the
   * repair is to stamp the membership rows rather than to widen this screen.
   *
   * ⛔ Do not "unify" this with {@link orgScope}. One method serving both
   * screens re-opens whichever half it does not implement.
   */
  private memberScope(filter: Record<string, unknown>): Record<string, unknown> {
    if (!this.organizationId) return filter;
    return { ...filter, organization_id: this.organizationId };
  }
}

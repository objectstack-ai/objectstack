// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { isGrantActive } from '@objectstack/core';

import type { SharingEngine } from './sharing-service.js';
import { TeamGraphService, holdsRole, readMembershipToCompletion, readRoleHoldings, readRoleTiers, rolesHeldBy, type HeldBy } from './team-graph.js';

/**
 * The `sys_user_position` predicate "assignments of `positionName`", scoped to
 * `scopeOrg` when one is given — ONE spelling for the rule-wide expansion
 * ({@link PositionGraphService.expandPositionUsers}) and the user-scoped check
 * ({@link PositionGraphService.holdsPosition}), so the two can never disagree
 * about which assignment rows count.
 */
function positionAssignmentPredicate(positionName: string | { $in: string[] }, scopeOrg: string | null | undefined): Record<string, unknown> {
  const filter: Record<string, unknown> = { position: positionName };
  if (scopeOrg) filter.organization_id = scopeOrg;
  return filter;
}

/** The columns both reads project: the holder and the ADR-0091 D2 validity window. */
const ASSIGNMENT_FIELDS = ['user_id', 'valid_from', 'valid_until'];

/** One person's holding of a position in one organization (`null`: the row carries none). */
export interface PositionHolding {
  userId: string;
  organizationId: string | null;
}

/**
 * Which of `userIds` hold `positionName`, in which organizations: the two
 * sources and the ADR-0091 D2 window of
 * {@link PositionGraphService.expandPositionUsers}, for every organization at
 * once and narrowed to the users asked about. For the boot's recipient check,
 * whose read count must not grow with organizations; a failed read refuses, as
 * the expansion's does.
 *
 * ⛔ Not exported from the package index.
 */
export async function readPositionHoldings(
  engine: SharingEngine,
  positionName: string,
  userIds: readonly string[],
): Promise<PositionHolding[]> {
  if (!positionName || userIds.length === 0) return [];
  const assignments = await readMembershipToCompletion(engine, {
    object: 'sys_user_position',
    where: { ...positionAssignmentPredicate(positionName, null), user_id: { $in: [...userIds] } },
    fields: [...ASSIGNMENT_FIELDS, 'organization_id'],
    subject: `the assignments of position '${positionName}'`,
  });
  const nowMs = Date.now();
  const rows = [
    ...(assignments ?? []).filter((r) => isGrantActive(r as any, nowMs)),
    ...(await readRoleHoldings(engine, positionName, userIds)),
  ];
  return rows.map((r) => ({
    userId: String(r.user_id ?? ''),
    organizationId: r.organization_id == null || r.organization_id === '' ? null : String(r.organization_id),
  }));
}

/** One post of a holder: whose it is, and the unit it is held at (`null`: a post without one, a membership tier included). */
export interface PositionPost {
  readonly userId: string;
  readonly unit: string | null;
}

/**
 * Every post through which somebody holds `positionName` now: the two sources,
 * the organization scope and the ADR-0091 D2 window of
 * {@link PositionGraphService.expandPositionUsers}, so the people the posts name
 * are exactly the ones it answers, with the unit of each assignment beside them.
 * A membership tier names no unit. `userId` narrows both reads to one person, as
 * {@link PositionGraphService.holdsPosition} does. A failed read refuses.
 *
 * ⛔ Not exported from the package index: `position-company-holders.ts` reads it.
 */
export async function readPositionPosts(
  engine: SharingEngine,
  positionName: string,
  organizationId: string | null,
  userId?: string,
): Promise<PositionPost[]> {
  if (!positionName) return [];
  const scope = organizationId ? ` in organization '${organizationId}'` : '';
  const one = userId === undefined ? {} : { user_id: userId };
  const kind = userId === undefined ? 'expansion' : 'check';
  const [assignments, tiers] = await Promise.all([
    readMembershipToCompletion(engine, {
      object: 'sys_user_position',
      where: { ...positionAssignmentPredicate(positionName, organizationId), ...one },
      fields: [...ASSIGNMENT_FIELDS, 'business_unit_id'],
      subject: `the assignments of position '${positionName}'${scope}`,
      kind,
    }),
    readRoleTiers(engine, positionName, organizationId, userId),
  ]);
  const nowMs = Date.now();
  const posts: PositionPost[] = [];
  for (const row of assignments ?? []) {
    const holder = String(row.user_id ?? '');
    if (holder && isGrantActive(row as any, nowMs)) posts.push({ userId: holder, unit: row.business_unit_id ? String(row.business_unit_id) : null });
  }
  for (const holder of tiers) posts.push({ userId: holder, unit: null });
  return posts;
}

/**
 * [#29503] Page size of the user-scoped assignment read — the bound it always
 * carried. One user's rows for one position fit in one page in practice; the
 * walk only makes a longer history of lapsed rows read whole instead of cut.
 */
const HOLDER_CHECK_PAGE_ROWS = 1000;

type PositionCache = {
  expand?: Map<string, string[]>;
};

export interface PositionGraphOptions {
  engine: SharingEngine;
  /** Optional tenant scope; null means cross-tenant lookups. */
  organizationId?: string | null;
  /** Optional shared cache across one evaluator pass. */
  cache?: PositionCache;
  /** Reused for the better-auth membership expansion (sys_member.role). */
  teamGraph?: TeamGraphService;
}

/**
 * Position expansion (ADR-0090 D3).
 *
 * Positions are FLAT capability-distribution groups — there is no hierarchy
 * to walk (the org tree lives on `sys_business_unit`; the former
 * position-parent walk queried a column that never existed, ADR-0057 D5).
 * The one job left here is resolving "who holds position P":
 *
 *   1. `sys_user_position` — the platform-owned source of truth
 *      (ADR-0057 D4), keyed by the position's machine name;
 *   2. ∪ `sys_member.role` — the better-auth membership string, kept as a
 *      transition source (ADR-0057 D4 addendum) via {@link TeamGraphService}.
 *
 * All lookups elevate to a system context (assignments are platform
 * metadata); callers own their own authorization.
 *
 * ⚠️ A SECOND implementation of this question lives in `plugin-approvals`
 * (`ApprovalService.expandPositionUsers`), and it is deliberately NOT identical
 * — do not unify them without reading #8613 / commit 04d03c3a0 first. Approval routing is
 * an ADDRESSING path, so it reads the directory raw and applies no ADR-0091 D2
 * window: dropping a lapsed holder there is fail-OPEN (a step routing to
 * nobody). Note also that the `sys_position.active` gate for THIS path is not
 * here either — it lives at the rule evaluator's call site
 * (`positionConfersAccess` in `sharing-rule-service.ts`), which is where the
 * same ruling put it.
 */
export class PositionGraphService {
  private readonly engine: SharingEngine;
  private readonly organizationId: string | null;
  private readonly cache: PositionCache;
  private readonly teamGraph: TeamGraphService;

  constructor(opts: PositionGraphOptions) {
    this.engine = opts.engine;
    this.organizationId = opts.organizationId ?? null;
    this.cache = opts.cache ?? {};
    this.cache.expand ??= new Map();
    this.teamGraph =
      opts.teamGraph ?? new TeamGraphService({ engine: this.engine, organizationId: this.organizationId });
  }

  /** Users holding `positionName` (assignment table ∪ membership transition source). */
  async expandPositionUsers(positionName: string, organizationId?: string): Promise<string[]> {
    if (!positionName) return [];
    const org = organizationId ?? this.organizationId ?? '*';
    const key = `${org}::${positionName}`;
    const cached = this.cache.expand!.get(key);
    if (cached) return cached;

    const users = new Set<string>();

    // 1) Platform assignment table (source of truth).
    const scopeOrg = organizationId ?? this.organizationId;
    // valid_from / valid_until ride the projection so the ADR-0091 D2
    // validity filter below sees them — expired holders stop receiving
    // position-recipient shares at resolution time, fail-closed.
    // [#29503] Read to completion, and a failed read throws (nothing is cached
    // for it): answering the membership-role limb alone was a shrunk holder set
    // that looked complete. A stack with no `sys_user_position` has no
    // assignment holders, and the union source below still applies.
    const rows = await readMembershipToCompletion(this.engine, {
      object: 'sys_user_position',
      where: positionAssignmentPredicate(positionName, scopeOrg),
      fields: ASSIGNMENT_FIELDS,
      subject: `the assignments of position '${positionName}'${scopeOrg ? ` in organization '${scopeOrg}'` : ''}`,
    });
    const nowMs = Date.now();
    for (const r of (rows ?? []) as any[]) {
      if (!isGrantActive(r, nowMs)) continue;
      const uid = String(r.user_id ?? '');
      if (uid) users.add(uid);
    }

    // 2) better-auth membership string (transition window, ADR-0057 D4).
    for (const uid of await this.teamGraph.expandRoleUsers(positionName, scopeOrg ?? undefined)) {
      users.add(uid);
    }

    const result = Array.from(users);
    this.cache.expand!.set(key, result);
    return result;
  }

  /**
   * Does `userId` hold `positionName`? The user-scoped twin of
   * {@link expandPositionUsers}: the same two sources, the same organization
   * scope and the same ADR-0091 D2 validity filter, each narrowed to one user,
   * so the answer is `expandPositionUsers(positionName, organizationId)
   * .includes(userId)` — pinned in `position-graph.test.ts` — read in two
   * indexed lookups instead of the position's whole holder list.
   *
   * Exists for the recipient-membership recompute
   * (`recipient-membership-recompute.ts`), which re-evaluates a position rule
   * for the ONE user whose assignment was written. That runs on the write path,
   * once per written row, so a full expansion there would make a bulk
   * assignment import quadratic in the position's holder count.
   *
   * Uncached on purpose: the answer is wanted right after a write that may
   * have changed it. [#29503] A failed assignment read refuses, as the
   * expansion's does; only a stack with no `sys_user_position` falls through
   * to the transition source.
   */
  async holdsPosition(userId: string, positionName: string, organizationId?: string): Promise<boolean> {
    if (!userId || !positionName) return false;
    const scopeOrg = organizationId ?? this.organizationId;
    // [#29503] Every one of the user's assignment rows for the position, read to
    // completion, so an active row past an arbitrary bound of lapsed ones still
    // counts; a failed read refuses (a `false` here made the per-user recompute
    // revoke the holder's grants on an outage). A stack with no
    // `sys_user_position` falls through to the transition source below.
    const rows = await readMembershipToCompletion(this.engine, {
      object: 'sys_user_position',
      where: { ...positionAssignmentPredicate(positionName, scopeOrg), user_id: userId },
      fields: ASSIGNMENT_FIELDS,
      subject: `whether user '${userId}' holds position '${positionName}'${scopeOrg ? ` in organization '${scopeOrg}'` : ''}`,
      pageRows: HOLDER_CHECK_PAGE_ROWS,
      kind: 'check',
    });
    const nowMs = Date.now();
    for (const r of (rows ?? []) as any[]) {
      if (String(r.user_id ?? '') === userId && isGrantActive(r, nowMs)) return true;
    }
    return holdsRole(this.engine, positionName, userId, scopeOrg);
  }

  /**
   * [#46325] {@link holdsPosition} for several positions, in one read of each
   * source however many there are, both asked at the same time. A failed read
   * of the assignments refuses for every position, and a failed read of the
   * roles for every one no assignment gives, which is where
   * {@link holdsPosition} refuses.
   */
  async positionsHeld(userId: string, positionNames: readonly string[], organizationId?: string): Promise<HeldBy> {
    if (!userId || positionNames.length === 0) return () => false;
    const scopeOrg = organizationId ?? this.organizationId;
    const [assignments, roles] = await Promise.allSettled([
      readMembershipToCompletion(this.engine, {
        object: 'sys_user_position',
        where: { ...positionAssignmentPredicate({ $in: [...positionNames] }, scopeOrg), user_id: userId },
        fields: [...ASSIGNMENT_FIELDS, 'position'],
        subject: `which of ${positionNames.length} positions user '${userId}' holds${scopeOrg ? ` in organization '${scopeOrg}'` : ''}`,
        pageRows: HOLDER_CHECK_PAGE_ROWS,
        kind: 'check',
      }),
      rolesHeldBy(this.engine, userId, scopeOrg),
    ]);
    if (assignments.status === 'rejected') throw assignments.reason;
    const nowMs = Date.now();
    const assigned = new Set(((assignments.value ?? []) as any[])
      .filter((r) => String(r.user_id ?? '') === userId && isGrantActive(r, nowMs))
      .map((r) => String(r.position ?? '')));
    return (positionName) => {
      if (assigned.has(positionName)) return true;
      if (roles.status === 'rejected') throw roles.reason;
      return roles.value(positionName);
    };
  }
}

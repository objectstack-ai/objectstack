// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * HierarchyScopeResolver — the platform's own implementation of the pluggable
 * hierarchy-scope contract (ADR-0057), used wherever no distribution registers
 * one of its own (`hierarchy-wiring.ts`). It resolves the Dataverse-style "see
 * records by where you sit in the org" depths:
 *
 *   - `unit`            → records owned by the people of a business unit
 *   - `unit_and_below`  → the people of that unit and of every unit below it (BFS)
 *   - `own_and_reports` → the caller + everyone below them on the manager chain
 *
 * [ADR-0057 D1, ADR-0090 Addendum — which unit] **A post's depth applies in the
 * unit the post is anchored to** (`sys_user_position.business_unit_id`); a post
 * without a unit applies in the caller's own units, the ones they are a member
 * of (`sys_business_unit_member`). A post and a membership count within their
 * dates, a membership also for whose records are the unit's, and a unit with
 * `active: false` gives its own people nothing (`row-rules.ts`).
 * `own_and_reports` follows the manager chain and names no unit. The platform
 * states a caller's posts as the legs of the depth
 * (`HierarchyScopeContext.depthLegs`, one per depth), and the owner set is the
 * caller plus the union of the legs: `depth-legs.ts` reads them,
 * {@link HierarchyScopeResolver#computePlanOwnerIds} answers them, and
 * `appliesDepthLegs` tells the platform that this resolver does.
 *
 * The walk is composed here, read by read, and not pushed down to the store: the
 * engine's `find` follows a relation in a condition for a fixed number of hops
 * and has none for "every unit below" or "everyone below on the manager chain",
 * and which rows count is decided on the rows, not by the store's comparison.
 *
 * A call WITHOUT legs is answered by its `scope` alone, over the caller's
 * currently-valid anchors together, or their membership when they hold none
 * ({@link HierarchyScopeResolver#myBusinessUnits}): the ceiling of a principal
 * that acts for a person is asked that way.
 *
 * SharingService asks it and OR-s the result with explicit shares. Implements
 * the `IHierarchyScopeResolver` contract (`@objectstack/spec/contracts`).
 */

import type {
  HierarchyScope,
  HierarchyScopeContext,
  IHierarchyScopeResolver,
} from '@objectstack/spec/contracts';
import { OwnerScopeCache, type OwnerScopeCacheOptions } from './cache.js';
import { depthPlanKey, planDepthLegs, type DepthPlan } from './depth-legs.js';
import { isObjectAbsent, MEMBERSHIP_OBJECT, orgMembershipsOf, provablyOutsideOrg } from './org-membership.js';
import {
  MEMBERSHIP_WITHIN_DATES,
  OWNER_MEMBERSHIP,
  POST_WITHIN_DATES,
  UNIT_FROM_ABOVE,
  UNIT_SWITCHED_ON,
  type RowRule,
} from './row-rules.js';

export type { HierarchyScope, HierarchyScopeContext, IHierarchyScopeResolver };
export { OwnerScopeCache, type OwnerScopeCacheOptions };

/** Minimal engine surface the resolver needs (ObjectQL `find`). */
export interface ResolverEngine {
  find(object: string, query?: Record<string, unknown>): Promise<unknown[]>;
}

/** Structured record emitted when a resolve is refused for want of an org. */
export interface HierarchyFailClosedEvent {
  reason: 'missing-authoritative-organization';
  userId: string;
  scope: HierarchyScope;
  /**
   * What the caller actually supplied, for diagnosing the producer. `posture` is
   * part of the verdict, not context: the SAME null organization is legitimate
   * under `single` and a refusal under `isolated`, so a diagnostic
   * that omitted it would not say why this call was refused (#6139).
   */
  supplied: { organizationId: unknown; posture: unknown; tenantId: unknown };
}

/** Emitted when a leg cannot be read, so it answers nobody. */
export interface UnreadDepthLegEvent {
  /** The unknown scope, or the part that could not be read. Names no person and no unit. */
  what: string;
}

/** Emitted when the rows of a hierarchy object could not all be read, so an answer holds fewer people. */
export interface IncompleteReadEvent {
  object: string;
  /** `failed`: the read threw. `cut`: it reached {@link READ_LIMIT}, and rows beyond it were not read. */
  why: 'failed' | 'cut';
  /** The message of the error, for a read that failed. */
  error?: string;
}

/**
 * The tenant constraint the owner-set walk runs under — the resolved form of
 * (`organizationId`, `posture`) read TOGETHER, as the contract requires.
 *
 * Modelled as a discriminated union rather than `string | null` on purpose. "Run
 * the walk with no organization predicate" is a legitimate state again under
 * ADR-0105 D1 `single` (#6139), but it must never be reachable by
 * FORGETTING a value — which is exactly how the escalation of #5852 happened
 * (`org == null` silently meant "omit every predicate"). Here it takes an
 * explicit `{ kind: 'single' }` token that only {@link tenantScope} can mint,
 * and only after it has seen the posture.
 */
type TenantScope =
  | { readonly kind: 'org'; readonly org: string }
  | { readonly kind: 'single' };

export interface HierarchyScopeResolverOptions {
  /**
   * Owner-id cache. Pass an {@link OwnerScopeCache} to share one across
   * resolvers, pass options to build a private one with a custom TTL, or pass
   * `false` to disable caching entirely (every resolve walks the tree). Default:
   * a private cache with the default 60s TTL.
   */
  cache?: OwnerScopeCache | OwnerScopeCacheOptions | false;
  /**
   * Injectable clock (epoch ms) used to evaluate the dates of a post
   * (`sys_user_position.valid_from` / `valid_until`) and of a membership
   * (`sys_business_unit_member.effective_from` / `effective_to`) when anchoring
   * `unit` / `unit_and_below`. Default `Date.now`. Provided for deterministic
   * tests.
   */
  now?: () => number;
  /**
   * Sink for the fail-closed diagnostic (see {@link HierarchyScopeResolver#resolveOwnerIds}).
   * Default: one `console.warn` per distinct (user, scope) — deduped because a
   * producer that never supplies the org would otherwise log on EVERY read.
   * The plugin wires this to the kernel logger (`hierarchy-wiring.ts`).
   */
  onFailClosed?: (event: HierarchyFailClosedEvent) => void;
  /**
   * Sink for the one line that says a leg could not be read and added nobody.
   * Called at most once per resolver (one per boot). Default: one
   * `console.warn`. The plugin wires this to the kernel logger (`hierarchy-wiring.ts`).
   */
  onUnreadDepthLeg?: (event: UnreadDepthLegEvent) => void;
  /**
   * Sink for a hierarchy read that failed or was cut. Called at most once per
   * resolver for each of the two. Default: one `console.warn`. The plugin wires
   * this to the kernel logger (`hierarchy-wiring.ts`).
   */
  onIncompleteRead?: (event: IncompleteReadEvent) => void;
}

const SYSTEM_CTX = { isSystem: true } as const;
/** Rows one hierarchy read takes. */
const READ_LIMIT = 10_000;
const MAX_DEPTH = 20; // org-tree depth bound (cycle-safe)
/** Bound on the fail-closed dedupe set, so a hostile caller cannot grow it without limit. */
const MAX_WARNED_KEYS = 1000;

export class HierarchyScopeResolver implements IHierarchyScopeResolver {
  /** This resolver applies `HierarchyScopeContext.depthLegs` as the contract describes. */
  readonly appliesDepthLegs = true;
  private readonly cache?: OwnerScopeCache;
  private readonly now: () => number;
  private readonly onFailClosed: (event: HierarchyFailClosedEvent) => void;
  private readonly onUnreadDepthLeg: (event: UnreadDepthLegEvent) => void;
  private readonly onIncompleteRead: (event: IncompleteReadEvent) => void;
  /** How many hierarchy reads have failed. An answer during which it moved is not cached. */
  private failedReads = 0;
  /** What {@link sayOnce} has said. */
  private readonly said = new Set<string>();
  /** (user, scope) pairs already reported as fail-closed — keeps the diagnostic to one line per caller. */
  private readonly warned = new Set<string>();

  constructor(private readonly engine: ResolverEngine, options: HierarchyScopeResolverOptions = {}) {
    const c = options.cache;
    this.cache =
      c === false ? undefined : c instanceof OwnerScopeCache ? c : new OwnerScopeCache(c);
    this.now = options.now ?? Date.now;
    this.onFailClosed = options.onFailClosed ?? defaultFailClosedSink;
    this.onUnreadDepthLeg = options.onUnreadDepthLeg ?? ((event) => console.warn(unreadDepthLegNotice(event)));
    this.onIncompleteRead = options.onIncompleteRead ?? ((event) => console.warn(incompleteReadNotice(event)));
  }

  /**
   * Owner ids whose records the caller may see under `scope` (always includes
   * the caller).
   *
   * [ADR-0090 Addendum — the legs] With `context.depthLegs` the answer is the
   * caller plus the union of the legs, and `scope`, the widest of them, decides
   * nothing further. Without it, `scope` alone decides (file header). Everything
   * below about the organization holds for both.
   *
   * [#5858 / #6139 — the two fields are read TOGETHER]
   * `HierarchyScopeContext.organizationId` is the AUTHORITATIVE tenancy field
   * and `posture` is the fact that says what a `null` one MEANS (spec
   * `contracts/sharing-service.ts`). Neither alone
   * carries the verdict:
   *
   *   - org supplied (any posture)   → walk, with `organization_id = org` woven
   *                                    into every hierarchy lookup;
   *   - org `null` + `single`        → WALK. That posture has no organization
   *                                    dimension at all, so `null` names the one
   *                                    implicit tenant; there is no predicate to
   *                                    weave and nothing to fail closed about;
   *   - org `null` + `isolated` (or any posture that is not literally
   *     `single`, including one a JS producer left undefined) → REFUSE: return
   *     OWNER-ONLY and never walk. "No org" is not "every org".
   *
   * WHY the refusal half exists. The predicate-weaving below is what keeps the
   * owner set inside one tenant. The old code treated a missing org as
   * "single-tenant, omit every predicate" — with no posture to check, that was
   * the ONLY reading available — which silently turned the widening walk loose
   * across ALL organizations: `withOrg()` added nothing, the seed screen passed
   * cross-tenant BUs straight through, and the `unit_and_below` BFS descended
   * into other tenants' org charts. Measured as a real cross-organization
   * privilege escalation in #5852: under the `group` posture a caller
   * could POST a share onto a SIBLING ORGANIZATION's record and get 201.
   *
   * WHY the walk half exists. Refusing every `null` org (this resolver's shape
   * before #6139) is not the conservative choice it looks like — it
   * retires hierarchy scoping for every org-less deployment.
   * Maintainer ruling, 2026-08-07: DEPTH must keep working on
   * single-posture deployments, so the CONTRACT changed rather than the product
   * being degraded.
   *
   * ⛔ Reading `tenantId` when `organizationId` is absent is NOT an accepted
   * repair for the walled case. The contract names it a deprecated alias and
   * states a resolver "MUST NOT depend on it alone, and MUST NOT treat it as a
   * substitute for a `null` organizationId" — it is the generic driver-layer
   * tenancy knob and a database-per-tenant kernel legitimately puts an
   * *environment* id there, so consuming it as an org would re-introduce the
   * same ambiguity one layer down.
   *
   * ⛔ An unresolvable posture is NOT evidence of `single`. Only the literal
   * `single` opens the walk; anything else refuses. This mirrors the producer's
   * own derivation (`SharingService.effectiveTenancyPosture` answers `isolated`
   * when the tenancy probe is absent or unreadable), so the two ends cannot
   * disagree about a deployment whose configuration is already suspect.
   */
  async resolveOwnerIds(context: HierarchyScopeContext, scope: HierarchyScope): Promise<string[]> {
    const me = String(context.userId ?? '');
    if (!me) return [];

    // Fail closed BEFORE the cache: the refusal path stays independent of cache
    // state, so no cached entry can ever hand back a set built without a tenant.
    const tenant = tenantScope(context);
    if (tenant === null) {
      this.reportFailClosed(me, scope, context);
      return [me];
    }

    // Present is `!== undefined`: a `depthLegs` that is there and unreadable
    // answers the caller alone, it is not a call without legs.
    const plan = context.depthLegs === undefined
      ? null
      : planDepthLegs(context.depthLegs, (what) => this.sayOnce('onUnreadDepthLeg', () => this.onUnreadDepthLeg({ what })));

    // Cache key is scoped by tenant so the same user under different tenant
    // constraints never shares an owner set, and by the legs (or the scope,
    // without them) so the same user never shares one between two depths. A
    // cache hit returns a fresh COPY (see OwnerScopeCache).
    const key = OwnerScopeCache.key(tenantCacheKey(tenant), plan ? depthPlanKey(plan) : scope, me);
    const cached = this.cache?.get(key);
    if (cached) return cached;
    const drops = this.cache?.drops; // before the first read: see OwnerScopeCache#set
    const failedBefore = this.failedReads;

    // The tenant constraint woven into every BU/position lookup below — a real
    // org id under every walled posture, so the owner set is built ONLY from
    // that tenant's units/positions/members (belt-and-braces tenant isolation —
    // see computeOwnerIds).
    const ids = plan
      ? await this.computePlanOwnerIds(me, plan, tenant)
      : await this.computeOwnerIds(me, scope, tenant);
    // An answer without the rows of a failed read is given once, not for the
    // lifetime of an entry.
    if (this.failedReads === failedBefore) this.cache?.set(key, ids, drops);
    return ids;
  }

  /** Call the sink the first time `what` is to be said. Never changes the answer. */
  private sayOnce(what: 'onUnreadDepthLeg' | 'failed' | 'cut', call: () => void): void {
    if (this.said.has(what)) return;
    this.said.add(what); // before the call: a sink that throws is not asked again
    try {
      call();
    } catch {
      /* a broken log sink must never change an authorization outcome */
    }
  }

  /** Emit the fail-closed diagnostic at most once per (user, scope). */
  private reportFailClosed(me: string, scope: HierarchyScope, context: HierarchyScopeContext): void {
    const k = `${me}\u0000${scope}`;
    if (this.warned.has(k)) return;
    if (this.warned.size >= MAX_WARNED_KEYS) this.warned.clear();
    this.warned.add(k);
    try {
      this.onFailClosed({
        reason: 'missing-authoritative-organization',
        userId: me,
        scope,
        supplied: {
          organizationId: context.organizationId,
          posture: (context as { posture?: unknown }).posture,
          tenantId: (context as { tenantId?: unknown }).tenantId,
        },
      });
    } catch {
      /* a broken log sink must never change an authorization outcome */
    }
  }

  /**
   * Invalidate cached owner sets. Call when the hierarchy (business-unit tree /
   * membership), the position-assignment BU anchors (`sys_user_position`), the
   * reporting chain (`sys_user.manager_id`), or ORGANIZATION MEMBERSHIP
   * (`sys_member` — the evidence `own_and_reports` is screened by) change —
   * `hierarchy-wiring.ts` wires this to writes on
   * `sys_business_unit`, `sys_business_unit_member`, `sys_user_position`,
   * `sys_user`, and `sys_member`. Coarse by design: one structural write
   * can shift many users' visible sets, and computing the exact affected set is
   * itself a traversal, so we drop the lot (writes are rare, reads hot).
   */
  invalidate(): void {
    this.cache?.invalidateAll();
  }

  /** Cache observability (hit/miss/size); undefined when caching is disabled. */
  cacheStats(): { hits: number; misses: number; size: number } | undefined {
    return this.cache?.stats();
  }

  /**
   * The uncached resolve of a depth stated in legs: the caller plus the union of
   * the plan's parts, under the same tenant constraint as {@link computeOwnerIds}
   * (whose isolation notes hold here line for line).
   *
   * Named units count only while they are a LIVE anchor of the caller in this
   * organization ({@link anchoredBusinessUnits}); the list says which depth
   * applies where, the assignment says that it applies at all. The caller's own
   * units are their current membership, whether or not they hold an anchor.
   *
   * However many legs, the reads are one per kind: anchors (when a unit is
   * named), membership (when own units are asked), ONE screen ({@link seedUnits})
   * over the union of units, ONE subtree walk over the `unit_and_below` seeds and
   * ONE member read. The manager chain is walked only when it is asked for.
   */
  private async computePlanOwnerIds(me: string, plan: DepthPlan, tenant: TenantScope): Promise<string[]> {
    const namesUnits = plan.unit.length > 0 || plan.unitAndBelow.length > 0;
    const live = new Set(namesUnits ? await this.anchoredBusinessUnits(me, tenant) : []);
    const own = plan.ownUnits ? await this.membershipBusinessUnits(me) : [];
    const flat = plan.unit.filter((id) => live.has(id));
    const roots = plan.unitAndBelow.filter((id) => live.has(id));
    (plan.ownUnits === 'unit' ? flat : roots).push(...own);

    const seedable = new Set(await this.seedUnits(uniq([...flat, ...roots]), tenant));
    const seeds = uniq(roots).filter((id) => seedable.has(id));
    const below = seeds.length > 0 ? await this.subtree(seeds, tenant) : [];
    const members = await this.membersOf(uniq([...flat.filter((id) => seedable.has(id)), ...below]));
    const reports = plan.reports ? await this.subordinates(me, tenant) : [];
    return uniq([me, ...members, ...reports]);
  }

  /**
   * The uncached resolve of a call without legs — walks the tree / chain,
   * tenant-scoped by `org`.
   *
   * [Tenant isolation — belt-and-braces] Every hierarchy lookup that CAN be
   * tenant-scoped is: `sys_user_position` and `sys_business_unit` both carry an
   * `organization_id`, so the anchor set (positions), the seed-unit org check
   * ({@link seedUnits}), and the subtree BFS are all constrained to `org`. That
   * makes the resulting OWNER SET itself tenant-correct instead of outsourcing
   * isolation to the caller's Layer-0 filter (which is inert for an object with
   * no org column — the exact conditional-leak this closes).
   *
   * Two link tables have NO `organization_id` column, and each is handled on its
   * own terms:
   *   - `sys_business_unit_member` (member ↔ BU): a membership row's tenancy is
   *     carried by the BU it points at. We never trust a raw membership BU — the
   *     seeds are first passed through {@link seedUnits} (an org-scoped
   *     `sys_business_unit` lookup) and {@link membersOf} is only ever asked for
   *     members of units already proven to be in `org`, so cross-tenant BUs (and
   *     hence their members) can never enter the set.
   *   - `sys_user` (manager chain, `own_and_reports`): `sys_user` is a GLOBAL
   *     identity table with no org column, so there is no predicate to weave
   *     INTO the chain query itself. It does NOT follow that the chain is
   *     un-tenantable, and this file used to say it did ("the owner set is
   *     `[me, ...reports]` by identity"). The org-membership fact lives one
   *     table over, in `sys_member`, so the walk instead SCREENS each BFS
   *     frontier against the caller's tenant — see {@link subordinates}. That
   *     closes that gap: one cross-organization `manager_id` row used to put
   *     another tenant's users into the owner set, with Layer-0 inert for the
   *     org-column-less objects `tenant-scope-gate.ts` names.
   *
   * `tenant` is a resolved {@link TenantScope} by construction —
   * {@link resolveOwnerIds} fails closed before reaching here, so the only way
   * to arrive with no organization predicate is the explicit `single` token,
   * which means the deployment HAS no organization dimension. There is no
   * "org was forgotten" state left to fall into (#5852 / #6139).
   */
  private async computeOwnerIds(me: string, scope: HierarchyScope, tenant: TenantScope): Promise<string[]> {
    if (scope === 'own_and_reports') {
      return [me, ...(await this.subordinates(me, tenant))];
    }
    const myUnits = await this.myBusinessUnits(me, tenant);
    // Constrain the SEED units to this tenant before expanding. Anchors already
    // come from org-scoped positions; this additionally screens the membership
    // fallback (whose `sys_business_unit_member` source is org-less) and any
    // anchor whose BU was mis-stamped into another org — so no other-tenant BU
    // is ever expanded into members. A unit that is switched off seeds nothing
    // either, and is not replaced by the membership: what a post applies in was
    // settled above.
    const scopedUnits = await this.seedUnits(myUnits, tenant);
    if (scopedUnits.length === 0) return [me];
    const units = scope === 'unit_and_below' ? await this.subtree(scopedUnits, tenant) : scopedUnits;
    const members = await this.membersOf(units);
    return Array.from(new Set([me, ...members]));
  }

  /**
   * The units a `unit` / `unit_and_below` call WITHOUT legs applies in: the
   * caller's currently-valid anchors (`sys_user_position.business_unit_id`)
   * taken together, or their current `sys_business_unit_member` membership when
   * they hold none. An anchor at a unit that is switched off is an anchor: it
   * gives nothing ({@link seedUnits}), and the membership does not stand in for
   * it.
   *
   * [ADR-0090 Addendum] That is the contract's reading of a call that names no
   * unit (`IHierarchyScopeResolver`). Which unit each post's own depth applies in
   * is what the legs say ({@link computePlanOwnerIds}); a call without them
   * cannot be told apart by post. The anchor sets where a depth applies; it
   * never grants a capability.
   */
  private async myBusinessUnits(userId: string, tenant: TenantScope): Promise<string[]> {
    const anchored = await this.anchoredBusinessUnits(userId, tenant);
    if (anchored.length > 0) return anchored; // prefer the assignment-level anchor
    return this.membershipBusinessUnits(userId); // fall back to membership
  }

  /**
   * Non-null, currently-valid `sys_user_position.business_unit_id` anchors for
   * the caller (UNION across assignments). Validity is enforced fail-closed
   * (ADR-0091 D2): an expired or not-yet-active assignment does NOT anchor — an
   * out-of-window "manager OF 华东" row must not keep granting 华东 depth. Rows
   * with a null anchor name no unit and contribute nothing here. For a call
   * without legs an empty set falls back to membership
   * ({@link myBusinessUnits}); for one with legs it drops every named unit
   * ({@link computePlanOwnerIds}). A window that opens or closes between reads
   * writes nothing, so it is seen when the cached set expires: the cache TTL is
   * the longest it can take (structural writes invalidate explicitly). The dates
   * of a membership are the same ({@link membershipBusinessUnits}).
   */
  private async anchoredBusinessUnits(userId: string, tenant: TenantScope): Promise<string[]> {
    // Tenant-scope the anchor lookup: `sys_user_position.organization_id == org`
    // (no predicate under `single` — that deployment has no org dimension).
    // Beyond keeping other-tenant anchors out of the set, this is load-bearing
    // twice over: an anchor held in a DIFFERENT org is not a live anchor in this
    // one, and it must not suppress this tenant's membership fallback on a call
    // without legs, which would strip the caller's `unit` visibility in `org`.
    return this.findCounting('sys_user_position', withOrg({ user_id: userId }, tenant), 'business_unit_id', POST_WITHIN_DATES);
  }

  /**
   * Business units the caller belongs to now (`sys_business_unit_member.user_id`,
   * within the dates of the membership).
   *
   * `sys_business_unit_member` has NO `organization_id` column (its tenancy is
   * carried by the BU it references), so we cannot weave an org predicate here —
   * the returned BU ids are screened for tenant membership by {@link seedUnits}
   * in both {@link computePlanOwnerIds} and {@link computeOwnerIds} before any
   * expansion.
   */
  private async membershipBusinessUnits(userId: string): Promise<string[]> {
    return this.findCounting('sys_business_unit_member', { user_id: userId }, 'business_unit_id', MEMBERSHIP_WITHIN_DATES);
  }

  /**
   * The units, of the ones the caller is in by a post or a membership, that their
   * depth starts from: the ones that are switched on ({@link UNIT_SWITCHED_ON})
   * and belong to the caller's tenant.
   *
   * The tenant half (`sys_business_unit.organization_id == org`) closes the
   * org-less `sys_business_unit_member` path by proving each candidate BU is in
   * the caller's tenant before its members are ever expanded.
   *
   * Under `single` there is no organization dimension to screen against, so the
   * lookup carries no org predicate and the tenant half degenerates to an
   * EXISTENCE check on the seed ids. That is not a hole: on such a deployment
   * every BU belongs to the one implicit tenant by definition, and there is no
   * second tenant for a cross-tenant BU to come from.
   */
  private async seedUnits(unitIds: string[], tenant: TenantScope): Promise<string[]> {
    if (unitIds.length === 0) return unitIds;
    return this.findCounting('sys_business_unit', withOrg({ id: { $in: unitIds } }, tenant), 'id', UNIT_SWITCHED_ON);
  }

  /**
   * `unitIds` plus every descendant via `parent_business_unit_id` (BFS) that
   * counts from above ({@link UNIT_FROM_ABOVE}), tenant-scoped: under a walled
   * posture descendants are drawn only from `org`'s business units, so the
   * subtree can never cross into another tenant's org chart. (Under `single`
   * there is no other tenant to cross into.)
   */
  private async subtree(unitIds: string[], tenant: TenantScope): Promise<string[]> {
    const all = new Set<string>(unitIds);
    let frontier = [...unitIds];
    for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth++) {
      const kids = await this.findCounting(
        'sys_business_unit', withOrg({ parent_business_unit_id: { $in: frontier } }, tenant), 'id', UNIT_FROM_ABOVE,
      );
      frontier = kids.filter((id) => !all.has(id));
      for (const id of frontier) all.add(id);
    }
    return [...all];
  }

  /**
   * The people whose records are those of a unit in `unitIds`: its members within
   * the dates of their membership ({@link OWNER_MEMBERSHIP}). No org predicate:
   * `sys_business_unit_member` has no org column, and it is never called with a
   * unit that has not already been proven to be in the caller's tenant
   * ({@link seedUnits} / {@link subtree}), so its members are tenant-correct.
   */
  private async membersOf(unitIds: string[]): Promise<string[]> {
    if (unitIds.length === 0) return [];
    return this.findCounting('sys_business_unit_member', { business_unit_id: { $in: unitIds } }, 'user_id', OWNER_MEMBERSHIP);
  }

  /**
   * Everyone below `userId` on the `sys_user.manager_id` chain (BFS, cycle-safe),
   * TENANT-SCREENED.
   *
   * `sys_user` is a global identity table with no `organization_id` column, so
   * the chain query itself carries no org predicate — but the org-membership
   * fact it lacks lives in `sys_member`, and {@link screenToTenant} applies it to
   * every BFS frontier before that frontier is added to the owner set OR walked
   * further. Screening the frontier (rather than filtering the final set) is
   * load-bearing: it stops the walk from DESCENDING THROUGH another tenant's
   * manager into their org chart, which a post-hoc filter would not.
   *
   * The screen is the read-side half of the same rule the write-side gate
   * enforces (`manager-chain-org-gate.ts`), and it is the half that covers what
   * a write-side constraint structurally cannot: `manager_id` rows that predate
   * the gate, and chains that start compliant and are made crossing later by a
   * `sys_member` change that never touches `sys_user` at all.
   *
   * Under `single` there is no organization dimension to screen against and the
   * walk is exactly as before — an org-less deployment keeps its manager chains
   * unchanged.
   */
  private async subordinates(userId: string, tenant: TenantScope): Promise<string[]> {
    const out = new Set<string>();
    const seen = new Set<string>([userId]);
    let frontier = [userId];
    for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth++) {
      const rows = await this.safeFind('sys_user', { manager_id: { $in: frontier } }, ['id']);
      const candidates: string[] = [];
      for (const r of rows) {
        const id = str((r as any).id);
        if (id && !seen.has(id)) { seen.add(id); candidates.push(id); }
      }
      const next = await this.screenToTenant(candidates, tenant);
      for (const id of next) out.add(id);
      frontier = next;
    }
    return [...out];
  }

  /**
   * Drop the users `sys_member` PROVES sit outside the caller's tenant.
   *
   * Deliberately evidence-based, not fail-closed on absence: a user with no
   * membership row at all is kept. The membership reconciler binds a user AFTER
   * the row exists (ADR-0093 D2) and `sys_member.organization_id` is documented
   * as null in single-org mode, so refusing on an empty membership set would
   * retire `own_and_reports` on deployments it works on today instead of
   * constraining it — an outage, not a constraint. The primary wall stays
   * Layer-0.
   *
   * A membership read that fails keeps nobody, like every other read here.
   */
  private async screenToTenant(userIds: string[], tenant: TenantScope): Promise<string[]> {
    if (tenant.kind === 'single' || userIds.length === 0) return userIds;
    let memberships: Map<string, Set<string>>;
    try {
      memberships = await orgMembershipsOf(this.engine, userIds);
    } catch (error) {
      this.noteFailedRead(MEMBERSHIP_OBJECT, error);
      return [];
    }
    const none: ReadonlySet<string> = new Set<string>();
    return userIds.filter((id) => !provablyOutsideOrg(memberships.get(id) ?? none, tenant.org));
  }

  /**
   * The distinct `field` of the rows `rule` counts now, in one read. No rows when
   * the read fails. The store is asked for the rows the rule can count, so a row
   * that is out of its dates takes no place under the limit of {@link safeFind}.
   */
  private async findCounting(object: string, where: Record<string, unknown>, field: string, rule: RowRule): Promise<string[]> {
    const nowMs = this.now();
    const counting = rule.where(nowMs);
    const asked = counting.length > 0 ? { ...where, $and: counting } : where;
    const rows = (await this.safeFind(object, asked, [field, ...rule.fields])) as Record<string, unknown>[];
    return uniq(rows.filter((row) => rule.counts(row, nowMs)).map((row) => str(row[field])));
  }

  private async safeFind(object: string, where: Record<string, unknown>, fields: string[]): Promise<unknown[]> {
    try {
      const found = await this.engine.find(object, { where, fields, limit: READ_LIMIT, context: SYSTEM_CTX });
      const rows = Array.isArray(found) ? found : [];
      if (rows.length >= READ_LIMIT) this.sayOnce('cut', () => this.onIncompleteRead({ object, why: 'cut' }));
      return rows;
    } catch (error) {
      this.noteFailedRead(object, error);
      return [];
    }
  }

  /** Count and say a read that failed. An object this deployment does not have has no rows: that is an answer. */
  private noteFailedRead(object: string, error: unknown): void {
    if (isObjectAbsent(error, object)) return;
    this.failedReads++;
    this.sayOnce('failed', () => this.onIncompleteRead({ object, why: 'failed', error: (error as Error)?.message ?? String(error) }));
  }
}

function str(v: unknown): string { return v == null ? '' : String(v); }
function uniq(xs: string[]): string[] { return Array.from(new Set(xs.filter(Boolean))); }

/**
 * The caller's active organization, read from the ONE authoritative field.
 *
 * `organizationId` only — by contract (`HierarchyScopeContext`,
 * #5858). Returns `null` for every "not stated" spelling: `null`,
 * `undefined`, and blank/whitespace strings (a blank would otherwise become the
 * predicate `organization_id: ''`, which matches nothing and reads as a working
 * tenant filter while silently denying everything).
 *
 * ⛔ Deliberately does NOT consult `tenantId`. That is the deprecated alias, and
 * `organizationId ?? tenantId` is the lenient-consumer pattern this repo
 * rejects: it would let a producer keep the contract ambiguous forever, and it
 * would read a driver-layer *environment* id as an organization. The contract
 * spells this out — falling back to `tenantId` "is not fail-closed either".
 */
function authoritativeOrg(context: HierarchyScopeContext): string | null {
  const raw = context.organizationId;
  if (raw == null) return null;
  const s = String(raw).trim();
  return s === '' ? null : s;
}

/**
 * The verdict: which tenant constraint this call runs under, or `null` for
 * REFUSE. The whole posture gate lives here (#6139) — one function,
 * so the two fields cannot be read apart anywhere else in this file.
 *
 *   org supplied              → `{ kind: 'org' }`, predicate woven everywhere
 *   no org + `single`         → `{ kind: 'single' }`, no organization dimension
 *   no org + anything else    → `null` (refuse; see resolveOwnerIds' doc)
 *
 * The `single` arm is keyed on the LITERAL value, deliberately: an absent,
 * misspelled or unrecognised posture is not evidence of `single`, and reading it
 * as such would restore the widening on exactly the deployments whose
 * configuration is already suspect. The contract puts the same rule on the
 * producer ("a producer that cannot resolve the posture MUST report the
 * strictest WALLED posture").
 */
function tenantScope(context: HierarchyScopeContext): TenantScope | null {
  const org = authoritativeOrg(context);
  if (org !== null) return { kind: 'org', org };
  return (context as { posture?: unknown }).posture === 'single' ? { kind: 'single' } : null;
}

/**
 * The tenant component of the cache key. A `single`-posture resolve has no org
 * id to key on, so it uses a sentinel containing `OwnerScopeCache`'s component
 * SEPARATOR — a character no organization id can contain without breaking the
 * key format itself — which keeps it disjoint from every real org id. Sharing a
 * key between the two would let an org-less owner set be served to a caller
 * inside a walled organization.
 */
function tenantCacheKey(tenant: TenantScope): string {
  return tenant.kind === 'single' ? '\u0000single-posture' : tenant.org;
}

/**
 * Default fail-closed diagnostic. Loud enough to find in a log search, and it
 * names the producer field that was missing so the fix lands upstream rather
 * than as a tolerant read here. It also echoes the posture, because that is what
 * makes this call a refusal — the same `null` org under `single` resolves.
 */
function defaultFailClosedSink(event: HierarchyFailClosedEvent): void {
  console.warn(
    `[sharing] hierarchy scope '${event.scope}' FAILED CLOSED for user ${event.userId}: ` +
      `HierarchyScopeContext.organizationId is absent (the authoritative tenancy field) under ` +
      `posture=${JSON.stringify(event.supplied.posture)}, which is not 'single'. ` +
      `Returning owner-only — "no org" is not "every org". ` +
      `Supplied: organizationId=${JSON.stringify(event.supplied.organizationId)}, ` +
      `tenantId=${JSON.stringify(event.supplied.tenantId)} (deprecated alias, NOT used). ` +
      `Fix the producer to supply the caller's active organization (or, on a genuinely ` +
      `org-less deployment, to report posture 'single').`,
  );
}

/** The one line {@link HierarchyScopeResolverOptions.onUnreadDepthLeg} is for, shared with the plugin's sink. */
export function unreadDepthLegNotice({ what }: UnreadDepthLegEvent): string {
  return `[sharing] a part of a record depth was not applied: ${what} could not be read, so it ` +
    'adds nobody and people may see fewer records than their permission sets say. The other parts of the depth are ' +
    'applied. Logged once per boot.';
}

/** The line {@link HierarchyScopeResolverOptions.onIncompleteRead} is for, shared with the plugin's sink. */
export function incompleteReadNotice({ object, why, error }: IncompleteReadEvent): string {
  return why === 'cut'
    ? `[sharing] a record depth covers more than ${READ_LIMIT} rows of ${object}: the rows beyond them are not read, so ` +
      'a person may see fewer records than their permission sets say. Logged once per boot.'
    : `[sharing] a record depth was answered without the rows of ${object}, which could not be read (${error}): the ` +
      'person may see fewer records than their permission sets say. The answer is not kept, the next request reads ' +
      'again. Logged once per boot.';
}

/**
 * Add the tenant predicate `organization_id == org` to a `where` — under every
 * WALLED posture. Under `single` the deployment has no organization dimension,
 * so the `where` is returned unchanged; that state is reachable only through the
 * explicit token {@link tenantScope} mints after reading the posture, never by a
 * forgotten value (#5852 / #6139).
 */
function withOrg(where: Record<string, unknown>, tenant: TenantScope): Record<string, unknown> {
  return tenant.kind === 'single' ? { ...where } : { ...where, organization_id: tenant.org };
}

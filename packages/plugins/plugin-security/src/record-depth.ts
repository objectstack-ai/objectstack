// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1, ADR-0090 Addendum] A person's record depth (the object grants'
 * `readScope` and `writeScope`), as ONE value: the widest scope their posts
 * bring, and the legs of a `unit` / `unit_and_below` depth ({@link RecordDepth}).
 *
 * ## The rule
 *
 * A post is one held (position, unit) pair: a `sys_user_position` assignment
 * with the unit it is anchored to (`business_unit_id`), or without one. The
 * direct permission set grants are one post, the `everyone` baseline one, each
 * membership role one, all without a unit.
 *
 *  1. A post's depth is the widest its own permission sets declare. The sets of
 *     one post combine; the sets of two posts do not.
 *  2. A post's write depth counts when its sets, together with the direct
 *     grants and the `everyone` baseline, grant a write on the object
 *     ({@link postGrantsWrite}). Another position's post and a membership role
 *     do not add their write grant. The depth itself stays the post's own. A
 *     read depth has no such condition: a set that declares a `readScope` and
 *     grants no read brings it, and the read grant may come from any post.
 *  3. The depths of the posts add up. A `unit` / `unit_and_below` depth applies
 *     in the post's unit, and in the person's own units for a post without one.
 *     `own_and_reports` follows the manager chain and is a leg of its own, so
 *     another post's unit depth does not cover it. `org` depth, View All and
 *     Modify All are organization-wide and cover everything.
 *  4. `company` goes by a record's company instead of its owner, so it is a
 *     part of its own beside all of these ({@link RecordDepth.companies},
 *     `company-depth.ts`). It counts for the companies the post that declares
 *     it covers, and on a write under the condition of 2.
 *
 * Permission bits are otherwise not read here: they combine across every set
 * the person holds, whatever the post.
 *
 * ## An assignment that has ended
 *
 * A flow run that waited keeps the permission sets its context was stored with.
 * A set the context ADDRESSES came from the person's grants, and it brings a
 * depth through the posts the person holds when the run goes on: the run's
 * stored posts are dropped then (`resumed-run-posts.ts`,
 * `@objectstack/service-automation`) and read again here, once, afresh, each
 * time the run goes on. A set whose
 * assignment has ended is held through no post: it brings no depth, of any
 * width, and no write grant to another post. The permission bits of the run's
 * sets are not read again. A context that carries set NAMES
 * and no addresses does not say which of them the person's grants brought, so a
 * set the read does not explain counts as given by name, a post without a unit.
 *
 * ## One value, every asker
 *
 * Every place that hands plugin-sharing a depth (the CRUD middleware's step
 * 2.6 stamps, the read filter, the write gates, share management, the
 * explainer) takes it from {@link resolveRecordDepth}, and the pre-upgrade
 * report from {@link recordDepthOver} and {@link depthByPost}, the answer
 * before the posts are added up, so none of them restates the rule.
 */

import {
  catalogEntryAddress,
  permissionSetAddressKey,
  resolveUserAuthzGrants,
} from '@objectstack/core';
import { EVERYONE_POSITION } from '@objectstack/spec';
import type { HierarchyDepthLeg, RecordDepth } from '@objectstack/spec/contracts';
import type { PermissionSetAddress } from '@objectstack/spec/kernel';
import type { PermissionSet, ObjectAccessScope } from '@objectstack/spec/security';
import type { CompanyDepthAsker, CompanyDepthReach } from './company-depth.js';
import type { PermissionEvaluator } from './permission-evaluator.js';

type UnitDepth = 'unit' | 'unit_and_below';

/** One held (position, unit) pair, as a permission-set address states it. */
export type HeldPost = NonNullable<PermissionSetAddress['posts']>[number];

/** One permission set a person holds, and the posts they hold it through. */
export interface PermissionSetHolding {
  readonly set: PermissionSet;
  readonly posts: readonly HeldPost[];
}

/** What the rule asks of the permission evaluator. */
type DepthEvaluator = Pick<PermissionEvaluator, 'getEffectiveScope' | 'getDeclaredScope' | 'declaresCompanyDepth' | 'statesWriteGrant'>;

/** The depth of a principal whose holdings could not be read: their own records. */
const OWN_RECORDS: RecordDepth = Object.freeze({ scope: 'own' });

/** The post of a set no address explains: one post without a unit, the direct grants' own. */
const UNSTATED_POST: HeldPost = Object.freeze({ position: null, unit: null });

const isUnitDepth = (scope: unknown): scope is UnitDepth => scope === 'unit' || scope === 'unit_and_below';

/**
 * The writes whose row gate reads the write depth. plugin-sharing judges a
 * write of a live row by its class (`rlsOperationForVerb`): an `update` and a
 * `transfer` ask `canEdit`, a `delete` and a permanent `purge` ask `canDelete`,
 * and both compare the row's owner with the write depth. `insert` has no row
 * yet, and `restore` addresses a recycle-bin entry, judged by who deleted it.
 */
export const DEPTH_READING_WRITES = ['update', 'delete', 'transfer', 'purge'] as const;

/** The sets of these posts add their write grant at every post: the direct grants, and what everybody holds. */
const standsAtEveryPost = ({ position }: HeldPost): boolean => position === null || position === EVERYONE_POSITION;

/**
 * Does a post grant a write on `object`, by its own `sets` together with the
 * `standing` ones ({@link standsAtEveryPost})? Modify All grants each of
 * {@link DEPTH_READING_WRITES}, and one of them is enough: the write depth is
 * one value for every write. The read an edit or a delete also needs may come
 * from another post.
 */
function postGrantsWrite(evaluator: DepthEvaluator, object: string, sets: PermissionSet[], standing: PermissionSet[], opts: { isPrivate?: boolean }): boolean {
  return DEPTH_READING_WRITES.some((operation) => evaluator.statesWriteGrant(operation, object, [...sets, ...standing], opts));
}

/** What one post brings on an object: where it is held, the sets held through it, and the depth they bring there. */
export interface PostDepth extends Readonly<HeldPost> {
  readonly sets: PermissionSet[];
  /** `own` for a write depth that does not count (module doc, 2). */
  readonly depth: RecordDepth['scope'];
  /** Does the post bring the `company` depth, beside `depth`? */
  readonly company: boolean;
}

/** The holdings by post: where each is held, and the sets held through it. */
function setsByPost(holdings: readonly PermissionSetHolding[]): Array<Omit<PostDepth, 'depth' | 'company'>> {
  const posts = new Map<string, Omit<PostDepth, 'depth' | 'company'>>();
  for (const { set, posts: held } of holdings) {
    for (const { position, unit } of held) {
      const key = JSON.stringify([position, unit]);
      const post = posts.get(key);
      if (post) post.sets.push(set);
      else posts.set(key, { position, unit, sets: [set] });
    }
  }
  return [...posts.values()];
}

/**
 * The depth each post of `holdings` brings on `object`, post by post (module
 * doc, 1 and 2). Pass everything the person holds: whether a post's write depth
 * counts is read from the direct grants and the `everyone` baseline too.
 */
export function depthByPost(
  evaluator: DepthEvaluator,
  opClass: 'read' | 'write',
  object: string,
  holdings: readonly PermissionSetHolding[],
  opts: { isPrivate?: boolean } = {},
): PostDepth[] {
  const posts = setsByPost(holdings);
  const standing = posts.filter(standsAtEveryPost).flatMap((post) => post.sets);
  return posts.map((post) => {
    const counts = opClass === 'read' || postGrantsWrite(evaluator, object, post.sets, standing, opts);
    return {
      ...post,
      depth: counts ? evaluator.getDeclaredScope(opClass, object, post.sets, opts) ?? 'own' : 'own',
      company: counts && evaluator.declaresCompanyDepth(opClass, object, post.sets, opts),
    };
  });
}

/**
 * What a depth held WITHOUT a unit means: the person's own units, the ones they
 * are a member of. The one place that says so; the legs of every other holding
 * name their units.
 */
function legWithoutUnit(scope: UnitDepth): HierarchyDepthLeg {
  return { scope, units: null };
}

/**
 * The canonical legs: `own_and_reports` where a post brings it, then `held`
 * (each unit's widest unit depth, `null` for the posts without one) as `unit`
 * before `unit_and_below`, named units, sorted, before the leg without one.
 */
function legsOf(reports: boolean, held: ReadonlyMap<string | null, UnitDepth>): HierarchyDepthLeg[] {
  const legs: HierarchyDepthLeg[] = reports ? [{ scope: 'own_and_reports' }] : [];
  for (const scope of ['unit', 'unit_and_below'] as const) {
    const units = [...held].filter(([unit, depth]) => unit !== null && depth === scope).map(([unit]) => unit as string).sort();
    if (units.length > 0) legs.push({ scope, units });
    if (held.get(null) === scope) legs.push(legWithoutUnit(scope));
  }
  return legs;
}

/**
 * The record depth a list of holdings gives on `object`: what its posts bring
 * ({@link depthByPost}), added up (module doc, 3). Legs exist only when the
 * widest scope is a unit depth: `org` covers every part, and `own_and_reports`
 * alone has none.
 *
 * An object no set declares a depth on is answered by the evaluator: `own`, or
 * `org` for an object no set names at all, which the object gate refuses. A
 * person whose posts all declare a depth that does not count reaches their own
 * records.
 *
 * ⛔ Without what `company` adds, which takes reads: {@link resolveRecordDepth}
 * answers with it, and {@link PostDepth.company} says which posts bring it.
 */
export function recordDepthOver(
  evaluator: DepthEvaluator,
  opClass: 'read' | 'write',
  object: string,
  holdings: readonly PermissionSetHolding[],
  opts: { isPrivate?: boolean } = {},
): RecordDepth {
  const all = holdings.map((h) => h.set);
  if (evaluator.getDeclaredScope(opClass, object, all, opts) === undefined) {
    return { scope: evaluator.getEffectiveScope(opClass, object, all, opts) };
  }
  let reports = false;
  const held = new Map<string | null, UnitDepth>();
  for (const { unit, depth } of depthByPost(evaluator, opClass, object, holdings, opts)) {
    if (depth === 'org') return { scope: 'org' };
    if (depth === 'own_and_reports') reports = true;
    if (isUnitDepth(depth) && held.get(unit) !== 'unit_and_below') held.set(unit, depth);
  }
  if (held.size === 0) return { scope: reports ? 'own_and_reports' : 'own' };
  return { scope: [...held.values()].includes('unit_and_below') ? 'unit_and_below' : 'unit', legs: legsOf(reports, held) };
}

/** An address a context carries for one held set, `posts` included where its producer stated them. */
type HeldAddress = Pick<PermissionSetAddress, 'packageId' | 'name' | 'posts'>;

const addressKey = ({ packageId, name }: HeldAddress): string => permissionSetAddressKey(packageId, name);

/** The addresses that state their posts, by set; `undefined` when any does not, or there are none. */
function statedPosts(addresses: unknown): Map<string, readonly HeldPost[]> | undefined {
  if (!Array.isArray(addresses) || addresses.length === 0) return undefined;
  const posts = new Map<string, readonly HeldPost[]>();
  for (const address of addresses as HeldAddress[]) {
    if (!Array.isArray(address?.posts)) return undefined;
    posts.set(addressKey(address), address.posts);
  }
  return posts;
}

/**
 * [ADR-0090 Addendum] `sets` with the posts `addresses` states for each. A set
 * no address explains (a name a caller seeded, a baseline applied by name) is
 * held through a post without a unit, the one the direct grants are.
 *
 * `granted` are the addresses of sets known to come from the person's own
 * grants, where `addresses` was read later than the sets. A set only `granted`
 * names is one the person's grants no longer bring: it is held through no
 * post, so it brings no depth, and no write grant at another post. An address
 * with no package names the set its name resolves to, whichever package holds
 * it by now.
 */
export function holdingsAt(
  sets: readonly PermissionSet[],
  addresses: unknown,
  granted?: unknown,
): PermissionSetHolding[] {
  const stated = statedPosts(addresses) ?? new Map<string, readonly HeldPost[]>();
  const fromGrants = new Set((Array.isArray(granted) ? (granted as HeldAddress[]) : []).map(addressKey));
  return sets.map((set) => {
    const key = addressKey(catalogEntryAddress({ name: set.name, packageId: (set as { _packageId?: string })._packageId }));
    return { set, posts: stated.get(key) ?? (fromGrants.has(key) || fromGrants.has(addressKey({ packageId: null, name: set.name })) ? [] : [UNSTATED_POST]) };
  });
}

/** What {@link resolveRecordDepth} reads of its caller. */
export interface RecordDepthHost {
  /** Required, so that a caller that forgets the `company` depth does not compile. */
  readonly companyDepth: CompanyDepthAsker;
  readonly permissionEvaluator: PermissionEvaluator;
  readonly ql: unknown;
  readonly logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void };
}

/**
 * The person's grants, read again for a context whose producer did not state
 * the posts its sets are held through: once per address list the context
 * carries, and once per context object where it carries none. The operations of
 * one resumed run segment share a list, and each segment is handed a list of
 * its own (`withoutStoredPosts`, `@objectstack/service-automation`), so no read
 * outlives the segment it was made for. The failure is kept too. `null` when
 * they could not be read.
 *
 * The read made when a run goes on is a fresh read, whatever the deployment's
 * grants-cache setting (`bypassGrantsCache`), as the run's own seeding is. A
 * request states the posts of the sets its caller holds and does not come here,
 * so it keeps its cached path. Any other context without posts (one built by
 * hand, or of a caller whose sets are all given by name) gets the fresh read
 * too: nothing in it tells it from a run's.
 */
const rereadHoldings = new WeakMap<object, { readonly of: string; readonly read: Promise<readonly HeldAddress[] | null> }>();

function readHeldAddresses(host: Omit<RecordDepthHost, 'companyDepth'>, context: any): Promise<readonly HeldAddress[] | null> {
  const addresses: unknown = context.permissionSetAddresses;
  const key: object = Array.isArray(addresses) && addresses.length > 0 ? addresses : context;
  const of = JSON.stringify([String(context.userId), context.tenantId ? String(context.tenantId) : null]);
  const known = rereadHoldings.get(key);
  if (known?.of === of) return known.read;
  const read = (async (): Promise<readonly HeldAddress[] | null> => {
    try {
      if (typeof (host.ql as { find?: unknown } | null | undefined)?.find !== 'function') throw new Error('no data engine is wired');
      const grants = await resolveUserAuthzGrants(host.ql, String(context.userId), {
        ...(context.tenantId ? { tenantId: String(context.tenantId) } : {}),
        bypassGrantsCache: true,
      });
      return grants.permissionSetAddresses ?? [];
    } catch (error) {
      host.logger?.warn?.(
        '[security] the posts a person holds their permission sets through could not be read: a record depth is read ' +
          'post by post, so this operation reaches the person\'s own records only',
        { userId: String(context.userId), error: error instanceof Error ? error.message : String(error) },
      );
      return null;
    }
  })();
  rereadHoldings.set(key, { of, read });
  return read;
}

/**
 * [ADR-0057 D1] The record depth `context`'s principal has on `object`, over
 * the sets already resolved for it.
 *
 * The posts come from the context's own addresses
 * (`ExecutionContext.permissionSetAddresses`), so a request that resolved its
 * caller reads nothing here. A context that carries set names and no posts has
 * them read once, and only when the posts can move the answer. Every sharing
 * out of the sets over posts lies between two: all of them in one post, where
 * any write grant counts for any depth, and each in a position's post of its
 * own, where a depth counts by its own set's grant alone (a direct or
 * `everyone` holding only adds to that). Where those two agree on a scope
 * without legs, that is it. If the read fails the principal reaches their own
 * records.
 *
 * The posts read are the ones held now, and the context may be older (module
 * doc, "An assignment that has ended"). So where the context addresses its sets
 * only `own` is answered without the read: any wider scope may be one a set
 * brought whose assignment has ended ({@link holdingsAt}, `granted`).
 *
 * A set that declares `company` always has its posts read: the depth is no
 * answer without them.
 *
 * A context acting on behalf of a person answers without legs: its own depth
 * is a ceiling, held at no post, and the person's depth is resolved from the
 * person's own context (ADR-0090 D10).
 */
export async function resolveRecordDepth(
  host: RecordDepthHost,
  opClass: 'read' | 'write',
  object: string,
  context: any,
  sets: readonly PermissionSet[],
  opts: { isPrivate?: boolean } = {},
): Promise<RecordDepth> {
  const evaluator = host.permissionEvaluator;
  if (context?.onBehalfOf?.userId) {
    return withCompanies(
      { scope: evaluator.getEffectiveScope(opClass, object, [...sets], opts) },
      () => ceilingCompanies(host, opClass, object, context, sets, opts),
    );
  }
  const company = Boolean(context?.userId) && evaluator.declaresCompanyDepth(opClass, object, sets, opts);
  let addresses: unknown = context?.permissionSetAddresses;
  let granted: unknown;
  if (context?.userId && statedPosts(addresses) === undefined) {
    granted = addresses;
    const mayHaveEnded = Array.isArray(granted) && granted.length > 0;
    const depthOver = (postOf: (index: number) => HeldPost) =>
      recordDepthOver(evaluator, opClass, object, sets.map((set, i) => ({ set, posts: [postOf(i)] })), opts);
    const together = depthOver(() => UNSTATED_POST);
    if (together.scope === 'own' && !company) return together;
    if (!company && !mayHaveEnded && !together.legs && depthOver((i) => ({ position: String(i), unit: null })).scope === together.scope) return together;
    const read = await readHeldAddresses(host, context);
    if (read === null) return OWN_RECORDS;
    addresses = read;
  }
  const holdings = holdingsAt(sets, addresses, granted);
  const depth = recordDepthOver(evaluator, opClass, object, holdings, opts);
  if (!company) return depth;
  return withCompanies(depth, async () => {
    const posts = depthByPost(evaluator, opClass, object, holdings, opts).filter((post) => post.company);
    if (posts.length === 0) return undefined;
    return host.companyDepth.reachOf({ object, context, posts, anchor: anchorOf(addresses, context), places: placesOf(holdings) });
  });
}

/** What one coverage is kept by: the address list the posts were read from, or the context where it has none. */
const anchorOf = (addresses: unknown, context: any): object => (Array.isArray(addresses) && addresses.length > 0 ? addresses : context);

/** Every place the person holds a right at. */
const placesOf = (holdings: readonly PermissionSetHolding[]): HeldPost[] => holdings.flatMap((holding) => [...holding.posts]);

/** The posts behind a person's record depth, for the explainer: what each brings, and what a coverage of them is asked with. */
export interface HeldDepths {
  readonly posts: readonly PostDepth[];
  readonly places: readonly HeldPost[];
  readonly anchor: object;
}

/**
 * What {@link resolveRecordDepth} adds up for a person, post by post: from the
 * same addresses, read again by the same read. `null` where they could not be
 * read. Not for a context that acts for a person, whose depth is held at no post.
 */
export async function heldDepths(
  host: Omit<RecordDepthHost, 'companyDepth'>,
  opClass: 'read' | 'write',
  object: string,
  context: any,
  sets: readonly PermissionSet[],
  opts: { isPrivate?: boolean } = {},
): Promise<HeldDepths | null> {
  const carried: unknown = context?.permissionSetAddresses;
  const stated = statedPosts(carried) !== undefined;
  const addresses = stated ? carried : await readHeldAddresses(host, context);
  if (addresses === null) return null;
  const holdings = holdingsAt(sets, addresses, stated ? undefined : carried);
  return {
    posts: depthByPost(host.permissionEvaluator, opClass, object, holdings, opts),
    places: placesOf(holdings),
    anchor: anchorOf(addresses, context),
  };
}

/**
 * The posts that give the read of `object`, with what a coverage of them is
 * asked with; `null` where the person's posts could not be read. Each post is
 * judged by its own sets, as its depth is.
 */
export async function postsGivingRead(
  host: Omit<RecordDepthHost, 'companyDepth'>,
  object: string,
  context: any,
  sets: readonly PermissionSet[],
  opts: { isPrivate?: boolean } = {},
): Promise<HeldDepths | null> {
  const held = await heldDepths(host, 'read', object, context, sets, opts);
  return held && {
    ...held,
    posts: held.posts.filter((post) => host.permissionEvaluator.checkObjectPermission('find', object, post.sets, opts)),
  };
}

/** `depth` with what the `company` depth adds. `org` covers it, so it is not asked for then. */
async function withCompanies(depth: RecordDepth, companiesOf: () => Promise<CompanyDepthReach>): Promise<RecordDepth> {
  if (depth.scope === 'org') return depth;
  const companies = await companiesOf();
  if (companies === undefined) return depth;
  return companies === 'every' ? { scope: 'org', companies } : { ...depth, companies };
}

/**
 * What a `company` depth on the sets of a context that acts for a person
 * reaches: the companies of the units that person belongs to. The ceiling is
 * held at no post, so no post of the person's says more here.
 */
async function ceilingCompanies(
  host: RecordDepthHost, opClass: 'read' | 'write', object: string, context: any, sets: readonly PermissionSet[], opts: { isPrivate?: boolean },
): Promise<CompanyDepthReach> {
  if (!host.permissionEvaluator.declaresCompanyDepth(opClass, object, sets, opts)) return undefined;
  const person = { userId: context.onBehalfOf.userId, tenantId: context.tenantId, accessible_org_ids: context.accessible_org_ids };
  const own = [{ unit: null }];
  return host.companyDepth.reachOf({ object, context: person, anchor: context.onBehalfOf, places: own, posts: own });
}

/**
 * [ADR-0090 D10] The depth the principal acting for a person contributes to a
 * delegated operation: what its ceiling DECLARES. A ceiling that declares none
 * takes nothing away (`intersectDelegatedScope`), so it answers `org`. Every
 * door that stamps the two legs of a delegated operation takes this one from here.
 */
export async function resolveCeilingDepth(
  host: RecordDepthHost,
  opClass: 'read' | 'write',
  object: string,
  context: any,
  sets: readonly PermissionSet[],
  opts: { isPrivate?: boolean } = {},
): Promise<RecordDepth> {
  const scope = host.permissionEvaluator.getDeclaredScope(opClass, object, [...sets], opts);
  if (scope === undefined) return { scope: 'org' };
  return withCompanies({ scope }, () => ceilingCompanies(host, opClass, object, context, sets, opts));
}

/**
 * The one name of a depth, to compare and to show: `company` where a post
 * brings it, else its scope. ⛔ Never what a reader applies: beside `company`
 * stands whatever `scope` and `legs` say.
 */
export function depthName({ scope, companies }: RecordDepth): ObjectAccessScope {
  return scope !== 'org' && companies ? 'company' : scope;
}

/**
 * What the `company` depth in `depth` reaches, in words, for the explainer's
 * depth layer. `''` where no post brings it.
 */
export async function describeDepthCompanies(ql: unknown, { companies }: RecordDepth): Promise<string> {
  if (companies === undefined) return '';
  if (companies === 'every') return " A depth of 'company' is 'org' while the organization has fewer than two companies.";
  const names = await readUnitNames(ql, companies.companies);
  const reached = [
    ...(companies.companies.length > 0 ? [`marked with ${companies.companies.map((id) => names.get(id) ?? id).join(', ')}`] : []),
    ...(companies.withoutCompany ? ['that name no company'] : []),
    ...(companies.wholeOrganizations?.length ? ['of an organization with fewer than two companies'] : []),
  ];
  return ` The depth 'company' reaches every record ${reached.join(', and those ')}, whoever owns it.`;
}

/** A unit's name for a reader, or its id where no name was read. */
export async function readUnitNames(ql: unknown, ids: Iterable<string>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)];
  const names = new Map<string, string>();
  const find = (ql as { find?: (object: string, query: Record<string, unknown>) => Promise<unknown> } | null | undefined)?.find;
  if (wanted.length === 0 || typeof find !== 'function') return names;
  try {
    const rows = await find.call(ql, 'sys_business_unit', {
      where: { id: { $in: wanted } }, fields: ['id', 'name'], limit: wanted.length, context: { isSystem: true },
    });
    for (const row of Array.isArray(rows) ? rows : []) {
      const { id, name } = (row ?? {}) as { id?: unknown; name?: unknown };
      if (typeof name === 'string' && name !== '') names.set(String(id), name);
    }
  } catch {
    // A name is a label: the reader is shown the ids instead.
  }
  return names;
}

/**
 * How enforcement applies a hierarchy depth, as the sharing service answers it
 * (`SharingService.hierarchyDepthSupport`, `@objectstack/plugin-sharing`): not
 * at all without a hierarchy resolver, by its scope alone, or leg by leg.
 */
export type HierarchyDepthSupport = 'none' | 'scope' | 'legs';

/**
 * Where `depth` applies, in words, for the explainer's depth layer: what
 * enforcement does with it under `support`, so units are named only where they
 * are applied. `''` for a depth that has nothing to say about units, and where
 * no sharing service says how the depth is applied. One read of the unit names.
 */
export async function describeDepthUnits(ql: unknown, depth: RecordDepth, support: HierarchyDepthSupport | undefined): Promise<string> {
  const { scope } = depth;
  if (support === undefined || scope === 'own' || scope === 'org') return '';
  if (support === 'none') return ` No hierarchy resolver is registered, so '${scope}' is applied as 'own': the person's own records.`;
  if (!depth.legs || depth.legs.length === 0) return '';
  if (support === 'scope') {
    return ` The registered hierarchy resolver does not apply a depth post by post: '${scope}' applies as a whole, in the units ` +
      "the person's assignments name taken together, or, where none names one, in the person's own units.";
  }
  const names = await readUnitNames(ql, depth.legs.flatMap((leg) => ('units' in leg ? leg.units ?? [] : [])));
  const legs = depth.legs.map((leg) => `'${leg.scope}' ${
    !('units' in leg) ? 'down the manager chain'
      : leg.units === null ? "in the person's own units"
        : `in ${leg.units.map((unit) => names.get(unit) ?? unit).join(', ')}`}`);
  return ` A post's depth applies in the post's own unit: ${legs.join('; ')}.`;
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D4] Which grants judge a row, when one read or write reaches the
 * rows of several organizations.
 *
 * Under the `group` posture a session sees every organization it is a member
 * of, while a grant belongs to ONE organization. So a row is judged by the
 * grants held in the row's OWN organization. This module answers the one
 * question that rule needs: for these organizations, which grants hold in each?
 *
 * The answer is a list of FACES. A face is one set of grants, the organizations
 * it holds in, and the caller's envelope carrying those grants. Organizations
 * in which the caller holds the same things share a face, so a caller who holds
 * the same everywhere has one, and enforcement runs exactly as it does for a
 * caller with one organization ({@link organizationFacesOf} answers `null`).
 *
 * Where a face's grants come from, in order:
 *
 *  1. the envelope's `organization_grants` entry that names the organization;
 *  2. the envelope's own grants, for the active organization (`tenantId`);
 *  3. the member baseline ({@link baselineGrantsOf}). An envelope built by a
 *     producer that did not carry `organization_grants` lands here for every
 *     organization but the active one, so a dropped key narrows and never widens.
 *
 * A face changes the GRANTS of the envelope and nothing else. `tenantId` stays
 * the active organization, so a policy that reads `current_user.organization_id`
 * keeps its meaning whichever row it is asked about.
 */

import { RLS_DENY_FILTER } from '@objectstack/spec/data';
import type { OrganizationGrants } from './resolve-authz-context.js';

/**
 * The operation-private key naming the face an envelope carries. `rows: true`
 * says the operation selects rows, and may select this face's organizations
 * only; without it the row is already known to be in one of them.
 */
export const ORGANIZATION_FACE_KEY = '__organizationFace';

/**
 * The operation-private key listing the faces an operation was judged under,
 * each with its stamped envelope. plugin-security writes it for the rest of the
 * operation's chain; plugin-sharing composes one scope for each.
 */
export const ORGANIZATION_FACES_KEY = '__organizationFaces';

/** One set of grants, the organizations it holds in, and the envelope carrying it. */
export interface OrganizationFace {
  organizationIds: string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: any;
}

/** What {@link ORGANIZATION_FACE_KEY} holds. */
export interface OrganizationFaceMark {
  organizationIds: string[];
  rows?: boolean;
}

/** The grant-carrying fields of an envelope: the ones a face replaces. */
const GRANT_FIELDS = [
  'positions', 'permissions', 'permissionSetAddresses', 'systemPermissions', 'posture', 'audience',
] as const;

type Holding = Omit<OrganizationGrants, 'organization_ids'>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function activeOrganizationOf(context: any): string | undefined {
  const id = context?.tenantId;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ownGrantsOf(context: any): Holding {
  return {
    positions: Array.isArray(context?.positions) ? context.positions : [],
    permissions: Array.isArray(context?.permissions) ? context.permissions : [],
    ...(context?.permissionSetAddresses ? { permissionSetAddresses: context.permissionSetAddresses } : {}),
    systemPermissions: Array.isArray(context?.systemPermissions) ? context.systemPermissions : [],
    ...(context?.posture ? { posture: context.posture } : {}),
    ...(context?.audience ? { audience: context.audience } : {}),
  };
}

/**
 * What every member of an organization holds there: the identity position its
 * membership names, and no stored grant. An external user's baseline is the
 * external one, and an agent account's is empty (ADR-0151 D3). Platform
 * standing belongs to the deployment and not to an organization, so an operator
 * keeps its own grants.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function baselineGrantsOf(context: any): Holding {
  if (context?.posture === 'PLATFORM_ADMIN') return ownGrantsOf(context);
  const external = context?.audience === 'external';
  return {
    positions: context?.principalKind === 'agent' ? [] : external ? ['org_external'] : ['org_member', 'everyone'],
    permissions: [],
    systemPermissions: [],
    posture: external ? 'EXTERNAL' : 'MEMBER',
    ...(external ? { audience: 'external' as const } : {}),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function grantsHeldIn(context: any, organizationId: string): Holding {
  const entries: OrganizationGrants[] = Array.isArray(context?.organization_grants) ? context.organization_grants : [];
  const entry = entries.find((e) => Array.isArray(e?.organization_ids) && e.organization_ids.includes(organizationId));
  if (entry) return entry;
  return organizationId === activeOrganizationOf(context) ? ownGrantsOf(context) : baselineGrantsOf(context);
}

/** Two holdings with one key judge every row alike. Order carries no meaning. */
function holdingKey(h: Holding): string {
  const names = (list: readonly string[] | undefined): string[] => [...new Set(list ?? [])].sort();
  return JSON.stringify([
    names(h.positions),
    names(h.permissions),
    (h.permissionSetAddresses ?? []).map((a) => JSON.stringify([a?.packageId ?? null, a?.name ?? null])).sort(),
    names(h.systemPermissions),
    h.posture ?? null,
    h.audience ?? null,
  ]);
}

/** `context` with its grants replaced by `holding`. Every other field is the caller's. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withGrants(context: any, holding: Holding): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any = { ...context };
  for (const field of GRANT_FIELDS) {
    const value = holding[field];
    if (value === undefined) delete out[field];
    else out[field] = value;
  }
  return out;
}

/**
 * The faces of `context` over `organizationIds`, the active organization's
 * first, or `null` when the envelope as it stands judges all of them.
 *
 * Each face's envelope lists EVERY organization's grants in
 * `organization_grants`, the active one's included. So a read issued under a
 * face is planned again from that list and judges its own rows by their own
 * organizations, even where the operation-private keys were stripped on the way.
 */
export function organizationFacesOf(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: any,
  organizationIds: readonly string[],
): OrganizationFace[] | null {
  const active = activeOrganizationOf(context);
  const ordered = [...new Set(organizationIds)].sort((a, b) => Number(b === active) - Number(a === active));
  if (ordered.length === 0) return null;
  const groups = new Map<string, { organizationIds: string[]; holding: Holding }>();
  for (const id of ordered) {
    const holding = grantsHeldIn(context, id);
    const key = holdingKey(holding);
    const group = groups.get(key);
    if (group) group.organizationIds.push(id);
    else groups.set(key, { organizationIds: [id], holding });
  }
  if (groups.size === 1 && groups.has(holdingKey(ownGrantsOf(context)))) return null;
  const every: OrganizationGrants[] = [...groups.values()].map(({ organizationIds: ids, holding }) => ({
    ...holding, organization_ids: ids,
  }));
  // What the caller's own envelope holds: the active organization's entry, or
  // the one that names none for a caller with no active organization.
  if (active === undefined) every.push({ ...ownGrantsOf(context), organization_ids: [] });
  else if (!ordered.includes(active)) every.push({ ...grantsHeldIn(context, active), organization_ids: [active] });
  return [...groups.values()].map(({ organizationIds: ids, holding }) => ({
    organizationIds: ids,
    context: { ...withGrants(context, holding), organization_grants: every, [ORGANIZATION_FACE_KEY]: { organizationIds: ids } },
  }));
}

/** The face an envelope carries, or `undefined`. */
export function organizationFaceMarkOf(context: unknown): OrganizationFaceMark | undefined {
  const mark = (context as Record<string, unknown> | null | undefined)?.[ORGANIZATION_FACE_KEY] as OrganizationFaceMark | undefined;
  return mark && Array.isArray(mark.organizationIds) ? mark : undefined;
}

/** The faces an operation was judged under ({@link ORGANIZATION_FACES_KEY}), or `undefined`. */
export function stampedOrganizationFacesOf(context: unknown): OrganizationFace[] | undefined {
  const faces = (context as Record<string, unknown> | null | undefined)?.[ORGANIZATION_FACES_KEY];
  return Array.isArray(faces) && faces.length > 0 ? (faces as OrganizationFace[]) : undefined;
}

/**
 * The caller's own envelope behind a face or behind a judged operation: the
 * grants of the active organization back in place and neither key left. An
 * envelope that is neither is returned as it is.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function callerOfOrganizationFace(context: any): any {
  if (!context || typeof context !== 'object') return context;
  const entries: OrganizationGrants[] = Array.isArray(context.organization_grants) ? context.organization_grants : [];
  const active = activeOrganizationOf(context);
  // A delegated principal's own grants are its ceiling, and no organization's.
  const own = context.onBehalfOf?.userId ? undefined : entries.find((e) =>
    active === undefined ? e?.organization_ids?.length === 0 : e?.organization_ids?.includes(active));
  const keyed = ORGANIZATION_FACE_KEY in context || ORGANIZATION_FACES_KEY in context;
  if (!own && !keyed) return context;
  const out = own ? withGrants(context, own) : { ...context };
  delete out[ORGANIZATION_FACE_KEY];
  delete out[ORGANIZATION_FACES_KEY];
  return out;
}

/** `context` as it judges a row of `organizationId`: that organization's face, or the envelope itself. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function organizationFaceFor(context: any, organizationId: string): any {
  const active = activeOrganizationOf(context);
  const reach = Array.isArray(context?.accessible_org_ids) ? (context.accessible_org_ids as string[]) : [];
  const faces = organizationFacesOf(context, [...reach, organizationId, ...(active ? [active] : [])]);
  return faces?.find((f) => f.organizationIds.includes(organizationId))?.context ?? context;
}

/** Some organizations, and what a scope requires of a row in them beyond that. */
export interface OrganizationScope {
  organizationIds: string[];
  terms: Record<string, unknown>[];
}

const isOrganization = (id: unknown): id is string => typeof id === 'string' && id !== '';

/** The organizations a term of nothing but `organization_id: { $in }` names; `undefined` for any other term. */
function organizationsNamedBy(term: Record<string, unknown>): string[] | undefined {
  const keys = Object.keys(term);
  const operand = keys.length === 1 && keys[0] === 'organization_id' ? (term.organization_id as { $in?: unknown } | null) : null;
  if (!operand || typeof operand !== 'object' || Object.keys(operand).length !== 1) return undefined;
  return Array.isArray(operand.$in) && operand.$in.every(isOrganization) ? operand.$in : undefined;
}

/**
 * `scope` (one filter, its conjuncts, or `null` for no restriction) held to
 * `organizationIds`. A conjunct that only names organizations narrows them and
 * is not repeated.
 */
export function organizationScopeOf(
  organizationIds: readonly string[],
  scope: Record<string, unknown> | readonly Record<string, unknown>[] | null,
): OrganizationScope {
  const conjuncts = scope === null ? [] : Array.isArray(scope)
    ? (scope as readonly Record<string, unknown>[]).flatMap(conjunctsOf)
    : conjunctsOf(scope as Record<string, unknown>);
  const out: OrganizationScope = { organizationIds: [...organizationIds], terms: [] };
  for (const term of conjuncts) {
    const named = organizationsNamedBy(term);
    if (named) out.organizationIds = out.organizationIds.filter((id) => named.includes(id));
    else out.terms.push(term);
  }
  return out;
}

const conjunctsOf = (scope: Record<string, unknown>): Record<string, unknown>[] =>
  Object.keys(scope).length === 1 && Array.isArray(scope.$and) ? (scope.$and as Record<string, unknown>[]) : [scope];

/**
 * The scopes OR-ed. Organizations that ask the same of their rows share one
 * term, so a caller held to the same rules everywhere gets one membership filter
 * and those rules once. `null` where no row qualifies.
 */
export function anyOrganizationScope(scopes: readonly OrganizationScope[]): Record<string, unknown> | null {
  const shared: OrganizationScope[] = [];
  for (const { organizationIds, terms } of scopes) {
    if (organizationIds.length === 0 || terms.includes(RLS_DENY_FILTER)) continue;
    const same = shared.find((scope) => sameTerms(scope.terms, terms));
    if (same) same.organizationIds.push(...organizationIds);
    else shared.push({ organizationIds: [...organizationIds], terms });
  }
  const arms = shared.map(({ organizationIds, terms }) => {
    const bound = { organization_id: { $in: organizationIds } };
    return terms.length === 0 ? bound : { $and: [bound, ...terms] };
  });
  return arms.length === 0 ? null : arms.length === 1 ? arms[0] : { $or: arms };
}

/** Structural equality of two filters. Anything it cannot vouch for reads as different, which only keeps two terms apart. */
function sameTerms(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (!Array.isArray(a) && [a, b].some((v) => Object.getPrototypeOf(v) !== Object.prototype)) return false;
  const keys = Reflect.ownKeys(a);
  return keys.length === Reflect.ownKeys(b).length &&
    keys.every((key) => sameTerms((a as Record<PropertyKey, unknown>)[key], (b as Record<PropertyKey, unknown>)[key]));
}

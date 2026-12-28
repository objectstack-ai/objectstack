// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, expectTypeOf } from 'vitest';
import type { z } from 'zod';
import type {
  ISecurityService,
  AuthoredRowWriteVerdict,
  AuthoredRowWriteOperation,
  OwnershipFloorAlternate,
  PlatformBaselineSetContribution,
  ControlledByParentWriteOutcome,
  ControlledByParentWriteDenialLeg,
  ControlledByParentWriteUnresolvedReason,
  CompanyCoverageAnswer,
  EffectiveAccess,
  EffectivePermissionSet,
  EffectivePermissionSetOrigin,
  PostCompanyCoverage,
  ExplainAccessRequest,
  SecurityContext,
} from './security-service';
import type { ExplainRequestSchema } from '../security/explain.zod';

// ---------------------------------------------------------------------------
// `ExplainAccessRequest.recordIds` — the service contract's batch selector.
//
// The wire schema (`ExplainRequestSchema`) declared `recordIds` and both the
// REST explain route and the reference security service honour it, while the
// service contract the route calls did not declare it. These pins hold the two
// declarations to one type: the member is OPTIONAL (every singular and
// object-level caller omits it) and EQUAL to the wire schema's input member, so
// a retype on either side turns this file red under `check:test-typecheck`.
//
// The optionality pin is a type alias, not `expectTypeOf`: `toEqualTypeOf`
// cannot tell `recordIds?: string[]` from a REQUIRED `recordIds: string[] |
// undefined`, while `{} extends Pick<…>` can. Exported so TS6196 does not
// flag an alias nothing reads.
// ---------------------------------------------------------------------------

type Eq<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;

/** Optional: a request may omit it. A required member turns this alias red. */
export type ExplainRecordIdsIsOptional = Assert<{} extends Pick<ExplainAccessRequest, 'recordIds'> ? true : false>;

/** The wire schema's own input type for the member — neither side may drift. */
export type ExplainRecordIdsMatchesWire = Assert<
  Eq<ExplainAccessRequest['recordIds'], z.input<typeof ExplainRequestSchema>['recordIds']>
>;

/**
 * These tests pin the two things a consumer of the `security` service reasons
 * about and that a refactor could silently change: the SHAPE of the surface
 * (compile-time) and the MEANING of each "empty" answer (runtime). The second
 * matters more than it looks — `undefined` and `[]` from getReadableFields are
 * opposite instructions, and a consumer that conflates them either leaks a
 * column set or blanks one out.
 */

/**
 * The REQUIRED members of `ISecurityService`, kept exhaustive BY THE COMPILER
 * rather than by whoever edits the interface next.
 *
 * Both directions are closed, and each closes a failure this file has actually
 * suffered. `satisfies readonly RequiredMember[]` rejects an OPTIONAL member
 * listed as required — the tempting way to silence a red without implementing
 * anything. `UnlistedRequiredMember` below rejects a required member left OUT —
 * the drift that let this list sit three members behind the interface, unseen,
 * because the compile-time half that would have caught it was itself suppressed
 * by a `test-typecheck-debt.json` entry.
 */
type RequiredMember = {
  // `-?` strips optionality, then `object extends Pick<T, K>` is true exactly
  // when K was optional — so the union is the required members.
  [K in keyof ISecurityService]-?: object extends Pick<ISecurityService, K> ? never : K;
}[keyof ISecurityService];

const REQUIRED_MEMBERS = [
  'getReadFilter',
  'getReadableFields',
  'canExport',
  'hasWriteBypass',
  'resolveWriteScope',
  'resolvePermissionSetNames',
  'explain',
  'describeDelegableScope',
  'listAudienceBindingSuggestions',
  'confirmAudienceBindingSuggestion',
  'dismissAudienceBindingSuggestion',
] as const satisfies readonly RequiredMember[];

/** Empty exactly when every required member is listed above. */
type UnlistedRequiredMember = Exclude<RequiredMember, (typeof REQUIRED_MEMBERS)[number]>;

/**
 * Minimal stub implementing the full surface.
 *
 * The literal is the OTHER exhaustiveness gate, and the load-bearing one: a
 * required member added to `ISecurityService` and not added here makes the
 * spread type carry it as optional, which does not satisfy the annotated return
 * type (TS2322). Every value below is the method's own documented fail-closed
 * answer, so the stub is a contract-honest minimal implementation rather than a
 * cast — a reader consulting this file for the surface gets the safe default of
 * each method, not a placeholder that would be wrong in production.
 */
function makeService(overrides: Partial<ISecurityService> = {}): ISecurityService {
  return {
    getReadFilter: async () => undefined,
    getReadableFields: async () => [],
    canExport: async () => true,
    // [ADR-0111 D2] Fails CLOSED. This is the EXPLICIT `modifyAllRecords` bit
    // only, and a stub resolving no permission set holds no such bit — the same
    // `false` plugin-security returns for a principal-less context, an
    // on-behalf-of context, and any resolution failure.
    hasWriteBypass: async () => false,
    // [ADR-0111 D1 DEPTH] Fails CLOSED to the NARROWEST scope. Deliberately not
    // `'org'`: there `'org'` means EITHER a genuine Modify-All holder OR the
    // fail-OPEN "no permission set mentions this object" default, so it is the
    // one value the contract says a caller may not trust on its own — a stub
    // answering it would hand every reader of this file that ambiguity as the
    // apparent default.
    resolveWriteScope: async () => 'own',
    resolvePermissionSetNames: async () => [],
    explain: async () => ({}) as any,
    // [ADR-0090 D12 / ADR-0105 D8] Fails CLOSED, and "no delegated authority"
    // is a REAL answer rather than a missing one: `isTenantAdmin: false` plus
    // four empty lists — byte-for-byte the literal plugin-security returns
    // when no delegated-admin gate is wired, so a consumer renders an empty
    // picker instead of a permissive one.
    describeDelegableScope: async () => ({
      isTenantAdmin: false,
      scopes: [],
      placeableBusinessUnitIds: [],
      assignablePositions: [],
      removableAssignments: [],
    }),
    listAudienceBindingSuggestions: async () => ({
      suggestions: [],
      synced: { created: 0, confirmedObserved: 0, pruned: 0 },
    }),
    confirmAudienceBindingSuggestion: async () => ({ suggestion: {}, bindingCreated: true }),
    dismissAudienceBindingSuggestion: async () => ({ suggestion: {} }),
    ...overrides,
  };
}

describe('Security Service Contract', () => {
  it('a full implementation satisfies the surface — and the member list is exhaustive in BOTH directions', () => {
    const service = makeService();
    for (const m of REQUIRED_MEMBERS) {
      expect(typeof service[m]).toBe('function');
    }

    // The half a runtime loop over a hand-written array cannot state: the array
    // is not missing anything. A required member added to `ISecurityService`
    // and left out of `REQUIRED_MEMBERS` makes `UnlistedRequiredMember`
    // non-empty and this line stops compiling. Suppressing it is not a way out
    // — this file carries no entry in `test-typecheck-debt.json`, so its budget
    // is zero and the gate goes red on the first error.
    const everyRequiredMemberIsListed: [UnlistedRequiredMember] extends [never] ? true : never = true;
    expect(everyRequiredMemberIsListed).toBe(true);

    // …and the opposite direction, which is the cheap way to make a red go away
    // without implementing anything: an OPTIONAL member is not a required one
    // and may not be listed as though it were. Never invoked — its only job is
    // to make the COMPILER prove the point.
    // @ts-expect-error `checkAuthoredRowWrite` is OPTIONAL — not a required member
    const notRequired: RequiredMember = 'checkAuthoredRowWrite';
    expect(notRequired).toBe('checkAuthoredRowWrite');
    // @ts-expect-error `getAuthoredRowWriteFilter` is OPTIONAL — not a required member
    const alsoNotRequired: RequiredMember = 'getAuthoredRowWriteFilter';
    expect(alsoNotRequired).toBe('getAuthoredRowWriteFilter');
  });

  it('canExport: an access-narrowing answer — false denies, and absence is feature-detectable', async () => {
    // [#3544] The bulk-egress question. It fails CLOSED, so a consumer must
    // never read a `false` (or a throw) as "no restriction" the way it may
    // read getReadFilter's `undefined`.
    const denied = makeService({ canExport: async () => false });
    await expect(denied.canExport('deal', { userId: 'u1' })).resolves.toBe(false);

    const allowed = makeService({ canExport: async () => true });
    await expect(allowed.canExport('deal', { userId: 'u1' })).resolves.toBe(true);

    // A system context bypasses, mirroring the engine middleware's isSystem skip.
    const service = makeService({ canExport: async (_object, context) => context?.isSystem === true });
    await expect(service.canExport('deal', { isSystem: true })).resolves.toBe(true);
    await expect(service.canExport('deal', { userId: 'u1' })).resolves.toBe(false);
  });

  it('getReadFilter: undefined means NO row restriction — the only thing it may mean', async () => {
    // A deny is expressed as a filter that matches nothing, never as `undefined`,
    // so a consumer can safely read `undefined` as "apply no filter".
    const open = makeService({ getReadFilter: async () => undefined });
    await expect(open.getReadFilter('deal', { userId: 'u1' })).resolves.toBeUndefined();

    const denied = makeService({ getReadFilter: async () => ({ id: { $eq: null } }) as any });
    await expect(denied.getReadFilter('deal', { userId: 'u1' })).resolves.toBeDefined();
  });

  it('getReadableFields: undefined (no answer) and [] (nothing readable) are opposite answers', async () => {
    const noAnswer = makeService({ getReadableFields: async () => undefined });
    // `undefined` → the caller must fall back to its own projection…
    await expect(noAnswer.getReadableFields('deal', { userId: 'u1' })).resolves.toBeUndefined();

    const nothingReadable = makeService({ getReadableFields: async () => [] });
    // …whereas `[]` is authoritative: expose no columns at all.
    await expect(nothingReadable.getReadableFields('deal', { userId: 'u1' })).resolves.toEqual([]);
  });

  it('a system context is a full field-level bypass', async () => {
    const service = makeService({
      getReadableFields: async (_object, context) =>
        context?.isSystem ? ['id', 'name', 'secret'] : ['id', 'name'],
    });
    await expect(service.getReadableFields('deal', { isSystem: true }))
      .resolves.toEqual(['id', 'name', 'secret']);
    await expect(service.getReadableFields('deal', { userId: 'u1' }))
      .resolves.toEqual(['id', 'name']);
  });

  it('[ADR-0106 D7] getMetadataReadableFields is OPTIONAL — absence degrades to getReadableFields', async () => {
    // THE structural pin behind "a deployment whose security service predates
    // ADR-0106 keeps its pre-ADR behaviour". Optional is what makes that a
    // property of the TYPE: such a service still satisfies the contract, and a
    // consumer cannot reach the metadata-plane answer without first handling
    // the absent case.
    const withoutIt: ISecurityService = makeService({ getReadableFields: async () => ['id', 'name'] });
    expect(typeof withoutIt.getMetadataReadableFields).toBe('undefined');

    // The unguarded call does not compile. Never invoked — its only job is to
    // make the COMPILER prove the point (invoking it would merely prove that
    // JavaScript throws on `undefined()`, which is the runtime symptom this
    // declaration exists to prevent).
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.getMetadataReadableFields('deal', { userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    // The shape consumers actually write (`metadata-core`'s object-schema mask
    // resolver): prefer the metadata-plane answer, fall back to the data-plane
    // one. The fallback is never NARROWER than the metadata-plane answer, which
    // is why degrading here cannot hide columns a caller may see.
    const ask = typeof withoutIt.getMetadataReadableFields === 'function'
      ? withoutIt.getMetadataReadableFields.bind(withoutIt)
      : withoutIt.getReadableFields.bind(withoutIt);
    await expect(ask('deal', { userId: 'u1' })).resolves.toEqual(['id', 'name']);
  });

  it('[ADR-0106 D7] the metadata plane narrows where the data plane falls open', async () => {
    // The one respect in which the two methods differ, and the reason a second
    // method exists at all: a caller resolving to ZERO permission sets falls
    // OPEN on the data plane (mirroring the middleware, which skips its field
    // gate entirely) and resolves the fallback set on the metadata plane, so a
    // guest deployment's schema exposure is a deliberate permission-set
    // decision rather than an accidental everything-default.
    const service = makeService({
      getReadableFields: async () => ['id', 'name', 'secret'],
      getMetadataReadableFields: async (_object, context) =>
        context?.isSystem ? ['id', 'name', 'secret'] : ['id'],
    });

    await expect(service.getReadableFields('deal', {})).resolves.toEqual(['id', 'name', 'secret']);
    await expect(service.getMetadataReadableFields?.('deal', {})).resolves.toEqual(['id']);

    // A system context bypasses on BOTH planes.
    await expect(service.getMetadataReadableFields?.('deal', { isSystem: true }))
      .resolves.toEqual(['id', 'name', 'secret']);

    // …and it inherits getReadableFields' two distinct empty answers, unchanged:
    // `undefined` = no answer (fall back to your own projection), `[]` = the real
    // answer that no field may be disclosed.
    const noAnswer = makeService({ getMetadataReadableFields: async () => undefined });
    await expect(noAnswer.getMetadataReadableFields?.('deal', { userId: 'u1' })).resolves.toBeUndefined();
    const nothingDisclosable = makeService({ getMetadataReadableFields: async () => [] });
    await expect(nothingDisclosable.getMetadataReadableFields?.('deal', { userId: 'u1' })).resolves.toEqual([]);
  });

  it('[ADR-0106 D1] getMetadataReadableWithheldFields is OPTIONAL, and a service without it still satisfies the contract', async () => {
    // A security service that predates the member is still an ISecurityService;
    // its consumers drop every withheld entry for it (fail closed), which the
    // projection's own pins measure in metadata-core.
    const withoutIt: ISecurityService = makeService({ getReadableFields: async () => ['id', 'name'] });
    expect(typeof withoutIt.getMetadataReadableWithheldFields).toBe('undefined');
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.getMetadataReadableWithheldFields('deal', { userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    const withIt = makeService({
      getMetadataReadableWithheldFields: async (_object, context) => (context?.isSystem ? ['crm_project'] : []),
    });
    await expect(withIt.getMetadataReadableWithheldFields?.('deal', { isSystem: true })).resolves.toEqual(['crm_project']);
    await expect(withIt.getMetadataReadableWithheldFields?.('deal', { userId: 'u1' })).resolves.toEqual([]);
  });

  it('getWritableFields is OPTIONAL — absence degrades to getReadableFields, and the two answers differ', async () => {
    const withoutIt: ISecurityService = makeService({ getReadableFields: async () => ['id', 'name', 'locked'] });
    expect(typeof withoutIt.getWritableFields).toBe('undefined');
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.getWritableFields('deal', { userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    // A field the caller reads but may not edit is in the read projection and
    // not in the write one — which is why a fallback must be stated.
    const withIt = makeService({
      getReadableFields: async () => ['id', 'name', 'locked'],
      getWritableFields: async (_object, context) => (context?.isSystem ? ['id', 'name', 'locked'] : ['name']),
    });
    await expect(withIt.getWritableFields?.('deal', { userId: 'u1' })).resolves.toEqual(['name']);
    await expect(withIt.getWritableFields?.('deal', { isSystem: true })).resolves.toEqual(['id', 'name', 'locked']);

    // The same two empty answers as the read side.
    await expect(makeService({ getWritableFields: async () => undefined }).getWritableFields?.('deal', {}))
      .resolves.toBeUndefined();
    await expect(makeService({ getWritableFields: async () => [] }).getWritableFields?.('deal', {}))
      .resolves.toEqual([]);
  });

  it('getQueryableFields is OPTIONAL — and a field served masked is readable but NOT queryable', async () => {
    const withoutIt: ISecurityService = makeService({ getReadableFields: async () => ['id', 'name', 'masked'] });
    expect(typeof withoutIt.getQueryableFields).toBe('undefined');
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.getQueryableFields('deal', { userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    // The masked field is in the read projection (it is served, masked) and
    // out of the query one — which is why the read projection alone is never
    // the fallback for this answer. The query answer is a subset of the read one.
    const withIt = makeService({
      getReadableFields: async () => ['id', 'name', 'masked'],
      getQueryableFields: async (_object, context) => (context?.isSystem ? ['id', 'name', 'masked'] : ['id', 'name']),
    });
    const readable = await withIt.getReadableFields('deal', { userId: 'u1' });
    const queryable = await withIt.getQueryableFields?.('deal', { userId: 'u1' });
    expect(readable).toContain('masked');
    expect(queryable).not.toContain('masked');
    expect(queryable?.every((f) => readable?.includes(f))).toBe(true);
    await expect(withIt.getQueryableFields?.('deal', { isSystem: true })).resolves.toEqual(['id', 'name', 'masked']);

    // The same two empty answers as the read side.
    await expect(makeService({ getQueryableFields: async () => undefined }).getQueryableFields?.('deal', {}))
      .resolves.toBeUndefined();
    await expect(makeService({ getQueryableFields: async () => [] }).getQueryableFields?.('deal', {}))
      .resolves.toEqual([]);
  });

  it('resolvePermissionSetsForContext is OPTIONAL — absence keeps the consumer on its own resolution (compile-time)', () => {
    // THE structural pin behind "a consumer must keep its local resolution as
    // the fallback until a floor version carrying this method can be assumed".
    // Optional is what makes that a property of the TYPE: a security service
    // that predates the method still satisfies the contract, and the unguarded
    // call does not compile, so the fallback branch cannot be dropped by
    // accident on the way to a delegation that a deployment may not support.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.resolvePermissionSetsForContext).toBe('undefined');

    // Never invoked — its only job is to make the COMPILER prove the point.
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.resolvePermissionSetsForContext({ userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    // The names-only sibling is NOT optional and stays reachable unguarded —
    // the two are different questions, not two spellings of one, so a service
    // carrying only the older method is a complete implementation.
    expect(typeof withoutIt.resolvePermissionSetNames).toBe('function');
  });

  it('the sets carry the four columns the names cannot: objects, fields, systemPermissions, tabPermissions', async () => {
    // Why the method exists at all. `resolvePermissionSetNames` answers an
    // AUDIENCE question ("does this caller hold `sales_manager`?"); a consumer
    // that must MERGE the caller's grants — the object/field map
    // `/auth/me/permissions` serves, the capability + tab surface `/me/apps`
    // filters with — cannot reach any of these four from a name, which is
    // exactly why those two endpoints re-implement set resolution locally.
    const service = makeService({
      resolvePermissionSetNames: async () => ['member_default', 'sales_manager'],
      resolvePermissionSetsForContext: async () => [
        {
          name: 'member_default',
          objects: { deal: { allowRead: true } },
          fields: { 'deal.amount': { readable: true, editable: false } },
          systemPermissions: [],
          tabPermissions: { app_crm: 'default_on' },
        },
        {
          name: 'sales_manager',
          objects: { deal: { allowRead: true, allowEdit: true } },
          fields: { 'deal.amount': { readable: true, editable: true } },
          systemPermissions: ['setup.access'],
          tabPermissions: { app_crm: 'visible' },
        },
      ] as any,
    });

    const sets = await service.resolvePermissionSetsForContext?.({ userId: 'u1' });
    expect(sets?.map((s) => s.name)).toEqual(['member_default', 'sales_manager']);
    // The names surface answers the audience question over the SAME resolution…
    await expect(service.resolvePermissionSetNames({ userId: 'u1' }))
      .resolves.toEqual(['member_default', 'sales_manager']);
    // …and nothing else. Every column below is unreachable from that list.
    expect(sets?.[1]?.objects).toBeDefined();
    expect(sets?.[1]?.fields).toBeDefined();
    expect(sets?.[1]?.systemPermissions).toEqual(['setup.access']);
    expect(sets?.[1]?.tabPermissions).toEqual({ app_crm: 'visible' });

    // The merge stays with the CALLER — this contract hands over the INPUT to
    // it, unmerged and in resolution order, because two consumers legitimately
    // project different subsets of the same sets. Folding a merge in here would
    // make the method a fourth copy of the rule rather than the one source of
    // its input.
    expect(sets).toHaveLength(2);
  });

  it('getEffectiveObjectPermissions is OPTIONAL — absence is NOT an empty map (compile-time)', () => {
    // THE structural pin behind "a caller that cannot get this answer passes NO
    // permission data at all". Optional is what makes that a property of the
    // TYPE: a security service that predates the method still satisfies the
    // contract, and the unguarded call does not compile, so the absent branch
    // cannot be dropped on the way to a map whose omissions read as denials.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.getEffectiveObjectPermissions).toBe('undefined');

    // Never invoked — its only job is to make the COMPILER prove the point.
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.getEffectiveObjectPermissions({ userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    // ⛔ And the fallback an absent method leaves is NOT `{}`. The guarded call
    // degrades to `undefined`, which a caller must carry as "no permission data"
    // — distinguishable from the empty map below, which is a real answer.
    expect(withoutIt.getEffectiveObjectPermissions?.({ userId: 'u1' })).toBeUndefined();

    // The sets-level sibling is a different question, not an older spelling of
    // this one, so a service carrying only it is a complete implementation.
    expect(typeof withoutIt.resolvePermissionSetNames).toBe('function');
  });

  it('an EMPTY map is a real answer and an ABSENT entry denies — which is why the map is never narrowed', async () => {
    // The two empty answers this surface distinguishes are ABSENCE OF THE
    // METHOD (above) and an empty MAP (here) — not `undefined` versus `[]` as on
    // the field-projection pair. An empty map says this subject holds nothing,
    // and every object read out of it answers "no grant".
    const holdsNothing = makeService({ getEffectiveObjectPermissions: async () => ({}) });
    await expect(holdsNothing.getEffectiveObjectPermissions?.({ userId: 'u1' })).resolves.toEqual({});

    // An entry the map omits is read the same way as an all-`false` entry: no
    // grant. That is exactly why a caller may not narrow the map to the objects
    // it expects to be asked about — every object left out silently denies,
    // indistinguishable from a measured refusal.
    const map = await makeService({
      getEffectiveObjectPermissions: async () => ({
        deal: { allowRead: true, allowEdit: true },
        contact: { allowRead: false },
      }),
    }).getEffectiveObjectPermissions?.({ userId: 'u1' });
    expect(map?.deal?.allowRead).toBe(true);
    expect(map?.contact?.allowRead).toBe(false);
    // `lead` was never mentioned by the subject's resolution…
    expect(map && 'lead' in map).toBe(false);
    // …and a reader of that absence cannot tell it from `contact`'s measured
    // `false`. The contract therefore requires the WHOLE map, not a slice.
    expect(map?.lead).toBeUndefined();
  });

  it('a resolution failure THROWS — it never degrades to an empty map', async () => {
    // Same failure stance as resolvePermissionSetNames / resolvePermissionSetsForContext,
    // and for a sharper reason: `{}` is a REAL answer on this surface, so a
    // failure that returned it would publish "this subject holds nothing" as a
    // measured fact. Callers fail CLOSED on the throw; they may not read it as
    // "no grants".
    const failing = makeService({
      getEffectiveObjectPermissions: async () => {
        throw new Error('permission-set resolution failed');
      },
    });
    await expect(failing.getEffectiveObjectPermissions?.({ userId: 'u1' })).rejects.toThrow(
      /resolution failed/,
    );
  });

  it('the map is the server-resolved effective entry, not one permission set’s authored block', async () => {
    // The shape is the published response-side entry (`EffectiveObjectPermission`,
    // the `objects` slot of /auth/me/permissions): the caller's sets already
    // merged most-permissively, with `apiOperations` annotated. A consumer that
    // received one SET's authored `objects` block instead would get a value that
    // parses and answers confidently about the wrong thing.
    const service = makeService({
      resolvePermissionSetsForContext: async () => [
        { name: 'member_default', objects: { deal: { allowRead: true } } },
        { name: 'sales_manager', objects: { deal: { allowEdit: true } } },
      ] as any,
      getEffectiveObjectPermissions: async () => ({
        deal: { allowRead: true, allowEdit: true, apiOperations: ['get', 'list'] },
      }),
    });

    const sets = await service.resolvePermissionSetsForContext?.({ userId: 'u1' });
    const effective = await service.getEffectiveObjectPermissions?.({ userId: 'u1' });

    // Neither set's own block carries both bits…
    expect(sets?.[0]?.objects?.deal).toEqual({ allowRead: true });
    expect(sets?.[1]?.objects?.deal).toEqual({ allowEdit: true });
    // …and the merge is what this method answers, annotated with the effective
    // operation set that exists only on the response surface.
    expect(effective?.deal).toEqual({ allowRead: true, allowEdit: true, apiOperations: ['get', 'list'] });
  });

  it('a system context bypasses on this plane too', async () => {
    const service = makeService({
      getEffectiveObjectPermissions: async (context) =>
        context?.isSystem
          ? { deal: { allowRead: true, allowEdit: true, allowDelete: true } }
          : { deal: { allowRead: true } },
    });
    await expect(service.getEffectiveObjectPermissions?.({ isSystem: true }))
      .resolves.toEqual({ deal: { allowRead: true, allowEdit: true, allowDelete: true } });
    await expect(service.getEffectiveObjectPermissions?.({ userId: 'u1' }))
      .resolves.toEqual({ deal: { allowRead: true } });
  });

  it('a partial implementation is feature-detectable rather than wrong', () => {
    // Consumers probe (`typeof svc.getReadableFields === 'function'`) so an
    // implementation may omit a method it cannot honour and still be usable.
    const partial: Partial<ISecurityService> = { getReadFilter: async () => undefined };
    expect(typeof partial.getReadFilter).toBe('function');
    expect(typeof partial.getReadableFields).toBe('undefined');
  });

  it('AuthoredRowWriteVerdict names exactly admit / abstain (compile-time)', () => {
    const everyVerdict: AuthoredRowWriteVerdict[] = ['admit', 'abstain'];
    // Deliberately NO `deny`. This surface is evidence, not a gate: the caller
    // already holds a refusal and asks only whether a declared widener speaks
    // for the row. "No evidence" and "evidence against" are the same
    // instruction to that caller — keep refusing — so a third state would be
    // one nobody could act on differently.
    // @ts-expect-error `deny` is not a state this contract defines
    const notAVerdict: AuthoredRowWriteVerdict = 'deny';
    expect(everyVerdict).toHaveLength(2);
    expect(notAVerdict).toBe('deny');

    // The operation axis is the RLS WRITE vocabulary, not the engine verb list:
    // a caller maps `purge`/`transfer`/`restore` onto its nearest write class
    // itself, so a new lifecycle verb cannot acquire a widening path here just
    // by being spelled into a wider union.
    const everyOperation: AuthoredRowWriteOperation[] = ['update', 'delete'];
    // @ts-expect-error `select` is a read class — this surface answers writes only
    const notAWriteOperation: AuthoredRowWriteOperation = 'select';
    expect(everyOperation).toHaveLength(2);
    expect(notAWriteOperation).toBe('select');
  });

  it('checkAuthoredRowWrite is OPTIONAL — absence is the fail-closed default (compile-time)', () => {
    // THE structural pin behind "a deployment without this method behaves
    // byte-for-byte as today". Declaring it optional is what makes that a
    // property of the TYPE rather than a promise in prose: a security service
    // that predates the method still satisfies the contract, and TypeScript
    // forces every consumer to handle the absent case instead of calling into
    // `undefined` at runtime.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.checkAuthoredRowWrite).toBe('undefined');

    // …and a consumer cannot forget: the unguarded call does not compile.
    // Never invoked — its only job is to make the COMPILER prove the point
    // (invoking it would merely prove that JavaScript throws on `undefined()`,
    // which is the runtime symptom this declaration exists to prevent).
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.checkAuthoredRowWrite('deal', 'r1', 'update', {});
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    // The guarded form is the one that compiles, and it degrades to `undefined`
    // — which the caller reads as `abstain` (see the case below).
    expect(withoutIt.checkAuthoredRowWrite?.('deal', 'r1', 'update', {})).toBeUndefined();
  });

  it('admit is a positive measurement; every other outcome is abstain', async () => {
    // `admit` means "an app-authored, non-floor policy matches this row for
    // this operation" — it never means "the write is permitted" (CRUD, the
    // tenant wall, sharing and the post-image check all still apply), and it is
    // never reported for a reason the implementation did not measure.
    const admitting = makeService({
      checkAuthoredRowWrite: async (_object, recordId) =>
        recordId === 'r_open' ? 'admit' : 'abstain',
    });
    await expect(admitting.checkAuthoredRowWrite?.('deal', 'r_open', 'update', { userId: 'u1' }))
      .resolves.toBe('admit');
    // The #5493 probe E-A shape: a row a platform-floor policy would admit, but
    // no authored policy names. The verdict is `abstain`, never `admit`.
    await expect(admitting.checkAuthoredRowWrite?.('deal', 'r_transferred', 'update', { userId: 'u1' }))
      .resolves.toBe('abstain');

    // Fail-closed, and it is the INVERSE of SharingWriteVerdict's: there a
    // failed lookup must be `deny` because `abstain` hands the decision on;
    // here the caller uses `admit` to WIDEN, so the answer that changes nothing
    // is `abstain`. The method returns a verdict rather than throwing.
    const failing = makeService({ checkAuthoredRowWrite: async () => 'abstain' });
    await expect(failing.checkAuthoredRowWrite?.('deal', 'r_open', 'update', { userId: 'u1' }))
      .resolves.toBe('abstain');

    // Absence and `abstain` are ONE instruction to the caller, which is what
    // lets a consumer collapse feature detection and the verdict into a single
    // non-widening branch.
    const absent = makeService();
    const verdict = (await absent.checkAuthoredRowWrite?.('deal', 'r_open', 'update', {})) ?? 'abstain';
    expect(verdict).toBe('abstain');
  });

  it('getAuthoredRowWriteFilter is OPTIONAL, verb-typed, and its absence widens nothing', async () => {
    // [#37535] The filter-shaped twin of `checkAuthoredRowWrite`. Optional for
    // the same reason: a security service that predates it still satisfies the
    // contract, and a consumer must feature-detect before calling it.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.getAuthoredRowWriteFilter).toBe('undefined');
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.getAuthoredRowWriteFilter('deal', 'update', {});
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');
    // Absence and `undefined` are one instruction: no scope is added.
    expect(await withoutIt.getAuthoredRowWriteFilter?.('deal', 'update', {})).toBeUndefined();

    // The operation axis is the verdict's own: the two RLS write classes.
    type Operation = Parameters<NonNullable<ISecurityService['getAuthoredRowWriteFilter']>>[1];
    expectTypeOf<Operation>().toEqualTypeOf<AuthoredRowWriteOperation>();
    // @ts-expect-error `select` is a read class — this surface answers writes only
    const notAWrite: Operation = 'select';
    expect(notAWrite).toBe('select');

    // An implementation answers a filter for the verb it is asked about.
    const serving = makeService({
      getAuthoredRowWriteFilter: async (_object, operation) =>
        operation === 'update' ? { stage: 'open' } : undefined,
    });
    expect(await serving.getAuthoredRowWriteFilter?.('deal', 'update', { userId: 'u1' })).toEqual({ stage: 'open' });
    expect(await serving.getAuthoredRowWriteFilter?.('deal', 'delete', { userId: 'u1' })).toBeUndefined();
  });

  it('explain accepts a record-scoped request and an explicit target user', async () => {
    const seen: unknown[] = [];
    const service = makeService({
      explain: async (request) => { seen.push(request); return {} as any; },
    });
    await service.explain(
      { object: 'deal', operation: 'update', userId: 'u2', recordId: 'r1' },
      { userId: 'admin' },
    );
    expect(seen[0]).toEqual({ object: 'deal', operation: 'update', userId: 'u2', recordId: 'r1' });
  });

  it('explain accepts a batch request: recordIds is the wire schema\'s member, typed as a list of ids', async () => {
    expectTypeOf<ExplainAccessRequest['recordIds']>()
      .toEqualTypeOf<z.input<typeof ExplainRequestSchema>['recordIds']>();
    expectTypeOf<ExplainAccessRequest['recordIds']>().toEqualTypeOf<string[] | undefined>();

    const seen: ExplainAccessRequest[] = [];
    const service = makeService({
      explain: async (request) => { seen.push(request); return {} as any; },
    });
    // The literal compiling is the point: before the contract declared the
    // member, this call was an excess-property error.
    await service.explain(
      { object: 'deal', operation: 'read', recordIds: ['r1', 'r2', 'r1'] },
      { userId: 'admin' },
    );
    expect(seen[0]?.recordIds).toEqual(['r1', 'r2', 'r1']);

    // A bare id is the singular selector's job, not a one-element batch.
    // @ts-expect-error — `recordIds` is a list, never a lone string.
    const bare: ExplainAccessRequest = { object: 'deal', operation: 'read', recordIds: 'r1' };
    expect(bare.object).toBe('deal');
  });

  it('contributeOwnershipFloorAlternates is OPTIONAL — absence is typed, and an alternate names exactly one floor limb', () => {
    // A security service without the seam still satisfies the contract.
    // Absence leaves the floor in force, which is the fail-closed direction:
    // the contributor's wider rule stays unreachable and nothing is widened.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.contributeOwnershipFloorAlternates).toBe('undefined');

    const alternate: OwnershipFloorAlternate = {
      name: 'sys_attachment_parent_editor_delete',
      object: 'sys_attachment',
      operation: 'delete',
      using: 'id != null',
    };

    // The unguarded call does not compile. Never invoked.
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a contributor must feature-detect first
      withoutIt.contributeOwnershipFloorAlternates('com.example.plugin', [alternate]);
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    // The shape a contributor writes: feature-detect, then contribute; the
    // absent branch is a defined outcome rather than a crash.
    const contribute = (svc: ISecurityService) => {
      if (typeof svc.contributeOwnershipFloorAlternates !== 'function') return 'no-seam';
      svc.contributeOwnershipFloorAlternates('com.example.plugin', [alternate]);
      return 'contributed';
    };
    expect(contribute(withoutIt)).toBe('no-seam');

    const received: unknown[] = [];
    const withIt = makeService({
      contributeOwnershipFloorAlternates: (plugin, alternates) => {
        received.push([plugin, alternates]);
      },
    });
    expect(contribute(withIt)).toBe('contributed');
    expect(received).toEqual([['com.example.plugin', [alternate]]]);

    // The operation is ONE floor limb. `all` would relieve both limbs at once,
    // and each limb is its own decision, so the type does not admit it.
    const notOneLimb: OwnershipFloorAlternate = {
      ...alternate,
      // @ts-expect-error `all` is not one floor limb — contribute `update` or `delete`
      operation: 'all',
    };
    expect(notOneLimb.operation).toBe('all');
  });

  it('contributePlatformBaselineSet is OPTIONAL — absence is typed, and a contribution carries read and create only', () => {
    // A security service without the seam still satisfies the contract.
    // Absence leaves the baseline as it was, which is the fail-closed
    // direction: members hold no grant on the contributor's objects.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.contributePlatformBaselineSet).toBe('undefined');

    const set: PlatformBaselineSetContribution = {
      name: 'storage_attachment_member',
      label: 'Attachments',
      objects: { sys_attachment: { allowRead: true, allowCreate: true } },
    };

    // The unguarded call does not compile. Never invoked.
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a contributor must feature-detect first
      withoutIt.contributePlatformBaselineSet('com.example.service', set);
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    const contribute = (svc: ISecurityService) => {
      if (typeof svc.contributePlatformBaselineSet !== 'function') return 'no-seam';
      return svc.contributePlatformBaselineSet('com.example.service', set).joined ? 'joined' : 'not-joined';
    };
    expect(contribute(withoutIt)).toBe('no-seam');
    const withIt = makeService({ contributePlatformBaselineSet: (_c, s) => ({ name: s.name, joined: true }) });
    expect(contribute(withIt)).toBe('joined');

    // The type admits read and create only; an elevated bit and a row policy do not compile.
    const withEdit: PlatformBaselineSetContribution = {
      ...set,
      // @ts-expect-error `allowEdit` is not a bit a platform baseline set carries
      objects: { sys_attachment: { allowRead: true, allowEdit: true } },
    };
    expect(withEdit.name).toBe(set.name);
    const withRowPolicy: PlatformBaselineSetContribution = {
      ...set,
      // @ts-expect-error a platform baseline set carries no row policy
      rowLevelSecurity: [],
    };
    expect(withRowPolicy.name).toBe(set.name);
  });

  it('checkControlledByParentWrite is OPTIONAL — absence is typed, and it means no master check, not allow', async () => {
    // A security service without the member still satisfies the contract, and
    // a consumer cannot reach the master check without handling the absent
    // case first.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.checkControlledByParentWrite).toBe('undefined');

    // The unguarded call does not compile. Never invoked: its only job is to
    // make the COMPILER prove the point.
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a consumer must feature-detect first
      withoutIt.checkControlledByParentWrite('order_line', 'r1', { userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    // The shape a gate writes. Absence proceeds, because the parent's own
    // update meets no master check there either, and it is reported as its own
    // state: nothing measured the master, so it is never relabelled `allow`.
    const gate = async (svc: ISecurityService) => {
      if (typeof svc.checkControlledByParentWrite !== 'function') return 'no-master-check';
      const answer = await svc.checkControlledByParentWrite('order_line', 'r1', { userId: 'u1' });
      return answer.outcome === 'allow' || answer.outcome === 'not_applicable' ? 'proceed' : 'refuse';
    };
    await expect(gate(withoutIt)).resolves.toBe('no-master-check');

    const seen: unknown[] = [];
    const withIt = makeService({
      checkControlledByParentWrite: async (object, recordId, context) => {
        seen.push([object, recordId, context]);
        return { outcome: 'deny', leg: 'record_sharing' };
      },
    });
    await expect(gate(withIt)).resolves.toBe('refuse');
    expect(seen).toEqual([['order_line', 'r1', { userId: 'u1' }]]);
    await expect(gate(makeService({ checkControlledByParentWrite: async () => ({ outcome: 'allow' }) })))
      .resolves.toBe('proceed');
  });

  it('ControlledByParentWriteOutcome: deny names its leg, unresolvable its reason, and neither arm can omit it (compile-time)', () => {
    const everyOutcome: ControlledByParentWriteOutcome[] = [
      { outcome: 'allow' },
      { outcome: 'deny', leg: 'object_permission' },
      { outcome: 'not_applicable' },
      { outcome: 'unresolvable', reason: 'record_not_found' },
    ];
    expect(everyOutcome).toHaveLength(4);

    // A refusal with no leg, and a non-verdict with no reason, are not
    // outcomes: the union holds each field to its arm.
    // @ts-expect-error a `deny` must name the leg that refused
    const denyWithoutLeg: ControlledByParentWriteOutcome = { outcome: 'deny' };
    // @ts-expect-error an `unresolvable` must name why no verdict was reached
    const unresolvableWithoutReason: ControlledByParentWriteOutcome = { outcome: 'unresolvable' };
    expect([denyWithoutLeg, unresolvableWithoutReason]).toHaveLength(2);

    // `abstain` is the sharing verdict's state, not this check's: the object
    // either has no master check (`not_applicable`) or the check answers.
    // @ts-expect-error `abstain` is not an outcome of the master-detail check
    const notAnOutcome: ControlledByParentWriteOutcome = { outcome: 'abstain' };
    expect(notAnOutcome.outcome).toBe('abstain');

    // Both vocabularies are closed, so a consumer branches on a value and
    // never parses the refusal's prose.
    const everyLeg: ControlledByParentWriteDenialLeg[] = [
      'object_permission',
      'row_level_security',
      'record_sharing',
      'master_chain',
    ];
    const everyReason: ControlledByParentWriteUnresolvedReason[] = [
      'master_detail_relation_missing',
      'record_not_found',
      'master_reference_missing',
    ];
    expect(everyLeg).toHaveLength(4);
    expect(everyReason).toHaveLength(3);
    // A store fault is a REJECTION with its own status, never a reason here.
    // @ts-expect-error a store fault rejects; it is not a reason the check gives
    const faultIsNotAReason: ControlledByParentWriteUnresolvedReason = 'store_fault';
    expect(faultIsNotAReason).toBe('store_fault');

    // An exhaustive consumer: every arm is handled, and a fifth arm added to
    // the union would stop this switch compiling at the `never` line.
    const decide = (answer: ControlledByParentWriteOutcome): 'proceed' | 'refuse' => {
      switch (answer.outcome) {
        case 'allow':
        case 'not_applicable':
          return 'proceed';
        case 'deny':
        case 'unresolvable':
          return 'refuse';
        default: {
          const unhandled: never = answer;
          return unhandled;
        }
      }
    };
    expect(everyOutcome.map(decide)).toEqual(['proceed', 'refuse', 'proceed', 'refuse']);
  });

  it('checkControlledByParentWrite: a store fault REJECTS with its own status, and a gate propagates it', async () => {
    // The check lets a read fault propagate rather than report it as an
    // access answer, so the member rejects with the engine's own error. A gate
    // that propagates the rejection keeps the declared 503; one that caught it
    // into `deny` would answer an outage as a refusal, and one that caught it
    // into `allow` would fail open.
    const outage = Object.assign(new Error('datasource unavailable'), {
      code: 'ERR_DATASOURCE_UNAVAILABLE',
      status: 503,
    });
    const failing = makeService({
      checkControlledByParentWrite: async () => {
        throw outage;
      },
    });
    const gate = async (svc: ISecurityService) => {
      if (typeof svc.checkControlledByParentWrite !== 'function') return 'no-master-check';
      const answer = await svc.checkControlledByParentWrite('order_line', 'r1', { userId: 'u1' });
      return answer.outcome === 'allow' || answer.outcome === 'not_applicable' ? 'proceed' : 'refuse';
    };
    await expect(gate(failing)).rejects.toMatchObject({ code: 'ERR_DATASOURCE_UNAVAILABLE', status: 503 });

    // A non-verdict is an outcome, and the gate refuses on it: a record whose
    // access IS derived from a master and whose check reached no verdict is
    // not a record nothing refuses.
    const missingRow = makeService({
      checkControlledByParentWrite: async () => ({ outcome: 'unresolvable', reason: 'record_not_found' }),
    });
    await expect(gate(missingRow)).resolves.toBe('refuse');
  });

  it('describeEffectiveAccess is OPTIONAL — absence is typed, and it means the read is not served (compile-time)', async () => {
    // A security service that predates the read still satisfies the contract;
    // a caller feature-detects and answers "not served", never an empty list:
    // "no permission sets" is a claim about the user, absence is not.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.describeEffectiveAccess).toBe('undefined');
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a caller must feature-detect first
      withoutIt.describeEffectiveAccess('u2', { userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');
    // @ts-expect-error `describeEffectiveAccess` is OPTIONAL — not a required member
    const notRequired: RequiredMember = 'describeEffectiveAccess';
    expect(notRequired).toBe('describeEffectiveAccess');

    const answer: EffectiveAccess = {
      userId: 'u2',
      organizationId: 'org_1',
      positions: ['org_member', 'sales_rep', 'everyone'],
      // The resolver's order: grant rows, position-bound sets, derived names, the human baseline.
      // `member_default` is bound to `everyone`, a held position, so it sits in the
      // position-bound slot (origin `default`), before any derived name.
      permissionSets: [
        { name: 'sales_user', origins: [{ kind: 'direct' }, { kind: 'position', position: 'sales_rep' }] },
        { name: 'member_default', origins: [{ kind: 'default' }] },
        { name: 'ai_seat', origins: [{ kind: 'derived', source: 'ai_access' }] },
      ],
    };
    const withIt = makeService({ describeEffectiveAccess: async () => answer });
    await expect(withIt.describeEffectiveAccess?.('u2', { userId: 'u1' })).resolves.toEqual(answer);
  });

  it('describeCompanyCoverage is OPTIONAL, and "not told" is `null`, apart from "covers none" (compile-time)', async () => {
    const withoutIt: ISecurityService = makeService();
    // @ts-expect-error possibly undefined — a caller must feature-detect first
    const mustNotCompileWithoutAGuard = () => withoutIt.describeCompanyCoverage({ unitIds: ['bu_1'] }, { userId: 'u1' });
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    const answer: CompanyCoverageAnswer = {
      organizationId: 'org_1',
      units: [
        { unitId: 'bu_east', coverage: { companyIds: ['bu_east'] } },
        { unitId: 'bu_finance', coverage: { companyIds: [] } },
        { unitId: 'bu_hidden', coverage: null },
      ],
      users: [{ userId: 'u2', coverage: null }],
      companies: [{ id: 'bu_east', name: 'East' }],
    };
    const withIt = makeService({ describeCompanyCoverage: async () => answer });
    await expect(withIt.describeCompanyCoverage?.({ unitIds: ['bu_east'] }, { userId: 'u1' })).resolves.toEqual(answer);
    expectTypeOf<CompanyCoverageAnswer['users'][number]['coverage']>().toEqualTypeOf<PostCompanyCoverage | null>();
  });

  it('EffectiveAccess: four closed origins, a position names its position, a derived origin its closed source (compile-time)', () => {
    const everyOrigin: EffectivePermissionSetOrigin[] = [
      { kind: 'direct' },
      { kind: 'position', position: 'sales_rep' },
      { kind: 'default' },
      { kind: 'derived', source: 'platform_admin_config' },
      { kind: 'derived', source: 'ai_access' },
    ];
    expect(everyOrigin).toHaveLength(5);
    // @ts-expect-error a `position` origin must name the position
    const positionWithoutName: EffectivePermissionSetOrigin = { kind: 'position' };
    // @ts-expect-error the vocabulary is closed: direct, position, default or derived
    const notAnOrigin: EffectivePermissionSetOrigin = { kind: 'inherited' };
    // @ts-expect-error a `derived` origin must name the standing that confers it
    const derivedWithoutSource: EffectivePermissionSetOrigin = { kind: 'derived' };
    // @ts-expect-error the derived sources are closed: the configured platform administrators or `sys_user.ai_access`
    const notASource: EffectivePermissionSetOrigin = { kind: 'derived', source: 'api_key_scope' };
    expect([positionWithoutName, notAnOrigin, derivedWithoutSource, notASource]).toHaveLength(4);

    expectTypeOf<EffectivePermissionSet>().toEqualTypeOf<{
      name: string;
      origins: EffectivePermissionSetOrigin[];
    }>();
    expectTypeOf<EffectiveAccess>().toEqualTypeOf<{
      userId: string;
      organizationId: string | null;
      positions: string[];
      permissionSets: EffectivePermissionSet[];
    }>();
    expectTypeOf<NonNullable<ISecurityService['describeEffectiveAccess']>>().toEqualTypeOf<
      (userId: string, callerContext?: SecurityContext) => Promise<EffectiveAccess>
    >();

    // An exhaustive consumer: a fifth origin kind, or a third derived source,
    // added to the union would stop this switch compiling at a `never` line.
    const sourceLabel = (source: Extract<EffectivePermissionSetOrigin, { kind: 'derived' }>['source']): string => {
      switch (source) {
        case 'platform_admin_config':
          return 'configured platform administrator';
        case 'ai_access':
          return 'AI seat';
        default: {
          const unhandled: never = source;
          return unhandled;
        }
      }
    };
    const label = (o: EffectivePermissionSetOrigin): string => {
      switch (o.kind) {
        case 'direct':
          return 'direct';
        case 'position':
          return `position:${o.position}`;
        case 'default':
          return 'default';
        case 'derived':
          return `derived:${sourceLabel(o.source)}`;
        default: {
          const unhandled: never = o;
          return unhandled;
        }
      }
    };
    expect(everyOrigin.map(label)).toEqual([
      'direct',
      'position:sales_rep',
      'default',
      'derived:configured platform administrator',
      'derived:AI seat',
    ]);
  });

  it('reopenAudienceBindingSuggestion is OPTIONAL — absence leaves every dismissal standing (compile-time)', async () => {
    // A security service that predates the re-open door still satisfies the
    // contract; a caller must feature-detect and answer "not served", never
    // call into `undefined`. Absence re-opens nothing, so it grants nothing.
    const withoutIt: ISecurityService = makeService();
    expect(typeof withoutIt.reopenAudienceBindingSuggestion).toBe('undefined');
    const mustNotCompileWithoutAGuard = () =>
      // @ts-expect-error possibly undefined — a caller must feature-detect first
      withoutIt.reopenAudienceBindingSuggestion({}, 'sug_1');
    expect(typeof mustNotCompileWithoutAGuard).toBe('function');

    const withIt = makeService({
      reopenAudienceBindingSuggestion: async (_ctx, id) => ({ suggestion: { id, status: 'pending' } }),
    });
    await expect(withIt.reopenAudienceBindingSuggestion?.({ userId: 'u1' }, 'sug_1'))
      .resolves.toEqual({ suggestion: { id: 'sug_1', status: 'pending' } });
  });
});

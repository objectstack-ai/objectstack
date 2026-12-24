// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every member of the `security` service this plugin registers is either
 * DECLARED on `ISecurityService` (`@objectstack/spec/contracts`) or listed in
 * this file's ledger with a reason. A served member in neither turns this pin
 * red, by name.
 *
 * ## Why this pin exists
 *
 * The registered object is two pieces. The literal is typed against
 * `ISecurityService`, so the compiler refuses any member the contract does not
 * declare. The extension is merged on with `Object.assign` beside it, and
 * nothing types that half against the contract. Two cross-package seams were
 * served from the extension while the contract did not declare them: the
 * overlay discard the REST route calls, and the ownership-floor alternate seam
 * `service-storage` calls at boot. A contract reader could not see that either
 * seam existed, what it refused, or that a caller must feature-detect it. Both
 * were declared (the overlay discard has since retired with its route); this
 * pin keeps the next one from going undeclared.
 *
 * ## How the declared list stays equal to the interface
 *
 * `DECLARED_MEMBERS` is a test-local list, not a spec export, held to
 * `keyof ISecurityService` by a `satisfies` clause. A member added to the
 * interface and not listed here fails to compile (missing property); a name
 * listed here that the interface does not declare fails to compile (excess
 * property); and each entry's `required` / `optional` tag must match the
 * interface. The compile half runs in this package's `typecheck`
 * (`tsconfig.test.json` compiles every test here); vitest does not type-check.
 * A runtime list exported from `packages/spec` would have grown the published
 * surface to serve one test, and it could still drift from the interface
 * unless something like this clause held it there.
 *
 * ## What it does NOT pin
 *
 * Declared-but-not-served is legal for an OPTIONAL member: the contract lets a
 * partial implementation omit one, and callers feature-detect. So the reverse
 * direction is used only as this pin's non-vacuity control: every REQUIRED
 * member must be among the enumerated members, which fails if the boot stopped
 * reaching the registration or the enumeration stopped seeing the members.
 * The one exception is `MUST_SERVE_OPTIONAL`: an optional member whose absence
 * its consumers read as a fallback that admits, which this plugin therefore
 * must keep serving.
 */

import { describe, it, expect, vi } from 'vitest';
import type { ISecurityService } from '@objectstack/spec/contracts';

import { SecurityPlugin } from './security-plugin.js';
import { OwnershipFloorAlternates } from './ownership-floor-alternates.js';
import { PlatformBaselineSets } from './platform-baseline-sets.js';

/** `optional` exactly when the interface declares the member with `?`. */
type DeclaredOptionality = {
  readonly [K in keyof ISecurityService]-?: object extends Pick<ISecurityService, K> ? 'optional' : 'required';
};

/** Every member `ISecurityService` declares — held equal to the interface by the compiler (see the header). */
const DECLARED_MEMBERS = {
  getReadFilter: 'required',
  getReadableFields: 'required',
  getMetadataReadableFields: 'optional',
  getMetadataReadableWithheldFields: 'optional',
  getQueryableFields: 'optional',
  getWritableFields: 'optional',
  getRecordFieldAccess: 'optional',
  resolvePermissionSetNames: 'required',
  resolvePermissionSetsForContext: 'optional',
  getEffectiveObjectPermissions: 'optional',
  describePositionGrants: 'optional',
  describeAccessOverview: 'optional',
  describeObjectAccess: 'optional',
  describePositionObjectAccess: 'optional',
  describePermissionSetUsage: 'optional',
  canExport: 'required',
  canReadObject: 'optional',
  hasWriteBypass: 'required',
  resolveWriteScope: 'required',
  resolveWriteDepth: 'optional',
  describeDelegationNarrowing: 'optional',
  checkAuthoredRowWrite: 'optional',
  getAuthoredRowWriteFilter: 'optional',
  checkControlledByParentWrite: 'optional',
  explain: 'required',
  explainOperations: 'optional',
  describeDelegableScope: 'required',
  describeEffectiveAccess: 'optional',
  listAudienceBindingSuggestions: 'required',
  confirmAudienceBindingSuggestion: 'required',
  dismissAudienceBindingSuggestion: 'required',
  reopenAudienceBindingSuggestion: 'optional',
  contributeOwnershipFloorAlternates: 'optional',
  contributePlatformBaselineSet: 'optional',
  organizationBoundaryFailure: 'optional',
} as const satisfies DeclaredOptionality;

/**
 * Members the registered service serves that are deliberately NOT part of the
 * contract — plugin-internal, no caller outside this package — each with the
 * reason. An entry here is a decision that a member stays off the contract; a
 * member another package calls is a contract, and belongs on
 * `ISecurityService` instead — except where a published contract places it
 * off `ISecurityService`, and the entry cites that contract. One such entry:
 * `canWriteObject`, which the `IAutomationService.dryRun` contract's
 * `FlowDryRunWritePermission` text names a method of this plugin's service
 * and not of `ISecurityService`.
 */
const SERVED_NOT_DECLARED: Readonly<Record<string, string>> = {
  canWriteObject:
    'the object-level write check a flow dry run asks (`@objectstack/service-automation`). The ' +
    '`IAutomationService.dryRun` contract (`FlowDryRunWritePermission`, packages/spec/src/contracts/' +
    'automation-service.ts) names it a method of this plugin\'s service and NOT of ISecurityService, so a ' +
    'kernel without this plugin has none and every write step answers `not_judged`',
};

/**
 * OPTIONAL members this plugin must SERVE, each with the reason its absence is
 * not harmless here. An optional member's absence is legal for the contract,
 * and its consumers read it as a declared fallback — so a plugin that stopped
 * serving one would not fail anywhere: every consumer would quietly take that
 * fallback. Listed here, a member that is no longer served turns this pin red
 * by name.
 */
const MUST_SERVE_OPTIONAL: Readonly<Partial<Record<keyof ISecurityService, string>>> = {
  checkControlledByParentWrite:
    'the sys_attachment and sys_comment parent gates read its absence as "no master-detail check composed" ' +
    'and ADMIT on a controlled_by_parent parent; this plugin runs that check on every by-id write, so it ' +
    'must serve it, or those gates write past the master the record\'s own update is refused by',
};

/**
 * Every member name the object exposes, along its whole prototype chain up to
 * (not including) `Object.prototype`, enumerable or not, symbols included. A
 * class-backed service keeps its methods on the prototype, where `Object.keys`
 * would see nothing and this pin would pass over zero members.
 */
function servedMembers(service: object): string[] {
  const names = new Set<string>();
  for (let o: object | null = service; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const key of Reflect.ownKeys(o)) {
      if (key === 'constructor') continue;
      names.add(typeof key === 'symbol' ? key.toString() : key);
    }
  }
  return [...names].sort();
}

/** Boot the real plugin far enough to register `security`, and return what it registered. */
async function registeredSecurityService(): Promise<object> {
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: {
      registerMiddleware: vi.fn(),
      getSchema: () => undefined,
    },
    metadata: {
      get: async () => undefined,
      list: async () => [],
    },
  };
  const registerService = vi.fn();
  const ctx: Record<string, unknown> = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin();
  await plugin.init(ctx as any);
  await plugin.start(ctx as any);
  const security = registerService.mock.calls.find((c: unknown[]) => c[0] === 'security')?.[1];
  if (security === null || typeof security !== 'object') {
    throw new Error('the plugin did not register a `security` service object');
  }
  return security;
}

describe('the registered `security` service serves only what ISecurityService declares', () => {
  it('every served member is declared on ISecurityService or ledgered here with a reason', async () => {
    const served = servedMembers(await registeredSecurityService());

    // Non-vacuity: the required members are served, so the enumeration below
    // is looking at the real object.
    const required = Object.entries(DECLARED_MEMBERS)
      .filter(([, optionality]) => optionality === 'required')
      .map(([name]) => name);
    expect(
      required.filter((name) => !served.includes(name)),
      'required ISecurityService members missing from the enumerated service',
    ).toEqual([]);

    const undeclared = served.filter(
      (name) => !Object.hasOwn(DECLARED_MEMBERS, name) && !Object.hasOwn(SERVED_NOT_DECLARED, name),
    );
    expect(
      undeclared,
      'served by the registered `security` service but neither declared on ISecurityService ' +
        '(packages/spec/src/contracts/security-service.ts) nor ledgered in SERVED_NOT_DECLARED with a reason',
    ).toEqual([]);
  });

  it('the ledger names only members that are served and not declared', async () => {
    const served = servedMembers(await registeredSecurityService());
    for (const [name, reason] of Object.entries(SERVED_NOT_DECLARED)) {
      expect(served, `ledger entry '${name}' is not served — delete it`).toContain(name);
      expect(Object.hasOwn(DECLARED_MEMBERS, name), `ledger entry '${name}' is declared — delete it`).toBe(false);
      expect(reason.trim().length, `ledger entry '${name}' carries no reason`).toBeGreaterThan(0);
    }
  });

  it('every optional member this plugin must serve is served, and is still declared optional', async () => {
    const served = servedMembers(await registeredSecurityService());
    for (const [name, reason] of Object.entries(MUST_SERVE_OPTIONAL)) {
      expect(DECLARED_MEMBERS[name as keyof typeof DECLARED_MEMBERS], `'${name}' is not declared optional`).toBe('optional');
      expect(reason!.trim().length, `'${name}' carries no reason`).toBeGreaterThan(0);
      expect(served, `'${name}' is no longer served: ${reason}`).toContain(name);
    }
  });

  it('the extension member is served with the signature the contract declares (compile-time)', () => {
    // The `Object.assign` half is not typed against the contract, so this
    // witness is: the contract's member type, implemented by delegating to
    // the function the registered member delegates to. A
    // parameter the contract hands over that the implementation cannot take,
    // or a result the implementation returns that the contract does not
    // promise, stops this file compiling. Never invoked.
    const contribute: NonNullable<ISecurityService['contributeOwnershipFloorAlternates']> = (plugin, alternates) =>
      new OwnershipFloorAlternates().contribute(plugin, alternates);
    expect(typeof contribute).toBe('function');

    const contributeSet: NonNullable<ISecurityService['contributePlatformBaselineSet']> = (contributor, set) => {
      const admitted = new PlatformBaselineSets().contribute(contributor, set, { baseline: [], shipped: [], registry: undefined });
      return { name: admitted.set.name, joined: admitted.joined };
    };
    expect(typeof contributeSet).toBe('function');
  });
});

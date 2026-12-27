// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Pays the lint root's first load at collection, never inside a clocked case.
import './__fixtures__/lint-root-preload.testkit.js';

/**
 * ADR-0150 D5, epic #31527 child G1 (#31691): `?package=X` on the by-name
 * metadata read is the EXACT qualifier — X's item with its bound overlay, or a
 * refusal naming every holder, never another package's item.
 *
 * BASE (measured on main 80c4c9a28 before this change, same fixture): the read
 * naming a package was the registry's prefer-local read, so `?package=gamma`
 * of a page only alpha and beta ship served alpha's (the first registered),
 * and `?package=gamma` of a page only alpha ships served alpha's.
 *
 * Scope: the types whose by-name readers consult `(package, name)` (E8's nine,
 * `registry.readsByPackage`). The CONTROLs pin what stays: a holder's own read,
 * a customization pair's read of its base's item (Studio's `?package=PAIR`,
 * ui carry-in 1), a row bound to the package, zero holders, and the types
 * outside the nine.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectStackProtocolImplementation, carryForwardRedactedValues, hasMetadataRedactor, redactMetadataItem } from '@objectstack/metadata-protocol';
import { declaredRefusalMessage, resolveThrownHttpError } from '@objectstack/types';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { SchemaRegistry } from './registry.js';
import { PACKAGE_SCOPED_READ_TYPES, PackageScopedNameRefusedError } from './package-scoped-read.js';
import { ENGINE_FUNCTION_TYPE, NAMESPACE_SCOPED_BARE_NAME_TYPES, PACKAGE_SCOPED_TYPES } from '@objectstack/core';
import { MetadataTypeSchema, getMetadataTypeRedactor, registerMetadataTypeRedactor } from '@objectstack/spec/kernel';

/** ADR-0150's covered types whose by-name readers no child of the epic has wired yet. */
const UNWIRED_COVERED_TYPES = PACKAGE_SCOPED_TYPES.filter(
  (type) => !(PACKAGE_SCOPED_READ_TYPES as readonly string[]).includes(type),
);

const A = 'com.acme.alpha';
const B = 'com.acme.beta';
const C = 'com.acme.gamma';
const PAIR_A = `${A}.custom`;

const manifest = (id: string) => ({
  id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()!,
}) as never;

let registry: SchemaRegistry;
let protocol: ObjectStackProtocolImplementation;
/** The engine double `protocol` reads; its registry is the real `SchemaRegistry`. */
let engine: Record<string, unknown>;
/** Stored `sys_metadata` rows the engine double answers. */
let rows: Array<Record<string, unknown>>;

const ship = (type: string, name: string, packageId: string) =>
  registry.registerItem(type, { name, label: `${packageId.split('.').pop()} ${type}` }, 'name' as never, packageId);
const envItem = (type: string, name: string) =>
  registry.registerItem(type, { name, label: `env ${type}`, _provenance: 'org' }, 'name' as never);
const labelOf = (answer: unknown) => (answer as { item?: { label?: string } } | undefined)?.item?.label;

/**
 * [#32162] A permission set keeps one holder per deployment until its install
 * rule narrows to the namespace (#31698 PR-2), so the registry refuses a second
 * package's set of a name. The two-holder reads below are the state that rule
 * opens: the security catalog's holder check is answered empty for this
 * registry (the #31698 step-0 probe's switch), and nothing else changes.
 */
const admitSecondPermissionHolder = () =>
  vi.spyOn(registry as unknown as { securityCatalogHoldersOtherThan: () => unknown[] }, 'securityCatalogHoldersOtherThan')
    .mockReturnValue([]);

// The engine double: equality and `$in`, and nothing else — any other
// operator or combinator is refused loudly rather than read as a field.
const matches = (row: Record<string, unknown>, where: Record<string, unknown> | undefined) =>
  Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`engine double: logical operator ${k} is not implemented`);
    if (v !== null && typeof v === 'object') {
      const ops = Object.keys(v);
      if (ops.length !== 1 || ops[0] !== '$in' || !Array.isArray((v as { $in?: unknown }).$in)) {
        throw new Error(`engine double: operator ${ops.join(', ')} is not implemented`);
      }
      return (v as { $in: unknown[] }).$in.includes(row[k]);
    }
    return (row[k] ?? null) === v;
  });

async function refusalOf(read: () => unknown): Promise<PackageScopedNameRefusedError> {
  try {
    await read();
  } catch (err) {
    expect(err, 'the read refuses').toBeInstanceOf(PackageScopedNameRefusedError);
    return err as PackageScopedNameRefusedError;
  }
  throw new Error('the read answered; a refusal was expected');
}

beforeEach(() => {
  rows = [];
  registry = new SchemaRegistry({ multiTenant: false });
  const pick = (opts?: { where?: Record<string, unknown>; limit?: number }) => {
    const hits = rows.filter((r) => matches(r, opts?.where));
    return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
  };
  engine = {
    registry,
    find: vi.fn(async (_object: string, opts?: { where?: Record<string, unknown>; limit?: number }) => pick(opts)),
    findOne: vi.fn(async (object: string, opts?: { where?: Record<string, unknown> }) => {
      assertEngineFindOnePredicate(object, opts as never);
      return pick(opts)[0] ?? null;
    }),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue([]),
  };
  protocol = new ObjectStackProtocolImplementation(engine as never);
  for (const id of [A, B, C]) registry.installPackage(manifest(id), 'code');
});

describe('narrowing — `?package=X` for a name X does not hold is refused, naming every holder', () => {
  it('two holders, a third package named: 409 RESOURCE_CONFLICT naming both (BASE: served alpha\'s)', async () => {
    ship('page', 'home', A);
    ship('page', 'home', B);
    const err = await refusalOf(() => protocol.getMetaItem({ type: 'page', name: 'home', packageId: C }));
    expect([err.code, err.status, err.refusal.reason, err.refusal.callerPackageId])
      .toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier', C]);
    expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
    expect(err.message).toContain(`is not held by package "${C}"`);
    expect(err.message).toContain(`package "${A}"`);
    expect(err.message).toContain(`package "${B}"`);
  });

  it('one holder, another package named: refused naming it (BASE: served alpha\'s)', async () => {
    ship('dashboard', 'sales', A);
    const err = await refusalOf(() => protocol.getMetaItem({ type: 'dashboard', name: 'sales', packageId: C }));
    expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }]);
  });

  it('the environment\'s own item, a package named: refused naming the environment', async () => {
    envItem('report', 'pipeline');
    const err = await refusalOf(() => protocol.getMetaItem({ type: 'report', name: 'pipeline', packageId: A }));
    expect(err.refusal.candidates).toEqual([{ kind: 'environment' }]);
  });

  it('both faces refuse alike', async () => {
    ship('page', 'home', A);
    await refusalOf(() => protocol.getMetaItemForExecution({ type: 'page', name: 'home', packageId: C }));
  });

  it('the refusal crosses a wire door as 409 with the candidates\' sentence, never 404 or 500', async () => {
    ship('page', 'home', A);
    ship('page', 'home', B);
    const err = await refusalOf(() => protocol.getMetaItem({ type: 'page', name: 'home', packageId: C }));
    const answer = resolveThrownHttpError(err, 500);
    expect([answer.status, answer.code]).toEqual([409, 'RESOURCE_CONFLICT']);
  });
});

describe('CONTROL — what the exact qualifier keeps serving', () => {
  it('each holder of a two-holder name reads its own item', async () => {
    ship('page', 'home', A);
    ship('page', 'home', B);
    expect(labelOf(await protocol.getMetaItem({ type: 'page', name: 'home', packageId: A }))).toBe('alpha page');
    expect(labelOf(await protocol.getMetaItem({ type: 'page', name: 'home', packageId: B }))).toBe('beta page');
  });

  it('the second-registered holder reads its own item when the first holds the bare slot\'s first composite', async () => {
    ship('app', 'console', A);
    ship('app', 'console', B);
    expect(labelOf(await protocol.getMetaItem({ type: 'app', name: 'console', packageId: B }))).toBe('beta app');
  });

  it('Studio\'s pair read (ui carry-in 1): `?package=PAIR` of a base-held item answers the base\'s item', async () => {
    ship('dashboard', 'sales', A);
    ship('dashboard', 'sales', B);
    expect(labelOf(await protocol.getMetaItem({ type: 'dashboard', name: 'sales', packageId: PAIR_A }))).toBe('alpha dashboard');
  });

  it('Studio\'s pair read: the base\'s item, even when another package registered the name first', async () => {
    // The layer below is the prefer-local read: no bare slot, no composite of
    // the pair, so it answers the FIRST composite — beta's. The admitted
    // address names alpha (the base the pair customizes), so alpha's is served.
    ship('dashboard', 'sales', B);
    ship('dashboard', 'sales', A);
    expect(labelOf(await protocol.getMetaItem({ type: 'dashboard', name: 'sales', packageId: PAIR_A }))).toBe('alpha dashboard');
  });

  it('Studio\'s pair read (ui carry-in 1): the pair\'s declared override row is served at the pair', async () => {
    ship('page', 'home', A);
    rows.push({
      type: 'page', name: 'home', state: 'active', package_id: PAIR_A,
      metadata: JSON.stringify({ name: 'home', label: 'pair override', overrides: { package: A } }),
    });
    expect(labelOf(await protocol.getMetaItem({ type: 'page', name: 'home', packageId: PAIR_A }))).toBe('pair override');
  });

  it('a pair\'s added member (a row bound to the pair, no code holder) is served at the pair', async () => {
    rows.push({
      type: 'page', name: 'extra', state: 'active', package_id: PAIR_A,
      metadata: JSON.stringify({ name: 'extra', label: 'pair page' }),
    });
    expect(labelOf(await protocol.getMetaItem({ type: 'page', name: 'extra', packageId: PAIR_A }))).toBe('pair page');
  });

  it('zero holders stays not-found, never a refusal', async () => {
    expect((await protocol.getMetaItem({ type: 'page', name: 'nothing', packageId: A }))?.item).toBeUndefined();
  });

  it('a type outside the nine (view) keeps the prefer-local read at its holder; [#34247] a package holding none is refused naming the holder (BASE: alpha\'s)', async () => {
    registry.registerItem('view', { name: 'all', label: 'alpha view' }, 'name' as never, A);
    expect(labelOf(await protocol.getMetaItem({ type: 'view', name: 'all', packageId: A }))).toBe('alpha view');
    const err = await refusalOf(() => protocol.getMetaItem({ type: 'view', name: 'all', packageId: C }));
    expect([err.code, err.status, err.refusal.reason, err.refusal.candidates]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier', [{ kind: 'package', packageId: A }]]);
  });

  it('a read naming no package is E8\'s, unchanged', async () => {
    ship('page', 'solo', A);
    expect(labelOf(await protocol.getMetaItem({ type: 'page', name: 'solo' }))).toBe('alpha page');
  });
});

describe('[#31699] a bundled type (email_template): the exact qualifier reads a member addition and a pair\'s member as the package\'s own', () => {
  const D = 'com.acme.alphaaddon';
  /** One member of `packageId`'s bundle `welcome` (its composite slot). */
  const tpl = (locale: string, packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale,
    subject: `${packageId.split('.').pop()} ${locale}`, bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const read = (packageId: string, member?: string) => protocol.getMetaItem({
    type: 'email_template', name: 'welcome', packageId, ...(member !== undefined ? { member } : {}),
  } as never);

  beforeEach(() => {
    registry.installPackage({ ...(manifest(D) as object), dependencies: { [A]: '^1.0.0' } } as never, 'code');
  });

  it('a dependent\'s added member (a locale its base does not ship): naming the dependent is admitted at that member; naming no member is naming en-US, which the dependent does not hold', async () => {
    tpl('en-US', A);
    tpl('fr-FR', D);
    // R2: the addition holds no name for a bare read, so a caller with no package reads alpha's.
    expect(registry.packageScopedHoldersOf('email_template', 'welcome')).toEqual([A]);
    expect(labelOf(await read(D, 'fr-FR'))).toBe('alphaaddon fr-FR');
    // [#34682] The read that names no member addresses the canonical member
    // (the member selector's declared sentence: naming the canonical value is
    // the same request), so at the dependent's address it answers as
    // `?member=en-US` does: absent, and never `not-held-by-qualifier`. FROM
    // (`main` d947a93cf8): it served the dependent's `fr-FR` (the holder's
    // first member, asked with no member).
    const bare = await read(D);
    const named = await read(D, 'en-US');
    const itemOf = (answer: unknown) => (answer as { item?: unknown } | undefined)?.item;
    expect([itemOf(bare), itemOf(named)]).toEqual([undefined, undefined]);
  });

  it.each(['app', 'page', 'dashboard', 'report', 'book', 'analytics_cube', 'tool', 'skill', 'agent'])(
    'CONTROL — %s (no bundle member): the holders the qualifier asks with itself as caller are the holders it asked before',
    (type) => {
      ship(type, 'home', A);
      ship(type, 'home', B);
      expect(registry.packageScopedHoldersOf(type, 'home', C)).toEqual(registry.packageScopedHoldersOf(type, 'home'));
      expect(registry.packageScopedHoldersOf(type, 'home', C)).toEqual([A, B]);
    },
  );

  it('CONTROL — the addition is still the dependent\'s only: naming the base does not serve it, naming a third package is refused naming the base', async () => {
    tpl('en-US', A);
    tpl('fr-FR', D);
    expect((await read(A, 'fr-FR'))?.item).toBeUndefined();
    const err = await refusalOf(() => read(C, 'fr-FR'));
    expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }]);
  });

  it('the pair\'s added member is served on its base\'s address, stamped with the pair (#28802 ruling A), when the pair is installed', async () => {
    registry.installPackage(manifest(PAIR_A), 'code');
    tpl('en-US', A);
    rows.push({
      type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR_A, bundle_member: 'fr-FR',
      metadata: JSON.stringify({ name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>' }),
    });
    const answer = await read(A, 'fr-FR');
    expect(labelOf(answer)).toBe('pair fr-FR');
    expect((answer as { item?: { _packageId?: string } }).item?._packageId).toBe(PAIR_A);
    // CONTROL: the base's own member.
    expect(labelOf(await read(A, 'en-US'))).toBe('alpha en-US');
  });

  it('CONTROL — another package\'s stored member is never served on the base\'s address', async () => {
    tpl('en-US', A);
    rows.push({
      type: 'email_template', name: 'welcome', state: 'active', package_id: B, bundle_member: 'fr-FR',
      metadata: JSON.stringify({ name: 'welcome', label: 'beta fr-FR', locale: 'fr-FR', subject: 'beta fr-FR', bodyHtml: '<p>b</p>' }),
    });
    expect((await read(A, 'fr-FR'))?.item).toBeUndefined();
  });
});

/**
 * ADR-0150 D3/D5, epic #31527 (#32076): on an engine whose registry has no
 * package-scoped resolver slice, a by-name read of a type ADR-0150 addresses by
 * `(package, name)` fails closed — `501 NOT_IMPLEMENTED` naming the cause —
 * instead of falling back to `getItem`'s first match.
 *
 * The fixture is this file's: the same `SchemaRegistry` and stored rows, read
 * through a view of the registry that hides the five slice reads, so the only
 * difference between the two protocols is the slice. BASE (main ff04ad81, the
 * same fixture): every refused read below answered alpha's item, the first
 * registered; the `?package=` read for a name alpha and beta hold, naming gamma,
 * served alpha's.
 */
// [#34682] Naming no member is naming the canonical member (the member
// selector's declared sentence in `packages/spec/src/api/protocol.zod.ts`:
// "naming the canonical value is the same request"). A base that ships its
// bundle in `fr-FR` only, beside another package that ships `en-US`, answers
// the read naming no member at its address exactly as it answers `?member=en-US`:
// absent, on the plain read and the layered read, at `?package=BASE` and
// through the face's re-address to the served holder (`servedHolderAddressOf`,
// beside a disabled holder). FROM (`main` d947a93cf8): the exact qualifier
// swapped the other package's `en-US` for the base's item asked with no
// member, so both reads served the base's `fr-FR` (200) where `?member=en-US`
// answered nothing.
describe('[#34682] a base shipping no canonical member: at its address, naming no member is naming en-US', () => {
  const D = 'com.acme.alphaaddon';
  const tpl = (locale: string, packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale,
    subject: `${packageId.split('.').pop()} ${locale}`, bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const itemOf = (answer: unknown) => (answer as { item?: { label?: string } } | undefined)?.item?.label ?? null;
  const effectiveOf = (answer: unknown) => (answer as { effective?: { label?: string } | null } | undefined)?.effective?.label ?? null;
  /** The plain read and the layered read at one address and member, as labels (`null`: nothing served). */
  const both = async (packageId: string | undefined, member?: string) => {
    const request = { type: 'email_template', name: 'welcome', ...(packageId ? { packageId } : {}), ...(member ? { member } : {}) };
    return [itemOf(await protocol.getMetaItem(request as never)), effectiveOf(await protocol.getMetaItemLayered(request as never))];
  };

  it.each([
    { holder: 'a dependent ships en-US', other: D },
    { holder: 'a disabled package ships en-US', other: B },
  ])('$holder: ?package=BASE naming no member answers as naming en-US (absent); the base\'s fr-FR named is the base\'s', async ({ other }) => {
    if (other === D) registry.installPackage({ ...(manifest(D) as object), dependencies: { [A]: '^1.0.0' } } as never, 'code');
    tpl('fr-FR', A);
    tpl('en-US', other);
    if (other === B) registry.disablePackage(B);
    expect({ bare: await both(A), named: await both(A, 'en-US') }).toEqual({ bare: [null, null], named: [null, null] });
    expect(await both(A, 'fr-FR')).toEqual(['alpha fr-FR', 'alpha fr-FR']);
  });

  // N6: two unrelated packages hold the name, each in a different
  // non-canonical member. Naming no package, the read naming no member
  // answers what naming `en-US` answers, on the plain and the layered read.
  it('two unrelated holders in different non-canonical members: naming no package, naming no member answers as naming en-US', async () => {
    tpl('fr-FR', A);
    tpl('de-DE', B);
    const outcome = async (member?: string) => {
      try {
        return await both(undefined, member);
      } catch (error) {
        const e = error as { status?: unknown; code?: unknown };
        return ['threw', e.status, e.code];
      }
    };
    expect(await outcome()).toEqual(await outcome('en-US'));
  });

  it('through the re-address to the served holder (a disabled holder ships en-US): naming no package and no member answers as naming en-US', async () => {
    tpl('fr-FR', A);
    tpl('en-US', B);
    registry.disablePackage(B);
    expect({ bare: await both(undefined), named: await both(undefined, 'en-US') }).toEqual({ bare: [null, null], named: [null, null] });
    expect(await both(undefined, 'fr-FR')).toEqual(['alpha fr-FR', 'alpha fr-FR']);
  });
});

// [#34682, contract review S3 (b)] A type with no members: `/layers?package=C`,
// where C holds nothing and the only holder is disabled, reports no code layer.
// A disabled package holds no name (ruling 6917064203). FROM (`main`
// d947a93cf8, read from the tree): the member-less artifact lookup this PR
// removes put the disabled holder's artifact back as `code`.
describe('[#34682] /layers at a non-holder address beside a disabled sole holder, for a type with no members', () => {
  it('doc: ?package=C, the only holder disabled: no code layer', async () => {
    registry.registerItem('doc', { name: 'guide', label: 'beta doc' }, 'name' as never, B);
    registry.disablePackage(B);
    let answer: unknown;
    try {
      answer = await protocol.getMetaItemLayered({ type: 'doc', name: 'guide', packageId: C } as never);
    } catch (error) {
      const e = error as { status?: unknown; code?: unknown };
      answer = ['threw', e.status, e.code];
    }
    expect(Array.isArray(answer) ? answer : ((answer as { code?: unknown } | undefined)?.code ?? null)).toBeNull();
  });
});

describe('fail closed — a registry with no package-scoped resolver refuses what it cannot judge', () => {
  const SLICE = new Set([
    'readsByPackage', 'packageScopedHoldersOf', 'getEnvironmentScopedItem', 'getPackageScopedItem', 'resolveItem',
  ]);
  let sliceless: ObjectStackProtocolImplementation;

  beforeEach(() => {
    const view = new Proxy(registry, {
      get(target, prop) {
        if (typeof prop === 'string' && SLICE.has(prop)) return undefined;
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    sliceless = new ObjectStackProtocolImplementation({ ...engine, registry: view } as never);
  });

  async function unjudgeable(read: () => unknown): Promise<Error & { status?: number; code?: string; refusal?: unknown }> {
    try {
      await read();
    } catch (err) {
      return err as Error & { status?: number; code?: string; refusal?: unknown };
    }
    throw new Error('the read answered; a refusal was expected');
  }

  const expectUnjudgeable = (err: Error & { status?: number; code?: string; refusal?: unknown }) => {
    expect([err.status, err.code, err.refusal]).toEqual([501, 'NOT_IMPLEMENTED', true]);
    expect(err.message).toContain('has no package-scoped resolver');
  };

  it('a read naming a package (`?package=`) is refused 501, never another package\'s item (BASE: served alpha\'s)', async () => {
    ship('page', 'home', A);
    ship('page', 'home', B);
    const err = await unjudgeable(() => sliceless.getMetaItem({ type: 'page', name: 'home', packageId: C }));
    expectUnjudgeable(err);
    expect(err.message).toContain(`naming package '${C}'`);
    await unjudgeable(() => sliceless.getMetaItemForExecution({ type: 'page', name: 'home', packageId: C }));
  });

  it('the qualified path `/meta/:type/:ns/:name` — the namespace\'s package as the exact qualifier — is refused 501', async () => {
    ship('page', 'home', B);
    const address = sliceless.resolveMetaItemAddress({ type: 'page', segment: 'alpha', name: 'home' });
    expect(address).toEqual({ kind: 'namespace', namespace: 'alpha', packageId: A });
    const packageId = (address as { packageId: string }).packageId;
    expectUnjudgeable(await unjudgeable(() => sliceless.getMetaItem({ type: 'page', name: 'home', packageId })));
  });

  it('the environment address (`/meta/:type/_env/:name`) is refused 501', async () => {
    ship('report', 'pipeline', A);
    const err = await unjudgeable(() => sliceless.admitEnvironmentQualifier({ type: 'report', name: 'pipeline' }));
    expectUnjudgeable(err);
    expect(err.message).toContain('naming the environment');
  });

  it('a read naming no package is refused 501: nothing can count its holders (BASE: served alpha\'s)', async () => {
    ship('dashboard', 'sales', A);
    const err = await unjudgeable(() => sliceless.getMetaItem({ type: 'dashboard', name: 'sales' }));
    expectUnjudgeable(err);
    expect(err.message).toContain('naming no package');
  });

  it('[#32076] the layered read (`/layers`) is refused 501 as the plain read is, naming a package or naming none (BASE: served alpha\'s layers)', async () => {
    ship('page', 'home', A);
    ship('page', 'home', B);
    const named = await unjudgeable(() => sliceless.getMetaItemLayered({ type: 'page', name: 'home', packageId: C }));
    expectUnjudgeable(named);
    expect(named.message).toContain(`naming package '${C}'`);
    const bare = await unjudgeable(() => sliceless.getMetaItemLayered({ type: 'page', name: 'home' }));
    expectUnjudgeable(bare);
    expect(bare.message).toContain('naming no package');
  });

  it('[#32076] `_env` of the environment\'s own item, on a registry with the exact reads but no `readsByPackage`, is refused naming the environment', async () => {
    const readsNoTypeByName = new Proxy(registry, {
      get(target, prop) {
        if (prop === 'readsByPackage' || prop === 'resolveItem') return undefined;
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const half = new ObjectStackProtocolImplementation({ ...engine, registry: readsNoTypeByName } as never);
    envItem('report', 'pipeline');
    const err = await unjudgeable(() => half.admitEnvironmentQualifier({ type: 'report', name: 'pipeline' }));
    expectUnjudgeable(err);
    expect(err.message).toContain('naming the environment');
  });

  it('the refusal crosses a wire door as 501 with its own sentence, never withheld as a fault', async () => {
    ship('page', 'home', A);
    const err = await unjudgeable(() => sliceless.getMetaItem({ type: 'page', name: 'home', packageId: C }));
    const answer = resolveThrownHttpError(err, 500);
    expect([answer.status, answer.code]).toEqual([501, 'NOT_IMPLEMENTED']);
    // A declared refusal: the 5xx boundary keeps the sentence, never withholds it as a fault.
    expect(declaredRefusalMessage(err)).toBe(err.message);
  });

  it('CONTROL: a type ADR-0150 does not address by package (view) keeps `getItem`\'s read, both ways; [#34247] a package holding none answers nothing (no holder can be named without the slice)', async () => {
    registry.registerItem('view', { name: 'all', label: 'alpha view' }, 'name' as never, A);
    expect(labelOf(await sliceless.getMetaItem({ type: 'view', name: 'all', packageId: A }))).toBe('alpha view');
    expect(labelOf(await sliceless.getMetaItem({ type: 'view', name: 'all' }))).toBe('alpha view');
    expect((await sliceless.getMetaItem({ type: 'view', name: 'all', packageId: C }))?.item).toBeUndefined();
  });

  it('CONTROL: the same reads on the registry WITH the slice answer as before', async () => {
    ship('dashboard', 'sales', A);
    ship('page', 'home', A);
    expect(labelOf(await protocol.getMetaItem({ type: 'dashboard', name: 'sales' }))).toBe('alpha dashboard');
    expect(labelOf(await protocol.getMetaItem({ type: 'page', name: 'home', packageId: A }))).toBe('alpha page');
    // [#36090] FROM admitted unmarked TO the marked signal naming no package;
    // the read naming no package withholds the name, so each door answers 404.
    const zero = await refusalOf(() => protocol.admitEnvironmentQualifier({ type: 'page', name: 'nothing' }));
    expect((zero as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal')]).toBe(true);
    expect(zero.refusal.candidates).toEqual([]);
    expect((await protocol.getMetaItem({ type: 'page', name: 'nothing' }))?.item).toBeUndefined();
  });
});

/**
 * Seat rulings (a), (b) and (c) of #32076 (claim amendments 6764797602 and
 * 6764879174): a registry whose `readsByPackage` answers `false` for a covered
 * type. `SchemaRegistry` answers `false` for every covered type no child of
 * epic #31527 has wired yet ({@link UNWIRED_COVERED_TYPES}): that is every
 * in-repo composition's answer for them.
 */
describe('a covered type the registry reads through `getItem` (seat rulings (a), (b), (c))', () => {
  /** Ship an item that parses: a shipped action is stored as its schema parse, which wants a target. */
  const shipValid = (type: string, name: string, packageId: string) => registry.registerItem(
    type,
    { name, label: `${packageId.split('.').pop()} ${type}`, ...(type === 'action' ? { type: 'url', target: 'https://example.com' } : {}) },
    'name' as never,
    packageId,
  );

  it('the registry reads each unwired covered type through `getItem`', () => {
    expect(UNWIRED_COVERED_TYPES.length).toBeGreaterThan(0);
    for (const type of UNWIRED_COVERED_TYPES) expect(registry.readsByPackage(type), type).toBe(false);
  });

  describe('(a) a bare read of a type the registry reads through `getItem` keeps that read, as on main', () => {
    it.each(UNWIRED_COVERED_TYPES)('%s: the read naming no package serves the one holder, as on main', async (type) => {
      shipValid(type, 'solo', A);
      expect(labelOf(await protocol.getMetaItem({ type, name: 'solo' }))).toBe(`alpha ${type}`);
    });
  });

  describe('(b) a bare read of a type narrowed to the namespace, read through `getItem`, is refused 501', () => {
    /**
     * This file's registry, read through a view that answers `false` for every
     * type and has no bare-action judge of its own (`refuseAmbiguousObjectLessAction`).
     */
    let readsNothingByPackage: ObjectStackProtocolImplementation;
    beforeEach(() => {
      const view = new Proxy(registry, {
        get(target, prop) {
          if (prop === 'readsByPackage') return () => false;
          if (prop === 'refuseAmbiguousObjectLessAction') return undefined;
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      readsNothingByPackage = new ObjectStackProtocolImplementation({ ...engine, registry: view } as never);
    });

    // [#31700] Every narrowed metadata type: the engine's `function` is
    // narrowed too, but is no metadata type and has no `/meta` read.
    it.each(NAMESPACE_SCOPED_BARE_NAME_TYPES.filter((type) => type !== ENGINE_FUNCTION_TYPE))('%s: 501 naming the missing resolver, even for one holder (BASE: served it)', async (type) => {
      shipValid(type, 'solo', A);
      let thrown: (Error & { status?: number; code?: string; refusal?: unknown }) | undefined;
      try {
        await readsNothingByPackage.getMetaItem({ type, name: 'solo' });
      } catch (err) {
        thrown = err as typeof thrown;
      }
      expect([thrown?.status, thrown?.code, thrown?.refusal], String(thrown)).toEqual([501, 'NOT_IMPLEMENTED', true]);
      expect(thrown?.message).toContain(`has no package-scoped resolver for '${type}' items`);
    });

    // [#31985] `tool` has narrowed, so the CONTROL is a package-scoped type no
    // one-holder rule covers: no child B card ever narrows it.
    it('CONTROL: a package-scoped type not narrowed (dashboard) keeps `getItem` on the same view', async () => {
      shipValid('dashboard', 'solo', A);
      expect(labelOf(await readsNothingByPackage.getMetaItem({ type: 'dashboard', name: 'solo' }))).toBe('alpha dashboard');
    });

    it('CONTROL: the registry WITH the resolver reads the narrowed AI types by package and serves them', async () => {
      for (const type of ['agent', 'skill']) {
        expect(registry.readsByPackage(type), type).toBe(true);
        shipValid(type, 'solo', A);
        expect(labelOf(await protocol.getMetaItem({ type, name: 'solo' }))).toBe(`alpha ${type}`);
      }
    });

    it('CONTROL (#31697): the registry reads `action` through `getItem` but judges its bare read itself, so it is not refused 501: one holder is served, two are refused 409 naming both', async () => {
      expect(registry.readsByPackage('action')).toBe(false);
      shipValid('action', 'solo', A);
      expect(labelOf(await protocol.getMetaItem({ type: 'action', name: 'solo' }))).toBe('alpha action');
      shipValid('action', 'twin', A);
      shipValid('action', 'twin', B);
      let thrown: (Error & { status?: number; code?: string }) | undefined;
      try {
        await protocol.getMetaItem({ type: 'action', name: 'twin' });
      } catch (err) {
        thrown = err as typeof thrown;
      }
      expect([thrown?.status, thrown?.code], String(thrown)).toEqual([409, 'RESOURCE_CONFLICT']);
      expect(thrown?.message).toContain(A);
      expect(thrown?.message).toContain(B);
    });
  });

  describe('(c) a qualified read is the exact qualifier\'s, never `getItem`\'s first match', () => {
    it.each(UNWIRED_COVERED_TYPES)('%s: `?package=` naming a package that holds nothing is 409 naming the one holder (BASE: 200, alpha\'s)', async (type) => {
      shipValid(type, 'solo', A);
      const err = await refusalOf(() => protocol.getMetaItem({ type, name: 'solo', packageId: C }));
      expect([err.code, err.status, err.refusal.reason, err.refusal.callerPackageId])
        .toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier', C]);
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }]);
    });

    it('two holders, a third package named: 409 naming both, on both faces (BASE: 200, alpha\'s flow)', async () => {
      shipValid('flow', 'route', A);
      shipValid('flow', 'route', B);
      const err = await refusalOf(() => protocol.getMetaItem({ type: 'flow', name: 'route', packageId: C }));
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
      await refusalOf(() => protocol.getMetaItemForExecution({ type: 'flow', name: 'route', packageId: C }));
    });

    it('the qualified path of a namespace that holds nothing is the same 409', async () => {
      shipValid('queue', 'triage', A);
      const address = protocol.resolveMetaItemAddress({ type: 'queue', segment: 'gamma', name: 'triage' });
      expect(address).toEqual({ kind: 'namespace', namespace: 'gamma', packageId: C });
      await refusalOf(() => protocol.getMetaItem({ type: 'queue', name: 'triage', packageId: C }));
    });

    it('`_env` of a name only a package holds is 409 naming it (BASE: admitted, alpha\'s served)', async () => {
      shipValid('webhook', 'notify', A);
      const err = await refusalOf(() => protocol.admitEnvironmentQualifier({ type: 'webhook', name: 'notify' }));
      expect([err.refusal.reason, err.refusal.callerPackageId]).toEqual(['not-held-by-qualifier', null]);
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }]);
    });

    it('[#32076] the layered read (`/layers?package=`) of a name the package does not hold is the same 409 (BASE: alpha\'s layers)', async () => {
      shipValid('flow', 'route', A);
      const err = await refusalOf(() => protocol.getMetaItemLayered({ type: 'flow', name: 'route', packageId: C }));
      expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }]);
      // CONTROL: the holder's own layers, and the layers read naming no package.
      const own = await protocol.getMetaItemLayered({ type: 'flow', name: 'route', packageId: A });
      expect((own.code as { label?: string } | null)?.label).toBe('alpha flow');
      const bare = await protocol.getMetaItemLayered({ type: 'flow', name: 'route' });
      expect((bare.code as { label?: string } | null)?.label).toBe('alpha flow');
    });

    it('the refusal crosses a wire door as 409, never 404 or 500', async () => {
      shipValid('flow', 'route', A);
      const err = await refusalOf(() => protocol.getMetaItem({ type: 'flow', name: 'route', packageId: C }));
      const answer = resolveThrownHttpError(err, 500);
      expect([answer.status, answer.code]).toEqual([409, 'RESOURCE_CONFLICT']);
    });

    it('CONTROL: each holder reads its own item, the second-registered too', async () => {
      shipValid('flow', 'route', A);
      shipValid('flow', 'route', B);
      expect(labelOf(await protocol.getMetaItem({ type: 'flow', name: 'route', packageId: A }))).toBe('alpha flow');
      expect(labelOf(await protocol.getMetaItem({ type: 'flow', name: 'route', packageId: B }))).toBe('beta flow');
    });

    it('CONTROL: Studio\'s pair read of a base-held item answers the base\'s item (ui carry-in 1)', async () => {
      shipValid('queue', 'triage', B);
      shipValid('queue', 'triage', A);
      expect(labelOf(await protocol.getMetaItem({ type: 'queue', name: 'triage', packageId: PAIR_A }))).toBe('alpha queue');
    });

    it('CONTROL: a row bound to the package named is served at it', async () => {
      rows.push({
        type: 'flow', name: 'extra', state: 'active', package_id: PAIR_A,
        metadata: JSON.stringify({ name: 'extra', label: 'pair flow' }),
      });
      expect(labelOf(await protocol.getMetaItem({ type: 'flow', name: 'extra', packageId: PAIR_A }))).toBe('pair flow');
    });

    it('CONTROL: zero holders stays not-found; the environment\'s own item is admitted at `_env`', async () => {
      expect((await protocol.getMetaItem({ type: 'flow', name: 'nothing', packageId: A }))?.item).toBeUndefined();
      envItem('flow', 'local');
      expect(() => protocol.admitEnvironmentQualifier({ type: 'flow', name: 'local' })).not.toThrow();
    });

    it('CONTROL: a type outside the covered set (view) keeps the prefer-local read at its holder; [#34247] a package holding none is refused naming the holder', async () => {
      registry.registerItem('view', { name: 'all', label: 'alpha view' }, 'name' as never, A);
      expect(labelOf(await protocol.getMetaItem({ type: 'view', name: 'all', packageId: A }))).toBe('alpha view');
      const err = await refusalOf(() => protocol.getMetaItem({ type: 'view', name: 'all', packageId: C }));
      expect([err.code, err.status, err.refusal.reason, err.refusal.candidates]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier', [{ kind: 'package', packageId: A }]]);
    });
  });
});

/**
 * The pair line in `exactQualifierItem` (#32076) under the epic's ruling on
 * #31699 F2 (red-line review 6772561368 on #32277): two packages of one App
 * share the App's customization pair, so a pair row with no `overrides`
 * naming one of them cannot say whose item it is. Serving it on both holders'
 * exact addresses would give one package's item to the other; it is refused
 * on both, naming both. One holder, the App's own address (#28390 ruling A)
 * and a row that declares its base keep their answers.
 */
describe('[#32076] a pair row two holders could own is refused on both exact reads, naming both', () => {
  const APP = 'com.acme.suite';
  const X = 'com.acme.suitex';
  const Y = 'com.acme.suitey';
  const PAIR = `${APP}.custom`;
  /** A package of the App: its own namespace, depending on the App. */
  const memberOf = (id: string) => ({
    id, name: id, version: '1.0.0', type: 'module', namespace: id.split('.').pop()!,
    dependencies: { [APP]: '^1.0.0' },
  }) as never;
  const tpl = (locale: string, packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale,
    subject: `${packageId.split('.').pop()} ${locale}`, bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const read = (packageId: string, member: string) => protocol.getMetaItem({
    type: 'email_template', name: 'welcome', packageId, member,
  } as never);
  const pairRow = (over: Record<string, unknown> = {}) => rows.push({
    id: 'row_fr', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'fr-FR',
    metadata: JSON.stringify({ name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>', ...over }),
  });

  beforeEach(() => {
    registry.installPackage(manifest(APP), 'code');
    registry.installPackage(memberOf(X), 'code');
    registry.installPackage(memberOf(Y), 'code');
    registry.installPackage(manifest(PAIR), 'code');
  });

  it('the premise: since #31699 the registry reads an email template by package; the 409 below is still the pair line\'s (one owner check, `pairRowOnAddress`)', () => {
    expect(registry.readsByPackage('email_template')).toBe(true);
  });

  it('two holders share the pair: both exact reads of the pair\'s member refuse 409, naming both (BASE: each served the pair\'s)', async () => {
    tpl('en-US', X);
    tpl('en-US', Y);
    pairRow();
    expect(registry.packageScopedHoldersOf('email_template', 'welcome')).toEqual([X, Y]);
    for (const at of [X, Y]) {
      const err = await refusalOf(() => read(at, 'fr-FR'));
      expect([err.code, err.status, err.refusal.reason], at).toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-closure']);
      expect(err.refusal.candidates, at).toEqual([{ kind: 'package', packageId: X }, { kind: 'package', packageId: Y }]);
    }
    // CONTROL: each holder's own member is still its own.
    expect(labelOf(await read(X, 'en-US'))).toBe('suitex en-US');
    expect(labelOf(await read(Y, 'en-US'))).toBe('suitey en-US');
  });

  it('one holder of the pair: the pair\'s member is served on its address (#28802, #28390 ruling A)', async () => {
    tpl('en-US', X);
    pairRow();
    const answer = await read(X, 'fr-FR');
    expect(labelOf(answer)).toBe('pair fr-FR');
    expect((answer as { item?: { _packageId?: string } }).item?._packageId).toBe(PAIR);
  });

  it('the App\'s own address keeps ruling A: its pair\'s added member is served there, even beside a package of the App holding the name', async () => {
    tpl('en-US', APP);
    tpl('en-US', X);
    pairRow();
    expect(labelOf(await read(APP, 'fr-FR'))).toBe('pair fr-FR');
  });

  /** A pair row the boot hydrated into the registry's plain slot, stamped with the pair (`page` reads by package). */
  const hydratedPairPage = (over: Record<string, unknown> = {}) => registry.registerItem('page', {
    name: 'home', label: 'pair page', _packageId: PAIR, ...over,
  }, 'name' as never);
  const pageAt = (packageId: string) => protocol.getMetaItem({ type: 'page', name: 'home', packageId });

  it('a row that declares a member is not the App\'s: the App\'s address serves the App\'s own item, the member\'s address the row (review M1r)', async () => {
    ship('page', 'home', APP);
    ship('page', 'home', X);
    // The App's own item, as the registry's package-scoped read answers it before the pair's row is hydrated.
    const appOwn = registry.getPackageScopedItem('page', 'home', APP);
    hydratedPairPage({ overrides: { package: X } });
    // `SchemaRegistry`'s package-scoped read then answers the pair's plain-slot row for the App too, whatever
    // it declares (`registry.ts`, outside this change; main answers the same). This view answers the App's own
    // item there, so the pin reads the exact qualifier's judgment alone.
    const view = new Proxy(registry, {
      get(target, prop) {
        if (prop === 'getPackageScopedItem') {
          return (type: string, name: string, packageId: string, member?: string) =>
            (type === 'page' && name === 'home' && packageId === APP ? appOwn : target.getPackageScopedItem(type, name, packageId, member));
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const viewed = new ObjectStackProtocolImplementation({ ...engine, registry: view } as never);
    expect(labelOf(await viewed.getMetaItem({ type: 'page', name: 'home', packageId: APP }))).toBe('suite page');
    // CONTROL: the member the row declares serves it.
    expect(labelOf(await viewed.getMetaItem({ type: 'page', name: 'home', packageId: X }))).toBe('pair page');
  });

  it('one owner that the address does not name: the row is not served there (review S2)', async () => {
    ship('page', 'home', Y);
    // X is admitted only by its own pending draft of the name; Y is the one holder.
    rows.push({
      type: 'page', name: 'home', state: 'draft', package_id: X,
      metadata: JSON.stringify({ name: 'home', label: 'suitex draft' }),
    });
    hydratedPairPage();
    expect((await pageAt(X))?.item).toBeUndefined();
    // CONTROL: the one owner's address serves the row.
    expect(labelOf(await pageAt(Y))).toBe('pair page');
  });

  it('a row that declares the base it customizes is served on that base only', async () => {
    tpl('en-US', X);
    tpl('en-US', Y);
    pairRow({ overrides: { package: X } });
    expect(labelOf(await read(X, 'fr-FR'))).toBe('pair fr-FR');
    expect(labelOf(await read(Y, 'fr-FR'))).not.toBe('pair fr-FR');
  });
});

/**
 * [#32069] The exact read never serves a body under a package it was not read
 * from. On main ff04ad81, `GET /meta/api/alpha/NAME` of an api two packages
 * hold answered beta's body stamped `_packageId: alpha`: the metadata service
 * (step 2 of the read) answered by bare name, and the envelope grafted on the
 * requested package's stamp. A pin that only asserts the stamp echoes the
 * request passes on that defect, so each case asserts the BODY too.
 *
 * Driven for every type whose readers consult `(package, name)`, with a
 * metadata service that answers the other package's body whatever it is asked
 * — the shape the bare-name store had.
 */
describe('the exact read serves the holder\'s own body under the holder\'s own stamp, for every package-scoped type (#32069)', () => {
  it.each([...PACKAGE_SCOPED_READ_TYPES])('%s: `?package=` of each holder serves that holder\'s body and stamp, whatever the service answers', async (type) => {
    if (type === 'permission') admitSecondPermissionHolder();
    ship(type, 'shared', A);
    ship(type, 'shared', B);
    const wrongBody = { name: 'shared', label: `beta ${type}`, _packageId: B };
    const metadata = {
      get: vi.fn(async () => wrongBody),
      getDiagnosed: vi.fn(async () => ({ data: wrongBody, degraded: false, errors: [] })),
    };
    const served = new ObjectStackProtocolImplementation(
      (protocol as unknown as { engine: never }).engine,
      () => new Map<string, unknown>([['metadata', metadata]]),
    );
    for (const [packageId, label] of [[A, `alpha ${type}`], [B, `beta ${type}`]] as const) {
      const answer = await served.getMetaItem({ type, name: 'shared', packageId });
      const item = (answer as { item?: { label?: string; _packageId?: string } }).item;
      expect([item?.label, item?._packageId], `${type} at ${packageId}`).toEqual([label, packageId]);
    }
    expect(metadata.get.mock.calls.length + metadata.getDiagnosed.mock.calls.length, 'the service layer was read').toBeGreaterThan(0);
  });
});

/**
 * [#34040, ADR-0150 D3, red line 2] The same read for every type the registry
 * does not read by package. The MetadataService keeps such a type by name alone
 * (the package registered last), and its copy answers before the registry. A
 * covered type's copy of another package is replaced by the exact qualifier
 * after the layers. A type outside the covered set has no exact qualifier, so
 * step 2 declines that copy and the registry answers X's own item.
 *
 * BASE (measured before the fix on the composed artifact rig and here):
 * `?package=alpha` of a `doc` two packages ship answered beta's body, the
 * service's copy, in the order that registered beta last.
 */
describe('[#34040] the exact read never serves the service\'s copy of another package, for every type the registry does not read by package', () => {
  /**
   * The enumeration: every declared metadata type the registry does not read by
   * package, as the exact qualifier sees it. A new type lands in one of these
   * lists or this pin goes red.
   */
  const NOT_READ_BY_PACKAGE = MetadataTypeSchema.options.filter((type) => !(PACKAGE_SCOPED_READ_TYPES as readonly string[]).includes(type));
  /** Judged by the exact qualifier after the layers (ADR-0150 D5). */
  const COVERED = NOT_READ_BY_PACKAGE.filter((type) => (PACKAGE_SCOPED_TYPES as readonly string[]).includes(type));
  /** Not judged by it: step 2 declines another package's copy. */
  const OUTSIDE = NOT_READ_BY_PACKAGE.filter((type) => !(PACKAGE_SCOPED_TYPES as readonly string[]).includes(type));
  /** Of them, the types the registry keeps one package holder of (the security catalog). */
  const ONE_HOLDER = ['position', 'capability'];
  /** `object`: one package owns the name, and the registry's read (`getObject`) does not read by package. */
  const NOT_JUDGED = ['object'];

  it('the enumeration: the types outside the exact qualifier, each one pinned below or named as one-holder or not judged', () => {
    expect([...COVERED].sort()).toEqual([...UNWIRED_COVERED_TYPES].sort());
    expect([...OUTSIDE].sort()).toEqual(
      // [ADR-0150 addendum 2026-11-25] `ai_context` left this list: the registry reads it by `(package, name)`.
      // [#41796] `position_extension` joins with ADR-0168 D3.2.
      // [#41797] `permission_extension` joins with ADR-0168 D3.3.
      ['capability', 'datasource', 'doc', 'external_catalog', 'field', 'form', 'object', 'object_extension', 'permission_extension', 'picklist_extension', 'position', 'position_extension', 'seed', 'translation', 'view'],
    );
  });

  /** Ship an item that parses: a shipped action is stored as its schema parse, which wants a target. */
  const shipParsed = (type: string, name: string, packageId: string) => registry.registerItem(
    type,
    { name, label: `${packageId.split('.').pop()} ${type}`, ...(type === 'action' ? { type: 'url', target: 'https://example.com' } : {}) },
    'name' as never,
    packageId,
  );

  const servedWith = (wrongBody: Record<string, unknown>) => {
    const metadata = {
      get: vi.fn(async () => wrongBody),
      getDiagnosed: vi.fn(async () => ({ data: wrongBody, degraded: false, errors: [] })),
    };
    const served = new ObjectStackProtocolImplementation(engine as never, () => new Map<string, unknown>([['metadata', metadata]]));
    return { served, metadata };
  };

  it.each([...NOT_READ_BY_PACKAGE].filter((type) => !ONE_HOLDER.includes(type) && !NOT_JUDGED.includes(type)))(
    '%s: `?package=` of each holder serves that holder\'s body, whichever holder\'s copy the service keeps',
    async (type) => {
      shipParsed(type, 'shared', A);
      shipParsed(type, 'shared', B);
      for (const kept of [A, B]) {
        const { served, metadata } = servedWith({ name: 'shared', label: `${kept.split('.').pop()} ${type}`, _packageId: kept });
        for (const [packageId, label] of [[A, `alpha ${type}`], [B, `beta ${type}`]] as const) {
          const answer = await served.getMetaItem({ type, name: 'shared', packageId });
          expect(labelOf(answer), `${type} at ${packageId}, the service keeping ${kept}'s`).toBe(label);
        }
        expect(metadata.get.mock.calls.length + metadata.getDiagnosed.mock.calls.length, 'the service layer was read').toBeGreaterThan(0);
      }
    },
  );

  it.each(OUTSIDE.filter((type) => !NOT_JUDGED.includes(type)))('CONTROL — %s: the service\'s copy is served at its own holder\'s address, and a copy bound to no package at any address', async (type) => {
    shipParsed(type, 'shared', A);
    const own = servedWith({ name: 'shared', label: 'service copy', _packageId: A });
    expect(labelOf(await own.served.getMetaItem({ type, name: 'shared', packageId: A })), `${type} at its holder`).toBe('service copy');
    const unbound = servedWith({ name: 'shared', label: 'service copy' });
    for (const packageId of [A, B]) {
      expect(labelOf(await unbound.served.getMetaItem({ type, name: 'shared', packageId })), `${type} at ${packageId}`).toBe('service copy');
    }
  });

  it.each(ONE_HOLDER)('%s keeps one package holder: a second package\'s registration of the name is refused', (type) => {
    ship(type, 'shared', A);
    expect(() => ship(type, 'shared', B)).toThrow();
  });
});

/**
 * [#34247, ADR-0150 D3/D5, red line 2] The exact read of a name the package it
 * names holds no item of, for the same family: never another holder's item.
 * Where another package holds the name, the read is refused `409
 * not-held-by-qualifier` naming the holders (ruling 6917064203 on #34398, which
 * amends the card's "404"); a name nothing holds is the read's own 404. The step-2 decline above left such an address to the registry's
 * `getItem`, whose last tier is the first composite across packages, so
 * `?package=gamma` of a doc only alpha and beta ship served one of theirs.
 *
 * BASE (measured before the fix, here and on the composed artifact rig):
 * `?package=` of a package that ships no item of the name answered the first
 * registered holder's body, whichever copy the service kept, and with the
 * service holding nothing.
 */
describe('[#34247] the exact read of a name the package holds no item of is refused naming the holders, for every type the registry does not read by package', () => {
  const OUTSIDE_PINNED = MetadataTypeSchema.options.filter((type) => !(PACKAGE_SCOPED_READ_TYPES as readonly string[]).includes(type)
    && !(PACKAGE_SCOPED_TYPES as readonly string[]).includes(type) && !['position', 'capability', 'object'].includes(type));
  /** Judged by the exact qualifier after the layers: its own refusal, unchanged. */
  const COVERED = MetadataTypeSchema.options.filter((type) => !(PACKAGE_SCOPED_READ_TYPES as readonly string[]).includes(type)
    && (PACKAGE_SCOPED_TYPES as readonly string[]).includes(type));

  const shipParsed = (type: string, name: string, packageId: string) => registry.registerItem(
    type,
    { name, label: `${packageId.split('.').pop()} ${type}`, ...(type === 'action' ? { type: 'url', target: 'https://example.com' } : {}) },
    'name' as never,
    packageId,
  );
  /** A protocol whose MetadataService keeps `body` for the name (`undefined`: holds nothing). */
  const servedWith = (body: Record<string, unknown> | undefined) => {
    const metadata = {
      get: vi.fn(async () => body),
      getDiagnosed: vi.fn(async () => ({ data: body, degraded: false, errors: [] })),
    };
    return new ObjectStackProtocolImplementation(engine as never, () => new Map<string, unknown>([['metadata', metadata]]));
  };
  const itemAt = async (served: ObjectStackProtocolImplementation, type: string, packageId: string) =>
    (await served.getMetaItem({ type, name: 'shared', packageId }))?.item as { label?: string } | undefined;

  it('the family: the types the #34040 pin fixes (`form` joins with ADR-0159, `picklist_extension` with #39536) (`ai_context` is read by package since ADR-0150\'s 2026-11-25 addendum)', () => {
    expect([...OUTSIDE_PINNED].sort()).toEqual(['datasource', 'doc', 'external_catalog', 'field', 'form', 'object_extension', 'permission_extension', 'picklist_extension', 'position_extension', 'seed', 'translation', 'view']);
  });

  it.each(OUTSIDE_PINNED.flatMap((type) => [[type, [A, B]], [type, [B, A]]] as const))(
    '%s, registered %j: `?package=` of a third package (installed or not) is refused naming both holders, whichever holder\'s copy the service keeps, on the plain read and /layers',
    async (type, order) => {
      for (const id of order) shipParsed(type, 'shared', id);
      for (const kept of [...order, undefined]) {
        const served = servedWith(kept ? { name: 'shared', label: `${kept.split('.').pop()} ${type}`, _packageId: kept } : undefined);
        for (const packageId of [C, 'com.acme.unknown']) {
          const at = `${type} at ${packageId}, the service keeping ${kept ?? 'nothing'}`;
          for (const read of [
            () => served.getMetaItem({ type, name: 'shared', packageId }),
            () => served.getMetaItemLayered({ type, name: 'shared', packageId }),
          ]) {
            const err = await refusalOf(read);
            expect([err.code, err.status, err.refusal.reason, err.refusal.callerPackageId], at).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier', packageId]);
            expect(err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort(), at).toEqual([A, B]);
          }
        }
      }
    },
  );

  it.each(OUTSIDE_PINNED)('%s, one holder: `?package=` of another package is refused naming the holder; the holder\'s own address its body', async (type) => {
    shipParsed(type, 'shared', A);
    for (const kept of [A, undefined]) {
      const served = servedWith(kept ? { name: 'shared', label: `alpha ${type}`, _packageId: kept } : undefined);
      const err = await refusalOf(() => served.getMetaItem({ type, name: 'shared', packageId: B }));
      expect([err.code, err.status, err.refusal.reason, err.refusal.candidates], `${type} at ${B}, the service keeping ${kept ?? 'nothing'}`)
        .toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier', [{ kind: 'package', packageId: A }]]);
      expect((await itemAt(served, type, A))?.label, `${type} at its holder`).toBe(`alpha ${type}`);
    }
  });

  it.each(OUTSIDE_PINNED)('CONTROL — %s: a name no package holds is the read\'s own miss at any package address, never a refusal', async (type) => {
    const served = servedWith(undefined);
    for (const packageId of [A, C, 'com.acme.unknown']) {
      expect(await itemAt(served, type, packageId), `${type} at ${packageId}`).toBeUndefined();
    }
  });

  /**
   * [review S2] Outside the family: a security catalog type (ADR-0131 D3)
   * keeps one package holder of a name, resolved by name environment-wide, so
   * another package's address has no slot of its own. `registryAnswerAtAddress`
   * leaves its answer to the code layers, on the plain read and `/layers`.
   */
  it.each(['position', 'capability'])('CONTROL — %s (one holder, security catalog): `?package=` of another package keeps the code layers\' answer, the holder\'s item, on the plain read and /layers', async (type) => {
    shipParsed(type, 'shared', A);
    for (const kept of [A, undefined]) {
      const served = servedWith(kept ? { name: 'shared', label: `alpha ${type}`, _packageId: kept } : undefined);
      const at = `${type} at ${B}, the service keeping ${kept ?? 'nothing'}`;
      expect((await itemAt(served, type, B))?.label, at).toBe(`alpha ${type}`);
      const layered = await served.getMetaItemLayered({ type, name: 'shared', packageId: B });
      expect([(layered?.code as { label?: string } | null)?.label, (layered?.effective as { label?: string } | null)?.label], `${at} (/layers)`)
        .toEqual([`alpha ${type}`, `alpha ${type}`]);
    }
  });

  it.each(OUTSIDE_PINNED)('CONTROL — %s: the environment\'s package-less entry and the holder\'s pair are served as before', async (type) => {
    shipParsed(type, 'shared', A);
    const served = servedWith(undefined);
    expect((await itemAt(served, type, PAIR_A))?.label, `${type} at the holder's pair`).toBe(`alpha ${type}`);
    registry.registerItem(type, { name: 'shared', label: `env ${type}` }, 'name' as never);
    expect((await itemAt(served, type, B))?.label, `${type}: the package-less entry at ${B}`).toBe(`env ${type}`);
  });

  /**
   * The save's credential carry-forward reads the same code layers when no
   * stored row is at the address it saves (`readCodeLayerForCarryForward`, a
   * private member read here as the save reads it). `datasource` is in the
   * family and carries a credential: its real redactor, unmocked.
   */
  it('datasource carry-forward: a save naming a package carries that package\'s own credential, or none, whichever holder\'s copy the service keeps', async () => {
    expect(hasMetadataRedactor('datasource'), 'the datasource redactor is registered').toBe(true);
    const datasource = (packageId: string) => ({
      name: 'shared', label: `${packageId.split('.').pop()} datasource`, driver: 'postgres',
      config: { host: 'db.internal', database: 'shared', username: 'reporting', password: `${packageId.split('.').pop()}-secret` },
    });
    for (const order of [[A, B], [B, A]]) {
      registry = new SchemaRegistry({ multiTenant: false });
      engine.registry = registry;
      for (const id of [A, B, C]) registry.installPackage(manifest(id), 'code');
      for (const id of order) registry.registerItem('datasource', datasource(id), 'name' as never, id);
      for (const kept of [...order, undefined]) {
        const served = servedWith(kept ? { ...datasource(kept), _packageId: kept } : undefined) as unknown as {
          readCodeLayerForCarryForward(type: string, name: string, packageId: string | null): Promise<unknown>;
        };
        const carried = async (packageId: string) => {
          const codeLayer = await served.readCodeLayerForCarryForward('datasource', 'shared', packageId);
          const incoming = redactMetadataItem('datasource', datasource(packageId));
          // As the save does: no body to carry from leaves the incoming body as it is.
          const out = codeLayer ? carryForwardRedactedValues('datasource', incoming, codeLayer) : incoming;
          return (out as { config?: { password?: unknown } }).config?.password;
        };
        const at = `registered ${order.join(', ')}, the service keeping ${kept ?? 'nothing'}`;
        expect(await carried(A), `at ${A}, ${at}`).toBe('alpha-secret');
        expect(await carried(B), `at ${B}, ${at}`).toBe('beta-secret');
        expect(await carried(C), `at ${C} (holds none), ${at}`).toBeUndefined();
      }
    }
  });

  it.each(COVERED)('CONTROL — %s (covered): `?package=` of a third package is still the exact qualifier\'s refusal naming both', async (type) => {
    shipParsed(type, 'shared', A);
    shipParsed(type, 'shared', B);
    const err = await refusalOf(() => servedWith(undefined).getMetaItem({ type, name: 'shared', packageId: C }));
    expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
  });
});

/**
 * [#34041, ADR-0150 D3] A disabled package holds no name, of any type: beside
 * one enabled holder, the read naming no package serves that holder's item, and
 * so does `/layers`. For a type the registry does not read by package, the read
 * reached the layer it reads by name alone (the service's copy, kept for the
 * package registered last, else the registry's first composite) and the face
 * withheld it when it was the disabled holder's.
 *
 * BASE (measured before the fix, origin/main 01598d93, this fixture): with
 * beta disabled, every type below answered no item whenever that layer was
 * beta's (the service keeping beta's copy, or no service copy and beta
 * registered first), and `/layers` served beta's body as `effective`.
 */
describe('[#34041] the read naming no package serves the one enabled holder beside a disabled one, for every type the registry does not read by package', () => {
  const NOT_READ_BY_PACKAGE = MetadataTypeSchema.options.filter((type) => !(PACKAGE_SCOPED_READ_TYPES as readonly string[]).includes(type));
  /** The security catalog keeps one package holder of these: a second holder is refused (the #34040 describe pins it). */
  const ONE_HOLDER = ['position', 'capability'];
  /** Judged against a disabled package by their own bare judges: the object's owner refusal, the action's `judgeBareActionRead`. */
  const JUDGED_ELSEWHERE = ['object', 'action'];
  const TWO_HOLDER = NOT_READ_BY_PACKAGE.filter((type) => !ONE_HOLDER.includes(type) && !JUDGED_ELSEWHERE.includes(type));

  it('the enumeration: every type the registry does not read by package is pinned below, one-holder, or judged elsewhere', () => {
    expect([...TWO_HOLDER].sort()).toEqual(
      // [ADR-0150 addendum 2026-11-25] `ai_context` left this list: the registry reads it by `(package, name)`.
      // [ADR-0150 D5] `hook` left it too: its by-name read resolves by package.
      // [ADR-0153 D11] So did `job`.
      // [#41796] `position_extension` joins with ADR-0168 D3.2.
      // [#41797] `permission_extension` joins with ADR-0168 D3.3.
      ['assignment_rule', 'datasource', 'doc', 'external_catalog', 'field', 'form', 'object_extension', 'permission_extension', 'picklist_extension', 'position_extension', 'queue', 'seed', 'sharing_rule', 'translation', 'view'],
    );
  });

  const bodyOf = (type: string, packageId: string) => ({
    name: 'shared', label: `${packageId.split('.').pop()} ${type}`, ...(type === 'action' ? { type: 'url', target: 'https://example.com' } : {}),
  });
  /** The protocol over this fixture's engine: no service, or a service keeping `kept`'s copy for every read. */
  const protocolKeeping = (type: string, kept: string | undefined) => {
    if (kept === undefined) return protocol;
    const copy = { ...bodyOf(type, kept), _packageId: kept };
    const metadata = { get: vi.fn(async () => copy), getDiagnosed: vi.fn(async () => ({ data: copy, degraded: false, errors: [] })) };
    return new ObjectStackProtocolImplementation(engine as never, () => new Map<string, unknown>([['metadata', metadata]]));
  };
  /** The plain read's and `/layers`' labels, for each service state: none, alpha's copy, beta's copy. */
  const bareLabels = async (type: string) => {
    const seen: Array<[string, unknown, unknown]> = [];
    for (const kept of [undefined, A, B]) {
      const served = protocolKeeping(type, kept);
      const plain = labelOf(await served.getMetaItem({ type, name: 'shared' }));
      const layered = ((await served.getMetaItemLayered({ type, name: 'shared' })) as { effective?: { label?: string } }).effective?.label;
      seen.push([kept ?? 'no service copy', plain, layered]);
    }
    return seen;
  };

  it.each(TWO_HOLDER.flatMap((type) => [[type, 'beta registered last', [A, B]], [type, 'beta registered first', [B, A]]] as const))(
    '%s, %s: beta disabled, the plain read and /layers serve alpha\'s item whichever layer holds beta\'s; both disabled, no item',
    async (type, _order, order) => {
      for (const id of order) registry.registerItem(type, bodyOf(type, id) as never, 'name' as never, id);
      registry.disablePackage(B);
      const alpha = `alpha ${type}`;
      expect(await bareLabels(type)).toEqual([['no service copy', alpha, alpha], [A, alpha, alpha], [B, alpha, alpha]]);
      // CONTROL: no enabled holder, no served holder: the withheld item, as before.
      registry.disablePackage(A);
      expect(labelOf(await protocolKeeping(type, B).getMetaItem({ type, name: 'shared' })), `${type}, both disabled`).toBeUndefined();
    },
  );

  it.each([['beta registered last', [A, B]], ['beta registered first', [B, A]]] as const)(
    'CONTROL — doc, %s: two enabled holders are refused 409 naming both, before and after beta is disabled and enabled again',
    async (_order, order) => {
      for (const id of order) registry.registerItem('doc', bodyOf('doc', id) as never, 'name' as never, id);
      const expectRefused = async () => {
        const err = await refusalOf(() => protocolKeeping('doc', order[1]).getMetaItem({ type: 'doc', name: 'shared' }));
        expect([err.code, err.status, [...err.refusal.candidates].map((c) => (c as { packageId?: string }).packageId).sort()]).toEqual(['RESOURCE_CONFLICT', 409, [A, B]]);
      };
      await expectRefused();
      registry.disablePackage(B);
      expect(labelOf(await protocolKeeping('doc', B).getMetaItem({ type: 'doc', name: 'shared' }))).toBe('alpha doc');
      registry.enablePackage(B);
      await expectRefused();
    },
  );

  it.each([['beta registered last', [A, B]], ['beta registered first', [B, A]]] as const)(
    'CONTROL — action, %s: judged by its own bare judge, beta disabled serves alpha\'s, unchanged',
    async (_order, order) => {
      for (const id of order) registry.registerItem('action', bodyOf('action', id) as never, 'name' as never, id);
      registry.disablePackage(B);
      expect(await bareLabels('action')).toEqual([['no service copy', 'alpha action', 'alpha action'], [A, 'alpha action', 'alpha action'], [B, 'alpha action', 'alpha action']]);
    },
  );

  it('CONTROL — no disabled holder: a view two enabled packages ship reads as before, the service\'s copy', async () => {
    for (const id of [A, B]) registry.registerItem('view', bodyOf('view', id) as never, 'name' as never, id);
    expect(labelOf(await protocolKeeping('view', B).getMetaItem({ type: 'view', name: 'shared' }))).toBe('beta view');
    expect(labelOf(await protocolKeeping('view', A).getMetaItem({ type: 'view', name: 'shared' }))).toBe('alpha view');
  });
});

/**
 * [#31699 F2, the epic's ruling on the contract review] Two packages of one
 * App share the App's customization pair, so a locale Studio added there with
 * no `overrides` cannot say whose template it extends. Serving it on both
 * holders' exact addresses would give one package's member to the other.
 */
describe('[#31699 F2] a pair member row two holders could own is refused on both exact reads, naming both', () => {
  const APP = 'com.acme.suite';
  const X = 'com.acme.suitex';
  const Y = 'com.acme.suitey';
  const PAIR = `${APP}.custom`;
  /** A package of the App: its own namespace, depending on the App. */
  const memberOf = (id: string) => ({
    id, name: id, version: '1.0.0', type: 'module', namespace: id.split('.').pop()!,
    dependencies: { [APP]: '^1.0.0' },
  }) as never;
  const tpl = (locale: string, packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale,
    subject: `${packageId.split('.').pop()} ${locale}`, bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const read = (packageId: string, member: string) => protocol.getMetaItem({
    type: 'email_template', name: 'welcome', packageId, member,
  } as never);
  const pairRow = (over: Record<string, unknown> = {}) => rows.push({
    id: 'row_fr', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'fr-FR',
    metadata: JSON.stringify({ name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>', ...over }),
  });
  const listed = async (packageId: string) => ((await protocol.getMetaItems({ type: 'email_template', packageId } as never)) as { items?: Array<{ label?: string }> })
    .items?.map((i) => i.label).sort();
  /** The execution list at `packageId`'s address: what a send resolved to that package reads. */
  const forSend = async (packageId: string) => ((await protocol.getMetaItemsForExecution({ type: 'email_template', packageId } as never)) as { items?: Array<{ label?: string }> })
    .items?.map((i) => i.label).sort();

  beforeEach(() => {
    registry.installPackage(manifest(APP), 'code');
    registry.installPackage(memberOf(X), 'code');
    registry.installPackage(memberOf(Y), 'code');
    registry.installPackage(manifest(PAIR), 'code');
  });

  it('two holders share the pair: both exact reads of the member refuse 409, naming both, and both lists leave it out', async () => {
    tpl('en-US', X);
    tpl('en-US', Y);
    pairRow();
    expect(registry.packageScopedHoldersOf('email_template', 'welcome')).toEqual([X, Y]);
    for (const at of [X, Y]) {
      const err = await refusalOf(() => read(at, 'fr-FR'));
      expect([err.code, err.status], at).toEqual(['RESOURCE_CONFLICT', 409]);
      expect(err.refusal.candidates, at).toEqual([{ kind: 'package', packageId: X }, { kind: 'package', packageId: Y }]);
      expect(await listed(at), at).not.toContain('pair fr-FR');
    }
    // CONTROL: each holder's own member is still its own.
    expect(labelOf(await read(X, 'en-US'))).toBe('suitex en-US');
    expect(labelOf(await read(Y, 'en-US'))).toBe('suitey en-US');
  });

  // [#32183, contract review M2 should-fix] The owner check judges the served
  // holders (`pairMemberWithheldAt`, `pairRowOnAddress`): with one of the two
  // holders disabled, the member is the enabled holder's, served on its exact
  // address and in its list (FROM: refused naming both and left out), and the
  // disabled holder's address answers its withheld item. Re-enabled, as FROM.
  // [epic ruling R4-A, row 34] The execution list at the enabled holder's
  // address, which a send resolved to that holder reads, carries the member
  // too (FROM: no fr-FR template there; measured on `main` 216674301).
  it.each([['enabled holder first', [X, Y]], ['disabled holder first', [Y, X]]] as const)('[#32183] one of the two holders disabled (%s): the member is the enabled holder\'s, on its exact address, in its list and in its execution list; re-enabled, refused naming both and left out', async (_order, order) => {
    for (const id of order) tpl('en-US', id);
    pairRow();
    registry.disablePackage(Y);
    expect(labelOf(await read(X, 'fr-FR'))).toBe('pair fr-FR');
    expect(await listed(X)).toContain('pair fr-FR');
    expect(await forSend(X)).toEqual(['pair fr-FR', 'suitex en-US']);
    expect((await read(Y, 'fr-FR'))?.item, 'the disabled holder\'s address').toBeUndefined();
    registry.enablePackage(Y);
    const err = await refusalOf(() => read(X, 'fr-FR'));
    expect([err.status, err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort()]).toEqual([409, [X, Y]]);
    expect(await listed(X)).not.toContain('pair fr-FR');
    expect(await forSend(X)).toEqual(['suitex en-US']);
  });

  it('one holder of the pair: the member is served on its address and listed there (#28390 ruling A)', async () => {
    tpl('en-US', X);
    pairRow();
    expect(labelOf(await read(X, 'fr-FR'))).toBe('pair fr-FR');
    expect(await listed(X)).toContain('pair fr-FR');
  });

  it('the App\'s own address keeps ruling A: its pair\'s added member is served there', async () => {
    tpl('en-US', APP);
    pairRow();
    expect(labelOf(await read(APP, 'fr-FR'))).toBe('pair fr-FR');
    expect(await listed(APP)).toContain('pair fr-FR');
  });

  it('a row that declares the base it customizes (the bind) is served on that base only', async () => {
    tpl('en-US', X);
    tpl('en-US', Y);
    pairRow({ overrides: { package: X } });
    expect(labelOf(await read(X, 'fr-FR'))).toBe('pair fr-FR');
    expect((await read(Y, 'fr-FR'))?.item).toBeUndefined();
    expect(await listed(X)).toContain('pair fr-FR');
    expect(await listed(Y)).not.toContain('pair fr-FR');
  });

  it('a bound row is served on its base only, even when the App itself holds the name beside it (contract review F-B)', async () => {
    tpl('en-US', APP);
    tpl('en-US', X);
    pairRow({ overrides: { package: X } });
    expect(labelOf(await read(X, 'fr-FR'))).toBe('pair fr-FR');
    expect(await listed(X)).toContain('pair fr-FR');
    expect((await read(APP, 'fr-FR'))?.item, 'the App\'s own address').toBeUndefined();
    expect(await listed(APP)).not.toContain('pair fr-FR');
  });

  it('[#32408, contract review F1] a bundle addition of another package of the App is no second owner: X\'s exact read serves the row, and the registry binds it to X alike', async () => {
    const Z = 'com.acme.zeta';
    registry.installPackage({ ...(memberOf(Z) as object), dependencies: { [APP]: '^1.0.0', [X]: '^1.0.0' } } as never, 'code');
    tpl('en-US', X);
    tpl('fr-FR', Z);
    const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
    rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
    registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
    expect(registry.packageScopedHoldersOf('email_template', 'welcome')).toEqual([X]);
    expect(labelOf(await read(X, 'de-DE'))).toBe('pair de-DE');
    expect(registry.getPackageScopedItem<{ label: string }>('email_template', 'welcome', X, 'de-DE')?.label).toBe('pair de-DE');
  });

  it('[#32408, contract review F4] a pair row declaring an addition\'s package for a member another holder ships makes it a holder: X\'s exact read refuses an undeclared row beside it naming both, and the registry binds it to no package alike', async () => {
    const Z = 'com.acme.zeta';
    registry.installPackage({ ...(memberOf(Z) as object), dependencies: { [APP]: '^1.0.0', [X]: '^1.0.0' } } as never, 'code');
    tpl('en-US', X);
    tpl('fr-FR', Z);
    // Admitted while Z shipped en-US; it outlives an upgrade of Z that drops the locale.
    const pairEn = { name: 'welcome', label: 'pair en-US', locale: 'en-US', subject: 'pair en-US', bodyHtml: '<p>p</p>', overrides: { package: Z } };
    const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
    rows.push({ id: 'row_en', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: null, metadata: JSON.stringify(pairEn) });
    rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
    for (const row of [pairEn, pairDe]) registry.registerItem('email_template', { ...row, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
    expect(registry.packageScopedHoldersOf('email_template', 'welcome')).toEqual([X, Z]);
    const err = await refusalOf(() => read(X, 'de-DE'));
    expect([err.code, err.status]).toEqual(['RESOURCE_CONFLICT', 409]);
    expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: X }, { kind: 'package', packageId: Z }]);
    expect(registry.getPackageScopedItem('email_template', 'welcome', X, 'de-DE')).toBeUndefined();
  });

  it('[#32408, #32183] a row of the App\'s pair is bound over every holder, so a disable never moves it: with one of two holders disabled X\'s exact read serves it while the registry binds it to no package, and with both disabled the bare read withholds it (BASE: the pair, an enabled holder of its own, so the bare read refused naming X and the pair, then served the row)', async () => {
    tpl('en-US', X);
    tpl('en-US', Y);
    const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
    rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
    registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
    registry.disablePackage(Y);
    expect(registry.packageScopedHoldersOf('email_template', 'welcome')).toEqual([X]);
    expect(registry.packageScopedHoldersOf('email_template', 'welcome', null, { includeDisabledPackages: true })).toEqual([X, Y]);
    // CONTROL (residual, #32561): the exact read counts the served holders, the registry's binding every holder.
    expect(labelOf(await read(X, 'de-DE'))).toBe('pair de-DE');
    expect(registry.getPackageScopedItem('email_template', 'welcome', X, 'de-DE')).toBeUndefined();
    registry.disablePackage(X);
    const bare = await protocol.getMetaItem({ type: 'email_template', name: 'welcome', member: 'de-DE' } as never) as { item?: unknown };
    expect(bare?.item).toBeUndefined();
  });

  it('[#32408, #32183] a row of the App\'s pair bound to its one holder is that holder\'s: with the holder disabled, the bare read and the address of an addition to it withhold the row (BASE: both served it, the pair an enabled holder of its own)', async () => {
    const Z = 'com.acme.zeta';
    registry.installPackage({ ...(memberOf(Z) as object), dependencies: { [APP]: '^1.0.0', [X]: '^1.0.0' } } as never, 'code');
    tpl('en-US', X);
    tpl('fr-FR', Z);
    const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
    rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
    registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
    registry.disablePackage(X);
    expect(registry.getPackageScopedItem<{ label: string }>('email_template', 'welcome', X, 'de-DE')?.label).toBe('pair de-DE');
    const bare = await protocol.getMetaItem({ type: 'email_template', name: 'welcome', member: 'de-DE' } as never) as { item?: unknown };
    expect(bare?.item).toBeUndefined();
    const atZ = await read(Z, 'de-DE') as { item?: unknown; packageId?: string };
    expect([atZ?.item, atZ?.packageId]).toEqual([undefined, X]);
  });

  describe('[#32561] the exact read adopts the registry\'s binding of an undeclared pair row: no owner\'s row where the registry binds it to no package', () => {
    const Z = 'com.acme.zeta';
    const installZ = () => registry.installPackage({ ...(memberOf(Z) as object), dependencies: { [APP]: '^1.0.0', [X]: '^1.0.0' } } as never, 'code');
    const hydratePairRow = () => registry.registerItem('email_template', {
      name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>', _packageId: PAIR, _provenance: 'org',
    }, 'name' as never);
    /** Each address answers its own shipped item; the pair's own address still serves the row. */
    const expectNoOwnersRow = async () => {
      expect(registry.getPackageScopedItem('email_template', 'welcome', X, 'fr-FR'), 'the registry binds it to no package').toBeUndefined();
      expect((await read(X, 'fr-FR'))?.item, '`?package=X`: X ships no fr-FR').toBeUndefined();
      expect(labelOf(await read(Z, 'fr-FR')), '`?package=Z`: Z\'s own fr-FR').toBe('zeta fr-FR');
      expect(labelOf(await read(PAIR, 'fr-FR')), '`?package=A.custom` still serves the row').toBe('pair fr-FR');
      expect(await listed(X), 'X\'s list leaves it out').not.toContain('pair fr-FR');
      expect(await forSend(X), 'X\'s execution list leaves it out').not.toContain('pair fr-FR');
      // CONTROL: X's own member is still its own.
      expect(labelOf(await read(X, 'en-US'))).toBe('suitex en-US');
    };

    it('NARROWING — an undeclared row of the very locale a bundle addition of another package of the App ships, addition installed first (residual 1; BASE at 075fb3188: `?package=X` served the row)', async () => {
      installZ();
      tpl('en-US', X);
      tpl('fr-FR', Z);
      pairRow();
      hydratePairRow();
      await expectNoOwnersRow();
    });

    it('NARROWING — the same row stored before the addition is installed: once the addition ships the row\'s locale, X\'s address no longer serves it (residual 1, the other order)', async () => {
      tpl('en-US', X);
      pairRow();
      hydratePairRow();
      expect(labelOf(await read(X, 'fr-FR')), 'CONTROL — before the addition, X is the one owner').toBe('pair fr-FR');
      installZ();
      tpl('fr-FR', Z);
      await expectNoOwnersRow();
    });

    it('CONTROL — a row that declares X keeps X\'s address beside the addition, as declared', async () => {
      installZ();
      tpl('en-US', X);
      tpl('fr-FR', Z);
      pairRow({ overrides: { package: X } });
      registry.registerItem('email_template', {
        name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>', overrides: { package: X }, _packageId: PAIR, _provenance: 'org',
      }, 'name' as never);
      expect(registry.getPackageScopedItem<{ label: string }>('email_template', 'welcome', X, 'fr-FR')?.label).toBe('pair fr-FR');
      expect(labelOf(await read(X, 'fr-FR'))).toBe('pair fr-FR');
      expect(labelOf(await read(PAIR, 'fr-FR'))).toBe('pair fr-FR');
    });

    // [#32606] A row of the App's pair declaring X is X's (its declared
    // override of an added member, #28802), served at X's address and in X's
    // lists. The moved-edit rule (#31593, `isMovedOverrideRowOf`) asked
    // whether X still ships the item at the MEMBER's grain, so beside an
    // addition Z that ships the row's locale (`fr-FR`) while X ships only
    // `en-US`, it read the row as an edit that moved from X to Z: Z's exact
    // address, Z's list and the execution list a send resolved to Z reads all
    // served the row declared for X, stamped Z, while the registry answers
    // Z's own. One row at two packages' addresses (red line 2). X ships the
    // name, so it is still the row's holder: the former owner is asked at the
    // name's grain, and Z answers its own member everywhere.
    const declaredForX = () => {
      pairRow({ overrides: { package: X } });
      registry.registerItem('email_template', {
        name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>', overrides: { package: X }, _packageId: PAIR, _provenance: 'org',
      }, 'name' as never);
    };
    it.each([
      ['addition installed first', () => { installZ(); tpl('en-US', X); tpl('fr-FR', Z); declaredForX(); }],
      ['row stored first', () => { tpl('en-US', X); declaredForX(); installZ(); tpl('fr-FR', Z); }],
    ] as const)('[#32606] NARROWING — a row declared for X is never served at an addition Z that ships its locale (%s; BASE: Z\'s address, list and execution list served `pair fr-FR` stamped Z)', async (_order, arrange) => {
      arrange();
      expect(registry.getPackageScopedItem<{ label: string }>('email_template', 'welcome', Z, 'fr-FR')?.label, 'the registry at Z').toBe('zeta fr-FR');
      const atZ = await read(Z, 'fr-FR');
      expect(labelOf(atZ), '`?package=Z&member=fr-FR`: Z\'s own').toBe('zeta fr-FR');
      expect((atZ as { item?: { _diagnostics?: { valid?: boolean } } })?.item?._diagnostics?.valid, 'Z\'s own item is valid').toBe(true);
      expect(await listed(Z), 'Z\'s list').toEqual(['zeta fr-FR']);
      expect(await forSend(Z), 'Z\'s execution list').toEqual(['zeta fr-FR']);
      expect((await protocol.listServedOverrides({ packageId: Z })).map((e) => `${e.name}:${e.member}`), 'Z\'s customizations').toEqual([]);
      expect((await protocol.listServedOverrides({ packageId: X })).map((e) => `${e.name}:${e.member}`), 'X\'s customizations').toEqual(['welcome:fr-FR']);
      // CONTROL: X's address and X's lists serve the row declared for X (UNCHANGED).
      expect(labelOf(await read(X, 'fr-FR'))).toBe('pair fr-FR');
      expect(await listed(X)).toEqual(['pair fr-FR', 'suitex en-US']);
      expect(await forSend(X)).toEqual(['pair fr-FR', 'suitex en-US']);
      expect(labelOf(await read(PAIR, 'fr-FR'))).toBe('pair fr-FR');
    });

    // [#32849, ADR-0146 D8 item 2] A row of the App's pair declaring Z, for
    // the very locale Z adds to X's template, is Z's declared override:
    // `?package=Z`, Z's lists and the registry's slot at Z serve it. The read
    // naming no package took its content from the name's shippers (X and Z)
    // and the row's binding (the pair, no shipper), so it answered the
    // package-unbound row alone and served Z's shipped `fr-FR`, dropping the
    // declared override. Now it reads the member at its one shipper, Z.
    const declaredForZ = () => {
      pairRow({ overrides: { package: Z } });
      registry.registerItem('email_template', {
        name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>', overrides: { package: Z }, _packageId: PAIR, _provenance: 'org',
      }, 'name' as never);
    };
    const bareRead = (member: string, face: 'served' | 'execution' = 'served') =>
      (face === 'served' ? protocol.getMetaItem : protocol.getMetaItemForExecution).call(protocol, {
        type: 'email_template', name: 'welcome', member,
      } as never) as Promise<{ item?: { label?: string; _packageId?: string }; packageId?: string } | undefined>;
    it.each([
      ['addition installed first', () => { installZ(); tpl('en-US', X); tpl('fr-FR', Z); declaredForZ(); }],
      ['row stored first', () => { tpl('en-US', X); declaredForZ(); installZ(); tpl('fr-FR', Z); }],
    ] as const)('[#32849] the bare member read serves the pair\'s declared override of an addition Z\'s own locale, as Z\'s address does (%s; BASE: served `zeta fr-FR`)', async (_order, arrange) => {
      arrange();
      expect(labelOf(await read(Z, 'fr-FR')), 'CONTROL: `?package=Z&member=fr-FR` serves the override (UNCHANGED)').toBe('pair fr-FR');
      const bare = await bareRead('fr-FR');
      expect([bare?.item?.label, bare?.item?._packageId, bare?.packageId], 'bare `?member=fr-FR`').toEqual(['pair fr-FR', Z, Z]);
      const forExecution = await bareRead('fr-FR', 'execution');
      expect([forExecution?.item?.label, forExecution?.item?._packageId], 'the bare execution read').toEqual(['pair fr-FR', Z]);
      // CONTROL: X's own member is untouched by the override of Z's.
      expect((await bareRead('en-US'))?.item?.label).toBe('suitex en-US');
    });

    it.each([
      ['no row stored', () => { installZ(); tpl('en-US', X); tpl('fr-FR', Z); }],
      ['an undeclared pair row of the locale', () => { installZ(); tpl('en-US', X); tpl('fr-FR', Z); pairRow(); hydratePairRow(); }],
    ] as const)('[#32849] CONTROL — no override of Z declared (%s): the bare member read serves Z\'s own `fr-FR` (UNCHANGED)', async (_order, arrange) => {
      arrange();
      const bare = await bareRead('fr-FR');
      expect([bare?.item?.label, bare?.packageId]).toEqual(['zeta fr-FR', Z]);
      expect((await bareRead('fr-FR', 'execution'))?.item?.label).toBe('zeta fr-FR');
    });

    it('[#32849] CONTROL — the row declares X (the #32606 shape): the bare member read is not moved to Z, and keeps its refusal naming both (UNCHANGED)', async () => {
      installZ(); tpl('en-US', X); tpl('fr-FR', Z); declaredForX();
      const err = await refusalOf(() => bareRead('fr-FR'));
      expect([err.code, err.status, err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort()])
        .toEqual(['RESOURCE_CONFLICT', 409, [X, Z].sort()]);
    });

    // [#31593] CONTROL — the moved edit still follows its item: X ships
    // nothing of the name any more (no member), so the row declaring X is
    // the tenant's edit of the item that moved to Z, served at Z.
    it.each([
      ['addition installed first', () => { installZ(); tpl('fr-FR', Z); declaredForX(); }],
      ['row stored first', () => { declaredForX(); installZ(); tpl('fr-FR', Z); }],
    ] as const)('[#32606] CONTROL — X ships nothing of the name: the row declaring X is the moved edit, served at Z (%s; UNCHANGED)', async (_order, arrange) => {
      arrange();
      expect(labelOf(await read(Z, 'fr-FR'))).toBe('pair fr-FR');
      expect(await listed(Z)).toEqual(['pair fr-FR']);
      expect(await forSend(Z)).toEqual(['pair fr-FR']);
      expect((await protocol.listServedOverrides({ packageId: Z })).map((e) => `${e.name}:${e.member}`)).toEqual(['welcome:fr-FR']);
    });

    it('NARROWING — an undeclared row while another App\'s pair stores an undeclared row of the name: neither address serves it, as the registry binds neither (residual 2, contract review F6; BASE at 075fb3188: `?package=Y` served es-ES, `?package=P` fr-FR)', async () => {
      // App B: P ships en-US, Q (on P) ships de-DE; B's pair stores an undeclared fr-FR row.
      // App A: U (on A and P, A's namespace) ships fr-FR, Y ships it-IT; A's pair stores an undeclared es-ES row.
      const BAPP = 'com.beta.base';
      const P = 'com.beta.basep';
      const Q = 'com.beta.baseq';
      const U = 'com.acme.suiteu';
      const BPAIR = `${BAPP}.custom`;
      const module = (id: string, deps: string[], namespace = id.split('.').pop()!) => registry.installPackage({
        id, name: id, version: '1.0.0', type: 'module', namespace, dependencies: Object.fromEntries(deps.map((d) => [d, '^1.0.0'])),
      } as never, 'code');
      registry.installPackage(manifest(BAPP), 'code');
      module(P, [BAPP]);
      module(Q, [BAPP, P]);
      module(U, [APP, P], 'suite');
      tpl('en-US', P);
      tpl('de-DE', Q);
      tpl('fr-FR', U);
      tpl('it-IT', Y);
      const stored = (pairId: string, locale: string, label: string) => {
        const body = { name: 'welcome', label, locale, subject: label, bodyHtml: '<p>p</p>' };
        rows.push({ id: `row_${label}`, type: 'email_template', name: 'welcome', state: 'active', package_id: pairId, bundle_member: locale, metadata: JSON.stringify(body) });
        registry.registerItem('email_template', { ...body, _packageId: pairId, _provenance: 'org' }, 'name' as never);
      };
      stored(BPAIR, 'fr-FR', 'bpair fr-FR');
      stored(PAIR, 'es-ES', 'pair es-ES');
      expect(registry.getPackageScopedItem('email_template', 'welcome', P, 'fr-FR'), 'the registry binds neither row').toBeUndefined();
      expect(registry.getPackageScopedItem('email_template', 'welcome', Y, 'es-ES')).toBeUndefined();
      expect((await read(Y, 'es-ES'))?.item, '`?package=Y`: Y ships no es-ES').toBeUndefined();
      expect((await read(P, 'fr-FR'))?.item, '`?package=P`: P ships no fr-FR').toBeUndefined();
      expect(labelOf(await read(PAIR, 'es-ES')), 'each pair\'s own address still serves its row').toBe('pair es-ES');
      expect(labelOf(await read(BPAIR, 'fr-FR'))).toBe('bpair fr-FR');
      // CONTROL: each holder's own member is still its own.
      expect(labelOf(await read(Y, 'it-IT'))).toBe('suitey it-IT');
      expect(labelOf(await read(P, 'en-US'))).toBe('basep en-US');
    });

    // [#32561 residual 3, epic ruling R4-A] The adoption counts the served
    // holders, as the exact read counts its own: a disabled package holds no
    // name (ADR-0150 D3). With one of two holders disabled, the undeclared
    // row stays the enabled holder's on its address, in its list and in its
    // execution list, while the registry's own binding, over every holder,
    // binds it to no package (a disable never moves it). Re-enabled, refused
    // naming both. Every-holder adoption would withhold it at X: ablation.
    it.each([['enabled holder first', [X, Y]], ['disabled holder first', [Y, X]]] as const)('CONTROL — one of the two holders disabled (%s): the enabled holder\'s address keeps the undeclared row the registry binds to no package; re-enabled, refused naming both', async (_order, order) => {
      for (const id of order) tpl('en-US', id);
      const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
      rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
      registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
      registry.disablePackage(Y);
      expect(registry.getPackageScopedItem('email_template', 'welcome', X, 'de-DE'), 'the registry\'s own binding counts every holder').toBeUndefined();
      expect(registry.overlayRowBinding('email_template', 'welcome', { ...pairDe, _packageId: PAIR }), 'the adoption counts the served holders').toBe(X);
      expect(labelOf(await read(X, 'de-DE'))).toBe('pair de-DE');
      expect(await listed(X)).toContain('pair de-DE');
      expect(await forSend(X)).toContain('pair de-DE');
      registry.enablePackage(Y);
      const err = await refusalOf(() => read(X, 'de-DE'));
      expect([err.status, err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort()]).toEqual([409, [X, Y]]);
      expect(await listed(X)).not.toContain('pair de-DE');
    });

    // [#32561 contract review M1] The adoption settles the bundle-addition
    // rule over every holder and leaves the disabled ones out afterwards, the
    // order `packageScopedHoldersOf` counts the exact read's owner in: a
    // disable never promotes a dependent's addition to an owner. Z (on the
    // App and on Y) ships only fr-FR, an addition to Y; with Y disabled the
    // exact read counts X alone, and the adoption binds the undeclared de-DE
    // row to X too, so X keeps it. Z ships no de-DE, so this is not residual
    // 1. Settling the rule over the served holders only (Y gone, Z an
    // addition to nothing) makes X and Z two owners: X would lose the row.
    it.each([['enabled holder first', [X, Y]], ['disabled holder first', [Y, X]]] as const)('CONTROL — one of the two holders disabled is the base of a bundle addition (%s): the addition stays one, so the enabled holder\'s address and lists keep the undeclared row; re-enabled, refused naming both', async (_order, order) => {
      registry.installPackage({ ...(memberOf(Z) as object), dependencies: { [APP]: '^1.0.0', [Y]: '^1.0.0' } } as never, 'code');
      for (const id of order) tpl('en-US', id);
      tpl('fr-FR', Z);
      const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
      rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
      registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
      registry.disablePackage(Y);
      expect(registry.packageScopedHoldersOf('email_template', 'welcome'), 'the exact read\'s owner count: Z stays an addition to Y').toEqual([X]);
      expect(registry.overlayRowBinding('email_template', 'welcome', { ...pairDe, _packageId: PAIR }), 'the adoption counts as the exact read does').toBe(X);
      expect(labelOf(await read(X, 'de-DE'))).toBe('pair de-DE');
      expect(await listed(X)).toContain('pair de-DE');
      expect(await forSend(X)).toContain('pair de-DE');
      expect(labelOf(await read(Z, 'fr-FR')), 'CONTROL: Z\'s own fr-FR').toBe('zeta fr-FR');
      registry.enablePackage(Y);
      const err = await refusalOf(() => read(X, 'de-DE'));
      expect([err.status, err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort()]).toEqual([409, [X, Y]]);
      expect(await listed(X)).not.toContain('pair de-DE');
    });

    // [#32561 contract review n1] The adoption counts the holders as
    // `packageScopedHoldersOf` counts the exact read's owner: every composite
    // slot, then the package a bare-slot entry binds to. X holding the name
    // only through its own stored row (a row with `package_id` X hydrated
    // into the bare slot, no composite slot) is still X's holding, so the
    // App's undeclared de-DE pair row is X's member on X's address, as on
    // main. Counting composite slots only leaves X out, the row binds to the
    // pair, and X's address would lose it: ablation.
    // [#33131 item 5] X's list and execution list count X's holding the same
    // way, so they carry the member the exact read serves (FROM: they left it
    // out when X held the name through its stored row alone).
    for (const holding of ['its own stored row in the bare slot', 'CONTROL: its composite slot'] as const) {
      it.each([['holding first', true], ['pair row first', false]] as const)(`${holding === 'CONTROL: its composite slot' ? 'CONTROL' : '[#33131] exact read UNCHANGED, lists now agree'} — X holds the name through ${holding} (%s): X's address and lists keep the App's undeclared pair row`, async (_order, holdingFirst) => {
        const xEn = { name: 'welcome', label: 'suitex en-US', locale: 'en-US', subject: 'suitex en-US', bodyHtml: '<p>x</p>' };
        const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
        const registerHolding = () => {
          if (holding === 'CONTROL: its composite slot') { tpl('en-US', X); return; }
          rows.push({ id: 'row_x', type: 'email_template', name: 'welcome', state: 'active', package_id: X, bundle_member: 'en-US', metadata: JSON.stringify(xEn) });
          registry.registerItem('email_template', { ...xEn, _packageId: X, _provenance: 'org' }, 'name' as never);
        };
        const registerPairRow = () => {
          rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
          registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
        };
        if (holdingFirst) { registerHolding(); registerPairRow(); } else { registerPairRow(); registerHolding(); }
        expect(registry.overlayRowBinding('email_template', 'welcome', { ...pairDe, _packageId: PAIR }), 'the adoption counts X as the exact read does').toBe(X);
        expect(labelOf(await read(X, 'de-DE'))).toBe('pair de-DE');
        expect(labelOf(await read(X, 'en-US'))).toBe('suitex en-US');
        // [#33131 item 5] …and X's list and execution list carry it, through either holding: the list counts
        // X's holding as the exact read does (FROM, with X holding through its stored row alone: both lists
        // were `['suitex en-US']`, the exact read serving a member its lists left out).
        expect(await listed(X)).toEqual(['pair de-DE', 'suitex en-US']);
        expect(await forSend(X)).toEqual(['pair de-DE', 'suitex en-US']);
      });
    }

    // [#33131 item 5] The list's widened count is the exact read's: a second holder of the name, or a row that
    // declares another base, still leaves the row out of X's list, as X's exact read refuses or declines it.
    it.each([['holding first', true], ['pair row first', false]] as const)('[#33131] CONTROL — X holds the name through its own stored row beside a second holder Y (%s): X\'s exact read refuses the undeclared pair row naming both, and X\'s lists leave it out', async (_order, holdingFirst) => {
      const xEn = { name: 'welcome', label: 'suitex en-US', locale: 'en-US', subject: 'suitex en-US', bodyHtml: '<p>x</p>' };
      const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
      const registerHolding = () => {
        rows.push({ id: 'row_x', type: 'email_template', name: 'welcome', state: 'active', package_id: X, bundle_member: 'en-US', metadata: JSON.stringify(xEn) });
        registry.registerItem('email_template', { ...xEn, _packageId: X, _provenance: 'org' }, 'name' as never);
        tpl('en-US', Y);
      };
      const registerPairRow = () => {
        rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
        registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
      };
      if (holdingFirst) { registerHolding(); registerPairRow(); } else { registerPairRow(); registerHolding(); }
      const err = await refusalOf(() => read(X, 'de-DE'));
      expect([err.status, err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort()]).toEqual([409, [X, Y]]);
      expect(await listed(X)).toEqual(['suitex en-US']);
      expect(await forSend(X)).toEqual(['suitex en-US']);
    });

    it.each([['holding first', true], ['pair row first', false]] as const)('[#33131] CONTROL — X holds the name through its own stored row, and the pair row declares Y (%s): neither X\'s exact read nor X\'s lists serve it', async (_order, holdingFirst) => {
      const xEn = { name: 'welcome', label: 'suitex en-US', locale: 'en-US', subject: 'suitex en-US', bodyHtml: '<p>x</p>' };
      const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>', overrides: { package: Y } };
      const registerHolding = () => {
        rows.push({ id: 'row_x', type: 'email_template', name: 'welcome', state: 'active', package_id: X, bundle_member: 'en-US', metadata: JSON.stringify(xEn) });
        registry.registerItem('email_template', { ...xEn, _packageId: X, _provenance: 'org' }, 'name' as never);
      };
      const registerPairRow = () => {
        rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
        registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
      };
      if (holdingFirst) { registerHolding(); registerPairRow(); } else { registerPairRow(); registerHolding(); }
      let atX: unknown;
      try { atX = labelOf(await read(X, 'de-DE')); } catch (e) { atX = (e as { status?: number }).status; }
      expect(atX).not.toBe('pair de-DE');
      expect(await listed(X)).toEqual(['suitex en-US']);
      expect(await forSend(X)).toEqual(['suitex en-US']);
    });

  });

  // [#33131 item 4, ruling 6868829990 = A] A pair row declaring a module X of
  // the App that ships nothing of the name, while another module W of the App
  // ships the member, is read as a tenant's edit of an item that moved from X
  // to W (#31593, `isMovedOverrideRowOf`): W's address and lists serve it.
  // Measured, by design: nothing in the stored state tells it apart from a
  // genuine module-to-module move. X's own address refuses naming W.
  it.each([['row stored first', true], ['W registered first', false]] as const)('[#33131 item 4, by design #31593] a pair row declaring a module that ships nothing of the name is the moved edit of the module that ships it (%s): W\'s address and lists serve it, X\'s address refuses naming W', async (_order, rowFirst) => {
    const W = 'com.other.wolf';
    registry.installPackage({ id: W, name: W, version: '1.0.0', type: 'module', namespace: 'wolf', dependencies: { [APP]: '^1.0.0', [X]: '^1.0.0' } } as never, 'code');
    const deRow = { name: 'welcome', label: 'pair de-DE for X', locale: 'de-DE', subject: 's', bodyHtml: '<p>p</p>', overrides: { package: X } };
    const store = () => {
      rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(deRow) });
      registry.registerItem('email_template', { ...deRow, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
    };
    if (rowFirst) { store(); tpl('de-DE', W); } else { tpl('de-DE', W); store(); }
    expect(registry.packageScopedHoldersOf('email_template', 'welcome')).toEqual([W]);
    expect(registry.getPackageScopedItem<{ label: string }>('email_template', 'welcome', W, 'de-DE')?.label, 'the registry item at W is W\'s own').toBe('wolf de-DE');
    const atW = await read(W, 'de-DE') as { item?: { label?: string; _packageId?: string } };
    expect([atW?.item?.label, atW?.item?._packageId]).toEqual(['pair de-DE for X', W]);
    expect(await listed(W)).toEqual(['pair de-DE for X']);
    expect(await forSend(W)).toEqual(['pair de-DE for X']);
    const err = await refusalOf(() => read(X, 'de-DE'));
    expect([err.status, err.refusal.candidates]).toEqual([409, [{ kind: 'package', packageId: W }]]);
  });

  it('a sole owner keeps its member: another package of the pair does not serve it (delta review S2; through the doors the qualifier refuses the non-holder first)', async () => {
    tpl('en-US', X);
    pairRow();
    expect(registry.packageScopedHoldersOf('email_template', 'welcome')).toEqual([X]);
    expect(labelOf(await read(X, 'fr-FR')), 'the owner').toBe('pair fr-FR');
    let served: unknown;
    try { served = labelOf(await read(Y, 'fr-FR')); } catch (e) { served = (e as { code?: string }).code; }
    expect(served, 'Y shares the pair but holds no template of the name').toBe('RESOURCE_CONFLICT');
    expect(await listed(Y)).not.toContain('pair fr-FR');
  });
});

/**
 * [#32849, ADR-0146 D8 item 2, ADR-0150 D4] The bare LAYERED read of an
 * addition's own member whose declared override the App's pair stores. X
 * ships `welcome` (`en-US`), the addition Z on X ships its `fr-FR`, and a row
 * of the App's pair declares `overrides.package` Z for `fr-FR`. The plain read
 * naming no package serves that override since the bare member read's fix
 * (`declaredMemberOverrideAddressOf`); the layered read is "what `getMetaItem`
 * would return" as `effective`, so it reads the member at Z too.
 *
 * BASE (measured on `claude/area-E1-32622` e516f353, this fixture, before the
 * change): bare `getMetaItemLayered({ member: 'fr-FR' })` answered `code`
 * and `effective` `zeta fr-FR` with `overlay` null in both install orders,
 * while `?package=Z` answered `effective` `pair fr-FR` and the plain bare read
 * `pair fr-FR`; the door's step 1c (`packagelessLayeredReadRefusal`) refused
 * nothing.
 */
describe('[#32849] the bare layered read serves the pair\'s declared override of an addition Z\'s own locale as `effective`, as `?package=Z` does', () => {
  const APP = 'com.acme.suite';
  const X = 'com.acme.suitex';
  const Z = 'com.acme.zeta';
  const PAIR = `${APP}.custom`;
  const moduleOf = (id: string, dependencies: Record<string, string>) => ({
    id, name: id, version: '1.0.0', type: 'module', namespace: id.split('.').pop()!, dependencies,
  }) as never;
  const installZ = () => registry.installPackage(moduleOf(Z, { [APP]: '^1.0.0', [X]: '^1.0.0' }), 'code');
  const tpl = (locale: string, packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale,
    subject: `${packageId.split('.').pop()} ${locale}`, bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  /** A row of the App's pair for `fr-FR`; an active one is hydrated as the boot lays it. */
  const pairRow = (over: Record<string, unknown> = {}, state: 'active' | 'draft' = 'active') => {
    const body = { name: 'welcome', label: state === 'draft' ? 'pair fr-FR draft' : 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>', ...over };
    rows.push({ id: `row_fr_${state}`, type: 'email_template', name: 'welcome', state, package_id: PAIR, bundle_member: 'fr-FR', metadata: JSON.stringify(body) });
    if (state === 'active') registry.registerItem('email_template', { ...body, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
  };
  type Layers = { code?: { label?: string } | null; overlay?: { label?: string } | null; effective?: { label?: string; _packageId?: string } | null; draft?: { label?: string } | null; packageId?: string };
  const layered = (member: string, packageId?: string, withDraft = false) => protocol.getMetaItemLayered({
    type: 'email_template', name: 'welcome', member, ...(packageId ? { packageId } : {}),
  } as never, { withDraft } as never) as Promise<Layers>;
  const layersOf = (a: Layers) => [a.code?.label ?? null, a.overlay?.label ?? null, a.effective?.label ?? null, a.packageId];

  beforeEach(() => {
    registry.installPackage(manifest(APP), 'code');
    registry.installPackage(moduleOf(X, { [APP]: '^1.0.0' }), 'code');
    registry.installPackage(manifest(PAIR), 'code');
  });

  it.each([
    ['addition installed first', () => { installZ(); tpl('en-US', X); tpl('fr-FR', Z); pairRow({ overrides: { package: Z } }); }],
    ['row stored first', () => { tpl('en-US', X); pairRow({ overrides: { package: Z } }); installZ(); tpl('fr-FR', Z); }],
  ] as const)('the bare layered read of `fr-FR` answers Z\'s layers with the override as `effective` (%s; BASE: `effective` `zeta fr-FR`, no overlay)', async (_order, arrange) => {
    arrange();
    const atZ = await layered('fr-FR', Z);
    expect(layersOf(atZ), 'CONTROL: `?package=Z&member=fr-FR&layers=true` (UNCHANGED)').toEqual(['zeta fr-FR', 'pair fr-FR', 'pair fr-FR', Z]);
    expect(await protocol.packagelessLayeredReadRefusal({ type: 'email_template', name: 'welcome', member: 'fr-FR' } as never), 'the door\'s step 1c refuses nothing').toBeUndefined();
    const bare = await layered('fr-FR');
    expect(layersOf(bare), 'bare `?member=fr-FR&layers=true`').toEqual(['zeta fr-FR', 'pair fr-FR', 'pair fr-FR', Z]);
    expect(bare.effective, '`effective` is the document `?package=Z` serves').toEqual(atZ.effective);
    expect(labelOf(await protocol.getMetaItem({ type: 'email_template', name: 'welcome', member: 'fr-FR' } as never)), '`effective` is what the plain bare read serves').toBe('pair fr-FR');
    // CONTROL: X's own member is untouched by the override of Z's.
    expect(layersOf(await layered('en-US')), 'bare `?member=en-US` (UNCHANGED)').toEqual(['suitex en-US', null, 'suitex en-US', X]);
  });

  it('the draft layer stays the strict draft read\'s, which the arm does not move: the pair\'s pending draft of `fr-FR` (UNCHANGED; at Z\'s address it is no draft)', async () => {
    installZ(); tpl('en-US', X); tpl('fr-FR', Z);
    pairRow({ overrides: { package: Z } });
    pairRow({ overrides: { package: Z } }, 'draft');
    const strictDraft = labelOf(await protocol.getMetaItem({ type: 'email_template', name: 'welcome', member: 'fr-FR', state: 'draft' } as never));
    expect(strictDraft, 'the plain bare strict draft read').toBe('pair fr-FR draft');
    const bare = await layered('fr-FR', undefined, true);
    expect([bare.effective?.label, bare.draft?.label ?? null], 'bare `?member=fr-FR&layers=true` with drafts').toEqual(['pair fr-FR', strictDraft]);
    expect((await layered('fr-FR', Z, true)).draft ?? null, 'CONTROL: `?package=Z` reads no draft there (UNCHANGED)').toBeNull();
  });

  it.each([
    ['no row stored', () => { installZ(); tpl('en-US', X); tpl('fr-FR', Z); }],
    ['an undeclared pair row of the locale', () => { installZ(); tpl('en-US', X); tpl('fr-FR', Z); pairRow(); }],
  ] as const)('CONTROL — no override of Z declared (%s): the bare layered read answers Z\'s own `fr-FR` and no overlay (UNCHANGED)', async (_order, arrange) => {
    arrange();
    expect(layersOf(await layered('fr-FR'))).toEqual(['zeta fr-FR', null, 'zeta fr-FR', Z]);
  });

  it('CONTROL — the row declares X (the #32606 shape): the bare layered read is not moved to Z, and keeps its refusal naming both (UNCHANGED)', async () => {
    installZ(); tpl('en-US', X); tpl('fr-FR', Z);
    pairRow({ overrides: { package: X } });
    const err = await refusalOf(() => layered('fr-FR'));
    expect([err.code, err.status, err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort()])
      .toEqual(['RESOURCE_CONFLICT', 409, [X, Z].sort()]);
  });
});

/**
 * [#32849, ADR-0146 D8 item 2, ADR-0150 D4] The read naming NO member of a
 * name whose canonical member (`en-US`) an addition ships, with the App's pair
 * storing that addition's declared override of it. X ships `welcome` in
 * `fr-FR`, the addition Z on X ships its `en-US`, and a row of the App's pair
 * declares `overrides.package` Z for `en-US`. A read naming no member
 * addresses the canonical member, the same request as `?member=en-US`, so it
 * serves what that read serves: the override, at Z.
 *
 * BASE (measured on `main` b8456ebd4a, this fixture, both install orders):
 * the plain bare read and the bare execution read served `zeta en-US`, and
 * the bare layered read answered `effective` `zeta en-US` with `overlay`
 * null, while `?member=en-US`, `?package=Z` and the layered `?member=en-US`
 * served `pair en-US`. `/published` asks the layered read naming no member
 * for its overlay exit, so it found no runtime-published row there either.
 */
describe('[#32849] the read naming no member serves the pair\'s declared override of the canonical member an addition Z ships, as `?member=en-US` does', () => {
  const APP = 'com.acme.suite';
  const X = 'com.acme.suitex';
  const Z = 'com.acme.zeta';
  const PAIR = `${APP}.custom`;
  const moduleOf = (id: string, dependencies: Record<string, string>) => ({
    id, name: id, version: '1.0.0', type: 'module', namespace: id.split('.').pop()!, dependencies,
  }) as never;
  const installZ = () => registry.installPackage(moduleOf(Z, { [APP]: '^1.0.0', [X]: '^1.0.0' }), 'code');
  const tpl = (locale: string, packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale,
    subject: `${packageId.split('.').pop()} ${locale}`, bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  /** A row of the App's pair for the canonical member (stored with no `bundle_member`); an active one is hydrated as the boot lays it. */
  const pairRow = (over: Record<string, unknown> = {}, state: 'active' | 'draft' = 'active') => {
    const body = { name: 'welcome', label: state === 'draft' ? 'pair en-US draft' : 'pair en-US', locale: 'en-US', subject: 'pair en-US', bodyHtml: '<p>p</p>', ...over };
    rows.push({ id: `row_en_${state}`, type: 'email_template', name: 'welcome', state, package_id: PAIR, bundle_member: null, metadata: JSON.stringify(body) });
    if (state === 'active') registry.registerItem('email_template', { ...body, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
  };
  type Served = { item?: { label?: string; _packageId?: string }; packageId?: string } | undefined;
  type Layers = { code?: { label?: string } | null; overlay?: { label?: string } | null; effective?: { label?: string; _packageId?: string } | null; draft?: { label?: string } | null; packageId?: string };
  const T = { type: 'email_template', name: 'welcome' } as const;
  const plain = (over: Record<string, unknown> = {}, face: 'served' | 'execution' = 'served') =>
    (face === 'served' ? protocol.getMetaItem : protocol.getMetaItemForExecution).call(protocol, { ...T, ...over } as never) as Promise<Served>;
  const layered = (over: Record<string, unknown> = {}, withDraft = false) =>
    protocol.getMetaItemLayered({ ...T, ...over } as never, { withDraft } as never) as Promise<Layers>;
  const servedOf = (a: Served) => [a?.item?.label ?? null, a?.item?._packageId ?? null, a?.packageId];
  const layersOf = (a: Layers) => [a.code?.label ?? null, a.overlay?.label ?? null, a.effective?.label ?? null, a.packageId];

  beforeEach(() => {
    registry.installPackage(manifest(APP), 'code');
    registry.installPackage(moduleOf(X, { [APP]: '^1.0.0' }), 'code');
    registry.installPackage(manifest(PAIR), 'code');
  });

  it.each([
    ['addition installed first', () => { installZ(); tpl('fr-FR', X); tpl('en-US', Z); pairRow({ overrides: { package: Z } }); }],
    ['row stored first', () => { tpl('fr-FR', X); pairRow({ overrides: { package: Z } }); installZ(); tpl('en-US', Z); }],
  ] as const)('the plain, execution and layered reads naming no member serve the override at Z, as `?member=en-US` does (%s; BASE: `zeta en-US`, no overlay)', async (_order, arrange) => {
    arrange();
    const named = await plain({ member: 'en-US' });
    expect(servedOf(named), 'CONTROL: bare `?member=en-US` (UNCHANGED since the member read\'s fix)').toEqual(['pair en-US', Z, Z]);
    expect(servedOf(await plain()), 'bare, no member').toEqual(servedOf(named));
    expect(servedOf(await plain({}, 'execution')), 'the bare execution read, no member').toEqual(['pair en-US', Z, Z]);
    const atZ = await layered({ packageId: Z });
    expect(layersOf(atZ), 'CONTROL: `?package=Z&layers=true` (UNCHANGED)').toEqual(['zeta en-US', 'pair en-US', 'pair en-US', Z]);
    expect(await protocol.packagelessLayeredReadRefusal(T as never), 'the door\'s step 1c refuses nothing').toBeUndefined();
    // `/published` reads this same call for its overlay exit.
    const bare = await layered();
    expect(layersOf(bare), 'bare `?layers=true`, no member').toEqual(layersOf(atZ));
    expect(bare.effective, '`effective` is the document `?member=en-US` serves').toEqual(atZ.effective);
    expect(layersOf(await layered({ member: 'en-US' })), 'CONTROL: bare `?member=en-US&layers=true` (UNCHANGED)').toEqual(layersOf(atZ));
    // CONTROL: X's own member is untouched by the override of Z's.
    expect(servedOf(await plain({ member: 'fr-FR' })), 'bare `?member=fr-FR` (UNCHANGED)').toEqual(['suitex fr-FR', X, X]);
  });

  it('the draft stays at the strict draft read\'s address, which the arm does not move: the pair\'s pending draft (UNCHANGED; at Z\'s address it is no draft)', async () => {
    installZ(); tpl('fr-FR', X); tpl('en-US', Z);
    pairRow({ overrides: { package: Z } });
    pairRow({ overrides: { package: Z } }, 'draft');
    const strictDraft = await plain({ state: 'draft' });
    expect([strictDraft?.item?.label, strictDraft?.item?._packageId], 'the plain bare strict draft read, no member').toEqual(['pair en-US draft', PAIR]);
    const bare = await layered({}, true);
    expect([bare.effective?.label, bare.draft?.label ?? null], 'bare `?layers=true` with drafts, no member').toEqual(['pair en-US', 'pair en-US draft']);
    expect((await layered({ packageId: Z }, true)).draft ?? null, 'CONTROL: `?package=Z` reads no draft there (UNCHANGED)').toBeNull();
  });

  it.each([
    ['no row stored', () => { installZ(); tpl('fr-FR', X); tpl('en-US', Z); }],
    ['an undeclared pair row of the canonical member', () => { installZ(); tpl('fr-FR', X); tpl('en-US', Z); pairRow(); }],
  ] as const)('CONTROL — no override of Z declared (%s): the reads naming no member serve Z\'s own `en-US` and no overlay (UNCHANGED)', async (_order, arrange) => {
    arrange();
    expect(servedOf(await plain())).toEqual(['zeta en-US', Z, Z]);
    expect(servedOf(await plain({}, 'execution'))).toEqual(['zeta en-US', Z, Z]);
    expect(layersOf(await layered())).toEqual(['zeta en-US', null, 'zeta en-US', Z]);
  });

  it('CONTROL — the row declares X (the #32606 shape): the reads naming no member are not moved to Z, and keep their refusal naming both (UNCHANGED)', async () => {
    installZ(); tpl('fr-FR', X); tpl('en-US', Z);
    pairRow({ overrides: { package: X } });
    for (const read of [() => plain(), () => layered()]) {
      const err = await refusalOf(read);
      expect([err.code, err.status, err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort()])
        .toEqual(['RESOURCE_CONFLICT', 409, [X, Z].sort()]);
    }
  });

  it('CONTROL — the shipper Z disabled: the plain read naming no member answers Z\'s withheld item, and the layered read is not moved by the override (UNCHANGED)', async () => {
    installZ(); tpl('fr-FR', X); tpl('en-US', Z);
    pairRow({ overrides: { package: Z } });
    registry.disablePackage(Z);
    expect(servedOf(await plain()), 'bare, no member').toEqual([null, null, Z]);
    expect(layersOf(await layered()), 'bare `?layers=true`, no member').toEqual(['zeta en-US', null, 'zeta en-US', Z]);
  });
});

/**
 * [#33817, from #33131 N1] A package X of an App holds the name only through
 * its own stored row (`package_id` X, hydrated into the bare slot), and that
 * holding is a bundle ADDITION to a holder D: D ships the name, D is in X's
 * declared dependency closure and outside X's App (a module of another App),
 * and X's row carries a member D does not ship. The App's customization pair
 * stores an undeclared row of another member. The review read (PR #33220, N1)
 * predicted that X's scoped list leaves the pair row out while X's exact read
 * admits X and serves it.
 *
 * MEASURED on `main` 1e65a389 with this fixture, both registration orders:
 * they DISAGREE, as predicted. `packageScopedHoldersOf` with no caller drops X
 * (an addition to D), so the list's `holdsNameForExactRead` is false and X's
 * list and execution list leave the row out; X's exact read admits X (asked
 * as the caller it names), the registry binds the row to X
 * (`overlayRowBinding`), and `?package=X&member=de-DE` serves it. This pin
 * records the cells as they are today; the route (which side moves) is the
 * card's open question, so the fix flips the side it decides.
 */
describe('[#33817] a package holding the name only through a stored row that is a bundle addition to a closure dependency outside its App: its exact read serves the App pair\'s undeclared row, its scoped list leaves it out (measured, unresolved)', () => {
  const APP = 'com.acme.suite';
  const X = 'com.acme.suitex';
  /** D's own App: D is a module of another App, so it is outside X's (X then has one App, APP). */
  const OTHER = 'com.other.base';
  const D = 'com.other.dee';
  const PAIR = `${APP}.custom`;
  const read = (packageId: string, member: string) => protocol.getMetaItem({
    type: 'email_template', name: 'welcome', packageId, member,
  } as never) as Promise<{ item?: { label?: string } } | undefined>;
  const listed = async (packageId: string) => ((await protocol.getMetaItems({ type: 'email_template', packageId } as never)) as { items?: Array<{ label?: string }> })
    .items?.map((i) => i.label).sort();
  const forSend = async (packageId: string) => ((await protocol.getMetaItemsForExecution({ type: 'email_template', packageId } as never)) as { items?: Array<{ label?: string }> })
    .items?.map((i) => i.label).sort();

  beforeEach(() => {
    registry.installPackage(manifest(APP), 'code');
    registry.installPackage(manifest(OTHER), 'code');
    registry.installPackage({
      id: D, name: D, version: '1.0.0', type: 'module', namespace: 'dee', dependencies: { [OTHER]: '^1.0.0' },
    } as never, 'code');
    registry.installPackage({
      id: X, name: X, version: '1.0.0', type: 'module', namespace: 'suitex',
      dependencies: { [APP]: '^1.0.0', [D]: '^1.0.0' },
    } as never, 'code');
    registry.installPackage(manifest(PAIR), 'code');
    registry.registerItem('email_template', {
      name: 'welcome', label: 'dee en-US', locale: 'en-US', subject: 'dee en-US', bodyHtml: '<p>d</p>',
    }, 'name' as never, D);
  });

  it.each([['holding first', true], ['pair row first', false]] as const)('X\'s exact read serves the pair\'s undeclared de-DE row; X\'s list and execution list leave it out (%s)', async (_order, holdingFirst) => {
    const xFr = { name: 'welcome', label: 'suitex fr-FR', locale: 'fr-FR', subject: 'suitex fr-FR', bodyHtml: '<p>x</p>' };
    const pairDe = { name: 'welcome', label: 'pair de-DE', locale: 'de-DE', subject: 'pair de-DE', bodyHtml: '<p>p</p>' };
    const registerHolding = () => {
      rows.push({ id: 'row_x', type: 'email_template', name: 'welcome', state: 'active', package_id: X, bundle_member: 'fr-FR', metadata: JSON.stringify(xFr) });
      registry.registerItem('email_template', { ...xFr, _packageId: X, _provenance: 'org' }, 'name' as never);
    };
    const registerPairRow = () => {
      rows.push({ id: 'row_de', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'de-DE', metadata: JSON.stringify(pairDe) });
      registry.registerItem('email_template', { ...pairDe, _packageId: PAIR, _provenance: 'org' }, 'name' as never);
    };
    if (holdingFirst) { registerHolding(); registerPairRow(); } else { registerPairRow(); registerHolding(); }

    // The fixture is the card's: X's holding is an addition to D, so the served holders leave X out…
    expect(registry.packageScopedHoldersOf('email_template', 'welcome'), 'X is an addition to D').not.toContain(X);
    // …X's own count keeps it (the exact read's admission), and the registry binds the pair's row to X.
    expect(registry.packageScopedHoldersOf('email_template', 'welcome', X), 'the caller keeps its own holding').toContain(X);
    expect(registry.overlayRowBinding('email_template', 'welcome', { ...pairDe, _packageId: PAIR })).toBe(X);

    // The two sides disagree today: the exact read serves the row, both lists leave it out.
    expect(labelOf(await read(X, 'de-DE')), '`?package=X&member=de-DE`').toBe('pair de-DE');
    expect(await listed(X)).toEqual(['suitex fr-FR']);
    expect(await forSend(X)).toEqual(['suitex fr-FR']);

    // CONTROL: X's own member is X's, D's list is D's own, and the pair's own address serves its row.
    expect(labelOf(await read(X, 'fr-FR'))).toBe('suitex fr-FR');
    expect(await listed(D)).toEqual(['dee en-US']);
    expect(labelOf(await read(PAIR, 'de-DE'))).toBe('pair de-DE');
  });
});

/**
 * [#32183, epic rulings R4-B and R4-B2] A name only a disabled package holds,
 * read at an address that neither holds it nor is a pair of a holder (a
 * sibling module of the App), at a member only the App's customization pair
 * stores. The metadata service answers the pair's row by name, as in the
 * contract review's measurement (6819947096), so a layer of the exact read
 * reaches it.
 *
 * FROM (`main` 216674301, measured on this fixture): `?package=Y&member=fr-FR`,
 * its namespace path and `_env` refuse 409 naming X. The round-3 head served
 * the pair's row at the first two and at `_env`. TO: the first two answer 404
 * (row 17: an exact address of such a name serves only a row stored under
 * its own package); `_env` kept `main`'s 409 (R4-B2: with no served holder,
 * its admission judged every holder).
 *
 * [#33385, #32183 row 17 (ruling R4-B2 on PR #32497)] At each door `_env`
 * moves FROM that 409 naming X TO 404: the protocol's refusal is marked as a
 * name only disabled packages hold, and the doors admit it when the read
 * naming no package withholds the name, which it does here (the pair's row is
 * withheld with its disabled holder, #32814). The REST and runtime pins of
 * the 404 live with those doors.
 */
describe('[#32183] a name only a disabled package holds, at an address that neither holds it nor pairs a holder', () => {
  const APP = 'com.acme.suite';
  const X = 'com.acme.suitex';
  const Y = 'com.acme.suitey';
  const PAIR = `${APP}.custom`;
  const memberOf = (id: string) => ({
    id, name: id, version: '1.0.0', type: 'module', namespace: id.split('.').pop()!,
    dependencies: { [APP]: '^1.0.0' },
  }) as never;
  const pairBody = { name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>', _packageId: PAIR };
  const storedRow = (packageId: string, label: string) => rows.push({
    id: `row_${packageId}`, type: 'email_template', name: 'welcome', state: 'active', package_id: packageId, bundle_member: 'fr-FR',
    metadata: JSON.stringify({ name: 'welcome', label, locale: 'fr-FR', subject: label, bodyHtml: '<p>r</p>' }),
  });
  let served: ObjectStackProtocolImplementation;
  const at = (packageId: string) => served.getMetaItem({ type: 'email_template', name: 'welcome', packageId, member: 'fr-FR' } as never);
  const atNamespace = () => {
    const address = served.resolveMetaItemAddress({ type: 'email_template', segment: 'suitey', name: 'welcome' });
    expect(address).toEqual({ kind: 'namespace', namespace: 'suitey', packageId: Y });
    return at((address as { packageId: string }).packageId);
  };
  const atEnvironment = () => {
    served.admitEnvironmentQualifier({ type: 'email_template', name: 'welcome', member: 'fr-FR' });
    return served.getMetaItem({ type: 'email_template', name: 'welcome', member: 'fr-FR' } as never);
  };
  const READS = [['?package=Y', () => at(Y)], ['its namespace path', atNamespace], ['_env', atEnvironment]] as const;

  beforeEach(() => {
    registry.installPackage(manifest(APP), 'code');
    registry.installPackage(memberOf(X), 'code');
    registry.installPackage(memberOf(Y), 'code');
    registry.installPackage(manifest(PAIR), 'code');
    registry.registerItem('email_template', {
      name: 'welcome', label: 'suitex en-US', locale: 'en-US', subject: 'suitex en-US', bodyHtml: '<p>x</p>',
    }, 'name' as never, X);
    storedRow(PAIR, 'pair fr-FR');
    const metadata = {
      get: vi.fn(async () => ({ ...pairBody })),
      getDiagnosed: vi.fn(async () => ({ data: { ...pairBody }, degraded: false, errors: [] })),
    };
    served = new ObjectStackProtocolImplementation(engine as never, () => new Map<string, unknown>([['metadata', metadata]]));
  });

  it.each(READS.slice(0, 2))('X disabled: %s at that member answers 404, never the pair\'s row (R4-B)', async (_label, read) => {
    registry.disablePackage(X);
    const answer = await read();
    expect(answer?.item).toBeUndefined();
    expect(JSON.stringify(answer ?? null)).not.toContain('pair fr-FR');
  });

  // [#38753, #32354] FROM (`main` 8338d070) the marked refusal named X
  // (`candidates: [X]`) TO naming no package: a disabled package holds no
  // name and is never named. The doors answer the read naming no package's
  // 404 here, as before.
  it('[#33385, row 17 / R4-B2; #38753] X disabled: `_env` at that member is refused MARKED as a name only disabled packages hold, naming no package, and the read naming no package withholds it, so each door answers 404', async () => {
    registry.disablePackage(X);
    const err = await refusalOf(() => served.admitEnvironmentQualifier({ type: 'email_template', name: 'welcome', member: 'fr-FR' }));
    expect([err.status, err.refusal.reason, err.refusal.candidates]).toEqual([409, 'not-held-by-qualifier', []]);
    expect(JSON.stringify({ message: err.message, refusal: err.refusal })).not.toContain(X);
    expect((err as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal')]).toBe(true);
    const bare = await served.getMetaItem({ type: 'email_template', name: 'welcome', member: 'fr-FR' } as never);
    expect(bare?.item).toBeUndefined();
    expect(JSON.stringify(bare ?? null)).not.toContain('pair fr-FR');
  });

  // [#38753, #32354] What the doors answer when the read naming no package
  // does NOT withhold the name: the marked refusal's judgment restates that
  // read's answer naming the ENABLED packages it answers with, never X. FROM
  // (`main` 8338d070) the doors rethrew the refusal naming X.
  it('[#38753] X disabled: the marked refusal\'s judgment names the enabled package the read naming no package answers with, never X; naming none, it admits', async () => {
    registry.disablePackage(X);
    const err = await refusalOf(() => served.admitEnvironmentQualifier({ type: 'email_template', name: 'welcome', member: 'fr-FR' }));
    const judge = (err as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.metadata-protocol.environmentReadRefusal')] as
      (outcome: { answer?: unknown; error?: unknown }) => { status: number; refusal: { reason: string; candidates: unknown[] }; message: string } | undefined;
    expect(typeof judge).toBe('function');
    const namesY = (restated: ReturnType<typeof judge>, label: string) => {
      expect([label, restated?.status, restated?.refusal.reason, restated?.refusal.candidates]).toEqual([label, 409, 'not-held-by-qualifier', [{ kind: 'package', packageId: Y }]]);
      expect(restated?.message, label).not.toContain(X);
    };
    // The plain read states its holder as `packageId`; a draft read stamps the item only.
    namesY(judge({ answer: { item: { name: 'welcome' }, packageId: Y } }), 'plain read');
    namesY(judge({ answer: { item: { name: 'welcome', _packageId: Y } } }), 'draft read');
    // The read's own refusal naming X and Y: Y alone.
    const both = await refusalOf(() => { throw new PackageScopedNameRefusedError({ status: 'refused', reason: 'ambiguous-in-environment', type: 'email_template', name: 'welcome', callerPackageId: null, candidates: [{ kind: 'package', packageId: X }, { kind: 'package', packageId: Y }], message: 'm' }); });
    namesY(judge({ error: both }), 'refusal');
    // Naming no enabled package (an item of none, X's own, a failure that is no refusal): admitted.
    expect(judge({ answer: { item: { name: 'welcome' } } })).toBeUndefined();
    expect(judge({ answer: { item: { name: 'welcome' }, packageId: X } })).toBeUndefined();
    expect(judge({ error: new Error('store down') })).toBeUndefined();
  });

  it('CONTROL — X enabled: `_env` refuses naming X, unmarked', async () => {
    const err = await refusalOf(() => served.admitEnvironmentQualifier({ type: 'email_template', name: 'welcome', member: 'fr-FR' }));
    expect((err as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal')]).toBeUndefined();
  });

  it('CONTROL — X disabled: a row stored under Y\'s own package is served at Y', async () => {
    storedRow(Y, 'suitey row fr-FR');
    registry.disablePackage(X);
    expect(labelOf(await at(Y))).toBe('suitey row fr-FR');
  });

  it('CONTROL — X enabled: each of the three refuses 409 naming X, as on main', async () => {
    for (const [label, read] of READS) {
      const err = await refusalOf(read);
      expect([err.status, err.refusal.reason, err.refusal.candidates], label).toEqual([409, 'not-held-by-qualifier', [{ kind: 'package', packageId: X }]]);
    }
  });
});

/**
 * [#32183, epic ruling R4-C] `?package=DISABLED&member=` where only the
 * disabled package's customization pair stores the member. FROM (`main`
 * 216674301, measured): 200 with the pair's row, one holder or two, both
 * orders; `?package=DISABLED.custom&member=` the same. TO: 404, the disabled
 * package's withheld item, at both (`disabledExactAddressHolder`): an address
 * that reads only a disabled package never serves its customization (row 23).
 * Re-enabled, as FROM.
 */
describe('[#32183] `?package=DISABLED&member=` where only the pair\'s row carries the member', () => {
  const tpl = (packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} en-US`, locale: 'en-US', subject: 'en', bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const at = (packageId: string) => protocol.getMetaItem({ type: 'email_template', name: 'welcome', packageId, member: 'fr-FR' } as never);
  const STATES = [['one holder', [A]], ['two holders, the disabled one first', [A, B]], ['two holders, the enabled one first', [B, A]]] as const;

  it.each(STATES)('%s: A disabled, `?package=A` and `?package=A.custom` at the member answer 404; re-enabled, the pair\'s row', async (_state, order) => {
    for (const id of order) tpl(id);
    rows.push({
      id: 'row_fr', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR_A, bundle_member: 'fr-FR',
      metadata: JSON.stringify({ name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>' }),
    });
    registry.disablePackage(A);
    for (const address of [A, PAIR_A]) {
      const answer = await at(address);
      expect(answer?.item, address).toBeUndefined();
      expect(JSON.stringify(answer ?? null), address).not.toContain('pair fr-FR');
    }
    registry.enablePackage(A);
    for (const address of [A, PAIR_A]) expect(labelOf(await at(address)), address).toBe('pair fr-FR');
  });
});

/**
 * [#31699, epic ruling 6761802819] A package-less row of a name two or more
 * packages hold is the customization of one holder and cannot say which
 * (ADR-0150 D4). Once a second namespace may install a name one package held,
 * serving it on both holders' exact addresses would give one package's
 * customization to the other: each exact read refuses it naming every holder,
 * and the list scoped to a holder (which the send reads) leaves it out.
 */
describe('[#31699] a package-less row of a name two packages hold is no holder\'s own', () => {
  const tpl = (locale: string, packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale,
    subject: `${packageId.split('.').pop()} ${locale}`, bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  // The row as the store writes it: the canonical member (`en-US`) is
  // `bundle_member: null`, never its value (`overlayMemberValue`,
  // metadata-protocol `migrations/overlay-index.ts`); any other member, its value.
  const envRow = (locale: string) => rows.push({
    id: `env_${locale}`, type: 'email_template', name: 'welcome', state: 'active', package_id: null,
    bundle_member: locale === 'en-US' ? null : locale,
    metadata: JSON.stringify({ name: 'welcome', label: `env ${locale}`, locale, subject: `env ${locale}`, bodyHtml: '<p>e</p>' }),
  });
  const read = (packageId: string, member: string) => protocol.getMetaItem({
    type: 'email_template', name: 'welcome', packageId, member,
  } as never);
  const listed = async (packageId: string) => ((await protocol.getMetaItems({ type: 'email_template', packageId } as never)) as { items?: Array<{ label?: string }> })
    .items?.map((i) => i.label).sort();
  const forSend = async (packageId: string) => ((await protocol.getMetaItemsForExecution({ type: 'email_template', packageId } as never)) as { items?: Array<{ label?: string }> })
    .items?.map((i) => i.label).sort();

  beforeEach(() => {
    registry.installPackage(manifest(A), 'code');
    registry.installPackage(manifest(B), 'code');
  });

  it('two holders: both exact reads of the package-less member refuse 409 naming both; each list, and the send\'s read, serves the holder\'s own', async () => {
    tpl('en-US', A);
    tpl('en-US', B);
    envRow('en-US');
    envRow('fr-FR');
    for (const at of [A, B]) {
      const err = await refusalOf(() => read(at, 'fr-FR'));
      expect([err.code, err.status, err.refusal.reason], at).toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-closure']);
      expect(err.refusal.candidates, at).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
    }
    expect(await listed(A)).toEqual(['alpha en-US']);
    expect(await listed(B)).toEqual(['beta en-US']);
    expect(await forSend(A)).toEqual(['alpha en-US']);
    expect(await forSend(B)).toEqual(['beta en-US']);
  });

  it('CONTROL — one holder: the package-less row is that holder\'s customization, on its exact address and in its list', async () => {
    tpl('en-US', A);
    envRow('en-US');
    envRow('fr-FR');
    expect(labelOf(await read(A, 'fr-FR'))).toBe('env fr-FR');
    expect(await listed(A)).toEqual(['env en-US']);
    expect(await forSend(A)).toEqual(['env en-US']);
  });

  // [#32568, epic ruling 6817768147] `agent`, `skill` and `app` are sealed
  // managed types: their package-less item of a name a package ships is
  // declined at every holder's exact address (below, `[#32568]`), with one
  // holder or two. The D4 refusal pinned here is the overlay types'.
  for (const type of ['dashboard', 'report']) {
    it(`${type}: the environment's item of a name two packages hold is refused on both exact addresses naming both; with one holder it is served`, async () => {
      envItem(type, 'dup');
      ship(type, 'dup', A);
      expect(labelOf(await protocol.getMetaItem({ type, name: 'dup', packageId: A } as never)), 'one holder').toBe(`env ${type}`);
      ship(type, 'dup', B);
      for (const at of [A, B]) {
        const err = await refusalOf(() => protocol.getMetaItem({ type, name: 'dup', packageId: at } as never));
        expect([err.status, err.refusal.reason], at).toEqual([409, 'ambiguous-in-closure']);
        expect(err.refusal.candidates, at).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
      }
    });
  }

  // [#32183, seat ruling A on the open question] The exact read judges the
  // served holders: with the other holder disabled, the package-less row is
  // the enabled holder's customization, served on its address; re-enabled,
  // it is refused naming both again. Never a refusal naming the disabled one.
  // [#32568, epic ruling 6817768147] Only the overlay type stays here:
  // `agent` is a sealed managed type, whose package-less item is declined at
  // every holder's exact address, one holder served or two (below).
  for (const type of ['dashboard']) {
    it(`[#32183] ${type}: the environment's item of a name two packages hold, one disabled, is the enabled holder's on its exact address; re-enabled, refused naming both`, async () => {
      envItem(type, 'dup');
      ship(type, 'dup', A);
      ship(type, 'dup', B);
      registry.disablePackage(B);
      expect(labelOf(await protocol.getMetaItem({ type, name: 'dup', packageId: A } as never))).toBe(`env ${type}`);
      registry.enablePackage(B);
      const err = await refusalOf(() => protocol.getMetaItem({ type, name: 'dup', packageId: A } as never));
      expect([err.status, err.refusal.reason]).toEqual([409, 'ambiguous-in-closure']);
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
    });
  }

  // [#32568 × #32183, epic ruling 6817768147] A sealed type (`agent`): the
  // environment's item is declined at the enabled holder's exact address
  // with the other holder disabled, and at both re-enabled; each serves its
  // own. FROM (`main` with #32497): with B disabled, A's address served the
  // environment's item; re-enabled, refused naming both.
  it('[#32568 × #32183] agent: the environment\'s item of a name two packages hold is declined at the enabled holder\'s exact address, one disabled or neither (#32497: served there with one disabled, 409 naming both re-enabled)', async () => {
    envItem('agent', 'dup');
    ship('agent', 'dup', A);
    ship('agent', 'dup', B);
    registry.disablePackage(B);
    expect(labelOf(await protocol.getMetaItem({ type: 'agent', name: 'dup', packageId: A } as never))).toBe('alpha agent');
    registry.enablePackage(B);
    for (const [at, own] of [[A, 'alpha agent'], [B, 'beta agent']] as const) {
      expect(labelOf(await protocol.getMetaItem({ type: 'agent', name: 'dup', packageId: at } as never)), at).toBe(own);
    }
  });

  // [#32183, contract review M2] The same row, read where the disabled holder
  // is addressed and where the enabled holder lists. The disabled holder's
  // exact address and its pair answer its withheld item (FROM: refused naming
  // both, the row counting two owners); the list scoped to the enabled holder
  // serves the row as its customization (FROM: its own item, the row left
  // out). Re-enabled, each answers as FROM. Both registration orders.
  const dashboardsListed = async (packageId: string) => ((await protocol.getMetaItems({ type: 'dashboard', packageId } as never)) as { items?: Array<{ name?: string; label?: string }> })
    .items?.filter((i) => i.name === 'dup').map((i) => i.label);
  const dashboardsForSend = async (packageId: string) => ((await protocol.getMetaItemsForExecution({ type: 'dashboard', packageId } as never)) as { items?: Array<{ name?: string; label?: string }> })
    .items?.filter((i) => i.name === 'dup').map((i) => i.label);
  const sortedCandidates = (err: PackageScopedNameRefusedError) => err.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort();
  const HOLDER_ORDERS = [['disabled holder first', [A, B]], ['enabled holder first', [B, A]]] as const;

  const storedPackageLessDashboard = () => rows.push({
    id: 'row_dup', type: 'dashboard', name: 'dup', state: 'active', package_id: null,
    metadata: JSON.stringify({ name: 'dup', label: 'stored dashboard' }),
  });
  const PACKAGE_LESS_ROWS = [
    ['the environment\'s item', () => envItem('dashboard', 'dup')],
    ['a package-less stored row', () => storedPackageLessDashboard()],
  ] as const;

  it.each(HOLDER_ORDERS.flatMap(([order, ids]) => PACKAGE_LESS_ROWS.map(([row, add]) => [order, row, ids, add] as const)))('[#32183] dashboard (%s, beside %s): the disabled holder\'s address and its pair answer its withheld item; re-enabled, both refused naming both', async (_order, _row, order, addRow) => {
    for (const id of order) ship('dashboard', 'dup', id);
    addRow();
    registry.disablePackage(A);
    for (const at of [A, PAIR_A]) {
      const answer = await protocol.getMetaItem({ type: 'dashboard', name: 'dup', packageId: at } as never);
      expect(labelOf(answer), at).toBeUndefined();
      expect(JSON.stringify(answer ?? null), at).not.toMatch(/(env|stored|alpha|beta) dashboard/);
    }
    registry.enablePackage(A);
    for (const at of [A, PAIR_A]) {
      const err = await refusalOf(() => protocol.getMetaItem({ type: 'dashboard', name: 'dup', packageId: at } as never));
      expect([err.status, err.refusal.reason], at).toEqual([409, 'ambiguous-in-closure']);
      expect(sortedCandidates(err), at).toEqual([A, B]);
    }
  });

  // [#32183, epic ruling R4-D, row 26] The ENABLED holder's pair beside the
  // same row, the other holder disabled. FROM (`main` 216674301, measured):
  // 409 `ambiguous-in-closure` naming both. Re-enabled, as FROM.
  const PAIR_B = `${B}.custom`;
  const ROW_LABELS: Record<string, string> = { 'the environment\'s item': 'env dashboard', 'a package-less stored row': 'stored dashboard' };
  it.each(HOLDER_ORDERS.flatMap(([order, ids]) => PACKAGE_LESS_ROWS.map(([row, add]) => [order, row, ids, add] as const)))('[#32183] dashboard (%s, beside %s): `?package=<enabled>.custom` serves the row as the enabled holder\'s customization in both orders; re-enabled, refused naming both', async (_order, row, order, addRow) => {
    for (const id of order) ship('dashboard', 'dup', id);
    addRow();
    registry.disablePackage(A);
    const answer = await protocol.getMetaItem({ type: 'dashboard', name: 'dup', packageId: PAIR_B } as never);
    // [#32501 location 1] The pair address's envelope is the package it reads
    // (the enabled holder), never the first registered holder, so the disabled
    // holder registered first no longer withholds the row (was 404).
    expect(labelOf(answer)).toBe(ROW_LABELS[row]);
    registry.enablePackage(A);
    const err = await refusalOf(() => protocol.getMetaItem({ type: 'dashboard', name: 'dup', packageId: PAIR_B } as never));
    expect([err.status, err.refusal.reason, sortedCandidates(err)]).toEqual([409, 'ambiguous-in-closure', [A, B]]);
  });

  // [epic ruling R4-A, row 33] …and so does the execution list at that
  // address, which a send resolved to the enabled holder reads (FROM: its own
  // item; measured on `main` 216674301).
  it.each(HOLDER_ORDERS)('[#32183] dashboard (%s): the list scoped to the enabled holder, and its execution list, serve the package-less stored row as its customization while the other holder is disabled; re-enabled, its own item', async (_order, order) => {
    for (const id of order) ship('dashboard', 'dup', id);
    storedPackageLessDashboard();
    registry.disablePackage(A);
    expect(await dashboardsListed(B)).toEqual(['stored dashboard']);
    expect(await dashboardsForSend(B)).toEqual(['stored dashboard']);
    registry.enablePackage(A);
    expect(await dashboardsListed(B)).toEqual(['beta dashboard']);
    expect(await dashboardsForSend(B)).toEqual(['beta dashboard']);
  });

  it.each(HOLDER_ORDERS)('[#32183] CONTROL — dashboard (%s): the environment\'s item in the registry is not in the list scoped to a holder, the other holder disabled or not', async (_order, order) => {
    envItem('dashboard', 'dup');
    for (const id of order) ship('dashboard', 'dup', id);
    registry.disablePackage(A);
    expect(await dashboardsListed(B)).toEqual(['beta dashboard']);
    registry.enablePackage(A);
    expect(await dashboardsListed(B)).toEqual(['beta dashboard']);
  });

  for (const stamp of ['sys_metadata', '']) {
    it(`a package-less row hydrated into the registry (stamped ${JSON.stringify(stamp)}) is refused at both holders' exact addresses; with one holder it is served (contract review R2-A)`, async () => {
      registry.registerItem('dashboard', { name: 'dup', label: 'hydrated dashboard', _packageId: stamp, _provenance: 'org' }, 'name' as never);
      ship('dashboard', 'dup', A);
      expect(labelOf(await protocol.getMetaItem({ type: 'dashboard', name: 'dup', packageId: A } as never)), 'one holder').toBe('hydrated dashboard');
      ship('dashboard', 'dup', B);
      for (const at of [A, B]) {
        const err = await refusalOf(() => protocol.getMetaItem({ type: 'dashboard', name: 'dup', packageId: at } as never));
        expect([err.status, err.refusal.reason], at).toEqual([409, 'ambiguous-in-closure']);
        expect(err.refusal.candidates, at).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
      }
    });
  }

  // [contract review R3-A; epic ruling 6792134290, answer 2 as first given]
  // The package-less canonical row, stored as the store stores it, is the
  // member the exact read of the holder's own shipped member reaches: it is
  // refused, as at a member the holder does not ship. The list and the send
  // keep serving the holder's own, the row withheld (the ruled split).
  it('a member the holder itself ships, beside a package-less row of a name two packages hold: the exact read refuses 409 naming both; the holder\'s list and the send\'s read serve its own shipped member, the row withheld (R3-A)', async () => {
    tpl('en-US', A);
    tpl('en-US', B);
    envRow('en-US');
    for (const [at, own] of [[A, 'alpha en-US'], [B, 'beta en-US']] as const) {
      const err = await refusalOf(() => read(at, 'en-US'));
      expect([err.code, err.status, err.refusal.reason], at).toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-closure']);
      expect(err.refusal.candidates, at).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
      expect(await listed(at), at).toEqual([own]);
      expect(await forSend(at), at).toEqual([own]);
    }
  });

  it('CONTROL — the `_env` address is untouched: it serves the environment\'s own item, and a package-less row of a held name is not that (D4), as on main', async () => {
    envItem('agent', 'local');
    expect(() => protocol.admitEnvironmentQualifier({ type: 'agent', name: 'local' })).not.toThrow();
    expect(labelOf(await protocol.getMetaItem({ type: 'agent', name: 'local' } as never))).toBe('env agent');
    envItem('agent', 'dup');
    ship('agent', 'dup', A);
    ship('agent', 'dup', B);
    expect(() => protocol.admitEnvironmentQualifier({ type: 'agent', name: 'dup' })).toThrow(PackageScopedNameRefusedError);
  });
});

/**
 * [#32407, ADR-0150 D4, epic ruling 6761802819] The package-less row refusal
 * above, for a package-scoped type whose one-holder rule has narrowed to the
 * namespace but whose by-name readers do not consult `(package, name)`:
 * `action` (#31697). Two namespaces may hold its name, so a package-less item
 * of a two-holder name is no holder's own on either exact address, and the
 * list scoped to a holder leaves it out. The layered read (`?layers=true`)
 * judges its code layer and its stored row at the exact address as the plain
 * read judges what it serves there.
 *
 * BASE (measured on 27abd458a8 before this change, same fixture): `?package=`
 * of each holder served the environment's package-less `action` item (the
 * registry's bare slot, hydrated or registered); the layered read `?package=`
 * of a package-less `email_template` or `action` row of a two-holder name
 * reported the row as that holder's overlay, at both holders.
 */
describe('[#32407] a package-less item of a two-holder name of a narrowed type outside the read set is no holder\'s own', () => {
  const actionBody = (label: string) => ({ name: 'approve', label, type: 'url', target: 'https://example.com' });
  const shipAction = (packageId: string) =>
    registry.registerItem('action', actionBody(`${packageId.split('.').pop()} action`), 'name' as never, packageId);
  /** The environment's item in the registry's bare slot: as the hydrator puts a package-less row there, or as code registers one. */
  const envAction = (stamp?: string) => registry.registerItem('action', {
    ...actionBody('env action'), _provenance: 'org', ...(stamp === undefined ? {} : { _packageId: stamp }),
  }, 'name' as never);
  const storeAction = (packageId: string | null, label: string) => rows.push({
    id: `row_${packageId ?? 'env'}`, type: 'action', name: 'approve', state: 'active', package_id: packageId,
    bundle_member: null, metadata: JSON.stringify(actionBody(label)),
  });
  const read = (packageId: string) => protocol.getMetaItem({ type: 'action', name: 'approve', packageId } as never);
  const layered = (type: string, name: string, packageId: string) =>
    protocol.getMetaItemLayered({ type, name, packageId } as never) as Promise<{ overlay?: { label?: string } | null; code?: { label?: string } | null }>;
  const listed = async (packageId: string) => ((await protocol.getMetaItems({ type: 'action', packageId } as never)) as { items?: Array<{ name?: string; label?: string }> })
    .items?.filter((i) => i.name === 'approve').map((i) => i.label).sort();

  it('the premise: `action` is narrowed to the namespace and its readers do not consult `(package, name)`', () => {
    expect(NAMESPACE_SCOPED_BARE_NAME_TYPES).toContain('action');
    expect(registry.readsByPackage('action')).toBe(false);
  });

  // [#32568, epic ruling 6817768147] `action` is a sealed managed type: the
  // environment's item of a name a package ships is the declined row's copy
  // a hydration put in the bare slot, so each holder's exact read serves its
  // own action, with one holder or two (#32407 refused it 409 with two, and
  // served it with one).
  for (const stamp of [undefined, '', 'sys_metadata']) {
    it(`two holders: both exact reads of the environment's item (stamp ${JSON.stringify(stamp)}) serve the holder's own action; both lists serve the holder's own (#32407: 409 naming both)`, async () => {
      envAction(stamp);
      shipAction(A);
      shipAction(B);
      for (const [at, own] of [[A, 'alpha action'], [B, 'beta action']] as const) {
        expect(labelOf(await read(at)), at).toBe(own);
        expect(await listed(at), at).toEqual([own]);
      }
    });
  }

  it('one holder: the environment\'s item is declined on the holder\'s exact address, which serves its own action (#32407: served the environment\'s item)', async () => {
    envAction();
    shipAction(A);
    expect(labelOf(await read(A))).toBe('alpha action');
  });

  it('CONTROL — after a bind: the item bound to alpha is served on alpha only; beta serves its own', async () => {
    envAction(A);
    shipAction(A);
    shipAction(B);
    expect(labelOf(await read(A))).toBe('env action');
    expect(labelOf(await read(B))).toBe('beta action');
  });

  it('CONTROL — a stored package-less row of a shipped action is declined at each exact address (ADR-0126 Regime C), as on main: each serves its own', async () => {
    shipAction(A);
    shipAction(B);
    storeAction(null, 'stored action');
    expect(labelOf(await read(A))).toBe('alpha action');
    expect(labelOf(await read(B))).toBe('beta action');
    expect(await listed(A)).toEqual(['alpha action']);
    expect(await listed(B)).toEqual(['beta action']);
  });

  it('CONTROL — the bare read keeps its own judge: two holders refused 409, as #32244 refuses it', async () => {
    envAction();
    shipAction(A);
    shipAction(B);
    let thrown: (Error & { status?: number; code?: string }) | undefined;
    try {
      await protocol.getMetaItem({ type: 'action', name: 'approve' } as never);
    } catch (err) {
      thrown = err as typeof thrown;
    }
    expect([thrown?.status, thrown?.code], String(thrown)).toEqual([409, 'RESOURCE_CONFLICT']);
  });

  // [#32183 × #32407, ADR-0150 D3] The package-less row's owners are the
  // SERVED holders (`packageLessRowOwners`), for a type `judgesPackageLessRows`
  // judges because it narrowed (`action`) as for one whose readers are wired
  // (rows 26 and 32): with the other holder disabled the row is the enabled
  // holder's customization, and the disabled holder's address answers its
  // withheld item; re-enabled, both refuse naming both. FROM (`main` with
  // #32407): both refused naming both, the disabled holder included.
  // [#32568, epic ruling 6817768147] `action` is sealed: its package-less
  // item is declined at a holder's exact address, so the enabled holder's
  // address serves its own action, the disabled holder's still answers its
  // withheld item, and re-enabled each serves its own. FROM (`main` with
  // #32497): the environment's item at A with B disabled; 409 naming both
  // re-enabled.
  it.each([['enabled holder first', [A, B]], ['disabled holder first', [B, A]]] as const)('[#32183] one of the two holders disabled (%s): the environment\'s item is declined at the enabled holder\'s exact address, the disabled holder\'s answers its withheld item; re-enabled, each serves its own (#32497: the environment\'s item; 409 naming both)', async (_order, order) => {
    envAction();
    for (const id of order) shipAction(id);
    registry.disablePackage(B);
    expect(labelOf(await read(A))).toBe('alpha action');
    const withheld = await read(B);
    expect(labelOf(withheld)).toBeUndefined();
    expect(JSON.stringify(withheld ?? null)).not.toMatch(/(env|alpha|beta) action/);
    registry.enablePackage(B);
    for (const [at, own] of [[A, 'alpha action'], [B, 'beta action']] as const) {
      expect(labelOf(await read(at)), at).toBe(own);
    }
  });

  it.each([['enabled holder first', [A, B]], ['disabled holder first', [B, A]]] as const)('[#32183] one of the two holders disabled (%s): the layered read at the enabled holder reports no overlay for a package-less stored row, and its own action as effective, re-enabled too (#32497: the row as its overlay; 409 naming both)', async (_order, order) => {
    for (const id of order) shipAction(id);
    storeAction(null, 'stored action');
    const layered = () => protocol.getMetaItemLayered({ type: 'action', name: 'approve', packageId: A } as never) as Promise<{ overlay?: { label?: string } | null; effective?: { label?: string } }>;
    registry.disablePackage(B);
    for (const when of ['B disabled', 're-enabled']) {
      if (when === 're-enabled') registry.enablePackage(B);
      const answer = await layered();
      expect([answer.overlay ?? null, answer.effective?.label], when).toEqual([null, 'alpha action']);
    }
  });

  describe('the layered read (`?layers=true&package=X`) judges the exact address as the plain read does (epic read S2)', () => {
    const tpl = (packageId: string) => registry.registerItem('email_template', {
      name: 'welcome', label: `${packageId.split('.').pop()} en-US`, locale: 'en-US', subject: 's', bodyHtml: '<p>x</p>',
    }, 'name' as never, packageId);
    const envTpl = () => rows.push({
      id: 'env_tpl', type: 'email_template', name: 'welcome', state: 'active', package_id: null, bundle_member: null,
      metadata: JSON.stringify({ name: 'welcome', label: 'env en-US', locale: 'en-US', subject: 's', bodyHtml: '<p>e</p>' }),
    });

    it('two holders: `?layers=true&package=X` of an overlay type\'s package-less row refuses 409 naming both, at both holders (BASE: reported the row as each holder\'s overlay)', async () => {
      tpl(A);
      tpl(B);
      envTpl();
      for (const at of [A, B]) {
        const err = await refusalOf(() => layered('email_template', 'welcome', at));
        expect([err.status, err.refusal.reason, err.refusal.candidates], at)
          .toEqual([409, 'ambiguous-in-closure', [{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]]);
      }
    });

    // [#32568, epic ruling 6817768147] A sealed type's package-less row is no
    // holder's customization: declined at the address, so no overlay layer.
    it('a sealed type (`action`): `?layers=true&package=X` of a package-less row reports no overlay and the holder\'s own as effective, with two holders or one (#32407: 409 naming both; one holder reported the row)', async () => {
      shipAction(A);
      storeAction(null, 'stored action');
      const one = await layered('action', 'approve', A) as { overlay?: unknown; effective?: { label?: string } };
      expect([one.overlay ?? null, one.effective?.label], 'one holder').toEqual([null, 'alpha action']);
      shipAction(B);
      for (const [at, own] of [[A, 'alpha action'], [B, 'beta action']] as const) {
        const two = await layered('action', 'approve', at) as { overlay?: unknown; effective?: { label?: string } };
        expect([two.overlay ?? null, two.effective?.label], at).toEqual([null, own]);
      }
    });

    it('CONTROL — one holder: the layered read reports an overlay type\'s package-less row as the overlay', async () => {
      tpl(A);
      envTpl();
      expect((await layered('email_template', 'welcome', A)).overlay?.label).toBe('env en-US');
    });

    it('CONTROL — after a bind: the layered read of the bound holder reports its row; the other holder\'s reports none', async () => {
      shipAction(A);
      shipAction(B);
      storeAction(A, 'bound action');
      expect((await layered('action', 'approve', A)).overlay?.label).toBe('bound action');
      expect((await layered('action', 'approve', B)).overlay ?? null).toBeNull();
    });

    it('CONTROL — the code layer is the holder\'s own: the environment\'s registry item of a two-holder name is no holder\'s code layer, as on main', async () => {
      envAction();
      shipAction(A);
      shipAction(B);
      expect((await layered('action', 'approve', A)).code?.label).toBe('alpha action');
      expect((await layered('action', 'approve', B)).code?.label).toBe('beta action');
    });
  });
});

/**
 * [#31699 PR 2 × #32566, ADR-0150 D4] `webhook` joins both type sets in this
 * change, so the package-less judgement #32566 extends to every narrowed type
 * reaches a declared webhook two packages hold. The plain exact read of the
 * environment's item was refused already (the read set, #31699); the layered
 * read of a package-less stored row is #32566's judgement, and it moves.
 *
 * BASE (measured on this branch's round-3 head 2200b8c9, before main's #32566
 * was merged, same fixture): `?layers=true&package=X` of a package-less stored
 * webhook row of a two-holder name reported that row as the overlay of both
 * holders. On `origin/main` the two-holder state is not reachable: a second
 * namespace's webhook of the name was refused `422`.
 *
 * [#31699 PR 2 × #32741] After the merge of main's #32741 (a package-less row
 * at a holder's exact address is declined for a sealed type, on every read and
 * in every hydration state), each package-less item below is declined at each
 * holder's exact and layered reads, so each holder answers its own declaration
 * and nothing is picked between them. BASE for the two-holder cases: this
 * branch before that merge (7f68e294b), `409 ambiguous-in-closure` naming both.
 * The one-holder CONTROLs answer as `main` does since #32741, measured on the
 * merged tree with `webhook` out of the three type sets (dists rebuilt): the
 * same declines, so they are #32741's answers, not this change's.
 */
describe('[#31699 PR 2] a package-less webhook of a name two packages hold is no holder\'s own, plain and layered (#32566)', () => {
  const hookBody = (label: string) => ({ name: 'hook', label, object: 'task', url: 'https://hooks.example/x' });
  const shipHook = (packageId: string) =>
    registry.registerItem('webhook', hookBody(`${packageId.split('.').pop()} webhook`), 'name' as never, packageId);
  /** The environment's item in the registry's bare slot: as the hydrator puts a package-less row there, or as code registers one. */
  const envHook = (stamp?: string) => registry.registerItem('webhook', {
    ...hookBody('env webhook'), _provenance: 'org', ...(stamp === undefined ? {} : { _packageId: stamp }),
  }, 'name' as never);
  const storeHook = (packageId: string | null, label: string) => rows.push({
    id: `row_${packageId ?? 'env'}`, type: 'webhook', name: 'hook', state: 'active', package_id: packageId,
    bundle_member: null, metadata: JSON.stringify(hookBody(label)),
  });
  const read = (packageId: string) => protocol.getMetaItem({ type: 'webhook', name: 'hook', packageId } as never);
  const layered = (packageId: string) =>
    protocol.getMetaItemLayered({ type: 'webhook', name: 'hook', packageId } as never) as Promise<{ overlay?: { label?: string } | null; code?: { label?: string } | null }>;
  const listed = async (packageId: string) => ((await protocol.getMetaItems({ type: 'webhook', packageId } as never)) as { items?: Array<{ name?: string; label?: string }> })
    .items?.filter((i) => i.name === 'hook').map((i) => i.label).sort();

  it('the premise: `webhook` is narrowed to the namespace and its readers consult `(package, name)`', () => {
    expect(NAMESPACE_SCOPED_BARE_NAME_TYPES).toContain('webhook');
    expect(registry.readsByPackage('webhook')).toBe(true);
  });

  it('[FROM each holder\'s overlay, then 409, TO declined] two holders: `?layers=true&package=X` of a package-less stored row reports no overlay at either holder, each code layer the holder\'s own (#32741)', async () => {
    shipHook(A);
    shipHook(B);
    storeHook(null, 'stored webhook');
    for (const [at, own] of [[A, 'alpha webhook'], [B, 'beta webhook']] as const) {
      const answer = await layered(at);
      expect([answer.code?.label, answer.overlay ?? null], at).toEqual([own, null]);
    }
  });

  it('CONTROL — one holder, as main since #32741: the layered read declines the package-less row (no overlay) over the holder\'s code layer', async () => {
    shipHook(A);
    storeHook(null, 'stored webhook');
    const answer = await layered(A);
    expect([answer.code?.label, answer.overlay ?? null]).toEqual(['alpha webhook', null]);
  });

  it('CONTROL — a row bound to alpha: alpha\'s layered read reports it, beta\'s reports none; each code layer is the holder\'s own', async () => {
    shipHook(A);
    shipHook(B);
    storeHook(A, 'bound webhook');
    const [atA, atB] = [await layered(A), await layered(B)];
    expect([atA.code?.label, atA.overlay?.label]).toEqual(['alpha webhook', 'bound webhook']);
    expect([atB.code?.label, atB.overlay ?? null]).toEqual(['beta webhook', null]);
  });

  for (const stamp of [undefined, '', 'sys_metadata']) {
    it(`[FROM 409 TO declined] two holders: both plain exact reads of the environment's item (stamp ${JSON.stringify(stamp)}) answer each holder's own declaration, the item declined (#32741); each list serves the holder's own`, async () => {
      envHook(stamp);
      shipHook(A);
      shipHook(B);
      for (const [at, own] of [[A, 'alpha webhook'], [B, 'beta webhook']] as const) {
        expect(labelOf(await read(at)), at).toBe(own);
        expect(await listed(at), at).toEqual([own]);
      }
    });
  }

  it('CONTROL — one holder, as main since #32741: the environment\'s item is declined at the holder\'s exact address, which serves its declaration; bound to alpha, it is alpha\'s own, and beta serves its own', async () => {
    envHook();
    shipHook(A);
    expect(labelOf(await read(A))).toBe('alpha webhook');
    expect(await listed(A)).toEqual(['alpha webhook']);
    shipHook(B);
    registry.registerItem('webhook', { ...hookBody('env webhook'), _provenance: 'org', _packageId: A }, 'name' as never);
    expect(labelOf(await read(A))).toBe('env webhook');
    expect(labelOf(await read(B))).toBe('beta webhook');
  });

  it('CONTROL — a stored package-less row of a two-holder name is declined at each plain exact read (ADR-0126 Regime C): each serves and lists its own', async () => {
    shipHook(A);
    shipHook(B);
    storeHook(null, 'stored webhook');
    for (const [at, own] of [[A, 'alpha webhook'], [B, 'beta webhook']] as const) {
      expect(labelOf(await read(at)), at).toBe(own);
      expect(await listed(at), at).toEqual([own]);
    }
  });
});

/**
 * [#32162, ADR-0150 D3/D5] `permission` joins the types whose by-name readers
 * consult `(package, name)`. The four `/meta` read forms, at the protocol the
 * two transports share: bare (a caller with no package), `?package=`, the
 * qualified path `/meta/permission/:ns/:name` (`resolveMetaItemAddress`, read
 * as `?package=`) and `_env` (`admitEnvironmentQualifier`).
 *
 * BASE (main c147fc23, `permission` not in `PACKAGE_SCOPED_READ_TYPES`): the
 * bare read of a two-holder name served the first registered; `?package=` of a
 * package that holds no set of the name served the holder's; `_env` of a name
 * only a package holds served that package's set.
 */
describe('permission: the four `/meta` read forms by `(package, name)` (#32162)', () => {
  const nsOf = (id: string) => id.split('.').pop()!;

  it('permission is wired, so it leaves the derived unwired set #32076 parameterizes over', () => {
    expect(registry.readsByPackage('permission')).toBe(true);
    expect(UNWIRED_COVERED_TYPES).not.toContain('permission');
  });

  describe('two holders (the state #31698 PR-2 opens)', () => {
    beforeEach(() => {
      admitSecondPermissionHolder();
      ship('permission', 'shared_set', A);
      ship('permission', 'shared_set', B);
    });

    it('bare: 409 RESOURCE_CONFLICT naming both holders (BASE: served alpha\'s)', async () => {
      const err = await refusalOf(() => protocol.getMetaItem({ type: 'permission', name: 'shared_set' }));
      expect([err.code, err.status, err.refusal.reason, err.refusal.callerPackageId])
        .toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment', null]);
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
      const answer = resolveThrownHttpError(err, 500);
      expect([answer.status, answer.code]).toEqual([409, 'RESOURCE_CONFLICT']);
    });

    it('`?package=` of each holder serves that holder\'s own set', async () => {
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'shared_set', packageId: A }))).toBe('alpha permission');
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'shared_set', packageId: B }))).toBe('beta permission');
    });

    it('`?package=` of a package holding no set of the name: 409 naming both (BASE: served alpha\'s)', async () => {
      const err = await refusalOf(() => protocol.getMetaItem({ type: 'permission', name: 'shared_set', packageId: C }));
      expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
    });

    it('`/meta/permission/:ns/:name`: each namespace addresses its own holder\'s set', async () => {
      for (const [id, label] of [[A, 'alpha permission'], [B, 'beta permission']] as const) {
        const address = protocol.resolveMetaItemAddress({ type: 'permission', segment: nsOf(id), name: 'shared_set' });
        expect(address).toEqual({ kind: 'namespace', namespace: nsOf(id), packageId: id });
        expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'shared_set', packageId: id }))).toBe(label);
      }
    });

    it('`_env`: refused naming both holders, the environment holding none', async () => {
      let thrown: unknown;
      try { protocol.admitEnvironmentQualifier({ type: 'permission', name: 'shared_set' }); } catch (e) { thrown = e; }
      expect(thrown).toBeInstanceOf(PackageScopedNameRefusedError);
      const err = thrown as PackageScopedNameRefusedError;
      expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
    });
  });

  describe('CONTROL — one holder answers as today', () => {
    beforeEach(() => ship('permission', 'solo_set', A));

    it('bare: the one holder\'s set', async () => {
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'solo_set' }))).toBe('alpha permission');
    });

    it('`?package=` of the holder: its set', async () => {
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'solo_set', packageId: A }))).toBe('alpha permission');
    });

    it('`/meta/permission/:ns/:name` of the holder\'s namespace: its set', async () => {
      expect(protocol.resolveMetaItemAddress({ type: 'permission', segment: nsOf(A), name: 'solo_set' }))
        .toEqual({ kind: 'namespace', namespace: nsOf(A), packageId: A });
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'solo_set', packageId: A }))).toBe('alpha permission');
    });

    it('`_env` of the environment\'s own set: admitted, and served', async () => {
      envItem('permission', 'env_set');
      expect(() => protocol.admitEnvironmentQualifier({ type: 'permission', name: 'env_set' })).not.toThrow();
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'env_set' }))).toBe('env permission');
    });

    it('zero holders stays not-found at every form, never a refusal a door answers', async () => {
      // [#36090] FROM admitted unmarked TO the marked signal naming no package;
      // the read naming no package withholds the name, so `_env` answers 404.
      const zero = await refusalOf(() => protocol.admitEnvironmentQualifier({ type: 'permission', name: 'nobody_set' }));
      expect((zero as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal')]).toBe(true);
      expect(zero.refusal.candidates).toEqual([]);
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'nobody_set' }))).toBeUndefined();
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'nobody_set', packageId: A }))).toBeUndefined();
    });
  });

  describe('narrowed for one holder too: a qualifier naming a non-holder', () => {
    beforeEach(() => ship('permission', 'solo_set', A));

    it('`?package=` of another package: 409 naming the holder (BASE: served alpha\'s)', async () => {
      const err = await refusalOf(() => protocol.getMetaItem({ type: 'permission', name: 'solo_set', packageId: C }));
      expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
      expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }]);
    });

    it('`_env` of a name only a package holds: 409 naming it (BASE: served alpha\'s)', async () => {
      let thrown: unknown;
      try { protocol.admitEnvironmentQualifier({ type: 'permission', name: 'solo_set' }); } catch (e) { thrown = e; }
      expect((thrown as PackageScopedNameRefusedError | undefined)?.refusal?.candidates).toEqual([{ kind: 'package', packageId: A }]);
    });
  });

  describe('`guest_portal` (platform-requested, ADR-0150 D3 Exceptions) keeps one holder, answered as today', () => {
    beforeEach(() => ship('permission', 'guest_portal', A));

    it('bare: the one holder\'s set', async () => {
      expect(labelOf(await protocol.getMetaItem({ type: 'permission', name: 'guest_portal' }))).toBe('alpha permission');
    });

    it('a caller of another package, outside the holder\'s closure, still resolves it', () => {
      expect((registry.resolveItem('permission', 'guest_portal', C) as { label?: string } | undefined)?.label).toBe('alpha permission');
    });

    it('a second package\'s `guest_portal` is still refused at registration', () => {
      expect(() => ship('permission', 'guest_portal', B)).toThrow(/permission set "guest_portal" is already held by package "com\.acme\.alpha"/);
    });
  });
});

/**
 * [#32310, ADR-0150 D3] The caller arm (`?callerPackage=P`) on the dataset
 * read: the name resolves FROM P by the one rule — P's own dataset, else the
 * unique holder in P's declared closure plus `sys`, else `409` naming the
 * candidates — and the read then reads that holder at its exact address.
 * Real registry, real protocol, no stubbed resolver.
 *
 * BASE (main 351c22c9, booted showcase): `?package=P` for a dataset only a
 * dependency of P holds answered `409 not-held-by-qualifier`; the protocol had
 * no caller arm, so P's dashboard could not say who it is.
 */
describe('[#32310] the caller arm resolves a dataset from the reader\'s package (ADR-0150 D3)', () => {
  const P = 'com.acme.app';
  const SYS = 'com.acme.kernel_bits';
  /** Where the arm reads, then the read at that address — what both doors do. */
  const readFrom = async (name: string, callerPackageId: string) => {
    const address = protocol.resolveCallerPackageAddress({ type: 'dataset', name, callerPackageId });
    return protocol.getMetaItem({ type: 'dataset', name, ...(address.kind === 'package' ? { packageId: address.packageId } : {}) });
  };

  beforeEach(() => {
    registry.installPackage({ ...(manifest(P) as object), dependencies: { [A]: '^1.0.0', [B]: '^1.0.0' } } as never, 'code');
    registry.installPackage({ ...(manifest(SYS) as object), namespace: 'sys' } as never, 'code');
  });

  it('P\'s own dataset answers first, though a dependency holds the name too', async () => {
    ship('dataset', 'pipeline', A);
    ship('dataset', 'pipeline', P);
    expect(protocol.resolveCallerPackageAddress({ type: 'dataset', name: 'pipeline', callerPackageId: P }))
      .toEqual({ kind: 'package', packageId: P });
    expect(labelOf(await readFrom('pipeline', P))).toBe('app dataset');
  });

  it('a dataset only a dependency holds is that dependency\'s (`?package=P` refuses it, BASE)', async () => {
    ship('dataset', 'pipeline', A);
    expect(protocol.resolveCallerPackageAddress({ type: 'dataset', name: 'pipeline', callerPackageId: P }))
      .toEqual({ kind: 'package', packageId: A });
    expect(labelOf(await readFrom('pipeline', P))).toBe('alpha dataset');
    const exact = await refusalOf(() => protocol.getMetaItem({ type: 'dataset', name: 'pipeline', packageId: P }));
    expect(exact.refusal.reason).toBe('not-held-by-qualifier');
  });

  it('a registry that cannot judge the name fails closed: 503, never a first match (#32277\'s rule guards the arm)', () => {
    ship('dataset', 'pipeline', A);
    // The exact qualifier's reads gone: the registry cannot say who holds the name.
    Object.defineProperty(registry, 'getPackageScopedItem', { value: undefined, configurable: true });
    let thrown: any;
    try {
      protocol.resolveCallerPackageAddress({ type: 'dataset', name: 'pipeline', callerPackageId: P });
    } catch (e) { thrown = e; }
    expect([thrown?.status, thrown?.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
  });

  it('a `sys` package is in every caller\'s closure', async () => {
    ship('dataset', 'audit', SYS);
    expect(protocol.resolveCallerPackageAddress({ type: 'dataset', name: 'audit', callerPackageId: P }))
      .toEqual({ kind: 'package', packageId: SYS });
  });

  it('two holders in P\'s closure: 409 ambiguous-in-closure naming both, nothing read', async () => {
    ship('dataset', 'pipeline', A);
    ship('dataset', 'pipeline', B);
    const err = await refusalOf(() => readFrom('pipeline', P));
    expect([err.code, err.status, err.refusal.reason, err.refusal.callerPackageId])
      .toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-closure', P]);
    expect(err.refusal.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
    expect([resolveThrownHttpError(err, 500).status, resolveThrownHttpError(err, 500).code]).toEqual([409, 'RESOURCE_CONFLICT']);
  });

  it('a holder outside P\'s closure: 409 outside-closure naming it', async () => {
    ship('dataset', 'pipeline', C);
    const err = await refusalOf(() => readFrom('pipeline', P));
    expect([err.refusal.reason, err.refusal.candidates]).toEqual(['outside-closure', [{ kind: 'package', packageId: C }]]);
  });

  it('only the environment holds it: 409 outside-closure naming the environment (D3 (a))', async () => {
    envItem('dataset', 'pipeline');
    const err = await refusalOf(() => readFrom('pipeline', P));
    expect([err.refusal.reason, err.refusal.candidates]).toEqual(['outside-closure', [{ kind: 'environment' }]]);
  });

  it('a caller package that is not installed reads at its own address: what `?package=` naming it answers', async () => {
    ship('dataset', 'pipeline', A);
    const ghost = 'com.acme.ghost';
    expect(protocol.resolveCallerPackageAddress({ type: 'dataset', name: 'pipeline', callerPackageId: ghost }))
      .toEqual({ kind: 'package', packageId: ghost });
    const viaArm = await refusalOf(() => readFrom('pipeline', ghost));
    const viaQualifier = await refusalOf(() => protocol.getMetaItem({ type: 'dataset', name: 'pipeline', packageId: ghost }));
    expect(viaArm.refusal).toEqual(viaQualifier.refusal);
    expect(viaArm.refusal.reason).toBe('not-held-by-qualifier');
  });

  it('nothing holds the name: read at P\'s own address, which answers its miss', async () => {
    expect(protocol.resolveCallerPackageAddress({ type: 'dataset', name: 'nowhere', callerPackageId: P }))
      .toEqual({ kind: 'package', packageId: P });
    expect((await readFrom('nowhere', P) as { item?: unknown })?.item ?? null).toBeNull();
  });

  it('CONTROL: the bare read and `?package=` answer as before', async () => {
    ship('dataset', 'pipeline', A);
    ship('dataset', 'twin', A);
    ship('dataset', 'twin', B);
    expect(labelOf(await protocol.getMetaItem({ type: 'dataset', name: 'pipeline' }))).toBe('alpha dataset');
    expect(labelOf(await protocol.getMetaItem({ type: 'dataset', name: 'twin', packageId: B }))).toBe('beta dataset');
    expect((await refusalOf(() => protocol.getMetaItem({ type: 'dataset', name: 'twin' }))).refusal.reason).toBe('ambiguous-in-environment');
  });
});

/**
 * [#32568, ADR-0150 D4, ADR-0126 Regime C; epic ruling 6817768147] A
 * package-less row of a name a package ships, at a holder's exact address,
 * answers one thing on every read and in every hydration state, by type class:
 *
 *  - an OVERLAY type (`email_template`, `dashboard`, `report`): the row is a
 *    holder's customization (D4). With two holders it is refused naming both
 *    on the strict draft read, `previewDrafts`, the layered `draft` layer and
 *    the list's preview, as on the active read; with one it is served;
 *  - a SEALED managed type (`action`, `queue`, `hook`, …: artifact-backed and
 *    no overlay channel): the row customizes nothing, so it is declined, and
 *    the address serves its holder's own item, with one holder or two, before
 *    and after a hydration (the read-side hydrator no longer lays it into the
 *    first holder's slot under that holder's envelope).
 *
 * BASE (measured on 238b9ee694 before this change, same fixture): a
 * package-less draft of a two-holder `email_template` or `action` was served
 * 200 at both holders on the strict draft read, the preview and the layered
 * `draft` layer, and the list scoped to either holder previewed it; a
 * package-less `hook`/`job`/`queue`/`sharing_rule`/`assignment_rule` item of
 * a two-holder name was served at both. A stored package-less `action` or
 * `queue` row, two holders: `?package=` of each answered its own before an
 * unscoped list read; after it, the first-registered holder's address served
 * the stored body as that holder's own (the hydrator had laid it into that
 * holder's slot under its envelope); with a bare-slot copy (stamp `''` or
 * `sys_metadata`) `action` answered 409 and `queue` the copy; the layered read
 * refused `action` 409 and reported the `queue` row as each holder's overlay.
 * With one holder, the exact and the bare read served the stored body after
 * the list read and the holder's own before it.
 */
describe('[#32568] a package-less row at a holder\'s exact address: declined for a sealed type, refused with two holders for an overlay type, in every state', () => {
  const tpl = (packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} en-US`, locale: 'en-US', subject: 's', bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const actionBody = (label: string) => ({ name: 'approve', label, type: 'url', target: 'https://example.com' });
  const sealedBody = (type: string, label: string) => (type === 'action' ? actionBody(label) : { name: 'approve', label });
  const shipSealed = (type: string, packageId: string) =>
    registry.registerItem(type, sealedBody(type, `${packageId.split('.').pop()} ${type}`), 'name' as never, packageId);
  const storeRow = (type: string, state: 'active' | 'draft', label: string, body?: Record<string, unknown>) => rows.push({
    id: `${type}_${state}`, type, name: body?.name ?? 'approve', state, package_id: null, bundle_member: null,
    metadata: JSON.stringify(body ?? sealedBody(type, label)),
  });
  const read = (type: string, name: string, packageId: string, opts: Record<string, unknown> = {}) =>
    protocol.getMetaItem({ type, name, packageId, ...opts } as never);
  const layeredDraft = async (type: string, name: string, packageId: string) =>
    ((await protocol.getMetaItemLayered({ type, name, packageId } as never, { withDraft: true } as never)) as { draft?: { label?: string } | null }).draft ?? null;
  const previewList = async (type: string, packageId: string) =>
    ((await protocol.getMetaItems({ type, packageId, previewDrafts: true } as never)) as { items?: Array<{ label?: string }> }).items?.map((i) => i.label).sort();
  const expectBothRefused = async (at: string, answer: () => Promise<unknown>) => {
    const err = await refusalOf(answer);
    expect([err.status, err.refusal.reason, err.refusal.candidates], at)
      .toEqual([409, 'ambiguous-in-closure', [{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]]);
  };

  describe('locations 1 and 3: the draft exits judge the address as the active read does', () => {
    const envDraft = () => storeRow('email_template', 'draft', 'env draft', {
      name: 'welcome', label: 'env draft', locale: 'en-US', subject: 's', bodyHtml: '<p>d</p>',
    });

    it('overlay type, two holders: the strict draft read, the preview and the layered `draft` layer refuse 409 naming both; the scoped list previews the holder\'s own (BASE: served the package-less draft at both)', async () => {
      tpl(A);
      tpl(B);
      envDraft();
      for (const [at, own] of [[A, 'alpha en-US'], [B, 'beta en-US']] as const) {
        await expectBothRefused(`${at} strict`, () => read('email_template', 'welcome', at, { state: 'draft' }));
        await expectBothRefused(`${at} preview`, () => read('email_template', 'welcome', at, { previewDrafts: true }));
        await expectBothRefused(`${at} layered draft`, () => layeredDraft('email_template', 'welcome', at));
        expect(await previewList('email_template', at), at).toEqual([own]);
      }
    });

    it('CONTROL — overlay type, one holder: the package-less draft is that holder\'s, on every draft exit', async () => {
      tpl(A);
      envDraft();
      expect(labelOf(await read('email_template', 'welcome', A, { state: 'draft' }))).toBe('env draft');
      expect(labelOf(await read('email_template', 'welcome', A, { previewDrafts: true }))).toBe('env draft');
      expect((await layeredDraft('email_template', 'welcome', A) as { label?: string } | null)?.label).toBe('env draft');
      expect(await previewList('email_template', A)).toEqual(['env draft']);
    });

    it('sealed type (`action`), two holders and one: the package-less draft is declined: no draft at the address, the preview serves the holder\'s own, the layered `draft` layer is null (BASE: served the draft at both)', async () => {
      shipSealed('action', A);
      storeRow('action', 'draft', 'env draft');
      for (const holders of [[A], [A, B]]) {
        if (holders.length === 2) shipSealed('action', B);
        for (const at of holders) {
          const own = `${at.split('.').pop()} action`;
          const err = await read('action', 'approve', at, { state: 'draft' }).then(() => undefined, (e: { status?: number }) => e);
          expect(err?.status, `${at} strict, ${holders.length} holder(s)`).toBe(404);
          expect(labelOf(await read('action', 'approve', at, { previewDrafts: true })), `${at} preview`).toBe(own);
          expect(await layeredDraft('action', 'approve', at), `${at} layered draft`).toBeNull();
        }
      }
    });
  });

  describe('location 2: the types with no one-holder rule are sealed, so their package-less item is declined', () => {
    for (const type of ['hook', 'job', 'queue', 'sharing_rule', 'assignment_rule']) {
      it(`${type}: the environment's item of a name two packages hold is declined at both exact addresses, each serving its own (BASE: served the environment's item at both)`, async () => {
        registry.registerItem(type, { name: 'approve', label: `env ${type}`, _provenance: 'org' }, 'name' as never);
        shipSealed(type, A);
        shipSealed(type, B);
        expect(labelOf(await read(type, 'approve', A)), A).toBe(`alpha ${type}`);
        expect(labelOf(await read(type, 'approve', B)), B).toBe(`beta ${type}`);
      });
    }
  });

  describe('location 4: one answer in every hydration state (both registration orders)', () => {
    // [#32716 N3] The boot load (`loadMetaFromDb`) is the other hydration the
    // card names beside the list read: the same answers before and after it.
    const STATES = ['stored, not hydrated', 'after the read-side hydrator', 'after the boot load', "bare-slot copy stamped ''", "bare-slot copy stamped 'sys_metadata'"] as const;
    const enter = async (type: string, state: (typeof STATES)[number]) => {
      storeRow(type, 'active', 'stored');
      if (state === 'after the read-side hydrator') await protocol.getMetaItems({ type } as never);
      if (state === 'after the boot load') expect(await protocol.loadMetaFromDb(), 'the boot load read the row').toMatchObject({ loaded: 1, errors: 0 });
      if (state.startsWith('bare-slot')) {
        registry.registerItem(type, { ...sealedBody(type, 'stored'), _provenance: 'org', _packageId: state.endsWith("''") ? '' : 'sys_metadata' }, 'name' as never);
      }
    };

    // [#31985, epic ruling 3 on 6840825374] `tool` is sealed too (its registry
    // entry has `allowEnvironmentOverlay: false`), and its narrowing makes two
    // namespaces' holders of one name reachable, so the sealed-type rule is
    // pinned for it by name: each holder's exact address serves its own, in
    // every hydration state and both registration orders.
    for (const type of ['action', 'queue', 'tool']) {
      for (const order of [[A, B], [B, A]]) {
        for (const state of STATES) {
          it(`${type}, two holders (${order.map((p) => p.split('.').pop()).join(' then ')}), ${state}: each exact address serves its own; the layered read reports no overlay (BASE: in the describe header)`, async () => {
            for (const p of order) shipSealed(type, p);
            await enter(type, state);
            for (const at of [A, B]) {
              const own = `${at.split('.').pop()} ${type}`;
              expect(labelOf(await read(type, 'approve', at)), at).toBe(own);
              const layers = await protocol.getMetaItemLayered({ type, name: 'approve', packageId: at } as never) as { overlay?: unknown; effective?: { label?: string } };
              expect([layers.overlay ?? null, layers.effective?.label], `${at} layered`).toEqual([null, own]);
            }
            expect((registry.getPackageScopedItem(type, 'approve', order[0]!) as { label?: string }).label, 'the first holder\'s slot keeps its own')
              .toBe(`${order[0]!.split('.').pop()} ${type}`);
          });
        }
      }

      it(`${type}, one holder: the stored row is declined before and after the boot load and the read-side hydrator, on the exact and the bare read (BASE: after the hydrator, both served the row)`, async () => {
        shipSealed(type, A);
        storeRow(type, 'active', 'stored');
        for (const when of ['before', 'after the boot load', 'after the read-side hydrator']) {
          if (when === 'after the boot load') await protocol.loadMetaFromDb();
          if (when === 'after the read-side hydrator') await protocol.getMetaItems({ type } as never);
          expect(labelOf(await read(type, 'approve', A)), `${when} exact`).toBe(`alpha ${type}`);
          expect(labelOf(await protocol.getMetaItem({ type, name: 'approve' } as never)), `${when} bare`).toBe(`alpha ${type}`);
        }
      });
    }

    // [Contract review S1 on #32741] The `metadata` service keys some types by
    // name alone, so it can answer a package-less copy of the declined row at
    // a holder's exact address. The layered read's code layer is the plain
    // read's code step judged as the plain read judges it: the copy is
    // declined there too, never the holder's `code` (one holder) nor a 409
    // naming both (two).
    for (const type of ['action', 'queue', 'tool']) {
      for (const holders of [[A], [A, B]]) {
        it(`${type}, ${holders.length} holder(s): a service copy of the package-less row is declined on the plain read and the layered read's code layer alike`, async () => {
          for (const p of holders) shipSealed(type, p);
          storeRow(type, 'active', 'stored');
          const copy = { ...sealedBody(type, 'stored'), _provenance: 'org', _packageId: '' };
          const metadata = {
            get: vi.fn(async () => copy),
            getDiagnosed: vi.fn(async () => ({ data: copy, degraded: false, errors: [] })),
          };
          const served = new ObjectStackProtocolImplementation(
            (protocol as unknown as { engine: never }).engine,
            () => new Map<string, unknown>([['metadata', metadata]]),
          );
          for (const at of holders) {
            const own = `${at.split('.').pop()} ${type}`;
            expect(labelOf(await served.getMetaItem({ type, name: 'approve', packageId: at } as never)), `${at} plain`).toBe(own);
            const layers = await served.getMetaItemLayered({ type, name: 'approve', packageId: at } as never) as { code?: { label?: string } | null; overlay?: unknown; effective?: { label?: string } };
            expect([layers.code?.label, layers.overlay ?? null, layers.effective?.label], `${at} layered`).toEqual([own, null, own]);
          }
          expect(metadata.get.mock.calls.length + metadata.getDiagnosed.mock.calls.length, 'the service layer was read').toBeGreaterThan(0);
        });
      }
    }

    it('CONTROL — the bare read of a two-holder action keeps #32244\'s 409, after the hydrator too', async () => {
      shipSealed('action', A);
      shipSealed('action', B);
      await enter('action', 'after the read-side hydrator');
      const err = await read('action', 'approve', undefined as never).then(() => undefined, (e: { status?: number }) => e);
      expect(err?.status).toBe(409);
    });

    it('overlay type (`email_template`), two holders: 409 naming both before and after the read-side hydrator, as before; the first holder\'s slot keeps its own (BASE: the hydrator laid the row into it)', async () => {
      tpl(A);
      tpl(B);
      storeRow('email_template', 'active', 'env', { name: 'welcome', label: 'env en-US', locale: 'en-US', subject: 's', bodyHtml: '<p>e</p>' });
      for (const when of ['before', 'after']) {
        if (when === 'after') await protocol.getMetaItems({ type: 'email_template' } as never);
        for (const at of [A, B]) await expectBothRefused(`${when} ${at}`, () => read('email_template', 'welcome', at));
      }
      expect((registry.getPackageScopedItem('email_template', 'welcome', A) as { label?: string }).label).toBe('alpha en-US');
    });

    // [#32568 × #32497] One holder disabled while the read-side hydrator
    // runs: the served holder set is the enabled one, so an overlay type's
    // row is that holder's customization (served at its address, and laid in
    // under its envelope), and a sealed type's row is declined. Re-enabled,
    // the protocol's exact read answers one thing per state: the overlay row
    // is refused naming both, and each sealed holder serves its own. The
    // registry slot the hydrator laid the overlay row into is healed on the
    // enable, pinned under `[#32820]` below.
    const BOTH = [{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }];
    for (const type of ['email_template', 'action', 'queue', 'tool']) {
      it(`${type}, two holders, one disabled while the read-side hydrator runs, then re-enabled: one answer per state on the exact read`, async () => {
        const overlay = type === 'email_template';
        if (overlay) {
          tpl(A);
          tpl(B);
          storeRow('email_template', 'active', 'env', { name: 'welcome', label: 'env en-US', locale: 'en-US', subject: 's', bodyHtml: '<p>e</p>' });
        } else {
          shipSealed(type, A);
          shipSealed(type, B);
          storeRow(type, 'active', 'stored');
        }
        const name = overlay ? 'welcome' : 'approve';
        const answer = (at: string) => read(type, name, at).then((r) => labelOf(r) as unknown, (e: { status?: number; refusal?: { candidates?: unknown[] } }) => [e.status, e.refusal?.candidates]);
        registry.disablePackage(B);
        const servedAtA = overlay ? 'env en-US' : `alpha ${type}`;
        expect(await answer(A), 'B disabled').toEqual(servedAtA);
        await protocol.getMetaItems({ type } as never);
        expect(await answer(A), 'B disabled, after the hydrator').toEqual(servedAtA);
        registry.enablePackage(B);
        for (const at of [A, B]) {
          expect(await answer(at), `${at} re-enabled`).toEqual(overlay ? [409, BOTH] : `${at.split('.').pop()} ${type}`);
        }
      });
    }

    it('CONTROL — overlay type, one holder: the read-side hydrator still lays the row in under its one holder\'s envelope, and the exact read serves it', async () => {
      tpl(A);
      storeRow('email_template', 'active', 'env', { name: 'welcome', label: 'env en-US', locale: 'en-US', subject: 's', bodyHtml: '<p>e</p>' });
      await protocol.getMetaItems({ type: 'email_template' } as never);
      expect(labelOf(await read('email_template', 'welcome', A))).toBe('env en-US');
      expect((registry.getPackageScopedItem('email_template', 'welcome', A) as { label?: string; _packageId?: string })).toMatchObject({ label: 'env en-US', _packageId: A });
    });
  });
});

/**
 * [#32820, ADR-0150 D4] A package-less overlay row the read-side hydrator lays
 * in while one of two holders is disabled wears the served holder's envelope:
 * that holder's slot answers it as its own. Enabling the other holder builds
 * the entry again for the holders served now, so each holder's slot, the list
 * scoped to it and the registry's execution list answer the holder's own item,
 * as when the hydrator ran with both served.
 */
describe('[#32820] re-enabling a holder: the package-less overlay row the hydrator laid into the other holder\'s slot leaves it', () => {
  const body = (type: string, label: string) => (type === 'email_template'
    ? { name: 'welcome', label, locale: 'en-US', subject: 's', bodyHtml: '<p>x</p>' }
    : { name: 'welcome', label });
  const holderOwn = (type: string, id: string) => registry.registerItem(type, body(type, `${id.split('.').pop()} own`), 'name' as never, id);
  const storeEnvRow = (type: string) => rows.push({
    id: `${type}_env`, type, name: 'welcome', state: 'active', package_id: null, bundle_member: null,
    metadata: JSON.stringify(body(type, 'env row')),
  });
  /** The three registry readers of a holder's item, and the slot's stamp. */
  const readers = async (type: string, at: string) => {
    const slot = registry.getPackageScopedItem(type, 'welcome', at) as { label?: string; _packageId?: string } | undefined;
    const scoped = ((await protocol.getMetaItems({ type, packageId: at } as never)) as { items?: Array<{ name?: string; label?: string }> })
      .items?.filter((i) => i.name === 'welcome').map((i) => i.label);
    const execution = (registry.listItems(type, at) as Array<{ name?: string; label?: string }>)
      .filter((i) => i.name === 'welcome').map((i) => i.label);
    return { slot: slot?.label, stamp: slot?._packageId, scoped, execution };
  };
  const own = (id: string) => {
    const label = `${id.split('.').pop()} own`;
    return { slot: label, stamp: id, scoped: [label], execution: [label] };
  };

  for (const type of ['email_template', 'dashboard', 'report']) {
    for (const order of [[A, B], [B, A]]) {
      it(`${type}, registered ${order.map((id) => id.split('.').pop()).join(' then ')}: B disabled while the hydrator runs, then enabled: A's slot, A's scoped list and A's execution list answer A's own (BASE: the environment's row, listed beside A's own)`, async () => {
        for (const id of order) holderOwn(type, id);
        storeEnvRow(type);
        registry.disablePackage(B);
        await protocol.getMetaItems({ type } as never);
        // The disabled period: A is the one served holder, so the row is its customization.
        expect((await readers(type, A)).slot, 'B disabled').toBe('env row');
        registry.enablePackage(B);
        expect(await readers(type, A), 'B enabled').toEqual(own(A));
        expect(await readers(type, B), 'B enabled').toEqual(own(B));
        // The protocol's exact read is unchanged: refused naming both.
        const err = await refusalOf(() => protocol.getMetaItem({ type, name: 'welcome', packageId: A } as never));
        expect([err.status, err.refusal.reason]).toEqual([409, 'ambiguous-in-closure']);
      });
    }
  }

  it('CONTROL — the slot after the heal is the one the hydrator builds with both holders served', async () => {
    holderOwn('email_template', A);
    holderOwn('email_template', B);
    storeEnvRow('email_template');
    await protocol.getMetaItems({ type: 'email_template' } as never);
    const hydrated = await readers('email_template', A);
    expect(hydrated).toEqual(own(A));
    const bare = registry.getItem('email_template', 'welcome', undefined, 'en-US');
    registry.disablePackage(B);
    await protocol.getMetaItems({ type: 'email_template' } as never);
    registry.enablePackage(B);
    expect(await readers('email_template', A)).toEqual(hydrated);
    expect(registry.getItem('email_template', 'welcome', undefined, 'en-US')).toEqual(bare);
  });

  it('CONTROL — an enable that leaves A the one served holder keeps the row as A\'s customization', async () => {
    holderOwn('email_template', A);
    storeEnvRow('email_template');
    registry.disablePackage(C);
    await protocol.getMetaItems({ type: 'email_template' } as never);
    const before = await readers('email_template', A);
    expect([before.slot, before.stamp]).toEqual(['env row', A]);
    registry.enablePackage(C);
    expect(await readers('email_template', A)).toEqual(before);
  });

  it('CONTROL — an entry written over the slot after the hydration is the slot\'s: the enable does not touch it', async () => {
    holderOwn('email_template', A);
    holderOwn('email_template', B);
    storeEnvRow('email_template');
    registry.disablePackage(B);
    await protocol.getMetaItems({ type: 'email_template' } as never);
    const written = { ...body('email_template', 'written later'), _packageId: A };
    registry.registerItem('email_template', written, 'name' as never);
    registry.enablePackage(B);
    expect(registry.getItem('email_template', 'welcome', undefined, 'en-US')).toBe(written);
  });

  it('the holder set moves from A alone to B alone, then to both: the entry is built again under B\'s envelope, then under none (review s2)', async () => {
    holderOwn('email_template', A);
    holderOwn('email_template', B);
    storeEnvRow('email_template');
    registry.disablePackage(B);
    await protocol.getMetaItems({ type: 'email_template' } as never);
    const slotAt = (at: string) => {
      const slot = registry.getPackageScopedItem('email_template', 'welcome', at) as { label?: string; _packageId?: string } | undefined;
      return [slot?.label, slot?._packageId];
    };
    expect(slotAt(A), 'B disabled, hydrated: A alone served').toEqual(['env row', A]);
    registry.disablePackage(A);
    registry.enablePackage(B);
    // B is now the one served holder: the row is its customization, recorded again under its envelope.
    expect(slotAt(B), 'A disabled, B enabled: B alone served').toEqual(['env row', B]);
    registry.enablePackage(A);
    // Both served: the second heal builds it under no holder's envelope.
    expect(await readers('email_template', A), 'both enabled').toEqual(own(A));
    expect(await readers('email_template', B), 'both enabled').toEqual(own(B));
  });

  const slotOf = (at?: string) => {
    const slot = (at === undefined ? registry.getItem('email_template', 'welcome', undefined, 'en-US') : registry.getPackageScopedItem('email_template', 'welcome', at)) as { label?: string; _packageId?: string } | undefined;
    return [slot?.label, slot?._packageId];
  };

  it('[#33127 heal 2] an enable while no holder is served (A disabled, B disabled, an unrelated C enabled) builds the entry under no envelope and keeps it recorded: the enable that serves B alone makes it B\'s customization, as the hydrator lays it then', async () => {
    holderOwn('email_template', A);
    holderOwn('email_template', B);
    storeEnvRow('email_template');
    registry.disablePackage(B);
    registry.disablePackage(C);
    await protocol.getMetaItems({ type: 'email_template' } as never);
    expect(slotOf(A), 'B disabled, hydrated: A alone served').toEqual(['env row', A]);
    registry.disablePackage(A);
    registry.enablePackage(C);
    // No holder served: the environment's row, under no disabled holder's envelope (#32354).
    expect(slotOf(), 'A and B disabled, C enabled').toEqual(['env row', undefined]);
    registry.enablePackage(B);
    expect(slotOf(B), 'B enabled: B alone served').toEqual(['env row', B]);
    expect(await readers('email_template', A), 'B enabled: A\'s own, withheld with A').toMatchObject({ stamp: A, slot: 'alpha own' });
    // CONTROL — what the hydrator lays for the same holders served.
    const healed = registry.getItem('email_template', 'welcome', undefined, 'en-US');
    await protocol.getMetaItems({ type: 'email_template' } as never);
    expect(registry.getItem('email_template', 'welcome', undefined, 'en-US')).toEqual(healed);
  });

  it('[#33127 heal 2] the hydrator run while no holder is served lays the row under no envelope and records it: the enable that serves B alone builds it under B\'s', async () => {
    holderOwn('email_template', A);
    holderOwn('email_template', B);
    storeEnvRow('email_template');
    registry.disablePackage(A);
    registry.disablePackage(B);
    await protocol.getMetaItems({ type: 'email_template' } as never);
    expect(slotOf(), 'A and B disabled, hydrated').toEqual(['env row', undefined]);
    registry.enablePackage(B);
    expect(slotOf(B), 'B enabled: B alone served').toEqual(['env row', B]);
    registry.enablePackage(A);
    expect(await readers('email_template', A), 'both enabled').toEqual(own(A));
    expect(await readers('email_template', B), 'both enabled').toEqual(own(B));
  });

  it('a package-less permission row is not recorded: an enable leaves the hydrated slot as the hydrator laid it (review s1; the heal moves only the three declared overlay types)', async () => {
    admitSecondPermissionHolder();
    holderOwn('permission', A);
    holderOwn('permission', B);
    storeEnvRow('permission');
    registry.disablePackage(B);
    await protocol.getMetaItems({ type: 'permission' } as never);
    const hydrated = registry.getItem('permission', 'welcome') as { label?: string } | undefined;
    expect(hydrated?.label, 'B disabled, hydrated: the row in A\'s slot').toBe('env row');
    registry.enablePackage(B);
    expect(registry.getItem('permission', 'welcome')).toBe(hydrated);
  });
});

/**
 * [#32183, ruling (c)] An App's pair (`<App>.custom`) is the pair of every
 * module of the App, so two modules holding one name are both its bases. A
 * disabled base holds no name: the pair's address is read at the enabled
 * base, and a refusal never names the disabled one. A pair whose every base
 * is disabled answers a base's withheld item. The fixture's first holder is
 * a package outside the App, so the layer below reaches neither base's item
 * and the address's own bases decide the answer.
 */
describe('[#32183] an App\'s pair two modules share, one of them disabled', () => {
  const APP = 'com.acme.suite';
  const X = 'com.acme.suitex';
  const Y = 'com.acme.suitey';
  const APP_PAIR = `${APP}.custom`;
  const moduleOf = (id: string) => ({
    id, name: id, version: '1.0.0', type: 'module', namespace: id.split('.').pop()!, dependencies: { [APP]: '^1.0.0' },
  }) as never;

  beforeEach(() => {
    registry.installPackage(manifest(APP), 'code');
    registry.installPackage(moduleOf(X), 'code');
    registry.installPackage(moduleOf(Y), 'code');
  });

  it.each([['enabled base first', [X, Y]], ['disabled base first', [Y, X]]] as const)('dashboard (%s): read at the enabled base; both enabled, refused naming both; both disabled, not found', async (_order, order) => {
    ship('dashboard', 'dup', C);
    for (const id of order) ship('dashboard', 'dup', id);
    const read = () => protocol.getMetaItem({ type: 'dashboard', name: 'dup', packageId: APP_PAIR } as never);
    // CONTROL — both bases enabled: refused naming both, as on BASE.
    const both = await refusalOf(read);
    expect([both.status, both.refusal.reason]).toEqual([409, 'ambiguous-in-closure']);
    expect(both.refusal.candidates.map((c) => (c as { packageId?: string }).packageId).sort()).toEqual([X, Y]);
    // BASE (main f0f729e7 with the email-template branch): refused naming X and the disabled Y.
    registry.disablePackage(Y);
    expect(labelOf(await read())).toBe('suitex dashboard');
    registry.disablePackage(X);
    const neither = await read();
    expect(labelOf(neither)).toBeUndefined();
    expect(JSON.stringify(neither ?? null)).not.toMatch(/(suitex|suitey) dashboard/);
  });
});

/**
 * [#32354, ADR-0150 D3, epic note 6820147040] The list doors beside a disabled
 * holder: a disabled package holds no name, so no list serves what it carries
 * for one. FROM (measured on `2b2e5b41`, both registration orders and both save
 * orders): with A disabled, the list naming no package and its execution face
 * listed the row A's customization pair stores at a member A does not ship,
 * and a dependent's added locale of A's template; the lists scoped to A and to
 * A's pair listed the pair's row too, while the exact reads of both addresses
 * answered 404. A send naming no package reads that execution list. TO: none
 * of them. The dependent's own list keeps its addition, as its exact read
 * does, and an enabled holder's lists are unchanged. Re-enabled, as before.
 */
describe('[#32354] the list doors serve nothing a disabled holder\'s pair or dependent carries for it', () => {
  const DEP = 'com.acme.dep';
  const tpl = (packageId: string, locale: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} ${locale}`, locale, subject: locale, bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const pairRow = (name: string, label: string) => rows.push({
    id: `row_${name}`, type: 'email_template', name, state: 'active', package_id: PAIR_A, bundle_member: 'fr-FR',
    metadata: JSON.stringify({ name, label, locale: 'fr-FR', subject: label, bodyHtml: '<p>p</p>' }),
  });
  const labelsOf = async (read: Promise<{ items?: unknown[] }>, name = 'welcome') => ((await read).items ?? [])
    .filter((it) => (it as { name?: unknown }).name === name)
    .map((it) => (it as { label?: string }).label)
    .sort();
  const answers = async () => ({
    list: await labelsOf(protocol.getMetaItems({ type: 'email_template' })),
    execution: await labelsOf(protocol.getMetaItemsForExecution({ type: 'email_template' })),
    atA: await labelsOf(protocol.getMetaItems({ type: 'email_template', packageId: A })),
    executionAtA: await labelsOf(protocol.getMetaItemsForExecution({ type: 'email_template', packageId: A })),
    atPair: await labelsOf(protocol.getMetaItems({ type: 'email_template', packageId: PAIR_A })),
    atDep: await labelsOf(protocol.getMetaItems({ type: 'email_template', packageId: DEP })),
    atB: await labelsOf(protocol.getMetaItems({ type: 'email_template', packageId: B })),
  });
  type Answers = Awaited<ReturnType<typeof answers>>;
  const lists = (unscoped: string[], atA: string[], rest: Pick<Answers, 'atPair' | 'atDep' | 'atB'>): Answers =>
    ({ list: unscoped, execution: unscoped, atA, executionAtA: atA, ...rest });

  /** `[state, holders, carried, enabled answers, A-disabled answers]`. */
  const STATES: ReadonlyArray<[string, readonly string[], 'pair row' | 'addition', Answers, Answers]> = [
    ['one holder, its pair\'s row', [A], 'pair row',
      lists(['alpha en-US', 'pair fr-FR'], ['alpha en-US', 'pair fr-FR'], { atPair: ['pair fr-FR'], atDep: [], atB: [] }),
      lists([], [], { atPair: [], atDep: [], atB: [] })],
    ['two holders, the disabled one\'s pair\'s row', [A, B], 'pair row',
      lists(['alpha en-US', 'beta en-US', 'pair fr-FR'], ['alpha en-US', 'pair fr-FR'], { atPair: ['pair fr-FR'], atDep: [], atB: ['beta en-US'] }),
      lists(['beta en-US'], [], { atPair: [], atDep: [], atB: ['beta en-US'] })],
    ['one holder, a dependent\'s addition', [A], 'addition',
      lists(['alpha en-US', 'dep fr-FR'], ['alpha en-US'], { atPair: [], atDep: ['dep fr-FR'], atB: [] }),
      lists([], [], { atPair: [], atDep: ['dep fr-FR'], atB: [] })],
    ['two holders, a dependent of the disabled one\'s addition', [A, B], 'addition',
      lists(['alpha en-US', 'beta en-US', 'dep fr-FR'], ['alpha en-US'], { atPair: [], atDep: ['dep fr-FR'], atB: ['beta en-US'] }),
      lists(['beta en-US'], [], { atPair: [], atDep: ['dep fr-FR'], atB: ['beta en-US'] })],
  ];
  const CASES = STATES.flatMap(([state, holders, carried, enabled, disabled]) =>
    (['as listed', 'reversed'] as const).flatMap((order) => (carried === 'pair row'
      ? (['stored first', 'stored last'] as const)
      : (['no row'] as const)).map((save) => [state, order, save, holders, carried, enabled, disabled] as const)));

  beforeEach(() => {
    registry.installPackage({ ...(manifest(DEP) as object), dependencies: { [A]: '^1.0.0' } } as never, 'code');
    registry.installPackage(manifest(PAIR_A), 'code');
  });

  it.each(CASES)('%s, registered %s, row %s: A disabled, no list serves what is carried for A; re-enabled, as before', async (_state, order, save, holders, carried, enabled, disabled) => {
    if (save === 'stored first') pairRow('welcome', 'pair fr-FR');
    const shipped: Array<[string, string]> = [...holders.map((id): [string, string] => [id, 'en-US']), ...(carried === 'addition' ? [[DEP, 'fr-FR'] as [string, string]] : [])];
    for (const [id, locale] of order === 'reversed' ? [...shipped].reverse() : shipped) tpl(id, locale);
    if (save === 'stored last') pairRow('welcome', 'pair fr-FR');

    // CONTROL — nothing disabled: every list as on FROM.
    expect(await answers()).toEqual(enabled);
    registry.disablePackage(A);
    expect(await answers()).toEqual(disabled);
    // Read again, after the first reads hydrated the stored row: the same answers.
    expect(await answers()).toEqual(disabled);
    registry.enablePackage(A);
    expect(await answers()).toEqual(enabled);
  });

  it.each(['as listed', 'reversed'] as const)('CONTROL — registered %s: the pair\'s own item of a name A ships nothing of stays listed while A is disabled, as its by-name read serves it', async (order) => {
    const arrange = [() => tpl(A, 'en-US'), () => pairRow('farewell', 'pair own farewell')];
    for (const step of order === 'reversed' ? [...arrange].reverse() : arrange) step();
    registry.disablePackage(A);
    expect(labelOf(await protocol.getMetaItem({ type: 'email_template', name: 'farewell', member: 'fr-FR' } as never))).toBe('pair own farewell');
    for (const read of [
      protocol.getMetaItems({ type: 'email_template' }),
      protocol.getMetaItemsForExecution({ type: 'email_template' }),
      protocol.getMetaItems({ type: 'email_template', packageId: PAIR_A }),
    ]) expect(await labelsOf(read, 'farewell')).toEqual(['pair own farewell']);
  });
});

/**
 * [#32814] The read naming no package, at the member only a holder's
 * customization pair stores, where every package holding the name is
 * disabled. FROM (`main` e540baf88, measured): 200 with the pair's row
 * (stamped with the pair), in every save and hydration order below, on the
 * served and the execution face; with no row stored, the same read answered
 * the holder's withheld item. TO: that withheld item, the no-row answer: a pair
 * row is bound over the holders it is a pair of, never a holder of its own, so
 * it is withheld with them, as `?package=PAIR` already is (R4-C above).
 * Re-enabled, and beside an enabled holder of the same pair, as FROM.
 */
describe('[#32814] the read naming no package withholds a pair row of a name only disabled packages hold', () => {
  const APP = 'com.acme.suite';
  const X = 'com.acme.suitex';
  const Y = 'com.acme.suitey';
  const PAIR = `${APP}.custom`;
  const moduleOf = (id: string) => ({
    id, name: id, version: '1.0.0', type: 'module', namespace: id.split('.').pop()!, dependencies: { [APP]: '^1.0.0' },
  }) as never;
  const tpl = (packageId: string) => registry.registerItem('email_template', {
    name: 'welcome', label: `${packageId.split('.').pop()} en-US`, locale: 'en-US', subject: 'en', bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const storePairRow = () => rows.push({
    id: 'row_fr', type: 'email_template', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: 'fr-FR',
    metadata: JSON.stringify({ name: 'welcome', label: 'pair fr-FR', locale: 'fr-FR', subject: 'pair fr-FR', bodyHtml: '<p>p</p>' }),
  });
  /** The boot's hydration: the list read lays the stored row into the registry's slot. */
  const hydrate = () => protocol.getMetaItems({ type: 'email_template' } as never);
  const bare = () => protocol.getMetaItem({ type: 'email_template', name: 'welcome', member: 'fr-FR' } as never);
  const bareForExecution = () => protocol.getMetaItemForExecution({ type: 'email_template', name: 'welcome', member: 'fr-FR' } as never);

  beforeEach(() => {
    registry.installPackage(manifest(APP), 'code');
    registry.installPackage(moduleOf(X), 'code');
    registry.installPackage(moduleOf(Y), 'code');
    registry.installPackage(manifest(PAIR), 'code');
  });

  const HOLDERS = [['a module of the App', X], ['the App itself', APP]] as const;
  const ORDERS = [
    ['the row saved, then the holder disabled', false, false],
    ['the holder disabled, then the row saved', true, false],
    ['the row saved and hydrated, then the holder disabled', false, true],
    ['the holder disabled, then the row saved and hydrated', true, true],
  ] as const;
  const CASES = HOLDERS.flatMap(([holderLabel, holder]) => ORDERS.map(([order, disableFirst, hydrated]) =>
    [holderLabel, order, holder, disableFirst, hydrated] as const));

  it.each(CASES)('%s holds the name, %s: the bare read at the member answers the holder\'s withheld item (BASE: the pair\'s row); re-enabled, the pair\'s row', async (_holder, _order, holder, disableFirst, hydrated) => {
    tpl(holder);
    if (disableFirst) registry.disablePackage(holder);
    storePairRow();
    if (hydrated) await hydrate();
    if (!disableFirst) registry.disablePackage(holder);
    const answer = await bare();
    expect(answer?.item).toBeUndefined();
    expect((answer as { packageId?: string } | undefined)?.packageId).toBe(holder);
    expect(JSON.stringify(answer ?? null)).not.toContain('pair fr-FR');
    expect((await bareForExecution())?.item).toBeUndefined();
    // CONTROL — the holder enabled again: the pair's row, as on BASE.
    registry.enablePackage(holder);
    expect(labelOf(await bare())).toBe('pair fr-FR');
    expect(labelOf(await bareForExecution())).toBe('pair fr-FR');
  });

  // `version` is left out of the comparison: the withheld envelope keeps the
  // version of what the read reached, on every withheld arm (a disabled
  // holder's own stored row keeps its row's too), and no door serves it.
  it.each(HOLDERS)('%s holds the name, disabled: the answer with the pair\'s row stored is the answer with none', async (_holder, holder) => {
    tpl(holder);
    registry.disablePackage(holder);
    const { version: _noRowVersion, ...withoutRow } = (await bare()) as Record<string, unknown>;
    storePairRow();
    const { version: _rowVersion, ...withRow } = (await bare()) as Record<string, unknown>;
    expect(withRow).toEqual(withoutRow);
  });

  it.each([['the disabled holder registered first', [X, Y]], ['the enabled holder registered first', [Y, X]]] as const)(
    'CONTROL — two modules of the App hold the name, %s, X disabled: the bare read serves the pair\'s row (Y\'s customization), as on BASE; both disabled, withheld',
    async (_order, order) => {
      for (const id of order) tpl(id);
      storePairRow();
      registry.disablePackage(X);
      expect(labelOf(await bare())).toBe('pair fr-FR');
      registry.disablePackage(Y);
      const neither = await bare();
      expect(neither?.item).toBeUndefined();
      expect(JSON.stringify(neither ?? null)).not.toContain('pair fr-FR');
    },
  );
});

/**
 * [#33401, ADR-0150 D4] The read naming no package, at a member only a
 * PACKAGE-LESS stored row carries, of a key whose every holder is disabled.
 * Seat ruling 6882483833 on #32814: a package-less row whose key an installed
 * package holds is that holder's overlay, owned over every holder, disabled
 * included; the member is not part of the key, so a locale the holder never
 * shipped is still its customization. With every holder disabled the read
 * answers as if no row were stored; the row is kept and served on re-enable.
 *
 * FROM (`main` 1e65a389, measured on this fixture and on the REST door): the
 * row (200), on the served and the execution face, in every order below,
 * stored or hydrated. A row the holder's own member overlays was already
 * withheld (CONTROL below). TO: the holder's withheld item, the answer with
 * no row stored.
 */
describe('[#33401] the read naming no package withholds a package-less row of a key only disabled packages hold', () => {
  const custom = (name: string, locale: string) => rows.push({
    id: `row_${name}_${locale}`, type: 'email_template', name, state: 'active', package_id: null, bundle_member: locale,
    metadata: JSON.stringify({ name, label: `custom ${locale}`, locale, subject: `custom ${locale}`, bodyHtml: '<p>c</p>' }),
  });
  const tpl = (packageId: string, name = 'welcome') => registry.registerItem('email_template', {
    name, label: `${packageId.split('.').pop()} en-US`, locale: 'en-US', subject: 'en', bodyHtml: '<p>x</p>',
  }, 'name' as never, packageId);
  const bare = (member = 'fr-FR', name = 'welcome') => protocol.getMetaItem({ type: 'email_template', name, member } as never);
  const bareForExecution = (member = 'fr-FR', name = 'welcome') =>
    protocol.getMetaItemForExecution({ type: 'email_template', name, member } as never);
  /** The boot's hydration: the list read lays the stored row into the registry's slot. */
  const hydrate = () => protocol.getMetaItems({ type: 'email_template' } as never);

  const ORDERS = [
    ['the holder registered, then the row saved', false],
    ['the row saved, then the holder registered', true],
  ] as const;
  const DISABLE = [['the holder disabled last', false], ['the holder disabled first', true]] as const;
  const CASES = ORDERS.flatMap(([order, rowFirst]) => DISABLE.map(([when, disableFirst]) => [order, when, rowFirst, disableFirst] as const));

  it.each(CASES)('%s, %s: the bare read at a locale the holder never shipped answers its withheld item (BASE: the row), on both faces; re-enabled, the row', async (_order, _when, rowFirst, disableFirst) => {
    if (rowFirst) custom('welcome', 'fr-FR');
    tpl(A);
    if (disableFirst) registry.disablePackage(A);
    if (!rowFirst) custom('welcome', 'fr-FR');
    if (!disableFirst) registry.disablePackage(A);
    const answer = await bare();
    expect(answer?.item).toBeUndefined();
    expect((answer as { packageId?: string } | undefined)?.packageId).toBe(A);
    expect(JSON.stringify(answer ?? null)).not.toContain('custom fr-FR');
    const executed = await bareForExecution();
    expect(executed?.item).toBeUndefined();
    expect(JSON.stringify(executed ?? null)).not.toContain('custom fr-FR');
    // CONTROL — re-enabled: the row is served again, untouched.
    registry.enablePackage(A);
    expect(labelOf(await bare())).toBe('custom fr-FR');
    expect(labelOf(await bareForExecution())).toBe('custom fr-FR');
  });

  // `version` is left out of the comparison, as in the #32814 pin above.
  it('the holder disabled: the answer with the package-less row stored is the answer with none', async () => {
    tpl(A);
    registry.disablePackage(A);
    const { version: _noRowVersion, ...withoutRow } = (await bare()) as Record<string, unknown>;
    custom('welcome', 'fr-FR');
    const { version: _rowVersion, ...withRow } = (await bare()) as Record<string, unknown>;
    expect(withRow).toEqual(withoutRow);
  });

  it('two holders, both disabled: withheld too; both re-enabled: the read\'s own refusal naming both, as before the disable', async () => {
    tpl(A);
    tpl(B);
    custom('welcome', 'fr-FR');
    registry.disablePackage(A);
    registry.disablePackage(B);
    const answer = await bare();
    expect(answer?.item).toBeUndefined();
    expect(JSON.stringify(answer ?? null)).not.toContain('custom fr-FR');
    registry.enablePackage(A);
    registry.enablePackage(B);
    const err = await refusalOf(bare);
    expect([err.status, err.refusal.candidates]).toEqual([409, [{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]]);
  });

  it('CONTROL — the holder enabled: the row is served, on both faces', async () => {
    tpl(A);
    custom('welcome', 'fr-FR');
    expect(labelOf(await bare())).toBe('custom fr-FR');
    expect(labelOf(await bareForExecution())).toBe('custom fr-FR');
  });

  it('CONTROL — the environment\'s own item (no package holds its key) is served while another package\'s same-type item is disabled', async () => {
    tpl(A);
    custom('farewell', 'fr-FR');
    registry.disablePackage(A);
    expect(labelOf(await bare('fr-FR', 'farewell'))).toBe('custom fr-FR');
    expect(labelOf(await bareForExecution('fr-FR', 'farewell'))).toBe('custom fr-FR');
  });

  it.each([['stored', false], ['stored and hydrated', true]] as const)('CONTROL — a package-less row at the member the holder ships (%s): withheld, as on BASE', async (_state, hydrated) => {
    tpl(A);
    custom('welcome', 'en-US');
    if (hydrated) await hydrate();
    registry.disablePackage(A);
    const answer = await bare('en-US');
    expect(answer?.item).toBeUndefined();
    expect(JSON.stringify(answer ?? null)).not.toContain('custom en-US');
  });

  /**
   * [review L2 S1] The card's CONTROL "a same-name item on another object is
   * still served". An action is keyed `(package, object, name)`, and since
   * #33898 the bare read grafts a holder's envelope only onto the item it
   * holds at that `(object, name)`, so a package-less action reaches this arm
   * unstamped. On another object it binds to no holder (`overlayRowBinding`
   * answers `null`): the environment's own item, served. On the holder's own
   * object it is that holder's customization: the read grafts the holder's
   * envelope onto it, so it reaches the face stamped and is withheld by the
   * face's rules for an item stamped with a disabled package
   * (`isActionWithheldByDisabledPackage`, `isItemOfDisabledPackage`), as on
   * `main`; this PR's arm does not decide it (measured: the arm ablated
   * leaves that leg green, the two stamped-item rules ablated turn it red).
   * Both registration orders; re-enabled is the CONTROL.
   */
  describe('[review L2 S1] a package-less action of a name only a disabled package holds', () => {
    const actionBody = (label: string, objectName: string) => ({ name: 'approve', label, objectName, type: 'url', target: 'https://example.com' });
    const shipAction = () => registry.registerItem('action', actionBody('alpha action', 'account'), 'name' as never, A);
    const envAction = (objectName: string) => {
      registry.registerItem('action', { ...actionBody('env action', objectName), _provenance: 'org' }, 'name' as never);
      rows.push({
        id: 'row_env_action', type: 'action', name: 'approve', state: 'active', package_id: null,
        bundle_member: null, metadata: JSON.stringify(actionBody('env action', objectName)),
      });
    };
    const readAction = () => protocol.getMetaItem({ type: 'action', name: 'approve' } as never);
    const LEGS = [
      ['another object (`contact`): no holder binds its key, so it is the environment\'s own item and is served', 'contact', true],
      ['the holder\'s own object (`account`): the holder\'s customization under its envelope, withheld', 'account', false],
    ] as const;
    const ORDERS_ACTION = [['the holder registered first', false], ['the environment\'s item registered first', true]] as const;
    const CELLS = LEGS.flatMap(([leg, objectName, served]) => ORDERS_ACTION.map(([order, envFirst]) => [leg, order, objectName, served, envFirst] as const));

    it.each(CELLS)('%s; %s', async (_leg, _order, objectName, served, envFirst) => {
      if (envFirst) envAction(objectName);
      shipAction();
      if (!envFirst) envAction(objectName);
      registry.disablePackage(A);
      const answer = await readAction();
      if (served) {
        expect(labelOf(answer)).toBe('env action');
        expect((answer as { item?: { _packageId?: unknown } } | undefined)?.item?._packageId ?? null).toBeNull();
      } else {
        expect(answer?.item).toBeUndefined();
        expect(JSON.stringify(answer ?? null)).not.toContain('env action');
      }
      // CONTROL — re-enabled: the environment's item is served on either object,
      // under the holder's envelope only on the holder's own object.
      registry.enablePackage(A);
      const enabled = await readAction();
      expect(labelOf(enabled)).toBe('env action');
      expect((enabled as { item?: { _packageId?: unknown } } | undefined)?.item?._packageId ?? null).toBe(served ? null : A);
    });
  });

  it('the fr-FR row stored and hydrated into the registry: withheld too (BASE: the row)', async () => {
    tpl(A);
    custom('welcome', 'fr-FR');
    await hydrate();
    registry.disablePackage(A);
    const answer = await bare();
    expect(answer?.item).toBeUndefined();
    expect(JSON.stringify(answer ?? null)).not.toContain('custom fr-FR');
  });
});

/**
 * The save's credential carry-forward, through the save door over the real
 * `SchemaRegistry`: a first save at a package address carries that package's
 * own withheld credential, the environment's, or none, for every type whose
 * items carry one. Its own engine double stores the rows a save writes.
 */
describe('a first save at a package address carries only that package\'s own credential, on the real registry', () => {
  type Row = Record<string, unknown>;
  const keyOf = (w: Row) => `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
  // Equality and `$in`, and nothing else: any other operator or combinator is
  // refused loudly rather than read as a field.
  const rowMatches = (r: Row, w: Row | undefined) => Object.entries(w ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`engine double: logical operator ${k} is not implemented`);
    if (v === undefined) return true;
    if (v !== null && typeof v === 'object') {
      const ops = Object.keys(v);
      if (ops.length !== 1 || ops[0] !== '$in' || !Array.isArray((v as { $in?: unknown }).$in)) {
        throw new Error(`engine double: operator ${ops.join(', ')} is not implemented`);
      }
      return (v as { $in: unknown[] }).$in.includes(r[k]);
    }
    return (r[k] ?? null) === v;
  });
  /** A save door over `reg`: the `sys_metadata` rows it writes, in a map. */
  const saveDoor = (reg: SchemaRegistry) => {
    const stored = new Map<string, Row>();
    let next = 0;
    const findRow = (w: Row | undefined) => {
      for (const [key, row] of stored) if (rowMatches(row, w)) return { key, row };
      return null;
    };
    const double = {
      registry: reg,
      async findOne(object: string, opts: { where?: Row }) {
        assertEngineFindOnePredicate(object, opts as never);
        return object === 'sys_metadata' ? findRow(opts.where)?.row ?? null : null;
      },
      async find(object: string, opts?: { where?: Row; limit?: number }) {
        const hits = object === 'sys_metadata' ? [...stored.values()].filter((r) => rowMatches(r, opts?.where)) : [];
        return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
      },
      async insert(object: string, data: Row) {
        if (object !== 'sys_metadata') return { id: 'side_table' };
        const row = { id: `r_${++next}`, ...data };
        stored.set(keyOf(data), row);
        return { id: row.id };
      },
      async update(object: string, data: Row, opts: { where: Row }) {
        assertEngineUpdateDispatch(data as never, opts as never);
        if (object !== 'sys_metadata') return { id: null };
        const found = findRow(opts.where);
        if (!found) return { id: null };
        const merged = { ...found.row, ...data };
        stored.delete(found.key);
        stored.set(keyOf(merged), merged);
        return { id: found.row.id };
      },
      async delete(_object: string, opts?: Row) {
        assertEngineDeleteDispatch(opts as never);
        return { deleted: 0 };
      },
      async count() { return 0; },
      async aggregate() { return []; },
      async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>) { return cb(undefined, { owned: true }); },
      async syncObjectSchema() { /* no DDL */ },
    };
    return { door: new ObjectStackProtocolImplementation(double as never), stored };
  };
  const tag = (pkg: string) => pkg.split('.').pop()!;
  const connector = (pkg: string, withCredential: boolean) => ({
    name: 'vendor_api', label: `${tag(pkg)} connector`, type: 'api', provider: 'rest',
    providerConfig: { baseUrl: `https://${tag(pkg)}.example/v1`, ...(withCredential ? { headers: { Authorization: `Bearer ${tag(pkg)}-credential` } } : {}) },
    auth: { type: 'bearer', credentialRef: `${tag(pkg).toUpperCase()}_TOKEN` },
  });
  const webhook = (pkg: string, withCredential: boolean) => ({
    name: 'vendor_hook', label: `${tag(pkg)} webhook`, url: `https://${tag(pkg)}.example/hook`, triggers: ['create'],
    ...(withCredential ? { secret: `${tag(pkg)}-webhook-secret` } : {}),
  });
  const flow = (pkg: string, withCredential: boolean) => ({
    name: 'inbound_hook', label: `${tag(pkg)} hook`, type: 'api',
    nodes: [
      { id: 'finish', type: 'end', label: 'End' },
      { id: 'begin', type: 'start', label: 'On Webhook', config: { triggerType: 'api', hookId: 'intake', ...(withCredential ? { secret: `${tag(pkg)}-hook-secret` } : {}) } },
    ],
    edges: [{ id: 'e1', source: 'begin', target: 'finish' }],
  });
  /** The `flow` redactor ships with the automation service; this stand-in withholds the same start-node position. */
  const flowStandIn = (item: Record<string, unknown>) => {
    const nodes = item.nodes;
    if (!Array.isArray(nodes)) return { item, redactedKeys: [] as string[] };
    const redactedKeys: string[] = [];
    const projected = nodes.map((node: { type?: string; config?: Record<string, unknown> }, index: number) => {
      if (node?.type !== 'start' || !node.config || !('secret' in node.config)) return node;
      const { secret: _s, ...rest } = node.config;
      void _s;
      redactedKeys.push(`nodes.${index}.config.secret`);
      return { ...node, config: rest };
    });
    return redactedKeys.length === 0 ? { item, redactedKeys } : { item: { ...item, nodes: projected }, redactedKeys };
  };
  const credentialIn = (type: string, body: Record<string, any>) =>
    type === 'connector' ? body.providerConfig?.headers?.Authorization
      : type === 'webhook' ? body.secret
        : body.nodes?.find((n: { type?: string }) => n.type === 'start')?.config?.secret;
  const BODIES = { connector, webhook } as const;
  const ORDERS = [[A, B], [B, A]] as const;

  let flowRedactorBefore: ReturnType<typeof getMetadataTypeRedactor>;
  beforeEach(() => {
    flowRedactorBefore = getMetadataTypeRedactor('flow');
    registerMetadataTypeRedactor('flow', flowStandIn as never);
  });
  afterEach(() => {
    if (flowRedactorBefore) registerMetadataTypeRedactor('flow', flowRedactorBefore);
  });

  const freshRegistry = (order: readonly string[]) => {
    const reg = new SchemaRegistry({ multiTenant: false });
    for (const id of order) reg.installPackage(manifest(id), 'code');
    return reg;
  };
  const rowAt = (stored: Map<string, Row>, type: string, state: string) =>
    [...stored.values()].find((r) => r.type === type && r.package_id === A && r.state === state);

  for (const [type, body] of Object.entries(BODIES)) {
    it(`${type}: a package shipping none of the name carries none, active and draft, from another package's shipped or stored item, in both install orders`, async () => {
      expect(hasMetadataRedactor(type), `the ${type} credential is withheld`).toBe(true);
      const shapes: Record<string, (reg: SchemaRegistry) => void> = {
        shipped: (reg) => reg.registerItem(type, body(B, true), 'name' as never, B),
        stored: (reg) => reg.registerItem(type, { ...body(B, true), _packageId: B, _provenance: 'org' }, 'name' as never, undefined, { storedRowPackage: B }),
      };
      for (const order of ORDERS) for (const [shape, ship] of Object.entries(shapes)) for (const state of ['active', 'draft'] as const) {
        const reg = freshRegistry(order);
        ship(reg);
        const { door, stored } = saveDoor(reg);
        await door.saveMetaItem({ type, name: body(A, false).name, item: body(A, false), packageId: A, ...(state === 'draft' ? { mode: 'draft' as const } : {}) });
        const row = rowAt(stored, type, state);
        expect(row, `${type}, B's ${shape} item, ${order.join(' then ')}, ${state}: stored at A`).toBeDefined();
        expect(credentialIn(type, JSON.parse(row!.metadata as string)), `${type}, B's ${shape} item, ${order.join(' then ')}, ${state}`).toBeUndefined();
      }
    });

    it(`CONTROL — ${type}: the environment's own item is still the code layer at a package address`, async () => {
      const reg = freshRegistry([A, B]);
      reg.registerItem(type, body('com.acme.environment', true), 'name' as never);
      const { door, stored } = saveDoor(reg);
      await door.saveMetaItem({ type, name: body(A, false).name, item: body(A, false), packageId: A });
      expect(credentialIn(type, JSON.parse(rowAt(stored, type, 'active')!.metadata as string))).toBe(credentialIn(type, body('com.acme.environment', true)));
    });
  }

  it('connector: another package\'s shipped item beside the environment\'s own item leaves the first save at a package carrying none, in both install orders', async () => {
    for (const order of ORDERS) {
      const reg = freshRegistry(order);
      reg.registerItem('connector', connector('com.acme.environment', true), 'name' as never);
      reg.registerItem('connector', connector(B, true), 'name' as never, B);
      const { door, stored } = saveDoor(reg);
      await door.saveMetaItem({ type: 'connector', name: 'vendor_api', item: connector(A, false), packageId: A });
      const row = rowAt(stored, 'connector', 'active');
      expect(row, order.join(' then ')).toBeDefined();
      expect(credentialIn('connector', JSON.parse(row!.metadata as string)), order.join(' then ')).toBeUndefined();
    }
  });

  it('flow: a first save with no secret of its own is refused 422, and one with its own secret stores it, in both install orders', async () => {
    for (const order of ORDERS) {
      const reg = freshRegistry(order);
      reg.registerItem('flow', flow(B, true), 'name' as never, B);
      const { door, stored } = saveDoor(reg);
      const err = await door.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: flow(A, false), packageId: A })
        .then(() => undefined, (e: { status?: number; code?: string; message?: string }) => e);
      expect([err?.status, err?.code], order.join(' then ')).toEqual([422, 'INVALID_METADATA']);
      expect(err?.message).toContain('flow-api-trigger-secret-missing');
      expect(rowAt(stored, 'flow', 'active')).toBeUndefined();
      await door.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: flow(A, true), packageId: A });
      expect(credentialIn('flow', JSON.parse(rowAt(stored, 'flow', 'active')!.metadata as string))).toBe(`${tag(A)}-hook-secret`);
    }
  });
});

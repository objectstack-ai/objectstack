// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One name, one package holder — the bare-name rule for a picklist, a mapping
 * and a dataset, at the engine's package door, at the registry's item seam and
 * at the cold boot (maintainer ruling C on #30798, phase 1;
 * `bare-name-one-holder.ts` states the rule, the holders and the cold boot).
 *
 * Why these three: a booted two-package measurement (#30803) found each one's
 * consumer resolving the bare name with no package — a field's `picklist`, an
 * import's `mappingName`, a dashboard's `datasetName` — so with two holders
 * every caller is served the first-registered one.
 *
 * The door under test is the real one: the `manifest` service ObjectQLPlugin
 * registers, which every package registration reaches through
 * `ObjectQL.registerApp` → `SchemaRegistry.installPackage`. The cold boot is
 * the real one too: a plugin registering packages in its `start()`, and the
 * engine plugin sealing at `kernel:bootstrapped`.
 *
 * Every refusal is asserted by its ADR-0112 envelope (`code` + `status`), by
 * the two holders it names and by the rename it carries; the prose is not
 * pinned beyond naming them.
 *
 * Ablations: the same registrations BEFORE the seal coexist — the doors judge
 * nothing until the cold boot has sealed — so every refusal below is the
 * seal's. Controls keep the refusal as narrow as the ruling: a package's own
 * name again, an environment registration over a package's name (the ADR-0005
 * overlay), a type the rule does not cover, a picklist extension.
 *
 * [ADR-0150 D2/D9, child B, #31700] All three have since narrowed to the
 * namespace (`NAMESPACE_SCOPED_BARE_NAME_TYPES`): the matrix below refuses a
 * second holder as a CO-OWNER of the first holder's namespace (a package of
 * namespace `alpha` that depends on `com.acme.alpha`), with the rename it gets
 * (`alpha_NAME`). "the narrowing" pins what changed: two namespaces' packages
 * each hold the name at every door and through the cold boot, while a
 * co-owner, a package with no namespace, the shareable namespaces and a
 * built-in name are still refused; and a `picklistExtensions` entry, whose
 * target resolves caller-less, is refused naming both holders of a name two
 * namespaces hold.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from './plugin.js';
import {
  SchemaRegistry,
  NAMESPACE_CONFLICT_CODE,
  sealBareNameHoldersAtColdBoot,
  bareNameColdBootWarning,
} from './registry.js';
import { BARE_NAME_COLD_BOOT_MODE, BUILT_IN_BARE_NAMES } from './bare-name-one-holder.js';
import { resolvePackageScopedName } from './package-scoped-resolver.js';
import type { ObjectQL } from './engine.js';

type ManifestService = { register(m: unknown): void | Promise<void> };
type Holder = { kind: string; packageId?: string };
type Conflict = { type: string; name: string; incomingPackageId: string; existingHolder: Holder; rename?: string };
type Refusal = Error & {
  code?: string;
  status?: number;
  incomingPackageId?: string;
  existingHolder?: Holder;
  conflicts?: Conflict[];
};

type BareType = 'picklist' | 'mapping' | 'dataset';
const TYPES: BareType[] = ['picklist', 'mapping', 'dataset'];
const COLLECTION: Record<BareType, string> = { picklist: 'picklists', mapping: 'mappings', dataset: 'datasets' };

/** A body each type's schema accepts, marked with `tag`. */
const body = (type: BareType, name: string, tag: string): Record<string, unknown> => {
  switch (type) {
    case 'picklist':
      return { name, label: `${tag} list`, options: [{ label: `${tag} one`, value: `${tag}_one` }] };
    case 'mapping':
      return { name, label: `${tag} mapping`, sourceFormat: 'csv', targetObject: `${tag}_item`, fieldMapping: [{ source: 'Name', target: 'name' }] };
    case 'dataset':
      return {
        name, label: `${tag} dataset`, object: `${tag}_item`,
        dimensions: [{ name: 'note', label: 'Note', field: 'note', type: 'string' }],
        measures: [{ name: 'row_count', label: 'Count', aggregate: 'count' }],
      };
  }
};

/**
 * A flat package payload — the shape `AppPlugin.init` hands the manifest
 * service — whose namespace is its id's last segment, so the rename a refusal
 * carries is `<last segment>_<name>`.
 */
const pkg = (id: string, decl: Partial<Record<BareType, string[]>> = {}, extra: Record<string, unknown> = {}) => {
  const ns = id.split('.').pop()!;
  const out: Record<string, unknown> = { id, name: ns, namespace: ns, version: '1.0.0', type: 'app', ...extra };
  for (const type of TYPES) {
    const names = decl[type];
    if (names) out[COLLECTION[type]] = names.map((n) => body(type, n, ns));
  }
  return out;
};

/**
 * [#31700] A co-owner of `holder`'s namespace: it declares the namespace and
 * depends on `holder`, as the namespace gate requires. The rival a narrowed
 * type's matrix refuses: a package of another namespace is admitted now.
 */
const coOwner = (holder: string, id: string, decl: Partial<Record<BareType, string[]>> = {}, extra: Record<string, unknown> = {}) =>
  pkg(id, decl, { namespace: holder.split('.').pop()!, dependencies: { [holder]: '^1.0.0' }, ...extra });

/** The package that rivals `com.acme.alpha` for a name: a co-owner of its namespace (all three types have narrowed). */
const rival = (id: string, decl: Partial<Record<BareType, string[]>> = {}, extra: Record<string, unknown> = {}) =>
  coOwner('com.acme.alpha', id, decl, extra);

/** The rename a co-owner's refusal carries: the shared namespace prefixed. */
const renamed = (name: string) => `alpha_${name}`;

const caught = async (fn: () => unknown): Promise<Refusal | undefined> => {
  try {
    await fn();
    return undefined;
  } catch (e) {
    return e as Refusal;
  }
};

/** A plugin registering `manifests` in its `start()` — a package of the cold boot, before the seal. */
/** The hook trigger of the last boot's package plugin: a `metadata:reloaded` announce reaches the engine plugin through it. */
let bootTrigger: ((name: string, payload: unknown) => Promise<void>) | undefined;

const bootPackages = (manifests: unknown[]) => ({
  name: 'test.bare-name.boot-packages',
  version: '1.0.0',
  dependencies: ['com.objectstack.engine.objectql'],
  init: async () => {},
  start: async (ctx: { getService<T>(name: string): T; trigger: (name: string, payload: unknown) => Promise<void> }) => {
    bootTrigger = (name, payload) => ctx.trigger(name, payload);
    const manifest = ctx.getService<ManifestService>('manifest');
    for (const m of manifests) await manifest.register(m);
  },
});

const kernels: ObjectKernel[] = [];
const boot = async (atBoot: unknown[] = []) => {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  const warn = vi.spyOn((kernel as unknown as { logger: { warn: (...a: unknown[]) => void } }).logger, 'warn');
  await kernel.use(new ObjectQLPlugin());
  if (atBoot.length > 0) await kernel.use(bootPackages(atBoot) as never);
  kernels.push(kernel);
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  ql.registry.logLevel = 'silent';
  const manifest = kernel.getService<ManifestService>('manifest');
  const bareNameWarnings = () =>
    warn.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('Bare-name conflict at boot'));
  return {
    registry: ql.registry,
    ql,
    register: (m: unknown) => caught(() => manifest.register(m)),
    bareNameWarnings,
    /** [#31700] The artifact hot reload (`metadata:reloaded`) of a package payload, and every warning the kernel logged. */
    reload: (m: unknown) => bootTrigger!('metadata:reloaded', { metadata: m }),
    warnings: () => warn.mock.calls.map((c) => String(c[0])),
  };
};

afterEach(async () => {
  while (kernels.length) {
    const k = kernels.pop()!;
    if (k.getState() === 'running') await k.shutdown();
  }
});

/** The envelope, the two holders and the rename of one refusal. */
function expectRefusal(err: Refusal | undefined, incoming: string, holder: Holder, rename?: string) {
  expect(err, 'the registration was refused').toBeDefined();
  expect(err!.name).toBe('BareNameConflictError');
  expect(err!.code).toBe(NAMESPACE_CONFLICT_CODE);
  expect(err!.status).toBe(422);
  expect(err!.incomingPackageId).toBe(incoming);
  expect(err!.existingHolder).toEqual(holder);
  expect(err!.message).toContain(incoming);
  if (holder.packageId) expect(err!.message).toContain(holder.packageId);
  if (rename) {
    expect(err!.conflicts![0].rename).toBe(rename);
    expect(err!.message).toContain(rename);
  }
}

it('the switch is "warn" until the maintainer rules on the cold boot (#30803)', () => {
  expect(BARE_NAME_COLD_BOOT_MODE).toBe('warn');
});

describe.each(TYPES)('%s — after the cold boot, a second package declaring a name another package holds', (type) => {
  const name = `shared_${type}`;

  it('is refused at the package door, naming both packages and the rename, and leaves no record behind', async () => {
    const { registry, register } = await boot();
    expect(registry.bareNameHoldersAreSealed).toBe(true);
    expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();

    const err = await register(rival('com.acme.beta', { [type]: [name] }));
    expectRefusal(err, 'com.acme.beta', { kind: 'package', packageId: 'com.acme.alpha' }, renamed(name));
    expect(err!.conflicts).toEqual([
      { type, name, incomingPackageId: 'com.acme.beta', existingHolder: { kind: 'package', packageId: 'com.acme.alpha' }, rename: renamed(name) },
    ]);
    // Ahead of every mutation: no package record, no claim, no item.
    expect(registry.getPackage('com.acme.beta')).toBeUndefined();
    expect(registry.getItem<{ label: string }>(type, name)?.label).toBe(`alpha ${type === 'picklist' ? 'list' : type}`);
  });

  it('ABLATION — before the seal the same two registrations coexist (the doors judge nothing during a boot)', async () => {
    const registry = new SchemaRegistry();
    registry.logLevel = 'silent';
    expect(registry.bareNameHoldersAreSealed).toBe(false);
    registry.installPackage(pkg('com.acme.alpha', { [type]: [name] }) as never, 'code');
    expect(await caught(() => registry.installPackage(rival('com.acme.beta', { [type]: [name] }) as never, 'code'))).toBeUndefined();
    registry.registerItem(type, body(type, name, 'alpha'), 'name', 'com.acme.alpha');
    expect(await caught(() => registry.registerItem(type, body(type, name, 'beta'), 'name', 'com.acme.beta'))).toBeUndefined();
    // …and once sealed, a third is refused at both doors.
    registry.sealBareNameHolders();
    expect(await caught(() => registry.installPackage(rival('com.acme.gamma', { [type]: [name] }) as never, 'code'))).toBeDefined();
    expect(await caught(() => registry.registerItem(type, body(type, name, 'gamma'), 'name', 'com.acme.gamma'))).toBeDefined();
  });

  it('the item seam refuses a package-bound registration over another package\'s name', async () => {
    const { registry, register } = await boot();
    expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
    const err = await caught(() => registry.registerItem(type, body(type, name, 'direct'), 'name', 'com.acme.direct'));
    expectRefusal(err, 'com.acme.direct', { kind: 'package', packageId: 'com.acme.alpha' });
    expect(registry.getItem(type, name, 'com.acme.direct')).toMatchObject({ label: expect.stringContaining('alpha') });
  });

  it('a nested plugin declares under its parent package, and is held to the same rule', async () => {
    const { register } = await boot();
    expect(await register(pkg('com.acme.alpha', {}, { plugins: [{ name: 'inner', [COLLECTION[type]]: [body(type, name, 'inner')] }] }))).toBeUndefined();
    const err = await register(rival('com.acme.beta', { [type]: [name] }));
    expectRefusal(err, 'com.acme.beta', { kind: 'package', packageId: 'com.acme.alpha' });
  });

  it('CONTROL — the same package registering its own name again is one holder, not two', async () => {
    const { register } = await boot();
    expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
    expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
  });

  it('uninstalling the holder releases the name', async () => {
    const { registry, register } = await boot();
    expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
    expect(registry.uninstallPackage('com.acme.alpha')).toBe(true);
    expect(await register(pkg('com.acme.beta', { [type]: [name] }))).toBeUndefined();
  });

  it('CONTROL — an environment registration (no package: the ADR-0005 overlay) is never judged, and never holds a name', async () => {
    const { registry, register } = await boot();
    expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
    // The bare slot, with no package — what `sys_metadata` hydration and the
    // metadata write-through register, here over a package's name…
    expect(await caught(() => registry.registerItem(type, body(type, name, 'env'), 'name'))).toBeUndefined();
    // …and an environment-only name is no holder a package is refused against.
    registry.registerItem(type, body(type, `env_${type}`, 'env'), 'name');
    expect(await register(pkg('com.acme.beta', { [type]: [`env_${type}`] }))).toBeUndefined();
  });

  describe('the cold boot of a deployment that already holds the clash', () => {
    const atBoot = () => [pkg('com.acme.alpha', { [type]: [name] }), rival('com.acme.beta', { [type]: [name] })];

    it('boots, and warns once naming both holders and the rename (switch "warn")', async () => {
      const { registry, bareNameWarnings } = await boot(atBoot());
      expect(registry.bareNameHoldersAreSealed).toBe(true);
      const warnings = bareNameWarnings();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('com.acme.alpha');
      expect(warnings[0]).toContain('com.acme.beta');
      expect(warnings[0]).toContain(renamed(name));
      // Still served: the first-registered holder, as before the rule.
      expect(registry.getItem<{ label: string }>(type, name)?.label).toContain('alpha');
    });

    it('both holders keep their name across a reload; a third package is refused naming both', async () => {
      const { register } = await boot(atBoot());
      expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
      expect(await register(rival('com.acme.beta', { [type]: [name] }))).toBeUndefined();
      const err = await register(rival('com.acme.gamma', { [type]: [name] }));
      expectRefusal(err, 'com.acme.gamma', { kind: 'package', packageId: 'com.acme.alpha' }, renamed(name));
      expect(err!.conflicts!.map((c) => c.existingHolder)).toEqual([
        { kind: 'package', packageId: 'com.acme.alpha' },
        { kind: 'package', packageId: 'com.acme.beta' },
      ]);
    });

    it('under the switch "refuse", the cold boot is refused with the doors\' envelope', async () => {
      const registry = new SchemaRegistry();
      registry.logLevel = 'silent';
      for (const m of atBoot()) registry.installPackage(m as never, 'code');
      const err = await caught(() => sealBareNameHoldersAtColdBoot(registry, 'refuse'));
      expectRefusal(err, 'com.acme.beta', { kind: 'package', packageId: 'com.acme.alpha' }, renamed(name));
      expect(err!.message).toContain('The boot is refused');
    });
  });
});

describe('the cold boot\'s reading', () => {
  it('names every clash once, the served holder as the existing one, sorted by type then name', async () => {
    const registry = new SchemaRegistry();
    registry.logLevel = 'silent';
    // [#31700] Two packages of one namespace (`beta` declares `alpha`'s): two
    // namespaces' holders are no clash since the narrowing.
    registry.installPackage(pkg('com.acme.alpha', { dataset: ['d1'], picklist: ['p2', 'p1'] }) as never, 'code');
    registry.installPackage(rival('com.acme.beta', { dataset: ['d1'], picklist: ['p1', 'p2'], mapping: ['m1'] }) as never, 'code');
    const warn = vi.fn();
    const conflicts = sealBareNameHoldersAtColdBoot(registry, 'warn', { warn });
    expect(conflicts.map((c) => `${c.type}/${c.name}: ${c.incomingPackageId} vs ${(c.existingHolder as Holder).packageId}`)).toEqual([
      'picklist/p1: com.acme.beta vs com.acme.alpha',
      'picklist/p2: com.acme.beta vs com.acme.alpha',
      'dataset/d1: com.acme.beta vs com.acme.alpha',
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(bareNameColdBootWarning(conflicts));
    expect(registry.bareNameHoldersAreSealed).toBe(true);
  });

  it('a boot with no clash seals and says nothing', async () => {
    const { registry, bareNameWarnings } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] }), pkg('com.acme.beta', { picklist: ['p2'] })]);
    expect(registry.bareNameHoldersAreSealed).toBe(true);
    expect(bareNameWarnings()).toEqual([]);
  });

  it('an environment item under a package\'s name is no clash at the cold boot', async () => {
    const registry = new SchemaRegistry();
    registry.logLevel = 'silent';
    registry.installPackage(pkg('com.acme.alpha', { picklist: ['p1'] }) as never, 'code');
    registry.registerItem('picklist', body('picklist', 'p1', 'env'), 'name');
    expect(sealBareNameHoldersAtColdBoot(registry, 'refuse')).toEqual([]);
  });
});

describe('the cold-boot warning says what a further package meets, per type', () => {
  const clash = (type: string) => ({
    type, name: 'n1', incomingPackageId: 'com.acme.beta', existingHolder: { kind: 'package', packageId: 'com.acme.alpha' },
  }) as never;

  it('a registry type is refused at install; a function installs and its owner group stays unbound', () => {
    expect(bareNameColdBootWarning([clash('picklist')])).toContain('declaring the name is refused at install.');
    const fn = bareNameColdBootWarning([clash('function')]);
    expect(fn).not.toContain('refused at install');
    expect(fn).toContain('stay unbound');
    const mixed = bareNameColdBootWarning([clash('picklist'), clash('function')]);
    expect(mixed).toContain('is refused at install (a function is the exception');
  });

  it('it is the package that installs, and the owner group is said to stay unbound in this process', () => {
    expect(bareNameColdBootWarning([clash('function')])).toContain('they stay unbound in this process.');
    const mixed = bareNameColdBootWarning([clash('picklist'), clash('function')]);
    expect(mixed).toContain('(a function is the exception: the package installs, but ');
    expect(mixed).not.toContain('exception: it installs');
  });
});

describe('the refusal reports, and only refuses, what the ruling covers', () => {
  it('every conflicting name is listed in one refusal, and a refused package claims none of its names', async () => {
    const { register } = await boot();
    expect(await register(pkg('com.acme.alpha', { picklist: ['p1'], mapping: ['m1'], dataset: ['d1'] }))).toBeUndefined();
    const err = await register(rival('com.acme.beta', { picklist: ['p1', 'free_list'], mapping: ['m1'], dataset: ['d1'] }));
    expect(err?.code).toBe(NAMESPACE_CONFLICT_CODE);
    expect(err!.conflicts!.map((c) => `${c.type}/${c.name}`)).toEqual(['picklist/p1', 'mapping/m1', 'dataset/d1']);
    expect(await register(pkg('com.acme.gamma', { picklist: ['free_list'] }))).toBeUndefined();
  });

  it('a package with no namespace is refused without a rename', async () => {
    const { register } = await boot();
    expect(await register(pkg('com.acme.alpha', { picklist: ['p1'] }))).toBeUndefined();
    const { namespace: _ns, ...bare } = pkg('com.acme.beta', { picklist: ['p1'] });
    const err = await register(bare);
    expectRefusal(err, 'com.acme.beta', { kind: 'package', packageId: 'com.acme.alpha' });
    expect(err!.conflicts![0].rename).toBeUndefined();
  });

  it('a built-in name is refused to a package at the package door, naming the platform', async () => {
    const builtIns = BUILT_IN_BARE_NAMES.picklist as Set<string>;
    builtIns.add('platform_list');
    try {
      const { register } = await boot();
      const err = await register(pkg('com.acme.alpha', { picklist: ['platform_list'] }));
      expectRefusal(err, 'com.acme.alpha', { kind: 'built-in' }, 'alpha_platform_list');
    } finally {
      builtIns.delete('platform_list');
    }
  });

  it('CONTROL — a type the rule does not cover, shared by two packages, still coexists (ADR-0048 §3.4)', async () => {
    const { registry, register } = await boot();
    expect(await register(pkg('com.acme.alpha', {}, { pages: [{ name: 'home', label: 'alpha home', type: 'app' }] }))).toBeUndefined();
    expect(await register(pkg('com.acme.beta', {}, { pages: [{ name: 'home', label: 'beta home', type: 'app' }] }))).toBeUndefined();
    expect(registry.getItem<{ label: string }>('page', 'home', 'com.acme.beta')?.label).toBe('beta home');
  });

  it('CONTROL — a picklist extension of another package\'s list is not a second holder', async () => {
    const { registry, register } = await boot();
    expect(await register(pkg('com.acme.alpha', { picklist: ['p1'] }))).toBeUndefined();
    expect(await register(pkg('com.acme.beta', {}, {
      picklistExtensions: [{ extend: 'p1', options: [{ label: 'beta extra', value: 'beta_extra' }] }],
    }))).toBeUndefined();
    expect(registry.getPackage('com.acme.beta')).toBeDefined();
  });

  it('collisionPolicy "warn" does not downgrade it', async () => {
    const registry = new SchemaRegistry({ collisionPolicy: 'warn' });
    registry.logLevel = 'silent';
    registry.sealBareNameHolders();
    registry.installPackage(pkg('com.acme.alpha', { mapping: ['m1'] }) as never, 'code');
    const err = await caught(() => registry.installPackage(rival('com.acme.beta', { mapping: ['m1'] }) as never, 'code'));
    expectRefusal(err, 'com.acme.beta', { kind: 'package', packageId: 'com.acme.alpha' }, renamed('m1'));
  });
});

/**
 * [ADR-0150 D2/D9, child B, #31700] The picklist family holds one name per
 * namespace. Every by-name reader of the three types resolves by
 * `(package, name)` first: a field's `picklist:` from the package that wrote
 * the reference (E6), the bare `/meta/picklist/NAME` (#32070), the import door
 * and the connector pull (#32071), the dataset query door and the dataset AI
 * tools (#32072). On main a second holder of another namespace was refused
 * here, naming the first.
 */
describe('the narrowing — the picklist family holds one name per namespace (ADR-0150 D2/D9, child B, #31700)', () => {
  describe.each(TYPES)('%s', (type) => {
    const name = `shared_${type}`;
    const labelOf = (tag: string) => `${tag} ${type === 'picklist' ? 'list' : type}`;

    it('two packages of two namespaces each install the name after the seal, and each holds its own item (BASE: the second was refused)', async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
      expect(await register(pkg('com.acme.beta', { [type]: [name] }))).toBeUndefined();
      expect(registry.getPackage('com.acme.beta')).toBeDefined();
      expect(registry.getItem<{ label: string }>(type, name, 'com.acme.alpha')?.label).toBe(labelOf('alpha'));
      expect(registry.getItem<{ label: string }>(type, name, 'com.acme.beta')?.label).toBe(labelOf('beta'));
      expect(registry.packageScopedHoldersOf(type, name).sort()).toEqual(['com.acme.alpha', 'com.acme.beta']);
    });

    it('the item seam admits an installed package of another namespace', async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
      expect(await register(pkg('com.acme.beta'))).toBeUndefined();
      expect(await caught(() => registry.registerItem(type, body(type, name, 'beta'), 'name', 'com.acme.beta'))).toBeUndefined();
    });

    it('a co-owner of the holder\'s namespace is still refused beside two namespaces\' holders, naming only its own namespace\'s holder', async () => {
      const { register } = await boot();
      expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
      expect(await register(pkg('com.acme.beta', { [type]: [name] }))).toBeUndefined();
      const err = await register(coOwner('com.acme.alpha', 'com.acme.gamma', { [type]: [name] }));
      expectRefusal(err, 'com.acme.gamma', { kind: 'package', packageId: 'com.acme.alpha' }, renamed(name));
      expect(err!.conflicts!.map((c) => c.existingHolder)).toEqual([{ kind: 'package', packageId: 'com.acme.alpha' }]);
    });

    it('the item seam judges a tenant-authored body under a package as any: a co-owner of the holder\'s namespace is refused (seat ruling R3-A)', async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
      expect(await register(coOwner('com.acme.alpha', 'com.acme.gamma'))).toBeUndefined();
      const authored = (tag: string): Record<string, unknown> => ({ ...body(type, name, tag), _provenance: 'org' });
      expectRefusal(await caught(() => registry.registerItem(type, authored('gamma'), 'name', 'com.acme.gamma')), 'com.acme.gamma', { kind: 'package', packageId: 'com.acme.alpha' });
      // CONTROL: the holder's own tenant-authored overlay adds no holder.
      expect(await caught(() => registry.registerItem(type, authored('alpha'), 'name', 'com.acme.alpha'))).toBeUndefined();
      expect(registry.packageScopedHoldersOf(type, name)).toEqual(['com.acme.alpha']);
    });

    it('the item seam admits a tenant-authored body under an installed package of another namespace, as it admits any (row 20 → row 1); each package reads its own item', async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
      expect(await register(pkg('com.acme.beta'))).toBeUndefined();
      const authored: Record<string, unknown> = { ...body(type, name, 'beta'), _provenance: 'org' };
      expect(await caught(() => registry.registerItem(type, authored, 'name', 'com.acme.beta'))).toBeUndefined();
      expect(registry.packageScopedHoldersOf(type, name).sort()).toEqual(['com.acme.alpha', 'com.acme.beta']);
      expect(registry.getItem<{ label: string }>(type, name, 'com.acme.alpha')?.label).toBe(labelOf('alpha'));
      expect(registry.getItem<{ label: string }>(type, name, 'com.acme.beta')?.label).toBe(labelOf('beta'));
    });

    it('the cold boot of two namespaces\' holders boots with no bare-name warning, and the seal reports no clash', async () => {
      const { registry, bareNameWarnings } = await boot([pkg('com.acme.alpha', { [type]: [name] }), pkg('com.acme.beta', { [type]: [name] })]);
      expect(bareNameWarnings()).toEqual([]);
      expect(registry.sealBareNameHolders().filter((c) => c.type === type)).toEqual([]);
    });

    it('a bare read naming no package of the two-namespace name is refused naming both, never one picked (D3)', async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', { [type]: [name] }))).toBeUndefined();
      expect(await register(pkg('com.acme.beta', { [type]: [name] }))).toBeUndefined();
      const resolution = resolvePackageScopedName(registry, { type, name, callerPackageId: null });
      expect(resolution.status).toBe('refused');
      expect(resolution.status === 'refused' ? resolution.candidates : []).toEqual([
        { kind: 'package', packageId: 'com.acme.alpha' },
        { kind: 'package', packageId: 'com.acme.beta' },
      ]);
    });
  });

  it('a package with no namespace is still refused beside a holder, and a holder with no namespace still refuses one', async () => {
    const { register } = await boot();
    expect(await register(pkg('com.acme.alpha', { mapping: ['m1'] }))).toBeUndefined();
    const { namespace: _a, ...bare } = pkg('com.acme.plain', { mapping: ['m1'] });
    expectRefusal(await register(bare), 'com.acme.plain', { kind: 'package', packageId: 'com.acme.alpha' });

    const other = await boot();
    const { namespace: _b, ...holder } = pkg('com.acme.plain', { dataset: ['d1'] });
    expect(await other.register(holder)).toBeUndefined();
    expectRefusal(await other.register(pkg('com.acme.beta', { dataset: ['d1'] })), 'com.acme.beta', { kind: 'package', packageId: 'com.acme.plain' });
  });

  it.each(['base', 'system', 'sys'])('two packages of the shareable namespace %s are still refused (not widened: D2 allows it, nothing asks it)', async (shared) => {
    const { register } = await boot();
    expect(await register(pkg('com.acme.one', { picklist: ['p1'] }, { namespace: shared }))).toBeUndefined();
    expectRefusal(await register(pkg('com.acme.two', { picklist: ['p1'] }, { namespace: shared })), 'com.acme.two', { kind: 'package', packageId: 'com.acme.one' });
  });

  it('a built-in name is still refused to a package of any namespace', async () => {
    const builtIns = BUILT_IN_BARE_NAMES.dataset as Set<string>;
    builtIns.add('platform_dataset');
    try {
      const { register } = await boot();
      expectRefusal(await register(pkg('com.acme.beta', { dataset: ['platform_dataset'] })), 'com.acme.beta', { kind: 'built-in' }, 'beta_platform_dataset');
    } finally {
      builtIns.delete('platform_dataset');
    }
  });

  it('the census: the platform requests no picklist, mapping, dataset, API or function by a fixed name', () => {
    for (const type of ['picklist', 'mapping', 'dataset', 'api', 'function'] as const) expect([...BUILT_IN_BARE_NAMES[type]], type).toEqual([]);
  });

  /**
   * Narrowing (b), declared: a `picklistExtensions` entry's target is a
   * contribution judged caller-less (epic seat ruling X on #31678), and its
   * `extend` is a bare snake_case name. Once two namespaces hold the name it
   * extends, the target means two lists, so it is refused naming both, at the
   * install door after the boot and at the cold boot — never added to one of
   * them. On main the second holder was itself refused, so the extension met
   * one list.
   */
  describe('narrowing (b): an extension of a list two namespaces hold is refused naming both', () => {
    const extension = (id: string) => pkg(id, {}, { picklistExtensions: [{ extend: 'p1', options: [{ label: 'extra', value: 'extra' }] }] });

    it('at the install door after the boot: refused, both holders named, nothing registered', async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', { picklist: ['p1'] }))).toBeUndefined();
      expect(await register(pkg('com.acme.beta', { picklist: ['p1'] }))).toBeUndefined();
      const err = await register(extension('com.acme.gamma'));
      expect(err, 'the extension was refused').toBeDefined();
      expect(err!.message).toContain("extends picklist 'p1'");
      expect(err!.message).toContain('com.acme.alpha');
      expect(err!.message).toContain('com.acme.beta');
      expect(err!.message).toContain('resolves to no one list');
      expect(registry.getPackage('com.acme.gamma')).toBeUndefined();
      expect(registry.resolvePicklistOptions('p1', 'com.acme.alpha')?.map((o) => o.value)).toEqual(['alpha_one']);
    });

    it('at the cold boot: the boot is refused, both holders named', async () => {
      const err = await caught(() => boot([pkg('com.acme.alpha', { picklist: ['p1'] }), pkg('com.acme.beta', { picklist: ['p1'] }), extension('com.acme.gamma')]));
      expect(err, 'the boot was refused').toBeDefined();
      expect(err!.message).toContain("extends picklist 'p1'");
      expect(err!.message).toContain('com.acme.alpha');
      expect(err!.message).toContain('com.acme.beta');
    });

    it('CONTROL — the same extension of a list one package holds installs and adds its option', async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', { picklist: ['p1'] }))).toBeUndefined();
      expect(await register(extension('com.acme.gamma'))).toBeUndefined();
      expect(registry.resolvePicklistOptions('p1', 'com.acme.alpha')?.map((o) => o.value)).toEqual(['alpha_one', 'extra']);
    });
  });

  /**
   * [epic seat ruling A, 6811306558] The install door judges what an artifact
   * does to the references ALREADY installed: a list it declares under a name
   * another namespace's package holds must not leave an installed extension,
   * or a field of a package depending on both, with no one list. Refused
   * before anything of it registers, naming each reference and both holders.
   * BASE (this branch before the ruling): both installs below were admitted,
   * the reference lost its options live, and the next cold boot was refused.
   */
  describe('the install door re-judges the references already installed (seat ruling A)', () => {
    const extension = (id: string) => pkg(id, {}, { picklistExtensions: [{ extend: 'p1', options: [{ label: 'extra', value: 'extra' }] }] });
    const fieldOn = (object: string) => ({ objects: [{ name: object, fields: { s: { name: 's', type: 'select', picklist: 'p1' } } }] });
    const served = (registry: SchemaRegistry, object: string) =>
      ((registry.getObject(object)?.fields?.s as { options?: Array<{ value: unknown }> } | undefined)?.options ?? []).map((o) => o.value);

    it('an installed extension of a list one package holds: a second namespace\'s list of that name is refused, naming the extension and both holders', async () => {
      const { registry, register } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] }), extension('com.acme.gamma')]);
      const err = await register(pkg('com.acme.beta', { picklist: ['p1'] }));
      expect(err, 'the install was refused').toBeDefined();
      expect(err!.message).toContain("Installing 'com.acme.beta' would leave a picklist reference already installed with no one list");
      expect(err!.message).toContain("a `picklistExtensions` entry (package 'com.acme.gamma') extends picklist 'p1'");
      expect(err!.message).toContain('package "com.acme.alpha"');
      expect(err!.message).toContain('package "com.acme.beta"');
      expect(err!.message).toContain('Nothing was installed');
      expect(registry.getPackage('com.acme.beta'), 'nothing of it registered').toBeUndefined();
      expect(registry.resolvePicklistOptions('p1', 'com.acme.alpha')?.map((o) => o.value)).toEqual(['alpha_one', 'extra']);
      expect(registry.findOrphanPicklistExtensions()).toEqual([]);
    });

    it('a field of a package depending on both: an upgrade of one adding the list is refused, naming the field and both holders', async () => {
      const q = pkg('com.acme.q', {}, { dependencies: { 'com.acme.alpha': '^1.0.0', 'com.acme.beta': '^1.0.0' }, ...fieldOn('q_item') });
      const { registry, register } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] }), pkg('com.acme.beta'), q]);
      expect(served(registry, 'q_item')).toEqual(['alpha_one']);
      const err = await register(pkg('com.acme.beta', { picklist: ['p1'] }, { version: '1.1.0' }));
      expect(err, 'the upgrade was refused').toBeDefined();
      expect(err!.message).toContain("field 'q_item.s' (package 'com.acme.q') references picklist 'p1'");
      expect(err!.message).toContain('declared dependency closure of package "com.acme.q"');
      expect(err!.message).toContain('package "com.acme.alpha"');
      expect(err!.message).toContain('package "com.acme.beta"');
      expect(registry.getPackage('com.acme.beta')?.manifest?.version, 'the installed version stays').toBe('1.0.0');
      expect(registry.packageScopedHoldersOf('picklist', 'p1')).toEqual(['com.acme.alpha']);
      expect(served(registry, 'q_item')).toEqual(['alpha_one']);
      expect(registry.findUnresolvedPicklistReferences()).toEqual([]);
    });

    it('CONTROL — references the second list leaves resolved: the holder\'s own field, and a dependent of the holder alone; the install goes through', async () => {
      const own = pkg('com.acme.alpha', { picklist: ['p1'] }, fieldOn('alpha_item'));
      const dependent = pkg('com.acme.q', {}, { dependencies: { 'com.acme.alpha': '^1.0.0' }, ...fieldOn('q_item') });
      const { registry, register } = await boot([own, dependent]);
      expect(await register(pkg('com.acme.beta', { picklist: ['p1'] }))).toBeUndefined();
      expect(registry.packageScopedHoldersOf('picklist', 'p1')).toEqual(['com.acme.alpha', 'com.acme.beta']);
      expect(served(registry, 'alpha_item')).toEqual(['alpha_one']);
      expect(served(registry, 'q_item')).toEqual(['alpha_one']);
    });

    it('CONTROL — an unrelated late install goes through beside an installed extension', async () => {
      const { registry, register } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] }), extension('com.acme.gamma')]);
      expect(await register(pkg('com.acme.delta', { picklist: ['p2'], mapping: ['m2'] }))).toBeUndefined();
      expect(registry.getPackage('com.acme.delta')).toBeDefined();
      expect(registry.resolvePicklistOptions('p1', 'com.acme.alpha')?.map((o) => o.value)).toEqual(['alpha_one', 'extra']);
    });

    // [#32183, ADR-0150 D3] The arrival judge reads every holder, a disabled
    // package's included, as the field verdict (`picklistReferenceVerdict`)
    // does: a reversible disable of the installed holder must not let a second
    // namespace's list in that the field verdict then finds ambiguous. Without
    // it the served `before` is not-found for q's field, the reference is
    // skipped as refused already, the list is admitted and the field silently
    // loses its options.
    describe.each([
      ['alpha installed, beta arriving', 'com.acme.alpha', 'com.acme.beta'],
      ['beta installed, alpha arriving', 'com.acme.beta', 'com.acme.alpha'],
    ])('[#32183] a disabled holder is still a holder for the arrival judge (%s)', (_order, installed, arriving) => {
      const q = () => pkg('com.acme.q', {}, {
        dependencies: { [installed]: '^1.0.0', [arriving]: '^1.0.0' }, ...fieldOn('q_item'),
      });
      const upgrade = () => pkg(arriving, { picklist: ['p1'] }, { version: '1.1.0' });
      const refusalWith = async (disabled: boolean) => {
        const booted = await boot([pkg(installed, { picklist: ['p1'] }), pkg(arriving), q()]);
        if (disabled) booted.registry.disablePackage(installed);
        return { ...booted, err: await booted.register(upgrade()) };
      };

      it('an upgrade adding the list is refused exactly as with the holder enabled, naming the field and both holders', async () => {
        const enabled = await refusalWith(false);
        expect(enabled.err, 'the upgrade was refused with the holder enabled').toBeDefined();
        const { registry, err } = await refusalWith(true);
        expect(err, 'the upgrade was refused with the holder disabled').toBeDefined();
        expect(err!.message).toBe(enabled.err!.message);
        expect(err!.message).toContain("field 'q_item.s' (package 'com.acme.q') references picklist 'p1'");
        expect(err!.message).toContain(`package "${installed}"`);
        expect(err!.message).toContain(`package "${arriving}"`);
        expect(registry.getPackage(arriving)?.manifest?.version, 'the installed version stays').toBe('1.0.0');
        expect(registry.packageScopedHoldersOf('picklist', 'p1', null, { includeDisabledPackages: true })).toEqual([installed]);
      });

      it('an installed extension of the list: a late install of the arriving package\'s list is refused alike', async () => {
        const run = async (disabled: boolean) => {
          const booted = await boot([pkg(installed, { picklist: ['p1'] }), extension('com.acme.gamma')]);
          if (disabled) booted.registry.disablePackage(installed);
          return { ...booted, err: await booted.register(pkg(arriving, { picklist: ['p1'] })) };
        };
        const enabled = await run(false);
        expect(enabled.err, 'refused with the holder enabled').toBeDefined();
        const { registry, err } = await run(true);
        expect(err, 'refused with the holder disabled').toBeDefined();
        expect(err!.message).toBe(enabled.err!.message);
        expect(err!.message).toContain("a `picklistExtensions` entry (package 'com.acme.gamma') extends picklist 'p1'");
        expect(registry.getPackage(arriving), 'nothing of it registered').toBeUndefined();
      });

      it('CONTROL: the field verdict resolves the disabled holder\'s list, and the served read does not', async () => {
        const { registry } = await boot([pkg(installed, { picklist: ['p1'] }), pkg(arriving), q()]);
        registry.disablePackage(installed);
        const verdict = registry.picklistReferenceVerdict('p1', 'com.acme.q');
        expect(verdict.status).toBe('resolved');
        expect((verdict as { holder: Holder }).holder).toEqual({ kind: 'package', packageId: installed });
        expect(resolvePackageScopedName(registry, { type: 'picklist', name: 'p1', callerPackageId: 'com.acme.q' }).status)
          .toBe('not-found');
      });
    });

    // [#31700, epic seat ruling R2-A 6812862622] Every way a list, an extension
    // or a field's reference arrives after the seal meets the registry's one
    // re-judge (`SchemaRegistry.judgePicklistArrival`), the whole arrival
    // together: an install, an upgrade, a hot reload and the per-item seams.
    const redeclare = (object: string) => ({
      objectExtensions: [{ extend: object, fields: { s: { name: 's', type: 'select', picklist: 'p1' } } }],
    });
    const onAlpha = { dependencies: { 'com.acme.alpha': '^1.0.0' } };

    it('a late install that extends its own list of a name another namespace holds is refused: the extension is judged caller-less', async () => {
      const { registry, register } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] })]);
      const err = await register(pkg('com.acme.gamma', { picklist: ['p1'] }, {
        picklistExtensions: [{ extend: 'p1', options: [{ label: 'extra', value: 'extra' }] }],
      }));
      expect(err, 'the install was refused').toBeDefined();
      expect(err!.message).toContain("a `picklistExtensions` entry (package 'com.acme.gamma') extends picklist 'p1'");
      expect(err!.message).toContain('package "com.acme.alpha"');
      expect(err!.message).toContain('package "com.acme.gamma"');
      expect(registry.getPackage('com.acme.gamma'), 'nothing of it registered').toBeUndefined();
      expect(registry.packageScopedHoldersOf('picklist', 'p1')).toEqual(['com.acme.alpha']);
      expect(registry.findOrphanPicklistExtensions()).toEqual([]);
    });

    it('a late install redeclaring another package\'s field with its own list of the name is refused: the field would lose its options', async () => {
      const { registry, register } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] }, fieldOn('alpha_item'))]);
      const err = await register(pkg('com.acme.gamma', { picklist: ['p1'] }, { ...onAlpha, ...redeclare('alpha_item') }));
      expect(err, 'the install was refused').toBeDefined();
      expect(err!.message).toContain("Installing 'com.acme.gamma' would leave a picklist reference already installed with no one list");
      expect(err!.message).toContain("field 'alpha_item.s' would be written to picklist 'p1' by packages that reach different lists");
      expect(err!.message).toContain('reaches the list of package "com.acme.alpha"');
      expect(err!.message).toContain('reaches the list of package "com.acme.gamma"');
      expect(registry.getPackage('com.acme.gamma')).toBeUndefined();
      expect(served(registry, 'alpha_item')).toEqual(['alpha_one']);
    });

    it('an upgrade adding a list under the name its installed redeclare of another package\'s field names is refused', async () => {
      const gamma = pkg('com.acme.gamma', {}, { ...onAlpha, ...redeclare('alpha_item') });
      const { registry, register } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] }, fieldOn('alpha_item')), gamma]);
      expect(served(registry, 'alpha_item')).toEqual(['alpha_one']);
      const err = await register(pkg('com.acme.gamma', { picklist: ['p1'] }, { ...onAlpha, ...redeclare('alpha_item'), version: '1.1.0' }));
      expect(err, 'the upgrade was refused').toBeDefined();
      expect(err!.message).toContain("field 'alpha_item.s' would be written to picklist 'p1' by packages that reach different lists");
      expect(registry.getPackage('com.acme.gamma')?.manifest?.version, 'the installed version stays').toBe('1.0.0');
      expect(served(registry, 'alpha_item')).toEqual(['alpha_one']);
      expect(registry.findDisagreeingPicklistReferences()).toEqual([]);
    });

    it('CONTROL — a redeclare whose package holds no list of the name reaches the owner\'s: installed and served', async () => {
      const { registry, register } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] }, fieldOn('alpha_item'))]);
      expect(await register(pkg('com.acme.gamma', {}, { ...onAlpha, ...redeclare('alpha_item') }))).toBeUndefined();
      expect(served(registry, 'alpha_item')).toEqual(['alpha_one']);
    });

    it('the item seam: a list registered on its own after the seal is refused like an install of it', async () => {
      const { registry } = await boot([
        pkg('com.acme.alpha', { picklist: ['p1'] }, fieldOn('alpha_item')),
        extension('com.acme.gamma'),
        pkg('com.acme.beta'),
      ]);
      const list = await caught(() => registry.registerItem('picklist', { name: 'p1', options: [{ label: 'b', value: 'beta_one' }] } as never, 'name' as never, 'com.acme.beta'));
      expect(list, 'registerItem refused').toBeDefined();
      expect(list!.message).toContain("Registering picklist 'p1' of package 'com.acme.beta' would leave");
      expect(list!.message).toContain("a `picklistExtensions` entry (package 'com.acme.gamma') extends picklist 'p1'");
      expect(registry.packageScopedHoldersOf('picklist', 'p1')).toEqual(['com.acme.alpha']);
      expect(registry.resolvePicklistOptions('p1', 'com.acme.alpha')?.map((o) => o.value)).toEqual(['alpha_one', 'extra']);
      // [contract review 6815437823 must-fix 1] A tenant-authored body under a
      // package fills that package's slot all the same: refused alike (main:
      // 422, the one-holder rule).
      const authored = await caught(() => registry.registerItem('picklist', { name: 'p1', _provenance: 'org', options: [{ label: 'b', value: 'beta_one' }] } as never, 'name' as never, 'com.acme.beta'));
      expect(authored, 'a tenant-authored registerItem under a package refused').toBeDefined();
      expect(authored!.message).toContain("Registering picklist 'p1' of package 'com.acme.beta' would leave");
      expect(registry.packageScopedHoldersOf('picklist', 'p1')).toEqual(['com.acme.alpha']);
      expect(registry.findOrphanPicklistExtensions()).toEqual([]);
      // CONTROL: the holder's own tenant-authored overlay adds no holder and registers.
      expect(await caught(() => registry.registerItem('picklist', { name: 'p1', _provenance: 'org', options: [{ label: 'a', value: 'alpha_one' }] } as never, 'name' as never, 'com.acme.alpha'))).toBeUndefined();
      // CONTROL: an unrelated name registers.
      expect(await caught(() => registry.registerItem('picklist', { name: 'p2', options: [{ label: 'b', value: 'beta_two' }] } as never, 'name' as never, 'com.acme.beta'))).toBeUndefined();
    });

    it('the item seams: an extension of a name two namespaces hold, or a body redeclaring a field with its own list, is refused', async () => {
      const { registry } = await boot([
        pkg('com.acme.alpha', { picklist: ['p1'] }, fieldOn('alpha_item')),
        pkg('com.acme.delta', { picklist: ['p1'] }),
      ]);
      const ext = await caught(() => registry.registerPicklistExtension({ extend: 'p1', options: [{ label: 'x', value: 'x' }] }, 'com.acme.delta'));
      expect(ext, 'registerPicklistExtension refused').toBeDefined();
      expect(ext!.message).toContain("a `picklistExtensions` entry (package 'com.acme.delta') extends picklist 'p1'");
      expect(registry.findOrphanPicklistExtensions()).toEqual([]);
      const body = await caught(() => registry.registerObject(
        { name: 'alpha_item', fields: { s: { name: 's', type: 'select', picklist: 'p1' } } } as never, 'com.acme.delta', undefined, 'extend',
      ));
      expect(body, 'registerObject refused').toBeDefined();
      expect(body!.message).toContain("Registering object 'alpha_item' of package 'com.acme.delta' would leave");
      expect(body!.message).toContain("field 'alpha_item.s' would be written to picklist 'p1' by packages that reach different lists");
      expect(served(registry, 'alpha_item')).toEqual(['alpha_one']);
    });

    it('a hot reload adding a list under a name another namespace holds is refused whole: every package keeps its previous definitions', async () => {
      const { registry, reload, warnings } = await boot([
        pkg('com.acme.alpha', { picklist: ['p1'] }),
        extension('com.acme.gamma'),
        pkg('com.acme.beta'),
      ]);
      await reload(pkg('com.acme.beta', { picklist: ['p1'] }, { objects: [{ name: 'beta_reloaded', fields: { title: { name: 'title', type: 'text' } } }] }));
      expect(warnings().some((w) => w.includes('reload refused')), 'the reload was refused and named').toBe(true);
      expect(registry.packageScopedHoldersOf('picklist', 'p1')).toEqual(['com.acme.alpha']);
      expect(registry.findOrphanPicklistExtensions()).toEqual([]);
      expect(registry.resolvePicklistOptions('p1', 'com.acme.alpha')?.map((o) => o.value)).toEqual(['alpha_one', 'extra']);
      // [seat ruling R3-C] Refused whole: the payload's objects are not ingested either.
      expect(registry.getObject('beta_reloaded'), 'no object of the refused reload registered').toBeUndefined();
    });

    // [contract review 6815437823 must-fix 1; seat ruling R3-A] Every door that
    // fills a package's slot with a list judges a tenant-authored one as any:
    // provenance is no shortcut. CONTROL: the holder's own overlay adds no holder.
    const authoredList = (id: string) => pkg(id, {}, { picklists: [{ ...body('picklist', 'p1', id.split('.').pop()!), _provenance: 'org' }] });
    it.each(['the install door', 'the engine\'s registerApp', 'a hot reload'] as const)('%s judges a tenant-authored list under a package as any list of it', async (door) => {
      const { registry, ql, register, reload, warnings } = await boot([pkg('com.acme.alpha', { picklist: ['p1'] }), extension('com.acme.gamma'), pkg('com.acme.beta')]);
      const arrive = async (m: unknown): Promise<boolean> => {
        if (door === 'the install door') return (await register(m)) !== undefined;
        if (door === 'a hot reload') {
          const before = warnings().filter((w) => w.includes('reload refused')).length;
          await reload(m);
          return warnings().filter((w) => w.includes('reload refused')).length > before;
        }
        return (await caught(() => ql.registerApp(m as never))) !== undefined;
      };
      expect(await arrive(authoredList('com.acme.beta')), 'refused').toBe(true);
      expect(registry.packageScopedHoldersOf('picklist', 'p1')).toEqual(['com.acme.alpha']);
      expect(registry.findOrphanPicklistExtensions()).toEqual([]);
      expect(await arrive(authoredList('com.acme.alpha')), 'CONTROL: the holder\'s own overlay').toBe(false);
      expect(registry.packageScopedHoldersOf('picklist', 'p1')).toEqual(['com.acme.alpha']);
    });
  });
});

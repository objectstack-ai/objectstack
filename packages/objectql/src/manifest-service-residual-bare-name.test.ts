// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D2, ADR-0130 D4, #43608] A `packages[]` stack's own top-level items
 * are held for a shared name in the namespace the STACK declares, for every
 * type whose one-holder rule has narrowed to the namespace: at the install on a
 * running server, in both directions, and at the cold boot's check. The stack's
 * own id has no package record, so it used to read as a holder with no
 * namespace, which may share a name with nobody.
 *
 * Driven through the `manifest` service on a real kernel. The security catalog
 * keeps today's answer (last block): a stack's own permission set still shares
 * its name with no package.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { singularToPlural } from '@objectstack/spec/shared';
import { ObjectQLPlugin } from './plugin.js';
import type { ObjectQL } from './engine.js';
import { NAMESPACE_SCOPED_BARE_NAME_TYPES } from './bare-name-one-holder.js';
import type { BareNameConflict } from './registry-top-level.js';
import { findStoredSecurityCatalogRowHolders } from './security-catalog-stored-rows.js';

type Refusal = Error & { code?: string; status?: number; conflicts?: Array<Record<string, unknown>> };

const ALPHA = 'com.acme.alpha';
const SUITE = 'com.acme.suite';
const BODY = 'com.acme.suite.core';
const NAME = 'welcome';

/**
 * Every narrowed type a stack can hold as its own registry item. Not
 * `function` (bound by the hook binder, below) and not `picklist` (a stack's
 * own is metadata only and never registers here).
 */
const TYPES = NAMESPACE_SCOPED_BARE_NAME_TYPES.filter((t) => t !== 'function' && t !== 'picklist');

/** A spec-valid item of each type: a package body is parsed on the load path. */
const item = (type: string, tag: string): Record<string, unknown> => {
  const base = { name: NAME, label: `${tag} ${type}` };
  switch (type) {
    case 'email_template': return { ...base, locale: 'en-US', subject: tag, bodyHtml: `<p>${tag}</p>` };
    case 'agent': return { ...base, role: tag, instructions: tag };
    case 'skill': return { ...base, description: tag, instructions: tag, tools: [] };
    case 'tool': return { ...base, description: tag, parameters: {}, binding: { type: 'flow', name: 'a_flow' }, effect: 'write' };
    case 'action': return { ...base, type: 'url', target: `/${tag}` };
    case 'flow': return { ...base, type: 'autolaunched', status: 'active', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [] };
    case 'mapping': return { ...base, sourceFormat: 'csv', targetObject: `${tag}_item`, fieldMapping: [{ source: 'Name', target: 'name' }] };
    case 'dataset': return {
      ...base, object: `${tag}_item`,
      dimensions: [{ name: 'note', label: 'Note', field: 'note', type: 'string' }],
      measures: [{ name: 'count', label: 'Count', aggregate: 'count' }],
    };
    case 'api': return { name: NAME, path: `/${tag}/welcome`, method: 'GET', type: 'flow', target: 'a_flow' };
    case 'webhook': return { ...base, url: `https://hooks.example/${tag}`, method: 'POST', isActive: false };
    case 'connector': return { ...base, type: 'api', description: tag, enabled: false };
    default: return base;
  }
};

const manifestOf = (id: string, namespace: string | undefined, extra: Record<string, unknown> = {}) => ({
  id, name: id.split('.').pop(), version: '1.0.0', type: 'app', ...(namespace ? { namespace } : {}), ...extra,
});

const appWith = (id: string, namespace: string, type = 'email_template') =>
  ({ packages: [{ manifest: manifestOf(id, namespace, { [singularToPlural(type)]: [item(type, id)] }) }] });

/** A stack whose top level holds one item no package of it claims. */
const suite = (opts: { namespace?: string; type?: string; id?: string; body?: Record<string, unknown>; bodyId?: string; top?: Record<string, unknown> } = {}) => {
  const { namespace, type = 'email_template', id = SUITE, body = {}, bodyId = BODY, top } = { namespace: 'suite', ...opts };
  const manifest = manifestOf(id, namespace);
  return { ...manifest, manifest, packages: [{ manifest: manifestOf(bodyId, 'core', body) }], ...(top ?? { [singularToPlural(type)]: [item(type, 'suite')] }) };
};

const kernels: ObjectKernel[] = [];
afterEach(async () => {
  for (const k of kernels.splice(0)) await k.shutdown().catch(() => {});
});

/** Boot a kernel, registering `during` before the cold boot seals; `sealed` is what that check found. */
async function boot(during: unknown[] = []) {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  kernels.push(kernel);
  await kernel.use(new ObjectQLPlugin());
  let sealed: BareNameConflict[] | undefined;
  await kernel.use({
    name: 'test.boot-artifacts',
    dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: PluginContext) => {
      const registry = ctx.getService<ObjectQL>('objectql').registry;
      const seal = registry.sealBareNameHolders.bind(registry);
      vi.spyOn(registry, 'sealBareNameHolders').mockImplementation(() => (sealed = seal()));
      for (const artifact of during) await ctx.getService<{ register(m: unknown): Promise<void> }>('manifest').register(artifact);
    },
  });
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const svc = kernel.getService('manifest') as { register(m: unknown): void | Promise<void> };
  const register = async (artifact: unknown): Promise<Refusal | undefined> => {
    try {
      await svc.register(artifact);
      return undefined;
    } catch (e) {
      return e as Refusal;
    }
  };
  const holds = (id: string, type = 'email_template') => ql.registry.getArtifactItem<{ _packageId?: string }>(type, NAME, id)?._packageId === id;
  expect(sealed).toBeDefined();
  return { ql, register, holds, sealed: sealed! };
}

const refused = (err: Refusal | undefined) => ({
  code: err?.code,
  status: err?.status,
  bareName: err?.message.startsWith('Bare-name conflict:'),
  pairs: err?.conflicts?.map((c) => [c.type, c.name, c.incomingPackageId, (c.existingHolder as { packageId?: string }).packageId]),
});
const conflict = (incoming: string, existing: string, type = 'email_template') =>
  ({ code: 'NAMESPACE_CONFLICT', status: 422, bareName: true, pairs: [[type, NAME, incoming, existing]] });

describe.each(TYPES)("%s: a stack's own item and another namespace's package share a name", (type) => {
  it('installed on a running server, the stack second', async () => {
    const { register, holds } = await boot();
    expect((await register(appWith(ALPHA, 'alpha', type)))?.message).toBeUndefined();
    expect((await register(suite({ type })))?.message).toBeUndefined();
    expect([holds(ALPHA, type), holds(SUITE, type)]).toEqual([true, true]);
  });

  it('installed on a running server, the stack first', async () => {
    const { register, holds } = await boot();
    expect((await register(suite({ type })))?.message).toBeUndefined();
    expect((await register(appWith(ALPHA, 'alpha', type)))?.message).toBeUndefined();
    expect([holds(ALPHA, type), holds(SUITE, type)]).toEqual([true, true]);
  });

  it('booted together, in either order: the cold boot finds no conflict', async () => {
    expect((await boot([appWith(ALPHA, 'alpha', type), suite({ type })])).sealed).toEqual([]);
    expect((await boot([suite({ type }), appWith(ALPHA, 'alpha', type)])).sealed).toEqual([]);
  });
});

describe('a function the stack binds under its own id', () => {
  it('is judged in the stack\'s namespace, in both directions', async () => {
    const { ql, register } = await boot();
    await register(appWith(ALPHA, 'alpha', 'flow'));
    await register(suite({ type: 'webhook' }));
    ql.registry.claimBareNameFunctions(ALPHA, ['notify']);
    expect(() => ql.registry.claimBareNameFunctions(SUITE, ['notify'])).not.toThrow();
    ql.registry.claimBareNameFunctions(SUITE, ['other']);
    expect(() => ql.registry.claimBareNameFunctions(ALPHA, ['other'])).not.toThrow();
  });
});

describe.each([
  ['in the other holder\'s namespace', 'alpha'],
  ['with no namespace', undefined],
])('a stack %s is refused as before', (_label, namespace) => {
  it('arriving second, and leaves nothing behind', async () => {
    const { ql, register, holds } = await boot();
    await register(appWith(ALPHA, 'alpha'));
    expect(refused(await register(suite({ namespace })))).toEqual(conflict(SUITE, ALPHA));
    expect(ql.registry.getPackage(BODY)).toBeUndefined();
    expect([holds(ALPHA), holds(SUITE)]).toEqual([true, false]);
  });

  it('arriving first: the package after it is refused', async () => {
    const { ql, register } = await boot();
    expect((await register(suite({ namespace })))?.message).toBeUndefined();
    expect(refused(await register(appWith(ALPHA, 'alpha')))).toEqual(conflict(ALPHA, SUITE));
    expect(ql.registry.getPackage(ALPHA)).toBeUndefined();
  });

  it('booted together: the cold boot names the pair', async () => {
    const { sealed } = await boot([appWith(ALPHA, 'alpha'), suite({ namespace })]);
    expect(sealed.map((c) => [c.type, c.name, c.incomingPackageId, c.existingHolder])).toEqual([
      ['email_template', NAME, SUITE, { kind: 'package', packageId: ALPHA }],
    ]);
  });
});

describe('the recorded namespace follows the stack', () => {
  /** A stack refused once its registration has begun: its own position `lead` is another package's already. */
  const refusedUpgrade = (namespace: string) =>
    suite({ namespace, top: { emailTemplates: [item('email_template', 'suite')], positions: [{ name: 'lead', label: 'Lead' }] } });
  const withLead = { packages: [{ manifest: manifestOf('com.acme.roles', 'roles', { positions: [{ name: 'lead', label: 'Lead' }] }) }] };

  it('an upgrade into another namespace replaces it', async () => {
    const { register } = await boot();
    await register(suite({ namespace: 'alpha' }));
    expect((await register(suite({ namespace: 'suite' })))?.message).toBeUndefined();
    expect((await register(appWith(ALPHA, 'alpha')))?.message).toBeUndefined();
    expect(refused(await register(appWith('com.acme.other', 'suite')))).toEqual(conflict('com.acme.other', SUITE));
  });

  it('is answered by the registry\'s reader, for the stack\'s own id alone', async () => {
    const { ql, register } = await boot();
    expect(ql.registry.residualOwnerNamespaceOf(SUITE)).toBeUndefined();
    await register(suite());
    expect(ql.registry.residualOwnerNamespaceOf(SUITE)).toBe('suite');
    expect(ql.registry.residualOwnerNamespaceOf(BODY), 'a package answers by its record').toBeUndefined();
    await register(suite({ namespace: undefined }));
    expect(ql.registry.residualOwnerNamespaceOf(SUITE)).toBeUndefined();
  });

  it('an upgrade that declares none removes it', async () => {
    const { register } = await boot();
    await register(suite());
    expect((await register(suite({ namespace: undefined })))?.message).toBeUndefined();
    expect(refused(await register(appWith(ALPHA, 'alpha')))).toEqual(conflict(ALPHA, SUITE));
  });

  it('a refused upgrade puts the installed version\'s back', async () => {
    const { register } = await boot();
    await register(withLead);
    expect((await register(suite({ namespace: 'alpha' })))?.message).toBeUndefined();
    expect((await register(refusedUpgrade('suite')))?.code).toBe('NAMESPACE_CONFLICT');
    expect(refused(await register(appWith(ALPHA, 'alpha')))).toEqual(conflict(ALPHA, SUITE));
  });

  it('a refused first install leaves none', async () => {
    const { ql, register } = await boot();
    await register(withLead);
    expect((await register(refusedUpgrade('suite')))?.code).toBe('NAMESPACE_CONFLICT');
    await register(appWith(ALPHA, 'alpha'));
    // An item registered later under that id alone, with no stack behind it, has no namespace.
    expect(() => ql.registry.registerItem('email_template', item('email_template', 'suite'), 'name' as never, SUITE))
      .toThrow(expect.objectContaining({ code: 'NAMESPACE_CONFLICT', status: 422 }));
  });
});

describe('a stack whose id names one of its own packages', () => {
  const preserved = () => suite({ namespace: 'suite', bodyId: SUITE });

  it('is judged by that package\'s record, not by what the stack declares', async () => {
    const { register } = await boot();
    // The record says `core`; the stack says `suite`.
    expect((await register(preserved()))?.message).toBeUndefined();
    expect((await register(appWith(ALPHA, 'suite')))?.message).toBeUndefined();
    expect(refused(await register(appWith('com.acme.other', 'core')))?.code).toBe('NAMESPACE_CONFLICT');
  });

  it('drops the recorded namespace when that package is uninstalled', async () => {
    const { ql, register } = await boot();
    await register(preserved());
    expect(ql.registry.uninstallPackage(SUITE)).toBe(true);
    await register(appWith(ALPHA, 'alpha'));
    expect(() => ql.registry.registerItem('email_template', item('email_template', 'suite'), 'name' as never, SUITE))
      .toThrow(expect.objectContaining({ code: 'NAMESPACE_CONFLICT', status: 422 }));
  });
});

describe('the security catalog keeps one holder for a stack\'s own names, whatever its namespace', () => {
  const declares = (type: 'permission' | 'position') =>
    (type === 'permission' ? { permissions: [{ name: NAME, label: 'Welcome', objects: {} }] } : { positions: [{ name: NAME, label: 'Welcome' }] });
  const alpha = (type: 'permission' | 'position') => ({ packages: [{ manifest: manifestOf(ALPHA, 'alpha', declares(type)) }] });
  const holderPairs = (err: Refusal | undefined) => [err?.code, err?.status,
    err?.conflicts?.map((c) => [c.catalogType, c.incomingPackageId, (c.existingHolder as { packageId?: string }).packageId])];

  it.each(['permission', 'position'] as const)('%s: refused in both directions', async (type) => {
    const second = await boot();
    expect((await second.register(alpha(type)))?.message).toBeUndefined();
    expect(holderPairs(await second.register(suite({ top: declares(type) })))).toEqual(['NAMESPACE_CONFLICT', 422, [[type, SUITE, ALPHA]]]);
    const first = await boot();
    expect((await first.register(suite({ top: declares(type) })))?.message).toBeUndefined();
    expect(holderPairs(await first.register(alpha(type)))).toEqual(['NAMESPACE_CONFLICT', 422, [[type, ALPHA, SUITE]]]);
  });

  it('CONTROL: two packages of two namespaces may each hold their own permission set of the name', async () => {
    const { register } = await boot();
    await register(alpha('permission'));
    expect((await register({ packages: [{ manifest: manifestOf('com.acme.beta', 'beta', declares('permission')) }] }))?.message).toBeUndefined();
  });

  it('a stored permission set bound to another namespace\'s package is still held against the stack', async () => {
    const { ql, register } = await boot();
    await register(suite({ top: declares('permission') }));
    await register({ packages: [{ manifest: manifestOf(ALPHA, 'alpha') }] });
    expect(findStoredSecurityCatalogRowHolders(ql.registry, { catalogType: 'permission', name: NAME, packageId: ALPHA }, [SUITE])).toEqual([SUITE]);
  });
});

/**
 * [ADR-0150 D5, #44415] `getNamespaceAddressOwners`: the ids a namespace
 * address reaches. The namespace's own table, `getNamespaceOwners`, which the
 * install rules read, keeps its answer in every case.
 */
describe('the owners a namespace address reaches', () => {
  const owners = (ql: ObjectQL, ns: string) => [ql.registry.getNamespaceAddressOwners(ns), ql.registry.getNamespaceOwners(ns)];

  it('an ordinary package\'s namespace: the namespace table\'s answer; a namespace nobody declares: none', async () => {
    const { ql } = await boot([appWith(ALPHA, 'alpha'), suite()]);
    expect(owners(ql, 'alpha')).toEqual([[ALPHA], [ALPHA]]);
    expect(owners(ql, 'core')).toEqual([[BODY], [BODY]]);
    expect(owners(ql, 'nobody')).toEqual([[], []]);
  });

  it.each([
    ['the stack first', () => [suite(), appWith(ALPHA, 'alpha')]],
    ['the stack second', () => [appWith(ALPHA, 'alpha'), suite()]],
  ])('the stack\'s own id under the namespace it declares, live and at the cold boot (%s)', async (_label, artifacts) => {
    const cold = await boot(artifacts());
    expect(owners(cold.ql, 'suite')).toEqual([[SUITE], []]);
    const live = await boot();
    for (const artifact of artifacts()) expect((await live.register(artifact))?.message).toBeUndefined();
    expect(owners(live.ql, 'suite')).toEqual([[SUITE], []]);
  });

  it('a namespace the stack shares with one of its packages: that package, then the stack; a disabled package keeps its place', async () => {
    const { ql } = await boot([suite({ namespace: 'core' })]);
    expect(owners(ql, 'core')).toEqual([[BODY, SUITE], [BODY]]);
    ql.registry.disablePackage(BODY);
    expect(owners(ql, 'core')).toEqual([[BODY, SUITE], [BODY]]);
  });

  it('asked for one item: the packages of the namespace alone where one of them holds the name, a disabled one included, per type and name', async () => {
    const { ql } = await boot([appWith(ALPHA, 'suite', 'flow'), suite({ type: 'flow', body: { flows: [{ ...item('flow', 'core'), name: 'core_flow' }] } })]);
    const of = (type: string, name: string, ns = 'suite') => ql.registry.getNamespaceAddressOwners(ns, { type, name });
    expect(owners(ql, 'suite')).toEqual([[ALPHA, SUITE], [ALPHA]]);
    expect(of('flow', NAME)).toEqual([ALPHA]);
    expect(of('connector', NAME)).toEqual([ALPHA, SUITE]);
    // Held only outside the namespace, or by nobody: the stack is reached.
    expect(of('flow', 'core_flow')).toEqual([ALPHA, SUITE]);
    expect(of('flow', 'nobody')).toEqual([ALPHA, SUITE]);
    ql.registry.disablePackage(ALPHA);
    expect(of('flow', NAME)).toEqual([ALPHA]);
    ql.registry.enablePackage(ALPHA);
    expect(of('flow', NAME)).toEqual([ALPHA]);
    // The stack alone in its namespace, and a namespace nobody declares.
    const alone = await boot([suite({ type: 'flow' })]);
    expect(alone.ql.registry.getNamespaceAddressOwners('suite', { type: 'flow', name: NAME })).toEqual([SUITE]);
    expect(alone.ql.registry.getNamespaceAddressOwners('nobody', { type: 'flow', name: NAME })).toEqual([]);
  });

  it('a stack that declares no namespace is reached by none; one that holds no item of its own is still its namespace\'s owner', async () => {
    const none = await boot([suite({ namespace: undefined })]);
    expect(owners(none.ql, 'suite')).toEqual([[], []]);
    const empty = await boot([suite({ top: {} })]);
    expect(owners(empty.ql, 'suite')).toEqual([[SUITE], []]);
  });

  it('a stack whose id names one of its packages: that package\'s record answers, not what the stack declares', async () => {
    const { ql } = await boot([suite({ namespace: 'suite', bodyId: SUITE })]);
    expect(owners(ql, 'suite')).toEqual([[], []]);
    expect(owners(ql, 'core')).toEqual([[SUITE], [SUITE]]);
  });

  it('follows an upgrade, and a refused upgrade leaves the installed version\'s', async () => {
    const { ql, register } = await boot();
    await register({ packages: [{ manifest: manifestOf('com.acme.roles', 'roles', { positions: [{ name: 'lead', label: 'Lead' }] }) }] });
    await register(suite({ namespace: 'first' }));
    expect((await register(suite({ namespace: 'second' })))?.message).toBeUndefined();
    expect([owners(ql, 'first')[0], owners(ql, 'second')[0]]).toEqual([[], [SUITE]]);
    const refusedUpgrade = suite({ namespace: 'third', top: { positions: [{ name: 'lead', label: 'Lead' }] } });
    expect((await register(refusedUpgrade))?.code).toBe('NAMESPACE_CONFLICT');
    expect([owners(ql, 'second')[0], owners(ql, 'third')[0]]).toEqual([[SUITE], []]);
  });
});

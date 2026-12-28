// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// What the sharing plugin installs around the hierarchy resolver: whose resolver
// answers, what a write to the hierarchy drops, and that each guard is wired and
// not only written. The guards themselves are tested next to their files.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindSecurityCatalogReader } from '@objectstack/core';
import type { HierarchyScopeContext, IHierarchyScopeResolver } from '@objectstack/spec/contracts';
import { HIERARCHY_SCOPE_RESOLVER_SERVICE, installHierarchy } from './hierarchy-wiring.js';
import type { GuardableEngine } from './manager-chain-org-gate.js';
import { walledMissingOrgContext, walledProducerContext } from './producer-context.fixture.js';
import { unreadDepthLegNotice, type HierarchyScopeResolver } from './resolver.js';

type Middleware = (opCtx: unknown, next: () => Promise<void>) => Promise<void>;

/** An engine that keeps EVERY middleware and replays them around a write, honouring the `object` option. */
function fakeEngine(rows: Record<string, unknown[]> = {}) {
  const registered: Array<{ fn: Middleware; object?: string }> = [];
  const reads: string[] = [];
  const engine: GuardableEngine = {
    async find(object) { reads.push(object); return rows[object] ?? []; },
    registerMiddleware(fn, options) { registered.push({ fn, object: options?.object }); },
  };
  const write = async (object: string, operation: string, opCtx: Record<string, unknown> = {}) => {
    const applicable = registered.filter((m) => !m.object || m.object === object);
    let i = 0;
    const next = async (): Promise<void> => {
      if (i < applicable.length) await applicable[i++]!.fn({ object, operation, ...opCtx }, next);
    };
    await next();
  };
  return { engine, reads, write };
}

/**
 * A plugin context whose boot phases are fired by hand, in the kernel's order. A
 * service in `factories` is registered and not built, as the kernel answers it.
 */
function fakeContext(services: Record<string, unknown> = {}, factories: Record<string, () => Promise<unknown>> = {}) {
  const registry = new Map<string, unknown>(Object.entries(services));
  const hooks = new Map<string, Array<() => unknown>>();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const ctx: any = {
    logger,
    getService: (name: string) => {
      if (!registry.has(name)) throw new Error(name in factories ? `Service '${name}' is async - use await` : `no service ${name}`);
      return registry.get(name);
    },
    getKernel: () => ({ getServiceAsync: async (name: string) => { registry.set(name, await factories[name]!()); } }),
    replaceService: (name: string, service: unknown) => { registry.set(name, service); },
    registerService: (name: string, service: unknown) => {
      if (registry.has(name)) throw new Error(`Service '${name}' already registered`);
      registry.set(name, service);
    },
    hook: (name: string, fn: () => unknown) => { hooks.set(name, [...(hooks.get(name) ?? []), fn]); },
  };
  const fire = async (name: string) => { for (const fn of hooks.get(name) ?? []) await fn(); };
  const boot = async () => {
    for (const phase of ['kernel:ready', 'kernel:bootstrapped', 'kernel:listening']) await fire(phase);
    await new Promise((resolve) => setTimeout(resolve, 0)); // the after-boot queue
  };
  return { ctx, registry, logger, boot, fire };
}

const said = (log: ReturnType<typeof vi.fn>) => log.mock.calls.map(([line]) => String(line)).join('\n');
const distribution = (): IHierarchyScopeResolver => ({ resolveOwnerIds: async () => ['from_distribution'] });

describe('whose resolver answers', () => {
  it('the platform’s own, before the registry has one and after the boot entered it there', async () => {
    const { engine } = fakeEngine();
    const { ctx, registry, boot } = fakeContext();
    const hierarchy = installHierarchy(ctx, engine);
    const own = hierarchy.resolverInUse();
    expect(own?.appliesDepthLegs).toBe(true);
    expect(registry.has(HIERARCHY_SCOPE_RESOLVER_SERVICE)).toBe(false);
    await boot();
    expect(registry.get(HIERARCHY_SCOPE_RESOLVER_SERVICE)).toBe(own);
    expect(hierarchy.resolverInUse()).toBe(own);
  });

  it('a distribution’s own, registered before the sharing plugin starts', async () => {
    const theirs = distribution();
    const { ctx, registry, boot } = fakeContext({ [HIERARCHY_SCOPE_RESOLVER_SERVICE]: theirs });
    const hierarchy = installHierarchy(ctx, fakeEngine().engine);
    expect(hierarchy.resolverInUse()).toBe(theirs);
    await expect(boot()).resolves.toBeUndefined();
    expect(registry.get(HIERARCHY_SCOPE_RESOLVER_SERVICE)).toBe(theirs);
  });

  it.each(['in its start()', 'at kernel:ready'])('a distribution’s own, registered later, %s: its registration is not refused', async (when) => {
    const theirs = distribution();
    const { ctx, registry, boot } = fakeContext();
    const hierarchy = installHierarchy(ctx, fakeEngine().engine);
    const register = () => ctx.registerService(HIERARCHY_SCOPE_RESOLVER_SERVICE, theirs);
    if (when === 'at kernel:ready') ctx.hook('kernel:ready', register);
    else register();
    await expect(boot()).resolves.toBeUndefined();
    expect(registry.get(HIERARCHY_SCOPE_RESOLVER_SERVICE)).toBe(theirs);
    expect(hierarchy.resolverInUse()).toBe(theirs);
  });

  it('a distribution’s own, registered as a factory: nobody answers for it before it is built, then it does', async () => {
    const theirs = distribution();
    const { ctx, registry, logger, boot } = fakeContext({}, { [HIERARCHY_SCOPE_RESOLVER_SERVICE]: async () => theirs });
    const hierarchy = installHierarchy(ctx, fakeEngine().engine);
    expect(hierarchy.resolverInUse()).toBeNull();
    await boot();
    expect(registry.get(HIERARCHY_SCOPE_RESOLVER_SERVICE)).toBe(theirs);
    expect(hierarchy.resolverInUse()).toBe(theirs);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a factory that cannot be built is said, and the platform’s own does not take its place', async () => {
    const { ctx, registry, logger, boot } = fakeContext({}, {
      [HIERARCHY_SCOPE_RESOLVER_SERVICE]: async () => { throw new Error('no directory'); },
    });
    const hierarchy = installHierarchy(ctx, fakeEngine().engine);
    await expect(boot()).resolves.toBeUndefined();
    expect(registry.has(HIERARCHY_SCOPE_RESOLVER_SERVICE)).toBe(false);
    expect(hierarchy.resolverInUse()).toBeNull();
    expect(said(logger.error)).toContain('could not be built (no directory)');
  });

  it('after the boot the name is taken: a second registration is refused out loud, and replaceService puts another in its place', async () => {
    const theirs = distribution();
    const { ctx, boot } = fakeContext();
    const hierarchy = installHierarchy(ctx, fakeEngine().engine);
    await boot();
    expect(() => ctx.registerService(HIERARCHY_SCOPE_RESOLVER_SERVICE, theirs)).toThrow('already registered');
    ctx.replaceService(HIERARCHY_SCOPE_RESOLVER_SERVICE, theirs);
    expect(hierarchy.resolverInUse()).toBe(theirs);
  });
});

describe('a write to an object that shapes the hierarchy drops the cached owner sets', () => {
  async function warm() {
    const fake = fakeEngine();
    const resolver = installHierarchy(fakeContext().ctx, fake.engine).resolverInUse() as HierarchyScopeResolver;
    // A context the resolver RESOLVES: a walled one without an organization
    // returns before the cache and would warm nothing.
    await resolver.resolveOwnerIds(walledProducerContext('alice', 'org_main'), 'unit');
    await resolver.resolveOwnerIds(
      { ...walledProducerContext('alice', 'org_main'), depthLegs: [{ scope: 'own_and_reports' }, { scope: 'unit', units: null }] },
      'unit',
    );
    expect(resolver.cacheStats()!.size).toBe(2);
    return { resolver, write: fake.write };
  }

  it.each(['sys_business_unit', 'sys_business_unit_member', 'sys_user_position', 'sys_user', 'sys_member'])('%s', async (object) => {
    for (const operation of ['insert', 'update', 'delete']) {
      const { resolver, write } = await warm();
      await write(object, operation);
      expect(resolver.cacheStats()!.size, operation).toBe(0);
    }
  });

  it('CONTROL: a write to another object, or a read of one of these, drops nothing', async () => {
    const { resolver, write } = await warm();
    await write('crm_account', 'update');
    await write('sys_user', 'find');
    expect(resolver.cacheStats()!.size).toBe(2);
  });

  it('an engine without the seam is said, for the cache and for the manager gate', () => {
    const { ctx, logger } = fakeContext();
    installHierarchy(ctx, { find: async () => [] });
    expect(said(logger.warn)).toContain('hierarchy cache relies on its TTL only');
    expect(said(logger.warn)).toContain('manager_id is NOT refused at write time');
  });
});

describe('the resolver’s own notices reach the kernel logger', () => {
  it('a wall without an organization: the caller alone, and one line that says why', async () => {
    const { ctx, logger } = fakeContext();
    const resolver = installHierarchy(ctx, fakeEngine().engine).resolverInUse()!;
    expect(await resolver.resolveOwnerIds(walledMissingOrgContext('alice', 'org_main'), 'unit')).toEqual(['alice']);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(said(logger.warn)).toContain("hierarchy scope 'unit' FAILED CLOSED for user alice");
  });

  it('a leg that cannot be read: one line per boot', async () => {
    const { ctx, logger } = fakeContext();
    const resolver = installHierarchy(ctx, fakeEngine().engine).resolverInUse()!;
    for (const user of ['alice', 'bob']) {
      const context = { ...walledProducerContext(user, 'org_main'), depthLegs: [{ scope: 'galaxy' }] } as unknown as HierarchyScopeContext;
      expect(await resolver.resolveOwnerIds(context, 'unit')).toEqual([user]);
    }
    expect(logger.warn.mock.calls).toEqual([[unreadDepthLegNotice({ what: 'the scope "galaxy"' })]]);
  });

  it('a read that fails: one line per boot', async () => {
    const { ctx, logger } = fakeContext();
    const resolver = installHierarchy(ctx, { find: async () => { throw new Error('store down'); }, registerMiddleware() {} }).resolverInUse()!;
    for (const user of ['alice', 'bob']) expect(await resolver.resolveOwnerIds(walledProducerContext(user, 'org_main'), 'unit')).toEqual([user]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(said(logger.warn)).toContain('could not be read (store down)');
  });
});

describe('guard: a manager link may not cross an organization', () => {
  const rows = {
    sys_member: [
      { user_id: 'amgr', organization_id: 'org_main' },
      { user_id: 'arep', organization_id: 'org_main' },
      { user_id: 'brep', organization_id: 'org_rival' },
    ],
  };

  it.each([['the platform’s resolver', {}], ['a distribution’s', { [HIERARCHY_SCOPE_RESOLVER_SERVICE]: distribution() }]])(
    'refused at the engine seam, whoever’s resolver answers: %s', async (_whose, services) => {
      const { engine, write } = fakeEngine(rows);
      const { ctx, logger } = fakeContext(services);
      installHierarchy(ctx, engine);
      await expect(write('sys_user', 'update', { data: { id: 'brep', manager_id: 'amgr' } }))
        .rejects.toMatchObject({ code: 'INVALID_REFERENCE', status: 400, reason: 'cross-organization-manager' });
      expect(said(logger.warn)).toContain('user brep [orgs: org_rival] -> manager amgr [orgs: org_main]');
    });

  it('CONTROL: the same write inside one organization goes through', async () => {
    const { engine, write } = fakeEngine(rows);
    installHierarchy(fakeContext().ctx, engine);
    await expect(write('sys_user', 'update', { data: { id: 'arep', manager_id: 'amgr' } })).resolves.toBeUndefined();
  });
});

describe('guard: a private object with a depth carries organization_id', () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const metadata = (object: Record<string, unknown>) => ({
    listObjects: async () => [{ name: 'deal', sharingModel: 'private', fields: { name: {} }, ...object }],
    list: async () => [{ name: 'sales', objects: { deal: { readScope: 'unit' } } }],
  });

  it('a finding is an error in the log, and the boot goes on', async () => {
    const { ctx, logger, boot } = fakeContext({ metadata: metadata({ external: true }) });
    installHierarchy(ctx, fakeEngine().engine);
    await boot();
    expect(said(logger.error)).toContain('object "deal"');
  });

  it('strict: a finding refuses the boot', async () => {
    vi.stubEnv('OS_SECURITY_STRICT_TENANT_GATE', '1');
    const { ctx, boot } = fakeContext({ metadata: metadata({ external: true }) });
    installHierarchy(ctx, fakeEngine().engine);
    await expect(boot()).rejects.toThrow('NOT tenant-scoped');
  });

  it('strict: a permission set only the security catalog holds is judged, on an object only the engine holds', async () => {
    vi.stubEnv('OS_SECURITY_STRICT_TENANT_GATE', '1');
    const deal = { name: 'deal', sharingModel: 'private', external: { remoteName: 'deals' }, fields: { name: {} } };
    const { ctx, boot } = fakeContext({ metadata: { list: async () => [] } });
    const engine = { ...fakeEngine().engine, registry: { getAllObjects: () => [deal] } };
    bindSecurityCatalogReader(engine, {
      list: async () => [{ name: 'sales', definition: { objects: { deal: { readScope: 'unit' } } } }],
    } as never);
    installHierarchy(ctx, engine);
    await expect(boot()).rejects.toThrow('permission set "sales" grants readScope \'unit\' on private object "deal"');
  });

  it('strict: what another plugin registers at kernel:ready is judged', async () => {
    vi.stubEnv('OS_SECURITY_STRICT_TENANT_GATE', '1');
    const { ctx, registry, boot } = fakeContext();
    installHierarchy(ctx, fakeEngine().engine);
    ctx.hook('kernel:ready', () => { registry.set('metadata', metadata({ external: true })); });
    await expect(boot()).rejects.toThrow('NOT tenant-scoped');
  });

  it('strict: a deployment whose permission sets cannot be read does not start', async () => {
    vi.stubEnv('OS_SECURITY_STRICT_TENANT_GATE', '1');
    const { ctx, boot } = fakeContext({ metadata: { listObjects: async () => [], list: async () => { throw new Error('store down'); } } });
    installHierarchy(ctx, fakeEngine().engine);
    await expect(boot()).rejects.toThrow('could not be read');
  });

  it('not strict: the same deployment starts, with a warning that the gate did not run', async () => {
    const { ctx, logger, boot } = fakeContext({ metadata: { listObjects: async () => [], list: async () => { throw new Error('store down'); } } });
    installHierarchy(ctx, fakeEngine().engine);
    await boot();
    expect(said(logger.warn)).toContain('tenant-scope gate did not run');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('CONTROL: an object the engine manages has the column, and nothing is said', async () => {
    vi.stubEnv('OS_SECURITY_STRICT_TENANT_GATE', '1');
    const { ctx, logger, boot } = fakeContext({ metadata: metadata({}) });
    installHierarchy(ctx, fakeEngine().engine);
    await boot();
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe('guard: the links that cross already are named at boot', () => {
  const rows = (brepOrg: string) => ({
    sys_user: [{ id: 'amgr', manager_id: null }, { id: 'brep', manager_id: 'amgr' }],
    sys_member: [{ user_id: 'amgr', organization_id: 'org_main' }, { user_id: 'brep', organization_id: brepOrg }],
  });

  it('one report, with what each reader of the link does, and one scan', async () => {
    const { engine, reads } = fakeEngine(rows('org_rival'));
    const { ctx, logger, boot } = fakeContext();
    installHierarchy(ctx, engine);
    await boot();
    expect(said(logger.warn)).toContain('DATA INTEGRITY');
    expect(said(logger.warn)).toContain('report brep');
    expect(reads.filter((object) => object === 'sys_user')).toHaveLength(1);
  });

  it('CONTROL: the same boot with the link inside one organization says nothing', async () => {
    const { ctx, logger, boot } = fakeContext({ metadata: { listObjects: async () => [], list: async () => [] } });
    installHierarchy(ctx, fakeEngine(rows('org_main')).engine);
    await boot();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('the line of the first boot on which the depths apply', () => {
  const metadata = { list: async (type: string) => (type === 'permission' ? [{ name: 'sales_lead', objects: { deal: { allowRead: true, readScope: 'unit' } } }] : []) };

  it('is said after the boot, for the permission sets of the deployment', async () => {
    const { ctx, logger, boot } = fakeContext({ metadata });
    installHierarchy(ctx, fakeEngine().engine);
    await boot();
    await vi.waitFor(() => expect(said(logger.warn)).toContain("now reach what the depth declares: 'sales_lead' (deal)"));
  });

  it('is not said where a distribution’s resolver answers', async () => {
    const { ctx, logger, boot } = fakeContext({ metadata, [HIERARCHY_SCOPE_RESOLVER_SERVICE]: distribution() });
    installHierarchy(ctx, fakeEngine().engine);
    await boot();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(said(logger.warn)).not.toContain('apply on this deployment from now on');
  });
});

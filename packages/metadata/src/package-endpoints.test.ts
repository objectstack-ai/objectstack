// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The endpoint matcher's second source: the package registry.
 *
 * `installed-app-endpoints.dogfood.test.ts` drives the same rules through the
 * real registry and the real install doors. What is pinned here is what HTTP
 * cannot show: how often a store is read and the index is rebuilt, what a
 * request sees while the registry moves, and which line the log says once.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '@objectstack/spec/contracts';
// `MetadataPlugin` imports this inside a function; loading it here keeps that load out of a case's time limit.
import '@objectstack/metadata-fs';
import { EndpointMatcher, endpointIndexKey } from './endpoint-matcher.js';
import { endpointPackageRegistryOf, handOverEndpointPackageRegistry, type EndpointPackageRegistry } from './package-endpoints.js';
import { MetadataManager } from './metadata-manager.js';
import { MemoryLoader } from './loaders/memory-loader.js';
import { MetadataPlugin } from './plugin.js';

const ARMED = { enabled: true, windowMs: 60_000, maxRequests: 100 };

const endpoint = (name: string, path: string, over: Record<string, unknown> = {}) => ({
  name,
  path: `/api/v1/apps/${path}`,
  method: 'GET',
  type: 'object_operation',
  objectParams: { object: `${path.split('/')[0]}_item`, operation: 'find' },
  ...over,
});

type Record_ = { manifest: Record<string, unknown>; source: string; enabled: boolean };

/** The registry's contract as the index reads it: records, the disable verdict, a counter every write moves. */
class FakeRegistry implements EndpointPackageRegistry {
  revision = 0;
  listed = 0;
  readonly records = new Map<string, Record_>();
  install(id: string, source: string, body: Record<string, unknown> = {}): this {
    this.records.set(id, { manifest: { id, namespace: id, ...body }, source, enabled: this.records.get(id)?.enabled ?? true });
    this.revision++;
    return this;
  }
  setEnabled(id: string, enabled: boolean): void {
    this.records.get(id)!.enabled = enabled;
    this.revision++;
  }
  uninstall(id: string): void {
    this.records.delete(id);
    this.revision++;
  }
  /** Any write that touches no endpoint: an object saved, a view registered. */
  otherWrite(): void { this.revision++; }
  getAllPackages() {
    this.listed++;
    return [...this.records.values()];
  }
  isPackageDisabled(id?: string): boolean {
    return id !== undefined && this.records.get(id)?.enabled === false;
  }
}

let registry: FakeRegistry;
let stored: unknown[];
let reads: number;
let error: ReturnType<typeof vi.fn>;
let matcher: EndpointMatcher;

const get = async (path: string, method = 'GET') =>
  (await matcher.match({ method, path: `/api/v1/apps/${path}` }))?.endpoint;
const said = () => error.mock.calls.map((call) => String(call[0]));
/** The lines naming every one of `words`. */
const lines = (...words: string[]) => said().filter((line) => words.every((word) => line.includes(word)));

beforeEach(() => {
  registry = new FakeRegistry();
  stored = [];
  reads = 0;
  error = vi.fn();
  matcher = new EndpointMatcher({
    listApiItems: async () => { reads++; return stored; },
    packageRegistry: () => registry,
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error } as unknown as Logger,
  });
});

describe('what an installed package declares is matched while it is installed', () => {
  const items = endpoint('gamma_items', 'gamma/items');

  it('install, upgrade (drop, add, move), uninstall: each is seen by the next match', async () => {
    expect(await get('gamma/items')).toBeUndefined();

    registry.install('gamma', 'marketplace', { apis: [items, endpoint('gamma_old', 'gamma/old')] });
    expect((await get('gamma/items'))?.name).toBe('gamma_items');
    // The parsed object, defaults materialized, as for a stored item.
    expect((await get('gamma/items'))?.authRequired).toBe(true);

    registry.install('gamma', 'marketplace', {
      apis: [endpoint('gamma_items', 'gamma/moved'), endpoint('gamma_new', 'gamma/new')],
    });
    expect(await get('gamma/items')).toBeUndefined();
    expect(await get('gamma/old')).toBeUndefined();
    expect((await get('gamma/moved'))?.name).toBe('gamma_items');
    expect((await get('gamma/new'))?.name).toBe('gamma_new');

    registry.uninstall('gamma');
    expect(await get('gamma/moved')).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('an authored package ships no body, so nothing its record says is served', async () => {
    registry.install('gamma', 'authored', { apis: [items] });
    expect(await get('gamma/items')).toBeUndefined();
  });

  it('a kernel without a package registry matches the stored items as before', async () => {
    stored = [endpoint('beta_items', 'beta/items')];
    const alone = new EndpointMatcher({
      listApiItems: async () => stored,
      packageRegistry: () => undefined,
      logger: { error } as unknown as Logger,
    });
    const query = { method: 'GET', path: '/api/v1/apps/beta/items' };
    expect((await alone.match(query))?.endpoint.name).toBe('beta_items');
    expect(await alone.match({ ...query, path: '/api/v1/apps/beta/none' })).toBeUndefined();
  });

  it('a registry that appears after the first match is read by the next one', async () => {
    let late: FakeRegistry | undefined;
    const lateMatcher = new EndpointMatcher({
      listApiItems: async () => { reads++; return stored; },
      packageRegistry: () => late,
      logger: { error } as unknown as Logger,
    });
    const query = { method: 'GET', path: '/api/v1/apps/gamma/items' };
    expect(await lateMatcher.match(query)).toBeUndefined();
    late = registry.install('gamma', 'marketplace', { apis: [items] });
    expect((await lateMatcher.match(query))?.endpoint.name).toBe('gamma_items');
    expect(reads).toBe(1);
  });
});

describe('the cost: one number compared, no store read', () => {
  it('counts store reads and rebuilds over misses, a package change, an unrelated change and an invalidation', async () => {
    registry.install('gamma', 'marketplace', { apis: [endpoint('gamma_items', 'gamma/items')] });
    for (let i = 0; i < 50; i++) await get(`gamma/none-${i}`);
    expect({ reads, rebuilds: registry.listed }).toEqual({ reads: 1, rebuilds: 1 });

    registry.install('delta', 'marketplace', { apis: [endpoint('delta_items', 'delta/items')] });
    for (let i = 0; i < 50; i++) await get(`gamma/none-${i}`);
    expect({ reads, rebuilds: registry.listed }).toEqual({ reads: 1, rebuilds: 2 });

    registry.otherWrite();
    await get('gamma/items');
    await get('gamma/items');
    expect({ reads, rebuilds: registry.listed }).toEqual({ reads: 1, rebuilds: 3 });

    matcher.invalidate();
    await get('gamma/items');
    expect({ reads, rebuilds: registry.listed }).toEqual({ reads: 2, rebuilds: 4 });
  });

  it('concurrent first requests share one read and one build', async () => {
    registry.install('gamma', 'marketplace', { apis: [endpoint('gamma_items', 'gamma/items')] });
    const answers = await Promise.all([get('gamma/items'), get('gamma/none'), get('gamma/items')]);
    expect(answers.map((a) => a?.name)).toEqual(['gamma_items', undefined, 'gamma_items']);
    expect({ reads, rebuilds: registry.listed }).toEqual({ reads: 1, rebuilds: 1 });
  });

  it('a finding that still holds is said once, and said again when it comes back', async () => {
    const bad = endpoint('gamma_bad', 'elsewhere/x');
    registry.install('gamma', 'marketplace', { apis: [bad] });
    for (let i = 0; i < 5; i++) { registry.otherWrite(); await get('gamma/none'); }
    expect(lines('gamma_bad')).toHaveLength(1);

    registry.uninstall('gamma');
    await get('gamma/none');
    registry.install('gamma', 'marketplace', { apis: [bad] });
    await get('gamma/none');
    expect(lines('gamma_bad')).toHaveLength(2);
  });
});

describe('a read that fails is an error, never a miss', () => {
  it('the store: rejects while it is down, and serves both halves once it is back', async () => {
    registry.install('gamma', 'marketplace', { apis: [endpoint('gamma_items', 'gamma/items')] });
    let healthy = false;
    const flaky = new EndpointMatcher({
      listApiItems: async () => { if (!healthy) throw new Error('store down'); return stored; },
      packageRegistry: () => registry,
      logger: { error } as unknown as Logger,
    });
    const query = { method: 'GET', path: '/api/v1/apps/gamma/items' };
    // Even for a route only the registry declares: a half index is no index.
    await expect(flaky.match(query)).rejects.toThrow('store down');
    healthy = true;
    expect((await flaky.match(query))?.endpoint.name).toBe('gamma_items');
  });

  it('the registry: a refused read rejects rather than answering from the stored half', async () => {
    stored = [endpoint('beta_items', 'beta/items')];
    registry.getAllPackages = () => { throw new Error('registry refused'); };
    await expect(get('gamma/items')).rejects.toThrow('registry refused');
  });

  it('a change that lands while a request reads the store is in that request\'s index', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow = new EndpointMatcher({
      listApiItems: async () => { await gate; return [endpoint('beta_items', 'beta/items')]; },
      packageRegistry: () => registry,
      logger: { error } as unknown as Logger,
    });
    const first = slow.match({ method: 'GET', path: '/api/v1/apps/gamma/items' });
    const second = slow.match({ method: 'GET', path: '/api/v1/apps/beta/items' });
    registry.install('gamma', 'marketplace', { apis: [endpoint('gamma_items', 'gamma/items')] });
    release();
    expect((await first)?.endpoint.name).toBe('gamma_items');
    expect((await second)?.endpoint.name).toBe('beta_items');
  });
});

describe('a disabled package is left out, wherever its items are held', () => {
  it('a booted module\'s stored item, and the same package\'s registry copy', async () => {
    const item = endpoint('beta_items', 'beta/items');
    stored = [{ ...item, _packageId: 'beta' }];
    registry.install('beta', 'code', { apis: [item] });
    expect((await get('beta/items'))?.name).toBe('beta_items');
    registry.setEnabled('beta', false);
    expect(await get('beta/items')).toBeUndefined();
    registry.setEnabled('beta', true);
    expect((await get('beta/items'))?.name).toBe('beta_items');
    expect({ reads, errors: error.mock.calls.length }).toEqual({ reads: 1, errors: 0 });
  });

  it('through the manager: a package-less row that customizes the package\'s item goes with the package', async () => {
    const manager = new MetadataManager({ formats: ['json'], loaders: [new MemoryLoader()] });
    handOverEndpointPackageRegistry(manager, () => registry);
    registry.install('beta', 'code');
    // The holder of the name, and the package-less row that fills its slot first.
    manager.registerInMemory('api', 'beta_items', { ...endpoint('beta_items', 'beta/items'), summary: 'customized' });
    const loader = new MemoryLoader();
    await loader.save('api', 'beta_items', { ...endpoint('beta_items', 'beta/items'), _packageId: 'beta' });
    manager.registerLoader(loader);

    const query = { method: 'GET', path: '/api/v1/apps/beta/items' };
    expect((await manager.matchEndpoint(query))?.endpoint.summary).toBe('customized');
    registry.setEnabled('beta', false);
    expect(await manager.matchEndpoint(query)).toBeUndefined();
  });
});

describe('an item from the registry is judged by the same rules as at build', () => {
  const systemFlow = { name: 'gamma_flow', type: 'autolaunched', runAs: 'system' };
  const open = { authRequired: false, rateLimit: ARMED, method: 'POST', type: 'flow', objectParams: undefined };

  it.each([
    ['a path outside the package\'s own namespace', 'code', endpoint('bad', 'other/x'), {}],
    ['a path outside the package\'s own namespace', 'marketplace', endpoint('bad', 'other/x'), {}],
    ['no usable declaration', 'marketplace', endpoint('bad', 'gamma/x', { nonsense: 1 }), {}],
    ['two claims on one route', 'marketplace', endpoint('bad', 'gamma/items'), {}],
    ['a flow of its own that may not be reached this way', 'code',
      endpoint('bad', 'gamma/x', { ...open, target: 'gamma_flow' }), { flows: [systemFlow] }],
  ])('%s (%s): that one is left out and named, the rest is served', async (_, source, bad, more) => {
    registry.install('gamma', source, { apis: [endpoint('gamma_items', 'gamma/items'), bad], ...more });
    expect((await get('gamma/items'))?.name).toBe('gamma_items');
    expect(await get(bad.path.slice('/api/v1/apps/'.length), bad.method)).not.toMatchObject({ name: 'bad' });
    expect(error).toHaveBeenCalledTimes(1);
    expect(lines('\'bad\'', '\'gamma\'', '404', 'Reason: ')).toHaveLength(1);
  });

  it('a flow another package ships counts too', async () => {
    registry.install('delta', 'code', { flows: [{ ...systemFlow, name: 'delta_flow' }] });
    registry.install('gamma', 'code', { apis: [endpoint('bad', 'gamma/x', { ...open, target: 'delta_flow' })] });
    expect(await get('gamma/x', 'POST')).toBeUndefined();
    expect(lines('\'bad\'', 'delta_flow')).toHaveLength(1);
  });

  it('a package without a namespace: each of its endpoints is left out and named', async () => {
    registry.install('gamma', 'marketplace', {
      namespace: undefined, apis: [endpoint('one', 'gamma/one'), endpoint('two', 'gamma/two')],
    });
    expect(await get('gamma/one')).toBeUndefined();
    expect([lines('\'one\'').length, lines('\'two\'').length]).toEqual([1, 1]);
  });
});

describe('an endpoint that needs no sign-in', () => {
  const open = endpoint('gamma_open', 'gamma/open', { authRequired: false, rateLimit: ARMED });

<<<<<<< HEAD
  it('of an installed app: served while it is installed, like the app\'s others', async () => {
    registry.install('gamma', 'marketplace', { apis: [open, endpoint('gamma_items', 'gamma/items')] });
    expect((await get('gamma/open'))?.authRequired).toBe(false);
    expect((await get('gamma/items'))?.authRequired).toBe(true);
    registry.uninstall('gamma');
    expect(await get('gamma/open')).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('of an installed app, without the rate limit it must carry: left out and named, the rest served', async () => {
    registry.install('gamma', 'marketplace', { apis: [{ ...open, rateLimit: undefined }, endpoint('gamma_items', 'gamma/items')] });
    expect(await get('gamma/open')).toBeUndefined();
    expect((await get('gamma/items'))?.name).toBe('gamma_items');
    expect(lines('gamma_open', '\'gamma\'', 'rateLimit')).toHaveLength(1);
  });

  it('of an installed app: it takes no route from what the server booted with', async () => {
    registry.install('addon', 'marketplace', { namespace: 'gamma', apis: [{ ...open, name: 'aaa' }] });
    registry.install('gamma', 'code', { apis: [endpoint('zzz', 'gamma/open')] });
    expect(await get('gamma/open')).toMatchObject({ name: 'zzz', authRequired: true });
=======
  it('of an installed app: not served, named once with its package, the rest served', async () => {
    registry.install('gamma', 'marketplace', { apis: [open, endpoint('gamma_items', 'gamma/items')] });
    expect(await get('gamma/open')).toBeUndefined();
    expect((await get('gamma/items'))?.name).toBe('gamma_items');
    expect(lines('gamma_open', '\'gamma\'', 'needs no sign-in')).toHaveLength(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('of an installed app: it takes no route from the one that is served', async () => {
    registry.install('gamma', 'marketplace', { apis: [{ ...open, name: 'aaa' }] });
    registry.install('gamma2', 'marketplace', { namespace: 'gamma', apis: [endpoint('zzz', 'gamma/open')] });
    expect((await get('gamma/open'))?.name).toBe('zzz');
>>>>>>> refs/tmp/main415b
  });

  it('of what the server booted with: served, held by either half', async () => {
    registry.install('gamma', 'code', { apis: [open] });
    // A marketplace package the boot artifact carries is held by the metadata service.
    registry.install('beta', 'marketplace');
    stored = [{ ...endpoint('beta_open', 'beta/open', { authRequired: false, rateLimit: ARMED }), _packageId: 'beta' }];
    expect((await get('gamma/open'))?.authRequired).toBe(false);
    expect((await get('beta/open'))?.authRequired).toBe(false);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('two claims on one route', () => {
  const claim = (name: string) => endpoint(name, 'beta/items');

  it.each([['aaa', 'bbb'], ['bbb', 'aaa']])(
    'the package the server booted with (%s) keeps it against an installed one (%s), whatever the names',
    async (booted, installed) => {
      // Installed first, so the order of registration is not what decides.
      registry.install('addon', 'marketplace', { namespace: 'beta', apis: [claim(installed)] });
      registry.install('beta', 'code', { apis: [claim(booted)] });
      expect((await get('beta/items'))?.name).toBe(booted);
      expect(lines(endpointIndexKey('GET', claim('x').path), `'${booted}' KEEPS`, `'${installed}' is IGNORED`, 'addon'))
        .toHaveLength(1);

      // The same answer when the metadata service holds the booted item.
      stored = [{ ...claim(booted), _packageId: 'beta' }];
      matcher.invalidate();
      expect((await get('beta/items'))?.name).toBe(booted);
    },
  );

  it('two installed ones: the first name keeps it, as between two booted ones', async () => {
    registry.install('one', 'marketplace', { namespace: 'beta', apis: [claim('bbb')] });
    registry.install('two', 'marketplace', { namespace: 'beta', apis: [claim('aaa')] });
    expect((await get('beta/items'))?.name).toBe('aaa');
    stored = [{ ...claim('ddd'), _packageId: 'd' }, { ...claim('ccc'), _packageId: 'c' }];
    matcher.invalidate();
    expect((await get('beta/items'))?.name).toBe('ccc');
    expect(lines('\'ccc\' KEEPS', '\'ddd\' is IGNORED')).toHaveLength(1);
  });

  it('a disabled booted package claims nothing, so the installed one serves until it is enabled', async () => {
    registry.install('beta', 'code', { apis: [claim('bbb')] });
    registry.install('addon', 'marketplace', { namespace: 'beta', apis: [claim('aaa')] });
    registry.setEnabled('beta', false);
    expect((await get('beta/items'))?.name).toBe('aaa');
    registry.setEnabled('beta', true);
    expect((await get('beta/items'))?.name).toBe('bbb');
  });

  it('one item held by both halves is one item, stamped or not', async () => {
    registry.install('beta', 'code', { apis: [claim('beta_items')] });
    for (const item of [{ ...claim('beta_items'), _packageId: 'beta' }, claim('beta_items')]) {
      stored = [{ ...item, summary: 'stored' }];
      matcher.invalidate();
      expect((await get('beta/items'))?.summary).toBe('stored');
    }
    expect(error).not.toHaveBeenCalled();
  });

  it('a path that spells a parameter is a literal like any other: it neither matches nor contests a sibling', async () => {
    registry.install('beta', 'code', { apis: [endpoint('beta_literal', 'beta/items/42')] });
    registry.install('addon', 'marketplace', {
      namespace: 'beta', apis: [endpoint('a_param', 'beta/items/:id'), endpoint('b_param', 'beta/items/{id}')],
    });
    expect((await get('beta/items/42'))?.name).toBe('beta_literal');
    expect(await get('beta/items/43')).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('the hand-over', () => {
  it('reads an engine\'s registry only when it answers the three questions', () => {
    expect(endpointPackageRegistryOf({ registry })).toBe(registry);
    for (const engine of [undefined, null, {}, { registry: {} }, { registry: { ...registry, getAllPackages: undefined } }]) {
      expect(endpointPackageRegistryOf(engine)).toBeUndefined();
    }
  });

  it('MetadataPlugin resolves the engine per match, and a kernel without one is no failure', async () => {
    const services = new Map<string, unknown>();
    const plugin = new MetadataPlugin({ registerSystemObjects: false });
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error };
    await plugin.init({
      logger: log,
      registerService: (name: string, service: unknown) => { services.set(name, service); },
      getService: (name: string) => {
        if (!services.has(name)) throw new Error(`Service '${name}' not found`);
        return services.get(name);
      },
    } as never);
    const manager = services.get('metadata') as MetadataManager;
    const query = { method: 'GET', path: '/api/v1/apps/gamma/items' };
    expect(await manager.matchEndpoint(query)).toBeUndefined();
    services.set('objectql', { registry: registry.install('gamma', 'marketplace', { apis: [endpoint('gamma_items', 'gamma/items')] }) });
    expect((await manager.matchEndpoint(query))?.endpoint.name).toBe('gamma_items');
    await plugin.destroy();
  });
});

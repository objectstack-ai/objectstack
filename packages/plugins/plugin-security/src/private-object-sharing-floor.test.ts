// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A kernel that serves an object with a private sharing model boots only with
 * an enforcing record-sharing service (`private-object-sharing-floor.ts`).
 *
 * Real kernels, real ObjectQL, a real in-memory SQLite driver, the real
 * SecurityPlugin and, where mounted, the real SharingServicePlugin. Each boot
 * differs from its control in the one input under test:
 *
 *  - a private object with no sharing service is refused, naming the object;
 *    the same kernel with the sharing service mounted boots;
 *  - the served-capability rule under `--preset minimal` mounts no `sharing`
 *    unless `requires` lists it: a private object there is refused, and listing
 *    `sharing` boots it; the default preset mounts it unlisted;
 *  - the judgement is per kernel: a host kernel with no sharing service and no
 *    private object of its own boots beside environment kernels that carry
 *    both, and an environment kernel without one is refused even while another
 *    kernel in the same process has it;
 *  - objects whose effective model is not private, or that carry no owner
 *    column, do not require the service, and that reading agrees with
 *    plugin-sharing's own (`effectiveSharingModel` over the owner column);
 *  - the refusal holds on a LiteKernel as on an ObjectKernel;
 *  - a registry the floor cannot read refuses the boot rather than reading as
 *    "no private objects".
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  CAPABILITY_PROVIDERS,
  LiteKernel,
  ObjectKernel,
  resolveServedCapabilities,
  type Plugin,
  type PluginContext,
} from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin, effectiveSharingModel } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SecurityPlugin } from './security-plugin.js';
import { PrivateObjectsWithoutSharingError, SharingFloorRegistryUnreadableError } from './index.js';
import {
  isEnforcingSharingService,
  isSharingScopedPrivateObject,
  refusePrivateObjectsWithoutSharing,
} from './private-object-sharing-floor.js';

const OWNER = { type: 'lookup', reference: 'sys_user', label: 'Owner' } as const;

/** A custom object that declares a private sharing model over its owner column. */
const PRIVATE_OBJECT = {
  name: 'floor_deal',
  label: 'Deal',
  sharingModel: 'private',
  fields: { title: { type: 'text', label: 'Title' }, owner_id: OWNER },
};

/** The same shape with an org-wide readable model. */
const PUBLIC_OBJECT = {
  name: 'floor_note',
  label: 'Note',
  sharingModel: 'public_read_write',
  fields: { title: { type: 'text', label: 'Title' }, owner_id: OWNER },
};

/** Publishes an in-memory SQLite driver the way a datasource plugin does. */
function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

/** Registers the identity objects SecurityPlugin reads, plus `objects`, under a test package id. */
function objectsPlugin(objects: unknown[]): Plugin {
  return {
    name: 'test.sharing-floor.objects',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      const manifest = ctx.getService<{ register(m: unknown): unknown }>('manifest');
      manifest.register({
        id: 'test.sharing-floor.identity',
        namespace: 'sys',
        version: '1.0.0',
        type: 'plugin',
        name: 'Identity stand-in',
        objects: [SysUser, SysMember, SysOrganization],
      });
      if (objects.length > 0) {
        manifest.register({
          id: 'test.sharing-floor.app',
          namespace: 'floor',
          version: '1.0.0',
          type: 'app',
          name: 'Floor app',
          objects,
        });
      }
    },
  };
}

/** Stands in for a multi-environment host's kernel resolver: a service, nothing more. */
function kernelResolverPlugin(): Plugin {
  return {
    name: 'test.sharing-floor.kernel-resolver',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService('kernel-resolver', { resolve: async () => null });
    },
  };
}

const kernels: Array<ObjectKernel | LiteKernel> = [];

afterEach(async () => {
  for (const k of kernels.splice(0)) {
    try {
      await k.shutdown();
    } catch {
      /* a refused boot leaves the kernel stopped */
    }
  }
});

/** Boots one kernel; resolves to the boot's error, or `undefined` when it booted. */
async function boot(opts: { objects: unknown[]; extra?: Plugin[] }): Promise<{ kernel: ObjectKernel; err: unknown }> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  kernels.push(kernel);
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(objectsPlugin(opts.objects));
  for (const p of opts.extra ?? []) await kernel.use(p);
  await kernel.use(new SecurityPlugin());
  try {
    await kernel.bootstrap();
    return { kernel, err: undefined };
  } catch (err) {
    return { kernel, err };
  }
}

/**
 * The providers a served boot mounts for `requires` under `preset`, through the
 * same two answers `os serve` reads: which tokens (`resolveServedCapabilities`)
 * and which provider each names (`CAPABILITY_PROVIDERS`). Only the `sharing`
 * row is constructed: it is the one under test, and the rest of the slate is
 * not composed on this kernel.
 */
async function servedSharingProviders(requires: string[], preset: string): Promise<Plugin[]> {
  const { tokens } = resolveServedCapabilities(requires, { preset });
  if (!tokens.includes('sharing')) return [];
  const row = CAPABILITY_PROVIDERS.sharing!;
  const mod = (await import(/* @vite-ignore */ row.pkg)) as Record<string, new (opts?: unknown) => Plugin>;
  return [new mod[row.export]!({ registerShareLinkRoutes: false })];
}

describe('a kernel serving a private object boots only with an enforcing sharing service', () => {
  it('refuses a kernel with a private object and no sharing service, naming the object', async () => {
    const { kernel, err } = await boot({ objects: [PRIVATE_OBJECT] });

    expect(err).toBeInstanceOf(PrivateObjectsWithoutSharingError);
    expect((err as PrivateObjectsWithoutSharingError).privateObjects).toEqual(['floor_deal']);
    expect((err as Error).message).toContain('floor_deal');
    expect((err as Error).message).toContain('@objectstack/plugin-sharing');
    expect(kernel.getState()).toBe('stopped');
  });

  it('control: the same kernel with the sharing service mounted boots', async () => {
    const { kernel, err } = await boot({
      objects: [PRIVATE_OBJECT],
      extra: [new SharingServicePlugin({ registerShareLinkRoutes: false })],
    });

    expect(err).toBeUndefined();
    expect(kernel.getState()).toBe('running');
    expect(isEnforcingSharingService(kernel.getService('sharing'))).toBe(true);
  });

  it('control: a kernel whose objects are not private boots without it', async () => {
    const { kernel, err } = await boot({ objects: [PUBLIC_OBJECT] });

    expect(err).toBeUndefined();
    expect(kernel.getState()).toBe('running');
  });
});

describe('--preset minimal: a private object needs `sharing` in requires', () => {
  it('refuses under minimal when requires does not list sharing', async () => {
    const extra = await servedSharingProviders(['auth'], 'minimal');
    expect(extra).toEqual([]);
    const { err } = await boot({ objects: [PRIVATE_OBJECT], extra });

    expect(err).toBeInstanceOf(PrivateObjectsWithoutSharingError);
    expect((err as PrivateObjectsWithoutSharingError).privateObjects).toEqual(['floor_deal']);
  });

  it('control: under minimal, listing sharing in requires boots', async () => {
    const extra = await servedSharingProviders(['auth', 'sharing'], 'minimal');
    expect(extra).toHaveLength(1);
    const { kernel, err } = await boot({ objects: [PRIVATE_OBJECT], extra });

    expect(err).toBeUndefined();
    expect(kernel.getState()).toBe('running');
  });

  it('control: the default preset mounts sharing unlisted and boots', async () => {
    const extra = await servedSharingProviders(['auth'], 'default');
    expect(extra).toHaveLength(1);
    const { err } = await boot({ objects: [PRIVATE_OBJECT], extra });

    expect(err).toBeUndefined();
  });
});

describe('the judgement is per serving kernel', () => {
  it('a host kernel without sharing boots beside environment kernels that carry it', async () => {
    const host = await boot({ objects: [], extra: [kernelResolverPlugin()] });
    const envA = await boot({
      objects: [PRIVATE_OBJECT],
      extra: [new SharingServicePlugin({ registerShareLinkRoutes: false })],
    });
    const envB = await boot({
      objects: [PRIVATE_OBJECT],
      extra: [new SharingServicePlugin({ registerShareLinkRoutes: false })],
    });

    expect(host.err).toBeUndefined();
    expect(host.kernel.getState()).toBe('running');
    expect(() => host.kernel.getService('sharing')).toThrow();
    expect(envA.err).toBeUndefined();
    expect(envB.err).toBeUndefined();
  });

  it('an environment kernel without sharing is refused while another kernel in the process has it', async () => {
    const withSharing = await boot({
      objects: [PRIVATE_OBJECT],
      extra: [new SharingServicePlugin({ registerShareLinkRoutes: false })],
    });
    const without = await boot({ objects: [PRIVATE_OBJECT] });

    expect(withSharing.err).toBeUndefined();
    expect(without.err).toBeInstanceOf(PrivateObjectsWithoutSharingError);
  });
});

describe('which objects require the sharing service', () => {
  const owner = { owner_id: OWNER };

  it('private by declaration, by an unrecognised value, or by the custom-object default', () => {
    expect(isSharingScopedPrivateObject({ name: 'a', sharingModel: 'private', fields: owner })).toBe(true);
    expect(isSharingScopedPrivateObject({ name: 'a', security: { sharingModel: 'private' }, fields: owner })).toBe(true);
    expect(isSharingScopedPrivateObject({ name: 'a', sharingModel: 'legacy_value', fields: owner })).toBe(true);
    expect(isSharingScopedPrivateObject({ name: 'a', fields: owner })).toBe(true);
    expect(isSharingScopedPrivateObject({ name: 'sys_task', sharingModel: 'private', fields: owner })).toBe(true);
  });

  it('not when the effective model is open, or the object has no owner column', () => {
    for (const sharingModel of ['public_read', 'public_read_write', 'controlled_by_parent']) {
      expect(isSharingScopedPrivateObject({ name: 'a', sharingModel, fields: owner }), sharingModel).toBe(false);
    }
    expect(isSharingScopedPrivateObject({ name: 'sys_thing', fields: owner })).toBe(false);
    expect(isSharingScopedPrivateObject({ name: 'a', isSystem: true, fields: owner })).toBe(false);
    expect(isSharingScopedPrivateObject({ name: 'a', sharingModel: 'private', fields: { title: {} } })).toBe(false);
    expect(isSharingScopedPrivateObject(undefined)).toBe(false);
  });

  it('a sharing service counts only when its middleware is installed', () => {
    expect(isEnforcingSharingService({ byIdWriteGateInstalled: true })).toBe(true);
    expect(isEnforcingSharingService({ byIdWriteGateInstalled: false })).toBe(false);
    expect(isEnforcingSharingService({})).toBe(false);
    expect(isEnforcingSharingService(undefined)).toBe(false);
  });
});

describe('the refusal holds on a LiteKernel', () => {
  async function bootLite(extra: Plugin[]): Promise<{ kernel: LiteKernel; err: unknown }> {
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
    kernels.push(kernel);
    kernel.use(sqliteDriverPlugin());
    kernel.use(new ObjectQLPlugin());
    kernel.use(objectsPlugin([PRIVATE_OBJECT]));
    for (const p of extra) kernel.use(p);
    kernel.use(new SecurityPlugin());
    try {
      await kernel.bootstrap();
      return { kernel, err: undefined };
    } catch (err) {
      return { kernel, err };
    }
  }

  it('refuses a LiteKernel with a private object and no sharing service', async () => {
    const { err } = await bootLite([]);

    expect(err).toBeInstanceOf(PrivateObjectsWithoutSharingError);
    expect((err as PrivateObjectsWithoutSharingError).privateObjects).toEqual(['floor_deal']);
  });

  it('control: the same LiteKernel with the sharing service mounted boots', async () => {
    const { kernel, err } = await bootLite([new SharingServicePlugin({ registerShareLinkRoutes: false })]);

    expect(err).toBeUndefined();
    expect(kernel.getState()).toBe('running');
  });
});

describe('a registry the floor cannot read refuses the boot', () => {
  /** A plugin context whose `objectql` service is `engine`, and no `sharing`. */
  const ctxWith = (engine: unknown) => ({
    getService: (name: string) => {
      if (name === 'objectql') return engine;
      throw new Error(`service not registered: ${name}`);
    },
  }) as never;

  it('an engine with no registry', () => {
    expect(() => refusePrivateObjectsWithoutSharing(ctxWith({}))).toThrow(SharingFloorRegistryUnreadableError);
  });

  it('a registry with no getAllObjects', () => {
    expect(() => refusePrivateObjectsWithoutSharing(ctxWith({ registry: {} }))).toThrow(SharingFloorRegistryUnreadableError);
  });

  it('a getAllObjects that answers no list', () => {
    expect(() => refusePrivateObjectsWithoutSharing(ctxWith({ registry: { getAllObjects: () => undefined } })))
      .toThrow(SharingFloorRegistryUnreadableError);
  });

  it('a registry that throws propagates its own error', () => {
    const own = new Error('registry read failed');
    expect(() => refusePrivateObjectsWithoutSharing(ctxWith({ registry: { getAllObjects: () => { throw own; } } })))
      .toThrow(own);
  });

  it('control: a registry that answers an empty list boots', () => {
    expect(() => refusePrivateObjectsWithoutSharing(ctxWith({ registry: { getAllObjects: () => [] } }))).not.toThrow();
  });
});

describe('the floor reads a private object as plugin-sharing does', () => {
  /** plugin-sharing's reading: the effective model is private and the object carries the owner column. */
  const sharingReads = (schema: any) =>
    effectiveSharingModel(schema) === 'private' && Boolean(schema?.fields && 'owner_id' in schema.fields);

  const owner = { owner_id: OWNER };
  const plain = { title: { type: 'text' } };
  const cases: unknown[] = [];
  for (const sharingModel of [undefined, 'private', 'public_read', 'public_read_write', 'controlled_by_parent', 'legacy_value']) {
    for (const name of ['crm_deal', 'sys_thing']) {
      for (const isSystem of [undefined, true]) {
        for (const fields of [owner, plain]) {
          cases.push({ name, ...(isSystem ? { isSystem } : {}), ...(sharingModel ? { sharingModel } : {}), fields });
          if (sharingModel) cases.push({ name, ...(isSystem ? { isSystem } : {}), security: { sharingModel }, fields });
        }
      }
    }
  }

  it(`agrees on every one of ${cases.length} schemas`, () => {
    const disagreements = cases.filter((schema) => isSharingScopedPrivateObject(schema) !== sharingReads(schema));
    expect(disagreements).toEqual([]);
    expect(cases.some((schema) => sharingReads(schema))).toBe(true);
    expect(cases.some((schema) => !sharingReads(schema))).toBe(true);
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A kernel that composes SecurityPlugin boots only with an enforcing
 * record-sharing service (`sharing-floor.ts`).
 *
 * Real kernels, real ObjectQL, a real in-memory SQLite driver, the real
 * SecurityPlugin and, where mounted, the real SharingServicePlugin. Each boot
 * differs from its control in the one input under test:
 *
 *  - the rule does not read the objects: a kernel with no sharing service is
 *    refused whatever it registers (no application object, an org-readable
 *    object with an owner column, a private one), and the same kernel with
 *    the sharing service mounted boots;
 *  - with the sharing service mounted, rows are scoped for objects the boot
 *    never saw (a private object registered after `bootstrap()`) and for the
 *    external rung (an org-readable object with an owner column);
 *  - the served-capability rule under `--preset minimal` mounts no `sharing`
 *    unless `requires` lists it: that boot is refused, listing `sharing` boots
 *    it, and the default preset mounts it unlisted;
 *  - the judgement is per kernel: a kernel without the sharing service is
 *    refused even while another kernel in the same process has it, and a
 *    multi-environment host's own kernel is judged like any other;
 *  - the refusal holds on a LiteKernel as on an ObjectKernel;
 *  - only an enforcing service counts, and the engine's shape never lets a
 *    kernel without one pass;
 *  - a kernel that composes SecurityPlugin boots only if it dispatches its
 *    boot-phase hooks, whatever its other options;
 *  - an author `bypassObjects` entry never removes row scoping from an object
 *    that has an owner, private or not, registered at boot (the boot is
 *    refused) or later (its rows stay scoped); the platform's own entries and
 *    an entry naming an object with no owner still bypass.
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  CAPABILITY_PROVIDERS,
  LiteKernel,
  ObjectKernel,
  assembleExecutionContext,
  resolveAuthzContext,
  resolveServedCapabilities,
  type Plugin,
  type PluginContext,
} from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { OwnedObjectBypassError } from '@objectstack/plugin-sharing';
import { SecurityWithoutBootPhaseHooksError, SecurityWithoutSharingError } from './index.js';
import { isEnforcingSharingService, refuseSecurityWithoutSharing, refuseWithheldBootPhaseHooks } from './sharing-floor.js';

const OWNER = { type: 'lookup', reference: 'sys_user', label: 'Owner' } as const;

/** A custom object that declares a private sharing model over its owner column. */
const PRIVATE_OBJECT = {
  name: 'floor_deal',
  label: 'Deal',
  sharingModel: 'private',
  fields: { title: { type: 'text', label: 'Title' }, owner_id: OWNER },
};

/** An org-readable object that still carries the owner column. */
const READABLE_OWNED_OBJECT = {
  name: 'floor_note',
  label: 'Note',
  sharingModel: 'public_read',
  fields: { title: { type: 'text', label: 'Title' }, owner_id: OWNER },
};

/** A private object no boot registers: it arrives after `bootstrap()`. */
const LATE_PRIVATE_OBJECT = {
  name: 'floor_late',
  label: 'Late',
  sharingModel: 'private',
  fields: { title: { type: 'text', label: 'Title' }, owner_id: OWNER },
};

/** An org-readable object with an owner column that arrives after `bootstrap()`. */
const LATE_READABLE_OWNED_OBJECT = {
  name: 'floor_late_note',
  label: 'Late note',
  sharingModel: 'public_read',
  fields: { title: { type: 'text', label: 'Title' }, owner_id: OWNER },
};

/** An object with no owner: `ownership: 'none'` keeps the registry from injecting `owner_id`. */
const UNOWNED_OBJECT = {
  name: 'floor_ledger',
  label: 'Ledger',
  ownership: 'none',
  fields: { title: { type: 'text', label: 'Title' } },
};

const ORG = 'org_floor';
const MEMBER_A = 'usr_floor_a';
const MEMBER_B = 'usr_floor_b';
const EXTERNAL = 'usr_floor_ext';
const SYS = { isSystem: true, tenantId: ORG } as const;

/** Every member reads and creates the fixture objects; nothing widens their rows. */
const MEMBER_SET = PermissionSetSchema.parse({
  name: 'floor_member',
  label: 'Floor member',
  objects: Object.fromEntries(
    [PRIVATE_OBJECT, READABLE_OWNED_OBJECT, LATE_PRIVATE_OBJECT, LATE_READABLE_OWNED_OBJECT].map((o) => [
      o.name,
      { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: false },
    ]),
  ),
});

/** An explicit external grant on the org-readable object, with no row predicate. */
const EXTERNAL_SET = PermissionSetSchema.parse({
  name: 'floor_external',
  label: 'Floor external',
  objects: {
    [READABLE_OWNED_OBJECT.name]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    [LATE_READABLE_OWNED_OBJECT.name]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
});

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

const sharing = (options: { bypassObjects?: string[] } = {}) =>
  new SharingServicePlugin({ registerShareLinkRoutes: false, ...options });

const kernels: Array<ObjectKernel | LiteKernel> = [];

afterEach(async () => {
  for (const k of kernels.splice(0)) {
    try {
      await Promise.race([k.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
    } catch {
      /* a refused boot leaves the kernel stopped */
    }
  }
});

/** Boots one kernel; resolves to the boot's error, or `undefined` when it booted. */
async function boot(opts: {
  objects: unknown[];
  extra?: Plugin[];
  bootPhaseHooks?: boolean;
  rollbackOnFailure?: boolean;
}): Promise<{ kernel: ObjectKernel; err: unknown }> {
  const kernel = new ObjectKernel({
    logger: { level: 'silent' },
    gracefulShutdown: false,
    ...(opts.bootPhaseHooks === undefined ? {} : { bootPhaseHooks: opts.bootPhaseHooks }),
    ...(opts.rollbackOnFailure === undefined ? {} : { rollbackOnFailure: opts.rollbackOnFailure }),
  } as never);
  kernels.push(kernel);
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(objectsPlugin(opts.objects));
  for (const p of opts.extra ?? []) await kernel.use(p);
  await kernel.use(
    new SecurityPlugin({ defaultPermissionSets: [MEMBER_SET, EXTERNAL_SET], fallbackPermissionSet: MEMBER_SET.name }),
  );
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

/** Seeds one organization with two members and one external, and answers each one's resolved context. */
async function seedPeople(ql: ObjectQL): Promise<Record<string, any>> {
  await ql.insert('sys_organization', { id: ORG, name: 'Floor', slug: 'floor' }, { context: SYS } as never);
  const roles: Record<string, string> = { [MEMBER_A]: 'member', [MEMBER_B]: 'member', [EXTERNAL]: 'external' };
  for (const [userId, role] of Object.entries(roles)) {
    await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@floor.test`, email_verified: true }, { context: SYS } as never);
    await ql.insert('sys_member', { user_id: userId, organization_id: ORG, role }, { context: SYS } as never);
  }
  await ql.insert('sys_user_permission_set', { user_id: EXTERNAL, permission_set: EXTERNAL_SET.name, organization_id: ORG }, { context: SYS } as never);
  const contexts: Record<string, any> = {};
  for (const userId of Object.keys(roles)) {
    const authz = await resolveAuthzContext({
      ql,
      headers: {},
      getSession: async () => ({ user: { id: userId }, session: { id: `ses_${userId}`, userId, activeOrganizationId: ORG } }),
    } as never);
    contexts[userId] = assembleExecutionContext({
      authz,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
    } as never);
  }
  return contexts;
}

/** One row per person of `object`, each owned by that person; answers id by owner. */
async function seedOwnedRows(ql: ObjectQL, object: string): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const owner of [MEMBER_A, MEMBER_B, EXTERNAL]) {
    const row = (await ql.insert(object, { title: `${owner}'s`, owner_id: owner }, { context: { ...SYS, userId: owner } } as never)) as { id: string };
    ids[owner] = String(row.id);
  }
  return ids;
}

const listedIds = async (ql: ObjectQL, object: string, context: unknown) =>
  ((await ql.find(object, { context } as never)) as Array<{ id: string }>).map((row) => String(row.id)).sort();

describe('a kernel that composes SecurityPlugin boots only with an enforcing sharing service', () => {
  it('refuses a kernel with no sharing service and no application object at all, naming the fix', async () => {
    const { kernel, err } = await boot({ objects: [] });

    expect(err).toBeInstanceOf(SecurityWithoutSharingError);
    expect((err as Error).message).toContain('SharingServicePlugin');
    expect((err as Error).message).toContain('@objectstack/plugin-sharing');
    expect(kernel.getState()).toBe('stopped');
  });

  it('refuses a kernel with no sharing service whose only object is org-readable with an owner column', async () => {
    const { kernel, err } = await boot({ objects: [READABLE_OWNED_OBJECT] });

    expect(err).toBeInstanceOf(SecurityWithoutSharingError);
    expect(kernel.getState()).toBe('stopped');
  });

  it('refuses a kernel with no sharing service that registers a private object', async () => {
    const { err } = await boot({ objects: [PRIVATE_OBJECT] });

    expect(err).toBeInstanceOf(SecurityWithoutSharingError);
  });

  it('control: each of those kernels with the sharing service mounted boots', async () => {
    for (const objects of [[], [READABLE_OWNED_OBJECT], [PRIVATE_OBJECT]]) {
      const { kernel, err } = await boot({ objects, extra: [sharing()] });

      expect(err).toBeUndefined();
      expect(kernel.getState()).toBe('running');
      expect(isEnforcingSharingService(kernel.getService('sharing'))).toBe(true);
    }
  });
});

describe('with the sharing service mounted, rows are scoped on every object the kernel serves', () => {
  it('a private object registered after bootstrap(): a member reads only their own row', async () => {
    const { kernel, err } = await boot({ objects: [], extra: [sharing()] });
    expect(err).toBeUndefined();
    const ql = kernel.getService<ObjectQL>('objectql');
    const as = await seedPeople(ql);

    await kernel.getService<{ register(m: unknown): unknown }>('manifest').register({
      id: 'test.sharing-floor.late',
      namespace: 'floor',
      version: '1.0.0',
      type: 'app',
      name: 'Late app',
      objects: [LATE_PRIVATE_OBJECT],
    });
    // As a package install does after registering: the table is created now.
    await ql.syncSchemas();
    expect(ql.getSchema(LATE_PRIVATE_OBJECT.name)).toMatchObject({ name: LATE_PRIVATE_OBJECT.name });
    const ids = await seedOwnedRows(ql, LATE_PRIVATE_OBJECT.name);

    expect(await listedIds(ql, LATE_PRIVATE_OBJECT.name, as[MEMBER_A])).toEqual([ids[MEMBER_A]]);
    expect(await listedIds(ql, LATE_PRIVATE_OBJECT.name, as[MEMBER_B])).toEqual([ids[MEMBER_B]]);
    expect(await ql.findOne(LATE_PRIVATE_OBJECT.name, { where: { id: ids[MEMBER_B] }, context: as[MEMBER_A] } as never)).toBeNull();
    // Control: the rows are there, and the system context reads all of them.
    expect(await listedIds(ql, LATE_PRIVATE_OBJECT.name, SYS)).toEqual(Object.values(ids).sort());
  });

  it('an org-readable object with an owner column: an external reads only the rows it owns, a member reads them all', async () => {
    const { kernel, err } = await boot({ objects: [READABLE_OWNED_OBJECT], extra: [sharing()] });
    expect(err).toBeUndefined();
    const ql = kernel.getService<ObjectQL>('objectql');
    const as = await seedPeople(ql);
    const ids = await seedOwnedRows(ql, READABLE_OWNED_OBJECT.name);

    expect(await listedIds(ql, READABLE_OWNED_OBJECT.name, as[EXTERNAL])).toEqual([ids[EXTERNAL]]);
    expect(await ql.findOne(READABLE_OWNED_OBJECT.name, { where: { id: ids[MEMBER_A] }, context: as[EXTERNAL] } as never)).toBeNull();
    // Control: the object's own model stands for a member.
    expect(await listedIds(ql, READABLE_OWNED_OBJECT.name, as[MEMBER_A])).toEqual(Object.values(ids).sort());
  });
});

describe('--preset minimal: a kernel with SecurityPlugin needs `sharing` in requires', () => {
  it('refuses under minimal when requires does not list sharing', async () => {
    const extra = await servedSharingProviders(['auth'], 'minimal');
    expect(extra).toEqual([]);
    const { err } = await boot({ objects: [], extra });

    expect(err).toBeInstanceOf(SecurityWithoutSharingError);
  });

  it('control: under minimal, listing sharing in requires boots', async () => {
    const extra = await servedSharingProviders(['auth', 'sharing'], 'minimal');
    expect(extra).toHaveLength(1);
    const { kernel, err } = await boot({ objects: [], extra });

    expect(err).toBeUndefined();
    expect(kernel.getState()).toBe('running');
  });

  it('control: the default preset mounts sharing unlisted and boots', async () => {
    const extra = await servedSharingProviders(['auth'], 'default');
    expect(extra).toHaveLength(1);
    const { err } = await boot({ objects: [], extra });

    expect(err).toBeUndefined();
  });
});

describe('the judgement is per kernel', () => {
  it('a kernel without sharing is refused while another kernel in the process has it', async () => {
    const withSharing = await boot({ objects: [PRIVATE_OBJECT], extra: [sharing()] });
    const without = await boot({ objects: [PRIVATE_OBJECT] });

    expect(withSharing.err).toBeUndefined();
    expect(withSharing.kernel.getState()).toBe('running');
    expect(without.err).toBeInstanceOf(SecurityWithoutSharingError);
  });

  it("a multi-environment host's own kernel is judged like any other: refused without sharing, booted with it", async () => {
    const env = await boot({ objects: [PRIVATE_OBJECT], extra: [sharing()] });
    const bareHost = await boot({ objects: [], extra: [kernelResolverPlugin()] });
    const host = await boot({ objects: [], extra: [kernelResolverPlugin(), sharing()] });

    expect(env.err).toBeUndefined();
    expect(bareHost.err).toBeInstanceOf(SecurityWithoutSharingError);
    expect(host.err).toBeUndefined();
    expect(host.kernel.getState()).toBe('running');
  });
});

describe('the refusal holds on a LiteKernel', () => {
  async function bootLite(extra: Plugin[]): Promise<{ kernel: LiteKernel; err: unknown }> {
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
    kernels.push(kernel);
    kernel.use(sqliteDriverPlugin());
    kernel.use(new ObjectQLPlugin());
    kernel.use(objectsPlugin([]));
    for (const p of extra) kernel.use(p);
    kernel.use(new SecurityPlugin());
    try {
      await kernel.bootstrap();
      return { kernel, err: undefined };
    } catch (err) {
      return { kernel, err };
    }
  }

  it('refuses a LiteKernel with no sharing service', async () => {
    const { err } = await bootLite([]);

    expect(err).toBeInstanceOf(SecurityWithoutSharingError);
  });

  it('control: the same LiteKernel with the sharing service mounted boots', async () => {
    const { kernel, err } = await bootLite([sharing()]);

    expect(err).toBeUndefined();
    expect(kernel.getState()).toBe('running');
  });
});

describe('only an enforcing sharing service counts', () => {
  /** A plugin context whose services are `services`, and nothing else. */
  const ctxWith = (services: Record<string, unknown>) => ({
    getService: (name: string) => {
      if (name in services) return services[name];
      throw new Error(`service not registered: ${name}`);
    },
  }) as never;

  it('a sharing service counts only when its middleware is installed', () => {
    expect(isEnforcingSharingService({ byIdWriteGateInstalled: true })).toBe(true);
    expect(isEnforcingSharingService({ byIdWriteGateInstalled: false })).toBe(false);
    expect(isEnforcingSharingService({})).toBe(false);
    expect(isEnforcingSharingService(undefined)).toBe(false);
  });

  it('no engine, an engine with no registry view, or an empty registry: refused without an enforcing service', () => {
    const engines: Array<Record<string, unknown>> = [
      {},
      { objectql: {} },
      { objectql: { registry: {} } },
      { objectql: { registry: { getAllObjects: () => [] } } },
    ];
    for (const services of engines) {
      expect(() => refuseSecurityWithoutSharing(ctxWith(services))).toThrow(SecurityWithoutSharingError);
      expect(() => refuseSecurityWithoutSharing(ctxWith({ ...services, sharing: { byIdWriteGateInstalled: false } })))
        .toThrow(SecurityWithoutSharingError);
    }
  });

  it('control: an enforcing service passes, whatever the engine', () => {
    for (const objectql of [undefined, {}, { registry: {} }]) {
      const services = { ...(objectql ? { objectql } : {}), sharing: { byIdWriteGateInstalled: true } };
      expect(() => refuseSecurityWithoutSharing(ctxWith(services))).not.toThrow();
    }
  });
});

/** Registers `objects` under a fresh app package after the boot, and creates their tables, as a package install does. */
async function registerLate(kernel: ObjectKernel, objects: unknown[]): Promise<void> {
  await kernel.getService<{ register(m: unknown): unknown }>('manifest').register({
    id: 'test.sharing-floor.late',
    namespace: 'floor',
    version: '1.0.0',
    type: 'app',
    name: 'Late app',
    objects,
  });
  await kernel.getService<ObjectQL>('objectql').syncSchemas();
}

describe('a kernel that composes SecurityPlugin boots only if it dispatches its boot-phase hooks', () => {
  it('refuses a kernel built with bootPhaseHooks: false, sharing service mounted, naming the fix', async () => {
    const { kernel, err } = await boot({ objects: [PRIVATE_OBJECT], extra: [sharing()], bootPhaseHooks: false });

    expect(err).toBeInstanceOf(SecurityWithoutBootPhaseHooksError);
    expect((err as Error).message).toContain('bootPhaseHooks: false');
    expect(kernel.getState()).toBe('stopped');
  });

  it('refuses a kernel built with bootPhaseHooks: false and no sharing service', async () => {
    const { kernel, err } = await boot({ objects: [], bootPhaseHooks: false });

    expect(err).toBeInstanceOf(SecurityWithoutBootPhaseHooksError);
    expect(kernel.getState()).toBe('stopped');
  });

  it('refuses a kernel built with bootPhaseHooks: false whatever its other options: rollbackOnFailure: false too', async () => {
    const { kernel, err } = await boot({
      objects: [PRIVATE_OBJECT],
      extra: [sharing()],
      bootPhaseHooks: false,
      rollbackOnFailure: false,
    });

    expect(err).toBeInstanceOf(SecurityWithoutBootPhaseHooksError);
    expect(kernel.getState()).toBe('stopped');
  });

  it('control: the same kernel with its boot-phase hooks dispatched boots, by default and when asked for', async () => {
    for (const bootPhaseHooks of [undefined, true]) {
      const { kernel, err } = await boot({ objects: [PRIVATE_OBJECT], extra: [sharing()], bootPhaseHooks });

      expect(err).toBeUndefined();
      expect(kernel.getState()).toBe('running');
      expect(kernel.dispatchesBootPhaseHooks()).toBe(true);
    }
  });

  it('a kernel is judged by its own answer: false or no reader refuses, true passes, a context with no kernel is not judged', () => {
    const ctxOn = (kernel: unknown) => ({ getKernel: () => kernel }) as never;

    expect(() => refuseWithheldBootPhaseHooks(ctxOn({ dispatchesBootPhaseHooks: () => false })))
      .toThrow(SecurityWithoutBootPhaseHooksError);
    expect(() => refuseWithheldBootPhaseHooks(ctxOn({}))).toThrow(SecurityWithoutBootPhaseHooksError);
    // Control: a kernel that dispatches them passes, and a double with no kernel is not judged.
    expect(() => refuseWithheldBootPhaseHooks(ctxOn({ dispatchesBootPhaseHooks: () => true }))).not.toThrow();
    expect(() => refuseWithheldBootPhaseHooks(ctxOn(undefined))).not.toThrow();
    expect(() => refuseWithheldBootPhaseHooks({} as never)).not.toThrow();
  });
});

describe('an author bypassObjects entry never removes row scoping from an object that has an owner', () => {
  it('refuses a boot whose entry names a private owned object registered at boot, naming the object and the fix', async () => {
    const { kernel, err } = await boot({
      objects: [PRIVATE_OBJECT],
      extra: [sharing({ bypassObjects: [PRIVATE_OBJECT.name] })],
    });

    expect(err).toBeInstanceOf(OwnedObjectBypassError);
    expect((err as OwnedObjectBypassError).objects).toEqual([PRIVATE_OBJECT.name]);
    expect((err as Error).message).toContain(`'${PRIVATE_OBJECT.name}'`);
    expect((err as Error).message).toContain('Remove it from bypassObjects');
    expect(kernel.getState()).toBe('stopped');
  });

  it('refuses a boot whose entry names an org-readable owned object registered at boot', async () => {
    const { kernel, err } = await boot({
      objects: [READABLE_OWNED_OBJECT, UNOWNED_OBJECT],
      extra: [sharing({ bypassObjects: [READABLE_OWNED_OBJECT.name, UNOWNED_OBJECT.name] })],
    });

    expect(err).toBeInstanceOf(OwnedObjectBypassError);
    expect((err as OwnedObjectBypassError).objects).toEqual([READABLE_OWNED_OBJECT.name]);
    expect(kernel.getState()).toBe('stopped');
  });

  it('an owned private object registered after the boot that an entry names: a member reads only their own row', async () => {
    const { kernel, err } = await boot({
      objects: [],
      extra: [sharing({ bypassObjects: [LATE_PRIVATE_OBJECT.name] })],
    });
    expect(err).toBeUndefined();
    const ql = kernel.getService<ObjectQL>('objectql');
    const as = await seedPeople(ql);
    await registerLate(kernel, [LATE_PRIVATE_OBJECT]);
    const ids = await seedOwnedRows(ql, LATE_PRIVATE_OBJECT.name);

    expect(await listedIds(ql, LATE_PRIVATE_OBJECT.name, as[MEMBER_A])).toEqual([ids[MEMBER_A]]);
    expect(await ql.findOne(LATE_PRIVATE_OBJECT.name, { where: { id: ids[MEMBER_B] }, context: as[MEMBER_A] } as never)).toBeNull();
    // Control: the rows are there, and the system context reads all of them.
    expect(await listedIds(ql, LATE_PRIVATE_OBJECT.name, SYS)).toEqual(Object.values(ids).sort());
  });

  it('an org-readable owned object registered after the boot that an entry names: an external reads only the rows it owns', async () => {
    const { kernel, err } = await boot({
      objects: [],
      extra: [sharing({ bypassObjects: [LATE_READABLE_OWNED_OBJECT.name] })],
    });
    expect(err).toBeUndefined();
    const ql = kernel.getService<ObjectQL>('objectql');
    const as = await seedPeople(ql);
    await registerLate(kernel, [LATE_READABLE_OWNED_OBJECT]);
    const ids = await seedOwnedRows(ql, LATE_READABLE_OWNED_OBJECT.name);
    const service = kernel.getService<{ buildReadFilter(o: string, c: unknown): Promise<unknown> }>('sharing');

    expect(await listedIds(ql, LATE_READABLE_OWNED_OBJECT.name, as[EXTERNAL])).toEqual([ids[EXTERNAL]]);
    expect(await service.buildReadFilter(LATE_READABLE_OWNED_OBJECT.name, { principalKind: 'guest' })).toEqual({ id: '__deny_all__' });
    // Control: the object's own model stands for a member.
    expect(await listedIds(ql, LATE_READABLE_OWNED_OBJECT.name, as[MEMBER_A])).toEqual(Object.values(ids).sort());
  });

  it('control: an entry naming an object with no owner still bypasses, and that boot is not refused', async () => {
    const { kernel, err } = await boot({
      objects: [UNOWNED_OBJECT],
      extra: [sharing({ bypassObjects: [UNOWNED_OBJECT.name] })],
    });
    expect(err).toBeUndefined();
    expect(kernel.getService<ObjectQL>('objectql').getSchema(UNOWNED_OBJECT.name)?.fields?.owner_id).toBeUndefined();
    const service = kernel.getService<{ buildReadFilter(o: string, c: unknown): Promise<unknown> }>('sharing');

    expect(await service.buildReadFilter(UNOWNED_OBJECT.name, { principalKind: 'guest' })).toBeNull();
  });

  it('control: the same object with no entry is scoped for a guest', async () => {
    const { kernel, err } = await boot({ objects: [UNOWNED_OBJECT], extra: [sharing()] });
    expect(err).toBeUndefined();
    const service = kernel.getService<{ buildReadFilter(o: string, c: unknown): Promise<unknown> }>('sharing');

    expect(await service.buildReadFilter(UNOWNED_OBJECT.name, { principalKind: 'guest' })).toEqual({ id: '__deny_all__' });
  });

  it('control: a platform bypass entry still abstains, also when an author entry repeats it', async () => {
    const { kernel, err } = await boot({ objects: [], extra: [sharing({ bypassObjects: ['sys_user'] })] });
    expect(err).toBeUndefined();
    const service = kernel.getService<{ buildReadFilter(o: string, c: unknown): Promise<unknown> }>('sharing');

    expect(await service.buildReadFilter('sys_user', { principalKind: 'guest' })).toBeNull();
    expect(await service.buildReadFilter('sys_record_share', { principalKind: 'guest' })).toBeNull();
  });
});

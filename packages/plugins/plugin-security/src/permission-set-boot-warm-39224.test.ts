// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39224] The first authenticated write after boot asks the metadata service
 * about no anchor, built-in position or baseline set name it has not asked
 * about already: `SecurityPlugin.start()` asks the catalog about them once at
 * `kernel:ready` (`warmPermissionSetLookups`).
 *
 * The metadata service below stands in for one whose loader reads files
 * (`FilesystemLoader`): it remembers what it answered for each
 * `(type, name)`, and the first ask of a name is the PROBE, the read that
 * waits on the disk. The rig is the real stack otherwise: `ObjectQL`,
 * `SqlDriver` on better-sqlite3 `:memory:`, and the `SecurityPlugin` with the
 * catalog it binds.
 *
 * The control boots the same stack and does not run `kernel:ready`: its first
 * write probes those names, which is what the counter must be able to see.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { BUILTIN_IDENTITY_NAMES, EVERYONE_POSITION } from '@objectstack/spec';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets, EXTERNAL_DEFAULT_PERMISSION_SET } from './objects/default-permission-sets.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const SYS = { context: { isSystem: true } } as never;
const NOTE = 'bw_note';
const ORG = 'org_bw';
const USER = 'usr_bw';
const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;
const SET = PermissionSetSchema.parse({
  name: 'bw_member',
  objects: { [NOTE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});
const SETS = [MEMBER_DEFAULT, SET];
const member = {
  userId: USER,
  tenantId: ORG,
  positions: [EVERYONE_POSITION, 'org_member'],
  permissions: [SET.name],
  posture: 'MEMBER',
};
/** Every name the boot lookup covers, as the plugin composes its baseline (`fallbackPermissionSet` below). */
const COVERED = new Set<string>([EVERYONE_POSITION, ...BUILTIN_IDENTITY_NAMES, 'member_default', EXTERNAL_DEFAULT_PERMISSION_SET]);

async function boot(opts: { runKernelReady: boolean }) {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.boot-warm', name: 'boot warm', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [SysUser, SysOrganization, SysMember, SysUserPosition, SysUserPermissionSet, {
      name: NOTE, label: 'Note', sharingModel: 'public_read_write', tenancy: { enabled: false },
      fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' } },
    }],
  } as never);
  await engine.syncSchemas();
  await engine.insert('sys_user', [{ id: USER, name: USER, email: `${USER}@bw.test` }], SYS);
  await engine.insert('sys_organization', [{ id: ORG, name: 'BW', slug: 'bw' }], SYS);

  // What the loader remembers, and every probe it made, as `type:name`.
  const remembered = new Set<string>();
  const probes: string[] = [];
  const read = (type: string, name: string) => {
    const key = `${type}:${name}`;
    if (!remembered.has(key)) {
      remembered.add(key);
      probes.push(key);
    }
    return type === 'permission' ? SETS.find((s) => s.name === name) ?? null : null;
  };
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        type === 'permission' || type === 'position' ? read(type, name) : engine.getSchema(name) ?? null,
      list: async (type: string) => (type === 'permission' ? SETS : []),
    },
  };
  const readyHandlers: Array<() => unknown> = [];
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: () => undefined,
    hook: (event: string, handler: () => unknown) => { if (event === 'kernel:ready') readyHandlers.push(handler); },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  wireEngineSecuritySource(engine, () => plugin);
  // Every `kernel:ready` handler the plugin registered, in order; one that
  // needs a service this rig does not carry fails on its own and is not this
  // file's concern.
  if (opts.runKernelReady) {
    for (const handler of readyHandlers) await Promise.resolve().then(handler).catch(() => undefined);
  }
  return { engine, probes };
}

/** The probes the first authenticated write makes, of the names the boot lookup covers. */
async function coveredProbesOfFirstWrite(opts: { runKernelReady: boolean }): Promise<string[]> {
  const { engine, probes } = await boot(opts);
  const before = probes.length;
  await engine.insert(NOTE, [{ id: 'note_1', name: 'first' }], { context: member } as never);
  const stored = await engine.findOne(NOTE, { where: { id: 'note_1' } } as never, SYS);
  expect((stored as any)?.name, 'the write landed').toBe('first');
  return probes.slice(before).filter((key) => COVERED.has(key.slice(key.indexOf(':') + 1)));
}

describe('[#39224] boot-time permission-set lookup', () => {
  it('the first authenticated write after kernel:ready probes no anchor, built-in position or baseline set name', async () => {
    expect(await coveredProbesOfFirstWrite({ runKernelReady: true })).toEqual([]);
  });

  it('control: without kernel:ready the first write probes them, so the counter sees the probes', async () => {
    const probed = await coveredProbesOfFirstWrite({ runKernelReady: false });
    expect(probed).toEqual(expect.arrayContaining(['permission:org_member']));
  });
});

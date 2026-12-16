// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `AuthPluginOptions.offerInviteUserAction`: a host that offers its own
 * invitation registers the identity objects without the platform's
 * `invite_user`.
 *
 * ## Why the objects, and why all four
 *
 * The console's standard record page (a phone, a drawer, a split pane) draws
 * the object's own actions whatever page the host authored, so a host page
 * that leaves the action out does not reach those surfaces, and a same-named
 * host action does not replace the platform's. On an organization record the
 * platform invitation shows twice: `sys_organization`'s own at `record_page`
 * (the header), and the `list` ones of `sys_member` and `sys_invitation` in
 * the toolbars of the Members and Invitations child-table tabs. `sys_user`
 * declares the fourth mirror. The option withholds all four, so no surface
 * offers the platform's dialog (every membership role the caller may grant,
 * plus the placement params).
 *
 * ## The pins, each with its control
 *
 *  1. With `false`, none of the four objects the registry serves declares
 *     `invite_user`, and each keeps every other action it declares.
 *     Control: the same read on a boot without the option finds `invite_user`
 *     on all four (pin 2), so the read is not vacuous.
 *  2. Absent and explicit `true` register the objects as authored: the
 *     served action names equal the definitions' own, `invite_user` included.
 *     It runs after a `false` boot in the same process, so it also shows the
 *     shared definitions were not mutated.
 *  3. The withholding is said once at boot, at `info`, naming the option.
 *     Control: a boot without the option says nothing of it.
 *
 * ## The composition
 *
 * A real `ObjectKernel`, a real ObjectQL engine on in-memory SQLite and the
 * real `AuthPlugin`: the registry read is the one the metadata API serves the
 * console from. `AuthPlugin` is imported from SOURCE (relative); the kernel,
 * the engine and the driver are the fixed instruments, read from `dist/` as
 * this package's other kernel tests read them.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// Paid at collection, not inside a case's clock: the source reaches it lazily
// (`check:test-source-alias`).
import '@objectstack/core/egress';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysInvitation, SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { AuthPlugin, type AuthPluginOptions } from './auth-plugin.js';
import { INVITE_USER_ACTION } from './manifest.js';

/** The four objects that declare the platform invitation, by name, with their authored definitions. */
const MIRRORS = [SysOrganization, SysMember, SysInvitation, SysUser] as Array<{ name: string; actions?: Array<{ name: string }> }>;

/** Env the auth plugin's boot branches on; cleared per case so the default `single` posture holds. */
const ENV_KEYS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_PLATFORM_OWNER_EMAIL'] as const;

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

const authPlugin = (options: Pick<AuthPluginOptions, 'offerInviteUserAction'> = {}) =>
  new AuthPlugin({ secret: 'test-secret-at-least-32-chars-long', baseUrl: 'http://localhost:3000', ...options });

let kernel: ObjectKernel | undefined;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(async () => {
  await kernel?.shutdown().catch(() => undefined);
  kernel = undefined;
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

/** Boot the composition; resolves to the engine and every `info` line the boot logged. */
async function boot(auth: AuthPlugin): Promise<{ ql: ObjectQL; infos: string[] }> {
  await kernel?.shutdown().catch(() => undefined);
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  // The plugin's own logger slice: the one `ctx.logger` its `init()` writes to.
  const infos: string[] = [];
  const init = auth.init.bind(auth);
  auth.init = async (ctx: PluginContext) => {
    const info = ctx.logger.info.bind(ctx.logger);
    ctx.logger.info = (message: string, ...rest: unknown[]) => {
      infos.push(String(message));
      return info(message, ...(rest as []));
    };
    return init(ctx);
  };
  await kernel.use(auth);
  await kernel.bootstrap();
  return { ql: kernel.getService<ObjectQL>('objectql'), infos };
}

/** The action names the registry serves for `object`, in order. */
function servedActions(ql: ObjectQL, object: string): string[] {
  const served = ql.registry.getObject(object) as { actions?: Array<{ name: string }> } | undefined;
  expect(served, `${object} is registered`).toBeDefined();
  return (served!.actions ?? []).map((a) => a.name);
}

const authoredActions = (object: { actions?: Array<{ name: string }> }) => (object.actions ?? []).map((a) => a.name);

const ANNOUNCEMENT = 'offerInviteUserAction: false';

describe('offerInviteUserAction: a host that offers its own invitation', () => {
  it('pin 1: with false, no identity object declares invite_user, and every other action stays', async () => {
    const { ql } = await boot(authPlugin({ offerInviteUserAction: false }));
    for (const object of MIRRORS) {
      const authored = authoredActions(object);
      // The definition does declare it, so its absence below is the option's.
      expect(authored, `${object.name} declares ${INVITE_USER_ACTION}`).toContain(INVITE_USER_ACTION);
      expect(servedActions(ql, object.name), object.name).toEqual(authored.filter((n) => n !== INVITE_USER_ACTION));
    }
  });

  it('pin 2: absent and true register the objects as authored, invite_user included', async () => {
    // A `false` boot first, in the same process: the shared definitions must
    // come out of it whole.
    await boot(authPlugin({ offerInviteUserAction: false }));
    for (const options of [{}, { offerInviteUserAction: true }] as const) {
      const { ql } = await boot(authPlugin(options));
      for (const object of MIRRORS) {
        expect(servedActions(ql, object.name), `${JSON.stringify(options)} ${object.name}`).toEqual(authoredActions(object));
        expect(servedActions(ql, object.name)).toContain(INVITE_USER_ACTION);
      }
    }
  });

  it('pin 3: the withholding is said once at boot, naming the option', async () => {
    const withheld = await boot(authPlugin({ offerInviteUserAction: false }));
    expect(withheld.infos.filter((line) => line.includes(ANNOUNCEMENT))).toHaveLength(1);

    // Control: a boot that keeps the action says nothing of it.
    const kept = await boot(authPlugin());
    expect(kept.infos.length, 'the capture reads the plugin\'s info lines').toBeGreaterThan(0);
    expect(kept.infos.filter((line) => line.includes(ANNOUNCEMENT))).toEqual([]);
  });
});

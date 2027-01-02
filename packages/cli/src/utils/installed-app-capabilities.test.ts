// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48202] What a start adds because an installed app requires it, and that
 * nothing of it stops the start. The kernel is a real `ObjectKernel`; the whole
 * `os start` is in `test/serve-installed-app-services.integration.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, resetCloudManagedForTesting } from '@objectstack/core';
import { INSTALLED_APP_CAPABILITIES_SERVICE } from '@objectstack/cloud-connection';
import { FILE_PACKAGE_STATE_STORE, PACKAGE_STATE_STORE_PLUGIN_NAME } from '@objectstack/runtime';
import { DATABASE_LIMIT_MS, INSTALL_DOOR_PLUGIN, keepStartAlive, readInstalledAppNeeds, refuseUnmetDependencies } from './installed-app-capabilities.js';

let home: string;
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'installed-app-needs-'));
  vi.stubEnv('OS_HOME', home);
  vi.stubEnv('OS_ENVIRONMENT_ID', undefined);
  vi.stubEnv('OS_CLOUD_MANAGED', undefined);
  resetCloudManagedForTesting();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetCloudManagedForTesting();
});

function installed(id: string, requires: string[], dir = join(home, 'installed-packages')): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.json`), JSON.stringify({ manifestId: id, version: '1.0.0', manifest: { id, requires } }));
}
const needed = async (plugins: unknown[] = []) => [...(await readInstalledAppNeeds(plugins)).keys()];

describe('what the installed apps need', () => {
  it('nothing without an installed app, and nothing beyond the three with one', async () => {
    expect(await needed()).toEqual([]);
    installed('com.example.a', ['automation', 'audit', 'push', 'ai']);
    installed('com.example.b', ['automation', 'approvals']);
    const needs = await readInstalledAppNeeds([]);
    expect([...needs.keys()].sort()).toEqual(['approvals', 'automation']);
    expect(needs.get('automation')!.apps).toEqual(['com.example.a', 'com.example.b']);
  });

  it('an app that is switched off does not count; a host with a switch store of its own is not guessed at', async () => {
    installed('com.example.a', ['automation']);
    FILE_PACKAGE_STATE_STORE.setPackageDisabled('env_local', 'com.example.a', true);
    expect(await needed()).toEqual(['automation']);
    FILE_PACKAGE_STATE_STORE.setPackageDisabled(undefined, 'com.example.a', true);
    expect(await needed()).toEqual([]);
    expect(await needed([{ name: PACKAGE_STATE_STORE_PLUGIN_NAME }])).toEqual(['automation']);
    FILE_PACKAGE_STATE_STORE.setPackageDisabled(undefined, 'com.example.a', false);
    expect(await needed()).toEqual(['automation']);
    vi.stubEnv('OS_ENVIRONMENT_ID', 'staging');
    FILE_PACKAGE_STATE_STORE.setPackageDisabled('staging', 'com.example.a', true);
    expect(await needed()).toEqual([]);
  });

  it('reads the ledger of the host\'s own door', async () => {
    const elsewhere = join(home, 'elsewhere');
    installed('com.example.a', ['approvals'], elsewhere);
    expect(await needed()).toEqual([]);
    expect(await needed([{ name: INSTALL_DOOR_PLUGIN, hostNamedStorage: true, storageDir: elsewhere }])).toEqual(['approvals']);
  });

  it('reads nothing on a runtime host kernel, and nothing where someone else provides the environment', async () => {
    installed('com.example.a', ['automation']);
    expect(await needed([{ name: 'com.objectstack.runtime.objectos-environment' }])).toEqual([]);
    vi.stubEnv('OS_CLOUD_MANAGED', '1');
    resetCloudManagedForTesting();
    expect(await needed()).toEqual([]);
    const registerService = vi.fn();
    await (await readInstalledAppNeeds([])).declare({ registerService });
    expect(registerService).not.toHaveBeenCalled();
  });

  it('a ledger that cannot be listed adds nothing', async () => {
    writeFileSync(join(home, 'installed-packages'), 'a file, not a directory');
    expect(await needed()).toEqual([]);
  });

  it('a failure is one warning with the app and the service, and the door is told', async () => {
    installed('com.example.a', ['automation', 'approvals']);
    const needs = await readInstalledAppNeeds([]);
    const registerService = vi.fn();
    await needs.declare({ registerService });
    needs.get('automation')!.notLoaded(new Error('no such package'));
    needs.get('automation')!.notLoaded(new Error('again'));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain(
      'The installed app "com.example.a" requires "automation", which could not be loaded: no such package. '
      + 'The server starts without it, and what needs it does not work.',
    );
    const [name, declaration] = registerService.mock.calls[0]!;
    expect(name).toBe(INSTALLED_APP_CAPABILITIES_SERVICE);
    expect([...declaration.notLoaded]).toEqual(['automation']);
  });
});

describe('what the services bring with them under `--preset minimal`', () => {
  it('fails as they do: one warning that names the app and the service it requires', async () => {
    installed('com.example.a', ['automation']);
    installed('com.example.b', ['triggers']);
    const needs = await readInstalledAppNeeds([]);
    needs.bring(['job', 'queue', 'triggers', 'automation']);
    expect([...needs.keys()].sort()).toEqual(['automation', 'job', 'queue', 'triggers']);
    needs.get('job')!.notLoaded(new Error("Service 'job' already registered"));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain(
      'The installed app "com.example.b" requires "triggers", which needs "job". It could not be loaded: Service \'job\' already registered. '
      + 'The server starts without it, and what needs it does not work.',
    );
  });
});

describe('on a database that several servers share (#48201)', () => {
  const row = (id: string, requires: string[], more = {}) => ({
    package_id: id, install_state: 'installed', install_digest: id,
    install_record: JSON.stringify({ manifestId: id, version: '1.0.0', manifest: { id, requires } }), ...more,
  });
  /** The plugin that connects the default database, over `rows`. Each answer is the driver's `find`. */
  const database = (find: () => Promise<unknown[]>, dialectName = 'postgres') => ({
    name: 'com.objectstack.runtime.default-datasource',
    readBeforeStart: (read: (driver: unknown) => Promise<unknown>) => read({ dialectName, find }),
  });
  const rows = (...held: object[]) => database(async () => held);

  it('a server with a new disk gets what the recorded apps require, without the ones switched off or removed', async () => {
    expect(await needed([rows(row('com.example.a', ['automation', 'audit']))])).toEqual(['automation']);
    expect(await needed([rows(row('com.example.a', ['automation'], { switched: 'off' }))])).toEqual([]);
    expect(await needed([rows(row('com.example.a', ['automation'], { install_state: 'removed' }))])).toEqual([]);
    expect(await needed([rows()])).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('an empty table, no table and no database leave it to the files of this server', async () => {
    installed('com.example.a', ['approvals']);
    expect(await needed([rows()])).toEqual(['approvals']);
    expect(await needed([database(async () => { throw Object.assign(new Error('relation "sys_package_record" does not exist'), { code: '42P01' }); })])).toEqual(['approvals']);
    expect(await needed([{ ...rows(), readBeforeStart: async () => undefined }])).toEqual(['approvals']);
  });

  it('a local file and a host\'s own install directory are not asked', async () => {
    installed('com.example.a', ['approvals']);
    expect(await needed([database(async () => { throw new Error('asked'); }, 'sqlite')])).toEqual(['approvals']);
    const door = { name: INSTALL_DOOR_PLUGIN, hostNamedStorage: true, storageDir: join(home, 'installed-packages') };
    expect(await needed([door, database(async () => { throw new Error('asked'); })])).toEqual(['approvals']);
  });

  it('a database that fails, or is late, is one warning and no service, and the start goes on', async () => {
    installed('com.example.a', ['approvals']);
    expect(await needed([database(async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:5432'); })])).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('The database did not say which apps are installed: connect ECONNREFUSED 127.0.0.1:5432. This start turns on no service for an installed app.');

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let asked!: () => void;
      const reached = new Promise<void>((done) => { asked = done; });
      const late = needed([database(() => { asked(); return new Promise(() => undefined); })]);
      await reached;
      await vi.advanceTimersByTimeAsync(DATABASE_LIMIT_MS);
      expect(await late).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[1]![0]).toContain('no answer in 5 seconds');
  });

  it('[#21418] the warning names the cause and never a value the statement had bound', async () => {
    const raw = "select * from \"sys_package_record\" where \"install_record\" = 'SENTINEL-21418-BOUND-VALUE' - permission denied for table sys_package_record";
    expect(await needed([database(async () => { throw Object.assign(new Error(raw), { code: '42501' }); })])).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    const said = String(warn.mock.calls[0]![0]);
    expect(said).toContain('permission denied for table sys_package_record');
    expect(said).not.toContain('SENTINEL-21418-BOUND-VALUE');
  });

  it('the install door is told when this start cannot ask the database', async () => {
    const told = async (plugins: unknown[]) => {
      const registerService = vi.fn();
      await (await readInstalledAppNeeds(plugins)).declare({ registerService });
      return registerService.mock.calls[0]![1].databaseNotAsked;
    };
    expect(await told([rows()])).toBe(false);
    expect(await told([{ name: 'com.objectstack.driver.sql' }])).toBe(true);
    expect(await told([{ name: INSTALL_DOOR_PLUGIN, hostNamedStorage: true, storageDir: home }])).toBe(false);
  });
});

describe('a service mounted for an installed app never stops the start', () => {
  const boot = async (plugin: Record<string, unknown>, guarded: boolean) => {
    const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true, logger: { level: 'silent' } } as never);
    const notLoaded = vi.fn();
    if (guarded) keepStartAlive(plugin, notLoaded);
    await kernel.use(plugin as never);
    await kernel.bootstrap();
    await kernel.shutdown();
    return notLoaded.mock.calls.map(([why]) => (why as Error).message);
  };
  const thrower = (phase: string) => {
    const fail = async () => { throw new Error(`broken in ${phase}`); };
    const start = vi.fn(async () => undefined);
    return {
      name: 'com.example.provider', version: '1.0.0', start,
      init: async (ctx: { hook: (name: string, handler: () => Promise<void>) => void }) => {
        if (phase === 'init') await fail();
        if (phase.startsWith('kernel:')) ctx.hook(phase, fail);
      },
      ...(phase === 'start' ? { start: fail } : {}),
    };
  };

  it.each(['init', 'start', 'kernel:ready', 'kernel:bootstrapped', 'kernel:listening'])('a throw in %s', async (phase) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(boot(thrower(phase), false)).rejects.toThrow(`broken in ${phase}`);
    const plugin = thrower(phase);
    const { start } = plugin;
    expect(await boot(plugin, true)).toEqual([`broken in ${phase}`]);
    if (phase === 'init') expect(start).not.toHaveBeenCalled();
  });

  it('a working plugin runs as it is, and a later hook of its own still throws to its caller', async () => {
    const ran: string[] = [];
    let trigger!: (name: string) => Promise<void>;
    const plugin = {
      name: 'com.example.provider', version: '1.0.0',
      init: async (ctx: any) => {
        ran.push('init');
        trigger = ctx.trigger;
        ctx.registerService('example', { works: true });
        ctx.hook('kernel:ready', async () => { ran.push(`ready ${ctx.getService('example').works}`); });
        ctx.hook('example:later', async () => { throw new Error('later'); });
      },
      async start() { ran.push(`start ${this.name}`); await expect(trigger('example:later')).rejects.toThrow('later'); },
    };
    expect(await boot(plugin, true)).toEqual([]);
    expect(ran).toEqual(['init', 'start com.example.provider', 'ready true']);
  });

  it('a hard dependency that is not mounted is refused before the kernel meets it', () => {
    const kernel = { hasPlugin: (name: string) => name === 'com.example.there' };
    expect(() => refuseUnmetDependencies({ dependencies: ['com.example.there'] }, kernel)).not.toThrow();
    expect(() => refuseUnmetDependencies({}, kernel)).not.toThrow();
    expect(() => refuseUnmetDependencies({ dependencies: ['com.example.there', 'com.example.absent'] }, kernel))
      .toThrow('it depends on com.example.absent, which this server does not run');
  });
});

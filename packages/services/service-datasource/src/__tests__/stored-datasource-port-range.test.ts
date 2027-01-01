// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A datasource port is a whole number from 1 to 65535. A record stored before
 * that rule does not stop a start: it is a failed datasource like any other
 * unreachable one, and it can be opened, corrected and deleted.
 *
 * Composed from the real `DatasourceAdminServicePlugin`, a real `ObjectQL`
 * engine and the real default driver factory. No database is needed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import type { DatasourceAdminService } from '../datasource-admin-service.js';
import { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import { kernelSaveFixture } from './kernel-save.fixture.js';
import { startAndConnect } from './outside-connects.fixture.js';
// Pay the source's dynamic `@objectstack/driver-sql` load at collection, not inside a
// clocked case (`check-test-source-alias`).
import '@objectstack/driver-sql';
import '@objectstack/driver-sqlite-wasm';

const stored = (name: string, config: Record<string, unknown>) =>
  ({ name, driver: 'postgres', origin: 'runtime', active: true, config });

async function boot(rows: Array<Record<string, unknown>>) {
  const ql = new ObjectQL();
  const records = new Map<string, unknown>(rows.map((r) => [r.name as string, r]));
  const metadata = {
    get: async (_t: string, n: string) => records.get(n),
    list: async (t: string) => (t === 'datasource' ? [...records.values()] : []),
    register: async (_t: string, n: string, d: unknown) => void records.set(n, d),
    unregister: async (_t: string, n: string) => void records.delete(n),
  };
  // The engine's `sys_metadata` door is left off, so the records above are the store.
  const door = new Set(['find', 'findOne', 'insert', 'update', 'delete']);
  const data = new Proxy(ql, {
    get: (target, key, receiver) => (door.has(key as string) ? undefined : Reflect.get(target, key, receiver)),
  });
  // The kernel save knows the same rows, so an edit of one is an update.
  const protocol = kernelSaveFixture(data as never);
  for (const row of rows) protocol.memory.set(row.name as string, { ...row });
  const services = new Map<string, unknown>([
    ['objectql', ql],
    ['data', data],
    ['metadata', metadata],
    ['protocol', protocol],
  ]);
  const ctx = {
    getService: (n: string) => {
      if (!services.has(n)) throw new Error(`no service: ${n}`);
      return services.get(n);
    },
    registerService: (n: string, s: unknown) => void services.set(n, s),
    hook: () => undefined,
    trigger: async () => {},
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  };
  const plugin = new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory({}) });
  await plugin.init(ctx as never);
  await startAndConnect(plugin, ctx as never);
  return { records, admin: services.get('datasource-admin') as DatasourceAdminService };
}

describe('a stored datasource whose port is outside 1 to 65535', () => {
  const unhandled: unknown[] = [];
  let held: NodeJS.UncaughtExceptionListener[] = [];
  const probe = (error: unknown) => { unhandled.push(error); };
  const passConnectTimeout = async () => {
    await vi.advanceTimersByTimeAsync(20_000);
    await new Promise<void>((resolve) => setImmediate(resolve));
  };

  beforeEach(() => {
    unhandled.length = 0;
    held = process.listeners('uncaughtException');
    process.removeAllListeners('uncaughtException');
    process.on('uncaughtException', probe);
    // Only the clock is faked, so a case can pass the driver's connect timeout.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    process.removeListener('uncaughtException', probe);
    for (const listener of held) process.on('uncaughtException', listener);
  });

  it.each([
    ['in the port setting', { host: '127.0.0.1', port: 70000, database: 'app', username: 'app' }],
    ['in the URL', { url: 'postgresql://app@127.0.0.1/app?port=70000' }],
  ])('%s: the start completes, and the datasource reads as failed, opens and is deleted', async (_where, config) => {
    const { admin, records } = await boot([stored('reporting', config)]);

    await passConnectTimeout();
    const [listed] = await admin.listDatasources();
    expect(listed).toMatchObject({ name: 'reporting', status: 'error' });
    expect(listed.statusReason).toMatch(/port must be a whole number from 1 to 65535/);
    expect((await admin.getDatasource('reporting'))?.config).toMatchObject(config);

    await admin.removeDatasource('reporting');
    expect(records.has('reporting')).toBe(false);
    expect(unhandled).toEqual([]);
  });

  it('is corrected by an edit, and a save that leaves the port out of range is refused', async () => {
    const config = { host: '127.0.0.1', port: 70000, database: 'app', username: 'app' };
    const { admin } = await boot([stored('reporting', config)]);

    await expect(admin.updateDatasource('reporting', { config: { ...config, database: 'other' } })).rejects.toThrow(/port/);

    const corrected = await admin.updateDatasource('reporting', { config: { ...config, port: 1 } });
    expect(corrected.statusReason).toMatch(/ECONNREFUSED/);
    expect((await admin.getDatasource('reporting'))?.config).toMatchObject({ port: 1 });
    await passConnectTimeout();
    expect(unhandled).toEqual([]);
  });

  it('a connection test of such a draft answers `ok: false`', async () => {
    const { admin } = await boot([]);
    const answer = await admin.testConnection({
      name: 'draft', driver: 'postgres', config: { host: '127.0.0.1', port: 70000, database: 'app' },
    });
    expect(answer).toMatchObject({ ok: false });
    expect(answer.error).toMatch(/port/);
  });
});

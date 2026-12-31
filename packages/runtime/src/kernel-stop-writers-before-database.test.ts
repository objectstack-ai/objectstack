// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A kernel stop closes the database last: what the audit plugin still writes in
// its `destroy()` finds the `default` datasource open. The audit plugin is
// registered BEFORE the datasource plugin, as an artifact boot of `os start`
// does, which is the order in which a plain reverse teardown closes the
// database first. The rule is `packages/core/src/teardown-order.ts`; the plugins
// here are the real ones, so a renamed plugin that the rule no longer matches
// reds this file.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import '@objectstack/metadata';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } from '@objectstack/service-datasource';
import type { ICryptoProvider, IDataEngine } from '@objectstack/spec/contracts';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';

const TIMEOUT_MS = 60_000;

const app = {
  manifest: { id: 'com.test.stop-order', name: 'Stop order', version: '1.0.0' },
  objects: [{ name: 'note', label: 'Note', systemFields: false, fields: { title: { type: 'text' } } }],
};

/** The sealer runs no pass without a provider; nothing here reads a sealed value back. */
const cryptoProvider: ICryptoProvider = {
  encrypt: async (plain) => ({ id: 'h', kmsKeyId: 'test', alg: 'none', version: 1, ciphertext: Buffer.from(plain).toString('base64') }),
  decrypt: async (handle) => Buffer.from(handle.ciphertext, 'base64').toString(),
  rotateKey: async (handle) => handle,
  digest: (plain) => plain,
  keyedDigest: async (plain) => plain,
};

/** Calls `probe` when the kernel calls the plugin's `destroy()`, and again when it settles. */
function watchDestroy(plugin: Plugin, probe: (moment: 'begins' | 'ends') => void): void {
  const destroy = plugin.destroy!.bind(plugin);
  plugin.destroy = async () => {
    probe('begins');
    await destroy();
    probe('ends');
  };
}

describe('a kernel stop closes the database after the plugins that still write', () => {
  let dir: string;
  let filename: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'os-stop-order-'));
    filename = join(dir, 'app.db');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function boot(auditOptions: ConstructorParameters<typeof AuditPlugin>[0]) {
    const audit = new AuditPlugin(auditOptions);
    const database = new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename } });
    const admin = new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory() });
    // The limit only bounds a regression: a stop that hangs fails here instead of at 60 s.
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false, shutdownTimeout: 5_000 });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(audit);
    await kernel.use(database);
    await kernel.use(new AppPlugin(app));
    await kernel.use(admin);
    return { kernel, audit, database, admin };
  }

  it('keeps the record views that are still in the buffer', async () => {
    // Neither the size nor the interval flushes: only the stop can.
    const { kernel, audit, database, admin } = await boot({
      readAudit: { objects: ['note'], maxBatchSize: 1_000, flushIntervalMs: 3_600_000 },
    });
    const stops: string[] = [];
    for (const plugin of [audit, database, admin] as Plugin[]) {
      watchDestroy(plugin, (moment) => { if (moment === 'begins') stops.push(plugin.name); });
    }
    await kernel.bootstrap();
    const engine = kernel.getService<IDataEngine>('data');
    const { id } = await engine.insert('note', { title: 'viewed' }) as { id: string };
    await engine.findOne('note', { where: { id }, context: { userId: 'usr_viewer' } } as never);

    await kernel.shutdown();

    const reopened = new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
    try {
      const rows = await reopened.find('sys_audit_log', { where: { action: 'read' } } as never) as Array<Record<string, unknown>>;
      expect(rows.map((row) => row.record_id)).toEqual([id]);
    } finally {
      await reopened.disconnect();
    }
    expect(stops).toEqual([audit.name, admin.name, database.name]);
  }, TIMEOUT_MS);

  it('lets a sealing pass that waits in the database finish first', async () => {
    const { kernel, audit, database } = await boot({ cryptoProvider });
    const events: string[] = [];
    let release!: () => void;
    const locked = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const waiting = new Promise<void>((resolve) => { reached = resolve; });

    // The checkpoint table answers nobody until the audit plugin is being stopped.
    const lock: Plugin = {
      name: 'test.checkpoint-lock',
      version: '1.0.0',
      dependencies: [database.name],
      init: (ctx) => {
        const engine = ctx.getService<IDataEngine>('data');
        const driver = engine.getDriverByName!(engine.getDefaultDriverName!()!)!;
        const find = driver.find.bind(driver);
        vi.spyOn(driver, 'find').mockImplementation(async (object, ...rest) => {
          if (object !== 'sys_audit_checkpoint') return find(object, ...rest);
          reached();
          await locked;
          const rows = await find(object, ...rest);
          events.push('the pass read the database');
          return rows;
        });
      },
    };
    await kernel.use(lock);
    watchDestroy(audit, (moment) => {
      if (moment === 'begins') release();
      else events.push('audit stopped');
    });
    watchDestroy(database, (moment) => { if (moment === 'begins') events.push('database closes'); });
    const errors = vi.spyOn((kernel as unknown as { logger: { error(message: string): void } }).logger, 'error');
    await kernel.bootstrap();
    await waiting;

    await kernel.shutdown();

    expect(events[0]).toBe('the pass read the database');
    expect(events.slice(-2)).toEqual(['audit stopped', 'database closes']);
    expect(errors.mock.calls.filter(([message]) => message.startsWith('Shutdown timed out'))).toEqual([]);
  }, TIMEOUT_MS);
});

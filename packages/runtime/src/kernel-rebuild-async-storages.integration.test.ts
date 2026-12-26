// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A kernel that was shut down stops slowing the process it ran in.
 *
 * On Node 22 each `AsyncLocalStorage` that ran once is copied onto every new
 * promise of the process until `disable()` is called on it, so the storages the
 * engine and the security plugin hold per instance must go with their kernel.
 * They must not go from under a write that is still running: that write would
 * leave its transaction with no error. Both halves are pinned here on the real
 * composition; the storage itself is pinned in `@objectstack/core`
 * (`releasable-async-storage.test.ts`).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The runtime's reach loads this dynamically inside a case; pay it at collection.
import '@objectstack/metadata';
import { ObjectKernel, type Plugin } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';

const TIMEOUT = 120_000;
const SYS = { context: { isSystem: true } };

const APP: any = {
  manifest: { id: 'com.pin.rebuild', name: 'Rebuild pins', version: '1.0.0' },
  objects: [
    {
      name: 'pin_order', label: 'Order',
      fields: {
        name: { type: 'text', label: 'Name' },
        total: { type: 'summary', label: 'Total', summaryOperations: { object: 'pin_line', field: 'amount', function: 'sum' } },
      },
    },
    {
      name: 'pin_line', label: 'Line',
      fields: {
        order: { type: 'master_detail', label: 'Order', reference: 'pin_order', deleteBehavior: 'cascade' },
        amount: { type: 'number', label: 'Amount' },
      },
    },
  ],
};

/**
 * The storages on Node 22's process-wide list. `_enable` is how one joins it;
 * without that method (Node 24, or the context-frame mode) there is no list and
 * nothing to count.
 */
const proto = AsyncLocalStorage.prototype as unknown as { _enable?: () => void; disable(): void };
const hasList = typeof proto._enable === 'function';
const active = new Set<unknown>();
const original = { enable: proto._enable, disable: proto.disable };

beforeAll(() => {
  if (!hasList) return;
  proto._enable = function (this: unknown) { active.add(this); return original.enable!.call(this); };
  proto.disable = function (this: unknown) { active.delete(this); return original.disable.call(this); };
});
afterAll(() => {
  if (hasList) Object.assign(proto, { _enable: original.enable, disable: original.disable });
});

async function boot(filename: string, extra?: Plugin): Promise<{ kernel: ObjectKernel; engine: any }> {
  const kernel = new ObjectKernel({ gracefulShutdown: false, logger: { level: 'error' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename } }));
  await kernel.use(new AppPlugin(APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'kernel-rebuild-async-storages-secret', autoDefaultOrganization: false }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  if (extra) await kernel.use(extra);
  await kernel.bootstrap();
  return { kernel, engine: await kernel.getServiceAsync('objectql') };
}

/** Uses every storage the engine and the security plugin hold: a unit, a roll-up batch, a cascade delete. */
async function serve(engine: any): Promise<void> {
  const order = await engine.insert('pin_order', { name: 'A' }, SYS);
  await engine.transaction((context: any) => engine.deferSummaryRecompute(() =>
    engine.insert('pin_line', [{ order: order.id, amount: 1 }, { order: order.id, amount: 2 }], { context })), SYS.context);
  expect((await engine.findOne('pin_order', { where: { id: order.id }, ...SYS })).total).toBe(3);
  await engine.delete('pin_order', { where: { id: order.id }, ...SYS });
  expect(await engine.count('pin_line', SYS)).toBe(0);
}

describe('the async storages of a kernel that was shut down', () => {
  it.runIf(hasList)('leave with it: rebuilding a kernel does not add one', async () => {
    const running: number[] = [];
    const stopped: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const { kernel, engine } = await boot(':memory:');
      await serve(engine);
      running.push(active.size);
      await kernel.shutdown();
      stopped.push(active.size);
    }
    // The first round also brings the module-wide ones, which stay.
    expect(running).toEqual(running.map(() => running[0]));
    expect(stopped).toEqual(stopped.map(() => stopped[0]));
    // The engine's four and the security plugin's one.
    expect(running[0]! - stopped[0]!).toBe(5);
  }, TIMEOUT);
});

describe('a write in flight while its kernel shuts down', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'kernel-rebuild-')); });
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  /**
   * One unit of two writes. The shutdown begins between them, and the second is
   * made once the engine and the security plugin gave their storages back.
   */
  async function shutDownInsideAUnit(name: string, end: () => void) {
    const filename = join(dir, `${name}.db`);
    let resume!: () => void;
    const released = new Promise<void>((resolve) => { resume = resolve; });
    // Registered last, so destroyed first: the database closes only after the
    // unit, and the engine is asked here for what `ObjectQLPlugin.destroy` asks
    // at the end. A host that closes no pool gets there with the unit open.
    let engine: any;
    const probe: Plugin = {
      name: 'pin.release', version: '1.0.0', init: async () => {},
      destroy: async () => { engine.releaseAmbientStores(); setTimeout(resume, 50); },
    };
    const booted = await boot(filename, probe);
    engine = booted.engine;
    let began!: () => void;
    const first = new Promise<void>((resolve) => { began = resolve; });
    const answer: Promise<string> = engine.transaction(async (context: any) => {
      await engine.insert('pin_order', { name: 'first' }, { context });
      began();
      await released;
      // No handle: only the ambient unit can tell this write where it belongs.
      await engine.insert('pin_order', { name: 'second' }, SYS);
      end();
    }, SYS.context).then(() => 'stored', (error: Error) => error.message);
    await first;
    await booted.kernel.shutdown();

    const again = await boot(filename);
    const rows = (await again.engine.find('pin_order', SYS)).map((row: any) => row.name).sort();
    await again.kernel.shutdown();
    return { answer: await answer, rows };
  }

  it('is stored whole', async () => {
    expect(await shutDownInsideAUnit('stored', () => {})).toEqual({ answer: 'stored', rows: ['first', 'second'] });
  }, TIMEOUT);

  it('is undone whole when it fails', async () => {
    expect(await shutDownInsideAUnit('undone', () => { throw new Error('undo both'); })).toEqual({ answer: 'undo both', rows: [] });
  }, TIMEOUT);
});

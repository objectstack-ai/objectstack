// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46946] The time the database spends building an index does not count
 * against the start of `ObjectQLPlugin`, and a start that is stuck still ends.
 *
 * The real kernel and the real plugin over a driver double, on a clock moved by
 * hand. The driver says how long its builds were under way through
 * `concurrentIndexState.heldOutMs`, the name `SqlDriver` carries it under. That
 * the reading is true of a live PostgreSQL is
 * `packages/drivers/driver-sql/src/sql-driver-46946-index-build-start.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import type { ServiceObject } from '@objectstack/spec/data';
import type { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';

const OBJECT = 'big_table';
const MINUTE = 60_000;

interface Boot {
  /** How long the sync of the one object takes. */
  syncMs: number;
  /** For how much of it the driver says a build was under way; absent on a driver that says nothing. */
  buildMs?: number;
  /** Builds the same driver instance did for an earlier kernel. */
  earlierMs?: number;
  /** A `objectql:schema-synced` handler that never settles. */
  hangs?: boolean;
  startupTimeout?: number;
}

async function boot({ syncMs, buildMs, earlierMs = 0, hangs, startupTimeout }: Boot) {
  let syncBegan: number | undefined;
  const heldOutMs = () => earlierMs + (syncBegan === undefined ? 0 : Math.min(Date.now() - syncBegan, buildMs ?? 0));
  const driver = {
    name: 'default', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async find() { return []; }, async findOne() { return null; }, async count() { return 0; },
    async syncSchema(table: string) {
      if (table !== OBJECT) return;
      syncBegan ??= Date.now();
      await new Promise((resolve) => setTimeout(resolve, syncMs));
    },
    ...(buildMs === undefined ? {} : { concurrentIndexState: { heldOutMs } }),
  };
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  const provider: Plugin = {
    name: 'driver-double', type: 'driver', version: '1.0.0',
    init: async (ctx: PluginContext) => { ctx.registerService('driver.default', driver); },
  };
  await kernel.use(provider);
  await kernel.use(new ObjectQLPlugin(startupTimeout === undefined ? {} : { startupTimeout }));
  const app: Plugin = {
    name: 'the-app', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: PluginContext) => {
      const object = { name: OBJECT, label: 'Big', fields: { title: { type: 'text', label: 'T' } } } as unknown as ServiceObject;
      ctx.getService<ObjectQL>('objectql').registry.registerObject(object, 'com.test.big');
      if (hangs) ctx.hook('objectql:schema-synced', () => new Promise<void>(() => {}));
    },
  };
  await kernel.use(app);

  const began = Date.now();
  let settled: { ended: string | null; afterMs: number } | undefined;
  void kernel.bootstrap().then(
    () => { settled = { ended: null, afterMs: Date.now() - began }; },
    (e: Error) => { settled = { ended: e.message, afterMs: Date.now() - began }; },
  );
  while (!settled && Date.now() - began < 60 * MINUTE) await vi.advanceTimersByTimeAsync(1_000);
  await vi.runOnlyPendingTimersAsync();
  return settled ?? { ended: 'never settled', afterMs: Infinity };
}

describe('a start in which the database builds indexes (#46946)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('comes up when the builds alone take longer than the limit', async () => {
    const { ended, afterMs } = await boot({ syncMs: 10 * MINUTE, buildMs: 10 * MINUTE });
    expect(ended).toBeNull();
    expect(afterMs).toBeGreaterThanOrEqual(10 * MINUTE);
  });

  it('counts everything else as before: what is left after the build is the limit', async () => {
    expect((await boot({ syncMs: 5 * MINUTE, buildMs: 4 * MINUTE })).ended).toBeNull();
    const over = await boot({ syncMs: 7 * MINUTE, buildMs: 4 * MINUTE });
    expect(over.ended).toContain(`start timeout after ${6 * MINUTE}ms`);
    expect(over.afterMs).toBeLessThan(6 * MINUTE + 2_000);
  });

  it('ends a build that stopped moving, once the limit has passed without it', async () => {
    const { ended } = await boot({ syncMs: 30 * MINUTE, buildMs: 3 * MINUTE });
    expect(ended).toContain(`start timeout after ${5 * MINUTE}ms`);
  });

  it('ends a start that is stuck in a hook, with builds behind it or without', async () => {
    expect((await boot({ syncMs: 0, hangs: true, buildMs: 0 })).ended).toContain(`start timeout after ${2 * MINUTE}ms`);
    expect((await boot({ syncMs: 5 * MINUTE, hangs: true, buildMs: 5 * MINUTE })).ended).toContain(`start timeout after ${7 * MINUTE}ms`);
  });

  it("CONTROL: a driver that reports no builds keeps the limit, the host's own included", async () => {
    expect((await boot({ syncMs: 3 * MINUTE })).ended).toContain(`start timeout after ${2 * MINUTE}ms`);
    expect((await boot({ syncMs: MINUTE, startupTimeout: 5_000 })).ended).toContain('start timeout after 5000ms');
  });

  it("holds the builds out of the host's own limit too", async () => {
    expect((await boot({ syncMs: MINUTE, buildMs: MINUTE, startupTimeout: 5_000 })).ended).toBeNull();
  });

  it('does not credit what the driver built for an earlier kernel', async () => {
    const { ended } = await boot({ syncMs: 10 * MINUTE, buildMs: 0, earlierMs: 30 * MINUTE });
    expect(ended).toContain(`start timeout after ${2 * MINUTE}ms`);
  });
});

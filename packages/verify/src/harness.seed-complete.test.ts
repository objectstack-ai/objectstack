// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #45202: a stack `bootStack` returns is a complete one, however long its seed takes.
//
// A boot gives an app's inline seed a budget (`OS_INLINE_SEED_BUDGET_MS`, 8 s)
// and past it lets the kernel start while the seed goes on in the background.
// That is right for a server; a test that got the stack then read a seed with
// its last rows missing. Here the budget is this file's own 20 ms, and the seed
// is a small one whose second object is held at a gate, so no case waits for a
// real eight seconds. The harness itself neither reads nor sets the budget.
//
// The gate is an engine middleware, so a held write holds no database
// connection: a slow seed lets the rest of the boot go on, as a large one does.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import { AppPlugin, readSeedSettlement } from '@objectstack/runtime';
import type { PluginContext } from '@objectstack/core';
import { warmUpBoot } from './boot-warm-up.testkit.js';
import { bootStack, type VerifyStack } from './harness.js';
import { readSeedOutcome } from './seed-outcome.js';

await warmUpBoot();

const CASE_TIMEOUT = 60_000;
/** Longer than anything a boot does after `kernel:listening`. */
const AFTER_BOOT_MS = 400;

const text = { type: 'text', label: 'Title', required: true };
const object = (name: string) => ({ name, label: name, sharingModel: 'public_read_write', fields: { title: text } });

/** An app that seeds two objects, `<ns>_first` and then `<ns>_last`. */
const app = (ns: string, more: Record<string, unknown> = {}) => ({
  manifest: { id: `com.example.${ns}`, namespace: ns, version: '0.0.1', type: 'app', name: ns },
  objects: [object(`${ns}_first`), object(`${ns}_last`)],
  data: [
    { object: `${ns}_first`, externalId: 'title', records: [{ title: 'One' }, { title: 'Two' }] },
    { object: `${ns}_last`, externalId: 'title', records: [{ title: 'Three' }, { title: 'Four' }] },
  ],
  ...more,
});

type Start = (ctx: PluginContext) => void;
const plugin = (name: string, init: Start, start: Start = () => {}) => ({
  name: `com.example.seed-complete.${name}`,
  version: '0.0.1',
  init: async (ctx: PluginContext) => init(ctx),
  start: async (ctx: PluginContext) => start(ctx),
});

/** Holds every write to `target` until `open()`, or, after a boot, `AFTER_BOOT_MS` past its last phase. */
function hold(target: string, opens: 'after-boot' | 'by-hand' = 'after-boot') {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return {
    open: () => open(),
    plugin: plugin(`hold.${target}`, (ctx) => {
      const engine = ctx.getService('objectql') as {
        registerMiddleware(fn: (op: { object: string; operation: string }, next: () => Promise<void>) => Promise<void>): void;
      };
      engine.registerMiddleware(async (op, next) => {
        if (op.object === target && op.operation === 'insert') await opened;
        await next();
      });
      if (opens === 'after-boot') ctx.hook('kernel:listening', async () => void setTimeout(open, AFTER_BOOT_MS));
    }),
  };
}

/** The lines of the boot's logger that hold `about`. */
function waitLines(about = 'bootStack waits') {
  const lines: string[] = [];
  return {
    lines,
    plugin: plugin('log', (ctx) => {
      const warn = ctx.logger.warn.bind(ctx.logger);
      vi.spyOn(ctx.logger, 'warn').mockImplementation((message: string, ...rest: any[]) => {
        if (message.includes(about)) lines.push(message);
        warn(message, ...rest);
      });
    }),
  };
}

const titles = async (stack: VerifyStack, name: string) => (await stack.rows(name)).map((row) => row.title).sort();

describe('[#45202] bootStack returns once the seed of the app has landed', () => {
  const before = process.env.OS_INLINE_SEED_BUDGET_MS;
  const live: VerifyStack[] = [];
  const boot = async (...args: Parameters<typeof bootStack>) => {
    const stack = await bootStack(...args);
    live.push(stack);
    return stack;
  };

  beforeAll(() => {
    process.env.OS_INLINE_SEED_BUDGET_MS = '20';
  });
  afterEach(async () => {
    vi.useRealTimers();
    for (const stack of live.splice(0)) await stack.stop();
  });
  afterAll(() => {
    if (before === undefined) delete process.env.OS_INLINE_SEED_BUDGET_MS;
    else process.env.OS_INLINE_SEED_BUDGET_MS = before;
  });

  it('a seed past its inline budget is complete, with its owners, and the log says once what the boot waited for', async () => {
    const log = waitLines();
    let followedUp = false;
    const follows = plugin('follows', (ctx) =>
      ctx.hook('app:seeded', () => new Promise<void>((resolve) => {
        setTimeout(() => resolve(void (followedUp = true)), AFTER_BOOT_MS);
      })),
    );
    const stack = await boot(app('sca'), { extraPlugins: [log.plugin, follows, hold('sca_last').plugin] });

    expect(await titles(stack, 'sca_first')).toEqual(['One', 'Two']);
    expect(await titles(stack, 'sca_last')).toEqual(['Four', 'Three']);
    // What follows a seed on `app:seeded` has finished too: the platform's own, and a plugin's.
    expect(followedUp).toBe(true);
    expect((await stack.rows('sca_last')).map((row) => Boolean(row.owner_id))).toEqual([true, true]);
    expect(log.lines).toHaveLength(1);
    expect(log.lines[0]).toContain("the seed of 'com.example.sca'");
  }, CASE_TIMEOUT);

  it('two apps in one stack, each with a slow seed: both are complete', async () => {
    const first = hold('scb_last');
    const second = hold('scc_last', 'by-hand');
    const stack = await boot(app('scb'), {
      extraPlugins: [
        first.plugin,
        second.plugin,
        new AppPlugin(app('scc')),
        // The second seed goes on only when the first one has settled.
        plugin('order', (ctx) => ctx.hook('app:seeded', async () => second.open())),
      ],
    });

    expect(await titles(stack, 'scb_last')).toEqual(['Four', 'Three']);
    expect(await titles(stack, 'scc_last')).toEqual(['Four', 'Three']);
  }, CASE_TIMEOUT);

  it('a slow seed that fails is reported as a fast one is, and the boot returns', async () => {
    const refuse = (ns: string) => ({
      hooks: [{
        name: `${ns}_gate`, label: 'Gate', object: `${ns}_last`, events: ['beforeInsert'],
        body: { language: 'js', source: "if (ctx.input.title === 'Four') throw new Error('no');", capabilities: [] },
      }],
    });
    const slow = await boot(app('scd', refuse('scd')), { extraPlugins: [hold('scd_last').plugin] });
    process.env.OS_INLINE_SEED_BUDGET_MS = '8000';
    let fast: VerifyStack;
    try {
      fast = await boot(app('sce', refuse('sce')));
    } finally {
      process.env.OS_INLINE_SEED_BUDGET_MS = '20';
    }

    expect(await titles(slow, 'scd_last')).toEqual(['Three']);
    const { sources, ...report } = await readSeedOutcome(slow);
    const { sources: fastSources, ...fastReport } = await readSeedOutcome(fast);
    expect(report).toEqual(fastReport);
    expect(report).toMatchObject({ status: 'loaded', totals: { inserted: 3, rejected: 1 }, hardFailures: 1 });
    expect(sources).toEqual([{ ...fastSources[0], source: 'com.example.scd' }]);
  }, CASE_TIMEOUT);

  it('an app with no seed, and a multi-tenant boot, which runs none, wait for nothing', async () => {
    const log = waitLines();
    const none = await boot(app('scf', { data: undefined }), { extraPlugins: [log.plugin] });
    expect(readSeedSettlement(none.kernel)).toBeUndefined();

    const tenantLog = waitLines();
    const tenants = await boot(app('scg'), { multiTenant: 'posture-only', extraPlugins: [tenantLog.plugin] });
    expect(readSeedSettlement(tenants.kernel)).toEqual({ pending: 1, inFlight: 0, suppressed: ['multi-tenant-replay'] });
    expect([...log.lines, ...tenantLog.lines]).toEqual([]);
  }, CASE_TIMEOUT);

  it('an `app:seeded` handler that throws does not hold the boot, and the log says so', async () => {
    const log = waitLines('without it');
    const throws = plugin('throws', (ctx) =>
      ctx.hook('app:seeded', async () => {
        // The harness's own limit on this part, passed without waiting for it.
        await vi.advanceTimersByTimeAsync(250);
        setTimeout(() => void vi.advanceTimersByTimeAsync(60_000), 0);
        throw new Error('a handler of the app failed');
      }),
    );
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const stack = await boot(app('sch'), { extraPlugins: [log.plugin, throws, hold('sch_last').plugin] });

    expect(await titles(stack, 'sch_last')).toEqual(['Four', 'Three']);
    expect(log.lines).toHaveLength(1);
  }, CASE_TIMEOUT);

  it('a kernel that stops while the boot waits fails the boot, and the configuration may boot again', async () => {
    const config = app('sci');
    const held = hold('sci_last', 'by-hand');
    const log = waitLines();
    const stops = plugin('stops', (ctx) =>
      ctx.hook('kernel:listening', async () => {
        setTimeout(() => void (ctx.getKernel() as unknown as { shutdown(): Promise<void> }).shutdown(), AFTER_BOOT_MS);
      }),
    );
    await expect(boot(config, { extraPlugins: [log.plugin, stops, held.plugin] })).rejects.toThrow(
      "the kernel of 'com.example.sci' stopped while bootStack waited for its seed to finish",
    );
    held.open();
    expect(log.lines).toHaveLength(1);

    const again = await boot(config);
    expect(await titles(again, 'sci_last')).toEqual(['Four', 'Three']);
  }, CASE_TIMEOUT);
});

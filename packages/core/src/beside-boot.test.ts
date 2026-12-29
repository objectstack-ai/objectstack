// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A pass that runs beside its boot phase (`beside-boot.ts`), on both real
// kernels: what waits for it, what does not, a failure and a refused boot.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { runBesideBoot } from './beside-boot.js';
import { ObjectKernel } from './kernel.js';
import { LiteKernel } from './lite-kernel.js';
import type { Plugin, PluginContext } from './types.js';

const kernels: Array<ObjectKernel | LiteKernel> = [];
afterEach(async () => {
  for (const kernel of kernels.splice(0)) if (kernel.getState() === 'running') await kernel.shutdown();
});

const plugin = (name: string, start: (ctx: PluginContext) => void): Plugin => ({
  name, version: '1.0.0', async init() {}, async start(ctx) { start(ctx); },
});

const KERNELS = {
  ObjectKernel: () => new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false, skipSystemValidation: true }),
  LiteKernel: () => new LiteKernel({ logger: { level: 'silent' } }),
};

const deferred = () => {
  let release!: () => void;
  const until = new Promise<void>((resolve) => { release = resolve; });
  return { until, release };
};

describe.each(Object.keys(KERNELS) as Array<keyof typeof KERNELS>)('runBesideBoot on %s', (kind) => {
  async function kernelOf(...plugins: Plugin[]) {
    const kernel = KERNELS[kind]();
    kernels.push(kernel);
    for (const p of plugins) await kernel.use(p);
    return kernel;
  }

  it.each([
    ['kernel:ready', 'kernel:bootstrapped'],
    ['kernel:bootstrapped', 'kernel:listening'],
  ] as const)('a pass of %s lets the next handler run, and ends before %s', async (phase, next) => {
    const seen: string[] = [];
    const gate = deferred();
    const kernel = await kernelOf(plugin('one', (c) => {
      c.hook(phase, () => {
        void runBesideBoot(c, phase, 'pass', async () => { seen.push('pass started'); await gate.until; seen.push('pass ended'); });
      });
      // The pass cannot end until this handler opens the gate: a phase that ran them one by one would hang.
      c.hook(phase, () => { seen.push('next handler'); gate.release(); });
      c.hook(next, () => { seen.push(next); });
    }));
    await kernel.bootstrap();
    expect(seen).toEqual(['pass started', 'next handler', 'pass ended', next]);
  });

  it('a handler that needs the pass awaits it', async () => {
    const seen: string[] = [];
    const kernel = await kernelOf(plugin('one', (c) => {
      let pass: Promise<void> | undefined;
      c.hook('kernel:ready', () => {
        pass = runBesideBoot(c, 'kernel:ready', 'pass', async () => { await new Promise((r) => setTimeout(r, 5)); seen.push('pass'); });
      });
      c.hook('kernel:ready', async () => { await pass; seen.push('dependent'); });
    }));
    await kernel.bootstrap();
    expect(seen).toEqual(['pass', 'dependent']);
  });

  it('logs a failed pass by name at warn, and the boot goes on', async () => {
    let warn!: ReturnType<typeof vi.spyOn>;
    const after = vi.fn();
    const kernel = await kernelOf(plugin('one', (c) => {
      warn = vi.spyOn(c.logger, 'warn');
      c.hook('kernel:ready', () => { void runBesideBoot(c, 'kernel:ready', 'broken pass', () => { throw new Error('store is gone'); }); });
      c.hook('kernel:listening', after);
    }));
    await kernel.bootstrap();
    expect(warn.mock.calls.filter(([, meta]: unknown[]) => (meta as { task?: string } | undefined)?.task === 'broken pass'))
      .toEqual([[expect.stringContaining("'broken pass'"), { task: 'broken pass', error: 'store is gone' }]]);
    expect(after).toHaveBeenCalledTimes(1);
  });
});

it('a boot that another handler refuses still fails, whatever a pass is doing', async () => {
  const gate = deferred();
  const kernel = KERNELS.ObjectKernel();
  await kernel.use(plugin('one', (c) => {
    c.hook('kernel:ready', () => { void runBesideBoot(c, 'kernel:ready', 'pass', () => gate.until); });
    c.hook('kernel:ready', () => { throw new Error('refused'); });
  }));
  await expect(kernel.bootstrap()).rejects.toThrow('refused');
  gate.release();
});

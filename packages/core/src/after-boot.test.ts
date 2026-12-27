// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The after-boot queue (`after-boot.ts`) on a real kernel: what the boot waits
// for, the order, a failure, a late hand-over and a shutdown.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { afterBootSettled, runAfterBoot } from './after-boot.js';
import { ObjectKernel } from './kernel.js';
import type { Plugin, PluginContext } from './types.js';

const kernels: ObjectKernel[] = [];
afterEach(async () => {
  for (const kernel of kernels.splice(0)) if (kernel.getState() === 'running') await kernel.shutdown();
});

const plugin = (name: string, start: (ctx: PluginContext) => void): Plugin => ({
  name, version: '1.0.0', async init() {}, async start(ctx) { start(ctx); },
});

async function kernelOf(...plugins: Plugin[]) {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false, skipSystemValidation: true });
  kernels.push(kernel);
  for (const p of plugins) await kernel.use(p);
  return kernel;
}

const deferred = () => {
  let release!: () => void;
  const until = new Promise<void>((resolve) => { release = resolve; });
  return { until, release };
};

describe('runAfterBoot', () => {
  it('starts nothing before every kernel:bootstrapped handler has ended, and the boot does not wait for it', async () => {
    const seen: string[] = [];
    const gate = deferred();
    let ctx!: PluginContext;
    const kernel = await kernelOf(plugin('reporter', (c) => {
      ctx = c;
      runAfterBoot(c, 'slow report', async () => { seen.push('report started'); await gate.until; seen.push('report ended'); });
      c.hook('kernel:ready', async () => { seen.push('ready'); });
      c.hook('kernel:bootstrapped', async () => { await Promise.resolve(); seen.push('bootstrapped'); });
    }));

    // The report cannot end until the gate opens, so a boot that awaited it would hang here.
    await kernel.bootstrap();
    expect(seen.slice(0, 2)).toEqual(['ready', 'bootstrapped']);
    expect(seen).not.toContain('report ended');

    gate.release();
    await afterBootSettled(ctx);
    expect(seen).toEqual(['ready', 'bootstrapped', 'report started', 'report ended']);
  });

  it('is one queue for the whole kernel: tasks of two plugins run one after another, in hand-over order', async () => {
    const seen: string[] = [];
    const contexts: PluginContext[] = [];
    const task = (name: string) => async () => { seen.push(`${name} in`); await new Promise((r) => setTimeout(r, 5)); seen.push(`${name} out`); };
    const kernel = await kernelOf(
      plugin('one', (c) => { contexts.push(c); runAfterBoot(c, 'one', task('one')); }),
      plugin('two', (c) => { contexts.push(c); runAfterBoot(c, 'two', task('two')); }),
    );
    await kernel.bootstrap();
    for (const c of contexts) await afterBootSettled(c);
    expect(seen).toEqual(['one in', 'one out', 'two in', 'two out']);
  });

  it('logs a failed task by name at warn, and runs the next one', async () => {
    const after = vi.fn();
    let ctx!: PluginContext;
    let warn!: ReturnType<typeof vi.spyOn>;
    const kernel = await kernelOf(plugin('reporter', (c) => {
      ctx = c;
      warn = vi.spyOn(c.logger, 'warn');
      runAfterBoot(c, 'broken report', () => { throw new Error('store is gone'); });
      runAfterBoot(c, 'next report', after);
    }));
    await kernel.bootstrap();
    await afterBootSettled(ctx);
    expect(warn.mock.calls.filter(([, meta]: unknown[]) => (meta as { task?: string } | undefined)?.task === 'broken report'))
      .toEqual([[expect.stringContaining("'broken report'"), { task: 'broken report', error: 'store is gone' }]]);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it('runs a task handed over after the boot', async () => {
    const late = vi.fn();
    let ctx!: PluginContext;
    const kernel = await kernelOf(plugin('reporter', (c) => { ctx = c; runAfterBoot(c, 'first', () => undefined); }));
    await kernel.bootstrap();
    await afterBootSettled(ctx);
    runAfterBoot(ctx, 'late', late);
    await afterBootSettled(ctx);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('runs the first task of a kernel that is already past its boot', async () => {
    const late = vi.fn();
    let ctx!: PluginContext;
    const kernel = await kernelOf(plugin('late', (c) => { ctx = c; }));
    await kernel.bootstrap();
    runAfterBoot(ctx, 'late', late);
    await afterBootSettled(ctx);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('runs nothing on a kernel that withholds its boot-phase hooks', async () => {
    const report = vi.fn();
    let ctx!: PluginContext;
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false, skipSystemValidation: true, bootPhaseHooks: false });
    kernels.push(kernel);
    await kernel.use(plugin('reporter', (c) => { ctx = c; runAfterBoot(c, 'report', report); }));
    await kernel.bootstrap();
    await afterBootSettled(ctx);
    expect(report).not.toHaveBeenCalled();
  });

  it('a shutdown lets the running task end and drops the ones still waiting', async () => {
    const seen: string[] = [];
    const gate = deferred();
    const kernel = await kernelOf(plugin('reporter', (c) => {
      runAfterBoot(c, 'running', async () => { await gate.until; seen.push('running ended'); });
      runAfterBoot(c, 'waiting', () => { seen.push('waiting ran'); });
      c.hook('kernel:shutdown', () => { seen.push('next shutdown handler'); });
    }));
    await kernel.bootstrap();
    await new Promise((r) => setTimeout(r, 0));
    const stopped = kernel.shutdown();
    gate.release();
    await stopped;
    expect(seen).toEqual(['running ended', 'next shutdown handler']);
  });
});

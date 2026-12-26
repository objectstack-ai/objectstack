// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { LiteKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { RECONCILE_JOB } from '../knowledge-build.js';
import { RECONCILE_JOB_LABELS, contributeKnowledgeJobNames } from '../knowledge-job-names.js';
import { KnowledgeServicePlugin } from '../knowledge-service-plugin.js';

/** A context that runs its `kernel:ready` hooks on demand, over `i18n` or no i18n service. */
function context(i18n?: unknown) {
  const hooks: Array<() => Promise<void>> = [];
  const ctx = {
    hook: (name: string, fn: () => Promise<void>) => { if (name === 'kernel:ready') hooks.push(fn); },
    getService: (name: string) => {
      if (name !== 'i18n' || !i18n) throw new Error(`Service '${name}' not found`);
      return i18n;
    },
  };
  return { ctx: ctx as never, ready: async () => { for (const fn of hooks) await fn(); } };
}

/**
 * #45905 — Setup's Job Runs list looks the job up under `jobName_` and its
 * STORED name, so a renamed job without its entry reads as a machine name again.
 */
describe('#45905 — the reconcile job has a name in every shipped language', () => {
  it('loads eleven names under the id of the stored name', async () => {
    const loaded: Array<[string, unknown]> = [];
    const { ctx, ready } = context({ loadTranslations: (locale: string, data: unknown) => loaded.push([locale, data]) });
    contributeKnowledgeJobNames(ctx);
    await ready();
    expect(loaded).toEqual(
      Object.entries(RECONCILE_JOB_LABELS).map(([locale, label]) => [locale, { messages: { [`jobName_${RECONCILE_JOB}`]: label } }]),
    );
    expect(new Set(Object.values(RECONCILE_JOB_LABELS)).size).toBe(11);
  });

  it('does nothing where no i18n service is composed', async () => {
    const { ctx, ready } = context();
    contributeKnowledgeJobNames(ctx);
    await expect(ready()).resolves.toBeUndefined();
  });

  it('is loaded by a kernel that starts the knowledge plugin', async () => {
    const loaded = new Map<string, unknown>();
    const i18nPlugin: Plugin = {
      name: 'test.fake.i18n',
      version: '1.0.0',
      type: 'standard',
      init: async (ctx: PluginContext) => {
        ctx.registerService('i18n', {
          loadTranslations: (locale: string, data: { messages?: Record<string, unknown> }) => {
            const name = data.messages?.[`jobName_${RECONCILE_JOB}`];
            if (name) loaded.set(locale, name);
          },
        });
      },
    };
    const kernel = new LiteKernel();
    kernel.use(i18nPlugin);
    kernel.use(new KnowledgeServicePlugin());
    await kernel.bootstrap();
    try {
      expect(Object.fromEntries(loaded)).toEqual(RECONCILE_JOB_LABELS);
    } finally {
      await kernel.shutdown();
    }
  });
});

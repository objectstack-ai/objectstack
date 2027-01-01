// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import type { IClusterService, LockHandle } from '@objectstack/spec/contracts';
import { ClusterServicePlugin } from './cluster-service-plugin.js';

describe('ClusterServicePlugin on shutdown', () => {
    it('keeps the cluster open until the plugins that came after it have stopped', async () => {
        let atStop = 'never stopped';
        const kernel = new LiteKernel({ logger: { level: 'silent' } });
        await kernel.use(new ClusterServicePlugin());
        let held: LockHandle | null = null;
        await kernel.use({
            name: 'com.example.lock-holder',
            version: '1.0.0',
            init: async () => {},
            start: async (ctx) => {
                held = await ctx.getService<IClusterService>('cluster').lock.acquire('work', { ttlMs: 60_000 });
            },
            destroy: async () => {
                atStop = await held!.renew(60_000).then(() => 'still held', (error: Error) => error.message);
            },
        });
        await kernel.bootstrap();
        await kernel.shutdown();
        expect(atStop).toBe('still held');
        expect(held!.isHeld()).toBe(false);
    });
});

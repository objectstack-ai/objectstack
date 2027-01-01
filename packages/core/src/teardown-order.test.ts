// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from './kernel';
import { LiteKernel } from './lite-kernel';
import type { Plugin } from './types';

/** The two plugins of the platform whose `destroy()` closes a database. */
const DEFAULT_DATASOURCE = 'com.objectstack.runtime.default-datasource';
const DATASOURCE_ADMIN = 'com.objectstack.service-datasource-admin';

function plugins(stopped: string[]): Plugin[] {
    return ['engine', 'writer', DEFAULT_DATASOURCE, 'reader', DATASOURCE_ADMIN].map((name) => ({
        name,
        version: '1.0.0',
        init: async () => {},
        destroy: async () => { stopped.push(name); },
    }));
}

/** Reverse order, except that what closes a database comes last. */
const EXPECTED = ['reader', 'writer', 'engine', DATASOURCE_ADMIN, DEFAULT_DATASOURCE];

const objectKernel = (shutdownTimeout?: number) => new ObjectKernel({
    logger: { level: 'silent' },
    gracefulShutdown: false,
    skipSystemValidation: true,
    ...(shutdownTimeout === undefined ? {} : { shutdownTimeout }),
});

describe('the database closes last at every teardown', () => {
    it.each([
        ['ObjectKernel', () => objectKernel()],
        ['LiteKernel', () => new LiteKernel({ logger: { level: 'silent' } })],
    ])('%s.shutdown()', async (_name, create) => {
        const stopped: string[] = [];
        const kernel = create();
        for (const plugin of plugins(stopped)) await kernel.use(plugin);
        await kernel.bootstrap();
        await kernel.shutdown();
        expect(stopped).toEqual(EXPECTED);
    });

    it('the rollback of a failed boot', async () => {
        const stopped: string[] = [];
        const kernel = objectKernel();
        for (const plugin of plugins(stopped)) await kernel.use(plugin);
        await kernel.use({
            name: 'refuses',
            version: '1.0.0',
            init: async (ctx) => { ctx.hook('kernel:ready', async () => { throw new Error('refused'); }); },
        });
        await expect(kernel.bootstrap()).rejects.toThrow('refused');
        expect(stopped).toEqual(EXPECTED);
    });
});

describe('a teardown that times out says what it was waiting for', () => {
    it.each([
        ['the plugin whose destroy() hangs', "plugin 'hangs' to stop", (hang: Promise<void>, kernel: ObjectKernel) =>
            kernel.use({ name: 'hangs', version: '1.0.0', init: async () => {}, destroy: () => hang })],
        ['an onShutdown() handler', 'an onShutdown() handler', async (hang: Promise<void>, kernel: ObjectKernel) =>
            kernel.onShutdown(() => hang)],
    ] as const)('%s', async (_name, named, arrange) => {
        let release!: () => void;
        const hang = new Promise<void>((resolve) => { release = resolve; });
        const kernel = objectKernel(20);
        const error = vi.spyOn((kernel as unknown as { logger: { error(message: string): void } }).logger, 'error');
        await arrange(hang, kernel);
        await kernel.bootstrap();
        try {
            await kernel.shutdown();
            const lines = error.mock.calls.map(([message]) => message).filter((m) => m.startsWith('Shutdown timed out'));
            expect(lines).toHaveLength(1);
            expect(lines[0]).toContain(named);
        } finally {
            release();
        }
    });
});

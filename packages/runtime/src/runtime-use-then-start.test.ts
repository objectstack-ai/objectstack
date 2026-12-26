// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45883 — the form the `Runtime` JSDoc shows, on the REAL kernel:
 * `runtime.use(...)` without `await`, then `await runtime.start()`.
 *
 * `ObjectKernel.use()` is async, so a runtime that drops its promise boots
 * before the plugins are registered. `runtime.test.ts` mocks the kernel and
 * cannot see that; every case here boots one.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { Plugin } from '@objectstack/core';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { AppPlugin } from './app-plugin.js';
import { DriverPlugin } from './driver-plugin.js';
import { Runtime } from './runtime.js';

// `AppPlugin` loads this one with a dynamic `import()` while a case's clock
// runs. Paid here, during collection (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata';

const running: Runtime[] = [];

afterEach(async () => {
    for (const runtime of running.splice(0)) await runtime.getKernel().shutdown();
});

/** A kernel that asks for no platform service, for the cases about registration alone. */
function bareRuntime(): Runtime {
    return new Runtime({ cluster: false, kernel: { skipSystemValidation: true, gracefulShutdown: false } });
}

/** A plugin that records its own `init`. */
function recording(name: string, booted: string[]): Plugin {
    return { name, version: '1.0.0', init: async () => { booted.push(name); } };
}

/** A plugin the kernel refuses to load: its version is not semver. */
function refused(name: string): Plugin {
    return { name, version: 'not-a-version', init: async () => {} };
}

describe('Runtime: use() without await, then start() (objectstack#45883)', () => {
    it('boots the documented form: the engine, a driver and an app', async () => {
        const runtime = new Runtime({ kernel: { gracefulShutdown: false } });
        runtime.use(new ObjectQLPlugin());
        runtime.use(new DriverPlugin(new SqliteWasmDriver({ filename: ':memory:' })));
        runtime.use(new AppPlugin({
            manifest: { id: 'com.example.use_then_start', name: 'use_then_start', version: '1.0.0', type: 'app' },
        }));

        await runtime.start();
        running.push(runtime);

        expect(runtime.getKernel().getState()).toBe('running');
        expect(runtime.getKernel().getService('data')).toBeDefined();
    });

    it('boots every plugin of a chain, in the order it was written', async () => {
        const booted: string[] = [];
        const runtime = bareRuntime();

        await runtime
            .use(recording('com.example.first', booted))
            .use(recording('com.example.second', booted))
            .use(recording('com.example.third', booted))
            .start();
        running.push(runtime);

        expect(booted).toEqual(['com.example.first', 'com.example.second', 'com.example.third']);
    });

    it('start() rejects with the reason a plugin was refused, and does not boot without it', async () => {
        const booted: string[] = [];
        const runtime = bareRuntime();
        runtime.use(refused('com.example.refused')).use(recording('com.example.other', booted));

        await expect(runtime.start()).rejects.toThrow(/Failed to load plugin: com\.example\.refused/);
        // A second attempt does not forget the refusal.
        await expect(runtime.start()).rejects.toThrow(/Failed to load plugin: com\.example\.refused/);

        expect(booted).toEqual([]);
        expect(runtime.getKernel().getState()).toBe('idle');
    });

    it('a plugin added while start() is still waiting is booted too, never dropped in silence', async () => {
        const booted: string[] = [];
        const runtime = bareRuntime();
        runtime.use(recording('com.example.early', booted));

        const started = runtime.start();
        runtime.use(recording('com.example.late', booted));
        await started;
        running.push(runtime);

        expect(booted).toEqual(['com.example.early', 'com.example.late']);
    });
});

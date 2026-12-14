// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `codeProject` is an OBSERVATION of the boot (objectstack#41119): served
 * `true` exactly while a {@link CODE_PROJECT_SERVICE} declaration is
 * registered on the kernel, `false` otherwise, and no host option or
 * `resolveFeatures` key can claim it.
 */

import { describe, it, expect } from 'vitest';
import { RuntimeConfigPlugin, type RuntimeConfigPluginConfig } from './runtime-config-plugin.js';
import { CODE_PROJECT_SERVICE, isCodeProjectDeployment, type CodeProjectDeclaration } from './runtime-config-code-project.js';
import * as entry from './index.js';

type Handler = (...args: any[]) => any;

async function boot(opts: { declaration?: CodeProjectDeclaration; runtimeConfig?: RuntimeConfigPluginConfig }) {
    const handlers = new Map<string, Handler>();
    const app = {
        routes: [] as Array<{ method: string; path: string }>,
        get: (path: string, handler: Handler) => { handlers.set(`GET ${path}`, handler); },
        use: () => {},
    };
    const server = { getRawApp: () => app, async listen() {}, async close() {} };
    const services: Record<string, unknown> = { 'http-server': server, 'http.server': server };
    if (opts.declaration) services[CODE_PROJECT_SERVICE] = opts.declaration;
    const hooks: Array<() => Promise<void>> = [];
    const ctx: any = {
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        registerService: (name: string, value: unknown) => { services[name] = value; },
        getService: (name: string) => {
            if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
            return services[name];
        },
        hook: (event: string, fn: () => Promise<void>) => { if (event === 'kernel:ready') hooks.push(fn); },
    };
    const plugin = new RuntimeConfigPlugin({ controlPlaneUrl: '', singleEnvironment: true, ...opts.runtimeConfig });
    await plugin.init(ctx);
    await plugin.start(ctx);
    for (const hook of hooks) await hook();
    const read = async (): Promise<any> => {
        const handler = handlers.get('GET /api/v1/runtime/config');
        if (typeof handler !== 'function') throw new Error('runtime/config was never mounted');
        return handler({ req: { header: () => undefined }, json: (body: any) => body });
    };
    return { read, services };
}

describe('codeProject — observed from the boot (objectstack#41119)', () => {
    it('is true while a code-project declaration is registered', async () => {
        const { read } = await boot({ declaration: { configPath: '/work/app/objectstack.config.ts' } });
        const body = await read();
        expect(body.codeProject).toBe(true);
        // The declaration's path is the server's, never served.
        expect(JSON.stringify(body)).not.toContain('/work/app');
    });

    it('is false, and present, when nothing is registered (the hosted reading)', async () => {
        const { read } = await boot({});
        const body = await read();
        expect(body).toHaveProperty('codeProject', false);
    });

    it('is read per request: a declaration registered after mount is served on the next read', async () => {
        const { read, services } = await boot({});
        expect((await read()).codeProject).toBe(false);
        services[CODE_PROJECT_SERVICE] = { configPath: '/p/objectstack.config.ts' };
        expect((await read()).codeProject).toBe(true);
    });

    it('cannot be claimed by a host policy hook, which only merges into features', async () => {
        const { read } = await boot({ runtimeConfig: { resolveFeatures: () => ({ codeProject: true }) } as any });
        const body = await read();
        expect(body.codeProject).toBe(false);
    });

    it('answers false when the kernel read throws', () => {
        expect(isCodeProjectDeployment({ getService: () => { throw new Error('boom'); } } as any)).toBe(false);
    });

    it('is exported from the package entry, the name the CLI registers under', () => {
        expect(entry.CODE_PROJECT_SERVICE).toBe(CODE_PROJECT_SERVICE);
        expect(entry.isCodeProjectDeployment).toBe(isCodeProjectDeployment);
    });
});

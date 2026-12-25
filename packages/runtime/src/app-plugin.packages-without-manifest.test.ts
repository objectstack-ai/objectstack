// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45221] A stack that carries `packages[]` and no top-level `manifest` is a
 * whole app (ADR-0130 D4: `packages` present is iterated).
 *
 * `AppPlugin` looked for an id and for app content at the top level only, so
 * it took such a stack for an empty environment and registered nothing, with
 * no line in the log: every record door answered 404 "Object … is not
 * registered", under `os dev`, `os serve` and `os verify` alike.
 *
 * The boot half runs the real kernel, engine and SQLite. Its control is the
 * same two packages under a project `manifest`, which always loaded: what
 * loads must be the same with and without it, from BOTH packages. The name
 * half pins which package names the app, and that the order of the list does
 * not decide it.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
// Loaded at module top, not inside a clocked case: `app-plugin.ts` loads it lazily.
import { MetadataPlugin } from '@objectstack/metadata';

const identity = (id: string, type: string, more: Record<string, unknown> = {}) =>
    ({ id, name: id, namespace: 'pwm', version: '1.0.0', type, engines: { protocol: '^19' }, ...more });

/** One package with an object, a hook that writes on it, and one seeded row. */
const body = (id: string, type: string, object: string) => ({
    ...identity(id, type),
    objects: [{
        name: object,
        label: object,
        sharingModel: 'public_read_write',
        // No organization is composed here, and none is the subject.
        tenancy: { enabled: false },
        fields: { title: { type: 'text', label: 'Title' }, stamp: { type: 'text', label: 'Stamp' } },
    }],
    hooks: [{
        name: `${object}_stamp`,
        label: `${object} stamp`,
        object,
        events: ['beforeInsert'],
        body: { language: 'js', source: `ctx.input.stamp = '${object}';`, capabilities: [] },
    }],
    data: [{ object, externalId: 'title', records: [{ title: `${object} seed` }] }],
});

// Listed against both rules: the module first, and the app's id sorting last.
const packages = () => [
    { manifest: body('com.example.pwm.a-module', 'module', 'pwm_order') },
    { manifest: body('com.example.pwm.b-app', 'app', 'pwm_account') },
];

let running: ObjectKernel | undefined;
afterEach(async () => {
    await running?.shutdown();
    running = undefined;
});

/** `warn`, when given, hears every warning of the boot. */
async function boot(bundle: unknown, warn?: (message: string) => void): Promise<ObjectQL> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    if (warn) vi.spyOn((kernel as unknown as { logger: { warn(message: string): void } }).logger, 'warn').mockImplementation(warn);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
    // As `os serve` composes it for a config stack: ahead of the app, reading none of it.
    await kernel.use(new MetadataPlugin({ watch: false, config: { bootstrap: 'lazy' } }));
    await kernel.use(new AppPlugin(bundle));
    await kernel.bootstrap();
    running = kernel;
    return kernel.getService<ObjectQL>('objectql');
}

/** What each package's body put into the running kernel. */
async function loaded(ql: ObjectQL): Promise<Record<string, unknown>> {
    const context = { isSystem: true };
    const seen: Record<string, unknown> = {};
    for (const [object, owner] of [['pwm_order', 'com.example.pwm.a-module'], ['pwm_account', 'com.example.pwm.b-app']]) {
        await ql.insert(object, { title: `${object} new` }, { context });
        const rows = await ql.find(object, { orderBy: [{ field: 'title', order: 'asc' }], context });
        seen[object] = {
            owner: ql.registry.getObject(object)?._packageId,
            installed: ql.registry.getPackage(owner)?.manifest?.id,
            rows: rows.map((row: any) => [row.title, row.stamp]),
        };
    }
    return seen;
}

const BOTH_PACKAGES = {
    pwm_order: {
        owner: 'com.example.pwm.a-module',
        installed: 'com.example.pwm.a-module',
        rows: [['pwm_order new', 'pwm_order'], ['pwm_order seed', 'pwm_order']],
    },
    pwm_account: {
        owner: 'com.example.pwm.b-app',
        installed: 'com.example.pwm.b-app',
        rows: [['pwm_account new', 'pwm_account'], ['pwm_account seed', 'pwm_account']],
    },
};

describe('#45221 — `packages[]` with no top-level `manifest` loads every package', () => {
    it('CONTROL: under a project manifest, both packages load', async () => {
        const ql = await boot({ manifest: identity('com.example.pwm.project', 'app'), packages: packages() });
        expect(await loaded(ql)).toEqual(BOTH_PACKAGES);
    });

    it('without one, both packages load the same: objects, hooks and seed', async () => {
        const ql = await boot({ packages: packages() });
        expect(await loaded(ql)).toEqual(BOTH_PACKAGES);
    });

    it('a top-level hook beside them binds too, and the boot warns that no package declares it', async () => {
        const [module, app] = packages();
        const { hooks, ...hookless } = module.manifest;
        const warn = vi.fn();
        const ql = await boot({ hooks, packages: [{ manifest: hookless }, app] }, warn);

        expect(await loaded(ql)).toEqual(BOTH_PACKAGES);
        const said = warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes('none of its 2 package bodies declare'));
        expect(said).toHaveLength(1);
        expect(said[0]).toContain('carries 1 top-level metadata item(s)');
    });

    it('a package built for another protocol refuses the boot, whichever package names the app', async () => {
        const [module, app] = packages();
        (module.manifest as any).engines = { protocol: '^1' };
        await expect(boot({ packages: [module, app] })).rejects.toMatchObject({ code: 'OS_PROTOCOL_INCOMPATIBLE' });
    });

    it('an entry that is not a package is refused, not taken for an empty environment', async () => {
        await expect(boot({ packages: [{ objects: [] }] })).rejects.toMatchObject({
            code: 'INVALID_ARTIFACT_PACKAGE_ENTRY',
            status: 422,
        });
    });
});

describe('#45221 — which package names an app that has no name of its own', () => {
    const named = (bodies: Array<Record<string, unknown>>, more: Record<string, unknown> = {}) =>
        new AppPlugin({ packages: bodies.map((manifest) => ({ manifest })), ...more }).name;

    it('the app package, before a module whose id sorts first', () => {
        const module = identity('com.example.a', 'module');
        const app = identity('com.example.b', 'app');
        expect(named([module, app])).toBe('plugin.app.com.example.b');
        expect(named([app, module])).toBe('plugin.app.com.example.b');
    });

    it('of several app packages, the id that sorts first, in any order of the list', () => {
        const a = identity('com.example.a', 'app');
        const b = identity('com.example.b', 'app');
        expect(named([b, a])).toBe('plugin.app.com.example.a');
        expect(named([a, b])).toBe('plugin.app.com.example.a');
    });

    it('with no app package, the id that sorts first', () => {
        const a = identity('com.example.a', 'module');
        const b = identity('com.example.b', 'module');
        expect(named([b, a])).toBe('plugin.app.com.example.a');
    });

    it('its version is that package\'s', () => {
        const plugin = new AppPlugin({ packages: [{ manifest: identity('com.example.b', 'app', { version: '2.3.4' }) }] });
        expect(plugin.version).toBe('2.3.4');
    });

    it('a project manifest still names it', () => {
        expect(named([identity('com.example.a', 'app')], { manifest: identity('com.example.z', 'app') }))
            .toBe('plugin.app.com.example.z');
    });

    it('top-level items beside `packages[]` and no manifest are still refused', () => {
        expect(() => named([identity('com.example.a', 'app')], { objects: [{ name: 'pwm_stray' }] }))
            .toThrowError(/has app payload but no manifest\.id/);
    });

    it('`packages: []` is still an empty environment', () => {
        expect(named([])).toBe('plugin.app.empty-empty');
    });
});

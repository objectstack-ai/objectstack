// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `branding` reads the Branding settings, then the deployment's own (#24766,
 * the maintainer's ruling B′ and its amendment).
 *
 *   productName ← branding.workspace_name
 *   logoUrl     ← branding.logo_url
 *   brandColor  ← branding.accent_color
 *
 * A value somebody set wins; a key nobody set falls back to the deployment
 * (`OS_PRODUCT_NAME` / `OS_LOGO_URL` / `OS_BRAND_COLOR`); the read happens on
 * every request, so a save shows on the next load. Under a walled posture the
 * settings service does not list the namespace (`service-settings`' own pin,
 * `settings-branding-posture.pin.test.ts`), and then this anonymous door must
 * not read it at all.
 *
 * The `settings` service here is a stand-in with the real service's contract
 * for the two calls this door makes: `listManifests()` (a trusted in-process
 * caller sees every registered manifest) and `getMany()` answering
 * `{ value, source }` per key, `source: 'default'` for a key nobody set. Its
 * `getMany` ANSWERS even when the namespace is not listed — deliberately, so a
 * door that skipped the listing check would serve the saved values and the
 * walled-posture pin would go red. This package does not depend on
 * `@objectstack/service-settings`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { RuntimeConfigPlugin, type RuntimeConfigPluginConfig } from './runtime-config-plugin.js';

const BRANDING_ENV = [
    'OS_PRODUCT_NAME', 'OS_PRODUCT_SHORT_NAME', 'OS_LOGO_URL', 'OS_BRAND_COLOR',
    'OS_PWA_DESCRIPTION', 'OS_PWA_THEME_COLOR',
] as const;

/** The manifest defaults the real Branding manifest declares (`accent_color` and `logo_url` declare none). */
const MANIFEST_DEFAULTS: Record<string, unknown> = { workspace_name: 'ObjectStack' };

interface Stub {
    /** Whether `listManifests()` lists `branding` — false is the walled posture. */
    offered: boolean;
    /** Values somebody set, by key, with the `source` the service would report. */
    saved: Record<string, { value: unknown; source: string }>;
    /** Make every `getMany` reject. */
    fail?: Error;
    /** Every `getMany` call, in order. */
    calls: Array<{ namespace: string; keys: readonly string[]; ctx: unknown }>;
}

function settingsService(stub: Stub) {
    return {
        listManifests: () => [
            { namespace: 'localization', specifiers: [{ key: 'timezone' }] },
            ...(stub.offered
                ? [{
                    namespace: 'branding',
                    specifiers: [
                        { type: 'group', id: 'identity' }, { key: 'workspace_name' },
                        { type: 'group', id: 'appearance' }, { key: 'accent_color' }, { key: 'logo_url' },
                    ],
                }]
                : []),
        ],
        getMany: async (namespace: string, keys: readonly string[], ctx?: unknown) => {
            stub.calls.push({ namespace, keys, ctx });
            if (stub.fail) throw stub.fail;
            return Object.fromEntries(keys.map((k) => [
                k,
                stub.saved[k] ?? { value: MANIFEST_DEFAULTS[k], source: 'default' },
            ]));
        },
    };
}

/**
 * Mount the plugin on a Hono-shaped raw app, the harness shape of
 * `runtime-config-stage.test.ts`, with a `settings` service when given one.
 * Returns a function serving one request per call, and the warnings.
 */
async function mount(opts: { pluginConfig?: RuntimeConfigPluginConfig; settings?: unknown; services?: Record<string, unknown> } = {}) {
    let handler: ((c: any) => Promise<any>) | undefined;
    const rawApp = {
        routes: [] as Array<{ method: string; path: string }>,
        get(path: string, h: (c: any) => Promise<any>) {
            this.routes.push({ method: 'GET', path });
            if (path === '/api/v1/runtime/config') handler = h;
        },
    };
    const warnings: string[] = [];
    const ctx: any = {
        logger: { info() {}, warn: (m: string) => { warnings.push(String(m)); } },
        getService: (n: string) => {
            if (n === 'http-server') return { getRawApp: () => rawApp };
            if (n === 'settings' && opts.settings) return opts.settings;
            if (opts.services && n in opts.services) return opts.services[n];
            throw new Error(`no ${n}`);
        },
        hooks: [] as Array<() => Promise<void>>,
        hook(_e: string, cb: () => Promise<void>) { this.hooks.push(cb); },
    };
    const plugin = new RuntimeConfigPlugin({ controlPlaneUrl: '', singleEnvironment: true, ...opts.pluginConfig });
    await plugin.start(ctx);
    for (const cb of ctx.hooks) await cb();
    if (!handler) throw new Error('handler not mounted');
    const serve = async (req: { url?: string; headers?: Record<string, string> } = {}) => (await handler!({
        req: { url: req.url, header: (n: string) => req.headers?.[n.toLowerCase()] },
        json: (b: any) => b,
    })).branding;
    return { serve, warnings };
}

const newStub = (over: Partial<Stub> = {}): Stub => ({ offered: true, saved: {}, calls: [], ...over });

describe('RuntimeConfigPlugin — branding from the Branding settings (#24766)', () => {
    const saved: Record<string, string | undefined> = {};
    beforeEach(() => {
        for (const k of BRANDING_ENV) { saved[k] = process.env[k]; delete process.env[k]; }
        process.env.OS_PRODUCT_NAME = 'Env Product';
        process.env.OS_LOGO_URL = 'https://env.test/logo.svg';
        process.env.OS_BRAND_COLOR = '#111111';
    });
    afterEach(() => {
        for (const k of BRANDING_ENV) {
            if (saved[k] === undefined) delete process.env[k];
            else process.env[k] = saved[k];
        }
    });

    describe('under single (the namespace is offered)', () => {
        it('a saved logo URL is the one served', async () => {
            const stub = newStub({ saved: { logo_url: { value: 'https://acme.test/logo.svg', source: 'tenant' } } });
            const { serve } = await mount({ settings: settingsService(stub) });
            expect((await serve()).logoUrl).toBe('https://acme.test/logo.svg');
        });

        it('an unset logo URL falls back to OS_LOGO_URL', async () => {
            const { serve } = await mount({ settings: settingsService(newStub()) });
            expect((await serve()).logoUrl).toBe('https://env.test/logo.svg');
        });

        it('a saved name is the product name; an unset one falls back to OS_PRODUCT_NAME, never the manifest default', async () => {
            const set = await mount({
                settings: settingsService(newStub({ saved: { workspace_name: { value: 'Acme Ops', source: 'tenant' } } })),
            });
            expect((await set.serve()).productName).toBe('Acme Ops');

            // `workspace_name` declares the default 'ObjectStack'; nobody set it.
            const unset = await mount({ settings: settingsService(newStub()) });
            expect((await unset.serve()).productName).toBe('Env Product');
        });

        it('a saved colour is the brand colour; an unset one falls back to OS_BRAND_COLOR', async () => {
            const set = await mount({
                settings: settingsService(newStub({ saved: { accent_color: { value: '#e11d48', source: 'tenant' } } })),
            });
            expect((await set.serve()).brandColor).toBe('#e11d48');

            const unset = await mount({ settings: settingsService(newStub()) });
            expect((await unset.serve()).brandColor).toBe('#111111');
        });

        it('the derived fields follow the served name and colour unless configured themselves', async () => {
            const stub = newStub({
                saved: {
                    workspace_name: { value: 'Acme Ops', source: 'tenant' },
                    accent_color: { value: '#e11d48', source: 'tenant' },
                },
            });
            const derived = await mount({ settings: settingsService(stub) });
            expect(await derived.serve()).toMatchObject({
                productShortName: 'Acme Ops',
                pwaDescription: 'Acme Ops — runtime console',
                pwaThemeColor: '#e11d48',
            });

            process.env.OS_PRODUCT_SHORT_NAME = 'EP';
            process.env.OS_PWA_THEME_COLOR = '#222222';
            const configured = await mount({ settings: settingsService(stub) });
            expect(await configured.serve()).toMatchObject({ productShortName: 'EP', pwaThemeColor: '#222222' });
        });

        it('a saved value outranks the host option too: the option is the deployment default, like the env var', async () => {
            const stub = newStub({ saved: { logo_url: { value: 'https://acme.test/logo.svg', source: 'tenant' } } });
            const { serve } = await mount({
                pluginConfig: { logoUrl: '/host-logo.svg', productName: 'Host Product' },
                settings: settingsService(stub),
            });
            const branding = await serve();
            expect(branding.logoUrl).toBe('https://acme.test/logo.svg');
            // Nobody set a name: the host option stays the fallback, ahead of the env var.
            expect(branding.productName).toBe('Host Product');
        });

        it('reads per request, not once at construction: a save shows on the next load', async () => {
            const stub = newStub();
            const { serve } = await mount({ settings: settingsService(stub) });
            expect((await serve()).productName).toBe('Env Product');
            stub.saved.workspace_name = { value: 'Renamed', source: 'tenant' };
            expect((await serve()).productName).toBe('Renamed');
            // One batched read per request, of the three declared keys, naming no organization.
            expect(stub.calls).toHaveLength(2);
            expect(stub.calls[1]).toEqual({
                namespace: 'branding',
                keys: ['workspace_name', 'logo_url', 'accent_color'],
                ctx: {},
            });
        });

        it('the settings layer\'s own env override counts as set (source env)', async () => {
            const stub = newStub({ saved: { workspace_name: { value: 'Pinned', source: 'env' } } });
            const { serve } = await mount({ settings: settingsService(stub) });
            expect((await serve()).productName).toBe('Pinned');
        });

        it('a read that fails serves the deployment branding and warns once, never a 500', async () => {
            const stub = newStub({ fail: new Error('store down') });
            const { serve, warnings } = await mount({ settings: settingsService(stub) });
            expect(await serve()).toMatchObject({
                productName: 'Env Product', logoUrl: 'https://env.test/logo.svg', brandColor: '#111111',
            });
            await serve();
            const lines = warnings.filter((w) => w.includes('store down'));
            expect(lines).toHaveLength(1);
        });
    });

    describe('`saved` says which served values a Branding setting supplied (#44786)', () => {
        const savedOf = async (over: Partial<Stub>, services?: Record<string, unknown>) =>
            (await (await mount({ settings: settingsService(newStub(over)), services })).serve({ url: 'https://crm.acme.test/api/v1/runtime/config' })).saved;
        const name = { value: 'Acme CRM', source: 'global' };
        const logo = { value: 'https://acme.test/logo.svg', source: 'global' };

        it('each part is judged alone', async () => {
            expect(await savedOf({ saved: { workspace_name: name, logo_url: logo } })).toEqual({ productName: true, logoUrl: true });
            expect(await savedOf({ saved: { workspace_name: name } })).toEqual({ productName: true, logoUrl: false });
            expect(await savedOf({ saved: { logo_url: logo } })).toEqual({ productName: false, logoUrl: true });
        });

        it('a deployment name and logo are not saved ones, nor is a blank value', async () => {
            expect(await savedOf({})).toEqual({ productName: false, logoUrl: false });
            expect(await savedOf({ saved: { workspace_name: { value: '  ', source: 'global' } } })).toEqual({ productName: false, logoUrl: false });
        });

        it('a stored logo its door refuses is not a saved one: the deployment logo is served in its place', async () => {
            const door = { publicAddress: async () => null };
            expect(await savedOf({ saved: { logo_url: logo } }, { 'settings.branding-logo-door': door })).toEqual({ productName: false, logoUrl: false });
        });

        it('nothing is saved where the namespace is not offered, where the read fails and without a settings service', async () => {
            const none = { productName: false, logoUrl: false };
            expect(await savedOf({ offered: false, saved: { workspace_name: name } })).toEqual(none);
            expect(await savedOf({ fail: new Error('down'), saved: { workspace_name: name } })).toEqual(none);
            expect((await (await mount()).serve()).saved).toEqual(none);
        });
    });

    describe('under group / isolated (the namespace is not offered)', () => {
        it('the setting is not served on the anonymous door, and the door never reads it', async () => {
            const stub = newStub({
                offered: false,
                saved: {
                    workspace_name: { value: 'Tenant Org', source: 'tenant' },
                    logo_url: { value: 'https://tenant.test/logo.svg', source: 'tenant' },
                    accent_color: { value: '#abcdef', source: 'tenant' },
                },
            });
            const { serve } = await mount({ settings: settingsService(stub) });
            expect(await serve()).toMatchObject({
                productName: 'Env Product', logoUrl: 'https://env.test/logo.svg', brandColor: '#111111',
            });
            expect(stub.calls).toEqual([]);
        });
    });

    it('with no settings service the deployment branding is served, as before', async () => {
        const { serve } = await mount();
        expect(await serve()).toMatchObject({
            productName: 'Env Product', logoUrl: 'https://env.test/logo.svg', brandColor: '#111111',
            productShortName: 'Env Product', pwaThemeColor: '#111111',
        });
    });
});

describe('RuntimeConfigPlugin — an uploaded logo is handed out as the branding logo door', () => {
    /** The settings plugin's address service, as `branding-logo-door.ts` registers it (no dependency here). */
    const door = {
        publicAddress: (logoUrl: string, origin: string) =>
            /^\/api\/v1\/storage\/files\/[A-Za-z0-9_-]+$/.test(logoUrl) ? `${origin}/api/v1/branding/logo?v=k` : undefined,
    };
    const uploaded = () => settingsService(newStub({
        saved: { logo_url: { value: '/api/v1/storage/files/f_logo', source: 'tenant' } },
    }));

    it('a saved storage path is served as the door, absolute at the request origin, never as the raw storage path', async () => {
        const { serve } = await mount({ settings: uploaded(), services: { 'settings.branding-logo-door': door } });
        const branding = await serve({ url: 'http://acme.test/api/v1/runtime/config', headers: { 'x-forwarded-proto': 'https' } });
        expect(branding.logoUrl).toBe('https://acme.test/api/v1/branding/logo?v=k');
        expect(branding.logoUrl).not.toContain('/storage/files/');
    });

    it('an external logo is served as saved', async () => {
        const stub = newStub({ saved: { logo_url: { value: 'https://cdn.test/l.png', source: 'tenant' } } });
        const { serve } = await mount({ settings: settingsService(stub), services: { 'settings.branding-logo-door': door } });
        expect((await serve({ url: 'http://acme.test/api/v1/runtime/config' })).logoUrl).toBe('https://cdn.test/l.png');
    });

    it('a stored logo the door does not serve is not handed out, as its address or as the storage path', async () => {
        const withheld = { publicAddress: async () => null };
        const { serve } = await mount({ settings: uploaded(), services: { 'settings.branding-logo-door': withheld } });
        const branding = await serve({ url: 'http://acme.test/api/v1/runtime/config' });
        expect(branding.logoUrl ?? '').not.toContain('/storage/files/');
        expect(branding.logoUrl ?? '').not.toContain('/branding/logo');
    });

    it('with no door on the kernel, the saved value is served as before', async () => {
        const { serve } = await mount({ settings: uploaded() });
        expect((await serve({ url: 'http://acme.test/api/v1/runtime/config' })).logoUrl).toBe('/api/v1/storage/files/f_logo');
    });
});

describe('RuntimeConfigPlugin — the host\'s per-request default logo', () => {
    const HOST_LOGO = 'https://host.test/logo.svg';
    const ORG_LOGO = 'https://cloud.test/logos/acme.png';
    type Resolver = NonNullable<RuntimeConfigPluginConfig['resolveDefaultLogoUrl']>;
    const withResolver = (resolveDefaultLogoUrl: Resolver, stub = newStub()) => mount({
        settings: settingsService(stub),
        pluginConfig: { logoUrl: HOST_LOGO, resolveDefaultLogoUrl },
    });

    it('is served when no Branding logo is saved, for the request it was asked about', async () => {
        const byHost: Record<string, string> = { 'acme.test': ORG_LOGO, 'globex.test': 'https://cloud.test/logos/globex.png' };
        const { serve, warnings } = await withResolver(async (c) => byHost[c.req.header('host') ?? '']);
        expect((await serve({ headers: { host: 'acme.test' } })).logoUrl).toBe(ORG_LOGO);
        expect((await serve({ headers: { host: 'globex.test' } })).logoUrl).toBe('https://cloud.test/logos/globex.png');
        // An environment with no logo of its own keeps the host's, silently.
        expect((await serve({ headers: { host: 'initech.test' } })).logoUrl).toBe(HOST_LOGO);
        expect(warnings).toEqual([]);
    });

    it('is served where the Branding namespace is not offered', async () => {
        const { serve } = await withResolver(() => ORG_LOGO, newStub({ offered: false }));
        expect((await serve()).logoUrl).toBe(ORG_LOGO);
    });

    it('a saved Branding logo wins, and the resolver is not asked', async () => {
        let asked = 0;
        const { serve } = await withResolver(
            () => { asked += 1; return ORG_LOGO; },
            newStub({ saved: { logo_url: { value: 'https://acme.test/logo.svg', source: 'tenant' } } }),
        );
        expect((await serve()).logoUrl).toBe('https://acme.test/logo.svg');
        expect(asked).toBe(0);
    });

    it.each([
        ['a relative path', '/logos/acme.png'],
        ['a protocol-relative path', '//cloud.test/logos/acme.png'],
        ['http:', 'http://cloud.test/logos/acme.png'],
        ['data:', 'data:image/svg+xml,SECRET'],
        ['javascript:', 'javascript:alert(1)'],
        ['a value that is not a string', 42 as unknown as string],
    ])('%s is ignored: the host logo is served, with one warning', async (_name, answer) => {
        const { serve, warnings } = await withResolver(() => answer);
        expect((await serve()).logoUrl).toBe(HOST_LOGO);
        expect((await serve()).logoUrl).toBe(HOST_LOGO);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('resolveDefaultLogoUrl');
        // The refused address is not repeated in the log.
        expect(warnings[0]).not.toContain(String(answer));
    });

    it.each<[string, Resolver]>([
        ['throws', () => { throw new Error('control plane down'); }],
        ['rejects', async () => { throw new Error('control plane down'); }],
    ])('a resolver that %s serves the host logo and warns once', async (_name, resolver) => {
        const { serve, warnings } = await withResolver(resolver);
        expect((await serve()).logoUrl).toBe(HOST_LOGO);
        expect((await serve()).logoUrl).toBe(HOST_LOGO);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('control plane down');
    });

    it('without a resolver the host logo is served, as before', async () => {
        const { serve } = await mount({ settings: settingsService(newStub()), pluginConfig: { logoUrl: HOST_LOGO } });
        expect((await serve()).logoUrl).toBe(HOST_LOGO);
    });
});

describe('RuntimeConfigPlugin — the host names each request\'s Branding services (#43846)', () => {
    type Resolver = NonNullable<RuntimeConfigPluginConfig['resolveBrandingServices']>;
    const DEPLOYMENT = { productName: 'Host Product', logoUrl: 'https://host.test/logo.svg', brandColor: '#111111' };
    /** The mounting kernel's own settings hold values: none may ever be served to a request of an environment. */
    const hostStub = () => newStub({
        saved: {
            workspace_name: { value: 'HOST SAVED', source: 'tenant' },
            logo_url: { value: 'https://host-saved.test/logo.svg', source: 'tenant' },
            accent_color: { value: '#999999', source: 'tenant' },
        },
    });
    const environment = (name: string, colour: string, over: Partial<Stub> = {}) => newStub({
        saved: {
            workspace_name: { value: name, source: 'tenant' },
            logo_url: { value: `https://${name}.test/logo.svg`, source: 'tenant' },
            accent_color: { value: colour, source: 'tenant' },
        },
        ...over,
    });
    const withServices = async (resolveBrandingServices: Resolver, config: RuntimeConfigPluginConfig = {}) => {
        const host = hostStub();
        const mounted = await mount({
            settings: settingsService(host),
            services: { 'settings.branding-logo-door': { publicAddress: () => { throw new Error('the host\'s logo door was asked'); } } },
            pluginConfig: { ...DEPLOYMENT, resolveBrandingServices, ...config },
        });
        return { ...mounted, host };
    };
    const at = (host: string) => ({ url: `https://${host}/api/v1/runtime/config`, headers: { host } });

    it('two environments asked at the same time each answer their own name, logo and colour', async () => {
        const stubs: Record<string, Stub> = {
            'acme.test': environment('acme', '#aa0000'),
            'globex.test': environment('globex', '#00bb00'),
        };
        // Neither resolver settles before both requests have asked, and then
        // both settle in one tick, so the two requests interleave from there:
        // services kept on the plugin instead of the request would be the other's.
        const waiting: Array<() => void> = [];
        let asked = 0;
        const { serve, host } = await withServices(async (c) => {
            asked += 1;
            await new Promise<void>((go) => {
                waiting.push(go);
                if (waiting.length === 2) for (const settle of waiting) settle();
            });
            return { settings: settingsService(stubs[c.req.header('host') ?? '']!) };
        });
        const [acme, globex] = await Promise.all([serve(at('acme.test')), serve(at('globex.test'))]);
        expect(acme).toMatchObject({ productName: 'acme', logoUrl: 'https://acme.test/logo.svg', brandColor: '#aa0000' });
        expect(globex).toMatchObject({ productName: 'globex', logoUrl: 'https://globex.test/logo.svg', brandColor: '#00bb00' });
        // Once per request, and the mounting kernel's settings were not read.
        expect(asked).toBe(2);
        expect(host.calls).toEqual([]);
    });

    it('an uploaded logo is handed out through the same environment\'s logo door, at the request origin', async () => {
        const uploaded = (id: string) => newStub({ saved: { logo_url: { value: `/api/v1/storage/files/${id}`, source: 'tenant' } } });
        const door = (key: string) => ({ publicAddress: async (_l: string, origin: string) => `${origin}/api/v1/branding/logo?v=${key}` });
        const { serve } = await withServices(async (c) => {
            const id = (c.req.header('host') ?? '').split('.')[0]!;
            return { settings: settingsService(uploaded(id)), logoDoor: door(id) };
        });
        const [acme, globex] = await Promise.all([serve(at('acme.test')), serve(at('globex.test'))]);
        expect(acme.logoUrl).toBe('https://acme.test/api/v1/branding/logo?v=acme');
        expect(globex.logoUrl).toBe('https://globex.test/api/v1/branding/logo?v=globex');
    });

    it('a stored logo the environment\'s door refuses is not handed out', async () => {
        const { serve } = await withServices(() => ({
            settings: settingsService(newStub({ saved: { logo_url: { value: '/api/v1/storage/files/f_logo', source: 'tenant' } } })),
            logoDoor: { publicAddress: () => null },
        }));
        expect((await serve(at('acme.test'))).logoUrl).toBe(DEPLOYMENT.logoUrl);
    });

    it.each<[string, Resolver]>([
        ['undefined', () => undefined],
        ['null', () => null as unknown as undefined],
        ['services without settings', () => ({})],
    ])('an answer of %s serves the deployment branding, silently, never the mounting kernel\'s saved values', async (_name, resolver) => {
        const { serve, host, warnings } = await withServices(resolver);
        expect(await serve(at('acme.test'))).toMatchObject(DEPLOYMENT);
        expect(host.calls).toEqual([]);
        expect(warnings).toEqual([]);
    });

    it.each<[string, Resolver]>([
        ['throws', () => { throw new Error('no such environment'); }],
        ['rejects', async () => { throw new Error('no such environment'); }],
        ['answers an object that throws when read', () => ({ get settings(): never { throw new Error('no such environment'); } })],
    ])('a resolver that %s does the same, and warns once', async (_name, resolver) => {
        const { serve, host, warnings } = await withServices(resolver);
        expect(await serve(at('acme.test'))).toMatchObject(DEPLOYMENT);
        expect(await serve(at('acme.test'))).toMatchObject(DEPLOYMENT);
        expect(host.calls).toEqual([]);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('no such environment');
    });

    it('failed settings reads warn once per process, good reads of other environments in between or not', async () => {
        const stubs: Record<string, Stub> = {
            'acme.test': environment('acme', '#aa0000'),
            'down.test': environment('down', '#000000', { fail: new Error('store down') }),
        };
        const { serve, warnings } = await withServices((c) => ({ settings: settingsService(stubs[c.req.header('host') ?? '']!) }));
        for (let i = 0; i < 3; i += 1) {
            expect(await serve(at('down.test'))).toMatchObject(DEPLOYMENT);
            expect((await serve(at('acme.test'))).productName).toBe('acme');
        }
        expect(warnings.filter((w) => w.includes('store down'))).toHaveLength(1);
    });

    it('an environment whose wall withholds the namespace serves nothing saved, and its values are not read', async () => {
        const walled = environment('walled', '#abcdef', { offered: false });
        const { serve } = await withServices(() => ({ settings: settingsService(walled) }));
        expect(await serve(at('walled.test'))).toMatchObject(DEPLOYMENT);
        expect(walled.calls).toEqual([]);
    });

    it('the order stays: the environment\'s saved logo, then resolveDefaultLogoUrl, then the deployment\'s', async () => {
        const stubs: Record<string, Stub> = { 'acme.test': environment('acme', '#aa0000') };
        const asked: string[] = [];
        const { serve } = await withServices(
            (c) => { const s = stubs[c.req.header('host') ?? '']; return s ? { settings: settingsService(s) } : undefined; },
            {
                resolveDefaultLogoUrl: (c) => {
                    const h = c.req.header('host') ?? '';
                    asked.push(h);
                    return h === 'globex.test' ? 'https://logos.test/globex.png' : undefined;
                },
            },
        );
        expect((await serve(at('acme.test'))).logoUrl).toBe('https://acme.test/logo.svg');
        expect((await serve(at('globex.test'))).logoUrl).toBe('https://logos.test/globex.png');
        expect((await serve(at('initech.test'))).logoUrl).toBe(DEPLOYMENT.logoUrl);
        expect(asked).toEqual(['globex.test', 'initech.test']);
    });
});

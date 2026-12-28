// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] `POST /api/v1/marketplace/install-local` step 2e'': a package whose
 * extension of a table the sign-in library writes would stop people from
 * signing up is refused `422 VALIDATION_ERROR` before anything is registered,
 * written or synced, on the managed install and on a paired customization
 * package's.
 *
 * What the judge calls a refusal, and that each one really stops a sign-up, is
 * pinned beside the judge and in the dogfood suite. This file pins that
 * the door asks it, with the owner the registry holds, the package's own hooks
 * the engine's value check and its rule check (#44447).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// An install binds the package's handlers through `@objectstack/runtime` (a
// lazy `import()` inside the plugin); its first load is paid here, at module
// top, never inside a clocked `it`.
import '@objectstack/runtime';
import { ApiErrorSchema, BaseResponseSchema, envelopeViolations } from '@objectstack/spec/api';
import { SchemaRegistry } from '@objectstack/objectql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

const ROUTE = '/api/v1/marketplace/install-local';
const APP = 'com.example.crm';
const PEOPLE = 'com.example.people';

/** The installed user table, as its owner declares it: the sign-in library writes it. */
const SYS_USER = {
    name: 'sys_user', label: 'User', managedBy: 'better-auth',
    fields: {
        email: { type: 'email', label: 'Email', required: true },
        name: { type: 'text', label: 'Name', required: true },
        role: { type: 'text', label: 'Role' },
    },
};

type Handler = (c: any) => Promise<any>;

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-sign-up-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

async function mount() {
    const objects = new SchemaRegistry({ multiTenant: false, searchCompanion: false } as never);
    objects.logLevel = 'silent';
    objects.registerObject(structuredClone(SYS_USER) as any, 'com.objectstack.plugin-auth', undefined, 'own');

    const routes = new Map<string, Handler>();
    const rawApp = Object.fromEntries((['get', 'post', 'delete'] as const).map((verb) =>
        [verb, (p: string, h: Handler) => routes.set(`${verb.toUpperCase()} ${p}`, h)]));
    const hooks = new Map<string, any>();
    const register = vi.fn();
    const syncSchemas = vi.fn(async () => undefined);
    const ensureCustomizationPackage = vi.fn();
    const saveMetaItem = vi.fn();
    const services: Record<string, any> = {
        'http-server': { getRawApp: () => rawApp },
        manifest: { register },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas,
            registry: {
                getAllPackages: () => [],
                getNamespaceOwners: () => [],
                getObjectExtensionsOf: () => [],
                getPackage: (id: string) => (id === APP ? { manifest: { id, namespace: 'crm', name: 'CRM', version: '1.2.0' } } : undefined),
                getObject: (name: string) => objects.getObject(name),
                getObjectOwner: (name: string) => objects.getObjectOwner(name),
            },
        }),
        protocol: { ensureCustomizationPackage, saveMetaItem },
    };
    const warn = vi.fn();
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start({
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (services[name] === undefined) throw new Error(`no ${name}`);
            return services[name];
        },
        logger: { info: vi.fn(), warn, error: vi.fn(), debug: vi.fn() },
    } as any);
    await hooks.get('kernel:ready')?.();
    const atBoot = register.mock.calls.length;
    return {
        install: (body: unknown): Promise<{ payload: any; status: number }> => routes.get(`POST ${ROUTE}`)!({
            req: { url: `http://localhost:3000${ROUTE}`, raw: new Request(`http://localhost:3000${ROUTE}`), json: async () => body, param: () => undefined },
            json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
        }),
        /** Every write this door could have made. */
        writes: () => [
            ...register.mock.calls.slice(atBoot), ...syncSchemas.mock.calls, ...ensureCustomizationPackage.mock.calls,
            ...saveMetaItem.mock.calls, ...readdirSync(dir),
        ],
        warnings: () => warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('objectExtensions')),
    };
}

const people = (extension: Record<string, unknown>, rest: Record<string, unknown> = {}) => ({
    id: PEOPLE, name: 'People', version: '1.0.0', namespace: 'people', scope: 'project', type: 'module',
    objectExtensions: [{ extend: 'sys_user', ...extension }], ...rest,
});
const field = (settings: Record<string, unknown>) => ({ fields: { people_code: { type: 'text', label: 'Code', ...settings } } });
const rule = (source: string) => ({
    type: 'script', name: 'people_rule', message: 'Give the person a code', condition: { dialect: 'cel', source },
});

function expectRefused(res: { payload: any; status: number }, packageId: string, findings: Array<[path: string, rule: string]>) {
    expect(res.status, JSON.stringify(res.payload)).toBe(422);
    expect(BaseResponseSchema.safeParse(res.payload).success).toBe(true);
    expect(envelopeViolations(res.payload)).toEqual([]);
    expect(ApiErrorSchema.safeParse(res.payload.error).success).toBe(true);
    expect(res.payload.error.code).toBe('VALIDATION_ERROR');
    expect(res.payload.error.details.refusals.map((r: any) => [r.path, r.rule])).toEqual(findings);
    expect(res.payload.error.message).toContain(`Package '${packageId}' cannot be installed`);
    expect(res.payload.error.message).toContain(findings[0]![0]);
}

describe('install-local 2e\'\' — an extension that would stop people from signing up (#42788)', () => {
    it.each<[string, Record<string, unknown>, string, string]>([
        ['a required field with no default', field({ required: true }), 'objectExtensions[0].fields.people_code', 'required'],
        ['a default its own field refuses', field({ type: 'number', min: 5, defaultValue: 1 }), 'objectExtensions[0].fields.people_code', 'default-refused'],
        ['a unique index over a platform column every new person shares',
            { indexes: [{ name: 'people_ix', fields: ['role'], unique: 'global' }] }, 'objectExtensions[0].indexes[0]', 'unique'],
        ['a validation rule that asks for a value nobody gives at sign-up',
            { ...field({}), validations: [rule('record.people_code == null')] }, 'objectExtensions[0].validations[0]', 'validation'],
    ])('refuses %s, and writes nothing', async (_what, extension, path, rule) => {
        const h = await mount();
        expectRefused(await h.install({ manifest: people(extension) }), PEOPLE, [[path, rule]]);
        expect(h.writes()).toEqual([]);
    });

    it('names each bundled package\'s path, and every refusal', async () => {
        const h = await mount();
        const res = await h.install({
            manifest: {
                id: 'com.example.suite', name: 'Suite', version: '1.0.0', type: 'app', scope: 'project',
                packages: [
                    { manifest: people(field({ required: true })) },
                    { manifest: { ...people(field({ unique: true, defaultValue: 'x' })), id: 'com.example.more', namespace: 'more' } },
                ],
            },
        });
        expectRefused(res, 'com.example.suite', [
            ['packages[0].manifest.objectExtensions[0].fields.people_code', 'required'],
            ['packages[1].manifest.objectExtensions[0].fields.people_code', 'unique'],
        ]);
        expect(h.writes()).toEqual([]);
    });

    it('refuses the paired customization package of an app the same way', async () => {
        const h = await mount();
        const res = await h.install({
            manifest: {
                id: `${APP}.custom`, name: 'CRM (custom)', version: '1.0.0', namespace: 'crm_custom', dependencies: { [APP]: '^1' },
                objectExtensions: [{ extend: 'sys_user', fields: { code__c: { type: 'text', label: 'Code', required: true } } }],
            },
        });
        expectRefused(res, `${APP}.custom`, [['objectExtensions[0].fields.code__c', 'required']]);
        expect(h.writes()).toEqual([]);
    });

    it('CONTROL: the same field with a default installs, with no warning', async () => {
        const h = await mount();
        const res = await h.install({ manifest: people(field({ required: true, defaultValue: 'unset' })) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.warnings()).toEqual([]);
        expect(h.writes()).not.toEqual([]);
    });

    it('a validation rule that may refuse only some people installs, and the log names the rule and what it depends on', async () => {
        const h = await mount();
        const res = await h.install({
            manifest: people({ ...field({}), validations: [rule("!record.email.endsWith('@acme.com')"), rule("record.people_code == 'bad'")] }),
        });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.warnings()).toHaveLength(1);
        expect(h.warnings()[0]).toContain('objectExtensions[0].validations[0]');
        expect(h.warnings()[0]).toContain("It depends on 'email'");
    });

    it('a field the package\'s own beforeInsert hook may fill installs, and the log names the field and the hook', async () => {
        const h = await mount();
        const res = await h.install({
            manifest: people(field({ required: true }), {
                hooks: [{
                    name: 'people_fill_code', object: 'sys_user', events: ['beforeInsert'],
                    body: { language: 'js', source: "ctx.input.data.people_code = 'x';", capabilities: [] },
                }],
            }),
        });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.warnings()).toHaveLength(1);
        expect(h.warnings()[0]).toContain('objectExtensions[0].fields.people_code');
        expect(h.warnings()[0]).toContain('people_fill_code');
    });
});

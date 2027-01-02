// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48213] An app whose code holds records (`lockRows`) is installed on a
 * database that cannot, and the door says which code: on the install, the dry
 * run and at each start. On the SQL databases, whose drivers here are the real
 * ones (none is connected), it says nothing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
const ROUTE = '/api/v1/marketplace/install-local';
const RULE = 'held-read-unsupported';
const APP = 'com.example.mini';
const SHORT = { supports: { shortTransactions: true, lockRowsInShortTransaction: true } };
/** Turso's remote transport with `shortTransactions` off. */
const NONE = { supports: { lockRows: false } };

let dir: string;
let warn: ReturnType<typeof vi.fn>;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-held-reads-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** Start the door on a server whose records are in `driver`'s database, with what it installed before. */
async function start(driver: unknown) {
    const routes = new Map<string, (c: any) => Promise<any>>();
    const held: Bag = {
        manifest: { register: async () => undefined, planUpgrade: async () => ({ plan: {}, environment: {} }) },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas: async () => undefined,
            manifests: new Map(),
            registry: { getAllPackages: () => [], getNamespaceOwners: () => [], getPackage: () => undefined },
            getDriverForObject: () => driver,
            canRequireTransaction: () => true,
        }),
        'http-server': {
            getRawApp: () => ({
                get: () => undefined, delete: () => undefined,
                post: (path: string, handler: (c: any) => Promise<any>) => routes.set(path, handler),
            }),
        },
    };
    warn = vi.fn();
    let ready: (() => Promise<void>) | undefined;
    const kernel = new ObjectKernel({ gracefulShutdown: false } as any);
    const ctx = {
        getKernel: () => kernel,
        hook: (_: string, handler: () => Promise<void>) => { ready = handler; },
        getService: (name: string) => {
            if (held[name] === undefined) throw new Error(`no ${name}`);
            return held[name];
        },
        logger: { info: () => undefined, warn, error: vi.fn() },
    };
    await new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir }).start(ctx as any);
    await ready!();
    return async (body: Bag): Promise<Bag> => {
        const res = await routes.get(ROUTE)!({
            req: { url: `http://localhost${ROUTE}`, raw: new Request(`http://localhost${ROUTE}`), json: async () => body, param: () => undefined },
            json: (payload: unknown, status = 200) => ({ payload, status }),
        });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        return res.payload.data;
    };
}

const body = (source: string) => ({ language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'] });
const HOLD = (api: string) => `await ${api}.object('mini_order').findOne({ where: { name: ctx.input.name }, lockRows: true });`;
const action = (name: string, source: string) => ({
    name, label: name, objectName: 'mini_order', type: 'script', locations: ['list_toolbar'], body: body(source),
});
const app = (extra: Bag = {}) => ({
    manifest: {
        id: APP, namespace: 'mini', version: '1.0.0', type: 'app', name: 'Mini',
        objects: [{ name: 'mini_order', label: 'Order', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }],
        actions: [action('mini_bare', HOLD('ctx.api')), action('mini_in_tx', `await ctx.api.transaction(async (tx) => { ${HOLD('tx')} });`)],
        hooks: [{ name: 'mini_guard', object: 'mini_order', events: ['beforeUpdate'], body: body(HOLD('ctx.api')) }],
        ...extra,
    },
});
const said = (data: Bag) => (data.advisories ?? []).filter((a: Bag) => a.rule === RULE);
const where = (data: Bag) => said(data).map((a: Bag) => a.where);
const logged = () => warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('lockRows'));
const at = (site: string) => `package "${APP}" · ${site} › body`;

describe('[#48213] what an install answers about code that holds records', () => {
    it('with short transactions only: the button outside one and the before* hook', async () => {
        const data = await (await start(SHORT))(app());
        expect(where(data)).toEqual([at('action "mini_bare"'), at('hook "mini_guard"')]);
        expect(said(data)[0]).toMatchObject({ severity: 'warning', packageId: APP, path: 'actions[0].body.source' });
        // `os package install` prints the message and no `where`, so the message says which code.
        expect(said(data)[0].message).toMatch(/^"com\.example\.mini", action "mini_bare" › body: /);
        expect(logged()).toHaveLength(1);
    });

    it('with short transactions off: every body that holds records', async () => {
        expect(where(await (await start(NONE))(app()))).toEqual([at('action "mini_bare"'), at('action "mini_in_tx"'), at('hook "mini_guard"')]);
    });

    it.each(['pg', 'mysql2', 'better-sqlite3'])('nothing on %s', async (client) => {
        const driver = new SqlDriver({ client, connection: client === 'better-sqlite3' ? { filename: ':memory:' } : {}, useNullAsDefault: true } as any);
        const install = await start(driver);
        expect(said(await install({ ...app(), dryRun: true }))).toEqual([]);
        expect(said(await install(app()))).toEqual([]);
        expect(logged()).toEqual([]);
    });

    it('a dry run answers the same and logs nothing; an app that holds nothing gets no key', async () => {
        const install = await start(NONE);
        const dry = said(await install({ ...app(), dryRun: true }));
        expect(logged()).toEqual([]);
        expect(said(await install(app()))).toEqual(dry);
        expect(await install(app({ id: 'com.example.plain', namespace: 'plain', objects: [], actions: [], hooks: [] }))).not.toHaveProperty('advisories');
    });

    it('a start logs one line for the installed app, and none once the database can hold them', async () => {
        await (await start(NONE))(app());
        await start(NONE);
        expect(logged()).toHaveLength(1);
        expect(logged()[0]).toContain(`"${APP}", action "mini_bare" › body: `);
        await start({ supports: { lockRows: true } });
        expect(logged()).toEqual([]);
    });
});

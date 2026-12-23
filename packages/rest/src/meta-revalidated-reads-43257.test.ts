// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43257] The three `/meta` reads the console's metadata client confirms
 * (`cache: 'no-cache'`) instead of downloading again: the type list, a type's
 * list and an item. A browser keeps one answer per URL, whoever is signed in,
 * so the tag alone decides what a person is shown. For each read, every input
 * its answer depends on is changed in turn and the OLD tag is sent, as the
 * browser sends it: the door answers `200` with the new body and another tag.
 * Changed back, the first tag is confirmed again (`304`, no body).
 *
 * The second half keeps a copy per URL, as a browser does, over a real engine
 * and store: after every save, draft, publish and delete the confirmed copy is
 * what a fresh read answers, the draft reads included.
 *
 * Over the real protocol and registry. The `304` shortcut of the list and item
 * doors (the validator memo) has its own pin per input, in
 * `meta-list-memo.test.ts` and `meta-item-memo.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, SchemaRegistry } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataAuditObject, SysMetadataHistoryObject } from '@objectstack/platform-objects/metadata';
import { RestServer } from './rest-server.js';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const CUSTOMER = {
    name: 'crm_customer',
    label: 'Customer',
    fields: { title: { name: 'title', type: 'text', label: 'Title' } },
};
const APP = {
    name: 'crm',
    label: 'CRM',
    navigation: [
        { id: 'nav_customers', type: 'object', objectName: 'crm_customer' },
        { id: 'nav_admin', type: 'page', pageName: 'crm_admin', requiredPermissions: ['crm.admin'] },
    ],
};

interface World {
    caller: { userId: string; tenantId: string; systemPermissions: string[] };
    language: string;
    query: Record<string, string>;
}

function createMockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function host() {
    const registry = new SchemaRegistry();
    registry.registerObject(clone(CUSTOMER) as never, 'pkg_crm', undefined, 'own');
    registry.registerItem('app', clone(APP) as never, 'name' as never, 'pkg_crm');
    registry.registerItem('app', { name: 'hr', label: 'HR', navigation: [] } as never, 'name' as never, 'pkg_hr');
    const engine = { registry, find: async () => [], count: async () => 0 };
    const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map());
    const bundles: Record<string, Record<string, unknown>> = {
        en: {},
        de: {
            objects: { crm_customer: { label: 'Kunde' } },
            apps: { crm: { label: 'Kundenpflege' } },
            metadataForms: { object: { label: 'Objekt' } },
        },
    };
    const i18n = {
        getLocales: () => Object.keys(bundles),
        getTranslations: (locale: string) => bundles[locale] ?? {},
        loadTranslations: (locale: string, data: Record<string, unknown>) => { bundles[locale] = data; },
        getDefaultLocale: () => 'en',
        getFallbackLocale: () => 'en',
        t: (key: string) => key,
    };
    const world: World = {
        caller: { userId: 'ada', tenantId: 'org_1', systemPermissions: ['crm.admin'] },
        language: 'en',
        query: {},
    };
    const rest: any = new RestServer(createMockServer() as never, protocol as never, { api: { requireAuth: false } } as never);
    rest.i18nServiceProvider = async () => i18n;
    rest.resolveExecCtx = async () => clone(world.caller);
    rest.registerRoutes();

    const get = async (path: string, params: Record<string, string>, ifNoneMatch?: string) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        if (!route) throw new Error(`route not registered: GET ${path}`);
        const answer: { status: number; body: any; headers: Record<string, string> } = { status: 200, body: undefined, headers: {} };
        const res: any = {
            status: (code: number) => { answer.status = code; return res; },
            json: (body: unknown) => { answer.body = body; return res; },
            send: (body: unknown) => { answer.body = body; return res; },
            header: (name: string, value: string) => { answer.headers[name] = value; return res; },
        };
        await route.handler({
            method: 'GET', path, params, query: { ...world.query }, body: {},
            headers: {
                'accept-language': world.language,
                ...(ifNoneMatch === undefined ? {} : { 'if-none-match': ifNoneMatch }),
            },
        }, res);
        return answer;
    };
    return { registry, i18n, world, get };
}

type Host = ReturnType<typeof host>;

const READS = {
    'GET /meta': ['/api/v1/meta', {}],
    'GET /meta/app': ['/api/v1/meta/:type', { type: 'app' }],
    'GET /meta/object': ['/api/v1/meta/:type', { type: 'object' }],
    'GET /meta/app/crm': ['/api/v1/meta/:type/:name', { type: 'app', name: 'crm' }],
    'GET /meta/object/crm_customer': ['/api/v1/meta/:type/:name', { type: 'object', name: 'crm_customer' }],
} as const satisfies Record<string, readonly [string, Record<string, string>]>;
type Read = keyof typeof READS;

const anotherUser = (h: Host) => { h.world.caller = { userId: 'bob', tenantId: 'org_1', systemPermissions: [] }; };
const sameUserInAnotherOrganization = (h: Host) => { h.world.caller = { ...h.world.caller, tenantId: 'org_2', systemPermissions: [] }; };
const permissionTakenAway = (h: Host) => { h.world.caller = { ...h.world.caller, systemPermissions: [] }; };
const anotherLanguage = (h: Host) => { h.world.language = 'de'; };
const publishedApp = (h: Host) => {
    h.registry.registerItem('app', { ...clone(APP), label: 'CRM 2' } as never, 'name' as never, 'pkg_crm');
};
const publishedObject = (h: Host) => {
    h.registry.registerObject({ ...clone(CUSTOMER), label: 'Client' } as never, 'pkg_crm', undefined, 'own');
};

const CHANGES: ReadonlyArray<readonly [Read, string, (h: Host) => void]> = [
    ['GET /meta', 'another language', anotherLanguage],
    ['GET /meta/app', 'another user', anotherUser],
    ['GET /meta/app', 'the same user in another organization', sameUserInAnotherOrganization],
    ['GET /meta/app', 'a permission taken away', permissionTakenAway],
    ['GET /meta/app', 'another language', anotherLanguage],
    ['GET /meta/app', 'a publish', publishedApp],
    ['GET /meta/app', '?package=', (h) => { h.world.query = { package: 'pkg_hr' }; }],
    ['GET /meta/object', 'another language', anotherLanguage],
    ['GET /meta/object', 'a publish', publishedObject],
    ['GET /meta/app/crm', 'another user', anotherUser],
    ['GET /meta/app/crm', 'the same user in another organization', sameUserInAnotherOrganization],
    ['GET /meta/app/crm', 'a permission taken away', permissionTakenAway],
    ['GET /meta/app/crm', 'another language', anotherLanguage],
    ['GET /meta/app/crm', 'a publish', publishedApp],
    ['GET /meta/object/crm_customer', 'another language', anotherLanguage],
    ['GET /meta/object/crm_customer', 'a publish', publishedObject],
];

describe('[#43257] a confirmed `/meta` read never answers the old tag for a new answer', () => {
    it.each(Object.keys(READS) as Read[])('%s: `private, no-cache`, a tag, and `304` with no body while nothing changed', async (read) => {
        const h = host();
        const [path, params] = READS[read];
        const first = await h.get(path, params);
        expect(first.status).toBe(200);
        expect(first.headers['Cache-Control']).toBe('private, no-cache');
        expect(first.headers.ETag).toBeTruthy();
        const again = await h.get(path, params, first.headers.ETag);
        expect(again.status).toBe(304);
        expect(again.body).toBeUndefined();
    });

    it.each(CHANGES)('%s: %s', async (read, _name, change) => {
        const h = host();
        const [path, params] = READS[read];
        const first = await h.get(path, params);
        const before = clone(h.world);

        change(h);
        const changed = await h.get(path, params, first.headers.ETag);
        expect(changed.status).toBe(200);
        expect(changed.body).not.toEqual(first.body);
        expect(changed.headers.ETag).not.toBe(first.headers.ETag);

        // A change of the request, undone, is the first answer again.
        if (JSON.stringify(before) !== JSON.stringify(h.world)) {
            Object.assign(h.world, before);
            expect((await h.get(path, params, first.headers.ETag)).status).toBe(304);
        }
    });

    it('GET /meta: a type this server starts to serve', async () => {
        const h = host();
        const first = await h.get('/api/v1/meta', {});
        h.registry.registerItem('zz_custom', { name: 'one' } as never, 'name' as never, 'pkg_crm');
        const changed = await h.get('/api/v1/meta', {}, first.headers.ETag);
        expect(changed.status).toBe(200);
        expect(changed.body).not.toEqual(first.body);
    });

    it('GET /meta/app: a deleted item is gone at once', async () => {
        const h = host();
        const first = await h.get('/api/v1/meta/:type', { type: 'app' });
        h.registry.unregisterItem('app', 'hr');
        const changed = await h.get('/api/v1/meta/:type', { type: 'app' }, first.headers.ETag);
        expect(changed.status).toBe(200);
        expect(JSON.stringify(changed.body)).not.toContain('"hr"');
    });
});

// ── A browser's copy, over a real store ───────────────────────────────────────

const engines: ObjectQL[] = [];
afterEach(async () => {
    while (engines.length) await engines.pop()?.destroy();
});

const TASK = {
    name: 'task',
    label: 'Task',
    fields: { name: { name: 'name', type: 'text' as const, label: 'Name' } },
};
const grid = (label: string) => ({
    name: 'task_grid', label, object: 'task', viewKind: 'list', columns: [{ field: 'name', label: 'Name' }],
});

/** A server over a real engine and store, and one browser that keeps what it is served by URL and confirms it on every use. */
async function browser() {
    const engine = new ObjectQL();
    engines.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    for (const object of [TASK, SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject]) {
        engine.registry.registerObject(object as never, 'pkg_platform');
    }
    await engine.syncSchemas();
    engine.registry.installPackage({ id: 'com.probe', name: 'com.probe', version: '1.0.0', dependencies: { pkg_platform: '*' } } as never, 'authored');

    const protocol = new ObjectStackProtocolImplementation(engine as never);
    const rest: any = new RestServer(createMockServer() as never, protocol as never, { api: { requireAuth: false } } as never);
    let systemPermissions = ['manage_metadata'];
    let userId = 'author';
    rest.objectQLProvider = async () => engine;
    rest.resolveExecCtx = async () => ({ userId, systemPermissions });
    rest.registerRoutes();

    const call = async (method: string, path: string, params: Record<string, string>, query: Record<string, string>, extra: Record<string, unknown> = {}) => {
        const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
        if (!route) throw new Error(`route not registered: ${method} ${path}`);
        const answer: { status: number; body: any; headers: Record<string, string> } = { status: 200, body: undefined, headers: {} };
        const res: any = {
            status: (code: number) => { answer.status = code; return res; },
            json: (body: unknown) => { answer.body = clone(body); return res; },
            send: () => res, end: () => res, setHeader: () => {}, write: () => true,
            header: (name: string, value: string) => { answer.headers[name] = value; return res; },
        };
        await route.handler({ method, path, params, query, headers: {}, ...extra }, res);
        return answer;
    };

    const kept = new Map<string, { etag: string; body: unknown }>();
    /** What the page is given, and whether the server had to send it. */
    const open = async (query: Record<string, string>, name?: string) => {
        const url = JSON.stringify([name ?? null, query]);
        const path = name === undefined ? '/api/v1/meta/:type' : '/api/v1/meta/:type/:name';
        const params: Record<string, string> = name === undefined ? { type: 'view' } : { type: 'view', name };
        const copy = kept.get(url);
        const answer = await call('GET', path, params, query, copy ? { headers: { 'if-none-match': copy.etag } } : {});
        const shown = answer.status === 304 ? copy!.body : answer.body;
        if (answer.status === 200 && answer.headers.ETag) kept.set(url, { etag: answer.headers.ETag, body: answer.body });
        else if (answer.status !== 304) kept.delete(url);
        const fresh = await call('GET', path, params, query);
        return { shown, fresh: fresh.body, sent: answer.status !== 304 };
    };
    const item = { type: 'view', name: 'task_grid' };
    const write = async (method: string, path: string, query: Record<string, string>, body?: unknown) => {
        const answer = await call(method, path, item, { package: 'com.probe', ...query }, { body });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    };
    return {
        open,
        save: (label: string) => write('PUT', '/api/v1/meta/:type/:name', {}, grid(label)),
        saveDraft: (label: string) => write('PUT', '/api/v1/meta/:type/:name', { mode: 'draft' }, grid(label)),
        publish: () => write('POST', '/api/v1/meta/:type/:name/publish', {}, {}),
        remove: () => write('DELETE', '/api/v1/meta/:type/:name', {}),
        signInAs: (user: string, permissions: string[]) => { userId = user; systemPermissions = permissions; },
    };
}

describe('[#43257] a browser that confirms its copy is always shown what a fresh read answers', () => {
    const OPENED: ReadonlyArray<readonly [string, Record<string, string>, string | undefined]> = [
        ['the list', {}, undefined],
        ['the list of one package', { package: 'com.probe' }, undefined],
        ['the list with drafts over it (?preview=draft)', { preview: 'draft' }, undefined],
        ['the item', {}, 'task_grid'],
        ['the item with its draft over it (?preview=draft)', { preview: 'draft' }, 'task_grid'],
        ['the item\'s draft (?state=draft)', { state: 'draft' }, 'task_grid'],
    ];

    it.each(OPENED)('%s, through a save, a draft, a publish and a delete', async (_name, query, name) => {
        const b = await browser();
        const steps: Array<[string, () => Promise<unknown>]> = [
            ['nothing yet', async () => {}],
            ['a save', () => b.save('Grid 1')],
            ['a draft', () => b.saveDraft('Grid 2')],
            ['the draft again', () => b.saveDraft('Grid 3')],
            ['a publish', () => b.publish()],
            ['a delete', () => b.remove()],
        ];
        for (const [step, run] of steps) {
            await run();
            const after = await b.open(query, name);
            expect(after.shown, step).toEqual(after.fresh);
            // …and opened again with nothing changed, the same.
            const again = await b.open(query, name);
            expect(again.shown, `${step}, opened again`).toEqual(again.fresh);
        }
    });

    // [#43686] The cached item's tag was one 32-bit `hash * 31 + char`, which
    // two neighbouring characters leave as it was when the first goes up by 1
    // and the second down by 31: the old tag still answered `304`.
    it.each([
        ['Aa', 'BB'],
        ['Open cases', 'Open casfT'],
        ['\u5f20\u4e09', '\u5f21\u4dea'],
    ])('a label edited from %s to %s is shown at once', async (before, after) => {
        const b = await browser();
        await b.save(before);
        for (const [, query, item] of OPENED) await b.open(query, item);
        await b.save(after);
        for (const [name, query, item] of OPENED) {
            const opened = await b.open(query, item);
            expect(opened.shown, name).toEqual(opened.fresh);
        }
        const item = await b.open({}, 'task_grid');
        expect(JSON.stringify(item.shown)).toContain(after);
    });

    it('moves no body while nothing changed, the draft reads included', async () => {
        const b = await browser();
        await b.save('Grid 1');
        await b.saveDraft('Grid 2');
        for (const [name, query, item] of OPENED) {
            expect((await b.open(query, item)).sent, name).toBe(true);
            expect((await b.open(query, item)).sent, `${name}, again`).toBe(false);
        }
    });

    it('the next person in the same browser is never shown the author\'s drafts', async () => {
        const b = await browser();
        await b.save('Grid 1');
        await b.saveDraft('Secret grid');
        for (const [, query, item] of OPENED) await b.open(query, item);
        b.signInAs('reader', []);
        for (const [name, query, item] of OPENED) {
            const after = await b.open(query, item);
            expect(JSON.stringify(after.shown), name).not.toContain('Secret grid');
            expect(after.shown, name).toEqual(after.fresh);
        }
    });
});

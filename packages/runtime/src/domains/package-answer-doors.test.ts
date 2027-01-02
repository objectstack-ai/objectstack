// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every door that answers a package goes through the one package answer
 * (`createPackageAnswer`, `@objectstack/rest`), and this file lists the doors.
 *
 * The lists are derived, so a new door cannot be left out of them: the
 * `/packages` routes come from `ROUTE_LEDGER`, and every row must be placed in
 * {@link PACKAGE_DOORS} or {@link OTHER_DOORS} with what it answers; the
 * `/meta/:type` reads come from `RestServer`'s own route table and from the
 * same ledger, and each one is driven for the type `package`.
 *
 * Each door is held to three rules: no credential to anyone, an item inside a
 * package as its own type's door serves it, and a package read by the callers
 * `/packages` admits. The stores answer packages exactly as installed, so what
 * is measured is the door and not a redaction upstream of it.
 */

// Pays the source's first dynamic load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, expect, it, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { RestServer } from '@objectstack/rest';
import { HttpDispatcher } from '../http-dispatcher.js';
import { ROUTE_LEDGER } from '../route-ledger.js';
import { createOpenAuthoringRegistry } from './mcp-authoring.js';

const PKG = 'com.acme.mybase';
const SECRET = 'S3CRET';
const PROMPT = 'THE-INSTRUCTIONS';
const ROW = 'A-SEEDED-ROW';

const manifest = () => ({
    id: PKG, name: 'My Base', namespace: 'mybase', version: '1.0.0', type: 'app',
    datasources: [
        { name: 'pg', driver: 'postgres', config: { host: 'h', password: SECRET } },
        { name: 'own', driver: 'com.acme.driver', config: { anything: SECRET } },
    ],
    webhooks: [{ name: 'w', url: 'https://x.test', secret: SECRET }],
    skills: [{ name: 's', label: 'S', instructions: PROMPT }],
    data: [{ object: 'mybase_lead', records: [{ name: ROW }] }],
    devLogins: [{ email: 'a@b.test', password: SECRET }],
});
const settings = () => ({ apiKey: SECRET });

type Held = readonly string[];
const SETUP: Held = ['setup.access'];
const AUTHOR: Held = ['setup.access', 'studio.access', 'manage_metadata', 'manage_platform_settings'];
const callerOf = (systemPermissions: Held) => ({ userId: 'u1', isSystem: false, systemPermissions: [...systemPermissions] });

function installed(): SchemaRegistry {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as unknown as { logLevel: string }).logLevel = 'silent';
    registry.installPackage(manifest() as never, 'authored', settings());
    return registry;
}

/** The protocol's reads, answering what is installed; no write face, so the doors take their registry arm. */
function protocolOver(registry: SchemaRegistry) {
    const items = (type: unknown) => (
        type === 'package' ? registry.getAllPackages() : type === 'skill' ? structuredClone(manifest().skills) : []
    );
    const item = (type: unknown) => (type === 'package' ? structuredClone(registry.getPackage(PKG)) : undefined);
    return {
        getDiscovery: vi.fn(async () => ({ version: 'v0', routes: {} })),
        getMetaTypes: vi.fn(async () => ({ types: ['package', 'skill', 'object'] })),
        getMetaItems: vi.fn(async ({ type }: any) => ({ type, items: structuredClone(items(type)) })),
        getMetaItemsPerPackage: vi.fn(async ({ type }: any) => ({ type, items: structuredClone(items(type)) })),
        getMetaItem: vi.fn(async ({ type, name }: any) => ({ type, name, item: item(type), lock: 'none' })),
        getMetaItemCached: vi.fn(async ({ type }: any) => ({ data: item(type), etag: { value: 'e', weak: false } })),
        getMetaItemLayered: vi.fn(async ({ type }: any) => ({ code: item(type), overlay: null, effective: item(type) })),
        getPublishedMetaItem: vi.fn(async ({ type }: any) => item(type)),
        historyMetaItem: vi.fn(async () => ({ events: [] })),
        diffMetaItem: vi.fn(async () => ({})),
        findReferencesToMeta: vi.fn(async () => ({ references: [] })),
    };
}

interface Answer { status: number; text: string; data: any }

const answerOf = (status: number | undefined, body: any): Answer => ({
    status: status ?? 0, text: JSON.stringify(body ?? null), data: body?.data ?? body,
});

function dispatcher(registry: SchemaRegistry, engine: object = {}) {
    const qlService: any = { registry, manifests: new Map(), ...engine };
    const services: Record<string, unknown> = { objectql: qlService, protocol: protocolOver(registry) };
    const kernel: any = { context: { getService: (name: string) => services[name] ?? null } };
    return new HttpDispatcher(kernel);
}

const contextOf = (held: Held): any => ({ request: {}, environmentId: 'platform', executionContext: callerOf(held) });

// ── The `/packages` family ────────────────────────────────────────────────────

/** Every route that answers a package or its export, and how it is driven. */
const PACKAGE_DOORS: Record<string, { path: string; body?: unknown }> = {
    'GET /packages': { path: '/' },
    'GET /packages/:id': { path: `/${PKG}` },
    'GET /packages/export': { path: '/export' },
    'GET /packages/:id/export': { path: `/${PKG}/export` },
    'POST /packages': {
        path: '/', body: { manifest: { id: PKG, name: 'My Base 2', namespace: 'mybase', version: '1.0.0', type: 'app' }, overwrite: true },
    },
    'PATCH /packages/:id': { path: `/${PKG}`, body: { description: 'd' } },
    'PATCH /packages/:id/enable': { path: `/${PKG}/enable` },
    'PATCH /packages/:id/disable': { path: `/${PKG}/disable` },
};

/** Every other `/packages` route, and what it answers instead of a package. */
const OTHER_DOORS: Record<string, string> = {
    'GET /packages/summary': 'the identity, dependencies and lifecycle state of each package',
    'DELETE /packages/:id': 'the verdict of the delete',
    'POST /packages/:id/publish': 'the verdict of the publish',
    'POST /packages/:id/publish-drafts': 'the verdict of the publish, item by item',
    'POST /packages/:id/discard-drafts': 'the verdict of the discard, item by item',
    'GET /packages/:id/commits': 'the commit trail',
    'POST /packages/:id/commits/:commitId/revert': 'the verdict of the revert',
    'POST /packages/:id/rollback': 'the verdict of the rollback',
    'POST /packages/:id/revert': 'a success flag',
    'GET /packages/:id/customizations': 'the names of what a paired package changes',
    'POST /packages/:id/move-in': 'the verdict of the move, item by item',
    'POST /packages/:id/duplicate': 'the names copied',
    'POST /packages/:id/ensure-customization': 'the id and namespace of the pair',
    'POST /packages/ensure-organization-customization': 'the id and namespace of the package',
};

const driveDispatcher = async (route: string, held: Held, registry = installed()): Promise<Answer> => {
    const door = PACKAGE_DOORS[route];
    const r = await dispatcher(registry).handlePackages(door.path, route.split(' ')[0], door.body as any, {}, contextOf(held));
    return answerOf(r.response?.status, r.response?.body);
};

describe('the `/packages` doors', () => {
    it('are all placed: a route answers a package, or says what it answers instead', () => {
        const routes = ROUTE_LEDGER.filter((row) => row.domain === '/packages').map((row) => row.route).sort();
        expect([...Object.keys(PACKAGE_DOORS), ...Object.keys(OTHER_DOORS)].sort()).toEqual(routes);
    });

    it.each(Object.keys(PACKAGE_DOORS))('%s carries no credential, to an administrator either', async (route) => {
        const { status, text } = await driveDispatcher(route, AUTHOR);
        expect([200, 201]).toContain(status);
        expect(text).toContain(PKG);
        expect(text).not.toContain(SECRET);
    });

    it.each(Object.keys(PACKAGE_DOORS).filter((route) => route.startsWith('GET ')))(
        '%s serves a skill as the skill door serves it', async (route) => {
            expect((await driveDispatcher(route, AUTHOR)).text).toContain(PROMPT);
            const reader = await driveDispatcher(route, SETUP);
            expect(reader.status).toBe(200);
            expect(reader.text).toContain('"skills"');
            expect(reader.text).not.toContain(PROMPT);
        },
    );

    // The seed rows travel with an export (#43948), and with nothing else.
    it.each(Object.keys(PACKAGE_DOORS))('%s carries the starting data if it is an export, and only then', async (route) => {
        for (const held of route.startsWith('GET ') ? [SETUP, AUTHOR] : [AUTHOR]) {
            expect((await driveDispatcher(route, held)).text.includes(ROW)).toBe(route.endsWith('/export'));
        }
    });

    it('keep the verdicts the read doors stamp', async () => {
        const one = await driveDispatcher('GET /packages/:id', SETUP);
        expect(one.data).toMatchObject({ writable: true, disableable: expect.any(Boolean) });
        const list = await driveDispatcher('GET /packages', SETUP);
        expect(list.data.packages[0]).toMatchObject({ writable: true });
    });
});

describe('`defaultDatasourceNotFollowed`', () => {
    const FIELD = 'defaultDatasourceNotFollowed';
    const held = { datasource: 'own_db', objects: ['mybase_lead'], message: 'The records of mybase_lead are in the default database.' };
    /** The engine as `package-datasource-placement.ts` extends it. */
    const placement = {
        [Symbol.for('objectstack.objectql.packageDatasourcePlacement')]: { notFollowed: (id: string) => (id === PKG ? held : undefined) },
    };
    const drive = async (route: string, caller: Record<string, unknown>): Promise<Answer> => {
        const door = PACKAGE_DOORS[route];
        const context = { ...contextOf(AUTHOR), executionContext: { ...callerOf(AUTHOR), ...caller } };
        const r = await dispatcher(installed(), placement).handlePackages(door.path, route.split(' ')[0], door.body as any, {}, context);
        return answerOf(r.response?.status, r.response?.body);
    };
    const RECORD_DOORS = Object.keys(PACKAGE_DOORS).filter((route) => !route.endsWith('/export'));

    it.each(RECORD_DOORS)('%s: the field is answered to a deployment administrator', async (route) => {
        const { status, data } = await drive(route, { posture: 'PLATFORM_ADMIN' });
        expect([200, 201]).toContain(status);
        expect((data.packages?.[0] ?? data)[FIELD]).toEqual(held);
    });

    it.each(Object.keys(PACKAGE_DOORS))('%s: the field is not answered to an organization administrator', async (route) => {
        for (const caller of [{ posture: 'TENANT_ADMIN' }, { posture: 'MEMBER' }, {}]) {
            const { status, text } = await drive(route, caller);
            expect([200, 201]).toContain(status);
            expect(text).toContain(PKG);
            expect(text).not.toContain(FIELD);
            expect(text).not.toContain(held.message);
        }
    });
});

describe('a package answer saved over the same version', () => {
    it('keeps every value the answer withheld, the settings included', async () => {
        const registry = installed();
        const { status } = await driveDispatcher('POST /packages', AUTHOR, registry);
        expect(status).toBe(201);
        const stored = registry.getPackage(PKG) as any;
        expect(stored.manifest).toMatchObject({ name: 'My Base 2', devLogins: manifest().devLogins });
        // A part the author was served and left out is the author's removal.
        expect(stored.manifest).not.toHaveProperty('webhooks');
        expect(stored.settings).toEqual(settings());
    });
});

// ── The `/meta/:type` family ──────────────────────────────────────────────────

function restServer(held: Held) {
    const registry = installed();
    const server = { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn() };
    const rest = new RestServer(server as any, protocolOver(registry) as any, { api: { requireAuth: true } } as any);
    (rest as any).resolveExecCtx = async () => callerOf(held);
    rest.registerRoutes();
    return rest;
}

const isTypedRead = (route: { method: string; path: string }) => route.method === 'GET' && /\/meta\/:type(\/|$)/.test(route.path);
const REST_META_READS: string[] = restServer(AUTHOR).getRoutes().filter(isTypedRead).map((route: any) => route.path);

async function driveRest(path: string, held: Held, query: Record<string, unknown> = {}): Promise<Answer> {
    const route: any = restServer(held).getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
    const captured = { status: 200, body: undefined as any };
    const res: any = {
        status: (code: number) => { captured.status = code; return res; },
        json: (body: any) => { captured.body = body; return res; },
        send: (body: any) => { captured.body = body; return res; },
        end: () => res, header: () => res, setHeader: () => res, headersSent: false,
    };
    await route.handler({ method: 'GET', path, params: { type: 'package', name: PKG }, query, headers: {}, body: {} }, res);
    return answerOf(captured.status, captured.body);
}

async function driveMeta(path: string, held: Held, query: Record<string, unknown> = {}): Promise<Answer> {
    const r = await dispatcher(installed()).handleMetadata(path, contextOf(held), 'GET', undefined, query);
    return answerOf(r.response?.status, r.response?.body);
}

const DISPATCHER_META_READS = ROUTE_LEDGER.map((row) => row.route)
    .filter((route) => /^GET \/meta\/:type(\/|$)/.test(route))
    .map((route) => route.slice('GET /meta'.length).replace(':type', 'package').replace(':ns/:name', PKG).replace(':name', PKG));

const META_READS: Array<[string, (held: Held) => Promise<Answer>]> = [
    ...REST_META_READS.map((path): [string, (held: Held) => Promise<Answer>] => [`RestServer ${path}`, (held) => driveRest(path, held)]),
    ...REST_META_READS.filter((path) => path.endsWith('/:name')).flatMap((path) => ['layers', 'state', 'preview'].map(
        (key): [string, (held: Held) => Promise<Answer>] =>
            [`RestServer ${path}?${key}`, (held) => driveRest(path, held, { [key]: key === 'layers' ? 'true' : 'draft' })],
    )),
    ...DISPATCHER_META_READS.map((path): [string, (held: Held) => Promise<Answer>] => [`dispatcher ${path}`, (held) => driveMeta(path, held)]),
];

describe('the `/meta/package` reads', () => {
    it('are derived from the route tables, the list, the item and its layers among them', () => {
        expect(REST_META_READS.map((path) => path.replace(/^.*\/meta/, ''))).toEqual(
            expect.arrayContaining(['/:type', '/:type/:name', '/:type/:name/published', '/:type/:name/layers']),
        );
        expect(DISPATCHER_META_READS).toEqual(expect.arrayContaining(['/package', `/package/${PKG}`, `/package/${PKG}/published`]));
    });

    it.each(META_READS)('%s is refused to a caller `/packages` refuses', async (_door, drive) => {
        for (const held of [[], ['manage_metadata']]) {
            const { status, text } = await drive(held);
            expect(status).toBe(403);
            expect(text).toContain('PERMISSION_DENIED');
        }
    });

    it.each(META_READS)('%s carries no credential, and a skill as the skill door serves it', async (_door, drive) => {
        const author = await drive(AUTHOR);
        expect(author.text).not.toContain(SECRET);
        const reader = await drive(SETUP);
        expect(reader.text).not.toContain(SECRET);
        expect(reader.text).not.toContain(PROMPT);
        expect(author.text + reader.text).not.toContain(ROW);
        // A door that answers a package answers the same parts to both.
        expect(reader.text.includes('"manifest"')).toBe(author.text.includes('"manifest"'));
    });

    it('answer a package on the list, the item, its published form and its layers', async () => {
        for (const [door, drive] of META_READS) {
            if (door.includes(':ns')) continue;
            if (!/(:type|:type\/:name|\/package|\/published|\/layers|\?layers|package\/com\.acme\.mybase)$/.test(door)) continue;
            expect((await drive(SETUP)).text, door).toContain('"manifest"');
        }
    });
});

// ── The MCP metadata reads ────────────────────────────────────────────────────

describe('the MCP metadata reads of a package', () => {
    const read = async (held: Held) => {
        const registry = installed();
        const tools = createOpenAuthoringRegistry({
            admitted: true, userId: 'u1',
            getProtocol: async () => protocolOver(registry) as never,
            readGate: (protocol) => ({
                resolveCaller: async () => callerOf(held),
                resolveSecurityService: async () => undefined,
                listMetaItems: (type) => protocol.getMetaItems?.({ type }),
                serviceProbe: () => null,
                navPruneLogged: new Set<string>(),
            }),
        });
        const result = await tools.execute(
            { toolCallId: 't', toolName: 'get_metadata_item', input: { type: 'package', name: PKG } },
            { principal: { userId: 'u1', scopes: ['metadata:write'] } } as never,
        );
        return (result.output as { value: string }).value;
    };

    it('carry no credential, and are refused to a caller `/packages` refuses', async () => {
        const served = await read(AUTHOR);
        expect(served).toContain('"manifest"');
        expect(served).not.toContain(SECRET);
        expect(await read(['manage_metadata'])).toContain('PERMISSION_DENIED');
    });
});

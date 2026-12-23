// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0150 D5, epic #31527 child G1 (#31691): `RestServer` serves the
 * qualified by-name read `GET /meta/:type/:ns/:name` (and `_env`) through the
 * item read's own handler, registered after every literal three-segment
 * sibling so each keeps its route (ruling Q1 on #31691).
 *
 * Driven over the real `RestServer` route table, the real
 * `ObjectStackProtocolImplementation` and the real `SchemaRegistry`.
 *
 * BASE (main f30369003): no route matched `GET /meta/:type/:ns/:name`, so the
 * qualified path answered the host's unmatched 404; `?package=gamma` for a
 * page only alpha ships served alpha's page.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { PACKAGE_SCOPED_READ_TYPES, SchemaRegistry, assertEngineFindOnePredicate } from '@objectstack/objectql';
import { RestServer } from './rest-server.js';

const A = 'com.acme.alpha';
const B = 'com.acme.beta';
const C = 'com.acme.gamma';
const ITEM = '/api/v1/meta/:type/:name';
const QUALIFIED = '/api/v1/meta/:type/:ns/:name';

function mockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
        use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
    };
}

function mockRes() {
    const res: any = {
        statusCode: 200,
        json: vi.fn(function (this: any, body: any) { this._body = body; return this; }),
        send: vi.fn(),
        status: vi.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
        header: vi.fn(),
        setHeader: vi.fn(),
    };
    return res;
}

let registry: SchemaRegistry;
let rest: RestServer;

const ship = (type: string, name: string, packageId: string) =>
    registry.registerItem(type, { name, label: `${packageId.split('.').pop()} ${type}` }, 'name' as never, packageId);
const envItem = (type: string, name: string) =>
    registry.registerItem(type, { name, label: `env ${type}`, _provenance: 'org' }, 'name' as never);

const routes = (): Array<{ method: string; path: string; handler: (req: any, res: any) => Promise<void> }> =>
    (rest as any).getRoutes();

async function drive(path: string, params: Record<string, string>, query: Record<string, unknown> = {}) {
    const route = routes().find((r) => r.method === 'GET' && r.path === path);
    if (!route) throw new Error(`route not registered: GET ${path}`);
    const res = mockRes();
    await route.handler({ method: 'GET', params, query, headers: {}, body: {}, path: '/api/v1/meta/x' }, res);
    const body = res.json.mock.calls.at(-1)?.[0];
    return { status: res.statusCode as number, body };
}
/** The thrown-error answer's code and message, as `handleRouteError` writes them. */
const codeOf = (answer: { body?: any }) => answer.body?.code ?? answer.body?.error?.code;
const messageOf = (answer: { body?: any }) => String(answer.body?.error?.message ?? answer.body?.error ?? '');
const labelOf = (answer: { body?: any }) => answer.body?.item?.label ?? answer.body?.data?.item?.label;

/** [#33385] The stored `sys_metadata` rows the engine double answers; empty unless a pin stores one. */
let storedRows: Array<Record<string, unknown>> = [];
const storedRowsMatching = (where: Record<string, unknown> | undefined) => storedRows.filter((row) =>
    Object.entries(where ?? {}).every(([key, value]) => {
        if (value !== null && typeof value === 'object') {
            const inList = (value as { $in?: unknown }).$in;
            if (!Array.isArray(inList)) throw new Error(`engine double: operator ${Object.keys(value).join(', ')} is not implemented`);
            return inList.includes(row[key]);
        }
        return (row[key] ?? null) === value;
    }));

/** [#34261] Whether the double's `findOne` reads {@link storedRows} — the read a stored draft is served through. */
let findOneReadsStoredRows = false;

beforeEach(() => {
    storedRows = [];
    findOneReadsStoredRows = false;
    registry = new SchemaRegistry({ multiTenant: false });
    for (const id of [A, B, C]) {
        registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()! } as never, 'code');
    }
    const engine = {
        registry,
        // [#33385] Stored `sys_metadata` rows for `find`: equality on each `where` key, nothing else.
        find: vi.fn(async (_object: string, opts?: { where?: Record<string, unknown> }) => storedRowsMatching(opts?.where)),
        // [#34261] …and for `findOne`, the first such row, only where a pin opts in.
        findOne: vi.fn(async (object: string, opts?: { where?: Record<string, unknown> }) => {
            assertEngineFindOnePredicate(object, opts);
            return (findOneReadsStoredRows ? storedRowsMatching(opts?.where)[0] : undefined) ?? null;
        }),
        insert: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
        aggregate: vi.fn().mockResolvedValue([]),
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never);
    rest = new RestServer(mockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ({ isSystem: true });
    rest.registerRoutes();
});

describe('the route table', () => {
    it('the qualified route is registered once, AFTER every literal three-segment `/meta` sibling', () => {
        const table = routes().map((r) => `${String(r.method).toUpperCase()} ${r.path}`);
        const at = table.indexOf(`GET ${QUALIFIED}`);
        expect(at, table.join('\n')).toBeGreaterThan(-1);
        expect(table.filter((r) => r === `GET ${QUALIFIED}`)).toHaveLength(1);
        const literalSiblings = table.filter((r) => /^GET \/api\/v1\/meta\/(:type|book)\/:name\/[a-z]+$/.test(r));
        expect(literalSiblings.length).toBeGreaterThan(5);
        for (const sibling of literalSiblings) expect(table.indexOf(sibling), sibling).toBeLessThan(at);
    });
});

describe('GET /meta/:type/:ns/:name', () => {
    it('each holder of a two-holder name is reached by its namespace', async () => {
        ship('page', 'home', A);
        ship('page', 'home', B);
        const alpha = await drive(QUALIFIED, { type: 'page', ns: 'alpha', name: 'home' });
        expect(alpha.status, JSON.stringify(alpha.body)).toBe(200);
        expect(labelOf(alpha)).toBe('alpha page');
        expect(labelOf(await drive(QUALIFIED, { type: 'page', ns: 'beta', name: 'home' }))).toBe('beta page');
    });

    it('a namespace that holds nothing of the name: 409 RESOURCE_CONFLICT naming the holders', async () => {
        ship('page', 'home', A);
        ship('page', 'home', B);
        const answer = await drive(QUALIFIED, { type: 'page', ns: 'gamma', name: 'home' });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(messageOf(answer)).toContain(`package "${A}"`);
        expect(messageOf(answer)).toContain(`package "${B}"`);
    });

    it('`_env`: the environment\'s own item; a name only a package holds is 409', async () => {
        envItem('page', 'local');
        ship('page', 'solo', A);
        expect(labelOf(await drive(QUALIFIED, { type: 'page', ns: '_env', name: 'local' }))).toBe('env page');
        const refused = await drive(QUALIFIED, { type: 'page', ns: '_env', name: 'solo' });
        expect([refused.status, codeOf(refused)], JSON.stringify(refused.body)).toEqual([409, 'RESOURCE_CONFLICT']);
    });

    it('`?package=` beside a qualified path is refused 400', async () => {
        ship('page', 'home', A);
        const answer = await drive(QUALIFIED, { type: 'page', ns: 'alpha', name: 'home' }, { package: B });
        expect([answer.status, answer.body?.error?.code]).toEqual([400, 'VALIDATION_ERROR']);
    });

    it('CONTROL — no installed namespace, or a sub-resource literal last: the host\'s unmatched 404, as before', async () => {
        ship('page', 'home', A);
        expect((await drive(QUALIFIED, { type: 'page', ns: 'nowhere', name: 'home' })).status).toBe(404);
        const literal = await drive(QUALIFIED, { type: 'page', ns: 'alpha', name: 'tree' });
        expect([literal.status, literal.body?.error?.code]).toEqual([404, 'ENDPOINT_NOT_FOUND']);
    });
});

describe('GET /meta/:type/:name?package=X — the exact qualifier on this transport', () => {
    it('a package that holds nothing: 409 (BASE: alpha\'s page)', async () => {
        ship('page', 'home', A);
        const answer = await drive(ITEM, { type: 'page', name: 'home' }, { package: C });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
    });

    it('CONTROL — the holder\'s own read answers as before', async () => {
        ship('page', 'home', A);
        expect(labelOf(await drive(ITEM, { type: 'page', name: 'home' }, { package: A }))).toBe('alpha page');
    });
});

/**
 * Seat ruling (c) of #32076 (claim amendment 6764879174): a covered type the
 * registry still reads through `getItem` (`readsByPackage` answers `false`; a
 * queue here) is judged by the exact qualifier too.
 */
describe('a covered type the registry reads through `getItem`: the exact qualifier on this transport', () => {
    it('`?package=`, the qualified path and `_env` of a name only alpha holds: 409 naming it (BASE: 200, alpha\'s queue)', async () => {
        // The premise: this registry reads a queue through `getItem`, so the 409 is ruling (c)'s, not G1's.
        expect(registry.readsByPackage('queue')).toBe(false);
        ship('queue', 'status', A);
        for (const answer of [
            await drive(ITEM, { type: 'queue', name: 'status' }, { package: C }),
            await drive(QUALIFIED, { type: 'queue', ns: 'gamma', name: 'status' }),
            await drive(QUALIFIED, { type: 'queue', ns: '_env', name: 'status' }),
        ]) {
            expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(messageOf(answer)).toContain(`package "${A}"`);
        }
    });

    it('CONTROL: the bare read and the holder\'s own reads answer as before', async () => {
        ship('queue', 'status', A);
        expect(labelOf(await drive(ITEM, { type: 'queue', name: 'status' }))).toBe('alpha queue');
        expect(labelOf(await drive(ITEM, { type: 'queue', name: 'status' }, { package: A }))).toBe('alpha queue');
        expect(labelOf(await drive(QUALIFIED, { type: 'queue', ns: 'alpha', name: 'status' }))).toBe('alpha queue');
    });
});

describe('the anonymous gate judges the qualified shape as no public-audience route', () => {
    // `RestServer`'s anonymous deny exempts only the item, list and book-tree
    // shapes of `book`/`doc`; the runtime dispatcher keeps the same deny for
    // the qualified path (it is not rewritten for an anonymous caller).
    const isPublic = (path: string, type: string): boolean =>
        (RestServer as any).isPublicAudienceRead({ path, method: 'GET' }, { method: 'GET', params: { type } });

    it('`GET /meta/book/:ns/:name` keeps the deny', () => {
        expect(isPublic(QUALIFIED, 'book')).toBe(false);
    });

    it('CONTROL — `GET /meta/book/:name` is the exempt item read', () => {
        expect(isPublic(ITEM, 'book')).toBe(true);
    });
});

describe('a shareable namespace two packages share (ADR-0150 D2)', () => {
    const SYS_ONE = 'com.acme.sys_one';
    const SYS_TWO = 'com.acme.sys_two';
    const installSys = () => {
        for (const id of [SYS_ONE, SYS_TWO]) {
            registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: 'sys' } as never, 'code');
        }
    };

    it('both owners hold the name: 409 naming both, never the first owner\'s item', async () => {
        installSys();
        ship('page', 'home', SYS_ONE);
        ship('page', 'home', SYS_TWO);
        const answer = await drive(QUALIFIED, { type: 'page', ns: 'sys', name: 'home' });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(messageOf(answer)).toContain(`package "${SYS_ONE}"`);
        expect(messageOf(answer)).toContain(`package "${SYS_TWO}"`);
    });

    it('CONTROL — one owner holds the name: its item is served', async () => {
        installSys();
        ship('page', 'home', SYS_TWO);
        const answer = await drive(QUALIFIED, { type: 'page', ns: 'sys', name: 'home' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(labelOf(answer)).toBe('sys_two page');
    });

    // [#21087] The guarded registrar's type-level read admission runs before
    // this route's handler: a caller refused the type learns neither that the
    // name exists nor who holds it. The runtime dispatcher answers the same.
    const asCaller = (systemPermissions: string[]) => {
        (rest as any).resolveExecCtx = async () => ({ userId: 'u_member', systemPermissions });
    };

    it('a caller refused the type: 403 PERMISSION_DENIED, never the 409 naming the holders', async () => {
        installSys();
        ship('datasource', 'warehouse', SYS_ONE);
        ship('datasource', 'warehouse', SYS_TWO);
        asCaller([]);
        const answer = await drive(QUALIFIED, { type: 'datasource', ns: 'sys', name: 'warehouse' });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([403, 'PERMISSION_DENIED']);
        expect(JSON.stringify(answer.body)).not.toContain(SYS_ONE);
    });

    it('CONTROL — a caller the type admits: the 409 naming both', async () => {
        installSys();
        ship('datasource', 'warehouse', SYS_ONE);
        ship('datasource', 'warehouse', SYS_TWO);
        asCaller(['manage_platform_settings', 'manage_metadata']);
        const answer = await drive(QUALIFIED, { type: 'datasource', ns: 'sys', name: 'warehouse' });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
    });
});

/**
 * [#32183, ADR-0150 D3] A disabled package holds no name: every by-name read
 * on this transport judges the holders the list serves, as the runtime
 * dispatcher's `/meta` domain does. Iterates the live
 * `PACKAGE_SCOPED_READ_TYPES`, so a type added there is pinned here.
 *
 * BASE (main de141e32, measured on this fixture for all 13 types): two
 * holders with one disabled answered the bare read, `?package=gamma`,
 * `/:type/gamma/:name` and `_env` with 409 naming both packages; a name only a
 * disabled package holds answered `_env` and `?package=gamma` with 409 naming
 * it.
 *
 * Contract review M1 (branch head 340f7cbc, measured): with the disabled holder
 * registered first, bare `/layers` served its code layer as `code` and
 * `effective`, while the plain read served the enabled holder.
 */
describe('#32183 — a disabled package holds no name: the by-name read judges the served holders', () => {
    /**
     * `permission` joined the live list (#32162), and the security catalog's
     * item seam refuses a second package holder of a set at registration.
     * Lift that one seam, as the objectql exact-qualifier pins do, so the
     * two-holder state (the one #31698 PR-2 opens) is reached.
     */
    const admitSecondPermissionHolder = (type: string) => {
        if (type === 'permission') {
            vi.spyOn(registry as unknown as { securityCatalogHoldersOtherThan: () => unknown[] }, 'securityCatalogHoldersOtherThan')
                .mockReturnValue([]);
        }
    };
    const LIST = '/api/v1/meta/:type';
    const LAYERS = '/api/v1/meta/:type/:name/layers';
    // A signed-in caller: a `book` read asks for one (`meta-item-read-gate.ts`, the docs sign-in gate).
    // The engine is wired, so the layered view's disabled-package step (1b) can ask its registry.
    beforeEach(() => {
        (rest as any).resolveExecCtx = async () => ({ isSystem: true, userId: 'u1' });
        (rest as any).objectQLProvider = async () => ({ registry });
    });
    const listedHolders = async (type: string, name: string): Promise<unknown[]> => {
        const { body } = await drive(LIST, { type });
        const items = body?.data?.items ?? body?.items ?? (Array.isArray(body?.data) ? body.data : []);
        return (items as any[]).filter((i) => i?.name === name).map((i) => i?._packageId ?? i?.packageId ?? null);
    };
    const refusedNaming = (answer: { status: number; body?: any }, named: string[], unnamed: string[]) => {
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        for (const id of named) expect(messageOf(answer)).toContain(`package "${id}"`);
        for (const id of unnamed) expect(JSON.stringify(answer.body)).not.toContain(id);
    };

    /**
     * [#33385] The types whose by-name read serves the minimal stored row of the row-holder CONTROL below.
     * [#34402 ruling A 7666203447] FROM the overlay types and `permission` TO also every sealed type an item of
     * which is authored at runtime: gamma, which ships none of the name and has no claim on beta, stores its OWN
     * item, served at its own address beside the (disabled) shipper, as a permission set's is. `agent` joined
     * when ADR-0164 D1 opened it to runtime authoring (#40903, `allowRuntimeCreate: true`): FROM declined TO
     * served. The code-only types (`api`, `picklist`, …) keep declining the row.
     */
    const ROW_SERVED_TYPES: readonly string[] = [
        'dashboard', 'email_template', 'permission', 'report',
        'flow', 'action', 'hook', 'webhook', 'mapping', 'connector', 'app', 'page', 'dataset', 'analytics_cube', 'book',
        'tool', 'skill', 'ai_context', 'knowledge_source', 'agent', 'job',
    ];
    for (const type of PACKAGE_SCOPED_READ_TYPES) {
        // [contract review M1, S2] Both registration orders: a reader that takes
        // the first registered holder serves the disabled one's body when it
        // registered first.
        it.each([['enabled first', [A, B]], ['disabled first', [B, A]]] as const)(`${type}: two holders, one disabled (%s) — the enabled holder answers, its layers too; the disabled one is named nowhere`, async (_order, order) => {
            admitSecondPermissionHolder(type);
            for (const id of order) ship(type, 'shared', id);
            registry.disablePackage(B);
            const bare = await drive(ITEM, { type, name: 'shared' });
            expect(bare.status, JSON.stringify(bare.body)).toBe(200);
            expect(labelOf(bare)).toBe(`alpha ${type}`);
            // The bare layered view reads the served holder's stack, never the first registered one's.
            const layers = await drive(LAYERS, { type, name: 'shared' });
            expect(layers.status, JSON.stringify(layers.body)).toBe(200);
            expect([layers.body?.code?.label, layers.body?.effective?.label]).toEqual([`alpha ${type}`, `alpha ${type}`]);
            expect(JSON.stringify(layers.body)).not.toContain(`beta ${type}`);
            expect(labelOf(await drive(ITEM, { type, name: 'shared' }, { package: A }))).toBe(`alpha ${type}`);
            expect(labelOf(await drive(QUALIFIED, { type, ns: 'alpha', name: 'shared' }))).toBe(`alpha ${type}`);
            refusedNaming(await drive(ITEM, { type, name: 'shared' }, { package: C }), [A], [B]);
            refusedNaming(await drive(QUALIFIED, { type, ns: 'gamma', name: 'shared' }), [A], [B]);
            refusedNaming(await drive(QUALIFIED, { type, ns: '_env', name: 'shared' }), [A], [B]);
        });

        // [ruling (c), the owed exact-qualifier hunk] The disabled holder's own
        // address, its namespace and its pair are admitted (admission asks every
        // holder) and answer the withheld item's 404: never its body, never a
        // refusal naming the enabled holder. BASE (main f0f729e7): 404; the
        // interim head (#32327's source change alone): 409 naming alpha.
        it.each([['enabled first', [A, B]], ['disabled first', [B, A]]] as const)(`${type}: two holders, one disabled (%s) — the disabled holder's address, namespace and pair answer 404, naming no package`, async (_order, order) => {
            admitSecondPermissionHolder(type);
            for (const id of order) ship(type, 'shared', id);
            registry.disablePackage(B);
            for (const [path, params, query] of [
                [ITEM, { type, name: 'shared' }, { package: B }],
                [QUALIFIED, { type, ns: 'beta', name: 'shared' }, {}],
                [ITEM, { type, name: 'shared' }, { package: `${B}.custom` }],
            ] as const) {
                const answer = await drive(path, params as never, query as never);
                const at = `${path} ${JSON.stringify(params)} ${JSON.stringify(query)}`;
                expect([answer.status, at], JSON.stringify(answer.body)).toEqual([404, at]);
                expect(JSON.stringify(answer.body ?? null)).not.toContain(A);
                expect(JSON.stringify(answer.body ?? null)).not.toContain(`beta ${type}`);
            }
            // CONTROL — the enabled holder's pair serves its item, in both
            // orders. [#32501] Registered second, the pair address's envelope
            // was looked up at the pair id and fell back to the first holder
            // that ships the name, the disabled one, so it answered 404.
            expect(labelOf(await drive(ITEM, { type, name: 'shared' }, { package: `${A}.custom` }))).toBe(`alpha ${type}`);
        });

        // [#33385, #32183 row 17 (ruling R4-B2 on PR #32497)] FROM `_env`
        // 409 naming the disabled holder (R4-B2 held it there) TO 404: a
        // disabled package holds no name, so `_env` answers as for a name no
        // package holds, as every package address does, naming no package.
        it(`${type}: only a disabled holder — no holder: 404 on every address, \`_env\` included, never a 409 naming it; re-enabled, \`_env\` refuses naming it`, async () => {
            ship(type, 'solo', B);
            registry.disablePackage(B);
            for (const [path, params, query] of [
                [ITEM, { type, name: 'solo' }, {}],
                [ITEM, { type, name: 'solo' }, { package: C }],
                [QUALIFIED, { type, ns: 'gamma', name: 'solo' }, {}],
                [QUALIFIED, { type, ns: '_env', name: 'solo' }, {}],
            ] as const) {
                const answer = await drive(path, params, query);
                expect([answer.status, codeOf(answer), params, query], JSON.stringify(answer.body)).toEqual([404, 'RESOURCE_NOT_FOUND', params, query]);
                expect(JSON.stringify(answer.body ?? null)).not.toContain(B);
            }
            // CONTROL — the holder enabled: `_env` refuses naming it, unchanged.
            registry.enablePackage(B);
            refusedNaming(await drive(QUALIFIED, { type, ns: '_env', name: 'solo' }), [B], [A]);
        });

        // [#33401, #33385] A package-less row of the disabled holder's key is
        // its customization (seat ruling 6882483833 on #32814): `_env` and the
        // bare read answer as if no row were stored, never the row.
        it(`${type}: only a disabled holder, and a package-less row of its name — \`_env\`, the bare read and its layers answer 404, never the row; re-enabled, \`_env\` refuses naming it`, async () => {
            ship(type, 'solo', B);
            registry.registerItem(type, { name: 'solo', label: `custom ${type}`, _provenance: 'org' }, 'name' as never);
            registry.disablePackage(B);
            for (const [path, params] of [[ITEM, { type, name: 'solo' }], [LAYERS, { type, name: 'solo' }], [QUALIFIED, { type, ns: '_env', name: 'solo' }]] as const) {
                const answer = await drive(path, params);
                expect([answer.status, codeOf(answer), params], JSON.stringify(answer.body)).toEqual([404, 'RESOURCE_NOT_FOUND', params]);
                expect(JSON.stringify(answer.body ?? null)).not.toContain(`custom ${type}`);
                expect(JSON.stringify(answer.body ?? null)).not.toContain(B);
            }
            registry.enablePackage(B);
            refusedNaming(await drive(QUALIFIED, { type, ns: '_env', name: 'solo' }), [B], [A]);
        });

        // [#33385] An enabled package holding the name only through a stored
        // row the registry has not read: `_env` is refused 409, never serving
        // that row. [#38753, #32354] FROM (`main` 8338d070) the refusal named
        // the disabled registry holder B (`candidates: [B]`, the #33385 S4
        // CONTROL) TO naming the enabled package whose row the read naming no
        // package serves, C: a disabled package holds no name and is never named.
        it(`${type}: only a disabled holder in the registry, and an enabled package's unhydrated stored row — \`_env\` refuses 409 naming that package, never the disabled one, never that row`, async () => {
            ship(type, 'solo', B);
            storedRows.push({ id: 'row_gamma', type, name: 'solo', state: 'active', package_id: C,
                metadata: JSON.stringify({ name: 'solo', label: `gamma row ${type}` }) });
            registry.disablePackage(B);
            const bare = await drive(ITEM, { type, name: 'solo' });
            const env = await drive(QUALIFIED, { type, ns: '_env', name: 'solo' });
            expect(JSON.stringify(env.body ?? null)).not.toContain(`gamma row ${type}`);
            // Measured on this fixture: these four types' by-name read serves
            // the minimal stored row; the others serve no row of this shape, and
            // `_env` answers as that read does (404). Named, so the 409 leg can
            // never pass vacuously.
            expect(labelOf(bare) === `gamma row ${type}`, JSON.stringify(bare.body)).toBe(ROW_SERVED_TYPES.includes(type));
            if (ROW_SERVED_TYPES.includes(type)) {
                expect([env.status, codeOf(env)], JSON.stringify(env.body)).toEqual([409, 'RESOURCE_CONFLICT']);
                expect(env.body?.details?.candidates, JSON.stringify(env.body)).toEqual([{ kind: 'package', packageId: C }]);
                expect(JSON.stringify(env.body), 'the disabled holder is named nowhere').not.toContain(B);
            } else {
                expect([bare.status, env.status], JSON.stringify([bare.body, env.body])).toEqual([404, 404]);
            }
        });

        // [#34261, ADR-0150 2026-11-26 note] FROM `_env` 409 naming the disabled
        // holder (#33385 left an admitted draft switch and the layered view
        // there) TO each read's own 404, naming no package: `?state=draft` the
        // by-name draft read's `404 NO_DRAFT`, `?preview=draft` and `?layers=`
        // the plain read's `404 RESOURCE_NOT_FOUND`.
        it(`${type}: only a disabled holder — \`_env\` with an admitted draft switch or the layered view answers its own 404, naming no package; re-enabled, each refuses naming it`, async () => {
            const answers: Array<[Record<string, string>, number, string]> = [
                [{ state: 'draft' }, 404, 'NO_DRAFT'],
                [{ state: 'DRAFT' }, 404, 'NO_DRAFT'],
                [{ preview: 'draft' }, 404, 'RESOURCE_NOT_FOUND'],
                [{ layers: 'true' }, 404, 'RESOURCE_NOT_FOUND'],
            ];
            findOneReadsStoredRows = true;
            ship(type, 'solo', B);
            registry.disablePackage(B);
            // Its package-less draft is the holder's customization, withheld with it.
            const customDraft = { id: 'draft_env', type, name: 'solo', state: 'draft', package_id: null,
                metadata: JSON.stringify({ name: 'solo', label: `custom draft ${type}` }) };
            for (const rows of [[], [customDraft]]) {
                storedRows = rows;
                for (const [query, status, code] of answers) {
                    const env = await drive(QUALIFIED, { type, ns: '_env', name: 'solo' }, query);
                    expect([env.status, codeOf(env), query, rows.length], JSON.stringify(env.body)).toEqual([status, code, query, rows.length]);
                    for (const text of [B, `custom draft ${type}`, `beta ${type}`]) expect(JSON.stringify(env.body ?? null)).not.toContain(text);
                }
            }
            // A caller `mayReadPendingDrafts` does not admit is answered the plain
            // read whatever it sends: 404, as before.
            (rest as any).resolveExecCtx = async () => ({ userId: 'u_member' });
            for (const query of [{ state: 'draft' }, { preview: 'draft' }]) {
                const env = await drive(QUALIFIED, { type, ns: '_env', name: 'solo' }, query);
                expect([env.status, codeOf(env), query], JSON.stringify(env.body)).toEqual([404, 'RESOURCE_NOT_FOUND', query]);
                expect(JSON.stringify(env.body ?? null)).not.toContain(B);
            }
            (rest as any).resolveExecCtx = async () => ({ isSystem: true, userId: 'u1' });
            // CONTROL — the holder enabled: every one of these reads refuses naming it, unchanged.
            registry.enablePackage(B);
            for (const [query] of answers) refusedNaming(await drive(QUALIFIED, { type, ns: '_env', name: 'solo' }, query), [B], [A]);
        });

        // [#34261] CONTROL — the guard the draft arms carry: an enabled package's
        // stored draft that the plain read does not see. The bare draft reads
        // serve it to an admitted builder, so `_env` keeps the refusal for them
        // (judged by the draft read itself) and never serves it; the layered
        // view withholds it, as the bare layered view does.
        it(`${type}: only a disabled holder in the registry, and an enabled package's stored draft — the bare draft reads serve it, \`_env\` draft reads refuse 409 and the layered view answers 404, never that draft`, async () => {
            findOneReadsStoredRows = true;
            ship(type, 'solo', B);
            registry.disablePackage(B);
            storedRows = [{ id: 'draft_gamma', type, name: 'solo', state: 'draft', package_id: C,
                metadata: JSON.stringify({ name: 'solo', label: `gamma draft ${type}` }) }];
            for (const query of [{ state: 'draft' }, { preview: 'draft' }, { package: C, state: 'draft' }]) {
                const bare = await drive(ITEM, { type, name: 'solo' }, query);
                expect([bare.status, labelOf(bare), query], JSON.stringify(bare.body)).toEqual([200, `gamma draft ${type}`, query]);
            }
            // [#38753, #32354] FROM naming the disabled registry holder B TO
            // naming C, the enabled package whose draft the draft read serves.
            for (const query of [{ state: 'draft' }, { preview: 'draft' }]) {
                const env = await drive(QUALIFIED, { type, ns: '_env', name: 'solo' }, query);
                expect([env.status, codeOf(env), query], JSON.stringify(env.body)).toEqual([409, 'RESOURCE_CONFLICT', query]);
                expect([env.body?.details?.candidates, query], JSON.stringify(env.body)).toEqual([[{ kind: 'package', packageId: C }], query]);
                expect(JSON.stringify(env.body ?? null)).not.toContain(`gamma draft ${type}`);
                expect(JSON.stringify(env.body ?? null)).not.toContain(B);
            }
            for (const [path, params] of [[ITEM, { type, name: 'solo' }], [QUALIFIED, { type, ns: '_env', name: 'solo' }]] as const) {
                const layered = await drive(path, params, { layers: 'true' });
                expect([layered.status, codeOf(layered), path], JSON.stringify(layered.body)).toEqual([404, 'RESOURCE_NOT_FOUND', path]);
                expect(JSON.stringify(layered.body ?? null)).not.toContain(`gamma draft ${type}`);
            }
            // An enabled package's unhydrated active row: the layered view refuses
            // where the plain read serves the row, as plain `_env` does, else 404.
            storedRows = [{ id: 'row_gamma', type, name: 'solo', state: 'active', package_id: C,
                metadata: JSON.stringify({ name: 'solo', label: `gamma row ${type}` }) }];
            const env = await drive(QUALIFIED, { type, ns: '_env', name: 'solo' }, { layers: 'true' });
            expect([env.status, codeOf(env)], JSON.stringify(env.body))
                .toEqual(ROW_SERVED_TYPES.includes(type) ? [409, 'RESOURCE_CONFLICT'] : [404, 'RESOURCE_NOT_FOUND']);
            // [#38753] …naming C, whose row the plain read serves, never the disabled B.
            if (ROW_SERVED_TYPES.includes(type)) expect(env.body?.details?.candidates, JSON.stringify(env.body)).toEqual([{ kind: 'package', packageId: C }]);
            expect(JSON.stringify(env.body ?? null)).not.toContain(`gamma row ${type}`);
            expect(JSON.stringify(env.body ?? null)).not.toContain(B);
            // CONTROL — an enabled registry holder's own draft is still served to
            // an admitted builder at the bare read, and `_env` refuses naming it.
            ship(type, 'own', A);
            storedRows = [{ id: 'draft_alpha', type, name: 'own', state: 'draft', package_id: A,
                metadata: JSON.stringify({ name: 'own', label: `alpha draft ${type}` }) }];
            expect(labelOf(await drive(ITEM, { type, name: 'own' }, { state: 'draft' }))).toBe(`alpha draft ${type}`);
            refusedNaming(await drive(QUALIFIED, { type, ns: '_env', name: 'own' }, { state: 'draft' }), [A], [B]);
        });

        it(`${type}: only disabled holders — the layered view serves none of their layers, at any address`, async () => {
            admitSecondPermissionHolder(type);
            ship(type, 'solo', B);
            ship(type, 'pair', B);
            ship(type, 'pair', C);
            registry.disablePackage(B);
            registry.disablePackage(C);
            for (const [name, query] of [['solo', {}], ['solo', { package: C }], ['solo', { package: A }], ['pair', {}]] as const) {
                const layers = await drive(LAYERS, { type, name }, query);
                expect([layers.status, name, query], JSON.stringify(layers.body)).toEqual([404, name, query]);
                for (const label of [`beta ${type}`, `gamma ${type}`]) expect(JSON.stringify(layers.body ?? null)).not.toContain(label);
                const plain = await drive(ITEM, { type, name }, query);
                expect([plain.status, name, query], JSON.stringify(plain.body)).toEqual([404, name, query]);
                for (const id of [B, C]) expect(JSON.stringify(plain.body ?? null)).not.toContain(id);
            }
            // CONTROL: enabled, the same layered read serves the holder's code layer.
            registry.enablePackage(B);
            const served = await drive(LAYERS, { type, name: 'solo' });
            expect(served.status, JSON.stringify(served.body)).toBe(200);
        });

        it(`${type}: parity — the bare read and the list agree on the holders, through disable and enable`, async () => {
            admitSecondPermissionHolder(type);
            ship(type, 'shared', A);
            ship(type, 'shared', B);
            ship(type, 'solo', B);
            const agree = async (name: string) => {
                const listed = await listedHolders(type, name);
                const bare = await drive(ITEM, { type, name });
                if (listed.length === 0) expect([bare.status, name], JSON.stringify(bare.body)).toEqual([404, name]);
                else if (listed.length === 1) {
                    expect(bare.status, JSON.stringify(bare.body)).toBe(200);
                    expect(labelOf(bare)).toBe(`${String(listed[0]).split('.').pop()} ${type}`);
                } else refusedNaming(bare, listed as string[], []);
                return listed;
            };
            expect(await agree('shared')).toEqual([A, B]);
            expect(await agree('solo')).toEqual([B]);
            registry.disablePackage(B);
            expect(await agree('shared')).toEqual([A]);
            expect(await agree('solo')).toEqual([]);
            registry.enablePackage(B);
            expect(await agree('shared')).toEqual([A, B]);
            expect(await agree('solo')).toEqual([B]);
        });
    }

    it('two co-owners of a shareable namespace, one disabled: the enabled co-owner answers its address and the bare read', async () => {
        const SYS_ONE = 'com.acme.sys_one';
        const SYS_TWO = 'com.acme.sys_two';
        for (const id of [SYS_ONE, SYS_TWO]) {
            registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: 'sys' } as never, 'code');
        }
        ship('page', 'home', SYS_ONE);
        ship('page', 'home', SYS_TWO);
        registry.disablePackage(SYS_TWO);
        for (const answer of [
            await drive(QUALIFIED, { type: 'page', ns: 'sys', name: 'home' }),
            await drive(ITEM, { type: 'page', name: 'home' }),
        ]) {
            expect(answer.status, JSON.stringify(answer.body)).toBe(200);
            expect(labelOf(answer)).toBe('sys_one page');
        }
    });
});

/**
 * ADR-0150 D3/D5, epic #31527 (#32076): on an engine whose registry has no
 * package-scoped resolver slice, the protocol refuses a by-name read of a type
 * ADR-0150 addresses by `(package, name)` with a DECLARED `501
 * NOT_IMPLEMENTED`; this transport answers it with its sentence (the 5xx
 * boundary keeps a declared refusal's text). The registry is this file's
 * `SchemaRegistry`, read through a view that hides the five slice reads.
 *
 * BASE (main ff04ad81, this fixture): each read below answered `200` with
 * alpha's item, the first registered.
 */
describe('a composition with no package-scoped resolver: the protocol\'s 501, with its sentence', () => {
    const SLICE = new Set([
        'readsByPackage', 'packageScopedHoldersOf', 'getEnvironmentScopedItem', 'getPackageScopedItem', 'resolveItem',
    ]);

    beforeEach(() => {
        const view = new Proxy(registry, {
            get(target, prop) {
                if (typeof prop === 'string' && SLICE.has(prop)) return undefined;
                const value = Reflect.get(target, prop, target);
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });
        const engine = {
            registry: view,
            find: vi.fn().mockResolvedValue([]),
            findOne: vi.fn().mockResolvedValue(null),
            insert: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
            count: vi.fn().mockResolvedValue(0),
            aggregate: vi.fn().mockResolvedValue([]),
        };
        const protocol = new ObjectStackProtocolImplementation(engine as never);
        rest = new RestServer(mockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
        (rest as any).resolveExecCtx = async () => ({ isSystem: true });
        rest.registerRoutes();
    });

    const expect501 = (answer: { status: number; body?: any }) => {
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([501, 'NOT_IMPLEMENTED']);
        expect(messageOf(answer)).toContain('has no package-scoped resolver');
    };

    it('a bare name, `?package=`, the qualified path and `_env`: 501 (BASE: 200, alpha\'s page)', async () => {
        ship('page', 'home', A);
        ship('page', 'home', B);
        expect501(await drive(ITEM, { type: 'page', name: 'home' }));
        expect501(await drive(ITEM, { type: 'page', name: 'home' }, { package: C }));
        expect501(await drive(QUALIFIED, { type: 'page', ns: 'beta', name: 'home' }));
        expect501(await drive(QUALIFIED, { type: 'page', ns: '_env', name: 'home' }));
    });

    // The first served `view` read in a worker loads `@objectstack/lint` cold
    // (metadata-diagnostics.ts attaches its lint warnings lazily): ~0.8s on an
    // idle box, past 5s on a loaded merge-queue runner. This is the file's only
    // view read, so it carries that one-off load; the budget is for the load,
    // not for the read under test.
    it('CONTROL — a type ADR-0150 does not address by package (view) is served as before', async () => {
        registry.registerItem('view', { name: 'all', label: 'alpha view' }, 'name' as never, A);
        const answer = await drive(ITEM, { type: 'view', name: 'all' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(labelOf(answer)).toBe('alpha view');
    }, 30_000);
});

/**
 * [#32201, ADR-0150 D5] Every `/meta` read form's `409 RESOURCE_CONFLICT` on
 * this transport carries its holders as `details.candidates` (the
 * `PackageScopedHolder` list the runtime dispatcher answers), beside the flat
 * body's `error` and `code`, which stay as they were.
 *
 * BASE (main 6440802a): `{ error: '<the sentence>', code: 'RESOURCE_CONFLICT' }`
 * and no `details` on each.
 */
describe('#32201 — the 409 carries `details.candidates` on every read form', () => {
    const conflictOf = (answer: { status: number; body?: any }) =>
        [answer.status, codeOf(answer), answer.body?.details?.candidates];
    const pkg = (packageId: string) => ({ kind: 'package', packageId });

    it('bare `GET /meta/:type/:name`, a name two packages hold: both holders', async () => {
        ship('dashboard', 'sales', A);
        ship('dashboard', 'sales', B);
        const answer = await drive(ITEM, { type: 'dashboard', name: 'sales' });
        expect(conflictOf(answer), JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(A), pkg(B)]]);
        // The flat body's members stay: the sentence is still `error`.
        expect(typeof answer.body?.error).toBe('string');
        expect(messageOf(answer)).toContain(`package "${A}"`);
    });

    it('exact qualifier `?package=` of a package that holds nothing: the holder', async () => {
        ship('page', 'home', A);
        const answer = await drive(ITEM, { type: 'page', name: 'home' }, { package: C });
        expect(conflictOf(answer), JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(A)]]);
    });

    it('qualified `/meta/:type/:ns/:name`, a namespace that holds nothing of the name: both holders', async () => {
        ship('page', 'home', A);
        ship('page', 'home', B);
        const answer = await drive(QUALIFIED, { type: 'page', ns: 'gamma', name: 'home' });
        expect(conflictOf(answer), JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(A), pkg(B)]]);
    });

    it('`/meta/:type/_env/:name`, a name only a package holds: the package', async () => {
        ship('page', 'solo', A);
        const answer = await drive(QUALIFIED, { type: 'page', ns: '_env', name: 'solo' });
        expect(conflictOf(answer), JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(A)]]);
        expect(messageOf(answer)).toContain('is not held by the environment');
    });

    it('a shareable namespace both owners hold (ADR-0150 D2, the address read\'s own refusal): both owners', async () => {
        const SYS_ONE = 'com.acme.sys_one';
        const SYS_TWO = 'com.acme.sys_two';
        for (const id of [SYS_ONE, SYS_TWO]) {
            registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: 'sys' } as never, 'code');
        }
        ship('page', 'home', SYS_ONE);
        ship('page', 'home', SYS_TWO);
        const answer = await drive(QUALIFIED, { type: 'page', ns: 'sys', name: 'home' });
        expect(conflictOf(answer), JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(SYS_ONE), pkg(SYS_TWO)]]);
    });
});

/**
 * [#32244, ADR-0150 D3] The bare `GET /meta/action/:name` of an action name two
 * packages hold on any object key — each on its own object, or both on one —
 * answers `409 RESOURCE_CONFLICT` naming every holder (`details.candidates`)
 * with its object (the message), on this transport too. `?package=` and a
 * name one package holds answer as before.
 *
 * BASE (main 9bff554e): 200 with the first registered package's action.
 */
describe('#32244 — the bare read of an action name two packages hold answers 409', () => {
    const shipAction = (packageId: string, objectName: string) => registry.registerItem('action', {
        name: 'approve', label: packageId.split('.').pop(), type: 'script', objectName, target: 'approve',
        body: { language: 'js', source: 'return 1;', capabilities: [] },
    }, 'name' as never, packageId);
    const pkg = (packageId: string) => ({ kind: 'package', packageId });
    const conflictOf = (answer: { status?: number; body?: any }) => [answer.status, codeOf(answer), answer.body?.details?.candidates];

    it('two packages, two objects: 409 naming both, each with its object', async () => {
        shipAction(A, 'account');
        shipAction(B, 'contact');
        const answer = await drive(ITEM, { type: 'action', name: 'approve' });
        expect(conflictOf(answer), JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(A), pkg(B)]]);
        expect(messageOf(answer)).toContain(`package "${A}" binds it to object "account"`);
        expect(messageOf(answer)).toContain(`package "${B}" binds it to object "contact"`);
    });

    it('two packages, one object: 409 naming both', async () => {
        shipAction(A, 'account');
        shipAction(B, 'account');
        const answer = await drive(ITEM, { type: 'action', name: 'approve' });
        expect(conflictOf(answer), JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(A), pkg(B)]]);
    });

    it('CONTROL — `?package=` reaches the package\'s own action', async () => {
        shipAction(A, 'account');
        shipAction(B, 'contact');
        const qualified = await drive(ITEM, { type: 'action', name: 'approve' }, { package: A });
        expect(qualified.status, JSON.stringify(qualified.body)).toBe(200);
        expect(labelOf(qualified)).toBe('alpha');
    });

    it('CONTROL — one package holding the name answers the bare read', async () => {
        shipAction(A, 'account');
        const single = await drive(ITEM, { type: 'action', name: 'approve' });
        expect(single.status, JSON.stringify(single.body)).toBe(200);
        expect(labelOf(single)).toBe('alpha');
    });

    it('[review 6781770671 S2] the layered read `/layers` of a name the registry counts two holders of: 409 naming both with their objects', async () => {
        shipAction(A, 'account');
        shipAction(B, 'contact');
        const answer = await drive('/api/v1/meta/:type/:name/layers', { type: 'action', name: 'approve' });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(messageOf(answer)).toContain(`package "${A}" binds it to object "account"`);
        expect(messageOf(answer)).toContain(`package "${B}" binds it to object "contact"`);
    });

    it('[review 6781770671 S2] the published read `/published` of such a name: 409 too, never one package\'s action', async () => {
        shipAction(A, 'account');
        shipAction(B, 'contact');
        const answer = await drive('/api/v1/meta/:type/:name/published', { type: 'action', name: 'approve' });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(messageOf(answer)).toContain(`package "${B}" binds it to object "contact"`);
    });

    it('CONTROL — `/layers` and `/published` of a name one package holds serve it', async () => {
        shipAction(A, 'account');
        const layers = await drive('/api/v1/meta/:type/:name/layers', { type: 'action', name: 'approve' });
        expect([layers.status, layers.body?.code?.label], JSON.stringify(layers.body)).toEqual([200, 'alpha']);
        // [#43337] This harness wires no metadata service: the layered read's
        // code layer answers, never the 409 and no longer the 501.
        const published = await drive('/api/v1/meta/:type/:name/published', { type: 'action', name: 'approve' });
        expect([published.status, published.body?.label], JSON.stringify(published.body)).toEqual([200, 'alpha']);
        // A name nothing holds still answers the 501 of a kernel with no code store.
        const none = await drive('/api/v1/meta/:type/:name/published', { type: 'action', name: 'no_such_action' });
        expect([none.status, codeOf(none)], JSON.stringify(none.body)).toEqual([501, 'NOT_IMPLEMENTED']);
    });
});

/**
 * [#32310, ADR-0150 D3] The caller arm on this transport's `/meta` item read:
 * `GET /meta/dataset/:name?callerPackage=P` resolves the name FROM P (its own
 * dataset, else the unique holder in its declared closure plus `sys`, else
 * `409` naming the candidates) and reads that holder at its exact address.
 * Real route table, real protocol, real registry.
 *
 * BASE (main 351c22c9): `?callerPackage=` was outside the item read's closed
 * set, so every such read answered `400` "not supported by this endpoint".
 */
describe('[#32310] GET /meta/dataset/:name?callerPackage= (ADR-0150 D3)', () => {
    const P = 'com.acme.app';
    beforeEach(() => {
        registry.installPackage({
            id: P, name: P, version: '1.0.0', type: 'app', namespace: 'app',
            dependencies: { [A]: '^1.0.0', [B]: '^1.0.0' },
        } as never, 'code');
    });

    it('P\'s own dataset answers first, though a dependency holds the name too', async () => {
        ship('dataset', 'pipeline', A);
        ship('dataset', 'pipeline', P);
        const answer = await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: P });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(labelOf(answer)).toBe('app dataset');
    });

    it('a dependency\'s dataset is served to P (`?package=P` refuses it)', async () => {
        ship('dataset', 'pipeline', A);
        const answer = await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: P });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(labelOf(answer)).toBe('alpha dataset');
        expect(answer.body?.item?._packageId ?? answer.body?.data?.item?._packageId).toBe(A);
        const exact = await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { package: P });
        expect([exact.status, codeOf(exact)]).toEqual([409, 'RESOURCE_CONFLICT']);
    });

    it('two holders in P\'s closure: 409 RESOURCE_CONFLICT naming both, with their candidates', async () => {
        ship('dataset', 'pipeline', A);
        ship('dataset', 'pipeline', B);
        const answer = await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: P });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(messageOf(answer)).toContain(`declared dependency closure of package "${P}"`);
        expect(answer.body?.details?.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
    });

    it('a holder outside P\'s closure: 409 naming it', async () => {
        ship('dataset', 'pipeline', C);
        const answer = await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: P });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(messageOf(answer)).toContain(`held outside the declared dependency closure of package "${P}"`);
        expect(answer.body?.details?.candidates).toEqual([{ kind: 'package', packageId: C }]);
    });

    it('an uninstalled caller package answers what `?package=` naming it answers, never the bare read', async () => {
        ship('dataset', 'pipeline', A);
        const viaArm = await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: 'com.acme.ghost' });
        const viaQualifier = await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { package: 'com.acme.ghost' });
        expect([viaArm.status, codeOf(viaArm)]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(viaArm.body).toEqual(viaQualifier.body);
    });

    it('refused 400 beside `?package=`, blank, `all`, on another type (also beside a layered member), and beside a qualified path — each naming both addresses', async () => {
        ship('dataset', 'pipeline', A);
        ship('page', 'home', A);
        for (const [path, params, query] of [
            [ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: P, package: A }],
            [ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: '' }],
            // `all` names no package to `?package=`; read through, it was the bare read.
            [ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: 'all' }],
            [ITEM, { type: 'page', name: 'home' }, { callerPackage: P }],
            // Rule 4 is asked before rule 3 (a member on the layered view), so
            // the arm's own refusal answers, never a resolution.
            [ITEM, { type: 'page', name: 'home' }, { layers: 'true', member: 'm', callerPackage: P }],
            [ITEM, { type: 'dataset', name: 'pipeline' }, { layers: 'true', member: 'm', callerPackage: P, package: A }],
            [ITEM, { type: 'dataset', name: 'pipeline' }, { layers: 'true', member: 'm', callerPackage: '' }],
            [ITEM, { type: 'datasets', name: 'pipeline' }, { callerPackage: P, package: A }],
            [QUALIFIED, { type: 'dataset', ns: 'alpha', name: 'pipeline' }, { callerPackage: P }],
        ] as const) {
            const answer = await drive(path, params as never, query as never);
            const at = `${path} ${JSON.stringify(params)} ${JSON.stringify(query)}`;
            expect([answer.status, codeOf(answer)], at).toEqual([400, 'VALIDATION_ERROR']);
            expect(messageOf(answer), at).toContain('?callerPackage=');
            // The other address: `?package=`, or the qualified path's namespace segment.
            expect(messageOf(answer), at).toContain(path === QUALIFIED ? "namespace 'alpha'" : '?package=');
        }
    });

    it('a protocol with no caller resolution fails closed: 503, never the bare read', async () => {
        ship('dataset', 'pipeline', A);
        const proto = ObjectStackProtocolImplementation.prototype as unknown as Record<string, unknown>;
        const original = Object.getOwnPropertyDescriptor(proto, 'resolveCallerPackageAddress')!;
        Object.defineProperty(proto, 'resolveCallerPackageAddress', { value: undefined, configurable: true });
        try {
            const answer = await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { callerPackage: P });
            expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([503, 'SERVICE_UNAVAILABLE']);
        } finally {
            Object.defineProperty(proto, 'resolveCallerPackageAddress', original);
        }
    });

    it('CONTROL: the bare read and `?package=` answer as before', async () => {
        ship('dataset', 'pipeline', A);
        expect(labelOf(await drive(ITEM, { type: 'dataset', name: 'pipeline' }))).toBe('alpha dataset');
        expect(labelOf(await drive(ITEM, { type: 'dataset', name: 'pipeline' }, { package: A }))).toBe('alpha dataset');
    });
});

/**
 * [#32183 × #32310, ADR-0150 D3] The caller arm on this transport judges the
 * served holders, as the bare read does: a disabled package holds no name
 * for `?callerPackage=` either. The move comes from the source
 * (`packageScopedHoldersOf`); the exact qualifier's module is not edited.
 *
 * BASE (main f0f729e7): two closure holders, one disabled, were refused
 * naming both; a name the closure reached only through a disabled package
 * resolved to it and answered that package's withheld 404.
 */
describe('#32183 × #32310 — the caller arm judges the served holders', () => {
    const P = 'com.acme.app';
    beforeEach(() => {
        registry.installPackage({
            id: P, name: P, version: '1.0.0', type: 'app', namespace: 'app',
            dependencies: { [A]: '^1.0.0', [B]: '^1.0.0' },
        } as never, 'code');
    });

    it.each([['enabled first', [A, B]], ['disabled first', [B, A]]] as const)('two holders in the closure, one disabled (%s): the enabled holder\'s dataset; re-enabled, 409 naming both', async (_order, order) => {
        for (const id of order) ship('dataset', 'twin', id);
        registry.disablePackage(B);
        const served = await drive(ITEM, { type: 'dataset', name: 'twin' }, { callerPackage: P });
        expect(served.status, JSON.stringify(served.body)).toBe(200);
        expect(labelOf(served)).toBe('alpha dataset');
        expect(JSON.stringify(served.body)).not.toContain('beta dataset');
        registry.enablePackage(B);
        const refused = await drive(ITEM, { type: 'dataset', name: 'twin' }, { callerPackage: P });
        expect([refused.status, codeOf(refused)], JSON.stringify(refused.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect((refused.body?.details?.candidates ?? []).map((c: any) => c.packageId).sort()).toEqual([A, B]);
    });

    it('the closure reaches the name only through a disabled package, an enabled one outside holds it: 409 outside-closure naming the enabled holder only', async () => {
        ship('dataset', 'far', B);
        ship('dataset', 'far', C);
        registry.disablePackage(B);
        const answer = await drive(ITEM, { type: 'dataset', name: 'far' }, { callerPackage: P });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(messageOf(answer)).toContain(`held outside the declared dependency closure of package "${P}"`);
        expect(answer.body?.details?.candidates).toEqual([{ kind: 'package', packageId: C }]);
        expect(JSON.stringify(answer.body)).not.toContain(B);
    });

    it('[ruling (c)] P\'s own holding, disabled, beside an enabled dependency: P\'s withheld 404, never the dependency\'s dataset (interim: 409 naming alpha)', async () => {
        ship('dataset', 'own', A);
        ship('dataset', 'own', P);
        registry.disablePackage(P);
        const answer = await drive(ITEM, { type: 'dataset', name: 'own' }, { callerPackage: P });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
        expect(JSON.stringify(answer.body)).not.toContain(A);
    });

    it('a name only a disabled closure package holds: 404, naming no package', async () => {
        ship('dataset', 'gone', B);
        registry.disablePackage(B);
        const answer = await drive(ITEM, { type: 'dataset', name: 'gone' }, { callerPackage: P });
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
        expect(JSON.stringify(answer.body)).not.toContain(B);
    });
});

/**
 * [#32365, ADR-0150 D3/D5] The bare `GET /meta/action/:name`, its `/layers` and
 * its `/published`, judged over every holder, on this transport too: a package-less item the
 * environment's store holds no row of (the platform's) beside a package's is
 * refused naming both, and beside two packages' it is named with them; one
 * enabled holder answers though a disabled package registered first.
 *
 * BASE (main 89d815c5): 200 with the platform's item; 409 naming the two
 * packages only; 200 with no item (and the DISABLED package's body on `/layers`).
 */
describe('#32365 — the bare action read weighs the package-less holder and serves the one enabled holder', () => {
    const shipAction = (packageId: string | undefined, objectName: string) => registry.registerItem('action', {
        name: 'approve', label: packageId?.split('.').pop() ?? 'platform', type: 'script', objectName, target: 'approve',
        body: { language: 'js', source: 'return 1;', capabilities: [] },
    }, 'name' as never, packageId);
    const pkg = (packageId: string) => ({ kind: 'package', packageId });
    const LAYERS = '/api/v1/meta/:type/:name/layers';
    const PUBLISHED = '/api/v1/meta/:type/:name/published';
    const PLATFORM = 'the platform (registered by a plugin or the host, owned by no package)';

    it('the platform\'s item on `contact` beside A\'s on `account`: 409 naming A and the platform, on the item read, `/layers` and `/published`', async () => {
        shipAction(A, 'account');
        shipAction(undefined, 'contact');
        const answer = await drive(ITEM, { type: 'action', name: 'approve' });
        expect([answer.status, codeOf(answer), answer.body?.details?.candidates], JSON.stringify(answer.body))
            .toEqual([409, 'RESOURCE_CONFLICT', [pkg(A), { kind: 'platform' }]]);
        expect(messageOf(answer)).toContain('The platform\'s item binds it to object "contact"');
        const layers = await drive(LAYERS, { type: 'action', name: 'approve' });
        expect([layers.status, codeOf(layers)], JSON.stringify(layers.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        // `/layers` carries the refusal's candidates too (#32622, pinned below); `/published` carries its text, not its candidates.
        const published = await drive(PUBLISHED, { type: 'action', name: 'approve' });
        expect([published.status, codeOf(published)], JSON.stringify(published.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(messageOf(published)).toContain(`package "${A}"`);
        expect(messageOf(published)).toContain(PLATFORM);
    });

    it('beside two packages\' on two objects: 409 naming both packages and the package-less holder', async () => {
        shipAction(A, 'account');
        shipAction(B, 'contact');
        shipAction(undefined, 'lead');
        const answer = await drive(ITEM, { type: 'action', name: 'approve' });
        expect([answer.status, answer.body?.details?.candidates], JSON.stringify(answer.body))
            .toEqual([409, [pkg(A), pkg(B), { kind: 'platform' }]]);
        for (const door of [LAYERS, PUBLISHED]) {
            const refused = await drive(door, { type: 'action', name: 'approve' });
            expect([refused.status, codeOf(refused)], `${door} ${JSON.stringify(refused.body)}`).toEqual([409, 'RESOURCE_CONFLICT']);
            for (const holder of [`package "${A}"`, `package "${B}"`, PLATFORM]) expect(messageOf(refused), door).toContain(holder);
        }
    });

    it('a disabled package registered before the one enabled holder: both doors answer the enabled holder', async () => {
        shipAction(B, 'contact');
        shipAction(A, 'account');
        registry.disablePackage(B);
        const answer = await drive(ITEM, { type: 'action', name: 'approve' });
        expect([answer.status, labelOf(answer)], JSON.stringify(answer.body)).toEqual([200, 'alpha']);
        const layers = await drive(LAYERS, { type: 'action', name: 'approve' });
        expect(layers.status, JSON.stringify(layers.body)).toBe(200);
        expect(JSON.stringify(layers.body)).toContain('"label":"alpha"');
        expect(JSON.stringify(layers.body)).not.toContain('"label":"beta"');
    });
});

/**
 * [#32622, ADR-0150 D5] The two `/layers` refusal exits of this route that the
 * candidates option reaches beyond the two-holder read: the bare action read
 * weighing the package-less holder, and the exact qualifier of a package that
 * holds nothing. Each answers the plain read's `details.candidates`.
 */
describe('#32622 — the other `/layers` refusal exits carry `details.candidates`', () => {
    const LAYERS = '/api/v1/meta/:type/:name/layers';
    const pkg = (packageId: string) => ({ kind: 'package', packageId });
    const conflictOf = (answer: { status: number; body?: any }) =>
        [answer.status, codeOf(answer), answer.body?.details?.candidates];

    it('the bare action read, the platform\'s item beside A\'s: `/layers` names A and the platform, as the item read does', async () => {
        const shipAction = (packageId: string | undefined, objectName: string) => registry.registerItem('action', {
            name: 'approve', label: packageId?.split('.').pop() ?? 'platform', type: 'script', objectName, target: 'approve',
            body: { language: 'js', source: 'return 1;', capabilities: [] },
        }, 'name' as never, packageId);
        shipAction(A, 'account');
        shipAction(undefined, 'contact');
        const plain = await drive(ITEM, { type: 'action', name: 'approve' });
        const layers = await drive(LAYERS, { type: 'action', name: 'approve' });
        expect(conflictOf(layers), JSON.stringify(layers.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(A), { kind: 'platform' }]]);
        expect(layers.body?.details?.candidates).toEqual(plain.body?.details?.candidates);
    });

    it('`/layers?package=` of a package that holds nothing: the holder, as the item read does', async () => {
        ship('page', 'home', A);
        const plain = await drive(ITEM, { type: 'page', name: 'home' }, { package: C });
        const layers = await drive(LAYERS, { type: 'page', name: 'home' }, { package: C });
        expect(conflictOf(layers), JSON.stringify(layers.body)).toEqual([409, 'RESOURCE_CONFLICT', [pkg(A)]]);
        expect(layers.body?.details?.candidates).toEqual(plain.body?.details?.candidates);
    });
});

/**
 * [#32501, ADR-0150 D5, epic red line 2] An exact address reads one package,
 * and its answer names that package: its envelope (`_packageId`) and, on
 * `/layers`, its body. Never the package that registered the name first.
 *
 * BASE (main 874166b6 and #32183's head 6655b742, line-identical on this
 * transport and the runtime dispatcher):
 *  - `?package=<base>.custom`, two enabled holders, the other registered first:
 *    200, the base's body under the OTHER holder's `_packageId`;
 *  - the same with the other holder disabled: 404;
 *  - `/layers?package=<base>.custom`: `code` and `effective` were the first
 *    registered holder's body;
 *  - `?package=<App>.custom` and its `/layers`, two enabled modules of the App
 *    holding the name: the first registered module's item.
 *
 * Re-measured on main 2f80f2897 (#32497 landed): the `/layers` code layer at
 * `?package=<base>.custom` already answers the base's (#32497 judges it
 * through `exactQualifierItem`), so that half of the two-holder pin holds on
 * `main`; its plain-read envelope does not. Every other line stands.
 */
describe('#32501 — a pair address reads the package it names, never the first registered holder', () => {
    const P = 'com.acme.app';
    const M1 = 'com.acme.mone';
    const M2 = 'com.acme.mtwo';
    const LAYERS = '/api/v1/meta/:type/:name/layers';
    const admitSecondPermissionHolder = (type: string) => {
        if (type === 'permission') {
            vi.spyOn(registry as unknown as { securityCatalogHoldersOtherThan: () => unknown[] }, 'securityCatalogHoldersOtherThan')
                .mockReturnValue([]);
        }
    };
    const itemOf = (answer: { body?: any }) => answer.body?.item ?? answer.body?.data?.item;
    const layersOf = (answer: { body?: any }) => answer.body?.data ?? answer.body;
    const servedAs = (answer: { status: number; body?: any }, label: string, packageId: string) => {
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect([itemOf(answer)?.label, itemOf(answer)?._packageId]).toEqual([label, packageId]);
    };
    const refusedNaming = (answer: { status: number; body?: any }, named: string[]) => {
        expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        for (const id of named) expect(messageOf(answer)).toContain(`package "${id}"`);
    };
    // A signed-in caller, and the engine wired for the layered view's disabled-package step (1b).
    beforeEach(() => {
        (rest as any).resolveExecCtx = async () => ({ isSystem: true, userId: 'u1' });
        (rest as any).objectQLProvider = async () => ({ registry });
        registry.installPackage({ id: P, name: P, version: '1.0.0', type: 'app', namespace: 'app' } as never, 'code');
        for (const id of [M1, M2]) {
            registry.installPackage({
                id, name: id, version: '1.0.0', type: 'module', namespace: id.split('.').pop()!, dependencies: { [P]: '^1.0.0' },
            } as never, 'code');
        }
    });

    for (const type of PACKAGE_SCOPED_READ_TYPES) {
        it.each([['alpha first', [A, B]], ['beta first', [B, A]]] as const)(`${type}: two enabled holders (%s) — each pair address wears its base's envelope, on the plain read and /layers`, async (_order, order) => {
            admitSecondPermissionHolder(type);
            for (const id of order) ship(type, 'shared', id);
            for (const [pair, label, base] of [[`${A}.custom`, `alpha ${type}`, A], [`${B}.custom`, `beta ${type}`, B]] as const) {
                servedAs(await drive(ITEM, { type, name: 'shared' }, { package: pair }), label, base);
                const layers = await drive(LAYERS, { type, name: 'shared' }, { package: pair });
                expect(layers.status, JSON.stringify(layers.body)).toBe(200);
                const layered = layersOf(layers);
                expect([layered?.code?.label, layered?.code?._packageId, layered?.effective?.label, layered?.packageId])
                    .toEqual([label, base, label, base]);
            }
        });

        it.each([['disabled first', [B, A]], ['enabled first', [A, B]]] as const)(`${type}: the other holder disabled (%s) — the enabled base's pair serves its item`, async (_order, order) => {
            admitSecondPermissionHolder(type);
            for (const id of order) ship(type, 'shared', id);
            registry.disablePackage(B);
            const answer = await drive(ITEM, { type, name: 'shared' }, { package: `${A}.custom` });
            servedAs(answer, `alpha ${type}`, A);
            expect(JSON.stringify(answer.body)).not.toContain(B);
            // …and `/layers` at the same address (was 404 with the disabled holder registered first).
            const layers = await drive(LAYERS, { type, name: 'shared' }, { package: `${A}.custom` });
            expect(layers.status, JSON.stringify(layers.body)).toBe(200);
            expect([layersOf(layers)?.code?.label, layersOf(layers)?.packageId]).toEqual([`alpha ${type}`, A]);
        });

        it.each([['mone first', [M1, M2]], ['mtwo first', [M2, M1]]] as const)(`${type}: two enabled modules of one App hold the name (%s) — the App's pair is refused naming both, on the plain read and /layers`, async (_order, order) => {
            admitSecondPermissionHolder(type);
            for (const id of order) ship(type, 'shared', id);
            refusedNaming(await drive(ITEM, { type, name: 'shared' }, { package: `${P}.custom` }), [M1, M2]);
            refusedNaming(await drive(LAYERS, { type, name: 'shared' }, { package: `${P}.custom` }), [M1, M2]);
            // CONTROL — each module's own address serves its own item.
            servedAs(await drive(ITEM, { type, name: 'shared' }, { package: M1 }), `mone ${type}`, M1);
            servedAs(await drive(ITEM, { type, name: 'shared' }, { package: M2 }), `mtwo ${type}`, M2);
        });

        it(`${type}: one module disabled and registered first — the App's pair serves the enabled module's item, under its envelope`, async () => {
            admitSecondPermissionHolder(type);
            ship(type, 'shared', M2);
            ship(type, 'shared', M1);
            registry.disablePackage(M2);
            servedAs(await drive(ITEM, { type, name: 'shared' }, { package: `${P}.custom` }), `mone ${type}`, M1);
            // …and `/layers` at the App's pair (was 404).
            const layers = await drive(LAYERS, { type, name: 'shared' }, { package: `${P}.custom` });
            expect(layers.status, JSON.stringify(layers.body)).toBe(200);
            expect([layersOf(layers)?.code?.label, layersOf(layers)?.code?._packageId]).toEqual([`mone ${type}`, M1]);
        });

        it(`${type}: CONTROL — a single holder's pair address answers as before`, async () => {
            ship(type, 'solo', A);
            servedAs(await drive(ITEM, { type, name: 'solo' }, { package: `${A}.custom` }), `alpha ${type}`, A);
            const layers = layersOf(await drive(LAYERS, { type, name: 'solo' }, { package: `${A}.custom` }));
            expect([layers?.code?.label, layers?.packageId]).toEqual([`alpha ${type}`, A]);
        });
    }
});

/**
 * [#33456, ADR-0150 D4] The bare action read's envelope names a package only
 * for the item that package holds at its own `(object, name)`. An action is
 * keyed `(package, object, name)`, so the environment's own item bound to an
 * object no package binds the name to is served as the environment's, with no
 * package's `_packageId` / `_provenance` grafted from a holder on another
 * object. Both registration orders.
 *
 * BASE (main 1e65a389e1, the owner-key rule ablated in `lookupArtifactItem`
 * and rebuilt): the mirror shape and the single-holder cell served the
 * environment's item under the holder's `_packageId` and `_provenance:
 * 'package'`. The CONTROLs read the same before and after.
 */
describe('#33456 — the bare action read grafts a holder\'s envelope only at its own (object, name)', () => {
    let storedRows: any[] = [];
    /** A fresh composition whose store answers `storedRows` for `sys_metadata`. */
    const compose = () => {
        registry = new SchemaRegistry({ multiTenant: false });
        for (const id of [A, B]) {
            registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()! } as never, 'code');
        }
        storedRows = [];
        const engine = {
            registry,
            find: vi.fn(async (object: string) => (object === 'sys_metadata' ? storedRows.map((row) => ({ ...row })) : [])),
            findOne: vi.fn().mockResolvedValue(null),
            insert: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
            count: vi.fn().mockResolvedValue(0),
            aggregate: vi.fn().mockResolvedValue([]),
        };
        const protocol = new ObjectStackProtocolImplementation(engine as never);
        rest = new RestServer(mockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
        (rest as any).resolveExecCtx = async () => ({ isSystem: true });
        rest.registerRoutes();
    };
    beforeEach(compose);
    const body = (label: string, objectName: string | undefined) => ({
        name: 'approve', label, type: 'script', ...(objectName ? { objectName } : {}), target: 'approve',
        body: { language: 'js', source: 'return 1;', capabilities: [] },
    });
    const shipAction = (packageId: string, objectName: string) =>
        registry.registerItem('action', body(packageId.split('.').pop()!, objectName), 'name' as never, packageId);
    /** The environment's own item: the bare slot, and its active package-less row in the store. */
    const environmentAction = (objectName: string | undefined) => {
        registry.registerItem('action', body('env', objectName), 'name' as never);
        storedRows.push({ id: 'r-env', type: 'action', name: 'approve', package_id: null, state: 'active', metadata: JSON.stringify(body('env', objectName)) });
    };
    const bothOrders = (steps: Array<() => void>) => [steps, [...steps].reverse()];
    const envelopeOf = async (query: Record<string, unknown> = {}) => {
        const answer = await drive(ITEM, { type: 'action', name: 'approve' }, query);
        const item = answer.body?.item ?? answer.body?.data?.item;
        return [answer.status, item?.label, item?.objectName, item?._packageId, item?._provenance === 'package'];
    };

    for (const [shape, holder, held, other] of [
        ['mirror shape: A on `account`, the environment\'s item on `contact`', A, 'account', 'contact'],
        ['single-holder cell: B on `contact`, the environment\'s item on `account`', B, 'contact', 'account'],
        ['object-less: A on `account`, the environment\'s item object-less', A, 'account', undefined],
    ] as const) {
        it(`${shape}: the environment's item with no package's envelope (BASE: the holder's), and \`?package=\` the holder's own`, async () => {
            for (const steps of bothOrders([() => shipAction(holder, held), () => environmentAction(other)])) {
                compose();
                steps.forEach((step) => step());
                expect(await envelopeOf()).toEqual([200, 'env', other, undefined, false]);
                expect(await envelopeOf({ package: holder })).toEqual([200, holder.split('.').pop(), held, holder, true]);
            }
        });
    }

    /**
     * [#33904 item 2, ADR-0150 D4] A DISABLED package holding the name on
     * another object lends the environment's item no envelope: the face would
     * withhold an item stamped with a disabled package's `_packageId` (404).
     * Reported on main `895783a1e` by the #33385 fold's harness probe; closed
     * by #33898's owner-key lookup (the package bound at the served item's
     * object, disabled holders included, and none there).
     */
    describe('[#33904] a disabled holder on another object', () => {
        const registryOnlyAction = (objectName: string) =>
            registry.registerItem('action', body('platform', objectName), 'name' as never);
        for (const [shape, place] of [
            ['the environment\'s item (its row stored)', () => environmentAction('contact')],
            ['a package-less registry item alone', () => registryOnlyAction('contact')],
        ] as const) {
            it(`A disabled on \`account\`, ${shape} on \`contact\`: served, with no package's envelope (BASE: A's \`_packageId\`, withheld 404)`, async () => {
                for (const steps of bothOrders([() => shipAction(A, 'account'), place])) {
                    compose();
                    steps.forEach((step) => step());
                    registry.disablePackage(A);
                    const [status, , objectName, packageId, packaged] = await envelopeOf();
                    expect([status, objectName, packageId, packaged]).toEqual([200, 'contact', undefined, false]);
                }
            });
        }
    });

    /**
     * [#34258, ADR-0150 D3/D4] The package-less action row is judged at its
     * own key `(object, name)`: a key whose every holder is disabled withholds
     * it although an enabled package holds the name on another object, and an
     * enabled holder at the key keeps it served under that holder's envelope,
     * whichever holder registered first.
     */
    describe('[#34258] the withhold of a package-less action row is judged at its key', () => {
        const withC = () => registry.installPackage({ id: C, name: C, version: '1.0.0', type: 'app', namespace: 'gamma' } as never, 'code');
        it('A and B disabled on `account`, C enabled on `contact`, the environment\'s row on `account`: withheld (404), in both orders (BASE: served 200, the name judged with C enabled)', async () => {
            for (const steps of bothOrders([() => shipAction(A, 'account'), () => shipAction(B, 'account'), () => shipAction(C, 'contact'), () => environmentAction('account')])) {
                compose();
                withC();
                steps.forEach((step) => step());
                registry.disablePackage(A);
                registry.disablePackage(B);
                expect((await envelopeOf())[0]).toBe(404);
            }
        });

        it('CONTROL: A disabled and C enabled both on `account`, the environment\'s row on `account`: served as C\'s customization (BASE: withheld 404 under A\'s envelope when A registered first)', async () => {
            for (const steps of bothOrders([() => shipAction(A, 'account'), () => shipAction(C, 'account'), () => environmentAction('account')])) {
                compose();
                withC();
                steps.forEach((step) => step());
                registry.disablePackage(A);
                expect(await envelopeOf()).toEqual([200, 'env', 'account', C, true]);
            }
        });
    });

    describe('CONTROLs (unchanged)', () => {
        it('one package on one object with the environment\'s item on that object: its customization, under the package\'s envelope', async () => {
            shipAction(A, 'account');
            environmentAction('account');
            expect(await envelopeOf()).toEqual([200, 'env', 'account', A, true]);
        });

        it('two packages on one object: refused, naming both', async () => {
            shipAction(A, 'account');
            shipAction(B, 'account');
            const answer = await drive(ITEM, { type: 'action', name: 'approve' });
            expect([answer.status, codeOf(answer)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(answer.body?.details?.candidates).toEqual([{ kind: 'package', packageId: A }, { kind: 'package', packageId: B }]);
        });

        it('no package-less row: the one holder\'s own item, under its envelope', async () => {
            shipAction(A, 'account');
            expect(await envelopeOf()).toEqual([200, 'alpha', 'account', A, true]);
        });
    });
});

describe('[#42057] a draft switch value the item read does not understand is refused on the qualified route', () => {
    for (const query of [{ state: 'drafts' }, { preview: 'drafts' }, { preview: '' }]) {
        it(`\`_env\` and a namespace, ${JSON.stringify(query)}: the located 400, never the admission's answer or a plain read`, async () => {
            ship('page', 'solo', A);
            // `_env` of a name only a package holds was this admission's 409, before the value was judged.
            const env = await drive(QUALIFIED, { type: 'page', ns: '_env', name: 'solo' }, query);
            expect([env.status, codeOf(env)], JSON.stringify(env.body)).toEqual([400, 'VALIDATION_ERROR']);
            expect(messageOf(env)).toContain('is not a value this endpoint understands');
            const ns = await drive(QUALIFIED, { type: 'page', ns: 'alpha', name: 'solo' }, query);
            expect([ns.status, codeOf(ns)], JSON.stringify(ns.body)).toEqual([400, 'VALIDATION_ERROR']);
        });
    }

    it('CONTROL — `?preview=draft` and `?preview=DRAFT` still read the namespace\'s item', async () => {
        ship('page', 'solo', A);
        for (const preview of ['draft', 'DRAFT']) {
            const ns = await drive(QUALIFIED, { type: 'page', ns: 'alpha', name: 'solo' }, { preview });
            expect(ns.status, `${preview}: ${JSON.stringify(ns.body)}`).toBe(200);
            expect(labelOf(ns)).toBe('alpha page');
        }
    });
});

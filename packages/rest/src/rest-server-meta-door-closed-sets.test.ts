// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23072] The by-name `/meta` doors OUTSIDE ruling 6116165299's list each
 * declare a closed query-parameter set (AGENTS.md route rule 5), so the bundle
 * member selector `member` — honoured by the five doors in the ruling's list
 * (`rest-server-meta-member-selector.test.ts`, this card's CONTROL) — is
 * refused here with a located 400 instead of being dropped.
 *
 * Before, none of the six declared a set: `PUT /meta/email_template/x?member=zh-CN`
 * with an `en-US` body wrote `en-US` and answered 200, and `/diff`, `/layers`,
 * `/audit`, `/published` and `/references` answered the canonical member to a
 * request that named another — plausible answers about the wrong row, with no
 * status, header or field to tell them apart.
 *
 * Both halves per door, as the rule asks:
 *  - REFUSAL: `member`, and any other name the door does not read — status,
 *    the NESTED `error.code`, the located message, and the protocol never
 *    called (for `PUT`: nothing saved);
 *  - PRESERVATION: every name the door reads still reaches the protocol, and
 *    the request it received is asserted whole — never merely "still 200".
 *
 * [#26699] `/layers` left this list: the option-A ruling on #26649 extended
 * ruling 6116165299's door list to the layered read, so it reads `member` and
 * only its other refusal (an unrecognised name) is pinned here. Its member
 * pins live with both transports in `@objectstack/runtime`'s
 * `domains/meta-item-query-decision.test.ts`, and on the real engine in
 * `@objectstack/objectql`'s `environment-overlay-email-locale-restart.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// `.js` on purpose — NodeNext resolution requires the extension.
import {
    RestServer,
    META_ITEM_SAVE_PARAMS,
    META_ITEM_REFERENCES_PARAMS,
    META_ITEM_LAYERS_PARAMS,
    META_ITEM_AUDIT_PARAMS,
    META_ITEM_DIFF_PARAMS,
    META_ITEM_PUBLISHED_PARAMS,
} from './rest-server.js';
// Paid at collection, not inside a clocked case (check-test-source-alias).
import '@objectstack/objectql';
import { unknownQueryParamMessage } from './query-allowlist.js';

const META = '/api/v1/meta';
const ITEM = `${META}/:type/:name`;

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
        _headers: {} as Record<string, string>,
        json: vi.fn(function (this: any, body: any) { this._body = body; return this; }),
        send: vi.fn(function (this: any) { return this; }),
        write: vi.fn(function (this: any) { return true; }),
        end: vi.fn(function (this: any) { return this; }),
        setHeader: vi.fn(function (this: any) { return this; }),
        status: vi.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
        header: vi.fn(function (this: any, k: string, v: string) { this._headers[k] = v; return this; }),
    };
    return res;
}

const EN = { name: 'acme.welcome', label: 'Welcome', locale: 'en-US', subject: 'en', bodyHtml: '<p>en</p>' };

/** A RestServer over a stubbed protocol whose six doors each answer something servable. */
function boot() {
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({
            version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' },
        }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn().mockResolvedValue({ items: [] }),
        getMetaItem: vi.fn().mockResolvedValue({ type: 'email_template', name: 'acme.welcome', item: EN, lock: 'none' }),
        getMetaItemLayered: vi.fn().mockResolvedValue({
            type: 'email_template', name: 'acme.welcome', code: null, overlay: EN, overlayScope: 'env', effective: EN,
        }),
        saveMetaItem: vi.fn().mockResolvedValue({ success: true, version: 'v1', seq: 1 }),
        findReferencesToMeta: vi.fn().mockResolvedValue({ references: [] }),
        auditMetaItem: vi.fn().mockResolvedValue({ events: [] }),
        diffMetaItem: vi.fn().mockResolvedValue({
            type: 'email_template', name: 'acme.welcome', fromVersion: 1, toVersion: 2, added: [], removed: [], changed: [],
        }),
    };
    const rest = new RestServer(
        mockServer() as any,
        protocol as any,
        { api: { requireAuth: false }, metadata: { enableCache: false } } as any,
    );
    // `isSystem` clears the capability and authoring gates that run BEFORE the
    // query is read, so every request reaches the rule it is named after.
    (rest as any).resolveExecCtx = async () => ({ isSystem: true, userId: 'u1' });
    rest.registerRoutes();

    const drive = async (method: string, path: string, query: Record<string, unknown>, body: unknown = {}) => {
        const found = (rest as any).getRoutes().find((r: any) => r.method === method && r.path === path);
        if (!found) throw new Error(`route not registered: ${method} ${path}`);
        const res = mockRes();
        await found.handler({
            method, path, params: { type: 'email_template', name: 'acme.welcome' }, query, headers: {}, body,
        } as any, res);
        return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0] };
    };
    return { protocol, drive };
}

/** The six doors: the route, its declared set, the protocol method it reaches and a body it accepts. */
const DOORS = [
    { door: 'PUT item (save)', method: 'PUT', path: ITEM, set: META_ITEM_SAVE_PARAMS, call: 'saveMetaItem', body: EN },
    { door: 'GET /references', method: 'GET', path: `${ITEM}/references`, set: META_ITEM_REFERENCES_PARAMS, call: 'findReferencesToMeta', body: {} },
    { door: 'GET /layers', method: 'GET', path: `${ITEM}/layers`, set: META_ITEM_LAYERS_PARAMS, call: 'getMetaItemLayered', body: {}, readsMember: true },
    { door: 'GET /audit', method: 'GET', path: `${ITEM}/audit`, set: META_ITEM_AUDIT_PARAMS, call: 'auditMetaItem', body: {} },
    { door: 'GET /diff', method: 'GET', path: `${ITEM}/diff`, set: META_ITEM_DIFF_PARAMS, call: 'diffMetaItem', body: {} },
    { door: 'GET /published', method: 'GET', path: `${ITEM}/published`, set: META_ITEM_PUBLISHED_PARAMS, call: 'getMetaItemLayered', body: {} },
] as const;

describe('[#23072] each by-name /meta door outside the ruling\'s list declares a closed query set', () => {
    it('the measured sets — none carries the member selector but [#26699] `/layers`', () => {
        expect([...META_ITEM_SAVE_PARAMS].sort()).toEqual(['createOnly', 'force', 'mode', 'package', 'surface']);
        expect([...META_ITEM_REFERENCES_PARAMS]).toEqual([]);
        expect([...META_ITEM_LAYERS_PARAMS]).toEqual(['package', 'member']);
        expect([...META_ITEM_AUDIT_PARAMS]).toEqual(['limit', 'package']);
        // [#33308] `package`: the holder whose versions a by-package name's diff compares.
        expect([...META_ITEM_DIFF_PARAMS].sort()).toEqual(['from', 'fromVersion', 'package', 'to', 'toVersion']);
        expect([...META_ITEM_PUBLISHED_PARAMS]).toEqual([]);
        for (const entry of DOORS) {
            if ('readsMember' in entry) expect(entry.set).toContain('member');
            else expect(entry.set).not.toContain('member');
        }
    });

    for (const { door, method, path, set, call, body } of DOORS.filter((d) => !('readsMember' in d))) {
        it(`${door}: REFUSAL — \`?member=\` is a located 400 naming it, and the protocol is never called`, async () => {
            const { protocol, drive } = boot();
            const answer = await drive(method, path, { member: 'zh-CN' }, body);
            expect(answer.status, JSON.stringify(answer.body)).toBe(400);
            expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
            expect(answer.body?.error?.message).toBe(unknownQueryParamMessage(['member'], [...set].sort()));
            expect(protocol[call], 'the door answered before the protocol').not.toHaveBeenCalled();
        });
    }

    for (const { door, method, path, set, call, body } of DOORS) {
        it(`${door}: REFUSAL — an unrecognised name is refused the same way`, async () => {
            const { protocol, drive } = boot();
            const answer = await drive(method, path, { memeber: 'zh-CN' }, body);
            expect(answer.status, JSON.stringify(answer.body)).toBe(400);
            expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
            expect(answer.body?.error?.message).toBe(unknownQueryParamMessage(['memeber'], [...set].sort()));
            expect(protocol[call]).not.toHaveBeenCalled();
        });
    }

    it('PUT: the card\'s case — `?member=zh-CN` beside an `en-US` body saves nothing', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('PUT', ITEM, { member: 'zh-CN', mode: 'draft' }, EN);
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.message).toMatch(/^The "member" query parameter is not supported by this endpoint\./);
        expect(answer.body?.error?.message).toContain('Supported parameters: createOnly, force, mode, package, surface.');
        expect(protocol.saveMetaItem).not.toHaveBeenCalled();
    });

    it('a door that reads no parameter says so, rather than listing nothing', async () => {
        const { drive } = boot();
        for (const path of [`${ITEM}/references`, `${ITEM}/published`]) {
            const answer = await drive('GET', path, { member: 'zh-CN' });
            expect(answer.body?.error?.message, path).toMatch(/This endpoint takes no query parameters\.$/);
            expect(answer.body?.error?.message, path).not.toContain('Supported parameters');
        }
    });
});

describe('[#23072] PRESERVATION — every name each door reads still reaches its protocol method', () => {
    it('PUT item: `force`, `package` and `mode` reach `saveMetaItem`', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('PUT', ITEM, { force: 'true', package: 'com.acme.mail', mode: 'draft' }, EN);
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.saveMetaItem.mock.calls[0][0]).toEqual({
            type: 'email_template', name: 'acme.welcome', item: EN, writeFace: 'meta-envelope',
            mode: 'draft', actor: 'u1', force: true, packageId: 'com.acme.mail',
            // [#32656] Server-stated off the caller's context, never read from the wire.
            userTextLocales: [],
        });
    });

    it('GET /references: no parameter, the type, the name and the caller reach `findReferencesToMeta`', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', `${ITEM}/references`, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.findReferencesToMeta.mock.calls[0][0]).toEqual({
            type: 'email_template', name: 'acme.welcome',
            // Server-stated off the caller's context, never read from the wire.
            caller: { isSystem: true, userId: 'u1' },
        });
    });

    it('GET /layers: `package` reaches `getMetaItemLayered`', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', `${ITEM}/layers`, { package: 'com.acme.mail' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.getMetaItemLayered.mock.calls[0][0]).toEqual({
            type: 'email_template', name: 'acme.welcome', packageId: 'com.acme.mail',
            // [#42072] Server-stated off the caller's context, never read from the wire.
            userTextLocales: [],
        });
    });

    it('GET /audit: `limit` reaches `auditMetaItem`', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', `${ITEM}/audit`, { limit: '5' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.auditMetaItem.mock.calls[0][0]).toEqual({ type: 'email_template', name: 'acme.welcome', limit: 5 });
    });

    it('GET /diff: both bounds reach `diffMetaItem`, under either spelling', async () => {
        for (const query of [{ from: '1', to: '2' }, { fromVersion: '1', toVersion: '2' }]) {
            const { protocol, drive } = boot();
            const answer = await drive('GET', `${ITEM}/diff`, query);
            expect(answer.status, JSON.stringify(answer.body)).toBe(200);
            expect(protocol.diffMetaItem.mock.calls[0][0], JSON.stringify(query)).toEqual({
                type: 'email_template', name: 'acme.welcome', fromVersion: 1, toVersion: 2,
            });
        }
    });

    it('GET /published: no parameter, the overlay is read and served', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('GET', `${ITEM}/published`, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.getMetaItemLayered.mock.calls[0][0]).toEqual({ type: 'email_template', name: 'acme.welcome' });
        expect(answer.body).toEqual(EN);
    });
});

/**
 * [#24395] `?surface=` on `PUT /meta/:type/:name`: the save's authoring
 * surface, read through `metaSaveRequestOptions` (the runtime dispatcher's
 * half is `meta-save-preconditions-parity.test.ts`'s). Both halves per value:
 * the arguments the protocol received, or a located 400 and no call at all.
 */
describe('[#24395] ?surface= on the REST save door: studio and api reach the save, copilot never does', () => {
    for (const surface of ['studio', 'api'] as const) {
        it(`PRESERVATION — ?surface=${surface} reaches saveMetaItem as \`surface\`, beside \`mode\``, async () => {
            const { protocol, drive } = boot();
            const answer = await drive('PUT', ITEM, { mode: 'draft', surface }, EN);
            expect(answer.status, JSON.stringify(answer.body)).toBe(200);
            expect(protocol.saveMetaItem).toHaveBeenCalledTimes(1);
            expect(protocol.saveMetaItem.mock.calls[0][0]).toMatchObject({ mode: 'draft', surface });
        });
    }

    it('PRESERVATION — no ?surface= sends no `surface` member: the protocol stamps api', async () => {
        const { protocol, drive } = boot();
        expect((await drive('PUT', ITEM, { mode: 'draft' }, EN)).status).toBe(200);
        expect('surface' in protocol.saveMetaItem.mock.calls[0][0]).toBe(false);
    });

    for (const [label, surface] of [
        ['copilot — an in-process tool\'s mark, never a remote caller\'s', 'copilot'],
        ['mcp — the MCP build door\'s mark, never a remote caller\'s (#27176)', 'mcp'],
        ['a case variant, never folded to studio', 'Studio'],
        ['an unknown value, never read as api', 'robot'],
        ['an empty value', ''],
    ] as const) {
        it(`REFUSAL — ?surface= ${label}: 400 VALIDATION_ERROR, nothing saved`, async () => {
            const { protocol, drive } = boot();
            const answer = await drive('PUT', ITEM, { mode: 'draft', surface }, EN);
            expect(answer.status, JSON.stringify(answer.body)).toBe(400);
            expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
            expect(answer.body?.error?.message).toContain('surface');
            expect(protocol.saveMetaItem).not.toHaveBeenCalled();
        });
    }

    it('REFUSAL — a repeated ?surface= is refused by the arity rule, nothing saved', async () => {
        const { protocol, drive } = boot();
        const answer = await drive('PUT', ITEM, { surface: ['studio', 'api'] }, EN);
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(protocol.saveMetaItem).not.toHaveBeenCalled();
    });
});

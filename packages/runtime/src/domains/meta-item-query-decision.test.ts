// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23072] The runtime dispatcher's by-name `/meta` doors ask THE query
 * decision `RestServer`'s doors ask (`metaItemQueryRefusal` in
 * `@objectstack/rest`, ruling 6138588561), and the item read honours the
 * bundle member selector — and [#26699] so does `/layers`.
 *
 * The dispatcher is the only `/meta` answer on a host that mounts just the
 * `${prefix}/*` catch-all (`@objectstack/hono`'s `createHonoApp`). Its item
 * read, `PUT`, `/layers` and `/published` declared no closed query set: a
 * `GET …?member=zh-CN` was answered with the CANONICAL member, a misspelled
 * `?memeber=` the same, and a `PUT ?member=zh-CN` beside an `en-US` body wrote
 * `en-US` — each a plausible answer to a request it did not read.
 *
 * Both halves per door, as AGENTS.md route rule 5 asks:
 *  - REFUSAL — status, the nested `error.code`, the located sentence (the one
 *    `RestServer` answers, where the doors share a set), and the protocol
 *    never called;
 *  - PRESERVATION — the request the protocol actually received.
 *
 * The VALUE of `?member=` is the protocol's to judge: those pins drive a REAL
 * `ObjectStackProtocolImplementation` over an engine that is never reached
 * (`{}`), so a 400 there is the protocol's own refusal, before any store read,
 * and it must come out of this transport as itself — never swallowed by a
 * lookup's `catch` and answered by a name-keyed fallback.
 */

import { describe, it, expect, vi, afterAll } from 'vitest';
// The dispatcher's package store loads the metadata service lazily; pay that load at collection, never in a clocked case.
import '@objectstack/metadata';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from '@objectstack/rest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { METADATA_READ_ADVISOR_SERVICE, type MetadataReadAdvisorInput } from '@objectstack/spec/contracts';
import { SysMetadata } from '@objectstack/platform-objects/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const NAME = 'acme.welcome';
/** One `email_template` bundle: the canonical member (`en-US`) and one more. */
const MEMBERS: Record<string, Record<string, unknown>> = {
    'en-US': { name: NAME, label: 'Welcome', locale: 'en-US', subject: 'Welcome', bodyHtml: '<p>en</p>' },
    'zh-CN': { name: NAME, label: 'Welcome', locale: 'zh-CN', subject: '欢迎', bodyHtml: '<p>zh</p>' },
};

/** A caller every gate before the query admits: the save door's `manage_metadata`, the draft doors' exemption. */
const AUTHOR = { userId: 'u_author', isSystem: false, systemPermissions: ['manage_metadata'] };

/**
 * The protocol, as `metadata-protocol` answers these reads for one bundle: a
 * named member's body or, for a member the bundle does not hold, the
 * item-less envelope; no member, the canonical one.
 */
function protocolDouble() {
    const envelope = (item: unknown) => ({
        type: 'email_template', name: NAME, item, lock: 'none', editable: true, deletable: true, resettable: false,
    });
    return {
        getMetaTypes: vi.fn(async () => ({ types: ['email_template', 'view', 'object'] })),
        getMetaItem: vi.fn(async ({ member }: any) => envelope(MEMBERS[member ?? 'en-US'])),
        // [#26699] The named member's layers, none for a member the bundle does not hold.
        getMetaItemLayered: vi.fn(async ({ type, name, member }: any) => ({
            type, name, code: MEMBERS[member ?? 'en-US'] ?? null, overlay: null, overlayScope: null,
            effective: MEMBERS[member ?? 'en-US'] ?? null,
            lock: 'none', editable: true, deletable: true, resettable: false,
        })),
        saveMetaItem: vi.fn(async (_request: unknown) => ({ success: true, version: 'v1' })),
    };
}

/** A `MetadataService` that answers every name — with the canonical member, the only one it keys. */
function metadataServiceDouble() {
    return {
        getItem: vi.fn(async () => MEMBERS['en-US']),
        getPublished: vi.fn(async () => MEMBERS['en-US']),
    };
}

// ── The dispatcher ────────────────────────────────────────────────────────────

function bootDispatcher(services: Record<string, unknown>, caller: Record<string, unknown> = AUTHOR) {
    const get = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) };
    const dispatcher = new HttpDispatcher(kernel);
    const call = async (method: string, path: string, query: Record<string, unknown> = {}, body?: unknown) => {
        const res = await dispatcher.handleMetadata(path, {
            request: { headers: {} },
            environmentId: 'platform',
            executionContext: { ...caller },
        } as any, method, body, query);
        if (!res.response) throw new Error(`the dispatcher did not handle ${method} ${path}`);
        return { status: res.response.status, body: res.response.body };
    };
    return { call };
}

// ── RestServer, the reference refusals ────────────────────────────────────────

function bootRest(protocol: unknown) {
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest: any = new RestServer(server as any, protocol as any, { api: { requireAuth: false }, metadata: { enableCache: false } } as any);
    rest.resolveExecCtx = async () => ({ ...AUTHOR });
    rest.registerRoutes();
    const drive = async (routePath: string, params: Record<string, string>, query: Record<string, unknown>) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === routePath);
        if (!route) throw new Error(`GET ${routePath} is not registered`);
        const res: any = { statusCode: 200, headers: {} };
        res.status = (c: number) => { res.statusCode = c; return res; };
        res.json = (b: unknown) => { res.body = b; return res; };
        res.header = (k: string, v: string) => { res.headers[k] = v; return res; };
        res.send = () => res; res.setHeader = () => res; res.write = () => true; res.end = () => res;
        await route.handler({ method: 'GET', path: routePath, params, query, headers: {}, body: {} }, res);
        // The nested gates write `{ error: { code, message } }`; the route error door the flat `{ error, code }`.
        const body = res.body;
        return {
            status: res.statusCode,
            code: typeof body?.error === 'object' ? body.error.code : body?.code,
            message: typeof body?.error === 'object' ? body.error.message : body?.error,
        };
    };
    const META = '/api/v1/meta';
    return {
        item: (query: Record<string, unknown>) => drive(`${META}/:type/:name`, { type: 'email_template', name: NAME }, query),
        layers: (query: Record<string, unknown>) => drive(`${META}/:type/:name/layers`, { type: 'email_template', name: NAME }, query),
        published: (query: Record<string, unknown>) => drive(`${META}/:type/:name/published`, { type: 'email_template', name: NAME }, query),
        // [#42057] The list, for the `?preview=` value's refusal.
        list: (query: Record<string, unknown>) => drive(`${META}/:type`, { type: 'email_template' }, query),
    };
}

const ITEM = `/email_template/${NAME}`;

/** The two transports refuse one request with one code and one sentence, each in its own body. */
async function sameRefusal(
    door: 'item' | 'layers' | 'published' | 'list',
    query: Record<string, unknown>,
    dispatcherAnswer: { status: number; body: any },
) {
    const reference = await bootRest(protocolDouble())[door]({ ...query });
    expect(reference.status).toBe(400);
    expect(dispatcherAnswer.status).toBe(400);
    expect(dispatcherAnswer.body?.success).toBe(false);
    expect(dispatcherAnswer.body?.error?.code).toBe(reference.code);
    expect(dispatcherAnswer.body?.error?.message).toBe(reference.message);
    return reference;
}

// ── The item read's `?state=` value ([#41943]) ───────────────────────────────

/** Drive one query through RestServer's item read, returning its answer and the protocol it read. */
async function restItem(query: Record<string, unknown>) {
    const protocol = protocolDouble();
    const answer = await bootRest(protocol).item({ ...query });
    return { answer, protocol };
}

describe('[#41943] GET /meta/:type/:name: a `?state=` value the read does not understand is ONE refusal on both transports', () => {
    for (const state of ['drafts', 'published', 'bogus', '']) {
        it(`REFUSAL — \`?state=${state}\` is the located 400 on both transports, and nothing is read`, async () => {
            const protocol = protocolDouble();
            const metadata = metadataServiceDouble();
            const answer = await bootDispatcher({ protocol, metadata }).call('GET', ITEM, { state });
            const reference = await sameRefusal('item', { state }, answer);
            expect(reference.code).toBe('VALIDATION_ERROR');
            expect(reference.message).toMatch(/^The "state" query parameter names which lifecycle row the request reads or resets/);
            expect(reference.message).toContain('Accepted values: active, draft.');
            expect(protocol.getMetaItem, 'the dispatcher answered the active item').not.toHaveBeenCalled();
            expect(metadata.getItem).not.toHaveBeenCalled();
            const rest = await restItem({ state });
            expect(rest.answer.status).toBe(400);
            expect(rest.protocol.getMetaItem, 'RestServer answered the active item').not.toHaveBeenCalled();
        });
    }

    it('PRESERVATION — `?state=draft` (in any case) reaches `getMetaItem` as the draft read on both transports', async () => {
        for (const state of ['draft', 'DRAFT']) {
            const protocol = protocolDouble();
            const answer = await bootDispatcher({ protocol }).call('GET', ITEM, { state });
            expect(answer.status, `${state}: ${JSON.stringify(answer.body)}`).toBe(200);
            expect(protocol.getMetaItem.mock.calls[0][0], state).toMatchObject({ type: 'email_template', name: NAME, state: 'draft' });
            const rest = await restItem({ state });
            expect(rest.answer.status, `${state}: ${JSON.stringify(rest.answer)}`).toBe(200);
            expect(rest.protocol.getMetaItem.mock.calls[0][0], state).toMatchObject({ type: 'email_template', name: NAME, state: 'draft' });
        }
    });

    it('PRESERVATION — `?state=active` is the live read on both transports: no `state` handed to `getMetaItem`', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', ITEM, { state: 'active' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.getMetaItem.mock.calls[0][0]).not.toHaveProperty('state');
        const rest = await restItem({ state: 'active' });
        expect(rest.answer.status, JSON.stringify(rest.answer)).toBe(200);
        expect(rest.protocol.getMetaItem.mock.calls[0][0]).not.toHaveProperty('state');
    });
});

// ── The `?preview=` value on the item read and the list ([#42057]) ─────────────

describe('[#42057] GET /meta/:type/:name and GET /meta/:type: a `?preview=` value the door does not understand is ONE refusal on both transports', () => {
    for (const preview of ['drafts', 'true', '']) {
        it(`REFUSAL — item read, \`?preview=${preview}\`: the located 400 on both transports, and nothing is read`, async () => {
            const protocol = protocolDouble();
            const metadata = metadataServiceDouble();
            const answer = await bootDispatcher({ protocol, metadata }).call('GET', ITEM, { preview });
            const reference = await sameRefusal('item', { preview }, answer);
            expect(reference.code).toBe('VALIDATION_ERROR');
            expect(reference.message).toMatch(/^The "preview" query parameter asks for pending drafts to be overlaid on the answer/);
            expect(reference.message).toContain('Accepted values: draft.');
            expect(protocol.getMetaItem, 'the dispatcher answered the plain read').not.toHaveBeenCalled();
            expect(metadata.getItem).not.toHaveBeenCalled();
            const rest = await restItem({ preview });
            expect(rest.answer.status).toBe(400);
            expect(rest.protocol.getMetaItem, 'RestServer answered the plain read').not.toHaveBeenCalled();
        });

        it(`REFUSAL — list, \`?preview=${preview}\`: the located 400 on both transports`, async () => {
            const protocol = { ...protocolDouble(), getMetaItems: vi.fn(async () => ({ items: [] })) };
            const answer = await bootDispatcher({ protocol }).call('GET', '/email_template', { preview });
            const reference = await sameRefusal('list', { preview }, answer);
            expect(reference.message).toMatch(/^The "preview" query parameter asks for pending drafts/);
            expect(protocol.getMetaItems).not.toHaveBeenCalled();
        });
    }

    it('PRESERVATION — item read, `?preview=draft` (in any case) reaches `getMetaItem` as the preview on both transports', async () => {
        for (const preview of ['draft', 'DRAFT']) {
            const protocol = protocolDouble();
            const answer = await bootDispatcher({ protocol }).call('GET', ITEM, { preview });
            expect(answer.status, `${preview}: ${JSON.stringify(answer.body)}`).toBe(200);
            expect(protocol.getMetaItem.mock.calls[0][0], preview).toMatchObject({ type: 'email_template', name: NAME, previewDrafts: true });
            const rest = await restItem({ preview });
            expect(rest.answer.status, `${preview}: ${JSON.stringify(rest.answer)}`).toBe(200);
            expect(rest.protocol.getMetaItem.mock.calls[0][0], preview).toMatchObject({ type: 'email_template', name: NAME, previewDrafts: true });
        }
    });
});

// ── The item read ─────────────────────────────────────────────────────────────

describe('[#23072] GET /meta/:type/:name on the dispatcher: the member selector is honoured', () => {
    it('PRESERVATION — `?member=zh-CN` reaches `getMetaItem` and answers THAT member\'s body', async () => {
        const protocol = protocolDouble();
        const { call } = bootDispatcher({ protocol });
        const answer = await call('GET', ITEM, { member: 'zh-CN', package: 'com.acme.mail' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(answer.body?.data?.item?.locale).toBe('zh-CN');
        expect(answer.body?.data?.item?.subject).toBe('欢迎');
        expect(protocol.getMetaItem).toHaveBeenCalledTimes(1);
        expect(protocol.getMetaItem.mock.calls[0][0]).toMatchObject({
            type: 'email_template', name: NAME, packageId: 'com.acme.mail', member: 'zh-CN',
        });
    });

    it('CONTROL — no selector sends no `member` key and answers the canonical member', async () => {
        const protocol = protocolDouble();
        const { call } = bootDispatcher({ protocol });
        const answer = await call('GET', ITEM, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(answer.body?.data?.item?.locale).toBe('en-US');
        expect(Object.keys(protocol.getMetaItem.mock.calls[0][0])).not.toContain('member');
    });

    it('PRESERVATION — the draft read (`?state=draft`) and the preview (`?preview=draft`) hand the member on too', async () => {
        for (const query of [{ state: 'draft', member: 'zh-CN' }, { preview: 'draft', member: 'zh-CN' }]) {
            const protocol = protocolDouble();
            const { call } = bootDispatcher({ protocol });
            const answer = await call('GET', ITEM, query);
            expect(answer.status, `${JSON.stringify(query)}: ${JSON.stringify(answer.body)}`).toBe(200);
            expect(protocol.getMetaItem.mock.calls[0][0], JSON.stringify(query)).toMatchObject({ member: 'zh-CN' });
        }
        const protocol = protocolDouble();
        await bootDispatcher({ protocol }).call('GET', ITEM, { state: 'draft', member: 'zh-CN' });
        expect(protocol.getMetaItem.mock.calls[0][0]).toMatchObject({ state: 'draft', member: 'zh-CN' });
    });

    it('a member the bundle does not hold is ABSENT — the name-keyed MetadataService never answers it with the canonical one', async () => {
        const protocol = protocolDouble();
        const metadata = metadataServiceDouble();
        const { call } = bootDispatcher({ protocol, metadata });
        const answer = await call('GET', ITEM, { member: 'ja-JP' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(404);
        expect(metadata.getItem, 'the fallback keys by name, so it can only answer the canonical member').not.toHaveBeenCalled();
    });

    it('CONTROL — with no member named, an item the protocol misses still falls through to the MetadataService', async () => {
        const protocol = { ...protocolDouble(), getMetaItem: vi.fn(async () => ({ type: 'email_template', name: NAME, item: undefined })) };
        const metadata = metadataServiceDouble();
        const answer = await bootDispatcher({ protocol, metadata }).call('GET', ITEM, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(metadata.getItem).toHaveBeenCalledTimes(1);
    });
});

describe('[#23072] GET /meta/:type/:name on the dispatcher: the query decision refuses what RestServer refuses', () => {
    it('REFUSAL — a misspelled selector is the located 400, with RestServer\'s code and sentence, and nothing is read', async () => {
        const protocol = protocolDouble();
        const metadata = metadataServiceDouble();
        const answer = await bootDispatcher({ protocol, metadata }).call('GET', ITEM, { memeber: 'zh-CN' });
        const reference = await sameRefusal('item', { memeber: 'zh-CN' }, answer);
        expect(reference.code).toBe('VALIDATION_ERROR');
        expect(reference.message).toContain('"memeber" query parameter is not supported');
        expect(reference.message).toContain('Supported parameters: callerPackage, layers, locale, member, package, preview, state.');
        expect(protocol.getMetaItem).not.toHaveBeenCalled();
        expect(metadata.getItem).not.toHaveBeenCalled();
    });

    it('REFUSAL — a repeated selector is refused, never resolved', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', ITEM, { member: ['zh-CN', 'ja-JP'] });
        const reference = await sameRefusal('item', { member: ['zh-CN', 'ja-JP'] }, answer);
        expect(reference.message).toContain('"member" query parameter was supplied 2 times');
        expect(protocol.getMetaItem).not.toHaveBeenCalled();
    });

    it('PRESERVATION — a selector supplied once as a one-element array is read as that one member', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', ITEM, { member: ['zh-CN'] });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.getMetaItem.mock.calls[0][0]).toMatchObject({ member: 'zh-CN' });
    });

    it('REFUSAL — a member on the layered view (`?layers=`) is refused, not answered with the canonical member\'s layers', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', ITEM, { layers: 'true', member: 'zh-CN' });
        const reference = await sameRefusal('item', { layers: 'true', member: 'zh-CN' }, answer);
        expect(reference.message).toContain('"member" selector is not served by the layered view');
        expect(protocol.getMetaItemLayered).not.toHaveBeenCalled();
        expect(protocol.getMetaItem).not.toHaveBeenCalled();
    });

    it('CONTROL — every name the route reads still passes the decision', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', ITEM, {
            state: 'active', preview: 'draft', package: 'com.acme.mail', locale: 'zh-CN', layers: '', member: 'zh-CN',
        });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.getMetaItem.mock.calls[0][0]).toMatchObject({ packageId: 'com.acme.mail', member: 'zh-CN' });
    });
});

describe('[#23072] the selector\'s VALUE is the protocol\'s refusal, and it comes out as itself', () => {
    const real = () => new ObjectStackProtocolImplementation({} as never);

    it('a selector on a type with no members: the protocol\'s located 400 — never swallowed into the MetadataService fallback', async () => {
        const protocol = real();
        const spy = vi.spyOn(protocol, 'getMetaItem');
        const metadata = metadataServiceDouble();
        const answer = await bootDispatcher({ protocol, metadata }).call('GET', '/view/task_grid', { member: 'zh-CN' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toMatch(
            /^The "member" selector names a bundle member, and a 'view' item has none: its identity is its name alone\./,
        );
        // Reached, and refused there: the engine (`{}`) was never read.
        expect(spy).toHaveBeenCalledTimes(1);
        expect(metadata.getItem).not.toHaveBeenCalled();
    });

    it('the `object` branch: the protocol answers a named member first, and the registry never serves its schema for it', async () => {
        const protocol = real();
        const getObject = vi.fn(() => ({ name: 'invoice', fields: {} }));
        const objectql = { registry: { getObject } };
        const answer = await bootDispatcher({ protocol, objectql }).call('GET', '/object/invoice', { member: 'zh-CN' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toMatch(/^The "member" selector names a bundle member, and a 'object' item has none/);
        expect(getObject).not.toHaveBeenCalled();
    });

    it('a blank selector is refused, never read as the canonical member', async () => {
        const answer = await bootDispatcher({ protocol: real(), metadata: metadataServiceDouble() })
            .call('GET', ITEM, { member: '  ' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toMatch(/^The "member" selector is blank\./);
    });
});

// ── /layers and /published ────────────────────────────────────────────────────

describe('[#23072 · #26699] GET /meta/:type/:name/layers on the dispatcher: its closed set is `package` and `member`', () => {
    it('REFUSAL — an unrecognised name is the located 400 RestServer\'s `/layers` answers, before the layered read', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', `${ITEM}/layers`, { memeber: 'zh-CN' });
        const reference = await sameRefusal('layers', { memeber: 'zh-CN' }, answer);
        expect(reference.message).toContain('Supported parameters: member, package.');
        expect(protocol.getMetaItemLayered).not.toHaveBeenCalled();
    });

    it('REFUSAL — a repeated `package` is refused, never read as no package', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', `${ITEM}/layers`, { package: ['a', 'b'] });
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toContain('"package" query parameter was supplied 2 times');
        expect(protocol.getMetaItemLayered).not.toHaveBeenCalled();
    });

    it('[#26699] REFUSAL — a repeated `member` is one refusal on both transports, before the layered read', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', `${ITEM}/layers`, { member: ['zh-CN', 'ja-JP'] });
        const reference = await sameRefusal('layers', { member: ['zh-CN', 'ja-JP'] }, answer);
        expect(reference.message).toContain('"member" query parameter was supplied 2 times');
        expect(protocol.getMetaItemLayered).not.toHaveBeenCalled();
    });

    it('PRESERVATION — `?package=` still scopes the layered read, and no selector sends no `member` key', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', `${ITEM}/layers`, { package: 'com.acme.mail' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        // [#42072] `userTextLocales` is server-stated off the caller's context (which names no locale here).
        expect(protocol.getMetaItemLayered.mock.calls[0][0]).toEqual({ type: 'email_template', name: NAME, packageId: 'com.acme.mail', userTextLocales: [] });
    });

    it('[#26699] PRESERVATION — `?member=zh-CN` reaches `getMetaItemLayered` on both transports, with the package beside it', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', `${ITEM}/layers`, { member: ['zh-CN'], package: 'com.acme.mail' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(answer.body?.data?.code).toEqual(MEMBERS['zh-CN']);
        // [#42072] …beside the caller's user-text locales, stated off its context on both transports.
        const expected = { type: 'email_template', name: NAME, packageId: 'com.acme.mail', member: 'zh-CN', userTextLocales: [] };
        expect(protocol.getMetaItemLayered.mock.calls[0][0]).toEqual(expected);

        const restProtocol = protocolDouble();
        const reference = await bootRest(restProtocol).layers({ member: 'zh-CN', package: 'com.acme.mail' });
        expect(reference.status).toBe(200);
        expect(restProtocol.getMetaItemLayered.mock.calls[0][0]).toEqual(expected);
    });

    it('[#26699] a member no layer holds is the absent item on both transports — never the canonical member\'s layers', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('GET', `${ITEM}/layers`, { member: 'fr-FR' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(404);
        expect(answer.body?.data).toBeUndefined();
        const reference = await bootRest(protocolDouble()).layers({ member: 'fr-FR' });
        expect(reference.status).toBe(404);
    });

    it('[#26699] a member on a type with no members is the protocol\'s located 400 on both transports, code and status', async () => {
        const real = () => new ObjectStackProtocolImplementation({} as never);
        const noMembers = /^The "member" selector names a bundle member, and a 'view' item has none: its identity is its name alone\./;
        const protocol = real();
        const spy = vi.spyOn(protocol, 'getMetaItemLayered');
        const answer = await bootDispatcher({ protocol }).call('GET', '/view/task_grid/layers', { member: 'zh-CN' });
        expect(answer.status, JSON.stringify(answer.body)).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toMatch(noMembers);
        // Reached, and refused there: the engine (`{}`) was never read.
        expect(spy).toHaveBeenCalledTimes(1);

        const server = {
            get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
            listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
        };
        const rest: any = new RestServer(server as any, real() as any, { api: { requireAuth: false }, metadata: { enableCache: false } } as any);
        rest.resolveExecCtx = async () => ({ ...AUTHOR });
        rest.registerRoutes();
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name/layers');
        const res: any = { statusCode: 200 };
        res.status = (c: number) => { res.statusCode = c; return res; };
        res.json = (b: unknown) => { res.body = b; return res; };
        res.header = () => res; res.send = () => res; res.setHeader = () => res;
        await route.handler({
            method: 'GET', path: '/api/v1/meta/view/task_grid/layers', params: { type: 'view', name: 'task_grid' },
            query: { member: 'zh-CN' }, headers: {}, body: {},
        }, res);
        expect(res.statusCode, JSON.stringify(res.body)).toBe(400);
        const code = typeof res.body?.error === 'object' ? res.body.error.code : res.body?.code;
        const message = typeof res.body?.error === 'object' ? res.body.error.message : res.body?.error;
        expect(code).toBe('VALIDATION_ERROR');
        expect(message).toMatch(noMembers);
    });
});

describe('[#23072] GET /meta/:type/:name/published on the dispatcher: its closed set is EMPTY', () => {
    it('REFUSAL — `?member=` is the located 400 RestServer\'s `/published` answers, and nothing is read', async () => {
        const protocol = protocolDouble();
        const metadata = metadataServiceDouble();
        const answer = await bootDispatcher({ protocol, metadata }).call('GET', `${ITEM}/published`, { member: 'zh-CN' });
        const reference = await sameRefusal('published', { member: 'zh-CN' }, answer);
        expect(reference.message).toContain('This endpoint takes no query parameters.');
        expect(protocol.getMetaItemLayered).not.toHaveBeenCalled();
        expect(metadata.getPublished).not.toHaveBeenCalled();
    });

    it('PRESERVATION — no query still serves the published document', async () => {
        const protocol = protocolDouble();
        const metadata = metadataServiceDouble();
        const answer = await bootDispatcher({ protocol, metadata }).call('GET', `${ITEM}/published`, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(answer.body?.data?.locale).toBe('en-US');
    });
});

// ── PUT ───────────────────────────────────────────────────────────────────────

describe('[#23072] PUT /meta/:type/:name on the dispatcher: its closed set is `package`, `mode` and [#24395] `surface`', () => {
    const ZH_BODY = MEMBERS['zh-CN'];
    const EN_BODY = MEMBERS['en-US'];

    it('REFUSAL — `?member=zh-CN` beside an `en-US` body is the located 400, and nothing is written', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('PUT', ITEM, { member: 'zh-CN' }, EN_BODY);
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toContain('"member" query parameter is not supported');
        expect(answer.body?.error?.message).toContain('Supported parameters: createOnly, mode, package, surface.');
        expect(protocol.saveMetaItem).not.toHaveBeenCalled();
    });

    it('REFUSAL — `?force=true` is refused here: this door takes no `force`, and dropping it answered as if unasked', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('PUT', ITEM, { force: 'true' }, ZH_BODY);
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toContain('"force" query parameter is not supported');
        expect(protocol.saveMetaItem).not.toHaveBeenCalled();
    });

    it('REFUSAL — a repeated `mode` is refused, never read as an ACTIVE save', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('PUT', ITEM, { mode: ['draft', 'active'] }, ZH_BODY);
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.message).toContain('"mode" query parameter was supplied 2 times');
        expect(protocol.saveMetaItem).not.toHaveBeenCalled();
    });

    it('REFUSAL — the capability gate still answers first: a caller who may not save learns nothing from the query', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }, { userId: 'u_member', isSystem: false, systemPermissions: [] })
            .call('PUT', ITEM, { member: 'zh-CN' }, ZH_BODY);
        expect(answer.status).toBe(403);
        expect(protocol.saveMetaItem).not.toHaveBeenCalled();
    });

    it('PRESERVATION — `package` and `mode` still reach `saveMetaItem`, the body\'s member written', async () => {
        const protocol = protocolDouble();
        const answer = await bootDispatcher({ protocol }).call('PUT', ITEM, { package: 'com.acme.mail', mode: 'draft' }, ZH_BODY);
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.saveMetaItem).toHaveBeenCalledTimes(1);
        expect(protocol.saveMetaItem.mock.calls[0][0]).toMatchObject({
            type: 'email_template', name: NAME, item: ZH_BODY, packageId: 'com.acme.mail', mode: 'draft',
        });
    });
});

describe('[#42072] the dispatcher states the caller\'s user-text locales on the active and layered reads, as RestServer does', () => {
    const LOCALIZED = { ...AUTHOR, locale: 'zh-CN', workspaceLocale: 'en' };

    it('the active item read and the layered read hand the ladder off the caller\'s context', async () => {
        const protocol = protocolDouble();
        const dispatcher = bootDispatcher({ protocol }, LOCALIZED);
        expect((await dispatcher.call('GET', ITEM, { package: 'com.acme.mail' })).status).toBe(200);
        expect((await dispatcher.call('GET', `${ITEM}/layers`, { package: 'com.acme.mail' })).status).toBe(200);

        const ladder = protocol.getMetaItem.mock.calls.at(-1)![0].userTextLocales;
        expect(ladder?.[0]).toMatch(/^zh/);
        expect(protocol.getMetaItem.mock.calls.at(-1)![0].state).toBeUndefined();
        expect(protocol.getMetaItemLayered.mock.calls[0][0].userTextLocales).toEqual(ladder);
    });

    it('control: a caller whose context names no locale hands an empty ladder', async () => {
        const protocol = protocolDouble();
        expect((await bootDispatcher({ protocol }).call('GET', ITEM, { package: 'com.acme.mail' })).status).toBe(200);
        expect(protocol.getMetaItem.mock.calls.at(-1)![0].userTextLocales).toEqual([]);
    });
});

// ── The object read's served face, on an UNSCOPED kernel ([#42291]) ─────────

/**
 * [#42291, ruling 7882932162 (route D)] On a kernel whose protocol names no
 * environment, the dispatcher's by-name object read asks `getMetaItem` first,
 * as `RestServer`'s plain read does, so the object it serves carries the SAME
 * served face: the `_diagnostics` verdict, the lock envelope and a host read
 * advisor's advisories in the caller's locales. It read the registry first,
 * whose bare schema carries none of them.
 *
 * The rig is real where the answer is made: an `ObjectQL` engine over
 * better-sqlite3 `:memory:` holding one object, and a real `ObjectStackProtocolImplementation`
 * over it whose services registry holds a stub advisor listing `object`. Both
 * transports read that one protocol, for the same caller and locales.
 */
describe('[#42291] GET /meta/object/:name on an unscoped kernel: the dispatcher serves the face RestServer serves', () => {
    const OBJECT = {
        name: 'parity_invoice',
        label: 'Invoice',
        fields: { title: { name: 'title', type: 'text', label: 'Title' } },
    };
    const LOCALIZED = { ...AUTHOR, locale: 'zh-CN', workspaceLocale: 'en' };
    const engines: ObjectQL[] = [];
    afterAll(async () => {
        while (engines.length) {
            try { await engines.pop()?.destroy(); } catch { /* noop */ }
        }
    });

    async function bootStack() {
        const engine = new ObjectQL();
        engines.push(engine);
        engine.registerDriver(new SqlDriver({
            client: 'better-sqlite3',
            connection: { filename: ':memory:' },
            useNullAsDefault: true,
        }), true);
        await engine.init();
        engine.registry.registerObject(OBJECT as any, 'parity-test');
        // The metadata store the served read reads its stored rows from (none here).
        engine.registry.registerObject(SysMetadata as any, 'parity-test');
        await engine.syncSchemas();
        const advise = vi.fn(async (input: MetadataReadAdvisorInput) => [{
            path: 'label', message: `Advice in ${input.userTextLocales?.[0] ?? 'none'}`, code: 'parity_advice',
        }]);
        const services = new Map<string, unknown>([[METADATA_READ_ADVISOR_SERVICE, { types: ['object'], advise }]]);
        const protocol = new ObjectStackProtocolImplementation(engine as never, () => services);
        return { engine, protocol, advise };
    }

    async function restRead(protocol: unknown) {
        const server = {
            get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
            listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
        };
        const rest: any = new RestServer(server as any, protocol as any, { api: { requireAuth: false }, metadata: { enableCache: false } } as any);
        rest.resolveExecCtx = async () => ({ ...LOCALIZED });
        rest.registerRoutes();
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name');
        const res: any = { statusCode: 200, headers: {} };
        res.status = (c: number) => { res.statusCode = c; return res; };
        res.json = (b: unknown) => { res.body = b; return res; };
        res.header = (k: string, v: string) => { res.headers[k] = v; return res; };
        res.send = () => res; res.setHeader = () => res; res.write = () => true; res.end = () => res;
        await route.handler({
            method: 'GET', path: `/api/v1/meta/object/${OBJECT.name}`, params: { type: 'object', name: OBJECT.name },
            query: {}, headers: {}, body: {},
        }, res);
        return { status: res.statusCode as number, body: res.body };
    }

    /** The envelope each transport serves: the dispatcher wraps it in `{ success, data }`. */
    const envelopeOf = (body: any) => (body && typeof body === 'object' && 'data' in body && 'success' in body ? body.data : body);

    it('one object read by name: the WHOLE `_diagnostics` and the served body shape agree, advisories in the caller\'s locales', async () => {
        const { engine, protocol, advise } = await bootStack();
        // The rig is the topology under test: a protocol that names no environment.
        expect((protocol as unknown as { environmentId?: unknown }).environmentId).toBeUndefined();

        const dispatched = await bootDispatcher({ protocol, objectql: engine }, LOCALIZED).call('GET', `/object/${OBJECT.name}`);
        expect(dispatched.status, JSON.stringify(dispatched.body)).toBe(200);
        const reference = await restRead(protocol);
        expect(reference.status, JSON.stringify(reference.body)).toBe(200);

        const viaDispatcher = envelopeOf(dispatched.body);
        const viaRest = envelopeOf(reference.body);
        // The advisor was asked on both transports, with the caller's ladder.
        expect(advise).toHaveBeenCalledTimes(2);
        const [first, second] = advise.mock.calls.map(([input]) => input);
        expect(first.userTextLocales?.[0]).toMatch(/^zh/);
        expect(second.userTextLocales).toEqual(first.userTextLocales);
        expect(viaDispatcher.item._diagnostics.warnings).toContainEqual(
            expect.objectContaining({ path: 'label', code: 'parity_advice' }),
        );
        // The protocol's served face answered, never the registry's bare
        // schema, which carries no verdict at all.
        expect(viaDispatcher.item._diagnostics).toEqual(expect.objectContaining({ valid: expect.any(Boolean) }));
        // The whole verdict, not only the advisories: `valid` and `errors` are
        // the served face's schema judgement on both transports.
        expect(viaDispatcher.item._diagnostics).toEqual(viaRest.item._diagnostics);
        // …and the same envelope around the same body.
        expect(Object.keys(viaDispatcher).sort()).toEqual(Object.keys(viaRest).sort());
        expect(Object.keys(viaDispatcher.item).sort()).toEqual(Object.keys(viaRest.item).sort());
        expect(viaDispatcher.lock).toEqual(viaRest.lock);
    });

    it('[#42369] a THROWN metadata store outage is the same 503 on both transports — never the registry\'s 200', async () => {
        const { engine, protocol } = await bootStack();
        // The store could not be read: what `metadataStoreUnavailableError` throws.
        const outage = () => Object.assign(
            new Error('The metadata store could not be read, so whether this item exists is unknown.'),
            { code: 'SERVICE_UNAVAILABLE', status: 503 },
        );
        const getMetaItem = vi.fn(async () => { throw outage(); });
        (protocol as unknown as { getMetaItem: unknown }).getMetaItem = getMetaItem;
        // The registry DOES hold the object, so a fall-through would answer 200 with its bare schema.
        expect(engine.registry.getObject(OBJECT.name)).toBeTruthy();

        const dispatched = await bootDispatcher({ protocol, objectql: engine }, LOCALIZED).call('GET', `/object/${OBJECT.name}`);
        const reference = await restRead(protocol);

        expect(getMetaItem).toHaveBeenCalledTimes(2);
        expect(reference.status, JSON.stringify(reference.body)).toBe(503);
        expect(dispatched.status, JSON.stringify(dispatched.body)).toBe(reference.status);
        const codeOf = (body: any) => (typeof body?.error === 'object' ? body.error.code : body?.code);
        expect(codeOf(dispatched.body)).toBe('SERVICE_UNAVAILABLE');
        expect(codeOf(dispatched.body)).toBe(codeOf(reference.body));
        expect(JSON.stringify(dispatched.body)).not.toContain('Invoice');
    });

    it('CONTROL — a host whose protocol has no `getMetaItem` is still served the registry\'s object, wrapped and unadvised', async () => {
        const { engine, advise } = await bootStack();
        const answer = await bootDispatcher({ protocol: {}, objectql: engine }, LOCALIZED).call('GET', `/object/${OBJECT.name}`);
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        const envelope = envelopeOf(answer.body);
        expect(envelope).toMatchObject({ type: 'object', name: OBJECT.name });
        expect(envelope.item.label).toBe('Invoice');
        // The registry's bare schema carries no verdict, so no advisory is folded onto it.
        expect(envelope.item._diagnostics).toBeUndefined();
        expect(advise).not.toHaveBeenCalled();
    });
});

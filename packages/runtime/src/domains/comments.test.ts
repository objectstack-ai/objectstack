// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#36469] The `/comments` dispatcher domain — the three comment doors for a
 * kernel with no `http.server` (ruling A on #22438, applied to this member of
 * the class), and [#39134] the comment threads read beside them.
 *
 * Driven through the REAL `HttpDispatcher.dispatch()` on a kernel that
 * registers no `http.server` (the hosted shape), with a stub `comments`
 * member that reads the request it is handed (method, path, JSON body).
 *
 * What this pins:
 *  1. each of the four shapes reaches the member with the transport's own
 *     request, body unread, and the member's `Response` comes back as it is;
 *     the threads read's query string reaches it too, so the read's own
 *     refusal of any query parameter is the one that answers;
 *  2. the claim is the four method and path shapes alone: every other method
 *     and every other path under `/comments` keeps the dispatcher's ordinary
 *     miss, and the member never runs for one;
 *  3. an absent `comments` slot, or a slot with no `handleCommentDoor`,
 *     answers `501 NOT_IMPLEMENTED` — ⛔ never a route miss — and the slot is
 *     read per request;
 *  4. a member that throws, or a body the transport already consumed, answers
 *     a sanitised `500` and is logged;
 *  5. the environment-scoped spelling reaches the member at the door's wire
 *     path, its body unread;
 *  6. no preamble-gate exemption: a signed-in non-member of the environment
 *     and a session owing an authentication step are stopped before the
 *     member runs, a member of the environment reaches it.
 *
 * The wire half — `createHonoApp` over a kernel with the REAL AuditPlugin and
 * no `http.server` — is
 * `packages/qa/http-conformance/src/hono-comment-doors.conformance.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid during collection, not inside a case's clock: the dispatcher reaches
// `standalone-stack.ts`, whose dynamic `@objectstack/metadata` import would
// otherwise load inside the first case that gets that far (check:test-source-alias).
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';
import type { HttpProtocolContext, KernelResolver } from '../http-dispatcher.js';

const ORIGIN = 'http://tenant.example';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** A member shaped like `ICommentDoorsService.handleCommentDoor`: it records and echoes what it was handed. */
function stubMember() {
    const seen: Array<{ request: Request; method: string; path: string; body: string }> = [];
    const handleCommentDoor = vi.fn(async (request: Request): Promise<Response> => {
        const body = await request.text();
        const path = new URL(request.url).pathname;
        seen.push({ request, method: request.method, path, body });
        return new Response(JSON.stringify({ success: true, data: { method: request.method, path, body } }), {
            status: 200,
            headers: JSON_HEADERS,
        });
    });
    return { handleCommentDoor, seen };
}

/** A kernel with no `http.server` — only the services named. */
function kernelWith(services: Record<string, unknown>): any {
    return {
        getState: () => 'running',
        getService: (n: string) => services[n] ?? null,
        getServiceAsync: async (n: string) => services[n] ?? null,
        context: { getService: (n: string) => services[n] ?? null },
    };
}

function makeDispatcher(services: Record<string, unknown>) {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const dispatcher = new HttpDispatcher(kernelWith(services), undefined, { enforceProjectMembership: false });
    (dispatcher as any).domainDeps.logger = logger;
    return { dispatcher, logger };
}

const ctx = (request: Request): HttpProtocolContext => ({ request });
const wire = (method: string, path: string, body?: unknown, prefix = '/api/v1') => new Request(`${ORIGIN}${prefix}${path}`, {
    method,
    headers: JSON_HEADERS,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

/** `{ status, code }` of a dispatcher envelope answer. */
const envelope = (r: any) => ({ status: r.response?.status, code: r.response?.body?.error?.code });

const DOORS: Array<[method: string, path: string, body?: unknown]> = [
    ['DELETE', '/comments/reactions/rx_1'],
    ['PUT', '/comments/c_1/resolution', { resolved: true }],
    ['DELETE', '/comments/c_1'],
    // [#39134] The comment threads read.
    ['POST', '/comments/threads/query', { object: 'account', onlyMine: true }],
];

describe('[#36469] /comments forwards the three comment doors and the threads read to the comments member on a kernel with no http.server', () => {
    it.each(DOORS)('%s %s reaches the member with the transport\'s own request, body unread, and its Response comes back as it is', async (method, path, body) => {
        const member = stubMember();
        const { dispatcher } = makeDispatcher({ comments: { handleCommentDoor: member.handleCommentDoor } });
        const request = wire(method, path, body);

        const result = await dispatcher.dispatch(method, path, { resolved: 'not-this-one' }, {}, ctx(request));

        expect(result.handled).toBe(true);
        expect(result.response).toBeUndefined();
        expect(member.handleCommentDoor).toHaveBeenCalledTimes(1);
        expect(member.seen[0]!.request).toBe(request);
        const res = result.result as Response;
        expect(res).toBeInstanceOf(Response);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            success: true,
            data: { method, path: `/api/v1${path}`, body: body === undefined ? '' : JSON.stringify(body) },
        });
    });

    it('claims exactly the four shapes: every other method and path keeps the ordinary miss, and the member never runs', async () => {
        const member = stubMember();
        const { dispatcher } = makeDispatcher({ comments: { handleCommentDoor: member.handleCommentDoor } });
        const misses: Array<[string, string]> = [
            ['GET', '/comments/c_1'],
            ['POST', '/comments/c_1'],
            ['PATCH', '/comments/c_1'],
            ['PUT', '/comments/c_1'],
            ['DELETE', '/comments/c_1/resolution'],
            ['GET', '/comments/c_1/resolution'],
            ['PUT', '/comments/reactions/rx_1'],
            ['DELETE', '/comments'],
            ['DELETE', '/comments/'],
            ['DELETE', '/comments/reactions/rx_1/x'],
            ['DELETE', '/comments/c_1/resolution/x'],
            // [#39134] The threads read is exactly one method on one path.
            ['GET', '/comments/threads/query'],
            ['PUT', '/comments/threads/query'],
            ['PATCH', '/comments/threads/query'],
            ['DELETE', '/comments/threads/query'],
            ['POST', '/comments/threads'],
            ['POST', '/comments/threads/query/x'],
            ['POST', '/comments/threads/c_1'],
            ['POST', '/comments/reactions/rx_1'],
            ['POST', '/comments/c_1/resolution'],
            ['POST', '/comments'],
        ];
        for (const [method, path] of misses) {
            const result = await dispatcher.dispatch(method, path, undefined, {}, ctx(wire(method, path)));
            expect(envelope(result), `${method} ${path}`).toEqual({ status: 404, code: 'ROUTE_NOT_FOUND' });
        }
        // A lexical sibling is not under the segment claim at all.
        expect((dispatcher as any).domainRegistry.resolve('/commentsx/c_1', 'DELETE')).toBeUndefined();
        expect(member.handleCommentDoor).not.toHaveBeenCalled();
    });

    it('the environment-scoped spelling reaches the member at the door\'s wire path, body unread', async () => {
        const member = stubMember();
        const { dispatcher } = makeDispatcher({ comments: { handleCommentDoor: member.handleCommentDoor } });
        const path = '/environments/env_1/comments/c_9/resolution';
        const request = wire('PUT', path, { resolved: false });

        const result = await dispatcher.dispatch('PUT', path, {}, {}, ctx(request));

        expect(result.response, JSON.stringify(result.response?.body)).toBeUndefined();
        expect(member.seen).toHaveLength(1);
        expect(member.seen[0]!.path).toBe('/api/v1/comments/c_9/resolution');
        expect(member.seen[0]!.body).toBe('{"resolved":false}');
    });

    // [#39134] The read refuses any query parameter itself (400
    // VALIDATION_ERROR before the engine is asked), so the domain must hand it
    // on, never drop it: a dropped `?limit=` would answer 200 where the mount
    // answers 400.
    it('the threads read reaches the member with its query string, on both spellings', async () => {
        for (const path of ['/comments/threads/query', '/environments/env_1/comments/threads/query']) {
            const member = stubMember();
            const { dispatcher } = makeDispatcher({ comments: { handleCommentDoor: member.handleCommentDoor } });
            const request = new Request(`${ORIGIN}/api/v1${path}?limit=5`, {
                method: 'POST',
                headers: JSON_HEADERS,
                body: JSON.stringify({ object: 'account' }),
            });

            const result = await dispatcher.dispatch('POST', path, { object: 'account' }, { limit: '5' }, ctx(request));

            expect(result.response, `${path} ${JSON.stringify(result.response?.body)}`).toBeUndefined();
            expect(member.seen, path).toHaveLength(1);
            const seen = new URL(member.seen[0]!.request.url);
            expect(seen.pathname, path).toBe('/api/v1/comments/threads/query');
            expect(seen.search, path).toBe('?limit=5');
            expect(member.seen[0]!.body, path).toBe('{"object":"account"}');
        }
    });
});

describe('[#36469] absence is a typed 501, never a route miss', () => {
    it('no comments slot on the kernel: 501 NOT_IMPLEMENTED, naming the plugin that registers it', async () => {
        const { dispatcher } = makeDispatcher({});
        for (const [method, path, body] of DOORS) {
            const result = await dispatcher.dispatch(method, path, {}, {}, ctx(wire(method, path, body)));
            expect(envelope(result), `${method} ${path}`).toEqual({ status: 501, code: 'NOT_IMPLEMENTED' });
            expect(result.response?.body?.error?.message).toContain('@objectstack/plugin-audit');
        }
    });

    it('a comments service with no handleCommentDoor member: 501 NOT_IMPLEMENTED, naming the member', async () => {
        const { dispatcher } = makeDispatcher({ comments: { somethingElse: vi.fn() } });
        const result = await dispatcher.dispatch('DELETE', '/comments/c_1', {}, {}, ctx(wire('DELETE', '/comments/c_1')));
        expect(envelope(result)).toEqual({ status: 501, code: 'NOT_IMPLEMENTED' });
        expect(result.response?.body?.error?.message).toContain('does not implement handleCommentDoor');
    });

    it('the slot is read per request: one registered after a 501 is reached by the next request', async () => {
        const services: Record<string, unknown> = {};
        const dispatcher = new HttpDispatcher(kernelWith(services), undefined, { enforceProjectMembership: false });

        const before = await dispatcher.dispatch('DELETE', '/comments/c_1', {}, {}, ctx(wire('DELETE', '/comments/c_1')));
        expect(envelope(before)).toEqual({ status: 501, code: 'NOT_IMPLEMENTED' });

        const member = stubMember();
        services.comments = { handleCommentDoor: member.handleCommentDoor };
        const after = await dispatcher.dispatch('DELETE', '/comments/c_1', {}, {}, ctx(wire('DELETE', '/comments/c_1')));
        expect(after.response, JSON.stringify(after.response?.body)).toBeUndefined();
        expect((after.result as Response).status).toBe(200);
    });
});

describe('[#36469] faults are the server\'s, answered as such', () => {
    it('a member that throws: a sanitised 500, its message withheld from the client and logged', async () => {
        const boom = new Error('SQLITE_ERROR: no such table: sys_comment');
        const { dispatcher, logger } = makeDispatcher({ comments: { handleCommentDoor: vi.fn().mockRejectedValue(boom) } });

        const result = await dispatcher.dispatch('DELETE', '/comments/c_1', {}, {}, ctx(wire('DELETE', '/comments/c_1')));

        expect(envelope(result)).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
        expect(JSON.stringify(result.response?.body)).not.toContain('sys_comment');
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error.mock.calls[0]![1]).toBe(boom);
    });

    it('a PUT whose body the transport already consumed: 500 and logged, and the member is never asked', async () => {
        const member = stubMember();
        const { dispatcher, logger } = makeDispatcher({ comments: { handleCommentDoor: member.handleCommentDoor } });
        const request = wire('PUT', '/comments/c_1/resolution', { resolved: true });
        await request.text();

        const result = await dispatcher.dispatch('PUT', '/comments/c_1/resolution', {}, {}, ctx(request));

        expect(envelope(result)).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
        expect(member.handleCommentDoor).not.toHaveBeenCalled();
        expect(String(logger.error.mock.calls[0]![0])).toContain('request body was consumed');
    });

    it('[#39134] a threads read whose body the transport already consumed: 500 and logged, and the member is never asked', async () => {
        const member = stubMember();
        const { dispatcher, logger } = makeDispatcher({ comments: { handleCommentDoor: member.handleCommentDoor } });
        const request = wire('POST', '/comments/threads/query', { object: 'account' });
        await request.text();

        const result = await dispatcher.dispatch('POST', '/comments/threads/query', {}, {}, ctx(request));

        expect(envelope(result)).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
        expect(member.handleCommentDoor).not.toHaveBeenCalled();
        expect(String(logger.error.mock.calls[0]![0])).toContain('request body was consumed');
    });
});

describe('[#36469] no preamble-gate exemption — the credential is the session, so both gates apply', () => {
    const ENV = 'env-tenant-1';
    const USER = 'u-member';

    function makeTenantHost(opts: { member?: boolean; authGate?: { code: string; message: string } } = {}) {
        const comments = stubMember();
        const find = vi.fn(async (object: string) => (object === 'sys_environment_member' && opts.member
            ? [{ environment_id: ENV, user_id: USER }]
            : []));
        const objectql = {
            find,
            getObjects: vi.fn().mockReturnValue({}),
            registry: {
                getObject: vi.fn((name: string) => (name === 'sys_environment_member' ? { name } : null)),
                getRegisteredTypes: vi.fn().mockReturnValue([]),
            },
        };
        const auth = {
            isAuthGateActive: () => opts.authGate !== undefined,
            getApi: async () => ({
                getSession: async () => ({
                    user: { id: USER, ...(opts.authGate ? { authGate: opts.authGate } : {}) },
                    session: { userId: USER, activeOrganizationId: 'org-tenant' },
                }),
            }),
        };
        const tenant = kernelWith({ objectql, auth, comments: { handleCommentDoor: comments.handleCommentDoor } });
        const resolver: KernelResolver = {
            resolveKernel: async (c: HttpProtocolContext) => {
                c.environmentId = ENV;
                return tenant;
            },
        };
        const dispatcher = new HttpDispatcher(kernelWith({}), undefined, {
            kernelResolver: resolver,
            enforceProjectMembership: true,
        });
        return { dispatcher, comments };
    }

    it('a signed-in caller who is not a member of the environment is refused 403 before the member runs', async () => {
        const { dispatcher, comments } = makeTenantHost();
        const result = await dispatcher.dispatch('DELETE', '/comments/c_1', {}, {}, ctx(wire('DELETE', '/comments/c_1')));
        expect(envelope(result)).toEqual({ status: 403, code: 'PROJECT_MEMBERSHIP_REQUIRED' });
        expect(comments.handleCommentDoor).not.toHaveBeenCalled();
    });

    it('[#39134] the threads read too: a non-member is refused 403 before the member runs, a member reaches it', async () => {
        const body = { object: 'account' };
        const outsider = makeTenantHost();
        const refused = await outsider.dispatcher.dispatch('POST', '/comments/threads/query', body, {}, ctx(wire('POST', '/comments/threads/query', body)));
        expect(envelope(refused)).toEqual({ status: 403, code: 'PROJECT_MEMBERSHIP_REQUIRED' });
        expect(outsider.comments.handleCommentDoor).not.toHaveBeenCalled();

        const insider = makeTenantHost({ member: true });
        const reached = await insider.dispatcher.dispatch('POST', '/comments/threads/query', body, {}, ctx(wire('POST', '/comments/threads/query', body)));
        expect(reached.response, JSON.stringify(reached.response?.body)).toBeUndefined();
        expect(insider.comments.handleCommentDoor).toHaveBeenCalledTimes(1);
    });

    it('⭐ control: a member of the environment reaches the member', async () => {
        const { dispatcher, comments } = makeTenantHost({ member: true });
        const result = await dispatcher.dispatch('DELETE', '/comments/c_1', {}, {}, ctx(wire('DELETE', '/comments/c_1')));
        expect(result.response, JSON.stringify(result.response?.body)).toBeUndefined();
        expect(comments.handleCommentDoor).toHaveBeenCalledTimes(1);
    });

    it('a session that still owes an authentication step is stopped by the ADR-0069 gate: the paths are not allow-listed', async () => {
        const { dispatcher, comments } = makeTenantHost({
            member: true,
            authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' },
        });
        const result = await dispatcher.dispatch('PUT', '/comments/c_1/resolution', {}, {}, ctx(wire('PUT', '/comments/c_1/resolution', { resolved: true })));
        expect(result.response?.status).toBe(403);
        expect(result.response?.body?.error?.details?.code ?? result.response?.body?.error?.code).toBe('PASSWORD_EXPIRED');
        expect(comments.handleCommentDoor).not.toHaveBeenCalled();
    });
});

// [#37610] The comment doors' two `501` sentences are the operation-message
// catalog's, in the request's top `Accept-Language` tag, as the own-door
// bridge answers its doors' own. The English is byte for byte the sentence the
// door answered before, the code and status are unchanged, and no
// `userMessage` is added.
describe('[#37610] the comment doors\' 501 follows the request\'s language', () => {
    const SENTENCES = {
        unregistered: {
            en: 'The comment doors are not available: no comments service is registered. @objectstack/plugin-audit registers it; compose AuditPlugin on this kernel.',
            'zh-CN': '评论接口不可用：未注册 comments 服务。该服务由 @objectstack/plugin-audit 注册；请在此内核上组合 AuditPlugin。',
            'ja-JP': 'コメントエンドポイントは利用できません。comments サービスが登録されていません。このサービスは @objectstack/plugin-audit が登録します。このカーネルに AuditPlugin を組み込んでください。',
            'es-ES': 'Los puntos de acceso de comentarios no están disponibles: no hay ningún servicio comments registrado. Lo registra @objectstack/plugin-audit; componga AuditPlugin en este kernel.',
        },
        memberMissing: {
            en: 'The comment doors are not available: the registered comments service does not implement handleCommentDoor.',
            'zh-CN': '评论接口不可用：已注册的 comments 服务未实现 handleCommentDoor。',
            'ja-JP': 'コメントエンドポイントは利用できません。登録されている comments サービスは handleCommentDoor を実装していません。',
            'es-ES': 'Los puntos de acceso de comentarios no están disponibles: el servicio comments registrado no implementa handleCommentDoor.',
        },
    };
    const HEADERS: Record<keyof typeof SENTENCES.unregistered, Array<Record<string, string>>> = {
        en: [{ 'accept-language': 'en-US,en;q=0.9' }, {}],
        'zh-CN': [{ 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' }],
        'ja-JP': [{ 'accept-language': 'ja-JP,ja;q=0.9' }],
        'es-ES': [{ 'accept-language': 'es-ES,es;q=0.9' }],
    };

    for (const site of [
        { name: 'no comments slot on the kernel', services: {} as Record<string, unknown>, sentences: SENTENCES.unregistered },
        { name: 'a comments service without handleCommentDoor', services: { comments: { somethingElse: vi.fn() } }, sentences: SENTENCES.memberMissing },
    ]) {
        it(`${site.name}: 501 NOT_IMPLEMENTED in en (and with no header), zh-CN, ja-JP and es-ES, on every door`, async () => {
            for (const [method, path, body] of DOORS) {
                for (const [locale, list] of Object.entries(HEADERS) as Array<[keyof typeof HEADERS, Array<Record<string, string>>]>) {
                    for (const headers of list) {
                        const { dispatcher } = makeDispatcher(site.services);
                        const request = new Request(`${ORIGIN}/api/v1${path}`, {
                            method,
                            headers: { ...JSON_HEADERS, ...headers },
                            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                        });
                        const label = `${method} ${path} ${JSON.stringify(headers)}`;
                        const result = await dispatcher.dispatch(method, path, {}, {}, ctx(request));
                        expect(envelope(result), label).toEqual({ status: 501, code: 'NOT_IMPLEMENTED' });
                        // [#37737] The body is in the request's language, so the answer says it varies by it.
                        expect(result.response?.headers?.Vary, label).toBe('Accept-Language');
                        expect(result.response?.body?.error?.message, label).toBe(site.sentences[locale]);
                        expect(result.response?.body?.error?.userMessage, label).toBeUndefined();
                    }
                }
            }
        });
    }
});

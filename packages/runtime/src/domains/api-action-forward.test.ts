// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#27506] A same-origin `type: 'api'` action is dispatched through the two
// action doors — the REST `POST /actions/:object/:action` route and the MCP
// `run_action` bridge — and forwarded IN-PROCESS to its declared `target`
// after the gates that door already runs. Ruling 6499781492 (option C).
//
// ## What this file pins, and why each half is load-bearing
//
// The defect was that the ADR-0126 §8 switch could not reach an api action:
// the console fetched `target` directly, so "Ban User switched off" still
// banned. So the FIRST pin is the refusal — a disabled api action answers
// 409 ACTION_DISABLED and the target is never called. The positive half is
// not optional either: an api action that the door refused for its TYPE (the
// pre-#27506 400) would also "never call the target" and still be the defect
// in a second spelling, so an enabled action must be forwarded and its answer
// relayed — method, path, the body the declaration assembles, the caller's
// credentials across, and the target's credential rotation back.
//
// What stays browser-only is pinned too: an off-origin target is refused by
// both doors and cannot be switched by the activation write door.
//
// The real HTTP surface (a booted showcase, better-auth's admin endpoints,
// the cookie lane) is pinned in `packages/qa/dogfood/test/api-action-door-
// forward.dogfood.test.ts`; this file drives the doors over fakes so each
// forwarded byte can be asserted.

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { describe, it, expect, vi } from 'vitest';

import { HttpDispatcher } from '../http-dispatcher.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import {
    invokeBusinessAction,
    apiActionRequestReadsSubjectRow,
    apiForwardSubjectRecord,
    forwardsOnDeniedSubjectLoad,
    apiActionResultOf,
    buildApiActionRequest,
    isHeadlessInvokableAction,
    headlessActionTypeError,
    offOriginApiActivationRefusal,
    apiActionIdentityRouteKeyRefusal,
    apiActionOAuthForwardRefusal,
    apiForwardCredentialRefusal,
    API_FORWARD_MARK_HEADER,
    apiForwardAgentOf,
} from '../action-execution.js';
import {
    API_FORWARD_ATTACHMENT_MAX_BYTES, isAttachmentDisposition, isJsonMediaType, isRelayableAttachmentAnswer, readForwardAttachment,
} from '../action-forward-attachment.js';
import { FORWARD_CREDENTIAL_HEADER, redeemForwardCredential } from '@objectstack/rest';
import { standardErrorCodeForHttpStatus } from '@objectstack/spec/api';
import { ActionActivationProjection, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { apiKeyManagementCredentialRefusal, API_KEY_MANAGEMENT_SESSION_REQUIRED_MESSAGE } from '@objectstack/core';
import { SysUser } from '@objectstack/platform-objects/identity';
import { BAN_OUTCOME_HOST_DEFERRED, runAdminBanUser } from '@objectstack/plugin-auth';

const OBJECT = 'crm_lead';
const BAN_LEAD = {
    name: 'ban_lead', label: 'Ban Lead', objectName: OBJECT, type: 'api',
    target: '/api/v1/auth/admin/ban-user', recordIdParam: 'userId',
    params: [{ name: 'banReason', label: 'Reason', type: 'text', required: false }],
    ai: { exposed: true, description: 'Ban the lead.' },
};
const REMOTE_PING = {
    name: 'ping_remote', label: 'Ping Remote', objectName: OBJECT, type: 'api',
    target: 'https://example.invalid/ping', ai: { exposed: true, description: 'Ping a remote host.' },
};
const DELETE_LEAD = {
    name: 'purge_lead_remote', label: 'Purge', objectName: OBJECT, type: 'api', method: 'DELETE',
    target: '/api/v1/data/crm_lead/${ctx.recordId}',
};
/** [#27738] The showcase's recalc shape: a flow endpoint that answers `400 FLOW_FAILED` when its run is refused. */
const RECALC_LEAD = {
    name: 'recalc_lead', label: 'Recalculate', objectName: OBJECT, type: 'api',
    target: '/api/v1/apps/showcase/recalc', recordIdParam: 'recordId',
    ai: { exposed: true, description: 'Recalculate the lead.' },
};
/**
 * [#27738] `plugin-approvals`' `approval_approve` shape: declared params, and the
 * per-request decision outputs the console sends as `outputs.<key>` params.
 */
const APPROVE_LEAD = {
    name: 'approve_lead', label: 'Approve', objectName: OBJECT, type: 'api', method: 'POST',
    target: '/api/v1/approvals/requests/{id}/approve',
    params: [
        { name: 'comment', label: 'Comment', type: 'textarea', required: false },
        { name: 'attachments', label: 'Attachments', type: 'file', multiple: true, required: false },
    ],
    ai: { exposed: true, description: 'Approve the lead.' },
};

/**
 * [#28657] An api action whose request needs a field OF the subject row: a
 * `{field}` path token other than `{id}`.
 */
const NOTE_OWNER = {
    name: 'note_owner', label: 'Note Owner', objectName: OBJECT, type: 'api', method: 'POST',
    target: '/api/v1/data/crm_note/{email}', ai: { exposed: true, description: 'Note the owner.' },
};
/** [#28657] The other one: a `recordIdParam` seeded from a `recordIdField` other than `id`. */
const FLAG_BY_EMAIL = {
    name: 'flag_by_email', label: 'Flag', objectName: OBJECT, type: 'api', method: 'POST',
    target: '/api/v1/data/crm_flag', recordIdParam: 'email', recordIdField: 'email',
    ai: { exposed: true, description: 'Flag the lead by email.' },
};

/**
 * [#29173] The showcase's "Recalculate Selection" shape: the recalc target run
 * ONCE for a whole bulk selection (`execution: 'aggregate'`), with every
 * selected id in `params._selectedIds` and no `recordId` — and the same
 * `recordIdParam` a per-record run seeds from its row.
 */
const RECALC_SELECTION = {
    name: 'recalc_selection', label: 'Recalculate Selection', objectName: OBJECT, type: 'api',
    execution: 'aggregate', target: '/api/v1/apps/showcase/recalc', recordIdParam: 'recordId',
    ai: { exposed: true, description: 'Recalculate the selected leads.' },
};

/** An api action whose `target` carries no record token. */
const PING_LOCAL = {
    name: 'ping_local', label: 'Ping', objectName: OBJECT, type: 'api', method: 'POST',
    target: '/api/v1/apps/showcase/ping', ai: { exposed: true, description: 'Ping the app.' },
};

type Injected = { url: string; init: RequestInit };

function boot(opts: {
    disabled?: string[];
    /** What the target answers: status, JSON body, extra response headers. */
    answer?: { status?: number; body?: unknown; text?: string; bytes?: Uint8Array; headers?: Array<[string, string]> };
    noServer?: boolean;
    /** Actions declared on the object beside the shared roster above. */
    extraActions?: unknown[];
    /** [#28943] Objects served beside `crm_lead` (by name), e.g. a `sys_api_key` carrying its revoke action. */
    extraObjects?: any[];
    /** [#37273] Further services by name (an `auth` that resolves a session, for a call through the real `dispatch()`). */
    services?: Record<string, unknown>;
} = {}) {
    const disabled = new Set(opts.disabled ?? []);
    const injected: Injected[] = [];
    const answer = opts.answer ?? {};
    const request = vi.fn(async (url: string, init: RequestInit) => {
        injected.push({ url, init });
        // `text` is a raw (non-JSON) body with the caller's own content-type;
        // otherwise the JSON `body` under `application/json`.
        // [#38894] `bytes` is a raw binary body, sent as given.
        const raw = typeof answer.text === 'string' || answer.bytes !== undefined;
        // A null-body status (204 / 205) cannot be built with a body at all.
        const payload = answer.status === 204 || answer.status === 205 ? null
            : answer.bytes !== undefined ? new Uint8Array(answer.bytes)
            : raw ? answer.text : JSON.stringify(answer.body ?? { success: true, data: { ok: true } });
        return new Response(payload, {
            status: answer.status ?? 200,
            headers: [
                // A caller-given content type replaces the JSON default (never appended beside it).
                ...(raw || (answer.headers ?? []).some(([k]) => k.toLowerCase() === 'content-type')
                    ? [] : [['content-type', 'application/json'] as [string, string]]),
                ...(answer.headers ?? []),
            ],
        });
    });
    const server = { getRawApp: () => ({ request }) };
    const executeAction = vi.fn(async () => ({ ran: 'script' }));
    const objectDef = { name: OBJECT, actions: [BAN_LEAD, REMOTE_PING, DELETE_LEAD, RECALC_LEAD, APPROVE_LEAD, NOTE_OWNER, FLAG_BY_EMAIL, PING_LOCAL, ...(opts.extraActions ?? [])] };
    const served: Record<string, any> = Object.fromEntries([objectDef, ...(opts.extraObjects ?? [])].map((o) => [o.name, o]));
    const ql: any = {
        executeAction,
        getSchema: (name: string) => served[name],
        registry: { getObject: (name: string) => served[name], getItem: () => undefined },
        // The subject rows the doors load under the caller's scope.
        find: vi.fn(async (_object: string, q: any) => {
            const id = q?.where?.id;
            return id === 'u_target' || id === 'lead 7' || id === 'key_1' ? [{ id, email: 'target@example.test' }] : [];
        }),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
        isActionEnabled: (name: string) => !disabled.has(name),
        // [#27842] The engine's own sentence, never a transcribed copy of it.
        describeDisabledAction: (name: string) => new ActionActivationProjection().describeDisabled(name),
    };
    const metadata: any = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => Object.values(served)),
        getObject: vi.fn(async (name?: string) => (name && served[name]) || objectDef),
    };
    const resolve = (n: string) =>
        opts.services?.[n] !== undefined ? opts.services[n]
        : n === 'objectql' || n === 'data' ? ql
        : n === 'metadata' ? metadata
        : (n === 'http.server' || n === 'http-server') && !opts.noServer ? server
        : null;
    const kernel: any = {
        getService: resolve,
        getServiceAsync: async (n: string) => resolve(n),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel), ql, metadata, executeAction, request, injected };
}

/** The caller: a signed-in member whose request carries a bearer AND a cookie. */
const CTX = (headers: Record<string, string> = {}): HttpProtocolContext => ({
    request: {
        headers: {
            host: 'app.example.test',
            'x-forwarded-proto': 'https',
            authorization: 'Bearer tok_member',
            cookie: 'better-auth.session_token=abc',
            'content-type': 'application/json',
            'content-length': '42',
            ...headers,
        },
    },
    environmentId: 'platform',
    executionContext: { userId: 'u_member', tenantId: 'org_1', systemPermissions: [] },
} as unknown as HttpProtocolContext);

const statusOf = (r: any): unknown => r?.response?.status;
const codeOf = (r: any): unknown => r?.response?.body?.error?.code ?? r?.response?.body?.error?.details?.code;
const messageOf = (r: any): string => String(r?.response?.body?.error?.message ?? '');
const headersOf = (init: RequestInit): Record<string, string> => init.headers as Record<string, string>;

describe('the predicates — a same-origin api action IS server-dispatched, an off-origin one is not', () => {
    it('isHeadlessInvokableAction admits a same-origin api target and refuses an off-origin / missing one', () => {
        const deps: any = {};
        expect(isHeadlessInvokableAction(deps, BAN_LEAD, false)).toBe(true);
        expect(isHeadlessInvokableAction(deps, REMOTE_PING, true)).toBe(false);
        expect(isHeadlessInvokableAction(deps, { ...BAN_LEAD, target: '//evil.example/x' }, true)).toBe(false);
        expect(isHeadlessInvokableAction(deps, { ...BAN_LEAD, target: undefined }, true)).toBe(false);
    });

    it('headlessActionTypeError is silent for a same-origin api action and names the off-origin case', () => {
        const deps: any = {};
        expect(headlessActionTypeError(deps, BAN_LEAD, OBJECT)).toBeNull();
        const msg = headlessActionTypeError(deps, REMOTE_PING, OBJECT);
        expect(msg).toContain('off-origin');
        expect(msg).toContain(REMOTE_PING.target);
    });

    it('offOriginApiActivationRefusal explains why the ledger cannot switch an off-origin api action', () => {
        expect(offOriginApiActivationRefusal(BAN_LEAD, OBJECT)).toBeNull();
        expect(offOriginApiActivationRefusal({ name: 'x', type: 'script' }, OBJECT)).toBeNull();
        const msg = offOriginApiActivationRefusal(REMOTE_PING, OBJECT);
        expect(msg).toContain('sys_metadata_activation');
        expect(msg).toContain('never sees the request');
    });
});

describe('door 1 — REST `POST /actions/:object/:action` forwards a same-origin api action', () => {
    it('a DISABLED api action answers 409 ACTION_DISABLED and the target is never called (the #27506 defect)', async () => {
        const { dispatcher, request } = boot({ disabled: [BAN_LEAD.name] });

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(409);
        expect(codeOf(res)).toBe('ACTION_DISABLED');
        expect(request).not.toHaveBeenCalled();
    });

    it('an ENABLED api action is forwarded: method, caller-origin URL, assembled body, credentials across', async () => {
        const { dispatcher, injected } = boot({
            answer: { body: { success: true, data: { userId: 'u_target', banned: true } } },
        });

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target', params: { banReason: 'spam' } }, CTX(),
        );

        expect(statusOf(res), JSON.stringify(res?.response?.body)).toBe(200);
        expect(injected).toHaveLength(1);
        const [{ url, init }] = injected;
        // `http://<Host>` — the URL the direct request has at this process. The
        // caller's `x-forwarded-proto: https` is NOT consulted (see the next case).
        expect(url).toBe('http://app.example.test/api/v1/auth/admin/ban-user');
        expect(init.method).toBe('POST');
        const headers = headersOf(init);
        expect(headers.authorization).toBe('Bearer tok_member');
        expect(headers.cookie).toBe('better-auth.session_token=abc');
        expect(headers[API_FORWARD_MARK_HEADER]).toBe(`${OBJECT}/${BAN_LEAD.name}`);
        // The injector owns the framing headers; a stale `content-length` must not cross.
        expect(headers['content-length']).toBeUndefined();
        // The body the DECLARATION assembles: params, `recordIdParam` from the
        // subject row's `id`, and `organizationId` for an `/api/v1/auth/` target.
        expect(JSON.parse(String(init.body))).toEqual({ banReason: 'spam', userId: 'u_target', organizationId: 'org_1' });
        // The target's `data`, unwrapped — what the console's direct fetch handed `result.data`.
        expect(res?.response?.body?.data).toEqual({ userId: 'u_target', banned: true });
    });

    it('relays the target\'s credential rotation — every Set-Cookie line, and the bearer-lane headers', async () => {
        const { dispatcher } = boot({
            answer: {
                body: { session: { userId: 'u_target' } },
                headers: [
                    ['set-cookie', 'better-auth.session_token=new; Path=/; HttpOnly'],
                    ['set-cookie', 'better-auth.admin_session=adm; Path=/; HttpOnly'],
                    ['set-auth-token', 'tok_impersonated'],
                    ['set-admin-session-token', 'tok_admin_recovery'],
                    ['x-unrelated', 'not relayed'],
                ],
            },
        });

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(200);
        const relayed = res?.response?.headers ?? {};
        // An ARRAY — one header line per cookie. A comma-joined string would be
        // parsed by the browser as one cookie, which is the shape this pins out.
        expect(relayed['set-cookie']).toEqual([
            'better-auth.session_token=new; Path=/; HttpOnly',
            'better-auth.admin_session=adm; Path=/; HttpOnly',
        ]);
        expect(relayed['set-auth-token']).toBe('tok_impersonated');
        expect(relayed['set-admin-session-token']).toBe('tok_admin_recovery');
        expect(relayed['x-unrelated']).toBeUndefined();
        // A stock better-auth body is not enveloped: it comes back as-is.
        expect(res?.response?.body?.data).toEqual({ session: { userId: 'u_target' } });
    });

    it('builds the forwarded URL from `Host` alone — a caller-sent `X-Forwarded-Host` / `-Proto` cannot choose it (they cross as headers only)', async () => {
        // `server.trustProxy` is the platform's one rule for believing forwarded
        // headers (`security/inbound-rate-limit.ts`), and this seam cannot see
        // it; so the URL never follows them. The headers still reach the target
        // as the caller sent them, where its own trust rule judges them.
        const { dispatcher, injected } = boot();

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' },
            CTX({ 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'https' }),
        );

        expect(statusOf(res)).toBe(200);
        expect(injected[0].url).toBe('http://app.example.test/api/v1/auth/admin/ban-user');
        const headers = headersOf(injected[0].init);
        expect(headers['x-forwarded-host']).toBe('attacker.example');
        expect(headers['x-forwarded-proto']).toBe('https');
    });

    it('refuses (502) a target that answered 2xx with a non-JSON body instead of relaying it as a result', async () => {
        // The console's direct fetch read such an answer as `{}` — a silent
        // loss. The door names the content-type so the declaration can be fixed.
        const { dispatcher, injected } = boot({
            answer: { status: 200, text: 'id,name\n1,ada\n', headers: [['content-type', 'text/csv; charset=utf-8']] },
        });

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(injected).toHaveLength(1);
        expect(statusOf(res)).toBe(502);
        expect(messageOf(res)).toContain('text/csv');
        expect(messageOf(res)).toContain('not JSON');
        expect(res?.response?.body?.data).toBeUndefined();
    });

    it('relays the target\'s OWN refusal — its status and its code, never a 200', async () => {
        const { dispatcher } = boot({
            answer: { status: 403, body: { success: false, error: { code: 'FORBIDDEN', message: 'Platform admin only' } } },
        });

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(403);
        expect(codeOf(res)).toBe('FORBIDDEN');
        expect(messageOf(res)).toBe('Platform admin only');
    });

    // [#27918] Today's reading, pinned: the STATUS is the target's verdict, so a
    // 2xx is relayed as a result even when its body says `success: false`. No
    // same-origin target in the repository answers that shape (the measured
    // census is on `apiActionResultOf`'s docblock); one that starts to is fixed
    // at the target, so a change here is a decision, not a cleanup.
    it('relays a 2xx `{ success: false, … }` answer as a 200 result, never as a refusal', async () => {
        const enveloped = boot({ answer: { status: 200, body: { success: false, data: { reason: 'already_banned' } } } });
        const viaData = await enveloped.dispatcher.handleActions(
            `/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX(),
        );
        expect(statusOf(viaData)).toBe(200);
        expect(viaData?.response?.body?.success).toBe(true);
        expect(viaData?.response?.body?.data).toEqual({ reason: 'already_banned' });

        const bare = boot({ answer: { status: 200, body: { success: false, message: 'not applied' } } });
        const viaMessage = await bare.dispatcher.handleActions(
            `/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX(),
        );
        expect(statusOf(viaMessage)).toBe(200);
        expect(viaMessage?.response?.body?.success).toBe(true);
        expect(viaMessage?.response?.body?.data).toEqual({ success: false, message: 'not applied' });
    });

    it('an OFF-ORIGIN api action is refused 400 before any forward — the browser-only case', async () => {
        const { dispatcher, request } = boot();

        const res = await dispatcher.handleActions(`/${OBJECT}/${REMOTE_PING.name}`, 'POST', {}, CTX());

        expect(statusOf(res)).toBe(400);
        expect(messageOf(res)).toContain('off-origin');
        expect(request).not.toHaveBeenCalled();
    });

    it('a forwarded request that lands back on an action door is refused, not looped', async () => {
        const { dispatcher, request } = boot();

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' },
            CTX({ [API_FORWARD_MARK_HEADER]: 'crm_lead/other_action' }),
        );

        expect(statusOf(res)).toBe(400);
        expect(messageOf(res)).toContain('would loop');
        expect(request).not.toHaveBeenCalled();
    });

    it('a kernel with no in-process request path answers 503, never a silent pass', async () => {
        const { dispatcher } = boot({ noServer: true });

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(503);
        expect(messageOf(res)).toContain('getRawApp');
    });

    it('a `DELETE` api action with a `${ctx.recordId}` target carries no body and the interpolated path', async () => {
        const { dispatcher, injected } = boot();

        const res = await dispatcher.handleActions(`/${OBJECT}/${DELETE_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());

        expect(statusOf(res)).toBe(200);
        expect(injected[0].url).toBe('http://app.example.test/api/v1/data/crm_lead/lead%207');
        expect(injected[0].init.method).toBe('DELETE');
        expect(injected[0].init.body).toBeUndefined();
    });

    // [#41301] `${ctx.browserTimeZone}` — only the browser holds the zone, so
    // the console sends it as the body's `browserTimeZone` and the door fills
    // the declared target's hole from it. A non-UTC zone: `Asia/Singapore`.
    const CREATE_WORKSPACE = {
        name: 'create_workspace', label: 'Create workspace', objectName: OBJECT, type: 'api', method: 'POST',
        target: '/api/v1/auth/organization/create?timezone=${ctx.browserTimeZone}',
        params: [{ name: 'name', label: 'Name', type: 'text', required: true }],
    };

    it('[#41301] fills `${ctx.browserTimeZone}` from the body\'s `browserTimeZone`, percent-encoded', async () => {
        const { dispatcher, injected } = boot({ extraActions: [CREATE_WORKSPACE] });

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${CREATE_WORKSPACE.name}`, 'POST',
            { params: { name: 'Acme' }, browserTimeZone: 'Asia/Singapore' }, CTX(),
        );

        expect(statusOf(res)).toBe(200);
        expect(injected).toHaveLength(1);
        expect(injected[0].url).toBe('http://app.example.test/api/v1/auth/organization/create?timezone=Asia%2FSingapore');
        // The zone is not a param: the forwarded body carries the form fields (and the auth route's org), nothing else.
        expect(JSON.parse(String(injected[0].init.body))).toEqual({ name: 'Acme', organizationId: 'org_1' });
    });

    it('[#41301] a call that sends no zone is refused 400 naming the hole, and the target is never called', async () => {
        const { dispatcher, injected } = boot({ extraActions: [CREATE_WORKSPACE] });

        const res = await dispatcher.handleActions(`/${OBJECT}/${CREATE_WORKSPACE.name}`, 'POST', { params: { name: 'Acme' } }, CTX());

        expect(statusOf(res)).toBe(400);
        expect(messageOf(res)).toContain('${ctx.browserTimeZone}');
        expect(injected).toHaveLength(0);
    });

    it('[#41301] a `browserTimeZone` that is not a string is refused as an invalid body, before any forward', async () => {
        const { dispatcher, injected } = boot({ extraActions: [CREATE_WORKSPACE] });

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${CREATE_WORKSPACE.name}`, 'POST', { params: { name: 'Acme' }, browserTimeZone: 8 }, CTX(),
        );

        expect(statusOf(res)).toBe(400);
        expect(messageOf(res)).toContain('browserTimeZone');
        expect(injected).toHaveLength(0);
    });

    it.each([
        ['a dot segment', '..'],
        ['a path walk', 'Asia/../../admin'],
        ['a query', 'UTC?x=1'],
        ['a leading slash', '/Asia/Singapore'],
        ['a space', 'Asia/Ho Chi Minh'],
        ['over 64 characters', 'A'.repeat(65)],
    ])('[#41301] a `browserTimeZone` that is not IANA-shaped (%s) is refused as an invalid body, before any forward', async (_case, zone) => {
        const { dispatcher, injected } = boot({ extraActions: [CREATE_WORKSPACE] });

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${CREATE_WORKSPACE.name}`, 'POST', { params: { name: 'Acme' }, browserTimeZone: zone }, CTX(),
        );

        expect(statusOf(res)).toBe(400);
        expect(messageOf(res)).toContain('browserTimeZone');
        // [#41477] The code the error catalog gives a value that misses a pattern.
        expect((res as any)?.response?.body?.error?.details?.fields).toEqual([expect.objectContaining({ field: 'browserTimeZone', code: 'invalid_format' })]);
        expect(injected).toHaveLength(0);
    });

    it.each(['UTC', 'Etc/GMT+5', 'America/Argentina/Buenos_Aires', 'America/Port-au-Prince'])(
        '[#41301] an IANA-shaped zone (%s) is admitted and filled',
        async (zone) => {
            const { dispatcher, injected } = boot({ extraActions: [CREATE_WORKSPACE] });

            const res = await dispatcher.handleActions(
                `/${OBJECT}/${CREATE_WORKSPACE.name}`, 'POST', { params: { name: 'Acme' }, browserTimeZone: zone }, CTX(),
            );

            expect(statusOf(res)).toBe(200);
            expect(injected[0].url).toBe(`http://app.example.test/api/v1/auth/organization/create?timezone=${encodeURIComponent(zone)}`);
        },
    );
});

describe('[#38894] a target\'s 2xx `Content-Disposition: attachment` answer: the REST door relays the file, MCP keeps the 502', () => {
    // Every byte value a text decode would mangle: a NUL, an invalid UTF-8
    // lead byte, a lone continuation byte, CR LF, and the PDF magic.
    const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a, 0xc3, 0x28, 0x7f]);
    const DISPOSITION = 'attachment; filename="invoice.pdf"; filename*=UTF-8\'\'%E5%8F%91%E7%A5%A8.pdf';
    const FILE_HEADERS: Array<[string, string]> = [
        ['content-type', 'application/pdf'],
        ['content-disposition', DISPOSITION],
        ['cache-control', 'no-store'],
        ['x-content-type-options', 'nosniff'],
        ['x-unrelated', 'not relayed'],
    ];
    const PRINT_LEAD = {
        name: 'print_lead', label: 'Print', objectName: OBJECT, type: 'api', method: 'POST',
        target: '/api/v1/print/records', recordIdParam: 'recordId',
        ai: { exposed: true, description: 'Print the lead.' },
    };
    const GATED_PRINT = { ...PRINT_LEAD, name: 'print_lead_gated', requiredPermissions: ['lead_print'] };
    const bootFile = (answer: NonNullable<Parameters<typeof boot>[0]>['answer'], opts: Parameters<typeof boot>[0] = {}) =>
        boot({ ...opts, answer, extraActions: [PRINT_LEAD, GATED_PRINT] });
    const runViaMcp = async (h: ReturnType<typeof boot>, name: string, input: any = {}) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, CTX() as any, name, input, {
            driver: h.ql,
            ec: { userId: 'u_agent', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        });
    };

    it('REST: relays the status, the bytes and the four file headers exactly as the target sent them', async () => {
        const { dispatcher, injected } = bootFile({ status: 200, bytes: PDF, headers: FILE_HEADERS });

        const res: any = await dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());

        expect(injected).toHaveLength(1);
        expect(res?.handled).toBe(true);
        expect(res?.response, 'a file is not written as a JSON envelope').toBeUndefined();
        expect(res?.result).toBeInstanceOf(Response);
        const file = res.result as Response;
        expect(file.status).toBe(200);
        expect(new Uint8Array(await file.arrayBuffer())).toEqual(PDF);
        expect(file.headers.get('content-type')).toBe('application/pdf');
        expect(file.headers.get('content-disposition')).toBe(DISPOSITION);
        expect(file.headers.get('cache-control')).toBe('no-store');
        expect(file.headers.get('x-content-type-options')).toBe('nosniff');
        expect(file.headers.get('x-unrelated')).toBeNull();
    });

    it('REST: keeps a 2xx status other than 200, and relays the credential rotation beside the file', async () => {
        const { dispatcher } = bootFile({
            status: 201, bytes: PDF,
            headers: [...FILE_HEADERS, ['set-cookie', 'a=1; Path=/'], ['set-cookie', 'b=2; Path=/'], ['set-auth-token', 'rotated']],
        });

        const res: any = await dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());

        const file = res.result as Response;
        expect(file.status).toBe(201);
        expect(file.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
        expect(file.headers.get('set-auth-token')).toBe('rotated');
        expect(new Uint8Array(await file.arrayBuffer())).toEqual(PDF);
    });

    it('REST: a non-JSON 2xx that is NOT an attachment still answers the 502 (an inline PDF, a bare body)', async () => {
        for (const headers of [
            [['content-type', 'application/pdf'], ['content-disposition', 'inline; filename="x.pdf"']],
            [['content-type', 'application/pdf']],
        ] as Array<Array<[string, string]>>) {
            const { dispatcher } = bootFile({ status: 200, bytes: PDF, headers });

            const res: any = await dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());

            expect(res?.result, JSON.stringify(headers)).toBeUndefined();
            expect(statusOf(res)).toBe(502);
            expect(codeOf(res)).toBe(standardErrorCodeForHttpStatus(502));
            expect(messageOf(res)).toContain('not JSON');
        }
    });

    it('REST: a non-2xx answer carrying an attachment header is the target\'s refusal, never a file', async () => {
        const { dispatcher } = bootFile({ status: 404, text: 'gone', headers: [['content-type', 'text/plain'], ['content-disposition', DISPOSITION]] });

        const res: any = await dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());

        expect(res?.result).toBeUndefined();
        expect(statusOf(res)).toBe(404);
    });

    it('REST: a refused caller gets the refusal, and the target is never called (switched off; a capability it lacks)', async () => {
        const off = bootFile({ status: 200, bytes: PDF, headers: FILE_HEADERS }, { disabled: [PRINT_LEAD.name] });
        const refusedOff: any = await off.dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());
        expect(refusedOff?.result).toBeUndefined();
        expect(statusOf(refusedOff)).toBe(409);
        expect(codeOf(refusedOff)).toBe('ACTION_DISABLED');
        expect(off.request).not.toHaveBeenCalled();

        const gated = bootFile({ status: 200, bytes: PDF, headers: FILE_HEADERS });
        const refusedGate: any = await gated.dispatcher.handleActions(`/${OBJECT}/${GATED_PRINT.name}`, 'POST', { recordId: 'lead 7' }, CTX());
        expect(refusedGate?.result).toBeUndefined();
        expect(statusOf(refusedGate)).toBe(403);
        expect(gated.request).not.toHaveBeenCalled();
    });

    it('MCP `run_action`: the same attachment answer is still refused 502, and no byte of it rides the throw', async () => {
        const h = bootFile({ status: 200, bytes: PDF, headers: FILE_HEADERS });

        const thrown = await runViaMcp(h, PRINT_LEAD.name, { recordId: 'lead 7' }).catch((e) => e);

        expect(h.injected).toHaveLength(1);
        expect(thrown).toBeInstanceOf(Error);
        expect((thrown as any).status).toBe(502);
        expect((thrown as any).code).toBe(standardErrorCodeForHttpStatus(502));
        expect(String((thrown as any).message)).toContain('application/pdf');
        expect(String((thrown as any).message)).toContain('not JSON');
    });

    it('the size bound: a declared length over it is refused unread, a counted body once it passes, exactly the bound is read whole', async () => {
        expect(API_FORWARD_ATTACHMENT_MAX_BYTES).toBe(32 * 1024 * 1024);
        const declaredOver = new Response(new Uint8Array(4), { headers: { 'content-length': String(API_FORWARD_ATTACHMENT_MAX_BYTES + 1) } });
        expect(await readForwardAttachment(declaredOver)).toBeNull();

        let pulled = 0;
        const counted = new Response(new ReadableStream<Uint8Array>({
            pull(controller) {
                pulled++;
                controller.enqueue(new Uint8Array(4));
                if (pulled === 10) controller.close();
            },
        }));
        expect(await readForwardAttachment(counted, 7)).toBeNull();
        expect(pulled, 'reading stopped once the bound was passed').toBeLessThan(10);

        const exact = await readForwardAttachment(new Response(new Uint8Array([1, 2, 3, 4, 5, 6, 7])), 7);
        expect(exact?.bytes).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7]));
    });

    it('REST: a file over the bound answers the door\'s 502 naming the bound, never a truncated file', async () => {
        const { dispatcher } = bootFile({
            status: 200, bytes: PDF,
            headers: [...FILE_HEADERS, ['content-length', String(API_FORWARD_ATTACHMENT_MAX_BYTES + 1)]],
        });

        const res: any = await dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());

        expect(res?.result).toBeUndefined();
        expect(statusOf(res)).toBe(502);
        expect(codeOf(res)).toBe(standardErrorCodeForHttpStatus(502));
        expect(messageOf(res)).toContain(String(API_FORWARD_ATTACHMENT_MAX_BYTES));
    });

    it('REST: a 2xx JSON answer under an attachment disposition keeps the JSON path, exactly as without the disposition', async () => {
        // The data export with `format=json` answers this shape: JSON, as `attachment`.
        for (const type of ['application/json; charset=utf-8', 'application/vnd.api+json']) {
            const rows = { success: true, data: [{ id: 1 }, { id: 2 }] };
            const withDisposition = bootFile({ status: 200, body: rows, headers: [['content-type', type], ['content-disposition', 'attachment; filename="rows.json"']] });
            const without = bootFile({ status: 200, body: rows, headers: [['content-type', type]] });

            const res: any = await withDisposition.dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());
            const control: any = await without.dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());

            expect(res?.result, type).toBeUndefined();
            expect(statusOf(res)).toBe(200);
            expect(res?.response?.body?.data).toEqual([{ id: 1 }, { id: 2 }]);
            expect(res?.response, type).toEqual(control?.response);
        }
    });

    it('REST: a 204 / 205 under an attachment disposition has no file to relay and answers as without the disposition, never a throw', async () => {
        for (const status of [204, 205]) {
            // A file's own content type, so only the null-body rule keeps it off the relay.
            const withDisposition = bootFile({ status, headers: [['content-type', 'application/pdf'], ['content-disposition', 'attachment; filename="empty.pdf"']] });
            const without = bootFile({ status, headers: [['content-type', 'application/pdf']] });

            const res: any = await withDisposition.dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());
            const control: any = await without.dispatcher.handleActions(`/${OBJECT}/${PRINT_LEAD.name}`, 'POST', { recordId: 'lead 7' }, CTX());

            expect(res?.result, String(status)).toBeUndefined();
            expect(statusOf(res)).toBe(200);
            expect(res?.response, String(status)).toEqual(control?.response);
        }
    });

    it('isRelayableAttachmentAnswer: a 2xx non-JSON attachment with a body, and nothing else', () => {
        const at = (status: number, headers: Record<string, string>) =>
            isRelayableAttachmentAnswer(new Response(status === 204 || status === 205 ? null : 'x', { status, headers }));
        const ATT = 'attachment; filename="a.pdf"';
        expect(at(200, { 'content-type': 'application/pdf', 'content-disposition': ATT })).toBe(true);
        expect(at(201, { 'content-disposition': ATT })).toBe(true);
        expect(at(200, { 'content-type': 'application/json', 'content-disposition': ATT })).toBe(false);
        expect(at(200, { 'content-type': 'application/problem+json', 'content-disposition': ATT })).toBe(false);
        expect(at(204, { 'content-disposition': ATT })).toBe(false);
        expect(at(205, { 'content-disposition': ATT })).toBe(false);
        expect(at(200, { 'content-type': 'application/pdf', 'content-disposition': 'inline' })).toBe(false);
        expect(at(404, { 'content-type': 'application/pdf', 'content-disposition': ATT })).toBe(false);
        expect(isJsonMediaType('Application/JSON ; charset=utf-8')).toBe(true);
        expect(isJsonMediaType('text/json')).toBe(false);
        expect(isJsonMediaType(null)).toBe(false);
    });

    it('isAttachmentDisposition reads the disposition type alone, case-insensitively (RFC 6266)', () => {
        expect(isAttachmentDisposition('attachment')).toBe(true);
        expect(isAttachmentDisposition('Attachment; filename="a.pdf"')).toBe(true);
        expect(isAttachmentDisposition('  attachment ;filename=a.pdf')).toBe(true);
        expect(isAttachmentDisposition('inline; filename="attachment.pdf"')).toBe(false);
        expect(isAttachmentDisposition('attachments')).toBe(false);
        expect(isAttachmentDisposition('')).toBe(false);
        expect(isAttachmentDisposition(null)).toBe(false);
    });
});

describe('apiActionResultOf — a 2xx answer read as the action\'s result', () => {
    const at200 = (body: unknown) => ({ status: 200, body, headers: {} });

    it('unwraps `data` from a `{ success: false, data }` answer: the 2xx decides, not the flag', () => {
        expect(apiActionResultOf(at200({ success: false, data: { reason: 'already_banned' } }))).toEqual({ reason: 'already_banned' });
    });

    it('answers a `{ success: false, message }` answer (no `data`) as the body itself', () => {
        expect(apiActionResultOf(at200({ success: false, message: 'not applied' }))).toEqual({ success: false, message: 'not applied' });
    });

    it('still unwraps the ordinary success envelope and passes an unenveloped body through', () => {
        expect(apiActionResultOf(at200({ success: true, data: { ok: true } }))).toEqual({ ok: true });
        expect(apiActionResultOf(at200({ status: true }))).toEqual({ status: true });
    });
});

// [#41342] The ban door's deferred answer, read the way every caller reads it.
// The `outcome` the `sys_user` ban actions' `outcomeMessages` entry is picked
// by must survive this unwrap: a top-level member beside `success` and `data`
// is dropped here, and the administrator would see a green "User banned".
describe('[#41342] the ban door\'s deferred outcome survives the result unwrap', () => {
    const at200 = (body: unknown) => ({ status: 200, body, headers: {} });
    const ADMIN = { id: 'usr_admin', email: 'admin@example.com' };
    const banRequest = () =>
        new Request('http://local/api/v1/auth/admin/ban-user', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: 'usr_t' }),
        });
    const banWith = (userDeactivated: () => unknown) => {
        const engine = {
            find: async (object: string) => (object === 'sys_user' ? [{ id: 'usr_t', source: 'idp_provisioned' }] : []),
            update: async (_object: string, data: Record<string, unknown>, options?: any) => {
                assertEngineUpdateDispatch(data, options);
                return data;
            },
            insert: async (_object: string, data: Record<string, unknown>) => data,
        };
        return runAdminBanUser(
            {
                getAuthContext: async () => ({
                    internalAdapter: {
                        findUserById: async (id: string) => ({ id, email: 'target@example.com', name: 'Target' }),
                        updateUser: async () => ({}),
                        deleteUserSessions: async () => true,
                    },
                    adapter: { findOne: async () => null, findMany: async () => [] },
                }),
                host: () => ({ userAdded: () => {}, userDeactivated: userDeactivated as never, userReactivated: () => {} }),
                getDataEngine: () => engine,
            },
            ADMIN,
            banRequest(),
        );
    };
    const declared = (name: string): Record<string, unknown> => {
        const action = (SysUser.actions as Array<{ name: string; outcomeMessages?: Record<string, unknown> }>).find((a) => a.name === name);
        return action?.outcomeMessages ?? {};
    };

    it('a deferring host: the unwrapped result carries `outcome: host_deferred`, a key both ban actions declare', async () => {
        const answer = await banWith(async () => ({ deferred: true }));
        expect(answer.status).toBe(200);
        const result = apiActionResultOf(at200(answer.body)) as Record<string, unknown>;
        expect(result.outcome).toBe(BAN_OUTCOME_HOST_DEFERRED);
        expect(result).toMatchObject({ banned: true, host: { notified: true, deferred: true } });
        for (const name of ['ban_user', 'deactivate_managed_user']) {
            expect(Object.keys(declared(name)), name).toContain(result.outcome);
        }
    });

    it('CONTROL: a plain host: the unwrapped result carries no `outcome`, so the plain success message shows', async () => {
        const answer = await banWith(async () => {});
        const result = apiActionResultOf(at200(answer.body)) as Record<string, unknown>;
        expect(result).toMatchObject({ banned: true, host: { notified: true } });
        expect(result).not.toHaveProperty('outcome');
    });
});

describe('door 2 — the MCP `run_action` bridge forwards a same-origin api action', () => {
    const runViaMcp = async (h: ReturnType<typeof boot>, name: string, input: any = {}) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? (h.request ? { getRawApp: () => ({ request: h.request }) } : null)
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, CTX() as any, name, input, {
            driver: h.ql,
            ec: { userId: 'u_agent', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        });
    };

    it('a DISABLED api action is refused with the ADR-0112 envelope and the target is never called', async () => {
        const h = boot({ disabled: [BAN_LEAD.name] });

        const thrown = await runViaMcp(h, BAN_LEAD.name, { recordId: 'u_target' }).catch((e) => e);

        expect(thrown).toBeInstanceOf(Error);
        expect((thrown as any).code).toBe('ACTION_DISABLED');
        expect((thrown as any).status).toBe(409);
        expect(h.request).not.toHaveBeenCalled();
    });

    it('an ENABLED api action is forwarded and its answer returned as the tool result', async () => {
        const h = boot({ answer: { body: { success: true, data: { banned: true } }, headers: [['set-auth-token', 'rotated']] } });

        const result: any = await runViaMcp(h, BAN_LEAD.name, { recordId: 'u_target', params: { banReason: 'spam' } });

        expect(result.ok).toBe(true);
        expect(result.action).toBe(BAN_LEAD.name);
        expect(result.result).toEqual({ banned: true });
        expect(result.headers).toEqual({ 'set-auth-token': 'rotated' });
        expect(h.injected[0].url).toBe('http://app.example.test/api/v1/auth/admin/ban-user');
        expect(JSON.parse(String(h.injected[0].init.body))).toEqual({ banReason: 'spam', userId: 'u_target', organizationId: 'org_1' });
        expect(h.executeAction).not.toHaveBeenCalled();
    });

    it('relays ONLY the bearer-lane pair into the tool result — no Set-Cookie line, ever (the MCP door admits cookie sessions)', async () => {
        // A tool result is JSON text that whatever script receives it can read;
        // an `HttpOnly` session cookie's value must not travel in it. The REST
        // door relays cookies on the response, where only the browser sees them.
        const h = boot({
            answer: {
                body: { session: { userId: 'u_target' } },
                headers: [
                    ['set-cookie', 'better-auth.session_token=new; Path=/; HttpOnly'],
                    ['set-cookie', 'better-auth.admin_session=adm; Path=/; HttpOnly'],
                    ['set-auth-token', 'tok_impersonated'],
                    ['set-admin-session-token', 'tok_admin_recovery'],
                ],
            },
        });

        const result: any = await runViaMcp(h, BAN_LEAD.name, { recordId: 'u_target' });

        expect(result.headers).toEqual({ 'set-auth-token': 'tok_impersonated', 'set-admin-session-token': 'tok_admin_recovery' });
        expect(JSON.stringify(result)).not.toContain('session_token=');
        expect(JSON.stringify(result)).not.toContain('HttpOnly');
    });

    it('a bearer-only rotation with no cookie line reaches the tool result as before', async () => {
        const h = boot({ answer: { body: { ok: true }, headers: [['set-auth-token', 'rotated']] } });
        const result: any = await runViaMcp(h, BAN_LEAD.name, { recordId: 'u_target' });
        expect(result.headers).toEqual({ 'set-auth-token': 'rotated' });
    });

    it('the target\'s refusal rides the throw with its own status and code', async () => {
        const h = boot({ answer: { status: 403, body: { success: false, error: { code: 'FORBIDDEN', message: 'nope' } } } });

        const thrown = await runViaMcp(h, BAN_LEAD.name, { recordId: 'u_target' }).catch((e) => e);

        expect((thrown as any).status).toBe(403);
        expect((thrown as any).code).toBe('FORBIDDEN');
        expect(String(thrown.message)).toBe('nope');
    });

    it('an OFF-ORIGIN api action is refused at MCP with the AI door\'s sentence, which names no target', async () => {
        const h = boot();

        const thrown = await runViaMcp(h, REMOTE_PING.name).catch((e) => e);

        // One admitted sequence, the REST door's refusal at the REST door's
        // point: still a 400 and still never forwarded. Under the `ai`
        // posture its sentence is the AI door's, not the REST caller's
        // "call the target directly" prescription.
        expect((thrown as any).status).toBe(400);
        expect(String(thrown.message)).toBe(`Action '${REMOTE_PING.name}' (type='api') cannot be invoked via MCP`);
        expect(String(thrown.message)).not.toContain(REMOTE_PING.target);
        expect(h.request).not.toHaveBeenCalled();
    });
});

// [#27738] G1: the target's refusal envelope is relayed WHOLE. The door used
// to rebuild it from `code` alone, so everything a console branch reads beside
// the code was dropped on the way: a flow endpoint's `details.innerRefusal` and
// `userMessage` (the refusal its data node met), and the entitlement members a
// coded 403 carries in `details`. Each path is pinned with the target's member
// deep-equal on the door's answer, never a single key.
/** A flow endpoint's run refused by its data node: `400 FLOW_FAILED`, as the endpoint door answers it. */
const FLOW_FAILED_ENVELOPE = {
    success: false,
    error: {
        code: 'FLOW_FAILED',
        message: "Node 'update_task' failed: update_record(showcase_task) failed: Permission denied",
        httpStatus: 400,
        userMessage: 'You cannot edit this task.',
        details: {
            errorMessage: "Node 'update_task' failed: update_record(showcase_task) failed: Permission denied",
            summary: { selected: 0, acted: 0, skipped: 0, nodes: [], gates: [] },
            innerRefusal: { code: 'PERMISSION_DENIED', message: 'Permission denied' },
        },
    },
};
/** A coded entitlement refusal, the shape the console's entitlement dialog reads (`error.details`). */
const ENTITLEMENT_ENVELOPE = {
    success: false,
    error: {
        code: 'DEV_ENV_LIMIT',
        message: 'Development environment limit reached (3 of 3).',
        httpStatus: 403,
        details: {
            current: 3, limit: 3, plan: 'team',
            upgrade_url: 'https://cloud.example.test/billing/upgrade',
            contact_url: 'https://cloud.example.test/contact',
        },
    },
};

describe('[#27738] G1 — the door relays the target\'s refusal envelope whole', () => {
    it('G1a: a flow endpoint\'s 400 FLOW_FAILED keeps `details.innerRefusal` and `userMessage`', async () => {
        const { dispatcher } = boot({ answer: { status: 400, body: FLOW_FAILED_ENVELOPE } });

        const res = await dispatcher.handleActions(`/${OBJECT}/${RECALC_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(400);
        const error = res?.response?.body?.error;
        expect(res?.response?.body?.success).toBe(false);
        expect(error?.code).toBe('FLOW_FAILED');
        expect(error?.message).toBe(FLOW_FAILED_ENVELOPE.error.message);
        expect(error?.httpStatus).toBe(400);
        expect(error?.details).toEqual(FLOW_FAILED_ENVELOPE.error.details);
        expect(error?.userMessage).toBe(FLOW_FAILED_ENVELOPE.error.userMessage);
    });

    it('G1b: a coded 403 keeps its entitlement members — upgrade_url, contact_url, plan, current, limit', async () => {
        const { dispatcher } = boot({ answer: { status: 403, body: ENTITLEMENT_ENVELOPE } });

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(403);
        const error = res?.response?.body?.error;
        expect(error?.code).toBe('DEV_ENV_LIMIT');
        expect(error?.message).toBe(ENTITLEMENT_ENVELOPE.error.message);
        expect(error?.details).toEqual(ENTITLEMENT_ENVELOPE.error.details);
    });

    it('a refusal the target did NOT envelope keeps today\'s answer: its status, code and sentence, and nothing invented', async () => {
        // better-auth answers `{ code, message }` with no ObjectStack envelope;
        // there is no `details` to relay, so none appears.
        const { dispatcher } = boot({ answer: { status: 404, body: { code: 'USER_NOT_FOUND', message: 'User not found' } } });

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(404);
        expect(codeOf(res)).toBe('USER_NOT_FOUND');
        expect(messageOf(res)).toBe('User not found');
        expect(res?.response?.body?.error?.details).toBeUndefined();
        expect(res?.response?.body?.error?.userMessage).toBeUndefined();
    });

    it('MCP `run_action`: the target\'s `details` ride the throw, so the tool error carries them as the REST answer does', async () => {
        const h = boot({ answer: { status: 400, body: FLOW_FAILED_ENVELOPE } });
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };

        const thrown = await invokeBusinessAction(deps, CTX() as any, RECALC_LEAD.name, { recordId: 'u_target' }, {
            driver: h.ql,
            ec: { userId: 'u_agent', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        }).catch((e) => e);

        expect((thrown as any).status).toBe(400);
        expect((thrown as any).code).toBe('FLOW_FAILED');
        expect((thrown as any).details).toEqual(FLOW_FAILED_ENVELOPE.error.details);
    });
});

// [#27738] G2: the `outputs.<key>` decision-output family is admitted by the
// param contract for a forwarded `type: 'api'` action (ADR-0104 D2, amended
// 2026-10-30). The console sends one such param per output an approval node
// declares; the key set is per request, so no action can declare them, and the
// door already folds them into the body's `outputs`. Refused here, an Approve
// carrying a decision output never reached that fold.
describe('[#27738] G2 — an approve click with a decision output passes the param contract and is folded', () => {
    const PARAMS = { comment: 'ok', 'outputs.next_reviewers': ['u_2', 'u_3'], 'outputs.note': '' };

    it('REST: the `outputs.<key>` params pass and reach the target folded into `outputs` (a blank one omitted)', async () => {
        const { dispatcher, injected } = boot({ answer: { body: { success: true, data: { request: { id: 'u_target' } } } } });

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: 'u_target', params: PARAMS }, CTX(),
        );

        expect(statusOf(res), JSON.stringify(res?.response?.body)).toBe(200);
        expect(injected).toHaveLength(1);
        expect(injected[0].url).toBe('http://app.example.test/api/v1/approvals/requests/u_target/approve');
        expect(JSON.parse(String(injected[0].init.body))).toEqual({ comment: 'ok', outputs: { next_reviewers: ['u_2', 'u_3'] } });
    });

    it('REST: an undeclared key outside the family is still refused with today\'s message, and nothing is forwarded', async () => {
        const { dispatcher, request } = boot();

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: 'u_target', params: { ...PARAMS, bogus: 1 } }, CTX(),
        );

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_ERROR');
        expect(messageOf(res)).toContain('Unknown action param "bogus"');
        // The admitted family is not among the offenders.
        expect(messageOf(res)).not.toContain('outputs.');
        expect(request).not.toHaveBeenCalled();
    });

    it('MCP `run_action`: the same params pass and reach the target folded', async () => {
        const h = boot({ answer: { body: { success: true, data: { request: { id: 'u_target' } } } } });
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };

        const result: any = await invokeBusinessAction(deps, CTX() as any, APPROVE_LEAD.name, { recordId: 'u_target', params: PARAMS }, {
            driver: h.ql,
            ec: { userId: 'u_agent', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        });

        expect(result.ok).toBe(true);
        expect(JSON.parse(String(h.injected[0].init.body))).toEqual({ comment: 'ok', outputs: { next_reviewers: ['u_2', 'u_3'] } });
    });
});

describe('buildApiActionRequest — the declaration\'s request, by the console\'s own rules', () => {
    it('[#27738] folds the `outputs.<key>` family into `outputs`, omits a blank one, and leaves every other key flat', () => {
        // The fold the G2 admission relies on, pinned on its own: the console's
        // `apiHandler` folds the same family by the same rule.
        const action = { name: 'approve', type: 'api', target: '/api/v1/approvals/requests/r1/approve' };
        const req = buildApiActionRequest(action, {
            params: {
                comment: 'ok', 'outputs.next_reviewers': ['u_2'], 'outputs.reason': 'fits budget',
                'outputs.note': '', 'outputs.skipped': undefined, 'outputs.': 'no key', 'meta.source': 'console',
            },
            ec: {},
        });
        expect((req as any).body).toEqual({
            comment: 'ok', outputs: { next_reviewers: ['u_2'], reason: 'fits budget' }, 'outputs.': 'no key', 'meta.source': 'console',
        });
        // Under `bodyShape.wrap` the params are nested, and nothing is folded.
        const wrapped = buildApiActionRequest({ ...action, bodyShape: { wrap: 'data' } }, { params: { 'outputs.reason': 'x' }, ec: {} });
        expect((wrapped as any).body).toEqual({ data: { 'outputs.reason': 'x' } });
    });

    const ec = { userId: 'u1', tenantId: 'org_9' };

    it('wraps params under `bodyShape.wrap`, keeps `recordIdParam` flat, merges `bodyExtra` last', () => {
        const action = {
            name: 'rename_org', type: 'api', target: '/api/v1/auth/organization/update',
            bodyShape: { wrap: 'data' }, recordIdParam: 'organizationId', bodyExtra: { source: 'console' },
        };
        const req = buildApiActionRequest(action, { recordId: 'org_9', record: { id: 'org_9' }, params: { name: 'Acme' }, ec });
        expect(req).toEqual({
            method: 'POST', path: '/api/v1/auth/organization/update',
            body: { data: { name: 'Acme' }, organizationId: 'org_9', source: 'console' },
        });
    });

    it('seeds `recordIdParam` from the subject row\'s `recordIdField`, and REFUSES a row that cannot supply it (#8018)', () => {
        const action = { name: 'revoke_session', type: 'api', target: '/api/v1/auth/revoke-session', recordIdParam: 'token', recordIdField: 'token' };
        const ok = buildApiActionRequest(action, { recordId: 's1', record: { id: 's1', token: 'tk' }, params: {}, ec });
        expect((ok as any).body).toEqual({ token: 'tk', organizationId: 'org_9' });
        const refused = buildApiActionRequest(action, { recordId: 's1', record: { id: 's1' }, params: {}, ec });
        expect((refused as any).status).toBe(400);
        expect((refused as any).message).toContain('"token"');
    });

    it('interpolates `${param.X}` / `${ctx.X}` and `{field}` in the target, percent-encoded', () => {
        const action = { name: 'go', type: 'api', target: '/api/v1/things/${ctx.recordId}/by/${param.who}/{slug}' };
        const req = buildApiActionRequest(action, { recordId: 'r 1', record: { id: 'r 1', slug: 'a/b' }, params: { who: 'x&y' }, ec });
        expect((req as any).path).toBe('/api/v1/things/r%201/by/x%26y/a%2Fb');
    });

    it('refuses a target token only the browser can resolve, and a `{{page.<var>}}` body token', () => {
        const sel = buildApiActionRequest({ name: 'bulk', type: 'api', target: '/api/v1/x?ids=${ctx.selection.ids}' }, { params: {}, ec });
        expect((sel as any).status).toBe(400);
        expect((sel as any).message).toContain('cannot resolve');
        const page = buildApiActionRequest(
            { name: 'submit', type: 'api', target: '/api/v1/forms/x', bodyExtra: { name: '{{page.inquiryName}}' } }, { params: {}, ec },
        );
        expect((page as any).status).toBe(400);
        expect((page as any).message).toContain('{{page.<var>}}');
        // Whitespace inside the braces is the same console syntax.
        const spaced = buildApiActionRequest(
            { name: 'submit', type: 'api', target: '/api/v1/forms/x', bodyExtra: { name: '{{ page.inquiryName }}' } }, { params: {}, ec },
        );
        expect((spaced as any).status).toBe(400);
    });

    it('passes a literal `{{…}}` that is NOT the console\'s `{{page.*}}` syntax through as the author\'s text', () => {
        // Only the page-variable spelling is browser-only; a Handlebars-looking
        // literal in a param or `bodyExtra` is content, not a token.
        const req = buildApiActionRequest(
            { name: 'submit', type: 'api', target: '/api/v1/forms/x', bodyExtra: { template: '{{greeting}} {{ user.name }}' } },
            { params: { note: 'see {{docs}}' }, ec },
        );
        expect((req as any).status).toBeUndefined();
        expect((req as any).body).toEqual({ note: 'see {{docs}}', template: '{{greeting}} {{ user.name }}' });
    });

    it('does not inject `organizationId` outside `/api/v1/auth/`, and respects an explicit one inside it', () => {
        const plain = buildApiActionRequest({ name: 'p', type: 'api', target: '/api/v1/apps/x/recalc' }, { params: { a: 1 }, ec });
        expect((plain as any).body).toEqual({ a: 1 });
        const explicit = buildApiActionRequest({ name: 'q', type: 'api', target: '/api/v1/auth/organization/update' }, { params: { organizationId: 'org_other' }, ec });
        expect((explicit as any).body).toEqual({ organizationId: 'org_other' });
    });
});

// [#28217] An identity route (the auth mount) reads its caller from its own
// signed-in session and admits no API key, so an API-key caller forwarded to it
// arrived as nobody and came back as the target's anonymous 401. The doors now
// refuse that one combination by name, before the target is called; which
// credentials the identity route accepts is unchanged, so the session lane is
// forwarded exactly as before and a key still reaches every other target.
describe('[#28217] an API-key caller is refused by name before a forward to an identity route', () => {
    /** A caller the door admitted by API key: the key header, no session bearer or cookie. */
    const KEY_CTX = (): HttpProtocolContext => {
        const ctx: any = CTX({ 'x-api-key': 'osk_member_key' });
        delete ctx.request.headers.authorization;
        delete ctx.request.headers.cookie;
        ctx.admission = { credential: 'api_key', authGate: undefined };
        return ctx as HttpProtocolContext;
    };
    const SESSION_CTX = (): HttpProtocolContext =>
        ({ ...CTX(), admission: { credential: 'session', authGate: undefined } } as unknown as HttpProtocolContext);
    const runViaMcp = async (h: ReturnType<typeof boot>, ctx: HttpProtocolContext, name: string, input: any = {}) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, ctx as any, name, input, {
            driver: h.ql,
            ec: { userId: 'u_member', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        });
    };

    it('REST: a key-admitted caller of an identity-route action gets the named 401 and the target is never called', async () => {
        const { dispatcher, request } = boot();

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, KEY_CTX());

        expect(statusOf(res)).toBe(401);
        expect(codeOf(res)).toBe(standardErrorCodeForHttpStatus(401));
        expect(messageOf(res)).toBe(apiActionIdentityRouteKeyRefusal(BAN_LEAD, BAN_LEAD.target));
        expect(request).not.toHaveBeenCalled();
    });

    it('REST: the same action for a session-admitted caller is forwarded exactly as before', async () => {
        const { dispatcher, injected } = boot({ answer: { body: { success: true, data: { banned: true } } } });

        const res = await dispatcher.handleActions(`/${OBJECT}/${BAN_LEAD.name}`, 'POST', { recordId: 'u_target' }, SESSION_CTX());

        expect(statusOf(res), JSON.stringify(res?.response?.body)).toBe(200);
        expect(injected).toHaveLength(1);
        expect(headersOf(injected[0].init).authorization).toBe('Bearer tok_member');
    });

    it('REST: a key-admitted caller of a NON-identity target is still forwarded, the key carried across', async () => {
        const { dispatcher, injected } = boot();

        const res = await dispatcher.handleActions(`/${OBJECT}/${DELETE_LEAD.name}`, 'POST', { recordId: 'lead 7' }, KEY_CTX());

        expect(statusOf(res), JSON.stringify(res?.response?.body)).toBe(200);
        expect(injected).toHaveLength(1);
        expect(injected[0].url).toBe('http://app.example.test/api/v1/data/crm_lead/lead%207');
        expect(headersOf(injected[0].init)['x-api-key']).toBe('osk_member_key');
    });

    it('MCP `run_action`: the key-admitted caller gets the same refusal on the throw, and nothing is forwarded', async () => {
        const h = boot();

        const thrown = await runViaMcp(h, KEY_CTX(), BAN_LEAD.name, { recordId: 'u_target' }).catch((e) => e);

        expect(thrown).toBeInstanceOf(Error);
        expect((thrown as any).status).toBe(401);
        expect((thrown as any).code).toBe(standardErrorCodeForHttpStatus(401));
        expect(String(thrown.message)).toBe(apiActionIdentityRouteKeyRefusal(BAN_LEAD, BAN_LEAD.target));
        expect(h.request).not.toHaveBeenCalled();
    });

    it('MCP `run_action`: a key-admitted caller of a non-identity target is forwarded', async () => {
        const h = boot({ answer: { body: { success: true, data: { recalculated: 1 } } } });

        const result: any = await runViaMcp(h, KEY_CTX(), RECALC_LEAD.name, { recordId: 'u_target' });

        expect(result.ok).toBe(true);
        expect(result.result).toEqual({ recalculated: 1 });
        expect(h.injected[0].url).toBe('http://app.example.test/api/v1/apps/showcase/recalc');
    });
});

// [#28178] An agent connected to MCP over OAuth holds an access token that the
// platform honours on the MCP endpoint ONLY (the dispatcher's
// `acceptOAuthAccessToken`). An api action's forward carries the caller's own
// credentials, so that token reached every other target as nobody and the
// agent got the target's anonymous 401. Ruled B (fable 总监决裁 5, Elon
// 2026-10-31): refuse by name before the forward, from ONE table of credential
// kind × target door that `run_action`, the REST door and `list_actions` all
// read — and `list_actions` MARKS such an action instead of hiding it. The
// table states what each door accepts; it widens none (a server-built forward
// credential is #28367, a separate decision).
describe('[#28178] the credential × target-door table: an OAuth caller with no agent to carry is refused by name, and the listing marks it', () => {
    /**
     * An OAuth caller whose envelope carries scopes but that the MCP door did
     * not resolve to an agent principal (no `principalKind: 'agent'`, no
     * client). [ADR-0090 D10 rule 5, #28367] There is no agent for a forward
     * credential to carry, so the #28178 refusal still answers it; the agent
     * principal's flipped cells are pinned in the describe below.
     */
    const OAUTH_CTX = (): HttpProtocolContext => {
        const ctx: any = CTX({ authorization: 'Bearer oat_agent_token' });
        delete ctx.request.headers.cookie;
        ctx.admission = { credential: 'session', authGate: undefined };
        ctx.executionContext = { ...ctx.executionContext, oauthScopes: ['actions:execute', 'data:read'] };
        return ctx as HttpProtocolContext;
    };
    const KEY_CTX = (): HttpProtocolContext => {
        const ctx: any = CTX({ 'x-api-key': 'osk_member_key' });
        delete ctx.request.headers.authorization;
        delete ctx.request.headers.cookie;
        ctx.admission = { credential: 'api_key', authGate: undefined };
        return ctx as HttpProtocolContext;
    };
    const SESSION_CTX = (): HttpProtocolContext =>
        ({ ...CTX(), admission: { credential: 'session', authGate: undefined } } as unknown as HttpProtocolContext);
    const runViaMcp = async (h: ReturnType<typeof boot>, ctx: HttpProtocolContext, name: string, input: any = {}) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, ctx as any, name, input, {
            driver: h.ql,
            ec: (ctx as any).executionContext,
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        });
    };
    const listFor = async (h: ReturnType<typeof boot>, ctx: HttpProtocolContext): Promise<any[]> =>
        (h.dispatcher as any).buildMcpBridge(ctx).listActions();

    it('the table, cell by cell: identity takes a session only, the MCP endpoint all three, every other door a session or a key', () => {
        const api = (target: string) => ({ name: 'probe', type: 'api', target });
        const cell = (ctx: HttpProtocolContext, target: string) => apiForwardCredentialRefusal(ctx, api(target)) === null ? 'ok' : 'refused';
        const doors = {
            identity: '/api/v1/auth/admin/ban-user',
            mcp: '/api/v1/mcp',
            platform: '/api/v1/data/crm_lead/{id}',
        };
        const table = Object.fromEntries(
            (Object.entries({ session: SESSION_CTX, api_key: KEY_CTX, oauth: OAUTH_CTX }) as Array<[string, () => HttpProtocolContext]>)
                .map(([kind, ctx]) => [kind, Object.fromEntries(Object.entries(doors).map(([door, t]) => [door, cell(ctx(), t)]))]),
        );
        expect(table).toEqual({
            session: { identity: 'ok', mcp: 'ok', platform: 'ok' },
            api_key: { identity: 'refused', mcp: 'ok', platform: 'ok' },
            oauth: { identity: 'refused', mcp: 'ok', platform: 'refused' },
        });
        // Every refusal is the target's own 401 with the standard code.
        expect(apiForwardCredentialRefusal(OAUTH_CTX(), api(doors.platform))).toMatchObject({
            status: 401, code: standardErrorCodeForHttpStatus(401),
        });
        // Not an api action, an off-origin target, or a caller the door recorded nothing for: no refusal from the table.
        expect(apiForwardCredentialRefusal(OAUTH_CTX(), { name: 'x', type: 'script', target: doors.platform })).toBeNull();
        expect(apiForwardCredentialRefusal(OAUTH_CTX(), api('https://example.invalid/ping'))).toBeNull();
        expect(apiForwardCredentialRefusal(CTX(), api(doors.identity))).toBeNull();
    });

    it('MCP `run_action`: an OAuth agent running a data-door-style action gets the named 401, and nothing is forwarded', async () => {
        const h = boot();

        const thrown = await runViaMcp(h, OAUTH_CTX(), RECALC_LEAD.name, { recordId: 'u_target' }).catch((e) => e);

        expect(thrown).toBeInstanceOf(Error);
        expect((thrown as any).status).toBe(401);
        expect((thrown as any).code).toBe(standardErrorCodeForHttpStatus(401));
        expect(String(thrown.message)).toBe(apiActionOAuthForwardRefusal(RECALC_LEAD, RECALC_LEAD.target, 'platform'));
        expect(String(thrown.message)).toMatch(/OAuth access token, which is honoured on the MCP endpoint only.*Connect with an API key/);
        expect(h.request).not.toHaveBeenCalled();
    });

    it('MCP `run_action`: an OAuth agent running an identity-route action gets the identity sentence, and nothing is forwarded', async () => {
        const h = boot();

        const thrown = await runViaMcp(h, OAUTH_CTX(), BAN_LEAD.name, { recordId: 'u_target' }).catch((e) => e);

        expect((thrown as any).status).toBe(401);
        expect(String(thrown.message)).toBe(apiActionOAuthForwardRefusal(BAN_LEAD, BAN_LEAD.target, 'identity'));
        expect(String(thrown.message)).not.toMatch(/API key to run it/);
        expect(h.request).not.toHaveBeenCalled();
    });

    it('REST door: the shared forward refuses the same OAuth caller the same way (it never reaches the target)', async () => {
        const { dispatcher, request } = boot();

        const res = await dispatcher.handleActions(`/${OBJECT}/${RECALC_LEAD.name}`, 'POST', { recordId: 'u_target' }, OAUTH_CTX());

        expect(statusOf(res)).toBe(401);
        expect(codeOf(res)).toBe(standardErrorCodeForHttpStatus(401));
        expect(messageOf(res)).toBe(apiActionOAuthForwardRefusal(RECALC_LEAD, RECALC_LEAD.target, 'platform'));
        expect(request).not.toHaveBeenCalled();
    });

    it('unchanged lanes: a session caller and an API-key caller of the same data-door-style action are forwarded', async () => {
        for (const ctx of [SESSION_CTX(), KEY_CTX()]) {
            const h = boot({ answer: { body: { success: true, data: { recalculated: 1 } } } });
            const result: any = await runViaMcp(h, ctx, RECALC_LEAD.name, { recordId: 'u_target' });
            expect(result.ok).toBe(true);
            expect(h.injected).toHaveLength(1);
        }
    });

    it('`list_actions` LISTS the OAuth agent\'s api actions and marks each with the refusal `run_action` answers', async () => {
        const h = boot();

        const listed = await listFor(h, OAUTH_CTX());
        const byName = Object.fromEntries(listed.map((a) => [a.name, a]));

        expect(byName[RECALC_LEAD.name]?.unavailable).toEqual({
            code: standardErrorCodeForHttpStatus(401),
            reason: apiActionOAuthForwardRefusal(RECALC_LEAD, RECALC_LEAD.target, 'platform'),
        });
        expect(byName[BAN_LEAD.name]?.unavailable).toEqual({
            code: standardErrorCodeForHttpStatus(401),
            reason: apiActionOAuthForwardRefusal(BAN_LEAD, BAN_LEAD.target, 'identity'),
        });
        // The mark and the run door read the same table: the throw carries the listed reason.
        const thrown = await runViaMcp(h, OAUTH_CTX(), RECALC_LEAD.name, { recordId: 'u_target' }).catch((e) => e);
        expect(String(thrown.message)).toBe(byName[RECALC_LEAD.name].unavailable.reason);
    });

    it('`list_actions` for a session caller marks nothing; for an API-key caller it marks the identity-route action only', async () => {
        const h = boot();

        const session = await listFor(h, SESSION_CTX());
        expect(session.map((a) => a.name)).toEqual(expect.arrayContaining([BAN_LEAD.name, RECALC_LEAD.name]));
        expect(session.filter((a) => a.unavailable)).toEqual([]);

        const keyed = Object.fromEntries((await listFor(h, KEY_CTX())).map((a) => [a.name, a]));
        expect(keyed[BAN_LEAD.name]?.unavailable).toEqual({
            code: standardErrorCodeForHttpStatus(401),
            reason: apiActionIdentityRouteKeyRefusal(BAN_LEAD, BAN_LEAD.target),
        });
        expect(keyed[RECALC_LEAD.name]).toBeDefined();
        expect(keyed[RECALC_LEAD.name].unavailable).toBeUndefined();
    });
});

// [#28943] The 18.3.0 RC's one FAIL: `list_actions` offered `revoke_api_key`
// to an API-key caller as runnable, because the table above only asks whether
// the target's DOOR reads the credential, and the data door reads an API key.
// The `sys_api_key` row's per-object gate then refuses every write from a
// key-admitted principal (`@objectstack/core` `apiKeyManagementCredentialRefusal`,
// the signed-in-session rule `/keys` also keeps), so `run_action` answered
// `403 PERMISSION_DENIED`. The marker now reads that rule itself: the listing
// carries the rule's own code and sentence, the run doors answer that refusal
// before forwarding, and the session caller's listing and run are unchanged.
describe('[#28943] an API-key caller is never offered a `sys_api_key` write as runnable: the mark is the guard\'s own refusal', () => {
    /** `@objectstack/platform-objects` `sys_api_key`'s Revoke, as declared. */
    const REVOKE_API_KEY = {
        name: 'revoke_api_key', label: 'Revoke API Key', objectName: 'sys_api_key', type: 'api', method: 'PATCH',
        target: '/api/v1/data/sys_api_key/{id}', bodyExtra: { revoked: true },
        ai: { exposed: true, description: 'Revoke an API key.', requiresConfirmation: true },
    };
    const API_KEY_OBJECT = { name: 'sys_api_key', actions: [REVOKE_API_KEY] };
    /** The same shape on an object no per-object rule guards: the control. */
    const CLOSE_CASE = {
        name: 'close_case', label: 'Close Case', objectName: 'crm_case', type: 'api', method: 'PATCH',
        target: '/api/v1/data/crm_case/{id}', bodyExtra: { status: 'closed' },
        ai: { exposed: true, description: 'Close the case.' },
    };
    const CASE_OBJECT = { name: 'crm_case', actions: [CLOSE_CASE] };
    const bootWithKeys = (opts: Parameters<typeof boot>[0] = {}) => boot({ ...opts, extraObjects: [API_KEY_OBJECT, CASE_OBJECT] });
    /**
     * [#33690] The same forward with no confirmation declared: the MCP door
     * hands a declared-gated action to the person before anything is forwarded,
     * so the forward's own guard is reached at MCP only on this twin.
     */
    const UNGATED_API_KEY_OBJECT = {
        name: 'sys_api_key', actions: [{ ...REVOKE_API_KEY, ai: { ...REVOKE_API_KEY.ai, requiresConfirmation: false } }],
    };
    const bootUngatedKeys = (opts: Parameters<typeof boot>[0] = {}) => boot({ ...opts, extraObjects: [UNGATED_API_KEY_OBJECT, CASE_OBJECT] });

    const KEY_CTX = (): HttpProtocolContext => {
        const ctx: any = CTX({ 'x-api-key': 'osk_member_key' });
        delete ctx.request.headers.authorization;
        delete ctx.request.headers.cookie;
        ctx.admission = { credential: 'api_key', authGate: undefined };
        return ctx as HttpProtocolContext;
    };
    const SESSION_CTX = (): HttpProtocolContext =>
        ({ ...CTX(), admission: { credential: 'session', authGate: undefined } } as unknown as HttpProtocolContext);
    const runViaMcp = async (h: ReturnType<typeof boot>, ctx: HttpProtocolContext, objectName: string, name: string, recordId: string) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, ctx as any, name, { objectName, recordId, confirm: true }, {
            driver: h.ql,
            ec: { userId: 'u_member', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        });
    };
    const listFor = async (h: ReturnType<typeof boot>, ctx: HttpProtocolContext): Promise<Record<string, any>> =>
        Object.fromEntries(((await (h.dispatcher as any).buildMcpBridge(ctx).listActions()) as any[]).map((a) => [a.name, a]));

    /** What the guard itself answers for this request: the one source of the code and the sentence. */
    const GUARD = apiKeyManagementCredentialRefusal({ object: 'sys_api_key', operation: 'update', credential: 'api_key' })!;

    it('`list_actions` under an API key marks `revoke_api_key` with the guard\'s own code and sentence', async () => {
        const listed = await listFor(bootWithKeys(), KEY_CTX());

        expect(listed[REVOKE_API_KEY.name]).toBeDefined();
        expect(listed[REVOKE_API_KEY.name].unavailable).toEqual({ code: GUARD.code, reason: GUARD.message });
        expect(listed[REVOKE_API_KEY.name].unavailable).toEqual({
            code: 'PERMISSION_DENIED', reason: API_KEY_MANAGEMENT_SESSION_REQUIRED_MESSAGE,
        });
    });

    it('MCP `run_action` and the REST action door under an API key answer that same refusal, and nothing is forwarded', async () => {
        const h = bootWithKeys();
        const listed = await listFor(h, KEY_CTX());

        // [#33690] Declared-gated: held for the person before the forward, so no guard is reached.
        const held = await runViaMcp(h, KEY_CTX(), 'sys_api_key', REVOKE_API_KEY.name, 'key_1').catch((e) => e);
        expect(held).toMatchObject({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428, details: { reason: 'no_confirmation_service' } });

        const ungated = bootUngatedKeys();
        const thrown = await runViaMcp(ungated, KEY_CTX(), 'sys_api_key', REVOKE_API_KEY.name, 'key_1').catch((e) => e);
        expect(thrown).toBeInstanceOf(Error);
        expect((thrown as any).status).toBe(403);
        expect((thrown as any).code).toBe(listed[REVOKE_API_KEY.name].unavailable.code);
        expect(String(thrown.message)).toBe(listed[REVOKE_API_KEY.name].unavailable.reason);
        expect(ungated.request).not.toHaveBeenCalled();

        const res = await h.dispatcher.handleActions(`/sys_api_key/${REVOKE_API_KEY.name}`, 'POST', { recordId: 'key_1' }, KEY_CTX());
        expect(statusOf(res)).toBe(403);
        expect(codeOf(res)).toBe('PERMISSION_DENIED');
        expect(messageOf(res)).toBe(API_KEY_MANAGEMENT_SESSION_REQUIRED_MESSAGE);

        expect(h.request).not.toHaveBeenCalled();
    });

    it('control: under a signed-in session `revoke_api_key` is listed with no mark, and `run_action` revokes', async () => {
        const h = bootWithKeys({ answer: { body: { success: true, data: { id: 'key_1', revoked: true } } } });

        const listed = await listFor(h, SESSION_CTX());
        expect(listed[REVOKE_API_KEY.name]).toBeDefined();
        expect(listed[REVOKE_API_KEY.name].unavailable).toBeUndefined();

        // [#33690] Declared-gated: the caller's `confirm: true` does not run it at MCP.
        const held = await runViaMcp(h, SESSION_CTX(), 'sys_api_key', REVOKE_API_KEY.name, 'key_1').catch((e) => e);
        expect(held).toMatchObject({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428, details: { reason: 'no_confirmation_service' } });
        expect(h.injected).toHaveLength(0);

        const u = bootUngatedKeys({ answer: { body: { success: true, data: { id: 'key_1', revoked: true } } } });
        const result: any = await runViaMcp(u, SESSION_CTX(), 'sys_api_key', REVOKE_API_KEY.name, 'key_1');
        expect(result.ok).toBe(true);
        expect(u.injected).toHaveLength(1);
        expect(u.injected[0].url).toBe('http://app.example.test/api/v1/data/sys_api_key/key_1');
        expect(u.injected[0].init.method).toBe('PATCH');
        expect(JSON.parse(String(u.injected[0].init.body))).toMatchObject({ revoked: true });
    });

    it('control: the same data-door write on an object no rule guards stays runnable under an API key', async () => {
        const h = bootWithKeys({ answer: { body: { success: true, data: { id: 'key_1', status: 'closed' } } } });

        const listed = await listFor(h, KEY_CTX());
        expect(listed[CLOSE_CASE.name]).toBeDefined();
        expect(listed[CLOSE_CASE.name].unavailable).toBeUndefined();

        const result: any = await runViaMcp(h, KEY_CTX(), 'crm_case', CLOSE_CASE.name, 'key_1');
        expect(result.ok).toBe(true);
        expect(h.injected[0].url).toBe('http://app.example.test/api/v1/data/crm_case/key_1');
        expect(headersOf(h.injected[0].init)['x-api-key']).toBe('osk_member_key');
    });

    it('the reading, request by request: every `sys_api_key` write the guard refuses is refused, its reads are not, and only for a key', () => {
        const api = (method: string, target: string) => ({ name: 'probe', type: 'api', method, target });
        const refused = (ctx: HttpProtocolContext, method: string, target: string) => {
            const r = apiForwardCredentialRefusal(ctx, api(method, target));
            if (r === null) return 'ok';
            expect(r).toEqual({ status: 403, code: GUARD.code, message: GUARD.message });
            return 'refused';
        };
        const requests: Array<[string, string]> = [
            ['POST', '/api/v1/data/sys_api_key'],
            ['PATCH', '/api/v1/data/sys_api_key/{id}'],
            ['PUT', '/api/v1/data/sys_api_key/k1'],
            ['DELETE', '/api/v1/data/sys_api_key/k1'],
            ['POST', '/api/v1/data/sys_api_key/batch'],
            ['POST', '/api/v1/data/sys_api_key/k1/clone'],
            ['PATCH', '/api/v1/environments/env_1/data/sys_api_key/k1?x=1'],
            ['GET', '/api/v1/data/sys_api_key'],
            ['GET', '/api/v1/data/sys_api_key/k1'],
            ['POST', '/api/v1/data/sys_api_key/query'],
            ['POST', '/api/v1/data/sys_api_key/k1/page'],
            ['PATCH', '/api/v1/data/sys_api_key_audit/k1'],
        ];
        const verdicts = (ctx: () => HttpProtocolContext) => requests.map(([m, t]) => `${m} ${t} ${refused(ctx(), m, t)}`);
        expect(verdicts(KEY_CTX)).toEqual([
            'POST /api/v1/data/sys_api_key refused',
            'PATCH /api/v1/data/sys_api_key/{id} refused',
            'PUT /api/v1/data/sys_api_key/k1 refused',
            'DELETE /api/v1/data/sys_api_key/k1 refused',
            'POST /api/v1/data/sys_api_key/batch refused',
            'POST /api/v1/data/sys_api_key/k1/clone refused',
            'PATCH /api/v1/environments/env_1/data/sys_api_key/k1?x=1 refused',
            'GET /api/v1/data/sys_api_key ok',
            'GET /api/v1/data/sys_api_key/k1 ok',
            'POST /api/v1/data/sys_api_key/query ok',
            'POST /api/v1/data/sys_api_key/k1/page ok',
            'PATCH /api/v1/data/sys_api_key_audit/k1 ok',
        ]);
        // A session caller, and a caller whose door recorded no credential, keep today's answer everywhere.
        for (const ctx of [SESSION_CTX, CTX]) expect(verdicts(ctx).filter((v) => v.endsWith('refused'))).toEqual([]);
    });
});

describe('[ADR-0090 D10 rule 5, #28367] the two flipped cells: an OAuth agent is forwarded with a forward credential, under the scope-family rule', () => {
    /** The agent principal the MCP door assembles from a verified OAuth access token. */
    const AGENT_CTX = (scopes: string[] = ['actions:execute', 'data:read', 'data:write'], over: Record<string, unknown> = {}): HttpProtocolContext => {
        const ctx: any = CTX({ authorization: 'Bearer oat_agent_token', cookie: 'better-auth.session_token=ambient' });
        ctx.admission = { credential: 'session', authGate: undefined };
        ctx.executionContext = {
            ...ctx.executionContext,
            principalKind: 'agent',
            onBehalfOf: { userId: 'u_member', principalKind: 'human' },
            performedBy: { clientId: 'client_agent' },
            oauthScopes: scopes,
            ...over,
        };
        return ctx as HttpProtocolContext;
    };
    const KEY_CTX = (): HttpProtocolContext => {
        const ctx: any = CTX({ 'x-api-key': 'osk_member_key' });
        delete ctx.request.headers.authorization;
        delete ctx.request.headers.cookie;
        ctx.admission = { credential: 'api_key', authGate: undefined };
        return ctx as HttpProtocolContext;
    };
    const SESSION_CTX = (): HttpProtocolContext =>
        ({ ...CTX(), admission: { credential: 'session', authGate: undefined } } as unknown as HttpProtocolContext);
    const deps = (h: ReturnType<typeof boot>, request = h.request): any => ({
        resolveService: async (_ctx: unknown, service: string) =>
            service === 'metadata' ? h.metadata
            : service === 'automation' ? null
            : service === 'http.server' ? { getRawApp: () => ({ request }) }
            : h.ql,
        getObjectQL: async () => h.ql,
    });
    const runViaMcp = async (h: ReturnType<typeof boot>, ctx: HttpProtocolContext, name: string, input: any = {}, request = h.request) =>
        invokeBusinessAction(deps(h, request), ctx as any, name, input, {
            driver: h.ql,
            ec: (ctx as any).executionContext,
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        });
    const listFor = async (h: ReturnType<typeof boot>, ctx: HttpProtocolContext): Promise<any[]> =>
        (h.dispatcher as any).buildMcpBridge(ctx).listActions();
    const api = (target: string, method?: string) => ({ name: 'probe', type: 'api', target, ...(method ? { method } : {}) });
    const doors = { identity: '/api/v1/auth/admin/ban-user', mcp: '/api/v1/mcp', platform: '/api/v1/data/crm_lead/{id}' };

    it('the table, cell by cell: exactly oauth × identity and oauth × platform flip; api_key × identity keeps refusing by name', () => {
        const cell = (ctx: HttpProtocolContext, target: string) => apiForwardCredentialRefusal(ctx, api(target)) === null ? 'ok' : 'refused';
        const table = Object.fromEntries(
            (Object.entries({ session: SESSION_CTX, api_key: KEY_CTX, oauth: () => AGENT_CTX() }) as Array<[string, () => HttpProtocolContext]>)
                .map(([kind, ctx]) => [kind, Object.fromEntries(Object.entries(doors).map(([door, t]) => [door, cell(ctx(), t)]))]),
        );
        expect(table).toEqual({
            session: { identity: 'ok', mcp: 'ok', platform: 'ok' },
            api_key: { identity: 'refused', mcp: 'ok', platform: 'ok' },
            oauth: { identity: 'ok', mcp: 'ok', platform: 'ok' },
        });
        expect(apiForwardCredentialRefusal(KEY_CTX(), api(doors.identity))).toMatchObject({
            status: 401, message: apiActionIdentityRouteKeyRefusal(api(doors.identity), doors.identity),
        });
    });

    it('an OAuth caller the door did not resolve to an agent (no client named) has no agent to carry: still refused by name', () => {
        const noClient = AGENT_CTX(undefined, { performedBy: undefined });
        expect(apiForwardAgentOf(noClient)).toBeUndefined();
        expect(apiForwardCredentialRefusal(noClient, api(doors.identity))).toMatchObject({
            status: 401, message: apiActionOAuthForwardRefusal(api(doors.identity), doors.identity, 'identity'),
        });
        const notAgent = AGENT_CTX(undefined, { principalKind: 'human' });
        expect(apiForwardCredentialRefusal(notAgent, api(doors.platform))?.status).toBe(401);
    });

    it('the scope-family rule: actions:execute always; a safe method needs a data scope; any other method needs data:write', () => {
        const readOnly = AGENT_CTX(['actions:execute', 'data:read']);
        // A read-consented agent reads through an action and never changes state through one, at either door.
        expect(apiForwardCredentialRefusal(readOnly, api(doors.platform, 'GET'))).toBeNull();
        expect(apiForwardCredentialRefusal(readOnly, api('/api/v1/auth/get-session', 'GET'))).toBeNull();
        for (const [target, method] of [[doors.identity, 'POST'], [doors.platform, 'PATCH'], [doors.platform, 'DELETE'], ['/api/v1/auth/update-user', undefined]] as const) {
            const refusal = apiForwardCredentialRefusal(readOnly, api(target, method));
            expect(refusal, `${method ?? 'POST'} ${target}`).toMatchObject({ status: 403, code: standardErrorCodeForHttpStatus(403) });
            expect(refusal!.message).toMatch(/may run only with the 'data:write' scope, and this connection was not granted it\. The action was not run\./);
        }
        // No data scope at all: not even a read.
        expect(apiForwardCredentialRefusal(AGENT_CTX(['actions:execute']), api(doors.platform, 'GET'))?.message)
            .toMatch(/only with the 'data:read' scope/);
        // No actions:execute: nothing is minted for any method.
        expect(apiForwardCredentialRefusal(AGENT_CTX(['data:read', 'data:write']), api(doors.platform, 'GET'))?.message)
            .toMatch(/only with the 'actions:execute' scope/);
        // The MCP door is not a flipped cell: the rule does not reach it.
        expect(apiForwardCredentialRefusal(readOnly, api(doors.mcp, 'POST'))).toBeNull();
    });

    it('a state-changing method on the metadata door stays outside the flip, whatever the scopes; a read of it is served', () => {
        const full = AGENT_CTX(['actions:execute', 'data:read', 'data:write', 'metadata:write']);
        for (const target of ['/api/v1/meta/object/crm_lead', '/api/v1/environments/env_1/meta/view/x']) {
            for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
                const refusal = apiForwardCredentialRefusal(full, api(target, method));
                expect(refusal, `${method} ${target}`).toMatchObject({ status: 403 });
                expect(refusal!.message).toMatch(/metadata endpoint .* does not change metadata through an action\. The action was not run\./);
            }
            expect(apiForwardCredentialRefusal(full, api(target, 'GET'))).toBeNull();
        }
        // A data route whose name merely starts with "meta" is not the metadata door.
        expect(apiForwardCredentialRefusal(full, api('/api/v1/metadata-like/x', 'POST'))).toBeNull();
    });

    it('MCP `run_action`: the agent\'s identity-route action is forwarded with a forward credential and none of the caller\'s identity headers', async () => {
        const h = boot();
        let redeemed: unknown;
        let handle = '';
        const request = vi.fn(async (url: string, init: RequestInit) => {
            h.injected.push({ url, init });
            handle = headersOf(init)[FORWARD_CREDENTIAL_HEADER]!;
            // What the target's door does: redeem the presented handle for this request.
            redeemed = redeemForwardCredential(handle, String(init.method), url);
            return new Response(JSON.stringify({ success: true, data: { banned: true } }), {
                status: 200,
                headers: [['content-type', 'application/json'], ['set-auth-token', 'rotated'], ['set-cookie', 'better-auth.session_token=new; HttpOnly']],
            });
        });

        const result: any = await runViaMcp(h, AGENT_CTX(), BAN_LEAD.name, { recordId: 'u_target' }, request);

        expect(result.ok).toBe(true);
        expect(request).toHaveBeenCalledTimes(1);
        const sent = headersOf(h.injected[0]!.init);
        expect(sent.authorization).toBeUndefined();
        expect(sent.cookie).toBeUndefined();
        expect(sent['x-api-key']).toBeUndefined();
        expect(handle).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(handle).not.toContain('oat_agent_token');
        expect(redeemed).toEqual({ userId: 'u_member', clientId: 'client_agent', scopes: ['actions:execute', 'data:read', 'data:write'], organizationId: 'org_1' });
        // Revoked once the forward answered; and nothing the target minted, nor the handle, comes back.
        expect(redeemForwardCredential(handle, 'POST', h.injected[0]!.url)).toBeUndefined();
        const answer = JSON.stringify(result);
        expect(answer).not.toContain(handle);
        expect(answer).not.toContain('rotated');
        expect(answer).not.toContain('session_token=new');
    });

    it('REST door: the agent\'s platform action is forwarded with a forward credential, and the answer relays no credential header', async () => {
        const h = boot({ answer: { body: { success: true, data: { recalculated: 1 } }, headers: [['set-auth-token', 'rotated'], ['set-cookie', 'a=b']] } });

        const res: any = await h.dispatcher.handleActions(`/${OBJECT}/${RECALC_LEAD.name}`, 'POST', { recordId: 'u_target' }, AGENT_CTX());

        expect(statusOf(res)).toBe(200);
        expect(h.injected).toHaveLength(1);
        const sent = headersOf(h.injected[0]!.init);
        expect(sent[FORWARD_CREDENTIAL_HEADER]).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(sent.authorization).toBeUndefined();
        expect(sent.cookie).toBeUndefined();
        const relayed = JSON.stringify(res?.response?.headers ?? {});
        expect(relayed).not.toMatch(/set-auth-token|set-cookie|rotated/i);
    });

    it('a refused agent run mints nothing: the read-only agent\'s state-changing action is refused 403 by name and the target is never called', async () => {
        const h = boot();

        const thrown = await runViaMcp(h, AGENT_CTX(['actions:execute', 'data:read']), BAN_LEAD.name, { recordId: 'u_target' }).catch((e) => e);

        expect((thrown as any).status).toBe(403);
        expect((thrown as any).code).toBe(standardErrorCodeForHttpStatus(403));
        expect(String(thrown.message)).toMatch(/^Action 'ban_lead' sends a POST request to '\/api\/v1\/auth\/admin\/ban-user', which an AI agent may run only with the 'data:write' scope/);
        expect(h.request).not.toHaveBeenCalled();
    });

    it('`list_actions` marks from the same predicate: the read-only agent sees its state-changing actions marked 403, a full agent sees none marked', async () => {
        const h = boot();

        const readOnly = Object.fromEntries((await listFor(h, AGENT_CTX(['actions:execute', 'data:read']))).map((a) => [a.name, a]));
        expect(readOnly[BAN_LEAD.name]?.unavailable).toMatchObject({ code: standardErrorCodeForHttpStatus(403) });
        expect(readOnly[BAN_LEAD.name].unavailable.reason).toMatch(/only with the 'data:write' scope/);
        const thrown = await runViaMcp(h, AGENT_CTX(['actions:execute', 'data:read']), BAN_LEAD.name, { recordId: 'u_target' }).catch((e) => e);
        expect(String(thrown.message)).toBe(readOnly[BAN_LEAD.name].unavailable.reason);

        const full = await listFor(h, AGENT_CTX());
        expect(full.filter((a) => a.unavailable && [BAN_LEAD.name, RECALC_LEAD.name].includes(a.name))).toEqual([]);
    });

    it('a session caller is forwarded exactly as before: its own credentials, no forward credential', async () => {
        const h = boot();
        const result: any = await runViaMcp(h, SESSION_CTX(), BAN_LEAD.name, { recordId: 'u_target' });
        expect(result.ok).toBe(true);
        const sent = headersOf(h.injected[0]!.init);
        expect(sent.authorization).toBe('Bearer tok_member');
        expect(sent[FORWARD_CREDENTIAL_HEADER]).toBeUndefined();
    });
});

// [#28657] A same-origin api action's target authorizes the caller itself
// (ADR-0066 D4), so a subject row the caller's own scope did not deliver no
// longer answers the door's own 404 ahead of the forward: the door forwards
// and answers what the target answers. The real-stack half — a non-admin
// pending approver's decision from the request page, on the real approvals
// routes — is `packages/verify/src/action-door-api-forward-denied-subject.test.ts`.
// The branches that keep the 404 on a denied load (flow, script/body, and the
// declarative update) stay pinned in `../action-door-record-load-denied.test.ts`
// and `../http-dispatcher.actions-type-dispatch.test.ts`.
describe('[#28657] a denied subject load forwards an api action whose request needs nothing from the row', () => {
    /** An id the fake data layer delivers no row for: the caller-scope load is denied. */
    const HIDDEN = 'areq_hidden';
    const runViaMcp = async (h: ReturnType<typeof boot>, name: string, input: any = {}) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, CTX() as any, name, input, {
            driver: h.ql,
            ec: { userId: 'u_agent', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            // The caller's scope delivers nothing for HIDDEN: the data layer's 404.
            callData: async (_a: string, p: any) => {
                if (p?.id === HIDDEN) throw Object.assign(new Error('not found'), { status: 404, code: 'RECORD_NOT_FOUND' });
                return { object: p?.object, id: p?.id, record: { id: p?.id, email: 'target@example.test' } };
            },
        });
    };

    it('REST: the approve shape on a row the caller cannot read is forwarded, and the target\'s 200 is the answer', async () => {
        const { dispatcher, injected } = boot({ answer: { body: { success: true, data: { request: { id: HIDDEN } } } } });

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: HIDDEN, params: { comment: 'ok' } }, CTX(),
        );

        expect(statusOf(res), JSON.stringify(res?.response?.body)).toBe(200);
        expect(injected).toHaveLength(1);
        expect(injected[0].url).toBe(`http://app.example.test/api/v1/approvals/requests/${HIDDEN}/approve`);
        expect(JSON.parse(String(injected[0].init.body))).toEqual({ comment: 'ok' });
        expect(headersOf(injected[0].init).authorization).toBe('Bearer tok_member');
        expect(res?.response?.body?.data).toEqual({ request: { id: HIDDEN } });
    });

    it('REST: the target\'s refusal is the answer — its status, its code, and its `{ code, error }` sentence', async () => {
        // The approvals decision routes answer `{ code, error: '<sentence>' }`.
        const sentence = "actor 'u_member' is not a pending approver";
        const { dispatcher, injected } = boot({ answer: { status: 403, body: { code: 'FORBIDDEN', error: sentence } } });

        const res = await dispatcher.handleActions(`/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: HIDDEN }, CTX());

        expect(injected).toHaveLength(1);
        expect(statusOf(res)).toBe(403);
        expect(codeOf(res)).toBe('FORBIDDEN');
        expect(messageOf(res)).toBe(sentence);
    });

    it('REST: a flat `{ code, error, userMessage }` refusal relays its marked `userMessage` beside the code and sentence', async () => {
        // The approvals routes put the service's marked end-user text at the
        // top level of their flat body; the console reads it at `error.userMessage`.
        const sentence = "'u_bob' is already a pending approver";
        const marked = '周静已是该步骤的待审批人，请选择其他人。';
        const { dispatcher } = boot({ answer: { status: 400, body: { code: 'VALIDATION_FAILED', error: sentence, userMessage: marked } } });

        const res = await dispatcher.handleActions(`/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect(messageOf(res)).toBe(sentence);
        expect(res?.response?.body?.error?.userMessage).toBe(marked);

        // Presence is the marking: a blank one is not relayed, and an unmarked flat body keeps its old envelope.
        for (const body of [{ code: 'VALIDATION_FAILED', error: sentence, userMessage: '  ' }, { code: 'VALIDATION_FAILED', error: sentence }]) {
            const bare = boot({ answer: { status: 400, body } });
            const answer = await bare.dispatcher.handleActions(`/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());
            expect(messageOf(answer)).toBe(sentence);
            expect(answer?.response?.body?.error).not.toHaveProperty('userMessage');
        }
    });

    it('REST: a `recordIdParam` read from `id` is seeded from the routed id alone', async () => {
        const { dispatcher, injected } = boot();

        const res = await dispatcher.handleActions(`/${OBJECT}/${RECALC_LEAD.name}`, 'POST', { recordId: HIDDEN }, CTX());

        expect(statusOf(res), JSON.stringify(res?.response?.body)).toBe(200);
        expect(JSON.parse(String(injected[0].init.body))).toEqual({ recordId: HIDDEN });
    });

    it('REST: an api action whose request needs a field OF the row keeps the 404 RECORD_NOT_FOUND, and nothing is forwarded', async () => {
        for (const action of [NOTE_OWNER, FLAG_BY_EMAIL]) {
            const { dispatcher, request } = boot();

            const res = await dispatcher.handleActions(`/${OBJECT}/${action.name}`, 'POST', { recordId: HIDDEN }, CTX());

            expect(statusOf(res), action.name).toBe(404);
            expect(codeOf(res), action.name).toBe('RECORD_NOT_FOUND');
            expect(request, action.name).not.toHaveBeenCalled();
        }
    });

    it('REST, the firing control: the same two actions on a row the caller CAN read are forwarded with the row\'s field', async () => {
        const note = boot();
        expect(statusOf(await note.dispatcher.handleActions(`/${OBJECT}/${NOTE_OWNER.name}`, 'POST', { recordId: 'u_target' }, CTX()))).toBe(200);
        expect(note.injected[0].url).toBe('http://app.example.test/api/v1/data/crm_note/target%40example.test');

        const flag = boot();
        expect(statusOf(await flag.dispatcher.handleActions(`/${OBJECT}/${FLAG_BY_EMAIL.name}`, 'POST', { recordId: 'u_target' }, CTX()))).toBe(200);
        expect(JSON.parse(String(flag.injected[0].init.body))).toEqual({ email: 'target@example.test' });
    });

    it('REST: a target\'s 400 prescription in `{ code, error }` is relayed, not replaced by "its target answered HTTP 400"', async () => {
        const sentence = 'decision output(s) `amount` are required to approve this step';
        const { dispatcher } = boot({ answer: { status: 400, body: { code: 'VALIDATION_FAILED', error: sentence } } });

        const res = await dispatcher.handleActions(`/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: 'u_target' }, CTX());

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect(messageOf(res)).toBe(sentence);
    });

    it('MCP `run_action`: the same approve shape on a row the caller cannot read is forwarded and succeeds', async () => {
        const h = boot({ answer: { body: { success: true, data: { request: { id: HIDDEN } } } } });

        const result: any = await runViaMcp(h, APPROVE_LEAD.name, { recordId: HIDDEN, params: { comment: 'ok' } });

        expect(result.ok).toBe(true);
        expect(result.result).toEqual({ request: { id: HIDDEN } });
        expect(h.injected[0].url).toBe(`http://app.example.test/api/v1/approvals/requests/${HIDDEN}/approve`);
        expect(JSON.parse(String(h.injected[0].init.body))).toEqual({ comment: 'ok' });
    });

    it('MCP `run_action`: a request that needs a field OF the row is thrown the 404 RECORD_NOT_FOUND, and nothing is forwarded', async () => {
        for (const action of [NOTE_OWNER, FLAG_BY_EMAIL]) {
            const h = boot();

            const thrown = await runViaMcp(h, action.name, { recordId: HIDDEN }).catch((e) => e);

            expect((thrown as any).status ?? (thrown as any).statusCode, action.name).toBe(404);
            expect((thrown as any).code, action.name).toBe('RECORD_NOT_FOUND');
            expect(h.request, action.name).not.toHaveBeenCalled();
        }
    });

    it('MCP `run_action`: the target\'s `{ code, error }` sentence rides the throw', async () => {
        const sentence = 'decision output(s) `amount` are required to approve this step';
        const h = boot({ answer: { status: 400, body: { code: 'VALIDATION_FAILED', error: sentence } } });

        const thrown = await runViaMcp(h, APPROVE_LEAD.name, { recordId: HIDDEN }).catch((e) => e);

        expect((thrown as any).status).toBe(400);
        expect((thrown as any).code).toBe('VALIDATION_FAILED');
        expect(String(thrown.message)).toBe(sentence);
    });

    it('the shared helpers: which declarations read the row, and the row a denied load builds from', () => {
        expect(apiActionRequestReadsSubjectRow(APPROVE_LEAD)).toBe(false);
        expect(apiActionRequestReadsSubjectRow(RECALC_LEAD)).toBe(false);
        expect(apiActionRequestReadsSubjectRow(BAN_LEAD)).toBe(false);
        expect(apiActionRequestReadsSubjectRow(DELETE_LEAD)).toBe(false);
        expect(apiActionRequestReadsSubjectRow(NOTE_OWNER)).toBe(true);
        expect(apiActionRequestReadsSubjectRow(FLAG_BY_EMAIL)).toBe(true);
        expect(apiActionRequestReadsSubjectRow({ ...APPROVE_LEAD, target: '/api/v1/x/{id}/{status}' })).toBe(true);

        expect(forwardsOnDeniedSubjectLoad(APPROVE_LEAD)).toBe(true);
        expect(forwardsOnDeniedSubjectLoad(NOTE_OWNER)).toBe(false);
        expect(forwardsOnDeniedSubjectLoad(REMOTE_PING)).toBe(false);
        expect(forwardsOnDeniedSubjectLoad({ name: 'run_it', type: 'flow', target: 'some_flow' })).toBe(false);
        expect(forwardsOnDeniedSubjectLoad({ name: 'go', type: 'script' })).toBe(false);
        // `operation` before `type`: a declarative update is never forwarded.
        expect(forwardsOnDeniedSubjectLoad({ ...APPROVE_LEAD, operation: 'update', patch: { done: true } })).toBe(false);

        // ⛔ Whatever a denied load left behind, the request sees the routed id only.
        const leftover = { record: { id: HIDDEN, email: 'secret@example.test' }, recordLoadDenied: true };
        expect(apiForwardSubjectRecord(HIDDEN, leftover)).toEqual({ id: HIDDEN });
        const delivered = { record: { id: 'u_target', email: 'target@example.test' }, recordLoadDenied: false };
        expect(apiForwardSubjectRecord('u_target', delivered)).toBe(delivered.record);
    });
});

// An api action whose `target` names its record (`{id}`, `${ctx.recordId}`,
// `{field}`) called with no record id, or an empty one, used to be forwarded
// with the token blanked or left as written: the path reached no route and the
// door answered the router's 404 ENDPOINT_NOT_FOUND, telling the caller the
// endpoint does not exist. It is refused 400 VALIDATION_ERROR naming the
// missing input, before any forward. The real-stack half, on the real
// approvals routes, is `packages/verify/src/action-door-api-forward-denied-subject.test.ts`.
describe('an api action whose target names its record, called with no record id, is refused naming `recordId`', () => {
    const runViaMcp = async (h: ReturnType<typeof boot>, name: string, input: any = {}) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, CTX() as any, name, input, {
            driver: h.ql,
            ec: { userId: 'u_agent', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id, email: 'target@example.test' } }),
        });
    };

    it('REST: the approve shape with no `recordId`, or an empty one, answers 400 VALIDATION_ERROR naming it, and nothing is forwarded', async () => {
        for (const body of [{ params: {} }, { recordId: '', params: {} }]) {
            const { dispatcher, request } = boot();

            const res = await dispatcher.handleActions(`/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', body, CTX());

            expect(statusOf(res), JSON.stringify(body)).toBe(400);
            expect(codeOf(res), JSON.stringify(body)).toBe(standardErrorCodeForHttpStatus(400));
            expect(codeOf(res)).toBe('VALIDATION_ERROR');
            expect(messageOf(res)).toContain('`recordId`');
            expect(request, JSON.stringify(body)).not.toHaveBeenCalled();
        }
    });

    it('REST: a `${ctx.recordId}` target and a `{field}` target are refused the same way with no record id', async () => {
        for (const action of [DELETE_LEAD, NOTE_OWNER]) {
            for (const body of [{}, { recordId: '' }]) {
                const { dispatcher, request } = boot();

                const res = await dispatcher.handleActions(`/${OBJECT}/${action.name}`, 'POST', body, CTX());

                expect(statusOf(res), `${action.name} ${JSON.stringify(body)}`).toBe(400);
                expect(codeOf(res)).toBe('VALIDATION_ERROR');
                expect(messageOf(res)).toContain('`recordId`');
                expect(request).not.toHaveBeenCalled();
            }
        }
    });

    it('REST, the controls: a real id is forwarded (200), an unknown id gets the target\'s 404 REQUEST_NOT_FOUND, a tokenless target is forwarded with no id', async () => {
        const real = boot();
        const ok = await real.dispatcher.handleActions(`/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: 'u_target', params: {} }, CTX());
        expect(statusOf(ok), JSON.stringify(ok?.response?.body)).toBe(200);
        expect(real.injected[0].url).toBe('http://app.example.test/api/v1/approvals/requests/u_target/approve');

        const unknown = boot({ answer: { status: 404, body: { code: 'REQUEST_NOT_FOUND', error: "request 'areq_none' not found" } } });
        const missing = await unknown.dispatcher.handleActions(`/${OBJECT}/${APPROVE_LEAD.name}`, 'POST', { recordId: 'areq_none', params: {} }, CTX());
        expect(statusOf(missing)).toBe(404);
        expect(codeOf(missing)).toBe('REQUEST_NOT_FOUND');
        expect(unknown.injected[0].url).toBe('http://app.example.test/api/v1/approvals/requests/areq_none/approve');

        const ping = boot();
        const pinged = await ping.dispatcher.handleActions(`/${OBJECT}/${PING_LOCAL.name}`, 'POST', { params: {} }, CTX());
        expect(statusOf(pinged), JSON.stringify(pinged?.response?.body)).toBe(200);
        expect(ping.injected[0].url).toBe('http://app.example.test/api/v1/apps/showcase/ping');
    });

    it('MCP `run_action`: the approve shape with no `recordId`, or an empty one, is thrown 400 VALIDATION_ERROR naming it, and nothing is forwarded', async () => {
        for (const input of [{ params: {} }, { recordId: '', params: {} }]) {
            const h = boot();

            const thrown = await runViaMcp(h, APPROVE_LEAD.name, input).catch((e) => e);

            expect((thrown as any).status, JSON.stringify(input)).toBe(400);
            expect((thrown as any).code).toBe('VALIDATION_ERROR');
            expect(String((thrown as any).message)).toContain('`recordId`');
            expect(h.request).not.toHaveBeenCalled();
        }
    });

    it('buildApiActionRequest: a row with no value for a `{field}` token is refused naming that field, never blanked', () => {
        const ec = { userId: 'u1', tenantId: 'org_9' };
        for (const record of [{ id: 'r1' }, { id: 'r1', email: null }, { id: 'r1', email: '' }]) {
            const refused = buildApiActionRequest(NOTE_OWNER, { recordId: 'r1', record, params: {}, ec });
            expect((refused as any).status, JSON.stringify(record)).toBe(400);
            expect((refused as any).message).toContain('`email`');
        }
        // No record at all: the caller named none, so the missing input is `recordId`.
        const none = buildApiActionRequest(NOTE_OWNER, { record: {}, params: {}, ec });
        expect((none as any).message).toContain('`recordId`');
        // `{id}` without a row is filled from the routed id, as `recordIdParam` is.
        const rowless = buildApiActionRequest(APPROVE_LEAD, { recordId: 'areq 1', params: {}, ec });
        expect((rowless as any).path).toBe('/api/v1/approvals/requests/areq%201/approve');
    });
});

describe('[#29173] a record-less aggregate api action declaring `recordIdParam` is forwarded, and invents no record', () => {
    const SELECTED = ['u_target', 'lead 7'];
    const runViaMcp = async (h: ReturnType<typeof boot>, name: string, input: any = {}) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, CTX() as any, name, input, {
            driver: h.ql,
            ec: { userId: 'u_agent', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: { id: p?.id } }),
        });
    };

    it('REST: the bulk bar\'s one aggregate request reaches the target with the selection, and no `recordId` key', async () => {
        const { dispatcher, injected } = boot({ extraActions: [RECALC_SELECTION], answer: { body: { success: true, data: { selected: 2, acted: 2 } } } });

        const res = await dispatcher.handleActions(
            `/${OBJECT}/${RECALC_SELECTION.name}`, 'POST', { params: { _selectedIds: SELECTED } }, CTX(),
        );

        expect(statusOf(res), JSON.stringify(res?.response?.body)).toBe(200);
        expect(injected).toHaveLength(1);
        expect(injected[0].url).toBe('http://app.example.test/api/v1/apps/showcase/recalc');
        const body = JSON.parse(String(injected[0].init.body));
        expect(body).toEqual({ _selectedIds: SELECTED });
        expect(body).not.toHaveProperty('recordId');
        expect(res?.response?.body?.data).toEqual({ selected: 2, acted: 2 });
    });

    it('MCP `run_action`: the same record-less run is forwarded, and no `recordId` key is invented', async () => {
        const h = boot({ extraActions: [RECALC_SELECTION] });

        const result: any = await runViaMcp(h, RECALC_SELECTION.name, { params: { _selectedIds: SELECTED } });

        expect(result.ok).toBe(true);
        expect(h.injected).toHaveLength(1);
        const body = JSON.parse(String(h.injected[0].init.body));
        expect(body).toEqual({ _selectedIds: SELECTED });
        expect(body).not.toHaveProperty('recordId');
    });

    it('REST, the per-record control: the same action run on one record still seeds `recordIdParam` from that row', async () => {
        for (const recordId of SELECTED) {
            const { dispatcher, injected } = boot({ extraActions: [RECALC_SELECTION] });

            const res = await dispatcher.handleActions(`/${OBJECT}/${RECALC_SELECTION.name}`, 'POST', { recordId }, CTX());

            expect(statusOf(res), JSON.stringify(res?.response?.body)).toBe(200);
            expect(JSON.parse(String(injected[0].init.body))).toEqual({ recordId });
        }
    });

    it('buildApiActionRequest: the empty subject record of a record-less dispatch is no row; a dispatch naming a record keeps both #8018 refusals', () => {
        const ec = { userId: 'u1', tenantId: 'org_9' };
        for (const record of [{}, null, undefined]) {
            const built = buildApiActionRequest(RECALC_SELECTION, { record, params: { _selectedIds: SELECTED }, ec });
            expect(built, JSON.stringify(record)).toEqual({ method: 'POST', path: '/api/v1/apps/showcase/recalc', body: { _selectedIds: SELECTED } });
        }
        // An empty id is no id, as the path half reads it.
        expect((buildApiActionRequest(RECALC_SELECTION, { recordId: '', record: {}, params: {}, ec }) as any).body).toEqual({});

        const byToken = { ...RECALC_SELECTION, recordIdParam: 'token', recordIdField: 'token' };
        const absent = buildApiActionRequest(byToken, { recordId: 's1', record: { id: 's1' }, params: {}, ec });
        expect((absent as any).status).toBe(400);
        expect(absent).not.toHaveProperty('path');
        expect((absent as any).message).toContain('"token"');
        const nulled = buildApiActionRequest(byToken, { recordId: 's1', record: { id: 's1', token: null }, params: {}, ec });
        expect((nulled as any).status).toBe(400);
        expect(nulled).not.toHaveProperty('path');
        expect((nulled as any).message).toContain('"token"');
    });
});

// [#29881] The showcase's "Recalculate Estimate" shape: an api action declared
// `execution: 'perRecord'` whose `target` carries no record token. Called with
// no record id it used to be forwarded with none, and the flow endpoint behind
// it answered `400 FLOW_FAILED` naming its internal node (`load_task`); with an
// unknown id it was forwarded too, and answered the same code wrapping "Record
// … not found". The declaration says the action runs on one record, so the
// door refuses both before any forward: `400 VALIDATION_ERROR` naming
// `recordId`, and the door's own `404 RECORD_NOT_FOUND`. The real-stack half,
// on the stock showcase, is `packages/qa/dogfood/test/api-action-door-forward.dogfood.test.ts`.
describe('[#29881] a per-record api action is refused at the door with no record id, and 404s an id its caller cannot resolve', () => {
    const RECALC_ONE = {
        name: 'recalc_one', label: 'Recalculate Estimate', objectName: OBJECT, type: 'api',
        execution: 'perRecord', target: '/api/v1/apps/showcase/recalc', recordIdParam: 'recordId',
        ai: { exposed: true, description: 'Recalculate one lead.' },
    };
    const UNKNOWN = 'lead_none';
    const runViaMcp = async (h: ReturnType<typeof boot>, name: string, input: any = {}) => {
        const deps: any = {
            resolveService: async (_ctx: unknown, service: string) =>
                service === 'metadata' ? h.metadata
                : service === 'automation' ? null
                : service === 'http.server' ? { getRawApp: () => ({ request: h.request }) }
                : h.ql,
            getObjectQL: async () => h.ql,
        };
        return invokeBusinessAction(deps, CTX() as any, name, input, {
            driver: h.ql,
            ec: { userId: 'u_agent', tenantId: 'org_1', systemPermissions: [] },
            getMeta: () => h.metadata,
            // The caller's scope resolves `u_target` only.
            callData: async (_a: string, p: any) => ({ object: p?.object, id: p?.id, record: p?.id === 'u_target' ? { id: p.id } : undefined }),
        });
    };

    it('REST: no `recordId`, or an empty one, answers 400 VALIDATION_ERROR naming it, and nothing is forwarded', async () => {
        for (const body of [{}, { params: {} }, { recordId: '', params: {} }]) {
            const { dispatcher, request } = boot({ extraActions: [RECALC_ONE] });

            const res = await dispatcher.handleActions(`/${OBJECT}/${RECALC_ONE.name}`, 'POST', body, CTX());

            expect(statusOf(res), JSON.stringify(body)).toBe(400);
            expect(codeOf(res), JSON.stringify(body)).toBe('VALIDATION_ERROR');
            expect(messageOf(res)).toContain('`recordId`');
            expect(messageOf(res)).toContain("`execution: 'perRecord'`");
            expect(request, JSON.stringify(body)).not.toHaveBeenCalled();
        }
    });

    it('REST: an id the caller\'s scope does not resolve answers the door\'s 404 RECORD_NOT_FOUND, and nothing is forwarded', async () => {
        const { dispatcher, request } = boot({ extraActions: [RECALC_ONE] });

        const res = await dispatcher.handleActions(`/${OBJECT}/${RECALC_ONE.name}`, 'POST', { recordId: UNKNOWN }, CTX());

        expect(statusOf(res)).toBe(404);
        expect(codeOf(res)).toBe('RECORD_NOT_FOUND');
        expect(request).not.toHaveBeenCalled();
    });

    it('REST, the controls: a real id is forwarded with it; the aggregate twin with no id is forwarded as before (#29173)', async () => {
        const real = boot({ extraActions: [RECALC_ONE] });
        const ok = await real.dispatcher.handleActions(`/${OBJECT}/${RECALC_ONE.name}`, 'POST', { recordId: 'u_target' }, CTX());
        expect(statusOf(ok), JSON.stringify(ok?.response?.body)).toBe(200);
        expect(JSON.parse(String(real.injected[0].init.body))).toEqual({ recordId: 'u_target' });

        const bulk = boot({ extraActions: [RECALC_SELECTION] });
        const ran = await bulk.dispatcher.handleActions(`/${OBJECT}/${RECALC_SELECTION.name}`, 'POST', {}, CTX());
        expect(statusOf(ran), JSON.stringify(ran?.response?.body)).toBe(200);
        expect(bulk.injected).toHaveLength(1);
    });

    it('MCP `run_action`: the same two refusals are thrown, and nothing is forwarded', async () => {
        for (const input of [{}, { recordId: '' }]) {
            const h = boot({ extraActions: [RECALC_ONE] });
            const thrown = await runViaMcp(h, RECALC_ONE.name, input).catch((e) => e);
            expect((thrown as any).status, JSON.stringify(input)).toBe(400);
            expect((thrown as any).code).toBe('VALIDATION_ERROR');
            expect(String((thrown as any).message)).toContain('`recordId`');
            expect(h.request).not.toHaveBeenCalled();
        }
        const h = boot({ extraActions: [RECALC_ONE] });
        const thrown = await runViaMcp(h, RECALC_ONE.name, { recordId: UNKNOWN }).catch((e) => e);
        expect((thrown as any).status ?? (thrown as any).statusCode).toBe(404);
        expect((thrown as any).code).toBe('RECORD_NOT_FOUND');
        expect(h.request).not.toHaveBeenCalled();
    });

    it('the shared helpers: a per-record declaration does not forward on a denied load, and builds no request without an id', () => {
        expect(forwardsOnDeniedSubjectLoad(RECALC_ONE)).toBe(false);
        expect(forwardsOnDeniedSubjectLoad(RECALC_SELECTION)).toBe(true);
        expect(forwardsOnDeniedSubjectLoad(RECALC_LEAD)).toBe(true);
        const ec = { userId: 'u1', tenantId: 'org_9' };
        for (const input of [{ record: {}, params: {}, ec }, { recordId: '', record: {}, params: {}, ec }]) {
            const refused = buildApiActionRequest(RECALC_ONE, input);
            expect((refused as any).status).toBe(400);
            expect(refused).not.toHaveProperty('path');
        }
        expect(buildApiActionRequest(RECALC_ONE, { recordId: 'r1', params: {}, ec })).toEqual({ method: 'POST', path: '/api/v1/apps/showcase/recalc', body: { recordId: 'r1' } });
    });
});

// [#34912] The stamp stays generic. The SSO-user doors (plugin-auth
// `pending-sso-users.ts`) admit the `organizationId` this builder stamps on
// every `/api/v1/auth/` target, when it equals the caller's session
// organization; the builder is not taught which doors take it. CONTROL: the
// declared SSO-user actions are stamped with the caller's organization, and
// so is another identity route (Ban User), exactly as before.
describe('[#34912] buildApiActionRequest stamps the caller organization on every identity route, the SSO-user doors included', () => {
    const declared = (name: string) => {
        const action = (SysUser.actions ?? []).find((a) => a.name === name);
        if (!action) throw new Error(`sys_user declares no action named "${name}"`);
        return action;
    };
    const ec = { userId: 'u_admin', tenantId: 'org_session' };

    it('Import Users and Add User forward the caller organization as organizationId', () => {
        const imported = buildApiActionRequest(declared('import_sso_users'), { params: { csv: 'email\na@example.com\n' }, ec });
        expect(imported).toEqual({
            method: 'POST', path: '/api/v1/auth/admin/import-sso-users',
            body: { csv: 'email\na@example.com\n', organizationId: 'org_session' },
        });
        const added = buildApiActionRequest(declared('add_sso_user'), { params: { email: 'b@example.com' }, ec });
        expect((added as any).body).toEqual({ email: 'b@example.com', organizationId: 'org_session' });
    });

    it('CONTROL: another identity route keeps the stamp, and no organization means no stamp', () => {
        const ban = buildApiActionRequest(declared('ban_user'), { recordId: 'u_target', record: { id: 'u_target' }, params: {}, ec });
        expect((ban as any).path).toBe('/api/v1/auth/admin/ban-user');
        expect((ban as any).body).toMatchObject({ userId: 'u_target', organizationId: 'org_session' });
        const none = buildApiActionRequest(declared('import_sso_users'), { params: { csv: 'x' }, ec: { userId: 'u_admin' } });
        expect((none as any).body).toEqual({ csv: 'x' });
    });
});

// [#37273] The forward-unavailable 503 answers in the caller's language: the
// operation-message catalog's `action_forward_unavailable`, through the
// request's execution context, which the dispatcher resolves from the request's
// top `Accept-Language` tag. Driven through the REAL `dispatch()`, so the
// header is what the door reads, not a locale planted on a context.
describe('[#37273] the forward-unavailable 503 follows the request\'s language', () => {
    const viaWire = async (headers: Record<string, string>) => {
        // A signed-in member: the session the `auth` service resolves from the cookie.
        const auth = { api: { getSession: async () => ({ user: { id: 'u_member' } }) } };
        const { dispatcher } = boot({ noServer: true, services: { auth } });
        const result: any = await dispatcher.dispatch(
            'POST', `/actions/${OBJECT}/${BAN_LEAD.name}`, { recordId: 'u_target' }, {},
            { request: { headers: { host: 'app.example.test', 'content-type': 'application/json', cookie: 'os.session=member', ...headers } } } as any,
        );
        return result;
    };

    it('under accept-language zh-CN: 503 SERVICE_UNAVAILABLE, the zh-CN sentence naming the action and its target', async () => {
        const res = await viaWire({ 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' });

        expect({ status: statusOf(res), code: codeOf(res) }).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(messageOf(res)).toBe(
            `动作 '${BAN_LEAD.name}' 是同源的 \`type: 'api'\` 动作，本接口会在进程内将其转发到它的 \`target\`（'${BAN_LEAD.target}'），`
            + '但此部署的 HTTP 服务器未提供进程内请求通道（IHttpServer.getRawApp）。运维人员：请运行实现了 getRawApp 的 HTTP 服务器插件；该动作不会绕过本接口执行。',
        );
        expect(res.response?.body?.error?.userMessage).toBeUndefined();
    });

    it('the control — an English or absent accept-language keeps today\'s English sentence, byte for byte', async () => {
        const english =
            `Action '${BAN_LEAD.name}' is a same-origin \`type: 'api'\` action whose \`target\` ('${BAN_LEAD.target}') this door forwards to in-process, `
            + 'but this deployment\'s HTTP server exposes no in-process request path (IHttpServer.getRawApp). '
            + 'Operator: run an HTTP server plugin that implements getRawApp; the action is not dispatched around the door.';
        for (const headers of [{ 'accept-language': 'en-US,en;q=0.9' }, {}] as Array<Record<string, string>>) {
            const res = await viaWire(headers);
            expect({ status: statusOf(res), code: codeOf(res) }, JSON.stringify(headers)).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
            expect(messageOf(res), JSON.stringify(headers)).toBe(english);
        }
    });
});

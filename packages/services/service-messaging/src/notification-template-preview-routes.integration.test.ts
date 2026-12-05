// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ruling 7405856818 on #39412, item 2 = B] The notification template preview
 * door, `POST /api/v1/messaging/notification-templates/:id/preview`, driven
 * through the handler it mounts, over a real `ObjectQL` on `SqlDriver`
 * (better-sqlite3) holding two walled organizations:
 *
 *  - the row is read under the CALLER's context, never the system's: the
 *    context the engine receives is the caller's, an administrator of the
 *    other organization reads no row (`404`), and a read the platform's gate
 *    refuses answers that refusal (`403 PERMISSION_DENIED`), rendering nothing;
 *  - the answer is what the email channel sends for the same row and payload:
 *    the same subject and the same `html` face, values HTML-escaped exactly as
 *    on a send; a `markdown` row's `text` face verbatim, as on a send;
 *  - nothing is delivered and nothing is written: no engine write runs and the
 *    mail service is never called;
 *  - the caller, the query and the body are judged before the row is read.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ApiErrorSchema, envelopeViolations } from '@objectstack/spec/api';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { NotificationTemplate } from './objects/index.js';
import { NotificationTemplateStore, TEMPLATE_OBJECT } from './template-renderer.js';
import { createEmailChannel } from './email-channel.js';
import type { Delivery } from './channel.js';
import {
    NOTIFICATION_TEMPLATE_PREVIEW_ROUTE,
    registerNotificationTemplatePreviewRoutes,
    type NotificationTemplatePreviewRoutesDeps,
} from './notification-template-preview-routes.js';

const SYSTEM = { context: { isSystem: true } as ExecutionContext };
const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

/** The callers the injected composition answers, by bearer. */
const CONTEXTS: Record<string, ExecutionContext> = {
    admin_a: { userId: 'u_admin_a', tenantId: 'org_a', systemPermissions: ['setup.access', 'setup.write'] } as ExecutionContext,
    admin_b: { userId: 'u_admin_b', tenantId: 'org_b', systemPermissions: ['setup.access', 'setup.write'] } as ExecutionContext,
    // A member of org_a whose read of the template object the platform's gate refuses.
    no_read_a: { userId: 'u_member_a', tenantId: 'org_a', systemPermissions: [] } as ExecutionContext,
    held_a: { userId: 'u_admin_a', tenantId: 'org_a', authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' } } as unknown as ExecutionContext,
};

/** What the platform's read gate throws for a caller with no read on the object (plugin-security's `PermissionDeniedError`). */
class GateRefusal extends Error {
    readonly code = 'PERMISSION_DENIED';
    readonly status = 403;
    readonly statusCode = 403;
}

const HTML_ROW = {
    id: 'tpl_html', organization_id: 'org_a', topic: 'deal.won', channel: 'email', locale: 'en', is_active: true,
    format: 'html',
    subject: 'Won: {{ payload.deal }} by {{ owner }}',
    body: '<p>Hello {{ owner }},</p><p><a title="{{ payload.deal }}" href="https://example.test/deals">{{ payload.deal }}</a> closed at {{ amount }}.</p>',
};
const MARKDOWN_ROW = {
    id: 'tpl_md', organization_id: 'org_a', topic: 'deal.lost', channel: 'email', locale: 'en', is_active: true,
    format: 'markdown',
    subject: 'Lost: {{ deal }}',
    body: '**{{ deal }}** was lost by {{ owner }} <{{ missing }}>',
};
const INACTIVE_ROW = {
    id: 'tpl_off', organization_id: 'org_a', topic: 'deal.stalled', channel: 'email', locale: 'en', is_active: false,
    format: 'text', subject: 'Stalled: {{ deal }}', body: '{{ deal }} has not moved.',
};
const ORG_B_ROW = {
    id: 'tpl_b', organization_id: 'org_b', topic: 'deal.won', channel: 'email', locale: 'en', is_active: true,
    format: 'text', subject: 'B only', body: 'org_b text',
};

/** Values a hostile display name or record title can carry. */
const SAMPLE = { deal: 'Acme <b>"Big"</b> & Co\'s', owner: '<script>x</script>', amount: '1 200 €' };

let engine: ObjectQL | undefined;

afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
    vi.restoreAllMocks();
});

async function boot(): Promise<ObjectQL> {
    const ql = new ObjectQL({ logger: silent });
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [SYS_ORGANIZATION, NotificationTemplate]) ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'isolated');
    for (const id of ['org_a', 'org_b']) await ql.insert('sys_organization', { id, name: id }, SYSTEM);
    for (const row of [HTML_ROW, MARKDOWN_ROW, INACTIVE_ROW, ORG_B_ROW]) await ql.insert(TEMPLATE_OBJECT, row, SYSTEM);
    engine = ql;
    return ql;
}

async function door(opts: { data?: 'none' } = {}) {
    const ql = await boot();
    const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    const http = {
        post: vi.fn((path: string, handler: (req: unknown, res: unknown) => Promise<void>) => handlers.set(`POST ${path}`, handler)),
        get: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn(),
    };
    // The platform's read gate, as plugin-security's middleware answers it for
    // a caller with no read on the object; every other caller reads through.
    const realFindOne = ql.findOne.bind(ql);
    const findOne = vi.spyOn(ql, 'findOne').mockImplementation((async (object: string, query: unknown, options?: { context?: ExecutionContext }) => {
        if (object === TEMPLATE_OBJECT && options?.context?.userId === 'u_member_a') throw new GateRefusal('You do not have permission to do this.');
        return (realFindOne as (...a: unknown[]) => unknown)(object, query, options);
    }) as never);
    const writes = (['insert', 'update', 'delete', 'updateMany', 'deleteMany'] as const)
        .filter((m) => typeof (ql as any)[m] === 'function')
        .map((m) => vi.spyOn(ql as any, m));
    // Every other engine method the door could reach, recorded by name and object.
    const others = (['find', 'count', 'aggregate'] as const)
        .filter((m) => typeof (ql as any)[m] === 'function')
        .map((m) => [m, vi.spyOn(ql as any, m)] as const);

    const deps: NotificationTemplatePreviewRoutesDeps = {
        resolveCaller: async (req) => {
            const bearer = String((req.headers as Record<string, unknown>)?.authorization ?? '').replace(/^Bearer /, '');
            return CONTEXTS[bearer];
        },
        getData: () => (opts.data === 'none' ? undefined : (ql as any)),
    };
    registerNotificationTemplatePreviewRoutes(http as never, deps);

    async function call(input: { bearer?: string; id?: string; body?: unknown; query?: Record<string, string> } = {}) {
        const handler = handlers.get(`POST ${NOTIFICATION_TEMPLATE_PREVIEW_ROUTE}`);
        if (!handler) throw new Error('the door mounted no POST handler at its route');
        const answer: { status: number; body: any } = { status: 200, body: undefined };
        const res = {
            status: (code: number) => { answer.status = code; return res; },
            json: (body: unknown) => { answer.body = body; },
            header: () => res,
            send: () => undefined,
        };
        await handler(
            {
                params: { id: input.id ?? HTML_ROW.id },
                query: input.query ?? {},
                headers: input.bearer ? { authorization: `Bearer ${input.bearer}` } : {},
                method: 'POST',
                path: NOTIFICATION_TEMPLATE_PREVIEW_ROUTE,
                body: input.body,
            },
            res,
        );
        expect(envelopeViolations(answer.body), JSON.stringify(answer.body)).toEqual([]);
        return answer;
    }

    const templateReads = () => findOne.mock.calls.filter((c) => c[0] === TEMPLATE_OBJECT);
    const writeCalls = () => writes.reduce((n, s) => n + s.mock.calls.length, 0);
    const engineCalls = () => [
        ...findOne.mock.calls.map((c) => ({ method: 'findOne', object: c[0] })),
        ...others.flatMap(([m, s]) => s.mock.calls.map((c) => ({ method: m as string, object: c[0] }))),
    ];
    return { ql, call, http, templateReads, writeCalls, engineCalls };
}

/** What the email channel hands the mail service for `row`'s topic in `organizationId`, with `payload`. */
async function sentByEmailChannel(ql: ObjectQL, row: { topic: string }, payload: Record<string, unknown>) {
    const send = vi.fn(async (_msg: Record<string, unknown>) => ({ id: 'mail_1' }));
    const channel = createEmailChannel({
        getEmail: () => ({ send }) as any,
        getData: () => ql as any,
        store: new NotificationTemplateStore({ getData: () => ql as any }),
    });
    const delivery: Delivery = {
        channel: 'email',
        recipient: 'someone@example.test',
        notification: {
            notificationId: 'evt_1',
            topic: row.topic,
            title: undefined as unknown as string,
            body: undefined as unknown as string,
            severity: 'info',
            recipients: ['someone@example.test'],
            payload,
            organizationId: 'org_a',
        } as Delivery['notification'],
    };
    const result = await channel.send({ logger: silent } as any, delivery);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    const { subject, html, text } = send.mock.calls[0][0] as Record<string, unknown>;
    return { subject, ...(html !== undefined ? { html } : {}), ...(text !== undefined ? { text } : {}) };
}

/** The refusal envelope's `code` and `status`, after checking the error parses as the declared `ApiError`. */
function envelope(answer: { status: number; body: any }): [unknown, number] {
    expect(answer.body?.success).toBe(false);
    expect(ApiErrorSchema.safeParse(answer.body.error).success, JSON.stringify(answer.body.error)).toBe(true);
    return [answer.body.error.code, answer.status];
}

describe('the notification template preview door — mounted', () => {
    it('registers exactly one route: POST /api/v1/messaging/notification-templates/:id/preview', async () => {
        const d = await door();
        expect(d.http.post.mock.calls.map((c) => c[0])).toEqual(['/api/v1/messaging/notification-templates/:id/preview']);
        expect(d.http.get).not.toHaveBeenCalled();
    });
});

describe('the notification template preview door — the same render as a send', () => {
    it('an html row answers the subject and html face the email channel sends, values escaped exactly as on send', async () => {
        const d = await door();
        const answer = await d.call({ bearer: 'admin_a', body: { payload: SAMPLE } });
        expect(answer.status).toBe(200);
        const sent = await sentByEmailChannel(d.ql, HTML_ROW, SAMPLE);
        expect(answer.body.data).toEqual(sent);
        // And the escaping is real, not two copies of the same omission.
        expect(answer.body.data.html).toContain('Hello &lt;script&gt;x&lt;/script&gt;,');
        expect(answer.body.data.html).toContain('title="Acme &lt;b&gt;&quot;Big&quot;&lt;/b&gt; &amp; Co&#39;s"');
        expect(answer.body.data.html).not.toContain('<script>');
        expect(answer.body.data.text).toBeUndefined();
        // The subject is plain text: verbatim, as on send.
        expect(answer.body.data.subject).toBe('Won: Acme <b>"Big"</b> & Co\'s by <script>x</script>');
    });

    it('a markdown row answers the text face verbatim, and an unfilled hole renders empty, as on send', async () => {
        const d = await door();
        const answer = await d.call({ bearer: 'admin_a', id: MARKDOWN_ROW.id, body: { payload: SAMPLE } });
        expect(answer.status).toBe(200);
        expect(answer.body.data).toEqual(await sentByEmailChannel(d.ql, MARKDOWN_ROW, SAMPLE));
        expect(answer.body.data).toEqual({
            subject: 'Lost: Acme <b>"Big"</b> & Co\'s',
            text: '**Acme <b>"Big"</b> & Co\'s** was lost by <script>x</script> <>',
        });
    });

    it('an inactive row still previews: the door renders the row it names, not the row a send would pick', async () => {
        const d = await door();
        const answer = await d.call({ bearer: 'admin_a', id: INACTIVE_ROW.id, body: { payload: { deal: 'Acme' } } });
        expect(answer.status).toBe(200);
        expect(answer.body.data).toEqual({ subject: 'Stalled: Acme', text: 'Acme has not moved.' });
    });

    it('no body renders against an empty payload', async () => {
        const d = await door();
        const answer = await d.call({ bearer: 'admin_a', id: INACTIVE_ROW.id });
        expect(answer.status).toBe(200);
        expect(answer.body.data).toEqual({ subject: 'Stalled: ', text: ' has not moved.' });
    });
});

describe('the notification template preview door — the row is read as the caller', () => {
    it('reads the row under the caller\'s own context, never the system\'s', async () => {
        const d = await door();
        await d.call({ bearer: 'admin_a', body: { payload: SAMPLE } });
        expect(d.templateReads()).toHaveLength(1);
        const options = d.templateReads()[0][2] as { context?: ExecutionContext };
        expect(options.context).toBe(CONTEXTS.admin_a);
        expect(options.context?.isSystem).not.toBe(true);
    });

    it('an administrator of another organization reads no row: RECORD_NOT_FOUND / 404, nothing rendered', async () => {
        const d = await door();
        const answer = await d.call({ bearer: 'admin_b', body: { payload: SAMPLE } });
        expect(envelope(answer)).toEqual(['RECORD_NOT_FOUND', 404]);
        expect(JSON.stringify(answer.body)).not.toContain('Hello');
        // Their own organization's row still previews: the 404 is the wall, not a broken read.
        const own = await d.call({ bearer: 'admin_b', id: ORG_B_ROW.id });
        expect(own.status).toBe(200);
        expect(own.body.data).toEqual({ subject: 'B only', text: 'org_b text' });
    });

    it('a member without read on the template is refused with the gate\'s own PERMISSION_DENIED / 403', async () => {
        const d = await door();
        const answer = await d.call({ bearer: 'no_read_a', body: { payload: SAMPLE } });
        expect(envelope(answer)).toEqual(['PERMISSION_DENIED', 403]);
        expect(answer.body.data).toBeUndefined();
    });

    it('an id that names no row answers RECORD_NOT_FOUND / 404', async () => {
        const d = await door();
        expect(envelope(await d.call({ bearer: 'admin_a', id: 'tpl_nope' }))).toEqual(['RECORD_NOT_FOUND', 404]);
    });
});

describe('the notification template preview door — nothing is delivered or written', () => {
    it('no engine write runs and no mail service is reachable, on success and on refusal alike', async () => {
        const d = await door();
        await d.call({ bearer: 'admin_a', body: { payload: SAMPLE } });
        await d.call({ bearer: 'admin_a', id: MARKDOWN_ROW.id, body: { payload: SAMPLE } });
        await d.call({ bearer: 'no_read_a' });
        await d.call({ bearer: 'admin_b' });
        expect(d.writeCalls()).toBe(0);
        // Every engine call the door made was a read of the template object:
        // no sys_email, sys_notification or delivery object was touched.
        expect(d.engineCalls().filter((c) => c.object !== TEMPLATE_OBJECT)).toEqual([]);
        expect(d.engineCalls().length).toBeGreaterThan(0);
    });
});

describe('the notification template preview door — judged before the row is read', () => {
    const cases: Array<[string, { bearer?: string; id?: string; body?: unknown; query?: Record<string, string> }, string, number]> = [
        ['anonymous', {}, 'UNAUTHENTICATED', 401],
        ['a held sign-in', { bearer: 'held_a' }, 'PASSWORD_EXPIRED', 403],
        ['a query parameter', { bearer: 'admin_a', query: { locale: 'en' } }, 'VALIDATION_ERROR', 400],
        ['a body key outside the closed set', { bearer: 'admin_a', body: { payload: {}, body: '<p>{{ x }}</p>' } }, 'VALIDATION_ERROR', 400],
        ['a payload that is not an object', { bearer: 'admin_a', body: { payload: ['x'] } }, 'VALIDATION_ERROR', 400],
        ['a body that is not an object', { bearer: 'admin_a', body: 'payload' }, 'VALIDATION_ERROR', 400],
    ];
    for (const [name, input, code, status] of cases) {
        it(`${name} → ${code} / ${status}, and the row is never read`, async () => {
            const d = await door();
            expect(envelope(await d.call(input))).toEqual([code, status]);
            expect(d.templateReads()).toHaveLength(0);
        });
    }

    it('a server with no data engine answers SERVICE_UNAVAILABLE / 503', async () => {
        const d = await door({ data: 'none' });
        expect(envelope(await d.call({ bearer: 'admin_a' }))).toEqual(['SERVICE_UNAVAILABLE', 503]);
    });
});

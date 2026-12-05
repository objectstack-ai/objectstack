// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
    ANONYMOUS_DENY_CODE,
    ANONYMOUS_DENY_MESSAGE,
    ANONYMOUS_DENY_STATUS,
    evaluateAuthGate,
    isApiKeyLifecycleRefusalError,
    isAuthzStoreUnavailableError,
    shouldDenyAnonymous,
} from '@objectstack/core';
import type { ErrorCode } from '@objectstack/spec/api';
import type { IDataEngine, IHttpRequest, IHttpResponse, IHttpServer } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { sendError, sendOk, sendServerFault } from '@objectstack/types';
import {
    renderNotification,
    TEMPLATE_OBJECT,
    TEMPLATE_RENDER_FIELDS,
    type NotificationTemplateRow,
    type RenderedNotification,
} from './template-renderer.js';

/**
 * The notification template preview door:
 * `POST /api/v1/messaging/notification-templates/:id/preview` (ruling
 * 7405856818 on #39412, item 2 = B). An administrator writing a
 * `sys_notification_template` row sees what a recipient would get from it
 * before anything is sent: the SAVED row, rendered by the renderer the
 * channels send with ({@link renderNotification}), against sample values the
 * caller types. Nothing is delivered and nothing is written.
 *
 * ## The same render as a send
 *
 * The email channel renders a notification as
 * `renderNotification(row, { topic, payload, title, body })` and hands the
 * subject and the `html` or `text` face to the mail service. This door calls
 * the same function on the same columns ({@link TEMPLATE_RENDER_FIELDS}), with
 * the row's own `topic` and the caller's `payload`, and answers what it
 * returns. So an `html` / `mjml` row's values are HTML-escaped exactly as on a
 * send, a `markdown` / `text` row's are not, and a hole the payload does not
 * fill renders empty, as it does in the mail. The notification's own title and
 * body are not separate inputs: a template that writes `{{ title }}` or
 * `{{ body }}` reads them from the sample payload, which a send also falls back
 * to.
 *
 * ## What it never does
 *
 *  - ⛔ It never takes a template body. It renders a row the caller saved, by
 *    id, so the row has passed the save hooks that judge hole placement
 *    (`notification-template-placement.ts`); a body-taking render has no save
 *    moment (maintainer ruling 6335348115 on #25082).
 *  - ⛔ It never reads the row as the system. The send path's store reads under
 *    the fan-out's system opt-in because it acts for the recipient; here the
 *    row's text goes back to the caller, so it is read under the CALLER's own
 *    context, and the platform's read gate decides: whoever may read the
 *    template may preview it, and nobody else (no new capability).
 *  - ⛔ It never delivers: no mail service, messaging service or channel is
 *    reachable from it, and it writes no row (`sys_email`, `sys_notification`,
 *    a delivery) — it holds only a data engine, and reads one row.
 *  - It reads no business record and no person: the values are the caller's.
 *
 * An inactive row (`is_active: false`) still previews: the door addresses the
 * row the caller is editing by its id, not the row a send's lookup would pick,
 * and an administrator drafts a template before switching it on.
 *
 * ## Who may ask — in this order, before the row is read
 *
 *  1. **The caller**, resolved by the platform's one request-to-context
 *     composition (`resolveMessagingCaller`). A permission store that cannot
 *     be read, or an API key its lifecycle refuses, answers its own code and
 *     status, relayed as declared.
 *  2. **A held sign-in** (ADR-0069): `403` with the policy's own code.
 *  3. **Anonymous** (ADR-0056 D2): `UNAUTHENTICATED` / `401`.
 *  4. **The query**: the closed set is empty (AGENTS.md, route rule 5); any
 *     parameter is refused `VALIDATION_ERROR` / `400` naming it.
 *  5. **The body**: a closed set of keys ({@link NOTIFICATION_TEMPLATE_PREVIEW_BODY_KEYS});
 *     `payload`, when given, is a JSON object.
 *  6. **The row**, read under the caller's context: a read the platform's gate
 *     refuses answers that refusal's own code and `403`; a row the caller
 *     cannot see, or that does not exist, answers `RECORD_NOT_FOUND` / `404`.
 *
 * `200` answers {@link RenderedNotification}: `subject`, and `html` (an `html`
 * or `mjml` row) or `text` (a `markdown` or `text` row).
 */

/** The route the door is mounted at. */
export const NOTIFICATION_TEMPLATE_PREVIEW_ROUTE = '/api/v1/messaging/notification-templates/:id/preview';

/** The keys the body may carry; any other is refused by name. */
export const NOTIFICATION_TEMPLATE_PREVIEW_BODY_KEYS = ['payload'] as const;

/** What the door is composed over — every member read when a request arrives. */
export interface NotificationTemplatePreviewRoutesDeps {
    /**
     * Resolve the caller. The plugin passes the platform's one composition
     * (`resolveMessagingCaller`); nothing is defaulted here.
     */
    resolveCaller(req: IHttpRequest): Promise<ExecutionContext | undefined>;
    /** The data engine the row is read through, as the caller; `undefined` when none is registered. */
    getData(): IDataEngine | undefined;
}

/** A body the door accepted: the sample payload the row renders against. */
export interface NotificationTemplatePreviewRequest {
    readonly payload: Record<string, unknown>;
}

const FAULT_AT = { method: 'POST', path: NOTIFICATION_TEMPLATE_PREVIEW_ROUTE };

/** Mount the door on `http`. Nothing on `deps` is called until a request arrives. */
export function registerNotificationTemplatePreviewRoutes(http: IHttpServer, deps: NotificationTemplatePreviewRoutesDeps): void {
    http.post(NOTIFICATION_TEMPLATE_PREVIEW_ROUTE, (req, res) => handlePreview(req, res, deps));
}

/** The body, judged against its closed set: the accepted request, or the refusal's sentence. */
export function parseNotificationTemplatePreviewBody(body: unknown): NotificationTemplatePreviewRequest | string {
    if (body === undefined || body === null) return { payload: {} };
    if (!isPlainObject(body)) {
        return `The preview body must be a JSON object: { ${NOTIFICATION_TEMPLATE_PREVIEW_BODY_KEYS.join(', ')} }.`;
    }
    const unknown = Object.keys(body).filter((k) => !(NOTIFICATION_TEMPLATE_PREVIEW_BODY_KEYS as readonly string[]).includes(k));
    if (unknown.length > 0) {
        return (
            `The preview body takes only { ${NOTIFICATION_TEMPLATE_PREVIEW_BODY_KEYS.join(', ')} }, and this request carries ` +
            `${unknown.map((k) => `'${k}'`).join(', ')}. The template is the saved row the route names; put the sample values ` +
            'its placeholders read in `payload`.'
        );
    }
    const payload = body.payload;
    if (payload === undefined) return { payload: {} };
    if (!isPlainObject(payload)) {
        return '`payload` must be a JSON object of the sample values the template reads, e.g. { "payload": { "amount": "120" } }.';
    }
    return { payload };
}

/**
 * Render a saved row for preview: the function and the inputs a send uses.
 * Exported for the equivalence test that holds it to the email channel.
 */
export function renderTemplatePreview(
    row: NotificationTemplateRow & { topic?: unknown },
    payload: Record<string, unknown>,
): RenderedNotification {
    return renderNotification(row, { topic: typeof row.topic === 'string' ? row.topic : '', payload });
}

async function handlePreview(req: IHttpRequest, res: IHttpResponse, deps: NotificationTemplatePreviewRoutesDeps): Promise<void> {
    // ① The caller.
    let context: ExecutionContext | undefined;
    try {
        context = await deps.resolveCaller(req);
    } catch (err) {
        if (isAuthzStoreUnavailableError(err) || isApiKeyLifecycleRefusalError(err)) {
            sendError(res, err.status, err.code, err.message);
            return;
        }
        sendServerFault(res, 500, 'INTERNAL_ERROR', 'The caller of this request could not be resolved.', err, FAULT_AT);
        return;
    }

    // ② A held sign-in.
    const gate = evaluateAuthGate(context, '');
    if (gate) {
        sendError(res, 403, gate.code as ErrorCode, gate.message);
        return;
    }

    // ③ Anonymous.
    if (!context || !context.userId || shouldDenyAnonymous({ userId: context.userId, method: req.method })) {
        sendError(res, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE);
        return;
    }

    // ④ The query: the closed set is empty.
    const query = Object.keys(req.query ?? {});
    if (query.length > 0) {
        sendError(
            res,
            400,
            'VALIDATION_ERROR',
            `Previewing a notification template takes no query parameter, and this request carries ${query.map((q) => `'${q}'`).join(', ')}. ` +
                `Send the sample values in the body: { ${NOTIFICATION_TEMPLATE_PREVIEW_BODY_KEYS.join(', ')} }.`,
        );
        return;
    }

    // ⑤ The body.
    const parsed = parseNotificationTemplatePreviewBody(req.body);
    if (typeof parsed === 'string') {
        sendError(res, 400, 'VALIDATION_ERROR', parsed);
        return;
    }

    const id = typeof req.params?.id === 'string' ? req.params.id.trim() : '';
    if (!id) {
        sendError(res, 400, 'VALIDATION_ERROR', 'The route names no notification template: preview one saved template by its id.');
        return;
    }

    const data = deps.getData();
    if (!data) {
        sendError(res, 503, 'SERVICE_UNAVAILABLE', 'This server has no data engine, so no notification template can be read to preview.');
        return;
    }

    // ⑥ The row, read as the caller: the platform's read gate decides who sees it.
    let row: (NotificationTemplateRow & { topic?: unknown }) | null;
    try {
        row = (await data.findOne(
            TEMPLATE_OBJECT,
            { where: { id }, fields: ['topic', ...TEMPLATE_RENDER_FIELDS] },
            { context },
        )) as (NotificationTemplateRow & { topic?: unknown }) | null;
    } catch (err) {
        const refusal = readRefusal(err);
        if (refusal) {
            sendError(res, 403, refusal.code as ErrorCode, refusal.message);
            return;
        }
        sendServerFault(res, 500, 'INTERNAL_ERROR', 'The notification template could not be read.', err, FAULT_AT);
        return;
    }
    if (!row) {
        sendError(
            res,
            404,
            'RECORD_NOT_FOUND',
            `There is no notification template '${id}' that you can read. A preview renders a template you can open in Setup.`,
        );
        return;
    }

    // ⑦ The render — the send's own function, nothing delivered.
    sendOk(res, renderTemplatePreview(row, parsed.payload));
}

/** A read the platform's gate refused: a thrown error carrying a `403` and its own string code. */
function readRefusal(err: unknown): { code: string; message: string } | undefined {
    if (!err || typeof err !== 'object') return undefined;
    const e = err as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown };
    const status = e.status ?? e.statusCode;
    if (status !== 403 || typeof e.code !== 'string' || e.code === '') return undefined;
    return { code: e.code, message: typeof e.message === 'string' && e.message ? e.message : 'You may not read this notification template.' };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

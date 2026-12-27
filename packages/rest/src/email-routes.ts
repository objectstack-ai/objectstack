// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23050 slice 8] The email route of `RestServer` —
 * `POST {basePath}/email/send`, the transactional send door onto the
 * `IEmailService` provider — moved out of `rest-server.ts` whole.
 * [#39566] Beside it, `POST {basePath}/email/render`, the render-only preview
 * door ({@link registerEmailRenderEndpoint} says what it reads and answers). The
 * registrar runs once per mounted base, unconditionally, so an
 * environment-scoped deployment mounts the door twice.
 *
 * A MOVE, not a redesign. The function below is the body of
 * `RestServer#registerEmailEndpoints` as it stood, re-indented one level and
 * otherwise unedited: the same route, registered at the same position, by the
 * same handler, answering the same bodies. It calls no class `static`, so no
 * token of it changed. The send door's bounds (below, "Who may send, and as
 * whom") were added to the moved body afterwards, as their own change.
 *
 * ## How the moved body reaches the class
 *
 * The shape slice 1 set (`data-action-routes.ts`' header carries the full
 * reasoning), with slice 2's refinement. The class keeps the private method —
 * the published `dist/*.d.ts` lists its name, docblock and position — and the
 * body is one host literal ({@link EmailRouteHost}) plus
 * `.call(host, basePath)`. A method is handed over as a closure that calls it
 * on the server at call time, so a test double or spy set on the server is
 * still the one the body reaches.
 *
 * Each field was checked on its own, not inherited from an earlier slice:
 *
 * - `routeManager` goes BY VALUE. The body reads it only for its one
 *   `register` call, which runs while registration runs, and the class's one
 *   `routeManager` reassignment wraps `registerMetadataEndpointsInner`, never
 *   this registrar.
 * - `emailServiceProvider` goes as a GETTER. Both of the body's reads of it
 *   (the wiring guard and the provider call) are inside the handler, so they
 *   happen at REQUEST time, and the field is not `readonly`, so a value copied
 *   at registration could part from it. The getter reads the field the handler
 *   read, when it read it.
 *
 * Module-level helpers stay where they were. `logError` is imported from the
 * module `rest-server.ts` imports it from. The one helper declared in
 * `rest-server.ts` itself, `seamOrUndefined` (the provider-seam normalisation
 * its docblock there explains), is exported from there and imported here: one
 * declaration, never a copy. The package entry does not re-export it, so the
 * published surface does not move.
 *
 * ## Who may send, and as whom (ADR-0124: the server is the authority)
 *
 * The door hands a caller's message to the deployment's own mail transport,
 * so an authenticated session is not enough on its own. Four bounds sit
 * between the auth floor and the send, every one of them answered before the
 * service is called:
 *
 *  1. CAPABILITY — the caller must hold {@link EMAIL_SEND_CAPABILITY}. It is
 *     `manage_platform_settings`, the capability that already governs the
 *     mail surface: the `mail` settings namespace (sender address, transport)
 *     reads and writes on it, `sys_identity_email` requires it for the whole
 *     row, and `sys_email` requires it for its two body columns (`body_text`,
 *     `body_html`; the rest of a `sys_email` row is not gated on it). Reused
 *     rather than invented, so this door cannot admit a different set of
 *     callers than the surface that configures the same transport. Checked
 *     BEFORE the provider lookup, so a refused caller does not learn from a
 *     `501` whether this deployment wired mail. The held set is read from the
 *     resolved context's `systemPermissions`, the platform's one capability
 *     resolution; no `isSystem` arm, since `isSystem` is never resolved
 *     from inbound HTTP.
 *  2. ATTRIBUTION — `sentBy` is the authenticated caller, always. A body that
 *     names a different user is refused rather than silently rewritten; a
 *     body naming the caller (or none) is stamped with the caller.
 *  3. SENDER — the envelope sender is the deployment's configured sender
 *     (`IEmailService.getDefaultFrom`). A `from` naming any other address is
 *     refused; one naming the configured address is accepted and replaced
 *     by the configured value, so no caller-chosen display name or spelling
 *     reaches the transport. A service that cannot report its sender, or a
 *     deployment with none configured, refuses a caller `from` (unknown is
 *     not permission). Custom `headers` may not set the sender either
 *     ({@link SENDER_HEADER_NAMES}), and the door accepts them in one shape
 *     only: the contract's `Record<string, string>`, a plain object whose
 *     every key is a header field name and whose every value is a single-line
 *     string (`boundCallerMail`, `@objectstack/core`). Any other shape is refused, so the
 *     reserved-name check reads each header exactly as a transport will.
 *  4. TENANT — the message's mail-log row belongs to the caller's active
 *     organization: the `tenantId` the identity resolver vetted onto the
 *     execution context (`meta-item-read-gate.ts`, "The caller's
 *     organization", says why that and not the session's stored claim). The
 *     door stamps it as `organizationId`, which the service stamps verbatim
 *     onto `sys_email.organization_id`. A body naming any other organization,
 *     or naming one when the caller has no active organization, is refused.
 *     `identityMail` is refused too: identity mail (verification, password
 *     reset, invitations) is sent by the server itself, and its log,
 *     `sys_identity_email`, is not a destination an HTTP caller chooses. A
 *     body restating the door's own answer (`identityMail: false`) is
 *     admitted, and the forwarded message never carries the caller's value.
 *
 * Every refusal is `403 PERMISSION_DENIED` in the nested ADR-0112 envelope —
 * the standard-catalog code for the status, the spelling `enforceAuth` above
 * it answers in. Server-internal senders (flows, notifications, auth mail)
 * call `IEmailService.send` directly and never pass through this door.
 *
 * `replyTo` is NOT bounded. The contract (`SendEmailInput.replyTo`) declares
 * it a caller-supplied address for the Reply-To header and makes no sender
 * claim of it, so no configured value exists to bound it to.
 */

import { boundCallerMail, isPlainMailObject as isPlainObject } from '@objectstack/core';
import type { RenderTemplateInput, RenderTemplateResult } from '@objectstack/spec/contracts';
import { sendError, sendOk, sendServerFault } from '@objectstack/types';
import { logError } from './log.js';
import { mayReadPendingDrafts, seamOrUndefined, type RestServer } from './rest-server.js';
import { answerNotReady } from './not-ready-route-answer.js';

/**
 * The capability `POST {base}/email/send` requires. See the module header,
 * bound 1, for why it is the mail surface's existing capability.
 */
export const EMAIL_SEND_CAPABILITY = 'manage_platform_settings';

/**
 * Custom header names a caller of the send door may not set. Re-exported from
 * the shared mail bounds (`@objectstack/core`), which both mail doors apply.
 */
export { SENDER_HEADER_NAMES } from '@objectstack/core';

/** The nested ADR-0112 refusal every bound of this door answers with. */
function refuse(res: any, message: string): void {
    res.status(403).json({ error: { code: 'PERMISSION_DENIED', message } });
}

/**
 * The `RestServer` members {@link registerEmailEndpoints} reads — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 * See the module header for why `emailServiceProvider` is a getter.
 */
export interface EmailRouteHost {
    readonly routeManager: RestServer['routeManager'];
    readonly emailServiceProvider: RestServer['emailServiceProvider'];
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    enforceAuth: RestServer['enforceAuth'];
}

/**
 * Register the transactional email send endpoint —
 * `RestServer#registerEmailEndpoints`' body, called by that method with the
 * server as `this`. The method's own docblock, which the published declaration
 * carries, names the route and its request body.
 */
export function registerEmailEndpoints(this: EmailRouteHost, basePath: string): void {
    const isScoped = basePath.includes('/environments/:environmentId');
    this.routeManager.register({
        method: 'POST',
        path: `${basePath}/email/send`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;

                // Bound 1 (module header): the capability, before the provider
                // lookup so a refusal reveals nothing about the wiring.
                const held: unknown = (context as any)?.systemPermissions;
                if (!Array.isArray(held) || !held.includes(EMAIL_SEND_CAPABILITY)) {
                    refuse(res, `Sending email through this door requires the \`${EMAIL_SEND_CAPABILITY}\` capability.`);
                    return;
                }

                if (!this.emailServiceProvider) {
                    res.status(501).json({
                        code: 'NOT_IMPLEMENTED',
                        message: 'Email service is not configured on this deployment',
                    });
                    return;
                }
                // [#15405] `seamOrUndefined`, not the retired
                // `.catch(() => undefined)`. That handler attaches to the
                // promise the call RETURNS, so it can only ever see a
                // REJECTION: a host wiring a non-`async` provider — which
                // the seam's declared type cannot prevent, and
                // `RestServer`'s constructor is the public wiring point —
                // throws while the expression is still being evaluated, so
                // there is no promise to attach to and the handler is never
                // reached (commit add6a1b1c).
                //
                // ⚠️ NOT reachable from the SHIPPED wiring: the provider
                // `rest-api-plugin.ts` hands over is declared `async`.
                // Repaired because it is the same retired spelling at an
                // embedder-reachable seam, ⛔ not on a claim of live impact.
                //
                // The ANSWER is deliberately unchanged — absorb to
                // `undefined` and take the 501 below. ⛔ Unlike the engine
                // seam, this one must NOT go loud: the
                // `if (!this.emailServiceProvider)` guard above has already
                // answered the wiring question, and "not configured" and
                // "configured and unusable" both mean this deployment cannot
                // send mail — one 501, no fact lost by folding them.
                //
                // [#30011] Asked for the REQUEST's environment — the scoped
                // param, else the shared request→environment resolver — so a
                // hosted environment's send goes through its own kernel's
                // email service, never the host's. Resolved inside the seam,
                // so a resolver fault takes the same 501 as any other.
                const emailService = await seamOrUndefined(async () =>
                    this.emailServiceProvider!(await this.resolveRequestEnvironmentId(environmentId, req)));
                if (!emailService || typeof emailService.send !== 'function') {
                    res.status(501).json({
                        code: 'NOT_IMPLEMENTED',
                        message: 'Email service is not configured on this deployment',
                    });
                    return;
                }

                // An absent body is the empty message, for the service to
                // judge. A body that is present must be a JSON object: an
                // array is `typeof 'object'` and a JSON `null` is present, and
                // neither is a message, so both take this route's own 400
                // before the service is reached.
                const body = req.body === undefined ? {} : req.body;
                if (!isPlainObject(body)) {
                    res.status(400).json({ code: 'INVALID_REQUEST', error: 'JSON body required' });
                    return;
                }
                // Bounds 2-4 (module header): one implementation, shared with
                // the script-body mail door (`@objectstack/core`
                // `boundCallerMail`). `enforceAuth` above has already proved
                // `userId` present.
                const tenantId: unknown = (context as any).tenantId;
                const bounded = boundCallerMail(
                    body,
                    {
                        userId: String((context as any).userId),
                        organizationId: typeof tenantId === 'string' && tenantId.length > 0 ? tenantId : undefined,
                    },
                    emailService,
                );
                if (!bounded.ok) {
                    refuse(res, bounded.reason);
                    return;
                }
                const input = bounded.input as any;

                try {
                    const result = await emailService.send(input);
                    if (result?.status === 'sent') {
                        res.status(200).json(result);
                    } else {
                        // failed / queued — still surface to client with 200 so clients can branch on status.
                        res.status(200).json(result);
                    }
                } catch (err: any) {
                    // Validation errors from normalizeMessage are surfaced as 400.
                    const message = String(err?.message ?? err ?? 'send failed');
                    if (message.startsWith('VALIDATION_FAILED')) {
                        res.status(400).json({
                            code: 'VALIDATION_FAILED',
                            error: message.replace(/^VALIDATION_FAILED:\s*/, ''),
                        });
                        return;
                    }
                    throw err;
                }
            } catch (error: any) {
                if (answerNotReady(res, error)) return;
                logError('[REST] Email send unhandled error:', error);
                res.status(500).json({
                    code: 'EMAIL_SEND_FAILED',
                    error: String(error?.message ?? error ?? 'send failed').slice(0, 500),
                });
            }
        },
        metadata: {
            summary: 'Send a transactional email via the configured EmailService',
            tags: ['email'],
        },
    });

    registerEmailRenderEndpoint.call(this, basePath);
}

/**
 * The body keys `POST {base}/email/render` reads, and the JSON type of each
 * (`template` is required). The set is closed: any other key is refused 400,
 * so a misspelled `previewDraft` or `locales` is never dropped silently.
 * `package` is the caller's package (`RenderTemplateInput.callerPackageId`).
 */
export const EMAIL_RENDER_BODY_KEYS: Readonly<Record<string, 'string' | 'object' | 'boolean'>> = Object.freeze({
    template: 'string',
    data: 'object',
    locale: 'string',
    timezone: 'string',
    currency: 'string',
    package: 'string',
    previewDrafts: 'boolean',
});

/** Why the render door's body cannot be read, or `undefined` when it can. */
function renderBodyRefusal(body: Record<string, unknown>): string | undefined {
    const unknownKeys = Object.keys(body).filter((key) => !Object.prototype.hasOwnProperty.call(EMAIL_RENDER_BODY_KEYS, key));
    if (unknownKeys.length > 0) {
        return `Unknown body key(s) ${unknownKeys.map((k) => `'${k}'`).join(', ')}: this door reads `
            + `${Object.keys(EMAIL_RENDER_BODY_KEYS).map((k) => `'${k}'`).join(', ')}.`;
    }
    for (const [key, type] of Object.entries(EMAIL_RENDER_BODY_KEYS)) {
        if (!(key in body) || body[key] === undefined) continue;
        const value = body[key];
        const ok = type === 'object' ? isPlainObject(value) : typeof value === type;
        if (!ok) return `'${key}' must be ${type === 'object' ? 'a JSON object' : `a ${type}`}.`;
    }
    if (typeof body['template'] !== 'string' || body['template'].trim() === '') {
        return "'template' is required: the name of the email template to render.";
    }
    return undefined;
}

/**
 * The refusals the shared resolver raises, as the nested ADR-0112 envelope:
 * the standard-catalog code for each status, and the service's own sentence
 * (which starts with its refusal name, the one a send of the same template
 * raises) as the message, with that name in `details.refusal`.
 */
const RENDER_REFUSALS: ReadonlyArray<{ prefix: string; status: number; code: 'VALIDATION_ERROR' | 'RESOURCE_NOT_FOUND' | 'RESOURCE_CONFLICT' }> = [
    { prefix: 'MISSING_VARIABLES', status: 400, code: 'VALIDATION_ERROR' },
    { prefix: 'TEMPLATE_INVALID', status: 400, code: 'VALIDATION_ERROR' },
    { prefix: 'VALIDATION_FAILED', status: 400, code: 'VALIDATION_ERROR' },
    { prefix: 'TEMPLATE_NOT_FOUND', status: 404, code: 'RESOURCE_NOT_FOUND' },
    { prefix: 'TEMPLATE_INACTIVE', status: 409, code: 'RESOURCE_CONFLICT' },
];

/**
 * [#39566, ruling 7407899642] `POST {base}/email/render` — the render-only
 * preview door for an `email_template`: the template a send would use,
 * rendered by the send's own resolver and renderer (`IEmailService.renderTemplate`)
 * against the sample values the caller types. Nothing is delivered, nothing
 * is queued, no `sys_email` row is written, and no business record is read:
 * `data` is the caller's own.
 *
 *  - CAPABILITY: {@link EMAIL_SEND_CAPABILITY}, the mail surface's capability,
 *    judged before the provider lookup exactly as the send door judges it.
 *  - DRAFTS: `previewDrafts: true` reads each locale member's pending draft
 *    where one exists (ADR-0033: an agent's template waits as a draft for a
 *    person to review). The switch is admitted by `mayReadPendingDrafts`, the
 *    one draft-read admission, in its own declaration; a caller it does not
 *    admit is answered the published rendering, never a refusal.
 *  - THE ANSWER names what it rendered: `version` (`draft` | `published`),
 *    `locale`, and for a draft its `publishVerdict`. A mail service that
 *    cannot say which version it rendered is answered 501, never an
 *    unlabelled rendering.
 *
 * No inline body: the door takes a template NAME, never a subject or body
 * (ruling 6335348115 retired the body-taking render).
 */
function registerEmailRenderEndpoint(this: EmailRouteHost, basePath: string): void {
    const isScoped = basePath.includes('/environments/:environmentId');
    this.routeManager.register({
        method: 'POST',
        path: `${basePath}/email/render`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;

                const held: unknown = (context as any)?.systemPermissions;
                if (!Array.isArray(held) || !held.includes(EMAIL_SEND_CAPABILITY)) {
                    sendError(res, 403, 'PERMISSION_DENIED',
                        `Previewing an email template requires the \`${EMAIL_SEND_CAPABILITY}\` capability.`);
                    return;
                }
                if (!this.emailServiceProvider) {
                    sendError(res, 501, 'NOT_IMPLEMENTED', 'Email service is not configured on this deployment');
                    return;
                }
                const emailService = await seamOrUndefined(async () =>
                    this.emailServiceProvider!(await this.resolveRequestEnvironmentId(environmentId, req)));
                if (!emailService || typeof emailService.renderTemplate !== 'function') {
                    sendError(res, 501, 'NOT_IMPLEMENTED', 'Email service is not configured on this deployment');
                    return;
                }

                const body = req.body === undefined ? {} : req.body;
                if (!isPlainObject(body)) {
                    sendError(res, 400, 'VALIDATION_ERROR', 'A JSON object body is required.');
                    return;
                }
                const refusal = renderBodyRefusal(body);
                if (refusal) {
                    sendError(res, 400, 'VALIDATION_ERROR', refusal);
                    return;
                }
                // The draft switch, admitted in its own declaration (see
                // `meta-draft-read-door-census.test.ts`).
                const previewDrafts = body.previewDrafts === true && mayReadPendingDrafts(context);
                const input: RenderTemplateInput = {
                    template: body['template'] as string,
                    ...(body['data'] !== undefined ? { data: body['data'] as Record<string, unknown> } : {}),
                    ...(body['locale'] !== undefined ? { locale: body['locale'] as string } : {}),
                    ...(body['timezone'] !== undefined ? { timezone: body['timezone'] as string } : {}),
                    ...(body['currency'] !== undefined ? { currency: body['currency'] as string } : {}),
                    ...(body['package'] !== undefined ? { callerPackageId: body['package'] as string } : {}),
                    ...(previewDrafts ? { previewDrafts: true } : {}),
                };

                let result: RenderTemplateResult;
                try {
                    result = await emailService.renderTemplate(input);
                } catch (err: any) {
                    const message = String(err?.message ?? err);
                    const known = RENDER_REFUSALS.find((r) => message.startsWith(`${r.prefix}:`));
                    if (known) {
                        sendError(res, known.status, known.code, message, { details: { refusal: known.prefix } });
                        return;
                    }
                    // The package-scoped name resolver's refusal (two holders,
                    // nothing picks one) carries its own conflict envelope.
                    if (err?.code === 'RESOURCE_CONFLICT' && err?.status === 409) {
                        sendError(res, 409, 'RESOURCE_CONFLICT', message);
                        return;
                    }
                    throw err;
                }
                const resolved = result?.resolved;
                if (!resolved) {
                    sendError(res, 501, 'NOT_IMPLEMENTED',
                        'The email service on this deployment does not report which version of the template it rendered, '
                        + 'so the preview cannot be labelled and is not answered.');
                    return;
                }
                sendOk(res, {
                    subject: result.subject,
                    html: result.html,
                    text: result.text,
                    version: resolved.version,
                    locale: resolved.locale,
                    ...(resolved.publishVerdict ? { publishVerdict: resolved.publishVerdict } : {}),
                });
            } catch (error: any) {
                if (answerNotReady(res, error)) return;
                sendServerFault(res, 500, 'INTERNAL_ERROR', 'The email template could not be rendered.', error);
            }
        },
        metadata: {
            summary: 'Preview an email template: render it with sample values through the send-time renderer, without sending',
            tags: ['email'],
        },
    });
}

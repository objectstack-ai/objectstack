// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40711] The webhook test send: one test delivery to a stored webhook's URL,
 * pressed from its record in Setup, so an administrator wiring a webhook to an
 * outside system (an ERP and the like) can see whether the receiver takes it
 * before a real record change fires. Item 1 of the maintainer's ruling on
 * #39526 (letter D): through the existing outbox, egress guard, signing and
 * entitlement, never a hand-built request.
 *
 * ## One delivery, on the path every webhook delivery takes
 *
 * The send is ONE row on the messaging service's outbound-HTTP outbox
 * (`MessagingService.enqueueHttp`, ADR-0018 M3), built from the stored webhook
 * the way the auto-enqueuer builds a real one: the stored URL, method and
 * timeout, the signing key and the custom header map dereferenced from their
 * encrypted columns through the same two seams (`resolveWebhookSecret`,
 * `resolveWebhookHeaders`), and the webhook's own organization on the row. The
 * outbox signs it at enqueue, the dispatcher sends it through the egress guard
 * the plugin installs, and its row lands in HTTP Deliveries like any other.
 * Nothing here opens a socket. The row is `source: 'webhook'` with the webhook
 * as its `refId`, so it is partitioned, listed and redelivered as that
 * webhook's.
 *
 * ## The test body is synthetic, and says so (the builder's ruling)
 *
 * The ruling leaves the payload design to the builder: a synthetic body or a
 * real-looking one. Synthetic, because a real-looking body is one a receiver
 * acts on: an ERP that creates an order from each `data.record.created` would
 * create a bogus order from a convincing copy. So the body keeps the envelope
 * keys every delivery carries (`object`, `recordId`, `action`, `timestamp`)
 * with values no record event has (`action: 'test'`, `recordId: null`), and
 * names itself a test twice: `type: 'webhook.test'` and `test: true`. The
 * label, which the dispatcher sends as the `X-Objectstack-Event` header, is
 * `webhook.test`, so a receiver routing on the header sees it too. The record
 * fields a real event carries (`after`, `changes`) are absent: the test proves
 * the endpoint, the signature and the headers, not a record shape.
 *
 * ## What it refuses before anything is enqueued
 *
 * A webhook that cannot send at all is refused `409 RESOURCE_CONFLICT`, naming
 * the cause and the fix, exactly where the auto-enqueuer would park it: a
 * signing key or header map that is stored but does not come back, either
 * credential still in the retired cleartext form, or the retired method GET.
 * ⛔ It never sends unsigned or without its headers: a test that went out
 * unsigned would tell the administrator the endpoint works when every real
 * delivery is being parked. Unlike the auto-enqueuer it does not write a
 * parked row for these: the administrator is right there and reads the
 * refusal.
 *
 * An inactive webhook IS tested. `active` is the switch for real deliveries,
 * and checking the endpoint before switching a new webhook on is the case this
 * button exists for; the test sends nothing a record change would.
 *
 * ## The answer waits for the first attempt, bounded
 *
 * `enqueueHttp` wakes the dispatcher at once, so the first attempt normally
 * finishes within the webhook's own timeout. The door reads the row until an
 * attempt has finished or the bound passes (the webhook's timeout, or the
 * dispatcher's 15s default, plus a margin, capped at
 * {@link WEBHOOK_TEST_WAIT_CAP_MS}) and answers the row's state with an
 * `outcome`: `delivered`, `not_delivered` (the receiver's status code or the
 * transport error is on the answer; a retryable failure keeps retrying on the
 * outbox's schedule, as any delivery does), or `sending` when no attempt
 * finished in time. The row is read under the explicit system opt-in and the
 * caller's admitted organization, as the redeliver door reads it.
 */

import { randomUUID } from 'node:crypto';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@objectstack/service-messaging';
import type { EnqueueHttpInput } from '@objectstack/service-messaging';
import {
    WEBHOOK_OBJECT,
    isWebhookSecretUnresolvable,
    readLegacySecret,
    resolveWebhookSecret,
} from './webhook-secret.js';
import { WebhookHeadersUnresolvableError, readLegacyHeaders, resolveWebhookHeaders } from './webhook-headers.js';

/** The label a test delivery carries: its `X-Objectstack-Event` header and its `type`. */
export const WEBHOOK_TEST_LABEL = 'webhook.test';

/** The `dedup_key` prefix of a test delivery: each press is its own delivery, never collapsed. */
export const WEBHOOK_TEST_DEDUP_PREFIX = 'webhook-test:';

/**
 * What the door answers, with `500 INTERNAL_ERROR`, for a failure that reached
 * no answer. A fixed sentence: ⛔ the thrown error's text never goes on the
 * answer (the door logs it on the server instead).
 */
export const WEBHOOK_TEST_INTERNAL_ERROR_MESSAGE =
    'The webhook test could not be sent because of a server error. The server log has the cause.';

/** The refusal for a caller admitted with no active organization. */
export const WEBHOOK_TEST_NO_ORGANIZATION_MESSAGE =
    'Sending a webhook test needs an active organization: switch to the organization that owns the webhook and try again.';

/** The longest the door waits for the first attempt, whatever the webhook's timeout says. */
export const WEBHOOK_TEST_WAIT_CAP_MS = 20_000;

/** Added to the timeout: the dispatcher's claim and the row's write-back. */
const WAIT_MARGIN_MS = 2_000;

/** How often the row is read while the door waits. */
const POLL_INTERVAL_MS = 250;

/** The outbox table a delivery row lives in (`@objectstack/service-messaging`'s `HttpDelivery`). */
const HTTP_DELIVERY_OBJECT = 'sys_http_delivery';

/** The methods a webhook can no longer send with, as the auto-enqueuer parks them. */
const RETIRED_WEBHOOK_METHODS: ReadonlySet<string> = new Set(['GET']);

/**
 * The explicit system opt-in both reads run under: the caller holds no member
 * grant on either system table, and the reach is the `tenantId` on the query,
 * the organization the entitlement gate admitted the caller in (as the
 * redeliver door's reads, `sql-http-outbox.ts` `redeliver`).
 */
const SYSTEM_CTX = { isSystem: true } as const;

/** The slice of a plugin logger the test send reports faults to. */
export interface WebhookTestLogger {
    warn?(message: string, meta?: Record<string, unknown>): void;
}

/** The slice of the messaging service the test send uses. */
export interface WebhookTestOutbox {
    isHttpDeliveryReady(): boolean;
    enqueueHttp(input: EnqueueHttpInput): Promise<string>;
}

export interface WebhookTestSendInput {
    readonly engine: IDataEngine;
    readonly messaging: WebhookTestOutbox;
    /** The stored webhook to test, from the request body. */
    readonly webhookId: string;
    /** The organization the entitlement gate admitted the caller in: the reach of both reads. */
    readonly tenantId: string | undefined;
    /** The subscriptions object, when a host renamed it (the auto-enqueuer's option). */
    readonly subscriptionsObject?: string;
    /**
     * Where a fault the answer does not carry is reported: a credential read
     * that throws something other than its typed refusal, and a read-back of
     * the delivery row that throws. The answer stays what it is; the cause
     * reaches the server log.
     */
    readonly logger?: WebhookTestLogger;
    /** Test seams: the clock, the id source, the wait bound and the sleep between reads. */
    readonly now?: () => Date;
    readonly newId?: () => string;
    readonly waitMs?: number;
    readonly sleep?: (ms: number) => Promise<void>;
}

/** The delivery state the door answers once a test is enqueued. */
export interface WebhookTestResult {
    readonly id: string;
    readonly status: string;
    readonly attempts: number;
    readonly responseCode: number | null;
    readonly error: string | null;
    readonly outcome: 'delivered' | 'not_delivered' | 'sending';
}

/** What the door answers: a status and the `{ success, data | error }` envelope. */
export type WebhookTestAnswer =
    | { readonly status: 200; readonly body: { success: true; data: WebhookTestResult } }
    | {
        readonly status: 403 | 404 | 409 | 503;
        readonly body: { success: false; error: { code: string; message: string } };
    };

const refusal = (
    status: 403 | 404 | 409 | 503,
    code: string,
    message: string,
): WebhookTestAnswer => ({ status, body: { success: false, error: { code, message } } });

/**
 * Send one test delivery for the stored webhook `webhookId`, or refuse. The
 * caller has already been admitted (signed in, past the authentication-policy
 * gate, entitled to administer webhooks) and has read a non-blank id.
 *
 * Throws only for a failure that reached no answer (an engine read or the
 * enqueue failing): the door answers that `500`.
 */
export async function sendWebhookTest(input: WebhookTestSendInput): Promise<WebhookTestAnswer> {
    const { engine, messaging, webhookId, tenantId } = input;
    const object = input.subscriptionsObject ?? WEBHOOK_OBJECT;

    // The test door sends only for a webhook of the caller's active
    // organization: with no organization admitted there is no scope to read
    // in, so the caller is refused before anything is read or sent.
    if (typeof tenantId !== 'string' || tenantId.length === 0) {
        return refusal(403, 'PERMISSION_DENIED', WEBHOOK_TEST_NO_ORGANIZATION_MESSAGE);
    }

    if (!messaging.isHttpDeliveryReady()) {
        return refusal(503, 'SERVICE_UNAVAILABLE',
            'Webhook test sends are unavailable: this server has no delivery queue for outgoing HTTP calls '
            + '(no data engine, or reliable delivery is switched off), so no webhook delivers here either.');
    }

    // The reach rides the query bag as a driver-level scope, spread as the
    // redeliver door's reads spread it (`sql-http-outbox.ts`, `redeliver`).
    const scope = { tenantId };
    const row = (await engine.findOne(object, { where: { id: webhookId }, ...scope }, { context: SYSTEM_CTX })) as
        | Record<string, unknown>
        | null;
    if (!row || typeof row.id !== 'string') {
        return refusal(404, 'RESOURCE_NOT_FOUND', `Webhook '${webhookId}' not found.`);
    }
    const name = typeof row.name === 'string' && row.name.length > 0 ? row.name : row.id;
    const definition = parseDefinition(row.definition_json);

    const method = String(row.method ?? definition.method ?? 'POST').toUpperCase();
    if (RETIRED_WEBHOOK_METHODS.has(method)) {
        return refusal(409, 'RESOURCE_CONFLICT',
            `Webhook '${name}' is stored with HTTP method ${method}, which a webhook can no longer use: every `
            + `delivery sends its event as the request body and a ${method} request carries none, so this webhook `
            + 'sends nothing, a test included. Edit the webhook and set its method to POST, PUT, PATCH or DELETE.');
    }

    // Any failure to recover a stored credential refuses the test, as it drops
    // the subscription in the auto-enqueuer (`attachSecret` / `attachHeaders`
    // catch every throw): a test must never go out unsigned, or without the
    // headers the real deliveries would carry. The typed refusals carry their
    // own remedy; any other throw (the engine's own fail-closed read) is named
    // by credential only, its message kept off the wire.
    let signingSecret: string | undefined;
    let headers: Record<string, string> | undefined;
    try {
        signingSecret = await resolveWebhookSecret(engine, row as { id: string }, object);
    } catch (err) {
        const typed = isWebhookSecretUnresolvable(err);
        if (!typed) reportCredentialFault(input.logger, row.id, 'signing secret', err);
        return refusal(409, 'RESOURCE_CONFLICT', unresolvableMessage(name, 'signing secret', err, typed));
    }
    try {
        headers = await resolveWebhookHeaders(engine, row as { id: string }, object);
    } catch (err) {
        const typed = isHeadersUnresolvable(err);
        if (!typed) reportCredentialFault(input.logger, row.id, 'custom headers', err);
        return refusal(409, 'RESOURCE_CONFLICT', unresolvableMessage(name, 'custom headers', err, typed));
    }
    // [#7799, #7986] A credential still in the retired cleartext form is
    // refused at delivery, never read: the auto-enqueuer parks such a webhook,
    // so a test that sent would prove a path no real delivery takes.
    if (signingSecret === undefined && readLegacySecret(row.definition_json)) {
        return refusal(409, 'RESOURCE_CONFLICT', legacyCleartextMessage(name, 'signing secret'));
    }
    if (headers === undefined && readLegacyHeaders(row.definition_json)) {
        return refusal(409, 'RESOURCE_CONFLICT', legacyCleartextMessage(name, 'custom headers'));
    }

    const testId = (input.newId ?? randomUUID)();
    const timestamp = (input.now ?? (() => new Date()))().toISOString();
    const objectName = typeof row.object_name === 'string' && row.object_name.length > 0 ? row.object_name : null;
    const timeoutMs = typeof definition.timeoutMs === 'number' ? definition.timeoutMs : undefined;
    const organizationId = typeof row.organization_id === 'string' && row.organization_id.length > 0
        ? row.organization_id
        : undefined;

    const deliveryId = await messaging.enqueueHttp({
        source: 'webhook',
        refId: row.id,
        // [#40712] A test send is listed on the webhook's record like its real deliveries.
        webhookId: row.id,
        dedupKey: `${WEBHOOK_TEST_DEDUP_PREFIX}${testId}`,
        label: WEBHOOK_TEST_LABEL,
        url: String(row.url),
        method,
        ...(headers ? { headers } : {}),
        ...(signingSecret ? { signingSecret } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(organizationId ? { organizationId } : {}),
        payload: {
            id: testId,
            type: WEBHOOK_TEST_LABEL,
            test: true,
            webhook: { id: row.id, name },
            object: objectName,
            recordId: null,
            action: 'test',
            timestamp,
        },
    });

    const waitMs = input.waitMs
        ?? Math.min((timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS) + WAIT_MARGIN_MS, WEBHOOK_TEST_WAIT_CAP_MS);
    const result = await readFirstAttempt(engine, deliveryId, tenantId, waitMs, input.sleep ?? defaultSleep, input.logger);
    return { status: 200, body: { success: true, data: result } };
}

/**
 * Read the delivery row until an attempt has finished or `waitMs` passes, and
 * answer its state. A row never found (an outbox that is not the engine's
 * table) answers `pending` and `sending`: the row is in HTTP Deliveries.
 * A read that throws counts as not found: the delivery is already queued, so
 * the test HAS been sent, and the answer says `sending`, not a server error.
 */
async function readFirstAttempt(
    engine: IDataEngine,
    deliveryId: string,
    tenantId: string | undefined,
    waitMs: number,
    sleep: (ms: number) => Promise<void>,
    logger: WebhookTestLogger | undefined,
): Promise<WebhookTestResult> {
    const deadline = Date.now() + waitMs;
    const scope = { tenantId };
    let row: Record<string, unknown> | null = null;
    let readBackReported = false;
    for (;;) {
        try {
            row = (await engine.findOne(
                HTTP_DELIVERY_OBJECT,
                { where: { id: deliveryId }, ...scope },
                { context: SYSTEM_CTX },
            )) as Record<string, unknown> | null;
        } catch (err) {
            if (!readBackReported) {
                readBackReported = true;
                logger?.warn?.('[webhook-outbox] test sent, but its delivery row could not be read back', {
                    deliveryId,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            row = null;
        }
        if (row && attemptFinished(row)) break;
        if (Date.now() >= deadline) break;
        await sleep(Math.min(POLL_INTERVAL_MS, Math.max(0, deadline - Date.now())));
    }
    const status = typeof row?.status === 'string' ? row.status : 'pending';
    const attempts = typeof row?.attempts === 'number' ? row.attempts : 0;
    const responseCode = typeof row?.response_code === 'number' ? row.response_code : null;
    const error = typeof row?.error === 'string' && row.error.length > 0 ? row.error : null;
    const outcome = status === 'success'
        ? 'delivered'
        : row && attemptFinished(row) ? 'not_delivered' : 'sending';
    return { id: deliveryId, status, attempts, responseCode, error, outcome };
}

/** An attempt has finished: the row is terminal, or back to `pending` with an attempt counted (a retry). */
function attemptFinished(row: Record<string, unknown>): boolean {
    const status = row.status;
    if (status === 'success' || status === 'failed' || status === 'dead') return true;
    return status === 'pending' && typeof row.attempts === 'number' && row.attempts > 0;
}

function parseDefinition(definitionJson: unknown): Record<string, unknown> {
    if (typeof definitionJson !== 'string' || definitionJson.length === 0) return {};
    try {
        const parsed = JSON.parse(definitionJson);
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

function isHeadersUnresolvable(err: unknown): boolean {
    return err instanceof WebhookHeadersUnresolvableError;
}

function unresolvableMessage(name: string, credential: string, err: unknown, typed: boolean): string {
    const lead = `Webhook '${name}' cannot send, so no test was sent: `;
    if (typed) return lead + (err as Error).message;
    return lead + `its stored ${credential} could not be read back, so every delivery of this webhook is held `
        + `rather than sent without it. Re-enter the webhook's ${credential}, or clear the field if it should have none.`;
}

/** A credential read that threw something other than its typed refusal: the cause goes to the server log. */
function reportCredentialFault(logger: WebhookTestLogger | undefined, webhookId: string, credential: string, err: unknown): void {
    logger?.warn?.(`[webhook-outbox] test refused: the webhook's ${credential} could not be read back`, {
        webhookId,
        error: err instanceof Error ? err.message : String(err),
    });
}

function legacyCleartextMessage(name: string, credential: string): string {
    return `Webhook '${name}' still keeps its ${credential} in the retired cleartext form, which a delivery `
        + `never reads, so this webhook sends nothing, a test included. Re-save the webhook's ${credential} `
        + 'in its own field.';
}

function defaultSleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

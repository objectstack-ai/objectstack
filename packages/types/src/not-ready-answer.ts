// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "The environment is still starting": one answer at every door.
 *
 * ## What the declaration means
 *
 * A producer that refuses a request because its environment is not ready yet
 * (the environment resolver, a kernel manager still warming a kernel) throws an
 * error declaring status `503` and a positive `retryAfterSeconds`. The answer
 * tells the caller two things: the request was NOT executed, and it may be sent
 * again after that many seconds, a write included.
 *
 * "Not executed" is the producer's promise, and no door can check it. ⛔ A
 * producer that may already have written something, such as a hook or an action
 * body calling out to a slow service, must not throw this shape. A sandboxed
 * body cannot: `retryAfterSeconds` is not one of the members the sandbox lets
 * through. A store fault that answers `503` declares no `retryAfterSeconds`, so
 * it never reads as this answer.
 *
 * ## What goes on the wire
 *
 * The body carries `retryable: true`, `retryStrategy: 'retry_after'` and
 * `retryAfterSeconds` (`ApiErrorSchema`), at the top level of the flat `/data`
 * envelope and under `error` in the nested one, and the response carries the
 * standard `Retry-After` header with the same number. `code` is decided as for
 * any other `503`: this adds none.
 *
 * Two halves, one per question. {@link declaredNotReady} reads the THROW, where
 * a body is built. {@link applyRetryAfter} reads the BODY, where one is sent,
 * so the header cannot disagree with the field beside it.
 */

/** The three `ApiErrorSchema` members a not-ready answer carries. */
export interface NotReadyAnswerFields {
    retryable: true;
    retryStrategy: 'retry_after';
    retryAfterSeconds: number;
}

/** A finite, positive number of seconds, rounded up to the whole second `Retry-After` takes. */
function wholeSeconds(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.ceil(value) : undefined;
}

/**
 * The retry fields a thrown value declares, or `undefined` when it does not say
 * the environment is not ready. The status is read in both spellings the doors
 * read (`status`, then `statusCode`) and must be exactly `503`: a `429` is a
 * quota the caller spent, and says so in its own `details`.
 */
export function declaredNotReady(error: unknown): NotReadyAnswerFields | undefined {
    if (error === null || typeof error !== 'object') return undefined;
    const thrown = error as { status?: unknown; statusCode?: unknown; retryAfterSeconds?: unknown };
    const status = typeof thrown.status === 'number' ? thrown.status : thrown.statusCode;
    if (status !== 503) return undefined;
    const retryAfterSeconds = wholeSeconds(thrown.retryAfterSeconds);
    return retryAfterSeconds === undefined
        ? undefined
        : { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds };
}

/**
 * The same fields read back off an error body, in either envelope, for a door
 * that re-dresses a classified answer in another one. `undefined` unless the
 * body says `retryable: true` and for how long.
 */
export function notReadyFieldsOf(body: unknown): NotReadyAnswerFields | undefined {
    if (body === null || typeof body !== 'object') return undefined;
    const record = body as { retryable?: unknown; retryAfterSeconds?: unknown; error?: unknown };
    if (record.retryable === true) {
        const retryAfterSeconds = wholeSeconds(record.retryAfterSeconds);
        if (retryAfterSeconds !== undefined) return { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds };
    }
    return typeof record.error === 'object' ? notReadyFieldsOf(record.error) : undefined;
}

/**
 * Set `Retry-After` on the response about to carry `body`, when the body says
 * how long to wait. Every exit that sends an error body asks this beside
 * `answerVariesByLanguage`. `header` is optional for the reason
 * `EnvelopeResponse.header` is: a capturing sink has no response to mark.
 */
export function applyRetryAfter(
    res: { header?(name: string, value: string): unknown },
    body: unknown,
): void {
    const fields = notReadyFieldsOf(body);
    if (fields) res.header?.('Retry-After', String(fields.retryAfterSeconds));
}

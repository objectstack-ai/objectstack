// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The JSON body of a request to one of this package's own Hono routes —
 * parsed, `{}` when there is none, or the refusal message when it was declared
 * as JSON and does not parse (#23914). Module-private: not exported from this
 * package's entry.
 *
 * It answers a MESSAGE, never a response: each route builds the `400` body
 * itself, in its own module, where `scripts/check-route-envelope.mjs` counts
 * every body a plugin-route module builds.
 *
 * ## The defect
 *
 * Each route read its body as `try { body = await c.req.json() } catch { body = {} }`,
 * so a truncated or garbled body was handled exactly like no body: the route
 * then answered for a request the client never sent, such as
 * `400 "package_id is required"` for a body that carried `package_id` and a
 * missing brace. The HTTP transports (`@objectstack/plugin-hono-server`,
 * `@objectstack/hono`) had the same swallow and refuse it the same way now,
 * with the same `code` and the same message words.
 *
 * ## What a reading answers
 *
 * - A body that parses: that value, as before. `c.req.json()` is asked first,
 *   exactly as before, so every input it accepted is accepted unchanged.
 * - A body that does not parse, sent as `application/json` (matched
 *   case-insensitively) and not blank: `400 INVALID_REQUEST` (a code on
 *   `ERROR_CODE_LEDGER`) in the declared envelope. The message names the parse
 *   failure and never echoes the body.
 * - No body, a blank one, or one that does not declare JSON: `{}`, as before.
 *   These routes are JSON doors and nothing sends them another media type;
 *   narrowing that is not this change.
 *
 * ## A route with a bound of its own (#47976)
 *
 * The transport bounds every body at one limit (10 MiB unless the operator sets
 * another). A route that takes a whole package states a bound of its own, and
 * its body is read through the reader the transport puts on the context
 * (`READ_BODY_WITHIN`, `plugin-hono-server` `body-limit.ts`): a declared length
 * over the bound is refused unread, an undeclared one once it passes it. The
 * operator's limit holds where it is higher. A host whose transport offers no
 * such reader reads the body under that host's own limit, as before.
 */

/**
 * `ok: false` is answered `400` with the registered code `INVALID_REQUEST`
 * (`ERROR_CODE_LEDGER`) and this `message`, in the declared envelope, or, for a
 * body over the route's own bound (`tooLarge`), `413` with `PAYLOAD_TOO_LARGE`.
 */
export type JsonBodyReading =
    | { readonly ok: true; readonly body: any }
    | { readonly ok: false; readonly message: string; readonly tooLarge?: true };

const MALFORMED_JSON_BODY_MESSAGE =
    'The request body could not be parsed as JSON (it was sent as application/json). It was refused rather than '
    + 'read as an empty body: send a well-formed JSON document, or no body at all.';

const UNREADABLE_BODY_MESSAGE = 'The request body could not be read. It was refused rather than read as an empty body.';

/**
 * The bound `POST /api/v1/marketplace/install-local` reads a package under:
 * 32 MiB. Twice what ObjectOS Cloud lets anyone publish (16 MiB), so an app from
 * the catalog is never too large for a runtime that installs it from a file.
 */
export const MAX_INSTALL_BODY_BYTES = 32 * 1024 * 1024;

/** The context key of the transport's bounded reader. Spelled here because this package does not depend on the transport. */
const READ_BODY_WITHIN = 'readBodyWithin';

const mib = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;

function tooLargeMessage(c: any, bound: number): string {
    const declared = Number(c.req.header('content-length'));
    const size = Number.isFinite(declared) && declared > bound ? `is ${mib(declared)} (${declared} bytes)` : 'is larger than that';
    return `This endpoint accepts a request body of up to ${mib(bound)} (${bound} bytes), and this one ${size}. Nothing was `
        + 'installed or written. Send a smaller package, or ask the operator of this server to raise the limit with '
        + 'OS_HTTP_MAX_BODY_BYTES.';
}

/** What the text of a body sent as `contentType` reads as. */
function readingOf(text: string, contentType: unknown): JsonBodyReading {
    try {
        return { ok: true, body: JSON.parse(text) };
    } catch {
        const declaresJson = String(contentType ?? '').toLowerCase().includes('application/json');
        return !declaresJson || text.trim() === '' ? { ok: true, body: {} } : { ok: false, message: MALFORMED_JSON_BODY_MESSAGE };
    }
}

/** The body as {@link readJsonRequestBody} reads it, held to `maxBytes` rather than to the transport's limit. */
export async function readJsonRequestBodyWithin(c: any, maxBytes: number): Promise<JsonBodyReading> {
    const read: unknown = typeof c.get === 'function' ? c.get(READ_BODY_WITHIN) : undefined;
    const bytes: Promise<Uint8Array> | undefined = typeof read === 'function' ? read(maxBytes) : undefined;
    if (bytes === undefined) return readJsonRequestBody(c);
    try {
        return readingOf(new TextDecoder().decode(await bytes), c.req.header('content-type'));
    } catch (err) {
        const refused = err as { code?: unknown; maxBytes?: unknown } | undefined;
        if (refused?.code === 'PAYLOAD_TOO_LARGE' && typeof refused.maxBytes === 'number') {
            return { ok: false, tooLarge: true, message: tooLargeMessage(c, refused.maxBytes) };
        }
        return { ok: false, message: UNREADABLE_BODY_MESSAGE };
    }
}

export async function readJsonRequestBody(c: any): Promise<JsonBodyReading> {
    try {
        return { ok: true, body: await c.req.json() };
    } catch {
        const declaresJson = String(c.req.header('content-type') ?? '').toLowerCase().includes('application/json');
        if (!declaresJson) return { ok: true, body: {} };
        // Hono's `json()` is `text()` then `JSON.parse`, and caches the text
        // it read, so this is the same bytes, not a second read of the stream.
        let text: string;
        try {
            text = await c.req.text();
        } catch {
            return { ok: false, message: UNREADABLE_BODY_MESSAGE };
        }
        if (text.trim() === '') return { ok: true, body: {} };
        return { ok: false, message: MALFORMED_JSON_BODY_MESSAGE };
    }
}

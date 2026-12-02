// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38894, ruling A] A declared `type: 'api'` action delivers a FILE through
 * the REST action door.
 *
 * The action doors answer JSON envelopes, and a target that answered `2xx`
 * with anything else was refused as the door's own `502`
 * (`apiActionNonJsonAnswerError`, `action-execution.ts`). The ruling keeps
 * that refusal for every answer but one: a `2xx` NON-JSON answer that carries
 * `Content-Disposition: attachment` (RFC 6266) is a file the target meant the
 * caller to save, and the REST door relays it byte for byte
 * ({@link isRelayableAttachmentAnswer}).
 *
 * ## What stays exactly as before
 *
 * - **A JSON answer, whatever its disposition.** A target that answers
 *   `application/json` or a `+json` type under `attachment` (the data export
 *   with `format=json` is one) keeps the JSON path: parsed, enveloped, its
 *   `data` unwrapped. Only an answer the door used to refuse `502` changes.
 * - **A null-body status** (`204`, `205`): there is no file to relay, and the
 *   answer takes the JSON path as it always did (an empty body is `null`).
 *
 * ## What is relayed
 *
 * - The target's status (any `2xx`) and its body, byte for byte.
 * - Four of its headers, each only when the target sent it, as it sent it:
 *   `Content-Type`, `Content-Disposition`, `Cache-Control` and
 *   `X-Content-Type-Options` ({@link API_FORWARD_ATTACHMENT_HEADERS}). Nothing
 *   else of the target's answer crosses, as on the JSON relay; the
 *   credential-rotation headers keep their own rule (`forwardApiAction`).
 *
 * ## Which doors relay it
 *
 * The REST door only (`POST /actions/...`, the console's and the SDK's door).
 * The MCP `run_action` door keeps the `502`: a tool result is JSON text, and a
 * file has no place in it. The host door (`dispatchAction`) keeps it too: its
 * answer is a `{ status, body }` value, not an HTTP response. The decision is
 * made per door by the caller of `forwardApiAction` (`action-dispatch.ts`).
 *
 * ## The size bound: buffered, at most {@link API_FORWARD_ATTACHMENT_MAX_BYTES}
 *
 * The door has always read the target's whole answer into memory before it
 * answers (the JSON relay parses it). A file is read the same way, as bytes,
 * and bounded: a declared `Content-Length` over the bound is refused unread,
 * and a body with no declared length is counted while it is read and refused
 * once it passes the bound, its source cancelled. Exactly the bound is relayed.
 * The refusal is the door's `502` ({@link apiActionAttachmentTooLargeError}):
 * the target answered, and the door could not carry that answer. Buffered,
 * not streamed, because the standalone server's writer sends a body in one
 * piece anyway (`sendWebResponse`), and because the invocation row and the
 * answer's status are settled before the first byte leaves.
 */

/** The largest file the REST action door relays: 32 MiB. */
export const API_FORWARD_ATTACHMENT_MAX_BYTES = 32 * 1024 * 1024;

/** The target's answer headers a relayed file keeps, each only when the target sent it. */
export const API_FORWARD_ATTACHMENT_HEADERS: readonly string[] = [
    'content-type',
    'content-disposition',
    'cache-control',
    'x-content-type-options',
];

/** The `2xx` statuses that carry no body (RFC 9110): no file to relay. */
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([204, 205]);

/** A target's `2xx` file answer, as the REST door relays it. */
export interface ApiActionAttachmentAnswer {
    status: number;
    bytes: Uint8Array<ArrayBuffer>;
    /** {@link API_FORWARD_ATTACHMENT_HEADERS}, lower-case, each only when the target sent it. */
    headers: Record<string, string>;
}

/**
 * `true` when a `Content-Disposition` value's disposition type is
 * `attachment` (RFC 6266 section 4.2: the type is the token before the first
 * `;`, compared case-insensitively). `inline`, any other type and an absent
 * header are not.
 */
export function isAttachmentDisposition(value: string | null | undefined): boolean {
    if (typeof value !== 'string') return false;
    return value.split(';', 1)[0].trim().toLowerCase() === 'attachment';
}

/**
 * `true` when a `Content-Type` value names JSON: `application/json`, or any
 * `+json` structured-syntax type (RFC 6839). Parameters are ignored; an
 * absent value is not JSON.
 */
export function isJsonMediaType(value: string | null | undefined): boolean {
    if (typeof value !== 'string') return false;
    const media = value.split(';', 1)[0].trim().toLowerCase();
    return media === 'application/json' || media.endsWith('+json');
}

/**
 * `true` for the one answer the REST door relays as a file: a `2xx` status
 * that carries a body, a `Content-Disposition` of type `attachment`, and a
 * `Content-Type` that is not JSON. Every other answer takes the path it took
 * before.
 */
export function isRelayableAttachmentAnswer(res: Response): boolean {
    return res.status >= 200 && res.status < 300
        && !NULL_BODY_STATUSES.has(res.status)
        && isAttachmentDisposition(res.headers.get('content-disposition'))
        && !isJsonMediaType(res.headers.get('content-type'));
}

/**
 * Read a target's file answer under `maxBytes`
 * ({@link API_FORWARD_ATTACHMENT_MAX_BYTES}). `null` when it is over the
 * bound; nothing past the bound is read.
 */
export async function readForwardAttachment(
    res: Response,
    maxBytes: number = API_FORWARD_ATTACHMENT_MAX_BYTES,
): Promise<ApiActionAttachmentAnswer | null> {
    const declared = Number(res.headers.get('content-length') ?? Number.NaN);
    if (Number.isFinite(declared) && declared > maxBytes) {
        await res.body?.cancel().catch(() => undefined);
        return null;
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => undefined);
                return null;
            }
            chunks.push(value);
        }
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    const headers: Record<string, string> = {};
    for (const name of API_FORWARD_ATTACHMENT_HEADERS) {
        const value = res.headers.get(name);
        if (value !== null) headers[name] = value;
    }
    return { status: res.status, bytes, headers };
}

/** The `502` sentence for a file answer over {@link API_FORWARD_ATTACHMENT_MAX_BYTES}. */
export function apiActionAttachmentTooLargeError(actionName: string, status: number): string {
    return (
        `Action '${actionName}' — its target answered HTTP ${status} with a file larger than the action door ` +
        `relays (${API_FORWARD_ATTACHMENT_MAX_BYTES} bytes). The file was not delivered. Call the target ` +
        `directly to download a file this large.`
    );
}

/**
 * The REST door's HTTP answer for a relayed file: the target's status, bytes
 * and kept headers, after the credential-rotation headers the forward relays
 * (one line per `Set-Cookie`).
 */
export function apiActionAttachmentResponse(
    file: ApiActionAttachmentAnswer,
    relayed: Record<string, string | string[]> = {},
): Response {
    const headers = new Headers();
    for (const [name, value] of Object.entries(relayed)) {
        if (Array.isArray(value)) for (const line of value) headers.append(name, line);
        else headers.set(name, value);
    }
    for (const [name, value] of Object.entries(file.headers)) headers.set(name, value);
    // The read's own buffer, not a copy: nothing else holds it.
    return new Response(file.bytes, { status: file.status, headers });
}

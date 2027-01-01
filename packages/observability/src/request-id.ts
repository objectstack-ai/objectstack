// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The request id: what an id may look like, where it comes from, and how one
 * is made.
 *
 * It lives here because two layers need the one rule: the HTTP transport
 * (`@objectstack/plugin-hono-server`), which gives every request its id, and
 * the runtime dispatcher, which makes one only on a transport that did not.
 */

/**
 * The longest id accepted. An id is stored as well as echoed (`request_id` on
 * `sys_setting_audit` and `sys_platform_setting_audit` holds 128 characters),
 * and a value longer than its column refuses the whole audit row. So an id is
 * accepted only when it fits everywhere it is stored.
 */
const MAX_REQUEST_ID_LENGTH = 128;

/**
 * Allowed characters in a request id: alphanumerics plus `-_.:`.
 * Rejects whitespace, control chars, anything that could interfere
 * with header serialization or log parsing.
 */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;

/** `value` as an id, or `undefined` when it is not one. Never shortened. */
function asRequestId(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > MAX_REQUEST_ID_LENGTH) return undefined;
    return REQUEST_ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

/**
 * Extract a request id from incoming headers, validating shape. If
 * the header is missing, malformed or too long, returns `undefined` and the
 * caller should mint one via {@link generateRequestId}.
 *
 * Header lookup is case-insensitive — adapters normalize differently.
 */
export function extractRequestId(headers: unknown): string | undefined {
    if (!headers || typeof headers !== 'object') return undefined;
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
        if (k.toLowerCase() !== 'x-request-id') continue;
        return asRequestId(Array.isArray(v) ? v[0] : v);
    }
    return undefined;
}

/**
 * Mint a fresh request id. Uses `crypto.randomUUID()` when available
 * (Node 16+, modern browsers, edge runtimes); falls back to a
 * timestamp+random suffix otherwise so the function is universally
 * callable.
 *
 * Format is `req_<hex>`; the prefix makes it obvious in logs that the
 * id was minted by this layer (vs. propagated from a client).
 */
export function generateRequestId(): string {
    const g: { randomUUID?: () => string } | undefined =
        (globalThis as unknown as { crypto?: { randomUUID?: () => string } }).crypto;
    if (g && typeof g.randomUUID === 'function') {
        return `req_${g.randomUUID().replace(/-/g, '')}`;
    }
    const t = Date.now().toString(36);
    const r = Math.random().toString(36).slice(2, 12);
    return `req_${t}${r}`;
}

/**
 * Return the incoming request id if valid, otherwise mint one.
 *
 * A host's own `generate` is held to the same rule as a caller's id: a value
 * that is not a valid id, or a generator that throws, gives way to
 * {@link generateRequestId}, so a generator can neither fail a request nor
 * hand on an id that does not fit where it is stored.
 */
export function resolveRequestId(
    headers: unknown,
    generate: () => string = generateRequestId,
): string {
    const incoming = extractRequestId(headers);
    if (incoming !== undefined) return incoming;
    let made: string | undefined;
    try {
        made = asRequestId(generate());
    } catch {
        made = undefined;
    }
    return made ?? generateRequestId();
}

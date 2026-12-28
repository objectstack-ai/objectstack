// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The request's headers as the Web `Headers` the session read takes: the
 * shape the identity step hands the same read (adapters deliver a `Headers`
 * or a plain record whose values may be arrays).
 */
export function sessionHeadersOf(input: unknown): Headers {
    if (input instanceof Headers) return input;
    const headers = new Headers();
    if (!input || typeof input !== 'object') return headers;
    const entries = typeof (input as { entries?: unknown }).entries === 'function'
        ? [...(input as { entries(): Iterable<[unknown, unknown]> }).entries()]
        : Object.entries(input as Record<string, unknown>);
    for (const [name, value] of entries) {
        if (value === undefined || value === null) continue;
        headers.set(String(name), Array.isArray(value) ? value.join(',') : String(value));
    }
    return headers;
}

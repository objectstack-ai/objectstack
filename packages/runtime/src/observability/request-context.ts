// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Request correlation primitives.
 *
 * Two concerns:
 *
 *   1. **Request IDs.** Every request gets a stable id that is echoed back
 *      via `X-Request-Id`, threaded into log records, and (where the host
 *      asks for it) made available to handlers via `req.requestId`. The id
 *      comes from the incoming `X-Request-Id` header when present and
 *      well-formed, otherwise we mint a fresh one. The rule lives in
 *      `@objectstack/observability`, where the HTTP transport reads it too;
 *      it is re-exported here.
 *
 *   2. **W3C Trace Context.** When clients pass `traceparent` per
 *      <https://www.w3.org/TR/trace-context/>, we surface the parsed
 *      `traceId` / `spanId` / `sampled` triple so the host can attach it
 *      to its OTel SDK / logger.
 *
 * Both helpers are pure functions — no I/O, no side effects, no
 * dependencies — so they are safe to call on the hot path and trivial to
 * test.
 */

export { extractRequestId, generateRequestId, resolveRequestId } from '@objectstack/observability';

/**
 * Parsed W3C Trace Context. `sampled` reflects the lowest flag bit.
 */
export interface TraceContext {
    traceId: string;
    spanId: string;
    sampled: boolean;
}

const TRACEPARENT_PATTERN = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

/**
 * Parse a `traceparent` header value into its W3C fields. Returns
 * `undefined` for malformed input, the all-zero trace/span ids
 * (spec-mandated invalid), or unknown versions.
 */
export function parseTraceparent(value: unknown): TraceContext | undefined {
    if (typeof value !== 'string') return undefined;
    const m = TRACEPARENT_PATTERN.exec(value.trim().toLowerCase());
    if (!m) return undefined;
    const [, version, traceId, spanId, flags] = m;
    if (version !== '00') return undefined;
    if (/^0+$/.test(traceId) || /^0+$/.test(spanId)) return undefined;
    const sampled = (parseInt(flags, 16) & 0x01) === 0x01;
    return { traceId, spanId, sampled };
}

/**
 * Build the response header equivalent so downstream services
 * continue the trace.
 */
export function formatTraceparent(ctx: TraceContext): string {
    const flag = ctx.sampled ? '01' : '00';
    return `00-${ctx.traceId}-${ctx.spanId}-${flag}`;
}

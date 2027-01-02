// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How long the HTTP server keeps a connection: idle between two requests, and
 * while a request's headers are still arriving.
 *
 * ## Why the idle timeout is above 60 seconds
 *
 * A reverse proxy keeps its connections to the server open and sends the next
 * request over one of them. Whichever side closes an idle connection first
 * decides what a request sent at that moment meets. Node's own default is 5
 * seconds, below the 60 seconds that common proxies and load balancers keep a
 * connection for, so the server closed first and a request could arrive on a
 * connection that was just closing. A proxy sends a GET again by itself, but
 * not a POST or a PATCH: the save was answered `502` by the proxy and never
 * reached the app. Above the proxy's value, the proxy is the side that closes,
 * and it does not send a request over a connection it has closed.
 *
 * ## The rule
 *
 * - **Idle** ({@link KEEP_ALIVE_TIMEOUT_ENV}):
 *   {@link DEFAULT_KEEP_ALIVE_TIMEOUT_MS} unless the operator sets another.
 * - **Headers** ({@link HEADERS_TIMEOUT_ENV}): one second above the idle
 *   timeout unless the operator sets another, never under Node's own 60
 *   seconds and never over {@link MAX_HEADERS_TIMEOUT_MS}.
 * - The transport option wins over the environment variable, per value. A
 *   value that is not a whole number of milliseconds in range is refused
 *   where it is configured, so a typo fails the boot.
 */

/** The default idle timeout of a kept-alive connection: 65 seconds. */
export const DEFAULT_KEEP_ALIVE_TIMEOUT_MS = 65_000;

/** The environment variable an operator sets the idle timeout with, in milliseconds. */
export const KEEP_ALIVE_TIMEOUT_ENV = 'OS_HTTP_KEEP_ALIVE_TIMEOUT_MS';

/** The environment variable an operator sets the headers timeout with, in milliseconds. */
export const HEADERS_TIMEOUT_ENV = 'OS_HTTP_HEADERS_TIMEOUT_MS';

/**
 * The longest idle timeout: 24 hours. Node's timers overflow past 2^31 - 1 ms
 * and then fire at once, so an unbounded value would close every connection
 * immediately.
 */
export const MAX_KEEP_ALIVE_TIMEOUT_MS = 24 * 60 * 60 * 1000;

/**
 * The longest headers timeout: Node's `requestTimeout`, the 5 minutes a whole
 * request may take to arrive. Headers cannot be allowed longer than that.
 */
export const MAX_HEADERS_TIMEOUT_MS = 300_000;

/** Node's own headers timeout, the floor of the derived one. */
const NODE_HEADERS_TIMEOUT_MS = 60_000;

/** What a host may set; a value left out falls to its environment variable, then its default. */
export interface ConnectionTimeoutOptions {
    /** How long an idle connection is kept open for its next request, in ms. */
    keepAliveTimeoutMs?: number;
    /** How long a request's headers may take to arrive, in ms. */
    headersTimeoutMs?: number;
}

/** The two timeouts a listener is bound with, in ms. */
export type ConnectionTimeouts = Required<ConnectionTimeoutOptions>;

function assertTimeoutMs(value: unknown, where: string, max: number): number {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max) return value;
    throw new TypeError(
        `${where} must be a whole number of milliseconds from 1 to ${max} (got ${typeof value === 'string' ? JSON.stringify(value) : String(value)}). `
        + 'Leave it unset for the default.',
    );
}

function configuredTimeoutMs(
    option: number | undefined,
    optionName: string,
    envName: string,
    env: Record<string, string | undefined>,
    max: number,
): number | undefined {
    if (option !== undefined) return assertTimeoutMs(option, optionName, max);
    const raw = env[envName]?.trim();
    if (!raw) return undefined;
    return assertTimeoutMs(/^\d+$/.test(raw) ? Number(raw) : raw, envName, max);
}

/** The timeouts a server is bound with: option, else environment variable, else default. */
export function resolveConnectionTimeouts(
    options: ConnectionTimeoutOptions = {},
    env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): ConnectionTimeouts {
    const keepAliveTimeoutMs = configuredTimeoutMs(
        options.keepAliveTimeoutMs, 'keepAliveTimeoutMs', KEEP_ALIVE_TIMEOUT_ENV, env, MAX_KEEP_ALIVE_TIMEOUT_MS,
    ) ?? DEFAULT_KEEP_ALIVE_TIMEOUT_MS;
    const headersTimeoutMs = configuredTimeoutMs(
        options.headersTimeoutMs, 'headersTimeoutMs', HEADERS_TIMEOUT_ENV, env, MAX_HEADERS_TIMEOUT_MS,
    ) ?? Math.min(Math.max(keepAliveTimeoutMs + 1_000, NODE_HEADERS_TIMEOUT_MS), MAX_HEADERS_TIMEOUT_MS);
    return { keepAliveTimeoutMs, headersTimeoutMs };
}

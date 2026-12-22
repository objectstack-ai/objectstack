// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # A borrowed connector credential — the D7 runtime seam
 *
 * ADR-0015 amendment D7 lets an API-backed datasource name a declared
 * connector instance in `external.connector` and borrow that instance's
 * credential, so one Connect per vendor serves both the connector's actions
 * and the datasource's records. This module is the contract the borrow runs
 * through, and the one rule a driver presents the credential by.
 *
 * ## Who sits on each side
 *
 * - The PRODUCER is `@objectstack/service-automation`, which owns connector
 *   instances and their credentials (ADR-0097, ADR-0143). It registers a
 *   {@link IConnectorCredentialSource} under
 *   {@link CONNECTOR_CREDENTIAL_SOURCE_SERVICE}.
 * - The CONSUMER is `@objectstack/service-datasource`'s connection path, which
 *   borrows a handle when a datasource names a connector and hands it to the
 *   driver factory beside the connection spec.
 * - The PRESENTER is the driver — a plugin-contributed one over a vendor API,
 *   such as OData — which runs every request through
 *   {@link callWithBorrowedCredential}.
 *
 * ## Why it lives in `@objectstack/types`
 *
 * The dependency direction the D7 ruling left open is answered here: no
 * package on the data path imports the automation service, and the
 * automation service imports no datasource package. Both services already
 * depend on this package, and so can an out-of-repository driver, so the
 * shared declaration adds no edge — the same home rule
 * `stranded-decision.ts` follows. `@objectstack/objectql` is not involved:
 * the engine sees a registered driver, never a credential.
 *
 * ## Per dispatch, from the first kind
 *
 * ADR-0143 D4 resolves a grant-bearing credential per dispatch: refreshed on
 * expiry (with a clock-skew margin) and once on an upstream `401`, the call
 * retried once. The handle has that shape now — {@link ConnectorCredentialHandle.get}
 * answers the credential to send, {@link ConnectorCredentialHandle.refresh}
 * answers a new one — so the static kinds (bearer, API key, basic) and the
 * grant-bearing kinds ADR-0143 adds later meet a driver through one
 * interface, and a driver written against it today needs no change then.
 *
 * ⛔ A value crosses this seam only as the return of `get` / `refresh`, into
 * the driver's request. Nothing here logs, stores or echoes it, and the
 * refusals below name the connector instance, never a value. An upstream's
 * own text, which may echo it, goes through {@link withoutBorrowedCredential}
 * before a driver throws it. A connector presenting a credential of its own,
 * static or per dispatch, sends it under the same three rules
 * ({@link assertSendableHeaders}, {@link fetchWithinCredentialOrigin},
 * {@link withoutBorrowedCredentialThrown}).
 */

// The four handle types — `BorrowedConnectorAuth`, `BorrowedConnectorCredential`,
// `ConnectorCredentialRequest` and `ConnectorCredentialHandle` — are declared in
// `@objectstack/spec/integration` (ADR-0143 D7), because a connector provider
// receives the same handle on `ConnectorProviderContext` and a connector package
// depends on the spec only. They are re-exported here unchanged, so every
// importer of this package keeps its spelling.
import type {
    BorrowedConnectorAuth,
    ConnectorCredentialHandle,
    ConnectorCredentialRequest,
} from '@objectstack/spec/integration';

export type {
    BorrowedConnectorAuth,
    BorrowedConnectorCredential,
    ConnectorCredentialHandle,
    ConnectorCredentialRequest,
} from '@objectstack/spec/integration';

/** The kernel service name the connector credential source is registered under. */
export const CONNECTOR_CREDENTIAL_SOURCE_SERVICE = 'connector-credential-source';

/** The provider side: answers a handle for a declared connector instance. */
export interface IConnectorCredentialSource {
    /**
     * A handle on `connector`'s credential. Resolves no value: a borrow checks
     * the declaration, so an instance whose credential is not set yet still
     * lends a handle whose {@link ConnectorCredentialHandle.get} refuses until
     * it is. Throws a refusal carrying `code` and `status` when the stack
     * declares no such instance, when the entry has no `provider` (a catalog
     * descriptor), when it declares no `auth` credential, or when it is
     * disabled — `422 VALIDATION_ERROR`, fixed by the declaration — and
     * `503 SERVICE_UNAVAILABLE` when the declaration cannot be read now.
     */
    borrow(connector: string): Promise<ConnectorCredentialHandle>;
    /**
     * Subscribe to the borrows this source grants: `listener` is called with
     * the connector instance's name each time {@link borrow} lends a handle,
     * whoever asked — a driver's request, a connect, a probe. Returns the
     * unsubscribe. A listener's throw is the listener's own and never fails
     * the borrow.
     *
     * A borrow judges the declaration, so a lend proves that the instance can
     * lend NOW. A consumer that recorded "this instance cannot lend" uses it
     * to retract that record once the instance is repaired, rather than
     * carrying it until a restart. Optional: a source without it leaves such
     * a record standing.
     */
    onLent?(listener: (connector: string) => void): () => void;
}

/** A refusal of this seam: a standard-catalog `code` and its `status` on the error, the message naming the instance. */
export function connectorCredentialRefusal(message: string, code: 'VALIDATION_ERROR' | 'SERVICE_UNAVAILABLE', status: 422 | 503): Error {
    return Object.assign(new Error(message), { code, status, statusCode: status });
}

/**
 * The credential one request presents: a {@link BorrowedConnectorAuth}, or a
 * connector's own static `auth`, whose `headerName` may be left to its default
 * and whose `none` presents nothing.
 */
export type PresentedConnectorAuth = PresentedCredential | { type: 'none' };

type PresentedCredential =
    | Exclude<BorrowedConnectorAuth, { type: 'api-key' }>
    | { type: 'api-key'; key: string; headerName?: string; paramName?: string };

/** The shortest spelling a scrub withholds: a shorter one would blank ordinary words. */
const MIN_WITHHELD_LENGTH = 4;

function secretValueOf(auth: PresentedCredential): string {
    return auth.type === 'bearer' ? auth.token : auth.type === 'api-key' ? auth.key : auth.password;
}

function base64Unpadded(text: string): string {
    let binary = '';
    for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/=+$/, '');
}

/**
 * Every spelling of a borrowed credential an upstream may echo back in its
 * own text: the value; URL-encoded both ways (`encodeURIComponent`, and the
 * form encoding `URLSearchParams` writes), as an API key presented as a query
 * parameter travels in the request URL; base64; and, for `basic`,
 * base64(`username:password`), the `Authorization: Basic` header. A base64
 * form is kept without its `=` padding, so an echo that drops it is caught
 * too. The value is listed as given and with its surrounding whitespace
 * trimmed, since a runtime trims a header value before it words an error
 * about it. Longest first, so a longer form is replaced before a shorter one
 * inside it. `@objectstack/service-automation`'s connector call path takes
 * its list from here too, so the connector and a datasource borrowing its
 * credential withhold the same spellings.
 */
export function borrowedCredentialForms(auth: PresentedCredential): string[] {
    const value = secretValueOf(auth);
    const forms = new Set<string>();
    for (const spelling of [value, value.trim()]) {
        forms.add(spelling);
        // `encodeURIComponent` throws on half a surrogate pair; the other encoders send U+FFFD for one.
        forms.add(encodeURIComponent(spelling.replace(/\p{Surrogate}/gu, '\ufffd')));
        forms.add(new URLSearchParams({ v: spelling }).toString().slice(2));
        forms.add(base64Unpadded(spelling));
    }
    if (auth.type === 'basic') forms.add(base64Unpadded(`${auth.username}:${auth.password}`));
    return [...forms].filter((f) => f.length >= MIN_WITHHELD_LENGTH).sort((a, b) => b.length - a.length);
}

/**
 * `text` with every spelling of the presented credential withheld
 * ({@link borrowedCredentialForms}). A driver runs an upstream's own text
 * through this before it reaches an error it throws: the engine's floor may
 * hand that message to the caller (a request-shaped refusal is answered `400`
 * with it), and an upstream that echoes the request URI carries a
 * query-parameter API key with it.
 */
export function withoutBorrowedCredential(text: string, auth: PresentedCredential): string {
    return withoutForms(text, borrowedCredentialForms(auth));
}

function withoutForms(text: string, forms: readonly string[]): string {
    let out = text;
    for (const form of forms) out = out.split(form).join('[credential withheld]');
    return out;
}

/** How far a thrown value is read before it counts as not read: levels below it, values, and characters of text. */
const THROWN_READ_LIMITS = { depth: 8, values: 1_000, characters: 100_000 };

/** What an error's own properties may leave out: a class can declare these on its prototype. */
const ERROR_MEMBERS = ['name', 'message', 'stack', 'cause', 'errors', 'code', 'status', 'statusCode'];

function isErrorValue(value: object): boolean {
    return value instanceof Error || Object.prototype.toString.call(value) === '[object Error]';
}

/**
 * What a plain record inherits from: another record, to be read with it, or
 * `null` when that is nothing but the language's own. `undefined` when `value`
 * is an instance of a class instead.
 */
function recordPrototype(value: object): object | null | undefined {
    const prototype = Object.getPrototypeOf(value) as object | null;
    if (prototype === null) return null;
    const { constructor } = prototype;
    if (constructor !== undefined && constructor.name !== 'Object') return undefined;
    const isLanguageOwn = constructor !== undefined && Object.getPrototypeOf(prototype) === null;
    return isLanguageOwn ? null : prototype;
}

/**
 * Every text a thrown value carries: a string or a number, an object's keys
 * and values, and those nested under it. `complete` is `false` when a limit
 * ({@link THROWN_READ_LIMITS}) was hit or a value could not be read: an
 * instance of a class other than those named here may hold what no property
 * shows (a `Request`, a socket), and one of those named here that was given
 * properties of its own counts as not read too. What it passes over without
 * saying so is listed at {@link rewrittenThrown}.
 */
function readThrown(thrown: unknown): { readonly texts: string[]; readonly complete: boolean } {
    const texts: string[] = [];
    const seen = new Set<object>();
    const pending: Array<{ readonly value: unknown; readonly depth: number }> = [{ value: thrown, depth: 0 }];
    let characters = 0;
    let values = 0;
    const take = (text: string): boolean => {
        characters += text.length;
        texts.push(text);
        return characters <= THROWN_READ_LIMITS.characters;
    };
    try {
        for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
            const { value, depth } = next;
            if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') {
                if (++values > THROWN_READ_LIMITS.values || !take(String(value))) return { texts, complete: false };
                continue;
            }
            if (typeof value !== 'object' || value === null || seen.has(value)) continue;
            if (++values > THROWN_READ_LIMITS.values || depth > THROWN_READ_LIMITS.depth) return { texts, complete: false };
            seen.add(value);
            const under = (child: unknown) => { pending.push({ value: child, depth: depth + 1 }); };
            const isBytes = value instanceof ArrayBuffer || ArrayBuffer.isView(value);
            if (isBytes && value.byteLength > THROWN_READ_LIMITS.characters) return { texts, complete: false };
            if (value instanceof Date || value instanceof URL || value instanceof Map || value instanceof Set || isBytes) {
                const indices = isBytes && 'length' in value ? Number(value.length) : 0;
                if (Reflect.ownKeys(value).length > indices) return { texts, complete: false };
            }
            if (value instanceof Date) continue;
            if (value instanceof URL) {
                under(value.href);
            } else if (value instanceof Map || value instanceof Set) {
                if (value.size > THROWN_READ_LIMITS.values) return { texts, complete: false };
                for (const [key, child] of value.entries()) { under(key); under(child); }
            } else if (isBytes) {
                under(new TextDecoder().decode(ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : new Uint8Array(value)));
            } else {
                const isError = isErrorValue(value);
                if (!isError && !Array.isArray(value)) {
                    const inherited = recordPrototype(value);
                    if (inherited === undefined) return { texts, complete: false };
                    under(inherited);
                }
                const keys = Reflect.ownKeys(value);
                if (keys.length > THROWN_READ_LIMITS.values) return { texts, complete: false };
                for (const key of new Set([...keys, ...(isError ? ERROR_MEMBERS : [])])) {
                    if (typeof key === 'string' && !Array.isArray(value)) under(key);
                    under((value as Record<PropertyKey, unknown>)[key]);
                }
            }
        }
    } catch {
        // A getter, or a proxy, that throws.
        return { texts, complete: false };
    }
    return { texts, complete: true };
}

/**
 * A thrown value with every text it carries passed through `rewrite`, for a
 * caller that has to keep something out of it.
 *
 * It is returned as it is when `rewrite` changes none of the texts read from
 * it, whatever was thrown: an error, a string or an object. Otherwise a
 * string is answered rewritten, and anything else as a new `Error` with the
 * rewritten message and marks a caller branches on (`name`, `code`, `status`,
 * `statusCode`) and nothing more: the stack, the cause and every other
 * property carry the same text. A value too large or too deep to read whole,
 * or holding an instance of a class that may keep what no property shows, is
 * answered that way too.
 *
 * Read are an object's own properties, their names and what they hold, and of
 * an error also `name`, `message`, `stack`, `cause`, `errors`, `code`,
 * `status` and `statusCode` where its class declares them. Not read, and not
 * reported: functions and symbols; and of an error, an array, a `Map`, `Set`,
 * `Date`, `URL` or byte value, its private state and any other accessor its
 * class declares. A class of your own that keeps something secret in one of
 * those has to leave it out itself.
 */
export function rewrittenThrown(thrown: unknown, rewrite: (text: string) => string): unknown {
    if (typeof thrown === 'string') return rewrite(thrown);
    const { texts, complete } = readThrown(thrown);
    if (complete && !texts.some((text) => rewrite(text) !== text)) return thrown;

    const read = (key: string): unknown => {
        try {
            const value = (thrown as Record<string, unknown>)[key];
            if (typeof value === 'string') return rewrite(value);
            return typeof value === 'number' && rewrite(String(value)) === String(value) ? value : undefined;
        } catch {
            return undefined;
        }
    };
    const message = read('message');
    const rebuilt = new Error(typeof message === 'string' ? message : 'the call failed, and what it threw is withheld');
    rebuilt.stack = undefined;
    const name = read('name');
    if (typeof name === 'string') rebuilt.name = name;
    for (const mark of ['code', 'status', 'statusCode']) {
        const value = read(mark);
        if (value !== undefined) Object.assign(rebuilt, { [mark]: value });
    }
    return rebuilt;
}

/**
 * What a call threw, with every spelling of the presented credential withheld
 * ({@link rewrittenThrown}). A connector runs every error of a call through
 * this, whichever way its credential was configured.
 */
export function withoutBorrowedCredentialThrown(err: unknown, auth: PresentedConnectorAuth): unknown {
    if (auth.type === 'none') return err;
    const forms = borrowedCredentialForms(auth);
    return forms.length === 0 ? err : rewrittenThrown(err, (text) => withoutForms(text, forms));
}

/**
 * Run `read`, the read of a response's body, under the same rule: an upstream
 * may echo the credential in the body, and a JSON parser quotes what it could
 * not parse, in part or whole. A body that is not JSON is therefore answered
 * with an error of its own, naming the connector and the response's status and
 * carrying none of the parser's text; any other failure goes through
 * {@link withoutBorrowedCredentialThrown}.
 */
export async function readConnectorAnswer<T>(
    connector: string,
    response: { readonly status: number },
    auth: PresentedConnectorAuth,
    read: () => Promise<T>,
): Promise<T> {
    try {
        return await read();
    } catch (err) {
        if (err instanceof Error && err.name === 'SyntaxError') {
            throw new Error(`connector '${connector}': the upstream answered HTTP ${response.status} with a body that is not valid JSON`);
        }
        throw withoutBorrowedCredentialThrown(err, auth);
    }
}

/** Whitespace a runtime trims off both ends of a header value before it judges the value. */
const HEADER_EDGE_WHITESPACE = /^[\t\n\r ]+|[\t\n\r ]+$/g;

/** A character an HTTP header value cannot carry: a control character other than tab, or one past Latin-1. */
const UNSENDABLE_IN_HEADER = /[^\t\x20-\x7e\x80-\xff]/;

/** The request header a credential of this kind is presented in; `undefined` when it rides the URL or there is none. */
function credentialHeaderOf(auth: PresentedConnectorAuth): string | undefined {
    if (auth.type === 'none') return undefined;
    if (auth.type !== 'api-key') return 'Authorization';
    return auth.paramName ? undefined : (auth.headerName ?? 'X-API-Key');
}

/**
 * Refuse, before anything is sent, a request whose headers cannot be sent as
 * they are. A header-sending connector calls it on the headers it is about to
 * send, credential included. The refusal names the connector and the header,
 * never a value: `503 SERVICE_UNAVAILABLE` for the credential's own header (a
 * condition of the connection), `422 VALIDATION_ERROR` for any other.
 * Whitespace around a value is not judged: the runtime trims it.
 */
export function assertSendableHeaders(
    connector: string,
    headers: Readonly<Record<string, string>>,
    auth: PresentedConnectorAuth,
): void {
    const credentialHeader = credentialHeaderOf(auth)?.toLowerCase();
    for (const [name, value] of Object.entries(headers)) {
        if (!UNSENDABLE_IN_HEADER.test(String(value).replace(HEADER_EDGE_WHITESPACE, ''))) continue;
        if (name.toLowerCase() === credentialHeader) {
            throw connectorCredentialRefusal(
                `connector '${connector}' cannot send its credential: the value holds a line break or another character the `
                    + `request header '${name}' cannot carry. Nothing was sent. Set the connector's credential again as a `
                    + 'single line of text.',
                'SERVICE_UNAVAILABLE',
                503,
            );
        }
        throw connectorCredentialRefusal(
            `connector '${connector}' cannot send request header '${name}': its value holds a line break or another `
                + 'character a header cannot carry. Nothing was sent.',
            'VALIDATION_ERROR',
            422,
        );
    }
}

/** The redirect statuses `fetch` follows. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** The most redirects one request follows — `fetch`'s own limit. */
const MAX_REDIRECTS = 20;

/** The headers that describe the request itself; the only ones another origin is sent. */
const HEADERS_FOR_ANOTHER_ORIGIN = new Set(['accept', 'accept-language', 'content-language', 'content-type', 'user-agent']);

/** The headers that describe a body, dropped with it when a redirect turns the request into a GET. */
const BODY_HEADERS = new Set(['content-encoding', 'content-language', 'content-length', 'content-location', 'content-type']);

function headersWhere(headers: RequestInit['headers'], keep: (name: string) => boolean): Record<string, string> {
    const kept: Record<string, string> = {};
    new Headers(headers).forEach((value, name) => { if (keep(name)) kept[name] = value; });
    return kept;
}

/**
 * A fetch that follows redirects the way `fetch` does, with one rule on top:
 * **a configured credential goes only to the origin the request was made to.**
 * `fetch` itself drops `Authorization` when a redirect changes origin and
 * keeps every other header, so an API key in a header of its own would travel
 * on. Here, from the first hop to another origin on:
 *
 * - only the headers that describe the request ({@link HEADERS_FOR_ANOTHER_ORIGIN})
 *   are sent. Any other may be configured on the connector and hold a secret,
 *   and nothing in a header tells the two apart;
 * - a query pair of the redirect target that carries the presented credential
 *   (`auth`) is removed;
 * - nothing dropped comes back, even when a later hop returns to the first
 *   origin.
 *
 * Every hop is its own call of `base` (the global `fetch` when absent), so
 * whatever `base` checks about a target it checks on each one. An origin is
 * scheme, host and port, as `fetch` compares it.
 *
 * A request is given as a URL and its init. A `Request` object is refused: its
 * method, headers and body could not be carried to the next hop from the init.
 */
export function fetchWithinCredentialOrigin(
    base: typeof fetch | undefined,
    auth: PresentedConnectorAuth = { type: 'none' },
): typeof fetch {
    return async (input, init = {}) => {
        const doFetch = base ?? globalThis.fetch;
        if (typeof input !== 'string' && !(input instanceof URL)) {
            throw new TypeError('fetchWithinCredentialOrigin: a request is sent as a URL and its init, not as a Request object');
        }
        let url = new URL(input);
        const { origin } = url;
        let next: RequestInit = { ...init, redirect: 'manual' };
        let left = false;
        let response = await doFetch(input, next);
        for (let followed = 0; REDIRECT_STATUSES.has(response.status); followed++) {
            const location = response.headers.get('location');
            if (location === null) return response;
            if (followed === MAX_REDIRECTS) throw new Error(`the upstream redirected the request more than ${MAX_REDIRECTS} times`);
            let target: URL;
            try {
                target = new URL(location, url);
            } catch {
                throw new Error('the upstream redirected the request to an address that is not a valid URL');
            }
            if (target.protocol !== 'http:' && target.protocol !== 'https:') {
                throw new Error('the upstream redirected the request to an address that is not http or https');
            }
            // `fetch` takes no URL with a userinfo, and names the whole URL when it refuses one.
            target.username = '';
            target.password = '';

            const method = (next.method ?? 'GET').toUpperCase();
            const becomesGet = response.status === 303
                ? method !== 'GET' && method !== 'HEAD'
                : (response.status === 301 || response.status === 302) && method === 'POST';
            if (becomesGet) {
                next = { ...next, method: 'GET', body: undefined, headers: headersWhere(next.headers, (name) => !BODY_HEADERS.has(name)) };
            }
            if (!left && target.origin !== origin) {
                left = true;
                next = { ...next, headers: headersWhere(next.headers, (name) => HEADERS_FOR_ANOTHER_ORIGIN.has(name)) };
            }
            if (left) withoutCredentialPairs(target, auth);

            await response.body?.cancel();
            url = target;
            response = await doFetch(url.toString(), next);
        }
        return response;
    };
}

/** Remove from `target` every query pair whose value carries the presented credential. */
function withoutCredentialPairs(target: URL, auth: PresentedConnectorAuth): void {
    if (auth.type === 'none') return;
    const secret = secretValueOf(auth);
    const forms = borrowedCredentialForms(auth);
    const pairs = [...target.searchParams];
    const kept = pairs.filter(([, value]) => value !== secret && !forms.some((form) => value.includes(form)));
    if (kept.length !== pairs.length) target.search = new URLSearchParams(kept).toString();
}

/** The margin before `expiresAt` inside which a credential is refreshed rather than sent. */
export const BORROWED_CREDENTIAL_SKEW_MS = 30_000;

/** Options for {@link callWithBorrowedCredential}. */
export interface BorrowedCredentialCallOptions<T> extends ConnectorCredentialRequest {
    /**
     * Whether a call's RESULT is the upstream refusing the credential. Default:
     * a result whose `status` is `401` (a fetch `Response`, a `{ status }`
     * envelope). A call that THROWS an error whose `status` or `statusCode` is
     * `401` is read as the same refusal either way.
     */
    readonly isUnauthorized?: (result: T) => boolean;
    /** The clock, for tests. Default `Date.now`. */
    readonly now?: () => number;
    /** The skew margin. Default {@link BORROWED_CREDENTIAL_SKEW_MS}. */
    readonly skewMs?: number;
}

function hasStatus401(value: unknown): boolean {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as { status?: unknown; statusCode?: unknown };
    return v.status === 401 || v.statusCode === 401;
}

/**
 * The refusal {@link callWithBorrowedCredential} ends on when the upstream
 * refused a freshly obtained credential too. `503`, a condition of the
 * connection the caller cannot change — the floor over a plugin driver
 * answers it `ERR_DATASOURCE_UNAVAILABLE` with this message in the server log
 * only. It names the instance and the remedy; the upstream's own text, which
 * may echo the credential, is not carried.
 */
function credentialRejectedRefusal(connector: string): Error {
    return connectorCredentialRefusal(
        `the upstream refused the credential borrowed from connector instance '${connector}' (HTTP 401), and refused it `
            + 'again after it was obtained afresh. Set that instance\'s credential again (or reconnect it); the datasource '
            + 'reads with the new one on its next request, with no restart.',
        'SERVICE_UNAVAILABLE',
        503,
    );
}

/**
 * Run one upstream call with a borrowed credential — ADR-0143 D4's rule, the
 * one copy every driver presents through:
 *
 * 1. ask the handle; a credential at or past its expiry (less the skew
 *    margin) is refreshed before it is sent;
 * 2. send it; when the upstream answers `401` (a result
 *    {@link BorrowedCredentialCallOptions.isUnauthorized} recognises, or a
 *    throw declaring `status` / `statusCode` 401), refresh once and send
 *    again;
 * 3. a second `401` ends the call with a `503 SERVICE_UNAVAILABLE` refusal
 *    naming the instance, never with the upstream's text.
 *
 * Any other result is returned and any other throw propagates unchanged,
 * refusals of the handle included.
 */
export async function callWithBorrowedCredential<T>(
    handle: ConnectorCredentialHandle,
    call: (auth: BorrowedConnectorAuth) => Promise<T>,
    options: BorrowedCredentialCallOptions<T> = {},
): Promise<T> {
    const request: ConnectorCredentialRequest = options.organizationId === undefined ? {} : { organizationId: options.organizationId };
    const now = options.now ?? Date.now;
    const skew = options.skewMs ?? BORROWED_CREDENTIAL_SKEW_MS;
    const unauthorized = options.isUnauthorized ?? hasStatus401;

    let credential = await handle.get(request);
    if (credential.expiresAt !== undefined && credential.expiresAt - skew <= now()) {
        credential = await handle.refresh(request);
    }

    const attempt = async (): Promise<{ refused: true } | { refused: false; result: T }> => {
        let result: T;
        try {
            result = await call(credential.auth);
        } catch (err) {
            if (hasStatus401(err)) return { refused: true };
            throw err;
        }
        return unauthorized(result) ? { refused: true } : { refused: false, result };
    };

    const first = await attempt();
    if (!first.refused) return first.result;
    credential = await handle.refresh(request);
    const second = await attempt();
    if (!second.refused) return second.result;
    throw credentialRejectedRefusal(handle.connector);
}

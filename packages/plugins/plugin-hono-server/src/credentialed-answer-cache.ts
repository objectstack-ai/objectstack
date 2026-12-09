// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Authenticated answers are private to the caller.
 *
 * An answer under `/api/` to a request that carried a credential — a
 * `Cookie`, an `Authorization` header, an `X-Api-Key` or an
 * `X-Admin-Session-Token` — is computed for that caller, so no shared cache may
 * store it:
 *
 *  - it carries `Cache-Control: private, no-store`, unless the handler already
 *    set a policy that keeps shared caches out on its own (a `private` or a
 *    `no-store` directive: the metadata reads' `private, no-cache` with an
 *    `ETag`, an endpoint's `private, max-age=N`, a door's `no-store`), which is
 *    kept as it is;
 *  - its `Vary` names the credential headers (`Cookie`, `Authorization`, and
 *    any other credential header the request carried), merged with the tokens
 *    it already had (CORS's `Origin`, a localized answer's `Accept-Language`;
 *    the compression seam adds `Accept-Encoding` after this one).
 *
 * Success and error answers alike: a `401`, `403` or `404` for a credentialed
 * request goes out under the same policy. The lane runs after the handler, the
 * error seam and the not-found sink, so it sees the answer the caller gets,
 * whatever produced it (a route registered through `IHttpServer`, a raw-app
 * mount, the dispatcher's catch-all).
 *
 * What it leaves alone:
 *
 *  - **A request with no credential.** An anonymous answer keeps every header
 *    it had.
 *  - **An answer whose handler declared it `public`.** `public` says the answer
 *    is the same for every caller (the branding logo, the OAuth discovery
 *    documents), so a shared cache may keep it whoever asked.
 *  - **A `304`.** It refreshes a stored answer the caller already holds, which
 *    carried the policy itself; a `no-store` on the `304` would evict a copy the
 *    handler meant the client to keep and revalidate.
 *  - **Paths outside the API namespace** (static files, the Console's pages):
 *    `/api` and `/api/…`, plus the door's own API prefix when it is mounted
 *    elsewhere.
 *
 * Both HTTP doors install it: `HonoHttpServer` in its constructor and
 * `createHonoApp` (`@objectstack/hono`) on the app it builds, so the two answer
 * the same headers.
 */
import type { Context, Hono } from 'hono';
import { isApiPath } from './api-noindex';

/** The policy an authenticated answer carries unless its handler set a private one. */
export const CREDENTIALED_ANSWER_CACHE_CONTROL = 'private, no-store';

/** The credential headers every authenticated answer varies on, whichever the request carried. */
export const CREDENTIAL_VARY_HEADERS: readonly string[] = Object.freeze(['Cookie', 'Authorization']);

/**
 * The request headers a principal is read from. A request that carries any of
 * them, non-empty, is credentialed; the ones beyond {@link CREDENTIAL_VARY_HEADERS}
 * join `Vary` when the request carried them.
 */
export const CREDENTIAL_REQUEST_HEADERS: readonly string[] = Object.freeze([
    'Cookie',
    'Authorization',
    'X-Api-Key',
    'X-Admin-Session-Token',
]);

/** The credential headers `request` carries, by their canonical spelling. */
export function credentialHeadersOf(request: Request): string[] {
    return CREDENTIAL_REQUEST_HEADERS.filter((name) => (request.headers.get(name) ?? '').trim() !== '');
}

/** The directive names of a `Cache-Control` value, lower-cased. */
function directivesOf(cacheControl: string): Set<string> {
    return new Set(
        cacheControl
            .split(',')
            .map((part) => part.split('=')[0].trim().toLowerCase())
            .filter(Boolean),
    );
}

/**
 * `vary` with every name in `add` it does not already list (compared without
 * case), in order. `*` already varies on everything and is returned as is.
 */
export function mergeVary(vary: string | null, add: readonly string[]): string {
    const tokens = (vary ?? '').split(',').map((t) => t.trim()).filter(Boolean);
    if (tokens.includes('*')) return vary as string;
    const have = new Set(tokens.map((t) => t.toLowerCase()));
    for (const name of add) {
        if (have.has(name.toLowerCase())) continue;
        tokens.push(name);
        have.add(name.toLowerCase());
    }
    return tokens.join(', ');
}

/** Apply the rule to the answer already in `c.res`. */
export function applyCredentialedAnswerCache(c: Context, options: { isApiPath?: (path: string) => boolean } = {}): void {
    const underApi = options.isApiPath ?? isApiPath;
    if (!underApi(c.req.path)) return;
    const carried = credentialHeadersOf(c.req.raw);
    if (carried.length === 0) return;
    if (c.res.status === 304) return;

    const existing = c.res.headers.get('cache-control');
    const directives = existing ? directivesOf(existing) : new Set<string>();
    if (directives.has('public')) return;
    if (!directives.has('private') && !directives.has('no-store')) {
        c.header('Cache-Control', CREDENTIALED_ANSWER_CACHE_CONTROL);
    }
    const vary = mergeVary(c.res.headers.get('vary'), [...CREDENTIAL_VARY_HEADERS, ...carried]);
    c.header('Vary', vary);
}

/**
 * Mount the lane on `app`. `prefix` is the door's API prefix when it is not
 * under `/api` (`createHonoApp`'s `prefix` option); `/api` and `/api/…` are
 * always covered.
 */
export function installCredentialedAnswerCache(app: Hono, options: { prefix?: string } = {}): void {
    const prefix = options.prefix?.replace(/\/+$/, '');
    const extra = prefix && !isApiPath(prefix) ? prefix : undefined;
    const underApi = (path: string): boolean =>
        isApiPath(path) || (extra !== undefined && (path === extra || path.startsWith(`${extra}/`)));
    app.use('*', async (c, next) => {
        await next();
        applyCredentialedAnswerCache(c, { isApiPath: underApi });
    });
}

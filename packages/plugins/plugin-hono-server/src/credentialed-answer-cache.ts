// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Authenticated answers are private to the caller.
 *
 * An answer under the API namespace to a request that carried a credential — a
 * `Cookie`, an `Authorization` header, an `X-Api-Key` or an
 * `X-Admin-Session-Token` — is computed for that caller, so no shared cache may
 * store it:
 *
 *  - it carries `Cache-Control: private, no-store`, unless the handler already
 *    set a policy that keeps shared caches out on its own (a `private` or a
 *    `no-store` directive: the metadata reads' `private, no-cache` with an
 *    `ETag`, an endpoint's `private, max-age=N`, a door's `no-store`), which is
 *    kept as it is. A replaced policy keeps its `no-transform`
 *    (`private, no-store, no-transform`): that directive says the answer is
 *    sent unchanged, which the compression seam reads after this lane, and it
 *    says nothing about storage. Its other directives are about storage and
 *    freshness, which `no-store` answers;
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
 *    is the same for every caller (an answer that does not read the caller,
 *    such as a public asset or a public key set), so a shared cache may keep it
 *    whoever asked.
 *  - **A `304`.** It refreshes a stored answer the caller already holds, which
 *    carried the policy itself; a `no-store` on the `304` would evict a copy the
 *    handler meant the client to keep and revalidate.
 *  - **Paths outside the API namespace** (static files, the Console's pages).
 *
 * ## The API namespace — what each door covers
 *
 * `/api` and `/api/…` always, plus every mount point the door is told about
 * ({@link ApiNamespaceReach.add}):
 *
 *  - `createHonoApp` (`@objectstack/hono`) passes its `prefix`; that door
 *    refuses to boot an auth base outside the prefix, so its whole surface is
 *    covered.
 *  - `HonoHttpServer` is constructed before any API owner has said where it
 *    mounts. `HonoServerPlugin` feeds it the API base it is configured with
 *    (`restConfig.api.basePath` and `restConfig.api.apiPath`, the base its SPA
 *    fallback reads) and the auth service's base path. The REST plugin's own
 *    `api` options and the dispatcher's `prefix` are not visible to the
 *    transport: a deployment that moves either outside `/api` names the base
 *    to `HonoServerPlugin` too, or calls `HonoHttpServer.addApiNamespace`
 *    itself. A mount it is not told about is outside the namespace, and its
 *    answers keep the headers their handler set.
 *
 * The root `/` is never a namespace: it would put static files and the
 * Console's pages under the rule.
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
        c.header(
            'Cache-Control',
            directives.has('no-transform')
                ? `${CREDENTIALED_ANSWER_CACHE_CONTROL}, no-transform`
                : CREDENTIALED_ANSWER_CACHE_CONTROL,
        );
    }
    const vary = mergeVary(c.res.headers.get('vary'), [...CREDENTIAL_VARY_HEADERS, ...carried]);
    c.header('Vary', vary);
}

/**
 * The mount points a door's lane covers beside `/api`. Read per request, so a
 * mount point added after the lane is installed (once the API owners have
 * said where they mount) is covered from then on.
 */
export interface ApiNamespaceReach {
    /** Whether `path` is under `/api` or under a mount point added here. */
    covers(path: string): boolean;
    /**
     * Add a mount point (`/v2api`, `/v2api/v1/auth`). A trailing slash is
     * dropped and a missing leading one added; the root, and a mount point
     * already under `/api` or under one added before, change nothing.
     */
    add(prefix: string): void;
}

/** `prefix` as a namespace (`/x`), or `undefined` for the root or an empty value. */
function namespaceOf(prefix: string): string | undefined {
    const trimmed = prefix.trim();
    if (trimmed === '') return undefined;
    const ns = (trimmed.startsWith('/') ? trimmed : `/${trimmed}`).replace(/\/+$/, '');
    return ns === '' ? undefined : ns;
}

const isUnder = (path: string, ns: string): boolean => path === ns || path.startsWith(`${ns}/`);

/**
 * Mount the lane on `app` and return its reach. `prefix` is a first mount
 * point beside `/api` (`createHonoApp`'s `prefix` option); more are added with
 * {@link ApiNamespaceReach.add}.
 */
export function installCredentialedAnswerCache(app: Hono, options: { prefix?: string } = {}): ApiNamespaceReach {
    const namespaces: string[] = [];
    const covers = (path: string): boolean => isApiPath(path) || namespaces.some((ns) => isUnder(path, ns));
    const reach: ApiNamespaceReach = {
        covers,
        add(prefix: string): void {
            const ns = namespaceOf(prefix);
            if (ns === undefined || covers(ns)) return;
            namespaces.push(ns);
        },
    };
    if (options.prefix !== undefined) reach.add(options.prefix);
    app.use('*', async (c, next) => {
        await next();
        applyCredentialedAnswerCache(c, { isApiPath: covers });
    });
    return reach;
}

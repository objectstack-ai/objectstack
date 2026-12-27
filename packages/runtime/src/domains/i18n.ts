// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/i18n` domain — extracted dispatcher body (ADR-0076 D11 step ③, PR-2).
 * Serves translations / locales / labels from whatever provides the `i18n`
 * service slot: I18nServicePlugin (service-i18n) when installed, or the
 * AppPlugin in-memory fallback auto-registered for stacks that declare
 * translation bundles — multi-provider slot, so route registration stays
 * dispatcher-owned (moving it into one provider would 404 the other).
 *
 * Routes (path is the sub-path after `/i18n`):
 *   GET /locales                    → getLocales (+ the source locale)
 *   GET /translations/:locale       → getTranslations (locale from path)
 *   GET /translations?locale=xx     → getTranslations (locale from query)
 *   GET /labels/:object/:locale     → getFieldLabels  (both from path)
 *   GET /labels/:object?locale=xx   → getFieldLabels  (locale from query)
 *
 * Every one of those answers is for an authenticated caller: an anonymous one
 * is refused before the slot is consulted (ADR-0056 D2, see the first
 * statement of {@link handleI18nRequest}). The translation bundle carries the
 * labels of the application's objects, fields, apps and pages, so it stands on
 * the same floor as the metadata it translates. A client renders its sign-in
 * page from its own built-in strings and reads this domain once it holds a
 * session.
 *
 * The translation bundle is the one face a browser revalidates: it carries an
 * `ETag` and `Cache-Control: private, no-cache`, and a matching
 * `If-None-Match` is answered `304` with no body (#25785, see
 * {@link translationsAnswer}). It is served without the groups the server
 * resolves itself, Studio's `metadataForms` (see {@link servedTranslations}).
 */

import { createHash } from 'node:crypto';
import {
    resolveLocale,
    shouldDenyAnonymous, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE,
} from '@objectstack/core';
import {
    CoreServiceName, SERVER_RESOLVED_TRANSLATION_GROUPS, itemTranslateOptions, readsOwnLanguageOnly, registeredItemOwnerPackageId,
    resolveObjectFieldLabels, toLocaleDescriptors,
} from '@objectstack/spec/system';
import { isServiceServeable } from '../service-serveable.js';
import type { TranslationData } from '@objectstack/spec/system';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
// [#23214] The repo's one sentence for a repeated single-valued parameter.
import { repeatedQueryParamMessage } from '@objectstack/rest';
import { catalogNotImplemented } from './own-door-bridge.js';
import { decodePathSegment } from '../path-segment.js';

/**
 * [#43800] The flows whose texts read `fallbackChain`, for the client that
 * resolves flow labels itself: every flow the chain's bundles translate whose
 * owning package declares a source language. The owner is asked of the engine
 * registry and the question is the server readers' own
 * ({@link readsOwnLanguageOnly}), so a flow label and an object label of one
 * package read the same languages. `undefined` when the i18n service cannot
 * say what a package declared, or there is no registry to ask for the owner.
 *
 * [#44225] `sources`: the language each of them is written in, where it is not
 * `sourceLocale`, the deployment's. It is the `defaultLocale` the server's own
 * readers hand the resolvers for an item of that package.
 */
async function flowsReadingFallback(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    i18nService: any,
    fallbackChain: readonly string[],
    sourceLocale: string | undefined,
): Promise<{ names: string[]; sources: Record<string, string> } | undefined> {
    if (typeof i18nService.getPackageSourceLocale !== 'function') return undefined;
    const registry = ((await deps.getObjectQL(context)) as { registry?: { getItem?: unknown } } | null | undefined)?.registry;
    if (typeof registry?.getItem !== 'function') return undefined;
    const names = new Set(fallbackChain.flatMap((code) => {
        const flows = (i18nService.getTranslations(code) as TranslationData | undefined)?.flows;
        return flows && typeof flows === 'object' ? Object.keys(flows) : [];
    }));
    const reading: string[] = [];
    const sources: Record<string, string> = {};
    for (const name of names) {
        const owner = registeredItemOwnerPackageId(registry, 'flow', name);
        if (readsOwnLanguageOnly(i18nService, owner)) continue;
        reading.push(name);
        const source = itemTranslateOptions(i18nService, fallbackChain[0], owner).defaultLocale;
        if (source !== undefined && source !== sourceLocale) sources[name] = source;
    }
    return { names: reading, sources };
}

/**
 * [#23214] `?locale=` on the two arms whose PATH names no locale
 * (`/translations?locale=`, `/labels/:object?locale=`): ONE locale. A repeat
 * reached `getTranslations` and `resolveLocale` as an array, and the latter's
 * `toLowerCase()` threw, so the caller was answered a 500. Refused instead with
 * the multiplicity sentence, before any i18n call; a one-element array is one
 * occurrence and an empty one is none.
 */
function readQueryLocale(deps: DomainHandlerDeps, query: any): { locale: any } | { refused: HttpDispatcherResult } {
    const raw = query?.locale;
    if (!Array.isArray(raw)) return { locale: raw };
    if (raw.length > 1) {
        return {
            refused: {
                handled: true,
                response: deps.error(repeatedQueryParamMessage('locale', raw.length), 400, { code: 'VALIDATION_ERROR' }),
            },
        };
    }
    return { locale: raw[0] };
}

/**
 * [#25785] The bundle's cache directive. `no-cache` lets the browser store the
 * bundle but makes it ask again on every use, so an unchanged bundle costs a
 * `304` and a changed one (an authored translation, a package installed) is
 * served the moment it changes; a TTL would pin the old strings until it ran
 * out. `private`, because the bundle is served to a signed-in caller only (see
 * the floor in {@link handleI18nRequest}) and names the application's own
 * objects: no shared cache may keep it.
 */
const TRANSLATIONS_CACHE_CONTROL = 'private, no-cache';

/**
 * One request header, read from either shape a transport hands in: a Fetch
 * `Headers` (the `@objectstack/hono` catch-all hands its raw `Request`) or a
 * plain record (`plugin-hono-server`'s `IHttpRequest`). `Headers.get` answers
 * `null` for an absent header; that is folded to `undefined`, the record's
 * absence, and a repeated header in the record shape is one comma list, as
 * RFC 9110 §5.3 reads it.
 */
function requestHeader(headers: unknown, lower: string): string | undefined {
    if (!headers || typeof headers !== 'object') return undefined;
    const h = headers as { get?: unknown } & Record<string, unknown>;
    const raw = typeof h.get === 'function' ? (h.get as (name: string) => unknown).call(headers, lower) : h[lower];
    if (typeof raw === 'string') return raw;
    if (Array.isArray(raw)) return raw.filter((v) => typeof v === 'string').join(', ');
    return undefined;
}

/**
 * [#25785] Does `If-None-Match` name the representation this request would be
 * served? RFC 9110 §13.1.2: a comma list of entity tags compared WEAKLY (the
 * `W/` prefix is ignored on both sides), or `*`, which any current
 * representation matches. A malformed member matches nothing, so the caller is
 * served the full bundle: the safe direction.
 */
function ifNoneMatchHits(header: string | undefined, etag: string): boolean {
    if (header === undefined) return false;
    const opaque = etag.replace(/^W\//, '');
    return header.split(',').some((member) => {
        const tag = member.trim();
        return tag === '*' || tag.replace(/^W\//, '') === opaque;
    });
}

/**
 * [#25785] The document a translations read serves: the locale tree the i18n
 * service holds, without `SERVER_RESOLVED_TRANSLATION_GROUPS`, the groups the
 * server resolves before it serves what they translate. `metadataForms` is the
 * one today: `/meta/types` answers Studio's authoring forms already translated
 * from it, and no browser reads it here. `GetTranslationsResponseSchema`
 * declares the served face without it.
 *
 * ⛔ A COPY, never an edit of `translations`. `getTranslations` hands back the
 * service's own tree (the core fallback and service-i18n both return the stored
 * object), and that tree is the one `/meta/types` translates from: deleting the
 * group in place would leave every later Studio form in English.
 */
function servedTranslations(translations: Record<string, unknown>): Record<string, unknown> {
    const resolvedOnServer: readonly string[] = SERVER_RESOLVED_TRANSLATION_GROUPS;
    const served: Record<string, unknown> = {};
    for (const [group, value] of Object.entries(translations)) {
        if (!resolvedOnServer.includes(group)) served[group] = value;
    }
    return served;
}

/**
 * [#25785] Answer a translations read with its validator. Every console open
 * read the whole locale bundle again (80–88 KB compressed on a hosted tenant)
 * because nothing let the browser revalidate it.
 *
 * ⛔ The ONE invariant: the validator is a hash of the bytes this answer
 * serves — the whole success envelope, `locale` and `requestedLocale`
 * included — computed on every request. A `304` is answered only on an exact
 * match over those bytes, so a caller is only ever pinned to the bundle it
 * really holds, whatever changed underneath it (an authored translation, a
 * package, the environment the request resolved to). Hashing anything cheaper
 * than the body — a version counter, the bundle object's identity — would
 * break that silently: a missed bump is a stale `304`, and nothing reports it.
 * It is weak (`W/`) because it vouches for the JSON, not for the encoding a
 * compressing layer puts on the wire.
 *
 * The `304` carries the same `ETag` and `Cache-Control` the `200` would
 * (RFC 9110 §15.4.5) and no body: `body` is left out, which both transports
 * write as a body-less response (`JSON.stringify(undefined)` is `undefined`),
 * pinned over a real socket in `i18n-translations-etag.hono.integration.test.ts`.
 */
function translationsAnswer(
    deps: DomainHandlerDeps,
    data: Record<string, unknown>,
    context: HttpProtocolContext,
): HttpDispatcherResult {
    const response = deps.success(data);
    const etag = `W/"${createHash('sha256').update(JSON.stringify(response.body)).digest('base64url')}"`;
    const headers = { ETag: etag, 'Cache-Control': TRANSLATIONS_CACHE_CONTROL };
    if (ifNoneMatchHits(requestHeader(context?.request?.headers, 'if-none-match'), etag)) {
        return { handled: true, response: { status: 304, headers } };
    }
    return { handled: true, response: { ...response, headers } };
}

export function createI18nDomain(deps: DomainHandlerDeps): DomainRoute {
    return {
        prefix: '/i18n',
        handler: (req, context) =>
            handleI18nRequest(deps, req.path.substring(5), req.method, req.query, context),
    };
}

/** Body kept signature-compatible with the legacy `HttpDispatcher.handleI18n`. */
export async function handleI18nRequest(
    deps: DomainHandlerDeps,
    path: string,
    method: string,
    query: any,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    // [#22432] ANONYMOUS BASELINE (ADR-0056 D2) — the FIRST statement, ahead
    // of the service-availability probe and every route below, in the hoisted
    // form `domains/analytics.ts` and `domains/security.ts` use. The bundle
    // this domain serves names every object, field, app, page and dashboard
    // the application declares, and the metadata read of the same object
    // already answers an anonymous caller 401; ADR-0138 D2's door classes and
    // the control-plane allowlist name no translation door.
    //
    // Why here and nowhere else: every `/i18n` face (locales, translations,
    // field labels, both spellings of each) converges on this ONE handler
    // body, whichever transport delivered it, so a single domain-wide gate
    // covers them all and a face added later cannot arrive ungated. ⛔ No
    // second gate at the dispatcher mount.
    //
    // Why ahead of the probe: an anonymous caller must not learn from a 501
    // versus a 401 whether this deployment carries an i18n provider, nor from
    // a 400 which parameters a route reads.
    //
    // The dispatcher hands an unauthenticated request to this handler as the
    // guest envelope (`assembleExecutionContextOrGuest`), which carries no
    // `userId`; an unresolved context carries none either. Both are denied.
    // A client renders its sign-in page from its own built-in strings and
    // reads this domain once it holds a session.
    const ec = context?.executionContext;
    if (shouldDenyAnonymous({ userId: ec?.userId, isSystem: ec?.isSystem, method })) {
        return {
            handled: true,
            response: deps.error(ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, { code: ANONYMOUS_DENY_CODE }),
        };
    }

    const i18nService = await deps.getService(context, CoreServiceName.enum.i18n);
    // [#4058] An empty slot and a slot filled by a self-declared non-handler
    // (`handlerReady: false`, ADR-0076 D12) are the same amount of i18n. Both
    // in-memory providers of this slot really translate, so both declare
    // `degraded` (#4058 step 1 — `createMemoryI18n`, which plugin-dev also
    // wraps) and `handlerReady` defaults to `true` for them: they keep serving.
    // This gate is for an occupant that would answer with invented strings.
    if (!isServiceServeable(i18nService)) return catalogNotImplemented(deps, context, 'i18n_service_unavailable');

    const m = method.toUpperCase();
    const parts = path.replace(/^\/+/, '').split('/').filter(Boolean);

    if (m !== 'GET') return { handled: false };

    // GET /i18n/locales
    if (parts[0] === 'locales' && parts.length === 1) {
        // Descriptors, not the raw `string[]` `getLocales()` hands back —
        // that is what `GetLocalesResponseSchema` declares and what
        // service-i18n already emitted for this same route. Passing the bare
        // array through made one endpoint answer in two shapes depending on
        // which provider mounted it, the dispatcher's contradicting the SDK's
        // own `GetLocalesResponse` type.
        const defaultLocale = typeof i18nService.getDefaultLocale === 'function' ? i18nService.getDefaultLocale() : undefined;
        const locales = toLocaleDescriptors(i18nService.getLocales(), defaultLocale);
        // [#36504] The language the app's own text is authored in: the
        // declared `i18n.sourceLocale`, else the default locale — the
        // collapse every metadata-document translator makes, and the CALLER's
        // to make (`II18nService.getSourceLocale` reports only what was
        // declared). A client that edits labels reads it to tell an edit of
        // the source text from a translation. Absent when neither is known.
        const declaredSource = typeof i18nService.getSourceLocale === 'function' ? i18nService.getSourceLocale() : undefined;
        const sourceLocale = declaredSource || defaultLocale || undefined;
        // [objectstack#36809] The deployment's DECLARED fallback chain — the
        // `getFallbackLocale()` the server's own metadata translations hand
        // the spec resolvers as `fallbackChain` (`metaTranslateOptions`,
        // `@objectstack/rest`), read by the same feature-detected accessor
        // under the same condition (a non-empty string), so a client that
        // resolves translated metadata itself walks the locales the server
        // walks. Absent when the service declares none: the server threads a
        // declaration, it never invents one.
        const declaredFallback = typeof i18nService.getFallbackLocale === 'function' ? i18nService.getFallbackLocale() : undefined;
        const fallbackChain = typeof declaredFallback === 'string' && declaredFallback.length > 0 ? [declaredFallback] : undefined;
        const fallbackFlows = fallbackChain ? await flowsReadingFallback(deps, context, i18nService, fallbackChain, sourceLocale) : undefined;
        return {
            handled: true,
            response: deps.success({
                locales,
                ...(sourceLocale ? { sourceLocale } : {}),
                ...(fallbackChain ? { fallbackChain } : {}),
                ...(fallbackFlows ? { fallbackFlows: fallbackFlows.names } : {}),
                ...(fallbackFlows && Object.keys(fallbackFlows.sources).length > 0
                    ? { flowSourceLocales: fallbackFlows.sources } : {}),
            }),
        };
    }

    // GET /i18n/translations/:locale  OR  /i18n/translations?locale=xx
    if (parts[0] === 'translations') {
        let locale = parts[1] ? decodePathSegment(parts[1], 'locale') : undefined;
        if (!parts[1]) {
            const read = readQueryLocale(deps, query);
            if ('refused' in read) return read.refused;
            locale = read.locale;
        }
        if (!locale) return { handled: true, response: deps.error('Missing locale parameter', 400) };

        let translations = i18nService.getTranslations(locale);

        // Locale fallback: try resolving to an available locale when
        // the exact code yields empty translations (e.g. zh → zh-CN).
        if (Object.keys(translations).length === 0) {
            const availableLocales = typeof i18nService.getLocales === 'function'
                ? i18nService.getLocales() : [];
            const resolved = resolveLocale(locale, availableLocales);
            if (resolved && resolved !== locale) {
                translations = i18nService.getTranslations(resolved);
                return translationsAnswer(
                    deps,
                    { locale: resolved, requestedLocale: locale, translations: servedTranslations(translations) },
                    context,
                );
            }
        }

        return translationsAnswer(deps, { locale, translations: servedTranslations(translations) }, context);
    }

    // GET /i18n/labels/:object/:locale  OR  /i18n/labels/:object?locale=xx
    if (parts[0] === 'labels' && parts.length >= 2) {
        const objectName = decodePathSegment(parts[1], 'object name');
        let locale = parts[2] ? decodePathSegment(parts[2], 'locale') : undefined;
        if (!parts[2]) {
            const read = readQueryLocale(deps, query);
            if ('refused' in read) return read.refused;
            locale = read.locale;
        }
        if (!locale) return { handled: true, response: deps.error('Missing locale parameter', 400) };

        // Locale fallback for labels endpoint
        const availableLocales = typeof i18nService.getLocales === 'function'
            ? i18nService.getLocales() : [];
        const resolved = resolveLocale(locale, availableLocales);
        if (resolved) locale = resolved;

        if (typeof i18nService.getFieldLabels === 'function') {
            const labels = i18nService.getFieldLabels(objectName, locale);
            return { handled: true, response: deps.success({ object: objectName, locale, labels }) };
        }
        // Fallback: derive field labels from the locale's translation bundle.
        // This is not really a fallback — `getFieldLabels` is optional on
        // `II18nService` and nothing implements it, so this is the path every
        // provider takes. [#4127] That first clause only became TRUE with this
        // change: the method was probed here and in service-i18n while the
        // contract never declared it. Declared now, so the probe reads an
        // optional capability instead of a second, unwritten contract.
        // Shared with service-i18n's identical derivation so
        // the next bundle-shape change cannot fix one copy and miss the other,
        // which is how this one went on scanning the retired flat
        // `o.<object>.fields.<field>` dialect after #3778 and returned `{}`
        // for every provider (#3833).
        const translations = i18nService.getTranslations(locale) as TranslationData | undefined;
        const labels = resolveObjectFieldLabels(translations, objectName);
        return { handled: true, response: deps.success({ object: objectName, locale, labels }) };
    }

    return { handled: false };
}

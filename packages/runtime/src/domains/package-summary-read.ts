// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42129] `GET /packages/summary` — the package list slimmed to what a page
 * that needs no whole manifest reads, answered with its validator (`ListPackageSummariesResponseSchema`,
 * `@objectstack/spec/api`, whose docblock is the contract).
 *
 * The full list carried every manifest whole (605 KB on a hosted tenant) to a
 * console gate that reads five members per row, on every full page load, with
 * no validator. This answer keeps those members, and since #43261 the two
 * more the Studio surface reads (`version`, `admittedTypes`), in the full
 * list's own row nesting, and sends `Cache-Control: private, no-cache` with a weak `ETag`.
 *
 * ⛔ The ONE invariant: the ETag is the hash of the answer this request is
 * sent (`representationEtag`, `@objectstack/types`), computed on every request
 * after the read gate. So a package any producer installs, removes or turns
 * read-only — a client write or a server-side one such as an agent's — moves
 * it, and a caller's `If-None-Match` is answered `304` only when it holds the
 * representation the server would send it now. ⛔ Never a registry counter as
 * the validator (ADR-0156 D2). The gate is the caller's own business: the
 * door runs this only after `requireReadCapability`, so a refused caller is
 * answered `403`, never `304`.
 *
 * `Vary` is the transport's: every credentialed answer under the API namespace
 * names `Cookie` and `Authorization` (`credentialed-answer-cache.ts`,
 * `@objectstack/plugin-hono-server`), which keeps a `private, no-cache` policy
 * as it is.
 *
 * Lives beside `packages.ts` (which adds only the route match) because that
 * file is past its size line.
 */

import { ifNoneMatchHits, representationEtag, REVALIDATE_PRIVATE_CACHE_CONTROL } from '@objectstack/types';
import { isWritablePackage } from '@objectstack/metadata-protocol';
import { ORGANIZATION_CUSTOMIZATION_METADATA_TYPES } from '@objectstack/spec/kernel';
import type { HttpDispatcherResult, HttpProtocolContext } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import { isOrganizationCustomizationPackageIn } from './package-organization-customization.js';

/** The manifest members a summary row keeps — `PackageSummaryManifestSchema`. */
const SUMMARY_MANIFEST_MEMBERS = ['id', 'name', 'scope', 'namespace', 'version'] as const;

/**
 * One registry row as the summary serves it: the full list's row projected
 * onto its manifest's id, name, scope, namespace and version (each kept only
 * when it is a string, so an absent member stays absent), the server's
 * `writable` verdict and, on the organization customization package alone, the
 * types it takes, both from the predicates the full list stamps with
 * (`withServedVerdicts`, `packages.ts`). A row with no id is not a package the
 * full list names by id either, and is left out.
 */
function toPackageSummary(
    engine: unknown,
    pkg: unknown,
): { manifest: Record<string, string>; writable: boolean; admittedTypes?: string[] } | null {
    if (pkg === null || typeof pkg !== 'object') return null;
    const row = pkg as { manifest?: unknown; id?: unknown };
    const source = (row.manifest && typeof row.manifest === 'object' ? row.manifest : {}) as Record<string, unknown>;
    const id = typeof source.id === 'string' && source.id ? source.id : typeof row.id === 'string' && row.id ? row.id : undefined;
    if (id === undefined) return null;
    const manifest: Record<string, string> = { id };
    for (const member of SUMMARY_MANIFEST_MEMBERS) {
        if (member !== 'id' && typeof source[member] === 'string') manifest[member] = source[member] as string;
    }
    return {
        manifest,
        writable: isWritablePackage(engine, id),
        ...(isOrganizationCustomizationPackageIn(engine, id)
            ? { admittedTypes: [...ORGANIZATION_CUSTOMIZATION_METADATA_TYPES] }
            : {}),
    };
}

/**
 * A request header off the dispatcher context: the WHATWG `Headers` shape or a
 * plain record (the shapes `context.request.headers` arrives in).
 */
function requestHeader(headers: unknown, lower: string): unknown {
    if (!headers || typeof headers !== 'object') return undefined;
    const h = headers as { get?: unknown } & Record<string, unknown>;
    const raw = typeof h.get === 'function' ? (h.get as (name: string) => unknown).call(headers, lower) : h[lower];
    return raw ?? undefined;
}

/**
 * The answer of `GET /packages/summary`, for a caller the read gate already
 * admitted: every registry row summarized, under its validator, or a bodiless
 * `304` carrying the same `ETag` and `Cache-Control` (RFC 9110 §15.4.5) when
 * the request's `If-None-Match` names it.
 */
export function answerPackageSummaries(
    deps: DomainHandlerDeps,
    engine: unknown,
    registry: { getAllPackages(): unknown[] },
    context: HttpProtocolContext,
): HttpDispatcherResult {
    const packages = registry.getAllPackages()
        .map((p) => toPackageSummary(engine, p))
        .filter((p): p is NonNullable<typeof p> => p !== null);
    const response = deps.success({ packages });
    const etag = representationEtag(response.body);
    const headers = { ETag: etag, 'Cache-Control': REVALIDATE_PRIVATE_CACHE_CONTROL };
    if (ifNoneMatchHits(requestHeader(context?.request?.headers, 'if-none-match'), etag)) {
        return { handled: true, response: { status: 304, headers } };
    }
    return { handled: true, response: { ...response, headers } };
}

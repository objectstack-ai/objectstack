// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42129] `GET /packages/summary` — the package list slimmed to what a page
 * that needs no whole manifest reads, answered with its validator (`ListPackageSummariesResponseSchema`,
 * `@objectstack/spec/api`, whose docblock is the contract).
 *
 * The full list carried every manifest whole (605 KB on a hosted tenant) to a
 * console gate that reads five members per row, on every full page load, with
 * no validator. This answer keeps those members, since #43261 the two more
 * the Studio surface reads (`version`, `admittedTypes`; `syncedTypes` came with
 * #46783), and since #44850 the
 * ones Setup → Installed Apps draws its list from (`source`, `status`,
 * `enabled`, `disableable`, `uninstallable`, `manifest.type`,
 * `manifest.dependencies`), in the full list's own row nesting, and sends
 * `Cache-Control: private, no-cache` with a weak `ETag`.
 *
 * ⛔ The ONE invariant: the ETag is the hash of the answer this request is
 * sent (`representationEtag`, `@objectstack/types`), computed on every request
 * after the read gate. So a package any producer publishes, installs, removes or turns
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
import type { HttpDispatcherResult, HttpProtocolContext } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The manifest's string members a summary row keeps — `PackageSummaryManifestSchema`. */
const SUMMARY_MANIFEST_STRINGS = ['name', 'scope', 'namespace', 'version', 'type'] as const;

/** The registry row's own members a summary row keeps — `PackageSummarySchema`. */
const SUMMARY_ROW_MEMBERS = ['source', 'status', 'enabled'] as const;

/** The verdicts, `admittedTypes` and `syncedTypes` a read door stamps on a row. */
interface ServedVerdicts {
    writable: boolean;
    disableable: boolean;
    uninstallable: boolean;
    admittedTypes?: string[];
    syncedTypes?: string[];
}

/**
 * The stamp of a row's verdicts (`packages.ts`: `withServedVerdicts`, or
 * `withUnloadedVerdicts` for a package that is stored and not loaded), handed
 * in by the door because that file imports this one: the summary row's verdicts
 * are the full list's, stamped by the same function. ⛔ Never ask a verdict's
 * predicate here.
 */
export type StampServedVerdicts = (engine: unknown, row: { manifest: { id: string; syncable?: unknown } }) => ServedVerdicts;

/**
 * [#46686] One package both list doors serve (`listedPackages`, `packages.ts`):
 * its record and the stamp of its verdicts. One listing for the two doors, so
 * the summary carries every package the full list carries, one that waits for a
 * restart or was refused (`status` `installing` / `error`) included. ⛔ Never
 * read the registry here.
 */
export interface ListedPackageRow {
    readonly record: any;
    readonly stamp: StampServedVerdicts;
}

interface SummaryRow extends ServedVerdicts {
    manifest: { id: string; dependencies?: Record<string, string> } & Record<string, unknown>;
    source?: unknown;
    status?: unknown;
    enabled?: unknown;
}

/**
 * The manifest's declared package dependencies: a map of package id to version
 * range. A boot-time plugin manifest may hold a LIST of plugin ids under the
 * same key (its start order); that is no such map, and the row omits it.
 */
function declaredDependencies(value: unknown): Record<string, string> | undefined {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    return Object.values(value).every((range) => typeof range === 'string') ? (value as Record<string, string>) : undefined;
}

/**
 * One listed row as the summary serves it: the full list's row projected
 * onto its manifest's id, name, scope, namespace, version and type (each kept
 * only when it is a string, so an absent member stays absent) and its declared
 * dependencies, the row's `source`, `status` and `enabled`, and the verdicts
 * the full list stamps. A row with no id is not a package the full list names
 * by id either, and is left out.
 */
function toPackageSummary(engine: unknown, pkg: unknown, stamp: StampServedVerdicts): SummaryRow | null {
    if (pkg === null || typeof pkg !== 'object') return null;
    const row = pkg as { manifest?: unknown; id?: unknown } & Record<string, unknown>;
    const source = (row.manifest && typeof row.manifest === 'object' ? row.manifest : {}) as Record<string, unknown>;
    const id = typeof source.id === 'string' && source.id ? source.id : typeof row.id === 'string' && row.id ? row.id : undefined;
    if (id === undefined) return null;
    const manifest: SummaryRow['manifest'] = { id };
    for (const member of SUMMARY_MANIFEST_STRINGS) {
        if (typeof source[member] === 'string') manifest[member] = source[member];
    }
    const dependencies = declaredDependencies(source.dependencies);
    if (dependencies) manifest.dependencies = dependencies;
    const { writable, disableable, uninstallable, admittedTypes, syncedTypes } = stamp(engine, { manifest: { id, syncable: source.syncable } });
    return {
        manifest,
        ...Object.fromEntries(SUMMARY_ROW_MEMBERS.filter((m) => row[m] !== undefined).map((m) => [m, row[m]])),
        writable,
        disableable,
        uninstallable,
        ...(admittedTypes ? { admittedTypes } : {}),
        ...(syncedTypes ? { syncedTypes } : {}),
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
 * admitted: every listed package summarized, under its validator, or a bodiless
 * `304` carrying the same `ETag` and `Cache-Control` (RFC 9110 §15.4.5) when
 * the request's `If-None-Match` names it.
 */
export function answerPackageSummaries(
    deps: DomainHandlerDeps,
    engine: unknown,
    listed: readonly ListedPackageRow[],
    context: HttpProtocolContext,
): HttpDispatcherResult {
    const packages = listed
        .map(({ record, stamp }) => toPackageSummary(engine, record, stamp))
        .filter((p): p is NonNullable<typeof p> => p !== null);
    const response = deps.success({ packages });
    const etag = representationEtag(response.body);
    const headers = { ETag: etag, 'Cache-Control': REVALIDATE_PRIVATE_CACHE_CONTROL };
    if (ifNoneMatchHits(requestHeader(context?.request?.headers, 'if-none-match'), etag)) {
        return { handled: true, response: { status: 304, headers } };
    }
    return { handled: true, response: { ...response, headers } };
}

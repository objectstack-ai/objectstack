// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `GET {metaPath}/_loose-counts` — per metadata type, how many of the items the
 * caller may list belong to no package (#42690). The console's installed-apps
 * page asks it once, where it used to read every writable type's whole list.
 *
 * ## The number is the list's
 *
 * Each type is listed for THIS caller exactly as `GET {metaPath}/:type` lists
 * it (the same protocol read, then the same `createMetaListAnswer` chain over
 * the same sources), and the rows of that answer are counted with the
 * predicate the console draws its "Loose" list with (`isLooseMetadataItem`).
 * So a dashboard the caller may not open is in neither. ⛔ Never a count of
 * stored `sys_metadata` rows, and never the diagnostics sweep, which gates
 * nothing per caller. `meta-loose-counts-route.test.ts` holds the two equal.
 *
 * The one port that differs is the translation: it rewrites labels, never
 * which rows are served, and the transport's own reads the type off
 * `req.params.type`, which this path has not got.
 *
 * ## What is not a number
 *
 * - A type the caller may not list ({@link metaReadGate.metaTypeReadRefusal})
 *   and a type whose list could not be built are named in `uncounted`.
 * - A `503` from any list is the metadata store or the authorization store
 *   being down: whether items exist is unknown, so the whole read answers it
 *   (the diagnostics sweep's rule, `protocol-meta-diagnostics.ts`, #8855).
 *
 * ## The door
 *
 * Anonymous and policy-gated callers, and a caller with no resolvable grants,
 * are refused by the umbrella every `/meta` route registers through. The query
 * set is closed and empty. The lists are built one after another: 34 types
 * took 0.1 to 0.2 s on the showcase, and in parallel no less.
 */

import { rethrowAuthzStoreUnavailable } from '@objectstack/core';
import { isLooseMetadataItem, type GetLooseItemCountsResponse, type GetMetaItemsRequest } from '@objectstack/spec/api';
import { resolveThrownHttpError, sendError, sendOk, sendServerFault } from '@objectstack/types';
import { logWarn } from './log.js';
import type { MetaRouteScope, TransportScopedMetaRequest } from './meta-collection-routes.js';
import * as metaReadGate from './meta-item-read-gate.js';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import type { RestServer } from './rest-server.js';

/** The closed query-parameter set of `GET {metaPath}/_loose-counts`: none. */
export const META_LOOSE_COUNTS_PARAMS: readonly string[] = [];

/** The `RestServer` members {@link registerMetaLooseCountsRoute} reads, typed as the class members. */
export interface MetaLooseCountsRouteHost {
    readonly routeManager: RestServer['routeManager'];
    resolveProtocol: RestServer['resolveProtocol'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    metaListAnswerSources: RestServer['metaListAnswerSources'];
    metaTypeSingular: (typeof RestServer)['metaTypeSingular'];
}

/** The types that take a runtime write, in the order `GET {metaPath}` lists them: only these can hold a loose item. */
function runtimeWritableTypes(listing: unknown): string[] | undefined {
    const entries = (listing as { entries?: unknown } | null | undefined)?.entries;
    if (!Array.isArray(entries)) return undefined;
    return entries
        .filter((e) => typeof e?.type === 'string' && (e.allowRuntimeCreate === true || e.allowEnvironmentOverlay === true))
        .map((e) => e.type as string);
}

/**
 * Register `GET {metaPath}/_loose-counts`, behind
 * `metadata.endpoints.maintenance`, with the server's members as `this` and the
 * `/meta` head bindings as `scope`. MUST be registered before
 * `GET {metaPath}/:type`, which would otherwise capture the segment
 * (`meta-route-registration-order.test.ts`).
 */
export function registerMetaLooseCountsRoute(this: MetaLooseCountsRouteHost, scope: MetaRouteScope): void {
    const { metadata, metaPath, isScoped } = scope;
    if (metadata.endpoints.maintenance === false) return;
    this.routeManager.register({
        method: 'GET',
        path: `${metaPath}/_loose-counts`,
        handler: async (req: any, res: any) => {
            try {
                if (refuseUnknownQueryParams(req, res, META_LOOSE_COUNTS_PARAMS)) return;
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const caller = await this.resolveExecCtx(environmentId, req).catch(rethrowAuthzStoreUnavailable);
                const protocol = await this.resolveProtocol(environmentId, req);
                const types = runtimeWritableTypes(await protocol.getMetaTypes());
                if (types === undefined) {
                    return sendError(res, 501, 'NOT_IMPLEMENTED', 'This kernel does not say which metadata types take a runtime write, so loose items cannot be counted.');
                }
                const sources: metaReadGate.MetaListAnswerSources = {
                    ...this.metaListAnswerSources(environmentId, req, protocol),
                    translateList: async (_metaType, items) => items,
                };
                const answer: GetLooseItemCountsResponse = { counts: [], uncounted: [] };
                for (const type of types) {
                    if (metaReadGate.metaTypeReadRefusal('GET', type, caller)) {
                        answer.uncounted.push(type);
                        continue;
                    }
                    try {
                        const request: TransportScopedMetaRequest<GetMetaItemsRequest> = {
                            type,
                            ...(environmentId ? { environmentId } : {}),
                        };
                        const list = await metaReadGate.createMetaListAnswer(
                            sources,
                            { metaType: this.metaTypeSingular(type), query: {}, previewDrafts: false },
                        )(await protocol.getMetaItems(request));
                        if (!list.ok) {
                            logWarn(`[loose-counts] '${type}' was not counted: the caller's view of '${list.object}' could not be determined.`);
                            answer.uncounted.push(type);
                            continue;
                        }
                        const count = metaReadGate.metaItemsArray(list.data).filter(isLooseMetadataItem).length;
                        answer.counts.push({ type, count });
                    } catch (error: unknown) {
                        // An outage is not a type that cannot be listed: it is the whole answer.
                        if ((error as { status?: unknown } | null | undefined)?.status === 503) throw error;
                        logWarn(`[loose-counts] '${type}' was not counted: its list could not be built.`, error);
                        answer.uncounted.push(type);
                    }
                }
                // One caller's reading at one moment: nothing may keep it.
                res.header('Cache-Control', 'private, no-store');
                return sendOk(res, answer);
            } catch (error: unknown) {
                const thrown = resolveThrownHttpError(error);
                if (thrown.declaredStatus !== undefined && thrown.status >= 400 && thrown.status < 500) {
                    return sendError(res, thrown.status, thrown.code, thrown.message);
                }
                const status = thrown.declaredStatus !== undefined && thrown.status >= 500 ? thrown.status : 500;
                return sendServerFault(res, status, status === 500 ? 'INTERNAL_ERROR' : thrown.code, 'Counting the items that belong to no package failed.', error);
            }
        },
        metadata: {
            summary: 'Count, per metadata type, the items the caller may list that belong to no package',
            tags: ['metadata'],
        },
    });
}

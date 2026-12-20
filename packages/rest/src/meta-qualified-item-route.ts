// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D5, epic #31527 child G1] `GET /meta/:type/:ns/:name` and
 * `GET /meta/:type/_env/:name` — the qualified by-name read, on the REST
 * route manager.
 *
 * It is the item read `GET /meta/:type/:name` with its holder named exactly,
 * and it answers through THAT read's handler (`registerMetaItemReadRoutes`
 * hands it back), never a copy of it:
 *
 *  - an installed namespace: the read is `?package=<the namespace's holder>`,
 *    the exact qualifier the protocol judges (`admitExactQualifier`): the
 *    package's item with its bound overlay, or `409 RESOURCE_CONFLICT` naming
 *    every holder;
 *  - `_env`: the environment's own item, or `409` naming every served
 *    holder (`admitEnvironmentQualifier`), read as a caller with no package;
 *    a name only disabled packages hold answers that read's `404` (#33385),
 *    its draft and layered reads included (#34261), and beside an enabled
 *    package's stored row it is refused naming that package, never the
 *    disabled one (#38753).
 *
 * D5's order, as the runtime dispatcher's `/meta` domain reads the same path:
 * a sub-resource literal in the last position keeps its route — registered
 * before this one, so the route manager's first match is the literal
 * (`/meta/app/crm/history` is the app `crm`'s history; ruling Q1 on #31691);
 * a last segment that is a literal of a type with no such route answers what
 * it answered before this route existed: the host's unmatched answer,
 * `404 ENDPOINT_NOT_FOUND` "Not found". So does a middle segment that is
 * neither `_env` nor an installed namespace. A
 * qualified path that also sends `?package=` names two addresses and is
 * refused `400`; so is one that sends the caller arm, `?callerPackage=`
 * (#32310).
 */

import { rethrowAuthzStoreUnavailable } from '@objectstack/core';
import { sendError } from '@objectstack/types';
import { handleRouteError } from './error-response.js';
import { wantsMetaItemLayers } from './meta-item-read-gate.js';
import {
    META_ITEM_STATE_PARAM,
    META_PREVIEW_PARAM,
    metaItemStateValueRefusalMessage,
    metaPreviewValueRefusalMessage,
} from './meta-item-state-value.js';
import type { MetaRouteScope } from './meta-collection-routes.js';
import type { MetaItemReadHandler } from './meta-item-read-routes.js';
import { mayReadPendingDrafts, type RestServer } from './rest-server.js';

/** The `RestServer` members {@link registerMetaQualifiedItemRoute} reads. */
export interface MetaQualifiedItemRouteHost {
    readonly routeManager: RestServer['routeManager'];
    resolveProtocol: RestServer['resolveProtocol'];
    /** [#33385, review S1] The caller, asked only to judge an admitted draft switch at `_env`. */
    resolveExecCtx: RestServer['resolveExecCtx'];
}

/**
 * How the protocol reads the middle segment (`MetaItemAddress` in
 * `@objectstack/metadata-protocol`, spelled structurally: this package reaches
 * the protocol as a service, never as an import).
 */
type MetaItemAddress =
    | { readonly kind: 'environment' }
    | { readonly kind: 'namespace'; readonly namespace: string; readonly packageId: string };

/** The protocol reads this route asks, feature-detected. */
interface QualifiedAddressProtocol {
    resolveMetaItemAddress?(request: { type: string; segment: string; name: string }): MetaItemAddress | undefined;
    admitEnvironmentQualifier?(request: { type: string; name: string; member?: string }): void;
    getMetaItem?(request: { type: string; name: string; member?: string; state?: 'draft'; previewDrafts?: true }): Promise<{ item?: unknown } | undefined>;
    getMetaItemLayered?: unknown;
}

/**
 * [#33385, #32183 row 17] The `Symbol.for` key of the mark
 * `admitEnvironmentQualifier` sets on its refusal of a name only disabled
 * packages hold (`DISABLED_HOLDERS_ONLY_REFUSAL` in
 * `@objectstack/metadata-protocol`; this package reaches the protocol as a
 * service, never as an import). The runtime dispatcher reads the same key.
 */
const DISABLED_HOLDERS_ONLY_REFUSAL = Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal');

/**
 * [#38753, #32354] The `Symbol.for` key of the judgment that marked refusal
 * carries (`ENVIRONMENT_READ_REFUSAL` in `@objectstack/metadata-protocol`):
 * handed what the read naming no package answered, it returns `_env`'s
 * refusal naming the ENABLED packages that read answers with, or nothing,
 * when `_env` is admitted. The runtime dispatcher reads the same key.
 */
const ENVIRONMENT_READ_REFUSAL = Symbol.for('objectstack.metadata-protocol.environmentReadRefusal');

/** What the read naming no package answered: its answer, or what it threw. */
type EnvironmentReadOutcome = { readonly answer: unknown } | { readonly error: unknown };

/**
 * [#34261] The switches of the read the item read answers this caller, beyond
 * the plain read: an admitted draft switch (`?state=draft` is `state`,
 * `?preview=draft` is `previewDrafts`), as the item read hands them to
 * `getMetaItem`. The layered view (`?layers=`) adds none: its chain withholds
 * every layer whenever the plain read withholds a disabled holder's item
 * (`createMetaLayeredAnswer` step 1b).
 */
interface EnvironmentReadSwitches {
    readonly state?: 'draft';
    readonly previewDrafts?: true;
}

/**
 * Admit `_env` for `request`, or throw the protocol's refusal. A refusal
 * marked {@link DISABLED_HOLDERS_ONLY_REFUSAL} is admitted when the read
 * naming no package withholds the name: a disabled package holds no name,
 * so `_env` answers the read's own 404, naming no package. When that read
 * serves an item or refuses, [#38753, #32354] the refusal's
 * {@link ENVIRONMENT_READ_REFUSAL} judgment answers: `409` naming the
 * ENABLED packages that read answers with (a package holding the name
 * through a stored row the registry has not read), never the disabled one,
 * or, naming none, `_env` admitted, answering as that read does. FROM
 * (`main` 8338d070): the refusal stood, naming the disabled package.
 *
 * [#34261, ADR-0150 2026-11-26 note] The read judged is the one the caller is
 * answered. An admitted draft read (`?state=draft`, `?preview=draft`) is
 * admitted when the plain read AND that draft read withhold the name, so it
 * answers its own 404 (`404 NO_DRAFT` for `?state=draft`, as the by-name
 * draft read answers); an enabled package's stored draft the plain read does
 * not see keeps the refusal, and is never served at `_env`. The layered view
 * (`?layers=`) is judged by the plain read and answers its own 404.
 */
async function admitEnvironmentAddress(
    p: QualifiedAddressProtocol,
    request: { type: string; name: string; member?: string },
    answeredRead: () => Promise<EnvironmentReadSwitches>,
): Promise<void> {
    try {
        p.admitEnvironmentQualifier?.(request);
    } catch (refusal) {
        if ((refusal as Record<symbol, unknown> | null)?.[DISABLED_HOLDERS_ONLY_REFUSAL] !== true
            || typeof p.getMetaItem !== 'function') throw refusal;
        const getMetaItem = p.getMetaItem.bind(p);
        const read = async (switches: EnvironmentReadSwitches): Promise<EnvironmentReadOutcome> => {
            try {
                return { answer: await getMetaItem({ ...request, ...switches }) };
            } catch (error) {
                return { error };
            }
        };
        // The strict draft read's absence is its `404 NO_DRAFT` (no other read
        // throws it); any other failure is no withheld name.
        const withheld = (outcome: EnvironmentReadOutcome): boolean => ('error' in outcome
            ? (outcome.error as { code?: unknown } | null)?.code === 'NO_DRAFT'
            : (outcome.answer as { item?: unknown } | undefined)?.item == null);
        // [#38753] Not withheld: the enabled holders that read answers with judge `_env`.
        const judge = (outcome: EnvironmentReadOutcome): void => {
            const restate = (refusal as Record<symbol, unknown>)[ENVIRONMENT_READ_REFUSAL];
            if (typeof restate !== 'function') throw refusal;
            const restated = (restate as (outcome: EnvironmentReadOutcome) => unknown)(outcome);
            if (restated !== undefined) throw restated;
        };
        const plain = await read({});
        if (!withheld(plain)) return judge(plain);
        const switches = await answeredRead();
        if (Object.keys(switches).length === 0) return;
        const answered = await read(switches);
        if (!withheld(answered)) judge(answered);
    }
}

/** What the host answered this path before the route existed: its unmatched 404. */
function routeNotFound(res: any): void {
    sendError(res, 404, 'ENDPOINT_NOT_FOUND', 'Not found');
}

/** A copy of `req` addressed as the bare item read, with `params` and `query` replaced. */
function asItemRead(req: any, params: Record<string, unknown>, query: Record<string, unknown>): any {
    return Object.assign(Object.create(Object.getPrototypeOf(req ?? {})), req, { params, query });
}

/**
 * Register `GET {metaPath}/:type/:ns/:name`. Call it AFTER every other `/meta`
 * route, so each literal three-segment sibling is matched first.
 */
export function registerMetaQualifiedItemRoute(
    this: MetaQualifiedItemRouteHost,
    scope: MetaRouteScope,
    readItem: MetaItemReadHandler | undefined,
): void {
    if (!readItem) return;
    const { metaPath, isScoped } = scope;
    this.routeManager.register({
        method: 'GET',
        path: `${metaPath}/:type/:ns/:name`,
        handler: async (req: any, res: any) => {
            try {
                const { ns: segment, ...params } = (req.params ?? {}) as Record<string, string>;
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req) as unknown as QualifiedAddressProtocol;
                const address = typeof p?.resolveMetaItemAddress === 'function'
                    ? p.resolveMetaItemAddress({ type: params.type, segment, name: params.name })
                    : undefined;
                if (!address) return routeNotFound(res);
                const query = { ...((req.query ?? {}) as Record<string, unknown>) };
                // [ADR-0150 D3, #32310] A qualified address is already exact,
                // so the caller arm beside it names a second address: refused
                // like `?package=`, naming both.
                if (query.callerPackage !== undefined) {
                    sendError(res, 400, 'VALIDATION_ERROR',
                        `The path names its ${address.kind === 'environment' ? 'environment' : `namespace '${segment}'`} `
                        + 'as the exact qualifier, so `?callerPackage=` cannot resolve the name from another package. Send one '
                        + 'of the two: the bare path with `?callerPackage=`, or the qualified path (ADR-0150 D3, D5).');
                    return;
                }
                // Two qualifiers on one read name two addresses; neither is picked.
                if (query.package !== undefined) {
                    sendError(res, 400, 'VALIDATION_ERROR',
                        `The path names its ${address.kind === 'environment' ? 'environment' : `namespace '${segment}'`} `
                        + 'as the exact qualifier, so `?package=` cannot name another one. Send one of the two (ADR-0150 D5).');
                    return;
                }
                // [#42057] A draft switch whose value the item read does not
                // understand is refused HERE, before the environment address
                // is admitted: that admission reads the switches, so a
                // mistyped `?state=drafts` / `?preview=drafts` was judged there
                // as no switch (a `409` or the plain read) before the item read
                // could refuse it. The runtime dispatcher asks the item read's
                // decision before its admission, so both transports now answer
                // the same 400. A repeated value is left to the item read's
                // arity rule.
                {
                    const switches: Record<string, unknown> = {};
                    for (const name of [META_ITEM_STATE_PARAM, META_PREVIEW_PARAM]) {
                        if (typeof query[name] === 'string') switches[name] = query[name];
                    }
                    const valueRefusal = metaItemStateValueRefusalMessage(switches) ?? metaPreviewValueRefusalMessage(switches);
                    if (valueRefusal !== undefined) {
                        sendError(res, 400, 'VALIDATION_ERROR', valueRefusal);
                        return;
                    }
                }
                if (address.kind === 'namespace') {
                    query.package = address.packageId;
                } else {
                    const member = typeof query.member === 'string' && query.member !== '' ? query.member : undefined;
                    // [#33385, review S1, #34261] The read the item read answers this
                    // caller: the layered view when `?layers=` asks for it and the
                    // protocol has one (the item read answers it first, before
                    // either draft switch), else the draft switches a caller
                    // `mayReadPendingDrafts` admits, else the plain read.
                    const answeredRead = async (): Promise<EnvironmentReadSwitches> => {
                        if (wantsMetaItemLayers(query) && typeof p.getMetaItemLayered === 'function') return {};
                        const draft = (value: unknown) => typeof value === 'string' && value.toLowerCase() === 'draft';
                        if (!draft(query.state) && !draft(query.preview)) return {};
                        if (!mayReadPendingDrafts(await this.resolveExecCtx(environmentId, req).catch(rethrowAuthzStoreUnavailable))) return {};
                        return { ...(draft(query.state) ? { state: 'draft' as const } : {}), ...(draft(query.preview) ? { previewDrafts: true as const } : {}) };
                    };
                    await admitEnvironmentAddress(p, { type: params.type, name: params.name, ...(member ? { member } : {}) }, answeredRead);
                }
                await readItem(asItemRead(req, params, query), res);
            } catch (error: any) {
                // [#32201] A shareable namespace both owners hold, or `_env`
                // for a name the environment does not hold: the refusal with
                // its holders as `details.candidates`.
                handleRouteError(res, error, undefined, { packageScopedCandidates: true });
            }
        },
        metadata: {
            summary: 'Get a metadata item by its qualified address (ADR-0150 D5)',
            tags: ['metadata'],
        },
    });
}

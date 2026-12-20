// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27627] `GET {metaPath}/app/:appId/bundle` — the app metadata bundle
 * (`AppMetadataBundleResponseSchema`, `@objectstack/spec/api`).
 *
 * One request answers the metadata reads a console made one by one while it
 * worked inside an app: the app, each object it opened, and the views, pages
 * and dashboards those draw. The spec module's header carries what each member
 * list holds and the cache contract; this header carries how it is built.
 *
 * ## Every member is THE item answer, asked as the same caller
 *
 * Each member — the app included — is fetched the way the plain read's
 * uncached arm fetches it (`getMetaItem({ type, name })`) and answered by
 * `createMetaItemAnswer` in `./meta-item-read-gate.ts`, the ONE item chain
 * `GET /meta/:type/:name` and the runtime dispatcher's item read both call,
 * under the rendered read's policy (`{ arms: 'all', app: 'gate' }`) and the
 * member's own field-visibility posture (`resolveObjectMasker`, resolved before
 * the fetch). The per-caller gate, the doc locale collapse, the ADR-0106 mask,
 * the translation, `sortability` and the public-form intake reason are
 * therefore whatever that chain applies, by construction; ⛔ this module adds
 * no judgement of its own and copies no gate. The uncached arm is the one
 * chosen because it is the chain's own entry — the cached arm reaches the same
 * gate and mask through the same functions for the two types it serves gated,
 * and serves the published value under a validator this bundle replaces with
 * the bundle's own (below).
 *
 * A member the chain refuses (`absent`, `app-permission`,
 * `audience-permission`, `docs-audience`), or whose fetch throws the bare
 * not-found the item read answers as absent, is left out. The app's own
 * refusal is the whole answer, written by the item read's emitter
 * (`sendMetaReadRefusal`) byte for byte. A mask fault, and any other thrown
 * read, is the whole answer too: a member that could not be judged is never
 * served as one that is absent.
 *
 * ## Which items are members
 *
 * Read from the app document the caller is SERVED — the gate has already
 * pruned its navigation — so an entry the caller may not open reaches nothing.
 * The relationship scan, the views bound to an object and the pages bound to
 * one are found in the protocol's whole-type lists (`metaListSource`, the same
 * source the read gate reads), which only NAME candidates: every candidate is
 * then answered through the item chain above. A list read that throws is the
 * whole answer — an enumeration that failed is never served as one that found
 * nothing.
 *
 * ## The validator
 *
 * The `/meta` reads' one rule, `metaRepresentationCaching` and
 * `sendMetaRepresentation` (`./meta-representation-validator.ts`, over
 * `representationEtag` in `@objectstack/types`): the weak `ETag` hashes the
 * JSON this response sends, so it folds every per-caller dimension the members
 * were judged under (the gate, the mask, the runtime view, the intake reason)
 * and the locale, because each of them changes those bytes; two callers are
 * answered one validator only when they are sent the same body. The posture is
 * `private, no-cache`, and a matching `If-None-Match` is a bodiless `304`. A
 * member served under an undetermined field visibility (ADR-0106 D6 tier 2)
 * carries its `private, no-store` and no validator, and so does the whole
 * bundle, as that item's read does. `metadata.enableCache: false` sends no
 * validator, as it does for the item reads.
 *
 * ## The validator memo (ADR-0156 D3 as amended, #42127)
 *
 * The validator is still the hash of the body this caller is sent, computed
 * by every build. What changed is that a revalidation does not always build:
 * the door remembers, per caller and in process, the validator its last
 * build issued and the readings of every source that build read
 * (`./meta-validator-memo.ts`, {@link BUNDLE_MEMO_PORTS}). A request whose
 * `If-None-Match` names that validator, while every reading is unmoved and
 * the entry is inside its bound, is answered the same bodiless `304` with the
 * same headers, without building, masking or hashing anything. Every other
 * request builds as described above and refreshes the memo. A build that a
 * reading moved under, that reached a source with no counter, or that issued
 * no validator leaves no entry. The caller is resolved on every request, a
 * hit included: nothing here caches an identity, a session or a permission
 * answer (ADR-0127 D7).
 *
 * The closed query-parameter set is empty (AGENTS.md, Route & surface
 * ownership 5). The route registers through the per-item switch inside the
 * `/meta` umbrella, so the anonymous deny and the type-level admissions apply
 * to it as to every `/meta` route.
 */

import { ObjectSchemaMaskEvaluationError } from '@objectstack/metadata-core';
import type { GetMetaItemRequest, GetMetaItemsRequest } from '@objectstack/spec/api';
import { deriveViewContainerObject } from '@objectstack/spec/ui';
import { measureServerTiming } from '@objectstack/observability';
import { ifNoneMatchHits, REVALIDATE_PRIVATE_CACHE_CONTROL } from '@objectstack/types';
import { handleRouteError, sendFieldVisibilityFault, thrownAnswerIsBareNotFound } from './error-response.js';
import type { MetaRouteScope } from './meta-collection-routes.js';
import * as metaReadGate from './meta-item-read-gate.js';
import type { MetaItemAnswer, MetaItemAnswerSources, MetaReadGateCaller, MetaReadGatePolicy } from './meta-item-read-gate.js';
import { metaRepresentationCaching, sendMetaRepresentation } from './meta-representation-validator.js';
import { callerMemoKey, MetaValidatorMemo, sameReadings } from './meta-validator-memo.js';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import { sendMetaItemAbsent, type RestServer } from './rest-server.js';

/** The closed query-parameter set of `GET {metaPath}/app/:appId/bundle`: EMPTY. */
export const META_APP_BUNDLE_PARAMS: readonly string[] = [];

/** The relationship field types whose `reference` makes an object an inbound relation. */
const RELATIONSHIP_TYPES = new Set(['lookup', 'master_detail']);

/** The rendered read's gate policy — `GET /meta/:type/:name` without `?state=draft`. */
const RENDERED_READ_POLICY: MetaReadGatePolicy = Object.freeze({ arms: 'all', app: 'gate' });

/**
 * The `RestServer` members {@link registerMetaAppBundleRoute} reads — every
 * one of them, and no other. Each is typed AS the class member, so a change to
 * a member's signature on the class is a change here too. No route manager:
 * the route registers through the scope's per-item registrar, which reads the
 * umbrella's wrapping one at call time.
 */
export interface MetaAppBundleBuildHost {
    resolveProtocol: RestServer['resolveProtocol'];
    resolveObjectMasker: RestServer['resolveObjectMasker'];
    metaItemAnswerSources: RestServer['metaItemAnswerSources'];
    metaListSource: RestServer['metaListSource'];
    sendMetaReadRefusal: (typeof RestServer)['sendMetaReadRefusal'];
}

/**
 * [#42127] The `RestServer` members the validator memo reads to take its key
 * and readings ({@link readBundleMemoState}) that no build port hands over:
 * the request's environment, its translation service and its data engine —
 * the ones the build's ports resolve. The caller, the `security` service and
 * the service probe are read through the build's own ports.
 */
export interface MetaAppBundleMemoHost {
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveI18nService: RestServer['resolveI18nService'];
    objectQLProvider: RestServer['objectQLProvider'];
}

/** Every member the route reads: the build's, and the memo's. */
export interface MetaAppBundleRouteHost extends MetaAppBundleBuildHost, MetaAppBundleMemoHost {}

/** The names an app's navigation reaches, per member type, in navigation order. */
export interface AppNavigationReach {
    objects: string[];
    views: string[];
    pages: string[];
    dashboards: string[];
}

/** A non-empty string, or `undefined`. */
function nameOf(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Append `name` to `list` once. */
function addOnce(list: string[], name: string | undefined): void {
    if (name !== undefined && !list.includes(name)) list.push(name);
}

/**
 * What an app's navigation reaches: every `object` entry's `objectName` and
 * `viewName`, every `page` entry's `pageName` and every `dashboard` entry's
 * `dashboardName`, in the trees the read gate's navigation prune walks —
 * top-level `navigation`, each area's `navigation`, and `children` at any
 * depth.
 */
export function appNavigationReach(app: unknown): AppNavigationReach {
    const reach: AppNavigationReach = { objects: [], views: [], pages: [], dashboards: [] };
    const walk = (entries: unknown): void => {
        if (!Array.isArray(entries)) return;
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue;
            const e = entry as Record<string, unknown>;
            if (e.type === 'object') {
                addOnce(reach.objects, nameOf(e.objectName));
                addOnce(reach.views, nameOf(e.viewName));
            } else if (e.type === 'page') {
                addOnce(reach.pages, nameOf(e.pageName));
            } else if (e.type === 'dashboard') {
                addOnce(reach.dashboards, nameOf(e.dashboardName));
            }
            walk(e.children);
        }
    };
    if (app && typeof app === 'object') {
        const a = app as Record<string, unknown>;
        walk(a.navigation);
        if (Array.isArray(a.areas)) {
            for (const area of a.areas) walk((area as Record<string, unknown> | null)?.navigation);
        }
    }
    return reach;
}

/** The fields of an object document, from either stored shape of `fields`. */
function fieldsOf(item: unknown): any[] {
    const fields = (item as { fields?: unknown } | null)?.fields;
    if (Array.isArray(fields)) return fields;
    if (fields && typeof fields === 'object') return Object.values(fields);
    return [];
}

/**
 * The objects with a relationship field (`lookup` / `master_detail`) whose
 * `reference` names one of `targets`, in list order, excluding the targets.
 */
export function inboundRelationObjects(objects: readonly unknown[], targets: readonly string[]): string[] {
    const wanted = new Set(targets);
    const found: string[] = [];
    for (const item of objects) {
        const name = nameOf((item as { name?: unknown } | null)?.name);
        if (name === undefined || wanted.has(name)) continue;
        const relates = fieldsOf(item).some((field) =>
            field && RELATIONSHIP_TYPES.has(String(field.type)) && wanted.has(String(field.reference)));
        if (relates) addOnce(found, name);
    }
    return found;
}

/**
 * `names` in the object list's order: every name `objects` lists, at its first
 * position there, then the names it does not list, in `names` order. The same
 * set as `names`, each name once.
 */
export function inObjectListOrder(objects: readonly unknown[], names: readonly string[]): string[] {
    const wanted = new Set(names);
    const ordered: string[] = [];
    for (const item of objects) {
        const name = nameOf((item as { name?: unknown } | null)?.name);
        if (name !== undefined && wanted.has(name)) addOnce(ordered, name);
    }
    for (const name of names) addOnce(ordered, name);
    return ordered;
}

/** A member the chain could not judge: the whole request answers it. */
class BundleMemberFault extends Error {
    constructor(readonly object: string) {
        super(`Field visibility for object '${object}' could not be evaluated.`);
    }
}

/** How the validator memo holds one input of the bundle build. */
export type BundleMemoPortKind =
    /** Part of the memo key: a different value is a different entry. */
    | 'key'
    /** Covered by a change reading: a moved reading is a build. */
    | 'stamp'
    /** No counter; its answer is recorded during the build and read again on a hit. */
    | 'witness'
    /** No counter and not cheap to read again: when the build reaches it, nothing is remembered. */
    | 'declines'
    /** Read by no served answer: refusal text, log de-duplication, or the constructor of the ports above. */
    | 'not-read';

/** One row of {@link BUNDLE_MEMO_PORTS}. */
export interface BundleMemoPort {
    readonly kinds: readonly BundleMemoPortKind[];
    /** Which reading covers it, or why it needs none. */
    readonly by: string;
}

/**
 * [#42127, ADR-0156 D3 as amended] EVERY input the bundle build reads, and how
 * the validator memo holds it. Closed both ways: a port added to
 * {@link MetaItemAnswerSources} or to {@link MetaAppBundleBuildHost} is a
 * compile error here until it is classified, and a row naming no port is an
 * excess property. The request's own facts (route environment, `:appId`, the
 * `Accept-Language` header; the query set is empty) are key members in
 * {@link readBundleMemoState}.
 */
export const BUNDLE_MEMO_PORTS: {
    readonly [K in keyof MetaItemAnswerSources | keyof MetaAppBundleBuildHost]-?: BundleMemoPort;
} = {
    // The build host.
    resolveProtocol: { kinds: ['key', 'stamp'], by: 'the route environment is a key member; the resolved protocol is a reading (its identity)' },
    resolveObjectMasker: {
        kinds: ['key', 'stamp', 'declines'],
        by: 'the caller (key) and the security service with the engine write epoch (readings); an object that declares schemaReadDelegate and that the caller may not read declines',
    },
    metaItemAnswerSources: { kinds: ['not-read'], by: 'constructs the ports below; read by nothing itself' },
    metaListSource: { kinds: ['stamp'], by: 'the protocol list read: overlay generation, objectRevision, registry.revision, metadata service revision' },
    sendMetaReadRefusal: { kinds: ['not-read'], by: 'answers a refused app, which is never remembered' },
    // The item answer ports.
    resolveCaller: { kinds: ['key'], by: 'callerMemoKey: the whole resolved context, the user always in it' },
    resolveSecurityService: { kinds: ['stamp'], by: 'the service identity and the engine write epoch its permission memo keys on; a security service with no epoch to read declines' },
    resolveAudienceSystemPermissions: { kinds: ['declines'], by: 'no counter; RestServer provides none, and a source that does declines' },
    resolveMessageTranslator: { kinds: ['not-read'], by: 'refusal text only; a refused member is left out of the body' },
    listMetaItems: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp)' },
    getObjectItem: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp); RestServer provides none' },
    serviceProbe: { kinds: ['witness'], by: 'no counter; each probed service name is asked again on a hit' },
    navPruneLogged: { kinds: ['not-read'], by: 'a log de-duplication set' },
    isItemOfDisabledPackage: { kinds: ['stamp'], by: 'the protocol item read and registry.isPackageDisabled (enable/disablePackage move registry.revision)' },
    packagelessLayeredReadRefusal: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp)' },
    requestLocale: { kinds: ['key', 'stamp'], by: 'the Accept-Language header and the resolved locale (key); the i18n default locale under the i18n revision' },
    translateEnvelope: { kinds: ['stamp'], by: 'the i18n service identity and its revision, and the protocol readings' },
};

/** The protocol face {@link readBundleMemoState} feature-detects (`@objectstack/metadata-protocol`). */
interface ServedAnswerStampReader {
    readServedAnswerStamp?(): { readonly readings: readonly unknown[]; readonly boundMs: number } | undefined;
}

/** The key and readings one bundle request's memo entry is held under. */
export interface BundleMemoState {
    readonly key: string;
    readonly readings: readonly unknown[];
    readonly boundMs: number;
    readonly caller: MetaReadGateCaller;
    readonly security: unknown;
    readonly engine: unknown;
}

/**
 * [#42127] The memo key and readings for one bundle request, or `undefined`
 * when the memo declines: no protocol readings (a source with no counter, or
 * a bound of `0`), no resolved user, a security service whose permission
 * answers have no epoch to read, a translation service with no `revision`, or
 * a port {@link BUNDLE_MEMO_PORTS} classifies as declining. The caller is
 * resolved here as the build resolves it (memoised per request), on every
 * request: ⛔ nothing here caches it.
 */
export async function readBundleMemoState(
    host: MetaAppBundleMemoHost,
    sources: MetaItemAnswerSources,
    p: unknown,
    request: { environmentId: string | undefined; appId: string; req: any },
): Promise<BundleMemoState | undefined> {
    try {
        const stamp = (p as ServedAnswerStampReader | null)?.readServedAnswerStamp?.();
        if (stamp === undefined || !(stamp.boundMs > 0)) return undefined;
        if (typeof sources.resolveAudienceSystemPermissions === 'function') return undefined;
        const caller = await sources.resolveCaller();
        const callerKey = callerMemoKey(caller);
        if (caller === undefined || callerKey === undefined) return undefined;
        const { environmentId, appId, req } = request;
        const envId = await host.resolveRequestEnvironmentId(environmentId, req);
        const engine = await host.objectQLProvider?.(envId);
        const security = await sources.resolveSecurityService();
        let writeEpoch: unknown;
        if (security !== undefined && security !== null) {
            writeEpoch = (engine as { writeEpoch?: { current?: unknown } } | null | undefined)?.writeEpoch?.current;
            if (typeof writeEpoch !== 'number') return undefined;
        }
        const i18n = await host.resolveI18nService(environmentId, req);
        let i18nRevision: unknown;
        if (i18n !== undefined && i18n !== null) {
            i18nRevision = (i18n as { revision?: unknown }).revision;
            if (typeof i18nRevision !== 'number') return undefined;
        }
        const acceptLanguage = req?.headers?.['accept-language'];
        const key = JSON.stringify([
            'bundle', environmentId ?? null, envId ?? null, appId,
            typeof acceptLanguage === 'string' ? acceptLanguage : null,
            sources.requestLocale(i18n) ?? null,
            callerKey,
        ]);
        return {
            key,
            readings: [p, ...stamp.readings, engine, security, writeEpoch, i18n, i18nRevision],
            boundMs: stamp.boundMs,
            caller,
            security,
            engine,
        };
    } catch {
        // Any reading that cannot be taken is a decline: the build answers,
        // and answers whatever fault there is, as it always has.
        return undefined;
    }
}

/** A service probe that records every answer it gives (name → answer). */
function recordingProbe(
    probe: ((name: string) => Promise<boolean>) | null,
    witnesses: Map<string, unknown>,
): ((name: string) => Promise<boolean>) | null {
    if (probe === null) return null;
    return async (name) => {
        const answer = await probe(name);
        const key = `probe:${name}`;
        // Two different answers within one build: nothing can be remembered.
        if (witnesses.has(key) && witnesses.get(key) !== answer) witnesses.set(key, Symbol('unsettled'));
        else witnesses.set(key, answer);
        return answer;
    };
}

/** Whether every witness of `entry` answers now as it did during its build. */
async function witnessesHold(
    witnesses: ReadonlyMap<string, unknown>,
    sources: MetaItemAnswerSources,
    caller: MetaReadGateCaller,
): Promise<boolean> {
    if (witnesses.size === 0) return true;
    const probe = sources.serviceProbe(caller);
    for (const [key, answer] of witnesses) {
        if (!key.startsWith('probe:') || probe === null) return false;
        if (await probe(key.slice('probe:'.length)) !== answer) return false;
    }
    return true;
}

/**
 * [decision 6840464379] Whether the masker consulted an object's
 * `schemaReadDelegate` for this caller: the object declares one and the
 * caller's own read check refuses it. That answer has no counter, so such a
 * build is not remembered.
 */
async function consultedSchemaReadDelegate(
    engine: unknown,
    security: unknown,
    caller: MetaReadGateCaller,
    objects: Iterable<string>,
): Promise<boolean> {
    const registry = engine as { getSchema?: (name: string) => unknown } | null | undefined;
    const canRead = (security as { canReadObject?: (name: string, context: unknown) => unknown } | null | undefined)?.canReadObject;
    for (const name of objects) {
        const declared = typeof registry?.getSchema === 'function'
            ? (registry.getSchema(name) as { schemaReadDelegate?: unknown } | null | undefined)?.schemaReadDelegate
            : undefined;
        if (typeof declared !== 'string' || declared === '') continue;
        if (typeof canRead !== 'function') continue;
        try {
            if (await canRead.call(security, name, caller) !== true) return true;
        } catch {
            return true;
        }
    }
    return false;
}

/**
 * Register the app metadata bundle route — called by
 * `RestServer#registerMetadataEndpointsInner` with a
 * {@link MetaAppBundleRouteHost} as `this`, through the scope's per-item
 * registrar.
 */
export function registerMetaAppBundleRoute(this: MetaAppBundleRouteHost, scope: MetaRouteScope): void {
    const { metadata, metaPath, isScoped, registerPerItemRoute } = scope;
    // [#42127] This door's validator memo: this server's, in process.
    const memo = new MetaValidatorMemo();

    registerPerItemRoute({
        method: 'GET',
        path: `${metaPath}/app/:appId/bundle`,
        handler: async (req: any, res: any) => {
            const appId = String(req.params?.appId ?? '');
            try {
                if (refuseUnknownQueryParams(req, res, META_APP_BUNDLE_PARAMS)) return;
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);

                // [#42127] The validator memo: a revalidation the last build's
                // validator still answers is the same bodiless 304, built from
                // nothing. Read only where a validator can be sent at all.
                const sourcesFor = (type: string) => this.metaItemAnswerSources(environmentId, req, p, RENDERED_READ_POLICY, type);
                const memoState = metadata.enableCache !== false
                    ? await readBundleMemoState(this, sourcesFor('app'), p, { environmentId, appId, req })
                    : undefined;
                if (memoState !== undefined) {
                    const entry = memo.get(memoState.key, memoState.boundMs, Date.now());
                    if (entry !== undefined
                        && sameReadings(entry.readings, memoState.readings)
                        && ifNoneMatchHits(req.headers?.['if-none-match'], entry.etag)
                        && await witnessesHold(entry.witnesses, sourcesFor('app'), memoState.caller)) {
                        res.header('Vary', 'Accept-Language');
                        res.header('Cache-Control', REVALIDATE_PRIVATE_CACHE_CONTROL);
                        res.header('ETag', entry.etag);
                        res.status(304).send();
                        return;
                    }
                }
                const builtAt = Date.now();
                const witnesses = new Map<string, unknown>();
                const maskedObjects = new Set<string>();
                const recordedSourcesFor = (type: string): MetaItemAnswerSources => {
                    const sources = sourcesFor(type);
                    return { ...sources, serviceProbe: (caller) => recordingProbe(sources.serviceProbe(caller), witnesses) };
                };

                // One masker per type, resolved once per request, as the list
                // read resolves its own.
                const maskers = new Map<string, Promise<(name: string) => Promise<any>>>();
                const maskerFor = (type: string) => {
                    let masker = maskers.get(type);
                    if (!masker) {
                        masker = this.resolveObjectMasker(environmentId, req, type);
                        maskers.set(type, masker);
                    }
                    return masker;
                };

                /**
                 * THE item answer of `GET /meta/{type}/{name}`'s uncached arm
                 * for one member, or `undefined` when that read answers the
                 * bare not-found it serves as absent.
                 */
                const answer = async (type: string, name: string): Promise<MetaItemAnswer | undefined> => {
                    let maskPosture;
                    if (type === 'object') maskedObjects.add(name);
                    try {
                        maskPosture = await (await maskerFor(type))(name);
                    } catch (maskError) {
                        if (maskError instanceof ObjectSchemaMaskEvaluationError) throw new BundleMemberFault(name);
                        throw maskError;
                    }
                    let envelope: Record<string, any>;
                    try {
                        envelope = await p.getMetaItem({ type, name } satisfies GetMetaItemRequest) as Record<string, any>;
                    } catch (error) {
                        if (thrownAnswerIsBareNotFound(error)) return undefined;
                        throw error;
                    }
                    const answered = await metaReadGate.createMetaItemAnswer(
                        recordedSourcesFor(type),
                        { metaType: type, name, policy: RENDERED_READ_POLICY, maskPosture },
                    )(envelope);
                    if (answered.kind === 'mask-fault') throw new BundleMemberFault(answered.object);
                    return answered;
                };

                /** The served members of one type, in `names` order. */
                const members = async (type: string, names: readonly string[]) => {
                    const answers = await Promise.all(names.map((name) => answer(type, name)));
                    return answers.filter((a): a is Extract<MetaItemAnswer, { kind: 'serve' }> => a?.kind === 'serve');
                };

                // The whole-type lists that NAME candidates: the object list
                // through the read gate's own source (its execution face, which
                // carries every field), the view and page lists through the
                // protocol's list read with the same env-scoped request.
                const objectList = async () => metaReadGate.metaItemsArray(
                    await this.metaListSource(p, environmentId).listMetaItems('object'),
                );
                const listOf = async (type: 'view' | 'page') => metaReadGate.metaItemsArray(
                    await p.getMetaItems?.({ type, ...(environmentId ? { environmentId } : {}) } as GetMetaItemsRequest),
                );

                type Served = Extract<MetaItemAnswer, { kind: 'serve' }>;
                type Built =
                    | { kind: 'refused'; app: Extract<MetaItemAnswer, { kind: 'refuse' }> | undefined }
                    | { kind: 'bundle'; app: Served; objects: Served[]; views: Served[]; pages: Served[]; dashboards: Served[] };
                const built = await measureServerTiming('meta', async (): Promise<Built> => {
                    const app = await answer('app', appId);
                    if (app?.kind === 'refuse') return { kind: 'refused', app };
                    if (!app || app.kind !== 'serve') return { kind: 'refused', app: undefined };

                    const reach = appNavigationReach((app.envelope as { item?: unknown } | null)?.item);
                    // The navigation's objects and their inbound relations, served
                    // in the object list's order: a navigation object that also
                    // points at another keeps its place in that list (#29680).
                    const listed = await objectList();
                    const inbound = inboundRelationObjects(listed, reach.objects);
                    const objects = await members('object', inObjectListOrder(listed, [...reach.objects, ...inbound]));
                    const served = new Set(objects.map((o) => String((o.envelope as { name?: unknown }).name)));

                    const viewNames = [...reach.views];
                    for (const view of await listOf('view')) {
                        const bound = deriveViewContainerObject(view);
                        if (bound !== undefined && served.has(bound)) addOnce(viewNames, nameOf(view?.name));
                    }
                    const pageNames = [...reach.pages];
                    for (const page of await listOf('page')) {
                        const bound = nameOf(page?.object);
                        if (bound !== undefined && served.has(bound)) addOnce(pageNames, nameOf(page?.name));
                    }
                    const [views, pages, dashboards] = await Promise.all([
                        members('view', viewNames),
                        members('page', pageNames),
                        members('dashboard', reach.dashboards),
                    ]);
                    return { kind: 'bundle', app, objects, views, pages, dashboards };
                }, 'Metadata reads');

                if (built.kind === 'refused') {
                    if (built.app) this.sendMetaReadRefusal(res, built.app.refusal);
                    else sendMetaItemAbsent(res);
                    return;
                }

                const { app, objects, views, pages, dashboards } = built;
                const body = {
                    app: app.envelope,
                    objects: objects.map((m) => m.envelope),
                    views: views.map((m) => m.envelope),
                    pages: pages.map((m) => m.envelope),
                    dashboards: dashboards.map((m) => m.envelope),
                };
                res.header('Vary', 'Accept-Language');
                // [ADR-0106 D6 tier 2] A member served unmasked was issued no
                // validator; its posture is the whole bundle's.
                const undetermined = [app, ...objects, ...views, ...pages, ...dashboards]
                    .find((m) => m.etag === undefined)?.cacheControl;
                const caching = metaRepresentationCaching(body, undetermined);
                if (memoState !== undefined) {
                    // Remembered only when nothing moved under the build: the
                    // same key and every reading as it was before, a validator
                    // issued, no witness unsettled, and no answer without a
                    // counter reached.
                    const after = await readBundleMemoState(this, sourcesFor('app'), p, { environmentId, appId, req });
                    const remember = caching.etag !== undefined
                        && after !== undefined
                        && after.key === memoState.key
                        && sameReadings(after.readings, memoState.readings)
                        && ![...witnesses.values()].some((v) => typeof v === 'symbol')
                        && !await consultedSchemaReadDelegate(memoState.engine, memoState.security, memoState.caller, maskedObjects);
                    if (remember) memo.set(memoState.key, { etag: caching.etag!, readings: memoState.readings, witnesses, builtAt });
                    else memo.delete(memoState.key);
                }
                sendMetaRepresentation(req, res, body, caching, metadata.enableCache !== false);
            } catch (error: any) {
                if (error instanceof BundleMemberFault) {
                    sendFieldVisibilityFault(res, error.object);
                    return;
                }
                if (thrownAnswerIsBareNotFound(error)) {
                    sendMetaItemAbsent(res);
                    return;
                }
                handleRouteError(res, error);
            }
        },
        metadata: {
            summary: 'App metadata bundle: the app and the objects, views, pages and dashboards its navigation reaches, each as its own item read answers it, in one request',
            tags: ['metadata'],
        },
    });
}

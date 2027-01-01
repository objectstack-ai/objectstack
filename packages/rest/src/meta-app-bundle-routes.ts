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
 * ## A page or dashboard name that several packages ship (#43302)
 *
 * Page and dashboard names are unique within a package only, so the read by
 * bare name refuses one that two enabled packages hold (ADR-0150 D3). Only
 * then is the member asked again, as `GET /meta/{type}/{name}?package=` asks
 * it (ADR-0150 D5): the protocol's exact address, through the same item chain.
 * Which package is asked:
 *
 *  - for a name the console draws a record page of a served object under, the
 *    package of that page ({@link sharedPageAddress});
 *  - for any other page, bound to an object or not, and for a dashboard, the
 *    app's own package. When that holds none of the name, the member is left
 *    out: the console reads such a page or dashboard itself.
 *
 * The console takes the RECORD pages of an object the bundle holds from the
 * bundle alone, so one left out there reads as one that does not exist. When
 * one member cannot stand for every page the console draws under the name, the
 * app's own page of that name included, or the record page's own address is
 * refused as well, the refusal is therefore the whole answer, and the console
 * falls back to its own reads. Views and objects are not addressed by package:
 * a read of one is never refused for its holders.
 *
 * ## The order of an object's record pages (#43602)
 *
 * The console's record route opens the first page that fits, so the order of
 * an object's record pages is part of the answer. In every bundle each record
 * page of a served object therefore stands where the page list has that page:
 * not at the front when the navigation names it, and not where the list has
 * another package's page of the name ({@link inPageListOrder}). A record opens
 * the same page from the bundle as from the page list. Every other page is
 * read by its name alone, so its place decides nothing: one the navigation
 * names stands at the front.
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
 * ## The members' stored rows (#44842)
 *
 * Each member's item read asks the store for that one name, so a build sent one
 * statement for each member. The members are asked in two waves, the objects and
 * then everything drawn on them; before each wave the build hands the protocol
 * the names, and it reads their stored rows with one statement
 * ({@link ItemRowsPrimer}). The answers do not change: every member is still the
 * item read's own.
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
import { defaultRecordPageObject, deriveViewContainerObject } from '@objectstack/spec/ui';
import { measureServerTiming } from '@objectstack/observability';
import { packageScopedRefusalCandidates } from '@objectstack/types';
import { handleRouteError, sendFieldVisibilityFault, thrownAnswerIsBareNotFound } from './error-response.js';
import type { MetaRouteScope } from './meta-collection-routes.js';
import * as metaReadGate from './meta-item-read-gate.js';
import type { MetaItemAnswer, MetaItemAnswerSources, MetaReadGatePolicy } from './meta-item-read-gate.js';
import { metaRepresentationCaching, sendMetaRepresentation } from './meta-representation-validator.js';
import { MetaValidatorMemo } from './meta-validator-memo.js';
import {
    consultedSchemaReadDelegate,
    memoHit,
    readMetaMemoState,
    recordingProbe,
    rememberBuild,
    sendMemoHit,
    type MetaMemoHost,
    type MetaMemoPort,
    type MetaMemoPortKind,
} from './meta-validator-memo-state.js';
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
 * and readings ({@link readMetaMemoState}) that no build port hands over. The
 * caller, the `security` service and the service probe are read through the
 * build's own ports.
 */
export type MetaAppBundleMemoHost = MetaMemoHost;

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

/** The package a served item belongs to, when it names one. */
function packageOf(item: unknown): string | undefined {
    return nameOf((item as { _packageId?: unknown } | null | undefined)?._packageId);
}

/** The page the console's record route opens for `object`: `usePageAssignment` in `@object-ui/react`, in its order. */
function recordRoutePage(pages: readonly any[], object: string, app: string): any {
    const candidates = pages.filter((page) => page?.type === 'record' && page.object === object);
    return candidates.find((page) => defaultRecordPageObject(page, app) === object)
        ?? candidates.find((page) => defaultRecordPageObject(page) === object)
        ?? candidates.find((page) => page.print === null || typeof page.print !== 'object');
}

/**
 * [#43302] The address a page `name` that several packages ship is read at,
 * for the app `app`. `pages` is the whole page list, in list order;
 * `objectPackages` names the package that ships each served object.
 *
 * Only a record page is drawn from its object's pages. Per served object the
 * order is the one the console draws a named record page in
 * (`namedRecordPageOf` in the console's `RecordDetailView`), which is also the
 * print door's: the record page the app's package ships, then the one the
 * object's package ships, then the first page of that name, drawn only when it
 * is a record page. The page the object's record route opens is drawn too when
 * it has this name.
 *
 * `drawn` with a package: that record page. `drawn` with none: no one page
 * stands for the name, because two objects need two, the record route opens
 * another, or the app ships a different page of the name itself (of any type,
 * on any object or none). Not `drawn`: no record page is drawn under the name,
 * so the page is the app's own, whatever its type or binding.
 */
export function sharedPageAddress(
    pages: readonly any[],
    name: string,
    app: { name: string; packageId: string | undefined },
    objectPackages: ReadonlyMap<string, string | undefined>,
): { packageId: string | undefined; drawn: boolean } {
    const holders = pages.filter((page) => page?.name === name);
    const drawn = new Set<any>();
    for (const object of new Set(holders.map((page) => nameOf(page.object)))) {
        if (object === undefined || !objectPackages.has(object)) continue;
        const named = holders.filter((page) => page.object === object);
        const shippedBy = (packageId: string | undefined) => packageId === undefined
            ? undefined
            : named.find((page) => page.type === 'record' && packageOf(page) === packageId);
        const page = shippedBy(app.packageId) ?? shippedBy(objectPackages.get(object)) ?? named[0];
        if (page.type === 'record') drawn.add(page);
        const opened = recordRoutePage(pages, object, app.name);
        if (opened?.name === name) drawn.add(opened);
    }
    if (drawn.size === 0) return { packageId: app.packageId, drawn: false };
    const own = app.packageId === undefined ? undefined : holders.find((page) => packageOf(page) === app.packageId);
    if (own !== undefined) drawn.add(own);
    return { packageId: drawn.size === 1 ? packageOf([...drawn][0]) : undefined, drawn: true };
}

/**
 * [#43302, #43602] `members`, a bundle's served pages, with every record page
 * of a served object at the position the page list `pages` has THAT page at: its
 * package's, not the first holder's of the name, and not the navigation's. So
 * for each object the record route finds the page it opens from the whole list
 * ahead of every other page that would fit, and opens it. A page the navigation
 * names that is no such record page is only read by its name, and keeps its
 * place at the front, in navigation order.
 */
export function inPageListOrder<T extends { envelope: unknown }>(
    pages: readonly any[],
    members: readonly T[],
    navigationPages: readonly string[],
    servedObjects: ReadonlySet<string>,
): T[] {
    const position = (member: T): number => {
        const { name, item } = member.envelope as { name?: unknown; item?: unknown };
        const holders = pages.filter((page) => page?.name === name);
        const page = holders.find((holder) => packageOf(holder) === packageOf(item)) ?? holders[0];
        const isRecordPage = page?.type === 'record' && servedObjects.has(page.object);
        return !isRecordPage && navigationPages.includes(String(name)) ? -1 : pages.indexOf(page);
    };
    return members
        .map((member) => ({ member, at: position(member) }))
        .sort((a, b) => a.at - b.at)
        .map(({ member }) => member);
}

/** [#44842] The protocol face a build reads its members' stored rows ahead through (`@objectstack/metadata-protocol`); optional. */
interface ItemRowsPrimer {
    primeItemRows?(request: { items: ReadonlyArray<{ type: string; name: string }> }): Promise<void>;
}

/** A member the chain could not judge: the whole request answers it. */
class BundleMemberFault extends Error {
    constructor(readonly object: string) {
        super(`Field visibility for object '${object}' could not be evaluated.`);
    }
}

/** How the validator memo holds one input of the bundle build ({@link MetaMemoPortKind}). */
export type BundleMemoPortKind = MetaMemoPortKind;

/** One row of {@link BUNDLE_MEMO_PORTS}. */
export type BundleMemoPort = MetaMemoPort;

/**
 * [#42127, ADR-0156 D3 as amended] EVERY input the bundle build reads, and how
 * the validator memo holds it. Closed both ways: a port added to
 * {@link MetaItemAnswerSources} or to {@link MetaAppBundleBuildHost} is a
 * compile error here until it is classified, and a row naming no port is an
 * excess property. The request's own facts (route environment, `:appId`, the
 * `Accept-Language` header; the query set is empty) are key members in
 * {@link readMetaMemoState}.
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
    resolveClearedReferences: {
        kinds: ['stamp'],
        by: 'the engine identity and the registry objectRevision its list is computed from; the filter asks resolveObjectMasker, whose row covers the caller',
    },
    resolveCaller: { kinds: ['key'], by: 'callerMemoKey: the whole resolved context, the user always in it' },
    resolveSecurityService: { kinds: ['stamp'], by: 'the service identity and the engine write epoch its permission memo keys on; a security service with no epoch to read declines' },
    resolveAudienceSystemPermissions: { kinds: ['declines'], by: 'no counter; RestServer provides none, and a source that does declines' },
    resolveMessageTranslator: { kinds: ['not-read'], by: 'refusal text only; a refused member is left out of the body' },
    listMetaItems: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp)' },
    getObjectItem: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp); RestServer provides none' },
    serviceProbe: { kinds: ['witness'], by: 'no counter; each probed service name is asked again on a hit' },
    navPruneLogged: { kinds: ['not-read'], by: 'a log de-duplication set' },
    navDatasetReads: {
        kinds: ['key', 'stamp'],
        by: 'the app gate\'s dataset arm: the caller (key), the protocol readings, and the security service with the engine write epoch (readings); a host\'s own analytics admission hook is asked about the caller, and whatever else it reads stands for the age cap at most',
    },
    isItemOfDisabledPackage: { kinds: ['stamp'], by: 'the protocol item read and registry.isPackageDisabled (enable/disablePackage move registry.revision)' },
    packagelessLayeredReadRefusal: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp)' },
    requestLocale: { kinds: ['key', 'stamp'], by: 'the Accept-Language header and the resolved locale (key); the i18n default locale under the i18n revision' },
    translateEnvelope: { kinds: ['stamp'], by: 'the i18n service identity and its revision, and the protocol readings' },
};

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
                    ? await readMetaMemoState(this, sourcesFor('app'), p, { environmentId, req, door: ['bundle', appId] })
                    : undefined;
                if (memoState !== undefined) {
                    const entry = await memoHit(memo, memoState, req, sourcesFor('app'));
                    if (entry !== undefined) {
                        sendMemoHit(res, entry.etag);
                        return;
                    }
                }
                const builtAt = Date.now();
                const witnesses = new Map<string, unknown>();
                const maskedObjects = new Set<string>();
                const recordedSourcesFor = (type: string): MetaItemAnswerSources => {
                    const sources = sourcesFor(type);
                    return {
                        ...sources,
                        serviceProbe: (caller) => recordingProbe(sources.serviceProbe(caller), witnesses),
                        // [#47369] An object's `clearedReferences` ask about the objects that hold them.
                        resolveObjectMasker: async () => {
                            const masker = await maskerFor('object');
                            return (objectName) => {
                                maskedObjects.add(objectName);
                                return masker(objectName);
                            };
                        },
                    };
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
                 * for one member (of `?package=` when `packageId` names one),
                 * or `undefined` when that read answers the bare not-found it
                 * serves as absent.
                 */
                const answer = async (type: string, name: string, packageId?: string): Promise<MetaItemAnswer | undefined> => {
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
                        envelope = await p.getMetaItem({
                            type, name, ...(packageId !== undefined ? { packageId } : {}),
                        } satisfies GetMetaItemRequest) as Record<string, any>;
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

                /**
                 * [#43302] A page's or dashboard's answer: the bare read's, and
                 * when that is refused because several packages hold the name,
                 * the read at the address `addressOf` gives. `drawn`: the
                 * console draws a record page under the name, so it is never
                 * left out.
                 */
                const packagedAnswer = async (
                    type: string,
                    name: string,
                    addressOf: (name: string) => { packageId: string | undefined; drawn: boolean },
                ): Promise<MetaItemAnswer | undefined> => {
                    try {
                        return await answer(type, name);
                    } catch (refusal) {
                        if (packageScopedRefusalCandidates(refusal) === undefined) throw refusal;
                        const { packageId, drawn } = addressOf(name);
                        try {
                            if (packageId !== undefined) return await answer(type, name, packageId);
                        } catch (error) {
                            if (packageScopedRefusalCandidates(error) === undefined) throw error;
                        }
                        if (drawn) throw refusal;
                        return undefined;
                    }
                };

                /** The served members of one type, in `names` order. */
                const members = async (type: string, names: readonly string[], ask: typeof answer = answer) => {
                    const answers = await Promise.all(names.map((name) => ask(type, name)));
                    return answers.filter((a): a is Extract<MetaItemAnswer, { kind: 'serve' }> => a?.kind === 'serve');
                };

                /** [#44842] Read the stored rows of a wave's members with one statement; each `members` call then finds its own. */
                const primeRows = async (wave: Readonly<Record<string, readonly string[]>>) => {
                    await (p as ItemRowsPrimer).primeItemRows?.({
                        items: Object.entries(wave).flatMap(([type, names]) => names.map((name) => ({ type, name }))),
                    });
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
                    const objectNames = inObjectListOrder(listed, [...reach.objects, ...inbound]);
                    await primeRows({ object: objectNames });
                    const objects = await members('object', objectNames);
                    const served = new Set(objects.map((o) => String((o.envelope as { name?: unknown }).name)));

                    const viewNames = [...reach.views];
                    for (const view of await listOf('view')) {
                        const bound = deriveViewContainerObject(view);
                        if (bound !== undefined && served.has(bound)) addOnce(viewNames, nameOf(view?.name));
                    }
                    const pageNames = [...reach.pages];
                    const pageList = await listOf('page');
                    for (const page of pageList) {
                        const bound = nameOf(page?.object);
                        if (bound !== undefined && served.has(bound)) addOnce(pageNames, nameOf(page?.name));
                    }
                    // [#43302] The address a name several packages hold is read at.
                    const appItem = (app.envelope as { item?: unknown }).item;
                    const appPackageId = packageOf(appItem);
                    const objectPackages = new Map(objects.map((o) => {
                        const { name, item } = o.envelope as { name?: unknown; item?: unknown };
                        return [String(name), packageOf(item)] as const;
                    }));
                    const pageAddress = (name: string) =>
                        sharedPageAddress(pageList, name, { name: appId, packageId: appPackageId }, objectPackages);
                    await primeRows({ view: viewNames, page: pageNames, dashboard: reach.dashboards });
                    const [views, pages, dashboards] = await Promise.all([
                        members('view', viewNames),
                        members('page', pageNames, (type, name) => packagedAnswer(type, name, pageAddress)),
                        members('dashboard', reach.dashboards, (type, name) =>
                            packagedAnswer(type, name, () => ({ packageId: appPackageId, drawn: false }))),
                    ]);
                    return {
                        kind: 'bundle', app, objects, views, dashboards,
                        pages: inPageListOrder(pageList, pages, reach.pages, served),
                    };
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
                    const after = await readMetaMemoState(this, sourcesFor('app'), p, { environmentId, req, door: ['bundle', appId] });
                    rememberBuild(memo, memoState, after, {
                        etag: caching.etag,
                        witnesses,
                        builtAt,
                        declined: await consultedSchemaReadDelegate(memoState.engine, memoState.security, memoState.caller, maskedObjects),
                    });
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

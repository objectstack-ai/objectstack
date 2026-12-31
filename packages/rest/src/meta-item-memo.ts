// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42127, ADR-0156 D3 as amended] The item door's validator memo
 * (`GET {metaPath}/:type/:name`, and the qualified spelling that answers
 * through the same handler): its closed port table and the requests it
 * declines before any reading is taken. The key, the shared readings, the hit
 * and the store are `./meta-validator-memo-state.ts`'s, as the app bundle's
 * and the per-type list's are.
 *
 * Kept out of the handler on purpose: `meta-list-projection-parity.test.ts`
 * (`@objectstack/runtime`) derives the item census from the handler's own
 * query and type reads, and the memo's reads are no item step.
 */

import * as metaReadGate from './meta-item-read-gate.js';
import type { MetaItemAnswerSources } from './meta-item-read-gate.js';
import type { MetaMemoPort } from './meta-validator-memo-state.js';
import type { MetaItemReadRouteHost } from './meta-item-read-routes.js';

/**
 * [#42127, ADR-0156 D3 as amended] EVERY input the item read builds from, and
 * how the validator memo holds it. Closed both ways: a member added to
 * {@link MetaItemReadRouteHost} or a port added to
 * {@link MetaItemAnswerSources} is a compile error here until it is
 * classified, and a row naming neither is an excess property. The request's
 * own facts (route environment, `:type`, `:name`, every query parameter after
 * the caller-package rewrite, the `Accept-Language` header) are key members.
 */
export const ITEM_MEMO_PORTS: {
    readonly [K in keyof MetaItemReadRouteHost | keyof MetaItemAnswerSources]-?: MetaMemoPort;
} = {
    // The route host.
    routeManager: { kinds: ['not-read'], by: 'registers the route; read by no answer' },
    resolveProtocol: { kinds: ['key', 'stamp'], by: 'the route environment is a key member; the resolved protocol is a reading (its identity)' },
    metaTypeSingular: { kinds: ['key'], by: 'a pure fold of :type, which is a key member' },
    resolveObjectMasker: {
        kinds: ['key', 'stamp', 'declines'],
        by: 'the caller (key) and the security service with the engine write epoch (readings); every object a masker is asked about that declares schemaReadDelegate and that the caller may not read declines',
    },
    serveMetaItemLayered: { kinds: ['declines'], by: 'a layered read (?layers, the layered member refusal) is never remembered' },
    metaReadAudienceSources: { kinds: ['key', 'stamp'], by: 'the caller (key); the security service and its epoch (readings)' },
    extractLocale: { kinds: ['key'], by: 'the Accept-Language header, ?locale= and the resolved locale' },
    resolveExecCtx: { kinds: ['key'], by: 'callerMemoKey: the whole resolved context, the user always in it, resolved on every request' },
    resolveI18nService: { kinds: ['stamp'], by: 'the i18n service identity and its revision; a service with no revision declines' },
    resolveRequestEnvironmentId: { kinds: ['key'], by: 'the resolved environment id is a key member' },
    objectQLProvider: { kinds: ['stamp'], by: 'the engine identity and its write epoch' },
    metaItemReadGate: {
        kinds: ['key', 'stamp'],
        by: 'the cached arm\'s gate (view, object, skill): the caller (key), the security service and the protocol readings; it probes no service',
    },
    maskObjectDocument: { kinds: ['key', 'stamp'], by: 'projects under the posture: the caller (key), security and its epoch (readings)' },
    anonymousFormIntakeWarnings: { kinds: ['declines'], by: 'the anonymous form tenancy posture has no counter: a form item is never remembered' },
    translateMetaEnvelope: { kinds: ['stamp'], by: 'the cached arm\'s translation: the i18n service identity and its revision, and the protocol readings' },
    STORED_VERSION_DOOR_POLICY: { kinds: ['declines'], by: 'the ?state=draft policy: a draft read is never remembered' },
    metaItemAnswerSources: { kinds: ['not-read'], by: 'constructs the ports below; read by nothing itself' },
    sendMetaReadRefusal: { kinds: ['not-read'], by: 'answers a refusal, which is never remembered' },
    // The item answer ports.
    resolveClearedReferences: {
        kinds: ['stamp'],
        by: 'the engine identity and the registry objectRevision its list is computed from; the filter asks resolveObjectMasker, whose row covers the caller',
    },
    resolveCaller: { kinds: ['key'], by: 'callerMemoKey: the whole resolved context, the user always in it' },
    resolveSecurityService: { kinds: ['stamp'], by: 'the service identity and the engine write epoch its permission memo keys on; a security service with no epoch to read declines' },
    resolveAudienceSystemPermissions: { kinds: ['declines'], by: 'no counter; RestServer provides none, and a source that does declines' },
    resolveMessageTranslator: { kinds: ['not-read'], by: 'refusal text only' },
    listMetaItems: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp)' },
    getObjectItem: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp)' },
    serviceProbe: { kinds: ['witness'], by: 'no counter (the app and dashboard gates): each probed service name is asked again on a hit' },
    navPruneLogged: { kinds: ['not-read'], by: 'a log de-duplication set' },
    navDatasetReads: {
        kinds: ['key', 'stamp'],
        by: 'the app gate\'s dataset arm: the caller (key), the protocol readings, and the security service with the engine write epoch (readings); a host\'s own analytics admission hook is asked about the caller, and whatever else it reads stands for the age cap at most',
    },
    isItemOfDisabledPackage: { kinds: ['not-read'], by: 'read by the layered chain only; a layered read declines' },
    packagelessLayeredReadRefusal: { kinds: ['not-read'], by: 'read by the layered chain only; a layered read declines' },
    translateEnvelope: { kinds: ['stamp'], by: 'the uncached arm\'s translation: the i18n service identity and its revision, and the protocol readings' },
    requestLocale: { kinds: ['key', 'stamp'], by: 'the Accept-Language header and the resolved locale (key); the i18n default locale under the i18n revision' },
};

/**
 * Whether the item memo declines this request before any reading is taken:
 * a layered read (`?layers`, and the layered member refusal it throws), a
 * `?state=draft` or `?preview=draft` read and a member-scoped read (stored
 * rows and layers with no counter this door reads), a `form` (its anonymous
 * intake posture has no counter) and a `flow` (its registration is the
 * automation service's live state, judged beside the cached validator).
 */
export function itemMemoDeclines(metaType: string, query: unknown, layeredMemberRefusal: boolean): boolean {
    if (layeredMemberRefusal) return true;
    if (metaType === 'form' || metaType === 'flow') return true;
    const q = (query ?? {}) as Record<string, unknown>;
    if (metaReadGate.wantsMetaItemLayers(q)) return true;
    if (metaReadGate.metaMemberSelector(q).member !== undefined) return true;
    for (const name of ['state', 'preview'] as const) {
        const value = q[name];
        if (typeof value === 'string' && value.toLowerCase() === 'draft') return true;
    }
    return false;
}

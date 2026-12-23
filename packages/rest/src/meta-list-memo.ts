// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42127, ADR-0156 D3 as amended] The per-type list door's validator memo
 * (`GET {metaPath}/:type`): its closed port table, the requests it declines
 * before any reading is taken, and the readings only this door adds. The key,
 * the shared readings, the hit and the store are
 * `./meta-validator-memo-state.ts`'s, as the app bundle's are.
 *
 * Kept out of the handler on purpose: `meta-list-projection-parity.test.ts`
 * (`@objectstack/runtime`) derives the list census from the handler's own
 * query and type reads, and the memo's reads are no list step.
 */

import type { MetaListAnswerSources } from './meta-item-read-gate.js';
import { isEndpointMatchAuthority } from './served-endpoints.js';
import type { MetaMemoHost, MetaMemoPort } from './meta-validator-memo-state.js';
import type { RestServer } from './rest-server.js';

/**
 * The `RestServer` members the list handler reads to build its answer — the
 * build host the port table classifies beside {@link MetaListAnswerSources}.
 */
export interface MetaListDoorBuildHost {
    resolveProtocol: RestServer['resolveProtocol'];
    refuseUnknownMetaListType: RestServer['refuseUnknownMetaListType'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    metaListAnswerSources: RestServer['metaListAnswerSources'];
    metaTypeSingular: (typeof RestServer)['metaTypeSingular'];
}

/**
 * [#42127, ADR-0156 D3 as amended] EVERY input the per-type list build reads,
 * and how the validator memo holds it. Closed both ways: a port added to
 * {@link MetaListAnswerSources}, to {@link MetaListDoorBuildHost} or to
 * {@link MetaMemoHost} is a compile error here until it is classified, and a
 * row naming no port is an excess property. The request's own facts (route
 * environment, `:type`, every query parameter, the `Accept-Language` header)
 * are key members.
 */
export const LIST_MEMO_PORTS: {
    readonly [K in keyof MetaListAnswerSources | keyof MetaListDoorBuildHost | keyof MetaMemoHost]-?: MetaMemoPort;
} = {
    // The build host.
    resolveProtocol: { kinds: ['key', 'stamp'], by: 'the route environment is a key member; the resolved protocol is a reading (its identity)' },
    refuseUnknownMetaListType: { kinds: ['stamp'], by: 'asked before the memo, on every request; a refusal is never remembered' },
    resolveExecCtx: { kinds: ['key'], by: 'the draft-preview admission, asked before the memo on every request; an admitted ?preview=draft declines' },
    metaListAnswerSources: { kinds: ['not-read'], by: 'constructs the ports below; read by nothing itself' },
    metaTypeSingular: { kinds: ['key'], by: 'a pure fold of :type, which is a key member' },
    // The memo host.
    resolveRequestEnvironmentId: { kinds: ['key'], by: 'the resolved environment id is a key member' },
    resolveI18nService: { kinds: ['stamp'], by: 'the i18n service identity and its revision; a service with no revision declines' },
    objectQLProvider: { kinds: ['stamp'], by: 'the engine identity and its write epoch' },
    // The list answer ports.
    resolveCaller: { kinds: ['key'], by: 'callerMemoKey: the whole resolved context, the user always in it' },
    resolveSecurityService: {
        kinds: ['stamp', 'declines'],
        by: 'the service identity and the engine write epoch its permission memo keys on; a security service with no epoch to read declines, and so do ?include=grants on position and ?include=usage on permission (holder and usage counts have no counter)',
    },
    resolveAudienceSystemPermissions: { kinds: ['declines'], by: 'no counter; RestServer provides none, and a source that does declines' },
    resolveMessageTranslator: { kinds: ['not-read'], by: 'refusal text only' },
    listMetaItems: {
        kinds: ['stamp', 'declines'],
        by: 'the protocol readings (readServedAnswerStamp); the flow list declines, because the automation engine\'s registrations beside its items have no counter',
    },
    getObjectItem: { kinds: ['stamp'], by: 'the protocol readings (readServedAnswerStamp)' },
    serviceProbe: { kinds: ['witness'], by: 'no counter; each probed service name is asked again on a hit' },
    navPruneLogged: { kinds: ['not-read'], by: 'a log de-duplication set' },
    navDatasetReads: {
        kinds: ['key', 'stamp'],
        by: 'the app gate\'s dataset arm: the caller (key), the protocol readings, and the security service with the engine write epoch (readings); a host\'s own analytics admission hook is asked about the caller, and whatever else it reads stands for the age cap at most',
    },
    isItemOfDisabledPackage: { kinds: ['not-read'], by: 'read by the layered chain only, never by the list chain' },
    packagelessLayeredReadRefusal: { kinds: ['not-read'], by: 'read by the layered chain only, never by the list chain' },
    requestLocale: { kinds: ['key', 'stamp'], by: 'the Accept-Language header, ?locale= and the resolved locale (key); the i18n default locale under the i18n revision' },
    translateList: { kinds: ['stamp'], by: 'the i18n service identity and its revision, and the protocol readings' },
    resolveEndpointMatcher: {
        kinds: ['stamp', 'declines'],
        by: 'on the api list only: the matcher identity and its revision; a matcher with no revision declines',
    },
    notifyMissingEndpointMatcher: { kinds: ['not-read'], by: 'a log line' },
    resolveObjectMasker: {
        kinds: ['key', 'stamp', 'declines'],
        by: 'the caller (key) and the security service with the engine write epoch (readings); an object that declares schemaReadDelegate and that the caller may not read declines',
    },
};

/**
 * Whether the list memo declines this request before any reading is taken:
 * an admitted `?preview=draft` (pending drafts are stored rows with no
 * counter this door reads), the `flow` list (its `registrations` are the
 * automation service's live state, in the served body and in no reading, as
 * `itemMemoDeclines` says of one flow), and the two `?include=` arms whose
 * counts are read from stored records (`position` grants, `permission` usage).
 */
export function listMemoDeclines(listType: string, query: unknown, previewDrafts: boolean): boolean {
    if (previewDrafts || listType === 'flow') return true;
    const include = (query as { include?: unknown } | null | undefined)?.include;
    if (listType === 'position' && include === 'grants') return true;
    if (listType === 'permission' && include === 'usage') return true;
    return false;
}

/**
 * The readings only the list door adds: on the `api` list, the endpoint
 * matcher its served-set face asks (its identity, and its `revision`; a
 * matcher with none declines: `undefined`). Every other list adds none.
 */
export async function listMemoReadings(
    listType: string,
    sources: Pick<MetaListAnswerSources, 'resolveEndpointMatcher'>,
): Promise<readonly unknown[] | undefined> {
    if (listType !== 'api') return [];
    const matcher = await sources.resolveEndpointMatcher();
    if (!isEndpointMatchAuthority(matcher)) return [matcher ?? null];
    const revision = (matcher as { revision?: unknown }).revision;
    if (typeof revision !== 'number') return undefined;
    return [matcher, revision];
}

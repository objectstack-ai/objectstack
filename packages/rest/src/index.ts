// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// REST Server
export { RestServer } from './rest-server.js';
// The protocol slice the REST layer consumes (ADR-0076 D9 / #2462 A1.5)
export type { RestProtocol } from './rest-server.js';

// Route Management
export { RouteManager, RouteGroupBuilder } from './route-manager.js';
export type { RouteEntry } from './route-manager.js';
// What `RestServer.getRoutes()` answers with (#5822): every route mounted for
// this boot, RouteManager's and the direct-mount registrars' alike, each
// carrying the `source` that says which.
export type { MountedRoute } from './rest-server.js';
export type { DirectMountedRoute, MountedRouteSource } from './direct-mount.js';

// REST API Plugin
export { createRestApiPlugin } from './rest-api-plugin.js';
export type { RestApiPluginConfig } from './rest-api-plugin.js';

// Bulk-import building blocks (#2766 V2) — shared with the identity import
// endpoint in plugin-auth so it accepts payloads byte-identical to the
// generic /data/:object/import routes and reuses the same row engine.
// [#5563] The meta-envelope shape predicate that used to be exported here is
// gone: `GET /meta/:type/:name` answers exactly one body shape now — the
// spec-declared `{ type, name, item, … }` envelope — so there is no shape
// question left to ask at runtime, and reading `.item` is unconditionally
// correct. Removal + migration are written up in the changeset.
export {
    prepareImportRequest,
    parseCsvToRows,
    parseXlsxToRows,
} from './import-prepare.js';
export type { PreparedImport, PrepareImportResult } from './import-prepare.js';
export { runImport } from '@objectstack/core';
export type {
    ImportAction,
    ImportRowResult,
    ImportProgress,
    ImportRunSummary,
    ImportUndoLog,
    ImportProtocolLike,
    ImportProtocolRequest,
    RunImportOptions,
} from '@objectstack/core';
export { coerceRow } from '@objectstack/core';
export type { CoerceContext, RefResolver } from '@objectstack/core';
export { buildFieldMetaMap } from './export-format.js';
export type { ExportFieldMeta } from './export-format.js';

// Query-parameter MULTIPLICITY — the repo's ONE rule for a single-valued
// parameter supplied more than once (commit 293476148 / #6877), published so the doors
// OUTSIDE this package can answer it with that one implementation instead of a
// second copy that drifts (#17672). `query-multiplicity.ts`'s header is the
// authority on the rule; what belongs here is which half travels.
//
// `repeatedQueryParamMessage` is the portable half and the one the dispatcher's
// `/packages` domain calls: it is a pure function of two primitives, so a
// caller in any package gets the same sentence and no transport assumptions
// ride along with it.
//
// ⚠️ `refuseRepeatedQueryParams` is the `res`-shaped gate, for a consumer that
// has a response object to write — this package's own handlers, and any sibling
// mounting handlers of that shape. It is NOT usable from a runtime dispatcher
// domain: the body it writes is the bare ADR-0112 `{ error: { code, message } }`
// and that surface's envelope needs the `success` / `httpStatus` siblings
// `@objectstack/runtime`'s `buildApiError` adds (measured on #17672 — the gate's
// body fails `BaseResponseSchema` with `success is missing, must be a boolean`).
// ⛔ A dispatcher domain takes the message and builds its own body.
//
// [#23214] `assertFilterParamSuppliedOnce` is the `/data` list's filter-slot
// arity rule (#7390), published so the runtime dispatcher's `/data` domain asks
// THIS rule rather than a copy. It throws instead of writing a body, so a
// dispatcher domain catches it and writes the `code` and message it carries in
// its own envelope.
export { assertFilterParamSuppliedOnce, refuseRepeatedQueryParams, repeatedQueryParamMessage } from './query-multiplicity.js';

// [#26020] Query-parameter RECOGNITION (AGENTS.md route rule 5), the portable
// half: a pure function of the parsed query and the route's closed set, for a
// door OUTSIDE this package that writes its own envelope (plugin-auth's raw-app
// invitation preview) — the same reason `repeatedQueryParamMessage` travels.
export { unknownQueryParamRefusalMessage } from './query-allowlist.js';

// [#26898] The closed set of `GET /data/:object/:id` (#7606), published so the
// runtime dispatcher's twin asks THIS set rather than a copy of it: both hosts
// refuse a name outside it with the one sentence above.
export { DATA_RECORD_READ_PARAMS } from './rest-server.js';

// [#20193] THE per-caller read gate of one `/meta/:type/:name` document — the
// ADR-0046 §6.7 docs audience, the app nav filter (`requiredPermissions`, the
// ADR-0045 §3 publish gate, the docs-audience entry arm) and the ADR-0057 D10
// service gates — published so the runtime dispatcher's `/meta` domain, the
// only answer on a host that mounts just the `${prefix}/*` catch-all, asks the
// SAME gate `RestServer` asks instead of a second resolver
// (`meta-item-read-gate.ts`'s header is the authority).
//
// What travels is the decision and nothing transport-shaped: each caller hands
// in its own I/O (`MetaItemReadGateSources`) and writes the DATA verdict
// (`MetaItemReadVerdict`) on its own wire, in its own envelope — the same split
// `repeatedQueryParamMessage` above makes.
//
// [#20237] …and its LIST twin, for `GET /meta/:type` — the doc and book
// audience prunes, the app nav filter and the dashboard widget gate — over the
// same ports. The judge answers the pruned ITEMS; each caller rewraps them in
// its own list envelope.
//
// [#20320] …and everything else the two transports' `/meta` reads must answer
// alike: the list route's whole post-read chain (`createMetaListAnswer` — the
// `api` served-set face, the list gate, `?id=`, `?object=`, the doc locale
// collapse and slim, the object mask over the transport's masker, the translation
// `translateMetaList`), the one locale parse it reads (`metaRequestLocale`),
// the anonymous gates'
// `public`-audience predicate (`isPublicAudienceRead`) and the stored-version
// doors' policy (`STORED_VERSION_DOOR_POLICY`, which `?state=draft` runs).
//
// [#20408] …and the item read's and the book tree's: the item route's whole
// post-read chain (`createMetaItemAnswer` — absence, the item gate, the doc
// locale collapse, the object mask and its `private, no-store`, and the body
// `translateMetaEnvelope` builds: the translation and `sortability`), the one
// projection every object-schema exit applies (`projectMetaObjectSchema`), the
// `GET /meta/book/:name/tree` answer (`createMetaBookTreeAnswer`), the list's
// unknown-type refusal (`refuseUnknownMetaListType`) and the organization a
// caller's `/meta` request carries — the VETTED one on its execution context
// (`metaCallerOrganizationId`). Since ADR-0131 D6 no `/meta` read or write
// names it: the per-organization overlay axis is retired.
//
// [#20478] …and the layered view's, on both of its spellings: its post-read
// chain (`createMetaLayeredAnswer` — the per-caller gate on every layer under
// the stored-version doors' policy, the object mask and its cache posture), the
// deprecated `?layers=` flag's parse (`wantsMetaItemLayers`) and the headers it
// is served under (`metaItemLayersDeprecationHeaders`). The read itself is each
// transport's, environment → code.
//
// [#21087] …and the type-level read admission both transports ask at their
// `/meta` entry, before any store read (`metaTypeReadRefusal` over
// `META_TYPE_READ_CAPABILITIES`): a datasource-family type is read under the
// capability its own door requires.
//
// [#21124] …and its write-side twin (`metaTypeWriteRefusal` over
// `META_TYPE_WRITE_CAPABILITIES`), asked at the same two entries before any
// store write: a datasource definition is written under the capability the
// datasource admin door requires.
//
// [#23072] …and the by-name doors' QUERY decision (`metaItemQueryRefusal`,
// ruling 6138588561): each door's closed set, the arity of its single-valued
// names and the item read's refusal of a member on the layered view, answered
// as DATA that each transport writes in its own envelope — with the member
// selector's one reading beside it (`metaMemberSelector`). The sets and their
// sentences travel inside the decision, never separately.
//
// [#23214] …and the arity of the two `/meta` doors that are not by-name (the
// list and the book tree): one list per door (`META_QUERY_ARITY_DOORS`), which
// `RestServer` hands `refuseRepeatedQueryParams` and the dispatcher asks
// through `metaQueryArityRefusal`.
//
// [#29236] …and the list's closed query set (`META_LIST_QUERY_PARAMS`), asked
// with its arity as one decision (`metaListQueryRefusal`), and the one reading
// of its batch by-names filter (`metaListNames`, `?names=a,b`), which both
// transports push down to the store read.
//
// [#31490] …and `_drafts`' closed query set (`META_DRAFTS_QUERY_PARAMS`), asked
// with its arity as one decision (`metaDraftsQueryRefusal`) by the dispatcher.
export {
    createMetaBookTreeAnswer,
    createMetaItemAnswer,
    createMetaItemReadGate,
    createMetaLayeredAnswer,
    createMetaListReadGate,
    createMetaListAnswer,
    createPackageAnswer,
    gateHolderNamingRefusal,
    isPublicAudienceRead,
    META_TYPE_READ_CAPABILITIES,
    META_TYPE_WRITE_CAPABILITIES,
    metaCallerOrganizationId,
    META_DRAFTS_QUERY_PARAMS,
    metaDraftsQueryRefusal,
    metaItemLayersDeprecationHeaders,
    metaItemQueryRefusal,
    META_LIST_QUERY_PARAMS,
    metaListNames,
    metaListQueryRefusal,
    metaMemberSelector,
    META_QUERY_ARITY_DOORS,
    metaQueryArityRefusal,
    metaRequestLocale,
    metaTypeReadRefusal,
    metaTypeWriteRefusal,
    projectMetaActionForCaller,
    projectMetaActionItem,
    projectMetaObjectExtensionForCaller,
    projectMetaObjectExtensionItem,
    projectMetaObjectSchema,
    refuseUnknownMetaListType,
    STORED_VERSION_DOOR_POLICY,
    translateMetaEnvelope,
    translateMetaList,
    translateMetaTypesListing,
    wantsMetaItemLayers,
    metaCallerPackageQuery,
} from './meta-item-read-gate.js';
// …and the write-side twin of a package answer: what a served package keeps
// when it is saved over the same version.
export { manifestKeepingWithheld } from './package-answer.js';
export type { PackageAnswerForm } from './package-answer.js';
// [#39708] …and the per-type ruling of the list's `?object=` filter: the types
// whose items bind one object and the key that binds it, [#40386] the types
// whose items state their objects in keys of their own and how each is read,
// and the declared forks, read by the census in `@objectstack/runtime` that
// holds both transports' lists equal.
export {
    META_LIST_OBJECT_BINDINGS,
    META_LIST_OBJECT_FILTER_UNRULED,
    META_LIST_OBJECT_STATEMENTS,
} from './meta-list-object-filter.js';
export type { MetaListObjectStatement } from './meta-list-object-filter.js';
export type {
    MetaCallerPackageProtocol,
    MetaActionProjection,
    MetaActionProjectionSources,
    MetaBookTreeAnswer,
    MetaBookTreeSources,
    MetaItemAnswer,
    MetaItemAnswerSources,
    MetaHolderCandidate,
    MetaHolderItemReader,
    MetaItemReadGateSources,
    MetaItemReadRefusal,
    MetaItemReadVerdict,
    MetaItemRequest,
    MetaLayeredAnswer,
    MetaLayeredRequest,
    MetaListAnswer,
    MetaListAnswerSources,
    MetaListRequest,
    MetaListTranslationSources,
    MetaPublicReadRoute,
    MetaReadGateCaller,
    MetaReadGatePolicy,
    MetaRequestHttp,
    MetaTypeReadRefusal,
    MetaTypeWriteRefusal,
} from './meta-item-read-gate.js';

// [#22141] …and the write side of the same parity: the precondition
// (`If-Match` / `If-None-Match: *` → `parentVersion`, with its two `400`
// refusals) and the lifecycle (`?mode=draft` → `mode`) a `PUT /meta/:type/:name`
// asks `saveMetaItem` for. `RestServer` reads them through it, and so does the
// runtime dispatcher's `/meta` domain — the only answer behind the
// `@objectstack/hono` catch-all, which dropped all three until this landed.
// Each door hands in its own headers and query and writes a refusal in its own
// envelope (`meta-save-request.ts`'s header is the authority).
export { metaSaveRequestOptions } from './meta-save-request.js';
export type {
    MetaSaveRequestHttp,
    MetaSaveRequestMembers,
    MetaSaveRequestOptions,
} from './meta-save-request.js';

// [#22188] …and the one reading of `?package=` on every `/meta` door: the
// package a request names, or none for `all` (the list's "show everything"
// scope), the empty value or a non-string. `RestServer`'s doors read it, and so
// does the runtime dispatcher's `/meta` domain on its own copies of them — the
// layered read, the list, the book tree and the item read and save — which
// forwarded `all` to the store as a package id until this landed. It stays in
// `rest-server.ts`, beside the doors that read it (its docblock is the
// authority); this entry already loads that module.
export { metaItemPackageBinding } from './rest-server.js';

// [#43670] The one resolution both anonymous form doors serve a slug through,
// so an install names the forms an app opens by asking it, never a second rule.
export { publicFormsOf } from './form-routes.js';

// [#27745] The two capabilities the federation routes gate on, exported so the
// MCP federation tools (`list_remote_tables` / `import_object`) refuse a caller
// exactly where `GET …/external/tables` and `POST …/tables/:remote/import` do.
// The rule itself — the read capability on every kind, the write one added on
// a write — is `federationCapabilityRefusal`, exported for the same reason: a
// door that re-derived it could admit a caller the routes refuse.
export {
    FEDERATION_READ_CAPABILITY,
    FEDERATION_WRITE_CAPABILITY,
    federationCapabilityRefusal,
    type FederationCallKind,
} from './external-datasource-routes.js';

// [ADR-0090 D10 rule 5, #28367] The agent forward credential: the action door
// mints it for an AI agent's in-process `api` forward, and every door that
// serves forward targets (the runtime dispatcher, this REST face, the identity
// mount) redeems it to the same agent principal. Process-local by design.
export {
    FORWARD_CREDENTIAL_HEADER,
    FORWARD_CREDENTIAL_TTL_MS,
    withForwardCredential,
    redeemForwardCredential,
    forwardCredentialInFlight,
    presentedForwardCredential,
} from './forward-credential.js';
export type { ForwardAgentProvenance, ForwardCredentialBinding } from './forward-credential.js';

// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

export * from './degraded-boot.js';
// [commit c0714eb5d / #12751] The one verified-email predicate the walled owner-elevation
// gate (plugin-security) and the owner-verification boot diagnostic
// (plugin-auth) both read — see the module doc for why it must be one.
export * from './email-verified.js';
export * from './env.js';
// Which server environment variables an app's connector may read
// (`OS_CONNECTOR_ENV_CREDENTIALS`): the one parser of the list and the words the
// operator is told in, for the automation service and for `os doctor`.
export * from './connector-env-credentials.js';
// [#22258] The one rule for an in-process better-auth `getSession` read: a
// request carrying a session cookie reads without renewal, so a renewal never
// lands where its cookie cannot be re-issued. Its readers live in `rest`,
// `runtime`, `plugin-hono-server` and `cloud-connection` — `rest` and the hono
// server cannot import `runtime` — and every one of them already depends on
// this package, so adopting the rule adds no edge.
export * from './in-process-session-read.js';
export * from './error-leak.js';
export * from './flow-run-fault.js';
// [#17681] The SIBLING question, kept deliberately separate: `error-leak.js`
// asks "is this message a driver dump?", this asks "did the JS RUNTIME raise
// it?" — the crash-vs-refusal half of what a door does with a sandboxed body's
// throw. It had three copies (rest's `isScriptFaultMessage`, objectql's
// `isScriptCrash`, runtime's `sandboxRefusalMessage`), each a copy only because
// the rule then lived in `@objectstack/rest`; every consumer already depends on
// this package, so adopting the predicate adds no edge. ⛔ Never merge the two
// predicates — a driver dump and a runtime crash are withheld for different
// reasons and at different statuses.
export * from './native-error-name.js';
// Seek-based pagination for batch walks — the offset alternative that neither
// skips rows when the walk mutates as it goes, nor costs O(n²/p) (#4363).
export * from './keyset-walk.js';
// The data API's host-configured read limits — default and maximum page size,
// and a per-query row budget (`OS_DATA_*`). The list doors (`metadata-protocol`)
// and the analytics doors (`service-analytics`) plan every read through the same
// rule, and both already depend on this package.
export * from './query-read-limits.js';
export * from './module-not-found.js';
export * from './response-envelope.js';
export * from './representation-validator.js';
// [#8016] The one rule for "what HTTP answer does a THROWN error declare?",
// plus the validation-failure recogniser it reads. Both doors of
// `/api/v1/packages` call it: the runtime dispatcher's `errorFromThrown` and the
// direct-mount REST registrar, which used to answer 500 INTERNAL_ERROR for a
// coded 4xx the dispatcher mapped correctly.
export * from './thrown-http-error.js';
// [#37828] An error answer carrying a `userMessage` varies by `Accept-Language`:
// the one predicate every exit that renders a refusal body asks.
export * from './localized-answer-vary.js';
// A thrown "environment is still starting" 503: the retry fields its answer
// carries, and the `Retry-After` header every exit sends beside them.
export * from './not-ready-answer.js';
// [#14310] The sibling rule to the one above, for the same two doors: "is this
// answer worth an operator's attention?". `resolveThrownHttpError` decides what
// the CLIENT is told; this decides what the LOG says — 5xx always, 4xx never.
export * from './server-fault-log.js';
export * from './validation-failure.js';
// [#46591] The refusal of a write whose session has no active organization, for
// the tenant wall and for the doors that store a row of their own first.
export * from './no-active-organization-refusal.js';
// [#13807, maintainer ruling 2026-09-04 batch #37] The sibling carrier for the
// OTHER half-state a door can report: a decision that IS durably recorded whose
// flow run could not be resumed. Producer `@objectstack/plugin-approvals`,
// consumer the REST approvals door — and rest cannot import a plugin, so the
// constructor and its recogniser share a home here exactly as the
// validation-failure pair above do.
export * from './stranded-decision.js';
// [#6615] The one home for Postgres' `«sub-object» "x" of relation "y"` phrase,
// whose missing-COLUMN spelling contains a legal missing-TABLE phrase as a
// substring. Three packages had each repaired that superstring hole separately.
export * from './relation-sub-object.js';
// [#6250] The one named "is this a unique-constraint violation?" predicate.
// Four hand-written vocabularies used to answer it and disagreed about MySQL,
// which is why every MySQL conflict came back 500 instead of 409.
export * from './unique-violation.js';
// [#4728/#4825, moved here by commit 6a180e42d] The one "which driver failures may be
// silenced?" vocabulary — `isMissingTableError` (a READ failed because the
// table was never provisioned) and `isSchemaAlreadyExistsError` (a DDL failure
// that was just the table already being there). It was `@objectstack/metadata`'s
// until `@objectstack/core`'s authorization resolver had to ask it, and core
// cannot import metadata — metadata depends on core. Same Home rule as
// `unique-violation.js` above: every consumer already depends on this package,
// so adopting the predicate adds no edge. `@objectstack/metadata/errors` still
// re-exports `isMissingTableError` for its published consumers.
export * from './driver-error-classification.js';
// [#29503] The one "did this read fail because the object does not exist?"
// predicate: the missing-table refusal above or the engine's `OBJECT_NOT_FOUND`,
// each attributed to the object read. The sharing and approvals recipient reads
// answer "no holders" for that and refuse every other failure.
export * from './object-absence.js';
// [#21385, maintainer ruling 2026-10-02 letter A] THE driver-fault redaction:
// the one cut that keeps a statement's bound values and inlined literals out of
// every log face and out of the error that leaves the engine. Moved here from
// `@objectstack/objectql` because its callers are the engine and `driver-sql`'s
// own log lines, and the family's next face, `operatorFacingErrorText` (#21418),
// lives in this package: this is the one home all of them reach, so adopting it
// adds no edge. Named rather
// than `export *`: the module's template table and its load-time guard stay
// package-internal (their cases live beside them).
export {
  redactBoundStatement,
  redactStatementFromMessage,
  redactPropagatedDriverFault,
  type DriverFaultOrigin,
} from './driver-fault-redaction.js';
// [#8567] The OPPOSITE question, kept deliberately separate: "is this the
// database refusing an ON CONFLICT target that no unique index backs?" One
// measured limb per dialect that can raise it (SQLite, Postgres); MySQL cannot,
// because knex compiles the conflict target away. Never merge the two — a
// merged predicate reports a working constraint as a missing one.
export * from './unbacked-conflict-target.js';
// [ADR-0120 D5e] The `isolated`-posture install gate for `'global'` uniques —
// the pure enumerator both the hard stop (install seam) and the advisories
// (`os doctor` / `os migrate plan`) read, so the three cannot drift apart.
export * from './unique-scope-install-gate.js';
// The read half of the host's datasource secret binder, published as a kernel
// service: the host (`os serve`) registers it, a plugin driver dereferencing a
// datasource's `external.credentialsRef` reads it. Neither imports the other;
// this package depends only on `@objectstack/spec`, so a driver (in this
// repository or out of it) adopting the seam takes no heavier edge.
export * from './datasource-secret-resolver.js';
// The service a plugin registers the host's ONE secret crypto provider under
// (a KMS/Vault-backed `ICryptoProvider`): `os serve` reads it once every plugin
// has initialized and falls back to `LocalCryptoProvider` when none is there.
export * from './crypto-provider-service.js';
// [#20919] The REST door's error CLASSIFICATION half (`mapDataError` through
// `classifyDataError`), moved here from `@objectstack/rest` beside the
// primitives it composes, so the bulk-import runner in `@objectstack/core`
// judges a failed row with the same table the HTTP door answers with. `rest`
// keeps the emission half and re-exports the public names.
export * from './data-error-classification.js';
// [#31271] The `/api/v1/actions` door's answer to a thrown value, beside the
// `/data` door's classification above: the runtime door and the MCP
// `run_action` / `resume_run` tools both answer through it.
export * from './actions-door-answer.js';
// [#22049] The one reading of a share-link password's request header pair
// (`X-Share-Password` + the `X-Share-Password-Encoding` that declares it), for
// the two mounts of the public share-link routes: `plugin-sharing`'s routes and
// the runtime dispatcher's `/share-links` domain. The runtime has the plugin as
// a dev dependency only, so the plugin cannot be the home; both already depend
// on this package, so adopting the reading adds no edge.
export * from './share-password-header.js';
// [#26991] The share-link resolve answer — the redacted record, the link, and
// the display projection of exactly the fields that record carries — built once
// for the same two mounts, from this home for the same reason.
export * from './share-link-resolve-answer.js';
// [#47514] What a server-side reader translates with, in the reader's language:
// one table and one rule for the metadata route, analytics, mails,
// notifications, approvals, refusals and share pages. Here because the
// share-link answer above is one of its readers and the others depend on this
// package.
export * from './reader-translation.js';
// The unit of each quantity in that answer (ADR-0158).
export type { ShareLinkFieldUnit, ShareLinkUnitEngine, ShareLinkUnitLabels } from './share-link-units.js';
// The public share-link answer's field shape (capped to the link owner, shaped
// for a reader who holds nothing), read and applied once for the same two
// mounts, and the masking rule's value transform the security plugin's result
// masker applies too.
export * from './share-link-field-shape.js';
export * from './field-mask-value.js';
// [ADR-0015 D7] The borrowed connector credential: the contract the
// automation service lends a connector instance's credential through, the
// datasource connection path borrows it by, and a plugin driver presents it
// with. Producer and consumer are two services neither of which may import
// the other; both already depend on this package, so the seam adds no edge.
export * from './connector-credential-source.js';
// [#28661] The answer a data write EARNED, carried on the engine's stale
// roll-up refusal (`ERR_SUMMARY_RECOMPUTE`): attached by the protocol's data
// methods, answered by `RestServer`'s data routes and the runtime dispatcher's
// `/data` domain. `rest` has the protocol as a dev dependency only; all three
// already depend on this package, so the seam adds no edge.
export * from './summary-recompute-answer.js';
// A write's refusal that says the write is stored, read by the actions door above
// and by the import runner in `@objectstack/core`.
export * from './stored-write-refusal.js';
// [#27966] The one sentence a refused switched-off packaged item reads as,
// action or flow. Its producers (objectql, service-automation) cannot import
// each other; both already depend on this package.
export * from './packaged-item-turned-off.js';
export * from './flow-runtime-state.js';
export * from './self-triggered-flow.js';
// [#36895] The Studio addresses a server hands out for a saved draft's review.
// Its producers (cli's `os meta register`, runtime's MCP authoring tools)
// cannot depend on the Console; both already depend on this package.
export * from './studio-review-links.js';

// Placeholder for Kernel interface to avoid circular dependency
// The actual Kernel implementation will satisfy this interface.
export interface IKernel {
    // We can add specific methods here that plugins are allowed to call
    // forcing a stricter contract than exposing the whole class.
    ql?: any; // ObjectQL instance (optional to support initialization phase)
    start(): Promise<void>;
    // ... expose other needed public methods
    [key: string]: any; 
}

export interface RuntimeContext {
    engine: IKernel;
}

export interface RuntimePlugin {
    name: string;
    install?: (ctx: RuntimeContext) => void | Promise<void>;
    onStart?: (ctx: RuntimeContext) => void | Promise<void>;
}

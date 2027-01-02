// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/core
 * 
 * Core runtime for ObjectStack microkernel architecture.
 * Provides plugin system, dependency injection, and lifecycle management.
 */

export * from './kernel-base.js';
export * from './kernel.js';
export * from './plugin-order.js';
// ADR-0130 D4/D5 — the ONE reader of a release artifact's `packages[]`, and the
// ONE place it is ordered. It lives here rather than beside a reader because it
// has two of them in packages that cannot import each other (`@objectstack/
// objectql`'s load path and `@objectstack/metadata`'s artifact door), and
// because the ordering it performs is `resolvePluginOrder` directly above.
// `@objectstack/objectql` re-exports it, so its published surface is unchanged.
export * from './artifact-packages.js';
// ADR-0141 D5 — the order a boot hydrates installed packages in. Two batches
// read it (`@objectstack/service-package`'s `sys_packages` hydrate and
// `@objectstack/cloud-connection`'s ledger rehydrate), and it sorts with
// `resolvePluginOrder` above.
export * from './hydration-order.js';
// [ADR-0150 D3, epic #31527 child R2] The one rule for which package's item a
// bare name means: D3's steps over a holder set and a closure the caller
// supplies, and the refusal vocabulary. Here because its readers sit inside
// objectql's lean entry, below it (the security catalog) and above it; every
// one of them already depends on this package.
export * from './package-scoped-resolution.js';
export * from './permission-set-holders.js';
// [#22301] The two halves of resolving an app's `requires` that `os serve`
// (`@objectstack/cli`) and the verification handle (`@objectstack/verify`) both
// read — the package-owned collection reader (ADR-0130 D4) and the token →
// provider table with its exact identity match. Here for `artifact-packages`'
// reason: the CLI depends on the handle, so neither reader can host them, and
// both already depend on this package.
export * from './stack-collections.js';
export * from './capability-providers.js';
// [#22301] And which tokens a served boot mounts providers for (the always-on
// slate appended to `requires`) and what it constructs each provider with
// (the app's cubes, its mail and SMS configuration, the storage root). Same
// reason.
export * from './capability-composition.js';
// [#22301] And the rule for the app's own `plugins` array, which both boots
// mount: what a string, bundle or instance entry becomes. Same reason.
export * from './stack-plugins.js';
// [#22371] And the rule that decides whether a boot composes the platform auth
// family (and the security plugin paired with it): `os serve` and
// `os migrate security-catalog-overlays` answer it alike. Same reason.
export * from './stack-auth.js';
// And whether the served app declares its own `sys_organization` default
// record page, so both roots that construct `AuthPlugin` (`os serve` and
// `DevPlugin`) leave `plugin-auth`'s out alike (ruling A on objectstack#23015).
export * from './stack-organization-record-page.js';
// The organization's language — the one reader of the deployment-default
// ladder (`localization.locale` when set → `i18n.defaultLocale`) for text the
// platform writes on the organization's behalf. Here because its readers sit
// in packages that cannot import each other (`@objectstack/service-automation`
// and `@objectstack/runtime`'s seed load), and both already depend on this one.
export * from './organization-locale.js';
// The deployment's public origin — the one resolver of the address a link that
// leaves the Console is made absolute under (ADR-0043, URL clause as amended
// 2026-12-11). Here for the same reason: its readers
// (`@objectstack/service-messaging`'s Slack channel, `@objectstack/plugin-approvals`)
// cannot import each other, and both already depend on this package.
export * from './public-origin.js';
// The language a sentence in a tool's result is written in — one picker for
// the dataset tools (`@objectstack/service-analytics`) and the MCP record
// tools (`@objectstack/mcp`), which cannot import each other.
export * from './sentence-locale.js';
export * from './filter-not-an-option.js'; // [#45413] the same two readers, the same reason
// The keyword leg's sliding-window terms: one copy for the two knowledge
// adapters and `@objectstack/service-segmenter`, which cannot import each other.
export * from './keyword-terms.js';
export * from './caller-identity.js';
// [ADR-0117] Which company a business unit belongs to: one answer for every
// writer of a record's owning company.
export * from './owning-company.js';
// [ADR-0117 D6] Which companies each post of a person covers. Its reader of units
// is for the modules beside it.
export {
  resolveCompanyCoverages,
  resolvePostCompanies,
  type CompanyCoverages,
  type CompanyCoveragesRequest,
  type PostCompanies,
  type PostCompaniesEngine,
  type PostCompaniesRequest,
  type PostPlace,
} from './post-companies.js';
// [ADR-0117 D6] A person's own companies: those of the units they are a member of.
export * from './member-companies.js';
// [ADR-0117 D2, D4] Which companies a person may name on an object.
export * from './nameable-companies.js';
// [ADR-0160 D3] The one envelope a record-material tool answer is built in
// (`get_record_context`, `@objectstack/service-record-context`).
export * from './record-material-envelope.js';
// The one place a plugin hands a boot report that no request waits for.
export * from './after-boot.js';
export * from './boot-seed.js';
// What one boot reads many times, read once (#46671).
export * from './boot-read-memo.js';
export * from './beside-boot.js';
// The async storage a kernel-lived instance gives back at teardown. Here
// because its owners (`@objectstack/objectql`, `@objectstack/plugin-security`,
// `@objectstack/driver-turso`) cannot import each other.
export { ReleasableAsyncLocalStorage } from './releasable-async-storage.js';
export * from './lite-kernel.js';
export * from './types.js';
export * from './logger.js';
export * from './plugin-loader.js';

// [#13905] The async service-resolution discriminator — the two symbols a
// CONSUMER needs to tell "nothing ever registered this service" from "the
// service IS registered and could not be built", now that
// `Kernel.getServiceAsync` no longer answers both with one bare `Error`.
// Named rather than `export *` on purpose: the construction site is
// `PluginLoader.getService` alone, so the factory stays package-internal and
// the published increment is exactly this predicate and its code.
export { SERVICE_NOT_REGISTERED_CODE, isServiceNotRegisteredError } from './service-not-registered.js';
// `./api-registry.js` + `./api-registry-plugin.js` were RETIRED in #4939
// (ADR-0049 enforce-or-remove). `createApiRegistryPlugin()` registered an
// `api-registry` service that only `packages/core/examples/` ever composed —
// no runtime, CLI or example app mounted it, and a real 47-plugin boot had no
// such service — so the ~500-line `ApiRegistry` and the whole
// `ApiEndpointRegistration` schema family it served were zero-execution.
// Declarative endpoints have ONE shape now: `ApiEndpointSchema`
// (`@objectstack/spec/api`), whose executor is tracked by #5040.
export * as QA from './qa/index.js';

// Export security utilities
export * from './security/index.js';
// The Default Organization as the resolver keeps it between requests: for a
// caller that asks on every write and can live with the memo's bounds.
export { memoisedDefaultOrganizationId } from './security/resolve-authz-context.js';

// Export environment utilities
export * from './utils/env.js';

// Export timezone-aware calendar utilities (ADR-0053 Phase 2)
export * from './utils/datetime.js';

// [#20544] The ONE compensated fold for `sum` / `avg`, hoisted from
// `@objectstack/objectql`'s rows path for the reason `bucketDateKey` above
// was: `driver-memory`'s two faces and `service-analytics`' draft preview add
// a group's values in JavaScript too, neither package has objectql among its
// runtime dependencies, and a copy per face is how one `sum` came to answer
// two doubles.
export * from './utils/compensated-sum.js';
export * from './utils/json-membership-sql.js';
// [#31394] #6518's text-match construct table, moved from `driver-sql` for the
// reason `json-membership-sql` above was: the analytics compilers need the same
// arms and depend on no driver.
export * from './utils/text-match-sql.js';
// The SQL of the `PhoneDigits` comparand, one arm per dialect.
export * from './utils/phone-digits-sql.js';
// [#31626] SQL Server's row window (`TOP` / `ORDER BY (SELECT NULL)` / `OFFSET
// … FETCH`), moved from `driver-sql` for the same reason: the analytics echo
// prints the window the driver runs.
export * from './utils/mssql-window-sql.js';
// [#20889] What an aggregate ANSWERS and its `'number'` presenter, moved from
// `driver-sql` so the analytics native-SQL face presents with the same rule.
export * from './utils/aggregate-answer.js';

// Export the shared batched-write helper (framework#2678)
export * from './utils/bulk-write.js';

// [#20919] The bulk-import runner and the three pieces it writes through, moved
// here from `@objectstack/rest` (which re-exports every name) so the connector
// sync executor in `@objectstack/service-automation` writes through the same
// runner as the import door without depending on the HTTP layer. ⛔ Never a
// copy: one runner, one coercion, one mapping pipeline.
export * from './utils/import-field-meta.js';
export * from './utils/import-coerce.js';
export { importUnitName } from './utils/import-unit-names.js';
export * from './utils/import-mapping.js';
export * from './utils/import-runner.js';
export * from './utils/import-documents.js';
export * from './utils/match-key.js';

// The name and the columns of a unique key, shared by the SQL drivers and the engine.
export { buildIndexName, companyKeyColumns } from './utils/unique-index-name.js';

// Export the shared write-response `internal: true` strip (#7823, #8497) — the
// ONE helper every write mouth that answers an external caller runs its
// records through. It lives here, on the floor all three transports share,
// because the mouths are not all on the protocol class: `rest` and `mcp` both
// reach the engine directly and neither depends on `@objectstack/metadata-
// protocol` (which re-exports these two names unchanged).
export * from './utils/internal-write-response.js';

// Export the migration-journal runner (ADR-0119 D2, #4617) — chunk-atomic
// migrations with durable recovery, plus the shared `engineCanRollBack` gate
// that `@objectstack/metadata-protocol`'s atomic `batchData` also uses.
export * from './utils/migration-journal.js';

// Export the door for a save that is stored whole or not at all (ADR-0119 D4),
// which `@objectstack/rest` and `@objectstack/metadata-protocol` both open and
// `@objectstack/objectql` stands behind.
export * from './utils/save-unit.js';

// Export the advisory-hit aggregation scope (#13889) — the seam between the
// evaluator that PRODUCES an advisory hit (`@objectstack/objectql`) and the
// machine load path that REPORTS a run's worth of them as one summary
// (`@objectstack/metadata-protocol`'s seed loader). It lives here, on the floor
// both of those already stand on, because neither can import the other's
// package for it: objectql depends on metadata-protocol, so the dependency only
// runs one way.
export * from './utils/advisory-aggregation.js';

// Export the runtime filter-placeholder resolver (framework#3582)
export * from './utils/filter-tokens.js';

// [#16322] The ONE lowering of the closed `timeDimensions[].dateRange` preset
// vocabulary into a window, and the ONE refusal for a string outside it. Here
// for the same reason as the resolver above: `driver-memory`'s cube face and
// `@objectstack/service-analytics`' two SQL strategies both lower that field,
// they cannot import each other, and a second implementation is exactly how
// the two backends came to answer one bad input with opposite wrong answers.
export * from './utils/analytics-date-range.js';

// [#16322] The shared conformance kit for that lowering — the cases and rules
// every analytics face is held to, so "memory and SQL agree" is measured in
// each face's own package rather than asserted in prose. It ships beside the
// lowering because the oracle IS the lowering.
export * from './utils/analytics-date-range-conformance.js';

// [#8690] Can a temporal column's storage rule read this comparand? The VALUE
// half of the field-typed judgement behind the engine's temporal-comparand door
// and the analytics raw-SQL decline — one rule, two packages that do not depend
// on each other.
export * from './utils/temporal-comparand.js';

// [#20176] …and the storage FORM that column's rule puts a value in — the one
// rule `driver-sql` and `driver-memory` apply to a `where` comparand (and on
// write), and `@objectstack/objectql` applies to a per-aggregation `filter` and
// `having`, which it evaluates itself. Here because the drivers and the engine
// do not depend on each other, and each driver used to carry its own copy.
export * from './utils/temporal-storage-form.js';

// Which decimal text a JS number stands in for exactly: asked of a record KEY
// by the engine's `where.id` and by `driver-sql`'s read of the `id` column.
export * from './utils/exact-number.js';

// [#21238] …and the storage form of a value written to a declared multi-valued
// column (a lone scalar stored as a one-member list). `@objectstack/objectql`'s
// record validator applies it at the write door, and `@objectstack/plugin-security`'s
// row-level write check applies it to the image it judges — one rule, here
// because those two do not depend on each other at runtime.
export * from './utils/multi-value-storage-form.js';

// [#24131] …and the emptiness rule a `required` declaration is judged by.
// `@objectstack/objectql`'s record validator judges an object field's
// `required` with it, and `@objectstack/rest`'s public-form submit door the
// form's own `required` — one rule, here because rest does not depend on the
// engine at runtime.
export * from './utils/required-emptiness.js';

// [#29277] …and the blank-as-null rule: which columns of an object store a
// blank string as `null`, and which blanks (the #20308, #29176 and #29277
// arms). `@objectstack/objectql`'s write door applies it, and
// `@objectstack/metadata-protocol`'s seed replay compares a seed value in the
// form it stores — one rule, here because those two do not depend on each
// other.
export * from './utils/blank-storage-form.js';

// [#21007] …and the refusal a scalar comparison gets on a field stored as a
// JSON column: the operator set and the words. `driver-sql` refuses it on
// `where`, and `@objectstack/objectql` on the per-aggregation `filter` it
// evaluates itself — one set and one sentence, here for the reason the entry
// above gives.
export * from './utils/json-column-operator-refusal.js';
export * from './utils/readable-ids-driver-refusal.js';
// [ADR-0155 D4] …and the fixed-read leaves' refusal, on the same floor for the
// same reason: the engine's seam answers it now, each evaluator on its own card.
export * from './utils/fixed-read-leaf-refusal.js';
export * from './utils/fixed-read-leaf-mysql-plan.js';
// [ADR-0172 D3] …and the one value a long list is bound as, for the same two compilers.
export * from './utils/long-list-one-value.js';

// [#12350 / ADR-0126 §4] THE activation-ledger row contract, parameterized by
// `metadata_type`. Same reason as the two entries above: its consumers —
// `@objectstack/objectql` (packaged actions) and
// `@objectstack/service-automation` (packaged flows) — cannot import each
// other in either direction, and this is the package both already depend on.
// The ledger's OBJECT stays declared in `@objectstack/platform-objects`; only
// the row contract lives here, reached by table NAME.
export * from './utils/metadata-activation-store.js';
// …and the one way a switch in it reaches the other replicas' projections.
export * from './utils/metadata-activation-cluster.js';

// [ADR-0164 point 4, #41034] The disable switch of a customer agent, read off
// the same ledger: the activation door writes it, and the consult point of
// the agent run route (cloud's `service-ai`) is to read it.
export * from './ai/agent-activation.js';

// Export the shared single-record 404 (#4435/#5138, moved down here in #7867) —
// the one `RECORD_NOT_FOUND` envelope `protocol.updateData`/`deleteData`,
// `callData`'s ObjectQL fallback and the engine's own by-id write gate answer
// with. `@objectstack/metadata-protocol` re-exports it from its original home.
export * from './utils/record-not-found.js';

// [#34699] A catalog sentence in the caller's language, for the `userMessage` a
// producer that holds no `i18n` service marks beside its developer `message`.
export * from './utils/operation-user-message.js';

// The one `OBJECT_NOT_FOUND` envelope: the data door's object-existence gate
// and the engine's in-process verbs refuse a name the registry does not
// resolve with it (one name space for both doors).
export * from './utils/object-not-found.js';

// The one `OBJECT_PACKAGE_DISABLED` envelope: the data door, the by-name
// `/meta` reads and the Change Owner doors refuse an object of a disabled
// package with it. `@objectstack/metadata-protocol` re-exports it.
export * from './utils/object-package-disabled.js';
export * from './utils/object-fields-unjudgeable.js';

// [#22777] The one walk that finds a filter's nested-relation conditions and
// their target objects: the data door (`@objectstack/metadata-protocol`) and
// the MCP stdio data bridge (`@objectstack/mcp`) ask each target its exposure
// before the engine evaluates the condition, and share no other package.
export * from './utils/relation-condition-sites.js';

// Export in-memory fallbacks for core-criticality services
export * from './fallbacks/index.js';

// [#7378] The IMetadataService register/read argument contract (three-cell
// maintainer ruling, 2026-08-12) — shared by every shipped implementation so
// the refusals and the canonical type fold have one home instead of three.
export * from './metadata-service-contract.js';

// Export Phase 2 components - Advanced lifecycle management
export * from './health-monitor.js';
export * from './hot-reload.js';
export * from './dependency-resolver.js';

// Export Phase 3 components - Package lifecycle management
export * from './namespace-resolver.js';

// [#17612] The one polling-worker timer loop — tick coalescing, idle backoff
// and a final stop() — shared by every worker that drains a table
// (service-messaging's two outbox dispatchers, service-queue's DbQueueAdapter).
// It lives here because it is a timing primitive belonging to neither domain.
export * from './dispatch-loop.js';
// Which `metadata:reloaded` consumers a reload concerns: the one closed list of
// display types and the one rule over it. Here because its consumers (the
// translation sync, @objectstack/service-automation, @objectstack/objectql)
// cannot import each other. The list itself is `@internal`.
export * from './metadata-reload-scope.js';

// How many record-change flow runs the code being executed descends from: the
// async scope and its stored form. Here because its readers
// (`@objectstack/service-automation`, which limits the chain, and
// `@objectstack/service-messaging`, whose queues carry it) cannot import each other.
export * from './record-change-chain.js';

// The moment after which nothing done here may still wait for a database lock.
// Here because the runner that opens the scope and the driver that reads it
// share no other package.
export * from './lock-wait-limit.js';

// The runs of one bulk write take turns: one works while the others wait for an outside
// service. Here because the engine that has the runs and the flow steps that wait share no other package.
export { forkTurn, keepTurn, runInTurns, waitOutside, withTimeLimit, type TurnRun } from './run-turns.js';

// The calls of one batch of a caller. Here because the doors that run the batch
// and the plugin that counts for all its calls share no other package.
export * from './batch-calls.js';

// The stored row and the pre-image of a write's `after*` dispatch, whatever an
// app's hook did to the answer: read by the platform's own handlers. Here because
// they do not depend on the engine, which keeps the rows and adds its lookup.
export { addStoredHookRowLookup, storedHookRow } from './stored-hook-row.js';
export type { StoredHookRow, StoredHookRowLookup } from './stored-hook-row.js';

// Re-export contracts from @objectstack/spec for backward compatibility
export type { 
    Logger,
    IHttpServer,
    IHttpRequest,
    IHttpResponse,
    RouteHandler,
    Middleware,
    HttpResponseObservation,
    HttpResponseObserver,
    IDataEngine,
    IObjectQLEngine,
    EngineSchemaRegistryView,
    EngineTransactionOptions,
    EngineTransactionInfo,
    IDataDriver,
} from '@objectstack/spec/contracts';
// The reserved route label for unrouted requests on the `afterResponse`
// observation seam (#9835) — a VALUE, so it rides beside the type block above.
export { UNMATCHED_ROUTE_PATTERN } from '@objectstack/spec/contracts';

// [ADR-0153 D3] Which switched-on pull jobs write the same records. Here
// because its readers cannot import each other: the metadata doors
// (`@objectstack/metadata-protocol`) and the purge
// (`@objectstack/service-automation`) both already depend on this package.
export * from './shared-sync-target.js';

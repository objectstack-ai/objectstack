// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `@objectstack/metadata-core` — Repository contracts and reference
 * `InMemoryRepository` implementation. See ADR-0008 for the
 * architectural overview.
 */

export * from './types.js';
export * from './errors.js';
export * from './canonicalize.js';
export * from './repository.js';
export * from './in-memory-repository.js';
export * from './cache.js';
export * from './layered-repository.js';
export * from './protocol-handshake.js';
// `engines.platform` against the running release, beside the handshake above.
export * from './platform-release.js';
// #12772 — versioned forward conversion for compiled artifacts at an
// ingestion door: replays the ADR-0087 chain (retired entries included) over
// an artifact whose declared `engines.protocol` floor predates the running
// spec, so within-line key retirements do not brick already-built artifacts.
export * from './artifact-forward-conversion.js';
// #12915 scope C — the read-only sibling of the conversion above: report
// form-view predicates whose ROOT identifier is unbound (and therefore fault
// OPEN) on artifacts inside the same versioned window. Detection only; the
// rewriting conversion is scope A, deferred by the 2026-08-28 ruling.
export * from './form-predicate-root-policy.js';
export * from './objects/index.js';

// [#5619] The ObjectQL WRITE-VERB dispatch predicates (#4550 delete / #5480
// update), sunk here from `@objectstack/objectql` so that a package objectql
// itself depends on — `@objectstack/metadata-protocol` — can bind its fake
// engines to the producer's own decision instead of a hand-written copy of it.
// The reverse import would have closed a turbo-rejected cycle; this package is
// the one both sides already depend on, and it depends on neither. `objectql`
// re-exports all of it from the original paths, so its public API is unchanged.
// See `scripts/check-engine-double-contract.mjs` — the gate over the doubles.
export * from './engine-delete-dispatch.js';
export * from './engine-update-dispatch.js';
// [#11009] The refusal both write dispatches share: a by-id call whose
// `where` carries keys the by-id path would silently discard.
export * from './engine-dispatch-unhonoured-predicate.js';
// [#11957] The READ-side sibling: `ObjectQL.findOne` REFUSES a call that selects
// no particular record (#4419), and every in-memory double answered it happily —
// which is how #11767 shipped a bootstrap bypass that was permanently inert on
// real deployments under a 641-line all-green matrix.
export * from './engine-findone-predicate.js';

// [#4513] The audit-family GOVERNANCE table (#4447) and its normalizer, sunk
// here for the same reason and by the same criterion as the two dispatch
// predicates above: the `/meta` READ path lives in
// `@objectstack/metadata-protocol`, which `@objectstack/objectql` depends on,
// so it cannot import the table from the registry that enforces it. The read
// surface and the write path now derive one answer from one table instead of
// reporting two.
export * from './audit-field-governance.js';

// [commit fa5d137ab] The ADR-0029 D9.6 provenance pair, sunk here from
// `@objectstack/objectql`'s registry by the same criterion as everything above:
// `@objectstack/service-automation` needs the same "does a code package ship
// this name?" answer for ADR-0048 flow precedence, and was reaching it by
// importing objectql — a package it does not declare, so the bundler inlined a
// copy of objectql's implementation into service-automation's dist. Both sides
// already declare THIS package, and it depends on neither. `objectql`
// re-exports `isCodeArtifactBody` from `registry.ts`, so its public API is
// unchanged.
export * from './code-artifact-provenance.js';

// [#6562] The served-document injection/strip pair over the injected-system-
// column definition tables, sunk here by the same criterion and for the same
// cycle as the governance table above. The DEFINITION tables themselves and the
// #7865 provenance derivation moved one package further down — into
// `@objectstack/spec/data` (#8116) — so the author-time surface
// (`@objectstack/lint`, spec-only by contract) can read them too; this module
// re-exports every moved name, so this package's public surface is unchanged.
// `@objectstack/objectql` reads the tables (via this re-export) instead of its
// own literals.
export * from './injected-system-columns.js';

// [ADR-0106 / #3682] The metadata-plane FLS projection — one masking function
// and one fingerprint, shared by every object-schema exit in
// `@objectstack/rest` and `@objectstack/runtime`. Sunk here by the same
// criterion as the governance table above: the exits live in two dispatch
// packages that share no other common home, and D5 ("every schema-serving
// outlet, or the mask is decoration") is only true if they all run the same
// projection rather than a copy each.
export * from './object-schema-fls.js';

// [ADR-0106 D1 · #42472] The same per-caller field-name rule for an
// `object_extension` item, judged on the object each name belongs to, shared by
// every exit that serves one (`@objectstack/rest`, `@objectstack/runtime`).
export * from './object-extension-fls.js';

// [#7730 / #7774] The i18n-bundle DISCRIMINATOR table — which metadata types
// are identified by `(name, <field>)` rather than by `name` alone — sunk here
// by the same criterion as the governance table above. `@objectstack/objectql`
// (the SchemaRegistry, #7730) and `@objectstack/metadata-protocol` (the
// unscoped `/meta` list merge, #7774) both key metadata by name, objectql
// depends on metadata-protocol, and a bundle that survives one layer's key but
// not the other's is still collapsed. `objectql` re-exports
// `ITEM_KEY_DISCRIMINATORS` from `registry.ts`, so its surface is unchanged.
export * from './item-key-discriminators.js';

// [#12702 · ADR-0131 D6] Which CALLERS a `/meta` item write door admits:
// `manage_metadata` (or `isSystem`), on both transports. The org-scoped
// `manage_org_presentation` arm retired with the per-organization overlay
// axis. Sunk here because the doors live in `@objectstack/runtime` and
// `@objectstack/rest`, which share no other common home.
export * from './meta-write-capability.js';
export * from './knowledge-source-save-admission.js';
// [#27884] The read-side twin: which readers a stored metadata document of a
// capability-gated type (datasource, external_catalog) is served to, asked by the
// `/meta` type gate (`@objectstack/rest`) and the engine's stored-row read gate
// (`@objectstack/objectql`) alike.
export * from './stored-metadata-type-read-admission.js';
// Handler source is served to authors: where a document carries a script
// body, and the document functions every exit that serves one uses.
export {
  HANDLER_SOURCE_PLACES,
  HANDLER_SOURCE_READ_CAPABILITIES,
  carriesHandlerSources,
  handlerSourceWithheldFrom,
  withheldHandlerSources,
  withoutHandlerSources,
  withoutHandlerSourcesOfAnyType,
} from './handler-source-read.js';

// [commit 1408fe385 / #10101] The shared platform-row organization resolver — sunk here
// from `@objectstack/plugin-audit` per the maintainer ruling recorded on
// cloud#1395 ("promoted to a shared resolver used by all three platform-row
// writers"). The three sanctioned consumers — audit stamping, the approval-row
// writer, the automation-run recorder — live in `plugin-audit`,
// `plugin-approvals` and `service-automation`, which share no other common
// home; this package's `{ @objectstack/spec, zod }`-only contract lets all
// three import ONE precedence instead of drifting a copy each. `plugin-audit`
// re-exports `createFieldPresenceProbe` from its original path, so its public
// surface is unchanged.
export * from './record-organization.js';

// [ADR-0131 D6] The one row-value test for a `sys_metadata` row stored in a
// legacy organization's layer — read by `@objectstack/objectql`'s binders and
// `@objectstack/service-datasource`'s runtime-datasource reads.
export * from './legacy-organization-row.js';

// [#16319] The field-`type` admission vocabulary — the predicate, the shared
// sentence and the cross-package discriminator behind the ruled 「禁止加载」
// refusal. Sunk here by the same criterion as everything above: the enforcing
// door is `@objectstack/objectql`'s `SchemaRegistry` and the reporting seam is
// `@objectstack/metadata-protocol`'s `loadMetaFromDb`, objectql depends on
// metadata-protocol, and a boot log with its own opinion about which
// declarations the registry will take is the very defect this card closes.
export * from './object-field-type.js';

// Which forms a `view` body opens to anonymous intake. The enforcing doors live
// in `@objectstack/rest` and the write-time judgement of an organization-scoped
// `view` write in `@objectstack/metadata-protocol`; both read this one rule, so
// a form withdrawn by either declared switch is withdrawn everywhere.
export * from './anonymous-form-intake.js';

// [#26886] The mark on an `options` array resolved from a shared picklist,
// shared by the resolution (`@objectstack/objectql`'s lean core closure) and the
// load-time diagnostics (`@objectstack/metadata-protocol`), so the diagnostics
// judge a field as its author wrote it.
export * from './resolved-picklist-options.js';

// [ADR-0146 D10, second rule] The target check of an object extension's
// `fieldPatches` — one judge for the marketplace install door, `os validate`
// and the registry fold's boot log, so the three cannot disagree about which
// patch names a field or option its target lacks.
export * from './extension-field-patch-targets.js';

// [#29025] The judge of an undeclared cycle in a flow's top-level graph
// (ADR-0044) — one judge for the engine's registration and the runtime
// authoring gate the draft verdict and the publish doors run, so a flow the
// engine refuses to register no longer reads valid and publishes.
export * from './flow-cycle.js';

// [ADR-0162 D5, #37766] The ONE judge of the conditions an approval opens on:
// the approvals plugin asks it at an approval's first request, and the lint
// rule `validateApprovalClosedStates` asks it at every authoring door.
export * from './approval-opening.js';

// The record reads a flow's definition declares for its inputs: one walk for
// the doors that start a flow by name, the steps that call one, and lint.
export * from './flow-record-reads.js';
// What a `map` step hands on that is made of its items' own `id`: one reading
// for the step and lint.
export * from './flow-item-ids.js';

// [epic cloud#3652 Q3] The package upgrade plan — one comparison of an installed
// package version with the incoming one, read by `os diff`, the marketplace
// install door's dry run and the `manifest` service's `planUpgrade`, so the
// preview an installer reads and the comparison a door decides on are one.
export * from './package-upgrade-plan.js';

// [epic cloud#3652 Q3] The schema upgrade verdict of a plan — which findings
// stop a managed upgrade until confirmed, and the finding set's token — the
// ONE rule the install-local door and a host's install door (the hosted
// control plane) both apply, so a host forwards the platform's verdict.
export * from './package-upgrade-verdict.js';

// [ADR-0146 D3 · ruling record 6691022506] The customization pair of a package,
// looked up through the App that carries it — `pairOf(base)` /
// `isPairOf(pair, base)`. Sunk here because its callers live in
// `@objectstack/metadata-protocol`, `@objectstack/objectql`,
// `@objectstack/service-automation` and `@objectstack/service-datasource`, and
// this is the one package all four declare; the id rule stays in
// `@objectstack/spec/kernel`.
export * from './customization-pair-lookup.js';

// [#40601] The platform's three manifest markers (a reserved namespace,
// `scope: 'system'`, an id under `com.objectstack.`), refused at every install
// and publish door and reported at rest. Here, below the doors, so REST, the
// runtime, the CLI, the marketplace install and the install primitive read one
// predicate; `@objectstack/metadata-protocol` re-exports the refusal.
export {
    PLATFORM_RESERVED_NAMESPACES,
    platformReservedMarkerRefusal,
    platformReservedMarkerError,
    isPlatformReservedMarkerError,
    type PlatformReservedMarkerRefusal,
    type PlatformReservedMarkerError,
    type PlatformReservedMarkerOptions,
    type PlatformReservedInstalledPackage,
} from './platform-reserved-markers.js';

// [#40333, ADR-0146 D3] The organization customization package as the doors
// meet it — which installed package is it (id AND namespace), and the five
// acts every door refuses on it, one sentence each. Here beside the reserved
// markers, whose id exemption it shares, so the runtime's HTTP doors, the
// protocol's primitives, the registry's boot seed and the package service's
// hydration ask one predicate.
export * from './organization-customization-package.js';

// [ADR-0141, ADR-0150 D3 · epic #31527 child R2] A package's declared
// dependency closure — the one walk the save door, the runtime authoring gate,
// Studio's object pickers and the package-scoped resolution rule all read
// (`resolvePackageClosure`, `packageDependencyClosure`,
// `packageResolutionClosure`). Here because the rule's readers sit inside
// objectql's lean entry, which `@objectstack/metadata-protocol` stays out of,
// and every one of them already depends on this package.
export * from './package-closure.js';

// [ADR-0150 D3, #37609] The package-scoped resolution rule itself
// (`resolvePackageScopedHolders`, its refusal and its vocabulary), moved here
// from `@objectstack/core` beside the closure walk above, so the author-time
// surface (`@objectstack/lint`, which depends on this package and never on a
// runtime) judges a bare name by the one rule the runtime resolves it with.
// `@objectstack/core` re-exports every name, so its public API is unchanged.
export * from './package-scoped-resolution.js';

// [ADR-0150 D3, ADR-0164 D1] Which skill each name in a customer agent's
// `skills[]` means — the one judgement the publish door (`@objectstack/lint`),
// Studio's skill picker and the hosted run share, so an agent the door admits
// never fails a run on a skill that does not resolve.
export * from './agent-skill-resolution.js';

// [#44203, epic #35896] The PURE ordering of extension placements — the
// rounds-based anchor splice and the placement-order sort — sunk here from
// `@objectstack/objectql`'s `applyExtensionPlacements` so the author-time
// surface (`@objectstack/lint`, which depends on this package and never on a
// runtime) reproduces which of two groups or lists with the same anchor a page
// takes by the one rule the registry folds it with, instead of a copy.
// `objectql` imports these and keeps the registry/engine-touching wrapper.
// By-name: only the ordering entry points and the anchor/types consumers need
// are public. `splice` (used by `placeInRounds` and the package's own unit
// test) and the note-prose helper stay module-internal.
export { inPlacementOrder, placeInRounds, placementAnchorOf } from './extension-placement-order.js';
export type { PlacementJob, PlacementSlot } from './extension-placement-order.js';

// [ADR-0171 D6] Two versions of one definition put together by what they say:
// the rules `os pull` and `os sync` merge the files and the environment by, and
// Studio an edit and what went live since its editor was opened.
export { ORDERED_MAPS, isOrderedMap, mergeValues, sameValue, valueText, type Side } from './merge-values.js';

// [#48423] The reading of an action, hook or job body's code, sunk here from
// `@objectstack/lint` (which depends on this package) so that the engine, which
// must not depend on a linter, asks with the same reading whether a `before*`
// hook holds the records it reads. By-name: what the two of them use.
export {
  ASKS_TO_HOLD,
  bodyHoldsRecords,
  closeParen,
  contextRoots,
  escapeIdentifier,
  leavesOf,
  maskBodySource,
  memberLeafSites,
  memberReceivers,
  objectLeafCalls,
  objectLeafSites,
  scanDeclarations,
} from './body-source-reading.js';
export type { ApiCallSite, DeclarationScan } from './body-source-reading.js';

// Which apps a person is offered: the service slot `@objectstack/rest` fills
// and `GET /me/apps` (`@objectstack/plugin-hono-server`) asks.
export { APP_OFFER_SERVICE } from './app-offer.js';
export type { AppOfferRequest, IAppOfferService } from './app-offer.js';

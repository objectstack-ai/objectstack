// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `os validate` is documented — and relied on by CI setups — as the READ-ONLY
 * SUPERSET of the gates `os build` runs: same checks, no artifact emitted. That
 * contract had no enforcement, so it drifted (#3782): four authoring lints were
 * wired into `compile.ts` only, two of them already emitting `severity: 'error'`,
 * so `os validate` reported a clean stack that `os build` then rejected.
 *
 * ## What changed, and what this file still guards
 *
 * The metadata rules the two commands share now come from ONE table
 * (`@objectstack/lint`'s `authoring-rules.ts`, #4409/#4463), and its own ratchet —
 * `src/commands/authoring-rule-wiring.test.ts` — proves all three authoring
 * commands run the identical gating set. That is a stronger guarantee than the
 * source diff this file used to do, and it covers `os lint` too.
 *
 * What the registry CANNOT cover is the gates that are not pure functions of the
 * stack: the capability-provider preflight reads `node_modules`, the docs lint
 * reads `src/docs/`, the access-matrix snapshot reads a file next to the config.
 * Those are still hand-wired per command, so they can still drift — and one of
 * them already had. `collectAndLintDocs` gated `os build` and never ran on
 * `os validate`, invisible for the same reason the #3782 four were: the old
 * scan keyed on the `lint*`/`validate*` naming convention, and this gate is
 * named `collect*`. This file now names each shared gate explicitly instead of
 * pattern-matching for them.
 *
 * Source-level rather than behavioural on purpose: it fails when a gate is ADDED
 * to the build without being added to validate, which is the moment the mistake
 * is cheap to fix — not later, when some app trips it.
 */

const COMMANDS_DIR = join(__dirname, '..', 'src', 'commands');

/**
 * Gates that are NOT registry rules — they need the filesystem, the emitted
 * artifact, or the whole ARTIFACT across its packages, and none of those is a
 * pure function of the ONE stack `runAuthoringRules` hands a rule — and that
 * both commands must therefore wire by hand.
 *
 * Adding a gate to `compile.ts` means adding it here and to `validate.ts`, or
 * to `BUILD_ONLY_GATES` below with a reason. There is no third option — that is
 * the whole point of the file.
 *
 * ⭐ [#18491] This roster is now CLOSED rather than advisory: every bare
 * identifier either command calls must appear in exactly one of the
 * ledgers in this file — here, in {@link BUILD_ONLY_GATES}, in
 * {@link VALIDATE_ONLY_GATES} (#20331), or in {@link NOT_A_GATE} with the
 * reason it is not a gate. A name nobody
 * classified fails, so a gate arrives here by being ADDED to the commands, not
 * by being spelled a particular way.
 */
const SHARED_NON_REGISTRY_GATES: readonly string[] = [
  // [#3366] Resolves each `requires` token's provider in the active edition.
  // [#22189] Over every place the stack declares `requires` — its top level,
  // or each `packages[]` body by name — so the row names the stack-level entry
  // both doors call, not the per-list classifier it runs.
  'preflightDeclaredCapabilities',
  // An `enterprise` token whose package resolves but which no `plugins[]`
  // entry provides: an advisory at both doors, never a refusal.
  'preflightProviderWiring',
  // [#3786] The pre-parse undeclared-key diff, both halves.
  'lintUnknownStackKeys',
  'lintUnknownAuthoringKeys',
  // [ADR-0046] Package docs: flatness, prefixed names, MDX/image ban, links.
  'collectAndLintDocs',
  // [#16544] The pre-parse lowering of inline `function` handlers to a
  // metadata `body` + string ref. It refuses nothing itself; it decides what
  // the parse — and the registry's `parsed` tier — SEES. Build-only until
  // #16544, on the reasoning that "there is nothing to lower when nothing is
  // emitted": measured false, because the `hook-body-*` /
  // `hook-api-update-readonly-*` family opens on `body.language === 'js'`, so
  // on the un-lowered stack `os validate` passed a handler-authored hook `os
  // build` refuses. Both doors run the same call, between the two key lints
  // above and the parse.
  'lowerCallables',
  // The types of the functions that `handler` names in `logic/`, judged by the
  // TypeScript compiler over the files each bundle holds. Not a registry rule:
  // it reads the app's sources and its `tsconfig.json`, not the stack.
  'checkHandlerTypes',
  // [#18024] Permission sets declared under a name another package in the SAME
  // artifact owns — the compile-time half of #17516's runtime refusal. Neither
  // the filesystem nor the emitted artifact, but cross-package by construction:
  // the name is declared by package A and declared again by package B, so the
  // per-package walk a registry rule gets sees one half at a time.
  'findPermissionSetNameCollisions',
  // [#14553] Navigation contributions aimed at a group the target app does not
  // declare. Reports, never refuses. Not a registry rule: it is judged across
  // the whole ARTIFACT — a contribution in package A against an app declared in
  // package B — so the per-package stack a rule is handed sees one side only.
  //
  // ⭐ This row is #18491's positive control, and it is the reason that card
  // exists. The gate has been hand-wired into BOTH commands since #14553 and
  // appeared in NO roster, because the pre-#18491 extractor matched
  // `lintFoo(`/`validateFoo(` and this gate is named `find*`. It was held by
  // nothing at all: had one of the two wirings been dropped, every assertion in
  // this file would have stayed green.
  'findNavGroupDiagnostics',
  // [#18491] Protocol-version drift advisory. Reports, never refuses. Not a
  // registry rule: it resolves the `@objectstack/spec` actually installed in
  // the APP's `node_modules`, which is the filesystem, not the stack.
  //
  // ⚠️ Found by falsifying "`find*` is the only invisible family" — it is not.
  // `check*` is a second one, live on the tree, wired into both commands and
  // in no roster. Two families were invisible, which is the evidence that
  // widening the pattern to cover `find*` would have moved the blind spot
  // rather than closed it.
  'checkProtocolVersionGap',
  // [#18677] The author-time rule table, run once per `packages[]` entry with
  // `packageBodyAsStack` as resolution context and de-duplicated against the
  // union run. Not a registry rule and it cannot become one: a registry rule is
  // handed ONE stack, and this pass is the thing that DECIDES which stack — the
  // artifact sliced per package (ADR-0130 D4/D5), which is the answer the
  // runtime will live with.
  //
  // ⭐ This row is the #18491 NOT_A_GATE entry CLOSED. That entry read "a real
  // parity gap, reported not closed", and it was right: `os build` ran this
  // pass and `os validate` did not, so `os build` judged something
  // `os validate` structurally could not, in the false-clean direction. The
  // entry is deleted rather than reworded — the gap it recorded is gone, and a
  // ledger row that outlives its finding is how a closed gap reads as an open
  // one.
  'runPerPackageAuthoringRules',
  // [#20113] The SDUI manifest the JSX gate is armed with, decided once per run
  // over the stack that gate judges. It JUDGES AN INPUT, which is why it is a
  // row here and no longer a `resolveSduiManifest` row in NOT_A_GATE: a
  // project `sdui.manifest.json` that exists but cannot be read, parsed or
  // carries no `components` map is refused (exit 1) when there is a
  // `kind:'html'` page to check. Not a registry rule: the manifest is a file
  // beside the config (#20166), not part of the stack a rule is handed.
  'resolveJsxGateManifest',
  // [#20331, #20393] The boot registrar's divergent view-container `name`
  // refusal (`viewContainerNameRefusal`, @objectstack/objectql), judged at
  // author time by the same function boot throws the answer of. Not a registry
  // rule: the WALK decides which `views:` entries boot registers and under
  // which package id — the top level under the manifest's id, or each
  // `packages[i].manifest` body under its own — which is the artifact's
  // package reading, not the one stack a rule is handed.
  //
  // ⭐ This row is the #20331 VALIDATE_ONLY_GATES entry CLOSED. That entry read
  // "`os build` still emits an artifact carrying such a container, which the
  // runtime refuses when it loads it", and it was right. `compile.ts` now makes
  // the same call (#20393), so the row moved here, where both doors are held to
  // it — deleted there rather than reworded, for the reason the
  // `runPerPackageAuthoringRules` row above gives.
  'findViewContainerNameRefusals',
  // A `views:` container that binds to no object: a warning, in the words the
  // boot loop logs when it drops the container's views. Not a registry rule:
  // the judge is the runtime's and the walk is the load path's, as in the row
  // above, whose module it shares. `os lint` makes the call too.
  'findUnboundViewContainers',
  // A field `picklist` that names no picklist the stack declares is refused
  // (an `info` notice when the declaring package depends on packages outside
  // the stack, whose picklists no command can read). Not a registry rule: the
  // verdict depends on WHICH package declares the field — that package's
  // declared dependencies decide refusal against notice — and the union run a
  // registry rule is handed is the flattened top level, which carries no
  // package provenance. The WALK is the load path's package reading, the same
  // class as the row above; both doors make the call, right after the parse.
  'judgePicklistReferences',
  // [#20367 ruling B] One authoring shape: a default export no stack producer
  // built (`defineStack` / `composeStacks`) is refused right after load, before
  // any other judgement — the `STACK_*` cross-field refusals run inside the
  // producer only. Not a registry rule and it cannot become one: it judges the
  // loaded MODULE's default export (the provenance mark `loadConfig` reads
  // before its named-export merge), which no rule is ever handed. `os lint` is
  // not an author-time door under the ruling and does not run it.
  'refuseUnbuiltStack',
  // [#25779] Seed files: each `seedFile(path)` a seed record names must name a
  // file under the config's directory, of a type its extension or the
  // reference tells. Not a registry rule: it reads the filesystem. `os build`
  // then writes the bytes it read into the artifact (`placeSeedFiles`, below).
  'collectSeedFiles',
  // The OpenAPI document a `provider: 'openapi'` connector names by
  // package-relative file must name a JSON object under the config's
  // directory. Not a registry rule: it reads the filesystem. `os build` then
  // writes the document it read into the entry's `providerConfig.spec`
  // (`placeConnectorSpecFiles`, below).
  'collectConnectorSpecFiles',
  // ADR-0141 D2, author side: every `manifest.dependencies` range of the
  // packages one install act delivers, judged by the install's own predicate
  // (`checkDeclaredDependencies`). Not a registry rule: an in-artifact range is
  // judged against a SIBLING package's `manifest.version`, so it is
  // cross-package by construction, and the per-package stack a rule is handed
  // sees one side only. Both doors refuse the same errors at the same step.
  'checkDependencyRanges',
  // Every `engines.platform` range an install could not read, told by the
  // install's own reader (`checkPlatformRelease`, @objectstack/metadata-core).
  // It reads the whole artifact: a composed stack carries one package's manifest
  // at the top too, and that range is said once. Both doors warn, neither refuses.
  'checkPlatformRanges',
  // [#48137] The platform release a package with upgrade scripts needs. It reads
  // the whole artifact, like the range check above, and both doors refuse a range
  // that leaves no such release. Only `os build` uses the raised ranges: it
  // writes the artifact that states them.
  'requireUpgradeScriptPlatform',
  // [#27259] Seed record VALUES, judged by the insert write's value verdict
  // (`validateInsertValues`, @objectstack/objectql) — the judge the seed load
  // runs. Not a registry rule: the verdict needs the runtime registry's field
  // map (a driverless `ObjectQL` holding the stack's objects and picklists),
  // and the walk reads every dataset where it sits, the package bodies
  // included, across the whole artifact.
  'judgeSeedRecordValues',
  // Seed RECORDS the seed load drops: one its object's own validation rule
  // refuses, judged by the write path's evaluator (`evaluateValidationRules`,
  // @objectstack/objectql) one rule at a time, and a keyed record with a blank
  // key field, in the seed loader's own sentence. Not a registry rule: the
  // verdict is the runtime's evaluator, which `@objectstack/lint` cannot import
  // (objectql depends on lint), so only a door that may import the runtime can
  // inject it; and the walk reads every dataset where it sits, the package
  // bodies included. Both doors refuse at the same point, after the seed values.
  'judgeSeedRowRefusals',
  // [ADR-0146 D2, #28410, #28643] The override write gate: an item bearing a
  // name a package in its dependency closure ships, or an `overrides`
  // declaration the gate does not admit, judged by the publish door's own
  // `judgeOverrideWrite`. Not a registry rule: the WALK decides which packages
  // of the artifact are in each package's closure and which of them ship the
  // same name, so it is cross-package by construction.
  //
  // ⭐ This row is the #28410 VALIDATE_ONLY_GATES entry CLOSED. That entry read
  // "os build is a fourth point it did not name", and it was right: the build
  // emitted an artifact the managed install and the publish doors refused
  // later. `compile.ts` now makes the same call (#28643), so the row moved
  // here — deleted there rather than reworded, for the reason the
  // `runPerPackageAuthoringRules` row above gives.
  'findOverrideDeclarationRefusals',
  // [ADR-0146 D10, #28564, #28727] The `__c` extension-field reservation: a
  // field spelled `__c` only in a base's paired `.custom` package, and every
  // `objectExtensions[].fields` key of a `.custom` pair suffixed, judged by
  // the save and install doors' own `judgeExtensionFieldSuffix`. Not a
  // registry rule: the WALK decides which package each field is declared in —
  // each `packages[]` entry under its own id, or the stack under
  // `manifest.id` — and the verdict turns on that package's id, which the
  // union stack a registry rule is handed does not carry.
  //
  // ⭐ This row is the #28564 VALIDATE_ONLY_GATES entry CLOSED. That entry read
  // "os build is a further point it did not name", and it was right: the
  // build emitted an artifact the marketplace install and the save and
  // publish doors refused later. `compile.ts` now makes the same call
  // (#28727), so the row moved here — deleted there rather than reworded, for
  // the reason the `runPerPackageAuthoringRules` row above gives.
  'findExtensionFieldSuffixRefusals',
  // [ADR-0146 D10] An extended object's whole arrangement is the paired
  // `.custom` package's: `fieldGroups` or `relatedLists` on an
  // `objectExtensions` entry of any other package, judged by the save and
  // install doors' own `judgeExtensionArrangement`. Not a registry rule, for
  // the reason the row above gives: the verdict turns on the id of the
  // package the extension is declared in, which the union stack a registry
  // rule is handed does not carry. Both doors make the call, beside the
  // `__c` reservation's.
  'findExtensionArrangementRefusals',
  // [ruling 7411414171 (B)] A validation rule a `.custom` package's extension
  // adds ends in `__c` and carries no rule name another package of the
  // artifact ships, judged by the save door's own
  // `judgePairValidationRuleNames`. Not a registry rule, for the reason the
  // two rows above give: the verdict turns on the declaring package's id.
  'findPairValidationRuleNameRefusals',
  // [#42788] An object extension that would stop people from signing up, judged
  // by the install door's own `judgeExtensionSignUp`. Not a registry rule: the
  // extended objects are the platform's identity objects, which no stack
  // carries, and a default is judged by the insert path's value rules
  // (`@objectstack/objectql`), which `@objectstack/lint` cannot import. Both
  // doors make the call, beside the other extension gates.
  'findExtensionSignUpRefusals',
  // [#29051] An undeclared cycle in a flow's top-level graph (ADR-0044),
  // judged by the automation engine's own registration judge
  // (`findUndeclaredFlowCycle`, `@objectstack/metadata-core`), which the
  // publish doors run too. Not a registry rule: `@objectstack/lint` does not
  // depend on metadata-core, so the rule table cannot reach the judge without
  // a new package edge, and a copy of the walk is what the ruling forbids. So
  // `os lint` does not give this verdict; validate and build do.
  'findFlowCycleRefusals',
  // [ADR-0150 D2, child N] A package of the artifact holding a name of the
  // twelve uncovered bucket 2/3 types another package of its namespace holds —
  // the package door's predicate and sentence (`@objectstack/objectql`). Not a
  // registry rule: cross-package by construction, and the verdict depends on
  // the order the boot installs the packages, which the per-package walk a
  // registry rule gets cannot see. Both doors make the call, right after the
  // parse.
  'findNamespaceNameRefusals',
  // [cloud ADR-0118 D5] An app (package) whose skills on the `ask` surface add
  // up to more than `PACKAGE_SKILL_TEXT_CAP` — the spec's cap, measure and
  // sentence, the ones the metadata save door refuses with. Not a registry
  // rule: the total is per APP, and the walk decides which skills make one app
  // (each `packages[]` body, and the stack's own top-level skills under its
  // `manifest.id`); the union run a registry rule is handed flattens every
  // package's skills into one stack and would sum different apps together.
  // Both doors make the call, right after the namespace name refusal.
  'findAppSkillTextCapRefusals',
  // [ADR-0150 D6, child K] A namespace of the artifact equal to one of its
  // object names, or an object short-named `custom` — the spec's predicate
  // (`findNamespaceObjectNameClashes`), which the install, publish and save
  // doors and `defineStack` ask too. Not a registry rule: cross-package by
  // construction (one body's namespace against another body's object), which
  // the per-package walk a registry rule gets cannot see. Both doors make the
  // call, right after the parse.
  'findNamespaceObjectNameRefusals',
  // [ADR-0150 D5, child G1] A namespace of the artifact spelling a literal
  // segment of the address grammar — the spec's judge
  // (`validateNamespaceNotAddressLiteral`), which the install door and
  // `defineStack` ask too. Not a registry rule: it judges every namespace the
  // artifact declares, each `packages[]` body's included, which the
  // per-package walk a registry rule gets sees one at a time without the
  // body's own id. Both doors make the call, right after the parse.
  'findNamespaceAddressLiteralRefusals',
  // [ADR-0087 D1, ruling record 7337736429] The boot's protocol handshake
  // (`assertProtocolCompat`, answered through `protocolIncompatibleAnswer`)
  // over the stack manifest's declared range: both doors exit 1 with
  // `OS_PROTOCOL_INCOMPATIBLE` where the boot refuses, at their step 1b',
  // ahead of every other judgement — and, in the build, ahead of every write.
  // Not a registry rule: it judges against the protocol of the runtime this
  // CLI boots, not anything in the stack a rule is handed.
  //
  // ⭐ This row is a VALIDATE_ONLY_GATES entry CLOSED. That entry read "`os
  // build` still emits such an artifact … and the boot then refuses it", and
  // it was right. `compile.ts` now makes the same call, so the row moved here
  // — deleted there rather than reworded, for the reason the
  // `runPerPackageAuthoringRules` row above gives. It sits beside the
  // `checkProtocolVersionGap` advisory, which reads the same range and still
  // never refuses.
  'findProtocolRangeRefusal',
  // A file under `src` named as metadata that no import of the config reaches.
  // Reports, never refuses. Not a registry rule: it reads the filesystem and
  // the bundler's list of loaded files, neither of which is in the stack.
  'findUnloadedMetadataFiles',
];

/**
 * Gates `os build` may legitimately run that `os validate` does not.
 *
 * Each entry is a deliberate assertion that the check CANNOT be made read-only
 * — it needs the emitted artifact, the bundler, or filesystem output. A gate
 * that merely *reads* the parsed stack does not belong here; wire it into
 * `validate.ts`, or better, register it in `@objectstack/lint`'s `authoring-rules.ts` so all
 * three authoring commands get it at once.
 */
const BUILD_ONLY_GATES: Readonly<Record<string, string>> = {
  buildAccessMatrix:
    '[ADR-0090 D6] The snapshot gate reads (and with --update-access-matrix WRITES) access-matrix.json ' +
    'next to the config. Rewriting a committed snapshot is not a read-only operation.',
  diffAccessMatrix: 'The comparison half of the same D6 snapshot gate.',
  buildRuntimeBundle: 'Emits the objectstack-runtime.{hash}.mjs sibling module. Artifact output by definition.',
};

/**
 * Gates `os validate` runs that `os build` does not — the SUPERSET direction of
 * this file's contract, which leaves `os validate` stricter than the build and
 * never weaker than it.
 *
 * ⭐ [#20331] Why this ledger exists. Before it, the closed roster had no honest
 * place for a gate wired into `validate.ts` alone: SHARED_NON_REGISTRY_GATES
 * asserts both commands call it, BUILD_ONLY_GATES is the opposite direction,
 * and a NOT_A_GATE row would be the false statement that ledger's header
 * warns about. Each entry here is a written claim that the BUILD lacks a gate
 * `os validate` has — a real gap in the build's direction, reported and not
 * closed — with the reason it was not wired there.
 *
 * ⛔ Pruned both ways by `every VALIDATE_ONLY_GATES entry is still
 * validate-only` below: a row whose gate `validate.ts` no longer calls is
 * stale, and a row whose gate `compile.ts` now calls too belongs in
 * SHARED_NON_REGISTRY_GATES instead.
 *
 * EMPTY is this ledger's steady state: every row is a gap the build carries.
 * Rows it has held moved to SHARED_NON_REGISTRY_GATES when `compile.ts`
 * gained the call: `findViewContainerNameRefusals` (#20331 → #20393),
 * `findOverrideDeclarationRefusals` (#28410 → #28643),
 * `findExtensionFieldSuffixRefusals` (#28564 → #28727) and
 * `findProtocolRangeRefusal` (ruling record 7337736429, validate first, then
 * the build). Of the rows it still holds, `findFieldPatchTargetRefusals`
 * (#28565) and `findRedeclaredOwnerFieldRefusals` (#30610) are gaps whose
 * cards did not name the build; `judgeRestrictionProfile` has no target for
 * the build to judge against, and `judgeSyncablePackages` and
 * `readDeclaredReleaseNotes` judge what the build leaves out of its artifact.
 */
const VALIDATE_ONLY_GATES: Readonly<Record<string, string>> = {
  findFieldPatchTargetRefusals:
    '[ADR-0146 D10, second rule] An object extension\'s `fieldPatches` naming a field or option value its ' +
    'in-stack target lacks, judged by the marketplace install door\'s own `fieldPatchTargetRefusals`. Wired ' +
    'where the rollout card asked for it (`os validate` and the install door); `os build` still emits such an ' +
    'artifact, which the install door then refuses — the build-side gap, reported rather than closed here.',
  findRedeclaredOwnerFieldRefusals:
    '[ADR-0146 D10, second rule] An `objectExtensions[].fields` entry re-declaring a field another package of the ' +
    'artifact declares, beyond the display-property whitelist, judged by the save and install doors\' own ' +
    '`judgeRedeclaredOwnerFields`. Wired at the three doors its card named (`os validate`, the publish doors, the ' +
    'install door); `os build` still emits such an artifact, which the install door then refuses — the same ' +
    'build-side gap as the row above, reported rather than closed here.',
  judgeRestrictionProfile:
    'Runs only under `os validate --target <profile>`: it judges the stack against ONE target environment\'s ' +
    'restriction profile (`RestrictionProfileSchema`). `os build` names no target — its artifact is the same ' +
    'whichever environment it is deployed to — so there is no profile for it to judge against, and refusing at ' +
    'build would refuse a stack another environment accepts.',
  judgeSyncablePackages:
    '[ADR-0171 D1, D3] The packages in `packages/` that declare `syncable: true`, checked as `os push` checks them. ' +
    'Such a package is stored in an environment by `os push` and is no part of the stack: no config imports it, ' +
    'and `os build` puts nothing of it into the artifact. So a build has none of it to judge, and refusing there ' +
    'would hold back an artifact for files that are not in it.',
  readDeclaredReleaseNotes:
    'The release notes file that `releaseNotesPath` in `objectstack.manifest.json` names, judged as ' +
    '`os package publish` judges it before it sends anything. The text belongs to a published VERSION, not to the ' +
    'artifact: `os build` puts nothing of it into what it writes, so a build has none of it to judge.',
};

/**
 * Everything else the two commands call, and the reason each one is NOT an
 * artifact-level gate. Keyed by reason so the classification is readable as a
 * set of claims rather than a wall of names.
 *
 * ⭐ [#18491] This ledger is the price of a CLOSED roster, and it is the point.
 * The scan below extracts every bare-identifier call site in `compile.ts` and
 * `validate.ts` — it keys on nothing but "this source calls it" — so the only
 * way a gate can stay out of the two gate rosters above is for a human to write
 * it down HERE, in a diff, next to a sentence saying it does not judge
 * anything. Before #18491 the scan matched `lintFoo(`/`validateFoo(` and saw
 * exactly TWO names in each command (`lintUnknownStackKeys`,
 * `lintUnknownAuthoringKeys`) out of the 47 and 39 bare-identifier call sites
 * those two commands have — measured on objectstack-ai/objectstack at
 * 62d830e54, the tree this landed against. An entire gate could be added to one
 * command and this file had no way to notice.
 *
 * ⛔ Do not answer a red from the classification test by dropping a name in the
 * nearest bucket. The buckets are assertions; a gate filed under
 * "presentation" is a false statement that a reviewer can read in the diff,
 * which is exactly the visibility this ledger buys.
 */
const NOT_A_GATE: Readonly<Record<string, readonly string[]>> = {
  'The authoring-rule registry and the stack it judges — held by packages/cli/src/commands/authoring-rule-wiring.test.ts and by the union-fold assertions above, not by this roster':
    [
      'runAuthoringRules',
      'authoringRulesFor',
      'splitBySeverity',
      'authoringRuleUnionStack',
      'normalizeStackInput',
      'loadConfig',
      'tryLoadTemplateManifest',
      'ObjectStackDefinitionSchema',
    ],
  // [#18677] Was "Input to the compile-only per-package rule walk — a real
  // parity gap, reported not closed", carrying `artifactPackages` and
  // `packageBodyAsStack`. That gap is CLOSED: the walk is
  // `runPerPackageAuthoringRules` in SHARED_NON_REGISTRY_GATES above, run by
  // both doors. `packageBodyAsStack` left this file with the loop — it is read
  // inside the shared pass now, by neither command directly — and
  // `artifactPackages` stays, on its own reason, because it is no longer input
  // to a gap: both commands read it to COUNT the packages for the step line.
  // [#22189] Both commands also hand its entries to the capability preflight,
  // which names the package a finding came from; that preflight is the gate.
  'Reads the artifact\'s `packages[]` for a count both commands print and as the package list the capability preflight names; the passes that judge them are gates above':
    ['artifactPackages'],
  // [#20158] Builds the engine judge BOTH commands hand the registry
  // (`AuthoringRuleContext.judgeFilter`): an INPUT to `runAuthoringRules` /
  // `runPerPackageAuthoringRules`, the way the SDUI manifest is. It refuses
  // nothing itself — the verdict is the rule's, over the engine's admission.
  // What it answers, at both doors, is held by
  // `test/rls-policy-authoring-admission.test.ts`.
  'The engine judge handed to the authoring-rule registry as an input — the rule that reads it is the gate':
    ['stackFilterJudge'],
  // [#45489] The same kind of input, for the roll-ups the engine does not
  // compute (`AuthoringRuleContext.summaryReadRefusal`). Held at both doors by
  // `test/summary-unreturned-column-doors.test.ts`.
  'The engine\'s roll-up judge handed to the authoring-rule registry as an input — the rule that reads it is the gate':
    ['engineSummaryReadRefusal'],
  // The seed record walk's inputs and its count. `evaluateValidationRules` is
  // handed to `judgeSeedRowRefusals` (SHARED_NON_REGISTRY_GATES above) as the
  // judge, and `resolveTenantFieldName` as the tenancy predicate the seed
  // loader stamps an object's organization column by; neither command calls
  // either. `datasetsOf` lists the datasets the walk reads, where each sits;
  // `seedRowPairsNotJudged` totals the pairs the walk left to the load, for a
  // dim note that refuses nothing.
  'The seed record walk\'s injected evaluator and tenancy predicate, its dataset list and its not-judged count — the walk that reads them is the gate':
    ['evaluateValidationRules', 'resolveTenantFieldName', 'datasetsOf', 'seedRowPairsNotJudged'],
  // `os validate --target` only (`utils/restriction-profile.ts`): the first
  // reads and parses the target's restriction profile — the input
  // `judgeRestrictionProfile` (VALIDATE_ONLY_GATES above) judges against — and
  // refuses an unreadable or invalid PROFILE, never the stack; the second warns
  // when the local spec / skills version is not the target's, and refuses
  // nothing.
  'The target\'s restriction profile, read as the input of the `--target` gate, and its version drift warning — refuses no metadata':
    ['loadRestrictionProfile', 'restrictionProfileVersionDrift'],
  // [#20583] The catch-all's fold: it reads the ADR-0087 conversion record a
  // stack PRODUCER stamped on the refusal it threw at load — the refusing half
  // of step 1b's `loaded.stackConversions`, which is a property read and so
  // never reached this scan. It raises no finding and refuses nothing: the
  // refusal was already thrown, the conversions were already applied by the
  // producer, and the exit is 1 whether it answers the record or `[]`. Both
  // commands call it (and `lint.ts`), so no parity gap sits behind it either.
  'Carries the conversion record a stack producer stamped on the refusal it threw — the producer judged; this reads, and refuses nothing':
    ['stackConversionsOf'],
  // [#18431] Artifact ASSEMBLY, and deliberately not a `BUILD_ONLY_GATES` row.
  // That ledger's entries are gates that cannot run read-only (they rewrite a
  // committed snapshot, or emit a sibling module); filing this one there would
  // assert it judges something, and it judges nothing. It takes the docs
  // `collectAndLintDocs` already collected AND ALREADY LINTED — a name in
  // SHARED_NON_REGISTRY_GATES above, run by all three doors — and places them
  // on the body of the package that owns them (ADR-0130 D4). It refuses
  // nothing, reports nothing, and returns its own argument when it has nothing
  // to place. ⛔ Nor is there a parity gap behind it: `os validate` emits no
  // artifact, so there is no `packages[]` for it to place them in, and every
  // issue the placement could ever raise was raised by the gate above it.
  //
  // [#22190] The row names `placeCollectedDocs`, the one call that now makes
  // every docs placement `os build` performs: the per-package sets through
  // `attachPackageDocs`, and the stack's own flat `src/docs/` onto the body of
  // the package that owns the artifact's manifest when there is one. Same
  // classification, for the same reasons — it raises nothing, and it hands
  // back the `docs` array and `packages` value it was given when it has
  // nothing to move.
  // [#25779] `placeSeedFiles` writes the seed file bytes `collectSeedFiles` —
  // a gate in SHARED_NON_REGISTRY_GATES above — already read and judged into
  // their datasets' `files` maps. It refuses nothing and reports nothing; with
  // no artifact, `os validate` has nowhere to put them.
  // `placeConnectorSpecFiles` writes the OpenAPI documents
  // `collectConnectorSpecFiles` — a gate in SHARED_NON_REGISTRY_GATES above —
  // already read and judged into their entries' `providerConfig.spec`. Same
  // classification, for the same reasons.
  'Artifact assembly — puts already-collected, already-linted content into the bundle `os build` writes; judges nothing':
    ['placeCollectedDocs', 'placeSeedFiles', 'placeConnectorSpecFiles'],
  // `os build`'s local-customization notice (`utils/local-customizations.ts`):
  // it reads the local dev DATABASE and says which stored packages the
  // artifact leaves behind (Studio customizations in `<base>.custom` and
  // packages built in Studio alike), reading the stack only for the ids of
  // the packages the artifact carries, which it leaves out.
  // It refuses nothing and the exit status never depends on it, so it is no
  // gate in either direction; `os validate` writes no artifact to leave
  // anything behind.
  'An advisory about the local dev database, not the stack — says what the artifact leaves behind; judges no metadata and refuses nothing':
    ['readLocalCustomizations', 'localCustomizationNotice'],
  // [#47976] `os build`'s size notice (`utils/package-body-size.ts`): it weighs
  // the bodies `os package install` and `os package publish` would send of the
  // artifact just written. It refuses nothing and the exit status never depends
  // on it; `os validate` writes no artifact to weigh.
  'An advisory about the size of the artifact written — says when a server may refuse it; judges no metadata and refuses nothing':
    ['builtSizeNotices'],
  // `os build`'s next-step line (`utils/next-steps.ts`): a constant string
  // printed after a successful build, naming `os deploy`. It reads nothing and
  // refuses nothing; `os validate` writes no artifact, so it has no next step
  // to name.
  'The next step after a successful build — a fixed line naming the command that follows; reads and judges nothing':
    ['BUILD_NEXT_STEP'],
  'Presentation — renders, formats or serialises a verdict something else reached; judges nothing':
    [
      'printHeader',
      'printKV',
      'printInfo',
      'printStep',
      'printSuccess',
      'printError',
      'printWarning',
      'printBulletList',
      'printAuthoringAdvisories',
      // [#20113] Renders the parse-level notice `resolveJsxGateManifest` (a
      // gate above) already produced; the same record rides `--json` whether
      // this runs or not.
      'printJsxGateNotices',
      // Renders the `info` notices `judgePicklistReferences` (a gate above)
      // already produced; the same records ride `--json` whether this runs or
      // not.
      'printPicklistReferenceNotices',
      // The text face's heading over the refusals `judgePicklistReferences`
      // (a gate above) already produced; `--json` carries the same refusals
      // without it.
      'picklistRefusalHeading',
      // [#18780] `compile.ts`' local once-guard around the line above it. It
      // decides WHEN that printer is called — after the per-package pass has
      // appended its survivors, so the closing `N author-time warning(s) — see
      // above` stands over the list it counts — and nothing else. It reads no
      // stack, reaches no verdict and can refuse nothing: every finding it
      // renders was already produced by `runAuthoringRules` and
      // `runPerPackageAuthoringRules`, both classified as gates above, and the
      // identical list rides `--json` on every face whether this helper runs
      // or not. ⛔ NOT a BUILD_ONLY_GATES row: there is nothing here for
      // `validate.ts` to wire by hand, because that command already renders
      // its advisory list once, at the end, and has no "see above" sentence to
      // keep honest.
      'printAdvisoriesOnce',
      'printAuthoringRuleErrors',
      // [#22161] The `fix:` and `rule:` lines (with the `os explain` pointer)
      // under a registry finding the rules already produced — the same helper
      // `printAuthoringAdvisories` and `printAuthoringRuleErrors` render with;
      // `validate.ts` calls it for its own `⚠` advisory lines.
      'authoringFindingDetailLines',
      'printDocIssueErrors',
      'printMetadataStats',
      'collectMetadataStats',
      'formatConversionNotice',
      'formatZodErrors',
      'formatPermissionSetNameCollisions',
      'formatDependencyRangeDiagnostic',
      'formatReleaseNotesDiagnostic',
      'formatPlatformRangeDiagnostic',
      'formatUnknownAuthoringKey',
      'JSON_FULL_LIST_REMEDY',
      'renderCapabilityMessage',
      'namedExportRejectionHints',
      'errorCodeFields',
      'emitJson',
    ],
  'Control flow, cleanup and local helpers — no diagnostic of its own': [
    'createTimer',
    'isExitSignal',
    'isReportedError',
    'cleanupOldRuntimeBundles',
    'warningsSoFar',
    // A type guard `compile.ts` hands to `.filter` to pick the refusal rows out
    // of `lowerCallables`' own `bodylessCallables` (a gate above) for the
    // build's warning count. It reads no stack and refuses nothing: every row
    // it selects is one `lowerCallables` produced.
    'isExtractionRefusal',
    // [#23858] Makes the `--output` directory `os build` writes the artifact
    // into — the bounded stand-in for the `fs.mkdirSync(…, { recursive: true })`
    // that stood there (`fs` is classified below). It reads no stack and
    // judges nothing; what it can refuse is a path the operating system
    // refuses, with that system's own code.
    'makeDirectorySync',
    // [#44650] Writes the source maps of the bundled handlers beside the
    // artifact (`dist/body-maps/`), after the artifact is written. It takes
    // the maps the bundling already made, reads no stack and refuses nothing;
    // `os validate` writes no artifact to put them beside.
    'writeBodyMaps',
  ],
  // [commit 8b4890343] Reads a fact about the TOOLCHAIN, not about the input. The
  // ADR-0087 D4 `release` section is computed at publish time from the two
  // tarballs and shipped inside the installed `@objectstack/spec`; this reader
  // opens that file and counts its entries. It takes nothing from the stack, so
  // its answer is the same for every stack on the machine — it can reach no
  // verdict, raise no finding and refuse nothing, and `os validate` exits
  // identically whether it returns a delta or `null`.
  //
  // ⛔ NOT the `checkProtocolVersionGap` row in SHARED_NON_REGISTRY_GATES
  // above, which this sits next to in `validate.ts` and is easy to mistake for
  // a sibling. That one JUDGES THE INPUT — it reads `engines.protocol` off the
  // stack manifest and reports when the installed platform falls outside the
  // range the author declared — which is why it is a gate, why it must be wired
  // into both commands, and why parity applies to it. Nothing here reads the
  // stack at all. If this ever grows a comparison against something the author
  // wrote, it becomes a gate that day and moves up to
  // SHARED_NON_REGISTRY_GATES, wired into `compile.ts` too.
  // [ADR-0159 D7-b] The text line of one override-gate refusal both commands
  // print (D7-b's remedy for a `form` override whose base ships no form); the
  // gate is `findOverrideDeclarationRefusals` above.
  'Formats a refusal row the override gate already returned — judges no input': ['overrideRefusalLine'],
  'Reports a property of the installed platform, derived from no part of the stack — judges no input': [
    'readSpecReleaseChanges',
  ],
  // [#47133] Asked for one thing: whether the project has a config at all. A
  // project that is only syncable packages has none, and `validate.ts` ends
  // there. `loadConfig` above reads the file, and says when it is missing.
  'Finds the path of the config — reads no stack and refuses nothing': ['findConfigPath'],
  'Not ours — a Node builtin, a global, an oclif base or a third-party namespace': [
    'dirname',
    'resolve',
    'String',
    'Set',
    'path',
    'fs',
    'chalk',
    'ZodError',
    'Args',
    'Command',
    'Flags',
  ],
};

/** Every name in {@link NOT_A_GATE}, flattened. */
const NOT_A_GATE_NAMES: ReadonlySet<string> = new Set(Object.values(NOT_A_GATE).flat());

/**
 * The two doors this file holds equal. `lint.ts` is the third authoring command
 * and is held to the registry by the checks further down; it emits no artifact,
 * so it is not part of THIS file's parity question — which is the one its
 * header states, `os validate` as the read-only superset of `os build`.
 *
 * ⚠️ [#18778] That clause used to read "and runs no artifact-level gate", and
 * it was FALSE on the tree when it was written: `lint.ts` has called
 * `collectAndLintDocs` — a name in {@link SHARED_NON_REGISTRY_GATES} above —
 * since long before it, and since #18778 it calls
 * `runPerPackageAuthoringRules` as well. The sentence is corrected rather than
 * deleted because it is the one statement in this repository that could be read
 * as "`os lint` is exempt from the artifact-level gates", and #18778's dispatch
 * had to settle exactly that question before wiring the third door. What
 * excludes `lint.ts` from PARITY_COMMANDS is the ARTIFACT, not the gates.
 *
 * ⛔ Do NOT answer that by adding `lint.ts` here. The rosters below are keyed to
 * the two commands' call sites and the ledgers classify exactly those; widening
 * the constant would re-open every classification against a third file in the
 * same stroke, which is a card, not a line. `AUTHORING_COMMANDS` is the list
 * that means all three, and the checks that belong to all three already use it.
 */
const PARITY_COMMANDS: readonly string[] = ['compile.ts', 'validate.ts'];

/** Every name any ledger in this file accounts for. */
const CLASSIFIED: ReadonlySet<string> = new Set([
  ...SHARED_NON_REGISTRY_GATES,
  ...Object.keys(BUILD_ONLY_GATES),
  ...Object.keys(VALIDATE_ONLY_GATES),
  ...NOT_A_GATE_NAMES,
]);

const sourceOf = (file: string) => readFileSync(join(COMMANDS_DIR, file), 'utf8');

const UTILS_DIR = join(__dirname, '..', 'src', 'utils');

/**
 * The three authoring commands, as one list. Named once so a rule below cannot
 * quietly cover a subset of the class it describes — the failure commit 9fd45a952 closed, which the
 * sink guard at the bottom of this file records.
 */
const AUTHORING_COMMANDS: readonly string[] = ['compile.ts', 'validate.ts', 'lint.ts'];

/**
 * The prose fingerprint of the ADR-0087 D2 conversion notice — the part of the
 * sentence that is neither interpolation nor punctuation, so it survives a
 * rename of the loop variable and does NOT survive a reword. Matching on this
 * rather than the whole template is deliberate: a divergence that only reworded
 * the tail would still be caught by the formatter-call assertion, and a
 * whole-template match would go vacuously green the day someone reflowed a
 * line.
 */
const NOTICE_PROSE = 'converted at load; conversion';

/**
 * The source with every comment body and every string/template body blanked to
 * spaces, character offsets and line breaks preserved.
 *
 * ⭐ [#18491] This is what lets the scan below mean "this command CALLS it"
 * instead of "these characters appear somewhere in the file". Both halves were
 * live holes: {@link calls} matched raw text, so a prose line writing
 * `preflightRequiredCapabilities(...)` would have satisfied the roster
 * assertion for a command that had stopped calling it, and every name named in
 * a docblock counted as a call site.
 *
 * ⛔ Deliberately NOT used by the inline-notice assertion at the bottom of this
 * file. An inline copy of the conversion sentence IS a string literal, so the
 * check that no command spells it out must read the RAW source — blanking
 * strings there would make that assertion pass on exactly the file it exists to
 * reject. `sourceOf` stays, and which of the two a reader wants is a real
 * choice, not an oversight.
 *
 * ⚠️ Bound: a regex literal containing `//` or a quote would derail the scan.
 * Neither command contains a regex literal today, and the failure direction is
 * loud rather than silent — a derailed scan blanks call sites, which strands
 * ledger entries and reds `no ledger entry is stale` below.
 *
 * Memoized by source text, so each command is masked once per run however many
 * cases read it. The scan is pure, so a source that changed is a new key.
 */
const MASKED = new Map<string, string>();

function codeOnly(src: string): string {
  const hit = MASKED.get(src);
  if (hit !== undefined) return hit;
  const masked = maskSource(src);
  MASKED.set(src, masked);
  return masked;
}

function maskSource(src: string): string {
  const out = src.split('');
  const N = src.length;
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to && k < N; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < N) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      const j = src.indexOf('\n', i);
      blank(i, j === -1 ? N : j);
      i = j === -1 ? N : j;
    } else if (c === '/' && d === '*') {
      const j = src.indexOf('*/', i + 2);
      blank(i, j === -1 ? N : j + 2);
      i = j === -1 ? N : j + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < N) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === c) break;
        j++;
      }
      blank(i + 1, j);
      i = Math.min(j + 1, N);
    } else {
      i++;
    }
  }
  return out.join('');
}

/** Keywords that take a parenthesis and are not calls of anything. */
const NOT_CALLABLE: ReadonlySet<string> = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'await', 'function',
  'new', 'do', 'else', 'yield', 'void', 'delete', 'in', 'of', 'import', 'super',
  'constructor', 'as', 'async',
]);

/**
 * Every bare-identifier call site in a command's source: `foo(` wherever `foo`
 * is not a property access, not the tail of a longer identifier, not a keyword
 * and not a declaration.
 *
 * ⭐ [#18491] THE DIRECTION OF THIS FILE IS INVERTED HERE. The old extractor
 * asked "which call sites LOOK like gates" — a regex for the two prefixes
 * `lint` and `validate` followed by a capital — and answered with 2 of the 47
 * call sites `compile.ts` has (objectstack-ai/objectstack at 62d830e54).
 * Everything else was
 * invisible, so the roster was advisory: a gate could be wired into one command
 * only and nothing in this file could tell. Two families were invisible on the
 * tree at once (`findNavGroupDiagnostics`, `checkProtocolVersionGap`), which is
 * why widening the pattern was the wrong fix: it would have moved the blind
 * spot to whatever the repo names a gate next.
 *
 * This asks the opposite question — "what does this command call" — and hands
 * the answer to the ledgers, which must account for ALL of it. A naming choice
 * cannot defeat it because it reads no names.
 *
 * ⚠️ What it still cannot see, stated so it is a known bound and not a
 * surprise. Each is asserted absent by `the command sources use no call shape
 * this scan cannot read` below, so none of them is silent:
 *   - a gate reached through a namespace import (`import * as g` → `g.run()`)
 *     or a dynamic `await import(...)` / `require(...)`;
 *   - a gate never CALLED here but handed on as a value (`list.map(gate)`).
 *     Asserted absent by requiring every value import to be either called or
 *     declared in a ledger.
 *
 * ⚠️ Cost, which is linear and must stay so. The three tests below read only
 * the text just before a match: the whitespace run in front of it, plus at
 * most nine characters before that run (the `\b` before `function`, or the
 * `..` before a `.`). `before` is therefore cut there rather than at the start
 * of the file, so each match reads a few characters, not the whole file up to
 * it, and the answer is the same. Slicing from 0 made one scan of `compile.ts`
 * cost about 20 ms (549 matches each re-reading up to 88 KB), while the masker
 * costs about 3 ms. The "no call shape" case scanned once per value import, so
 * it timed out at vitest's 5 s default on a loaded Test Core runner. Results
 * are memoized by source text for the same reason as {@link codeOnly}.
 */
const CALL_SITES = new Map<string, ReadonlySet<string>>();

function callSitesOf(src: string): ReadonlySet<string> {
  const hit = CALL_SITES.get(src);
  if (hit !== undefined) return hit;
  const code = codeOnly(src);
  const found = new Set<string>();
  const re = /([A-Za-z_$][\w$]*)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    // Start of the whitespace run in front of the match. A blanked comment or
    // string is part of that run, so it can be long: walk it, never assume it.
    let ws = m.index;
    while (ws > 0 && /\s/.test(code[ws - 1])) ws--;
    const before = code.slice(Math.max(0, ws - 9), m.index);
    // Tail of a longer identifier, or a property access. `...spread(` is a
    // call of `spread`, so the dot test must not fire on the third dot.
    if (/[\w$]$/.test(before)) continue;
    if (/(?<!\.\.)\.\s*$/.test(before)) continue;
    // `function foo(` / `async foo(` declare; they do not call.
    if (/\b(?:function|async)\s+$/.test(before)) continue;
    if (NOT_CALLABLE.has(m[1])) continue;
    found.add(m[1]);
  }
  CALL_SITES.set(src, found);
  return found;
}

const callSitesIn = (file: string): ReadonlySet<string> => callSitesOf(sourceOf(file));

/** Is `name` invoked anywhere in this command's source? */
const calls = (file: string, name: string) => callSitesIn(file).has(name);

/**
 * Every value symbol a command's static imports bind, with `import type` and
 * inline `type` specifiers dropped.
 *
 * ⛔ A parse that quietly skipped an import statement would remove names from
 * the classification demand — a silent hole of exactly the kind this file is
 * about — so {@link importStatementCount} is asserted equal to the number of
 * statements actually consumed.
 */
/** How many import statements {@link valueImportsOf} actually consumed. */
const importsConsumed = new Map<string, number>();

function valueImportsOf(src: string): Set<string> {
  const names = new Set<string>();
  const re = /import\s+(type\s+)?([\s\S]*?)\s+from\s+['"][^'"]+['"];/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = re.exec(src)) !== null) {
    consumed++;
    if (m[1]) continue;
    const clause = m[2];
    const braced = /\{([\s\S]*)\}/.exec(clause);
    for (const raw of braced ? braced[1].split(',') : []) {
      const t = raw.trim();
      if (!t || /^type\s/.test(t)) continue;
      const local = t.split(/\s+as\s+/).pop()?.trim();
      if (local) names.add(local);
    }
    const dflt = clause.replace(/\{[\s\S]*\}/, '').replace(/,/g, ' ').trim();
    if (dflt) names.add(dflt);
  }
  importsConsumed.set(src, consumed);
  return names;
}

/** How many import statements the source has, counted independently. */
const importStatementCount = (src: string): number =>
  (codeOnly(src).match(/^import\s/gm) ?? []).length;

/**
 * The names `os build` calls and `os validate` does not, once the two written
 * excuses are taken out: a declared build-only gate, and a declared non-gate.
 *
 * ⭐ Pure over source TEXT, not over file names, so the negative controls can
 * hand it fabricated commands. A guard that can only be run against the real
 * tree can only ever be observed passing.
 */
function parityGapBetween(
  compileSrc: string,
  validateSrc: string,
  notGates: ReadonlySet<string>,
): string[] {
  const inValidate = callSitesOf(validateSrc);
  return [...callSitesOf(compileSrc)]
    .filter((name) => !inValidate.has(name))
    .filter((name) => !(name in BUILD_ONLY_GATES))
    .filter((name) => !notGates.has(name))
    .sort();
}

/**
 * The `runAuthoringRules(...)` call in one command's source, from the call
 * through to its closing brace — the object literal whose `normalized` and
 * `parsed` members ARE the stack the rule table judges.
 */
function ruleTableCall(src: string): string {
  const at = src.indexOf('runAuthoringRules(');
  return at === -1 ? '' : src.slice(at, src.indexOf('})', at));
}

const ruleTableCallIn = (file: string): string => ruleTableCall(sourceOf(file));

/** A literal call of the ONE fold. */
const FOLD_CALL = /\bauthoringRuleUnionStack\s*\(/;

/**
 * The expression one tier is handed, as source text: from `tier:` to the
 * object literal's own separating comma, tracking bracket depth so a call's own
 * arguments cannot terminate it.
 */
function tierExpression(call: string, tier: string): string | null {
  const at = new RegExp(String.raw`\b${tier}\s*:\s*`).exec(call);
  if (!at) return null;
  const from = at.index + at[0].length;
  let depth = 0;
  for (let i = from; i < call.length; i++) {
    const c = call[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) return call.slice(from, i).trim();
  }
  return call.slice(from).trim();
}

/** The right-hand side of `const NAME = …;` / `const { …, NAME, … } = …;`. */
function constBindingOf(name: string, src: string): string | null {
  const decl = new RegExp(
    String.raw`^[ \t]*const\s+(?:${name}\b[^=\n]*|\{[^}\n]*\b${name}\b[^}\n]*\})\s*=\s*`,
    'm',
  ).exec(src);
  if (!decl) return null;
  const from = decl.index + decl[0].length;
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ';' && depth === 0) return src.slice(from, i);
  }
  return null;
}

/** Every identifier token in an expression, in source order. */
const identifiersIn = (expr: string): string[] => expr.match(/[A-Za-z_$][\w$]*/g) ?? [];

/**
 * Does the value handed to `tier` come from the ONE fold?
 *
 * ⭐ [#17528] Two spellings are legal, and they are the same act. `compile.ts`
 * and `validate.ts` fold AT the call (`parsed: authoringRuleUnionStack(…)`);
 * `lint.ts` folds ONCE at `lintConfig`'s entry, because its own hand-written
 * checks read that stack too, and hands the tiers the hoisted binding. A guard
 * that only matched the first spelling would force the second door to write a
 * cosmetic re-fold whose sole purpose is to satisfy a regex — and, worse, would
 * be satisfied BY that cosmetic call whatever the surrounding code did.
 *
 * So the identifier is RESOLVED instead of pattern-matched: follow `const`
 * bindings in this same source, at most {@link MAX_BINDING_HOPS} deep, and
 * answer true only when some hop is a literal `authoringRuleUnionStack(` call.
 *
 * ⛔ This is NOT a relaxation to "any identifier". An identifier that resolves
 * to nothing, or whose chain never reaches the fold, still fails — including
 * the two shapes this guard exists for, `normalized: config` and
 * `normalized: normalizeStackInput(config)`, and including a source where the
 * fold is called but not on the value handed over. Those three are asserted
 * directly, against fabricated sources, in the negative-control test below: a
 * guard that cannot fail is not a guard.
 *
 * ⚠️ Two BOUNDS, stated so the next reader knows which parts are proof and
 * which are approximation — neither is a hole today, and both are places a
 * future shape could outgrow this resolver rather than quietly defeat it:
 *
 *   - it follows EVERY identifier in the expression, so a composed expression
 *     (`merge(a, b)`) passes as soon as any identifier it names reaches the
 *     fold, even when the value handed over is the other one. Strictly narrower
 *     than the `foldedElsewhere` case rejected below — there the fold-bearing
 *     binding is not referenced at all — but it is source-level reachability,
 *     not dataflow.
 *   - {@link constBindingOf} takes the FIRST `const NAME =` in the file, so a
 *     shadowed or re-declared binding resolves to the wrong one. Today each
 *     command declares each of these names once.
 */
const MAX_BINDING_HOPS = 4;

function handsFoldedStack(src: string, tier: string): boolean {
  const expr = tierExpression(ruleTableCall(src), tier);
  if (expr === null) return false;

  const reaches = (text: string, seen: Set<string>, hops: number): boolean => {
    if (FOLD_CALL.test(text)) return true;
    if (hops >= MAX_BINDING_HOPS) return false;
    for (const id of identifiersIn(text)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const rhs = constBindingOf(id, src);
      if (rhs !== null && reaches(rhs, seen, hops + 1)) return true;
    }
    return false;
  };

  return reaches(expr, new Set(), 0);
}

describe('os validate is the read-only superset of os build (#3782, #4409)', () => {
  it('both commands run the shared authoring-rule registry', () => {
    for (const file of ['compile.ts', 'validate.ts']) {
      expect(calls(file, 'runAuthoringRules'), `${file} must run the authoring-rule registry`).toBe(true);
    }
  });

  /**
   * The same drift one layer EARLIER than every check in this file: not "does
   * this command run the table" but "what stack does it hand the table".
   *
   * ⭐ [#17069] A project whose definitions live only in `packages[]` — the
   * ADR-0130 D4 / option-B shape — carries no collections at the top level.
   * `compile.ts` folds them back in with `authoringRuleUnionStack` before it
   * runs the table; `validate.ts` and `lint.ts` did not, so each ran all 44
   * rules over an EMPTY stack and reported a clean bill of health for a project
   * it had read nothing of, at exit 0. That is the #4409 weakest-gate class
   * arriving through the INPUT rather than the rule set — and in its worst
   * direction, because `os validate` is the check an author runs before
   * shipping.
   *
   * Source-level for the same reason as the gate check above: it fails when a
   * door drops the fold, which is the moment it is cheap to fix. The
   * behavioural half — the card's own repro through the three real binaries —
   * is `test/union-fold-command-parity.test.ts`.
   */
  it('all three authoring commands hand the rule table the union-folded stack', () => {
    // Positive control FIRST: the helper must still exist and still be the ONE
    // fold. Without it, deleting `authoringRuleUnionStack` outright would
    // satisfy nothing below — but renaming it would make every assertion here
    // fail for the wrong reason, and this line says which.
    const helper = readFileSync(join(UTILS_DIR, 'stack-collections.ts'), 'utf8');
    expect(
      /export function authoringRuleUnionStack\b/.test(helper),
      'src/utils/stack-collections.ts must export authoringRuleUnionStack — if it moved, move this ' +
        'guard with it. ⛔ Do not answer a red here by writing a second fold.',
    ).toBe(true);

    for (const file of AUTHORING_COMMANDS) {
      const call = ruleTableCallIn(file);
      expect(call, `${file} must call runAuthoringRules`).not.toBe('');
      for (const tier of ['normalized', 'parsed']) {
        expect(
          handsFoldedStack(sourceOf(file), tier),
          `${file} hands the authoring-rule table a '${tier}' stack that has NOT been through ` +
            `authoringRuleUnionStack(). On an ADR-0130 D4 / option-B project — every definition in ` +
            `packages[], none at the top level — that input is an EMPTY stack, so every rule in the ` +
            `table reports nothing and this command certifies an unread project as clean at exit 0. ` +
            `Fold it, at the call as compile.ts does or once at the reader's entry as lint.ts does — ` +
            `either way the value handed over must resolve to authoringRuleUnionStack(). ⛔ Do not ` +
            `reimplement the fold here — import the one in src/utils/stack-collections.ts.`,
        ).toBe(true);
      }
    }
  });

  /**
   * The negative controls for the resolver above, on the same pass — because a
   * guard that cannot fail is not a guard, and this one became a resolver
   * rather than a literal match in #17528.
   *
   * Fabricated sources, not the real commands: the point is to exhibit inputs
   * the predicate must REJECT, and the tree is (correctly) expected to contain
   * none of them.
   */
  it('the union-fold guard still rejects a tier that does not reach the fold', () => {
    const withCall = (decls: string, normalized: string, parsed: string) =>
      `${decls}\n  for (const f of runAuthoringRules('x', {\n` +
      `    normalized: ${normalized},\n    parsed: ${parsed},\n    sduiManifest: m,\n  })) {}\n`;

    // ⛔ The pre-#17069 defect itself: the caller's own stack, handed straight on.
    const rawConfig = withCall('  const config = load();', 'config', 'config');
    expect(handsFoldedStack(rawConfig, 'normalized')).toBe(false);
    expect(handsFoldedStack(rawConfig, 'parsed')).toBe(false);

    // A bound identifier whose chain never reaches the fold.
    const normalizedOnly = withCall(
      '  const normalized = normalizeStackInput(config);',
      'normalized',
      'normalized',
    );
    expect(handsFoldedStack(normalizedOnly, 'normalized')).toBe(false);

    // ⭐ The sharpest one: the fold IS called in this source, on something else.
    // Resolution follows the value handed over, never the file's vocabulary.
    const foldedElsewhere = withCall(
      '  const unused = authoringRuleUnionStack(config);\n  const normalized = normalizeStackInput(config);',
      'normalized',
      'normalized',
    );
    expect(handsFoldedStack(foldedElsewhere, 'normalized')).toBe(false);

    // A chain longer than the hop budget is rejected too — the budget is a
    // bound on the resolver, not a hole in it.
    const tooDeep = withCall(
      '  const a = authoringRuleUnionStack(config);\n  const b = f(a);\n  const c = f(b);\n' +
        '  const d = f(c);\n  const e = f(d);\n  const g = f(e);',
      'g',
      'g',
    );
    expect(handsFoldedStack(tooDeep, 'normalized')).toBe(false);

    // ── And the three shapes it must ACCEPT, so the rejections above are not
    //    a predicate that says no to everything.
    expect(
      handsFoldedStack(withCall('', 'authoringRuleUnionStack(normalized)', 'authoringRuleUnionStack(lowered)'), 'parsed'),
      'the fold-at-the-call spelling (compile.ts / validate.ts) must pass',
    ).toBe(true);
    const hoisted = withCall(
      '  const stack = authoringRuleUnionStack(config);\n' +
        '  const { lowered, loweredHookRefs } = lowerCallables(stack);',
      'stack',
      'lowered',
    );
    expect(handsFoldedStack(hoisted, 'normalized'), 'a hoisted binding must pass').toBe(true);
    expect(
      handsFoldedStack(hoisted, 'parsed'),
      'a hoisted binding read through one intermediate call must pass — the lint.ts shape',
    ).toBe(true);
  });

  it.each(SHARED_NON_REGISTRY_GATES)('both commands run %s', (gate) => {
    // Guard the guard: a gate that has been renamed or deleted must fail here
    // rather than pass vacuously on both sides.
    expect(calls('compile.ts', gate), `compile.ts no longer calls ${gate} — is this list stale?`).toBe(true);
    expect(
      calls('validate.ts', gate),
      `os build runs ${gate} and os validate does not, so a stack can pass 'os validate' and fail ` +
        `'os build'. Wire it into packages/cli/src/commands/validate.ts (mirroring compile.ts's severity ` +
        `handling), or — only if it genuinely cannot run without emitting an artifact — move it to ` +
        `BUILD_ONLY_GATES in this file with a reason.`,
    ).toBe(true);
  });

  /**
   * ⭐ [#18491] THE COMPLETENESS HALF, and the reason the roster above can be
   * called closed. Every name either command calls must be classified; a name
   * nobody classified fails HERE, which is how a gate gets onto the roster
   * without anyone having to notice it.
   *
   * Before this, the roster was advisory and the drift scan matched
   * `lintFoo(`/`validateFoo(` — 2 of the 45 names `compile.ts` calls. Two
   * artifact-level gates were wired into both commands and held by nothing
   * (`findNavGroupDiagnostics` since #14553, `checkProtocolVersionGap`), and a
   * third wired into one command only would have passed every assertion in this
   * file. That is the FALSE-CLEAN direction, and it is the direction that
   * matters: `os validate` is the check an author runs before shipping.
   */
  it('every call site in compile.ts and validate.ts is classified', () => {
    // Non-vacuity FIRST. A scan that derailed — a stripper that blanked real
    // code, a regex that stopped matching — reports an empty difference and
    // reads exactly like agreement. These floors are deliberately far below
    // today's 47 and 39: they catch collapse, not growth.
    for (const file of PARITY_COMMANDS) {
      expect(
        callSitesIn(file).size,
        `${file}: the call-site scan found almost nothing, so every assertion in this file that ` +
          `reads it is vacuous. The scan has derailed — do not "fix" this by lowering the floor.`,
      ).toBeGreaterThan(20);
    }

    const unclassified = [
      ...new Set(PARITY_COMMANDS.flatMap((file) => [...callSitesIn(file)])),
    ]
      .filter((name) => !CLASSIFIED.has(name))
      .sort();

    expect(
      unclassified,
      `compile.ts / validate.ts call ${unclassified.length} name(s) this file has not classified: ` +
        `${unclassified.join(', ')}.\n` +
        `Every call site must land in exactly one ledger. If it is an artifact-level gate, wire it ` +
        `into BOTH commands and add it to SHARED_NON_REGISTRY_GATES; if it genuinely cannot run ` +
        `read-only, add it to BUILD_ONLY_GATES with a reason; if validate.ts runs it and compile.ts ` +
        `deliberately does not, add it to VALIDATE_ONLY_GATES with the reason the build lacks it; if ` +
        `it is not a gate at all, add it to NOT_A_GATE under the reason that says so. Registering it in ` +
        `packages/lint/src/authoring-rules.ts instead is better than all four — then all THREE ` +
        `authoring commands get it and no roster row is needed.`,
    ).toEqual([]);
  });

  it('compile.ts hand-wires no gate validate.ts is missing', () => {
    const missing = parityGapBetween(sourceOf('compile.ts'), sourceOf('validate.ts'), NOT_A_GATE_NAMES);

    expect(
      missing,
      `os build runs ${missing.length} gate(s) that os validate does not: ${missing.join(', ')}.\n` +
        `Register it in packages/lint/src/authoring-rules.ts so all three authoring commands run ` +
        `it, wire it into validate.ts by hand and add it to SHARED_NON_REGISTRY_GATES, or add it to ` +
        `BUILD_ONLY_GATES with a reason.`,
    ).toEqual([]);
  });

  /**
   * The negative controls for the scan above, on the same pass — a guard that
   * cannot fail is not a guard, and this one replaced a pattern that could not
   * fail for an entire naming family.
   *
   * ⭐ [#18491] The first case is the defect itself, in the shape it would
   * actually arrive in: a gate wired into `compile.ts` and not `validate.ts`,
   * named something the old extractor could not see. Every family here is one
   * this repository already uses or plausibly would; the scan reads none of
   * them, which is the whole claim.
   */
  it('the parity scan sees a gate wired into one command only, whatever it is named', () => {
    const NONE: ReadonlySet<string> = new Set();
    const validateSrc = 'const findings = runAuthoringRules(stack);\n';

    for (const gate of [
      'lintFoo', // the two the old extractor could see …
      'validateFoo',
      'findFoo', // … and the families it could not. `find*` and `check*` are
      'checkFoo', //  both live on this tree today.
      'collectFoo',
      'preflightFoo',
      'assertFoo',
      'auditFoo',
      'ensureFoo',
      'foo',
    ]) {
      const compileSrc = `const findings = runAuthoringRules(stack);\nconst d = ${gate}(stack);\n`;
      expect(
        parityGapBetween(compileSrc, validateSrc, NONE),
        `a gate named ${gate} wired into compile.ts and not validate.ts must be reported`,
      ).toEqual([gate]);
    }

    // … and the same gate in BOTH commands is not a parity gap. Without this
    // the assertions above are satisfied by a scan that reports everything.
    expect(
      parityGapBetween('const d = findFoo(s);\n', 'const d = findFoo(s);\n', NONE),
      'a gate wired into both commands is not a parity gap',
    ).toEqual([]);

    // A build-only gate is excused, and only because it is written down.
    expect(parityGapBetween('buildRuntimeBundle(s);\n', '', NONE)).toEqual([]);
    expect(parityGapBetween('buildSomethingElse(s);\n', '', NONE)).toEqual(['buildSomethingElse']);
  });

  /**
   * ⭐ [#18491] Prose is not wiring. The scan this file used to run matched raw
   * source text, so a command that had STOPPED calling a rostered gate stayed
   * green as long as some comment still wrote the name with a parenthesis after
   * it — a vacuous pass in the same false-clean direction as the naming blind
   * spot, one layer over.
   */
  it('a comment or a string literal is not a wiring', () => {
    const NONE: ReadonlySet<string> = new Set();
    const compileSrc = 'const d = findFoo(stack);\n';

    expect(
      parityGapBetween(compileSrc, '// findFoo(stack) used to run here\n', NONE),
      'a comment naming the gate must not count as validate.ts running it',
    ).toEqual(['findFoo']);
    expect(
      parityGapBetween(compileSrc, "const hint = 'run findFoo(stack) first';\n", NONE),
      'a string naming the gate must not count as validate.ts running it',
    ).toEqual(['findFoo']);
    expect(
      parityGapBetween(compileSrc, '/* findFoo(stack) */\n', NONE),
      'a block comment naming the gate must not count as validate.ts running it',
    ).toEqual(['findFoo']);

    // The mirror, on the predicate the roster's own `both commands run %s`
    // assertions use.
    expect(callSitesOf('// preflightRequiredCapabilities(x)\n').has('preflightRequiredCapabilities')).toBe(false);
    expect(callSitesOf('preflightRequiredCapabilities(x);\n').has('preflightRequiredCapabilities')).toBe(true);

    // Two shapes the scan must get right in the OTHER direction, or it
    // under-reports: a spread-applied call is a call, a property access is not.
    expect(callSitesOf('const a = [...lintUnknownStackKeys(s)];\n').has('lintUnknownStackKeys')).toBe(true);
    expect(callSitesOf('const a = registry.findFoo(s);\n').has('findFoo')).toBe(false);

    // The look-behind is cut at the whitespace run before a match, and a
    // blanked comment is part of that run. A comment longer than any fixed
    // window between the dot (or the keyword) and the name must not turn a
    // property access or a declaration into a call.
    const longComment = `/* ${'x'.repeat(200)} */`;
    expect(callSitesOf(`const a = registry.\n  ${longComment}\n  findFoo(s);\n`).has('findFoo')).toBe(false);
    expect(callSitesOf(`async function\n  ${longComment}\n  declared(s) {}\n`).has('declared')).toBe(false);
    expect(callSitesOf(`const a = [...\n  ${longComment}\n  lintUnknownStackKeys(s)];\n`).has('lintUnknownStackKeys')).toBe(true);
  });

  it('no ledger entry is stale', () => {
    // A ratchet nobody prunes rots into a permission slip — the same reason
    // BUILD_ONLY_GATES is pruned below. A NOT_A_GATE entry for a name neither
    // command mentions any more is a standing excuse waiting for a gate to be
    // given that name.
    const live = new Set(
      PARITY_COMMANDS.flatMap((file) => [...callSitesIn(file), ...valueImportsOf(sourceOf(file))]),
    );
    const stale = [...NOT_A_GATE_NAMES].filter((name) => !live.has(name)).sort();
    expect(
      stale,
      `NOT_A_GATE entries neither compile.ts nor validate.ts uses any more: ${stale.join(', ')}. ` +
        `Delete them.`,
    ).toEqual([]);

    // Exactly one ledger per name: a name in two of them makes the "classified"
    // test above green while leaving which claim is being made undecidable.
    const buckets: ReadonlyArray<readonly [string, ReadonlySet<string>]> = [
      ['SHARED_NON_REGISTRY_GATES', new Set(SHARED_NON_REGISTRY_GATES)],
      ['BUILD_ONLY_GATES', new Set(Object.keys(BUILD_ONLY_GATES))],
      ['VALIDATE_ONLY_GATES', new Set(Object.keys(VALIDATE_ONLY_GATES))],
      ['NOT_A_GATE', NOT_A_GATE_NAMES],
    ];
    const doubled = [...CLASSIFIED].filter(
      (name) => buckets.filter(([, set]) => set.has(name)).length > 1,
    );
    expect(doubled, `classified in more than one ledger: ${doubled.join(', ')}`).toEqual([]);
  });

  /**
   * ⚠️ [#18491] The bounds of the scan, asserted rather than written down and
   * hoped for. The scan reads bare-identifier call sites in the command's own
   * source, so three shapes would hide a gate from it. None is present today,
   * and each is refused here so that introducing one is a RED — a decision
   * someone makes on purpose — instead of a silent return to the blind spot
   * this file was just repaired for.
   */
  it('the command sources use no call shape this scan cannot read', () => {
    for (const file of PARITY_COMMANDS) {
      const src = sourceOf(file);
      const code = codeOnly(src);

      expect(
        /\bimport\s+\*\s+as\b/.test(code),
        `${file} uses a namespace import. A gate reached as \`ns.gate()\` is a property access, ` +
          `which this scan deliberately does not count — import the gate by name.`,
      ).toBe(false);
      expect(
        /(?<![.\w$])import\s*\(/.test(code),
        `${file} uses a dynamic import. A gate resolved at runtime has no call site this file can ` +
          `read — import it statically.`,
      ).toBe(false);
      expect(
        /(?<![.\w$])require\s*\(/.test(code),
        `${file} uses require(). Same reason as the dynamic import above.`,
      ).toBe(false);

      // The import parse must have consumed EVERY import statement: a
      // statement it skipped drops names from the classification demand, which
      // is silent in the wrong direction.
      const values = valueImportsOf(src);
      const called = callSitesOf(src);
      expect(
        importsConsumed.get(src),
        `${file}: the import parse consumed ${importsConsumed.get(src)} of ${importStatementCount(src)} ` +
          `import statements, so some imported names are invisible to the ledgers.`,
      ).toBe(importStatementCount(src));

      // And every value import is either called here or written down. This is
      // what closes the last shape: a gate handed on as a value
      // (`list.map(gate)`) rather than called, which has no `gate(` call site
      // at all. `formatUnknownAuthoringKey` is exactly that shape today.
      const unaccounted = [...values]
        .filter((name) => !called.has(name) && !CLASSIFIED.has(name))
        .sort();
      expect(
        unaccounted,
        `${file} imports ${unaccounted.length} value(s) it never calls and this file has not ` +
          `classified: ${unaccounted.join(', ')}. An imported gate that is handed on as a value ` +
          `instead of called still runs — classify it.`,
      ).toEqual([]);
    }
  });


  it('every BUILD_ONLY_GATES entry is still called by the build', () => {
    // A ratchet nobody prunes rots into a permission slip.
    const stale = Object.keys(BUILD_ONLY_GATES).filter((g) => !calls('compile.ts', g));
    expect(stale, `BUILD_ONLY_GATES entries compile.ts no longer calls: ${stale.join(', ')}`).toEqual([]);
  });

  it('every VALIDATE_ONLY_GATES entry is still validate-only', () => {
    // [#20331] Pruned in BOTH directions, because the row makes two claims:
    // validate runs the gate, and the build does not.
    const stale = Object.keys(VALIDATE_ONLY_GATES).filter((g) => !calls('validate.ts', g));
    expect(stale, `VALIDATE_ONLY_GATES entries validate.ts no longer calls: ${stale.join(', ')}`).toEqual([]);
    const nowShared = Object.keys(VALIDATE_ONLY_GATES).filter((g) => calls('compile.ts', g));
    expect(
      nowShared,
      `compile.ts now calls ${nowShared.join(', ')} too — the build gap is closed. Move the row to ` +
        `SHARED_NON_REGISTRY_GATES, where both commands are held to it.`,
    ).toEqual([]);
  });

  /**
   * The same drift, one layer down and easier to miss: not "does this command
   * run the gate" but "does it LISTEN to what the gate says". The ADR-0087 D2
   * conversion pass runs inside `normalizeStackInput` on ALL THREE authoring
   * commands, so all three always converted — but only `os validate` passed an
   * `onConversionNotice` sink, so the others silently discarded every
   * deprecation notice. A notice is the one warning an old-shape author gets
   * before the conversion retires and their metadata stops loading, and five
   * conversions are live today.
   *
   * ⭐ [commit 9fd45a952] `lint.ts` was MISSING FROM THIS LOOP, and that is why the gap
   * survived #11772: the loop named the two commands the card in hand was
   * about, so closing `os build` left `os lint` — the third command the #4409
   * registry holds to this same bar, and the one whose docblock above already
   * claims "it covers `os lint` too" — unguarded and, as measured, unwired.
   * A guard that enumerates a subset of the class it describes reports green
   * for the members it forgot. The list is the class now, not the card.
   *
   * Source-level for the same reason as the gate check above: it fails when the
   * sink is dropped, which is the moment it is cheap to fix.
   */
  it('all three authoring commands pass a conversion-notice sink to normalizeStackInput', () => {
    for (const file of AUTHORING_COMMANDS) {
      const src = sourceOf(file);
      const call = src.match(/normalizeStackInput\([\s\S]{0,400}?\)\s*;/);
      expect(call, `${file} must call normalizeStackInput`).not.toBeNull();
      expect(
        call![0].includes('onConversionNotice'),
        `${file} calls normalizeStackInput without an onConversionNotice sink, so every ADR-0087 ` +
          `D2 deprecation notice it raises is discarded. Pass a sink and surface the notices ` +
          `(mirror the other command).`,
      ).toBe(true);
    }
  });

  /**
   * The same drift again, one step past the sink: not "does this command hear
   * the notice" but "does it SAY THE SAME THING once it has one".
   *
   * ⭐ [#13743] The sink guard above is blind here by construction. It asserts
   * each command PASSES an `onConversionNotice` sink; once all three had one,
   * each rendered the sentence from its own verbatim copy of the template, held
   * equal by convention alone. A reword in one command diverged it from the
   * other two and EVERY GATE STAYED GREEN — including this file, which is the
   * one place that would have been expected to notice.
   *
   * That sentence is close to a contract: a conversion asks the author for
   * nothing at load, so the notice is the ONLY warning they get before the
   * conversion retires and their metadata stops loading. An author who runs two
   * of the three commands over one tree must be told the same thing in the same
   * words.
   *
   * The rule is therefore structural rather than comparative — the three
   * copies are gone, and what is asserted is that they cannot come back: every
   * authoring command renders through the ONE formatter, and none of them
   * spells the sentence out inline. Comparing three literals for equality would
   * have locked today's three copies together while leaving a fourth free to
   * appear; requiring the single source forecloses both.
   */
  it('all three authoring commands render the conversion notice through ONE formatter', () => {
    // Positive control FIRST: the sentence must still exist in the formatter.
    // Without this, deleting `formatConversionNotice` and every inline copy
    // would satisfy every "no inline copy" assertion below — a rule that is
    // green precisely when the notice has been silenced.
    const formatter = readFileSync(join(UTILS_DIR, 'format.ts'), 'utf8');
    expect(
      /export function formatConversionNotice\b/.test(formatter),
      'src/utils/format.ts must export formatConversionNotice — if it moved, move this guard with it.',
    ).toBe(true);
    expect(
      formatter.includes(NOTICE_PROSE),
      `src/utils/format.ts no longer carries the notice wording ("${NOTICE_PROSE}"), so the ` +
        `assertions below would pass vacuously on a CLI that says nothing at all.`,
    ).toBe(true);

    for (const file of AUTHORING_COMMANDS) {
      expect(
        calls(file, 'formatConversionNotice'),
        `${file} must render its ADR-0087 D2 conversion notices with formatConversionNotice() ` +
          `from src/utils/format.ts. The three commands dispose of the string differently — ` +
          `os build and os lint print it, os validate pushes it into the --strict warnings list ` +
          `— but they must SAY the same thing, so the sentence has exactly one source.`,
      ).toBe(true);
      expect(
        sourceOf(file).includes(NOTICE_PROSE),
        `${file} spells the ADR-0087 D2 conversion notice out inline instead of calling ` +
          `formatConversionNotice(). That is the #13743 divergence: this sentence is the only ` +
          `warning an old-shape author gets before the conversion retires and their metadata ` +
          `stops loading, and a copy here drifts from the other commands silently. Edit the ` +
          `wording in src/utils/format.ts, where all three read it.`,
      ).toBe(false);
    }
  });
});

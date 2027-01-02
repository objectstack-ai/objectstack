// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Args, Command, Flags } from '@oclif/core';
import path from 'path';
import fs from 'fs';
import chalk from 'chalk';
import { ZodError } from 'zod';
import {
  ObjectStackDefinitionSchema,
  normalizeStackInput,
  lintUnknownAuthoringKeys,
  lintUnknownStackKeys,
  formatUnknownAuthoringKey,
  stackConversionsOf,
  type ConversionNotice,
} from '@objectstack/spec';
import { loadConfig, namedExportRejectionHints } from '../utils/config.js';
import { collectSeedFiles, datasetsOf, placeSeedFiles } from '../utils/bundle-seed-files.js';
import { collectConnectorSpecFiles, placeConnectorSpecFiles } from '../utils/bundle-connector-spec-files.js';
import { judgeSeedRecordValues } from '../utils/seed-record-values.js';
import { refuseUnbuiltStack } from '../utils/stack-provenance-refusal.js';
import { findUnloadedMetadataFiles, type UnloadedMetadataFile } from '../utils/unloaded-metadata-files.js';
import { writeBodyMaps } from '../utils/body-maps.js';
import type { HandlerRemark } from '../utils/bundle-handlers.js';
import { checkHandlerTypes } from '../utils/typecheck-handlers.js';
import { isExtractionRefusal, lowerCallables } from '../utils/lower-callables.js';
import { authoringRuleUnionStack } from '../utils/stack-collections.js';
import { makeDirectorySync } from '../utils/make-directory.js';
import { artifactPackages, runPerPackageAuthoringRules } from '../utils/artifact-packages.js';
import { stackFilterJudge } from '../utils/authoring-filter-judge.js';
import { engineSummaryReadRefusal } from '../utils/authoring-summary-judge.js';
import { buildAccessMatrix, diffAccessMatrix } from '@objectstack/lint';
import { runAuthoringRules, splitBySeverity, authoringRulesFor } from '@objectstack/lint';
import { judgeSeedRowRefusals, seedRowPairsNotJudged } from '@objectstack/lint';
import { evaluateValidationRules } from '@objectstack/objectql';
import { resolveTenantFieldName } from '@objectstack/core';
import { resolveJsxGateManifest, printJsxGateNotices } from '../utils/sdui-manifest.js';
import {
  preflightDeclaredCapabilities,
  preflightProviderWiring,
  renderCapabilityMessage,
} from '../utils/capability-preflight.js';
import { collectAndLintDocs, placeCollectedDocs, type DocIssue } from '../utils/collect-docs.js';
import { buildRuntimeBundle, cleanupOldRuntimeBundles } from '../utils/build-runtime.js';
import {
  printHeader,
  printKV,
  printInfo,
  printSuccess,
  printError,
  printStep,
  printWarning,
  formatConversionNotice,
  printAuthoringAdvisories,
  printAuthoringRuleErrors,
  printDocIssueErrors,
  printBulletList,
  JSON_FULL_LIST_REMEDY,
  createTimer,
  formatZodErrors,
  collectMetadataStats,
  printMetadataStats,
  emitJson,
  isExitSignal,
  errorCodeFields,
  isReportedError,
} from '../utils/format.js';
import { builtSizeNotices } from '../utils/package-body-size.js';
import { checkProtocolVersionGap, findProtocolRangeRefusal } from '../utils/protocol-version-gap.js';
import {
  checkDependencyRanges,
  formatDependencyRangeDiagnostic,
  type DependencyRangeDiagnostic,
} from '../utils/dependency-range-check.js';
import { requireUpgradeScriptPlatform } from '../utils/upgrade-script-platform.js';
import {
  checkPlatformRanges,
  formatPlatformRangeDiagnostic,
  type PlatformRangeDiagnostic,
} from '../utils/platform-range-check.js';
// [#14553] The compile-time half of the navigation-contribution group ruling.
// Reports; never refuses — the runtime still relocates, deliberately.
import { findNavGroupDiagnostics } from '../utils/nav-contribution-groups.js';
import type { NavContributionGroupFinding } from '@objectstack/objectql';
// [#18024] The compile-time half of the #17516 permission-set name-collision
// ruling. Reports; never refuses — the runtime still drops the set, deliberately
// (ADR-0086 D4), and what was missing was the author hearing about it.
import {
  findPermissionSetNameCollisions,
  formatPermissionSetNameCollisions,
} from '../utils/permission-set-name-collisions.js';
import type { PermissionSetNameCollisionDiagnostic } from '@objectstack/plugin-security';
// [#20393] The boot registrar's divergent view-container `name` refusal — the
// walk `os validate` step 2c runs, over `@objectstack/objectql`'s one judge.
import { findUnboundViewContainers, findViewContainerNameRefusals } from '../utils/view-container-names.js';
// [ADR-0150 D2, child N] The package door's namespace name refusal — the same
// call `os validate` makes at its step 2c-bis.
import { findNamespaceNameRefusals } from '../utils/namespace-co-owner-names.js';
// cloud ADR-0118 D5: the app skill text cap — the walk; the measure is the spec's.
import { findAppSkillTextCapRefusals } from '../utils/app-skill-text-cap.js';
// [ADR-0150 D6, child K] A namespace never equals an object name, both directions,
// and no object is short-named `custom` — the spec's predicate over one artifact.
import { findNamespaceObjectNameRefusals } from '../utils/namespace-object-names.js';
// [ADR-0150 D5, child G1] A namespace spelling a literal of the address grammar
// (`trigger`, `global`, `hooks`, …) — the install door's own judge.
import { findNamespaceAddressLiteralRefusals } from '../utils/namespace-address-literals.js';
// A field `picklist` that names no picklist the stack declares — the walk
// `os validate` step 2d runs, over the same judge.
import { judgePicklistReferences, picklistRefusalHeading, printPicklistReferenceNotices } from '../utils/picklist-references.js';
// [ADR-0146 D2, #28643] The override write gate — the walk `os validate` step
// 3a-iii runs, over the publish door's own judge (`judgeOverrideWrite`).
import { findOverrideDeclarationRefusals, overrideRefusalLine } from '../utils/override-declarations.js';
// [ADR-0146 D10, #28727] The `__c` extension-field reservation — the walk
// `os validate` step 3a-iv runs, over the save and install doors' own judge
// (`judgeExtensionFieldSuffix`).
import { findExtensionFieldSuffixRefusals } from '../utils/extension-field-suffix.js';
// [ADR-0146 D10] …and the arrangement of an extended object, the paired
// `.custom` package's alone: the same walk and the same doors' judge
// (`judgeExtensionArrangement`).
import { findExtensionArrangementRefusals, findPairValidationRuleNameRefusals } from '../utils/extension-arrangement.js';
// [#42788] An object extension that would stop people from signing up — the walk;
// the judge is the install door's own (`judgeExtensionSignUp`).
import { findExtensionSignUpRefusals, type ExtensionSignUpRow } from '../utils/extension-sign-up-refusals.js';

// [#29051] An undeclared top-level flow cycle — the walk `os validate` step
// 3a-vii runs, over the automation engine's own judge.
import { findFlowCycleRefusals } from '../utils/flow-undeclared-cycle.js';
import { localCustomizationNotice, readLocalCustomizations } from '../utils/local-customizations.js';
import { BUILD_NEXT_STEP } from '../utils/next-steps.js';

export default class Compile extends Command {
  static override description = 'Compile ObjectStack configuration to JSON artifact';

  static override args = {
    config: Args.string({ description: 'Source configuration file', required: false }),
  };

  static override flags = {
    output: Flags.string({ char: 'o', description: 'Output JSON file', default: 'dist/objectstack.json' }),
    json: Flags.boolean({ description: 'Output compile result as JSON (for CI)' }),
    'strict-body': Flags.boolean({
      description: 'Fail the build if any hook/action callable could not be lowered into a metadata-only body (no .mjs fallback)',
      default: false,
    }),
    'runtime-bundle': Flags.boolean({
      description: 'Force-emit the legacy objectstack-runtime.{hash}.mjs shim even when every callable has a metadata body. Useful for back-compat with older runtime loaders. By default the bundle is auto-emitted only when at least one callable could not be lowered to a body.',
      default: false,
      allowNo: true,
    }),
    // Deprecated alias kept for back-compat. Auto-skip is now the default,
    // so this flag is a no-op except that it forces a hard failure when any
    // callable still needs the legacy bundle (same semantics as before).
    'no-runtime-bundle': Flags.boolean({
      description: '[deprecated] Auto-skip is now the default. Pass --no-runtime-bundle to fail loudly if any callable still requires the legacy bundle.',
      default: false,
      hidden: true,
    }),
    'update-access-matrix': Flags.boolean({
      description: '[ADR-0090 D6] Rewrite access-matrix.json from the current stack instead of failing on drift. Review the resulting diff — it IS the capability change.',
      default: false,
    }),
  };

  /**
   * Whether the text face ends with the local-customization notice
   * (`utils/local-customizations.ts`). `os build` turns it on; `os compile`,
   * which `os dev` runs on every boot and rebuild, keeps it off.
   */
  protected reportsLocalCustomizations = false;

  /**
   * Whether a successful text-face run ends with the next step
   * (`BUILD_NEXT_STEP`). On for `os build` only: `os compile` is what `os dev`
   * runs on every boot and rebuild, where a line per rebuild is noise.
   */
  protected printsNextStep = false;

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Compile);
    const timer = createTimer();

    if (!flags.json) {
      printHeader('Compile');
    }

    // [#11772] THE ADVISORY LISTS THIS RUN HAS COMPUTED SO FAR, hoisted out of
    // the `try` so that EVERY `emitJson` exit can read them — not the terminal
    // success payload alone.
    //
    // The defect: `warnings` lived on the success payload only (plus, for one
    // list, the author-time-rules failure). The text face prints the #3786
    // undeclared-authoring-key block at 3d ending `— re-run with --json for the
    // full list`, and #11529's advisory printer ends the same way. A build that
    // then failed at a LATER gate (access matrix 3e, package docs 3f, the
    // runtime bundle, or a throw caught at the bottom) emitted that gate's
    // failure payload, and none of those carried the list — so the author was
    // told to re-run with `--json` and got a payload without the withheld
    // entries in it. That is the "the remedy named is unreachable" shape of
    // #11643 and #11391.
    //
    // Maintainer ruling 2026-08-25, option 1 of the three the card offered:
    // every failure exit carries the lists the run has ALREADY COMPUTED, so
    // `warnings` means the same thing on every exit and a machine consumer has
    // exactly one way to read it. Option 2 — carry them only where the text
    // face printed them, making the payload's SHAPE depend on how far the run
    // got — was rejected as the hardest contract to declare. Option 3 (weaken
    // the pointer) was rejected as making the product worse.
    //
    // ⛔ CARRYING, NOT COMPUTING. Every list stays computed at exactly the step
    // that owns it; these bindings only make the value visible to the exits
    // DOWNSTREAM of that step. An exit that runs before a given step therefore
    // still sees that list empty, and that is the honest reading of "what the
    // run has already computed": hoisting a computation earlier so an early
    // exit looks fuller would be option 2 wearing option 1's clothes, and it
    // would change what the command costs on its failure paths as well.
    //
    // ORDER IS `os validate --json`'s, stated ONCE here and read by the success
    // payload too — the "one list cannot drift from itself" idiom #11643 and
    // #11727 applied one list over. The spread used to be written out at the
    // payload, so a tenth exit could have been added with a different order and
    // nothing would have caught it.
    // Typed off `splitBySeverity` and not by naming `AuthoringFinding`: the #4409
    // import scan (packages/lint/src/authoring-rule-wiring.test.ts) reads every
    // symbol this file names from `@objectstack/lint` and strips `type ` rather
    // than exempting it, and `splitBySeverity` — which produces this list — is
    // already ratcheted there. Binding the annotation to the producer is also the
    // tighter statement: the list cannot disagree with the function that fills it.
    let ruleAdvisories: ReturnType<typeof splitBySeverity>['advisories'] = [];
    let capProviderWarnings: Array<{ token: string; message: string }> = [];
    let unknownKeyWarnings: string[] = [];
    let docWarnings: DocIssue[] = [];
    // [#14553] A member of `warningsSoFar()`, NOT a payload key of its own.
    //
    // ⛔ The first cut made it a separate top-level key and two standing pins
    // refused it by name — `build-json-advisory-parity` and
    // `build-json-undeclared-key-parity`, both titled "adds NO new top-level
    // key to the payload — this fills a declared key, it is not a new
    // surface". #11643 and #11727 each faced this choice and filled
    // `warnings`. `os validate` computes the same list, so the parity the
    // third pin in that file asserts ("nothing rides in build that validate
    // does not also report") holds rather than being weakened to fit.
    let navGroupWarnings: NavContributionGroupFinding[] = [];
    // [#18024] The permission-set name-collision half, a member of
    // `warningsSoFar()` for the same three reasons the list above it records:
    // the two undeclared-key pins refuse a new top-level payload key by name,
    // `os validate` computes the identical list so the residue pin holds, and
    // `severity: 'warning'` is declared at the producer — this reports, it
    // never refuses.
    let permissionSetCollisionWarnings: PermissionSetNameCollisionDiagnostic[] = [];
    // [#20113] The JSX gate's parse-level notice — empty, or ONE `info` record
    // saying `kind:'html'` pages were checked at parse level only because no
    // SDUI component manifest resolved. A member of `warningsSoFar()`, ⛔ not a
    // payload key, for the three reasons the two lists above record: the
    // undeclared-key pins refuse a new top-level key by name, `os validate`
    // computes the identical record so the residue pin holds, and it reports
    // without ever refusing. Appended LAST, in `os validate`'s order.
    let jsxGateNotices: ReturnType<typeof resolveJsxGateManifest>['notices'] = [];
    // The `info` records of a field `picklist` reference that resolves nowhere
    // in the stack while the declaring package depends on packages outside it
    // (step 3a-bis). A member of `warningsSoFar()`, ⛔ not a payload key, for
    // the reasons the three lists above record: it reports without refusing,
    // and `os validate` computes the identical records. Appended LAST, in
    // `os validate`'s order.
    let picklistReferenceNotices: ReturnType<typeof judgePicklistReferences>['notices'] = [];
    // ADR-0141 D2 author side (step 3b-quater): the `dependencies` findings
    // the install ADMITS. A member of `warningsSoFar()`, ⛔ not a payload key,
    // for the reasons the lists above record: it reports without refusing, and
    // `os validate` computes the identical records. Appended LAST.
    let dependencyRangeWarnings: DependencyRangeDiagnostic[] = [];
    // `engines.platform` ranges no install can read (#47767). A member of
    // `warningsSoFar()`: it reports, never refuses.
    let platformRangeWarnings: PlatformRangeDiagnostic[] = [];
    // [#42788] The extension settings that MAY stop a sign-up and are not
    // refused: a missing value the package's own hook may fill, and a condition
    // only a running server can evaluate. A member of `warningsSoFar()`: it
    // reports without refusing, and `os validate` computes the identical
    // records. Appended LAST.
    let extensionSignUpWarnings: ExtensionSignUpRow[] = [];
    // Files under `src` named as metadata that the config's imports never reach.
    // A member of `warningsSoFar()`: it reports, never refuses.
    let unloadedMetadataFiles: UnloadedMetadataFile[] = [];
    // [#13718] What the loader remarks: a bundle's size, or a hook's `logic/`
    // export it did not bundle for want of `capabilities`.
    let handlerBundlingWarnings: HandlerRemark[] = [];
    const warningsSoFar = () => [
      ...ruleAdvisories,
      ...docWarnings,
      ...unknownKeyWarnings,
      ...capProviderWarnings,
      ...navGroupWarnings,
      ...permissionSetCollisionWarnings,
      ...jsxGateNotices,
      ...picklistReferenceNotices,
      ...dependencyRangeWarnings,
      ...platformRangeWarnings,
      ...extensionSignUpWarnings,
      ...unloadedMetadataFiles,
      ...handlerBundlingWarnings,
    ];
    // [#18780] ONE rendering of the author-time advisory block, from the
    // COMPLETE list — hoisted here for the same reason the lists above are.
    //
    // The block used to be printed inline at step 3b, BEFORE step 3b-ii
    // appended the per-package survivors to `ruleAdvisories`. So on a
    // multi-package stack this command's summary line counted a set strictly
    // larger than the one it pointed at. Measured on
    // `examples/app-multi-package` at 17.4.0: `⚠ 4 author-time warning(s) —
    // see above` standing over a list of THREE, while `--json` carried all
    // four and `os validate` — which renders its advisory list once, at the
    // end, after the same per-package append — printed all four (#18769). The
    // reader is sent back up to find a warning that was never printed, and the
    // direction reads as "I must have missed it".
    //
    // ⛔ THE COUNT IS NOT THE SIDE THAT MOVES. #11529 settled that axis one
    // list over: the summary counts the whole set and the PRINTER names what
    // it withheld, because a count quietly shrunk to match a short list is the
    // false-clean direction — it deletes a finding from the text face of the
    // command that ships, while `--json` and `os validate` keep reporting it.
    // So the list grows to the count.
    //
    // ⛔ AND IT STAYS ONE PRINTER CALL. A second `printAuthoringAdvisories`
    // for the survivors alone would hand the 50-entry cap a second budget and
    // its truncation notice a second, partial total — two locally-honest
    // notices for one list, which is #11529's defect wearing its own fix.
    //
    // Deferring the call is what the guard below is for: every text face that
    // used to be DOWNSTREAM of the old inline site flushes the block itself,
    // so both author-time rule failures still print their advisories ahead of
    // their error list, and the catch-all still prints them when a rule throws
    // inside the per-package pass — the one window between the two sites.
    let advisoriesPrinted = false;
    const printAdvisoriesOnce = (): void => {
      if (advisoriesPrinted || flags.json || ruleAdvisories.length === 0) return;
      advisoriesPrinted = true;
      console.log('');
      // #11529 — rendered by ONE printer, which also names the remainder when
      // the list is cut. The loop used to sit inline here and stop dead at 50
      // with no notice, so a truncated report read exactly like a complete
      // one. See `printAuthoringAdvisories` for the measurement.
      printAuthoringAdvisories(ruleAdvisories);
    };
    // [commit 79cf692b0] The ADR-0087 D2 conversion notices, hoisted for the SAME reason
    // and under the SAME ruling as the four lists above — one field over. The
    // notices were computed at step 2 (below) and reached the terminal SUCCESS
    // payload alone, so all nine failure exits dropped a list already in hand.
    // #12079 added `warnings` to those nine and deliberately left this field
    // untouched, which is why closing that card did not close this one.
    //
    // ⛔ CARRYING, NOT COMPUTING — and here that is a pure SCOPE change. This is
    // the same `const` array the `onConversionNotice` sink pushes into, moved
    // above the `try` only so the catch-all exit can read it. `normalizeStackInput`
    // still runs at exactly step 2, so a run that throws in `loadConfig` — above
    // it — reports `[]` honestly, exactly as `warningsSoFar()` does there,
    // unless what it threw is a stack producer's refusal: that carries the
    // conversions the producer applied before refusing, and the catch-all
    // folds them (#20583) — step 1b's fold for the run whose load threw.
    //
    // ⛔ NOT FOLDED INTO `warningsSoFar()`, in either direction. The success
    // payload keeps these separate deliberately (see its note at `conversions:`
    // below), and this field is the one advisory class carrying an EXPIRY —
    // `retiresIn` names the protocol major where the source stops loading, which
    // is structure a flattened warning string cannot carry. Whether the two
    // should become one field is an open question this change was explicitly not
    // given the authority to settle, so the shape is mirrored, not merged.
    const conversionNotices: ConversionNotice[] = [];

    try {
      // 1. Load Configuration
      if (!flags.json) printStep('Loading configuration...');
      const loaded = await loadConfig(args.config);
      const { config, absolutePath, duration, namedExports } = loaded;
      // 1a. [#20367 ruling B] One authoring shape: refuse a default export no
      //     stack producer built, BEFORE any other judgement — the `STACK_*`
      //     cross-field refusals run inside `defineStack` only, so an unbuilt
      //     export would otherwise pass this door unjudged. Throws into the
      //     catch-all below (`--json`: `error` + `code`, exit 1), the same
      //     envelope a `defineStack` refusal raised at load reaches.
      refuseUnbuiltStack(loaded);
      // 1b. The ADR-0087 D2 conversions the PRODUCER applied — the same fold
      //     `os validate` makes at its step 1b, for the same reason: `defineStack`
      //     converts at load, so step 2's pass below finds nothing of the
      //     default export left to convert, and `conversions` read `[]` on every
      //     `defineStack` config. Read by `loadConfig` off the default export
      //     before its named-export merge (`stackConversionsOf`). ⛔ Folded,
      //     never recomputed. Rendered on the text face at step 2 with the
      //     pass's own findings, in this one list.
      conversionNotices.push(...loaded.stackConversions);

      if (!flags.json) {
        printKV('Config', path.relative(process.cwd(), absolutePath));
        printKV('Load time', `${duration}ms`);
      }
      // 1c. A metadata file no import reaches — the call `os validate` makes at
      //     its step 1c. Reports, never refuses.
      unloadedMetadataFiles = findUnloadedMetadataFiles(absolutePath, loaded.loadedFiles);
      if (unloadedMetadataFiles.length > 0 && !flags.json) {
        console.log('');
        printWarning(`Metadata files the config does not load (${unloadedMetadataFiles.length})`);
        printBulletList(unloadedMetadataFiles.map((w) => `${w.path}: ${w.message}`), { noun: 'unloaded metadata file(s)' });
      }

      // 1d. [#13718] A `handler` that names a function of `logic/`: the loader
      //     bundled it into the definition's `body`. One that cannot be bundled
      //     stops the build whatever any flag says: this form has no runtime
      //     module to fall back to.
      const { refusals: unbundled, warnings: handlerWarnings, bundled: bundledHandlers } = loaded.handlerBundling;
      // The types of what was bundled, which esbuild drops unread.
      const handlerTypes = unbundled.length === 0 ? checkHandlerTypes(absolutePath, bundledHandlers) : { refusals: [] };
      const handlerRefusals = [...unbundled, ...handlerTypes.refusals];
      if (handlerTypes.note && !flags.json) printInfo(handlerTypes.note);
      handlerBundlingWarnings = [...handlerWarnings];
      if (handlerWarnings.length > 0 && !flags.json) {
        console.log('');
        for (const w of handlerWarnings) (w.severity === 'info' ? printInfo : printWarning)(w.message);
      }
      if (handlerRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: handlerRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(`${unbundled.length > 0 ? 'Handler functions that cannot be bundled' : 'Type errors in handler functions'} (${handlerRefusals.length} problem${handlerRefusals.length > 1 ? 's' : ''})`);
        printBulletList(handlerRefusals.map((r) => r.message), { noun: 'handler problem(s)', remedy: JSON_FULL_LIST_REMEDY });
        this.exit(1);
      }

      // 1b'. The boot's protocol handshake (ADR-0087 D1), ahead of every check
      //     of the stack's content and of every write: the boot refuses a range
      //     that excludes its protocol (`'^18'` on 19) before any metadata
      //     loads, so an artifact built from such a stack is one no server
      //     will load. Ruling record 7337736429 (`os validate`), carried to
      //     this door: a `'^18'` manifest on 19 exits non-zero here too, with
      //     the boot's code (`OS_PROTOCOL_INCOMPATIBLE`), its
      //     `migrate meta --from` step and the registered entry that command
      //     lists. ⛔ One judge, not a second rule: the same call `os validate`
      //     makes at its step 1b', so the two doors give one verdict per range
      //     (`findProtocolRangeRefusal`'s header). An error whatever any flag
      //     says. Nothing is written above this point, so a refused build
      //     leaves no artifact, no runtime bundle and no access-matrix
      //     snapshot behind. A range the boot admits passes here, and the
      //     non-blocking drift advisory after the write still reads it.
      const protocolRefusal = await findProtocolRangeRefusal(config);
      if (protocolRefusal) {
        if (flags.json) {
          await emitJson({ success: false, errors: [protocolRefusal], warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(`The protocol handshake refuses this stack (${protocolRefusal.code})`);
        console.log(`  • ${protocolRefusal.path}: ${protocolRefusal.message}`);
        if (protocolRefusal.migrationEntries.length > 0) {
          console.log(chalk.dim(
            `    registered: ${protocolRefusal.migrationEntries.join(', ')}`
            + ` — listed with its replacement by ${protocolRefusal.details.migrateCommand}`,
          ));
        }
        this.exit(1);
      }

      // 2. Normalize map-formatted stack definition.
      //    The ADR-0087 D2 conversion layer runs here (inside normalizeStackInput).
      //    Each rewrite emits a structured deprecation notice, and this command
      //    used to drop every one of them: `os validate` passed a sink and
      //    surfaced them, `os build` passed none. That is the #3782 parity class
      //    — the two surfaces disagreeing about what an author is told — and it
      //    bites harder than it reads, because the notice is the ONLY warning an
      //    old-shape author gets before the conversion retires and their metadata
      //    stops loading. Five conversions are live today (protocol 11 and 15),
      //    so the gap is real, not hypothetical. After step 1b the pass can still
      //    find what the producer never saw — a key `loadConfig` merged onto the
      //    stack from a NAMED export of the config module — and appends it to
      //    the same list.
      if (!flags.json) printStep('Normalizing stack definition...');
      // The sink is declared above the `try` (see its note there); the CALL that
      // fills it stays right here, at the step that owns it.
      const normalized = normalizeStackInput(config as Record<string, unknown>, {
        onConversionNotice: (n) => conversionNotices.push(n),
      });
      if (conversionNotices.length > 0 && !flags.json) {
        console.log('');
        for (const n of conversionNotices) {
          printWarning(formatConversionNotice(n));
        }
      }

      // 2b. Lower inline `function` handlers (Hook.handler, top-level
      //     `functions`) to stable string refs BEFORE Zod parse. This
      //     guarantees we extract the user's real function identity (Zod's
      //     `z.function()` wraps callables and would otherwise break the
      //     mapping). The originals are bundled into a sibling ESM module
      //     by esbuild — without this step `JSON.stringify` would silently
      //     drop every handler and the production server would boot with
      //     all hooks disabled.
      if (!flags.json) printStep('Lowering inline handlers...');
      const lowering = lowerCallables(normalized);
      // The callables the extractor refused, each once: the refusal rows of the
      // one population every verdict below reads. ⛔ Not
      // `bodyExtractionWarnings`, which records a refusal once per SLOT — a
      // handler shared by two hooks, or the same callable at the top level and
      // in a `packages[i].manifest` body, is in it twice.
      const refusedCallables = lowering.bodylessCallables.filter(isExtractionRefusal);

      // Strict-body gate: refuse to ship if any callable was not lowered into a
      // metadata body, i.e. if the runtime module would still have to carry it.
      // Body-only is the long-term target — `--strict-body` lets CI enforce it
      // before ESM-bundle emission becomes mandatory-off.
      //
      // `issues` is one row per callable, each callable once, so the header's
      // count and the `--json` list are the same number. ⛔ Never rebuild it
      // from `count - bodyExtracted` plus the extraction warnings: those count
      // different populations (`bodylessCallables`' doc says how). Summing them
      // printed one more callable than it listed and published a placeholder
      // row in `issues` that named no callable.
      if (flags['strict-body']) {
        const issues = lowering.bodylessCallables;
        if (issues.length > 0) {
          if (flags.json) {
            await emitJson({ success: false, error: 'strict-body: missing body', issues, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
            this.exit(1);
          }
          console.log('');
          printError(`--strict-body: ${issues.length} callable(s) lack a metadata body`);
          // [#11642] Caps at 20, not 50, which is the only reason a sweep
          // anchored on the literal `slice(0, 50)` could not see this one. The
          // shape is the defect either way: the header states the true total
          // and the body shows 20, with nothing saying the rest exist. The cap
          // stays; the silence does not. The pointer is honest here — the
          // `--json` branch immediately above this block publishes the whole
          // list as `issues`.
          printBulletList(
            issues.map((w) => `${w.origin}: ${w.reason}`),
            { noun: 'callable(s)', limit: 20, remedy: JSON_FULL_LIST_REMEDY },
          );
          this.exit(1);
        }
      }

      // 2c. [#10678] SURFACE the warn-and-bundle. The default (non-`--strict-body`)
      //     build catches every extraction failure in `lowerCallables`, records it
      //     in `bodyExtractionWarnings`, ships the callable through the .mjs bundle
      //     and exits 0. That last part is correct and stays correct — flipping the
      //     default to a hard failure would change what `os build` ACCEPTS, which is
      //     not this change. What was wrong is that the recorded warnings reached
      //     nobody: a hook body containing `fetch()` produced a completely silent
      //     success, and the only way to learn the handler had NOT become a metadata
      //     body was to diff the artifact. The data already existed; it just never
      //     got printed. Advisory only — nothing below may touch the exit code.
      //
      //     The reason strings carry a multi-line `--- offending body source ---`
      //     dump for `--strict-body`'s per-callable diagnostic; on the default path
      //     we print the first line and point at the flag for the rest, so the
      //     default build stays readable while staying honest.
      //
      //     It counts and lists `refusedCallables`, each refused handler once, so
      //     its number is the number of handlers the runtime module carries for
      //     a refusal, not the number of slots that refused one.
      if (refusedCallables.length > 0 && !flags.json) {
        const n = refusedCallables.length;
        console.log('');
        printWarning(
          `${n} handler${n === 1 ? '' : 's'} could not be lowered to a metadata body — ` +
            `bundled via the legacy runtime module instead (build still succeeds)`,
        );
        for (const w of refusedCallables.slice(0, 20)) {
          console.log(`  • ${w.origin}: ${String(w.reason).split('\n')[0]}`);
        }
        if (n > 20) console.log(chalk.dim(`  … and ${n - 20} more`));
        console.log(chalk.dim('    → run `os build --strict-body` for the full diagnostic, or to make this fatal'));
      }

      // 3. Validate the lowered (JSON-safe) stack against the Protocol.
      if (!flags.json) printStep('Validating protocol compliance...');
      const result = ObjectStackDefinitionSchema.safeParse(lowering.lowered);

      if (!result.success) {
        if (flags.json) {
          await emitJson({ success: false, errors: (result.error as unknown as ZodError).issues, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError('Validation failed');
        formatZodErrors(result.error as unknown as ZodError);
        // [#18171] …and, when one of those unrecognised top-level keys got
        // there by being a NAMED EXPORT of the config module rather than a key
        // the author wrote inside `defineStack()`, the rule that makes it one.
        // Text face only: the `--json` branch above is untouched, so no field
        // is added to a published envelope.
        for (const line of namedExportRejectionHints(
          (result.error as unknown as ZodError).issues,
          namedExports,
        )) {
          console.log(chalk.dim(line));
        }
        this.exit(1);
      }

      // 3a. [#20393] The boot registrar's divergent view-container `name`
      //     refusal — the SAME walk `os validate` runs at its step 2c, over the
      //     same judge (`viewContainerNameRefusal`, `@objectstack/objectql`)
      //     `ObjectQL.registerMetadataCollections` throws the answer of. This
      //     door used to exit 0 on `{ name: 'order_line', object:
      //     'my_app_order_line', list: {…} }` and WRITE an artifact carrying
      //     it, which `os serve` then refused at boot — the command that ships
      //     shipping the failure.
      //
      //     ⛔ One judge, not a second rule, and not a second walk: the call is
      //     the one `validate.ts` makes, so the two doors cannot disagree about
      //     which `views:` entries boot registers or under which package id,
      //     and the message is the runtime's own, verbatim.
      //
      //     The input is `result.data`, the parsed stack this command
      //     serializes: every `views:` entry the artifact carries — top level,
      //     or each `packages[i].manifest` body — is the one judged here
      //     (step 4 adds docs and `runtimeModule`, never a view). So the
      //     verdict is the one boot reaches on the artifact.
      //
      //     Right after the parse, ahead of the rule table and of every
      //     artifact write, mirroring `os validate`: this is the runtime's own
      //     accept set, the same class as the schema. The `--json` face is the
      //     schema exit's envelope just above (`errors`, as `os validate --json`
      //     carries these rows); the text face is `os validate`'s. No step
      //     line, as on `os validate`: a passing build prints what it printed.
      const containerNameRefusals = findViewContainerNameRefusals(result.data as Record<string, unknown>);
      if (containerNameRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: containerNameRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = containerNameRefusals.length;
        console.log('');
        printError(`The server would refuse this stack at boot (${n} view container${n > 1 ? 's' : ''})`);
        printBulletList(
          containerNameRefusals.map((r) => r.message),
          { noun: 'view-container refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3a-ter. [ADR-0150 D2, child N] A package of this artifact holding a
      //     name of the twelve uncovered bucket 2/3 types that another package
      //     of its namespace holds is REFUSED, naming every holder — the SAME
      //     call `os validate` makes at its step 2c-bis, so the artifact this
      //     door writes is one the package door installs. Right after the
      //     parse and ahead of every artifact write, like 3a, with 3a's faces.
      const namespaceNameRefusals = findNamespaceNameRefusals(result.data as Record<string, unknown>);
      if (namespaceNameRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: namespaceNameRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = namespaceNameRefusals.length;
        console.log('');
        printError(`The server would refuse this stack at boot (${n} package${n > 1 ? 's' : ''} holding a name another package of its namespace holds)`);
        printBulletList(
          namespaceNameRefusals.map((r) => r.message),
          { noun: 'namespace name refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 2c-bis'. [cloud ADR-0118 D5] An app whose skills on the `ask` surface
      //     add up to more than the cap the hosted `ask` runtime holds them
      //     to. The cap, the measure and the sentence are the spec's, the ones
      //     the metadata save door refuses the same app with.
      const skillTextCapRefusals = findAppSkillTextCapRefusals(result.data as Record<string, unknown>);
      if (skillTextCapRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: skillTextCapRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(`App skill text over the cap (${skillTextCapRefusals.length} app${skillTextCapRefusals.length > 1 ? 's' : ''})`);
        printBulletList(
          skillTextCapRefusals.map((r) => r.message),
          { noun: 'skill text cap refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3a-quater. [ADR-0150 D6, child K] A namespace of this artifact equal
      //     to one of its object names, or an object short-named `custom`, is
      //     REFUSED, naming both spellings — the SAME call `os validate` makes
      //     at its step 2c-ter. Ahead of every artifact write, like 3a.
      const namespaceObjectRefusals = findNamespaceObjectNameRefusals(result.data as Record<string, unknown>);
      if (namespaceObjectRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: namespaceObjectRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = namespaceObjectRefusals.length;
        console.log('');
        printError(`The server would refuse this stack at boot (${n} namespace${n > 1 ? 's' : ''} or object${n > 1 ? 's' : ''} that would name each other)`);
        printBulletList(
          namespaceObjectRefusals.map((r) => r.message),
          { noun: 'namespace/object name refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3a-quinquies. [ADR-0150 D5, child G1] A namespace of this artifact
      //     spelling a literal segment of the address grammar (`actions`, `connectors`,
      //     `global`, `hooks`, `oauth`, `runs`, `trigger`) is REFUSED, naming the
      //     literal and the doors that serve it — the install door and
      //     `defineStack` ask the same judge (`validateNamespaceNotAddressLiteral`).
      //     The SAME call `os validate` makes at its step 2c-quater, ahead of
      //     every artifact write.
      const addressLiteralRefusals = findNamespaceAddressLiteralRefusals(result.data as Record<string, unknown>);
      if (addressLiteralRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: addressLiteralRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = addressLiteralRefusals.length;
        console.log('');
        printError(`The server would refuse this stack at install (${n} namespace${n > 1 ? 's' : ''} spelling an address literal; rename ${n > 1 ? 'them' : 'it'})`);
        printBulletList(
          addressLiteralRefusals.map((r) => r.message),
          { noun: 'address-literal namespace refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3a-bis. A field `picklist`, or a `picklistExtensions` entry's `extend`,
      //     that names no picklist the stack declares is REFUSED — the SAME call
      //     `os validate` makes at its step 2d, so the two doors cannot disagree
      //     about which references resolve. Without it this door wrote the
      //     artifact carrying the misspelt reference, and the command that ships
      //     shipped a choice with nothing to choose.
      //
      //     A reference the stack cannot resolve while the declaring package
      //     depends on packages outside the stack is an `info` notice instead
      //     (see `utils/picklist-references.ts`): the list may live there, and
      //     this command cannot read it. Printed here, carried in
      //     `warningsSoFar()`, never gating.
      //
      //     Right after the parse and ahead of every artifact write, like 3a.
      //     The `--json` face is 3a's envelope (`errors`); the text face is
      //     `os validate`'s.
      const picklistJudgement = judgePicklistReferences(result.data as Record<string, unknown>);
      picklistReferenceNotices = [...picklistJudgement.notices];
      if (!flags.json) printPicklistReferenceNotices(picklistReferenceNotices);
      if (picklistJudgement.refusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: picklistJudgement.refusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(picklistRefusalHeading(picklistJudgement.refusals));
        printAuthoringRuleErrors(picklistJudgement.refusals, { remedy: JSON_FULL_LIST_REMEDY });
        this.exit(1);
      }

      // 3b. The author-time rule registry (#4409) — one table, three commands.
      //     `os build` was the WEAKEST of the three authoring gates before it:
      //     it published stacks `os validate` or `os lint` refuse, because the
      //     rules each command ran were whatever its author remembered to wire.
      //     `validateApprovalApprovers` was the worked example — a flow whose
      //     expression approver does not parse built and published green while
      //     `os lint` rejected it. The build is the command that SHIPS, so
      //     "weakest gate" here means broken metadata reaching an environment.
      //
      //     Which rules run, on which stack tier, and why any of them is scoped
      //     is declared in `lint/authoring-rules.ts`. Do not add a call site here.
      const registered = authoringRulesFor('build');
      if (!flags.json) printStep('Running author-time rules...');
      //     [ADR-0130 D4 / option B, #15006] The UNION run judges the flattened
      //     top level. Under option B that top level is gone — `packages[]`
      //     carries every definition once — so this run's input would be an
      //     EMPTY stack and `os build` would publish green having judged
      //     nothing. `authoringRuleUnionStack` folds each absent collection
      //     back in from `packages[]`, in `resolveArtifactPackageOrder`'s
      //     dependency order. It changes what the rules JUDGE and nothing this
      //     command EMITS: the artifact is written from `lowering.lowered` /
      //     `result.data`, which this does not touch. A stack that still
      //     carries its collections keeps them; only a view container bound
      //     through its `listViews` gets its object stated.
      //
      //     The per-package run below needs no such fold — it already reads
      //     `packages[]`. The union run is the only one of the two that can see
      //     a finding spanning packages, which is exactly what an empty input
      //     silently stops reporting.
      //
      //     [#20113] The SDUI manifest is resolved ONCE, and both rule runs are
      //     handed the same answer; its pages are counted over the union fold
      //     AND each package body the pass below judges — see `validate.ts`
      //     step 3 for the three outcomes. Printed here, at the
      //     gate's step, so the parse-level notice shows on the failing paths
      //     too; it never changes this command's exit status. A project
      //     manifest that exists but cannot be used is refused instead
      //     (already reported on stderr; the catch-all exits 1).
      //     [#20166] Read beside the config this run was given, never in the
      //     invoker's working directory.
      const jsxGate = resolveJsxGateManifest(result.data as Record<string, unknown>, path.dirname(absolutePath));
      jsxGateNotices = [...jsxGate.notices];
      if (!flags.json) printJsxGateNotices(jsxGateNotices);
      const parsedUnion = authoringRuleUnionStack(result.data as Record<string, unknown>);
      // [#20158] The engine's own filter admission over this stack's objects —
      // see `validate.ts` step 3 and `utils/authoring-filter-judge.ts`. One
      // judge for the union run and the per-package pass.
      const judgeFilter = stackFilterJudge(parsedUnion);
      const findings = runAuthoringRules('build', {
        normalized: authoringRuleUnionStack(normalized as Record<string, unknown>),
        parsed: parsedUnion,
        sduiManifest: jsxGate.sduiManifest,
        judgeFilter,
        summaryReadRefusal: engineSummaryReadRefusal,
        // [#16546] Ref strings, not hook indices — survive the union fold and
        // the per-package re-slice below unchanged (see `LoweringResult.
        // loweredHookRefs`'s header for why an index would not).
        loweredHookRefs: lowering.loweredHookRefs,
      });
      const { errors: ruleErrors, advisories } = splitBySeverity(findings);
      // The same call `os validate` makes: a view container that binds to no
      // object is built, then dropped at boot with every view in it.
      ruleAdvisories = [...findUnboundViewContainers(result.data as Record<string, unknown>), ...advisories];

      if (ruleErrors.length > 0) {
        // Every failing rule reports at once — see the note in `validate.ts`.
        if (flags.json) {
          await emitJson(
            { success: false, error: 'author-time rules failed', issues: ruleErrors, warnings: warningsSoFar(), conversions: conversionNotices },
            0,
            { compact: true },
          );
          this.exit(1);
        }
        // [#18780] This exit is UPSTREAM of the per-package append below — a
        // union-level `error` refuses before that pass runs — so the list
        // flushed here is the union's alone, byte-for-byte what this face
        // printed when the call sat inline above.
        printAdvisoriesOnce();
        console.log('');
        printError(`Author-time rules failed (${ruleErrors.length} issue${ruleErrors.length > 1 ? 's' : ''})`);
        // [#11642] `--json` on this same exit publishes every one of them as
        // `issues`, so the pointer resolves to a complete view of THIS list.
        printAuthoringRuleErrors(ruleErrors, { remedy: JSON_FULL_LIST_REMEDY });
        this.exit(1);
      }

      // 3b-ii. [ADR-0130 D4] The SAME rule table, once per PACKAGE.
      //
      //     A project is N `defineStack` packages composed with
      //     `composeStacks(…, { manifest: 'preserve' })`. Composition FLATTENS
      //     every collection to the top level, so the run above judges the
      //     union — which is strictly more permissive than the packages it was
      //     built from. A rule that asks "does this stack's app navigation
      //     point at an object this stack defines?" is satisfied by the union
      //     for a package that carries neither half; per package it is not.
      //     Since the artifact registers PER PACKAGE (D4/D5), the per-package
      //     answer is the one the runtime will live with.
      //
      //     ⛔ The same `runAuthoringRules('build', …)` call, not a copy: which
      //     rules run on a build is `lint/authoring-rules.ts`' single table
      //     (#4409), and a second call site choosing its own subset is how
      //     `os build` came to be the weakest of the three authoring gates in
      //     the first place.
      //
      //     DE-DUPLICATED against the union run, because the union contains
      //     every package's items: without this, a two-package project reports
      //     every finding twice and the author cannot tell a real per-package
      //     finding from an echo.
      //
      //     ⚠️ [#18779] This comment used to end "What survives the filter is
      //     exactly the set the union could not see", and that was FALSE for
      //     as long as the de-duplication key carried the POSITIONAL `path`:
      //     a package body re-bases its collections from 0, so one finding got
      //     two keys and its echo survived the very filter described here. The
      //     sentence was quoted as authority by #18677 and #18778 without the
      //     definition being opened, and copied into the `os validate` and
      //     `os lint` doors as each was wired. `findingKey` now neutralises
      //     the top-level collection index, so what survives is the set of
      //     per-package findings no union finding already carried under the
      //     same rule, `where`, message and non-top-level position. ⛔ Do not
      //     re-inflate that to "exactly the set the union could not see" —
      //     `utils/artifact-packages.ts` states the bound and why it is
      //     narrower than that sentence.
      //
      //     [#16611] Each package's stack is handed the artifact's `packages[]`
      //     as RESOLUTION CONTEXT — see `packageBodyAsStack`. The list read here
      //     is the one `artifactPackages` above walked, off the same parsed
      //     stack, so the context a package resolves against is exactly the set
      //     of packages this artifact will register (ADR-0130 D4/D5).
      //
      //     ⛔ [#18677] The LOOP itself is not written here either — it is
      //     `runPerPackageAuthoringRules`, beside the two seams it reads, for
      //     the reason that module's header already gives about them: the
      //     `os validate` door owes the identical pass, and the thing that
      //     would have drifted between two hand-written copies is the VERDICT
      //     (the de-duplication key, the severity split, the `where` prefix),
      //     not the package reading. Every observable of this step — the step
      //     line, the advisory order, the error sentence, the `--json` envelope
      //     — is unchanged; only the loop moved.
      //
      //     The count is read for the step LINE before the pass runs, so the
      //     line still precedes the work it announces on every path — including
      //     a rule that throws inside it.
      const packageEntries = artifactPackages(result.data as Record<string, unknown>);
      if (packageEntries.length > 0) {
        if (!flags.json) {
          printStep(`Running author-time rules per package (${packageEntries.length})...`);
        }
        const perPackage = runPerPackageAuthoringRules({
          command: 'build',
          parsed: result.data as Record<string, unknown>,
          unionFindings: findings,
          sduiManifest: jsxGate.sduiManifest,
          loweredHookRefs: lowering.loweredHookRefs,
          judgeFilter,
          summaryReadRefusal: engineSummaryReadRefusal,
        });
        const perPackageErrors: Array<{ package: string } & typeof ruleErrors[number]> =
          perPackage.errors;
        ruleAdvisories = [...ruleAdvisories, ...perPackage.advisories];
        if (perPackageErrors.length > 0) {
          if (flags.json) {
            await emitJson(
              {
                success: false,
                error: 'author-time rules failed for one or more packages',
                issues: perPackageErrors,
                warnings: warningsSoFar(),
                conversions: conversionNotices,
              },
              0,
              { compact: true },
            );
            this.exit(1);
          }
          // [#18780] Downstream of the append, so this flush carries the
          // per-package advisories too — the same list `warningsSoFar()` has
          // published on this exit's `--json` twin since #11772.
          printAdvisoriesOnce();
          console.log('');
          printError(
            `Author-time rules failed inside the artifact's packages (${perPackageErrors.length} issue${perPackageErrors.length > 1 ? 's' : ''})`,
          );
          printAuthoringRuleErrors(perPackageErrors, { remedy: JSON_FULL_LIST_REMEDY });
          this.exit(1);
        }
      }
      // [#18780] The continuing path — and the only one the summary line at
      // the foot of this command is reachable from. `ruleAdvisories` is
      // complete here on BOTH shapes: a stack with `packages[]` has just had
      // the survivors appended, and one without skips the block entirely and
      // arrives with the union list the summary already counted.
      printAdvisoriesOnce();

      // 3b-bis. [#14553] Navigation contributions whose `group` names no group
      //     in the target app. RUNS ON EVERY BUILD, artifact or not — the block
      //     above is skipped for a single-package stack, but a stack that
      //     declares an app AND contributes into it has the identical defect
      //     and `collectNavGroupInputs` reads it from the top-level manifest.
      //
      //     ⛔ REPORTS, NEVER REFUSES. The maintainer ruled option B: the
      //     runtime keeps relocating the items to the app's top level (the fold
      //     stays order-independent, contributions into optional groups keep
      //     working) and the failure becomes VISIBLE instead. Making this exit
      //     non-zero would be option A wearing a warning's clothes, and would
      //     narrow what `os build` accepts — which the ruling explicitly does
      //     not do.
      //
      //     A contribution whose target app is NOT in this compilation unit
      //     yields nothing: contributing into an app another artifact ships is
      //     the supported cross-artifact case, and is precisely why the merge
      //     is a read-time fold. Only the composed case can be judged here.
      navGroupWarnings = await findNavGroupDiagnostics(result.data as Record<string, unknown>);
      if (navGroupWarnings.length > 0 && !flags.json) {
        // [#39053] Two findings ride this list: a group the target app does not
        // declare (the items are RELOCATED to its top level), and a retired
        // group id a group took over through `renamedFrom` (the items land
        // there). Each gets its own headline, so neither reads as the other.
        // Told apart by shape, not by importing the code constant: a value
        // import here is a gate as far as the build/validate parity scan reads.
        const relocated = navGroupWarnings.filter((d) => 'relocated' in d);
        const renamed = navGroupWarnings.filter((d) => !('relocated' in d));
        if (relocated.length > 0) {
          console.log('');
          printWarning(
            `Navigation contributions aimed at a group the target app does not declare ` +
              `(${relocated.length}) — the items still install, RELOCATED to the app's top level`,
          );
          printBulletList(
            relocated.map((d) => `[${d.code}] ${d.message} Fix: ${d.fix}`),
            { noun: 'navigation-contribution diagnostic' },
          );
        }
        if (renamed.length > 0) {
          console.log('');
          printWarning(
            `Navigation contributions aimed at a retired group id (${renamed.length}) — ` +
              `the items land in the group that replaced it; name the new id`,
          );
          printBulletList(
            renamed.map((d) => `[${d.code}] ${d.message} Fix: ${d.fix}`),
            { noun: 'navigation-contribution diagnostic' },
          );
        }
      }

      // 3b-ter. [#18024] Permission sets declared under a name another package
      //     in this same artifact already owns. The RUNTIME door (#17516)
      //     refuses the write and says so at boot; this is the compile-time
      //     half of that ruling, behind the SAME predicate and the SAME
      //     sentence so the two cannot drift.
      //
      //     ⛔ REPORTS, NEVER REFUSES, and ⛔ does not change what is skipped.
      //     Refusing a foreign set is correct under ADR-0086 D4 and stays; the
      //     producer declares `severity: 'warning'` and the failure direction
      //     is CLOSED (the set is not installed, so nothing is over-granted).
      //     Exiting non-zero here would narrow what `os build` accepts, which
      //     is a different decision from the one this card carries.
      //
      //     Only the COMPOSED case can be judged: a name a package installed
      //     from some OTHER artifact owns is invisible without a database, and
      //     the same bound the nav check keeps one step above.
      permissionSetCollisionWarnings =
        await findPermissionSetNameCollisions(result.data as Record<string, unknown>);
      if (permissionSetCollisionWarnings.length > 0 && !flags.json) {
        console.log('');
        printWarning(
          `Permission sets declared under a name another package in this artifact owns ` +
            `(${permissionSetCollisionWarnings.length}) — at runtime the ENTIRE declared set is ` +
            `dropped, not merged (ADR-0086 D4)`,
        );
        printBulletList(
          await formatPermissionSetNameCollisions(permissionSetCollisionWarnings),
          { noun: 'permission-set collision diagnostic' },
        );
      }

      // 3b-iii. [ADR-0146 D2, #28643] The override write gate, at build time —
      //     the SAME call `os validate` makes at its step 3a-iii, over the
      //     walk `utils/override-declarations.ts` takes and the publish door's
      //     own judge (`judgeOverrideWrite`). Only the base's paired
      //     `<base>.custom` declares an override; a dependent's item bearing a
      //     name a package in its closure ships, and an `overrides` declaration
      //     the gate does not admit, are refused. Before this the build emitted
      //     such an artifact and the managed install or a publish door refused
      //     it later with the same judge; now the door that ships refuses it
      //     and writes no artifact.
      //
      //     Beside the dependency-range check below and ahead of every artifact
      //     write. The `--json` face is this command's failure envelope
      //     (`errors`, the rows `os validate --json` carries); the text face is
      //     `os validate`'s. No step line, as on `os validate`.
      const overrideRefusals = findOverrideDeclarationRefusals(result.data as Record<string, unknown>);
      if (overrideRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: overrideRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = overrideRefusals.length;
        console.log('');
        printError(`The publish door would refuse ${n} item${n > 1 ? 's' : ''} under the override write gate (ADR-0146 D2)`);
        printBulletList(
          overrideRefusals.map((r) => overrideRefusalLine(r)),
          { noun: 'override refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3b-iii-bis. [ADR-0146 D10, #28727] The `__c` extension-field
      //     reservation, at build time — the SAME call `os validate` makes at
      //     its step 3a-iv, over the walk `utils/extension-field-suffix.ts`
      //     takes and the save and install doors' own judge
      //     (`judgeExtensionFieldSuffix`): a field spelled `__c` only in a
      //     base's paired `.custom` package, and every
      //     `objectExtensions[].fields` key of a `.custom` pair suffixed. Before
      //     this the build emitted such an artifact and the marketplace install
      //     or a save or publish door refused it later with the same judge; now
      //     the door that ships refuses it and writes no artifact.
      //
      //     Beside the override gate above, ahead of every artifact write, with
      //     the same two faces: this command's failure envelope under `--json`
      //     (`errors`, the rows `os validate --json` carries), `os validate`'s
      //     text otherwise.
      const suffixRefusals = findExtensionFieldSuffixRefusals(result.data as Record<string, unknown>);
      if (suffixRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: suffixRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = suffixRefusals.length;
        console.log('');
        printError(`${n} field${n > 1 ? 's break' : ' breaks'} the \`__c\` extension-field reservation (ADR-0146 D10)`);
        printBulletList(
          suffixRefusals.map((r) => `${r.path} [${r.code}] ${r.message}`),
          { noun: 'extension-field refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3b-iii-bis-2. [ADR-0146 D10] An extended object's whole arrangement
      //     is the paired `.custom` package's, at build time — the SAME call
      //     `os validate` makes at its step 3a-iv-bis
      //     (`judgeExtensionArrangement`): `fieldGroups` or `relatedLists` on
      //     an `objectExtensions` entry of any other package is refused, with
      //     the prescription naming `place`, and no artifact is written.
      const arrangementRefusals = findExtensionArrangementRefusals(result.data as Record<string, unknown>);
      if (arrangementRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: arrangementRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = arrangementRefusals.length;
        console.log('');
        printError(`${n} object extension key${n > 1 ? 's declare' : ' declares'} an arrangement only a paired \`.custom\` package declares (ADR-0146 D10)`);
        printBulletList(
          arrangementRefusals.map((r) => `${r.path} [${r.code}] ${r.message}`),
          { noun: 'extension-arrangement refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3b-iii-bis-3. [ruling 7411414171 (B)] A validation rule a `.custom`
      //     package's extension adds ends in `__c` and carries no rule name
      //     another package of the artifact ships for the object — the SAME
      //     call `os validate` makes at its step 3a-iv-ter, the save door's own
      //     judge (`judgePairValidationRuleNames`); no artifact is written.
      const pairRuleRefusals = findPairValidationRuleNameRefusals(result.data as Record<string, unknown>);
      if (pairRuleRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: pairRuleRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = pairRuleRefusals.length;
        console.log('');
        printError(`${n} validation rule${n > 1 ? 's' : ''} a \`.custom\` package adds ${n > 1 ? 'are' : 'is'} named against the customer rule naming (\`__c\`, no package rule's name)`);
        printBulletList(
          pairRuleRefusals.map((r) => `${r.path} [${r.code}] ${r.message}`),
          { noun: 'validation-rule name refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3b-iii-bis-4. [#42788] An object extension that would stop people from
      //     signing up: a setting on a table the sign-in library writes that
      //     refuses the library's own row, or makes every new row collide.
      //     The SAME call `os validate` makes at its step 3a-v-ter; no artifact
      //     is written.
      const signUp = await findExtensionSignUpRefusals(result.data as Record<string, unknown>);
      extensionSignUpWarnings = signUp.warnings;
      if (signUp.refusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: signUp.refusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = signUp.refusals.length;
        console.log('');
        printError(`${n} object extension setting${n > 1 ? 's' : ''} refused on the sign-in tables`);
        printBulletList(
          signUp.refusals.map((r) => `${r.path} [${r.code}] ${r.message}`),
          { noun: 'extension refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }
      if (extensionSignUpWarnings.length > 0 && !flags.json) {
        console.log('');
        printWarning(`Object extension settings that may stop people from signing in or being created (${extensionSignUpWarnings.length})`);
        printBulletList(extensionSignUpWarnings.map((w) => `${w.path} ${w.message}`), { noun: 'extension warning(s)' });
      }

      // 3b-iii-ter. [#28893] Flow region shape (ADR-0031) is judged by the
      //     rule table at step 3b since #29049 (`flow-region-shape-invalid`),
      //     the same verdict `os validate` and `os lint` give.

      // 3b-iii-quater. [#29051] An undeclared top-level flow cycle (ADR-0044),
      //     at build time — the SAME call `os validate` makes at its step
      //     3a-vii: the engine's registration judge (`findUndeclaredFlowCycle`).
      //     Before this the build emitted a flow the engine then refused at
      //     boot; now the door that ships refuses it and writes no artifact.
      const cycleRefusals = findFlowCycleRefusals(result.data as Record<string, unknown>);
      if (cycleRefusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: cycleRefusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        const n = cycleRefusals.length;
        console.log('');
        printError(`The automation engine would refuse to register ${n} flow${n > 1 ? 's' : ''} for a cycle no back edge declares (ADR-0044)`);
        printBulletList(
          cycleRefusals.map((r) => `${r.path} [${r.code}] ${r.message}`),
          { noun: 'flow cycle refusal(s)', remedy: JSON_FULL_LIST_REMEDY },
        );
        this.exit(1);
      }

      // 3b-quater. ADR-0141 D2, author side — every `manifest.dependencies`
      //     range of the packages one install act would deliver, judged by the
      //     install's own predicate (`utils/dependency-range-check.ts`).
      //
      //     REFUSES exactly what the install refuses whatever the target
      //     environment holds — an unreadable range on an out-of-artifact
      //     entry, which no installed version can satisfy — so the artifact
      //     this would emit is one no environment installs. ⛔ The in-artifact
      //     findings (a sibling's version outside the range, or a co-delivered
      //     range or version that cannot be read) are ADMITTED by the install,
      //     which judges a co-delivered entry for presence only; they report,
      //     and exiting non-zero on them would narrow what `os build` accepts.
      const dependencyRanges = checkDependencyRanges(result.data);
      const dependencyRangeErrors = dependencyRanges.filter((d) => d.severity === 'error');
      dependencyRangeWarnings = dependencyRanges.filter((d) => d.severity !== 'error');
      if (dependencyRangeErrors.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: dependencyRangeErrors, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(
          `Dependency range check failed (${dependencyRangeErrors.length} issue${dependencyRangeErrors.length > 1 ? 's' : ''})`
            + ' — the install refuses every one of these',
        );
        for (const d of dependencyRangeErrors) console.log(chalk.red(`  ✗ ${formatDependencyRangeDiagnostic(d)}`));
        this.exit(1);
      }
      if (dependencyRangeWarnings.length > 0 && !flags.json) {
        console.log('');
        printWarning(
          `Dependency ranges inside this artifact the install does not judge (${dependencyRangeWarnings.length})`
            + ' — a package the same artifact delivers is checked for presence only',
        );
        printBulletList(dependencyRangeWarnings.map(formatDependencyRangeDiagnostic), { noun: 'dependency-range diagnostic' });
      }
      platformRangeWarnings = checkPlatformRanges(result.data);
      if (platformRangeWarnings.length > 0 && !flags.json) {
        console.log('');
        printWarning(`Platform ranges no install can read (${platformRangeWarnings.length})`);
        printBulletList(platformRangeWarnings.map(formatPlatformRangeDiagnostic), { noun: 'platform-range diagnostic' });
      }

      // [#48137] A package with upgrade scripts needs a platform that runs
      //     them. A range that admits none is refused; any other is
      //     raised in the artifact below.
      const scriptPlatform = requireUpgradeScriptPlatform(result.data as Record<string, unknown>);
      if (scriptPlatform.refusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, errors: scriptPlatform.refusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError('The stated platform range does not fit the upgrade scripts');
        for (const r of scriptPlatform.refusals) console.log(chalk.red(`  ✗ [${r.code}] ${r.path}: ${r.message}`));
        this.exit(1);
      }
      if (scriptPlatform.raised.length > 0 && !flags.json) {
        for (const line of scriptPlatform.raised) printInfo(`Upgrade scripts need a newer platform, so the artifact states it: ${line}`);
      }

      // 3c. [#3366] Installable-provider preflight. Every capability the app
      //     DECLARES in `requires: [...]` must have a provider resolvable in the
      //     active edition. A `requires` entry whose provider has NO installable
      //     version in this edition (e.g. `ai` → @objectstack/service-ai,
      //     cloud-only since ADR-0025) otherwise slips through to a generic
      //     `os start` crash. Absent-but-installable is a `pnpm add` hint.
      //
      //     Not a registry rule: it reads `node_modules`, not the stack.
      //
      //     [#22189] Read wherever the stack declares `requires`: its top
      //     level, or each `packages[]` body, naming the package. A
      //     multi-package `preserve` artifact carries `requires` only in its
      //     bodies, so a top-level read passed it with exit 0.
      if (!flags.json) printStep('Checking that every required capability has a provider installable in this edition...');
      const capPreflight = preflightDeclaredCapabilities({
        requires: (config as { requires?: unknown }).requires,
        packages: packageEntries,
        projectDir: path.dirname(absolutePath),
      });
      // [#11727] MAPPED HERE, once, and consumed by BOTH faces — the text block
      //     just below and the `--json` payload at the end of this command. The
      //     hints used to be rendered inside that print block, i.e. under
      //     `!flags.json`, so the payload could not reach them: computed, then
      //     discarded, for the one audience `--json` exists to serve. This is
      //     the same defect #11643 fixed one list over, and the same fix —
      //     hoist the formatting to the computation site so one list feeds both
      //     faces. `os validate --json` already maps to exactly this
      //     `{ token, message }` record beside its own preflight call, so
      //     mirroring it is what keeps the two commands from reporting
      //     different sets. One list cannot drift from itself.
      // An `enterprise` token whose package resolves but which no `plugins[]`
      // entry provides is enforced by nothing (`preflightProviderWiring`), the
      // same advisory `os validate` raises.
      const capWiring = await preflightProviderWiring({
        requires: (config as { requires?: unknown }).requires,
        packages: packageEntries,
        plugins: (config as { plugins?: unknown }).plugins,
        projectDir: path.dirname(absolutePath),
      });
      capProviderWarnings = [...capPreflight.warnings, ...capWiring].map((c) => ({
        token: c.token,
        message: renderCapabilityMessage(c),
      }));
      if (capPreflight.errors.length > 0) {
        if (flags.json) {
          await emitJson({
            success: false,
            error: 'capability provider preflight failed',
            issues: capPreflight.errors.map((c) => ({ token: c.token, message: renderCapabilityMessage(c) })),
            warnings: warningsSoFar(),
            conversions: conversionNotices,
          }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(`Capability provider check failed (${capPreflight.errors.length} issue${capPreflight.errors.length > 1 ? 's' : ''})`);
        for (const c of capPreflight.errors) {
          console.log(`  • ${renderCapabilityMessage(c)}`);
        }
        this.exit(1);
      }
      if (capProviderWarnings.length > 0 && !flags.json) {
        console.log('');
        for (const w of capProviderWarnings) {
          printWarning(w.message);
        }
      }

      // 3d. [#3786] Keys `ObjectSchema` / `FieldSchema` do not declare, and so
      //     drop silently on the way to storage. PRE-parse, since the parse is
      //     what strips them. `defineStack` already warns for configs authored
      //     through it; this covers the ones that skip it (`strict: false`;
      //     a plain-object default export no longer gets this far — step 1a
      //     refuses it) and would otherwise emit an artifact with the key
      //     quietly gone. Advisory, never fatal.
      //
      //     [#11643] FORMATTED HERE, once, and consumed by BOTH faces — the
      //     text block just below and the `--json` payload at the end of this
      //     command. The findings used to be formatted inside that print
      //     block, i.e. under `!flags.json`, which made them structurally
      //     unreachable for the payload: computed, then discarded, for the one
      //     audience `--json` exists to serve. `os validate --json` had this
      //     exact defect and fixed it this exact way —
      //     `.map(formatUnknownAuthoringKey)` at the computation site, beside
      //     its own `normalized` — so hoisting the formatting rather than
      //     restating it at the payload is what keeps the two faces from
      //     reporting different sets. One list cannot drift from itself.
      //
      //     [#22238] The item walk reads the package-union stack, as
      //     `os validate`'s does; the stack-key lint stays on the envelope.
      //     See `validate.ts` step 2 for why each.
      unknownKeyWarnings = [
        ...lintUnknownStackKeys(normalized as Record<string, unknown>, ObjectStackDefinitionSchema),
        ...lintUnknownAuthoringKeys(authoringRuleUnionStack(normalized as Record<string, unknown>), ObjectStackDefinitionSchema),
      ].map(formatUnknownAuthoringKey);
      if (unknownKeyWarnings.length > 0 && !flags.json) {
        printWarning(`Undeclared authoring keys (${unknownKeyWarnings.length}) — dropped at load; reported here, never refused`);
        // [#11642] The header already states the true total, so before this
        // notice the block printed two numbers that disagreed and explained
        // neither. The pointer resolves because #11643 put this exact list
        // into the `--json` payload (`warnings`) a few lines below; it would
        // have been a dead end before that landed.
        //
        // [#11772] …and it resolves on EVERY exit now, which is what makes the
        // pointer above unconditional. It used to resolve on the SUCCESS exit
        // alone: `warnings` lived in the terminal payload, so a build that
        // failed at a LATER gate (access matrix 3e, package docs 3f, the
        // runtime bundle, or a throw) emitted that gate's failure payload and
        // none of those carried this list — the author was told to re-run with
        // `--json` and got a payload without the withheld keys in it. Every
        // `emitJson` exit reads `warningsSoFar()`, so this list now survives
        // whichever later gate stops the run. ⛔ If a tenth exit is added, it
        // carries the lists too, or this pointer goes back to being a claim
        // that holds in one branch only — the same shape as the silence
        // #11642 was about. `build-json-failure-warnings.e2e.test.ts` pins it.
        printBulletList(unknownKeyWarnings, {
          noun: 'undeclared authoring key(s)',
          remedy: JSON_FULL_LIST_REMEDY,
        });
      }

      // 3e. [ADR-0090 D6] Access-matrix snapshot gate. Opt-in per app: when
      //     `access-matrix.json` sits next to the config, the (permission set
      //     × object) capability matrix derived from THIS build must match it
      //     — a drift fails the build with a SEMANTIC diff ("'crm_admin'
      //     gains delete on 'crm_lead'") until the snapshot is updated via
      //     --update-access-matrix. An unchanged matrix auto-passes, so the
      //     gate costs nothing until someone changes who-can-do-what.
      //
      //     Not a registry rule: it reads (and with the flag, writes) a file
      //     next to the config rather than answering a question about the stack.
      {
        const matrixPath = path.join(path.dirname(absolutePath), 'access-matrix.json');
        const currentMatrix = buildAccessMatrix(result.data as Record<string, unknown>);
        if (flags['update-access-matrix']) {
          // Unconditional write — creates or refreshes the snapshot.
          fs.writeFileSync(matrixPath, JSON.stringify(currentMatrix, null, 2) + '\n');
          if (!flags.json) printStep(`Access matrix snapshot written to ${path.relative(process.cwd(), matrixPath)} (ADR-0090 D6) — review the diff.`);
        } else {
          // Single read attempt (no exists-then-read TOCTOU): a missing file
          // means the app has not opted into the gate; an unreadable/corrupt
          // one is treated as empty so the drift report shows every entry.
          let committedRaw: string | null = null;
          try { committedRaw = fs.readFileSync(matrixPath, 'utf8'); } catch { committedRaw = null; }
          if (committedRaw !== null) {
            if (!flags.json) printStep('Checking access-matrix snapshot (ADR-0090 D6)...');
            let committed: any = { version: 1, entries: [] };
            try { committed = JSON.parse(committedRaw); } catch { /* corrupt = empty */ }
            const drift = diffAccessMatrix(committed, currentMatrix);
            if (drift.length > 0) {
              if (flags.json) {
                await emitJson({ success: false, error: 'access matrix drift', changes: drift, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
                this.exit(1);
              }
              console.log('');
              printError(`Access matrix drift (${drift.length} change${drift.length > 1 ? 's' : ''}) — capability changes must be reviewed`);
              // [#11642] `--json` on this same exit publishes the whole diff
              // as `changes`, so the pointer resolves for this list too.
              printBulletList(drift, {
                noun: 'access-matrix change(s)',
                remedy: JSON_FULL_LIST_REMEDY,
              });
              console.log(chalk.dim('  If intended, re-run with --update-access-matrix and commit the snapshot — its diff IS the review artifact.'));
              this.exit(1);
            }
          }
        }
      }

      // 3f. Package docs (ADR-0046): compile flat `src/docs/*.md` into
      //     `docs: DocSchema[]` and lint the combined set (flatness,
      //     namespace-prefixed names, MDX/image ban, same-package link
      //     resolution). Errors fail the build — the artifact is the
      //     publish unit, so this IS the publish lint for docs.
      //
      //     Not a registry rule: it reads `src/docs/` off disk, and the docs it
      //     collects there are an INPUT to the artifact, not just a check.
      //
      // [#18432] The step line is printed AFTER the call and carries the count.
      //     Printed before it, the line announced a collection the build had
      //     not performed yet, so a run that collected NOTHING — an empty or
      //     absent `src/docs/`, or a docs directory that moved into a package
      //     under an ADR-0130 layout — emitted the same reassuring sentence as
      //     a run that collected four documents. Reporting the count is what
      //     makes the two runs distinguishable; the ordering is what makes the
      //     count available to report.
      //
      // [#18431] The count is the whole collection, per-package sets included.
      //     Those docs do not join `docs` — they go to the body of the package
      //     that owns them (ADR-0130 D4 option B) — so counting only the
      //     top-level array would re-create exactly the defect above one layer
      //     down: a build that read four package docs announcing `0 collected`.
      //     The parenthetical is added only when there ARE package docs, so a
      //     single-package build's line is unchanged.
      const docsResult = collectAndLintDocs(absolutePath, result.data as Record<string, unknown>);
      const packageDocCount = docsResult.packageDocs.reduce((n, set) => n + set.docs.length, 0);
      if (!flags.json) {
        printStep(
          `Collecting package docs (ADR-0046)... ${docsResult.docs.length + packageDocCount} collected`
          + (packageDocCount > 0
            ? ` (${packageDocCount} from ${docsResult.packageDocs.length} package director${docsResult.packageDocs.length === 1 ? 'y' : 'ies'})`
            : ''),
        );
      }
      const docErrors = docsResult.issues.filter((i) => i.severity === 'error');
      // [#11727] Consumed by BOTH faces — the text block below and the `--json`
      //     payload. Only the text block read it before, so the advisories were
      //     computed and then dropped for `--json`, exactly as the #3366 hints
      //     above were. Carried into the payload as the ISSUE RECORDS
      //     themselves, unmapped, because that is what `os validate --json`
      //     ships (`warnings: [..., ...docWarnings, ...]` over the same
      //     `collectAndLintDocs` output) — the text face's `path: message`
      //     rendering is a text-face concern and stays here.
      //
      //     `severity === 'warning'` and validate's `severity !== 'error'`
      //     select the same set: `DocIssue.severity` is `'error' | 'warning'`,
      //     so there is no third value for the two spellings to disagree about.
      docWarnings = docsResult.issues.filter((i) => i.severity === 'warning');
      if (docErrors.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, error: 'docs validation failed', issues: docErrors, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(`Package docs validation failed (${docErrors.length} issue${docErrors.length > 1 ? 's' : ''})`);
        // [#11642] `--json` on this same exit publishes them all as `issues`.
        printDocIssueErrors(docErrors, { remedy: JSON_FULL_LIST_REMEDY });
        this.exit(1);
      }
      if (docWarnings.length > 0 && !flags.json) {
        console.log('');
        for (const w of docWarnings) {
          printWarning(`${w.path}: ${w.message}`);
          console.log(chalk.dim(`    rule: ${w.rule}`));
        }
      }

      // 4. Generate Artifact
      if (!flags.json) printStep('Writing artifact...');
      const output = flags.output!;
      const artifactPath = path.resolve(process.cwd(), output);
      const artifactDir = path.dirname(artifactPath);

      if (!fs.existsSync(artifactDir)) {
        // Bounded (#23858): an `--output` directory that can never be made is
        // refused at once with the OS's code and the path, never a loop.
        makeDirectorySync(artifactDir);
      }

      const finalBundle: Record<string, unknown> = { ...scriptPlatform.stack };
      // `demoStaff` never reaches the artifact. Each entry is an account that
      // can SIGN IN with the development seed password, so the list is a
      // development fixture of the source tree: `os dev` hands it to
      // plugin-auth off the config it loads, and the artifact a deployment
      // boots carries no `demoStaff` to hand over. Removed here, at the one
      // place the artifact is written, rather than at each reader: a key that
      // is absent cannot be read by a reader nobody remembered. (The runtime
      // module, when one is written, bundles the authored config's CODE for
      // its callables, so the declaration's text travels there as `data` and
      // `devLogins` do; the module exports only `functions` and `meta`, so no
      // boot can read the list out of it.)
      delete finalBundle.demoStaff;
      // `devPlugins` never reaches the artifact either, for the same reason:
      // it is the list `os serve --dev` / `os dev` add to the boot, read off
      // the config it loads (`stackBootPlugins`), and nothing that boots or
      // installs the artifact loads it. Left in, `os package publish` and
      // `os deploy` (which read this file) carried a development-only load
      // list into a target, and a restriction profile had to read it as code.
      delete finalBundle.devPlugins;
      // [#18431] Docs read out of `src/<pkg>/docs/` attach to the body of the
      //     package that owns them — `packages[i].manifest`, ADR-0130 D4 option
      //     B — and ⛔ never to the top level, which is the maintainer's ruling
      //     (batch #147 item 4) and also what keeps ownership readable: the
      //     load path REGISTERS each body — `manifest.register()` ->
      //     `resolveArtifactPackageOrder` -> `registerApp(body)` ->
      //     `registerMetadataCollections` over `METADATA_ARRAY_KEYS`, which
      //     carries `docs` — so a doc on a body is served under that package
      //     and a flattened copy would buy nothing while destroying the
      //     attribution.
      // [#22190] The stack's own flat `src/docs/` follows the same rule one
      //     step up: on a multi-package artifact it rides the body of the
      //     package that owns the artifact's manifest, because that artifact's
      //     top level is no package's body and the metadata door warns about
      //     every item it finds there. With no `packages[]` the top level IS
      //     the one package, so it stays there. `placeCollectedDocs` makes both
      //     choices; it hands back the very `docs` array and `packages` value
      //     when it moves nothing, so a single-package stack serializes from
      //     the same references as before.
      const placed = placeCollectedDocs(finalBundle, docsResult);
      if (placed.docs.length > 0) {
        finalBundle.docs = placed.docs;
      }
      if (placed.packages !== finalBundle.packages) {
        finalBundle.packages = placed.packages;
      }

      // 4a-0. [#27259] Seed record VALUES, judged by the insert write's own
      //     value verdict — the gate `os validate` runs at its step 3d-bis. A
      //     value the seed load refuses fails the build here, with the load's
      //     code and sentence, rather than a row at boot.
      const seedValueIssues = judgeSeedRecordValues(finalBundle);
      if (seedValueIssues.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, error: 'seed record values refused', issues: seedValueIssues, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(`Seed record values the seed load refuses (${seedValueIssues.length} issue${seedValueIssues.length > 1 ? 's' : ''})`);
        for (const issue of seedValueIssues) console.log(chalk.red(`  ✗ ${issue.location}: ${issue.message} (${issue.code})`));
        this.exit(1);
      }

      // 4a-0-bis. [#35653] Seed RECORDS the seed load refuses — a record its
      //     own validation rule refuses, and (#35486) a keyed record with a
      //     blank key field — the gate `os validate` runs at its step 3d-quater,
      //     with the write path's own evaluator. Each such record fails the
      //     build here, naming the record and the rule, rather than being
      //     dropped at boot.
      const seedRowStack = authoringRuleUnionStack(finalBundle);
      const seedRows = judgeSeedRowRefusals({
        datasets: datasetsOf(finalBundle),
        stack: seedRowStack,
        evaluateValidationRules,
        resolveTenantFieldName,
      });
      if (seedRows.refusals.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, error: 'seed records refused', issues: seedRows.refusals, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        // One line per refusal; the heading counts records (a record two rules refuse is one record).
        const n = new Set(seedRows.refusals.map((refusal) => refusal.location)).size;
        console.log('');
        printError(`Seed records the seed load refuses (${n} record${n > 1 ? 's' : ''})`);
        for (const refusal of seedRows.refusals) console.log(chalk.red(`  ✗ ${refusal.location}: ${refusal.message}`));
        this.exit(1);
      }
      const seedPairsNotJudged = seedRowPairsNotJudged(seedRows);
      if (seedPairsNotJudged > 0 && !flags.json) {
        console.log(chalk.dim(
          `  ${seedPairsNotJudged} seed record × validation rule pair(s) not judged here: the rule reads a value ` +
            'the load decides (a reference, a default, a formula or roll-up, a hook, the stored row); the load still judges them',
        ));
      }

      // 4a. [#25779] The files seed records name with `seedFile(path)`, read
      //     relative to the directory holding the config — the gate
      //     `os validate` runs too — then written into their datasets'
      //     `files` maps. The artifact is what every boot loads, so the bytes
      //     travel with the seed; a path that names no file fails the build
      //     here rather than a row at boot.
      const seedFiles = collectSeedFiles(absolutePath, finalBundle);
      if (seedFiles.issues.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, error: 'seed file bundling failed', issues: seedFiles.issues, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(`Seed file bundling failed (${seedFiles.issues.length} issue${seedFiles.issues.length > 1 ? 's' : ''})`);
        for (const issue of seedFiles.issues) console.log(chalk.red(`  ✗ ${issue.location}: ${issue.message}`));
        this.exit(1);
      }
      placeSeedFiles(seedFiles);
      if (seedFiles.files > 0 && !flags.json) {
        printStep(`Bundling seed files... ${seedFiles.files} file${seedFiles.files === 1 ? '' : 's'} (${(seedFiles.bytes / 1024).toFixed(1)} KB)`);
      }

      // 4a-bis. The OpenAPI document a `provider: 'openapi'` connector names
      //     by package-relative file (ADR-0097), read relative to the
      //     directory holding the config and carried in the artifact as the
      //     inline document. An installed artifact has no package directory —
      //     the runtime it is installed into caches the JSON alone — so a
      //     reference left as a path resolves against that runtime's own root
      //     and names nothing. A path that names no file fails the build here
      //     rather than the instance after install.
      const connectorSpecs = collectConnectorSpecFiles(absolutePath, finalBundle);
      if (connectorSpecs.issues.length > 0) {
        if (flags.json) {
          await emitJson({ success: false, error: 'connector spec file bundling failed', issues: connectorSpecs.issues, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
          this.exit(1);
        }
        console.log('');
        printError(`Connector spec file bundling failed (${connectorSpecs.issues.length} issue${connectorSpecs.issues.length > 1 ? 's' : ''})`);
        for (const issue of connectorSpecs.issues) console.log(chalk.red(`  ✗ ${issue.location}: ${issue.message}`));
        this.exit(1);
      }
      placeConnectorSpecFiles(connectorSpecs);
      if (connectorSpecs.files > 0 && !flags.json) {
        printStep(`Bundling connector spec files... ${connectorSpecs.files} document${connectorSpecs.files === 1 ? '' : 's'} (${(connectorSpecs.bytes / 1024).toFixed(1)} KB)`);
      }

      // 4b. Bundle handler functions into `<artifactDir>/objectstack-runtime.{hash}.mjs`
      //     and stamp the relative path into the JSON so the runtime can
      //     dynamic-import it at boot. `runtimeModule` is part of the
      //     declared protocol (see ObjectStackDefinitionSchema) so a
      //     follow-up safeParse of the artifact preserves it.
      let runtimeBundle: { outputFileName: string; hash: string; size: number } | null = null;
      if (lowering.count > 0) {
        // New default: auto-skip the legacy bundle when every callable is
        // body-only (the metadata is fully self-describing). The bundle is
        // emitted only when (a) some callable still needs it, or (b) the user
        // explicitly opted in via --runtime-bundle.
        //
        // (a) is `bodylessCallables` being non-empty: the list `--strict-body`
        // counts, one row per callable the module has to carry. ⛔ Never
        // decide it from `count - bodyExtracted` again. `count` is per
        // callable and `bodyExtracted` per lowered slot, so a callable lowered
        // at two slots (a handler shared by two hooks, or the same hook at the
        // top level and in a `packages[i].manifest` body) cancelled a
        // `functions` entry beside it: the module was skipped and the entry
        // shipped with no implementation, at exit 0. Every extraction refusal
        // is a row of this list, so the warnings need no second term here.
        const bodyless = lowering.bodylessCallables;
        const needsBundle = bodyless.length > 0;
        const forceBundle = flags['runtime-bundle'];
        const strictNoBundle = flags['no-runtime-bundle'];

        if (strictNoBundle && needsBundle) {
          // Legacy strict mode: explicit --no-runtime-bundle fails loudly
          // when any callable still requires the bundle. Preserved so CI
          // pipelines can guard against accidental regressions.
          const msg = `--no-runtime-bundle requires every callable to have a metadata body (${bodyless.length} missing, ${refusedCallables.length} extraction warning(s)). Re-run with --strict-body to see details, or omit --no-runtime-bundle.`;
          if (flags.json) {
            await emitJson({ success: false, error: msg, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
            this.exit(1);
          }
          console.log('');
          printError(msg);
          this.exit(1);
        }

        if (!needsBundle && !forceBundle) {
          if (!flags.json) printStep(`Skipping legacy runtime bundle (all ${lowering.count} callables are body-only)`);
          // Drop any previously emitted bundle so the artifact dir doesn't carry stale code.
          cleanupOldRuntimeBundles(artifactDir, '');
        } else {
          if (!flags.json) printStep(`Bundling ${lowering.count} handler${lowering.count === 1 ? '' : 's'}...`);
          try {
            runtimeBundle = await buildRuntimeBundle({
              sourceConfigPath: absolutePath,
              callables: lowering.functions,
              loadedConfig: config,
              outputDir: artifactDir,
            });
            finalBundle.runtimeModule = `./${runtimeBundle.outputFileName}`;
            cleanupOldRuntimeBundles(artifactDir, runtimeBundle.outputFileName);
          } catch (err: any) {
            if (flags.json) {
              await emitJson({ success: false, error: `runtime bundle failed: ${err.message}`, warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
              this.exit(1);
            }
            // The `✗` line below is this refusal's one rendering. It used to end
            // in `this.error(err.message)`, which has oclif's entry point render
            // the same message again as an `Error:` block on stderr; `this.exit(2)`
            // raises the same signal with the status `this.error` raised, and
            // renders nothing.
            console.log('');
            printError(`Runtime bundle failed: ${err.message}`);
            this.exit(2);
          }
        }
      }

      const jsonContent = JSON.stringify(finalBundle);
      fs.writeFileSync(artifactPath, jsonContent);
      writeBodyMaps(artifactPath, loaded.handlerBundling.bundled);

      const sizeKB = (jsonContent.length / 1024).toFixed(1);
      const stats = collectMetadataStats(config);

      // Protocol drift advisory (non-blocking): installed platform outside the
      // app's declared `engines.protocol` range → point at the migration guide.
      const protocolGap = checkProtocolVersionGap((config as { manifest?: unknown }).manifest);

      if (flags.json) {
        await emitJson({
          success: true,
          output: artifactPath,
          size: jsonContent.length,
          handlersBundled: lowering.count,
          runtimeModule: runtimeBundle?.outputFileName ?? null,
          runtimeModuleSize: runtimeBundle?.size ?? 0,
          // The whole registry's advisory set, in the shape `os validate --json`
          // reports. This key used to carry the widget rule's warnings alone —
          // one gate out of the twenty-odd that raise them.
          //
          // [#11643] …and then, still, only the RULE advisories: the #3786
          // undeclared-authoring-key findings were computed above and dropped,
          // so a CI consumer reading `warnings` off this command saw a strictly
          // smaller set than the same consumer reading it off
          // `os validate --json` on the same tree — missing exactly the "your
          // key was dropped at load" members. Two costs, both real: the machine
          // faces of two commands disagreed about one class of warning, and
          // #11529's truncation notice points the reader at `--json` "for the
          // full list", which was true of one advisory list and false of the
          // other.
          //
          // MIXED BY DESIGN, because that is what parity means here. This list
          // now carries the rule advisories as RECORDS and the undeclared-key
          // findings as formatted STRINGS — byte-for-byte the shape
          // `os validate --json` has shipped since it fixed this on its own
          // face (`warnings: [...ruleAdvisories, ...docWarnings,
          // ...unknownKeyWarnings, …]`, likewise a heterogeneous list). The
          // homogeneity this key used to have was not a contract; it was the
          // symptom of the omission.
          //
          // [#11727] …and then, still, two lists short of parity: the #3366
          // capability-provider hints and the ADR-0046 package-docs advisories
          // were computed above and dropped under the same `!flags.json` guard
          // the undeclared-key findings used to sit behind. Same defect, same
          // audience, fourth instance in these two files. A CI consumer reading
          // `warnings` off `os build --json` saw `[]` for a stack whose
          // `requires` names an unknown capability token and whose shipped doc
          // has unreadable frontmatter — while the same consumer reading
          // `os validate --json` on that same tree saw both.
          //
          // ORDER AND SHAPE MIRROR `os validate --json` rather than being
          // chosen here: that payload reads `[...ruleAdvisories, ...docWarnings,
          // ...unknownKeyWarnings, ...capProviderWarnings, ...structuralWarnings]`,
          // and this is that list minus its last member. Doc advisories ride as
          // ISSUE RECORDS and capability hints as `{ token, message }` records,
          // which is what validate ships for each — so a consumer reads one
          // shape per class from either command rather than learning two.
          //
          // `structuralWarnings` is ABSENT ON PURPOSE, and it is not this
          // omission's fourth sibling: `os validate` computes those four from
          // `collectMetadataStats`, and `os compile` never computes them at all
          // (this file has no "No objects defined" / "may not do much" string,
          // in any face). That makes it a MISSING COMPUTATION rather than a
          // dropped list — and whether a command that writes an artifact should
          // advise "No apps or plugins defined" is a judgment, not a mechanical
          // port. Measured on #11727 (this change) and split out as #11896,
          // which is where that judgment is made — deliberately NOT this card,
          // which #11727 closes.
          warnings: warningsSoFar(),
          // [#10678] Body-extraction failures that made a callable fall back to
          // the legacy .mjs bundle. A SEPARATE key on purpose, and the reason is
          // parity too — the opposite way round from `unknownKeyWarnings` just
          // above. `{origin,reason}` extraction records have NO counterpart in
          // `os validate --json`: that command lowers too since #16544 but
          // EMITS nothing, so it surfaces no extraction record and there is
          // no cross-command list for these to join, and folding a shape only
          // ONE command can ever emit into the shared key would teach consumers
          // a shape the other command never ships. The undeclared-key findings
          // are the mirror case — validate already carries them, in `warnings`,
          // so that is where build has to carry them too. Empty array when every
          // callable lowered cleanly, so a CI consumer can read the key
          // unconditionally.
          bodyExtractionWarnings: lowering.bodyExtractionWarnings,
          // Same key `os validate --json` uses, so a CI consumer reads one shape
          // from either command rather than learning two.
          conversions: conversionNotices,
          // [#14261] Renamed from the retired `specVersion*` spelling: one
          // axis, one name. The axis itself moved to
          // `manifest.engines.protocol` in #13860; the published key name
          // follows it here. Value shape unchanged. See validate.ts.
          protocolVersionGap: protocolGap,
          stats,
          duration: timer.elapsed(),
        }, 0, { compact: true });
        return;
      }

      // 5. Summary
      console.log('');
      printSuccess(`Build complete ${chalk.dim(`(${timer.display()})`)}`);
      // The two counts add up to the list above, and an `info` finding is not
      // counted as a warning: it was printed under `ℹ` and asks for nothing.
      const infoFindings = ruleAdvisories.filter((f) => f.severity === 'info').length;
      const warningFindings = ruleAdvisories.length - infoFindings;
      if (warningFindings > 0) {
        printWarning(`${warningFindings} author-time warning(s) — see above`);
      }
      if (infoFindings > 0) {
        printInfo(`${infoFindings} author-time note(s) — see above`);
      }
      if (refusedCallables.length > 0) {
        // [#10678] Repeat the tally in the summary: the detail printed before the
        // parse, and a long build scrolls it away. Same number as that detail.
        printWarning(
          `${refusedCallables.length} handler(s) bundled instead of lowered to a metadata body — see above`,
        );
      }
      console.log('');
      printMetadataStats(stats);
      console.log('');
      printKV('Artifact', `${output} ${chalk.dim(`(${sizeKB} KB`)})`);
      if (runtimeBundle) {
        const runtimeKB = (runtimeBundle.size / 1024).toFixed(1);
        printKV(
          'Runtime',
          `${path.join(path.dirname(output), runtimeBundle.outputFileName)} ${chalk.dim(`(${runtimeKB} KB, ${lowering.count} handler${lowering.count === 1 ? '' : 's'})`)}`,
        );
      }
      for (const notice of builtSizeNotices(finalBundle)) printWarning(notice);
      if (protocolGap) {
        console.log('');
        console.log(chalk.yellow(`  ⚠ ${protocolGap.message}`));
        console.log(chalk.dim(`      → ${protocolGap.hint}`));
      }
      console.log('');

      // A package in the local dev database that this artifact does not
      // carry is left behind by it: a Studio customization (ADR-0146 D2: it
      // lives in `<base>.custom`, in the database) or a package built in
      // Studio, under its own id. Said once, on `os build` only — the command
      // a deployment runs; `os dev` compiles through `os compile` on every
      // boot and rebuild, where it would be noise.
      if (this.reportsLocalCustomizations) {
        const notice = localCustomizationNotice(
          await readLocalCustomizations({ projectRoot: process.cwd(), artifact: finalBundle, artifactPath }),
        );
        if (notice.length > 0) {
          printWarning(notice[0]);
          for (const line of notice.slice(1)) console.log(chalk.dim(`      ${line}`));
          console.log('');
        }
      }

      if (this.printsNextStep) {
        console.log(chalk.cyan(`  ${BUILD_NEXT_STEP}`));
        console.log('');
      }

    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) {
        // [#20583] The ADR-0087 D2 conversions a stack PRODUCER applied before
        // it REFUSED — `os validate`'s catch-all fold, one door over, for the
        // same reason: a refusing `defineStack` / `composeStacks` returns no
        // stack, so step 1b never ran, and the producer stamps what it had
        // applied on the ADR-0112 refusal it throws. `stackConversionsOf`
        // answers `[]` for any other throw. ⛔ Folded, never recomputed, never
        // read off stderr. Cannot double-count: this command calls no producer
        // itself, so only the config module's load can raise a stamped
        // refusal, and a throwing load precedes both other fillers of this list.
        conversionNotices.push(...stackConversionsOf(error));
        await emitJson({ success: false, error: error.message, ...errorCodeFields(error), warnings: warningsSoFar(), conversions: conversionNotices }, 0, { compact: true });
        this.exit(1);
      }
      // [#18780] The one window the three flushes above do not cover: a throw
      // between step 3b's split and step 3b-ii's append — a rule throwing
      // inside the per-package pass. The inline call this replaced had already
      // rendered the union list by then, so flushing here keeps that path's
      // output rather than shortening it. Every other throw on this face is
      // downstream of a flush and the guard makes this a no-op; a throw
      // upstream of step 3b finds the list empty and renders nothing.
      printAdvisoriesOnce();
      // [#15547] `resolveConfigPath()` already wrote its refusal and hint lines
      // to stderr before throwing, so this face has nothing left to render —
      // and an oclif `this.error()` here is NOT a no-op for it: it re-renders
      // the same sentence as an `›   Error:` block AND raises this face's exit
      // status from 1 to 2. Measured on the published entry, `os compile
      // ./missing.ts` (and `os build`, which inherits this catch): exit 2 with
      // 483 stderr bytes, where the other eight faces answer exit 1 with 296.
      // `this.exit(1)` throws the ExitError the `--json` branch already relies
      // on, so the status and the bytes both stay where they were.
      if (isReportedError(error)) this.exit(1);
      // Any other failure is rendered here, once, by `printError`, and ends in
      // `this.exit(2)`: the status the `this.error()` that stood here raised
      // (its entry-point `Error:` block was the same sentence a second time).
      console.log('');
      printError(error.message || String(error));
      this.exit(2);
    }
  }
}

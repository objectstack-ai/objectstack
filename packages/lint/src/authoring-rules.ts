// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The author-time rule registry — WHICH rules each authoring surface runs,
 * declared as data, with a written reason for every narrowing (#4409, #4463).
 *
 * Lives in `@objectstack/lint` (not the CLI) since #4463: the CLI is one
 * CONSUMER of this table, not its home. The runtime metadata write path
 * (`saveMetaItem` / `publishMetaItem` — the Studio, REST `/meta` and MCP door)
 * is the other, and it reads the same array through `./runtime.js`. That is the
 * whole point: a shared core plus N gates, never N rule engines.
 *
 * ## Why this exists
 *
 * Each of the three authoring commands grew its own import list and its own
 * call site per rule. Nothing connected them, so "which rules run here?" was
 * answerable only by reading three 800-line files and diffing them by eye — and
 * the answer drifted every time a rule landed. At the point this registry was
 * written, 23 of the 26 hand-wired rules ran on some strict subset of the three,
 * and nine of those could emit `severity: 'error'`. The worst direction was not
 * the obvious one: `os build` was the WEAKEST of the three gates, so it emitted
 * an artifact for stacks `os validate` or `os lint` refuses. A flow whose
 * expression approver does not parse (`approval-expression-invalid`, an `error`)
 * built and published green — only `os lint` stopped it, and CI usually runs the
 * other two.
 *
 * That failure mode had already been fixed four times, one instance at a time:
 * the reference-integrity suite (#3583 §5 D5), the four CLI-local authoring
 * lints that ran on `build` alone (#3782), `validateReadonlyFlowWrites` missing
 * from `lint` (#4384/#4394), and the wiring guard that followed (#4402). Each
 * repair removed an instance and left the MODE — a rule's command coverage was
 * whatever its author remembered to type, and forgetting was silent. This file
 * replaces "remembering" with a table, and the guard in
 * `authoring-rule-wiring.test.ts` makes a narrowing an explicit,
 * reasoned edit instead of an omission.
 *
 * ## The invariant
 *
 * **Any rule that can emit `error` runs on all three commands.** A gate is only
 * as strong as the weakest command an author or CI happens to run, so a gating
 * rule with partial coverage is not a stricter check — it is a coin flip.
 *
 * #4463 is the same sentence one layer out: the three commands are three doors
 * in ONE wall, and the runtime metadata write path is a fourth wall with no
 * door at all. A tenant editing in Studio, a REST `/meta` PUT and an MCP/AI
 * author all reach `saveMetaItem`, which ran a per-type Zod `safeParse` and
 * nothing else — so the very stack `os build` refuses walked in through the
 * only door most tenants have. {@link AuthoringRule.surfaces} is what makes
 * "which rules run at that door?" a table entry rather than a second wiring
 * list, and `authoring-rule-wiring.test.ts` ratchets it exactly as it ratchets
 * the three commands.
 *
 * An `advisory` rule (never emits `error`) MAY be scoped to fewer commands, but
 * only with a `scopeReason` recorded here. The distinction that matters is not
 * cost, it is consequence: a missing advisory costs the author a hint, a missing
 * gate ships broken metadata.
 *
 * Cost, as it turns out, argues for almost nothing. The heavy dependencies
 * (`typescript` ~9 MB, `sucrase` ~1.5 MB) are already lazy and load only when a
 * stack actually carries the metadata that needs them — a contract pinned by
 * `@objectstack/lint`'s `lazy-deps.test.ts`. `validateReactPageProps`, the
 * heaviest rule of the set, has run on all three commands as a suite member
 * since #4340 without anyone noticing a cost. So `os lint` stays light on the
 * stacks that do not use those surfaces, whether or not the rules are wired.
 *
 * ## Adding a rule
 *
 * Append one entry here. It reaches all three commands at once and nothing else
 * needs editing. Do NOT import the rule into a command file — the wiring guard
 * fails on a direct import, because that is precisely how a rule ends up running
 * on two commands out of three.
 *
 * Then answer the fourth-door question in the same edit: does it belong on
 * `surfaces: ['cli', 'runtime-publish']`? Say yes (with `runtimeTypes`) or say
 * why not (with `surfaceReason`). There is no third option — the guard rejects
 * an entry that answers neither, which is the whole mechanism: #4409 was
 * "nobody wrote down which commands", #4463 was "nobody wrote down which
 * doors", and both were invisible until someone measured.
 *
 * ## What is NOT in here
 *
 * This registry covers the rules the three commands SHARE. Two neighbouring
 * families are deliberately outside it, and the guard's ratchet lists them by
 * name so the boundary stays a decision rather than an oversight:
 *
 * - **`os lint`'s own style rubric** (snake_case names, missing labels, the
 *   data-model best-practice sweep, docs, i18n coverage). Its `error` severity
 *   is a LINT verdict, not a publish gate — `os build` has never rejected a
 *   camelCase object name and making it do so is a product decision, not a
 *   wiring fix.
 * - **Gates that need more than the stack** — the capability-provider preflight
 *   (reads `node_modules`), package docs (reads `src/docs/`), the access-matrix
 *   snapshot (reads/writes a file next to the config). They are I/O, not pure
 *   metadata rules, and each is wired where its input exists.
 */

// Imported per-module, never through `./index.js`: the barrel would make this
// file a cycle partner of its own package entry, and the runtime surface
// (`./runtime.js`) needs a graph it can reason about rule by rule.
import { EXPRESSION_INVALID, runStackExpressionPasses } from './validate-expressions.js';
import { validateListViewMode } from './validate-list-view-mode.js';
import { validateFunctionalCompleteness } from './validate-functional-completeness.js';
import { validateManagedApiMethods } from './validate-managed-api-methods.js';
import { transferCascadeFindings } from './validate-transfer-cascades.js';
import { validateViewContainers } from './validate-view-containers.js';
import { validateWidgetBindings, type DatasetReadRefusal } from './validate-widget-bindings.js';
import { validateAppNavigationPresent, validateObjectShellReach } from './validate-app-shell-reach.js';
import { validateDatasetMeasureAggregates } from './validate-dataset-measure-aggregates.js';
import { datasetRecordModeMeasureFindings } from './validate-dataset-record-mode-measures.js';
import { validateDatasetMemberVocabulary } from './validate-dataset-member-vocabulary.js';
import { validateDatasetMemberTranslations } from './validate-dataset-member-translations.js';
import { validateDatasetSynonymTranslations } from './validate-dataset-synonym-translations.js';
import { validateBalanceSplits } from './validate-balance-splits.js';
import { validateDashboardActionRefs } from './validate-dashboard-action-refs.js';
import { validateDashboardWidgetOptions } from './validate-dashboard-widget-options.js';
import { validateFilterTokens } from './validate-filter-tokens.js';
import { validatePresetComparands } from './validate-preset-comparands.js';
import { validateEmptyCombinators } from './validate-empty-combinators.js';
import { REFERENCE_INTEGRITY_RULES, validateReferenceIntegrity } from './reference-integrity-suite.js';
import { validateComponentProps } from './validate-component-props.js';
import { validateComponentTypes } from './validate-component-types.js';
import { validateNestedComponentNodes } from './validate-nested-component-nodes.js';
import { validatePrintPageBlocks } from './validate-print-page-blocks.js';
import { validatePageVariables } from './validate-page-variables.js';
import { validatePagePredicateBounds } from './validate-page-predicate-bounds.js';
import { validatePageGridColumnConditions } from './validate-page-grid-column-conditions.js';
import { validateResponsiveStyles } from './validate-responsive-styles.js';
import { validateJsxPages } from './validate-jsx-pages.js';
import { validateReactPages } from './validate-react-pages.js';
import { validatePageSourceStyling } from './validate-page-source-styling.js';
import { validateCapabilityReferences } from './validate-capability-references.js';
import { validateBookAudienceClaims } from './validate-book-audience-claims.js';
import {
  validateFlowApiTriggerSecret,
  validateFlowSubflowTargets,
  validateFlowTriggerReadiness,
} from './validate-flow-trigger-readiness.js';
import { validateApprovalApprovers } from './validate-approval-approvers.js';
import { validateRecordTitle, validateTitleFormatRetired } from './validate-record-title.js';
import { validateRecordPageHeader } from './validate-record-page-header.js';
import { validateFieldConsumers } from './validate-field-consumers.js';
import { validateSemanticRoles } from './validate-semantic-roles.js';
import { validateFormLayout } from './validate-form-layout.js';
import { validatePublicFormFileFields } from './validate-public-form-file-fields.js';
import { validateRequiredInGatedSections } from './validate-required-in-gated-section.js';
import { validateFormConsumers, validateFormPublicAddresses } from './validate-form-items.js';
import { validateThankYouRecordFields } from './validate-thank-you-record-fields.js';
import { validateAssignmentRules } from './validate-assignment-rules.js';
import { validateAiContext } from './validate-ai-context.js';
import { validateSourcedMapping } from './validate-sourced-mapping.js';
import { validateKnowledgeSource } from './validate-knowledge-source.js';
import { validateAiToolRecords } from './validate-ai-tool-records.js';
import { validateAgentWriteBack } from './validate-agent-write-back.js';
import { validateAgentDeclarations, type AgentSkillCatalog } from './validate-ai-agent-authoring.js';
import { validateSeedStateMachine } from './validate-seed-state-machine.js';
import { validateVisibilityPredicates } from './validate-visibility-predicates.js';
import { validatePredicatePathRefs } from './validate-predicate-path-refs.js';
import { validateSecurityPosture, validateSecurityRoleWord } from './validate-security-posture.js';
import { validateOrgAxisRedLines } from './validate-org-axis-red-lines.js';
import { validateSharingRuleEnforceability } from './validate-sharing-rule-enforceability.js';
import { validateExternalOwnerSharing } from './validate-external-owner-sharing.js';
import { validateSyncedPrivateReadability } from './validate-synced-private-readability.js';
import { validateRollupSourceVisibility } from './validate-rollup-source-visibility.js';
import { validateFormTotalVisibility } from './validate-form-total-visibility.js';
import { validateRlsPredicateEnforceability } from './validate-rls-predicate-enforceability.js';
import {
  validateMembershipKeyDeclarations,
  type MembershipKeyOwners,
} from './validate-membership-key-declarations.js';
import { validateRuleCompilability } from './validate-rule-compilability.js';
import { validateActionBodyCompiles } from './validate-action-body-compiles.js';
import { validateUpgradeScriptFields } from './validate-upgrade-script-fields.js';
import { validateActionBodyCapabilities } from './validate-action-body-capabilities.js';
import { validateBodyUpdateOptions } from './validate-body-update-options.js';
import { validateBodyDeleteOptions } from './validate-body-delete-options.js';
import { validateAsyncHookResultWrites } from './validate-async-hook-result-writes.js';
import { validateHookInsertResults } from './validate-hook-insert-results.js';
import { validateAfterFindRelationCap } from './validate-after-find-relation-cap.js';
import { validateBodyUnrunnableReads } from './validate-body-unrunnable-reads.js';
import { validateHeldReads } from './held-read-support.js';
import { validateBodyUnrunnableWrites } from './validate-body-unrunnable-writes.js';
import { validateSeedRecordKeys } from './validate-seed-record-keys.js';
import { validateSeedNeededLinks } from './validate-seed-needed-links.js';
import { validateSeedNeededObjects } from './validate-seed-needed-objects.js';
import { validateSeedRepeatedKeys } from './validate-seed-repeated-keys.js';
import { validateFlowScriptBodies } from './validate-flow-script-bodies.js';
import { validateHookAndJobBodyCompiles } from './validate-hook-body-compiles.js';
import { validateRuleSchemaFormats } from './validate-rule-schema-formats.js';
import { validateValidationRuleOptionLabels } from './validate-validation-rule-option-labels.js';
import { validateActionLocations } from './validate-action-locations.js';
import { validateObjectActionLayout } from './validate-object-action-layout.js';
import { validateActionObjectBinding } from './validate-action-object-binding.js';
import { validateActionVisibleOnlyGuard } from './validate-action-visible-only-guard.js';
import { validateActionDeleteConfirmation } from './validate-action-delete-confirmation.js';
import { validateClearedReferenceRuleReads } from './validate-cleared-reference-rule-reads.js';
import { validateFlowNodeExecutors } from './validate-flow-node-executors.js';
import { validateFlowNotifyChannels } from './validate-flow-notify-channels.js';
import { validateFlowVariableNames } from './validate-flow-variable-names.js';
import { validateInertObjectDeclarations } from './validate-inert-object-declarations.js';
import { lintFlowPatterns } from './lint-flow-patterns.js';
import { lintFlowCredentialLiterals } from './lint-flow-credential-literals.js';
import { validateFlowRegionShape } from './validate-flow-region-shape.js';
import { validateConnectorCredentialNames, validateFlowSecretNames } from './validate-connector-credential-names.js';
import { lintConnectorCredentialLiterals } from './lint-connector-credential-literals.js';
import { lintLivenessProperties } from './lint-liveness-properties.js';
import { lintAutonumberFormats } from './lint-autonumber-formats.js';
import { lintViewRefs } from './lint-view-refs.js';
import { duplicateFieldLabelFindings } from './lint-duplicate-field-labels.js';
import { validateRetiredPermissionResidue } from './validate-retired-permission-residue.js';
import { validateEmailTemplateHolePlacements } from './validate-email-template-hole-placements.js';
import { validateEmailTemplateHoleGrammar } from './validate-email-template-hole-grammar.js';
import { validateEmailTemplateDefaultArguments } from './validate-email-template-default-arguments.js';
import { validateNotifyTemplateVariables } from './validate-notify-template-variables.js';
import { validateCustomizationNamespace } from './validate-customization-namespace.js';
import {
  lintUniqueDeclarations,
  lintUnscopedDeclaredIndexes,
  lintCompanyUniqueScope,
  lintLegacyOrganizationComposites,
  lintInlineEditBulk,
  lintFieldReferenceShapes,
  lintOptionColors,
  summaryRollupFindings,
  type OptionColorPicklist,
} from './data-model-rules.js';
import { validateSummaryReadableColumns, type SummaryReadJudge } from './validate-summary-readable-columns.js';
import { objectExtensionsByTarget, objectsAsServed } from './object-graph.js';
import { subjectCollection, subjectExtensions } from './subject-reads.js';

import { isCompanyUnique } from '@objectstack/spec/data';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import type { UserTextParams } from './finding-user-text.js';
import type { StoredObjectExtension } from './object-graph.js';
import type { AiToolRecordDoorReach } from './validate-ai-tool-records.js';

type AnyRec = Record<string, unknown>;

// ─── Types ──────────────────────────────────────────────────────────

/** The three commands that hold a stack to the same author-time bar. */
export const AUTHORING_COMMANDS = ['validate', 'build', 'lint'] as const;
export type AuthoringCommand = (typeof AUTHORING_COMMANDS)[number];

/**
 * The authoring SURFACES this registry serves (#4463).
 *
 * - `cli` — `os validate` / `os build` / `os lint`. Which of the three is a
 *   separate axis ({@link AuthoringRule.commands}); every rule here runs on the
 *   `cli` surface, because that is where the registry was born.
 * - `runtime-publish` — the metadata write path's PUBLISH gate: a
 *   `state: 'active'` `saveMetaItem`, and the draft→active promotion in
 *   `publishMetaItem`. Studio saves, REST `/meta` item CRUD and MCP/AI
 *   authoring all funnel through those two, so wiring the surface once covers
 *   all three doors (the maintainer ruling on #4463: one shared core, one
 *   runtime gate, not a gate per surface).
 *
 * Draft saves are deliberately NOT a surface: a draft is allowed to be a
 * half-finished thing, and gating one would break the Studio editing loop for
 * no safety gain — the draft cannot execute until it is published, and
 * publishing runs this table (#4463 D1).
 */
export const AUTHORING_SURFACES = ['cli', 'runtime-publish'] as const;
export type AuthoringSurface = (typeof AUTHORING_SURFACES)[number];

/** `error` gates. `warning` advises. `info` is a suggestion (`os lint` grades it as one). */
export type AuthoringSeverity = 'error' | 'warning' | 'info';

/**
 * The one finding shape all three commands render. Rules whose own return type
 * predates it are adapted at their registry entry, so the commands hold one
 * type instead of a twenty-way union.
 */
export interface AuthoringFinding {
  severity: AuthoringSeverity;
  /** Stable diagnostic rule id (used by docs, allowlists and `--json` consumers). */
  rule: string;
  /** Human-readable location, e.g. `object "leave_request"`. */
  where: string;
  /**
   * Config path, e.g. `objects[3].sharingModel`. Positional as RULES emit it;
   * on the runtime gate's wire surface the top-level collection index of a
   * collection-resident finding is rewritten to the entry's NAME
   * (`objects.acme_invoice.sharingModel`) — see `nameKeyFindingPath` in
   * `runtime-gate.ts` (commit def0d3e63).
   */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /**
   * The names this finding's USER-FACING sentence interpolates (object, field,
   * permission-set names), present exactly when the rule's producer authors one
   * in its `<rule file>.user-text.ts` catalog. The sentence itself is rendered
   * per locale by `findingUserMessage` (`finding-user-text.ts`) at the door that
   * holds the request: it is `RuntimeAuthoringIssueSchema.userMessage` on the
   * wire. `message` / `hint` stay the developer-facing English.
   */
  userTextParams?: UserTextParams;
}

/**
 * `gating` = the rule can emit `severity: 'error'`, so it MUST run on all three
 * commands. `advisory` = it never does, and may be scoped with a reason.
 *
 * The claim is not taken on trust: the wiring guard reads each `advisory` rule's
 * own source and fails if it emits an `error`. That check is the reason the tier
 * is worth declaring — #3760 promoted a `lintFlowPatterns` rule from advisory to
 * gating, and nothing anywhere asked whether its command coverage should follow.
 */
export type AuthoringRuleTier = 'gating' | 'advisory';

/**
 * Which tier of the stack a rule reads.
 *
 * - `normalized` — the `normalizeStackInput` output, run before this package's
 *   caller had a chance to Zod-parse.
 * - `parsed` — the post-parse stack, where defaults are filled and shapes are
 *   settled.
 *
 * `os lint` never parses (it is the cheap pre-flight; a schema error is
 * `os validate`'s verdict to give), so it runs BOTH tiers on the normalized
 * stack. Every rule here is written to tolerate that — it is what `os lint`
 * already did for the reference-integrity suite and the security linter.
 * Since #16095 the `parsed` tier under `os lint` is that same normalized stack
 * with its inline `handler` callables LOWERED to a metadata `body` (the
 * `lowerCallables` pass `os build` runs before its parse) — still unparsed,
 * still the same input, but carrying the `body.source` the `hook-body-*` /
 * `hook-api-update-readonly-*` family opens on. Without it the family judged
 * only hooks authored with an explicit `body`, which the reference app never
 * writes (39 of 39 hooks are `handler` functions), while `os build` judged
 * them all along. `normalized`-tier rules keep the un-lowered input on every
 * command, so a rule that reads a live function value belongs there.
 *
 * ## What `normalized` does NOT buy, measured (#6073)
 *
 * This tier used to be justified as "the rules that need it check keys the
 * parse strips — a flat list view in `views: []`, `userFilters` on an object
 * list view, a `visibleOn` alias (retired at 18) — by the time `result.data` exists the
 * evidence is gone". **All three of those examples were measured false**, each
 * for its own reason, and the pins live in `authoring-rule-input-tier.test.ts`:
 *
 *  1. `defineStack` — the documented and universal way a TS config declares a
 *     stack — PARSES at definition time, so for such a config the value every
 *     command hands this registry is already `result.data`: parse-time defaults
 *     filled (`flow.runAs === 'user'`), unknown keys resolved. Re-normalizing it
 *     cannot resurrect anything. That half was measured in #5693 and re-measured
 *     here.
 *  2. But nothing is lost, because since #4001 the two cited view schemas do not
 *     STRIP — they REFUSE. `ViewSchema` and `ObjectListViewSchema` are strict, so
 *     `defineStack` throws on the flat list view and on `quickFilters` /
 *     `userFilters: { element: 'tabs' }`, naming the same sites the rules name,
 *     one layer earlier and with the schema's own fix hint. Measured end to end:
 *     `os lint` and `os validate` on an example app carrying the flat view both
 *     refuse the config at LOAD, before any rule runs.
 *  3. The `visibleOn` alias never reaches this tier on ANY input shape: the
 *     ADR-0087 D2 conversion (`view-visibleOn-to-visibleWhen`,
 *     `page-component-visibility-to-visibleWhen`) folds it into `visibleWhen`
 *     INSIDE `normalizeStackInput` — one layer before the tier, not during the
 *     parse. #6318 acted on that: the alias-KEY rule this premise justified
 *     (`visibility-alias-deprecated`) was retired, since the D2 conversion
 *     notice already covers its whole evidence surface with better wording and
 *     a stated retirement window. The alias-KEY half of premise 3 is therefore
 *     no longer merely false — there is nothing left reading it. At 18 the
 *     aliases retired as spec tombstones and the D2 conversions left the load
 *     path (#23543 F4): the parse now refuses the alias by name before any rule
 *     runs.
 *
 * ## What it does buy, and why the tier stays
 *
 * The surviving reason is the one `validate-functional-completeness.ts` states
 * and the measurement confirms: a `normalized`-tier finding reaches the author
 * even when an unrelated schema error elsewhere would stop the parse. On the
 * raw (non-`defineStack`) path that is not theoretical — `os validate` stops at
 * the schema step and reports zero rule findings, while `os lint`, which never
 * parses, still names `view-container-shape` and
 * `list-view-filters-in-views-mode`. Plus the plain fact that `os lint` has no
 * parsed stack to give.
 *
 * So: read `normalized` as "does not REQUIRE a parsed stack", never as "is
 * guaranteed to see pre-parse evidence". A new rule whose only evidence is a key
 * a strict schema rejects is a rule that will never fire — put the diagnostic in
 * the schema instead, where #4001 already puts it.
 */
export type AuthoringRuleInputTier = 'normalized' | 'parsed';

/** Per-run inputs a rule may need beyond the stack itself. */
export interface AuthoringRuleContext {
  /** ADR-0080 SDUI component manifest, when the project ships one. */
  sduiManifest?: unknown;
  /**
   * [#9313] The singular metadata type of the per-write snapshot being judged
   * — set by the runtime publish gate (`runtime-gate.ts`) on every gated
   * write, ABSENT on the three CLI commands (`runAuthoringRules` never sets
   * it). Exists for the one entry that is itself a registry: the
   * reference-integrity suite dispatches its MEMBERS by this
   * (`ReferenceIntegrityRule.runtimeTypes`), because the entry-level
   * `runtimeTypes` can only say which writes reach the suite, not which
   * members can judge a partial per-write snapshot without inventing
   * findings. No other rule reads it, and none should without the same
   * argument.
   *
   * [#22019] One other rule reads it, on that argument: `validateStackExpressions`
   * is one entry over several PASSES, and an `object` write is admitted for the
   * passes over the object's own body alone — its field-formula pass and (#22032)
   * its validation-rule, field-rule-slot, per-option `visibleWhen` and
   * object-action passes (`runStackExpressionPasses`, `StackExpressionOptions`). The entry-level
   * `runtimeTypes` can say that an object write reaches the rule; it cannot say
   * which of the rule's passes judge that write.
   *
   * [#30172] `validateEmailTemplateHoleGrammar` reads its presence only, for
   * the snapshot's objects: at the publish door they are the live object
   * universe, the whole of what an `option:object.field` hole can resolve to,
   * so a name it does not carry is refused there; on the CLI commands they are
   * one app's declaration, and the object-reference ladder (sibling packages,
   * platform names, a platform-prefixed name advised at `warning`) applies.
   *
   * [#33644] `lintDuplicateFieldLabels` reads `object_extension` only, on the
   * argument `validateStackExpressions` gives for the same write: there the
   * snapshot's objects are the registry's served definitions, carrying the
   * injected columns as declared fields, so the rule reads them back to the
   * authored shape the build judges (`stripInjectedSystemColumns`); and it
   * leaves out a label group every member of which already shared the label on
   * the target without the written entry, a clash the entry did not create.
   *
   * [#37397] `validateTransferCascades` reads its presence only: at the door an
   * extension's field is already folded onto its served object, so the rule
   * asks an object's own field the question it asks an extension's on the CLI.
   *
   * `validateApprovalApprovers` reads its presence only, as
   * `validateEmailTemplateHoleGrammar` does: a flow written at the publish door is authored in the
   * deployment, never a package's own code, so a `platform_admin` approver in
   * it is refused there; the CLI commands read a package's source and cannot
   * know which door will register it, so they refuse nothing.
   */
  runtimeWriteType?: string;
  /**
   * [#33494] Set by the runtime gate on an `object_extension` write only: the
   * written entry's target's other packages' published extensions, as the
   * host's registry holds them. Read by three rules, each folding the written
   * entry among them by priority (the build's own fold, `objectsAsServed`), so
   * the door judges the definition the build judges:
   * `validateStackExpressions`' extension walk
   * (`StackExpressionOptions.storedObjectExtensions`), (#33644)
   * `lintDuplicateFieldLabels` (`DuplicateFieldLabelOptions`, read by the
   * module-internal `duplicateFieldLabelFindings`) and (#37397)
   * `validateTransferCascades` (`TransferCascadeOptions`, read by the
   * module-internal `transferCascadeFindings`).
   */
  storedObjectExtensions?: readonly StoredObjectExtension[];
  /**
   * [ADR-0109 M2 publish half, ruled A′ on objectstack#40552] Set by the
   * runtime gate on a `tool` write only: the packages' actions, flows and
   * objects as the host read them, with the written record's package named.
   * Read by `validateAiToolRecords`, which judges the written record against
   * them as the CLI's per-package pass judges it. Absent on a `tool` write
   * (a host that cannot list, a write bound to no package), that rule judges
   * nothing there; absent on the CLI, the stack itself is the reach.
   */
  toolRecordReach?: AiToolRecordDoorReach;
  /**
   * [ADR-0164 D1, point 1] Set by the runtime gate on an `agent` write only:
   * every skill the deployment holds, as the host read them (registry and
   * stored rows folded, the batch's own skill drafts on top), `complete` when
   * the host could list. Read by `validateAgentDeclarations`, which then
   * refuses a skill name none of them carries. Absent (the CLI, or a host that
   * cannot list), the stack's own skills are judged and an unknown name is not.
   */
  agentSkills?: AgentSkillCatalog;
  /**
   * [#48415] Set by the runtime gate on a `dataset` write only: the i18n
   * catalog readers are served, language tag to that language's texts, as the
   * host read it. Read by `validateDatasetSynonymTranslations`. Absent (the
   * CLI, or a host with no i18n service), that rule judges nothing.
   */
  servedTranslations?: Readonly<Record<string, unknown>>;
  /**
   * [#32666] Set by the runtime gate on its SUBJECT pass only, which judges
   * the subject collections it withholds from every other pass
   * (`RuntimeStackContext.flows` on an object or a permission-set write,
   * `RuntimeStackContext.hooks` on an object write). Read by the
   * reference-integrity suite, the one entry whose members declare a subject;
   * the gate runs no other entry on that pass.
   */
  subjectPass?: boolean;
  /**
   * [#16546] `hooks[*].handler` ref strings whose metadata `body` was minted
   * by `lowerCallables` from the author's inline `handler` function, rather
   * than authored directly. Set by the CLI commands that lower before they
   * run this registry (`os build`, `os lint`, `os validate`, scaffold
   * validate — `lowerCallables`'s own return value, unchanged); ABSENT on the
   * runtime publish gate, which never receives a `handler` function to lower.
   *
   * Read by `validateReadonlyHookWrites` / `validateHookBodyWrites`
   * (`@objectstack/lint`) through the reference-integrity suite, to report
   * `path: hooks[i].handler` — the key the author actually wrote — instead of
   * `hooks[i].body.source`, a key this stack's `body` did not come from the
   * author for. Absent or not naming a hook's ref means "this hook's `body`
   * is author-written", and both validators keep reporting `body.source`.
   */
  loweredHookRefs?: ReadonlySet<string>;
  /**
   * [#20158] The engine's judge-only filter admission
   * (`IObjectQLEngine.judgeFilter`, #19995 ruling C), BOUND to its engine —
   * the one function that answers "would the engine run this `where`?".
   *
   * Supplied by the door that holds an engine: the runtime publish gate hands
   * in the live engine's method, and the CLI commands hand in the method of an
   * engine built from the stack's own objects with no driver. Read by
   * `validateRlsPredicateEnforceability` only, which judges each read-scope
   * RLS `using` with it (ADR-0058 D2). Absent, that judgement is skipped and
   * every rule answers what it answered without it. ⛔ No rule models the
   * engine's walks in its place: a rule that needs the engine's verdict reads
   * this input or does not judge.
   */
  judgeFilter?: IObjectQLEngine['judgeFilter'];
  /**
   * [#45489] The engine's answer to why it does not compute a roll-up
   * (`ObjectQL#summaryReadRefusal`), BOUND to its engine and supplied by the
   * same doors as `judgeFilter`. Read by `validateSummaryReadableColumns`
   * only. Absent, no roll-up is judged on the
   * columns it reads, and ⛔ no rule models the engine's answer in its place.
   */
  summaryReadRefusal?: SummaryReadJudge;
  /**
   * [#20611] The credential positions of the WRITTEN item that the write path
   * restores from the stored row before it persists the item — stack-relative,
   * in the rules' own finding-path spelling (`flows[0].nodes[1].config.secret`).
   *
   * Set only by the runtime publish gate (`runtime-gate.ts`), from what its host
   * states; ABSENT on the three CLI commands, whose stacks carry the author's
   * own values. It exists because the read path withholds a credential from
   * every served definition (a flow's start-node `config.secret`), so a body
   * saved back after a read arrives WITHOUT it, and the host's carry-forward
   * puts the stored value back only after every gate has run — on purpose, so
   * that no gate handles a restored credential. A rule therefore cannot tell a
   * withheld credential from a missing one by reading the body, and this set is
   * how it is told: a path listed here is WITHHELD AND STORED, and a rule
   * judging whether a credential is present reads it as present. A path not
   * listed is judged on the body as sent, so a credential that is absent and
   * not stored is missing.
   *
   * ⛔ Positions only, never values: the gate never sees a restored credential.
   * Read by `validateFlowApiTriggerSecret` only.
   */
  restoredCredentialPaths?: ReadonlySet<string>;
  /**
   * [#24563] The package closure (ruling #9612, `RuntimePackageScope` in
   * `runtime-gate.ts`) the runtime publish gate narrowed the snapshot's
   * `objects` to — the written package and the packages its manifest
   * declares in `dependencies`.
   *
   * Set only by the runtime publish gate, and only when a closure was in
   * force; ABSENT on the three CLI commands and on a write that names no
   * package, whose snapshots carry the whole collection. It is what lets a
   * rule tell "outside what this package declared it may reference" from
   * "exists nowhere": an object missing from a narrowed snapshot is the
   * first. What an object missing from a whole snapshot means depends on who
   * built it. On the CLI the stack is one app, so the object may come from a
   * dependency package the stack does not carry, and "exists nowhere" cannot
   * be decided. At the runtime door with no closure in force the snapshot is
   * the whole collection the host serves, so the object exists nowhere, and
   * [#24668] a list view bound to it is refused `list-view-object-unknown`
   * (the reference-integrity suite reads a set `runtimeWriteType` beside an
   * absent `packageScope` as that whole collection). Read
   * by, among others: `validateListViewFieldRefs` (through the reference-integrity
   * suite), which refuses a list view bound outside the closure instead of
   * skipping it, [#44031] `validatePageObjectBindings` (through the same
   * suite), which refuses a page, or a block on it, bound outside the closure,
   * [#24669] `validateFlowTriggerReadiness`, which refuses a
   * flow whose trigger object is outside it instead of advising, and
   * [#30172] `validateEmailTemplateHoleGrammar`, which refuses an
   * `option:object.field` hole naming an object outside it with the closure
   * verdict and the declare-the-dependency remedy, not as an unknown object.
   */
  packageScope?: { readonly packageId: string; readonly dependencies: readonly string[] };
  /**
   * [#44031] The name of every object the deployment holds, read off the
   * host's whole collection before the package-closure narrowing: with
   * `packageScope`, it tells an object nobody installed from one the package
   * does not declare. Set by the runtime publish gate on a `page` or
   * `object_extension` write under a closure, and on every `object` write; the
   * objects the same install or copy writes are in it (`plannedObjectNames`).
   * ABSENT everywhere else. Read
   * through the reference-integrity suite, by `validatePageObjectBindings`,
   * which on a record page leaves a related list and a reference rail entry on
   * an object nobody installed alone, as the Console leaves them out there, and
   * by `validateObjectReferences`, which refuses a field of the written
   * extension or object that points at an object nobody installed (#46695,
   * #46730).
   */
  deploymentObjectNames?: ReadonlySet<string>;
  /**
   * [#46731] The objects a field of the written `object` or `object_extension`
   * may not point at, each with the package that defines it: outside the
   * written package's closure, which can be widened by declaring the package
   * (`fieldTargetsOutsideClosure` in `runtime-gate.ts`). Set by the runtime
   * publish gate on those two write types, and only when there is one. Read by
   * `validateObjectReferences`.
   */
  undeclaredFieldTargets?: ReadonlyMap<string, string>;
  /**
   * [#48246] The datasets the written item newly binds and its reader is
   * refused, by name, as the dataset doors' own resolution answers (ADR-0150
   * D3). Set by the runtime publish gate on a `dashboard`, `report`, `view` or
   * `object` write, only when there is one. Read by `validateWidgetBindings`
   * and, through the reference-integrity suite, by `validateChartBindings`.
   */
  datasetReadRefusals?: ReadonlyMap<string, DatasetReadRefusal>;
  /**
   * [#46695] Set by the runtime gate on an `object_extension` write only: the
   * written package's own published extension of the target, which the write
   * replaces, as the host stated it (`runRuntimeAuthoringRules`). Read by
   * `validateObjectReferences`: a field that already points at the same object
   * is not judged again.
   */
  liveObjectExtension?: StoredObjectExtension;
  /**
   * [#46730] Set by the runtime gate on an `object` write only: the name of the
   * written object and, where there is one, the object as served today, which
   * the write replaces. Read by `validateObjectReferences`, which judges the
   * targets of that object's fields and leaves a field alone that already
   * points at the same object.
   */
  writtenObject?: { readonly name: string; readonly live?: { readonly fields?: unknown } };
  /**
   * [#25234] The deployment's membership-key owners: the keys the registered
   * `rls-membership-resolver` declares (`IRlsMembershipResolver.keys`, empty
   * when none is registered), and every key the WHOLE live object collection
   * declares (`ObjectSchema.membershipKeys`), read before the package-closure
   * narrowing because a key's namespace is the deployment's.
   *
   * Set only by the runtime publish gate, and only when its host states the
   * resolver's keys; ABSENT on the three CLI commands, where a self-hosted
   * resolver may own any key. Read by `validateMembershipKeyDeclarations`
   * (a key both sources own; a key two live objects declare) and
   * `validateRlsPredicateEnforceability` (a key in a membership position that
   * nobody owns).
   */
  membershipKeyOwners?: MembershipKeyOwners;
  /**
   * The node types the deployment's automation engine runs, handed in only
   * once the host has declared that vocabulary CLOSED
   * (`AutomationEngine.getSealedNodeTypeVocabulary()`, answered after
   * `sealNodeTypeVocabulary()` at `kernel:bootstrapped`). Set only by the
   * runtime publish gate, and only on a sealed engine; ABSENT on the three CLI
   * commands, whose stack does not say which plugins the deployment loads.
   * Read by `validateFlowNodeExecutors` only, which judges nothing without it:
   * a verdict drawn from a vocabulary still filling at boot is one the boot can
   * contradict (AGENTS.md "Startup registry reads").
   */
  flowNodeTypeVocabulary?: ReadonlySet<string>;
  /**
   * [#38174] The channels the deployment's messaging service knows
   * (`getKnownChannels()`), handed in only once the host's boot has SETTLED.
   * Set only by the runtime publish gate; ABSENT on the three CLI commands,
   * whose stack does not say which plugins the deployment loads. Read by
   * `validateFlowNotifyChannels` only, which judges nothing without it.
   */
  notifyChannelRoster?: ReadonlySet<string>;
  /**
   * The names of every flow the deployment holds: every installed package's
   * flows (a disabled package's included), the stored flow rows in every
   * state (drafts included), the flows the written item's publish batch or
   * package install carries, and every flow the automation
   * engine holds. Set only by the runtime publish gate, and only when its host
   * could read all of them; ABSENT on the three CLI commands, whose stack is
   * one app. Read by `validateFlowSubflowTargets` only: present and non-empty,
   * a `subflow` / `map` call naming none of them is refused; absent or empty
   * at the runtime gate, that rule judges nothing there (the written flow
   * alone is no universe).
   */
  deploymentFlowNames?: ReadonlySet<string>;
}

export interface AuthoringRule {
  /** The exported function's name — the id the wiring guard asserts on. */
  name: string;
  tier: AuthoringRuleTier;
  input: AuthoringRuleInputTier;
  /** Which commands run it. Must be all three when `tier` is `gating`. */
  commands: readonly AuthoringCommand[];
  /** Repo-relative path to the rule's implementation (the guard verifies the tier claim against it). */
  source: string;
  /** REQUIRED when `commands` is not all three: why this rule is scoped. */
  scopeReason?: string;
  /**
   * Which authoring surfaces run this rule (#4463). Always contains `'cli'`.
   *
   * Adding `'runtime-publish'` is what puts the rule on the metadata write
   * path's publish gate; {@link runtimeTypes} then says which metadata types'
   * writes it inspects. Leaving it off REQUIRES {@link surfaceReason} — the
   * same discipline `scopeReason` applies to the command axis, for the same
   * reason: the whole defect class #4409 and #4463 describe is coverage that
   * narrowed silently.
   */
  surfaces: readonly AuthoringSurface[];
  /**
   * REQUIRED when `surfaces` includes `'runtime-publish'`: the SINGULAR
   * metadata type names whose runtime write this rule inspects (e.g. `flow`).
   *
   * The runtime gate builds a per-write stack snapshot and only runs the rules
   * that declare the written type, which is #4463 D2 option (c) expressed as
   * data. Widening a rule to another type is a one-line edit here, not new
   * wiring at the gate.
   */
  runtimeTypes?: readonly string[];
  /** REQUIRED when `surfaces` omits `'runtime-publish'`: why the runtime gate does not run it. */
  surfaceReason?: string;
  run: (stack: AnyRec, ctx: AuthoringRuleContext) => readonly AuthoringFinding[];
  /**
   * An entry that is itself a registry: its members, in order. `run` reports
   * exactly what they report. `os lint --item` judges an item member by member.
   */
  members?: readonly AuthoringRulePart[];
  /**
   * Passes of `run` that are also run by themselves, each reporting a subset of
   * what `run` reports. Where the whole entry cannot judge one item,
   * `os lint --item` reports the passes that can.
   */
  passes?: readonly AuthoringRulePart[];
}

/** One part of an {@link AuthoringRule} that runs by itself. */
export interface AuthoringRulePart {
  /** Unique within its entry. */
  name: string;
  /** The singular metadata types it judges; absent = whichever it reads. */
  itemTypes?: readonly string[];
  run: (stack: AnyRec, ctx: AuthoringRuleContext) => readonly AuthoringFinding[];
}

/** Every command runs every rule unless an entry says otherwise. */
const ALL: readonly AuthoringCommand[] = AUTHORING_COMMANDS;

/** The CLI-only surface set — the default for a rule the runtime gate does not (yet) run. */
const CLI_ONLY: readonly AuthoringSurface[] = ['cli'];
/** Runs on both the three CLI commands and the runtime publish gate. */
const CLI_AND_RUNTIME: readonly AuthoringSurface[] = ['cli', 'runtime-publish'];

// ─── Why a rule is not on the runtime publish gate ──────────────────
//
// #4463's P1 slice deliberately wires ONE metadata type (`flow`) and the four
// rule families the issue named (flow / approval / expression / reference).
// Every other rule carries one of the reasons below rather than silence. They
// are shared constants because the reason really is the same for a group of
// rules — writing twenty near-identical sentences would hide which ones differ.

/**
 * The rule reads a stack-wide COLLECTION the per-write snapshot does not carry
 * (pages, dashboards, navigation, translations). The runtime universe can
 * answer these — it is strictly more complete than the CLI's single-package
 * view — but shipping a rule against a partial snapshot would invent findings
 * for metadata the tenant simply did not include in THIS write. A false 422 on
 * the only door a Studio tenant has is worse than the gap it would close.
 *
 * [#8309] The snapshot is widened by measurement, never wholesale: it now
 * carries `permissions` and `books` (`RuntimeStackContext` in
 * `runtime-gate.ts`) because the three cross-collection security rules were
 * measured inventing findings without them (38 phantom
 * `security-master-detail-ungranted` per-write vs 4 whole-stack, PR #7886),
 * and `datasets` (#7529) because `validateWidgetBindings` was measured
 * inventing 3 phantom `widget-dataset-unknown` errors on a legitimate
 * 3-widget board without it — so for a rule whose only missing collection is
 * one of those three, this reason no longer holds and widening it is a
 * `runtimeTypes` edit plus its own rollout decision. For every other
 * collection the sentence above stands.
 */
const RUNTIME_NEEDS_FULL_SNAPSHOT =
  'P2 of the runtime publish gate (the Studio, REST and MCP door that runs this registry): reads a ' +
  'stack-wide collection the per-write snapshot does not carry, so running it ' +
  'now would report the rest of the tenant\'s metadata as missing rather than judging this write.';

/**
 * The rule parses authored SOURCE (react page bodies, L2 JS hook/action
 * bodies) through `typescript` / `sucrase`. Those are exactly the dependencies
 * `lazy-deps.test.ts` keeps off the kernel boot path, and `@objectstack/lint`'s
 * runtime entry is guarded to load neither. Studio's page editor has its own
 * save-time compile path; this gate is not where that check belongs.
 *
 * The html tier's rule (`validateJsxPages`) is NOT this case — see
 * {@link RUNTIME_HTML_SOURCE_COMPILED_AT_SAVE}.
 */
const RUNTIME_HEAVY_SOURCE_PARSE =
  'Not runtime-safe: parses authored source through typescript/sucrase, the two dependencies the ' +
  'kernel boot path must never load (lazy-deps.test.ts). Studio compiles page source on its own path.';

/**
 * `validateJsxPages` parses an html page's source with `@objectstack/sdui-parser`
 * — no dependencies, never executes the source — so nothing about it is unsafe
 * on the kernel boot path. It stays off this registry's runtime surface because
 * the save door already runs the same compile itself: `findHtmlPageSourceGaps`
 * in `@objectstack/metadata-protocol`'s `runtime-authoring-gate.ts` imports the
 * same `compile()` and runs it against the deployment's SDUI component manifest,
 * reports under the same `jsx-CODE` rule ids, and adds the page's `requires`
 * check (`page-requires-disagrees-with-source`). Wiring this entry there too
 * would judge every html page twice.
 *
 * The two differ in one case: with no manifest this rule still checks syntax
 * and structure, while a host that registered no manifest has its save door
 * judge nothing and says so once at boot.
 */
const RUNTIME_HTML_SOURCE_COMPILED_AT_SAVE =
  'Runtime-safe (the dependency-free @objectstack/sdui-parser, which never executes the source) but ' +
  'not wired here: the save door already compiles an html page\'s source itself, with the same ' +
  'compiler against the deployment\'s SDUI component manifest and under the same jsx-* rule ids ' +
  '(metadata-protocol\'s findHtmlPageSourceGaps), so a second run would judge each page twice.';

/**
 * The rule judges an OBJECT/field declaration at `advisory` tier — it can
 * never refuse a write (`tier: 'advisory'` means it never emits `error`, and
 * `authoring-rule-wiring.test.ts` reads each advisory rule's own source to
 * keep that true).
 *
 * This constant used to hold the whole object-writes group back ("P1 gates
 * `flow` first and widens once the gate has real traffic"). #4716 split that
 * group by tier and crossed the five GATING object rules (2026-08-18
 * adjudication): the false-positive budget their crossing owed was exempted on
 * a measured 0 refusals across 75 real object declarations from two authoring
 * lineages — a LOWER BOUND, since every measured population is authored
 * config-file metadata — with a post-launch replay of stored `sys_metadata`
 * overlay rows as the standing audit of the exemption.
 *
 * What holds THIS tier back is not refusal risk but ADVISORY VOLUME: measured
 * on the platform's own 45 shipped object declarations, widening these six
 * rules adds ~8 advisories per object write (vs 0.10 per write on the
 * CI-swept examples), and since #4717 advisories render in Studio's designer
 * on every field edit. A designer that answers every save with eight warnings
 * teaches its authors — human and AI — to ignore the channel, and an ignored
 * advisory channel is worse than none because it reads as covered. Crossing
 * an advisory rule is therefore a UX/volume decision with its own card
 * (suppress by tier? collapse by rule? surface only on publish?), never a
 * bare `runtimeTypes` edit — the #4716 adjudication scoped it out by name.
 */
const RUNTIME_OBJECT_ADVISORY_VOLUME =
  'Advisory-tier object rule: it cannot refuse a write, and it is held off the runtime door for ' +
  'advisory VOLUME (~8 findings per object write measured on unswept metadata, each carried back in ' +
  'the save response and rendered by Studio\'s designer), not refusal risk. The object door opened to ' +
  'the gating object rules alone; crossing an advisory one is a separate UX decision.';

/**
 * A gating rule whose whole finding the runtime write door already refuses ONE
 * STEP EARLIER, in its own parse (#5082).
 *
 * `saveMetaItem` validates the body against the type's schema
 * (`getMetadataTypeSchema` — `ObjectSchema` for an `object` write) and throws
 * `INVALID_METADATA` / 422 before the authoring gate is reached. Where that
 * schema refuses exactly what the rule reports — with the same prescription —
 * a runtime crossing could never fire: every body it would judge has already
 * been refused, so the entry would be wiring that reads as coverage and runs
 * nothing.
 */
const RUNTIME_REFUSED_BY_THE_DOOR_PARSE =
  'Refused one step earlier at this surface: the runtime write door parses an object body against ' +
  'ObjectSchema before the authoring gate runs, and IndexSchema.unique refuses bare `true` there ' +
  'with the same prescription (INVALID_METADATA / 422), so a crossing could never fire. The rule ' +
  'gates `os lint`, which never parses.';

/**
 * [ADR-0120, note of 2026-12-27] `lintCompanyUniqueScope` at the runtime door.
 * An object's own declaration is refused by the same parse, with the same
 * sentence. An extension's needs the object it extends, which the registry has
 * and judges by at every merge.
 */
const RUNTIME_JUDGED_BY_PARSE_OR_MERGE =
  'Judged by another door at this surface: ObjectSchema refuses an object\'s own `unique: \'company\'` ' +
  'where its records have no company (INVALID_METADATA / 422) before the authoring gate runs, and the ' +
  'registry judges an extension\'s against the object it extends at every merge, builds no index for ' +
  'it and names it. The rule gates `os lint`, which never parses.';

export { EXPRESSION_INVALID };

/** The write types {@link runStackExpressionPasses} runs a narrower set of passes for, or judges whole. */
const STACK_EXPRESSION_WRITE_TYPES = [
  'flow', 'action', 'hook', 'object', 'view', 'page', 'object_extension', 'translation',
] as const;

/** `validateStackExpressions` in this registry's finding shape. */
function stackExpressionFindings(stack: AnyRec, ctx: AuthoringRuleContext): AuthoringFinding[] {
  return runStackExpressionPasses(stack, {
    runtimeWriteType: ctx.runtimeWriteType,
    ...(ctx.storedObjectExtensions !== undefined ? { storedObjectExtensions: ctx.storedObjectExtensions } : {}),
  }).map((i) => ({
    severity: i.severity ?? 'error',
    // [#32529, #32554] The stored-expression input member names its own
    // two ids; every other finding of the pass is `expression-invalid`.
    rule: i.rule ?? EXPRESSION_INVALID,
    where: i.where,
    // [#26858] The slot's key path where the pass spells one (a flow edge's
    // `condition`, #27828 a flow node's config value), so a draft's
    // `_diagnostics` can address the field.
    path: i.path ?? i.where,
    // [#22161] The authored source is a QUOTE of what the author wrote, not
    // a fix, so it rides the verdict — `— source: \`…\`` is the spelling
    // the flow engine's runtime refusals already use — and reaches the CLI
    // text face and the runtime 422 issue alike. `hint` is the `fix:` line:
    // an `ExprIssue` carries no fix of its own (its message prescribes the
    // rewrite where there is one, e.g. "Write `record.status`"), so there is
    // none to print rather than a quote dressed as one.
    message: i.source.trim() ? `${i.message} — source: \`${i.source}\`` : i.message,
    hint: '',
    ...(i.userTextParams !== undefined ? { userTextParams: i.userTextParams } : {}),
  }));
}

/** `stack.objects` as the data-model rules take it, read to judge each object by itself. */
function subjectObjects(stack: AnyRec): unknown[] {
  const objects = subjectCollection(stack, 'objects');
  return Array.isArray(objects) ? objects : [];
}

/**
 * The extensions `lintCompanyUniqueScope` judges: each one that declares
 * `unique: 'company'`, beside the object it extends where the stack or one of
 * its package bodies declares it. The objects are looked up only when there is
 * such an extension, so a stack without one is judged from its own objects.
 */
function companyUniqueExtensions(stack: AnyRec): Array<{ target: any; path: string; body: any }> {
  const extensionKeys = subjectExtensions(stack);
  const packages = Array.isArray(extensionKeys.packages) ? (extensionKeys.packages as any[]) : undefined;
  const levels: Array<{ body: any; at: string }> = packages
    ? packages.map((entry, j) => ({ body: entry?.manifest, at: `packages[${j}].manifest.` }))
    : [{ body: extensionKeys, at: '' }];
  const asking = levels.flatMap(({ body, at }) =>
    (Array.isArray(body?.objectExtensions) ? body.objectExtensions : [])
      .map((ext: any, i: number) => ({ body: ext, path: `${at}objectExtensions[${i}]` }))
      .filter(({ body: ext }: { body: any }) =>
        [...Object.values<any>(ext?.fields ?? {}), ...(Array.isArray(ext?.indexes) ? ext.indexes : [])]
          .some((entry) => isCompanyUnique(entry?.unique))));
  if (asking.length === 0) return [];
  const held = [stack.objects, ...(packages ?? []).map((entry) => entry?.manifest?.objects)]
    .flatMap((list) => (Array.isArray(list) ? list : []));
  return asking.flatMap(({ body, path }) => {
    const target = held.find((object: any) => typeof object?.name === 'string' && object.name === body.extend);
    return target ? [{ target, path, body }] : [];
  });
}

// ─── The registry ───────────────────────────────────────────────────

/**
 * Every author-time rule the three commands share, in the order their findings
 * are reported.
 */
export const AUTHORING_RULES: readonly AuthoringRule[] = [
  // ADR-0032 §1a/1b — CEL predicates in actions/validations/flows/sharing/hooks
  // are parsed for syntax AND checked that each `record.<field>` resolves. This
  // is what catches a BARE field ref (`done` instead of `record.done`) that
  // would otherwise silently hide an action on every record (#2183/#2185).
  {
    name: 'validateStackExpressions',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-expressions.ts',
    // Runtime publish gate (#4463): the EXPRESSION family. On a flow write it
    // checks every script-node callable and every declared predicate the flow
    // carries, against the live object universe — the same parse `os build`
    // runs, now at the door Studio/REST/MCP authors actually use.
    //
    // [#19542] `action` and `hook` join under the ADR-0049 ruling 「declared ⇒
    // honoured; not honourable ⇒ retired」. Both types declare
    // `allowRuntimeCreate: true`, so Studio, REST `/meta` and an MCP/AI author
    // may mint one — and both already had their `TYPE_TO_STACK_KEY` row, inert
    // because no rule declared them here. This rule is the bridge the
    // measurement named for each: `recordsOf(stack.actions)` →
    // `checkAction('stack', action)` judges the written action's own `visible`
    // / `disabled` CEL, and `recordsOf(stack.hooks)` judges the written hook's
    // own `condition` — the WRITTEN item is the subject in both, not a
    // resolution universe for someone else's reference.
    //
    // It needs only `objects` to resolve `record.<field>`, and that is the one
    // collection every snapshot carries, so RUNTIME_NEEDS_FULL_SNAPSHOT does
    // not apply. A predicate whose `object` is outside the write's package
    // closure degrades to syntax-only rather than to a false verdict (`check`
    // passes `fields: undefined`), which is the safe direction.
    //
    // ⛔ The action/hook BODY rules (`validateActionBodyWrites`,
    // `validateHookBodyWrites`, `validateReadonly{Action,Hook}Writes`) do NOT
    // cross with them: they parse authored JS through typescript/sucrase, the
    // two dependencies `runtime-lazy-deps.test.ts` pins off the kernel boot
    // path outright (tier 1), and an action/hook write is exactly the snapshot
    // that would carry a body for them to parse.
    //
    // ⛔ Nor do `validateActionNameRefs` / `validateActionDispatchContract`:
    // they read `stack.actions` as a resolution UNIVERSE for a view's button
    // wiring, so an action write can only make a reference resolve — it can
    // only REMOVE findings, which the gate's differential already discards.
    //
    // MEASURED over the shipped corpus at the door's own snapshot shape before
    // crossing: 79 actions and 6 hooks (showcase 70/4, todo 8/1, crm 1/1) →
    // 0 differential findings, with lit synthetic probes refused per type in
    // `runtime-gate.inert-type-writes.test.ts`.
    //
    // [#22019] `object` joins, for ONE pass: a formula field's `expression`.
    // `formulas.mdx` says the same `validateExpression` validator backs
    // `os build` and metadata registration; at the object save door it did
    // not, so `sqrt(record.amount)` — refused by `os build` as an unknown
    // function — saved with a 200 and read `null` on every row, logged
    // nowhere. The door now gives the build's verdict, from this entry, in the
    // build's words (rule, location, message and hint are the same finding).
    //
    // NARROW by construction, not by snapshot shape: `ctx.runtimeWriteType`
    // reaches `runStackExpressionPasses` — the body `validateStackExpressions`
    // runs, whose public signature is unchanged — which on an object write runs
    // the passes over the object's own body, each admitted by a crossing of its
    // own (#22032 passes 1–4, below), and reads an empty list for the passes
    // over the stack's other collections (`StackExpressionOptions.runtimeWriteType`).
    //
    // MEASURED over the stored corpus at the door's own snapshot shape before
    // crossing: every formula field the repository ships — 29 fields on 28
    // objects (examples: app-crm 4 on 3, app-showcase 2 on 2, app-todo 1 on 1,
    // app-multi-package none; platform `display_title` formulas: 22 on 22) →
    // 0 differential errors and 0 advisories, against 1 refusal for the card's
    // own `sqrt(record.amount)` body under the same harness.
    //
    // [#22032, pass 1] The validation-rule pass joins the object door: every
    // `validations[]` `condition` and `when`, with the null-guard gate over
    // the nested `then` / `otherwise` branches — the same sentence of
    // `formulas.mdx`, and the same gap (`sqrt(record.amount) > 1` and a bare
    // `amount > 1` saved with a 200). No entry-level change: `object` was
    // already declared above. MEASURED first, at both the raw and the parsed
    // shape: every validation rule the repository ships — 21 rules carrying 13
    // predicates on 10 objects (examples: app-crm 3 on 2, app-showcase 6 on 4,
    // app-todo 2 on 1; platform: plugin-security 2 on 2, and one
    // predicate-less rule on `sys_user`) → 0 build errors and 0 warnings for
    // the pass, and 0 door errors and 0 advisories at the door's own snapshot
    // shape, against 2 refusals at each for the card's two bodies in the same
    // harness.
    //
    // [#22032, pass 2] The field-rule-slot pass joins the object door: every
    // field's `requiredWhen` / `readonlyWhen` / `visibleWhen` (and, until its
    // tombstone aged out at #25767, `conditionalRequired`), with the `parent`
    // gate, the `requiredWhen` null guard and
    // the reference-traversal refusal — the same sentence of `formulas.mdx`,
    // and the gap the card measured (a bare `requiredWhen: 'amount > 1'` saved
    // with a 200). The per-option `visibleWhen` stays fenced. No entry-level
    // change. MEASURED first, at both the raw and the parsed shape: every
    // field-rule slot the repository ships — 9 slots on 8 fields of 3 objects
    // (examples: app-showcase 8 slots on 2 objects, three of them
    // `parent`-scoped; platform: plugin-security 1 on `sys_permission_set`),
    // over 118 objects → 0 build
    // errors and 0 warnings for the pass, and 0 door errors and 0 advisories
    // at the door's own snapshot shape, against a refusal at each for the
    // card's body in the same harness.
    //
    // [#22032, pass 3] The per-option `visibleWhen` pass joins the object
    // door: every `fields[].options[].visibleWhen`, with the reference-traversal
    // refusal, and `current_user` accepted there as the build accepts it. The
    // object's own `actions[]` predicates stay fenced. No entry-level change.
    // MEASURED first, at both the raw and the parsed shape: every option
    // predicate the repository ships — 5 options on 2 fields of 1 object
    // (examples: app-showcase `showcase_cascade`, four `record.country`
    // cascades and one `current_user.positions` role gate), over 118 objects
    // → 0 build errors and 0 warnings for the pass, and 0 door errors and 0
    // advisories at the door's own snapshot shape, against a refusal at each
    // for a bare `amount > 1` option in the same harness.
    //
    // [#22032, pass 4] The object's own `actions[]` pass joins the object door:
    // every action's `visible`, and its `disabled` unless that is a boolean
    // literal. No pass over the object's own body is fenced any more; the
    // passes over the stack's other collections never ran on an object write.
    // No entry-level change. MEASURED first, at both the raw and the parsed
    // shape: every `*.object.ts` the repository ships (118 objects) carries 58
    // action predicates on 16 objects, and the example stacks as `defineStack`
    // composes them (33 objects, standalone actions merged in) carry 59 on 5
    // → the build refuses 8, all `visible` on the platform's
    // `sys_approval_request`: they read `record.viewer`, the block the
    // approvals service attaches to the rows it serves, which the object did
    // not declare when this was measured. The door refuses the same 8 after
    // the lift and none before it. 0 other refusals and 0 advisories, against
    // a refusal at each for a bare `amount > 1` action in the same harness.
    // The object now declares that block under `attachedOnRead`, and an
    // action predicate is a served-row site (`SERVED_ROW_SITES` in
    // `validate-expressions.ts`), where a declared block resolves and its
    // leaves are judged: the build and the door accept all 8, and refuse a
    // misspelt leaf.
    //
    // [#26646] The field-group pass joins the build and the object door: every
    // `fieldGroups[].visibleWhen`, the section predicate the form renderer
    // gates the whole group on, fail-closed. It takes the field `visibleWhen`
    // slot's verdict (the `record`-scoped check and the root verdict), located
    // at the group's key. Before it no pass read the slot, so
    // `record.no_such_field == 'x'` saved with a 200 while the same text on a
    // field's `visibleWhen` or an action's `visible` was refused 422, and the
    // group then vanished from every form. No entry-level change. MEASURED
    // first: the repository ships 8 field groups on 4 objects (examples:
    // app-showcase `contact` 4 and `semantic_zoo` 2; the `create-objectstack`
    // blank template and the `os init` scaffold 1 each; platform objects
    // none) and none carries a `visibleWhen` → 0 findings at either door,
    // against a refusal at each for the card's body.
    //
    // [#24677] The object pass also refuses a `lookup` / `master_detail`
    // whose `reference` is a stored-metadata-body table — the declaration the
    // #24316 hop refusal presupposes, which the engine never hydrates. No
    // entry-level change: it rides the object crossing above. MEASURED first:
    // 0 in-repo producers reference either family table, against 45 files
    // that reference an ordinary platform table.
    //
    // [#24798, ruling B] `view` joins, for ONE pass: a bulk action def's
    // `confirmText`, now an ADR-0032 `template` slot over `count` and the
    // def's params. On a view write `runStackExpressionPasses` runs that pass
    // alone (by construction, as for an object write), and on an object write
    // it also judges the object's own `listViews`. #24798 shipped every
    // finding as a `warning`, because every such sentence parsed before the
    // slot was typed; #25205 makes each an `error`, so a view or object write
    // carrying one is refused (a narrowing no conversion carries, shipped in
    // 18.x as its own BREAKING minor under the amended 「甲」, 6303865025).
    // MEASURED first over the shipped corpus at `b42c621c05` and again at
    // `925fd0772c`: 6 bulk defs carry a `confirmText` (examples/app-showcase
    // `project.view.ts`), none with a brace → 0 findings, against an error for
    // each of an unbound hole, a single-brace token, a hole holding logic and
    // a blank sentence in `validate-expressions.bulk-confirm-text.test.ts`.
    //
    // [#24814, ruling A] `page` joins, for ONE pass: an action's copy —
    // `confirmText`, `successMessage`, `errorMessage` — is an ADR-0032
    // `template` slot over the roots the console's runner binds
    // (`validate-action-copy-templates.ts`). On a page write
    // `runStackExpressionPasses` runs that pass alone, over the written page's
    // action rows and inline actions; an action or object write judges the
    // written action's own `confirmText` / `successMessage` in the same pass.
    // #25680 makes each finding an `error`, so an action, object or page write
    // carrying one is refused (a narrowing no conversion carries, shipped in
    // 18.x as its own BREAKING minor, as #25205 did for the bulk slot); since
    // #25709 that includes a `${…}` token in a sentence with no `{{ }}` hole,
    // which the console's runner now shows as written. MEASURED first over the
    // shipped corpus at `6021b5e837`: 0 findings across examples/**,
    // platform-objects and plugin-approvals, against one for a planted unbound
    // hole; #25709 re-measured 0 sentences of the holeless `${…}` shape there.
    //
    // [#33072] `object_extension` joins, for ONE pass: the field-formula pass
    // over each field the written extension adds — the extension walk #32875
    // gave `os build` / `os validate`, which refuses a computed field there
    // that this door published with a 200 (Studio's add-field on a `.custom`
    // pair and the `/meta` doors write the item). On an extension write
    // `runStackExpressionPasses` runs that walk alone, by construction, over
    // the written entry (the sole member of `objectExtensions`) against the
    // door's live objects as served, so a refusal carries the build's rule id
    // and location (`object 'TARGET' · objectExtensions[0] · field 'F'
    // expression`). MEASURED first: 0 first-party `objectExtensions` entries
    // carry a computed field (examples/**, packages/**, HotCRM), so the
    // crossing refuses nothing the repository ships. A package-wide draft
    // publish (`publishPackageDrafts`) whose drafts depend on a sibling
    // extension draft is refused, because that batch's pending set carries no
    // extension drafts (#33152); publishing the extension first through the
    // per-item door works.
    //
    // [#33154] The same walk judges each `validations[]` rule the written
    // extension adds, by the object walk's own rule pass, so a rule the
    // registry merges onto the target is refused at this door and in the
    // build alike (`object 'TARGET' · objectExtensions[0] · validation 'N'`).
    // MEASURED first: 0 first-party `objectExtensions` entries carry a
    // validation rule (examples/**, packages/**, HotCRM).
    //
    // [#37909, ruling P3] A validation rule's `message` is a `{{ }}` template
    // over `record` / `previous` (`validate-rule-message-templates.ts`): the
    // object and extension walks judge each rule's message, nested branches
    // included, so an `object` or `object_extension` write carrying a refused
    // one answers 422. `translation` joins, for ONE pass: each translated rule
    // message of the written item (`objects.OBJECT._validations.RULE.message`),
    // judged as the authored message is; on a translation write
    // `runStackExpressionPasses` runs that pass alone, by construction. Every
    // finding is an `error` (a narrowing no conversion carries: the message
    // stays a string, so a stored rule or bundle keeps loading until its next
    // save). MEASURED first over the shipped corpus at `1fef2ed7c4`: 40 rule
    // messages and 196 translations (examples/**, platform-objects, the
    // plugins and services) → 3 refused, the showcase `support_config_shape`
    // message and its two translations, reworded in the same change; 0 carry
    // a `{{ }}` hole.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: STACK_EXPRESSION_WRITE_TYPES,
    run: stackExpressionFindings,
    // The passes the publish gate runs on one written item, each by the gate's
    // own switch, so the split is the one the door already makes.
    passes: STACK_EXPRESSION_WRITE_TYPES.map((type) => ({
      name: `${type} write passes`,
      itemTypes: [type],
      run: (stack, ctx) => stackExpressionFindings(stack, { ...ctx, runtimeWriteType: type }),
    })),
  },
  // ADR-0053 — `userFilters`/`quickFilters` on an object list view ("views"
  // mode). NOT "silently dropped" any more: since #4001 `ObjectListViewSchema`
  // is strict and refuses `quickFilters` by name, and `ObjectUserFiltersSchema`
  // refuses `element: 'tabs'` by enum — measured under #6073, `defineStack`
  // THROWS on both. `normalized` here therefore means "needs no parsed stack"
  // (so `os lint`, which never parses, can run it), not "sees evidence the
  // parse would have eaten".
  {
    name: 'validateListViewMode',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-list-view-mode.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateListViewMode(stack),
  },
  // [ADR-0078] A Zod-VALID instance that silently does nothing: a `summary`
  // with no `summaryOperations`, a `lookup` with no `reference`, a `select`
  // with no `options`. Every key is one we know, so #4001's unknown-key
  // rejection cannot see it, and the liveness ledger cannot either (it is
  // per-property; the properties ARE live). This is the gate between them.
  //
  // `gating` because the error-severity shapes are fully inert — the field
  // reads 0 forever while authoring reports success, which is the failure the
  // ADR was written for (cloud#687). Pre-parse so the findings survive an
  // unrelated schema error elsewhere in the stack.
  {
    name: 'validateFunctionalCompleteness',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-functional-completeness.ts',
    // Runtime publish gate (#4716): the OBJECT write door — the five gating
    // object rules cross together under the 2026-08-18 adjudication. The
    // false-positive budget the crossing owed was exempted on a measured
    // 0 refusals / 75 real object declarations (authored config-file metadata,
    // so a lower bound — see RUNTIME_OBJECT_ADVISORY_VOLUME's note); the six
    // advisory-tier object rules deliberately do NOT ride.
    //
    // [#43823] And the WEBHOOK write door: an active webhook with no
    // `triggers` saves, looks armed and never fires. A switched-off one is
    // judged by the commands only: at the door it is a finished edit, while a
    // declared one can still be switched on in Setup with nobody editing it.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'webhook'],
    run: (stack, ctx) => validateFunctionalCompleteness(stack, { activeWebhooksOnly: ctx?.runtimeWriteType === 'webhook' }),
  },
  // [#7521, via cloud#1225] A managed object advertising a generic write verb
  // in `enable.apiMethods` that its own resolved affordances refuse. Every key
  // is one we know and each is individually valid, so #4001's unknown-key
  // rejection and the Zod parse both pass it; the contradiction is only visible
  // when the two keys are read TOGETHER, which nothing did at authoring time.
  //
  // `gating` because the declaration is already false when it ships: objectql's
  // registry strips the verb at registration, so the metadata advertises an API
  // the product does not serve. That strip has been correct and silent — a
  // `console.warn` on every control-plane boot that went unread for the life of
  // a real divergence (`sys_environment`/`sys_package`). This entry is the
  // ruling's "close it where the author is"; boot stays warn-and-strip.
  //
  // Pre-parse: the predicate reads only authored keys, and the finding must
  // survive an unrelated schema error elsewhere in the stack.
  {
    name: 'validateManagedApiMethods',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-managed-api-methods.ts',
    // Runtime publish gate (#4716): a managed object advertising a verb its
    // own affordances refuse is exactly the contradiction a Studio/MCP author
    // can save today — the CLI sweep (#7934) never sees an overlay row.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object'],
    run: (stack) => validateManagedApiMethods(stack),
  },
  // [ruling 7000907189 point 4 · ADR-0049] A `transferBehavior: 'cascade'`
  // the Change Owner action can never offer: the parent does not offer Change
  // Owner, an extension's field cascades onto an object that cannot take a
  // cascade (the `ObjectSchema` refinement judges only the object's own
  // fields), or the child's declared exposure does not serve `update`. The
  // runtime re-judges each relationship and offers none of these, silently;
  // this puts the same verdicts, from the same spec predicates, where the
  // author is. Gating for the `validateManagedApiMethods` reason above: the
  // verdict is decidable from the stack, and the declaration is a key nothing
  // honours.
  //
  // Runtime publish gate: `object` and `object_extension` writes, the two that
  // carry a field. MEASURED first (#37397): the eligibility predicates answer
  // the same on the authored object and on the served one carrying the
  // injected columns (pinned over the shapes they branch on in
  // `runtime-gate.transfer-cascade-writes.test.ts`), so a served `owner_id`
  // raises no false refusal and nothing is read back to its authored shape. The door
  // states that the objects are served (an extension's field is already folded
  // onto its object there) and, on an extension write, the target's other
  // packages' extensions; both are in the rule's module note.
  {
    name: 'validateTransferCascades',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-transfer-cascades.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'object_extension'],
    run: (stack, ctx) =>
      transferCascadeFindings(stack, {
        ...(ctx.runtimeWriteType !== undefined ? { servedObjects: true } : {}),
        ...(ctx.storedObjectExtensions !== undefined ? { storedObjectExtensions: ctx.storedObjectExtensions } : {}),
      }),
  },
  // A view container in `views: []` that registers zero views: nothing appears
  // in the Console, and the schema step cannot tell it from an intentionally
  // empty one. The FLAT-list-view arm no longer needs this tier — `ViewSchema`
  // went strict at #4001, so `defineStack` now REFUSES `{ name, type, columns,
  // data }` by name with the wrap-it hint (measured under #6073); the arm that
  // still needs a rule is the all-slots-empty container, whose keys are all
  // declared and which survives the parse untouched.
  {
    name: 'validateViewContainers',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-view-containers.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateViewContainers(stack),
  },
  // ADR-0021 (#1719/#1721) — a widget's `dataset`/`dimensions`/`values` and its
  // chartConfig axis/series must resolve against the declared datasets.
  //
  // Runtime publish gate (#7529, maintainer-ruled 2026-08-12): a dashboard
  // widget bound to a dataset that resolves to nothing sailed through save AND
  // publish — this rule provably caught the body and was simply never invoked,
  // because `dashboard` was not a runtime-gated type. Option B: a DRAFT may
  // hold a forward reference; publishing refuses it with the key path named.
  // The snapshot carries `datasets` for exactly this rule (`RuntimeStackContext`
  // — without it every legitimate board reads as dangling, the 3-phantom
  // measurement). `surfaces` is per-RULE, so this flip puts the rule's error
  // ids on the publish gate, not just `widget-dataset-unknown` —
  // ruled 2026-08-15: they are one coherent "this board cannot render"
  // reference-integrity class, and the ~6× wider accept-set narrowing was
  // accepted knowingly rather than splitting the dataset limb into its own
  // rule (traversal-duplication drift) or adding a per-finding-id surface
  // filter (registry machinery that weakens "delete a rule from the table and
  // enforcement stops in the same commit"). Warning-tier ids ride along on the
  // advisory channel and never block (#4463 P1).
  //
  // [#15463] That accepted class was SIX ids and is now FIVE:
  // `chart-field-unknown` dropped to `warning`, because the pinned `@object-ui`
  // renderer refuses its three `chartConfig` binding keys outright — the board
  // renders identically with or without them, so the id describes an ignored
  // key rather than a binding the analytics service cannot satisfy. It still
  // runs at the door and still reaches the author, on the advisory channel.
  {
    name: 'validateWidgetBindings',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-widget-bindings.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['dashboard'],
    run: (stack, ctx) =>
      validateWidgetBindings(stack, ctx.datasetReadRefusals ? { datasetReadRefusals: ctx.datasetReadRefusals } : {}),
  },
  // #16354 — the AUTHORING-TIME leg of the aggregate × field-type contract
  // (director ruling, decision batch #59, 2026-09-06: "both legs, table in
  // spec"; the table is `AGGREGATE_FIELD_TYPE_COMPATIBILITY` in
  // `@objectstack/spec`, #16353). The compile leg (`dataset-compiler`,
  // `service-analytics`) refuses a refused pair with `400 DATASET_INVALID`
  // when a query is built; this one refuses it while the author still has the
  // document open. `parsed`, the same tier as `validateWidgetBindings` above,
  // because the two read the SAME positions (`datasets[].measures[]`) and must
  // not be handed two different documents to judge.
  {
    name: 'validateDatasetMeasureAggregates',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-dataset-measure-aggregates.ts',
    // [#19143] The door this rule was written for, finally reachable. The
    // previous `surfaceReason` here was never RUNTIME_NEEDS_FULL_SNAPSHOT —
    // the two collections this rule reads, `objects` and `datasets`, are BOTH
    // carried (#7529). What held it off was the TYPE axis: the metadata type
    // that carries the declaration is `dataset` (`allowRuntimeCreate: true`),
    // and `TYPE_TO_STACK_KEY` had no `dataset` row, so a dataset write built
    // no per-write snapshot and nothing could be dispatched for it. That row
    // lands in the same commit as this declaration, which is the order the
    // `seed: 'data'` note demands: never a mapping without a reading rule,
    // never a declaration without a mapping.
    //
    // ⛔ `runtimeTypes: ['dataset']` and nothing else, still. Declaring another
    // type would only re-judge a STORED dataset, which the #4463 D4
    // differential cancels as somebody else's pre-existing condition — wired,
    // and enforcing nothing. The written dataset is the only one this door may
    // answer for.
    //
    // ⚠️ A REFUSAL widening on a door that previously refused nothing: a
    // runtime dataset write whose measure pairs an aggregate with an
    // incompatible field type is now 422 rather than silently stored. MEASURED
    // over the shipped dataset corpus before crossing, at the door's own
    // snapshot shape: 11 datasets (platform-objects 5, showcase 4, crm 1,
    // todo 1) — 0 findings, with a lit synthetic probe refused.
    //
    // [#21082] The rule also walks `analyticsCubes` (the cube leg, same two
    // ids). That leg is CLI-only by construction, not by a narrowing here: a
    // `dataset` write's snapshot carries no `analyticsCubes` (the context
    // collections are `RuntimeStackContext`'s), so it reads nothing at this
    // door, and an `analytics_cube` write has no `TYPE_TO_STACK_KEY` row.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['dataset'],
    run: (stack) => validateDatasetMeasureAggregates(stack),
  },
  // [ADR-0144 "At build", ADR-0158 U7 R1] The authoring-time leg of the
  // record-mode aggregate rule: a raw measure over a record-currency amount or
  // a record-unit quantity that no declared dimension can group, and a derived
  // sum across units. The dataset compile (`measure-record-mode-grouping.ts`,
  // `service-analytics`) refuses the same dataset with `400 DATASET_INVALID`;
  // this leg refuses it at the save door, where the author is standing.
  // `parsed`, like the dataset rules above, for the same positions. On the
  // runtime door for `dataset` AND `object` (L2 N4, filing gate 7627703965):
  // an object save that turns a summed field to `record` mode, or re-points
  // its code or unit field, breaks every stored dataset that totals it
  // ungrouped, and the compile then refuses each whole dataset. The object
  // write's snapshot carries every stored dataset (`datasets` is never
  // narrowed), so that NEW finding is this write's; a dataset that was already
  // ungrouped before the write is cancelled by the #22118 stored pass as a
  // pre-existing condition on another entry, so an unrelated object edit is
  // not refused for it. A package's "Publish all" and the draft verdict of a
  // package-bound object draft fold the written object's own draft into the
  // objects; this entry is judged there against the fold WITHOUT it
  // (`LIVE_SELF_PASS_ENTRIES` in `runtime-gate.ts`), so the stored pass reads
  // the object's live self and those doors refuse the edit as the item doors do.
  // And for `object_extension` (#42541): an extension that turns a field it
  // adds to `record` mode breaks the same datasets. The door folds the written
  // entry onto its target among the other packages' extensions, and states the
  // package's live extension so a dataset ungrouped before the write cancels.
  {
    name: 'validateDatasetRecordModeMeasures',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-dataset-record-mode-measures.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['dataset', 'object', 'object_extension'],
    run: (stack, ctx) =>
      datasetRecordModeMeasureFindings(
        stack,
        ctx.storedObjectExtensions !== undefined ? { storedObjectExtensions: ctx.storedObjectExtensions } : {},
      ),
  },
  // ADR-0149 D1 — a dataset measure or dimension with neither `synonyms` nor a
  // `description` answers only to its own name and label, so a question asked
  // in a user's own words (or in another language) matches nothing and is
  // answered by an ungoverned object query. Advisory: the dataset is valid and
  // draws every widget bound to it, and one that only feeds charts loses
  // nothing. `parsed`, like the two dataset rules above, because the three read
  // the same positions (`datasets[].dimensions[]` / `.measures[]`) and must be
  // handed one document; `os lint` judges it on its unparsed stack, which the
  // rule tolerates (it reads two optional keys and nothing a default fills).
  //
  // On the runtime publish door for the type that carries the declaration,
  // `dataset`, and nothing else: another type's write would only re-judge a
  // STORED dataset, which the differential cancels as a pre-existing
  // condition. The rule reads the written dataset's own members and no other
  // collection, so the per-write snapshot cannot invent a finding. One finding
  // per member that lacks both keys, on the save response, never a refusal.
  {
    name: 'validateDatasetMemberVocabulary',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-dataset-member-vocabulary.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['dataset'],
    run: (stack) => validateDatasetMemberVocabulary(stack),
  },
  // [#48237] [#48327] A translated text of a dataset's dimension or measure that
  // `DatasetSchema` refuses in the written text's place: a description over 500
  // characters, a label that is another member's synonym. The translation schema
  // takes any string, and at run time the text is left out, so only a reader of
  // that language could notice.
  //
  // On the runtime door for `translation`, the one write that states such a
  // text. The label half reads the live `datasets`, which the snapshot carries.
  // A dataset write that adds the synonym is the next rule's.
  {
    name: 'validateDatasetMemberTranslations',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-dataset-member-translations.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['translation'],
    run: (stack) => validateDatasetMemberTranslations(stack),
  },
  // [#48415] The same clash made from the other side: the translation is
  // published, and a dataset write adds the synonym. Advisory: the dataset is
  // valid, and one label falls back in the languages named.
  //
  // On the runtime door for `dataset`, where the host hands the served catalog
  // (`ctx.servedTranslations`). Like the vocabulary advisory it is said on
  // every save while the clash stands. The commands hand none: there the rule
  // above judges the stack's own bundles, and refuses.
  {
    name: 'validateDatasetSynonymTranslations',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-dataset-synonym-translations.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['dataset'],
    run: (stack, ctx) => validateDatasetSynonymTranslations(stack, ctx.servedTranslations),
  },
  // [#46940] A report, widget or chart that groups a balance measure by its bare
  // date, by that date twice, or with a second balance by two dates: the dataset
  // executor refuses the query, and until now only the reader of the dashboard
  // was told. Advisory: the item still saves and its other tiles draw. The
  // verdict is `judgeBalanceSplit` (`@objectstack/spec/ui`), the executor's own.
  //
  // On the runtime door for every type that carries such a query. It resolves
  // against `stack.datasets` alone, which every per-write snapshot carries, and
  // says nothing of a dataset it cannot find. ⛔ Not `dataset`: the snapshot of a
  // dataset write carries no report or dashboard to judge.
  {
    name: 'validateBalanceSplits',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-balance-splits.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['dashboard', 'report', 'view', 'object', 'page'],
    run: (stack) => validateBalanceSplits(stack),
  },
  // ADR-0049 / #3367 — a dashboard header action naming a dead target ships a
  // button that renders and refuses (or does nothing) on click: a `script`
  // target must name a defined action, a `modal` target must name a declared
  // page (objectstack#6739-A — a modal string target names a PAGE, only).
  // Unresolved `url` routes stay advisory.
  {
    name: 'validateDashboardActionRefs',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-dashboard-action-refs.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateDashboardActionRefs(stack),
  },
  // A dashboard widget `options` key no renderer reads parses clean (the bag
  // is `.passthrough()`) and styles nothing. `@objectstack/sdui-parser`'s
  // `checkDashboardWidgetOptions` already says so for a `dashboard` node in an
  // SDUI page; this entry runs that SAME check over dashboard metadata, at its
  // same level (`warning`) and code (`unconsumed-widget-option`), reading the
  // same `CONSUMED_WIDGET_OPTION_KEYS`. The rule file is an adapter that
  // localizes the check's diagnostics; it holds no key list and no verdict.
  {
    name: 'validateDashboardWidgetOptions',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-dashboard-widget-options.ts',
    surfaces: CLI_ONLY,
    // The judgement is dashboard-local, so the per-write `dashboard` snapshot
    // `validateWidgetBindings` already runs on would carry everything it
    // reads. What holds it at the CLI is scope, not input: crossing an
    // advisory rule onto the Studio/REST/MCP door puts a warning on every
    // dashboard save that writes such a key, which is a rollout decision over
    // stored tenant rows the in-repo corpus does not measure.
    surfaceReason:
      'Advisory, dashboard-local: the per-write dashboard snapshot would carry its input. Held at the CLI ' +
      'doors by scope: crossing an advisory rule onto the Studio/REST/MCP door adds a warning to dashboard ' +
      'saves, a rollout decision over stored tenant rows the in-repo corpus does not measure.',
    run: (stack) => validateDashboardWidgetOptions(stack),
  },
  // #3574 — a filter value like `{current_user}` resolves in no vocabulary. The
  // data engine refuses a query carrying it (`FILTER_TOKEN_UNKNOWN`, 400). When
  // #3574 was filed it reached the engine as a literal and matched nothing: the
  // surface rendered empty with no error, a silent zero indistinguishable from a
  // genuine one at review time.
  {
    name: 'validateFilterTokens',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-filter-tokens.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateFilterTokens(stack),
  },
  // #8793 (the ruled C half of #8690) — a declared dashboard date-range preset
  // name (`last_30_days`, …) authored as a bare ORDERING comparand resolves in
  // no layer: the engine refuses it on a declared temporal field at query time
  // (INVALID_FILTER / 400, PR #8808), and anywhere else it compares as a
  // literal string. This is the authoring-time refusal the ruling shipped
  // alongside the engine door. Two arms (the rule's header is the authority):
  // arm 1 judges the filter literal in isolation — ordering positions only,
  // all three authored filter shapes, no resolution context; arm 2 (#16106,
  // maintainer-ruled 1′) judges equality / membership positions WITH the field
  // type in hand, read from the stack's own `objects` (and `datasets`, to bind
  // a widget or report) — both collections the per-write snapshot carries —
  // and stays silent wherever they are absent. So RUNTIME_NEEDS_FULL_SNAPSHOT
  // still does not apply and the runtime gate runs it for every
  // filter-carrying type the gate already maps: the write path is the one door
  // an AI author uses, and dashboards/views are where the preset vocabulary is
  // near enough to reach for.
  {
    name: 'validatePresetComparands',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-preset-comparands.ts',
    // [#19542] `report` joins under the ADR-0049 ruling. `reports` is already
    // one of this rule's declared scan surfaces (`{ key: 'reports', kind:
    // 'report' }`), walked by `walkAuthoredFilters` into `reports[i]…` paths,
    // so the written report is the subject; the type declares
    // `allowRuntimeCreate: true` and had no `runtimeTypes` row anywhere, which
    // is the declared-not-enforced state the ruling resolves. Arm 2 binds
    // field types from `objects` / `datasets` and stays silent where they are
    // absent, exactly as it does for the five types already listed.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['dashboard', 'view', 'object', 'page', 'flow', 'report'],
    run: (stack) => validatePresetComparands(stack),
  },
  // #5330 — the LITERAL empty combinators (`$and: []`, `$or: []`, `$not: {}`,
  // `{}`). #5322 ruled their RUNTIME meaning to be the boolean identity, and
  // this rule does not touch it: it refuses the literal SPELLINGS at authoring
  // time with a per-shape prescription, which is Prime Directive #12's standard
  // shape (reject at the producer, never tolerate at the consumer) and #5240's
  // same-direction precedent one shape over.
  {
    name: 'validateEmptyCombinators',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-empty-combinators.ts',
    // The one type #4463's P1 slice opened, and the one this rule most needs:
    // a flow CRUD node's `config.filter` is where an empty combinator has the
    // largest blast radius, and the write path is the only door an AI author
    // uses. This rule needs NO resolution context at all — it judges the filter
    // literal in isolation — so RUNTIME_NEEDS_FULL_SNAPSHOT does not apply to
    // it, and widening to the other filter-carrying types (`object`, `view`,
    // `page`, `dashboard`) is a one-line `runtimeTypes` edit once #4463 P2
    // opens them at the gate. Making that call here would widen the gate's
    // dispatch surface on this rule's authority, which is P2's decision.
    //
    // [#19542] `report` is that edit, taken on the ADR-0049 ruling's authority
    // rather than this rule's, and taken for ONE type only. It crosses TOGETHER
    // with `validatePresetComparands` above and for #7220's reason: both judge
    // the SAME authored filter literal on the SAME `{ key: 'reports' }`
    // surface, so an author refused for a bad preset comparand and waved
    // through for a literal `$and: []` on the same report could not predict
    // the door. ⛔ The other four filter-carrying types are untouched here —
    // this card is the six `allowRuntimeCreate` types, not P2's remainder.
    //
    // MEASURED over the shipped report corpus at the door's own snapshot shape
    // before crossing, and NON-VACUOUSLY: 9 reports (showcase 4, todo 5), of
    // which 5 carry an authored filter key this rule and its sibling walk
    // (`runtimeFilter`, one of them nested under `blocks[]`) — 0 findings, with
    // lit synthetic probes refused per arm.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow', 'report'],
    run: (stack) => validateEmptyCombinators(stack),
  },
  // The reference-integrity suite (#3583 §5 D5) — itself a registry, of the
  // rules that answer "does this name resolve to anything?". It reached all
  // three commands before this file existed; it is an entry here so the two
  // registries compose instead of competing, and so its members are covered by
  // the same guard as everything else.
  {
    name: 'validateReferenceIntegrity',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/reference-integrity-suite.ts',
    // Runtime publish gate (#4463): the REFERENCE family. On a flow snapshot the
    // members that answer a flow question run (`validateFlowTemplatePaths`,
    // `validateFlowNodeWrites`, `validateReadonlyFlowWrites`,
    // `validateObjectReferences`); the page/nav/AI members see no such
    // collection in the snapshot and return nothing, and the two that would
    // load `typescript` need a hook/action/react body the snapshot never
    // carries — which is what `runtime-lazy-deps.test.ts` pins.
    //
    // [#9313] `view` joins, and the granularity decision #4463 P2 reserved is
    // taken HERE, in writing: the entry-level `runtimeTypes` says which WRITES
    // dispatch the suite, and the suite's own per-member `runtimeTypes`
    // (`ReferenceIntegrityRule`, default `['flow']`) says which MEMBERS judge
    // that snapshot — the gate passes the written type through
    // `ctx.runtimeWriteType`. A `view` write therefore reaches exactly the two
    // members that judge a list view's field references and resolve only
    // against the `objects` collection the snapshot carries
    // (`validateSearchableFields`, `validateSortableFields`). The whole suite
    // is NOT the right granularity for this door, measured not assumed, and
    // the crossing fails differently per body shape — both ways wrong:
    // `validateActionNameRefs` (error-tier) resolves `views[].list` /
    // `views[].listViews.*` action names against `stack.actions`, a collection
    // no per-write snapshot carries, so on a CONTAINER view write it would
    // refuse every stack-level action the body names (measured:
    // `action-name-undefined` on the snapshot shape, clean on the full stack)
    // — RUNTIME_NEEDS_FULL_SNAPSHOT's exact sentence, on the hottest write
    // type the gate has. On a FLATTENED overlay it has no rung at all, so the
    // crossing would be a silent no-op that reads as coverage — the very shape
    // #9313 was filed about. Flow snapshots are unchanged: every member keeps
    // the default `flow` declaration.
    //
    // [#15254] `object` joins, and the granularity mechanism above is what
    // makes it a NARROW crossing rather than the whole suite arriving at the
    // hottest write door: this entry says an `object` write dispatches the
    // suite; the suite's per-member `runtimeTypes` says exactly ONE member
    // judges that snapshot (`validateObjectFieldRefs`), because it is the
    // only member that resolves an object's references against the object's
    // OWN field map. Every other member keeps `['flow', 'view']` (or the
    // frozen `['flow']` default) and does not run on an object write.
    //
    // The measured state that forced it: `runtimeAuthoringRulesFor('object')`
    // dispatched seven rules and no reference-integrity rule among them, so
    // the ONLY door a Studio tenant has ran no reference-integrity judgement
    // at all on the artifact Studio actually authors — while the app builder
    // mints no `view` items, leaving the members crossed by #9313 with
    // nothing to inspect on the click path. That is not a rule that missed a
    // case; it is a wall whose fourth door was pointed at a surface the click
    // path never produces.
    //
    // ⚠️ This is a REFUSAL widening on the object door, and unlike #4716 it is
    // not fenced by the advisory tier: an object republished with a
    // pre-existing dangling `highlightFields` entry is now refused (422)
    // rather than warned. That is the acceptance bar of the card, stated in
    // its own words ("Warning-level is not enough for the claim; it has to
    // refuse"), and it is called out in the changeset's Migration section
    // because it turns a publish that used to succeed into one that does not.
    // The gate's differential keeps it honest in the one direction that
    // matters: a STORED sibling already in violation is never charged to this
    // write (#4463 D4).
    // [#19143] `dataset` joins, and the same granularity mechanism keeps it a
    // NARROW crossing: this entry says a `dataset` write dispatches the suite;
    // the suite's per-member `runtimeTypes` says exactly TWO members judge that
    // snapshot — `validateDatasetReferences` (the dimension / measure / include
    // / filter-key existence rules, #14105) and `validateObjectReferences`
    // (whose `datasets[].object` rung owns the base-object name, deliberately
    // split off from the rule above so it gets the curated
    // `PLATFORM_PROVIDED_OBJECT_NAMES` ladder). Both resolve only against
    // `stack.objects` and `stack.datasets`, the two collections a per-write
    // snapshot carries, so neither has a missing-collection false-positive
    // channel. Every other member keeps its existing declaration and does not
    // run on a dataset write.
    //
    // The two cross TOGETHER on #7220's reading: they judge the SAME document
    // and their split is an implementation detail of the severity ladder, so an
    // author refused for a dangling dimension field and waved through for a
    // dangling base object could not predict the door.
    //
    // The measured state that forced it: `runtimeAuthoringRulesFor('dataset')`
    // dispatched NOTHING — zero rules, on a type every tenant may create at
    // runtime and whose own existence rules state their failure mode as a chart
    // that renders successfully with empty or wrong numbers.
    //
    // ⚠️ A REFUSAL widening, like #15254's: a dataset republished with a
    // pre-existing dangling field path is now refused (422) rather than stored
    // silently. The gate's differential keeps it honest in the one direction
    // that matters — a STORED sibling already in violation is never charged to
    // this write (#4463 D4). MEASURED over the shipped dataset corpus before
    // crossing, at the door's own snapshot shape: 11 datasets
    // (platform-objects 5, showcase 4, crm 1, todo 1) — 0 findings, with a lit
    // synthetic probe refused.
    // [#19542] `report` joins under the ADR-0049 ruling, and the same
    // granularity mechanism keeps it NARROW: this entry says which WRITES
    // dispatch the suite, the suite's own per-member `runtimeTypes` says which
    // MEMBERS judge that snapshot. A `report` write reaches exactly
    // `validateChartBindings`. Every other member keeps its declaration.
    //
    // ⛔ `skill` is NOT here, BY DESIGN: cross-item reference resolution
    // belongs to the whole-stack rule (ruling `5791822697` on #19527, letter
    // B; ADR-0109 Decision §3). `ai-skill-tool-unresolved` is a verdict of
    // `os validate` / `os lint` / `os build`, and this door NEVER emits it.
    // `validateAiToolReferences` resolves a skill's tools against `stack.tools`,
    // the platform registry, the MCP door's file tools (for a skill offered
    // over MCP) and the materialised `action_<name>` family — and a per-write
    // snapshot carries neither
    // `stack.tools` nor `stack.actions`, while a tool a runtime plugin
    // registers outside the registry is invisible to every static universe.
    // So at this door the member has no truthful `unresolved` verdict to give:
    // the shipped corpus's own AI-exposed stack-level action reads as
    // unresolved here and resolves over the whole stack (the reason pin is the
    // LIT case in `runtime-gate.inert-type-writes.test.ts`). ⛔ Not a hold-out
    // awaiting a wider snapshot: the ruling rejected carrying `actions` /
    // `tools` in `RuntimeStackContext` (a read on every gated write that still
    // leaves the plugin limb false). The member keeps the frozen `flow` default
    // and `skill` has no `TYPE_TO_STACK_KEY` row: with no rule to run it is not
    // a runtime-gated type, so the wiring guard's invariant asks no row of it.
    //
    // ⛔ `action` and `hook` are deliberately NOT here, although this card
    // crosses both types on `validateStackExpressions` above. The suite carries
    // the four body-writes members, which parse authored JS through
    // typescript/sucrase — and an action/hook write is precisely the snapshot
    // that WOULD carry a body for them to parse, so dispatching the suite on
    // those two types is the one crossing that turns `runtime-lazy-deps.test.ts`
    // tier 1 («the parsers load NEVER») from a standing fact into a red. The
    // measurement that named their bridge named `validateStackExpressions`, a
    // CEL-only rule, for exactly this reason.
    // [#35143] `action` joins anyway, and the reason above still holds: since
    // #9313 a write dispatches only the MEMBERS that declare its type, and the
    // four body-writes members keep the frozen `flow` default, so an `action`
    // write reaches `validateObjectReferences` alone (an action's `objectName`,
    // the Seeds and actions family's binding line) and no parser loads —
    // `runtime-lazy-deps.test.ts` gates an action write carrying a body to prove
    // it. `seed` stays out: the save door already refuses a seed over an object
    // nothing resolves (#34864), with the draft and publish-promotion carve-outs
    // a snapshot of served objects cannot see. `hook` stays out: no member
    // judges a hook write.
    // [#30023] `page` joins, NARROW by the same mechanism: a page write reaches
    // only the members that declare `page`. `validateSortableFields` refuses a
    // stored page sort naming a field the list door refuses
    // (`sortable: false`, a `formula`, and since #30093 a field the object
    // does not have, as `page-field-unknown`) at publish rather than at its
    // first fetch. [#41401] `validateRowTableActionRefs` reports, as an
    // advisory, a `row-table` row action naming an action its object does not
    // declare. Every other member keeps its declaration.
    // [#38623] `translation` joins, NARROW by the same mechanism and ADVISORY
    // by the member's own save-door reading: a translation write reaches
    // exactly `validateTranslationReferences`, which at this door judges only
    // the families the snapshot carries (objects, their fields, validation
    // rules and milestones, permission sets) and reports at `warning`, so an
    // orphan key is an advisory on the save answer and never a 422 — a
    // published item naming a key an upgrade removed still loads and saves.
    // This is the `translation` reading the ADR-0049 group B line deferred the
    // wiring to (measured: 85 phantom orphans on the showcase bundle with the
    // rule unrestricted, 0 of 287 keys restricted). Apps and their navigation
    // stay unjudged at this door: the snapshot carries no apps.
    // [#42394] `object_extension` joins, NARROW by the same mechanism: an
    // extension write reaches exactly `validateRelatedListRefs`, the one member
    // that declares `object_extension`, so the placing groups Studio's layout
    // editor writes on a `.custom` extension (`fieldGroups`, `place[].group`)
    // are judged with the extended object as parent: the group's `relatedList`
    // name (`related-list-ref-unknown`) and the child fields it shows
    // (`related-list-column-unknown`). The written entry is the snapshot's own
    // `objectExtensions` member and the baseline carries none, so a finding on
    // it is never cancelled; no context collection is added. Measured before
    // crossing: at 19.0.0 this door ran no suite and stored a group naming no
    // inbound relationship, which drew nothing (a narrowing).
    // `permission` joins, NARROW by the same mechanism and ADVISORY: a
    // permission-set write reaches exactly `validateDeciderWriteUngranted`,
    // which judges the package's live approval flows, carried as subjects,
    // against the written set and never refuses.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow', 'view', 'object', 'dataset', 'report', 'page', 'action', 'translation', 'object_extension', 'permission'],
    run: (stack, ctx) => validateReferenceIntegrity(stack, ctx),
    members: REFERENCE_INTEGRITY_RULES,
  },
  // ADR-0078 / #5068 — the SDUI component-props gate. `PageComponent.properties`
  // is `z.record(z.string(), z.unknown())` and ADR-0089 D3a strictness does not
  // recurse into it, so until this entry existed the 31 typed prop schemas in
  // `ComponentPropsMap` were parsed by NOTHING (#4001 批 17's `no gate`
  // verdict): an undeclared or wrongly-typed prop parsed clean, was retained,
  // and reached objectui's renderer to be ignored there. This dispatches on
  // `type` and judges the bag; unregistered types are skipped, which is a
  // required semantic (`type` is an open union — the example corpus authors 87
  // nodes of 10 types this map does not carry).
  //
  // `normalized` for a reason worth stating, since the props bag survives the
  // Zod parse UNCHANGED and both tiers would otherwise carry the same data: the
  // ADR-0087 conversion layer runs inside `normalizeStackInput`, so a prop
  // spelling a live D2 conversion still rewrites on the load path is already
  // canonical here and is never reported as undeclared — while a schema error
  // elsewhere in the stack cannot take these findings down with it.
  //
  // Gating: every finding is an `error`, so `os validate`, `os build` and
  // `os lint` refuse an undeclared prop, a value the props schema rejects, a
  // missing `dataSource.object` binding and a retired prop (with its
  // prescription). #5068's first step was advisory on purpose — wiring the
  // parse is the precondition for enforcement, not the enforcement (#5020, one
  // surface over) — and the error upgrade was to be its own step once the
  // warning-period inventory was empty. Its blockers (#5728, #5775, #6776's
  // undeclared props, two page rewrites) are all closed. #23026 moved the
  // retired-key class and #23147 the rest, each on an inventory of 0 — the
  // second one over a corpus authored outside this repository too. The rule's
  // module header records both measurements.
  {
    name: 'validateComponentProps',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-component-props.ts',
    // On the runtime door by the ruling of record on #23388 (record
    // 6161173492, letter B), which replaced, for this rule and
    // `validateComponentTypes`, the #4716 discipline both entries were held
    // on (a gating rule reaches the Studio/REST/MCP door only behind a
    // measured false-refusal budget over stored tenant page rows — a
    // discipline a dispatch seat set, not a maintainer ruling). The ruling's
    // principle: a page with a finding is fixed, then saved. No stored-row
    // replay came first, by that ruling.
    //
    // Page-local, MEASURED (#23147): the rule reads `stack.pages` and nothing
    // else — each page's components through `walkPageComponents`, judged
    // against the static `ComponentPropsMap` — and a `page` write's per-write
    // snapshot (`runtime-gate.ts`) carries the written page as `pages[0]`. Over
    // the showcase's 28 pages, the rule's findings through that snapshot were
    // identical to the whole-stack run's findings on the same page, as
    // authored (0 = 0) and with an undeclared key and a wrong-typed prop
    // planted (19 = 19). So the crossing is this `surfaces`/`runtimeTypes`
    // pair and nothing else. Stored pages keep loading and serving: the gate
    // judges writes, never the read path, so only the next save of a page
    // with a finding is refused, with the fix the finding carries.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack) => validateComponentProps(stack),
  },
  // The TYPE half of the same door (#12183's ruling): a component `type` inside
  // a spec-reserved namespace must be vocabulary the platform declares, or the
  // page ships a placeholder scaffold to the end user. Namespace-shaped on
  // purpose — custom/registered types outside the spec's own namespaces are the
  // open string arm's declared story and stay untouched (the accept set and its
  // ledger live in `component-type-vocabulary.ts`, `@objectstack/spec/ui`).
  {
    name: 'validateComponentTypes',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-component-types.ts',
    // On the runtime door by the same ruling of record as
    // `validateComponentProps` above (#23388, record 6161173492, letter B),
    // which crossed this rule in the same change: the #4716 stored-row
    // false-refusal budget it was held on was seat-set, and the maintainer's
    // principle — fix the page, then save it — applies unchanged. A page
    // carrying a type inside a spec-reserved namespace the platform does not
    // declare ships a placeholder to end users, and the refusal names the fix
    // (a declared type, or a type outside the reserved namespaces). Page-local
    // judgment, so the per-write snapshot IS sufficient: the crossing is this
    // `surfaces`/`runtimeTypes` pair and nothing else. Stored pages keep
    // loading and serving; only their next save is judged.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack, ctx) => validateComponentTypes(stack, ctx.sduiManifest),
  },
  // #45095: the NODE half for a component inside another one. The page parse
  // refuses a misspelled or retired key on a component directly in a region or
  // a slot; a nested one stands in a `z.array(z.unknown())` slot that no parse
  // judges. Advisory: a project's own widget can read a key from its nested
  // node today, so a refusal would be a narrowing the maintainer decides.
  // `normalized`, as for its two siblings above.
  {
    name: 'validateNestedComponentNodes',
    tier: 'advisory',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-nested-component-nodes.ts',
    // Page-local: it reads the written page and nothing else, so the per-write
    // `page` snapshot carries its whole input.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack) => validateNestedComponentNodes(stack),
  },
  // #22158, card ① of the ruling of record on #8346 (letter B′): a page that
  // declares `print` is a document, and every block in it must come from the
  // spec's printable block subset (`PRINTABLE_PAGE_COMPONENT_TYPES`). Gating,
  // and on the runtime door from birth — the rule's header says why a
  // stored-row false-refusal budget was zero here by construction: no page
  // could carry `print` before this rule landed. (Its siblings
  // `validateComponentProps` and `validateComponentTypes` crossed later, on
  // the ruling of record on #23388, record 6161173492.)
  {
    name: 'validatePrintPageBlocks',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-print-page-blocks.ts',
    // Page-local: a `page` write's per-write snapshot holds exactly one page,
    // its own (`runtime-gate.ts`), and that page is the whole input. The
    // population it can refuse at the door is the pages that declare `print`,
    // which was empty on every tenant the day the key was declared.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack) => validatePrintPageBlocks(stack),
  },
  // #28663 — a page's `variables` declarations: each named once, by a
  // non-empty name, with a `defaultValue` of its declared `type`. The schema
  // types each entry alone and nothing judged the list, so a duplicate name
  // (the console keeps the last), an empty name (unreachable as `page.NAME`)
  // and a `number` seeded with `"abc"` all published `valid: true`. Gating on
  // every door from birth: page-local, so a `page` write's per-write snapshot
  // (`pages: [item]`) is the whole input. Measured at birth: the shipped
  // corpus declares 5 variables on 2 showcase pages, 0 findings. Stored pages
  // keep loading and serving; only the next save of one with a finding is
  // refused, with the fix.
  {
    name: 'validatePageVariables',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-page-variables.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack) => validatePageVariables(stack),
  },
  // ADR-0065 — a styled node's responsiveStyles must be scopable (needs an
  // `id`), name real CSS properties + design tokens, and carry a `large` base.
  // [#41438] Also the scale (ADR-0167 D6): an off-scale `fontSize` and a
  // status token's raw hex, warnings here; `{ strict: true }` makes them
  // errors for a caller judging first-party pages only, never on this registry.
  // CLI only by the maintainer's ruling on #41438 (first-party pages only): a
  // customer's page save shows none of these findings and is refused by none.
  {
    name: 'validateResponsiveStyles',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-responsive-styles.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateResponsiveStyles(stack),
  },
  // ADR-0080 — a `kind:'html'` page's `source` is parsed (never executed) and
  // compiled to the SDUI tree at save time, so malformed source must fail loudly
  // here (ADR-0078) instead of being stored and breaking only at render.
  {
    name: 'validateJsxPages',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-jsx-pages.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_HTML_SOURCE_COMPILED_AT_SAVE,
    run: (stack, ctx) =>
      validateJsxPages(stack, ctx.sduiManifest ? { manifest: ctx.sduiManifest as never } : {}),
  },
  // ADR-0081 — a `kind:'react'` page's `source` is real React executed at
  // render. Transpiled here (Sucrase, never executed) so a syntax error fails at
  // author time, not at render. Lazy: only a stack with such a page pays.
  {
    name: 'validateReactPages',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-react-pages.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_HEAVY_SOURCE_PARSE,
    run: (stack) => validateReactPages(stack),
  },
  // ADR-0065, source tier — Tailwind `className` in a `kind:'html'`/`'react'`
  // page silently no-ops (the build never scans authored metadata).
  {
    name: 'validatePageSourceStyling',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-page-source-styling.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validatePageSourceStyling(stack),
  },
  // ADR-0066 ⑨ — a `requiredPermissions` entry naming a capability registered
  // nowhere fails closed at runtime. Advisory: another installed package may
  // legitimately provide it.
  {
    name: 'validateCapabilityReferences',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-capability-references.ts',
    surfaces: CLI_ONLY,
    surfaceReason: 'P2 of the runtime publish gate (the Studio, REST and MCP door that runs this registry): '
      + 'the ONE rule the runtime universe makes strictly stronger — the advisory hedge ("another '
      + 'installed package may provide it") is decidable against the live capability registry, so it '
      + 'graduates from advisory to gating there rather than merely being ported. That promotion is a '
      + 'severity change on a published rule id and belongs in its own PR, not riding a wiring change.',
    run: (stack) => validateCapabilityReferences(stack),
  },
  // ADR-0046 §6.7 — a gated book claims its pages by name. `include: '*'` on a
  // book with a `{ permissionSet }` / `{ systemPermission }` audience also
  // claims every doc bound to no package (in every package scope) and hides it
  // from every reader outside the audience. Decidable from the book alone, so it
  // gates, and it judges the written book at the runtime door too: a Studio,
  // REST `/meta` or MCP author of a book is the same author.
  {
    name: 'validateBookAudienceClaims',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-book-audience-claims.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['book'],
    run: (stack) => validateBookAudienceClaims(stack),
  },
  // A flow that LOOKS armed and never launches — silently. Reads the pre-parse
  // tier so an author sees what they wrote.
  //
  // `gating` since #5762, which reviewed the file's rules as one family and
  // split them on a single question: is THIS STACK enough to know the flow is
  // dead? Four rules answer yes and emit `error` — a `config.timeRelative`
  // the spec's own `TimeRelativeTriggerSchema` refuses, one the engine's routing
  // predicate cannot route at all, a `record-*` triggerType outside the
  // closed token grammar `triggerTypeToHookEvents` maps, and (#6637) a
  // `type: 'record_change'` flow whose triggerType the engine's binding resolver
  // routes nowhere, silently demoting it to a manual flow. #20553 made it five: an
  // `api`-bound flow with no usable `config.secret`, which the engine's own
  // `registerFlow` refuses (ADR-0041) — on its OWN entry below
  // (`validateFlowApiTriggerSecret`), because it reads a context input this entry
  // has no use for (#20611). None of those verdicts
  // can be changed by installing a package, so there is no reading under which
  // the flow fires. [#30283] `flow-time-relative-object-mismatch` gates on the
  // same question without being a never-fire verdict: a time-relative start
  // whose `objectName` is not the swept object, which the run never binds while
  // the expression checks type its conditions against it. `flow-trigger-unknown-object` deliberately stayed `warning`
  // (the object may come from another installed package — a hedge this rule
  // cannot decide), as did `flow-draft-status-ambiguous` (draft flows DO fire;
  // that one is ambiguity of intent, not a dead flow). [#24669] The hedge is
  // gone where the runtime publish gate states a package closure: the snapshot
  // then IS that closure, so an unknown trigger object is one the package never
  // declared it may reference, and the id is an `error` there — the dataset and
  // view doors' verdict for the same reference. Without a stated closure (the
  // three CLI commands, a write that names no package) it is still `warning`.
  //
  // Commit ecdfc9411 added a sixth id, `flow-schedule-organization-missing`, at
  // `warning`; #17396 RETIRED it. The criterion above is what retired it: this
  // stack is not enough to know the flow is dead, because a deployment-level
  // switch and the tenancy posture decide whether the key is required, and
  // neither is metadata this file can read. The bind-time near-miss diagnostic
  // stays — it fires only under a walled posture with the switch on, where the
  // key really is required.
  {
    name: 'validateFlowTriggerReadiness',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-flow-trigger-readiness.ts',
    // Runtime publish gate (#4463): the FLOW family. Its `error` findings now
    // REFUSE a `state: 'active'` write (P1 gates on `error` only); the rules that
    // stayed `warning` keep being logged as advisories. The gate judges a
    // snapshot whose `flows` holds only the written item and subtracts the
    // baseline's findings, so this refuses the dead flow's own publish — never
    // another flow's save on account of a stored one. [#24669] The gate's
    // stated package closure is handed on, so an out-of-closure trigger object
    // refuses the publish too; the CLI never states one.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack, ctx) =>
      validateFlowTriggerReadiness(stack, ctx.packageScope ? { packageScope: ctx.packageScope } : {}),
  },
  // #20553 — `flow-api-trigger-secret-missing`, split out of the entry above as
  // its own exported rule. Same family, same `error`, all three commands.
  //
  // #20611 — and the runtime publish gate too. The flow read path withholds
  // `config.secret` from every served definition (#20552), and `saveMetaItem`
  // restores the stored secret only just before the put, AFTER this table has
  // judged the body the caller sent — deliberately, so no gate handles a
  // restored credential. So the gate is handed the POSITIONS that restore will
  // fill (`AuthoringRuleContext.restoredCredentialPaths`), and the rule reads a
  // withheld-and-stored secret as present: a signed flow's ordinary
  // GET → edit → PUT passes, and a secretless `api` flow is refused at `/meta`
  // with this id instead of being stored for the engine to refuse at
  // registration.
  // #35143 — a `subflow` / `map` node calling a flow that does not exist.
  // One verdict per door (the rule's docblock): on the CLI a `warning`, since
  // another installed package may ship the called flow; at the runtime publish
  // gate an `error`, judged against the deployment's flow names the host
  // states (`deploymentFlowNames`), because the gate's own flow snapshot holds
  // just the written flow. With no stated names, or none, the runtime gate's
  // pass judges nothing: a call to another stored flow cannot be told from a
  // call to a missing one there.
  {
    name: 'validateFlowSubflowTargets',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-flow-trigger-readiness.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack, ctx) => {
      if (ctx.runtimeWriteType === undefined) return validateFlowSubflowTargets(stack);
      if (ctx.deploymentFlowNames === undefined || ctx.deploymentFlowNames.size === 0) return [];
      return validateFlowSubflowTargets(stack, { deploymentFlowNames: ctx.deploymentFlowNames });
    },
  },
  {
    name: 'validateFlowApiTriggerSecret',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-flow-trigger-readiness.ts',
    // Runtime publish gate (#20611): judged on the per-write snapshot like the
    // entry above, with the host's restored-credential positions read as
    // present. The CLI never sets that input, so there the author's own
    // `config.secret` is the whole answer.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack, ctx) =>
      validateFlowApiTriggerSecret(stack, { restoredCredentialPaths: ctx.restoredCredentialPaths }),
  },
  // ADR-0090 D3 fallout — an approval `{ type: 'role' }` resolves against the
  // better-auth org-membership tier, not positions, so a position name authored
  // there routes the approval to nobody; and an expression approver that does
  // not parse can never resolve. The rule whose absence from `os build` and
  // `os validate` was #4409's worked example: it gates, and it ran on `os lint`
  // alone, so a broken approval flow built and published green.
  {
    name: 'validateApprovalApprovers',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-approval-approvers.ts',
    // Runtime publish gate (#4463): the APPROVAL family, and the issue's worked
    // example both times. #4409 fixed it for `os build`; a tenant saving the
    // same broken expression approver from Studio still sailed through, because
    // `approver.value` is just a string to Zod. It is not just a string here.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    // At the runtime door a flow is authored in the deployment, so a
    // `platform_admin` approver in it is refused there (`atSaveDoor`, read off
    // `runtimeWriteType`'s presence; see that field).
    run: (stack, ctx) => validateApprovalApprovers(stack, { atSaveDoor: ctx.runtimeWriteType !== undefined }),
  },
  // ADR-0079 — `titleFormat` is retired in favour of `nameField`, and the
  // ruling of record on #29007 (6574393684, letter B) refuses it: an object
  // definition that declares one is refused at the metadata save gate and by
  // `os validate`. `gating` because a declared template titles nothing — the
  // explicit or stamped `nameField` outranks it — so a save that accepts it is
  // a silent no-op. The schema still parses the key, so a stored object that
  // carries it keeps loading; the runtime gate charges a finding on the
  // written item to the write itself (`runtime-gate.ts`, "Re-saving a row is
  // writing it"), so the row is refused when it is next saved, and a draft
  // save passes until it is published (#4463 D1). Pre-parse: the predicate
  // reads one authored key, and the finding must survive an unrelated schema
  // error elsewhere in the stack.
  {
    name: 'validateTitleFormatRetired',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-record-title.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object'],
    run: (stack) => validateTitleFormatRetired(stack),
  },
  // ADR-0079 — an object with no resolvable title ships records with no
  // meaningful name. Advisory: auto-provision and the `Record #<id>` floor
  // keep it from ever being fatal.
  {
    name: 'validateRecordTitle',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-record-title.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_OBJECT_ADVISORY_VOLUME,
    run: (stack) => validateRecordTitle(stack),
  },
  // A full record page's hand-written header whose title or action order
  // differs from what the standard page (the phone, the drawer, the preview)
  // draws for the same record: the record's name field, and the actions sorted
  // by their own `order` / `variant`. Advisory: the page renders as written,
  // and a static read sees neither visibility nor the actions other packages
  // attach (`validate-record-page-header.ts` lists what it cannot see).
  //
  // Runtime publish gate: a `page` write's snapshot carries `objects` as
  // context, which is every input but the stack-level `actions` collection;
  // a header naming an action the snapshot does not show on its object is
  // not judged, so a partial snapshot can only make the rule quieter, never
  // invent a finding. Both findings ride back on the 2xx `advisories`.
  {
    name: 'validateRecordPageHeader',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-record-page-header.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack) => validateRecordPageHeader(stack),
  },
  // [#15922] A declared field that nothing in the stack reads or displays —
  // the field-level remainder of #4698's "declared but never read" class,
  // landed here under the hotcrm#1543 ruling. Object-aware (the same name on
  // two objects gets two verdicts) and advisory: a consumer can live outside
  // the stack (an API client, another package's hook, a Studio-authored view),
  // so the ceiling for a static check is a warning — a refusal would narrow
  // the authorable surface and is the maintainer's call. `normalized` because
  // it needs no parsed stack (it resolves names, not shapes), so `os lint`
  // runs it too.
  //
  // CLI-only for the FULL-SNAPSHOT reason, and it is the sharpest instance of
  // that reason in the table: the rule's whole verdict is the ABSENCE of a
  // reference across views / pages / flows / datasets, none of which the
  // per-write snapshot carries, so on an object write it would report every
  // field of the written object as inert.
  {
    name: 'validateFieldConsumers',
    tier: 'advisory',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-field-consumers.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateFieldConsumers(stack),
  },
  // ADR-0085 — `stageField` / `highlightFields` / `Field.group` are pointers
  // into the object's field map; a dangling one is Zod-valid and silently inert
  // at render. Advisory: every consumer degrades gracefully.
  {
    name: 'validateSemanticRoles',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-semantic-roles.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_OBJECT_ADVISORY_VOLUME,
    run: (stack) => validateSemanticRoles(stack),
  },
  // #2578 / #4449 — a form section's field reference that resolves to nothing
  // (silently not rendered), and a `section.group` naming a field group the
  // object does not declare. Advisory: the renderer skips the unknown field, so
  // nothing is broken — but each is almost certainly an authoring mistake, and
  // until #4449 this rule ran on no command at all. [#17328] It used to carry a
  // third finding, `absolute-colspan-discouraged`; that one was withdrawn —
  // `validate-form-layout.ts`'s module note carries the measurement.
  // Pure structured-metadata walk (no lazy dependency), so wiring it to all
  // three costs nothing measurable.
  //
  // [#29309; ADR-0159 D9] Runtime publish gate: from protocol 19 a form is a
  // `form` item, so the rule runs on a `form` write, in place of the `view`
  // write it ran on while a view held forms. A `form` write's snapshot carries
  // `objects` as context, and the rule reads nothing else beside the written
  // form — the bound object's fields and its `fieldGroups`. Measured at the two doors
  // that run this registry (an active save, a publish): the universe is the
  // registry's merged objects (`getAllObjects`, the overlay and every extender
  // folded on, the shape `getObject` serves) with the stored rows folded on by
  // the read API's own merge, so an extension field is known and no phantom is
  // reported. So RUNTIME_NEEDS_FULL_SNAPSHOT no longer held here. Advisory,
  // so both findings ride back on the 2xx `advisories` and nothing is refused.
  // An object outside the write's package closure is not in the snapshot and
  // the rule then judges that form not at all (both checks skip an unknown
  // object), never reports it. `object` is not declared, for the reason the
  // file-field rule below gives.
  {
    name: 'validateFormLayout',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-form-layout.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['form'],
    run: (stack) => validateFormLayout(stack),
  },
  // [ADR-0159 ruled question 3 = A] An authored `form` left open on a public
  // address another form of the stack holds (authored or projected out of an
  // old `view` shape). Gating. The runtime half is the save door's own
  // `FORM_ADDRESS_TAKEN` refusal, judged over the effective `form` read, which
  // a per-write snapshot does not carry.
  {
    name: 'validateFormPublicAddresses',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-form-items.ts',
    surfaces: CLI_ONLY,
    surfaceReason:
      'The runtime door judges the same clash over the effective `form` read (`formAddressClashRefusal`, ' +
      '`409 FORM_ADDRESS_TAKEN`): a per-write snapshot carries no other form, so the gate would judge nothing.',
    run: (stack) => validateFormPublicAddresses(stack),
  },
  // [ADR-0159 D1] An authored `form` no link and no action reaches. Advisory.
  // It succeeds `form-view-internal-not-loaded`, retired with protocol 19: a
  // `view` holds no form there, so that rule had nothing left to read.
  {
    name: 'validateFormConsumers',
    tier: 'advisory',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-form-items.ts',
    surfaces: CLI_ONLY,
    surfaceReason:
      'Advisory for the app author at the check tools: a form nothing reaches still installs and runs, so the ' +
      'runtime door has nothing to refuse.',
    run: (stack) => validateFormConsumers(stack),
  },
  // Ruling C on #25572 (#25650) — a form open to anonymous intake that
  // declares a file field (a `FILE_REFERENCE_TYPES` type on the bound object)
  // is refused: no visitor can upload a file, so the field can never be
  // filled. The prescription is the ruled route: register and sign in, then
  // fill a form that is not public. Gating, so all three commands run it.
  //
  // Runtime publish gate ([ADR-0159 D9]: on a `form` write, in place of the
  // `view` write it ran on while a view held forms): a `form` write's snapshot
  // carries `objects` as context, which is every input this rule reads, so the
  // form's publish is refused at the key. `object` is deliberately not
  // declared: an object write's snapshot carries no forms, so the rule would
  // judge nothing there.
  {
    name: 'validatePublicFormFileFields',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-public-form-file-fields.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['form'],
    run: (stack) => validatePublicFormFileFields(stack),
  },
  // Ruling C on #39852 — an object-required field (no default) inside a form
  // section whose `visibleWhen` reads the acting user is refused: a signed-in
  // user the predicate hides the section from cannot create a record through
  // the form, and the record save, which reads no form (#13252), names a field
  // off their screen.
  // The author-time fence ADR-0113 names, moved off the retired `view`
  // inspector into the one registry every door runs. Gating, so all three
  // commands run it. Runtime publish gate: a `form` write's snapshot carries
  // `objects` as context; `object` is not declared, for the reason the
  // file-field rule above gives.
  {
    name: 'validateRequiredInGatedSections',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-required-in-gated-section.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['form'],
    run: (stack) => validateRequiredInGatedSections(stack),
  },
  // Ruling B on #28005 — a form's `thank-you` panel may name, as
  // `{{record.field_name}}`, only a field the engine generates on insert
  // (`RUNTIME_OWNED_FIELD_TYPES`): any other stored value may come from a hook
  // the anonymous form grant cannot read, and the public submit answer never
  // carries it. Gating, so all three commands run it.
  //
  // Runtime publish gate: a `form` or `page` write's snapshot carries
  // `objects` as context, which is every input this rule reads ([ADR-0159 D9]:
  // `form` in place of `view`, which holds no form from protocol 19). `object` is
  // not declared, for the reason the file-field rule above gives.
  {
    name: 'validateThankYouRecordFields',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-thank-you-record-fields.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['form', 'page'],
    run: (stack) => validateThankYouRecordFields(stack),
  },
  // ADR-0078 Phase 3 (Tier-A `action-locations`) — an action that declares no
  // `locations` and that no view places by name renders on no surface at all.
  // objectui#3142 made that measurable: four renderers used to show an
  // undeclared action anyway, and now none does. Advisory: a view in another
  // installed package may be the one placing it, and `locations: []` (the
  // documented headless shape) is deliberately never flagged.
  {
    name: 'validateActionLocations',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-action-locations.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateActionLocations(stack),
  },
  // [#36366] An object's action layout (`actionLayout`, and an object
  // extension's) naming no action of the object, or one not placed in the
  // scope its arm arranges: the name draws nothing. Gating, because the
  // author's arrangement is lost without a word otherwise. CLI only: the runtime
  // snapshot carries no stack `actions`, so an action bound by `objectName`
  // would read as unknown there; the design mode's Save checks the names
  // against the served object before it writes.
  {
    name: 'validateObjectActionLayout',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-object-action-layout.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateObjectActionLayout(stack),
  },
  // A standalone action that declares a location but no `objectName` binds to
  // no object, so the button it declares never renders (every location is an
  // object's surface). The handler still runs: an object-less action answers
  // every object's action route (`resolveActionByPackage` falls through to the
  // global scope). Gating: the placement the declaration names can never work. On the runtime door for an
  // `action` write, whose snapshot carries the written action itself.
  {
    name: 'validateActionObjectBinding',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-action-object-binding.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['action'],
    run: (stack) => validateActionObjectBinding(stack),
  },
  // An `ai.exposed` action whose `visible` / `disabled` condition reads record
  // fields no validation or hook of its object covers: the condition hides the
  // button only, and agents and the API still run the action. Advisory: the
  // action's own body may refuse, which no static read sees. CLI only: the
  // per-write snapshot carries no `hooks`, and a hook counts as a guard, so the
  // door would warn on an object a hook already guards.
  {
    name: 'validateActionVisibleOnlyGuard',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-action-visible-only-guard.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateActionVisibleOnlyGuard(stack),
  },
  // [ADR-0142 D5] An assignment rule naming a user id carries one
  // organization's data in package metadata, and one targeting a declared queue
  // with no member parks every row it matches. Advisory: the engine never
  // refuses an insert on a rule's account. CLI-only — the queue check reads the
  // stack's `queues` beside its `assignmentRules`.
  {
    name: 'validateAssignmentRules',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-assignment-rules.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateAssignmentRules(stack),
  },
  // [ADR-0160 D1] Context packs that name an object or field the stack does not
  // define, a related list with no link to the root, or a body that is not
  // long text. Advisory: the tool reads what resolves and states nothing about
  // the rest, so the author hears it here.
  //
  // [ADR-0160 D1] "Reported at save and by `os validate`": on the runtime
  // publish door for `ai_context`, the door a Studio / REST `/meta` / MCP
  // author of a pack has. The rule reads `aiContexts` and `objects` and no
  // other collection; `objects` is the context every per-write snapshot
  // carries, and the written pack is the sole member of its own collection.
  // Under a stated package scope that `objects` is the write's closure, not
  // every installed object, so the scope is passed through and an object
  // outside it is worded for the closure with `closureDependencyRemedy`, as
  // every save-door rule judging an object name under a scope does. The
  // findings ride the 2xx `advisories`; with no scope they carry the rule ids
  // and messages `os validate` prints. The save is never refused for them, as
  // for every advisory rule on this door.
  {
    name: 'validateAiContext',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-ai-context.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['ai_context'],
    run: (stack, ctx) => validateAiContext(stack, ctx.packageScope ? { packageScope: ctx.packageScope } : {}),
  },
  // [ADR-0161 K4, row 4] Knowledge sources whose object or a listed field the
  // stack does not have, whose object the API does not serve for `search`, or
  // that index a system object which does not opt into AI reads (the gates of
  // the knowledge service's admission that need no principal), and a listed
  // credential-class or `internal` field, which the index never carries.
  //
  // GATING, and on the runtime publish door for `knowledge_source`: ADR-0161
  // K4 says an item "is refused when the object or a named field does not
  // exist" and that "a packaged item meets the gates that need no principal in
  // `os validate` and at publish". That is the departure from the
  // `validateAiContext` row above, which only advises at publish because a
  // context pack still reads what resolves; a source that fails one of these
  // has nothing to index (a missing object), indexes no text for a member (a
  // missing field), or is never searched for a caller the service judges (a
  // gated object). The rule reads `knowledgeSources`, `objects` (and the
  // stack's own extensions), `manifest.dependencies` and no other collection;
  // `objects` is the context every per-write snapshot carries, and the
  // written source is the sole member of its own collection. Under a stated
  // package scope that `objects` is the write's closure, so the scope is
  // passed through and an object outside it is worded for the closure with
  // `closureDependencyRemedy`. With no scope `objects` is the whole
  // collection the host serves (`wholeCollection`), so an unresolved object
  // is an error there too; only the CLI, where a manifest dependency the
  // artifact does not carry may define it, hedges it as a warning (the
  // `flow-trigger-unknown-object` split). An `error` refuses the publish
  // (422), the `warning`s ride the 2xx `advisories`.
  {
    name: 'validateKnowledgeSource',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-knowledge-source.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['knowledge_source'],
    run: (stack, ctx) =>
      validateKnowledgeSource(stack, {
        ...(ctx.packageScope ? { packageScope: ctx.packageScope } : {}),
        wholeCollection: ctx.runtimeWriteType !== undefined && !ctx.packageScope,
      }),
  },
  // [ADR-0153 D1–D4, #32062] A mapping that names a source, judged at the
  // metadata door in the words `defineStack` refuses it with. It reads
  // `mappings` and `objects`; the written mapping is the sole member of its
  // collection, and `objects` is what the host serves, or the write's package
  // closure. An object outside that is a warning, never an error: it may be
  // published later, or sit in a package this one does not declare.
  {
    name: 'validateSourcedMapping',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-sourced-mapping.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['mapping'],
    run: (stack, ctx) =>
      validateSourcedMapping(stack, {
        atDoor: ctx.runtimeWriteType !== undefined,
        ...(ctx.packageScope ? { packageScope: ctx.packageScope } : {}),
      }),
  },
  // [ADR-0109 amendment, the M2 lint row of "Who enforces what, by milestone"]
  // A tool record's binding judged against its target: the target exists and
  // is in the record's reach (own package; the pair's base app, A9), an
  // `action` target has a headless path, every input the action requires has
  // a source, and an advisory where a record fixes an input of an action that
  // MCP still runs un-narrowed (A12). GATING: each error names a binding the
  // tool-record door refuses on every call. Protocol 19's semantic entry
  // `tool-record-binding-target-checked` carries the narrowing.
  //
  // [ruled A′ on objectstack#40552] The publish verdict is the second door the
  // ADR's paragraph under its table owes, for a record saved in an environment:
  // on a `tool` write the host hands in the packages' targets as a side input
  // (`toolRecordReach`), so the per-write snapshot (`RuntimeStackContext`)
  // still carries no `actions`, and the ruling that keeps them out of it keeps
  // governing `skill` writes (the `validateAiToolReferences` note in
  // `reference-integrity-suite.ts`). Without that input the door judges
  // nothing: the host says so on the verdict.
  {
    name: 'validateAiToolRecords',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-ai-tool-records.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['tool'],
    run: (stack, ctx) => {
      if (ctx.runtimeWriteType === undefined) return validateAiToolRecords(stack);
      return ctx.toolRecordReach !== undefined ? validateAiToolRecords(stack, ctx.toolRecordReach) : [];
    },
  },
  // [ADR-0164 D1, point 1 「三处都拦」] What a customer agent may declare:
  // no platform-reserved name, no `surface: 'build'`, `ask`-surface skills
  // only (`access` / `permissions` are the retired keys the strict agent
  // parse refuses before this `parsed` rule runs, #40906; an older package's
  // agent is converted forward first). GATING on all three commands
  // (the package build) and on the runtime `agent` door (publish); the
  // install-local door (`@objectstack/cloud-connection`) asks the same
  // judgement, `customerAgentBoundViolations` (`@objectstack/lint/runtime`),
  // of every agent the install would register — each package body's, each
  // body's nested `plugins[]` entries', and a multi-package artifact's
  // residual top level. A platform package's stack (manifest scope
  // `system` / `cloud`) is not judged here. The `app.defaultAgent` limb of
  // the same module stays in the reference-integrity suite at `warning`.
  {
    name: 'validateAgentDeclarations',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-ai-agent-authoring.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['agent'],
    run: (stack, ctx) =>
      validateAgentDeclarations(stack, ctx.agentSkills !== undefined ? { agentSkills: ctx.agentSkills } : {}),
  },
  // [cloud#5023 slice 1] An agent's `writeBack` target: an object the stack
  // has, a field it declares, of type text / textarea / markdown. GATING on
  // all three commands and on the runtime `agent` door (the slice's
  // acceptance: such a target is refused at publish with the reason). The
  // rule reads `agents` and `objects` and no other collection; `objects` is
  // the context every per-write snapshot carries, and under a stated package
  // scope it is the write's closure, so the scope is passed through as the
  // `validateKnowledgeSource` row does.
  {
    name: 'validateAgentWriteBack',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-agent-write-back.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['agent'],
    run: (stack, ctx) =>
      validateAgentWriteBack(stack, {
        ...(ctx.packageScope ? { packageScope: ctx.packageScope } : {}),
        wholeCollection: ctx.runtimeWriteType !== undefined && !ctx.packageScope,
      }),
  },
  // [#34613] `validateSeedReplaySafety` (framework#3434, the `insert`-mode
  // replay warning) is retired: `SeedMode` itself refuses `insert` and
  // `replace` at parse (ruling 6942780880), so no stack this rule could flag
  // gets past the schema.
  // framework#3433 follow-up — #3433 exempts seed writes from the
  // `state_machine` rule, so a seeded status the FSM does not declare is no
  // longer rejected at write time. Re-added at author time; advisory, because
  // the exemption itself is legitimate.
  {
    name: 'validateSeedStateMachine',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-seed-state-machine.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateSeedStateMachine(stack),
  },
  // [#35143] A seed record key, or a seed `columns` key, that names no column
  // of the dataset's object (`seed-record-unknown-field`). The seed load writes
  // each record through the engine's insert, whose declared-field door refuses
  // the key, so the record is dropped at boot while the build read as passed.
  // `defineSeed` refuses it when it runs; a plain `data[]` entry and a `seed`
  // saved at the runtime door were judged by nothing before the load. GATING
  // on all three commands and on the runtime `seed` door. The columns are the
  // object's fields as served — the stack's own extensions folded in on the
  // CLI; at the door the deployment's served objects (`context.objects`) — plus
  // the system columns injected on that object. A dataset whose object the
  // snapshot does not hold is not judged here.
  {
    name: 'validateSeedRecordKeys',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-seed-record-keys.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['seed'],
    run: (stack, ctx) => validateSeedRecordKeys(stack, objectsAsServed(stack, ctx.storedObjectExtensions ?? []).objects),
  },
  // [#41938] A seed record of an `upsert` or `update` dataset that repeats the
  // key of an earlier record (`seed-record-key-repeated`). The load read the
  // object's rows once, before the dataset, so `upsert` inserted both records
  // as two rows for one key with a success receipt, and every replay wrote
  // both over the one row the key finds. The load now keeps the first and
  // refuses the rest; this rule refuses the dataset when it is published.
  // `ignore` (the default) never writes a matched row and is not judged. GATING on all three commands and
  // on the runtime `seed` door. [#41986] It also judges two writing datasets of
  // one object that name one key and set a column both name to different
  // values (they rewrote the row on every load). One package's datasets are
  // judged by that package's own run. [#42086] Two package bodies of a composed
  // stack are judged once, by the union run, in load order (dependency order,
  // then `packages[]`), naming both packages; the earlier package's value
  // stays (ruling 7865226946). A masked column (`secret`, `password`) is judged
  // between two packages only: both setting it on one key is refused without
  // comparing the values, named by its column alone. Top-level datasets no
  // body carries are judged together by the union run, never against a body;
  // the load judges that pair. The runtime door sees the one `seed` item being
  // written, so there a clash with another dataset is the load's to refuse,
  // by the environment's load order, as at every door that loads seeds.
  {
    name: 'validateSeedRepeatedKeys',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-seed-repeated-keys.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['seed'],
    run: (stack) => validateSeedRepeatedKeys(stack),
  },
  // [#48059] A record of a dataset with `sample: false`, a row the app needs on
  // every installation, whose reference names a row of the sample data
  // (`seed-needed-row-names-sample`). Once the samples are purged, or were not
  // loaded, the link lands empty or the record is refused. ADVISORY: an
  // optional link is fine without its sample. Judges two datasets against each
  // other, so the runtime door, which sees one `seed` item, does not ask it.
  {
    name: 'validateSeedNeededLinks',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-seed-needed-links.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack, ctx) => validateSeedNeededLinks({ ...stack, objects: objectsAsServed(stack, ctx.storedObjectExtensions ?? []).objects }),
  },
  // [#48059] A dataset with `sample: false` names an object its own package
  // does not define (`seed-needed-object-not-own`). GATING, as the install
  // refuses it too (`foreignNeededSeeds`, per package body). The runtime door
  // sees one `seed` item and not the objects of its package.
  {
    name: 'validateSeedNeededObjects',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-seed-needed-objects.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateSeedNeededObjects(stack),
  },
  // An active state machine with no (or an empty) `initialStates`: a record
  // can be born in any state, and a `''` target can never land (the engine
  // refuses emptying a set state without an entry contract). Gating: the
  // declaration works against its author on every create or clear. Reads the object's own body alone, so it judges an `object` write
  // at the runtime door exactly as on the CLI.
  {
    name: 'validateInertObjectDeclarations',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-inert-object-declarations.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object'],
    run: (stack) => validateInertObjectDeclarations(stack),
  },
  // ADR-0089 D3b — a mis-layered binding root, plus (#6128) the bare-identifier
  // gate and (#6253) the syntax gate. This entry used to read "pre-parse: the
  // schema folds `visibleOn`/`visibility` into `visibleWhen` during parse, so
  // the alias the author wrote is gone from `result.data`". Measured false at
  // #6073: the ADR-0087 D2 conversions did that fold INSIDE
  // `normalizeStackInput` (until both aliases retired at 18, #23543 F4), one
  // layer BEFORE this tier, so on every spec-valid
  // alias site the alias-KEY rule reported zero here too.
  //
  // #6318 closed that: `visibility-alias-deprecated` was RETIRED rather than
  // re-anchored. Re-anchoring would have had to move this entry's input to a
  // pre-`normalizeStackInput` value that `runAuthoringRules` does not accept —
  // a change to this package's external input contract, and the maintainer's
  // call, not a rule file's. Retirement is ADR-0049 (declared ≠ enforced) and
  // costs no author a signal: the same D2 conversion already shouts through
  // `warnConversionNotice` in `defineStack`, naming the site, the conversion and
  // the protocol-16 retirement window — better wording than the rule ever had.
  //
  // Every rule left in the family judges the predicate's VALUE, and the value
  // moves into `visibleWhen` intact, so all three report normally on this tier.
  // The tier therefore stays `normalized` on its SURVIVING justification (a
  // finding still reaches the author when an unrelated schema error would stop
  // the parse — see `AuthoringRuleInputTier`), never on the retired
  // "pre-parse evidence" one.
  //
  // `gating` since #6128: `visibility-bare-identifier` emits `error`. The two
  // ADR-0089 rules stay advisory findings within it — the tier is a property of
  // the RULE FUNCTION (can it emit `error`?), and the per-finding severity is
  // what decides whether any given diagnostic gates, exactly as `lintFlowPatterns`
  // has worked since #3760. The promotion follows the #5762 precedent: a family
  // that gains an `error` finding moves its registry tier in the same edit.
  //
  // ─── The `views[]` visibility-predicate FAMILY at the runtime door (#7220) ───
  //
  // This entry and `validatePredicatePathRefs` below moved to `runtime-publish`
  // in ONE edit, on the maintainer's 2026-08-10 ruling, sequenced after #4717's
  // `advisories` channel landed (PR #7435). Before that move a `view` written
  // through Studio / REST `/meta` / MCP — the only door most tenants have, and
  // the door AI authors use — was judged by NONE of the family's rule ids (six
  // at the time of the move; seven since #7659 added
  // `predicate-rhs-path-shaped` inside the second entry).
  //
  // They move together on purpose, and the two entries carry one comment because
  // they are one wall: #7214's implementer wired its own rule here alone and then
  // REVERTED it, because a `view` refused for an unresolvable predicate PATH
  // while a predicate that does not parse at all walks through the same door is
  // less predictable than refusing neither. A half-wired wall is worse than an
  // unwired one, so `authoring-rule-wiring.test.ts` now pins the family property
  // directly: every id on this surface is gated at the runtime door, or none is.
  //
  // The previous `surfaceReason` on THIS entry was `RUNTIME_NEEDS_FULL_SNAPSHOT`,
  // and re-measuring it at move time found it false: both rule functions read
  // `stack.views` and `stack.pages` and NO other collection — never `objects` —
  // so the per-write snapshot the gate builds is not partial for them, it is
  // complete. (`pages` is simply absent on a `view` write, so the page half
  // contributes zero findings to both differential passes rather than inventing
  // any.) The reason was not describing this rule; it was the default a rule got
  // when nobody measured, which is the #4409/#4463 defect one layer in.
  //
  // ─── …and on `page` writes too (#24491), per ruling B on #23388 ───
  //
  // The family runs for `page` as well as `view`, on the principle of the
  // ruling of record 6161173492 on #23388 (letter B), which moved the two page
  // component rules (`validateComponentProps`, `validateComponentTypes`) to this
  // door: a page with a finding is fixed, then saved, so one rule holds at
  // every door that accepts a page. Before this, a page component `visibleWhen`
  // calling a function nothing registers (`totallyBogusFn(1)`) was refused by
  // `os validate` / `os build` / `os lint` and saved clean through Studio,
  // REST `/meta/page` and MCP. The door's finding is now the build's: the same
  // rule id, location, message and hint.
  //
  // The crossing needed no gate change. `page` already maps to `pages`, and a
  // page snapshot holds the item as `pages: [item]` with no `views`, so the
  // view half contributes zero findings on a page write, as the page half does
  // on a view write. `validatePredicatePathRefs` walks `stack.views` only (its
  // oracle is a schema-bound form's `schemaId`, which a page component does not
  // declare), so it judges nothing on a page at either door. It declares `page`
  // because the family is one wall on the type axis too, which
  // `authoring-rule-wiring.test.ts` pins.
  //
  // Stored pages: the gate judges writes, never the boot or read path, so a
  // stored page carrying such a predicate keeps loading and serving, and its
  // next save is refused with the fix. Measured at the crossing: 36 shipped
  // pages (the examples, `platform-objects`, the plugins, `qa`), 8 component
  // `visibleWhen` sites, 0 findings from either rule.
  //
  // Runtime input tier: the gate hands the rules the body as persisted, without
  // `normalizeStackInput`. That costs the family nothing: the door parses the
  // body against the spec first (a 422 on refusal), and since the ADR-0089
  // aliases retired at 18 (#23543 F4) an accepted body spells the predicate
  // `visibleWhen` only, the one key the family reads — on a page component as
  // on a view form (the page-side `visibility` retired with the view-side
  // `visibleOn`).
  //
  // ─── …and on `app` writes (#28663) ───
  //
  // An app navigation entry's `visible` is a predicate the console evaluates
  // as CEL (#27457), and its gate falls CLOSED: a `visible` that does not parse
  // hides the entry from every viewer. Before this, `"'org_owner' in"` there
  // saved, read `valid: true` as a draft, published and passed `os validate`,
  // while the same fault in a page `visibleWhen` was refused. The rule now
  // walks `apps[].navigation` / `areas[].navigation` (and `children`) for what
  // no binding can repair: syntax, size, and since #46879 what the engine
  // refuses on every evaluation. The rule's module note says why the
  // root-binding verdicts stay off a nav entry. `app` maps to `apps`, and an app snapshot
  // holds the item as `apps: [item]` with no `views` or `pages`, so the view
  // and page halves contribute nothing on an app write, as the app half
  // contributes nothing on a view or page write. `validatePredicatePathRefs`
  // declares `app` with it for the one-wall reason above and judges nothing
  // there. Stored apps keep loading and serving; only the next save of an app
  // with such a predicate is refused, with the fix.
  //
  // ─── …and on `form` writes, in place of `view` (ADR-0159 D9) ───
  //
  // From protocol 19 a form is a `form` item and a view holds lists only, so
  // the half that judged a view's form sections judges a `forms:` item's, and
  // the family declares `form` where it declared `view`. `form` maps to
  // `forms`, and a form snapshot holds the item as `forms: [item]`. A `view`
  // write carries no form section to judge. `validatePredicatePathRefs` reads
  // schema-bound metadata forms only and gains no `forms:` arm; it declares
  // `form` with its sibling for the one-wall reason above and judges nothing
  // there.
  {
    name: 'validateVisibilityPredicates',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-visibility-predicates.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['form', 'page', 'app'],
    run: (stack) => validateVisibilityPredicates(stack),
  },
  // #7010 — the same predicate surface, one question further in. The three
  // ADR-0089 D3b rules above judge a predicate's SHAPE (does it parse, is it
  // rooted, is the root right for the layer) and never open the target schema,
  // so `data.tpye == 'formula'` passes all three and still resolves to nothing.
  // This rule resolves the PATH against the schema the form edits — the closed
  // `getMetadataTypeSchema` key set — and is therefore immune to the CEL
  // type-name blind spot that made #6248's gate structurally unable to catch
  // #6254's 16 bare `type ==` predicates.
  //
  // Scoped to schema-bound forms (`data: { provider: 'schema', schemaId }`);
  // the `record.*` layer is deliberately out of scope because an ObjectQL
  // object's addressable path set is NOT closed (lookup traversal, system
  // columns, formula outputs), and an `error` gate over an open set generates
  // false build errors. See the rule's module note.
  //
  // #7659 adds a THIRD id here, `predicate-rhs-path-shaped`, which is not a
  // resolution question at all: the metadata-admin renderer resolves paths only
  // on the LEFT of `==` / `!=` and hands the right side to its literal parser,
  // so `data.a == data.b` resolves both sides cleanly, passes the two rules
  // above, and still compares against the string "data.b" — a constant verdict.
  // It carries `error` on a dotted chain (no reading under which it worked) and
  // `warning` on a bare word (`status == active` compares as the text today, so
  // refusing it would fail a build over metadata that renders correctly). The
  // per-finding severity is what gates, exactly as `lintFlowPatterns` has worked
  // since #3760; the entry's `gating` tier is unchanged because it already was.
  {
    name: 'validatePredicatePathRefs',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-predicate-path-refs.ts',
    // The second half of the #7220 family move — see the block above the
    // `validateVisibilityPredicates` entry. This is the rule whose solo wiring
    // was reverted; it is wired now because its siblings are. It declares
    // `page` with its sibling (#24491, ruling B on #23388) and judges nothing
    // there: it walks `stack.views` only, so a page write draws no finding from
    // it at either door. `app` likewise (#28663): declared with its sibling,
    // judging nothing on an app write.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['form', 'page', 'app'],
    run: (stack) => validatePredicatePathRefs(stack),
  },
  // #24953 — the CEL slots INSIDE a page component's `properties` bag (a
  // `page:tabs` item `visibleWhen`, `object-form` section / field predicates,
  // `record:alert` / `action:*` `visible` and `disabled`), judged for the
  // platform's parse bounds with `validateExpression`'s verdict. The component
  // node's own `visibleWhen` is the visibility family's above, an error; these
  // slots were judged by no rule at any door. `gating` since #25002: the
  // finding is an `error`, so a page carrying such a slot fails all three
  // commands and its next save is refused at the page door. It first shipped
  // as an advisory; the amended standing ruling for post-GA narrowings
  // (「甲」, record 6303865025) ships a narrowing no ADR-0087 conversion can
  // carry now, as a BREAKING minor. #47847 added the second finding: a source
  // the engine refuses on every evaluation. Page-local, so the per-write
  // snapshot is the whole input.
  {
    name: 'validatePagePredicateBounds',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-page-predicate-bounds.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack) => validatePagePredicateBounds(stack),
  },
  // #46579 — the `visibleWhen` / `readonlyWhen` / `requiredWhen` of a line
  // grid column written in a page (`record:line_items` `columns`, an
  // `object-master-detail-form` detail's `columns`), refused for what the same
  // column on an object's field group is refused for. Gating: the grid can
  // never evaluate such a condition. The header object's fields come with the
  // write at the page door, as for the field bindings above.
  {
    name: 'validatePageGridColumnConditions',
    tier: 'gating',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-page-grid-column-conditions.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack) => validatePageGridColumnConditions(stack),
  },
  // #1874 — flow authoring anti-patterns. Advisory by default; a finding marked
  // `error` gates. Three do today: `flow-runas-unscoped` (#3760 — metadata the
  // runtime REFUSES to execute), plus `flow-branch-label-unmatched` and
  // `flow-default-edge-with-condition` (#4414 — a declaration that is inert, so
  // the route silently differs from what the author wrote), and others since,
  // `flow-approval-decision-unrouted` among them (an approval step has one
  // out-edge labelled `approve` and one labelled `reject`, and a decision goes on
  // along the edge that carries its label). The bar for
  // promoting one is stated at the top of `lint-flow-patterns.ts`.
  {
    name: 'lintFlowPatterns',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/lint-flow-patterns.ts',
    // Runtime publish gate (#4463): the FLOW family's anti-pattern half. Its
    // three `error` rules are the sharpest fit for a publish gate that exists —
    // `flow-runas-unscoped` is metadata the automation engine REFUSES to
    // execute, so publishing it can only ever produce a broken flow.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack) =>
      lintFlowPatterns(stack).map((f) => ({
        severity: f.severity ?? 'warning',
        rule: f.rule,
        where: f.where,
        // [#34818] A finding placed on a node carries its document path, so a
        // draft's `_diagnostics` entry resolves onto that node; the rest keep
        // `where` as before.
        path: f.path ?? f.where,
        message: f.message,
        hint: f.hint,
        // The user sentence's names ride through the re-map, so the doors can
        // render this finding in the request's language.
        ...(f.userTextParams !== undefined ? { userTextParams: f.userTextParams } : {}),
      })),
  },
  // A flow node whose `type` no executor runs fails every run with
  // NO_EXECUTOR. Judged only against the SEALED vocabulary the runtime gate
  // hands in (`AuthoringRuleContext.flowNodeTypeVocabulary`); the CLI commands
  // have none, so there the entry runs and judges nothing — the vocabulary is
  // the deployment's, not the stack's.
  {
    name: 'validateFlowNodeExecutors',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-flow-node-executors.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack, ctx) => validateFlowNodeExecutors(stack, ctx.flowNodeTypeVocabulary),
  },
  // [#38174, ruling 6810493176 B] A `notify` node naming a channel no plugin
  // registers fails every delivery on it. Judged only against the SETTLED
  // roster the runtime gate hands in (`AuthoringRuleContext.notifyChannelRoster`);
  // the CLI commands have none, so there the entry runs and judges nothing.
  // The `/automation` definition doors ask the same predicate
  // (`unregisteredNotifyChannels`).
  {
    name: 'validateFlowNotifyChannels',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-flow-notify-channels.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack, ctx) => validateFlowNotifyChannels(stack, ctx.notifyChannelRoster),
  },
  // [#43647] A flow that binds a variable under a name no `{{ }}` hole can read
  // (`金额`, `a b`): refused where the name is written, at every authoring door,
  // by the hole's own reading (`isTemplateReadableName`). Not in `FlowSchema`:
  // a stored flow may read such a name through CEL `vars["…"]` or a script, and
  // has to keep loading. The publish gate reports the names the live flow already
  // binds as advisories (`heldFlowVariableNames`), so a flow in use stays editable.
  {
    name: 'validateFlowVariableNames',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-flow-variable-names.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack) => validateFlowVariableNames(stack),
  },
  // A credential typed as a LITERAL into a flow position every flow reader is
  // served — an `http` node's `headers` or `url` query, a node's
  // `connectorConfig.input` — named at every authoring door, with the
  // declarative connector's `credentialRef` as the route (the triage ruling on
  // #20590, direction A). Nothing is withheld and nothing is refused: the
  // predicate is a heuristic, so the tier is `advisory`, and
  // `authoring-rule-wiring.test.ts` holds the source to it. The fourth door is the one a Studio / REST / MCP
  // author of a flow has, so the entry is on it for `flow`, exactly where
  // `lintFlowPatterns`' advisories already surface.
  {
    name: 'lintFlowCredentialLiterals',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/lint-flow-credential-literals.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack) =>
      lintFlowCredentialLiterals(stack).map((f) => ({
        severity: f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.hint,
        // The user sentence's names ride through the re-map, so the save door
        // can render this advisory in the request's language.
        ...(f.userTextParams !== undefined ? { userTextParams: f.userTextParams } : {}),
      })),
  },
  // [#29049] ADR-0031 region shape: a flow whose `loop` body, `parallel`
  // branches or `try_catch` regions are not single-entry/single-exit and
  // acyclic at any depth, or whose `parallel` has one branch, is a flow the
  // automation engine refuses to register, so it never runs. The verdict is
  // the engine's own call (`FlowSchema`, then the spec's `validateControlFlow`);
  // `os validate` and `os build` gated on it through a CLI-only walk
  // (#28893), which left `os lint` blind. Registered here, all three commands
  // judge it, and the CLI walk is retired.
  {
    name: 'validateFlowRegionShape',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-flow-region-shape.ts',
    // [#29233] Runtime publish gate (#4463): a flow whose region the engine
    // refuses to register can only ever publish as a flow that never runs, so
    // the draft read and every publish door refuse it here, through this one
    // row, rather than through a gate-local copy of the same judgement.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack) => validateFlowRegionShape(stack),
  },
  // The same predicate over a declarative connector's four header/env maps
  // (`providerConfig.headers`, `defaultHeaders`, `transport.headers`,
  // `transport.env`) — the maps the connector read path withholds whole, which
  // still keep a literal in metadata (ruling 6566912252, letter ①A). Advisory
  // for the same reason as the flow entry above, and on the fourth door for
  // `connector`: `PUT /meta/connector/:name` is the door a Studio / REST / MCP
  // author of a connector has.
  {
    name: 'lintConnectorCredentialLiterals',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/lint-connector-credential-literals.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['connector'],
    run: (stack) =>
      lintConnectorCredentialLiterals(stack).map((f) => ({
        severity: f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.hint,
        // The user sentence's names ride through the re-map, so the save door
        // can render this advisory in the request's language.
        ...(f.userTextParams !== undefined ? { userTextParams: f.userTextParams } : {}),
      })),
  },
  // A connector's credential reference that is the name of a platform setting: a
  // reference in metadata names a credential of the app, never a setting of the
  // platform. The automation service reads no such name from the environment
  // (`isPlatformEnvName`, asked there and here). The publish gate reports a name
  // the live connector already holds as an advisory (`heldCredentialNames`),
  // so a connector in use stays editable.
  {
    name: 'validateConnectorCredentialNames',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-connector-credential-names.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['connector'],
    run: (stack) => validateConnectorCredentialNames(stack),
  },
  // The same for the secret an `api` flow names in `config.secretRef`: a post to
  // a flow that names a platform setting is refused, so the name is refused where
  // it is written.
  {
    name: 'validateFlowSecretNames',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-connector-credential-names.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack) => validateFlowSecretNames(stack),
  },
  // The spec-liveness loop on the author side: a property the ledger marks
  // dead, live-elsewhere or experimental is set hopefully and does nothing
  // here. Ledger-driven (those verdicts warn on their own; any other row only
  // when it opts in via `authorWarn`), and never fatal.
  {
    name: 'lintLivenessProperties',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/lint-liveness-properties.ts',
    // [#19542] Group C of the ADR-0049 ruling — `email_template` and `mapping`,
    // the two types whose only named candidate is this rule. Both declare
    // `allowRuntimeCreate: true` and had no `runtimeTypes` row anywhere, so the
    // only door a Studio/REST/MCP author has ran no authoring rule at all on
    // them; this crossing is what honours the declaration.
    //
    // RUNTIME_OBJECT_ADVISORY_VOLUME — the reason that held this entry back —
    // is about the OBJECT write door («~8 findings per object write … rendered
    // in Studio since #4717»), and `object` is deliberately NOT declared below.
    // The two types that are declared judge one flat collection each, so that
    // reason does not reach them; it still holds for every type left off.
    //
    // ⚠️ MEASURED, and the report's first reading: this rule is LEDGER-DRIVEN
    // and `continue`s on an empty warn map. `packages/spec/liveness/
    // email_template.json` is 13 props / 0 warn keys and `mapping.json` was 7 /
    // 0 (lit control, same script, same dir: `tool.json` 6/1, `object.json`
    // 35/1), so these two writes dispatched this rule and it judged NOTHING.
    // [#20919] `mapping.json` is 8 / 0 again: `connectorSource` (the connector
    // sync binding) went `live` and, since #21127, carries no `authorWarn` — a
    // warned `live` row made this rule throw instead of warn, so a `mapping`
    // write authoring it got an `authoring-rule-threw` advisory and `os
    // validate` / `os lint` exited 1. The scheduling caveat (a pull runs only
    // when a `job`'s `pull` names the mapping) is on the key's description, and
    // `check:liveness` refuses a warned `live` row. That is the ruled end
    // state, not a half-landing: the ruling dispatched the wiring and ⛔ no
    // ledger population («the empty warn maps stay empty until a real property needs a row — zero pull, the wiring is
    // the whole deliverable»). `runtime-gate.inert-type-writes.test.ts` pins
    // both halves — that the rule is dispatched, and that it is silent — so
    // the day a ledger row lands the door lights up with no second edit here.
    //
    // [#19568] `datasource` joins them, on a reading rather than by
    // inheritance: it was outside the ten types the ADR-0049 ruling graded, so
    // its group had to be measured. Both arms the card offered were tested
    // against the ruling's own criteria. RETIREMENT is refuted — that arm is
    // for a declaration 「no stack collection exists to create into」, and
    // `ObjectStackDefinitionSchema.datasources` is a first-class collection a
    // Studio/REST/MCP author really mints into (ADR-0015 Addendum,
    // `origin: 'runtime'`). The `skill` HOLD-OUT is refuted too, and that is
    // the one worth stating: `skill` was held back because
    // `validateAiToolReferences` resolves into `stack.tools` / `stack.actions`
    // — collections the door's snapshot does not carry — so the door's verdict
    // differed from the whole-stack verdict and wiring it would have shipped a
    // FALSE advisory into Studio. This rule resolves into nothing: it judges
    // each written item's own top-level keys against its type's ledger, so the
    // door's verdict and the whole-stack verdict are the same value by
    // construction (pinned as a door-vs-stack comparison, not as an argument).
    //
    // ⚠️ MEASURED, same instrument, same run as the two above:
    // `packages/spec/liveness/datasource.json` is 12 props / 0 warn keys, so
    // this third type is dispatched and silent exactly as they are. The fence
    // is inherited with the shape: ⛔ no ledger-population work, zero pull.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['email_template', 'mapping', 'datasource'],
    run: (stack) =>
      lintLivenessProperties(stack).map((f) => ({
        severity: 'warning' as const,
        rule: f.rule,
        where: f.where,
        path: f.where,
        message: f.message,
        hint: f.hint,
      })),
  },
  // [#17425, director ruling D] The author-time half of #12840's retired-default
  // residue tolerance. The parse ACCEPTS `allowRestore: false` / `allowPurge:
  // false` and strips them in silence — deliberately, so that built artifacts
  // survive — which leaves a non-TypeScript author writing the key a clean pass
  // and no signal at all. `input: 'normalized'` is load-bearing rather than
  // conventional here: the evidence is a key the residue stage removes, so a
  // `parsed` rule would read a stack that can never carry it. Measured: the
  // ADR-0087 conversion that would otherwise strip it (`permission-allow-
  // restore-purge-removed`) is `retiredFromLoadPath: true`, so it does not run
  // inside `normalizeStackInput` and the key reaches this tier intact.
  //
  // [#17936] Crossed onto the runtime publish gate for `permission` writes, and
  // the measurement the previous `surfaceReason` held it back for is TAKEN. That
  // reason asked one question — does the gate's `body` reach this rule BEFORE
  // the per-type `safeParse`, whose residue stage strips the only evidence it
  // reads? It does, and not by luck: `saveMetaItem` keeps the AUTHORED body
  // verbatim by design (`parsed.data` would strip the Studio-only auxiliary
  // fields an overlay rides with) and grafts back exactly two normalizations,
  // each a walk over the authored keys that adds and removes nothing else. So
  // `assertRuntimeAuthoringRules` is handed the raw document, the gate passes it
  // straight through as `item`, and the residue is present in the snapshot this
  // rule reads. Pinned end to end at the door
  // (`metadata-protocol`'s `protocol.runtime-authoring-gate.test.ts`, #17936
  // block) and at this layer (`runtime-gate.permission-residue.test.ts`) — the
  // phantom-check risk that reason named is answered by measurement, not by
  // argument. Why it had to cross at all: ruling D's population — a Studio /
  // REST `/meta` / MCP author who never runs `os lint` — has no other door.
  // Advisory only, so it rides the 2xx the write earns and can never refuse one.
  // `permission` is the only declared type because `stack.permissions` is the
  // only collection the rule reads.
  {
    name: 'validateRetiredPermissionResidue',
    tier: 'advisory',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-retired-permission-residue.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['permission'],
    run: (stack) =>
      validateRetiredPermissionResidue(stack).map((f) => ({
        severity: f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.hint,
        // The user sentence's names ride through the re-map, so the save door
        // can render this advisory in the request's language.
        ...(f.userTextParams !== undefined ? { userTextParams: f.userTextParams } : {}),
      })),
  },
  // A format like `{plan_no}{000}` makes the referenced field part of the
  // counter scope, so it must exist and be set at create time. Unknown field →
  // broken (error); optional field → fragile (warning).
  {
    name: 'lintAutonumberFormats',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/lint-autonumber-formats.ts',
    // Runtime publish gate (#4716): an autonumber referencing a field the
    // object does not carry is broken from the first record; only the error
    // arm blocks — the optional-field arm is `warning` and rides the
    // advisory channel like every other non-error finding (#4463 P1).
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object'],
    run: (stack) =>
      lintAutonumberFormats(stack).map((f) => ({
        severity: f.severity,
        rule: f.rule,
        where: f.where,
        path: f.where,
        message: f.message,
        hint: f.hint,
        ...(f.userTextParams ? { userTextParams: f.userTextParams } : {}),
      })),
  },
  // #2554 — a `type:'form'` action target naming a missing or LIST view opens a
  // broken form at runtime; a list/form view-key collision silently renames one
  // view so references resolve to the OTHER. Both are broken.
  {
    name: 'lintViewRefs',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/lint-view-refs.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) =>
      lintViewRefs(stack).map((f) => ({
        severity: f.severity,
        rule: f.rule,
        where: f.where,
        path: f.where,
        message: f.message,
        hint: f.hint,
      })),
  },
  // ADR-0120 D5a — a declared index with bare `unique: true` states no scope
  // at all (`unique/unscoped-declared-index` — the #4986 trap). Fires on the
  // spelling alone, no tenancy inference. 17.x warned; protocol 18 refuses the
  // spelling (#5082, ADR-0120 D7), so the rule is GATING and runs on all three
  // commands — `lintDataModel` stopped calling it in the same change, so
  // `os lint` reports it here, once. Under `os validate` / `os build` the
  // parse (`IndexSchema.unique`) refuses the spelling first with the same
  // prescription; under `os lint`, which never parses, this entry is the
  // refusal.
  {
    name: 'lintUnscopedDeclaredIndexes',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/data-model-rules.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_REFUSED_BY_THE_DOOR_PARSE,
    run: (stack) =>
      lintUnscopedDeclaredIndexes(subjectObjects(stack)).map((f) => ({
        severity: f.severity === 'suggestion' ? ('info' as const) : f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.fix ?? '',
      })),
  },
  // `unique: 'company'` where the records name no company. Gating: no key
  // can enforce it, and it is never narrowed to another scope.
  {
    name: 'lintCompanyUniqueScope',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/data-model-rules.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_JUDGED_BY_PARSE_OR_MERGE,
    run: (stack) =>
      lintCompanyUniqueScope(subjectObjects(stack) as any[], companyUniqueExtensions(stack)).map((f) => ({
        severity: f.severity === 'suggestion' ? ('info' as const) : f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.fix ?? '',
      })),
  },
  // R13 — a roll-up's aggregand and child object (`lintSummaryRollups`). A
  // `sum` / `avg` over a child field the aggregate × field-type table refuses
  // (a `text`, `select`, `formula` or `percent` field, …) published clean, and
  // from then on every create, update and delete of the child answered 500
  // although each write had landed: the recompute's `engine.aggregate` refuses
  // the pair after the commit, every time. A `min` / `max` whose answer is not
  // a number computes a value the summary column cannot store. `os lint` alone judged the `min` / `max` arm; no door refused any of it,
  // and the runtime write door — the only one a Studio, REST or MCP author
  // has — judged none of it.
  //
  // GATING on all three commands, so `lintDataModel` stopped calling it in the
  // same change and `os lint` reports it here, once. On the runtime publish
  // gate's `object` writes, where the snapshot carries the child objects
  // (`stack.objects`, the collection every per-write snapshot holds), so the
  // aggregand arms have no missing-collection false-positive channel: a child
  // the snapshot does not hold is not judged — nor is a child object nothing
  // holds, which an unmanaged install legitimately writes after its parent
  // (see the rule's docblock). The gate's
  // differential charges a STORED parent's finding to this write only when the
  // write creates it (a child write that turns a summed field into text).
  {
    name: 'lintSummaryRollups',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/data-model-rules.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object'],
    // [#35143] The relation arm (`rollup/child-without-parent-reference`)
    // asks whether the child has a foreign key back to the parent, and an
    // object extension may add it, so it reads the child's fields as served:
    // on the CLI the stack's own extensions folded in; at the `object` door
    // the registry's served objects arriving as `context.objects`, pending
    // `object_extension` drafts included (`storedObjectExtensions` is stated
    // on `object_extension` writes only, so it is empty here). The aggregand
    // arms keep reading the declared child field.
    run: (stack, ctx) => {
      const served = new Map<string, { name: string; def: unknown }[]>();
      for (const obj of objectsAsServed(stack, ctx.storedObjectExtensions ?? []).objects) {
        if (typeof obj.name !== 'string' || served.has(obj.name)) continue;
        const fields = Array.isArray(obj.fields)
          ? (obj.fields as AnyRec[]).filter((f) => typeof f?.name === 'string').map((f) => ({ name: f.name as string, def: f }))
          : Object.entries((obj.fields ?? {}) as AnyRec).map(([name, def]) => ({ name, def }));
        served.set(obj.name, fields);
      }
      return summaryRollupFindings(
        Array.isArray(stack.objects) ? (stack.objects as unknown[]) : [],
        (child) => served.get(child),
      ).map((f) => ({
        severity: f.severity === 'suggestion' ? ('info' as const) : f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.fix ?? '',
      }));
    },
  },
  // [#45489] A roll-up that names a column the platform never returns is not
  // computed (`rollup/unreturned-column`): the engine's own verdict, an error
  // on the CLI. The save of such a roll-up is refused by the save door, so at
  // runtime what is left is another object, or an extension, that hides a
  // column a stored roll-up reads: a legitimate write, told by a warning. An
  // entry of its own, beside `lintSummaryRollups`, because it is judged
  // against the written item's LIVE self (`LIVE_SELF_PASS_ENTRIES`), which
  // would make "Publish all" refuse more under the other roll-up arms.
  {
    name: 'validateSummaryReadableColumns',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-summary-readable-columns.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'object_extension'],
    run: (stack, ctx) => validateSummaryReadableColumns(stack, {
      judge: ctx.summaryReadRefusal,
      severity: ctx.runtimeWriteType === undefined ? 'error' : 'warning',
      stored: ctx.storedObjectExtensions,
    }),
  },
  // [#35143] Two field shapes that parse and publish and then do not do what
  // the key or the name says (`lintFieldReferenceShapes`): `reference` on a
  // type that reads none (error — the engine links nothing, and the record
  // page's inline editor turns the field into a record picker that writes a
  // record id into it), and a `lookup` / `master_detail` named like a count or
  // a total (warning — a relationship stores one record's id, never a number).
  // GATING on all three commands; on the runtime publish gate's `object` and
  // `object_extension` writes, where the written entry's own fields are the
  // whole input, so nothing the snapshot lacks can make it fire. The
  // differential charges a write only with a finding it creates.
  {
    name: 'lintFieldReferenceShapes',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/data-model-rules.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'object_extension'],
    run: (stack) => {
      const extensions = [...objectExtensionsByTarget(subjectExtensions(stack)).entries()].flatMap(([target, list]) =>
        list.map((ext) => ({ target, path: ext.path, fields: ext.fields })),
      );
      return lintFieldReferenceShapes(subjectObjects(stack), extensions).map(
        (f) => ({
          severity: f.severity === 'suggestion' ? ('info' as const) : f.severity,
          rule: f.rule,
          where: f.where,
          path: f.path,
          message: f.message,
          hint: f.fix ?? '',
        }),
      );
    },
  },
  // A select option `color` the option badge renders neutral
  // (`field/option-color-renders-neutral`): since the ruling on
  // objectstack#36882 (option A) an option is coloured only by its declared
  // colour, and a declared colour outside the nine palette families and the
  // `#rgb` / `#rrggbb` hex paints the same neutral grey as no colour at all.
  // ADVISORY: `SelectOption.color` stays a free string (charts and gantt hand
  // it to the browser as a CSS colour), so nothing is refused.
  //
  // On the runtime publish gate's `object` and `object_extension` writes,
  // where the written entry's own options are the whole input, so the
  // differential charges a write only with a colour it declares. This is an
  // advisory-tier rule at the object door, and that is this rule's own card's
  // crossing, not one of the fenced rules': the fence
  // (`RUNTIME_OBJECT_ADVISORY_VOLUME`) prices advisory VOLUME, and this rule
  // fires on 0 of the platform's and the examples' declared option colours
  // (every one is a family name or a 6-digit hex), so a save hears it only
  // when its author wrote a colour that will not paint. `picklist` is not a
  // runtime-creatable type, so picklists are judged on the CLI alone.
  {
    name: 'lintOptionColors',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/data-model-rules.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'object_extension'],
    run: (stack) => {
      const extensions = [...objectExtensionsByTarget(subjectExtensions(stack)).entries()].flatMap(([target, list]) =>
        list.map((ext) => ({ target, path: ext.path, fields: ext.fields })),
      );
      const picklists: OptionColorPicklist[] = [];
      const collect = (key: 'picklists' | 'picklistExtensions', nameKey: 'name' | 'extend', noun: string) => {
        const entries = subjectCollection(stack, key);
        if (!Array.isArray(entries)) return;
        entries.forEach((entry: AnyRec, i: number) => {
          const name = typeof entry?.[nameKey] === 'string' ? (entry[nameKey] as string) : '';
          if (!name) return;
          picklists.push({ name, path: `${key}[${i}]`, where: `${noun} "${name}"`, options: entry.options });
        });
      };
      collect('picklists', 'name', 'picklist');
      collect('picklistExtensions', 'extend', 'picklist extension of');
      return lintOptionColors(
        subjectObjects(stack),
        extensions,
        picklists,
      ).map((f) => ({
        severity: f.severity === 'suggestion' ? ('info' as const) : f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.fix ?? '',
      }));
    },
  },
  // Two visible fields of one object served under one label
  // (`field-label-duplicate`): the platform's `owner_id` and an author's
  // `assignee`, both read as "负责人" by a zh-CN reader, are two columns of one
  // name in every grid, card and form, and editing one reads as editing the
  // other. GATING on all three commands and on the runtime publish gate's
  // `object` writes, the door an AI or Studio author has. The labels compared
  // are the ones `translateObject` serves (see the rule's module note). The
  // gate's differential never charges a stored object's clash to a write of
  // another object; a re-save of that object is judged on its own body, as
  // for every gating rule at this door. No boot or registration path runs
  // this table, so an app already installed keeps loading.
  //
  // [#33644] `object_extension` joins: an extension adds fields to an object
  // it does not own, and the registry folds them onto it, so one can add a
  // field under a label the target already shows (`owner_id` included). The
  // door hands the written entry and the target as served without the written
  // package's own extension; the rule folds the entry among the target's other
  // packages' extensions by priority (`storedObjectExtensions`, the build's
  // fold) and reads the served objects back to their authored shape
  // (`runtimeWriteType`, the expression rule's argument for the same input).
  // The write is charged with the clash its entry creates and nothing the
  // target already carried: the gate's differential cancels an unchanged
  // group, and the rule itself drops a group every member of which already
  // shared the label on the target (one the entry shrank by taking a member
  // out), whose message the baseline cannot hold. MEASURED first: the two
  // first-party `objectExtensions` entries (app-showcase's `showcase_account`
  // overlay, plugin-auth's `sys_sso_provider` secret) add no clash, as
  // written or in any locale.
  {
    name: 'lintDuplicateFieldLabels',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/lint-duplicate-field-labels.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'object_extension'],
    run: (stack, ctx) =>
      duplicateFieldLabelFindings(stack, {
        ...(ctx.storedObjectExtensions !== undefined ? { storedObjectExtensions: ctx.storedObjectExtensions } : {}),
        ...(ctx.runtimeWriteType === 'object_extension' ? { extensionWrite: true } : {}),
      }).map((f) => ({
        severity: f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.hint,
      })),
  },
  // #3991 / ADR-0120 D5b — a column carrying BOTH a field-level `unique` and a
  // single-column declared unique index states two scopes of which at most one
  // takes effect (`unique/double-declaration`, the four-quadrant matrix).
  {
    name: 'lintUniqueDeclarations',
    tier: 'advisory',
    input: 'parsed',
    commands: ['validate', 'build'],
    source: 'packages/lint/src/data-model-rules.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_OBJECT_ADVISORY_VOLUME,
    scopeReason:
      "`os lint` already reports this rule through `lintDataModel`, which calls it directly as R10 of " +
      'its best-practice sweep — registering it for `lint` as well would report every finding twice. ' +
      'This is coverage recorded, not coverage missing: all three commands report the rule.',
    run: (stack) =>
      lintUniqueDeclarations(Array.isArray(stack.objects) ? (stack.objects as unknown[]) : []).map((f) => ({
        severity: f.severity === 'suggestion' ? ('info' as const) : f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.fix ?? '',
      })),
  },
  // ADR-0120 D5c — a declared unique listing the organization column IS the
  // hand-written per-organization composite (S6). Advisory nudge toward the
  // `'organization'` respelling, which is also what closes its NULL hole
  // (#5030). Never auto-fixed: opting in is a real D4 tightening.
  {
    name: 'lintLegacyOrganizationComposites',
    tier: 'advisory',
    input: 'parsed',
    commands: ['validate', 'build'],
    source: 'packages/lint/src/data-model-rules.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_OBJECT_ADVISORY_VOLUME,
    scopeReason:
      '`os lint` already reports this rule through `lintDataModel`, which calls it directly alongside ' +
      'R10/R11 in its best-practice sweep — registering it for `lint` as well would report every finding ' +
      'twice. This is coverage recorded, not coverage missing: all three commands report the rule.',
    run: (stack) =>
      lintLegacyOrganizationComposites(Array.isArray(stack.objects) ? (stack.objects as unknown[]) : []).map((f) => ({
        severity: f.severity === 'suggestion' ? ('info' as const) : f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.fix ?? '',
      })),
  },
  // A relationship a parent field group places in the parent's form, whose parent or child declares
  // `enable.apiMethods` without `bulk` (`relationship/inline-edit-needs-bulk`).
  // The parent's form saves the rows in one cross-object `/api/v1/batch`, which
  // asks every object in it for `bulk`, so the form fills and then 405s on save.
  // Registered rather than left in `lintDataModel`: it forecasts a refusal at run
  // time, not a style nudge, so all three commands report it. Advisory: a
  // warning that refuses nothing and never fails `os build`.
  {
    name: 'lintInlineEditBulk',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/data-model-rules.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_OBJECT_ADVISORY_VOLUME,
    run: (stack) =>
      lintInlineEditBulk(Array.isArray(stack.objects) ? (stack.objects as unknown[]) : [], { stack }).map((f) => ({
        severity: f.severity === 'suggestion' ? ('info' as const) : f.severity,
        rule: f.rule,
        where: f.where,
        path: f.path,
        message: f.message,
        hint: f.fix ?? '',
      })),
  },
  // ADR-0090 D7 — the security-domain publish linter. Every `error` rule mirrors
  // a runtime enforcement point (fail-closed OWD default, canonical enum, anchor
  // binding gate, vocabulary freeze), moving the failure from a runtime deny to
  // an author-time fix-it. Per ADR-0049 this is not advisory security.
  //
  // [#7576] The `surfaceReason` below is MEASURED. Its predecessor was not, and
  // was false in both halves — it read: "Already gated at this surface by a
  // DIFFERENT mechanism: plugin-security registers an ADR-0094 authoring gate on
  // `object` (`registerAuthoringGate`) that enforces the same OWD posture rules
  // on every runtime write. Running the linter here as well would double-report
  // one refusal in two vocabularies."
  //
  //  - COVERAGE. `object-posture-gate.ts` reads exactly `sharingModel` and
  //    `externalSharingModel` through a local `OWD_WIDTH`, and never touches
  //    `fields`, `permissions`, `books` or `data`. Of the THIRTEEN rule ids this
  //    block carries it covers ONE — `security-external-wider-than-internal`
  //    (its R2). The gate's other half, R1 (env-tighten-only, ADR-0086 D1),
  //    corresponds to no lint rule at all, so it is not coverage in the other
  //    direction either. Twelve rules were enforced at no runtime door while
  //    this field said they were.
  //    (#23268 since retired the key and that rule with it: the gate no longer
  //    reads `externalSharingModel`, and this block no longer carries the id.)
  //  - DOUBLE-REPORTING. It cannot happen, and not by luck: `saveMetaItem` runs
  //    `assertRuntimeAuthoringRules` (this table, 422 `invalid_metadata`) BEFORE
  //    `runAuthoringGate` (the ADR-0094 gate, 403 `owd_external_wider`), and
  //    both refuse by THROWING. The first to fire ends the write, so an author
  //    sees one refusal, never two. The stated cost of moving was imaginary; the
  //    reason it has not moved is the measured one below.
  //
  // The move IS taken now — the #7891 programme's three slices, in order:
  //
  //  - #8307: the ADR-0091 seed pair crossed (`runtimeTypes: ['seed']`), with
  //    the isolation proof that the differential cancels every finding this
  //    function derives from the sibling collections.
  //  - #8309: the snapshot repair. The gate used to carry `objects` and
  //    nothing else, so the three cross-collection rules judged a universe
  //    missing the collection they compare against (measured: 38 phantom
  //    `security-master-detail-ungranted` per-write vs 4 whole-stack,
  //    PR #7886). `RuntimeStackContext` now carries `permissions`/`books` in
  //    BOTH differential passes and `TYPE_TO_STACK_KEY` maps both types.
  //  - #8310 slice 1: `runtimeTypes` gains `permission` + `book` (commit ba5e957ef).
  //    `object` measured DIRTY on that tree and was escalated, not forced.
  //  - #8310 slice 2 (this state): `object` crosses under the maintainer
  //    ruling recorded on #8310 (2026-08-13, 「接受你的全部建议」): an
  //    authored OWD is REQUIRED at the runtime object door — an object
  //    publish with no authored `sharingModel` is refused with the 422 lint
  //    envelope (`security-owd-unset`); absence is not a decision. The ~16
  //    objectql/rest suite files that relied on OWD-less publishes were
  //    repaired honestly (fixtures author their posture), and
  //    `meta-object-owd-gate.test.ts` re-pins the door ORDER: this table
  //    answers first (`saveMetaItem` runs it before `runAuthoringGate`), the
  //    ADR-0094-seam 403 doors answer for what passes lint. The same ruling
  //    retired the plugin gate's R2 `owd_external_wider` arm as a duplicate
  //    of this door (R1 env-tighten-only STAYS — no lint rule covers it);
  //    see `object-posture-gate.ts` and the ADR-0094 amendment.
  //
  // `security-role-word` is NOT in this entry any more — that is what the
  // `validateSecurityRoleWord` entry below records. It judges six collections
  // (objects, fields, actions, permission sets, positions, apps — plus books),
  // and when this entry crossed, `positions`/`apps` were neither carried by the
  // per-write snapshot nor mapped in `TYPE_TO_STACK_KEY`; declaring
  // `permission`/`book` on a function that still contained it would therefore
  // have enforced ONE rule id for a strict subset of its collections — a door
  // where a permission set named `role_manager` is refused and a position named
  // `sales_role` walks through, the #7220 failure this table refuses to build
  // in either direction. So it was split out and held back WHOLE (#8310's
  // explicit call). [commit a227afa41] It has since crossed, also whole, on its own
  // entry; the split is what let each half cross on its own evidence, and it
  // stays split for that reason rather than being folded back.
  //
  // This entry remains the rest of the D7 block (13 rule ids since #23268) as ONE
  // registration, not a per-rule split: the baseline/candidate differential is
  // what keeps a write of one declared type from leaking the other rules'
  // whole-stack findings — every finding derived from a sibling collection is
  // produced byte-identically in both passes and cancels in the diff. Only
  // findings the written item itself adds are attributed to the write.
  {
    name: 'validateSecurityPosture',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-security-posture.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['seed', 'permission', 'book', 'object'],
    run: (stack) => validateSecurityPosture(stack),
  },
  // [ADR-0090 D3 / #8310 → commit a227afa41] The vocabulary freeze, split out of
  // `validateSecurityPosture` the day the rest of that block crossed the
  // runtime wall — so that it could stay behind WHOLE rather than cross for
  // three of the six collections it judges (#7220: one rule id must sit on ONE
  // side of the wall). It is now across, and across WHOLE: the `runtimeTypes`
  // below name the write type of every one of those six collections, so there
  // is no identifier the CLI refuses for D3 and the write door waves past.
  //
  // ## Why this had to wait, and what actually unblocked it
  //
  // `position` and `app` are `allowRuntimeCreate: true` in
  // `DEFAULT_METADATA_TYPE_REGISTRY` — Studio's app designer is a shipped
  // tenant capability and REST `/meta` and an MCP/AI author reach the same
  // door — so until this edit a position named `sales_role` was minted through
  // the only entrance a tenant has while an object of that name was refused.
  // The blocker was never the rule; it was that the gate builds NO snapshot for
  // a type `TYPE_TO_STACK_KEY` does not map, so declaring the two types without
  // mapping them would have been the #4449 wired-onto-nothing shape. Mapping
  // them is the whole unblock.
  //
  // The road recorded here before it was walked also priced a third half —
  // carry `positions`/`apps` in `RuntimeStackContext` + `CONTEXT_STACK_KEYS` —
  // and that half is deliberately NOT taken. It was projected, not measured: a
  // collection joins the CONTEXT because some rule RESOLVES REFERENCES INTO IT,
  // and this rule resolves nothing. It judges each identifier and label on its
  // own, so a position write's universe is the written position; a sibling's
  // finding is produced byte-identically in both differential passes and
  // cancels. The ⛔ and the full argument live on the two new rows of
  // `TYPE_TO_STACK_KEY` in `runtime-gate.ts`, where the next seat will be
  // standing when the question comes up again.
  //
  // ## What this changes for a tenant
  //
  // The refusal set GROWS: a runtime write of an object, permission set, book,
  // position or app whose identifier or label carries the reserved word `role`
  // is now refused with the 422 lint envelope instead of stored. The CLI's
  // verdict is unchanged — both entries have always run on all three commands.
  {
    name: 'validateSecurityRoleWord',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-security-posture.ts',
    surfaces: CLI_AND_RUNTIME,
    // All six collections, in one declaration: `object` covers the object's own
    // name/label plus its fields, actions and field groups; the other four are
    // one collection each. ⛔ Never a subset — that is the #7220 split this
    // entry exists to have avoided. [#31998] `object_extension` judges what an
    // extension writes onto an object (its fields, its `label`, its
    // `fieldPatches` relabels), which the CLI judges through `objectExtensions`.
    runtimeTypes: ['object', 'permission', 'book', 'position', 'app', 'object_extension'],
    run: (stack) => validateSecurityRoleWord(stack),
  },
  // ADR-0105 D6 — the org tree is a REPORTING dimension. An RLS policy or
  // sharing rule that walks it builds a second permission hierarchy (the
  // dual-hierarchy mistake ADR-0057 D5 retired) and cannot widen Layer 0 anyway,
  // so it grants nothing it appears to.
  {
    name: 'validateOrgAxisRedLines',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-org-axis-red-lines.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateOrgAxisRedLines(stack),
  },
  // #4698 / #9698 — the "declared but never read" gate, for the fields of a
  // sharing rule where the predicate is EXACT rather than inferred.
  //
  //  - `condition` has a single runtime consumer
  //    (`createDeclaredSharingRuleSource`) whose only use of the key is
  //    `compileCelToFilter(condition, { variables: {} })`; a condition that
  //    does not lower means the rule is SKIPPED by enforcement.
  //  - `object` decides whether the grant is refused outright: reconcile hands
  //    each row to `SharingService.grant`, whose ADR-0111 D7 pre-flight THROWS
  //    `SHARING_NOT_ENABLED` when the anchor is a `controlled_by_parent`
  //    detail, and, when its effective sharing model is `public`, for every
  //    recipient who is not an `external` member of the record's organization
  //    (#25549: that arm is advice, a `warning`). Both are decidable from
  //    authored metadata; the other arms of that verdict (`owner_id`, the
  //    bypass set, federated anchors) are not, and are excluded by name.
  //  - `sharedWith.value` beside `expandAs` names the record's business-unit
  //    field. The pass and this rule judge it by one function,
  //    `judgeRecordUnitField` of `@objectstack/spec/security` (ADR-0172 D4).
  //
  // Either way the grant is declared and does not exist (for staff, on the
  // public arm). The lint calls the
  // same compiler and mirrors the same verdict function, from the same inputs
  // — the verdict cannot drift from the consumers'. Gating for the ADR-0078
  // reason `SharingRuleSchema`'s own docblock states: the whole authorable
  // surface is enforced, and these were the fields where that sentence was not
  // yet true.
  {
    name: 'validateSharingRuleEnforceability',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-sharing-rule-enforceability.ts',
    surfaces: CLI_ONLY,
    surfaceReason:
      'P2 of the runtime publish gate (the Studio, REST and MCP door that runs this registry): a sharing '
      + 'rule is not a `flow`, and P1 gates `flow` alone. This entry used to add '
      + 'that the rule reads ONLY `stack.sharingRules[].condition` and needs no other collection, so '
      + 'crossing was a lone `runtimeTypes` edit. The anchor arm, which refuses a rule anchored on a '
      + 'public-OWD object or a master-detail detail (no share row could widen either), FALSIFIED that: '
      + 'it resolves '
      + '`sharingRules[].object` against `stack.objects` to read the anchor\'s OWD, so the rule is now '
      + 'cross-collection. `objects` IS carried by the per-write snapshot (`CONTEXT_STACK_KEYS`), '
      + 'so the remaining gap is unchanged in SHAPE — the gate must accept a `sharing_rule` type and the '
      + 'snapshot must carry `sharingRules`, which it does not — but it is now TWO collections, not one. '
      + 'Crossing with `sharingRules` uncarried would enforce this id for zero of its inputs while the '
      + 'entry claimed the door. Recorded as pending rather than done, because a rule that has '
      + 'never run at a door should not claim it.',
    run: (stack) => validateSharingRuleEnforceability(stack),
  },
  // A writable ADR-0015 external object on an owner-keyed sharing model whose
  // owner column no remote row serves: record sharing reads `owner_id`, the
  // platform ownership floor reads `created_by == caller`, neither has storage,
  // so every member edit and delete is refused (403). Advisory: the stack is
  // valid and an administrator still writes; a refusal would narrow the
  // published accept set.
  {
    name: 'validateExternalOwnerSharing',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-external-owner-sharing.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_OBJECT_ADVISORY_VOLUME,
    run: (stack) => validateExternalOwnerSharing(stack),
  },
  // [ADR-0153 D4] A `private` `synced` object no sharing rule grants read on:
  // a pull writes its rows with no person owner, so the owner-scoped model
  // shows a member none of them. Advisory: the stack is valid and the rule may
  // come from another installed package; a refusal would narrow the published
  // accept set.
  {
    name: 'validateSyncedPrivateReadability',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-synced-private-readability.ts',
    surfaces: CLI_ONLY,
    // It reads `sharingRules` beside `objects`, and the per-write snapshot
    // does not carry `sharingRules`.
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateSyncedPrivateReadability(stack),
  },
  // A roll-up `summary` a permission set reads, over child data the same set
  // cannot read — a hidden source field, an unreadable child object, or child
  // rows a row-level policy narrows. The roll-up keeps its documented
  // semantics (system-elevated, the whole child collection, the parent field's
  // own FLS on read); this tells the author so where they configure the set.
  // Advisory: the pair is legal and often meant.
  //
  // Across the runtime publish gate for `permission` writes, on the measurement
  // the previous `surfaceReason` asked for (the precedent is the crossing of
  // `validateRetiredPermissionResidue` above). What a `permission` save hands
  // this rule: the set is the written item, in `permissions`; the parent and
  // child objects it judges the set against are the snapshot's `objects`, which
  // the gate has carried since the security rules were measured, narrowed to
  // the written package's closure plus that package's other drafts (the draft
  // verdict's pending declarations). The rule reads only spec-declared keys, so
  // the authored body answers as the parsed one does, and a child the snapshot
  // does not carry is left unjudged by the rule's own "silence, never a guess"
  // clause, so a narrowed snapshot can drop a finding but never invent one. The
  // finding sits on the written set's own entry, so the differential charges it
  // to that write and never to a stored sibling set. Pinned at this layer
  // (`runtime-gate.rollup-source-visibility.test.ts`) and at the draft door
  // that answers the MCP author's save (`metadata-protocol`'s
  // `protocol.draft-publish-verdict.test.ts`). Advisory only, so it rides the
  // 2xx the write earns and can never refuse one. `object` writes stay off: an
  // advisory object rule crossing falls under RUNTIME_OBJECT_ADVISORY_VOLUME,
  // a separate UX decision.
  {
    name: 'validateRollupSourceVisibility',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-rollup-source-visibility.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['permission'],
    run: (stack) => validateRollupSourceVisibility(stack),
  },
  // The counterpart on the form: a parent total a page block adds up in the
  // browser (`totalField` over `amountField`), where a permission set lets its
  // holder change the lines but not read the amount. The form leaves the total
  // out of that person's save, so the stored one goes stale; the author is told
  // to use a roll-up, which the server computes. Advisory by the maintainer's
  // ruling. `<ObjectForm subforms>` in a react page's source reports the same
  // id from `validateReactPageProps`, which already parses that source.
  //
  // At the publish door on `page` writes: the snapshot carries the `objects`
  // and `permissions` the rule judges the written page against, and an object
  // it does not carry is not judged, so a narrowed snapshot can only make the
  // rule quieter. A `permission` or `object` write carries no pages.
  {
    name: 'validateFormTotalVisibility',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-form-total-visibility.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['page'],
    run: (stack) => validateFormTotalVisibility(stack),
  },
  // #4983 — the sibling surface of the rule above, and ADR-0056 D4's gate,
  // which had never been wired to anything: `isSupportedRlsExpression` existed
  // solely so an authoring command could reject a predicate the runtime drops,
  // and no authoring command called it. An unlowerable
  // `rowLevelSecurity[].using` is DROPPED by `RLSCompiler` and — when it is the
  // only applicable policy — replaced by `RLS_DENY_FILTER`, so the policy reads
  // as an authorization and behaves as a blanket refusal. Same construction as
  // the sharing-rule entry: the verdict is the runtime's own function, reached
  // through `@objectstack/formula` (where #4983 hoisted it), never a model of it.
  //
  // [#20158] Across the runtime publish gate, for `permission` writes. The
  // per-write snapshot has carried `permissions` and `objects` since #8309, so
  // the only gap was this declaration (#8310 closed with no ruling that kept
  // the rule CLI-only). A Studio, REST `/meta` or MCP author who writes an RLS
  // policy has no other door, and until this entry crossed that door accepted
  // every predicate this rule refuses. `ctx.judgeFilter` is the engine's
  // judge-only admission, handed in by the door (ADR-0058 D2, #19995 ruling C):
  // the live engine's at the publish gate, a driverless engine built from the
  // stack's objects at the CLI.
  {
    name: 'validateRlsPredicateEnforceability',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-rls-predicate-enforceability.ts',
    surfaces: CLI_AND_RUNTIME,
    // [#25234] `object` too: an object carries two predicates this rule judges,
    // its `defaultRowScope` (#24452) and its membership keys' `filter`, and a
    // hosted author has no other door for either. The differential charges an
    // object write only with what it adds: a permission set's finding that
    // the write's own declaration resolves, or a filter it writes.
    runtimeTypes: ['permission', 'object'],
    run: (stack, ctx) =>
      validateRlsPredicateEnforceability(stack, {
        judgeFilter: ctx.judgeFilter,
        membershipKeyOwners: ctx.membershipKeyOwners,
      }),
  },
  // [#25234 ruling A, refusals 3 to 6] A membership key's declaration
  // (`ObjectSchema.membershipKeys`): its `userField` and `valueField` judged on
  // the merged object, one key on two objects, and a key the registered
  // resolver also owns. The security plugin resolves each declaration per
  // request and fails closed on every one of these, so each is a key that reads
  // as a grant and matches no rows. Across the runtime publish gate for
  // `object` writes, the one door a hosted author has; the two deployment
  // facts arrive as `ctx.membershipKeyOwners`, which the CLI does not have.
  {
    name: 'validateMembershipKeyDeclarations',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-membership-key-declarations.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object'],
    run: (stack, ctx) =>
      validateMembershipKeyDeclarations(stack, { membershipKeyOwners: ctx.membershipKeyOwners }),
  },
  // #4762 — the same "declared but enforces nothing" question, for the two
  // STATIC artifacts an object validation rule carries. A `format` rule's
  // `regex` that `new RegExp(...)` throws on, and a `json_schema` rule's schema
  // ajv cannot compile, are both logged and SKIPPED on the write path
  // (`rule-validator.ts`), so the rule ships, lists, and protects nothing.
  // Neither needs a record to judge, so the authoring door is the right one:
  // rejecting a broken regex at RUNTIME instead would reject every write
  // touching that field for as long as the metadata is deployed (#4762's own
  // analysis — the runtime-backstop question stays open for the maintainer).
  // Gating for the `lint-flow-patterns.ts` bar: no reading of the metadata
  // behaves as written, because the rule does not run at all.
  {
    name: 'validateRuleCompilability',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-rule-compilability.ts',
    // Runtime publish gate (#4716): the rule loads ajv LAZILY, only when the
    // judged snapshot actually carries a `json_schema` validation — so an
    // ordinary object write (no `json_schema` anywhere) still loads no
    // compiler, which `runtime-lazy-deps.test.ts` pins in both directions.
    // The load it does take (~64 ms cold once, ~15 ms warm per publish
    // carrying such a rule) is the measured, adjudicated price of refusing a
    // validation rule that would otherwise ship compiled-by-nothing.
    //
    // [#33217] `object_extension` joins: the walk reads the `validations[]`
    // an extension adds (the registry merges them onto the target, and every
    // save runs them), so a regex or schema the build refuses on an extension
    // is refused at that publish door too, same rule id, located at the entry
    // (`object 'TARGET' · objectExtensions[0] · validation 'N'`). The target's
    // own rules the door's live objects carry are judged in the baseline as
    // well, so the differential charges the write with its entry's alone.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'object_extension'],
    run: (stack) => validateRuleCompilability(stack),
  },
  // An L2 action body that does not compile in the wrapper the runtime runs it
  // in (`(async (input, ctx) => { SOURCE })`, built from the same function the
  // rule compiles inside). Such a body passed every author-time door and then
  // failed every run, on every door; `const input = ctx.input || {}` is the
  // shape an AI author writes, a redeclared parameter. Gating: no reading of
  // the metadata behaves as written, because the body never starts. A
  // regular-expression pattern the host refuses for a measured dialect gap (a
  // duplicate named group, a modifier group, a Unicode property name only
  // QuickJS knows: Node 22's V8 refuses them, QuickJS runs them) is the one
  // `warning` arm; every other
  // pattern failure, a literal that never closes and a bad flag set are
  // refused (see the module). Across the runtime publish gate for `action` writes and for
  // `object` writes, whose inline `actions[]` the same walk reads; the
  // differential charges a write only with the bodies it adds. The rule loads
  // no dependency: compiling goes through the host's `node:vm`.
  {
    name: 'validateActionBodyCompiles',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-action-body-compiles.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['action', 'object'],
    run: (stack) => validateActionBodyCompiles(stack),
  },
  // [#35143] An L2 action body that calls a write leaf of `ctx.api` (`insert`,
  // `update`, `updateById`, `delete`, `updateMany`, `deleteMany`, `upsert`) without granting
  // itself `api.write` (`action-body-write-capability-undeclared`). The sandbox
  // refuses the call at the call site, so the action answers 403 on every click
  // that reaches it. Gating: the grant and the refusal are both facts. Read,
  // never parsed (the source parsers load at no runtime door), so it crosses
  // the runtime publish gate for `action` writes and for `object` writes, whose
  // inline `actions[]` the same walk reads; the differential charges a write
  // only with the bodies it adds.
  {
    name: 'validateActionBodyCapabilities',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-action-body-capabilities.ts',
    surfaces: CLI_AND_RUNTIME,
    // [#37815] `hook`: the same judgement over an L2 hook body, every token
    // the sandbox gates (`hook-body-capability-undeclared`); no object write
    // carries a hook.
    runtimeTypes: ['action', 'object', 'hook'],
    run: (stack) => validateActionBodyCapabilities(stack),
  },
  // An L2 action or hook body whose `ctx.api` `update` carries the fields as its
  // second argument, `update(id, { … })` (`body-update-fields-as-options`): the
  // engine reads that argument as options and refuses the call. Gating: a call is
  // reported when no run can make it write (the rule's header). Read, never parsed, through the
  // capability rule's own reading of a `ctx.api` write, so it crosses the
  // runtime publish gate for the same three types that rule does.
  {
    name: 'validateBodyUpdateOptions',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-body-update-options.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['action', 'object', 'hook'],
    run: (stack) => validateBodyUpdateOptions(stack),
  },
  // The same question of `ctx.api` `delete` (`body-delete-options-invalid`):
  // `delete(id)`, `delete({ id })` and the other arguments that are no options
  // bag naming a record. Gating, read and dispatched as the row above, for the
  // same reasons.
  {
    name: 'validateBodyDeleteOptions',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-body-delete-options.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['action', 'object', 'hook'],
    run: (stack) => validateBodyDeleteOptions(stack),
  },
  // An upgrade script against its own package: a field it names that the package
  // does not declare, and a write to an object its `objects` does not list.
  // Gating, where the same field question is advice on a hook body: the run
  // would stop in every organization of every customer, after the upgrade.
  {
    name: 'validateUpgradeScriptFields',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-upgrade-script-fields.ts',
    surfaces: CLI_ONLY,
    surfaceReason:
      'Not a metadata write: an upgrade script is a key of a package, and no metadata type carries one, so '
      + 'nothing the runtime publish gate judges can hold it.',
    run: (stack) => validateUpgradeScriptFields(stack),
  },
  // A `ctx.api` write method no script can run (`body-unrunnable-write`):
  // `upsert`, `updateMany`, `deleteMany`, `deleteById`, and every write but
  // `insert` on `ctx.api` itself. Gating, read and
  // dispatched as the two rows above, for the same reasons.
  {
    name: 'validateBodyUnrunnableWrites',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-body-unrunnable-writes.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['action', 'object', 'hook'],
    run: (stack) => validateBodyUnrunnableWrites(stack),
  },
  // Its sibling for reads (`body-unrunnable-read`): `ctx.api.findOne(…)`,
  // `.get(…)`, `findOne({ id })`, `find({ sort: … })` and the other reads that
  // throw at every call. Gating, read and dispatched as the rows above, for the
  // same reasons.
  {
    name: 'validateBodyUnrunnableReads',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-body-unrunnable-reads.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['action', 'object', 'hook'],
    run: (stack) => validateBodyUnrunnableReads(stack),
  },
  // The same compile check over an L2 hook body and an L2 job body, in the
  // wrapper the runtime runs both in (`(async (ctx) => { SOURCE })`, built from
  // the same function the rule compiles inside). Gating for the action rule's
  // reason: the body never starts. Same severity split, read through the one
  // `judgeBodyCompile`; two ids (`hook-body-does-not-compile`,
  // `job-body-does-not-compile`). Across the runtime publish gate for `hook`
  // writes only: a hook is runtime-creatable, a job is not
  // (`allowRuntimeCreate: false`), so the metadata publish door never takes a
  // job body, and no object write carries a hook (`hooks` is not an
  // ObjectSchema key). That is the metadata door only: the boot and
  // `os package install` bring hook and job bodies in from an artifact and run
  // no author-time rule, so such a body reaches the runtime unjudged and the
  // runner's coded compile failure is its answer there. The rule
  // loads no dependency: compiling goes through the host's `node:vm`.
  {
    name: 'validateHookAndJobBodyCompiles',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-hook-body-compiles.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['hook'],
    run: (stack, ctx) => validateHookAndJobBodyCompiles(stack, ctx),
  },
  // [#47329] The script a flow's `script` step carries in `config.body`: the
  // compile check above, in the same wrapper, and the capability check of an
  // action body (`flow-script-body-does-not-compile`,
  // `flow-script-capability-undeclared`). Gating for their reasons: such a step
  // fails at every run. Read, never parsed, so it crosses the runtime publish
  // gate for `flow` writes.
  {
    name: 'validateFlowScriptBodies',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-flow-script-bodies.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['flow'],
    run: (stack) => validateFlowScriptBodies(stack),
  },
  // An `async: true` hook on an `after*` event whose L2 body changes
  // `ctx.result` (`hook-async-result-write`): the caller does not wait for the
  // hook, so the change is not used. Advisory: the hook runs, and its other work
  // may be all it is for. The body is PARSED, and the source parsers load at no
  // runtime door, so this is the CLI's alone; a hook published without it says
  // the same once at run time.
  {
    name: 'validateAsyncHookResultWrites',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-async-hook-result-writes.ts',
    surfaces: CLI_ONLY,
    surfaceReason:
      'The rule parses the body with the TypeScript compiler, which loads at no runtime door; the runtime itself warns ' +
      'once per hook when a run of an async hook changed the result.',
    run: (stack, ctx) => validateAsyncHookResultWrites(stack, ctx),
  },
  // An `afterInsert` hook whose L2 body sets `ctx.result` to a value that is no
  // record (`hook-insert-result-not-record`): the caller gets the stored record
  // instead. Advisory: the insert succeeds. The CLI's alone for the reason above;
  // the engine warns at run time.
  {
    name: 'validateHookInsertResults',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-hook-insert-results.ts',
    surfaces: CLI_ONLY,
    surfaceReason:
      'The rule parses the body with the TypeScript compiler, which loads at no runtime door; the engine itself warns ' +
      'on every insert whose hooks left no record.',
    run: (stack, ctx) => validateHookInsertResults(stack, ctx),
  },
  // An `afterFind` hook with no `condition` on an object a single-valued relation
  // points at (`hook-after-find-relation-cap`): a filter through that relation
  // reads the related ids for the hook, and is refused past 1,000 of them.
  // Advisory: the hook runs, and the object may never have that many records.
  //
  // Across the runtime publish gate for `hook` writes, as the hook compile check
  // above: the rule reads the hook's own declaration and the `objects` every
  // per-write snapshot carries, and parses no body. An object the snapshot does
  // not carry has no relation in it, so a snapshot narrowed to the package's
  // closure can only make the rule quieter. No `object` write is asked: a hook
  // rides one only as the subject of the reference-integrity suite
  // (`SUBJECT_ONLY_CONTEXT_KEYS`), so the first relation added to a hooked object
  // is reported by the build and by the next write of the hook.
  {
    name: 'validateAfterFindRelationCap',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-after-find-relation-cap.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['hook'],
    run: (stack) => validateAfterFindRelationCap(stack),
  },
  // #48213 — a body that holds records (`lockRows`) depends on the database it
  // will run on, which a build machine does not know: one note for the stack.
  {
    name: 'validateHeldReads',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/held-read-support.ts',
    surfaces: CLI_ONLY,
    surfaceReason: 'the save and publish door knows the database of each object, so it answers the question this note '
      + 'leaves open: `heldReadFindings` of the same module, called by the gate in `@objectstack/metadata-protocol`.',
    run: (stack) => validateHeldReads(stack),
  },
  // #5178 — the residual half of #5029, which registering `ajv-formats` does
  // NOT close: under `strict: false` a MISSPELLED format name (`emial`) is
  // logged once and DROPPED, so the rule compiles, ships, runs on every write
  // and enforces nothing for the keyword its author wrote — and the record is
  // accepted, which is the silent direction. Deliberately its own entry rather
  // than a third finding inside the rule above: that one's whole contract is
  // compiling in the runtime's exact environment, and a typo'd format compiles
  // there. This judges the format NAME against the registered set (enumerated
  // from the same ajv instance, never a hardcoded list) and compiles nothing,
  // so the #4762/#5029 compile parity is untouched — a judgement beside the
  // compile, not a divergent compile. Gating for the `lint-flow-patterns.ts`
  // bar: no reading of the metadata behaves as written.
  {
    name: 'validateRuleSchemaFormats',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-rule-schema-formats.ts',
    // Runtime publish gate (#4716): crosses with its compile sibling above —
    // the two judgements over one artifact stay on one side of the wall
    // (#7220's family discipline). Same lazy-ajv contract: the registered
    // format set is only enumerated once a schema actually names a format.
    // [#33217] And it crosses on `object_extension` with its sibling, for the
    // same reason: the shared walk reads the rules an extension adds.
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'object_extension'],
    run: (stack) => validateRuleSchemaFormats(stack),
  },
  // [#39441] A validation rule's `condition` / `when` that compares a choice
  // field with one of its option LABELS where the record holds the VALUE: the
  // rule never fires (`==`, `in`) or refuses every write (`!=`, a negated
  // `in`). Refused under the sharing-rule sibling's ruling (record
  // 7403149741, option A: the label comparand only, the value named), at the
  // flow rule's tier for the same mistake (`flow-condition-option-label`,
  // `error`), with that rule's label reading (`flow-select-options.ts`) and
  // the compile rule's validation-rule walk, so neither is a second copy.
  //
  // Runtime publish gate on `object` and `object_extension`, as its walk's
  // other readers: the door judges the rules the written object or entry
  // carries, and the target's own rules the door's live objects carry are
  // judged in the baseline too, so an extension write is charged with its
  // entry's rules alone. A rule switched off (`active: false`) is not judged.
  //
  // [#39722] The same entry judges a field's own rules with the same reading,
  // under its own id (`field-rule-option-label`): a field's `requiredWhen`,
  // `readonlyWhen` and `visibleWhen` and each option's `visibleWhen`, on an
  // object's fields and on the fields an extension entry adds. One entry, so
  // the doors and commands above are its doors and commands too.
  //
  // [#39792] Ruling 7500722162 (option A): the same entry judges the display
  // rules under a third id (`display-rule-option-label`): object and field
  // `uiReadonlyWhen`, `settledWhen`, `fieldGroups[].visibleWhen` (object and
  // extension entry) and a placing field group's `formColumns[]`
  // `readonlyWhen` / `requiredWhen`, whose `parent.F` reads the header's
  // options; and a field rule's `parent.F` under its own id. No new entry.
  //
  // [#40293] Ruling 7690647748 item 1 (option A): the same entry judges a list
  // view's row formatting rules, `conditionalFormatting[].condition`, under a
  // fourth id (`conditional-formatting-option-label`): on a view's list views
  // and on the `object-grid`, `object-kanban` and `list-view` page blocks,
  // against the options of the object each binds. So its doors widen to `view`
  // and `page`: a view or page write carries the live objects in every pass, so
  // the options it reads are the bound object's (the flow door reads them the
  // same way for `flow-condition-option-label`), and the object-door halves
  // judge only those carried objects, the same in every pass, so the
  // differential charges the write with its own rules alone. No new entry.
  //
  // [#40293] Ruling 7690647748 item 2 step 2: `display-rule-option-label` also
  // judges a `form` item's section and field `visibleWhen`, a page component's
  // `visibleWhen` (against the page's row object) and an `object-form` block's
  // `customFields[]` predicates. So `form` joins the doors: a `form` write's
  // snapshot carries `objects` as context (`validateFormLayout` above reads it
  // the same way), and a position whose single bound object it does not carry
  // is not judged.
  //
  // [#41514] The same two ids also read an object's own `uiReadonlyWhen` as
  // `parent.F`, an `object-form` block's `sections[]` predicates, a grid's own
  // `data.object` binding, and an object's own `listViews`; and the `sections[]`
  // predicates of an `object-master-detail-form` block, which the same form
  // draws. No new door.
  {
    name: 'validateValidationRuleOptionLabels',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-validation-rule-option-labels.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['object', 'object_extension', 'view', 'form', 'page'],
    run: (stack) => validateValidationRuleOptionLabels(stack),
  },
  // [#25189] The email half of #25082 (ruling `6335348115`, F1 A2): a hole an
  // email template's `bodyHtml` places where the mail renderer cannot encode
  // it for that placement is refused, naming the placement and the supported
  // ones. The classification is `@objectstack/formula`'s
  // `judgeMailHtmlHoles` (F3 C2, context-strict plus the built-in auth
  // templates' url `href` shape), the same judge `plugin-email`'s built-in
  // pin reads. Gating: no reading of such a body renders as its author wrote
  // it for every value.
  //
  // Runtime publish gate: `email_template` already maps to `emailTemplates`
  // (`lintLivenessProperties` crossed it, and is silent there), and this rule
  // judges each written template on its own — no sibling, no context
  // collection — so the door's verdict and the whole-stack verdict are the
  // same value. A stored template is not judged until its next publish, and a
  // draft not at all (ruling item 4). MEASURED first, with this judge: 0
  // refusals over HotCRM's 76 declared bodies (`c8a7a7047feb`) and over every
  // shipped template here; the five non-production bodies it refused (two
  // docs examples, the dogfood materialization fixture, one conversion
  // fixture's before and after) were corrected in the same change.
  {
    name: 'validateEmailTemplateHolePlacements',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-email-template-hole-placements.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['email_template'],
    run: (stack) => validateEmailTemplateHolePlacements(stack),
  },
  // Every hole of an email template's three faces is within the mail hole
  // grammar — `@objectstack/formula`'s `judgeMailHoleGrammar`, the grammar the
  // mail renderer parses with. Text after a path's `|` that is not a formatter
  // name (`{{ due | date-long }}`) is refused, stating the formatter shape
  // (`formatter-shape`; the renderer printed the hole as written). A hole that
  // chains a second formatter is refused, naming the one-formatter rule and
  // the "branch in the caller"
  // remedy (the renderer printed `0 | number:2`); a formatter name outside
  // `MAIL_TEMPLATE_FORMATTERS` is refused, listing the known formatters
  // (`known-formatter`; the renderer printed the raw value); a `currency` argument that
  // is neither a literal ISO 4217 code nor a marked `@path` into the send's
  // data is refused, naming `CURRENCY_ARGUMENT_RULE` (the renderer printed the
  // amount in USD); and a marked path the template's declared `variables` do
  // not cover is refused (`currency-code-path-undeclared`); and an `option`
  // argument that is not a bare `object.field`, or names an object the stack
  // does not have, a field it does not have or a field with no options, is
  // refused (`option-field-shape`, `option-object-unknown`,
  // `option-field-unknown`, `option-field-no-options`), naming
  // `OPTION_ARGUMENT_RULE`. Gating: no reading of such a hole renders as its
  // author wrote it.
  //
  // Runtime publish gate: the same door and shape as the placement rule above
  // — each written template is judged on its own, so the door's verdict and
  // the whole-stack verdict are one value. A stored template is judged at its
  // next publish, and until then the renderer refuses the hole at send
  // (`TEMPLATE_INVALID`). MEASURED first: no shipped template, example or
  // fixture in this repository writes a hole it refuses. An `option` hole's
  // object is judged at the gate against the live universe alone (a set
  // `ctx.runtimeWriteType`), where a name it does not carry is refused — under
  // a stated closure (`ctx.packageScope`) as outside it, the remedy being to
  // declare the dependency; the CLI commands walk the object-reference ladder
  // and advise on rung ④.
  {
    name: 'validateEmailTemplateHoleGrammar',
    tier: 'gating',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-email-template-hole-grammar.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['email_template'],
    run: (stack, ctx) =>
      validateEmailTemplateHoleGrammar(stack, {
        liveUniverse: ctx.runtimeWriteType !== undefined,
        ...(ctx.packageScope ? { packageScope: ctx.packageScope } : {}),
      }),
  },
  // Ruling record 6845318122 (letter B): a template default is literal text,
  // and there is no syntax that falls back to another variable. A hole whose
  // unquoted `default` argument reads like a variable path
  // (`{{ person_name | default:first_name }}`) prints that text to the
  // recipient, so it is advised at every door the hole grammar runs at — the
  // publish door included, where it rides the save response as an advisory.
  // Advisory: the hole renders as the grammar defines, and quoting the
  // argument says the literal is meant.
  {
    name: 'validateEmailTemplateDefaultArguments',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-email-template-default-arguments.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['email_template'],
    run: (stack) => validateEmailTemplateDefaultArguments(stack),
  },
  // Ruling record 6845318122 (letter B): a `notify` node that sends an email
  // template without a variable the template declares `required` — every such
  // send fails with MISSING_VARIABLES — is advised at validation. Advisory,
  // not gating: a host may supply the variable through a default template
  // context the stack does not state (the rule's module note).
  {
    name: 'validateNotifyTemplateVariables',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-notify-template-variables.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateNotifyTemplateVariables(stack),
  },
  // [#28473] ADR-0146 D3: a package whose `manifest.namespace` is too long to
  // have a paired customization namespace (`customizationNamespace` answers
  // `base_namespace_too_long`), so the ensure door will refuse to create its
  // `.custom` pair and its installers can never customize it. Advisory: the
  // package builds, installs and runs, and only its customization is refused.
  // [#35143] An app with no navigation entry (`app-navigation-empty`): the
  // console's app root renders the "no access" empty state to every member.
  // ADVISORY: Studio may save a new app before its first entry, and another
  // package may contribute the entries (ADR-0029 D7). The written app is the
  // whole question, so it runs on the runtime `app` door as on the CLI.
  {
    name: 'validateAppNavigationPresent',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-app-shell-reach.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['app'],
    run: (stack) => validateAppNavigationPresent(stack),
  },
  // [#35143] An object no app's navigation opens
  // (`object-unreachable-from-navigation`), and an object navigation opens that
  // declares no list view (`object-without-view`). ADVISORY: both work, and
  // show the user less than was built. CLI only: the verdict reads every app,
  // view and object of the stack, which no per-write snapshot carries.
  {
    name: 'validateObjectShellReach',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-app-shell-reach.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_NEEDS_FULL_SNAPSHOT,
    run: (stack) => validateObjectShellReach(stack),
  },
  // `normalized` because it reads one string off each delivered manifest and
  // needs no parsed stack, so `os lint` judges it too.
  {
    name: 'validateCustomizationNamespace',
    tier: 'advisory',
    input: 'normalized',
    commands: ALL,
    source: 'packages/lint/src/validate-customization-namespace.ts',
    surfaces: CLI_ONLY,
    surfaceReason:
      'Not a metadata write: the runtime publish gate judges metadata items, and a package manifest is not '
      + 'one (no metadata type carries it). A package reaches the runtime through the install doors, where '
      + 'the ensure door that creates a pair already refuses a base whose namespace has none (409) with its '
      + 'own sentence; this rule exists to give the author that answer before the package ships.',
    run: (stack) => validateCustomizationNamespace(stack),
  },
  // An action open to AI whose own declaration deletes (a `delete` /
  // `deleteMany` in its script body, an `api` action's `method: 'DELETE'`,
  // `mode: 'delete'`), or that its author marks `variant: 'danger'`, without
  // `ai.requiresConfirmation: true`: `run_action` runs it without holding the
  // call for a person. ADVISORY: one that needs no person is legitimate. Runs on the runtime `action` door and on
  // the `object` door, whose write carries inline `actions[]`; that is what puts
  // it in a draft's publish verdict, the one an agent building over MCP reads.
  // A tool record that binds such an action opens it too; no write at those
  // doors carries `tools`, so that half is judged by the CLI commands.
  {
    name: 'validateActionDeleteConfirmation',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-action-delete-confirmation.ts',
    surfaces: CLI_AND_RUNTIME,
    runtimeTypes: ['action', 'object'],
    run: (stack) => validateActionDeleteConfirmation(stack),
  },
  // A reference a delete clears, on an object with a validation rule that reads
  // through a reference: the engine gives the rule no related record on that
  // clear and refuses the delete. ADVISORY: every other write works, and an app
  // may never delete the referenced records.
  {
    name: 'validateClearedReferenceRuleReads',
    tier: 'advisory',
    input: 'parsed',
    commands: ALL,
    source: 'packages/lint/src/validate-cleared-reference-rule-reads.ts',
    surfaces: CLI_ONLY,
    surfaceReason: RUNTIME_OBJECT_ADVISORY_VOLUME,
    run: (stack) => validateClearedReferenceRuleReads(stack),
  },
];

// ─── Runner ─────────────────────────────────────────────────────────

/** The stack tiers a command has in hand when it runs the registry. */
export interface AuthoringRuleRun extends AuthoringRuleContext {
  /** `normalizeStackInput` output — pre-Zod-parse. Always required. */
  normalized: AnyRec;
  /**
   * Post-Zod-parse stack. `os lint`, which does not parse, hands this the
   * normalized stack with its inline callables lowered to metadata bodies
   * (#16095, see `AuthoringRuleInputTier`); omitted, `parsed` rules read
   * `normalized`.
   */
  parsed?: AnyRec;
}

/** The rules `command` runs, in registry order. */
export function authoringRulesFor(command: AuthoringCommand): readonly AuthoringRule[] {
  return AUTHORING_RULES.filter((r) => r.commands.includes(command));
}

/**
 * Run every rule registered for `command` and return the concatenated findings
 * (empty = clean).
 *
 * Findings are collected across ALL rules rather than short-circuiting at the
 * first failing one. The commands used to exit at the first failing gate, which
 * meant an author with three unrelated problems fixed them in three round trips
 * and could not tell how deep the hole went. One report per run is also what
 * makes the three commands comparable: same rules, same order, same output.
 */
export function runAuthoringRules(command: AuthoringCommand, run: AuthoringRuleRun): AuthoringFinding[] {
  const findings: AuthoringFinding[] = [];
  const ctx: AuthoringRuleContext = {
    sduiManifest: run.sduiManifest,
    loweredHookRefs: run.loweredHookRefs,
    judgeFilter: run.judgeFilter,
    summaryReadRefusal: run.summaryReadRefusal,
  };
  for (const rule of authoringRulesFor(command)) {
    const stack = rule.input === 'normalized' ? run.normalized : (run.parsed ?? run.normalized);
    findings.push(...rule.run(stack, ctx));
  }
  return findings;
}

/** Split findings into the gating set and the advisory set (`warning` + `info`). */
export function splitBySeverity(findings: readonly AuthoringFinding[]): {
  errors: AuthoringFinding[];
  advisories: AuthoringFinding[];
} {
  return {
    errors: findings.filter((f) => f.severity === 'error'),
    advisories: findings.filter((f) => f.severity !== 'error'),
  };
}

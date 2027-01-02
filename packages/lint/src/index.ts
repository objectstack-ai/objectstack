// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// @objectstack/lint — public API.
//
// Static, build-time validation over an ObjectStack metadata graph. Every rule
// is a pure `(stack) => Finding[]` function: no I/O, no runtime, no filesystem
// — it operates on an in-memory, schema-parsed stack object. Shared by the
// CLI's `os validate`/`compile` AND any other consumer (e.g. AI authoring) so
// hand-authored and generated apps are held to the same bar (ADR-0019).
//
// Dependency direction is one-way: lint → @objectstack/spec (the contract).
// It never depends on a runtime, and it is never bundled into a frontend.

export {
  validateWidgetBindings,
  WIDGET_DATASET_UNKNOWN,
  WIDGET_DIMENSION_UNKNOWN,
  WIDGET_MEASURE_UNKNOWN,
  CHART_FIELD_UNKNOWN,
  CHART_CONFIG_MISSING,
  // [#15462] The two empty-selection shapes the pinned renderer degrades on
  // before `chartConfig` is ever consulted: no measures (an authoring
  // placeholder replaces the chart) and no dimensions (`isMetric` draws a KPI
  // number instead of the declared family).
  CHART_MEASURES_MISSING,
  CHART_DIMENSIONS_MISSING,
  // [#15508] The measures half of that pair, for the families the pin routes
  // through the SAME placeholder without drawing a chart: `metric`/`kpi`/
  // `gauge`/`solid-gauge`/`bullet` and `table`/`pivot`. A separate id because
  // "chart" does not name their condition; the chart-family id above is
  // unchanged, so a board suppressing it keeps working.
  WIDGET_MEASURES_MISSING,
  TABLE_COUNT_ONLY,
  MEASURE_AGGREGATE_INCOHERENT,
  WIDGET_LEGACY_ANALYTICS_SHAPE,
  WIDGET_LEGACY_ANALYTICS_UNRENDERABLE,
  DASHBOARD_FILTER_FIELD_UNKNOWN,
  DASHBOARD_FILTER_FIELD_UNPROVISIONED,
  // [#35143] A dashboard with no widgets: an error on the CLI, a warning at
  // the runtime door, where Studio creates a dashboard empty.
  DASHBOARD_WITHOUT_WIDGETS,
  DASHBOARD_COMPARE_DATE_KEY_UNDECLARED,
  // [#14275] The `include` clause on a DASHBOARD-level filter's effective
  // field, now that it is resolved on the object graph rather than skipped
  // whenever it was dotted.
  DASHBOARD_FILTER_FIELD_NOT_INCLUDED,
  // [#27445] A `filterBindings` KEY naming no filter the dashboard declares:
  // the runtime reads a binding by the declared filter's name, so the entry is
  // never read and the widget keeps the filter it meant to drop or re-target.
  DASHBOARD_FILTER_BINDING_UNKNOWN,
  // [#14148] The widget's OWN two references, at the same site: the keys of its
  // presentation-scope `filter` (resolved on the #14105 object-graph seam, with
  // the ADR-0021 `include` clause its `runtimeFilter` really is subject to) and
  // `options.sortBy` against what the widget selects.
  WIDGET_FILTER_FIELD_UNKNOWN,
  // [#44429] A widget's own filter, or a dashboard filter's effective field, on a
  // field computed on read (`formula`), which has no column.
  WIDGET_FILTER_FIELD_VIRTUAL,
  DASHBOARD_FILTER_FIELD_VIRTUAL,
  WIDGET_FILTER_FIELD_NOT_INCLUDED,
  WIDGET_SORTBY_UNSELECTED,
} from './validate-widget-bindings.js';
export type { DatasetReadRefusal, WidgetBindingFinding, WidgetBindingSeverity } from './validate-widget-bindings.js';

// [#16354] The authoring-time leg of the aggregate × field-type contract
// (director ruling, decision batch #59: "both legs, table in spec"). Exported
// as its own rule because the verdict is the SPEC TABLE's — the same
// `isAggregateCompatibleWithFieldType` the compile leg calls — so a consumer
// that authors datasets outside a config file (Studio, an MCP/AI author, a
// generator) runs one rule rather than re-deriving the table.
export {
  validateDatasetMeasureAggregates,
  MEASURE_AGGREGATE_FIELD_TYPE_REFUSED,
  DIMENSION_JSON_STORED_FIELD_REFUSED,
  DIMENSION_VIRTUAL_FIELD_REFUSED,
  MEASURE_DURATION_FIELD_TYPE_REFUSED,
  // [#23235] The dimension leg's group-key verdict on its own, so a consumer
  // deriving dataset dimensions (cloud's AI build) asks the door's two
  // predicates in the door's order here rather than composing them itself.
  groupKeyClassOf,
} from './validate-dataset-measure-aggregates.js';
export type { DatasetMeasureAggregateFinding, GroupKeyClass } from './validate-dataset-measure-aggregates.js';

// [ADR-0144 "At build", ADR-0158 U7 R1] The authoring-time leg of the
// record-mode aggregate rule, beside the dataset compile's refusal.
export {
  validateDatasetRecordModeMeasures,
  MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
  MEASURE_DERIVED_UNIT_MIXED_REFUSED,
} from './validate-dataset-record-mode-measures.js';
export type { DatasetRecordModeMeasureFinding } from './validate-dataset-record-mode-measures.js';

// ADR-0149 D1 — a dataset measure or dimension that declares neither
// `synonyms` nor a `description` is advised: a question asked in a user's own
// words will not find it. The rule id is published for `--json` consumers
// (`rule-id-barrel-exports.test.ts`).
export {
  validateDatasetMemberVocabulary,
  DATASET_MEMBER_NO_VOCABULARY,
} from './validate-dataset-member-vocabulary.js';
export type { DatasetMemberVocabularyFinding } from './validate-dataset-member-vocabulary.js';

// [#48237] [#48327] A translated dataset member text the dataset's own schema
// refuses: a description over its limit, a label that is another member's synonym.
export {
  validateDatasetMemberTranslations,
  DATASET_TRANSLATION_DESCRIPTION_TOO_LONG,
  DATASET_TRANSLATION_LABEL_IS_SYNONYM,
} from './validate-dataset-member-translations.js';
export type { DatasetMemberTranslationFinding } from './validate-dataset-member-translations.js';

// [#48415] A dataset synonym that hides another member's published translated label.
export {
  validateDatasetSynonymTranslations,
  DATASET_SYNONYM_HIDES_TRANSLATED_LABEL,
} from './validate-dataset-synonym-translations.js';
export type { DatasetSynonymTranslationFinding } from './validate-dataset-synonym-translations.js';

// [#46940] A report, widget or chart that groups a balance measure in a way its
// query is refused for.
export { validateBalanceSplits, BALANCE_MEASURE_SPLIT_REFUSED } from './validate-balance-splits.js';
export type { BalanceSplitFinding } from './validate-balance-splits.js';

export { validateStackExpressions, fieldRuleRootIssue, FIELD_RULE_BOUND_ROOTS } from './validate-expressions.js';
export type { ExprIssue } from './validate-expressions.js';
// [#32872] The gate's verdict on one validation rule, formula field or
// (#33147) flow condition, the MCP `validate_expression` tool's second half
// (the shared validator is its first).
export {
  judgeAuthoredSiteExpression,
  authoredExpressionHopTargets,
  AUTHORED_RULE_NAME,
  AUTHORED_FORMULA_FIELD_NAME,
  AUTHORED_FLOW_NAME,
  AUTHORED_CONDITION_ID,
} from './authored-site-expression.js';
export type { AuthoredSiteExpression, AuthoredExpressionSite, AuthoredFlowTrigger } from './authored-site-expression.js';
export { STORED_EXPRESSION_CROSS_RECORD_INPUT, STORED_EXPRESSION_VOLATILE_INPUT } from './stored-expression-inputs.js';

// #4763 — `has(x)` reads as a null guard and is not one. The decision procedure
// is exported on its own so other authoring surfaces (cloud graph-lint, the AI
// authoring path) reuse ONE verdict instead of re-deriving it.
export {
  findUnguardedNullableOperands,
  nullGuardMessage,
  NULL_GUARD_HINT,
} from './validate-null-guards.js';
export type { NullGuardFinding, NullGuardOptions } from './validate-null-guards.js';

// #4776 — "the provider is not registered YET" and "there is no provider" are
// the same value in a registry that is still filling, and a verdict recorded
// from that value is never retracted. Exported as a decision procedure over
// plugin SOURCE (not over a stack), for the same reason the null-guard one
// above is: cloud graph-lint, the AI authoring path and a plugin author outside
// this repo must reach ONE verdict rather than re-derive it. In-repo
// enforcement is `lint-startup-registry-verdict.corpus.test.ts`, which sweeps
// `packages/**` with it; the SERVICE-registry half of the same family stays
// with `pnpm check:startup-registry-verdict` (see the module note for the
// measured division of labour between the two).
export {
  findStartupRegistryVerdicts,
  OPEN_VOCABULARY_PROBES,
  PRE_SEAL_PHASES,
  SEAL_MARKERS,
  STARTUP_VERDICT_HINT,
  STARTUP_OPEN_VOCABULARY_VERDICT,
  STARTUP_VERDICT_ASSERTIVE_WORDING,
  STARTUP_SOURCE_UNPARSEABLE,
} from './lint-startup-registry-verdict.js';
export type {
  StartupRegistryVerdictFinding,
  StartupRegistryVerdictOptions,
  StartupRegistryVerdictSeverity,
} from './lint-startup-registry-verdict.js';

export { validateListViewMode, LIST_VIEW_FILTERS_IN_VIEWS_MODE } from './validate-list-view-mode.js';
export { FORM_OVERRIDE_BASE_SHIPS_NO_FORM, FORM_OVERRIDE_BASE_RULE_GRADE, shippedFormNames, formOverrideBaseRemedy } from './validate-form-override-base.js';

// [ADR-0078] The functional-completeness gate. All judgement lives in the shared
// predicate in `@objectstack/spec/kernel` (sibling of `isIncoherentAggregate`),
// so cloud graph-lint can re-home its duplicate rules onto the same source and
// the AI-build path cannot drift from the framework.
export { validateFunctionalCompleteness } from './validate-functional-completeness.js';
export type {
  FunctionalCompletenessFinding,
  FunctionalCompletenessSeverity,
} from './validate-functional-completeness.js';
// [#7521] The managed-object `apiMethods` ⊆ affordances gate. All judgement
// lives in the shared predicate in `@objectstack/spec/data`, which objectql's
// `reconcileManagedApiMethods` reads too — so the boot-time strip and this
// author-time gate cannot reach different verdicts. Exported so a repo that
// ships object definitions in CODE (which `os lint` never walks) can run the
// same rule over its own registry, instead of hand-rolling the table.
export {
  validateManagedApiMethods,
  MANAGED_API_METHOD_UNAFFORDABLE,
} from './validate-managed-api-methods.js';
export type { ManagedApiMethodFinding } from './validate-managed-api-methods.js';
export type { ListViewModeFinding, ListViewModeSeverity } from './validate-list-view-mode.js';
export {
  validateFlowTriggerReadiness,
  validateFlowApiTriggerSecret,
  FLOW_TRIGGER_UNKNOWN_OBJECT,
  FLOW_INPUT_UNKNOWN_OBJECT,
  FLOW_INPUT_OBJECT_LESS,
  FLOW_INPUT_RECORD_READ_AS_LIST,
  FLOW_DRAFT_STATUS_AMBIGUOUS,
  FLOW_TRIGGER_UNKNOWN_EVENT,
  FLOW_TIME_RELATIVE_DESCRIPTOR_INVALID,
  FLOW_TIME_RELATIVE_DESCRIPTOR_UNROUTABLE,
  FLOW_TIME_RELATIVE_OBJECT_MISMATCH,
  FLOW_TRIGGER_UNROUTABLE,
  FLOW_API_TRIGGER_SECRET_MISSING,
  FLOW_API_TRIGGER_SIGNATURE_UNUSABLE,
  // #35143 — the second batch of publish-time flow checks.
  validateFlowSubflowTargets,
  FLOW_TRIGGER_OBJECT_MISSING,
  FLOW_CONDITION_OPTION_LABEL,
  FLOW_TIME_RELATIVE_SHADOWED,
  FLOW_TIME_RELATIVE_KEY_MISPLACED,
  FLOW_TIME_RELATIVE_DATE_FIELD_INVALID,
  FLOW_SCHEDULE_TIMEZONE_MISSING,
  FLOW_SUBFLOW_UNKNOWN,
} from './validate-flow-trigger-readiness.js';
export type {
  FlowTriggerReadinessFinding,
  FlowSubflowTargetOptions,
  FlowTriggerReadinessSeverity,
} from './validate-flow-trigger-readiness.js';

export {
  validateFlowTemplatePaths,
  FLOW_TEMPLATE_UNKNOWN_FIELD,
  FLOW_TEMPLATE_LOOKUP_TRAVERSAL,
  FLOW_TEMPLATE_FIELD_UNPROVISIONED,
  FLOW_TEMPLATE_LIST_CREATE_RECORD,
} from './validate-flow-template-paths.js';
export type {
  FlowTemplatePathFinding,
  FlowTemplatePathSeverity,
} from './validate-flow-template-paths.js';

export {
  validateReadonlyFlowWrites,
  FLOW_UPDATE_READONLY_FIELD,
  FLOW_UPDATE_READONLY_WHEN_FIELD,
  FLOW_UPDATE_SUMMARY_FIELD,
} from './validate-readonly-flow-writes.js';
export type {
  ReadonlyFlowWriteFinding,
  ReadonlyFlowWriteSeverity,
} from './validate-readonly-flow-writes.js';

export {
  validateApprovalClosedStates,
  approvalRootObjectsOf,
  APPROVAL_CLOSED_STATE_GAP,
} from './validate-approval-closed-states.js';
export type { ApprovalClosedStateFinding } from './validate-approval-closed-states.js';

export {
  validateReadonlyHookWrites,
  HOOK_API_UPDATE_READONLY_FIELD,
  HOOK_API_UPDATE_READONLY_WHEN_FIELD,
  HOOK_API_UPDATE_SUMMARY_FIELD,
  READONLY_HOOK_WRITE_PATTERN_IDS,
  READONLY_HOOK_WRITE_EXCLUSIONS,
} from './validate-readonly-hook-writes.js';
export type {
  ReadonlyHookWriteFinding,
  ReadonlyHookWriteSeverity,
} from './validate-readonly-hook-writes.js';

export {
  validateReadonlyActionWrites,
  ACTION_API_UPDATE_READONLY_WHEN_FIELD,
  ACTION_API_UPDATE_SUMMARY_FIELD,
  READONLY_ACTION_WRITE_PATTERN_IDS,
  READONLY_ACTION_WRITE_EXCLUSIONS,
} from './validate-readonly-action-writes.js';
export type {
  ReadonlyActionWriteFinding,
  ReadonlyActionWriteSeverity,
} from './validate-readonly-action-writes.js';

export { validateViewContainers, VIEW_CONTAINER_SHAPE } from './validate-view-containers.js';
export type { ViewContainerFinding, ViewContainerSeverity } from './validate-view-containers.js';

export {
  validateResponsiveStyles,
  STYLE_NODE_MISSING_ID,
  STYLE_CLASSNAME_TAILWIND,
  STYLE_RESPONSIVE_NO_BASE,
  STYLE_UNKNOWN_CSS_PROPERTY,
  STYLE_UNKNOWN_TOKEN,
  STYLE_FONT_SIZE_OFF_SCALE,
  STYLE_RAW_STATUS_COLOR,
  SDUI_DESIGN_TOKENS,
  SDUI_FONT_SIZE_SCALE,
  SDUI_STATUS_HEX,
} from './validate-responsive-styles.js';
export type { StyleFinding, StyleSeverity, ResponsiveStyleOptions } from './validate-responsive-styles.js';
export { validateJsxPages } from './validate-jsx-pages.js';
export type { JsxPageFinding, JsxPageSeverity } from './validate-jsx-pages.js';
export { validateReactPages } from './validate-react-pages.js';
export type { ReactPageFinding, ReactPageSeverity } from './validate-react-pages.js';
export {
  validateReactPageProps,
  REACT_CHART_FIELD_UNKNOWN,
  REACT_CHART_FIELD_UNPROVISIONED,
  REACT_CHART_AGGREGATE_INVALID,
  REACT_CHART_AXIS_UNKNOWN,
  REACT_CHART_DRILLDOWN_INVALID,
  REACT_BLOCK_NEEDS_RECORD_CONTEXT,
  REACT_PAGE_SOURCE_UNPARSEABLE,
  REACT_PROP_DEPRECATED,
  REACT_PROP_RETIRED,
} from './validate-react-page-props.js';
export type { ReactPropFinding, ReactPropSeverity } from './validate-react-page-props.js';

// [#10653] The package-local checked parse behind the three `*-source-unparseable`
// rules above and below. Exported because a consumer that receives one of those
// findings may want the failure's shape (line/column/count) rather than
// re-parsing the message string — the same reason the rule ids are exported.
export { describeParseFailure, PARSE_FAILURE_HINT } from './checked-parse.js';
export type { SourceParseFailure, CheckedParse, CheckedParseOptions } from './checked-parse.js';
export { validatePageSourceStyling, PAGE_SOURCE_CLASSNAME } from './validate-page-source-styling.js';
export type { SourceStyleFinding, SourceStyleSeverity } from './validate-page-source-styling.js';

export {
  validateRecordTitle,
  validateTitleFormatRetired,
  TITLE_FORMAT_RETIRED,
  TITLE_UNRESOLVABLE,
} from './validate-record-title.js';
export type { RecordTitleFinding, RecordTitleSeverity } from './validate-record-title.js';

export {
  validateRecordPageHeader,
  RECORD_PAGE_HEADER_TITLE_DIFFERS,
  RECORD_PAGE_HEADER_ACTIONS_DIFFER,
} from './validate-record-page-header.js';
export type { RecordPageHeaderFinding } from './validate-record-page-header.js';

export {
  validateSemanticRoles,
  FIELD_GROUP_UNDECLARED,
  FIELD_GROUP_EMPTY,
  FIELD_GROUP_SHADOWED,
  FIELD_GROUP_MEMBER_UNKNOWN,
  SEMANTIC_ROLE_FIELD_UNKNOWN,
  SEMANTIC_ROLE_FIELD_UNPROVISIONED,
} from './validate-semantic-roles.js';
export type { SemanticRoleFinding, SemanticRoleSeverity } from './validate-semantic-roles.js';

// [#17328] `FORM_COLSPAN_ABSOLUTE` / `absolute-colspan-discouraged` was
// WITHDRAWN, not renamed: browser measurement at all three surface widths
// falsified the misalignment it asserted, and its recommended alternative
// measured worse than the thing it warned about. The argument is in
// `validate-form-layout.ts`'s module note. Removing the constant rather than
// leaving it exported is deliberate: a rule id on the public surface reads as a
// check the platform performs (Prime Directive #10), and the compiler is the
// precise channel for telling a consumer that suppresses it.
export {
  validateFormLayout,
  FORM_FIELD_UNKNOWN,
  FORM_SECTION_GROUP_UNKNOWN,
} from './validate-form-layout.js';
export type { FormLayoutFinding, FormLayoutSeverity } from './validate-form-layout.js';
// [ADR-0159 card ②] The `form` type's authoring rules: the public-address
// refusal (gating), the consumer-less advisory and the object binding.
export {
  stackForms,
  validateFormConsumers,
  validateFormObjectBindings,
  validateFormPublicAddresses,
  FORM_CONSUMER_LESS,
  FORM_OBJECT_OUTSIDE_CLOSURE,
  FORM_OBJECT_UNKNOWN,
  FORM_PUBLIC_ADDRESS_TAKEN,
} from './validate-form-items.js';
export type { FormItemFinding, FormObjectBindingOptions, StackForm } from './validate-form-items.js';

// A form open to anonymous intake that declares a file field (ruling C on #25572).
export { validatePublicFormFileFields, PUBLIC_FORM_FILE_FIELD, PUBLIC_FORM_SECTION_GROUP } from './validate-public-form-file-fields.js';
export type { PublicFormFileFieldFinding } from './validate-public-form-file-fields.js';
export {
  validateRequiredInGatedSections,
  FORM_REQUIRED_IN_GATED_SECTION,
  GATED_SECTION_ROOTS,
} from './validate-required-in-gated-section.js';
export type { RequiredInGatedSectionFinding } from './validate-required-in-gated-section.js';
export { validateThankYouRecordFields, THANK_YOU_RECORD_FIELD } from './validate-thank-you-record-fields.js';
export type { ThankYouRecordFieldFinding } from './validate-thank-you-record-fields.js';

export {
  validateVisibilityPredicates,
  VISIBILITY_ROOT_MISLAYERED,
  VISIBILITY_BARE_IDENTIFIER,
  VISIBILITY_PREDICATE_SYNTAX,
  VISIBILITY_PREDICATE_OVER_BUDGET,
  VISIBILITY_PREDICATE_UNKNOWN_FUNCTION,
  VISIBILITY_PREDICATE_HAS_ARGUMENT,
  VISIBILITY_PREDICATE_TYPE_FAULT,
  VISIBILITY_PAGE_VARIABLE_UNDECLARED,
} from './validate-visibility-predicates.js';
export type {
  VisibilityFinding,
  VisibilitySeverity,
  VisibilityLayer,
  VisibilityOptions,
} from './validate-visibility-predicates.js';

export {
  validatePredicatePathRefs,
  PREDICATE_PATH_UNRESOLVED,
  PREDICATE_PATH_UNROOTED,
  PREDICATE_RHS_PATH_SHAPED,
} from './validate-predicate-path-refs.js';
export type {
  PredicatePathFinding,
  PredicatePathSeverity,
  PredicatePathOptions,
} from './validate-predicate-path-refs.js';

export {
  validateCapabilityReferences,
  CAPABILITY_REFERENCE_UNKNOWN,
} from './validate-capability-references.js';
export type { CapabilityRefFinding, CapabilityRefSeverity } from './validate-capability-references.js';
export {
  validateBookAudienceClaims,
  BOOK_GATED_CATCH_ALL_INCLUDE,
  BOOK_PUBLIC_CATCH_ALL_INCLUDE,
} from './validate-book-audience-claims.js';
export type { BookAudienceClaimFinding } from './validate-book-audience-claims.js';

export {
  validateApprovalApprovers,
  APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER,
  APPROVAL_APPROVER_TYPE_DEPRECATED,
  APPROVAL_APPROVER_TYPE_UNKNOWN,
  APPROVAL_APPROVER_TYPE_UNSUPPORTED,
  APPROVAL_ESCALATION_REASSIGN_NO_TARGET,
  APPROVAL_ESCALATION_CALENDAR_WITHOUT_WORKING_TIME,
  APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
  APPROVAL_EXPRESSION_INVALID,
  APPROVAL_EXPRESSION_NO_EMPTY_POLICY,
  APPROVAL_DECISION_OUTPUTS_RESERVED,
  APPROVAL_APPROVER_PLATFORM_ADMIN_AUTHORED,
  APPROVAL_EXCLUDE_FIELD_UNKNOWN,
  APPROVAL_EXCLUDE_FIELD_NOT_A_USER,
} from './validate-approval-approvers.js';
export type { ApprovalApproverFinding, ApprovalApproverSeverity, ValidateApprovalApproversOptions } from './validate-approval-approvers.js';

export {
  validateAiContext,
  AI_CONTEXT_OBJECT_UNKNOWN,
  AI_CONTEXT_FIELD_UNKNOWN,
  AI_CONTEXT_FIELD_UNPROVISIONED,
  AI_CONTEXT_RELATED_LINK_UNKNOWN,
  AI_CONTEXT_BODY_NOT_LONG_TEXT,
  AI_CONTEXT_SORT_FIELD_UNSORTABLE,
} from './validate-ai-context.js';
export type { AiContextFinding, AiContextSeverity } from './validate-ai-context.js';

export {
  validateKnowledgeSource,
  KNOWLEDGE_SOURCE_OBJECT_UNKNOWN,
  KNOWLEDGE_SOURCE_FIELD_UNKNOWN,
  KNOWLEDGE_SOURCE_OBJECT_NOT_SEARCHABLE,
  KNOWLEDGE_SOURCE_SYSTEM_OBJECT_NOT_AI_READABLE,
  KNOWLEDGE_SOURCE_FIELD_NEVER_INDEXED,
  KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK,
  KNOWLEDGE_SOURCE_AFFINITY_FIELD_NOT_CALLER_TARGET,
  KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN,
  KNOWLEDGE_SOURCE_FOLLOW_BRINGS_NOTHING,
} from './validate-knowledge-source.js';
export type { KnowledgeSourceFinding, KnowledgeSourceSeverity } from './validate-knowledge-source.js';
export {
  validateAgentWriteBack,
  AGENT_WRITE_BACK_OBJECT_UNKNOWN,
  AGENT_WRITE_BACK_FIELD_UNKNOWN,
  AGENT_WRITE_BACK_FIELD_NOT_TEXT,
  AGENT_WRITE_BACK_FIELD_DUPLICATE,
  AGENT_WRITE_BACK_SELECT_MULTIPLE,
  AGENT_WRITE_BACK_SELECT_NO_INLINE_OPTIONS,
  AGENT_WRITE_BACK_NUMBER_UNBOUNDED,
  AGENT_WRITE_BACK_ALLOWED_VALUES,
} from './validate-agent-write-back.js';
export type { AgentWriteBackFinding, AgentWriteBackSeverity } from './validate-agent-write-back.js';

export {
  validateAssignmentRules,
  ASSIGNMENT_RULE_USER_TARGET,
  ASSIGNMENT_RULE_QUEUE_UNSTAFFED,
} from './validate-assignment-rules.js';
export type { AssignmentRuleFinding, AssignmentRuleSeverity } from './validate-assignment-rules.js';

export {
  validateSeedStateMachine,
  SEED_VALUE_OUTSIDE_STATE_MACHINE,
} from './validate-seed-state-machine.js';
export type { SeedStateMachineFinding, SeedStateMachineSeverity } from './validate-seed-state-machine.js';

// Seed records the seed load refuses — a record its own object's validation
// rule refuses, and a keyed record with a blank key field — judged before the
// load with the write path's evaluator, which the calling door injects.
export {
  judgeSeedRowRefusals,
  seedRowPairsNotJudged,
  SEED_ROW_REFUSED_BY_VALIDATION_RULE,
  SEED_RECORD_KEY_FIELD_BLANK,
} from './seed-row-refusals.js';
export type {
  SeedRowRefusal,
  SeedRowJudgement,
  SeedRowJudgeInput,
  SeedRowNotJudgedReason,
  SeedRuleObjectSchema,
} from './seed-row-refusals.js';

export {
  validateSecurityPosture,
  validateSecurityRoleWord,
  SECURITY_OWD_UNSET,
  SECURITY_OWD_ALIAS,
  SECURITY_PRIVATE_NO_READABLE_OWNER,
  SECURITY_WILDCARD_VAMA,
  SECURITY_MODIFY_ALL_DELETE_WITHHELD,
  SECURITY_ANCHOR_HIGH_PRIVILEGE,
  SECURITY_ROLE_WORD,
  SECURITY_BOOK_AUDIENCE_UNKNOWN_SET,
  SECURITY_PRIVATE_NO_READSCOPE,
  SECURITY_COMPANY_SCOPE_NO_COMPANY,
  SECURITY_MASTER_DETAIL_UNGRANTED,
  SECURITY_FLS_UNQUALIFIED_KEY,
  SECURITY_FLS_UNKNOWN_FIELD,
  SECURITY_GRANT_EXPIRED_AT_AUTHORING,
  SECURITY_DELEGATION_MISSING_REASON,
  SECURITY_CBP_NO_RELATION,
  SECURITY_CBP_AMBIGUOUS_RELATION,
  SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
  SECURITY_CBP_MASTER_REFERENCE_HIDDEN,
  SECURITY_CROSS_SET_FIELD_REOPEN,
  SECURITY_UPDATE_POLICY_NO_CHECK,
  holdsSuperuserBypass,
} from './validate-security-posture.js';
export type { SecurityFinding, SecuritySeverity } from './validate-security-posture.js';
// [#46075] A permission set hides a field that an action its holders can run
// names: in its handler (warning), or where it withholds the action (note).
export {
  SECURITY_ACTION_HANDLER_READS_HIDDEN_FIELD,
  SECURITY_ACTION_HANDLER_READS_UNMATCHED,
  SECURITY_ACTION_WITHHELD_BY_HIDDEN_FIELD,
} from './validate-security-action-hidden-field.js';

// A roll-up summary a permission set reads over child data the same set cannot
// read: the roll-up aggregates the whole child collection and answers only to
// the parent field's own permissions, so the author is told where they
// configure the set.
export {
  validateRollupSourceVisibility,
  SECURITY_ROLLUP_SOURCE_UNREADABLE,
  SECURITY_ROLLUP_SOURCE_ROW_SCOPED,
} from './validate-rollup-source-visibility.js';
export type {
  RollupSourceVisibilityFinding,
  RollupSourceVisibilitySeverity,
} from './validate-rollup-source-visibility.js';

// A document total the form adds up from amounts some people may not read: the
// form leaves it out of their save, so the author is told to use a roll-up.
export { validateFormTotalVisibility, FORM_TOTAL_AMOUNT_UNREADABLE, FORM_TOTAL_SEVERAL_CURRENCIES } from './validate-form-total-visibility.js';
export type { FormTotalVisibilityFinding } from './validate-form-total-visibility.js';

export {
  validateOrgAxisRedLines,
  ORG_AXIS_PERMISSION_INHERITANCE,
  ORG_AXIS_CROSS_ORG_BU_GRANT,
} from './validate-org-axis-red-lines.js';
export type { OrgAxisFinding, OrgAxisSeverity } from './validate-org-axis-red-lines.js';

// #4698 / #9698 — "a key that nothing reads should not validate clean", for the
// two fields of a sharing rule where "is it read?" is decidable. The
// `condition` is read ONLY through `compileCelToFilter`, and the `object`
// decides whether `assertNotInertGrant` would refuse the grant outright — so
// the lint calls the same compiler and mirrors the same verdict function,
// rather than modelling either consumer. The field a `sharedWith` with `expandAs`
// names is judged by the verdict the sharing service itself asks (ADR-0172).
export {
  validateSharingRuleEnforceability,
  SHARING_RULE_UNLOWERABLE_CONDITION,
  SHARING_RULE_RUNTIME_VARIABLE_CONDITION,
  SHARING_RULE_OBJECT_NOT_SHAREABLE,
  SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT,
  SHARING_RULE_UNIT_FIELD_INVALID,
  SHARING_RULE_OBJECT_WITHOUT_COMPANY,
} from './validate-sharing-rule-enforceability.js';
export type {
  SharingRuleEnforceabilityFinding,
  SharingRuleEnforceabilitySeverity,
} from './validate-sharing-rule-enforceability.js';

// A writable external object on an owner-keyed sharing model whose owner column
// no remote row serves refuses every member edit and delete (403).
export {
  validateExternalOwnerSharing,
  SECURITY_EXTERNAL_OWNER_UNMAPPED,
} from './validate-external-owner-sharing.js';
export type {
  ExternalOwnerSharingFinding,
  ExternalOwnerSharingSeverity,
} from './validate-external-owner-sharing.js';

// [ADR-0153 D4] A `private` `synced` object that no sharing rule grants read on
// shows a member none of its owner-less pulled rows.
export {
  validateSyncedPrivateReadability,
  SECURITY_SYNCED_PRIVATE_UNREADABLE,
} from './validate-synced-private-readability.js';
export type {
  SyncedPrivateReadabilityFinding,
  SyncedPrivateReadabilitySeverity,
} from './validate-synced-private-readability.js';

// #4983 — the sibling surface, and ADR-0056 D4's gate finally wired. An RLS
// `using` / `check` the runtime cannot compile is DROPPED (and, when it is the
// only applicable policy, replaced by the deny sentinel), so the policy reads
// as an authorization and behaves as a blanket refusal. The verdict is
// `isSupportedRlsExpression` — the runtime's own, hoisted into
// `@objectstack/formula` in the same change so lint can reach it.
// [#16119] …and the REFERENCE half of the same gate: the three ids above judge a
// predicate's SHAPE and never what it POINTS AT, so a policy naming a renamed
// column or an un-pre-resolved `current_user.*` value was reported by nothing
// while failing closed on the whole object for every holder of the set.
export {
  validateRlsPredicateEnforceability,
  RLS_PREDICATE_UNENFORCEABLE,
  RLS_PREDICATE_UNPARSEABLE,
  RLS_PREDICATE_OVER_BUDGET,
  RLS_PREDICATE_UNKNOWN_FIELD,
  RLS_PREDICATE_UNKNOWN_USER_VARIABLE,
  RLS_PREDICATE_MEMBERSHIP_KEY_TARGET,
} from './validate-rls-predicate-enforceability.js';
export type {
  RlsPredicateFinding,
  RlsPredicateSeverity,
} from './validate-rls-predicate-enforceability.js';

// [#25234 ruling A] A membership key's DECLARATION (`ObjectSchema.membershipKeys`):
// its `userField` and `valueField` on the merged object, one key on two objects,
// and a key the registered resolver also owns. Each one is a key the security
// plugin cannot resolve, so every policy reading it matches no rows.
export {
  validateMembershipKeyDeclarations,
  MEMBERSHIP_KEY_USER_FIELD_INVALID,
  MEMBERSHIP_KEY_VALUE_FIELD_INVALID,
  MEMBERSHIP_KEY_DECLARED_TWICE,
  MEMBERSHIP_KEY_RESOLVER_COLLISION,
} from './validate-membership-key-declarations.js';
export type {
  MembershipKeyFinding,
  MembershipKeyOwners,
} from './validate-membership-key-declarations.js';

// [ruling 7000907189 point 4 · ADR-0049] A `transferBehavior: 'cascade'` the
// Change Owner action can never offer: a parent without Change Owner, an
// extension's field on an object that cannot take a cascade, a child whose
// declared exposure does not serve `update`.
export {
  validateTransferCascades,
  TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER,
  TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE,
  TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED,
} from './validate-transfer-cascades.js';
export type { TransferCascadeFinding } from './validate-transfer-cascades.js';

export {
  validateDashboardActionRefs,
  DASHBOARD_ACTION_TARGET_UNDEFINED,
  DASHBOARD_ACTION_ROUTE_UNRESOLVED,
} from './validate-dashboard-action-refs.js';
export type {
  DashboardActionRefFinding,
  DashboardActionRefSeverity,
} from './validate-dashboard-action-refs.js';

export { validateDashboardWidgetOptions } from './validate-dashboard-widget-options.js';
export type { DashboardWidgetOptionFinding } from './validate-dashboard-widget-options.js';

export { validateFilterTokens, FILTER_TOKEN_UNKNOWN } from './validate-filter-tokens.js';
export type { FilterTokenFinding, FilterTokenSeverity } from './validate-filter-tokens.js';
export { validatePresetComparands, FILTER_PRESET_COMPARAND } from './validate-preset-comparands.js';
export type { PresetComparandFinding, PresetComparandSeverity } from './validate-preset-comparands.js';

// #5330 — the same subtree, judged for SHAPE rather than for its strings. The
// runtime meaning of an empty combinator is settled (#5322: boolean identity,
// one implementation in `@objectstack/spec`'s `reduceFilterVerdict`); this
// refuses the literal spellings at authoring time, with a prescription that is
// per shape because the identities disagree — `{$and: []}` / `{}` are match-ALL
// and `{$or: []}` / `{$not: {}}` are match-NONE.
export {
  validateEmptyCombinators,
  FILTER_EMPTY_COMBINATOR,
  FILTER_EMPTY_NODE,
} from './validate-empty-combinators.js';
export type {
  EmptyCombinatorFinding,
  EmptyCombinatorSeverity,
} from './validate-empty-combinators.js';

export {
  validateObjectReferences,
  FIELD_TARGET_OUTSIDE_CLOSURE,
  OBJECT_REFERENCE_UNKNOWN,
  OBJECT_REFERENCE_UNREGISTERED_PLATFORM,
} from './validate-object-references.js';
export type { ObjectRefFinding, ObjectRefSeverity } from './validate-object-references.js';

// [ADR-0072] The non-object nav targets (page/report/dashboard). Restores the
// coverage `defineStack`'s cross-reference block switches off when the stack
// declares none of that collection. `action` and `component` are deliberately
// NOT members — see the module doc for the verification behind each.
export { validateNavTargetRefs, NAV_TARGET_UNRESOLVED } from './validate-nav-target-refs.js';
export type { NavTargetRefFinding, NavTargetRefSeverity } from './validate-nav-target-refs.js';

// [#13216] The same page reference on the OTHER surface that can carry one: a
// `type: 'page'` list view's `pageName`. Advisory, for its nav twin's reason.

// [#7912] The servability question about an `object` nav target: not "does the
// name resolve?" but "can the destination answer a list at all?". Gates, and
// gates alone among the nav rules — `enable` is declared on the object in this
// same stack, so a finding is a certainty rather than a suspicion.
export {
  validateNavObjectServability,
  NAV_OBJECT_UNSERVABLE,
} from './validate-nav-object-servability.js';
export type { NavObjectServabilityFinding } from './validate-nav-object-servability.js';

export {
  validateSearchableFields,
  SEARCHABLE_FIELD_UNKNOWN,
  SEARCHABLE_FIELD_UNSEARCHABLE,
  SEARCHABLE_FIELD_UNPROVISIONED,
  SEARCHABLE_FIELD_BY_RECORD_ID,
} from './validate-searchable-fields.js';
export type {
  SearchableFieldFinding,
  SearchableFieldSeverity,
  SearchableFieldRole,
} from './validate-searchable-fields.js';

// [#9257] The SORT-axis twin of the rule above, judging the same spec storage
// predicate over a list view's declared `sort`. The runtime refuses both
// verdicts with `400 INVALID_SORT` (`assertSortFieldsExist` #6994 at the REST
// ingress, `assertOrderByIsMaterializable` #7095 in the engine); this is the
// authoring-time half, which is what makes the refusal traceable back to the
// declaration that caused it.
// [#30023] `indexObjectSortability` builds the optional trailing argument of
// `checkSortDeclaration` that answers the author-declared verdict
// (`sortable: false`), so an out-of-repo caller of the core can pass it.
export {
  validateSortableFields,
  checkSortDeclaration,
  indexObjectSortability,
  SORT_FIELD_UNKNOWN,
  SORT_FIELD_UNSORTABLE,
  SORT_FIELD_UNPROVISIONED,
  SORT_FIELD_BY_RECORD_ID,
  GRID_AGGREGATION_FIELD_TYPE_REFUSED,
} from './validate-sortable-fields.js';
export type {
  SortableFieldFinding,
  SortableFieldSeverity,
  SortabilityFields,
} from './validate-sortable-fields.js';

// [#14107] The rest of the list view's field surface — the two rules above own
// `sort` and `searchableFields`; this one owns every OTHER position that names
// a field on the bound object (columns, filter keys, grouping, row colour,
// user filters, and every binding inside the kanban / calendar / gantt /
// timeline / gallery / map / tree blocks). Resolution goes through the shared
// `object-graph.ts` seam (#14105/#14148), on the HEAD segment — see that
// module's dotted-path note.
// [#14282] The same rule's SECOND finding class: a dotted reference at a
// position whose name reaches a query door (the `$select` projection, or the
// compiled filter), where that door refuses it by name — the loud-failing half
// #14107 recorded and left open.
// [#24563] Its THIRD: a list view judged under a package closure whose bound
// object is outside that closure — refused (`error`) where skip 1 judged
// nothing; `ListViewFieldRefOptions` is how the runtime gate states the closure.
// [#24668] Its FOURTH: a list view judged against the whole collection (a
// runtime write that names no package) whose bound object exists nowhere —
// refused the same way; `wholeCollection` is the statement.
// Its FIFTH: a list view still carrying a key the spec retired, reported by
// name with the tombstone's prescription (`os lint` never parses).
// [#25786] Its SIXTH: a grouping level's `orderBy` naming a field the group
// header query cannot order by (`min` / `max` refused for its type).
// [#26719] Its SEVENTH: a list view whose `chart` binds a dataset declared
// over another object than the one the list view lists.
// [#28018] Its EIGHTH: a `kanban.lanes` entry that is not an option of the
// group field, or a lane listed twice.
// [#32449] Its NINTH: a column summary whose function the aggregate door
// refuses over the aggregated field's declaration.
export {
  validateListViewFieldRefs,
  LIST_VIEW_FIELD_UNKNOWN,
  LIST_VIEW_FIELD_DOTTED,
  LIST_VIEW_GROUP_ORDER_UNORDERABLE,
  // [#38433] A grouping level over a field the engine does not group by.
  LIST_VIEW_GROUP_FIELD_UNGROUPABLE,
  LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED,
  LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT,
  LIST_VIEW_KANBAN_LANE_UNKNOWN,
  LIST_VIEW_KANBAN_LANE_REPEATED,
  // [#35143] A board grouped by a field with no fixed lanes (advisory), and a
  // filter keyed on a field computed on read (refused).
  LIST_VIEW_KANBAN_GROUP_FIELD_UNCATEGORICAL,
  LIST_VIEW_FILTER_FIELD_VIRTUAL,
  LIST_VIEW_OBJECT_OUTSIDE_CLOSURE,
  LIST_VIEW_OBJECT_UNKNOWN,
  LIST_VIEW_KEY_RETIRED,
} from './validate-list-view-field-refs.js';
export type {
  ListViewFieldRefFinding,
  ListViewFieldRefOptions,
  ListViewFieldRefSeverity,
} from './validate-list-view-field-refs.js';

// [#45477] A filter rule that compares two fields which cannot be compared,
// shared by the list-view and the page-binding members.
export { FILTER_FIELD_COMPARISON_REFUSED } from './filter-field-comparison.js';

// [#15254] The object-level half of the same sweep: the field-name LISTS an
// object carries about its own fields (`highlightFields`,
// `publicSharing.redactFields`, and since #20432 `indexes[].fields` and the
// field-level lists `lookupColumns` / `lookupFilters[].field` /
// `dependsOn`). `error`, and on the runtime publish door as
// well as the three commands — Studio's app builder mints no `view` items, so
// the list-view members above have nothing to inspect on the only artifacts
// the click path authors, and a dangling `highlightFields` reference produced
// by clicking in the natural order published green.
export {
  validateObjectFieldRefs,
  OBJECT_FIELD_REF_UNKNOWN,
} from './validate-object-field-refs.js';
export type {
  ObjectFieldRefFinding,
  ObjectFieldRefSeverity,
} from './validate-object-field-refs.js';

// [#27069] Related-list names: each `relatedLists` entry and field-group
// `relatedList` must match an inbound lookup / master_detail relationship.
// `error`, the verdict `defineStack` gives, and on the runtime publish door,
// which runs no `defineStack`. [#27478] A field group's `relatedList` must
// name body tables only (`related-list-group-not-body`). [#35897 · #35899] A
// `relatedLists` object entry's columns must be child fields
// (`related-list-column-unknown`, error), and since #35901 an object
// extension's list placement's columns too; a built-in tab entry that draws
// nothing warns (`related-list-attachments-off`, `related-list-stream-part`).
export {
  validateRelatedListRefs,
  RELATED_LIST_REF_UNKNOWN,
  RELATED_LIST_GROUP_NOT_BODY,
  RELATED_LIST_COLUMN_UNKNOWN,
  RELATED_LIST_ATTACHMENTS_OFF,
  RELATED_LIST_STREAM_PART,
} from './validate-related-list-refs.js';

// [#35901] Where an object extension's `place` will not land as written:
// the extended object declares no `relatedLists` / `fieldGroups`
// (`extension-placement-not-applied`), or an anchor it does not have
// (`extension-placement-anchor-missing`). Warnings; the boot log names the
// same placements, and is the channel for a target in another package.
export {
  validateExtensionPlacement,
  EXTENSION_PLACEMENT_NOT_APPLIED,
  EXTENSION_PLACEMENT_ANCHOR_MISSING,
} from './validate-extension-placement.js';
export type { ExtensionPlacementFinding } from './validate-extension-placement.js';
export type {
  RelatedListRefFinding,
  RelatedListRefOptions,
} from './validate-related-list-refs.js';

export { validateActionNameRefs, ACTION_NAME_UNDEFINED } from './validate-action-name-refs.js';
export { validateRowTableActionRefs } from './validate-row-table-action-refs.js';
export { validateActionDispatchContract, ACTION_DISPATCH_CONTRACT_MISMATCH } from './validate-action-dispatch-contract.js';
export type { ActionDispatchContract, ActionDispatchContractFinding } from './validate-action-dispatch-contract.js';
export type { ActionNameRefFinding, ActionNameRefSeverity } from './validate-action-name-refs.js';

export { validateActionLocations, ACTION_NO_PLACEMENT } from './validate-action-locations.js';
export type { ActionLocationsFinding, ActionLocationsSeverity } from './validate-action-locations.js';
export { validateActionVisibleOnlyGuard, ACTION_VISIBLE_ONLY_GUARD } from './validate-action-visible-only-guard.js';
export type { ActionVisibleOnlyGuardFinding } from './validate-action-visible-only-guard.js';
export {
  validateObjectActionLayout,
  OBJECT_ACTION_LAYOUT_UNKNOWN,
  OBJECT_ACTION_LAYOUT_NOT_PLACED,
} from './validate-object-action-layout.js';
export type { ObjectActionLayoutFinding } from './validate-object-action-layout.js';
export { validateActionObjectBinding, ACTION_NO_OBJECT_BINDING } from './validate-action-object-binding.js';
export type { ActionObjectBindingFinding } from './validate-action-object-binding.js';
export { validateFlowNodeExecutors, FLOW_NODE_TYPE_NO_EXECUTOR } from './validate-flow-node-executors.js';
export {
  validateFlowNotifyChannels,
  unregisteredNotifyChannels,
  notifyChannelEntries,
  FLOW_NOTIFY_CHANNEL_UNREGISTERED,
  type UnregisteredNotifyChannel,
  type NotifyChannelEntry,
} from './validate-flow-notify-channels.js';
export {
  validateFlowVariableNames,
  flowVariableNameSites,
  unreadableFlowVariableNameSites,
  FLOW_VARIABLE_NAME_UNREADABLE,
  type FlowVariableNameFinding,
  type FlowVariableNameSite,
} from './validate-flow-variable-names.js';
export type { FlowNodeExecutorFinding } from './validate-flow-node-executors.js';
export {
  validateInertObjectDeclarations,
  STATE_MACHINE_NO_INITIAL_STATES,
} from './validate-inert-object-declarations.js';
export type { InertObjectDeclarationFinding } from './validate-inert-object-declarations.js';

export {
  validatePageFieldBindings,
  PAGE_FIELD_UNKNOWN,
  PAGE_FIELD_UNPROVISIONED,
  PAGE_SECTION_GROUP_UNKNOWN,
  PAGE_SECTION_COUNT_NOT_MULTI_VALUE,
} from './validate-page-field-bindings.js';
export type { PageFieldFinding, PageFieldSeverity } from './validate-page-field-bindings.js';
export {
  validatePageObjectBindings,
  PAGE_OBJECT_OUTSIDE_CLOSURE,
  PAGE_OBJECT_UNKNOWN,
} from './validate-page-object-bindings.js';
export type { PageObjectBindingOptions, PageObjectFinding } from './validate-page-object-bindings.js';

// [#14073] The PAGE door's visualization whitelist, one layer out from the key
// resolution above. `appearance.allowedVisualizations` names a RENDERER, not a
// field, and `InterfacePageConfigSchema` has no per-visualization binding key
// for the author to fill in — so the renderer derives the binding from the
// source object's fields, or the page borrows one through `sourceView`. This
// rule mirrors that derivation at authoring time (the table it mirrors is
// exported so a consumer can read the predicates rather than retype them) and
// reports the whitelisted type that binds to nothing: `error` when it leads
// (the runtime reaches its renderer's refusal screen), `warning` otherwise
// (the type is dropped from the switcher silently).
export {
  validatePageVisualizationBindings,
  PAGE_VISUALIZATION_WITHOUT_BINDING,
  OBJECTUI_DERIVATION_PREDICATES,
} from './validate-page-visualization-bindings.js';
export type {
  PageVisualizationFinding,
  PageVisualizationSeverity,
  VisualizationPredicate,
} from './validate-page-visualization-bindings.js';

// [#13855] The shared field-group reference half both layout surfaces resolve
// against — exported so an out-of-repo consumer (cloud graph-lint, the AI
// authoring path) can ask the same question of the same index rather than
// rebuilding it from `objects[].fieldGroups` by hand.
export {
  indexObjectFieldGroups,
  sectionGroupRefs,
  checkSectionGroupRefs,
} from './object-field-groups.js';
export type { SectionGroupRef, SectionGroupFinding } from './object-field-groups.js';

export {
  validateComponentProps,
  COMPONENT_PROPS_UNKNOWN_KEY,
  COMPONENT_PROPS_INVALID,
} from './validate-component-props.js';
export type { ComponentPropsFinding, ComponentPropsSeverity } from './validate-component-props.js';

export {
  validateComponentTypes,
  COMPONENT_TYPE_UNKNOWN,
} from './validate-component-types.js';
export type { ComponentTypeFinding } from './validate-component-types.js';

// #45095: the node keys of a page component nested in another one, which no
// parse reaches.
export {
  validateNestedComponentNodes,
  COMPONENT_NODE_INVALID,
} from './validate-nested-component-nodes.js';
export type { NestedComponentNodeFinding } from './validate-nested-component-nodes.js';

// #22158 — the printable block subset inside a page that declares `print`
// (ruling B′ on #8346); the subset itself is `@objectstack/spec/ui`'s.
export {
  validatePrintPageBlocks,
  PRINT_PAGE_BLOCK_UNPRINTABLE,
} from './validate-print-page-blocks.js';
export type { PrintPageBlockFinding } from './validate-print-page-blocks.js';

// #28663 — a page's `variables` declarations: unique, named, and seeded with
// a `defaultValue` of the declared `type`; #28725 — a `source` naming a
// component the page holds.
export {
  validatePageVariables,
  PAGE_VARIABLE_NAME_DUPLICATE,
  PAGE_VARIABLE_NAME_EMPTY,
  PAGE_VARIABLE_DEFAULT_TYPE,
  PAGE_VARIABLE_SOURCE_UNKNOWN,
} from './validate-page-variables.js';
export type { PageVariableFinding } from './validate-page-variables.js';

// #24953 — a CEL slot inside a page component's `properties` (a `page:tabs`
// item `visibleWhen`, an `object-form` section predicate, an `action:*`
// `visible`, …) over the platform's parse bounds. A warning in 18.x.
export {
  validatePagePredicateBounds,
  PAGE_PREDICATE_OVER_BUDGET,
  // #47847 — and one the engine refuses on every evaluation.
  PAGE_PREDICATE_NEVER_EVALUATES,
} from './validate-page-predicate-bounds.js';
export type { PagePredicateBoundsFinding } from './validate-page-predicate-bounds.js';

// #46579 — a condition of a page-written line grid column that the grid cannot evaluate.
export {
  validatePageGridColumnConditions,
  PAGE_GRID_COLUMN_CONDITION_INVALID,
} from './validate-page-grid-column-conditions.js';
export type { PageGridColumnConditionFinding } from './validate-page-grid-column-conditions.js';

export {
  validateChartBindings,
  CHART_DIMENSION_UNKNOWN,
  CHART_MEASURE_UNKNOWN,
  CHART_DATASET_UNKNOWN,
  CHART_AXIS_NOT_SELECTED,
} from './validate-chart-bindings.js';
export type { ChartBindingFinding, ChartBindingSeverity } from './validate-chart-bindings.js';

// [#26548] A report's `dateRange` resolved against its dataset: the one
// `type: 'date'` dimension the period applies to. Beside the chart rule
// because it resolves the same report against the same `stack.datasets`.
export {
  validateReportDateRange,
  REPORT_DATE_RANGE_DIMENSION_UNKNOWN,
  REPORT_DATE_RANGE_DIMENSION_NOT_DATE,
  REPORT_DATE_RANGE_DIMENSION_AMBIGUOUS,
  REPORT_DATE_RANGE_DIMENSION_NONE,
} from './validate-report-date-range.js';
export type { ReportDateRangeFinding } from './validate-report-date-range.js';

// [#46446] The dimensions a report's `userFilters` gives its reader, resolved
// against the same dataset: each one declared, and over a field that points to
// records.
export {
  validateReportUserFilters,
  REPORT_USER_FILTER_DIMENSION_UNKNOWN,
  REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE,
} from './validate-report-user-filters.js';
export type { ReportUserFilterFinding } from './validate-report-user-filters.js';

// [#29900] A report's `runtimeFilter` keys resolved on its dataset's object
// graph, by the dashboard twin's own judgement (`widget-filter-field-unknown`).
export {
  validateReportRuntimeFilters,
  REPORT_FILTER_FIELD_UNKNOWN,
  // [#44429] A key naming a field computed on read, which has no column.
  REPORT_FILTER_FIELD_VIRTUAL,
} from './validate-report-runtime-filter.js';
export type { ReportRuntimeFilterFinding } from './validate-report-runtime-filter.js';

// [#28473] ADR-0146 D3: a package namespace too long to have a paired
// customization namespace, judged with `customizationNamespace` itself.
export {
  validateCustomizationNamespace,
  NAMESPACE_NO_CUSTOMIZATION_PAIR,
} from './validate-customization-namespace.js';
export type { CustomizationNamespaceFinding } from './validate-customization-namespace.js';

// [#29049] ADR-0031 region shape: a flow the automation engine refuses to
// register, judged with the spec's `validateControlFlow` itself.
export {
  validateFlowRegionShape,
  FLOW_REGION_SHAPE_INVALID,
} from './validate-flow-region-shape.js';
export type { FlowRegionShapeFinding } from './validate-flow-region-shape.js';

// [#14105] The layer BELOW the chart/widget binding rules above: a dataset's
// own `include[]`, `dimensions[].field`, `measures[].field` and filter KEYS,
// resolved against the object graph. Its base-object half is
// `validateObjectReferences`' `datasets[].object` site.
export {
  validateDatasetReferences,
  DATASET_INCLUDE_UNKNOWN,
  DATASET_FIELD_UNKNOWN,
  DATASET_FIELD_NOT_INCLUDED,
  DATASET_FILTER_FIELD_UNKNOWN,
  // [#44429] A filter key naming a field computed on read, which has no column.
  DATASET_FILTER_FIELD_VIRTUAL,
} from './validate-dataset-references.js';
export type { DatasetRefFinding, DatasetRefSeverity } from './validate-dataset-references.js';

// [#20150] An import mapping's `fieldMapping[].target` must name a field of its
// `targetObject` — judged by the spec's `unknownImportMappingTargets`, the same
// verdict the import door refuses with.
export {
  validateMappingTargetFields,
  MAPPING_TARGET_FIELD_UNKNOWN,
} from './validate-mapping-target-fields.js';
export type { MappingTargetFieldFinding } from './validate-mapping-target-fields.js';
// [#45166] Its `upsertKey`: a name no row can be matched by, which the import door refuses too.
export { validateMappingUpsertKeys, MAPPING_UPSERT_KEY_UNMATCHABLE } from './validate-mapping-upsert-key.js';
export type { MappingUpsertKeyFinding } from './validate-mapping-upsert-key.js';

// [#32062] A mapping that names a source, judged at save as `defineStack` judges
// it at build: one function of the spec behind both.
export {
  validateSourcedMapping,
  SOURCED_MAPPING_REFUSED,
  SOURCED_MAPPING_NOT_EXACT,
  SOURCED_MAPPING_RUN_REFUSED,
  SOURCED_MAPPING_DELETIONS_UNMARKED,
  SOURCED_MAPPING_OVERRIDE_NOT_PULLED,
} from './validate-sourced-mapping.js';
export type { SourcedMappingFindingReport } from './validate-sourced-mapping.js';

// A mapping's `connectorSource.connector` must name a declared `connectors[]`
// entry whose provider a pull reads through (rest or openapi).
export {
  validateMappingConnectorSources,
  MAPPING_CONNECTOR_SOURCE_UNKNOWN,
  CONNECTOR_SOURCE_PROVIDERS,
} from './validate-mapping-connector-source.js';
export type { MappingConnectorSourceFinding } from './validate-mapping-connector-source.js';

// The two reusable seams the rule above is written on, exported because the
// queued siblings (#14148 widget filter keys + sortBy, #14107 list-view field
// positions) must reuse ONE mechanism rather than growing a second hop-walker
// and a second filter-key reader. Both hold mechanism only — no rule ids, no
// severities, no findings; the judgement stays with the rule that asks.
// [#14148] `joinablePrefixes` and `describeFieldPathVerdict` joined them when
// the widget limb landed: both were local to the dataset rule, and both are
// answers to questions the widget position asks identically — how ADR-0021
// expands an `include` into joinable prefixes, and how one verdict reads in
// prose. Copying either would have been the second implementation this seam
// exists to prevent, one release after it was written to prevent it.
export {
  indexObjectGraph,
  resolveFieldPath,
  isUnjudgeable,
  joinablePrefixes,
  describeFieldPathVerdict,
  nearestName,
  suggestName,
  listNames,
  RELATIONSHIP_FIELD_TYPES,
} from './object-graph.js';
export type {
  ObjectGraph, GraphObject, GraphField, FieldPathVerdict, FieldPathAccount,
} from './object-graph.js';
export { walkFilterFieldKeys } from './filter-walk.js';
export type { FilterFieldKey } from './filter-walk.js';

// #4762 — the two STATIC artifacts an object validation rule carries (a
// `format` rule's `regex`, a `json_schema` rule's `schema`) are fail-OPEN at
// runtime: one that does not compile is logged and skipped, so the rule is
// declared and enforces nothing. Both are decidable without a record, so they
// are rejected at authoring/publish time — with the REAL compilers, and for ajv
// with the runtime's own options.
export {
  validateRuleCompilability,
  RUNTIME_AJV_OPTIONS,
  VALIDATION_RULE_REGEX_UNCOMPILABLE,
  VALIDATION_RULE_SCHEMA_UNCOMPILABLE,
} from './validate-rule-compilability.js';
export type {
  RuleCompilabilityFinding,
  RuleCompilabilitySeverity,
  WalkedValidationRule,
} from './validate-rule-compilability.js';

// #39441 — a validation rule's predicate comparing a choice field with an
// option LABEL where the record holds the value (never fires, or refuses
// every write when negated). #39722 — the same comparand in a field's own
// rule (`requiredWhen`, `readonlyWhen`, `visibleWhen`, an option's
// `visibleWhen`), reported under its own id by the same rule. #39792 — the
// same comparand in a display rule (`uiReadonlyWhen`, `settledWhen`,
// `fieldGroups[].visibleWhen`, `formColumns[]` predicates), under its own id.
// #40293 — the same comparand in a list view's `conditionalFormatting[].condition`
// (views and the `object-grid` / `object-kanban` / `list-view` page blocks),
// judged against the bound object's options, under its own id, by the same rule.
export {
  validateValidationRuleOptionLabels,
  VALIDATION_CONDITION_OPTION_LABEL,
  FIELD_RULE_OPTION_LABEL,
  DISPLAY_RULE_OPTION_LABEL,
  CONDITIONAL_FORMATTING_OPTION_LABEL,
} from './validate-validation-rule-option-labels.js';
export type { ValidationRuleOptionLabelFinding } from './validate-validation-rule-option-labels.js';

// #5178 — the residual half #5029's `ajv-formats` registration does not close.
// Under `strict: false` an UNRECOGNISED format name is logged once and the
// keyword is DROPPED, so `format: 'emial'` leaves the rule declared, running on
// every write, and enforcing nothing — with the record ACCEPTED. Judged here
// against the names that ajv instance really has registered, beside the compile
// above rather than inside it, so the runtime/gate compile parity is untouched.
export {
  validateRuleSchemaFormats,
  nearestRegisteredFormat,
  MAX_SCHEMA_WALK_DEPTH,
  VALIDATION_RULE_SCHEMA_UNKNOWN_FORMAT,
} from './validate-rule-schema-formats.js';
export type {
  RuleSchemaFormatFinding,
  RuleSchemaFormatSeverity,
} from './validate-rule-schema-formats.js';

export { validateNavAccess, NAV_OBJECT_UNGRANTED } from './validate-nav-access.js';
export type { NavAccessFinding, NavAccessSeverity } from './validate-nav-access.js';
export { validateDeciderWriteUngranted, addedDeciderWriteFindings, FLOW_DECIDER_WRITE_UNGRANTED } from './validate-decider-write-ungranted.js';
export type { DeciderWriteUngrantedFinding, DeciderWriteUngrantedSeverity } from './validate-decider-write-ungranted.js';
export { validateCallerWriteUngranted, ACTION_CALLER_WRITE_UNGRANTED } from './validate-caller-write-ungranted.js';
export type {
  CallerWriteUngrantedFinding,
  CallerWriteUngrantedSeverity,
} from './validate-caller-write-ungranted.js';
// [#15922] A declared field with zero consumers across the registered
// metadata roots — advisory, object-aware, one rule id with the verdict
// carried on the finding (see the module note for the taxonomy decision).
export {
  validateFieldConsumers,
  FIELD_NO_CONSUMERS,
  CONSUMER_ROOTS as FIELD_CONSUMER_ROOTS,
  CARRIER_ROOTS as FIELD_CARRIER_ROOTS,
} from './validate-field-consumers.js';
export type {
  FieldConsumerFinding,
  FieldConsumerSeverity,
  FieldConsumerVerdict,
} from './validate-field-consumers.js';

// [#22161] The long-form reasoning behind an author-time rule, keyed by rule
// id — what `os explain <rule-id>` prints. A finding carries one verdict and
// one fix; the "why" lives here, once (see the module note).
export { RULE_EXPLANATIONS, explainRule } from './rule-explanations.js';
export type { RuleExplanation } from './rule-explanations.js';

export {
  validateTranslationReferences,
  TRANSLATION_TARGET_UNKNOWN,
  TRANSLATION_OPTION_KEY_UNKNOWN,
} from './validate-translation-references.js';
export { TRANSLATION_PACKAGE_KEY_UNKNOWN } from './validate-translation-package-keys.js';
export type {
  TranslationRefFinding,
  TranslationRefSeverity,
} from './validate-translation-references.js';

// The other end of the same question (#5417): a form section authored with a
// `label` and no `name` renders a heading `_sections` can never address — no
// orphan key to report, and nothing for the coverage walk to demand.
export {
  validateTranslatableSections,
  TRANSLATION_SECTION_NAME_MISSING,
} from './validate-translatable-sections.js';
export type {
  TranslatableSectionFinding,
  TranslatableSectionSeverity,
} from './validate-translatable-sections.js';

export {
  validateAiSurfaceAffinity,
  AI_SKILL_SURFACE_MISMATCH,
} from './validate-ai-surface-affinity.js';
export type {
  AiSurfaceAffinityFinding,
  AiSurfaceAffinitySeverity,
} from './validate-ai-surface-affinity.js';

export {
  validateAiToolReferences,
  AI_SKILL_TOOL_UNRESOLVED,
  AI_SKILL_TOOL_WILDCARD,
  AI_SKILL_CONTEXT_UNKNOWN,
  AI_SKILL_ANSWERS_FROM_UNKNOWN,
  AI_SKILL_CONTEXT_OMITTED,
} from './validate-ai-tool-references.js';
export type {
  AiToolRefFinding,
  AiToolRefSeverity,
} from './validate-ai-tool-references.js';

export {
  validateAiToolRecords,
  AI_TOOL_BINDING_TARGET_UNKNOWN,
  AI_TOOL_BINDING_TARGET_OUT_OF_REACH,
  AI_TOOL_BINDING_NOT_HEADLESS,
  AI_TOOL_BINDING_INPUT_UNSOURCED,
  AI_TOOL_BINDING_INPUT_UNKNOWN,
  AI_TOOL_BINDING_MCP_UNNARROWED,
  AI_TOOL_EFFECT_READ_FLOW_WRITES,
} from './validate-ai-tool-records.js';
export type {
  AiToolRecordFinding,
  AiToolRecordSeverity,
} from './validate-ai-tool-records.js';

export {
  validateAiAgentAuthoring,
  validateAgentDeclarations,
  customerAgentBoundViolations,
  AGENT_AUTHORING_WITHDRAWN,
  DEFAULT_AGENT_OUTSIDE_ROSTER,
  DEFAULT_AGENT_LEGACY_ALIAS,
} from './validate-ai-agent-authoring.js';
export type {
  AgentDeclarationOptions,
  AgentSkillCatalog,
  AiAgentAuthoringFinding,
  AiAgentAuthoringSeverity,
  CustomerAgentBoundViolation,
} from './validate-ai-agent-authoring.js';

export {
  validateHookBodyWrites,
  extractHookBodyWrites,
  extractHookBodyWriteSet,
  HOOK_BODY_WRITE_PATTERNS,
  HOOK_BODY_WRITE_PATTERN_IDS,
  HOOK_BODY_WRITE_EXCLUSIONS,
  HOOK_BODY_WRITE_UNKNOWN_FIELD,
  HOOK_BODY_WRITE_UNPROVISIONED_ANCHOR,
  HOOK_BODY_SOURCE_UNPARSEABLE,
} from './validate-hook-body-writes.js';
export type {
  HookBodyWriteFinding,
  HookBodyWriteSeverity,
  HookBodyWritePattern,
  BodyWritePatternExclusion,
  ExtractedHookBodyWrite,
  ExtractedHookBodyWriteSet,
} from './validate-hook-body-writes.js';

// The same write-set check on action bodies — same schema, same sandbox, same
// silent no-op. Its ledger is a declared partition of HOOK_BODY_WRITE_PATTERNS
// (only the `ctx.api` family survives the context change), so the two rules
// share one extractor rather than growing two.
export {
  validateActionBodyWrites,
  ACTION_BODY_WRITE_PATTERNS,
  ACTION_BODY_WRITE_PATTERN_IDS,
  ACTION_RECORD_WRITE_PATTERNS,
  ACTION_RECORD_WRITE_PATTERN_IDS,
  ACTION_BODY_WRITE_EXCLUSIONS,
  ACTION_BODY_WRITE_UNKNOWN_FIELD,
  ACTION_BODY_WRITE_UNPROVISIONED_ANCHOR,
  ACTION_RECORD_WRITE_DISCARDED,
  ACTION_BODY_SOURCE_UNPARSEABLE,
} from './validate-action-body-writes.js';
export type {
  ActionBodyWriteFinding,
  ActionBodyWriteSeverity,
  ActionBodyWriteExclusion,
} from './validate-action-body-writes.js';

// An action body must compile in the wrapper the runtime runs it in, which the
// runtime builds from `actionBodyFunctionExpression` — the same function the
// rule compiles inside, so the two cannot disagree about the wrapper.
export {
  validateActionBodyCompiles,
  hostCompileFailure,
  judgeBodyCompile,
  ACTION_BODY_DOES_NOT_COMPILE,
} from './validate-action-body-compiles.js';
// [#35143] The Seeds and actions family's two new rule ids, exported so
// `os explain` can carry an entry for each (the explanation table holds an
// entry only for an id the barrel exports). The rules themselves run through
// the registry and are not exported.
export {
  ACTION_BODY_WRITE_CAPABILITY_UNDECLARED,
  ACTION_BODY_CAPABILITY_UNDECLARED,
  HOOK_BODY_CAPABILITY_UNDECLARED,
} from './validate-action-body-capabilities.js';
export { BODY_UPDATE_FIELDS_AS_OPTIONS } from './validate-body-update-options.js';
export { BODY_DELETE_OPTIONS_INVALID } from './validate-body-delete-options.js';
export { BODY_UNRUNNABLE_WRITE } from './validate-body-unrunnable-writes.js';
export { BODY_UNRUNNABLE_READ } from './validate-body-unrunnable-reads.js';
export {
  UPGRADE_SCRIPT_UNKNOWN_FIELD,
  UPGRADE_SCRIPT_UNLISTED_OBJECT,
  UPGRADE_SCRIPT_SOURCE_UNPARSEABLE,
} from './validate-upgrade-script-fields.js';
export { HOOK_ASYNC_RESULT_WRITE } from './validate-async-hook-result-writes.js';
export { HOOK_INSERT_RESULT_NOT_RECORD } from './validate-hook-insert-results.js';
export { HOOK_AFTER_FIND_RELATION_CAP } from './validate-after-find-relation-cap.js';
export { HELD_READ_NEEDS_DATABASE, HELD_READ_UNSUPPORTED } from './held-read-support.js';
// [#38690] The sandbox's gate census the capability rule judges by, exported so
// the CLI's hook-body extractor pins its inference against this table itself
// rather than a copy: the rule judges a lowered body, so every gate it reads
// must be one the build infers.
export { SANDBOX_CAPABILITY_GATES, type SandboxCapabilityGate } from './validate-action-body-capabilities.js';
export { SEED_RECORD_UNKNOWN_FIELD } from './validate-seed-record-keys.js';
export { SEED_RECORD_KEY_REPEATED } from './validate-seed-repeated-keys.js';
export { SEED_NEEDED_ROW_NAMES_SAMPLE } from './validate-seed-needed-links.js';
export { SEED_NEEDED_OBJECT_NOT_OWN, foreignNeededSeeds, type SeedNeededObjectFinding } from './validate-seed-needed-objects.js';
// [#35143] The Views, dashboards and app shell family's app-shell ids, all
// advisory, exported for `os explain` as the two above; the rules run through
// the registry and are not exported.
export {
  APP_NAVIGATION_EMPTY,
  OBJECT_UNREACHABLE_FROM_NAVIGATION,
  OBJECT_WITHOUT_VIEW,
} from './validate-app-shell-reach.js';
export type {
  ActionBodyCompileFinding,
  HostCompileFailure,
  BodyCompileShape,
  BodyCompileVerdict,
} from './validate-action-body-compiles.js';
export {
  ACTION_BODY_PARAMETERS,
  actionBodyFunctionExpression,
  HOOK_BODY_PARAMETERS,
  hookBodyFunctionExpression,
} from './action-body-wrapper.js';

// The same compile check over hook and job bodies, in their own `(ctx)`
// wrapper, which the runtime builds from `hookBodyFunctionExpression`.
export {
  validateHookAndJobBodyCompiles,
  HOOK_BODY_DOES_NOT_COMPILE,
  JOB_BODY_DOES_NOT_COMPILE,
} from './validate-hook-body-compiles.js';
export type { HookBodyCompileFinding } from './validate-hook-body-compiles.js';

// The script a flow's `script` step carries in `config.body` (#47329).
export {
  validateFlowScriptBodies,
  FLOW_SCRIPT_BODY_DOES_NOT_COMPILE,
  FLOW_SCRIPT_CAPABILITY_UNDECLARED,
} from './validate-flow-script-bodies.js';
export type { FlowScriptBodyFinding } from './validate-flow-script-bodies.js';

// The same write-set question on the third surface — a flow `update_record`
// node's structural `config.fields`. Shares the hook rule's field index and
// implicit-field set so all three agree on what is writable without being
// authored; gates (`error`) rather than advising, because a literal key against
// a literal object name is a certainty the parsed-JS rules cannot claim.
export {
  validateFlowNodeWrites,
  FLOW_NODE_WRITE_UNKNOWN_FIELD,
  FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR,
  FLOW_NODE_WRITE_UNKNOWN_OPTION,
  FLOW_NODE_WRITE_DATE_HELPER_TEXT,
  FLOW_WRITE_NODE_TYPES,
  FLOW_WRITE_NODE_TYPES_DEFERRED,
} from './validate-flow-node-writes.js';
export type {
  FlowNodeWriteFinding,
  FlowNodeWriteSeverity,
  FlowWriteNodeDeferral,
} from './validate-flow-node-writes.js';

// A flow `get_record` node's `sort`, against the fields of the object it reads:
// the engine refuses a sort by a name the object lacks, so the save refuses it
// before the step fails on it.
export {
  validateFlowReadSorts,
  FLOW_READ_SORT_FIELD_UNKNOWN,
  FLOW_READ_SORT_FIELD_UNSORTABLE,
  FLOW_READ_SORT_FIELD_UNPROVISIONED,
} from './validate-flow-read-sorts.js';
export type { FlowReadSortFinding, FlowReadSortSeverity } from './validate-flow-read-sorts.js';

// A record's id a `subflow` or `map` step hands to a flow that runs as the
// system, which names no object for it, or reads it at more places than are followed.
export { validateFlowCalledInputs, FLOW_CALLED_INPUT_OBJECT_MISSING, FLOW_CALLED_INPUT_NOT_FOLLOWED } from './validate-flow-called-inputs.js';
export type { FlowCalledInputFinding } from './validate-flow-called-inputs.js';

// An approval step that leaves it to its flow to tell the submitter the outcome
// (`outcomeNotice`), and no step behind that edge can tell anybody.
export { validateApprovalOutcomeNotice, FLOW_APPROVAL_OUTCOME_UNTOLD } from './validate-approval-outcome-notice.js';
export type { ApprovalOutcomeNoticeFinding } from './validate-approval-outcome-notice.js';

// A `notify` node's email-field recipient (`{ emailField }`) against the
// trigger object's declared fields: the field must exist and be `email`-typed.
export {
  validateNotifyEmailFieldRecipients,
  NOTIFY_EMAIL_FIELD_UNKNOWN,
  NOTIFY_EMAIL_FIELD_NOT_EMAIL,
  NOTIFY_EMAIL_FIELD_NO_TRIGGER_RECORD,
} from './validate-notify-email-field-recipients.js';
export type { NotifyEmailFieldRecipientFinding } from './validate-notify-email-field-recipients.js';

// One entry point for the reference-resolution rules above (#3583 §5 D5).
// Adding a rule to `REFERENCE_INTEGRITY_RULES` runs it on `validate`, `lint`
// and `compile` at once — the CLI call sites do not change.
export {
  validateReferenceIntegrity,
  REFERENCE_INTEGRITY_RULES,
} from './reference-integrity-suite.js';
export type {
  ReferenceIntegrityFinding,
  ReferenceIntegrityRule,
  ReferenceIntegritySeverity,
} from './reference-integrity-suite.js';

export { buildAccessMatrix, diffAccessMatrix } from './build-access-matrix.js';

// ─── Rules relocated from `@objectstack/cli` (#4463) ─────────────────
//
// These five lived in `packages/cli/src/{utils,lint}/` while the registry that
// runs them lived beside them. That was fine while the CLI was the only
// consumer; it stopped being fine the moment the runtime write path had to run
// the SAME table, because the kernel cannot depend on the CLI. They moved here
// — the package the rules always belonged in — so `authoring-rules.ts` can live
// here too and both surfaces read one array. The CLI now imports them from this
// barrel; no rule logic changed in the move.

export { lintFlowPatterns } from './lint-flow-patterns.js';
export type { FlowLintFinding } from './lint-flow-patterns.js';
export {
  FLOW_TIME_RELATIVE_ANTIPATTERN,
  FLOW_DATE_EQUALITY_FILTER,
  FLOW_PHANTOM_AGGREGATION,
  FLOW_DOUBLE_BRACE_INTERP,
  FLOW_BARE_DOLLAR_REF,
  FLOW_APPROVAL_REVISE_DEAD_END,
  FLOW_APPROVAL_REVISE_UNMARKED_BACKEDGE,
  FLOW_APPROVAL_REVISE_DISABLED,
  FLOW_APPROVAL_REVISE_TARGET_NOT_SERVICE_OWNED,
  FLOW_RUNAS_UNSCOPED,
  FLOW_ERROR_LABEL_NOT_FAULT,
  FLOW_BRANCH_LABEL_UNMATCHED,
  FLOW_DECISION_UNCONDITIONAL_BRANCH,
  FLOW_DEFAULT_EDGE_WITH_CONDITION,
  FLOW_MULTIPLE_DEFAULT_EDGES,
  FLOW_INERT_NODE_CONDITION,
  FLOW_NODE_UNREACHABLE,
  FLOW_START_NODE_MISSING,
  FLOW_AFTER_SAVE_INLINE_RETRY,
  FLOW_MULTI_WRITE_UNFILTERED,
  FLOW_MULTI_UPDATE_MOVES_STORED_INPUT,
  FLOW_LOOP_BODY_UNCONTAINED,
  FLOW_TRY_CATCH_WITHOUT_CATCH,
  FLOW_DECISION_MODE_INVALID,
  FLOW_DECISION_INCLUSIVE_OVERLAP,
  FLOW_APPROVAL_DECISION_UNROUTED,
  FLOW_HTTP_TIMEOUT_MISSING,
  FLOW_CREATE_UPDATE_PAIR,
} from './lint-flow-patterns.js';
// [ADR-0019 amendment R6 ▲7] The two `restorePriorValues` findings `lintFlowPatterns` reports.
export {
  FLOW_APPROVAL_RESTORE_CANNOT_ACT,
  FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES,
} from './lint-flow-approval-restore.js';
// A screen field whose option values its `type` refuses on resume, reported by `lintFlowPatterns`.
export { FLOW_SCREEN_OPTION_TYPE_MISMATCH } from './lint-flow-screen-options.js';

// A credential typed as a literal into a served flow position — the advisory,
// its rule id, and the ONE predicate it asks (the name lists live in that
// module and nowhere else; a consumer that needs the verdict calls it).
export { lintFlowCredentialLiterals, FLOW_CREDENTIAL_LITERAL } from './lint-flow-credential-literals.js';
export type { FlowCredentialLiteralFinding } from './lint-flow-credential-literals.js';
export { isCredentialShapedLiteral } from './credential-literal.js';
// The same predicate over a declarative connector's four header/env maps.
export { lintConnectorCredentialLiterals, CONNECTOR_CREDENTIAL_LITERAL } from './lint-connector-credential-literals.js';
export type { ConnectorCredentialLiteralFinding } from './lint-connector-credential-literals.js';
// A connector's credential reference, or an api flow's secret reference, that is
// the name of a platform setting.
export {
  validateConnectorCredentialNames,
  validateFlowSecretNames,
  connectorPlatformCredentialNameSites,
  flowPlatformSecretNameSites,
  CONNECTOR_CREDENTIAL_PLATFORM_NAME,
  FLOW_SECRET_PLATFORM_NAME,
  type PlatformCredentialNameFinding,
  type PlatformCredentialNameSite,
} from './validate-connector-credential-names.js';

export { lintLivenessProperties } from './lint-liveness-properties.js';
// #11624 — the ledger's warn set, as a decision procedure. `os lint` runs the
// rule above AND the CLI's i18n coverage walker in one pass, and the walker has
// to know which translation groups authoring is warned for or the two halves
// contradict each other on the same keys. Exported so it reads ONE verdict
// instead of re-deriving it from the same JSON.
export { authorWarnedProperties } from './lint-liveness-properties.js';
export type { LivenessLintFinding } from './lint-liveness-properties.js';
export {
  LIVENESS_DEAD_PROPERTY,
  LIVENESS_EXPERIMENTAL_PROPERTY,
  LIVENESS_PLANNED_PROPERTY,
  // #14057 — the fifth ledger verdict's own rule id. `live-elsewhere` is dead
  // HERE by measurement but genuinely enforced in a sibling repo, so it must
  // never share the `dead` id: the two ask the author for opposite actions.
  LIVENESS_LIVE_ELSEWHERE_PROPERTY,
  // #19276 — not a verdict: the rule reporting that a per-type ledger could not
  // be read at all, so every author warning for that type is switched off.
  // Published for the same reason as the four above — `f.rule` is what `--json`
  // consumers compare against — and load-bearing here, because this is the one
  // finding whose presence means the OTHER four cannot be trusted for that
  // type. ⛔ Not suppressible per finding, and the hint says so rather than
  // naming a key that does not exist: the CLI has no per-rule suppression, and
  // `suppressWarnings` is declared on the dashboard WIDGET only
  // (`spec/src/ui/dashboard.zod.ts`) while this finding's subject is a ledger
  // — the same shape `validate-chart-bindings.ts` states for its three
  // surfaces.
  LIVENESS_LEDGER_UNREADABLE,
} from './lint-liveness-properties.js';

export { validateRetiredPermissionResidue } from './validate-retired-permission-residue.js';
export type { RetiredPermissionResidueFinding } from './validate-retired-permission-residue.js';
export {
  // [#17425] The one value #12840's residue stage accepts in silence, named at
  // the authoring door. Published because `f.rule` is what `--json` consumers
  // and `suppressWarnings` compare against — a rule id no barrel re-exports is
  // unreachable (`rule-id-barrel-exports.test.ts`).
  PERMISSION_RETIRED_LIFECYCLE_RESIDUE,
} from './validate-retired-permission-residue.js';

// [#25189] A hole an email template's bodyHtml places where the mail renderer
// cannot encode it for that placement (ruling 6335348115 on #25082, F1 A2).
// The rule id is published for `--json` consumers (`rule-id-barrel-exports.test.ts`).
export {
  validateEmailTemplateHolePlacements,
  EMAIL_TEMPLATE_HOLE_PLACEMENT,
} from './validate-email-template-hole-placements.js';
export type { EmailTemplateHolePlacementFinding } from './validate-email-template-hole-placements.js';

// Every hole of an email template is within the mail hole grammar
// (`@objectstack/formula`'s `judgeMailHoleGrammar`). The rule id is published
// for `--json` consumers (`rule-id-barrel-exports.test.ts`).
export {
  validateEmailTemplateHoleGrammar,
  EMAIL_TEMPLATE_HOLE_GRAMMAR,
} from './validate-email-template-hole-grammar.js';
export type { EmailTemplateHoleGrammarFinding, EmailTemplateHoleGrammarOptions } from './validate-email-template-hole-grammar.js';

// Ruling record 6845318122 (letter B): a template default is literal text. An
// email template hole whose unquoted `default` argument reads like a variable
// path, and a `notify` node that sends a template without a variable it
// declares `required`, are advised at validation. The rule ids are published
// for `--json` consumers (`rule-id-barrel-exports.test.ts`).
export {
  validateEmailTemplateDefaultArguments,
  EMAIL_TEMPLATE_DEFAULT_READS_AS_PATH,
} from './validate-email-template-default-arguments.js';
export type { EmailTemplateDefaultArgumentFinding } from './validate-email-template-default-arguments.js';
export {
  validateNotifyTemplateVariables,
  NOTIFY_TEMPLATE_VARIABLE_MISSING,
} from './validate-notify-template-variables.js';
export type { NotifyTemplateVariableFinding } from './validate-notify-template-variables.js';

export { lintAutonumberFormats } from './lint-autonumber-formats.js';
export type { AutonumberLintFinding } from './lint-autonumber-formats.js';
export {
  AUTONUMBER_UNKNOWN_FIELD,
  AUTONUMBER_OPTIONAL_FIELD,
  AUTONUMBER_SELF_REFERENCE,
  AUTONUMBER_LITERAL_TOKEN,
} from './lint-autonumber-formats.js';

export { lintDuplicateFieldLabels, FIELD_LABEL_DUPLICATE } from './lint-duplicate-field-labels.js';
export type { DuplicateFieldLabelFinding } from './lint-duplicate-field-labels.js';

export { lintViewRefs } from './lint-view-refs.js';
export type { ViewRefFinding } from './lint-view-refs.js';
export {
  VIEW_KEY_COLLISION,
  VIEW_REF_FORM_TARGET_MISSING,
  VIEW_REF_FORM_TARGET_KIND,
  VIEW_REF_NAV_VIEW_MISSING,
} from './lint-view-refs.js';

export {
  lintUniqueDeclarations,
  lintUnscopedDeclaredIndexes,
  lintCompanyUniqueScope,
  lintLegacyOrganizationComposites,
  lintSummaryRollups,
  lintInlineEditBulk,
  lintDataModel,
  UNIQUE_DOUBLE_DECLARATION,
  UNIQUE_UNSCOPED_DECLARED_INDEX,
  UNIQUE_COMPANY_WITHOUT_COMPANY,
  UNIQUE_LEGACY_ORGANIZATION_COMPOSITE,
  // [#22161] Three `lintDataModel` ids that had no constant, published so a
  // `RULE_EXPLANATIONS` key can be held to one (`rule-explanations.test.ts`)
  // and a consumer can compare `f.rule` against a name, not a retyped slug.
  RELATIONSHIP_MASTER_DETAIL_REQUIRED,
  RELATIONSHIP_DELETE_BEHAVIOR,
  ROLLUP_NON_NUMERIC_AGGREGAND,
  FIELD_EMBEDDED_SUB_FIELDS,
  FIELD_MISSING_VALUE_DOMAIN,
  RELATIONSHIP_INLINE_EDIT_NEEDS_BULK,
  // A select option `color` the option badge renders neutral (the families and
  // the predicate are published so a renderer-side or AI-side check asks the
  // same question as the save door).
  FIELD_OPTION_COLOR_RENDERS_NEUTRAL,
  OPTION_COLOR_FAMILIES,
  isBadgePaintableOptionColor,
  lintOptionColors,
} from './data-model-rules.js';
export { ROLLUP_UNRETURNED_COLUMN, validateSummaryReadableColumns } from './validate-summary-readable-columns.js';
export type { SummaryReadJudge } from './validate-summary-readable-columns.js';
export type { LintIssue, LocatedLintIssue, OptionColorPicklist, Severity } from './data-model-rules.js';

// ─── The registry itself (#4409, relocated #4463) ────────────────────
//
// The single source of truth for WHICH rules run WHERE. `os validate`,
// `os build`, `os lint` and the runtime metadata publish gate all read this
// one array — see `authoring-rules.ts` for why any second list is a bug.

export {
  AUTHORING_RULES,
  AUTHORING_COMMANDS,
  AUTHORING_SURFACES,
  EXPRESSION_INVALID,
  authoringRulesFor,
  runAuthoringRules,
  splitBySeverity,
} from './authoring-rules.js';
export type {
  AuthoringCommand,
  AuthoringFinding,
  AuthoringRule,
  AuthoringRuleContext,
  AuthoringRuleInputTier,
  AuthoringRulePart,
  AuthoringRuleRun,
  AuthoringRuleTier,
  AuthoringSeverity,
  AuthoringSurface,
} from './authoring-rules.js';

// Which stack keys a rule reads, and whether it judges their entries or
// resolves against them: how `os lint --item` tells the rules that can judge
// one item alone. See `subject-reads.ts`.
export { EVERY_STACK_KEY, recordStackReads } from './subject-reads.js';
export type { RecordingStack } from './subject-reads.js';

// A finding's USER-FACING sentence in the request's language (ruling record
// 6819749037), rendered from the producers' own catalogs under the locale
// ladder (request locale, then the workspace default, then `en`) over the
// platform locale table. The door that holds the request puts it on the wire
// as `RuntimeAuthoringIssueSchema.userMessage`; also on
// `@objectstack/lint/runtime`. The rules' catalogs stay internal:
// `findingUserMessage` is their one caller-facing door. The ladder is exported
// beside it (`userTextLocaleOf`, `renderUserText`) for a producer outside this
// package that keeps its own catalog next to its own findings, such as the
// post-publish build probes in `@objectstack/metadata-protocol`
// (`RuntimeBuildIssueSchema.userMessage`), so every producer's sentences go
// through the one ladder and none writes a second.
export { findingUserMessage, renderUserText, userTextLocaleOf } from './finding-user-text.js';
export type { UserTextEntry, UserTextParams } from './finding-user-text.js';

// The runtime publish gate over that registry. Also published as the
// `@objectstack/lint/runtime` subpath — the entry the kernel boot path imports.
// That subpath narrows the EXPORT surface to these names, not the module
// graph: measured, it reaches 70 of this entry's 72 modules and 93.8% of its
// bundled bytes, and it does name the modules that reach the source parsers.
// `runtime.ts`'s header carries the measurement and what the narrowing buys.
export {
  buildRuntimeWriteSnapshots,
  fieldTargetsOutsideClosure,
  narrowObjectsToPackageClosure,
  resolvePackageClosure,
  runRuntimeAuthoringRules,
  runtimeAuthoringRulesFor,
  runtimeGatedTypes,
  stackKeyForType,
} from './runtime-gate.js';
export type {
  RuntimeGateResult,
  RuntimePackageScope,
  RuntimeStackContext,
} from './runtime-gate.js';

// The shared page-component traversal every `properties`-inspecting rule is
// built on (#3583). Exported because the CLI's i18n walker needs the same
// traversal to find `record:details` sections — and this walk is the one whose
// duplication has already produced a dead rule, so a second copy in another
// package is exactly what the module exists to prevent (#5405).
export { walkPageComponents, isSourceAuthoredPage } from './page-walk.js';
export type { WalkedComponent } from './page-walk.js';

// The canonical-expression-envelope audit for raw-literal `Page` exports
// (#11255 → #11480): a page authored as a typed object literal is never
// PARSED, so every `ExpressionInputSchema` position on it reaches the wire
// bare and the console silently routes it to its legacy evaluator. Built on
// `walkPageComponents` above and exported for the same reason that walk is:
// the detector's first home was package-local, which left every OTHER
// published package's pages unreachable, and copying it per package is the
// documented dead-rule failure mode. Each owning package runs a thin test
// over its own `Page` exports; the detector's own behaviour is tested once,
// in `page-envelope-audit.test.ts`. (`collectBare`, the single-door
// primitive, is deliberately NOT re-exported — consumers always want the
// three-door union.)
export {
  auditPageExpressionEnvelopes,
  renderBareExpressionFindings,
} from './page-envelope-audit.js';
export type {
  BareExpressionFinding,
  EnvelopeAuditDoor,
  PageEnvelopeAudit,
} from './page-envelope-audit.js';

// The translatable-key walk: every key a translation bundle can carry for a
// stack, each with the source text it translates. `os i18n extract` builds its
// skeletons from it, `os lint`'s coverage gate decides what it gates from it,
// and Studio's translation editor draws its table from it, in a browser — which
// is why it lives here and not in the CLI.
export { authorWarnedTranslationGroups, collectExpectedEntries, humanizeFieldPath } from './i18n-walk.js';
export type { ExpectedEntry, ExpectedEntryOptions } from './i18n-walk.js';

// An action open to AI that deletes without `ai.requiresConfirmation: true`.
export { validateActionDeleteConfirmation, ACTION_DELETE_UNCONFIRMED } from './validate-action-delete-confirmation.js';
export type { ActionDeleteConfirmationFinding } from './validate-action-delete-confirmation.js';

// A reference a delete clears, beside a validation rule that reads through a reference.
export { validateClearedReferenceRuleReads, CLEARED_REFERENCE_RULE_READS } from './validate-cleared-reference-rule-reads.js';
export type { ClearedReferenceRuleReadsFinding } from './validate-cleared-reference-rule-reads.js';

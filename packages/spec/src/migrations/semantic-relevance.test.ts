// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `SemanticMigration.relevantWhen` — the structured, stack-derived question
 * that is the ONE way a semantic entry leaves `os migrate meta`'s default list
 * (ADR-0087 D3, "never silence"; ⛔ never prose-matching `surface`).
 *
 * Four kinds of pin, kept apart:
 *
 * - ENUMERATION: exactly which entries carry a question, and which keys each
 *   names. Adding, widening or narrowing one is therefore a reviewed edit of
 *   the table below, never a side effect of an entry file.
 * - SHAPE: every question is a closed, structured member of
 *   `SemanticRelevance` naming real top-level stack keys.
 * - EVALUATION: the three-valued answer, and that only `absent` — a positive
 *   proof — names anything; whatever the evaluation cannot read is `unknown`.
 * - CHAIN: `applyMetaMigrations` reports every entry of every hop crossed in
 *   `todos`, whatever the stack holds, and `absentTodos` is a SUBSET of it —
 *   the same objects, in chain order — holding only proven-absent entries.
 */

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../conversions/registry.js';
import { STACK_DEFINITION_KEYS } from '../stack.zod.js';
import { applyMetaMigrations, semanticRelevanceVerdict, semanticTodoAbsent } from './chain.js';
import { MIGRATIONS_BY_MAJOR, MIGRATION_MAJORS, MIGRATION_SUPPORT_FLOOR } from './registry.js';
import type { MigrationTodo, SemanticRelevance } from './types.js';

/**
 * The entries that carry a question, `major:id` → the keys it names.
 *
 * Protocols 17 and 18 (the first batch): the entries whose surface lives ONLY
 * under the named top-level stack keys — no runtime request body, no code door
 * (a direct caller of an exported evaluator or compiler) — and whose
 * acceptance criteria send the author to no stored row and no runtime door.
 *
 * Protocol 19 on: every entry whose surface is authored metadata under
 * top-level stack keys, each key it can be written under named (a key too
 * many keeps a notice listed; a key missing would prove it absent wrongly). A
 * refusal or a change of meaning that a stored copy of the same metadata meets
 * too still counts: the printer says that the proof covers the stack it
 * loaded and not what a deployment stores. Every entry that carries no
 * question is on the reviewed STAYS_LISTED table of
 * `semantic-relevance-coverage-38929.test.ts`, with why.
 */
const EXPECTED_RELEVANCE: Readonly<Record<string, readonly string[]>> = {
  '17:dashboard-widget-compareto-offset': ['dashboards'],
  '17:declarative-apis-endpoints-live': ['apis'],
  '17:job-retry-policy-constraints-tightened': ['jobs'],
  '17:sharing-rule-recipient-reconcile': ['sharingRules'],
  '17:tool-requires-confirmation-retired': ['tools'],
  '18:agent-memory-store-retired-and-limits-required': ['agents'],
  '18:agent-structured-output-refused-members-retired': ['agents'],
  '18:analytics-cube-public-default-visible-enforced': ['analyticsCubes'],
  '18:analytics-cube-single-granularity-default-enforced': ['analyticsCubes'],
  '18:api-endpoint-cache-ttl-unit-in-key': ['apis'],
  '18:cbp-extension-merged-master-refused': ['objectExtensions'],
  '18:chart-config-aria-retired': ['dashboards', 'reports', 'pages'],
  '18:cube-join-sql-and-relationship-retired': ['analyticsCubes'],
  '18:cube-member-inner-name-retired': ['analyticsCubes'],
  '18:cube-member-sql-expression-retired': ['analyticsCubes'],
  '18:cube-metric-expression-types-retired': ['analyticsCubes'],
  '18:cube-metric-filters-retired': ['analyticsCubes'],
  '18:cube-refresh-key-retired': ['analyticsCubes'],
  '18:dashboard-header-modal-target-page-only': ['dashboards'],
  '18:dashboard-refresh-interval-unit-in-key': ['dashboards'],
  '18:dataset-dimension-virtual-field-refused': ['datasets', 'analyticsCubes'],
  '18:dataset-measure-aggregate-field-type-refused': ['datasets'],
  '18:dataset-measure-selecting-aggregate-field-type-refused': ['datasets'],
  '18:hook-timeout-unit-in-key': ['hooks'],
  '18:job-timeout-unit-in-key': ['jobs'],
  '18:mapping-lookup-params-retired': ['mappings'],
  '18:permission-restore-purge-bits-retired': ['permissions'],
  '19:action-body-regexp-literal-token-refused': ['actions', 'objects'],
  '19:action-locations-page-parts-retired': ['actions', 'objects', 'pages'],
  '19:action-param-lookup-filter-ref-unknown-refused': ['actions', 'objects'],
  '19:action-target-browser-time-zone-misspelling-refused': ['actions', 'objects', 'pages'],
  '19:address-part-read-refused': ['objects', 'objectExtensions', 'actions', 'hooks', 'sharingRules', 'flows'],
  '19:agent-access-permissions-retired': ['agents'],
  '19:agent-model-provider-retired': ['agents'],
  '19:app-automation-append-only-insert-refused': ['flows', 'hooks', 'actions', 'jobs', 'objects'],
  '19:app-context-selector-id-data-reserved': ['apps'],
  '19:app-context-selector-id-session-variable-reserved': ['apps'],
  '19:app-skill-text-over-cap-refused': ['skills'],
  '19:application-code-roll-up-update-not-stored': ['hooks', 'flows', 'actions', 'objects', 'jobs'],
  '19:approval-approver-organization-retired': ['flows'],
  '19:approval-restore-prior-values-default-on': ['flows'],
  '19:before-insert-hook-stamped-column-ordering-by-priority': ['hooks'],
  '19:body-delete-options-invalid-refused': ['hooks', 'actions', 'objects'],
  '19:body-memory-limit-covers-what-it-keeps': ['hooks', 'actions', 'objects', 'jobs'],
  '19:body-regexp-pattern-refused': ['actions', 'objects', 'hooks', 'jobs'],
  '19:body-table-currency-total-needs-sum-roll-up': ['objects', 'objectExtensions'],
  '19:body-unrunnable-reads-refused': ['hooks', 'actions', 'objects'],
  '19:body-unrunnable-writes-on-api-refused': ['hooks', 'actions', 'objects'],
  '19:body-unrunnable-writes-refused': ['hooks', 'actions', 'objects'],
  '19:body-update-each-write-refused': ['hooks', 'actions', 'objects', 'jobs'],
  '19:body-update-fields-as-options-refused': ['hooks', 'actions', 'objects'],
  '19:book-audience-two-gates-and-catch-all-claim-refused': ['books'],
  '19:book-include-question-mark-refused': ['books'],
  '19:book-public-reaches-own-docs-or-names': ['books'],
  '19:bracket-read-of-a-nullable-field-operand-refused': ['objects', 'objectExtensions', 'hooks', 'flows'],
  '19:cel-decimal-beside-text-refused':
    ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  '19:cel-equality-ahead-of-a-mismatch-refused':
    ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  '19:cel-list-equality-refused':
    ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  '19:compose-stacks-job-name-across-packages-refused': ['jobs'],
  '19:conditional-formula-without-answer-refused':
    ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  '19:connector-credential-platform-name-refused': ['connectors', 'flows'],
  '19:connector-credential-server-variable-not-listed': ['connectors'],
  '19:converted-value-follows-source-field-permission': ['objects', 'objectExtensions'],
  '19:cube-member-key-identifier-required': ['analyticsCubes'],
  '19:customer-agent-bounds-refused': ['agents'],
  '19:customer-agent-skill-unresolved-refused': ['agents'],
  '19:dashboard-compare-date-key-undeclared-refused': ['dashboards'],
  '19:dashboard-global-filter-default-placeholder-refused': ['dashboards'],
  '19:dataset-filter-on-formula-field-refused': ['datasets', 'dashboards', 'reports'],
  '19:dataset-record-mode-measure-ungrouped-refused': ['datasets'],
  '19:dataset-translation-description-length-judged': ['translations'],
  '19:dataset-translation-label-synonym-judged': ['translations'],
  '19:datetime-arithmetic-without-overload-refused':
    ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  '19:day-offset-field-refused':
    ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'permissions', 'flows'],
  '19:default-permission-set-holds-no-recycle-bin-management': ['permissions', 'permissionExtensions'],
  '19:defaulted-read-of-a-nullable-field-operand-refused': ['objects', 'objectExtensions', 'hooks', 'flows'],
  '19:display-condition-never-evaluates-refused': ['apps', 'forms', 'pages'],
  '19:display-rule-option-label-refused': ['objects', 'objectExtensions'],
  '19:doc-audience-decided-by-governing-books': ['books'],
  '19:external-id-required-held-on-create': ['objects', 'objectExtensions'],
  '19:external-member-record-without-owner-needs-row-rule': ['objects', 'permissions'],
  '19:field-group-shadowed-six-highlights': ['objects', 'objectExtensions'],
  '19:field-inline-edit-boolean-retired': ['objects', 'objectExtensions'],
  '19:field-inline-grid-keys-to-placing-group-retired': ['objects', 'objectExtensions'],
  '19:field-option-value-repeated-refused': ['objects', 'objectExtensions'],
  '19:field-precision-zero-refused': ['objects', 'objectExtensions'],
  '19:field-related-list-columns-retired': ['objects', 'objectExtensions'],
  '19:field-related-list-placement-retired': ['objects', 'objectExtensions'],
  '19:field-rule-option-label-refused': ['objects', 'objectExtensions'],
  '19:field-title-keys-to-parent-retired': ['objects', 'objectExtensions', 'translations'],
  '19:flow-cel-days-in-the-organization-zone': ['flows'],
  '19:flow-concurrent-branch-durable-pause-refused': ['flows'],
  '19:flow-condition-bare-ordering-before-record-date-arithmetic-refused': ['flows'],
  '19:flow-condition-date-number-ordering-refused': ['flows'],
  '19:flow-condition-mixed-or-index-spelling-date-text-refused': ['flows'],
  '19:flow-condition-record-date-arithmetic-refused': ['flows'],
  '19:flow-dotted-write-read-by-run-expressions-only': ['flows'],
  '19:flow-error-strategy-continue-retired': ['flows'],
  '19:flow-hook-condition-stamped-column-null-guard-at-build': ['hooks', 'flows'],
  '19:flow-sequential-branch-durable-pause-refused': ['flows'],
  '19:flow-value-envelope-macro-date-read-date-text-fault-refused': ['flows'],
  '19:flow-variable-name-unreadable-refused': ['flows'],
  '19:form-page-predicates-option-label-refused': ['forms', 'pages'],
  '19:form-required-hidden-by-identity-visible-when': ['forms'],
  '19:form-required-in-gated-section': ['forms'],
  '19:formula-computed-date-subtraction-refused': ['objects', 'objectExtensions'],
  '19:grid-column-cell-rule-unknown-field-refused': ['objects', 'objectExtensions', 'pages'],
  '19:grid-column-condition-root-refused': ['objects', 'objectExtensions', 'pages'],
  '19:home-amount-extension-result-not-added-refused': ['objectExtensions'],
  '19:hook-action-body-system-identity-assignment-update-by-id-refused': ['hooks', 'actions', 'objects'],
  '19:hook-action-text-key-optional-call-refused': ['hooks'],
  '19:hook-and-action-bodies-calling-an-ungranted-gate-refused': ['hooks', 'actions', 'objects'],
  '19:hook-condition-reference-traversal-refused': ['hooks'],
  '19:hook-condition-unbound-root-and-insert-previous-refused': ['hooks'],
  '19:hook-job-body-does-not-compile-refused': ['hooks', 'jobs'],
  '19:hook-read-event-condition-optional-request-member-unguarded-refused': ['hooks'],
  '19:hook-read-event-condition-record-read-refused': ['hooks'],
  '19:incremental-source-delete-policy-stated': ['mappings'],
  '19:injected-column-field-type-judged': ['objects', 'objectExtensions', 'flows', 'hooks', 'actions'],
  '19:injected-lookup-hop-judged': ['objects', 'objectExtensions'],
  '19:inline-grid-total-only-where-declared': ['objects', 'objectExtensions', 'pages'],
  '19:insert-previous-read-the-null-guard-leaves-refused': ['hooks', 'objects', 'objectExtensions'],
  '19:internal-record-forms-not-loaded': ['views', 'viewItems', 'forms'],
  '19:job-system-identity-assignment-and-ledger-write-refused': ['jobs'],
  '19:knowledge-service-held-without-embedder-or-store': ['knowledgeSources', 'requires'],
  '19:knowledge-source-publish-refuses-missing-references-and-gated-objects': ['knowledgeSources'],
  '19:knowledge-source-where-field-unknown-refused': ['knowledgeSources'],
  '19:line-position-field-is-a-number': ['objects', 'objectExtensions'],
  '19:list-view-export-on-by-default': ['views', 'viewItems', 'objects', 'pages'],
  '19:lookup-depends-on-param-computed-field-refused': ['objects', 'objectExtensions'],
  '19:lookup-depends-on-param-computed-field-refused-on-tree': ['objects', 'objectExtensions'],
  '19:lookup-filter-empty-field-refused': ['objects', 'objectExtensions', 'actions', 'pages'],
  '19:lookup-filter-record-path-structured-refused': ['objects', 'objectExtensions'],
  '19:lowered-hook-and-action-bodies-capabilities-judged': ['hooks', 'actions', 'objects'],
  '19:mapping-source-field-gone-refuses-pull': ['mappings'],
  '19:mapping-upsert-key-unmatchable-refused': ['mappings'],
  '19:master-detail-related-list-tab-by-default': ['objects', 'objectExtensions'],
  '19:master-detail-total-field-requires-amount-field': ['pages', 'objects'],
  '19:menu-entry-view-on-another-packages-object-judged': ['apps'],
  '19:navigation-mode-record-open-deprecated': ['views', 'viewItems', 'objects'],
  '19:null-test-on-an-optional-read-no-guard-refused': ['objects', 'objectExtensions', 'hooks', 'flows'],
  '19:object-display-positions-option-label-refused': ['objects', 'objectExtensions'],
  '19:object-extension-field-rules-judged': ['objectExtensions'],
  '19:object-extension-patched-label-clash-judged': ['objectExtensions'],
  '19:object-extension-place-and-cross-package-lists': ['objects', 'objectExtensions'],
  '19:object-extension-placing-group-judged-at-save': ['objectExtensions'],
  '19:object-extension-placing-group-not-body-refused': ['objectExtensions'],
  '19:object-extension-rule-stops-sign-up-refused': ['objectExtensions'],
  '19:object-extension-stops-sign-up-refused': ['objectExtensions'],
  '19:object-grid-single-click-edit-retired': ['pages'],
  '19:object-ownership-business-unit-retired': ['objects'],
  '19:option-label-four-more-positions-refused': ['objects', 'pages'],
  '19:optional-value-as-function-argument-refused':
    ['objects', 'objectExtensions', 'actions', 'apps', 'forms', 'pages', 'hooks', 'assignmentRules', 'flows', 'data'],
  '19:owning-company-filled-at-first-owner': ['objects'],
  '19:package-run-resolves-the-whole-artifact':
    ['apps', 'actions', 'objects', 'data', 'knowledgeSources', 'agents', 'mappings'],
  '19:package-scheduled-work-runs-by-default': ['jobs', 'flows'],
  '19:package-skill-tool-wildcard-refused': ['skills'],
  '19:page-block-object-unresolved-refused': ['pages'],
  '19:page-block-sort-judged-by-data-object': ['pages'],
  '19:page-component-events-retired': ['pages'],
  '19:page-grid-tab-and-search-field-unknown-refused': ['pages'],
  '19:page-tab-condition-never-evaluates-refused': ['pages'],
  '19:page-tree-tab-and-edit-form-link-unknown-refused': ['pages'],
  '19:placing-group-entry-and-total-columns-plain-child-field': ['objects', 'objectExtensions'],
  '19:platform-column-label-duplicate-in-platform-languages': ['objects', 'objectExtensions'],
  '19:private-object-unit-owned-refused': ['objects'],
  '19:private-object-without-owner-refused': ['objects'],
  '19:public-form-section-group-refused': ['forms'],
  '19:publish-refuses-data-model-fields-that-save-and-do-not-work': ['objects', 'objectExtensions'],
  '19:publish-refuses-flows-that-save-and-do-not-run': ['flows'],
  '19:publish-refuses-kanban-gallery-grouping-by-a-dotted-path': ['views', 'viewItems', 'objects'],
  '19:publish-refuses-list-view-grouping-by-a-dotted-path': ['views', 'viewItems', 'objects'],
  '19:publish-refuses-list-view-grouping-the-engine-does-not-group-by': ['views', 'viewItems', 'objects'],
  '19:publish-refuses-metadata-the-runtime-ignores': ['flows', 'objects', 'objectExtensions', 'actions'],
  '19:publish-refuses-seeds-and-actions-that-save-and-do-not-work': ['data', 'flows', 'actions', 'objects'],
  '19:publish-refuses-views-and-dashboards-that-save-and-do-not-work':
    ['views', 'viewItems', 'objects', 'dashboards', 'apps'],
  '19:pull-job-organization-required-under-walled-posture': ['jobs'],
  '19:pull-writes-its-jobs-organization-only': ['mappings'],
  '19:react-chart-dataset-binding-unknown-refused': ['pages'],
  '19:react-chart-record-mode-total-ungrouped-refused': ['pages'],
  '19:record-site-date-number-ordering-refused':
    ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  '19:refusal-reasons-list-literal-judged': ['hooks', 'actions', 'objects'],
  '19:refusal-translation-template-judged': ['translations'],
  '19:related-lists-declared-is-tab-list': ['objects', 'objectExtensions'],
  '19:revise-window-way-back-label-refused': ['flows'],
  '19:roll-up-over-unreturned-column-refused': ['objects', 'objectExtensions'],
  '19:row-rule-judged-on-the-drafted-object': ['permissions', 'objects'],
  '19:row-table-row-action-copy-templates-refused': ['pages'],
  '19:screen-field-type-closed': ['flows'],
  '19:seal-default-chain-column-refused': ['objects'],
  '19:seed-address-country-code-refused': ['data'],
  '19:seed-color-and-vector-length-refused': ['data'],
  '19:seed-key-blank-record-refused': ['data'],
  '19:seed-key-repeated-record-refused': ['data'],
  '19:seed-mode-insert-replace-retired': ['data'],
  '19:seed-record-refused-before-load': ['data'],
  '19:seed-summary-value-not-stored': ['data'],
  '19:settled-when-unbound-root-and-parent-form-label-refused': ['objects', 'objectExtensions', 'pages'],
  '19:sharing-rule-condition-injected-column-type-judged': ['sharingRules'],
  '19:sort-by-a-dotted-path-refused': ['views', 'viewItems', 'objects', 'pages'],
  '19:sourced-mapping-judged-at-the-door': ['mappings'],
  '19:stack-residual-extension-registered-and-jobs-judged': ['jobs', 'objectExtensions'],
  '19:stored-expression-reads-a-left-out-field-as-null': ['objects', 'objectExtensions'],
  '19:system-work-names-the-organization-day':
    ['objects', 'objectExtensions', 'picklists', 'picklistExtensions', 'hooks', 'assignmentRules', 'jobs', 'flows', 'actions', 'data'],
  '19:time-relative-window-counts-from-the-organization-day': ['flows'],
  '19:timestamp-call-number-field-ordering-refused':
    ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  '19:tool-record-binding-input-key-checked': ['tools'],
  '19:tool-record-binding-judged-at-publish': ['tools'],
  '19:tool-record-binding-param-consumed-not-a-source': ['tools'],
  '19:tool-record-binding-required': ['tools'],
  '19:tool-record-binding-target-checked': ['tools'],
  '19:tool-record-object-less-action-record-key-refused': ['tools'],
  '19:transfer-cascade-never-offered-refused': ['objects', 'objectExtensions'],
  '19:transfer-cascade-publish-door-refused': ['objects', 'objectExtensions'],
  '19:translation-form-tails-move-to-forms': ['translations'],
  '19:translation-related-list-key-under-arrangement-refused': ['translations'],
  '19:ui-action-type-ask-ai-retired': ['actions', 'objects', 'pages', 'dashboards'],
  '19:ui-dashboard-date-filter-field-not-date-refused': ['dashboards'],
  '19:ui-dashboard-number-filter-field-not-numeric-refused': ['dashboards'],
  '19:ui-dashboard-text-filter-field-holds-no-text-refused': ['dashboards'],
  '19:ui-dashboard-widget-duplicate-id-refused': ['dashboards'],
  '19:ui-form-sharing-password-domains-retired': ['views', 'viewItems', 'forms'],
  '19:ui-form-view-modal-size-retired': ['views', 'viewItems', 'forms'],
  '19:ui-form-view-subforms-retired': ['views', 'viewItems', 'forms'],
  '19:undeclared-code-after-regular-expression-refused': ['hooks', 'actions', 'objects'],
  '19:validation-condition-option-label-refused': ['objects', 'objectExtensions'],
  '19:validation-rule-message-template-holes': ['objects', 'objectExtensions', 'translations'],
  '19:validation-rule-nullable-reference-hop-refused': ['objects', 'objectExtensions'],
  '19:validation-rule-nullable-related-field-operand-refused': ['objects', 'objectExtensions'],
  '19:validation-rule-required-when-injected-column-null-guard': ['objects', 'objectExtensions'],
  '19:view-bulk-actions-declared-on-the-action': ['views', 'objects', 'pages'],
  '19:view-conditional-formatting-option-label-refused': ['views', 'pages'],
  '19:view-container-bound-by-its-list-views': ['views'],
  '19:webhook-without-an-object-sends-app-records-only': ['webhooks'],
};

/** The keys the evaluation reads as carriers of other definitions, never as a family. */
const CARRIER_KEYS = ['manifest', 'packages', 'plugins', 'devPlugins', 'tiers'];

/** Every registered entry, with the major whose step carries it. */
const ENTRIES = MIGRATION_MAJORS.flatMap((major) =>
  MIGRATIONS_BY_MAJOR[major]!.semantic.map((entry) => ({ major, entry })),
);

const cubes = (keys: readonly string[]): SemanticRelevance =>
  ({ kind: 'stack-declares', keys }) as unknown as SemanticRelevance;

describe('which entries carry a relevance question (ENUMERATION)', () => {
  it('is exactly the reviewed table — no entry gains, loses or changes one silently', () => {
    const actual: Record<string, readonly string[]> = {};
    for (const { major, entry } of ENTRIES) {
      if (entry.relevantWhen) actual[`${major}:${entry.id}`] = entry.relevantWhen.keys;
    }
    expect(actual).toEqual(EXPECTED_RELEVANCE);
  });

  it('the table names only registered entries (anti-vacuity for the comparison above)', () => {
    const registered = new Set(ENTRIES.map(({ major, entry }) => `${major}:${entry.id}`));
    expect(Object.keys(EXPECTED_RELEVANCE).filter((k) => !registered.has(k))).toEqual([]);
    expect(Object.keys(EXPECTED_RELEVANCE).length).toBeGreaterThan(0);
  });
});

describe('every relevance question is a closed, structured question over top-level stack keys (SHAPE)', () => {
  const declared = new Set<string>(STACK_DEFINITION_KEYS);
  const questions = ENTRIES.filter(({ entry }) => entry.relevantWhen);

  it('names one or more distinct keys the stack definition declares, and no carrier key', () => {
    expect(declared.size).toBeGreaterThan(CARRIER_KEYS.length);
    for (const { major, entry } of questions) {
      const q = entry.relevantWhen!;
      const label = `protocol ${major}: ${entry.id}`;
      expect(q.kind, label).toBe('stack-declares');
      expect(q.keys.length, label).toBeGreaterThan(0);
      expect(new Set(q.keys).size, `${label}: duplicate key`).toBe(q.keys.length);
      for (const key of q.keys) {
        expect(declared.has(key), `${label}: \`${key}\` is not a stack key`).toBe(true);
        expect(CARRIER_KEYS.includes(key), `${label}: \`${key}\` is a carrier, not a family`).toBe(false);
      }
    }
  });

  it('carries no free text — the question is its two structured fields and nothing else', () => {
    for (const { entry } of questions) {
      expect(Object.keys(entry.relevantWhen!).sort()).toEqual(['keys', 'kind']);
    }
  });

  it('an entry that judges a conversion is listed on that conversion\'s own fixture', () => {
    // The applied edit is a proof the surface is there; the question must not
    // contradict it on the fixture the conversion is tested with.
    let checked = 0;
    for (const { major, entry } of questions) {
      for (const id of entry.conversionIds ?? []) {
        const conversion = ALL_CONVERSIONS.find((c) => c.id === id)!;
        const result = applyMetaMigrations(
          structuredClone(conversion.fixture.before) as Record<string, unknown>,
          MIGRATION_SUPPORT_FLOOR,
          major,
        );
        expect(result.todos.some((t) => t.id === entry.id), `${entry.id} reported on ${id}'s fixture`).toBe(true);
        expect(result.absentTodos.some((t) => t.id === entry.id), `${entry.id} not named absent on ${id}'s fixture`)
          .toBe(false);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('the answer is three-valued, and only a positive proof is `absent` (EVALUATION)', () => {
  const q = cubes(['analyticsCubes']);

  it('a key that is missing, or an empty array or map, is absent', () => {
    expect(semanticRelevanceVerdict(q, [{}])).toBe('absent');
    expect(semanticRelevanceVerdict(q, [{ objects: [{ name: 'a' }] }])).toBe('absent');
    expect(semanticRelevanceVerdict(q, [{ analyticsCubes: [] }])).toBe('absent');
    expect(semanticRelevanceVerdict(q, [{ analyticsCubes: {} }])).toBe('absent');
  });

  it('a non-empty array or map — the authored map form included — is present', () => {
    expect(semanticRelevanceVerdict(q, [{ analyticsCubes: [{ name: 'c' }] }])).toBe('present');
    expect(semanticRelevanceVerdict(q, [{ analyticsCubes: { c: { sql: 't' } } }])).toBe('present');
  });

  it('any one of several keys being present is present', () => {
    const two = cubes(['permissions', 'sharingRules']);
    expect(semanticRelevanceVerdict(two, [{ sharingRules: [{ name: 'r' }] }])).toBe('present');
    expect(semanticRelevanceVerdict(two, [{ permissions: [], sharingRules: [] }])).toBe('absent');
  });

  it('a value the question cannot read is unknown, never absent', () => {
    expect(semanticRelevanceVerdict(q, [{ analyticsCubes: () => [] }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ analyticsCubes: null }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ analyticsCubes: 'cubes' }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ analyticsCubes: Promise.resolve([]) }])).toBe('unknown');
    const throwing = Object.defineProperty({}, 'analyticsCubes', {
      enumerable: true,
      get() {
        throw new Error('computed key');
      },
    });
    expect(semanticRelevanceVerdict(q, [throwing])).toBe('unknown');
  });

  it('a stack that is not a plain object, or no stack at all, is unknown', () => {
    class Bundle {}
    expect(semanticRelevanceVerdict(q, [new Bundle()])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [undefined])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [[]])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [])).toBe('unknown');
  });

  it('a listed plugin makes every key unknown, since it can register metadata the stack does not show', () => {
    class SomePlugin {}
    expect(semanticRelevanceVerdict(q, [{ plugins: [new SomePlugin()] }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ plugins: ['@acme/crm'] }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ devPlugins: ['@acme/dev'] }])).toBe('unknown');
    // …but a key the stack visibly declares is still present.
    expect(semanticRelevanceVerdict(q, [{ plugins: [new SomePlugin()], analyticsCubes: [{}] }])).toBe('present');
    // An empty plugin list proves nothing is contributed.
    expect(semanticRelevanceVerdict(q, [{ plugins: [], devPlugins: [] }])).toBe('absent');
  });

  it('a declared `tiers` preset makes every key unknown too, since a tier loads platform plugins', () => {
    expect(semanticRelevanceVerdict(q, [{ tiers: ['ai'] }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ tiers: ['core', 'ui'], objects: [{ name: 'a' }] }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ tiers: () => ['ai'] }])).toBe('unknown');
    // …a key the stack visibly declares is still present, and an empty list loads nothing.
    expect(semanticRelevanceVerdict(q, [{ tiers: ['ai'], analyticsCubes: [{}] }])).toBe('present');
    expect(semanticRelevanceVerdict(q, [{ tiers: [] }])).toBe('absent');
  });

  it('an assembled package body counts like the top level, and an unreadable one is unknown', () => {
    const body = (manifest: unknown) => ({ packages: [{ manifest: { id: 'p', objects: [{}] } }, { manifest }] });
    expect(semanticRelevanceVerdict(q, [body({ id: 'q', analyticsCubes: [{ name: 'c' }] })])).toBe('present');
    expect(semanticRelevanceVerdict(q, [body({ id: 'q' })])).toBe('absent');
    expect(semanticRelevanceVerdict(q, [{ packages: [{ manifest: 'com.example.q' }] }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ packages: ['com.example.q'] }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{ packages: { q: {} } }])).toBe('unknown');
  });

  it('over several checkpoints: present anywhere is present, and absent needs every one', () => {
    const withCubes = { analyticsCubes: [{ name: 'c' }] };
    expect(semanticRelevanceVerdict(q, [withCubes, {}])).toBe('present');
    expect(semanticRelevanceVerdict(q, [{}, withCubes])).toBe('present');
    expect(semanticRelevanceVerdict(q, [{}, { analyticsCubes: () => [] }])).toBe('unknown');
    expect(semanticRelevanceVerdict(q, [{}, {}])).toBe('absent');
  });

  it('an entry that judges an applied conversion stays listed whatever its question answers', () => {
    const todo: MigrationTodo = {
      id: 'synthetic-judge',
      surface: 'analyticsCubes[].x',
      replacement: 'y',
      reason: 'r',
      acceptanceCriteria: 'a',
      conversionIds: ['some-conversion'],
      relevantWhen: cubes(['analyticsCubes']),
      toMajor: 18,
    };
    expect(semanticTodoAbsent(todo, [{}], new Set())).toBe(true);
    expect(semanticTodoAbsent(todo, [{}], new Set(['some-conversion']))).toBe(false);
    expect(semanticTodoAbsent({ ...todo, relevantWhen: undefined }, [{}], new Set())).toBe(false);
  });
});

describe('todos reports every entry; absentTodos names the proven-absent subset (CHAIN)', () => {
  const TO = Math.max(...MIGRATION_MAJORS);
  /** A stack that declares objects only — none of the first batch's keys (one protocol-19 entry asks about `objects`). */
  const OBJECTS_ONLY = {
    manifest: { id: 'com.example.relevance', name: 'relevance', version: '1.0.0', type: 'app' },
    objects: [{ name: 'rel_thing', label: 'Thing', fields: { title: { type: 'text', label: 'Title' } } }],
  };

  function crossed(from: number, to: number): string[] {
    return MIGRATION_MAJORS.filter((m) => m > from && m <= to).flatMap((m) =>
      MIGRATIONS_BY_MAJOR[m]!.semantic.map((s) => `${m}:${s.id}`),
    );
  }
  const ids = (todos: readonly MigrationTodo[]) => todos.map((t) => `${t.toMajor}:${t.id}`);

  it('todos holds every crossed entry, in chain order, whatever the stack holds', () => {
    for (const stack of [structuredClone(OBJECTS_ONLY), {}]) {
      const result = applyMetaMigrations(stack, MIGRATION_SUPPORT_FLOOR, TO);
      expect(ids(result.todos)).toEqual(crossed(MIGRATION_SUPPORT_FLOOR, TO));
      expect(result.hops.flatMap((h) => ids(h.todos))).toEqual(ids(result.todos));
    }
  });

  it('on a stack declaring none of the batch\'s keys, absentTodos names exactly the questioned entries', () => {
    const result = applyMetaMigrations(structuredClone(OBJECTS_ONLY), MIGRATION_SUPPORT_FLOOR, TO);
    // An entry that asks about `objects` (an object carries its own actions,
    // objectstack#36495) is relevant to this stack, so it is not absent.
    const expectedAbsent = crossed(MIGRATION_SUPPORT_FLOOR, TO).filter(
      (k) => k in EXPECTED_RELEVANCE && !EXPECTED_RELEVANCE[k]!.includes('objects'),
    );
    expect(expectedAbsent.length).toBeGreaterThan(0);
    expect(ids(result.absentTodos)).toEqual(expectedAbsent);
    expect(result.hops.flatMap((h) => ids(h.absentTodos))).toEqual(ids(result.absentTodos));
  });

  it('absentTodos is a subset of todos — the same objects, in chain order — at chain and hop level', () => {
    const result = applyMetaMigrations(structuredClone(OBJECTS_ONLY), MIGRATION_SUPPORT_FLOOR, TO);
    expect(result.absentTodos.length).toBeGreaterThan(0);
    for (const t of result.absentTodos) expect(result.todos.includes(t), `${t.id} is the todos object`).toBe(true);
    const position = new Map(result.todos.map((t, i) => [t, i]));
    const at = result.absentTodos.map((t) => position.get(t)!);
    expect(at).toEqual(at.slice().sort((a, b) => a - b));
    for (const h of result.hops) {
      for (const t of h.absentTodos) expect(h.todos.includes(t), `hop ${h.toMajor}: ${t.id}`).toBe(true);
      expect(h.todos).toHaveLength(MIGRATIONS_BY_MAJOR[h.toMajor]!.semantic.length);
    }
  });

  it('a stack that declares the key names none of its entries absent', () => {
    const stack = { ...structuredClone(OBJECTS_ONLY), analyticsCubes: [{ name: 'rel_cube', title: 'Cube', sql: 'rel_thing' }] };
    const result = applyMetaMigrations(stack, MIGRATION_SUPPORT_FLOOR, TO);
    const cubeEntries = Object.entries(EXPECTED_RELEVANCE)
      .filter(([, keys]) => keys.includes('analyticsCubes'))
      .map(([k]) => k);
    expect(cubeEntries.length).toBeGreaterThan(0);
    for (const k of cubeEntries) expect(ids(result.todos), k).toContain(k);
    expect(ids(result.absentTodos).filter((k) => cubeEntries.includes(k))).toEqual([]);
  });

  it('a stack listing a plugin, or declaring a tier preset, proves nothing absent', () => {
    class LocalPlugin {}
    for (const extra of [{ plugins: [new LocalPlugin()] }, { tiers: ['core'] }]) {
      const result = applyMetaMigrations({ ...structuredClone(OBJECTS_ONLY), ...extra }, MIGRATION_SUPPORT_FLOOR, TO);
      expect(result.absentTodos).toEqual([]);
      expect(ids(result.todos)).toEqual(crossed(MIGRATION_SUPPORT_FLOOR, TO));
    }
  });

  it('an entry with no question is never named absent, even on an empty stack', () => {
    const result = applyMetaMigrations({}, MIGRATION_SUPPORT_FLOOR, TO);
    const unquestioned = crossed(MIGRATION_SUPPORT_FLOOR, TO).filter((k) => !(k in EXPECTED_RELEVANCE));
    expect(unquestioned.length).toBeGreaterThan(0);
    expect(ids(result.absentTodos).filter((k) => unquestioned.includes(k))).toEqual([]);
    expect(result.absentTodos.every((t) => t.relevantWhen)).toBe(true);
  });
});

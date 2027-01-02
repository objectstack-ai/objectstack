// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Relevance COVERAGE of the migration chain, from protocol 19 on, and why a
 * question stays open.
 *
 * `os migrate meta --from 18` hands a two-object app every protocol-19 manual
 * notice unless an entry carries a structured `relevantWhen` question the
 * stack can answer `absent` (ADR-0087 D3, "never silence": the one exit, and
 * never a match against the prose of `surface`). So every entry from
 * protocol 19 on is in exactly one of two places:
 *
 * - it carries `relevantWhen` (enumerated, keys and all, by the reviewed
 *   table of `semantic-relevance.test.ts`); or
 * - it is on {@link STAYS_LISTED} below, which says why no question over the
 *   stack can judge it: its surface is host code, or a deployment's own state
 *   and doors, or something every stack carries.
 *
 * An entry in neither place is NAMED: its id is printed on a warning line in
 * every run's output (and carried by a `todo` with what to do), and it fails
 * nothing. That is how an entry that lands later is judged and not
 * broken: the coverage enumerates the registry, never a list or a count of
 * today's entries, so a new entry file shows up in every run's output on the
 * day it lands, and a red would instead stop a pull that never touched this
 * file. What does fail is what the reviewed tables state: an entry on
 * STAYS_LISTED that carries a question, a row naming no registered entry, a
 * row with no class or reason; and the enumeration of
 * `semantic-relevance.test.ts` fails when an entry gains, loses or changes a
 * question.
 *
 * SITES pins the keys by behaviour: for every place a protocol-19 surface can
 * be authored (an action an object carries inline, a field an extension adds,
 * a seed under the stack's own `manifest.data`, …), a stack carrying only that
 * site must not prove the entries written there absent. The table is written
 * from where the schemas embed each shape, not from the entries' key lists, so
 * a key left out of an entry and out of its enumeration row still goes red.
 *
 * The second half pins why a question stays open (`MigrationChainResult.unanswered`):
 * a stack listing a plugin answers `unknown`, and the result names the
 * entries and what could not be read, so the printer can say why they are
 * still listed. And it pins the acceptance shapes: the blank template's stack
 * (no `plugins:`) proves `agents` and `knowledgeSources` absent; the 18.6.0
 * template's stack (three connector plugins) cannot, and says so.
 */

import { describe, expect, it, vi } from 'vitest';

import { normalizeStackInput } from '../shared/metadata-collection.zod.js';
import { applyMetaMigrations, semanticRelevanceVerdict } from './chain.js';
import { MIGRATIONS_BY_MAJOR, MIGRATION_MAJORS } from './registry.js';
import type { MigrationChainResult, SemanticRelevance } from './types.js';

/** The first major whose every entry this coverage judges. */
const COVERAGE_FROM_MAJOR = 19;

/**
 * Why an entry carries no question:
 *
 * - `code` — the surface is host code (an import, an exported helper or
 *   schema, a service interface, a React prop, or a source registered through
 *   one), which no stack key carries;
 * - `deployment` — the surface is a deployment's own state or doors (rows it
 *   stores, the packages it installs and which of them hold a name, a save, a
 *   read or a grant at run time), or the entry's check is run against the
 *   rows a deployment stores — none of which the stack shows;
 * - `every-stack` — the surface is something every stack carries, so no
 *   stack can prove it absent.
 */
type StaysListedClass = 'code' | 'deployment' | 'every-stack';

/** `major:id` → why the entry is listed whatever the stack holds. */
const STAYS_LISTED: Readonly<Record<string, { readonly class: StaysListedClass; readonly why: string }>> = {
  '19:ai-build-progress-frame-retired': { class: 'code', why: 'host code importing six exported names' },
  '19:auth-config-providers-array-retired': {
    class: 'code',
    why: 'an option a host hands the auth plugin, and two exported names it may import',
  },
  '19:job-package-scoped-name': {
    class: 'deployment',
    why: 'a job name the installed packages hold, read and removed by name at run time',
  },
  '19:ai-context-package-scoped-name': {
    class: 'deployment',
    why: 'a context-pack name the installed packages hold, read and written by name at run time',
  },
  '19:ai-pending-action-approve-failure-answers-http': {
    class: 'code',
    why: 'a route answer, a service outcome a host returns and an SDK method a caller reads',
  },
  '19:ai-pending-action-queue-merged-into-confirmation-service': {
    class: 'code',
    why: 'service interface members a host implements or calls',
  },
  '19:bare-day-bounds-a-datetime-in-the-organization-zone': {
    class: 'deployment',
    why: 'the time zone a deployment or an organization sets, and the filters requests and host code write',
  },
  '19:bare-write-beside-disabled-row-refused-naming-shippers': {
    class: 'deployment',
    why: 'a write that names no package beside rows of installed, disabled packages',
  },
  '19:bundle-without-canonical-member-bare-read-absent': {
    class: 'deployment',
    why: 'a read by name of a bundle member an address does or does not hold',
  },
  '19:chart-series-measure-format-carrier-refused': {
    class: 'code',
    why: 'a static SDUI node of the UI types package and its TypeScript twin, not a stack schema',
  },
  '19:data-table-staged-edit-retired': { class: 'code', why: 'host component props and a renderer schema' },
  '19:datasource-config-port-range-refused': {
    class: 'deployment',
    why: 'its check is run against the datasources a deployment stores, which Setup creates and no stack shows',
  },
  '19:datasource-mongodb-and-memory-drivers-refused': {
    class: 'deployment',
    why: 'the database is named by an environment variable or a flag, or stored by Setup, and no stack shows either',
  },
  '19:datasource-ssl-pem-text-only': {
    class: 'deployment',
    why: 'its check is run against the datasources a deployment stores, which Setup creates and no stack shows',
  },
  '19:datasource-file-place-refused': {
    class: 'deployment',
    why: 'it judges the datasources Setup creates and installed packages declare, and never the ones a stack declares',
  },
  '19:postgres-datasource-answers-for-its-connection': {
    class: 'deployment',
    why: 'its check is run against stored datasources and the variables of the server process, which no stack shows',
  },
  '19:default-permission-set-second-holder-refused': {
    class: 'deployment',
    why: 'an install or save judged against installed packages and stored grants',
  },
  '19:define-form-studio-helper-renamed-define-metadata-form': {
    class: 'code',
    why: 'an exported helper renamed, and the module suffix of its callers',
  },
  '19:direct-grant-end-date-and-reason-required': {
    class: 'deployment',
    why: 'a grant an integration, a flow or a script writes',
  },
  '19:disabled-holder-package-less-row-bare-read-judged-as-absent': {
    class: 'deployment',
    why: 'a read that names no package, judged against installed packages and stored rows',
  },
  '19:disabled-holder-package-less-row-bare-write-refused': {
    class: 'deployment',
    why: 'a write that names no package, judged against installed packages and stored rows',
  },
  '19:doc-bare-read-environment-entry-first': {
    class: 'deployment',
    why: 'a read of a doc beside the environment\'s own stored row of its name',
  },
  '19:environment-action-on-another-object-answers-first': {
    class: 'deployment',
    why: 'a read of an action beside the environment\'s own stored row of its name',
  },
  '19:environment-row-beside-two-shippers-bare-read-served': {
    class: 'deployment',
    why: 'a read that names no package, beside the environment\'s own stored row of a name installed packages ship',
  },
  '19:flow-variable-key-reserved-segment-refused': {
    class: 'deployment',
    why: 'its check is `os migrate meta --stored` over the flows a deployment stores, and a run\'s resume signal',
  },
  '19:form-type-define-form-and-packageless-list-at-form-name': {
    class: 'code',
    why: 'an exported helper, and a package-less view write at run time',
  },
  '19:hydrated-doc-row-wears-no-holder-envelope': {
    class: 'deployment',
    why: 'a read after a restart of stored rows beside installed packages',
  },
  '19:imported-columns-keep-their-declared-digits': {
    class: 'deployment',
    why: 'the digits an external table\'s columns declare, stored when a person imports the table, and the values written to it',
  },
  '19:knowledge-chunk-metadata-retired': { class: 'code', why: 'an adapter\'s chunk literals' },
  '19:knowledge-search-uncoded-adapter-throw-refused': {
    class: 'code',
    why: 'what an adapter throws at search time',
  },
  '19:knowledge-source-content-lists-fields': {
    class: 'code',
    why: 'a source registered in code (the service plugin\'s sources, the service\'s registerSource) too',
  },
  '19:knowledge-source-file-http-kinds-retired': {
    class: 'code',
    why: 'host code calling the service\'s indexDocument / deleteDocument too',
  },
  '19:knowledge-source-inert-keys-retired': {
    class: 'code',
    why: 'a source registered in code, and exported schemas, too',
  },
  '19:knowledge-source-registration-governed': { class: 'code', why: 'a source registered in code' },
  '19:knowledge-source-save-refused-while-knowledge-service-not-enabled': {
    class: 'deployment',
    why: 'an author\'s save at run time on a deployment with no embedder or store',
  },
  '19:knowledge-source-save-refused-without-knowledge-service': {
    class: 'deployment',
    why: 'an author\'s save at run time on a deployment whose stack declares no knowledge — the surface is the absence',
  },
  '19:knowledge-source-unmounted-adapter-refused-at-save': {
    class: 'deployment',
    why: 'an author\'s save at run time naming an adapter the deployment does not mount',
  },
  '19:meta-list-object-and-id-filter-ruled-per-type': {
    class: 'deployment',
    why: 'a query sent to a deployment\'s metadata list door, never stored in a stack',
  },
  '19:meta-list-object-filter-read-on-own-key-types': {
    class: 'deployment',
    why: 'a query sent to a deployment\'s metadata list door, never stored in a stack',
  },
  '19:non-pair-custom-arrangement-refused': {
    class: 'deployment',
    why: 'a `.custom` package\'s extension at the save, publish and install doors; `os validate` does not judge it',
  },
  '19:object-query-date-groups-in-the-organization-zone': {
    class: 'deployment',
    why: 'the time zone a deployment or an organization sets, and the grouped queries programs send',
  },
  '19:option-field-sorts-in-declared-order': {
    class: 'deployment',
    why: 'the sorts requests, host code and saved views write, and the schema mode of a plugin OData datasource',
  },
  '19:overlapping-pull-refused': { class: 'code', why: 'host code calling `pullConnectorSource`; a job that pulls needs no edit' },
  '19:package-less-action-row-judged-at-its-key': {
    class: 'deployment',
    why: 'a read of an action beside installed packages and a stored package-less row',
  },
  '19:package-patch-unread-body-key-refused': {
    class: 'deployment',
    why: 'a request body sent to a deployment\'s package edit door, never stored in a stack',
  },
  '19:packageless-row-holder-set-change-answers-as-hydration': {
    class: 'deployment',
    why: 'a read right after an install, enable, disable or uninstall, beside the environment\'s own stored row of the name',
  },
  '19:packages-adopt-orphans-door-retired': { class: 'code', why: 'a REST door and the client method that calls it' },
  '19:pair-validation-rule-suffix': {
    class: 'deployment',
    why: 'a `.custom` package\'s stored extension rows, judged against the rules the installed packages ship and '
      + 'renamed by `os migrate meta --stored --apply`',
  },
  '19:permission-view-all-modify-all-cast-no-field-vote': {
    class: 'deployment',
    why: 'its check covers every permission set the deployment stores, which no conversion rewrites',
  },
  '19:position-second-definition-refused': {
    class: 'deployment',
    why: 'a save judged against installed packages and stored positions',
  },
  '19:protocol-18-range-refused': {
    class: 'every-stack',
    why: 'the manifest\'s protocol range — every stack has a manifest — and every installed package\'s',
  },
  '19:publish-refuses-object-draft-the-current-schema-refuses': {
    class: 'deployment',
    why: 'the publish of a stored object draft',
  },
  '19:record-currency-path-via-extension-judged-as-served': {
    class: 'deployment',
    why: 'saves, installs and reloads on a running server; not the cold boot a stack makes',
  },
  '19:record-currency-sibling-extension-judged-as-served': {
    class: 'deployment',
    why: 'saves, installs and reloads on a running server; not the cold boot a stack makes',
  },
  '19:resume-output-takes-a-free-place': {
    class: 'deployment',
    why: 'what clients, producers and host code send to resume a paused run',
  },
  '19:resume-supplies-what-the-step-asks-for': {
    class: 'deployment',
    why: 'what clients, producers and host code send to resume a paused run',
  },
  '19:seed-object-unknown-refused': { class: 'deployment', why: 'a seed saved through the metadata save door' },
  '19:self-registration-permission-set-reaches-invited-sign-ups': {
    class: 'deployment',
    why: 'the deployment\'s sign-up posture and its pending invitations',
  },
  '19:share-link-email-allowlist-object-refused': {
    class: 'deployment',
    why: 'a share link created at run time',
  },
  '19:share-user-recipient-unresolved-refused': {
    class: 'deployment',
    why: 'a share or a sharing rule written at run time',
  },
  '19:sharing-rule-unknown-reference-refused': {
    class: 'deployment',
    why: 'a sharing rule an organization saves at run time',
  },
  '19:stored-row-in-a-form-shippers-slot': {
    class: 'deployment',
    why: 'which installed packages ship a name and which rows a deployment stores bound to which package',
  },
  '19:stored-row-of-an-unrelated-package-is-its-own-item': {
    class: 'deployment',
    why: 'which installed packages ship a name and which rows a deployment stores bound to which package',
  },
  '19:stack-hierarchy-scope-capability-code-retired': { class: 'code', why: 'host code that branches on an error code' },
  '19:stack-package-duplicate-entry-refused-at-every-door': {
    class: 'every-stack',
    why: 'a duplicate in any named collection of a composed package: no key set narrower than the whole stack',
  },
  '19:timed-wait-ends-at-its-time': {
    class: 'deployment',
    why: 'a resume that clients or host code send to a run waiting for its time',
  },
  '19:trust-proxy-range-floor': {
    class: 'code',
    why: 'besides a stack\'s `server` block, the same networks a host hands `AuthPlugin` or the dispatcher in code',
  },
  '19:trust-proxy-true-refused': {
    class: 'code',
    why: 'besides a stack\'s `server` block, the same value a host hands `AuthPlugin` or the dispatcher in code',
  },
  '19:view-column-state-retired': { class: 'deployment', why: 'stored view rows only' },
  '19:view-forms-move-to-form-type': {
    class: 'deployment',
    why: 'its check previews the deployment\'s protocol switch over the forms it stores',
  },
  '19:object-extension-field-target-missing-refused': {
    class: 'deployment',
    why: 'saves, publishes and installs on a running server, and the object extensions it stores',
  },
  '19:object-field-target-missing-refused': {
    class: 'deployment',
    why: 'saves, publishes and installs on a running server, and the objects it stores',
  },
  '19:field-target-outside-closure-refused': {
    class: 'deployment',
    why: 'saves, publishes and installs on a running server, and the objects it stores',
  },
  '19:dataset-outside-closure-refused-at-publish': {
    class: 'deployment',
    why: 'saves, publishes and installs on a running server, and the charts and reports it stores',
  },
  '19:webhook-without-triggers-refused-at-save': {
    class: 'deployment',
    why: 'saves, publishes and installs on a running server, and the webhooks it stores',
  },
};

const STAYS_LISTED_CLASSES: readonly StaysListedClass[] = ['code', 'deployment', 'every-stack'];

/** Every registered entry from {@link COVERAGE_FROM_MAJOR} on, keyed `major:id`. */
const COVERED = MIGRATION_MAJORS.filter((m) => m >= COVERAGE_FROM_MAJOR).flatMap((major) =>
  MIGRATIONS_BY_MAJOR[major]!.semantic.map((entry) => ({ key: `${major}:${entry.id}`, entry })),
);

/** The entries from protocol 19 on that carry no question and are not on {@link STAYS_LISTED}. */
const UNJUDGED = COVERED.filter(({ key, entry }) => !entry.relevantWhen && !(key in STAYS_LISTED)).map(
  ({ key }) => key,
);

/** Prints the entries no question judges yet, one id per line, so every run's output names them. */
function reportUnjudged(keys: readonly string[]): void {
  if (keys.length === 0) return;
  console.warn(
    `semantic relevance coverage: ${keys.length} entr${keys.length === 1 ? 'y' : 'ies'} from protocol `
      + `${COVERAGE_FROM_MAJOR} on carr${keys.length === 1 ? 'ies' : 'y'} no relevantWhen and `
      + `${keys.length === 1 ? 'is' : 'are'} not on STAYS_LISTED:\n${keys.map((k) => `  - ${k}`).join('\n')}`,
  );
}

describe('entries no question judges yet: each named in the run\'s output, none failed (COVERAGE, report)', () => {
  // Each entry named here is listed to every stack, whatever it holds. If its
  // surface is authored metadata under top-level stack keys, give it
  // `relevantWhen: { kind: 'stack-declares', keys: [...] }` naming every key it
  // can be written under (its row in semantic-relevance.test.ts, and a site in
  // SITES below); otherwise add it to STAYS_LISTED, with why no question over
  // the stack can judge it. Not a red: the pull that lands such an entry never
  // touched this file.
  it('prints the id of every entry no question judges yet', () => {
    // The spy calls through, so the report reaches the run's output.
    const warn = vi.spyOn(console, 'warn');
    try {
      reportUnjudged(UNJUDGED);
      const printed = warn.mock.calls.map((call) => String(call[0])).join('\n');
      for (const key of UNJUDGED) expect(printed).toContain(key);
      if (UNJUDGED.length === 0) expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
  for (const key of UNJUDGED) {
    it.todo(`${key}: carries no relevantWhen and is not on STAYS_LISTED — give it a question or a row`);
  }
});

describe('every entry from protocol 19 on is judged for relevance (COVERAGE)', () => {
  it('an entry on the table carries no question: one that gains a question leaves the table', () => {
    const both = COVERED.filter(({ key, entry }) => entry.relevantWhen && key in STAYS_LISTED).map(({ key }) => key);
    expect(both).toEqual([]);
  });

  it('the table names only registered entries, each with a class and a reason', () => {
    const registered = new Set(COVERED.map(({ key }) => key));
    expect(Object.keys(STAYS_LISTED).filter((k) => !registered.has(k))).toEqual([]);
    for (const [key, row] of Object.entries(STAYS_LISTED)) {
      expect(STAYS_LISTED_CLASSES, key).toContain(row.class);
      expect(row.why.trim().length, key).toBeGreaterThan(0);
    }
  });

  it('anti-vacuity: the coverage reads a non-empty population holding both kinds', () => {
    expect(COVERED.some(({ entry }) => entry.relevantWhen)).toBe(true);
    expect(COVERED.some(({ key }) => key in STAYS_LISTED)).toBe(true);
  });
});

const ids = (todos: MigrationChainResult['todos']) => todos.map((t) => `${t.toMajor}:${t.id}`);

/** A manifest that declares no collection of its own. */
const BARE_MANIFEST = { id: 'com.example.site', name: 'Site', version: '1.0.0', type: 'app' };

/** Ids of protocol-19 entries, without the `19:` prefix, for the site table below. */
const ACTION_BODY = [
  'action-body-regexp-literal-token-refused',
  'app-automation-append-only-insert-refused',
  'application-code-roll-up-update-not-stored',
  'body-delete-options-invalid-refused',
  'body-memory-limit-covers-what-it-keeps',
  'body-regexp-pattern-refused',
  'body-unrunnable-reads-refused',
  'body-unrunnable-writes-on-api-refused',
  'body-unrunnable-writes-refused',
  'body-update-each-write-refused',
  'body-update-fields-as-options-refused',
  'hook-action-body-system-identity-assignment-update-by-id-refused',
  'hook-and-action-bodies-calling-an-ungranted-gate-refused',
  'lowered-hook-and-action-bodies-capabilities-judged',
  'refusal-reasons-list-literal-judged',
  'publish-refuses-seeds-and-actions-that-save-and-do-not-work',
];
const ACTION_TYPE = ['package-run-resolves-the-whole-artifact', 'ui-action-type-ask-ai-retired', 'lookup-filter-empty-field-refused', 'action-locations-page-parts-retired', 'action-target-browser-time-zone-misspelling-refused', 'cel-list-equality-refused', 'cel-decimal-beside-text-refused', 'optional-value-as-function-argument-refused', 'cel-equality-ahead-of-a-mismatch-refused', 'record-site-date-number-ordering-refused', 'timestamp-call-number-field-ordering-refused', 'datetime-arithmetic-without-overload-refused', 'conditional-formula-without-answer-refused', 'day-offset-field-refused'];
const LIST_VIEW = [
  'navigation-mode-record-open-deprecated',
  'publish-refuses-kanban-gallery-grouping-by-a-dotted-path',
  'publish-refuses-list-view-grouping-by-a-dotted-path',
  'publish-refuses-list-view-grouping-the-engine-does-not-group-by',
  'publish-refuses-views-and-dashboards-that-save-and-do-not-work',
  'view-bulk-actions-declared-on-the-action',
  'list-view-export-on-by-default',
  'sort-by-a-dotted-path-refused',
];
const FORM_VIEW = [
  'internal-record-forms-not-loaded',
  'ui-form-sharing-password-domains-retired',
  'ui-form-view-modal-size-retired',
  'ui-form-view-subforms-retired',
];
const FIELD = [
  'address-part-read-refused',
  'external-id-required-held-on-create',
  'system-work-names-the-organization-day',
  'null-test-on-an-optional-read-no-guard-refused',
  'defaulted-read-of-a-nullable-field-operand-refused',
  'bracket-read-of-a-nullable-field-operand-refused',
  'field-inline-edit-boolean-retired',
  'field-inline-grid-keys-to-placing-group-retired',
  'field-title-keys-to-parent-retired',
  'field-related-list-columns-retired',
  'field-related-list-placement-retired',
  'field-rule-option-label-refused',
  'display-rule-option-label-refused',
  'object-display-positions-option-label-refused',
  'field-option-value-repeated-refused',
  'field-precision-zero-refused',
  'lookup-depends-on-param-computed-field-refused',
  'lookup-depends-on-param-computed-field-refused-on-tree',
  'lookup-filter-record-path-structured-refused',
  'lookup-filter-empty-field-refused',
  'master-detail-related-list-tab-by-default',
  'body-table-currency-total-needs-sum-roll-up',
  'stored-expression-reads-a-left-out-field-as-null',
  'line-position-field-is-a-number',
  'transfer-cascade-never-offered-refused',
  'transfer-cascade-publish-door-refused',
  'publish-refuses-data-model-fields-that-save-and-do-not-work',
  'roll-up-over-unreturned-column-refused',
  'converted-value-follows-source-field-permission',
  'platform-column-label-duplicate-in-platform-languages',
  'injected-column-field-type-judged',
  'formula-computed-date-subtraction-refused',
  'settled-when-unbound-root-and-parent-form-label-refused',
  'cel-list-equality-refused', 'cel-decimal-beside-text-refused', 'optional-value-as-function-argument-refused', 'cel-equality-ahead-of-a-mismatch-refused', 'record-site-date-number-ordering-refused', 'timestamp-call-number-field-ordering-refused', 'datetime-arithmetic-without-overload-refused', 'conditional-formula-without-answer-refused', 'day-offset-field-refused',
];
const ARRANGEMENT = [
  'field-group-shadowed-six-highlights',
  'grid-column-condition-root-refused',
  'grid-column-cell-rule-unknown-field-refused',
  'related-lists-declared-is-tab-list',
  'object-extension-place-and-cross-package-lists',
  'placing-group-entry-and-total-columns-plain-child-field',
  'inline-grid-total-only-where-declared',
];
const VALIDATION = [
  'address-part-read-refused',
  'system-work-names-the-organization-day',
  'validation-condition-option-label-refused',
  'validation-rule-message-template-holes',
  'defaulted-read-of-a-nullable-field-operand-refused',
  'bracket-read-of-a-nullable-field-operand-refused',
  'validation-rule-nullable-reference-hop-refused',
  'validation-rule-nullable-related-field-operand-refused',
  'validation-rule-required-when-injected-column-null-guard',
  'insert-previous-read-the-null-guard-leaves-refused',
  'null-test-on-an-optional-read-no-guard-refused',
  'injected-lookup-hop-judged',
  'injected-column-field-type-judged',
  'cel-list-equality-refused', 'cel-decimal-beside-text-refused', 'optional-value-as-function-argument-refused', 'cel-equality-ahead-of-a-mismatch-refused', 'record-site-date-number-ordering-refused', 'timestamp-call-number-field-ordering-refused', 'datetime-arithmetic-without-overload-refused', 'conditional-formula-without-answer-refused', 'day-offset-field-refused',
  'publish-refuses-metadata-the-runtime-ignores',
];
const SEED = [
  'optional-value-as-function-argument-refused',
  'package-run-resolves-the-whole-artifact',
  'seed-address-country-code-refused',
  'seed-color-and-vector-length-refused',
  'seed-key-blank-record-refused',
  'seed-key-repeated-record-refused',
  'seed-mode-insert-replace-retired',
  'seed-record-refused-before-load',
  'seed-summary-value-not-stored',
  'publish-refuses-seeds-and-actions-that-save-and-do-not-work',
];
const seed = { object: 'site_thing', mode: 'upsert', externalId: 'name', records: [{ name: 'a' }] };

/**
 * Every place a protocol-19 surface can be authored, as a stack that carries
 * it and nothing else, with the entries whose surface can be written there.
 * Written from the schemas (where a shape is embedded), never from an entry's
 * `relevantWhen`, so a key missing from an entry's list AND from its row in
 * `semantic-relevance.test.ts` still goes red here: such a stack must never
 * prove the entry absent.
 */
const SITES: ReadonlyArray<{ site: string; stack: Record<string, unknown>; entries: readonly string[] }> = [
  {
    site: 'objects[].actions (an action an object carries inline)',
    stack: { objects: [{ name: 'site_thing', actions: [{ name: 'run', type: 'script' }] }] },
    entries: ['address-part-read-refused', ...ACTION_BODY, ...ACTION_TYPE, 'action-param-lookup-filter-ref-unknown-refused', 'injected-column-field-type-judged'],
  },
  {
    site: 'objects[].listViews',
    stack: { objects: [{ name: 'site_thing', listViews: { all: { label: 'All' } } }] },
    entries: [...LIST_VIEW, 'option-label-four-more-positions-refused'],
  },
  {
    site: 'objects[] fields, fieldGroups, relatedLists, lifecycle',
    stack: { objects: [{ name: 'site_thing', fields: { title: { type: 'text' } } }] },
    entries: [...FIELD, ...ARRANGEMENT, 'option-label-four-more-positions-refused', 'seal-default-chain-column-refused', 'injected-lookup-hop-judged', 'master-detail-total-field-requires-amount-field', 'object-ownership-business-unit-retired', 'private-object-unit-owned-refused', 'private-object-without-owner-refused', 'external-member-record-without-owner-needs-row-rule'],
  },
  {
    site: 'objects[].validations',
    stack: { objects: [{ name: 'site_thing', validations: [{ name: 'v' }] }] },
    entries: VALIDATION,
  },
  {
    site: 'objectExtensions[] fields, fieldGroups, relatedLists, place',
    stack: { objectExtensions: [{ extend: 'site_thing', fields: { extra: { type: 'text' } } }] },
    entries: [
      ...FIELD, ...ARRANGEMENT, 'object-extension-field-rules-judged', 'injected-lookup-hop-judged',
      'object-extension-patched-label-clash-judged',
      'object-extension-placing-group-judged-at-save', 'object-extension-placing-group-not-body-refused',
      'object-extension-rule-stops-sign-up-refused', 'object-extension-stops-sign-up-refused',
      'home-amount-extension-result-not-added-refused',
    ],
  },
  {
    site: 'objectExtensions[].validations',
    stack: { objectExtensions: [{ extend: 'site_thing', validations: [{ name: 'v' }] }] },
    entries: VALIDATION,
  },
  { site: 'pages[] components (the columns of a line grid)', stack: { pages: [{ name: 'p' }] }, entries: ['grid-column-condition-root-refused', 'grid-column-cell-rule-unknown-field-refused'] },
  { site: 'pages[] components (the node\'s own keys)', stack: { pages: [{ name: 'p' }] }, entries: ['page-component-events-retired'] },
  { site: 'actions[] (a standalone action)', stack: { actions: [{ name: 'run', type: 'script' }] }, entries: ['address-part-read-refused', 'system-work-names-the-organization-day', ...ACTION_BODY, ...ACTION_TYPE, 'publish-refuses-metadata-the-runtime-ignores', 'action-param-lookup-filter-ref-unknown-refused', 'injected-column-field-type-judged'] },
  { site: 'views[] (a list view, a form view)', stack: { views: [{ name: 'v' }] }, entries: [...LIST_VIEW, ...FORM_VIEW, 'view-conditional-formatting-option-label-refused', 'view-container-bound-by-its-list-views'] },
  { site: 'viewItems[]', stack: { viewItems: [{ name: 'v' }] }, entries: [...LIST_VIEW.slice(0, 4), 'list-view-export-on-by-default', 'sort-by-a-dotted-path-refused', ...FORM_VIEW] },
  { site: 'forms[]', stack: { forms: [{ name: 'site_thing.form' }] }, entries: [...FORM_VIEW, 'form-required-in-gated-section', 'form-required-hidden-by-identity-visible-when', 'form-page-predicates-option-label-refused', 'public-form-section-group-refused', 'display-condition-never-evaluates-refused', 'optional-value-as-function-argument-refused'] },
  {
    site: 'pages[] components',
    stack: { pages: [{ name: 'p' }] },
    entries: ['action-locations-page-parts-retired', 'action-target-browser-time-zone-misspelling-refused', 'lookup-filter-empty-field-refused', 'object-grid-single-click-edit-retired', 'ui-action-type-ask-ai-retired', 'view-bulk-actions-declared-on-the-action', 'list-view-export-on-by-default', 'cel-list-equality-refused', 'cel-decimal-beside-text-refused', 'optional-value-as-function-argument-refused', 'cel-equality-ahead-of-a-mismatch-refused', 'record-site-date-number-ordering-refused', 'timestamp-call-number-field-ordering-refused', 'datetime-arithmetic-without-overload-refused', 'conditional-formula-without-answer-refused', 'day-offset-field-refused', 'view-conditional-formatting-option-label-refused', 'form-page-predicates-option-label-refused', 'option-label-four-more-positions-refused', 'settled-when-unbound-root-and-parent-form-label-refused', 'master-detail-total-field-requires-amount-field', 'inline-grid-total-only-where-declared', 'row-table-row-action-copy-templates-refused', 'page-block-object-unresolved-refused', 'page-block-sort-judged-by-data-object', 'page-tree-tab-and-edit-form-link-unknown-refused', 'page-grid-tab-and-search-field-unknown-refused', 'react-chart-dataset-binding-unknown-refused', 'sort-by-a-dotted-path-refused', 'display-condition-never-evaluates-refused', 'page-tab-condition-never-evaluates-refused'],
  },
  { site: 'dashboards[] (a header action)', stack: { dashboards: [{ name: 'd' }] }, entries: ['ui-action-type-ask-ai-retired', 'publish-refuses-views-and-dashboards-that-save-and-do-not-work', 'dashboard-global-filter-default-placeholder-refused', 'dashboard-compare-date-key-undeclared-refused', 'ui-dashboard-widget-duplicate-id-refused', 'ui-dashboard-date-filter-field-not-date-refused', 'ui-dashboard-number-filter-field-not-numeric-refused', 'ui-dashboard-text-filter-field-holds-no-text-refused', 'dataset-filter-on-formula-field-refused'] },
  { site: 'apps[]', stack: { apps: [{ name: 'a' }] }, entries: ['app-context-selector-id-data-reserved', 'app-context-selector-id-session-variable-reserved', 'menu-entry-view-on-another-packages-object-judged', 'package-run-resolves-the-whole-artifact', 'publish-refuses-views-and-dashboards-that-save-and-do-not-work', 'display-condition-never-evaluates-refused', 'optional-value-as-function-argument-refused'] },
  {
    site: 'hooks[]',
    stack: { hooks: [{ name: 'h' }] },
    entries: [
      'address-part-read-refused',
      'system-work-names-the-organization-day',
      'app-automation-append-only-insert-refused',
      'application-code-roll-up-update-not-stored',
      'before-insert-hook-stamped-column-ordering-by-priority',
      'body-delete-options-invalid-refused',
      'body-memory-limit-covers-what-it-keeps',
      'body-regexp-pattern-refused',
      'body-unrunnable-reads-refused',
      'body-unrunnable-writes-on-api-refused',
      'body-unrunnable-writes-refused',
      'body-update-each-write-refused',
      'body-update-fields-as-options-refused',
      'flow-hook-condition-stamped-column-null-guard-at-build',
      'hook-action-body-system-identity-assignment-update-by-id-refused',
      'hook-and-action-bodies-calling-an-ungranted-gate-refused',
      'lowered-hook-and-action-bodies-capabilities-judged',
      'refusal-reasons-list-literal-judged',
      'hook-action-text-key-optional-call-refused',
      'hook-job-body-does-not-compile-refused',
      'hook-read-event-condition-optional-request-member-unguarded-refused',
      'hook-read-event-condition-record-read-refused',
      'hook-condition-reference-traversal-refused',
      'defaulted-read-of-a-nullable-field-operand-refused',
      'bracket-read-of-a-nullable-field-operand-refused',
      'hook-condition-unbound-root-and-insert-previous-refused',
      'injected-column-field-type-judged',
      'insert-previous-read-the-null-guard-leaves-refused',
      'null-test-on-an-optional-read-no-guard-refused',
      'cel-list-equality-refused', 'cel-decimal-beside-text-refused', 'optional-value-as-function-argument-refused', 'cel-equality-ahead-of-a-mismatch-refused', 'record-site-date-number-ordering-refused', 'timestamp-call-number-field-ordering-refused', 'datetime-arithmetic-without-overload-refused', 'conditional-formula-without-answer-refused', 'day-offset-field-refused',
    ],
  },
  {
    site: 'picklists[] (an option condition on every field that names the list)',
    stack: { picklists: [{ name: 'lead_source', label: 'Lead source', options: [{ label: 'Campaign', value: 'campaign', visibleWhen: 'record.created_on != daysAgo(30)' }] }] },
    entries: ['system-work-names-the-organization-day'],
  },
  {
    site: 'picklistExtensions[] (an option condition added to another package\'s list)',
    stack: { picklistExtensions: [{ extend: 'lead_source', options: [{ label: 'Campaign', value: 'campaign', visibleWhen: 'record.created_on != daysAgo(30)' }] }] },
    entries: ['system-work-names-the-organization-day'],
  },
  {
    site: 'jobs[]',
    stack: { jobs: [{ name: 'j' }] },
    entries: ['system-work-names-the-organization-day', 'app-automation-append-only-insert-refused', 'application-code-roll-up-update-not-stored', 'body-memory-limit-covers-what-it-keeps', 'body-regexp-pattern-refused', 'body-update-each-write-refused', 'hook-job-body-does-not-compile-refused', 'compose-stacks-job-name-across-packages-refused', 'job-system-identity-assignment-and-ledger-write-refused', 'package-scheduled-work-runs-by-default', 'pull-job-organization-required-under-walled-posture', 'stack-residual-extension-registered-and-jobs-judged'],
  },
  {
    site: 'flows[]',
    stack: { flows: [{ name: 'f' }] },
    entries: [
      'address-part-read-refused',
      'app-automation-append-only-insert-refused',
      'application-code-roll-up-update-not-stored',
      'approval-approver-organization-retired',
      'approval-restore-prior-values-default-on',
      'flow-cel-days-in-the-organization-zone',
      'flow-concurrent-branch-durable-pause-refused',
      'flow-condition-bare-ordering-before-record-date-arithmetic-refused',
      'flow-condition-date-number-ordering-refused',
      'flow-condition-mixed-or-index-spelling-date-text-refused',
      'null-test-on-an-optional-read-no-guard-refused',
      'defaulted-read-of-a-nullable-field-operand-refused',
      'bracket-read-of-a-nullable-field-operand-refused',
      'flow-condition-record-date-arithmetic-refused',
      'flow-dotted-write-read-by-run-expressions-only',
      'flow-error-strategy-continue-retired',
      'flow-hook-condition-stamped-column-null-guard-at-build',
      'flow-sequential-branch-durable-pause-refused',
      'flow-value-envelope-macro-date-read-date-text-fault-refused',
      'flow-variable-name-unreadable-refused',
      'connector-credential-platform-name-refused',
      'injected-column-field-type-judged',
      'package-scheduled-work-runs-by-default',
      'publish-refuses-flows-that-save-and-do-not-run',
      'revise-window-way-back-label-refused',
      'screen-field-type-closed',
      'publish-refuses-metadata-the-runtime-ignores',
      'system-work-names-the-organization-day',
      'time-relative-window-counts-from-the-organization-day',
      'publish-refuses-seeds-and-actions-that-save-and-do-not-work',
      'cel-list-equality-refused', 'cel-decimal-beside-text-refused', 'optional-value-as-function-argument-refused', 'cel-equality-ahead-of-a-mismatch-refused', 'record-site-date-number-ordering-refused', 'timestamp-call-number-field-ordering-refused', 'datetime-arithmetic-without-overload-refused', 'conditional-formula-without-answer-refused', 'day-offset-field-refused',
    ],
  },
  { site: 'assignmentRules[]', stack: { assignmentRules: [{ name: 'ar' }] }, entries: ['system-work-names-the-organization-day', 'optional-value-as-function-argument-refused'] },
  { site: 'sharingRules[]', stack: { sharingRules: [{ name: 's' }] }, entries: ['address-part-read-refused', 'cel-list-equality-refused', 'cel-decimal-beside-text-refused', 'cel-equality-ahead-of-a-mismatch-refused', 'record-site-date-number-ordering-refused', 'timestamp-call-number-field-ordering-refused', 'datetime-arithmetic-without-overload-refused', 'conditional-formula-without-answer-refused', 'sharing-rule-condition-injected-column-type-judged'] },
  { site: 'permissions[]', stack: { permissions: [{ name: 'p' }] }, entries: ['cel-list-equality-refused', 'cel-decimal-beside-text-refused', 'cel-equality-ahead-of-a-mismatch-refused', 'record-site-date-number-ordering-refused', 'timestamp-call-number-field-ordering-refused', 'datetime-arithmetic-without-overload-refused', 'conditional-formula-without-answer-refused', 'day-offset-field-refused', 'external-member-record-without-owner-needs-row-rule', 'default-permission-set-holds-no-recycle-bin-management', 'row-rule-judged-on-the-drafted-object'] },
  { site: 'objects[].defaultRowScope', stack: { objects: [{ name: 'o', defaultRowScope: { name: 's', operation: 'select', using: 'record.a == 1' } }] }, entries: ['row-rule-judged-on-the-drafted-object'] },
  { site: 'permissionExtensions[]', stack: { permissionExtensions: [{ extend: 'p' }] }, entries: ['default-permission-set-holds-no-recycle-bin-management'] },
  { site: 'pages[] components (the chart of a react page)', stack: { pages: [{ name: 'p' }] }, entries: ['react-chart-record-mode-total-ungrouped-refused'] },
  { site: 'pages[] components (the total blocks of a page)', stack: { pages: [{ name: 'p' }] }, entries: ['page-block-record-mode-total-ungrouped-refused'] },
  { site: 'data[] (a seed dataset)', stack: { data: [seed] }, entries: ['system-work-names-the-organization-day', ...SEED] },
  {
    site: 'manifest.data (a seed dataset the stack\'s own manifest declares)',
    stack: { manifest: { ...BARE_MANIFEST, data: [seed] } },
    entries: SEED,
  },
  { site: 'packages[].manifest.data', stack: { packages: [{ manifest: { ...BARE_MANIFEST, data: [seed] } }] }, entries: SEED },
  {
    site: 'translations[]',
    stack: { translations: [{ en: {} }] },
    entries: ['dataset-translation-description-length-judged', 'dataset-translation-label-synonym-judged', 'refusal-translation-template-judged', 'translation-form-tails-move-to-forms', 'translation-related-list-key-under-arrangement-refused', 'validation-rule-message-template-holes'],
  },
  { site: 'mappings[]', stack: { mappings: [{ name: 'm' }] }, entries: ['package-run-resolves-the-whole-artifact', 'incremental-source-delete-policy-stated', 'mapping-source-field-gone-refuses-pull', 'pull-writes-its-jobs-organization-only', 'sourced-mapping-judged-at-the-door'] },
  { site: 'books[]', stack: { books: [{ name: 'b' }] }, entries: ['book-audience-two-gates-and-catch-all-claim-refused', 'book-include-question-mark-refused', 'book-public-reaches-own-docs-or-names', 'doc-audience-decided-by-governing-books'] },
  { site: 'requires (a knowledge capability)', stack: { requires: ['knowledge'] }, entries: ['knowledge-service-held-without-embedder-or-store'] },
  {
    site: 'knowledgeSources[]',
    stack: { knowledgeSources: [{ name: 'k' }] },
    entries: [
      'package-run-resolves-the-whole-artifact',
      'knowledge-service-held-without-embedder-or-store',
      'knowledge-source-publish-refuses-missing-references-and-gated-objects',
      'knowledge-source-where-field-unknown-refused',
    ],
  },
  {
    site: 'agents[]',
    stack: { agents: [{ name: 'a' }] },
    entries: ['package-run-resolves-the-whole-artifact', 'agent-access-permissions-retired', 'agent-model-provider-retired', 'customer-agent-bounds-refused', 'customer-agent-skill-unresolved-refused'],
  },
  { site: 'mappings[] (an import)', stack: { mappings: [{ name: 'm', mode: 'upsert' }] }, entries: ['mapping-upsert-key-unmatchable-refused'] },
  { site: 'analyticsCubes[]', stack: { analyticsCubes: [{ name: 'c' }] }, entries: ['cube-member-key-identifier-required'] },
  {
    site: 'connectors[]',
    stack: { connectors: [{ name: 'c' }] },
    entries: ['connector-credential-platform-name-refused', 'connector-credential-server-variable-not-listed'],
  },
  { site: 'webhooks[]', stack: { webhooks: [{ name: 'w' }] }, entries: ['webhook-without-an-object-sends-app-records-only'] },
  { site: 'datasets[]', stack: { datasets: [{ name: 'ds' }] }, entries: ['dataset-record-mode-measure-ungrouped-refused', 'dataset-filter-on-formula-field-refused'] },
  { site: 'reports[]', stack: { reports: [{ name: 'r' }] }, entries: ['dataset-filter-on-formula-field-refused'] },
  {
    site: 'skills[]',
    stack: { skills: [{ name: 's', label: 'S', tools: [] }] },
    entries: ['app-skill-text-over-cap-refused', 'package-skill-tool-wildcard-refused'],
  },
  {
    site: 'tools[]',
    stack: { tools: [{ name: 't', label: 'T', description: 'd', parameters: {}, binding: { type: 'flow', name: 'f' } }] },
    entries: ['tool-record-binding-required', 'tool-record-binding-target-checked', 'tool-record-binding-judged-at-publish', 'tool-record-binding-input-key-checked', 'tool-record-object-less-action-record-key-refused', 'tool-record-binding-param-consumed-not-a-source'],
  },
];

const BY_KEY = new Map(COVERED.map(({ key, entry }) => [key, entry]));

describe('a stack carrying a surface at any one site it can be authored is never proven absent (SITES)', () => {
  for (const { site, stack, entries } of SITES) {
    it(site, () => {
      const withManifest = { manifest: BARE_MANIFEST, ...stack };
      for (const id of entries) {
        const entry = BY_KEY.get(`19:${id}`);
        expect(entry, `19:${id} is registered`).toBeDefined();
        if (!entry!.relevantWhen) continue; // listed to every stack: nothing to prove
        expect(semanticRelevanceVerdict(entry!.relevantWhen, [withManifest]), `19:${id} at ${site}`).not.toBe('absent');
      }
    });
  }

  it('every protocol-19 entry that carries a question is pinned at one site or more', () => {
    const pinned = new Set(SITES.flatMap(({ entries }) => entries.map((id) => `19:${id}`)));
    const unpinned = COVERED.filter(({ key, entry }) => key.startsWith('19:') && entry.relevantWhen && !pinned.has(key));
    expect(unpinned.map(({ key }) => key)).toEqual([]);
  });

  it('anti-vacuity: a stack with no site proves every seed entry absent', () => {
    for (const id of SEED.slice(0, 4)) {
      expect(semanticRelevanceVerdict(BY_KEY.get(`19:${id}`)!.relevantWhen!, [{ manifest: BARE_MANIFEST }]), id).toBe('absent');
    }
  });
});

describe('seeds the stack\'s own manifest declares keep their notices, through the command\'s load pass (CHAIN)', () => {
  it('a stack whose only seed site is manifest.data names no seed entry absent', () => {
    const stack = normalizeStackInput(
      {
        manifest: { ...BARE_MANIFEST, data: [{ ...seed, mode: 'insert' }] },
        objects: [{ name: 'site_thing', label: 'Thing', fields: { name: { type: 'text', label: 'Name' } } }],
      },
      { convert: false },
    );
    expect((stack as Record<string, unknown>).data).toBeUndefined(); // the load pass does not lift it: the evaluator must read it where it is
    const result = applyMetaMigrations(stack, 18, 19);
    for (const id of SEED) expect(ids(result.absentTodos), id).not.toContain(`19:${id}`);
    for (const id of SEED) expect(ids(result.todos), id).toContain(`19:${id}`);
  });
});

/** The stack the blank template authors: collections from its barrels, no `plugins:`. */
const BLANK_TEMPLATE_STACK = {
  manifest: {
    id: 'com.example.blank',
    namespace: 'blank',
    version: '0.1.0',
    type: 'app',
    name: 'Blank Starter',
    engines: { protocol: '^18' },
  },
  requires: ['automation', 'triggers'],
  objects: [
    { name: 'company', label: 'Company', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'contact', label: 'Contact', fields: { name: { type: 'text', label: 'Name' } } },
  ],
  views: [],
  actions: [],
  flows: [],
  dashboards: [],
  apps: [{ name: 'blank_app', label: 'Blank' }],
  skills: [],
  picklists: [],
  permissions: [],
  datasets: [],
};

/** A plugin instance, as the 18.6.0 template's `new ConnectorRestPlugin()` hands one over. */
class ConnectorLikePlugin {
  name = 'com.example.connector';
}

const AGENT_ENTRY = '19:agent-model-provider-retired';
const KNOWLEDGE_ENTRY = '19:knowledge-source-publish-refuses-missing-references-and-gated-objects';

describe('the blank template proves agents and knowledge sources absent; a plugin says why it cannot (ACCEPTANCE)', () => {
  const run = (stack: Record<string, unknown>) => applyMetaMigrations(stack, 18, 19);

  it('the blank template\'s stack names both notices absent, and leaves no question open', () => {
    const result = run(BLANK_TEMPLATE_STACK);
    expect(ids(result.absentTodos)).toEqual(expect.arrayContaining([AGENT_ENTRY, KNOWLEDGE_ENTRY]));
    // Anti-vacuity: notices about what it does author stay listed.
    expect(ids(result.absentTodos)).not.toContain('19:field-group-shadowed-six-highlights');
    expect(result.unanswered).toBeUndefined();
  });

  it('a stack that declares an agent and a knowledge source keeps both notices (control)', () => {
    const result = run({
      ...BLANK_TEMPLATE_STACK,
      agents: [{ name: 'helper', label: 'Helper' }],
      knowledgeSources: [{ name: 'kb', label: 'KB' }],
    });
    expect(ids(result.todos)).toEqual(expect.arrayContaining([AGENT_ENTRY, KNOWLEDGE_ENTRY]));
    expect(ids(result.absentTodos)).not.toContain(AGENT_ENTRY);
    expect(ids(result.absentTodos)).not.toContain(KNOWLEDGE_ENTRY);
  });

  it('the 18.6.0 template\'s stack (three connector plugins) proves nothing absent, and names why', () => {
    const plugins = [new ConnectorLikePlugin(), new ConnectorLikePlugin(), new ConnectorLikePlugin()];
    const result = run({ ...BLANK_TEMPLATE_STACK, plugins });
    expect(result.absentTodos).toEqual([]);
    expect(result.unanswered).toBeDefined();
    expect(ids(result.unanswered!.todos)).toEqual(expect.arrayContaining([AGENT_ENTRY, KNOWLEDGE_ENTRY]));
    expect(result.unanswered!.unread).toEqual(['plugins']);
  });

  it('names only the entries whose question stayed open, as the same objects, in chain order', () => {
    const result = run({ ...BLANK_TEMPLATE_STACK, plugins: [new ConnectorLikePlugin()] });
    const open = result.unanswered!.todos;
    for (const t of open) {
      expect(result.todos.includes(t), `${t.id} is the todos object`).toBe(true);
      expect(t.relevantWhen, `${t.id} carries a question`).toBeDefined();
    }
    const position = new Map(result.todos.map((t, i) => [t, i]));
    const at = open.map((t) => position.get(t)!);
    expect(at).toEqual(at.slice().sort((a, b) => a - b));
    // A question the stack visibly answers `present` (it declares objects) is not open.
    expect(ids(open)).not.toContain('19:field-group-shadowed-six-highlights');
  });

  it('a value the question cannot read is named by its key; a tier preset by `tiers`', () => {
    const unreadable = run({ ...BLANK_TEMPLATE_STACK, agents: () => [] });
    expect(ids(unreadable.unanswered!.todos)).toContain(AGENT_ENTRY);
    expect(unreadable.unanswered!.unread).toEqual(['agents']);
    expect(ids(unreadable.absentTodos)).toContain(KNOWLEDGE_ENTRY);

    const tiered = run({ ...BLANK_TEMPLATE_STACK, tiers: ['ai'] });
    expect(tiered.unanswered!.unread).toEqual(['tiers']);
  });
});

describe('what an unknown answer could not read (EVALUATION)', () => {
  const q = { kind: 'stack-declares', keys: ['agents'] } as unknown as SemanticRelevance;

  it('collects only when the answer is unknown', () => {
    const unread = new Set<string>();
    expect(semanticRelevanceVerdict(q, [{}], unread)).toBe('absent');
    expect(semanticRelevanceVerdict(q, [{ agents: [{}], plugins: ['x'] }], unread)).toBe('present');
    expect([...unread]).toEqual([]);
    expect(semanticRelevanceVerdict(q, [{ plugins: ['x'] }], unread)).toBe('unknown');
    expect([...unread]).toEqual(['plugins']);
  });

  it('names a package body by its position, and a stack that is not a plain object as `(stack)`', () => {
    const unread = new Set<string>();
    expect(
      semanticRelevanceVerdict(q, [{ packages: [{ manifest: { id: 'a' } }, 'b', { manifest: { agents: 'x' } }] }], unread),
    ).toBe('unknown');
    expect([...unread]).toEqual(['packages[1]', 'packages[2].manifest.agents']);

    const other = new Set<string>();
    expect(semanticRelevanceVerdict(q, [[]], other)).toBe('unknown');
    expect([...other]).toEqual(['(stack)']);
  });

  it('over several checkpoints, a checkpoint that answered present leaves nothing to explain', () => {
    const unread = new Set<string>();
    expect(semanticRelevanceVerdict(q, [{ plugins: ['x'] }, { agents: [{}] }], unread)).toBe('present');
    expect([...unread]).toEqual([]);
  });
});

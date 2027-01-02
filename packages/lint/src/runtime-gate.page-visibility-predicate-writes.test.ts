// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #24491 — the PAGE write door runs the visibility-predicate family.
 *
 * ## The state this closes
 *
 * `validateVisibilityPredicates` and `validatePredicatePathRefs` (the #7220
 * family) declared `runtimeTypes: ['view']`, so `runtimeAuthoringRulesFor('page')`
 * left them out. A page component `visibleWhen` calling a function the CEL
 * environment does not register (`totallyBogusFn(1)`) was refused by
 * `os validate`, `os build` and `os lint`, and saved clean through Studio,
 * REST `/meta/page` and MCP. At render the predicate faults and the console
 * hides the component from every viewer.
 *
 * ## The crossing
 *
 * Ruling of record 6161173492 on #23388 (letter B) moved the two page component
 * rules to this door on one principle: a page with a finding is fixed, then
 * saved. The family follows it, so both entries declare `page` beside the
 * type a form is written as (`view` then; `form` from protocol 19, ADR-0159 D9).
 * No gate change: `page` already maps to `pages`, and the page snapshot holds
 * the item as `pages: [item]`.
 *
 * ## What the path half does on a page
 *
 * Nothing, at either door. `validatePredicatePathRefs` walks `stack.views`
 * only, because its oracle is a schema-bound form's `schemaId`, which a page
 * component does not declare. On a page, a wrong reference is the visibility
 * rule's verdict: a bare identifier is refused (`visibility-bare-identifier`),
 * and a `data.`-rooted path draws the advisory `visibility-root-mislayered`.
 * Both doors agree on it. The pin below says so, so that the inert half reads
 * as measured and not as coverage.
 *
 * The protocol-level half (the same verdict through the real `saveMetaItem`
 * and `publishMetaItem`, and a stored page that keeps serving until its next
 * save) is the #24491 block of
 * `packages/metadata-protocol/src/protocol.runtime-authoring-gate.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { runAuthoringRules, type AuthoringFinding } from './authoring-rules.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import {
  VISIBILITY_BARE_IDENTIFIER,
  VISIBILITY_PREDICATE_OVER_BUDGET,
  VISIBILITY_PREDICATE_SYNTAX,
  VISIBILITY_PREDICATE_HAS_ARGUMENT,
  VISIBILITY_PREDICATE_TYPE_FAULT,
  VISIBILITY_PREDICATE_UNKNOWN_FUNCTION,
  VISIBILITY_PAGE_VARIABLE_UNDECLARED,
  VISIBILITY_ROOT_MISLAYERED,
} from './validate-visibility-predicates.js';
import {
  PREDICATE_PATH_UNRESOLVED,
  PREDICATE_PATH_UNROOTED,
  PREDICATE_RHS_PATH_SHAPED,
} from './validate-predicate-path-refs.js';

const FAMILY = ['validateVisibilityPredicates', 'validatePredicatePathRefs'];

/** Every rule id the two family entries emit; the page door also runs the component rules. */
const FAMILY_IDS = new Set<string>([
  VISIBILITY_BARE_IDENTIFIER,
  VISIBILITY_PREDICATE_OVER_BUDGET,
  VISIBILITY_PREDICATE_SYNTAX,
  VISIBILITY_PREDICATE_HAS_ARGUMENT,
  VISIBILITY_PREDICATE_TYPE_FAULT,
  VISIBILITY_PREDICATE_UNKNOWN_FUNCTION,
  VISIBILITY_PAGE_VARIABLE_UNDECLARED,
  VISIBILITY_ROOT_MISLAYERED,
  PREDICATE_PATH_UNRESOLVED,
  PREDICATE_PATH_UNROOTED,
  PREDICATE_RHS_PATH_SHAPED,
]);

/**
 * One `page:header` whose props are declared, so a finding is the predicate's.
 * The page declares the one variable a control reads (#28725: an undeclared
 * `page.NAME` read is refused).
 */
const page = (visibleWhen: unknown) => ({
  name: 'pipeline_home',
  label: 'Pipeline',
  type: 'app',
  variables: [{ name: 'selectedProjectId', type: 'record_id' }],
  regions: [
    { name: 'main', components: [{ type: 'page:header', properties: { title: 'Pipeline' }, visibleWhen }] },
  ],
});
const AT = 'pages[0].regions[0].components[0]';
const WHERE = 'page "pipeline_home"';

/**
 * One refused body per finding kind, each refused by `os build` at `error`.
 * The first is the card's shape; the second is the `{ dialect, source }`
 * envelope the platform's own pages author through `P`.
 */
const REFUSED = [
  { body: 'totallyBogusFn(1)', rule: VISIBILITY_PREDICATE_UNKNOWN_FUNCTION, subject: '`totallyBogusFn`' },
  { body: { dialect: 'cel', source: 'totallyBogusFn(1)' }, rule: VISIBILITY_PREDICATE_UNKNOWN_FUNCTION, subject: '`totallyBogusFn`' },
  { body: "current_user.canApprove(record, 'approve')", rule: VISIBILITY_PREDICATE_UNKNOWN_FUNCTION, subject: '`canApprove`' },
  // A wrong reference: no binding root resolves `status`.
  { body: "status == 'open'", rule: VISIBILITY_BARE_IDENTIFIER, subject: '`status`' },
  { body: 'record.status ==', rule: VISIBILITY_PREDICATE_SYNTAX, subject: 'not valid CEL' },
  // [#25281] A `has()` argument the engine refuses: a bare name, an index as the last step.
  { body: 'has(status)', rule: VISIBILITY_PREDICATE_HAS_ARGUMENT, subject: '`status`' },
  { body: 'has(record.items[0])', rule: VISIBILITY_PREDICATE_HAS_ARGUMENT, subject: '`record.items[0]`' },
  // [#46879] Types that never fit together.
  { body: '1 + "x" > 2', rule: VISIBILITY_PREDICATE_TYPE_FAULT, subject: 'int + string' },
  { body: 'record.?rating > 1', rule: VISIBILITY_PREDICATE_TYPE_FAULT, subject: 'hidden from every viewer' },
] as const;

/**
 * Bodies the build accepts on a page component, and so must the door: the
 * shapes the platform and the examples ship (`has()`-guarded record reads, a
 * page variable, the acting user, the `P` envelope) and registered functions.
 */
const ACCEPTED = [
  "has(record.status) && record.status == 'in_review'",
  { dialect: 'cel', source: 'has(record.id) && has(record.email_verified) && record.email_verified == false' },
  "page.selectedProjectId != ''",
  "current_user.email == 'admin@objectos.ai'",
  'size(record.name) > 0',
  "upper(record.name) == 'X'",
] as const;

const gatePage = (item: unknown) =>
  runRuntimeAuthoringRules({ type: 'page', item, context: { objects: [] } });

const family = <T extends { rule: string }>(fs: readonly T[]): T[] => fs.filter((f) => FAMILY_IDS.has(f.rule));

/** The build's family findings for one page, through the build's own entry. */
const buildFindings = (item: unknown): AuthoringFinding[] => {
  const stack = { pages: [item] };
  return family(runAuthoringRules('build', { normalized: stack, parsed: stack }));
};

const dump = (r: unknown) => JSON.stringify(r, null, 2);

describe('#24491 — the page door gives the build\'s visibility-predicate verdict', () => {
  it('dispatches `page` writes to both family rules, after the component rules', () => {
    expect(runtimeAuthoringRulesFor('page').map((r) => r.name)).toEqual([
      // #24814 — the expression rule's one page pass, the action copy template
      // slots (warnings only); first because it is the registry's first rule.
      'validateStackExpressions',
      'validateBalanceSplits', // #46940 — a balance grouped in a way its query is refused for
      'validatePresetComparands',
      // #30023 — the reference-integrity suite, for its one `page` member
      // (`validateSortableFields`: a stored page sort the list door refuses).
      'validateReferenceIntegrity',
      'validateComponentProps',
      'validateComponentTypes',
      // #45095: the node keys of a nested component (warnings only).
      'validateNestedComponentNodes',
      'validatePrintPageBlocks',
      // #28663 — the page's `variables` declarations.
      'validatePageVariables',
      // A full record page's header title or action order that differs from
      // the standard page's (advisory; `validate-record-page-header.ts`).
      'validateRecordPageHeader',
      // #28005 — an object-form's thank-you panel naming a field the engine
      // does not generate.
      'validateThankYouRecordFields',
      ...FAMILY,
      // #24953 / #25002 — the props-bag CEL slots' bounds refusal, after the family.
      'validatePagePredicateBounds',
      // #46579 — the conditions of a line grid column written in the page.
      'validatePageGridColumnConditions',
      // #47978 — a page block that totals a per-record currency or unit.
      'validatePageRecordModeTotals',
      // A line table's total over an amount some line editors may not read (a warning).
      'validateFormTotalVisibility',
      // #40293 — a `object-grid` / `object-kanban` / `list-view` block's
      // `conditionalFormatting` option-label comparand,
      // read against the bound object's options carried beside the write.
      'validateValidationRuleOptionLabels',
    ]);
  });

  for (const refused of REFUSED) {
    const { body, rule, subject } = refused;
    it(`⭐ LIT — a component \`visibleWhen: ${JSON.stringify(body)}\` is REFUSED at the component`, () => {
      const result = gatePage(page(body));

      expect(result.rulesRun).toEqual(expect.arrayContaining(FAMILY));
      const errs = family(result.errors);
      expect(errs, dump(result)).toHaveLength(1);
      expect(errs[0]).toMatchObject({ rule, severity: 'error', where: WHERE, path: AT });
      expect(errs[0]!.message).toContain(subject);
    });
  }

  for (const body of ACCEPTED) {
    it(`⭐ CONTROL — a component \`visibleWhen: ${JSON.stringify(body)}\` publishes clean, and the build agrees`, () => {
      const result = gatePage(page(body));

      expect(result.rulesRun).toEqual(expect.arrayContaining(FAMILY));
      expect(family(result.errors), dump(result)).toEqual([]);
      expect(family(result.advisories), dump(result)).toEqual([]);
      expect(buildFindings(page(body))).toEqual([]);
    });
  }

  it('⭐ PARITY — for each refused page body the door findings ARE the build findings', () => {
    for (const { body } of REFUSED) {
      const atBuild = buildFindings(page(body));
      const atDoor = family(gatePage(page(body)).errors);

      // Non-vacuous: the build refuses each of them.
      expect(atBuild.filter((f) => f.severity === 'error'), JSON.stringify(body)).toHaveLength(1);
      // Rule, location, message and hint: the whole finding, compared as one.
      expect(atDoor, JSON.stringify(body)).toEqual(atBuild);
    }
  });

  it('the path half judges nothing on a page: a `data.` path draws the same advisory at both doors, and no refusal', () => {
    const body = page("data.tpye == 'formula'");
    const result = gatePage(body);

    expect(result.rulesRun).toContain('validatePredicatePathRefs');
    expect(family(result.errors), dump(result)).toEqual([]);
    expect(family(result.advisories).map((f) => f.rule), dump(result)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    expect(family(result.advisories)).toEqual(buildFindings(body));
  });

  it('the `form` control: a form write is judged as a view write was before protocol 19', () => {
    // [ADR-0159 D9] A view holds lists only, so the family left the `view`
    // door with the forms it judged there and stands on the `form` door.
    // `validateStackExpressions` joined the view door for its bulk
    // `confirmText` pass alone (#24798) — no visibility predicate is judged by
    // it on a view write.
    expect(runtimeAuthoringRulesFor('view').map((r) => r.name)).toEqual([
      'validateStackExpressions',
      'validateBalanceSplits', // #46940 — a balance grouped in a way its query is refused for
      'validatePresetComparands',
      'validateReferenceIntegrity',
      // #40293 — a list view's `conditionalFormatting` option-label comparand,
      // read against the bound object's options carried beside the write.
      'validateValidationRuleOptionLabels',
    ]);
    const onForm = runtimeAuthoringRulesFor('form').map((r) => r.name);
    expect(onForm).toEqual(expect.arrayContaining([
      'validateFormLayout',
      'validatePublicFormFileFields',
      'validateThankYouRecordFields',
      ...FAMILY,
    ]));
    const form = (visibleWhen: string) => ({
      name: 'field.editor',
      object: 'field',
      label: 'Field editor',
      sections: [{ label: 'Main', fields: [{ field: 'name', visibleWhen }] }],
    });
    const gateForm = (item: unknown) => runRuntimeAuthoringRules({ type: 'form', item, context: { objects: [] } });

    const fn = family(gateForm(form('totallyBogusFn(1)')).errors);
    expect(fn.map((f) => [f.rule, f.path])).toEqual([
      [VISIBILITY_PREDICATE_UNKNOWN_FUNCTION, 'forms[0].sections[0].fields[0]'],
    ]);
    // [#25281] The `has()` argument arm reaches the form door the same way.
    expect(family(gateForm(form('has(status)')).errors).map((f) => [f.rule, f.path])).toEqual([
      [VISIBILITY_PREDICATE_HAS_ARGUMENT, 'forms[0].sections[0].fields[0]'],
    ]);
    // The path half is declared on the form door with its sibling and judges
    // nothing there: its oracle is a schema-bound form's `schemaId`, and a
    // form item binds an object, never a schema. The same wrong path on a form
    // is the visibility rule's verdict, as it is on a page.
    const wrongPath = gateForm(form("data.tpye == 'text'"));
    expect(wrongPath.rulesRun).toContain('validatePredicatePathRefs');
    expect(family(wrongPath.errors).map((f) => f.rule)).not.toContain(PREDICATE_PATH_UNRESOLVED);
    expect(family(wrongPath.advisories).map((f) => f.rule)).toEqual([VISIBILITY_ROOT_MISLAYERED]);
    // A view write carrying the same predicate where protocol 18 held a form
    // draws nothing from the family: the parse refuses the slot at its own key.
    const onView = runRuntimeAuthoringRules({
      type: 'view',
      item: { name: 'field_editor', form: { sections: [{ label: 'Main', fields: [{ field: 'name', visibleWhen: 'totallyBogusFn(1)' }] }] } },
      context: { objects: [] },
    });
    expect(family([...onView.errors, ...onView.advisories])).toEqual([]);
  });
});

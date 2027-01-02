// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The form, visibility and page-sort advisories' user-facing sentences in the
 * request's language (ruling record 6819749037, the pattern
 * `finding-user-text.test.ts` pins for the security-posture rule): the
 * form-layout rule's catalog (`validate-form-layout.user-text.ts`), the
 * visibility rule's (`validate-visibility-predicates.user-text.ts`) and
 * `page-field-unprovisioned`'s (`validate-page-field-bindings.user-text.ts`,
 * pushed by `validate-sortable-fields.ts` at a page sort), each rendered from
 * the rule's REAL findings in every platform locale, and carried out of the
 * publish door.
 *
 * The page, navigation and translation advisories of the same card's rule
 * files have no sentence: they are reference-integrity members on the frozen
 * `flow` default, and a flow write's snapshot carries no pages, apps or
 * translations, so the door never returns them. The last block pins that.
 */

import { describe, it, expect } from 'vitest';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import { FORM_LAYOUT_USER_TEXT } from './validate-form-layout.user-text.js';
import { VISIBILITY_PREDICATES_USER_TEXT } from './validate-visibility-predicates.user-text.js';
import { PAGE_FIELD_BINDINGS_USER_TEXT } from './validate-page-field-bindings.user-text.js';
import { FORM_FIELD_UNKNOWN, FORM_SECTION_GROUP_UNKNOWN, validateFormLayout } from './validate-form-layout.js';
import { VISIBILITY_ROOT_MISLAYERED, validateVisibilityPredicates } from './validate-visibility-predicates.js';
import { validateSortableFields } from './validate-sortable-fields.js';
import {
  PAGE_FIELD_UNKNOWN,
  PAGE_FIELD_UNPROVISIONED,
  PAGE_SECTION_COUNT_NOT_MULTI_VALUE,
  PAGE_SECTION_GROUP_UNKNOWN,
  validatePageFieldBindings,
} from './validate-page-field-bindings.js';
import {
  REACT_CHART_AGGREGATE_INVALID,
  REACT_CHART_FIELD_UNPROVISIONED,
  REACT_PAGE_SOURCE_UNPARSEABLE,
  REACT_PROP_DEPRECATED,
} from './validate-react-page-props.js';
import { NAV_OBJECT_UNGRANTED, validateNavAccess } from './validate-nav-access.js';
import { NAV_TARGET_UNRESOLVED, validateNavTargetRefs } from './validate-nav-target-refs.js';
import { TRANSLATION_OPTION_KEY_UNKNOWN } from './validate-translation-references.js';
import { TRANSLATION_SECTION_NAME_MISSING } from './validate-translatable-sections.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

type AnyRec = Record<string, unknown>;
type Finding = { rule: string; severity: string; path: string; userTextParams?: Record<string, string> };

// ── Fixtures ─────────────────────────────────────────────────────────────────

const CONTRACT = {
  name: 'contract',
  fieldGroups: [{ key: 'basics', label: 'Basics' }],
  fields: { name: { type: 'text', group: 'basics' }, status: { type: 'text' } },
};
/** An ADR-0015 external object: the registry injects `created_at`, the remote table may not store it. */
const EXTERNAL = {
  name: 'showcase_ext_customer',
  datasource: 'showcase_external',
  external: { remoteName: 'customers' },
  fields: { name: { type: 'text' }, email: { type: 'text' } },
};

// [ADR-0159 D9] A form is a `forms[]` item from protocol 19, bound by `object`.
const formStack = (form: AnyRec): AnyRec => ({ objects: [CONTRACT], forms: [form] });
const simpleForm = (form: AnyRec): AnyRec =>
  ({ name: 'contract.intake', object: 'contract', type: 'simple', ...form });

const RUNTIME_RULE = "data.status == 'open'";
const visibilityStack = (extra: AnyRec): AnyRec => ({ objects: [CONTRACT], ...extra });
const runtimeForm = (section: AnyRec): AnyRec => ({ name: 'contract.review', object: 'contract', sections: [section] });

const sortPage = (page: AnyRec): AnyRec => ({ objects: [EXTERNAL], pages: [{ name: 'customer_page', ...page }] });
const UNSTORED_SORT = [{ field: 'created_at' }];
const SORT_PARAMS = { page: 'customer_page', object: 'showcase_ext_customer', field: 'created_at' };

type Case = {
  label: string;
  rule: string;
  stack: AnyRec;
  params: Record<string, string>;
  run: (stack: AnyRec) => readonly Finding[];
};

const formCase = (label: string, rule: string, form: AnyRec, params: Record<string, string>): Case =>
  ({ label, rule, stack: formStack(form), params, run: (s) => validateFormLayout(s as never) });
const visibilityCase = (label: string, stack: AnyRec, params: Record<string, string>): Case =>
  ({ label, rule: VISIBILITY_ROOT_MISLAYERED, stack, params, run: (s) => validateVisibilityPredicates(s as never) });
const sortCase = (label: string, page: AnyRec): Case =>
  ({ label, rule: PAGE_FIELD_UNPROVISIONED, stack: sortPage(page), params: SORT_PARAMS, run: (s) => validateSortableFields(s as never) });

/** [#44219] One component per setting whose block opens and then cannot save its lines. */
const unsavedDetail = (detail: AnyRec) => ({ type: 'object-master-detail-form', properties: {
  objectName: 'contract', details: [{ childObject: 'contract', relationshipField: 'name', columns: [{ name: 'name' }], amountField: 'status', ...detail }],
} });
const unsavedBlocks: readonly (readonly [string, { type: string; properties: AnyRec }])[] = [
  ['master-detail form linking its lines by a field the child does not have', unsavedDetail({ relationshipField: 'ghost_field' })],
  ['master-detail form saving its total to a field the object does not have', unsavedDetail({ totalField: 'ghost_field' })],
  ['line panel saving its total to a field the object does not have', { type: 'record:line_items', properties: {
    childObject: 'contract', relationshipField: 'name', columns: [{ name: 'name' }], amountField: 'status', totalField: 'ghost_field',
  } }],
];

/** [#44030] A page block's own advisories, on a page of `object` holding `component`. */
const blockCase = (label: string, rule: string, object: AnyRec, component: AnyRec, params: Record<string, string>): Case => ({
  label, rule, params,
  stack: { objects: [object], pages: [{ name: 'customer_page', type: 'record', object: object.name, regions: [{ name: 'main', components: [component] }] }] },
  run: (s) => validatePageFieldBindings(s as never, { runtimeWriteType: 'page' }),
});
const countedSection = (field: string): AnyRec =>
  ({ type: 'record:details', properties: { sections: [{ label: '{{ count }} items', fields: ['name'], count: { field } }] } });

/**
 * One stack per advisory push site the publish door reaches, and per way into
 * it: both of the form rule's sites (and both section buckets, and the bare
 * form view entry a raw source carries), the visibility site from a form
 * section, a form field, a page component and a metadata-editing form, and the
 * page-sort site from each of its five callers.
 */
const CASES: readonly Case[] = [
  formCase('section field the object does not have', FORM_FIELD_UNKNOWN,
    simpleForm({ sections: [{ label: 'Main', fields: ['name', 'ghost_field'] }] }),
    { form: 'contract.intake', object: 'contract', field: 'ghost_field' }),
  {
    // The second way into the same push site: a `views[]` entry that is a bare
    // form view. Under protocol 18 this case stood on the Studio form item's
    // `config` rung, which is retired with the form-kind view item.
    label: 'field in a bare form view entry',
    rule: FORM_FIELD_UNKNOWN,
    stack: { objects: [CONTRACT], views: [{ name: 'contract_entry', object: 'contract', sections: [{ label: 'Main', fields: ['ghost_field'] }] }] },
    params: { form: 'contract_entry', object: 'contract', field: 'ghost_field' },
    run: (s) => validateFormLayout(s as never),
  },
  formCase('section group the object does not declare', FORM_SECTION_GROUP_UNKNOWN,
    simpleForm({ sections: [{ label: 'Money', group: 'money' }] }),
    { form: 'contract.intake', object: 'contract', group: 'money' }),
  formCase('legacy groups bucket naming an undeclared group', FORM_SECTION_GROUP_UNKNOWN,
    simpleForm({ groups: [{ label: 'Money', group: 'money' }] }),
    { form: 'contract.intake', object: 'contract', group: 'money' }),
  visibilityCase('data-rooted rule on a form section',
    visibilityStack({ forms: [runtimeForm({ label: 'Main', visibleWhen: RUNTIME_RULE, fields: [] })] }),
    { surface: 'form', name: 'contract.review', root: 'data' }),
  visibilityCase('data-rooted rule on a form field',
    visibilityStack({ forms: [runtimeForm({ label: 'Main', fields: [{ field: 'name', visibleWhen: RUNTIME_RULE }] })] }),
    { surface: 'form', name: 'contract.review', root: 'data' }),
  visibilityCase('data-rooted rule on a page component',
    visibilityStack({ pages: [{ name: 'contract_page', type: 'record', object: 'contract', regions: [{ name: 'main', components: [
      { type: 'record:details', visibleWhen: RUNTIME_RULE, properties: {} },
    ] }] }] }),
    { surface: 'page', name: 'contract_page', root: 'data' }),
  visibilityCase('record-rooted rule on a metadata-editing form',
    visibilityStack({ views: [{
      name: 'field_editor',
      data: { provider: 'schema', schemaId: 'field' },
      sections: [{ label: 'Main', fields: [{ field: 'name', visibleWhen: "record.type == 'grid'" }] }],
    }] }),
    { surface: 'view', name: 'field_editor', root: 'record' }),
  sortCase('list page sort', { type: 'list', object: 'showcase_ext_customer', interfaceConfig: { sort: UNSTORED_SORT } }),
  sortCase('app page record sort', { type: 'app', record: { object: 'showcase_ext_customer', sort: UNSTORED_SORT } }),
  sortCase('block sort', { type: 'app', regions: [{ name: 'main', components: [
    { type: 'object-grid', properties: { objectName: 'showcase_ext_customer', sort: UNSTORED_SORT } },
  ] }] }),
  sortCase('block data source sort', { type: 'app', regions: [{ name: 'main', components: [
    { type: 'element:number', dataSource: { object: 'showcase_ext_customer', sort: UNSTORED_SORT }, properties: { field: 'name' } },
  ] }] }),
  sortCase('related list parent data source sort', { type: 'app', regions: [{ name: 'main', components: [
    { type: 'record:related_list', properties: {
      objectName: 'showcase_ext_customer', relationshipField: 'name',
      parentDataSource: { object: 'showcase_ext_customer', sort: UNSTORED_SORT },
    } },
  ] }] }),
  blockCase('block setting naming a field the object does not have', PAGE_FIELD_UNKNOWN, CONTRACT,
    { type: 'object-kanban', properties: { objectName: 'contract', groupBy: 'ghost_field' } },
    { page: 'customer_page', block: 'object-kanban', object: 'contract', field: 'ghost_field' }),
  // [#44219] The settings whose block opens and then cannot save its lines.
  ...unsavedBlocks.map(([label, component]) => blockCase(label, PAGE_FIELD_UNKNOWN, CONTRACT, component,
    { page: 'customer_page', block: component.type, object: 'contract', field: 'ghost_field', consequence: 'unsaved' })),
  blockCase('block column the external table may not store', PAGE_FIELD_UNPROVISIONED, EXTERNAL,
    { type: 'object-grid', properties: { objectName: 'showcase_ext_customer', columns: ['name', 'created_at'] } },
    { ...SORT_PARAMS, block: 'object-grid' }),
  blockCase('details section naming an undeclared group', PAGE_SECTION_GROUP_UNKNOWN, CONTRACT,
    { type: 'record:details', properties: { sections: [{ group: 'money' }] } },
    { page: 'customer_page', object: 'contract', group: 'money' }),
  // The two on a section heading's count: errors at `os validate`, advice at the page save.
  blockCase('section heading counting a field the object does not have', PAGE_FIELD_UNKNOWN, CONTRACT, countedSection('ghost_field'),
    { page: 'customer_page', block: 'record:details', object: 'contract', field: 'ghost_field' }),
  blockCase('section heading counting a field that holds one value', PAGE_SECTION_COUNT_NOT_MULTI_VALUE, CONTRACT, countedSection('status'),
    { page: 'customer_page', block: 'record:details', object: 'contract', field: 'status' }),
];

/** The one finding of `rule` the case's stack produces. */
const findingOf = (c: Case): Finding => {
  const found = c.run(c.stack).filter((f) => f.rule === c.rule);
  expect(found, `${c.label}: exactly one ${c.rule} finding`).toHaveLength(1);
  return found[0]!;
};

/** The params that are NAMES the sentence must show (not the variant selectors). */
const namesOf = (params: Record<string, string>): string[] =>
  Object.entries(params).filter(([key]) => !['surface', 'root', 'consequence'].includes(key)).map(([, value]) => value);

const DOOR_RULES = {
  form: [FORM_FIELD_UNKNOWN, FORM_SECTION_GROUP_UNKNOWN],
  visibility: [VISIBILITY_ROOT_MISLAYERED],
  pageFields: [PAGE_FIELD_UNPROVISIONED, PAGE_FIELD_UNKNOWN, PAGE_SECTION_GROUP_UNKNOWN, PAGE_SECTION_COUNT_NOT_MULTI_VALUE],
};

describe('form, visibility and page-sort advisories user text · the catalogs', () => {
  it.each([
    ['form layout', FORM_LAYOUT_USER_TEXT, DOOR_RULES.form],
    ['visibility predicates', VISIBILITY_PREDICATES_USER_TEXT, DOOR_RULES.visibility],
    ['page field bindings', PAGE_FIELD_BINDINGS_USER_TEXT, DOOR_RULES.pageFields],
  ] as const)('the %s catalog holds a sentence for exactly its door-reaching ids, in every platform locale', (_label, catalog, rules) => {
    expect(Object.keys(catalog).sort()).toEqual([...rules].sort());
    for (const [rule, entry] of Object.entries(catalog)) {
      expect(Object.keys(entry).sort(), rule).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    }
  });

  it('all three are merged into the one finding catalog the door renders from', () => {
    for (const rule of DOOR_RULES.form) expect(FINDING_USER_TEXT_CATALOG[rule], rule).toBe(FORM_LAYOUT_USER_TEXT[rule]);
    for (const rule of DOOR_RULES.visibility) {
      expect(FINDING_USER_TEXT_CATALOG[rule], rule).toBe(VISIBILITY_PREDICATES_USER_TEXT[rule]);
    }
    for (const rule of DOOR_RULES.pageFields) {
      expect(FINDING_USER_TEXT_CATALOG[rule], rule).toBe(PAGE_FIELD_BINDINGS_USER_TEXT[rule]);
    }
  });

  it('keeps every rule id stable: the catalogs are keyed by the ids the findings already carry', () => {
    expect([...DOOR_RULES.form, ...DOOR_RULES.visibility, ...DOOR_RULES.pageFields]).toEqual([
      'form-field-unknown',
      'form-section-group-unknown',
      'visibility-root-mislayered',
      'page-field-unprovisioned',
      'page-field-unknown',
      'page-section-group-unknown',
      'page-section-count-not-multi-value',
    ]);
  });

  it('the advisory ids the door never returns have no sentence, and stay on the English message', () => {
    for (const rule of [
      REACT_PAGE_SOURCE_UNPARSEABLE, REACT_PROP_DEPRECATED, 'react-prop-typo', REACT_CHART_AGGREGATE_INVALID,
      REACT_CHART_FIELD_UNPROVISIONED, NAV_OBJECT_UNGRANTED, NAV_TARGET_UNRESOLVED,
      TRANSLATION_OPTION_KEY_UNKNOWN, TRANSLATION_SECTION_NAME_MISSING,
    ]) {
      expect(FINDING_USER_TEXT_CATALOG[rule], rule).toBeUndefined();
    }
  });
});

describe('form, visibility and page-sort advisories user text · rendered from the rules\' real findings', () => {
  it.each(CASES.map((c) => [c.label, c] as const))('%s: carries its params and renders in every platform locale', (_label, c) => {
    const finding = findingOf(c);
    expect(finding.severity).toBe('warning');
    expect(finding.userTextParams).toEqual(c.params);

    const english = findingUserMessage(finding, ['en'])!;
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const text = findingUserMessage(finding, [tag]);
      expect(text, `${c.rule} · ${tag}`).toBeTruthy();
      expect(text, `${c.rule} · ${tag}`).not.toMatch(/undefined|\$\{/);
      for (const name of namesOf(c.params)) expect(text, `${c.rule} · ${tag} names ${name}`).toContain(name);
      // A real translation, not the English floor standing in for it.
      if (tag !== 'en') expect(text, `${c.rule} · ${tag}`).not.toBe(english);
    }
  });

  it('[#44219] says the lines cannot be saved where the save is refused, and that the setting does not work elsewhere, in every locale', () => {
    const finding = findingOf(CASES.find((c) => c.label === unsavedBlocks[0]![0])!);
    const { consequence: _consequence, ...names } = finding.userTextParams!;
    for (const tag of PLATFORM_LOCALE_TAGS) {
      expect(findingUserMessage(finding, [tag]), tag).not.toBe(findingUserMessage({ ...finding, userTextParams: names }, [tag]));
    }
    expect(findingUserMessage(finding, ['en'])).toContain('people can open the block, but saving it with lines in it fails');
    expect(findingUserMessage(finding, ['zh-CN'])).toContain('区块可以打开，但填写了明细行就无法保存');
    expect(findingUserMessage({ ...finding, userTextParams: names }, ['en'])).toContain('that setting does not work');
  });

  it('tells a runtime surface to use record. and a metadata-editing form to use data., in every locale', () => {
    const [runtime, metadata] = ['data-rooted rule on a form section', 'record-rooted rule on a metadata-editing form']
      .map((label) => findingOf(CASES.find((c) => c.label === label)!));
    expect(findingUserMessage(runtime!, ['en'])).toContain('Start the rule with "record."');
    expect(findingUserMessage(metadata!, ['en'])).toContain('Start the rule with "data."');
    for (const tag of PLATFORM_LOCALE_TAGS) {
      // Same name and surface, so only `root` tells the two apart.
      const texts = [runtime!, metadata!].map((f) =>
        findingUserMessage({ ...f, userTextParams: { ...f.userTextParams!, name: 'n', surface: 'form' } }, [tag]));
      expect(new Set(texts).size, tag).toBe(2);
    }
  });

  it('names a form as a form, a view as a view and a page as a page, in every locale', () => {
    const [form, page] = ['data-rooted rule on a form section', 'data-rooted rule on a page component']
      .map((label) => findingOf(CASES.find((c) => c.label === label)!));
    expect(form!.userTextParams!.surface).toBe('form');
    expect(page!.userTextParams!.surface).toBe('page');
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const texts = [form!, page!].map((f) =>
        findingUserMessage({ ...f, userTextParams: { ...f.userTextParams!, name: 'n' } }, [tag]));
      expect(new Set(texts).size, tag).toBe(2);
      // The same finding under each of the three nouns, so only the noun differs.
      const nouns = ['form', 'view', 'page'].map((surface) =>
        findingUserMessage({ ...form!, userTextParams: { ...form!.userTextParams!, name: 'n', surface } }, [tag]));
      expect(new Set(nouns).size, tag).toBe(3);
    }
  });

  it('renders the form sentence in zh-Hans and en with the form, object and field names', () => {
    const finding = findingOf(CASES[0]!);
    expect(findingUserMessage(finding, ['zh-CN'])).toContain('表单“contract.intake”列出了字段“ghost_field”');
    expect(findingUserMessage(finding, ['en-US'])).toContain('The form "contract.intake" lists the field "ghost_field"');
  });

  it('gives no sentence where the id is not advice the door returns', () => {
    // A page block whose read breaks: a refusal, not advice.
    const refused = validatePageFieldBindings({
      objects: [CONTRACT],
      pages: [{ name: 'p', type: 'app', regions: [{ name: 'main', components: [
        { type: 'object-grid', properties: { objectName: 'contract', columns: ['ghost_field'] } },
      ] }] }],
    } as never);
    expect(refused.map((f) => [f.rule, f.severity])).toEqual([[PAGE_FIELD_UNKNOWN, 'error']]);
    expect((refused[0] as Finding).userTextParams).toBeUndefined();
    // The navigation advisories.
    const nav = [
      ...validateNavAccess({ objects: [CONTRACT], permissions: [{ name: 'ps', objects: {} }],
        apps: [{ name: 'a', navigation: [{ id: 'n', type: 'object', objectName: 'contract' }] }] } as never),
      ...validateNavTargetRefs({ apps: [{ name: 'a', navigation: [{ id: 'n', type: 'page', pageName: 'ghost' }] }] } as never),
    ];
    expect(nav.map((f) => f.rule).sort()).toEqual([NAV_OBJECT_UNGRANTED, NAV_TARGET_UNRESOLVED].sort());
    for (const f of nav) expect((f as Finding).userTextParams, f.rule).toBeUndefined();
    // A gating visibility verdict is an error with its own English message.
    const syntax = validateVisibilityPredicates(
      visibilityStack({ forms: [runtimeForm({ label: 'Main', visibleWhen: "record.status === 'open'", fields: [] })] }) as never);
    expect(syntax.map((f) => f.severity)).toEqual(['error']);
    expect(syntax[0]!.userTextParams).toBeUndefined();
  });
});

describe('form, visibility and page-sort advisories user text · from the runtime gate to the wire field', () => {
  /** The element the save door's `advisories[]` carries, with the sentence it renders. */
  const issueOf = (advisory: Finding & { where: string; message: string; hint: string }, locales: string[]) =>
    RuntimeAuthoringIssueSchema.parse({
      rule: advisory.rule,
      path: advisory.path,
      where: advisory.where,
      message: advisory.message,
      hint: advisory.hint,
      severity: advisory.severity,
      userMessage: findingUserMessage(advisory, locales),
    });

  it('a form write\'s section-group advisory carries the call-site params out of the gate', () => {
    const form = simpleForm({ sections: [{ label: 'Money', group: 'money' }] });
    const result = runRuntimeAuthoringRules({ type: 'form', item: form, context: { objects: [CONTRACT] } });
    const advisory = result.advisories.find((f) => f.rule === FORM_SECTION_GROUP_UNKNOWN);
    expect(advisory, 'the gate returns the section-group advisory for this write').toBeDefined();
    expect(advisory!.userTextParams).toEqual({ form: 'contract.intake', object: 'contract', group: 'money' });

    const issue = issueOf(advisory!, ['de-DE', 'en']);
    expect(issue.rule).toBe('form-section-group-unknown');
    expect(issue.userMessage).toContain('aus der Feldgruppe „money“');
    expect(issue.message).toBe(advisory!.message);
  });

  it('a form write\'s unknown-field advisory renders a valid userMessage', () => {
    const form = simpleForm({ sections: [{ label: 'Main', fields: ['ghost_field'] }] });
    const result = runRuntimeAuthoringRules({ type: 'form', item: form, context: { objects: [CONTRACT] } });
    const advisory = result.advisories.find((f) => f.rule === FORM_FIELD_UNKNOWN);
    expect(advisory!.userTextParams).toEqual({ form: 'contract.intake', object: 'contract', field: 'ghost_field' });
    expect(issueOf(advisory!, ['ja-JP']).userMessage).toContain('フォーム「contract.intake」');
  });

  it('a page write\'s mislayered root and unstored sort carry their params out of the gate', () => {
    const page = {
      name: 'customer_page', type: 'list', object: 'showcase_ext_customer',
      interfaceConfig: { sort: UNSTORED_SORT },
      regions: [{ name: 'main', components: [{ type: 'record:details', visibleWhen: RUNTIME_RULE, properties: {} }] }],
    };
    const result = runRuntimeAuthoringRules({ type: 'page', item: page, context: { objects: [EXTERNAL] } });
    const sort = result.advisories.find((f) => f.rule === PAGE_FIELD_UNPROVISIONED);
    const root = result.advisories.find((f) => f.rule === VISIBILITY_ROOT_MISLAYERED);
    expect(sort, 'the gate returns the unstored-sort advisory for this write').toBeDefined();
    expect(root, 'the gate returns the mislayered-root advisory for this write').toBeDefined();
    expect(sort!.userTextParams).toEqual(SORT_PARAMS);
    expect(root!.userTextParams).toEqual({ surface: 'page', name: 'customer_page', root: 'data' });

    expect(issueOf(sort!, ['zh-CN']).userMessage).toContain('页面“customer_page”按“created_at”排序');
    expect(issueOf(root!, ['fr-FR']).userMessage).toContain('la page « customer_page »');
    // The console hides a page component whose rule cannot be evaluated.
    expect(issueOf(root!, ['en']).userMessage).toContain('the element is hidden from everyone');
    expect(issueOf(root!, ['zh-CN']).userMessage).toContain('元素对所有人都不显示');
  });
});

// The form, page and object a sentence names are named by their stored labels,
// falling back to the API name; a field or group the finding reports names
// nothing declared, and a platform-injected column has no label, so those stay
// as written (ruling of record on analysis 7397883558, option B).
describe('page and form advisories user text · names by stored label, falling back to the API name', () => {
  const LABELLED_CONTRACT = { ...CONTRACT, label: '合同' };
  const one = (found: readonly Finding[], rule: string): Finding => {
    const hits = found.filter((f) => f.rule === rule);
    expect(hits, rule).toHaveLength(1);
    return hits[0]!;
  };

  it('a form sentence names the form and the object by their labels; the unknown field stays as written', () => {
    const stack = {
      objects: [LABELLED_CONTRACT],
      forms: [simpleForm({ label: '合同登记', sections: [{ label: 'Main', fields: ['ghost_field'] }] })],
    };
    expect(one(validateFormLayout(stack as never), FORM_FIELD_UNKNOWN).userTextParams)
      .toEqual({ form: '合同登记', object: '合同', field: 'ghost_field' });
  });

  it('a form in views[] is named by its container\'s label; a form with no label keeps its name', () => {
    const labelled = {
      objects: [LABELLED_CONTRACT],
      views: [{ name: 'contract_entry', label: '合同录入', object: 'contract', sections: [{ label: 'Main', group: 'money' }] }],
    };
    expect(one(validateFormLayout(labelled as never), FORM_SECTION_GROUP_UNKNOWN).userTextParams)
      .toEqual({ form: '合同录入', object: '合同', group: 'money' });
    const bare = formStack(simpleForm({ sections: [{ label: 'Money', group: 'money' }] }));
    expect(one(validateFormLayout(bare as never), FORM_SECTION_GROUP_UNKNOWN).userTextParams)
      .toEqual({ form: 'contract.intake', object: 'contract', group: 'money' });
  });

  it('a page-sort sentence names the page and the external object by their labels; the injected column keeps its name', () => {
    const stack = {
      objects: [{ ...EXTERNAL, label: '外部客户' }],
      pages: [{
        name: 'customer_page', label: '客户列表', type: 'list', object: 'showcase_ext_customer',
        interfaceConfig: { sort: UNSTORED_SORT },
      }],
    };
    const finding = one(validateSortableFields(stack as never), PAGE_FIELD_UNPROVISIONED);
    expect(finding.userTextParams).toEqual({ page: '客户列表', object: '外部客户', field: 'created_at' });
    expect(findingUserMessage(finding, ['zh-CN'])).toContain('页面“客户列表”');
  });

  it('[#44030] a page write returns a block advisory in the author\'s language, naming the block and the labels', () => {
    const page = {
      name: 'board', label: '合同看板', type: 'app',
      regions: [{ name: 'main', components: [{ type: 'object-kanban', properties: { objectName: 'contract', groupBy: 'ghost_field' } }] }],
    };
    const result = runRuntimeAuthoringRules({ type: 'page', item: page, context: { objects: [LABELLED_CONTRACT] } });
    const finding = one(result.advisories, PAGE_FIELD_UNKNOWN);
    expect(finding.userTextParams).toEqual({ page: '合同看板', block: 'object-kanban', object: '合同', field: 'ghost_field' });
    expect(findingUserMessage(finding, ['zh-CN'])).toBe(
      '页面“合同看板”上的区块“object-kanban”用到了字段“ghost_field”，但对象“合同”没有这个字段，'
        + '因此这项设置不起作用。请更正字段名称，或在“合同”中添加该字段。',
    );
  });
});

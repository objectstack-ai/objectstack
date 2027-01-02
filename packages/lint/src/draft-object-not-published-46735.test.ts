// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46735 — the collection a runtime write is judged against holds published
 * objects, and the drafts of the same package publish. A name missing from it
 * may be a saved draft, so the three refusals, and their `os explain` texts,
 * say "not published" and never that no saved object has the name.
 */
import { describe, expect, it } from 'vitest';
import { explainRule } from './rule-explanations.js';
import { FORM_OBJECT_OUTSIDE_CLOSURE, FORM_OBJECT_UNKNOWN, validateFormObjectBindings } from './validate-form-items.js';
import { LIST_VIEW_OBJECT_OUTSIDE_CLOSURE, LIST_VIEW_OBJECT_UNKNOWN, validateListViewFieldRefs } from './validate-list-view-field-refs.js';
import { FLOW_INPUT_UNKNOWN_OBJECT, FLOW_TRIGGER_UNKNOWN_OBJECT, validateFlowTriggerReadiness } from './validate-flow-trigger-readiness.js';
import { OBJECT_REFERENCE_UNKNOWN, validateObjectReferences } from './validate-object-references.js';
import { PAGE_OBJECT_OUTSIDE_CLOSURE, PAGE_OBJECT_UNKNOWN, validatePageObjectBindings } from './validate-page-object-bindings.js';

const objects = (...names: string[]) => names.map((name) => ({ name, label: name, fields: { title: { type: 'text', label: 'Title' } } }));
const view = { name: 'crm_quote.all', object: 'crm_quote', viewKind: 'list', type: 'grid', data: { provider: 'object', object: 'crm_quote' }, columns: [{ field: 'title' }] };
const page = { name: 'board', type: 'app', regions: [{ name: 'main', components: [{ type: 'object-grid', properties: { objectName: 'crm_quote', columns: ['title'] } }] }] };
const form = { name: 'quote.web', object: 'crm_quote', sections: [{ fields: ['title'] }] };

const whole = { wholeCollection: true } as const;
const CASES = [
  ['view', LIST_VIEW_OBJECT_UNKNOWN, (known: string[]) => validateListViewFieldRefs({ objects: objects(...known), views: [view] }, whole)],
  ['page', PAGE_OBJECT_UNKNOWN, (known: string[]) => validatePageObjectBindings({ objects: objects(...known), pages: [page] }, whole)],
  ['form', FORM_OBJECT_UNKNOWN, (known: string[]) => validateFormObjectBindings({ objects: objects(...known), forms: [form] }, whole)],
] as const;
const DENIES_A_DRAFT = /exists nowhere|saved object|saved at run time|save the object/;

describe('a name the published objects do not hold (#46735)', () => {
  it.each(CASES)('the %s refusal says the object is not published, and to publish it', (_type, rule, judge) => {
    const findings = judge(['crm_account']);
    expect(findings.map((f) => f.rule)).toEqual([rule]);
    const { message, hint } = findings[0]!;
    expect(message).toContain('"crm_quote", which is not a published object of this deployment');
    expect(message).toContain('a draft does not count');
    expect(hint).toContain('publish the object "crm_quote"');
    expect(`${message} ${hint}`).not.toMatch(DENIES_A_DRAFT);
  });

  it.each(CASES)('CONTROL: a %s published together with its object is not refused', (_type, _rule, judge) => {
    expect(judge(['crm_account', 'crm_quote'])).toEqual([]);
  });

  it.each(CASES)('`os explain` says the same of the %s', (_type, rule) => {
    const text = explainRule(rule)!.paragraphs.join(' ');
    expect(text).toMatch(/draft/);
    expect(text).not.toMatch(DENIES_A_DRAFT);
  });
});

describe('a draft object of the written package itself (#47982, #48266)', () => {
  const scope = (ownDraftObjects?: string[]) => ({
    packageScope: { packageId: 'com.acme.crm', dependencies: [], ...(ownDraftObjects ? { ownDraftObjects } : {}) },
  });
  const stack = { objects: objects('crm_account') };
  const flow = (config: object, rest: object = {}) => ({
    name: 'quote_follow_up', label: 'Quote follow-up', type: 'autolaunched', status: 'active', ...rest,
    nodes: [{ id: 'start', type: 'start', label: 'Start', config }], edges: [],
  });
  const readiness = (item: object) => (drafts?: string[]) => validateFlowTriggerReadiness({ ...stack, flows: [item] }, scope(drafts));
  const references = (items: object) => (drafts?: string[]) => validateObjectReferences({ ...stack, ...items }, scope(drafts));
  const step = { id: 'read', type: 'get_record', label: 'Read', config: { objectName: 'crm_quote' } };
  const CLOSURE_CASES = [
    ['view', LIST_VIEW_OBJECT_OUTSIDE_CLOSURE, (drafts?: string[]) => validateListViewFieldRefs({ ...stack, views: [view] }, scope(drafts))],
    ['form', FORM_OBJECT_OUTSIDE_CLOSURE, (drafts?: string[]) => validateFormObjectBindings({ ...stack, forms: [form] }, scope(drafts))],
    ['page', PAGE_OBJECT_OUTSIDE_CLOSURE, (drafts?: string[]) => validatePageObjectBindings({ ...stack, pages: [page] }, scope(drafts))],
    // [#48266] One row per site the publish door reaches: a flow's trigger, sweep, start input and step, a dataset, an action.
    ['flow', FLOW_TRIGGER_UNKNOWN_OBJECT, readiness(flow({ triggerType: 'record-after-create', objectName: 'crm_quote' }))],
    ['flow', FLOW_TRIGGER_UNKNOWN_OBJECT, readiness(flow({ timeRelative: { object: 'crm_quote', dateField: 'due', offsetDays: [1] } }))],
    ['flow', FLOW_INPUT_UNKNOWN_OBJECT, readiness(flow({}, { variables: [{ name: 'quote', type: 'text', isInput: true, objectName: 'crm_quote' }] }))],
    ['flow', OBJECT_REFERENCE_UNKNOWN, references({ flows: [{ ...flow({}), nodes: [step] }] })],
    ['dataset', OBJECT_REFERENCE_UNKNOWN, references({ datasets: [{ name: 'quotes', label: 'Quotes', object: 'crm_quote' }] })],
    ['action', OBJECT_REFERENCE_UNKNOWN, references({ actions: [{ name: 'send', label: 'Send', objectName: 'crm_quote' }] })],
  ] as const;

  it.each(CLOSURE_CASES)('the %s refusal keeps its rule and severity, and says to publish the object', (type, rule, judge) => {
    const findings = judge(['crm_quote']);
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[rule, 'error']]);
    expect(findings[0]!.message).toMatch(/["']crm_quote["'], which is not published yet: it is a draft of package "com\.acme\.crm", and a draft does not count/);
    expect(findings[0]!.message).not.toMatch(/inert at runtime|outside/);
    expect(findings[0]!.hint).toBe(`Publish the object "crm_quote" before the ${type} or together with it.`);
  });

  it.each(CLOSURE_CASES)('CONTROL: for the %s, a draft of another name changes no word', (_type, _rule, judge) => {
    expect(judge(['crm_invoice'])).toEqual(judge());
    expect(judge()[0]!.hint).toContain('Declare a dependency on the package that defines "crm_quote"');
  });

  it.each(CLOSURE_CASES)('`os explain` names the draft case of the %s', (_type, rule) => {
    expect(explainRule(rule)!.paragraphs.join(' ')).toMatch(/still a draft is refused.*publish the object before/);
  });
});

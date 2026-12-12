// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Ruling C on #39852: an object-required field (no default) inside a form
// section whose `visibleWhen` reads the acting user is refused at validate,
// build, lint and the `form` publish gate. Pins both doors: the rule over a
// whole stack (what the three CLI commands run through `authoring-rules.ts`)
// and the runtime publish gate on a `form` write (`runRuntimeAuthoringRules`),
// which resolves the object's fields from the `objects` context.
// #40816 item 1: the same field behind its own member entry's `visibleWhen`
// over the acting user is refused the same way, at both doors.

import { describe, expect, it } from 'vitest';

import { AUTHORING_RULES } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  FORM_REQUIRED_IN_GATED_SECTION,
  GATED_SECTION_ROOTS,
  validateRequiredInGatedSections,
} from './validate-required-in-gated-section.js';

const lead = {
  name: 'lead',
  label: 'Lead',
  fields: {
    company: { type: 'text', label: 'Company', required: true },
    email: { type: 'email', label: 'Email' },
    budget: { type: 'currency', label: 'Budget', required: true },
    region: { type: 'text', label: 'Region', required: true, defaultValue: 'emea' },
    stage: {
      type: 'select',
      label: 'Stage',
      required: true,
      options: [{ value: 'new', label: 'New', default: true }, { value: 'won', label: 'Won' }],
    },
    tier: { type: 'select', label: 'Tier', required: true, options: [{ value: 'a', label: 'A' }] },
    locked: { type: 'text', label: 'Locked', required: true, readonly: true },
    stamp: { type: 'text', label: 'Stamp', required: true, system: true },
    code: { type: 'autonumber', label: 'Code', required: true },
  },
};

const MANAGER = "current_user.role == 'manager'";

const formOf = (
  fields: unknown[],
  visibleWhen: unknown = MANAGER,
  bucket = 'sections',
): Record<string, unknown> => ({
  name: 'lead.quick_create',
  object: 'lead',
  type: 'simple',
  [bucket]: [
    { name: 'basics', label: 'Basics', fields: ['email'] },
    { name: 'deal', label: 'Deal', visibleWhen, fields },
  ],
});

const stackOf = (form: Record<string, unknown>, objects: unknown = [lead]) => ({ objects, forms: [form] });

const rules = (stack: Record<string, unknown>) => validateRequiredInGatedSections(stack);

describe('validateRequiredInGatedSections — the stack rule the CLI commands run', () => {
  it('refuses a required field in a section gated on current_user, at the member entry', () => {
    const findings = rules(stackOf(formOf(['email', { field: 'budget' }])));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: FORM_REQUIRED_IN_GATED_SECTION,
      where: 'form "lead.quick_create"',
      path: 'forms[0].sections[1].fields[1]',
    });
    expect(findings[0].message).toContain('"budget"');
  });

  it('positive control: the same section with no predicate, or a record predicate, draws nothing', () => {
    expect(rules(stackOf(formOf(['budget'], null)))).toEqual([]);
    expect(rules(stackOf(formOf(['budget'], "record.email != ''")))).toEqual([]);
    expect(rules(stackOf(formOf(['budget'], 'previous.budget > 0')))).toEqual([]);
    expect(rules(stackOf(formOf(['budget'], 'true')))).toEqual([]);
  });

  it.each(GATED_SECTION_ROOTS.map((r) => [r]))('fences the identity root `%s`', (root) => {
    const source = root === 'ctx' || root === 'os' ? `${root}.user.id != ''` : `${root}.id != ''`;
    expect(rules(stackOf(formOf(['budget'], source))).map((f) => f.rule)).toEqual([FORM_REQUIRED_IN_GATED_SECTION]);
  });

  it('does not fence roots a form route leaves unbound (the predicate faults open, the section shows)', () => {
    expect(rules(stackOf(formOf(['budget'], "app.name == 'crm'")))).toEqual([]);
    expect(rules(stackOf(formOf(['budget'], 'page.step == 2')))).toEqual([]);
  });

  it('fences a predicate that mixes a record root with an identity root', () => {
    const findings = rules(stackOf(formOf(['budget'], "record.email != '' && current_user.role == 'manager'")));
    expect(findings).toHaveLength(1);
  });

  it('reads only fields the save would refuse without: a default or a default option fills it', () => {
    expect(rules(stackOf(formOf(['region', 'stage', 'email'])))).toEqual([]);
    expect(rules(stackOf(formOf(['tier']))).map((f) => f.path)).toEqual(['forms[0].sections[1].fields[0]']);
  });

  it('reads the `{ dialect: cel, source }` envelope, and no other dialect', () => {
    expect(rules(stackOf(formOf(['budget'], { dialect: 'cel', source: MANAGER })))).toHaveLength(1);
    expect(rules(stackOf(formOf(['budget'], { source: MANAGER })))).toHaveLength(1);
    expect(rules(stackOf(formOf(['budget'], { dialect: 'template', source: MANAGER })))).toEqual([]);
  });

  it('skips fields the save never requires: readonly, system and computed', () => {
    expect(rules(stackOf(formOf(['locked', 'stamp', 'code'])))).toEqual([]);
  });

  it('skips a field the form fills through its defaults', () => {
    expect(rules(stackOf({ ...formOf(['budget']), defaults: { budget: 100 } }))).toEqual([]);
    expect(rules(stackOf({ ...formOf(['budget']), defaults: { budget: '' } }))).toHaveLength(1);
  });

  it('skips a field the form also places in a section nobody loses', () => {
    const form = formOf(['budget']);
    (form.sections as Array<Record<string, unknown>>)[0].fields = ['email', 'budget'];
    expect(rules(stackOf(form))).toEqual([]);
  });

  it('reads `groups` only when `sections` is absent, as the spec fold does', () => {
    const both = { ...formOf(['email']), groups: [{ name: 'g', visibleWhen: MANAGER, fields: ['budget'] }] };
    expect(rules(stackOf(both))).toEqual([]);
  });

  it('reads the legacy `groups` alias, and a map-shaped `forms` collection', () => {
    expect(rules(stackOf(formOf(['budget'], MANAGER, 'groups'))).map((f) => f.path))
      .toEqual(['forms[0].groups[1].fields[0]']);
    const findings = validateRequiredInGatedSections({ objects: [lead], forms: { quick: formOf(['budget']) } });
    expect(findings.map((f) => f.path)).toEqual(['forms.quick.sections[1].fields[0]']);
  });

  it('names each required member once, and every required member of the section', () => {
    const findings = rules(stackOf(formOf(['budget', 'company', 'budget'])));
    expect(findings.map((f) => f.path)).toEqual([
      'forms[0].sections[1].fields[0]',
      'forms[0].sections[1].fields[1]',
    ]);
  });

  it('leaves an unparsable predicate to the visibility-predicate family', () => {
    expect(rules(stackOf(formOf(['budget'], "current_user.role === 'manager'")))).toEqual([]);
  });

  it('does not judge a form whose object or field does not resolve', () => {
    expect(rules(stackOf(formOf(['budget']), []))).toEqual([]);
    expect(rules(stackOf(formOf(['not_a_field'])))).toEqual([]);
    expect(rules(stackOf({ ...formOf(['budget']), object: undefined }))).toEqual([]);
  });

  it('judges the field as served: an objectExtensions entry that makes a field required counts', () => {
    const stack = {
      objects: [lead],
      objectExtensions: [{ extend: 'lead', fields: { phone: { type: 'phone', label: 'Phone', required: true } } }],
      forms: [formOf(['phone'])],
    };
    expect(rules(stack).map((f) => f.path)).toEqual(['forms[0].sections[1].fields[0]']);
  });

  it('is registered gating, on all three commands and on the publish gate for form writes', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateRequiredInGatedSections');
    expect(entry).toMatchObject({
      tier: 'gating',
      commands: ['validate', 'build', 'lint'],
      surfaces: ['cli', 'runtime-publish'],
      runtimeTypes: ['form'],
    });
  });
});

describe('the runtime publish gate on a form write', () => {
  const gate = (item: unknown) => runRuntimeAuthoringRules({ type: 'form', item, context: { objects: [lead] } });

  it('refuses the publish as an error at the member entry, resolving required from the objects context', () => {
    const { errors } = gate(formOf(['email', 'budget']));
    const finding = errors.find((e) => e.rule === FORM_REQUIRED_IN_GATED_SECTION);
    expect(finding, JSON.stringify(errors)).toBeDefined();
    expect(finding!.path).toContain('sections[1].fields[1]');
  });

  it('admits the same form once the required field is out of the gated section', () => {
    const { errors } = gate(formOf(['email']));
    expect(errors.filter((e) => e.rule === FORM_REQUIRED_IN_GATED_SECTION)).toEqual([]);
  });
});

describe('a member entry gated on the acting user (#40816 item 1)', () => {
  const gatedEntry = (field: string, visibleWhen: unknown = MANAGER) => ({ field, visibleWhen });
  /** The `basics` section has no predicate; `extra` is its second member list. */
  const entryForm = (extra: unknown[], dealFields: unknown[] = ['email'], dealWhen: unknown = null) =>
    ({
      name: 'lead.quick_create',
      object: 'lead',
      type: 'simple',
      sections: [
        { name: 'basics', label: 'Basics', fields: ['email', ...extra] },
        { name: 'deal', label: 'Deal', visibleWhen: dealWhen, fields: dealFields },
      ],
    }) as Record<string, unknown>;

  it('refuses a required field whose own entry reads current_user, at the member entry', () => {
    const findings = rules(stackOf(entryForm([gatedEntry('budget')])));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: FORM_REQUIRED_IN_GATED_SECTION,
      where: 'form "lead.quick_create"',
      path: 'forms[0].sections[0].fields[1]',
    });
    expect(findings[0].message).toContain('"budget"');
    expect(findings[0].message).toContain('its entry in section "Basics"');
    expect(findings[0].hint).toContain("drop the entry's visibleWhen");
  });

  it('positive control: the same entry with no predicate, or a record predicate, draws nothing', () => {
    expect(rules(stackOf(entryForm(['budget'])))).toEqual([]);
    expect(rules(stackOf(entryForm([{ field: 'budget' }])))).toEqual([]);
    expect(rules(stackOf(entryForm([gatedEntry('budget', "record.email != ''")])))).toEqual([]);
    expect(rules(stackOf(entryForm([gatedEntry('budget', 'previous.budget > 0')])))).toEqual([]);
  });

  it.each(GATED_SECTION_ROOTS.map((r) => [r]))('fences the identity root `%s` on an entry', (root) => {
    const source = root === 'ctx' || root === 'os' ? `${root}.user.id != ''` : `${root}.id != ''`;
    expect(rules(stackOf(entryForm([gatedEntry('budget', source)]))).map((f) => f.rule))
      .toEqual([FORM_REQUIRED_IN_GATED_SECTION]);
  });

  it('does not fence `app` / `page` on an entry, nor a predicate in another dialect', () => {
    expect(rules(stackOf(entryForm([gatedEntry('budget', "app.name == 'crm'")])))).toEqual([]);
    expect(rules(stackOf(entryForm([gatedEntry('budget', { dialect: 'template', source: MANAGER })])))).toEqual([]);
    expect(rules(stackOf(entryForm([gatedEntry('budget', { dialect: 'cel', source: MANAGER })])))).toHaveLength(1);
  });

  it('reads only fields the save would refuse without, and skips a field the form fills', () => {
    expect(rules(stackOf(entryForm([gatedEntry('region'), gatedEntry('stage'), gatedEntry('locked')])))).toEqual([]);
    expect(rules(stackOf({ ...entryForm([gatedEntry('budget')]), defaults: { budget: 100 } }))).toEqual([]);
  });

  it('skips the entry when the form also places the field with no predicate on the user', () => {
    expect(rules(stackOf(entryForm([gatedEntry('budget')], ['budget'])))).toEqual([]);
    expect(rules(stackOf(entryForm([gatedEntry('budget'), 'budget'])))).toEqual([]);
  });

  it('an entry gated on the user does not place the field somewhere nobody loses it', () => {
    // Before #40816 the gated `deal` section's member was cleared by the
    // `basics` placement, whatever that entry's own predicate said.
    const findings = rules(stackOf(entryForm([gatedEntry('budget')], ['budget'], MANAGER)));
    expect(findings.map((f) => f.path)).toEqual(['forms[0].sections[0].fields[1]', 'forms[0].sections[1].fields[0]']);
  });

  it('names a member of a gated section once, with the section message, whatever its entry says', () => {
    const findings = rules(stackOf(entryForm([], [gatedEntry('budget')], MANAGER)));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('section "Deal" is shown only when');
    expect(findings[0].message).not.toContain('its entry');
  });

  it('the publish gate on a form write refuses the gated entry and admits it once the predicate is gone', () => {
    const gate = (item: unknown) => runRuntimeAuthoringRules({ type: 'form', item, context: { objects: [lead] } });
    const refused = gate(entryForm([gatedEntry('budget')])).errors.find((e) => e.rule === FORM_REQUIRED_IN_GATED_SECTION);
    expect(refused?.path).toContain('sections[0].fields[1]');
    expect(gate(entryForm([{ field: 'budget' }])).errors.filter((e) => e.rule === FORM_REQUIRED_IN_GATED_SECTION))
      .toEqual([]);
  });
});

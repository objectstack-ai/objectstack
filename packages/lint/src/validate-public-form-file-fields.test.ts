// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Ruling C on #25572 (#25650): a form open to anonymous intake that declares a
// file field is refused at validate, compile and the publish gate, naming the
// field. Pins both doors: the rule over a whole stack (what the three CLI
// commands run through `authoring-rules.ts`), and the runtime publish gate on a
// `form` write (`runRuntimeAuthoringRules`, the function the metadata write
// path calls) resolving the field's type against its `objects` context.
//
// [ADR-0159 D9] A form is a `forms[]` item from protocol 19, so that is the
// shape every case here authors. The shapes a view held a form in are refused
// by the parse at their own keys, and are pinned below as no site of this rule.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { FILE_REFERENCE_TYPES } from '@objectstack/spec/data';

import { AUTHORING_RULES } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { PUBLIC_FORM_FILE_FIELD, validatePublicFormFileFields } from './validate-public-form-file-fields.js';

const supplier = {
  name: 'supplier_application',
  label: 'Supplier application',
  fields: {
    company: { type: 'text', label: 'Company' },
    email: { type: 'email', label: 'Email' },
    certificate: { type: 'file', label: 'Certificate' },
    logo: { type: 'image', label: 'Logo' },
  },
};

const OPEN = { enabled: true, allowAnonymous: true, publicLink: '/forms/apply' };

const formOf = (fields: unknown[], sharing: Record<string, unknown> = OPEN, bucket = 'sections'): Record<string, unknown> => ({
  name: 'supplier_application.apply',
  object: 'supplier_application',
  type: 'simple',
  [bucket]: [{ name: 'about', fields }],
  sharing,
});

const stackOf = (form: Record<string, unknown>, objects: unknown = [supplier]) => ({ objects, forms: [form] });

describe('validatePublicFormFileFields — the stack rule the CLI commands run', () => {
  it('refuses a `{ field }` entry naming a file field on a public form', () => {
    const findings = validatePublicFormFileFields(stackOf(
      formOf([{ field: 'company' }, { field: 'certificate', required: true }]),
    ));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: PUBLIC_FORM_FILE_FIELD,
      where: 'form "supplier_application.apply"',
      path: 'forms[0].sections[0].fields[1]',
    });
    expect(findings[0].message).toContain('"certificate"');
  });

  it('refuses a bare field name, and every file field in a section, each at its own entry', () => {
    const findings = validatePublicFormFileFields(stackOf(
      formOf(['logo', 'company', 'certificate']),
    ));
    expect(findings.map((f) => f.path)).toEqual([
      'forms[0].sections[0].fields[0]',
      'forms[0].sections[0].fields[2]',
    ]);
  });

  it('refuses a file field in a later section and in the legacy `groups` bucket', () => {
    const form = formOf(['company']);
    (form.sections as unknown[]).push({ name: 'documents', fields: [{ field: 'certificate' }] });
    expect(validatePublicFormFileFields(stackOf(form)).map((f) => f.path))
      .toEqual(['forms[0].sections[1].fields[0]']);
    expect(validatePublicFormFileFields(stackOf(formOf(['certificate'], OPEN, 'groups')))
      .map((f) => f.path)).toEqual(['forms[0].groups[0].fields[0]']);
  });

  it('refuses on the form item a save writes, and reads no form out of the shapes a view held one in', () => {
    // [ADR-0159 D2] The item a save writes: the body at the top level, no
    // `config` wrapper. Under protocol 18 this was the flattened
    // `viewKind: 'form'` view item, its form under `config`.
    const findings = validatePublicFormFileFields(stackOf(formOf(['certificate'])));
    expect(findings.map((f) => f.path)).toEqual(['forms[0].sections[0].fields[0]']);
    // [ADR-0159 D7] The retired shapes: each is refused by the parse at its own
    // key, and none is a site of this rule.
    const { name: _name, object: _object, ...body } = formOf(['certificate']);
    const held = { ...body, data: { provider: 'object', object: 'supplier_application' } };
    expect(validatePublicFormFileFields({
      objects: [supplier],
      views: [
        { name: 'supplier_apply', viewKind: 'form', config: held },
        { name: 'supplier_views', form: held, formViews: { apply: held } },
      ],
    })).toEqual([]);
  });

  it('refuses every FILE_REFERENCE_TYPES type, and only those', () => {
    for (const type of FILE_REFERENCE_TYPES) {
      const object = { name: 'supplier_application', fields: { attachment: { type } } };
      const findings = validatePublicFormFileFields(stackOf(formOf(['attachment']), [object]));
      expect(findings, type).toHaveLength(1);
    }
    for (const type of ['text', 'textarea', 'url', 'json', 'lookup']) {
      const object = { name: 'supplier_application', fields: { attachment: { type } } };
      expect(validatePublicFormFileFields(stackOf(formOf(['attachment']), [object])), type)
        .toEqual([]);
    }
  });

  it('reads an object whose fields are a list', () => {
    const object = { name: 'supplier_application', fields: [{ name: 'certificate', type: 'file' }] };
    expect(validatePublicFormFileFields(stackOf(formOf(['certificate']), [object])))
      .toHaveLength(1);
  });

  it('resolves the object from the item\'s own `object`, the one binding a form item has', () => {
    // A form item declares no `data`; `object` alone names what it submits into.
    const form = formOf(['certificate']);
    expect(form.data).toBeUndefined();
    expect(validatePublicFormFileFields(stackOf(form))).toHaveLength(1);
    // An item naming no object resolves no field type, so nothing is judged.
    const { object: _object, ...unbound } = form;
    expect(validatePublicFormFileFields(stackOf(unbound))).toEqual([]);
  });

  it('passes a form that is not open to anonymous intake, whichever switch is off', () => {
    for (const sharing of [
      { ...OPEN, allowAnonymous: false },
      { ...OPEN, enabled: false },
      { enabled: true, allowAnonymous: true },
      { allowAnonymous: true, publicLink: '/forms/apply' },
    ]) {
      expect(validatePublicFormFileFields(stackOf(formOf(['certificate'], sharing))))
        .toEqual([]);
    }
  });

  it('passes a public form that declares no file field', () => {
    expect(validatePublicFormFileFields(stackOf(formOf(['company', { field: 'email' }]))))
      .toEqual([]);
  });

  it('does not judge a form whose object or field does not resolve', () => {
    expect(validatePublicFormFileFields(stackOf(formOf(['certificate']), []))).toEqual([]);
    expect(validatePublicFormFileFields(stackOf(formOf(['not_a_field'])))).toEqual([]);
  });

  it('is registered gating, on all three commands and on the publish gate for form writes', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validatePublicFormFileFields');
    expect(entry).toMatchObject({
      tier: 'gating',
      commands: ['validate', 'build', 'lint'],
      surfaces: ['cli', 'runtime-publish'],
      runtimeTypes: ['form'],
    });
  });
});

describe('the runtime publish gate on a form write', () => {
  const gate = (item: unknown) =>
    runRuntimeAuthoringRules({ type: 'form', item, context: { objects: [supplier] } });

  it('refuses the publish as an error at the field entry, resolving the type from the objects context', () => {
    const { errors } = gate(formOf([{ field: 'company' }, { field: 'certificate' }]));
    const finding = errors.find((e) => e.rule === PUBLIC_FORM_FILE_FIELD);
    expect(finding, JSON.stringify(errors)).toBeDefined();
    expect(finding!.path).toContain('sections[0].fields[1]');
  });

  it('admits the same form once the file field is off it', () => {
    const { errors } = gate(formOf([{ field: 'company' }, { field: 'email' }]));
    expect(errors.filter((e) => e.rule === PUBLIC_FORM_FILE_FIELD)).toEqual([]);
  });
});

describe('the object a form submits into is the item\'s own `object`', () => {
  const source = readFileSync(new URL('./validate-public-form-file-fields.ts', import.meta.url), 'utf8');

  it('asks the doors\' own function whether a form is open, and keeps no retyped rung order', () => {
    // Openness is `anonymousFormIntakeSlug`, the function the anonymous doors
    // answer with. The object is `form.object`: a form item has one binding, so
    // there is no rung order to retype and no view-held candidate to enumerate.
    expect(source).toMatch(/anonymousFormIntakeSlug \} from '@objectstack\/spec\/ui'/);
    expect(source).not.toContain('candidateObjectName');
    expect(source).not.toContain('viewObjectName');
    expect(source).not.toContain('anonymousFormIntakeCandidates');
  });
});

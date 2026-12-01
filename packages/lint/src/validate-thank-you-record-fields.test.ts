// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Ruling B on #28005: a form's thank-you panel may name, as
// `{{record.field_name}}`, only a field the engine generates on insert
// (`RUNTIME_OWNED_FIELD_TYPES`). Pins the stack rule the three CLI commands run,
// the runtime publish gate on `form` and `page` writes, and that the admitted
// set is the spec's one set and no list of this rule's own.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { RUNTIME_OWNED_FIELD_TYPES } from '@objectstack/spec/data';

import { AUTHORING_RULES } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { THANK_YOU_RECORD_FIELD, validateThankYouRecordFields } from './validate-thank-you-record-fields.js';

const support = {
  name: 'support_case',
  label: 'Support case',
  fields: {
    case_number: { type: 'autonumber', label: 'Case number', autonumberFormat: 'CASE-{0000}' },
    subject: { type: 'text', label: 'Subject' },
    priority_score: { type: 'formula', label: 'Priority score', expression: '1' },
  },
};

const panel = (message: string) => ({ kind: 'thank-you', title: 'Thank you', message });

/** [ADR-0159 D2] A `forms[]` item: bound by its own `object`, its body at the top level. */
const formOf = (message: string, key = 'intake'): Record<string, unknown> => ({
  name: `support_case.${key}`,
  object: 'support_case',
  type: 'simple',
  sections: [{ name: 'about', fields: ['subject'] }],
  submitBehavior: panel(message),
});

const stackOf = (form: Record<string, unknown>, objects: unknown = [support]) => ({ objects, forms: [form] });

describe('validateThankYouRecordFields — the stack rule the CLI commands run', () => {
  it('admits an autonumber field', () => {
    expect(validateThankYouRecordFields(stackOf(
      formOf('Your case number is {{record.case_number}}.'),
    ))).toEqual([]);
  });

  it('refuses a text field, naming the field, its type and the reason', () => {
    const findings = validateThankYouRecordFields(stackOf(
      formOf('We got {{record.subject}} as {{record.case_number}}'),
    ));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: THANK_YOU_RECORD_FIELD,
      where: 'form "support_case.intake"',
      path: 'forms[0].submitBehavior',
    });
    expect(findings[0].message).toContain('{{record.subject}}');
    expect(findings[0].message).toContain('a text field');
    expect(findings[0].message).toContain('hook');
  });

  it('refuses a formula field the same way', () => {
    const findings = validateThankYouRecordFields(stackOf(formOf('{{record.priority_score}}')));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('{{record.priority_score}}');
    expect(findings[0].message).toContain('a formula field');
  });

  it('refuses a name the object does not declare, and an injected system column', () => {
    const findings = validateThankYouRecordFields(stackOf(
      formOf('{{record.no_such_field}} {{record.created_at}} {{record.id}}'),
    ));
    expect(findings.map((f) => f.message.match(/is (.*?)\. A thank-you/)?.[1])).toEqual([
      'not a field the object declares',
      expect.stringContaining('a system column'),
      expect.stringContaining('a system column'),
    ]);
  });

  it('reads the title as well as the message, each name once', () => {
    const form = formOf('{{record.subject}}');
    (form.submitBehavior as Record<string, unknown>).title = 'Re: {{record.subject}}';
    expect(validateThankYouRecordFields(stackOf(form))).toHaveLength(1);
  });

  it('judges every shape a form is written in, public or not', () => {
    const bad = formOf('{{record.subject}}');
    // A `forms[]` item, where an app authors a form from protocol 19.
    expect(validateThankYouRecordFields(stackOf(bad)).map((f) => f.path))
      .toEqual(['forms[0].submitBehavior']);
    // A `views[]` entry that is a bare form view (a raw source `os lint` reads).
    const { name: _name, object: _object, ...body } = bad;
    const bare = { name: 'v', data: { provider: 'object', object: 'support_case' }, ...body };
    expect(validateThankYouRecordFields({ objects: [support], views: [bare] }).map((f) => f.path))
      .toEqual(['views[0].submitBehavior']);
    const open = { ...bad, sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/case' } };
    expect(validateThankYouRecordFields(stackOf(open))).toHaveLength(1);
    // [ADR-0159 D7] The shapes a view held a form in are no site: the parse
    // refuses each at its own key.
    expect(validateThankYouRecordFields({
      objects: [support],
      views: [
        { name: 'v', viewKind: 'form', config: { ...body, data: bare.data } },
        { name: 'case_views', form: { ...body, data: bare.data }, formViews: { intake: { ...body, data: bare.data } } },
      ],
    })).toEqual([]);
  });

  it('resolves the object from the record\'s own `object` when the form names no `data`', () => {
    // A form item declares no `data` at all: `object` is its one binding.
    expect(validateThankYouRecordFields(stackOf(formOf('{{record.subject}}')))).toHaveLength(1);
    // The bare form view resolves the same way when it carries no `data`.
    const { name: _name, ...body } = formOf('{{record.subject}}');
    expect(validateThankYouRecordFields({ objects: [support], views: [{ name: 'v', ...body }] })).toHaveLength(1);
  });

  it('reads an object whose fields are a list', () => {
    const object = { name: 'support_case', fields: [{ name: 'subject', type: 'text' }] };
    expect(validateThankYouRecordFields(stackOf(formOf('{{record.subject}}'), [object])))
      .toHaveLength(1);
  });

  it('does not judge a panel with no token, another kind, or an object outside the stack', () => {
    expect(validateThankYouRecordFields(stackOf(formOf('Thanks!')))).toEqual([]);
    const redirect = { ...formOf(''), submitBehavior: { kind: 'redirect', url: '/t/{{record.subject}}' } };
    expect(validateThankYouRecordFields(stackOf(redirect))).toEqual([]);
    expect(validateThankYouRecordFields(stackOf(formOf('{{record.subject}}'), []))).toEqual([]);
  });

  it('judges a page object-form panel against its objectName', () => {
    const page = {
      name: 'case_page',
      type: 'app',
      regions: [{
        name: 'main',
        components: [{
          id: 'intake',
          type: 'object-form',
          properties: { objectName: 'support_case', mode: 'create', submitBehavior: panel('{{record.subject}}') },
        }],
      }],
    };
    const findings = validateThankYouRecordFields({ objects: [support], pages: [page] });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      where: 'page "case_page" · object-form "intake"',
      path: 'pages[0].regions[0].components[0].properties.submitBehavior',
    });
    const ok = structuredClone(page);
    ok.regions[0].components[0].properties.submitBehavior = panel('{{record.case_number}}');
    expect(validateThankYouRecordFields({ objects: [support], pages: [ok] })).toEqual([]);
  });

  it('is registered gating, on all three commands and on the publish gate for form and page writes', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateThankYouRecordFields');
    expect(entry).toMatchObject({
      tier: 'gating',
      commands: ['validate', 'build', 'lint'],
      surfaces: ['cli', 'runtime-publish'],
      runtimeTypes: ['form', 'page'],
    });
  });
});

describe('the admitted set is RUNTIME_OWNED_FIELD_TYPES, the one source', () => {
  it('in production it is the spec set itself', () => {
    expect([...RUNTIME_OWNED_FIELD_TYPES]).toContain('autonumber');
    const stack = stackOf(formOf('{{record.case_number}}'));
    expect(validateThankYouRecordFields(stack)).toEqual(validateThankYouRecordFields(stack, RUNTIME_OWNED_FIELD_TYPES));
  });

  it('widening the set (a test double) admits the new type with no other edit', () => {
    const stack = stackOf(formOf('{{record.priority_score}}'));
    expect(validateThankYouRecordFields(stack)).toHaveLength(1);
    const widened = new Set([...RUNTIME_OWNED_FIELD_TYPES, 'formula']);
    expect(validateThankYouRecordFields(stack, widened)).toEqual([]);
  });

  it('the rule source spells no field type of its own', () => {
    const source = readFileSync(new URL('./validate-thank-you-record-fields.ts', import.meta.url), 'utf8');
    expect(source).toContain("import { RUNTIME_OWNED_FIELD_TYPES } from '@objectstack/spec/data';");
    expect(source).toMatch(/thankYouRecordFieldNames \} from '@objectstack\/spec\/ui'/);
    expect(source).not.toMatch(/'autonumber'|"autonumber"/);
  });
});

describe('the runtime publish gate', () => {
  it('refuses a form write naming a text field, resolving the type from the objects context', () => {
    const { errors } = runRuntimeAuthoringRules({
      type: 'form',
      item: formOf('{{record.subject}}'),
      context: { objects: [support] },
    });
    const finding = errors.find((e) => e.rule === THANK_YOU_RECORD_FIELD);
    expect(finding, JSON.stringify(errors)).toBeDefined();
    expect(finding!.path).toContain('submitBehavior');
  });

  it('admits the same form naming the autonumber field', () => {
    const { errors } = runRuntimeAuthoringRules({
      type: 'form',
      item: formOf('{{record.case_number}}'),
      context: { objects: [support] },
    });
    expect(errors.filter((e) => e.rule === THANK_YOU_RECORD_FIELD)).toEqual([]);
  });
});

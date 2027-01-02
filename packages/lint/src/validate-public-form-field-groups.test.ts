// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #48067: a form open to anonymous intake whose section names a field group is
// refused, with the group's fields to write instead. Both anonymous doors read
// `sections[].fields` only, so such a section is served empty. Pins the stack
// rule the CLI commands run and the runtime publish gate on a `form` write.

import { describe, expect, it } from 'vitest';

import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  PUBLIC_FORM_FILE_FIELD,
  PUBLIC_FORM_SECTION_GROUP,
  validatePublicFormFileFields,
} from './validate-public-form-file-fields.js';

const inquiry = {
  name: 'site_inquiry',
  label: 'Inquiry',
  fieldGroups: [
    { key: 'request', label: 'Request' },
    { key: 'internal', label: 'Internal' },
  ],
  fields: {
    name: { type: 'text', label: 'Name' },
    company: { type: 'text', label: 'Company', group: 'request' },
    message: { type: 'textarea', label: 'Message', required: true, group: 'request' },
    attachment: { type: 'file', label: 'Attachment', group: 'request' },
    account: { type: 'lookup', reference: 'account', label: 'Account', group: 'request' },
    score: { type: 'number', label: 'Score', hidden: true, group: 'request' },
    owner_id: { type: 'user', label: 'Owner', group: 'internal' },
  },
};

const OPEN = { enabled: true, allowAnonymous: true, publicLink: '/forms/inquiry' };

const formOf = (sections: unknown[], sharing: Record<string, unknown> = OPEN, bucket = 'sections') => ({
  name: 'site_inquiry.public',
  object: 'site_inquiry',
  type: 'simple',
  [bucket]: sections,
  sharing,
});

const ABOUT = { name: 'about', fields: ['name'] };
const judge = (form: Record<string, unknown>, objects: unknown[] = [inquiry], rest: Record<string, unknown> = {}) =>
  validatePublicFormFileFields({ objects, forms: [form], ...rest });

describe('a public form section that names a field group', () => {
  it('is refused, naming the form, the section and the group', () => {
    const findings = judge(formOf([ABOUT, { group: 'request' }]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: PUBLIC_FORM_SECTION_GROUP,
      where: 'form "site_inquiry.public"',
      path: 'forms[0].sections[1].group',
    });
    expect(findings[0].message).toContain('/forms/inquiry');
    expect(findings[0].message).toContain('section 2 names the field group "request"');
  });

  it('lists the fields a visitor can fill in, in the order of the group, ready to copy', () => {
    // `attachment` is a file, `account` a lookup and `score` hidden: none of them is offered.
    expect(judge(formOf([{ group: 'request' }]))[0].hint).toContain("`fields: ['company', 'message']`");
  });

  it('accepts the form once the listed fields stand in place of the group', () => {
    expect(judge(formOf([ABOUT, { label: 'Request', fields: ['company', 'message'] }]))).toEqual([]);
  });

  it('follows the own field list of a group, and a field an extension adds to it', () => {
    const listed = { ...inquiry, fieldGroups: [{ key: 'request', label: 'Request', fields: ['message', 'company'] }] };
    expect(judge(formOf([{ group: 'request' }]), [listed])[0].hint).toContain("`fields: ['message', 'company']`");
    const extension = { extend: 'site_inquiry', fields: { budget: { type: 'number', label: 'Budget', group: 'request' } } };
    expect(judge(formOf([{ group: 'request' }]), [inquiry], { objectExtensions: [extension] })[0].hint)
      .toContain("`fields: ['company', 'message', 'budget']`");
  });

  it('offers no field a visitor cannot fill in, and every one they can', () => {
    const group = 'request';
    const object = {
      ...inquiry,
      fields: {
        plain: { type: 'text', group },
        required: { type: 'email', required: true, group },
        picked: { type: 'select', options: [{ label: 'A', value: 'a' }], group },
        formula: { type: 'formula', expression: 'record.plain', group },
        rollup: { type: 'summary', group },
        number: { type: 'autonumber', group },
        read_only: { type: 'text', readonly: true, group },
        system: { type: 'text', system: true, group },
        hidden: { type: 'text', hidden: true, group },
        file: { type: 'file', group },
        image: { type: 'image', group },
        lookup: { type: 'lookup', reference: 'account', group },
        parent: { type: 'master_detail', reference: 'account', group },
        person: { type: 'user', group },
        owner_id: { type: 'text', group },
        created_at: { type: 'datetime', group },
      },
    };
    expect(judge(formOf([{ group }]), [object])[0].hint).toContain("`fields: ['plain', 'required', 'picked']`");

    const { plain: _p, required: _r, picked: _k, ...rest } = object.fields;
    expect(judge(formOf([{ group }]), [{ ...object, fields: rest }])[0].hint).toContain('Remove this section');
  });

  it('says to remove the section when no field of the group can be filled in', () => {
    expect(judge(formOf([{ group: 'internal' }]))[0].hint).toContain('Remove this section');
  });

  it('is refused without the list where the group or the object is not in the stack', () => {
    for (const findings of [judge(formOf([{ group: 'nowhere' }])), judge(formOf([{ group: 'request' }]), [])]) {
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(PUBLIC_FORM_SECTION_GROUP);
      expect(findings[0].hint).toContain('`fields: [...]`');
    }
  });

  it('is refused under the legacy `groups` key too, and once for each section', () => {
    expect(judge(formOf([{ group: 'request' }, ABOUT, { group: 'internal' }], OPEN, 'groups')).map((f) => f.path))
      .toEqual(['forms[0].groups[0].group', 'forms[0].groups[2].group']);
  });

  it('leaves the file field rule as it was, side by side', () => {
    expect(judge(formOf([{ fields: ['attachment'] }, { group: 'request' }])).map((f) => f.rule))
      .toEqual([PUBLIC_FORM_FILE_FIELD, PUBLIC_FORM_SECTION_GROUP]);
  });
});

describe('a form no visitor can open', () => {
  it.each([
    ['has no sharing', undefined],
    ['is switched off', { ...OPEN, enabled: false }],
    ['asks for a sign-in', { ...OPEN, allowAnonymous: false }],
    ['has no link', { enabled: true, allowAnonymous: true }],
  ])('may name a group when it %s', (_label, sharing) => {
    const { sharing: _open, ...form } = formOf([{ group: 'request' }]);
    expect(judge(sharing ? { ...form, sharing } : form)).toEqual([]);
  });
});

describe('the doors', () => {
  const form = formOf([ABOUT, { group: 'request' }]);

  it.each(['validate', 'build', 'lint'] as const)('os %s refuses it', (command) => {
    const stack = { objects: [inquiry], forms: [form] };
    const errors = runAuthoringRules(command, { normalized: stack, parsed: stack })
      .filter((f) => f.rule === PUBLIC_FORM_SECTION_GROUP);
    expect(errors).toHaveLength(1);
    expect(errors[0].severity).toBe('error');
  });

  it('the publish gate refuses the form write, with the fields read from its objects context', () => {
    const { errors } = runRuntimeAuthoringRules({ type: 'form', item: form, context: { objects: [inquiry] } });
    const finding = errors.find((e) => e.rule === PUBLIC_FORM_SECTION_GROUP);
    expect(finding, JSON.stringify(errors)).toBeDefined();
    expect(finding!.hint).toContain("`fields: ['company', 'message']`");
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#21500] An object's forms are each served whole, under their own name, over
// a real boot — no form is collapsed into another that looks like it, and no
// form is promoted over another.
//
// ## Where this probe came from
//
// HotCRM's `crm_lead` container (objectstack-ai/hotcrm `0b2a9d4`,
// `src/sales/views/lead.view.ts`) authored, on protocol 18, a default `form` of
// type `simple` with no top-level `label`, a tabbed `formViews.detail_form`,
// and among its other named forms `formViews.web_to_lead` of type `simple`,
// also unlabelled. Measured at `origin/main` `85e29b8858`, the object door
// served `crm_lead.detail_form` flagged as the default and `crm_lead.web_to_lead`,
// and no item carried the default `form` at all: the container expansion
// collapsed the default `form` into the named form whose `{ type, label,
// columns }` signature it shared, then stamped the default on the FIRST named
// form.
//
// ## On protocol 19 (ADR-0159)
//
// A form is its own metadata type, authored under `forms:` and named
// `OBJECT.KEY`; a `view` holds lists only, and a form item carries no
// `isDefault` (the record create and edit form is the object's `fieldGroups`).
// So the same three forms are authored here as `form` items and read through
// `GET /api/v1/meta/form`. What the probe still pins is the
// defect's observable half: every authored form is served under its own name
// with its own content (the default form's `intake` section is never lost into
// `web_to_lead`), none carries a default flag, and the view door serves no form
// at all. The two-form shape and the `crm_account` control are kept so the probe
// cannot pass by serving one fixed answer. The protocol-18 container shape
// itself is refused at parse, naming the `forms:` move; the last case pins that
// refusal, so the old fixture cannot come back as a silent pass.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack, defineForm } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

interface FormRow {
  name: string;
  object?: string;
  type?: string;
  isDefault?: boolean;
  sections?: Array<{ name?: string }>;
}

interface ViewRow {
  name: string;
  viewKind?: string;
}

/** The default form's one section — the content only `crm_lead.form` authors. */
const DEFAULT_FORM_SECTION = 'intake';

const defaultForm = {
  type: 'simple',
  sections: [{
    name: DEFAULT_FORM_SECTION,
    label: 'Intake',
    columns: 2,
    fields: [{ field: 'name' }, { field: 'need_type' }, { field: 'estimated_amount' }],
  }],
} as const;
const detailForm = {
  type: 'tabbed',
  sections: [
    { name: 'general', label: 'General', fields: [{ field: 'name' }, { field: 'email' }] },
    { name: 'address', label: 'Address', fields: [{ field: 'street' }] },
  ],
} as const;
const webToLead = {
  type: 'simple',
  sections: [{ name: 'contact_us', label: 'Contact us', fields: [{ field: 'name' }, { field: 'email' }] }],
} as const;

const object = (name: string) => ObjectSchema.create({
  name,
  label: name,
  pluralLabel: name,
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    email: Field.text({ label: 'Email' }),
    street: Field.text({ label: 'Street' }),
    need_type: Field.text({ label: 'Need Type' }),
    estimated_amount: Field.number({ label: 'Estimated Amount' }),
  },
});

const manifest = {
  id: 'com.example.dogfood-default-form',
  namespace: 'crm',
  version: '0.0.1',
  type: 'app',
  name: 'Default form fixture',
  engines: { protocol: '^19' },
} as const;

/** A `form` item of `obj` named `obj.key` with `body`. */
const form = (obj: string, key: string, body: Record<string, unknown>) =>
  defineForm({ name: `${obj}.${key}`, object: obj, ...body } as Parameters<typeof defineForm>[0]);

const fixture = defineStack({
  manifest,
  objects: [object('crm_lead'), object('crm_contact'), object('crm_account')],
  // One list, so the view door's answer for `crm_lead` is not empty by accident.
  views: [{ object: 'crm_lead', list: { type: 'grid', label: 'All', data: { provider: 'object', object: 'crm_lead' }, columns: ['name'] } }],
  forms: [
    // HotCRM's form family: the former default form, a tabbed form, and a form
    // of the former default form's own type.
    form('crm_lead', 'form', defaultForm),
    form('crm_lead', 'detail_form', detailForm),
    form('crm_lead', 'web_to_lead', webToLead),
    // Two forms of different types and nothing else.
    form('crm_contact', 'form', defaultForm),
    form('crm_contact', 'detail_form', detailForm),
    // The control: one form.
    form('crm_account', 'form', detailForm),
  ],
} as Parameters<typeof defineStack>[0]);

describe('dogfood: an object\'s forms are each served whole under their own name (#21500)', () => {
  let stack: VerifyStack;
  let token: string;

  beforeAll(async () => {
    stack = await bootStack(fixture);
    token = await stack.signIn();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  /**
   * The form items of `obj` that `GET /api/v1/meta/form` serves, in served
   * order. The list is read whole and narrowed by each item's own `object`:
   * the list's `?object=` filter is read for the `view` type only.
   */
  const formItems = async (obj: string): Promise<FormRow[]> => {
    const res = await stack.apiAs(token, 'GET', '/meta/form');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items?: FormRow[] } | FormRow[];
    const rows = Array.isArray(body) ? body : (body.items ?? []);
    return rows.filter((r) => r.object === obj);
  };
  const sectionsOf = (rows: FormRow[], name: string) =>
    (rows.find((r) => r.name === name)?.sections ?? []).map((s) => s.name);
  const defaults = (rows: FormRow[]) => rows.filter((r) => r.isDefault === true);

  it('an object with a former default form and two named forms serves all three, each with its own content', async () => {
    const rows = await formItems('crm_lead');
    // Every authored form is served: the former default and both named ones.
    expect(rows.map((r) => r.name).sort()).toEqual(
      ['crm_lead.detail_form', 'crm_lead.form', 'crm_lead.web_to_lead'],
    );
    // The former default form's content is its own — never folded into the
    // `simple` form that shares its signature — and each other form keeps its own.
    expect(sectionsOf(rows, 'crm_lead.form')).toEqual([DEFAULT_FORM_SECTION]);
    expect(sectionsOf(rows, 'crm_lead.web_to_lead')).toEqual(['contact_us']);
    expect(sectionsOf(rows, 'crm_lead.detail_form')).toEqual(['general', 'address']);
    // No form is promoted to a default: a form item carries none.
    expect(defaults(rows).map((r) => r.name)).toEqual([]);
  });

  it('an object with two forms of different types serves both, each with its own content', async () => {
    const rows = await formItems('crm_contact');
    expect(rows.map((r) => r.name).sort()).toEqual(['crm_contact.detail_form', 'crm_contact.form']);
    expect(sectionsOf(rows, 'crm_contact.form')).toEqual([DEFAULT_FORM_SECTION]);
    expect(sectionsOf(rows, 'crm_contact.detail_form')).toEqual(['general', 'address']);
    expect(defaults(rows).map((r) => r.name)).toEqual([]);
  });

  it('control: an object with one form serves that form with its content', async () => {
    const rows = await formItems('crm_account');
    expect(rows.map((r) => r.name)).toEqual(['crm_account.form']);
    expect(sectionsOf(rows, 'crm_account.form')).toEqual(['general', 'address']);
    expect(defaults(rows).map((r) => r.name)).toEqual([]);
  });

  it('the view door serves the object\'s list and no form', async () => {
    const res = await stack.apiAs(token, 'GET', '/meta/view?object=crm_lead');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items?: ViewRow[] } | ViewRow[];
    const rows = Array.isArray(body) ? body : (body.items ?? []);
    // Positive control: the list is served, so the door answered for this object.
    expect(rows.map((r) => r.name)).toContain('crm_lead.default');
    expect(rows.filter((r) => r.viewKind !== 'list').map((r) => r.name)).toEqual([]);
  });

  it('the protocol-18 container (a default `form` plus `formViews`) is refused at parse, naming the `forms:` move', () => {
    let refusal: unknown;
    try {
      defineStack({
        manifest,
        objects: [object('crm_lead')],
        views: [{ object: 'crm_lead', form: defaultForm, formViews: { detail_form: detailForm, web_to_lead: webToLead } }],
      } as unknown as Parameters<typeof defineStack>[0]);
    } catch (error) {
      refusal = error;
    }
    const e = refusal as { code?: string; status?: number; issues?: Array<{ path: PropertyKey[]; message: string }> };
    expect({ code: e?.code, status: e?.status }).toEqual({ code: 'STACK_SCHEMA_INVALID', status: 422 });
    const issues = (e.issues ?? []).map((i) => ({ path: i.path.join('.'), message: i.message }));
    // Each held form is refused by its own key, and each refusal names the `forms:` move.
    expect(issues.map((i) => i.path).sort()).toEqual(['views.0.form', 'views.0.formViews']);
    for (const issue of issues) expect(issue.message).toContain('`forms:`');
  });
});

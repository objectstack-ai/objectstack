// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44830 — the declared rows of an email template's variables and
 * sender, drawn over the served schema.
 *
 * Both keys were drawn from the schema, which names their boxes in English
 * only. They now have declared rows, which a translation names. Pins:
 *  - each box and each kind of value is drawn with the form's own words;
 *  - the kinds of value offered are those the schema takes;
 *  - what the rows write passes the save door's schema;
 *  - a sender that was filled in and emptied again leaves no half entry.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@object-ui/plugin-detail';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { z } from 'zod';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { SchemaForm } from './SchemaForm';

afterEach(cleanup);

type Json = Record<string, unknown>;

const DOOR = getMetadataTypeSchema('email_template')!;
const SCHEMA = z.toJSONSchema(DOOR, { unrepresentable: 'any' });
const TEMPLATE = { name: 'ops.welcome', label: 'Welcome', subject: 'Welcome', bodyHtml: '<p>Hi</p>' };

function renderTemplate(value: Json) {
  const onChange = vi.fn();
  render(
    <SchemaForm schema={SCHEMA as never} form={METADATA_FORM_REGISTRY.email_template as never} value={value} onChange={onChange} />,
  );
  return () => onChange.mock.calls.at(-1)![0] as Json;
}

describe('the email template form over the served schema (objectstack#44830)', () => {
  it('⭐ a variable is drawn with the words of the form, kind of value included', () => {
    renderTemplate({ ...TEMPLATE, variables: [{ name: 'user.active', type: 'boolean', required: true }] });
    fireEvent.click(screen.getByText(/user\.active/));
    expect(screen.getByText('As written between the braces, such as user.name.')).toBeInTheDocument();
    expect(screen.getByText('Refuse to send while this value is missing.')).toBeInTheDocument();
    expect(screen.getByText('Yes or no')).toBeInTheDocument();
  });

  it('the kinds of value the form offers are the kinds the schema takes', () => {
    const rows = METADATA_FORM_REGISTRY.email_template.sections!.flatMap((s) => s.fields) as Array<{ field: string; fields?: Array<{ field: string; options?: Array<{ value: string }> }> }>;
    const offered = rows.find((r) => r.field === 'variables')!.fields!.find((r) => r.field === 'type')!.options!.map((o) => o.value);
    const taken = (SCHEMA as { properties: Record<string, { items: { properties: Record<string, { enum: string[] }> } }> }).properties.variables.items.properties.type.enum;
    expect([...offered].sort()).toEqual([...taken].sort());
  });

  it('⭐ a sender written in the rows passes the save door', () => {
    const last = renderTemplate({ ...TEMPLATE, fromOverride: { address: 'sales@acme.com' } });
    fireEvent.change(screen.getByLabelText(/^Sender name/), { target: { value: 'Acme Sales' } });
    expect(last().fromOverride).toEqual({ name: 'Acme Sales', address: 'sales@acme.com' });
    expect(DOOR.safeParse(last()).success).toBe(true);
  });

  it('⭐ a sender emptied again is left out, so the template still saves', () => {
    const last = renderTemplate({ ...TEMPLATE, fromOverride: { address: 'sales@acme.com' } });
    fireEvent.change(screen.getByLabelText(/^Email address/), { target: { value: '' } });
    expect(last()).not.toHaveProperty('fromOverride');
    expect(DOOR.safeParse(last()).success).toBe(true);
  });
});

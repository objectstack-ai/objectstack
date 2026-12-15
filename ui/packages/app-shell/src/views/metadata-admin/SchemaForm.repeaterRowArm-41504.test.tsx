// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41504 — a repeater row renders against ITS OWN union member.
 *
 * The repeater resolved a union item schema against the first row only and
 * drew every row from that one member, so a mixed app navigation menu (object
 * / page / url … entries) showed the first entry's inputs on every row. Pinned
 * here, on the card layout a `type: 'repeater'` row gets with no enumerated
 * sub-fields (the app form's `navigation`):
 *
 *  1. two rows on two members each show only their own member's inputs, and
 *     the discriminator's control offers every member;
 *  2. a sub-field's `visibleWhen` is judged against its own row;
 *  3. a derived sub-field, and what it nests, shows no schema `.describe()`
 *     prose as help;
 *  4. an unset optional object sub-field draws no required marker for the
 *     sub-fields it requires;
 *  5. moving a filled row to another member keeps only the keys the new
 *     member declares, so a closed member accepts the row;
 *  6. the discriminator is the first input of a union row.
 */

import { useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { NavigationItemSchema } from '@objectstack/spec/ui';
import { SchemaForm } from './SchemaForm';
// The form reaches both behind dynamic imports (the tool-binding widget, the
// CEL condition builder); paid here at collection, never inside a case's clock.
import '@objectstack/metadata-core';
import '@objectstack/lint';

afterEach(cleanup);

const DEV_PROSE = 'Resolved through translateApp at the /meta boundary';
const NESTED_PROSE = 'Binds one same-origin API endpoint';

const navItems = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'type', 'objectName'],
      properties: {
        id: { type: 'string', title: 'ID' },
        type: { type: 'string', const: 'object', title: 'Type' },
        objectName: { type: 'string', title: 'Object' },
        recordMode: {
          type: 'string',
          enum: ['view', 'edit'],
          title: 'Record Mode',
          visibleWhen: "data.recordId != ''",
        },
        recordId: { type: 'string', title: 'Record ID' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'type', 'url'],
      properties: {
        id: { type: 'string', title: 'ID' },
        type: { type: 'string', const: 'url', title: 'Type' },
        url: { type: 'string', title: 'URL', description: DEV_PROSE },
        dataSource: {
          type: 'object',
          title: 'Data Source',
          required: ['provider', 'read'],
          properties: {
            provider: { type: 'string', title: 'Provider', description: NESTED_PROSE },
            read: {
              type: 'object',
              title: 'Read',
              required: ['url'],
              properties: { url: { type: 'string', title: 'Read URL' } },
            },
          },
        },
      },
    },
  ],
};

const schema = {
  type: 'object',
  properties: { navigation: { type: 'array', items: navItems } },
};

const form = {
  sections: [{ label: 'Navigation', fields: [{ field: 'navigation', type: 'repeater' }] }],
} as never;

function Harness({
  initial,
  formSchema = schema,
  onValue,
}: {
  initial: Array<Record<string, unknown>>;
  formSchema?: Record<string, unknown>;
  onValue?: (v: Record<string, unknown>) => void;
}) {
  const [val, setVal] = useState<Record<string, unknown>>({ navigation: initial });
  return (
    <SchemaForm
      schema={formSchema as never}
      form={form}
      value={val}
      onChange={(v) => { setVal(v); onValue?.(v); }}
    />
  );
}

/**
 * The page and group members of an app navigation entry as `GET /meta/types`
 * serves them: closed objects, `type` pinned per member, `id` / `label` shared.
 */
const pageGroupSchema = {
  type: 'object',
  properties: {
    navigation: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'type', 'pageName'],
            properties: {
              id: { type: 'string', title: 'ID' },
              label: { type: 'string', title: 'Label' },
              type: { type: 'string', const: 'page', title: 'Type' },
              pageName: { type: 'string', title: 'Page Name' },
              params: { type: 'object', title: 'Params', additionalProperties: {} },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'type', 'children'],
            properties: {
              id: { type: 'string', title: 'ID' },
              label: { type: 'string', title: 'Label' },
              type: { type: 'string', const: 'group', title: 'Type' },
              expanded: { type: 'boolean', title: 'Expanded', default: true },
              children: { type: 'array', title: 'Children', items: { type: 'object' } },
            },
          },
        ],
      },
    },
  },
};

/** Pick `option` in the row's discriminator select (a Radix combobox). */
function pickKind(row: HTMLElement, option: string) {
  const trigger = within(row).getByRole('combobox', { name: /^Type/ });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const listbox = screen.getByRole('listbox');
  fireEvent.click(within(listbox).getByRole('option', { name: option }));
}

/** Open card row `n` (1-based) and return its body. */
function openRow(n: number): HTMLElement {
  const toggle = screen.getByRole('button', { name: new RegExp(`^#${n}\\b`) });
  fireEvent.click(toggle);
  return toggle.closest('div.rounded-md') as HTMLElement;
}

const labels = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('label')).map((l) => l.textContent?.replace('*', '').trim());

describe('repeater rows resolve their own union member (objectstack#41504)', () => {
  it('row 0 on member A and row 1 on member B each show only their own inputs', () => {
    render(
      <Harness
        initial={[
          { id: 'accounts', type: 'object', objectName: 'account' },
          { id: 'docs', type: 'url', url: 'https://example.com' },
        ]}
      />,
    );
    const first = labels(openRow(1));
    expect(first).toEqual(expect.arrayContaining(['ID', 'Type', 'Object']));
    expect(first).not.toContain('URL');
    expect(first).not.toContain('Data Source');

    const second = labels(openRow(2));
    expect(second).toEqual(expect.arrayContaining(['ID', 'Type', 'URL', 'Data Source']));
    expect(second).not.toContain('Object');
    expect(second).not.toContain('Record ID');
  });

  it('a new, empty row renders the first member', () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x' }]} />);
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    const body = screen.getByRole('button', { name: /^#2\b/ }).closest('div.rounded-md') as HTMLElement;
    expect(labels(body)).toEqual(expect.arrayContaining(['ID', 'Type', 'Object']));
    expect(labels(body)).not.toContain('URL');
  });

  it("evaluates a sub-field's visibleWhen against its own row", () => {
    render(
      <Harness
        initial={[
          { id: 'a', type: 'object', objectName: 'account', recordId: 'r1' },
          { id: 'b', type: 'object', objectName: 'account', recordId: '' },
        ]}
      />,
    );
    expect(labels(openRow(1))).toContain('Record Mode');
    expect(labels(openRow(2))).not.toContain('Record Mode');
  });

  it('shows no schema .describe() prose as help on a derived row sub-field', () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x' }]} />);
    openRow(1);
    expect(screen.queryByText(DEV_PROSE)).toBeNull();
    // Nor does a sub-field of an object sub-field (the nested Data Source form).
    expect(screen.getByText('Provider')).toBeInTheDocument();
    expect(screen.queryByText(NESTED_PROSE)).toBeNull();
  });

  it('an unset optional object sub-field draws no required markers; a required row key does', () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x' }]} />);
    const body = openRow(1);
    const group = within(body).getByRole('group', { name: /Data Source/ });
    expect(group.querySelectorAll('[data-required-marker="true"]').length).toBe(0);
    // The row's own required keys keep their marker (required, no default).
    const urlLabel = Array.from(body.querySelectorAll('label')).find((l) => l.textContent?.startsWith('URL'));
    expect(urlLabel?.querySelector('[data-required-marker="true"]')).not.toBeNull();
  });

  it('a filled optional object sub-field draws its required markers again', () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x', dataSource: { provider: 'api' } }]} />);
    const body = openRow(1);
    const group = within(body).getByRole('group', { name: /Data Source/ });
    expect(group.querySelectorAll('[data-required-marker="true"]').length).toBeGreaterThan(0);
  });

  it('moving a filled page row to group keeps only the keys the group member declares', () => {
    let emitted: Record<string, unknown> | undefined;
    render(
      <Harness
        formSchema={pageGroupSchema}
        onValue={(v) => { emitted = v; }}
        initial={[{ id: 'home', label: 'Home', type: 'page', pageName: 'home_page', params: { tab: 'a' } }]}
      />,
    );
    const body = openRow(1);
    expect(labels(body)).toEqual(expect.arrayContaining(['Page Name']));
    pickKind(body, 'group');

    const row = (emitted?.navigation as Array<Record<string, unknown>>)[0];
    expect(row).toEqual({ id: 'home', label: 'Home', type: 'group' });
    // The group's own inputs are drawn, the page's are gone.
    const after = labels(screen.getByRole('button', { name: /^#1\b/ }).closest('div.rounded-md') as HTMLElement);
    expect(after).toEqual(expect.arrayContaining(['Children']));
    expect(after).not.toContain('Page Name');
    // The closed contract accepts the row once the author adds the children a
    // group requires; the page keys it carried before would be refused.
    expect(NavigationItemSchema.safeParse({ ...row, children: [] }).success).toBe(true);
    const stale = NavigationItemSchema.safeParse({ ...row, pageName: 'home_page', params: { tab: 'a' }, children: [] });
    expect(stale.success).toBe(false);
  });

  it('draws the discriminator first in a union row', () => {
    render(<Harness initial={[{ id: 'accounts', type: 'object', objectName: 'account' }]} />);
    expect(labels(openRow(1))[0]).toBe('Type');
    // The row's summary still names the entry, not its kind.
    expect(screen.getByRole('button', { name: /^#1\b/ }).textContent).toBe('#1 — accounts');
  });
});

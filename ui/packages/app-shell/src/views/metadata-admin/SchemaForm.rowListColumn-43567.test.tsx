// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43567 — a list column of an object row writes a list. The table
 * an array of objects used to take has scalar cells only, so a book group's
 * `pages` was a text box that stored a string the schema refuses.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load
// is paid here, at collection, never inside a case's clock.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { z } from 'zod';
import { BookSchema } from '@objectstack/spec/system';
import { MappingSchema } from '@objectstack/spec/data';
import { GanttConfigSchema } from '@objectstack/spec/ui';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { SchemaForm } from './SchemaForm';

afterEach(cleanup);

const served = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as Record<string, unknown>;

const BOOK = served(BookSchema);

/** The form over a draft it owns; `draft()` is what a save would send. */
function mount(schema: Record<string, unknown>, initial: Record<string, unknown>) {
  let current = initial;
  function Host() {
    const [value, setValue] = React.useState(initial);
    current = value;
    return <SchemaForm schema={schema} value={value} onChange={(v) => setValue(v as Record<string, unknown>)} />;
  }
  render(<Host />);
  return { draft: () => JSON.parse(JSON.stringify(current)) as Record<string, any> };
}

const book = (pages?: unknown) => ({
  name: 'guide',
  label: 'Guide',
  groups: [{ key: 'start', label: 'Start', ...(pages === undefined ? {} : { pages }) }],
});

const openRow = (name: RegExp) => userEvent.click(screen.getByRole('button', { name }));

describe('a list column inside an object row (objectstack#43567)', () => {
  it('stores the pages named in a book group as a list the schema accepts', async () => {
    const { draft } = mount(BOOK, book());
    await openRow(/^#1 — start/);
    await userEvent.type(screen.getByLabelText('Pages'), 'crm_intro{Enter}crm_setup{Enter}');

    expect(draft().groups[0].pages).toEqual(['crm_intro', 'crm_setup']);
    expect(BookSchema.safeParse(draft()).success).toBe(true);
  });

  it('shows a stored list again, and an emptied one is the empty list', async () => {
    const { draft } = mount(BOOK, book(['crm_intro']));
    await openRow(/^#1 — start/);
    expect(screen.getByText('crm_intro')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /crm_intro/ }));
    expect(draft().groups[0].pages).toEqual([]);
  });

  it('empties like a top-level list of strings does', async () => {
    const { draft } = mount(
      { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } } } },
      { tags: ['a_tag'] },
    );
    await userEvent.click(screen.getByRole('button', { name: /a_tag/ }));
    expect(draft().tags).toEqual([]);
  });

  it('keeps a string stored by the old text box visible, and an edit repairs it', async () => {
    const { draft } = mount(BOOK, book('crm_intro'));
    await openRow(/^#1 — start/);
    expect(screen.getByText('crm_intro')).toBeInTheDocument();
    expect(draft().groups[0].pages).toBe('crm_intro');

    await userEvent.type(screen.getByLabelText('Pages'), 'crm_setup{Enter}');
    expect(draft().groups[0].pages).toEqual(['crm_intro', 'crm_setup']);
  });

  it.each([
    ['name first', ['---', { doc: 'crm_intro', label: 'Read me' }]],
    ['object first', [{ doc: 'crm_intro', label: 'Read me' }, '---']],
  ])('shows a list mixing names and nodes whole (%s)', async (_order, pages) => {
    const { draft } = mount(BOOK, book(pages));
    await openRow(/^#1 — start/);
    expect(JSON.parse((screen.getByLabelText('Pages') as HTMLTextAreaElement).value)).toEqual(pages);
    expect(draft().groups[0].pages).toEqual(pages);
  });

  it('a column that takes one name or a list reads and writes each as stored', async () => {
    const { draft } = mount(served(MappingSchema), {
      name: 'import_contacts',
      targetObject: 'contact',
      fieldMapping: [{ source: ['first', 'last'], target: 'full_name' }],
    });
    await openRow(/^#1 — /);
    expect(screen.getByRole('textbox', { name: 'Source' })).toHaveValue('first, last');
    expect(screen.getByRole('textbox', { name: 'Target' })).toHaveValue('full_name');

    await userEvent.type(screen.getByRole('textbox', { name: 'Source' }), '_name');
    expect(draft().fieldMapping[0].source).toEqual(['first', 'last_name']);
    expect(draft().fieldMapping[0].target).toBe('full_name');
  });

  // Every other list column whose entry is a name or an object.
  it.each([
    ['form sections', served(getMetadataTypeSchema('form')!), 'sections', 'fields', 'field', { label: 'Main' }],
    ['form groups', served(getMetadataTypeSchema('form')!), 'groups', 'fields', 'field', { label: 'Main' }],
    ['Gantt quick filters', served(GanttConfigSchema), 'quickFilters', 'options', 'value', { field: 'status' }],
  ])('%s: names are tags, objects are rows, and an edit keeps each', async (_l, schema, list, column, key, row) => {
    const label = column === 'fields' ? 'Fields' : 'Options';
    const names = mount(schema, { [list]: [{ ...row, [column]: ['alpha'] }] });
    await openRow(/^#1/);
    await userEvent.type(screen.getByLabelText(label), 'beta{Enter}');
    expect(names.draft()[list][0]).toEqual({ ...row, [column]: ['alpha', 'beta'] });
    cleanup();

    const objects = mount(schema, { [list]: [{ ...row, [column]: [{ [key]: 'alpha', label: 'Alpha' }] }] });
    await openRow(/^#1/);
    const entries = within(screen.getByRole('group', { name: label }));
    await userEvent.click(entries.getByRole('button', { name: /^#1 — / }));
    await userEvent.type(entries.getByDisplayValue('Alpha'), '!');
    expect(objects.draft()[list][0]).toEqual({ ...row, [column]: [{ [key]: 'alpha', label: 'Alpha!' }] });
  });

  it('rows of scalars only keep the table', () => {
    mount(
      {
        type: 'object',
        properties: {
          rows: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' } } } },
        },
      },
      { rows: [{ label: 'One' }] },
    );
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43428 — a card of an object whose name field is `id` is titled by
 * its first shown column, drawn as the table's cell draws it, and that column is
 * not repeated in the body. An `id` column counts last: a default list leads
 * with the name field, so there the first shown column is the id itself. A checkbox on a card carries its field's
 * label.
 *
 * Controls: a real name field and a host's `cardTitleField` keep the title.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { listCellRendererTypes, registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

afterEach(() => {
  cleanup();
});

const FIELDS = {
  id: { type: 'text', label: 'ID' },
  work_date: { type: 'date', label: 'Work date' },
  stage: { type: 'select', label: 'Stage', options: [{ value: 'in_review', label: 'In review' }] },
  progress: { type: 'percent', label: 'Progress' },
  project: { type: 'lookup', label: 'Project', reference: 'project' },
  note: { type: 'text', label: 'Note' },
  billable: { type: 'boolean', label: 'Billable' },
  remote: { type: 'toggle', label: 'Remote' },
  key: { type: 'secret', label: 'Key' },
};

const ROWS = [
  {
    id: 'frt_004877', work_date: '2026-12-03', stage: 'in_review', progress: 0.5,
    project: { id: 'p1', name: 'Harbour survey' }, note: 'Site visit', billable: true, remote: false, key: 's3cr3t',
  },
  {
    id: 'frt_004878', work_date: '2026-12-04', stage: 'in_review', progress: 0.25,
    project: { id: 'p2', name: 'Pier repair' }, note: 'Report', billable: false, remote: true, key: 's3cr3t',
  },
];

function renderCards(
  columns: string[],
  opts: { object?: Record<string, unknown>; rows?: Record<string, unknown>[]; props?: Record<string, unknown> } = {},
) {
  const rows = opts.rows ?? ROWS;
  const dataSource = {
    find: vi.fn(async () => ({ data: rows, total: rows.length, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => name === 'project'
      ? { name, nameField: 'name', fields: { id: { type: 'text' }, name: { type: 'text' } } }
      : { name, nameField: 'id', fields: FIELDS, ...opts.object },
  } as any;
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <ObjectGrid
          schema={{ type: 'object-grid', objectName: 'time_entry', columns, pagination: { pageSize: 50 } } as any}
          dataSource={dataSource}
          cardFace
          {...opts.props}
        />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
}

const cards = () => screen.findAllByTestId('grid-mobile-card');
const titleOf = (card: HTMLElement) => within(card).getByTestId('grid-card-title');
const booleanPartsOf = (card: HTMLElement) =>
  within(card).queryAllByTestId('grid-card-subtitle-part').filter((el) => el.dataset.partKind === 'boolean');

describe('a card of an object whose name field is `id` (objectstack#43428)', () => {
  it('is titled by its first shown column, never the id, and does not repeat that column', async () => {
    renderCards(['project', 'note']);
    const [first, second] = await cards();
    expect(titleOf(first)).toHaveTextContent(/^Harbour survey$/);
    expect(titleOf(second)).toHaveTextContent(/^Pier repair$/);
    expect(within(first).getByTestId('grid-card-subtitle')).toHaveTextContent(/^Site visit$/);
    expect(first).not.toHaveTextContent('frt_004877');
  });

  it('passes over a leading `id` column, and keeps it at the end of the body', async () => {
    renderCards(['id', 'project', 'note']);
    const [first] = await cards();
    expect(titleOf(first)).toHaveTextContent(/^Harbour survey$/);
    expect(within(first).getByTestId('grid-card-subtitle')).toHaveTextContent(/^Site visit · frt_004877$/);
    cleanup();

    renderCards(['id']);
    expect(titleOf((await cards())[0])).toHaveTextContent(/^frt_004877$/);
  });

  it('reads the deprecated pointer the same way', async () => {
    renderCards(['note', 'project'], { object: { nameField: undefined, displayNameField: 'id' } });
    expect(titleOf((await cards())[0])).toHaveTextContent(/^Site visit$/);
  });

  it('draws the title as the table cell draws it, not as stored', async () => {
    renderCards(['work_date', 'note']);
    expect(titleOf((await cards())[0])).toHaveTextContent(/^Dec 3/);
    cleanup();

    renderCards(['stage', 'note']);
    expect(titleOf((await cards())[0])).toHaveTextContent(/^In review$/);
    cleanup();

    renderCards(['progress', 'note']);
    const percentTitle = titleOf((await cards())[0]);
    expect(percentTitle).toHaveTextContent(/^50%$/);
    expect(within(percentTitle).queryByRole('progressbar')).toBeNull();
  });

  it('draws the empty title where the row has no value for that column', async () => {
    renderCards(['work_date', 'note'], { rows: [{ ...ROWS[0], work_date: null }] });
    expect(titleOf((await cards())[0])).toHaveTextContent(/^—$/);
  });

  it('CONTROL: a real name field titles the card, whatever column is first', async () => {
    renderCards(['project', 'note'], { object: { nameField: 'note' } });
    expect(titleOf((await cards())[0])).toHaveTextContent(/^Site visit$/);
  });

  it('CONTROL: a host\'s `cardTitleField` wins over the first shown column', async () => {
    renderCards(['project', 'note'], { props: { cardTitleField: 'note' } });
    expect(titleOf((await cards())[0])).toHaveTextContent(/^Site visit$/);
  });

  it('draws a masked first column as its mask', async () => {
    renderCards(['key', 'note']);
    const title = titleOf((await cards())[0]);
    expect(title).not.toHaveTextContent('s3cr3t');
    expect(title).not.toHaveTextContent('frt_004877');
  });
});

describe('a title holds no link and no button of its own (objectstack#43428)', () => {
  const FILE = { id: 'file_0001', name: 'survey.pdf', url: 'https://files.example.com/survey.pdf', mimeType: 'application/pdf' };
  const IMAGES = ['a', 'b', 'c', 'd'].map((n) => ({ id: `img_${n}`, name: `${n}.png`, url: `https://files.example.com/${n}.png`, mimeType: 'image/png' }));

  // Longer than the 80 characters the markdown cell draws while its renderer loads.
  const MARKDOWN = `See [the plan](https://example.com/p) ${'before the site visit '.repeat(4)}`;

  /** Draws one card titled by `field`, and checks a tap on the title's innermost element opens the record. */
  async function titleOpeningRecord(field: Record<string, unknown>, value: unknown): Promise<HTMLElement> {
    const onRowClick = vi.fn();
    const row = { ...ROWS[0], lead: value };
    renderCards(['lead', 'note'], {
      object: { fields: { ...FIELDS, lead: { label: 'Lead', ...field } } },
      rows: [row],
      props: { onRowClick },
    });
    const title = titleOf((await cards())[0]);
    expect(title.querySelector('a, button, [role="button"], [role="link"]')).toBeNull();
    let target: Element = title;
    while (target.firstElementChild) target = target.firstElementChild;
    fireEvent.click(target);
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.calls[0][0]).toMatchObject({ id: 'frt_004877' });
    return title;
  }

  it.each([
    ['a phone number', { type: 'phone' }, '+44 20 7946 0958', '+44 20 7946 0958'],
    ['an email', { type: 'email' }, 'ada@example.com', 'ada@example.com'],
    ['a web address', { type: 'url' }, 'https://example.com/a', 'https://example.com/a'],
    ['a text field formatted as a phone number', { type: 'text', format: 'phone' }, '+44 20 7946 0958', '+44 20 7946 0958'],
    ['markdown with a link in it', { type: 'markdown' }, MARKDOWN, MARKDOWN],
    ['markdown under a preview widget', { type: 'markdown', widget: 'notification-template-preview' }, MARKDOWN, MARKDOWN],
    ['HTML with a link in it', { type: 'richtext' }, '<a href="https://example.com/p">Plan</a>', '<a href="https://example.com/p">Plan</a>'],
    ['a file, by its name', { type: 'file' }, FILE, 'survey.pdf'],
    ['a file stored as a bare id, never by that id', { type: 'file' }, 'file_0001', 'File'],
    ['an image, by its name', { type: 'image' }, IMAGES[0], 'a.png'],
    ['more images than a cell shows', { type: 'image', multiple: true }, IMAGES, 'a.pngb.pngc.pngd.png'],
    ['a file the reader may not open', { type: 'image' }, { id: 'file_0001', metadataRefused: true }, 'File'],
    ['a placeholder address, as empty', { type: 'email' }, 'u1@placeholder.invalid', '—'],
    ['no file, as empty', { type: 'image' }, [], '—'],
  ])('%s', async (_name, field, value, text) => {
    expect((await titleOpeningRecord(field, value)).textContent).toBe(text);
  });

  // A masked column's title is the column's own cell, whose link opens this same record.
  const DRAWN_TYPES = listCellRendererTypes().filter((type) => type !== 'password' && type !== 'secret');
  it.each(DRAWN_TYPES.map((type) => [type]))('a `%s` field', async (type) => {
    await titleOpeningRecord({ type, reference: 'project' }, 'https://example.com/x.png');
  });
});

describe('a checkbox on a card carries its field\'s label (objectstack#43428)', () => {
  it('on the subtitle line, for a checkbox and a switch, checked or not', async () => {
    renderCards(['project', 'billable', 'remote']);
    const [first, second] = await cards();
    for (const card of [first, second]) {
      expect(booleanPartsOf(card).map((el) => el.textContent)).toEqual(['Billable', 'Remote']);
    }
    // The label is drawn once more for the eye, not for a screen reader: the
    // control is named by it already.
    expect(within(first).getByRole('checkbox', { name: 'Billable' })).toBeChecked();
    expect(within(second).getByRole('checkbox', { name: 'Billable' })).not.toBeChecked();
    expect(within(booleanPartsOf(first)[0]).getByText('Billable')).toHaveAttribute('aria-hidden', 'true');
  });

  it('on a card that follows `highlightFields`, once', async () => {
    renderCards([], { object: { nameField: 'note', highlightFields: ['billable', 'project'] } });
    const [first] = await cards();
    expect(within(first).getAllByText('Billable')).toHaveLength(1);
    expect(within(booleanPartsOf(first)[0]).getByRole('checkbox', { name: 'Billable' })).toBeChecked();
  });

  it('in the title, when the checkbox is the first shown column', async () => {
    renderCards(['billable', 'note']);
    const title = titleOf((await cards())[0]);
    expect(title).toHaveTextContent(/^Billable$/);
    expect(within(title).getByRole('checkbox', { name: 'Billable' })).toBeChecked();
  });

  it('not beside a cell the host draws', async () => {
    renderCards(['project', 'billable'], { props: { hostCells: { billable: () => 'Charged' } } });
    expect(within((await cards())[0]).getByTestId('grid-card-subtitle')).toHaveTextContent(/^Charged$/);
  });
});

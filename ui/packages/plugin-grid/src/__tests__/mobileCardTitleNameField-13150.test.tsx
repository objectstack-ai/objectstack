/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#13150 — below the mobile breakpoint, ObjectGrid's stacked card is
 * titled by the object's DECLARED `nameField`, not by whichever column the
 * view shows first.
 *
 * Measured at 390x844 (Studio, Data, an object's Records): the view's first
 * column was Owner, a lookup, so every card was titled "Dev Admin" and the
 * record's own name ("Plant A check") sat in a body row at the bottom of the
 * card.
 *
 * Pinned on the real ObjectGrid:
 *   - a shown name column titles the card, and the body does not repeat it;
 *     the first column it displaced reads as a body row;
 *   - a name field no column shows still titles the card: the grid's own
 *     `$select` asks for it (objectui#13107), so the row carries it;
 *   - a declared name value the row lacks draws the card's empty title,
 *     never another field's value.
 * Control: an object that declares no `nameField` keeps the first shown
 * column as its title.
 *
 * The data source honours `$select` the way a server does: a row carries the
 * selected keys only, so a field left out of the projection is really absent.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields, registerFieldRenderer } from '@object-ui/fields';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider, RelatedRecordActionsProvider, SchemaRendererProvider } from '@object-ui/react';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

const ORIGINAL_INNER_WIDTH = window.innerWidth;

function setMobileWidth() {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 390 });
}

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: ORIGINAL_INNER_WIDTH });
});

const OBJECT = 'showcase_inspection';

const FIELDS = {
  id: { type: 'text' },
  name: { type: 'text', label: 'Name' },
  owner: { type: 'lookup', label: 'Owner', reference: 'sys_user' },
  notes: { type: 'text', label: 'Notes' },
};

const ROWS = [
  { id: 'r1', name: 'Plant A check', owner: { id: 'u1', name: 'Dev Admin' }, notes: 'Boiler room' },
  { id: 'r2', name: 'Plant B check', owner: { id: 'u1', name: 'Dev Admin' }, notes: 'Loading dock' },
];

function renderGrid(opts: {
  columns: unknown[];
  objectExtra?: Record<string, unknown>;
  /** Keys the server leaves off every row, selected or not. */
  withheld?: string[];
}) {
  const find = vi.fn(async (_object: string, params: Record<string, any>) => {
    const select = params?.$select as string[] | undefined;
    const data = ROWS.map((row) => {
      const keys = ['id', ...(select ?? Object.keys(row))]
        .filter((k, i, all) => all.indexOf(k) === i)
        .filter((k) => k in row && !(opts.withheld ?? []).includes(k));
      return Object.fromEntries(keys.map((k) => [k, (row as Record<string, unknown>)[k]]));
    });
    return { data, total: data.length, hasMore: false, pageSize: 50 };
  });
  const dataSource = {
    find,
    getObjectSchema: async (name: string) => ({ name, fields: FIELDS, ...(opts.objectExtra ?? {}) }),
  } as any;
  const schema: any = {
    type: 'object-grid',
    objectName: OBJECT,
    columns: opts.columns,
    pagination: { pageSize: 50 },
  };
  setMobileWidth();
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <ObjectGrid schema={schema} dataSource={dataSource} />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return { find };
}

/** Each card's title text, and the text of the card body below it. */
async function readCards(expectedCount: number) {
  const titles = await screen.findAllByTestId('grid-card-title');
  expect(titles).toHaveLength(expectedCount);
  return titles.map((title) => {
    const card = title.parentElement as HTMLElement;
    const body = (card.textContent ?? '').slice((title.textContent ?? '').length);
    return { title: title.textContent, body };
  });
}

describe('mobile card is titled by the declared nameField, not the first column (objectui#13150)', () => {
  it('the measured shape: a shown name column titles the card, and the displaced first column reads in the body', async () => {
    renderGrid({
      columns: [{ field: 'owner' }, { field: 'notes' }, { field: 'name' }],
      objectExtra: { nameField: 'name' },
    });
    const cards = await readCards(2);
    expect(cards.map((c) => c.title)).toEqual(['Plant A check', 'Plant B check']);
    for (const card of cards) {
      expect(card.body).toContain('Dev Admin');
      expect(card.body).not.toContain('check');
    }
  });

  it('a name field no column shows still titles the card: the grid asks for it, and the row carries it', async () => {
    const { find } = renderGrid({
      columns: [{ field: 'owner' }, { field: 'notes' }],
      objectExtra: { nameField: 'name' },
    });
    const cards = await readCards(2);
    expect(cards.map((c) => c.title)).toEqual(['Plant A check', 'Plant B check']);
    expect(find.mock.calls.at(-1)?.[1]?.$select).toContain('name');
    // objectstack#28484 — both shown columns read on the subtitle line, as
    // values with no label lines.
    cards.forEach((card, i) => {
      expect(card.body).toBe(`Dev Admin · ${ROWS[i].notes}`);
    });
  });

  it('a declared name value the row lacks draws the empty title, never the first column', async () => {
    renderGrid({
      columns: [{ field: 'owner' }, { field: 'notes' }],
      objectExtra: { nameField: 'name' },
      withheld: ['name'],
    });
    const cards = await readCards(2);
    expect(cards.map((c) => c.title)).toEqual(['—', '—']);
  });

  it('CONTROL: an object that declares no nameField keeps the first shown column as its title', async () => {
    renderGrid({
      columns: [{ field: 'owner' }, { field: 'notes' }, { field: 'name' }],
    });
    const cards = await readCards(2);
    expect(cards.map((c) => c.title)).toEqual(['Dev Admin', 'Dev Admin']);
    expect(cards[0].body).toContain('Plant A check');
    expect(cards[1].body).toContain('Plant B check');
  });
});

/**
 * objectstack#40742 — a card titled by a name field that stores a POINTER
 * names what it points at, as the table's cell does, never the stored id.
 *
 * Measured at 390 px (Setup, Sharing Details): `sys_record_share` declares
 * `nameField: 'recipient_id'`, a text field whose `recipient-picker` widget
 * face names the recipient; the desktop cell read "Mei Phone (demo)" and the
 * card title read "usr_showcase_phone_demo".
 *
 * Pinned on the real ObjectGrid:
 *   - a `lookup` name field holding a bare id titles the card with the
 *     referenced record's name, read through the lookup face;
 *   - a text name field with a `widget` face titles the card through that
 *     face (the host registers the face; a stand-in is registered here);
 *   - the title's reference is plain text: no link of its own inside the
 *     card, which itself opens the record.
 * Control: a plain text name field keeps its stored text.
 */
describe('a phone card titled by a pointer field names the record, not the stored id (objectstack#40742)', () => {
  const POINTER_FIELDS = {
    id: { type: 'text' },
    subject: { type: 'text', label: 'Subject' },
    assignee: { type: 'lookup', label: 'Assignee', reference: 'sys_user' },
    recipient_id: { type: 'text', label: 'Recipient', widget: 'recipient-picker' },
    access_level: { type: 'text', label: 'Access' },
  };
  const POINTER_ROWS = [
    { id: 's1', subject: 'Plant A check', assignee: 'u1', recipient_id: 'u1', access_level: 'read' },
    { id: 's2', subject: 'Plant B check', assignee: 'u2', recipient_id: 'u2', access_level: 'edit' },
  ];
  const USERS: Record<string, { id: string; name: string }> = {
    u1: { id: 'u1', name: 'Mei Phone' },
    u2: { id: 'u2', name: 'Ada Auditor' },
  };

  // The host's `recipient-picker` read face (the console registers its own):
  // it names the id it is handed.
  registerFieldRenderer('recipient-picker', ({ value }: { value: unknown }) => (
    <span data-testid="recipient-face">{USERS[String(value)]?.name ?? String(value)}</span>
  ));

  function renderPointerGrid(nameField: string, columns: unknown[]) {
    const dataSource = {
      find: vi.fn(async (object: string, params: Record<string, any>) => {
        if (object === 'sys_user') {
          // One id, or the ids of all the cards in one read (`$in`), as the server takes both.
          const id = params?.$filter?.id;
          const data = (id?.$in ?? [id]).flatMap((one: string) => USERS[one] ?? []);
          return { data, total: data.length, hasMore: false, pageSize: 50 };
        }
        return { data: POINTER_ROWS, total: POINTER_ROWS.length, hasMore: false, pageSize: 50 };
      }),
      findOne: vi.fn(async (_object: string, id: string) => USERS[id]),
      getObjectSchema: async (name: string) => name === 'sys_user'
        ? { name, nameField: 'name', fields: { id: { type: 'text' }, name: { type: 'text', label: 'Name' } } }
        : { name, nameField, fields: POINTER_FIELDS },
    } as any;
    const schema: any = {
      type: 'object-grid',
      objectName: 'showcase_share',
      columns,
      pagination: { pageSize: 50 },
    };
    // A host that routes to every object, so a reference COULD draw a link.
    const host = {
      recordHref: (object: string, id: string | number) => `/apps/test/${object}/record/${id}`,
      openRecord: vi.fn(),
    };
    setMobileWidth();
    render(
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource}>
          <RelatedRecordActionsProvider value={host as any}>
            <ObjectGrid schema={schema} dataSource={dataSource} />
          </RelatedRecordActionsProvider>
        </SchemaRendererProvider>
      </ActionProvider>,
    );
  }

  async function titleTexts(expected: string[]) {
    await waitFor(() => {
      expect(screen.getAllByTestId('grid-card-title').map((t) => t.textContent)).toEqual(expected);
    });
    return screen.getAllByTestId('grid-card-title');
  }

  it('a lookup name field holding a bare id titles the card with the referenced record\'s name', async () => {
    renderPointerGrid('assignee', [{ field: 'subject' }, { field: 'access_level' }, { field: 'assignee' }]);
    const titles = await titleTexts(['Mei Phone', 'Ada Auditor']);
    // The title names the record as plain text: the card opens its own record.
    for (const title of titles) expect(title.querySelector('a')).toBeNull();
  });

  it('a lookup name field no column shows titles the card through the same face', async () => {
    renderPointerGrid('assignee', [{ field: 'subject' }, { field: 'access_level' }]);
    await titleTexts(['Mei Phone', 'Ada Auditor']);
  });

  it('the measured shape: a text name field with a widget face titles the card through that face', async () => {
    renderPointerGrid('recipient_id', [{ field: 'subject' }, { field: 'access_level' }, { field: 'recipient_id' }]);
    const titles = await titleTexts(['Mei Phone', 'Ada Auditor']);
    for (const title of titles) expect(title.querySelector('[data-testid="recipient-face"]')).not.toBeNull();
  });

  it('CONTROL: a plain text name field keeps its stored text', async () => {
    renderPointerGrid('subject', [{ field: 'assignee' }, { field: 'subject' }]);
    const titles = await titleTexts(['Plant A check', 'Plant B check']);
    for (const title of titles) expect(title.children).toHaveLength(0);
  });
});

/**
 * objectstack#45437 — a card titled by a name field that stores a CHOICE reads
 * the option's label in the reader's language, as the table's cell does, never
 * the stored code.
 *
 * Measured at 390 px: an object with `nameField: 'key'`, a `select` whose
 * option is `{ value: 'plan', label: 'The Plan' }`, titled its card `plan`
 * where the table's cell read "The Plan".
 *
 * Controls: a plain text name field keeps its stored text (the block above),
 * and a text field whose `format` draws a link of its own keeps it too, so the
 * title holds no second tap target.
 */
describe('a phone card titled by a choice field reads the option label, not the stored code (objectstack#45437)', () => {
  const OPTIONS = [
    { value: 'plan', label: 'The Plan' },
    { value: 'actuals', label: 'The Actuals' },
  ];
  const CHOICE_FIELDS = {
    id: { type: 'text' },
    key: { type: 'select', label: 'Key', options: OPTIONS },
    kind: { type: 'radio', label: 'Kind', options: OPTIONS },
    keys: { type: 'multiselect', label: 'Keys', options: OPTIONS },
    code: { type: 'text', label: 'Code', options: OPTIONS },
    contact: { type: 'text', label: 'Contact', format: 'email', options: OPTIONS },
    notes: { type: 'text', label: 'Notes' },
  };
  const CHOICE_ROWS = [
    { id: 'p1', key: 'plan', kind: 'plan', keys: ['plan', 'actuals'], code: 'plan', contact: 'plan@example.com', notes: 'first' },
    { id: 'p2', key: 'actuals', kind: 'actuals', keys: ['actuals'], code: 'actuals', contact: 'actuals@example.com', notes: 'second' },
  ];

  function renderChoiceGrid(nameField: string, columns: unknown[], opts: { rows?: unknown[]; language?: string } = {}) {
    const rows = opts.rows ?? CHOICE_ROWS;
    const dataSource = {
      find: vi.fn(async () => ({ data: rows, total: rows.length, hasMore: false, pageSize: 50 })),
      getObjectSchema: async (name: string) => ({ name, nameField, fields: CHOICE_FIELDS }),
    } as any;
    const schema: any = { type: 'object-grid', objectName: 'erp_plan', columns, pagination: { pageSize: 50 } };
    setMobileWidth();
    const grid = (
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource}>
          <ObjectGrid schema={schema} dataSource={dataSource} />
        </SchemaRendererProvider>
      </ActionProvider>
    );
    render(opts.language === undefined ? grid : (
      <I18nProvider config={{ defaultLanguage: opts.language, detectBrowserLanguage: false, resources: APP_TRANSLATIONS }}>{grid}</I18nProvider>
    ));
  }

  /** The app's own bundle, under the keys `useObjectLabel` reads an option's label by. */
  const APP_TRANSLATIONS = {
    zh: { erp: { objects: {}, fieldOptions: { erp_plan: { key: { plan: '计划', actuals: '实际' } } } } },
  };

  const titlesRead = async (expected: string[]) => {
    await waitFor(() => {
      expect(screen.getAllByTestId('grid-card-title').map((t) => t.textContent)).toEqual(expected);
    });
  };

  it('the measured shape: a shown select name field titles the card with its option label', async () => {
    renderChoiceGrid('key', [{ field: 'key' }, { field: 'notes' }]);
    await titlesRead(['The Plan', 'The Actuals']);
  });

  it('a select name field no column shows titles the card with its option label', async () => {
    renderChoiceGrid('key', [{ field: 'notes' }]);
    await titlesRead(['The Plan', 'The Actuals']);
  });

  it('the label is the one of the reader\'s language', async () => {
    renderChoiceGrid('key', [{ field: 'key' }, { field: 'notes' }], { language: 'zh' });
    await titlesRead(['计划', '实际']);
  });

  it.each([
    ['radio', 'kind', ['The Plan', 'The Actuals']],
    ['multiselect', 'keys', ['The PlanThe Actuals', 'The Actuals']],
    ['text with an options list', 'code', ['The Plan', 'The Actuals']],
  ])('a %s name field reads its labels too', async (_kind, field, expected) => {
    renderChoiceGrid(field, [{ field: 'notes' }]);
    await titlesRead(expected);
  });

  it('a row with no choice draws the empty title', async () => {
    renderChoiceGrid('key', [{ field: 'notes' }], { rows: [{ id: 'p1', key: null, notes: 'first' }] });
    await titlesRead(['—']);
  });

  it('CONTROL: a text name field whose format draws a link keeps its stored text', async () => {
    renderChoiceGrid('contact', [{ field: 'notes' }]);
    await titlesRead(['plan@example.com', 'actuals@example.com']);
    for (const title of screen.getAllByTestId('grid-card-title')) expect(title.children).toHaveLength(0);
  });
});

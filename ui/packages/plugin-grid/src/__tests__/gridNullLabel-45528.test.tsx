/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45528: a field's `nullLabel` ("Unlimited" on a limit nobody set)
 * reaches the list on every configured-column path, each of which builds its
 * `fieldMeta` bag key by key, and on the phone card.
 */

import React from 'react';
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as unknown as Element['scrollIntoView'];
  }
});

afterEach(cleanup);

const OBJECT = 'os_45528_account';

const FIELDS: Record<string, Record<string, unknown>> = {
  id: { type: 'text' },
  name: { type: 'text', label: 'Account Name' },
  credit_limit: { type: 'currency', label: 'Credit Limit', nullLabel: 'Unlimited' },
  // The control: no word, so the dash stays.
  revenue: { type: 'currency', label: 'Revenue' },
  // A reference takes the same key (objectstack#48380).
  owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner', nullLabel: 'Nobody' },
};

const ROW = { id: 'a1', name: 'Tower', credit_limit: null, revenue: null, owner_id: null };
const AMOUNT_FIELDS = ['credit_limit', 'revenue', 'owner_id'] as const;

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale: 'en-US' }}>{children}</LocalizationProvider>
    </I18nProvider>
  );
}

function makeDataSource() {
  return {
    find: vi.fn(async () => ({ data: [ROW], total: 1, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({ name, fields: structuredClone(FIELDS) }),
  } as never;
}

/**
 * Render the grid and wait for the ENRICHED columns: until the object schema
 * arrives a column with no type is drawn withheld (masked). The def's label,
 * which differs from the humanized field name, arrives in the same pass.
 */
async function renderGrid(schemaExtra: Record<string, unknown>) {
  const ds = makeDataSource();
  const utils = render(
    <Providers>
      <ActionProvider>
        <SchemaRendererProvider dataSource={ds}>
          <ObjectGrid
            schema={{
              type: 'object-grid',
              objectName: OBJECT,
              data: { provider: 'value', items: [ROW] },
              pagination: { pageSize: 50 },
              ...schemaExtra,
            } as never}
            dataSource={ds}
          />
        </SchemaRendererProvider>
      </ActionProvider>
    </Providers>,
  );
  await waitFor(() => expect(screen.getAllByText('Credit Limit').length).toBeGreaterThan(0));
  return utils;
}

function expectDeclaredFaces(container: HTMLElement) {
  const texts = Array.from(container.querySelectorAll('tbody td [data-slot="empty-value"]')).map((el) => el.textContent);
  expect(texts).toEqual(['Unlimited', '—', 'Nobody']);
}

/** The three configured-column paths that build a `fieldMeta` bag. */
const PATHS: Array<[string, Record<string, unknown>]> = [
  ['ListColumn objects', { columns: [{ field: 'name' }, ...AMOUNT_FIELDS.map((field) => ({ field }))] }],
  ['string columns', { columns: ['name', ...AMOUNT_FIELDS] }],
  ['inline rows + fields projection', { fields: ['name', ...AMOUNT_FIELDS] }],
];

const ORIGINAL_INNER_WIDTH = window.innerWidth;
const setWidth = (px: number) =>
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
afterEach(() => setWidth(ORIGINAL_INNER_WIDTH));

describe("a field's nullLabel reaches the list (objectstack#45528)", () => {
  it.each(PATHS)('%s: an empty value reads the word; the control keeps the dash', async (_path, schemaExtra) => {
    const { container } = await renderGrid(schemaExtra);
    expectDeclaredFaces(container);
  });

  it('auto-generated columns (the whole def, no bag): the reference face', async () => {
    const { container } = await renderGrid({});
    expectDeclaredFaces(container);
  });

  it('a phone card shows the word, and still leaves out an empty value that has none', async () => {
    setWidth(375);
    const ds = makeDataSource();
    render(
      <Providers>
        <ActionProvider>
          <SchemaRendererProvider dataSource={ds}>
            <ObjectGrid
              schema={{
                type: 'object-grid',
                objectName: OBJECT,
                data: { provider: 'value', items: [ROW] },
                pagination: { pageSize: 50 },
                columns: [{ field: 'name' }, ...AMOUNT_FIELDS.map((field) => ({ field }))],
              } as never}
              dataSource={ds}
            />
          </SchemaRendererProvider>
        </ActionProvider>
      </Providers>,
    );
    const card = await screen.findByTestId('grid-mobile-card');
    await waitFor(() => expect(card).toHaveTextContent('Unlimited'));
    expect(card).not.toHaveTextContent('—');
    // The amount slot names a figure by itself; a word there takes its label.
    expect(screen.getByTestId('grid-card-amount')).toHaveTextContent(/^Credit Limit Unlimited$/);
  });
});

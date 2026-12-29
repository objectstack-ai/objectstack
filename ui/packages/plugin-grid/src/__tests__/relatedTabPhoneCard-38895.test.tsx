/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38895 — on a phone, a record page's related tab draws each row
 * as the list card (objectstack#28484), and the card's BODY follows the
 * RELATIONSHIP's list, not the child object's `highlightFields`
 * (objectstack#37891, which stays for every other list): the list's declared
 * columns (the parent's `relatedLists` entry) when it has them, else the child's
 * `highlightFields` — the override chain of ADR-0035 §3/§4 the tab's table
 * already follows. The lookup back to the page's own record is never a part:
 * it is the same value on every card, and the list never expands it, so it
 * could only draw a raw id.
 *
 * Driven through the real chain the tab draws: `RelatedList` (enlarged, a
 * list of the parent record) → `object-grid` → its card renderer. The fixture
 * is HotCRM's opportunity line on a product's page: `highlightFields` leads
 * with the product (right for the line's own page and the deal's list), while
 * the product relationship's declared list columns lead with the deal.
 *
 * ── Directions on the base tree (measured by reverting the fix) ──────────
 *   declared columns: the deal is a part, by its name               RED
 *   declared columns: no part is the product's id                   RED
 *   no declared columns: highlightFields minus the product          RED
 *   control: the tab's table at a desktop width keeps its columns   GREEN
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({ isLoaded: false, checkField: () => true, getObjectApiOperations: () => undefined, can: () => true }),
  };
});

// Registers `object-grid`, the enlarged related tab's face.
import '../index';
import { registerAllFields } from '@object-ui/fields';
import { LocalizationProvider } from '@object-ui/i18n';
import { ActionProvider, FilterScopeProvider, SchemaRendererProvider } from '@object-ui/react';
import { RelatedList } from '../../../plugin-detail/src/RelatedList';
import { RelatedListEnlargedContext } from '../../../plugin-detail/src/relatedListCompact';
import { resetRelatedTabConditionsForTests } from '../../../plugin-detail/src/relatedTabConditions';

registerAllFields();

const ORIGINAL_INNER_WIDTH = window.innerWidth;
function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
}

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn() as any;
});

afterEach(() => {
  cleanup();
  setWidth(ORIGINAL_INNER_WIDTH);
  resetRelatedTabConditionsForTests();
});

const LINE_OBJECT = 'crm_opportunity_line_item_38895';
const LINE_FIELDS = {
  id: { type: 'text' },
  product_title: { type: 'text', label: 'Product Title' },
  crm_product: { type: 'lookup', reference: 'crm_product', label: 'Product' },
  crm_opportunity: { type: 'lookup', reference: 'crm_opportunity', label: 'Opportunity' },
  quantity: { type: 'number', label: 'Quantity', scale: 0 },
  unit_price: { type: 'currency', label: 'Sales Price' },
  total_price: {
    type: 'formula',
    label: 'Total',
    returnType: 'currency',
    expression: 'record.quantity * record.unit_price',
  },
};
/** HotCRM's line: the product leads, for the line's own page and the deal's list. */
const HIGHLIGHTS = ['crm_product', 'quantity', 'unit_price', 'total_price'];
/** HotCRM's declared list columns for the line's product relationship: the deal leads. */
const PRODUCT_RELATED_COLUMNS = ['crm_opportunity', 'quantity', 'unit_price', 'total_price'];

const PRODUCT_ID = 'TcoGX1WJ77TN-SKX';
const DEALS: Record<string, { id: string; name: string }> = {
  o1: { id: 'o1', name: 'Globex Line Expansion' },
  o2: { id: 'o2', name: 'Lattice Student Success Platform' },
};
const LINES = [
  { id: 'l1', product_title: 'AI Agent Seat (Annual)', crm_product: PRODUCT_ID, crm_opportunity: 'o1', quantity: 8, unit_price: 1000, total_price: 8000 },
  { id: 'l2', product_title: 'AI Agent Seat (Annual)', crm_product: PRODUCT_ID, crm_opportunity: 'o2', quantity: 5, unit_price: 1000, total_price: 5000 },
];

/**
 * A backend that honours `$expand`, as the ObjectStack read path does. It
 * holds the lines alone, so a lookup the list did not expand cannot be
 * resolved by a second read and draws whatever the row carries.
 */
function makeDataSource() {
  return {
    find: vi.fn(async (object: string, params: { $expand?: string[] } = {}) => {
      if (object !== LINE_OBJECT) return { data: [], total: 0 };
      const expand = new Set(params.$expand ?? []);
      return {
        data: LINES.map((line) => ({
          ...line,
          ...(expand.has('crm_opportunity') ? { crm_opportunity: DEALS[line.crm_opportunity] } : {}),
          ...(expand.has('crm_product') ? { crm_product: { id: PRODUCT_ID, name: 'AI Agent Seat (Annual)' } } : {}),
        })),
        total: LINES.length,
      };
    }),
    getObjectSchema: vi.fn(async (name: string) => ({
      name,
      nameField: 'product_title',
      highlightFields: HIGHLIGHTS,
      fields: structuredClone(LINE_FIELDS),
    })),
  } as any;
}

/** The product page's 「Opportunity Line Items」 tab. */
async function renderProductLinesTab(opts: { width: number; columns?: string[] }) {
  setWidth(opts.width);
  const ds = makeDataSource();
  const utils = render(
    <LocalizationProvider value={{ currency: 'USD', locale: 'en' }}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={ds}>
          <FilterScopeProvider currentUserId="u-1">
            <RelatedListEnlargedContext.Provider value>
              <RelatedList
                title="Opportunity Line Items"
                type="table"
                api={LINE_OBJECT}
                objectName={LINE_OBJECT}
                referenceField="crm_product"
                parentId={PRODUCT_ID}
                {...(opts.columns ? { columns: opts.columns } : {})}
                dataSource={ds}
              />
            </RelatedListEnlargedContext.Provider>
          </FilterScopeProvider>
        </SchemaRendererProvider>
      </ActionProvider>
    </LocalizationProvider>,
  );
  return { ...utils, ds };
}

const cards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="grid-mobile-card"]'));
const parts = (card: HTMLElement) =>
  within(card).queryAllByTestId('grid-card-subtitle-part').map((p) => p.textContent?.trim());

async function phoneCards(columns?: string[]) {
  const g = await renderProductLinesTab({ width: 390, ...(columns ? { columns } : {}) });
  await waitFor(() => expect(cards()).toHaveLength(2), { timeout: 5000 });
  // The money cells read the field defs, so a dollar amount proves they landed.
  await waitFor(() => expect(document.body.textContent).toContain('$'));
  expect(document.querySelector('table'), 'the card layout, not the table').toBeNull();
  return { ...g, first: cards()[0], second: cards()[1] };
}

describe('the phone card of a related tab follows the relationship\'s list (objectstack#38895)', () => {
  it('with list columns declared, each card names its deal and its quantity, never the page\'s product', async () => {
    const { first, second, ds } = await phoneCards(PRODUCT_RELATED_COLUMNS);
    // The list expands the deal it lists and never the key back to the page.
    const lineReads = ds.find.mock.calls.filter((call: unknown[]) => call[0] === LINE_OBJECT);
    const params = lineReads.at(-1)?.[1] as { $expand?: string[] };
    expect(params.$expand).toContain('crm_opportunity');
    expect(params.$expand ?? []).not.toContain('crm_product');

    expect(parts(first)).toEqual(['Globex Line Expansion', 'Quantity 8', 'Total $8,000.00']);
    expect(parts(second)).toEqual(['Lattice Student Success Platform', 'Quantity 5', 'Total $5,000.00']);
    // The amount is the first money field of the relationship's list.
    expect(within(first).getByTestId('grid-card-amount').textContent).toBe('$1,000.00');
    for (const card of [first, second]) {
      expect(card.textContent, 'no raw id of the page\'s own record').not.toContain(PRODUCT_ID);
    }
  });

  it('with no list columns declared, the card falls back to the child\'s highlightFields, minus the key back to the page', async () => {
    const { first, second } = await phoneCards();
    expect(parts(first)).toEqual(['Quantity 8', 'Total $8,000.00']);
    expect(within(first).getByTestId('grid-card-amount').textContent).toBe('$1,000.00');
    for (const card of [first, second]) {
      expect(card.textContent, 'no raw id of the page\'s own record').not.toContain(PRODUCT_ID);
    }
  });

  it('CONTROL: the same tab at a desktop width is the table of the relationship\'s columns', async () => {
    await renderProductLinesTab({ width: 1440, columns: PRODUCT_RELATED_COLUMNS });
    await waitFor(() => expect(document.querySelector('table')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(document.body.textContent).toContain('Globex Line Expansion'));
    expect(cards()).toHaveLength(0);
    const headers = Array.from(document.querySelectorAll('thead th')).map((th) => th.textContent?.trim() ?? '');
    for (const label of ['Opportunity', 'Quantity', 'Sales Price', 'Total']) {
      expect(headers.some((h) => h.includes(label)), `a ${label} column`).toBe(true);
    }
    expect(headers.some((h) => h === 'Product'), 'no column for the key back to the page').toBe(false);
  });
});

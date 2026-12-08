/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40193 — at phone width every object-grid card keeps each value
 * of its subtitle readable, and a related tab's card is not titled by the
 * record the list hangs under.
 *
 * - The subtitle's parts WRAP onto further lines instead of sharing one
 *   ellipsised line. A number, currency or percent part is never cut. Only a
 *   text or lookup part wider than the card truncates, and it carries its
 *   full text as `title` and `aria-label`. This is the shared card renderer,
 *   so it holds on a list page as on a related tab.
 * - A host's `cardTitleField` titles the card in place of the declared name
 *   field. The related tab passes it when the child's name field only repeats
 *   the parent (HotCRM's line item, whose `product_title` mirrors the product
 *   on a product's page): the card is titled by the deal instead.
 *
 * jsdom draws no layout, so the subtitle is pinned by its structure (the
 * classes that wrap, keep a number whole and truncate a text part) and the
 * full-text attributes; the widths are measured in a real browser on the PR.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup, waitFor, within, screen } from '@testing-library/react';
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
import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { LocalizationProvider } from '@object-ui/i18n';
import { ActionProvider, FilterScopeProvider, RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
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

const cards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="grid-mobile-card"]'));
const titleOf = (card: HTMLElement) => within(card).getByTestId('grid-card-title').textContent;
const partsOf = (card: HTMLElement) => within(card).queryAllByTestId('grid-card-subtitle-part');

/** A number part is drawn whole: no truncation on it or the box that holds it. */
function expectWhole(part: HTMLElement) {
  expect(part).toHaveAttribute('data-part-kind', 'numeric');
  expect(part).toHaveClass('whitespace-nowrap');
  expect(part.className).not.toMatch(/\btruncate\b/);
  expect(part.parentElement).toHaveClass('shrink-0');
  expect(part.parentElement?.className).not.toMatch(/\btruncate\b/);
}

/** The subtitle's parts sit on a line that wraps. */
function expectWraps(card: HTMLElement) {
  const subtitle = within(card).getByTestId('grid-card-subtitle');
  expect(subtitle.className).not.toMatch(/\btruncate\b/);
  const line = partsOf(card)[0].parentElement?.parentElement;
  expect(line).toHaveClass('flex-wrap');
  expect(subtitle).toContainElement(line as HTMLElement);
  // A separator that would start a wrapped line is clipped: every part leads
  // with a one-separator-wide (w-3) slot, the line is shifted left by that
  // width (-ml-3) and the subtitle clips what falls outside (overflow-hidden).
  expect(line).toHaveClass('-ml-3');
  expect(subtitle).toHaveClass('overflow-hidden');
  for (const part of partsOf(card)) {
    const slot = part.parentElement?.firstElementChild as HTMLElement;
    expect(slot).not.toBe(part);
    expect(slot).toHaveClass('w-3', 'shrink-0');
  }
}

// ── A list page: the shared card renderer outside any related list ─────────
const DEAL_OBJECT = 'crm_opportunity_40193';
const DEAL_FIELDS = {
  id: { type: 'text' },
  name: { type: 'text', label: 'Opportunity' },
  account: { type: 'text', label: 'Account' },
  quantity: { type: 'number', label: 'Quantity', scale: 0 },
  probability: { type: 'percent', label: 'Probability' },
  amount: { type: 'currency', label: 'Amount' },
};
const LONG_ACCOUNT = 'Wayne Enterprises International Holdings and Subsidiaries Group';
const DEALS = [
  { id: 'd1', name: 'Wayne License', account: LONG_ACCOUNT, quantity: 35, probability: 0.6, amount: 35000 },
];

function renderListPage(cardTitleField?: string, schemaPatch: Record<string, unknown> = {}) {
  const dataSource = {
    find: vi.fn(async () => ({ data: DEALS, total: DEALS.length, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({
      name,
      nameField: 'name',
      highlightFields: ['account', 'quantity', 'probability', 'amount'],
      fields: structuredClone(DEAL_FIELDS),
      ...structuredClone(schemaPatch),
    }),
  } as never;
  return render(
    <LocalizationProvider value={{ currency: 'USD', locale: 'en' }}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource}>
          <ObjectGrid
            schema={{ type: 'object-grid', objectName: DEAL_OBJECT, columns: ['name', 'amount'], pagination: { pageSize: 50 } } as never}
            dataSource={dataSource}
            {...(cardTitleField ? { cardTitleField } : {})}
          />
        </SchemaRendererProvider>
      </ActionProvider>
    </LocalizationProvider>,
  );
}

async function listPageCard(cardTitleField?: string, schemaPatch?: Record<string, unknown>) {
  setWidth(390);
  renderListPage(cardTitleField, schemaPatch);
  await waitFor(() => expect(cards()).toHaveLength(1));
  await waitFor(() => expect(screen.getByTestId('grid-card-amount').textContent).toBe('$35,000.00'));
  expect(document.querySelector('table'), 'the card layout, not the table').toBeNull();
  return cards()[0];
}

describe('a list page\'s phone card keeps every subtitle value readable (objectstack#40193)', () => {
  it('numbers are never cut; the text part truncates only with its full text as title and aria-label', async () => {
    const card = await listPageCard();
    expect(titleOf(card)).toBe('Wayne License');
    const [account, quantity, probability] = partsOf(card);
    expect(partsOf(card).map((p) => p.textContent)).toEqual([LONG_ACCOUNT, 'Quantity 35', 'Probability 60%']);
    expectWhole(quantity);
    expectWhole(probability);
    expect(account).toHaveAttribute('data-part-kind', 'text');
    expect(account).toHaveClass('min-w-0', 'truncate');
    expect(account).toHaveAttribute('title', LONG_ACCOUNT);
    expect(account).toHaveAttribute('aria-label', LONG_ACCOUNT);
    expectWraps(card);
    // The separators still read between the parts.
    expect(within(card).getByTestId('grid-card-subtitle').textContent).toBe(`${LONG_ACCOUNT} · Quantity 35 · Probability 60%`);
  });

  it('a host\'s cardTitleField titles the card, and the subtitle no longer repeats that field', async () => {
    const card = await listPageCard('account');
    expect(titleOf(card)).toBe(LONG_ACCOUNT);
    expect(partsOf(card).map((p) => p.textContent)).toEqual(['Quantity 35', 'Probability 60%']);
  });

  // The name field is a FORMULA reading `name` and `quantity` (objectstack#37010
  // skips the columns a formula title reads). Once the host titles the card,
  // the formula no longer titles it, so its reads are not skipped.
  const FORMULA_NAMED = {
    nameField: 'label',
    fields: { ...structuredClone(DEAL_FIELDS), label: { type: 'formula', label: 'Label', returnType: 'text', expression: "record.name + ' x' + string(record.quantity)" } },
  };

  it('a host title switches off the formula-title skip: the fields the formula reads stay in the subtitle', async () => {
    const card = await listPageCard('account', FORMULA_NAMED);
    expect(titleOf(card)).toBe(LONG_ACCOUNT);
    expect(partsOf(card).map((p) => p.textContent)).toEqual(['Quantity 35', 'Probability 60%']);
  });

  it('CONTROL: with no host title the formula title still skips the fields it reads', async () => {
    const card = await listPageCard(undefined, FORMULA_NAMED);
    const texts = partsOf(card).map((p) => p.textContent);
    expect(texts).not.toContain('Quantity 35');
    expect(texts).toContain('Probability 60%');
  });

  it('CONTROL: a cardTitleField the object does not have is ignored', async () => {
    const card = await listPageCard('no_such_field');
    expect(titleOf(card)).toBe('Wayne License');
  });
});

// ── A related tab: HotCRM's line items on a product's page ─────────────────
const LINE_OBJECT = 'crm_opportunity_line_item_40193';
const PRODUCT_ID = 'p-40193';
const PRODUCT_TITLE = 'AI Agent Seat (Annual)';
const LINE_FIELDS = {
  id: { type: 'text' },
  product_title: { type: 'text', label: 'Product Title' },
  crm_product: { type: 'lookup', reference: 'crm_product', label: 'Product' },
  crm_opportunity: { type: 'lookup', reference: 'crm_opportunity', label: 'Opportunity' },
  quantity: { type: 'number', label: 'Quantity', scale: 0 },
  unit_price: { type: 'currency', label: 'Sales Price' },
  total_price: { type: 'formula', label: 'Total', returnType: 'currency', expression: 'record.quantity * record.unit_price' },
};
const RELATED_COLUMNS = ['crm_opportunity', 'quantity', 'unit_price', 'total_price'];
const DEAL_NAMES: Record<string, string> = { o1: 'Globex Line Expansion', o2: 'Lattice Student Success Platform' };

function renderProductLines(width: number, productTitles: [string, string]) {
  setWidth(width);
  const lines = [
    { id: 'l1', product_title: productTitles[0], crm_product: PRODUCT_ID, crm_opportunity: 'o1', quantity: 8, unit_price: 1000, total_price: 8000 },
    { id: 'l2', product_title: productTitles[1], crm_product: PRODUCT_ID, crm_opportunity: 'o2', quantity: 5, unit_price: 1000, total_price: 5000 },
  ];
  const ds = {
    find: vi.fn(async (object: string, params: { $expand?: string[] } = {}) => {
      if (object !== LINE_OBJECT) return { data: [], total: 0 };
      const expand = new Set(params.$expand ?? []);
      return {
        data: lines.map((line) => ({
          ...line,
          ...(expand.has('crm_opportunity') ? { crm_opportunity: { id: line.crm_opportunity, name: DEAL_NAMES[line.crm_opportunity] } } : {}),
        })),
        total: lines.length,
      };
    }),
    getObjectSchema: vi.fn(async (name: string) => ({
      name,
      nameField: 'product_title',
      highlightFields: ['crm_product', 'quantity', 'unit_price', 'total_price'],
      fields: structuredClone(LINE_FIELDS),
    })),
  } as any;
  return render(
    <LocalizationProvider value={{ currency: 'USD', locale: 'en' }}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={ds}>
          <FilterScopeProvider currentUserId="u-1">
            <RecordContextProvider
              objectName="crm_product"
              recordId={PRODUCT_ID}
              data={{ id: PRODUCT_ID, name: PRODUCT_TITLE }}
              objectSchema={{ name: 'crm_product', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } }}
            >
              <RelatedListEnlargedContext.Provider value>
                <RelatedList
                  title="Opportunity Line Items"
                  type="table"
                  api={LINE_OBJECT}
                  objectName={LINE_OBJECT}
                  referenceField="crm_product"
                  parentId={PRODUCT_ID}
                  columns={RELATED_COLUMNS}
                  dataSource={ds}
                />
              </RelatedListEnlargedContext.Provider>
            </RecordContextProvider>
          </FilterScopeProvider>
        </SchemaRendererProvider>
      </ActionProvider>
    </LocalizationProvider>,
  );
}

async function relatedCards(productTitles: [string, string]) {
  renderProductLines(390, productTitles);
  await waitFor(() => expect(cards()).toHaveLength(2), { timeout: 5000 });
  await waitFor(() => expect(document.body.textContent).toContain('$'));
  expect(document.querySelector('table'), 'the card layout, not the table').toBeNull();
  return cards();
}

describe('a related tab\'s phone card is not titled by the page\'s own record (objectstack#40193)', () => {
  it('the name field mirrors the product on every line: each card is titled by its deal, numbers kept whole', async () => {
    const [first, second] = await relatedCards([PRODUCT_TITLE, PRODUCT_TITLE]);
    await waitFor(() => expect(titleOf(first)).toBe('Globex Line Expansion'));
    expect(titleOf(second)).toBe('Lattice Student Success Platform');
    for (const card of [first, second]) {
      expect(card.textContent, 'the parent\'s name is not on the card').not.toContain(PRODUCT_TITLE);
      // The deal titles the card, so the subtitle is the quantity and the total.
      const parts = partsOf(card);
      expect(parts.map((p) => p.textContent?.replace(/\d/g, '#'))).toEqual(['Quantity #', 'Total $#,###.##']);
      parts.forEach(expectWhole);
      expectWraps(card);
    }
  });

  it('CONTROL: lines named for themselves keep the declared name field as their title', async () => {
    const [first, second] = await relatedCards(['Seat for Globex', 'Seat for Lattice']);
    expect(titleOf(first)).toBe('Seat for Globex');
    expect(titleOf(second)).toBe('Seat for Lattice');
    expect(within(first).getAllByTestId('grid-card-subtitle-part')[0].textContent).toBe('Globex Line Expansion');
  });

  it('CONTROL: at a desktop width the tab is still the table of the relationship\'s columns', async () => {
    renderProductLines(1440, [PRODUCT_TITLE, PRODUCT_TITLE]);
    await waitFor(() => expect(document.querySelector('table')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(document.body.textContent).toContain('Globex Line Expansion'));
    expect(cards()).toHaveLength(0);
    const headers = Array.from(document.querySelectorAll('thead th')).map((th) => th.textContent?.trim() ?? '');
    for (const label of ['Opportunity', 'Quantity', 'Sales Price', 'Total']) {
      expect(headers.some((hd) => hd.includes(label)), `a ${label} column`).toBe(true);
    }
  });
});

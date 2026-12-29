/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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

/**
 * What the narrow card shows of an element: its text without the nodes hidden
 * below the card's wide width (`hidden`, shown again only by an `@xl:` class).
 * jsdom applies no stylesheet, so the class is the visibility.
 */
function narrowText(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  for (const hidden of Array.from(clone.querySelectorAll('.hidden'))) hidden.remove();
  return clone.textContent ?? '';
}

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
  // width (-ms-3) and the subtitle clips what falls outside (overflow-hidden).
  expect(line).toHaveClass('-ms-3');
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
            schema={{ type: 'object-grid', objectName: DEAL_OBJECT, columns: ['account', 'quantity', 'probability', 'amount'], pagination: { pageSize: 50 } } as never}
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
    // The separators still read between the parts (the narrow line: the
    // highlight card's wide-only column label is hidden there).
    expect(narrowText(within(card).getByTestId('grid-card-subtitle'))).toBe(`${LONG_ACCOUNT} · Quantity 35 · Probability 60%`);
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

// ── objectstack#39024: plain percent parts, and the highlight card's spread ─
/**
 * objectstack#39024 — a card's percent part is plain text, never the table's
 * progress-bar cell; and a card that follows `highlightFields` spreads into
 * columns once the card is wide (`@container`, `@xl`): each label above
 * its value, the amount the last column under its field label. A zero
 * percent is left out of the narrow line and drawn as a grey dash in its
 * wide column. A card that does not follow `highlightFields` keeps the
 * objectstack#40193 face: the narrow line and the amount line, no columns.
 *
 * jsdom applies no container queries, so the spread is pinned by its
 * structure and classes; the two widths are photographed on the PR.
 */
const ORDER_LINE_OBJECT = 'crm_sales_order_line_39024';
const ORDER_LINE_FIELDS = {
  id: { type: 'text' },
  product_title: { type: 'text', label: 'Product Title' },
  sku: { type: 'text', label: 'SKU' },
  quantity: { type: 'number', label: 'Quantity', scale: 0 },
  unit_price: { type: 'currency', label: 'Sales Price' },
  discount: { type: 'percent', label: 'Discount %', scale: 2 },
  margin: { type: 'formula', label: 'Margin', returnType: 'percent', scale: 1, expression: 'record.discount' },
  total_price: {
    type: 'formula',
    label: 'Total',
    returnType: 'currency',
    expression: 'record.quantity * record.unit_price * (1 - record.discount)',
  },
};
const ORDER_LINES = [
  { id: 'l1', product_title: 'Admin Training Workshop', sku: 'TRN-ADM', quantity: 2, unit_price: 6000, discount: 0.1, margin: 0.25, total_price: 10800 },
  { id: 'l2', product_title: 'AI Agent Seat (Annual)', sku: 'SEAT-AI', quantity: 10, unit_price: 1000, discount: 0, margin: 0.4, total_price: 10000 },
];
const ORDER_LINE_HIGHLIGHTS = ['total_price', 'quantity', 'unit_price', 'discount'];
/** A table that leads with the same fields: its card reads its own columns (objectstack#45792). */
const ORDER_LINE_COLUMNS = ['product_title', ...ORDER_LINE_HIGHLIGHTS];

async function orderLineCards(columns: string[], highlightFields?: string[], rows: Array<Record<string, unknown>> = ORDER_LINES) {
  setWidth(390);
  const dataSource = {
    find: vi.fn(async () => ({ data: rows, total: rows.length, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({
      name,
      nameField: 'product_title',
      ...(highlightFields ? { highlightFields } : {}),
      fields: structuredClone(ORDER_LINE_FIELDS),
    }),
  } as never;
  render(
    <LocalizationProvider value={{ currency: 'USD', locale: 'en' }}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource}>
          <ObjectGrid
            schema={{ type: 'object-grid', objectName: ORDER_LINE_OBJECT, columns: columns.map((field) => ({ field })), pagination: { pageSize: 50 } } as never}
            dataSource={dataSource}
          />
        </SchemaRendererProvider>
      </ActionProvider>
    </LocalizationProvider>,
  );
  await waitFor(() => expect(cards()).toHaveLength(rows.length));
  await waitFor(() => expect(document.body.textContent).toContain('$10,800.00'));
  expect(document.querySelector('table'), 'the card layout, not the table').toBeNull();
  const byTitle = (title: string) => cards().find((card) => titleOf(card) === title)!;
  return { first: byTitle('Admin Training Workshop'), second: byTitle('AI Agent Seat (Annual)'), byTitle };
}
/** The wide line's columns: the subtitle's slots, one per highlighted part. */
const slotsOf = (card: HTMLElement) => {
  const line = within(card).getByTestId('grid-card-subtitle').firstElementChild as HTMLElement;
  return Array.from(line.children) as HTMLElement[];
};
const partByLabel = (card: HTMLElement, label: string) =>
  partsOf(card).find((p) => within(p).queryByTestId('grid-card-subtitle-label')?.textContent?.trim() === label)!;

describe('a card\'s percent part is plain text, and a highlight card spreads when wide (objectstack#39024)', () => {
  it('draws the percent part as its percentage alone: no progress bar on the card', async () => {
    const { first } = await orderLineCards(ORDER_LINE_COLUMNS, ORDER_LINE_HIGHLIGHTS);
    expect(partByLabel(first, 'Discount %').textContent).toMatch(/^Discount % 10\.00\s?%$/);
    expect(within(first).queryByRole('progressbar')).toBeNull();
  });

  it('a percent part on a card that does not follow highlightFields is plain text too', async () => {
    const { first } = await orderLineCards(['product_title', 'quantity', 'discount', 'total_price']);
    expect(partsOf(first).map((p) => p.textContent)).toEqual(['2', expect.stringMatching(/^10\.00\s?%$/)]);
    expect(within(first).queryByRole('progressbar')).toBeNull();
  });

  it('a formula that returns a percent is plain text as well, at its own scale', async () => {
    const { first } = await orderLineCards(['product_title', 'quantity', 'margin', 'total_price'], ['total_price', 'quantity', 'margin']);
    expect(partByLabel(first, 'Margin').textContent).toMatch(/^Margin 25\.0\s?%$/);
    expect(within(first).queryByRole('progressbar')).toBeNull();
  });

  it('spreads by the card\'s own width: columns with the label above the value, the amount last under its label', async () => {
    const { first } = await orderLineCards(ORDER_LINE_COLUMNS, ORDER_LINE_HIGHLIGHTS);
    const subtitle = within(first).getByTestId('grid-card-subtitle');
    const figures = within(first).getByTestId('grid-card-figures');
    // The container is the card itself, so the spread reads the card's
    // width, not the window's (objectstack#41267: nor the row's chip).
    expect(figures.closest('.\\@container')).toBe(first);
    expect(figures).toHaveClass('@xl:flex');
    expect(figures).toContainElement(subtitle);
    expect(figures).toContainElement(within(first).getByTestId('grid-card-amount-line'));
    // The parts become equal columns and lose their separators.
    const line = partsOf(first)[0].parentElement?.parentElement as HTMLElement;
    expect(line).toHaveClass('@xl:grid', '@xl:grid-flow-col', '@xl:auto-cols-fr', '@xl:ms-0');
    for (const part of partsOf(first)) {
      expect(part.parentElement?.firstElementChild).toHaveClass('@xl:hidden');
      expect(within(part).getByTestId('grid-card-subtitle-label')).toHaveClass('@xl:block');
    }
    // The amount: right-aligned, bold, under the field label shown only wide.
    const column = within(first).getByTestId('grid-card-amount-column');
    expect(column).toHaveClass('ms-auto', 'items-end');
    expect(within(column).getByTestId('grid-card-amount-label')).toHaveTextContent('Total');
    expect(within(column).getByTestId('grid-card-amount-label')).toHaveClass('hidden', '@xl:block');
    // Bold through the cell's own weight: a currency cell draws medium.
    expect(within(column).getByTestId('grid-card-amount')).toHaveClass('font-semibold', '**:font-semibold');
    expect(within(column).getByTestId('grid-card-amount').textContent).toBe('$10,800.00');
    // The narrow line reads as before: the label is the same element.
    expect(subtitle.textContent).toMatch(/^Quantity 2 · Sales Price \$6,000\.00 · Discount % 10\.00\s?%$/);
  });

  it('a zero percent is left out of the narrow line and drawn as a grey dash in its wide column', async () => {
    const { second } = await orderLineCards(ORDER_LINE_COLUMNS, ORDER_LINE_HIGHLIGHTS);
    const discount = partByLabel(second, 'Discount %');
    const slot = discount.parentElement as HTMLElement;
    expect(slot).toHaveAttribute('data-zero-percent', 'true');
    expect(slot).toHaveClass('hidden', '@xl:flex');
    expect(within(discount).getByTestId('grid-card-subtitle-zero')).toHaveTextContent('—');
    expect(discount).toHaveClass('text-muted-foreground', '@xl:text-sm');
    expect(discount.textContent).not.toMatch(/0\.00/);
    // The other parts are untouched.
    expect(partByLabel(second, 'Quantity').parentElement).not.toHaveClass('hidden');
  });

  it('CONTROL: a card that does not follow highlightFields keeps the narrow face: no columns, no amount label, a zero shown', async () => {
    const { first, second } = await orderLineCards(['product_title', 'quantity', 'discount', 'total_price']);
    for (const card of [first, second]) {
      expect(within(card).queryByTestId('grid-card-figures')).toBeNull();
      expect(within(card).queryByTestId('grid-card-amount-column')).toBeNull();
      expect(card.querySelector('.\\@container')).toBeNull();
      expect(card.innerHTML).not.toMatch(/@xl:/);
      expectWraps(card);
    }
    const line = within(first).getByTestId('grid-card-amount-line');
    expect([...line.children]).toEqual([within(first).getByTestId('grid-card-amount')]);
    expect(partsOf(second).map((p) => p.textContent)).toEqual(['10', expect.stringMatching(/^0\.00\s?%$/)]);
    expect(partsOf(second)[1].parentElement).not.toHaveAttribute('data-zero-percent');
  });
  // objectstack#39024 L1 rework — a row with an empty value keeps that column,
  // so stacked cards line up; an empty amount keeps the amount column too.
  it('an empty value keeps its slot on a spread card: every card draws the same columns, a grey dash wide and nothing narrow', async () => {
    const rows = [
      ORDER_LINES[0],
      { ...ORDER_LINES[1], discount: null },
      { id: 'l3', product_title: 'Implementation Days', sku: 'IMP-D', quantity: null, unit_price: 1200, discount: 0.05, margin: 0.1, total_price: null },
    ];
    const { first, second, byTitle } = await orderLineCards(
      ORDER_LINE_COLUMNS,
      ORDER_LINE_HIGHLIGHTS,
      rows,
    );
    const third = byTitle('Implementation Days');
    // One slot per highlighted part on every card, whatever the row holds.
    expect([first, second, third].map((card) => slotsOf(card).length)).toEqual([3, 3, 3]);
    // The empty discount: hidden on the narrow line, a grey dash in its wide
    // column under its label, the dash named for assistive technology.
    const discount = slotsOf(second)[2];
    expect(discount).toHaveAttribute('data-empty-value', 'true');
    expect(discount).toHaveClass('hidden', '@xl:flex');
    expect(within(discount).getByTestId('grid-card-subtitle-label')).toHaveTextContent('Discount %');
    const dash = within(discount).getByTestId('grid-card-subtitle-empty');
    expect(dash.querySelector('[aria-hidden="true"]')).toHaveTextContent('—');
    expect(dash.querySelector('.sr-only')).toHaveTextContent('Empty');
    expect(narrowText(within(second).getByTestId('grid-card-subtitle'))).toBe('Quantity 10 · Sales Price $1,000.00');
    // The empty quantity is a slot the same way, first in its line.
    expect(slotsOf(third)[0]).toHaveAttribute('data-empty-value', 'true');
    expect(narrowText(within(third).getByTestId('grid-card-subtitle'))).toMatch(/^ · Sales Price \$1,200\.00 · Discount % 5\.00\s?%$/);
    // The empty amount keeps the amount column wide (a dash under its label)
    // and draws nothing narrow; every amount column shares one minimum width.
    const amountColumns = [first, second, third].map((card) => within(card).getByTestId('grid-card-amount-column'));
    for (const column of amountColumns) expect(column).toHaveClass('@xl:min-w-28');
    expect(amountColumns[2]).toHaveClass('hidden', '@xl:flex');
    expect(within(amountColumns[2]).getByTestId('grid-card-amount-label')).toHaveTextContent('Total');
    expect(within(amountColumns[2]).getByTestId('grid-card-subtitle-empty')).toBeInTheDocument();
    expect(within(third).queryByTestId('grid-card-amount')).toBeNull();
    // A value draws tabular and at the other values' weight when spread.
    expect(partByLabel(first, 'Sales Price')).toHaveClass('@xl:tabular-nums', '@xl:**:font-normal');
  });

  it('every wide column has a label: a part the narrow line leaves unlabelled gets one shown wide only', async () => {
    const { first } = await orderLineCards(
      ['product_title', 'sku', 'quantity', 'discount', 'total_price'],
      ['total_price', 'sku', 'quantity', 'discount'],
    );
    const [sku, quantity, discount] = slotsOf(first);
    const columnLabel = within(sku).getByTestId('grid-card-subtitle-column-label');
    expect(columnLabel).toHaveTextContent('SKU');
    expect(columnLabel).toHaveClass('hidden', '@xl:block');
    // Outside the part: the text part's full text is still its value alone.
    const part = within(sku).getByTestId('grid-card-subtitle-part');
    expect(part).not.toContainElement(columnLabel);
    expect(part).toHaveAttribute('title', 'TRN-ADM');
    // The numeric parts keep the label the narrow line already draws.
    for (const slot of [quantity, discount]) {
      expect(within(slot).queryByTestId('grid-card-subtitle-column-label')).toBeNull();
      expect(within(slot).getByTestId('grid-card-subtitle-label')).toHaveClass('@xl:block');
    }
    // The narrow line reads as before: no label before the text part.
    expect(narrowText(within(first).getByTestId('grid-card-subtitle'))).toMatch(/^TRN-ADM · Quantity 2 · Discount % 10\.00\s?%$/);
  });
});

// ── objectstack#41267: one list, one layout ────────────────────────────────
/**
 * objectstack#41267 — every card of one list spreads (or not) together. The
 * spread is decided by the card's own width, which every card of the list
 * shares; the status chip beside the figures, whose width is the row's own
 * text, and the row's actions menu sit inside that container and never
 * outside it. Measured before this card, the container was the figures' box
 * beside the chip, so a card with a wide chip ("Qualified") fell under the
 * step while its neighbours ("New") spread.
 *
 * jsdom applies no container queries, so this half pins where the container
 * is, for two chip widths; `e2e/phone-card-uniform-spread-41267.spec.ts`
 * measures the two layouts in Chromium around the step.
 */
const LEAD_OBJECT = 'crm_lead_41267';
const LEAD_FIELDS = {
  id: { type: 'text' },
  name: { type: 'text', label: 'Full name' },
  email: { type: 'email', label: 'Email' },
  company: { type: 'text', label: 'Company' },
  title: { type: 'text', label: 'Job title' },
  status: {
    type: 'select',
    label: 'Status',
    options: [
      { value: 'new', label: 'New' },
      { value: 'qualified', label: 'Qualified' },
    ],
  },
};
const LEADS = [
  { id: 'd1', name: 'Mia Park', email: 'mia@northwind.example', company: 'Northwind', title: 'CFO', status: 'new' },
  { id: 'd2', name: 'Nora West', email: 'nora@northwind.example', company: 'Northwind', title: 'Head of Operations', status: 'qualified' },
];

describe('one list draws one card layout, whatever each row\'s chip reads (objectstack#41267)', () => {
  async function leadCards(highlightFields?: string[]) {
    setWidth(390);
    const dataSource = {
      find: vi.fn(async () => ({ data: LEADS, total: LEADS.length, hasMore: false, pageSize: 50 })),
      getObjectSchema: async (name: string) => ({
        name,
        nameField: 'name',
        ...(highlightFields ? { highlightFields } : {}),
        fields: structuredClone(LEAD_FIELDS),
      }),
    } as never;
    render(
      <LocalizationProvider value={{ currency: 'USD', locale: 'en' }}>
        <ActionProvider>
          <SchemaRendererProvider dataSource={dataSource}>
            <ObjectGrid
              schema={{
                type: 'object-grid',
                objectName: LEAD_OBJECT,
                columns: ['name', 'email', 'company', 'title', 'status'].map((field) => ({ field })),
                pagination: { pageSize: 50 },
              } as never}
              dataSource={dataSource}
            />
          </SchemaRendererProvider>
        </ActionProvider>
      </LocalizationProvider>,
    );
    await waitFor(() => expect(cards()).toHaveLength(LEADS.length));
    await waitFor(() => expect(within(cards()[1]).getByTestId('grid-card-status')).toHaveTextContent('Qualified'));
    return cards();
  }

  it('the container is the card, and the chip beside the figures sits inside it, on a narrow and a wide chip alike', async () => {
    const all = await leadCards(['email', 'company', 'title']);
    expect(all.map((card) => within(card).getByTestId('grid-card-status').textContent)).toEqual(['New', 'Qualified']);
    for (const card of all) {
      const figures = within(card).getByTestId('grid-card-figures');
      const chip = within(card).getByTestId('grid-card-status');
      // No amount column: the chip is drawn beside the figures, not in them.
      expect(figures).not.toContainElement(chip);
      // The spread is measured on the card, which holds the chip: the chip's
      // width can never move the card across the step.
      expect(card).toHaveClass('@container');
      expect(figures.closest('.\\@container')).toBe(card);
      expect(chip.closest('.\\@container')).toBe(card);
      expect(card.querySelectorAll('.\\@container')).toHaveLength(0);
    }
    // Both cards carry the same spread classes on the same elements.
    const spreadClasses = (card: HTMLElement) =>
      Array.from(card.querySelectorAll<HTMLElement>('[class*="@xl:"]')).map((el) => el.className);
    expect(spreadClasses(all[0]).length).toBeGreaterThan(0);
    expect(spreadClasses(all[1])).toEqual(spreadClasses(all[0]));
  });

  it('CONTROL: a card that does not follow highlightFields declares no container at all', async () => {
    for (const card of await leadCards()) {
      expect(card).not.toHaveClass('@container');
      expect(card.querySelector('.\\@container')).toBeNull();
    }
  });
});

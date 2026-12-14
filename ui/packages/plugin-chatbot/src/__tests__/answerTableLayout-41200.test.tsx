/**
 * objectstack#41200 — an answer's table lays out by its OWN box, not the
 * window, and its card keeps every column the answer asked for.
 *
 * The chat docks as a narrow panel beside a wide window: the grid's own rule
 * (cards below a 768 px window) gave that panel the wide table, two columns
 * visible and the rest behind a sideways scroll. Control: a wide box keeps the
 * table, and a box not laid out keeps the grid's window rule.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, waitFor, within, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';

import { AnswerTable, CHAT_TABLE_CARD_BELOW_PX, tableDrawsCards } from '../chat/answerTable';
import type { ChatTable } from '../chat/types';

beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = vi.fn(() => false) as never;
  if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = vi.fn() as never;
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn() as never;
});

const ORIGINAL_INNER_WIDTH = window.innerWidth;
const ORIGINAL_RECT = HTMLElement.prototype.getBoundingClientRect;
function setWindowWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
}

/** Every chat-table box measures `px` wide; every other element is untouched. */
function setBoxWidth(px: number) {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.dataset.testid === 'chat-table') return { width: px, height: 400, top: 0, left: 0, right: px, bottom: 400, x: 0, y: 0, toJSON() {} } as DOMRect;
    return ORIGINAL_RECT.call(this);
  };
}

/** A ResizeObserver the test drives: `resizeTo(px)` reports a new box width. */
function installResizeObserver() {
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: ResizeObserverCallback) { callbacks.push(cb); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  return (px: number) => {
    for (const cb of callbacks) cb([{ contentRect: { width: px } } as ResizeObserverEntry], {} as ResizeObserver);
  };
}

afterEach(() => {
  cleanup();
  setWindowWidth(ORIGINAL_INNER_WIDTH);
  HTMLElement.prototype.getBoundingClientRect = ORIGINAL_RECT;
  vi.unstubAllGlobals();
});

const TOTAL = 26;
// No column is the object's status or an amount, so every body column must
// land in the card's subtitle to be seen at all.
const TABLE: ChatTable = {
  object: 'showcase_contact',
  sort: [{ field: 'name', order: 'asc' }],
  columns: ['name', 'email', 'company', 'title', 'city'],
  total: TOTAL,
  askedAt: '2026-12-13T10:00:00.000Z',
};

function viewerSource() {
  const find = vi.fn(async (_object: string, params: Record<string, any> = {}) => {
    const top = params.$top ?? 10;
    const skip = params.$skip ?? 0;
    const rows = Array.from({ length: Math.max(0, Math.min(top, TOTAL - skip)) }, (_, i) => ({
      id: `c-${skip + i}`,
      name: `Person ${skip + i}`,
      email: `p${skip + i}@northwind.test`,
      company: 'Northwind',
      title: `Buyer ${skip + i}`,
      city: 'Oslo',
    }));
    return { data: rows, total: TOTAL, hasMore: skip + rows.length < TOTAL, pageSize: top };
  });
  return {
    find,
    findOne: vi.fn(async () => null),
    getObjectSchema: async (name: string) => ({
      name,
      nameField: 'name',
      fields: {
        id: { type: 'text' },
        name: { type: 'text', label: 'Full name' },
        email: { type: 'email', label: 'Email' },
        company: { type: 'text', label: 'Company' },
        title: { type: 'text', label: 'Job title' },
        city: { type: 'text', label: 'City' },
      },
    }),
  } as any;
}

function renderTable(ds: any) {
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <ActionProvider>
        <AnswerTable table={TABLE} />
      </ActionProvider>
    </SchemaRendererProvider>,
  );
}

describe('tableDrawsCards (objectstack#41200)', () => {
  it('draws cards below the phone breakpoint of the BOX, and keeps the window rule for a box not laid out', () => {
    expect(CHAT_TABLE_CARD_BELOW_PX).toBe(768);
    expect(tableDrawsCards(0)).toBe(false);
    expect(tableDrawsCards(360)).toBe(true);
    expect(tableDrawsCards(767)).toBe(true);
    expect(tableDrawsCards(768)).toBe(false);
    expect(tableDrawsCards(1100)).toBe(false);
  });
});

describe('an answer table in a narrow dock on a wide window (objectstack#41200)', () => {
  it('draws the card rows, each keeping every column the answer asked for, with the card pager', async () => {
    setWindowWidth(1440);
    setBoxWidth(420);
    renderTable(viewerSource());

    const cards = await screen.findAllByTestId('grid-mobile-card');
    expect(cards).toHaveLength(10);
    expect(screen.getByTestId('chat-table')).toHaveAttribute('data-layout', 'cards');
    // The wide table is not drawn beside the cards.
    expect(screen.queryByRole('columnheader', { name: /Job title/ })).toBeNull();

    const first = cards[0];
    expect(within(first).getByTestId('grid-card-title')).toHaveTextContent('Person 0');
    const subtitle = within(first).getByTestId('grid-card-subtitle');
    // All four body columns, the fifth (`city`) included: no column is cut.
    expect(subtitle).toHaveTextContent('p0@northwind.test');
    expect(subtitle).toHaveTextContent('Northwind');
    expect(subtitle).toHaveTextContent('Buyer 0');
    expect(subtitle).toHaveTextContent('Oslo');

    // The pager the cards draw: compact, the same page count the table's has.
    expect(screen.getByTestId('object-grid-card-page-info')).toHaveTextContent(/1.*3/);
  });

  it('follows the box when it resizes, not the window', async () => {
    setWindowWidth(1440);
    setBoxWidth(1000);
    const resizeTo = installResizeObserver();
    renderTable(viewerSource());

    await waitFor(() => expect(screen.getByTestId('chat-table')).toHaveAttribute('data-state', 'read'));
    expect(screen.getByTestId('chat-table')).toHaveAttribute('data-layout', 'table');
    expect(screen.queryAllByTestId('grid-mobile-card')).toHaveLength(0);

    act(() => resizeTo(400));
    expect(await screen.findAllByTestId('grid-mobile-card')).toHaveLength(10);
    expect(screen.getByTestId('chat-table')).toHaveAttribute('data-layout', 'cards');

    act(() => resizeTo(900));
    await waitFor(() => expect(screen.queryAllByTestId('grid-mobile-card')).toHaveLength(0));
    expect(screen.getByTestId('chat-table')).toHaveAttribute('data-layout', 'table');
  });

  it('control: a box not laid out keeps the grid window rule, and a phone window still keeps every column', async () => {
    setWindowWidth(390);
    renderTable(viewerSource());

    const cards = await screen.findAllByTestId('grid-mobile-card');
    expect(screen.getByTestId('chat-table')).toHaveAttribute('data-layout', 'table');
    expect(within(cards[0]).getByTestId('grid-card-subtitle')).toHaveTextContent('Oslo');
  });
});

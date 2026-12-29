/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#12423 — the console page header's icon, title and actions are ONE
 * row in a window under 768px. From there up the page bar takes its place
 * (objectstack#43766, `PageHeader.pageBar-43766.test.tsx`), so the window here
 * is a phone's.
 *
 * objectstack#44686 — the description was hidden on that phone. It is a line
 * of its own under the row now, and it wraps.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { PageHeader } from '../PageHeader';

const realWidth = window.innerWidth;
const setWindowWidth = (value: number) =>
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value });
beforeEach(() => setWindowWidth(390));
afterEach(() => {
  setWindowWidth(realWidth);
  vi.restoreAllMocks();
});

describe('PageHeader is one row on a phone (objectui#12423)', () => {
  it('holds the icon and the title in one flex row, and the actions beside it', () => {
    render(
      <PageHeader
        title="Leads"
        subtitle="People who may buy"
        icon={<svg data-testid="icon" />}
        actions={<button type="button">New</button>}
      />,
    );
    const headings = screen.getByTestId('page-header').querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    const row = headings[0].parentElement!;
    expect(row.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'items-center']));
    expect(row.contains(screen.getByTestId('icon'))).toBe(true);
    // Nothing nests inside the heading's row slot: the h1 holds the title alone.
    expect(headings[0].children).toHaveLength(0);
    expect(headings[0]).toHaveTextContent('Leads');
    // Actions sit on the right, outside the title row.
    expect(row.contains(screen.getByRole('button', { name: 'New' }))).toBe(false);
  });

  it('without a description it is the row alone, with no gap under it', () => {
    render(<PageHeader title="Leads" />);
    const titleRow = screen.getByRole('heading', { level: 1 }).parentElement!.parentElement!;
    expect(titleRow.nextElementSibling).toBeNull();
    expect(screen.queryByTestId('page-header-description')).toBeNull();
  });
});

describe('the description on a phone (objectstack#44686)', () => {
  const LONG = 'Enter both dates: a day before your first movement, and the day you want. Otherwise it shows today.';
  const description = () => screen.getByTestId('page-header-description');
  const toggle = () => screen.queryByTestId('page-header-description-toggle');

  it('is a line under the title row that wraps, drawn at every phone width', () => {
    render(<PageHeader title="Stock on a Past Date" subtitle={LONG} actions={<button type="button">Edit</button>} />);
    expect(description()).toHaveTextContent(LONG);
    const classes = description().className.split(/\s+/);
    expect(classes).not.toContain('hidden');
    expect(classes).not.toContain('truncate');
    // Under the row that holds the title AND the actions, so it has the full width.
    const titleRow = screen.getByRole('heading', { level: 1 }).parentElement!.parentElement!;
    expect(titleRow).toContainElement(screen.getByRole('button', { name: 'Edit' }));
    expect(titleRow.nextElementSibling).toContainElement(description());
    // A text that fits needs no button.
    expect(toggle()).toBeNull();
  });

  it('longer than four lines, it folds with a button that opens it whole and folds it again', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(176);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(88);
    render(<PageHeader title="Stock" subtitle={LONG} />);
    expect(description()).toHaveClass('line-clamp-4');
    expect(toggle()).toHaveAccessibleName('Description');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).toHaveAttribute('aria-controls', description().id);

    act(() => toggle()!.click());
    expect(description()).not.toHaveClass('line-clamp-4');
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');

    act(() => toggle()!.click());
    expect(description()).toHaveClass('line-clamp-4');
  });

  it('opened, it scrolls in a height of its own, so its end and its button stay in reach', () => {
    // The header does not scroll with the page: a text taller than the screen
    // would put both past the edge. Read as classes, jsdom does no layout.
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1100);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(88);
    render(<PageHeader title="Stock" subtitle={LONG} />);
    expect(description()).not.toHaveAttribute('tabindex');

    act(() => toggle()!.click());
    expect(description()).toHaveClass('max-h-[40dvh]', 'overflow-y-auto');
    // The keyboard scrolls it too.
    expect(description()).toHaveAttribute('tabindex', '0');
    // The button is beside the scrolling text, not in it.
    expect(description()).not.toContainElement(toggle());
  });

  it('folded again after it was scrolled, it shows its first line', () => {
    // The same element scrolls and folds, and a browser keeps its position.
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1100);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(88);
    render(<PageHeader title="Stock" subtitle={LONG} />);
    act(() => toggle()!.click());
    description().scrollTop = 388;
    expect(description().scrollTop).toBe(388);

    act(() => toggle()!.click());
    expect(description()).toHaveClass('line-clamp-4');
    expect(description().scrollTop).toBe(0);
  });

  it('on paper it is whole, folded or opened, and the button is not printed', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1100);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(88);
    render(<PageHeader title="Stock" subtitle={LONG} />);
    expect(description()).toHaveClass('print:line-clamp-none');
    expect(toggle()).toHaveClass('print:hidden');

    act(() => toggle()!.click());
    expect(description()).toHaveClass('print:max-h-none', 'print:overflow-visible');
  });
});

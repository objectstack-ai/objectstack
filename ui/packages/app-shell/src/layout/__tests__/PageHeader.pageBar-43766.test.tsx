// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43766 — from 768px up, a page that passes no `posture` (a
 * dashboard, a report, the approvals inbox and the console's other pages)
 * draws the list page's bar: one height, one title size, a small icon and
 * 28px actions, with the description behind an info icon beside the title.
 * Under 768px it keeps the taller row the `PageHeader.oneRow-12423` and
 * `PageHeader.subtitle` suites pin.
 *
 * happy-dom applies no stylesheet and lays nothing out: sizes are read as
 * classes, and the fold case brings a small layout model.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PAGE_BAR_HEIGHT } from '@object-ui/components';
import { PageHeader } from '../PageHeader';

const DESCRIPTION = 'What the sales team watches';

const realWidth = window.innerWidth;
const setWindowWidth = (value: number) =>
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value });

beforeEach(() => setWindowWidth(1280));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setWindowWidth(realWidth);
});

const classes = (el: Element) => el.className.split(/\s+/);
const header = () => screen.getByTestId('page-header');
const info = () => within(header()).getByTestId('page-header-info');
const description = () => screen.queryByTestId('page-header-description');

describe('a page with no posture draws the list page\'s bar (objectstack#43766)', () => {
  it('has the list bar\'s height, title and icon size, and no accent line', () => {
    const page = <svg data-testid="icon" />;
    const { unmount } = render(<PageHeader title="Tasks" posture="list" icon={page} />);
    const list = {
      height: classes(header()).filter((c) => c === PAGE_BAR_HEIGHT),
      title: classes(screen.getByRole('heading', { level: 1 })).filter((c) => /^(text|font|leading)-/.test(c)),
      children: header().children.length,
    };
    unmount();

    render(<PageHeader title="Sales" subtitle={DESCRIPTION} icon={page} />);
    expect(header()).toHaveAttribute('data-posture', 'row');
    expect(list.height).toEqual([PAGE_BAR_HEIGHT]);
    expect(classes(header())).toContain(PAGE_BAR_HEIGHT);
    expect(list.title).toEqual(expect.arrayContaining(['text-sm', 'font-medium']));
    expect(classes(screen.getByRole('heading', { level: 1 }))).toEqual(expect.arrayContaining(list.title));
    expect(classes(screen.getByTestId('page-header-icon'))).toEqual(
      expect.arrayContaining(['[&_svg]:h-4', '[&_svg]:w-4']),
    );
    // One child, the row: the accent line is the phone row's and Setup's.
    expect(list.children).toBe(1);
    expect(header().children).toHaveLength(1);
  });

  it('draws the page\'s own actions and Refresh 28px high, whatever size the page gave them', () => {
    render(
      <PageHeader
        title="Sales"
        refresh={{ onRefresh: () => {}, label: 'Refresh' }}
        actions={
          <>
            <button type="button" className="h-9">Edit</button>
            <a href="#new" className="h-10">New</a>
          </>
        }
      />,
    );
    const actions = screen.getByRole('button', { name: 'Edit' }).parentElement!;
    expect(actions).toBe(screen.getByRole('link', { name: 'New' }).parentElement);
    expect(classes(actions)).toContain('[&_:is(a,button)]:h-7');
    const refresh = classes(screen.getByTestId('page-header-refresh'));
    expect(refresh).toEqual(expect.arrayContaining(['h-7', 'w-7']));
    expect(refresh).not.toContain('h-8');
  });

  it('keeps a crumb, a link, in the bar after the title', () => {
    render(<PageHeader title="Mail" subtitle={DESCRIPTION} breadcrumb={<a href="#all">All settings</a>} />);
    const crumb = within(header()).getByRole('link', { name: 'All settings' });
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(crumb.parentElement!.parentElement).toBe(h1.parentElement);
    expect(h1.compareDocumentPosition(crumb) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('changes form when the window crosses 768px', () => {
    const listeners = new Set<() => void>();
    vi.spyOn(window, 'matchMedia').mockImplementation(
      () =>
        ({
          addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
          removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
        }) as unknown as MediaQueryList,
    );
    const resizeTo = (width: number) => {
      setWindowWidth(width);
      act(() => listeners.forEach((listener) => listener()));
    };
    render(<PageHeader title="Sales" subtitle={DESCRIPTION} />);
    expect(classes(header())).toContain(PAGE_BAR_HEIGHT);

    resizeTo(767);
    expect(classes(header())).not.toContain(PAGE_BAR_HEIGHT);
    expect(screen.queryByTestId('page-header-info')).toBeNull();
    expect(within(header()).getByText(DESCRIPTION).tagName).toBe('P');

    resizeTo(768);
    expect(classes(header())).toContain(PAGE_BAR_HEIGHT);
    expect(within(header()).queryByText(DESCRIPTION)).toBeNull();
  });
});

describe('the description behind the info icon (objectstack#43766)', () => {
  it('is not in the bar until asked for, and a page without one draws no icon', () => {
    const { rerender } = render(<PageHeader title="Sales" subtitle={DESCRIPTION} />);
    expect(screen.queryByText(DESCRIPTION)).toBeNull();
    expect(info()).toHaveAccessibleName('Description');
    expect(info()).not.toHaveAttribute('aria-describedby');

    rerender(<PageHeader title="Sales" />);
    expect(screen.queryByTestId('page-header-info')).toBeNull();
  });

  it('opens on keyboard focus as the icon\'s description, keeps the focus there, and closes on Escape', () => {
    render(<PageHeader title="Sales" subtitle={DESCRIPTION} />);
    act(() => info().focus());
    expect(description()).toHaveTextContent(DESCRIPTION);
    expect(info()).toHaveAccessibleDescription(DESCRIPTION);
    expect(info()).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(description()).toBeNull();
    expect(info()).toHaveFocus();
  });

  it('opens on a tap or click, stays open on a second one, and closes on a press elsewhere', () => {
    vi.useFakeTimers();
    render(<PageHeader title="Sales" subtitle={DESCRIPTION} />);
    fireEvent.click(info());
    fireEvent.click(info());
    expect(description()).toHaveTextContent(DESCRIPTION);

    // The popover listens for a press outside from the next tick on, and
    // closes on that press's click.
    act(() => vi.advanceTimersByTime(1));
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    act(() => vi.advanceTimersByTime(1));
    expect(description()).toBeNull();
  });

  it('opens under a resting mouse, stays while the mouse is on the text, and closes once it has left both', () => {
    vi.useFakeTimers();
    render(<PageHeader title="Sales" subtitle={DESCRIPTION} />);
    const mouse = { pointerType: 'mouse' };
    const rest = () => act(() => vi.advanceTimersByTime(1000));

    fireEvent.pointerEnter(info(), mouse);
    expect(description()).toBeNull();
    rest();
    expect(description()).toHaveTextContent(DESCRIPTION);

    fireEvent.pointerLeave(info(), mouse);
    fireEvent.pointerEnter(description()!, mouse);
    rest();
    expect(description()).toHaveTextContent(DESCRIPTION);

    fireEvent.pointerLeave(description()!, mouse);
    rest();
    expect(description()).toBeNull();
  });
});

describe('the page bar folds its actions before it cuts its title (objectstack#43766)', () => {
  it('folds once the title alone no longer fits, and opens again when it does', () => {
    // The model: 300px of actions, 100px folded, a 400px title; the text block
    // gets the rest of `width`.
    let width = 1000;
    const cluster = () => (screen.queryByTestId('folded') ? 100 : 300);
    const rect = (w: number) => ({ width: w, height: 0, top: 0, left: 0, right: w, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('[data-testid="page-header-actions"]')) return rect(cluster());
      return rect(this.tagName === 'H1' ? Math.min(400, width - cluster()) : 0);
    });
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'H1' ? 400 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelector(':scope > h1') ? width - cluster() : 0;
    });
    const page = () => (
      <PageHeader
        title="A title of four hundred pixels"
        subtitle={DESCRIPTION}
        actions={<span data-testid="whole" />}
        foldedActions={<span data-testid="folded" />}
      />
    );
    const { rerender } = render(page());
    expect(screen.getByTestId('whole')).toBeInTheDocument();

    width = 650;
    rerender(page());
    expect(screen.getByTestId('folded')).toBeInTheDocument();

    width = 1000;
    rerender(page());
    expect(screen.getByTestId('whole')).toBeInTheDocument();
  });
});

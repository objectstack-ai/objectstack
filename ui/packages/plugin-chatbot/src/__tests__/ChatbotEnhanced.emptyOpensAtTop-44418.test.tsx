/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#44418 — an empty conversation taller than its room opens at its
 * top and stays there when its recent conversations arrive; a conversation
 * with messages follows its end.
 *
 * Real subject: the real `ChatbotEnhanced` and the real `use-stick-to-bottom`.
 * happy-dom lays nothing out, so the test supplies what a browser would: the
 * heights of the scroll area, a scroll position kept in whole pixels between the
 * area's two ends, and a `ResizeObserver` it reports growth through.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ChatbotEnhanced } from '../ChatbotEnhanced';

const ROOM = 370;
/** Where `StickToBottom` rests when it follows the end: one pixel short of it. */
const endOf = (contentHeight: number) => contentHeight - 1 - ROOM;

let contentHeight = 0;
let scrollTop = 0;
let observers: Array<{ target: Element | null; report: () => void }> = [];

const scroller = () => screen.getByRole('log').firstElementChild as HTMLElement;

/** The content is now this tall: the layout, then the resize the browser reports. */
async function contentGrowsTo(px: number) {
  contentHeight = px;
  await act(async () => {
    for (const observer of observers) {
      if (observer.target === scroller().firstElementChild) observer.report();
    }
  });
}

/** Runs the animation frames of a scroll to its end; the clock is the test's. */
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(3000); });

beforeEach(() => {
  vi.useFakeTimers();
  contentHeight = 0;
  scrollTop = 0;
  observers = [];
  vi.stubGlobal('ResizeObserver', class {
    private readonly entry: { target: Element | null; report: () => void };
    constructor(callback: ResizeObserverCallback) {
      this.entry = {
        target: null,
        report: () =>
          callback(
            [{ contentRect: { height: contentHeight } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          ),
      };
      observers.push(this.entry);
    }
    observe(target: Element) { this.entry.target = target; }
    unobserve() {}
    disconnect() { observers = observers.filter((o) => o !== this.entry); }
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => contentHeight);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => ROOM);
  const withinArea = (px: number) => Math.max(0, Math.min(Math.round(px), contentHeight - ROOM));
  vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(() => withinArea(scrollTop));
  vi.spyOn(HTMLElement.prototype, 'scrollTop', 'set').mockImplementation((px) => { scrollTop = withinArea(px); });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const message = (id: string, role: 'user' | 'assistant' = 'user') => ({ id, role, content: `text of ${id}` });
const emptyState = () => <p>Good morning</p>;

describe('ChatbotEnhanced: an empty conversation opens at its top (objectstack#44418)', () => {
  it('opens at the top when the empty state is taller than its room', async () => {
    render(<ChatbotEnhanced messages={[]} renderEmptyState={emptyState} />);
    await contentGrowsTo(440);
    await settle();
    expect(scroller().scrollTop).toBe(0);
  });

  it('stays at the top when the recent conversations arrive after the first drawing', async () => {
    render(<ChatbotEnhanced messages={[]} renderEmptyState={emptyState} />);
    await contentGrowsTo(300);
    await contentGrowsTo(440);
    await settle();
    expect(scroller().scrollTop).toBe(0);
  });

  it('opens the built-in empty state at the top too', async () => {
    render(<ChatbotEnhanced messages={[]} suggestions={['Count my deals']} />);
    await contentGrowsTo(440);
    await settle();
    expect(scroller().scrollTop).toBe(0);
  });

  it('leaves the reader where they scrolled to when the empty state grows', async () => {
    render(<ChatbotEnhanced messages={[]} renderEmptyState={emptyState} />);
    await contentGrowsTo(440);
    scroller().scrollTop = 40;
    fireEvent.scroll(scroller());
    await contentGrowsTo(500);
    await settle();
    expect(scroller().scrollTop).toBe(40);
  });

  it('a conversation with messages opens at its end', async () => {
    render(<ChatbotEnhanced messages={[message('m1')]} renderEmptyState={emptyState} />);
    await contentGrowsTo(900);
    await settle();
    expect(scroller().scrollTop).toBeGreaterThanOrEqual(endOf(900));
  });

  it('follows the end from the first message on, in the same scroll area and composer', async () => {
    const { rerender } = render(<ChatbotEnhanced messages={[]} renderEmptyState={emptyState} />);
    await contentGrowsTo(440);
    const area = scroller();
    const composer = screen.getByRole('textbox');
    composer.focus();

    rerender(<ChatbotEnhanced messages={[message('m1')]} renderEmptyState={emptyState} />);
    await contentGrowsTo(120);
    rerender(
      <ChatbotEnhanced
        messages={[message('m1'), message('m2', 'assistant')]}
        renderEmptyState={emptyState}
      />,
    );
    await contentGrowsTo(900);
    await settle();
    expect(area.scrollTop).toBeGreaterThanOrEqual(endOf(900));
    expect(scroller()).toBe(area);
    expect(screen.getByRole('textbox')).toBe(composer);
    expect(document.activeElement).toBe(composer);
  });

  it('goes back to the top when the conversation is cleared in place, and follows the next one', async () => {
    const { rerender } = render(<ChatbotEnhanced messages={[message('m1')]} renderEmptyState={emptyState} />);
    await contentGrowsTo(900);
    await settle();
    expect(scroller().scrollTop).toBeGreaterThanOrEqual(endOf(900));

    rerender(<ChatbotEnhanced messages={[]} renderEmptyState={emptyState} />);
    fireEvent.scroll(scroller());
    await contentGrowsTo(440);
    await settle();
    expect(scroller().scrollTop).toBe(0);

    rerender(<ChatbotEnhanced messages={[message('m2')]} renderEmptyState={emptyState} />);
    await contentGrowsTo(900);
    await settle();
    expect(scroller().scrollTop).toBeGreaterThanOrEqual(endOf(900));
  });
});

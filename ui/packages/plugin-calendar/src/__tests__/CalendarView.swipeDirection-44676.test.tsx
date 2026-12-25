/**
 * objectstack#44676 — a swipe over the calendar pulls in the page beside it.
 * The next one lies to the right, or to the left in a right-to-left page.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CalendarView } from '../CalendarView';

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('dir');
});

describe.each([
  { dir: 'ltr', next: -1 },
  { dir: 'rtl', next: 1 },
])('a swipe on the calendar in a $dir page (objectstack#44676)', ({ dir, next }) => {
  it.each([
    { side: 'from the next page', by: next, month: 6 },
    { side: 'from the previous page', by: -next, month: 4 },
  ])('a drag $side goes there', ({ by, month }) => {
    document.documentElement.setAttribute('dir', dir);
    const onNavigate = vi.fn();
    render(<CalendarView events={[]} view="month" currentDate={new Date(2026, 5, 15)} onNavigate={onNavigate} />);
    const grid = screen.getByRole('grid');
    fireEvent.touchStart(grid, { touches: [{ clientX: 200 }] });
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 200 + by * 120 }] });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect((onNavigate.mock.calls[0][0] as Date).getMonth()).toBe(month);
  });
});

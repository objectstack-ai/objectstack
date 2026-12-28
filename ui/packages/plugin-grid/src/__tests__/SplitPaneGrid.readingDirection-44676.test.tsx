/**
 * objectstack#44676 — the frozen pane starts the row, so in a right-to-left
 * page it is on the right and a drag of its edge to the left widens it.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SplitPaneGrid } from '../SplitPaneGrid';

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('dir');
  vi.restoreAllMocks();
});

describe.each([
  { dir: 'ltr', widen: 1 },
  { dir: 'rtl', widen: -1 },
])('the divider of a split grid in a $dir page (objectstack#44676)', ({ dir, widen }) => {
  it('widens the frozen pane when dragged away from it', () => {
    document.documentElement.setAttribute('dir', dir);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000);
    const onResize = vi.fn();
    render(<SplitPaneGrid frozenWidth={300} onResize={onResize} left="Names" right="Months" />);
    fireEvent.pointerDown(screen.getByRole('separator'), { clientX: 500 });
    fireEvent.pointerMove(document, { clientX: 500 + widen * 80 });
    expect(onResize).toHaveBeenLastCalledWith(380);
    fireEvent.pointerUp(document);
  });
});

/**
 * objectstack#44676 — a long text in a line cell grows the way its line runs.
 *
 * The focused input floats over the cells that follow it, as far as the grid's
 * box allows. In a right-to-left page those cells are on its left, so the room
 * it may take is counted to the box's left edge.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GrowingCellInput } from './gridCellPanels';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A box from 0 to 1000 and a cell from 300 to 400, whose text needs far more. */
function grownWidth(dir: 'ltr' | 'rtl') {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(5000);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return (this.hasAttribute('data-line-items-scroll') ? { left: 0, right: 1000 } : { left: 300, right: 400 }) as DOMRect;
  });
  render(
    <div data-line-items-scroll="" style={{ direction: dir }}>
      <GrowingCellInput aria-label="Text" defaultValue="A long text" style={{ direction: dir }} />
    </div>,
  );
  const input = screen.getByRole('textbox', { name: 'Text' });
  act(() => input.focus());
  return input;
}

describe('a growing line cell (objectstack#44676)', () => {
  it.each([
    ['ltr', '696px'],
    ['rtl', '396px'],
  ] as const)('%s: it stops at the edge its line runs to', (dir, width) => {
    const input = grownWidth(dir);
    expect(input.style.width).toBe(width);
    expect(input).toHaveClass('start-0');
  });
});

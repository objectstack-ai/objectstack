/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44685: the hint of a list's cell is the text the cell shows, or
 * there is none. It was the stored value: "Own Use" answered `own_use`, "piece"
 * answered `H87`. This DOM has no layout, so `innerText` is read only where a
 * case defines it; the hint in a browser was measured on the card.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { EmptyValue } from '../../../custom/empty';
import '../data-table';

afterEach(cleanup);

type Cell = (value: unknown, row: unknown) => React.ReactNode;

/** One cell holding `value`, drawn by `cell`, with the mouse on it. */
function hover(value: unknown, cell?: Cell, column: Record<string, unknown> = {}): HTMLElement {
  const Table = ComponentRegistry.get('data-table') as React.ComponentType<{ schema: unknown }>;
  render(
    <Table
      schema={{
        type: 'data-table',
        data: [{ id: '1', field: value }],
        columns: [{ header: 'Field', accessorKey: 'field', cell, ...column }],
        pagination: false,
        searchable: false,
      }}
    />,
  );
  const shown = document.querySelector<HTMLElement>('[data-slot="cell-display"]')!;
  fireEvent.mouseEnter(shown);
  return shown;
}

describe('the hint of a list cell (objectstack#44685)', () => {
  it.each<[string, unknown, string]>([
    ['a select', 'own_use', 'Own Use'],
    ['a unit', 'H87', 'piece'],
    ['a currency', 1200, '€1,200.00'],
    ['a percent', 0.45, '45%'],
    ['a date', '2025-03-04', '2025年3月4日'],
    ['a long text', 'Written off after the yearly counting', 'Written off after the yearly counting'],
  ])('%s: the drawn text', (_what, stored, drawn) => {
    expect(hover(stored, () => <span>{drawn}</span>)).toHaveAttribute('title', drawn);
  });

  it('a column that draws its own value: that text, a date as it is drawn', () => {
    expect(hover('Shelves')).toHaveAttribute('title', 'Shelves');
    cleanup();
    const date = hover('2020-03-04');
    expect(date.textContent).not.toBe('2020-03-04');
    expect(date).toHaveAttribute('title', date.textContent!);
  });

  it('several badges: as the browser lays them out, for a list of values too', () => {
    const drawn = hover(['a', 'b'], () => [<span key="a">First</span>, <span key="b">Second</span>]);
    Object.defineProperty(drawn, 'innerText', { value: 'First\nSecond' });
    fireEvent.mouseEnter(drawn);
    expect(drawn).toHaveAttribute('title', 'First\nSecond');
  });

  it.each<[string, unknown, Cell]>([
    ['an icon', true, () => <svg />],
    ['the empty mark', '', () => <EmptyValue />],
    ['nothing', null, () => null],
  ])('a cell that shows no text has none: %s', (_what, stored, cell) => {
    expect(hover(stored, cell)).not.toHaveAttribute('title');
  });

  it.each(['masked', 'foreignKey', 'fitContent'])('none on a `%s` column', (flag) => {
    expect(hover('stored', () => <span>Drawn</span>, { [flag]: true })).not.toHaveAttribute('title');
  });

  it('is gone with the mouse, so a node drawn again for another row keeps none', () => {
    const shown = hover('own_use', () => <span>Own Use</span>);
    fireEvent.mouseLeave(shown);
    expect(shown).not.toHaveAttribute('title');
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The cell wrapper draws no `title` tooltip carrying a placeholder email
 * (ruling 7828495574). plugin-auth stores `u-<token>@placeholder.invalid` for
 * a user with no real address; the email cell draws it as empty, and the
 * wrapper's tooltip was `String(cellValue)`, so a hover showed the address the
 * cell withholds. CONTROL: a real address in the same column keeps its
 * tooltip, so a wrapper that dropped every tooltip would fail.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import '../data-table';

const PLACEHOLDER = 'u-abcdefghijklmnopqrst@placeholder.invalid';
const REAL = 'ada@example.com';

afterEach(() => cleanup());

function renderTable() {
  const DataTable = ComponentRegistry.get('data-table') as any;
  if (!DataTable) throw new Error('data-table not registered');
  return render(
    <DataTable
      schema={{
        type: 'data-table',
        data: [
          { id: '1', name: 'Ada', email: REAL },
          { id: '2', name: 'Phone only', email: PLACEHOLDER },
        ],
        columns: [
          { header: 'Name', accessorKey: 'name' },
          // The producer's shape: the email face draws the cell through `cell`
          // (and draws a placeholder as empty), the wrapper reads the raw value.
          {
            header: 'Email',
            accessorKey: 'email',
            cell: (value: unknown) => (value === PLACEHOLDER ? '' : String(value)),
          },
        ],
        pagination: false,
        searchable: false,
      }}
    />,
  );
}

/** The body cell under the header `label` in row `row` (0-based). */
function cellUnder(label: string, row: number): HTMLElement {
  const headers = Array.from(document.querySelectorAll('thead th'));
  const index = headers.findIndex((th) => (th.textContent ?? '').trim() === label);
  expect(index, `CONTROL: a "${label}" header rendered`).toBeGreaterThanOrEqual(0);
  const cell = document.querySelectorAll('tbody tr')[row]?.children[index] as HTMLElement | undefined;
  expect(cell?.tagName, `CONTROL: the "${label}" body cell of row ${row} exists`).toBe('TD');
  return cell!;
}

/** The hint under the mouse: the cell is entered first, for the hint is read then (objectstack#44685). */
function hintOf(cell: HTMLElement): string | null {
  const shown = cell.querySelector('[data-slot="cell-display"]')!;
  fireEvent.mouseEnter(shown);
  return shown.getAttribute('title');
}

describe('data-table — a placeholder email draws no tooltip (ruling 7828495574)', () => {
  it('the placeholder cell has no `title`; a real address keeps its own', () => {
    renderTable();
    expect(
      hintOf(cellUnder('Email', 0)),
      'CONTROL: a real address keeps its tooltip',
    ).toBe(REAL);
    expect(
      cellUnder('Email', 1).querySelector('[data-slot="cell-display"]'),
      'CONTROL: the placeholder row drew its cell wrapper',
    ).not.toBeNull();
    expect(
      hintOf(cellUnder('Email', 1)),
      'the placeholder cell carries no tooltip',
    ).toBeNull();
    expect(document.body.innerHTML, 'the placeholder address is nowhere in the DOM').not.toContain(
      'placeholder.invalid',
    );
  });
});

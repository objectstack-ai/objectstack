/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42846 — a number column that carries the record link draws its
 * value under its header.
 *
 * The console hands every record link an arrow (`recordLinkAdornment`), and the
 * pair sits in a flex row. `text-right` on the cell does not move a flex row's
 * children, so the header stood at the right and the figure at the left. The
 * headless DOM lays nothing out, so the pin is the row's own justification.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';

registerAllFields();

const ROWS = [{ id: 'r1', hours: 40, name: 'Alice' }];

async function linkRow(columns: unknown[]): Promise<HTMLElement> {
  const schema: any = {
    type: 'object-grid' as const,
    objectName: 'test_object',
    columns,
    data: { provider: 'value', items: ROWS },
  };
  render(
    <ActionProvider>
      <ObjectGrid schema={schema} recordLinkAdornment={() => <button type="button">↗</button>} />
    </ActionProvider>,
  );
  await waitFor(() => expect(screen.getAllByTestId('link-cell-trailing')).toHaveLength(1));
  return screen.getByTestId('link-cell-trailing');
}

describe('ObjectGrid — the record link follows its column\'s alignment (objectstack#42846)', () => {
  it('a number column sets the link and its arrow at the right', async () => {
    const row = await linkRow([{ field: 'hours', label: 'Hours', type: 'number' }, { field: 'name', label: 'Name' }]);
    expect(row).toHaveTextContent('40');
    expect(row.closest('td')).toHaveClass('text-right');
    expect(row).toHaveClass('justify-end');
  });

  it('an authored alignment is followed as well', async () => {
    const row = await linkRow([{ field: 'name', label: 'Name', align: 'center' }]);
    expect(row).toHaveClass('justify-center');
  });

  it('a text column is untouched (control)', async () => {
    const row = await linkRow([{ field: 'name', label: 'Name' }]);
    expect(row).toHaveTextContent('Alice');
    expect(row.className).not.toMatch(/justify-/);
  });
});

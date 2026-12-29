/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InlineEditProvider } from '@object-ui/react';
import { HeaderHighlight } from '../HeaderHighlight';

/**
 * objectstack#43162 — an empty file field in the highlights strip draws the
 * same one Upload button the record sections draw in their edit state, centred
 * in the row line of the inputs beside it, not the full drop area.
 */
const objectSchema = {
  fields: {
    owner: { type: 'text' },
    contract: { type: 'file' },
  },
};
const fields = [
  { name: 'owner', label: 'Owner' },
  { name: 'contract', label: 'Contract' },
] as any;
const data = { owner: 'Alice', contract: null };

describe('HeaderHighlight — compact file editor (objectstack#43162)', () => {
  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  it('draws one Upload button in the row line for an empty file highlight', () => {
    render(
      <InlineEditProvider canEdit>
        <HeaderHighlight fields={fields} data={data} objectSchema={objectSchema} />
      </InlineEditProvider>,
    );
    fireEvent.doubleClick(screen.getByText('Alice')); // enter the shared edit session
    const button = screen.getByTestId('file-field-compact-button');
    const line = button.closest('[data-inline-row-line]') as HTMLElement | null;
    expect(line).not.toBeNull();
    expect(line!.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['flex', 'min-h-10', 'items-center']),
    );
  });
});

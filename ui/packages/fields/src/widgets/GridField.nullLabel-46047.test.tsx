/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A line grid cell that is not typed in reads its field's `nullLabel` where the
 * stored value is `null` (objectstack#46047). The host carries the word onto
 * the column in memory.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';

afterEach(cleanup);

const limit = { name: 'limit', label: 'Limit', type: 'currency', nullLabel: 'Unlimited' };
const draw = (column: object, row: object, props: object = {}) =>
  render(<GridField value={[row]} onChange={() => {}} field={{ columns: [{ name: 'item', label: 'Item', type: 'text' }, column] } as never} {...props} />).container;
const stored = { id: '1', item: 'A', limit: null };

describe.each([
  ['read-only table', limit, { readonly: true }],
  ['list mode', limit, { displayMode: 'list', onRowExpand: () => {} }],
  ['computed cell', { ...limit, computed: true }, {}],
])('the %s (objectstack#46047)', (_face, column, props) => {
  it('reads the word for null, and the dash for a value the line does not carry', () => {
    expect(draw(column, stored, props)).toHaveTextContent('Unlimited');
    cleanup();
    const absent = draw(column, { id: '1', item: 'A' }, props);
    expect(absent).not.toHaveTextContent('Unlimited');
    expect(absent).toHaveTextContent('—');
    cleanup();
    expect(draw(column, { ...stored, limit: 0 }, props)).not.toHaveTextContent('Unlimited');
  });
});

describe('a cell in the editing grid (objectstack#46047)', () => {
  const placeholder = () => (screen.getByLabelText('Limit') as HTMLInputElement).placeholder;

  it('a locked amount reads the word, with no currency sign beside it', () => {
    const root = draw({ ...limit, uiReadonly: true }, stored);
    expect(screen.getByLabelText('Limit')).toBeDisabled();
    expect(placeholder()).toBe('Unlimited');
    // A word longer than the column is cut with an ellipsis and read whole on hover.
    expect(screen.getByLabelText('Limit')).toHaveAttribute('title', 'Unlimited');
    expect(root.querySelector('bdi')).toBeNull();
  });

  it('a cell that takes typing stays blank, and so does a line not saved yet', () => {
    draw(limit, stored);
    expect(placeholder()).toBe('');
    cleanup();
    draw({ ...limit, uiReadonly: true }, { item: 'A', limit: null });
    expect(placeholder()).toBe('');
  });
});

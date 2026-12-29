/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InlineFieldInput } from '../InlineFieldInput';

/**
 * objectstack#43162 — in a record section's edit state, a checkbox and the
 * compact Upload button are shorter than the 40 px inputs of their row. They
 * are drawn in a box as tall as that input with the control centred in it, so
 * the controls of one row share one middle line. jsdom has no layout, so the
 * test reads the classes that make the line: `min-h-10` (the input's `h-10`)
 * and `items-center` on a flex box that holds the control.
 */
function rowLineOf(el: HTMLElement): HTMLElement | null {
  return el.closest('[data-inline-row-line]');
}

function expectRowLine(box: HTMLElement | null) {
  expect(box).not.toBeNull();
  const classes = box!.className.split(/\s+/);
  expect(classes).toEqual(expect.arrayContaining(['flex', 'min-h-10', 'items-center']));
}

describe('InlineFieldInput row line (objectstack#43162)', () => {
  it('draws a checkbox in the row line of the inputs beside it', () => {
    render(
      <InlineFieldInput
        field={{ name: 'active', type: 'boolean', widget: 'checkbox' }}
        value={true}
        onChange={vi.fn()}
      />,
    );
    expectRowLine(rowLineOf(screen.getByRole('checkbox')));
  });

  it('draws a switch in the row line too', () => {
    render(
      <InlineFieldInput field={{ name: 'active', type: 'boolean', widget: 'switch' }} value={false} onChange={vi.fn()} />,
    );
    expectRowLine(rowLineOf(screen.getByRole('switch')));
  });

  it('draws the compact Upload button in the row line', () => {
    render(
      <InlineFieldInput
        field={{ name: 'contract', type: 'file' }}
        value={null}
        onChange={vi.fn()}
        compact
      />,
    );
    expectRowLine(rowLineOf(screen.getByTestId('file-field-compact-button')));
  });

  it('leaves the full dropzone, which is taller than the line, outside it', () => {
    const { container } = render(
      <InlineFieldInput field={{ name: 'contract', type: 'file' }} value={null} onChange={vi.fn()} />,
    );
    expect(screen.queryByTestId('file-field-compact-button')).toBeNull();
    expect(container.querySelector('[data-inline-row-line]')).toBeNull();
  });
});

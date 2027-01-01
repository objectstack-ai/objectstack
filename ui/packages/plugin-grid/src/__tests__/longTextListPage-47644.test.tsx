/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47644 — the object's own list page does not change: a long text
 * in an `ObjectGrid` keeps its width and its one line. The related tab draws
 * the same grid inside `GridLongTextProvider`, and only there the text gives
 * its width up.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { GridLongTextProvider } from '@object-ui/components';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';

registerAllFields();
afterEach(cleanup);

const LONG = 'The lid of the large container is broken on one side and we need it for an event on Saturday.';
const FIELDS = { body: { type: 'textarea', label: 'Text' }, channel: { type: 'text', label: 'Channel' } };

async function draw(named?: string[]) {
  const grid = (
    <ActionProvider>
      <ObjectGrid
        schema={{ type: 'object-grid', objectName: 'message', columns: ['body', 'channel'], data: { provider: 'value', items: [{ id: 'm1', body: LONG, channel: 'Email' }] } } as never}
        objectFields={FIELDS}
      />
    </ActionProvider>
  );
  render(named ? <GridLongTextProvider columns={named}>{grid}</GridLongTextProvider> : grid);
  await waitFor(() => expect(screen.getByText('Email')).toBeInTheDocument());
  return {
    head: document.querySelector<HTMLElement>('thead th[data-column-key="body"]')!,
    text: screen.getByText(LONG).closest<HTMLElement>('[data-slot="cell-display"]')!,
  };
}

describe('a long text in an object grid (objectstack#47644)', () => {
  it('keeps its width and its one line on the list page', async () => {
    const { head, text } = await draw();
    expect(head.style.width).toBe('400px');
    expect(text).toHaveClass('truncate');
  });

  it('CONTROL: inside the related list it gives its width up and shows two lines', async () => {
    const { head, text } = await draw(['body']);
    expect(head.style.width).toBe('100%');
    expect(text).toHaveClass('line-clamp-2');
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45420: in a right-to-left page the record reader stands on the
 * other edge, so dragging its handle the other way widens it. The handle is on
 * the reader's edge toward the conversation in both directions.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => null,
}));

import { RecordReaderHost } from '../RecordReaderDrawer.js';
import { RecordReaderContext } from '../recordReader.js';

function OpenReader() {
  const reader = React.useContext(RecordReaderContext);
  return (
    <button type="button" onClick={() => reader?.open({ objectName: 'policy', recordId: 'p1' }, () => {})}>
      Cited record
    </button>
  );
}

/** Opens the reader and drags its handle; the width it ends at, from a sheet 500 px wide. */
function dragged(side: 'left' | 'right', dir: 'ltr' | 'rtl', by: number): number {
  document.documentElement.setAttribute('dir', dir);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
  render(
    <MemoryRouter>
      <RecordReaderHost side={side}>
        <OpenReader />
      </RecordReaderHost>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cited record' }));
  const sheet = screen.getByTestId('record-reader');
  sheet.getBoundingClientRect = () => ({ width: 500 }) as DOMRect;
  fireEvent.pointerDown(screen.getByTestId('record-reader-resize'), { button: 0, pointerId: 1, clientX: 700 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 700 + by });
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 700 + by });
  return Number(window.localStorage.getItem('objectstack:record-reader-width'));
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute('dir');
});

describe('the record reader’s width drag follows the page (objectstack#45420)', () => {
  it.each([
    // The side as a left-to-right page has it, the page's direction, and which way widens it.
    ['right', 'ltr', -100],
    ['left', 'ltr', 100],
    ['right', 'rtl', 100],
    ['left', 'rtl', -100],
  ] as const)('%s, %s', (side, dir, widens) => {
    expect(dragged(side, dir, widens)).toBe(600);
    cleanup();
    window.localStorage.clear();
    expect(dragged(side, dir, -widens)).toBe(400);
  });
});

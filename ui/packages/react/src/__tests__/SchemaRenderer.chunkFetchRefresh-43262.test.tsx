/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43262 — `SchemaErrorBoundary` over a code-split chunk that failed
 * to load. `lazy()` keeps that rejection for the page's life, so Retry would
 * throw the same error at once: the fallback offers Refresh, which reloads the
 * page on click only. Any other error keeps Retry.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { SchemaErrorBoundary } from '../SchemaRenderer';

const CHUNK_ERROR = 'Failed to fetch dynamically imported module: http://localhost/assets/Grid-Ab12.js';

const reload = vi.fn();
const locationProto = Object.getPrototypeOf(window.location) as object;
const ownReload = Object.getOwnPropertyDescriptor(window.location, 'reload');
const protoReload = Object.getOwnPropertyDescriptor(locationProto, 'reload');
if (ownReload?.configurable === false) {
  throw new Error('window.location.reload is not replaceable in this jsdom');
}
if (ownReload) Object.defineProperty(window.location, 'reload', { configurable: true, value: reload });
else Object.defineProperty(locationProto, 'reload', { configurable: true, value: reload });

afterAll(() => {
  if (ownReload) Object.defineProperty(window.location, 'reload', ownReload);
  if (protoReload) Object.defineProperty(locationProto, 'reload', protoReload);
});

beforeEach(() => {
  reload.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

let thrown: Error | null = null;
function Thrower() {
  if (thrown) throw thrown;
  return <div data-testid="widget">ok</div>;
}

describe('SchemaErrorBoundary — a chunk that failed to load (objectstack#43262)', () => {
  it('offers Refresh, not Retry, and reloads nothing until it is clicked', () => {
    thrown = new TypeError(CHUNK_ERROR);
    render(
      <SchemaErrorBoundary componentType="object-grid">
        <Thrower />
      </SchemaErrorBoundary>,
    );

    // A sentence, never the script's address (objectstack#47411).
    expect(screen.getByRole('alert')).toHaveTextContent('Part of this page did not load.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('http');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('any other error keeps Retry, which remounts the children without a reload', () => {
    thrown = new Error('Widget exploded!');
    render(
      <SchemaErrorBoundary componentType="object-grid">
        <Thrower />
      </SchemaErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Widget exploded!');
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    thrown = null;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByTestId('widget')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });
});

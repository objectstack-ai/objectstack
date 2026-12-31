// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43262 — the app-shell `ErrorBoundary` with no `reloadFor` over a
 * code-split chunk that failed to load. Every page `AppContent` wraps gets this
 * default: the fallback offers Refresh in place of Try Again, recognised by the
 * shared `isChunkFetchError`, and reloads only on the click. A `reloadFor` the
 * caller passes still decides on its own.
 *
 * The fallback renders its translation keys here (no i18n provider), so the
 * buttons are found by key.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary.js';

const REFRESH = 'common.refresh';
const TRY_AGAIN = 'console.errors.tryAgain';
const CHUNK_ERROR = 'Failed to fetch dynamically imported module: http://localhost/assets/ObjectView-Ab12.js';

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
  cleanup();
  vi.restoreAllMocks();
});

let thrown: Error | null = null;
function Page() {
  if (thrown) throw thrown;
  return <div data-testid="page">page</div>;
}

describe('ErrorBoundary default — a chunk that failed to load (objectstack#43262)', () => {
  it('offers Refresh, not Try Again, and reloads only when it is clicked', () => {
    thrown = new TypeError(CHUNK_ERROR);
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );

    expect(screen.queryByRole('button', { name: TRY_AGAIN })).toBeNull();
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: REFRESH }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('any other error keeps Try Again, which remounts without a reload', () => {
    thrown = new Error('page exploded');
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );

    expect(screen.queryByRole('button', { name: REFRESH })).toBeNull();
    thrown = null;
    fireEvent.click(screen.getByRole('button', { name: TRY_AGAIN }));
    expect(screen.getByTestId('page')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it("a caller's reloadFor still decides: answering undefined keeps Try Again for a chunk error", () => {
    thrown = new TypeError(CHUNK_ERROR);
    render(
      <ErrorBoundary reloadFor={() => undefined}>
        <Page />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('button', { name: TRY_AGAIN })).toBeTruthy();
    expect(screen.queryByRole('button', { name: REFRESH })).toBeNull();
  });
});

describe('ErrorBoundary default — what it says of a chunk that failed to load (objectstack#47411)', () => {
  it("says a sentence, never the script's address", () => {
    thrown = new TypeError(CHUNK_ERROR);
    const { container } = render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByText('errors.partNotLoaded')).toBeTruthy();
    // The stack in the development-only details still carries it.
    container.querySelector('details')?.remove();
    expect(container.textContent).not.toContain('http');
  });

  it('CONTROL: any other error keeps its own message', () => {
    thrown = new Error('page exploded');
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByText('page exploded')).toBeTruthy();
    expect(screen.queryByText('errors.partNotLoaded')).toBeNull();
  });
});

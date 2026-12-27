// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45816 — a page whose chunk is gone after an upgrade reloads its
 * address once by itself. Pinned: one reload for one chunk at one address, then
 * the fallback; no reload while the server is not answering, for another error,
 * or where sessionStorage keeps nothing; a part with its own boundary is left
 * alone.
 *
 * The fallback renders its translation keys here (no i18n provider), so the
 * buttons are found by key.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { Suspense, lazy } from 'react';
import { ErrorBoundary } from './ErrorBoundary.js';
import { PAGE_CHUNK_RELOADS_KEY, PageErrorBoundary } from './PageErrorBoundary.js';

const REFRESH = 'common.refresh';
const TRY_AGAIN = 'console.errors.tryAgain';
const chunkError = (name: string) =>
  new TypeError(`Failed to fetch dynamically imported module: http://localhost/_console/assets/${name}.js`);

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

const server = vi.fn();

beforeEach(() => {
  reload.mockReset();
  server.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', server);
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/_console/apps/crm/deal');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A page opened in a fresh document: its `lazy()` rejects with `error`. */
function openPage(error: Error) {
  cleanup();
  const Page = lazy(() => Promise.reject(error));
  render(
    <PageErrorBoundary loading={<div data-testid="loading" />}>
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    </PageErrorBoundary>,
  );
}

describe('PageErrorBoundary — a page chunk that is gone (objectstack#45816)', () => {
  it('reloads the address once and draws the loading state meanwhile', async () => {
    openPage(chunkError('ObjectView-old'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('loading')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('the same chunk failing again after the reload draws the fallback and does not reload', async () => {
    openPage(chunkError('ObjectView-old'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    openPage(chunkError('ObjectView-old'));
    expect(await screen.findByRole('button', { name: REFRESH })).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("the next upgrade's missing chunk gets a reload of its own", async () => {
    openPage(chunkError('ObjectView-old'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    openPage(chunkError('ObjectView-older'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  it.each([
    ['is unreachable', () => server.mockRejectedValue(new TypeError('Failed to fetch'))],
    ['answers an error', () => server.mockResolvedValue({ ok: false })],
  ])('does not reload when the server %s, and a later failure still may', async (_name, down) => {
    down();
    openPage(chunkError('ObjectView-old'));
    expect(await screen.findByRole('button', { name: REFRESH })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();

    server.mockReset().mockResolvedValue({ ok: true });
    openPage(chunkError('ObjectView-old'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('does not reload where sessionStorage cannot keep the record', async () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('storage blocked');
      },
      clear: () => {},
    });
    openPage(chunkError('ObjectView-old'));
    expect(await screen.findByRole('button', { name: REFRESH })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('any other error draws the fallback with Try Again, and asks the server nothing', async () => {
    openPage(new Error('page exploded'));
    expect(await screen.findByRole('button', { name: TRY_AGAIN })).toBeTruthy();
    expect(server).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(PAGE_CHUNK_RELOADS_KEY)).toBeNull();
  });

  it('leaves a part with a boundary of its own to that boundary', async () => {
    const Part = lazy(() => Promise.reject(chunkError('datasetNameCell-old')));
    render(
      <PageErrorBoundary loading={<div data-testid="loading" />}>
        <p>the page</p>
        <ErrorBoundary>
          <Suspense fallback={null}>
            <Part />
          </Suspense>
        </ErrorBoundary>
      </PageErrorBoundary>,
    );
    expect(await screen.findByRole('button', { name: REFRESH })).toBeTruthy();
    expect(screen.getByText('the page')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });
});

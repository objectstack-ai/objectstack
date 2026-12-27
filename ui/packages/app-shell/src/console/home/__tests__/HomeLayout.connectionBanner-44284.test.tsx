// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44284 — Home, and the documentation portal's phone frame, say why
 * a page stays empty: the console's one `ConnectionBanner`, under the bar and
 * above the page's own scroll box.
 *
 * Real subjects: `HomeLayout`, `ConnectionBanner` with the English pack, and an
 * `ObjectStackAdapter` over a fake server that answers "still starting". The
 * bar, the palette and the drawer are stubs.
 */

// The source loads these lazily; pay that load during collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@object-ui/plugin-detail';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { AdapterCtx } from '@object-ui/react';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';

const dock = vi.hoisted(() => ({ rail: null as React.ReactNode }));

vi.mock('../../../layout/AppHeader', () => ({ AppHeader: () => <div data-testid="bar" /> }));
vi.mock('../../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../../hooks/useAiSurface', () => ({ useAiSurfaceEnabled: () => ({ enabled: false, isLoading: false }) }));
vi.mock('../../../layout/useConsoleChatDock', () => ({
  useConsoleChatDock: () => ({ control: null, rail: dock.rail, sheet: null }),
}));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ apps: [] }) }));

import { HomeLayout } from '../HomeLayout';
import { NavigationProvider } from '../../../context/NavigationContext';
import { ROUTE_SLOW_LOAD_MS } from '../../../skeletons/RouteSlowLoadLine';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const up = async () => json({ success: true, data: { records: [], total: 0 } });
const starting = async () =>
  json({ error: 'starting', code: 'SERVICE_UNAVAILABLE', retryable: true, retryAfterSeconds: 5 }, 503);

let answer: () => Promise<Response> = up;
let adapter: ObjectStackAdapter;
let seq = 0;

const notice = () => screen.queryByTestId('console-connection-banner');
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function renderHome(variant: 'home' | 'docs' = 'home') {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <AdapterCtx.Provider value={adapter as never}>
        <MemoryRouter>
          <NavigationProvider>
            <HomeLayout variant={variant}>
              <div data-testid="home-page" />
            </HomeLayout>
          </NavigationProvider>
        </MemoryRouter>
      </AdapterCtx.Provider>
    </I18nProvider>,
  );
}

beforeEach(async () => {
  dock.rail = null;
  answer = up;
  seq += 1;
  adapter = new ObjectStackAdapter({ baseUrl: `http://home-44284-${seq}.test`, fetch: () => answer(), maxReconnectAttempts: 1 });
  await adapter.connect();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe.each(['home', 'docs'] as const)('HomeLayout variant=%s names the connection (objectstack#44284)', (variant) => {
  it('draws nothing on an ordinary load, nor on a wait shorter than the threshold', async () => {
    renderHome(variant);
    await act(async () => void (await adapter.find('task')));
    expect(notice()).toBeNull();

    answer = starting;
    const read = adapter.find('task').catch(() => {});
    await pass(ROUTE_SLOW_LOAD_MS - 1);
    expect(notice()).toBeNull();
    answer = up;
    await pass(5_000);
    await read;
    expect(notice()).toBeNull();
  });

  it('says the system is waking, then that it cannot be reached, and Retry clears it', async () => {
    renderHome(variant);
    answer = starting;
    const read = adapter.find('task').catch(() => {});
    await pass(ROUTE_SLOW_LOAD_MS);
    expect(notice()).toHaveTextContent(/Waking up your system/);

    await pass(60_000);
    await read;
    expect(notice()).toHaveTextContent('The system cannot be reached right now');
    expect(screen.getByTestId('console-connection-banner-details')).toHaveTextContent('SERVICE_UNAVAILABLE');

    answer = up;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await pass(0);
    expect(notice()).toBeNull();
  });

  it('names a lost connection: this bar has no chip for it', async () => {
    renderHome(variant);
    answer = async () => Promise.reject(new TypeError('Failed to fetch'));
    await act(async () => void (await adapter.find('task').catch(() => {})));
    expect(notice()).toHaveTextContent('Reconnecting…');
    await act(async () => void (await adapter.find('task').catch(() => {})));
    expect(notice()).toHaveTextContent('Connection Error');
  });
});

it.each([['without', null], ['with', <aside key="rail" data-testid="rail" />]])(
  'the notice sits under the bar and above the page box, beside the drawer: %s the rail',
  async (_name, rail) => {
    dock.rail = rail;
    renderHome();
    answer = starting;
    const read = adapter.find('task').catch(() => {});
    await pass(ROUTE_SLOW_LOAD_MS);
    const main = screen.getByRole('main');
    expect(notice()!.nextElementSibling).toBe(main);
    expect(main).toContainElement(screen.getByTestId('home-page'));
    expect(screen.getByTestId('bar').compareDocumentPosition(notice()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    if (rail) expect(notice()!.parentElement!.nextElementSibling).toBe(screen.getByTestId('rail'));
    await pass(60_000);
    await read;
  },
);

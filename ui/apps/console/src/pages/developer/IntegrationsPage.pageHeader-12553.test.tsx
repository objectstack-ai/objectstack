// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Integrations & APIs — the page is named by the console's one page header,
 * the one an object list, a dashboard and the Approvals Inbox draw
 * (objectui#12553).
 *
 * The page drew its own `h1` (a large icon and title) with a subtitle line
 * beneath it. It now renders `ConsolePageHeader`, the console page header
 * `@object-ui/app-shell` exports: icon chip, title, and the subtitle beside
 * the title, in one row.
 *
 * What this file pins, through the real page and the real header:
 *   - `page-header` holds the page's one `h1` ("Integrations & APIs"), the
 *     subtitle in the title's row, and an icon in the chip;
 *   - the header spans the page above the padded body, not inside it.
 *
 * jsdom applies no stylesheet, so structure is what is asserted; the one-row
 * shape and its `sm` breakpoint are app-shell's `PageHeader.oneRow-12423` pins.
 *
 * Since ADR-0167 D1 / D3 (objectstack#41436) the page is a column page: the
 * header above is its 44px bar, whose name is plain text, and the page's one
 * `h1` is the title first in the centred column (`ConsoleColumnPage`). The
 * pins below are that frame's.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { IntegrationsPage } from './IntegrationsPage';

const EMPTY = 'No business objects yet — build one with the AI assistant, publish it, and it appears here as an API.';

beforeEach(() => {
  // The object list and the agent section's discovery read: both answer empty.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/apps/demo/developer/integrations']}>
      <Routes>
        <Route path="/apps/:appName/developer/integrations" element={<IntegrationsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Integrations & APIs — a column page (objectui#12553, objectstack#41436)', () => {
  it('the one h1 is first in the 720px column with the subtitle under it; the bar names the page', async () => {
    const { container } = (await (async () => { const u = renderPage(); await screen.findByText(EMPTY); return u; })());
    const bar = screen.getByTestId('page-header');
    expect(bar).toHaveAttribute('data-posture', 'column');
    expect(within(bar).getByTestId('page-header-name')).toHaveTextContent('Integrations & APIs');
    expect(bar.querySelector('h1')).toBeNull();
    expect(bar.querySelector('svg')).not.toBeNull();

    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('Integrations & APIs');
    expect(h1s[0]).toHaveClass('page-title');
    const block = h1s[0].closest('[data-page-title-block]') as HTMLElement;
    expect(within(block).getByText('Every object you build is instantly a REST API. Drive your app from code or an agent.').tagName).toBe('P');
  });

  it('the bar spans the page above the column, and the body is in the column', async () => {
    (await (async () => { const u = renderPage(); await screen.findByText(EMPTY); return u; })());
    const bar = screen.getByTestId('page-header');
    expect(bar.closest('.max-w-180')).toBeNull();
    const column = screen.getByRole('heading', { level: 1 }).closest('.max-w-180') as HTMLElement;
    expect(column).not.toBeNull();
    expect(column.contains(screen.getByText(EMPTY))).toBe(true);
  });
});

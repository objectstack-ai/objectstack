// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Settings — the hub is named by the console's one page header, the one an
 * object list, a dashboard and the Approvals Inbox draw (objectui#12553).
 *
 * The hub drew its own header row: a large settings icon beside an `h1` with a
 * subtitle line beneath it. It now renders `ConsolePageHeader`, the console
 * page header `@object-ui/app-shell` exports: icon chip, title, and the
 * subtitle beside the title, in one row. The hub and each namespace page
 * (`SettingsView`) are sibling routes, so neither draws inside the other's
 * header.
 *
 * What this file pins, through the real page and the real header:
 *   - `page-header` holds the hub's one `h1` and the subtitle in the title's
 *     row, each through its unchanged `console.settingsHub.*` key, and an icon
 *     in the chip; the category headings stay `h2`s in the body;
 *   - the header spans the page above the padded body, not inside it.
 *
 * No i18n provider is mounted, so each call site renders its key (the sibling
 * `SettingsView.envelope` suite reads the empty state the same way). jsdom
 * applies no stylesheet, so structure is what is asserted.
 *
 * Since ADR-0167 D1 / D3 (objectstack#41436) the page is a column page: the
 * header above is its 44px bar, whose name is plain text, and the page's one
 * `h1` is the title first in the centred column (`ConsoleColumnPage`). The
 * pins below are that frame's.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { SettingsHub } from '../SettingsHub';

const MANIFESTS = [
  { namespace: 'localization', version: 1, label: 'Localization', category: 'Platform', specifiers: [] },
];

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      json: async () => ({ success: true, data: { manifests: MANIFESTS } }),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderHub() {
  return render(
    <MemoryRouter>
      <SettingsHub />
    </MemoryRouter>,
  );
}

describe('Settings hub — a column page (objectui#12553, objectstack#41436)', () => {
  it('the one h1 is first in the 960px column with the subtitle under it; the bar names the page', async () => {
    const { container } = (await (async () => { const u = renderHub(); await screen.findByText('Localization'); return u; })());
    const bar = screen.getByTestId('page-header');
    expect(bar).toHaveAttribute('data-posture', 'column');
    expect(within(bar).getByTestId('page-header-name')).toHaveTextContent('console.settingsHub.title');
    expect(bar.querySelector('h1')).toBeNull();
    expect(bar.querySelector('svg')).not.toBeNull();

    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('console.settingsHub.title');
    expect(h1s[0]).toHaveClass('page-title');
    const block = h1s[0].closest('[data-page-title-block]') as HTMLElement;
    expect(within(block).getByText('console.settingsHub.subtitle').tagName).toBe('P');
  });

  it('the bar spans the page above the column, and the body is in the column', async () => {
    (await (async () => { const u = renderHub(); await screen.findByText('Localization'); return u; })());
    const bar = screen.getByTestId('page-header');
    expect(bar.closest('.max-w-240')).toBeNull();
    const column = screen.getByRole('heading', { level: 1 }).closest('.max-w-240') as HTMLElement;
    expect(column).not.toBeNull();
    expect(column.contains(screen.getByText('Localization'))).toBe(true);
  });
});

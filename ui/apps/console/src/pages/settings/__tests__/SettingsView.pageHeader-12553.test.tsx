// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A settings namespace page is a column page (ADR-0167 D1 / D3,
 * objectstack#41436): the console's 44px bar names it, and its title — the
 * page's one `h1` — sits first in the centred 720px column with the Beta
 * badge beside it and the description, led by the "All settings" crumb
 * (objectui#12606), under it.
 *
 * It was drawn by the console page header alone (objectui#12553), the title
 * as that header's `h1`. The header is still the bar: its name is plain text,
 * never a heading.
 *
 * What this file pins, through the real page and the real frame:
 *   - one `h1`, outside the bar, first in the 720px column, with the Beta
 *     badge (its unchanged `console.settingsHub.beta` key) beside it and the
 *     description under it; the bar names the page and carries the
 *     manifest's icon;
 *   - a manifest with no icon and no description draws neither;
 *   - "All settings" is the description's first crumb and opens the hub;
 *   - the bar spans the page above the column, and the form is in the column.
 *
 * No i18n provider is mounted, so each chrome call site renders its key (the
 * sibling `SettingsView.envelope` suite reads it the same way). jsdom applies
 * no stylesheet, so structure is what is asserted.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { SettingsView } from '../SettingsView';

/**
 * An icon name Lucide does not have resolves to the static `Database` glyph
 * synchronously (`getLazyIcon`), so the chip's icon is on screen at once.
 */
const MAIL = {
  manifest: {
    namespace: 'mail',
    version: 1,
    label: 'Mail',
    description: 'Outbound email transport.',
    icon: 'box-open',
    beta: true,
    specifiers: [{ type: 'text', key: 'host', label: 'Host' }],
  },
  values: { host: { value: 'smtp.example.com', source: 'default', locked: false } },
};

const PLAIN = {
  manifest: {
    namespace: 'plain',
    version: 1,
    label: 'Plain',
    specifiers: [{ type: 'text', key: 'host', label: 'Host' }],
  },
  values: { host: { value: 'smtp.example.com', source: 'default', locked: false } },
};

let payload: unknown = MAIL;

beforeEach(() => {
  payload = MAIL;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      json: async () => ({ success: true, data: payload }),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderView(namespace: string) {
  return render(
    <MemoryRouter initialEntries={[`/system/settings/${namespace}`]}>
      <Routes>
        <Route path="/system/settings/:namespace" element={<SettingsView />} />
        <Route path="/system/settings" element={<p>settings hub route</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Settings namespace page — a column page (objectui#12553, objectstack#41436)', () => {
  it('the one h1 is first in the column, with its Beta badge and the description; the bar names the page', async () => {
    const { container } = renderView('mail');
    await screen.findByDisplayValue('smtp.example.com');
    const bar = screen.getByTestId('page-header');
    expect(bar).toHaveAttribute('data-posture', 'column');
    expect(within(bar).getByTestId('page-header-name')).toHaveTextContent('Mail');
    expect(bar.querySelector('h1')).toBeNull();
    expect(bar.querySelector('svg')?.getAttribute('class')).toContain('lucide-database');

    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('Mail');
    expect(h1s[0]).toHaveClass('page-title');
    const block = h1s[0].closest('[data-page-title-block]') as HTMLElement;
    expect(within(block).getByText('console.settingsHub.beta')).toBeInTheDocument();
    expect(within(block).getByText('Outbound email transport.', { exact: false }).tagName).toBe('P');
    expect(block.closest('.max-w-180')).not.toBeNull();
  });

  it('a manifest with no icon and no description draws neither', async () => {
    payload = PLAIN;
    const { container } = renderView('plain');
    await screen.findByDisplayValue('smtp.example.com');
    const bar = screen.getByTestId('page-header');
    expect(bar.querySelector('svg')).toBeNull();

    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('Plain');
    // objectui#12606 — the description line holds the "All settings" crumb
    // alone: no description text.
    const line = screen.getByTestId('column-page-description');
    expect(line.textContent).toBe('console.settingsView.backToHub');
  });

  it('"All settings" is the description’s first crumb and opens the hub (objectui#12606)', async () => {
    renderView('mail');
    await screen.findByDisplayValue('smtp.example.com');
    const back = screen.getByRole('button', { name: /console\.settingsView\.backToHub/ });
    const line = screen.getByTestId('column-page-description');
    expect(line.contains(back)).toBe(true);
    expect(line.textContent!.indexOf('console.settingsView.backToHub')).toBe(0);
    expect(screen.getByTestId('page-header').contains(back)).toBe(false);

    fireEvent.click(back);
    expect(screen.getByText('settings hub route')).toBeInTheDocument();
  });

  it('the bar spans the page above the 720px column, and the form is in the column', async () => {
    renderView('mail');
    await screen.findByDisplayValue('smtp.example.com');
    const bar = screen.getByTestId('page-header');
    expect(bar.closest('.max-w-180')).toBeNull();
    const column = screen.getByRole('heading', { level: 1 }).closest('.max-w-180') as HTMLElement;
    expect(column).not.toBeNull();
    expect(column.contains(screen.getByDisplayValue('smtp.example.com'))).toBe(true);
    expect(screen.getByTestId('settings-view-page')).toHaveAttribute('data-page-column', '720');
  });
});

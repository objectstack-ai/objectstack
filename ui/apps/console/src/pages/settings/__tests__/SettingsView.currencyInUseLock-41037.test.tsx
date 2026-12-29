/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * SettingsView: the default currency reads as locked while the server says it
 * is in use, and as an ordinary field once it is not (objectstack#41037).
 *
 * The page runs over a stubbed `fetch` that serves the Localization payload the
 * way the server does: the live-status banner is present exactly while
 * something uses the currency, and a set currency refuses a change under the
 * same condition. The server serves that currency `locked: true` once it is
 * recorded in the database and `locked: false` before; the row reads the same.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider, en } from '@object-ui/i18n';
// The banner body's lazy boundaries, loaded in the import phase (ui/AGENTS.md, test discipline).
import '@object-ui/plugin-markdown';
import '../../../../../../packages/plugin-markdown/src/MarkdownImpl';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { SettingsView } from '../SettingsView';

const COPY = en.console.settingsView;

interface Served {
  /** The banner's severity, or null while nothing uses the currency. */
  banner: 'info' | 'warning' | 'error' | null;
  /** The banner's text, where it is not the in-use one. */
  bannerText?: string;
  currency: { value: string | null; source: string; locked: boolean; lockedReason?: string };
  fiscalYearStart: string;
}

/** In use, not recorded yet: chosen while something already needed it. */
const UNRECORDED: Served['currency'] = { value: 'USD', source: 'tenant', locked: false };
/** Recorded in the database: the server's own reason, written for an operator. */
const RECORDED: Served['currency'] = {
  value: 'USD', source: 'tenant', locked: true,
  lockedReason: 'Recorded in this database: OS_LOCALIZATION_CURRENCY and the saved setting no longer change it.',
};

let served: Served;
const fetchMock = vi.fn();

function body(data: unknown): Response {
  return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => ({ success: true, data }) } as unknown as Response;
}

function values() {
  return {
    currency: {
      ...served.currency,
      cascadeChain: [
        { scope: 'global', value: 'EUR' },
        { scope: 'tenant', value: served.currency.value, effective: true },
      ],
    },
    fiscal_year_start: { value: served.fiscalYearStart, source: 'tenant', locked: false },
  };
}

function page() {
  return {
    manifest: {
      namespace: 'localization',
      version: 1,
      label: 'Localization',
      specifiers: [
        ...(served.banner
          ? [{
              type: 'info_banner',
              id: 'live_status',
              label: `Default currency locked: ${served.currency.value}`,
              bannerText: served.bannerText ?? 'In use by 1 exchange rate.',
              bannerSeverity: served.banner,
            }]
          : []),
        {
          type: 'select', key: 'currency', label: 'Default currency', valueDomain: 'iso_4217_currency',
          options: [{ value: 'USD', label: 'USD — US Dollar' }, { value: 'EUR', label: 'EUR — Euro' }],
        },
        { type: 'text', key: 'fiscal_year_start', label: 'Fiscal year start' },
      ],
    },
    values: values(),
  };
}

const puts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>);

beforeEach(() => {
  served = { banner: 'info', currency: UNRECORDED, fiscalYearStart: '01-01' };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const sent = JSON.parse(String(init.body)) as Record<string, string>;
      if ('fiscal_year_start' in sent) served.fiscalYearStart = sent.fiscal_year_start;
      if ('currency' in sent) served.currency = { ...served.currency, value: sent.currency };
      return body({ values: values() });
    }
    return body(page());
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderPage(): Promise<void> {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={['/settings/localization']}>
        <Routes>
          <Route path="/settings/:namespace" element={<SettingsView />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
  await screen.findByText('Default currency');
}

/** Read at each ask: the page keys rows by position, so the banner coming or going mounts them anew. */
const row = () => document.querySelector<HTMLElement>('[data-settings-key="currency"]')!;
const control = () => within(row()).getByRole('combobox') as HTMLInputElement;

describe.each([
  ['not recorded yet', UNRECORDED],
  ['recorded in the database', RECORDED],
])('SettingsView: the default currency locked while in use, %s (objectstack#41037)', (_state, currency) => {
  beforeEach(() => {
    served.currency = currency;
  });

  it('locked: the control is disabled, with the lock chip, no Reset, and a note that points at the banner', async () => {
    await renderPage();

    expect(control()).toBeDisabled();
    expect(within(row()).getByTestId('settings-in-use-lock-badge')).toHaveTextContent(COPY.inUseLockBadge);
    expect(within(row()).queryByText(COPY.envLockBadge)).toBeNull();
    expect(row().querySelector('[title*="OS_LOCALIZATION_CURRENCY"]')).toBeNull();
    expect(within(row()).queryByRole('button', { name: COPY.resetToDefault })).toBeNull();
    const note = within(row()).getByTestId('settings-field-note');
    expect(note).toHaveTextContent(COPY.inUseLockNote);
    expect(control().getAttribute('aria-describedby')).toContain(note.id);
    expect(screen.getByLabelText('Fiscal year start')).toBeEnabled();
  });

  it('locked: a save of another field goes out without the currency, and the row stays locked', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Fiscal year start'), { target: { value: '04-01' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.saveChanges }));

    await waitFor(() => expect(puts()).toEqual([{ fiscal_year_start: '04-01' }]));
    await waitFor(() => expect(screen.queryByTestId('settings-unsaved-count')).toBeNull());
    expect(control()).toBeDisabled();
  });

  it('lifted: the field is editable again after the read that says so', async () => {
    await renderPage();
    expect(control()).toBeDisabled();
    // The last exchange rate is deleted; the next read states nothing.
    served.banner = null;
    served.currency = UNRECORDED;
    fireEvent.change(screen.getByLabelText('Fiscal year start'), { target: { value: '04-01' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.saveChanges }));

    await waitFor(() => expect(control()).toBeEnabled());
    expect(within(row()).queryByTestId('settings-in-use-lock-badge')).toBeNull();
    // The lock's note is gone; the line of a currency that can still change stands (objectstack#46460).
    expect(within(row()).getByTestId('settings-field-note')).toHaveTextContent(COPY.currencyChangeableNote);
    expect(within(row()).getByRole('button', { name: COPY.resetToDefault })).toBeEnabled();
  });

  it('a read that finds the currency locked drops a pending edit to it and keeps the other edits', async () => {
    served.banner = null;
    served.currency = UNRECORDED;
    let release = () => {};
    const answer = fetchMock.getMockImplementation()!;
    await renderPage();
    fireEvent.change(screen.getByLabelText('Fiscal year start'), { target: { value: '04-01' } });
    // The read after the save is held while both fields are edited again.
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method !== 'PUT') await new Promise<void>((resolve) => { release = resolve; });
      return answer(url, init);
    });
    fireEvent.click(screen.getByRole('button', { name: COPY.saveChanges }));
    await waitFor(() => expect(screen.queryByTestId('settings-unsaved-count')).toBeNull());
    fireEvent.click(within(row()).getByRole('button', { name: COPY.resetToDefault }));
    fireEvent.change(screen.getByLabelText('Fiscal year start'), { target: { value: '07-01' } });
    expect(screen.getByTestId('settings-unsaved-count')).toHaveTextContent('2');

    served.banner = 'info';
    served.currency = currency;
    release();
    await waitFor(() => expect(control()).toBeDisabled());
    expect(screen.getByTestId('settings-unsaved-count')).toHaveTextContent('1');
    expect(screen.getByLabelText('Fiscal year start')).toHaveValue('07-01');
  });
});

describe('SettingsView: the default currency locked by its record alone (objectstack#42881)', () => {
  it('the page gives the reason the server states, and the row carries no environment chip', async () => {
    served.currency = RECORDED;
    served.bannerText = 'This database has recorded USD.';
    await renderPage();
    expect(await screen.findByText('This database has recorded USD.')).toBeInTheDocument();
    expect(control()).toBeDisabled();
    expect(within(row()).getByTestId('settings-in-use-lock-badge')).toBeInTheDocument();
    expect(within(row()).queryByText(COPY.envLockBadge)).toBeNull();
  });
});

describe('SettingsView: the default currency not locked by use (objectstack#41037)', () => {
  it.each([
    ['unset while something needs it', { banner: 'warning', currency: { value: null, source: 'default', locked: false } }],
    ['the status could not be read', { banner: 'error', currency: UNRECORDED }],
    ['nothing uses it', { banner: null, currency: UNRECORDED }],
  ] as Array<[string, Partial<Served>]>)('editable: %s', async (_case, state) => {
    Object.assign(served, state);
    await renderPage();
    expect(control()).toBeEnabled();
    expect(within(row()).queryByTestId('settings-in-use-lock-badge')).toBeNull();
  });

  it('CONTROL: a currency pinned by the environment keeps its own chip alone', async () => {
    served.currency = { value: 'USD', source: 'env', locked: true };
    await renderPage();
    expect(control()).toBeDisabled();
    expect(within(row()).getByText(COPY.envLockBadge)).toBeInTheDocument();
    expect(within(row()).queryByTestId('settings-in-use-lock-badge')).toBeNull();
    expect(within(row()).queryByTestId('settings-field-note')).toBeNull();
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * SettingsView: an empty default currency shows a suggestion that is not
 * saved, one Confirm stores it, and nothing else on the page does
 * (objectstack#46460).
 *
 * The server stores no guessed currency any more, so the Localization page is
 * where an administrator meets the empty field. The page runs over a stubbed
 * `fetch` that serves the Localization payload and records every write.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider, en } from '@object-ui/i18n';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from 'sonner';
import { SettingsView } from '../SettingsView';

const COPY = en.console.settingsView;
const say = (text: string, currency: string) => text.replace('{{currency}}', currency);

interface Served {
  currency: { value: string | null; source: string; locked: boolean };
  locale: { value: string; source: string; locked: boolean };
  fiscalYearStart: string;
  /** The next write of the currency is refused with this sentence. */
  refuse?: string;
}

let served: Served;
const fetchMock = vi.fn();

function body(data: unknown): Response {
  return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => ({ success: true, data }) } as unknown as Response;
}

function refusal(message: string): Response {
  return {
    ok: false, status: 400, statusText: 'Bad Request', headers: new Headers(),
    json: async () => ({ success: false, error: { code: 'SETTINGS_INVALID', message } }),
  } as unknown as Response;
}

function values() {
  return {
    locale: served.locale,
    currency: served.currency,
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
        {
          type: 'select', key: 'locale', label: 'Default language',
          options: [{ value: 'en-US', label: 'English' }, { value: 'de-DE', label: 'Deutsch' }, { value: 'zh-CN', label: '简体中文' }],
        },
        {
          type: 'select', key: 'currency', label: 'Default currency', valueDomain: 'iso_4217_currency',
          options: [
            { value: 'USD', label: 'USD — US Dollar' },
            { value: 'EUR', label: 'EUR — Euro' },
            { value: 'CNY', label: 'CNY — Chinese Yuan' },
          ],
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

/** The browser's first language, as `browserLanguage` reads it. */
function browserSpeaks(tag: string): void {
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue([tag]);
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(tag);
}

beforeEach(() => {
  served = {
    currency: { value: null, source: 'default', locked: false },
    locale: { value: 'en-US', source: 'default', locked: false },
    fiscalYearStart: '01-01',
  };
  browserSpeaks('zh-CN');
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const sent = JSON.parse(String(init.body)) as Record<string, string>;
      if ('currency' in sent && served.refuse) return refusal(served.refuse);
      if ('fiscal_year_start' in sent) served.fiscalYearStart = sent.fiscal_year_start;
      if ('currency' in sent) served.currency = { value: sent.currency, source: 'tenant', locked: false };
      return body({ values: values() });
    }
    return body(page());
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

const row = () => document.querySelector<HTMLElement>('[data-settings-key="currency"]')!;
const control = () => within(row()).getByRole('combobox') as HTMLInputElement;
const note = () => within(row()).getByTestId('settings-field-note');
const confirm = () => screen.queryByTestId('settings-confirm-suggested-currency');

describe('SettingsView: an empty default currency shows a suggestion that is not saved (objectstack#46460)', () => {
  it('the suggestion is in the field, the line under it says it is not saved and when the currency becomes fixed', async () => {
    await renderPage();

    expect(control().value).toContain('CNY');
    expect(note()).toHaveTextContent(say(COPY.currencySuggestedNote, 'CNY'));
    expect(note()).toHaveTextContent('not saved');
    // The first save can be final at once, and the line beside Confirm says so.
    expect(note()).toHaveTextContent('If one has been entered already, it cannot be changed from the moment you save.');
    expect(confirm()).toHaveTextContent(say(COPY.currencySuggestedConfirm, 'CNY'));
    // A suggestion is not an edit: no unsaved bar, and nothing was written.
    expect(screen.queryByTestId('settings-unsaved-count')).toBeNull();
    expect(puts()).toEqual([]);
  });

  it('Confirm stores the suggested currency alone, in one click', async () => {
    await renderPage();
    fireEvent.click(confirm()!);

    await waitFor(() => expect(puts()).toEqual([{ currency: 'CNY' }]));
    await waitFor(() => expect(confirm()).toBeNull());
    expect(control().value).toContain('CNY');
    expect(note()).toHaveTextContent(COPY.currencyChangeableNote);
    expect(toast.success).toHaveBeenCalledWith(COPY.saved);
  });

  it('saving another setting on the page does not store the suggestion with it', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Fiscal year start'), { target: { value: '04-01' } });
    expect(screen.getByTestId('settings-unsaved-count')).toHaveTextContent('1');
    fireEvent.click(screen.getByRole('button', { name: COPY.saveChanges }));

    await waitFor(() => expect(puts()).toEqual([{ fiscal_year_start: '04-01' }]));
    await waitFor(() => expect(screen.queryByTestId('settings-unsaved-count')).toBeNull());
    // Still a suggestion, still not saved.
    expect(served.currency.value).toBeNull();
    expect(confirm()).not.toBeNull();
    expect(note()).toHaveTextContent(say(COPY.currencySuggestedNote, 'CNY'));
  });

  it('Confirm leaves the page\'s other edits as they are', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Fiscal year start'), { target: { value: '04-01' } });
    fireEvent.click(confirm()!);

    await waitFor(() => expect(puts()).toEqual([{ currency: 'CNY' }]));
    expect(screen.getByLabelText('Fiscal year start')).toHaveValue('04-01');
    expect(screen.getByTestId('settings-unsaved-count')).toHaveTextContent('1');
  });

  it('a currency chosen by hand is an ordinary edit: the Confirm button goes and Save sends the choice', async () => {
    await renderPage();
    fireEvent.change(control(), { target: { value: 'EUR' } });

    expect(confirm()).toBeNull();
    expect(note()).toHaveTextContent(COPY.currencyUnsetNote);
    expect(screen.getByTestId('settings-unsaved-count')).toHaveTextContent('1');
    fireEvent.click(screen.getByRole('button', { name: COPY.saveChanges }));
    await waitFor(() => expect(puts()).toEqual([{ currency: 'EUR' }]));
  });

  it('a stored language decides the suggestion before the browser does', async () => {
    served.locale = { value: 'de-DE', source: 'tenant', locked: false };
    await renderPage();

    expect(control().value).toContain('EUR');
    expect(confirm()).toHaveTextContent(say(COPY.currencySuggestedConfirm, 'EUR'));
  });

  it('a language that names no country suggests nothing: an empty field, no Confirm, and the line on when it becomes fixed', async () => {
    browserSpeaks('es-419');
    await renderPage();

    expect(control().value).toBe('');
    expect(confirm()).toBeNull();
    expect(note()).toHaveTextContent(COPY.currencyUnsetNote);
  });

  it('a refused Confirm stores nothing, says why on the row, and keeps the suggestion', async () => {
    served.refuse = 'The default currency could not be saved.';
    await renderPage();
    fireEvent.click(confirm()!);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The default currency could not be saved.'));
    expect(within(row()).getByText('The default currency could not be saved.')).toBeInTheDocument();
    expect(served.currency.value).toBeNull();
    expect(confirm()).not.toBeNull();
  });

  it('a currency that is set shows no suggestion', async () => {
    served.currency = { value: 'USD', source: 'tenant', locked: false };
    await renderPage();

    expect(control().value).toContain('USD');
    expect(confirm()).toBeNull();
    expect(note()).toHaveTextContent(COPY.currencyChangeableNote);
  });

  it('a currency pinned by the environment carries neither the suggestion nor the line', async () => {
    served.currency = { value: 'USD', source: 'env', locked: true };
    await renderPage();

    expect(confirm()).toBeNull();
    expect(within(row()).queryByTestId('settings-field-note')).toBeNull();
  });
});

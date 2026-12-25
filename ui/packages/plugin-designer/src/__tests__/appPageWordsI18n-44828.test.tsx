/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — what the create and edit app pages say about a save,
 * and about an app that is not there, read the bundle.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const saveItem = vi.fn();
const getAuthoredItem = vi.fn();
const apps: Record<string, unknown>[] = [];
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('react-router-dom', () => ({
  useParams: () => ({ editAppName: 'crm' }),
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams()],
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ({ getClient: () => ({ meta: { saveItem } }), getAuthoredItem }),
  useMetadata: () => ({ apps, objects: [], refresh: () => Promise.resolve() }),
}));

const namespace = vi.hoisted(() => ({ failed: false }));
vi.mock('@object-ui/i18n/namespaces/block-words', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/i18n/namespaces/block-words')>();
  return {
    ...actual,
    useBlockWordsNamespace: () =>
      namespace.failed ? { status: 'failed' as const, retry: () => {} } : actual.useBlockWordsNamespace(),
  };
});

import { I18nProvider } from '@object-ui/i18n';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import koPack from '@object-ui/i18n/locales/ko';
import ruPack from '@object-ui/i18n/locales/ru';
import { CreateAppPage } from '../pages/CreateAppPage';
import { EditAppPage } from '../pages/EditAppPage';

// These two as a page that has not opened yet knows them: the packs alone.
registerBuiltInLocale('ko', koPack);
registerBuiltInLocale('ru', ruPack);

const providerFor = (language: string) =>
  function Provider({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

beforeEach(() => {
  apps.length = 0;
  localStorage.clear();
  saveItem.mockReset().mockResolvedValue({});
  getAuthoredItem.mockReset().mockResolvedValue(null);
  for (const fn of Object.values(toast)) fn.mockReset();
});
afterEach(() => {
  cleanup();
  namespace.failed = false;
});

const EN = {
  title: 'My Application', created: 'Application "Acme" created successfully', createFailed: 'Failed to create application',
  taken: 'An application with the identifier “acme” already exists. Open it, or choose another identifier.',
  notFound: 'Application "crm" not found.', unreadable: 'Application "crm" could not be read for editing: offline',
};
const DE: typeof EN = {
  title: 'Meine Anwendung', created: 'Anwendung „Acme“ wurde erstellt', createFailed: 'Anwendung konnte nicht erstellt werden',
  taken: 'Eine Anwendung mit der Kennung „acme“ ist bereits vorhanden. Öffnen Sie sie, oder wählen Sie eine andere Kennung.',
  notFound: 'Anwendung „crm“ wurde nicht gefunden.',
  unreadable: 'Anwendung „crm“ konnte nicht zum Bearbeiten gelesen werden: offline',
};

describe.each([
  ['German', providerFor('de'), DE],
  ['English', providerFor('en'), EN],
  ['no provider', undefined, EN],
] as const)('the app pages in %s', (_name, wrapper, w) => {
  async function create() {
    render(<CreateAppPage />, { wrapper });
    expect(screen.getByTestId('app-title-input')).toHaveAttribute('placeholder', w.title);
    fireEvent.change(screen.getByTestId('app-name-input'), { target: { value: 'acme' } });
    fireEvent.change(screen.getByTestId('app-title-input'), { target: { value: 'Acme' } });
    for (let step = 0; step < 3; step += 1) fireEvent.click(await screen.findByTestId('wizard-next'));
    fireEvent.click(await screen.findByTestId('wizard-complete'));
  }

  it('an app created', async () => {
    await create();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(w.created));
  });

  it('an app refused, for its name and for no reason given', async () => {
    saveItem.mockRejectedValueOnce(Object.assign(new Error('taken'), { code: 'METADATA_CONFLICT', status: 409 }));
    await create();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(w.taken));
    cleanup();
    localStorage.clear();
    saveItem.mockRejectedValueOnce(new Error(''));
    await create();
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith(w.createFailed));
  });

  it('an app to edit that is not there, or could not be read', async () => {
    render(<EditAppPage />, { wrapper });
    expect(await screen.findByText(w.notFound)).toBeInTheDocument();
    cleanup();
    apps.push({ name: 'crm', label: 'CRM' });
    getAuthoredItem.mockRejectedValue(new Error('offline'));
    render(<EditAppPage />, { wrapper });
    expect(await screen.findByText(w.unreadable)).toBeInTheDocument();
  });
});

describe('a language that is not there yet', () => {
  it('draws the page once it arrives, never in English', async () => {
    const { container } = render(<EditAppPage />, { wrapper: providerFor('ko') });
    expect(container.textContent).toBe('');
    expect(await screen.findByText('"crm" 애플리케이션을 찾을 수 없습니다.')).toBeInTheDocument();
  });

  it('draws the page in English when it cannot be fetched', async () => {
    namespace.failed = true;
    render(<EditAppPage />, { wrapper: providerFor('ru') });
    expect(await screen.findByText(EN.notFound)).toBeInTheDocument();
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44828 — the words the shell draws around an action or a screen
 * that is not there read the bundle, and keep their English without one.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const execute = vi.fn();
const getItem = vi.fn();
const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAction: () => ({ execute }),
}));
vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => ({ getItem }) }));

import { useNavActionDispatch } from '../hooks/useNavActionDispatch';
import { ActionResultDialog } from './ActionResultDialog';
import { ComponentNavView } from './ComponentNavView';

const providerFor = (language: string) =>
  function Provider({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  execute.mockReset();
  getItem.mockReset();
  toastError.mockReset();
});
afterEach(cleanup);

const WORDS = {
  de: {
    unnamed: 'Für diesen Menüpunkt ist keine Aktion konfiguriert.', load: 'Die Aktion „export“ konnte nicht geladen werden.',
    undefinedAction: 'Die Aktion „export“ ist nicht definiert.', run: 'Die Aktion „export“ konnte nicht ausgeführt werden.',
    title: 'Komponente nicht registriert',
    sentence: 'Für acme:board ist keine Komponente registriert. Stellen Sie sicher, dass das Plugin für diese Ansicht installiert ist und registerAppComponent() aufgerufen hat.',
    result: 'Diesen Wert jetzt speichern', saved: 'Ich habe ihn gespeichert',
  },
  en: {
    unnamed: 'This menu item is not configured to run an action.', load: 'Could not load action "export".',
    undefinedAction: 'Action "export" is not defined.', run: 'Action "export" failed to run.',
    title: 'Component not registered',
    sentence: 'No component is registered for acme:board. Ensure the plugin that provides this surface is installed and has called registerAppComponent().',
    result: 'Save this value now', saved: 'I have saved this',
  },
};

function shellCases(wrapper: React.ComponentType<{ children: React.ReactNode }> | undefined, w: (typeof WORDS)['en']) {
  it('a menu item whose action could not run', async () => {
    const { result } = renderHook(() => useNavActionDispatch(), { wrapper });
    const click = async (actionDef?: { actionName: string }) => {
      toastError.mockClear();
      act(() => result.current({ id: 'n', type: 'action', label: 'Export', actionDef } as never));
      await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      return toastError.mock.lastCall?.[0];
    };
    expect(await click()).toBe(w.unnamed);
    getItem.mockRejectedValueOnce(new Error('offline'));
    expect(await click({ actionName: 'export' })).toBe(w.load);
    getItem.mockResolvedValueOnce(null);
    expect(await click({ actionName: 'export' })).toBe(w.undefinedAction);
    getItem.mockResolvedValueOnce({ name: 'export' });
    execute.mockRejectedValueOnce(new Error('refused'));
    expect(await click({ actionName: 'export' })).toBe(w.run);
  });

  it('a menu item naming a screen nothing registered', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/component/acme/board']}>
        <Routes><Route path="component/:ns/:name/*" element={<ComponentNavView />} /></Routes>
      </MemoryRouter>,
      { wrapper },
    );
    expect(screen.getByText(w.title)).toBeInTheDocument();
    expect(container).toHaveTextContent(w.sentence);
    expect([...container.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['acme:board', 'registerAppComponent()']);
  });

  it('the result dialog of an action that declares no words of its own', () => {
    render(
      <ActionResultDialog
        state={{ open: true, spec: { fields: [{ path: 'secret', format: 'text' }] }, data: { secret: 's3cr3t' } }}
        onAcknowledge={() => {}}
      />,
      { wrapper },
    );
    expect(screen.getByRole('dialog', { name: w.result })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w.saved })).toBeInTheDocument();
  });
}

// First, because mounting a provider leaves its instance as the global default.
describe('shell words with no provider (objectstack#44828)', () => shellCases(undefined, WORDS.en));
describe.each(Object.entries(WORDS))('shell words in %s (objectstack#44828)', (language, w) =>
  shellCases(providerFor(language), w));

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47088 — the panel's words are the lazy `settings-pages`
 * namespace, and it never shows them in English or as raw keys while that
 * loads. `settingsPagesNamespaceGate.test.tsx` holds the same for the pages.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

const chunk = vi.hoisted(() => {
  let release = () => {};
  const arrived = new Promise<void>((resolve) => { release = resolve; });
  return { arrived, release };
});
vi.mock('@object-ui/i18n/namespaces/settings-pages/de', async (importOriginal) => {
  await chunk.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import en from '@object-ui/i18n/locales/en';
import de from '@object-ui/i18n/locales/de';
import { loadSettingsPagesCatalogue } from '@object-ui/i18n/namespaces/settings-pages';
import { CloudConnectionPanel } from '../CloudConnectionPanel';

// The DOM setup registers every language complete; a console holds the pack alone.
registerBuiltInLocale('en', en);
registerBuiltInLocale('de', de);

afterEach(() => vi.unstubAllGlobals());

it('on a slow load: the skeleton, then the panel in its own language', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    JSON.stringify({ success: true, data: { environmentId: null, bound: false, connection: null } }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )));
  const { container } = render(
    <I18nProvider config={{ defaultLanguage: 'de', detectBrowserLanguage: false }} persistLanguage={false}>
      <CloudConnectionPanel />
    </I18nProvider>,
  );
  // The English catalogue is in and the panel's own is not.
  await act(async () => { await loadSettingsPagesCatalogue('en'); });
  expect(screen.getByTestId('settings-pages-namespace-loading')).toBeInTheDocument();
  expect(container.textContent).toBe('');

  await act(async () => { chunk.release(); });
  expect(await screen.findByText(builtInLocales.de.cloudConnection.unbound.title)).toBeInTheDocument();
  expect(screen.queryByTestId('settings-pages-namespace-loading')).toBeNull();
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43743, #46041 — the pages whose strings are the lazy `settings-pages` namespace never
 * show them in English or as raw keys while it loads.
 *
 * The groups `SETTINGS_PAGES_NAMESPACE_GROUPS` names left the language packs for
 * `@object-ui/i18n/namespaces/settings-pages`. Each page that reads one
 * renders its body under `I18nNamespaceGate`, fed `useSettingsPagesNamespace()`:
 * a copy-free skeleton until the catalogue is in, then the page, in the
 * console's language from the first frame that has text. A catalogue that cannot
 * be fetched is said in the console's own resident error words, with Try again.
 *
 * ## The registry is put back in its production state
 *
 * The DOM setup calls `registerBuiltInLocales()`, which registers every
 * language COMPLETE — the namespace included — so no page would ever need a
 * fetch. This file re-registers each language as its pack alone, at module
 * scope: the registry a console that awaited `preloadBootstrapLocale()` holds.
 */
import '@testing-library/jest-dom/vitest';
// The Public forms page's module graph reaches this on demand; its first load is
// paid here, during collection (`pnpm check:test-source-alias`).
import '@objectstack/spec/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/** The slow chunks, each held until its case lets it go, and the failing one. */
const chunks = vi.hoisted(() => {
  const hold = () => {
    let release = () => {};
    const arrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { arrived, release };
  };
  return { 'zh-Hans': hold(), de: hold(), ja: hold(), ko: hold(), fr: hold(), es: hold(), arFails: true, arRequests: 0 };
});

vi.mock('@object-ui/i18n/namespaces/settings-pages/zh-Hans', async (importOriginal) => {
  await chunks['zh-Hans'].arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});
vi.mock('@object-ui/i18n/namespaces/settings-pages/de', async (importOriginal) => {
  await chunks.de.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});
vi.mock('@object-ui/i18n/namespaces/settings-pages/ja', async (importOriginal) => {
  await chunks.ja.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});
vi.mock('@object-ui/i18n/namespaces/settings-pages/ko', async (importOriginal) => {
  await chunks.ko.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});
vi.mock('@object-ui/i18n/namespaces/settings-pages/fr', async (importOriginal) => {
  await chunks.fr.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});
vi.mock('@object-ui/i18n/namespaces/settings-pages/es', async (importOriginal) => {
  await chunks.es.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});
vi.mock('@object-ui/i18n/namespaces/settings-pages/ar', async (importOriginal) => {
  chunks.arRequests += 1;
  if (chunks.arFails) throw new Error('chunk offline');
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

// ⚠️ STABLE identities: the page keys its read on these functions.
vi.mock('@object-ui/auth', async (importActual) => {
  const auth = {
    user: { id: 'u1', name: 'Ada', email: 'ada@example.com' },
    listLinkedAccounts: async () => [],
    getAuthConfig: async () => ({ socialProviders: [] }),
  };
  return {
    ...(await importActual<typeof import('@object-ui/auth')>()),
    useAuth: () => auth,
  };
});

// The Public forms and Slack pages are refused, so each draws its own "not
// allowed" sentence and needs no adapter.
vi.mock('@object-ui/permissions', async (importActual) => ({
  ...(await importActual<typeof import('@object-ui/permissions')>()),
  usePermissions: () => ({ hasCapabilities: () => false }),
}));

vi.mock('../../views/setup/connectorConnections.js', async (importActual) => ({
  ...(await importActual<typeof import('../../views/setup/connectorConnections.js')>()),
  fetchConnectionListing: async () => ({ kind: 'listed', rows: [] }),
}));

import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { BUILT_IN_LANGUAGE_CODES, registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import en from '@object-ui/i18n/locales/en';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import zhHant from '@object-ui/i18n/locales/zh-Hant';
import ja from '@object-ui/i18n/locales/ja';
import ko from '@object-ui/i18n/locales/ko';
import de from '@object-ui/i18n/locales/de';
import fr from '@object-ui/i18n/locales/fr';
import es from '@object-ui/i18n/locales/es';
import ptBr from '@object-ui/i18n/locales/pt-BR';
import ru from '@object-ui/i18n/locales/ru';
import ar from '@object-ui/i18n/locales/ar';
import { loadSettingsPagesCatalogue } from '@object-ui/i18n/namespaces/settings-pages';
import { LinkedAccountsPage } from '../../console/linked-accounts/LinkedAccountsPage';
import { MobileAppPage } from '../../console/mobile-app/MobileAppPage';
import { NotificationSettingsPage } from '../../console/notification-settings/NotificationSettingsPage';
import { ConnectorConnectionsPage } from '../../views/setup/ConnectorConnectionsPage';
import { PublicFormsSetupPage } from '../../views/setup/PublicFormsSetupPage';
import { SlackSetupPage } from '../../views/setup/SlackSetupPage';

const PACKS: Record<string, Record<string, unknown>> = {
  en, 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, de, fr, es, 'pt-BR': ptBr, ru, ar,
};
for (const code of BUILT_IN_LANGUAGE_CODES) registerBuiltInLocale(code, PACKS[code]);

/** The last sentences the cases below wait for, whichever language they are in. */
interface Texts {
  linkedAccounts: { noneOffered: string };
  connectorConnections: { emptyTitle: string };
  publicFormsSetup: { notAllowed: string };
  mobileApp: { unpublishedBody: string };
  notificationSettings: { loadFailed: string };
  slackSetup: { notAllowed: string };
}

const RAW_KEY = /\b(?:linkedAccounts|connectorConnections|publicFormsSetup|mobileApp|notificationSettings|slackLink|slackSetup)\.[A-Za-z]/;

afterEach(cleanup);

/** Render `Page` in `language`, recording the text of every node it ever adds. */
function renderRecording(Page: ComponentType, language: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const texts: string[] = [];
  const record = (records: MutationRecord[]) => {
    for (const r of records) {
      if (r.type === 'characterData') texts.push(r.target.textContent ?? '');
      for (const node of Array.from(r.addedNodes)) texts.push(node.textContent ?? '');
    }
  };
  const observer = new MutationObserver(record);
  observer.observe(container, { childList: true, subtree: true, characterData: true });
  render(
    <MemoryRouter>
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <Page />
      </I18nProvider>
    </MemoryRouter>,
    { container },
  );
  texts.push(container.textContent ?? '');
  return {
    container,
    shown(): string {
      record(observer.takeRecords());
      return texts.join('\n');
    },
  };
}

describe('the settings-pages namespace is waited for', () => {
  // Each page takes a language of its own, so its catalogue is still to come. The last column is the
  // sentence the page draws once its own reads have answered: nothing changes after it.
  it.each([
    ['LinkedAccountsPage', 'zh-CN', 'zh-Hans', 'linkedAccounts', LinkedAccountsPage, (texts: Texts) => texts.linkedAccounts.noneOffered],
    ['ConnectorConnectionsPage', 'de', 'de', 'connectorConnections', ConnectorConnectionsPage, (texts: Texts) => texts.connectorConnections.emptyTitle],
    ['PublicFormsSetupPage', 'ja', 'ja', 'publicFormsSetup', PublicFormsSetupPage, (texts: Texts) => texts.publicFormsSetup.notAllowed],
    // The server publishes no public address, and the host supplies no fetch: each page's own refusal.
    ['MobileAppPage', 'ko', 'ko', 'mobileApp', MobileAppPage, (texts: Texts) => texts.mobileApp.unpublishedBody],
    ['NotificationSettingsPage', 'fr', 'fr', 'notificationSettings', NotificationSettingsPage, (texts: Texts) => texts.notificationSettings.loadFailed],
    ['SlackSetupPage', 'es', 'es', 'slackSetup', SlackSetupPage, (texts: Texts) => texts.slackSetup.notAllowed.replace('{{capability}}', 'setup.write')],
  ] as const)('%s on a slow load (%s): the skeleton, then its own language, never English or a raw key', async (_name, language, tag, group, Page, lastSentence) => {
    const view = renderRecording(Page, language);
    // The English catalogue is in and the page's own is not: the moment a page
    // that did not wait would show English.
    await act(async () => {
      await loadSettingsPagesCatalogue('en');
    });
    expect(screen.getByTestId('settings-pages-namespace-loading')).toBeInTheDocument();
    expect(view.container.textContent).toBe('');

    await act(async () => {
      chunks[tag].release();
    });
    const title = builtInLocales[tag][group].title;
    expect((await screen.findAllByText(title)).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('settings-pages-namespace-loading')).toBeNull();
    await screen.findByText(lastSentence(builtInLocales[tag]));

    const shown = view.shown();
    expect(shown).toContain(title);
    expect(shown).not.toContain(builtInLocales.en[group].title);
    expect(shown).not.toContain(builtInLocales.en[group].subtitle);
    expect(shown).not.toMatch(RAW_KEY);
  });

  it('ar: a catalogue that cannot be fetched is said in resident words, and Try again fetches it', async () => {
    const view = renderRecording(LinkedAccountsPage, 'ar');
    const failed = await screen.findByTestId('settings-pages-namespace-failed');
    expect(failed).toHaveTextContent(ar.console.errors.somethingWentWrong);
    expect(chunks.arRequests).toBe(1);

    chunks.arFails = false;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ar.console.errors.tryAgain }));
    });
    const title = builtInLocales.ar.linkedAccounts.title;
    expect((await screen.findAllByText(title)).length).toBeGreaterThan(0);
    expect(chunks.arRequests).toBe(2);
    expect(view.shown()).not.toMatch(RAW_KEY);
  });
});

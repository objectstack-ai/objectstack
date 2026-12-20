// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42238 — the organization management pages' strings are a lazy
 * namespace, and the pages that read them never show them in English or as
 * raw keys while it loads.
 *
 * The keys only `console/organizations/manage/` reads left the language packs
 * for `@object-ui/i18n/namespaces/organization`. Every page there renders its
 * body under the generic `I18nNamespaceGate`, fed `useOrganizationNamespace()`,
 * which shows a copy-free skeleton (`organization-namespace-loading`) until
 * the namespace is in, then the page, in the console's language from the
 * first frame that has text. A catalogue
 * that cannot be fetched is said in the console's own resident error words,
 * with Try again.
 *
 * ## The registry is put back in its production state
 *
 * The DOM setup calls `registerBuiltInLocales()`, which registers every
 * language COMPLETE — the namespace included — so no page would ever need a
 * fetch. This file re-registers each language as its pack alone, at module
 * scope: the registry a console that awaited `preloadBootstrapLocale()` holds.
 *
 * Harness: `acceptInvitationInviter-25886.test.tsx`'s auth and router stubs.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const arChunk = vi.hoisted(() => ({ fails: false, requests: 0 }));

// The Arabic catalogue's chunk, failing while a case says so.
vi.mock('@object-ui/i18n/namespaces/organization/ar', async (importOriginal) => {
  arChunk.requests += 1;
  if (arChunk.fails) throw new Error('chunk offline');
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

const INVITATION = {
  id: 'inv-1',
  organizationId: 'org-42',
  organizationName: 'Acme',
  email: 'ada@example.com',
  role: 'member',
  status: 'pending',
  expiresAt: '2099-03-04T12:00:00.000Z',
  inviterId: 'u0',
  inviterEmail: 'grace@example.com',
};

// ⚠️ STABLE identities: the page keys its fetch effect on `getInvitation`.
vi.mock('@object-ui/auth', async (importActual) => {
  const auth = {
    isAuthenticated: true,
    isLoading: false,
    getInvitation: async () => INVITATION,
    acceptInvitation: async () => undefined,
    rejectInvitation: async () => undefined,
    switchOrganization: async () => undefined,
  };
  return {
    ...(await importActual<typeof import('@object-ui/auth')>()),
    useAuth: () => auth,
  };
});

vi.mock('react-router-dom', async (importActual) => {
  const navigate = () => {};
  const location = { pathname: '/accept-invitation/inv-1', search: '' };
  const params = { invitationId: 'inv-1' };
  return {
    ...(await importActual<typeof import('react-router-dom')>()),
    useNavigate: () => navigate,
    useLocation: () => location,
    useParams: () => params,
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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
import { AcceptInvitationPage } from '../manage/AcceptInvitationPage';
import { InvitationsPage } from '../manage/InvitationsPage';
import { MembersPage } from '../manage/MembersPage';
import { SettingsPage } from '../manage/SettingsPage';

const PACKS: Record<string, Record<string, unknown>> = {
  en, 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, de, fr, es, 'pt-BR': ptBr, ru, ar,
};
for (const code of BUILT_IN_LANGUAGE_CODES) registerBuiltInLocale(code, PACKS[code]);

const ENGLISH = builtInLocales.en.organization.accept;
const RAW_KEY = /\borganization\.[A-Za-z]/;

afterEach(() => {
  cleanup();
  arChunk.fails = false;
});

/** Render `Page` in `language`, recording the text of every node it ever adds. */
function renderRecording(Page: ComponentType, language: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const texts: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') texts.push(r.target.textContent ?? '');
      for (const node of Array.from(r.addedNodes)) texts.push(node.textContent ?? '');
    }
  });
  observer.observe(container, { childList: true, subtree: true, characterData: true });
  const result = render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <Page />
    </I18nProvider>,
    { container },
  );
  texts.push(container.textContent ?? '');
  return {
    ...result,
    async shown(): Promise<string[]> {
      await act(async () => {
        await Promise.resolve();
      });
      for (const r of observer.takeRecords()) {
        for (const node of Array.from(r.addedNodes)) texts.push(node.textContent ?? '');
      }
      return texts;
    },
  };
}

describe('the organization management pages wait for their strings (objectstack#42238)', () => {
  it('zh-CN: the invitation page shows the skeleton, then Chinese, and never English or a raw key', async () => {
    const zh = builtInLocales['zh-Hans'].organization.accept;
    const view = renderRecording(AcceptInvitationPage, 'zh-CN');
    const firstFrame = view.container.textContent ?? '';
    expect(firstFrame).not.toMatch(RAW_KEY);
    expect(firstFrame).not.toContain(ENGLISH.loading);
    expect(screen.getByTestId('organization-namespace-loading')).toBeInTheDocument();

    expect(await screen.findByText(zh.invitedBy)).toBeInTheDocument();
    expect(screen.queryByTestId('organization-namespace-loading')).toBeNull();

    const shown = (await view.shown()).join('\n');
    expect(shown).not.toContain(ENGLISH.loading);
    expect(shown).not.toContain(ENGLISH.invitedBy);
    expect(shown).not.toMatch(RAW_KEY);
  });

  // Each page app-shell exports on its own carries its own frame: a cold
  // language shows the skeleton first and no page text. Each case takes a
  // language no earlier case loaded, so its catalogue is still to be fetched.
  // `OrganizationLayout` is not imported here: it draws the console's header,
  // whose module graph reaches unaliased `@objectstack/*` imports
  // (`pnpm check:test-source-alias`); its frame sits in the same file as the
  // wrapper it guards, under `HostOrganizationsGate`.
  it.each([
    ['MembersPage', 'de', MembersPage],
    ['InvitationsPage', 'fr', InvitationsPage],
    ['SettingsPage', 'es', SettingsPage],
  ] as const)('%s renders under the frame (%s)', (_name, language, Page) => {
    const view = renderRecording(Page, language);
    expect(screen.getByTestId('organization-namespace-loading')).toBeInTheDocument();
    expect(view.container.textContent ?? '').toBe('');
  });

  it('ar: a catalogue that cannot be fetched is said in resident words, and Try again fetches it', async () => {
    arChunk.fails = true;
    const view = renderRecording(AcceptInvitationPage, 'ar');

    const failed = await screen.findByTestId('organization-namespace-failed');
    expect(failed).toHaveTextContent(ar.console.errors.somethingWentWrong);
    expect(arChunk.requests).toBe(1);

    arChunk.fails = false;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ar.console.errors.tryAgain }));
    });
    expect(await screen.findByText(builtInLocales.ar.organization.accept.invitedBy)).toBeInTheDocument();
    expect(arChunk.requests).toBe(2);

    const shown = (await view.shown()).join('\n');
    expect(shown).not.toContain(ENGLISH.invitedBy);
    expect(shown).not.toMatch(RAW_KEY);
  });
});

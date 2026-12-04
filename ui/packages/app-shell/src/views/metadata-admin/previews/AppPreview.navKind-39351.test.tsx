// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39351 — the app preview names a navigation entry's kind in the
 * designer locale, never by its raw `type` key.
 *
 * A zh-CN admin previewing an app read a bare `object` beside every entry.
 * What is pinned:
 *   - the preview list's kind badge reads the word Studio already uses for
 *     that kind — the metadata type name for object / dashboard / page /
 *     report, the Interfaces kind word for the rest — under zh and en;
 *   - the design-mode canvas (`AppNavCanvas`) gets the same words from its
 *     host, so the badge does not change language when the reader enters
 *     design mode;
 *   - no badge carries the raw key once a translation exists for it.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { t, translateMetadataType } from '../i18n';
import { AppPreview } from './AppPreview';

// The Interfaces kind words live in the Studio string namespace, whose `zh`
// catalogue is fetched on demand; resident before any case.
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

afterEach(cleanup);

const NAVIGATION = [
  { id: 'accounts', type: 'object', label: 'Accounts', objectName: 'account' },
  { id: 'overview', type: 'dashboard', label: 'Overview', dashboardName: 'overview' },
  { id: 'docs', type: 'url', label: 'Docs', url: 'https://docs.example.com' },
  { id: 'admin', type: 'group', label: 'Administration', children: [] },
];

/** The word each entry's badge should read, from the vocabulary it is drawn from. */
function expectedWords(locale: string): string[] {
  return [
    translateMetadataType('object', locale),
    translateMetadataType('dashboard', locale),
    t('engine.studio.if.kind.url', locale),
    t('engine.studio.if.kind.group', locale),
  ];
}

const LOCALES: Array<[language: 'en' | 'zh', locale: string]> = [
  ['zh', 'zh-CN'],
  ['en', 'en-US'],
];

describe('the app preview list names each entry\'s kind in the designer locale', () => {
  for (const [, locale] of LOCALES) {
    it(`reads the kind words, not the raw keys, under ${locale}`, () => {
      render(<AppPreview type="app" name="crm" draft={{ name: 'crm', label: 'CRM', navigation: NAVIGATION }} locale={locale} />);
      const badges = screen.getAllByTestId('app-preview-nav-kind').map((el) => el.textContent?.trim());
      expect(badges).toEqual(expectedWords(locale));
    });
  }

  it('under zh-CN, no badge is the raw kind key', () => {
    render(<AppPreview type="app" name="crm" draft={{ name: 'crm', label: 'CRM', navigation: NAVIGATION }} locale="zh-CN" />);
    const badges = screen.getAllByTestId('app-preview-nav-kind').map((el) => el.textContent?.trim());
    for (const raw of ['object', 'dashboard', 'url', 'group']) expect(badges).not.toContain(raw);
    // The vocabulary is translated, so the control is meaningful.
    expect(expectedWords('zh-CN')).not.toEqual(expectedWords('en-US'));
  });
});

describe('the design-mode canvas names each entry\'s kind the same way', () => {
  for (const [language, locale] of LOCALES) {
    it(`shows the kind words on the canvas under ${locale}`, () => {
      render(
        <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
          <AppPreview
            type="app"
            name="crm"
            draft={{ name: 'crm', label: 'CRM', navigation: NAVIGATION }}
            editing
            selection={null}
            onSelectionChange={() => {}}
            onPatch={() => {}}
            locale={locale}
          />
        </I18nProvider>,
      );
      for (const word of expectedWords(locale)) expect(screen.getAllByText(word).length).toBeGreaterThan(0);
      if (language === 'zh') {
        for (const raw of ['object', 'dashboard', 'url', 'group']) expect(screen.queryByText(raw)).toBeNull();
      }
    });
  }
});

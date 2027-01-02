/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#9266 — the commit row's item count agrees with its own number, in
 * all ten packs.
 *
 * ## Why this has to RENDER, and render through a real provider
 *
 * The defect was not in any one pack value. It was in the ADJACENCY: the row
 * composed `{c.itemCount} {t('preview.history.items')}`, so the number lived in
 * the component and the noun lived in the pack, and no translator could make
 * the two agree from the leaf they owned. A pack-only assertion therefore
 * cannot see the defect — every one of the old values was a perfectly good word
 * on its own. What is asserted here is the string a user reads, taken off the
 * DOM, with `I18nProvider` mounted so i18next (not the provider-less fallback)
 * is what resolves the key.
 *
 * The card that filed this derived the breakage from the call site and the pack
 * values rather than from a run. That derivation was right about six packs and
 * an earlier report of it was wrong about two, which is the reason this file
 * exists: the split is now MEASURED, and it is measured for all ten packs at
 * once so a future reading cannot re-name a subset.
 *
 * ## The plural family
 *
 * The first fix wrote one count-neutral value per pack, because no pack could
 * then hold more forms than `en`, and `en` read `1 item(s)`. The packs carry
 * every CLDR form since objectui#11445, so the row reads the shared
 * `common.itemCount` family (objectstack#46635). The counts below are the ones
 * a `_one`/`_other` pair alone gets wrong: Russian's and Arabic's `few`.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { CommitTimeline } from '../CommitTimeline';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

/** The ten built-in packs, in the order `packages/i18n` registers them. */
const LANGS = ['en', 'zh', 'ja', 'ko', 'de', 'fr', 'es', 'pt', 'ru', 'ar'] as const;
type Lang = (typeof LANGS)[number];

/** What the row reads at one item. */
const AT_ONE: Record<Lang, string> = {
  en: '1 item',
  zh: '1 项',
  ja: '1 件',
  ko: '1개 항목',
  de: '1 Element',
  fr: '1 élément',
  es: '1 elemento',
  pt: '1 item',
  ru: '1 элемент',
  ar: '1 عنصر',
};

/** The same row at three, which Russian and Arabic spell with `few`. */
const AT_THREE: Record<Lang, string> = {
  en: '3 items',
  zh: '3 项',
  ja: '3 件',
  ko: '3개 항목',
  de: '3 Elemente',
  fr: '3 éléments',
  es: '3 elementos',
  pt: '3 itens',
  ru: '3 элемента',
  ar: '3 عناصر',
};

function mockCommits(itemCount: number) {
  global.fetch = vi.fn(async () => ({
    headers: new Headers(), ok: true,
    status: 200,
    json: async () => [{ id: 'c1', operation: 'apply', message: 'M', itemCount }],
  })) as unknown as typeof fetch;
}

const wrapperFor = (lang: string) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider config={{ defaultLanguage: lang, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

/** The metadata line under the commit message — the count, actor and age row. */
async function metaLineIn(lang: Lang, itemCount: number): Promise<string> {
  mockCommits(itemCount);
  render(<CommitTimeline open onOpenChange={() => {}} packageId="com.x" />, {
    wrapper: wrapperFor(lang),
  });
  const row = await screen.findByTestId('commit-row');
  const meta = row.querySelectorAll('p')[1];
  expect(meta, `${lang}: no metadata line rendered`).toBeTruthy();
  return meta.textContent ?? '';
}

beforeEach(() => {
  // The provider persists the last language, so a stale locale would otherwise
  // leak from one case into the next.
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('objectui#9266 — the commit row agrees with its own item count', () => {
  it('the table covers every pack — not an empty walk', () => {
    expect(LANGS).toHaveLength(10);
    expect(Object.keys(AT_ONE).sort()).toEqual([...LANGS].sort());
    // Every pack states the count; none of them dropped the number. This is the
    // line that fails if someone "fixes" the grammar by deleting the digit —
    // the ruling objectui#9170 took for `kanban.columns`, where the lanes are
    // visible anyway. Here the count IS the content.
    for (const [lang, text] of Object.entries(AT_ONE)) {
      expect(text, `${lang} dropped the number`).toContain('1');
    }
  });

  it.each(LANGS)('%s reads correctly at one item', async (lang) => {
    expect(await metaLineIn(lang, 1)).toBe(AT_ONE[lang]);
  });

  it.each(LANGS)('%s reads correctly at three items', async (lang) => {
    expect(await metaLineIn(lang, 3)).toBe(AT_THREE[lang]);
  });
});

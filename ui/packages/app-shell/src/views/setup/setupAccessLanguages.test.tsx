// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44832 — Setup is not Studio: its pages speak every console
 * language, not Chinese and English only.
 *
 *  1. THE LIST THAT ONLY SHRINKS. A file under `views/setup/` that picks one of
 *     two languages (`isZhLocale`, `useMetadataLocale`, a Studio string table)
 *     turns this red. The pages that have not moved yet are named in
 *     `NOT_MOVED`; a page that moves takes its row out, and none is added.
 *  2. THE POSITIONS PAGES, drawn for real in Japanese, Arabic and Russian: a
 *     skeleton while the words load, then no English and no raw key, counts in
 *     the form the language needs.
 *  3. WHERE NO FRAME STANDS (Studio, the pages of 1) the same dialogs keep to
 *     two languages, also after the words of a third are loaded.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/spec/identity';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const POSITIONS = [
  { name: 'everyone', label: 'E1', _holderCount: 9, permissionSets: ['set_a'] },
  { name: 'sales_rep', label: 'P1', _packageId: 'com.example.crm', _holderCount: 2, permissionSets: ['set_a'], description: 'Sells to new customers.' },
  { name: 'nobody', label: 'P3', _packageId: 'com.example.crm.custom', _holderCount: 0, permissionSets: [] },
  { name: 'own_one', label: 'P2', _packageId: 'com.example.crm.custom', _holderCount: 5, permissionSets: [] },
];
const SETS = [{ name: 'set_a', label: 'S1', description: 'Reads every account.', _packageId: 'com.example.crm', objects: { o1: { allowRead: true } } }];
const client = vi.hoisted(() => ({ list: null as unknown }));
vi.mock('../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));
vi.mock('../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => true }));
vi.mock('../../providers/MetadataProvider.js', () => ({ useMetadataType: () => ({ items: [] }) }));
vi.mock('../studio-design/packageSummaryRead.js', () => ({
  fetchPackageSummaries: async () => [
    { id: 'com.example.crm', name: 'CRM', writable: false },
    { id: 'com.example.crm.custom', name: 'X1', writable: true },
  ],
}));
// Still a two-language surface (`NOT_MOVED`), over a read of its own.
vi.mock('./upgradeNotices/UpgradeNoticeBanner.js', () => ({ UpgradeNoticeBanner: () => null }));
vi.mock('../../services/suggestedBindingsApi.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listSuggestedBindings: async () => [
    { id: 's1', anchor: 'everyone', package_id: 'com.example.crm', permission_set_name: 'set_b', status: 'pending' },
  ],
}));

import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import jaPack from '@object-ui/i18n/locales/ja';
import arPack from '@object-ui/i18n/locales/ar';
import ruPack from '@object-ui/i18n/locales/ru';
import { loadSetupAccessCatalogue } from '@object-ui/i18n/namespaces/setup-access';
import enCatalogue from '@object-ui/i18n/namespaces/setup-access/en';
// @ts-expect-error -- plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { maskComments } from '../../../../../scripts/js-comment-mask.mjs';
import { ACCESS_WORD_IDS } from './accessVocabularyWords.js';
import { loadServedVocabulary } from './__tests__/accessVocabularyServed.js';
import { SetupPositionsPage } from './positions/SetupPositionsPage.js';
import { SetupAccessFrame } from './positions/setupAccessWords.js';
import { sentenceGap, usePositionsCopy, type PositionsCopyKey } from './positions/positionsCopy.js';
import { useMembersCopy } from './positions/members/membersCopy.js';

const PACKS = { ja: jaPack, ar: arPack, ru: ruPack };
for (const [code, pack] of Object.entries(PACKS)) registerBuiltInLocale(code, pack);

client.list = async (type: string) => (type === 'position' ? POSITIONS : SETS);
afterEach(cleanup);

// ─── 1. The list that only shrinks ──────────────────────────────────────────

const HERE = dirname(fileURLToPath(import.meta.url));

/** The one module that may choose between the two languages: for the surfaces that have two. */
const READER = 'positions/setupAccessWords.tsx';

/**
 * Setup pages that still hold two-language tables, English in nine languages.
 * ⛔ Shrink-only: move the page's words to the `setup-access` namespace and take
 * its row out. Never add one.
 */
const NOT_MOVED = [
  'AccessDirectoryPage.tsx',
  'accessOverview/accessOverviewCopy.ts',
  'permission-sets/permissionSetDeleteCopy.ts',
  'permission-sets/permissionSetsCopy.ts',
  'upgradeNotices/upgradeNoticesCopy.ts',
];

const TWO_LANGUAGES = /\b(?:isZhLocale|useMetadataLocale)\b|metadata-admin\/(?:i18n|schema-field-label)(?:\.js)?['"]|startsWith\(['"]zh/;

function sources(dir = HERE): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [relative(HERE, path).split(sep).join('/')] : [];
  });
}

describe('a Setup page speaks every console language', () => {
  const read = sources().map((path) => [path, maskComments(readFileSync(join(HERE, path), 'utf8'))] as const);

  it('no page picks one of two languages, but for the named ones that have not moved', () => {
    expect(read.length).toBeGreaterThan(50);
    const twoLanguages = read.filter(([, text]) => TWO_LANGUAGES.test(text)).map(([path]) => path);
    expect(twoLanguages.filter((path) => path !== READER).sort()).toEqual(NOT_MOVED);
    expect(twoLanguages).toContain(READER);
  });

  it('the pages that moved ask the reader, never the two-language view beside it', () => {
    const callers = read.filter(([, text]) => /\b(?:positionsCopy|membersCopy|twoLanguageTable|twoLanguageSay)\(/.test(text));
    expect(callers.map(([path]) => path).sort()).toEqual([
      'positions/members/membersCopy.ts',
      'positions/positionsCopy.ts',
      READER,
    ]);
  });
});

// ─── 2. The pages, in three languages ───────────────────────────────────────

const strings = (node: unknown): string[] =>
  typeof node === 'string' ? [node] : Object.values(node as Record<string, unknown>).flatMap(strings);
/** English sentences and words the pages could show; the ones other languages share with English are symbols. */
const ENGLISH = new Set(strings(enCatalogue.setupAccess).filter((text) => /[A-Za-z]{3}/.test(text.replace(/\{\{\w+\}\}/g, ''))));

function texts(root: HTMLElement): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) out.push((walker.currentNode.textContent ?? '').trim());
  for (const el of root.querySelectorAll('[placeholder],[aria-label],[title]')) {
    for (const name of ['placeholder', 'aria-label', 'title']) out.push(el.getAttribute(name) ?? '');
  }
  return out.filter(Boolean);
}

const inLanguage = (language: string, children: React.ReactNode) => (
  <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
    {children}
  </I18nProvider>
);

function renderPage(language: string, path = '') {
  return render(
    <MemoryRouter initialEntries={[`/setup/position${path}`]}>
      {inLanguage(language, (
        <Routes>
          <Route path="/setup/position/*" element={<SetupPositionsPage />} />
        </Routes>
      ))}
    </MemoryRouter>,
  );
}

describe('the positions pages in a language that is neither Chinese nor English', () => {
  it.each(['ja', 'ar', 'ru'] as const)('%s: a skeleton, then the list and a position\'s page with no English', async (language) => {
    const words = builtInLocales[language].setupAccess;
    const list = renderPage(language);
    expect(screen.getByTestId('setup-access-namespace-loading')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByTestId('setup-position-row')).toHaveLength(POSITIONS.length));
    expect(list.container).toHaveTextContent(words.positions.list.colSets);
    expect(texts(list.container).filter((text) => ENGLISH.has(text) || text.includes('setupAccess.'))).toEqual([]);
    list.unmount();

    const page = renderPage(language, '/own_one/sets');
    await screen.findByRole('link', { name: words.positions.tab.sets });
    expect(page.container).toHaveTextContent(words.positions.page.intro.own);
    expect(page.container).toHaveTextContent(words.positions.sets.empty);
    expect(texts(page.container).filter((text) => ENGLISH.has(text) || text.includes('setupAccess.'))).toEqual([]);
  });
});

function Say({ asks }: { asks: ReadonlyArray<readonly [PositionsCopyKey, Record<string, string | number>?]> }) {
  const { c } = usePositionsCopy();
  const { c: m } = useMembersCopy();
  return (
    <ul>
      {[...asks.map(([key, values]) => c(key, values)), m('validity.left', { count: 3 })].map((text, i) => (
        <li key={i}>{text}</li>
      ))}
    </ul>
  );
}
const said = async () => (await screen.findAllByRole('listitem')).map((li) => li.textContent);
const PEOPLE = [1, 2, 3, 5, 11].map((count) => ['page.people', { count }] as const);

describe('a counted sentence takes the form its language needs', () => {
  it.each([
    ['ru', ['1 человек', '2 человека', '3 человека', '5 человек', '11 человек', '(осталось 3 дня)']],
    ['ar', ['1 شخص', 'شخصان (2)', '3 أشخاص', '5 أشخاص', '11 شخصًا', '(بقي 3 أيام)']],
    ['ja', ['1 人', '2 人', '3 人', '5 人', '11 人', '（残り 3 日）']],
  ] as const)('%s', async (language, expected) => {
    render(inLanguage(language, <SetupAccessFrame><Say asks={PEOPLE} /></SetupAccessFrame>));
    expect(await said()).toEqual(expected);
  });
});

describe('the delete dialog of a position nobody holds', () => {
  it.each([
    ['ja', '/nobody', 'bodyNobody'],
    ['ja', '/own_one', 'body'],
  ] as const)('%s %s: counts holders only where there are some', async (language, path, key) => {
    const words = builtInLocales[language].setupAccess.positions;
    renderPage(language, `${path}/sets`);
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('position-more'));
    await user.click(await screen.findByTestId('position-delete'));
    const dialog = await screen.findByTestId('position-delete-confirm');
    expect(dialog).toHaveTextContent(words.delete[key].replace('{{who}}', '5 人'));
    if (key === 'bodyNobody') expect(dialog).not.toHaveTextContent('0');
  });
});

describe('what an app wrote on these pages', () => {
  it('reads in its own direction inside an Arabic page, and the page\'s own words in the page\'s', async () => {
    const { container } = renderPage('ar', '/sales_rep/sets');
    const description = await screen.findByText('Sells to new customers');
    expect(description).toHaveAttribute('dir', 'auto');
    expect(screen.getByText('Reads every account.')).toHaveAttribute('dir', 'auto');
    expect(container.querySelectorAll('[dir="auto"]')).toHaveLength(2);
  });
});

describe('a name inside a right-to-left sentence', () => {
  const ASKS = [['delete.title', { position: 'Own One' }], ['single.label', { position: 'Own One' }]] as const;

  it.each([
    ['ar', '\u2068Own One\u2069'],
    ['ja', 'Own One'],
  ] as const)('%s: stands apart from its neighbours only where the page reads right to left', async (language, shown) => {
    render(inLanguage(language, <SetupAccessFrame><Say asks={ASKS.slice(0, 1)} /></SetupAccessFrame>));
    expect((await said())[0]).toContain(shown);
  });

  it('the name a write stores carries no invisible mark', async () => {
    render(inLanguage('ar', <SetupAccessFrame><Say asks={ASKS.slice(1)} /></SetupAccessFrame>));
    const [stored] = await said();
    expect(stored).toContain('Own One');
    expect(stored).not.toMatch(/[\u2066-\u2069]/);
  });
});

// ─── 3. Where no frame stands ───────────────────────────────────────────────

describe('a surface with no frame keeps to two languages', () => {
  it.each([
    ['ja', ['1 person', '2 people', '(3 days left)']],
    ['zh-CN', ['1 人', '2 人', '（还剩 3 天）']],
  ] as const)('%s, with that language\'s words loaded', async (language, expected) => {
    await loadSetupAccessCatalogue('ja');
    render(inLanguage(language, <Say asks={PEOPLE.slice(0, 2)} />));
    expect(await said()).toEqual(expected);
  });

  it('no i18next instance at all: the frame lets the page through, in English', async () => {
    render(<SetupAccessFrame><Say asks={PEOPLE.slice(0, 1)} /></SetupAccessFrame>);
    expect(await said()).toEqual(['1 person', '(3 days left)']);
  });
});

describe('how sentences are written', () => {
  it('Chinese and Japanese put nothing between two sentences', () => {
    expect(['zh-CN', 'zh-Hant', 'ja'].map(sentenceGap)).toEqual(['', '', '']);
    expect(['en', 'ar', 'ko', 'de'].map(sentenceGap)).toEqual([' ', ' ', ' ', ' ']);
  });

  it('the Members tab names the record scopes in the words the server serves', async () => {
    const tables = await loadServedVocabulary();
    const NAMES: Record<string, string> = { ar: 'ar', de: 'de', es: 'esES', fr: 'fr', ja: 'jaJP', ko: 'ko', 'pt-BR': 'ptBR', ru: 'ru', 'zh-Hans': 'zhCN', 'zh-Hant': 'zhHant' };
    for (const [tag, name] of Object.entries(NAMES)) {
      const served = tables[`${name}AccessVocabularyMessages`]!;
      const { departmentHint, departmentHintDelegate } = builtInLocales[tag as 'ja'].setupAccess.members.add;
      for (const id of [ACCESS_WORD_IDS['scope.unit'], ACCESS_WORD_IDS['scope.unit_and_below']]) {
        expect(departmentHint, `${tag} ${id}`).toContain(served[id]!);
        expect(departmentHintDelegate, `${tag} ${id}`).toContain(served[id]!);
      }
    }
  });
});

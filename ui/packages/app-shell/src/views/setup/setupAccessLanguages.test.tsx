// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44832 — Setup is not Studio: its pages speak every console
 * language, not Chinese and English only.
 *
 *  1. THE LIST THAT ONLY SHRINKS. A file under `views/setup/` that picks one of
 *     two languages (`isZhLocale`, `useMetadataLocale`, a Studio string table)
 *     turns this red. The pages that have not moved yet are named in
 *     `NOT_MOVED`; a page that moves takes its row out, and none is added. Nor
 *     may a page that moved take its words from one of those tables.
 *  2. THE PAGES THAT MOVED (positions, upgrade notices, the access overview,
 *     the permission sets list), drawn for real in Japanese, Arabic and Russian: a skeleton while the words load, then no
 *     English and no raw key, counts in the form the language needs.
 *  3. WHERE NO FRAME STANDS (Studio, the pages of 1) the same dialogs keep to
 *     two languages, also after the words of a third are loaded.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/spec/identity';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
/** The doors of the access overview; with no adapter every other page stands as it did. */
const server = vi.hoisted(() => ({ adapter: null as unknown, impact: null as unknown, signIn: false }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => server.adapter,
  useMetadata: () => ({ objects: [] }),
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => (server.adapter ? { systemPermissions: ['studio.access'] } : actual.usePermissions()) };
});
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null, isAuthEnabled: server.signIn }),
  createAuthenticatedFetch: () => async (url: string) => ({
    ok: true,
    status: 200,
    json: async () => (url.endsWith('/access-impact')
      ? server.impact
      : { objects: [{ object: 'o1', appDefault: 'private', effective: 'public_read', adjusted: true, adjustable: true }] }),
  }),
}));
vi.mock('../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));
vi.mock('../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => true }));
vi.mock('../../providers/MetadataProvider.js', () => ({ useMetadataType: () => ({ items: [] }) }));
vi.mock('../studio-design/packageSummaryRead.js', () => ({
  fetchPackageSummaries: async () => [
    { id: 'com.example.crm', name: 'CRM', writable: false },
    { id: 'com.example.crm.custom', name: 'X1', writable: true },
  ],
}));
/** One adjustment per notice class, two of them on `sales_rep`'s row and three on `set_a`'s. */
const FINDINGS = vi.hoisted(() => {
  const crm = { package: 'com.example.crm', requiresAcknowledgement: false };
  return [
    { ...crm, class: 'orphan_tightening_lost', type: 'position_extension', name: 'old_rep', renamedTo: 'sales_rep', requiresAcknowledgement: true },
    { ...crm, class: 'in_force_wider_than_app', type: 'object_extension', name: 'o1', cell: 'sharingModel', value: 'public_read', appValue: 'private', requiresAcknowledgement: true },
    { ...crm, class: 'unreadable', type: 'permission_extension', name: 'set_z', reason: 'R1' },
    { ...crm, class: 'in_force_narrower_than_app', type: 'permission_extension', name: 'set_a', cell: 'objects.o1.allowRead', value: false, appValue: true },
    { ...crm, class: 'in_force_narrower_than_app', type: 'permission_extension', name: 'set_a', cell: 'objects.o1.allowEdit', value: false, appValue: true },
    { ...crm, class: 'equal_to_app', type: 'permission_extension', name: 'set_a', cell: 'fields.o1.f1.editable', value: false, appValue: false },
    { ...crm, class: 'orphan_harmless', type: 'permission_extension', name: 'set_y' },
    { ...crm, class: 'in_force_narrower_than_app', type: 'position_extension', name: 'sales_rep', cell: 'removeSets.set_a' },
    { ...crm, class: 'vendor_added_set', type: 'position_extension', name: 'sales_rep', set: 'set_a' },
  ];
});
vi.mock('./upgradeNotices/upgradeNoticesWrites.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchUpgradeFindings: async () => ({
    state: 'ready',
    answer: {
      apps: [{ package: 'com.example.crm', customizationPackage: 'com.example.crm.custom', version: '2.0.0' }],
      findings: FINDINGS,
      planOnlyVendorAddedSets: ['com.example.crm'],
    },
  }),
}));
vi.mock('../../services/suggestedBindingsApi.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listSuggestedBindings: async () => [
    { id: 's1', anchor: 'everyone', package_id: 'com.example.crm', permission_set_name: 'set_b', status: 'pending' },
  ],
}));

import { I18nProvider, transformSpecTranslations } from '@object-ui/i18n';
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
import { AccessDirectoryPage } from './AccessDirectoryPage.js';
import { SetupPermissionSetsPage } from './permission-sets/SetupPermissionSetsPage.js';
import { deleteReach } from './permission-sets/permissionSetDeleteCopy.js';
import { usePermissionSetsCopy } from './permission-sets/permissionSetsCopy.js';
import { SetupPositionsPage } from './positions/SetupPositionsPage.js';
import { SetupAccessFrame } from './positions/setupAccessWords.js';
import { AccessImpactPanel } from './accessOverview/AccessImpactPanel.js';
import { AccessOverviewPage } from './accessOverview/AccessOverviewPage.js';
import { UpgradeNoticesPage } from './upgradeNotices/UpgradeNoticesPage.js';
import { UpgradeNoticeBanner } from './upgradeNotices/UpgradeNoticeBanner.js';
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
  'permission-sets/permissionSetsCopy.ts',
];

/** What a page that moved may still import from those tables: a rule about a refusal, not a word. */
const NOT_WORDS = new Set(['refusedForHierarchyScope']);

/** What a file imports or re-exports from the {@link NOT_MOVED} tables, by name; a whole module as `*`. */
function takesFromNotMoved(path: string, text: string): string[] {
  const statements = /\b(?:import|export)\s+([^;'"]*?)\s*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]/g;
  return [...text.matchAll(statements)].flatMap(([, clause, from, dynamic]) => {
    const target = join(dirname(path), (from ?? dynamic)!).split(sep).join('/').replace(/\.js$/, '');
    if (!NOT_MOVED.some((table) => table.replace(/\.tsx?$/, '') === target)) return [];
    const named = clause?.match(/\{([^}]*)\}/)?.[1];
    return named === undefined ? ['*'] : named.split(',').map((name) => name.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!).filter(Boolean);
  });
}

/**
 * A file that asks whether the language is Chinese, by either helper, or by a
 * test of its own: `startsWith('zh')`, `=== 'zh-CN'`, `/^zh/.test(locale)`.
 */
const TWO_LANGUAGES = /\b(?:isZhLocale|useMetadataLocale)\b|metadata-admin\/(?:i18n|schema-field-label)(?:\.js)?['"]|['"`]zh\b|\^\(?(?:\?:)?zh\b/i;
/** What stands between two sentences is no word: `sentenceGap` asks for the scripts that write no space. */
const NO_SPACE = "/^(zh|ja)\\b/i.test(locale) ? '' : ' '";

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
    expect(read.filter(([, text]) => text.includes(NO_SPACE)).map(([path]) => path)).toEqual(['positions/positionsCopy.ts']);
    const twoLanguages = read.filter(([, text]) => TWO_LANGUAGES.test(text.replace(NO_SPACE, ''))).map(([path]) => path);
    expect(twoLanguages.filter((path) => path !== READER).sort()).toEqual(NOT_MOVED);
    expect(twoLanguages).toContain(READER);
    // Its own test of the language is caught as the helper is.
    for (const own of ["/^zh/.test(locale) ? A : B", "locale.startsWith('zh') ? A : B", "language === 'zh-CN' ? A : B", '/^(?:zh|ja)/i']) {
      expect(TWO_LANGUAGES.test(own), own).toBe(true);
    }
  });

  it('the pages that moved ask the reader, never the two-language view beside it', () => {
    const callers = read.filter(([, text]) => /\b(?:positionsCopy|membersCopy|upgradeNoticesCopy|accessOverviewCopy|accessOverviewFormatter|twoLanguageTable|twoLanguageSay)\(/.test(text));
    expect(callers.map(([path]) => path).sort()).toEqual([
      'accessOverview/accessOverviewCopy.ts',
      'permission-sets/permissionSetsCopy.ts',
      'positions/members/membersCopy.ts',
      'positions/positionsCopy.ts',
      READER,
      'upgradeNotices/upgradeNoticesCopy.ts',
    ]);
  });

  it('a page that moved takes no word from a table that has not', () => {
    const waiting = NOT_MOVED.map((table) => `${dirname(table)}/`);
    const takes = read
      .filter(([path]) => !waiting.some((directory) => path.startsWith(directory)))
      .map(([path, text]) => [path, takesFromNotMoved(path, text)] as const);
    expect(takes.flatMap(([path, names]) => names.filter((name) => !NOT_WORDS.has(name)).map((name) => `${path}: ${name}`))).toEqual([]);
    // The one import that is allowed is there, so the reading above finds imports at all.
    expect(takes.filter(([, names]) => names.length > 0)).toEqual([['positions/AddPermissionSetDialog.tsx', ['refusedForHierarchyScope']]]);
    // And a word would be refused, however it is imported.
    const word = (text: string) => takesFromNotMoved('positions/PositionPage.tsx', text);
    expect(word("import { usePermissionSetsCopy as copy, type PermissionSetsC } from '../permission-sets/permissionSetsCopy.js';")).toEqual(['usePermissionSetsCopy', 'PermissionSetsC']);
    expect(word("import * as copy from '../permission-sets/permissionSetsCopy.js';")).toEqual(['*']);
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

const inLanguage = (language: string, children: React.ReactNode, resources = {}) => (
  <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false, resources }} persistLanguage={false}>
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

/** The access words (a cell, its operation, a value) as the server serves them, in one language. */
async function servedIn(language: 'ja' | 'ar' | 'ru') {
  const messages = (await loadServedVocabulary())[`${language === 'ja' ? 'jaJP' : language}AccessVocabularyMessages`]!;
  return { [language]: transformSpecTranslations({ messages }) };
}

describe('the upgrade notices page in a language that is neither Chinese nor English', () => {
  it.each([
    ['ja', '調整 3 件'],
    ['ar', '3 تعديلات'],
    ['ru', '3 изменения'],
  ] as const)('%s: every notice class, and the dialog that keeps a row, with no English', async (language, counted) => {
    const words = builtInLocales[language].setupAccess;
    const english = (root: HTMLElement) => texts(root).filter((text) => ENGLISH.has(text) || text.includes('setupAccess.'));
    const { container } = render(inLanguage(language, <MemoryRouter><UpgradeNoticesPage /></MemoryRouter>, await servedIn(language)));
    await waitFor(() => expect(screen.getAllByTestId('upgrade-notice')).toHaveLength(FINDINGS.length));
    await screen.findByTestId('upgrade-notices-suggestions');
    expect(screen.getAllByTestId('upgrade-notice').map((notice) => notice.dataset.class).sort()).toEqual(FINDINGS.map((f) => f.class).sort());
    expect(container).toHaveTextContent(words.upgradeNotices.group.attentionHint);
    expect(screen.getByTestId('upgrade-notices-plan-only')).toHaveTextContent('CRM');
    expect(english(container)).toEqual([]);
    // Nothing on it is an English sentence with its holes filled either.
    expect(container.textContent).not.toMatch(/\b(?:the|your|still|adjustment|setting|permission set|position)\b/i);

    await userEvent.setup().click(screen.getByText(words.upgradeNotices.row.keep, { selector: '[data-name="set_a"] *' }));
    const dialog = await screen.findByTestId('upgrade-notices-confirm');
    expect(dialog).toHaveTextContent(counted);
    expect(english(dialog).filter((text) => text !== 'Close')).toEqual([]);
  });
});

/** What each person and notice of an access-impact answer can say, every name shorter than a word. */
const IMPACT = (() => {
  const given = { objects: [], fields: [], apps: [], systemPermissions: [] };
  const none = { ...given, records: [] };
  const cells = ['allowRead', 'allowTransfer', 'allowRestoreOwnDeleted', 'manageRecycleBin', 'viewAllRecords', 'modifyAllRecords', 'viewAllFields'];
  const rules = (...objects: string[]) => objects.map((object) => ({ object, permissionSets: ['S1'] }));
  const lost = { ...none, objects: [{ object: 'o1', cells }], fields: [{ field: 'o1.f1', cells: ['readable', 'editable'] }], apps: [{ app: 'A1', from: 'visible', to: null }], systemPermissions: ['c1', 'c2'], recordRules: rules('*', 'sys_a', 'sys_b') };
  const gained = { ...none, objects: [{ object: 'o2', cells: ['allowCreate', 'allowEdit', 'allowDelete', 'allowExport'] }], fields: [{ field: 'o1.f2', cells: ['readable'], overriding: ['S2'] }], records: [{ object: 'o1', from: 'private', to: 'public' }], recordRules: rules('o3') };
  const kept = (source: object) => ({ ...given, permissionSet: 'S1', source, objects: [{ object: 'o1', cells: ['allowRead'] }] });
  const sources = [{ kind: 'position', position: 'P1' }, { kind: 'direct' }, { kind: 'baseline' }, { kind: 'derived' }];
  const notice = (code: string, params: object) => ({ code, params: { package: 'x', permissionSets: ['S1'], ...params } });
  return {
    change: { kind: 'permission_set', target: 'S1' }, total: 1, counts: { holders: 3, unchanged: 2, unchangedStillAllowed: 1, changedStillAllowed: 1 },
    people: [{ userId: 'u1', name: 'N1', changed: true, lost, gained, remaining: sources.map(kept) }, { userId: 'u2', name: 'N2', changed: false, lost: none, gained: none, remaining: [] }],
    limit: 50, offset: 0, truncated: true, holdersComplete: false, rowLevelRules: { permissionSets: ['S1'] },
    notices: [
      notice('sharing_rule_without_read', { rule: 'R1', object: 'o1', position: 'P1', people: 2 }),
      notice('app_still_shown', { app: 'A1', people: 2 }),
      notice('delegated_admin_assignable', { scopes: [{ permissionSet: 'S2' }] }),
      notice('external_member_holders', { positions: [{ position: 'P1', people: 2 }] }),
      notice('external_member_holders', { people: 2 }),
      notice('added_set_not_found', { permissionSet: 'S9' }),
      notice('record_rule_limits_records', { object: 'o1', people: 2 }),
      notice('record_rule_lifted', { object: 'o2', people: 2 }),
      ...['*', 'sys_a', 'sys_b'].map((object) => notice('record_rules_changed', { object, people: 2 })),
    ],
  };
})();

describe('the access overview in a language that is neither Chinese nor English', () => {
  /** A Latin word is English here: every name the answers give is shorter than one. */
  const latin = (root: HTMLElement) => texts(root).flatMap((text) => text.match(/[A-Za-z]{3,}/g) ?? []);
  afterEach(() => {
    server.adapter = null;
  });

  it.each([
    ['ja', '3 人', '通知 1 件'],
    ['ar', '3 أشخاص', '1 إشعار ترقية'],
    ['ru', '3 человека', '1 уведомление'],
  ] as const)('%s: the page, its two dialogs and who a save affects, with no English', async (language, people, notices) => {
    const words = builtInLocales[language].setupAccess.accessOverview;
    const user = userEvent.setup();
    const layer = (id: string, more: object) => ({ layer: id, verdict: 'grants', contributors: [], ...more });
    const by = { kind: 'permission_set', name: 'set_a', source: { kind: 'position', position: 'sales_rep' } };
    const explain = async ({ operation }: { operation: string }) => (operation === 'read'
      ? { allowed: true, operation, principal: { positions: ['sales_rep'] }, layers: [layer('object_crud', { contributors: [by] }), layer('depth', { scope: 'own_and_reports' }), layer('sharing', { verdict: 'widens' })] }
      : { allowed: false, operation, principal: { positions: ['sales_rep', 'own_one'] }, layers: [layer('object_crud', { verdict: 'denies' })] });
    const objects = [
      { object: 'o1', positions: ['sales_rep'], exceptionHolderCount: 2 },
      { object: 'o2', positions: [], exceptionHolderCount: 0 },
      { object: 'sys_a', positions: ['everyone'], exceptionHolderCount: 0 },
    ];
    server.impact = IMPACT;
    server.adapter = {
      find: async () => ({ data: [{ id: 'u1', name: 'N1' }] }),
      getClient: () => ({ security: { explain, describeAccessOverview: async () => ({ positions: [{ position: 'sales_rep', holderCount: 3 }], objects }) } }),
    };
    const { container } = render(inLanguage(language, <MemoryRouter><AccessOverviewPage /></MemoryRouter>, await servedIn(language)));
    expect(await screen.findByText(words.subtitle)).toBeInTheDocument();
    await screen.findByTestId('access-overview-owd-restore');
    await waitFor(() => expect(screen.getByTestId('upgrade-notice-link')).toHaveTextContent(notices));
    expect(within(screen.getByTestId('access-overview-by-position')).getByText(/P1/).textContent).toBe(`${language === 'ar' ? '\u2068P1\u2069' : 'P1'} · ${people}`);
    await user.click(screen.getByTestId('access-overview-system-toggle'));
    expect(latin(container).filter((word) => word !== 'sys')).toEqual([]);

    await user.click(screen.getByTestId('access-overview-explain'));
    const dialog = await screen.findByTestId('explain-access-dialog');
    await screen.findByRole('option', { name: 'N1' });
    await user.selectOptions(screen.getByTestId('explain-access-object'), 'o1');
    await waitFor(() => expect(screen.getByTestId('explain-access-answer')).toHaveAttribute('data-allowed', 'false'));
    expect(dialog).toHaveTextContent('N1');
    // In Arabic a list of names reads right to left, each name apart: Latin names would turn it round.
    if (language === 'ar') expect(dialog).toHaveTextContent('(\u2067\u2068P1\u2069، \u2068P2\u2069\u2069)');
    expect(latin(dialog).filter((word) => !['Close', 'sys'].includes(word))).toEqual([]);
    await user.selectOptions(screen.getByTestId('explain-access-operation'), 'read');
    await waitFor(() => expect(screen.getByTestId('explain-access-answer')).toHaveAttribute('data-allowed', 'true'));
    expect(dialog).toHaveTextContent(words.explain.reach.own_and_reports);
    expect(latin(dialog).filter((word) => !['Close', 'sys'].includes(word))).toEqual([]);
    await user.click(screen.getByTestId('explain-access-close'));

    await user.click(screen.getByTestId('access-overview-owd-edit'));
    const owd = await screen.findByTestId('owd-dialog');
    await user.click(screen.getAllByTestId('owd-choice')[0]!);
    const panel = await screen.findByTestId('access-impact-people');
    expect(panel).toHaveTextContent('N1');
    if (language === 'ar') expect(panel).toHaveTextContent('\u2067«\u2068c1\u2069»، «\u2068c2\u2069»\u2069');
    expect(within(owd).getByTestId('access-impact-total')).toHaveTextContent(people);
    expect(screen.getAllByTestId('access-impact-notice')).toHaveLength(9);
    await user.click(within(owd).getByText(words.impact.systemObjectNames));
    expect(latin(owd).filter((word) => !['Close', 'sys'].includes(word))).toEqual([]);
  });

  it('where no frame stands, the panel answers a Japanese console in English', async () => {
    server.impact = IMPACT;
    render(inLanguage('ja', <AccessImpactPanel change={{ permissionSet: { name: 'S1' } } as never} />));
    await waitFor(() => expect(screen.getByTestId('access-impact-total')).toHaveTextContent('It reaches 3 people and affects 1:'));
  });
});

describe('the permission sets list in a language that is neither Chinese nor English', () => {
  /** Every kind of row: used with exceptions, granted by the platform, used by nobody with a high privilege. */
  const ROWS = [
    { ...SETS[0], _usedByPositions: ['sales_rep'], _holderCount: 3, _directHolderCount: 2 },
    { name: 'set_b', label: 'S2', _usedByPositions: [], _holderCount: 1, _directHolderCount: 0, systemPermissions: ['c1'] },
    { name: 'set_c', label: 'S3', _packageId: 'com.example.crm.custom', _usedByPositions: [], _directHolderCount: 0 },
  ];
  const served = client.list;
  afterEach(() => {
    client.list = served;
    server.signIn = false;
  });
  const open = (language: string, path = '') => {
    client.list = async (type: string) => (type === 'permission' ? ROWS : type === 'position' ? POSITIONS : []);
    server.signIn = true;
    return render(
      <MemoryRouter initialEntries={[`/setup/permission${path}`]}>
        {inLanguage(language, <Routes><Route path="/setup/permission/*" element={<SetupPermissionSetsPage />} /></Routes>)}
      </MemoryRouter>,
    );
  };
  const english = (root: HTMLElement) => texts(root).filter((text) => ENGLISH.has(text) || text.includes('setupAccess.'));

  it.each([
    ['ja', '個人別の例外：2 人', '1（システムによる付与）'],
    ['ar', 'الاستثناءات الشخصية: 2', '1 (ممنوحة من النظام)'],
    ['ru', 'Личные исключения: 2', '1 (выдано системой)'],
  ] as const)('%s: every kind of row and the new-set dialog, with no English', async (language, exceptions, granted) => {
    const words = builtInLocales[language].setupAccess.permissionSets;
    const { container } = open(language);
    await waitFor(() => expect(screen.getAllByTestId('setup-permission-set-row')).toHaveLength(ROWS.length));
    expect(container).toHaveTextContent(words.list.colPositions);
    expect(screen.getByTestId('setup-permission-sets-scope')).toHaveTextContent(words.list.here);
    expect(screen.getAllByTestId('permission-set-direct')[0]).toHaveTextContent(exceptions);
    expect(screen.getAllByTestId('permission-set-system-grant')[0]).toHaveTextContent(granted);
    expect(screen.getByTestId('permission-set-high')).toHaveTextContent(words.list.high);
    expect(screen.getAllByText(words.list.unused).length).toBeGreaterThan(0);
    expect(english(container)).toEqual([]);
    expect(screen.getByText('Reads every account.')).toHaveAttribute('dir', 'auto');

    const user = userEvent.setup();
    await user.click(screen.getByTestId('setup-permission-sets-new'));
    const dialog = await screen.findByTestId('permission-set-new-dialog');
    await user.click(screen.getByTestId('permission-set-new-submit'));
    expect(within(dialog).getByTestId('permission-set-new-error')).toHaveTextContent(words.new.nameRequired);
    expect(within(dialog).getAllByRole('option').map((option) => option.textContent)).toEqual([
      words.new.blank,
      ...['S1', 'S2', 'S3'].map((name) => words.new.copyOf.replace('{{label}}', language === 'ar' ? `\u2068${name}\u2069` : name)),
    ]);
    expect(english(dialog).filter((text) => text !== 'Close')).toEqual([]);
  });

  it('one set\'s own page, which has not moved, stays in one language', async () => {
    const { container } = open('ja', '/set_c/usage');
    await screen.findByTestId('permission-set-usage');
    expect(screen.queryByTestId('setup-access-namespace-loading')).toBeNull();
    expect(container).toHaveTextContent('No position uses it yet.');
    expect(container.textContent).not.toMatch(/[\u3040-\u30ff]/);
  });

  /** The delete dialog's sentences, and what a new set copied from another is called. */
  function Reach({ holders }: { holders: number }) {
    const { c } = usePermissionSetsCopy();
    const lines = deleteReach(c, { name: 's', _usedByPositions: [], _holderCount: holders }, { positions: '', oneOrganization: true });
    return <ul>{[lines[1], c('new.nameSuffix', { label: 'Own One' })].map((text) => <li key={text}>{text}</li>)}</ul>;
  }
  it.each([
    ['ar', 1, 'لدى 1 شخص', 'لديه فورًا'],
    ['ar', 3, 'لدى 3 أشخاص', 'لديهم فورًا'],
    ['ar', 11, 'لدى 11 شخصًا', 'لديهم فورًا'],
    ['ru', 1, 'у 1 человека', 'сразу пропадёт'],
    ['ru', 5, 'у 5 человек', 'сразу потеряют'],
    ['ja', 2, '2 人が直接', 'ただちに'],
  ] as const)('%s, %i holders: who loses it on delete, in the form the number needs; a name to store carries no mark', async (language, holders, who, loses) => {
    render(inLanguage(language, <SetupAccessFrame><Reach holders={holders} /></SetupAccessFrame>));
    const [line, name] = (await screen.findAllByRole('listitem')).map((li) => li.textContent);
    expect(line).toContain(who);
    expect(line).toContain(loses);
    expect(name).toMatch(/^Own One/);
    expect(name).not.toMatch(/[\u2066-\u2069]/);
  });
});

describe('the page that holds the access pages', () => {
  it('says what opening it needs in the console\'s language', async () => {
    render(inLanguage('ja', <MemoryRouter><AccessDirectoryPage /></MemoryRouter>));
    const line = builtInLocales.ja.setupAccess.directory.notAllowed.replace('{{capability}}', 'studio.access');
    await waitFor(() => expect(screen.getByTestId('access-directory-not-allowed')).toHaveTextContent(line));
  });
});

describe('the banner speaks the language of the page it stands on', () => {
  it.each([
    ['ja', '通知 2 件'],
    ['ar', 'إشعاران (2)'],
    ['ru', '2 уведомления'],
  ] as const)('%s: on a position\'s page', async (language, counted) => {
    renderPage(language, '/sales_rep/sets');
    const banner = await screen.findByTestId('upgrade-notice-banner');
    expect(banner).toHaveTextContent(counted);
    expect(banner).toHaveTextContent(builtInLocales[language].setupAccess.upgradeNotices.banner.renamed);
    expect(banner).toHaveTextContent(builtInLocales[language].setupAccess.upgradeNotices.banner.open);
  });

  it('on a page that has not moved, English beside its English', async () => {
    render(inLanguage('ja', <MemoryRouter><UpgradeNoticeBanner type="permission_extension" name="set_a" enabled /></MemoryRouter>));
    const line = 'The app’s upgrade touched this set’s adjustment: 3 notices. Open upgrade notices';
    await waitFor(() => expect(screen.getByTestId('upgrade-notice-banner')).toHaveTextContent(line));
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

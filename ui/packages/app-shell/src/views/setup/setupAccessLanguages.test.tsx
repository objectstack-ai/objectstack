// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44832 — Setup is not Studio: its pages speak every console
 * language, not Chinese and English only.
 *
 *  1. NO PAGE HAS TWO LANGUAGES. A file under `views/setup/` that picks one of
 *     two (`isZhLocale`, `useMetadataLocale`, a Studio string table) turns this
 *     red. Every page has moved: no exception is left, and none is added.
 *  2. THE PAGES (positions, upgrade notices, the access overview, the permission
 *     sets list and one set's page), drawn for real in Japanese, Arabic and
 *     Russian: a skeleton while the words load, then no English and no raw key,
 *     counts in the form the language needs.
 *  3. WHERE NO FRAME STANDS (Studio) the same tabs and dialogs keep to two
 *     languages, also after the words of a third are loaded.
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
const client = vi.hoisted(() => ({ list: null as unknown, history: null as unknown, diff: null as unknown }));
/** The doors of the access overview; with no adapter every other page stands as it did. */
const server = vi.hoisted(() => {
  const held = { adapter: null as unknown, impact: null as unknown, adjustment: null as unknown, signIn: false, posture: undefined as string | undefined };
  return { ...held, getAuthConfig: async (): Promise<unknown> => ({ features: { tenancyPosture: server.posture } }) };
});
/** What the datasource service and the package list answer, by path; the pages of the access directory ask neither. */
const DATASOURCES = vi.hoisted(() => {
  const row = (name: string, more: object) => ({ name, driver: 'drv', origin: 'runtime', active: true, ...more });
  return {
    '/api/v1/datasources': { datasources: [
      row('ds_a', { label: 'D1', schemaMode: 'external', status: 'ok' }),
      row('ds_b', { schemaMode: 'managed', status: 'unvalidated' }),
      row('ds_c', { schemaMode: 'external', status: 'error', statusReason: 'R1' }),
      row('ds_d', { schemaMode: 'external', status: 'blocked' }),
    ] },
    '/api/v1/datasources/drivers': { drivers: [{ id: 'drv', label: 'V1', federationOnly: true, configSchema: { properties: { k1: { type: 'string', title: 'K1', format: 'password' } } } }] },
    '/api/v1/datasources/ds_a': { datasource: { name: 'ds_a', label: 'D1', driver: 'drv', schemaMode: 'external', config: {}, hasSecret: true } },
    '/api/v1/datasources/ds_a/remote-tables': { tables: [{ name: 't1', columnCount: 3, organizationColumn: 'o_id' }, { name: 't2', columnCount: 1 }] },
    '/api/v1/packages': { packages: [] },
  } as Record<string, unknown>;
});
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => server.adapter,
  useMetadata: () => ({ objects: [] }),
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => (server.adapter ? { systemPermissions: ['studio.access'], can: () => true, hasCapabilities: () => true } : actual.usePermissions()) };
});
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null, isAuthEnabled: server.signIn, getAuthConfig: server.getAuthConfig }),
  createAuthenticatedFetch: () => async (url: string) => ({
    ok: true,
    status: 200,
    text: async () => {
      const table = /\/external\/tables\/(\w+)\/import$/.exec(url)?.[1];
      return JSON.stringify({ success: true, data: table ? { object: { name: `ds_a_${table}` } } : DATASOURCES[url] });
    },
    json: async () => DATASOURCES[url] ? { success: true, data: DATASOURCES[url] } : (url.endsWith('/access-impact')
      ? server.impact
      : url.includes('/adjustment')
        ? { success: true, data: server.adjustment }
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
import { RecordRulesTab } from './permission-sets/PermissionSetEditorTabs.js';
import { deleteReach } from './permission-sets/permissionSetDeleteCopy.js';
import { usePermissionSetsCopy } from './permission-sets/permissionSetsCopy.js';
import { SetupPositionsPage } from './positions/SetupPositionsPage.js';
import { SetupAccessFrame } from './positions/setupAccessWords.js';
import { AccessImpactPanel } from './accessOverview/AccessImpactPanel.js';
import { AccessOverviewPage } from './accessOverview/AccessOverviewPage.js';
import { useAccessOverviewCopy } from './accessOverview/accessOverviewCopy.js';
import { UpgradeNoticesPage } from './upgradeNotices/UpgradeNoticesPage.js';
import { UpgradeNoticeBanner } from './upgradeNotices/UpgradeNoticeBanner.js';
import { sentenceGap, usePositionsCopy, type PositionsCopyKey } from './positions/positionsCopy.js';
import { useMembersCopy } from './positions/members/membersCopy.js';
import { DatasourceResourcePage } from '../metadata-admin/datasource/DatasourceResourcePage.js';
import { OrganizationScopeChoice, useOrganizationScope } from '../metadata-admin/external/OrganizationScopeChoice.js';

const PACKS = { ja: jaPack, ar: arPack, ru: ruPack };
for (const [code, pack] of Object.entries(PACKS)) registerBuiltInLocale(code, pack);

client.list = async (type: string) => (type === 'position' ? POSITIONS : SETS);
afterEach(cleanup);

// ─── 1. No page has two languages ───────────────────────────────────────────

const HERE = dirname(fileURLToPath(import.meta.url));

/** The one module that may choose between the two languages: for the surfaces that have two. */
const READER = 'positions/setupAccessWords.tsx';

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

  it('no page picks one of two languages', () => {
    expect(read.length).toBeGreaterThan(50);
    expect(read.filter(([, text]) => text.includes(NO_SPACE)).map(([path]) => path)).toEqual(['positions/positionsCopy.ts']);
    const twoLanguages = read.filter(([, text]) => TWO_LANGUAGES.test(text.replace(NO_SPACE, ''))).map(([path]) => path);
    expect(twoLanguages).toEqual([READER]);
    // Its own test of the language is caught as the helper is.
    for (const own of ["/^zh/.test(locale) ? A : B", "locale.startsWith('zh') ? A : B", "language === 'zh-CN' ? A : B", '/^(?:zh|ja)/i']) {
      expect(TWO_LANGUAGES.test(own), own).toBe(true);
    }
  });

  it('the pages that moved ask the reader, never the two-language view beside it', () => {
    const callers = read.filter(([, text]) => /\b(?:positionsCopy|membersCopy|upgradeNoticesCopy|accessOverviewCopy|accessOverviewFormatter|permissionSetsCopy|twoLanguageTable|twoLanguageSay)\(/.test(text));
    expect(callers.map(([path]) => path).sort()).toEqual([
      'accessOverview/accessOverviewCopy.ts',
      'permission-sets/permissionSetsCopy.ts',
      'positions/members/membersCopy.ts',
      'positions/positionsCopy.ts',
      READER,
      'upgradeNotices/upgradeNoticesCopy.ts',
    ]);
  });

  // The Datasources page of Setup lives with the metadata admin, outside `sources()`.
  it('the Datasources page takes no word from the table of Studio', () => {
    const page = sources(join(HERE, '../metadata-admin/datasource'));
    expect(page).toContain('../metadata-admin/datasource/DatasourceResourcePage.tsx');
    for (const path of page) {
      const text = maskComments(readFileSync(join(HERE, path), 'utf8'));
      // Its locale, for the prompt of an empty choice, is all it may ask of the designer.
      const asked = [...text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'[^']*\/i18n(?:\.js)?'/g)].map(([, names]) => names.trim());
      expect(asked.filter((names) => names !== 'useMetadataLocale'), path).toEqual([]);
      expect(text, path).not.toMatch(/['"`]engine\.|\b(?:isZhLocale|studioString|twoLanguageTable|twoLanguageSay)\(/);
    }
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
  const cells = ['allowRead', 'allowDeleteOwn', 'allowTransfer', 'allowRestoreOwnDeleted', 'manageRecycleBin', 'viewAllRecords', 'modifyAllRecords', 'viewAllFields'];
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
    // A native list is searched by its first letter, so no mark stands before the name.
    expect(within(screen.getByTestId('access-overview-by-position')).getByText(/P1/).textContent).toBe(`${language === 'ar' ? 'P1\u200E\u200F' : 'P1'} · ${people}`);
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
    await user.click(screen.getAllByTestId('owd-see-choice')[0]!);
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

  it('outside the frame, one of two languages: English on a Japanese console', async () => {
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

function Choice({ name }: { name: string }) {
  const { c } = useAccessOverviewCopy();
  return <ul><li>{c('positionOption', { position: name, count: 5 })}</li></ul>;
}

describe('a choice of a native list', () => {
  // The marks: \u2068…\u2069 isolate, \u200E left to right, \u200F right to left.
  it.each([
    ['Sales Inc.', 'Sales Inc.\u200E\u200F'],
    ['مبيعات', 'مبيعات\u200F'],
    ['\u2068Sales\u2069 (\u2068App\u2069)', 'Sales (\u2068App\u2069)\u200E\u200F'],
    ['24 Hour Support', '\u206824 Hour Support\u2069'],
  ])('%j begins with its first letter on an Arabic page, if it has one there', async (name, drawn) => {
    render(inLanguage('ar', <SetupAccessFrame><Choice name={name} /></SetupAccessFrame>));
    expect(await said()).toEqual([`${drawn} · 5 أشخاص`]);
  });
});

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

/** Two adjusted cells, a field restriction, both kinds of record rule; every name shorter than a word. */
const APP_SET = (() => {
  const grant = { allowRead: true, allowEdit: true, allowExport: true, readScope: 'own' };
  const rest = {
    fields: { 'o1.f1': { readable: true, editable: false } },
    systemPermissions: ['c1'],
    tabPermissions: { a1: 'visible' },
  };
  return {
    name: 'set_d', label: 'S4', _packageId: 'com.example.crm', objects: { o1: grant }, ...rest,
    rowLevelSecurity: [
      { name: 'r1', object: 'o1', operation: 'select', using: 'f1 == current_user.id' },
      { name: 'r2', object: 'o1', operation: 'update', using: '1 > 2', check: '1 > 2' },
    ],
    _usedByPositions: ['sales_rep', 'own_one'], _holderCount: 3, _directHolderCount: 1,
    _adjustment: {
      status: 'adjusted', adjusted: true, packageId: 'com.example.crm.custom',
      composed: { objects: { o1: { ...grant, allowExport: false }, o2: { allowRead: true } }, ...rest },
      cells: [
        { kind: 'object', target: 'o1', cell: 'allowExport', source: 'adjusted', value: false, appValue: true },
        { kind: 'object', target: 'o2', cell: 'allowRead', source: 'added', value: true },
      ],
    },
  };
})();
const OWN_SET = { ...APP_SET, name: 'set_e', label: 'S5', _packageId: 'com.example.crm.custom', _adjustment: undefined };

describe('one permission set in a language that is neither Chinese nor English', () => {
  /** A Latin word is English here: every name but the app's is shorter than one. */
  const latin = (root: HTMLElement) =>
    texts(root).flatMap((text) => text.match(/[A-Za-z]{3,}/g) ?? []).filter((word) => !['CRM', 'Close', 'sys'].includes(word));
  const served = client.list;
  afterEach(() => {
    client.list = served;
    server.adapter = null;
    server.impact = null;
    server.adjustment = null;
  });
  const open = async (language: 'ja' | 'ar' | 'ru', path: string) => {
    cleanup();
    client.list = async (type: string) => (type === 'permission' ? [APP_SET, OWN_SET] : type === 'position' ? POSITIONS : []);
    const view = render(
      <MemoryRouter initialEntries={[`/setup/permission${path}`]}>
        {inLanguage(language, <Routes><Route path="/setup/permission/*" element={<SetupPermissionSetsPage />} /></Routes>, await servedIn(language))}
      </MemoryRouter>,
    );
    await screen.findByTestId('permission-set-page');
    return view.container;
  };

  it.each([
    ['ja', '役職 2 件', '3 人'],
    ['ar', 'منصبان (2)', '3 أشخاص'],
    ['ru', '2 должности', '3 человека'],
  ] as const)('%s: an app\'s set, its adjustment, comparison, save and restore dialogs', async (language, positions, people) => {
    const words = builtInLocales[language].setupAccess.permissionSets;
    const user = userEvent.setup();
    const container = await open(language, '/set_d/objects');
    expect(screen.getByTestId('permission-set-page-intro')).toHaveTextContent(positions);
    expect(screen.getByTestId('permission-set-page-intro')).toHaveTextContent(people);
    expect(screen.getAllByTestId('permission-set-row-mark')).toHaveLength(2);
    expect(latin(container)).toEqual([]);

    await user.click(screen.getByTestId('permission-set-compare-open'));
    expect(screen.getAllByTestId('permission-set-compare-row')).toHaveLength(2);
    expect(latin(screen.getByTestId('permission-set-compare'))).toEqual([]);
    await user.click(screen.getAllByText(words.adj.close)[0]!);

    server.impact = IMPACT;
    await user.click(screen.getByTestId('permission-set-restore-all-open'));
    const restore = await screen.findByTestId('permission-set-restore-all');
    if (language !== 'ja') expect(restore.textContent).not.toContain('「');
    expect(latin(restore)).toEqual([]);
    await user.click(within(restore).getByText(words.new.cancel));

    server.adjustment = {
      outcome: 'saved', dryRun: true, cells: [],
      widened: [
        { kind: 'object', target: 'o1', cell: 'allowDelete', from: false, to: true },
        { kind: 'field', target: 'o1.f1', cell: 'readable', to: true },
        { kind: 'field', target: 'o1.f1', cell: 'editable', from: false },
      ],
      holders: { anchors: ['everyone'], guestDoorRequested: false, externalMembers: { held: true, positions: [{ position: 'sales_rep', people: 2 }] }, delegatedAdmins: { assignable: true, scopes: [] } },
    };
    await user.click(screen.getByTestId('permission-set-adjust'));
    await user.click(screen.getAllByTestId('permission-set-flag-allowDelete')[0]!);
    await user.click(screen.getAllByTestId('permission-set-flag-allowRead')[1]!);
    expect(latin(container)).toEqual([]);
    await user.click(screen.getByTestId('permission-set-save'));
    const save = await screen.findByTestId('permission-set-adjust-save');
    expect(save).toHaveTextContent(positions);
    for (const part of ['widened', 'changes', 'records-read', 'lifts', 'external', 'everyone', 'delegated', 'split']) {
      expect(within(save).getByTestId(`permission-set-adjust-${part}`)).toBeInTheDocument();
    }
    expect(latin(save)).toEqual([]);
  });

  it.each(['ja', 'ar', 'ru'] as const)('%s: its other tabs, and the change log', async (language) => {
    const words = builtInLocales[language].setupAccess.permissionSets;
    client.history = async () => ({
      events: [
        { seq: 1, op: 'update', version: 1, ts: '2026-12-20T11:12:00', message: 'M1' },
        { seq: 2, op: 'update', version: 2, ts: '2026-12-20T11:13:00' },
        { seq: 3, op: 'delete', version: 3, ts: '2026-12-20T11:14:00' },
      ],
    });
    client.diff = async (_t: string, _n: string, _f: unknown, to: number) =>
      to === 1
        ? { added: [{ path: 'objects', value: { o1: { allowExport: false } } }], removed: [], changed: [] }
        : { added: [], removed: [], changed: [{ path: 'objects', from: { o1: { allowExport: false } }, to: { o1: { allowExport: false }, o2: { allowRead: true } } }] };
    const pages: Array<[string, string]> = [
      ['system', words.sys.hint],
      ['rules', words.rules.hint],
      ['apps', words.apps.hint],
      ['history', words.adj.history.someone],
    ];
    for (const [tab, said] of pages) {
      const container = await open(language, `/set_d/${tab}`);
      await waitFor(() => expect(container).toHaveTextContent(said));
      expect(latin(container).filter((word) => !(tab === 'rules' && ['current', 'user'].includes(word))), tab).toEqual([]);
    }
    expect(screen.getAllByTestId('permission-set-log-entry')).toHaveLength(3);
  });

  it.each(['ja', 'ar', 'ru'] as const)('%s: an own set\'s rules, its save bar and its personal exceptions, with their dialogs', async (language) => {
    const words = builtInLocales[language].setupAccess.permissionSets;
    const user = userEvent.setup();
    await open(language, '/set_e/rules');
    await user.click(screen.getAllByText(words.rules.change)[0]!);
    expect(latin(await screen.findByTestId('permission-set-rule-dialog'))).toEqual([]);
    await user.click(screen.getByText(words.new.cancel));
    await user.click(screen.getAllByText(words.rules.remove)[0]!);
    const remove = await screen.findByTestId('permission-set-rule-remove');
    expect(latin(remove)).toEqual([]);
    await user.click(within(remove).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(screen.getByTestId('permission-set-save-bar')).toHaveTextContent(language === 'ja' ? '3 人' : '3'));
    expect(latin(screen.getByTestId('permission-set-save-bar'))).toEqual([]);

    const row = { permission_set: 'set_e', organization_id: 'org_1', granted_by: 'u2', created_at: '2026-10-01T02:00:00.000Z' };
    server.adapter = {
      find: async (object: string) => ({
        data: object === 'sys_user_permission_set'
          ? [
              { ...row, id: 'g1', user_id: 'u1', reason: 'R1' },
              { ...row, id: 'g2', user_id: 'u2', reason: 'R2', valid_until: '2999-12-20T16:00:00.000Z' },
              { ...row, id: 'g3', user_id: 'u3', granted_by: null },
            ]
          : object === 'sys_user' ? ['1', '2', '3', '4'].map((n) => ({ id: `u${n}`, name: `N${n}` })) : [],
      }),
    };
    const container = await open(language, '/set_e/usage');
    await waitFor(() => expect(screen.getAllByTestId('permission-set-exception')).toHaveLength(3));
    expect(container).toHaveTextContent(words.usage.people);
    expect(latin(container)).toEqual([]);
    for (const [button, dialog] of [['permission-set-exceptions-add', 'permission-set-exceptions-add-dialog'], ['permission-set-exception-fix', 'permission-set-exceptions-fix-dialog'], ['permission-set-exception-end', 'permission-set-exceptions-end-dialog']] as const) {
      await user.click(screen.getAllByTestId(button)[0]!);
      const drawn = await screen.findByTestId(dialog);
      expect(latin(drawn), dialog).toEqual([]);
      await user.click(within(drawn).getByText(words.ex.cancel));
    }
  });
});

describe('the Datasources page in a language that is neither Chinese nor English', () => {
  afterEach(() => { server.posture = undefined; });
  const served = client.list;
  afterEach(() => { client.list = served; });
  /** Latin words but the names the server gave, the product's own name and the drawn example of a name. */
  const latin = (root: HTMLElement) =>
    texts(root)
      .flatMap((text) => text.replace(/ObjectStack|my_database|\bds_\w+|\bdrv\b|\bo_id\b/g, '').match(/[A-Za-z]{3,}/g) ?? [])
      // The dialog's own close button is `@object-ui/components`'.
      .filter((word) => word !== 'Close');
  const bare = (text: string | null | undefined) => (text ?? '').replace(/[\u2066-\u2069]/g, '');

  it.each([
    ['ja', '3 列', '2 件のオブジェクトを作成', 'ds_a から 2 件のオブジェクトを同期しました。'],
    ['ar', 'الأعمدة: 3', 'إنشاء الكائنات (2)', 'عدد الكائنات التي تمت مزامنتها من ds_a: 2.'],
    ['ru', 'столбцов: 3', 'Создать объекты (2)', 'Синхронизировано объектов из ds_a: 2.'],
  ] as const)('%s: the list, a new and an edited connection, a sync and a delete, with no English', async (language, columns, create, synced) => {
    const words = builtInLocales[language].setupAccess.datasources;
    server.posture = 'isolated';
    client.list = async () => [{ name: 'ob_1', label: 'B1', datasource: 'ds_a' }, { name: 'ob_2', datasource: 'ds_a' }];
    const { container } = render(<MemoryRouter>{inLanguage(language, <DatasourceResourcePage />)}</MemoryRouter>);
    const row = (await screen.findByText('ds_a', { selector: 'code' })).closest<HTMLElement>('div.flex.items-center.gap-3')!;
    for (const word of [words.title, words.statusOk, words.statusUnvalidated, words.statusError, words.statusBlocked, words.originRuntime, words.noSyncManaged]) {
      expect(container).toHaveTextContent(word);
    }
    expect(latin(container)).toEqual([]);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: words.new }));
    let dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my_database'), '1x');
    for (const word of [words.nameInvalid, words.packageNone, words.packageCreateNew, words.schemaModeFederationOnly, words.schemaModeExternalHint]) {
      expect(dialog).toHaveTextContent(word);
    }
    expect(latin(dialog)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: words.cancel }));

    await user.click(within(row).getByTitle(words.edit));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByPlaceholderText(`•••••••• ${words.secretKeep}`)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: words.testConnection }));
    await waitFor(() => expect(dialog).toHaveTextContent(words.connectionOk));
    expect(latin(dialog)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: words.cancel }));

    await user.click(within(row).getByRole('button', { name: words.sync }));
    dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getAllByRole('checkbox')).toHaveLength(2));
    for (const box of within(dialog).getAllByRole('checkbox')) await user.click(box);
    expect(dialog).toHaveTextContent(columns);
    await user.click(within(dialog).getByRole('radio', { name: words.scope.byColumn }));
    expect(dialog).toHaveTextContent(words.scope.columnEveryTable);
    await user.click(within(dialog).getByRole('radio', { name: words.scope.shared }));
    expect(bare(within(dialog).getByRole('status').textContent)).toBe(words.scope.sharedOwnColumn.replace('{{tables}}', 't1 (o_id)'));
    expect(latin(dialog)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: create }));
    await waitFor(() => expect(bare(screen.getByTestId('datasource-sync-result').textContent)).toContain(synced));
    expect(dialog).toHaveTextContent(words.syncNextStepAccess);
    expect(latin(dialog)).toEqual([]);
    await user.click(within(dialog).getAllByRole('button', { name: words.close })[0]!);

    await user.click(within(row).getByTitle(words.delete));
    const confirm = await screen.findByTestId('datasource-delete-dialog');
    await waitFor(() => expect(within(confirm).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['B1 (ob_1)', 'ob_2']));
    expect(bare(confirm.textContent)).toContain(words.deleteBoundBody.replace('{{name}}', 'ds_a'));
    expect(latin(confirm).filter((word) => word !== 'ob_')).toEqual([]);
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

  it('the editor tabs Studio shares with Setup, in a Japanese console, stay in English', async () => {
    await loadSetupAccessCatalogue('ja');
    render(inLanguage('ja', <RecordRulesTab definition={APP_SET as never} onChange={() => {}} />));
    expect(screen.getByRole('button', { name: '+ Add rule' })).toBeInTheDocument();
    expect(screen.getByText('f1 equals Current user’s ID')).toBeInTheDocument();
    expect(screen.getByTestId('permission-set-rules').textContent).not.toMatch(/[\u3040-\u30ff]/);
  });

  it('the question whose rows an imported table holds, asked in Studio on a Japanese console, stays in English', async () => {
    server.posture = 'isolated';
    function Ask() {
      return <OrganizationScopeChoice state={useOrganizationScope()} tables={[]} />;
    }
    render(inLanguage('ja', <Ask />));
    await waitFor(() => expect(screen.getByTestId('organization-scope-choice')).toHaveTextContent('Whose data is this?'));
    server.posture = undefined;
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

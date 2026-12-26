// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#13460 — Setup → Datasources speaks the designer's locale.
 *
 * The page's own copy (heading, buttons, status chips, the editor and the sync
 * dialog) was English literals under every locale. It now reads the
 * `setupAccess.datasources` group of the lazy `setup-access` namespace, which
 * covers every console language (objectstack#44832); this file holds its English
 * and Chinese, `views/setup/setupAccessLanguages.test.tsx` the others.
 *
 * Expectations are read from that catalogue rather than retyped, and a guard
 * proves each zh row is a real zh row, so no case can pass on a missing key or
 * an English copy. The driver config schema's enum option values are not this
 * card's (objectui#13353) and are not asserted here.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

const state = vi.hoisted(() => ({
  fetch: (async () => undefined) as unknown as (url: string) => Promise<unknown>,
  // STABLE identity, like the real memoized client.
  metadataClient: {},
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => (url: string) => state.fetch(url),
}));
vi.mock('../useMetadata.js', () => ({
  useMetadataClient: () => state.metadataClient,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// Loaded lazily by the source under test: paid here, at collection, so no
// case's own timeout measures the load (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { twoLanguageSay, type SetupAccessKey, type WordValues } from '../../setup/positions/setupAccessWords.js';
import { DatasourceResourcePage } from './DatasourceResourcePage';

// The designer rows this suite reads in zh live in `@object-ui/i18n`'s `studio`
// namespace, whose `zh` catalogue is fetched on demand (objectstack#25922).
// Resident before any case, so the zh rows below read synchronously.
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

/** The page's own word, read from the catalogue the page draws (objectstack#44832). */
const word = (key: SetupAccessKey<'datasources'>, locale: string, values?: WordValues) =>
  twoLanguageSay('datasources', locale)(key, values);
await loadStudioCatalogue('zh');

afterEach(cleanup);

const DRIVER = { id: 'sqlite', label: 'SQLite', configSchema: { properties: {} } };

function serve(datasources: unknown[]) {
  const ok = (data: unknown) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ success: true, data }),
  });
  state.fetch = async (url: string) =>
    url.endsWith('/api/v1/datasources/drivers') ? ok({ drivers: [DRIVER] }) : ok({ datasources });
}

function renderAt(language: string) {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <DatasourceResourcePage />
    </I18nProvider>,
  );
}

const ZH = 'zh-CN';
const EN = 'en-US';

describe('Setup → Datasources reads its own words (objectui#13460)', () => {
  it('guard: the zh rows the cases read are real zh rows', () => {
    for (const key of [
      'title',
      'new',
      'empty',
      'statusOk',
      'schemaModeExternal',
      'create',
    ] as const) {
      const zh = word(key, ZH);
      expect(zh, key).not.toBe(key);
      expect(zh, key).not.toBe(word(key, EN));
      expect(zh, key).toMatch(/\p{Script=Han}/u);
    }
  });

  it('zh: the heading, the empty state with its action slot, and the toolbar', async () => {
    serve([]);
    renderAt('zh');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(word('title', ZH)));
    // The empty sentence places the bold action where the zh row put it.
    const [before, after] = word('empty', ZH).split('{action}');
    const action = await screen.findByText(word('new', ZH), { selector: 'span' });
    expect(action.parentElement!.textContent).toBe(`${before}${word('new', ZH)}${after}`);
    expect(screen.getByRole('button', { name: word('refresh', ZH) })).toBeTruthy();
  });

  it('zh: a row draws its status chip and its actions in Chinese', async () => {
    serve([{ name: 'warehouse', driver: 'sqlite', status: 'ok', schemaMode: 'external' }]);
    renderAt('zh');
    expect(await screen.findByText(word('statusOk', ZH))).toBeTruthy();
    expect(screen.getByRole('button', { name: word('test', ZH) })).toBeTruthy();
    expect(screen.getByRole('button', { name: word('sync', ZH) })).toBeTruthy();
    expect(screen.getByTitle(word('edit', ZH))).toBeTruthy();
    expect(screen.getByTitle(word('delete', ZH))).toBeTruthy();
  });

  it.each([['zh', ZH], ['en', EN]])('%s: a row says where the datasource is defined in words, and names the built-in one', async (language, tag) => {
    serve([
      { name: 'default', driver: 'sqlite', origin: 'code' },
      { name: 'warehouse', label: 'Warehouse', driver: 'postgres', origin: 'runtime' },
    ]);
    renderAt(language);
    expect(await screen.findByText(word('defaultLabel', tag))).toBeTruthy();
    expect(screen.getByText(`· ${word('originCode', tag)}`)).toBeTruthy();
    expect(screen.getByText('Warehouse')).toBeTruthy();
    expect(screen.getByText(`· ${word('originRuntime', tag)}`)).toBeTruthy();
  });

  it("a host's own label for the built-in datasource wins", async () => {
    serve([{ name: 'default', label: 'Main ledger', driver: 'postgres', origin: 'code' }]);
    renderAt('zh');
    expect(await screen.findByText('Main ledger')).toBeTruthy();
    expect(screen.queryByText(word('defaultLabel', ZH))).toBeNull();
  });

  it('zh: the create dialog labels its fields and buttons in Chinese', async () => {
    serve([]);
    renderAt('zh');
    fireEvent.click(await screen.findByRole('button', { name: word('new', ZH) }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(word('newDescription', ZH))).toBeTruthy();
    expect(within(dialog).getByText(`${word('name', ZH)} *`)).toBeTruthy();
    expect(within(dialog).getByText(word('schemaMode', ZH))).toBeTruthy();
    // A new datasource starts on External (objectstack#30327).
    expect(within(dialog).getByText(word('schemaModeExternal', ZH))).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: word('create', ZH) })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: word('cancel', ZH) })).toBeTruthy();
  });

  it('control: en renders the English the page always drew', async () => {
    serve([]);
    renderAt('en');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Datasources');
    const action = await screen.findByText('New datasource', { selector: 'span' });
    expect(action.parentElement!.textContent).toBe('No datasources yet. Click New datasource to connect one.');
  });
});

describe('Setup → Datasources draws the console page header (objectstack#39047)', () => {
  // objectstack#41436 (ADR-0167 D1 / D3): a column page. The header is its
  // 48px bar, naming the page and holding refresh and New; the title, the one
  // `h1`, and its description sit first in the column.
  it('the bar holds the name, refresh and New; the title and its description lead the column', async () => {
    serve([]);
    renderAt('zh');
    const header = await screen.findByTestId('page-header');
    expect(within(header).getByTestId('page-header-name')).toHaveTextContent(word('title', ZH));
    expect(within(header).queryByRole('heading')).toBeNull();
    expect(within(header).getByTestId('page-header-refresh')).toHaveAttribute('aria-label', word('refresh', ZH));
    expect(within(within(header).getByTestId('page-header-actions')).getByRole('button', { name: word('new', ZH) })).toBeTruthy();
    const title = screen.getByRole('heading', { level: 1 });
    expect(title).toHaveTextContent(word('title', ZH));
    const block = title.closest('[data-page-title-block]') as HTMLElement;
    expect(within(block).getByText(word('subtitle', ZH))).toBeTruthy();
  });
});

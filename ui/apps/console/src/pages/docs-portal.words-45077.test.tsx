/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45077 — an app's documentation page speaks the session language,
 * and a failed list read is never reported as missing documentation.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const { ADAPTER, lists } = vi.hoisted(() => {
  /** Set by a test: what the doc list read fails with. */
  const lists: { failure: unknown } = { failure: null };
  const book = (name: string, label: string, include: string) => ({
    name,
    label,
    _packageId: 'com.example.crm',
    groups: [{ key: 'all', label: 'all', include }],
  });
  const doc = (name: string) => ({ name, label: name, _packageId: 'com.example.crm' });
  const ADAPTER = {
    getClient: () => ({
      meta: {
        getItems: async (type: string) => {
          if (type === 'book') return [book('crm_sales', 'Sales', 'sales_*'), book('crm_admin', 'Admin', 'admin_*')];
          if (lists.failure) throw lists.failure;
          return [doc('sales_a'), doc('sales_b'), doc('admin_a')];
        },
        getItem: async () => {
          throw Object.assign(new Error('gone'), { httpStatus: 404 });
        },
      },
    }),
  };
  return { ADAPTER, lists };
});

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
}));

// Imported AFTER the mock so the pages pick up the mocked module.
import DocsLayout from './DocsLayout';
import DocsSlug from './DocsSlug';
import AppDocsIndex from './AppDocsIndex';

function open(entry: string, language: string) {
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/docs" element={<DocsLayout />}>
            <Route path=":slug" element={<DocsSlug />} />
          </Route>
          <Route path="/apps/:appName/docs" element={<DocsLayout />}>
            <Route index element={<AppDocsIndex />} />
            <Route path=":slug" element={<DocsSlug />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

const cardText = async (label: string) => (await screen.findByText(label)).closest('a')?.textContent;

afterEach(() => {
  cleanup();
  lists.failure = null;
});

describe('objectstack#45077 — the documentation page of an app is in the session language', () => {
  it.each([
    ['zh-Hans', '2 篇', '1 篇'],
    ['en', '2 articles', '1 article'],
    ['ru', '2 статьи', '1 статья'],
  ])('%s counts the documents of each book in its own plural form', async (language, two, one) => {
    open('/apps/com.example.crm/docs', language);
    expect(await cardText('Sales')).toBe(`Sales${two}`);
    expect(await cardText('Admin')).toBe(`Admin${one}`);
  });

  it.each([
    ['zh-Hans', '此应用还没有文档。', '全部文档'],
    ['en', 'This app does not ship any documentation yet.', 'All documentation'],
  ])('%s: an app with no documentation', async (language, sentence, link) => {
    open('/apps/com.example.none/docs', language);
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: link })).toHaveAttribute('href', '/docs');
  });
});

describe('objectstack#45077 — a failed list read says that the documentation could not be loaded', () => {
  it.each(['/docs/manual', '/apps/com.example.crm/docs/manual', '/apps/com.example.crm/docs'])(
    '%s, in Chinese: the failure and its own message, and nothing said to be missing',
    async (address) => {
      lists.failure = new Error('LISTS AS SERVED');
      open(address, 'zh-Hans');
      const heading = await screen.findByRole('heading', { name: '文档加载失败' });
      expect(heading.parentElement).toHaveTextContent(/^文档加载失败LISTS AS SERVED$/);
      expect(screen.queryByText('未找到文档')).toBeNull();
      expect(screen.queryByText('此应用还没有文档。')).toBeNull();
    },
  );

  it('control: with the lists read, a name nothing carries is still reported as not installed', async () => {
    open('/docs/manual', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: '未找到文档' })).toBeInTheDocument();
  });
});

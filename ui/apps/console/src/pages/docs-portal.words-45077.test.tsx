/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45077 — an app's documentation page speaks the session language,
 * and a failed list read is never reported as missing documentation.
 * objectstack#45429 — nor is a failed read of the books alone, or of one name.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const { ADAPTER, lists } = vi.hoisted(() => {
  /**
   * Set by a test: what the doc list read, the book list read, and the by-name
   * read of a doc or a book fail with (by name, a 404 unless set).
   */
  const lists: { failure: unknown; books: unknown; doc: unknown; book: unknown } =
    { failure: null, books: null, doc: null, book: null };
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
          if (type === 'book' && lists.books) throw lists.books;
          if (type === 'book') return [book('crm_sales', 'Sales', 'sales_*'), book('crm_admin', 'Admin', 'admin_*')];
          if (lists.failure) throw lists.failure;
          return [doc('sales_a'), doc('sales_b'), doc('admin_a')];
        },
        getItem: async (type: 'doc' | 'book') => {
          throw lists[type] ?? Object.assign(new Error('gone'), { httpStatus: 404 });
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

/** Where the reader's route was reached. */
function Reader() {
  return <div data-testid="reader">{useLocation().pathname}</div>;
}

function open(entry: string, language: string) {
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/docs" element={<DocsLayout />}>
            <Route path=":slug" element={<DocsSlug />} />
            <Route path=":slug/:name" element={<Reader />} />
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
  Object.assign(lists, { failure: null, books: null, doc: null, book: null });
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

describe('objectstack#45429 — a failed read of the books, or of the one name, is not called missing', () => {
  const failed = (httpStatus: number | undefined, message: string) => Object.assign(new Error(message), { httpStatus });
  const loadFailure = async (message: string) => {
    const heading = await screen.findByRole('heading', { name: '文档加载失败' });
    expect(heading.parentElement).toHaveTextContent(`文档加载失败${message}`);
    expect(screen.queryByText('未找到文档')).toBeNull();
    expect(screen.queryByText('此应用还没有文档。')).toBeNull();
  };

  it.each(['/docs/manual', '/docs/crm_sales', '/apps/com.example.crm/docs/manual', '/apps/com.example.none/docs'])(
    'the list of books answers 503: %s says that the documentation could not be loaded',
    async (address) => {
      lists.books = failed(503, 'BOOKS AS SERVED');
      open(address, 'zh-Hans');
      await loadFailure('BOOKS AS SERVED');
    },
  );

  it('the list of books answers 503: a document that was listed still opens in its package', async () => {
    lists.books = failed(503, 'BOOKS AS SERVED');
    open('/docs/sales_a', 'zh-Hans');
    await waitFor(() => expect(screen.getByTestId('reader')).toHaveTextContent('/docs/com.example.crm/sales_a'));
  });

  it.each([
    ['the document', 'doc', 503],
    ['the book', 'book', 503],
    ['the document, with no answer from the server at all', 'doc', undefined],
  ] as const)('the read of %s by name fails (%s, %s): a load failure', async (_what, type, status) => {
    lists[type] = failed(status, 'ITEM AS SERVED');
    open('/docs/manual', 'zh-Hans');
    await loadFailure('ITEM AS SERVED');
  });

  it.each([
    ['the server refuses the name while the list of books fails', failed(403, 'REFUSED AS SERVED'), failed(503, 'BOOKS AS SERVED'), '你没有权限查看此文档'],
    ['the server serves no book type (404), and nothing carries the name', null, failed(404, 'NO SUCH TYPE'), '未找到文档'],
  ])('control: %s', async (_case, doc, books, heading) => {
    Object.assign(lists, { doc, books });
    open('/docs/manual', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    expect(screen.queryByText('文档加载失败')).toBeNull();
  });
});

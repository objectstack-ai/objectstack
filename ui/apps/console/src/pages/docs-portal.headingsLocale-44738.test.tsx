/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44738 — what the docs portal's pages say instead of
 * a page (refused, not found, failed to load, empty) is in the session language.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';

const { ADAPTER, lists } = vi.hoisted(() => {
  const failure = (httpStatus: number, message?: string) => Object.assign(new Error(message), { httpStatus });
  /** Set by a test: what the book and doc list reads fail with. */
  const lists: { failure: unknown } = { failure: null };
  const ADAPTER = {
    getClient: () => ({
      meta: {
        getItems: async (type: string) => {
          if (lists.failure) throw lists.failure;
          return type === 'book' ? [{ name: 'crm_empty', label: '空手册', slug: 'empty', _packageId: 'com.example.crm', groups: [] }] : [];
        },
        getItem: async (_type: string, name: string) => {
          if (name === 'crm_secret') throw failure(403, 'REASON AS SERVED');
          if (name === 'crm_broken') throw failure(500, 'BROKEN AS SERVED');
          throw failure(404, 'gone');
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
import DocsIndex from './DocsIndex';
import DocsSlug from './DocsSlug';
import DocPage from './DocPage';
import BookPage from './BookPage';

function open(entry: string, language: string) {
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/docs" element={<DocsLayout />}>
            <Route index element={<DocsIndex />} />
            <Route path=":slug" element={<DocsSlug />} />
            <Route path=":slug/:name" element={<DocPage />} />
            <Route path="landing/:slug" element={<BookPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  lists.failure = null;
});

describe('objectstack#44738 — the docs portal states its refusals in the session language', () => {
  it('a refused page, in Chinese: the heading is translated, the reason is the server\'s own', async () => {
    open('/docs/manual/crm_secret', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: '你没有权限查看此文档' })).toBeInTheDocument();
    expect(screen.getByText('REASON AS SERVED')).toBeInTheDocument();
  });

  it('a refused book or page on its flat address, in Chinese', async () => {
    open('/docs/crm_secret', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: '你没有权限查看此文档' })).toBeInTheDocument();
  });

  it('a missing page, in Chinese: heading and sentence, the name still an element of its own', async () => {
    open('/docs/manual/crm_nowhere', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: '未找到文档' })).toBeInTheDocument();
    const name = screen.getByText('crm_nowhere');
    expect(name.tagName).toBe('CODE');
    expect(name.parentElement).toHaveTextContent(
      '没有安装名为 crm_nowhere 的文档。它可能属于尚未安装的包，也可能已在新版本中移除。',
    );
  });

  it('a page that failed to load, in Chinese', async () => {
    open('/docs/manual/crm_broken', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: '文档加载失败' })).toBeInTheDocument();
    expect(screen.getByText('BROKEN AS SERVED')).toBeInTheDocument();
  });

  it('the book landing, in Chinese: an empty book and an unknown one', async () => {
    open('/docs/empty', 'zh-Hans');
    expect(await screen.findByText('本手册还没有任何文档。')).toBeInTheDocument();
    cleanup();
    open('/docs/landing/nowhere', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: '未找到手册' })).toBeInTheDocument();
    expect(screen.getByText('nowhere').tagName).toBe('CODE');
    expect(screen.getByText('nowhere').parentElement).toHaveTextContent('没有安装名为 nowhere 的手册。');
  });

  it('an address that names no book and no document, in Chinese: heading and sentence', async () => {
    open('/docs/no_such_manual', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: '未找到文档' })).toBeInTheDocument();
    const name = screen.getByText('no_such_manual');
    expect(name.tagName).toBe('CODE');
    expect(name.parentElement).toHaveTextContent('没有安装名为 no_such_manual 的手册或文档。');
  });

  it('control: the same address in English reads as before', async () => {
    open('/docs/no_such_manual', 'en');
    expect(await screen.findByRole('heading', { name: 'Documentation not found' })).toBeInTheDocument();
    expect(screen.getByText('no_such_manual').parentElement).toHaveTextContent(
      'No book or document named no_such_manual is installed.',
    );
  });

  it('the index that failed to load without a message, in Chinese: the heading alone, no English under it', async () => {
    lists.failure = { httpStatus: 500 };
    open('/docs', 'zh-Hans');
    const heading = await screen.findByRole('heading', { name: '文档加载失败' });
    expect(heading.parentElement).toHaveTextContent(/^文档加载失败$/);
  });

  it('the index that failed to load with a message shows it as served', async () => {
    lists.failure = new Error('LISTS AS SERVED');
    open('/docs', 'zh-Hans');
    expect(await screen.findByRole('heading', { name: '文档加载失败' })).toBeInTheDocument();
    expect(screen.getByText('LISTS AS SERVED')).toBeInTheDocument();
  });

  it('control: an English reader sees the English words', async () => {
    open('/docs/manual/crm_nowhere', 'en');
    expect(await screen.findByRole('heading', { name: 'Documentation not found' })).toBeInTheDocument();
    expect(screen.getByText('crm_nowhere').parentElement).toHaveTextContent(
      'No document named crm_nowhere is installed. It may belong to a package that is not installed, or it was removed in a newer version.',
    );
  });

  it.each(Object.entries(builtInLocales))('%s names the document once in each sentence', (_locale, pack) => {
    const { docNotFoundDescription, bookNotFoundDescription, bookOrDocNotFoundDescription } = pack.help;
    for (const sentence of [docNotFoundDescription, bookNotFoundDescription, bookOrDocNotFoundDescription]) {
      expect(sentence.split('{{name}}')).toHaveLength(2);
    }
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#13221 — each per-type group heading in Pending changes printed the
 * raw metadata type with its count ("flow · 2", uppercased by CSS to
 * "FLOW · 2"): not a display name, and English in every locale.
 *
 * A heading now names its type by the same count-aware segment the summary
 * line reads (`preview.changes.typeCount.*`, objectui#13147); a type with no
 * count family keeps its raw name, as the summary does. These render the panel
 * against a REAL i18next instance and the shipped packs, so the heading's text
 * is what the pack says, not a stub's echo of a default.
 */

import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';

import { DraftChangesPanel } from '../DraftChangesPanel';
// The source under test reaches a dynamic `import('@objectstack/lint')`: pay its load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';

type Row = { type: string; name: string };

function stubFetch(rows: Row[]) {
  const drafts = rows.map((r) => ({ ...r, packageId: 'com.x', label: r.name }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const ok = (body: unknown) => ({ headers: new Headers(), ok: true, status: 200, json: async () => body });
      if (url.includes('/_drafts')) return ok({ drafts });
      if (url.includes('state=draft')) return ok({ name: 'x' });
      // Every published-list read: nothing is published, so every row is New.
      if (/\/meta\/\w+(\?|$)/.test(url)) return ok([]);
      return { headers: new Headers(), ok: false, status: 404, json: async () => ({}) };
    }) as unknown as typeof fetch,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function headingsFor(rows: Row[], lang: 'en' | 'zh' = 'en') {
  stubFetch(rows);
  const i18n = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider instance={i18n} persistLanguage={false}>
      {children}
    </I18nProvider>
  );
  render(<DraftChangesPanel open onOpenChange={() => {}} packageId="com.x" />, { wrapper });
  const list = await screen.findByTestId('draft-changes-list');
  await waitFor(() => expect(list.querySelectorAll('h4').length).toBeGreaterThan(0));
  return list;
}

const headingTexts = (list: HTMLElement) => [...list.querySelectorAll('h4')].map((h) => h.textContent);

describe('Pending changes group headings name their type in the user\'s locale (objectui#13221)', () => {
  it('two flow drafts head their group "2 flows"', async () => {
    const list = await headingsFor([
      { type: 'flow', name: 'f_a' },
      { type: 'flow', name: 'f_b' },
    ]);
    expect(headingTexts(list)).toEqual(['2 flows']);
  });

  it('zh: two flow drafts head their group with the zh name and the count', async () => {
    const list = await headingsFor(
      [
        { type: 'flow', name: 'f_a' },
        { type: 'flow', name: 'f_b' },
      ],
      'zh',
    );
    // The zh catalogue arrives asynchronously; the heading re-renders when it lands.
    await waitFor(() => expect(headingTexts(list)).toEqual(['流程 2']));
  });

  it('CONTROL: a type with no count family keeps its raw name, as the summary does', async () => {
    const list = await headingsFor([
      { type: 'st_unknown_kind', name: 'u_a' },
      { type: 'st_unknown_kind', name: 'u_b' },
    ]);
    expect(headingTexts(list)).toEqual(['2 st_unknown_kind']);
  });
});

/*
 * objectstack#29704 — customizing a base package's object writes an
 * `object_extension` (ADR-0146 D10), and its group read "1 object_extension":
 * the type's machine name, in every locale. It now has a count family in every
 * shipped pack, read off the real packs here.
 */
describe('an object extension group reads its translated name (objectstack#29704)', () => {
  it('zh: one object extension heads its group 「对象扩展 1」', async () => {
    const list = await headingsFor([{ type: 'object_extension', name: 'account_ext' }], 'zh');
    await waitFor(() => expect(headingTexts(list)).toEqual(['对象扩展 1']));
  });

  it('en: two object extensions head their group "2 object extensions"', async () => {
    const list = await headingsFor([
      { type: 'object_extension', name: 'account_ext' },
      { type: 'object_extension', name: 'contact_ext' },
    ]);
    expect(headingTexts(list)).toEqual(['2 object extensions']);
  });
});

/*
 * objectstack#29902 — hooks (an object's Hooks tab) and translations (the
 * "All metadata" form editor) are types Studio authors itself, yet a batch of
 * three hooks read "3 items · 3 hook" (zh 「hook 3」): no count family, so the
 * raw-name fallback. Both now read their pack's own word.
 */
describe('a hook or translation group reads its translated name (objectstack#29902)', () => {
  const hooks = [
    { type: 'hook', name: 'h_a' },
    { type: 'hook', name: 'h_b' },
    { type: 'hook', name: 'h_c' },
  ];

  it('en: three hooks head their group "3 hooks"', async () => {
    const list = await headingsFor(hooks);
    expect(headingTexts(list)).toEqual(['3 hooks']);
  });

  it('zh: three hooks head their group 「钩子 3」', async () => {
    const list = await headingsFor(hooks, 'zh');
    await waitFor(() => expect(headingTexts(list)).toEqual(['钩子 3']));
  });

  it('en: one translation heads its group "1 translation"', async () => {
    const list = await headingsFor([{ type: 'translation', name: 'zh-CN' }]);
    expect(headingTexts(list)).toEqual(['1 translation']);
  });

  it('zh: two translations head their group 「翻译 2」', async () => {
    const list = await headingsFor(
      [
        { type: 'translation', name: 'zh-CN' },
        { type: 'translation', name: 'ja-JP' },
      ],
      'zh',
    );
    await waitFor(() => expect(headingTexts(list)).toEqual(['翻译 2']));
  });
});

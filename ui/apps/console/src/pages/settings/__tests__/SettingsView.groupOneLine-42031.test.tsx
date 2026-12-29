/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A settings group header is separated from its first setting by ONE line
 * (objectstack#42031).
 *
 * ## What was broken
 *
 * Two rules drew a line at the same place: the `group` arm of
 * `SettingsField` rendered its own `Separator` under the title, and the
 * field list in `SettingsView` is `divide-y`, which draws a border above
 * every item but the first — including the row right under the header. Every
 * grouped Setup settings page (AI Building, AI agents) showed a doubled rule.
 *
 * ## What this pins
 *
 * jsdom computes no layout, so the lines are counted from the DOM that draws
 * them: the list's `divide-y` contributes one line between two adjacent
 * items, and every horizontal separator or `border-b` inside the header
 * contributes another. Between a header and its first setting the total is 1;
 * above a group that opens the page it is 0.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const getSettingsNamespace = vi.fn();

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return {
    ...actual,
    getSettingsNamespace: (...a: unknown[]) => getSettingsNamespace(...a),
    saveSettingsNamespace: vi.fn(),
    runSettingsAction: vi.fn(),
  };
});

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { SettingsView } from '../SettingsView';

/** A page that opens with a group, then a second group further down. */
const PAYLOAD = {
  manifest: {
    namespace: 'ai',
    label: 'AI',
    specifiers: [
      { type: 'group', id: 'models', label: 'Models group', description: 'Which models build.' },
      { type: 'text', key: 'model', label: 'Model row' },
      { type: 'group', id: 'limits', label: 'Limits group' },
      { type: 'text', key: 'limit', label: 'Limit row' },
    ],
  },
  values: {
    model: { value: '', source: 'default' },
    limit: { value: '', source: 'default' },
  },
};

async function renderPage() {
  getSettingsNamespace.mockResolvedValue(PAYLOAD);
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={['/settings/ai']}>
        <Routes>
          <Route path="/settings/:namespace" element={<SettingsView />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
  await screen.findByText('Model row');
}

/** The field-list item that holds the group heading `title`. */
function groupItem(title: string): HTMLElement {
  const heading = screen.getByRole('heading', { name: title });
  let el: HTMLElement = heading;
  while (el.parentElement && !el.parentElement.classList.contains('divide-y')) {
    el = el.parentElement;
  }
  expect(el.parentElement, `no divide-y field list holds "${title}"`).not.toBeNull();
  return el;
}

/** Lines the header item draws below its own title. */
function linesInside(item: HTMLElement): number {
  const separators = item.querySelectorAll('[data-orientation="horizontal"]').length;
  const borders = [item, ...Array.from(item.querySelectorAll<HTMLElement>('*'))].filter(
    (el) => el.classList.contains('border-b') || el.classList.contains('border-t'),
  ).length;
  return separators + borders;
}

/** Lines the list's `divide-y` draws above `item`: one unless it is first. */
function listLineAbove(item: HTMLElement): number {
  return item.previousElementSibling ? 1 : 0;
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('SettingsView — a group header and its first setting (objectstack#42031)', () => {
  it('draws exactly one line between a group header and the setting under it', async () => {
    await renderPage();
    for (const title of ['Models group', 'Limits group']) {
      const header = groupItem(title);
      const firstRow = header.nextElementSibling as HTMLElement;
      expect(firstRow).not.toBeNull();
      expect(linesInside(header) + listLineAbove(firstRow)).toBe(1);
    }
  });

  it('draws no line above a group that opens the page', async () => {
    await renderPage();
    const header = groupItem('Models group');
    expect(listLineAbove(header)).toBe(0);
  });
});

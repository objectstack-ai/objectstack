/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43991 — with two or more records chosen, the advanced filter's
 * record picker says how many in the reader's language, on its button and in
 * the accessible name of the button that clears the choice. It printed
 * "2 selected" in every language. The words are the list's own
 * `grid.selectedCount`, with the plural forms each language has.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { SchemaRendererContext } from '@object-ui/react';
import { FilterBuilder } from '../custom/filter-builder';

afterEach(cleanup);

const ACCOUNTS = Array.from({ length: 12 }, (_, i) => ({ id: `acc-${i + 1}`, name: `Account ${i + 1}` }));

const dataSource = {
  find: vi.fn(async (_object: string, params: Record<string, any>) => {
    const ids: string[] | undefined = params.$filter?.id?.$in;
    return { data: ids ? ACCOUNTS.filter((a) => ids.includes(a.id)) : ACCOUNTS };
  }),
  getObjectSchema: vi.fn(async () => ({ name: 'crm_account', nameField: 'name', fields: { name: { type: 'text' } } })),
};

function renderPicker(chosen: number, operator: string, language?: string) {
  const tree = {
    id: 'root',
    logic: 'and',
    conditions: [{ id: 'c1', field: 'account', operator, value: ACCOUNTS.slice(0, chosen).map((a) => a.id) }],
  };
  const builder = (
    <SchemaRendererContext.Provider value={{ dataSource } as any}>
      <FilterBuilder
        fields={[{ value: 'account', label: 'Account', type: 'lookup', referenceTo: 'crm_account' }] as any}
        value={tree as any}
        onChange={() => {}}
      />
    </SchemaRendererContext.Provider>
  );
  render(
    language === undefined ? (
      builder
    ) : (
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        {builder}
      </I18nProvider>
    ),
  );
}

const picker = () => screen.getByTestId('lookup-picker-account');
const clear = () => screen.getByTestId('lookup-clear-account');

/** The pack's own row for `count`, filled in: what the picker has to say. */
function countedRow(language: string, count: number): string {
  const grid = (builtInLocales as Record<string, any>)[language].grid as Record<string, string>;
  const row = grid[`selectedCount_${new Intl.PluralRules(language).select(count)}`];
  expect(row, `${language}: no plural row for ${count}`).toBeTruthy();
  return row.replace('{{count}}', String(count));
}

describe('the filter record picker counts the chosen records in the reader\'s language (objectstack#43991)', () => {
  it.each(Object.keys(builtInLocales))('%s: two chosen, on the button and on the clear button', async (language) => {
    renderPicker(2, 'in', language);
    const text = countedRow(language, 2);
    if (language !== 'en') expect(text).not.toContain('selected');
    await waitFor(() => expect(picker()).toHaveTextContent(text));
    expect(clear().getAttribute('aria-label')).toContain(text);
  });

  it('zh-Hans and de read as a person would write them', async () => {
    renderPicker(2, 'in', 'zh-Hans');
    await waitFor(() => expect(picker()).toHaveTextContent('已选 2 条'));
    cleanup();
    renderPicker(2, 'not_in', 'de');
    await waitFor(() => expect(picker()).toHaveTextContent('2 ausgewählt'));
  });

  it.each([3, 11])('ar: %i chosen reads the plural row of that number', async (count) => {
    renderPicker(count, 'in', 'ar');
    await waitFor(() => expect(picker()).toHaveTextContent(countedRow('ar', count)));
  });

  it('CONTROL: one chosen record is still shown by its name', async () => {
    renderPicker(1, 'in', 'zh-Hans');
    await waitFor(() => expect(picker()).toHaveTextContent('Account 1'));
    expect(picker()).not.toHaveTextContent('已选');
  });

  it('CONTROL: with no provider the count is English, as before', async () => {
    renderPicker(2, 'in');
    await waitFor(() => expect(picker()).toHaveTextContent('2 selected'));
  });
});

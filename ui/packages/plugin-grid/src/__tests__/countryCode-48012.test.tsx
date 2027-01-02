/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48012: a text field that holds a country code reads as the
 * country's name in its cells and in its group headers, in the reader's
 * language. A value that is no code is shown as stored.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectGrid } from '../ObjectGrid';

registerAllFields();
afterEach(cleanup);

const ROWS = [
  { id: '1', name: 'Paris office', country: 'FR' },
  { id: '2', name: 'Berlin office', country: 'DE' },
  { id: '3', name: 'Tallinn office', country: 'EE' },
  { id: '4', name: 'Old office', country: 'ZZ' },
];
const DEF = {
  name: 'site',
  fields: {
    name: { type: 'text', label: 'Name' },
    country: { type: 'text', label: 'Country', valueDomain: 'iso_3166_alpha2' },
  },
};

function grid(language: string, schema: Record<string, unknown>) {
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
    getObjectSchema: vi.fn(async () => DEF),
    queryGroupHeaders: vi.fn(async () => ['DE', 'EE', 'FR', 'ZZ'].map((country) => ({ country, count: 1 }))),
  };
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <ActionProvider>
        <ObjectGrid schema={{ type: 'object-grid', objectName: 'site', ...schema } as never} dataSource={dataSource as never} />
      </ActionProvider>
    </I18nProvider>,
  );
}
const cells = (c: HTMLElement) => Array.from(c.querySelectorAll('tbody td')).map((td) => td.textContent?.trim());

describe('a country code column', () => {
  it.each([
    ['named columns', { columns: ['name', 'country'] }],
    ['authored columns', { columns: [{ field: 'name' }, { field: 'country' }] }],
    ['no columns', {}],
  ])('reads as the name, %s', async (_what, schema) => {
    const { container } = grid('zh-Hans', schema);
    await waitFor(() => expect(cells(container)).toEqual(expect.arrayContaining(['法国', '德国', 'ZZ'])));
    expect(cells(container)).not.toContain('FR');
  });

  it('heads its groups by the name, ordered by it', async () => {
    grid('en', { columns: ['name', 'country'], grouping: { fields: [{ field: 'country' }] } });
    const heads = () => Array.from(document.querySelectorAll('.group-label')).map((el) => el.textContent);
    await waitFor(() => expect(heads()).toEqual(['Estonia', 'France', 'Germany', 'ZZ']));
  });
});

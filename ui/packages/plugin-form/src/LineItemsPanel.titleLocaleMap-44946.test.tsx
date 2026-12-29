/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `record:line_items` `title` takes an inline per-locale map (objectstack#44946).
 *
 * The spec types the key as `I18nLabel`, as it does `record:related_list.title`.
 * Handed to React raw, a map throws "Objects are not valid as a React child",
 * so the panel resolves it against the session language. A plain string is drawn
 * as written, and with no title the heading stays the localized default.
 *
 * Mounted through the real `SchemaRenderer` and the real registration, in the
 * spec's `{ type, properties }` form.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import './index';

registerAllFields();

afterEach(() => cleanup());

const TITLE = { en: 'Invoice lines', 'zh-CN': '发票明细' };

function mountIn(language: string, title: unknown) {
  const ds = {
    getObjectSchema: vi.fn().mockResolvedValue(null),
    find: vi.fn(async () => ({ data: [] })),
  };
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={ds as never}>
        <SchemaRenderer
          schema={{
            type: 'record:line_items',
            properties: {
              childObject: 'invoice_line',
              relationshipField: 'invoice',
              parentId: 'i1',
              columns: [{ name: 'amount', label: 'Amount', type: 'number' }],
              ...(title === undefined ? {} : { title }),
            },
          } as never}
        />
      </SchemaRendererProvider>
    </I18nProvider>,
  );
}

describe('record:line_items title resolves an inline locale map (objectstack#44946)', () => {
  it.each([
    ['zh', '发票明细', 'Invoice lines'],
    ['en', 'Invoice lines', '发票明细'],
  ])('%s: the heading paints its own entry of the map', async (language, own, other) => {
    const { container } = mountIn(language, TITLE);
    await waitFor(() => expect(screen.getByText(own)).toBeInTheDocument());
    expect(screen.queryByText(other)).toBeNull();
    expect(container.textContent ?? '').not.toContain('[object Object]');
  });

  it('a plain string is drawn as written, under zh', async () => {
    mountIn('zh', 'Order lines');
    await waitFor(() => expect(screen.getByText('Order lines')).toBeInTheDocument());
    expect(screen.queryByText('明细行')).toBeNull();
  });

  it.each([
    ['zh', '明细行'],
    ['en', 'Line Items'],
  ])('%s: with no title the heading is the localized default', async (language, fallback) => {
    mountIn(language, undefined);
    await waitFor(() => expect(screen.getByText(fallback)).toBeInTheDocument());
  });
});

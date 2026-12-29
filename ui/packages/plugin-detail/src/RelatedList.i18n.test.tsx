/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A related list's header count badge speaks the session locale.
 *
 * The badge draws a bare number, so its `aria-label` is what a screen reader
 * announces for it. It reads `detail.relatedRecordOne` at one record and
 * `detail.relatedRecords` otherwise — the same pair the tab list's summary
 * row lead reads — so a zh-CN console announces 「3 条记录」 and an English
 * one never says "1 records".
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { I18nProvider } from '@object-ui/i18n';
import { RelatedList } from './RelatedList';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

afterEach(() => cleanup());

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, name: `Contact ${i + 1}` }));

function renderListIn(language: string, n: number) {
  const find = vi.fn(async () => ({ data: rows(n), total: n }));
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <RelatedList
        title="Contacts"
        type="table"
        api="contact"
        objectName="contact"
        referenceField="account"
        parentId="ACC-1"
        columns={[{ accessorKey: 'name', header: 'Name' }]}
        dataSource={{ find } as any}
      />
    </I18nProvider>,
  );
}

/** The accessible name of the list header's count badge, once it draws `n`. */
async function headBadgeName(n: number): Promise<string | null> {
  let name: string | null = null;
  await waitFor(() => {
    const badges = Array.from(document.querySelectorAll('[data-related-list-head] [aria-label]'))
      .filter((el) => el.textContent === String(n));
    expect(badges).toHaveLength(1);
    name = badges[0].getAttribute('aria-label');
  });
  return name;
}

describe('related list count badge — accessible name is translated', () => {
  it('announces the zh bundle value under a zh-CN session', async () => {
    renderListIn('zh-CN', 3);
    expect(await headBadgeName(3)).toBe('3 条记录');
  });

  it('announces the singular under an en session at one record', async () => {
    renderListIn('en', 1);
    expect(await headBadgeName(1)).toBe('1 record');
  });

  it('announces the plural under an en session', async () => {
    renderListIn('en', 3);
    expect(await headBadgeName(3)).toBe('3 records');
  });

  it('announces the singular under a de session at one record', async () => {
    renderListIn('de', 1);
    expect(await headBadgeName(1)).toBe('1 Datensatz');
  });
});

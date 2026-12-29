/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The Gantt chart's loading line and failure line, in the reader's language
 * (objectstack#44828). Both were English for everyone.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import type { DataSource } from '@object-ui/types';
import { ObjectGantt } from './ObjectGantt';

vi.mock('./GanttView', () => ({ GanttView: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const JA = { defaultLanguage: 'ja', detectBrowserLanguage: false };
const SCHEMA = {
  type: 'object-gantt',
  gantt: { titleField: 'name', startDateField: 'start_date', endDateField: 'end_date' },
  data: { provider: 'object', object: 'tasks' },
} as unknown as React.ComponentProps<typeof ObjectGantt>['schema'];
const gantt = (find: () => Promise<unknown>) => (
  <ObjectGantt
    schema={SCHEMA}
    dataSource={{ find, getObjectSchema: async () => ({ fields: {} }) } as unknown as DataSource}
  />
);
const inJapanese = (node: React.ReactNode) => <I18nProvider config={JA}>{node}</I18nProvider>;

// Without a provider first: react-i18next keeps the last instance it was given.
describe('the Gantt chart before and instead of its rows', () => {
  it('says it is loading in English without a provider, then in the page language', async () => {
    const pending = gantt(() => new Promise(() => {}));
    const { unmount } = render(pending);
    expect(await screen.findByText('Loading Gantt chart…')).toBeTruthy();
    unmount();
    render(inJapanese(pending));
    expect(await screen.findByText('ガントチャートを読み込み中…')).toBeTruthy();
  });

  it('introduces a failure in the page language, with the message it was given', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = gantt(async () => {
      throw new Error('disk full');
    });
    const { unmount } = render(failing);
    expect(await screen.findByText('Error: disk full')).toBeTruthy();
    unmount();
    render(inJapanese(failing));
    expect(await screen.findByText('エラー: disk full')).toBeTruthy();
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44680: a widget says what its empty result means.
 *
 * The widget's `emptyState` is the list view's own shape by reference. These
 * cases mount `DashboardRenderer` on a dataset whose query answers no rows, some
 * rows, or an error, and pin what a reader is told: the author's words on an
 * empty result only, the default for a part that was left out, the error for a
 * query that failed, and the translation by the two channels a title has. The
 * default words themselves are `WidgetEmptyState.uniformDefault.test.tsx`'s.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider } from '@object-ui/react';
import type { DashboardComponentSchema } from '@object-ui/types';
import { ChartTypeSchema, checkDashboardWidgetEmptyState } from '@objectstack/spec/ui';
import { DashboardRenderer } from '../index';

afterEach(cleanup);

const EMPTY_STATE = {
  title: 'Nothing has to be counted again',
  message: 'Every count agrees with the stock.',
  icon: 'circle-check',
  link: { label: 'Counting history', url: '/apps/erp/counts' },
};

const BUNDLE = {
  zh: {
    erp: {
      dashboards: {
        counting: {
          widgets: {
            count_again: {
              emptyState: {
                title: '没有需要重盘的物料',
                message: '每次盘点都与库存一致。',
                link: { label: '盘点历史' },
              },
            },
          },
        },
      },
    },
  },
};

const source = (queryDataset: () => Promise<unknown>) => ({
  queryDataset: vi.fn(queryDataset),
  find: vi.fn(async () => []),
  getDataset: vi.fn(async () => ({ name: 'counts', label: 'Counts' })),
});
const noRows = () => source(async () => ({ rows: [], fields: [] }));

function mount(
  emptyState: Record<string, unknown> | undefined,
  {
    dataSource = noRows(), language = 'en', localized, type = 'table', onNavigate = vi.fn(), over,
  }: {
    dataSource?: ReturnType<typeof source>; language?: string; localized?: boolean; type?: string;
    onNavigate?: () => void; over?: Record<string, unknown>;
  } = {},
) {
  const schema = {
    type: 'dashboard',
    name: 'counting',
    widgets: [{
      id: 'count_again', type, title: 'To Be Counted Again', dataset: 'counts', dimensions: ['item'], values: ['count'],
      ...(emptyState ? { emptyState } : {}),
      ...over,
    }],
  } as unknown as DashboardComponentSchema;
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false, resources: BUNDLE }}>
      <ActionProvider onNavigate={onNavigate}>
        <DashboardRenderer schema={schema} dataSource={dataSource as never} localized={localized} />
      </ActionProvider>
    </I18nProvider>,
  );
  return { onNavigate };
}

const panel = () => screen.findByTestId('widget-empty-state');

describe('a dashboard widget draws its own `emptyState` (#44680)', () => {
  it.each(['table', 'pivot', 'bar', 'pie'])('on an empty `%s`, as a status and without the default words', async (type) => {
    mount(EMPTY_STATE, { type });
    const box = await panel();
    expect(box).toHaveAttribute('role', 'status');
    expect(box).toHaveTextContent(EMPTY_STATE.title);
    expect(box).toHaveTextContent(EMPTY_STATE.message);
    expect(box).not.toHaveTextContent('Nothing to show');
    expect(box.querySelector('svg.lucide-circle-check')).not.toBeNull();
    expect(screen.queryByTestId('widget-empty-source')).toBeNull();
  });

  // A driver may answer no totals row over no records, so a widget without a
  // dimension can be empty as well. The spec's check and this renderer have to
  // draw the line at the same widgets.
  it.each([...ChartTypeSchema.options, 'list', 'custom'])('`%s` with no dimension: drawn exactly where the spec takes it', async (type) => {
    for (const values of [['count'], ['count', 'difference']]) {
      const over = { dimensions: undefined, values };
      const addIssue = vi.fn();
      checkDashboardWidgetEmptyState({ type, ...over, emptyState: EMPTY_STATE }, { addIssue } as never);
      mount(EMPTY_STATE, { type, over });
      if (addIssue.mock.calls.length === 0) {
        expect(await panel()).toHaveTextContent(EMPTY_STATE.title);
      } else {
        expect(await screen.findByText('0')).toBeInTheDocument();
        expect(screen.queryByText(EMPTY_STATE.title)).toBeNull();
      }
      cleanup();
    }
  });

  it('not when the query has rows, and not when it failed', async () => {
    mount(EMPTY_STATE, {
      dataSource: source(async () => ({
        rows: [{ item: 'Bolt M8', count: 3 }],
        fields: [{ name: 'item', type: 'string' }, { name: 'count', type: 'number' }],
      })),
    });
    expect(await screen.findByText('Bolt M8')).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_STATE.title)).toBeNull();
    cleanup();

    mount(EMPTY_STATE, { dataSource: source(async () => { throw new Error('boom'); }) });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_STATE.title)).toBeNull();
  });

  it('its link is followed by the action runner', async () => {
    const { onNavigate } = mount(EMPTY_STATE);
    fireEvent.click(await screen.findByRole('button', { name: 'Counting history' }));
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('/apps/erp/counts', expect.anything()));
  });

  it('a part that is left out: no line under an authored title, the default title over an authored message', async () => {
    mount({ title: EMPTY_STATE.title });
    expect((await panel()).textContent).toBe(EMPTY_STATE.title);
    cleanup();

    mount({ message: EMPTY_STATE.message });
    expect((await panel()).textContent).toBe(`Nothing to show${EMPTY_STATE.message}`);
    cleanup();

    // An icon alone, and one that names nothing: the default words, the inbox glyph.
    mount({ icon: 'no-such-icon' });
    const box = await panel();
    expect(box).toHaveTextContent('Nothing to show');
    expect(box.querySelector('svg.lucide-inbox')).not.toBeNull();
    await waitFor(() => expect(screen.getByTestId('widget-empty-source')).toHaveTextContent('Source: Counts'));
  });
});

describe('its translation, by the channels a widget title has (#44680)', () => {
  it('the bundle keys, link label included', async () => {
    mount(EMPTY_STATE, { language: 'zh' });
    const box = await panel();
    expect(box).toHaveTextContent('没有需要重盘的物料');
    expect(box).toHaveTextContent('每次盘点都与库存一致。');
    expect(screen.getByRole('button', { name: '盘点历史' })).toBeInTheDocument();
  });

  it('an inline locale map', async () => {
    mount({ title: { en: 'All clear', de: 'Alles in Ordnung' } }, { language: 'de' });
    expect((await panel()).textContent).toBe('Alles in Ordnung');
  });

  it('a document the server translated is drawn as served', async () => {
    mount({ ...EMPTY_STATE, title: '没有要重盘的（已改）' }, { language: 'zh', localized: true });
    const box = await panel();
    expect(box).toHaveTextContent('没有要重盘的（已改）');
    expect(box).toHaveTextContent(EMPTY_STATE.message);
  });

  it('a bundle entry adds no text the author did not write', async () => {
    mount({ title: EMPTY_STATE.title }, { language: 'zh' });
    expect((await panel()).textContent).toBe('没有需要重盘的物料');
  });
});

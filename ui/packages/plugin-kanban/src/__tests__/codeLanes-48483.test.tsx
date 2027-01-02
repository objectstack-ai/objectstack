/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48483 — a board whose lanes come from a country or currency code
 * field heads them with the name in the reader's language, as its cards read.
 * The lane stays keyed by the code: a drag writes the code. The drop is driven
 * through `DndContext`'s own `onDragEnd`: jsdom has no pointer layout.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import { ObjectKanban } from '../ObjectKanban';
// The board renders inside a `React.lazy` boundary; importing the chunk at
// module scope bills the cold transform to the import phase.
import '../KanbanImpl';

const dnd = vi.hoisted(() => ({ onDragEnd: undefined as undefined | ((event: unknown) => void) }));
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>();
  const ReactMod = await import('react');
  const CapturingDndContext = (props: Record<string, unknown>) => {
    dnd.onDragEnd = props.onDragEnd as (event: unknown) => void;
    return ReactMod.createElement(actual.DndContext, props as never);
  };
  return { ...actual, DndContext: CapturingDndContext };
});

const DEF = {
  name: 'site',
  fields: {
    name: { type: 'text', label: 'Name' },
    country: { type: 'text', label: 'Country', valueDomain: 'iso_3166_alpha2' },
    currency: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
    plain: { type: 'text', label: 'Plain' },
    stage: { type: 'select', label: 'Stage', options: [{ value: 'open', label: 'Open' }] },
  },
};
const ROWS = [
  { id: '1', name: 'Site A', country: 'FR', currency: 'EUR', plain: 'FR', stage: 'open' },
  { id: '2', name: 'Site B', country: 'DE', currency: 'USD', plain: 'DE', stage: 'open' },
  { id: '3', name: 'Site C', country: 'ZZ', currency: 'QQQ', plain: 'x', stage: 'open' },
  { id: '4', name: 'Site D', country: null, currency: null, plain: null, stage: 'open' },
];

function mount(schema: Record<string, unknown>, language: string, host: Record<string, unknown> = {}) {
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(async () => ({})),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => DEF),
    // The lane read names every lane of the query, Japan's past the page too.
    queryGroupHeaders: vi.fn(async (_object: string, query: { groupBy: string[]; aggregations: Array<{ alias: string }> }) =>
      ['FR', 'DE', 'ZZ', 'JP', null].map((code) => ({
        [query.groupBy[0]!]: code,
        ...Object.fromEntries(query.aggregations.map((a) => [a.alias, 1])),
      }))),
  };
  const { container } = render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ObjectKanban
          schema={{ type: 'object-kanban', objectName: 'site', ...schema } as never}
          dataSource={dataSource as never}
          {...host}
        />
      </SchemaRendererProvider>
    </I18nProvider>,
  );
  const lanes = () =>
    Array.from(container.querySelectorAll('[role="group"][aria-label]')).map((lane) => lane.getAttribute('aria-label'));
  return { container, dataSource, lanes };
}

beforeEach(() => {
  dnd.onDragEnd = undefined;
});

describe('lanes taken from a country or currency code field (objectstack#48483)', () => {
  it("are headed by the country's name in the reader's language, a value that is no code as stored", async () => {
    const zh = mount({ groupBy: 'country' }, 'zh-Hans');
    await waitFor(() => expect(zh.lanes().slice(0, 3)).toEqual(['法国', '德国', 'ZZ']));
    expect(zh.lanes()).toHaveLength(4);
    const en = mount({ groupBy: 'country' }, 'en');
    await waitFor(() => expect(en.lanes()).toEqual(['France', 'Germany', 'ZZ', 'Uncategorized']));
  });

  it('are headed by the currency as its picker names it', async () => {
    const { lanes } = mount({ groupBy: 'currency' }, 'en');
    await waitFor(() => expect(lanes()).toEqual(['EUR — Euro', 'USD — US Dollar', 'QQQ', 'Uncategorized']));
  });

  it('name a lane past the page the same way', async () => {
    const { lanes } = mount({ groupBy: 'country' }, 'en', {
      data: ROWS,
      laneStatisticQuery: { search: '', reloadKey: '0' },
    });
    await waitFor(() => expect(lanes()).toEqual(['France', 'Germany', 'ZZ', 'Japan', 'Uncategorized']));
  });

  it('stay keyed by the code: a drag writes it', async () => {
    const { dataSource, lanes } = mount({ groupBy: 'country' }, 'en');
    await waitFor(() => expect(lanes()).toContain('Germany'));
    await act(async () => {
      dnd.onDragEnd!({ active: { id: '1' }, over: { id: 'DE' } });
    });
    expect(dataSource.update).toHaveBeenCalledWith('site', '1', { country: 'DE' });
  });

  it('CONTROL: declared columns keep their titles, and a text field with no value domain its values', async () => {
    const declared = mount(
      { groupBy: 'country', columns: [{ id: 'FR', title: 'Home market' }, { id: 'DE', title: 'Next door' }] },
      'en',
    );
    await waitFor(() => expect(declared.lanes()).toEqual(['Home market', 'Next door', 'Uncategorized']));
    const plain = mount({ groupBy: 'plain' }, 'en');
    await waitFor(() => expect(plain.lanes()).toEqual(['FR', 'DE', 'x', 'Uncategorized']));
  });

  it('a swimlane by a currency code reads as its column would', async () => {
    const { container } = mount({ groupBy: 'stage', swimlaneField: 'currency' }, 'en');
    await waitFor(() =>
      expect(Array.from(container.querySelectorAll('button[aria-expanded]')).map((b) => b.textContent)).toEqual(
        expect.arrayContaining([expect.stringContaining('EUR — Euro'), expect.stringContaining('USD — US Dollar')]),
      ),
    );
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43001 — a kanban's swimlanes draw their grouping level's own
 * heading (`GroupingFieldSchema.label`) and empty-group word (`nullLabel`), as
 * the grid's group headers do. A level that declares neither draws what it drew
 * before: no heading, and "Uncategorized".
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import { ObjectKanban } from '../ObjectKanban';
// The board renders inside a `React.lazy` boundary; importing the chunk at
// module scope bills the cold transform to the import phase.
import '../KanbanImpl';

const DEF = {
  name: 'token',
  fields: {
    name: { type: 'text', label: 'Name' },
    client: { type: 'text', label: 'Client ID' },
    scope: { type: 'text', label: 'Scope' },
    country: { type: 'text', label: 'Country', valueDomain: 'iso_3166_alpha2' },
    stage: { type: 'select', label: 'Stage', options: [{ value: 'open', label: 'Open' }] },
  },
};
const ROWS = [
  { id: '1', name: 'Token A', client: 'console', scope: 'read', country: 'FR', stage: 'open' },
  { id: '2', name: 'Token B', client: null, scope: 'read', country: 'FR', stage: 'open' },
  { id: '3', name: 'Token C', client: 'console', scope: 'write', country: 'ZZ', stage: 'open' },
];

/** Each swimlane header: its heading (or none), its title and its count. */
interface Lane { caption: string | null; text: string; expanded: string | null }

async function lanesOf(
  schema: Record<string, unknown>,
  { language, count = 2 }: { language?: string; count?: number } = {},
): Promise<{ lanes: Lane[]; container: HTMLElement }> {
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => DEF),
  };
  const board = (
    <SchemaRendererProvider dataSource={dataSource as never}>
      <ObjectKanban
        schema={{ type: 'object-kanban', objectName: 'token', groupBy: 'stage', ...schema } as never}
        dataSource={dataSource as never}
      />
    </SchemaRendererProvider>
  );
  const { container } = render(
    language ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>{board}</I18nProvider> : board,
  );
  const read = (): Lane[] =>
    Array.from(container.querySelectorAll('button[aria-expanded]')).map((b) => ({
      caption: b.querySelector('.group-label-caption')?.textContent ?? null,
      text: (b.textContent ?? '').replace(/\s+/g, ' ').trim(),
      expanded: b.getAttribute('aria-expanded'),
    }));
  await waitFor(() => {
    expect(read()).toHaveLength(count);
    expect(read()[0]!.text).toMatch(/\(\d+\)$/);
  });
  return { lanes: read(), container };
}

const texts = (lanes: Lane[]) => lanes.map((l) => l.text);

describe('swimlanes draw the grouping level text (objectstack#43001)', () => {
  it('draws `label` beside every swimlane and `nullLabel` as the empty one', async () => {
    const { lanes, container } = await lanesOf({
      grouping: { fields: [{ field: 'client', label: 'OAuth client', nullLabel: 'No client' }] },
    });
    expect(lanes.map((l) => l.caption)).toEqual(['OAuth client', 'OAuth client']);
    // Same lanes, order and counts as without the text (the control below).
    expect(texts(lanes)).toEqual(['▶OAuth clientNo client(1)', '▶OAuth clientconsole(2)']);
    // The empty swimlane's card list is named by the drawn word too.
    expect(container.querySelector('[aria-label="Open - No client cards"]')).not.toBeNull();
  });

  it('CONTROL — a level with neither key draws no heading and "Uncategorized"', async () => {
    const { lanes } = await lanesOf({ grouping: { fields: [{ field: 'client' }] } });
    expect(lanes.map((l) => l.caption)).toEqual([null, null]);
    expect(texts(lanes)).toEqual(['▶Uncategorized(1)', '▶console(2)']);
  });

  it('resolves inline locale maps in the reader\'s language', async () => {
    const { lanes } = await lanesOf(
      {
        grouping: {
          fields: [{
            field: 'client',
            label: { en: 'OAuth client', 'zh-CN': 'OAuth 客户端' },
            nullLabel: { en: 'No client', 'zh-CN': '无客户端' },
          }],
        },
      },
      { language: 'zh-CN' },
    );
    expect(texts(lanes)).toEqual(['▶OAuth 客户端无客户端(1)', '▶OAuth 客户端console(2)']);
  });

  it('finds the level by its field: an explicit `swimlaneField` never takes another level\'s text', async () => {
    const fields = [
      { field: 'scope', label: 'Access scope', nullLabel: 'No scope' },
      { field: 'client', label: 'OAuth client', nullLabel: 'No client' },
    ];
    const own = await lanesOf({ swimlaneField: 'client', grouping: { fields } });
    expect(texts(own.lanes)).toEqual(['▶OAuth clientNo client(1)', '▶OAuth clientconsole(2)']);
    own.container.remove();

    const none = await lanesOf({ swimlaneField: 'client', grouping: { fields: fields.slice(0, 1) } });
    expect(texts(none.lanes)).toEqual(['▶Uncategorized(1)', '▶console(2)']);
  });
});

describe('swimlanes by a country code field (objectstack#48012)', () => {
  it("are titled by the country's name in the reader's language, a value that is no code as stored", async () => {
    const { lanes } = await lanesOf({ grouping: { fields: [{ field: 'country' }] } }, { language: 'zh-Hans' });
    expect(texts(lanes)).toEqual(['▶法国(2)', '▶ZZ(1)']);
  });
});

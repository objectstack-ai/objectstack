/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44828 — the over-limit badge, the board's accessible names and
 * its failed load read the bundle.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { KanbanRenderer } from '../index';
import { ObjectKanban } from '../ObjectKanban';
// The specifier `../index` lazy-loads, paid here instead of inside a `findBy`.
import '../KanbanImpl';

const inLanguage = (language: string, children: React.ReactElement) =>
  render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      {children}
    </I18nProvider>,
  );

const board = {
  type: 'object-kanban' as const,
  groupBy: 'status',
  columns: [{ id: 'doing', title: 'Doing', limit: 1 }],
  data: [
    { id: 'r1', title: 'Alpha', status: 'doing', owner: 'Ada' },
    { id: 'r2', title: 'Beta', status: 'doing', owner: 'Bo' },
  ],
};

afterEach(cleanup);

describe.each([
  ['de', 'Voll', 'Kanban-Board', 'Kanban-Board mit Swimlanes', 'Fehler beim Laden der Kanban-Daten: HTTP 500'],
  ['en', 'Full', 'Kanban board', 'Kanban board with swimlanes', 'Error loading kanban data: HTTP 500'],
])('kanban words in %s (objectstack#44828)', (language, full, name, swimlanes, failed) => {
  it('the badge of a lane over its limit and the name of the board', async () => {
    inLanguage(language, <KanbanRenderer schema={board} />);
    expect(await screen.findByRole('region', { name })).toBeInTheDocument();
    expect(screen.getByText(full)).toBeInTheDocument();
  });

  it('the name of a board with swimlanes', async () => {
    inLanguage(language, <KanbanRenderer schema={{ ...board, swimlaneField: 'owner' }} />);
    expect(await screen.findByRole('region', { name: swimlanes })).toBeInTheDocument();
  });

  it('the failed load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dataSource = {
      find: vi.fn(async () => { throw new Error('HTTP 500'); }),
      getObjectSchema: vi.fn(async () => ({ name: 'task', fields: { status: { type: 'text' } } })),
    };
    inLanguage(
      language,
      <ObjectKanban
        schema={{ type: 'object-kanban', objectName: 'task', groupBy: 'status', columns: board.columns }}
        dataSource={dataSource as never}
      />,
    );
    expect(await screen.findByText(failed)).toBeInTheDocument();
  });
});

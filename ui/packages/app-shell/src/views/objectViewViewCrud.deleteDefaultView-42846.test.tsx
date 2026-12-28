// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — deleting the view a list opens on says so, and names the
 * view everyone's list opens on instead.
 *
 * The question before the delete was the one every view gets. After it, the
 * object opened on whichever view came first (a filtered "In Progress" in the
 * report), for everyone, and nothing had said so. Nothing is made the default
 * here: the question names what the resolution answers.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: [] }),
}));

// The module reaches these by dynamic import: pay their load at collection,
// never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import { listOpensOnView, useObjectViewViewCrud } from './objectViewViewCrud';

type Args = Parameters<typeof useObjectViewViewCrud>[0];
type Asked = Parameters<typeof listOpensOnView>[0];

/** An object whose package declares two views, and the saved views laid over it. */
const TASK = {
  name: 'task',
  label: 'Task',
  pluralLabel: 'Tasks',
  listViews: {
    'task.in_progress': { label: 'In progress', type: 'grid' },
    'task.done': { label: 'Done', type: 'grid' },
  },
};
const PACKAGED = [
  { id: 'task.in_progress', label: 'In progress', type: 'grid' },
  { id: 'task.done', label: 'Done', type: 'grid' },
];
const saved = (name: string, label: string, more: Record<string, unknown> = {}) => ({ name, label, type: 'grid', ...more });
/** A saved view as the list holds it on screen. */
const onScreen = (row: Record<string, unknown>) => ({ ...row, id: String(row.name) });

const opens = (args: { rows?: Array<Record<string, unknown>>; views?: Array<Record<string, unknown>>; without?: string; objectDef?: Record<string, unknown> }) => {
  const rows = args.rows ?? [];
  return listOpensOnView({
    objectDef: args.objectDef ?? TASK,
    savedViews: rows as Asked['savedViews'],
    views: (args.views ?? [...PACKAGED, ...rows.map(onScreen)]) as Asked['views'],
    ...(args.without ? { without: args.without } : {}),
  }).id;
};

describe('the view a list opens on for everyone (objectstack#42846)', () => {
  const all = saved('task.all', 'All tasks', { isDefault: true });

  it('is the view marked as the default, and the first authored one without it', () => {
    expect(opens({ rows: [all] })).toBe('task.all');
    expect(opens({ rows: [all], without: 'task.all' })).toBe('task.in_progress');
  });

  it('is the first authored view when none is marked', () => {
    expect(opens({ rows: [saved('task.mine', 'Mine')] })).toBe('task.in_progress');
  });

  it('does not follow the order this reader dragged the views into', () => {
    expect(opens({ rows: [all], views: [PACKAGED[1], onScreen(all), PACKAGED[0]], without: 'task.all' })).toBe('task.in_progress');
  });

  it('reads an explicit sortOrder before the declared order, the lowest first', () => {
    const rows = [all, saved('task.b', 'B', { sortOrder: 2 }), saved('task.a', 'A', { sortOrder: 1 })];
    expect(opens({ rows, without: 'task.all' })).toBe('task.a');
  });

  it('never answers one of the reader\'s own views', () => {
    const views = [{ id: 'personal-1', label: 'Mine alone', type: 'grid', isDefault: true }, ...PACKAGED];
    expect(opens({ views })).toBe('task.in_progress');
  });

  it('is the generated tab once the last view is gone', () => {
    expect(opens({ objectDef: { name: 'task' }, rows: [all], views: [onScreen(all)], without: 'task.all' })).toBe('all');
  });
});

/** The question the delete of `vid` asks, with every parameter it is given. */
async function question(vid: string, rows: Array<Record<string, unknown>>, objectDef: Record<string, unknown> = TASK, packaged = PACKAGED) {
  const confirmHandler = vi.fn().mockResolvedValue(false);
  const deleteView = vi.fn();
  const updateViewConfig = vi.fn();
  const args = {
    dataSource: { deleteView, updateViewConfig } as unknown as Args['dataSource'],
    objects: [objectDef],
    navigate: vi.fn() as unknown as Args['navigate'],
    objectName: 'task',
    viewId: vid,
    t: ((key: string, o?: Record<string, unknown>) => (o ? `${key} ${JSON.stringify(o)}` : key)) as unknown as Args['t'],
    metadataClient: {} as Args['metadataClient'],
    previewDrafts: false as Args['previewDrafts'],
    setShowViewConfigPanel: vi.fn(),
    setViewConfigPanelMode: vi.fn(),
    setShowCreateViewDialog: vi.fn(),
    setViewDraft: vi.fn(),
    setRefreshKey: vi.fn(),
    confirmHandler: confirmHandler as unknown as Args['confirmHandler'],
    listLayout: { setViewOrder: vi.fn() } as unknown as Args['listLayout'],
    views: [...packaged, ...rows.map(onScreen)] as Args['views'],
    savedViews: rows as Args['savedViews'],
    activeViewId: vid,
    baseView: { id: vid } as Args['baseView'],
  };
  const { result } = renderHook(() => useObjectViewViewCrud(args), {
    wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter>,
  });
  await act(async () => { await result.current.handleDeleteView(vid); });
  expect(confirmHandler).toHaveBeenCalledTimes(1);
  // A refused question writes nothing, a new default included.
  expect(deleteView).not.toHaveBeenCalled();
  expect(updateViewConfig).not.toHaveBeenCalled();
  return confirmHandler.mock.calls[0][0] as string;
}

describe('the question before a view is deleted (objectstack#42846)', () => {
  const all = saved('task.all', 'All tasks', { isDefault: true });

  it('of the default view names the view the list opens on instead', async () => {
    expect(await question('task.all', [all])).toBe(
      'console.objectView.deleteDefaultViewConfirm {"name":"All tasks","next":"In progress"}',
    );
  });

  it('of the last view names the generated tab', async () => {
    expect(await question('task.all', [all], { name: 'task' }, [])).toBe(
      'console.objectView.deleteDefaultViewConfirm {"name":"All tasks","next":"console.objectView.allRecords"}',
    );
  });

  it('CONTROL: of any other view is the question it was', async () => {
    expect(await question('task.mine', [all, saved('task.mine', 'Mine')])).toBe(
      'console.objectView.deleteViewConfirm {"name":"Mine"}',
    );
  });
});

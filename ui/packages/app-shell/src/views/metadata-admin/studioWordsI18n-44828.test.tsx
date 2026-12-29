/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — the words Studio's metadata pages draw themselves read
 * its bundle, in Chinese and in English.
 */

import '@testing-library/jest-dom/vitest';
// Loaded lazily by the source under test: paid here, at collection
// (`pnpm check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));

/** The locale the pages read; each case sets it before rendering. */
let LOCALE = 'en';
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => LOCALE,
}));
vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ list: async () => [] }),
  useMetadataTypes: () => ({ loading: false, error: null, entries: [] }),
}));
vi.mock('./EmbeddedItemEditor', () => ({ EmbeddedItemEditor: () => null }));
vi.mock('./ResourceEditPage', () => ({ MetadataResourceEditPage: () => null }));

import { HistoryPanel } from '../item-tools/ResourceHistoryPage';
import { LayeredDiff } from '../item-tools/LayeredDiff';
import { MetadataDetailDrawer } from './MetadataDetailDrawer';
import { MetadataTypeActions } from './MetadataTypeActions';
import { WritabilityBadge } from './PageShell';
import { MetadataQuickFind } from './QuickFind';
import { ColumnChip } from './previews/ViewColumnPanes';
import { loaded } from './loadState';
import { WIDGETS } from './widgets';

beforeAll(() => loadStudioCatalogue('zh'));
beforeEach(() => toastError.mockReset());
afterEach(cleanup);

const FilterMode = WIDGETS['filter-mode'];
const noop = () => {};

describe.each([
  {
    locale: 'zh-CN',
    keys: ['移动', '打开', '打开或关闭'],
    embedded: '嵌入于', related: '关联到', full: '打开完整页面',
    unsupported: '操作“重建”：此处暂不支持类型“script”。', noTarget: '操作“清理”没有设置目标。',
    overlay: '此类型允许在环境中覆盖，因此可写（ADR-0005）',
    history: '正在加载历史记录…', noEffective: '没有得出生效值。',
    remove: '移除 名称', count: '显示数量', addTab: '添加标签', allTab: '显示“全部记录”标签',
  },
  {
    locale: 'en',
    keys: ['navigate', 'open', 'toggle'],
    embedded: 'Embedded in', related: 'Related to', full: 'Open full page',
    unsupported: 'Action “重建”: type "script" is not supported here yet.', noTarget: 'Action “清理” has no target.',
    overlay: 'Writable per ADR-0005 overlay opt-in',
    history: 'Loading history…', noEffective: 'No effective value resolved.',
    remove: 'Remove 名称', count: 'count', addTab: 'Add tab', allTab: 'Show “All records” tab',
  },
])('Studio in $locale', (w) => {
  beforeEach(() => {
    LOCALE = w.locale;
  });

  it('Quick Find: what its keys do', () => {
    render(<MemoryRouter><MetadataQuickFind /></MemoryRouter>);
    fireEvent.keyDown(window, { key: 'm', metaKey: true, shiftKey: true });
    const dialog = screen.getByRole('dialog');
    for (const words of w.keys) expect(dialog.textContent).toContain(words);
  });

  it('the detail drawer: where an item belongs, and its full page', () => {
    const draw = (target: object) =>
      render(
        <MemoryRouter>
          <MetadataDetailDrawer target={target as never} onClose={noop} parentContext={{ type: 'object', name: 'task' }} />
        </MemoryRouter>,
      );
    draw({ kind: 'embedded', parentType: 'object', parentName: 'task', embeddedPath: 'validations', itemName: 'r', raw: {} });
    expect(document.body.textContent).toContain(w.embedded);
    cleanup();
    draw({ kind: 'metadata', type: 'view', name: 'list' });
    expect(document.body.textContent).toContain(w.related);
    expect(document.body.textContent).toContain(w.full);
  });

  it('a type action that cannot run', () => {
    const action = (label: string, more: object) => ({ name: label, label, locations: ['list'], ...more });
    render(
      <MetadataTypeActions
        entry={{ actions: [action('重建', { type: 'script' }), action('清理', { type: 'api' })] as never }}
        location="list"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '重建' }));
    expect(toastError).toHaveBeenLastCalledWith(w.unsupported);
    fireEvent.click(screen.getByRole('button', { name: '清理' }));
    return vi.waitFor(() => expect(toastError).toHaveBeenLastCalledWith(w.noTarget));
  });

  it('why a type is writable, a history still loading, a layer with no value', () => {
    render(
      <>
        <WritabilityBadge entry={{ type: 'view', allowEnvironmentOverlay: true } as never} readOnly={false} locale={w.locale} />
        <HistoryPanel type="object" name="task" client={{ history: () => new Promise(noop) } as never} locale={w.locale} />
        <LayeredDiff layered={{ code: null, overlay: null, overlayScope: null, effective: null } as never} locale={w.locale} />
      </>,
    );
    expect(screen.getByTitle(w.overlay)).toBeInTheDocument();
    expect(screen.getByText(w.history)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getAllByRole('tab').at(-1)!);
    expect(screen.getByText(w.noEffective)).toBeInTheDocument();
  });

  it('a list column and the filter bar editor', () => {
    const field = { conditionScope: 'flattened' as const, objectFields: loaded([{ name: 'status', label: 'Status' }]) };
    render(
      <>
        <ColumnChip
          index={0} label="名称" fieldType="text" selected={false} canEdit dragging={false} dropBefore={false}
          onSelect={noop} onRemove={noop} onDragStart={noop} onDragEnd={noop} onDragOverChip={noop} onDropChip={noop}
        />
        <FilterMode value={{ element: 'dropdown', fields: [{ field: 'status' }] }} onChange={noop} context={field} schema={{}} />
        <FilterMode value={{ element: 'tabs', tabs: [] }} onChange={noop} context={field} schema={{}} />
      </>,
    );
    expect(screen.getByRole('button', { name: w.remove })).toBeInTheDocument();
    expect(screen.getByTestId('filter-mode-fields')).toHaveTextContent(w.count);
    expect(screen.getByTestId('filter-mode-add-tab')).toHaveTextContent(w.addTab);
    expect(screen.getByTestId('filter-mode-tabs-editor')).toHaveTextContent(w.allTab);
  });
});

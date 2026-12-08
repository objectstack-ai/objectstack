/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `row-table` row actions (objectstack#40180): a declared action with a row
 * condition, drawn in a trailing "⋮" menu on the rows that admit it, run
 * through the page's action runner (a real `ActionRunner` under
 * `ActionProvider`, with the host's confirm and `api` handlers), and a
 * declaration the block cannot read refused with the read-error face naming
 * the key.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { ComponentRegistry } from '@object-ui/core';
import type { ActionDef, ActionResult } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider, SchemaRenderer, SchemaRendererContext } from '@object-ui/react';
import type { DeclaredNode } from '@object-ui/types';
import { RowTableRowActionSchema, RowTableBlockSchema } from '@object-ui/types/zod';
import '../productBlocks';

const APPS = [
  { installationId: 'inst_1', name: 'CRM', source: 'marketplace', packageId: 'com.acme.crm' },
  { installationId: null, name: 'Notes', source: 'ai', packageId: 'notes' },
  { installationId: 'inst_3', name: 'HR', source: 'marketplace', packageId: 'com.acme.hr' },
];

const COLUMNS = [{ path: 'name', label: 'App' }];

const UNINSTALL = {
  name: 'uninstall',
  label: { en: 'Uninstall', 'zh-CN': '卸载' },
  visible: "record.source == 'marketplace'",
  type: 'api',
  target: '/api/v1/cloud/installations/${ctx.record.installationId}/uninstall',
  values: { packageId: 'packageId' },
  confirmText: 'Uninstall this app?',
};

interface Harness {
  apiHandler: ReturnType<typeof vi.fn>;
  onConfirm: ReturnType<typeof vi.fn>;
}

function renderTable(
  properties: Record<string, unknown>,
  {
    confirm = true,
    answer = { success: true } as ActionResult,
  }: { confirm?: boolean; answer?: ActionResult } = {},
): Harness {
  const apiHandler = vi.fn(async (_action: ActionDef) => answer);
  const onConfirm = vi.fn(async () => confirm);
  const schema = { type: 'row-table', properties } as unknown as DeclaredNode;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter>
        <ActionProvider onConfirm={onConfirm} onToast={() => {}} handlers={{ api: apiHandler }}>
          <SchemaRendererContext.Provider value={{ dataSource: null }}>
            <SchemaRenderer schema={schema} />
          </SchemaRendererContext.Provider>
        </ActionProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { apiHandler, onConfirm };
}

/** Open row `row`'s menu the keyboard way: focus the trigger, then Enter. */
async function openMenu(row: number) {
  const trigger = screen.getByTestId(`row-table-actions-trigger-${row}`);
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.findByRole('menu');
}

afterEach(() => cleanup());

describe('row-table row actions (objectstack#40180)', () => {
  it('registers rowActions and rowActionsFallback as described inputs', () => {
    const config = ComponentRegistry.getConfig('row-table');
    const names = (config?.inputs ?? []).map((input) => input.name);
    expect(names).toEqual(['rows', 'columns', 'emptyLabel', 'rowActions', 'rowActionsFallback', 'dataSource']);
  });

  it('draws the menu on the rows the condition admits, and the fallback text on the others', () => {
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [UNINSTALL], rowActionsFallback: 'Managed in Studio' });
    expect(screen.getByTestId('row-table-actions-trigger-0')).toBeInTheDocument();
    expect(screen.queryByTestId('row-table-actions-trigger-1')).toBeNull();
    expect(screen.getByTestId('row-table-actions-fallback-1').textContent).toBe('Managed in Studio');
    expect(screen.getByTestId('row-table-actions-trigger-2')).toBeInTheDocument();
    expect(screen.queryByTestId('row-table-actions-fallback-0')).toBeNull();
    // The trigger is named for a screen reader as the list view's row menu is.
    expect(screen.getByTestId('row-table-actions-trigger-0').textContent).toBe('Open menu');
  });

  it('draws nothing in the cell of a row that admits no action when no fallback is declared', () => {
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [UNINSTALL] });
    expect(screen.getByTestId('row-table-actions-1').textContent).toBe('');
  });

  it('draws no actions column when no row action is declared', () => {
    renderTable({ rows: APPS, columns: COLUMNS });
    expect(screen.queryByTestId('row-table-head-actions')).toBeNull();
    expect(screen.queryByTestId('row-table-actions-0')).toBeNull();
  });

  it('runs the action after the confirmation, with the row\'s values in the body and in the target', async () => {
    const { apiHandler, onConfirm } = renderTable({ rows: APPS, columns: COLUMNS, rowActions: [UNINSTALL] });
    const menu = await openMenu(2);
    const item = within(menu).getByRole('menuitem', { name: 'Uninstall' });
    fireEvent.click(item);
    await waitFor(() => expect(apiHandler).toHaveBeenCalledTimes(1));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0]).toBe('Uninstall this app?');
    const sent = apiHandler.mock.calls[0][0] as ActionDef;
    expect(sent.type).toBe('api');
    expect(sent.target).toBe('/api/v1/cloud/installations/inst_3/uninstall');
    expect(sent.params).toMatchObject({ packageId: 'com.acme.hr', _rowRecord: APPS[2] });
  });

  it('sends nothing when the confirmation is declined', async () => {
    const { apiHandler, onConfirm } = renderTable(
      { rows: APPS, columns: COLUMNS, rowActions: [UNINSTALL] },
      { confirm: false },
    );
    const menu = await openMenu(0);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Uninstall' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(apiHandler).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...UNINSTALL, icon: 'trash' }, 'row-table: rowActions[0].icon is not a key a row action reads'],
    [{ ...UNINSTALL, type: 'flow' }, 'row-table: rowActions[0].type "flow" is not one of url, api.'],
    [{ ...UNINSTALL, type: 'url' }, 'row-table: rowActions[0].values is read only by an action of type api.'],
    [{ ...UNINSTALL, values: { id: '${data.id}' } }, 'row-table: rowActions[0].values.id is not a dotted path into the row.'],
    [{ ...UNINSTALL, name: 'Uninstall App' }, 'row-table: rowActions[0].name is not a snake_case name.'],
    [{ ...UNINSTALL, target: '' }, 'row-table: rowActions[0].target is not a URL or an API path.'],
    [{ ...UNINSTALL, visible: 42 }, 'row-table: rowActions[0].visible is not a CEL predicate over the row.'],
    [{ ...UNINSTALL, visible: '  ' }, 'row-table: rowActions[0].visible is not a CEL predicate over the row.'],
    [{ ...UNINSTALL, label: ' ' }, 'row-table: rowActions[0].label is not a string or a translation map.'],
    [{ ...UNINSTALL, target: 'api/v1/x' }, 'row-table: rowActions[0].target is not an API path that starts with / or an http(s):// URL.'],
    [{ ...UNINSTALL, target: '//evil.example/x' }, 'row-table: rowActions[0].target is not an API path that starts with / or an http(s):// URL.'],
    [{ name: 'open', label: 'Open', type: 'url', target: 'javascript:alert(1)' }, 'row-table: rowActions[0].target'],
    [{ name: 'open', label: 'Open', type: 'url', target: '//evil.example' }, 'row-table: rowActions[0].target opens with `//`'],
    [{ ...UNINSTALL, values: { _rowRecord: 'id' } }, 'row-table: rowActions[0].values._rowRecord is a key the action runner keeps for itself'],
    [{ ...UNINSTALL, values: { recordId: 'id' } }, 'row-table: rowActions[0].values.recordId is a key the action runner keeps for itself'],
  ])('refuses a malformed action with the read-error face naming the key (%#)', (action, sentence) => {
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [action] });
    const panel = screen.getByTestId('row-table-datasource-error');
    expect(panel.textContent).toContain(sentence);
    expect(screen.queryByTestId('row-table-block')).toBeNull();
  });

  it('refuses an empty list, a repeated name and a fallback with no actions', () => {
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [] });
    expect(screen.getByTestId('row-table-datasource-error').textContent)
      .toContain('row-table: rowActions is not a list of at least one action.');
    cleanup();
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [UNINSTALL, UNINSTALL] });
    expect(screen.getByTestId('row-table-datasource-error').textContent)
      .toContain('row-table: rowActions[1].name "uninstall" names an earlier action too.');
    cleanup();
    renderTable({ rows: APPS, columns: COLUMNS, rowActionsFallback: 'x' });
    expect(screen.getByTestId('row-table-datasource-error').textContent)
      .toContain('row-table: rowActionsFallback is read only beside rowActions.');
  });
});

describe('row-table row actions — the zod arm (objectstack#40180)', () => {
  const node = (properties: Record<string, unknown>) => ({ type: 'row-table', properties });

  it('accepts the declaration the renderer draws', () => {
    const parsed = RowTableBlockSchema.safeParse(
      node({ rows: '${data.apps}', columns: COLUMNS, rowActions: [UNINSTALL], rowActionsFallback: 'Managed in Studio' }),
    );
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('refuses an unknown action key at the key', () => {
    const parsed = RowTableRowActionSchema.safeParse({ ...UNINSTALL, icon: 'trash' });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.code)).toContain('unrecognized_keys');
  });

  it.each([
    [{ ...UNINSTALL, type: 'url' }, ['values']],
    [{ ...UNINSTALL, type: 'flow' }, ['type']],
    [{ ...UNINSTALL, values: { id: 'a..b' } }, ['values', 'id']],
  ])('refuses a malformed action at its path (%#)', (action, path) => {
    const parsed = RowTableRowActionSchema.safeParse(action);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual(path);
  });

  it.each([
    [{ ...UNINSTALL, label: '  ' }, ['label']],
    [{ ...UNINSTALL, confirmText: ' ' }, ['confirmText']],
    [{ ...UNINSTALL, visible: ' ' }, ['visible']],
    [{ ...UNINSTALL, visible: { dialect: 'cel', source: ' ' } }, ['visible']],
    [{ ...UNINSTALL, target: '  ' }, ['target']],
    [{ ...UNINSTALL, target: 'api/v1/x' }, ['target']],
    [{ ...UNINSTALL, target: '//evil.example/x' }, ['target']],
    [{ name: 'open', label: 'Open', type: 'url', target: 'javascript:alert(1)' }, ['target']],
    [{ name: 'open', label: 'Open', type: 'url', target: 'thanks' }, ['target']],
    [{ ...UNINSTALL, values: { _rowRecord: 'id' } }, ['values', '_rowRecord']],
    [{ ...UNINSTALL, values: { recordId: 'id' } }, ['values', 'recordId']],
  ])('refuses a blank, an unopenable target or a reserved values key at its path (%#)', (action, path) => {
    const parsed = RowTableRowActionSchema.safeParse(action);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual(path);
  });

  it.each([
    { name: 'open', label: 'Open', type: 'url', target: '/apps/crm/account/record/${ctx.record.id}' },
    { name: 'open', label: 'Open', type: 'url', target: 'https://example.com/a?id=${ctx.record.id}' },
    { name: 'open', label: 'Open', type: 'url', target: '${ctx.record.url}' },
    { name: 'call', label: 'Call', type: 'api', target: 'https://api.example.com/x' },
  ])('accepts the targets a page button opens and an api path or URL (%#)', (action) => {
    const parsed = RowTableRowActionSchema.safeParse(action);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('refuses a blank fallback', () => {
    const parsed = RowTableBlockSchema.safeParse(node({ rows: [], columns: COLUMNS, rowActions: [UNINSTALL], rowActionsFallback: ' ' }));
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual(['properties', 'rowActionsFallback']);
  });

  it('refuses a repeated name and a fallback with no actions', () => {
    const repeated = RowTableBlockSchema.safeParse(node({ rows: [], columns: COLUMNS, rowActions: [UNINSTALL, UNINSTALL] }));
    expect(repeated.error?.issues.map((issue) => issue.path)).toContainEqual(['properties', 'rowActions', 1, 'name']);
    const orphan = RowTableBlockSchema.safeParse(node({ rows: [], columns: COLUMNS, rowActionsFallback: 'x' }));
    expect(orphan.error?.issues.map((issue) => issue.path)).toContainEqual(['properties', 'rowActionsFallback']);
  });
});

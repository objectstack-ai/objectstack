/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
import { ActionProvider, PreviewModeProvider, SchemaRenderer, SchemaRendererContext } from '@object-ui/react';
import type { DeclaredNode } from '@object-ui/types';
import { RowTableRowActionParamSchema, RowTableRowActionSchema, RowTableBlockSchema } from '@object-ui/types/zod';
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
    designing = false,
  }: {
    confirm?: boolean;
    answer?: ActionResult;
    /** Draw on a design surface, where the error panel carries the developer's line. */
    designing?: boolean;
  } = {},
): Harness {
  const apiHandler = vi.fn(async (_action: ActionDef) => answer);
  const onConfirm = vi.fn(async () => confirm);
  const schema = { type: 'row-table', properties } as unknown as DeclaredNode;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter>
        <ActionProvider onConfirm={onConfirm} onToast={() => {}} handlers={{ api: apiHandler }}>
          <SchemaRendererContext.Provider value={{ dataSource: null }}>
            <PreviewModeProvider value={designing}>
              <SchemaRenderer schema={schema} />
            </PreviewModeProvider>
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
    [{ ...UNINSTALL, type: 'flow' }, 'row-table: rowActions[0].type "flow" is not one of url, api, object_action.'],
    [{ ...UNINSTALL, type: 'url' }, 'row-table: rowActions[0].values is read only by an action of type api.'],
    [{ ...UNINSTALL, values: { id: '${data.id}' } }, 'row-table: rowActions[0].values.id is not a dotted path into the row.'],
    [{ ...UNINSTALL, name: 'Uninstall App' }, 'row-table: rowActions[0].name is not a snake_case name.'],
    [{ ...UNINSTALL, target: '' }, 'row-table: rowActions[0].target is not a URL or an API path.'],
    [{ ...UNINSTALL, successMessage: ' ' }, 'row-table: rowActions[0].successMessage is not a string or a translation map.'],
    [{ ...UNINSTALL, successMessage: { en: 'Removed ${ctx.record.name}' } }, 'row-table: rowActions[0].successMessage holds a ${…} token'],
    [{ name: 'open', label: 'Open', type: 'url', target: '/x', successMessage: 'Opened' }, 'row-table: rowActions[0].successMessage is read only by an action of type api.'],
    [{ ...UNINSTALL, resultMessage: '{{ result.note }}' }, 'row-table: rowActions[0].resultMessage is not a dotted path into the answer.'],
    [{ name: 'open', label: 'Open', type: 'url', target: '/x', resultMessage: 'note' }, 'row-table: rowActions[0].resultMessage is read only by an action of type api.'],
    [{ ...UNINSTALL, visible: 42 }, 'row-table: rowActions[0].visible is not a CEL predicate over the row.'],
    [{ ...UNINSTALL, visible: '  ' }, 'row-table: rowActions[0].visible is not a CEL predicate over the row.'],
    [{ ...UNINSTALL, label: ' ' }, 'row-table: rowActions[0].label is not a string or a translation map.'],
    [{ ...UNINSTALL, target: 'api/v1/x' }, 'row-table: rowActions[0].target is not an API path that starts with / or an http(s):// URL.'],
    [{ ...UNINSTALL, target: '//evil.example/x' }, 'row-table: rowActions[0].target is not an API path that starts with / or an http(s):// URL.'],
    [{ name: 'open', label: 'Open', type: 'url', target: 'javascript:alert(1)' }, 'row-table: rowActions[0].target'],
    [{ name: 'open', label: 'Open', type: 'url', target: '//evil.example' }, 'row-table: rowActions[0].target opens with `//`'],
    [{ ...UNINSTALL, values: { _rowRecord: 'id' } }, 'row-table: rowActions[0].values._rowRecord is a key the action runner keeps for itself'],
    [{ ...UNINSTALL, values: { recordId: 'id' } }, 'row-table: rowActions[0].values.recordId is a key the action runner keeps for itself'],
    [{ ...UNINSTALL, bodyExtra: ['admin'] }, 'row-table: rowActions[0].bodyExtra is not a map of request keys to constants.'],
    [{ ...UNINSTALL, bodyExtra: { packageId: 'x' } }, 'row-table: rowActions[0].bodyExtra.packageId is a values key too'],
    [{ ...UNINSTALL, bodyExtra: { reason: 'x' }, params: [{ name: 'reason', label: 'Reason', type: 'text' }] }, 'row-table: rowActions[0].bodyExtra.reason is an input\'s name too'],
    [{ ...UNINSTALL, bodyExtra: { recordId: 'x' } }, 'row-table: rowActions[0].bodyExtra.recordId is a key the action runner keeps for itself'],
    [{ ...UNINSTALL, bodyExtra: { owner: '${ctx.record.owner}' } }, 'row-table: rowActions[0].bodyExtra.owner holds a ${…} token'],
    [{ name: 'open', label: 'Open', type: 'url', target: '/x', bodyExtra: { a: 1 } }, 'row-table: rowActions[0].bodyExtra is read only by an action of type api.'],
  ])('refuses a malformed action with the read-error face naming the key (%#)', (action, sentence) => {
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [action] }, { designing: true });
    const panel = screen.getByTestId('row-table-datasource-error');
    expect(panel.textContent).toContain(sentence);
    expect(screen.queryByTestId('row-table-block')).toBeNull();
  });

  it('refuses an empty list, a repeated name and a fallback with no actions', () => {
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [] }, { designing: true });
    expect(screen.getByTestId('row-table-datasource-error').textContent)
      .toContain('row-table: rowActions is not a list of at least one action.');
    cleanup();
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [UNINSTALL, UNINSTALL] }, { designing: true });
    expect(screen.getByTestId('row-table-datasource-error').textContent)
      .toContain('row-table: rowActions[1].name "uninstall" names an earlier action too.');
    cleanup();
    renderTable({ rows: APPS, columns: COLUMNS, rowActionsFallback: 'x' }, { designing: true });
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

describe('row-table row action inputs (objectstack#41731)', () => {
  const ACTORS = [{ id: 'a1', name: 'Scout', state: 'on', grants: ['account:read', 7, 'opportunity:write'] }];
  const TURN_OFF = {
    name: 'turn_off',
    label: { en: 'Turn off', 'zh-CN': '停用' },
    type: 'api',
    target: '/api/v1/ai-governance/workforce/disable',
    values: { actorId: 'id' },
    confirmText: { en: 'Turn this AI off?', 'zh-CN': '在本组织停用这个 AI 吗?' },
    params: [
      {
        name: 'reason',
        label: { en: 'Reason', 'zh-CN': '原因' },
        type: 'textarea',
        required: true,
        placeholder: { en: 'Why it is turned off', 'zh-CN': '为什么停用' },
        helpText: { en: 'Shown on the row', 'zh-CN': '显示在这一行' },
      },
    ],
  };

  function renderWithCollector(language: string, action: Record<string, unknown> = TURN_OFF, opts: { collector?: boolean } = {}) {
    const apiHandler = vi.fn(async (_action: ActionDef) => ({ success: true }) as ActionResult);
    const onConfirm = vi.fn(async () => true);
    const onParamCollection = vi.fn(async () => ({ reason: 'Wrong replies' }));
    const schema = { type: 'row-table', properties: { rows: ACTORS, columns: COLUMNS, rowActions: [action] } } as unknown as DeclaredNode;
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <MemoryRouter>
          <ActionProvider
            onConfirm={onConfirm}
            onToast={() => {}}
            {...(opts.collector === false ? {} : { onParamCollection })}
            handlers={{ api: apiHandler }}
          >
            <SchemaRendererContext.Provider value={{ dataSource: null }}>
              <SchemaRenderer schema={schema} />
            </SchemaRendererContext.Provider>
          </ActionProvider>
        </MemoryRouter>
      </I18nProvider>,
    );
    return { apiHandler, onConfirm, onParamCollection };
  }

  it('asks once, in the input dialog headed by its question, every copy slot in the viewer\'s language', async () => {
    const { apiHandler, onConfirm, onParamCollection } = renderWithCollector('zh');
    const menu = await openMenu(0);
    fireEvent.click(within(menu).getByRole('menuitem', { name: '停用' }));
    await waitFor(() => expect(apiHandler).toHaveBeenCalledTimes(1));
    // One dialog: the yes/no confirmation is not asked first.
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onParamCollection).toHaveBeenCalledTimes(1);
    const [params, dispatched] = onParamCollection.mock.calls[0] as unknown as [unknown[], ActionDef];
    expect(params).toEqual([
      { name: 'reason', label: '原因', type: 'textarea', required: true, placeholder: '为什么停用', helpText: '显示在这一行' },
    ]);
    expect(dispatched.label).toBe('停用');
    expect(dispatched.description).toBe('在本组织停用这个 AI 吗?');
    expect(dispatched.confirmText).toBeUndefined();
    // What was typed is sent beside the row's values.
    const sent = apiHandler.mock.calls[0][0] as ActionDef;
    expect(sent.params).toMatchObject({ actorId: 'a1', reason: 'Wrong replies', _rowRecord: ACTORS[0] });
  });

  it('keeps the yes/no confirmation for an action with no inputs', async () => {
    const { params: _drop, ...noInputs } = TURN_OFF;
    const { onConfirm, onParamCollection, apiHandler } = renderWithCollector('en', noInputs);
    const menu = await openMenu(0);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Turn off' }));
    await waitFor(() => expect(apiHandler).toHaveBeenCalledTimes(1));
    expect((onConfirm.mock.calls[0] as unknown[])[0]).toBe('Turn this AI off?');
    expect(onParamCollection).not.toHaveBeenCalled();
  });

  it('starts each input from the row at its defaultFrom: a list for tags, a string for text', async () => {
    const { onParamCollection } = renderWithCollector('en', {
      ...TURN_OFF,
      params: [
        { name: 'grants', label: 'Objects', type: 'tags', defaultFrom: 'grants' },
        { name: 'note', label: 'Note', type: 'text', defaultFrom: 'name' },
        { name: 'missing', label: 'Missing', type: 'text', defaultFrom: 'not.there' },
      ],
    });
    const menu = await openMenu(0);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Turn off' }));
    await waitFor(() => expect(onParamCollection).toHaveBeenCalledTimes(1));
    const [params] = onParamCollection.mock.calls[0] as unknown as [Array<Record<string, unknown>>];
    // A list keeps its strings; a path with nothing at it starts the input empty.
    expect(params.map((p) => p.defaultValue)).toEqual([['account:read', 'opportunity:write'], 'Scout', undefined]);
    expect('defaultValue' in params[2]).toBe(false);
  });

  it('fails closed under a host that cannot ask for the inputs: nothing sent, the row says so', async () => {
    const { apiHandler, onConfirm } = renderWithCollector('zh', TURN_OFF, { collector: false });
    const menu = await openMenu(0);
    fireEvent.click(within(menu).getByRole('menuitem', { name: '停用' }));
    const refused = await screen.findByTestId('row-table-actions-refused-0');
    expect(refused).toHaveAttribute('role', 'alert');
    expect(refused.textContent).toBe('操作失败');
    expect(apiHandler).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    // The same host still runs an action with no inputs.
    const { params: _drop, ...noInputs } = TURN_OFF;
    cleanup();
    const second = renderWithCollector('en', noInputs, { collector: false });
    fireEvent.click(within(await openMenu(0)).getByRole('menuitem', { name: 'Turn off' }));
    await waitFor(() => expect(second.apiHandler).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('row-table-actions-refused-0')).toBeNull();
  });

  const input = (patch: Record<string, unknown>) => ({ ...TURN_OFF, params: [{ ...TURN_OFF.params[0], ...patch }] });

  it.each([
    [{ ...TURN_OFF, type: 'url', values: undefined, target: '/x' }, 'row-table: rowActions[0].params is read only by an action of type api.'],
    [{ ...TURN_OFF, params: [] }, 'row-table: rowActions[0].params is not a list of at least one input.'],
    [{ ...TURN_OFF, params: ['reason'] }, 'row-table: rowActions[0].params[0] is not an input.'],
    [input({ options: [] }), 'row-table: rowActions[0].params[0].options is not a key an input reads: name, label, type, required, placeholder, helpText, defaultFrom.'],
    [input({ defaultFrom: 'grants..all' }), 'row-table: rowActions[0].params[0].defaultFrom is not a dotted path into the row.'],
    [input({ type: 'select' }), 'row-table: rowActions[0].params[0].type "select" is not one of text, textarea, tags.'],
    [input({ name: 'recordId' }), 'row-table: rowActions[0].params[0].name is not a request key'],
    [input({ name: '_reason' }), 'row-table: rowActions[0].params[0].name is not a request key'],
    [input({ name: 'actorId' }), 'row-table: rowActions[0].params[0].name "actorId" is a values key too'],
    [input({ required: 'yes' }), 'row-table: rowActions[0].params[0].required is not true or false.'],
    [input({ label: '' }), 'row-table: rowActions[0].params[0].label is not a string or a translation map.'],
    [input({ placeholder: 3 }), 'row-table: rowActions[0].params[0].placeholder is not a string or a translation map.'],
    [{ ...TURN_OFF, params: [TURN_OFF.params[0], TURN_OFF.params[0]] }, 'row-table: rowActions[0].params[1].name "reason" names an earlier input too.'],
  ])('refuses inputs it cannot draw with the read-error face naming the key (%#)', (action, sentence) => {
    renderTable({ rows: ACTORS, columns: COLUMNS, rowActions: [action] }, { designing: true });
    expect(screen.getByTestId('row-table-datasource-error').textContent).toContain(sentence);
    expect(screen.queryByTestId('row-table-block')).toBeNull();
  });

  it('the zod arm accepts the inputs the renderer draws', () => {
    const parsed = RowTableRowActionSchema.safeParse({
      ...TURN_OFF,
      params: [...TURN_OFF.params, { name: 'grants', label: 'Objects', type: 'tags', defaultFrom: 'grants' }, { name: 'note', label: 'Note', type: 'text' }],
    });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it.each([
    [{ ...TURN_OFF, type: 'url', values: undefined, target: '/x' }, ['params']],
    [{ ...TURN_OFF, params: [] }, ['params']],
    [input({ type: 'select' }), ['params', 0, 'type']],
    [input({ name: 'recordId' }), ['params', 0, 'name']],
    [input({ name: '_reason' }), ['params', 0, 'name']],
    [input({ name: 'actorId' }), ['params', 0, 'name']],
    [input({ label: ' ' }), ['params', 0, 'label']],
    [input({ helpText: ' ' }), ['params', 0, 'helpText']],
    [input({ defaultFrom: 'grants..all' }), ['params', 0, 'defaultFrom']],
    [{ ...TURN_OFF, params: [TURN_OFF.params[0], TURN_OFF.params[0]] }, ['params', 1, 'name']],
  ])('the zod arm refuses malformed inputs at their path (%#)', (action, path) => {
    const parsed = RowTableRowActionSchema.safeParse(action);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual(path);
  });

  it('the zod arm refuses an input key it does not read', () => {
    const parsed = RowTableRowActionParamSchema.safeParse({ ...TURN_OFF.params[0], options: [] });
    expect(parsed.error?.issues.map((issue) => issue.code)).toContain('unrecognized_keys');
  });
});

describe('row-table row action variant (objectstack#41480)', () => {
  // The object action's own key and value (`@objectstack/spec` `ActionSchema.variant`):
  // `danger` is the one value a row action draws, so it is the one it takes.
  const REMOVE = { ...UNINSTALL, name: 'remove', label: 'Remove', variant: 'danger' };

  it('asks a danger action\'s confirmation with the destructive confirm, and draws its menu entry destructive', async () => {
    const { apiHandler, onConfirm } = renderTable({ rows: APPS, columns: COLUMNS, rowActions: [REMOVE] });
    const menu = await openMenu(0);
    const item = within(menu).getByRole('menuitem', { name: 'Remove' });
    expect(item.className).toContain('text-destructive');
    fireEvent.click(item);
    await waitFor(() => expect(apiHandler).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]).toEqual([
      'Uninstall this app?',
      expect.objectContaining({ title: 'Remove', confirmText: 'Remove', destructive: true }),
    ]);
  });

  it('leaves an action with no variant as it was: a plain confirm, a plain menu entry', async () => {
    const { apiHandler, onConfirm } = renderTable({ rows: APPS, columns: COLUMNS, rowActions: [UNINSTALL] });
    const menu = await openMenu(0);
    const item = within(menu).getByRole('menuitem', { name: 'Uninstall' });
    expect(item.className).not.toContain('text-destructive');
    fireEvent.click(item);
    await waitFor(() => expect(apiHandler).toHaveBeenCalledTimes(1));
    const options = (onConfirm.mock.calls[0] as unknown[])[1] as Record<string, unknown> | undefined;
    expect(options?.destructive).toBeUndefined();
  });

  it.each(['primary', 'destructive', 42])('refuses a variant the menu does not draw with the read-error face (%#)', (variant) => {
    renderTable({ rows: APPS, columns: COLUMNS, rowActions: [{ ...UNINSTALL, variant }] }, { designing: true });
    expect(screen.getByTestId('row-table-datasource-error').textContent)
      .toContain(`row-table: rowActions[0].variant "${String(variant)}" is not danger`);
    expect(screen.queryByTestId('row-table-block')).toBeNull();
  });

  it('the zod arm accepts variant: danger', () => {
    const parsed = RowTableRowActionSchema.safeParse(REMOVE);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it.each(['primary', 'secondary', 'ghost', 'link', 'destructive'])('the zod arm refuses variant %s at its path', (variant) => {
    const parsed = RowTableRowActionSchema.safeParse({ ...UNINSTALL, variant });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual(['variant']);
  });
});

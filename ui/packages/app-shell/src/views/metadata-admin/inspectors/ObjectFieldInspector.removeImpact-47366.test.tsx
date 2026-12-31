// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47366 — deleting a field looks up what uses it first, and the
 * one dialog says so: a formula that reads it stops the delete there, any
 * other use is named beside the data that goes. objectstack#47338 — the
 * example a value expression shows fits the field's type.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

const list = vi.fn(async (_type: string): Promise<unknown[]> => []);
vi.mock('../useMetadata', () => ({ useMetadataClient: () => ({ list, listDrafts: async () => [] }) }));
vi.mock('../previews/useObjectFields', () => ({ useObjectFields: () => ({ fields: [], loading: false, error: null }) }));

import { ObjectFieldInspector } from './ObjectFieldInspector';
// The source reaches a dynamic import of it: its first load is paid at collection (`check:test-source-alias`).
import '@objectstack/lint';
// The source's dynamic imports, loaded at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

await loadStudioCatalogue('zh');

const FIELDS = {
  name: { type: 'text', label: '名称' },
  deposit: { type: 'number', label: '押金' },
  phone: { type: 'phone', label: '电话' },
  total: { type: 'formula', label: '押金含税', expression: 'record.deposit * 1.06' },
};

beforeEach(() => {
  list.mockReset();
  list.mockResolvedValue([]);
});
afterEach(cleanup);

function open(field: string, saved = true, fields: Record<string, unknown> = FIELDS) {
  const draft = { name: 'x_contract', label: '合同', sharingModel: 'private', fields };
  const onPatch = vi.fn();
  const onRemoveConfirmed = vi.fn();
  render(
    <ObjectFieldInspector
      type="object" name="x_contract" draft={draft} savedItem={() => (saved ? draft : null)}
      selection={{ kind: 'field', id: field }} onPatch={onPatch} onRemoveConfirmed={onRemoveConfirmed}
      onClearSelection={vi.fn()} onSelectionChange={vi.fn()} readOnly={false} locale="zh-CN"
    />,
  );
  return { onPatch, onRemoveConfirmed };
}

async function askDelete(): Promise<HTMLElement> {
  await userEvent.click(screen.getByTestId('field-more-menu'));
  await userEvent.click(await screen.findByTestId('field-remove'));
  const dialog = await screen.findByTestId('field-remove-confirm');
  await waitFor(() => expect(within(dialog).queryByTestId('field-remove-checking')).toBeNull(), { timeout: 8000 });
  return dialog;
}

describe('deleting a field (objectstack#47366)', () => {
  it('a field a formula reads: the first dialog names the formula and offers no Delete', async () => {
    const { onPatch } = open('deposit');
    const dialog = await askDelete();
    expect(dialog).toHaveTextContent('字段“押金”正在使用中');
    expect(within(dialog).getByTestId('field-remove-blockers')).toHaveTextContent('字段「押金含税」的「公式 (CEL)」');
    expect(within(dialog).queryByTestId('field-remove-confirm-action')).toBeNull();
    await userEvent.click(within(dialog).getByTestId('field-remove-confirm-cancel'));
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('a saved field nothing reads: one confirmation, naming the data that goes; the host is told what it named', async () => {
    const { onPatch, onRemoveConfirmed } = open('phone');
    const dialog = await askDelete();
    expect(dialog).toHaveTextContent('删除字段“电话”？');
    expect(dialog).toHaveTextContent('所有记录上都不再显示这个字段已存的值');
    await userEvent.click(within(dialog).getByTestId('field-remove-confirm-action'));
    expect(Object.keys(onPatch.mock.calls[0]![0].fields)).toEqual(['name', 'deposit', 'total']);
    expect(onRemoveConfirmed).toHaveBeenCalledWith('phone', []);
  });

  it('a list view that shows it is named, and the delete is still offered', async () => {
    const view = { name: 'all', label: '所有合同', objectName: 'x_contract', viewKind: 'list', config: { type: 'grid', columns: ['name', 'phone'] } };
    list.mockImplementation(async (type) => (type === 'view' ? [view] : []));
    const { onRemoveConfirmed } = open('phone');
    const dialog = await askDelete();
    expect(within(dialog).getByTestId('field-remove-uses')).toHaveTextContent('列表视图「所有合同」');
    await userEvent.click(within(dialog).getByTestId('field-remove-confirm-action'));
    expect(onRemoveConfirmed).toHaveBeenCalledWith('phone', [expect.objectContaining({ type: 'view', name: 'all' })]);
  });

  it('a field never saved holds no data, so the dialog speaks of none', async () => {
    open('phone', false);
    expect(await askDelete()).not.toHaveTextContent('已存的值');
  });

  it('a lookup that fails says so, and the host is told nothing was named', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    list.mockRejectedValue(new Error('503'));
    const { onRemoveConfirmed } = open('phone');
    const dialog = await askDelete();
    expect(within(dialog).getByTestId('field-remove-check-failed')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByTestId('field-remove-confirm-action'));
    expect(onRemoveConfirmed).toHaveBeenCalledWith('phone', null);
  });
});

describe('the example a value expression shows (objectstack#47338)', () => {
  const example = (id: string) =>
    document.getElementById(id)?.getAttribute('placeholder') ?? document.getElementById(id)?.getAttribute('data-placeholder');

  it.each([
    ['phone', { type: 'phone', label: '电话' }, "record.first_name + ' ' + record.last_name"],
    ['price', { type: 'currency', label: '价格' }, 'record.amount * 0.2'],
    ['due', { type: 'date', label: '到期日' }, 'addDays(record.start_date, 30)'],
  ])('a %s field', async (name, def, expected) => {
    open(name, true, { [name]: def });
    await waitFor(() => expect(document.getElementById(`field-stored-expression-${name}`)).not.toBeNull());
    expect(example(`field-stored-expression-${name}`)).toBe(expected);
  });
});

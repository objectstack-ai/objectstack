/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * More changed lines than one save takes (objectstack#45358): the panel sends
 * them as one batch, never in parts, and a refusal for its size is said in the
 * person's language, with every line still as they left it.
 *
 * A file of its own: the grid is a stand-in that changes every line in one
 * event. The real grid takes one event per cell, and 201 of them draw 201
 * lines 201 times.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, cleanup } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/fields')>()),
  LineItemsField: ({ value, onChange }: { value: Array<{ id: string; amount: number }>; onChange: (rows: unknown[]) => void }) => (
    <>
      <output data-testid="amounts">{value.map((r) => r.amount).join(',')}</output>
      {[value.length, 200].map((n) => (
        <button key={n} type="button" onClick={() => onChange(value.map((r, i) => (i < n ? { ...r, amount: 7 } : r)))}>
          {`change ${n}`}
        </button>
      ))}
    </>
  ),
}));

afterEach(cleanup);

const LINES = 201;
const MAX = 200;
const schema = {
  childObject: 'count_line',
  relationshipField: 'count',
  parentObject: 'count',
  parentId: 'c1',
  columns: [{ name: 'amount', label: 'Amount', type: 'number' }],
} as any;

/** A batch door with the server's cap: refused whole, before it writes. */
function setup(language: string) {
  const batchTransaction = vi.fn(async (ops: unknown[]) => {
    if (ops.length > MAX) {
      const body = { error: `Batch too large: ${ops.length} records (max ${MAX})`, code: 'BATCH_TOO_LARGE', count: ops.length, max: MAX };
      throw Object.assign(new Error(body.error), { httpStatus: 400, code: body.code, details: body });
    }
    return { results: ops.map(() => ({})) };
  });
  const ds: any = {
    getObjectSchema: vi.fn().mockResolvedValue(null),
    find: vi.fn(async () => ({ data: Array.from({ length: LINES }, (_, i) => ({ id: `l${i}`, count: 'c1', amount: 1 })) })),
    batchTransaction,
  };
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={ds}><LineItemsPanel schema={schema} /></SchemaRendererProvider>
    </I18nProvider>,
  );
  return { batchTransaction, find: ds.find };
}

async function changeAndSave(lines: number, save: string) {
  fireEvent.click(await screen.findByText(`change ${lines}`));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: save })); });
}

describe('LineItemsPanel: more changed lines than one save takes (#45358)', () => {
  it.each([
    ['en', 'Save', 'This save holds 201 changes, and one save takes at most 200. Nothing was saved, and everything you entered is still here. Undo at least 1 of the changes, save, then make them again.'],
    ['zh-CN', '保存', '这次保存包含 201 处改动，一次最多保存 200 处。什么都没有保存，你填写的内容都还在。请先撤回至少 1 处改动并保存，再补上它们。'],
  ])('%s: is refused as one unit, and the panel says so and keeps every line', async (language, save, sentence) => {
    const { batchTransaction, find } = setup(language);
    await changeAndSave(LINES, save);

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(screen.queryByText(/Batch too large/)).toBeNull();
    // One request with all of them, and none in parts after it.
    expect(batchTransaction.mock.calls.map(([ops]) => ops.length)).toEqual([LINES]);
    expect(find).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('amounts').textContent).toBe(Array(LINES).fill(7).join(','));
    expect((screen.getByRole('button', { name: save }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a save the server crashed on reads in the language of the person (objectstack#46557)', async () => {
    const { batchTransaction } = setup('zh-CN');
    batchTransaction.mockRejectedValueOnce(Object.assign(new Error('Internal server error'), {
      httpStatus: 500,
      code: 'INTERNAL_ERROR',
      details: { error: 'Internal server error', code: 'INTERNAL_ERROR' },
    }));
    await changeAndSave(MAX, '保存');

    expect(await screen.findByText('服务器出错，操作没有完成。请重试；如果仍然失败，请联系管理员。')).toBeTruthy();
    expect(screen.queryByText(/Internal server error/)).toBeNull();
  });

  it('CONTROL: as many changed lines as one save takes are saved', async () => {
    const { batchTransaction, find } = setup('en');
    await changeAndSave(MAX, 'Save');
    await waitFor(() => expect(find).toHaveBeenCalledTimes(2));
    expect(batchTransaction.mock.calls.map(([ops]) => ops.length)).toEqual([MAX]);
    expect(screen.queryByText(/one save takes/)).toBeNull();
  });
});

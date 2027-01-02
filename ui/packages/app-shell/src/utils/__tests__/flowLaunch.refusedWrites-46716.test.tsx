/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46716: a flow whose create step was refused some, or all, of its
 * records answers success, and the person who started it is told how many
 * records are missing and why, beside the success.
 *
 * A `.tsx` file for its project: the `unit` project shares one module graph
 * between files, where the mock of `sonner` can come too late, and the two
 * launch cases below would then read a mock nobody calls.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

import { loadBuiltInLocale } from '@object-ui/i18n';
import { announceFlowRefusedWrites, launchConsoleFlow } from '../flowLaunch';

const t = ((_key: string, opts: Record<string, unknown>) =>
  String(opts.defaultValue).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(opts[name]))) as never;

const DUPLICATE = { code: 'UNIQUE_VIOLATION', message: 'A record with this number already exists.' };
const answer = (refusedWrites: unknown, over: Record<string, unknown> = {}) =>
  ({ success: true, data: { success: true, status: 'completed', refusedWrites, ...over } });

const LABELS: Record<string, string> = { invoice: 'Invoice', invoice_line: 'Invoice line' };
const dataSource = { getObjectSchema: vi.fn(async (name: string) => ({ name, label: LABELS[name] })) };
const objectLabel = (def: { name: string; label: string }) => def.label;
const fieldLabel = (_o: string, _f: string, fallback: string) => fallback;

async function warnings(json: unknown, language = 'en', ctx: Record<string, unknown> = {}) {
  const warning = vi.fn();
  await announceFlowRefusedWrites(json, { t, language, objectLabel, dataSource, ...ctx }, { warning });
  return warning.mock.calls;
}

beforeEach(() => {
  for (const fn of Object.values(toasts)) fn.mockClear();
});

describe('announceFlowRefusedWrites', () => {
  it('says how many records were not created, and that the reason is the first one\'s', async () => {
    expect(await warnings(answer([{ object: 'invoice', total: 5, written: 2, refused: 3, first: DUPLICATE }]))).toEqual([
      ['Records not created (Invoice): 3 of 5', { description: 'The first one: A record with this number already exists.' }],
    ]);
  });

  it('gives the reason as it is when one record was refused', async () => {
    expect(await warnings(answer([{ object: 'invoice', total: 1, written: 0, refused: 1, first: DUPLICATE }]))).toEqual([
      ['Records not created (Invoice): 1 of 1', { description: 'A record with this number already exists.' }],
    ]);
  });

  it('prefers the text marked for the user', async () => {
    const first = { ...DUPLICATE, userMessage: 'This invoice was already sent.' };
    expect((await warnings(answer([{ object: 'invoice', total: 1, written: 0, refused: 1, first }])))[0][1].description)
      .toBe('This invoice was already sent.');
  });

  it('reads a permission denial as the record form does, in the reader\'s language', async () => {
    await loadBuiltInLocale('zh-Hans');
    const first = { code: 'PERMISSION_DENIED', message: 'insert on invoice denied for profile sales' };
    const json = answer([{ object: 'invoice', total: 1, written: 0, refused: 1, first }]);
    expect((await warnings(json))[0][1].description).toBe("You don't have permission to save this record.");
    expect((await warnings(json, 'zh-Hans'))[0][1].description).toBe('您没有权限保存这条记录。');
  });

  it('shows the numbers alone where no refusal carries a code', async () => {
    expect(await warnings(answer([{ object: 'invoice', total: 2, written: 0, refused: 2 }]))).toEqual([['Records not created (Invoice): 2 of 2']]);
  });

  it('warns once per object, and names it', async () => {
    expect((await warnings(answer([
      { object: 'invoice', total: 5, written: 2, refused: 3 },
      { object: 'invoice_line', total: 4, written: 3, refused: 1 },
    ]))).map((c) => c[0])).toEqual(['Records not created (Invoice): 3 of 5', 'Records not created (Invoice line): 1 of 4']);
  });

  it('names the object in the reader\'s language, and by its API name where its label cannot be read', async () => {
    const json = answer([{ object: 'invoice', total: 2, written: 0, refused: 2 }]);
    const translated = (def: { name: string; label: string }) => (def.name === 'invoice' ? '发票' : def.label);
    expect((await warnings(json, 'zh-Hans', { objectLabel: translated }))[0][0]).toBe('Records not created (发票): 2 of 2');
    const failing = { getObjectSchema: async () => { throw new Error('offline'); } };
    for (const source of [failing, {}, undefined]) {
      expect((await warnings(json, 'en', { dataSource: source }))[0][0]).toBe('Records not created (invoice): 2 of 2');
    }
  });

  it('says nothing without the member, and leaves out an entry without its object or its numbers', async () => {
    expect(await warnings(answer(undefined))).toEqual([]);
    expect(await warnings(answer('3'))).toEqual([]);
    expect(await warnings(answer([
      null, {}, { object: 'invoice', total: '5', refused: 3 }, { object: 'invoice', total: 5, refused: 0 }, { total: 5, refused: 3 },
    ]))).toEqual([]);
    expect(await warnings(null)).toEqual([]);
  });
});

describe('launchConsoleFlow', () => {
  const REFUSED = [{ object: 'invoice', total: 2, written: 0, refused: 2, first: DUPLICATE }];
  const launch = (json: unknown, language = 'en') => launchConsoleFlow({
    fetch: vi.fn(async () => new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } })),
    baseUrl: '',
    action: { name: 'make_invoices', type: 'flow', target: 'make_invoices' },
    objectName: 'order',
    recordId: 'o-1',
    triggerParams: {},
    objects: [],
    language,
    droppedFields: { t, fieldLabel, objectLabel, dataSource },
  });

  it('warns beside the flow\'s own success toast', async () => {
    const { judged } = await launch(answer(REFUSED, { successMessage: 'Invoices made' }));
    expect(judged.result.success).toBe(true);
    expect(toasts.success.mock.calls).toEqual([['Invoices made']]);
    await vi.waitFor(() => expect(toasts.warning.mock.calls.map((c) => c[0])).toEqual(['Records not created (Invoice): 2 of 2']));
  });

  it('reads a permission denial in the language it was started in', async () => {
    await loadBuiltInLocale('zh-Hans');
    const first = { code: 'PERMISSION_DENIED', message: 'insert on invoice denied for profile sales' };
    await launch(answer([{ object: 'invoice', total: 1, written: 0, refused: 1, first }]), 'zh-Hans');
    await vi.waitFor(() => expect(toasts.warning.mock.calls.map((c) => c[1].description)).toEqual(['您没有权限保存这条记录。']));
  });

  it('adds nothing to a failed run\'s own message', async () => {
    const { judged } = await launch(answer(REFUSED, { success: false, status: 'failed', error: 'boom' }));
    expect(judged.result.success).toBe(false);
    expect(toasts.warning).not.toHaveBeenCalled();
  });
});

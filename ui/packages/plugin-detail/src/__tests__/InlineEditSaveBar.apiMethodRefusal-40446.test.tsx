/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * objectstack#40446 — an inline save on an object whose API does not serve
 * updates (`enable.apiMethods` leaves `update` out) is answered
 * `405 OBJECT_API_METHOD_NOT_ALLOWED` with an English sentence for developers
 * (`API operation 'update' is not allowed on object 'expense'`). The bar used
 * to show that sentence. It now shows the shared reader's sentence
 * (`apiMethodRefusalMessage`, change `update`) in the user's language, naming
 * the object by its label, and marks no input: the refusal is about the whole
 * object, not a field.
 *
 * Rendered through a REAL `I18nProvider` over the shipped packs.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import * as React from 'react';
import { I18nProvider } from '@object-ui/i18n';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import { InlineEditSaveBar } from '../InlineEditSaveBar';

const RAW = "API operation 'update' is not allowed on object 'expense'";

/** The refusal as the client SDK throws a `405` from a data write. */
function methodRefusal() {
  return Object.assign(new Error(RAW), {
    httpStatus: 405,
    code: 'OBJECT_API_METHOD_NOT_ALLOWED',
    details: { error: RAW, code: 'OBJECT_API_METHOD_NOT_ALLOWED', object: 'expense', allowed: ['get', 'list'] },
  });
}

const expenseDef = { name: 'expense', label: '报销单', fields: { amount: { type: 'number', label: '金额' } } };

function Harness() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button onClick={() => inline.enter('amount')}>edit-enter</button>
      <button onClick={() => inline.setField('amount', 120)}>edit-amount</button>
      <span data-testid="published-hints">{JSON.stringify(inline.fieldErrors)}</span>
    </>
  );
}

function renderAndSave(err: unknown, language: string, saveName: string) {
  const update = vi.fn().mockRejectedValue(err);
  const data = { updated_at: 'v1', amount: 100 };
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <RecordContextProvider objectName="expense" recordId="e1" data={data} objectSchema={expenseDef} dataSource={{ update } as any}>
        <InlineEditProvider canEdit>
          <Harness />
          <InlineEditSaveBar dataSource={{ update }} objectName="expense" recordId="e1" data={data} refresh={vi.fn()} />
        </InlineEditProvider>
      </RecordContextProvider>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByText('edit-enter'));
  fireEvent.click(screen.getByText('edit-amount'));
  fireEvent.click(screen.getByRole('button', { name: saveName }));
  return update;
}

afterEach(cleanup);

describe('InlineEditSaveBar — a save the object API refuses (objectstack#40446)', () => {
  it('zh-CN: shows the localized update sentence naming the object label, not the API sentence', async () => {
    const update = renderAndSave(methodRefusal(), 'zh-CN', '保存');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toContain('这里不能修改报销单记录：应用不允许修改报销单记录。如确需修改，请联系管理员。');
    expect(banner.textContent).not.toContain('API operation');
    // About the whole object: no per-field hint is published.
    expect(JSON.parse(screen.getByTestId('published-hints').textContent || 'null')).toBeNull();
  });

  it('any other refusal keeps its own line', async () => {
    const other = Object.assign(new Error('Something else went wrong'), { httpStatus: 500, code: 'INTERNAL_ERROR' });
    renderAndSave(other, 'en', 'Save');
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toContain('Something else went wrong');
  });
});

describe('InlineEditSaveBar — a save the server crashed on (objectstack#46557)', () => {
  it('zh-CN: shows the shared sentence, not the fixed English phrase, and marks no input', async () => {
    renderAndSave(Object.assign(new Error('Internal server error'), {
      httpStatus: 500,
      code: 'INTERNAL_ERROR',
      details: { error: 'Internal server error', code: 'INTERNAL_ERROR' },
    }), 'zh-CN', '保存');
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toContain('服务器出错，操作没有完成。请重试；如果仍然失败，请联系管理员。');
    expect(banner.textContent).not.toContain('Internal server error');
    expect(JSON.parse(screen.getByTestId('published-hints').textContent || 'null')).toBeNull();
  });
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A resumed flow that could not create some of its records says so
 * (objectstack#46716), beside whatever its answer goes on to show.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// Loaded during collection, not on a case's clock.
import '@objectstack/formula/eval-permissions';
import { I18nProvider } from '@object-ui/react';
import { FlowRunner, type ScreenSpec } from '../FlowRunner';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const FORM: ScreenSpec = { nodeId: 'form', title: 'Your claim', fields: [{ name: 'title', label: 'Title', type: 'text' }] };

/** What the host reads an object's label from. */
const DATA_SOURCE = { getObjectSchema: async (name: string) => ({ name, label: 'Invoice', fields: {} }) };

/** Types an answer into the form, whose resume answers `data`. */
async function answer(data: Record<string, unknown>, language = 'en') {
  const user = userEvent.setup();
  const onComplete = vi.fn();
  const authFetch = vi.fn(async () =>
    new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <FlowRunner state={{ flowName: 'claim', runId: 'run_1', screen: FORM }} authFetch={authFetch} baseUrl="" onClose={vi.fn()} onComplete={onComplete} dataSource={DATA_SOURCE} />
    </I18nProvider>,
  );
  await user.type(screen.getByLabelText(/Title/), 'Train');
  await user.click(screen.getByRole('button', { name: /^(Submit|提交)$/ }));
  return { onComplete };
}

beforeEach(() => vi.clearAllMocks());

const REFUSED = [{
  object: 'invoice', total: 5, written: 2, refused: 3,
  first: { code: 'UNIQUE_VIOLATION', message: 'A record with this number already exists.' },
}];

describe('FlowRunner, when the run could not create some records', () => {
  it('says how many and why, and completes', async () => {
    const { onComplete } = await answer({ success: true, status: 'completed', refusedWrites: REFUSED });
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.warning.mock.calls).toEqual([
      ['Records not created (Invoice): 3 of 5', { description: 'The first one: A record with this number already exists.' }],
    ]);
  });

  it('says it in the reader\'s language', async () => {
    const { onComplete } = await answer({ success: true, status: 'completed', refusedWrites: REFUSED }, 'zh-Hans');
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.warning.mock.calls).toEqual([
      ['有记录未能创建（Invoice）：5 条中的 3 条', { description: '第一条的原因：A record with this number already exists.' }],
    ]);
  });

  it('reads a permission denial in the reader\'s language', async () => {
    const first = { code: 'PERMISSION_DENIED', message: 'insert on invoice denied for profile sales' };
    await answer({ success: true, status: 'completed', refusedWrites: [{ object: 'invoice', total: 1, written: 0, refused: 1, first }] }, 'zh-Hans');
    await waitFor(() => expect(toast.warning.mock.calls.map((c) => c[1].description)).toEqual(['您没有权限保存这条记录。']));
  });

  it('says it beside the notice of a refused end', async () => {
    const { onComplete } = await answer({ success: true, status: 'refused', refusalMessage: 'The order is closed.', refusedWrites: REFUSED });
    await screen.findByText('The order is closed.');
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.success).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('says nothing when every record was created', async () => {
    const { onComplete } = await answer({ success: true, status: 'completed' });
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

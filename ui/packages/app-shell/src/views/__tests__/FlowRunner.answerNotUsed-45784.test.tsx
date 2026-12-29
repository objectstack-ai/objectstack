/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A flow that went on without what was typed says so (objectstack#45784). A
 * dialog opened before the run was restored still shows the form: the run then
 * goes on with the answer it was given before.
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
const NEXT: ScreenSpec = { nodeId: 'next', title: 'Anything else?', fields: [] };

/** Types an answer into the form, whose resume answers `data`. */
async function answer(data: Record<string, unknown>, language = 'en') {
  const user = userEvent.setup();
  const onComplete = vi.fn();
  const authFetch = vi.fn(async () =>
    new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <FlowRunner state={{ flowName: 'claim', runId: 'run_1', screen: FORM }} authFetch={authFetch} baseUrl="" onClose={vi.fn()} onComplete={onComplete} />
    </I18nProvider>,
  );
  await user.type(screen.getByLabelText(/Title/), 'Train');
  await user.click(screen.getByRole('button', { name: /^(Submit|提交)$/ }));
  return { onComplete };
}

beforeEach(() => vi.clearAllMocks());

describe('FlowRunner, when the run used nothing of the answer', () => {
  it('says so, and goes on', async () => {
    const { onComplete } = await answer({ success: true, status: 'completed', unusedAnswer: { variables: ['title'] } });
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(toast.info.mock.calls).toEqual([['The flow went on, but what you entered here was not used.']]);
  });

  it('says so where the flow goes on to another step', async () => {
    await answer({ success: true, status: 'paused', runId: 'run_1', screen: NEXT, unusedAnswer: { variables: ['title'] } });
    await screen.findByText('Anything else?');
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it('says it in the reader\'s language', async () => {
    const { onComplete } = await answer({ success: true, status: 'completed', unusedAnswer: { variables: ['title'] } }, 'zh-Hans');
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(toast.info).toHaveBeenCalledWith('流程已继续，但您在这里填写的内容没有被使用。');
  });

  it('says nothing of an answer that was used', async () => {
    const { onComplete } = await answer({ success: true, status: 'completed' });
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(toast.info).not.toHaveBeenCalled();
  });
});

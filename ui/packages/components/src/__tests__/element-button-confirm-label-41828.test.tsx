/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41828 — an `element:button` whose inline action carries no
 * `label` of its own hands the runner the button's text.
 *
 * The spec makes the inline action's `label` optional because the button
 * supplies its own. The runner titles the confirm dialog, and labels its
 * confirm button, from `ActionDef.label` alone, so without that hand-over a
 * nameless action was confirmed under the host's generic "Confirm Action" /
 * "Continue", and a named one under its machine name (`pause_all`).
 *
 * The confirm rows read what the confirmation handler received: the `title`
 * and `confirmText` the console's `ActionConfirmDialog` draws.
 *
 * The runner names the action by the same `label` in its default success toast
 * (an action with no `successMessage`), so the toast rows read that text for an
 * action that asks nothing first.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import type { ActionContext, ActionDef, ActionResult, ConfirmationHandler, ToastHandler } from '@object-ui/core';
import { ActionProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import '../renderers/basic/elements';

const BUTTON_LABEL = { en: 'Pause all', 'zh-CN': '全部暂停' };
const PAUSE = {
  type: 'api',
  target: '/api/v1/workforce/pause',
  confirmText: { en: 'Every agent stops taking work.', 'zh-CN': '所有智能体将停止接活。' },
};

let api: Mock<(action: ActionDef, ctx: ActionContext) => Promise<ActionResult>>;
let confirm: Mock<ConfirmationHandler>;
let toast: Mock<ToastHandler>;

beforeEach(() => {
  api = vi.fn(async () => ({ success: true }));
  confirm = vi.fn(async () => true);
  toast = vi.fn();
});

/** Draws the button in `language`, presses it and waits for the action to run. */
async function press(language: string, face: string, action: Record<string, unknown>) {
  const C = ComponentRegistry.get('element:button');
  if (!C) throw new Error('element:button not registered');
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ActionProvider handlers={{ api }} onConfirm={confirm} onToast={toast}>
        <C schema={{ type: 'element:button', properties: { label: BUTTON_LABEL, action } } as never} />
      </ActionProvider>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: face }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
}

/** Presses the button and answers the confirm handler's arguments. */
async function confirmCallFor(language: string, face: string, action: Record<string, unknown>) {
  await press(language, face, action);
  expect(confirm).toHaveBeenCalledTimes(1);
  return confirm.mock.calls[0];
}

describe('element:button names an unlabelled inline action by the button (objectstack#41828)', () => {
  it.each([
    ['en', 'Pause all', 'Every agent stops taking work.'],
    ['zh-CN', '全部暂停', '所有智能体将停止接活。'],
  ])('a nameless action is confirmed under the button\'s %s text', async (language, face, message) => {
    expect(await confirmCallFor(language, face, PAUSE)).toEqual([message, { title: face, confirmText: face }]);
  });

  it.each([
    ['en', 'Pause all'],
    ['zh-CN', '全部暂停'],
  ])('a named action shows the button\'s %s text, never its machine name', async (language, face) => {
    const [, options] = await confirmCallFor(language, face, { ...PAUSE, name: 'pause_all' });
    expect(options).toEqual({ title: face, confirmText: face });
  });

  it('a blank label counts as none', async () => {
    const [, options] = await confirmCallFor('en', 'Pause all', { ...PAUSE, label: '' });
    expect(options).toEqual({ title: 'Pause all', confirmText: 'Pause all' });
  });

  it('the runner receives the button\'s text as the label the param dialog is titled from', async () => {
    await confirmCallFor('zh-CN', '全部暂停', PAUSE);
    expect(api.mock.calls[0][0].label).toBe('全部暂停');
  });

  it('CONTROL: the action\'s own label wins over the button\'s text', async () => {
    const [, options] = await confirmCallFor('zh-CN', '全部暂停', {
      ...PAUSE,
      label: { en: 'Pause the workforce', 'zh-CN': '暂停整个团队' },
    });
    expect(options).toEqual({ title: '暂停整个团队', confirmText: '暂停整个团队' });
  });

  // An action with neither `confirmText` nor `successMessage`: the runner's
  // default success toast is the only place the label shows.
  const QUIET = { type: 'api', target: '/api/v1/workforce/pause' };

  it.each([
    ['nameless', 'en', 'Pause all', QUIET, 'Pause all completed'],
    ['nameless', 'zh-CN', '全部暂停', QUIET, '“全部暂停”已完成'],
    ['named', 'en', 'Pause all', { ...QUIET, name: 'pause_all' }, 'Pause all completed'],
    ['named', 'zh-CN', '全部暂停', { ...QUIET, name: 'pause_all' }, '“全部暂停”已完成'],
  ])('a %s action that asks nothing toasts the button\'s %s text', async (_kind, language, face, action, text) => {
    await press(language, face, action);
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    expect(confirm).not.toHaveBeenCalled();
    expect(toast.mock.calls[0][0]).toBe(text);
    expect(toast.mock.calls[0][1]).toEqual(expect.objectContaining({ type: 'success' }));
  });
});

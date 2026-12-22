/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
 * Each row reads what the confirmation handler received: the `title` and
 * `confirmText` the console's `ActionConfirmDialog` draws.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import type { ActionContext, ActionDef, ActionResult, ConfirmationHandler } from '@object-ui/core';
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

beforeEach(() => {
  api = vi.fn(async () => ({ success: true }));
  confirm = vi.fn(async () => true);
});

/** Presses the button drawn in `language` and answers the confirm handler's arguments. */
async function confirmCallFor(
  language: string,
  face: string,
  action: Record<string, unknown>,
) {
  const C = ComponentRegistry.get('element:button');
  if (!C) throw new Error('element:button not registered');
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ActionProvider handlers={{ api }} onConfirm={confirm}>
        <C schema={{ type: 'element:button', properties: { label: BUTTON_LABEL, action } } as never} />
      </ActionProvider>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: face }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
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
});

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41478 — `toast.answerPath` names where a 2xx answer carries the
 * sentence the success toast shows. The sentence is shown as it came; an answer
 * without one leaves the toast its other copy.
 */

import { describe, expect, it, vi } from 'vitest';
import { ActionRunner } from '../ActionRunner';
import type { ActionResult } from '../ActionRunner';

const NOTE = 'They keep admin rights until another owner signs in.';

async function toastFor(result: ActionResult, toast: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const runner = new ActionRunner({});
  const onToast = vi.fn();
  runner.setToastHandler(onToast);
  runner.registerHandler('api', async () => result);
  await runner.execute({ type: 'api', name: 'demote', label: 'Demote', target: '/api/v1/x', toast, ...extra });
  expect(onToast).toHaveBeenCalledTimes(1);
  return onToast.mock.calls[0] as [string, { type: string }];
}

describe('ActionRunner — a success toast that says the answer\'s own sentence (objectstack#41478)', () => {
  it('shows the string at the path, ahead of successMessage', async () => {
    const [message, options] = await toastFor(
      { success: true, data: { access: { notes: [NOTE] } } },
      { answerPath: 'access.notes.0' },
      { successMessage: 'Demoted' },
    );
    expect(message).toBe(NOTE);
    expect(options.type).toBe('success');
  });

  it('shows the sentence as it came: no hole or token in it is filled', async () => {
    const raw = 'Kept {{ result.secret }} ${result.secret} <b>x</b>';
    const [message] = await toastFor({ success: true, data: { note: raw, secret: 's' } }, { answerPath: 'note' });
    expect(message).toBe(raw);
  });

  it.each([
    ['a missing path', { other: NOTE }],
    ['a number', { note: 7 }],
    ['an object', { note: { text: NOTE } }],
    ['null', { note: null }],
    ['a blank string', { note: '  ' }],
    ['no answer at all', undefined],
  ])('keeps successMessage, then the label line, for %s', async (_what, data) => {
    expect((await toastFor({ success: true, data }, { answerPath: 'note' }, { successMessage: 'Demoted' }))[0]).toBe('Demoted');
    expect((await toastFor({ success: true, data }, { answerPath: 'note' }))[0]).toContain('Demote');
  });

  it('reads only an own key', async () => {
    expect((await toastFor({ success: true, data: {} }, { answerPath: 'constructor.name' }, { successMessage: 'Demoted' }))[0]).toBe('Demoted');
  });

  it('leaves a refusal its own sentence', async () => {
    const [message, options] = await toastFor(
      { success: false, error: 'Not allowed', data: { note: NOTE } },
      { answerPath: 'note' },
    );
    expect(message).toBe('Not allowed');
    expect(options.type).toBe('error');
  });
});

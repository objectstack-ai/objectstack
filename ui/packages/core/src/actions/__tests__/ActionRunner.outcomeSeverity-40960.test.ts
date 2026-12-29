/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `ActionSchema.outcomeSeverity` (objectstack#40960, ruling B, record
 * 7636978050): the success toast takes the tone the author declared beside
 * the answered outcome's sentence; an outcome with none, and an action that
 * declares none, stays `success`. Style only: the run is still a success.
 *
 * Every assertion reads what the host's toast handler RECEIVES.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { ActionRunner } from '../ActionRunner';
import type { ActionDef, ActionResult, ToastHandler } from '../ActionRunner';
import { declaredOutcomeSeverity } from '../outcomeSeverity';

/** The webhook test (`sys_webhook.send_test`), as plugin-webhooks declares it. */
const SEND_TEST: ActionDef = {
  type: 'api',
  name: 'send_test',
  outcomeMessages: {
    delivered: 'Test delivered: {{ result.responseCode }}.',
    not_delivered: 'Test not delivered. Reason: {{ result.error }}',
    sending: 'Test sent, no answer yet.',
  },
  outcomeSeverity: { not_delivered: 'error', sending: 'info' },
};

describe('ActionRunner success toast — the tone declared per outcome (objectstack#40960)', () => {
  let runner: ActionRunner;
  let toast: Mock<ToastHandler>;
  let answer: ActionResult;

  beforeEach(() => {
    runner = new ActionRunner();
    toast = vi.fn();
    runner.setToastHandler(toast);
    runner.registerHandler('api', async () => answer);
  });

  /** The one toast the run raised: its text and its type. */
  const raised = () => {
    expect(toast).toHaveBeenCalledTimes(1);
    const [message, options] = toast.mock.calls[0];
    return { message, type: options?.type };
  };

  it('an outcome declared `error` shows its own sentence as an error toast', async () => {
    answer = { success: true, data: { outcome: 'not_delivered', error: 'HTTP 500' } };
    const result = await runner.execute(SEND_TEST);
    expect(raised()).toEqual({ message: 'Test not delivered. Reason: HTTP 500', type: 'error' });
    // Style only: the run itself is still a success.
    expect(result.success).toBe(true);
  });

  it.each([
    ['info', 'sending'],
    ['warning', 'sending'],
    ['success', 'sending'],
  ] as const)('an outcome declared `%s` shows as that type', async (tone, outcome) => {
    answer = { success: true, data: { outcome } };
    await runner.execute({ ...SEND_TEST, outcomeSeverity: { [outcome]: tone } });
    expect(raised().type).toBe(tone);
  });

  it('an outcome the map leaves out stays success', async () => {
    answer = { success: true, data: { outcome: 'delivered', responseCode: 200 } };
    await runner.execute(SEND_TEST);
    expect(raised()).toEqual({ message: 'Test delivered: 200.', type: 'success' });
  });

  it('an action that declares no map stays success, whatever the payload says', async () => {
    answer = { success: true, data: { outcome: 'not_delivered', error: 'HTTP 500', status: 'failed', ok: false } };
    const { outcomeSeverity: _none, ...undeclared } = SEND_TEST;
    await runner.execute(undeclared as ActionDef);
    expect(raised().type).toBe('success');
  });

  it('keeps the Undo affordance on a toned toast — the tone changes the style only', async () => {
    answer = {
      success: true,
      data: { outcome: 'not_delivered', error: 'timeout' },
      undo: { type: 'update', objectName: 'x', recordId: '1', before: {}, after: {} } as never,
    };
    await runner.execute(SEND_TEST);
    const [, options] = toast.mock.calls[0];
    expect(options?.type).toBe('error');
    expect(options?.undo).toBeDefined();
  });

  it('a refusal still takes the error path with its own text, untouched by the map', async () => {
    answer = { success: false, error: 'Webhook is disabled' };
    await runner.execute(SEND_TEST);
    expect(raised()).toEqual({ message: 'Webhook is disabled', type: 'error' });
  });
});

describe('declaredOutcomeSeverity — the outcome name is the one fact it reads', () => {
  it('reads the top-level outcome under the legacy double envelope', () => {
    expect(declaredOutcomeSeverity(SEND_TEST, { success: true, data: { outcome: 'not_delivered' } })).toBe('error');
  });

  it('never infers a tone from other payload fields', () => {
    expect(declaredOutcomeSeverity(SEND_TEST, { error: 'boom', status: 'failed', severity: 'error' })).toBeUndefined();
  });

  it('ignores a value outside the four, which the spec refuses at publish', () => {
    expect(declaredOutcomeSeverity({ outcomeSeverity: { x: 'danger' } as never }, { outcome: 'x' })).toBeUndefined();
  });
});

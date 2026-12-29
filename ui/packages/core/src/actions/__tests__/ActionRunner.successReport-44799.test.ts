/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `ActionContext.reportsSuccess` (objectstack#44799): a caller with a result
 * surface of its own gets the success on `ActionResult.successReport`, in the
 * words and the tone the toast would have had, and no success toast is raised.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { ActionRunner } from '../ActionRunner';
import type { ActionDef, ActionResult, ToastHandler } from '../ActionRunner';

const DELIVER: ActionDef = { type: 'api', name: 'deliver', label: 'Deliver', successMessage: 'Made {{ result.made }}.' };

describe('ActionRunner — a caller that reports the success itself (objectstack#44799)', () => {
  let runner: ActionRunner;
  let toast: Mock<ToastHandler>;
  let answer: ActionResult;

  beforeEach(() => {
    runner = new ActionRunner();
    toast = vi.fn();
    runner.setToastHandler(toast);
    runner.registerHandler('api', async () => ({ ...answer }));
    answer = { success: true, data: { made: 'DO-1' } };
  });

  const report = async (action: ActionDef) =>
    (await runner.execute(action, { reportsSuccess: true })).successReport;

  it('answers the text and the tone the toast has without it', async () => {
    const actions: ActionDef[] = [
      DELIVER,
      { ...DELIVER, toast: { answerPath: 'made' } },
      { ...DELIVER, outcomeMessages: { none: 'Nothing to deliver.' }, outcomeSeverity: { none: 'warning' } },
    ];
    answer = { success: true, data: { made: 'DO-1', outcome: 'none' } };
    for (const action of actions) {
      toast.mockClear();
      const plain = await runner.execute(action);
      const [message, options] = toast.mock.calls[0];
      toast.mockClear();
      expect(await report(action)).toEqual({ kind: 'message', message, tone: options?.type });
      expect(toast).not.toHaveBeenCalled();
      expect(plain.successReport).toBeUndefined();
    }
  });

  it('answers no report where the action has no success copy of its own, or shows none', async () => {
    expect(await report({ ...DELIVER, successMessage: undefined })).toBeUndefined();
    expect(await report({ ...DELIVER, toast: { showOnSuccess: false } })).toBeUndefined();
    answer = { success: true, silent: true };
    expect(await report(DELIVER)).toBeUndefined();
    answer = { success: false, error: 'No stock.' };
    expect(await report(DELIVER)).toBeUndefined();
    expect(toast.mock.calls).toEqual([['No stock.', expect.objectContaining({ type: 'error' })]]);
  });

  it('names the result dialog once the person has closed it, and only when one was shown', async () => {
    const withDialog: ActionDef = { ...DELIVER, resultDialog: { title: 'Made' } };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await report(withDialog)).toBeUndefined();
    const dialog = vi.fn(async () => {});
    runner.setResultDialogHandler(dialog);
    expect(await report(withDialog)).toEqual({ kind: 'resultDialog' });
    expect(dialog).toHaveBeenCalledTimes(1);
  });

  it('leaves a chained action its own toast', async () => {
    await report({ ...DELIVER, chain: [{ type: 'api', name: 'print', successMessage: 'Printed.' }] });
    expect(toast.mock.calls.map(([message]) => message)).toEqual(['Printed.']);
  });
});

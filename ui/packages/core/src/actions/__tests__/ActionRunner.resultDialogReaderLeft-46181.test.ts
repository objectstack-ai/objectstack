// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A reader who opened a record from an action's result stays there: the
 * action leaves out `onSuccess.navigate` and nothing else (objectstack#46181).
 */
import { describe, it, expect, vi } from 'vitest';
import { ActionRunner, type NavigationHandler, type ResultDialogOutcome } from '../ActionRunner';

async function run(outcome: ResultDialogOutcome | undefined) {
  const runner = new ActionRunner({});
  const navigate = vi.fn<NavigationHandler>();
  runner.setNavigationHandler(navigate);
  runner.setResultDialogHandler(async () => outcome);
  runner.registerHandler('make_bills', () => ({ success: true, data: { id: 'b1' } }));
  const result = await runner.execute({
    type: 'make_bills',
    resultDialog: { fields: [{ path: 'id', format: 'text' }] },
    refreshAfter: true,
    onSuccess: { navigate: '/apps/buying/receipt', openIn: 'self' },
  });
  return { navigate, result };
}

describe('ActionRunner - a record opened from the result', () => {
  it('leaves the reader there and still refreshes', async () => {
    const { navigate, result } = await run({ openedRecord: true });
    expect(navigate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: true, reload: true });
  });

  it.each([['says nothing', undefined], ['opened none', { openedRecord: false }]])(
    'goes on when the handler answers that the reader %s',
    async (_what, outcome) => {
      const { navigate, result } = await run(outcome);
      expect(navigate).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ success: true, reload: true });
    },
  );
});

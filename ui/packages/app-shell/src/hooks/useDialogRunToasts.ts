/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useRef } from 'react';
import type { ActionResult, ParamCollectionHandler, ToastHandler } from '@object-ui/core';
import { actionRefusalText } from '../views/actionRefusalText.js';

/**
 * Whether the open param dialog shows `message` for the refused run `result`
 * (objectstack#43605). The dialog draws the run's refusal text
 * (`actionRefusalText`) as the refusal box, or as the marks on the params it
 * names; a toast saying the same sentence repeats it,
 * is announced a second time, and on a phone lies over Confirm. A toast whose
 * sentence the dialog does not draw (an authored `errorMessage`) is kept.
 */
function dialogShowsRefusal(result: ActionResult | undefined, message: string): boolean {
  if (!result || result.success) return false;
  const text = actionRefusalText(result)?.trim();
  return !!text && text === message.trim();
}

type ParamDialogRun = NonNullable<Parameters<ParamCollectionHandler>[3]>;

export interface DialogRunToasts {
  /** Wraps the param dialog's `run`: the error toasts it raises wait for its answer. */
  holdDuring: (run: ParamDialogRun) => ParamDialogRun;
  /** Wraps the host's toasts: an error is held during a dialog run; anything else is raised at once. */
  holdable: (raise: ToastHandler) => ToastHandler;
}

/**
 * A refusal raised while the param dialog runs its action waits for the run's
 * answer: the dialog shows it in its panel, the one place it is announced, so
 * the same sentence gets no toast (objectstack#43605). Every other toast, and a
 * refusal with no dialog on screen, is raised at once.
 *
 * Both runtimes that mount an `ActionParamDialog` for the runner use this one
 * rule: `useConsoleActionRuntime` and the record page (`RecordDetailView`,
 * objectstack#45490).
 */
export function useDialogRunToasts(): DialogRunToasts {
  // The error toasts raised while the open param dialog runs its action;
  // `null` when no dialog run is in flight.
  const held = useRef<Array<{ message: string; raise: () => void }> | null>(null);

  const holdDuring = useCallback((run: ParamDialogRun): ParamDialogRun => async (values) => {
    const own: Array<{ message: string; raise: () => void }> = [];
    held.current = own;
    let result: ActionResult | undefined;
    try {
      result = await run(values);
      return result;
    } finally {
      if (held.current === own) held.current = null;
      for (const toastHeld of own) if (!dialogShowsRefusal(result, toastHeld.message)) toastHeld.raise();
    }
  }, []);

  const holdable = useCallback((raise: ToastHandler): ToastHandler => (message, options) => {
    if (options?.type === 'error' && held.current) {
      // The runner's handle on the toast (objectstack#46050) reaches it once it
      // is raised; one the dialog shows instead is never raised.
      let raised: unknown;
      held.current.push({ message: String(message), raise: () => { raised = raise(message, options); } });
      return () => { if (typeof raised === 'function') raised(); };
    }
    return raise(message, options);
  }, []);

  return { holdDuring, holdable };
}

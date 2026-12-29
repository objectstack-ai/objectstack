/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useRef, useState } from 'react';
import { isSaveAlreadyStored, isSaveNotConfirmed, newRepeatableSave } from '@object-ui/core';
import type { BatchTransactionOptions, RepeatableSave } from '@object-ui/types';
import type { OccBatchOutcome } from './occSave';

/**
 * Where a save stands that was neither simply stored nor refused:
 *
 * - `confirming` — an answer was lost and the server is being asked;
 * - `unconfirmed` — nobody can tell yet. The same save can be sent again, unless
 *   `canAskAgain` is `false`. `refused`: the last attempt was refused, which
 *   does not say what became of the one before it;
 * - `stored` — an earlier attempt is stored without the latest changes.
 */
export type SaveStep =
  | { is: 'confirming' }
  | { is: 'unconfirmed'; canAskAgain: boolean; refused?: boolean }
  | { is: 'stored'; results: any[] | undefined };

/**
 * One save per document on screen, kept until it is confirmed
 * (objectstack#44545), so that a save sent again after its answer was lost is
 * not stored twice, edited in between or not.
 *
 * `document` identifies what is being edited: another document is another save.
 */
export function useRepeatableSave(document: string): {
  /** Where the save stands; `null` when it is stored, or when no attempt of it can be. */
  step: SaveStep | null;
  /** Send the document, handing the data source the save it is an attempt of. */
  attempt: (send: (options: BatchTransactionOptions) => Promise<OccBatchOutcome>) => Promise<OccBatchOutcome>;
  /** The person moved on to the stored version: what they save next is another save. */
  startOver: () => void;
} {
  const current = useRef<{
    document: string;
    save: RepeatableSave;
    /** Asking again with this save can no longer tell. */
    spent: boolean;
    /** The save before this one was spent, and may be stored. */
    afterSpent: boolean;
  } | null>(null);
  const [state, setState] = useState<{ document: string; step: SaveStep } | null>(null);

  const attempt = useCallback(async (send: (options: BatchTransactionOptions) => Promise<OccBatchOutcome>): Promise<OccBatchOutcome> => {
    if (current.current?.document !== document) current.current = { document, save: newRepeatableSave(), spent: false, afterSpent: false };
    // Told to look at the list, the person saves again all the same: a new save.
    if (current.current.spent) current.current = { document, save: newRepeatableSave(), spent: false, afterSpent: true };
    const mine = current.current;
    // What an attempt says that neither stored nor cleared up the one before it.
    const leftOpen = (): { document: string; step: SaveStep } | null => {
      const canAskAgain = mine.save.unconfirmed.length > 0;
      return canAskAgain || mine.afterSpent ? { document, step: { is: 'unconfirmed', canAskAgain, refused: true } } : null;
    };
    const confirming = { document, step: { is: 'confirming' } } as const;
    setState((was) => {
      if (was?.document !== document || was.step.is !== 'unconfirmed') return null;
      return was.step.canAskAgain ? confirming : was;
    });
    try {
      const sent = await send({ save: mine.save, onConfirming: () => setState(confirming) });
      // "Keep editing": nothing of this attempt was stored.
      if (sent.status === 'cancelled') {
        setState(leftOpen());
      } else {
        mine.afterSpent = false;
        setState(null);
      }
      return sent;
    } catch (err) {
      if (isSaveNotConfirmed(err)) {
        const canAskAgain = err.canAskAgain !== false;
        mine.spent = !canAskAgain;
        setState({ document, step: { is: 'unconfirmed', canAskAgain } });
      } else {
        setState(isSaveAlreadyStored(err) ? { document, step: { is: 'stored', results: err.results } } : leftOpen());
      }
      throw err;
    }
  }, [document]);

  const startOver = useCallback(() => {
    current.current = null;
    setState(null);
  }, []);

  return { step: state?.document === document ? state.step : null, attempt, startOver };
}

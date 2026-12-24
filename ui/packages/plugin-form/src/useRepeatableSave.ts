/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useRef, useState } from 'react';
import { isSaveAlreadyStored, isSaveNotConfirmed, newRepeatableSave } from '@object-ui/core';
import type { BatchTransactionOptions, RepeatableSave } from '@object-ui/types';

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
  attempt: <T>(send: (options: BatchTransactionOptions) => Promise<T>) => Promise<T>;
  /** The person moved on to the stored version: what they save next is another save. */
  startOver: () => void;
} {
  const current = useRef<{ document: string; save: RepeatableSave; spent: boolean } | null>(null);
  const [state, setState] = useState<{ document: string; step: SaveStep } | null>(null);

  const attempt = useCallback(async <T,>(send: (options: BatchTransactionOptions) => Promise<T>): Promise<T> => {
    if (current.current?.document !== document) current.current = { document, save: newRepeatableSave(), spent: false };
    // Told to look at the list, the person saves again all the same: a new save.
    if (current.current.spent) current.current = { document, save: newRepeatableSave(), spent: false };
    const mine = current.current;
    // What an attempt says that neither stored nor cleared up the one before it.
    const leftOpen = (): { document: string; step: SaveStep } | null => (mine.save.unconfirmed.length > 0
      ? { document, step: { is: 'unconfirmed', canAskAgain: true, refused: true } }
      : null);
    const confirming = { document, step: { is: 'confirming' } } as const;
    setState((was) => (was?.document === document && was.step.is === 'unconfirmed' && was.step.canAskAgain ? confirming : null));
    try {
      const sent = await send({ save: mine.save, onConfirming: () => setState(confirming) });
      setState(leftOpen());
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

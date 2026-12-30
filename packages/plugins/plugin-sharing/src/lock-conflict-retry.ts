// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The pass that follows the write of a sharing rule is sent again when the database refused
 * it because of another transaction. The write has committed by then, so nobody else can
 * send it again.
 */

import { openTransactionKind } from '@objectstack/objectql';
import { isLockConflict } from './unit-rule-pass.js';

/** How often {@link againOnLockConflict} runs its body in all. */
export const LOCK_CONFLICT_TRIES = 3;
/** The wait before the second try; each later one waits that much longer. */
const PAUSE_MS = 50;

/**
 * Run `body`, and again while the database refuses it with an error it calls repeatable
 * (`isLockConflict`), {@link LOCK_CONFLICT_TRIES} times in all. What the last try fails with is
 * thrown. ⛔ Never again inside an open transaction: that one is its owner's to send again.
 */
export async function againOnLockConflict(engine: unknown, body: () => Promise<void>): Promise<void> {
  for (let tried = 1; ; tried += 1) {
    try {
      await body();
      return;
    } catch (error) {
      // A pass that could not confirm its grants says why in its cause (`rule-pass-second-reading.ts`).
      const refused = isLockConflict(error) || isLockConflict((error as { cause?: unknown } | null)?.cause);
      if (!refused || tried >= LOCK_CONFLICT_TRIES || openTransactionKind(engine) !== 'none') throw error;
      await new Promise((resolve) => { setTimeout(resolve, tried * PAUSE_MS); });
    }
  }
}

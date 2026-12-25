/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a person reads when a save of several records was not simply stored or
 * refused for its content (objectstack#44545): nobody can tell yet, an earlier
 * attempt is stored, others are saving, or it is too much for one save.
 */

import { isSaveAlreadyStored, isSaveNotConfirmed } from '@object-ui/core';
import { saveTooLargeMessage } from './saveTooLarge.js';

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

/** The English of each sentence, for a `t` that has no pack loaded. */
const EN = {
  unconfirmed:
    'The connection was lost, so it is not known yet whether this was saved. Everything you entered is still here. Press "{{button}}": if it was not saved, it will be saved now. It will not be saved twice.',
  unconfirmedList:
    'The connection was lost, so it is not known whether this was saved. Check the list before you try again.',
  alreadySaved:
    'This was already saved, without your latest changes. Note them down, then open the saved version and enter them again there.',
  busy: 'Others are saving, so this was not saved. Please try again in a moment.',
  interrupted: 'The save was interrupted, so this was not saved. Please try again.',
  tooLarge: 'Too large to save in one go, so this was not saved. Save it with fewer lines, then add the rest.',
} as const;

function sentenceOf(err: unknown, inForm: boolean): keyof typeof EN | null {
  if (isSaveNotConfirmed(err)) return inForm && err.canAskAgain !== false ? 'unconfirmed' : 'unconfirmedList';
  if (isSaveAlreadyStored(err)) return 'alreadySaved';
  switch ((err as { code?: unknown } | null | undefined)?.code) {
    // From a server that does not store one save per key: nothing to ask again.
    case 'ERR_TRANSACTION_OUTCOME_UNKNOWN':
      return 'unconfirmedList';
    case 'ERR_TRANSACTION_BUSY':
      return 'busy';
    case 'ERR_TRANSACTION_ENDED':
      return 'interrupted';
    case 'ERR_TRANSACTION_TIME_LIMIT':
    case 'BATCH_TOO_LARGE':
      return 'tooLarge';
    default:
      return null;
  }
}

/**
 * The sentence for one of the outcomes above, or `null` for any other failure.
 *
 * `inForm`: the surface kept what was entered and offers "Check again", which
 * sends the same save. A surface that did not says to look at the list.
 */
export function saveOutcomeMessage(
  err: unknown,
  t: TranslateFn,
  { inForm = false }: { inForm?: boolean } = {},
): string | null {
  // The server's own numbers, where it named them, say more than `tooLarge`.
  const tooManyChanges = saveTooLargeMessage(err, t);
  if (tooManyChanges) return tooManyChanges;
  const sentence = sentenceOf(err, inForm);
  if (!sentence) return null;
  return t(`form.saveOutcome.${sentence}`, {
    ...(sentence === 'unconfirmed' ? { button: t('form.saveOutcome.checkAgain', { defaultValue: 'Check again' }) } : {}),
    defaultValue: EN[sentence],
  });
}

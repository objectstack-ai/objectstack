/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * "This save holds more changes than one save takes" (objectstack#45358): the
 * one reader of that answer, and the one sentence every surface that saves a
 * record together with its lines says for it.
 *
 * Such a save is one `POST /batch`: all of it lands, or none of it does. The
 * server caps its operations and refuses a larger one whole, before it writes
 * anything (`400 BATCH_TOO_LARGE`, with the `count` it was sent and the `max`
 * it takes). ⛔ Never answer it by sending the operations in parts: a part
 * refused after another landed leaves half a document (ADR-0119, D4-R3).
 */

import type { TranslateFn } from '@object-ui/i18n';
import { errorCodeIs } from '@object-ui/types';

/** The ADR-0112 code of the refusal. */
const BATCH_TOO_LARGE = 'BATCH_TOO_LARGE';

/** The English of the sentence, for a `t` that has no pack loaded. */
const TOO_LARGE_EN =
  'This save holds {{changes}} changes, and one save takes at most {{max}}. Nothing was saved, and everything you entered is still here. Undo at least {{over}} of the changes, save, then make them again.';

/**
 * The sentence a person reads when their save was refused for its size, or
 * `null` when the failure is anything else and the surface says what it says
 * today.
 *
 * Both numbers are the server's own: the cap is its configuration, so none is
 * written down here. They are read from the refusal body, which the client
 * parks under `details`; a refusal that names no numbers answers `null`.
 */
export function saveTooLargeMessage(err: unknown, t: TranslateFn): string | null {
  if (!err || typeof err !== 'object') return null;
  const { details } = err as { details?: unknown };
  if (!errorCodeIs(err, BATCH_TOO_LARGE) && !errorCodeIs(details, BATCH_TOO_LARGE)) return null;
  const { count, max } = (details ?? {}) as { count?: unknown; max?: unknown };
  if (typeof count !== 'number' || typeof max !== 'number' || !(count > max)) return null;
  return t('form.saveTooLarge', { changes: count, max, over: count - max, defaultValue: TOO_LARGE_EN });
}

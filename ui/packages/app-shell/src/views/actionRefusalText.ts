/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ActionResult } from '@object-ui/core';

/**
 * The refusal a failed run reports, as the text the param dialog shows.
 *
 * The producer-marked `userMessage` comes first: it is written for the person,
 * in their language, and it is what the runner's toast shows for the same
 * refusal. Unmarked, the run's `error` is shown. That is declared a string,
 * but a handler bug can leak the server's `{ code, message }` object through
 * it; the runner's toast reads its `message` for the same reason, and an
 * object handed to React as a child would crash the page. `null` = the run
 * said nothing (a handler that opened its own dialog for the refusal).
 *
 * Its own module because the console runtime, which draws with the frame,
 * asks it too (which toast repeats the dialog), and the dialog loads later.
 */
export function actionRefusalText(result: ActionResult): string | null {
  if (typeof result.userMessage === 'string' && result.userMessage.trim()) return result.userMessage;
  const raw: unknown = result.error;
  if (typeof raw === 'string') return raw || null;
  const nested = (raw as { message?: unknown } | null | undefined)?.message;
  return typeof nested === 'string' && nested ? nested : null;
}

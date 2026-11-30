/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Which answer the Continue control (`ContinueTurnButton`) sits under. */
import type { ChatbotEnhancedMessage } from './types';

/** The answer that draws Continue, and the turn a resume names. */
export interface ResumableTurn {
  messageId: string;
  turnId: string;
  resumesLeft: number;
}

/**
 * The answer Continue sits under, or `undefined` when none may be carried on.
 *
 * Only the conversation's last message qualifies, and only when it is an
 * answer that has finished streaming and whose turn end says the server would
 * accept a resume with resumes left. A message sent after the answer makes it
 * no longer the last one, so the control goes away with it.
 */
export function resumableTurnOf(messages: readonly ChatbotEnhancedMessage[]): ResumableTurn | undefined {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant' || last.streaming) return undefined;
  const end = last.turnEnd;
  if (!end || !end.resumable || end.resumesLeft < 1) return undefined;
  return { messageId: last.id, turnId: end.turnId, resumesLeft: end.resumesLeft };
}

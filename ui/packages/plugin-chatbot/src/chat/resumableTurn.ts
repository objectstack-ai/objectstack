/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
 * no longer the last one, so the control goes away with it. Nor does an answer
 * the person stopped: a stopped turn never runs again, and after Continue and
 * Stop the turn end on it is still the one from before the Continue.
 */
export function resumableTurnOf(messages: readonly ChatbotEnhancedMessage[]): ResumableTurn | undefined {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant' || last.streaming || last.stopped) return undefined;
  const end = last.turnEnd;
  if (!end || !end.resumable || end.resumesLeft < 1) return undefined;
  return { messageId: last.id, turnId: end.turnId, resumesLeft: end.resumesLeft };
}

/**
 * The turn end reason the server writes when a turn's AI credits ran out
 * (cloud#5048): the answer is the wrap-up it wrote with what was left, and it
 * is never resumable.
 */
export const CREDIT_EXHAUSTED_TURN_END = 'credit_exhausted';

/**
 * Whether the conversation's last message is a finished answer whose turn the
 * server ended because the AI credits ran out (objectstack#41633). A message
 * sent after it makes it no longer the last one, so the notice goes with it.
 */
export function lastAnswerEndedOnCredits(messages: readonly ChatbotEnhancedMessage[]): boolean {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant' || last.streaming) return false;
  return last.turnEnd?.reason === CREDIT_EXHAUSTED_TURN_END;
}

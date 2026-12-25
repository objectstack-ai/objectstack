/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { TURN_END_PART_TYPE } from '@objectstack/spec/ai';
import { answerWords, type StoredMessage } from './stoppedTurn';

/** A message of the chat runtime's thread, as far as a rerun reads it. */
type ThreadMessage = StoredMessage & { id: string; role: string };

/** A Retry or Regenerate of a turn that has more than one answer. */
export interface TurnRerun<M> {
  /** The question: the request ends on it, whatever the turn answered since. */
  questionId: string;
  /** What stays on the screen meanwhile: the thread without the answer that is asked for again. */
  thread: M[];
}

/**
 * objectstack#44342 — a Retry or Regenerate of a turn that was carried on. The
 * server knows the turn and answers with its LAST answer alone, and only when
 * the request ends on the question. The turn's earlier answers therefore stay
 * on the screen, and are left out of what is sent. `undefined` for a turn with
 * one answer: the chat runtime's own `regenerate` drops that one and is right.
 *
 * The answers are either messages of their own, as the store draws them, or one
 * message in which a turn end stands between them, as a resume streams them.
 * `awaitsResumed`: the last answer is the one a resume carried on, and that
 * resume has shown no text, so that answer is an earlier one too.
 */
export function rerunOf<M extends ThreadMessage>(messages: readonly M[], awaitsResumed: boolean): TurnRerun<M> | undefined {
  const asked = messages.map((message) => message.role).lastIndexOf('user');
  const last = messages[messages.length - 1];
  if (asked < 0 || last?.role !== 'assistant') return undefined;
  const text = last.parts.map((part) => part.type).lastIndexOf('text');
  const closed = last.parts.slice(0, Math.max(text, 0)).map((part) => part.type).lastIndexOf(TURN_END_PART_TYPE);
  const earlier: M[] =
    closed >= 0 ? [{ ...last, parts: last.parts.slice(0, closed + 1) }] : awaitsResumed ? [last] : [];
  const thread = [...messages.slice(0, -1), ...earlier];
  return thread.length > asked + 1 ? { questionId: messages[asked].id, thread } : undefined;
}

/**
 * Whether the answer a rerun gave is one that stayed on the screen: the resume
 * stored none, so the turn's last answer is still the earlier one.
 */
export function repeatsKeptAnswer(rerun: TurnRerun<ThreadMessage>, answer: StoredMessage | undefined): boolean {
  const words = answer ? answerWords([answer]) : '';
  return words !== '' && answerWords(rerun.thread).endsWith(words);
}

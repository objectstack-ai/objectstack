/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40245 — this chat asks for every round's text as the model
 * writes it (`streamRounds`), so a remark before a tool call ("let me check")
 * is first drawn as if it were the answer. Once the server marks it
 * (`isRoundNarrationPart`), it is activity: drawn with the turn's steps, not
 * in the answer, and never sent back to the agent.
 */
import { isRoundNarrationPart } from '@objectstack/spec/ai';

/** The narrations of a message, in order, blank ones left out; `undefined` when none. */
export function extractNarration(parts: readonly { text?: string }[]): string[] | undefined {
  const notes = parts
    .filter(isRoundNarrationPart)
    .map((part) => (part.text ?? '').trim())
    .filter((text) => text.length > 0);
  return notes.length > 0 ? notes : undefined;
}

/** `messages` as they are sent to the agent: with no narration part. */
export function withoutNarration<M extends object>(messages: M[]): M[] {
  return messages.map((message) => {
    const { parts } = message as { parts?: unknown };
    if (!Array.isArray(parts) || !parts.some(isRoundNarrationPart)) return message;
    return { ...message, parts: parts.filter((part) => !isRoundNarrationPart(part)) };
  });
}

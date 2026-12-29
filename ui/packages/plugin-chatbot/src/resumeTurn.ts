/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { isToolUIPart, type UIMessage } from 'ai';

/**
 * The request options that carry a stopped turn on (`AiChatRequestSchema.resume`
 * in `@objectstack/spec/api`).
 *
 * Passed as the options of the chat runtime's `sendMessage` with NO message:
 * the runtime then sends the conversation as it stands, adds no user message,
 * and streams the answer into the last assistant message, which is the answer
 * the turn end sat under. The body rides through `withTurnId`, which spreads a
 * request's own body into what it sends, so the server receives
 * `resume: { turnId }` beside the usual `messages` and `messageId` (the
 * answer's id), and no top-level `turnId`: a resume names its turn itself.
 * The answer stays one message only when the resume stream's `start` chunk
 * carries that `messageId` or none (the contract on
 * `AiChatRequestSchema.resume`).
 */
export function resumeTurnRequest(turnId: string): { body: { resume: { turnId: string } } } {
  return { body: { resume: { turnId } } };
}

/**
 * The message the chat runtime's send-with-no-message writes into, by the
 * runtime's own rule (`ai` 7.0.118, `AbstractChat.sendMessage` with no
 * message): the newest assistant message holding a tool part in state
 * `approval-responded`, else the last message. That send exists to carry an
 * answered approval on, so an earlier answer that still holds one wins over
 * the last answer.
 *
 * The runtime also prefers an approval answered in this session whose request
 * failed (a private field); that answer holds an `approval-responded` part, so
 * the scan here finds it too.
 */
export function noMessageSendTarget(messages: readonly UIMessage[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === 'assistant' && message.parts.some((part) => isToolUIPart(part) && part.state === 'approval-responded')) {
      return message.id;
    }
  }
  return messages[messages.length - 1]?.id;
}

/**
 * Whether a resume sent now would carry on the conversation's last answer, the
 * one the Continue control sits under. It would not while an earlier answer
 * holds an answered approval (restored history keeps that state on purpose):
 * the runtime would address that earlier answer as `messageId` and stream the
 * rest into it. The hook offers no resume then, so no Continue is drawn.
 */
export function resumeAddressesLastAnswer(messages: readonly UIMessage[]): boolean {
  const last = messages[messages.length - 1];
  return last?.role === 'assistant' && noMessageSendTarget(messages) === last.id;
}

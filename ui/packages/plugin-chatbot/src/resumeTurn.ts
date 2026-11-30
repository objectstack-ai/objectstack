/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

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

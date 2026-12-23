// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';

/**
 * The conversation window — from which message on the assistant sees a
 * conversation directly, when a chat turn cut the history before it.
 *
 * ## One shape, two places
 *
 * - **The chat stream.** One UI-message-stream data part named
 *   {@link CONVERSATION_WINDOW_PART_TYPE} whose `data` is a
 *   {@link ConversationWindowSchema} object, sent only by a turn that cut
 *   history. `firstMessageId` is the `id` the client gave that message in the
 *   turn's request.
 * - **The read of one conversation**, `GET /api/v1/ai/conversations/:id`, as
 *   `AiConversationSchema.conversationWindow`, so a reloaded conversation
 *   still says it. `firstMessageId` is the `id` the stored row of that message
 *   carries in the same answer's `messages`.
 *
 * Both are absent when nothing was cut, and absent is the only spelling of
 * that: neither place carries `null` or an empty object.
 *
 * ## Who writes it, who reads it
 *
 * - **Producer:** the host that runs the chat turn and serves the conversation
 *   routes. It alone decides where the window starts; this shape states
 *   neither the size of the window nor how it is counted.
 * - **Reader:** the console's chat, which marks the start above the named
 *   message. A reader that finds no message with that id marks nothing, and
 *   the conversation is drawn as it is without a window. The same goes for a
 *   value this schema refuses.
 *
 * Declared ahead of both: no host sends the part or the field yet, and the
 * console does not read them yet.
 *
 * ## What the id names
 *
 * The first message the assistant sees, whatever its role. The store may keep
 * one answer as several rows, so on the read it can name a `tool` row or a
 * later row of an answer; a reader that folds rows into one message looks for
 * the id among the rows it folded, not only among the ids it kept.
 */

/**
 * The stream part name the conversation window rides, as a UI-message-stream
 * custom data-part name (the precedent is `TURN_END_PART_TYPE`). The producer
 * and every surface that reads the window select the part by exactly this
 * string.
 */
export const CONVERSATION_WINDOW_PART_TYPE = 'data-conversation-window';

/** From which message on the assistant sees the conversation directly. */
export const ConversationWindowSchema = lazySchema(() => strictObject(
  {
    surface: 'a conversation window',
    history: 'Declared closed from its first day: an unrecognized key is refused, never dropped.',
  },
  {
    firstMessageId: z.string().min(1).describe(
      'The id of the first message the assistant sees directly, whatever its role; it does not see the messages '
      + 'before it directly. In the streamed part it is the id the client gave the message; on '
      + '`GET /api/v1/ai/conversations/:id` it is the stored row\'s. A reader whose message list has no such id '
      + 'marks nothing',
    ),
  },
));

export type ConversationWindow = z.input<typeof ConversationWindowSchema>;

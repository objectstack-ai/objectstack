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
 *   {@link ConversationWindowSchema} object, sent once by a turn that cut
 *   history, after the stream's `start` and before any model output, so a
 *   stream closed early still carried it.
 * - **The read of one conversation**, `GET /api/v1/ai/conversations/:id`, as
 *   `AiConversationSchema.conversationWindow`, so a reloaded conversation
 *   still says it.
 *
 * Neither place carries `null` or an empty object: no window is no part and
 * no key.
 *
 * ## Which window counts
 *
 * A conversation has one window, and the newest turn that ran decides it, in
 * both places alike:
 *
 * - **It cut history:** its window replaces the earlier one.
 * - **It cut nothing:** it sends no part, the earlier window goes away, and
 *   the read then carries no `conversationWindow`.
 *
 * A resume that runs counts as a turn that ran. A request that ran nothing (a
 * replay by its `turnId`, a resume held by a stop) sends no part and changes
 * nothing, on the read either.
 *
 * A stream without the part tells the two apart by its turn end
 * (`TurnEndSchema`):
 *
 * - **A turn end that is not `stopped`:** the turn ran, and the reader removes
 *   its mark.
 * - **A `stopped` turn end:** nothing ran, and the reader keeps its mark.
 * - **No turn end:** the stream does not say; it can be a replay, or a turn
 *   whose stream broke off or was closed by the person's stop. The reader keeps
 *   its mark until the read decides (below).
 *
 * ## From when the read says it
 *
 * The read carries a turn's window, or its absence:
 *
 * - no later than that turn's end is sent on the stream;
 * - for a stopped turn, no later than its stopped end is stored;
 * - for any turn, one whose stream broke off too, no later than the read's
 *   `messages` hold that turn's end (`AiConversationMessageSchema.turnEnd`).
 *
 * A turn can run again under its id when it already has a stored end: a resume
 * that runs does so, and a request sent again with the same `turnId` that runs.
 * The end meant here is then the one THIS run gives the turn. Until it is
 * stored, `messages` can still hold the end of the earlier run.
 *
 * Before those points it may still say what held before the turn: the store can
 * be behind the stream, most of all right after a stop. So a reader may keep
 * what a turn's stream said until a read holds that turn's end, or the end of a
 * turn it sent later, and then take what that read says. The console does. An
 * end the turn already had when the request was sent does not count, nor does
 * one equal to it, which a reader cannot tell from it. The console knows an
 * earlier end only when its thread or a read showed it before the request was
 * sent; one it never saw counts as new. When no read ever holds an end that
 * counts, the stream's word, the newest there is, stays until the next turn
 * says it anew or the conversation is opened again.
 *
 * ## What the id names
 *
 * The first message the assistant sees, whatever its role.
 *
 * - **In the stream** it is the `id` the client gave that message in the
 *   turn's request. When the client gave it none, the turn sends no part, and
 *   the start shows again from the next read.
 * - **On the read** it is the `id` of that message's stored row in the same
 *   answer's `messages`. A producer that sends `conversationWindow` puts a
 *   string `id` on every row of `messages`, and the reader compares strings.
 *
 * The store may keep one answer as several rows, so on the read the id can
 * name a `tool` row or a later row of an answer. A reader that folds rows into
 * one message marks the start above the drawn message that holds the row.
 *
 * ## Who writes it, who reads it
 *
 * - **Producer:** the host that runs the chat turn and serves the conversation
 *   routes. It alone decides where the window starts; this shape states
 *   neither the size of the window nor how it is counted.
 * - **Reader:** the console's chat, which marks the start above the named
 *   message. It parses the field on its own, not with the whole conversation,
 *   so a window this schema refuses costs it the mark only. The same goes for
 *   an id that no message has: nothing is marked.
 *
 * The console reads both places. No host sends the part or the field yet.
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
      + 'before it directly. In the streamed part it is the id the client gave the message, and a turn whose first '
      + 'seen message came without one sends no part. On `GET /api/v1/ai/conversations/:id` it is the string `id` '
      + 'of the stored row in `messages`; when a reader drew that row as part of a message, the start is above that '
      + 'message. A reader that finds no such id marks nothing',
    ),
  },
));

export type ConversationWindow = z.input<typeof ConversationWindowSchema>;

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';

/**
 * The turn end — why an ask turn stopped, and whether the person may ask the
 * server to carry the same turn on from where it stopped.
 *
 * ## Who writes it, who reads it
 *
 * - **Producer:** the host that runs the ask turn. At the end of a streamed
 *   turn, before the stream's `finish`, it sends one UI-message-stream data
 *   part named {@link TURN_END_PART_TYPE} whose `data` is a
 *   {@link TurnEndSchema} object. It stores the same object with the turn's
 *   last message, and the conversation routes return it there as
 *   `AiConversationMessageSchema.turnEnd`, so a reloaded conversation knows
 *   it too. A turn replayed by its `turnId` (nothing ran) sends none, except
 *   a stopped turn (below).
 * - **A stopped turn.** The person's stop (the stop route,
 *   `StopAiTurnResponseSchema`) closes the stream the turn was running on,
 *   so the request that ran the turn never carries its end: the host stores
 *   the turn end with `stopped: true` and `resumable: false` all the same, on
 *   the turn's last stored message whatever its role (the person's own
 *   message, when no round was stored before the stop), so the stored field
 *   says it. A stopped turn never runs again: a later request naming it, by
 *   its `turnId` or by `resume.turnId`, runs nothing, and its stream sends
 *   this part with the stored stopped end, then `finish` (the rules are the
 *   stop route's, `ai-turn-stop.zod.ts`).
 * - **Reader:** the console's chat (`extractTurnEnd` in
 *   `@object-ui/plugin-chatbot`). It reads the part, or the stored field,
 *   through this schema; one the schema refuses is no turn end at all, and the
 *   answer renders as it does without one.
 *
 * ## What the chat does with it
 *
 * Under the conversation's last answer, while nothing is streaming, the chat
 * offers a Continue control when `resumable` is `true` and `resumesLeft` is
 * above zero. Pressing it sends a chat request carrying
 * `resume: { turnId }` (`AiChatRequestSchema.resume`) and no new user message;
 * the server rebuilds the stopped turn from what it stored and streams the
 * rest of the answer into the same turn. The request carries no top-level
 * `turnId` (a resume names its turn itself), and its `messageId` is the
 * answer's id: the resume stream's `start` chunk carries that id or none, or
 * the chat draws the rest as a second answer. Whether a turn may be resumed
 * is the server's decision alone: the chat never infers it from `reason`, and
 * the server refuses a resume it did not offer, except one that names a
 * stopped turn: that resume is held, not refused, and answers the stopped
 * turn's end as above.
 */

/**
 * The stream part name the turn end rides, as a UI-message-stream custom
 * data-part name (the precedent is `DRAFT_REVIEW_PART_TYPE`). The producer and
 * every surface that reads the turn end select the part by exactly this
 * string.
 */
export const TURN_END_PART_TYPE = 'data-turn-end';

/** Why one ask turn ended, and whether it may be carried on. */
export const TurnEndSchema = lazySchema(() => strictObject(
  {
    surface: 'a turn end',
    history: 'Declared closed from its first day: an unrecognized key is refused, never dropped.',
    aliases: {
      canResume: 'resumable',
      remainingResumes: 'resumesLeft',
    },
  },
  {
    reason: z.string().min(1).describe(
      'Why the turn ended, in the producer\'s own words: `answered` when the model ended it, `tool_ended` when a tool '
      + 'did, the limit that sent it to a wrap-up answer (`time_limit`, `token_budget`, `max_iterations`, …), or the '
      + 'kind of refusal that stopped it. Informational: the chat decides nothing from it',
    ),
    wrapUp: z.boolean().describe(
      '`true` when the answer is the wrap-up the turn gave on reaching a limit, written from what the turn had read '
      + 'so far, rather than an answer the model finished on its own',
    ),
    resumable: z.boolean().describe(
      'The server\'s verdict that a resume of this turn would be accepted now. The chat offers Continue only when it '
      + 'is `true` and `resumesLeft` is above zero',
    ),
    resumesLeft: z.number().int().min(0).describe(
      'How many more times this turn may be resumed; `0` once none are left',
    ),
    turnId: z.string().min(1).describe(
      'The turn this end belongs to: the `turnId` a resume names in `AiChatRequestSchema.resume.turnId`',
    ),
    stopped: z.boolean().optional().describe(
      '`true` when the person stopped the turn (`POST /api/v1/ai/conversations/:id/turns/:turnId/stop`, '
      + '`StopAiTurnResponseSchema`): the server ended it before its next round and stored no answer that arrived '
      + 'after the stop. A stopped turn is never run again, so its end carries `resumable: false`. Stored on the '
      + 'turn\'s last stored message whatever its role, which is the person\'s own message when the stop came before '
      + 'any round was stored. The chat labels the turn Stopped, and says that writes already made are not undone. '
      + 'Absent reads as `false`',
    ),
  },
));

export type TurnEnd = z.input<typeof TurnEndSchema>;
export type TurnEndParsed = z.infer<typeof TurnEndSchema>;

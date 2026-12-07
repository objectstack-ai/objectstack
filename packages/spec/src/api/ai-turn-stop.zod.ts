// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { ApiErrorSchema } from './contract.zod';
import { StandardErrorCode } from './errors.zod';

/**
 * The stop of a chat turn: the explicit request the person's Stop sends, so
 * the server ends the turn instead of running it on after the stream closed.
 *
 * | Method | Path | Request | `data` on success |
 * |:--|:--|:--|:--|
 * | POST | `/api/v1/ai/conversations/:id/turns/:turnId/stop` | none | {@link StopAiTurnResponseSchema} |
 *
 * `:id` is the conversation the chat request named (`AiChatRequestSchema`'s
 * `conversationId`) and `:turnId` the turn it ran: the request's `turnId`, or
 * `resume.turnId` on a resume. The route reads no body and no query
 * parameter.
 *
 * ## What the stop means
 *
 * Closing the stream alone tells the server nothing: the turn runs its
 * remaining rounds, stores them and draws on the caller's AI allowance. A stop
 * makes the server hold the turn as stopped by the person: a running turn ends
 * before its next model round or tool batch, an answer that arrives after the
 * stop is not stored, and at most the round already in flight is spent. Writes
 * the turn already made are not undone. The server records the stop on the
 * turn's end (`TurnEndSchema.stopped`), so a reloaded conversation still shows
 * the turn as stopped.
 *
 * ## Idempotent, and safe to race the turn
 *
 * The console sends the stop the moment Stop is pressed, before it closes the
 * stream, so the stop can reach the server before the turn's chat request
 * does. The answer is `200` in every case the caller may stop, with
 * {@link AiTurnStopOutcomeSchema} saying which held: a turn the server had not
 * started yet is held stopped and does not run when its request arrives; a
 * repeated stop changes nothing; a turn that had already ended keeps what it
 * stored. A caller never needs to retry a stop on an outcome.
 *
 * ## Producer and reader
 *
 * Like the other `/api/v1/ai/**` shapes in `protocol.zod.ts`, this describes
 * the wire, not a route this repo serves: the producer is the cloud AI service
 * (`service-ai`), which owns the agent loop the stop ends. The reader is the
 * console's chat (`useObjectChat` in `@object-ui/plugin-chatbot`). The success
 * body is the platform envelope `{ success: true, data }` and
 * {@link StopAiTurnResponseSchema} is its `data`. A failure body is
 * `{ success: false, error }` with `error` an {@link AiTurnStopErrorSchema}. The
 * framework door answers ahead of the handler, with no `details`: 401
 * UNAUTHENTICATED for a caller with no session, 501 NOT_IMPLEMENTED when the
 * deployment serves no AI, and 503 SERVICE_UNAVAILABLE before the AI routes are
 * published.
 *
 * The stop is the conversation owner's own, as the other turn routes are: a
 * conversation that is not the caller's answers 403, and one that does not
 * exist answers 404.
 */

/**
 * Which case held when the stop arrived. Every outcome is a success: the turn
 * is not running after it.
 */
export const AiTurnStopOutcomeSchema = lazySchema(() => z.enum(['stopped', 'already_stopped', 'already_ended']).describe(
  '`stopped` — this request stopped the turn: a running turn ends before its next round, and a turn the server has '
  + 'not started yet does not run when its request arrives. `already_stopped` — an earlier stop of the same turn '
  + 'did; nothing changed. `already_ended` — the turn had ended before the stop arrived; what it stored stands',
));

/** `POST /api/v1/ai/conversations/:id/turns/:turnId/stop`. */
export const StopAiTurnResponseSchema = lazySchema(() => z.object({
  conversationId: z.string().describe('The conversation of the stopped turn'),
  turnId: z.string().describe('The stopped turn'),
  outcome: AiTurnStopOutcomeSchema.describe('Which case held when the stop arrived'),
}));

/**
 * The `error.code` vocabulary of the stop route: the handler's codes and the
 * framework door's (UNAUTHENTICATED, NOT_IMPLEMENTED, SERVICE_UNAVAILABLE).
 * VALIDATION_ERROR answers a query parameter, since the route declares none.
 */
export const AiTurnStopErrorCodeSchema = lazySchema(() => StandardErrorCode.extract([
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'VALIDATION_ERROR',
  'RESOURCE_NOT_FOUND',
  'INTERNAL_ERROR',
  'NOT_IMPLEMENTED',
  'SERVICE_UNAVAILABLE',
]));

/** The `error` of a stop route failure. */
export const AiTurnStopErrorSchema = lazySchema(() => ApiErrorSchema.extend({
  code: AiTurnStopErrorCodeSchema.describe('Error code'),
}));

export type AiTurnStopOutcome = z.input<typeof AiTurnStopOutcomeSchema>;
export type AiTurnStopOutcomeParsed = z.infer<typeof AiTurnStopOutcomeSchema>;
export type StopAiTurnResponse = z.input<typeof StopAiTurnResponseSchema>;
export type StopAiTurnResponseParsed = z.infer<typeof StopAiTurnResponseSchema>;
export type AiTurnStopErrorCode = z.input<typeof AiTurnStopErrorCodeSchema>;
export type AiTurnStopErrorCodeParsed = z.infer<typeof AiTurnStopErrorCodeSchema>;
export type AiTurnStopError = z.input<typeof AiTurnStopErrorSchema>;
export type AiTurnStopErrorParsed = z.infer<typeof AiTurnStopErrorSchema>;

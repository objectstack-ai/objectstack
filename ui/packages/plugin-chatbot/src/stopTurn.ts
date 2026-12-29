/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The stop of a chat turn (`POST {base}/conversations/:id/turns/:turnId/stop`,
 * `StopAiTurnResponseSchema` in `@objectstack/spec/api`).
 *
 * Closing the stream alone tells the server nothing, so the turn would run on,
 * store its rounds and draw on the allowance. On Stop the chat first sends
 * this request for the turn in flight, then closes the stream. The turn is
 * labelled Stopped only on the server's word: a stop the server answered with
 * `stopped` or `already_stopped`, or a stored turn end with `stopped: true`
 * after a reload. A stop the server refused or did not answer leaves the
 * label off, because the turn may still be running there.
 */
import type { ApiFetch } from '@object-ui/react';
import type { TurnEndParsed } from '@objectstack/spec/ai';

/** The conversation and turn a chat request ran: the turn a Stop stops. */
export interface InFlightTurn {
  conversationId: string;
  turnId: string;
}

/** The stop route of one turn, under the AI service base (e.g. `/api/v1/ai`). */
export function turnStopUrl(apiBase: string, turn: InFlightTurn): string {
  return `${apiBase.replace(/\/$/, '')}/conversations/${encodeURIComponent(turn.conversationId)}/turns/${encodeURIComponent(turn.turnId)}/stop`;
}

/**
 * The turn a chat request body runs: its `conversationId` with its `turnId`,
 * or with `resume.turnId` on a resume (which carries no top-level `turnId`).
 * `undefined` when the body names no conversation or no turn: there is then
 * nothing the stop route could address.
 */
export function inFlightTurnOf(body: Readonly<Record<string, unknown>>): InFlightTurn | undefined {
  const conversationId = body.conversationId;
  if (typeof conversationId !== 'string' || conversationId === '') return undefined;
  const resume = body.resume;
  const turnId =
    typeof resume === 'object' && resume !== null && typeof (resume as { turnId?: unknown }).turnId === 'string'
      ? (resume as { turnId: string }).turnId
      : body.turnId;
  if (typeof turnId !== 'string' || turnId === '') return undefined;
  return { conversationId, turnId };
}

/**
 * Send the stop and resolve whether the server holds the turn stopped.
 *
 * The request rides `doFetch`: the host's authenticated `apiFetch`
 * (`SchemaRendererContext`) when one is mounted, as the package's other route
 * clients do, so a session held by its bearer token alone is not read as
 * anonymous and a 401 reaches the host's session-ended check. Cookies go with
 * it (`credentials: 'include'`), and `keepalive` lets it outlive a page that
 * closes right after Stop. Never rejects: a refused or failed stop resolves
 * `false`, and the caller closes the stream either way. `already_ended`
 * resolves `false` too: the turn ended for good before the stop, and what it
 * stored stands.
 */
export async function requestTurnStop(
  url: string,
  headers?: HeadersInit,
  doFetch: ApiFetch = fetch,
): Promise<boolean> {
  try {
    const response = await doFetch(url, { method: 'POST', credentials: 'include', headers, keepalive: true });
    if (!response.ok) return false;
    const body = (await response.json()) as { data?: unknown };
    // The schema loads on demand (#40029); a failed load resolves `false`, as a failed stop does.
    const { StopAiTurnResponseSchema } = await import('./specApiSchemas.js');
    const parsed = StopAiTurnResponseSchema.safeParse(body?.data);
    return parsed.success && parsed.data.outcome !== 'already_ended';
  } catch {
    return false;
  }
}

/**
 * Mark the last message of every stopped turn `stopped: true`: a turn stopped
 * in this session (`stopped`, by turn id), or one whose stored turn end says
 * so. Every other message is returned as it came.
 */
export function markStoppedTurns<
  M extends { turnId?: string | null; turnEnd?: Pick<TurnEndParsed, 'stopped'>; stopped?: boolean },
>(messages: readonly M[], stopped: ReadonlySet<string>): M[] {
  const lastOfTurn = new Map<string, number>();
  messages.forEach((message, index) => {
    if (message.turnId) lastOfTurn.set(message.turnId, index);
  });
  return messages.map((message, index) => {
    const stoppedHere =
      message.turnEnd?.stopped === true ||
      (!!message.turnId && stopped.has(message.turnId) && lastOfTurn.get(message.turnId) === index);
    return stoppedHere ? { ...message, stopped: true } : message;
  });
}

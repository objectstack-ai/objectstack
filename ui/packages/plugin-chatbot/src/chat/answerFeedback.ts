/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The three member routes of an answer's rating, addressed by the conversation
 * id and the turn id: `GET | POST | DELETE
 * /api/v1/ai/conversations/:id/turns/:turnId/feedback`. The shapes are the
 * spec's (`@objectstack/spec/api`, `ai-answer.zod.ts`), the same ones
 * `@objectstack/client`'s `ai.answers.getFeedback` / `setFeedback` /
 * `deleteFeedback` are typed with. Pure fetch, like `usePendingActions`, so the
 * package takes no client dependency; the request rides the host's
 * authenticated `apiFetch` when one is mounted.
 *
 * @module
 */

import type { ApiFetch } from '@object-ui/react';
import type {
  AiAnswerFeedback,
  GetAiAnswerFeedbackResponse,
  SetAiAnswerFeedbackRequest,
  SetAiAnswerFeedbackResponse,
} from '@objectstack/spec/api';

export type { AiAnswerFeedback };

/** The AI service base the rating routes hang off when the host names none. */
export const DEFAULT_ANSWER_FEEDBACK_BASE = '/api/v1/ai';

/** The longest note the route stores; a longer one answers 413 VALUE_TOO_LONG. */
export const ANSWER_FEEDBACK_NOTE_MAX = 500;

/** A failed rating request, with the HTTP status the route answered. */
export interface AnswerFeedbackError extends Error {
  status?: number;
}

function feedbackUrl(apiBase: string, conversationId: string, turnId: string): string {
  return `${apiBase.replace(/\/$/, '')}/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/feedback`;
}

async function request(
  doFetch: ApiFetch,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  const res = await doFetch(url, {
    credentials: 'include',
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // 204 and other empty bodies.
  }
  if (!res.ok) {
    const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
    const err = new Error(
      typeof message === 'string' ? message : `${res.status} ${res.statusText}`,
    ) as AnswerFeedbackError;
    err.status = res.status;
    throw err;
  }
  return body;
}

/** The `data` payload of the platform envelope `{ success: true, data }`. */
function payload<T>(body: unknown): T {
  return (body as { data: T }).data;
}

/** The caller's rating of one answer; `null` when unrated. */
export async function getAnswerFeedback(
  doFetch: ApiFetch,
  apiBase: string,
  conversationId: string,
  turnId: string,
): Promise<AiAnswerFeedback | null> {
  const body = await request(doFetch, feedbackUrl(apiBase, conversationId, turnId), { method: 'GET' });
  return payload<GetAiAnswerFeedbackResponse>(body).feedback;
}

/** Rate one answer, or change its rating. Resolves with the stored rating. */
export async function setAnswerFeedback(
  doFetch: ApiFetch,
  apiBase: string,
  conversationId: string,
  turnId: string,
  rating: SetAiAnswerFeedbackRequest,
): Promise<AiAnswerFeedback> {
  const body = await request(doFetch, feedbackUrl(apiBase, conversationId, turnId), {
    method: 'POST',
    body: JSON.stringify(rating),
  });
  return payload<SetAiAnswerFeedbackResponse>(body).feedback;
}

/** Clear the caller's rating of one answer (204, also when there was none). */
export async function deleteAnswerFeedback(
  doFetch: ApiFetch,
  apiBase: string,
  conversationId: string,
  turnId: string,
): Promise<void> {
  await request(doFetch, feedbackUrl(apiBase, conversationId, turnId), { method: 'DELETE' });
}

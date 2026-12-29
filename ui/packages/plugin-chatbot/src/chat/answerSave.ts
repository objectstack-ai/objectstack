/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The member routes that keep an answer: the saved questions
 * (`GET | POST /api/v1/ai/saved-questions`, `DELETE …/:id`,
 * `POST …/:id/run`) and an answer turned into a view, a report draft or a
 * dashboard widget draft (`POST /api/v1/ai/conversations/:id/turns/:turnId/artifact`).
 * The shapes are the spec's (`@objectstack/spec/api`, `ai-answer.zod.ts`), the
 * same ones `@objectstack/client`'s `ai.savedQuestions.*` and
 * `ai.answers.createArtifact` are typed with. Pure fetch, like
 * `answerFeedback.ts`, so the package takes no client dependency; the request
 * rides the host's authenticated `apiFetch` when one is mounted.
 *
 * @module
 */

import type { ApiFetch } from '@object-ui/react';
import type {
  AiAnswerArtifactKind,
  AiSavedQuestion,
  CreateAiAnswerArtifactRequest,
  CreateAiAnswerArtifactResponse,
  CreateAiSavedQuestionRequest,
  CreateAiSavedQuestionResponse,
  ListAiSavedQuestionsResponse,
  RunAiSavedQuestionResponse,
} from '@objectstack/spec/api';

export type {
  AiAnswerArtifactKind,
  AiSavedQuestion,
  CreateAiAnswerArtifactResponse,
  RunAiSavedQuestionResponse,
};

/** The AI service base the save routes hang off when the host names none. */
export const DEFAULT_ANSWER_SAVE_BASE = '/api/v1/ai';

/**
 * The artifact refusal that says the caller may not author report or
 * dashboard drafts (403 PERMISSION_DENIED, `error.details.reason`).
 */
export const REPORT_AUTHORING_REFUSAL = 'report_authoring_requires_manage_metadata';

/**
 * A failed save request: the HTTP status, and the route error's `code`,
 * `details.reason` and `message` when the body carried them.
 */
export interface AnswerSaveError extends Error {
  status?: number;
  code?: string;
  reason?: string;
  /** The route error's own `message`, when it sent one. */
  serverMessage?: string;
}

/** True when `error` is a save request failure that names `reason`. */
export function isRefusal(error: unknown, reason: string): boolean {
  return (error as AnswerSaveError | null)?.reason === reason;
}

function base(apiBase: string): string {
  return apiBase.replace(/\/$/, '');
}

async function request(doFetch: ApiFetch, url: string, init: RequestInit): Promise<unknown> {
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
    const error = (body as {
      error?: { message?: unknown; code?: unknown; details?: { reason?: unknown } };
    } | null)?.error;
    const message = typeof error?.message === 'string' ? error.message : undefined;
    const err = new Error(message ?? `${res.status} ${res.statusText}`) as AnswerSaveError;
    err.status = res.status;
    if (typeof error?.code === 'string') err.code = error.code;
    if (typeof error?.details?.reason === 'string') err.reason = error.details.reason;
    if (message) err.serverMessage = message;
    throw err;
  }
  return body;
}

/** The `data` payload of the platform envelope `{ success: true, data }`. */
function payload<T>(body: unknown): T {
  return (body as { data: T }).data;
}

/** The caller's saved questions, newest first. */
export async function listSavedQuestions(doFetch: ApiFetch, apiBase: string): Promise<AiSavedQuestion[]> {
  const body = await request(doFetch, `${base(apiBase)}/saved-questions`, { method: 'GET' });
  return payload<ListAiSavedQuestionsResponse>(body).questions;
}

/** Save a question, typed or from one of the caller's answers. */
export async function createSavedQuestion(
  doFetch: ApiFetch,
  apiBase: string,
  input: CreateAiSavedQuestionRequest,
): Promise<AiSavedQuestion> {
  const body = await request(doFetch, `${base(apiBase)}/saved-questions`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return payload<CreateAiSavedQuestionResponse>(body).question;
}

/** Delete one of the caller's saved questions (204). */
export async function deleteSavedQuestion(doFetch: ApiFetch, apiBase: string, id: string): Promise<void> {
  await request(doFetch, `${base(apiBase)}/saved-questions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Run a saved question's stored query again, as the caller. Nothing is stored. */
export async function runSavedQuestion(
  doFetch: ApiFetch,
  apiBase: string,
  id: string,
): Promise<RunAiSavedQuestionResponse> {
  const body = await request(doFetch, `${base(apiBase)}/saved-questions/${encodeURIComponent(id)}/run`, {
    method: 'POST',
  });
  return payload<RunAiSavedQuestionResponse>(body);
}

/**
 * Turn one of the caller's answers into an artifact: the caller's own list
 * view, or a report or one-widget dashboard draft. Drafts are never published
 * by this route.
 */
export async function createAnswerArtifact(
  doFetch: ApiFetch,
  apiBase: string,
  conversationId: string,
  turnId: string,
  input: CreateAiAnswerArtifactRequest,
): Promise<CreateAiAnswerArtifactResponse> {
  const url = `${base(apiBase)}/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/artifact`;
  const body = await request(doFetch, url, { method: 'POST', body: JSON.stringify(input) });
  return payload<CreateAiAnswerArtifactResponse>(body);
}

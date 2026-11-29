// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `client.ai.savedQuestions.*` and `client.ai.answers.*` against the AI answer
 * follow-up routes `ai-answer.zod.ts` declares.
 *
 * The producer is the cloud AI service, so nothing in this repo serves these
 * routes: the URL conformance sweep exempts `/api/v1/ai/` and the cloud repo's
 * route ledger drives this namespace against its real table. What this file
 * pins is the half that lives here, per method: the verb, the URL, the request
 * body, and the `data` payload the method resolves to once the envelope is
 * stripped. Every fixture parses against its spec schema, and every signature
 * is pinned to the spec type, so a shape changed in the spec reaches this file
 * instead of drifting away from it.
 */

import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import {
  CreateAiAnswerArtifactRequestSchema,
  CreateAiAnswerArtifactResponseSchema,
  CreateAiSavedQuestionRequestSchema,
  CreateAiSavedQuestionResponseSchema,
  GetAiAnswerFeedbackResponseSchema,
  ListAiSavedQuestionsResponseSchema,
  RunAiSavedQuestionResponseSchema,
  SetAiAnswerFeedbackRequestSchema,
  SetAiAnswerFeedbackResponseSchema,
  AiSavedQuestionErrorSchema,
  type CreateAiAnswerArtifactRequest,
  type CreateAiAnswerArtifactResponse,
  type CreateAiSavedQuestionRequest,
  type CreateAiSavedQuestionResponse,
  type GetAiAnswerFeedbackResponse,
  type ListAiSavedQuestionsResponse,
  type RunAiSavedQuestionResponse,
  type SetAiAnswerFeedbackRequest,
  type SetAiAnswerFeedbackResponse,
} from '@objectstack/spec/api';
import { ObjectStackClient } from './index';

const BASE = 'http://localhost:3000';
const AI = `${BASE}/api/v1/ai`;

interface Answer { status: number; body?: unknown }

function clientAnswering(answer: Answer) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: answer.status >= 200 && answer.status < 300,
    status: answer.status,
    statusText: String(answer.status),
    headers: new Headers(),
    json: async () => {
      if (answer.body === undefined) throw new SyntaxError('Unexpected end of JSON input');
      return answer.body;
    },
  });
  return { client: new ObjectStackClient({ baseUrl: BASE, fetch: fetchMock }), fetchMock };
}

const enveloped = (data: unknown): Answer => ({ status: 200, body: { success: true, data } });

/** The one request a method put on the wire: verb, URL, parsed body. */
function sent(fetchMock: ReturnType<typeof vi.fn>) {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit | undefined];
  return {
    verb: (init?.method ?? 'GET').toUpperCase(),
    url,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
  };
}

const SAVED = {
  id: 'sq_1',
  question: 'How many open deals per stage?',
  source: null,
  agentId: 'ask',
  conversationId: 'conv/1',
  turnId: 'turn 1',
  createdAt: '2026-11-29T07:00:00.000Z',
};

const FEEDBACK = {
  conversationId: 'conv/1',
  turnId: 'turn 1',
  rating: 'down' as const,
  note: 'Wrong quarter',
  createdAt: '2026-11-29T07:00:00.000Z',
  updatedAt: null,
};

describe('fixtures are spec-legal', () => {
  it('every response payload and request body below parses against its spec schema', () => {
    expect(ListAiSavedQuestionsResponseSchema.parse({ questions: [SAVED] })).toBeTruthy();
    expect(CreateAiSavedQuestionResponseSchema.parse({ question: SAVED })).toBeTruthy();
    expect(RunAiSavedQuestionResponseSchema.parse({ question: SAVED.question, toolName: 'aggregate_data', result: { rows: [] } })).toBeTruthy();
    expect(CreateAiAnswerArtifactResponseSchema.parse({
      kind: 'view',
      view: { id: 'pv_1', object_name: 'deal', label: 'Open deals', config: {} },
    })).toBeTruthy();
    expect(GetAiAnswerFeedbackResponseSchema.parse({ feedback: FEEDBACK })).toBeTruthy();
    expect(SetAiAnswerFeedbackResponseSchema.parse({ feedback: FEEDBACK })).toBeTruthy();
    expect(CreateAiSavedQuestionRequestSchema.parse({ conversationId: 'conv/1', turnId: 'turn 1' })).toBeTruthy();
    expect(CreateAiAnswerArtifactRequestSchema.parse({ kind: 'report', label: 'Deals' })).toBeTruthy();
    expect(SetAiAnswerFeedbackRequestSchema.parse({ rating: 'down', note: 'Wrong quarter' })).toBeTruthy();
  });
});

describe('client.ai.savedQuestions — verb, URL, body, payload', () => {
  it('list: GET /saved-questions, no body, resolves to the `data` payload', async () => {
    const data = { questions: [SAVED] };
    const { client, fetchMock } = clientAnswering(enveloped(data));
    await expect(client.ai.savedQuestions.list()).resolves.toEqual(data);
    expect(sent(fetchMock)).toEqual({ verb: 'GET', url: `${AI}/saved-questions`, body: undefined });
  });

  it('create: POST /saved-questions with the request as the body', async () => {
    const request = { conversationId: 'conv/1', turnId: 'turn 1', toolCallId: 'call_2' };
    const data = { question: SAVED };
    const { client, fetchMock } = clientAnswering({ status: 201, body: { success: true, data } });
    await expect(client.ai.savedQuestions.create(request)).resolves.toEqual(data);
    expect(sent(fetchMock)).toEqual({ verb: 'POST', url: `${AI}/saved-questions`, body: request });
  });

  it('delete: DELETE /saved-questions/:id, encoded, and a 204 with no body resolves', async () => {
    const { client, fetchMock } = clientAnswering({ status: 204 });
    await expect(client.ai.savedQuestions.delete('sq/1')).resolves.toBeUndefined();
    expect(sent(fetchMock)).toEqual({ verb: 'DELETE', url: `${AI}/saved-questions/sq%2F1`, body: undefined });
  });

  it('run: POST /saved-questions/:id/run with no request body', async () => {
    const data = { question: SAVED.question, toolName: 'query_records', result: { records: [] } };
    const { client, fetchMock } = clientAnswering(enveloped(data));
    await expect(client.ai.savedQuestions.run('sq_1')).resolves.toEqual(data);
    expect(sent(fetchMock)).toEqual({ verb: 'POST', url: `${AI}/saved-questions/sq_1/run`, body: undefined });
  });

  it('a refusal throws with the route error code and status', async () => {
    const error = {
      code: 'RESOURCE_CONFLICT',
      message: 'This saved question has no query to run',
      details: { reason: 'saved_question_has_no_query', question: SAVED.question },
    };
    expect(AiSavedQuestionErrorSchema.parse(error)).toBeTruthy();
    const { client } = clientAnswering({ status: 409, body: { success: false, error } });
    await expect(client.ai.savedQuestions.run('sq_1')).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
      httpStatus: 409,
    });
  });
});

describe('client.ai.answers — verb, URL, body, payload', () => {
  const TURN = `${AI}/conversations/conv%2F1/turns/turn%201`;

  it('createArtifact: POST …/turns/:turnId/artifact with the request as the body', async () => {
    const request = { kind: 'widget' as const, toolCallId: 'call_2', label: 'Deals by stage' };
    const data = {
      kind: 'widget',
      published: false,
      drafts: [{ type: 'dataset', name: 'deals_by_stage' }, { type: 'dashboard', name: 'deals_by_stage_dashboard' }],
      dataset: { name: 'deals_by_stage' },
      dashboard: { name: 'deals_by_stage_dashboard' },
    };
    expect(CreateAiAnswerArtifactResponseSchema.parse(data)).toBeTruthy();
    const { client, fetchMock } = clientAnswering({ status: 201, body: { success: true, data } });
    await expect(client.ai.answers.createArtifact('conv/1', 'turn 1', request)).resolves.toEqual(data);
    expect(sent(fetchMock)).toEqual({ verb: 'POST', url: `${TURN}/artifact`, body: request });
  });

  it('getFeedback: GET …/turns/:turnId/feedback; an unrated answer resolves `feedback: null`', async () => {
    const { client, fetchMock } = clientAnswering(enveloped({ feedback: null }));
    await expect(client.ai.answers.getFeedback('conv/1', 'turn 1')).resolves.toEqual({ feedback: null });
    expect(sent(fetchMock)).toEqual({ verb: 'GET', url: `${TURN}/feedback`, body: undefined });
  });

  it('setFeedback: POST …/turns/:turnId/feedback with the request as the body', async () => {
    const request = { rating: 'down' as const, note: 'Wrong quarter' };
    const data = { feedback: FEEDBACK };
    const { client, fetchMock } = clientAnswering(enveloped(data));
    await expect(client.ai.answers.setFeedback('conv/1', 'turn 1', request)).resolves.toEqual(data);
    expect(sent(fetchMock)).toEqual({ verb: 'POST', url: `${TURN}/feedback`, body: request });
  });

  it('deleteFeedback: DELETE …/turns/:turnId/feedback, and a 204 with no body resolves', async () => {
    const { client, fetchMock } = clientAnswering({ status: 204 });
    await expect(client.ai.answers.deleteFeedback('conv/1', 'turn 1')).resolves.toBeUndefined();
    expect(sent(fetchMock)).toEqual({ verb: 'DELETE', url: `${TURN}/feedback`, body: undefined });
  });
});

describe('signatures are the spec types', () => {
  it('every request parameter and resolved value is the `@objectstack/spec/api` type', () => {
    const { client } = clientAnswering({ status: 204 });
    const { savedQuestions, answers } = client.ai;
    expectTypeOf(savedQuestions.list).returns.resolves.toEqualTypeOf<ListAiSavedQuestionsResponse>();
    expectTypeOf(savedQuestions.create).parameter(0).toEqualTypeOf<CreateAiSavedQuestionRequest>();
    expectTypeOf(savedQuestions.create).returns.resolves.toEqualTypeOf<CreateAiSavedQuestionResponse>();
    expectTypeOf(savedQuestions.delete).returns.resolves.toEqualTypeOf<void>();
    expectTypeOf(savedQuestions.run).returns.resolves.toEqualTypeOf<RunAiSavedQuestionResponse>();
    expectTypeOf(answers.createArtifact).parameter(2).toEqualTypeOf<CreateAiAnswerArtifactRequest>();
    expectTypeOf(answers.createArtifact).returns.resolves.toEqualTypeOf<CreateAiAnswerArtifactResponse>();
    expectTypeOf(answers.getFeedback).returns.resolves.toEqualTypeOf<GetAiAnswerFeedbackResponse>();
    expectTypeOf(answers.setFeedback).parameter(2).toEqualTypeOf<SetAiAnswerFeedbackRequest>();
    expectTypeOf(answers.setFeedback).returns.resolves.toEqualTypeOf<SetAiAnswerFeedbackResponse>();
    expectTypeOf(answers.deleteFeedback).returns.resolves.toEqualTypeOf<void>();
  });
});

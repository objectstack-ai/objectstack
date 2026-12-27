import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useHitlInChat } from '../useHitlInChat';
import type { ChatbotEnhancedMessage } from '../ChatbotEnhanced';

const baseMessage = (pendingActionId: string, toolCallId = 'tc-1'): ChatbotEnhancedMessage => ({
  id: 'm-1',
  role: 'assistant',
  content: '',
  toolInvocations: [
    {
      toolCallId,
      toolName: 'action_delete_task',
      state: 'approval-requested',
      args: { id: 't1' },
      result: { status: 'pending_approval', pendingActionId },
      pendingActionId,
    },
  ],
});

/**
 * The decision POSTs this file scripts, answered in order. Since
 * objectstack#38250 the hook also reads each awaiting card's row once
 * (`GET …/pending-actions/:id`); that read is answered 404 here, which leaves
 * the card as it is, so the scripted replies reach the decision they were
 * written for.
 */
const decisionReplies: Response[] = [];
function decisionReply(reply: Response): void {
  decisionReplies.push(reply);
}
function stubDecisionFetch(): void {
  decisionReplies.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'GET'
        ? ({ ok: false, status: 404, text: async () => '' } as Response)
        : (decisionReplies.shift() as Response),
    ),
  );
}

describe('useHitlInChat', () => {
  beforeEach(() => {
    stubDecisionFetch();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fires continueConversation with an executed-outcome prompt on approve', async () => {
    decisionReply({
      ok: true,
      // The approve wire response, exactly: `{ status, result?, error? }` and no
      // `id` (spec `ApproveAiPendingActionResponseSchema`; objectui#3783). The
      // `pa_42` the prompt below carries comes from the message index, not from
      // this payload — which is why the old `id: string` promise on
      // `ApproveOutcome` was never load-bearing here and stayed invisible.
      text: async () => JSON.stringify({
        status: 'executed',
        result: { deleted: 1, taskId: 't1' },
      }),
    } as Response);

    const continueConversation = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({
        messages: [baseMessage('pa_42')],
        apiBase: 'http://localhost:3004/api/v1/ai',
        continueConversation,
      }),
    );

    await act(async () => {
      await result.current.decide('tc-1', true);
    });

    await waitFor(() => expect(continueConversation).toHaveBeenCalledTimes(1));
    const [prompt, ctx] = continueConversation.mock.calls[0];
    expect(prompt).toContain('[HITL pa_42]');
    expect(prompt).toContain('action_delete_task');
    expect(prompt).toContain('approved');
    expect(prompt).toContain('"deleted":1');
    expect(ctx).toMatchObject({
      toolCallId: 'tc-1',
      pendingActionId: 'pa_42',
      decision: 'approved',
      toolName: 'action_delete_task',
    });
  });

  it('fires continueConversation with a rejection prompt that includes the reason', async () => {
    decisionReply({
      ok: true,
      text: async () => JSON.stringify({ id: 'pa_42', status: 'rejected' }),
    } as Response);

    const continueConversation = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({
        messages: [baseMessage('pa_42')],
        apiBase: '/api/v1/ai',
        continueConversation,
      }),
    );

    await act(async () => {
      await result.current.decide('tc-1', false, 'too risky');
    });

    await waitFor(() => expect(continueConversation).toHaveBeenCalledTimes(1));
    const [prompt] = continueConversation.mock.calls[0];
    expect(prompt).toContain('rejected');
    expect(prompt).toContain('too risky');
  });

  it('does NOT continue when execution failed (a non-2xx carrying the spent approval, objectstack#32603)', async () => {
    // Failures speak HTTP: an approved call whose execution is refused answers
    // the execution's own status and envelope, and `details.pendingAction`
    // says the approval is spent.
    decisionReply({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'boom',
          httpStatus: 400,
          details: { pendingAction: { id: 'pa_42', status: 'failed' } },
        },
      }),
    } as Response);

    const continueConversation = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({
        messages: [baseMessage('pa_42')],
        continueConversation,
      }),
    );

    await act(async () => {
      await result.current.decide('tc-1', true);
    });

    expect(continueConversation).not.toHaveBeenCalled();
    expect(result.current.decisions['tc-1']?.state).toBe('error');
    expect(result.current.decisions['tc-1']?.message).toContain('boom');
  });

  it('records a held outcome as held, never success, and does NOT continue', async () => {
    // A host policy held the confirmed write for an approver outside the
    // conversation: the spec's `held` approve outcome, a 200 where nothing
    // was written. Before it had a branch it fell into the catch-all and was
    // recorded as `success`.
    decisionReply({
      ok: true,
      text: async () => JSON.stringify({ status: 'held', result: { code: 'AI_WRITE_HELD' } }),
    } as Response);

    const continueConversation = vi.fn();
    const onDecided = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({
        messages: [baseMessage('pa_42')],
        continueConversation,
        onDecided,
      }),
    );

    await act(async () => {
      await result.current.decide('tc-1', true);
    });

    expect(result.current.decisions['tc-1']).toEqual({
      state: 'held',
      decision: 'approved',
      result: { code: 'AI_WRITE_HELD' },
    });
    expect(continueConversation).not.toHaveBeenCalled();
    expect(onDecided).toHaveBeenCalledWith('tc-1', { status: 'held', result: { code: 'AI_WRITE_HELD' } });
  });

  /* ------------------------------------------------------------------ */
  /* objectui#3783 — what `onDecided` actually receives.                 */
  /* ------------------------------------------------------------------ */

  it('hands onDecided the approve payload verbatim — which carries no id', async () => {
    // The drift `ApproveOutcome.id: string` promised: it was REQUIRED on the
    // type and absent from the wire, so a consumer reading `outcome.id` here
    // got `undefined` with no compiler complaint. The type no longer declares
    // it; this pins that the runtime object never had it either.
    decisionReply({
      ok: true,
      text: async () => JSON.stringify({ status: 'executed', result: { deleted: 1 } }),
    } as Response);

    const onDecided = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({ messages: [baseMessage('pa_42')], onDecided }),
    );

    await act(async () => {
      await result.current.decide('tc-1', true);
    });

    expect(onDecided).toHaveBeenCalledTimes(1);
    const [toolCallId, outcome] = onDecided.mock.calls[0];
    expect(toolCallId).toBe('tc-1');
    expect(outcome).toEqual({ status: 'executed', result: { deleted: 1 } });
    expect('id' in (outcome as object)).toBe(false);
  });

  it('hands onDecided the reject payload verbatim — where id IS the wire', async () => {
    // Mirror image: the spec puts `id` on the reject response, so it is present
    // here and `RejectOutcome` declares it.
    decisionReply({
      ok: true,
      text: async () => JSON.stringify({ status: 'rejected', id: 'pa_42' }),
    } as Response);

    const onDecided = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({ messages: [baseMessage('pa_42')], onDecided }),
    );

    await act(async () => {
      await result.current.decide('tc-1', false, 'too risky');
    });

    expect(onDecided).toHaveBeenCalledWith('tc-1', { status: 'rejected', id: 'pa_42' });
  });

  it('still synthesizes the locally-built failure envelope, id included, on a non-2xx', async () => {
    // Behaviour pin for the type-only narrowing (objectui#3783): on a non-2xx
    // there is no decision response at all, so the hook fabricates one. That
    // object has carried `id` since the callback shipped and still does —
    // `ApproveOutcome` simply stopped DECLARING a field the wire never sent.
    decisionReply({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ error: 'ai:approve required' }),
    } as Response);

    const onDecided = vi.fn();
    const continueConversation = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({ messages: [baseMessage('pa_42')], onDecided, continueConversation }),
    );

    await act(async () => {
      await result.current.decide('tc-1', true);
    });

    expect(onDecided).toHaveBeenCalledWith('tc-1', {
      id: 'pa_42',
      status: 'failed',
      error: 'ai:approve required',
    });
    expect(result.current.decisions['tc-1']?.state).toBe('error');
    expect(continueConversation).not.toHaveBeenCalled();
  });

  describe('a refusal that carries a sentence for the person (objectstack#45026)', () => {
    // The approve route's answer when the approved write meets a record locked
    // by a pending approval: `message` leads with the code, `userMessage` is
    // the sentence without it.
    const MESSAGE = 'RECORD_LOCKED: "Acme renewal" is waiting for approval and cannot be changed.';
    const USER_MESSAGE = '"Acme renewal" is waiting for approval and cannot be changed.';
    const refuse = (marked: Record<string, unknown>) =>
      decisionReply({
        ok: false,
        status: 409,
        text: async () =>
          JSON.stringify({
            success: false,
            error: {
              code: 'RECORD_LOCKED',
              message: MESSAGE,
              ...marked,
              details: { pendingAction: { id: 'pa_42', status: 'failed' } },
            },
          }),
      } as Response);
    const decideWith = async (approved: boolean) => {
      const onDecided = vi.fn();
      const { result } = renderHook(() =>
        useHitlInChat({ messages: [baseMessage('pa_42')], onDecided }),
      );
      await act(async () => {
        await result.current.decide('tc-1', approved);
      });
      return { decision: result.current.decisions['tc-1'], onDecided };
    };

    it.each([
      ['approve', true, 'approved'],
      ['reject', false, 'rejected'],
    ] as const)('draws `userMessage` on %s and hands onDecided the `message`', async (_side, approved, decision) => {
      refuse({ userMessage: USER_MESSAGE });
      const drawn = await decideWith(approved);
      expect(drawn.decision).toEqual({ state: 'error', message: USER_MESSAGE, decision });
      expect(drawn.onDecided).toHaveBeenCalledWith('tc-1', {
        id: 'pa_42',
        status: 'failed',
        error: MESSAGE,
      });
    });

    it.each([
      ['absent', {}],
      ['blank', { userMessage: '  ' }],
      ['not a string', { userMessage: { en: USER_MESSAGE } }],
    ])('draws `message` when `userMessage` is %s', async (_case, marked) => {
      refuse(marked);
      const { decision } = await decideWith(true);
      expect(decision).toEqual({ state: 'error', message: MESSAGE, decision: 'approved' });
    });
  });

  it('draws an unrecognised 2xx status as an error, never a success, and does not continue (objectstack#32603)', async () => {
    // The `else` fallback in `decide()`. `status` is read off an unparsed
    // `Record<string, unknown>`, so the closed enum exerts no exhaustiveness
    // pressure and the branch stays reachable for a server that answers
    // outside the spec vocabulary. It used to draw a green "Status: …" chip:
    // a success the card could not vouch for.
    decisionReply({
      ok: true,
      text: async () => JSON.stringify({ status: 'quarantined' }),
    } as Response);

    const continueConversation = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({ messages: [baseMessage('pa_42')], continueConversation }),
    );

    await act(async () => {
      await result.current.decide('tc-1', true);
    });

    expect(result.current.decisions['tc-1']?.state).toBe('error');
    expect(result.current.decisions['tc-1']?.decision).toBe('approved');
    expect(result.current.decisions['tc-1']?.message).toContain('quarantined');
    expect(continueConversation).not.toHaveBeenCalled();
  });

  it('draws a retired 2xx `status: failed` as an error with its reason, never a success (objectstack#32603)', async () => {
    // The answer a host gave before failures moved to HTTP. Read as what it
    // says, a failure, so a host that has not moved yet is never drawn green.
    decisionReply({
      ok: true,
      text: async () => JSON.stringify({ status: 'failed', error: 'row locked' }),
    } as Response);

    const continueConversation = vi.fn();
    const { result } = renderHook(() =>
      useHitlInChat({ messages: [baseMessage('pa_42')], continueConversation }),
    );

    await act(async () => {
      await result.current.decide('tc-1', true);
    });

    expect(result.current.decisions['tc-1']).toEqual({
      state: 'error',
      message: 'row locked',
      decision: 'approved',
    });
    expect(continueConversation).not.toHaveBeenCalled();
  });

  it('every state says which button was pressed, and an executed approval carries the result (cloud#3565)', async () => {
    // The record-write card draws its own outcome — "written" plus the record's
    // link, or "cancelled" — from these two fields rather than from the English
    // `message`, which the generic strip keeps reading as before.
    decisionReply({
      ok: true,
      text: async () =>
        JSON.stringify({
          status: 'executed',
          result: { status: 'written', objectName: 'crm_lead', recordId: 'new_1', label: '张伟' },
        }),
    } as Response);
    const { result } = renderHook(() => useHitlInChat({ messages: [baseMessage('pa_42')] }));
    await act(async () => {
      await result.current.decide('tc-1', true);
    });
    expect(result.current.decisions['tc-1']).toEqual({
      state: 'success',
      message: 'Approved — action executed.',
      decision: 'approved',
      result: { status: 'written', objectName: 'crm_lead', recordId: 'new_1', label: '张伟' },
      sentence: { say: 'executed' },
    });

    decisionReply({
      ok: true,
      text: async () => JSON.stringify({ status: 'rejected', id: 'pa_42' }),
    } as Response);
    await act(async () => {
      await result.current.decide('tc-1', false, '已在卡片上取消');
    });
    expect(result.current.decisions['tc-1']).toEqual({
      state: 'success',
      message: 'Rejected: 已在卡片上取消',
      decision: 'rejected',
      sentence: { say: 'rejected', reason: '已在卡片上取消' },
    });
  });

  it('does NOT continue when option is omitted', async () => {
    decisionReply({
      ok: true,
      text: async () => JSON.stringify({ status: 'executed', result: 'ok' }),
    } as Response);

    const { result } = renderHook(() =>
      useHitlInChat({
        messages: [baseMessage('pa_42')],
      }),
    );

    await act(async () => {
      await result.current.decide('tc-1', true);
    });

    expect(result.current.decisions['tc-1']?.state).toBe('success');
  });
});

import { describe, it, expect } from 'vitest';
import { isReconcilableCompletedTurn, isStoredAnswerOfTurn } from '../reconcileTurn';

const text = (t: string) => ({ type: 'text', text: t });
const toolCall = { type: 'tool-create_object', toolCallId: 'x' };

describe('isReconcilableCompletedTurn (ADR-0013 D2)', () => {
  it('true when the thread ends on an assistant text reply', () => {
    expect(isReconcilableCompletedTurn([
      { role: 'user', parts: [text('build a CRM')] },
      { role: 'assistant', parts: [toolCall, text('Done — your CRM is ready.')] },
    ])).toBe(true);
  });

  it('false when the last assistant turn only emitted tool calls (no final text)', () => {
    expect(isReconcilableCompletedTurn([
      { role: 'user', parts: [text('build a CRM')] },
      { role: 'assistant', parts: [toolCall] },
    ])).toBe(false);
  });

  it('false when the thread ends on a tool result (turn still mid-flight)', () => {
    expect(isReconcilableCompletedTurn([
      { role: 'user', parts: [text('build a CRM')] },
      { role: 'assistant', parts: [toolCall] },
      { role: 'tool', parts: [{ type: 'tool-result' }] },
    ])).toBe(false);
  });

  it('false for an assistant reply that is only whitespace', () => {
    expect(isReconcilableCompletedTurn([
      { role: 'user', parts: [text('hi')] },
      { role: 'assistant', parts: [text('   ')] },
    ])).toBe(false);
  });

  it('false for empty / missing history', () => {
    expect(isReconcilableCompletedTurn([])).toBe(false);
    expect(isReconcilableCompletedTurn(undefined)).toBe(false);
  });

  it('false when the last message is the user (no reply yet)', () => {
    expect(isReconcilableCompletedTurn([
      { role: 'user', parts: [text('hi')] },
    ])).toBe(false);
  });
});

describe('isStoredAnswerOfTurn (objectstack#40046, after Stop)', () => {
  const thread = (lastTurnId: string | null | undefined) => [
    { role: 'user', parts: [text('how many open deals?')], turnId: 'u0' },
    { role: 'assistant', parts: [text('Twelve.')], turnId: 'u0' },
    { role: 'user', parts: [text('and closed this month?')], turnId: 'u1' },
    { role: 'assistant', parts: [text('Four.')], turnId: lastTurnId },
  ];

  it('true when the stored thread ends on an answer stamped with the stopped turn', () => {
    expect(isStoredAnswerOfTurn(thread('u1'), 'u1')).toBe(true);
  });

  it('false when the stored thread still ends on an earlier turn (the stopped turn is not stored yet)', () => {
    expect(isStoredAnswerOfTurn(thread('u1').slice(0, 2), 'u1')).toBe(false);
    expect(isStoredAnswerOfTurn(thread('u1').slice(0, 3), 'u1')).toBe(false);
  });

  it('false when the last answer carries another turn, or none', () => {
    expect(isStoredAnswerOfTurn(thread('u0'), 'u1')).toBe(false);
    expect(isStoredAnswerOfTurn(thread(null), 'u1')).toBe(false);
    expect(isStoredAnswerOfTurn(thread(undefined), 'u1')).toBe(false);
  });

  it('false when the stopped turn is unknown, even over a complete thread', () => {
    expect(isStoredAnswerOfTurn(thread('u1'), null)).toBe(false);
  });

  it('false when the stopped turn ends on tool calls only (no final text)', () => {
    const t = thread('u1');
    t[3] = { role: 'assistant', parts: [toolCall], turnId: 'u1' } as never;
    expect(isStoredAnswerOfTurn(t, 'u1')).toBe(false);
  });
});

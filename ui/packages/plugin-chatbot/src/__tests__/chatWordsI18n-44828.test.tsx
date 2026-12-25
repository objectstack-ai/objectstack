/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — what the assistant says around a turn, in the page's
 * language: the running line, a tool card's payload heading, the sources
 * count, and the line of each decision, driven through `useHitlInChat` so the
 * card reads the states the hook really makes. Then the two ends of a lazy
 * catalogue: nothing before it arrives, English when it cannot.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import koPack from '@object-ui/i18n/locales/ko';
import ruPack from '@object-ui/i18n/locales/ru';

const namespace = vi.hoisted(() => ({ failed: false }));
vi.mock('@object-ui/i18n/namespaces/block-words', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/i18n/namespaces/block-words')>();
  return {
    ...actual,
    useBlockWordsNamespace: () =>
      namespace.failed ? { status: 'failed' as const, retry: () => {} } : actual.useBlockWordsNamespace(),
  };
});

import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { AssistantThinkingMessage, ThinkingDots } from '../chat/liveness';
import { DecisionWords } from '../chatWords';
import { uiMessagesToChatMessages } from '../mapMessages';
import { useHitlInChat } from '../useHitlInChat';

// These two as a page that has not opened the panel yet knows them: the packs alone.
registerBuiltInLocale('ko', koPack);
registerBuiltInLocale('ru', ruPack);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  namespace.failed = false;
});

const providerFor = (language: string) =>
  function Provider({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

const EN = {
  responding: 'Assistant is responding', waiting: 'W · 0:02 elapsed',
  quiet: 'Q (9s with no response) · 0:09 elapsed',
  parameters: 'Parameters', error: 'Error', sources: 'Used 2 sources',
  approving: 'Approving…', rejecting: 'Rejecting…',
  executed: 'Approved — action executed.', rejected: 'Rejected: too early',
  approvalFailed: 'Approval failed: HTTP 502', rejectionFailed: 'Rejection failed: HTTP 502',
  unexpected: 'The server answered an unexpected status: parked. Check the item before deciding again.',
  submitting: 'Submitting decision…', failed: 'Decision failed.', rejectedBare: 'Rejected.',
  executionFailed: 'Action approved but execution failed.',
  noPendingAction: 'This call has no action waiting for a decision.',
};
const DE: typeof EN = {
  responding: 'Der Assistent antwortet', waiting: 'W · 0:02 vergangen',
  quiet: 'Q (9 s ohne Antwort) · 0:09 vergangen',
  parameters: 'Parameter', error: 'Fehler', sources: '2 Quellen verwendet',
  approving: 'Genehmigung wird gesendet…', rejecting: 'Ablehnung wird gesendet…',
  executed: 'Genehmigt, die Aktion wurde ausgeführt.', rejected: 'Abgelehnt: too early',
  approvalFailed: 'Genehmigung fehlgeschlagen: HTTP 502', rejectionFailed: 'Ablehnung fehlgeschlagen: HTTP 502',
  unexpected:
    'Der Server hat mit einem unerwarteten Status geantwortet: parked. Prüfen Sie den Vorgang, bevor Sie erneut entscheiden.',
  submitting: 'Entscheidung wird gesendet…', failed: 'Entscheidung fehlgeschlagen.', rejectedBare: 'Abgelehnt.',
  executionFailed: 'Die Aktion wurde genehmigt, aber die Ausführung ist fehlgeschlagen.',
  noPendingAction: 'Zu diesem Aufruf wartet keine Aktion auf eine Entscheidung.',
};

/** A chat with one call waiting on a person, wired to the hook as the console wires it. */
function WaitingCall() {
  const messages = React.useMemo(
    () =>
      uiMessagesToChatMessages([
        {
          id: 'a1',
          role: 'assistant',
          parts: [
            {
              type: 'tool-action_send_message',
              toolCallId: 'c1',
              state: 'output-available',
              input: { to: 'u1' },
              output: {
                type: 'text',
                value: JSON.stringify({ status: 'pending_approval', pendingActionId: 'pa_1', message: 'x' }),
              },
            },
          ],
        },
      ]),
    [],
  );
  const hitl = useHitlInChat({ messages });
  return (
    <ChatbotEnhanced
      messages={messages}
      onSendMessage={vi.fn()}
      onToolApprove={hitl.decide}
      toolDecisions={hitl.decisions}
      toolApproveLabel="APPROVE"
      toolDenyLabel="DENY"
      toolDenyReason="too early"
    />
  );
}

/** Holds the decision's answer until `answer` is called; the card's own row read finds nothing. */
function holdDecision() {
  let answer: (status: number, body?: unknown) => void = () => {};
  const held = new Promise<Response>((resolve) => {
    answer = (status, body) =>
      resolve({
        ok: status < 300,
        status,
        text: async () => (body === undefined ? '' : JSON.stringify(body)),
      } as Response);
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? held : ({ ok: false, status: 404, text: async () => '' } as Response),
    ),
  );
  return (status: number, body?: unknown) => answer(status, body);
}

describe.each([
  ['German', providerFor('de'), DE],
  ['English', providerFor('en'), EN],
  ['no provider', undefined, EN],
] as const)('the assistant in %s', (_name, wrapper, w) => {
  it('a turn being waited for, then quiet', () => {
    vi.useFakeTimers();
    render(
      <AssistantThinkingMessage showAvatar={false} waitingLabel="W" stalledLabel="Q" offlineLabel="O" />,
      { wrapper },
    );
    expect(screen.getByText(w.responding)).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByTitle(w.waiting)).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(7000));
    expect(screen.getByTitle(w.quiet)).toBeInTheDocument();
  });

  it('an answer: its payload headings and its sources', () => {
    const call = (id: string, more: object) => ({ toolCallId: id, toolName: 'run_job', args: { a: 1 }, ...more });
    render(
      <ChatbotEnhanced
        processVisibility="debug"
        messages={[
          {
            id: 'm',
            role: 'assistant',
            content: 'Done.',
            sources: [{ id: '1', title: 'A', url: 'https://a.example' }, { id: '2', title: 'B', url: 'https://b.example' }],
            toolInvocations: [
              call('p', { state: 'approval-requested' }),
              call('e', { state: 'output-error', errorText: 'boom' }),
            ],
          },
        ] as never}
      />,
      { wrapper },
    );
    expect(screen.getAllByText(w.parameters)).toHaveLength(2);
    expect(screen.getAllByText(w.error).length).toBeGreaterThan(0);
    expect(screen.getByText(w.sources)).toBeInTheDocument();
  });

  it.each([
    ['APPROVE', 'approving', 200, { status: 'executed' }, 'executed'],
    ['DENY', 'rejecting', 200, { status: 'rejected' }, 'rejected'],
    ['APPROVE', 'approving', 502, undefined, 'approvalFailed'],
    ['DENY', 'rejecting', 502, undefined, 'rejectionFailed'],
    ['APPROVE', 'approving', 200, { status: 'parked' }, 'unexpected'],
  ] as const)('%s: %s, then HTTP %i %o', async (button, first, status, body, then) => {
    const answer = holdDecision();
    render(<WaitingCall />, { wrapper });
    fireEvent.click(screen.getByText(button));
    const line = await screen.findByTestId('tool-decision');
    expect(line).toHaveTextContent(w[first]);
    await act(async () => answer(status, body));
    await waitFor(() => expect(line).toHaveTextContent(w[then]));
  });

  it('keeps the server’s own words', async () => {
    const answer = holdDecision();
    render(<WaitingCall />, { wrapper });
    fireEvent.click(screen.getByText('APPROVE'));
    const line = await screen.findByTestId('tool-decision');
    await act(async () => answer(409, { error: { message: 'Task t1 is locked.' } }));
    await waitFor(() => expect(line).toHaveTextContent('Task t1 is locked.'));
  });

  it('a decision a host hands in without words, and the hook’s two without a press', () => {
    const { container } = render(
      <>
        <DecisionWords decision={{ state: 'pending' }} />|
        <DecisionWords decision={{ state: 'success', decision: 'rejected' }} />|
        <DecisionWords decision={{ state: 'error', message: '' }} />|
        <DecisionWords decision={{ state: 'error', message: 'x', sentence: { say: 'executionFailed' } }} />|
        <DecisionWords decision={{ state: 'error', message: 'x', sentence: { say: 'noPendingAction' } }} />
      </>,
      { wrapper },
    );
    expect(container.textContent).toBe(
      [w.submitting, w.rejectedBare, w.failed, w.executionFailed, w.noPendingAction].join('|'),
    );
  });
});

describe('a language that is not there yet', () => {
  it('says nothing until it arrives, never English', async () => {
    const { container } = render(<ThinkingDots />, { wrapper: providerFor('ko') });
    expect(container.textContent).toBe('');
    await waitFor(() => expect(container.textContent).toBe('어시스턴트가 응답하는 중'));
  });

  it('says it in English when it cannot be fetched', () => {
    namespace.failed = true;
    const { container } = render(<ThinkingDots />, { wrapper: providerFor('ru') });
    expect(container.textContent).toBe(EN.responding);
  });
});

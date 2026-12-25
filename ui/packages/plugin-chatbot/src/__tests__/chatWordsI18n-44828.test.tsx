/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — the running line of a turn, the decision line and the
 * payload headings of a tool card and the sources count read the bundle.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { AssistantThinkingMessage } from '../chat/liveness';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
  parameters: 'Parameters', error: 'Error',
  submitting: 'Submitting decision…', executed: 'Action approved and executed.', failed: 'Decision failed.',
  sources: 'Used 2 sources',
};
const DE: typeof EN = {
  responding: 'Der Assistent antwortet', waiting: 'W · 0:02 vergangen',
  quiet: 'Q (9 s ohne Antwort) · 0:09 vergangen',
  parameters: 'Parameter', error: 'Fehler',
  submitting: 'Entscheidung wird gesendet…', executed: 'Aktion genehmigt und ausgeführt.', failed: 'Entscheidung fehlgeschlagen.',
  sources: '2 Quellen verwendet',
};

describe.each([
  ['German', providerFor('de'), DE],
  ['English', providerFor('en'), EN],
  ['no provider', undefined, EN],
] as const)('the assistant in %s', (_name, wrapper, w) => {
  it('a turn being waited for, then quiet', () => {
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

  it('a tool card: its headings and each decision', () => {
    const call = (id: string, more: object) => ({ toolCallId: id, toolName: 'run_job', args: { a: 1 }, ...more });
    render(
      <ChatbotEnhanced
        processVisibility="debug"
        toolDecisions={{ p: { state: 'pending' }, s: { state: 'success' }, e: { state: 'error' } } as never}
        messages={[
          {
            id: 'm',
            role: 'assistant',
            content: 'Done.',
            sources: [{ id: '1', title: 'A', url: 'https://a.example' }, { id: '2', title: 'B', url: 'https://b.example' }],
            toolInvocations: [
              call('p', { state: 'approval-requested' }),
              call('s', { state: 'approval-requested' }),
              call('e', { state: 'output-error', errorText: 'boom' }),
            ],
          },
        ] as never}
      />,
      { wrapper },
    );
    expect(screen.getAllByText(w.parameters)).toHaveLength(3);
    expect(screen.getAllByText(w.error).length).toBeGreaterThan(0);
    for (const words of [w.submitting, w.executed, w.failed, w.sources]) expect(screen.getByText(words)).toBeInTheDocument();
  });
});

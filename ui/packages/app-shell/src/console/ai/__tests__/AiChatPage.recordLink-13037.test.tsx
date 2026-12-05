// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#13037 — a record link in an assistant answer (`/record/OBJECT/ID`)
 * lands on that record's console page, in the same tab, with no dialog, under
 * a `/_console/` mount and under a root mount.
 *
 * The real `ChatPane` and the real `ChatbotEnhanced`: the click goes through
 * the page's `open_record` opener (`openRecord`), which resolves the app
 * segment from the object's owning package and navigates inside the router,
 * so the router's basename is the mount. Only the chat hook (the answer) and
 * the metadata read (the owning package) are faked. The renderer half — the
 * other links keep their dialog — is pinned in plugin-chatbot's
 * `chatRecordLink-13037.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
// ChatPane reaches `import('@object-ui/plugin-grid')`; load it here so collection pays
// that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import React from 'react';
import { RECORD_SECTION_OPENED_STATE } from '../../../urlParams';

const ANSWER = 'Top customer: [Wayne Enterprises](/record/account/acc_42).';

/**
 * objectstack#31869 — the list case's own answer, so the record describe's
 * answer stays exactly as it was. `answerNow` is what the mocked chat hook
 * answers with; each describe sets it.
 */
const LIST_FILTER = { logic: 'and', conditions: [{ field: 'stage', operator: 'equals', value: 'open' }] };
const LIST_ANSWER = `There are [12 open opportunities](/list/opportunity?view=all&uf__filter=${encodeURIComponent(JSON.stringify(LIST_FILTER))}).`;
const answerNow = vi.hoisted(() => ({ content: '', recordCitations: undefined as unknown, toolInvocations: undefined as unknown }));

vi.mock('@object-ui/plugin-chatbot', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useObjectChat: () => ({
      messages: [
        { id: 'u1', role: 'user', content: 'analyse my customers' },
        {
          id: 'a1',
          role: 'assistant',
          content: answerNow.content || ANSWER,
          ...(answerNow.recordCitations ? { recordCitations: answerNow.recordCitations } : {}),
          ...(answerNow.toolInvocations ? { toolInvocations: answerNow.toolInvocations } : {}),
        },
      ],
      isLoading: false,
      error: undefined,
      sendMessage: vi.fn(),
      stop: vi.fn(),
      reload: vi.fn(),
      clear: vi.fn(),
      setMessages: vi.fn(),
    }),
    useAiModels: () => ({ models: [], defaultModelId: undefined }),
  };
});
vi.mock('../../../providers/MetadataProvider', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useMetadata: () => ({ apps: [] }) };
});
vi.mock('../../../providers/AdapterProvider', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => null };
});

import { I18nProvider } from '@object-ui/i18n';
import type { AgentDescriptor } from '@object-ui/plugin-chatbot';
import { ChatPane } from '../AiChatPage';
import { RecordReaderContext, type RecordReaderApi } from '../recordReader';

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

const AGENTS = [{ name: 'ask', label: 'Ask' }] as unknown as AgentDescriptor[];

function renderPane(basename: string, reader?: RecordReaderApi) {
  window.history.replaceState(null, '', `${basename === '/' ? '' : basename}/ai/ask/conv-1`);
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <BrowserRouter basename={basename}>
        <RecordReaderContext.Provider value={reader ?? null}>
        <ChatPane
          agents={AGENTS}
          agentsLoading={false}
          agentsError={undefined}
          activeAgent="ask"
          chatApi="/api/v1/ai/agents/ask/chat"
          apiBase="/api/v1/ai"
          conversationId="conv-1"
          initialMessages={[]}
          pendingFirstMessageRef={{ current: null }}
          onSent={vi.fn()}
          onShare={vi.fn()}
        />
        </RecordReaderContext.Provider>
      </BrowserRouter>
    </I18nProvider>,
  );
}

let windowOpen: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.localStorage.clear();
  windowOpen = vi.fn();
  vi.stubGlobal('open', windowOpen);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const body = String(input).endsWith('/api/v1/meta/object/account')
        ? { item: { name: 'account', _packageId: 'com.acme.crm' } }
        : String(input).endsWith('/api/v1/meta/object/opportunity')
          ? { item: { name: 'opportunity', _packageId: 'com.acme.crm' } }
          : String(input).endsWith('/api/v1/meta/object/policy')
            ? { item: { name: 'policy', _packageId: 'com.acme.compliance' } }
            : { success: true, data: [] };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
});
afterEach(() => {
  answerNow.content = '';
  answerNow.recordCitations = undefined;
  answerNow.toolInvocations = undefined;
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('objectui#13037 — a record link in an answer opens the record in the console', () => {
  for (const [mount, basename, expected] of [
    ['a /_console/ mount', '/_console', '/_console/apps/com.acme.crm/account/record/acc_42'],
    ['a root mount', '/', '/apps/com.acme.crm/account/record/acc_42'],
  ] as const) {
    it(`under ${mount}: the record page, same tab, no dialog`, async () => {
      renderPane(basename);
      const link = await screen.findByRole('button', { name: 'Wayne Enterprises' });
      await act(async () => {
        fireEvent.click(link);
      });
      await waitFor(() => expect(window.location.pathname).toBe(expected));
      expect(document.querySelector('[data-streamdown="link-safety-modal"]')).toBeNull();
      expect(windowOpen).not.toHaveBeenCalled();
    });
  }
});

describe('objectstack#31869 — a list link in an answer opens the filtered list in the console', () => {
  for (const [mount, basename, expected] of [
    ['a /_console/ mount', '/_console', '/_console/apps/com.acme.crm/opportunity'],
    ['a root mount', '/', '/apps/com.acme.crm/opportunity'],
  ] as const) {
    it(`under ${mount}: the list page with the view and the filter, same tab, no dialog`, async () => {
      answerNow.content = LIST_ANSWER;
      renderPane(basename);
      const link = await screen.findByRole('button', { name: '12 open opportunities' });
      await act(async () => {
        fireEvent.click(link);
      });
      await waitFor(() => expect(window.location.pathname).toBe(expected));
      const params = new URLSearchParams(window.location.search);
      // Built from the parsed values: exactly the two keys, the filter equal to the link's.
      expect([...params.keys()].sort()).toEqual(['uf__filter', 'view']);
      expect(params.get('view')).toBe('all');
      expect(JSON.parse(params.get('uf__filter')!)).toEqual(LIST_FILTER);
      expect(document.querySelector('[data-streamdown="link-safety-modal"]')).toBeNull();
      expect(windowOpen).not.toHaveBeenCalled();
    });
  }
});

/**
 * objectstack#37365 (ADR-0160 D9) — a record citation's chip opens the cited
 * record through the same opener, at the cited section: `?section=ANCHOR`.
 * The console's assistant dock draws this same `ChatPane`, so the dock and
 * the `/ai` page open a citation alike. A quote from a related row opens the
 * root record the citation names, with no section.
 */
describe('objectstack#37365 — a record citation opens the record at the cited section', () => {
  const CITATIONS = [
    { object: 'policy', id: 'pol_7', context: 'policy_document', anchor: 'scope', quote: 'Applies to every contractor.' },
    { object: 'policy', id: 'pol_7', context: 'policy_document', quote: 'Revision 3 published' },
  ];

  for (const [mount, basename, prefix] of [
    ['a /_console/ mount', '/_console', '/_console'],
    ['a root mount', '/', ''],
  ] as const) {
    it(`under ${mount}: the chip opens /apps/APP/OBJ/record/ID?section=ANCHOR`, async () => {
      answerNow.recordCitations = CITATIONS;
      renderPane(basename);
      const chip = await screen.findByRole('button', { name: 'Applies to every contractor.' });
      await act(async () => {
        fireEvent.click(chip);
      });
      await waitFor(() => expect(window.location.pathname).toBe(`${prefix}/apps/com.acme.compliance/policy/record/pol_7`));
      expect(window.location.search).toBe('?section=scope');
    });
  }

  it('each click of a chip carries a fresh opened-state value, so the same chip opens the section again', async () => {
    answerNow.recordCitations = CITATIONS;
    renderPane('/');
    const opened = () => (window.history.state?.usr as Record<string, unknown> | undefined)?.[RECORD_SECTION_OPENED_STATE];
    const click = async () => {
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Applies to every contractor.' }));
      });
      await waitFor(() => expect(typeof opened()).toBe('string'));
      return opened();
    };
    const first = await click();
    expect(window.location.search).toBe('?section=scope');
    await act(async () => {
      window.history.replaceState(null, '', window.location.href);
    });
    const second = await click();
    expect(window.location.search).toBe('?section=scope');
    expect(second).not.toBe(first);
  });

  it('a quote from a related row opens the root record, with no section', async () => {
    answerNow.recordCitations = CITATIONS;
    renderPane('/');
    const chip = await screen.findByRole('button', { name: 'Revision 3 published' });
    await act(async () => {
      fireEvent.click(chip);
    });
    await waitFor(() => expect(window.location.pathname).toBe('/apps/com.acme.compliance/policy/record/pol_7'));
    expect(window.location.search).toBe('');
  });
});

/**
 * objectstack#39507 — with a body reader mounted (`RecordReaderContext`), only
 * a record opened FOR a passage goes to it: a cited quote, or a record link of
 * an answer that cites passages of that record. A plain record link and the
 * `open_record` card still open the record page.
 */
describe('objectstack#39507 — only a cited open reaches the body reader', () => {
  const CITATION = { object: 'policy', id: 'pol_7', context: 'policy_document', anchor: 'scope', quote: 'Applies to every contractor on site.' };
  const reader = () => ({ open: vi.fn() });

  it('a quoted cited passage opens in the reader at the passage, and the page does not move', async () => {
    answerNow.content = `- Scope: "${CITATION.quote}"`;
    answerNow.recordCitations = [CITATION];
    const r = reader();
    renderPane('/', r);
    await waitFor(() => expect(document.querySelector('[data-cited-passage]')).not.toBeNull());
    await act(async () => {
      fireEvent.click(document.querySelector('[data-cited-passage]')!);
    });
    expect(r.open).toHaveBeenCalledTimes(1);
    expect(r.open.mock.calls[0][0]).toEqual({
      objectName: 'policy',
      recordId: 'pol_7',
      anchor: 'scope',
      quote: CITATION.quote,
      context: 'policy_document',
    });
    expect(window.location.pathname).toBe('/ai/ask/conv-1');
  });

  it('a cited answer\'s record link opens in the reader with the passages it cites', async () => {
    answerNow.content = `- Scope: "${CITATION.quote}"\n\n**出处**\n- [Site safety policy](/record/policy/pol_7)`;
    answerNow.recordCitations = [CITATION];
    const r = reader();
    renderPane('/', r);
    await waitFor(() => expect(document.querySelector('[data-cited-passage]')).not.toBeNull());
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Site safety policy' }));
    });
    expect(r.open).toHaveBeenCalledTimes(1);
    expect(r.open.mock.calls[0][0]).toEqual({ objectName: 'policy', recordId: 'pol_7', siblingQuotes: [CITATION.quote] });
  });

  it('a plain record link still opens the record page; the reader is not called', async () => {
    const r = reader();
    renderPane('/', r);
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Wayne Enterprises' }));
    });
    await waitFor(() => expect(window.location.pathname).toBe('/apps/com.acme.crm/account/record/acc_42'));
    expect(r.open).not.toHaveBeenCalled();
  });

  it('the open_record card still opens the record page; the reader is not called', async () => {
    answerNow.content = 'Here is the record.';
    answerNow.toolInvocations = [
      {
        toolCallId: 't1',
        toolName: 'open_record',
        state: 'output-available',
        recordHandoff: { objectName: 'account', recordId: 'acc_42', label: 'Wayne Enterprises' },
      },
    ];
    const r = reader();
    renderPane('/', r);
    let open = screen.queryByTestId('record-handoff-open');
    if (!open) {
      fireEvent.click(await screen.findByText(/open_record|Open this record|Open the record/i));
      open = await screen.findByTestId('record-handoff-open');
    }
    await act(async () => {
      fireEvent.click(open!);
    });
    await waitFor(() => expect(window.location.pathname).toBe('/apps/com.acme.crm/account/record/acc_42'));
    expect(r.open).not.toHaveBeenCalled();
  });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38463 — on the app's `ai:chat` page (ruling 7302940124) an
 * answer's in-app record and list links and the draft review card's Studio
 * links open in a new tab, so the conversation stays where it is. The drawer
 * keeps ui ADR-0057 A3 same-tab navigation, and the record-write card's
 * 打开完整表单 stays in this tab on both hosts (its draft rides router state).
 *
 * ## Real subjects
 *
 * The real `ChatPane` under a real `BrowserRouter` with a `/_console`
 * basename, the real `appOfObject` read over a stubbed `fetch`, the real
 * address builders. Stand-ins: `ChatbotEnhanced` (it records the handlers the
 * pane passes, which each case calls the way the renderer's click does; the
 * renderer's own clicks are pinned in plugin-chatbot) and the chat hooks.
 *
 * The page host's open happens once, after the one metadata read the address
 * needs (record and list), or inside the call with nothing awaited (review);
 * every open carries `noopener,noreferrer`.
 */

import '@testing-library/jest-dom/vitest';
// AiChatPage reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import React from 'react';

type Handlers = {
  onOpenRecord?: (h: { objectName: string; recordId: string; anchor?: string }) => Promise<void> | void;
  onOpenList?: (t: { objectName: string; view?: string; filter?: { logic: 'and' | 'or'; conditions: unknown[] } }) => Promise<void> | void;
  onOpenReviewLink?: (path: string) => void;
  reviewLinkHref?: (path: string) => string;
  onOpenRecordForm?: (w: {
    operation: 'create' | 'update';
    objectName: string;
    recordId?: string;
    fields: Array<{ name: string; value: unknown }>;
  }) => Promise<void> | void;
};
const seen = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));

vi.mock('@object-ui/plugin-chatbot', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ChatbotEnhanced: (props: Record<string, unknown>) => {
      seen.props = props;
      return <div data-testid="chatbot" />;
    },
    useObjectChat: () => ({
      messages: [],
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
const START = '/_console/apps/com.acme.crm/component/ai/chat?c=conv-1';
const LIST_FILTER = { logic: 'and' as const, conditions: [{ field: 'stage', operator: 'equals', value: 'open' }] };

function renderPane(openLinksInNewTab?: boolean) {
  window.history.replaceState(null, '', START);
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <BrowserRouter basename="/_console">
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
          {...(openLinksInNewTab === undefined ? {} : { openLinksInNewTab })}
        />
      </BrowserRouter>
    </I18nProvider>,
  );
  return seen.props as Handlers;
}

/** The order the stubs were reached in: each metadata read, then each open. */
let events: string[];
let windowOpen: ReturnType<typeof vi.fn>;
const here = () => `${window.location.pathname}${window.location.search}`;

beforeEach(() => {
  window.localStorage.clear();
  seen.props = {};
  events = [];
  windowOpen = vi.fn((url: string) => {
    events.push(`open ${url}`);
    return null;
  });
  vi.stubGlobal('open', windowOpen);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const owner: Record<string, string> = { policy: 'com.acme.compliance', opportunity: 'com.acme.crm', crm_lead: 'com.acme.crm' };
      const object = url.match(/\/api\/v1\/meta\/object\/([^/?]+)$/)?.[1];
      if (object) events.push(`read ${object}`);
      const body = object && owner[object] ? { item: { name: object, _packageId: owner[object] } } : { success: true, data: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('objectstack#38463 — the page host opens an answer\'s links in a new tab', () => {
  it('a record citation opens /_console/apps/APP/OBJ/record/ID?section=ANCHOR in a new tab, after the read, and the page stays', async () => {
    const h = renderPane(true);
    await act(async () => {
      await h.onOpenRecord!({ objectName: 'policy', recordId: 'pol_7', anchor: 'scope' });
    });
    expect(windowOpen).toHaveBeenCalledTimes(1);
    expect(windowOpen).toHaveBeenCalledWith(
      '/_console/apps/com.acme.compliance/policy/record/pol_7?section=scope',
      '_blank',
      'noopener,noreferrer',
    );
    expect(events).toEqual(['read policy', 'open /_console/apps/com.acme.compliance/policy/record/pol_7?section=scope']);
    // navigate was not called: the address is the chat page's, and the pane is still mounted.
    expect(here()).toBe(START);
    expect(screen.getByTestId('chatbot')).toBeInTheDocument();
  });

  it('a list link opens the filtered list in a new tab, with the basename', async () => {
    const h = renderPane(true);
    await act(async () => {
      await h.onOpenList!({ objectName: 'opportunity', view: 'all', filter: LIST_FILTER });
    });
    expect(windowOpen).toHaveBeenCalledTimes(1);
    const [url, target, features] = windowOpen.mock.calls[0] as [string, string, string];
    expect([target, features]).toEqual(['_blank', 'noopener,noreferrer']);
    const opened = new URL(url, 'http://x');
    expect(opened.pathname).toBe('/_console/apps/com.acme.crm/opportunity');
    expect(opened.searchParams.get('view')).toBe('all');
    expect(JSON.parse(opened.searchParams.get('uf__filter')!)).toEqual(LIST_FILTER);
    expect(events[0]).toBe('read opportunity');
    expect(here()).toBe(START);
    expect(screen.getByTestId('chatbot')).toBeInTheDocument();
  });

  it('a review link opens the anchor\'s own basename-carrying href in a new tab, inside the call', () => {
    const h = renderPane(true);
    const path = '/studio/acme/data?changes=review';
    // No act, no await: the open has happened by the time the call returns.
    h.onOpenReviewLink!(path);
    expect(windowOpen).toHaveBeenCalledTimes(1);
    expect(windowOpen).toHaveBeenCalledWith(h.reviewLinkHref!(path), '_blank', 'noopener,noreferrer');
    expect(h.reviewLinkHref!(path)).toBe('/_console/studio/acme/data?changes=review');
    expect(events).toEqual(['open /_console/studio/acme/data?changes=review']);
    expect(here()).toBe(START);
    expect(screen.getByTestId('chatbot')).toBeInTheDocument();
  });

  it('打开完整表单 still navigates in this tab, with its draft in router state', async () => {
    const h = renderPane(true);
    await act(async () => {
      await h.onOpenRecordForm!({ operation: 'create', objectName: 'crm_lead', fields: [{ name: 'name', value: '张伟' }] });
    });
    expect(windowOpen).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/_console/apps/com.acme.crm/crm_lead/new');
    expect(window.history.state?.usr).toBeTruthy();
  });
});

describe('objectstack#38463 — the drawer host (no prop) keeps same-tab navigation', () => {
  it('a record citation navigates in this tab, with the opened-state value', async () => {
    const h = renderPane();
    await act(async () => {
      await h.onOpenRecord!({ objectName: 'policy', recordId: 'pol_7', anchor: 'scope' });
    });
    expect(windowOpen).not.toHaveBeenCalled();
    expect(here()).toBe('/_console/apps/com.acme.compliance/policy/record/pol_7?section=scope');
    expect(typeof window.history.state?.usr?.[Object.keys(window.history.state.usr)[0]!]).toBe('string');
  });

  it('a list link navigates in this tab', async () => {
    const h = renderPane();
    await act(async () => {
      await h.onOpenList!({ objectName: 'opportunity', view: 'all' });
    });
    expect(windowOpen).not.toHaveBeenCalled();
    expect(here()).toBe('/_console/apps/com.acme.crm/opportunity?view=all');
  });

  it('a review link navigates in this tab', async () => {
    const h = renderPane();
    await act(async () => {
      h.onOpenReviewLink!('/studio/acme/data?changes=review');
    });
    expect(windowOpen).not.toHaveBeenCalled();
    expect(here()).toBe('/_console/studio/acme/data?changes=review');
  });

  it('打开完整表单 navigates in this tab', async () => {
    const h = renderPane(false);
    await act(async () => {
      await h.onOpenRecordForm!({ operation: 'create', objectName: 'crm_lead', fields: [{ name: 'name', value: '张伟' }] });
    });
    expect(windowOpen).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/_console/apps/com.acme.crm/crm_lead/new');
  });
});

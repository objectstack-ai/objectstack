/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#27626 — the inbox and approvals feeds poll only as the fallback
 * of a push channel, and then at 60 s or slower.
 *
 * The bell polled `sys_inbox_message` every 10 s and `approvals/requests` every
 * 30 s on every console page; one measuring tab had sent more than 110 000
 * requests in a working day. The platform serves no realtime channel today
 * (discovery's `websockets` capability is off), so the fallback is what runs,
 * and the seam a host would report a channel through is pinned beside it:
 *
 *  - no channel: each feed reads at mount, then once per 60 s — never sooner;
 *  - a channel open: no poll at all, however long the page stays up, and a
 *    pushed change reads exactly the feed it names, once;
 *  - the channel closing: one read per feed at once, then the 60 s fallback;
 *  - returning to the tab while the channel is open reads nothing.
 *
 * Counted as requests both feeds actually send, under fake timers (the
 * `sharedUserFeeds.hiddenStop-12439` technique).
 */
// Pay the source's dynamic import at collection, never inside a case's clocked
// window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { notifyDataChanged } from '@object-ui/react';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', email: 'u1@example.com' } }),
}));

const inboxFinds: string[] = [];
const fakeAdapter = {
  find: (object: string) => {
    if (object === 'sys_inbox_message') inboxFinds.push(object);
    return Promise.resolve({ data: [] });
  },
  getObjectSchema(this: { getClient(): any }, name: string) {
    return this.getClient()
      .meta.getItem('object', name)
      .then((res: any) => (res && typeof res === 'object' && 'item' in res ? res.item : res));
  },
  getClient: () => undefined,
};
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => fakeAdapter }));

import {
  useSharedInboxFeed,
  useSharedPendingApprovalsCount,
  setUserFeedPushChannelOpen,
  notifyUserFeedPushed,
  __resetSharedUserFeeds,
  __markFirstPainted,
} from '../sharedUserFeeds';

/** The fallback cadence the card asks for: 60 s or slower. */
const FALLBACK_MS = 60_000;

const approvalsReads = () =>
  (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) =>
    String(c[0]).includes('/api/v1/approvals/requests'),
  ).length;
const reads = () => ({ approvals: approvalsReads(), inbox: inboxFinds.length });

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
}

function mountBothFeeds() {
  return renderHook(() => {
    useSharedInboxFeed();
    useSharedPendingApprovalsCount();
  });
}

async function setChannel(open: boolean): Promise<void> {
  await act(async () => {
    setUserFeedPushChannelOpen(open);
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  inboxFinds.length = 0;
  setHidden(false);
  __resetSharedUserFeeds();
  __markFirstPainted();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{"data":[],"total":0}', { status: 200 }))),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setHidden(false);
  __resetSharedUserFeeds();
});

describe('objectstack#27626 — the bell polls only as the fallback of a push channel', () => {
  it('with no channel, each feed reads at mount and then once per 60 s, never sooner', async () => {
    mountBothFeeds();
    await settle();
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });

    await advance(FALLBACK_MS - 1);
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });

    await advance(1);
    expect(reads()).toEqual({ approvals: 2, inbox: 2 });

    // objectstack#32627: every answer here is the same empty one, so each
    // tick that finds nothing new waits longer for the next (120 s, then the
    // 180 s ceiling): ticks at 180, 360 and 540 s, never one sooner than 60 s.
    await advance(9 * FALLBACK_MS);
    expect(reads()).toEqual({ approvals: 5, inbox: 5 });
  });

  it('objectstack#32627 CONTROL: approvals whose answer changes on every read keep the 60 s fallback', async () => {
    let total = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        total += 1;
        return Promise.resolve(new Response(JSON.stringify({ data: [], total }), { status: 200 }));
      }),
    );
    mountBothFeeds();
    await settle();
    await advance(10 * FALLBACK_MS);
    // The inbox still answers the same empty window; the approvals do not.
    expect(reads()).toEqual({ approvals: 11, inbox: 5 });
  });

  it('with a channel open, nothing polls, and a pushed change reads only its own feed', async () => {
    mountBothFeeds();
    await settle();
    await setChannel(true);
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });

    await advance(10 * FALLBACK_MS);
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      notifyUserFeedPushed('inbox');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(reads()).toEqual({ approvals: 1, inbox: 2 });

    await act(async () => {
      notifyUserFeedPushed('approvals');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(reads()).toEqual({ approvals: 2, inbox: 2 });

    // A pushed read arms no poll behind it.
    await advance(10 * FALLBACK_MS);
    expect(reads()).toEqual({ approvals: 2, inbox: 2 });
  });

  it('a channel already open when the bell mounts reads once and then waits for pushes', async () => {
    await setChannel(true);
    mountBothFeeds();
    await settle();
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });

    await advance(10 * FALLBACK_MS);
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });
  });

  it('the channel closing reads each feed once at once, then resumes the 60 s fallback', async () => {
    mountBothFeeds();
    await settle();
    await setChannel(true);
    await advance(5 * FALLBACK_MS);
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });

    await setChannel(false);
    expect(reads()).toEqual({ approvals: 2, inbox: 2 });

    await advance(FALLBACK_MS - 1);
    expect(reads()).toEqual({ approvals: 2, inbox: 2 });
    await advance(1);
    expect(reads()).toEqual({ approvals: 3, inbox: 3 });
  });

  it('returning to the tab while the channel is open reads nothing', async () => {
    mountBothFeeds();
    await settle();
    await setChannel(true);

    setHidden(true);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });
    setHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(reads()).toEqual({ approvals: 1, inbox: 1 });
  });

  it('a pushed change for a feed nobody shows reads nothing', async () => {
    const { unmount } = mountBothFeeds();
    await settle();
    unmount();
    await act(async () => {
      notifyUserFeedPushed('inbox');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });
  });
});

describe('objectstack#47919 — a decision taken in this tab reads the waiting count at once', () => {
  /** The server's waiting requests; a decision takes one away. */
  let waiting = 1;
  let held: Array<() => void> | null = null;

  beforeEach(() => {
    waiting = 1;
    held = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        const body = JSON.stringify({ data: [], total: waiting });
        const answer = () => new Response(body, { status: 200 });
        if (!held) return Promise.resolve(answer());
        return new Promise((resolve) => held!.push(() => resolve(answer())));
      }),
    );
  });

  const announce = (objectName: string) =>
    act(async () => {
      notifyDataChanged({ objectName });
      await vi.advanceTimersByTimeAsync(0);
    });

  it('the last request decided: the badge reads zero without a poll or a reload', async () => {
    const { result } = renderHook(() => useSharedPendingApprovalsCount());
    await settle();
    expect(result.current).toBe(1);

    waiting = 0;
    await announce('sys_approval_request');
    expect(result.current).toBe(0);
    expect(approvalsReads()).toBe(2);
  });

  it('a decision announced while a read is out is followed by one more read', async () => {
    const { result } = renderHook(() => useSharedPendingApprovalsCount());
    await settle();

    // The poll's read is answered from before the decision.
    held = [];
    await advance(FALLBACK_MS);
    expect(held).toHaveLength(1);
    const stale = held[0];
    held = null;
    waiting = 0;
    await announce('sys_approval_request');
    await announce('sys_approval_request');
    expect(approvalsReads()).toBe(2);

    await act(async () => {
      stale();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toBe(0);
    expect(approvalsReads()).toBe(3);
  });

  it('decided on a page that shows no count (the phone): the count is read when it is shown again', async () => {
    const first = renderHook(() => useSharedPendingApprovalsCount());
    await settle();
    first.unmount();

    waiting = 0;
    await announce('sys_approval_request');
    expect(approvalsReads()).toBe(1);

    const second = renderHook(() => useSharedPendingApprovalsCount());
    await settle();
    expect(second.result.current).toBe(0);
    expect(approvalsReads()).toBe(2);
  });

  it('CONTROL: shown again with nothing decided in between, a fresh answer is not read again', async () => {
    const first = renderHook(() => useSharedPendingApprovalsCount());
    await settle();
    first.unmount();
    renderHook(() => useSharedPendingApprovalsCount());
    await settle();
    expect(approvalsReads()).toBe(1);
  });

  it('CONTROL: another object, the inbox feed, and a feed nobody shows read nothing', async () => {
    const { unmount } = mountBothFeeds();
    await settle();
    await announce('showcase_invoice');
    expect(reads()).toEqual({ approvals: 1, inbox: 1 });
    await announce('sys_approval_request');
    expect(reads()).toEqual({ approvals: 2, inbox: 1 });

    unmount();
    await announce('sys_approval_request');
    expect(reads()).toEqual({ approvals: 2, inbox: 1 });
  });
});

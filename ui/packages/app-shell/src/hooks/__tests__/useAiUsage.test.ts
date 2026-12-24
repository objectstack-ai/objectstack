/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * useAiUsage (ADR-0057 #8) — fetches the D5-safe usage fractions of the ONE AI
 * quota pool (objectui#8524), is inert without an apiBase, fails soft on a
 * non-2xx / missing endpoint, and refetches on the chat engine's post-turn / 429
 * nudge. The reader is strict: `{ pool, breakdown?, credits? }` and nothing else.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useAiUsage } from '../useAiUsage';
import { AI_USAGE_REFRESH_EVENT } from '@object-ui/plugin-chatbot';
import { PLATFORM_LOCALE_READ_ALIASES, PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';

const POOL = { planType: 'free', fraction: 0.5, unmetered: false, resetKind: 'weekly', resetsAt: null, upgrade: true, topUp: false };

/** The cloud endpoint's answer since the single-pool ruling: one pool + its read-only split. */
const RESP = { pool: POOL, breakdown: { build: 0.3, dataChat: 0.2 } };

function okResponse(body: unknown) {
  return { headers: new Headers(), ok: true, status: 200, json: async () => body } as unknown as Response;
}

describe('useAiUsage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches {apiBase}/usage with credentials and exposes the pool and its split', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse(RESP));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));

    await waitFor(() => expect(result.current.usage).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/ai/usage',
      expect.objectContaining({ method: 'GET', credentials: 'include' }),
    );
    expect(result.current.usage).toEqual({ pool: POOL, breakdown: { build: 0.3, dataChat: 0.2 } });
    expect(result.current.error).toBeUndefined();
  });

  // Optional by the upstream ruling (cloud ADR-0015): an absent split is a
  // normal reading, never the parse-failure branch (objectui#8524).
  it('reads a payload with no `breakdown` as the pool alone — not a parse failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse({ pool: POOL })));

    const { result } = renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));

    await waitFor(() => expect(result.current.usage).not.toBeNull());
    expect(result.current.usage).toEqual({ pool: POOL });
    expect(result.current.error).toBeUndefined();
  });

  it('reads a `breakdown` whose members are both null (split not measured) as a normal reading', async () => {
    const body = { pool: { ...POOL, fraction: null }, breakdown: { build: null, dataChat: null } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(body)));

    const { result } = renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));

    await waitFor(() => expect(result.current.usage).not.toBeNull());
    expect(result.current.usage).toEqual(body);
    expect(result.current.error).toBeUndefined();
  });

  // The strict reader, pinned: the retired per-meter answer is not a second
  // dialect this hook understands. It parses to `null` and says so in `error`.
  it('does not read the retired per-meter `{ meters }` answer — usage null, error set', async () => {
    const meter = { planType: 'free', fraction: 0.5, unmetered: false, resetKind: 'daily', resetsAt: null, upgrade: true, topUp: false };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse({ meters: { build: meter, dataChat: meter } })));

    const { result } = renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.usage).toBeNull();
  });

  it('does not read a `breakdown` whose members are not fractions — usage null, error set', async () => {
    const body = { pool: POOL, breakdown: { build: '30%', dataChat: 0.2 } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(body)));

    const { result } = renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.usage).toBeNull();
  });

  // cloud#5832 / objectstack#41633 — once the credit ledger is on, the answer
  // carries the balance in credits beside the pool.
  describe('optional `credits`', () => {
    const CREDITS = {
      balance: 12340.5,
      includedRemaining: 11840.5,
      purchasedRemaining: 500,
      usedThisMonth: 3210.25,
      nextGrantAt: '2027-01-01T00:00:00.000Z',
    };
    const NOTICE = {
      messages: { en: 'Credits used up.', 'zh-Hans': '积分已用完。', ja: 'クレジットを使い切りました。', es: 'Créditos agotados.' },
      actionLabels: { en: 'Top up credits', 'zh-Hans': '充值积分', ja: 'クレジットを追加購入', es: 'Recargar créditos' },
    };
    const CREDIT_POOL = { ...POOL, planType: 'paid', resetKind: 'monthly', resetsAt: CREDITS.nextGrantAt, upgrade: false, topUp: false };

    async function read(body: unknown) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(body)));
      const { result, unmount } = renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));
      await waitFor(() => expect(result.current.usage !== null || result.current.error !== undefined).toBe(true));
      // The last reader leaving forgets the shared reading, so a second `read` asks again.
      unmount();
      return result.current;
    }

    it('reads a valid `credits` beside the pool and its split', async () => {
      const body = { pool: CREDIT_POOL, breakdown: { build: null, dataChat: null }, credits: CREDITS };
      const r = await read(body);
      expect(r.usage).toEqual(body);
      expect(r.error).toBeUndefined();
    });

    it('reads a spent balance with its notice, with or without a button label', async () => {
      const spent = { ...CREDITS, balance: 0, includedRemaining: 0, purchasedRemaining: 0 };
      const r = await read({ pool: CREDIT_POOL, credits: { ...spent, notice: NOTICE } });
      expect(r.usage?.credits).toEqual({ ...spent, notice: NOTICE });
      const dev = await read({ pool: CREDIT_POOL, credits: { ...spent, notice: { messages: NOTICE.messages } } });
      expect(dev.usage?.credits).toEqual({ ...spent, notice: { messages: NOTICE.messages } });
    });

    it('copies `credits` to its declared fields only', async () => {
      const r = await read({ pool: CREDIT_POOL, credits: { ...CREDITS, totalTokens: 123, model: 'x' } });
      expect(r.usage?.credits).toEqual(CREDITS);
    });

    it('with no `credits` (self-hosted, no ledger, an older backend) reads the pool as before', async () => {
      const r = await read(RESP);
      expect(r.usage).toEqual(RESP);
      expect(r.usage).not.toHaveProperty('credits');
    });

    it.each([
      ['a string', 'plenty'],
      ['a negative balance', { ...CREDITS, balance: -1 }],
      ['a balance as text', { ...CREDITS, balance: '12340' }],
      ['no usedThisMonth', { ...CREDITS, usedThisMonth: undefined }],
      ['a nextGrantAt that is no date', { ...CREDITS, nextGrantAt: 'soon' }],
      ['a notice with no English', { ...CREDITS, notice: { messages: { zh: 'x', ja: 'x', es: 'x' } } }],
      ['a button label with no English', { ...CREDITS, notice: { ...NOTICE, actionLabels: { es: 'x' } } }],
    ])('drops a malformed `credits` (%s) on its own — the pool and its split still stand', async (_label, credits) => {
      const r = await read({ ...RESP, credits });
      expect(r.usage).toEqual(RESP);
      expect(r.usage).not.toHaveProperty('credits');
      expect(r.error).toBeUndefined();
    });

    // objectstack#43224 — the "AI has stopped" banner (cloud#5835).
    describe('the banner on `credits`', () => {
      const SPENT = { ...CREDITS, balance: 0, includedRemaining: 0, purchasedRemaining: 0 };
      const MEMBER = { audience: 'member', messages: NOTICE.messages };
      const ADMIN = {
        audience: 'admin',
        messages: NOTICE.messages,
        action: { kind: 'topUp', labels: NOTICE.actionLabels, url: 'https://cloud.example/topup?quantity=10' },
      };

      it.each([
        ['a member: the sentence alone', MEMBER],
        ['an administrator with the one-click address', ADMIN],
        ['an administrator with no address', { ...ADMIN, action: { kind: 'upgrade', labels: NOTICE.actionLabels } }],
      ])('reads %s', async (_label, banner) => {
        const r = await read({ pool: CREDIT_POOL, credits: { ...SPENT, banner } });
        expect(r.usage?.credits).toEqual({ ...SPENT, banner });
      });

      it('copies the banner to its declared fields only', async () => {
        const r = await read({ pool: CREDIT_POOL, credits: { ...SPENT, banner: { ...MEMBER, html: '<b>x</b>' } } });
        expect(r.usage?.credits?.banner).toEqual(MEMBER);
      });

      it.each([
        ['null', null],
        ['an unknown audience', { ...MEMBER, audience: 'guest' }],
        ['a sentence with no English', { ...MEMBER, messages: { zh: 'x', ja: 'x', es: 'x' } }],
        ['an action that is no object', { ...ADMIN, action: 'topUp' }],
        ['an unknown kind', { ...ADMIN, action: { ...ADMIN.action, kind: 'call' } }],
        ['a button label with no English', { ...ADMIN, action: { ...ADMIN.action, labels: { en: 1, es: 'x' } } }],
        ['a script address', { ...ADMIN, action: { ...ADMIN.action, url: 'javascript:alert(1)' } }],
        ['a relative address', { ...ADMIN, action: { ...ADMIN.action, url: '/billing' } }],
      ])('drops a malformed banner (%s) on its own: the balance and its notice still stand', async (_label, banner) => {
        const r = await read({ pool: CREDIT_POOL, credits: { ...SPENT, notice: NOTICE, banner } });
        expect(r.usage?.credits).toEqual({ ...SPENT, notice: NOTICE });
      });
    });

    // objectstack#44934 — the copy keeps every platform language the server sends.
    describe('the languages of the server copy', () => {
      const EVERY = Object.fromEntries(PLATFORM_LOCALE_TAGS.map((tag) => [tag, `text ${tag}`]));
      const messagesOf = async (messages: unknown) =>
        (await read({ pool: CREDIT_POOL, credits: { ...CREDITS, notice: { messages } } })).usage?.credits?.notice?.messages;

      it('keeps every language of the platform table under its tag', async () => {
        expect(await messagesOf(EVERY)).toEqual(EVERY);
      });

      it('reads every alias spelling of the table to its tag', async () => {
        for (const [alias, tag] of Object.entries(PLATFORM_LOCALE_READ_ALIASES)) {
          const english = tag === 'en' ? {} : { en: 'x' };
          expect(await messagesOf({ ...english, [alias]: 'aliased' }), alias).toEqual({ ...english, [tag]: 'aliased' });
        }
      });

      it("the platform's own tag wins over an alias of it, in either order", async () => {
        expect(await messagesOf({ en: 'x', zh: 'alias', 'zh-Hans': 'tag' })).toEqual({ en: 'x', 'zh-Hans': 'tag' });
        expect(await messagesOf({ en: 'x', 'zh-Hans': 'tag', zh: 'alias' })).toEqual({ en: 'x', 'zh-Hans': 'tag' });
      });

      it('a language that is missing or no string, and a key the table does not name, are only absent', async () => {
        expect(await messagesOf({ en: 'x', ko: 7, fr: null, xx: 'y', constructor: 'z' })).toEqual({ en: 'x' });
      });
    });

    // objectstack#41633 step 3 — this environment's month, split (cloud#6014).
    describe('the month split on `credits`', () => {
      const SPLIT_WIRE = {
        environmentUsedThisMonth: 3000,
        bySource: { chat: 1800, agent_run: 900, web_search: 120, agent_test: 180 },
        webSearches: { count: 12, credits: 120 },
        byMemberScope: 'organization',
        byMember: [
          { userId: 'u1', name: 'Ada', credits: 2000 },
          { userId: 'u2', name: 'Grace', credits: 600 },
        ],
        byMemberOther: 400,
      };

      it('reads the split into `credits.split`, the server figures as sent', async () => {
        const r = await read({ pool: CREDIT_POOL, credits: { ...CREDITS, ...SPLIT_WIRE } });
        expect(r.usage?.credits).toEqual({
          ...CREDITS,
          split: {
            total: 3000,
            bySource: { chat: 1800, agent_run: 900, web_search: 120, agent_test: 180 },
            webSearches: { count: 12, credits: 120 },
            members: {
              scope: 'organization',
              lines: [
                { userId: 'u1', name: 'Ada', credits: 2000 },
                { userId: 'u2', name: 'Grace', credits: 600 },
              ],
              other: 400,
            },
          },
        });
      });

      it("a member's own view has their line and no one else's total", async () => {
        const r = await read({
          pool: CREDIT_POOL,
          credits: { ...CREDITS, environmentUsedThisMonth: 3000, byMemberScope: 'self', byMember: [{ userId: 'u2', credits: 600 }], byMemberOther: 2400 },
        });
        expect(r.usage?.credits?.split?.members).toEqual({ scope: 'self', lines: [{ userId: 'u2', credits: 600 }] });
      });

      it('a source this build does not know counts as other, so the parts still add up', async () => {
        const r = await read({
          pool: CREDIT_POOL,
          credits: { ...CREDITS, environmentUsedThisMonth: 100, bySource: { chat: 60, voice: 30, other: 10 } },
        });
        expect(r.usage?.credits?.split?.bySource).toEqual({ chat: 60, other: 40 });
      });

      it('with no environment total there is no split, and the balance stands', async () => {
        const { environmentUsedThisMonth: _omit, ...rest } = SPLIT_WIRE;
        const r = await read({ pool: CREDIT_POOL, credits: { ...CREDITS, ...rest } });
        expect(r.usage?.credits).toEqual(CREDITS);
      });

      it('an unreadable member split drops alone; the source split stands', async () => {
        const r = await read({
          pool: CREDIT_POOL,
          credits: { ...CREDITS, ...SPLIT_WIRE, byMember: [{ userId: 'u1', credits: -5 }] },
        });
        expect(r.usage?.credits?.split?.members).toBeUndefined();
        expect(r.usage?.credits?.split?.bySource.chat).toBe(1800);
      });
    });
  });

  it('fails soft on a non-2xx (endpoint absent on an older backend) — usage stays null', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404 } as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.usage).toBeNull();
  });

  it('is inert without an apiBase (no fetch)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useAiUsage({ apiBase: undefined }));
    // give any effect a tick
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.usage).toBeNull();
  });

  it('refetches on the AI_USAGE_REFRESH_EVENT nudge (post-turn / 429)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse(RESP));
    vi.stubGlobal('fetch', fetchMock);

    renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    act(() => {
      window.dispatchEvent(new CustomEvent(AI_USAGE_REFRESH_EVENT));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  // objectstack#43224 — the banner on every page and the chat header draw one
  // reading, so they cost one request between them.
  describe('one reading, shared by every reader of an address', () => {
    /** A server that holds each answer until the test sends it. */
    function heldServer() {
      const sends: Array<(body: unknown) => Promise<void>> = [];
      const fetchMock = vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            sends.push(async (body) => {
              await act(async () => resolve(okResponse(body)));
            });
          }),
      );
      vi.stubGlobal('fetch', fetchMock);
      return { fetchMock, sends };
    }
    const at = (fraction: number) => ({ pool: { ...POOL, fraction } });
    const mount = () => renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));

    afterEach(() => {
      vi.useRealTimers();
    });

    it('readers that mount together, and one that mounts later, get one answer from one request', async () => {
      const { fetchMock, sends } = heldServer();
      const a = mount();
      const b = mount();
      await sends[0](RESP);
      expect(a.result.current.usage).toEqual(RESP);
      expect(b.result.current.usage).toEqual(RESP);

      const late = mount();
      expect(late.result.current.usage).toEqual(RESP);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('a nudge asks once for all of them, and a late answer to the earlier request is dropped', async () => {
      const { fetchMock, sends } = heldServer();
      const a = mount();
      const b = mount();
      act(() => {
        window.dispatchEvent(new CustomEvent(AI_USAGE_REFRESH_EVENT));
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await sends[1](at(0.9));
      await sends[0](at(0.1));
      expect(a.result.current.usage?.pool.fraction).toBe(0.9);
      expect(b.result.current.usage?.pool.fraction).toBe(0.9);
      expect(a.result.current.loading).toBe(false);
    });

    it('a reader that mounts after the held answer went stale sees it at once and has it asked again', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const { fetchMock, sends } = heldServer();
      const a = mount();
      await sends[0](at(0.1));
      vi.setSystemTime(Date.now() + 31_000);

      const late = mount();
      expect(late.result.current.usage?.pool.fraction).toBe(0.1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await sends[1](at(0.4));
      expect(a.result.current.usage?.pool.fraction).toBe(0.4);
      expect(late.result.current.usage?.pool.fraction).toBe(0.4);
    });

    it('forgets the reading when its last reader leaves, and stops listening', async () => {
      const { fetchMock, sends } = heldServer();
      const a = mount();
      await sends[0](RESP);
      a.unmount();
      window.dispatchEvent(new CustomEvent(AI_USAGE_REFRESH_EVENT));
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const next = mount();
      expect(next.result.current.usage).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});

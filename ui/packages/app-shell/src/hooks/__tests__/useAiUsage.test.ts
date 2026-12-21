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
      messages: { en: 'Credits used up.', zh: '积分已用完。', ja: 'クレジットを使い切りました。', es: 'Créditos agotados.' },
      actionLabels: { en: 'Top up credits', zh: '充值积分', ja: 'クレジットを追加購入', es: 'Recargar créditos' },
    };
    const CREDIT_POOL = { ...POOL, planType: 'paid', resetKind: 'monthly', resetsAt: CREDITS.nextGrantAt, upgrade: false, topUp: false };

    async function read(body: unknown) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse(body)));
      const { result } = renderHook(() => useAiUsage({ apiBase: '/api/v1/ai' }));
      await waitFor(() => expect(result.current.usage !== null || result.current.error !== undefined).toBe(true));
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
      ['a notice missing a language', { ...CREDITS, notice: { messages: { en: 'x', zh: 'x', ja: 'x' } } }],
      ['a button label missing a language', { ...CREDITS, notice: { ...NOTICE, actionLabels: { en: 'x' } } }],
    ])('drops a malformed `credits` (%s) on its own — the pool and its split still stand', async (_label, credits) => {
      const r = await read({ ...RESP, credits });
      expect(r.usage).toEqual(RESP);
      expect(r.usage).not.toHaveProperty('credits');
      expect(r.error).toBeUndefined();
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
});

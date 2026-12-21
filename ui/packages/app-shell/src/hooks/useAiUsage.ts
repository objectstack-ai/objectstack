/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * ADR-0057 #8 — the console AI usage indicator's data hook.
 *
 * Fetches `GET {apiBase}/usage` (the cloud runtime's read-only companion to the
 * token guardrail) and exposes the headroom of the environment's ONE AI quota
 * pool, which the ChatDock header renders as a single ring (objectui#8524). The
 * endpoint speaks a D5-SAFE shape — FRACTIONS of the pool's cap, never a raw
 * token count — so nothing here (or downstream) can leak a token number.
 *
 * Wire shape: `{ pool, breakdown?, credits? }`. `pool` is the one reading that
 * gates; `breakdown` is an observation-only split of that same pool into
 * app-building vs data Q&A (cloud ADR-0015). The reader is strict: it reads this
 * shape and no other — the retired per-meter `{ meters: { build, dataChat } }`
 * answer parses to `null` — so the next wire change is a failed parse, not a
 * silent second dialect. `breakdown` is optional upstream (cloud#2133 lets the
 * endpoint keep it, it does not require it), so its ABSENCE is a normal reading
 * and never a parse failure.
 *
 * `credits` (cloud#5832) is optional the same way: once the organization's AI
 * credit ledger is on, the answer carries the balance in credits (1 credit =
 * US$0.001 of model cost — a unit of account, never a token count, so D5
 * holds): what is left, its included and purchased parts, this month's use and
 * the next grant, plus the server's own sentence and button once the balance is
 * spent. A self-hosted runtime, an environment with no ledger and an older
 * backend omit it, and the indicator then draws the pool's ratio as before. A
 * `credits` that is not the declared shape is dropped on its own and the
 * `{ pool, breakdown }` reading stands. The two allowance tiers an older paid
 * plan reported (cloud#5159) are gone on every plan and are no longer read.
 *
 * Beside the balance, `credits` may carry THIS environment's own use this month
 * split by source, by member and web searches (cloud#6014): read into
 * `credits.split`, each part on its own, and left out when the server sends no
 * `environmentUsedThisMonth`. The server makes the parts add up; nothing here
 * sums or scales them.
 *
 * Refetch triggers, cheap and event-driven (no busy polling):
 *   - on mount / apiBase change,
 *   - on the `AI_USAGE_REFRESH_EVENT` the chat engine fires after a turn finishes
 *     or a send is rejected (429) — so the ring moves right after the user's action,
 *   - on tab re-focus (catches usage spent in another tab).
 *
 * Fail-soft: any error (endpoint absent on an old backend, network, non-2xx, an
 * answer that is not the shape above) leaves `usage` null and sets `error`. The
 * indicator treats null as "nothing to show" and renders nothing, so a
 * missing/!deployed endpoint degrades to no widget rather than a broken one.
 */
import * as React from 'react';
import { AI_USAGE_REFRESH_EVENT } from '@object-ui/plugin-chatbot/core';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { AI_CREDIT_SOURCES, type AiCreditSource } from './aiCreditSources.js';

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

/**
 * The binding window. `weekly` is the cloud quota policy's one rolling window
 * (the 7-day budget, cloud PR #1852) and the only kind the control plane emits
 * since cloud#5815 retired the 5-hour pace window, until the credit ledger is
 * on: then the reading is the balance and the kind is `monthly`, its reset the
 * next grant (cloud#5832). `daily` is what control planes before cloud#2574
 * still emit, so it stays until every deployed control plane has stopped.
 */
export type AiUsageResetKind = 'daily' | 'weekly' | 'monthly';
export type AiUsagePlanType = 'free' | 'paid';

/**
 * The D5-safe usage signal of the environment's ONE AI quota pool — the reading
 * that blocks (mirrors the cloud endpoint's `pool`).
 */
export interface AiMeterUsage {
  planType: AiUsagePlanType;
  /** 0..1 of the binding window's cap, or null when unmetered / unknown. Never tokens. */
  fraction: number | null;
  /** No finite cap (usage-based) — the UI would draw spend, not a ring. */
  unmetered: boolean;
  resetKind: AiUsageResetKind;
  /**
   * Best-effort reset instant (ISO); null when unknown. Weekly (the rolling
   * 7-day window, cloud PR #1852): null while nothing is counted in that
   * window yet — never guessed client-side (objectui#7371). Monthly, on the
   * credit balance: the next grant, the same instant as `credits.nextGrantAt`.
   */
  resetsAt: string | null;
  /** Free-tier upgrade CTA applies. */
  upgrade: boolean;
  /** Paid credit-pack top-up CTA applies. On the credit balance both CTAs apply only once it is spent. */
  topUp: boolean;
}

/**
 * Where the ONE pool went: each member is a fraction (0..1) of the SAME cap
 * `pool.fraction` is measured against, so the two add up to the pool's reading.
 * OBSERVATION ONLY — neither member is a budget and nothing gates on it. `null`
 * when the pool is unmetered, usage is unknown, or the split was not measured.
 */
export interface AiUsageBreakdown {
  build: number | null;
  dataChat: number | null;
}

/** One sentence or label in each of the four languages the cloud endpoint writes. */
export interface AiUsageCopy {
  en: string;
  zh: string;
  ja: string;
  es: string;
}

/**
 * The organization's AI credit balance (cloud#5832), in credits. Never a token
 * count (D5). Every amount is a non-negative number of credits, to at most three
 * decimals.
 */
export interface AiUsageCredits {
  /** What may still be spent: included plus purchased. */
  balance: number;
  /** This month's included credits left. */
  includedRemaining: number;
  /** Purchased (top-up) credits left. */
  purchasedRemaining: number;
  /** The organization's use since this month's grant. */
  usedThisMonth: number;
  /** When the next monthly grant is due (ISO). */
  nextGrantAt: string;
  /**
   * Present only once the balance is spent: the sentence the 429 of a spent
   * balance carries, and its button's label where the plan has a next step
   * (absent on the Developer Edition).
   */
  notice?: { messages: AiUsageCopy; actionLabels?: AiUsageCopy };
  /**
   * This ENVIRONMENT's own use this month, split by source and by member
   * (cloud#6014). Absent when the server sends no split (an older backend, a
   * failed read on its side) or one this reader cannot take.
   */
  split?: AiUsageCreditSplit;
}

/** A source this build does not know counts under `other`, so the parts still add up. */
export { AI_CREDIT_SOURCES, type AiCreditSource };

/** One member's line, in credits. `name` is absent on the caller's own line. */
export interface AiCreditMember {
  userId: string;
  name?: string;
  credits: number;
}

/**
 * This environment's use this month (cloud#6014), in credits, never tokens and
 * never a model id. Every part adds up to {@link total} on the server's side;
 * this reader only takes it, it does not sum anything itself.
 */
export interface AiUsageCreditSplit {
  /** The environment's own use this month (`environmentUsedThisMonth`), at most the organization's. */
  total: number;
  /** Use by source; a source with no use has no key. */
  bySource: Partial<Record<AiCreditSource, number>>;
  /** Web searches this month and their credits (the `web_search` part of {@link bySource}). */
  webSearches?: { count: number; credits: number };
  /**
   * `organization`: an administrator's view, every member (the five largest by
   * name, the rest in `other`). `self`: the caller's own line only.
   */
  members?: { scope: 'organization' | 'self'; lines: AiCreditMember[]; other?: number };
}

export interface AiUsageResponse {
  /** The one metered pool — this is what blocks. */
  pool: AiMeterUsage;
  /** Read-only split of the same pool. Absent when the runtime does not report it. */
  breakdown?: AiUsageBreakdown;
  /** The credit balance. Absent where no credit ledger is on (self-hosted, older backends). */
  credits?: AiUsageCredits;
}

export interface UseAiUsageOptions {
  /** Resolved AI service base (e.g. `/api/v1/ai`). Falsy → the hook is inert. */
  apiBase?: string;
  /** Gate the whole hook (e.g. no AI seat). Default true. */
  enabled?: boolean;
}

export interface UseAiUsageReturn {
  usage: AiUsageResponse | null;
  loading: boolean;
  error: Error | undefined;
  refetch: () => void;
}

function isFractionOrNull(v: unknown): v is number | null {
  return v === null || (typeof v === 'number' && Number.isFinite(v));
}

/**
 * Every field the pool declares, checked by primitive type. `resetKind` and
 * `planType` are checked as strings, not against their unions: a reset kind this
 * build does not know yet is rendered without a reset line (objectui#7371), not
 * treated as an unreadable answer.
 */
function isPool(v: unknown): v is AiMeterUsage {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return (
    typeof p.planType === 'string' &&
    isFractionOrNull(p.fraction) &&
    typeof p.unmetered === 'boolean' &&
    typeof p.resetKind === 'string' &&
    (p.resetsAt === null || typeof p.resetsAt === 'string') &&
    typeof p.upgrade === 'boolean' &&
    typeof p.topUp === 'boolean'
  );
}

function isBreakdown(v: unknown): v is AiUsageBreakdown {
  if (!v || typeof v !== 'object') return false;
  const b = v as Record<string, unknown>;
  return isFractionOrNull(b.build) && isFractionOrNull(b.dataChat);
}

/** The copy, taken to exactly its four languages; null when `v` is not one. */
function readCopy(v: unknown): AiUsageCopy | null {
  if (!v || typeof v !== 'object') return null;
  const n = v as Record<string, unknown>;
  if (typeof n.en !== 'string' || typeof n.zh !== 'string' || typeof n.ja !== 'string' || typeof n.es !== 'string')
    return null;
  return { en: n.en, zh: n.zh, ja: n.ja, es: n.es };
}

function isCreditAmount(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function readMember(v: unknown): AiCreditMember | null {
  if (!v || typeof v !== 'object') return null;
  const m = v as Record<string, unknown>;
  if (typeof m.userId !== 'string' || !isCreditAmount(m.credits)) return null;
  if (m.name !== undefined && typeof m.name !== 'string') return null;
  const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : undefined;
  return name ? { userId: m.userId, name, credits: m.credits } : { userId: m.userId, credits: m.credits };
}

/**
 * The split's fields on `credits` (cloud#6014), or `undefined` when there is no
 * total to split. Each part stands or drops on its own: an unreadable member
 * split leaves the source split standing, and the other way round.
 */
function readSplit(c: Record<string, unknown>): AiUsageCreditSplit | undefined {
  if (!isCreditAmount(c.environmentUsedThisMonth)) return undefined;
  const out: AiUsageCreditSplit = { total: c.environmentUsedThisMonth, bySource: {} };
  if (c.bySource && typeof c.bySource === 'object' && !Array.isArray(c.bySource)) {
    for (const [key, value] of Object.entries(c.bySource as Record<string, unknown>)) {
      if (!isCreditAmount(value) || value === 0) continue;
      const source: AiCreditSource = (AI_CREDIT_SOURCES as readonly string[]).includes(key)
        ? (key as AiCreditSource)
        : 'other';
      out.bySource[source] = (out.bySource[source] ?? 0) + value;
    }
  }
  const searches = c.webSearches as Record<string, unknown> | undefined;
  if (
    searches &&
    typeof searches === 'object' &&
    isCreditAmount(searches.count) &&
    Number.isInteger(searches.count) &&
    isCreditAmount(searches.credits)
  )
    out.webSearches = { count: searches.count, credits: searches.credits };
  const scope = c.byMemberScope;
  if ((scope === 'organization' || scope === 'self') && Array.isArray(c.byMember)) {
    const lines = c.byMember.map(readMember);
    if (lines.every((l): l is AiCreditMember => l !== null)) {
      out.members = { scope, lines };
      // Only an administrator's view has the rest of the organization's members.
      if (scope === 'organization' && isCreditAmount(c.byMemberOther)) out.members.other = c.byMemberOther;
    }
  }
  return out;
}

/**
 * `credits` in exactly its declared shape, or `undefined` when it is anything
 * else (see the file header: a bad `credits` drops on its own). A notice that is
 * not the declared shape drops the whole block: a spent balance with no
 * readable sentence would otherwise read as a balance with nothing to say.
 */
function readCredits(v: unknown): AiUsageCredits | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const c = v as Record<string, unknown>;
  const { balance, includedRemaining, purchasedRemaining, usedThisMonth, nextGrantAt } = c;
  if (
    !isCreditAmount(balance) ||
    !isCreditAmount(includedRemaining) ||
    !isCreditAmount(purchasedRemaining) ||
    !isCreditAmount(usedThisMonth) ||
    typeof nextGrantAt !== 'string' ||
    !Number.isFinite(Date.parse(nextGrantAt))
  )
    return undefined;
  const out: AiUsageCredits = { balance, includedRemaining, purchasedRemaining, usedThisMonth, nextGrantAt };
  if (c.notice !== undefined) {
    const n = c.notice as Record<string, unknown> | null;
    const messages = n && typeof n === 'object' ? readCopy(n.messages) : null;
    if (!messages) return undefined;
    if (n!.actionLabels === undefined) out.notice = { messages };
    else {
      const actionLabels = readCopy(n!.actionLabels);
      if (!actionLabels) return undefined;
      out.notice = { messages, actionLabels };
    }
  }
  const split = readSplit(c);
  if (split) out.split = split;
  return out;
}

/**
 * Read the wire payload as `{ pool, breakdown?, credits? }` — and only as that.
 * `null` means the answer is not this shape (see the file header for why no
 * second shape is read).
 */
function parseUsage(payload: unknown): AiUsageResponse | null {
  if (!payload || typeof payload !== 'object') return null;
  const { pool, breakdown, credits } = payload as { pool?: unknown; breakdown?: unknown; credits?: unknown };
  if (!isPool(pool)) return null;
  const out: AiUsageResponse = { pool };
  // Absent `breakdown` is a normal reading (optional upstream, cloud#2133), never
  // a parse failure: the pool alone is everything the ring needs.
  if (breakdown !== undefined) {
    if (!isBreakdown(breakdown)) return null;
    out.breakdown = { build: breakdown.build, dataChat: breakdown.dataChat };
  }
  // Absent `credits` is the self-hosted / no-ledger / older-backend reading. A
  // malformed one drops alone; the pool and its split still stand.
  if (credits !== undefined) {
    const read = readCredits(credits);
    if (read) out.credits = read;
  }
  return out;
}

/**
 * Load the environment's AI usage headroom for the console indicator. See the file
 * header for the refetch triggers and fail-soft contract.
 */
export function useAiUsage(options: UseAiUsageOptions = {}): UseAiUsageReturn {
  const { apiBase, enabled = true } = options;
  const [usage, setUsage] = React.useState<AiUsageResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<Error | undefined>(undefined);
  const [reloadToken, setReloadToken] = React.useState(0);

  const refetch = React.useCallback(() => setReloadToken((n) => n + 1), []);

  const active = enabled && !!apiBase;

  React.useEffect(() => {
    if (!active) {
      setUsage(null);
      setError(undefined);
      setLoading(false);
      return;
    }
    if (typeof fetch !== 'function') return; // non-browser env → stay inert (fail-soft)
    let cancelled = false;
    const url = `${apiBase!.replace(/\/$/, '')}/usage`;
    setLoading(true);
    authFetch(url, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load AI usage (${res.status})`);
        return res.json();
      })
      .then((payload) => {
        if (cancelled) return;
        const parsed = parseUsage(payload);
        setUsage(parsed);
        setError(parsed ? undefined : new Error('Unrecognized AI usage response shape'));
      })
      .catch((err) => {
        if (cancelled) return;
        // Fail-soft: keep no data; the indicator hides itself on null usage.
        setUsage(null);
        setError(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, apiBase, reloadToken]);

  // Refetch on the chat engine's post-turn / 429 nudge, and on tab re-focus.
  React.useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const onRefresh = () => refetch();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refetch();
    };
    window.addEventListener(AI_USAGE_REFRESH_EVENT, onRefresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(AI_USAGE_REFRESH_EVENT, onRefresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, refetch]);

  return { usage, loading, error, refetch };
}

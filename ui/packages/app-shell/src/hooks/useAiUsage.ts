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
 * While the balance is spent, `credits` may also carry `banner`
 * (objectstack#43224, cloud#5835): the sentence, and for an administrator the
 * button, of the banner the console draws on every page. The server picks the
 * reader and writes the words; nothing here derives "stopped" from `balance`. A
 * banner that is not the declared shape drops alone and the balance stands.
 *
 * Every caller shares one reading per address (`aiUsageStore.ts`), so the
 * banner and the chat header cost one request between them.
 *
 * Refetch triggers, cheap and event-driven (no busy polling):
 *   - on mount / apiBase change, unless the shared reading is still fresh,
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
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import { resolveBuiltInLanguage } from '@object-ui/i18n';
import { AI_CREDIT_SOURCES, type AiCreditSource } from './aiCreditSources.js';
import { createAiUsageStore, type AiUsageSnapshot } from './aiUsageStore.js';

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

/**
 * One sentence or label in the languages the server wrote it in, keyed by the
 * platform locale table's tags (`zh-Hans`, never the `zh` or `zh-CN` it may be
 * sent under). English is always there: it is the last fallback.
 */
export type AiUsageCopy = { en: string } & Partial<Record<PlatformLocaleTag, string>>;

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
  /** Present only while AI is stopped: what {@link AiStoppedNotice} says to this reader. */
  banner?: AiStoppedNotice;
  /**
   * This ENVIRONMENT's own use this month, split by source and by member
   * (cloud#6014). Absent when the server sends no split (an older backend, a
   * failed read on its side) or one this reader cannot take.
   */
  split?: AiUsageCreditSplit;
}

/** The "AI has stopped" banner, already worded by the server for this reader (cloud#5835). */
export interface AiStoppedNotice {
  audience: 'admin' | 'member';
  messages: AiUsageCopy;
  /** The next step, where this reader has one: an administrator on a plan that can buy or upgrade. */
  action?: {
    kind: 'topUp' | 'upgrade';
    labels: AiUsageCopy;
    /** Absolute http(s), the one-click top-up. Absent: the console opens its own upgrade address. */
    url?: string;
  };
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

/**
 * The copy, one sentence per platform language; null when `v` has no English.
 * A key is read through the platform's read aliases (`zh`, `zh-CN` → `zh-Hans`,
 * `ja-JP` → `ja`); one that names no platform language, or holds no string, is
 * only absent. Sent under both spellings, the platform's own tag wins.
 */
function readCopy(v: unknown): AiUsageCopy | null {
  if (!v || typeof v !== 'object') return null;
  const out: Partial<Record<PlatformLocaleTag, string>> = {};
  for (const [key, text] of Object.entries(v)) {
    if (typeof text !== 'string') continue;
    const tag = resolveBuiltInLanguage(key) as PlatformLocaleTag | null;
    if (tag && (key === tag || out[tag] === undefined)) out[tag] = text;
  }
  const { en } = out;
  return en === undefined ? null : { ...out, en };
}

function isHttpUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const { protocol } = new URL(v);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** `credits.banner` in exactly its declared shape, or `undefined`: it then drops on its own. */
function readBanner(v: unknown): AiStoppedNotice | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { audience, messages: rawMessages, action } = v as Record<string, unknown>;
  const messages = readCopy(rawMessages);
  if ((audience !== 'admin' && audience !== 'member') || !messages) return undefined;
  if (action === undefined) return { audience, messages };
  if (!action || typeof action !== 'object') return undefined;
  const { kind, labels: rawLabels, url } = action as Record<string, unknown>;
  const labels = readCopy(rawLabels);
  if ((kind !== 'topUp' && kind !== 'upgrade') || !labels) return undefined;
  if (url === undefined) return { audience, messages, action: { kind, labels } };
  // It becomes a link's target, so only an http(s) address is one.
  return isHttpUrl(url) ? { audience, messages, action: { kind, labels, url } } : undefined;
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
  const banner = readBanner(c.banner);
  if (banner) out.banner = banner;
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

const store = createAiUsageStore(parseUsage);

const NOT_READ: AiUsageSnapshot<AiUsageResponse> = { usage: null, loading: false, error: undefined };

/**
 * Load the environment's AI usage headroom. See the file header for the shared
 * reading, the refetch triggers and the fail-soft contract.
 */
export function useAiUsage(options: UseAiUsageOptions = {}): UseAiUsageReturn {
  const { apiBase, enabled = true } = options;
  const url = enabled && apiBase ? `${apiBase.replace(/\/$/, '')}/usage` : undefined;
  const [snapshot, setSnapshot] = React.useState(NOT_READ);

  React.useEffect(() => {
    // Off, or a non-browser env: inert (fail-soft).
    if (!url || typeof fetch !== 'function') return undefined;
    const leave = store.join(url, setSnapshot);
    return () => {
      leave();
      setSnapshot(NOT_READ);
    };
  }, [url]);

  const refetch = React.useCallback(() => {
    if (url) store.refresh(url);
  }, [url]);

  return { ...snapshot, refetch };
}

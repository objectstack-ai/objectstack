/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * The AI usage reading's shared words and numbers, for the two surfaces that
 * draw it: the chat menu (`ChatTitleBarActions.tsx`) and the usage indicator
 * (`AiUsageIndicator.tsx`). objectstack#41633 — on the credit balance
 * (cloud#5832) both speak credits, never a token count (D5).
 */
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import { formatNumber, resolveBuiltInLanguage } from '@object-ui/i18n';
import type { AiUsageCopy, AiUsageCredits, AiUsageCreditSplit } from '../hooks/useAiUsage.js';

/**
 * Server copy in the console's language, read through the platform's read
 * aliases (`pt` → `pt-BR`). Traditional Chinese with no sentence of its own
 * reads the Simplified one; any other language the server left out, English.
 */
export function aiUsageCopyFor(copy: AiUsageCopy, language: string | undefined): string {
  const tag = resolveBuiltInLanguage(language ?? '') as PlatformLocaleTag | null;
  const own = tag ? copy[tag] : undefined;
  return own ?? (tag === 'zh-Hant' ? copy['zh-Hans'] : undefined) ?? copy.en;
}

/** Fraction at/above which the pool is "running low" (amber + CTA). */
export const NEAR_FULL = 0.8;

export type Tone = 'ok' | 'low' | 'full';

export function toneFor(fraction: number): Tone {
  if (fraction >= 1) return 'full';
  if (fraction >= NEAR_FULL) return 'low';
  return 'ok';
}

/**
 * An amount of credits as the console's locale spells a number. Whole credits
 * from 10 up; below that one decimal, so a balance of 0.4 is never drawn as an
 * empty "0" while it can still be spent.
 */
export function formatCredits(value: number, language: string | undefined, compact = false): string {
  const small = value > 0 && value < 10;
  return formatNumber(value, {
    locale: language,
    maximumFractionDigits: small || compact ? 1 : 0,
    ...(compact ? { notation: 'compact' as const } : {}),
  });
}

/**
 * The next grant's date, as the server names it: the UTC calendar day (the
 * composer's 429 sentence names the same UTC date), so a viewer west of UTC
 * never reads the day before.
 */
export function formatGrantDate(iso: string, language: string | undefined): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(language || 'en', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

/** The tone of a credit balance: spent at 0, else the pool's fraction decides. */
export function creditTone(credits: AiUsageCredits, fraction: number): Tone {
  if (credits.balance <= 0) return 'full';
  return toneFor(Math.min(fraction, 0.999));
}

/** Whether a reading has a split worth a panel: a total and at least one part to show. */
export function hasCreditSplit(
  credits: AiUsageCredits | undefined,
): credits is AiUsageCredits & { split: AiUsageCreditSplit } {
  const split = credits?.split;
  return Boolean(split && (Object.keys(split.bySource).length > 0 || (split.members?.lines.length ?? 0) > 0));
}

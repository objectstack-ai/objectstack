/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * ADR-0057 #8 — the proactive AI usage indicator for the ChatDock header.
 *
 * ONE small gauge for the environment's ONE AI quota pool (objectui#8524,
 * following the cloud single-pool ruling), so the user sees remaining AI headroom
 * BEFORE a send hits the 429 wall, instead of only learning the limit reactively.
 * Data comes from {@link useAiUsage} (the cloud `GET /api/v1/ai/usage` endpoint),
 * which speaks D5-SAFE fractions — this component NEVER renders a token number,
 * only the gauge, qualitative words and, in the popover, the pool's used share as
 * ONE percentage.
 *
 * objectui#11658 — the popover shows that one figure and nothing else. The pool's
 * split (`breakdown`: app-building vs data Q&A) is no longer drawn: since the
 * single composer, a data question asked of the build agent counts as building,
 * so the split read「AI 搭建 19% · 数据问询 0%」after a data question — it cannot
 * attribute a composer turn honestly. `useAiUsage` still reads `breakdown`
 * strictly off the wire; nothing renders it.
 *
 * Near-full (≥ {@link NEAR_FULL}) the ring turns amber and, on click, the popover
 * shows "running low — resets tonight/next cycle" plus the SAME upgrade / top-up CTA
 * the 429 error banner uses ({@link cloudConsoleUrl}). When usage is unknown
 * (endpoint absent on an older backend, OSS, no seat) or the pool is unmetered, the
 * whole indicator renders nothing — a missing endpoint degrades to no widget, never
 * a broken one.
 *
 * cloud#5832 / objectstack#41633 — on the credit balance the indicator speaks
 * credits. When the answer carries `credits` (the organization's credit ledger
 * is on), the trigger shows the balance beside the gauge, and the popover shows
 * the balance, this month's use, the purchased credits left and the date of the
 * next monthly grant, in place of the pool's percentage. A credit is a unit of
 * account (1 credit = US$0.001 of model cost), never a token count, so D5 holds;
 * no model name is shown either. At 0 the popover shows the server's own
 * sentence and the button its `upgrade` / `topUp` flags call for (worded by the
 * server where it words it), the same as the composer's 429 notice. With no
 * `credits` (self-hosted, an environment with no ledger, an older backend) the
 * indicator is the pool's ratio exactly as before.
 *
 * objectui#11799 — and with AI off it asks nothing. AI is on for this viewer when
 * the access-filtered agent catalog at the same base (`GET {apiBase}/agents`)
 * lists an agent: the signal `useAiSurfaceEnabled` gates every AI entry point
 * on, whose header says why it is not discovery's `services.ai`. An open-edition
 * server answers that catalog with its empty-list courtesy and every other
 * `/ai/*` route with 501, so the Studio dock — drawn while the catalog loads —
 * used to log a 501 for the usage read on every mount.
 */
import * as React from 'react';
import { cn, Button, Popover, PopoverTrigger, PopoverContent } from '@object-ui/components';
import { formatNumber, useObjectTranslation } from '@object-ui/i18n';
import { useAgents } from '@object-ui/plugin-chatbot/core';
import { aiUsageCopyFor, useAiUsage, type AiMeterUsage, type AiUsageCredits } from '../hooks/useAiUsage.js';
import { cloudConsoleUrl } from '../console/marketplace/marketplaceApi.js';
import { getUpgradeUrl } from '../runtime-config.js';

/** Fraction at/above which the pool is "running low" (amber + CTA). */
export const NEAR_FULL = 0.8;

const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;

export type Tone = 'ok' | 'low' | 'full';

export function toneFor(fraction: number): Tone {
  if (fraction >= 1) return 'full';
  if (fraction >= NEAR_FULL) return 'low';
  return 'ok';
}

function ringColorClass(tone: Tone): string {
  if (tone === 'full') return 'text-destructive';
  if (tone === 'low') return 'text-amber-500';
  return 'text-primary';
}

function statusColorClass(tone: Tone): string {
  if (tone === 'full') return 'text-destructive';
  if (tone === 'low') return 'text-amber-600 dark:text-amber-500';
  return 'text-muted-foreground';
}

/**
 * The pool gauge: a full, solid outline (the track) around a pie wedge that
 * fills clockwise from 12 o'clock with the used share. Presentational only
 * (aria-hidden) — the button labels it.
 *
 * objectui#11658 — it used to be a stroked arc over a faint 25%-opacity track,
 * which at low usage is a short arc in the header: the exact silhouette of a
 * loading spinner, read as「还在加载」in every acceptance screenshot. A pie
 * inside a closed outline reads as a quantity at any fraction — an empty circle
 * at 0, a sliver at 5%, a full disc at the cap — and never as a spinner, since
 * a spinner is an OPEN arc. Both parts take the tone colour (`currentColor`),
 * so the track is as visible as the fill.
 */
function MeterGauge({ fraction, tone, size = 16 }: { fraction: number; tone: Tone; size?: number }) {
  const center = size / 2;
  const outline = 1.5;
  const trackR = (size - outline) / 2;
  // The wedge is drawn as a circle whose stroke is as wide as its own diameter:
  // a dash of `pct` of its circumference paints a pie sector of radius `pieR`,
  // inset from the track by a gap the width of the outline.
  const pieR = trackR - outline;
  const r = pieR / 2;
  const circumference = 2 * Math.PI * r;
  const pct = Math.min(1, Math.max(0, fraction));
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={ringColorClass(tone)}
      aria-hidden="true"
      focusable="false"
      data-gauge="pie"
    >
      <circle
        cx={center}
        cy={center}
        r={trackR}
        fill="none"
        stroke="currentColor"
        strokeWidth={outline}
        data-gauge-part="track"
      />
      <circle
        cx={center}
        cy={center}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={pieR}
        strokeDasharray={`${circumference * pct} ${circumference}`}
        transform={`rotate(-90 ${center} ${center})`}
        data-gauge-part="fill"
      />
    </svg>
  );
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

export interface AiUsageIndicatorProps {
  /** Resolved AI service base (e.g. `/api/v1/ai`). Falsy → the hook stays inert. */
  apiBase?: string;
  /** Gate rendering (e.g. no AI seat). Default true. */
  enabled?: boolean;
  className?: string;
}

/**
 * The ChatDock-header usage indicator. Renders nothing until the pool has a
 * numeric fraction to show (fail-soft — see file header).
 */
export function AiUsageIndicator({ apiBase, enabled = true, className }: AiUsageIndicatorProps) {
  const { t, language } = useObjectTranslation();
  // objectui#11799 — no usage read until the catalog lists an agent (see the
  // file header). The catalog read is shared with the dock's own: `useAgents`
  // keeps one request per base in flight and its answer for a short while.
  const { agents } = useAgents({ apiBase, enabled });
  const { usage } = useAiUsage({ apiBase, enabled: enabled && agents.length > 0 });

  // "Now", read OUTSIDE render (react-hooks/purity forbids `Date.now()` in the
  // render body — it is non-deterministic and the compiler assumes render can
  // re-run any number of times). `null` until the mount effect measures it —
  // the render body itself never calls `Date.now()`, only reads this state —
  // then refreshed periodically so a long-open popover's "N days/hours" stays
  // roughly current; the countdown is day/hour-grained, so a minute of drift
  // is invisible.
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  if (!enabled || !usage) return null;
  // Unknown (null) and unmetered (usage-based) pools have nothing to ring.
  const { pool } = usage;
  if (pool.unmetered || pool.fraction === null) return null;
  const fraction = pool.fraction;
  const credits = usage.credits;
  const tone = credits ? creditTone(credits, fraction) : toneFor(fraction);
  const usedPercent = formatNumber(fraction, { locale: language, style: 'percent', maximumFractionDigits: 0 });

  const statusLabel = (level: Tone): string => {
    if (level === 'full') return t('console.ai.usage.statusFull', { defaultValue: 'Limit reached' });
    if (level === 'low') return t('console.ai.usage.statusLow', { defaultValue: 'Running low' });
    return t('console.ai.usage.statusOk', { defaultValue: 'Plenty left' });
  };

  // "N hours" until the reset, rounded UP and never below 1: a reset under an
  // hour away reads "1 hour", never "0 hours", and the line never promises a
  // reset earlier than the real one. The weekly arm's final day reads it.
  const hoursResetLabel = (diffMs: number): string => {
    const hours = Math.max(1, Math.ceil(diffMs / ONE_HOUR_MS));
    return t('console.ai.usage.resetsWeeklyHours', { count: hours, defaultValue: 'Resets in {{count}} hours' });
  };

  // The rolling window (`weekly`: 7 days, cloud PR #1852) counts down from
  // `resetsAt` and the `now` state above — PURE given those two inputs, no
  // clock read here. Contract-first (objectui#7371) — `resetsAt` is the ONE
  // source of the reset instant; never re-derive or guess it client-side.
  const weeklyResetLabel = (resetsAt: string, nowMs: number): string => {
    const diffMs = new Date(resetsAt).getTime() - nowMs;
    if (diffMs <= ONE_DAY_MS) return hoursResetLabel(diffMs);
    const days = Math.ceil(diffMs / ONE_DAY_MS);
    return t('console.ai.usage.resetsWeeklyDays', { count: days, defaultValue: 'Resets in {{count}} days' });
  };

  // `null` = render nothing for this line — an unrecognized `resetKind` (a
  // future backend value this build doesn't know yet) fails soft instead of
  // crashing or showing stale/wrong copy, a rolling-window pool with no
  // `resetsAt` yet (nothing counted) is never guessed at (objectui#7371), and
  // `now` not yet measured (the one frame before the mount effect above runs)
  // is the same "nothing to show yet" as any other missing input.
  const resetLabel = (meter: AiMeterUsage): string | null => {
    if (meter.resetKind === 'daily') return t('console.ai.usage.resetsDaily', { defaultValue: 'Resets tonight' });
    if (meter.resetKind === 'monthly')
      return t('console.ai.usage.resetsMonthly', { defaultValue: 'Resets next cycle' });
    if (meter.resetKind === 'weekly')
      return meter.resetsAt && now !== null ? weeklyResetLabel(meter.resetsAt, now) : null;
    return null;
  };

  // The control plane's declared upgrade entry when served (objectstack#34622),
  // else its origin. Neither ⇒ no control plane to send anyone to, so no CTA
  // (objectui#7253).
  const ctaUrl = getUpgradeUrl() ?? cloudConsoleUrl();
  const showCta = tone !== 'ok' && (pool.upgrade || pool.topUp) && !!ctaUrl;
  const reset = credits ? null : resetLabel(pool);
  // The button's words: the server's own once it words them (a spent balance's
  // `notice.actionLabels`), else ours; either way the verb follows the flags —
  // `upgrade` only where the server says upgrade, never on a top-up plan.
  const ctaLabel = credits?.notice?.actionLabels
    ? aiUsageCopyFor(credits.notice.actionLabels, language)
    : pool.upgrade
      ? t('console.ai.usage.ctaUpgrade', { defaultValue: 'Upgrade to keep going' })
      : t('console.ai.usage.ctaTopUp', { defaultValue: 'Top up credits' });
  const notice = credits?.notice ? aiUsageCopyFor(credits.notice.messages, language) : null;
  const balanceText = credits ? formatCredits(credits.balance, language) : null;
  const grantDate = credits ? formatGrantDate(credits.nextGrantAt, language) : null;

  const cta = showCta ? (
    <Button
      variant="link"
      size="sm"
      className="mt-1 h-auto p-0 text-xs"
      data-testid="ai-usage-cta"
      onClick={() => window.open(ctaUrl, '_blank', 'noopener,noreferrer')}
    >
      {ctaLabel}
    </Button>
  ) : null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-testid="ai-usage-indicator"
          className={cn('h-7 gap-1.5 px-1.5 text-muted-foreground hover:text-foreground', className)}
          aria-label={
            credits
              ? t('console.ai.usage.creditsAriaLabel', {
                  defaultValue: 'AI credits: {{balance}} left',
                  balance: balanceText,
                })
              : t('console.ai.usage.ariaLabel', {
                  defaultValue: 'AI usage: {{status}}',
                  status: statusLabel(tone),
                })
          }
        >
          <MeterGauge fraction={fraction} tone={tone} />
          {credits ? (
            <span
              className={cn('text-xs font-medium tabular-nums', statusColorClass(tone))}
              data-testid="ai-usage-balance-compact"
            >
              {formatCredits(credits.balance, language, true)}
            </span>
          ) : tone !== 'ok' ? (
            <span className={cn('hidden text-xs font-medium sm:inline', statusColorClass(tone))}>
              {statusLabel(tone)}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3" data-testid="ai-usage-popover">
        <div className="mb-2 text-xs font-medium text-foreground/80">
          {credits
            ? t('console.ai.usage.creditsTitle', { defaultValue: 'AI credits' })
            : t('console.ai.usage.title', { defaultValue: 'AI usage' })}
        </div>
        <div className="flex items-start gap-2.5">
          <MeterGauge fraction={fraction} tone={tone} size={22} />
          <div className="min-w-0 flex-1">
            <div className={cn('text-sm font-medium', statusColorClass(tone))}>{statusLabel(tone)}</div>
            {credits ? (
              <div className="text-xs tabular-nums text-foreground" data-testid="ai-usage-balance">
                {t('console.ai.usage.creditsLeft', { balance: balanceText, defaultValue: '{{balance}} credits left' })}
              </div>
            ) : (
              <div className="text-xs tabular-nums text-foreground" data-testid="ai-usage-pool-used">
                {t('console.ai.usage.poolUsed', { percent: usedPercent, defaultValue: '{{percent}} used' })}
              </div>
            )}
            {reset ? <div className="text-xs text-muted-foreground">{reset}</div> : null}
            {credits ? null : cta}
          </div>
        </div>
        {credits ? (
          <dl className="mt-3 space-y-1 border-t pt-2 text-xs" data-testid="ai-usage-credits">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">
                {t('console.ai.usage.creditsUsedThisMonth', { defaultValue: 'Used this month' })}
              </dt>
              <dd className="tabular-nums text-foreground" data-testid="ai-usage-used-this-month">
                {formatCredits(credits.usedThisMonth, language)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">
                {t('console.ai.usage.creditsPurchased', { defaultValue: 'Purchased credits left' })}
              </dt>
              <dd className="tabular-nums text-foreground" data-testid="ai-usage-purchased">
                {formatCredits(credits.purchasedRemaining, language)}
              </dd>
            </div>
            {grantDate ? (
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-muted-foreground">
                  {t('console.ai.usage.creditsNextGrant', { defaultValue: 'Next monthly grant' })}
                </dt>
                <dd className="text-foreground" data-testid="ai-usage-next-grant">
                  {grantDate}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {notice ? (
          <div
            className="mt-2 rounded-md bg-muted px-2 py-1.5 text-xs text-foreground"
            role="status"
            data-testid="ai-usage-credit-notice"
          >
            {notice}
          </div>
        ) : null}
        {credits ? cta : null}
      </PopoverContent>
    </Popover>
  );
}

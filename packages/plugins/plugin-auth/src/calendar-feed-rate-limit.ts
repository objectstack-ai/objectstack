// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The per-token limit of the calendar feed door
 * (`GET /api/v1/calendar-feeds/:token/calendar.ics`, `calendar-feed-routes.ts`).
 *
 * A read of a working link costs the owner's grants, the view and a query of
 * up to 1000 records, and no answer can be cached, so the door bounds how
 * often one link may ask. The limit is built in and always on.
 *
 * - **Counted per token, not per address.** One hosted calendar service
 *   fetches many people's links from its own servers, so an address would make
 *   strangers share a budget. The key is the token's stored hash, never the
 *   token; a reset link has a new token, so it starts with a full budget.
 * - **Counted once a link carries the token, before any further read.** A
 *   token no link carries is never counted: callers would otherwise decide how
 *   many counters the store holds. A link that is held but does not serve is
 *   counted like one that does, so over the limit the two answer alike.
 * - **The number** is the one the signed-out invitation preview takes, 10 per
 *   60-second fixed window. The feed asks to be refreshed hourly, so several
 *   devices on one link stay far under it.
 *
 * ADR-0069 D2: the window counts in the kernel `cache` service when one is
 * registered, in this process otherwise. While a registered cache fails, the
 * request counts in this process too, and that is said once: a cache outage
 * neither stops the feeds nor lifts the limit.
 */

import { incrementFixedWindow, InProcessCounterStore, type CounterStore, type FixedWindowCount } from './rate-limit-storage.js';

/** At most `max` reads per token per `window` seconds. */
export const CALENDAR_FEED_RATE_LIMIT = { window: 60, max: 10 } as const;

export type CalendarFeedRateVerdict = { admitted: true } | { admitted: false; retryAfterSeconds: number };

export interface CalendarFeedRateLimiter {
  /** Count one read of the link that stores `tokenHash`, and say whether it is admitted. */
  take(tokenHash: string, nowMs: number): Promise<CalendarFeedRateVerdict>;
}

export function createCalendarFeedRateLimiter(opts: {
  /** The store the windows count in (`createLazyCounterStore`). */
  counterStore: () => Promise<CounterStore>;
  logger?: { warn?(message: string): void };
}): CalendarFeedRateLimiter {
  const inProcess = new InProcessCounterStore();
  let failureSaid = false;
  return {
    async take(tokenHash, nowMs) {
      const key = `calendar-feed:${tokenHash}`;
      let window: FixedWindowCount;
      try {
        window = await incrementFixedWindow(await opts.counterStore(), key, CALENDAR_FEED_RATE_LIMIT.window, nowMs);
      } catch (err) {
        if (!failureSaid) {
          failureSaid = true;
          opts.logger?.warn?.(
            '[auth] calendar feed rate limit: the cache service failed while counting a read of a calendar link '
              + `(${String((err as Error)?.message ?? err)}); each read it fails counts in this process instead, so `
              + 'several nodes each enforce the limit on their own until it answers again (ADR-0069 D2)',
          );
        }
        window = await incrementFixedWindow(inProcess, key, CALENDAR_FEED_RATE_LIMIT.window, nowMs);
      }
      if (window.count <= CALENDAR_FEED_RATE_LIMIT.max) return { admitted: true };
      return { admitted: false, retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - nowMs) / 1000)) };
    },
  };
}

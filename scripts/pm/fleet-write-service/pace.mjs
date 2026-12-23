// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/pace — one pace for every write of the fleet App that the service can see.
 *
 * On a runner each stroke paces itself on a log nobody else reads (`write-pace.mjs`). The service executes one stroke at
 * a time and sees the relay's requests too, so it can hold GitHub's documented limits for the App as a whole:
 *
 *   - `GAP_MS` between two writes, the second GitHub asks for between mutating requests;
 *   - `MINUTE_MAX` and `HOUR_MAX` content-creating requests, under its 80 a minute and 500 an hour. The relay's
 *     requests are counted when they arrive, whether or not they then ran: the count can be high, never low;
 *   - a back-off answer (`stopSignalFrom`) stops every write until the time it names, at least `STOP_MS`, doubled each
 *     time the next write is answered the same way.
 *
 * It fills the four calls `execute.mjs` makes into `write-pace.mjs`. A stop holds back the next stroke, never the one in
 * hand: a refused write already ended that one.
 */

import { stopSignalFrom } from '../write-pace.mjs';

export const GAP_MS = 1_000;
export const MINUTE_MAX = 60;
export const HOUR_MAX = 450;
export const STOP_MS = 60_000;
const STOP_MAX_MS = 30 * 60_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** No proxy stands between Cloudflare and GitHub, so every answer is GitHub's: what `write-pace.mjs` calls a runner. */
const NO_PROXY = Object.freeze({ GITHUB_ACTIONS: 'true' });

export function createPace({ sql, meta, now, sleep }) {
  let lastWriteAt = 0;

  /** When `count` more content-creating requests fit, as an instant; now or earlier means at once. */
  function contentAt(count) {
    const at = now();
    const rows = sql('SELECT at, count FROM content WHERE at > ? ORDER BY at DESC', at - HOUR);
    const freeAt = (windowMs, max) => {
      let held = count;
      for (const row of rows) {
        held += row.count;
        if (held > max && row.at > at - windowMs) return row.at + windowMs;
      }
      return at;
    };
    return Math.max(freeAt(MINUTE, MINUTE_MAX), freeAt(HOUR, HOUR_MAX));
  }

  return {
    contentAt,
    countContent(count) {
      if (count > 0) sql('INSERT INTO content (at, count) VALUES (?, ?)', now(), count);
    },
    stoppedUntil: () => Number(meta.get('stopped_until') ?? 0),
    prune: () => sql('DELETE FROM content WHERE at < ?', now() - HOUR),
    pacer: {
      async paceWrite() {
        const wait = lastWriteAt + GAP_MS - now();
        if (wait > 0) await sleep(wait);
      },
      noteResponse({ status, headers, body, verdict }) {
        lastWriteAt = now();
        const signal = stopSignalFrom({ status, headers, body, verdict, env: NO_PROXY }, now());
        if (!signal) return meta.set('stop_ms', null);
        const resetMs = headers.get('x-ratelimit-remaining') === '0' ? Number(headers.get('x-ratelimit-reset')) * 1000 - now() : 0;
        const stopMs = Math.min(Number(meta.get('stop_ms') ?? STOP_MS / 2) * 2, STOP_MAX_MS);
        meta.set('stop_ms', stopMs);
        meta.set('stopped_until', now() + Math.max(stopMs, signal.retryAfterMs ?? 0, resetMs || 0));
      },
      releaseWriteLease() {
        lastWriteAt = now();
      },
      announceBatch() {
        throw new Error('the service takes no batched stroke');
      },
    },
  };
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/pace — one pace for every write of the fleet App that the service can see.
 *
 * On a runner each stroke paces itself on a log nobody else reads (`write-pace.mjs`). The service executes one stroke at
 * a time and sees the relay's requests too, so it can hold a pace for the App as a whole:
 *
 *   - `GAP_MS` between two writes, the second GitHub asks for between mutating requests;
 *   - `MINUTE_MAX` content-creating requests, under its documented 80 a minute. The relay's requests are counted when
 *     they arrive, whether or not they then ran: the count can be high, never low;
 *   - a back-off answer (`stopSignalFrom`) stops every write until the time it names, at least `STOP_MS`, doubled each
 *     time the next write is answered the same way. One on the service's own calls (`github.mjs`) counts too, and holds
 *     back their retries. Those calls wait for no gap: a stroke makes two of them, around its writes.
 *
 * ⛔ The documented 500 an hour is counted (`contentInHour`) and shown in the status, and holds nothing back. A stroke
 * the service turns away goes to the relay, which writes it with the same App or loses it to the wait for a runner. A
 * cap here would close the service at the peak, when runners are scarcest (#43325 has the numbers of 2026-12-23).
 *
 * It fills the four calls `execute.mjs` makes into `write-pace.mjs`. A stop holds back the next stroke, never the one in
 * hand: a refused write already ended that one.
 */

import { stopSignalFrom } from '../write-pace.mjs';

export const GAP_MS = 1_000;
export const MINUTE_MAX = 60;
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
    let held = count;
    for (const row of sql('SELECT at, count FROM content WHERE at > ? ORDER BY at DESC', at - MINUTE)) {
      held += row.count;
      if (held > MINUTE_MAX) return row.at + MINUTE;
    }
    return at;
  }

  /** Whether this answer asks to back off; if so, everything stops until then. */
  function noteAnswer({ status, headers, body, verdict }) {
    const signal = stopSignalFrom({ status, headers, body, verdict, env: NO_PROXY }, now());
    if (!signal) return false;
    const resetMs = headers.get('x-ratelimit-remaining') === '0' ? Number(headers.get('x-ratelimit-reset')) * 1000 - now() : 0;
    const stopMs = Math.min(Number(meta.get('stop_ms') ?? STOP_MS / 2) * 2, STOP_MAX_MS);
    meta.set('stop_ms', stopMs);
    meta.set('stopped_until', now() + Math.max(stopMs, signal.retryAfterMs ?? 0, resetMs || 0));
    return true;
  }

  return {
    contentAt,
    contentInHour: () => Number(sql('SELECT SUM(count) AS held FROM content WHERE at > ?', now() - HOUR)[0].held ?? 0),
    noteAnswer,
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
      noteResponse(response) {
        lastWriteAt = now();
        if (!noteAnswer(response)) meta.set('stop_ms', null);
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

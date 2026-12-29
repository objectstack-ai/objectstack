/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** How long to wait before each question, in milliseconds; the last one repeats. */
const ASK_AFTER_MS = [2_000, 4_000, 8_000, 15_000] as const;
/** Each wait is this much shorter or longer by chance, so that many pages do not ask a returned server at one moment. */
const SPREAD = 0.2;
/** A question nothing answers in this time is given up, and the next one is asked. */
const GIVE_UP_AFTER_MS = 10_000;

/**
 * Asks a server that stopped answering whether it is back (objectstack#46632).
 *
 * The connection state follows the requests a page makes anyway. A page that
 * makes none, or whose reads have long pauses, said "Connection Error" for up
 * to 45 seconds after the server was back. So while the connection is lost,
 * and only then, the page asks by itself: after 2, 4 and 8 seconds, then every
 * 15. One question at a time, none while the tab is hidden, and one at once
 * when the tab is shown again or the browser reports that it is online.
 *
 * What an answer means is the caller's to say: `ask` moves the connection
 * state, and the caller stops the probe when the connection is back.
 */
export class ServerProbe {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private asked = 0;
  private asking: AbortController | undefined;

  constructor(private readonly ask: (signal: AbortSignal) => Promise<unknown>) {}

  /** Start asking; nothing when it already does, or where there is no page to speak for. */
  start(): void {
    if (this.running || typeof document === 'undefined' || typeof window === 'undefined') return;
    this.running = true;
    this.asked = 0;
    document.addEventListener('visibilitychange', this.askAtOnce);
    window.addEventListener('online', this.askAtOnce);
    this.askLater();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.askAtOnce);
    window.removeEventListener('online', this.askAtOnce);
  }

  private askLater(): void {
    clearTimeout(this.timer);
    const wait = ASK_AFTER_MS[Math.min(this.asked, ASK_AFTER_MS.length - 1)];
    this.timer = setTimeout(() => void this.askNow(), wait * (1 - SPREAD + 2 * SPREAD * Math.random()));
  }

  private readonly askAtOnce = (): void => {
    if (document.visibilityState !== 'visible') return;
    clearTimeout(this.timer);
    void this.askNow();
  };

  private async askNow(): Promise<void> {
    // A hidden tab keeps silent: `visibilitychange` asks when it is shown.
    if (this.asking || document.visibilityState !== 'visible') return;
    this.asked++;
    const controller = (this.asking = new AbortController());
    const giveUp = setTimeout(() => controller.abort(), GIVE_UP_AFTER_MS);
    try {
      await this.ask(controller.signal);
    } catch {
      // Not answered: asked again below.
    } finally {
      clearTimeout(giveUp);
      this.asking = undefined;
    }
    if (this.running) this.askLater();
  }
}

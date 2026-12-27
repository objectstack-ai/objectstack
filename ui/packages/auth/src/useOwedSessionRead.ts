/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, type MutableRefObject } from 'react';

/** The wait before each next read; the last one repeats. */
const OWED_READ_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 30_000] as const;

export interface OwedSessionReadOptions {
  /** The last session read was not answered, and no later one has been. */
  owed: boolean;
  /** Who is signed in on screen, or `null`: nobody's session is owed a read. */
  userId: string | null;
  /** Raised while any session read runs; this one waits its turn. */
  sessionLoadInFlight: MutableRefObject<boolean>;
  /** Bumped by a switch of organization; a read it overtook is dropped and made again. */
  sessionLoadGeneration: MutableRefObject<number>;
  /** The provider's loader. An answer it takes lowers `owed`. */
  readSession: (isCancelled: () => boolean) => Promise<void>;
}

/**
 * objectstack#46346 — asks for the session again until the server answers.
 *
 * A read nobody answered leaves the person signed in on screen, but the
 * question stays open: the session may have ended, and the renewed token that
 * caused the read may belong to somebody else (an impersonation that started or
 * stopped). So the read is made again after {@link OWED_READ_DELAYS_MS}, for as
 * long as nobody answers, and at once when the network comes back or the window
 * is focused. The first answer decides, the way any session read does.
 */
export function useOwedSessionRead({
  owed,
  userId,
  sessionLoadInFlight,
  sessionLoadGeneration,
  readSession,
}: OwedSessionReadOptions): void {
  useEffect(() => {
    if (!owed || userId === null) return;
    let cancelled = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      const delay = OWED_READ_DELAYS_MS[Math.min(tries, OWED_READ_DELAYS_MS.length - 1)];
      tries += 1;
      timer = setTimeout(ask, delay);
    };
    const ask = () => {
      if (sessionLoadInFlight.current) {
        arm();
        return;
      }
      clearTimeout(timer);
      const generation = sessionLoadGeneration.current;
      void readSession(() => cancelled || sessionLoadGeneration.current !== generation).then(() => {
        // An answer lowers `owed`, and the cleanup below ends this.
        if (!cancelled) arm();
      });
    };
    const askNow = () => {
      tries = 0;
      ask();
    };
    arm();
    window.addEventListener('online', askNow);
    window.addEventListener('focus', askNow);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('online', askNow);
      window.removeEventListener('focus', askNow);
    };
  }, [owed, userId, sessionLoadInFlight, sessionLoadGeneration, readSession]);
}

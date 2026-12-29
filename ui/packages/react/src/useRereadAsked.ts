/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, useRef } from 'react';
import { subscribeActionWrites } from '@object-ui/core';

/**
 * Runs `reread` when something was written on the server that nobody refreshes
 * the page for: the assistant's turn is over, or an approved write has run
 * (`ActionWrite.reread`, objectstack#44385). Nobody knows which records were
 * written, or whether any was, so the caller reads what it shows again and
 * draws only what differs.
 *
 * In a browser tab nobody looks at, nothing runs until the reader is back, and
 * then once, however many turns ended meanwhile. `enabled: false` hears nothing.
 */
export function useRereadAsked(reread: () => void, enabled = true): void {
  const rereadRef = useRef(reread);
  useEffect(() => {
    rereadRef.current = reread;
  });
  useEffect(() => {
    if (!enabled) return;
    let due = false;
    const runWhenSeen = () => {
      if (!due || document.visibilityState === 'hidden') return;
      due = false;
      rereadRef.current();
    };
    const stop = subscribeActionWrites((write) => {
      if (!write.reread) return;
      due = true;
      runWhenSeen();
    });
    document.addEventListener('visibilitychange', runWhenSeen);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', runWhenSeen);
    };
  }, [enabled]);
}

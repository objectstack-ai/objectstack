// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → upgrade notices (objectstack#41804): the findings read, made once
 * for a page and refreshed in place after an action (ui/AGENTS.md #8:
 * refresh data, never remount). `enabled: false` reads nothing (a caller who
 * cannot manage metadata: the door answers them `403` anyway).
 */

import * as React from 'react';
import { fetchUpgradeFindings, type FindingsRead } from './upgradeNoticesWrites.js';

export type UpgradeFindingsState = { state: 'loading' } | { state: 'off' } | FindingsRead;

export function useUpgradeFindings(enabled = true): { read: UpgradeFindingsState; refresh: () => Promise<void> } {
  const [read, setRead] = React.useState<UpgradeFindingsState>(enabled ? { state: 'loading' } : { state: 'off' });
  const generation = React.useRef(0);
  const enabledRef = React.useRef(enabled);
  // Synced in an effect (declared before the read below, so it runs first),
  // never during render.
  React.useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  // A plain function, not a memoised one: the effect keys on `enabled`, never
  // on a callback's identity (ui/AGENTS.md #10).
  const load = async (): Promise<void> => {
    const mine = ++generation.current;
    if (!enabledRef.current) {
      setRead({ state: 'off' });
      return;
    }
    const answer = await fetchUpgradeFindings();
    if (mine === generation.current) setRead(answer);
  };

  React.useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [enabled]);

  return { read, refresh: load };
}

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext, useContext, useLayoutEffect } from 'react';
import type { ActionRunner } from '@object-ui/core';

/** Whether the app around is in Design mode; provided by `DesignModeActions`. */
export const DesignModeHoldContext = createContext(false);

/**
 * True on a page of an app that is in Design mode, for a block that writes
 * with a fetch of its own: the held actions and the read-only data source of
 * that mode do not reach it (objectstack#46474). Safe outside a provider.
 */
export const useAppDesignMode = (): boolean => useContext(DesignModeHoldContext);

/**
 * Hold `runner` while the app around it is in Design mode
 * (`ActionRunner.holdForDesignMode`, objectstack#46438). Asked by whatever
 * builds a runner, so the hold is there once and not in each block.
 */
export function useDesignModeHold(runner: ActionRunner | undefined): void {
  const held = useAppDesignMode();
  useLayoutEffect(() => {
    if (!runner || !held) return undefined;
    runner.holdForDesignMode(true);
    return () => runner.holdForDesignMode(false);
  }, [runner, held]);
}

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext, useContext, useLayoutEffect } from 'react';
import type { ActionRunner } from '@object-ui/core';

/** Whether the app around is in Design mode; provided by `DesignModeActions`. */
export const DesignModeHoldContext = createContext(false);

/**
 * Hold `runner` while the app around it is in Design mode
 * (`ActionRunner.holdForDesignMode`, objectstack#46438). Asked by whatever
 * builds a runner, so the hold is there once and not in each block.
 */
export function useDesignModeHold(runner: ActionRunner | undefined): void {
  const held = useContext(DesignModeHoldContext);
  useLayoutEffect(() => {
    if (!runner || !held) return undefined;
    runner.holdForDesignMode(true);
    return () => runner.holdForDesignMode(false);
  }, [runner, held]);
}

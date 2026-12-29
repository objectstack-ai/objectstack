/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useContext } from 'react';
import { ActionCtxReact } from './ActionContext.js';
import { DesignModeHoldContext, useDesignModeHold } from './designModeHold.js';

/** Holds the runner the shell itself mounted above, which a page with none of its own uses. */
function HoldSurroundingRunner(): null {
  useDesignModeHold(useContext(ActionCtxReact)?.runner);
  return null;
}

/**
 * What an app shell draws its pages in, its Design mode on or off
 * (objectstack#46438). While `active`, no action on them runs but one that
 * only opens an address; the person is told so in one sentence. The pages keep
 * their runners, so entering or leaving the mode draws nothing anew.
 */
export function DesignModeActions({ active, children }: { active: boolean; children: React.ReactNode }) {
  return (
    <DesignModeHoldContext.Provider value={active}>
      <HoldSurroundingRunner />
      {children}
    </DesignModeHoldContext.Provider>
  );
}

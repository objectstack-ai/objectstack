/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useContext, useMemo } from 'react';
import { ActionRunner, type ActionContext } from '@object-ui/core';
import { ActionCtxReact } from './ActionContext.js';
import { useRunnerScopeBindings } from '../hooks/useRunnerScopeBindings.js';

/**
 * The action context of a design / preview surface (objectstack#46307): its
 * runner runs nothing, and tells the person that actions run only on the real
 * page (`ActionRunner.holdForPreview`).
 *
 * Every block that runs an action takes its runner from this context, through
 * `useAction()` or `useActionEngine()`, so the hold is here once and not in
 * each block. A block that mounts an `ActionProvider` of its own (the approval
 * decision bar) or builds a runner with `useActionRunner()` is held there: both
 * ask `usePreviewMode()`.
 *
 * The runner is a held COPY of the surrounding one. The editor around the
 * preview shares that one and keeps running its own actions. With no provider
 * above, a runner of its own is held, so a preview is never without the hold.
 */
export function HeldActions({ children }: { children: React.ReactNode }) {
  const outer = useContext(ActionCtxReact)?.runner;
  const runner = useMemo(() => (outer ?? new ActionRunner()).heldForPreview(), [outer]);

  // The predicate scope's roots, bound as `ActionProvider` binds them: what the
  // surrounding provider binds after this copy was made does not reach it.
  const { bound, key, subjectPermissions } = useRunnerScopeBindings();
  useMemo(() => {
    if (Object.keys(bound).length > 0) runner.updateContext(bound as Partial<ActionContext>);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runner, key, subjectPermissions]);

  const value = useMemo<React.ContextType<typeof ActionCtxReact>>(
    () => ({
      execute: (action, callContext) => runner.execute(action, callContext),
      executeChain: (actions, mode) => runner.executeChain(actions, mode),
      loading: false,
      error: null,
      result: null,
      runner,
      updateContext: (context) => runner.updateContext(context),
    }),
    [runner],
  );
  return <ActionCtxReact.Provider value={value}>{children}</ActionCtxReact.Provider>;
}

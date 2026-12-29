/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A host's registered `type: 'api'` handler, made to ask its page's
 * `api`-bound elements to read again once an action succeeds
 * (objectstack#40232).
 *
 * A host that builds its own `ActionProvider` (the record page does) mounts an
 * `ElementApiRereadScope` around what it renders and wraps its `api` handler
 * with this, so a `row-table` or any other `api`-bound element on that page
 * reads again after the page's own action, as on a `PageView`. An endpoint
 * names no object, so the data-invalidation bus cannot reach those readers;
 * the page whose own action wrote is the one that asks them.
 *
 * Only a success asks, and only for an action that does not opt out with
 * `refreshAfter: false`, the gate the console runtime's refresh keeps: a
 * refusal, a failed request or a thrown handler reads nothing again. The
 * handler's answer is returned unchanged.
 */

import type { ActionContext, ActionDef, ActionResult } from '@object-ui/core';
import type { ElementApiReread } from '@object-ui/react';

export function withElementApiRereadOnSuccess(
  apiHandler: (action: ActionDef, context?: ActionContext) => Promise<ActionResult>,
  reread: ElementApiReread,
): (action: ActionDef, context?: ActionContext) => Promise<ActionResult> {
  return async (action, context) => {
    const result = await apiHandler(action, context);
    if (result?.success === true && action.refreshAfter !== false) reread.reread();
    return result;
  };
}

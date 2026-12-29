// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Does this deployment serve approvals? (objectstack#46560)
 *
 * The home's fixed 审批 entry and its 待审批 column are the console's, so an
 * override of the workbench's menu that carries no approvals entry says nothing
 * about them. The deployment does: its discovery document advertises an
 * `approvals` route exactly when the service runs (ADR-0076 D12). The adapter
 * hands back the document `connect()` read, so asking costs no request.
 *
 * Until that answer is in, or where it says nothing about routes, the served
 * workbench menu answers ({@link workbenchServesApprovals}): the server drops an
 * entry gated on a service it does not run.
 *
 * @module
 */

import { useEffect, useState } from 'react';
import { isRouteWithheld, type DiscoveryInfo } from '@object-ui/react';
import { useAdapter } from '../providers/AdapterProvider.js';
import { workbenchServesApprovals } from '../console/workbench/workbenchApp.js';

/** What each adapter's document said, so a later mount is right on its first render. */
const answers = new WeakMap<object, boolean>();

export function useApprovalsServed(apps: readonly unknown[] | undefined): boolean {
  const adapter = useAdapter() as { getDiscovery?: () => Promise<unknown> } | null;
  const [, setAnswered] = useState<object | null>(null);
  useEffect(() => {
    if (!adapter || answers.has(adapter) || typeof adapter.getDiscovery !== 'function') return;
    let live = true;
    adapter.getDiscovery().then(
      (document) => {
        const discovery = document as DiscoveryInfo | null;
        if (!discovery?.routes) return;
        answers.set(adapter, !isRouteWithheld(discovery, 'approvals'));
        if (live) setAnswered(adapter);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [adapter]);
  return (adapter ? answers.get(adapter) : undefined) ?? workbenchServesApprovals(apps);
}

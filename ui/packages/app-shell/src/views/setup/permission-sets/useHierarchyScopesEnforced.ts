// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's access pages: does this deployment enforce the
 * hierarchy record depths (本人及下属 / 本部门 / 本部门及下级)? ADR-0168 R12.
 *
 * The answer is the discovery document's `capabilities.hierarchyScopes`
 * descriptor (`DiscoverySchema`, a `{ enabled }` entry of the closed
 * capability vocabulary): `enabled: true` exactly when the server mounts a
 * hierarchy scope resolver, the same predicate its publish gate and the
 * adjustment door refuse an unenforced depth with. It is read through the
 * shell's adapter (`getDiscovery()`), which hands back the document its
 * `connect()` already holds, so asking costs no request of its own.
 *
 * Fail-closed (ruling 7868917464, scope 6): only a descriptor whose `enabled`
 * is the boolean `true` counts. A `false`, a missing key or capability map, an
 * off-spec shape (a flat boolean, `"true"`), no adapter, a discovery that
 * cannot be read, and the moment before it answers all read `false`, and the
 * scope select then offers only the depths every build enforces
 * (`scopeChoicesOf`).
 *
 * Asked only where Setup lets the person choose a depth: an app's set being
 * adjusted, the organization's own set being edited (objectstack#42658), and a
 * position's 「添加权限」 (objectstack#42649). Studio's set editor mounts the same
 * tabs over a draft and never asks.
 */

import * as React from 'react';
import { useAdapter } from '../../../providers/AdapterProvider.js';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a discovery document says the hierarchy record depths are enforced. */
export function hierarchyScopesEnforcedOf(discovery: unknown): boolean {
  const capabilities = isObject(discovery) ? discovery.capabilities : undefined;
  const entry = isObject(capabilities) ? capabilities.hierarchyScopes : undefined;
  return isObject(entry) && entry.enabled === true;
}

/**
 * The served answer while `asked` holds, `false` otherwise and until the
 * discovery read answers. An answer is kept with the adapter that gave it, so
 * a different adapter (or none) never inherits it.
 */
export function useHierarchyScopesEnforced(asked: boolean): boolean {
  const adapter = useAdapter();
  const [answer, setAnswer] = React.useState<{ from: unknown; enforced: boolean } | null>(null);
  React.useEffect(() => {
    if (!asked || !adapter || typeof adapter.getDiscovery !== 'function') return;
    let cancelled = false;
    adapter.getDiscovery().then(
      (discovery) => {
        if (!cancelled) setAnswer({ from: adapter, enforced: hierarchyScopesEnforcedOf(discovery) });
      },
      () => {
        if (!cancelled) setAnswer({ from: adapter, enforced: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [asked, adapter]);
  return asked && adapter !== null && answer?.from === adapter && answer.enforced;
}

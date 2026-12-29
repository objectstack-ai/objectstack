// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ObjectQL } from './engine.js';
import { summariesAndExpansionHost } from './engine-facet-hosts.js';
import { SummariesAndExpansionFacet } from './engine-summaries-and-expansion.js';
import { hookScope } from './summary-hook-scope.js';

/** [#46908] Run one attempt of an app's hook as a roll-up scope of its own. A binder over a stand-in engine has none. */
export function runHookScope(engine: ObjectQL, attempt: () => Promise<void>): Promise<void> {
  if (hookScope.mode === 'off' || typeof (engine as { deferSummaryRecompute?: unknown }).deferSummaryRecompute !== 'function') return attempt();
  return SummariesAndExpansionFacet.deferSummaryRecompute.call(summariesAndExpansionHost.of(engine), attempt, { hook: true }) as Promise<void>;
}

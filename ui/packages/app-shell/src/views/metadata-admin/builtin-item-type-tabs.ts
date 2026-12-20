// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The built-in types' item page tabs (objectstack#41899, ADR-0146 D1's note of
 * 2026-12-19), registered by the item page's outer dispatcher before the
 * page itself first renders: a call, not a load-time side effect, so the
 * module stays out of `sideEffects` and out of the console's eager closure.
 *
 * Not with the built-in designers (`previews/index.ts`): those arrive in a
 * chunk loaded later, and the page calls the registered tab hooks as hooks,
 * so the registry must be complete before the page's first render
 * (`item-tools/itemTypeTabs.ts`). The agent's hook module is light; its panels
 * load with the tab that shows them.
 */

import { registerItemTypeTabs } from '../item-tools/itemTypeTabs.js';
import { useAgentItemTabs } from './previews/AgentItemTabs.js';

let registered = false;

/** Register the built-in types' tabs. Idempotent; the item page calls it before it first renders. */
export function registerBuiltinItemTypeTabs(): void {
  if (registered) return;
  registered = true;
  registerItemTypeTabs('agent', useAgentItemTabs);
}

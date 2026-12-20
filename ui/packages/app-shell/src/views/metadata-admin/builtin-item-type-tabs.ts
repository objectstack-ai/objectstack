// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The built-in types' item page tabs (objectstack#41899, ADR-0146 D1's note of
 * 2026-12-19), registered when the item page's module loads: a call, not a
 * bare side-effect import, so no bundler drops it (`sideEffects`).
 *
 * Not with the built-in designers (`previews/index.ts`): those arrive in a
 * chunk loaded later, and the page calls the registered tab hooks as hooks,
 * so the registry must be complete before the page's first render
 * (`item-tools/itemTypeTabs.ts`). The agent's hook module is light; its panels
 * load with the tab that shows them.
 */

import { registerItemTypeTabs } from '../item-tools/itemTypeTabs.js';
import { useAgentItemTabs } from './previews/AgentItemTabs.js';

/** Register the built-in types' tabs. Idempotent; the item page calls it when its module loads. */
export function registerBuiltinItemTypeTabs(): void {
  registerItemTypeTabs('agent', useAgentItemTabs);
}

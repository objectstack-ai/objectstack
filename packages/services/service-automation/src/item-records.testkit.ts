// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { AutomationEngine } from './engine.js';

/**
 * Wires what a `map` step loads the rows of its items through, for a test
 * whose subject is something else: every row is stored and delivered. `rowOf`
 * answers a row's columns; without it a row is just its id. Who may read which
 * row is `map-item-records.test.ts`' subject.
 */
export function storesItemRows(engine: AutomationEngine, rowOf: (id: string) => Record<string, unknown> = () => ({})): void {
  engine.setItemRecordReader({
    read: async (_object, ids) => ids.map((id) => ({ id, ...rowOf(id) })),
    accountIsOpen: async () => true,
  });
}

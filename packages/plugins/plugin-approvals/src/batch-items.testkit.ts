// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Wires what a `map` step reads the rows of its items through, as the
 * automation plugin does over the data engine: here every person has an open
 * account and is delivered every row. Who may read which row is
 * `map-item-records.test.ts`' subject in `@objectstack/service-automation`.
 */

import type { AutomationEngine } from '@objectstack/service-automation';

type Rows = Array<Record<string, unknown>>;

/** `rowsOf` answers the stored rows of the ids; without it each row is just its id. */
export function readsBatchItems(automation: AutomationEngine, rowsOf?: (object: string, id: string) => Promise<Rows>): void {
  automation.setUserGrantsResolver(async () => ({ positions: [], permissions: [] }));
  automation.setItemRecordReader({
    read: async (object, ids) => (rowsOf ? (await Promise.all(ids.map((id) => rowsOf(object, id)))).flat() : ids.map((id) => ({ id }))),
    accountIsOpen: async () => true,
  });
}

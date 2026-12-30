// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Wires what a `map` step reads the rows of its items through, as the
 * automation plugin does over the data engine: here every person has an open
 * account and is delivered every row. Who may read which row is
 * `map-item-records.test.ts`' subject in `@objectstack/service-automation`.
 */

type Rows = Array<Record<string, unknown>>;

/** What is wired, of the automation engine. */
interface BatchItemReads {
  setUserGrantsResolver(resolver: () => Promise<{ positions: string[]; permissions: string[] }>): void;
  setItemRecordReader(reader: {
    read(object: string, ids: readonly string[]): Promise<Rows>;
    accountIsOpen(userId: string): Promise<boolean>;
  }): void;
}

/** `rowsOf` answers the stored rows of the ids; without it each row is just its id. */
export function readsBatchItems(automation: BatchItemReads, rowsOf?: (object: string, id: string) => Promise<Rows>): void {
  automation.setUserGrantsResolver(async () => ({ positions: [], permissions: [] }));
  automation.setItemRecordReader({
    read: async (object, ids) => (rowsOf ? (await Promise.all(ids.map((id) => rowsOf(object, id)))).flat() : ids.map((id) => ({ id }))),
    accountIsOpen: async () => true,
  });
}

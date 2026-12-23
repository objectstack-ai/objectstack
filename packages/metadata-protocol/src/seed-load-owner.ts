// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44126] The person the rows of one seed load belong to
 * (`SeedLoaderServiceOptions.ownerUserId`): the mark the load's inserts carry,
 * and the created rows that landed without them.
 *
 * The engine writes the two columns with the insert, by the rule in
 * `packages/objectql/src/seed-owner-fill.ts`. This module only hands the mark
 * over and reads the answer off the rows that came back.
 */

/**
 * The engine's options-bag key (`SEED_OWNER_FILL`, `@objectstack/objectql`),
 * named here because objectql depends on this package. ⛔ Not re-exported from
 * the package entry: the loader below is what puts it on a write.
 */
const SEED_OWNER_FILL: unique symbol = Symbol.for('objectstack.objectql.seedOwnerFill') as never;

const OWNER_COLUMNS = ['owner_id', 'created_by'] as const;

/** One object's created rows, in the shape the install's owner stamp takes them. */
export interface SeedRowsWithoutOwner {
  object: string;
  insertedIds: string[];
}

/** Does `row` lack one of the two columns the object `definition` declares? With no definition to read, both are asked for. */
function lacksOwner(definition: unknown, row: unknown): boolean {
  const values = (row ?? {}) as Record<string, unknown>;
  const fields = (definition as { fields?: Record<string, unknown> } | null | undefined)?.fields;
  return OWNER_COLUMNS.some((column) => (!fields || column in fields) && (values[column] === null || values[column] === undefined));
}

export class SeedLoadOwner {
  private readonly left = new Map<string, Set<string>>();

  constructor(
    private readonly userId: string,
    /** The organization the load was pinned to, under a wall. */
    private readonly organizationId?: string,
  ) {}

  /** `options` with the mark on it: what this load's inserts are written with. */
  mark<T extends object>(options: T): T {
    return {
      ...options,
      [SEED_OWNER_FILL]: { userId: this.userId, ...(this.organizationId ? { organizationId: this.organizationId } : {}) },
    };
  }

  /**
   * `options` without the mark, for the one retry a refused row is owed, or
   * `undefined` when the owner cannot be what refused it (the record names both
   * columns itself, so nothing was filled).
   */
  unmark<T extends object>(definition: unknown, record: unknown, options: T): T | undefined {
    if (!lacksOwner(definition, record)) return undefined;
    const plain = { ...options } as T & { [SEED_OWNER_FILL]?: unknown };
    delete plain[SEED_OWNER_FILL];
    return plain;
  }

  /** Row `id` of `object` was created as `row`: remember it when it still lacks one of the two columns. */
  created(object: string, definition: unknown, id: string, row: unknown): void {
    if (!lacksOwner(definition, row)) return;
    const ids = this.left.get(object) ?? new Set<string>();
    ids.add(id);
    this.left.set(object, ids);
  }

  /** The created rows still lacking one of the two, per object, in load order. */
  withoutOwner(): SeedRowsWithoutOwner[] {
    return [...this.left].map(([object, ids]) => ({ object, insertedIds: [...ids] }));
  }
}

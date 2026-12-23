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

/**
 * The engine's mark on an error that refused a row with the owner on it and
 * left it unstored (`SEED_OWNER_REFUSED`, same place). The error's own code
 * does not say that: a hook that runs after the row is stored may throw a
 * validation refusal or a unique violation of another record.
 */
const SEED_OWNER_REFUSED: unique symbol = Symbol.for('objectstack.objectql.seedOwnerRefused') as never;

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
   * `options` without the mark, for the one retry a row refused with `refusal`
   * is owed. `undefined` when it is owed none: the engine does not say that the
   * row is unstored and the refusal one an owner can cause, or the record names
   * both columns itself, so nothing was filled.
   */
  unmark<T extends object>(definition: unknown, record: unknown, options: T, refusal: unknown): T | undefined {
    if ((refusal as { [SEED_OWNER_REFUSED]?: unknown } | null | undefined)?.[SEED_OWNER_REFUSED] !== true) return undefined;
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

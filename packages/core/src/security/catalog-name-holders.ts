// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored assignments that carry a catalog name: the seam between the
 * plugin that owns the assignment tables, which counts, and the metadata door,
 * which refuses the create and the delete (`protocol-held-name.ts` in
 * `@objectstack/metadata-protocol`).
 *
 * Assignments name a position, and grants a permission set, by NAME
 * (ADR-0131 D4), and the metadata door does not know those tables. The security
 * plugin binds one reader per type to the engine at `start()`, as it binds the
 * security catalog's reader (`bindSecurityCatalogReader`). An engine nothing was
 * bound to has no assignment tables to count, and nothing is judged there.
 */

/** The stored rows that carry a catalog name, as the plugin that owns them counts them. */
export interface CatalogNameHolders {
  /** How many rows carry the name, across every organization. */
  readonly count: number;
  /**
   * The ACTOR's own read reaches every counted row, so the refusal may tell the
   * number. Absent or `false`: the refusal says that assignments name it, and
   * no number.
   */
  readonly countDisclosable?: boolean;
  /** The object that stores them. */
  readonly object: string;
  /**
   * The display names of holders the ACTOR may read, for the refusal to name.
   * A holder the actor cannot read is never named.
   */
  readonly visibleHolders?: readonly string[];
  /** Invitations that would store such a row when accepted, told apart from the holders. */
  readonly pendingInvitations?: number;
  /** The positions that hand the permission set out, when it is being removed. */
  readonly positions?: readonly string[];
  /**
   * The standing position that declares this name in `renamedFrom`, when the
   * position is being removed, and whether announcing it moves every row and
   * invitation counted here to it.
   */
  readonly renamedTo?: { readonly name: string; readonly takesAll: boolean };
  /** As {@link countDisclosable}, for {@link pendingInvitations}. */
  readonly pendingInvitationsDisclosable?: boolean;
}

/** The definition about to be created, or removed. */
export interface CatalogNameHolderSubject {
  readonly name: string;
  /** The package it lands in, or is removed from; `null` for none. */
  readonly packageId: string | null;
  /** The definition stands today and this write removes it: the rows are judged as they will read once it is gone. */
  readonly removing?: true;
  /** The user whose write this is, when the door names one: whose reading decides which holders are named. */
  readonly actor?: string;
}

/** Counts the rows that carry the name of a new definition. A read that fails throws: an unread table is not an empty one. */
export type CatalogNameHolderReader = (subject: CatalogNameHolderSubject) => Promise<CatalogNameHolders>;

/** One reader per catalog type that assignments name. */
export interface CatalogNameHolderReaders {
  readonly position: CatalogNameHolderReader;
  readonly permission: CatalogNameHolderReader;
}

const boundReaders = new WeakMap<object, CatalogNameHolderReaders>();

/** Bind the counts to an engine; a later binding replaces it. `false` for a value that is no object. */
export function bindCatalogNameHolderReaders(engine: unknown, readers: CatalogNameHolderReaders): boolean {
  if (!engine || typeof engine !== 'object') return false;
  boundReaders.set(engine, readers);
  const registry = (engine as { registry?: unknown }).registry;
  if (registry && typeof registry === 'object') boundReaders.set(registry, readers);
  return true;
}

/** The count of `type` bound to `engine` (or to a view of it that exposes the same registry), if any. */
export function catalogNameHolderReaderOf(engine: unknown, type: string): CatalogNameHolderReader | undefined {
  if (!engine || typeof engine !== 'object' || (type !== 'position' && type !== 'permission')) return undefined;
  const registry = (engine as { registry?: unknown }).registry;
  const readers = boundReaders.get(engine)
    ?? (registry && typeof registry === 'object' ? boundReaders.get(registry) : undefined);
  return readers?.[type];
}

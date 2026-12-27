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

/**
 * [#44074] The assignments one save moved to a renamed position from the names
 * it declares in `renamedFrom`, kept so that an undo of the save can also move
 * the holders back.
 */
export interface MovedPositionHolders {
  /** How many were moved; `0` when the save renamed nothing anybody held. */
  readonly count: number;
  /** The names they were moved from, each once. */
  readonly from: readonly string[];
  /** How many of them would move back: nobody changed them since, and no position stands under their old name. Reads only. */
  returnable(): Promise<number>;
  /**
   * Move each of those back to the name it came from. Answers how many stay
   * where they are, and the old names that are in use again (`inUse`): a
   * position stands under each by now, and its holders are left where they are.
   * Never throws.
   */
  moveBack(): Promise<{ readonly stayed: number; readonly inUse?: readonly string[]; readonly error?: unknown }>;
}

/**
 * Starts to record the holders moved to `position`. `stop()` once the save has
 * answered: what it answers is only what was moved in between. It never throws,
 * because the save is done by then: a holder it cannot read again counts as
 * changed. A caller takes a `stop` that throws for one that recorded nothing,
 * and undoes the item all the same.
 */
export type PositionHolderMoveRecorder = (position: string) => { stop(): Promise<MovedPositionHolders> };

/** One reader per catalog type that assignments name. */
export interface CatalogNameHolderReaders {
  readonly position: CatalogNameHolderReader;
  readonly permission: CatalogNameHolderReader;
  /** [#44074] Absent where the plugin that owns the assignments moves none. */
  readonly recordPositionMoves?: PositionHolderMoveRecorder;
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

/** The readers bound to `engine`, or to a view of it that exposes the same registry. */
function readersOf(engine: unknown): CatalogNameHolderReaders | undefined {
  if (!engine || typeof engine !== 'object') return undefined;
  const registry = (engine as { registry?: unknown }).registry;
  return boundReaders.get(engine)
    ?? (registry && typeof registry === 'object' ? boundReaders.get(registry) : undefined);
}

/** The count of `type` bound to `engine` (or to a view of it that exposes the same registry), if any. */
export function catalogNameHolderReaderOf(engine: unknown, type: string): CatalogNameHolderReader | undefined {
  return type === 'position' || type === 'permission' ? readersOf(engine)?.[type] : undefined;
}

/** [#44074] The recorder of moved holders bound to `engine`, if any. */
export function positionHolderMoveRecorderOf(engine: unknown): PositionHolderMoveRecorder | undefined {
  return readersOf(engine)?.recordPositionMoves;
}

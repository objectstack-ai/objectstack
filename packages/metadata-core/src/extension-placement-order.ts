// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44203, epic #35896] The PURE ordering of extension placements, sunk here
 * from `@objectstack/objectql`'s `applyExtensionPlacements`
 * (`registry-extension-placement.ts`) so a package that may not import a
 * runtime can import the rule instead of copying it. `@objectstack/lint`'s
 * translation check needs to know which of two groups or lists with the same
 * anchor a page takes (`after: main`, `before: lines`, `before: main`); that
 * answer is the rounds-based anchor splice and the placement-order sort below,
 * and nothing here reads a registry or an engine. `objectql` imports these and
 * keeps the registry/engine-touching wrapper; there is exactly one copy of the
 * rule, and it lives in the package both `objectql` and `lint` already depend
 * on (ADR-0008).
 *
 * The ordering invariant the splice encodes: several items at one anchor keep
 * reading order — after an anchor they follow it lowest priority first; before
 * an anchor they precede it lowest priority first. An anchor another placement
 * brings is found whatever order the two are written or registered in (each
 * pass places in rounds); an anchor nobody brings puts the item at the end.
 */

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** One ordered item a pass splices into: its name, and the anchor that placed it there. */
export interface Slot<T> {
  readonly name: string;
  readonly value: T;
  readonly placedAfter?: string;
}

/**
 * Splice `slot` into `slots` after / before its anchor, or at `endIndex()`
 * when it names none. Returns false when it names an anchor `slots` does not
 * hold (the item then goes to the end).
 */
export function splice<T>(slots: Slot<T>[], name: string, value: T, after: string | undefined, before: string | undefined, endIndex: () => number): boolean {
  if (after !== undefined) {
    const at = slots.findIndex((slot) => slot.name === after);
    if (at !== -1) {
      let index = at + 1;
      while (index < slots.length && slots[index].placedAfter === after) index += 1;
      slots.splice(index, 0, { name, value, placedAfter: after });
      return true;
    }
  } else if (before !== undefined) {
    const at = slots.findIndex((slot) => slot.name === before);
    if (at !== -1) {
      slots.splice(at, 0, { name, value });
      return true;
    }
  }
  slots.splice(endIndex(), 0, { name, value });
  return after === undefined && before === undefined;
}

/** One splice a pass queues: where it goes, and what to do once it is placed. */
export interface PlacementJob<T> {
  readonly slots: Slot<T>[];
  readonly name: string;
  readonly value: T;
  readonly after: string | undefined;
  readonly before: string | undefined;
  readonly endIndex: () => number;
  /** Called once, with whether the anchor it names was found. */
  readonly placed: (anchored: boolean) => void;
}

/**
 * [#35901] Run a pass's splices so that an anchor another placement brings
 * is found whatever order the two are written or registered in (`os validate`
 * accepts such an anchor, so the merge must too). Rounds in placement order:
 * each round places every job whose anchor is present (or that names none);
 * a job whose anchor is absent waits for the next round. When a round places
 * nothing, the jobs still waiting name an anchor nobody brings, and go to the
 * end in placement order.
 */
export function placeInRounds<T>(jobs: readonly PlacementJob<T>[]): void {
  const holds = (job: PlacementJob<T>): boolean => {
    const anchor = job.after ?? job.before;
    return anchor === undefined || job.slots.some((slot) => slot.name === anchor);
  };
  let waiting = [...jobs];
  let progressed = true;
  while (waiting.length > 0 && progressed) {
    progressed = false;
    const next: PlacementJob<T>[] = [];
    for (const job of waiting) {
      if (!holds(job)) {
        next.push(job);
        continue;
      }
      job.placed(splice(job.slots, job.name, job.value, job.after, job.before, job.endIndex));
      progressed = true;
    }
    waiting = next;
  }
  for (const job of waiting) job.placed(splice(job.slots, job.name, job.value, job.after, job.before, job.endIndex));
}

/**
 * The extensions in placement order: ascending priority, then package id, with
 * the input order as the final tie-break so two indistinguishable extensions
 * keep the order they were handed over in. Reads only `priority` and
 * `packageId`, so any carrier of those two is ordered by it.
 */
export function inPlacementOrder<T extends { readonly priority: number; readonly packageId: string | undefined }>(
  extensions: readonly T[],
): T[] {
  return extensions
    .map((extension, index) => ({ extension, index }))
    .sort((a, b) => {
      if (a.extension.priority !== b.extension.priority) return a.extension.priority - b.extension.priority;
      const pa = a.extension.packageId ?? '';
      const pb = b.extension.packageId ?? '';
      if (pa !== pb) return pa < pb ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ extension }) => extension);
}

/** The `after` / `before` anchor a `place` entry names (empty strings dropped). */
export function anchorOf(entry: Record<string, unknown>): { after?: string; before?: string } {
  return { after: stringOrUndefined(entry.after), before: stringOrUndefined(entry.before) };
}

/** The anchor, in prose, for a note that names a placement: `after 'x'` / `before 'y'`. */
export function anchorText(after: string | undefined, before: string | undefined): string {
  return after !== undefined ? `after '${after}'` : `before '${before}'`;
}

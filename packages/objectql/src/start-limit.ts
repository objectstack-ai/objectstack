// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46946: the time `ObjectQLPlugin` has for its start, less what the database
 * spent building indexes in it.
 *
 * The boot builds the indexes its tables lack inside `start()`. On a large
 * PostgreSQL table that takes longer than any limit a start can sensibly have,
 * and the kernel ended a start in which nothing was wrong. The driver knows how
 * long its builds were under way, so that time is added to the limit, and the
 * kernel, which reads `startupTimeout` again before it ends a start, waits for
 * the rest.
 *
 * Only the driver's own reading of the database is added
 * (`pg-index-build-watch.ts` in `@objectstack/driver-sql`): a build that shows
 * no movement stops counting there, so a start that is stuck, in a build or
 * anywhere else, still runs out of its limit. A driver without that reading
 * adds nothing.
 */

/** What is read of a driver, and nothing else is required of it. Not a driver contract member. */
interface BuildingDriver {
  concurrentIndexState?: { heldOutMs?: unknown };
}

export class StartLimit {
  /** What the drivers had already spent when the start's schema sync began; `undefined` before that. */
  private before: Map<unknown, number> | undefined;

  constructor(
    /** The limit itself: the plugin's default, or the host's own number. */
    public ownMs: number,
    private readonly drivers: () => Iterable<unknown>,
  ) {}

  /** The schema sync begins: a driver that served an earlier kernel brings its past builds along. */
  begin(): void {
    this.before = new Map([...this.drivers()].map((driver) => [driver, heldOutOf(driver)]));
  }

  /** The limit as it stands now. */
  get ms(): number {
    if (!this.before) return this.ownMs;
    let held = 0;
    for (const driver of this.drivers()) held += Math.max(0, heldOutOf(driver) - (this.before.get(driver) ?? 0));
    return this.ownMs + held;
  }
}

function heldOutOf(driver: unknown): number {
  const heldOutMs = (driver as BuildingDriver | null | undefined)?.concurrentIndexState?.heldOutMs;
  const held: unknown = typeof heldOutMs === 'function' ? heldOutMs() : 0;
  return typeof held === 'number' && Number.isFinite(held) ? held : 0;
}

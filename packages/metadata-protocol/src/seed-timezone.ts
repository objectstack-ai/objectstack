// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45345] The time zone a seed record's values are evaluated in.
 *
 * ADR-0053 D-D1: a bare day is the organization's day, whichever entry point
 * asked. The engine evaluates the field defaults of a seeded row and completes
 * the write's context with the zone for it; the loader evaluates the seed's own
 * values before the write, so it asks the same step for the same context. One
 * row therefore does not hold two days, and there is no second rule here.
 */

/**
 * The slot `@objectstack/objectql`'s `context-timezone.ts` declares
 * (`CONTEXT_TIMEZONE_SLOT`), named by its `Symbol.for` key: objectql depends
 * on this package.
 */
const CONTEXT_TIMEZONE_SLOT = Symbol.for('objectstack.objectql.contextTimezone');

/** The zones of one load, each read once: one load writes with one context per organization. */
export class SeedTimezones {
  private readonly zones = new Map<object, string | undefined>();

  constructor(private readonly engine: object) {}

  /**
   * The zone the engine gives a write with `context`, or `undefined` for UTC: an
   * engine without the step, a host without settings, no zone chosen, and a
   * zone that cannot be read (the step never throws). A `record` that holds no
   * expression evaluates nothing, so no zone is read for it.
   */
  async of(context: object, record: unknown): Promise<string | undefined> {
    if (!holdsExpression(record)) return undefined;
    if (!this.zones.has(context)) {
      const complete = (this.engine as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT];
      const completed = typeof complete === 'function'
        ? await (complete as (context: object) => Promise<{ timezone?: string }>)(context)
        : undefined;
      this.zones.set(context, completed?.timezone);
    }
    return this.zones.get(context);
  }
}

/** True when `value` is, or holds at any depth, an object that spells a `dialect`, as every Expression does. */
function holdsExpression(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (typeof (value as { dialect?: unknown }).dialect === 'string') return true;
  return Object.values(value).some(holdsExpression);
}

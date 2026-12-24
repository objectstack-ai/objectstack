// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 items 11-18] The organization's time zone on an execution
 * context that was built without one, so a bare day means the same day
 * whichever entry point built the context.
 *
 * The engine asks for it at two points: the where stage, for a filter that
 * names a day (`completeFilterContext`, `engine-middleware-and-context.ts`), and the head of the
 * middleware chain (`MiddlewareAndContextFacet.executeWithMiddleware`). A
 * service that judges a caller outside a chain asks through the same slot.
 */

import { resolveLocalizationContext } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';

/**
 * The engine's slot for {@link completeContextTimezone} over this kernel's
 * settings, assigned by `ObjectQLPlugin`. A wiring seam like
 * `SECURITY_SERVICE_SOURCE_SLOT` (`engine-top-level.ts`): ⛔ not a member of
 * `ObjectQL`, and ⛔ not re-exported by `index.ts` or `core.ts`. An empty slot
 * leaves every context as it is.
 */
export const CONTEXT_TIMEZONE_SLOT: unique symbol = Symbol.for('objectstack.objectql.contextTimezone');

/**
 * `context` with its organization's `timezone`, read by the cascade a request
 * resolves its own with (`resolveLocalizationContext`: the organization's
 * setting, then the deployment's).
 *
 * The SAME object comes back, and nothing is read, when:
 *  - it already carries a zone: the caller's choice is never replaced;
 *  - it names neither a user nor the system: an anonymous request stays on UTC
 *    (item 16);
 *  - the host has no settings service.
 *
 * It also comes back when the zone is `UTC`, which is what no zone means. A
 * completed context is a copy; the argument is never written to. Never throws:
 * a zone that cannot be read is `UTC`, as it is for a request.
 */
export async function completeContextTimezone<C extends ExecutionContext | undefined>(
  context: C,
  sources: { readonly ql: unknown; readonly settings: unknown },
): Promise<C> {
  if (!context || context.timezone) return context;
  if (!context.userId && context.isSystem !== true) return context;
  if (!sources.settings) return context;
  const { timezone } = await resolveLocalizationContext({
    ql: sources.ql,
    settings: sources.settings,
    organizationId: context.tenantId || undefined,
    userId: context.userId || undefined,
  });
  return timezone && timezone !== 'UTC' ? { ...context, timezone } : context;
}

/** `context`, completed through `engine`'s {@link CONTEXT_TIMEZONE_SLOT}; the same object when there is nothing to complete. */
export async function withContextTimezone<C extends ExecutionContext | undefined>(engine: object, context: C): Promise<C> {
  if (!context || context.timezone) return context;
  const complete = (engine as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT];
  return typeof complete === 'function' ? (complete as (context: C) => Promise<C>)(context) : context;
}

/**
 * True when a filter holds a value whose meaning can depend on the zone: a
 * bare day, padded or not, or a `{placeholder}` that may resolve to one. A
 * filter without either needs no zone, so its stage reads no setting.
 */
export function filterNamesADay(filter: unknown): boolean {
  if (typeof filter === 'string') return filter.includes('{') || /^\s*\d{4}-\d{2}-\d{2}\s*$/.test(filter);
  if (Array.isArray(filter)) return filter.some(filterNamesADay);
  if (filter === null || typeof filter !== 'object') return false;
  const prototype = Object.getPrototypeOf(filter);
  return (prototype === Object.prototype || prototype === null) && Object.values(filter).some(filterNamesADay);
}

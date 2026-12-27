// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 items 11-18] The organization's zone for a caller this plugin
 * judges outside the engine's middleware chain. The chain completes a context
 * built without a zone before any policy compiles; a method of the `security`
 * service is asked with the caller's context as it stands, so it completes it
 * the same way, through the engine's own step.
 */

/**
 * The slot `@objectstack/objectql`'s `context-timezone.ts` declares
 * (`CONTEXT_TIMEZONE_SLOT`), named by its `Symbol.for` key: a runtime import of
 * that package is not one this plugin has.
 */
const CONTEXT_TIMEZONE_SLOT = Symbol.for('objectstack.objectql.contextTimezone');

/** `context`, completed by the engine when it carries no zone; the same object when there is nothing to complete. */
export async function withEngineTimezone<C>(ql: unknown, context: C): Promise<C> {
  if (!context || typeof context !== 'object' || (context as { timezone?: unknown }).timezone) return context;
  const complete = (ql as Record<symbol, unknown> | null | undefined)?.[CONTEXT_TIMEZONE_SLOT];
  return typeof complete === 'function' ? (complete as (context: C) => Promise<C>)(context) : context;
}

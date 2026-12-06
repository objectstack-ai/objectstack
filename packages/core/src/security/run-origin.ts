// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark a flow run's context carries naming the principal class that
 * started a run which names no user: the system (a schedule, a time-relative
 * sweep, an in-process system caller), or a signed inbound hook.
 *
 * ## The rule
 *
 * A flow run counts as a system start only when it carries this mark with the
 * value `'system'`. A run that names no user, carries no caller's grants and
 * carries no mark is NOT a system start: absence is never read as the system.
 * This is the step-level twin of the door's rule, which admits the system
 * principal only on a positive `ExecutionContext.isSystem`
 * (`flowStartRefusal`, `@objectstack/runtime`'s `flow-start-admission.ts`).
 *
 * A signed inbound hook (ADR-0041) is its own principal class, `'signed_hook'`:
 * a partner that holds the hook's secret. It is not the system, so it holds no
 * capability where a flow's `requiredPermissions` asks for one, and it is not
 * anonymous either.
 *
 * ## Who sets it
 *
 * Only server code that constructs the run's context itself: the schedule and
 * time-relative triggers (`'system'`), the inbound hook trigger after its
 * signature check (`'signed_hook'`), and an in-process caller of
 * `IAutomationService.execute` that genuinely starts a run as the system. No
 * door that serves a request sets it.
 *
 * A run's writes carry the mark of the run that made them (the automation
 * engine puts it on a marked run's elevated data context, and objectql's hook
 * session carries it, `buildSession`), so a run such a write starts through
 * the record-change trigger begins with the same mark. A write that carries no
 * mark starts a run that carries none.
 *
 * ## Why a symbol, and its persisted twin
 *
 * Server-constructed by construction: no request body, query or stored row can
 * spell a symbol, so no caller can claim it. It rides every spread of the
 * context, as the run-caller mark does (`run-caller.ts`). `Symbol.for`, so an
 * ESM and a CJS build agree on it.
 *
 * A symbol does not survive the JSON a paused run is stored as, so the
 * automation engine keeps a persisted twin beside it (`startOrigin` on its
 * seeded run context): set at run setup from this mark alone, and turned back
 * into this mark when the run resumes. A twin spelled by a caller is dropped
 * at run setup; only the mark sets it.
 */

/** The context key of the mark. See the module header. */
export const RUN_ORIGIN: unique symbol = Symbol.for('objectstack.core.runOrigin');

/** The principal classes the mark names. A closed set: any other value reads as no mark. */
export type RunOrigin = 'system' | 'signed_hook';

/** Every {@link RunOrigin}, for a reader that checks a stored value against the closed set. */
export const RUN_ORIGINS: readonly RunOrigin[] = Object.freeze(['system', 'signed_hook'] as const);

/** Whether `value` is one of the {@link RUN_ORIGINS}. */
export function isRunOrigin(value: unknown): value is RunOrigin {
  return typeof value === 'string' && (RUN_ORIGINS as readonly string[]).includes(value);
}

/** `context` with the run's origin marked on it — a fresh object; `context` is not changed. */
export function markRunOrigin<T extends object>(context: T, origin: RunOrigin): T & { [RUN_ORIGIN]: RunOrigin } {
  return { ...context, [RUN_ORIGIN]: origin };
}

/**
 * The origin the context is marked with, or `undefined` when it carries no
 * mark (or a value outside the closed set). Reads the context's own property
 * only, so a prototype cannot lend a mark.
 */
export function runOriginOf(context: unknown): RunOrigin | undefined {
  if (context === null || typeof context !== 'object') return undefined;
  if (!Object.prototype.hasOwnProperty.call(context, RUN_ORIGIN)) return undefined;
  const origin = (context as { [RUN_ORIGIN]?: unknown })[RUN_ORIGIN];
  return isRunOrigin(origin) ? origin : undefined;
}

/** Whether the context carries the positive system mark. */
export function isSystemRunOrigin(context: unknown): boolean {
  return runOriginOf(context) === 'system';
}

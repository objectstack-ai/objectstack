// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 items 11-18] The organization's time zone on an execution
 * context that was built without one, so a bare day means the same day
 * whichever entry point built the context.
 *
 * The engine asks for it at two points: the where stage, for a filter that
 * names a day (`completeFilterContext`, `engine-middleware-and-context.ts`), and the head of the
 * middleware chain (`MiddlewareAndContextFacet.executeWithMiddleware`), where a
 * system operation asks only when its object names a day
 * ({@link withOperationTimezone}). A service that judges a caller outside a chain asks through the same slot.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { resolveLocalizationContext } from '@objectstack/core';
import { parseAutonumberFormat, resolveAutonumberFormat } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { hookMatchesObject } from './engine-top-level.js';
import type { OperationContext } from './engine-top-level.js';
import type { ObjectQL } from './engine.js';
import { declaredHookCondition } from './hook-wrappers.js';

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
 *  - the host has no settings service;
 *  - it is asked under a read the zone itself may be waiting for
 *    ({@link withoutZoneWait}).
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
  if (!sources.settings || READING_THE_ZONE.getStore()) return context;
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
 * [#46215] Resolve the zones a save asks for before it opens its transaction:
 * the saver's own, and those of the system work it sets off, with the saver's
 * organization and with none.
 * The resolution remembers its answer for a while and serves it inside the
 * transaction as well, so there it costs no read while the lock is held.
 */
export async function warmContextTimezone(engine: object, saver: ExecutionContext | undefined): Promise<void> {
  const asSystem: ExecutionContext[] = [{ isSystem: true } as ExecutionContext];
  if (saver?.tenantId) asSystem.push({ isSystem: true, tenantId: saver.tenantId } as ExecutionContext);
  await Promise.all([saver, ...asSystem].map((context) => withContextTimezone(engine, context)));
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

/** Set while a system read runs that a zone's resolution may be waiting for. */
const READING_THE_ZONE = new AsyncLocalStorage<true>();

/** What `resolveLocalizationContext` reads: the settings, and the organization of a context that names none. */
const ZONE_SOURCES: ReadonlySet<string> = new Set(['sys_setting', 'sys_platform_setting', 'sys_organization']);

const READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/**
 * Run an operation so that no zone is resolved under it when the resolution
 * may be waiting for the operation to end.
 *
 * The resolution reads {@link ZONE_SOURCES} through this engine, as the system,
 * and a hook on `*` fires on that read. An operation its handler starts would
 * join the resolution that waits for the handler, and neither would end. Under
 * the mark every context stays as it came, on UTC when it names no zone.
 */
export function withoutZoneWait<T>(op: Pick<OperationContext, 'object' | 'operation' | 'context'>, run: () => T): T {
  const mayServeTheZone = op.context?.isSystem === true && ZONE_SOURCES.has(op.object) && READ_OPERATIONS.has(op.operation);
  return mayServeTheZone ? READING_THE_ZONE.run(true, run) : run();
}

/**
 * The context an operation's middleware chain runs with. A person's is
 * completed ({@link withContextTimezone}). A system operation meets no rule of
 * the chain, so it is completed only where something it evaluates names a day
 * ({@link operationNamesADay}): any other keeps the SAME context and reads no
 * setting, the platform's own bookkeeping included.
 */
export async function withOperationTimezone(
  engine: ObjectQL,
  op: Pick<OperationContext, 'object' | 'operation' | 'context'>,
): Promise<ExecutionContext | undefined> {
  const { context } = op;
  if (!context || context.timezone || !(CONTEXT_TIMEZONE_SLOT in engine)) return context;
  if (context.isSystem && !operationNamesADay(engine as unknown as DayNamingHost, op)) return context;
  return withContextTimezone(engine, context);
}

/** The `ObjectQL` members {@link operationNamesADay} reads, private ones included. */
interface DayNamingHost {
  readonly _registry: ObjectQL['_registry'];
  readonly hooks: ObjectQL['hooks'];
  assignment: ObjectQL['assignment'];
}

/** The hook events an operation dispatches; `count` and `aggregate` dispatch none and evaluate no expression. */
const HOOK_EVENTS_OF: Readonly<Record<string, readonly string[]>> = {
  insert: ['beforeInsert', 'afterInsert'],
  update: ['beforeUpdate', 'afterUpdate'],
  delete: ['beforeDelete', 'afterDelete'],
  find: ['beforeFind', 'afterFind'],
  findOne: ['beforeFind', 'afterFind'],
};

/**
 * Can `op` evaluate something that names a day? The object's own declarations
 * (defaults, formulas, dated autonumbers, rules and field conditions), the
 * condition of a hook the operation fires, or, on an insert, the criteria of an
 * assignment rule, which an organization may author, so that one asks only
 * whether a rule may route the row. No read: the registry and the bound hooks.
 */
function operationNamesADay(engine: DayNamingHost, op: Pick<OperationContext, 'object' | 'operation'>): boolean {
  const events = HOOK_EVENTS_OF[op.operation];
  if (!events) return false;
  if (op.operation !== 'delete' && objectNamesADay(engine._registry.getObject(op.object))) return true;
  if (events.some((event) => (engine.hooks.get(event) ?? []).some((entry) =>
    entry.meta?.condition && NAMES_A_DAY.test(declaredHookCondition(entry.meta)?.source ?? '')
      && hookMatchesObject(entry, op.object)))) return true;
  return op.operation === 'insert' && engine.assignment().mayRoute(op.object);
}

/** The CEL functions that name a calendar day; `now()` is an instant and has no zone. */
const NAMES_A_DAY = /\b(?:today|daysFromNow|daysAgo)\s*\(/;

/** {@link objectNamesADay} per registered object; the registry hands out one object until its definition changes. */
const objectVerdicts = new WeakMap<object, boolean>();

/** True when an object's definition calls a function of {@link NAMES_A_DAY}, or an autonumber of it renders a date. */
export function objectNamesADay(schema: object | undefined): boolean {
  if (!schema) return false;
  let verdict = objectVerdicts.get(schema);
  if (verdict === undefined) {
    verdict = namesADay(schema, new Set());
    objectVerdicts.set(schema, verdict);
  }
  return verdict;
}

function namesADay(node: unknown, seen: Set<object>): boolean {
  if (typeof node === 'string') return NAMES_A_DAY.test(node);
  if (node === null || typeof node !== 'object' || seen.has(node)) return false;
  seen.add(node);
  if ((node as { type?: unknown }).type === 'autonumber'
    && parseAutonumberFormat(resolveAutonumberFormat(node)).some((token) => token.kind === 'date')) return true;
  return Object.values(node).some((value) => namesADay(value, seen));
}

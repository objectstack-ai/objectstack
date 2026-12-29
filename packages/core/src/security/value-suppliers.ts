// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who supplied the values a flow run works on.
 *
 * A run takes values from the caller that starts it, from the person whose
 * write fired it, and from everybody who answers it on the way: a resume's
 * data, a screen's answers, a decision's outputs. A step that turns such a
 * value into a record asks each of them ("may this supplier read it?"), so the
 * run keeps the list. Approving without outputs supplies nothing.
 *
 * ## The kinds
 *
 *  - `person`: a user, judged by the grants they hold when they are asked.
 *  - `agent`: an OAuth-delegated agent, judged by its own scope ceiling
 *    intersected with the grants of the person it acts for.
 *  - `guest`: the guest principal, with its organization facts.
 *  - `system`: nobody, on a POSITIVE mark the server set (a schedule, the
 *    system principal, a hook whose sender proved the flow's secret).
 *  - `unknown`: neither. ⛔ Never read as `system`: it reads nothing.
 *
 * ## Where a door says it
 *
 * On a resume signal under a symbol ({@link suppliedBy}), which no request
 * body can spell. On a start the engine derives it from the run's context, or
 * takes what the server-side trigger said ({@link STARTED_BY_KEY}).
 */

/** One supplier of a run's values. See the module header. */
export type ValueSupplier =
  | { readonly kind: 'person'; readonly userId: string; readonly tenantId?: string }
  | {
      readonly kind: 'agent';
      /** The person the agent acts for. */
      readonly userId: string;
      readonly tenantId?: string;
      readonly clientId?: string;
      /** The agent's scope ceiling. */
      readonly permissions: readonly string[];
    }
  | { readonly kind: 'guest'; readonly tenantId?: string; readonly accessible_org_ids?: readonly string[] }
  | { readonly kind: 'system' }
  | { readonly kind: 'unknown' };

/** The key a server-side trigger states its run's starter under, on the context it hands the engine. */
export const STARTED_BY_KEY = '$startedBy';

/**
 * The key that says a run's `object` is a name the start REQUEST sent, not the
 * object of the action or trigger that started it. Set by the doors that take
 * such a name; a step that needs the run's own object does not take this one.
 */
export const OBJECT_NAMED_BY_REQUEST_KEY = '$objectNamedByRequest';

const SUPPLIED_BY: unique symbol = Symbol.for('objectstack.core.valueSuppliedBy');

/** The facts of an execution context, a write's envelope or a run context that say who is behind it. */
interface PrincipalFacts {
  isSystem?: unknown;
  userId?: unknown;
  tenantId?: unknown;
  principalKind?: unknown;
  positions?: unknown;
  permissions?: unknown;
  onBehalfOf?: { userId?: unknown } | null;
  performedBy?: { clientId?: unknown } | null;
  accessible_org_ids?: unknown;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const texts = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : undefined;

/**
 * The supplier behind `context`. A delegation is read first, then the user,
 * then the guest: elevation never stands in for a principal the context names.
 */
export function valueSupplierOf(context: unknown): ValueSupplier {
  const facts = (context ?? {}) as PrincipalFacts;
  const tenantId = text(facts.tenantId);
  const inTenant = tenantId ? { tenantId } : {};
  if (facts.onBehalfOf) {
    const delegator = text(facts.onBehalfOf.userId);
    if (!delegator) return { kind: 'unknown' };
    const clientId = text(facts.performedBy?.clientId);
    return { kind: 'agent', userId: delegator, ...inTenant, ...(clientId ? { clientId } : {}), permissions: texts(facts.permissions) ?? [] };
  }
  const userId = text(facts.userId);
  if (userId) return { kind: 'person', userId, ...inTenant };
  if (facts.principalKind === 'guest' || texts(facts.positions)?.includes('guest')) {
    const orgIds = texts(facts.accessible_org_ids);
    return { kind: 'guest', ...inTenant, ...(orgIds ? { accessible_org_ids: orgIds } : {}) };
  }
  return { kind: facts.isSystem === true && facts.principalKind === undefined ? 'system' : 'unknown' };
}

/**
 * `value` as a supplier, or `unknown` for anything else: what a store hands
 * back is read, never trusted by shape.
 */
function readSupplier(value: unknown): ValueSupplier {
  const raw = (value ?? {}) as Record<string, unknown>;
  const tenantId = text(raw.tenantId);
  const inTenant = tenantId ? { tenantId } : {};
  const userId = text(raw.userId);
  switch (raw.kind) {
    case 'person':
      return userId ? { kind: 'person', userId, ...inTenant } : { kind: 'unknown' };
    case 'agent': {
      if (!userId) return { kind: 'unknown' };
      const clientId = text(raw.clientId);
      return { kind: 'agent', userId, ...inTenant, ...(clientId ? { clientId } : {}), permissions: texts(raw.permissions) ?? [] };
    }
    case 'guest': {
      const orgIds = texts(raw.accessible_org_ids);
      return { kind: 'guest', ...inTenant, ...(orgIds ? { accessible_org_ids: orgIds } : {}) };
    }
    case 'system':
      return { kind: 'system' };
    default:
      return { kind: 'unknown' };
  }
}

/** The suppliers a stored list holds; `undefined` where there is no list. */
export function readValueSuppliers(value: unknown): ValueSupplier[] | undefined {
  return Array.isArray(value) ? value.map(readSupplier) : undefined;
}

/** Every supplier of `lists`, each once, in the order they came. */
export function mergeValueSuppliers(...lists: ReadonlyArray<readonly ValueSupplier[] | undefined>): ValueSupplier[] {
  const merged = new Map<string, ValueSupplier>();
  for (const supplier of lists.flatMap((list) => list ?? [])) {
    const key = JSON.stringify(readSupplier(supplier));
    if (!merged.has(key)) merged.set(key, supplier);
  }
  return [...merged.values()];
}

/**
 * `signal`, a resume a server-side door is about to make, saying who supplied
 * the values on it. An empty list says that nobody did: the door's own words
 * (a decision and its request's id) are not a person's values.
 */
export function suppliedBy<T extends object>(signal: T, suppliers: readonly ValueSupplier[]): T {
  return { ...signal, [SUPPLIED_BY]: [...suppliers] };
}

/** Who {@link suppliedBy} said supplied the values on `signal`; `undefined` where no door said. */
export function valueSuppliersOn(signal: object): ValueSupplier[] | undefined {
  return readValueSuppliers((signal as { [SUPPLIED_BY]?: unknown })[SUPPLIED_BY]);
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1, ADR-0090 Addendum] A person's record depth, as ONE value: the
 * widest scope their sets answer, and the units each `unit` / `unit_and_below`
 * depth applies in ({@link RecordDepth}).
 *
 * ## The rule
 *
 * A person's posts are their `sys_user_position` assignments. The `readScope` /
 * `writeScope` a post brings applies in the business unit that assignment is
 * anchored to (`business_unit_id`). A post without a unit, a direct permission
 * set grant, the `everyone` baseline and a membership role apply in the
 * person's own units. `own_and_reports` follows the person, not a unit, and a
 * wider scope covers it. `org` depth, View All and Modify All are
 * organization-wide. Permission bits are never read here: they combine across
 * every set the person holds, whatever the unit.
 *
 * ## One value, every asker
 *
 * Every place that hands plugin-sharing a depth (the CRUD middleware's step
 * 2.6 stamps, the read filter, the write gates, share management, the
 * explainer) takes it from {@link resolveRecordDepth}, and the pre-upgrade
 * report from {@link recordDepthOver}, so none of them restates the rule. The
 * scope is `PermissionEvaluator.getEffectiveScope`'s answer, unchanged.
 */

import {
  catalogEntryAddress,
  permissionSetAddressKey,
  resolveUserAuthzGrants,
} from '@objectstack/core';
import type { HierarchyDepthLeg, RecordDepth } from '@objectstack/spec/contracts';
import type { PermissionSet, ObjectAccessScope } from '@objectstack/spec/security';
import type { PermissionEvaluator } from './permission-evaluator.js';

type UnitDepth = HierarchyDepthLeg['scope'];

/** One permission set a person holds, and the units they hold it at (`null`: without a unit). */
export interface PermissionSetHolding {
  readonly set: PermissionSet;
  readonly units: ReadonlyArray<string | null>;
}

/** The depth of a principal whose holdings could not be read: their own records. */
const OWN_RECORDS: RecordDepth = Object.freeze({ scope: 'own' });

const isUnitDepth = (scope: unknown): scope is UnitDepth => scope === 'unit' || scope === 'unit_and_below';

/**
 * What a depth held WITHOUT a unit means: the person's own units, the ones they
 * are a member of. The one place that says so; the legs of every other holding
 * name their units.
 */
function legWithoutUnit(scope: UnitDepth): HierarchyDepthLeg {
  return { scope, units: null };
}

/**
 * The canonical legs of `held` (each unit's widest unit depth, `null` for the
 * holding without one): ids sorted, `unit` before `unit_and_below`, named units
 * before the leg without one.
 */
function legsOf(held: ReadonlyMap<string | null, UnitDepth>): HierarchyDepthLeg[] {
  const legs: HierarchyDepthLeg[] = [];
  for (const scope of ['unit', 'unit_and_below'] as const) {
    const units = [...held].filter(([unit, depth]) => unit !== null && depth === scope).map(([unit]) => unit as string).sort();
    if (units.length > 0) legs.push({ scope, units });
    if (held.get(null) === scope) legs.push(legWithoutUnit(scope));
  }
  return legs;
}

/**
 * The record depth a list of holdings gives on `object`. Legs exist only when
 * the widest scope is a unit depth: a wider scope (`org`, View All, Modify All)
 * covers every unit, and a narrower one is not about units.
 */
export function recordDepthOver(
  evaluator: Pick<PermissionEvaluator, 'getEffectiveScope' | 'getDeclaredScope'>,
  opClass: 'read' | 'write',
  object: string,
  holdings: readonly PermissionSetHolding[],
  opts: { isPrivate?: boolean } = {},
): RecordDepth {
  const scope = evaluator.getEffectiveScope(opClass, object, holdings.map((h) => h.set), opts);
  if (!isUnitDepth(scope)) return { scope };
  const held = new Map<string | null, UnitDepth>();
  for (const { set, units } of holdings) {
    const own = evaluator.getDeclaredScope(opClass, object, [set], opts);
    if (!isUnitDepth(own)) continue;
    for (const unit of units) if (held.get(unit) !== 'unit_and_below') held.set(unit, own);
  }
  return { scope, legs: legsOf(held) };
}

/** An address a context carries for one held set, `units` included where its producer stated them. */
type HeldAddress = { readonly packageId: string | null; readonly name: string; readonly units?: ReadonlyArray<string | null> };

/** The addresses that state their units, by set; `undefined` when any does not, or there are none. */
function statedUnits(addresses: unknown): Map<string, ReadonlyArray<string | null>> | undefined {
  if (!Array.isArray(addresses) || addresses.length === 0) return undefined;
  const units = new Map<string, ReadonlyArray<string | null>>();
  for (const address of addresses as HeldAddress[]) {
    if (!Array.isArray(address?.units)) return undefined;
    units.set(permissionSetAddressKey(address.packageId, address.name), address.units);
  }
  return units;
}

/**
 * [ADR-0090 Addendum] `sets` with the units `addresses` states for each. A set
 * no address explains (a name a caller seeded, a baseline applied by name) is
 * held without a unit.
 */
export function holdingsAt(
  sets: readonly PermissionSet[],
  addresses: unknown,
): PermissionSetHolding[] {
  const stated = statedUnits(addresses) ?? new Map<string, ReadonlyArray<string | null>>();
  return sets.map((set) => {
    const { packageId, name } = catalogEntryAddress({ name: set.name, packageId: (set as { _packageId?: string })._packageId });
    return { set, units: stated.get(permissionSetAddressKey(packageId, name)) ?? [null] };
  });
}

/** What {@link resolveRecordDepth} reads of its caller. */
export interface RecordDepthHost {
  readonly permissionEvaluator: PermissionEvaluator;
  readonly ql: unknown;
  readonly logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void };
}

/**
 * The person's grants, read again for a context whose producer did not state
 * where its sets are held: once per context object, the failure included.
 * `null` when they could not be read.
 */
const rereadHoldings = new WeakMap<object, Promise<readonly HeldAddress[] | null>>();

function readHeldAddresses(host: RecordDepthHost, context: any): Promise<readonly HeldAddress[] | null> {
  const known = rereadHoldings.get(context);
  if (known) return known;
  const read = (async (): Promise<readonly HeldAddress[] | null> => {
    try {
      if (typeof (host.ql as { find?: unknown } | null | undefined)?.find !== 'function') throw new Error('no data engine is wired');
      const grants = await resolveUserAuthzGrants(host.ql, String(context.userId), {
        ...(context.tenantId ? { tenantId: String(context.tenantId) } : {}),
      });
      return grants.permissionSetAddresses ?? [];
    } catch (error) {
      host.logger?.warn?.(
        '[security] the business units a person holds their permission sets at could not be read: a record depth ' +
          'applies in the unit it is held at, so this operation reaches the person\'s own records only',
        { userId: String(context.userId), error: error instanceof Error ? error.message : String(error) },
      );
      return null;
    }
  })();
  rereadHoldings.set(context, read);
  return read;
}

/**
 * [ADR-0057 D1] The record depth `context`'s principal has on `object`, over
 * the sets already resolved for it.
 *
 * The units come from the context's own addresses
 * (`ExecutionContext.permissionSetAddresses`), so a request that resolved its
 * caller reads nothing here. A context that carries set names and no units has
 * them read once, and only when a unit depth is in play; if that read fails the
 * principal reaches their own records.
 *
 * A context acting on behalf of a person answers the scope alone: its own depth
 * is a ceiling, held at no post, and the person's depth is resolved from the
 * person's own context (ADR-0090 D10).
 */
export async function resolveRecordDepth(
  host: RecordDepthHost,
  opClass: 'read' | 'write',
  object: string,
  context: any,
  sets: readonly PermissionSet[],
  opts: { isPrivate?: boolean } = {},
): Promise<RecordDepth> {
  const scope: ObjectAccessScope = host.permissionEvaluator.getEffectiveScope(opClass, object, [...sets], opts);
  if (!isUnitDepth(scope) || context?.onBehalfOf?.userId) return { scope };
  let addresses: unknown = context?.permissionSetAddresses;
  if (context?.userId && statedUnits(addresses) === undefined) {
    const read = await readHeldAddresses(host, context);
    if (read === null) return OWN_RECORDS;
    addresses = read;
  }
  return recordDepthOver(host.permissionEvaluator, opClass, object, holdingsAt(sets, addresses), opts);
}

/** A unit's name for a reader, or its id where no name was read. */
export async function readUnitNames(ql: unknown, ids: Iterable<string>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)];
  const names = new Map<string, string>();
  const find = (ql as { find?: (object: string, query: Record<string, unknown>) => Promise<unknown> } | null | undefined)?.find;
  if (wanted.length === 0 || typeof find !== 'function') return names;
  try {
    const rows = await find.call(ql, 'sys_business_unit', {
      where: { id: { $in: wanted } }, fields: ['id', 'name'], limit: wanted.length, context: { isSystem: true },
    });
    for (const row of Array.isArray(rows) ? rows : []) {
      const { id, name } = (row ?? {}) as { id?: unknown; name?: unknown };
      if (typeof name === 'string' && name !== '') names.set(String(id), name);
    }
  } catch {
    // A name is a label: the reader is shown the ids instead.
  }
  return names;
}

/**
 * The units each leg of `depth` applies in, in words, for the explainer's depth
 * layer; `''` for a depth that has no legs. One read of the unit names.
 */
export async function describeDepthUnits(ql: unknown, depth: RecordDepth): Promise<string> {
  if (!depth.legs || depth.legs.length === 0) return '';
  const names = await readUnitNames(ql, depth.legs.flatMap((leg) => leg.units ?? []));
  const legs = depth.legs.map((leg) => `'${leg.scope}' in ${
    leg.units === null ? "the person's own units" : leg.units.map((unit) => names.get(unit) ?? unit).join(', ')}`);
  return ` A post's depth applies in the post's own unit: ${legs.join('; ')}.`;
}

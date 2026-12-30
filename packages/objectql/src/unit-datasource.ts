// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47276] Which datasource does a unit of work open on? The one answer every
 * part of the engine asks for: the two callback faces, the discrete
 * begin/commit/rollback trio, the unit a hook, a cascade, an `updateEach` or an
 * `increment` opens. Asked in two places with two answers, one of them would
 * open a unit that covers none of the writes the other sent into it.
 *
 * A unit covers ONE driver's connection (ADR-0119 D1), and a business write
 * that resolves to another driver is refused (`enforceTransactionOrigin`). So
 * the unit has to open where the deployment keeps its records. That is the
 * primary driver, unless `datasourceMapping` sends every object nothing else
 * places to another datasource, as `{ default: true, datasource: 'main' }`
 * does: then the records are in `main`, and a unit on the primary covers none.
 *
 * Three cases keep the primary, each because a unit elsewhere would take away
 * something that works there:
 *
 * - The declared datasource has no driver. The write says so by name.
 * - The deployment keeps some objects in the primary too: a rule names it, or
 *   an object does. Their units work, and no unit covers both. A write to the
 *   declared datasource inside a unit stays refused there. Where the primary
 *   has no transactions, a unit on it covers nothing and refuses nothing, so an
 *   object in any third datasource counts the same.
 * - The declared datasource's driver has no transactions and the primary's has.
 *   `engineCanRollBack` (`@objectstack/core`) asks the primary, so an atomic
 *   batch or a publish that it let through would run with no rollback and
 *   report one. A caller that is told the truth passes `told`: it asked for a
 *   throw (`require: true`), it reads `owned: false`, or it can use a short
 *   transaction.
 *
 * And a save that carries a receipt (`receiptOfSave`, `@objectstack/core`):
 * only a short unit stores one, and the caller was told by the primary that a
 * repeat of the save stores nothing (`engineStoresSaveOnce`). Where the declared
 * datasource would open an ordinary unit, a repeat would store the save twice,
 * so the unit stays on the primary and the write is refused.
 */

import { driverSupportsShortTransactions, driverSupportsTransactions } from '@objectstack/spec/data';
import type { IDataDriver } from '@objectstack/spec/contracts';
import type { ObjectQL } from './engine.js';
import { opensShortUnit } from './short-unit.js';

/** Where a unit opens: the registered name, and the driver. Both are absent on an engine without a primary. */
export interface UnitDatasource {
  readonly datasource: string | undefined;
  readonly driver: IDataDriver | undefined;
}

/** The `ObjectQL` members {@link unitDatasourceOf} reads. `ScopedContext` may hold an engine double without the routing ones. */
export interface UnitDatasourceHost {
  readonly defaultDriver?: ObjectQL['defaultDriver'];
  readonly drivers?: ObjectQL['drivers'];
  readonly datasourceMapping?: ObjectQL['datasourceMapping'];
  readonly _registry?: Pick<ObjectQL['_registry'], 'getAllObjects'> & { readonly revision?: number };
  resolveMappedDatasource?: ObjectQL['resolveMappedDatasource'];
}

/** The answer; the module header is its contract. */
export function unitDatasourceOf(owner: ObjectQL | UnitDatasourceHost, told = false, withReceipt = false): UnitDatasource {
  // The engine's own members are private to its class; the host names the ones read here.
  const engine = owner as unknown as UnitDatasourceHost;
  const name = engine.defaultDriver ?? undefined;
  const primary: UnitDatasource = { datasource: name, driver: name ? engine.drivers?.get(name) : undefined };
  const rules = engine.datasourceMapping;
  if (!rules?.length) return primary;
  // The empty name matches no object, so what answers is the rule for everything else.
  const declared = engine.resolveMappedDatasource?.('');
  if (!declared || isPrimary(declared, name)) return primary;
  const driver = engine.drivers?.get(declared);
  if (!driver) return primary;
  // A unit on a primary without transactions refuses nothing, so there every other datasource counts.
  const refusesNothing = !driverSupportsTransactions(primary.driver)
    && (driverSupportsTransactions(driver) || driverSupportsShortTransactions(driver));
  const worksThere = (datasource: string): boolean => isPrimary(datasource, name) || (refusesNothing && datasource !== declared);
  if (rules.some((rule) => worksThere(rule.datasource))) return primary;
  // On an object, `default` is what an object that names none has.
  if (engine._registry && [...datasourcesNamedIn(engine._registry)].some((datasource) => datasource !== 'default' && worksThere(datasource))) return primary;
  if (!told && !driverSupportsTransactions(driver) && driverSupportsTransactions(primary.driver)) return primary;
  if (withReceipt && !opensShortUnit(driver)) return primary;
  return { datasource: declared, driver };
}

/** `default` in a rule is the primary, which is registered under its driver's own name. */
const isPrimary = (datasource: string, name: string | undefined): boolean => datasource === 'default' || datasource === name;

const namedIn = new WeakMap<object, { readonly revision: number; readonly datasources: ReadonlySet<string> }>();

/**
 * The datasources the objects of `registry` name. Every hooked write asks where
 * a unit opens, and `getAllObjects` resolves every object, so the set is
 * remembered until the registry's `revision` moves. Nothing else is remembered:
 * the mapping, the primary and the drivers are read on each call.
 */
function datasourcesNamedIn(registry: NonNullable<UnitDatasourceHost['_registry']>): ReadonlySet<string> {
  const { revision } = registry;
  const known = namedIn.get(registry);
  if (known && known.revision === revision) return known.datasources;
  const datasources = new Set<string>();
  for (const { datasource } of registry.getAllObjects()) if (datasource) datasources.add(datasource);
  if (revision !== undefined) namedIn.set(registry, { revision, datasources });
  return datasources;
}

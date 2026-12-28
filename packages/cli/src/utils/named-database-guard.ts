// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46604] A one-shot command stops when the database an operator named is not
 * the one it would write to.
 *
 * `os migrate apply --database-url OTHER` reports OTHER. The runtime keeps the
 * objects a DEFAULT mapping rule covers there, but a rule that matches by name
 * outranks the URL, on purpose, and one of those can name everything
 * (`objectPattern: '*'`). Then OTHER holds none of the deployment's objects,
 * and the command would report one database and change another.
 *
 * Judged on `objectql:drivers-ready`: every driver is connected, the mapping is
 * installed (`AppPlugin` subscribed before this plugin did), and no table has
 * been synced. Judged on the DRIVERS the engine routes the objects to, never on
 * two URLs: one database can be spelled two ways, and a mapping can name the
 * database the operator named.
 */

import { isFederatedObject } from '@objectstack/core';
import { describeDriverConnection } from './connection-display.js';

/** `@objectstack/runtime`'s record of the operator's choice (`operator-named-database.ts`), read by service name. */
const OPERATOR_NAMED_DATABASE_SERVICE = 'operator-named-database';
/** `OBJECTQL_DRIVERS_READY_HOOK`, spelled here so that this module does not load the engine. */
const DRIVERS_READY_HOOK = 'objectql:drivers-ready';

interface RoutedDriver { config?: unknown }

interface GuardedEngine {
  getDefaultDriverName?: () => string | undefined;
  getDriverByName?: (name: string) => RoutedDriver | undefined;
  getDriverForObject?: (name: string) => RoutedDriver | undefined;
  registry?: { getAllObjects?: () => unknown[] };
}

/**
 * Why this run must stop, or `null`. `sameDatabase` answers for two drivers
 * (`distinctDatabaseDrivers`, `schema-migrate.ts`).
 */
export function namedDatabaseRefusal(
  engine: GuardedEngine,
  named: { opened: boolean },
  sameDatabase: (a: RoutedDriver, b: RoutedDriver) => boolean,
): string | null {
  const name = engine.getDefaultDriverName?.();
  const primary = name === undefined ? undefined : engine.getDriverByName?.(name);
  if (!primary) return null; // nothing opened: the boot reports that itself
  const at = (driver: RoutedDriver): string => describeDriverConnection(driver.config) ?? 'another database';
  if (!named.opened) {
    return `The database named on this run was not opened: a plugin of this project already registered its own `
      + `default driver (${at(primary)}), so this command would change that database. Nothing was written. `
      + 'Run it without --database-url / OS_DATABASE_URL.';
  }
  const others = new Set<RoutedDriver>();
  for (const object of (engine.registry?.getAllObjects?.() ?? []) as Array<{ name?: unknown }>) {
    if (typeof object?.name !== 'string' || isFederatedObject(object)) continue;
    let driver: RoutedDriver | undefined;
    try {
      driver = engine.getDriverForObject?.(object.name);
    } catch {
      continue; // routed to a datasource this boot did not connect: nothing is written there
    }
    if (!driver) continue;
    if (driver === primary || sameDatabase(driver, primary)) return null;
    others.add(driver);
  }
  if (others.size === 0) return null;
  return `The database named on this run (${at(primary)}) holds none of this project's objects: its datasourceMapping `
    + `rules place every one of them, by name, in ${[...others].map(at).join(', ')}. This command would report the `
    + 'first and change the second. Nothing was written. Run it without --database-url / OS_DATABASE_URL to work on '
    + 'the declared datasource, or change the rules.';
}

/** Registered LAST by `bootSchemaStack`, so that its handler runs after `AppPlugin`'s. */
export class NamedDatabaseGuardPlugin {
  name = 'com.objectstack.cli.named-database-guard';
  version = '1.0.0';

  constructor(private readonly sameDatabase: (a: RoutedDriver, b: RoutedDriver) => boolean) {}

  init = async (ctx: {
    getService: (name: string) => unknown;
    hook: (name: string, handler: (engine: unknown) => void) => void;
  }): Promise<void> => {
    ctx.hook(DRIVERS_READY_HOOK, (engine) => {
      let named: { opened: boolean } | undefined;
      try {
        named = ctx.getService(OPERATOR_NAMED_DATABASE_SERVICE) as { opened: boolean } | undefined;
      } catch {
        return; // no operator named this boot's database
      }
      if (!named || !engine) return;
      const refusal = namedDatabaseRefusal(engine as GuardedEngine, named, this.sameDatabase);
      if (refusal) throw new Error(refusal);
    });
  };
}

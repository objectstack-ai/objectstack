// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47290] The one database `os migrate organization-ownership` works on.
 *
 * The boot opens a primary, and the ceremony used to read and write there. Where
 * the project declares its default datasource by `host` and `port`, the primary
 * is the local SQLite file the boot falls back to, and every object is in the
 * declared server. So the ceremony takes the database the engine keeps the
 * objects in: its own SQL, the drift it drops columns by, the NOT NULL door and
 * the ledger all go to the driver {@link ceremonyDriverOf} answers, and
 * nothing is read from the primary beside it.
 *
 * Three setups:
 *
 *  - an operator named the database, or nothing is declared: the primary, as before;
 *  - the declaration is a `url` or a `filename`: one database, which the boot
 *    opens twice. The declared datasource's driver is taken, because the objects
 *    are bound to that one: the primary's knows no table to tighten or drop from;
 *  - the declaration is a host and a port: the declared server.
 */

import { isFederatedObject } from '@objectstack/core';
import { isSameDatabase } from './declared-default-database.js';
import { OrganizationOwnershipPlanRefusal } from './organization-ownership-plan.js';
import type { SchemaStack, SqlDriverLike } from './schema-migrate.js';

/** `OPERATOR_NAMED_DATABASE_SERVICE` (`@objectstack/runtime`, not exported): present when an operator named the primary. */
const OPERATOR_NAMED_DATABASE_SERVICE = 'operator-named-database';

type CeremonyStack = Pick<
  SchemaStack,
  'driver' | 'dbLabel' | 'declaredDefault' | 'drivers' | 'kernel' | 'telemetryDatabase' | 'allObjects'
  | 'driverOf' | 'detectManagedDrift' | 'applyMigrationEntries'
>;

/** The members of the engine these readings ask. */
interface RoutingEngine {
  resolveMappedDatasource?: (object: string) => string | null;
  getDriverByName?: (name: string) => unknown;
  getDriverForObject?: (object: string) => unknown;
}

function serviceOf(kernel: unknown, name: string): unknown {
  try {
    return (kernel as { getService?: (n: string) => unknown } | null)?.getService?.(name);
  } catch {
    return undefined;
  }
}

/** `OS_DATABASE_URL` in one sentence, for the refusals below. */
const NAME_THE_DATABASE = 'Or name the one database to run on in OS_DATABASE_URL (or --database-url).';

/**
 * The driver the ceremony reads and writes on, or `null` when the boot has no
 * SQL driver. `reportedDatabase` names its database.
 *
 * Throws when the declared default datasource has no SQL driver here (a
 * non-SQL one, or one declared with `active: false`): the rows are there, so
 * the local file the boot opened is no answer.
 */
export function ceremonyDriverOf(stack: CeremonyStack): SqlDriverLike | null {
  if (stack.declaredDefault) return stack.declaredDefault.driver;
  const engine = serviceOf(stack.kernel, 'objectql') as RoutingEngine | undefined;
  const home = engine?.resolveMappedDatasource?.('');
  if (typeof home !== 'string' || home === 'default' || serviceOf(stack.kernel, OPERATOR_NAMED_DATABASE_SERVICE) !== undefined) {
    return stack.driver;
  }
  const driver = engine?.getDriverByName?.(home) as SqlDriverLike | undefined;
  const planned = driver !== undefined && (stack.drivers ?? []).includes(driver);
  if (planned && isSameDatabase(stack.driver?.config, driver.config)) return driver;
  throw new OrganizationOwnershipPlanRefusal(
    'driver-unsupported',
    `The project's default datasource '${home}' holds this deployment's objects, and this run has no SQL connection to it: `
      + 'it is not an SQL database, or its declaration is not active. The ceremony supports SQLite, PostgreSQL and MySQL. '
      + `Nothing is read from the local file ${stack.dbLabel} in its place. ${NAME_THE_DATABASE}`,
  );
}

/**
 * On a declared default beside the local file, the objects that are in neither
 * that database nor its telemetry sibling. The ceremony certifies ONE database,
 * so it refuses when an object of its inventory is elsewhere (a
 * `datasourceMapping` rule keeps it there), before the first read. The other
 * objects are answered as a sentence for the plan's warnings, or `null`.
 *
 * Asked only on that setup: it is the one this command could not run on at all
 * until now. On a primary that holds the objects nothing changes.
 */
export function refuseObjectsKeptElsewhere(stack: CeremonyStack, inventoried: readonly string[]): string | null {
  const declared = stack.declaredDefault;
  if (!declared) return null;
  const engine = serviceOf(stack.kernel, 'objectql') as RoutingEngine | undefined;
  const mine = ceremonyDriversOf(stack);
  const isElsewhere = (object: string): boolean => {
    try {
      const driver = engine?.getDriverForObject?.(object);
      return driver !== undefined && !mine.has(driver);
    } catch {
      return true; // routed to a datasource with no live driver
    }
  };
  for (const object of inventoried) {
    if (!isElsewhere(object)) continue;
    throw new OrganizationOwnershipPlanRefusal(
      'unreadable-table',
      `${object} is not kept in ${declared.database}, the project's default datasource '${declared.datasource}': a datasourceMapping `
        + 'rule keeps it in another database. The ceremony plans, writes and certifies one database, so it does not plan part '
        + `of a deployment. Move ${object} into that database and take the rule out. ${NAME_THE_DATABASE}`,
      object,
    );
  }
  const known = new Set(inventoried);
  const others = (stack.allObjects() as Array<{ name?: unknown } | null>)
    .filter((o): o is { name: string } => typeof o?.name === 'string' && !known.has(o.name) && !isFederatedObject(o as never))
    .map((o) => o.name)
    .filter(isElsewhere)
    .sort();
  if (others.length === 0) return null;
  return `${others.length} object(s) are kept in another database than ${declared.database}, and this ceremony neither plans nor `
    + `changes them: ${others.join(', ')}.`;
}

/** The drivers the ceremony works on: {@link ceremonyDriverOf}'s, and the telemetry sibling's. */
function ceremonyDriversOf(stack: CeremonyStack): ReadonlySet<unknown> {
  return new Set<unknown>([ceremonyDriverOf(stack), ...(stack.telemetryDatabase ? [stack.drivers[1]] : [])]);
}

/**
 * The drift the ceremony drops columns by: the entries its own databases
 * reported. A datasource the boot connected beside them has tables of its own,
 * and an entry is matched by table name, so one of its tables would pass for the
 * planned one.
 */
export function ceremonyDriftOf(stack: CeremonyStack): Pick<SchemaStack, 'detectManagedDrift' | 'applyMigrationEntries'> {
  const mine = ceremonyDriversOf(stack);
  return {
    detectManagedDrift: async () => (await stack.detectManagedDrift()).filter((entry) => mine.has(stack.driverOf(entry))),
    applyMigrationEntries: (entries, opts) => stack.applyMigrationEntries(entries, opts),
  };
}

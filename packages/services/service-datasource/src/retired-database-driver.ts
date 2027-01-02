// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two database drivers the platform ships a config contract for and no
 * longer opens: MongoDB, and the in-memory (mingo) engine.
 *
 * ## Why the contract stays and the driver does not open
 *
 * A datasource stored before the retirement must still be listed and read, and
 * its credentials must still be withheld from that read, which is keyed by the
 * driver's canonical id. So both rows stay on the spec table's contract face
 * (`resolveDriverId`), the schema still parses them, and the refusal lives
 * where a database would be opened or a datasource is about to be written: the
 * two boot hosts, the shared driver factory, the connect path, and the
 * connection test, create and edit doors of `datasource-admin`.
 *
 * ## Why the sentences live here
 *
 * This is the lowest package that raises them. `@objectstack/runtime` depends
 * on it and re-exports the MongoDB half, and `@objectstack/cli` reads that, so
 * every door says one sentence. A host's refusal of the in-memory engine as a
 * BOOT store stays `retiredMemoryEngineMessage` in the runtime: its remedy is a
 * flag and a URL, where a datasource's is its `driver` and `config`.
 *
 * ⛔ Every refusal names a driver spelling, a datasource name or a URL scheme,
 * never a URL: these sentences reach the console and the boot log, and the URL
 * is where the credentials ride. None of them opens another database instead.
 */

import { resolveDriverId } from '@objectstack/spec/data';

/** How to move an app's data off MongoDB, step by step. */
export const MOVE_FROM_MONGODB_URL = 'https://objectstack.ai/docs/deployment/move-from-mongodb';

/**
 * Canonical ids with a config contract that no shared door opens. Derived
 * faces read this, so a third retirement is one entry and its sentence.
 */
export const RETIRED_DATABASE_DRIVER_IDS = ['mongodb', 'memory'] as const;

export type RetiredDatabaseDriverId = (typeof RETIRED_DATABASE_DRIVER_IDS)[number];

/** The retired driver this spelling names on the contract face, or `undefined`. */
export function retiredDatabaseDriverOf(spelling: unknown): RetiredDatabaseDriverId | undefined {
  const id = resolveDriverId(spelling);
  return RETIRED_DATABASE_DRIVER_IDS.find((retired) => retired === id);
}

/** Does this spelling (`mongodb`, or the older `mongo`) name MongoDB? */
export function namesRetiredMongodbDriver(spelling: unknown): boolean {
  return retiredDatabaseDriverOf(spelling) === 'mongodb';
}

/**
 * The refusal every door gives MongoDB. `selection` names what was written, in
 * the door's own vocabulary (`OS_DATABASE_DRIVER "mongodb"`, `An
 * OS_DATABASE_URL with the "mongodb://" scheme`, `Datasource 'orders'`).
 */
export function retiredMongodbDriverMessage(selection: string): string {
  return (
    `${selection} selects MongoDB, which ObjectStack no longer supports (removed in 19.2). ` +
    `Use PostgreSQL or MySQL instead. Nothing was opened in its place, and your data in MongoDB is untouched. ` +
    `To move the data first, follow ${MOVE_FROM_MONGODB_URL}`
  );
}

/** The refusal of the in-memory engine as a datasource of its own. */
function retiredMemoryDatasourceMessage(selection: string): string {
  return (
    `${selection} selects the in-memory (mingo) driver, which ObjectStack no longer supports (removed in 19.2). ` +
    `Use SQLite instead: \`driver: 'sqlite'\` with \`config: { filename: ':memory:' }\` for a database that is ` +
    `empty at every start, or a file path as \`filename\` to keep the data. Nothing was opened in its place.`
  );
}

const DATASOURCE_MESSAGES: Readonly<Record<RetiredDatabaseDriverId, (selection: string) => string>> = {
  mongodb: retiredMongodbDriverMessage,
  memory: retiredMemoryDatasourceMessage,
};

/** What replaces each driver, in the few words a one-line refusal has room for. */
const REPLACEMENTS: Readonly<Record<RetiredDatabaseDriverId, string>> = {
  mongodb: 'PostgreSQL or MySQL',
  memory: "SQLite with the filename ':memory:'",
};

/**
 * Why a datasource on this driver is not opened, or `undefined` when its driver
 * is not a retired one. An id with no contract (a plugin's driver) is not ours
 * to judge.
 */
export function retiredDatasourceDriverMessage(ds: { name?: string; driver: unknown }): string | undefined {
  const id = retiredDatabaseDriverOf(ds.driver);
  if (!id) return undefined;
  const subject = ds.name ? `Datasource '${ds.name}' (driver: ${String(ds.driver)})` : `The driver '${String(ds.driver)}'`;
  return DATASOURCE_MESSAGES[id](subject);
}

/** The one-line form of the same refusal, for a door that shows a line and keeps the rest as a hint. */
export function retiredDriverLine(driver: unknown): string | undefined {
  const id = retiredDatabaseDriverOf(driver);
  return id ? `Driver '${String(driver)}' is no longer supported. Use ${REPLACEMENTS[id]}.` : undefined;
}

/**
 * The connect failure of a datasource on a retired driver. Typed so the
 * fail-fast sentence can end on the move rather than on "until it is
 * reachable", which this datasource will never be.
 */
export class RetiredDatabaseDriverError extends Error {
  readonly driverType: RetiredDatabaseDriverId;
  constructor(driverType: RetiredDatabaseDriverId, message: string) {
    super(message);
    this.name = 'RetiredDatabaseDriverError';
    this.driverType = driverType;
  }
}

/** {@link retiredDatasourceDriverMessage} as the error to throw or record. */
export function retiredDatasourceDriverError(
  ds: { name?: string; driver: unknown },
): RetiredDatabaseDriverError | undefined {
  const id = retiredDatabaseDriverOf(ds.driver);
  const message = retiredDatasourceDriverMessage(ds);
  return id && message ? new RetiredDatabaseDriverError(id, message) : undefined;
}

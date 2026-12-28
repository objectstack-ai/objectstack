// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46605] The name a PostgreSQL server knows a time zone by.
 *
 * A zone can have an old name and a new one (`Asia/Calcutta`, `Asia/Kolkata`).
 * The engine sends a zoned date bucket down as the runtime's resolved name
 * (`DriverAggregateQuery.timezone`, ADR-0053 Phase 2 D2 as amended), and Node
 * resolves to the OLD name for a good number of zones. Which names the server
 * takes is a matter of its own tz data, and neither spelling is on every
 * server:
 *
 *  - Debian 13 ships the old names in a separate package (`tzdata-legacy`) that
 *    the `postgres` images do not install, so `postgres:17` has `Asia/Kolkata`
 *    and `Europe/Kyiv` and answers the old names `22023`, not recognized;
 *  - `postgres:14.4`, whose tz data is older than the renaming, has
 *    `Europe/Kiev` and not `Europe/Kyiv`.
 *
 * So the server is asked for its names, once per `connect()` (and by the first
 * zoned bucket of a driver nobody connected), and the statement binds the one
 * it knows. The zone is still judged by the runtime alone: a server name stands
 * for the resolved name only when the runtime resolves it to that same name, so
 * the bucket is the one the in-memory path answers.
 */

import type { Knex } from 'knex';

interface ServerZoneNames {
  /** The server's names, lower-cased: PostgreSQL reads a zone name in any case. */
  readonly known: ReadonlySet<string>;
  readonly names: readonly string[];
  /** Runtime-resolved name → a server name for it; built on the first name the server lacks. */
  byResolved?: ReadonlyMap<string, string>;
}

/** One server per driver, so per knex. */
const zoneNamesByKnex = new WeakMap<object, ServerZoneNames>();

/** Did the server itself refuse the statement? A lost or cancelled one (SQLSTATE class 08, 57) is no answer. */
function refusedByServer(error: unknown): boolean {
  const { severity, code } = (error ?? {}) as { severity?: unknown; code?: unknown };
  return typeof severity === 'string' && typeof code === 'string' && !/^(08|57)/.test(code);
}

/** Have this server's zone names been read? */
export function pgZoneNamesRead(knex: Knex): boolean {
  return zoneNamesByKnex.has(knex);
}

/**
 * Ask the server for its zone names, on the caller's transaction when there is
 * one (a second connection could be a wait for the pool), in a savepoint so a
 * refusal does not end it. A server that has no such view has answered: every
 * zone is then sent as the engine spelled it. Any other failure is thrown.
 */
export async function readPgZoneNames(knex: Knex, transaction?: Knex.Transaction): Promise<void> {
  const sql = 'select name from pg_catalog.pg_timezone_names order by name';
  let rows: ReadonlyArray<{ name: string }> = [];
  try {
    const result = transaction === undefined
      ? await knex.raw(sql)
      : await transaction.transaction((savepoint) => savepoint.raw(sql));
    rows = result.rows;
  } catch (error) {
    if (!refusedByServer(error)) throw error;
  }
  const names = rows.map((row) => row.name);
  zoneNamesByKnex.set(knex, { names, known: new Set(names.map((name) => name.toLowerCase())) });
}

function resolvedName(zone: string): string | undefined {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return undefined; // `posixrules`, `Factory`, `posix/…`: names only the server has.
  }
}

/**
 * The name to bind for `zone`, a name the runtime resolves to itself: `zone`
 * where the server knows it, else the server's other name for the same zone.
 * `zone` again where the server has neither, or was not read: PostgreSQL then
 * refuses the name, and nothing is read as another zone.
 */
export function pgZoneName(knex: Knex, zone: string): string {
  const server = zoneNamesByKnex.get(knex);
  if (server === undefined || server.known.has(zone.toLowerCase())) return zone;
  if (server.byResolved === undefined) {
    const byResolved = new Map<string, string>();
    for (const name of server.names) {
      const resolved = resolvedName(name);
      if (resolved !== undefined && !byResolved.has(resolved)) byResolved.set(resolved, name);
    }
    server.byResolved = byResolved;
  }
  return server.byResolved.get(zone) ?? zone;
}

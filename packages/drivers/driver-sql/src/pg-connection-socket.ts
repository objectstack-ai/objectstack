// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The socket a PostgreSQL-family connection attempt runs on.
 *
 * It is the plain TCP socket `pg` would build for itself, handed over through
 * `pg`'s own `stream` option, with two rules added:
 *
 *  - it has an error listener from the moment it exists, so a connection
 *    attempt that fails, at whatever step, is reported by the attempt itself
 *    and by nothing else. `pg` adds its own listeners once the attempt is
 *    under way; this one hides nothing from them;
 *  - it connects only to a port that is a whole number from 1 to 65535. This
 *    is the last place every spelling of the port has been resolved: the
 *    discrete `port`, a port in the URL, a `?port=` parameter, `PGPORT`, and
 *    the default. A unix socket path carries no port and is not judged.
 *
 * TLS is unchanged: `pg` upgrades this socket as it upgrades its own.
 */

import { Socket } from 'node:net';

class PostgresConnectionSocket extends Socket {
  constructor() {
    super();
    this.on('error', () => {});
  }

  /** `pg` calls `connect(port, host)`, or `connect(path)` for a unix socket. */
  override connect(...args: any[]): this {
    const [port, host] = args;
    if (typeof host === 'string' && !(Number.isInteger(port) && port >= 1 && port <= 65535)) {
      throw new RangeError(
        `The database port must be a whole number from 1 to 65535, got ${String(port)}. ` +
          'Correct `port` in the connection settings, or the port in the connection URL.',
      );
    }
    return (super.connect as (...a: any[]) => this)(...args);
  }
}

/**
 * `connection` with that socket as its `stream`. A host that brings its own
 * `stream` keeps it, and a function-valued connection is left alone: the host
 * builds each connection itself.
 */
export function withPostgresConnectionSocket(connection: unknown): unknown {
  if (!connection || typeof connection !== 'object') return connection;
  if ((connection as { stream?: unknown }).stream !== undefined) return connection;
  return { ...connection, stream: () => new PostgresConnectionSocket() };
}

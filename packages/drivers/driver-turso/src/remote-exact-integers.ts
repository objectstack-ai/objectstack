// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43784] A 64-bit integer read from the remote database without rounding.
 *
 * `@libsql/client` answers an integer in the form its `intMode` names, fixed
 * when the client is created. The default, `'number'`, throws a `RangeError`
 * on an integer outside the safe range, so one record keyed past 2^53 failed
 * every list that held it, and an update by its id wrote the row and then
 * failed on the read-back.
 *
 * The client this driver creates asks for `'bigint'`, and this wrapper hands
 * each one on by the local face's rule (`integerTextAsRead`): a number inside
 * the safe range, its own digits as text outside it. It wraps the client and
 * not the transport's statements, because the storage backfills, `reclaimSpace`
 * and a host holding `getLibsqlClient()` call the client directly, and none of
 * them expects a `bigint`.
 *
 * A client the host supplies is wrapped for the transport's own use. Its
 * `intMode` can be neither read nor changed, so one left on the default still
 * throws on such a read.
 */

import type { Client, ResultSet, Row } from '@libsql/client';
import { integerTextAsRead } from '@objectstack/driver-sql';

/** The members of a client or a transaction that answer result sets. */
const ANSWERS_ROWS: ReadonlySet<PropertyKey> = new Set(['execute', 'batch', 'migrate']);

/** `client`, with no `bigint` in any row it answers. */
export function withExactIntegers(client: Client): Client {
  return wrapped(client);
}

function wrapped<T extends object>(target: T): T {
  return new Proxy(target, {
    get(_target, key) {
      // Read from and called on the target: the clients keep their state in private fields.
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== 'function') return member;
      if (ANSWERS_ROWS.has(key)) {
        return async (...args: unknown[]) => {
          const answer: unknown = await Reflect.apply(member, target, args);
          for (const result of Array.isArray(answer) ? answer : [answer]) presentRows(result as ResultSet | undefined);
          return answer;
        };
      }
      if (key === 'transaction') return async (...args: unknown[]) => wrapped((await Reflect.apply(member, target, args)) as object);
      return member.bind(target);
    },
  });
}

function presentRows(result: ResultSet | undefined): void {
  const rows = result?.rows;
  if (!Array.isArray(rows)) return;
  for (let i = 0; i < rows.length; i += 1) rows[i] = presentRow(rows[i]!, result!.columns);
}

/**
 * The row itself when it holds no `bigint`. A new one otherwise, in the client's
 * own shape: its cells by position are read-only, and hidden from enumeration.
 */
function presentRow(row: Row, columns: readonly string[]): Row {
  let holdsBigint = false;
  for (let i = 0; i < row.length && !holdsBigint; i += 1) holdsBigint = typeof row[i] === 'bigint';
  if (!holdsBigint) return row;
  const presented = Object.defineProperty({}, 'length', { value: row.length }) as Row;
  for (let i = 0; i < row.length; i += 1) {
    const cell = row[i];
    const value = typeof cell === 'bigint' ? integerTextAsRead(String(cell)) : cell;
    Object.defineProperty(presented, i, { value });
    const column = columns[i]!;
    // Two columns of one name: the first keeps it, as in the client.
    if (!Object.prototype.hasOwnProperty.call(presented, column)) {
      Object.defineProperty(presented, column, { value, enumerable: true, configurable: true, writable: true });
    }
  }
  return presented;
}

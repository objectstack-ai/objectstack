// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How a failed search reaches its caller: as a coded refusal, never as an
 * empty answer.
 *
 * The knowledge service serves an adapter error as a refusal only when it
 * carries an ADR-0112 `code` and an HTTP `status`; any other throw is logged
 * and the source skipped, so the caller is answered as if the source held
 * nothing. A `pg` error carries neither — a PostgreSQL error's `code` is its
 * SQLSTATE (`57014`), a pool's wait timeout carries no code at all — so before
 * this module a busy database read as "no passage matches".
 *
 * {@link searchRefusalOf} turns every error of the store's database met during
 * a search into one, judged by the SQLSTATE and never by the server's message
 * (which `lc_messages` translates):
 *
 * | What failed | Code | Status |
 * |:--|:--|:--|
 * | the statement was stopped (`57014`: the store's `statement_timeout`, or a cancel) | `TIMEOUT` | 504 |
 * | the database has no capacity (class `53`: `too_many_connections`, out of memory, disk full) | `SERVICE_UNAVAILABLE` | 503 |
 * | no connection (class `08`, `57P01`–`57P05`, a socket error, or no SQLSTATE: the pool's wait timed out, the connection ended) | `SERVICE_UNAVAILABLE` | 503 |
 * | any other SQLSTATE | `DATABASE_ERROR` | 500 |
 *
 * The message is one sentence a search caller may read, with no driver text;
 * the driver's text and what to change are operator text, in `remedy`, which
 * the knowledge service logs. An error that already carries a code (the
 * adapter's own refusals) is passed on as it is, and so is one that is not the
 * database's (the embedder's, say).
 */

/** Marks an error thrown by the store's `pg` pool or one of its connections (see {@link storeError}). */
const STORE_ERROR = Symbol.for('objectstack.knowledge-pgvector.store-error');

/** PostgreSQL's SQLSTATE `query_canceled`: `statement_timeout`, or a cancel request. */
export const QUERY_CANCELED = '57014';

/**
 * Marks `err` as one the store's database connection threw, and answers it.
 * The error itself is unchanged (no message, code or enumerable key is
 * touched), so every other reader of it reads what `pg` threw.
 */
export function storeError(err: unknown): unknown {
  if (err !== null && typeof err === 'object' && !Object.prototype.hasOwnProperty.call(err, STORE_ERROR)) {
    try {
      Object.defineProperty(err, STORE_ERROR, { value: true, enumerable: false });
    } catch {
      // A frozen error stays unmarked; one with a SQLSTATE is still judged by it.
    }
  }
  return err;
}

/** What the refusal's operator text says about the store's limits. */
export interface SearchLimits {
  /** The store's `statement_timeout` for a search statement, in milliseconds. */
  statementTimeoutMs: number;
}

/**
 * The error a search throws for `err`: a coded refusal when `err` is an
 * uncoded failure of the store's database, else `err` as it is.
 */
export function searchRefusalOf(err: unknown, sourceId: string, limits: SearchLimits): unknown {
  if (isCoded(err)) return err;
  const sqlstate = sqlStateOf(err);
  if (sqlstate === undefined && !isMarked(err) && !isSocketError(err)) return err;

  const driver = driverText(err, sqlstate);
  const refuse = (code: string, status: number, message: string, remedy: string): Error =>
    Object.assign(new Error(`Knowledge source '${sourceId}' was not searched: ${message}`), {
      code,
      status,
      remedy: `${driver} ${remedy}`,
      cause: err,
    });

  if (sqlstate === QUERY_CANCELED) {
    return refuse(
      'TIMEOUT',
      504,
      'the knowledge store (pgvector) did not answer in time.',
      `The store limits each search statement to ${limits.statementTimeoutMs} ms (PostgreSQL's statement_timeout, ` +
        "set with SET LOCAL in the statement's own transaction), or the statement was cancelled. If searches this " +
        'large are expected to take longer, raise OS_KNOWLEDGE_STATEMENT_TIMEOUT_MS (or the plugin option ' +
        '`statementTimeoutMs`); if many searches time out at once, the database is saturated.',
    );
  }
  if (sqlstate !== undefined && sqlstate.startsWith('53')) {
    return refuse(
      'SERVICE_UNAVAILABLE',
      503,
      'the knowledge store (pgvector) is busy and has no capacity for this search now.',
      "The database refused for lack of resources. When it is too_many_connections, every replica's pools together " +
        "(OS_DATABASE_POOL_MAX and OS_KNOWLEDGE_POOL_MAX, each per replica) open more connections than the server's " +
        'max_connections allows: lower them, or raise max_connections.',
    );
  }
  if (sqlstate === undefined || sqlstate.startsWith('08') || /^57P0[1-5]$/.test(sqlstate)) {
    return refuse(
      'SERVICE_UNAVAILABLE',
      503,
      'the knowledge store (pgvector) had no database connection for this search.',
      "Every connection of the store's pool stayed busy for as long as a search waits for one, or the database could " +
        'not be reached. Under load, raise the pool (OS_KNOWLEDGE_POOL_MAX, or the plugin option `poolMax`) within ' +
        "the database's max_connections; otherwise check that the database is up and reachable.",
    );
  }
  return refuse(
    'DATABASE_ERROR',
    500,
    'the knowledge store (pgvector) failed with a database error.',
    'Read the SQLSTATE above; a repeated error is a defect of the store or of its database.',
  );
}

/** An ADR-0112 refusal: a SCREAMING_SNAKE `code` and an HTTP error `status` (the knowledge service's own test). */
function isCoded(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return false;
  const { code, status } = err as { code?: unknown; status?: unknown };
  return (
    typeof code === 'string' &&
    /^[A-Z][A-Z0-9_]*$/.test(code) &&
    typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 400 &&
    status <= 599
  );
}

/** The SQLSTATE a PostgreSQL error carries (`pg`'s `DatabaseError.code`): five digits or upper-case letters. */
function sqlStateOf(err: unknown): string | undefined {
  if (err === null || typeof err !== 'object') return undefined;
  const { code, severity } = err as { code?: unknown; severity?: unknown };
  if (typeof code !== 'string' || !/^[0-9A-Z]{5}$/.test(code)) return undefined;
  // A five-letter word is not a SQLSTATE unless the server sent it: its
  // errors carry a severity. Every SQLSTATE class but the `P`, `X`, `H`, `F`
  // ones starts with a digit.
  return /^[0-9]/.test(code) || typeof severity === 'string' ? code : undefined;
}

function isMarked(err: unknown): boolean {
  return err !== null && typeof err === 'object' && (err as Record<symbol, unknown>)[STORE_ERROR] === true;
}

/** A Node socket error (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, …): the database could not be reached. */
function isSocketError(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return false;
  const { code, syscall } = err as { code?: unknown; syscall?: unknown };
  return typeof code === 'string' && /^E[A-Z]+$/.test(code) && typeof syscall === 'string';
}

/** The driver's text, for the operator: its SQLSTATE when it has one, and its message. */
function driverText(err: unknown, sqlstate: string | undefined): string {
  const message = err instanceof Error ? err.message : String(err);
  return sqlstate === undefined ? `The driver answered: ${message}.` : `PostgreSQL answered ${sqlstate}: ${message}.`;
}

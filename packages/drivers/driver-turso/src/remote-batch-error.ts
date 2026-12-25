// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44126] A statement refused inside a libSQL batch, answered with the error
 * the same statement gives on its own.
 *
 * `@libsql/client` 0.18.0 wraps such a refusal in `LibsqlBatchError`: the same
 * `code`, `extendedCode`, `rawCode` and `cause`, but another `name`, a
 * `statementIndex`, and the code written into the message twice
 * (`SQLITE_CONSTRAINT: SQLITE_CONSTRAINT: …`). A row write and its read-back
 * travel as one batch because of the round trip, which is not something the
 * caller asked for, so the caller must not be able to tell from the error.
 *
 * Its parent class is `LibsqlError`, the class of the error `execute` throws,
 * and the original is rebuilt through that. The class is reached from the error
 * and not imported: importing `@libsql/client` by value loads its native
 * engine, which the remote face does without, and a client the host supplies
 * may come from another copy of the package.
 *
 * Every other error is handed back as it is: a refused `BEGIN` or `COMMIT`, a
 * parse error, a lost connection and a timeout are never wrapped.
 */
export function asSingleStatementError(error: unknown): unknown {
  if (!isLibsqlBatchError(error)) return error;
  const LibsqlErrorClass = Object.getPrototypeOf(error.constructor) as LibsqlErrorConstructor;
  return new LibsqlErrorClass(withoutCode(withoutCode(error.message, error.code), error.code), error.code, error.extendedCode, error.rawCode, error.cause);
}

/**
 * [#44244] The place of the refused statement in its batch, or `undefined` when
 * the error names none: a lost connection, a timeout, a refused `BEGIN`.
 */
export function failedStatementIndex(error: unknown): number | undefined {
  return isLibsqlBatchError(error) ? error.statementIndex : undefined;
}

interface LibsqlBatchErrorLike extends Error {
  code?: string;
  extendedCode?: string;
  rawCode?: number;
  statementIndex: number;
  cause?: unknown;
}

/** `LibsqlError`'s own constructor: it puts `code` in front of the message. */
type LibsqlErrorConstructor = new (
  message: string,
  code?: string,
  extendedCode?: string,
  rawCode?: number,
  cause?: unknown,
) => Error;

function isLibsqlBatchError(error: unknown): error is LibsqlBatchErrorLike {
  return error instanceof Error && error.name === 'LibsqlBatchError' && typeof (error as Partial<LibsqlBatchErrorLike>).statementIndex === 'number';
}

function withoutCode(message: string, code: string | undefined): string {
  const prefix = `${code}: `;
  return code !== undefined && message.startsWith(prefix) ? message.slice(prefix.length) : message;
}

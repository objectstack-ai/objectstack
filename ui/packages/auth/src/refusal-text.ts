/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The text a refused auth request shows: the host's sentence for the refusal's
 * `CODE:cause` (`details.cause`, objectstack#32432), else for its `code`, else
 * the server's message. The server tells a client to branch on `code` and
 * `details.cause`, never on the message, so the message is only the fallback.
 *
 * Shared by this package's forms, whose `errorMessages` props are this kind of
 * map, and by the console's own password pages (objectstack#43177).
 */
export function refusalText(error: Error, errorMessages: Record<string, string> | undefined): string {
  return refusalSentence(error, errorMessages) ?? error.message;
}

/**
 * The host's sentence alone, or `undefined` when the map has none for this
 * refusal, for a caller whose fallback is not the server's message.
 */
export function refusalSentence(
  error: unknown,
  errorMessages: Record<string, string> | undefined,
): string | undefined {
  const { code, details } = (error ?? {}) as { code?: string; details?: { cause?: unknown } };
  const cause = typeof details?.cause === 'string' && details.cause !== '' ? details.cause : undefined;
  return (
    (code && cause && errorMessages?.[`${code}:${cause}`]) ||
    (code && errorMessages?.[code]) ||
    undefined
  );
}

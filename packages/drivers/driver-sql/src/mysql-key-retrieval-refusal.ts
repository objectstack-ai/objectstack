// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `mysql2` refuses to sign in a `caching_sha2_password` user (the default since
 * MySQL 8) over a connection without TLS: it would have to ask the server for
 * its public key, and nothing proves that the key is the server's own. The
 * refusal is right and stays. Its text names options of the client's
 * constructor, which nobody who writes a connection URL or a datasource sees.
 *
 * A server that remembers the user's last sign-in asks for no key, unless the
 * password is another one. So the refusal also answers a wrong password, and
 * only a connection that can send the password tells the two apart.
 *
 * This text says what to write in each of the two, TLS first. The driver never
 * sets `allowPublicKeyRetrieval` by itself.
 */

/** The `code` of `mysql2`'s refusal, only compared with here. */
const KEY_RETRIEVAL_REFUSED = 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED';

/** `error` itself, or, for that refusal, an error of the same `code` that says what to write and where. */
export function explainMysqlKeyRetrievalRefusal(error: unknown): unknown {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  if (code !== KEY_RETRIEVAL_REFUSED) return error;
  const plugin = /using (\w+)/.exec(String((error as Error).message))?.[1] ?? 'caching_sha2_password';
  return Object.assign(
    new Error(
      `This MySQL user signs in with \`${plugin}\`, which needs a connection with TLS, and this connection has none. ` +
        'The password may be wrong too: without TLS, MySQL gives a wrong password this same answer. ' +
        'Turn on TLS: add `?ssl={"rejectUnauthorized":true}` to the connection URL, or set `ssl: true` in the ' +
        "datasource's `config`. Only on a network you trust, you can do without TLS: add " +
        '`?allowPublicKeyRetrieval=true` to the connection URL, or set `allowPublicKeyRetrieval: true` in the ' +
        "datasource's `config`. Anyone on the network path can then offer a key of their own and read the password. " +
        'In a URL that already has a parameter, write `&` instead of `?`.',
    ),
    // The client's own code, handed on: it is not one of the platform's.
    { code, cause: error },
  );
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `caching_sha2_password` user, the default since MySQL 8, over a connection
 * without TLS: the driver still refuses it, and says what to write and where.
 *
 * - §1, no server: the text, and which errors it leaves alone.
 * - §2, live MySQL only: each thing the text says to write connects.
 *
 *   OS_TEST_MYSQL_URL=mysql://root:root@127.0.0.1:3306/conformance \
 *     pnpm --filter @objectstack/driver-sql exec vitest run sql-driver-46616-mysql-key-retrieval
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from './index.js';
import { explainMysqlKeyRetrievalRefusal } from './mysql-key-retrieval-refusal.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const CODE = 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED';

describe('§1 — the text of the refusal', () => {
  it('says the password may be wrong, then names TLS, then the option, each for a URL and for a datasource, and keeps the code and the cause', () => {
    const refusal = Object.assign(new Error('Server requested authentication using sha256_password, which needs …'), { code: CODE });
    const said = explainMysqlKeyRetrievalRefusal(refusal) as Error & { code: string; cause: unknown };
    expect([said.code, said.cause]).toEqual([CODE, refusal]);
    const at = ['`sha256_password`', 'password may be wrong', '`?ssl={"rejectUnauthorized":true}`', '`ssl: true`', '`?allowPublicKeyRetrieval=true`',
      '`allowPublicKeyRetrieval: true`', 'read the password', '`&` instead of `?`'].map((part) => said.message.indexOf(part));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('hands every other error on as it is', () => {
    for (const other of [Object.assign(new Error('x'), { code: 'ER_ACCESS_DENIED_ERROR' }), 'text', undefined, null]) {
      expect(explainMysqlKeyRetrievalRefusal(other)).toBe(other);
    }
  });
});

function measure(cell: DialectCell): void {
  describe(`§2 — a caching_sha2_password user on the server (${cell.label})`, () => {
    const USER = 'os46616_sha2';
    let root: SqlDriver;
    const connectAs = async (query: string, password = 'pw'): Promise<unknown> => {
      const url = new URL((cell.config() as { connection: string }).connection);
      url.username = USER;
      url.password = password;
      const driver = new SqlDriver({ client: 'mysql2', connection: `${url}${query}` });
      try {
        await driver.connect();
        return 'connected';
      } catch (error) {
        return error;
      } finally {
        await driver.disconnect();
      }
    };

    beforeAll(async () => {
      root = new SqlDriver(cell.config());
      await root.connect();
      await root.execute(`drop user if exists '${USER}'@'%'`);
      await root.execute(`create user '${USER}'@'%' identified with caching_sha2_password by 'pw'`);
      await root.execute(`grant all on *.* to '${USER}'@'%'`);
    });
    // The server remembers a full sign-in, and asks for no key after one. Setting the
    // password forgets this one user; `flush privileges` would forget every user, the
    // one the other files sign in with included.
    beforeEach(() => root.execute(`alter user '${USER}'@'%' identified with caching_sha2_password by 'pw'`));
    afterAll(async () => {
      await root.execute(`drop user if exists '${USER}'@'%'`);
      await root.disconnect();
    });

    it('is refused with the text, and nothing is switched on for it', async () => {
      const error = (await connectAs('')) as Error & { code: string };
      expect(error.code).toBe(CODE);
      expect(error.message).toContain('`caching_sha2_password`');
      expect(error.message).toContain('Turn on TLS');
    });

    it('answers a wrong password with that refusal where the right one signs in, and the text says it may be wrong', async () => {
      // After one full sign-in the server remembers the right password and asks for no key.
      expect(await connectAs('?allowPublicKeyRetrieval=true')).toBe('connected');
      expect(await connectAs('')).toBe('connected');
      const error = (await connectAs('', 'not-pw')) as Error & { code: string };
      expect(error.code).toBe(CODE);
      expect(error.message).toContain('password may be wrong');
    });

    it('connects with the option the text names', async () => {
      expect(await connectAs('?allowPublicKeyRetrieval=true')).toBe('connected');
    });

    it('reaches TLS with the parameter the text names', async () => {
      // This server made its own certificate, so the check of it is what answers.
      expect(await connectAs('?ssl={"rejectUnauthorized":true}')).toMatchObject({ code: 'HANDSHAKE_SSL_ERROR' });
      expect(await connectAs('?ssl={"rejectUnauthorized":false}')).toBe('connected');
    });
  });
}

for (const cell of DIALECT_CELLS) {
  if (cell.id !== 'mysql') continue;
  declareDialectCell(cell, 'a caching_sha2_password sign-in without TLS', measure);
}

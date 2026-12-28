// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43192 — MySQL refuses an index for two reasons, and the driver's message
 * names the one that applies: a column of the key has no length, or the key is
 * too long. The second gives the bytes per column and the limit.
 *
 * On SQLite the refusal is handed to the message builder as mysql2 shapes it;
 * on live MySQL (`OS_TEST_MYSQL_URL`) the server itself refuses.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '../src/index.js';
import { keyTooLongMessage, mysqlKeyByteLimit } from './mysql-key-length.js';
import { MYSQL_CELL, dialectCell, declareDialectCell } from './live-dialect-matrix.testkit.js';

const TOO_LONG = {
  code: 'ER_TOO_LONG_KEY',
  errno: 1071,
  sqlMessage: 'Specified key was too long; max key length is 3072 bytes',
};
const NO_LENGTH = { code: 'ER_BLOB_KEY_WITHOUT_LENGTH', errno: 1170 };

const TABLE = 'os43192_amendment';
/** `sys_audit_amendment` as it was: every column bounded, 769 characters together. */
const amendment = (columns: string[]) => ({
  name: TABLE,
  fields: {
    sealed_object: { type: 'text', maxLength: 255 },
    chain_key: { type: 'text', maxLength: 259 },
    kind: { type: 'select', options: ['redaction', 'expiry'] },
    seen_at: { type: 'datetime' },
  },
  indexes: [{ fields: columns, unique: false }],
});
const KEY = ['sealed_object', 'chain_key', 'kind'];

const explain = (driver: SqlDriver, columns: string[], cause: unknown, table = TABLE): Promise<string | null> =>
  (driver as any).explainUnkeyableTextColumn(table, 'idx_x', columns, cause);

describe('the refusal of a key that is too long (#43192)', () => {
  let driver: SqlDriver;
  afterEach(async () => {
    await driver?.disconnect().catch(() => {});
  });
  const boot = async (object: any) => {
    driver = new SqlDriver(dialectCell('sqlite').config());
    await driver.initObjects([object]);
  };

  it('gives the bytes per column, their sum and the limit, and does not ask for a length', async () => {
    await boot(amendment(KEY));
    const message = (await explain(driver, KEY, TOO_LONG)) ?? '';
    for (const n of ['3076', '3072', '1020', '1036']) expect(message).toContain(n);
    for (const c of KEY) expect(message).toContain(`"${c}"`);
    expect(message).not.toMatch(/declares no `maxLength`/);
    expect(message).not.toMatch(/stored as TEXT/);
  });

  it('counts the text columns and names the type of any other', async () => {
    await boot(amendment(KEY));
    const message = (await explain(driver, [...KEY, 'seen_at'], TOO_LONG)) ?? '';
    expect(message).toContain('3076');
    expect(message).toMatch(/"seen_at" \(\w+/);
  });

  it('falls back to the declared widths when the table cannot be read', async () => {
    await boot(amendment(KEY));
    const { knex } = driver as any;
    (driver as any).knex = Object.assign(() => ({ columnInfo: () => Promise.reject(new Error('gone')) }), { raw: knex.raw.bind(knex) });
    const message = (await explain(driver, [...KEY, 'id'], TOO_LONG)) ?? '';
    (driver as any).knex = knex;
    expect(message).toContain('4096'); // 255 + 259 + 255 + the 255 of `id`, at 4 bytes
  });

  it('a single bound no key can hold is a key too long as well, not a missing length', async () => {
    await boot({ name: TABLE, fields: { token: { type: 'text', maxLength: 1024 } }, indexes: [{ fields: ['token'], unique: false }] });
    const message = (await explain(driver, ['token'], NO_LENGTH)) ?? '';
    for (const n of ['maxLength: 1024', '4096', '3072']) expect(message).toContain(n);
    expect(message).not.toMatch(/declares no `maxLength`/);
  });

  it('a column with no length is still told so, and only that', async () => {
    await boot({ name: TABLE, fields: { token: { type: 'text' } }, indexes: [{ fields: ['token'], unique: false }] });
    const message = (await explain(driver, ['token'], NO_LENGTH)) ?? '';
    expect(message).toMatch(/declares no `maxLength`/);
    expect(message).not.toMatch(/wider than|too long/);
  });

  it('one of each in a key: both are named, each with its own cause', async () => {
    await boot({
      name: TABLE,
      fields: { token: { type: 'text', maxLength: 1024 }, note: { type: 'text' } },
      indexes: [{ fields: ['token', 'note'], unique: false }],
    });
    const message = (await explain(driver, ['token', 'note'], NO_LENGTH)) ?? '';
    expect(message).toMatch(/"token" \(declares `maxLength: 1024`/);
    expect(message).toMatch(/"note" in the same key declare no `maxLength`/);
  });
});

describe('the numbers in it', () => {
  it('the limit is the one the server names, else the default', () => {
    expect(mysqlKeyByteLimit({ sqlMessage: 'Specified key was too long; max key length is 767 bytes' }, 3072)).toBe(767);
    expect(mysqlKeyByteLimit({ message: TOO_LONG.sqlMessage }, 1)).toBe(3072);
    expect(mysqlKeyByteLimit(undefined, 3072)).toBe(3072);
  });

  it('a character takes the bytes of the schema charset', () => {
    const message = keyTooLongMessage({
      table: 't', index: 'i', columns: [{ name: 'a', chars: 800 }], limitBytes: 767, bytesPerChar: 1,
    });
    expect(message).toMatch(/800 characters = 800 bytes/);
  });
});

declareDialectCell(MYSQL_CELL, 'the refusal of a key that is too long (#43192)', (cell) => {
  describe('live MySQL refuses the three-column key and takes the two-column one (#43192)', () => {
    const run = async (columns: string[]) => {
      const driver = new SqlDriver(cell.config());
      const errors: string[] = [];
      const quiet = () => {};
      (driver as any).logger = { debug: quiet, info: quiet, warn: quiet, error: (m: string) => errors.push(m) };
      try {
        await (driver as any).knex.schema.dropTableIfExists(TABLE);
        await driver.initObjects([amendment(columns)]);
        return errors.filter((m) => m.includes('cannot create index'));
      } finally {
        await (driver as any).knex.schema.dropTableIfExists(TABLE);
        await driver.disconnect();
      }
    };

    it('says 3076 bytes against 3072', async () => {
      const errors = await run(KEY);
      expect(errors).toHaveLength(1);
      for (const n of ['3076', '3072', '1020', '1036']) expect(errors[0]).toContain(n);
      expect(errors[0]).not.toMatch(/declares no `maxLength`/);
    });

    it('builds the key #43132 left', async () => {
      expect(await run(['sealed_object', 'chain_key'])).toEqual([]);
    });
  });
});

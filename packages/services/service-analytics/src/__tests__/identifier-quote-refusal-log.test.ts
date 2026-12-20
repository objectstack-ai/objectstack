// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A refused identifier-quote lowering writes the text it refused to the
 * server log, next to the offset; the client-facing message stays bounded.
 *
 * ## The shape this closes
 *
 * `lowerIdentifierQuotes` refuses a statement or read-scope fragment with an
 * unterminated token (`sql-identifier-quote.ts`, "What a refusal is"). Its
 * message names the token kind and an offset, and nothing else from the
 * input, because the message travels to the caller. So the operator reading
 * the refusal had an offset and no text to count it in: no statement, no
 * object, no alias.
 *
 * ## What each case reads
 *
 *   - the module function, given a refusal log: one `error` line naming the
 *     subject, the offset, the text's length and a bounded excerpt of the text
 *     around the offset; the thrown message is byte-identical to the one it
 *     throws with no log;
 *   - the read-scope exit (`compileScopedFilterToSql`): the line names the
 *     object and the alias, and carries none of the scope's BOUND values,
 *     which travel as parameters, never in the text;
 *   - the native statement exit (`NativeSQLStrategy.generateSql`): the line
 *     names the object and the cube;
 *   - CONTROL: a text that lowers writes no line.
 */

import { describe, it, expect } from 'vitest';
import type { Cube } from '@objectstack/spec/data';
import { NativeSQLStrategy } from '../strategies/native-sql-strategy.js';
import { compileScopedFilterToSql } from '../read-scope-sql.js';
import { lowerIdentifierQuotes } from '../sql-identifier-quote.js';

type Refusal = Error & { code?: string; status?: number };

/** A logger that keeps every line it is handed, by level. */
const recordingLogger = () => {
  const lines: { level: 'error' | 'warn'; message: string }[] = [];
  return {
    lines,
    error(message: string) {
      lines.push({ level: 'error', message });
    },
    warn(message: string) {
      lines.push({ level: 'warn', message });
    },
  };
};

/** The error `run` throws; fails the test when it returns. */
const refusalOf = async (run: () => unknown): Promise<Refusal> => {
  try {
    await run();
  } catch (e) {
    return e as Refusal;
  }
  throw new Error('expected a refusal, got a result');
};

/** The thrown message carries no identifier and no statement text. */
const expectBoundedMessage = (err: Refusal, names: readonly string[]) => {
  const carried = `${err.message}\n${JSON.stringify(err)}`;
  for (const name of names) expect(carried, name).not.toContain(name);
  expect(carried).not.toMatch(/SELECT|WHERE|DATE\(/);
};

describe('a refused identifier-quote lowering logs the refused text next to the offset', () => {
  it('the module function logs the subject, offset, length and a bounded excerpt; the thrown message is unchanged', () => {
    const statement = 'SELECT "os42035_col" FROM "os42035_table" WHERE "os42035_col = 1';
    const offset = statement.lastIndexOf('"');
    const bare = refusalOf(() => lowerIdentifierQuotes(statement, 'mysql'));
    const logger = recordingLogger();
    const logged = refusalOf(() =>
      lowerIdentifierQuotes(statement, 'mysql', { logger, subject: 'the statement for object "os42035_table"' }),
    );
    return Promise.all([bare, logged]).then(([withoutLog, withLog]) => {
      expect(withLog.code).toBe('INTERNAL_ERROR');
      expect(withLog.status).toBe(500);
      expect(withLog.message).toBe(withoutLog.message);
      expectBoundedMessage(withLog, ['os42035_col', 'os42035_table']);

      expect(logger.lines).toHaveLength(1);
      const [line] = logger.lines;
      expect(line.level).toBe('error');
      expect(line.message).toContain('the statement for object "os42035_table"');
      expect(line.message).toContain(`offset ${offset} of ${statement.length}`);
      // The excerpt holds the token the offset points at, and what precedes it.
      expect(line.message).toContain(JSON.stringify(statement.slice(Math.max(0, offset - 40))));
    });
  });

  it('the excerpt is bounded on a long text, and says where it starts and ends', async () => {
    const head = Array.from({ length: 200 }, (_, i) => `"c${i}"`).join(', ');
    const statement = `SELECT ${head} FROM "t" WHERE "open = 1 AND ${'x'.repeat(500)}`;
    const offset = statement.indexOf('"open');
    const logger = recordingLogger();
    await refusalOf(() => lowerIdentifierQuotes(statement, 'mysql', { logger, subject: 'the statement' }));
    expect(logger.lines).toHaveLength(1);
    const { message } = logger.lines[0];
    expect(message.length).toBeLessThan(400);
    expect(message).toContain(`offset ${offset} of ${statement.length}`);
    expect(message).toContain(`from offset ${offset - 40} to ${offset + 80}`);
    expect(message).toContain(JSON.stringify(statement.slice(offset - 40, offset + 80)));
  });

  it('the read-scope exit names the object and alias, and logs none of the bound values', async () => {
    const scope = { os42035_due: { $gt: 'os42035-bound-date' }, os42035_region: 'os42035-bound-region' } as never;
    const broken = (field: string, col: string) => (field === 'os42035_due' ? `DATE(${col}, "` : col);
    const logger = recordingLogger();
    const err = await refusalOf(() =>
      compileScopedFilterToSql(scope, 't', {
        dialect: 'mysql',
        object: 'os42035_task',
        coerceTemporalFilterColumn: broken,
        fixedReadLeafRefusal: { logger, state: { logged: false } },
      }),
    );
    expect(err.code).toBe('READ_SCOPE_COMPILE_FAILED');
    expect(err.status).toBe(500);
    expectBoundedMessage(err, ['os42035_due', 'os42035_region', 'os42035_task']);
    // The refusal names a read scope in this module's one tag, not the
    // statement exit's sentence wrapped in a second tag.
    expect(err.message.match(/\[[a-z-]+\]/g)).toEqual(['[read-scope-sql]']);
    expect(err.message).toContain('the compiled read scope has an unterminated quoted identifier at offset');
    expect(err.message).not.toContain('compiled statement');

    expect(logger.lines).toHaveLength(1);
    const { level, message } = logger.lines[0];
    expect(level).toBe('error');
    expect(message).toContain('the read scope of object "os42035_task" under alias "t"');
    expect(message).toMatch(/offset \d+ of \d+/);
    // The excerpt is the compiled scope around the offset: its placeholders, not its values.
    expect(message).toContain('> ? AND');
    // Values bind as parameters: none of them is in the text, so none is in the line.
    expect(message).not.toContain('os42035-bound-date');
    expect(message).not.toContain('os42035-bound-region');
  });

  it('the native statement exit names the object and the cube', async () => {
    const logger = recordingLogger();
    // An authored expression `sql` that opens a comment and never closes it.
    const cube = {
      name: 'os42035_cube',
      sql: 'os42035_object',
      measures: { count: { type: 'count', sql: 'id' } },
      dimensions: { os42035_dim: { type: 'string', sql: 'status /*' } },
    } as unknown as Cube;
    const ctx = {
      getCube: (name: string) => (name === cube.name ? cube : undefined),
      sqlDialect: () => 'mysql',
      fixedReadLeafRefusal: { logger, state: { logged: false } },
    };
    const query = { cube: cube.name, measures: ['count'], dimensions: ['os42035_dim'] };
    const err = await refusalOf(() => new NativeSQLStrategy().generateSql(query as never, ctx as never));
    expect(err.code).toBe('INTERNAL_ERROR');
    expect(err.status).toBe(500);
    expectBoundedMessage(err, ['os42035_object', 'os42035_cube']);

    expect(logger.lines).toHaveLength(1);
    const { level, message } = logger.lines[0];
    expect(level).toBe('error');
    expect(message).toContain('the statement for object "os42035_object" (cube "os42035_cube")');
    expect(message).toContain('has an unterminated comment');
    expect(message).toMatch(/offset \d+ of \d+/);
    expect(message).toContain('GROUP BY');
  });

  it('CONTROL: a text that lowers writes no line, on MySQL and elsewhere', async () => {
    const logger = recordingLogger();
    const log = { logger, subject: 'the statement' };
    expect(lowerIdentifierQuotes('SELECT "a" FROM "t"', 'mysql', log)).toBe('SELECT `a` FROM `t`');
    expect(lowerIdentifierQuotes('SELECT "a FROM t', 'postgres', log)).toBe('SELECT "a FROM t');
    const scoped = compileScopedFilterToSql({ status: 'open' } as never, 't', {
      dialect: 'mysql',
      object: 'os42035_task',
      fixedReadLeafRefusal: { logger, state: { logged: false } },
    });
    expect(scoped.sql).toContain('`t`.`status`');
    expect(logger.lines).toEqual([]);
  });
});

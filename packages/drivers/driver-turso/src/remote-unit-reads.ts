// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32500] What a short transaction has read already, so the same read is not
 * sent again.
 *
 * One save asks the same question many times: who owns the parent, is an
 * approval open on it, does the product exist. Over HTTP each is a round trip
 * while the write lock is held.
 *
 * It is no cache of the database, because nothing can change behind it: a unit
 * holds the write lock from its first answer to its end, so its own writes are
 * the only ones there are. A write forgets every answer whose statement names
 * its table. The rest is forgotten where that is not enough:
 *
 *  - a schema in which a write can reach another table than the one it names (a
 *    trigger, a view, a foreign key, a virtual table, the counters of
 *    `AUTOINCREMENT`), which {@link SCHEMA_QUESTION} asks once with the first
 *    request: every write then forgets everything, as it does once the unit has
 *    changed the schema itself;
 *  - a write whose table cannot be read from its text;
 *  - a refused statement and a part that was undone: rows went back.
 *
 * [#45880] A read whose answer a write is about to forget is asked again in the
 * request of that write, behind it. A save that adds ten lines asks the same of
 * the parent and of the lines after each: the answers change, but they need no
 * round trip of their own. ({@link UnitReads.behind})
 *
 * [#46215] One save also asks the same rows for other columns: seven times the
 * header it has just stored. So a read by id is sent in a form that answers the
 * ones after it ({@link UnitReads.wider}): the whole row, and proof that there is
 * no second one. A later read that asks for plain columns of it under the same
 * condition is answered from that. No other `LIMIT` and no `ORDER BY` changes
 * the answer of at most one row; a read that found two answers no other.
 *
 * An answer that depends on more than the rows it names (the clock, a random
 * number, the pages of the file) is never kept, and neither is a large one. A
 * text with a comment in it is not read any closer: nothing is kept of a read,
 * and everything forgotten by a write.
 */

import type { InStatement, ResultSet, Row } from '@libsql/client';
import { isPlainRead } from './remote-unit-parts.js';

/** Whether a write can change rows of a table that its text does not name. */
export const SCHEMA_QUESTION =
  `SELECT 1 FROM sqlite_master WHERE type IN ('trigger', 'view') OR (type = 'table' AND (sql LIKE '%REFERENCES%' OR sql LIKE '%AUTOINCREMENT%' OR sql LIKE 'CREATE VIRTUAL%')) LIMIT 1`;

/** An answer with more rows is not kept. */
export const MAX_KEPT_ROWS = 200;
/** How many answers one unit keeps. */
export const MAX_KEPT_ANSWERS = 1_000;
/** How many reads one request asks again behind its writes. */
export const MAX_ASKED_BEHIND = 24;
/** How many rows their last answers had together, at most. */
export const MAX_ROWS_BEHIND = 400;
/** How often a read is asked again without anybody using the answer: one that was asked only once, and one that was asked before. */
export const MAX_IN_VAIN = { untried: 3, wanted: 8 };

const NOT_OF_THE_ROWS = /\b(?:random|randomblob|\w*uuid\w*|vector_top_k|changes|total_changes|last_insert_rowid|date|time|datetime|julianday|unixepoch|strftime|timediff)["`\]]?\s*\(|\b(?:current_(?:date|time|timestamp)|dbstat|pragma_\w+)\b/i;
const COMMENT = /--|\/\*/;
const WRITTEN_TABLE = /^\s*(?:insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update(?:\s+or\s+\w+)?|delete\s+from)\s+(?:"([^"]+)"|`([^`]+)`|([a-z_]\w*))(?!["`\w]*\s*\.)/i;
const CHANGES_THE_SCHEMA = /\b(?:create|alter|drop|attach|detach)\b/i;
const ENDS_WITH_LIMIT = /\s+limit\s+\?\s*$/i;

/** `SELECT "a", "b" FROM "t" WHERE …`, with `*` for the columns, and with or without `ORDER BY "id" ASC` and `LIMIT ?`. */
const READ_OF_ONE_TABLE = /^select\s+(\*|"\w+"(?:,\s*"\w+")*)\s+from\s+("\w+")\s+where\s+(.+?)(\s+order\s+by\s+"id"\s+asc)?(\s+limit\s+\?)?$/i;
/** A condition that starts with the id of the row; what follows can only leave it out. */
const ROW_BY_ID = /^(\(*)"id"\s+(?:=\s+\?|in\s+\(\?\))(.*)$/i;
/** Words that make more of a statement than one plain question. */
const MORE_THAN_ONE_QUESTION = /'|\b(?:union|intersect|except|group|having|order|limit|offset|window)\b/i;

/** A read of rows of one table, in the parts that decide which reads it answers. */
interface OneTableRead {
  /** The same for two reads of the same rows. */
  readonly rows: string;
  /** `undefined` for all of them. */
  readonly columns: readonly string[] | undefined;
  readonly limit: number | undefined;
  readonly from: string;
  readonly where: string;
  /** The values of `where`. */
  readonly args: readonly unknown[];
  /** It asks for the one row of an id. */
  readonly byId: boolean;
}

interface Kept {
  /** Set when it can answer reads of the same rows for other columns. */
  readonly of?: OneTableRead;
  /** The words of its statement, lower-case: every table it reads is among them. */
  readonly words: ReadonlySet<string>;
  readonly result: ResultSet;
  /** The read itself. None when its caller sent it together with a write: it belongs to that write, as the read-back of a row does. */
  readonly again?: ReadBehind;
}

/** A read to ask again behind a write. */
export interface ReadBehind {
  readonly statement: InStatement;
  /** Somebody has asked it more than once. */
  wanted: boolean;
  /** How often it was asked again since somebody last asked it. */
  inVain: number;
}

const wordsOf = (text: string): string[] => text.toLowerCase().match(/\w+/g) ?? [];
const textOf = (statement: InStatement): string => (typeof statement === 'string' ? statement : statement.sql);

export class UnitReads {
  private readonly kept = new Map<string, Kept>();
  /** Every read that somebody asked on its own, also when its answer is forgotten. */
  private readonly asked = new Set<string>();
  /** The tables the unit has sent a write to, `undefined` for one that cannot be told. */
  private readonly written = new Set<string | undefined>();
  /** Until the database has said otherwise, a write may reach any table. */
  private writesStayInTheirTable = false;

  /** The answer to {@link SCHEMA_QUESTION}. */
  schemaAnswered(answer: ResultSet): void {
    this.writesStayInTheirTable = answer.rows.length === 0;
  }

  /** A write is about to be sent. */
  writing(statements: readonly InStatement[]): void {
    for (const statement of statements) {
      if (isPlainRead(statement)) continue;
      const text = textOf(statement);
      this.written.add(COMMENT.test(text) ? undefined : writtenTable(text)?.toLowerCase());
    }
  }

  /** [#46215] Can a write of this unit have reached `table`, one that has not ended or that was undone included? */
  mayHaveWritten(table: string): boolean {
    return this.written.has(table.toLowerCase()) || (this.written.size > 0 && (!this.writesStayInTheirTable || this.written.has(undefined)));
  }

  /** The answers to `statements` when all of them are known, and `undefined` when one is not. */
  recall(statements: readonly InStatement[]): ResultSet[] | undefined {
    const known: Kept[] = [];
    for (const statement of statements) {
      const kept = this.known(statement);
      if (!kept) return undefined;
      known.push(kept);
    }
    for (const { again } of known) if (again) Object.assign(again, { wanted: true, inVain: 0 });
    return known.map(({ result }) => copyOf(result));
  }

  /**
   * The reads whose answers the writes among `statements` will make the unit
   * forget, to be asked in the same request behind them. When there are more
   * than one request takes, the ones somebody has asked twice go first, and
   * then the ones answered last.
   */
  behind(statements: readonly InStatement[]): ReadBehind[] {
    const written = new Set(statements.filter((statement) => !isPlainRead(statement)).map((write) => this.reach(textOf(write))));
    const forgotten = new Set([...written].flatMap((table) => (table === undefined ? [] : this.naming(table))));
    const chosen: ReadBehind[] = [];
    let rows = 0;
    for (const { again, result } of [...forgotten].reverse().map((key) => this.kept.get(key)!).sort((a, b) => Number(b.again?.wanted ?? false) - Number(a.again?.wanted ?? false))) {
      if (!again || again.inVain >= (again.wanted ? MAX_IN_VAIN.wanted : MAX_IN_VAIN.untried)) continue;
      if (chosen.length === MAX_ASKED_BEHIND || rows + result.rows.length > MAX_ROWS_BEHIND) continue;
      rows += result.rows.length;
      chosen.push(again);
    }
    // Asked in the order they were answered in, so the order among them stays.
    return chosen.reverse();
  }

  /** Take in what a request did, in the order its statements ran, and the answers to the reads {@link behind} it. */
  took(statements: readonly InStatement[], results: readonly ResultSet[], behind: readonly ReadBehind[] = []): void {
    const readsOnly = statements.every(isPlainRead);
    statements.forEach((statement, at) => {
      if (isPlainRead(statement)) this.keep(statement, results[at]!, readsOnly ? { statement, wanted: this.askedBefore(statement), inVain: 0 } : undefined);
      else this.wrote(textOf(statement));
    });
    behind.forEach((read, at) => this.keep(read.statement, results[statements.length + at]!, { ...read, inVain: read.inVain + 1 }));
  }

  private askedBefore(statement: InStatement): boolean {
    const key = keyOf(textOf(statement), argsOf(statement) ?? []);
    const before = this.asked.has(key);
    if (this.asked.size < MAX_KEPT_ANSWERS) this.asked.add(key);
    return before;
  }

  /**
   * [#46215] The form to send a lone read by id in, so that it answers the
   * reads after it, or `undefined` to send it as it is: the whole row, and with
   * a limit that shows there is no second one. The answer to the caller is
   * {@link narrowed} out of it.
   */
  wider(statements: readonly InStatement[]): InStatement | undefined {
    const read = statements.length === 1 ? oneTableRead(statements[0]!) : undefined;
    if (!read?.byId || (!read.columns && read.limit === undefined)) return undefined;
    const text = textOf(statements[0]!);
    if (NOT_OF_THE_ROWS.test(text) || COMMENT.test(text)) return undefined;
    return { sql: `SELECT * FROM ${read.from} WHERE ${read.where} LIMIT ?`, args: [...read.args, 2] as never };
  }

  /** The answer to `statement` out of the answer to its {@link wider} form, or `undefined` when that does not hold it. */
  narrowed(statement: InStatement, wide: InStatement, answer: ResultSet): ResultSet | undefined {
    return answers({ of: oneTableRead(wide), result: answer }, oneTableRead(statement));
  }

  forgetAll(): void {
    this.kept.clear();
  }

  private known(statement: InStatement): Kept | undefined {
    const args = argsOf(statement);
    if (!args) return undefined;
    const text = textOf(statement);
    const same = this.kept.get(keyOf(text, args));
    if (same) return same;
    // The same question without its limit has the same answer when that is within the limit.
    const limit = args[args.length - 1];
    if (ENDS_WITH_LIMIT.test(text) && Number.isSafeInteger(limit)) {
      const whole = this.kept.get(keyOf(text.replace(ENDS_WITH_LIMIT, ''), args.slice(0, -1)));
      if (whole && whole.result.rows.length <= (limit as number)) return whole;
    }
    return this.ofTheSameRows(oneTableRead(statement));
  }

  /** [#46215] A kept answer about the same rows that has the columns of `asked`. */
  private ofTheSameRows(asked: OneTableRead | undefined): Kept | undefined {
    if (!asked) return undefined;
    for (const kept of this.kept.values()) {
      const result = answers(kept, asked);
      if (result) return { ...kept, result };
    }
    return undefined;
  }

  private keep(statement: InStatement, result: ResultSet, again?: ReadBehind): void {
    const text = textOf(statement);
    const args = argsOf(statement);
    if (!args || NOT_OF_THE_ROWS.test(text) || COMMENT.test(text) || result.rows.length > MAX_KEPT_ROWS || this.kept.size >= MAX_KEPT_ANSWERS) return;
    if (result.rows.some((row) => Object.values(row).some((cell) => typeof cell === 'object' && cell !== null))) return;
    this.kept.set(keyOf(text, args), { of: oneTableRead(statement), words: new Set(wordsOf(text)), result: copyOf(result), again });
  }

  private wrote(text: string): void {
    if (!writtenTable(text) && CHANGES_THE_SCHEMA.test(text)) this.writesStayInTheirTable = false;
    const table = this.reach(text);
    if (table === undefined) return this.forgetAll();
    for (const key of this.naming(table)) this.kept.delete(key);
  }

  /** The one table a write can change, or `undefined` when it can change any. */
  private reach(text: string): string | undefined {
    return COMMENT.test(text) || !this.writesStayInTheirTable ? undefined : writtenTable(text);
  }

  /** The answers whose statement names `table`. */
  private naming(table: string): string[] {
    const name = wordsOf(table);
    return [...this.kept].filter(([, { words }]) => name.every((word) => words.has(word))).map(([key]) => key);
  }
}

function writtenTable(text: string): string | undefined {
  const named = WRITTEN_TABLE.exec(text);
  return named?.[1] ?? named?.[2] ?? named?.[3];
}

/** The values of a statement in their places, or `undefined` when it names them or one is not a plain value. */
function argsOf(statement: InStatement): readonly unknown[] | undefined {
  const args = typeof statement === 'string' ? [] : (statement.args ?? []);
  return Array.isArray(args) && args.every((arg) => typeof arg !== 'object' || arg === null) ? args : undefined;
}

/** What `statement` reads, when it is a plain question about the rows of one table. */
function oneTableRead(statement: InStatement): OneTableRead | undefined {
  const args = argsOf(statement);
  const [, columns, from, where, , limited] = READ_OF_ONE_TABLE.exec(textOf(statement).trim()) ?? [];
  if (!args || !columns || !from || !where || MORE_THAN_ONE_QUESTION.test(where)) return undefined;
  const limit = limited ? args[args.length - 1] : undefined;
  if (limited && !(Number.isSafeInteger(limit) && (limit as number) > 0)) return undefined;
  const values = limited ? args.slice(0, -1) : args;
  // Every `?` has its value in its place.
  if ((where.match(/\?/g) ?? []).length !== values.length || /\?\d/.test(where)) return undefined;
  const besides = besidesTheId(where);
  return {
    // `"id" = ?` and `("id" IN (?))` ask the same.
    rows: keyOf(`${from} ${besides === undefined ? where : `"id" = ?${besides}`}`, values),
    columns: columns === '*' ? undefined : columns.split(',').map((name) => name.trim().slice(1, -1)),
    limit: limit as number | undefined,
    from,
    where,
    args: values,
    byId: besides !== undefined,
  };
}

/** What a condition asks besides the id of its one row, or `undefined` when it is not about one row. */
function besidesTheId(where: string): string | undefined {
  const [, open, rest] = ROW_BY_ID.exec(where) ?? [];
  if (open === undefined || rest === undefined) return undefined;
  const closing = /^\)*/.exec(rest)![0].length;
  const after = rest.slice(closing);
  // The brackets still open hold the whole condition, so they close at its end.
  const around = open.length - closing;
  if (after === '') return around === 0 ? '' : undefined;
  if (around < 0 || !/^\s+and\s/i.test(after)) return undefined;
  let depth = around;
  for (let at = 0; at < after.length; at += 1) {
    if (after[at] === '(') depth += 1;
    else if (after[at] === ')') depth -= 1;
    // An `OR` beside the id would ask for other rows as well.
    else if (depth <= around && /^or\b/i.test(after.slice(at)) && !/\w/.test(after[at - 1]!)) return undefined;
    if (depth < 0 || (depth < around && after.slice(at + 1).replace(/\)/g, '') !== '')) return undefined;
  }
  return depth === 0 ? after.slice(0, after.length - around) : undefined;
}

/** The answer to `asked` out of `kept`, when both are about the same rows and `kept` has all of them. */
function answers({ of, result }: Pick<Kept, 'of' | 'result'>, asked: OneTableRead | undefined): ResultSet | undefined {
  // `of` took whole rows, and all there are: fewer than it would have taken at most.
  if (!of || !asked || of.columns || of.rows !== asked.rows || (of.limit !== undefined && result.rows.length >= of.limit)) return undefined;
  const { rows } = result;
  // More than one row has an order, and one limit takes more of them than another.
  if (rows.length > 1) return undefined;
  if (!asked.columns) return result;
  const places = asked.columns.map((name) => result.columns.indexOf(name));
  if (places.includes(-1) || new Set(result.columns).size !== result.columns.length || new Set(asked.columns).size !== asked.columns.length) return undefined;
  return {
    ...result,
    columns: [...asked.columns],
    columnTypes: places.map((place) => result.columnTypes[place]!),
    rows: rows.map((row) => rowOf(asked.columns!, places.map((place) => row[place]))),
  };
}

/** A row as `@libsql/client` makes it: its values by name, and by place where nobody counts them. */
function rowOf(columns: readonly string[], values: readonly unknown[]): Row {
  const row = {} as Row;
  Object.defineProperty(row, 'length', { value: values.length });
  values.forEach((value, at) => {
    Object.defineProperty(row, at, { value, enumerable: false, writable: true, configurable: true });
    if (!Object.prototype.hasOwnProperty.call(row, columns[at]!)) Object.defineProperty(row, columns[at]!, { value, enumerable: true, writable: true, configurable: true });
  });
  return row;
}

const keyOf = (text: string, args: readonly unknown[]): string =>
  JSON.stringify([text, ...args.map((arg) => [typeof arg, String(arg)])]);

/** Whoever gets an answer may change its rows. */
function copyOf(result: ResultSet): ResultSet {
  return { ...result, rows: result.rows.map((row) => Object.defineProperties({}, Object.getOwnPropertyDescriptors(row)) as Row) };
}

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

interface Kept {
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
  /** Until the database has said otherwise, a write may reach any table. */
  private writesStayInTheirTable = false;

  /** The answer to {@link SCHEMA_QUESTION}. */
  schemaAnswered(answer: ResultSet): void {
    this.writesStayInTheirTable = answer.rows.length === 0;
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
    if (!ENDS_WITH_LIMIT.test(text) || !Number.isSafeInteger(limit)) return undefined;
    const whole = this.kept.get(keyOf(text.replace(ENDS_WITH_LIMIT, ''), args.slice(0, -1)));
    return whole && whole.result.rows.length <= (limit as number) ? whole : undefined;
  }

  private keep(statement: InStatement, result: ResultSet, again?: ReadBehind): void {
    const text = textOf(statement);
    const args = argsOf(statement);
    if (!args || NOT_OF_THE_ROWS.test(text) || COMMENT.test(text) || result.rows.length > MAX_KEPT_ROWS || this.kept.size >= MAX_KEPT_ANSWERS) return;
    if (result.rows.some((row) => Object.values(row).some((cell) => typeof cell === 'object' && cell !== null))) return;
    this.kept.set(keyOf(text, args), { words: new Set(wordsOf(text)), result: copyOf(result), again });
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

const keyOf = (text: string, args: readonly unknown[]): string =>
  JSON.stringify([text, ...args.map((arg) => [typeof arg, String(arg)])]);

/** Whoever gets an answer may change its rows. */
function copyOf(result: ResultSet): ResultSet {
  return { ...result, rows: result.rows.map((row) => Object.defineProperties({}, Object.getOwnPropertyDescriptors(row)) as Row) };
}

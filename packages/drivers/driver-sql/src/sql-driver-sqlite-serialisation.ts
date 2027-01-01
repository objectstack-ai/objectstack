// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29520 codemod] The "SQLite serialisation" section of `SqlDriver`: the
 * bodies of `formatInput`, `formatOutput` moved out of `sql-driver.ts` whole (split
 * by #29598).
 *
 * A MOVE, not a redesign. {@link SqliteSerialisationFacet} is a stateless facet of `SqlDriver`
 * (ruling 6624345766): each static method of it is the body of the `SqlDriver`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `SqlDriver`.
 *
 * The bodies reach the class through {@link SqliteSerialisationHost}: exactly
 * the `SqlDriver` members they read, private ones included. Every stub hands
 * its body, by a `.call`, the same host: `sqliteSerialisationHost` in
 * `sql-driver-facet-hosts.ts`, built once per driver by the class's static
 * block. Methods go as closures that call them on the driver at call time, so a
 * subclass override or an instance spy is still the one reached; fields and
 * accessors go as GETTERS, read when the body reads them, as they were on the
 * class, and a field a body assigns goes with a SETTER that assigns it on the
 * driver.
 *
 * The module imports `sql-driver.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import { oracleDayBinding, oracleRaw16AsUuid } from './sql-driver-oracle-dialect.js';
import { binaryUuidColumns, wideBitColumns } from './sql-driver-federated-key-text.js';
import { presentBits, textBitsOf } from './external-bit-text.js';
import {
  AUDIT_TIMESTAMP_COLUMNS, canonicalTimeOfDay, normalizeSqliteDatetimeOutput, presentAuditTimestampOutput,
} from './sql-driver-top-level.js';
import type { SqlDriver } from './sql-driver.js';
import { presentRecordKey } from './exact-integer-read.js';
import { isDateOnInstantColumn, utcMidnightOfDay } from './date-on-instant-column.js';
import { comparesColumnNamesExactly, mappedColumn } from './sql-driver-field-mapping.js';

/**
 * The `SqlDriver` members the bodies of {@link SqliteSerialisationFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
/**
 * [#34916] The boolean a declared `Field.boolean` column's stored value reads
 * as, on the dialects whose storage form is not a boolean (see the
 * `booleanFields` pass in `formatOutput`).
 *
 * A number or a boolean reads as `Boolean(value)`, as it always has. A text
 * spelling of {@link SQLITE_BOOLEAN_TEXT_SPELLINGS} reads as the boolean that
 * table gives it, the same table the write door and a boolean filter read, so
 * the row read, the filter and the write agree on every spelling. Any other
 * string keeps the `Boolean(value)` reading it had.
 *
 * [#45794] Bytes read as `true` when any bit is set. `mysql2` answers a `BIT`
 * column as a `Buffer`, and `Boolean()` of a buffer is `true` whatever it holds.
 *
 * [#34974] `presentReadValue`'s `'boolean'` arm calls this same function, so
 * `distinct()` and an `aggregate()` group key read a stored value as `find()` does.
 */
export function presentStoredBoolean(value: unknown): boolean {
  if (typeof value === 'string') {
    const spelled = SQLITE_BOOLEAN_TEXT_READINGS.get(value);
    if (spelled !== undefined) return spelled;
  }
  if (value instanceof Uint8Array) return value.some((byte) => byte !== 0);
  return Boolean(value);
}

/**
 * [#45794] The boolean a PostgreSQL `bit` column's value reads as in a declared
 * `Field.boolean`. The client answers the column as its digits, `'0'` or `'1'`,
 * and both are truthy text. Wider bits read as `true` when any bit is set, as
 * on MySQL. Any other value, a real `boolean` included, is handed on as it is.
 */
export function presentBitText(value: unknown): unknown {
  return typeof value === 'string' && /^[01]+$/.test(value) ? value.includes('1') : value;
}

/**
 * [#35341] The value a declared scalar `Field.boolean` / `Field.toggle` is bound
 * as on SQLite, for a write (`formatInput`) and for a filter comparand
 * (`coerceFilterValue`): the text `'1'` / `'0'`.
 *
 * Bound as a JS number (knex turns a boolean into `Number(b)`), better-sqlite3
 * binds a REAL, and a column with TEXT affinity (a `text` field retyped to
 * `boolean` boots onto the same column) stores it as the text `'1.0'` /
 * `'0.0'`, which no reader takes for a boolean. The text `'1'` / `'0'` lands
 * as the INTEGER `1` / `0` on the NUMERIC affinity of a column the driver
 * created, and as the text `'1'` / `'0'` on a TEXT-affinity column: the same
 * spellings `backfillCanonicalBooleans` writes there, and the ones
 * {@link presentStoredBoolean} reads. A comparand bound the same way takes the
 * column's affinity, so `= false` selects exactly the rows the row read
 * presents as `false`. A BigInt would bind an INTEGER too, but knex's query
 * text formatter throws on one.
 */
export function sqliteBooleanBinding(value: boolean): '1' | '0' {
  return value ? '1' : '0';
}

/**
 * The text spellings a SQLite boolean cell can hold, and the boolean each one
 * is. ONE table, read by the write door ({@link sqliteBooleanWriteReading}), by
 * the boot convergence (`SQLITE_LEGACY_BOOLEAN_TEXT` and the `UPDATE` of
 * `backfillCanonicalBooleans`, `sql-driver-schema-sync.ts`), by the row read
 * ({@link presentStoredBoolean}) and by a boolean filter
 * (`sql-driver-boolean-text-cell.ts`), so the driver never accepts a spelling on
 * write that the convergence would not recognise, nor converges one it would
 * refuse to write, and a row read and a filter give every spelling one boolean.
 *
 * `'1'` / `'0'` are canonical: what {@link sqliteBooleanBinding} binds, which
 * the NUMERIC affinity of a column the driver created folds into the INTEGER
 * `1` / `0` and a TEXT-affinity column (a `text` field retyped to `boolean`)
 * keeps as that text. The other four are `legacy`: `'true'` / `'false'`, the
 * readings the console's inline grid sent, and `'1.0'` / `'0.0'`, the REAL a JS
 * number was bound as on a TEXT-affinity column. Compared by `SameValueZero`,
 * so `'TRUE'`, `' true'` and `'yes'` are not here.
 */
export const SQLITE_BOOLEAN_TEXT_SPELLINGS: ReadonlyArray<{ readonly text: string; readonly value: boolean; readonly legacy: boolean }> = Object.freeze([
  Object.freeze({ text: '1', value: true, legacy: false }),
  Object.freeze({ text: '0', value: false, legacy: false }),
  Object.freeze({ text: 'true', value: true, legacy: true }),
  Object.freeze({ text: 'false', value: false, legacy: true }),
  Object.freeze({ text: '1.0', value: true, legacy: true }),
  Object.freeze({ text: '0.0', value: false, legacy: true }),
]);

/** Each text spelling of {@link SQLITE_BOOLEAN_TEXT_SPELLINGS}, and the boolean it reads as. */
const SQLITE_BOOLEAN_TEXT_READINGS: ReadonlyMap<string, boolean> = new Map(
  SQLITE_BOOLEAN_TEXT_SPELLINGS.map((s) => [s.text, s.value] as const),
);

/** Every value a SQLite boolean write door accepts, and the boolean it is stored as. */
const SQLITE_BOOLEAN_WRITE_READINGS: ReadonlyMap<unknown, boolean> = new Map<unknown, boolean>([
  [true, true], [false, false], [1, true], [0, false],
  ...SQLITE_BOOLEAN_TEXT_SPELLINGS.map((s) => [s.text, s.value] as const),
]);

/**
 * The boolean a value written to a declared scalar `Field.boolean` /
 * `Field.toggle` on SQLite is stored as, or `undefined` when it spells none.
 *
 * Accepted: `true` / `false`, the numbers `1` / `0`, and every text spelling of
 * {@link SQLITE_BOOLEAN_TEXT_SPELLINGS}. The engine's door already writes the
 * boolean its validator judged, but a write that reaches the driver another
 * way (a caller of the driver itself, or a `beforeInsert` / `beforeUpdate`
 * hook's assignment, which lands after the engine's rewrite) carried the
 * spelling as sent, and SQLite kept `'true'` as TEXT beside the INTEGER `1`.
 * Every comparison runs against the raw cell, and SQLite holds a TEXT cell
 * unequal to every INTEGER, so such a row answered `= true` false and
 * `$ne: true` true. Anything outside the table is refused by `formatInput`
 * ({@link unwritableBooleanError}) rather than stored as text no boolean
 * filter, sort or group reads as a boolean.
 */
export function sqliteBooleanWriteReading(value: unknown): boolean | undefined {
  return SQLITE_BOOLEAN_WRITE_READINGS.get(value);
}

/** The accepted text spellings, in pairs, for the refusal sentence: `'1' / '0', 'true' / 'false' and '1.0' / '0.0'`. */
const ACCEPTED_BOOLEAN_TEXT_SENTENCE = (() => {
  const pairs: string[] = [];
  for (let i = 0; i < SQLITE_BOOLEAN_TEXT_SPELLINGS.length; i += 2) {
    pairs.push(`'${SQLITE_BOOLEAN_TEXT_SPELLINGS[i].text}' / '${SQLITE_BOOLEAN_TEXT_SPELLINGS[i + 1].text}'`);
  }
  return `${pairs.slice(0, -1).join(', ')} and ${pairs[pairs.length - 1]}`;
})();

/** What a refused value is, without echoing it: a caller's value never reaches the error text or a log line. */
function valueKind(value: unknown): string {
  if (Array.isArray(value)) return 'an array';
  if (value instanceof Date) return 'a date';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'string') return 'a string';
  if (typeof value === 'number') return 'a number';
  return `a ${typeof value}`;
}

/**
 * The refusal of a value that spells no boolean, written to a declared scalar
 * `Field.boolean` / `Field.toggle` on SQLite: `VALIDATION_ERROR` / 400, the
 * family the write path refuses an unwritable value with (ADR-0112). Thrown
 * before any statement is built, so the write stores nothing.
 */
function unwritableBooleanError(object: string, field: string, value: unknown): Error {
  const err = new Error(
    `The value written to the boolean field "${field}" on "${object}" is ${valueKind(value)} that spells no boolean, ` +
      `so it was refused rather than stored. Write true or false; the numbers 1 / 0 and the text ` +
      `${ACCEPTED_BOOLEAN_TEXT_SENTENCE} are stored as those booleans too. Any other value would stay in the ` +
      `column as text, which no boolean filter, sort or group reads as true or false.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.VALIDATION_ERROR;
  err.status = 400;
  return err;
}

export interface SqliteSerialisationHost {
  readonly booleanFields: SqlDriver['booleanFields'];
  readonly columnFieldByObject: SqlDriver['columnFieldByObject'];
  readonly dateFields: SqlDriver['dateFields'];
  readonly dateFieldsOnInstantColumn: SqlDriver['dateFieldsOnInstantColumn'];
  readonly datetimeFields: SqlDriver['datetimeFields'];
  readonly fileColumnsMoved: SqlDriver['fileColumnsMoved'];
  readonly isMssql: SqlDriver['isMssql'];
  readonly isMysql: SqlDriver['isMysql'];
  readonly isOracle: SqlDriver['isOracle'];
  readonly isSqlite: SqlDriver['isSqlite'];
  readonly jsonFields: SqlDriver['jsonFields'];
  readonly knex: SqlDriver['knex'];
  readonly mediaFields: SqlDriver['mediaFields'];
  readonly numericFields: SqlDriver['numericFields'];
  readonly numericValueFields: SqlDriver['numericValueFields'];
  readonly oracleRawUuidFieldsByObject: SqlDriver['oracleRawUuidFieldsByObject'];
  oracleUuidBinding: SqlDriver['oracleUuidBinding'];
  storageDatetimeValue: SqlDriver['storageDatetimeValue'];
  readonly timeFields: SqlDriver['timeFields'];
  toDateOnly: SqlDriver['toDateOnly'];
  toTimeOnly: SqlDriver['toTimeOnly'];
  readonly undeclaredAuditTimestampFields: SqlDriver['undeclaredAuditTimestampFields'];
}

/** The bodies of the "SQLite serialisation" section of `SqlDriver`: a stateless facet, called by the class's stubs. */
export class SqliteSerialisationFacet {
  /** The body of `SqlDriver#formatInput`; the method's docblock there is its contract. */
  static formatInput(this: Pick<SqliteSerialisationHost, 'booleanFields' | 'dateFields' | 'dateFieldsOnInstantColumn' | 'datetimeFields' | 'fileColumnsMoved' | 'isMysql' | 'isOracle' | 'isSqlite' | 'jsonFields' | 'knex' | 'mediaFields' | 'oracleRawUuidFieldsByObject' | 'oracleUuidBinding' | 'storageDatetimeValue' | 'timeFields' | 'toDateOnly' | 'undeclaredAuditTimestampFields'>, object: string, data: any): any {
    let copy: any = data;
    let copied = false;

    // Insert/update-time safety net: any caller that passes the literal
    // string 'NOW()' (often because a field defaultValue leaked unresolved)
    // gets it replaced with a real ISO timestamp here, before it hits the
    // wire. Applies to every driver, not just SQLite.
    if (data && typeof data === 'object') {
      const now = new Date().toISOString();
      for (const key of Object.keys(data)) {
        const v = (data as any)[key];
        if (typeof v === 'string' && /^now\(\)$/i.test(v.trim())) {
          if (!copied) { copy = { ...data }; copied = true; }
          copy[key] = now;
        }
      }
    }

    // ADR-0053: a `Field.datetime` is an instant stored as UTC. Make the STORAGE
    // say so — collapse every accepted input shape (JS `Date`, epoch number, ISO
    // string, zone-naive wall clock, bare calendar day) to one canonical
    // `YYYY-MM-DDTHH:MM:SS.sssZ` before it hits the wire (#3912).
    //
    // This is the write half of the fix; `coerceFilterValue` applies the SAME
    // function to comparands, so the two sides of a comparison can no longer
    // disagree about shape. It runs on EVERY dialect, for two different reasons:
    //   - SQLite has no temporal type, so whatever is bound is what is stored. A
    //     `Date` landed as INTEGER epoch and a REST/JSON write as ISO TEXT, in
    //     the same column — the mixed storage that made every window filter
    //     return the wrong rows, and that still makes ORDER BY sort all INTEGER
    //     rows before all TEXT ones (#3928).
    //   - Postgres/MySQL do have one, but a zone-NAIVE string bound into it is
    //     interpreted in the SERVER's timezone, not UTC — measured at 8 hours off
    //     on an `Asia/Shanghai` server. Sending an explicit `Z` removes the
    //     server's timezone from the write path entirely.
    const datetimeFields = this.datetimeFields[object];
    if (datetimeFields && datetimeFields.size > 0 && copy && typeof copy === 'object') {
      for (const field of datetimeFields) {
        const v = copy[field];
        if (v == null) continue;
        // `NOW()` was already replaced with an ISO instant above; anything else
        // that is not interpretable as a time passes through untouched.
        const normalized = this.storageDatetimeValue(v);
        if (normalized !== v) {
          if (!copied) { copy = { ...copy }; copied = true; }
          copy[field] = normalized;
        }
      }
    }

    // [#21259] The same rule for a builtin audit timestamp the object does NOT
    // declare (see {@link undeclaredAuditTimestampFields}). Its column is the
    // `DATETIME(3)` / `timestamptz` / canonical-text column this driver created,
    // and the engine's audit hook stamps it as `toISOString()` text, which
    // MySQL refuses as a datetime literal. Measured on live MySQL 8.0.46: every
    // insert into `sys_jwks` (declares `created_at` only) and `sys_member` was
    // refused on `updated_at`, so no JWT signing key was ever stored. On SQLite
    // and Postgres the hook's text is already the canonical form and is bound
    // unchanged; a `Date` lands as that same text instead of an epoch INTEGER.
    const undeclaredAudit = this.undeclaredAuditTimestampFields[object];
    if (undeclaredAudit && undeclaredAudit.length > 0 && copy && typeof copy === 'object') {
      for (const field of undeclaredAudit) {
        const v = copy[field];
        if (v == null) continue;
        const normalized = this.storageDatetimeValue(v);
        if (normalized !== v) {
          if (!copied) { copy = { ...copy }; copied = true; }
          copy[field] = normalized;
        }
      }
    }

    // ADR-0053 Phase 1: a `Field.date` is a timezone-naive calendar day, not
    // an instant. Collapse any `Date` or full-ISO value to `YYYY-MM-DD` before
    // it hits the wire so storage matches the date-only contract the filter
    // layer (`coerceFilterValue`) already enforces — the write/filter
    // asymmetry was the root cause of the silent date-equality miss.
    const dateFields = this.dateFields[object];
    if (dateFields && dateFields.size > 0 && copy && typeof copy === 'object') {
      for (const field of dateFields) {
        const v = copy[field];
        if (v == null) continue;
        const day = this.toDateOnly(v);
        // Oracle binds the day as its UTC-midnight instant — `oracleDayBinding`.
        // [#32851] So does a Postgres `timestamptz` column a `datetime` → `date`
        // publish left: a bare day would be read in the SESSION's zone. On
        // MySQL and SQLite (#33002) the bare day already is UTC midnight.
        const normalized = this.isOracle
          ? oracleDayBinding(day)
          : isDateOnInstantColumn(this, object, field) && !this.isMysql && !this.isSqlite ? utcMidnightOfDay(day) : day;
        if (normalized !== v) {
          if (!copied) { copy = { ...copy }; copied = true; }
          copy[field] = normalized;
        }
      }
    }

    // #3994: a `Field.time` is a wall-clock time-of-day. Collapse every accepted
    // input shape (bare `HH:MM[:SS[.fff]]`, JS `Date`, epoch number, full ISO or
    // zone-naive timestamp) to the canonical `HH:MM:SS[.fff]` before it hits the
    // wire — the write half of the same fix `coerceFilterValue` applies to
    // comparands. On SQLite this ends the mixed TEXT/INTEGER storage that broke
    // window filters and ORDER BY; on Postgres/MySQL it turns shapes the native
    // TIME type rejects outright (full ISO — measured failing on both) or
    // resolves against the process's local timezone (a bound `Date` on pg) into
    // the one literal every dialect parses the same way.
    const timeFields = this.timeFields[object];
    if (timeFields && timeFields.size > 0 && copy && typeof copy === 'object') {
      for (const field of timeFields) {
        const v = copy[field];
        if (v == null) continue;
        const normalized = canonicalTimeOfDay(v);
        if (normalized !== v) {
          if (!copied) { copy = { ...copy }; copied = true; }
          copy[field] = normalized;
        }
      }
    }

    // ── JSON field serialisation: ONE encoding, every dialect (commit 4045b954d) ──────
    //
    // `JSON.stringify` unconditionally, which is what Postgres and MySQL have
    // always done here. This DELETES the SQLite branch rather than adding one,
    // and the reason is the declared contract, not strictness: `json`'s stored
    // contract is `z.unknown()` (`spec/src/data/field-value.zod.ts`, "openness
    // is now an explicit decision, not an accident of nobody checking"), so
    // `123` the number and `'123'` the string are BOTH legal values of one
    // field and no driver has license to collapse them onto one representation.
    //
    // What the deleted branch did, measured on live SQLite/PG 16.13/MySQL
    // 8.0.46 before this change (PG and MySQL: 17/17 faithful; SQLite: 13/17
    // type-changed). It stored a non-object AS-IS, which broke the round trip
    // through two INDEPENDENT mechanisms:
    //
    //  1. READ-side. `formatOutput` `JSON.parse`s every string in a json
    //     column, so a stored string whose CONTENT is valid JSON came back
    //     type-changed: `'true'` → boolean, `'null'` → null, `'[]'` → array,
    //     `'{"a":1}'` → object. Reversible — the bytes were still on disk.
    //  2. WRITE-side, and NOT reversible. The column is declared type `json`,
    //     which contains none of `INT`/`CHAR`/`CLOB`/`TEXT`/`BLOB`/`REAL`/
    //     `FLOA`/`DOUB`, so SQLite's affinity rules fall through to **NUMERIC**
    //     — and a bound number-like string is converted to INTEGER/REAL BEFORE
    //     storage. `'0123'`, `'  123  '`, `'1e5'`, `'1.0'` and `'-0'` were
    //     destroyed on disk, indistinguishable from the numbers they became.
    //
    // Stringifying closes BOTH without touching the DDL, because the encoded
    // form of a string carries its quotes (`'123'` → `"123"`) and `"123"` is
    // not a well-formed numeric literal, so NUMERIC affinity leaves it TEXT.
    // Measured, not reasoned — see `sql-driver-12380-json-roundtrip.test.ts`.
    //
    // The on-disk delta for NEW writes is therefore exactly two classes:
    // strings (now quoted) and booleans (now TEXT `true`/`false` instead of
    // INTEGER 1/0, which is mechanism (3) the read path could never repair —
    // `formatOutput`'s `booleanFields` pass is keyed to declared
    // `Field.boolean` COLUMNS, not to booleans living inside a json payload).
    // Objects, arrays and null are byte-identical to before, and so are
    // numbers: `123` bound as a number and `"123"` bound as text both land as
    // INTEGER 123 under NUMERIC affinity. Existing rows are converged by
    // {@link backfillCanonicalJsonEncoding}.
    const jsonFields = this.jsonFields[object];
    if (jsonFields && jsonFields.length > 0) {
      for (const field of jsonFields) {
        if (copy[field] === undefined || copy[field] === null) continue;
        if (!copied) { copy = { ...copy }; copied = true; }
        copy[field] = JSON.stringify(copy[field]);
      }
    }

    // ── ADR-0104: the MOVED media arm ───────────────────────────────────────
    //
    // On a deployment whose media columns have moved, a single-value media
    // field is NOT in `jsonFields` (see {@link isJsonField}), so the loop above
    // did not touch it and the id reaches the wire BARE — which is the whole
    // point of the ruling: the column holds the actual `sys_file` id.
    //
    // What is left to do is the one value shape the moved column cannot hold.
    // A legacy INLINE metadata object can still be handed to a write on a
    // deployment that admits lax media values (`OS_ALLOW_LAX_MEDIA_VALUES`),
    // and binding a plain object to a `varchar` column is a raw driver-level
    // TypeError on SQLite and an unusable `[object Object]` on the server
    // dialects. Serialising it degrades that write to a stored string — the
    // SAME safety-net posture the SQLite arm below has always taken, applied
    // on every dialect because after the move every dialect holds this family
    // in a character column. `formatOutput`'s media pass reads it straight back
    // as the object it was, so the round trip is unchanged for that population.
    if (this.fileColumnsMoved) {
      const mediaFields = this.mediaFields[object];
      if (mediaFields && mediaFields.length > 0) {
        for (const field of mediaFields) {
          const v = copy[field];
          if (v === undefined || v === null || typeof v === 'string') continue;
          if (!copied) { copy = { ...copy }; copied = true; }
          copy[field] = JSON.stringify(v);
        }
      }
    }

    // [#31390] Oracle: a field over a `RAW(16)` uuid column (as the catalog
    // reports it — `SqlDriver#primeOracleRawUuidColumns`) is written as
    // `HEXTORAW(?)` over the uuid's hex digits, and a value that is not uuid
    // text is refused before the statement is built. No other dialect, and no
    // other Oracle column, reaches this arm.
    if (this.isOracle && copy && typeof copy === 'object') {
      const rawUuidFields = this.oracleRawUuidFieldsByObject.get(object);
      if (rawUuidFields && rawUuidFields.size > 0) {
        for (const field of rawUuidFields) {
          const v = copy[field];
          if (v === undefined || v === null) continue;
          if (!copied) { copy = { ...copy }; copied = true; }
          copy[field] = this.oracleUuidBinding(object, field, v, 'write');
        }
      }
    }

    // [#43139] MySQL: a field over a `BINARY(16)` column is written as the 16
    // bytes its uuid names, and a value that names none is refused. The binding
    // decides per field, so a field of another column keeps its value. [#45994] It
    // also turns the text of a column of several bits into them.
    if (this.isMysql && copy && typeof copy === 'object' &&
        (binaryUuidColumns(this.knex.client, object) ?? wideBitColumns(this.knex.client, object)) !== undefined) {
      for (const field of Object.keys(copy)) {
        const bound = this.oracleUuidBinding(object, field, copy[field], 'write');
        if (bound === copy[field]) continue;
        if (!copied) { copy = { ...copy }; copied = true; }
        copy[field] = bound;
      }
    }

    if (!this.isSqlite) return copy;

    // [#35341] A declared scalar boolean is bound as the text `'1'` / `'0'`.
    // See {@link sqliteBooleanBinding}. Whatever spelling it was written in:
    // every accepted spelling is bound as the boolean it spells, and a value
    // that spells none is refused before any statement is built. See
    // {@link sqliteBooleanWriteReading}. `null` writes NULL, as before.
    const booleanFields = this.booleanFields[object];
    if (booleanFields && booleanFields.length > 0 && copy && typeof copy === 'object') {
      for (const field of booleanFields) {
        // Own-property: a field name may be `constructor` / `valueOf`.
        if (!Object.prototype.hasOwnProperty.call(copy, field)) continue;
        const v = copy[field];
        if (v === undefined || v === null) continue;
        const reading = sqliteBooleanWriteReading(v);
        if (reading === undefined) throw unwritableBooleanError(object, field, v);
        if (!copied) { copy = { ...copy }; copied = true; }
        copy[field] = sqliteBooleanBinding(reading);
      }
    }

    // Safety net: better-sqlite3 can only bind numbers/strings/bigints/buffers/
    // null. Any value still an array or plain object here (a field type not
    // classified as JSON, a `Field.multiple` we didn't catch, or an ad-hoc
    // payload) would otherwise throw a raw TypeError mid-insert. Serialize it
    // to JSON so the write degrades to a stored string instead of a 500.
    for (const key of Object.keys(copy)) {
      const v = copy[key];
      if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v)) {
        if (!copied) { copy = { ...copy }; copied = true; }
        copy[key] = JSON.stringify(v);
      }
    }
    return copy;
  }

  /** The body of `SqlDriver#formatOutput`; the method's docblock there is its contract. */
  static formatOutput(this: Pick<SqliteSerialisationHost, 'booleanFields' | 'columnFieldByObject' | 'dateFields' | 'datetimeFields' | 'isMssql' | 'isMysql' | 'isOracle' | 'isSqlite' | 'jsonFields' | 'knex' | 'mediaFields' | 'numericFields' | 'numericValueFields' | 'timeFields' | 'toDateOnly' | 'toTimeOnly'>, object: string, data: any): any {
    if (!data) return data;

    // [#43139] MySQL: a `BINARY(16)` column's bytes as uuid text, while the row's
    // keys are still the remote columns the catalog names.
    const uuidColumns = this.isMysql ? binaryUuidColumns(this.knex.client, object) : undefined;
    if (uuidColumns && typeof data === 'object') {
      for (const column of Object.keys(data)) {
        if (uuidColumns.has(column.toLowerCase())) data[column] = oracleRaw16AsUuid(data[column]);
      }
    }
    // [#45994] And the bytes of a column of several bits as the text of its bits, unless its field is a yes/no or a number.
    if (this.isMysql && typeof data === 'object' && wideBitColumns(this.knex.client, object) !== undefined) {
      const fields = this.columnFieldByObject[object];
      for (const column of Object.keys(data)) {
        const mapped = mappedColumn(fields, column, false);
        const width = textBitsOf(this, object, mapped === undefined ? column : fields![mapped]!, column)?.width;
        if (width !== undefined) data[column] = presentBits(data[column], width);
      }
    }

    // External columnMap (ADR-0015): rename physical remote-column keys to local
    // field names BEFORE coercion (which is keyed by local field). No-op for
    // managed objects and external objects without a columnMap.
    //
    // The whole row is computed once, from the row the remote answered: every
    // mapped value is read before any is written, so a remote column may be
    // spelled as another field. The row object itself is kept, because
    // `findRows()` relies on it.
    const colToField = this.columnFieldByObject[object];
    if (colToField && typeof data === 'object') {
      // Where the dialect resolves a column name without regard to case, the row
      // key is the remote's own spelling and the map may spell it in another one:
      // it is the same column, and it is presented under the field it is mapped to.
      // A row that also has the map's own spelling comes from a table whose names
      // do differ by case (a SQL Server collation): only that key is the mapped one.
      const exact = comparesColumnNamesExactly(this);
      const renamed: Array<[field: string, column: string]> = [];
      for (const column of Object.keys(data)) {
        const remoteCol = mappedColumn(colToField, column, exact);
        if (remoteCol === undefined || colToField[remoteCol] === column) continue;
        if (remoteCol !== column && Object.prototype.hasOwnProperty.call(data, remoteCol)) continue;
        renamed.push([colToField[remoteCol]!, column]);
      }
      const values = renamed.map(([, column]) => data[column]);
      for (const [, column] of renamed) delete data[column];
      // Explicit columnMap wins: the remote column is the source of truth for
      // this local field, even if a same-named native column also exists.
      renamed.forEach(([localField], i) => { data[localField] = values[i]; });
    }

    // [#31327] SQL Server too: a federated JSON field lives in an `nvarchar`
    // column (SQL Server has no JSON type), so the client hands back the stored
    // TEXT exactly as SQLite does, and the same inverse applies. The catch below
    // is then also what keeps a remote column holding plain, non-JSON text
    // readable as that text.
    if (this.isSqlite || this.isMssql) {
      // The exact inverse of `formatInput`'s `JSON.stringify` (commit 4045b954d). Postgres
      // and MySQL need no arm here because their clients already parse a native
      // `json`/`jsonb` column; SQLite hands back the stored TEXT, so the driver
      // parses it. One codec, three dialects, same answer.
      //
      // Only strings are parsed, and that is load-bearing rather than
      // incidental: a json NUMBER is stored under NUMERIC affinity as INTEGER/
      // REAL and comes back as a JS number, which is already the value that was
      // written — parsing is neither possible nor needed for it.
      //
      // ── Why the catch survives, and what it now means ───────────────────────
      //
      // Nothing this driver writes can reach it: every new value on disk is the
      // output of `JSON.stringify`, so it parses by construction. It is the
      // READ-SIDE REPAIR for rows written before commit 4045b954d — a pre-fix plain string
      // was stored raw (`America/New_York`), and re-quoting it is exactly what
      // {@link backfillCanonicalJsonEncoding} does on the next `syncSchema`.
      // Keeping it here is the same posture `backfillCanonicalDatetimes` takes:
      // correctness must NEVER be contingent on a migration having run, so an
      // un-migrated (or un-migratable, e.g. `skipSchemaSync`) deployment reads a
      // legacy plain string back as that same string — byte-identical to what it
      // read before this change — instead of throwing mid-row.
      //
      // ⚠️ It cannot repair the two classes the pre-fix encoding made ambiguous,
      // and must not pretend to: a legacy TEXT cell that DOES parse (a stored
      // object, or a stored string whose content was valid JSON) and a legacy
      // INTEGER/REAL cell (a number, a boolean, or a number-like string eaten by
      // NUMERIC affinity) are collisions already resolved on disk. Those rows
      // read exactly as they read before this change — the class stops growing;
      // it is not retroactively repaired. See the decision recorded in commit 4045b954d's message.
      const jsonFields = this.jsonFields[object];
      if (jsonFields && jsonFields.length > 0) {
        for (const field of jsonFields) {
          if (data[field] !== undefined && typeof data[field] === 'string') {
            try {
              data[field] = JSON.parse(data[field]);
            } catch {
              // Row from before commit 4045b954d: keep the raw string, which IS its value.
            }
          }
        }
      }

    }

    // ── ADR-0104: the media family reads BOTH encodings, on every dialect ────
    //
    // The addendum's dual-encoding window requires the driver to read a bare id
    // and a legacy JSON-quoted id throughout, on every dialect. SQLite already
    // did — its `jsonFields` pass above parses a quoted cell and its `catch`
    // keeps a bare one, which is why the gap was never a three-dialect one —
    // but Postgres and MySQL had no arm at all: MEASURED on live PG 16.13, a
    // JSON-quoted id sitting in a `varchar` column reads back WITH ITS QUOTES.
    // That column is not hypothetical: `os generate migration --format sql`
    // emits `VARCHAR(2048)` for this family, so a generator-built deployment on
    // a server dialect has been storing `"file_01HXYZ"` and handing it back
    // verbatim (#15771's silent corruption, reproduced on a live cell).
    //
    // ⚠️ Runs on BOTH arms, and it is a REPAIR rather than an arm:
    //
    //   - moved deployment  — the cell is bare, no leading delimiter, no-op;
    //     a cell step 3 has not converted yet still reads correctly.
    //   - unmoved, json column — the client (or the pass above) already parsed
    //     it, so the value here is not a string, no-op.
    //   - unmoved, character column — the corrupt population above. THIS is
    //     the only place the pass changes an answer, and the answer it changes
    //     it to is the id that was written.
    //
    // ⛔ The delimiter test is load-bearing and must not be relaxed to "try
    // parsing everything": a `sys_file` id is word characters and `-`
    // (`isFileIdToken`), so an all-digit id would `JSON.parse` to a NUMBER and
    // `null` / `true` / `false` to non-strings. Only a leading `"`, `{` or `[`
    // can be a JSON encoding of a media value, and none of the three can begin
    // an id, a resolver URL (`https:` / `/api/` / `data:` / `blob:`) or a
    // `data:` URI. A cell that starts with one and does NOT parse keeps its raw
    // string, exactly as the SQLite arm above does.
    const mediaFields = this.mediaFields[object];
    if (mediaFields && mediaFields.length > 0) {
      for (const field of mediaFields) {
        const v = data[field];
        if (typeof v !== 'string' || v.length === 0) continue;
        const head = v[0];
        if (head !== '"' && head !== '{' && head !== '[') continue;
        try {
          data[field] = JSON.parse(v);
        } catch {
          // Not an encoding after all — the raw string IS its value.
        }
      }
    }

    // Numeric scalars handed back as STRINGS are coerced to numbers, on EVERY
    // dialect, so the declared type wins regardless of which dialect stored the
    // value or when the column was created. Only strings are touched — a
    // REAL/INTEGER column already yields a number — and a genuinely non-numeric
    // value (junk legacy data) is left intact rather than turned into NaN.
    // See NUMERIC_SCALAR_TYPES.
    //
    // ⚠️ [#16318] This pass was SQLite-only until the numeric family moved to an
    // exact-decimal column, on the stated premise that string-valued numerics
    // "exist for legacy TEXT-affinity columns, which no other dialect has".
    // That premise is now false and it is THIS change that falsified it, so it
    // is corrected here rather than left as a fossil: measured on live
    // PostgreSQL 16.13, node-postgres parses `real` to a JS `number` and
    // `numeric` to a STRING (`1234567.89` arrives as
    // `'1234567.890000000000000000000000000000'`), and mysql2 does the same for
    // `DECIMAL`. Without this line every `number` / `currency` / `percent` /
    // `slider` / `progress` / `summary` field would start reading back as a
    // string on the two server dialects — a wire-contract break, since
    // `valueSchemaFor` gives the whole class `z.number().finite()`.
    //
    // Two SQLite readings stay exactly as they were: the legacy TEXT-affinity
    // repair this pass was written for, and a fresh column, which knex declares
    // `float` for both the old float arm and the new decimal one.
    //
    // ⚠️ [#16318] The registry is chosen PER DIALECT, and the narrowing is the
    // "new tables only" bound, not a taste. `numericFields` carries the
    // driver-internal aliases `integer` / `int` / `float`, which is how an
    // EXTERNAL, introspected table's columns reach this driver. A PostgreSQL
    // `bigint` is handed back by node-postgres as a STRING precisely because it
    // does not fit a JS double, so running it through `Number()` would silently
    // round it above 2^53 — on a table this change never created. SQLite is the
    // one dialect where the wider set is right, because there the pass exists
    // for legacy TEXT-affinity columns of exactly those alias types.
    //
    // ⚠️ The repair is bounded by the wire contract it restores, and that bound
    // is binary64: `valueSchemaFor` gives this whole class `z.number().finite()`
    // (ADR-0104 D1), so a `find()` result is a JS double however exact the
    // COLUMN is. Measured: a value the driver itself wrote from a JS number
    // round-trips exactly ('1234567.890000000000000000000000000000' → 1234567.89),
    // because the shortest representation is what was stored; a value that was
    // never a double does not ('1234567890123456.123' → 1234567890123456,
    // 2^53+1 → 2^53). ⇒ the exactness this change buys is exact-column-through-
    // a-double: SQL-side writers, `summary` roll-ups computed in SQL and any
    // magnitude at or above 2^53 are bounded by the read seam, not by the
    // column. Widening that is a wire-contract change and is NOT in #16318.
    const numericFields = this.isSqlite
      ? this.numericFields[object]
      : this.numericValueFields[object];
    if (numericFields && numericFields.length > 0) {
      for (const field of numericFields) {
        const v = data[field];
        if (typeof v === 'string' && v.trim() !== '') {
          // The key is the row's address, not a quantity: read as the nearest
          // double it would address another row (see `presentRecordKey`).
          if (field === 'id') {
            data[field] = presentRecordKey(v);
            continue;
          }
          const n = Number(v);
          if (!Number.isNaN(n)) data[field] = n;
        }
      }
    }

    // [ADR-0053 D-F1] (#13973) — the two instant classes present as ONE shape
    // on EVERY dialect: the canonical `YYYY-MM-DDTHH:MM:SS.sssZ` text. Both
    // loops below sat inside the `if (this.isSqlite)` arm above until #13973,
    // and that gate WAS the divergence the card's census measured: on
    // Postgres and MySQL the client library's `Date` left this door as-is,
    // while SQLite handed out text — one value, two runtime types, through the
    // same `any`-shaped record, invisible to the type system. Eight consumers
    // were wrong under it (#13382 in production, #13993–#13999 by reading),
    // all in the direction "expected the text, received a `Date`", none the
    // reverse. The client parsers are NOT touched ([ADR-0053 D-F2]); the
    // driver canonicalises at its own read boundary, here and in
    // `presentReadValue` for the `aggregate()`/`distinct()` doors.

    // Builtin audit timestamps. On SQLite: repair any legacy/raw row stored as
    // a zone-naive, space-separated string (CURRENT_TIMESTAMP or the pre-fix
    // UPDATE stamp) to canonical ISO-8601 with `Z`, idempotent on
    // already-canonical values (ADR-0074). On Postgres/MySQL: fold the
    // client's `Date`. See `presentAuditTimestampOutput`.
    for (const col of AUDIT_TIMESTAMP_COLUMNS) {
      if (data[col] !== undefined) data[col] = presentAuditTimestampOutput(data[col]);
    }

    // Present every `Field.datetime` value as one canonical instant —
    // ISO-8601 with an explicit `Z` — regardless of its on-disk storage form.
    // A SQLite `datetime` column mixes forms: an explicit value bound as a JS
    // `Date` is stored as INTEGER epoch ms, while a `defaultValue: 'NOW()'`
    // slot is TEXT (canonical ISO-`Z` post-fix, or a legacy timezone-naive
    // `CURRENT_TIMESTAMP` string). Without this, reads leak the raw integer or
    // a zone-naive string that `Date.parse` mis-reads as LOCAL time. Folds all
    // shapes to UTC ISO-`Z` and transparently repairs legacy rows with no data
    // migration — mirroring the `Field.date`/numeric read-repairs above and
    // the audit-column repair just above. A Postgres/MySQL `Date` takes the
    // same fold. See `normalizeSqliteDatetimeOutput`.
    const datetimeFields = this.datetimeFields[object];
    if (datetimeFields && datetimeFields.size > 0) {
      for (const field of datetimeFields) {
        if (data[field] !== undefined) {
          data[field] = normalizeSqliteDatetimeOutput(data[field]);
        }
      }
    }

    // [#11782] Present a declared `Field.boolean` as a JSON boolean on the
    // dialects whose STORAGE form is a number: SQLite (INTEGER 0/1) and MySQL
    // (`tinyint(1)`, which mysql2 hands back as a JS number). Postgres stores a
    // real `boolean` and node-pg already parses it, so its stored form IS the
    // presented form and it deliberately stays outside the gate — the same
    // per-dialect posture {@link readPresentationKind} takes for the read doors
    // that return raw builder output (`distinct`; `aggregate` tracks its own
    // result columns per #11635). Before this, the gate was SQLite-only and a
    // declared boolean answered `1`/`0` on MySQL's row-read door while
    // answering `true`/`false` on the other two dialects — and, once #11635
    // presented `min`/`max` everywhere, `find()` and `aggregate()` gave
    // OPPOSITE answers for the same column on the same MySQL connection.
    // Oracle joins for its pre-23ai `NUMBER(1)` flag columns (node-oracledb
    // hands back a JS number); a 23ai `BOOLEAN` already arrives as a boolean,
    // which `Boolean()` leaves as it is.
    if (this.isSqlite || this.isMysql || this.isOracle) {
      const booleanFields = this.booleanFields[object];
      if (booleanFields && booleanFields.length > 0) {
        for (const field of booleanFields) {
          if (data[field] !== undefined && data[field] !== null) {
            data[field] = presentStoredBoolean(data[field]);
          }
        }
      }
    } else {
      // [#45794] PostgreSQL parses a real `boolean` itself, but answers a `bit(1)`
      // column as the text `'0'` or `'1'`.
      for (const field of this.booleanFields[object] ?? []) {
        if (typeof data[field] === 'string') data[field] = presentBitText(data[field]);
      }
    }

    // ADR-0053 Phase 1: present `Field.date` as a timezone-naive `YYYY-MM-DD`
    // string, slicing any stored time component. This transparently repairs
    // legacy rows written as a full timestamp before this normalization, so
    // date-equality works without a data migration. Runs for every dialect.
    const dateFields = this.dateFields[object];
    if (dateFields && dateFields.size > 0) {
      for (const field of dateFields) {
        const v = data[field];
        if (v == null) continue;
        const normalized = this.toDateOnly(v);
        if (normalized !== v) data[field] = normalized;
      }
    }

    // Present `Field.time` as the canonical wall-clock time-of-day (#2004,
    // #3994) — the same `canonicalTimeOfDay` the write and filter paths apply,
    // so storage, comparand and presentation are one shape. On read this
    // transparently repairs legacy rows (full-timestamp text from the old
    // `CURRENT_TIMESTAMP` default, epoch ms from a bound `Date`) with no data
    // migration, and re-pads the fraction Postgres trims (`.5` → `.500`). Runs
    // for every dialect. See `toTimeOnly`.
    const timeFields = this.timeFields[object];
    if (timeFields && timeFields.size > 0) {
      for (const field of timeFields) {
        const v = data[field];
        if (v == null) continue;
        const normalized = this.toTimeOnly(v);
        if (normalized !== v) data[field] = normalized;
      }
    }

    return data;
  }
}

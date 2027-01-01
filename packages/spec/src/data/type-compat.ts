// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * SQL ⇆ ObjectStack field-type compatibility matrix (ADR-0015 §4.6).
 *
 * A pure, dialect-aware module mapping remote SQL column types
 * (`text`, `varchar(255)`, `numeric(10,2)`, `timestamptz`, `jsonb`, …) to
 * ObjectStack field types, and answering "can this remote column back this
 * field type?". Used by `IExternalDatasourceService`:
 *
 *   - `generateObjectDraft` → {@link suggestFieldTypeForSqlType} to draft
 *     `*.object.ts`.
 *   - `validateObject`      → {@link isCompatible} to diff a declared field
 *     against the remote column.
 *
 * Naming: NOT `suggestFieldType` — that name belongs to the typo-correction
 * helper in `shared/suggestions.zod.ts` (invalid authored FieldType →
 * `string[]` of candidates, exported from the root entry). This one is the
 * deterministic SQL-column → FieldType mapper; the two sharing one name was
 * the #4411 dual-source trap (#4539).
 *
 * No I/O, no driver coupling — operates on raw type strings so it can be
 * unit-tested independently and extended per dialect without touching the
 * runtime.
 */

import type { FieldType } from './field.zod';

/**
 * Remote type vocabularies the matrix understands: SQL dialects, plus the two
 * non-SQL ones a federation driver reports (`mongo`'s BSON types, `odata`'s
 * EDM primitives).
 */
export type SqlDialect =
  | 'postgres'
  | 'mysql'
  | 'sqlite'
  | 'snowflake'
  | 'bigquery'
  | 'mongo'
  | 'odata'
  | 'oracle'
  | 'mssql';

/**
 * Result of a compatibility check:
 * - `true`   — exact / safe mapping.
 * - `'lossy'`— usable but information may be lost (e.g. `jsonb` → `text`,
 *   `numeric(38,0)` → JS `number`). Generated drafts flag these `// REVIEW:`.
 * - `false`  — incompatible; the validator emits a `type_mismatch` diff.
 */
export type Compatibility = boolean | 'lossy';

/**
 * Canonical "base" SQL type after stripping parameters/qualifiers and
 * applying dialect aliases. Internal vocabulary the matrix is keyed on.
 */
type CanonicalSqlType =
  | 'text'
  | 'integer'
  | 'bigint'
  | 'decimal'
  | 'float'
  | 'boolean'
  | 'bits'
  | 'date'
  | 'time'
  | 'datetime'
  | 'json'
  | 'uuid'
  | 'binary'
  | 'enum'
  | 'array'
  | 'vector'
  | 'unknown';

/**
 * Per-dialect aliases mapping vendor type names to a {@link CanonicalSqlType}.
 * Only entries that differ from the shared base map (below) need listing.
 */
const DIALECT_ALIASES: Partial<Record<SqlDialect, Record<string, CanonicalSqlType>>> = {
  postgres: {
    int2: 'integer', int4: 'integer', int8: 'bigint', serial: 'integer', bigserial: 'bigint',
    float4: 'float', float8: 'float', numeric: 'decimal', bool: 'boolean',
    timestamptz: 'datetime', timestamp: 'datetime', timetz: 'time',
    jsonb: 'json', json: 'json', uuid: 'uuid', bytea: 'binary', bpchar: 'text',
    citext: 'text', vector: 'vector',
  },
  mysql: {
    tinyint: 'integer', smallint: 'integer', mediumint: 'integer', int: 'integer',
    bigint: 'bigint', double: 'float', real: 'float', decimal: 'decimal',
    datetime: 'datetime', timestamp: 'datetime', tinytext: 'text', mediumtext: 'text',
    longtext: 'text', json: 'json', blob: 'binary', longblob: 'binary', enum: 'enum',
  },
  sqlite: {
    integer: 'integer', int: 'integer', real: 'float', numeric: 'decimal',
    text: 'text', blob: 'binary',
  },
  snowflake: {
    number: 'decimal', int: 'integer', integer: 'integer', bigint: 'bigint',
    float: 'float', double: 'float', string: 'text', varchar: 'text', variant: 'json',
    object: 'json', array: 'array', boolean: 'boolean', timestamp_ntz: 'datetime',
    timestamp_tz: 'datetime', timestamp_ltz: 'datetime', binary: 'binary',
  },
  bigquery: {
    int64: 'bigint', float64: 'float', numeric: 'decimal', bignumeric: 'decimal',
    string: 'text', bytes: 'binary', bool: 'boolean', boolean: 'boolean',
    timestamp: 'datetime', datetime: 'datetime', struct: 'json', json: 'json',
    array: 'array', record: 'json',
  },
  mongo: {
    objectid: 'text', string: 'text', double: 'float', int: 'integer', long: 'bigint',
    decimal: 'decimal', bool: 'boolean', boolean: 'boolean', date: 'datetime',
    object: 'json', array: 'array', bindata: 'binary',
  },
  // OData's EDM primitives (CSDL 4.0 §4.4), lower-cased as `canonicalizeSqlType`
  // reads them, plus the two that only OData v2's CSDL declares: `Edm.DateTime`
  // (a date-time with no zone, a v2 service's usual date column) and `Edm.Time`
  // (a time of day, written as a duration since midnight). Every other v2
  // primitive keeps its v4 name. `Collection(Edm.String)` reaches the table as `collection`: the
  // parameter strip that turns `varchar(255)` into `varchar` drops the element
  // type, and a collection property is an array whatever it holds. Not mapped,
  // so a draft flags them for review: `edm.duration`, the `edm.geography*` /
  // `edm.geometry*` families, and every enum or complex type (a service's own
  // qualified name, never an `edm.` one).
  odata: {
    'edm.string': 'text', 'edm.boolean': 'boolean', 'edm.guid': 'uuid',
    'edm.byte': 'integer', 'edm.sbyte': 'integer', 'edm.int16': 'integer', 'edm.int32': 'integer',
    'edm.int64': 'bigint', 'edm.decimal': 'decimal', 'edm.single': 'float', 'edm.double': 'float',
    'edm.date': 'date', 'edm.timeofday': 'time', 'edm.datetimeoffset': 'datetime',
    'edm.binary': 'binary', 'edm.stream': 'binary', collection: 'array',
    'edm.datetime': 'datetime', 'edm.time': 'time',
  },
  // Oracle Database, as `ALL_TAB_COLUMNS.DATA_TYPE` names its types (the SQL
  // driver re-attaches `DATA_PRECISION` / `DATA_SCALE` to `NUMBER`, and
  // `DATA_LENGTH` to `RAW`). These are the PARAMETER-FREE names; the two
  // families whose parameters change the answer — `NUMBER(p,s)` and
  // `RAW(n)` — are read before the parameter strip, by
  // `oracleParameterisedType` below.
  //
  // `date` is a DATE-TIME in Oracle — the type always carries a time of day —
  // so it maps to `datetime`, and a `date` field over it is lossy (the time is
  // dropped), never exact. `timestamp with local time zone` keeps its whole
  // name only when it arrives without a precision; `timestamp(6) with local
  // time zone` loses the qualifier in the parameter strip and lands on
  // `timestamp` → `datetime`, the same answer. `boolean` is native from
  // Oracle 23ai; on earlier releases a flag is a `NUMBER(1)` or a `CHAR(1)`,
  // and the matrix judges those as the integer and the text they are — a
  // `boolean` field over `NUMBER(1)` is lossy, over `CHAR(1)` incompatible —
  // rather than the driver coercing `'Y'` / `1` into `true` behind the
  // author's back.
  oracle: {
    varchar2: 'text', nvarchar2: 'text', char: 'text', nchar: 'text', clob: 'text', nclob: 'text',
    long: 'text', rowid: 'text', urowid: 'text',
    number: 'decimal', float: 'float', binary_float: 'float', binary_double: 'float',
    date: 'datetime', timestamp: 'datetime', 'timestamp with local time zone': 'datetime',
    raw: 'binary', 'long raw': 'binary', blob: 'binary', bfile: 'binary',
    boolean: 'boolean', json: 'json',
  },
  // Microsoft SQL Server, as `INFORMATION_SCHEMA.COLUMNS.DATA_TYPE` spells it
  // (the parameter strip turns `nvarchar(max)` into `nvarchar`). Two entries
  // OVERRIDE the base map rather than restate it: `timestamp` on SQL Server is
  // the `rowversion` synonym, an 8-byte binary counter and never a date-time,
  // and `bit` is the dialect's only boolean. `xml` is text, which is what the
  // tedious client reads it as. Not mapped, so a draft flags them for review:
  // `sql_variant` (a value of any type), `hierarchyid` and the
  // `geography` / `geometry` spatial types (CLR types the client reads as bytes).
  mssql: {
    nvarchar: 'text', nchar: 'text', ntext: 'text', varchar: 'text', char: 'text', text: 'text',
    xml: 'text', sysname: 'text',
    bit: 'boolean',
    tinyint: 'integer', smallint: 'integer', int: 'integer', bigint: 'bigint',
    decimal: 'decimal', numeric: 'decimal', money: 'decimal', smallmoney: 'decimal',
    float: 'float', real: 'float',
    date: 'date', time: 'time',
    datetime: 'datetime', datetime2: 'datetime', smalldatetime: 'datetime', datetimeoffset: 'datetime',
    uniqueidentifier: 'uuid',
    varbinary: 'binary', binary: 'binary', image: 'binary',
    timestamp: 'binary', rowversion: 'binary',
  },
};

/**
 * Oracle's two type families whose PARAMETERS decide the canonical type — read
 * from the raw string before `canonicalizeSqlType` strips them.
 *
 * ## `NUMBER(p,s)` — the scale decides integral, the precision decides width
 *
 * Oracle has one numeric type; every "integer" column is a `NUMBER` whose
 * scale is zero. So the rule is:
 *
 *  - **scale > 0** → `decimal` (it holds fractions).
 *  - **scale ≤ 0** (integral; a negative scale rounds to tens, hundreds, …, so
 *    the column holds `p − s` digits) → `integer` when those digits are ≤ 9
 *    (always within a 32-bit int), otherwise `bigint`. That includes
 *    `NUMBER(*,0)`, which is what Oracle's `INTEGER` / `INT` / `SMALLINT`
 *    become (38 digits). A `bigint` here is read into a JavaScript `number`,
 *    exact to 2^53 — the same bound every dialect's `bigint` already has —
 *    and it is what lets a legacy `NUMBER(10)` / `INTEGER` foreign key back a
 *    lookup.
 *  - **no precision and no scale** (bare `NUMBER`) → `decimal`: a floating
 *    decimal that may hold fractions, so it never backs a lookup or an
 *    autonumber exactly.
 *
 * The driver spells an unconstrained precision with a scale as `number(*,s)`,
 * Oracle's own DDL spelling.
 *
 * ## `RAW(n)` — sixteen bytes is a UUID
 *
 * `RAW(16)` is the conventional Oracle column for a UUID / GUID (`SYS_GUID()`
 * returns one), so it maps to `uuid`; every other width is `binary`. The
 * reference pairings over it are exact; a `text` field over it is `'lossy'`
 * on oracle: see {@link DIALECT_LOSSY_RULES}.
 *
 * `undefined` for any other spelling — the caller then strips parameters and
 * reads the alias tables as for every dialect.
 */
function oracleParameterisedType(t: string): CanonicalSqlType | undefined {
  const paren = t.indexOf('(');
  if (paren === -1) return undefined;
  const base = t.slice(0, paren).trim();
  const close = t.indexOf(')', paren);
  if (close === -1) return undefined;
  const args = t.slice(paren + 1, close).split(',').map((a) => a.trim());
  if (base === 'raw') {
    return args.length === 1 && args[0] === '16' ? 'uuid' : 'binary';
  }
  if (base !== 'number') return undefined;
  if (args.length > 2) return undefined;
  const precisionText = args[0] ?? '';
  const scaleText = args[1] ?? '0';
  if (!/^-?\d+$/.test(scaleText)) return undefined;
  const scale = Number(scaleText);
  if (scale > 0) return 'decimal';
  if (precisionText === '*') return 'bigint';
  if (!/^\d+$/.test(precisionText)) return undefined;
  const digits = Number(precisionText) - scale;
  return digits <= 9 ? 'integer' : 'bigint';
}

/**
 * [#43516] Whether MySQL or MariaDB reported a `BINARY(16)` column, the 16
 * bytes of `UUID_TO_BIN()`. MySQL has no uuid type, and the SQL driver reads,
 * filters and writes such a column as uuid text. `BINARY` of another width and
 * `VARBINARY(16)`, the usual column for an IP address, stay `binary`.
 */
function isMysqlUuidBytes(rawType: string): boolean {
  return rawType.toLowerCase().split(' ').join('') === 'binary(16)';
}

/**
 * [#45994] Whether a column holds more than one bit: `bit(8)`, as the SQL driver
 * spells one of PostgreSQL or MySQL, or PostgreSQL's `bit varying`. Its value is
 * a text of zeros and ones, and no yes/no. A `bit` with no width is one bit, and
 * so is SQL Server's. SQLite names a type and holds no bits: a `bit(8)` there is
 * a number, and stays what it was.
 */
function isSeveralBits(t: string): boolean {
  const [base, width] = t.split('(', 2) as [string, string?];
  const name = base.trim();
  return name === 'bit varying' || name === 'varbit' || (name === 'bit' && Number.parseInt(width ?? '1', 10) > 1);
}

/**
 * Dialect-agnostic base map of common ANSI/SQL type names to canonical types.
 * Consulted after dialect aliases.
 */
const BASE_ALIASES: Record<string, CanonicalSqlType> = {
  text: 'text', varchar: 'text', char: 'text', character: 'text', string: 'text',
  'character varying': 'text', nvarchar: 'text', nchar: 'text', clob: 'text',
  integer: 'integer', int: 'integer', smallint: 'integer', tinyint: 'integer',
  bigint: 'bigint',
  decimal: 'decimal', numeric: 'decimal', number: 'decimal', money: 'decimal',
  float: 'float', double: 'float', 'double precision': 'float', real: 'float',
  boolean: 'boolean', bool: 'boolean', bit: 'boolean',
  date: 'date',
  time: 'time',
  datetime: 'datetime', timestamp: 'datetime',
  json: 'json', jsonb: 'json',
  uuid: 'uuid', guid: 'uuid',
  binary: 'binary', varbinary: 'binary', blob: 'binary', bytes: 'binary',
  enum: 'enum',
  array: 'array',
  vector: 'vector',
};

/**
 * For each canonical SQL type: the suggested ObjectStack field type plus the
 * set of field types it is exactly / lossily compatible with.
 *
 * Membership is **many-to-many by design**: the question each row answers is
 * "which field types can THIS column serve?", and `isCompatible` is keyed on
 * the column, so one field type appearing under several canonical types is
 * normal and never ambiguous (`text` is exact under `text` / `uuid` / `enum`;
 * `tags` and `multiselect` under `json` / `array`). Adding a type to one row
 * therefore does NOT evict it from another — the two answers are about
 * different columns.
 */
const CANONICAL_TO_FIELD: Record<
  CanonicalSqlType,
  { suggested: FieldType; exact: FieldType[]; lossy: FieldType[] }
> = {
  // `signature` / `qrcode` are in the exact set because an unbounded TEXT
  // column is the platform's OWN emitted physical shape for them (#11875,
  // maintainer ruling 2026-08-25): their stored value is a string — routinely
  // a data-URI — per `STRING_VALUE_TYPES` / `valueSchemaFor`, and
  // `sql-driver.ts` emits them in its text family alongside `richtext` /
  // `code`. Without them here, introspecting a table the driver itself created
  // reported a `text` column holding a signature as NOT exactly compatible
  // with the very field type that wrote it. They stay under `binary` as well,
  // per the many-to-many rule above.
  //
  // `lookup` / `master_detail` are exact under `text`, `integer` and `bigint`
  // as they are under `uuid`: a reference field stores the target record's
  // id, and on a federated object that id is the remote key, which a foreign
  // key column of any of those types carries (`CustomerID int`, an OData
  // `ReferentialConstraint` over `Edm.Int32`). Without them Gate 2 refused, as
  // a `type_mismatch` error, every lookup over a foreign key that is not a
  // UUID.
  //
  // `user` is exact under `text` but NOT under `integer` / `bigint`, unlike
  // the two reference types above: its target is fixed to `sys_user`, so the
  // column holds a PLATFORM user id, whose shape is the platform's and never
  // the remote system's. Measured: better-auth mints a 32-character
  // alphanumeric string for every user it creates (sign-up, admin create,
  // import), and a row written past it through the engine gets the SQL
  // driver's 16-character nanoid. A minted id is never a UUID or an integer;
  // a caller-supplied id is stored verbatim as a string, which is why the
  // `uuid` row keeps `user`. A text column carries it; an integer column
  // cannot hold one, so `user` there stays a `type_mismatch` error.
  text: { suggested: 'text', exact: ['text', 'textarea', 'email', 'url', 'phone', 'markdown', 'html', 'richtext', 'code', 'select', 'color', 'signature', 'qrcode', 'lookup', 'master_detail', 'user'], lossy: [] },
  integer: { suggested: 'number', exact: ['number', 'autonumber', 'rating', 'percent', 'lookup', 'master_detail'], lossy: ['currency', 'boolean'] },
  bigint: { suggested: 'number', exact: ['number', 'autonumber', 'lookup', 'master_detail'], lossy: ['currency'] },
  decimal: { suggested: 'number', exact: ['number', 'currency', 'percent'], lossy: ['rating'] },
  float: { suggested: 'number', exact: ['number', 'currency', 'percent', 'slider'], lossy: [] },
  boolean: { suggested: 'boolean', exact: ['boolean', 'toggle'], lossy: [] },
  // [#45994] `boolean` and `toggle` are lossy, never `false`: an import drafted a
  // `bit(8)` as one until now, and a mismatch stops the server at start under
  // `onMismatch: 'fail'`. `json` is what `bit varying` answered as an unknown type.
  bits: { suggested: 'text', exact: ['text'], lossy: ['boolean', 'toggle', 'json'] },
  date: { suggested: 'date', exact: ['date'], lossy: ['datetime'] },
  time: { suggested: 'time', exact: ['time'], lossy: [] },
  datetime: { suggested: 'datetime', exact: ['datetime'], lossy: ['date'] },
  json: { suggested: 'json', exact: ['json', 'composite', 'repeater', 'record', 'location', 'address', 'tags', 'multiselect'], lossy: ['text'] },
  uuid: { suggested: 'text', exact: ['text', 'lookup', 'master_detail', 'user'], lossy: [] },
  // `signature` stays here deliberately. This row is not a stored-value-shape
  // claim — `file` and `image` are `FILE_REFERENCE_TYPES`, whose stored value
  // is a reference-id STRING, so no member of this set round-trips as bytes.
  // What the row says is that a remote BLOB column can carry this class of
  // CONTENT, which a foreign schema (one ObjectStack did not create — the only
  // kind this matrix is asked about) may well do for a captured signature
  // image. Membership was re-measured when `text` gained the two types: no
  // path in this monorepo stores a `signature` field value as a binary payload
  // — the driver's only `t.binary()` emission is the remote-column
  // introspection mapping, never a field-type mapping — so nothing here is
  // load-bearing for the platform's own writes; it is import-side reach, and
  // removing it would single out `signature` from `file` / `image` on the same
  // axis with no evidence asking for that.
  binary: { suggested: 'file', exact: ['file', 'image', 'signature'], lossy: ['text'] },
  enum: { suggested: 'select', exact: ['select', 'radio', 'text'], lossy: [] },
  array: { suggested: 'multiselect', exact: ['multiselect', 'checkboxes', 'tags', 'json'], lossy: ['text'] },
  vector: { suggested: 'vector', exact: ['vector'], lossy: ['json'] },
  unknown: { suggested: 'text', exact: [], lossy: ['text', 'json'] },
};

/**
 * Reduce a raw SQL type string to its canonical form.
 *
 * Strips length/precision (`varchar(255)` → `varchar`), array suffixes
 * (`text[]` → array), and qualifiers (`timestamp without time zone` →
 * `timestamp`), then applies dialect aliases, then the base map.
 */
export function canonicalizeSqlType(rawType: string, dialect?: SqlDialect): CanonicalSqlType {
  if (!rawType) return 'unknown';
  let t = rawType.trim().toLowerCase();

  // Postgres / generic array notation: `text[]`, `_int4`.
  const isArray = t.endsWith('[]') || t.startsWith('_');
  if (isArray) return 'array';

  // Oracle's NUMBER(p,s) / RAW(n) are decided by their parameters, so they
  // are read before the strip below throws the parameters away.
  if (dialect === 'oracle') {
    const parameterised = oracleParameterisedType(t);
    if (parameterised) return parameterised;
  }
  if (dialect === 'mysql' && isMysqlUuidBytes(t)) return 'uuid';
  if (dialect !== 'sqlite' && isSeveralBits(t)) return 'bits';

  // Drop precision/length: `numeric(10,2)` → `numeric`, `varchar(255)` →
  // `varchar`. Linear substring slice (no regex backtracking).
  const paren = t.indexOf('(');
  if (paren !== -1) t = t.slice(0, paren).trim();

  // Normalise common trailing qualifiers using literal, anchored suffix
  // checks — avoids polynomial-backtracking regexes on uncontrolled input.
  for (const suffix of [' without time zone', ' with time zone', ' unsigned', ' signed']) {
    if (t.endsWith(suffix)) {
      t = t.slice(0, t.length - suffix.length).trim();
      break;
    }
  }

  // `timestamp with time zone` collapsed to `timestamp` above; `timestamptz`
  // handled via alias.
  // Own-property guard on BOTH halves. Either table is a plain object literal,
  // so a bare index resolves `Object.prototype`'s members for an off-vocabulary
  // `rawType`: `constructor` handed the `Object` FUNCTION out of a signature
  // that admits only `CanonicalSqlType` string literals, and it passed the
  // `if (...)` truthiness test on the way. `rawType` is uncontrolled here — it
  // arrives from live database introspection — so the reach is real for a
  // plain-JS caller, which has no compile-time narrowing at all.
  //
  // The refusal value is this function's own declared one, `'unknown'` (the
  // trailing `return`), reached by simply not taking the alias branch. The
  // guard narrows: every alias that answered before is an own key.
  //
  // ⛔ Not a null-prototype table, for the reason the sibling guards in
  // `src/shared/value-domain.zod.ts` and `src/data/driver/config-registry.zod.ts`
  // record: a `__proto__: null` object literal does not type-check against the
  // `Record<…>` annotation at all (TS2353), and the
  // `Object.assign(Object.create(null), …)` spelling that does compile silently
  // COSTS the annotation's exhaustiveness check (TS2741 stopped firing for a
  // table missing a member). A quiet failure is worse than a loud one.
  //
  // ⛔ Not a list of prototype member names either — a guard that names words
  // does not survive the next prototype member, and `toString` / `valueOf` are
  // quiet here only by the accident that `t` is lower-cased first.
  const dialectMap = dialect ? DIALECT_ALIASES[dialect] : undefined;
  if (dialectMap && Object.prototype.hasOwnProperty.call(dialectMap, t) && dialectMap[t]) {
    return dialectMap[t];
  }
  if (Object.prototype.hasOwnProperty.call(BASE_ALIASES, t) && BASE_ALIASES[t]) {
    return BASE_ALIASES[t];
  }

  // `timestamp with time zone` may survive as `timestamp` already mapped;
  // anything else is unknown.
  return 'unknown';
}

/**
 * The ObjectStack field type best suited to back a given remote SQL column.
 * Returns `undefined` only when the type is wholly unrecognised (the caller
 * may fall back to `text` and flag it for review).
 */
export function suggestFieldTypeForSqlType(rawType: string, dialect?: SqlDialect): FieldType | undefined {
  const canonical = canonicalizeSqlType(rawType, dialect);
  if (canonical === 'unknown') return undefined;
  return CANONICAL_TO_FIELD[canonical].suggested;
}

/**
 * The ONE place a dialect moves a pairing to `'lossy'` that the
 * dialect-agnostic {@link CANONICAL_TO_FIELD} answers otherwise. Two moves,
 * one rule per (dialect, canonical type), and both only ever toward `'lossy'`
 * — never exact, never suggested — so a draft carries a `// REVIEW:` marker
 * and validation warns instead of passing silently or failing:
 *
 * - `demoteExact` — the EXACT pairings of the canonical type named here,
 *   which this dialect can only half-serve, answer `'lossy'` here.
 *   `oracle` / `uuid` → `text`: the SQL driver reads a `RAW(16)` column as a
 *   lower-case hyphenated UUID string, and binds a comparison comparand, a
 *   written value and a by-id key for it as `HEXTORAW(?)` over that string's
 *   hex digits (#31390). A reference field over it — a `lookup` or
 *   `master_detail` keyed by a `SYS_GUID()` column, a `user` — is filtered,
 *   written and resolved by the very string it reads, so those pairings stay
 *   exact. A `text` field is still half-served: its pattern operators
 *   (`$contains`, `$startsWith`, `$like`, …) are not bound through
 *   `HEXTORAW`, so they match the column as the text Oracle converts a
 *   `RAW` to (its 32 hex digits, upper case, no hyphens), not as the string
 *   it reads; a fragment of that string with a hyphen, or in the case it is
 *   read in, answers no row instead of a refusal.
 *   `mysql` / `uuid` → `text`, for a `BINARY(16)` column: the same half
 *   service, with the pattern operators matched against the stored bytes.
 * - `addLossy` — field types the base row answers `false` for, which this
 *   dialect's column can carry with loss.
 *   `mssql` / `text`: SQL Server (before its 2025 `json` type) keeps JSON in
 *   `nvarchar(max)`, and the SQL driver writes a `json` field and a
 *   multi-value field (`tags`, `multiselect`) there as JSON text and parses it
 *   back on read. Lossy, because the column does not enforce JSON, and because
 *   JSON-array membership (`$contains`) and `$empty` on a multi-value field
 *   are refused on this dialect rather than approximated. Without the rule,
 *   validation reported every such field as a type mismatch on the very
 *   column shape the driver relies on (#31327).
 *   `mysql` / `uuid` → `file`, `image`, `signature`, for a `BINARY(16)`
 *   column: an import drafted it as a `file` field until #43516, and such an
 *   object passed validation. Answered `false`, it would stop the server at
 *   start under `onMismatch: 'fail'`.
 *
 * `spelled` narrows a rule to the columns reported in one spelling: MariaDB's
 * own `UUID` type is the same canonical type, and its text is matched whole.
 */
interface DialectLossyRule {
  readonly spelled?: (rawType: string) => boolean;
  readonly demoteExact?: readonly FieldType[];
  readonly addLossy?: readonly FieldType[];
}

const DIALECT_LOSSY_RULES: Partial<Record<SqlDialect, Partial<Record<CanonicalSqlType, DialectLossyRule>>>> = {
  oracle: { uuid: { demoteExact: ['text'] } },
  mysql: { uuid: { spelled: isMysqlUuidBytes, demoteExact: ['text'], addLossy: ['file', 'image', 'signature'] } },
  mssql: { text: { addLossy: ['json', 'tags', 'multiselect'] } },
};

/**
 * Whether a remote SQL column type can back the given ObjectStack field type.
 *
 * @returns `true` (exact), `'lossy'` (usable with possible loss), or `false`.
 */
export function isCompatible(
  rawType: string,
  fieldType: FieldType,
  dialect?: SqlDialect,
): Compatibility {
  const canonical = canonicalizeSqlType(rawType, dialect);
  const entry = CANONICAL_TO_FIELD[canonical];
  const declared = dialect ? DIALECT_LOSSY_RULES[dialect]?.[canonical] : undefined;
  const rule = declared?.spelled?.(rawType.trim()) === false ? undefined : declared;
  if (entry.exact.includes(fieldType)) return rule?.demoteExact?.includes(fieldType) ? 'lossy' : true;
  if (entry.lossy.includes(fieldType) || rule?.addLossy?.includes(fieldType)) return 'lossy';
  // Unknown remote types are permissive-but-lossy against text/json only,
  // already encoded in CANONICAL_TO_FIELD.unknown.
  return false;
}

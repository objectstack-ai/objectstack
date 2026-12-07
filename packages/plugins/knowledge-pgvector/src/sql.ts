// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The SQL of the pgvector store: its schema, its two kinds of table, and the
 * statements the adapter runs. Identifiers are inlined (PostgreSQL cannot bind
 * one) and so are held to {@link SAFE_IDENTIFIER} before they reach a string;
 * every value is a bind parameter.
 */

/** A lower-case PostgreSQL identifier this module inlines: a schema name. */
export const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * The schema the store's tables live in, unless the plugin is given another.
 * A schema of its own, never the platform's: object tables live in the
 * connection's `search_path` schema (`current_schema()`), and the platform's
 * schema-drift readings (`os migrate plan`, the driver's introspection) read
 * that schema only — so a table here can neither collide with an object table
 * nor be reported as drift.
 */
export const DEFAULT_KNOWLEDGE_SCHEMA = 'os_knowledge';

/** The generation table: one row per generation of a source. */
export const GENERATION_TABLE = 'knowledge_generation';

/**
 * The state of a generation row: `active` (the one searched), `building` (the
 * one a build under a new fingerprint fills), `retired` (replaced, its
 * passages being deleted in batches).
 */
export type GenerationState = 'active' | 'building' | 'retired';

/** The passage table of one vector width: `knowledge_vec_d<dimensions>`. */
export function vectorTable(dimensions: number): string {
  if (!Number.isInteger(dimensions) || dimensions < 1) {
    throw new RangeError(`knowledge-pgvector: vector dimensions must be a positive integer, got ${String(dimensions)}`);
  }
  return `knowledge_vec_d${dimensions}`;
}

/** `"schema"."table"`, for an identifier already held to {@link SAFE_IDENTIFIER}. */
export function qualified(schema: string, table: string): string {
  return `"${schema}"."${table}"`;
}

/** The statements that make the store's schema and its generation table. */
export function schemaDdl(schema: string): string[] {
  return [
    `CREATE SCHEMA IF NOT EXISTS "${schema}"`,
    `CREATE TABLE IF NOT EXISTS ${qualified(schema, GENERATION_TABLE)} (
  source_id text NOT NULL,
  generation integer NOT NULL,
  fingerprint text,
  recipe_hash text,
  dim integer NOT NULL,
  model text,
  state text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, generation)
)`,
    // One active generation per source, and one under construction (ADR-0161
    // K7). A generation being deleted is `retired` and held by neither.
    `CREATE UNIQUE INDEX IF NOT EXISTS "${GENERATION_TABLE}_active" ON ${qualified(schema, GENERATION_TABLE)} (source_id) WHERE state = 'active'`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "${GENERATION_TABLE}_building" ON ${qualified(schema, GENERATION_TABLE)} (source_id) WHERE state = 'building'`,
  ];
}

/**
 * The statements that make the passage table of one width. `vectorType` is
 * the extension's `vector` type, qualified with the schema the extension is
 * installed in.
 */
export function vectorTableDdl(schema: string, dimensions: number, vectorType: string): string[] {
  const table = vectorTable(dimensions);
  return [
    `CREATE TABLE IF NOT EXISTS ${qualified(schema, table)} (
  source_id text NOT NULL,
  generation integer NOT NULL,
  chunk_id text NOT NULL,
  document_id text NOT NULL,
  source_record_id text,
  organization_id text,
  content text NOT NULL,
  title text,
  heading_path jsonb,
  doc_hash text,
  chunk_hash text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  embedding ${vectorType}(${dimensions}) NOT NULL,
  PRIMARY KEY (source_id, generation, chunk_id)
)`,
    `CREATE INDEX IF NOT EXISTS "${table}_document" ON ${qualified(schema, table)} (source_id, generation, document_id)`,
    // A search narrowed to the records its caller may read (a `record` scope
    // term) reads only those records' passages of the generation.
    `CREATE INDEX IF NOT EXISTS "${table}_record" ON ${qualified(schema, table)} (source_id, generation, source_record_id)`,
    keywordIndexDdl(schema, dimensions),
    metadataIndexDdl(schema, dimensions),
  ];
}

/** The name of the metadata index of the passage table of one width. */
export function metadataIndexName(dimensions: number): string {
  return `${vectorTable(dimensions)}_metadata`;
}

/**
 * The statement that makes the metadata index of the passage table of one
 * width: a GIN index on `metadata` with the `jsonb_path_ops` operator class,
 * which serves `@>` (containment) and nothing else. A search narrowed by a
 * `metadata` scope term ({@link metadataScopeForms}) reads the passages in
 * scope through it instead of computing the distance of every passage of the
 * generation. Built without `CONCURRENTLY`, as the table's other indexes: an
 * interrupted concurrent build leaves an invalid index of this name, which
 * `IF NOT EXISTS` would then take for a made one.
 */
export function metadataIndexDdl(schema: string, dimensions: number): string {
  return `CREATE INDEX IF NOT EXISTS "${metadataIndexName(dimensions)}" ON ${qualified(schema, vectorTable(dimensions))} USING gin (metadata jsonb_path_ops)`;
}

/**
 * A scope id that a stored JSON number can print as: the text form
 * PostgreSQL gives a `numeric` (`jsonb` keeps its numbers as one) — an
 * optional minus, digits without a leading zero, an optional fraction, never
 * an exponent.
 */
const NUMERIC_TEXT = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

/** A surrogate without its pair, which the driver sends as U+FFFD. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** `text` as the driver sends a text parameter: each lone surrogate as U+FFFD. */
function wellFormed(text: string): string {
  return text.replace(LONE_SURROGATE, '\uFFFD');
}

/**
 * The `jsonb` values a `metadata` scope term on `field` holds for, as
 * containment (`metadata @> value`), which the metadata index
 * ({@link metadataIndexDdl}) serves: for each id, `{field: id}` and
 * `{field: [id]}` as strings, and, for an id a stored number prints as, the
 * same two with the id as a number.
 *
 * A superset of the term's matches, never the match itself: a stored number
 * is contained by every number of equal value (`1.50` by `1.5`), whatever its
 * text, so the search keeps the exact match beside this one. Each value is
 * JSON text for a bound `jsonb[]`; the id and the field are written well-formed
 * first, as the driver sends a text parameter (a lone surrogate as U+FFFD), so
 * the containment compares the same characters the exact match does.
 */
export function metadataScopeForms(field: string, ids: readonly string[]): string[] {
  const key = JSON.stringify(wellFormed(field));
  const forms: string[] = [];
  for (const raw of ids) {
    const id = wellFormed(raw);
    const text = JSON.stringify(id);
    forms.push(`{${key}:${text}}`, `{${key}:[${text}]}`);
    if (NUMERIC_TEXT.test(id)) forms.push(`{${key}:${id}}`, `{${key}:[${id}]}`);
  }
  return forms;
}

/**
 * The text-search configuration of the keyword leg: `simple` — lower-cased
 * words, no stemming and no stop words, so a code or a name is matched as it
 * is written, in any language the parser splits into words.
 */
export const TS_CONFIG = `'simple'::regconfig`;

/** The `tsvector` of a passage the keyword leg matches, the expression its GIN index is built on. */
export const PASSAGE_TSVECTOR = `to_tsvector(${TS_CONFIG}, content)`;

/** The name of the keyword index of the passage table of one width. */
export function keywordIndexName(dimensions: number): string {
  return `${vectorTable(dimensions)}_content_tsv`;
}

/**
 * The statement that makes the keyword index of the passage table of one
 * width: a GIN index on {@link PASSAGE_TSVECTOR}. An expression index, so no
 * column is added and no row is rewritten; PostgreSQL keeps it in step with
 * every write, delete and drop of the table's rows.
 */
export function keywordIndexDdl(schema: string, dimensions: number): string {
  return `CREATE INDEX IF NOT EXISTS "${keywordIndexName(dimensions)}" ON ${qualified(schema, vectorTable(dimensions))} USING gin (${PASSAGE_TSVECTOR})`;
}

/** The shortest term (in characters) matched on the `tsvector`; a shorter one is matched as a substring ({@link containsOperator}). */
export const WORD_MIN_CHARS = 3;

/**
 * A character the `simple` parser does not split a run of text at: Han,
 * Hiragana, Katakana and Hangul, and the marks 々, 〆 and 〇 a run holds. A run
 * of them is one `tsvector` word, so a term holding one is matched as a
 * substring ({@link containsOperator}), never as a word.
 */
export const UNSEGMENTED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3005-\u3007]/u;

/** Whether a term is matched on the `tsvector` (a word of three characters or more the parser splits), not as a substring. */
export function isWordTerm(term: string): boolean {
  return [...term].length >= WORD_MIN_CHARS && !UNSEGMENTED.test(term);
}

/** A `LIKE` / `ILIKE` pattern that holds `term` anywhere, its `%`, `_` and `\\` matched literally (the default escape). */
export function containsPattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * The operator a term not matched on the `tsvector` is matched by: `LIKE` for
 * a term without a cased letter (a piece of Han, kana or Hangul, a figure),
 * where the case folding of `ILIKE` can find nothing more and costs several
 * times as much on every row it reads; `ILIKE` for a term holding one.
 */
export function containsOperator(term: string): 'LIKE' | 'ILIKE' {
  return term.toLowerCase() === term.toUpperCase() ? 'LIKE' : 'ILIKE';
}

/** The text a vector is bound as: pgvector's `[x,y,…]` literal. */
export function vectorLiteral(vector: readonly number[]): string {
  return `[${vector.map((x) => (Number.isFinite(x) ? String(x) : '0')).join(',')}]`;
}

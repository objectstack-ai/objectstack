// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ASCII fold and the `$like` pattern language — the text-match helpers
 * every JS evaluation face shares, declared once.
 *
 * Zod-free on purpose (#40029): `@objectstack/formula` and the console's
 * first load evaluate `$icontains` / `$like` with these, and a module that
 * imported the filter SCHEMAS would carry the whole schema graph onto every
 * page that only needs to compare two strings. `filter.zod.ts` re-exports
 * every name here, so `@objectstack/spec/data` serves the same functions as
 * before; `@objectstack/spec/browser-safe` serves them too.
 */

// ============================================================================
// The ASCII fold — ONE implementation for every JS evaluation face (#6520)
// ============================================================================

/** `A`..`Z`, and the `a`..`z` they fold onto. The domain #4706 Q1 = A pinned. */
const ASCII_UPPER_FIRST = 0x41; // 'A'
const ASCII_UPPER_LAST = 0x5a; // 'Z'
const ASCII_CASE_DELTA = 0x20; // 'a' - 'A'

/**
 * [#6520] Fold a string's ASCII case, and NOTHING else — the `$icontains`
 * comparison domain, as a function.
 *
 * ## Why this is in the spec and not four times in four packages
 *
 * `$icontains` has five JS evaluation faces (`driver-memory`'s query path and
 * analytics face, `driver-mongodb`, objectql's `having`,
 * `@objectstack/formula`'s `matchesFilterCondition`; a sixth, `driver-memory`'s
 * reference matcher, was retired by commit `8fec76a2b`) plus three SQL compilers in
 * `service-analytics`. Every one of them needs the same fold, and this repo has
 * already measured what happens when such a rule is written out per package:
 * *"a list written out here would agree with the spec on the day it was typed
 * and never again"* (`driver-memory/src/filter-refusal.ts`, on the operator
 * vocabulary) — the #3948 shape, reached through the fold instead of the word
 * list. One definition means a fold that is wrong is wrong everywhere at once,
 * which is the only way these faces can be held to one answer.
 *
 * ## Why not `toLowerCase()`
 *
 * `String.prototype.toLowerCase()` is the FULL Unicode fold: it maps `É` to `é`
 * and `МОСКВА` to `москва`. The contract says those must NOT match (#4706 Q1 =
 * A), and the reason is not preference — SQLite has no ICU in this repo's build,
 * so its `lower()` folds ASCII only, and three of the five drivers are SQLite
 * underneath. A Unicode promise here would be one the SQL family could not keep,
 * so a JS face that reaches for `toLowerCase()` does not merely differ from the
 * ruling: it re-opens the divergence the ruling closed. `FILTER_TEXT_CASES`'
 * `CAFÉ` / `café` pair is the row that catches it.
 *
 * The same trap wears a second disguise on the regex-evaluating faces: a
 * `RegExp` built with the `i` flag ALSO folds the whole Unicode range. Those
 * faces take {@link asciiCaseInsensitiveRegexSource}, not an `i` flag.
 *
 * @see asciiCaseInsensitiveContains — the containment test built on this.
 * @see https://github.com/objectstack-ai/objectstack/issues/4706 (the ruling)
 * @see https://github.com/objectstack-ai/objectstack/issues/6520 (the JS faces)
 */
export function foldAsciiCase(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    out += code >= ASCII_UPPER_FIRST && code <= ASCII_UPPER_LAST
      ? String.fromCharCode(code + ASCII_CASE_DELTA)
      : value[i];
  }
  return out;
}

/**
 * [#6520] Does `haystack` contain `needle`, ignoring ASCII case only?
 *
 * The `$icontains` predicate for every face that can compare two JS strings
 * directly — objectql's `having` and `formula` (and `driver-memory`'s reference
 * matcher until commit `8fec76a2b` retired it). The fold
 * runs on BOTH sides, which is the half that is easy to get wrong: folding only
 * the comparand compares a folded needle against a raw haystack and matches just
 * the rows that were already lower-case. `FILTER_TEXT_CASES`' first row (an
 * upper-case row from a lower-case comparand) is the one that catches it, and
 * `driver-sql`'s emitter carries the same note over its own two-sided fold.
 */
export function asciiCaseInsensitiveContains(haystack: string, needle: string): boolean {
  return foldAsciiCase(haystack).includes(foldAsciiCase(needle));
}

/**
 * [#6520] `comparand` as a regular-expression SOURCE that matches it LITERALLY,
 * ignoring ASCII case only.
 *
 * For the faces that cannot fold the stored value because they hand a pattern to
 * an engine rather than comparing two strings: `driver-memory`'s mingo query
 * path and its analytics face, and `driver-mongodb`'s translator. Neither can
 * apply {@link foldAsciiCase} to the column, so the fold has to live in the
 * PATTERN — each ASCII letter becomes the two-member character class `[Aa]`,
 * which folds that position on both sides without touching any other character.
 *
 * Two properties, and the second is the one an `i` flag would destroy:
 *
 * - **The comparand is LITERAL.** Every regex metacharacter is escaped, so
 *   `a.b` matches `a.b` and not `axb` — the `$regex` defect #4706 retired the
 *   operator over, restated as a requirement (`FILTER_TEXT_CASES`' `.` row).
 * - **The fold is ASCII-ONLY.** `É` is not an ASCII letter, so it is emitted as
 *   itself and compares literally. A `new RegExp(source, 'i')` would fold it and
 *   fail the `CAFÉ` row — so callers pass NO flags. The returned source is
 *   already case-insensitive exactly where the contract says it should be.
 */
export function asciiCaseInsensitiveRegexSource(comparand: string): string {
  let out = '';
  for (let i = 0; i < comparand.length; i++) {
    const ch = comparand[i];
    const code = comparand.charCodeAt(i);
    if (code >= ASCII_UPPER_FIRST && code <= ASCII_UPPER_LAST) {
      out += `[${ch}${String.fromCharCode(code + ASCII_CASE_DELTA)}]`;
    } else if (code >= ASCII_UPPER_FIRST + ASCII_CASE_DELTA && code <= ASCII_UPPER_LAST + ASCII_CASE_DELTA) {
      out += `[${String.fromCharCode(code - ASCII_CASE_DELTA)}${ch}]`;
    } else {
      // Escape every regex metacharacter — the comparand is text, not a pattern.
      out += /[\\^$.*+?()[\]{}|/]/.test(ch) ? `\\${ch}` : ch;
    }
  }
  return out;
}

// ============================================================================
// The `$like` pattern language — ONE definition for every face (#7536)
// ============================================================================

/**
 * [#7536] Does this `$like`/`$ilike` pattern end in a LONE, unpaired backslash?
 *
 * Such a pattern is REFUSED everywhere rather than given a meaning, because the
 * backends could not be made to agree on one: Postgres raises `LIKE pattern
 * must not end with escape character` at query time, while a JS translation
 * would have to invent an answer ("literal backslash"? "dropped"?) that SQL
 * then contradicts. A shape that cannot mean one thing on every backend is
 * refused at the door — the same direction #5041/#5234 settled for
 * uncompilable comparands. The check is shared so the refusal fires on the
 * SAME patterns at every face; each face wraps it in its own ADR-0112
 * `INVALID_FILTER` envelope.
 */
export function hasDanglingLikeEscape(pattern: string): boolean {
  let backslashes = 0;
  for (let i = pattern.length - 1; i >= 0 && pattern[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 1;
}

/** U+0000, spelled by code point so no source file ever holds the raw byte. */
const LIKE_PATTERN_NUL = String.fromCharCode(0x00);

/**
 * [#20041] Does this `$like`/`$ilike` pattern hold U+0000 (NUL) anywhere?
 *
 * Such a pattern is REFUSED everywhere rather than answered, for the reason
 * {@link hasDanglingLikeEscape} gives for its own shape: the backends cannot be
 * made to agree on what it means. The SQLite faces (`driver-sql` on SQLite,
 * `driver-sqlite-wasm`, `driver-turso` on both transports) compile `$like` to
 * `GLOB` over {@link likePatternToGlobPattern}'s translation, and SQLite reads a
 * pattern only up to its first U+0000 — so the pattern is CUT there, silently,
 * and matches a different set of rows than {@link likePatternToRegexSource}
 * gives the JS faces. Measured on every SQLite face: `'%'` followed by U+0000
 * returned every non-NULL row, where the JS translation returns only the values
 * that END in U+0000; `'a'` + U+0000 + `'b'` returned `'a'` as well. SQLite has
 * no NUL-safe pattern primitive to compile to instead: `LIKE` cuts the same way,
 * `replace()` cannot target U+0000, and `instr()` has no wildcards.
 *
 * So the check is shared, and every face that refuses a dangling escape refuses
 * this too, in its own ADR-0112 `INVALID_FILTER` envelope. It judges the
 * PATTERN only, and an escaped U+0000 (a backslash before it) holds one as
 * well. A pattern without U+0000 matched against a STORED value holding one is
 * a different question, and no refusal of the pattern can reach it.
 */
export function hasNulInLikePattern(pattern: string): boolean {
  return pattern.includes(LIKE_PATTERN_NUL);
}

/**
 * [#7536] A `$like`/`$ilike` pattern as a regular-expression SOURCE with the
 * SAME meaning — the one translation every JS evaluation face must share, for
 * the reason {@link foldAsciiCase} gives: a translation written per package
 * agrees with the spec on the day it is typed and never again.
 *
 * The pattern language, translated element by element — and a "character"
 * throughout is one Unicode code point, never one UTF-16 code unit:
 *
 * - `%` → `[\s\S]*` — any sequence of code points, including empty and
 *   including newlines (SQL `LIKE` has no "dot-all" concept; `%` crosses line
 *   boundaries).
 * - `_` → `[\s\S]` — exactly one code point, any code point.
 * - `\x` → the character `x`, literally, whatever `x` is — this is how a
 *   caller matches a literal `%`, `_` or `\`. (Postgres and MySQL read an
 *   escaped ordinary character the same way.)
 * - every other character → itself, regex-escaped, and — when `foldAscii` is
 *   set ($ilike) — an ASCII letter becomes its two-member character class
 *   (`[Aa]`), the {@link asciiCaseInsensitiveRegexSource} fold, so the fold
 *   lives in the pattern and callers pass NO regex flags (an `i` flag folds
 *   Unicode, which is the #4706 Q1 = A boundary violation).
 * - the whole source is anchored `^…$`: `LIKE` matches the WHOLE value, so a
 *   wildcard-free pattern is an exact comparison, not a substring search.
 *
 * ## [#20143] The source means this ONLY under the `u` flag
 *
 * A source carries no flags, and without `u` a JavaScript `RegExp` reads its
 * input one UTF-16 code unit at a time: `[\s\S]` is then ONE HALF of an emoji,
 * so `_` missed a stored `😀`, `__` matched it, and `a_b` missed `a😀b`. The
 * SQLite faces compile `_` to GLOB's `?` ({@link likePatternToGlobPattern}),
 * which counts code points — the reading SQL gives `_` — so the same REST
 * filter answered two row sets by driver. Compiled with `u`,
 * `[\s\S]` is one code point and `[\s\S]*` never splits one.
 * {@link likePatternToRegExp} is that compilation — the one every JS face
 * takes, so no face chooses its own flags; ⛔ never hand this source to
 * `new RegExp` without `u`.
 *
 * The `u` flag is strict about escapes, and this translation stays inside it:
 * the only characters it ever escapes are the regex syntax characters and `/`
 * (`\ ^ $ . * + ? ( ) [ ] { } |` and `/`), exactly the identity escapes `u`
 * accepts. Every other character — every other ASCII punctuation mark included
 * — is emitted bare, where `u` reads it as itself. A character outside the
 * BMP, escaped or not, is emitted as its whole surrogate pair, which `u` reads
 * as the one code point it is.
 *
 * Throws a plain `Error` on a dangling trailing escape — gate with
 * {@link hasDanglingLikeEscape} first to refuse in your own envelope; the
 * throw here is the backstop that keeps a missed gate from minting a pattern
 * with an invented meaning.
 */
export function likePatternToRegexSource(pattern: string, foldAscii = false): string {
  if (hasDanglingLikeEscape(pattern)) {
    throw new Error(
      `LIKE pattern ${JSON.stringify(pattern)} ends with a lone unpaired backslash; ` +
        'write "\\\\\\\\" to match a literal backslash.',
    );
  }
  let out = '^';
  for (let i = 0; i < pattern.length; i++) {
    let ch = pattern[i];
    let literal = false;
    if (ch === '\\') {
      // Guarded above: a trailing `\` cannot reach here.
      ch = pattern[++i];
      literal = true;
    }
    if (!literal && ch === '%') {
      out += '[\\s\\S]*';
      continue;
    }
    if (!literal && ch === '_') {
      out += '[\\s\\S]';
      continue;
    }
    const code = ch.charCodeAt(0);
    if (foldAscii && code >= ASCII_UPPER_FIRST && code <= ASCII_UPPER_LAST) {
      out += `[${ch}${String.fromCharCode(code + ASCII_CASE_DELTA)}]`;
    } else if (
      foldAscii
      && code >= ASCII_UPPER_FIRST + ASCII_CASE_DELTA
      && code <= ASCII_UPPER_LAST + ASCII_CASE_DELTA
    ) {
      out += `[${String.fromCharCode(code - ASCII_CASE_DELTA)}${ch}]`;
    } else {
      out += /[\\^$.*+?()[\]{}|/]/.test(ch) ? `\\${ch}` : ch;
    }
  }
  return `${out}$`;
}

/**
 * [#20143] A `$like`/`$ilike` pattern as a compiled `RegExp` — the
 * {@link likePatternToRegexSource} translation under the `u` flag, the one
 * compilation in which `_` is one code point (see that function's
 * `u`-flag section). Every JS face that hands a pattern to an engine takes this
 * rather than calling `new RegExp` itself: `driver-memory`'s mingo query path
 * on both of its doors, and {@link matchesLikePattern}. Owning the flag here
 * is what keeps a face from compiling the source without it.
 *
 * No `i` flag, ever — the `$ilike` fold is ASCII-only and lives in the source
 * (`foldAscii`), for the reason {@link asciiCaseInsensitiveRegexSource} gives.
 * Throws on a dangling trailing escape, exactly like the source translation —
 * gate with {@link hasDanglingLikeEscape}.
 */
export function likePatternToRegExp(pattern: string, foldAscii = false): RegExp {
  return new RegExp(likePatternToRegexSource(pattern, foldAscii), 'u');
}

/**
 * [#7536] Does `value` match the `$like`/`$ilike` `pattern`? The predicate for
 * every face that holds both strings in JS — {@link likePatternToRegExp},
 * evaluated, so `_` is one code point here as on every SQL face (#20143).
 * `foldAscii` selects the `$ilike` fold (ASCII only).
 */
export function matchesLikePattern(value: string, pattern: string, foldAscii = false): boolean {
  return likePatternToRegExp(pattern, foldAscii).test(value);
}

/**
 * [#7536] A `$like`/`$ilike` pattern as an equivalent SQLite **GLOB** pattern.
 *
 * ## Why the SQLite family cannot just pass the pattern to `LIKE`
 *
 * `$like` is case-SENSITIVE (the #4706 Q2 = A contract its `$contains` sibling
 * already answers), and SQLite's `LIKE` folds ASCII case unconditionally.
 * #6518 measured every way out of that and landed on `GLOB`, which is
 * case-exact by definition: `PRAGMA case_sensitive_like` is CONNECTION-global,
 * so one query would redefine every other query on the connection, and
 * `CAST(col AS BLOB) LIKE ?` is not portable enough to be the answer — whether
 * `LIKE` is false for a BLOB operand is fixed when SQLite is COMPILED, by
 * `SQLITE_LIKE_DOESNT_MATCH_BLOBS`, so that construct means two DIFFERENT
 * things on the two SQLite builds this repo ships. Measured over the shared
 * `FILTER_TEXT_ROWS` fixture, `{name: {$contains: 'acme'}}` compiled to it:
 *
 * | build | `SQLITE_LIKE_DOESNT_MATCH_BLOBS` | rows |
 * |---|---|---|
 * | better-sqlite3 13.0.3 (SQLite 3.53.4) | compiled in | `[]` |
 * | sql.js 1.14.1 (SQLite 3.49.1) | absent | `['1','2']` — `ACME Corp` AND `acme corp` |
 *
 * That divergence is disqualifying on its own, without any claim about what the
 * construct returns: the flag is upstream of us, so the meaning is a property of
 * how a backend's SQLite was BUILT. And this file is exactly where that bites —
 * three of the five backends are SQLite underneath (driver-sql on
 * better-sqlite3, driver-sqlite-wasm, driver-turso on both transports), and
 * those are NOT the same build: the two rows above ARE two of the three. `GLOB`
 * has no such dependency — measured, it answers `['2']` on BOTH builds — and
 * `typeof CAST(name AS BLOB)` is `'blob'` on both, so the CAST is not the part
 * that differs; `LIKE`'s blob rule is. Without this translation `$like` would
 * mean one thing on Postgres and another on SQLite — the divergence #6518
 * closed for `$contains`, re-opened one operator over.
 *
 * `GLOB` has a DIFFERENT pattern language, which is the whole reason this is a
 * translation and not an escape:
 *
 * | LIKE | GLOB | note |
 * |---|---|---|
 * | `%` | `*` | any sequence, including empty |
 * | `_` | `?` | exactly one character — one code point, the reading {@link likePatternToRegExp} gives the JS faces |
 * | `\x` | `x`, escaped | the caller's literal, whatever `x` is |
 * | `*` `?` `[` | `[*]` `[?]` `[[]` | GLOB's OWN metacharacters, which are ORDINARY characters to LIKE — this is the direction a hand-written escape forgets, and forgetting it is the `%`-matches-every-row bypass (#5567) wearing GLOB's clothes |
 * | `]` | `]` | needs no escape: every `[` above becomes a class that closes itself, so no unclosed class survives for a later `]` to terminate |
 *
 * Shared from the spec rather than written per driver for the reason
 * {@link foldAsciiCase} gives: `driver-sql`'s emitter and `driver-turso`'s
 * remote transport compile the same operator independently, and a translation
 * written twice agrees on the day it is typed and never again.
 *
 * Throws on a dangling trailing escape, exactly like
 * {@link likePatternToRegexSource} — gate with {@link hasDanglingLikeEscape}.
 */
export function likePatternToGlobPattern(pattern: string): string {
  if (hasDanglingLikeEscape(pattern)) {
    throw new Error(
      `LIKE pattern ${JSON.stringify(pattern)} ends with a lone unpaired backslash; ` +
        'write "\\\\\\\\" to match a literal backslash.',
    );
  }
  const globEscape = (ch: string) => (/[*?[]/.test(ch) ? `[${ch}]` : ch);
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      // Guarded above: a trailing `\` cannot reach here.
      out += globEscape(pattern[++i]);
      continue;
    }
    if (ch === '%') { out += '*'; continue; }
    if (ch === '_') { out += '?'; continue; }
    out += globEscape(ch);
  }
  return out;
}

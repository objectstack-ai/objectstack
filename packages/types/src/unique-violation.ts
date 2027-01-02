// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one named predicate for "is this driver error a unique-constraint
 * violation?" (#6250).
 *
 * ## The defect this retires
 *
 * Before this module the repo carried **four** hand-written, mutually different
 * answers to that single question — no two covering the same dialects:
 *
 * | where | judged by | covered |
 * |:---|:---|:---|
 * | `service-messaging`'s `isUniqueViolation()` | 3 codes + 3 message substrings | all three |
 * | `@objectstack/rest`'s `mapDataError` | `unique constraint` / `unique violation` only | **no MySQL** |
 * | `@objectstack/rest`'s `sanitizeRowError` | three column-extracting regexes | all three |
 * | `driver-sql`'s inline regex | `unique constraint failed\|duplicate entry\|duplicate key value` | all three |
 *
 * The REST row is the one a user could feel. Its verdict decides whether a
 * conflict comes back as the API contract's `409 UNIQUE_VIOLATION` (a
 * registered code in `packages/spec/src/api/error-code-ledger.zod.ts`) or as a
 * generic `500 INTERNAL_ERROR`, and MySQL's phrasing —
 * `ER_DUP_ENTRY: Duplicate entry 'acme@example.com' for key 'idx_email_unique'`
 * — matches neither substring. Measured on `origin/main` before this change,
 * through the real `mapDataError`:
 *
 * ```
 * mysql, bare message      => 500 INTERNAL_ERROR      ← the reported defect
 * mysql, knex-prefixed SQL => 500 DATABASE_ERROR      ← second spelling, same hole
 * postgres, SQLSTATE only  => 500 INTERNAL_ERROR      ← the code channel was unread
 * sqlite,   message        => 409 UNIQUE_VIOLATION
 * postgres, message        => 409 UNIQUE_VIOLATION
 * ```
 *
 * So the hole was never MySQL-only: it was "the mapping reads one channel
 * (message substrings) of the two that drivers actually use". SQLite and
 * Postgres were invisible survivors because their prose happens to contain the
 * words the substring test looks for.
 *
 * ## Why a predicate rather than a wider heuristic
 *
 * `looksLikeInternalErrorLeak` (one file over) answers a **different**
 * question — "would echoing this text leak server internals?" — and the 409
 * mapping used to be nested *inside* its true-branch, so a message had to look
 * like a leak before it could be recognised as a conflict. Those two questions
 * have no reason to agree, and MySQL is the case where they don't. Widening the
 * leak heuristic to reach the conflict branch would have coupled them harder
 * and quietly reclassified unrelated driver text as safe-to-expose; naming the
 * conflict question separately unpicks them instead. Same move as #5841's
 * `isMissingTableError`, and the same reason.
 *
 * ## Home
 *
 * `@objectstack/types` because every consumer of the question already depends
 * on it, so adopting the predicate never adds an edge. This module deliberately
 * imports nothing but its sibling that reads Oracle's and SQL Server's text.
 *
 * ## The second question, answered separately
 *
 * `isUniqueViolationError` answers yes/no. **Which column** conflicted is a
 * different question with a different failure mode, so it is a different export:
 * {@link uniqueViolationColumn}, added by #6544 under the maintainer's
 * 2026-08-08 ruling. Read its doc comment before touching either — the two are
 * gated on each other and the column answer is deliberately narrower than the
 * boolean.
 *
 * ## ⚠️ The INVERSE question lives next door — do not merge them
 *
 * `isUnbackedConflictTargetError` (`unbacked-conflict-target.ts`, #8567) asks
 * whether the database refused an `ON CONFLICT` target because **no unique
 * index exists** for it. This predicate asks whether one **exists and was
 * violated**. Same neighbourhood, same vocabulary, inverse verdicts:
 * answering an unbacked target with a 409 `UNIQUE_VIOLATION` tells the client
 * to change a value when nothing collided, and answering a real conflict with
 * "add a unique index" sends an operator after an index that is already there.
 * Neither predicate may grow a limb belonging to the other.
 *
 * ⚠️ This predicate WAS on the wrong side of that line, and #8590 moved it
 * back. The `message` limb used to read `unique constraint` as a bare word
 * pair, which matched every sentence containing those two words **including
 * the ones saying the constraint is absent**. Since #8590 the limb requires a
 * VIOLATION phrasing — `unique constraint failed` (SQLite) or
 * `violates unique constraint` (Postgres) — so a sentence that merely mentions
 * a unique constraint no longer answers yes. The reasoning, and the measured
 * sentences that forced it, are on {@link UNIQUE_VIOLATION} below;
 * `unique-violation-absence-sentences.test.ts` pins the absence sentences and
 * `unbacked-conflict-target.test.ts` pins both predicates' verdicts per dialect,
 * so neither the fix nor a fresh drift can land silently in either direction.
 */

import { oracleUniqueTargets } from './federated-constraint-text.js';

/**
 * One dialect vocabulary, in the three channels drivers actually use.
 *
 * Same shape as `@objectstack/metadata`'s `DriverErrorSignature` — deliberately,
 * because it is the shape the drivers force: Postgres puts SQLSTATE on `code`,
 * mysql2 puts a symbolic name on `code` *and* a number on `errno`, and the
 * SQLite family often gives nothing but prose.
 */
interface UniqueViolationSignature {
    /** `error.code` — Postgres SQLSTATE, mysql2's symbolic name, SQLite's extended result code. */
    readonly codes: ReadonlySet<string>;
    /** `error.errno` — MySQL/MariaDB's numeric equivalent of the same condition. */
    readonly errnos: ReadonlySet<number>;
    /** `error.message` — the only channel a knex-wrapped or SQLite-family error reliably carries. */
    readonly message: RegExp;
}

/**
 * The union of every unique-violation signal the four pre-existing
 * implementations encoded, plus the `errno` channel their `code`-only reads
 * missed.
 *
 * **Seeded from what real drivers emit, not invented here.** Every entry traces
 * to one of the four inventoried implementations; nothing was added on a guess:
 *
 *  - `23505` — PostgreSQL SQLSTATE `unique_violation` (from `service-messaging`).
 *  - `ER_DUP_ENTRY` — mysql2's symbolic name for 1062 (from `service-messaging`).
 *  - `SQLITE_CONSTRAINT_UNIQUE` — better-sqlite3 / libsql extended result code
 *    (from `service-messaging`).
 *  - `1062` — the same MySQL condition on the channel mysql2 *also* sets. The
 *    one addition, and not a new dialect: `@objectstack/metadata`'s
 *    `driver-error-classification.ts` (this package since commit 6a180e42d; it was
 *    `metadata/src/utils/schema-sync-errors.ts`) already reads `errno`
 *    alongside `code` for exactly
 *    these drivers, so a code-only read is a known gap rather than a decision.
 *  - `UNIQUE_VIOLATION` — the PLATFORM's own registered code
 *    (`error-code-ledger.zod.ts`), added by commit 56c093c4d when `driver-memory` grew
 *    field-level uniqueness. It is not a dialect and not a heuristic: it is
 *    the value the platform already uses to MEAN "unique violation", so a
 *    limb reading it is a tautology, with none of the false-positive risk the
 *    message limbs are rationed against. It is also load-bearing rather than
 *    cosmetic — see the note below.
 *
 *  - `ORA-00001` — Oracle's one code for a unique or a primary key broken by a
 *    row, as node-oracledb states it on `code` ([#46598]). On the `codes`
 *    channel alone: its number names the condition exactly, and its text needs no
 *    limb. SQL Server has no entry, because it states `EREQUEST` for every
 *    refusal and its text (`Cannot insert duplicate key in object …`) is
 *    already a `duplicate key` sentence.
 *
 * The message limbs are a **superset of what `mapDataError` already treated as
 * 409**, which is what makes routing REST through this predicate incapable of
 * narrowing a verdict a client relies on today:
 *
 *  - `unique constraint failed` — SQLite's `UNIQUE constraint failed: t.c`.
 *  - `violates unique constraint` — Postgres' `... violates unique constraint
 *    "..."`. These two replaced a single bare `unique constraint` limb that was
 *    inherited verbatim from the REST branch; see "Why a VIOLATION phrasing"
 *    below for the sentences that forced the split. Both dialects' genuine
 *    spellings are preserved exactly — that was the constraint on the fix.
 *  - `unique violation` — inherited verbatim from the same limb (SQLSTATE
 *    23505's condition name, which some transports render as prose).
 *  - `duplicate key` — Postgres' `duplicate key value violates ...`
 *    (from `service-messaging` and `driver-sql`). ⛔ Not `duplicate key update`
 *    ([#48444]): that is MySQL's upsert clause, which knex writes before the
 *    diagnostic of EVERY error such a statement meets, a deadlock included.
 *  - `duplicate entry` — MySQL's `Duplicate entry 'x' for key 'i'`
 *    (from `service-messaging` and `driver-sql`). **This is the limb whose
 *    absence made every MySQL conflict a 500.**
 *
 * Deliberately NOT here: bare `constraint failed`, which SQLite emits for
 * NOT NULL and FOREIGN KEY too. A predicate that says "unique" too often is a
 * worse bug than the one being fixed — a not-null violation answered as
 * `409 UNIQUE_VIOLATION` tells the client to change a value that is not the
 * problem, and 409 is a status an SDK will not retry.
 *
 * ## Why a VIOLATION phrasing, not the word pair (#8590)
 *
 * The limb used to be a bare `unique constraint`, and a word pair is not a
 * condition: databases put those two words in sentences that say a unique
 * constraint is **ABSENT** just as readily as in ones that say a row broke it.
 * Both spellings below were raised on real servers — SQLite via
 * better-sqlite3, PostgreSQL 16.13 via `pg` 8.22.0, both through knex 3.3.0 —
 * and the bare limb answered `true` to every one of them:
 *
 * ```
 * # SQLITE — no unique index backs the ON CONFLICT target (#8445, #8590)
 *   ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint
 *
 * # POSTGRES 42830 — a FOREIGN KEY referencing a non-unique column
 *   there is no unique constraint matching given keys for referenced table "t"
 * ```
 *
 * The Postgres sentence is why this is an allowlist of violation phrasings and
 * not a negative lookahead on SQLite's sentence. #8590 was filed believing the
 * collision was SQLite-only and that Postgres escaped "by luck of word order";
 * measuring the dialects for the fix found 42830, where Postgres puts the same
 * two words adjacent in its own absence sentence. A lookahead keyed on the
 * SQLite wording answers `true` there — it is a blocklist, and it can only ever
 * enumerate the absence sentences somebody already tripped over. Requiring a
 * violation phrasing inverts the default to match this module's stated one:
 * **unrecognised is `false`**, so a sentence nobody has measured is not a
 * conflict until a limb says it is.
 *
 * ⚠️ The sqlite / postgres / mysql families were measured on live servers for
 * #8590, in both directions, including MySQL's `Duplicate entry` path; SQL
 * Server and Oracle, which hold external tables only, for #46598. A dialect
 * added later needs its violation spelling added HERE, measured
 * off a thrown error — not a loosened limb.
 *
 * ## Why an in-process driver's refusal had to be recognised here (commit 56c093c4d)
 *
 * A driver that raises a conflict this predicate does not recognise is not
 * merely "less well mapped" — it WEDGES the engine's autonumber resync.
 * `ObjectQL.createWithAutonumberResync` drops the stale counter, re-seeds from
 * the store and re-issues only when `isUniqueViolationError` says the rejection
 * was a conflict; when it says no, the error propagates with the counter still
 * warm, so the next insert collides too, one number at a time — #5495's PROBE3
 * storm, which that branch exists to eliminate. Before commit 56c093c4d `driver-memory`
 * enforced no uniqueness at all and the question never arose; the moment it
 * refuses a duplicate, an unrecognised refusal would trade a silent duplicate
 * for a non-converging insert loop. Recognising the platform's own code is what
 * keeps the trade honest, and it is why the limb belongs on the `codes` channel
 * rather than in prose the driver would have to imitate a dialect to emit.
 */
const UNIQUE_VIOLATION: UniqueViolationSignature = {
    codes: new Set(['23505', 'ER_DUP_ENTRY', 'SQLITE_CONSTRAINT_UNIQUE', 'ORA-00001', 'UNIQUE_VIOLATION']),
    errnos: new Set([1062]),
    message: /unique constraint failed|violates unique constraint|unique violation|duplicate key(?! update)|duplicate entry/i,
};

/**
 * [#48444] The platform's code for a statement that lost to another transaction
 * (a deadlock, a lock that was not free in time). The driver's refusal keeps the
 * dialect's error as its `cause`, whose message starts with the statement and its
 * values, so the `message` limb would be read on the row's own text.
 */
const LOCK_CONFLICT = 'LOCK_CONFLICT';

/** How far to follow an `error.cause` chain — drivers wrap, but not deeply. */
const MAX_CAUSE_DEPTH = 4;

/**
 * Whether a thrown driver error is a unique/primary-key constraint violation.
 *
 * Reads all three channels in turn — `code`, `errno`, `message` — then one step
 * down the `cause` chain, because pool and query-builder layers re-throw with
 * the original attached. A plain string is judged on the message channel, so a
 * caller that has already unwrapped `err.message` can pass it straight in.
 *
 * **Unrecognised is always `false`.** The default has to be "not a conflict":
 * a false positive relabels an unrelated failure as the client's fault (a 409
 * an SDK will not retry, pointing at a value that is fine), while a false
 * negative costs only the generic envelope that was the status quo.
 *
 * @param error - the thrown value, of any shape.
 *
 * @example
 * ```ts
 * catch (error) {
 *   if (isUniqueViolationError(error)) return conflict();  // 409 UNIQUE_VIOLATION
 *   throw error;
 * }
 * ```
 */
export function isUniqueViolationError(error: unknown): boolean {
    return matchesUniqueViolation(error, 0);
}

function matchesUniqueViolation(error: unknown, depth: number): boolean {
    if (error === null || error === undefined || depth > MAX_CAUSE_DEPTH) return false;

    if (typeof error === 'string') return UNIQUE_VIOLATION.message.test(error);
    if (typeof error !== 'object') return false;

    const err = error as { code?: unknown; errno?: unknown; message?: unknown; cause?: unknown };

    if (err.code === LOCK_CONFLICT) return false;
    if (typeof err.code === 'string' && UNIQUE_VIOLATION.codes.has(err.code)) return true;
    // Postgres drivers hand SQLSTATE back as a string; a numeric `code` is
    // MySQL's errno wearing the other field's name, so it is judged as one.
    if (typeof err.code === 'number' && UNIQUE_VIOLATION.errnos.has(err.code)) return true;
    if (typeof err.errno === 'number' && UNIQUE_VIOLATION.errnos.has(err.errno)) return true;
    if (typeof err.message === 'string' && UNIQUE_VIOLATION.message.test(err.message)) return true;

    return matchesUniqueViolation(err.cause, depth + 1);
}

/* ------------------------------------------------------------------------- *
 *  #6544 — which column conflicted
 * ------------------------------------------------------------------------- */

/**
 * SQLite names the offending **columns** directly, as `table.column` pairs:
 * `UNIQUE constraint failed: sys_user.email`. Captured to end-of-line because
 * knex prefixes the failing statement, so the useful part is always the tail.
 */
const SQLITE_TARGETS = /unique constraint failed:\s*([^\n]*)/i;

/**
 * Postgres names the offending **columns** only in its `DETAIL:` line —
 * `Key (email)=(acme@example.com) already exists.` — which node-postgres puts
 * on `error.detail` and knex flattens into the message. The trailing `=(`
 * is required: it is what separates this form from the constraint-name form
 * (`violates unique constraint "sys_user_email_key"`), which names an INDEX.
 *
 * An expression index (`Key (lower(email))=(…)`) cannot match, because the
 * capture forbids `)` — which is the correct answer: `lower(email)` is not a
 * column.
 */
const POSTGRES_DETAIL_TARGETS = /\bkey \(([^)]+)\)=\(/i;

/** SQLite's other spelling, for a partial or expression index: `UNIQUE constraint failed: index 'x'`. */
const SQLITE_INDEX_FORM = /^index\b/i;

/** What a column name may look like once the table qualifier and quoting are stripped. */
const PLAIN_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/;

/** Strip quoting and any `table.` qualifier from one constraint target. */
function bareIdentifier(raw: string): string {
    const stripped = raw.trim().replace(/[`"'[\]]/g, '');
    const dot = stripped.lastIndexOf('.');
    return dot >= 0 ? stripped.slice(dot + 1) : stripped;
}

/**
 * The organization key part a `unique: 'organization'` (or `unique: true`)
 * declaration adds in front of the authored column (ADR-0120 D3, keyed plain
 * since ADR-0131 D1): `(organization_id, invoice_no)`. It is the SCOPE of the
 * uniqueness, not a value anybody typed — the platform stamps it from the
 * writer's organization. {@link uniqueViolationField} sets it aside;
 * {@link uniqueViolationColumn} does not.
 */
const IMPLIED_ORGANIZATION_KEY_PART = 'organization_id';

/**
 * One dialect's list of constraint targets as the key's column names, or
 * `undefined` when any part is not determinably a column (an expression part,
 * a quoted oddity).
 *
 * `setAsideOrganization` is {@link uniqueViolationField}'s question: the
 * implied organization key part is dropped first, so
 * `(organization_id, invoice_no)` answers `['invoice_no']`, and a key whose
 * ONLY part is `organization_id` still answers that column.
 */
function keyColumns(targets: string, setAsideOrganization: boolean): string[] | undefined {
    const names = targets.split(',').map(bareIdentifier);
    const counted =
        setAsideOrganization && names.length > 1
            ? names.filter((name) => name !== IMPLIED_ORGANIZATION_KEY_PART)
            : names;
    if (counted.length === 0 || !counted.every((name) => PLAIN_IDENTIFIER.test(name))) return undefined;
    return counted;
}

/**
 * Reduce one dialect's list of constraint targets to THE conflicting column,
 * or `undefined` when there is not exactly one that is determinably a column.
 *
 * A composite key resolves to `undefined` on purpose: there is no single
 * offending column, and picking the first is the same class of wrong answer as
 * returning an index name — it points a form at `tenant_id` when what the user
 * typed twice was `email`.
 *
 * With `setAsideOrganization`, `(organization_id, invoice_no)` answers
 * `invoice_no`, while `(organization_id, department, code)` still answers
 * `undefined` — see {@link keyColumns}.
 */
function soleColumn(targets: string, setAsideOrganization: boolean): string | undefined {
    const columns = keyColumns(targets, setAsideOrganization);
    return columns !== undefined && columns.length === 1 ? columns[0] : undefined;
}

/**
 * The composite reading of one dialect's targets: the key's columns when there
 * are AT LEAST TWO and every one is determinably a column, else `undefined`.
 * A single column is {@link soleColumn}'s answer, never this one's.
 */
function compositeColumns(targets: string, setAsideOrganization: boolean): readonly string[] | undefined {
    const columns = keyColumns(targets, setAsideOrganization);
    return columns !== undefined && columns.length > 1 ? columns : undefined;
}

/** The reading a text's constraint targets are reduced by — {@link soleColumn} or {@link compositeColumns}. */
type TargetReading<T> = (targets: string, setAsideOrganization: boolean) => T | undefined;

function columnFromText<T>(text: string, setAsideOrganization: boolean, read: TargetReading<T>): T | undefined {
    const sqlite = SQLITE_TARGETS.exec(text);
    if (sqlite) {
        const targets = sqlite[1].trim();
        // `index 'idx_email_unique'` is an index name, not a column. Refuse.
        return SQLITE_INDEX_FORM.test(targets) ? undefined : read(targets, setAsideOrganization);
    }

    const postgres = POSTGRES_DETAIL_TARGETS.exec(text);
    if (postgres) return read(postgres[1], setAsideOrganization);

    // Oracle 23ai lists the key's columns; an older release names the constraint alone.
    const oracle = oracleUniqueTargets(text);
    if (oracle !== undefined) return read(oracle, setAsideOrganization);

    // MySQL deliberately has no limb here — see the doc comment on
    // `uniqueViolationColumn`. `Duplicate entry 'x' for key 'i'` names `i`,
    // which is an INDEX, and this function does not guess columns from indexes.
    return undefined;
}

function findUniqueViolationColumn<T>(
    error: unknown,
    depth: number,
    setAsideOrganization: boolean,
    read: TargetReading<T>,
): T | undefined {
    if (error === null || error === undefined || depth > MAX_CAUSE_DEPTH) return undefined;

    if (typeof error === 'string') return columnFromText(error, setAsideOrganization, read);
    if (typeof error !== 'object') return undefined;

    const err = error as { message?: unknown; detail?: unknown; cause?: unknown };

    if (typeof err.message === 'string') {
        const fromMessage = columnFromText(err.message, setAsideOrganization, read);
        if (fromMessage !== undefined) return fromMessage;
    }
    // node-postgres keeps the `DETAIL:` line off the message and on its own
    // field, so for the driver we actually ship this is where the column is.
    if (typeof err.detail === 'string') {
        const fromDetail = columnFromText(err.detail, setAsideOrganization, read);
        if (fromDetail !== undefined) return fromDetail;
    }

    return findUniqueViolationColumn(err.cause, depth + 1, setAsideOrganization, read);
}

/**
 * Which column a unique-constraint violation was raised on — or `undefined`
 * when the dialect did not determinably name one (#6544).
 *
 * ## The contract, and why it is this narrow
 *
 * **A value comes back only when the identifier the driver printed is
 * determinably a COLUMN.** When a dialect names an *index* instead — MySQL's
 * `Duplicate entry 'a@b.com' for key 'idx_email_unique'`, Postgres'
 * `violates unique constraint "sys_user_email_key"`, SQLite's
 * `UNIQUE constraint failed: index 'idx_lower_email'` — the answer is
 * `undefined`, never the index name.
 *
 * That is the maintainer's 2026-08-08 ruling on #6544, and the reasoning is the
 * caller's, not this module's: **an index name mistaken for a column is worse
 * than no answer at all.**
 *
 *  - the import refusals and the trash restore report it as the refusal's
 *    `field`, the key a form focuses its input by. An index name there points
 *    the user at a field that does not exist on the object, so they cannot act
 *    on it; `undefined` merely leaves `field` out. [#26867] The column is the
 *    field's API key, so it is never the end user's sentence — that names the
 *    field by the label the engine resolves from it. (The engine's unique
 *    envelope and the HTTP data doors ask {@link uniqueViolationField}.)
 *  - #5495's autonumber-retry branch asks a yes/no question of the answer —
 *    "is the conflicting column the autonumber field?" — and an index name
 *    produces a *wrong retry decision*, not a vaguer one.
 *
 * ⛔ **The accepted cost: MySQL deployments usually get no column.** MySQL's
 * duplicate-entry message names the index and never the column, so there is
 * nothing here to read. That is deliberate. Do not "improve" this by deriving a
 * column from an index name (`idx_email_unique` → `email`, or MySQL 8's
 * `for key 'sys_user.email'` → `email`): index names are free-form, a
 * deployment's may match no column at all, and a plausible-looking wrong field
 * is exactly the failure this export exists to avoid. If MySQL must name
 * columns, the answer is a schema lookup of the index — a different, wider
 * contract — not a guess in this function.
 *
 * A **composite** key is `undefined` for the same reason: `Key (tenant_id,
 * email)=(…)` has no single offending column, and naming the first is the same
 * class of wrong answer. That includes an organization-scoped unique field's
 * `(organization_id, FIELD)`, and here the `undefined` is load-bearing: the
 * autonumber routing reads a named column as "every reservation on this field
 * collided", and in a batch spanning two organizations the column cannot say
 * WHICH organization's counter collided — `undefined` sends it to the per-row
 * data probe, which can. The user-facing question is a different one, answered
 * by {@link uniqueViolationField}.
 *
 * ## What it reads
 *
 * Gated on {@link isUniqueViolationError}, so a NOT NULL or FOREIGN KEY failure
 * can never reach the extraction — SQLite's `NOT NULL constraint failed: t.c`
 * shares its shape with the positive and is refused at the gate, not by the
 * patterns. Then `message`, then `detail` (node-postgres keeps its `DETAIL:`
 * line there), then one step down the `cause` chain, bounded exactly as the
 * predicate's walk is. A bare string is read as a message, so a caller holding
 * only `err.message` can pass it straight in.
 *
 * @param error - the thrown value, of any shape.
 * @returns the conflicting column, or `undefined` when none is determinable.
 *
 * @example
 * ```ts
 * const column = uniqueViolationColumn(error);
 * if (column !== undefined && column !== reservation.field) throw error; // not ours
 * ```
 */
export function uniqueViolationColumn(error: unknown): string | undefined {
    if (!isUniqueViolationError(error)) return undefined;
    return findUniqueViolationColumn(error, 0, false, soleColumn);
}

/**
 * Which FIELD a unique-violation refusal should name to the writer — the
 * column {@link uniqueViolationColumn} would name, except that the implied
 * organization key part is set aside first.
 *
 * A field declared `unique: 'organization'` (or `unique: true`) is enforced by
 * the composite `(organization_id, FIELD)`, so the driver reports
 * `UNIQUE constraint failed: t.organization_id, t.invoice_no` (SQLite) or
 * `Key (organization_id, invoice_no)=(…)` (Postgres). The organization part is
 * the scope the platform stamped from the writer's organization, never a value
 * the writer typed, so the field the refusal is about is determinable: the
 * other part, `invoice_no` — the field the declaration sits on. The engine's
 * unique envelope (`DuplicateRecordError.field` and its `fieldLabel`) and the
 * HTTP data doors' `409 UNIQUE_VIOLATION` body read this answer.
 *
 * Every other refusal of {@link uniqueViolationColumn} stands, for the same
 * "a wrong field name is worse than none" reason:
 *
 *  - more than one AUTHORED column left over is still a composite —
 *    `(organization_id, department, code)` names none;
 *  - only `organization_id` is set aside: an object whose
 *    `tenancy.tenantField` names another column keys on that column, which the
 *    driver's text cannot tell from an authored one, so such a composite names
 *    none;
 *  - a key whose ONLY part is `organization_id` names that column;
 *  - index names (MySQL, SQLite's `index 'x'`, Postgres' constraint name) and
 *    expression parts (the legacy `COALESCE(organization_id, '__global__')`)
 *    name none.
 *
 * ⛔ Not a routing answer: the autonumber retry must keep asking
 * {@link uniqueViolationColumn}, whose composite `undefined` is what sends a
 * batch spanning several organizations to the per-row data probe.
 *
 * @param error - the thrown value, of any shape.
 * @returns the field the refusal names, or `undefined` when none is determinable.
 *
 * @example
 * ```ts
 * const field = uniqueViolationField(error);
 * return {
 *   error: 'A record with this value already exists',
 *   code: 'UNIQUE_VIOLATION',
 *   ...(field ? { field } : {}),
 * };
 * ```
 */
export function uniqueViolationField(error: unknown): string | undefined {
    if (!isUniqueViolationError(error)) return undefined;
    return findUniqueViolationColumn(error, 0, true, soleColumn);
}

/**
 * The columns of a COMPOSITE unique key the driver named, organization part
 * set aside exactly as {@link uniqueViolationField} sets it aside — or
 * `undefined` when the refusal is not determinably a composite of columns.
 *
 * This is the reading {@link uniqueViolationField} refuses to reduce to one
 * field: SQLite's `UNIQUE constraint failed: t.organization_id, t.plant,
 * t.cost_week` and Postgres' `Key (organization_id, plant, cost_week)=(…)`
 * both answer `['plant', 'cost_week']`. It answers only where every part is a
 * plain column name and at least two remain, so it never overlaps
 * {@link uniqueViolationField}: a key that reduces to one field is that
 * function's answer, and this one's `undefined`.
 *
 * ⛔ **Driver text is evidence, not a verdict.** The columns are what the store
 * printed, and a column is not yet a field the writer can be told about: an
 * object keyed on a `tenancy.tenantField` other than `organization_id` prints
 * that column beside the authored ones, and the text cannot tell them apart.
 * So a caller names these to a writer ONLY after matching the whole set to a
 * unique index the object DECLARES (the engine's `DuplicateRecordError` does
 * exactly that) — never by printing them as they come. Index names (MySQL,
 * SQLite's `index 'x'`, a Postgres constraint name) and expression parts name
 * nothing here either, for the reason {@link uniqueViolationColumn} gives.
 *
 * @param error - the thrown value, of any shape.
 * @returns the composite key's columns in the driver's order, or `undefined`.
 */
export function uniqueViolationColumns(error: unknown): readonly string[] | undefined {
    if (!isUniqueViolationError(error)) return undefined;
    return findUniqueViolationColumn(error, 0, true, compositeColumns);
}

/**
 * The three sentences that name a unique INDEX. The row's own values can stand
 * before the name, so {@link uniqueViolationIndex} takes the last match.
 */
const INDEX_NAMES: readonly RegExp[] = [
    /unique constraint failed:\s*index\s+'([^'\n]+)'/gi,
    /violates unique constraint "([^"\n]+)"/gi,
    // MySQL 8.0.19 and later write `table.index`, MariaDB and older servers the index alone.
    /for key '(?:[^'.\n]+\.)?([^'\n]+)'/gi,
];

function findUniqueViolationIndex(error: unknown, depth: number): string | undefined {
    if (error === null || error === undefined || depth > MAX_CAUSE_DEPTH) return undefined;
    const err = (typeof error === 'string' ? { message: error } : error) as { constraint?: unknown; message?: unknown; cause?: unknown };
    // node-postgres states the name on a field of its own.
    if (typeof err.constraint === 'string' && err.constraint !== '') return err.constraint;
    if (typeof err.message === 'string') {
        for (const pattern of INDEX_NAMES) {
            const name = [...err.message.matchAll(pattern)].pop()?.[1];
            if (name !== undefined) return name;
        }
    }
    return findUniqueViolationIndex(err.cause, depth + 1);
}

/**
 * The name of the unique INDEX a violation was raised on, or `undefined` when
 * the database stated none: MySQL names every key so, PostgreSQL every
 * constraint, and SQLite an index with an expression in it.
 *
 * ⛔ **It names no column, and a caller never derives one from it**: the reasons
 * are on {@link uniqueViolationColumn}. Its one use is to be compared, whole,
 * with the names of the indexes an object DECLARES, by a caller that holds the
 * declaration. The engine does so for a `unique: 'company'` key, whose company
 * part is an expression, so no database lists its columns in a readable way.
 *
 * @param error - the thrown value, of any shape.
 */
export function uniqueViolationIndex(error: unknown): string | undefined {
    return isUniqueViolationError(error) ? findUniqueViolationIndex(error, 0) : undefined;
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #6250 — the predicate's own package-local pins.
 *
 * **Deliberately NOT a second dialect table.** The dialect vocabulary — every
 * Postgres / MySQL / SQLite sample, on both the code and the message channel,
 * with its negatives — lives in exactly one place,
 * `@objectstack/rest`'s `rest-unique-violation-dialects.test.ts`, where it is
 * driven through the predicate AND the REST envelope in the same run. Restating
 * it here would rebuild the very fork this predicate exists to retire: two
 * tables that can be taught a dialect independently, which is how four
 * implementations came to disagree about MySQL in the first place. (The table
 * cannot live here instead: `@objectstack/types` cannot import
 * `@objectstack/rest`.)
 *
 * What this file covers is what a table of realistic driver errors cannot
 * express — the shapes the predicate is handed by CALLERS rather than by
 * drivers, and the boundaries of its search.
 */

import { describe, it, expect } from 'vitest';
import { isUniqueViolationError, uniqueViolationColumn, uniqueViolationColumns, uniqueViolationField, uniqueViolationIndex } from './unique-violation.js';

describe('isUniqueViolationError — input shapes', () => {
    it('accepts a bare string, for callers that already unwrapped `err.message`', () => {
        expect(isUniqueViolationError('UNIQUE constraint failed: sys_user.email')).toBe(true);
        expect(isUniqueViolationError('NOT NULL constraint failed: sys_user.email')).toBe(false);
    });

    it.each([
        ['undefined', undefined],
        ['null', null],
        ['a number', 42],
        ['a boolean', false],
        ['an empty object', {}],
        ['an error with no message', new Error()],
    ])('is not a conflict: %s', (_label, value) => {
        expect(isUniqueViolationError(value)).toBe(false);
    });

    it('reads a numeric `code` as MySQL\'s errno wearing the other field\'s name', () => {
        expect(isUniqueViolationError({ code: 1062 })).toBe(true);
        expect(isUniqueViolationError({ code: 1452 })).toBe(false);
    });

    /**
     * [commit 56c093c4d] The platform's OWN registered code, on the `code` channel.
     *
     * Not a dialect and not a heuristic — `UNIQUE_VIOLATION` is the value
     * `error-code-ledger.zod.ts` registers for this exact condition and the one
     * `@objectstack/rest` answers a SQL conflict with, so reading it is a
     * tautology rather than a widened limb. It became load-bearing when
     * `driver-memory` grew field-level uniqueness: an in-process driver raises
     * no dialect prose and no SQLSTATE, and a conflict this predicate does not
     * recognise leaves `ObjectQL.createWithAutonumberResync` unable to re-seed
     * — the counter stays warm and every following insert collides too
     * (#5495's PROBE3 storm), i.e. a silent duplicate traded for a
     * non-converging insert loop.
     */
    it('recognises the platform\'s own `UNIQUE_VIOLATION` code, which in-process drivers raise (#13197)', () => {
        expect(isUniqueViolationError({ code: 'UNIQUE_VIOLATION', status: 409 })).toBe(true);
        expect(
            isUniqueViolationError(
                Object.assign(new Error('Unique constraint violated on `doc.doc_no`: a record with the value "D-0005" already exists. No record was written.'), {
                    code: 'UNIQUE_VIOLATION',
                    status: 409,
                }),
            ),
        ).toBe(true);
        // Still narrow: a NEIGHBOURING platform code is not this condition.
        expect(isUniqueViolationError({ code: 'RESOURCE_CONFLICT', status: 409 })).toBe(false);
        expect(isUniqueViolationError({ code: 'INVALID_FILTER', status: 400 })).toBe(false);
    });

    /**
     * [commit 56c093c4d] The column question is answered `undefined` for that refusal,
     * and that is the CORRECT answer rather than a gap: the driver names no
     * column in a dialect spelling this module parses, and inventing one would
     * mean imitating SQLite or Postgres prose. `undefined` is the documented
     * fallback the autonumber resync already handles — the same answer MongoDB
     * gives, and the reason an unnamed column counts as attributable there.
     */
    it('names no column for the in-process refusal — the documented `undefined` fallback (#13197)', () => {
        expect(
            uniqueViolationColumn({
                code: 'UNIQUE_VIOLATION',
                message: 'Unique constraint violated on `doc.doc_no`: a record with the value "D-0005" already exists. No record was written.',
            }),
        ).toBeUndefined();
    });
});

describe('isUniqueViolationError — the `cause` chain', () => {
    /**
     * Pool and query-builder layers re-throw with the original attached, so the
     * signal is often one or more steps down. The walk is bounded: an error
     * whose `cause` chain is longer than the depth limit is not searched to the
     * end, and the conservative default (`false`) is what it falls to.
     */
    const nest = (depth: number): unknown => {
        let err: unknown = Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
        for (let i = 0; i < depth; i += 1) err = Object.assign(new Error('Write failed'), { cause: err });
        return err;
    };

    it.each([1, 2, 3, 4])('finds a conflict wrapped %i level(s) deep', (depth) => {
        expect(isUniqueViolationError(nest(depth))).toBe(true);
    });

    it('stops rather than walking an unbounded chain', () => {
        expect(isUniqueViolationError(nest(5))).toBe(false);
    });

    it('a self-referential `cause` terminates instead of recursing forever', () => {
        const err: { message: string; cause?: unknown } = { message: 'Write failed' };
        err.cause = err;
        expect(isUniqueViolationError(err)).toBe(false);
    });
});

describe('isUniqueViolationError — an unrecognised error is never a conflict', () => {
    /**
     * The default has to be "not a conflict". A false positive answers 409 —
     * which an SDK will not retry — and points the user at a value that is
     * fine; a false negative costs only the generic envelope that was the
     * behaviour before this predicate existed.
     */
    it.each([
        ['a business rule from a hook', '删除被阻断:该客户下仍有未结订单'],
        ['a validation message', 'email is required'],
        ['a missing table', 'no such table: sys_user'],
        ['a syntax error', 'near "FROM": syntax error'],
        ['a connection failure', 'ECONNREFUSED 127.0.0.1:5432'],
        // Shares the words "constraint" and "failed" with SQLite's unique text.
        ['a sibling constraint failure', 'CHECK constraint failed: sys_user_age_check'],
    ])('is not a conflict: %s', (_label, message) => {
        expect(isUniqueViolationError(new Error(message))).toBe(false);
    });
});

/* ------------------------------------------------------------------------- *
 *  #6544 — uniqueViolationColumn
 *
 *  Same division of labour as above: the DIALECT VOCABULARY (which driver text
 *  names a column and which names an index, per dialect, with its negatives)
 *  lives in exactly one place — `@objectstack/rest`'s
 *  `import-runner-error-sanitize.test.ts`, where it is driven through this
 *  export AND through `sanitizeRowError` in the same run. Restating it here
 *  would rebuild the fork these exports exist to retire.
 *
 *  What this file covers is what a table of flat driver messages cannot: the
 *  SHAPES a caller hands in, the channels an error object carries, and the
 *  boundaries of the search.
 * ------------------------------------------------------------------------- */

describe('uniqueViolationColumn — input shapes', () => {
    it('accepts a bare string, for callers that already unwrapped `err.message`', () => {
        expect(uniqueViolationColumn('UNIQUE constraint failed: sys_user.email')).toBe('email');
    });

    it('reads an Error object on the message channel', () => {
        expect(uniqueViolationColumn(new Error('UNIQUE constraint failed: sys_user.email'))).toBe(
            'email',
        );
    });

    it.each([
        ['undefined', undefined],
        ['null', null],
        ['a number', 42],
        ['a boolean', false],
        ['an empty object', {}],
        ['an error with no message', new Error()],
    ])('names no column: %s', (_label, value) => {
        expect(uniqueViolationColumn(value)).toBeUndefined();
    });
});

describe('uniqueViolationColumn — the channels an error object carries', () => {
    /**
     * node-postgres keeps the `DETAIL:` line off `message` and on its own
     * `detail` field, so for the Postgres driver we actually ship, the column
     * is in neither the message nor any code — reading `detail` is what makes
     * the export answer at all there.
     */
    it("reads node-postgres' `detail` field when the message names only the index", () => {
        const err = Object.assign(
            new Error('duplicate key value violates unique constraint "sys_user_email_key"'),
            { code: '23505', detail: 'Key (email)=(acme@example.com) already exists.' },
        );
        expect(uniqueViolationColumn(err)).toBe('email');
    });

    it('prefers the message when both channels name a column', () => {
        const err = Object.assign(new Error('UNIQUE constraint failed: sys_user.email'), {
            detail: 'Key (other_column)=(x) already exists.',
        });
        expect(uniqueViolationColumn(err)).toBe('email');
    });

    it('a `detail` that is not a string is ignored rather than thrown on', () => {
        const err = Object.assign(new Error('duplicate key value violates unique constraint "i"'), {
            code: '23505',
            detail: { key: 'email' },
        });
        expect(uniqueViolationColumn(err)).toBeUndefined();
    });
});

describe('uniqueViolationColumn — the `cause` chain', () => {
    const nest = (depth: number): unknown => {
        let err: unknown = new Error('UNIQUE constraint failed: sys_user.email');
        for (let i = 0; i < depth; i += 1) err = Object.assign(new Error('Write failed'), { cause: err });
        return err;
    };

    it.each([1, 2, 3, 4])('finds the column wrapped %i level(s) deep', (depth) => {
        expect(uniqueViolationColumn(nest(depth))).toBe('email');
    });

    it('stops rather than walking an unbounded chain', () => {
        expect(uniqueViolationColumn(nest(5))).toBeUndefined();
    });

    it('a self-referential `cause` terminates instead of recursing forever', () => {
        const err: { message: string; cause?: unknown } = { message: 'Write failed' };
        err.cause = err;
        expect(uniqueViolationColumn(err)).toBeUndefined();
    });
});

describe('uniqueViolationColumn — gated on the predicate', () => {
    /**
     * The gate is what keeps SQLite's sibling failures out: `NOT NULL
     * constraint failed: sys_user.email` has the same `table.column` shape as
     * the unique positive, and is refused because it is not a conflict — not
     * because a pattern happened to miss it.
     */
    it.each([
        ['NOT NULL constraint failed: sys_user.email'],
        ['CHECK constraint failed: sys_user_age_check'],
        ['FOREIGN KEY constraint failed'],
        ['null value in column "email" of relation "sys_user" violates not-null constraint'],
    ])('names no column for a non-conflict: %s', (message) => {
        expect(isUniqueViolationError(message)).toBe(false);
        expect(uniqueViolationColumn(message)).toBeUndefined();
    });

    it('a conflict the predicate recognises may still name no column', () => {
        // The two answers are independent: yes/no is wider than which-column,
        // deliberately (#6544's ruling). A caller must handle `true` + `undefined`.
        const mysql = "ER_DUP_ENTRY: Duplicate entry 'a@b.com' for key 'idx_email_unique'";
        expect(isUniqueViolationError(mysql)).toBe(true);
        expect(uniqueViolationColumn(mysql)).toBeUndefined();
    });
});

describe('uniqueViolationField — the implied organization key part is set aside', () => {
    /**
     * A field declared `unique: 'organization'` (or `unique: true`) is keyed
     * `(organization_id, FIELD)`. The organization part is the scope the
     * platform stamps, not a value the writer typed, so the field a refusal
     * names is FIELD — on both dialects that name columns. The SQLite sentence
     * is the one the defect was measured on, verbatim.
     */
    const sqlite = () =>
        Object.assign(
            new Error('UNIQUE constraint failed: k7en_claim_line.organization_id, k7en_claim_line.invoice_no'),
            { code: 'SQLITE_CONSTRAINT_UNIQUE' },
        );
    const postgres = () =>
        Object.assign(
            new Error('duplicate key value violates unique constraint "uniq_k7en_claim_line_invoice_no"'),
            { code: '23505', detail: 'Key (organization_id, invoice_no)=(org_a, INV-0001) already exists.' },
        );

    it("SQLite's composite names the authored field", () => {
        expect(uniqueViolationField(sqlite())).toBe('invoice_no');
    });

    it("Postgres' DETAIL on `error.detail` names the authored field", () => {
        expect(uniqueViolationField(postgres())).toBe('invoice_no');
    });

    it('the position of the organization part does not matter', () => {
        expect(uniqueViolationField('UNIQUE constraint failed: t.invoice_no, t.organization_id')).toBe('invoice_no');
    });

    it('a key whose only part is the organization still names that column', () => {
        expect(uniqueViolationField('UNIQUE constraint failed: t.organization_id')).toBe('organization_id');
    });

    it('a single-column key answers exactly as `uniqueViolationColumn` does', () => {
        expect(uniqueViolationField('UNIQUE constraint failed: sys_user.email')).toBe('email');
        expect(uniqueViolationField("ER_DUP_ENTRY: Duplicate entry 'a@b.com' for key 'idx_email_unique'")).toBeUndefined();
        expect(uniqueViolationField('NOT NULL constraint failed: sys_user.email')).toBeUndefined();
    });

    /**
     * The routing answer does NOT move: the autonumber retry reads a named
     * column as "every reservation on this field collided", and in a batch
     * spanning two organizations the column cannot say which organization's
     * counter did. `undefined` is what sends it to the per-row data probe.
     */
    it('`uniqueViolationColumn` still names no column for the same composite', () => {
        expect(uniqueViolationColumn(sqlite())).toBeUndefined();
        expect(uniqueViolationColumn(postgres())).toBeUndefined();
    });

    // Control: two AUTHORED columns stay a composite — a wrong field is worse
    // than none — whether or not the organization part rides along.
    it.each([
        ['SQLite, organization + two authored', { message: 'UNIQUE constraint failed: t.organization_id, t.department, t.code' }],
        ['SQLite, two authored', { message: 'UNIQUE constraint failed: t.department, t.code' }],
        [
            'Postgres, organization + two authored',
            {
                message: 'duplicate key value violates unique constraint "uniq_t_department_code"',
                code: '23505',
                detail: 'Key (organization_id, department, code)=(org_a, d, c) already exists.',
            },
        ],
        ['a scope column other than organization_id', { message: 'UNIQUE constraint failed: t.workspace_id, t.invoice_no' }],
        [
            'the legacy COALESCE expression part',
            {
                message: 'duplicate key value violates unique constraint "uniq_t_invoice_no"',
                code: '23505',
                detail: "Key (COALESCE(organization_id, '__global__'::text), invoice_no)=(org_a, INV-0001) already exists.",
            },
        ],
    ])('names no field for %s', (_label, error) => {
        expect(isUniqueViolationError(error)).toBe(true);
        expect(uniqueViolationField(error)).toBeUndefined();
    });
});

describe('uniqueViolationColumns — the composite key the store named', () => {
    /**
     * The reading `uniqueViolationField` refuses to reduce to one field: the
     * columns of a composite key, organization part set aside, for a caller
     * that matches them against a unique index the object declares before it
     * names any of them. The Postgres DETAIL is the shape node-postgres hands
     * back on `error.detail`.
     */
    it.each([
        ['SQLite, organization + three authored', { message: 'UNIQUE constraint failed: t.organization_id, t.plant, t.carbon_grade, t.cost_week' }],
        ['SQLite, three authored', { message: 'UNIQUE constraint failed: t.plant, t.carbon_grade, t.cost_week' }],
        [
            'Postgres DETAIL, organization + three authored',
            {
                message: 'duplicate key value violates unique constraint "uniq_t_plant"',
                code: '23505',
                detail: 'Key (organization_id, plant, carbon_grade, cost_week)=(org_a, p, g, w) already exists.',
            },
        ],
    ])('reads the authored columns, in the driver\'s order, for %s', (_label, error) => {
        expect(uniqueViolationColumns(error)).toEqual(['plant', 'carbon_grade', 'cost_week']);
        // …and never overlaps the single-field answer.
        expect(uniqueViolationField(error)).toBeUndefined();
    });

    it('a key that reduces to one field is `uniqueViolationField`\'s answer, not this one\'s', () => {
        expect(uniqueViolationColumns('UNIQUE constraint failed: t.organization_id, t.invoice_no')).toBeUndefined();
        expect(uniqueViolationColumns('UNIQUE constraint failed: sys_user.email')).toBeUndefined();
        expect(uniqueViolationColumns('UNIQUE constraint failed: t.organization_id')).toBeUndefined();
    });

    it.each([
        ['a MySQL index name', { message: "Duplicate entry 'a-b' for key 'idx_plant_week'", code: 'ER_DUP_ENTRY', errno: 1062 }],
        ["SQLite's index form", { message: "UNIQUE constraint failed: index 'idx_plant_week'", code: 'SQLITE_CONSTRAINT_UNIQUE' }],
        [
            'an expression part',
            {
                message: 'duplicate key value violates unique constraint "uniq_t"',
                code: '23505',
                detail: "Key (COALESCE(organization_id, '__global__'::text), plant, cost_week)=(o, p, w) already exists.",
            },
        ],
        ['a NOT NULL refusal (gated on the predicate)', { message: 'NOT NULL constraint failed: t.plant' }],
    ])('names no columns for %s', (_label, error) => {
        expect(uniqueViolationColumns(error)).toBeUndefined();
    });
});

describe('uniqueViolationIndex: the name of the index, where the database states one', () => {
    it.each<[string, unknown]>([
        ['SQLite', { message: "insert into `t` (`no`) values ('a') - UNIQUE constraint failed: index 'uniq_t_no'", code: 'SQLITE_CONSTRAINT_UNIQUE' }],
        ['SQLite, with words after it', "UNIQUE constraint failed: index 'uniq_t_no' [statement and bound values redacted]"],
        ['PostgreSQL, on its own field', { message: 'refused', code: '23505', constraint: 'uniq_t_no' }],
        ['PostgreSQL, in its sentence', 'duplicate key value violates unique constraint "uniq_t_no"'],
        ['MySQL', { message: "Duplicate entry 'o-c-a' for key 't.uniq_t_no'", code: 'ER_DUP_ENTRY', errno: 1062 }],
        ['MariaDB', { message: "Duplicate entry 'o-c-a' for key 'uniq_t_no'", errno: 1062 }],
        ['a wrapped error', { message: 'refused', cause: { message: "Duplicate entry 'a' for key 't.uniq_t_no'" } }],
        ["a value that looks like one", "Duplicate entry 'x for key 'other'' for key 't.uniq_t_no'"],
    ])('%s', (_label, error) => {
        expect(uniqueViolationIndex(error)).toBe('uniq_t_no');
        // It stays no answer to the question which COLUMN.
        expect(uniqueViolationField(error)).toBeUndefined();
    });

    it('is absent where the database lists columns, and for any other refusal', () => {
        expect(uniqueViolationIndex('UNIQUE constraint failed: t.no')).toBeUndefined();
        expect(uniqueViolationIndex({ message: 'NOT NULL constraint failed: t.no', constraint: 'uniq_t_no' })).toBeUndefined();
        expect(uniqueViolationIndex(undefined)).toBeUndefined();
    });
});

describe('[#48444] a statement\'s own words are not a violation', () => {
    const UPSERT = "insert into `t` (`no`) values ('a') on duplicate key update `no` = `no`";

    it('a MySQL upsert refused for another reason', () => {
        for (const diagnostic of ["Data too long for column 'no' at row 1", 'Deadlock found when trying to get lock; try restarting transaction']) {
            expect(isUniqueViolationError(`${UPSERT} - ${diagnostic}`)).toBe(false);
            expect(isUniqueViolationError({ message: 'refused', cause: new Error(`${UPSERT} - ${diagnostic}`) })).toBe(false);
        }
    });

    it('control: a MySQL upsert that did break a unique key, on its text alone', () => {
        expect(isUniqueViolationError(`${UPSERT} - Duplicate entry 'a' for key 't.uniq_t_no'`)).toBe(true);
    });

    it('a lost lock, whatever the row it was writing says', () => {
        const cause = Object.assign(new Error("insert into `t` (`title`) values ('Duplicate entry') - deadlock detected"), { code: '40P01' });
        expect(isUniqueViolationError(Object.assign(new Error('lost'), { code: 'LOCK_CONFLICT', status: 409, cause }))).toBe(false);
    });
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0155 D2, ADR-0170 D3] The MySQL optimizer hint a statement carries when
 * its condition holds a fixed-read leaf (`@objectstack/spec/data`'s
 * `isFixedReadLeaf`), so that a count over many records reads the grants once.
 *
 * A leaf compiles to `id IN (SELECT record_id FROM sys_record_share WHERE …)`.
 * Beside another arm (`owner = ? OR id IN (…)`) MySQL has two plans for it:
 * read the ids once and look each record up in that list, or run the subquery
 * for every record. It chooses by cost, and prices the list as if it had to be
 * written to disk once the list is estimated larger than
 * `max_heap_table_size` (16 MB by default, reached at about 40,000 grants), so
 * a person with many grants gets the second plan on every count. Measured on
 * MySQL 8.0.46 with 1,000,000 records and 100,000 grants: 8.4 s, against 1.2 s
 * for the first plan.
 *
 * The hint raises that one limit for that one statement, so the list is priced
 * as the memory table it is and the optimizer still chooses: a read of a few
 * records keeps looking up those few (2 ms measured, against 250 ms when the
 * list is always built). It reserves nothing. MySQL's own limit on such a
 * table, `tmp_table_size` or `temptable_max_ram`, stays as the server has it.
 *
 * It takes effect on the statement's TOP `SELECT` only; MySQL ignores it inside
 * a subquery or a derived table. An `UPDATE` or a `DELETE` takes the same hint
 * after its verb. A server that does not know `SET_VAR` (MySQL before 8.0.3;
 * read on 5.7.44) warns, ignores it and answers the same rows.
 *
 * One text for the two compilers that render such a statement, `driver-sql`
 * and `service-analytics`. ⛔ Neither spells its own.
 */
export const MYSQL_FIXED_READ_LEAF_PLAN_HINT = 'SET_VAR(max_heap_table_size=1099511627776)';

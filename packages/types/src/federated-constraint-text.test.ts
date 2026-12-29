// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46598] The constraint refusals of SQL Server and Oracle, as SQL Server 2022
 * (tedious) and Oracle Database 23ai (node-oracledb) threw them: the message
 * holds knex's statement and then the server's words.
 */

import { describe, expect, it } from 'vitest';
import { mapDataError, notNullViolationSite } from './data-error-classification.js';
import { isUniqueViolationError, uniqueViolationColumn, uniqueViolationColumns } from './unique-violation.js';

const mssql = (number: number, text: string, procName = '') =>
    Object.assign(new Error(`insert into [t] ([title]) values (@p0) - ${text}`), { code: 'EREQUEST', number, state: 2, class: 16, procName, lineNumber: 1 });
const oracle = (code: string, text: string) =>
    Object.assign(new Error(`insert into "t" ("title") values (:1) - ${code}: ${text}\nHelp: https://docs.oracle.com/error-help/db/x/`), { code, errorNum: Number(code.slice(4)), offset: 0 });
const IN_TRIGGER = '\nORA-06512: at "OWNER.trg", line 1\nORA-04088: error during execution of trigger \'OWNER.trg\'';

const NULL_515 = "Cannot insert the value NULL into column 'must', table 'db.dbo.t'; column does not allow nulls. INSERT fails.";

describe('[#46598] a duplicate on SQL Server and Oracle', () => {
    it('is recognised on both, and named only where the server lists one column', () => {
        const named = oracle('ORA-00001', "unique constraint (OWNER.SYS_C1) violated on table OWNER.t columns (email)\nORA-03301: (ORA-00001 details) row with column values (email:'x') already exists");
        expect(isUniqueViolationError(named)).toBe(true);
        expect(uniqueViolationColumn(named)).toBe('email');

        const composite = oracle('ORA-00001', 'unique constraint (OWNER.UQ) violated on table OWNER.t columns (region,code)');
        expect(uniqueViolationColumn(composite)).toBeUndefined();
        expect(uniqueViolationColumns(composite)).toEqual(['region', 'code']);

        // Before 23ai the text names the constraint alone, and that is no column.
        const older = oracle('ORA-00001', 'unique constraint (OWNER.EMAIL) violated');
        expect(isUniqueViolationError(older)).toBe(true);
        expect(uniqueViolationColumn(older)).toBeUndefined();

        const server = mssql(2627, "Violation of PRIMARY KEY constraint 'PK_t'. Cannot insert duplicate key in object 'dbo.t'. The duplicate key value is (a).");
        expect(isUniqueViolationError(server)).toBe(true);
        expect(uniqueViolationColumn(server)).toBeUndefined();
    });

    it('names no column of a row a trigger wrote', () => {
        const audit = oracle('ORA-00001', `unique constraint (OWNER.UQ) violated on table OWNER.audit columns (id)${IN_TRIGGER}`);
        expect(uniqueViolationColumn(audit)).toBeUndefined();
    });

    it('no other refusal of the two is a conflict', () => {
        for (const error of [
            oracle('ORA-02291', 'integrity constraint (OWNER.FK) violated - parent key not found'),
            oracle('ORA-02290', 'check constraint (OWNER.CK) violated'),
            oracle('ORA-02270', 'no matching unique or primary key for this column-list'),
            oracle('ORA-01400', 'cannot insert NULL into ("OWNER"."t"."must")'),
            oracle('ORA-38104', 'Columns referenced in the ON Clause cannot be updated: "T"."ID"'),
            mssql(547, 'The INSERT statement conflicted with the FOREIGN KEY constraint "FK_t".'),
            mssql(515, NULL_515),
            mssql(1205, 'Transaction (Process ID 5) was deadlocked on lock resources with another process.'),
        ]) expect(isUniqueViolationError(error), error.message).toBe(false);
    });
});

describe('[#46598] a missing value on SQL Server and Oracle', () => {
    it('names the column and the table alone', () => {
        const site = { column: 'must', table: 't' };
        expect(notNullViolationSite(mssql(515, NULL_515))).toEqual(site);
        expect(notNullViolationSite(mssql(515, NULL_515.replace('INSERT', 'UPDATE')))).toEqual(site);
        expect(notNullViolationSite(oracle('ORA-01400', 'cannot insert NULL into ("OWNER"."t"."must")'))).toEqual(site);
        expect(notNullViolationSite(oracle('ORA-01407', 'cannot update ("OWNER"."t"."must") to NULL'))).toEqual(site);
        // knex sends several rows as an anonymous block, which adds a frame with no name.
        expect(notNullViolationSite(oracle('ORA-01400', 'cannot insert NULL into ("OWNER"."t"."must")\nORA-06512: at line 1'))).toEqual(site);
        expect(notNullViolationSite({ cause: oracle('ORA-01400', 'cannot insert NULL into ("OWNER"."t"."must")') })).toEqual(site);
        expect(mapDataError(mssql(515, NULL_515), 't')).toMatchObject({ status: 400, body: { code: 'VALIDATION_FAILED', fields: [{ field: 'must', code: 'required' }] } });
    });

    it('is no refusal of the caller\'s row when a trigger raised it, or when the error states another', () => {
        for (const error of [
            mssql(515, NULL_515, 'trg'),
            oracle('ORA-01400', `cannot insert NULL into ("OWNER"."audit"."must")${IN_TRIGGER}`),
            // The text of one refusal inside another: a value can spell anything.
            mssql(245, `Conversion failed when converting the nvarchar value '${NULL_515.replace(/'/g, "''")}' to data type int.`),
            oracle('ORA-01722', 'unable to convert string value containing \'c\' to a number: \nORA-03302: (ORA-01722 details) invalid string value: ORA-01400: cannot insert NULL into ("o"."t"."must")'),
        ]) {
            expect(notNullViolationSite(error), error.message).toBeUndefined();
            expect(mapDataError(error, 't').status, error.message).toBe(500);
        }
    });
});

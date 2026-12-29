// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42785] A federated read that NAMES its columns, on Oracle and SQL Server,
 * decided without a server.
 *
 * Two defects met here. The projection was compiled from the field names, not
 * from the `external.columnMap` remote columns WHERE and ORDER BY use; and the
 * retry that hid this on PostgreSQL (`select *` after an unknown column) did
 * not recognise either of these databases' errors, so the read answered 500.
 *
 * The real knex client compiles every statement. Only the wire is replaced: a
 * remote table that holds the columns it is given, and refuses a statement
 * naming any other with the error that database's client raises. The SQL Server
 * errors are as measured on SQL Server 2022 through `tedious`, the
 * `AggregateError` with an empty message included; the Oracle ones as measured
 * on Oracle Database 23ai Free through `node-oracledb`.
 *
 * The same reads EXECUTED: `sql-driver-mssql-federation-conformance.test.ts`
 * and `sql-driver-oracle-federation-conformance.test.ts`, both opt-in.
 */

import { describe, expect, it } from 'vitest';
import { SqlDriver } from './index.js';
import { federationUnresolvableColumnOf, isUnresolvableColumnError } from './sql-driver-top-level.js';

const BYPASS = { bypassTenantAudit: true } as const;

/** What the client raises for a statement naming `columns`, none of which the table has. */
type Refuse = (columns: readonly string[]) => Error;

const oracleRefusal: Refuse = ([first]) =>
  Object.assign(new Error(`ORA-00904: "${first}": invalid identifier`), { errorNum: 904, code: 'ORA-00904' });

const mssqlEntry = (column: string) =>
  Object.assign(new Error(`Invalid column name '${column}'.`), { name: 'RequestError', code: 'EREQUEST', number: 207 });
/** Node's `AggregateError` as `tedious` raises it: an empty message, the entries in `errors`. */
const aggregate = (errors: Error[]) => Object.assign(new Error(''), { name: 'AggregateError', errors });
const mssqlRefusal: Refuse = (columns) =>
  columns.length === 1 ? mssqlEntry(columns[0]) : aggregate(columns.map(mssqlEntry));

const DIALECTS = [
  {
    label: 'oracle', client: 'oracledb', quoted: /"([^"]+)"/g, refuse: oracleRefusal,
    connection: { user: 'nobody', password: 'unused', connectString: '127.0.0.1:1/NONE' },
    q: (c: string) => `"${c}"`,
  },
  {
    label: 'mssql', client: 'mssql', quoted: /\[([^\]]+)\]/g, refuse: mssqlRefusal,
    connection: { server: '127.0.0.1', user: 'nobody', password: 'unused' },
    q: (c: string) => `[${c}]`,
  },
] as const;

const TABLE = 'QA_TICKET';
const ROW = { TICKET_ID: '1', FULL_TITLE: 'first', NOTE: 'n1' };

/** A federated driver over a remote table holding exactly {@link ROW}'s columns. */
function federated(d: (typeof DIALECTS)[number]) {
  const driver = new SqlDriver({ client: d.client, connection: d.connection, schemaMode: 'external' } as any) as any;
  driver.logger = { debug() {}, info() {}, warn() {}, error() {} };
  driver.registerExternalObject({
    name: 'ticket',
    external: { remoteName: TABLE, columnMap: { TICKET_ID: 'id', FULL_TITLE: 'title', NOTE: 'note' } },
    fields: { title: { type: 'text' }, note: { type: 'text' }, owner_id: { type: 'text' }, created_at: { type: 'datetime' } },
  });
  // Both ask the remote catalog, which is not what these cases are about.
  driver.primeMssqlPagingKey = async () => {};
  driver.primeOracleRawUuidColumns = async () => {};
  const statements: string[] = [];
  const client = driver.getKnex().client;
  client.acquireConnection = async () => ({ __knexUid: 'stub' });
  client.releaseConnection = async () => {};
  client.processResponse = (obj: any) => obj.response;
  client._query = async (_connection: unknown, obj: any) => {
    const sql = String(obj.sql);
    // [#46598] Nor is the catalog read of the column types.
    if (/dm_exec_describe_first_result_set|all_tab_columns/.test(sql)) return { ...obj, response: [] };
    statements.push(sql);
    const named = [...sql.matchAll(d.quoted)].map((m) => m[1]).filter((n) => n !== TABLE);
    const absent = named.filter((n) => !(n in ROW) && n !== 'count');
    if (absent.length > 0) throw d.refuse(absent);
    const list = /^select (?:top \(\S+\) )?(.*?) from /i.exec(sql)![1];
    const picked = list === '*' ? Object.keys(ROW) : [...list.matchAll(d.quoted)].map((m) => m[1]);
    obj.response = [Object.fromEntries(picked.map((c) => [c, (ROW as any)[c]]))];
    return obj;
  };
  return { driver, statements };
}

const refusalOf = (run: () => Promise<unknown>): Promise<any> =>
  run().then((value) => expect.fail(`expected a refusal, got ${JSON.stringify(value)}`), (e) => e);

describe.each(DIALECTS)('[#42785] a federated read that names its columns ($label)', (d) => {
  it('selects the remote column each field is mapped to, in one statement, and answers under the field names', async () => {
    const { driver, statements } = federated(d);
    expect(await driver.find('ticket', { fields: ['id', 'title'] }, BYPASS)).toEqual([{ id: '1', title: 'first' }]);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain(`select ${d.q('TICKET_ID')}, ${d.q('FULL_TITLE')} from ${d.q(TABLE)}`);
  });

  it('findOne selects the same way', async () => {
    const { driver, statements } = federated(d);
    expect(await driver.findOne('ticket', { fields: ['title'], where: { id: '1' } }, BYPASS)).toEqual({ title: 'first' });
    expect(statements).toHaveLength(1);
  });

  it.each([
    ['one field the table has no column for', ['id', 'owner_id']],
    ['two of them', ['id', 'owner_id', 'created_at']],
  ])('%s: the rows still come back, without it', async (_name, fields) => {
    const { driver, statements } = federated(d);
    expect(await driver.find('ticket', { fields }, BYPASS)).toEqual([{ id: '1', title: 'first', note: 'n1' }]);
    expect(statements).toHaveLength(2);
  });

  it('an unknown sort is dropped, not answered 500', async () => {
    const { driver } = federated(d);
    expect(await driver.find('ticket', { orderBy: [{ field: 'owner_id', order: 'asc' }] }, BYPASS)).toHaveLength(1);
  });

  it('an unknown filter column is refused 400 on find and on count, never dropped', async () => {
    const { driver } = federated(d);
    for (const run of [
      () => driver.find('ticket', { fields: ['title'], where: { owner_id: 'x' } }, BYPASS),
      () => driver.count('ticket', { where: { owner_id: 'x' } }, BYPASS),
    ]) {
      expect(await refusalOf(run)).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    }
  });

  it('an unknown groupBy and an unknown distinct field are refused 400, naming the field', async () => {
    const { driver } = federated(d);
    const grouped = await refusalOf(() =>
      driver.aggregate('ticket', { groupBy: ['owner_id'], aggregations: [{ function: 'count', alias: 'NOTE' }] }, BYPASS));
    expect(grouped).toMatchObject({ code: 'INVALID_FIELD', status: 400, field: 'owner_id' });
    const listed = await refusalOf(() => driver.distinct('ticket', 'owner_id', undefined, BYPASS));
    expect(listed).toMatchObject({ code: 'INVALID_FIELD', status: 400, field: 'owner_id' });
  });

  it('explain plans the statement find() runs: remote columns in the projection and the sort', async () => {
    const { driver } = federated(d);
    const plan = await driver.explain('ticket', { fields: ['title'], orderBy: [{ field: 'note', order: 'desc' }] }, BYPASS);
    expect(plan.sql).toBe(`select ${d.q('FULL_TITLE')} from ${d.q(TABLE)} order by ${d.q('NOTE')} desc, ${d.q('TICKET_ID')} desc`);
  });

  it('any other failure of the database stays a server fault', async () => {
    const { driver } = federated(d);
    driver.getKnex().client._query = async () => {
      throw Object.assign(new Error('the session was killed'), { errorNum: 28, number: 596 });
    };
    expect(await refusalOf(() => driver.find('ticket', { fields: ['title'] }, BYPASS)))
      .toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
  });
});

describe('[#42785] the column an Oracle or SQL Server error names', () => {
  it.each([
    ['Oracle', Object.assign(new Error('select "title" from "T" - ORA-00904: "title": invalid identifier'), { errorNum: 904 }), 'title'],
    ['Oracle, qualified, with the help line 23ai adds', Object.assign(new Error('ORA-00904: "T"."NOPE": invalid identifier\nHelp: https://docs.oracle.com/error-help/db/ora-00904/'), { errorNum: 904 }), 'T.NOPE'],
    ['Oracle, naming nothing', Object.assign(new Error('ORA-00904: : invalid identifier'), { errorNum: 904 }), null],
    ['SQL Server', mssqlEntry('nope'), 'nope'],
    ['SQL Server, two at once: the first', Object.assign(mssqlRefusal(['a', 'b']), { message: 'select [a], [b] from [T] - ' }), 'a'],
    ['SQL Server, a server language other than English', Object.assign(new Error('Ungültiger Spaltenname "nope".'), { number: 207 }), null],
  ])('%s', (_name, error, column) => {
    expect(federationUnresolvableColumnOf(error)).toBe(column);
    expect(isUnresolvableColumnError(error)).toBe(true);
  });

  it.each([
    ['Oracle, no such table', Object.assign(new Error('ORA-00942: table or view does not exist'), { errorNum: 942 })],
    ['SQL Server, no such table', Object.assign(new Error("Invalid object name 'T'."), { number: 208 })],
    ['a refused connection', aggregate([Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })])],
    ['the text inside a value the statement inlines', new Error("select * from \"T\" where \"A\" = 'ORA-00904: \"x\"' - ORA-00028: your session has been killed")],
  ])('not that class: %s', (_name, error) => {
    expect(federationUnresolvableColumnOf(error)).toBeUndefined();
    expect(isUnresolvableColumnError(error)).toBe(false);
  });
});

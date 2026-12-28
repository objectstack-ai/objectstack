#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What one grant for a business unit costs on MySQL, where the grant table still
 * holds the grants an earlier release stored for each person (ADR-0170, #45965):
 *
 *  - the count of the records a person sees through the unit, on a table with the
 *    unit's grants alone and with the grants for people beside them, and the index
 *    MySQL finds the grants by;
 *  - the removal of a rule's grants: by ranges of records in transactions of their
 *    own, as the pass of an upgrade does (`unit-rule-pass.ts`), and in one statement,
 *    as the save that switches a rule off does (`unit-rule-rows.ts`).
 *
 *   node packages/qa/dogfood/bench/sql-perf/mysql-unit-rows.mjs --mysql-url mysql://root:root@127.0.0.1:3306
 *
 * The driver's own statements, no server and no engine. It creates the database
 * `os_bench_unit_grants` and drops it. `--records` (200,000): a tenth of them is
 * shared with the unit, and each of two other rules shares a tenth with `--people`
 * (9) people. The server's settings are printed, because the removal depends on them.
 */

import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysRecordShare } from '@objectstack/plugin-sharing';
import { UnitSharedRecordIds } from '@objectstack/spec/data';

const DATABASE = 'os_bench_unit_grants';
const SHARES = 'sys_record_share';
const RECORDS = 'os_bench_record';
const UNIT = 'bu_bench';
const ORG = 'org_bench';
const REMOVE_RANGE = 10_000; // `REMOVE_RANGE` of unit-rule-pass.ts
const ROUNDS = 7;

const { values: args } = parseArgs({
  options: {
    'mysql-url': { type: 'string', default: process.env.OS_BENCH_MYSQL_URL },
    records: { type: 'string', default: '200000' },
    people: { type: 'string', default: '9' },
  },
});
if (!args['mysql-url']) throw new Error('--mysql-url is required');
const tenth = Math.floor(Number(args.records) / 10);
const people = Number(args.people);

const median = (values) => values.toSorted((a, b) => a - b)[values.length >> 1];
const timed = async (work) => {
  const from = performance.now();
  const answer = await work();
  return [performance.now() - from, answer];
};
const driverOn = (url) => new SqlDriver({ client: 'mysql2', connection: String(url) });

const url = new URL(args['mysql-url']);
url.pathname = '/mysql';
const admin = driverOn(url);
await admin.execute(`drop database if exists ${DATABASE}`);
await admin.execute(`create database ${DATABASE}`);
url.pathname = `/${DATABASE}`;
const driver = driverOn(url);
try {
  await driver.connect();
  // The kernel adds the organization to the grant table; there is none here.
  const shares = { ...SysRecordShare, fields: { ...SysRecordShare.fields, organization_id: { type: 'text', maxLength: 255 } } };
  await driver.initObjects([shares, { name: RECORDS, fields: { title: { type: 'text' } } }]);
  const rowsOf = async (sql) => (await driver.knex.raw(sql))[0];

  // Ids of 16 hex digits in no order, as the product's are.
  await driver.execute('create table numbers (n int primary key, id varchar(16) not null)');
  for (let from = 0; from < tenth * 10; from += 1000) {
    await driver.execute(`insert into numbers select ${from} + a.d * 100 + b.d * 10 + c.d, left(sha2(${from} + a.d * 100 + b.d * 10 + c.d, 256), 16)
      from ${['a', 'b', 'c'].map((t) => `(${Array.from({ length: 10 }, (_, d) => `select ${d} d`).join(' union all ')}) ${t}`).join(' join ')}`);
  }
  await driver.execute(`insert into ${RECORDS} (id, title) select id, concat('Record ', n) from numbers`);
  /** `rule` shares the tenth of the records that begins at `at`, by one row for each recipient. */
  const grant = (rule, at, type, recipient) => driver.execute(
    `insert into ${SHARES} (id, organization_id, object_name, record_id, recipient_type, recipient_id, access_level, source, source_id, grant_key)
     select uuid(), '${ORG}', '${RECORDS}', id, '${type}', '${recipient}', 'read', 'rule', '${rule}', sha2(concat('${rule} ${recipient} ', n), 256)
       from numbers where n >= ${at * tenth} and n < ${(at + 1) * tenth}`,
  );
  const analyze = () => driver.execute(`analyze table ${RECORDS}, ${SHARES}`);

  const leaf = UnitSharedRecordIds.read({ object: RECORDS, user: 'person', recipientType: 'unit_and_subordinates', organization: ORG, units: [UNIT, 'bu_above'] });
  const readings = [];
  const count = async (label) => {
    await analyze();
    let sent;
    const hear = (query) => { sent = query; };
    driver.knex.on('query', hear);
    const times = [];
    let answer;
    for (let i = 0; i < ROUNDS; i++) {
      const [ms, found] = await timed(() => driver.count(RECORDS, { object: RECORDS, where: { id: { $in: leaf } } }));
      times.push(ms);
      answer = found;
    }
    driver.knex.removeListener('query', hear);
    if (answer !== tenth) throw new Error(`the count answered ${answer}, not ${tenth}`);
    const [plan] = await driver.knex.raw(`explain ${sent.sql}`, sent.bindings);
    const [{ rows }] = await rowsOf(`select count(*) as \`rows\` from ${SHARES}`);
    readings.push([label, rows, median(times).toFixed(0), plan.find((step) => step.table === SHARES)?.key]);
  };

  await grant('rule_unit', 0, 'unit_and_subordinates', UNIT);
  await count('grants for the unit alone');
  for (let person = 0; person < people; person++) {
    await grant('rule_ranges', 1, 'user', `person_${person}`);
    await grant('rule_statement', 2, 'user', `person_${person}`);
  }
  await count('beside grants for people');

  /** As the pass removes them: to the end of each range of rows, from one record to a later one. */
  const byRanges = async () => {
    const own = { source: 'rule', source_id: 'rule_ranges', object_name: RECORDS, recipient_type: { $nin: ['business_unit', 'unit_and_subordinates'] } };
    const transactions = [];
    for (let after; ;) {
      const [last] = await driver.find(SHARES, {
        object: SHARES, where: { ...own, ...(after && { record_id: after }) }, fields: ['record_id'],
        orderBy: [{ field: 'record_id', order: 'asc' }], offset: REMOVE_RANGE - 1, limit: 1,
      });
      const where = { ...own, ...(last ? { record_id: { ...after, $lte: last.record_id } } : after && { record_id: after }) };
      const [ms] = await timed(async () => {
        const trx = await driver.beginTransaction({ isolationLevel: 'read_committed' });
        await driver.deleteMany(SHARES, { object: SHARES, where }, { transaction: trx });
        await driver.commit(trx);
      });
      transactions.push(ms);
      if (!last) return Math.max(...transactions);
      after = { $gt: last.record_id };
    }
  };
  const [ranges, longest] = await timed(byRanges);
  const [statement, removed] = await timed(() => driver.deleteMany(SHARES, { object: SHARES, where: { source: 'rule', source_id: 'rule_statement' } }));
  if (removed !== tenth * people) throw new Error(`the statement removed ${removed} grants, not ${tenth * people}`);
  const left = await driver.count(SHARES, { object: SHARES });
  if (left !== tenth) throw new Error(`${left} grants are left, not ${tenth}`);

  const [server] = await rowsOf('select version() as v, @@innodb_buffer_pool_size as pool, @@innodb_flush_log_at_trx_commit as flush, @@log_bin as bin, @@sync_binlog as sync');
  console.log(`MySQL ${server.v} · buffer pool ${Math.round(server.pool / 1048576)} MiB · innodb_flush_log_at_trx_commit ${server.flush} · log_bin ${server.bin} · sync_binlog ${server.sync}\n`);
  console.log(`| ${tenth} of ${tenth * 10} records counted | Grants in the table | ms | Index |\n|:---|---:|---:|:---|`);
  for (const row of readings) console.log(`| ${row.join(' | ')} |`);
  console.log(`\n| ${removed} grants for people removed | s | Longest transaction, s |\n|:---|---:|---:|`);
  console.log(`| by ranges of ${REMOVE_RANGE} | ${(ranges / 1000).toFixed(1)} | ${(longest / 1000).toFixed(1)} |`);
  console.log(`| in one statement | ${(statement / 1000).toFixed(1)} | ${(statement / 1000).toFixed(1)} |`);
} finally {
  await driver.disconnect();
  await admin.execute(`drop database if exists ${DATABASE}`);
  await admin.disconnect();
}

#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a hook that asks for its write's transaction (`requireTransaction`) costs
 * that write, with hooks that send nothing: every hook body then has a savepoint
 * to itself, which its first statement opens (`hook-write-unit.ts` in
 * `@objectstack/objectql`).
 *
 *   node packages/qa/dogfood/bench/sql-perf/hook-savepoints.mjs \
 *     --pg-url postgres://postgres@127.0.0.1:5432/postgres --mysql-url mysql://root:root@127.0.0.1:3306/test
 *
 * An engine over the driver, no server. SQLite always runs, in a file of its own;
 * the other two where a URL is given (`$OS_BENCH_PG_URL`, `$OS_BENCH_MYSQL_URL`).
 * It drops and creates the one table `os_bench_hook_savepoints` there. `--rounds`
 * (25) is how often each list is written, in turn with and without the option,
 * after five rounds that are not timed. Medians are printed.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';

const TABLE = 'os_bench_hook_savepoints';
const LIST = 200;
const SINGLES = 8;
const WARM_UP = 5;

const { values: args } = parseArgs({
  options: {
    'pg-url': { type: 'string', default: process.env.OS_BENCH_PG_URL },
    'mysql-url': { type: 'string', default: process.env.OS_BENCH_MYSQL_URL },
    rounds: { type: 'string', default: '25' },
  },
});
const rounds = Number(args.rounds);

const median = (values) => values.toSorted((a, b) => a - b)[values.length >> 1];
const timed = async (work) => {
  const from = performance.now();
  await work();
  return performance.now() - from;
};

async function engineWith(driver, hooks, requireTransaction) {
  const engine = new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error: console.error } });
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(
    { name: TABLE, label: TABLE, tenancy: { enabled: false }, fields: { title: { type: 'text' } } }, 'bench');
  await engine.syncSchemas();
  for (let i = 0; i < hooks; i++) {
    engine.registerHook('afterInsert', async () => {}, { object: TABLE, packageId: 'bench', requireTransaction });
  }
  return engine;
}

async function measure(label, config) {
  const driver = new SqlDriver(config);
  let statements = 0;
  driver.knex.on('query', () => { statements++; });
  await driver.execute(`drop table if exists ${TABLE}`);
  const rows = [];
  for (const hooks of [1, 5]) {
    const engines = [await engineWith(driver, hooks, false), await engineWith(driver, hooks, true)];
    const single = [[], []];
    const list = [[], []];
    const sent = [0, 0];
    for (let round = -WARM_UP; round < rounds; round++) {
      for (const which of round % 2 ? [0, 1] : [1, 0]) {
        const engine = engines[which];
        statements = 0;
        const ms = await timed(() => engine.insert(TABLE, Array.from({ length: LIST }, (_, i) => ({ title: `t${i}` }))));
        sent[which] = statements;
        if (round >= 0) list[which].push(ms);
        for (let i = 0; i < SINGLES; i++) {
          const one = await timed(() => engine.insert(TABLE, { title: 'x' }));
          if (round >= 0) single[which].push(one);
        }
      }
    }
    const [plain, asked] = list.map(median);
    rows.push([label, hooks, ...single.map((s) => median(s).toFixed(1)), plain.toFixed(1), asked.toFixed(1), (asked / plain).toFixed(2), ...sent]);
  }
  await driver.execute(`drop table if exists ${TABLE}`);
  await driver.disconnect();
  return rows;
}

const dir = mkdtempSync(join(tmpdir(), 'os-hook-savepoints-'));
try {
  const cells = [['SQLite', { client: 'better-sqlite3', connection: { filename: join(dir, 'bench.db') }, useNullAsDefault: true }]];
  if (args['pg-url']) cells.push(['PostgreSQL', { client: 'pg', connection: args['pg-url'] }]);
  if (args['mysql-url']) cells.push(['MySQL', { client: 'mysql2', connection: args['mysql-url'] }]);
  console.log(`| Database | Hooks | One record, ms | asked, ms | List of ${LIST}, ms | asked, ms | times | Statements for the list | asked |`);
  console.log('|:---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const [label, config] of cells) {
    for (const row of await measure(label, config)) console.log(`| ${row.join(' | ')} |`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

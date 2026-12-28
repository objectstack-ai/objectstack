// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The person-share leg (`bench.mjs --person-shares N`): what a member pays to list
 * and count an object of which N records are shared with that member, one by one
 * (issue #45995). Two more members, with 10 and 1,000 shared records, are the
 * control: a gain for the first that they pay for shows here.
 *
 * On PostgreSQL the answer turns on `work_mem`: while the planner expects the shared
 * ids to fit in it, a record is looked up in a hash table of them, and past that the
 * whole list of ids is walked for every record. So the run writes the setting down,
 * and never changes it.
 *
 * The product stores one share through its own door, and that row is the pattern
 * for all others.
 *
 * `bench.mjs` passes the server, the HTTP client and the bulk loader in as `h`.
 */

import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { appEnv, databaseVersion, grantFor, hashed, OBJECT, SHARES, tableFacts } from './unit-rules.mjs';

const recordId = (i) => hashed(`policy ${i}`, 16);

const scenarios = (who) => {
  const list = `/data/${OBJECT}?sort=-created_at&top=50`;
  return [
    { who, name: 'person_list', method: 'GET', path: list, note: 'the first page and its total, as a list screen asks' },
    { who, name: 'person_list_nocount', method: 'GET', path: `${list}&count=false` },
    { who, name: 'person_count', method: 'POST', path: `/data/${OBJECT}/query`, body: { aggregations: [{ function: 'count', alias: 'n' }] } },
  ];
};

export async function runPersonShares(h) {
  const { args, log } = h;
  const members = [10, 1000, args.personShares].map((shares) => ({ key: `shares-${shares}`, shares, email: `bench-shares-${shares}@bench.test` }));
  const records = args.personShares * 2;
  const startedAt = new Date().toISOString();
  const databaseUrl = await h.prepareDatabase();
  const env = appEnv([]);
  const ok = (what, r) => {
    if (r.status !== 200 && r.status !== 201) throw new Error(`${what} answered ${r.status}: ${r.text.slice(0, 300)}`);
    return r.json;
  };

  // Start 1: the schema, the members, one record and one share of it, through the API.
  const db = h.connect(databaseUrl);
  let template;
  let pattern;
  let server = await h.bootServer(databaseUrl, `${h.label}-sync`, env);
  try {
    const admin = await h.signIn(server, h.ADMIN.email, h.ADMIN.password);
    for (const m of members) {
      await h.provisionMember(server, admin.token, m.email);
      m.userId = (await db('sys_user').where({ email: m.email }).first()).id;
    }
    const json = ok('a record', await h.call(server, admin.token, 'POST', `/data/${OBJECT}`, { name: 'template', segment: 'none', amount: 1 }));
    template = json.record ?? json;
    ok('a share', await h.call(server, admin.token, 'POST', `/data/${OBJECT}/${template.id}/shares`, { recipientType: 'user', recipientId: members[0].userId, accessLevel: 'read' }));
    const rows = await db(SHARES).where({ object_name: OBJECT });
    if (rows.length !== 1) throw new Error(`the product stored ${rows.length} grants for one share`);
    [pattern] = rows;
  } finally { await h.stopServer(server); }

  // The server is down: the records, and each member's shares, spread evenly over them.
  const loader = h.loaderFor(databaseUrl, db);
  await h.withDeadline((async () => {
    await db(SHARES).where({ object_name: OBJECT }).del();
    await db(OBJECT).del();
    await loader.load(OBJECT, records, (i) => {
      const at = h.dbTime(Date.UTC(2024, 0, 1) + ((i * 7919) % records) * 60_000);
      return {
        id: recordId(i), created_at: at, updated_at: at, organization_id: template.organization_id, created_by: template.created_by, updated_by: template.updated_by, owner_id: template.owner_id,
        name: `Policy ${i}`, segment: 'none', amount: i % 977,
      };
    });
    for (const m of members) {
      const step = records / m.shares;
      await loader.load(SHARES, m.shares, (n) => grantFor({ ...pattern, id: `${pattern.id} ${m.key}`, recipient_id: m.userId }, recordId(Math.floor(n * step))));
    }
    await h.analyze(db, [OBJECT, SHARES, 'sys_user', 'sys_member'], { settle: true });
  })(), args.seedTimeoutMs, 'loading the shares');
  loader.close();
  const grants = await tableFacts(db, args.dialect, SHARES);
  const database = await databaseVersion(db, args.dialect);
  const memory = args.dialect !== 'pg' ? null : (await db.raw("select current_setting('work_mem') as work_mem, current_setting('hash_mem_multiplier') as hash_mem_multiplier")).rows[0];
  await db.destroy();

  // Start 2: measure. A request past its deadline fails the run.
  const results = [];
  server = await h.bootServer(databaseUrl, `${h.label}-measure`, { ...env, ...h.measureEnv });
  try {
    for (const m of members) {
      const tokens = { [m.key]: (await h.signIn(server, m.email, h.MEMBER_PASSWORD)).token };
      for (const sc of scenarios(m.key)) {
        const r = await h.runScenario(server, tokens, sc);
        if (r.status !== '200') throw new Error(`${sc.name} [${m.key}] answered ${r.status} ${r.error ?? ''}`);
        if (sc.name === 'person_list' && r.total !== m.shares) throw new Error(`${m.key} sees ${r.total} records, not ${m.shares}`);
        results.push({ shares: m.shares, ...r });
      }
    }
  } finally { await h.stopServer(server); }

  const written = {
    dialect: args.dialect, commit: h.commit, startedAt, database, memory, records, grants, iterations: args.iterations, warmup: args.warmup, results,
    machine: { cpus: cpus().length, cpu: cpus()[0]?.model, memoryGiB: Math.round(totalmem() / 2 ** 30), node: process.version },
  };
  const base = join(args.out, `${args.dialect}-${args.personShares}-personshares${args.suffix}`);
  writeFileSync(`${base}.json`, JSON.stringify(written, null, 2));
  writeFileSync(`${base}.md`, `${[
    `# Records shared with one person: ${args.dialect}, ${records} records`, '',
    `commit \`${h.commit}\` · ${startedAt} · iterations ${args.iterations} (warmup ${args.warmup})`,
    `database: ${database}${memory ? ` · work_mem ${memory.work_mem}, hash_mem_multiplier ${memory.hash_mem_multiplier}` : ''}`,
    `machine: ${written.machine.cpus} × ${written.machine.cpu}, ${written.machine.memoryGiB} GiB, Node ${written.machine.node}`,
    `grant table: ${grants.rows} rows`, '',
    '| records shared with the member | scenario | p50 ms | p95 ms | server p50 ms | db ms p50 | SQL statements |',
    '|--:|:--|--:|--:|--:|--:|--:|',
    ...results.map((x) => `| ${x.shares} | ${x.name} | ${x.p50} | ${x.p95} | ${x.serverP50 ?? ''} | ${x.dbMsP50 ?? ''} | ${x.queries ?? ''} |`),
  ].join('\n')}\n`);
  log(`wrote ${base}.json and ${base}.md`);
}

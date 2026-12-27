// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The upgrade leg (`bench.mjs --unit-upgrade N`): what the first start costs that
 * moves N grants stored for each person to one for the unit (ADR-0170, reading R3).
 *
 * Two rules share the records of `bench_policy` with one unit of 20 people, half of
 * the grants each: one the app declares, whose pass runs once the server listens, and
 * one stored through the API, whose pass runs before. The product stores the unit's
 * row for one record of each rule; the leg takes that row as the pattern, writes it
 * for each person instead, as an earlier release did, and starts the server.
 *
 * It measures, on that start and on the next: the time to `Server is ready`, the time
 * until no grant names a person, and what a member of the unit sees meanwhile.
 *
 * `bench.mjs` passes the server, the HTTP client and the bulk loader in as `h`.
 */

import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { appEnv, databaseVersion, grantFor, hashed, MARKERS, OBJECT, SHARES, tableFacts } from './unit-rules.mjs';

const UNIT = 'bench_unit_upgrade';
const PEOPLE = 20;
const DECLARED = 'bench_policy_declared';
const STORED = 'bench_policy_stored';
const MEMBER_EMAIL = 'bench-upgrade@bench.test';
const LOOK_EVERY_MS = 2_000;

export async function runUnitUpgrade(h) {
  const { args, log } = h;
  const matched = Math.round(args.unitUpgrade / PEOPLE);
  const records = matched * 2;
  const startedAt = new Date().toISOString();
  const databaseUrl = await h.prepareDatabase();
  const env = appEnv([{ name: DECLARED, segment: 'declared', unit: UNIT }]);
  const ok = (what, r) => {
    if (r.status !== 200 && r.status !== 201) throw new Error(`${what} answered ${r.status}: ${r.text.slice(0, 300)}`);
    return r.json;
  };
  const personRows = (db, rule) => db(SHARES).where({ object_name: OBJECT, recipient_type: 'user', ...(rule ? { source_id: rule } : {}) });

  // Start 1: the schema, the member, the unit, both rules, and one record of each through the API.
  const db = h.connect(databaseUrl);
  let pattern;
  let template;
  let userId;
  let storedId;
  let server = await h.bootServer(databaseUrl, `${h.label}-sync`, env);
  try {
    const admin = await h.signIn(server, h.ADMIN.email, h.ADMIN.password);
    await h.provisionMember(server, admin.token, MEMBER_EMAIL);
    const post = async (body) => { const json = ok('a record', await h.call(server, admin.token, 'POST', `/data/${OBJECT}`, body)); return json.record ?? json; };
    template = await post({ name: 'template', segment: 'none', amount: 1 });
    const now = h.dbTime(Date.now());
    await db('sys_business_unit').insert({ id: UNIT, name: UNIT, code: UNIT, kind: 'department', organization_id: template.organization_id, active: true, created_at: now, updated_at: now });
    ok('the stored rule', await h.call(server, admin.token, 'POST', '/sharing/rules', {
      name: STORED, label: STORED, object: OBJECT, criteria: { segment: 'stored' }, recipientType: 'unit_and_subordinates', recipientId: UNIT, accessLevel: 'read', active: true,
    }));
    storedId = (await db('sys_sharing_rule').where({ name: STORED }).first()).id;
    const samples = [await post({ name: 'declared', segment: 'declared', amount: 1 }), await post({ name: 'stored', segment: 'stored', amount: 1 })];
    const rows = await db(SHARES).where({ object_name: OBJECT }).whereIn('record_id', samples.map((s) => s.id));
    pattern = Object.fromEntries([DECLARED, storedId].map((rule) => {
      const own = rows.filter((r) => r.source_id === rule);
      if (own.length !== 1 || own[0].recipient_id !== UNIT) throw new Error(`the product stored ${own.length} grants for ${rule}, not one that names the unit: this database has nothing to upgrade to`);
      return [rule, own[0]];
    }));
    userId = (await db('sys_user').where({ email: MEMBER_EMAIL }).first()).id;
  } finally { await h.stopServer(server); }

  // The server is down: the people, the records, and the grants an earlier release stored.
  const person = (i) => (i === 0 ? userId : hashed(`person ${i}`, 32));
  const record = (i) => hashed(`policy ${i}`, 16);
  const loader = h.loaderFor(databaseUrl, db);
  await h.withDeadline((async () => {
    const user = await db('sys_user').where({ id: userId }).first();
    const member = await db('sys_member').where({ user_id: userId }).first();
    const now = h.dbTime(Date.UTC(2026, 0, 1));
    await loader.load('sys_user', PEOPLE - 1, (i) => ({ ...user, id: person(i + 1), name: `Person ${i + 1}`, email: `person-${i + 1}@bench.test` }));
    await loader.load('sys_member', PEOPLE - 1, (i) => ({ ...member, id: `mem_${hashed(`member ${i + 1}`, 16)}`, user_id: person(i + 1) }));
    await loader.load('sys_business_unit_member', PEOPLE, (i) => ({
      id: hashed(`membership ${i}`, 16), business_unit_id: UNIT, user_id: person(i), function_in_business_unit: 'member',
      is_primary: false, organization_id: template.organization_id, created_at: now, updated_at: now,
    }));
    await db(SHARES).where({ object_name: OBJECT }).del();
    await db(OBJECT).del();
    // Every second record matches no rule; the others belong to the two rules in turn.
    await loader.load(OBJECT, records, (i) => ({
      id: record(i), created_at: now, updated_at: now, organization_id: template.organization_id, created_by: template.created_by, updated_by: template.updated_by, owner_id: template.owner_id,
      name: `Policy ${i}`, segment: ['declared', 'none', 'stored', 'none'][i % 4], amount: i % 977,
    }));
    // PostgreSQL loads millions of rows several times faster without the indexes, and builds them after.
    const indexes = args.dialect !== 'pg' ? [] : (await db.raw(
      `select i.relname as name, c.conname as constraint, coalesce(pg_get_constraintdef(c.oid), pg_get_indexdef(i.oid)) as definition
         from pg_index x join pg_class i on i.oid = x.indexrelid left join pg_constraint c on c.conindid = i.oid
        where x.indrelid = to_regclass(?) and not x.indisprimary`, [SHARES],
    )).rows;
    for (const x of indexes) await db.raw(x.constraint ? 'alter table ?? drop constraint ??' : 'drop index ??', x.constraint ? [SHARES, x.name] : [x.name]);
    await loader.load(SHARES, matched * PEOPLE, (n) => {
      const r = Math.floor(n / PEOPLE);
      const row = pattern[r % 2 === 0 ? DECLARED : storedId];
      return grantFor({ ...row, id: `${row.id} ${n % PEOPLE}`, recipient_type: 'user', recipient_id: person(n % PEOPLE) }, record(r * 2));
    });
    for (const x of indexes) await (x.constraint ? db.raw(`alter table ?? add constraint ?? ${x.definition}`, [SHARES, x.name]) : db.raw(x.definition));
    // An earlier release records another version of the declared rule: none reads the same here.
    await db(MARKERS).where({ rule: DECLARED }).del();
    await h.analyze(db, [OBJECT, SHARES, 'sys_user', 'sys_member', 'sys_business_unit', 'sys_business_unit_member'], { settle: true });
  })(), args.seedTimeoutMs, 'loading the grants');
  loader.close();
  const before = await tableFacts(db, args.dialect, SHARES);
  log(`${before.rows} grants for people, on ${matched} of ${records} records`);

  const start = async (variant) => {
    const t0 = Date.now();
    const out = { variant };
    const up = await h.bootServer(databaseUrl, `${h.label}-${variant}`, { ...env, ...h.measureEnv });
    try {
      out.readyMs = Date.now() - t0;
      out.storedLeftWhenReady = (await personRows(db, storedId).limit(1)).length;
      const { token } = await h.signIn(up, MEMBER_EMAIL, h.MEMBER_PASSWORD);
      const seen = new Set();
      for (;;) {
        const list = ok('the member’s list', await h.call(up, token, 'GET', `/data/${OBJECT}?top=1`));
        seen.add(list.total);
        const marked = await db(MARKERS).where({ rule: DECLARED }).first();
        if (marked && (await personRows(db).limit(1)).length === 0) break;
        if (Date.now() - t0 > args.seedTimeoutMs) throw new Error(`grants for people were left after ${args.seedTimeoutMs} ms`);
        await new Promise((r) => setTimeout(r, LOOK_EVERY_MS));
      }
      out.doneMs = Date.now() - t0;
      out.memberSaw = [...seen];
      if (seen.size !== 1 || !seen.has(matched)) throw new Error(`the member saw ${out.memberSaw.join(', ')} records during the start, not ${matched} all along`);
    } finally { await h.stopServer(up); }
    out.grants = await tableFacts(db, args.dialect, SHARES);
    if (out.grants.rows !== matched) throw new Error(`the start left ${out.grants.rows} grants, not one for each of ${matched} records`);
    log(`${variant}: ready after ${out.readyMs} ms, no grant for a person after ${out.doneMs} ms`);
    return out;
  };
  const starts = [await start('upgrade'), await start('next')];
  const database = await databaseVersion(db, args.dialect);
  await db.destroy();

  const written = {
    dialect: args.dialect, commit: h.commit, startedAt, database, records, matched, people: PEOPLE, before, starts,
    machine: { cpus: cpus().length, cpu: cpus()[0]?.model, memoryGiB: Math.round(totalmem() / 2 ** 30), node: process.version },
  };
  const mib = (bytes) => (bytes == null ? 'not read' : `${Math.round(bytes / 1048576)}`);
  const base = join(args.out, `${args.dialect}-${args.unitUpgrade}-unitupgrade`);
  writeFileSync(`${base}.json`, JSON.stringify(written, null, 2));
  writeFileSync(`${base}.md`, `${[
    `# The start that moves the grants: ${args.dialect}, ${before.rows} grants for people`, '',
    `commit \`${h.commit}\` · ${startedAt}`, `database: ${database}`,
    `machine: ${written.machine.cpus} × ${written.machine.cpu}, ${written.machine.memoryGiB} GiB, Node ${written.machine.node}`,
    `${records} records, ${matched} of them shared, half by a stored rule and half by a declared one, with one unit of ${PEOPLE} people`,
    `grant table before: ${before.rows} rows, ${mib(before.bytes)} MiB with its indexes`, '',
    '| start | server ready, s | no grant for a person after, s | grants after | grant table, MiB | records the member saw, all along |',
    '|:--|--:|--:|--:|--:|--:|',
    ...starts.map((s) => `| ${s.variant} | ${(s.readyMs / 1000).toFixed(1)} | ${(s.doneMs / 1000).toFixed(1)} | ${s.grants.rows} | ${mib(s.grants.bytes)} | ${s.memberSaw.join(', ')} |`),
  ].join('\n')}\n`);
  log(`wrote ${base}.json and ${base}.md`);
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The unit-rule leg (`bench.mjs --unit-rules`): what a member pays to read an
 * object that rule-wide `unit_and_subordinates` sharing rules share with a
 * business unit, at three sizes of what the member sees (issue #38414, reading R1).
 *
 * The leg invents no grant. It runs the rules through the product on 100
 * records, takes the rows the product stored as the pattern for every other
 * record a rule matches, and then compares the 100 records row for row. It
 * reads no meaning into a row, so it needs no edit when a later head stores a
 * different kind of recipient.
 *
 * On PostgreSQL and SQLite the product stores one row for the unit (ADR-0170), and
 * on MySQL one for each person. `--unit-rows` measures the row for the unit on
 * MySQL: no pass of the product writes it there, so the leg changes the pattern.
 *
 * `bench.mjs` owns the server, the HTTP client and the bulk loader and passes
 * them in as `h`. See README.md, "The unit-rule leg".
 */

import { createHash } from 'node:crypto';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

export const OBJECT = 'bench_policy';
export const SHARES = 'sys_record_share';
export const MARKERS = 'sys_sharing_rule_backfill';
/** The columns the comparison leaves out: the row's own identity and when it was written. */
const NOT_COMPARED = new Set(['id', 'created_at', 'updated_at']);

const DIVISIONS = 10;
const PARENTS = 100;
const LEAVES = 1000;
const PEOPLE = 20_000;
const SAMPLE_PER_RULE = 20;
const SAMPLE_UNMATCHED = 10;
const TOLERANCE = 0.05;

/** `n` hexadecimal characters that depend on `text` alone: ids as scattered as the product's own, equal on every run. */
export const hashed = (text, n) => createHash('sha256').update(text).digest('hex').slice(0, n);
const personId = (i) => hashed(`person ${i}`, 32);
const recordId = (i) => hashed(`policy ${i}`, 16);
const leafId = (t) => `bench_unit_t${t}`;

/**
 * The rules, each naming one unit of the lowest level in a division of its own.
 * The first three are what the members read through; the last two match other
 * records and name units no measured member is in.
 */
export function unitRules(records) {
  return [
    { segment: 'small', matches: Math.round(records / 1000), leaf: 11 },
    { segment: 'medium', matches: Math.round(records / 100), leaf: 111 },
    { segment: 'large', matches: Math.round(records / 10), leaf: 211 },
    { segment: 'other_a', matches: Math.round(records / 100), leaf: 311 },
    { segment: 'other_b', matches: Math.round(records / 100), leaf: 411 },
  ].map((r) => ({ ...r, name: `bench_policy_${r.segment}`, unit: leafId(r.leaf) }));
}
const MEASURED_RULES = 3;

/** What the app declares, read by `app/objectstack.config.ts`. Absent, the app has neither the object nor a rule. */
export const appEnv = (rules) => ({ OS_TEST_BENCH_UNIT_RULES: JSON.stringify(rules.map(({ name, segment, unit }) => ({ name, segment, unit }))) });

/** Two members per measured rule: one in the rule's unit alone, one in that unit and 19 that no rule names. */
function measuredMembers(rules) {
  return rules.slice(0, MEASURED_RULES).flatMap((rule, k) => [1, 20].map((units) => ({
    key: `${rule.segment}-${units}`, rule, units,
    email: `bench-${rule.segment}-${units}@bench.test`,
    leaves: [rule.leaf, ...Array.from({ length: units - 1 }, (_, j) => 500 + k * 20 + j)],
  })));
}

/** Which rule each record matches: the segments, shuffled over the table, so what a member sees is scattered through it. */
function segmentsOf(records, rules, rng) {
  const NONE = 255;
  const ruleOf = new Uint8Array(records).fill(NONE);
  let at = 0;
  rules.forEach((r, k) => { ruleOf.fill(k, at, at + r.matches); at += r.matches; });
  const random = rng(44852);
  for (let i = records - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ruleOf[i], ruleOf[j]] = [ruleOf[j], ruleOf[i]];
  }
  const recordsOf = rules.map(() => []);
  const unmatched = [];
  for (let i = 0; i < records; i++) {
    if (ruleOf[i] !== NONE) recordsOf[ruleOf[i]].push(i);
    else if (unmatched.length < SAMPLE_UNMATCHED) unmatched.push(i);
  }
  return { segmentOf: (i) => (ruleOf[i] === NONE ? 'none' : rules[ruleOf[i]].segment), recordsOf, unmatched };
}

/** The key the product hashes for a grant. Never trusted: the row-for-row comparison holds it equal to the stored one. */
const grantKey = (r) => createHash('sha256').update(JSON.stringify([
  r.object_name, r.record_id, r.recipient_type, r.recipient_id, r.source, r.source_id ?? null,
])).digest('hex');

/** `pattern`, a row the product stored for one record, written for another record of the same rule. */
export function grantFor(pattern, record) {
  const row = { ...pattern, record_id: record };
  if (pattern.grant_key != null) row.grant_key = grantKey(row);
  const h = hashed(`${pattern.id} ${record}`, 32);
  row.id = `shr_${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return row;
}

/** The one row that gives `rule`'s unit what `rows`, the rows the product stored for its people, give each of them. */
function unitRowOf(rows, rule) {
  const levels = new Set(rows.map((r) => r.access_level));
  if (levels.size !== 1) throw new Error(`${rule.name} grants ${levels.size} levels on one record`);
  return { ...rows[0], recipient_type: 'unit_and_subordinates', recipient_id: rule.unit };
}

/** Everything of a record's grants the comparison is about, in an order of its own. */
const comparable = (rows) => rows
  .map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([c]) => !NOT_COMPARED.has(c)).sort(([a], [b]) => (a < b ? -1 : 1)))))
  .sort();

export async function tableFacts(db, dialect, table) {
  const [{ n }] = await db(table).count({ n: '*' });
  let bytes = null;
  if (dialect === 'pg') bytes = Number((await db.raw('select pg_total_relation_size(?::regclass) as b', [table])).rows[0].b);
  if (dialect === 'mysql') {
    await db.raw('set session information_schema_stats_expiry = 0');
    bytes = Number((await db.raw('select data_length + index_length as b from information_schema.tables where table_schema = database() and table_name = ?', [table]))[0][0].b);
  }
  return { rows: Number(n), bytes };
}

export async function databaseVersion(db, dialect) {
  if (dialect === 'sqlite') return `SQLite ${(await db.raw('select sqlite_version() as v'))[0].v}`;
  if (dialect === 'pg') return (await db.raw('select version() as v')).rows[0].v;
  return `MySQL ${(await db.raw('select version() as v'))[0][0].v}`;
}

/** Rows of `sys_record_share` for the sample, by record. */
async function sampleGrants(db, sample) {
  const rows = await db(SHARES).where({ object_name: OBJECT }).whereIn('record_id', sample.map(recordId));
  const by = new Map(sample.map((i) => [recordId(i), []]));
  for (const r of rows) by.get(r.record_id).push(r);
  return by;
}

function compareSample(stored, loaded, sample) {
  for (const i of sample) {
    const want = comparable(stored.get(recordId(i)));
    const got = comparable(loaded.get(recordId(i)));
    if (want.length !== got.length) throw new Error(`the sample does not match the product: record ${recordId(i)} holds ${got.length} loaded grants, the product stored ${want.length}`);
    want.forEach((w, n) => { if (w !== got[n]) throw new Error(`the sample does not match the product: record ${recordId(i)}\n  product ${w}\n  loaded  ${got[n]}`); });
  }
}

/** Boot with every rule, evaluate each through the product's own door, and wait until the boot's own pass has recorded it. */
async function productRun(h, databaseUrl, rules) {
  const server = await h.bootServer(databaseUrl, `${h.label}-product`, appEnv(rules));
  try {
    const admin = await h.signIn(server, h.ADMIN.email, h.ADMIN.password);
    for (const rule of rules) {
      const r = await h.call(server, admin.token, 'POST', `/sharing/rules/${rule.name}/evaluate`, {});
      if (r.status !== 200) throw new Error(`evaluating ${rule.name} answered ${r.status}: ${r.text.slice(0, 300)}`);
      if (r.json.matchedRecords !== SAMPLE_PER_RULE) throw new Error(`${rule.name} matched ${r.json.matchedRecords} of its ${SAMPLE_PER_RULE} sample records: ${r.text.slice(0, 300)}`);
    }
    const db = h.connect(databaseUrl);
    try {
      const until = Date.now() + h.args.bootTimeoutMs;
      for (;;) {
        const markers = await db(MARKERS).whereIn('rule', rules.map((r) => r.name));
        if (markers.length === rules.length) return markers;
        if (Date.now() > until) throw new Error(`the boot recorded ${markers.length} of ${rules.length} declared rules as reconciled within ${h.args.bootTimeoutMs} ms`);
        await new Promise((r) => setTimeout(r, 500));
      }
    } finally { await db.destroy(); }
  } finally { await h.stopServer(server); }
}

function scenariosFor(member, recordsOf, rules) {
  const visible = recordsOf[rules.indexOf(member.rule)];
  const record = recordId(visible[Math.floor(visible.length / 2)]);
  const list = `/data/${OBJECT}?sort=-created_at&top=50`;
  return [
    { name: 'unit_list', method: 'GET', path: list, note: 'the first page and its total, as a list screen asks' },
    { name: 'unit_list_nocount', method: 'GET', path: `${list}&count=false` },
    { name: 'unit_count', method: 'POST', path: `/data/${OBJECT}/query`, body: { aggregations: [{ function: 'count', alias: 'n' }] } },
    { name: 'unit_record', method: 'GET', path: `/data/${OBJECT}/${record}` },
  ].map((s) => ({ ...s, who: member.key }));
}

/**
 * MySQL's plan for the first page and for the count `member` asks for: the
 * statements the server itself sent, read back from the server's general log.
 */
async function mysqlPlans(h, server, token, member, databaseUrl, recordsOf, rules) {
  const db = h.connect(databaseUrl);
  const plans = [];
  try {
    await db.raw("set global log_output = 'TABLE'");
    for (const sc of scenariosFor(member, recordsOf, rules).filter(({ name }) => name === 'unit_list_nocount' || name === 'unit_count')) {
      await db.raw('truncate table mysql.general_log');
      await db.raw('set global general_log = 1');
      const answer = await h.call(server, token, sc.method, sc.path, sc.body);
      await db.raw('set global general_log = 0');
      if (answer.status !== 200) throw new Error(`${sc.name} [${member.key}] answered ${answer.status}`);
      const [logged] = await db.raw(`select convert(argument using utf8mb4) as text from mysql.general_log where command_type in ('Query', 'Execute')`);
      const statements = logged.map((r) => r.text).filter((text) => /^select/i.test(text) && text.includes(OBJECT) && text.includes(SHARES));
      if (statements.length !== 1) throw new Error(`${sc.name} [${member.key}] sent ${statements.length} statements over the grants, not one`);
      const [rows] = await db.raw(`explain analyze ${statements[0].replace(/\?/g, '\\?')}`);
      plans.push(`## ${sc.name}, ${member.key}\n\n${statements[0]}\n\n${Object.values(rows[0])[0]}`);
    }
  } finally {
    await db.raw('set global general_log = 0');
    await db.destroy();
  }
  return plans;
}

/**
 * One boot, every member and scenario on it. The grants must be the same before
 * and after: a start that rewrote them measured something else. `declared` is
 * what the app declares; `whenUp` runs on the started server before the first
 * request.
 */
async function measure(h, databaseUrl, { rules, declared = rules, members, recordsOf, variant, whenUp, plans }) {
  const server = await h.bootServer(databaseUrl, `${h.label}-${variant}`, { ...appEnv(declared), ...h.measureEnv });
  const results = [];
  try {
    await whenUp?.();
    const tokens = {};
    for (const m of members) tokens[m.key] = (await h.signIn(server, m.email, h.MEMBER_PASSWORD)).token;
    for (const m of members) {
      const count = await h.call(server, tokens[m.key], 'GET', `/data/${OBJECT}?top=1`);
      const visible = count.json?.total;
      h.log(`${variant}: ${m.key} sees ${visible} records (intended ${m.rule.matches})`);
      if (!(Math.abs(visible - m.rule.matches) <= m.rule.matches * TOLERANCE)) throw new Error(`${m.key} sees ${visible} records, not ${m.rule.matches} within ${TOLERANCE * 100}%`);
      for (const sc of scenariosFor(m, recordsOf, rules)) {
        const r = await h.runScenario(server, tokens, sc);
        if (r.status !== '200') throw new Error(`${sc.name} [${m.key}] answered ${r.status} ${r.error ?? ''}`);
        results.push({ rules: rules.length, units: m.units, intended: m.rule.matches, visible, ...r });
      }
      if (plans && h.args.dialect === 'mysql') plans.push(...await mysqlPlans(h, server, tokens[m.key], m, databaseUrl, recordsOf, rules));
    }
  } finally { await h.stopServer(server); }
  return results;
}

function markdown(r) {
  const size = r.grants.bytes == null ? 'size not read' : `${Math.round(r.grants.bytes / 1048576)} MiB with its indexes`;
  const lines = [
    `# Unit-rule reads: ${r.dialect}, ${r.records} records`, '',
    `commit \`${r.commit}\` · ${r.startedAt} · iterations ${r.iterations} (warmup ${r.warmup})${r.sqlLog ? ' · with `--sql-log`: read shapes and counts, not milliseconds' : ''}`,
    `database: ${r.database}`,
    `machine: ${r.machine.cpus} × ${r.machine.cpu}, ${r.machine.memoryGiB} GiB, Node ${r.machine.node}`,
    `units ${r.shape.units} on 4 levels · people ${r.shape.people} · each rule names one unit of the lowest level`,
    `grant table: ${r.grants.rows} rows, ${size} (three rules: ${r.grantsThreeRules.rows} rows); stored for: ${r.grants.recipientTypes.join(', ')}`,
    r.unitRows
      ? `one row for each rule and record, naming the unit, written by the leg in place of the ${r.sample.grants} rows the product stored for the people on ${r.sample.records} records`
      : `sample: ${r.sample.records} records, ${r.sample.grants} grants, equal row for row to what the product stored`, '',
    '| rules | units the member is in | records it sees | scenario | p50 ms | p95 ms | server p50 ms | db ms p50 | SQL statements |',
    '|--:|--:|--:|:--|--:|--:|--:|--:|--:|',
    ...r.results.map((x) => `| ${x.rules} | ${x.units} | ${x.visible} | ${x.name} | ${x.p50} | ${x.p95} | ${x.serverP50 ?? ''} | ${x.dbMsP50 ?? ''} | ${x.queries ?? ''} |`),
  ];
  return `${lines.join('\n')}\n`;
}

export async function runUnitRules(h) {
  const { args, log } = h;
  const records = args.unitRecords;
  const rules = unitRules(records);
  const three = rules.slice(0, MEASURED_RULES);
  const members = measuredMembers(rules);
  const { segmentOf, recordsOf, unmatched } = segmentsOf(records, rules, h.rng);
  const sample = [...recordsOf.flatMap((own) => own.slice(0, SAMPLE_PER_RULE)), ...unmatched];
  const startedAt = new Date().toISOString();
  const databaseUrl = await h.prepareDatabase();

  // Boot 1: schema sync, the measured members, and one record through the API
  // for the system columns the runtime stamps.
  let server = await h.bootServer(databaseUrl, `${h.label}-sync`, appEnv(rules));
  let stamped;
  try {
    const admin = await h.signIn(server, h.ADMIN.email, h.ADMIN.password);
    for (const m of members) await h.provisionMember(server, admin.token, m.email);
    const r = await h.call(server, admin.token, 'POST', `/data/${OBJECT}`, { name: 'template', segment: 'none', amount: 1 });
    if (r.status !== 200 && r.status !== 201) throw new Error(`template ${OBJECT} failed: ${r.status} ${r.text.slice(0, 300)}`);
    stamped = r.json.record ?? r.json;
  } finally { await h.stopServer(server); }

  // Load 1, server down: the units, the people, and the sample records alone.
  const seconds = {};
  const phase = async (name, work) => { const t0 = Date.now(); const out = await h.withDeadline(work(), args.seedTimeoutMs, name); seconds[name] = Math.round((Date.now() - t0) / 1000); return out; };
  let db = h.connect(databaseUrl);
  let loader = h.loaderFor(databaseUrl, db);
  const org = stamped.organization_id;
  const now = h.dbTime(Date.UTC(2026, 0, 1));
  const spanMs = 730 * 86_400_000;
  const policy = (i) => {
    const created = h.dbTime(Date.UTC(2024, 0, 1) + ((i * 7919 * 63_072) % spanMs));
    const owner = personId(LEAVES - 1 - (i % 50)); // 50 people of units no rule names
    return {
      id: recordId(i), created_at: created, updated_at: created, organization_id: org, created_by: owner, updated_by: owner, owner_id: owner,
      name: `Policy ${i}`, segment: segmentOf(i), amount: i % 977,
    };
  };
  await phase('loading the units and people', async () => {
    const users = await db('sys_user').whereIn('email', members.map((m) => m.email));
    for (const m of members) m.userId = users.find((u) => u.email === m.email)?.id;
    const userPattern = users[0];
    const memberPattern = await db('sys_member').where({ user_id: userPattern.id }).first();
    const units = [
      { id: 'bench_unit_root', parent: null },
      ...Array.from({ length: DIVISIONS }, (_, d) => ({ id: `bench_unit_d${d}`, parent: 'bench_unit_root' })),
      ...Array.from({ length: PARENTS }, (_, p) => ({ id: `bench_unit_p${p}`, parent: `bench_unit_d${Math.floor((p * DIVISIONS) / PARENTS)}` })),
      ...Array.from({ length: LEAVES }, (_, t) => ({ id: leafId(t), parent: `bench_unit_p${Math.floor((t * PARENTS) / LEAVES)}` })),
    ];
    await loader.load('sys_business_unit', units.length, (i) => ({
      id: units[i].id, name: units[i].id, code: units[i].id, kind: 'department', parent_business_unit_id: units[i].parent, organization_id: org, active: true, created_at: now, updated_at: now,
    }));
    await loader.load('sys_user', PEOPLE, (i) => ({ ...userPattern, id: personId(i), name: `Person ${i}`, email: `person-${i}@bench.test` }));
    await loader.load('sys_member', PEOPLE, (i) => ({ ...memberPattern, id: `mem_${hashed(`member ${i}`, 16)}`, user_id: personId(i) }));
    // Person i is in leaf i mod 1000. Their memberships are not marked primary:
    // every start copies each primary unit onto its person's row, one update a
    // person, and nothing here reads it.
    const memberships = [
      ...Array.from({ length: PEOPLE }, (_, i) => ({ user: personId(i), leaf: i % LEAVES, primary: false })),
      ...members.flatMap((m) => m.leaves.map((leaf, n) => ({ user: m.userId, leaf, primary: n === 0 }))),
    ];
    await loader.load('sys_business_unit_member', memberships.length, (i) => ({
      id: hashed(`membership ${i}`, 16), business_unit_id: leafId(memberships[i].leaf), user_id: memberships[i].user, function_in_business_unit: 'member',
      is_primary: memberships[i].primary, organization_id: org, created_at: now, updated_at: now,
    }));
    await db(OBJECT).del();
    await loader.load(OBJECT, sample.length, (n) => policy(sample[n]));
  });
  loader.close();
  await db.destroy();

  // Boot 2: the rules run through the product, on the sample.
  const markers = await productRun(h, databaseUrl, rules);

  // Load 2, server down: every record, and the product's rows written again for
  // each record a rule matches. First the three rules, then (below) the other two.
  db = h.connect(databaseUrl);
  loader = h.loaderFor(databaseUrl, db);
  const stored = await sampleGrants(db, sample);
  const patterns = recordsOf.map((own, k) => {
    const rows = stored.get(recordId(own[0]));
    if (!rows.length) throw new Error(`the product stored no grant for ${rules[k].name}`);
    return args.unitRows ? [unitRowOf(rows, rules[k])] : rows;
  });
  const surplus = unmatched.find((i) => stored.get(recordId(i)).length);
  if (surplus !== undefined) throw new Error(`the product stored a grant for ${recordId(surplus)}, which no rule matches`);
  const loadGrants = async (from, to) => {
    for (let k = from; k < to; k++) {
      const width = patterns[k].length;
      await loader.load(SHARES, recordsOf[k].length * width, (n) => grantFor(patterns[k][n % width], recordId(recordsOf[k][Math.floor(n / width)])));
    }
  };
  await phase('loading the records', async () => {
    await db(OBJECT).del();
    await loader.load(OBJECT, records, policy);
  });
  if (args.unitRows) return measureUnitRows();
  await phase('loading the grants of three rules', async () => {
    await db(SHARES).where({ object_name: OBJECT }).del();
    await loadGrants(0, MEASURED_RULES);
    await db(MARKERS).whereIn('rule', rules.slice(MEASURED_RULES).map((r) => r.name)).del();
  });
  const ofThree = sample.slice(0, MEASURED_RULES * SAMPLE_PER_RULE);
  compareSample(stored, await sampleGrants(db, ofThree), ofThree);
  await phase('analyzing three rules', () => h.analyze(db, [OBJECT, SHARES, 'sys_user', 'sys_member', 'sys_business_unit', 'sys_business_unit_member'], { settle: true }));
  const grantsThreeRules = await tableFacts(db, args.dialect, SHARES);
  log(`three rules: ${grantsThreeRules.rows} grants; the sample equals the product's rows`);
  loader.close();
  await db.destroy();

  const results = await measure(h, databaseUrl, { rules: three, members, recordsOf, variant: 'rules3' });

  // The other two rules join: their grants, and the record that the product's
  // own pass over them is done, exactly as that pass wrote it.
  db = h.connect(databaseUrl);
  loader = h.loaderFor(databaseUrl, db);
  const afterThree = await tableFacts(db, args.dialect, SHARES);
  if (afterThree.rows !== grantsThreeRules.rows) throw new Error(`the measuring server changed the grants: ${grantsThreeRules.rows} rows before, ${afterThree.rows} after`);
  await phase('loading the grants of five rules', async () => {
    await loadGrants(MEASURED_RULES, rules.length);
    await db(MARKERS).whereIn('rule', rules.map((r) => r.name)).del();
    await db(MARKERS).insert(markers);
  });
  compareSample(stored, await sampleGrants(db, sample), sample);
  await phase('analyzing five rules', () => h.analyze(db, [SHARES], { settle: true }));
  const grants = await tableFacts(db, args.dialect, SHARES);
  const kinds = await db(SHARES).where({ object_name: OBJECT }).distinct('recipient_type');
  const database = await databaseVersion(db, args.dialect);
  loader.close();
  await db.destroy();
  log(`five rules: ${grants.rows} grants; the sample equals the product's rows`);

  results.push(...await measure(h, databaseUrl, { rules, members: members.filter((m) => m.units === 1), recordsOf, variant: 'rules5' }));
  db = h.connect(databaseUrl);
  const afterFive = await tableFacts(db, args.dialect, SHARES);
  await db.destroy();
  if (afterFive.rows !== grants.rows) throw new Error(`the measuring server changed the grants: ${grants.rows} rows before, ${afterFive.rows} after`);

  return report({ grantsThreeRules, grants, kinds, database, results });

  /**
   * `--unit-rows`: the same reads over one row for each rule and record. Every
   * start of the product on MySQL compares a rule's rows with the people it reaches and
   * would replace these, so the measured server declares no rule, starts on an
   * empty grant table, and is given the rows once it is up. A read asks for a
   * grant's rule nowhere.
   */
  async function measureUnitRows() {
    await db(SHARES).where({ object_name: OBJECT }).del();
    await db(MARKERS).whereIn('rule', rules.map((r) => r.name)).del();
    await phase('analyzing the records', () => h.analyze(db, [OBJECT, SHARES, 'sys_user', 'sys_member', 'sys_business_unit', 'sys_business_unit_member'], { settle: true }));
    const read = { results: [], plans: [] };
    for (const [to, who] of [[MEASURED_RULES, members], [rules.length, members.filter((m) => m.units === 1)]]) {
      let loaded;
      read.results.push(...await measure(h, databaseUrl, {
        rules: rules.slice(0, to), declared: [], members: who, recordsOf, variant: `unitrows${to}`, plans: read.plans,
        whenUp: async () => {
          await phase(`loading the unit rows of ${to} rules`, () => loadGrants(0, to));
          await phase(`analyzing the unit rows of ${to} rules`, () => h.analyze(db, [SHARES], { settle: true }));
          loaded = await tableFacts(db, args.dialect, SHARES);
          log(`${to} rules: ${loaded.rows} grants, one for each rule and record`);
        },
      }));
      const after = await tableFacts(db, args.dialect, SHARES);
      if (after.rows !== loaded.rows) throw new Error(`the measuring server changed the grants: ${loaded.rows} rows before, ${after.rows} after`);
      read.kinds = await db(SHARES).where({ object_name: OBJECT }).distinct('recipient_type');
      read[to === MEASURED_RULES ? 'grantsThreeRules' : 'grants'] = loaded;
      await db(SHARES).where({ object_name: OBJECT }).del();
    }
    const version = await databaseVersion(db, args.dialect);
    loader.close();
    await db.destroy();
    return report({ ...read, database: version });
  }

  function report({ grantsThreeRules: ofThreeRules, grants: ofAll, kinds: recipients, database: version, results: measured, plans = [] }) {
    const written = {
      dialect: args.dialect, records, unitRows: args.unitRows, commit: h.commit, startedAt, iterations: args.iterations, warmup: args.warmup, sqlLog: args.sqlLog, database: version,
      machine: { cpus: cpus().length, cpu: cpus()[0]?.model, memoryGiB: Math.round(totalmem() / 2 ** 30), node: process.version },
      shape: { units: 1 + DIVISIONS + PARENTS + LEAVES, people: PEOPLE + members.length, rules },
      sample: { records: sample.length, grants: [...stored.values()].reduce((n, r) => n + r.length, 0) },
      grantsThreeRules: ofThreeRules, grants: { ...ofAll, recipientTypes: recipients.map((k) => k.recipient_type) }, seconds, results: measured,
    };
    const base = join(args.out, `${args.dialect}-${records}-unitrules${args.suffix}`);
    writeFileSync(`${base}.json`, JSON.stringify(written, null, 2));
    writeFileSync(`${base}.md`, markdown(written));
    if (plans.length) writeFileSync(`${base}-plans.txt`, `${plans.join('\n\n')}\n`);
    log(`wrote ${base}.json and ${base}.md`);
  }
}

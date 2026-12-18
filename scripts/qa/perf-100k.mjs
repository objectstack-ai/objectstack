#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * perf-100k — the runnable fixture of the checklist item
 * `records-forms.time-budgets-100k-rows`: 100,000 rows in one object, then the
 * time a list, an aggregate and a 问数 tool call take over them.
 *
 *   node scripts/qa/perf-100k.mjs seed    [--base-url URL] [--rows N] [--member-email ADDR --member-password PW]
 *   node scripts/qa/perf-100k.mjs measure [--base-url URL] [--runs N] [--member-email ADDR --member-password PW]
 *   node scripts/qa/perf-100k.mjs --self-test     (the pure core, offline: generator, expected counts, median, budgets)
 *   node scripts/qa/perf-100k.mjs --help          (this usage, exit 0, nothing run)
 *
 * Common flags: `--base-url` (default `http://localhost:$OS_PORT`, else :3000),
 * `--admin-email` / `--admin-password` (default the `--seed-admin` pair,
 * admin@objectos.ai / admin123). `--rows` defaults to 100000; `measure` reads
 * the row count the object holds and judges against it.
 *
 * ## What it does — the ledger entry is the authority on why
 *
 * The area recipe `records-forms:qa-perf-100k` (`docs/qa/platform-checklist/
 * areas/records-forms.json`) is the call sequence; this script replays it.
 *
 * - `seed` installs the package `org.qa.perf100k` (namespace `qp`), saves the
 *   object `qp_order` (private OWD; text, two selects, a number, a date),
 *   and writes the rows through `POST /api/v1/data/qp_order/createMany` in
 *   batches of 200 (the stock `maxBatchSize`), four batches in flight. With a
 *   member (`--member-email`/`--member-password`, e.g. the persona
 *   `qa-fixture.mjs contributor-member` prints), it also saves the permission
 *   set `qp_order_reader` (allowRead, no read scope), binds it to the member,
 *   and makes the member the owner of every other block of 32 rows, so the
 *   member reads half the table through the private-OWD owner predicate. The
 *   rows are a pure function of their index (`rowAt`), so every count a probe
 *   checks is computed here, not stored. A re-run against a seeded object
 *   writes nothing; an object holding some other count is refused (discard
 *   the run's DB and boot again).
 * - `measure` signs in (the admin, and the member when given), sends each
 *   probe once to warm it, then `--runs` times (default 5), and judges the
 *   median against the probe's budget. Each probe also checks its answer is
 *   the whole answer (the total, the group counts, the sort order), so a fast
 *   answer over a truncated page cannot pass. The time is the client's wall
 *   clock for one request on the same host as the server: the network leg is
 *   not in it, and a 问数 probe times the tool call an AI client sends, not
 *   the model's own thinking.
 *
 * Progress goes to stderr; the result is ONE JSON object on stdout. Exit 0:
 * seeded / every probe within budget with a whole answer. Exit 1: a step
 * answered what the recipe says it must not, or a probe is over budget or
 * answered short. Exit 2: an input or prerequisite is missing, nothing run.
 */

const PACKAGE_ID = 'org.qa.perf100k';
const OBJECT = 'qp_order';
const PERMISSION_SET = 'qp_order_reader';
const DEFAULT_ROWS = 100_000;
const BATCH = 200;
const IN_FLIGHT = 4;
const OWNER_BLOCK = 32;

/** Budgets, milliseconds, on the median of the timed runs. */
const BUDGETS = { list: 500, aggregate: 1000, ask: 2000 };

const STATUSES = ['open', 'won', 'lost', 'hold'];
const REGIONS = ['north', 'south', 'east', 'west', 'central', 'apac', 'emea', 'latam'];
const DAY = 86_400_000;
const EPOCH = Date.UTC(2025, 0, 1);

class Refusal extends Error {}
class StepFailure extends Error {}

function log(line) {
  process.stderr.write(`perf-100k: ${line}\n`);
}

// ── the pure core ────────────────────────────────────────────────────────────

/** Row `i` of the table: every probe's expected answer is derived from this. */
function rowAt(i) {
  return {
    name: `PO-${String(i).padStart(6, '0')}`,
    status: STATUSES[i % 4],
    region: REGIONS[Math.floor(i / 4) % 8],
    amount: ((i * 7919) % 100_000) / 100,
    close_date: new Date(EPOCH + ((i * 13) % 730) * DAY).toISOString().slice(0, 10),
  };
}

/** Whether row `i` belongs to the member (every other block of 32). */
function memberOwns(i) {
  return Math.floor(i / OWNER_BLOCK) % 2 === 1;
}

/** The counts the probes check, for the admin (`all`) or the member (`member`). */
function expectedCounts(rows, who) {
  const out = { total: 0, openApac: 0, wonByRegion: {}, byRegion: {} };
  for (let i = 0; i < rows; i++) {
    if (who === 'member' && !memberOwns(i)) continue;
    const r = rowAt(i);
    out.total++;
    out.byRegion[r.region] = (out.byRegion[r.region] ?? 0) + 1;
    if (r.status === 'open' && r.region === 'apac') out.openApac++;
    if (r.status === 'won') out.wonByRegion[r.region] = (out.wonByRegion[r.region] ?? 0) + 1;
  }
  return out;
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** One probe's verdict: within budget on the median, and the answer whole. */
function judge(budgetMs, timings, wholeAnswer) {
  const med = Math.round(median(timings));
  const withinBudget = med <= budgetMs;
  return { verdict: withinBudget && wholeAnswer.ok ? 'pass' : 'fail', medianMs: med, budgetMs, withinBudget, wholeAnswer };
}

function descending(values) {
  return values.every((v, i) => i === 0 || values[i - 1] >= v);
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith('--')) throw new Refusal(`unexpected argument "${arg}"`);
    const [key, inline] = arg.slice(2).split('=', 2);
    if (inline !== undefined) flags[key] = inline;
    else if (rest[i + 1] !== undefined && !rest[i + 1].startsWith('--')) flags[key] = rest[++i];
    else flags[key] = true;
  }
  return { command, flags };
}

function baseUrlOf(flags) {
  return String(flags['base-url'] || `http://localhost:${process.env.OS_PORT || 3000}`).replace(/\/$/, '');
}

function positiveInt(flags, key, fallback) {
  if (flags[key] === undefined) return fallback;
  const n = Number(flags[key]);
  if (!Number.isInteger(n) || n < 1) throw new Refusal(`--${key} needs a whole number above 0, got "${flags[key]}"`);
  return n;
}

function memberOf(flags) {
  const email = flags['member-email'];
  const password = flags['member-password'];
  if (email === undefined && password === undefined) return null;
  if (typeof email !== 'string' || typeof password !== 'string') {
    throw new Refusal('--member-email and --member-password go together, each with a value');
  }
  return { email, password };
}

async function call(base, method, path, { token, body, accept = 'application/json' } = {}) {
  const headers = { Accept: accept, Origin: base };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const started = performance.now();
  let res;
  try {
    res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (err) {
    throw new Refusal(`nothing answers at ${base} (${err.cause?.code || err.message}): boot the showcase first, or pass --base-url`);
  }
  const text = await res.text();
  const ms = performance.now() - started;
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, json, text, ms, headers: res.headers };
}

function expectStatus(step, answer, ...statuses) {
  if (!statuses.includes(answer.status)) {
    throw new StepFailure(`${step}: answered ${answer.status}, expected ${statuses.join(' or ')} — ${answer.text.slice(0, 400)}`);
  }
  return answer;
}

async function signIn(base, who) {
  const answer = expectStatus(`sign in as ${who.email}`, await call(base, 'POST', '/api/v1/auth/sign-in/email', { body: who }), 200);
  const token = answer.headers.get('set-auth-token');
  if (!token) throw new StepFailure(`sign in as ${who.email}: 200 without a set-auth-token header`);
  const session = expectStatus(`read ${who.email}'s session`, await call(base, 'GET', '/api/v1/auth/get-session', { token }), 200);
  return { token, userId: session.json?.user?.id, organizationId: session.json?.session?.activeOrganizationId };
}

function adminOf(flags) {
  return { email: String(flags['admin-email'] || 'admin@objectos.ai'), password: String(flags['admin-password'] || 'admin123') };
}

async function rowCount(base, token) {
  const answer = expectStatus(`count ${OBJECT}`, await call(base, 'GET', `/api/v1/data/${OBJECT}?top=1&count=true`, { token }), 200);
  return answer.json?.total;
}

// ── seed ─────────────────────────────────────────────────────────────────────

async function seed(flags) {
  const base = baseUrlOf(flags);
  const rows = positiveInt(flags, 'rows', DEFAULT_ROWS);
  const memberCreds = memberOf(flags);
  const admin = await signIn(base, adminOf(flags));
  const member = memberCreds ? await signIn(base, memberCreds) : null;

  const install = await call(base, 'POST', '/api/v1/packages', {
    token: admin.token,
    body: { manifest: { id: PACKAGE_ID, name: 'QA perf 100k fixture', version: '1.0.0', type: 'app', namespace: 'qp' }, enableOnInstall: true },
  });
  // 409 = installed by an earlier run of this recipe on the same DB.
  expectStatus(`install ${PACKAGE_ID}`, install, 200, 201, 409);
  expectStatus(`save object ${OBJECT}`, await call(base, 'PUT', `/api/v1/meta/object/${OBJECT}?package=${PACKAGE_ID}`, {
    token: admin.token,
    body: {
      name: OBJECT,
      label: 'QA Perf Order',
      sharingModel: 'private',
      fields: {
        name: { type: 'text', label: 'Name', required: true },
        status: { type: 'select', label: 'Status', options: STATUSES.map((v) => ({ value: v, label: v })) },
        region: { type: 'select', label: 'Region', options: REGIONS.map((v) => ({ value: v, label: v })) },
        amount: { type: 'number', label: 'Amount', scale: 2 },
        close_date: { type: 'date', label: 'Close date' },
      },
    },
  }), 200, 201);

  if (member) {
    expectStatus(`save permission set ${PERMISSION_SET}`, await call(base, 'PUT', `/api/v1/meta/permission/${PERMISSION_SET}?package=${PACKAGE_ID}`, {
      token: admin.token,
      body: { name: PERMISSION_SET, label: 'QA perf reader', objects: { [OBJECT]: { allowRead: true } } },
    }), 200, 201);
    const bound = expectStatus('read the member\'s permission sets', await call(base, 'GET',
      `/api/v1/data/sys_user_permission_set?top=50&filter=${encodeURIComponent(JSON.stringify({ user_id: member.userId, permission_set: PERMISSION_SET }))}`,
      { token: admin.token }), 200);
    if (!(bound.json?.records ?? []).length) {
      expectStatus(`bind ${PERMISSION_SET} to the member`, await call(base, 'POST', '/api/v1/data/sys_user_permission_set', {
        token: admin.token,
        body: { user_id: member.userId, permission_set: PERMISSION_SET, organization_id: admin.organizationId },
      }), 200, 201);
    }
  }

  const held = await rowCount(base, admin.token);
  if (held === rows) {
    log(`${OBJECT} already holds ${rows} rows: nothing written`);
    return { seeded: 0, rows, object: OBJECT, package: PACKAGE_ID, member: member?.userId ?? null };
  }
  if (held !== 0) {
    throw new StepFailure(`${OBJECT} holds ${held} rows, neither 0 nor ${rows}: discard the run's DB and boot again (a partial table would make every expected count wrong)`);
  }

  log(`writing ${rows} rows into ${OBJECT}, ${BATCH} per createMany, ${IN_FLIGHT} in flight`);
  const started = performance.now();
  let next = 0;
  let written = 0;
  const worker = async () => {
    while (next < rows) {
      const from = next;
      next = Math.min(rows, from + BATCH);
      const batch = [];
      for (let i = from; i < next; i++) {
        batch.push(member && memberOwns(i) ? { ...rowAt(i), owner_id: member.userId } : rowAt(i));
      }
      expectStatus(`createMany rows ${from}..${next - 1}`, await call(base, 'POST', `/api/v1/data/${OBJECT}/createMany`, { token: admin.token, body: batch }), 201);
      written += batch.length;
      if (written % 10_000 === 0) log(`${written} rows`);
    }
  };
  await Promise.all(Array.from({ length: IN_FLIGHT }, worker));
  const after = await rowCount(base, admin.token);
  if (after !== rows) throw new StepFailure(`after seeding ${OBJECT} holds ${after} rows, expected ${rows}`);
  return {
    seeded: written, rows, seconds: Math.round((performance.now() - started) / 100) / 10,
    object: OBJECT, package: PACKAGE_ID, member: member?.userId ?? null,
    teardown: 'discard the run\'s own DB (boot with --fresh or a file DB of the run\'s own)',
  };
}

// ── measure ──────────────────────────────────────────────────────────────────

/** A 问数 tool call over the MCP door; the answer's JSON is in its text content. */
async function askTool(base, token, id, name, args) {
  const answer = await call(base, 'POST', '/api/v1/mcp', {
    token,
    accept: 'application/json, text/event-stream',
    body: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
  });
  let envelope = answer.json;
  if (!envelope) {
    const data = answer.text.split('\n').find((l) => l.startsWith('data:'));
    try { envelope = data ? JSON.parse(data.slice(5)) : undefined; } catch { envelope = undefined; }
  }
  const text = envelope?.result?.content?.find((c) => c.type === 'text')?.text;
  let payload;
  try { payload = text ? JSON.parse(text) : undefined; } catch { payload = undefined; }
  return { ...answer, payload, isError: Boolean(envelope?.result?.isError || envelope?.error) };
}

function probesFor(who, expected) {
  const listPath = (q) => `/api/v1/data/${OBJECT}?${q}`;
  return [
    {
      id: `list.first-page.${who}`, kind: 'list',
      send: (base, token) => call(base, 'GET', listPath('top=50&count=true&sort=-amount'), { token }),
      check: (a) => {
        const amounts = (a.json?.records ?? []).map((r) => r.amount);
        return { ok: a.status === 200 && a.json?.total === expected.total && amounts.length === 50 && descending(amounts), total: a.json?.total, expected: expected.total, rows: amounts.length };
      },
    },
    {
      id: `list.filtered.${who}`, kind: 'list',
      send: (base, token) => call(base, 'GET', listPath(`top=50&count=true&sort=-close_date&filter=${encodeURIComponent(JSON.stringify({ status: 'open', region: 'apac' }))}`), { token }),
      check: (a) => {
        const recs = a.json?.records ?? [];
        const ok = a.status === 200 && a.json?.total === expected.openApac && recs.every((r) => r.status === 'open' && r.region === 'apac')
          && descending(recs.map((r) => Date.parse(r.close_date)));
        return { ok, total: a.json?.total, expected: expected.openApac, rows: recs.length };
      },
    },
    {
      id: `aggregate.by-region.${who}`, kind: 'aggregate',
      send: (base, token) => call(base, 'POST', '/api/v1/analytics/query', {
        token, body: { cube: OBJECT, measures: [`${OBJECT}.count`, `${OBJECT}.amount_sum`], dimensions: [`${OBJECT}.region`] },
      }),
      check: (a) => {
        const rows = a.json?.data?.rows ?? [];
        const got = Object.fromEntries(rows.map((r) => [r[`${OBJECT}.region`], Number(r[`${OBJECT}.count`])]));
        const ok = a.status === 200 && Object.keys(expected.byRegion).length === rows.length
          && Object.entries(expected.byRegion).every(([k, v]) => got[k] === v);
        return { ok, groups: rows.length, counted: Object.values(got).reduce((s, v) => s + v, 0), expected: expected.total, inDatabase: typeof a.json?.data?.sql === 'string' };
      },
    },
    {
      id: `ask.aggregate_records.${who}`, kind: 'ask',
      send: (base, token) => askTool(base, token, 2, 'aggregate_records', {
        objectName: OBJECT, where: { status: 'won' }, groupBy: ['region'],
        aggregations: [{ function: 'count', alias: 'n' }, { function: 'sum', field: 'amount', alias: 'total' }],
      }),
      check: (a) => {
        const rows = a.payload?.rows ?? [];
        const got = Object.fromEntries(rows.map((r) => [r.region, Number(r.n)]));
        const ok = a.status === 200 && !a.isError && Object.keys(expected.wonByRegion).length === rows.length
          && Object.entries(expected.wonByRegion).every(([k, v]) => got[k] === v);
        return { ok, groups: rows.length, counted: Object.values(got).reduce((s, v) => s + v, 0) };
      },
    },
    {
      id: `ask.query_records.${who}`, kind: 'ask',
      send: (base, token) => askTool(base, token, 3, 'query_records', {
        objectName: OBJECT, where: { status: 'won' }, orderBy: [{ field: 'amount', order: 'desc' }], limit: 10,
      }),
      check: (a) => {
        const recs = a.payload?.records ?? [];
        const ok = a.status === 200 && !a.isError && recs.length === 10 && recs.every((r) => r.status === 'won') && descending(recs.map((r) => r.amount));
        return { ok, rows: recs.length };
      },
    },
  ];
}

async function measure(flags) {
  const base = baseUrlOf(flags);
  const runs = positiveInt(flags, 'runs', 5);
  const memberCreds = memberOf(flags);
  const admin = await signIn(base, adminOf(flags));
  const rows = await rowCount(base, admin.token);
  if (!rows) throw new Refusal(`${OBJECT} holds no rows: run \`seed\` first`);
  const personas = [['admin', admin, expectedCounts(rows, 'all')]];
  if (memberCreds) personas.push(['member', await signIn(base, memberCreds), expectedCounts(rows, 'member')]);

  const results = [];
  for (const [who, session, expected] of personas) {
    for (const probe of probesFor(who, expected)) {
      await probe.send(base, session.token); // warm-up: never scored
      const timings = [];
      let last;
      for (let n = 0; n < runs; n++) {
        last = await probe.send(base, session.token);
        timings.push(Math.round(last.ms));
      }
      const verdict = judge(BUDGETS[probe.kind], timings, probe.check(last));
      log(`${verdict.verdict.toUpperCase()} ${probe.id}: median ${verdict.medianMs} ms of [${timings.join(', ')}], budget ${verdict.budgetMs} ms`);
      results.push({ id: probe.id, kind: probe.kind, timingsMs: timings, ...verdict });
    }
  }
  const failed = results.filter((r) => r.verdict !== 'pass').map((r) => r.id);
  if (failed.length) process.exitCode = 1;
  return { base, rows, runs, budgetsMs: BUDGETS, node: process.version, verdict: failed.length ? 'fail' : 'pass', failed, results };
}

// ── self-test ────────────────────────────────────────────────────────────────
//
// AGENTS.md "Writing a `--self-test`": the battery NAMES are pinned with a
// floor each, every case registers against one as its first statement, and the
// dispatch refuses a self-test that returned without reaching its verdict.

let selfTestReachedVerdict = false;

const SELF_TEST_BATTERIES = Object.freeze({
  generator: 2, // rows are a pure function of their index
  counts: 4, // the expected answers every probe checks
  judge: 4, // median and the budget verdict
  inputs: 2, // refused flags
});
const SELF_TEST_BATTERY_FLOOR = 4;

function selfTestRefuses(fn) {
  try { fn(); } catch (e) { return e instanceof Refusal; }
  return false;
}

function selfTest() {
  const all = expectedCounts(DEFAULT_ROWS, 'all');
  const mine = expectedCounts(DEFAULT_ROWS, 'member');
  const cases = [
    ['generator', 'rowAt is a pure function of the index', () => JSON.stringify(rowAt(7)) === JSON.stringify(rowAt(7))],
    ['generator', 'names are zero-padded to six digits', () => rowAt(0).name === 'PO-000000' && rowAt(99_999).name === 'PO-099999'],
    ['counts', 'the admin reads every row, eight regions of 12,500', () => all.total === DEFAULT_ROWS
      && Object.keys(all.byRegion).length === 8 && Object.values(all.byRegion).every((v) => v === 12_500)],
    ['counts', 'the member owns 49,984 rows across all eight regions', () => mine.total === 49_984 && Object.keys(mine.byRegion).length === 8],
    ['counts', 'the member\'s rows carry every status in every region', () => Object.keys(mine.wonByRegion).length === 8 && mine.openApac > 0],
    ['counts', 'the filter and won counts are non-trivial', () => all.openApac === 3125
      && Object.values(all.wonByRegion).reduce((s, v) => s + v, 0) === 25_000],
    ['judge', 'median of odd and even counts', () => median([5, 1, 3]) === 3 && median([4, 1, 3, 2]) === 2.5],
    ['judge', 'a median at 480 ms passes a 500 ms budget', () => judge(500, [400, 600, 450, 700, 480], { ok: true }).verdict === 'pass'],
    ['judge', 'a median at 550 ms fails a 500 ms budget', () => judge(500, [400, 600, 550, 700, 480], { ok: true }).verdict === 'fail'],
    ['judge', 'a fast answer that is not whole fails', () => judge(500, [10, 10, 10], { ok: false }).verdict === 'fail'],
    ['judge', 'the sort-order check reads descending order', () => descending([3, 2, 2, 1]) && !descending([1, 2])],
    ['inputs', 'a member email without a password is refused', () => selfTestRefuses(() => memberOf({ 'member-email': 'a@b' }))],
    ['inputs', '--rows 0 is refused', () => selfTestRefuses(() => positiveInt({ rows: '0' }, 'rows', 1))],
  ];
  const seen = new Map();
  let failed = 0;
  for (const [battery, label, run] of cases) {
    seen.set(battery, (seen.get(battery) ?? 0) + 1);
    let held = false;
    try { held = run() === true; } catch { held = false; }
    if (!held) {
      failed++;
      process.stderr.write(`✗ ${battery}: ${label}\n`);
    }
  }
  const declared = Object.keys(SELF_TEST_BATTERIES);
  const floor = [];
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floor.push(`the roster declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  for (const name of seen.keys()) if (!declared.includes(name)) floor.push(`battery "${name}" is not declared in SELF_TEST_BATTERIES`);
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) floor.push(`battery "${name}" registered ${count} case(s), below its pinned ${SELF_TEST_BATTERIES[name]}: cases stopped running`);
  }
  for (const line of floor) process.stderr.write(`✗ self-test floor: ${line}\n`);
  if (failed + floor.length > 0) {
    process.stderr.write(`✗ perf-100k self-test: ${failed} case(s) and ${floor.length} floor breach(es)\n`);
    process.exit(1);
  }
  process.stdout.write(`✓ perf-100k self-test: ${cases.length} cases in ${declared.length} batteries pass\n`);
  selfTestReachedVerdict = true;
}

// ── dispatch ─────────────────────────────────────────────────────────────────

const COMMANDS = { seed, measure };

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === 'help' || argv.some((a) => a === '--help' || a === '-h')) {
    const { readFileSync } = await import('node:fs');
    const header = readFileSync(new URL(import.meta.url), 'utf8').split('## What it does')[0];
    process.stdout.write(`${header.split('\n').filter((l) => l.startsWith(' *')).map((l) => l.replace(/^ \* ?/, '')).join('\n').trim()}\n`);
    return;
  }
  if (argv[0] === '--self-test') {
    selfTest();
    if (!selfTestReachedVerdict) {
      log('self-test returned without reaching its verdict: no success line was printed, so this is not a pass');
      process.exit(1);
    }
    return;
  }
  const { command, flags } = parseArgs(argv);
  const run = COMMANDS[command];
  if (!run) throw new Refusal(`unknown command "${command ?? ''}": one of ${Object.keys(COMMANDS).join(', ')}, or --self-test`);
  const result = await run(flags);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((err) => {
  if (err instanceof Refusal) {
    log(`REFUSED — ${err.message}`);
    process.exit(2);
  }
  log(`FAILED — ${err instanceof StepFailure ? err.message : err.stack}`);
  process.exit(1);
});

#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/self-test — the receiver, the bundle, the comparison and the deploy, offline.
 *
 *   node scripts/pm/fleet-write-service/self-test.mjs --self-test
 *
 * A sample delivery signed with a test secret goes through the real handler, the relay's real validator and the real
 * `schema.sql` on an in-memory SQLite (the engine D1 runs). Needs `pnpm install`: the bundle battery builds the Worker.
 */

import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../../invoked-as.mjs';
import { CLOCK_SKEW_MS, DEAD_LETTER_MS, DECLARED_DEAD_LETTER_MS } from '../fleet-write/dead-letter.mjs';
import { RELAY_EVENT_TYPE, RELAY_REPO } from '../fleet-write/ops.mjs';
import { ANSWER_APP, SAYS, STATUS_NAME, statusId } from '../fleet-write/service-route.mjs';
import { fixturePayload } from '../fleet-write/validate.mjs';
import { OUTFILE, buildService, digestOf, lagOf } from './build.mjs';
import { DATABASE, ROWS, addressOf, configFor, main as cloudflare, parseArgs as cloudflareArgs, wranglerEnv } from './cloudflare.mjs';
import { EXIT_DIFFERENCES, EXIT_NOT_ENOUGH, LATE_AFTER_MS, compare, exitFor, parseArgs, readRuns, recordsOf, reportOf } from './compare.mjs';
import { MAX_BODY_BYTES, handle } from './receive.mjs';
import * as entry from './worker.mjs';
import { WRITER_BATTERIES, writerBatteries } from './writer.battery.mjs';

const SELF_TEST_BATTERIES = Object.freeze({
  'the door: only a delivery GitHub signed is read': 9,
  'the record: what is kept of a relay dispatch': 6,
  'no payload text: a planted sentence reaches no column, answer or log': 4,
  'the answer: the relay validator and its age judgement': 6,
  'storage: one row a delivery, and a failure is said': 3,
  'the bundle: the relay sources themselves, stamped': 9,
  'the comparison: missed, doubled, extra, late, sender, verdict': 10,
  'the comparison: coverage, input and the run list': 8,
  'Cloudflare: the deploy, its order and its silence, and the records read back': 28,
  ...WRITER_BATTERIES,
});
const SELF_TEST_BATTERY_FLOOR = 18;
let selfTestReachedVerdict = false;

const SECRET = 'a-test-secret-and-nothing-else';
const NOW = Date.parse('2026-12-23T05:00:00.000Z');
const PLANTED = 'PLANTED the login form skips its check';

const sign = (body, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const stampAt = (ageMs) => new Date(NOW - ageMs).toISOString();
const freshPayload = (overrides = {}) => fixturePayload({ dispatched_at: stampAt(2000), dead_letter_ms: DECLARED_DEAD_LETTER_MS, ...overrides });
const deliveryOf = (payload, overrides = {}) => ({ action: RELAY_EVENT_TYPE, branch: 'main', client_payload: payload, repository: { full_name: RELAY_REPO }, sender: { login: 'os-elon-musk' }, installation: { id: 1 }, ...overrides });

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  return {
    rows: () => sqlite.prepare('SELECT * FROM deliveries ORDER BY received_at').all().map((row) => ({ ...row })),
    prepare: (sql) => ({ bind: (...values) => ({ run: async () => sqlite.prepare(sql).run(...values) }) }),
  };
}

async function send(delivery, { env, headers = {}, body = JSON.stringify(delivery), nowMs = NOW, path = '/webhook', method = 'POST' } = {}) {
  const request = new Request(`https://service.test${path}`, {
    method,
    headers: { 'x-github-event': 'repository_dispatch', 'x-github-delivery': '0b989ba4-242f-11e5-81e1-c7b6966d2516', 'x-hub-signature-256': sign(body), ...headers },
    ...(method === 'POST' ? { body } : {}),
  });
  const response = await handle(request, env, { now: () => nowMs });
  return { status: response.status, text: await response.text() };
}

const freshEnv = () => ({ OS_FLEET_WEBHOOK_SECRET: SECRET, DB: database() });

async function recorded(payload, options = {}) {
  const env = freshEnv();
  const answer = await send(deliveryOf(payload, options.delivery), { env, ...options });
  return { ...answer, rows: env.DB.rows(), row: env.DB.rows()[0] };
}

async function doorBattery(t) {
  const statusOf = async (options, delivery = deliveryOf(freshPayload())) => {
    const env = options.env ?? freshEnv();
    const { status } = await send(delivery, { env, ...options });
    return [status, env.DB?.rows().length ?? 0];
  };
  t('a signed relay dispatch is recorded', await statusOf({}), [202, 1]);
  t('another secret, no signature and a short one are refused, and nothing is kept', [await statusOf({ headers: { 'x-hub-signature-256': sign('x', 'other') } }), await statusOf({ headers: { 'x-hub-signature-256': '' } }), await statusOf({ headers: { 'x-hub-signature-256': 'sha256=ab' } })], [[401, 0], [401, 0], [401, 0]]);
  t('one changed byte breaks the signature', await statusOf({ headers: { 'x-hub-signature-256': sign(JSON.stringify(deliveryOf(freshPayload({ request_id: 'fw-other' })))) } }), [401, 0]);
  t('no secret configured refuses everything', await statusOf({ env: { DB: database() } }), [503, 0]);
  t('another event, another event type and another repository are signed and not recorded', [await statusOf({ headers: { 'x-github-event': 'ping' } }), await statusOf({}, deliveryOf(freshPayload(), { action: 'fleet-probe' })), await statusOf({}, deliveryOf(freshPayload(), { repository: { full_name: 'objectstack-ai/hotcrm' } }))], [[204, 0], [204, 0], [204, 0]]);
  t('signed bytes that are not JSON are unreadable', await statusOf({ body: 'not json' }), [400, 0]);
  t('a delivery without its id is unreadable', await statusOf({ headers: { 'x-github-delivery': '' } }), [400, 0]);
  t('a body over the cap is refused unread', await statusOf({ body: 'x'.repeat(MAX_BODY_BYTES + 1) }), [413, 0]);
  t('only POST /webhook and GET /version answer', [(await send(null, { env: freshEnv(), path: '/webhook', method: 'GET' })).status, (await send({}, { env: freshEnv(), path: '/other' })).status, JSON.parse((await send(null, { env: {}, path: '/version', method: 'GET' })).text).mode], [405, 404, 'record-only']);
}

async function recordBattery(t) {
  const payload = freshPayload({ actions: [{ op: 'comment', issue: 1, body: 'x' }, { op: 'labels_add', issue: 1, labels: ['a'] }] });
  const { row } = await recorded(payload);
  t('the whole row', { ...row, ops: JSON.parse(row.ops) }, { delivery_id: '0b989ba4-242f-11e5-81e1-c7b6966d2516', request_id: payload.request_id, dispatched_at: stampAt(2000), received_at: new Date(NOW).toISOString(), sender: 'os-elon-musk', target_repo: payload.repo, ops: ['comment', 'labels_add'], answer: 'accepted', problem_count: 0, source_commit: null, receipts: 1 });
  t('the sender is the signed one, not a payload key', (await recorded({ ...freshPayload(), sender: { login: 'somebody-else' } })).row.sender, 'os-elon-musk');
  t('an App sender keeps its suffix', (await recorded(freshPayload(), { delivery: { sender: { login: 'objectstack-fleet[bot]' } } })).row.sender, 'objectstack-fleet[bot]');
  t('a request id over the cap is not kept', (await recorded(freshPayload({ request_id: 'a'.repeat(65) }))).row.request_id, null);
  t('a target outside the organization is not kept', (await recorded(freshPayload({ repo: 'somebody/else' }))).row.target_repo, null);
  t('a dispatch with no payload at all is recorded as refused', await recorded(null).then(({ status, row: { answer, ops, request_id: id } }) => [status, answer, ops, id]), [202, 'refused', '[]', null]);
}

async function textBattery(t) {
  const hostile = {
    request_id: PLANTED,
    repo: `objectstack-ai/${PLANTED}`,
    session: PLANTED,
    dispatched_at: PLANTED,
    [PLANTED]: PLANTED,
    actions: [{ op: PLANTED, body: PLANTED }, { op: 'advisory_report', summary: PLANTED, description: PLANTED, [PLANTED]: 1 }, PLANTED],
  };
  const lines = [];
  const methods = ['log', 'info', 'warn', 'error', 'debug'];
  const kept = methods.map((name) => console[name]);
  let refused;
  let accepted;
  let unstored;
  try {
    for (const name of methods) console[name] = (...parts) => lines.push(parts.join(' '));
    refused = await recorded(hostile, { delivery: { sender: { login: PLANTED } } });
    accepted = await recorded(freshPayload({ actions: [{ op: 'advisory_report', summary: PLANTED, description: PLANTED }] }));
    unstored = await send(deliveryOf(hostile), { env: { OS_FLEET_WEBHOOK_SECRET: SECRET, DB: { prepare: () => { throw new Error(PLANTED); } } } });
  } finally {
    methods.forEach((name, i) => { console[name] = kept[i]; });
  }
  const clean = (value) => !JSON.stringify(value).includes('PLANTED');
  t('every payload value planted: refused, and only the shapes are left', [clean(refused), refused.row.answer, JSON.parse(refused.row.ops), refused.row.sender], [true, 'refused', ['unknown', 'advisory_report', 'unknown'], null]);
  t('a valid advisory report keeps its op name alone', [clean(accepted), accepted.row.answer, accepted.row.ops], [true, 'accepted', '["advisory_report"]']);
  t('a storage error quoting the payload is answered without it', [unstored.status, clean(unstored)], [503, true]);
  t('nothing at all is logged', lines, []);
}

async function answerBattery(t) {
  const answerOf = async (payload) => (await recorded(payload)).row.answer;
  const undeclared = (ageMs) => { const payload = freshPayload({ dispatched_at: stampAt(ageMs) }); delete payload.dead_letter_ms; return payload; };
  t('an unknown op is refused, with a count and no reason', await recorded(freshPayload({ actions: [{ op: 'pr_merge', pull: 1 }] })).then(({ row }) => [row.answer, row.problem_count > 0]), ['refused', true]);
  t('a declared limit: at it accepted, past it dead', [await answerOf(freshPayload({ dispatched_at: stampAt(DECLARED_DEAD_LETTER_MS) })), await answerOf(freshPayload({ dispatched_at: stampAt(DECLARED_DEAD_LETTER_MS + 1) }))], ['accepted', 'dead-letter']);
  t('no declared limit: the legacy one', [await answerOf(undeclared(DEAD_LETTER_MS)), await answerOf(undeclared(DEAD_LETTER_MS + 1))], ['accepted', 'dead-letter']);
  t('stamped too far ahead is dead', await answerOf(freshPayload({ dispatched_at: stampAt(-CLOCK_SKEW_MS - 1) })), 'dead-letter');
  t('an unknown envelope key is refused', await answerOf({ ...freshPayload(), extra: 1 }), 'refused');
  t('a target outside the organization is refused', await answerOf(freshPayload({ repo: 'somebody/else' })), 'refused');
}

async function storageBattery(t) {
  const env = freshEnv();
  const delivery = deliveryOf(freshPayload());
  await send(delivery, { env });
  const again = await send(delivery, { env, nowMs: NOW + 60_000 });
  t('a redelivery raises receipts and keeps the first receipt time', [again.status, env.DB.rows().map((row) => [row.receipts, row.received_at])], [202, [[2, new Date(NOW).toISOString()]]]);
  await send(delivery, { env, headers: { 'x-github-delivery': '11111111-242f-11e5-81e1-c7b6966d2516' } });
  t('the same request under another delivery id is a second row', env.DB.rows().length, 2);
  t('no table is a 503, so GitHub lists the delivery as failed', (await send(delivery, { env: { OS_FLEET_WEBHOOK_SECRET: SECRET, DB: { prepare: () => ({ bind: () => ({ run: async () => { throw new Error('no such table'); } }) }) } } })).status, 503);
}

async function bundleBattery(t) {
  const { text, stamp, sources, imports } = await buildService({ commit: 'c'.repeat(40), dirty: false });
  const workflow = readFileSync(new URL('../../../.github/workflows/fleet-write-service-deploy.yml', import.meta.url), 'utf8');
  const patterns = [...workflow.slice(workflow.indexOf('    paths:'), workflow.indexOf('  workflow_dispatch:')).matchAll(/^ {6}- (\S+)$/gm)].map(([, glob]) => new RegExp(`^${glob.replace(/[.]/g, '\\.').replace(/\*+/g, (stars) => (stars === '**' ? '.*' : '[^/]*'))}$`));
  t('a change to any file in the bundle starts a deploy', sources.filter((path) => !patterns.some((pattern) => pattern.test(path))), []);
  t('it holds the relay validator, op table and dead-letter files themselves', ['validate', 'ops', 'dead-letter'].map((name) => sources.includes(`scripts/pm/fleet-write/${name}.mjs`)), [true, true, true]);
  t('it imports built-ins of the runtime alone', [imports.length > 0, imports.filter((path) => !path.startsWith('node:') || /child_process|perf_hooks/.test(path))], [true, []]);
  t('the entry exports its handler and the class of the writer: the runtime refuses to start on more', Object.keys(entry), ['FleetWriter', 'default']);
  const config = readFileSync(new URL('./wrangler.jsonc', import.meta.url), 'utf8');
  t('the deploy configuration uploads the file the build writes', config.match(/"main": "([^"]+)"/)?.[1], relative(fileURLToPath(new URL('.', import.meta.url)), OUTFILE));
  t('it carries its commit and digest', [text.includes(stamp.commit), text.includes(stamp.sourceDigest), /^[0-9a-f]{64}$/.test(stamp.sourceDigest)], [true, true, true]);
  t('one changed byte in one source changes the digest', digestOf(['a', 'b'], (path) => path) === digestOf(['b', 'a'], (path) => (path === 'a' ? 'A' : path)), false);
  const live = { service: 'fleet-write-service', commit: 'old', sourceDigest: stamp.sourceDigest };
  t('…or another deploy than the one asked for', [lagOf({ ...live, deploy: 'a' }, stamp, 'a').lags, lagOf({ ...live, deploy: 'a' }, stamp, 'b').lags, lagOf(live, stamp, 'a').lags], [false, true, true]);
  t('a lag is a different digest, not a different commit, and another answer is no reading', [lagOf(live, stamp).lags, lagOf({ ...live, sourceDigest: 'x' }, stamp).lags, lagOf({ ok: true }, stamp)], [false, true, null]);
}

const FROM = Date.parse('2026-12-20T00:00:00Z');
const TO = FROM + 72 * 3_600_000;
const at = (ms) => new Date(ms).toISOString();
const MIDDLE = FROM + 36 * 3_600_000;
const runOf = (id, overrides = {}) => ({ id, name: `fleet-write ${id}`, created_at: at(MIDDLE), conclusion: 'success', actor: 'seat', ...overrides });
const rowOf = (id, overrides = {}) => ({ delivery_id: `d-${id}`, request_id: id, received_at: at(MIDDLE + 1000), sender: 'seat', answer: 'accepted', source_commit: 'abc', receipts: 1, ...overrides });
const peak = Array.from({ length: 600 }, (_, i) => `p${i}`);
const compared = (runs, records) => compare({ runs: [...peak.map((id) => runOf(id)), ...runs], records: [...peak.map((id) => rowOf(id)), ...records], fromMs: FROM, toMs: TO });

function differenceBattery(t) {
  const only = (result) => Object.fromEntries(Object.entries(result.differences).filter(([, ids]) => ids.length > 0));
  const clean = compared([], []);
  t('a clean window has no difference and exits 0', [only(clean), exitFor(clean)], [{}, 0]);
  const missed = compared([runOf('a')], []);
  t('a run and no delivery is missed, and exits 1', [only(missed), exitFor(missed)], [{ missed: ['a'] }, EXIT_DIFFERENCES]);
  t('two runs and one delivery of one id is missed too', only(compared([runOf('a'), runOf('a', { id: 2 })], [rowOf('a')])), { missed: ['a'] });
  t('one run and two deliveries is doubled', only(compared([runOf('a')], [rowOf('a'), rowOf('a', { delivery_id: 'd2' })])), { doubled: ['a'] });
  t('a delivery and no run is extra, unless it sits on the edge', only(compared([], [rowOf('a'), rowOf('b', { received_at: at(TO - 1000) })])), { extra: ['a'] });
  t('late is over the limit, not at it', only(compared([runOf('a'), runOf('b')], [rowOf('a', { received_at: at(MIDDLE + LATE_AFTER_MS) }), rowOf('b', { received_at: at(MIDDLE + LATE_AFTER_MS + 1) })])), { late: ['b'] });
  t('two accounts for one request', only(compared([runOf('a')], [rowOf('a', { sender: 'other' })])), { senders: ['a'] });
  t('refused here and written there', only(compared([runOf('a')], [rowOf('a', { answer: 'refused' })])), { verdicts: ['a'] });
  t('dead-lettered here and written there: a seat clock ahead of both is too new on receipt and fresh when the run judges it', only(compared([runOf('a')], [rowOf('a', { answer: 'dead-letter' })])), { verdicts: ['a'] });
  t('a failed run is counted as lost by the relay and is no disagreement', [only(compared([runOf('a', { conclusion: 'failure' })], [rowOf('a')])), compared([runOf('a', { conclusion: 'failure' })], [rowOf('a')]).lostByRelay], [{}, 1]);
}

function coverageBattery(t) {
  const around = (hours) => compare({ runs: peak.map((id) => runOf(id)), records: peak.map((id) => rowOf(id)), fromMs: MIDDLE - hours * 1_800_000, toMs: MIDDLE + hours * 1_800_000 });
  const short = around(11);
  t('12 h with a peak hour is enough', exitFor(around(12)), 0);
  t('under 12 h is not enough, whatever it holds', [exitFor(short), reportOf(short, { fromMs: FROM, toMs: TO }).includes('NOT ENOUGH')], [EXIT_NOT_ENOUGH, true]);
  t('72 h without a peak hour is not enough', exitFor(compare({ runs: [runOf('a')], records: [rowOf('a')], fromMs: FROM, toMs: TO })), EXIT_NOT_ENOUGH);
  t('the report names a missed id', reportOf(compared([runOf('fw-lost')], []), { fromMs: FROM, toMs: TO }).includes('| Missed by the service | 1 | `fw-lost` |'), true);
  t('rows are read from a plain list and from wrangler, and anything else is refused', [recordsOf([rowOf('a')]).length, recordsOf([{ results: [rowOf('a')], success: true }]).length, (() => { try { recordsOf([{ success: false }]); return 'read'; } catch { return 'refused'; } })()], [1, 1, 'refused']);
  t('an unknown flag, a missing window and a reversed one are usage', [parseArgs(['--x', 'y']), parseArgs(['--records', 'r']), parseArgs(['--records', 'r', '--from', at(TO), '--to', at(FROM)])], [null, null, null]);

  const all = Array.from({ length: 2500 }, (_, i) => ({ id: i, display_title: `fleet-write r${i}`, created_at: at(FROM + i * 1000), conclusion: null, actor: { login: 'seat' } }));
  const get = ({ created, page }) => {
    const [from, to] = created.split('..').map((text) => Date.parse(text));
    const hits = all.filter((run) => Date.parse(run.created_at) >= from && Date.parse(run.created_at) <= to);
    return { total_count: hits.length, workflow_runs: hits.slice(0, 1000).slice((page - 1) * 100, page * 100) };
  };
  t('a window over the 1,000-run list is halved until it is read whole', new Set(readRuns({ fromMs: FROM, toMs: FROM + 2500_000, get }).map((run) => run.id)).size, 2500);
  const cut = (query) => ({ ...get(query), workflow_runs: query.page === 1 ? get(query).workflow_runs : [] });
  t('a list that ends early is refused, never read as complete', (() => { try { readRuns({ fromMs: FROM, toMs: FROM + 500_000, get: cut }); return 'read'; } catch { return 'refused'; } })(), 'refused');
}

const SETTINGS = Object.freeze({ CLOUDFLARE_API_TOKEN: 'PLANTED-token', CLOUDFLARE_ACCOUNT_ID: 'PLANTED-account', OS_FLEET_WEBHOOK_SECRET: 'PLANTED-secret' });

/** `cloudflare.mjs` against a stand-in for wrangler: what it was asked, what it was handed, and every line printed. */
async function onCloudflare(argv, { databases = [], env = SETTINGS, rows = [], live = [0], fail = null, fetchImpl = async () => new Response('{}', { status: 404 }) } = {}) {
  const asked = [];
  const seen = { config: null, secrets: null, sql: [], waits: 0 };
  const known = [...databases];
  const answers = [...live];
  const wrangler = (args, { env: given }) => {
    const name = args.slice(0, args[0] === 'd1' ? 2 : 1).join(' ');
    asked.push(name);
    if (name === fail) throw Object.assign(new Error(`Command failed: ${Object.values(given).join(' ')}`), { status: 1 });
    const after = (flag) => args[args.indexOf(flag) + 1];
    if (name === 'd1 list') return JSON.stringify(known);
    if (name === 'd1 create') known.push({ name: args[2], uuid: 'made-id' });
    if (name === 'deploy') {
      seen.config = readFileSync(after('--config'), 'utf8');
      seen.secrets = after('--secrets-file');
      seen.uploaded = JSON.parse(readFileSync(seen.secrets, 'utf8'));
      writeFileSync(given.WRANGLER_OUTPUT_FILE_PATH, '{"type":"wrangler-session"}\n{"type":"deploy","targets":["https://service.test"]}\n');
    }
    if (args.includes('--command')) {
      seen.sql.push(after('--command'));
      const from = Number(/rowid > (\d+)/.exec(after('--command'))[1]);
      return JSON.stringify([{ results: rows.filter((row) => row.row_number > from).slice(0, ROWS), success: true }]);
    }
    return '';
  };
  const buildBundle = async (args) => {
    if (args.length === 0) return 0;
    seen.checked = args;
    return answers.length > 1 ? answers.shift() : answers[0];
  };
  const lines = [];
  const [log, error] = [console.log, console.error];
  console.log = (line) => lines.push(line);
  console.error = (line) => lines.push(line);
  try {
    const code = await cloudflare(argv, { env, wrangler, buildBundle, sleep: async () => { seen.waits += 1; }, now: () => NOW, fetchImpl: (url, init) => { asked.push(new URL(url).pathname.split('/').pop()); return fetchImpl(url, init); } });
    return { code, asked, seen, said: lines.join('\n') };
  } finally {
    [console.log, console.error] = [log, error];
  }
}

async function cloudflareBattery(t) {
  const first = await onCloudflare(['deploy'], { live: [3, 1, 0] });
  t('a first deploy creates the database, then the table, then uploads', [first.code, first.asked], [0, ['d1 list', 'd1 create', 'd1 list', 'd1 execute', 'check-runs', 'deploy']]);
  t('a later deploy creates nothing', (await onCloudflare(['deploy'], { databases: [{ name: DATABASE, uuid: 'old-id' }] })).asked, ['d1 list', 'd1 execute', 'check-runs', 'deploy']);
  t('the uploaded configuration names the database and the bundle beside it', [first.seen.config.includes('"made-id"'), first.seen.config.includes('"main": "worker.mjs"'), first.seen.config.includes('SET_BY_THE_DEPLOY')], [true, true, false]);
  t('the Worker gets its secret with the upload, from a file that is gone afterwards', [first.seen.uploaded, (() => { try { readFileSync(first.seen.secrets); return 'there'; } catch { return 'gone'; } })()], [{ OS_FLEET_WEBHOOK_SECRET: SETTINGS.OS_FLEET_WEBHOOK_SECRET }, 'gone']);
  t('it waits for the live service to answer with this source, and prints the webhook URL', [first.seen.waits, first.said.includes('https://service.test/webhook')], [2, true]);
  t('…from this very deploy, by its id', first.seen.checked, ['--check-live', 'https://service.test', JSON.parse(first.seen.config).vars.FLEET_WRITE_SERVICE_DEPLOY]);
  const stale = await onCloudflare(['deploy'], { live: [1] });
  t('a service that keeps answering with another source is a failed deploy', [stale.code, stale.seen.waits], [1, 11]);
  const bare = await onCloudflare(['deploy'], { env: { CLOUDFLARE_ACCOUNT_ID: 'PLANTED-account' } });
  t('a missing setting is named, and nothing is sent', [bare.code, bare.asked, bare.said.includes('CLOUDFLARE_API_TOKEN, OS_FLEET_WEBHOOK_SECRET')], [3, [], true]);
  const refused = await onCloudflare(['deploy'], { fail: 'deploy' });
  t('⛔ no setting is ever printed, a failed command that quotes them included', [refused.code, [first, stale, bare, refused].some(({ said }) => said.includes('PLANTED'))], [1, false]);
  t('a deploy replaces the running queue at once: its drain covers no 5 minutes', JSON.parse(first.seen.config).durable_objects.code_update_strategy, { mode: 'immediate' });
  t('the service answers on one address: no preview URL for any other version', JSON.parse(first.seen.config).preview_urls, false);
  t('without a mode the service records, and carries the writer it does not use', [JSON.parse(first.seen.config).vars, JSON.parse(first.seen.config).durable_objects.bindings], [{ FLEET_WRITE_SERVICE_MODE: 'record', OS_FLEET_APP_ID: '', FLEET_WRITE_SERVICE_DEPLOY: new Date(NOW).toISOString() }, [{ name: 'WRITER', class_name: 'FleetWriter' }]]);
  const modes = { FLEET_WRITE_SERVICE_MODE: 'write', OS_FLEET_APP_ID: '123' };
  t('the mode and the App id come from the settings', JSON.parse((await onCloudflare(['deploy'], { env: { ...SETTINGS, ...modes } })).seen.config).vars, { ...modes, FLEET_WRITE_SERVICE_DEPLOY: new Date(NOW).toISOString() });
  const workflow = readFileSync(new URL('../../../.github/workflows/fleet-write-service-deploy.yml', import.meta.url), 'utf8');
  const step = workflow.slice(workflow.indexOf('- name: Deploy, and check'), workflow.indexOf('cloudflare.mjs deploy'));
  t('the deploy workflow hands over every setting, the mode and the App id included', Object.keys({ ...SETTINGS, ...modes, GH_TOKEN: '' }).filter((name) => !step.includes(`          ${name}: \${{ `)), []);
  t('a mode variable nobody set arrives empty, and records', JSON.parse((await onCloudflare(['deploy'], { env: { ...SETTINGS, FLEET_WRITE_SERVICE_MODE: '', OS_FLEET_APP_ID: '123' } })).seen.config).vars.FLEET_WRITE_SERVICE_MODE, 'record');
  t('wrangler gets neither the webhook secret nor the GitHub token', Object.keys(wranglerEnv({ ...SETTINGS, GH_TOKEN: 'PLANTED-token' })), ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);
  const wrong = [await onCloudflare(['deploy'], { env: { ...SETTINGS, FLEET_WRITE_SERVICE_MODE: 'wrote' } }), await onCloudflare(['deploy'], { env: { ...SETTINGS, FLEET_WRITE_SERVICE_MODE: 'write' } }), await onCloudflare(['deploy'], { env: { ...SETTINGS, FLEET_WRITE_SERVICE_MODE: 'trial' } })];
  t('an unknown mode, and "write" or "trial" without the App id, send nothing', wrong.map(({ code, asked }) => [code, asked]), [[3, []], [3, []], [3, []]]);
  t('the mode trial is deployed as such', JSON.parse((await onCloudflare(['deploy'], { env: { ...SETTINGS, ...modes, FLEET_WRITE_SERVICE_MODE: 'trial' } })).seen.config).vars.FLEET_WRITE_SERVICE_MODE, 'trial');
  const drains = [];
  const asks = [];
  let says = SAYS.writing;
  const liveService = async (url, init) => {
    asks.push([new URL(url).host, init.headers.authorization]);
    if (!String(url).endsWith('/drain')) return Response.json({ check_runs: [{ name: STATUS_NAME, app: { slug: ANSWER_APP }, external_id: statusId(says, NOW - 60_000), details_url: 'https://live.test/version' }] });
    drains.push([String(url), JSON.parse(init.body).until > NOW, init.headers['x-hub-signature-256'] === sign(init.body, SETTINGS.OS_FLEET_WEBHOOK_SECRET)]);
    return Response.json({ idle: drains.length === 1 });
  };
  const drained = await onCloudflare(['deploy'], { env: { ...SETTINGS, GH_TOKEN: 'PLANTED-token' }, fetchImpl: liveService });
  t('the status is read from GitHub with the token, and the service never gets it', asks, [['api.github.com', 'Bearer PLANTED-token'], ['live.test', undefined]]);
  t('a live service that writes is asked, signed, to finish first, and only then replaced', [drained.code, drained.asked.slice(-3), drains], [0, ['check-runs', 'drain', 'deploy'], [['https://live.test/drain', true, true]]]);
  says = SAYS.trial;
  t('…and so is one on trial', (await onCloudflare(['deploy'], { fetchImpl: liveService })).asked.includes('drain'), true);
  t('one that is not idle, and one that cannot be reached, are said and deployed over', [(await onCloudflare(['deploy'], { fetchImpl: liveService })).said.includes('NOT idle'), await onCloudflare(['deploy'], { fetchImpl: async () => { throw new Error('unreachable'); } }).then(({ code, said }) => [code, said.includes('was not asked to finish first')])], [true, [0, true]]);
  t('the committed configuration still has every place the deploy fills in', (() => { try { configFor('{}', 'id'); return 'filled'; } catch { return 'refused'; } })(), 'refused');
  t('no address in the output is an error', (() => { try { addressOf('{"type":"deploy","targets":[]}'); return 'read'; } catch { return 'refused'; } })(), 'refused');

  const folder = mkdtempSync(join(tmpdir(), 'fleet-write-service-test-'));
  try {
    const out = join(folder, 'records.json');
    const rows = Array.from({ length: ROWS + 1 }, (_, i) => ({ ...rowOf(`r${i}`), row_number: i + 1 }));
    const read = await onCloudflare(['records', '--from', '2027-01-05', '--to', '2027-01-08T00:00:00Z', '--out', out], { rows, env: { ...SETTINGS, OS_FLEET_WEBHOOK_SECRET: '' } });
    t('records past one page are all read, without the webhook secret', [read.code, recordsOf(JSON.parse(readFileSync(out, 'utf8'))).length, read.seen.sql.length], [0, ROWS + 1, 2]);
    t('the window reaches the query as two rendered times, ten minutes wider on both sides', read.seen.sql[0].includes("BETWEEN '2027-01-04T23:50:00.000Z' AND '2027-01-08T00:10:00.000Z'"), true);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  t('text that is no time, a missing file and an unknown command are usage', [cloudflareArgs(['records', '--from', "x' OR 1", '--to', '2027-01-08', '--out', 'f']), cloudflareArgs(['records', '--from', '2027-01-05', '--to', '2027-01-08']), cloudflareArgs(['deploy', 'now']), cloudflareArgs([])], [null, null, null, null]);
  t('a time without its zone is usage, never a local time', cloudflareArgs(['records', '--from', '2027-01-05T00:00:00', '--to', '2027-01-08T00:00:00Z', '--out', 'f']), null);
}

async function selfTest() {
  const counts = new Map();
  let failed = 0;
  const run = async (name, battery) => {
    counts.set(name, 0);
    await battery((label, got, want) => {
      counts.set(name, counts.get(name) + 1);
      if (JSON.stringify(got) === JSON.stringify(want)) return;
      failed += 1;
      console.error(`✗ ${name}: ${label}\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`);
    });
  };
  const names = Object.keys(SELF_TEST_BATTERIES);
  const folder = mkdtempSync(join(tmpdir(), 'fleet-write-service-test-'));
  let paceFiles = 0;
  const batteries = [doorBattery, recordBattery, textBattery, answerBattery, storageBattery, bundleBattery, differenceBattery, coverageBattery, cloudflareBattery, ...writerBatteries(() => join(folder, `pace-${(paceFiles += 1)}.jsonl`))];
  for (const [i, battery] of batteries.entries()) await run(names[i] ?? `undeclared battery ${i}`, battery);
  rmSync(folder, { recursive: true, force: true });

  if (names.length < SELF_TEST_BATTERY_FLOOR) {
    failed += 1;
    console.error(`✗ the roster declares ${names.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  }
  for (const name of new Set([...names, ...counts.keys()])) {
    if ((counts.get(name) ?? 0) >= (SELF_TEST_BATTERIES[name] ?? Infinity)) continue;
    failed += 1;
    console.error(`✗ "${name}": ${counts.get(name) ?? 0} cases ran, ${SELF_TEST_BATTERIES[name] ?? 'none declared, so none'} pinned`);
  }
  if (failed > 0) {
    console.error(`✗ fleet-write-service self-test: ${failed} failure(s)`);
    return 1;
  }
  console.log(`✓ fleet-write-service self-test: ${[...counts.values()].reduce((sum, n) => sum + n, 0)} cases pass across ${counts.size} batteries.`);
  selfTestReachedVerdict = true;
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== '--self-test') {
    console.error('usage: self-test.mjs --self-test');
    process.exitCode = 2;
  } else {
    const code = await selfTest();
    if (code === 0 && !selfTestReachedVerdict) {
      console.error('✗ fleet-write-service self-test: it returned without reaching its verdict');
      process.exitCode = 1;
    } else process.exitCode = code;
  }
}

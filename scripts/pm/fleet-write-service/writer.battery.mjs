// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/writer.battery — the writing half of the self-test (`self-test.mjs` runs it).
 *
 * One virtual clock drives everything that is real: the seat's `sendFleetWrite`, the signed delivery, the Worker's door,
 * the writer on an in-memory SQLite, and the relay's own executor. GitHub is the one stand-in (`gitHub`).
 */

import { createHmac, generateKeyPairSync } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { exitForResult, packRequest, sendFleetWrite, unconfirmedText } from '../fleet-write/dispatch.mjs';
import { RELAY_EVENT_TYPE, RELAY_REPO } from '../fleet-write/ops.mjs';
import { ANSWER_APP, ANSWER_COMMIT, ROUTE_ENV, SAYS, SERVICE_EVENT_TYPE, STATUS_EVERY_MS, STATUS_FRESH_MS, STATUS_NAME, answerName, statusId } from '../fleet-write/service-route.mjs';
import { MINUTE_MAX } from './pace.mjs';
import { handle } from './receive.mjs';
import { DELIVERY_FRESH_MS, FleetWriter, START_BY_MS } from './writer.mjs';

const SECRET = 'a-test-secret-and-nothing-else';
const START = Date.parse('2027-01-05T05:00:00.000Z');
const PLANTED = 'PLANTED the login form skips its check';
const { privateKey: KEY } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

const answerWith = (status, json, headers = {}) => new Response(status === 204 ? null : JSON.stringify(json), { status, headers });

/** GitHub: check runs, comments and labels, kept. `on(call, body)` may answer first. */
function gitHub({ clock, deliver, on = () => undefined }) {
  const state = { calls: [], checks: [], comments: [], mints: [], permission: 'write' };
  let nextId = 100;
  state.fetch = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    const call = `${method} ${pathname.replace(`/repos/${RELAY_REPO}`, '')}`;
    const agent = init.headers?.['user-agent'] ?? null;
    state.calls.push({ call, at: clock.ms, agent });
    const first = await on(call, body, state);
    if (first) return first;
    if (call === 'POST /dispatches') {
      await deliver({ action: body.event_type, client_payload: body.client_payload });
      return answerWith(204);
    }
    if (call === 'GET /installation') return answerWith(200, { id: 7 });
    if (call.endsWith('/access_tokens')) {
      state.mints.push(body);
      return answerWith(201, { token: `ghs_${state.mints.length}`, expires_at: new Date(clock.ms + 3_600_000).toISOString() });
    }
    if (call === 'POST /check-runs') {
      const check = { id: nextId++, app: { slug: ANSWER_APP }, html_url: 'https://github.test/check', ...body };
      state.checks.unshift(check);
      return answerWith(201, check);
    }
    if (call.startsWith('PATCH /check-runs/')) return answerWith(200, Object.assign(state.checks.find(({ id }) => id === Number(call.split('/').pop())), body));
    if (call.startsWith('GET /check-runs/')) return answerWith(200, state.checks.find(({ id }) => id === Number(call.split('/').pop())));
    if (call === `GET /commits/${ANSWER_COMMIT}/check-runs`) return answerWith(200, { check_runs: state.checks.filter(({ name }) => name === searchParams.get('check_name')) });
    if (call.startsWith('GET /collaborators/')) return answerWith(200, { permission: state.permission, role_name: state.permission });
    if (method === 'POST' && call.endsWith('/comments')) {
      const comment = { id: nextId++, body: body.body, created_at: new Date(clock.ms).toISOString(), user: { login: `${ANSWER_APP}[bot]` } };
      state.comments.push(comment);
      return answerWith(201, comment);
    }
    if (call.endsWith('/comments')) return answerWith(200, state.comments);
    if (call.includes('/labels')) return answerWith(200, []);
    if (call === 'GET /actions/runs') return answerWith(200, { workflow_runs: [] });
    return answerWith(404, { message: 'Not Found' });
  };
  state.check = (id) => state.checks.find(({ name }) => name === answerName(id));
  state.count = (call) => state.calls.filter((one) => one.call === call).length;
  return state;
}

/** A whole fleet: a clock, GitHub, the service with its storage, and a seat's way to send. */
function world({ on, mode = 'write', lose = () => false } = {}) {
  const clock = { ms: START };
  const now = () => clock.ms;
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const store = new DatabaseSync(':memory:');
  let alarm = null;
  const storage = {
    sql: { exec: (query, ...values) => { const rows = store.prepare(query).all(...values).map((row) => ({ ...row })); return { toArray: () => rows }; } },
    getAlarm: async () => alarm,
    setAlarm: async (at) => { alarm = at; },
    sync: async () => { it.onDisk = it.rows().filter(({ state }) => state === 'started').map(({ request_id: id }) => id); },
  };
  const env = { OS_FLEET_WEBHOOK_SECRET: SECRET, FLEET_WRITE_SERVICE_MODE: mode, OS_FLEET_APP_ID: '123', OS_FLEET_PRIVATE_KEY: KEY };
  env.DB = { prepare: (sql) => ({ bind: (...values) => ({ run: async () => sqlite.prepare(sql).run(...values) }) }) };
  const it = { clock, env, storage, touched: 0, answers: [], onDisk: [], alarmAt: () => alarm };
  let deliveries = 0;
  const signed = (body) => ({ 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}` });
  it.deliver = async (delivery, id = `delivery-${(deliveries += 1)}`) => {
    if (lose(delivery)) return;
    const body = JSON.stringify({ repository: { full_name: RELAY_REPO }, sender: { login: 'os-elon-musk' }, ...delivery });
    const answer = await handle(new Request('https://service.test/webhook', { method: 'POST', body, headers: { 'x-github-event': 'repository_dispatch', 'x-github-delivery': id, ...signed(body) } }), env, { now });
    it.answers.push([answer.status, (await answer.text()).trim()]);
  };
  it.drain = async (until) => {
    const body = JSON.stringify({ until });
    return (await handle(new Request('https://service.test/drain', { method: 'POST', body, headers: signed(body) }), env, { now })).json();
  };
  const github = gitHub({ clock, deliver: it.deliver, on });
  it.github = github;
  it.restart = () => { it.writer = new FleetWriter({ storage }, env, { now, sleep: async (ms) => { clock.ms += ms; }, fetch: (...call) => github.fetch(...call) }); };
  it.restart();
  env.WRITER = { idFromName: (name) => name, get: () => ({ fetch: (url, init) => { it.touched += 1; return it.writer.fetch(new Request(url, init)); } }) };
  it.rows = () => store.prepare('SELECT * FROM requests ORDER BY rowid').all().map((row) => ({ ...row }));
  it.recorded = () => sqlite.prepare('SELECT request_id FROM deliveries').all().length;
  /** Let time pass, running every alarm that falls due. */
  it.pass = async (ms) => {
    const end = clock.ms + ms;
    while (alarm !== null && alarm <= end) {
      clock.ms = Math.max(clock.ms, alarm);
      alarm = null;
      await it.writer.alarm();
    }
    clock.ms = Math.max(clock.ms, end);
  };
  it.payload = (id, actions, repo = RELAY_REPO) => {
    const packed = packRequest({ repo, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ', actions, requestId: id, now });
    if (!packed.ok) throw new Error(packed.errors.join('; '));
    return packed.payload;
  };
  /** A stroke straight at the service, as its own event. */
  it.write = (id, actions = [comment(id)], extra = {}) => it.deliver({ action: SERVICE_EVENT_TYPE, client_payload: { ...it.payload(id, actions), dead_letter_ms: 120_000, ...extra } });
  it.lines = [];
  it.send = (id, actions, sendEnv = {}) => sendFleetWrite(it.payload(id, actions), {
    fetch: github.fetch, token: 'seat-token', now, sleep: it.pass, log: (line) => it.lines.push(line), env: sendEnv,
    pace: { lease: false, now, sleep: it.pass, log: () => {}, env: { OS_PM_WRITE_PACE_FILE: '/nonexistent/never-written' }, file: it.paceFile },
  });
  return it;
}

const comment = (text) => ({ op: 'comment', issue: 1, body: String(text) });
const label = { op: 'labels_add', issue: 1, labels: ['a'] };
const COMMENT = 'POST /issues/1/comments';

export const WRITER_BATTERIES = Object.freeze({
  'the route: the service only while it says it is writing, the relay for everything else': 17,
  'one stroke, from the seat to the answer': 8,
  'never twice, and never after "never started"': 23,
  'what the service refuses': 9,
  'the pace: one for the whole App': 15,
  'the status: said while it writes, and silent by itself': 6,
  'the drain, and a service that only records': 9,
});

/** `paceFile` is a fresh throttle log for the seat side, which paces its one dispatch as every seat does. */
export function writerBatteries(paceFile) {
  const open = (options) => Object.assign(world(options), { paceFile: paceFile() });
  /** A world whose service has said that it is writing. */
  const live = async (options) => {
    const it = open(options);
    await it.deliver({ action: RELAY_EVENT_TYPE, client_payload: it.payload('fw-first', [label]) });
    await it.pass(0);
    return it;
  };
  const sentType = async (it, actions, env) => {
    const types = [];
    const { fetch } = it.github;
    it.github.fetch = async (url, init) => {
      if (String(url).endsWith('/dispatches')) types.push(JSON.parse(init.body).event_type);
      return fetch(url, init);
    };
    const result = await it.send('fw-route', actions, env);
    return { types, result };
  };

  async function routeBattery(t) {
    t('a service that never spoke: the relay', (await sentType(open(), [comment('x')])).types, [RELAY_EVENT_TYPE]);
    t('a service that is writing: its own event', (await sentType(await live(), [comment('x')])).types, [SERVICE_EVENT_TYPE]);
    t('…unless the seat says relay', (await sentType(await live(), [comment('x')], { [ROUTE_ENV]: 'relay' })).types, [RELAY_EVENT_TYPE]);
    t('one op outside the list takes the whole stroke to the relay, and the status is not even read', await (async () => {
      const it = await live();
      const { types } = await sentType(it, [comment('x'), { op: 'assign', issue: 1, assignees: ['somebody'] }]);
      return [types, it.github.count(`GET /commits/${ANSWER_COMMIT}/check-runs`)];
    })(), [[RELAY_EVENT_TYPE], 0]);
    t('a stroke paced as a batch stays on the relay', (await sentType(await live(), Array.from({ length: 5 }, (_, i) => comment(i)))).types, [RELAY_EVENT_TYPE]);
    const trial = await live({ mode: 'trial' });
    const own = { [ROUTE_ENV]: 'service' };
    t('a service on trial: the relay for a seat that did not ask for it', (await sentType(trial, [comment('x')])).types, [RELAY_EVENT_TYPE]);
    const asked = await sentType(trial, [comment('x')], own);
    t('…the service for one that did, and its comment is written', [asked.types, asked.result.state, trial.github.count(COMMENT)], [[SERVICE_EVENT_TYPE], 'success', 1]);
    const both = await live({ mode: 'trial' });
    await both.deliver({ action: RELAY_EVENT_TYPE, client_payload: both.payload('fw-both', [comment('x')]) });
    await both.pass(10_000);
    const byRelayEvent = both.github.count(COMMENT);
    await both.write('fw-both', [comment('x')]);
    await both.pass(10_000);
    t("⛔ one request sent on both routes: the service leaves the relay's event alone and writes its own once", [byRelayEvent, both.github.count(COMMENT)], [0, 1]);
    t('⛔ a trial never says the word an older checkout looks for', trial.github.checks.find(({ name }) => name === STATUS_NAME).external_id.split(':')[0], 'trial');
    const versionSays = async () => (await (await handle(new Request('https://service.test/version'), trial.env, { now: () => trial.clock.ms })).json()).mode;
    const during = await versionSays();
    trial.env.FLEET_WRITE_SERVICE_MODE = 'write';
    t('/version names the mode it runs in', [during, await versionSays()], ['trial', 'write']);
    await trial.pass(STATUS_EVERY_MS + 1000);
    t('…and when the trial ends in the mode write, every seat takes the service', (await sentType(trial, [comment('x')])).types, [SERVICE_EVENT_TYPE]);
    t('⛔ asking for the service forces nothing: one that never spoke, and an op it does not take, stay on the relay', [(await sentType(open(), [comment('x')], own)).types, (await sentType(await live(), [{ op: 'assign', issue: 1, assignees: ['somebody'] }], own)).types], [[RELAY_EVENT_TYPE], [RELAY_EVENT_TYPE]]);
    const quiet = await live();
    quiet.clock.ms += STATUS_FRESH_MS + 1000;
    t('a status gone old: the relay', (await sentType(quiet, [comment('x')])).types, [RELAY_EVENT_TYPE]);
    const forged = open();
    forged.github.checks.push({ id: 1, name: STATUS_NAME, app: { slug: 'github-actions' }, status: 'completed', external_id: statusId(SAYS.writing, START) });
    t("another App's check run of that name is not the service's status", (await sentType(forged, [comment('x')])).types, [RELAY_EVENT_TYPE]);
    t('an unreadable status: the relay, before anything was sent', (await sentType(open({ on: (call) => (call.startsWith('GET /commits/') ? answerWith(502, {}) : undefined) }), [comment('x')])).types, [RELAY_EVENT_TYPE]);
    const workflows = new URL('../../../.github/workflows/', import.meta.url);
    const listening = readdirSync(workflows).map((name) => ({ name, text: readFileSync(new URL(name, workflows), 'utf8') })).filter(({ text }) => /^ {2}repository_dispatch:/m.test(text));
    t('⛔ no workflow runs for the service\'s event: each one that listens names its types, and this is none of them', listening.filter(({ text }) => !/^ {2}repository_dispatch:\n {4}types: \[[^\]]+\]$/m.test(text) || /^ {4}types: .*fleet-write-service/m.test(text)).map(({ name }) => name), []);
    t('…and there is one to read', listening.some(({ name }) => name === 'fleet-write.yml'), true);
  }

  async function strokeBattery(t) {
    const it = await live();
    const before = it.clock.ms;
    const result = await it.send('fw-one', [label, comment('hello')]);
    t('the seat reads success, and its comment back', [result.state, result.readBack.state, it.github.comments.map(({ body }) => body)], ['success', 'landed', ['hello']]);
    t('inside 15 s', it.clock.ms - before < 15_000, true);
    const check = it.github.check('fw-one');
    t('the answer is a check run on the one commit, holding the summary a relay run prints', [check.head_sha, check.status, check.conclusion, check.output.summary.startsWith('### fleet-write `fw-one`'), check.output.summary.includes('sender: `os-elon-musk` (write)')], [ANSWER_COMMIT, 'completed', 'success', true, true]);
    const order = it.github.calls.map(({ call }) => call);
    t('the check run is made before the sender is asked about, and both before the first write', [order.lastIndexOf('POST /check-runs') < order.indexOf('GET /collaborators/os-elon-musk/permission'), order.indexOf('GET /collaborators/os-elon-musk/permission') < order.indexOf('POST /issues/1/labels')], [true, true]);
    t('the tokens: one repository each, and only what these ops spend', it.github.mints, [
      { repositories: ['objectstack'], permissions: { checks: 'write' } },
      { repositories: ['objectstack'], permissions: { issues: 'write', pull_requests: 'write', metadata: 'read' } },
    ]);
    t('nothing of the payload is left in storage', it.rows().map(({ state, payload, summary }) => [state, payload, summary]), [['closed', null, null]]);
    t('every call the service makes names a user agent, without which GitHub refuses it', it.github.calls.filter(({ call, agent }) => agent === null && /access_tokens|check-runs$|PATCH|installation|collaborators/.test(call) && !call.startsWith('GET /commits')).length, 0);
    const failing = await live({ on: (call) => (call === COMMENT ? answerWith(422, { message: 'Validation Failed' }) : undefined) });
    const failed = await failing.send('fw-bad', [comment('x'), label]);
    t('a refused write is a failure that names itself, and stops the stroke', [failed.state, failing.github.check('fw-bad').conclusion, failing.github.check('fw-bad').output.summary.includes('Validation Failed'), failing.github.count('POST /issues/1/labels')], ['failure', 'failure', true, 0]);
  }

  async function onceBattery(t) {
    const twice = await live();
    await twice.write('fw-twice');
    await twice.write('fw-twice');
    await twice.pass(10_000);
    await twice.write('fw-twice');
    await twice.pass(10_000);
    t('a request delivered three times, once after it was done, is written once', [twice.github.count(COMMENT), twice.answers.slice(1)], [1, [[202, 'taken'], [202, 'taken'], [202, 'taken']]]);

    const lost = await live({ lose: ({ action }) => action === SERVICE_EVENT_TYPE });
    const missing = await lost.send('fw-lost', [comment('x')]);
    t('a delivery GitHub loses: never started, a resend is safe, and nothing was written', [missing.state, missing.neverStarted, unconfirmedText(missing).includes('NEVER STARTED'), lost.github.count(COMMENT)], ['no-run', true, true, 0]);

    let down = false;
    const outage = await live({ on: (call) => (down && call === 'POST /check-runs' ? answerWith(500, {}) : undefined) });
    down = true;
    const unanswered = await outage.send('fw-outage', [comment('x')]);
    down = false;
    await outage.pass(600_000);
    t('no check run can be made: the seat reads never started, and it stays true after GitHub is back', [unanswered.neverStarted, outage.github.count(COMMENT)], [true, 0]);

    const slow = await live({ on: (call, body) => { if (call === 'POST /check-runs' && body.external_id === 'fw-slow') slow.clock.ms += 121_000; } });
    await slow.write('fw-slow');
    await slow.pass(1000);
    t('a check run that took past the limit to make: closed as a dead letter, zero writes', [slow.github.count(COMMENT), slow.github.check('fw-slow').output.title], [0, 'dead-letter (dead-letter): zero writes, a resend is safe']);

    let lostAnswer = true;
    const adopted = await live({ on: (call, body, state) => {
      if (call !== 'POST /check-runs' || body.external_id !== 'fw-adopt' || !lostAnswer) return undefined;
      lostAnswer = false;
      state.checks.unshift({ id: 9000, app: { slug: ANSWER_APP }, ...body });
      return answerWith(502, {});
    } });
    await adopted.write('fw-adopt');
    await adopted.pass(10_000);
    t('a check run made although its answer was lost is found, not made twice', [adopted.github.checks.filter(({ name }) => name === answerName('fw-adopt')).map(({ id, conclusion }) => [id, conclusion]), adopted.github.count(COMMENT)], [[[9000, 'success']], 1]);

    const cut = await live();
    await cut.write('fw-cut', [label]);
    cut.storage.sql.exec("UPDATE requests SET state = 'started', check_id = ? WHERE request_id = 'fw-cut'", (await cut.github.fetch(`https://api.github.com/repos/${RELAY_REPO}/check-runs`, { method: 'POST', body: JSON.stringify({ name: answerName('fw-cut'), status: 'in_progress' }) }).then((answer) => answer.json())).id);
    cut.restart();
    await cut.pass(10_000);
    const interrupted = cut.github.check('fw-cut');
    t('a stroke found started after a restart is never run again', cut.github.count('POST /issues/1/labels'), 0);
    t('…and its answer says to read the target first', [interrupted.status, interrupted.conclusion, interrupted.output?.title], ['completed', 'timed_out', 'interrupted: read the target before any resend']);
    t('…with its payload gone', cut.rows()[0].payload, null);

    const early = await live();
    await early.write('fw-early');
    const made = await early.github.fetch(`https://api.github.com/repos/${RELAY_REPO}/check-runs`, { method: 'POST', body: JSON.stringify({ name: answerName('fw-early'), status: 'in_progress' }) }).then((answer) => answer.json());
    early.storage.sql.exec("UPDATE requests SET check_id = ? WHERE request_id = 'fw-early'", made.id);
    early.restart();
    await early.pass(10_000);
    t('a restart after the check run and before the first write: written once, under that same check run', [early.github.count(COMMENT), early.github.checks.filter(({ name }) => name === answerName('fw-early')).map(({ id, conclusion }) => [id === made.id, conclusion])], [1, [[true, 'success']]]);

    let refuseAnswer = true;
    const late = await live({ on: (call, body) => (refuseAnswer && call.startsWith('PATCH /check-runs/') && body.output?.title === 'written' ? answerWith(502, {}) : undefined) });
    await late.write('fw-late');
    await late.pass(20_000);
    const held = late.github.check('fw-late').status;
    refuseAnswer = false;
    await late.pass(60_000);
    t('an answer GitHub does not take is given again, the write is not', [held, late.github.check('fw-late').conclusion, late.github.count(COMMENT)], ['in_progress', 'success', 1]);
    const owed = await live({ on: (call, body) => (call.startsWith('PATCH /check-runs/') && body.output?.title === 'written' ? answerWith(401, {}) : undefined) });
    await owed.write('fw-owed');
    await owed.pass(24 * 3_600_000);
    t('an answer GitHub never takes is let go after some hours, and the service sleeps', [owed.rows()[0].state, owed.alarmAt()], ['closed', null]);
    const next = await live({ on: (call, body) => (call.startsWith('PATCH /check-runs/') && body.output?.title === 'written' ? answerWith(502, {}) : undefined) });
    await next.write('fw-a');
    await next.write('fw-b');
    await next.pass(20_000);
    t('…and holds up no other write', next.github.count(COMMENT), 2);

    let disk = null;
    const synced = await live({ on: (call) => { if (call === COMMENT) disk = [...synced.onDisk]; } });
    await synced.write('fw-synced');
    await synced.pass(1000);
    t('"started" is confirmed on disk before the first write leaves', disk, ['fw-synced']);

    const poisoned = await live();
    poisoned.writer.pace.countContent(1);
    await poisoned.write('fw-poison', [label], { dead_letter_ms: { toString: 1 }, actions: Array.from({ length: 451 }, () => comment('x')) });
    await poisoned.write('fw-torn');
    poisoned.storage.sql.exec("UPDATE requests SET payload = '{' WHERE request_id = 'fw-torn'");
    await poisoned.write('fw-good');
    await poisoned.pass(10_000);
    t('⛔ one bad request never holds up those behind it: each is closed, and the good one is written', [poisoned.rows().map(({ state, conclusion, payload }) => [state, conclusion, payload]), poisoned.github.count(COMMENT)], [[['closed', 'failure', null], ['closed', 'failure', null], ['closed', 'success', null]], 1]);

    const failing = await live();
    const { sync } = failing.storage;
    failing.storage.sync = async () => { failing.storage.sync = sync; throw new Error('the disk said no'); };
    await failing.write('fw-throws');
    await failing.write('fw-next');
    await failing.pass(10_000);
    t('⛔ whatever a stroke throws closes that stroke alone', [failing.rows().map(({ state, conclusion }) => [state, conclusion]), failing.github.count(COMMENT)], [[['closed', 'timed_out'], ['closed', 'success']], 1]);

    const silent = await live({ on: (call, body, state) => {
      if (call !== COMMENT) return undefined;
      state.comments.push({ id: 1, body: body.body });
      throw new Error('timed out');
    } });
    const maybe = await silent.send('fw-silent', [comment('landed')]);
    t('a comment that landed without an answer: UNCONFIRMED at the seat, exit 6, and never "resend is safe"', [maybe.state, exitForResult(maybe), maybe.neverStarted, unconfirmedText(maybe).includes('INTERRUPTED'), unconfirmedText(maybe).includes('read the target before any resend'), silent.github.comments.length], ['timeout', 6, false, true, true, 1]);
    const broken = await live({ on: (call) => (call === COMMENT ? answerWith(502, {}) : undefined) });
    t('…and so is one GitHub answered with a server error', exitForResult(await broken.send('fw-broken', [comment('x')])), 6);
    const stale = await live({ on: (call, body) => { if (call === 'POST /check-runs' && body.external_id === 'fw-stale') stale.clock.ms += 121_000; } });
    const dead = await stale.send('fw-stale', [comment('x')]);
    t('…while a dead letter is a failure whose words the seat reads', [exitForResult(dead), dead.detail], [5, 'conclusion failure (dead-letter (dead-letter): zero writes, a resend is safe)']);

    let hidden = 0;
    const doubled = await live({ on: (call, body, state) => {
      if (call === 'POST /check-runs' && body.external_id === 'fw-doubled' && hidden === 0) {
        hidden = doubled.clock.ms + 3000;
        state.checks.unshift({ id: 9001, app: { slug: ANSWER_APP }, ...body });
        return answerWith(502, {});
      }
      return call.startsWith('GET /commits') && doubled.clock.ms < hidden ? answerWith(200, { check_runs: [] }) : undefined;
    } });
    await doubled.write('fw-doubled');
    await doubled.pass(10_000);
    t('a check run listed late, after its answer was lost: the next try finds it and makes no second', [doubled.github.checks.filter(({ name }) => name === answerName('fw-doubled')).map(({ id, conclusion }) => [id, conclusion]), doubled.github.count(COMMENT)], [[[9001, 'success']], 1]);
    const twins = await live({ on: (call, body, state) => {
      if (call === COMMENT) state.checks.push({ id: 9002, app: { slug: ANSWER_APP }, name: answerName('fw-twins'), status: 'in_progress' });
    } });
    t('should there be two all the same, the seat reads the completed one', (await twins.send('fw-twins', [comment('x')])).state, 'success');

    const edge = await live();
    await edge.write('fw-edge', [comment('x')], { dispatched_at: new Date(edge.clock.ms - START_BY_MS - 1).toISOString() });
    await edge.write('fw-inside', [comment('y')], { dispatched_at: new Date(edge.clock.ms - START_BY_MS + 5000).toISOString() });
    await edge.pass(3000);
    t('no stroke starts in the last 20 s of its limit, so that the seat\'s reading 30 s after it is true on a clock 30 s off', [edge.github.comments.map(({ body }) => body), START_BY_MS], [['y'], 100_000]);

    const old = await live();
    await old.write('fw-old', [comment('x')], { dispatched_at: new Date(old.clock.ms - 121_000).toISOString() });
    await old.pass(1000);
    t('a stroke already too old when it arrives: answered at once, zero writes', [old.github.count(COMMENT), old.github.check('fw-old').conclusion], [0, 'failure']);
    const unstamped = await live();
    await unstamped.write('fw-unstamped', [comment('x')], { dispatched_at: undefined });
    await unstamped.pass(1000);
    t('a stroke without its time is not written, whatever the relay still admits', unstamped.github.count(COMMENT), 0);
  }

  async function refusalBattery(t) {
    const stranger = await live();
    stranger.github.permission = 'read';
    await stranger.write('fw-stranger');
    await stranger.pass(1000);
    t("a sender without write on the target: the relay's own gate, zero writes", [stranger.github.count(COMMENT), stranger.github.check('fw-stranger').output.title], [0, 'failed (exit 4): zero writes']);
    const advisory = await live();
    await advisory.write('fw-advisory', [{ op: 'advisory_report', summary: PLANTED, description: PLANTED }]);
    await advisory.pass(1000);
    t('a security report sent here by mistake is refused', [advisory.github.check('fw-advisory').conclusion, advisory.github.check('fw-advisory').output.title], ['failure', 'refused: the service does not take this stroke, zero writes']);
    await advisory.deliver({ action: SERVICE_EVENT_TYPE, client_payload: { ...advisory.payload('fw-hostile', [label]), [PLANTED]: PLANTED, repo: PLANTED } });
    await advisory.pass(1000);
    t('a payload the validator refuses is answered with a count', advisory.github.check('fw-hostile').output.title, 'refused: 2 problem(s), zero writes');
    t('⛔ neither text reaches a check run or stays in storage', [JSON.stringify(advisory.github.checks).includes('PLANTED'), JSON.stringify(advisory.rows()).includes('PLANTED')], [false, false]);
    await advisory.deliver({ action: SERVICE_EVENT_TYPE, client_payload: { ...advisory.payload('fw-x', [label]), request_id: 'not a shape' } });
    t('a request without a readable id has no name to answer under and is not kept', [advisory.answers.at(-1), advisory.rows().length], [[202, 'refused'], 2]);
    const patient = await live();
    await patient.write('fw-patient', [label], { dead_letter_ms: 360_000 });
    await patient.pass(1000);
    t("a stroke that declares another age limit than the service's is refused", [patient.github.count('POST /issues/1/labels'), patient.github.check('fw-patient').output.title], [0, 'refused: the stroke must declare the service\'s age limit, 120000 ms, zero writes']);
    const outside = await live({ on: (call, body) => (call.endsWith('/access_tokens') && body.permissions.issues ? answerWith(422, { message: 'no such repository' }) : undefined) });
    await outside.write('fw-outside');
    await outside.pass(60_000);
    t('a target GitHub gives no token for: said at once, not asked again', [outside.github.check('fw-outside').output.title, outside.github.calls.filter(({ call }) => call.endsWith('/access_tokens')).length], ['GitHub gives the service no token for the target (HTTP 422): zero writes', 2]);
    const seen = [];
    const spied = await live();
    const { fetch } = spied.writer;
    spied.writer.fetch = async (request) => { seen.push(await request.clone().text()); return fetch.call(spied.writer, request); };
    await spied.deliver({ action: RELAY_EVENT_TYPE, client_payload: spied.payload('fw-relayed', [{ op: 'advisory_report', summary: PLANTED, description: PLANTED }]) });
    t("⛔ the writer is told how much a relay request creates, never what it says", seen.map((text) => JSON.parse(text)), [{ content: 1, origin: 'https://service.test' }]);
    t('…and never executes one', [spied.rows().length, spied.github.count('POST /security-advisories/reports')], [0, 0]);
  }

  async function paceBattery(t) {
    const it = await live();
    for (let i = 0; i < 5; i += 1) await it.write(`fw-${i}`, [label]);
    await it.pass(30_000);
    const at = it.github.calls.filter(({ call }) => call === 'POST /issues/1/labels').map((one) => one.at);
    t('five strokes in the order they came, a second apart at least', [at.length, at.slice(1).every((ms, i) => ms - at[i] >= 1000)], [5, true]);

    const busy = await live();
    for (let i = 0; i < MINUTE_MAX; i += 1) busy.writer.pace.countContent(1);
    await busy.write('fw-comment');
    await busy.write('fw-label', [label]);
    await busy.pass(30_000);
    t('a full minute holds the comment back and lets the label through', [busy.github.count(COMMENT), busy.github.count('POST /issues/1/labels')], [0, 1]);
    await busy.pass(35_000);
    t('…until the minute has passed', busy.github.count(COMMENT), 1);

    const hour = await live();
    const statusRun = () => hour.github.checks.find(({ name }) => name === STATUS_NAME);
    for (let i = 0; i < 1000; i += 1) await hour.deliver({ action: RELAY_EVENT_TYPE, client_payload: hour.payload(`fw-r${i}`, [comment('x')]) });
    await hour.pass(3 * 60_000);
    t('a thousand relay comments in the hour: the service still says that it writes, and names the count', [statusRun().external_id.split(':')[0], statusRun().output.summary.includes('in the last hour: 1000.')], ['writing', true]);
    t('…a seat takes it, and its comment is written', [(await sentType(hour, [comment('x')])).types, hour.github.count(COMMENT)], [[SERVICE_EVENT_TYPE], 1]);
    await hour.pass(60 * 60_000);
    t('…and an hour later they are no longer counted', hour.writer.pace.contentInHour(), 0);
    const told = await live({ on: (call) => (call === COMMENT ? answerWith(429, {}, { 'retry-after': '600' }) : undefined) });
    const says = () => told.github.checks.find(({ name }) => name === STATUS_NAME).external_id.split(':')[0];
    await told.write('fw-told');
    await told.pass(3 * 60_000);
    const saidThen = says();
    await told.pass(8 * 60_000);
    await told.deliver({ action: RELAY_EVENT_TYPE, client_payload: told.payload('fw-r', [label]) });
    await told.pass(1000);
    t('a long back-off: the service says that it is not writing, and with the next request after it that it writes', [saidThen, says()], ['idle', 'writing']);
    const flooded = await live();
    await flooded.deliver({ action: RELAY_EVENT_TYPE, client_payload: { ...flooded.payload('fw-flood', [label]), actions: Array.from({ length: 3000 }, () => ({ op: 'comment' })) } });
    await flooded.write('fw-after-flood');
    await flooded.pass(5000);
    t('a relay request the relay will refuse creates nothing, so it is not counted', flooded.github.count(COMMENT), 1);

    let refusing = true;
    const limited = await live({ on: (call) => (refusing && call === COMMENT ? answerWith(403, { message: 'You have exceeded a secondary rate limit' }, { 'retry-after': '90' }) : undefined) });
    await limited.write('fw-limited');
    await limited.pass(1000);
    refusing = false;
    await limited.write('fw-after', [label]);
    await limited.pass(60_000);
    const during = limited.github.count('POST /issues/1/labels');
    await limited.pass(35_000);
    t('a back-off answer stops every write for as long as it asks', [limited.github.check('fw-limited').conclusion, during, limited.github.count('POST /issues/1/labels')], ['failure', 0, 1]);
    t('…and a write that goes well clears it', limited.writer.meta.get('stop_ms'), null);

    const again = await live({ on: (call) => (call === COMMENT ? answerWith(429, {}) : undefined) });
    const stops = [];
    for (const id of ['a', 'b', 'c']) {
      await again.write(`fw-${id}`);
      await again.pass(100);
      stops.push(again.writer.pace.stoppedUntil() - again.clock.ms > 0 ? Math.round((again.writer.pace.stoppedUntil() - again.clock.ms) / 60_000) : 0);
      await again.pass(stops.at(-1) * 60_000 + 1000);
    }
    t('the same answer again doubles the stop', stops, [1, 2, 4]);
    const held = await live({ on: (call, body) => (call === 'POST /check-runs' && body.external_id === 'fw-held' ? answerWith(403, { message: 'You have exceeded a secondary rate limit' }) : undefined) });
    const posts = held.github.count('POST /check-runs');
    await held.write('fw-held');
    await held.pass(59_000);
    t('a back-off answer to the service\'s own call holds its retries too', held.github.count('POST /check-runs') - posts, 1);
    let answers = 0;
    const answering = await live({ on: (call, body) => {
      if (!call.startsWith('PATCH /check-runs/') || body.output?.title !== 'written') return undefined;
      answers += 1;
      return answerWith(429, {});
    } });
    await answering.write('fw-answer');
    await answering.pass(59_000);
    t('…and those of an answer', answers, 1);
    const crowd = await live({ on: (call, body) => (body?.external_id === 'fw-crowd-0' ? answerWith(429, {}, { 'retry-after': '300' }) : undefined) });
    const made = crowd.github.count('POST /check-runs');
    for (let i = 0; i < 5; i += 1) await crowd.write(`fw-crowd-${i}`);
    await crowd.pass(290_000);
    t('strokes that grow too old during a back-off make no call each', crowd.github.count('POST /check-runs') - made, 1);
    const mixed = await live();
    await mixed.write('fw-mixed', [label, comment('x')]);
    await mixed.pass(5000);
    t('a stroke counts what it creates, once', mixed.storage.sql.exec('SELECT SUM(count) AS n FROM content').toArray()[0].n, 1);
  }

  async function statusBattery(t) {
    const it = await live();
    const status = () => it.github.checks.find(({ name }) => name === STATUS_NAME);
    t('said with the first delivery, completed and neutral, with the address the deploy asks', [status().external_id, status().status, status().conclusion, status().details_url], [`writing:${new Date(START).toISOString()}`, 'completed', 'neutral', 'https://service.test/version']);
    await it.pass(STATUS_EVERY_MS * 3 + 1000);
    t('refreshed in place while deliveries are recent', [status().external_id, it.github.checks.filter(({ name }) => name === STATUS_NAME).length], [`writing:${new Date(START + STATUS_EVERY_MS * 3).toISOString()}`, 1]);
    await it.pass(DELIVERY_FRESH_MS);
    const silent = status().external_id;
    const calls = it.github.calls.length;
    await it.pass(3_600_000);
    t('no delivery for 15 minutes: it says once that it is idle, then nothing', [silent.startsWith('idle:'), status().external_id === silent, it.github.calls.length - calls], [true, true, 0]);
    await it.deliver({ action: RELAY_EVENT_TYPE, client_payload: it.payload('fw-back', [label]) });
    await it.pass(0);
    t('the next delivery, the relay\'s included, brings it back', status().external_id.startsWith('writing:'), true);
    const revoked = await live();
    let ran = 0;
    revoked.github.fetch = async () => { ran += 1; return answerWith(401, {}); };
    revoked.restart();
    await revoked.pass(24 * 3_600_000);
    t('its key deleted: it cannot say so, stops within the hour and calls no more', [revoked.alarmAt(), ran < 40], [null, true]);
    it.github.checks.length = 0;
    const { fetch } = it.github;
    it.writer = new FleetWriter({ storage: it.storage }, it.env, { now: () => it.clock.ms, sleep: it.pass, fetch: (url, init) => (init.method === 'PATCH' ? Promise.resolve(answerWith(404, {})) : fetch(url, init)) });
    await it.pass(STATUS_EVERY_MS);
    t('a status check run GitHub has deleted is made again', it.github.checks.filter(({ name }) => name === STATUS_NAME).length, 1);
  }

  async function drainBattery(t) {
    const it = await live();
    t('asked to wait with nothing in hand: idle at once', await it.drain(it.clock.ms + 60_000), { idle: true });
    await it.write('fw-waits');
    await it.pass(30_000);
    const during = it.github.count(COMMENT);
    await it.pass(40_000);
    t('no stroke starts during the drain, and it runs after', [during, it.github.count(COMMENT)], [0, 1]);
    await it.drain(it.clock.ms + 24 * 3_600_000);
    await it.write('fw-capped');
    await it.pass(121_000);
    t('a drain ends by itself after two minutes, whatever was asked', it.writer.drainedUntil() <= it.clock.ms, true);
    const deployed = await live();
    deployed.env.FLEET_WRITE_SERVICE_DEPLOY = '2027-01-05T00:00:00.000Z';
    await deployed.drain(deployed.clock.ms + 120_000);
    await deployed.write('fw-over-a-deploy');
    await deployed.pass(5_000);
    const before = deployed.github.count(COMMENT);
    deployed.restart();
    await deployed.pass(5_000);
    const restarted = deployed.github.count(COMMENT);
    deployed.env.FLEET_WRITE_SERVICE_DEPLOY = '2027-01-05T00:01:00.000Z';
    deployed.restart();
    await deployed.pass(2_000);
    t('⛔ the next deploy ends the pause at once, though its source is the same; a restart alone does not', [before, restarted, deployed.github.count(COMMENT)], [0, 0, 1]);
    const replay = await live();
    await replay.drain(replay.clock.ms + 60_000);
    await replay.drain(replay.clock.ms - 60_000);
    t('an old signed drain sent again ends no drain', replay.writer.drainedUntil(), replay.clock.ms + 60_000);
    const unsigned = await handle(new Request('https://service.test/drain', { method: 'POST', body: '{"until":1}', headers: { 'x-hub-signature-256': 'sha256=00' } }), it.env);
    t('an unsigned drain is refused', unsigned.status, 401);

    const back = await live();
    await back.write('fw-held');
    back.env.FLEET_WRITE_SERVICE_MODE = 'record';
    back.restart();
    await back.pass(1000);
    t('switched back to "record": what it holds is closed with zero writes, it says that it is not writing, and it sleeps', [back.github.count(COMMENT), back.github.check('fw-held').output.title, back.github.checks.find(({ name }) => name === STATUS_NAME).external_id.startsWith('idle:'), back.alarmAt()], [0, 'the service no longer writes: zero writes, a resend is safe', true, null]);

    const recording = open({ mode: 'record' });
    await recording.write('fw-off');
    await recording.deliver({ action: RELAY_EVENT_TYPE, client_payload: recording.payload('fw-relay', [comment('x')]) });
    await recording.pass(60_000);
    t('in the mode "record" nothing reaches the writer or GitHub, and the relay\'s request is recorded as before', [recording.answers, recording.touched, recording.github.calls.length, recording.recorded()], [[[202, 'not writing'], [202, 'recorded']], 0, 0, 1]);
    const keyless = open();
    delete keyless.env.OS_FLEET_PRIVATE_KEY;
    await keyless.write('fw-keyless');
    t('the mode "write" without the App key is the mode "record"', [keyless.answers, keyless.touched], [[[202, 'not writing']], 0]);
  }

  return [routeBattery, strokeBattery, onceBattery, refusalBattery, paceBattery, statusBattery, drainBattery];
}

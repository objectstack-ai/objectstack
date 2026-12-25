// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/writer — the one queue every write of the service goes through, a Durable Object.
 *
 * One object for the whole fleet (`WRITER_NAME`), so one place decides order, pace and "was this request done before".
 * It runs only with an App key and a mode that writes (`writes`); without them the service records, as in step 1, and what
 * this object still holds is closed with zero writes (`standDown`).
 *
 * ## The life of a request
 *
 *   pending    stored once per request id, before GitHub's delivery is answered, and only after the validator took it: a
 *              refused payload is not stored and goes to `finished` at once
 *   started    its check run exists and it was still inside its age limit after that; it may write from here on
 *   finished   the outcome is known and not yet on the check run
 *   closed     answered, or let go because GitHub never took the answer. The payload was deleted when it left `started`
 *
 * ## Never twice, and never after "never started"
 *
 *   - A second delivery of a request id is ignored, for `KEEP_MS`. GitHub lets a person redeliver for 3 days, and the
 *     age limit refuses that anyway.
 *   - The age is judged before the check run is made and again after: a seat that reads no check run at the
 *     never-started point is told the truth, and one that reads it knows the stroke may have written.
 *   - `started` is stored, and confirmed on disk (`storage.sync`), before the first write. Whatever is found `started`
 *     when work begins was cut off by a restart: ⛔ it is closed as interrupted and never run again.
 *   - A write GitHub did not answer, or answered 5xx, may have landed: the stroke is closed as interrupted, not failed.
 *   - The runtime runs one alarm of an object at a time and repeats one that failed, so work happens in `alarm` alone.
 *     Whatever one request throws closes that request: ⛔ none can end the alarm for those behind it.
 *
 * ⛔ Nothing is logged, and a check run never quotes a payload the validator refused.
 */

import { judgeRelayAge, neverStartedAfterMs } from '../fleet-write/dead-letter.mjs';
import { CONTENT_CREATING_OPS, relayAnnotationMessage, strokePacing } from '../fleet-write/dispatch.mjs';
import { executeFleetWrite } from '../fleet-write/execute.mjs';
import { ALL_SERVICE_OPS, PRIVATE_STAYS, ROUTE_ENV, SERVICE_LIMIT_MS, SERVICE_OPS, STATUS_EVERY_MS, STATUS_FRESH_MS, STATUS_NAME, SAYS, answerName, needsPublic, serviceTakes, statusId, takesText } from '../fleet-write/service-route.mjs';
import { validatePayload } from '../fleet-write/validate.mjs';
import { createGitHub, githubFetch } from './github.mjs';
import { createPace } from './pace.mjs';
import { STAMP } from './stamp.mjs';

export const WRITER_NAME = 'fleet';
export const MODE_WRITE = 'write';
/** Writes like `write`, for the seats that ask for the service alone (`service-route.mjs`). */
export const MODE_TRIAL = 'trial';
/** Writes like `write`, and takes `ALL_SERVICE_OPS`. */
export const MODE_WRITE_ALL = 'write-all';
export const WRITING_MODES = Object.freeze([MODE_TRIAL, MODE_WRITE, MODE_WRITE_ALL]);
/** The service says it is writing only while deliveries arrive: with the App's webhook off it falls silent by itself. */
export const DELIVERY_FRESH_MS = 15 * 60_000;
export const KEEP_MS = 7 * 24 * 60 * 60_000;
/**
 * No stroke starts later than this after its dispatch. The seat reads "never started" at 150 s on its own clock, so a
 * check run made this early is listed by then even when the two clocks are 30 s apart.
 */
export const START_BY_MS = SERVICE_LIMIT_MS - 20_000;
/** A drain holds this long, and waits half of it for the stroke in hand: the rest is the deploy's upload. */
export const DRAIN_MAX_MS = 2 * 60_000;
const DRAIN_WAIT_MS = DRAIN_MAX_MS / 2;
/** Under the runtime's 15 minutes for one alarm; the rest is taken up by the next one. */
const WORK_MS = 10 * 60_000;
const RETRY_MS = 5_000;
/** An answer GitHub has not taken for this long is let go: the seat stopped reading hours ago. */
const OWED_MAX_MS = 6 * 60 * 60_000;
const SUMMARY_MAX = 60_000;

const TABLES = [
  `CREATE TABLE IF NOT EXISTS requests (
    request_id TEXT PRIMARY KEY, state TEXT NOT NULL, sender TEXT, payload TEXT, content INTEGER NOT NULL, received_at INTEGER NOT NULL,
    due_at INTEGER NOT NULL, tried INTEGER NOT NULL DEFAULT 0, check_id INTEGER, conclusion TEXT, title TEXT, summary TEXT)`,
  'CREATE INDEX IF NOT EXISTS requests_state ON requests (state, received_at)',
  'CREATE TABLE IF NOT EXISTS content (at INTEGER NOT NULL, count INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT)',
];

export const writes = (env) => WRITING_MODES.includes(env.FLEET_WRITE_SERVICE_MODE) && Boolean(env.OS_FLEET_PRIVATE_KEY && env.OS_FLEET_APP_ID && env.WRITER);

const opsOf = (env) => (env.FLEET_WRITE_SERVICE_MODE === MODE_WRITE_ALL ? ALL_SERVICE_OPS : SERVICE_OPS);

/** How many of a payload's actions create content, in GitHub's sense of its hourly limit. */
export const contentOf = (payload) => (Array.isArray(payload?.actions) ? payload.actions.filter((action) => CONTENT_CREATING_OPS.includes(action?.op)).length : 0);
const outcome = (conclusion, title, summary = title) => ({ conclusion, title, summary });
const interrupted = (why) => outcome('timed_out', 'interrupted: read the target before any resend', `${why}, so some of its writes may have landed. It is not run again. Read the target first.`);

/** What the seat reads of a run: the number of each card it made, as the relay annotates it (`serviceAnnotations`), and the relay's summary. */
const summaryOf = ({ annotations = [], summary }) => (annotations.length > 0 ? `${annotations.map(relayAnnotationMessage).join('\n')}\n\n${summary}` : summary);

/** Why a service that takes `ops` will not write this payload, or `null`. ⛔ Never quotes it. */
function refusalOf(payload, ops, nowMs) {
  try {
    const judged = validatePayload(payload, { nowMs });
    if (!judged.ok) return `${judged.errors.length} problem(s)`;
    if (payload.dead_letter_ms !== SERVICE_LIMIT_MS) return `the stroke must declare the service's age limit, ${SERVICE_LIMIT_MS} ms`;
    return serviceTakes(payload, strokePacing(payload), ops) ? null : 'the service does not take this stroke';
  } catch {
    return 'the payload could not be judged';
  }
}

export class FleetWriter {
  constructor(ctx, env, { now = Date.now, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), fetch: fetchImpl } = {}) {
    this.storage = ctx.storage;
    this.sql = (query, ...values) => ctx.storage.sql.exec(query, ...values).toArray();
    for (const table of TABLES) this.sql(table);
    this.meta = {
      get: (name) => this.sql('SELECT value FROM meta WHERE name = ?', name)[0]?.value ?? null,
      set: (name, value) => void this.sql('INSERT INTO meta (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value', name, value === null ? null : String(value)),
    };
    Object.assign(this, { env, now, sleep });
    this.fetchImpl = githubFetch(fetchImpl);
    this.pace = createPace({ sql: this.sql, meta: this.meta, now, sleep });
    this.github = createGitHub({ appId: env.OS_FLEET_APP_ID, privateKey: env.OS_FLEET_PRIVATE_KEY, fetch: fetchImpl, now, noteAnswer: this.pace.noteAnswer });
    this.inHand = false;
  }

  /** The Worker's door to this object; nothing outside the Worker can reach it. */
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const body = await request.json();
    if (pathname === '/drain') return Response.json({ idle: await this.drain(body) });
    this.meta.set('delivery_at', this.now());
    if (body.origin) this.meta.set('origin', body.origin);
    // A relay request is executed by the relay: here it is a count to pace around, and a sign that deliveries arrive.
    if (pathname === '/relay') this.pace.countContent(body.content);
    else await this.accept(body);
    await this.wake(this.now());
    return Response.json({});
  }

  /** ⛔ Judged before it is stored: of a stroke the service does not take, no text is kept. */
  async accept({ requestId, sender, payload }) {
    const at = this.now();
    let refusal = refusalOf(payload, opsOf(this.env), at);
    if (!refusal && needsPublic(payload) && !(await this.github.isPublic(payload.repo))) refusal = `${PRIVATE_STAYS} (send it again with ${ROUTE_ENV}=relay)`;
    const stored = this.sql(
      "INSERT INTO requests (request_id, state, sender, payload, content, received_at, due_at) VALUES (?, 'pending', ?, ?, ?, ?, ?) ON CONFLICT (request_id) DO NOTHING RETURNING request_id",
      requestId, sender, refusal ? null : JSON.stringify(payload), refusal ? 0 : contentOf(payload), at, at,
    );
    if (refusal && stored.length > 0) this.finish(requestId, outcome('failure', `refused: ${refusal}, zero writes`));
  }

  /** Stop taking strokes until `until`, and answer whether the one in hand is done. The version the deploy uploads ignores it. */
  async drain({ until }) {
    const at = this.now();
    // The later of the two: an old signed body sent again ends no drain.
    this.meta.set('drain', JSON.stringify({ until: Math.max(this.drainedUntil(), Math.min(until, at + DRAIN_MAX_MS)), deploy: this.env.FLEET_WRITE_SERVICE_DEPLOY }));
    while (this.inHand && this.now() < at + DRAIN_WAIT_MS) await this.sleep(500);
    return !this.inHand;
  }

  /** By deploy, not by source: many deploys upload the source that is already live. */
  drainedUntil() {
    const { until = 0, deploy } = JSON.parse(this.meta.get('drain') ?? '{}');
    return deploy === this.env.FLEET_WRITE_SERVICE_DEPLOY ? until : 0;
  }

  async wake(at) {
    const set = await this.storage.getAlarm();
    if (set === null || set > at) await this.storage.setAlarm(at);
  }

  async alarm() {
    for (const { request_id: id } of this.sql("SELECT request_id FROM requests WHERE state = 'started'")) this.finish(id, interrupted('The service was restarted while this stroke ran'));
    if (!writes(this.env)) return this.standDown();
    const endAt = this.now() + WORK_MS;
    let next = this.now();
    while (next <= this.now() && next < endAt) {
      await this.sayStatus();
      await this.answerFinished();
      next = await this.workOnce();
    }
    this.sql('DELETE FROM requests WHERE state = ? AND received_at < ?', 'closed', this.now() - KEEP_MS);
    this.pace.prune();
    if (next < Infinity) await this.wake(Math.max(next, this.now()));
    return undefined;
  }

  /** The mode is `record` again or the key is gone: close what is held, say so as far as GitHub still can be told, and sleep. */
  async standDown() {
    for (const { request_id: id } of this.sql("SELECT request_id FROM requests WHERE state = 'pending'")) this.finish(id, outcome('failure', 'the service no longer writes: zero writes, a resend is safe'));
    await this.sayStatus();
    await this.answerFinished();
  }

  /** Do the oldest stroke that may run now. Returns when to look again: now after a stroke, `Infinity` with nothing to do. */
  async workOnce() {
    const at = this.now();
    const statusAt = this.meta.get('status') === MODE_WRITE ? Number(this.meta.get('status_due')) : Infinity;
    const [{ due }] = this.sql("SELECT MIN(due_at) AS due FROM requests WHERE state = 'finished'");
    const idleUntil = Math.min(statusAt, due ?? Infinity);
    const pending = this.sql("SELECT * FROM requests WHERE state = 'pending' ORDER BY received_at, rowid");
    if (pending.length === 0) return idleUntil;

    const heldUntil = Math.max(this.drainedUntil(), this.pace.stoppedUntil());
    const dueAt = (row) => Math.max(row.due_at, heldUntil, row.content > 0 ? this.pace.contentAt(row.content) : 0);
    // One too old to write is answered at once, whatever holds the others back.
    const row = pending.find((one) => dueAt(one) <= at || this.tooLate(one));
    if (!row) return Math.min(idleUntil, at + 1_000);
    this.inHand = true;
    try {
      await this.handle(row);
    } catch {
      const [{ state }] = this.sql('SELECT state FROM requests WHERE request_id = ?', row.request_id);
      this.finish(row.request_id, state === 'started' ? interrupted('The service failed while this stroke ran') : outcome('failure', 'the service failed on this stroke: zero writes'));
    } finally {
      this.inHand = false;
    }
    return at;
  }

  /** The outcome of a stroke too old to start, or `null`. One whose age cannot be read is too old. */
  tooLate({ payload }) {
    let verdict = 'dead-letter';
    try {
      const { dispatched_at: dispatchedAt, dead_letter_ms: deadLetterMs } = JSON.parse(payload);
      const age = judgeRelayAge({ dispatchedAt, deadLetterMs, nowMs: this.now() });
      if (age.verdict !== 'fresh' || age.ageMs <= START_BY_MS) verdict = age.verdict;
    } catch {
      // Not readable: it stays a dead letter.
    }
    return verdict === 'fresh' ? null : outcome('failure', `dead-letter (${verdict}): zero writes, a resend is safe`);
  }

  /** Not before a back-off is over: the answer that asked for it is often the reason for the retry. */
  retryAt(delayMs = RETRY_MS) {
    return Math.max(this.now() + delayMs, this.pace.stoppedUntil());
  }

  async handle(row) {
    const { request_id: id } = row;
    const late = this.tooLate(row);
    if (late) return this.finish(id, late);
    const payload = JSON.parse(row.payload);

    let token;
    try {
      token = await this.github.writeToken(payload);
    } catch (error) {
      if (error.final) return this.finish(id, outcome('failure', `GitHub gives the service no token for the target (HTTP ${error.status}): zero writes`));
      return void this.sql('UPDATE requests SET due_at = ? WHERE request_id = ?', this.retryAt(), id);
    }
    try {
      return await this.strokeWith(token, payload, row);
    } finally {
      await this.github.release(token);
    }
  }

  async strokeWith(token, payload, row) {
    const { request_id: id, sender } = row;
    let checkId;
    try {
      // One made just before a restart is used, not joined by a second.
      checkId = row.check_id ?? (await this.makeCheck(row, { status: 'in_progress', started_at: new Date(this.now()).toISOString() }));
    } catch {
      // Nothing was written and the seat has no check run to read: try again while the stroke is young enough.
      return void this.sql('UPDATE requests SET due_at = ? WHERE request_id = ?', this.retryAt(), id);
    }
    this.sql('UPDATE requests SET check_id = ? WHERE request_id = ?', checkId, id);
    const lateNow = this.tooLate(row);
    if (lateNow) return this.finish(id, lateNow);

    this.sql("UPDATE requests SET state = 'started' WHERE request_id = ?", id);
    await this.storage.sync();
    this.pace.countContent(row.content);
    const run = await executeFleetWrite({ payload, sender, token }, { fetch: this.fetchImpl, pace: { pacer: this.pace.pacer }, sleep: this.sleep, now: this.now, log: () => {} });
    if (run.exit === 0) return this.finish(id, outcome('success', 'written', summaryOf(run)));
    if (run.rows.some(({ status }) => status === 0 || status >= 500)) {
      const cut = interrupted('GitHub gave no answer, or a server error, to a write of this stroke');
      return this.finish(id, { ...cut, summary: `${cut.summary}\n\n${summaryOf(run)}` });
    }
    return this.finish(id, outcome('failure', `failed (exit ${run.exit}): ${run.rows.length === 0 ? 'zero writes' : 'the summary names what landed'}`, summaryOf(run)));
  }

  /** `tried` is stored first: whoever tries again, after a restart too, looks before making a second one. */
  makeCheck({ request_id: id, tried }, fields) {
    this.sql('UPDATE requests SET tried = 1 WHERE request_id = ?', id);
    return this.github.createCheck(answerName(id), { external_id: id, ...fields }, { again: tried === 1 });
  }

  finish(id, { conclusion, title, summary }) {
    this.sql("UPDATE requests SET state = 'finished', payload = NULL, due_at = ?, conclusion = ?, title = ?, summary = ? WHERE request_id = ?", this.now(), conclusion, title, summary.slice(0, SUMMARY_MAX), id);
  }

  /** Put known outcomes on their check runs. One GitHub does not take now is tried again, and never holds up a write. */
  async answerFinished() {
    for (const row of this.sql("SELECT * FROM requests WHERE state = 'finished' AND due_at <= ? ORDER BY due_at LIMIT 20", this.now())) {
      const answer = { status: 'completed', conclusion: row.conclusion, completed_at: new Date(this.now()).toISOString(), output: { title: row.title, summary: row.summary } };
      // A seat that has given up reads nothing any more.
      const givenUp = this.now() - row.received_at > (row.check_id === null ? neverStartedAfterMs(SERVICE_LIMIT_MS) : OWED_MAX_MS);
      // No new check run while a back-off is in force; one that exists is still completed once.
      if (!givenUp && row.check_id === null && this.pace.stoppedUntil() > this.now()) {
        this.sql('UPDATE requests SET due_at = ? WHERE request_id = ?', this.pace.stoppedUntil(), row.request_id);
        continue;
      }
      try {
        if (!givenUp && row.check_id !== null) await this.github.updateCheck(row.check_id, answer);
        else if (!givenUp) await this.makeCheck(row, answer);
        this.sql("UPDATE requests SET state = 'closed', summary = NULL WHERE request_id = ?", row.request_id);
      } catch {
        this.sql('UPDATE requests SET due_at = ? WHERE request_id = ?', this.retryAt(RETRY_MS + Math.min(this.now() - row.received_at, 10 * 60_000)), row.request_id);
      }
    }
  }

  /** Whether a stroke sent now would be written: the mode, deliveries that arrive, and no back-off longer than a minute. A full minute of comments does not count: it frees within one. */
  canWrite() {
    const at = this.now();
    if (!writes(this.env) || at - Number(this.meta.get('delivery_at') ?? 0) > DELIVERY_FRESH_MS) return false;
    return this.pace.stoppedUntil() - at <= 60_000;
  }

  /** Refresh the status check run seats read, and say once that writing has ended. */
  async sayStatus() {
    const at = this.now();
    const said = this.meta.get('status') === MODE_WRITE;
    const writing = this.canWrite();
    // The first look after a deploy says at once what the new version does: its mode may have changed.
    const waits = at < Number(this.meta.get('status_due')) && this.meta.get('status_deploy') === String(this.env.FLEET_WRITE_SERVICE_DEPLOY);
    if (waits && Number(this.meta.get('status_failed')) > 0) return;
    if (writing ? said && waits : !said) return;
    // No seat believes a status this old any more, so there is nothing left to take back.
    if (!writing && at - Number(this.meta.get('status_at')) > STATUS_FRESH_MS) return void this.meta.set('status', 'idle');
    this.meta.set('status_deploy', this.env.FLEET_WRITE_SERVICE_DEPLOY);
    const fields = {
      status: 'completed',
      conclusion: 'neutral',
      external_id: statusId(!writing ? SAYS.idle : this.env.FLEET_WRITE_SERVICE_MODE === MODE_TRIAL ? SAYS.trial : SAYS.writing, at),
      details_url: `${this.meta.get('origin')}/version`,
      output: { title: !writing ? 'not writing' : this.env.FLEET_WRITE_SERVICE_MODE === MODE_TRIAL ? 'writing, on trial' : 'writing', summary: `Build ${STAMP.commit}. Refreshed every ${STATUS_EVERY_MS / 60_000} minutes while the service writes. The App's content-creating requests seen in the last hour: ${this.pace.contentInHour()}.`, text: takesText(opsOf(this.env)) },
    };
    try {
      let id = Number(this.meta.get('status_check')) || null;
      if (id) await this.github.updateCheck(id, fields).catch((error) => { if (error.status !== 404) throw error; id = null; });
      if (!id) this.meta.set('status_check', await this.github.createCheck(STATUS_NAME, fields));
      this.meta.set('status', writing ? MODE_WRITE : 'idle');
      this.meta.set('status_at', at);
      this.meta.set('status_due', at + STATUS_EVERY_MS);
      this.meta.set('status_failed', 0);
    } catch {
      // Unsaid: seats read an old status and take the relay. Tried again, each time later.
      const failed = Number(this.meta.get('status_failed') ?? 0) + 1;
      this.meta.set('status_failed', failed);
      this.meta.set('status_due', this.retryAt(Math.min(RETRY_MS * 2 ** failed, STATUS_EVERY_MS)));
    }
  }
}

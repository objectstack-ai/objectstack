// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/writer — the one queue every write of the service goes through, a Durable Object.
 *
 * One object for the whole fleet (`WRITER_NAME`), so one place decides order, pace and "was this request done before".
 * It runs only with an App key and the mode `write` (`writes`); without them the service records, as in step 1.
 *
 * ## The life of a request
 *
 *   pending    stored once per request id, before GitHub's delivery is answered
 *   started    its check run exists and it was still inside its age limit after that; it may write from here on
 *   finished   the outcome is known and not yet on the check run
 *   closed     answered. The payload was deleted when it left `started`
 *
 * ## Never twice, and never after "never started"
 *
 *   - A second delivery of a request id is ignored, for `KEEP_MS`. GitHub lets a person redeliver for 3 days, and the
 *     age limit refuses that anyway.
 *   - The age is judged before the check run is made and again after: a seat that reads no check run at the
 *     never-started point is told the truth, and one that reads it knows the stroke may have written.
 *   - `started` is stored before the first write, and storage confirms it before the request leaves (the runtime's
 *     output gate). Whatever is found `started` when work begins was cut off by a restart: ⛔ it is closed as
 *     interrupted and never run again.
 *   - The runtime runs one alarm of an object at a time and repeats one that failed, so work happens in `alarm` alone.
 *
 * ⛔ Nothing is logged, and a check run never quotes a payload the validator refused.
 */

import { judgeRelayAge, neverStartedAfterMs, relayLimitMs } from '../fleet-write/dead-letter.mjs';
import { CONTENT_CREATING_OPS, strokePacing } from '../fleet-write/dispatch.mjs';
import { executeFleetWrite } from '../fleet-write/execute.mjs';
import { STATUS_EVERY_MS, STATUS_NAME, answerName, serviceTakes, statusId } from '../fleet-write/service-route.mjs';
import { validatePayload } from '../fleet-write/validate.mjs';
import { createGitHub, githubFetch } from './github.mjs';
import { createPace } from './pace.mjs';
import { STAMP } from './stamp.mjs';

export const WRITER_NAME = 'fleet';
export const MODE_WRITE = 'write';
/** The service says it is writing only while deliveries arrive: with the App's webhook off it falls silent by itself. */
export const DELIVERY_FRESH_MS = 15 * 60_000;
export const KEEP_MS = 7 * 24 * 60 * 60_000;
export const DRAIN_MAX_MS = 2 * 60_000;
/** Under the runtime's 15 minutes for one alarm; the rest is taken up by the next one. */
const WORK_MS = 10 * 60_000;
const RETRY_MS = 5_000;
const SUMMARY_MAX = 60_000;

const TABLES = [
  `CREATE TABLE IF NOT EXISTS requests (
    request_id TEXT PRIMARY KEY, state TEXT NOT NULL, sender TEXT, payload TEXT, content INTEGER NOT NULL, received_at INTEGER NOT NULL,
    due_at INTEGER NOT NULL, check_id INTEGER, conclusion TEXT, title TEXT, summary TEXT)`,
  'CREATE INDEX IF NOT EXISTS requests_state ON requests (state, received_at)',
  'CREATE TABLE IF NOT EXISTS content (at INTEGER NOT NULL, count INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT)',
];

export const writes = (env) => env.FLEET_WRITE_SERVICE_MODE === MODE_WRITE && Boolean(env.OS_FLEET_PRIVATE_KEY && env.OS_FLEET_APP_ID && env.WRITER);

/** How many of a payload's actions create content, in GitHub's sense of its hourly limit. */
export const contentOf = (payload) => (Array.isArray(payload?.actions) ? payload.actions.filter((action) => CONTENT_CREATING_OPS.includes(action?.op)).length : 0);
const outcome = (conclusion, title, summary = title) => ({ conclusion, title, summary });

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
    this.github = createGitHub({ appId: env.OS_FLEET_APP_ID, privateKey: env.OS_FLEET_PRIVATE_KEY, fetch: fetchImpl, now });
    this.pace = createPace({ sql: this.sql, meta: this.meta, now, sleep });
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
    else this.accept(body);
    await this.wake(this.now());
    return Response.json({});
  }

  accept({ requestId, sender, payload }) {
    const at = this.now();
    this.sql(
      "INSERT INTO requests (request_id, state, sender, payload, content, received_at, due_at) VALUES (?, 'pending', ?, ?, ?, ?, ?) ON CONFLICT (request_id) DO NOTHING",
      requestId, sender, JSON.stringify(payload), contentOf(payload), at, at,
    );
  }

  /** Stop taking strokes until `until`, and answer whether the one in hand is done. A new build ignores an old drain. */
  async drain({ until }) {
    const limit = this.now() + DRAIN_MAX_MS;
    this.meta.set('drain', JSON.stringify({ until: Math.min(until, limit), digest: STAMP.sourceDigest }));
    while (this.inHand && this.now() < limit) await this.sleep(500);
    return !this.inHand;
  }

  drainedUntil() {
    const { until = 0, digest } = JSON.parse(this.meta.get('drain') ?? '{}');
    return digest === STAMP.sourceDigest ? until : 0;
  }

  async wake(at) {
    const set = await this.storage.getAlarm();
    if (set === null || set > at) await this.storage.setAlarm(at);
  }

  async alarm() {
    for (const { request_id: id } of this.sql("SELECT request_id FROM requests WHERE state = 'started'")) {
      this.finish(id, outcome('timed_out', 'interrupted: read the target before any resend', 'The service was restarted while this stroke ran, so some of its writes may have landed. It is not run again. Read the target first.'));
    }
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
  }

  /** Do the oldest stroke that may run now. Returns when to look again: now after a stroke, `Infinity` with nothing to do. */
  async workOnce() {
    const at = this.now();
    const statusAt = this.meta.get('status') === MODE_WRITE ? Number(this.meta.get('status_at')) + STATUS_EVERY_MS : Infinity;
    const [{ due }] = this.sql("SELECT MIN(due_at) AS due FROM requests WHERE state = 'finished'");
    const idleUntil = Math.min(statusAt, due ?? Infinity);
    const pending = this.sql("SELECT * FROM requests WHERE state = 'pending' ORDER BY received_at, rowid");
    if (pending.length === 0) return idleUntil;

    const heldUntil = Math.max(this.drainedUntil(), this.pace.stoppedUntil());
    const dueAt = (row) => Math.max(row.due_at, heldUntil, row.content > 0 ? this.pace.contentAt(row.content) : 0);
    // One too old to write is answered at once, whatever holds the others back.
    const row = pending.find((one) => dueAt(one) <= at || this.ageOf(JSON.parse(one.payload)).verdict !== 'fresh');
    if (!row) return Math.min(idleUntil, at + 1_000);
    this.inHand = true;
    try {
      await this.handle(row);
    } finally {
      this.inHand = false;
    }
    return at;
  }

  ageOf(payload) {
    return judgeRelayAge({ dispatchedAt: payload?.dispatched_at, deadLetterMs: payload?.dead_letter_ms, nowMs: this.now() });
  }

  async handle({ request_id: id, sender, payload: text, check_id: madeBefore }) {
    const payload = JSON.parse(text);
    const judged = validatePayload(payload, { nowMs: this.now() });
    if (!judged.ok) return this.finish(id, outcome('failure', `refused: ${judged.errors.length} problem(s), zero writes`));
    const pacing = strokePacing(payload);
    if (!serviceTakes(payload, pacing)) return this.finish(id, outcome('failure', 'refused: the service does not take this stroke, zero writes'));
    const tooLate = () => {
      const { verdict } = this.ageOf(payload);
      return verdict === 'fresh' ? null : outcome('failure', `dead-letter (${verdict}): zero writes, a resend is safe`);
    };
    const late = tooLate();
    if (late) return this.finish(id, late);

    let checkId;
    let token;
    try {
      token = await this.github.writeToken(payload.repo);
      // One made just before a restart is used, not joined by a second.
      checkId = madeBefore ?? await this.github.createCheck(answerName(id), { status: 'in_progress', external_id: id, started_at: new Date(this.now()).toISOString() });
    } catch {
      // Nothing was written and the seat has no check run to read: try again while the stroke is young enough.
      this.sql('UPDATE requests SET due_at = ? WHERE request_id = ?', this.now() + RETRY_MS, id);
      return undefined;
    }
    this.sql('UPDATE requests SET check_id = ? WHERE request_id = ?', checkId, id);
    const lateNow = tooLate();
    if (lateNow) return this.finish(id, lateNow);

    this.sql("UPDATE requests SET state = 'started' WHERE request_id = ?", id);
    this.pace.countContent(pacing.creating);
    let run;
    try {
      run = await executeFleetWrite({ payload, sender, token }, { fetch: this.fetchImpl, pace: { pacer: this.pace.pacer }, sleep: this.sleep, now: this.now, log: () => {} });
    } catch {
      return this.finish(id, outcome('timed_out', 'interrupted: read the target before any resend', 'The service failed while this stroke ran, so some of its writes may have landed. It is not run again. Read the target first.'));
    }
    return this.finish(id, outcome(run.exit === 0 ? 'success' : 'failure', run.exit === 0 ? 'written' : `failed (exit ${run.exit})`, run.summary));
  }

  finish(id, { conclusion, title, summary }) {
    this.sql("UPDATE requests SET state = 'finished', payload = NULL, due_at = ?, conclusion = ?, title = ?, summary = ? WHERE request_id = ?", this.now(), conclusion, title, summary.slice(0, SUMMARY_MAX), id);
  }

  /** Put known outcomes on their check runs. One GitHub does not take now is tried again, and never holds up a write. */
  async answerFinished() {
    for (const row of this.sql("SELECT * FROM requests WHERE state = 'finished' AND due_at <= ? ORDER BY due_at LIMIT 20", this.now())) {
      const answer = { status: 'completed', conclusion: row.conclusion, completed_at: new Date(this.now()).toISOString(), output: { title: row.title, summary: row.summary } };
      // A seat that has given up reads nothing any more.
      const givenUp = row.check_id === null && this.now() - row.received_at > neverStartedAfterMs(relayLimitMs(undefined));
      try {
        if (row.check_id !== null) await this.github.updateCheck(row.check_id, answer);
        else if (!givenUp) await this.github.createCheck(answerName(row.request_id), { external_id: row.request_id, ...answer });
        this.sql("UPDATE requests SET state = 'closed', summary = NULL WHERE request_id = ?", row.request_id);
      } catch {
        this.sql('UPDATE requests SET due_at = ? WHERE request_id = ?', this.now() + RETRY_MS + Math.min(this.now() - row.received_at, 10 * 60_000), row.request_id);
      }
    }
  }

  /** Refresh the status check run seats read, and say once that writing has ended. */
  async sayStatus() {
    const at = this.now();
    const writing = at - Number(this.meta.get('delivery_at') ?? 0) <= DELIVERY_FRESH_MS;
    const said = this.meta.get('status') === MODE_WRITE;
    if (writing ? said && at - Number(this.meta.get('status_at')) < STATUS_EVERY_MS : !said) return;
    const fields = {
      status: 'completed',
      conclusion: 'neutral',
      external_id: statusId(writing, at),
      details_url: `${this.meta.get('origin')}/version`,
      output: { title: writing ? 'writing' : 'not writing', summary: `Build ${STAMP.commit}. Refreshed every ${STATUS_EVERY_MS / 60_000} minutes while the service writes.` },
    };
    try {
      let id = Number(this.meta.get('status_check')) || null;
      if (id) await this.github.updateCheck(id, fields).catch((error) => { if (error.status !== 404) throw error; id = null; });
      if (!id) this.meta.set('status_check', await this.github.createCheck(STATUS_NAME, fields));
      this.meta.set('status', writing ? MODE_WRITE : 'idle');
      this.meta.set('status_at', at);
    } catch {
      // Unsaid: seats read an old status and take the relay. The next pass tries again.
      this.meta.set('status_at', at - STATUS_EVERY_MS + RETRY_MS);
    }
  }
}

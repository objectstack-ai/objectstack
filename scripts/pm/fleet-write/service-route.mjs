// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/service-route — which of the two routes a stroke takes, and where the service's answer is read.
 *
 * The relay (`.github/workflows/fleet-write.yml`) starts one runner a stroke. The service
 * (`scripts/pm/fleet-write-service/`) is always on. This file is what the seat side (`dispatch.mjs`) and the service
 * both import, so neither restates the other.
 *
 * ## A request can run on one route only
 *
 * The route is the event type. The relay's workflow listens to `fleet-write` alone and the service writes for
 * `SERVICE_EVENT_TYPE` alone, so neither can execute the other's request. The choice is made before the dispatch and
 * never changed after it: ⛔ no request that got no answer is sent again on the other route by a tool.
 *
 * ## The answer is a check run
 *
 * A seat container can read GitHub and nothing else, so the service answers there: one check run per request, named
 * `answerName`, by the fleet App, on `ANSWER_COMMIT`. That is the repository's first commit, so no pull request and no
 * reader of `main`'s state ever meets these. It holds what a relay run's summary holds.
 *
 *   none                 not started. Read at the payload's never-started point or later (`dead-letter.mjs`), it will
 *                        never write: the service creates the check run BEFORE the first write, and only inside the limit
 *   `in_progress`        started; it may have written
 *   `completed`          `success`; `failure`, refused or failed, with its reason in the title; or `timed_out`: some writes
 *                        may have landed. The seat reports that last one as UNCONFIRMED, like a run it lost
 *
 * ## The status check run
 *
 * While the service writes, it refreshes one more check run (`STATUS_NAME`, always completed and neutral) every
 * `STATUS_EVERY_MS`, whose `external_id` is `writing:<instant>`. A seat takes the service only on a status no older than `STATUS_FRESH_MS`. A
 * service that is off, stopped, not receiving, or never deployed has none, and every stroke takes the relay.
 *
 * It also says that it is not writing while GitHub has asked for a back-off longer than a minute.
 *
 * During a trial it says `trial:<instant>` instead. Then only a seat with `OS_FLEET_ROUTE=service` takes the service.
 * A checkout from before the trial mode knows no such word, reads "not writing" and takes the relay.
 */

import { CLOCK_SKEW_MS, DEAD_LETTER_MS } from './dead-letter.mjs';
import { RELAY_REPO } from './ops.mjs';

/** The event type the service executes. ⛔ No workflow may listen to it (the service's self-test pins that). */
export const SERVICE_EVENT_TYPE = 'fleet-write-service';
/** The ops that moved. ⛔ Never an op whose payload or answer is not public text. */
export const SERVICE_OPS = Object.freeze(['comment', 'comment_edit', 'labels_add', 'labels_remove']);
/** The age limit of a stroke sent to the service: nothing queues for a runner, so the shortest one the relay knows. */
export const SERVICE_LIMIT_MS = DEAD_LETTER_MS;
export const SERVICE_POLL_MS = 2_000;

/** The repository's first commit. */
export const ANSWER_COMMIT = '1598cabe4a3328b5a299ecf4057c93429abef8bb';
export const ANSWER_APP = 'objectstack-fleet';
export const answerName = (requestId) => `fleet-write ${requestId}`;

export const STATUS_NAME = 'fleet-write-service status';
export const STATUS_EVERY_MS = 2 * 60_000;
export const STATUS_FRESH_MS = 5 * 60_000;
/** What the status can say, before the colon. */
export const SAYS = Object.freeze({ writing: 'writing', trial: 'trial', idle: 'idle' });
export const statusId = (says, nowMs) => `${says}:${new Date(nowMs).toISOString()}`;

/** `auto` (default); `relay`, which never takes the service; `service`, which takes it during a trial too. ⛔ Never past a status that says no. */
export const ROUTE_ENV = 'OS_FLEET_ROUTE';

/** Whether the service executes this stroke. `batched`: `strokePacing`'s, a stroke that pauses 30 s between its writes. */
export function serviceTakes(payload, { batched }) {
  return !batched && Array.isArray(payload?.actions) && payload.actions.length > 0 && payload.actions.every(({ op }) => SERVICE_OPS.includes(op));
}

export function checkRunsPath(name) {
  return `/repos/${RELAY_REPO}/commits/${ANSWER_COMMIT}/check-runs?check_name=${encodeURIComponent(name)}&per_page=100`;
}

/**
 * The fleet App's own check run of that name in an answer to `checkRunsPath`, a completed one before any other. Any
 * App can name a check run anything, so the App is read too. `undefined` when the answer is no list.
 */
export function checkRunNamed(name, json) {
  if (!Array.isArray(json?.check_runs)) return undefined;
  const own = json.check_runs.filter((run) => run?.name === name && run.app?.slug === ANSWER_APP);
  return own.find((run) => run.status === 'completed') ?? own[0] ?? null;
}

/** Whether the service is writing, and whether for a trial, read off its status check run. */
export function statusReading(run, nowMs) {
  const [, says, instant] = /^(writing|trial):(.+)$/.exec(run?.external_id ?? '') ?? [];
  if (!says) return { writing: false, trial: false, why: run ? 'the service says it is not writing' : 'the service has no status' };
  const ageMs = nowMs - Date.parse(instant);
  if (!(ageMs <= STATUS_FRESH_MS && ageMs >= -CLOCK_SKEW_MS)) return { writing: false, trial: false, why: 'the service has gone quiet' };
  return { writing: true, trial: says === SAYS.trial, why: `the service was writing ${Math.max(0, Math.round(ageMs / 1000))} s ago` };
}

/**
 * The route for one stroke: `{ service, why }`. `get` answers `{ status, json }`. An unreadable status is the relay:
 * nothing has been sent, and both routes write as the same App.
 */
export async function chooseRoute(payload, { batched, get, now = Date.now, env = process.env }) {
  if (env[ROUTE_ENV] === 'relay') return { service: false, why: `${ROUTE_ENV}=relay` };
  if (!serviceTakes(payload, { batched })) return { service: false, why: 'the stroke carries an op the service does not take' };
  const answer = await get(checkRunsPath(STATUS_NAME));
  const run = answer.status === 200 ? checkRunNamed(STATUS_NAME, answer.json) : undefined;
  if (run === undefined) return { service: false, why: `the service's status could not be read (HTTP ${answer.status})` };
  const { writing, trial, why } = statusReading(run, now());
  if (trial && env[ROUTE_ENV] !== 'service') return { service: false, why: `the service is on trial, for seats with ${ROUTE_ENV}=service` };
  return { service: writing, why };
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/dead-letter — a relay run that starts late writes nothing, and the seat can say "never started".
 *
 * ## Why
 *
 * A `repository_dispatch` can leave a relay run QUEUED for a long time, or for good: on 2026-11-25 four runs created
 * inside ten minutes of a GitHub HTTP 500 burst never got a job, and thirteen from 2026-10-07 are still queued. The
 * seat's run-poller gives up on such a run and prints UNCONFIRMED, and the rule after an unconfirmed write is never to
 * resend blind: the run may still start, late, and post the same write twice. The relay has no cancel op, by the
 * maintainer's ruling (record 7303955512 on the card that asked for one): `actions: write` reaches cancel, re-run and
 * delete, and the op table keeps them unreachable (`ops.mjs`, the refused families). The same ruling settles the
 * other half instead: the relay job DEAD-LETTERS itself. A run that starts later than a limit writes nothing and
 * fails, so a seat whose poller gave up on a run that had not started knows that run will never write, and a resend
 * cannot double-post.
 *
 * ⛔ This covers runs created from a commit that carries this file, and nothing earlier. A queued run is pinned to
 * the commit it was created on: `actions/checkout` with no `ref` checks out the run's own `head_sha`, so a run queued
 * before this file landed runs THAT commit's validator — four keys, no age — if it ever gets a job. Read 2026-12-11:
 * queued run 47899616738 is pinned to 7b7b4c02, whose `PAYLOAD_KEYS` has no `dispatched_at`. Those runs stay the
 * maintainer's one-time cancel in the Actions page, as the ruling left it; nothing in this file reaches them.
 *
 * ## The age: the seat's clock, read when the dispatch is sent — not the run's `created_at`
 *
 * Every payload a current seat sends carries `dispatched_at` (`PAYLOAD_KEYS` in `ops.mjs`), an ISO-8601 UTC instant in
 * `Date#toISOString`'s own spelling. `packRequest` stamps it so the packed payload is whole, and the seat's send
 * (`dispatch.mjs`) re-stamps it AFTER its write-pace turn is held, immediately before the fetch, with the very clock
 * reading its poller measures from. So the relay and the poller measure one interval from one instant, and a pace
 * wait (3 s, 30 s per write in an announced batch, or a lease queue behind other writers) is spent before the clock
 * starts rather than eaten out of the relay's limit. The run's own `created_at` would not do: GitHub creates the run,
 * and during a platform incident it may create it late, so a run created four minutes after its dispatch and started
 * at once would read young while the seat had long given up on it.
 *
 * ## The unstamped transition (until `UNSTAMPED_ACCEPTED_UNTIL`)
 *
 * The relay runs `main`'s validator, but every seat packs with ITS OWN checkout's `dispatch.mjs`: a card-thread
 * container or an in-flight branch cut before this file sends four keys. Refusing those at once would turn every such
 * write into a failed run (exit 5) the moment this lands, and would buy no safety: a sender that does not stamp never
 * prints NEVER STARTED, so its run carries no guarantee to break. So until `UNSTAMPED_ACCEPTED_UNTIL` the envelope
 * admits a payload WITHOUT `dispatched_at` and the relay runs it with no age judgement, saying so on one line; from
 * that instant (on the judging clock) a missing stamp is refused by name like any other envelope key. A stamped
 * payload is judged in full throughout. The window closes at the instant `UNSTAMPED_ACCEPTED_UNTIL` names
 * (2026-12-25T00:00Z); it retires by the clock, with no second change.
 *
 * ## The declared limit (`dead_letter_ms`) — the sender says which guarantee its poller was built on
 *
 * The limit is a contract between two checkouts: the RELAY's validator (main's, at the run's `head_sha`) and the
 * SEAT's poller (its own checkout's `dispatch.mjs`), which says NEVER STARTED at the limit plus `CLOCK_SKEW_MS`. A
 * relay-wide change of the limit would break every seat that has not pulled it: a seat built on 120 s says NEVER
 * STARTED, resend safe, at 150 s, and a run that then starts at 200 s would write under a longer limit — beside the
 * resend. So the limit travels WITH the payload. A current seat declares `DECLARED_DEAD_LETTER_MS` in the optional
 * envelope key `dead_letter_ms`, and the relay judges that payload at it; an envelope WITHOUT the key is judged at
 * the legacy `DEAD_LETTER_MS`, forever, so every checkout that predates the key keeps the exact guarantee it was built
 * on, with no dated transition. The other direction is safe by the closed envelope: a payload carrying the key that
 * reaches a validator older than it (a run created on an earlier commit) is refused as an unknown top-level key —
 * exit 2, before any output a later step reads, zero writes — and its seat reads a failed run.
 *
 * A declaration is bounded, and one outside the bounds is REFUSED by name, never clamped: below `DEAD_LETTER_MS`
 * every run slower than the measured worst start (52 s, below) would dead-letter; above `DEAD_LETTER_CAP_MS` the
 * seat's one write would outlast the foreground command that waits for it (about 10 minutes, the container's cap),
 * so its NEVER STARTED could never be read. A clamp would judge the payload at a limit its sender never named; a
 * refusal leaves the packer (`packRequest` validates before anything leaves) and the relay saying the same thing.
 * 6 minutes covers every runner wait measured on 2026-12-22 (130-280 s); a backlog over it still dead-letters
 * safely, and the seat resends.
 *
 * ## The numbers, and their order against the seat's ceilings
 *
 *   `DEAD_LETTER_MS` (120 s)  The LEGACY limit, the one an undeclared payload is judged at. The relay's validate step
 *                             (`validate.mjs --from-event`, the workflow's first step after checkout and Node setup,
 *                             BEFORE any token is minted) refuses a stamped payload whose age on the runner's clock is
 *                             over its limit — the declared `dead_letter_ms`, else this: zero writes, exit
 *                             `EXIT_DEAD_LETTER`, a `fleet-write dead-letter` error annotation and a step-summary
 *                             heading saying so.
 *   `DECLARED_DEAD_LETTER_MS` (6 min)  What a current seat declares; equal to `DEAD_LETTER_CAP_MS`, the relay's cap.
 *   `CLOCK_SKEW_MS` (30 s)    The allowance the ordering below is built on, spent on TWO things at once: the runner's
 *                             clock running behind the seat's, and GitHub's run status lagging the job's start. A stamp
 *                             more than this far AHEAD of the runner's clock is refused too, but that refusal enforces
 *                             the allowance only for a run that starts soon after its dispatch: a seat clock 45 s ahead
 *                             and a validate step 100 s after the dispatch reads 55 s, fresh. The allowance is an
 *                             assumption about the clocks and the API, stated, not a measured or enforced bound.
 *
 * The seat says NEVER STARTED only from a reading requested at least the payload's never-started point (its limit
 * plus the allowance: 150 s undeclared, `DECLARED_NEVER_STARTED_AFTER_MS` = 390 s declared) after the dispatch, by
 * its own clock, that shows no started run: the run list answering a page that is NOT full and holds
 * no run for the request (`no-run`; a full page may hide the run on a later page, so it is no reading), or the run's
 * status one of `NOT_STARTED_RUN_STATUSES` (`timeout`). The argument: a job that passes the age check passes it while
 * it is running, so its run is already `in_progress` (GitHub moves a run off `queued` when its job starts). A reading
 * at seat time `t ≥ dispatch + limit + 30 s` that shows the run not started means its job starts after `t`; the
 * runner then reads an age above `limit` and dead-letters it. The check sits after the checkout, which only makes
 * the job stricter (the clock it reads is later than the job's start), never unsafe.
 *
 * `DEFAULT_START_MS` in `dispatch.mjs` — how long a run may take to appear — equals `DECLARED_NEVER_STARTED_AFTER_MS`,
 * so a default no-run answer on the payload `packRequest` declares is a never-started one whenever its last list page
 * was not full; `--self-test` pins the equality and the order against the completion ceiling (8 min), and the poller
 * prints one progress line a minute while it waits. An `OS_FLEET_DISPATCH_START_MS` override below the point shortens
 * the wait and gives the guarantee up: the answer is then the plain UNCONFIRMED, as before. A run that has STARTED and
 * not completed by the ceiling is not covered: it passed the check and may still write, so it stays UNCONFIRMED and
 * the target is read first.
 *
 * ## The measured margin
 *
 * Read 2026-12-11 off 150 consecutive completed relay runs (`GET …/actions/runs/{id}/jobs`): the job started 3 s
 * after the run was created at the median and 6 s at the worst; the checkout took 8 to 46 s, so the validate step
 * started 15 s after the run's creation at the median, 47 s at p90 and 52 s at the worst. 120 s holds that worst
 * reading more than twice over — on an idle runner pool. On 2026-12-22 the pool was not idle: runs waited 130 to 280 s
 * for a runner, and for about 9 minutes at the worst, and every write of every seat dead-lettered for the length of
 * the backlog. The declared limit (above) is the answer for current seats. A run that is dead-lettered all the same
 * wrote nothing; its seat reads a failed run whose summary says so, and resends.
 */

/** The envelope key the age is read from (`PAYLOAD_KEYS`, `ops.mjs`). */
export const DISPATCHED_AT_KEY = 'dispatched_at';
/** `Date#toISOString`'s own spelling: UTC, milliseconds, `Z`. Nothing else is a dispatch time. */
export const DISPATCHED_AT_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The optional envelope key a sender declares its limit in (`PAYLOAD_KEYS`, `ops.mjs`; header: the declared limit). */
export const DEAD_LETTER_MS_KEY = 'dead_letter_ms';
/** The LEGACY limit: an undeclared stamped payload older than this on the runner's clock when its validate step runs writes nothing. */
export const DEAD_LETTER_MS = 120_000;
/** The relay's cap on a declared limit; a declaration over it is refused, never clamped (header). */
export const DEAD_LETTER_CAP_MS = 6 * 60_000;
/** What a current seat declares (`packRequest`, `dispatch.mjs`). */
export const DECLARED_DEAD_LETTER_MS = 6 * 60_000;
/** The allowance for clock skew and run-status lag together (header: an assumption, enforced only in part). */
export const CLOCK_SKEW_MS = 30_000;

/** The limit a payload is judged at: its declared `dead_letter_ms`, or the legacy limit when it declares none. */
export function relayLimitMs(declaredMs) {
  return declaredMs === undefined ? DEAD_LETTER_MS : declaredMs;
}
/** The earliest reading, after the dispatch on the seat's clock, from which an unstarted run of a payload with this limit is a never-started one. */
export function neverStartedAfterMs(limitMs) {
  return limitMs + CLOCK_SKEW_MS;
}
/** The legacy never-started point: an undeclared payload's (150 s). */
export const NEVER_STARTED_AFTER_MS = neverStartedAfterMs(DEAD_LETTER_MS);
/** A current seat's never-started point: its declared payload's (390 s). */
export const DECLARED_NEVER_STARTED_AFTER_MS = neverStartedAfterMs(DECLARED_DEAD_LETTER_MS);

/** The validate step's exit for a dead-lettered payload — distinct from a refusal (2) and a prerequisite (3). */
export const EXIT_DEAD_LETTER = 4;

/** The last instant, on the judging clock, an envelope may omit `dispatched_at` (header: the unstamped transition). */
export const UNSTAMPED_ACCEPTED_UNTIL = '2026-12-25T00:00:00.000Z';

/** Workflow-run statuses that mean no job has started; `in_progress` and `completed` are the only others. */
export const NOT_STARTED_RUN_STATUSES = Object.freeze(['queued', 'requested', 'waiting', 'pending']);

/** The stamp's text for a clock reading, in milliseconds since the epoch. */
export function dispatchStamp(nowMs) {
  return new Date(nowMs).toISOString();
}

/** The stamp's instant in milliseconds, or `NaN` when it is not a dispatch time (wrong type, shape or calendar). */
export function stampMs(value) {
  if (typeof value !== 'string' || !DISPATCHED_AT_SHAPE.test(value)) return Number.NaN;
  const ms = Date.parse(value);
  // A calendar-impossible stamp (2026-02-30) parses to another day or to NaN; only a round trip is the same instant.
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : Number.NaN;
}

/** The validator's sentence for a `dispatched_at` value that is not a dispatch time, or `null` when it is one. */
export function dispatchedAtProblem(value) {
  if (Number.isFinite(stampMs(value))) return null;
  return `${DISPATCHED_AT_KEY} must be the dispatch's UTC instant as \`Date#toISOString\` spells it (YYYY-MM-DDTHH:MM:SS.mmmZ)${typeof value === 'string' ? '' : `, got ${value === null ? 'null' : typeof value}`}`;
}

/** The validator's sentence for a `dead_letter_ms` value outside its bounds, or `null` when it is a limit the relay takes. */
export function declaredLimitProblem(value) {
  if (Number.isSafeInteger(value) && value >= DEAD_LETTER_MS && value <= DEAD_LETTER_CAP_MS) return null;
  return `${DEAD_LETTER_MS_KEY} must be an integer count of milliseconds from ${DEAD_LETTER_MS} (the legacy limit) to ${DEAD_LETTER_CAP_MS} (the relay's cap) — refused, never clamped${typeof value === 'number' ? `, got ${value}` : `, got ${value === null ? 'null' : typeof value}`}`;
}

/**
 * The validator's sentence for an envelope WITHOUT `dispatched_at`, or `null` while the unstamped transition admits it
 * (`nowMs` before `UNSTAMPED_ACCEPTED_UNTIL`).
 */
export function missingStampProblem(nowMs) {
  if (nowMs < Date.parse(UNSTAMPED_ACCEPTED_UNTIL)) return null;
  return `top-level key "${DISPATCHED_AT_KEY}" is required (unstamped payloads were admitted until ${UNSTAMPED_ACCEPTED_UNTIL}; fetch main and resend)`;
}

/**
 * The relay's age verdict on a judged payload, on the runner's clock: `fresh` (go on), `dead-letter` (older than its
 * limit — `deadLetterMs`, the payload's declared `dead_letter_ms`, or `DEAD_LETTER_MS` when it declares none),
 * `future` (stamped more than `CLOCK_SKEW_MS` ahead) or `unstamped` (no stamp, admitted by the transition: run with no
 * age judgement). `text` is the one sentence the step prints; `limitMs` the limit judged at.
 */
export function judgeRelayAge({ dispatchedAt, deadLetterMs = undefined, nowMs }) {
  const limitMs = relayLimitMs(deadLetterMs);
  const limitWords = `${seconds(limitMs)} (${deadLetterMs === undefined ? 'the legacy limit: the payload declares none' : `declared by its ${DEAD_LETTER_MS_KEY}`})`;
  if (dispatchedAt === undefined && missingStampProblem(nowMs) === null) {
    return { verdict: 'unstamped', ageMs: null, limitMs, text: `fleet-write: UNSTAMPED — the payload carries no ${DISPATCHED_AT_KEY} (a checkout older than the dead-letter); admitted with NO age judgement until ${UNSTAMPED_ACCEPTED_UNTIL}. Its seat never says NEVER STARTED for it.` };
  }
  const at = stampMs(dispatchedAt);
  if (!Number.isFinite(at)) return { verdict: 'dead-letter', ageMs: null, limitMs, text: `fleet-write: DEAD-LETTER — the payload carries no readable ${DISPATCHED_AT_KEY}, so its age cannot be judged; ⛔ zero writes.` };
  const ageMs = nowMs - at;
  if (ageMs > limitMs) {
    return { verdict: 'dead-letter', ageMs, limitMs, text: `fleet-write: DEAD-LETTER — this run started ${seconds(ageMs)} after its dispatch (${dispatchedAt}), over the relay's limit of ${limitWords}; ⛔ zero writes. The seat's poller has given up on it or will, and may resend: it cannot double-post.` };
  }
  if (-ageMs > CLOCK_SKEW_MS) {
    return { verdict: 'future', ageMs, limitMs, text: `fleet-write: DEAD-LETTER — the payload is stamped ${seconds(-ageMs)} AHEAD of this runner's clock (${dispatchedAt}), past the ${seconds(CLOCK_SKEW_MS)} the relay allows for clock skew, so its age cannot be judged; ⛔ zero writes.` };
  }
  return { verdict: 'fresh', ageMs, limitMs, text: `fleet-write: age ${seconds(Math.max(ageMs, 0))} since the dispatch, inside the relay's limit of ${limitWords}.` };
}

/**
 * Did a reading show that the run will never write? `readAtMs` is the seat's clock when the reading was REQUESTED
 * (a reading answered later still reflects a moment after it); `noRun` is true when a run-list page that was NOT full
 * held no run for the request (the caller judges the page); `deadLetterMs` is the limit the payload SENT declared
 * (`undefined` when it declared none: the legacy limit). True only for an unstarted run read at least that limit's
 * never-started point after the dispatch.
 */
export function neverStarted({ dispatchedAtMs, readAtMs, runStatus = undefined, noRun = false, deadLetterMs = undefined }) {
  if (!Number.isFinite(dispatchedAtMs) || !Number.isFinite(readAtMs)) return false;
  const limitMs = relayLimitMs(deadLetterMs);
  // A declaration the relay would refuse is no limit at all: no reading of it proves anything.
  if (deadLetterMs !== undefined && declaredLimitProblem(deadLetterMs) !== null) return false;
  if (readAtMs - dispatchedAtMs < neverStartedAfterMs(limitMs)) return false;
  // A found run must NAME a not-started status: a row with no status is no reading.
  return noRun === true || (typeof runStatus === 'string' && NOT_STARTED_RUN_STATUSES.includes(runStatus));
}

/** The seat's words for a never-started run — the half of `unconfirmedText` (`dispatch.mjs`) that replaces "do not resend". */
export function neverStartedText(exitCode, deadLetterMs = undefined) {
  const limitMs = relayLimitMs(deadLetterMs);
  return (
    `  The run had NOT STARTED ${seconds(neverStartedAfterMs(limitMs))} or more after the dispatch, and the relay dead-letters a run that starts more\n` +
    `  than ${seconds(limitMs)} after it (${deadLetterMs === undefined ? 'the legacy limit' : `the limit this payload declared`}; writing nothing), with ${seconds(CLOCK_SKEW_MS)} allowed for clock skew — so this run will NEVER write.\n` +
    `  A resend is safe: it cannot double-post. Exit ${exitCode}.`
  );
}

/** The workflow-command annotation the validate step prints for a dead-letter — one line, no payload content. */
export function deadLetterAnnotation(judged) {
  return `::error title=fleet-write dead-letter::${judged.text.replace(/^fleet-write: /, '').replace(/[\r\n%]/g, ' ')}`;
}

function seconds(ms) {
  return `${Math.round(ms / 1000)} s`;
}

// ---------------------------------------------------------------------------
// Batteries — run by the validator's and the seat's own `--self-test` (one module, two ends).
// ---------------------------------------------------------------------------

export const DEAD_LETTER_TABLE_BATTERY = Object.freeze({
  name: 'the dead-letter at the relay: dispatched_at in toISOString spelling, a calendar-impossible or zoned stamp refused; an unstamped envelope admitted with no age judgement until the transition instant, then refused by name; on the runner a stamped payload over its limit — the declared dead_letter_ms, else the legacy 120 s — or stamped over 30 s ahead is DEAD-LETTERED with zero writes, exit 4, one annotation and a summary heading, before any output a later step reads; a declared limit below 120 s or over the 6-minute cap refused by name, never clamped; a key this validator does not name refused with zero outputs, the path a validator older than the declaration takes; a seat-side judgement never ages a payload',
  cases: 19,
});

/** The validator's battery. `main` is validate's CLI with injectable deps; `fixturePayload` is its fixture. */
export async function deadLetterTableBattery({ t, battery, validatePayload, fixturePayload, refuses, main, EXIT_OK, EXIT_REFUSED }) {
  battery(DEAD_LETTER_TABLE_BATTERY.name);
  const AT = '2026-09-22T09:00:00.000Z';
  const atMs = Date.parse(AT);
  t('the fixture carries a stamp in the one spelling, and it is valid', [fixturePayload()[DISPATCHED_AT_KEY], validatePayload(fixturePayload()).ok], [AT, true]);
  const unstamped = (() => { const p = fixturePayload(); delete p[DISPATCHED_AT_KEY]; return p; })();
  const untilMs = Date.parse(UNSTAMPED_ACCEPTED_UNTIL);
  t('an envelope WITHOUT dispatched_at is admitted until the transition instant — its normalised payload carries no stamp — and from that instant refused BY NAME', [validatePayload(unstamped, { nowMs: untilMs - 1 }).ok, Object.keys(validatePayload(unstamped, { nowMs: untilMs - 1 }).payload ?? {}).includes(DISPATCHED_AT_KEY), validatePayload(unstamped, { nowMs: untilMs }).errors.some((e) => e.includes('"dispatched_at" is required'))], [true, false, true]);
  t('a stamp in another spelling — no milliseconds, an offset, epoch milliseconds — is refused', ['2026-09-22T09:00:00Z', '2026-09-22T09:00:00.000+00:00', atMs].map((v) => refuses(fixturePayload({ [DISPATCHED_AT_KEY]: v }), 'must be the dispatch')), [true, true, true]);
  t('a calendar-impossible stamp is refused, not rolled over', refuses(fixturePayload({ [DISPATCHED_AT_KEY]: '2026-02-30T09:00:00.000Z' }), 'must be the dispatch'));
  t('the stamp travels in the normalised payload', validatePayload(fixturePayload()).payload?.[DISPATCHED_AT_KEY], AT);
  t('the ages: 120 s is fresh, 120.001 s is dead, 30 s ahead is fresh, 30.001 s ahead is refused', [judgeRelayAge({ dispatchedAt: AT, nowMs: atMs + DEAD_LETTER_MS }).verdict, judgeRelayAge({ dispatchedAt: AT, nowMs: atMs + DEAD_LETTER_MS + 1 }).verdict, judgeRelayAge({ dispatchedAt: AT, nowMs: atMs - CLOCK_SKEW_MS }).verdict, judgeRelayAge({ dispatchedAt: AT, nowMs: atMs - CLOCK_SKEW_MS - 1 }).verdict], ['fresh', 'dead-letter', 'fresh', 'future']);

  // The runner: the event file, a fixed clock, every output captured.
  const drive = async (nowMs, payload = fixturePayload()) => {
    const outs = [];
    const errs = [];
    const appended = [];
    const code = await main(['--from-event', '--github-output'], {
      env: { GITHUB_EVENT_PATH: '/event.json', GITHUB_OUTPUT: '/out.txt', GITHUB_STEP_SUMMARY: '/summary.md' },
      read: () => JSON.stringify({ client_payload: payload }),
      append: (file, text) => appended.push({ file, text }),
      stdout: (l) => outs.push(l),
      stderr: (l) => errs.push(l),
      now: () => nowMs,
    });
    return { code, outs, errs, appended };
  };
  const fresh = await drive(atMs + 15_000);
  t('a fresh payload on the runner passes: exit 0 and its outputs written', [fresh.code, fresh.appended.filter((a) => a.file === '/out.txt').length], [EXIT_OK, 1]);
  const dead = await drive(atMs + 4 * 60_000);
  t('⛔ a payload four minutes old is DEAD-LETTERED: exit 4, no $GITHUB_OUTPUT line — the mint and the executor never see a repository to reach', [dead.code, dead.appended.filter((a) => a.file === '/out.txt').length, EXIT_DEAD_LETTER], [EXIT_DEAD_LETTER, 0, 4]);
  t('…with ONE error annotation titled fleet-write dead-letter, and a summary heading that says zero writes', [dead.outs.filter((l) => l.startsWith('::error title=fleet-write dead-letter::')).length, dead.appended.filter((a) => a.file === '/summary.md' && a.text.startsWith('### fleet-write: dead-lettered, zero writes')).length], [1, 1]);
  t('…and the dead-letter text carries the age and the limit, never the payload content', [dead.errs.some((l) => l.includes('240 s after its dispatch') && l.includes('120 s')), [...dead.outs, ...dead.errs, ...dead.appended.map((a) => a.text)].some((l) => l.includes('Hello from the relay.'))], [true, false]);
  const ahead = await drive(atMs - 5 * 60_000);
  t('⛔ a payload stamped five minutes ahead of the runner is refused the same way', [ahead.code, ahead.appended.filter((a) => a.file === '/out.txt').length], [EXIT_DEAD_LETTER, 0]);
  // The declared limit (header): optional forever, bounded, judged at on the runner; an undeclared payload keeps 120 s.
  const declared = (ms = DECLARED_DEAD_LETTER_MS) => fixturePayload({ [DEAD_LETTER_MS_KEY]: ms });
  t('a declared limit travels in the normalised payload, after the stamp; an undeclared envelope is valid and its normalised payload declares nothing', [validatePayload(declared()).ok, Object.keys(validatePayload(declared()).payload ?? {}).slice(-2), validatePayload(fixturePayload()).ok, Object.keys(validatePayload(fixturePayload()).payload ?? {}).includes(DEAD_LETTER_MS_KEY)], [true, [DISPATCHED_AT_KEY, DEAD_LETTER_MS_KEY], true, false]);
  t('⛔ a declaration is bounded and REFUSED by name outside the bounds, never clamped: one ms past the cap, one ms below 120 s, a fraction, a numeral string, null — while the cap and the legacy limit themselves pass', [refuses(declared(DEAD_LETTER_CAP_MS + 1), 'refused, never clamped'), refuses(declared(DEAD_LETTER_MS - 1), 'refused, never clamped'), refuses(declared(DECLARED_DEAD_LETTER_MS + 0.5), 'refused, never clamped'), refuses(declared(String(DECLARED_DEAD_LETTER_MS)), 'refused, never clamped'), refuses(declared(null), 'refused, never clamped'), validatePayload(declared(DEAD_LETTER_CAP_MS)).ok, validatePayload(declared(DEAD_LETTER_MS)).ok], [true, true, true, true, true, true, true]);
  t('the declared limit the relay judges at: 360 s fresh, 360.001 s dead; undeclared, 120.001 s dead', [judgeRelayAge({ dispatchedAt: AT, deadLetterMs: DECLARED_DEAD_LETTER_MS, nowMs: atMs + DECLARED_DEAD_LETTER_MS }).verdict, judgeRelayAge({ dispatchedAt: AT, deadLetterMs: DECLARED_DEAD_LETTER_MS, nowMs: atMs + DECLARED_DEAD_LETTER_MS + 1 }).verdict, judgeRelayAge({ dispatchedAt: AT, nowMs: atMs + DEAD_LETTER_MS + 1 }).verdict], ['fresh', 'dead-letter', 'dead-letter']);
  const fiveMinutes = await drive(atMs + 5 * 60_000, declared());
  t('⭐ a declared payload whose run waited FIVE minutes for a runner lands: exit 0, its outputs written, the line naming the declared limit', [fiveMinutes.code, fiveMinutes.appended.filter((a) => a.file === '/out.txt').length, fiveMinutes.errs.some((l) => l.includes('300 s since the dispatch') && l.includes(`360 s (declared by its ${DEAD_LETTER_MS_KEY})`))], [EXIT_OK, 1, true]);
  const undeclared = await drive(atMs + DEAD_LETTER_MS + 1_000);
  const overDeclared = await drive(atMs + DECLARED_DEAD_LETTER_MS + 1_000, declared());
  t('⛔ an UNDECLARED payload is still judged at 120 s on the runner (121 s: exit 4, no output, the legacy limit named); a declared one past its 360 s the same way', [undeclared.code, undeclared.appended.filter((a) => a.file === '/out.txt').length, undeclared.errs.some((l) => l.includes('120 s (the legacy limit')), overDeclared.code, overDeclared.appended.filter((a) => a.file === '/out.txt').length], [EXIT_DEAD_LETTER, 0, true, EXIT_DEAD_LETTER, 0]);
  // A validator older than the declaration names no `dead_letter_ms`: to it the key is one more unknown top-level key.
  const unknownKey = await drive(atMs + 15_000, fixturePayload({ dead_letter_ms_v2: DECLARED_DEAD_LETTER_MS }));
  t('⛔ the older-validator path: an envelope key this validator does not name is refused (2) on the runner however fresh — no $GITHUB_OUTPUT line, no dead-letter annotation, a summary saying zero writes', [unknownKey.code, unknownKey.appended.filter((a) => a.file === '/out.txt').length, unknownKey.outs.filter((l) => l.startsWith('::error title=fleet-write dead-letter::')).length, unknownKey.appended.filter((a) => a.file === '/summary.md' && a.text.startsWith('### fleet-write: payload refused, zero writes')).length], [EXIT_REFUSED, 0, 0, 1]);
  const refused = await drive(atMs + 4 * 60_000, fixturePayload({ extra: 1 }));
  t('an invalid payload is a refusal (2) first, whatever its age; a --file judgement on the seat never ages one', [refused.code, await main(['--file', 'p.json'], { read: () => JSON.stringify(fixturePayload()), stdout: () => {}, stderr: () => {}, now: () => atMs + 60_000 })], [EXIT_REFUSED, EXIT_OK]);
  const early = await drive(untilMs - 1, unstamped);
  const late = await drive(untilMs, unstamped);
  t('on the runner an unstamped payload runs inside the transition with ONE line saying no age was judged, and is refused (2) from its instant with zero outputs', [early.code, early.appended.filter((a) => a.file === '/out.txt').length, early.errs.filter((l) => l.startsWith('fleet-write: UNSTAMPED')).length, late.code, late.appended.filter((a) => a.file === '/out.txt').length], [EXIT_OK, 1, 1, EXIT_REFUSED, 0]);
}

export const DEAD_LETTER_SEAT_BATTERY = Object.freeze({
  name: 'the dead-letter at the seat: every payload stamped with dispatched_at and declaring the 6-minute limit at packing, and re-stamped with the poller\'s own clock after the pace turn, immediately before the fetch; the start window is exactly the declared never-started point (390 s), inside the completion ceiling and the foreground cap, with one progress line a minute; a no-run on a page that is not full or an unstarted run read at or past the SENT payload\'s never-started point — 390 s declared, 150 s undeclared — is NEVER STARTED with the resend-is-safe words, an earlier reading, a shortened start window, a declaration the relay would refuse, a full or unreadable run list, a status-less row, a run whose later answers name no status or a started run stays plain UNCONFIRMED; and on one timeline with the relay\'s own validator, every runner wait — landed, dead-lettered, or given up on and then started late — ends in exactly one write after the seat resends where it may',
  cases: 17,
});

/**
 * The seat's battery, on `dispatch.mjs`'s own fake platform: `drive(script, { ceilings })` runs the seat's send with
 * a clock that moves only when the poller sleeps, starting at `T0`; `RUN(status)` is a run row; `DISPATCH` the POST.
 */
export async function deadLetterSeatBattery({ t, battery, packRequest, drive, RUN, DISPATCH, T0, unconfirmedText, exitForResult, DEFAULT_START_MS, DEFAULT_CEILING_MS, RUN_LIST_PAGE, EXIT_UNCONFIRMED, EXIT_OK, REPO, SESSION, ACTIONS, paceWrite, TOKEN, freshPaceFile, validateMain }) {
  battery(DEAD_LETTER_SEAT_BATTERY.name);
  const packed = packRequest({ repo: REPO, session: SESSION, actions: ACTIONS, requestId: 'fw-test-1', now: () => T0 - 42_000 });
  t('packRequest stamps the payload with its clock, in the one spelling, and declares the 6-minute limit', [packed.ok, packed.payload?.[DISPATCHED_AT_KEY], packed.payload?.[DEAD_LETTER_MS_KEY]], [true, dispatchStamp(T0 - 42_000), 360_000]);
  t('the start window IS the declared never-started point, and the completion ceiling lies past it and inside the foreground command\'s cap of about 10 minutes', [DEFAULT_START_MS === DECLARED_NEVER_STARTED_AFTER_MS, DEFAULT_CEILING_MS > DECLARED_NEVER_STARTED_AFTER_MS, DEFAULT_CEILING_MS < 10 * 60_000, DECLARED_NEVER_STARTED_AFTER_MS], [true, true, true, 390_000]);
  const ceilings = (startMs = DEFAULT_START_MS, ceilingMs = DEFAULT_CEILING_MS) => ({ ceilings: { startMs, ceilingMs, pollMs: 5_000, notes: [] }, stroke: packed.payload });
  const none = await drive({ runs: () => [] }, ceilings());
  t('the POST carries a re-stamp: the poller\'s own clock at the send, not the packing time', none.seen.filter((s) => s.call === DISPATCH).map((s) => s.body?.client_payload?.[DISPATCHED_AT_KEY]), [dispatchStamp(T0)]);
  t('⭐ no run in the default start window is NEVER STARTED, exit unchanged (6), with the resend-is-safe words naming the declared 390 s', [none.state, none.neverStarted, exitForResult(none), unconfirmedText(none).includes('will NEVER write'), unconfirmedText(none).includes('NOT STARTED 390 s'), unconfirmedText(none).includes('do not re-run')], ['no-run', true, EXIT_UNCONFIRMED, true, true, false]);
  t('…and the wait said so once a minute: six progress lines, at 60 s through 360 s, each naming the never-started point and the ceiling', [none.logs.filter((l) => l.startsWith('fleet-write: still waiting')).length, none.logs.filter((l) => l.startsWith('fleet-write: still waiting')).map((l) => /(\d+) s since the dispatch/.exec(l)?.[1]), none.logs.filter((l) => l.startsWith('fleet-write: still waiting')).every((l) => l.includes('NEVER STARTED reads at 390 s') && l.includes(`ceiling ${Math.round(DEFAULT_CEILING_MS / 1000)} s`))], [6, ['60', '120', '180', '240', '300', '360'], true], none.logs.join(' | '));
  const short = await drive({ runs: () => [] }, ceilings(90_000));
  t('a start window shortened below the never-started point gives the guarantee up: plain UNCONFIRMED, "do not re-run"', [short.state, short.neverStarted, unconfirmedText(short).includes('do not re-run'), unconfirmedText(short).includes('NEVER')], ['no-run', false, true, false]);
  // The point is the SENT payload's: an undeclared one keeps the legacy 150 s, a declared one waits for 390 s.
  const undeclaredPayload = (() => { const p = { ...packed.payload }; delete p[DEAD_LETTER_MS_KEY]; return p; })();
  const legacy = await drive({ runs: () => [] }, { ...ceilings(150_000), stroke: undeclaredPayload });
  const declaredAt150 = await drive({ runs: () => [] }, ceilings(150_000));
  t('⛔ the never-started point is the SENT payload\'s: an undeclared payload read with no run at 150 s is NEVER STARTED at the legacy point, a declared one at 150 s is not', [legacy.neverStarted, unconfirmedText(legacy).includes('NOT STARTED 150 s'), declaredAt150.neverStarted, unconfirmedText(declaredAt150).includes('do not re-run')], [true, true, false, true]);
  const overCap = await drive({ runs: () => [] }, { ...ceilings(9 * 60_000), stroke: { ...packed.payload, [DEAD_LETTER_MS_KEY]: DEAD_LETTER_CAP_MS + 60_000 } });
  t('a payload declaring a limit the relay would refuse proves nothing by its silence, however long it is read: no run at 540 s, past that declaration\'s own 450 s, stays plain UNCONFIRMED', [overCap.state, overCap.neverStarted], ['no-run', false]);
  const unreadable = await drive({ runs: () => 'down' }, ceilings());
  t('an unreadable run list is no reading at all: plain UNCONFIRMED', [unreadable.state, unreadable.neverStarted], ['no-run', false]);
  const queued = await drive({ runs: () => [RUN('queued')], one: () => RUN('queued') }, ceilings());
  t('⭐ a run still queued at the completion ceiling is NEVER STARTED, with its url', [queued.state, queued.neverStarted, unconfirmedText(queued).includes('https://github.test/run/42'), unconfirmedText(queued).includes('will NEVER write')], ['timeout', true, true, true]);
  const started = await drive({ runs: () => [RUN('queued')], one: (id, ms) => RUN(ms >= 100_000 ? 'in_progress' : 'queued') }, ceilings());
  t('⛔ a run that STARTED and has not completed stays UNCONFIRMED — it passed the age check and may still write', [started.state, started.neverStarted, unconfirmedText(started).includes('do not re-run')], ['timeout', false, true]);
  const early = await drive({ runs: () => [RUN('queued')], one: () => RUN('queued') }, ceilings(DEFAULT_START_MS, 300_000));
  t('a queued run read before the declared never-started point is not yet proof: a 300 s ceiling — past the legacy 150 s — stays plain UNCONFIRMED', [early.state, early.neverStarted], ['timeout', false]);
  // A full page may hide the run on page 2: no proof of a no-run, however late the reading.
  const others = Array.from({ length: RUN_LIST_PAGE }, (_, i) => ({ id: 9000 + i, display_title: `fleet-write fw-other-${i}`, name: 'Fleet Write', status: 'completed', conclusion: 'success' }));
  const full = await drive({ runs: () => others }, ceilings());
  t('⛔ a no-run read on a FULL page of the run list is no reading: plain UNCONFIRMED, and the detail says the page was full', [full.state, full.neverStarted, String(full.detail).includes('FULL page')], ['no-run', false, true]);
  const statusless = await drive({ runs: () => [{ ...RUN('queued'), status: null }], one: () => ({ ...RUN('queued'), status: null }) }, ceilings());
  t('a found run whose rows never name a status is no reading either', [statusless.state, statusless.neverStarted], ['timeout', false]);
  const listedOnce = await drive({ runs: () => [RUN('queued')], one: () => ({ ...RUN('queued'), status: undefined }) }, ceilings());
  t('⛔ a run read queued once, then answered 200 with no status, keeps its FIRST reading\'s time: plain UNCONFIRMED, never dated to the later answers', [listedOnce.state, listedOnce.neverStarted, unconfirmedText(listedOnce).includes('do not re-run')], ['timeout', false, true]);
  // The pace turn: a 30 s gap held before the fetch is spent BEFORE the clock the relay and the poller share starts.
  const paceFile = freshPaceFile();
  const paceDeps = (clock) => ({ file: paceFile, env: { OS_PM_WRITE_MIN_GAP_MS: '30000' }, lease: false, now: clock.now, sleep: async (ms) => clock.advance(ms), sleepSync: (ms) => clock.advance(ms), log: () => {}, exit: (code) => { throw new Error(`pace exit ${code}`); } });
  await paceWrite({ token: TOKEN, kind: 'test prior write' }, { file: paceFile, env: { OS_PM_WRITE_MIN_GAP_MS: '30000' }, lease: false, now: () => T0, sleep: async () => {}, log: () => {} });
  const paced = await drive({ runs: () => [] }, { ...ceilings(), paceWith: paceDeps });
  t('⭐ the stamp is taken AFTER the pace turn: a 30 s gap moves the stamp and the poller\'s origin together, never eating into the relay\'s limit', [paced.seen.filter((s) => s.call === DISPATCH).map((s) => s.body?.client_payload?.[DISPATCHED_AT_KEY]), paced.dispatchedAt, paced.neverStarted], [[dispatchStamp(T0 + 30_000)], T0 + 30_000, true]);

  // ⭐ Give-up, late run, resend — the seat (this poller, its default ceilings) and the relay (validate's own --from-event,
  // the step before any token is minted) on ONE timeline. A write is a validate step that exits 0 with its outputs
  // written: the executor runs on nothing else. The seat resends only where it may — NEVER STARTED, or a failed run its
  // relay dead-lettered — and the resend's run starts at once.
  const relayAt = async (payload, ageMs) => {
    const appended = [];
    const code = await validateMain(['--from-event', '--github-output'], { env: { GITHUB_EVENT_PATH: '/event.json', GITHUB_OUTPUT: '/out.txt', GITHUB_STEP_SUMMARY: '/summary.md' }, read: () => JSON.stringify({ client_payload: payload }), append: (file, text) => appended.push({ file, text }), stdout: () => {}, stderr: () => {}, now: () => stampMs(payload[DISPATCHED_AT_KEY]) + ageMs });
    return { code, writes: code === EXIT_OK && appended.some((a) => a.file === '/out.txt') ? 1 : 0 };
  };
  const sent = { ...packed.payload, [DISPATCHED_AT_KEY]: dispatchStamp(T0) };
  const timeline = async (startsAtMs, listed) => {
    const relay = await relayAt(sent, startsAtMs);
    const doneAt = startsAtMs + 10_000;
    const status = (ms) => (ms < startsAtMs ? 'queued' : ms < doneAt ? 'in_progress' : 'completed');
    const row = (ms) => RUN(status(ms), status(ms) === 'completed' ? (relay.code === EXIT_OK ? 'success' : 'failure') : null);
    // `listed`: the run is listed queued from the start (it waits for a runner); otherwise GitHub creates it late, as it starts.
    const seat = await drive({ runs: (ms) => (listed || ms >= startsAtMs ? [row(ms)] : []), one: (id, ms) => row(ms) }, ceilings());
    const sentStamp = seat.seen.filter((s) => s.call === DISPATCH).map((s) => s.body?.client_payload?.[DISPATCHED_AT_KEY]);
    const resend = seat.neverStarted === true || (seat.state === 'failure' && relay.code === EXIT_DEAD_LETTER);
    const again = resend ? await relayAt({ ...sent, request_id: 'fw-test-2' }, 15_000) : { writes: 0 };
    return [startsAtMs / 1000, listed ? 'listed' : 'late', sentStamp[0] === sent[DISPATCHED_AT_KEY] ? seat.state : 'stamp-moved', seat.neverStarted === true, relay.writes, again.writes, relay.writes + again.writes];
  };
  const rows = [];
  for (const [ms, listed] of [[200_000, false], [300_000, false], [375_000, false], [420_000, false], [540_000, false], [300_000, true], [450_000, true], [500_000, true], [540_000, true]]) rows.push(await timeline(ms, listed));
  t(
    '⭐⛔ give-up, then late run, then resend lands EXACTLY ONE write at every runner wait: a run started by 360 s lands itself (5 minutes included) and is never resent; one started later is dead-lettered by the relay — after the seat gave up on it as NEVER STARTED, or read it failed — and the resend lands',
    rows,
    [
      [200, 'late', 'success', false, 1, 0, 1],
      [300, 'late', 'success', false, 1, 0, 1],
      [375, 'late', 'failure', false, 0, 1, 1],
      [420, 'late', 'no-run', true, 0, 1, 1],
      [540, 'late', 'no-run', true, 0, 1, 1],
      [300, 'listed', 'success', false, 1, 0, 1],
      [450, 'listed', 'failure', false, 0, 1, 1],
      [500, 'listed', 'timeout', true, 0, 1, 1],
      [540, 'listed', 'timeout', true, 0, 1, 1],
    ],
  );
}

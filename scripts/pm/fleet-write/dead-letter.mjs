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
 * ## The two numbers, and their order against the seat's ceilings
 *
 *   `DEAD_LETTER_MS` (120 s)  The relay's validate step (`validate.mjs --from-event`, the workflow's first step after
 *                             checkout and Node setup, BEFORE any token is minted) refuses a stamped payload whose age
 *                             on the runner's clock is over this: zero writes, exit `EXIT_DEAD_LETTER`, a `fleet-write
 *                             dead-letter` error annotation and a step-summary heading saying so.
 *   `CLOCK_SKEW_MS` (30 s)    The allowance the ordering below is built on, spent on TWO things at once: the runner's
 *                             clock running behind the seat's, and GitHub's run status lagging the job's start. A stamp
 *                             more than this far AHEAD of the runner's clock is refused too, but that refusal enforces
 *                             the allowance only for a run that starts soon after its dispatch: a seat clock 45 s ahead
 *                             and a validate step 100 s after the dispatch reads 55 s, fresh. The allowance is an
 *                             assumption about the clocks and the API, stated, not a measured or enforced bound.
 *
 * The seat says NEVER STARTED only from a reading requested at least `NEVER_STARTED_AFTER_MS` (their sum, 150 s) after
 * the dispatch, by its own clock, that shows no started run: the run list answering a page that is NOT full and holds
 * no run for the request (`no-run`; a full page may hide the run on a later page, so it is no reading), or the run's
 * status one of `NOT_STARTED_RUN_STATUSES` (`timeout`). The argument: a job that passes the age check passes it while
 * it is running, so its run is already `in_progress` (GitHub moves a run off `queued` when its job starts). A reading
 * at seat time `t ≥ dispatch + 150 s` that shows the run not started means its job starts after `t`; the runner then
 * reads an age above `150 s − 30 s = 120 s` and dead-letters it. The check sits after the checkout, which only makes
 * the job stricter (the clock it reads is later than the job's start), never unsafe.
 *
 * `DEFAULT_START_MS` in `dispatch.mjs` — how long a run may take to appear — equals `NEVER_STARTED_AFTER_MS`, so a
 * default no-run answer is a never-started one whenever its last list page was not full; `--self-test` pins the
 * equality and the order against the completion ceiling. An `OS_FLEET_DISPATCH_START_MS` override below it shortens
 * the wait and gives the guarantee up: the answer is then the plain UNCONFIRMED, as before. A run that has STARTED and
 * not completed by the ceiling is not covered: it passed the check and may still write, so it stays UNCONFIRMED and
 * the target is read first.
 *
 * ## The measured margin
 *
 * Read 2026-12-11 off 150 consecutive completed relay runs (`GET …/actions/runs/{id}/jobs`): the job started 3 s
 * after the run was created at the median and 6 s at the worst; the checkout took 8 to 46 s, so the validate step
 * started 15 s after the run's creation at the median, 47 s at p90 and 52 s at the worst. 120 s holds that worst
 * reading more than twice over. A run that is dead-lettered all the same wrote nothing; its seat reads a failed run
 * whose summary says so, and resends.
 */

/** The envelope key the age is read from (`PAYLOAD_KEYS`, `ops.mjs`). */
export const DISPATCHED_AT_KEY = 'dispatched_at';
/** `Date#toISOString`'s own spelling: UTC, milliseconds, `Z`. Nothing else is a dispatch time. */
export const DISPATCHED_AT_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The relay's limit: a stamped payload older than this on the runner's clock when its validate step runs writes nothing. */
export const DEAD_LETTER_MS = 120_000;
/** The allowance for clock skew and run-status lag together (header: an assumption, enforced only in part). */
export const CLOCK_SKEW_MS = 30_000;
/** The earliest reading, after the dispatch on the seat's clock, from which an unstarted run is a never-started one. */
export const NEVER_STARTED_AFTER_MS = DEAD_LETTER_MS + CLOCK_SKEW_MS;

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

/**
 * The validator's sentence for an envelope WITHOUT `dispatched_at`, or `null` while the unstamped transition admits it
 * (`nowMs` before `UNSTAMPED_ACCEPTED_UNTIL`).
 */
export function missingStampProblem(nowMs) {
  if (nowMs < Date.parse(UNSTAMPED_ACCEPTED_UNTIL)) return null;
  return `top-level key "${DISPATCHED_AT_KEY}" is required (unstamped payloads were admitted until ${UNSTAMPED_ACCEPTED_UNTIL}; fetch main and resend)`;
}

/**
 * The relay's age verdict on a judged payload, on the runner's clock: `fresh` (go on), `dead-letter` (older than
 * `DEAD_LETTER_MS`), `future` (stamped more than `CLOCK_SKEW_MS` ahead) or `unstamped` (no stamp, admitted by the
 * transition: run with no age judgement). `text` is the one sentence the step prints.
 */
export function judgeRelayAge({ dispatchedAt, nowMs }) {
  if (dispatchedAt === undefined && missingStampProblem(nowMs) === null) {
    return { verdict: 'unstamped', ageMs: null, text: `fleet-write: UNSTAMPED — the payload carries no ${DISPATCHED_AT_KEY} (a checkout older than the dead-letter); admitted with NO age judgement until ${UNSTAMPED_ACCEPTED_UNTIL}. Its seat never says NEVER STARTED for it.` };
  }
  const at = stampMs(dispatchedAt);
  if (!Number.isFinite(at)) return { verdict: 'dead-letter', ageMs: null, text: `fleet-write: DEAD-LETTER — the payload carries no readable ${DISPATCHED_AT_KEY}, so its age cannot be judged; ⛔ zero writes.` };
  const ageMs = nowMs - at;
  if (ageMs > DEAD_LETTER_MS) {
    return { verdict: 'dead-letter', ageMs, text: `fleet-write: DEAD-LETTER — this run started ${seconds(ageMs)} after its dispatch (${dispatchedAt}), over the relay's limit of ${seconds(DEAD_LETTER_MS)}; ⛔ zero writes. The seat's poller has given up on it or will, and may resend: it cannot double-post.` };
  }
  if (-ageMs > CLOCK_SKEW_MS) {
    return { verdict: 'future', ageMs, text: `fleet-write: DEAD-LETTER — the payload is stamped ${seconds(-ageMs)} AHEAD of this runner's clock (${dispatchedAt}), past the ${seconds(CLOCK_SKEW_MS)} the relay allows for clock skew, so its age cannot be judged; ⛔ zero writes.` };
  }
  return { verdict: 'fresh', ageMs, text: `fleet-write: age ${seconds(Math.max(ageMs, 0))} since the dispatch, inside the relay's limit of ${seconds(DEAD_LETTER_MS)}.` };
}

/**
 * Did a reading show that the run will never write? `readAtMs` is the seat's clock when the reading was REQUESTED
 * (a reading answered later still reflects a moment after it); `noRun` is true when a run-list page that was NOT full
 * held no run for the request (the caller judges the page). True only for an unstarted run read at least
 * `NEVER_STARTED_AFTER_MS` after the dispatch.
 */
export function neverStarted({ dispatchedAtMs, readAtMs, runStatus = undefined, noRun = false }) {
  if (!Number.isFinite(dispatchedAtMs) || !Number.isFinite(readAtMs)) return false;
  if (readAtMs - dispatchedAtMs < NEVER_STARTED_AFTER_MS) return false;
  // A found run must NAME a not-started status: a row with no status is no reading.
  return noRun === true || (typeof runStatus === 'string' && NOT_STARTED_RUN_STATUSES.includes(runStatus));
}

/** The seat's words for a never-started run — the half of `unconfirmedText` (`dispatch.mjs`) that replaces "do not resend". */
export function neverStartedText(exitCode) {
  return (
    `  The run had NOT STARTED ${seconds(NEVER_STARTED_AFTER_MS)} or more after the dispatch, and the relay dead-letters a run that starts more\n` +
    `  than ${seconds(DEAD_LETTER_MS)} after it (writing nothing), with ${seconds(CLOCK_SKEW_MS)} allowed for clock skew — so this run will NEVER write.\n` +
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
  name: 'the dead-letter at the relay: dispatched_at in toISOString spelling, a calendar-impossible or zoned stamp refused; an unstamped envelope admitted with no age judgement until the transition instant, then refused by name; on the runner a stamped payload over 120 s old or stamped over 30 s ahead is DEAD-LETTERED with zero writes, exit 4, one annotation and a summary heading, before any output a later step reads; a seat-side judgement never ages a payload',
  cases: 13,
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
  const refused = await drive(atMs + 4 * 60_000, fixturePayload({ extra: 1 }));
  t('an invalid payload is a refusal (2) first, whatever its age; a --file judgement on the seat never ages one', [refused.code, await main(['--file', 'p.json'], { read: () => JSON.stringify(fixturePayload()), stdout: () => {}, stderr: () => {}, now: () => atMs + 60_000 })], [EXIT_REFUSED, EXIT_OK]);
  const early = await drive(untilMs - 1, unstamped);
  const late = await drive(untilMs, unstamped);
  t('on the runner an unstamped payload runs inside the transition with ONE line saying no age was judged, and is refused (2) from its instant with zero outputs', [early.code, early.appended.filter((a) => a.file === '/out.txt').length, early.errs.filter((l) => l.startsWith('fleet-write: UNSTAMPED')).length, late.code, late.appended.filter((a) => a.file === '/out.txt').length], [EXIT_OK, 1, 1, EXIT_REFUSED, 0]);
}

export const DEAD_LETTER_SEAT_BATTERY = Object.freeze({
  name: 'the dead-letter at the seat: every payload stamped with dispatched_at at packing and re-stamped with the poller\'s own clock after the pace turn, immediately before the fetch; the start window is exactly the never-started reading point and inside the completion ceiling; a no-run on a page that is not full or an unstarted run read 150 s or more after the dispatch is NEVER STARTED with the resend-is-safe words, an earlier reading, a shortened start window, a full or unreadable run list, a status-less row, a run whose later answers name no status or a started run stays plain UNCONFIRMED',
  cases: 13,
});

/**
 * The seat's battery, on `dispatch.mjs`'s own fake platform: `drive(script, { ceilings })` runs the seat's send with
 * a clock that moves only when the poller sleeps, starting at `T0`; `RUN(status)` is a run row; `DISPATCH` the POST.
 */
export async function deadLetterSeatBattery({ t, battery, packRequest, drive, RUN, DISPATCH, T0, unconfirmedText, exitForResult, DEFAULT_START_MS, DEFAULT_CEILING_MS, RUN_LIST_PAGE, EXIT_UNCONFIRMED, REPO, SESSION, ACTIONS, paceWrite, TOKEN, freshPaceFile }) {
  battery(DEAD_LETTER_SEAT_BATTERY.name);
  const packed = packRequest({ repo: REPO, session: SESSION, actions: ACTIONS, requestId: 'fw-test-1', now: () => T0 - 42_000 });
  t('packRequest stamps the payload with its clock, in the one spelling', [packed.ok, packed.payload?.[DISPATCHED_AT_KEY]], [true, dispatchStamp(T0 - 42_000)]);
  t('the start window IS the never-started reading point, and the completion ceiling lies past it', [DEFAULT_START_MS === NEVER_STARTED_AFTER_MS, DEFAULT_CEILING_MS > NEVER_STARTED_AFTER_MS, NEVER_STARTED_AFTER_MS], [true, true, 150_000]);
  const ceilings = (startMs = DEFAULT_START_MS, ceilingMs = DEFAULT_CEILING_MS) => ({ ceilings: { startMs, ceilingMs, pollMs: 5_000, notes: [] }, stroke: packed.payload });
  const none = await drive({ runs: () => [] }, ceilings());
  t('the POST carries a re-stamp: the poller\'s own clock at the send, not the packing time', none.seen.filter((s) => s.call === DISPATCH).map((s) => s.body?.client_payload?.[DISPATCHED_AT_KEY]), [dispatchStamp(T0)]);
  t('⭐ no run in the default start window is NEVER STARTED, exit unchanged (6), with the resend-is-safe words', [none.state, none.neverStarted, exitForResult(none), unconfirmedText(none).includes('will NEVER write'), unconfirmedText(none).includes('do not re-run')], ['no-run', true, EXIT_UNCONFIRMED, true, false]);
  const short = await drive({ runs: () => [] }, ceilings(90_000));
  t('a start window shortened below 150 s gives the guarantee up: plain UNCONFIRMED, "do not re-run"', [short.state, short.neverStarted, unconfirmedText(short).includes('do not re-run'), unconfirmedText(short).includes('NEVER')], ['no-run', false, true, false]);
  const unreadable = await drive({ runs: () => 'down' }, ceilings());
  t('an unreadable run list is no reading at all: plain UNCONFIRMED', [unreadable.state, unreadable.neverStarted], ['no-run', false]);
  const queued = await drive({ runs: () => [RUN('queued')], one: () => RUN('queued') }, ceilings());
  t('⭐ a run still queued at the completion ceiling is NEVER STARTED, with its url', [queued.state, queued.neverStarted, unconfirmedText(queued).includes('https://github.test/run/42'), unconfirmedText(queued).includes('will NEVER write')], ['timeout', true, true, true]);
  const started = await drive({ runs: () => [RUN('queued')], one: (id, ms) => RUN(ms >= 100_000 ? 'in_progress' : 'queued') }, ceilings());
  t('⛔ a run that STARTED and has not completed stays UNCONFIRMED — it passed the age check and may still write', [started.state, started.neverStarted, unconfirmedText(started).includes('do not re-run')], ['timeout', false, true]);
  const early = await drive({ runs: () => [RUN('queued')], one: () => RUN('queued') }, ceilings(DEFAULT_START_MS, 120_000));
  t('a queued run read before 150 s is not yet proof: a 120 s ceiling stays plain UNCONFIRMED', [early.state, early.neverStarted], ['timeout', false]);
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
}

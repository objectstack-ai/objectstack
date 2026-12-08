// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * label-write.blocker-grade — the grade raise on the `pm:blocked` stroke: a blocker carries the grade of what it blocks.
 * A sibling of `label-write.mjs`, which calls `raiseBlockerGrades` once its folded stroke has landed and
 * `noteUnfoldedBlockers` on a stroke that folds nothing, and runs `blockerGradeSelfTest` as one of its batteries
 * (`node scripts/pm/label-write.mjs --self-test`). It has no CLI of its own. label-write hands in what it needs of
 * label-write (`lw`: `runLabelWrite`, `parseOptions`, the exits, the hand-set rule's path) — ⛔ this file never imports
 * label-write: the CLI's top-level `await main()` would never settle under an import cycle back into it.
 *
 * ## The rule (`BLOCKER_GRADE_RULE_PATH`, quoted as `BLOCKER_GRADE_RULE`)
 *
 * A blocker takes the highest grade among its own and the open cards it blocks, checked in the same stroke that
 * writes the `Blocked-by:` line; a grade a person set is never changed (`HAND_SET_RULE_PATH` in `label-write.mjs`).
 * The rule existed as prose and nothing applied it: a fleet p3 sat in `pm:queue` while it blocked p2 work, and a
 * zone working the maintainer's p1/p2 scope never picked it. The daily scan's H78 (`check-half-states.mjs`) lists such
 * a blocker after the fact; this module raises it in the stroke that makes it one.
 *
 * ## When it acts
 *
 * Only after a folded stroke (`--comment-file`, RELAY-ONLY) on an issue has landed whole (exit 0, every part read
 * back), when the stroke's target carries `pm:blocked` and the stroke either adds that label or folds a comment
 * carrying a `Blocked-by:` line. `--land` and `--handoff` strokes are never asked. The blockers are every target of a
 * `Blocked-by:` line in the folded comment and in the card's body as step ① read it — two channels, unioned, the
 * reading `check-half-states.mjs`'s `blockedByTargets` gives the line (its one parser). The grade carried is the
 * highest `priority:*` in the stroke's own label target; a blocked card with no grade carries nothing.
 *
 * Why after, and why only a fold: the raise writes a comment on the blocker naming the blocked card, and that comment
 * is signed with the folded comment's own signature line — a stroke that folds nothing has no signature to sign
 * with, so `noteUnfoldedBlockers` only names the body's blockers and the way to have them raised. A stroke that did
 * not land raises nothing: the blocked card is not blocked yet.
 *
 * ## What each blocker gets
 *
 *   same repository     read once (`GET /issues/N`). A pull request, a closed card, an ungraded card of a kind that
 *                       takes no grade (`GRADELESS_CARD_LABELS`), or a grade at or above the blocked card's is a
 *                       reported line and nothing more. A lower or absent grade is RAISED by its own relay stroke
 *                       through `runLabelWrite` — `--add` the blocked card's grade, `--remove` every other grade it
 *                       carries, the comment folded — so the raise passes label-write's whole step ②, its hand-set
 *                       grade read included, and is read back like every other fold (labels, comment, stamp).
 *   hand-set            label-write's own reader decides (`refuseHandSetGrade` over the card's newest `labeled`
 *                       event and the fleet's `Ruling-ref: priority:pN` fold beside it — `label-write.mjs`, header
 *                       「The hand-set grade」): its step-② refusal is the answer, nothing is written, and the stroke
 *                       REPORTS the grade for the maintainer instead of failing. ⛔ No second reader lives here.
 *   another repository  `OWNER/NAME#N` naming another repository is NOT read and NOT raised here: the line reports
 *                       it, with the label-write stroke on that repository that raises it. The relay this stroke
 *                       went through writes the card's own repository.
 *
 * The raise's comment opens with the folded comment's signature, then `Grade raised · {{NOW}} · …` naming the blocked
 * card and both grades, then a `Ruling-ref:` line citing the rule (`triage-duties.md`: a raise records it at a line
 * start). That line names no grade, so the raised grade still reads as the fleet's own and may move again.
 *
 * ## Exits
 *
 * The stroke's own exit stands when every blocker was raised or reported. A raise that did not land whole — a blocker
 * read the platform did not answer (exit 3), a refusal that is not the hand-set one, a relay or read-back failure —
 * makes that raise's exit the run's, with a line saying the `pm:blocked` stroke itself LANDED: ⛔ re-run only the
 * raise it names, never the whole stroke (its comment would post twice).
 */

import { readFileSync } from 'node:fs';
import { blockedByTargets, GRADE_LADDER, GRADELESS_CARD_LABELS, readSignatureLine } from './check-half-states.mjs';
import { BLOCKER_RULE_PATH, zoneScopeGate } from './zone-scope.mjs';

/** Where the rule is written, and the phrase of it this module quotes (the self-test pins it as a substring). */
export const BLOCKER_GRADE_RULE_PATH = '.claude/skills/pm-dispatch/references/filing-gate.md';
export const BLOCKER_GRADE_RULE = '挡路卡取自身与所挡 open 卡里最高的级(写 `Blocked-by:` 同笔核)';
/** The state this module acts on. */
export const BLOCKED_LABEL = 'pm:blocked';
/** The raise comment's opening words, after the signature line. */
export const RAISE_KEY = 'Grade raised';
/** The `--comment-file` path the raise stroke reads its composed comment from (never a file on disk). */
export const RAISE_COMMENT_PATH = 'label-write.blocker-grade:raise-comment';
/** label-write's battery name for this module's cases. */
export const BLOCKER_GRADE_BATTERY =
  "the blocker grade: a landed `pm:blocked` fold raises each same-repository OPEN blocker named in a `Blocked-by:` line (comment or body) whose grade is below the blocked card's — its own relay stroke, a comment naming the blocked card, read back — reports a hand-set grade (label-write's own reader) and a cross-repository blocker without writing, and leaves a stroke that did not land alone; a zone claim on a blocker of a card its scope record covers is in scope";

const lower = (s) => String(s ?? '').toLowerCase();
const tick = (values) => (values.length ? values.map((v) => `\`${v}\``).join(', ') : 'none');
const namesOf = (labels) => (labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter((l) => typeof l === 'string');

/** The rung of the highest grade among `labels` (0 = `priority:p0`), or null when none is carried. Pure. */
export function topRung(labels = []) {
  const keys = namesOf(labels).map(lower);
  const at = GRADE_LADDER.findIndex((g) => keys.includes(g));
  return at === -1 ? null : at;
}

/** Is `ref` (`blockedByTargets`' `{ repo, number }`) a card in `repo` itself? A bare `#N` is; `NAME#N` and `OWNER/NAME#N` when they spell it. Pure. */
export function isLocalRef(ref, repo) {
  if (ref?.repo === null || ref?.repo === undefined) return true;
  const full = lower(repo);
  const said = lower(ref.repo);
  return said.includes('/') ? said === full : said === full.split('/')[1];
}

/**
 * The blockers a stroke names: `{ local: [N…], foreign: ['OWNER/NAME#N'…] }`, from every `Blocked-by:` line in the
 * folded comment and the card body, unioned, each once, the card itself left out. Pure.
 */
export function blockerRefs({ comment = '', body = '', repo, issue } = {}) {
  const local = [];
  const foreign = [];
  for (const ref of [...blockedByTargets(String(comment ?? '')), ...blockedByTargets(String(body ?? ''))]) {
    if (isLocalRef(ref, repo)) {
      if (ref.number !== Number(issue) && !local.includes(ref.number)) local.push(ref.number);
      continue;
    }
    const spelled = `${ref.repo.includes('/') ? ref.repo : `${String(repo).split('/')[0]}/${ref.repo}`}#${ref.number}`;
    if (!foreign.some((f) => lower(f) === lower(spelled))) foreign.push(spelled);
  }
  return { local, foreign };
}

/** Does this stroke owe the raise? Its target carries `pm:blocked` and it adds that label or folds a `Blocked-by:` line. Pure. */
export function owesBlockerRaise({ labels, comment = '' } = {}) {
  const target = (labels?.target ?? []).map(lower);
  if (!target.includes(BLOCKED_LABEL)) return false;
  return (labels?.addCalls ?? []).map(lower).includes(BLOCKED_LABEL) || blockedByTargets(String(comment ?? '')).length > 0;
}

/**
 * What one blocker card gets, from its `GET /issues/N` answer and the blocked card's rung: `{ act: 'skip', why }` or
 * `{ act: 'raise', add, remove, from }`. Pure.
 */
export function planBlocker(card, blockedRung) {
  if (card?.pull_request) return { act: 'skip', why: 'is a pull request, which takes no grade' };
  if (card?.state !== 'open') return { act: 'skip', why: `is ${card?.state ?? 'of an unread state'}, and only an OPEN blocker carries the grade` };
  const labels = namesOf(card?.labels).map(lower);
  const own = topRung(labels);
  if (own === null && GRADELESS_CARD_LABELS.some((l) => labels.includes(l))) return { act: 'skip', why: `takes no grade by rule (it carries ${tick(GRADELESS_CARD_LABELS.filter((l) => labels.includes(l)))})` };
  if (own !== null && own <= blockedRung) return { act: 'skip', why: `already carries \`${GRADE_LADDER[own]}\`, at or above \`${GRADE_LADDER[blockedRung]}\`` };
  const to = GRADE_LADDER[blockedRung];
  const carried = labels.filter((l) => l.startsWith('priority:'));
  return { act: 'raise', add: to, remove: carried.filter((l) => l !== to), from: carried.length ? carried : null };
}

/** The raise comment: the folded comment's signature line, the raise, the rule cited at a line start. Pure. */
export function composeRaiseComment({ signature, repo, issue, blocker, from, to }) {
  return (
    `${signature}\n` +
    `${RAISE_KEY} · {{NOW}} · ${from ? tick(from) : 'no grade'} → \`${to}\` on ${repo}#${blocker}: it blocks ${repo}#${issue} (\`${to}\`), whose \`pm:blocked\` stroke names it in a \`Blocked-by:\` line. ` +
    'A blocker takes the highest grade among its own and the open cards it blocks; written by that same stroke.\n' +
    `Ruling-ref: \`${BLOCKER_GRADE_RULE_PATH.split('/').pop()}\` 「${BLOCKER_GRADE_RULE}」\n`
  );
}

/** A stroke that parks a card with no fold: name the body's blockers and say how they get raised. Records at most one line. */
export function noteUnfoldedBlockers({ options, repo, issue, labels, card, record, stamp }) {
  if (options?.commentFile || options?.handoff || options?.release) return;
  if (!(labels?.addCalls ?? []).map(lower).includes(BLOCKED_LABEL)) return;
  const { local, foreign } = blockerRefs({ body: card?.body ?? '', repo, issue });
  if (local.length + foreign.length === 0) return;
  const named = [...local.map((n) => `#${n}`), ...foreign];
  record(
    `[${stamp()}] ② blocker grade — not checked: this stroke parks ${repo}#${issue} in \`${BLOCKED_LABEL}\` and folds no comment, so the blocker(s) its body names ` +
      `(${named.join(', ')}) are not read or raised — the raise's comment is signed with the folded comment's signature line. Fold the \`Blocked-by:\` line into ` +
      `the stroke (\`--comment-file\`) and each lower fleet-set grade is raised in it (${BLOCKER_GRADE_RULE_PATH}); the daily scan's H78 lists what is left.`,
  );
}

/**
 * The raise, after a folded stroke (header: when it acts). `folded` is `foldStroke`'s result; `read(path)` the
 * caller's own read (`doCall`); `strokeDeps` the deps `runLabelWrite` was handed (`call`, `send`, `route`, `now`,
 * `readText`), passed on to each raise stroke. Returns `folded`, with `blockerGrades` and — when a raise did not
 * land — that raise's exit.
 */
export async function raiseBlockerGrades({ folded, options, repo, issue, labels, card, read, strokeDeps = {}, lw, record, stamp }) {
  if (!folded || folded.exit !== 0 || options?.handoff || options?.land || card?.pull_request) return folded;
  const readText = strokeDeps.readText ?? ((p) => readFileSync(p, 'utf8'));
  let comment = '';
  try {
    comment = options?.commentFile ? readText(options.commentFile) : '';
  } catch {
    return folded; // the fold already read this file to land; an unreadable re-read names no blocker
  }
  if (!owesBlockerRaise({ labels, comment })) return folded;
  const line = (text) => record(`[${stamp()}] ⑤ blocker grade — ${text}`);
  const { local, foreign } = blockerRefs({ comment, body: card?.body ?? '', repo, issue });
  const summary = { raised: [], handSet: [], skipped: [], foreign: [...foreign], failed: [] };
  const done = (exit = folded.exit) => ({ ...folded, exit, blockerGrades: summary });
  if (local.length + foreign.length === 0) {
    line(`the stroke parks ${repo}#${issue} and names no blocker in a \`Blocked-by:\` line (comment or body): nothing to carry.`);
    return done();
  }
  const rung = topRung(labels.target);
  if (rung === null) {
    line(`${repo}#${issue} carries no \`priority:*\` grade, so it carries none to its blocker(s) ${[...local.map((n) => `#${n}`), ...foreign].join(', ')}.`);
    return done();
  }
  const to = GRADE_LADDER[rung];
  for (const ref of foreign) {
    line(
      `${ref} is in another repository: NOT read and NOT raised by this stroke (its relay writes ${repo}). If it is graded below \`${to}\`, raise it there: ` +
        `\`node scripts/pm/label-write.mjs --repo ${ref.split('#')[0]} --issue ${ref.split('#')[1]} --add ${to} --remove <its grade> --comment-file <a comment naming ${repo}#${issue}>\`.`,
    );
  }
  const signature = readSignatureLine(comment)?.line ?? null;
  let failExit = null;
  for (const n of local) {
    const got = await read(`/repos/${repo}/issues/${n}`);
    if (got.verdict !== 'ok' || !got.json) {
      line(`#${n} COULD NOT BE READ (${got.call} -> HTTP ${got.status}) — NOT MEASURED whether its grade is below \`${to}\`; nothing written to it.`);
      summary.failed.push({ number: n, exit: lw.EXIT_PREREQUISITE, why: 'unread' });
      failExit ??= lw.EXIT_PREREQUISITE;
      continue;
    }
    const plan = planBlocker(got.json, rung);
    if (plan.act === 'skip') {
      line(`#${n} ${plan.why}: not raised.`);
      summary.skipped.push({ number: n, why: plan.why });
      continue;
    }
    const body = composeRaiseComment({ signature, repo, issue, blocker: n, from: plan.from, to });
    const argv = ['--repo', repo, '--issue', String(n), '--add', plan.add, ...plan.remove.flatMap((g) => ['--remove', g]), '--comment-file', RAISE_COMMENT_PATH, ...(options.dryRun ? ['--dry-run'] : [])];
    const parsed = lw.parseOptions(argv);
    line(`#${n} carries ${plan.from ? tick(plan.from) : 'no grade'}, below \`${to}\`: raising it in its own stroke — \`${argv.join(' ')}\``);
    const res = await lw.runLabelWrite(parsed.options, {
      ...strokeDeps,
      readText: (p) => (p === RAISE_COMMENT_PATH ? body : readText(p)),
      log: (l) => record(`      ${l}`),
    });
    if (res.exit === lw.EXIT_OK) {
      line(`#${n} ${options.dryRun ? 'would be raised (dry run: nothing sent)' : `RAISED to \`${to}\` and read back (comment ${res.comment ?? 'unread'})`}.`);
      summary.raised.push({ number: n, from: plan.from, to, comment: res.comment ?? null, dryRun: Boolean(options.dryRun) });
      continue;
    }
    if (res.stoppedAt === 2 && String(res.refusal ?? '').includes(lw.HAND_SET_RULE_PATH)) {
      line(
        `#${n}'s ${tick(plan.from ?? [])} is HAND-SET (label-write's own reader refused the raise above, zero writes): ⛔ not changed. Reported for the maintainer: ` +
          `${repo}#${n} blocks ${repo}#${issue} (\`${to}\`) and keeps the grade a person set (${lw.HAND_SET_RULE_PATH}).`,
      );
      summary.handSet.push({ number: n, grade: plan.from });
      continue;
    }
    line(
      `#${n}'s raise did NOT land whole (exit ${res.exit}, the lines above say where). The \`${BLOCKED_LABEL}\` stroke on ${repo}#${issue} LANDED: ⛔ do not re-run it ` +
        `(its comment would post twice) — read #${n} and re-run only its raise.`,
    );
    summary.failed.push({ number: n, exit: res.exit, why: res.refusal ?? `exit ${res.exit}` });
    failExit ??= res.exit;
  }
  line(
    `raised ${summary.raised.length ? summary.raised.map((r) => `#${r.number}`).join(', ') : 'none'} · hand-set, reported ${summary.handSet.length ? summary.handSet.map((r) => `#${r.number}`).join(', ') : 'none'}` +
      ` · not raised ${summary.skipped.length ? summary.skipped.map((r) => `#${r.number}`).join(', ') : 'none'} · other repository, reported ${tick(summary.foreign)}` +
      ` · failed ${summary.failed.length ? summary.failed.map((r) => `#${r.number}`).join(', ') : 'none'}.`,
  );
  return done(failExit ?? folded.exit);
}

// ---------------------------------------------------------------------------
// Self-test — run by `label-write.mjs --self-test` as one battery; `t(name, actual, expected, detail)` is its recorder.
// ---------------------------------------------------------------------------

const REPO = 'objectstack-ai/objectstack';
const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
const SIG = `repo:objectstack@os-justin · os-justin · ${SESSION}`;
const AT = Date.UTC(2026, 11, 8, 15, 0, 0);
const FLEET = { login: 'objectstack-fleet[bot]', type: 'Bot' };
const PERSON = { login: 'os-warren', type: 'User' };

/**
 * A board of several cards in one repository, read and written the way label-write reads and the relay writes:
 * `GET /issues/N`, its `events`, its `comments` (`since` honoured), its `timeline`; the relay applies each action to
 * the card it names. A card's events default to one fleet `labeled` event per label it carries.
 */
function multiBoard(cards, { relay = () => 'success' } = {}) {
  const board = new Map(Object.entries(cards).map(([n, c]) => [Number(n), { state: 'open', labels: [], assignees: [], comments: [], body: '', ...c, number: Number(n) }]));
  const calls = [];
  const sent = [];
  let nextId = 9000;
  const wrap = (status, json, path, method = 'GET') => ({ status, json, rateRemaining: 5000, detail: '', call: `${method} ${path}` });
  const call = async (path, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, path });
    const m = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)(\/[a-z]+)?(?:\?(.*))?$/u.exec(path);
    const c = m && m[1] === REPO ? board.get(Number(m[2])) : null;
    if (!c || method !== 'GET') return wrap(404, { message: 'Not Found' }, path, method);
    if (c.hook?.length) return wrap(c.hook.shift(), { message: 'canned' }, path);
    const q = new URLSearchParams(m[4] ?? '');
    if (m[3] === '/events') return wrap(200, c.events ?? c.labels.map((name) => ({ event: 'labeled', label: { name }, actor: FLEET, performed_via_github_app: null, created_at: '2026-12-01T00:00:00Z' })), path);
    if (m[3] === '/comments') {
      const since = q.get('since') ? Date.parse(q.get('since')) : -Infinity;
      return wrap(200, c.comments.filter((x) => Date.parse(x.created_at) >= since), path);
    }
    if (m[3] === '/timeline') return wrap(200, c.timeline ?? [], path);
    if (m[3]) return wrap(404, { message: 'Not Found' }, path);
    return wrap(200, { number: c.number, html_url: `https://github.com/${REPO}/${c.kind === 'pull' ? 'pull' : 'issues'}/${c.number}`, ...(c.kind === 'pull' ? { pull_request: { url: 'x' } } : {}), title: `card ${c.number}`, body: c.body, state: c.state, labels: c.labels.map((name) => ({ name })), assignees: c.assignees.map((login) => ({ login })), parent_issue_url: null }, path);
  };
  const send = async (payload) => {
    sent.push(payload);
    const outcome = relay(sent.length);
    const base = { requestId: payload.request_id, status: 204, verdict: 'ok', detail: '', dispatchedAt: AT };
    if (outcome === 'refused') return { ...base, state: 'refused', ok: false, status: 404, verdict: 'refusal', run: null, detail: 'Not Found' };
    for (const a of outcome === 'lie' ? [] : payload.actions) {
      const c = board.get(Number(a.issue));
      if (!c) continue;
      if (a.op === 'comment') c.comments.push({ id: ++nextId, body: a.body, user: FLEET, created_at: new Date(AT).toISOString(), updated_at: new Date(AT).toISOString() });
      if (a.op === 'labels_add') c.labels = [...new Set([...c.labels, ...a.labels])];
      if (a.op === 'labels_remove') c.labels = c.labels.filter((l) => !a.labels.includes(l));
      if (a.op === 'assign') c.assignees = [...new Set([...c.assignees, ...a.assignees])];
      if (a.op === 'unassign') c.assignees = c.assignees.filter((u) => !a.assignees.includes(u));
    }
    return { ...base, state: 'success', ok: true, run: { id: 42, url: 'https://github.test/run/42', status: 'completed', conclusion: 'success' } };
  };
  return { board, calls, sent, call, send };
}

export async function blockerGradeSelfTest(t, lw) {
  const route = { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION };
  const FILE = '/tmp/self-test/blocked.md';
  const PARK = ['--repo', REPO, '--issue', '7', '--add', 'pm:blocked', '--remove', 'pm:dispatched', '--clear-assignees', '--comment-file', FILE];
  const blockedText = (line = 'Blocked-by: #8') => `${SIG}\nBlocked · {{NOW}} · waiting on the blocker below.\n${line}\n`;
  const card7 = (extra = {}) => ({ labels: ['pm:dispatched', 'priority:p2', 'area:fleet'], assignees: ['dev'], ...extra });
  const drive = async (cards, { argv = PARK, text = blockedText(), relay, extra = [] } = {}) => {
    const fake = multiBoard(cards, { relay });
    const out = [];
    const parsed = lw.parseOptions([...argv, ...extra]);
    const res = await lw.runLabelWrite(parsed.options, { call: fake.call, send: fake.send, route, now: () => new Date(AT), log: (l) => out.push(l), readText: (p) => (p === FILE ? text : (() => { throw new Error(`ENOENT ${p}`); })()) });
    return { res, fake, text: out.join('\n'), card: (n) => fake.board.get(n) };
  };
  const reads = (run, n) => run.fake.calls.filter((c) => c.path === `/repos/${REPO}/issues/${n}`).length;

  // the pure readers
  t('the blockers a stroke names: comment and body unioned, each once, the card itself out, a qualified ref to THIS repository local, another repository foreign', blockerRefs({ comment: 'Blocked-by: #8 #7\nBlocked-by: objectstack-ai/objectstack#9', body: 'Blocked-by: #8, objectstack#10 and objectstack-ai/cloud#77, cloud#78', repo: REPO, issue: 7 }), { local: [8, 9, 10], foreign: ['objectstack-ai/cloud#77', 'objectstack-ai/cloud#78'] });
  t('the raise is owed when the target carries `pm:blocked` and the stroke adds it or folds a `Blocked-by:` line — not for a claim, not for a blocked card\'s unrelated comment', [owesBlockerRaise({ labels: { target: ['pm:blocked'], addCalls: ['pm:blocked'] } }), owesBlockerRaise({ labels: { target: ['PM:Blocked'], addCalls: [] }, comment: 'Blocked-by: #9' }), owesBlockerRaise({ labels: { target: ['pm:dispatched'], addCalls: ['pm:dispatched'] }, comment: 'Blocked-by: #9' }), owesBlockerRaise({ labels: { target: ['pm:blocked'], addCalls: [] }, comment: 'a note' })], [true, true, false, false]);
  t('a blocker\'s plan: below or ungraded → raise, every other grade removed; at or above, closed, a pull, a gradeless kind → skip', [planBlocker({ state: 'open', labels: ['priority:p3'] }, 2), planBlocker({ state: 'open', labels: [] }, 2).act, planBlocker({ state: 'open', labels: ['priority:p2'] }, 2).act, planBlocker({ state: 'open', labels: ['priority:p1'] }, 2).act, planBlocker({ state: 'closed', labels: ['priority:p3'] }, 2).act, planBlocker({ state: 'open', pull_request: {} }, 2).act, planBlocker({ state: 'open', labels: ['pm:seat'] }, 2).act], [{ act: 'raise', add: 'priority:p2', remove: ['priority:p3'], from: ['priority:p3'] }, 'raise', 'skip', 'skip', 'skip', 'skip', 'skip']);
  const composed = composeRaiseComment({ signature: SIG, repo: REPO, issue: 7, blocker: 8, from: ['priority:p3'], to: 'priority:p2' });
  t('the raise comment: the fold\'s signature first, the blocked card named, a `Ruling-ref:` citing the rule that names NO grade (so the raised grade stays the fleet\'s), no `Blocked-by:` line of its own', [readSignatureLine(composed)?.line === SIG, composed.includes(`${REPO}#7`), lw.hasRulingRef(composed), lw.hasGradeRuling(composed, 'priority:p2'), blockedByTargets(composed).length], [true, true, true, false, 0]);
  t('↔ the rule this module applies is written where it points, word for word (filing-gate.md), beside the hand-set rule it defers to', [readFileSync(new URL(`../../${BLOCKER_GRADE_RULE_PATH}`, import.meta.url), 'utf8').includes(BLOCKER_GRADE_RULE), readFileSync(new URL(`../../${lw.HAND_SET_RULE_PATH}`, import.meta.url), 'utf8').includes(lw.HAND_SET_RULE)], [true, true]);

  // end to end: the fleet-set blocker is raised
  const up = await drive({ 7: card7(), 8: { labels: ['pm:queue', 'priority:p3'] } });
  t('⭐ RAISED: a landed `pm:blocked` fold naming a fleet-set p3 blocker under a p2 card raises it to p2 in a second relay stroke — exit 0, two dispatches, the blocker\'s grade swapped', [up.res.exit, up.fake.sent.length, up.card(8).labels.slice().sort(), up.fake.sent[1]?.actions.map((a) => a.op)], [lw.EXIT_OK, 2, ['pm:queue', 'priority:p2'], ['comment', 'labels_add', 'labels_remove']], up.text.slice(-1500));
  t('⭐ …the comment on the blocker names the blocked card and both grades, and the raise is READ BACK like every fold (its ④ MATCHES line)', [up.card(8).comments.length, String(up.card(8).comments[0]?.body).includes(`it blocks ${REPO}#7`), String(up.card(8).comments[0]?.body).includes('`priority:p3` → `priority:p2`'), up.text.includes('④ MATCHES — comment 9002'), up.res.blockerGrades?.raised.map((r) => r.number)], [1, true, true, true, [8]], up.text.slice(-1500));
  t('…and the raised grade still reads as the FLEET\'s own to label-write\'s hand-set reader (the `Ruling-ref:` names no grade)', lw.refuseHandSetGrade({ grades: ['priority:p2'], events: [{ event: 'labeled', label: { name: 'priority:p2' }, actor: FLEET, performed_via_github_app: null, created_at: new Date(AT).toISOString() }], comments: up.card(8).comments, ref: '#8' }), null);
  const ungraded = await drive({ 7: card7(), 8: { labels: ['pm:queue'] } });
  t('an UNGRADED blocker sits below every rung: it gets the grade, nothing removed', [ungraded.res.exit, ungraded.card(8).labels.includes('priority:p2'), ungraded.fake.sent[1]?.actions.map((a) => a.op)], [lw.EXIT_OK, true, ['comment', 'labels_add']]);
  const both = await drive({ 7: card7({ body: 'Some prose.\nBlocked-by: #9\n' }), 8: { labels: ['priority:p3'] }, 9: { labels: ['priority:p3'] } });
  t('the body\'s `Blocked-by:` line and the folded one are unioned: both blockers are raised', [both.res.exit, both.card(8).labels.includes('priority:p2'), both.card(9).labels.includes('priority:p2'), both.fake.sent.length], [lw.EXIT_OK, true, true, 3]);
  const p1 = await drive({ 7: card7({ labels: ['pm:dispatched', 'priority:p1'] }), 8: { labels: ['priority:p3'] } });
  t('the grade carried is the blocked card\'s own: a p1 card raises its p3 blocker to p1', p1.card(8).labels, ['priority:p1']);

  // reported, never changed
  const hand = await drive({ 7: card7(), 8: { labels: ['priority:p3'], events: [{ event: 'labeled', label: { name: 'priority:p3' }, actor: PERSON, performed_via_github_app: null, created_at: '2026-12-01T00:00:00Z' }] } });
  t('⭐ HAND-SET: a blocker grade a person set is NOT changed — label-write\'s own reader refuses the raise, ONE dispatch (the stroke\'s own), exit 0, the grade reported for the maintainer', [hand.res.exit, hand.fake.sent.length, hand.card(8).labels, hand.card(8).comments.length, hand.text.includes('is HAND-SET'), hand.text.includes('Reported for the maintainer'), hand.res.blockerGrades?.handSet.map((r) => r.number)], [lw.EXIT_OK, 1, ['priority:p3'], 0, true, true, [8]], hand.text.slice(-1500));
  const onWord = await drive({ 7: card7(), 8: { labels: ['priority:p3'], comments: [{ id: 41, body: `${SIG}\nGrade on his word.\nRuling-ref: priority:p3 「先 p3」`, user: FLEET, created_at: '2026-12-01T00:00:30Z' }] } });
  t('⭐ …and so is a grade the fleet wrote ON the maintainer\'s word (its fold `Ruling-ref: priority:p3` beside the event): reported, not changed', [onWord.res.exit, onWord.fake.sent.length, onWord.card(8).labels, onWord.res.blockerGrades?.handSet.length], [lw.EXIT_OK, 1, ['priority:p3'], 1], onWord.text.slice(-1200));
  const foreign = await drive({ 7: card7() }, { text: blockedText('Blocked-by: objectstack-ai/cloud#77') });
  t('⭐ CROSS-REPOSITORY: `objectstack-ai/cloud#77` is not read and not raised — a reported line names it and the stroke that raises it there; exit 0, one dispatch', [foreign.res.exit, foreign.fake.sent.length, foreign.fake.calls.some((c) => c.path.includes('/cloud/')), foreign.text.includes('objectstack-ai/cloud#77 is in another repository: NOT read and NOT raised'), foreign.text.includes('--repo objectstack-ai/cloud --issue 77')], [lw.EXIT_OK, 1, false, true, true]);
  const skips = await drive({ 7: card7(), 8: { labels: ['priority:p1'] }, 9: { labels: ['priority:p2'] }, 10: { labels: ['priority:p3'], state: 'closed' }, 11: { kind: 'pull', labels: [] } }, { text: blockedText('Blocked-by: #8 #9 #10 #11') });
  t('a blocker at or above the grade, a closed one and a pull request are reported lines, never a write: one dispatch, each named', [skips.res.exit, skips.fake.sent.length, skips.res.blockerGrades?.skipped.map((s) => s.number), skips.card(10).labels], [lw.EXIT_OK, 1, [8, 9, 10, 11], ['priority:p3']]);
  const gradeless = await drive({ 7: card7({ labels: ['pm:dispatched'] }), 8: { labels: ['priority:p3'] } });
  t('a blocked card with NO grade carries none: nothing read, nothing raised', [gradeless.res.exit, gradeless.fake.sent.length, reads(gradeless, 8), gradeless.text.includes('carries no `priority:*` grade')], [lw.EXIT_OK, 1, 0, true]);

  // when it does not act
  const claimText = `${SIG}\nClaim: PM loop round 1 · {{NOW}}\nSession: \`${SESSION}\`\nBranch: \`claude/issue-7-x\`\nSeat: \`repo:objectstack@os-justin\`\nFile surface: \`x.mjs\` (stop on breach; explain in the report)\nClause-②: no\nContainer & model: \`S\`, \`mode:subagent\`, \`model: opus\`, \`effort: medium\`\n`;
  const claim = await drive({ 7: { labels: ['pm:queue', 'priority:p2'], body: 'Blocked-by: #8' }, 8: { labels: ['priority:p3'] } }, { argv: ['--repo', REPO, '--issue', '7', '--add', 'pm:dispatched', '--remove', 'pm:queue', '--assign', 'dev', '--comment-file', FILE], text: claimText });
  t('⭐ a stroke that does not park the card (a claim) is not asked: the blocker is never read, one dispatch', [claim.res.exit, claim.fake.sent.length, reads(claim, 8), claim.card(8).labels], [lw.EXIT_OK, 1, 0, ['priority:p3']], claim.text.slice(-800));
  const refusedMain = await drive({ 7: card7(), 8: { labels: ['priority:p3'] } }, { relay: () => 'refused' });
  t('⭐ a `pm:blocked` stroke that did NOT land raises nothing: the blocker is never read', [refusedMain.res.exit !== lw.EXIT_OK, refusedMain.fake.sent.length, reads(refusedMain, 8), refusedMain.card(8).labels], [true, 1, 0, ['priority:p3']]);
  const dry = await drive({ 7: card7(), 8: { labels: ['priority:p3'] } }, { extra: ['--dry-run'] });
  t('a dry run plans the raise through the same reader and sends nothing', [dry.res.exit, dry.fake.sent.length, dry.card(8).labels, dry.text.includes('#8 would be raised (dry run: nothing sent)')], [lw.EXIT_OK, 0, ['priority:p3'], true], dry.text.slice(-1200));
  const unfolded = await drive({ 7: card7({ body: 'Blocked-by: #8' }), 8: { labels: ['priority:p3'] } }, { argv: ['--repo', REPO, '--issue', '7', '--add', 'pm:blocked', '--remove', 'pm:dispatched', '--clear-assignees'] });
  t('a stroke that parks the card with NO fold says it did not check the body\'s blockers, and how to have them raised — no blocker read', [unfolded.res.exit, reads(unfolded, 8), unfolded.text.includes('② blocker grade — not checked'), unfolded.text.includes('#8')], [lw.EXIT_OK, 0, true, true], unfolded.text.slice(-800));

  // a raise that did not land
  const lie = await drive({ 7: card7(), 8: { labels: ['priority:p3'] } }, { relay: (n) => (n === 2 ? 'lie' : 'success') });
  t('⭐ a raise whose read-back fails is the run\'s exit (4), saying the `pm:blocked` stroke itself LANDED and only the raise is re-run', [lie.res.exit, lie.card(7).labels.includes('pm:blocked'), lie.text.includes('LANDED: ⛔ do not re-run it'), lie.res.blockerGrades?.failed.map((f) => f.number)], [lw.EXIT_READ_BACK_MISMATCH, true, true, [8]], lie.text.slice(-1200));
  const flaky = await drive({ 7: card7(), 8: { labels: ['priority:p3'], hook: [502] } });
  t('…and a blocker the platform did not answer is exit 3, NOT MEASURED, nothing written to it', [flaky.res.exit, flaky.fake.sent.length, flaky.text.includes('#8 COULD NOT BE READ')], [lw.EXIT_PREREQUISITE, 1, true]);

  // the zone scope gate: a blocker of an in-scope card is in scope
  const RECORD_REPO = 'objectstack-ai/cloud';
  const record = { id: 7001, issue_url: `https://api.github.com/repos/${RECORD_REPO}/issues/5000`, created_at: '2026-11-08T10:00:00Z', body: `${SIG}\nZone scope: osa-z\nScope-words: 「p1 p2」 — seat thread\nScope-match: priority:p1 priority:p2\n` };
  const zoneClaim = `${claimText}Area: osa-z\nScope-record: ${RECORD_REPO}#issuecomment-7001\nGrade: priority:p3\n`;
  const xref = (number, { state = 'open', labels = ['priority:p2'], body = 'Blocked-by: #7', pull = false, repo = REPO } = {}) => ({ event: 'cross-referenced', source: { type: 'issue', issue: { number, state, body, labels: labels.map((name) => ({ name })), repository: { full_name: repo }, ...(pull ? { pull_request: { url: 'x' } } : {}) } } });
  const gate = async ({ timeline = [], cardLabels = ['pm:queue', 'priority:p3'], claimBody = zoneClaim, answers = {} } = {}) => {
    const paths = [];
    const read = async (op, path) => {
      paths.push(path);
      const w = (status, json) => ({ verdict: status === 200 ? 'ok' : 'refusal', status, json, call: `GET ${path}` });
      for (const [k, v] of Object.entries(answers)) if (path.includes(k)) return typeof v === 'number' ? w(v, { message: 'canned' }) : w(200, v);
      if (path.endsWith('/issues/comments/7001')) return w(200, record);
      if (path === `/repos/${RECORD_REPO}/issues/5000`) return w(200, { title: '[PM seat] repo:objectstack@os-justin — 🟢 os-justin', labels: [{ name: 'pm:seat' }] });
      if (path.startsWith(`/repos/${RECORD_REPO}/issues/5000/comments`)) return w(200, []);
      if (path.includes('/timeline')) return w(200, timeline);
      return w(404, { message: 'Not Found' });
    };
    const verdict = await zoneScopeGate({ body: claimBody, repo: REPO, issue: 7, card: { labels: cardLabels.map((name) => ({ name })) }, read });
    return { ...verdict, paths };
  };
  const timelineReads = (v) => v.paths.filter((p) => p.includes('/timeline')).length;
  const inScope = await gate({ timeline: [xref(40)] });
  t('⭐ ZONE: a p3 card outside a p1/p2 record by its own labels is IN SCOPE when an open p2 card it covers names it in a `Blocked-by:` line — the line says so', [inScope.ok, String(inScope.line).includes(`BLOCKS ${REPO}#40`), String(inScope.line).includes(BLOCKER_RULE_PATH)], [true, true, true], JSON.stringify(inScope));
  const crossDep = await gate({ timeline: [xref(55, { repo: RECORD_REPO, body: 'Blocked-by: objectstack-ai/objectstack#7' })] });
  const bareElsewhere = await gate({ timeline: [xref(56, { repo: RECORD_REPO, body: 'Blocked-by: #7' })] });
  t('…a dependent in ANOTHER repository counts when its line names this card as `OWNER/NAME#N`; its bare `#7` is its own repository\'s card and does not', [crossDep.ok, bareElsewhere.ok], [true, false]);
  const outside = await gate({ timeline: [xref(41, { labels: ['priority:p3'] })] });
  t('⭐ …a blocker of a card the record does NOT cover stays outside: refused, the refusal naming the card it blocks', [outside.ok, outside.unread ?? false, String(outside.why).includes(`none of the 1 open card(s) it blocks (${REPO}#41)`)], [false, false, true], String(outside.why));
  const notBlocking = await gate({ timeline: [xref(42, { state: 'closed' }), xref(43, { pull: true }), xref(44, { body: 'see #7 for context' })] });
  t('…a closed dependent, a pull request and a mere mention are no blocking: refused, saying no open card names it', [notBlocking.ok, String(notBlocking.why).includes('no open card names it')], [false, true]);
  const viaComment = await gate({ timeline: [xref(45, { labels: ['priority:p2', 'pm:blocked'], body: 'parked; see the comments' })], answers: { '/issues/45/comments': [{ body: `${SIG}\nBlocked · now\nBlocked-by: #7` }] } });
  t('…a `pm:blocked` dependent whose line sits in a COMMENT (its body has none) is read there and counts', [viaComment.ok, viaComment.paths.some((p) => p.includes('/issues/45/comments'))], [true, true]);
  const unreadTimeline = await gate({ answers: { '/timeline': 502 } });
  t('⭐ …an unread timeline is NOT MEASURED (unread), never a refusal and never a pass', [unreadTimeline.ok, unreadTimeline.unread, String(unreadTimeline.why).includes('NOT MEASURED')], [false, true, true]);
  const ownLabels = await gate({ cardLabels: ['pm:queue', 'priority:p2'], claimBody: zoneClaim.replace('Grade: priority:p3', 'Grade: priority:p2'), timeline: [xref(40)] });
  const staleGrade = await gate({ claimBody: zoneClaim.replace('Grade: priority:p3', 'Grade: priority:p2'), timeline: [xref(40)] });
  t('…a card in scope by its own labels reads no timeline, and a stale `Grade:` line is refused before any timeline read', [ownLabels.ok, timelineReads(ownLabels), staleGrade.ok, timelineReads(staleGrade)], [true, 0, false, 0]);
}

#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// wip-branch-reaper -- find, and delete, the backup branches `claude/issue-N-wip`
// whose work has landed.
//
//   node scripts/ci/wip-branch-reaper.mjs classify [--repo OWNER/NAME] [--grace-days N] [--out FILE]
//   node scripts/ci/wip-branch-reaper.mjs delete --in FILE [--repo OWNER/NAME]
//   node scripts/ci/wip-branch-reaper.mjs --self-test
//
// `.github/workflows/wip-branch-reaper.yml` runs the two halves in two jobs:
// `classify` with a read-only token, `delete` with the one that may delete.
// `classify` only reads. Behind an HTTPS proxy run it as `node --use-env-proxy …`.
//
// ## Why a second reaper
//
// `merged-branch-reaper.yml` deletes a branch whose OWN pull request merged. A
// backup branch is meant to have none (`.claude/agents/os-dev.md`: finished work
// its work branch cannot take is pushed to `claude/issue-N-wip`), and most have
// none, so that reaper does not reach them. No cloud session may delete a ref.
//
// ## What is deletable: all seven must hold
//
//   1. the name is exactly `claude/issue-N-wip`; a longer form is only reported;
//   2. N is a card, and the card is CLOSED;
//   3. a pull request that declares the card (`Part of #N`, or a closing keyword
//      on #N) has MERGED into `main`;
//   4. no OPEN pull request declares the card, or has the branch as head or base;
//   5. the branch's last commit is older than the newest such merge;
//   6. the merge and the close are both more than the grace period ago;
//   7. every commit the branch has and `main` has not is a commit of such a merged
//      pull request: the same SHA, or, for a rebase or a cherry-pick, the same
//      author date and subject line AND the same files with the same content.
//      ⛔ The date and the subject alone prove nothing: `git commit --amend` keeps
//      both, also when it leaves a part of the work out.
//
// The seventh is there because the first six are not enough. On 2026-12-25 they
// passed twelve branches, and four of those held commits no merged pull request
// has, among them the sixteen screenshots a card links to by SHA. Such a branch is
// listed with the count of those commits, for a person to look at.
//
// An answer that could not be read keeps the branch. "Merged" is the pull
// request's `merged_at`, ⛔ never git ancestry: the queue squashes, so a landed
// commit is normally not an ancestor of `main`.
//
// ## What a wrong deletion costs, and how it comes back
//
// Little: the seventh condition leaves only branches whose commits a merged pull
// request has. Where the SHA is the same, GitHub keeps the commit under that pull
// request; where the commit was rewritten, a link to the old SHA goes dead once
// GitHub drops it. Every deletion is printed with the tip it removed, before and
// after the act, and the list is kept as the run's artifact. `restoreCommand`
// brings one back while GitHub still has the commit: it creates the ref over the
// API, so it needs no clone that holds the commit, as a `git push` would. The
// grace period is the time to object.

import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

import { isEntrypoint } from '../invoked-as.mjs';
import { closingKeywordTargets, partOfDeclarationTargets } from '../pm/check-half-states.mjs';
import { makeApi } from './cancel-stale-queue-runs.mjs';

/** The one deletable name. */
export const WIP_BRANCH = /^claude\/issue-([1-9]\d*)-wip$/;
/** A backup branch under any other spelling: reported, never deleted. */
export const OTHER_WIP_BRANCH = /^claude\/.*-wip$/;
export const BASE_REF = 'main';
export const GRACE_DAYS = 7;
/** A deletion list older than this is refused: `delete` run again alone would act on old readings. */
export const LIST_MAX_AGE_HOURS = 6;

const DAY_MS = 24 * 60 * 60 * 1000;
const SHA = /^[0-9a-f]{40}$/;

/** Does this pull request body declare card `n`? The two readers the half-state patrol uses, never a third grammar. */
export function declaresCard(body, n) {
  return partOfDeclarationTargets(body).has(String(n)) || closingKeywordTargets(body).has(String(n));
}

const hasLanded = (pull) => Boolean(pull.mergedAt) && pull.base === BASE_REF;

/** What a rebase or a cherry-pick keeps of a commit: its author date and its subject line. */
const rewriteKey = (c) => `${c.commit?.author?.date} ${String(c.commit?.message).split('\n')[0]}`;

/**
 * How many of `commits` are not among `landed`: by SHA, or by `rewriteKey` and the
 * same content. `contentOf(sha)` answers one string for the files a commit leaves
 * and their blobs, or null when that could not be read whole, which counts as
 * different.
 */
export async function countStrays(commits, landed, contentOf) {
  const known = new Set(landed.map((c) => c.sha));
  let strays = 0;
  for (const c of commits) {
    if (known.has(c.sha)) continue;
    const twins = landed.filter((l) => rewriteKey(l) === rewriteKey(c));
    const content = twins.length > 0 ? await contentOf(c.sha) : null;
    let found = false;
    for (const twin of twins) found ||= content !== null && (await contentOf(twin.sha)) === content;
    if (!found) strays += 1;
  }
  return strays;
}

/**
 * The verdict on one `claude/issue-N-wip` branch, from readings already in hand.
 * `card` is `{ state, closedAt, isPull }` or null when it could not be read;
 * `pulls` the pull requests that declare the card, `{ number, state, mergedAt, base }`,
 * or null when the list is not whole; `tipDate` the tip's committer date; `strays`
 * how many commits of the branch neither `main` nor a merged pull request of the
 * card has, or null when that could not be read; `ownPulls` the numbers of the open
 * pull requests that have the branch as head or base, or null when not read. Pure.
 *
 * @returns {{ verdict: 'delete'|'keep', reason: string, pr?: number, mergedAt?: string }}
 */
export function judge({ protectedBranch = false, card, pulls, tipDate, ownPulls, strays, now, graceDays = GRACE_DAYS }) {
  const keep = (reason) => ({ verdict: 'keep', reason });
  if (protectedBranch) return keep('protected');
  if (card === null || pulls === null) return keep('not read');
  if (card.isPull) return keep('the number is a pull request, not a card');
  if (card.state !== 'closed') return keep('the card is open');
  if (pulls.some((p) => p.state === 'open')) return keep('a pull request of the card is open');
  const landed = pulls.filter(hasLanded);
  if (landed.length === 0) return keep(`no pull request of the card has merged into ${BASE_REF}`);
  const newest = landed.reduce((a, b) => (Date.parse(b.mergedAt) > Date.parse(a.mergedAt) ? b : a));
  const at = { tip: Date.parse(tipDate ?? ''), merged: Date.parse(newest.mergedAt), closed: Date.parse(card.closedAt ?? '') };
  if (!Object.values(at).every(Number.isFinite)) return keep('not read');
  if (at.tip >= at.merged) return keep('it has a commit newer than the merge');
  if (Math.max(at.merged, at.closed) > now - graceDays * DAY_MS) return keep('inside the grace period');
  if (!Array.isArray(ownPulls)) return keep('not read');
  if (ownPulls.length > 0) return keep(`open pull request #${ownPulls[0]} has the branch as head or base`);
  if (!Number.isInteger(strays)) return keep('not read');
  if (strays > 0) return keep(`commits in no merged pull request of the card: ${strays}`);
  return { verdict: 'delete', reason: `#${newest.number} merged`, pr: newest.number, mergedAt: newest.mergedAt };
}

/** Every page of a list, or null when a page failed or the ceiling was reached. */
async function pages(api, path, ceiling = 20) {
  const rows = [];
  for (let page = 1; page <= ceiling; page += 1) {
    const res = await api('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    if (res.status !== 200 || !Array.isArray(res.body)) return null;
    rows.push(...res.body);
    if (res.body.length < 100) return rows;
  }
  return null;
}

/** The pull requests of this repository that declare card `n`, read off the card's timeline, or null when not whole. */
async function pullsOfCard(api, repo, n) {
  const events = await pages(api, `repos/${repo}/issues/${n}/timeline`);
  if (events === null) return null;
  const numbers = new Set(events
    .filter((e) => e?.event === 'cross-referenced')
    .map((e) => e.source?.issue)
    .filter((i) => i?.pull_request && (i.repository?.full_name ?? repo) === repo && declaresCard(i.body, n))
    .map((i) => i.number));
  const out = [];
  for (const number of numbers) {
    const res = await api('GET', `repos/${repo}/pulls/${number}`);
    if (res.status !== 200) return null;
    out.push({ number, state: res.body.state, mergedAt: res.body.merged_at ?? null, base: res.body.base?.ref ?? null });
  }
  return out;
}

/** The files one commit changes and the blob each is left at, as one string, or null when not read whole. */
async function contentOfCommit(api, repo, sha) {
  const res = await api('GET', `repos/${repo}/commits/${sha}?per_page=100`);
  const files = res.body?.files;
  // An empty list, a full page (GitHub cuts a larger commit there) and a file with no blob, which is a change of its
  // mode alone, prove nothing.
  if (res.status !== 200 || !Array.isArray(files) || files.length === 0 || files.length >= 100 || files.some((f) => !f.sha)) return null;
  return JSON.stringify(files.map((f) => [f.filename, f.status, f.previous_filename ?? '', f.sha]).sort());
}

/** The open pull requests that have the branch as head or base, or null when not read whole. */
async function openPullsOf(api, repo, branch) {
  const heads = await pages(api, `repos/${repo}/pulls?state=open&head=${repo.split('/')[0]}:${branch}`);
  const bases = await pages(api, `repos/${repo}/pulls?state=open&base=${branch}`);
  if (heads === null || bases === null) return null;
  // Held to the names, so an ignored filter never answers for another branch.
  return [...heads.filter((p) => p.head?.ref === branch), ...bases.filter((p) => p.base?.ref === branch)].map((p) => p.number);
}

/** The branch's commits that neither `main` nor a landed pull request of the card has, or null when not read whole. */
async function straysOf(api, repo, sha, pulls) {
  const ahead = await api('GET', `repos/${repo}/compare/${BASE_REF}...${sha}?per_page=100`);
  const commits = ahead.body?.commits;
  if (ahead.status !== 200 || !Array.isArray(commits) || ahead.body.total_commits !== commits.length) return null;
  const landed = [];
  for (const { number } of pulls.filter(hasLanded)) {
    const rows = commits.length > 0 ? await pages(api, `repos/${repo}/pulls/${number}/commits`) : [];
    if (rows === null) return null;
    landed.push(...rows);
  }
  return countStrays(commits, landed, (commitSha) => contentOfCommit(api, repo, commitSha));
}

/** Read the remote and judge every backup branch. Reads only. */
export async function classify({ api, repo, graceDays = GRACE_DAYS, now = Date.now() }) {
  const branches = await pages(api, `repos/${repo}/branches`, 60);
  if (branches === null) return { ok: false, reason: 'the branch list could not be read whole' };
  const others = branches.map((b) => b.name).filter((name) => OTHER_WIP_BRANCH.test(name) && !WIP_BRANCH.test(name));
  const rows = [];
  for (const branch of branches.filter((b) => WIP_BRANCH.test(b.name))) {
    const n = WIP_BRANCH.exec(branch.name)[1];
    const sha = branch.commit?.sha ?? '';
    const [issue, commit] = [await api('GET', `repos/${repo}/issues/${n}`), await api('GET', `repos/${repo}/git/commits/${sha}`)];
    const card = issue.status === 200
      ? { state: issue.body.state, closedAt: issue.body.closed_at ?? null, isPull: Boolean(issue.body.pull_request) }
      : null;
    // The pull requests are read only for a card that could qualify.
    const pulls = card?.state === 'closed' && !card.isPull ? await pullsOfCard(api, repo, n) : [];
    const tipDate = commit.status === 200 ? commit.body.committer?.date : null;
    const readings = { protectedBranch: branch.protected === true, card, pulls, tipDate, now, graceDays };
    // The last two are read only for a branch every other reading would delete.
    const candidate = judge({ ...readings, ownPulls: [], strays: 0 }).verdict === 'delete';
    const ownPulls = candidate ? await openPullsOf(api, repo, branch.name) : [];
    const strays = candidate ? await straysOf(api, repo, sha, pulls) : 0;
    rows.push({ branch: branch.name, sha, card: Number(n), tipDate, ...judge({ ...readings, ownPulls, strays }) });
  }
  return { ok: true, readAt: new Date(now).toISOString(), graceDays, total: branches.length, rows, others };
}

/** The deletion list, checked again in the job that deletes: one bad entry refuses the whole list. */
export function readDeletionList(report, now = Date.now()) {
  if (report?.ok !== true || !Array.isArray(report.rows)) return { ok: false, reason: 'the report is not a finished classification' };
  const ageHours = (now - Date.parse(report.readAt ?? '')) / (60 * 60 * 1000);
  if (!(ageHours >= -1 && ageHours <= LIST_MAX_AGE_HOURS)) return { ok: false, reason: `the classification is not from the last ${LIST_MAX_AGE_HOURS} hours: run the whole workflow again` };
  const list = report.rows.filter((r) => r.verdict === 'delete');
  const bad = list.filter((r) => !WIP_BRANCH.test(String(r.branch)) || !SHA.test(String(r.sha)));
  if (bad.length > 0) return { ok: false, reason: `${bad.length} entr(y/ies) are not a \`claude/issue-N-wip\` name with a full SHA` };
  return { ok: true, list };
}

/** Delete the listed branches whose tip is still the one that was judged. */
export async function deleteListed({ api, repo, list, log = console.log }) {
  for (const r of list) log(`will delete ${r.branch} at ${r.sha} (${r.reason})`);
  const rows = [];
  for (const { branch, sha, pr } of list) {
    const ref = await api('GET', `repos/${repo}/git/ref/heads/${branch}`);
    let result;
    if (ref.status === 404) result = 'already gone';
    else if (ref.status !== 200) result = `failed: the ref read answered ${ref.status}`;
    else if (ref.body?.object?.sha !== sha) result = 'kept: it moved since it was judged';
    else {
      const res = await api('DELETE', `repos/${repo}/git/refs/heads/${branch}`);
      result = res.status === 204 ? 'deleted' : `failed: the delete answered ${res.status}`;
    }
    log(`${result}: ${branch} at ${sha}`);
    rows.push({ branch, sha, pr, result });
  }
  return rows;
}

/** The command that brings a deleted branch back, from any machine that is signed in with push access. */
export const restoreCommand = (repo, { branch, sha }) => `gh api repos/${repo}/git/refs -f ref=refs/heads/${branch} -f sha=${sha}`;

export function renderClassification(report) {
  if (!report.ok) return `## Backup branches: NOT MEASURED\n\n${report.reason}. Nothing was judged.\n`;
  const go = report.rows.filter((r) => r.verdict === 'delete');
  const kept = report.rows.filter((r) => r.verdict !== 'delete');
  return [
    '## Backup branches: what has landed (this job deletes nothing)',
    '',
    `${report.rows.length} \`claude/issue-N-wip\` branch(es) of ${report.total}, grace period ${report.graceDays} day(s): **${go.length} deletable**, ${kept.length} kept.`,
    '',
    ...(go.length ? ['| deletable | tip | why |', '|---|---|---|', ...go.map((r) => `| \`${r.branch}\` | \`${r.sha}\` | ${r.reason} ${r.mergedAt}, last commit ${r.tipDate} |`), ''] : []),
    ...(kept.length ? ['| kept | why |', '|---|---|', ...kept.map((r) => `| \`${r.branch}\` | ${r.reason} |`), ''] : []),
    ...(report.others.length ? [`Other \`-wip\` spellings, never deleted here (${report.others.length}): ${report.others.map((n) => `\`${n}\``).join(', ')}`, ''] : []),
  ].join('\n');
}

export function renderDeletion(repo, rows) {
  return [
    '## Backup branches: deletion pass',
    '',
    `${rows.filter((r) => r.result === 'deleted').length} of ${rows.length} deleted. The last column brings one back while GitHub still has the commit.`,
    '',
    ...(rows.length ? ['| branch | newest merge | result | restore |', '|---|---|---|---|', ...rows.map((r) => `| \`${r.branch}\` | #${r.pr} | ${r.result} | \`${restoreCommand(repo, r)}\` |`), ''] : []),
  ].join('\n');
}

// ── Self-test ──────────────────────────────────────────────────────────────
//
// Offline: one in-memory GitHub. Roster and floor per AGENTS.md "Writing a
// `--self-test`".

const SELF_TEST_BATTERIES = Object.freeze({
  'the verdict: each condition alone keeps the branch': 17,
  'the names': 3,
  'commits no merged pull request has': 9,
  'what declares the card': 5,
  'the sweep over a remote': 16,
  'an unread answer keeps the branch': 10,
  'the deletion': 10,
});
const SELF_TEST_BATTERY_FLOOR = 7;

let selfTestReachedVerdict = false;

async function selfTest() {
  const failures = [];
  const seen = new Map();
  let checked = 0;
  const t = (battery, name, ok) => {
    checked += 1;
    seen.set(battery, (seen.get(battery) ?? 0) + 1);
    if (!ok) failures.push(`[${battery}] ${name}`);
  };

  const NOW = Date.parse('2026-12-24T00:00:00Z');
  const LANDED = { number: 7, state: 'closed', mergedAt: '2026-12-10T00:00:00Z', base: 'main' };
  const GOOD = { card: { state: 'closed', closedAt: '2026-12-10T01:00:00Z', isPull: false }, pulls: [LANDED], tipDate: '2026-12-09T00:00:00Z', ownPulls: [], strays: 0, now: NOW };
  const says = (over) => judge({ ...GOOD, ...over });
  {
    const B = 'the verdict: each condition alone keeps the branch';
    t(B, 'closed card, merged pull request, older tip, past the grace period: deletable, naming the pull request', says({}).verdict === 'delete' && says({}).pr === 7);
    const keeps = (name, over, reason) => t(B, name, says(over).verdict === 'keep' && says(over).reason.includes(reason));
    keeps('a protected branch', { protectedBranch: true }, 'protected');
    keeps('an open card', { card: { ...GOOD.card, state: 'open' } }, 'card is open');
    keeps('a number that is a pull request', { card: { ...GOOD.card, isPull: true } }, 'not a card');
    keeps('no pull request at all', { pulls: [] }, 'no pull request');
    keeps('a pull request closed without a merge', { pulls: [{ ...LANDED, mergedAt: null }] }, 'no pull request');
    keeps('a merge into another branch', { pulls: [{ ...LANDED, base: 'claude/trunk' }] }, 'no pull request');
    keeps('a second pull request still open', { pulls: [LANDED, { number: 8, state: 'open', mergedAt: null, base: 'main' }] }, 'is open');
    keeps('a commit newer than the merge', { tipDate: '2026-12-10T00:00:01Z' }, 'newer than the merge');
    keeps('a commit of the same second as the merge', { tipDate: LANDED.mergedAt }, 'newer than the merge');
    keeps('a merge inside the grace period', { pulls: [{ ...LANDED, mergedAt: '2026-12-18T00:00:00Z' }] }, 'grace');
    keeps('a card closed inside the grace period, long after the merge', { card: { ...GOOD.card, closedAt: '2026-12-20T00:00:00Z' } }, 'grace');
    keeps('one commit no merged pull request has', { strays: 1 }, 'of the card: 1');
    keeps('an open pull request of its own', { ownPulls: [44] }, '#44 has the branch');
    keeps('its own pull requests unread', { ownPulls: null }, 'not read');
    keeps('commits that could not be read', { strays: null }, 'not read');
    t(B, 'the NEWEST merge decides: a tip between two merges is older than the last one', says({ pulls: [LANDED, { ...LANDED, number: 9, mergedAt: '2026-12-12T00:00:00Z' }], tipDate: '2026-12-11T00:00:00Z' }).pr === 9);
  }
  {
    const B = 'the names';
    t(B, 'only the exact form is deletable', ['claude/issue-1-wip', 'claude/issue-40400-wip'].every((n) => WIP_BRANCH.test(n)));
    t(B, 'no other form is', ['claude/issue-1-slug-wip', 'claude/issue-1-wip2', 'claude/issue-01-wip', 'x/claude/issue-1-wip', 'claude/issue-1-wip/a', 'claude/issue-1', 'main', 'claude/issue-1-wip\n'].every((n) => !WIP_BRANCH.test(n)));
    t(B, 'a longer spelling is reported', OTHER_WIP_BRANCH.test('claude/issue-1-slug-wip') && !OTHER_WIP_BRANCH.test('claude/issue-1'));
  }
  {
    const B = 'what declares the card';
    t(B, '`Part of #5` on its own line', declaresCard('text\n\nPart of #5\n', 5));
    t(B, 'a closing keyword', declaresCard('Fixes #5', 5));
    t(B, 'a mention is no declaration', !declaresCard('See #5, and #5 again.', 5));
    t(B, 'another number is not this card', !declaresCard('Part of #55', 5) && !declaresCard('Fixes #15', 5));
    t(B, 'a quoted line in code is no declaration', !declaresCard('`Fixes #5`', 5) && !declaresCard('```\nPart of #5\n```', 5));
  }

  const sha = (c) => c.repeat(40);
  const commit = (c, date, message) => ({ sha: sha(c), commit: { author: { date }, message } });
  {
    const B = 'commits no merged pull request has';
    const at = '2026-12-01T10:00:00Z';
    const one = commit('1', at, 'fix: a\n\nbody');
    const same = async () => 'x.ts at blob 1';
    const strays = (commits, landed, contentOf = same) => countStrays(commits, landed, contentOf);
    t(B, 'the same SHA has landed, and its content is not asked for', await strays([one], [one], async () => { throw new Error('asked'); }) === 0);
    t(B, 'so has a cherry-pick: another SHA, the same author date, subject and content', await strays([one], [commit('2', at, 'fix: a\n\nreworded body')]) === 0);
    t(B, '⭐ an amended commit that left a part out has not: same date, same subject, other content', await strays([one], [commit('2', at, 'fix: a')], async (s) => (s === sha('1') ? 'x.ts, y.ts' : 'x.ts')) === 1);
    t(B, 'nor has one whose content could not be read, on either side', await strays([one], [commit('2', at, 'fix: a')], async () => null) === 1
      && await strays([one], [commit('2', at, 'fix: a')], async (s) => (s === sha('1') ? 'x.ts' : null)) === 1);
    t(B, 'of two landed twins, the one with the same content counts', await strays([one], [commit('2', at, 'fix: a'), commit('3', at, 'fix: a')], async (s) => (s === sha('2') ? 'other' : 'x.ts')) === 0);
    t(B, 'two commits of one second and one subject are two', await strays([one, commit('4', at, 'fix: a')], [commit('2', at, 'fix: a')], async (s) => (s === sha('4') ? 'y.ts' : 'x.ts')) === 1);
    t(B, 'the same subject at another time has not', await strays([one], [commit('2', '2026-12-01T10:00:01Z', 'fix: a')]) === 1);
    t(B, 'nor has another subject at the same time', await strays([one], [commit('2', at, 'fix: b')]) === 1);
    t(B, 'a branch `main` holds whole has none', await strays([], []) === 0);
  }

  // One remote: card 1 landed, card 2 is open, card 3 landed but only mentioned, one slug form, one work branch.
  const world = (on = () => undefined) => {
    const calls = [];
    const refs = { 'claude/issue-1-wip': sha('a'), 'claude/issue-2-wip': sha('b'), 'claude/issue-3-wip': sha('c'), 'claude/issue-1-more-wip': sha('d'), 'claude/work': sha('e'), main: sha('f') };
    const pull = (number, body) => ({ event: 'cross-referenced', source: { issue: { number, body, pull_request: {}, repository: { full_name: 'o/r' } } } });
    const timelines = {
      1: [pull(7, 'Part of #1'), { event: 'closed' }, { event: 'cross-referenced', source: { issue: { number: 99, body: 'Part of #1' } } }],
      3: [pull(8, 'as #3 did'), { event: 'cross-referenced', source: { issue: { number: 7, body: 'Part of #3', pull_request: {}, repository: { full_name: 'o/other' } } } }],
    };
    const api = async (method, path) => {
      calls.push(`${method} ${path}`);
      const forced = on(method, path);
      if (forced) return forced;
      const p = path.replace('repos/o/r/', '').replace(/[?&](per_page|page)=\d+/g, '');
      let m;
      if (p === 'branches') return { status: 200, body: Object.entries(refs).map(([name, s]) => ({ name, commit: { sha: s }, protected: name === 'main' })) };
      if ((m = /^issues\/(\d+)$/.exec(p))) return { status: 200, body: m[1] === '2' ? { state: 'open' } : { state: 'closed', closed_at: '2026-12-10T01:00:00Z' } };
      if ((m = /^issues\/(\d+)\/timeline$/.exec(p))) return { status: 200, body: timelines[m[1]] ?? [] };
      if (/^git\/commits\//.test(p)) return { status: 200, body: { committer: { date: '2026-12-09T00:00:00Z' } } };
      if (/^compare\/main\.\.\.[0-9a-f]{40}$/.test(p)) return { status: 200, body: { total_commits: 1, commits: [commit('1', 'd', 'fix: a')] } };
      if (p.startsWith('pulls?state=open&')) return { status: 200, body: [] };
      if ((m = /^commits\/([0-9a-f])\1{39}$/.exec(p))) return { status: 200, body: { files: [{ filename: 'x.ts', status: 'modified', sha: 'blob1' }] } };
      if (/^pulls\/\d+\/commits$/.test(p)) return { status: 200, body: [commit('1', 'd', 'fix: a'), commit('2', 'd', 'fix: b')] };
      if (/^pulls\/\d+$/.test(p)) return { status: 200, body: { state: 'closed', merged_at: '2026-12-10T00:00:00Z', base: { ref: 'main' } } };
      if ((m = /^git\/ref\/heads\/(.+)$/.exec(p))) return refs[m[1]] ? { status: 200, body: { object: { sha: refs[m[1]] } } } : { status: 404 };
      if (method === 'DELETE' && (m = /^git\/refs\/heads\/(.+)$/.exec(p))) { delete refs[m[1]]; return { status: 204 }; }
      throw new Error(`unmodelled call ${method} ${path}`);
    };
    return { api, calls, refs };
  };
  const look = async (on) => { const w = world(on); return { ...w, report: await classify({ api: w.api, repo: 'o/r', now: NOW }) }; };
  const verdicts = (report) => report.rows.map((r) => `${r.card}:${r.verdict}`).join();
  {
    const B = 'the sweep over a remote';
    const { report, calls } = await look();
    t(B, 'judges the three exact names', verdicts(report) === '1:delete,2:keep,3:keep');
    t(B, 'reads only', calls.every((c) => c.startsWith('GET ')));
    t(B, 'carries the tip of the deletable one', report.rows[0].sha === sha('a'));
    t(B, 'reports the slug form and judges it not', report.others.join() === 'claude/issue-1-more-wip');
    t(B, 'buys no timeline for an open card', !calls.some((c) => c.includes('issues/2/timeline')));
    t(B, 'nor does a pull request of another repository that declares ITS card of that number', report.rows[2].verdict === 'keep');
    const own = (side) => look((method, path) => (path.includes(`pulls?state=open&${side}=`) ? { status: 200, body: [{ number: 44, head: { ref: 'claude/issue-1-wip' }, base: { ref: 'claude/issue-1-wip' } }] } : undefined));
    t(B, 'a branch that is the head of an open pull request is kept', (await own('head')).report.rows[0].reason.startsWith('open pull request #44'));
    t(B, 'so is one that is the base of one', (await own('base')).report.rows[0].reason.startsWith('open pull request #44'));
    const foreign = await look((method, path) => (path.includes('pulls?state=open&') ? { status: 200, body: [{ number: 45, head: { ref: 'claude/other' }, base: { ref: 'main' } }] } : undefined));
    t(B, 'an answer about another branch does not count', foreign.report.rows[0].verdict === 'delete');
    // `twinFiles` is what the landed commit answers, when it is not the world's one file.
    const rewritten = (blob, files = [{ filename: 'x.ts', status: 'modified', sha: blob }], twinFiles = undefined) => look((method, path) => {
      if (path.includes('/compare/')) return { status: 200, body: { total_commits: 1, commits: [commit('8', 'd', 'fix: a')] } };
      if (path.includes('/git/')) return undefined;
      if (path.includes(`/commits/${sha('8')}?`)) return { status: 200, body: { files } };
      return twinFiles && path.includes(`/commits/${sha('1')}?`) ? { status: 200, body: { files: twinFiles } } : undefined;
    });
    // Both sides answer the SAME list, so only the guard keeps the branch.
    const alike = async (files) => (await rewritten('', files, files)).report.rows[0];
    const many = (n) => Array.from({ length: n }, (_, k) => ({ filename: `f${k}.ts`, status: 'modified', sha: `blob${k}` }));
    t(B, 'a file list of a full page may be cut, so it proves nothing: 99 files land, 100 do not', (await alike(many(99))).verdict === 'delete' && (await alike(many(100))).reason.endsWith('of the card: 1'));
    t(B, 'nor does an empty file list', (await alike([])).reason.endsWith('of the card: 1'));
    t(B, 'nor does a file with no blob, a change of its mode alone', (await alike([{ filename: 'x.sh', status: 'modified', sha: null }])).reason.endsWith('of the card: 1'));
    t(B, 'a rewritten commit counts by its blobs', (await rewritten('blob1')).report.rows[0].verdict === 'delete' && (await rewritten('blob2')).report.rows[0].reason.endsWith('of the card: 1'));
    const extra = await look((method, path) => (path.includes('/compare/') ? { status: 200, body: { total_commits: 2, commits: [commit('1', 'd', 'fix: a'), commit('8', 'e', 'wip: not in the pull request')] } } : undefined));
    t(B, 'a commit the pull request never had keeps the branch', extra.report.rows[0].verdict === 'keep' && extra.report.rows[0].reason.endsWith('of the card: 1'));
    t(B, 'a merged pull request that only mentions the card does not count', report.rows[2].reason.startsWith('no pull request'));
    const text = renderClassification(report);
    t(B, 'the summary names the branch, its tip and every reason', [sha('a'), '#7 merged', 'the card is open', 'claude/issue-1-more-wip'].every((s) => text.includes(s)));
  }
  {
    const B = 'an unread answer keeps the branch';
    const failing = (part) => look((method, path) => (path.includes(part) ? { status: 502 } : undefined));
    for (const part of ['issues/1?', 'issues/1/timeline', 'pulls/7?', 'git/commits/', '/compare/', 'pulls/7/commits', 'pulls?state=open&head=', 'pulls?state=open&base=']) {
      const { report } = await look((method, path) => (`${path}?`.includes(part) ? { status: 502 } : undefined));
      t(B, `${part} unread`, report.rows[0].verdict === 'keep' && report.rows[0].reason === 'not read');
    }
    const cut = await look((method, path) => (path.includes('/compare/') ? { status: 200, body: { total_commits: 300, commits: [commit('1', 'd', 'fix: a')] } } : undefined));
    t(B, 'a commit list that is not whole', cut.report.rows[0].reason === 'not read');
    const { report } = await failing('/branches');
    t(B, 'an unread branch list judges nothing', report.ok === false && readDeletionList(report).ok === false && renderClassification(report).includes('NOT MEASURED'));
  }
  {
    const B = 'the deletion';
    const { report, api, refs } = await look();
    const { list } = readDeletionList(JSON.parse(JSON.stringify(report)), NOW);
    const said = [];
    const rows = await deleteListed({ api, repo: 'o/r', list, log: (l) => said.push(l) });
    t(B, 'deletes the listed branch and no other', rows.map((r) => r.result).join() === 'deleted' && Object.keys(refs).length === 5 && !refs['claude/issue-1-wip']);
    t(B, 'prints name and SHA before the act', said[0].startsWith('will delete claude/issue-1-wip at aaaa'));
    t(B, 'the summary names the pull request and the command that restores the branch without a clone', renderDeletion('o/r', rows).includes(`| #7 | deleted | \`gh api repos/o/r/git/refs -f ref=refs/heads/claude/issue-1-wip -f sha=${sha('a')}\` |`));
    const run = async (on, l = list) => { const w = world(on); return { w, rows: await deleteListed({ api: w.api, repo: 'o/r', list: l, log: () => {} }) }; };
    const moved = await run(undefined, [{ ...list[0], sha: sha('9') }]);
    t(B, 'a branch that moved since is kept', moved.rows[0].result.startsWith('kept') && !moved.w.calls.some((c) => c.startsWith('DELETE')));
    const gone = await run((method, path) => (path.includes('git/ref/') ? { status: 404 } : undefined));
    t(B, 'a branch already gone is no failure', gone.rows[0].result === 'already gone');
    const refused = await run((method) => (method === 'DELETE' ? { status: 403 } : undefined));
    t(B, 'a refused delete is a failure', refused.rows[0].result === 'failed: the delete answered 403');
    const listed = (branch, s) => readDeletionList({ ...report, rows: [report.rows[0], { verdict: 'delete', branch, sha: s }] }, NOW).ok;
    t(B, 'one name outside the class refuses the whole list', !listed('claude/issue-1-more-wip', sha('a')) && !listed('main', sha('a')) && listed('claude/issue-4-wip', sha('a')));
    t(B, 'a list of the last hours is taken, an old one and one from the future are refused', readDeletionList(report, NOW + 5 * 3_600_000).ok && !readDeletionList(report, NOW + 7 * 3_600_000).ok && !readDeletionList(report, NOW - 2 * 3_600_000).ok);
    t(B, 'so is one that does not say when it was read', !readDeletionList({ ...report, readAt: undefined }, NOW).ok);
    t(B, 'so does a short SHA', !listed('claude/issue-4-wip', 'abc1234'));
  }

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    failures.push(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  }
  for (const [name, count] of seen) {
    if (!declared.includes(name)) failures.push(`battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES`);
  }
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) {
      failures.push(`battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]}; ⛔ never lower the number`);
    }
  }
  if (failures.length > 0) {
    console.error(`✗ wip-branch-reaper --self-test: ${failures.length} failure(s)`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(`✓ wip-branch-reaper --self-test: ${checked} assertions across ${declared.length} floored batteries.`);
  selfTestReachedVerdict = true;
}

// ── CLI ────────────────────────────────────────────────────────────────────

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = (name) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
  const usage = (why) => { console.error(`wip-branch-reaper: ${why}`); process.exit(2); };
  const summary = (text) => {
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`, { flag: 'a' });
  };
  if (argv.includes('--self-test')) {
    await selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ wip-branch-reaper self-test: selfTest() returned without reaching its verdict, so it proves nothing.');
      process.exit(1);
    }
  } else {
    const repo = flag('--repo') ?? process.env.GITHUB_REPOSITORY ?? '';
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) usage('name the repository with --repo OWNER/NAME or GITHUB_REPOSITORY.');
    if (argv[0] === 'classify') {
      const graceDays = Number(flag('--grace-days') ?? GRACE_DAYS);
      if (!Number.isInteger(graceDays) || graceDays < 1) usage('--grace-days takes a whole number of days, 1 or more.');
      const report = await classify({ api: makeApi(), repo, graceDays });
      if (flag('--out')) writeFileSync(flag('--out'), JSON.stringify(report, null, 2));
      summary(renderClassification(report));
      if (!report.ok) process.exitCode = 1;
    } else if (argv[0] === 'delete') {
      if (!flag('--in')) usage('delete reads the classification with --in FILE.');
      const { ok, reason, list } = readDeletionList(JSON.parse(readFileSync(flag('--in'), 'utf8')));
      if (!ok) usage(`${reason}. Nothing was deleted.`);
      const rows = await deleteListed({ api: makeApi(), repo, list });
      summary(renderDeletion(repo, rows));
      if (rows.some((r) => r.result.startsWith('failed'))) process.exitCode = 1;
    } else usage('say `classify` or `delete`.');
  }
}

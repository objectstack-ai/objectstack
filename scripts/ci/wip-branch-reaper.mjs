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
// backup branch never has a pull request of its own (`.claude/agents/os-dev.md`:
// finished work its work branch cannot take is pushed to `claude/issue-N-wip`),
// so that reaper can never reach one, and no cloud session may delete a ref.
//
// ## What is deletable: all seven, and nothing is guessed
//
//   1. the name is exactly `claude/issue-N-wip`; a longer form is only reported;
//   2. N is a card, and the card is CLOSED;
//   3. a pull request that declares the card (`Part of #N`, or a closing keyword
//      on #N) has MERGED into `main`;
//   4. no OPEN pull request declares the card;
//   5. the branch's last commit is older than the newest such merge;
//   6. the merge and the close are both more than the grace period ago;
//   7. every commit the branch has and `main` has not is a commit of such a merged
//      pull request: the same SHA, or the same author date and subject line, which
//      is what a rebase or a cherry-pick leaves of it.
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
// after the act, and the list is kept as the run's artifact.
// `git push origin SHA:refs/heads/claude/issue-N-wip` restores one while GitHub
// still has the commit. The grace period is the time to object.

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

const DAY_MS = 24 * 60 * 60 * 1000;
const SHA = /^[0-9a-f]{40}$/;

/** Does this pull request body declare card `n`? The two readers the half-state patrol uses, never a third grammar. */
export function declaresCard(body, n) {
  return partOfDeclarationTargets(body).has(String(n)) || closingKeywordTargets(body).has(String(n));
}

const hasLanded = (pull) => Boolean(pull.mergedAt) && pull.base === BASE_REF;

/** What a rebase or a cherry-pick keeps of a commit: its author date and its subject line. */
const rewriteKey = (c) => `${c.commit?.author?.date} ${String(c.commit?.message).split('\n')[0]}`;

/** How many of `commits` are not among `landed`, by SHA or by what a rewrite keeps. Pure. */
export function countStrays(commits, landed) {
  const known = new Set(landed.flatMap((c) => [c.sha, rewriteKey(c)]));
  return commits.filter((c) => !known.has(c.sha) && !known.has(rewriteKey(c))).length;
}

/**
 * The verdict on one `claude/issue-N-wip` branch, from readings already in hand.
 * `card` is `{ state, closedAt, isPull }` or null when it could not be read;
 * `pulls` the pull requests that declare the card, `{ number, state, mergedAt, base }`,
 * or null when the list is not whole; `tipDate` the tip's committer date; `strays`
 * how many commits of the branch neither `main` nor a merged pull request of the
 * card has, or null when that could not be read. Pure.
 *
 * @returns {{ verdict: 'delete'|'keep', reason: string, pr?: number, mergedAt?: string }}
 */
export function judge({ protectedBranch = false, card, pulls, tipDate, strays, now, graceDays = GRACE_DAYS }) {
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
  return countStrays(commits, landed);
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
    // Its commits are read only for a branch every other reading would delete.
    const strays = judge({ ...readings, strays: 0 }).verdict === 'delete' ? await straysOf(api, repo, sha, pulls) : 0;
    rows.push({ branch: branch.name, sha, card: Number(n), tipDate, ...judge({ ...readings, strays }) });
  }
  return { ok: true, graceDays, total: branches.length, rows, others };
}

/** The deletion list, checked again in the job that deletes: one bad entry refuses the whole list. */
export function readDeletionList(report) {
  if (report?.ok !== true || !Array.isArray(report.rows)) return { ok: false, reason: 'the report is not a finished classification' };
  const list = report.rows.filter((r) => r.verdict === 'delete');
  const bad = list.filter((r) => !WIP_BRANCH.test(String(r.branch)) || !SHA.test(String(r.sha)));
  if (bad.length > 0) return { ok: false, reason: `${bad.length} entr(y/ies) are not a \`claude/issue-N-wip\` name with a full SHA` };
  return { ok: true, list };
}

/** Delete the listed branches whose tip is still the one that was judged. */
export async function deleteListed({ api, repo, list, log = console.log }) {
  for (const r of list) log(`will delete ${r.branch} at ${r.sha} (${r.reason})`);
  const rows = [];
  for (const { branch, sha } of list) {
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
    rows.push({ branch, sha, result });
  }
  return rows;
}

const restore = (r) => `\`git push origin ${r.sha}:refs/heads/${r.branch}\``;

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

export function renderDeletion(rows) {
  return [
    '## Backup branches: deletion pass',
    '',
    `${rows.filter((r) => r.result === 'deleted').length} of ${rows.length} deleted. The last column brings one back.`,
    '',
    ...(rows.length ? ['| branch | result | restore |', '|---|---|---|', ...rows.map((r) => `| \`${r.branch}\` | ${r.result} | ${restore(r)} |`), ''] : []),
  ].join('\n');
}

// ── Self-test ──────────────────────────────────────────────────────────────
//
// Offline: one in-memory GitHub. Roster and floor per AGENTS.md "Writing a
// `--self-test`".

const SELF_TEST_BATTERIES = Object.freeze({
  'the verdict: each condition alone keeps the branch': 15,
  'the names': 3,
  'commits no merged pull request has': 5,
  'what declares the card': 5,
  'the sweep over a remote': 8,
  'an unread answer keeps the branch': 8,
  'the deletion': 8,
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
  const GOOD = { card: { state: 'closed', closedAt: '2026-12-10T01:00:00Z', isPull: false }, pulls: [LANDED], tipDate: '2026-12-09T00:00:00Z', strays: 0, now: NOW };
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
    const one = commit('1', '2026-12-01T10:00:00Z', 'fix: a\n\nbody');
    t(B, 'the same SHA has landed', countStrays([one], [one]) === 0);
    t(B, 'so has a cherry-pick: another SHA, the same author date and subject', countStrays([one], [commit('2', '2026-12-01T10:00:00Z', 'fix: a\n\nreworded body')]) === 0);
    t(B, 'the same subject at another time has not', countStrays([one], [commit('2', '2026-12-01T10:00:01Z', 'fix: a')]) === 1);
    t(B, 'nor has another subject at the same time', countStrays([one], [commit('2', '2026-12-01T10:00:00Z', 'fix: b')]) === 1);
    t(B, 'a branch `main` holds whole has none', countStrays([], []) === 0);
  }

  // One remote: card 1 landed, card 2 is open, card 3 landed but only mentioned, one slug form, one work branch.
  const world = (on = () => undefined) => {
    const calls = [];
    const refs = { 'claude/issue-1-wip': sha('a'), 'claude/issue-2-wip': sha('b'), 'claude/issue-3-wip': sha('c'), 'claude/issue-1-more-wip': sha('d'), 'claude/work': sha('e'), main: sha('f') };
    const pull = (number, body) => ({ event: 'cross-referenced', source: { issue: { number, body, pull_request: {}, repository: { full_name: 'o/r' } } } });
    const timelines = {
      1: [pull(7, 'Part of #1'), { event: 'closed' }, { event: 'cross-referenced', source: { issue: { number: 99, body: 'Part of #1' } } }],
      3: [pull(8, 'as #3 did')],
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
    const extra = await look((method, path) => (path.includes('/compare/') ? { status: 200, body: { total_commits: 2, commits: [commit('1', 'd', 'fix: a'), commit('8', 'e', 'wip: not in the pull request')] } } : undefined));
    t(B, 'a commit the pull request never had keeps the branch', extra.report.rows[0].verdict === 'keep' && extra.report.rows[0].reason.endsWith('of the card: 1'));
    t(B, 'a merged pull request that only mentions the card does not count', report.rows[2].reason.startsWith('no pull request'));
    const text = renderClassification(report);
    t(B, 'the summary names the branch, its tip and every reason', [sha('a'), '#7 merged', 'the card is open', 'claude/issue-1-more-wip'].every((s) => text.includes(s)));
  }
  {
    const B = 'an unread answer keeps the branch';
    const failing = (part) => look((method, path) => (path.includes(part) ? { status: 502 } : undefined));
    for (const part of ['issues/1?', 'issues/1/timeline', 'pulls/7?', 'git/commits/', '/compare/', 'pulls/7/commits']) {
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
    const { list } = readDeletionList(JSON.parse(JSON.stringify(report)));
    const said = [];
    const rows = await deleteListed({ api, repo: 'o/r', list, log: (l) => said.push(l) });
    t(B, 'deletes the listed branch and no other', rows.map((r) => r.result).join() === 'deleted' && Object.keys(refs).length === 5 && !refs['claude/issue-1-wip']);
    t(B, 'prints name and SHA before the act', said[0].startsWith('will delete claude/issue-1-wip at aaaa'));
    t(B, 'the summary carries the command that restores it', renderDeletion(rows).includes(`git push origin ${sha('a')}:refs/heads/claude/issue-1-wip`));
    const run = async (on, l = list) => { const w = world(on); return { w, rows: await deleteListed({ api: w.api, repo: 'o/r', list: l, log: () => {} }) }; };
    const moved = await run(undefined, [{ ...list[0], sha: sha('9') }]);
    t(B, 'a branch that moved since is kept', moved.rows[0].result.startsWith('kept') && !moved.w.calls.some((c) => c.startsWith('DELETE')));
    const gone = await run((method, path) => (path.includes('git/ref/') ? { status: 404 } : undefined));
    t(B, 'a branch already gone is no failure', gone.rows[0].result === 'already gone');
    const refused = await run((method) => (method === 'DELETE' ? { status: 403 } : undefined));
    t(B, 'a refused delete is a failure', refused.rows[0].result === 'failed: the delete answered 403');
    const listed = (branch, s) => readDeletionList({ ok: true, rows: [report.rows[0], { verdict: 'delete', branch, sha: s }] }).ok;
    t(B, 'one name outside the class refuses the whole list', !listed('claude/issue-1-more-wip', sha('a')) && !listed('main', sha('a')) && listed('claude/issue-4-wip', sha('a')));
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
      summary(renderDeletion(rows));
      if (rows.some((r) => r.result.startsWith('failed'))) process.exitCode = 1;
    } else usage('say `classify` or `delete`.');
  }
}

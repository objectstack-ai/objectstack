// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/automerge-approval — the `approval` fence on `automerge_enable`, its own module.
 *
 * On a ready pull `automerge_enable` is stored, and the pull enters the merge queue as soon as its required checks are
 * green. The queue guard refuses a Tier H entry that has no authorized approval, but only after the entry is built, and
 * every entry behind it is rebuilt. `label-write.mjs --land` asks before it sends; a stroke from a hand-written actions
 * file did not. The executor judges this fence on its own reads, before the one mutation.
 *
 * ## What it judges
 *
 *   tier      Tier H, read off the pull's own GET and its whole file list (`certainlyTierH`, below).
 *   approval  `landApprovalGate` (`label-write.land-approval.mjs`), the gate `--land` asks, ⛔ never a second copy: the
 *             pull's reviews through the queue guard's `authorizedApprovalVerdict`, the function `pr_enqueue_front` reads
 *             an approval with; and only when that is not `approved`, its timeline through the guard's
 *             `standingEnqueueFromTimeline`. Either record is what the queue guard admits the entry on.
 *
 * An approval on an OLDER head counts, as it does for the queue guard and for `--land`: AGENTS.md Prime Directive 14
 * spends the maintainer's word once per pull, later pushes included. ⛔ Not `pr_enqueue_front`'s SIZE lift, which asks
 * for the current head because the jump goes past every other entry.
 *
 * FAIL CLOSED: a pull, a file list, a review list or a timeline that does not read is a refusal, and so is a file list
 * whose length is not the pull's own `changed_files`. Nothing is sent.
 *
 * ## What it does not judge
 *
 * Three register rows and one exception can clear a governed path without an approver, on facts this process does not
 * hold: a workflow's text at two commits, a skills or ADR file's full diff and modes, a changeset's text, the review
 * record, and a recompute of a generated file. `certainlyTierH` gives each of them its most lenient value. A pull that is
 * Tier H even so is judged; a pull that is not is let through with a note, and the queue guard, which reads all of them,
 * stays its fence. Refusing it here would stop every Tier S landing. The size line and a declared narrowing are not read
 * either, as `--land` does not read them.
 */

import {
  classifyWorkflowChange,
  generatedExceptionFor,
  generatorCoEditProvenance,
  GOVERNED_TIER_H,
  GOVERNED_TIER_S,
  LOW_RISK_CHANGESET_PATH,
  LOW_RISK_RECORD_STAGE,
  pullCatalogStatuses,
  pullLowRiskReading,
  pullPathsFrom,
  pullTruncationReason,
  repoIdForSlug,
  RULE_CHANGE_RECORD_LEG_DEFERRED,
  testVerdict,
  WORKFLOWS_PREFIX,
} from '../check-governed-merges.mjs';
import { authorizedApprovalVerdict, makeReviewReader, makeTimelineReader, standingEnqueueFromTimeline } from '../check-governed-queue-guard.mjs';
import { landApprovalGate } from '../label-write.land-approval.mjs';

/** The lenient values: a clean skills changeset, and an ADR diff that adds one plain note after the last section. */
const LENIENT_CHANGESET = "---\n'@objectstack/skills': patch\n---\n\nClause-②: no\nMetadata-protocol: none\n";
const LENIENT_ADR_DIFF = 'diff --git a/n.md b/n.md\n@@ -1,5 +1,9 @@\n # Title\n \n ## Decision\n \n Text.\n+\n+## Addendum\n+\n+A plain note.\n';
const LENIENT_MODE = '100644';
/** The file statuses that make a workflow file new or gone, which the classifier reads as Tier H. */
const MOVED = Object.freeze(['added', 'removed', 'renamed']);

/**
 * Is this pull Tier H whatever the unread facts say (header)? Pure. `files` is the pull's whole file list, `pull` its
 * own GET, `repoId` the register's id. Answers the Tier H slice of the register, or `[]`: not governed, Tier S, or a
 * tier that rests on a fact not read here. ⛔ The tier is the register's own `testVerdict`; only its inputs are chosen.
 */
export function certainlyTierH({ files, pull, repoId }) {
  const { paths } = pullPathsFrom(files);
  const statuses = pullCatalogStatuses(files);
  const regenerated = (path) => {
    const entry = generatedExceptionFor(path);
    return entry !== null && generatorCoEditProvenance(paths, entry) === null;
  };
  const workflows = statuses.filter((f) => f.path.startsWith(WORKFLOWS_PREFIX));
  const { matched } = testVerdict(paths.filter((path) => !regenerated(path)), {
    repo: repoId,
    workflowDiff: { measured: true, reason: null, files: workflows.map(({ path, status }) => classifyWorkflowChange({ path, base: MOVED.includes(status) ? null : '', head: '' })) },
    lowRisk: {
      ...pullLowRiskReading(pull, paths, {
        timeline: { measured: true, reason: null, events: [] },
        changesets: { measured: true, reason: null, files: paths.filter((path) => LOW_RISK_CHANGESET_PATH.test(path)).map((path) => ({ path, text: LENIENT_CHANGESET })) },
        catalogFiles: { measured: true, reason: null, files: statuses.map((f) => ({ ...f, oldMode: LENIENT_MODE, mode: LENIENT_MODE, patch: LENIENT_ADR_DIFF })) },
      }),
      recordLeg: RULE_CHANGE_RECORD_LEG_DEFERRED,
    },
  });
  return matched.filter((s) => s.tier !== GOVERNED_TIER_S && s.lowRiskVerdict?.recordStage !== LOW_RISK_RECORD_STAGE.pending);
}

/**
 * The fence (header). `get(path)` is the executor's own GET, `readFiles()` its whole-list walk (`{ files }` or
 * `{ fail }`); `api`, `token` and `fetchImpl` feed the queue guard's own review and timeline readers. Answers
 * `{ fail }`, the sentence the row prints with nothing sent, or `{ note }`, what was read. Never throws on a status.
 */
export async function automergeApprovalPreflight({ repo, pull: number, api, token, fetchImpl = globalThis.fetch, get, readFiles }) {
  const repoId = repoIdForSlug(repo);
  if (repoId === null) return { note: `approval fence not judged: ${repo} is outside the governed register` };
  const unjudged = (what) => ({ fail: `${what}, so its \`approval\` fence was not judged — nothing sent` });
  const p = await get(`/repos/${repo}/pulls/${number}`);
  if (p.status !== 200 || !p.json || typeof p.json !== 'object') return unjudged(`${p.call} -> HTTP ${p.status}${p.detail ? ` (${p.detail})` : ''}: pull #${number} could not be read`);
  const read = await readFiles();
  if (read.fail) return unjudged(`pull #${number}'s whole file list could not be read (HTTP ${read.fail.status})`);
  const short = pullTruncationReason({ collected: read.files.length, changedFiles: p.json.changed_files, pages: read.pages });
  if (short) return unjudged(`pull #${number}'s file list is not proven whole: ${short}`);
  const matched = certainlyTierH({ files: read.files, pull: p.json, repoId });
  if (matched.length === 0) return { note: `approval fence: #${number} is not Tier H on what the relay reads — the queue guard judges the rest` };
  const reader = { apiUrl: api, slug: repo, token, fetchImpl };
  const rowsOf = async (readRows) => {
    try {
      return { rows: await readRows(number) };
    } catch (error) {
      return { unread: String(error?.message ?? error).split('\n')[0] };
    }
  };
  const gate = await landApprovalGate({
    repo,
    issue: number,
    headSha: p.json.head?.sha ?? null,
    tierReading: async () => ({ json: { governed: true, tier: GOVERNED_TIER_H, matched } }),
    readReviews: () => rowsOf(makeReviewReader(reader)),
    readTimeline: () => rowsOf(makeTimelineReader(reader)),
    approvalVerdict: authorizedApprovalVerdict,
    standingVerdict: standingEnqueueFromTimeline,
  });
  if (gate.unread) return unjudged(`pull #${number} is ${gate.tier}, and ${gate.why}`);
  if (!gate.ok) return { fail: `REFUSED at the relay's fence on pull #${number}, nothing sent — fence \`approval\`: the relay read ${JSON.stringify(`${gate.tier}: ${gate.why}`)}, and it arms a Tier H pull only on an authorized approval, or on an authorized enqueue that still stands. To clear: ${gate.clear}` };
  return { note: `approval fence: ${gate.tier}, ${gate.basis === 'approval' ? 'an authorized approval is on record' : 'an authorized enqueue stands'} (${gate.by.join(', ')})` };
}

// ---------------------------------------------------------------------------
// Self-test battery — run by `execute.mjs --self-test` on its own faked platform.
// ---------------------------------------------------------------------------

export const AUTOMERGE_APPROVAL_BATTERY = Object.freeze({
  name: "automerge_enable's approval fence: the pull and its whole file list read before the ONE mutation; a Tier H pull with no authorized approval and no standing authorized enqueue refused with the mutation not sent, one with either record armed, an approval on an older head included; an ungoverned pull armed with no review read; a tier that rests on a fact the relay does not read let through with a note; an unread pull, file list, review list or timeline refused",
  cases: 14,
});

/**
 * @param {{ t: Function, battery: Function, run: Function, writes: Function, base: Function, allowed: object, repo: string,
 *   approver: string, EXIT_OK: number, EXIT_ACTION_FAILED: number }} ctx — `run(payload, answers)` is the executor's own
 *   harness (`executeFleetWrite` on a faked platform keyed by `METHOD pathname`).
 */
export async function automergeApprovalBattery({ t, battery, run, writes, base, allowed, repo, approver, EXIT_OK, EXIT_ACTION_FAILED }) {
  battery(AUTOMERGE_APPROVAL_BATTERY.name);
  const PULL = 4148;
  const HEAD = 'c'.repeat(40);
  const OLDER = 'd'.repeat(40);
  const GET = `GET /repos/${repo}/pulls/${PULL}`;
  const FILES = `${GET}/files`;
  const REVIEWS = `${GET}/reviews`;
  const TIMELINE = `GET /repos/${repo}/issues/${PULL}/timeline`;
  const ok = (json) => ({ status: 200, json });
  const modified = (...paths) => paths.map((filename) => ({ filename, status: 'modified' }));
  const pullOf = (body = '', changed_files = 1) => ({ number: PULL, node_id: 'PR_fixture', changed_files, body, labels: [], head: { sha: HEAD, repo: { full_name: repo } }, base: { repo: { full_name: repo } } });
  const review = (login, state = 'APPROVED', commit_id = HEAD) => ({ user: { login }, state, commit_id });
  const tierH = {
    ...allowed,
    [GET]: ok(pullOf()),
    [FILES]: ok(modified('AGENTS.md')),
    [REVIEWS]: ok([]),
    [TIMELINE]: ok([]),
    'POST /graphql': ok({ data: { enablePullRequestAutoMerge: { pullRequest: { number: PULL, autoMergeRequest: { mergeMethod: 'SQUASH' }, isInMergeQueue: false } } } }),
  };
  const arm = (patch = {}) => run(base([{ op: 'automerge_enable', pull: PULL }]), { ...tierH, ...patch });
  const read = (r) => [r.exit, writes(r.seen).length, r.rows[0]?.status];
  const REFUSED = [EXIT_ACTION_FAILED, 0, 'not sent'];
  const ARMED = [EXIT_OK, 1, 200];

  const bare = await arm();
  t('⛔ Tier H with no approval: FAILED, the mutation NOT SENT', read(bare), REFUSED);
  const said = bare.rows[0]?.result ?? '';
  t("…in the relay's own refusal words, naming the fence and the surface hit", [said.includes(`REFUSED at the relay's fence on pull #${PULL}, nothing sent`), said.includes('fence `approval`'), said.includes('`AGENTS.md`')], [true, true, true], said);
  const approved = await arm({ [REVIEWS]: ok([review(approver)]) });
  t('⭐ Tier H with an authorized approval on the current head is armed', read(approved), ARMED);
  t('…read before the mutation, the timeline never asked', [approved.seen.findIndex((s) => s.call === REVIEWS) < approved.seen.findIndex((s) => s.call === 'POST /graphql'), approved.seen.some((s) => s.call === TIMELINE)], [true, false]);
  t('⭐ an authorized approval on an OLDER head still counts: the word is spent once per pull, later pushes included', read(await arm({ [REVIEWS]: ok([review(approver, 'APPROVED', OLDER)]) })), ARMED);
  const spent = [];
  for (const rows of [[review('a-seat')], [review(approver), review(approver, 'CHANGES_REQUESTED')], [review(approver, 'DISMISSED')]]) spent.push(read(await arm({ [REVIEWS]: ok(rows) })));
  t('⛔ an approval by another account, one its author replaced with a request for changes, and a dismissed one are no approval', spent, [REFUSED, REFUSED, REFUSED]);
  const click = { event: 'added_to_merge_queue', actor: { login: approver }, created_at: '2026-12-01T00:00:00Z' };
  t('an earlier enqueue by an authorized account that nothing voids is a record too, as the queue guard reads it', [read(await arm({ [TIMELINE]: ok([click]) })), read(await arm({ [TIMELINE]: ok([{ ...click, actor: { login: 'a-seat' } }]) }))], [ARMED, REFUSED]);
  const plain = await arm({ [FILES]: ok(modified('packages/x/a.ts')) });
  t('an ungoverned pull is armed, and no review is read', [read(plain), plain.seen.some((s) => s.call === REVIEWS || s.call === TIMELINE)], [ARMED, false]);
  const unread = [];
  for (const [call, answer] of [[GET, { status: 502, json: {} }], [FILES, { status: 503, json: {} }], [FILES, ok({ message: 'no list' })], [FILES, ok([])], [REVIEWS, { status: 500, json: {} }], [REVIEWS, { throws: 'ECONNRESET' }], [TIMELINE, { status: 403, json: {} }]]) unread.push(await arm({ [call]: answer }));
  t('⛔ fail closed: an unread pull, file list, review list or timeline, and a file list shorter than the pull reports, send nothing', unread.map(read), unread.map(() => REFUSED));
  t('…and each says the fence was not judged', unread.filter((r) => !r.rows[0]?.result.includes('`approval` fence was not judged — nothing sent')).map((r) => r.rows[0]?.result), []);
  const pair = await run(base([{ op: 'pr_ready', pull: PULL }, { op: 'automerge_enable', pull: PULL }]), { ...tierH, 'POST /graphql': ok({ data: { markPullRequestReadyForReview: { pullRequest: { number: PULL, isDraft: false } } } }) });
  t('⛔ in a landing pair the flip lands and the arming stops', pair.rows.map((r) => [r.op, r.status]), [['pr_ready', 200], ['automerge_enable', 'not sent']]);

  const tierOf = (files, body = '', repoId = 'objectstack') => certainlyTierH({ files, pull: pullOf(body), repoId }).map((s) => s.glob);
  const CLEAN = 'Clause-②: no\nMetadata-protocol: none\n';
  const seat = await arm({ [GET]: ok(pullOf('Rule-change: none\n')), [FILES]: ok(modified('.claude/skills/x/SKILL.md')) });
  t('⭐ a Tier S pull is armed with no approval, and the log says the queue guard judges the rest', [read(seat), seat.logs.some((l) => l.includes('the queue guard judges the rest'))], [ARMED, true]);
  t('let through: a tier that rests on a fact the relay does not read', [
    tierOf(modified('.claude/agents/x.md'), 'Rule-change: none\n'),
    tierOf(modified('.github/workflows/ci.yml')),
    tierOf(modified('docs/adr/0001-x.md'), CLEAN),
    tierOf([...modified('skills/x/SKILL.md'), { filename: '.changeset/a.md', status: 'added' }], CLEAN),
    tierOf(modified('packages/spec/src/a.ts', 'skills/x/references/_index.md')),
  ], [[], [], [], [], []]);
  t('⛔ Tier H whatever those facts say', [
    tierOf(modified('.claude/agents/x.md'), 'Rule-change: yes\n'),
    tierOf(modified('.claude/agents/x.md')),
    tierOf(modified('.claude/hooks/x.sh'), 'Rule-change: none\n'),
    tierOf(modified('.github/workflows/release.yml')),
    tierOf([{ filename: '.github/workflows/new.yml', status: 'added' }]),
    tierOf([{ filename: 'docs/adr/0002-new.md', status: 'added' }], CLEAN),
    tierOf(modified('docs/adr/0001-x.md', 'packages/x/a.ts'), CLEAN),
    tierOf([{ filename: 'docs/AGENTS.md', previous_filename: 'AGENTS.md', status: 'renamed' }]),
    tierOf(modified('.claude/agents/x.md'), 'Rule-change: none\n', 'hotcrm'),
  ], [['.claude/**'], ['.claude/**'], ['.claude/**'], ['.github/workflows/**'], ['.github/workflows/**'], ['docs/adr/**'], ['docs/adr/**'], ['AGENTS.md'], ['.claude/**']]);
}

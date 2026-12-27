// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/automerge-approval — the `release` and `approval` fences on `automerge_enable`, their own module.
 *
 * On a ready pull `automerge_enable` is stored, and the pull enters the merge queue as soon as its required checks are
 * green. The queue guard refuses a Tier H entry that has no authorized approval, but only after the entry is built, and
 * every entry behind it is rebuilt. `label-write.mjs --land` asks before it sends; a stroke from a hand-written actions
 * file did not. The executor judges both fences on its own reads, before the one mutation.
 *
 * ## What it judges
 *
 *   release   the Version Packages pull is never armed, whatever approvals it carries: its merge is the release
 *             (AGENTS.md Prime Directive 15). `RELEASE_FENCE` (`ops.mjs`), the check `pr_enqueue_front` makes, on the
 *             pull's own GET, in every repository.
 *   tier      Tier H, read off the pull's own GET and its whole file list (`certainlyTierH`, below), in the repository
 *             that GET names as the pull's base. One outside the governed register has no tier and is armed with a note.
 *   approval  `landApprovalGate` (`label-write.land-approval.mjs`), the gate `--land` asks, ⛔ never a second copy: the
 *             pull's reviews through the queue guard's `authorizedApprovalVerdict`, the function `pr_enqueue_front` reads
 *             an approval with; and only when that is not `approved`, its timeline through the guard's
 *             `standingEnqueueFromTimeline`. Either record is what the queue guard admits the entry on.
 *
 * An approval on an OLDER head counts, as it does for the queue guard and for `--land`: AGENTS.md Prime Directive 14
 * spends the maintainer's word once per pull, later pushes included. ⛔ Not `pr_enqueue_front`'s SIZE lift, which asks
 * for the current head because the jump goes past every other entry.
 *
 *   copies    in an application repository, whether the pull's skill folders are the published ones: `readPublishedCopies`
 *             (`check-governed-merges.mjs`), the reading `--pr` prints. Asked only when the pull is Tier H without it. A
 *             file of a folder it shows to be a copy is off the slice; a reading that fails leaves the file on it. A
 *             pull cleared this way answers `expectedHeadSha`, the head the files were read at, and the mutation carries it.
 *
 * FAIL CLOSED: a pull, a file list, a review list or a timeline that does not read is a refusal, and so is a pull that
 * names no head ref or no base repository, and a file list whose length is not the pull's own `changed_files`. Nothing
 * is sent.
 *
 * ## What it does not judge
 *
 * Three register rows and one exception can clear a governed path without an approver, on facts this process does not
 * hold: a workflow's text at two commits, a skills or ADR file's full diff and modes, a changeset's text, the review
 * record, and a recompute of a generated file. `certainlyTierH` gives each of them its most lenient value. A pull that is
 * Tier H even so is judged; a pull that is not is let through with a note, and the queue guard, which reads all of them,
 * stays its fence. Refusing it here would stop every Tier S landing. The size line and a declared narrowing are not read
 * either, as `--land` does not read them.
 *
 * A file's status IS read, off the file list. A workflow file that is `added`, `copied`, `removed` or `renamed` is Tier H.
 * One with any other status, `changed` included, is read as `modified`: its tier rests on its text, above.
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
  PUBLISHED_COPY_CASES,
  PUBLISHED_COPY_COMPANIONS,
  publishedCopyFixture,
  goneAtHeadFrom,
  readPublishedCopies,
  repoIdForSlug,
  RULE_CHANGE_RECORD_LEG_DEFERRED,
  testVerdict,
  WORKFLOWS_PREFIX,
} from '../check-governed-merges.mjs';
import { authorizedApprovalVerdict, makeReviewReader, makeTimelineReader, standingEnqueueFromTimeline } from '../check-governed-queue-guard.mjs';
import { landApprovalGate } from '../label-write.land-approval.mjs';
import { RELEASE_FENCE } from './ops.mjs';

/** The lenient values: a clean skills changeset, and an ADR diff that adds one plain note after the last section. */
const LENIENT_CHANGESET = "---\n'@objectstack/skills': patch\n---\n\nClause-②: no\nMetadata-protocol: none\n";
const LENIENT_ADR_DIFF = 'diff --git a/n.md b/n.md\n@@ -1,5 +1,9 @@\n # Title\n \n ## Decision\n \n Text.\n+\n+## Addendum\n+\n+A plain note.\n';
const LENIENT_MODE = '100644';
/** The file statuses that make a workflow file new or gone, which the classifier reads as Tier H. */
const MOVED = Object.freeze(['added', 'copied', 'removed', 'renamed']);

/**
 * Is this pull Tier H whatever the unread facts say (header)? Pure. `files` is the pull's whole file list, `pull` its
 * own GET, `repoId` the register's id. Answers the Tier H slice of the register, or `[]`: not governed, Tier S, or a
 * tier that rests on a fact not read here. ⛔ The tier is the register's own `testVerdict`; only its inputs are chosen.
 * `copies` is the published-copy reading, when it was taken.
 */
export function certainlyTierH({ files, pull, repoId, copies = new Map() }) {
  const { paths } = pullPathsFrom(files);
  const statuses = pullCatalogStatuses(files);
  const regenerated = (path) => {
    const entry = generatedExceptionFor(path);
    return entry !== null && generatorCoEditProvenance(paths, entry) === null;
  };
  const workflows = statuses.filter((f) => f.path.startsWith(WORKFLOWS_PREFIX));
  const { matched } = testVerdict(paths.filter((path) => !regenerated(path) && copies.get(path)?.pureRegeneration !== true), {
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
 * The fences (header). `get(path)` is the executor's own GET, `readFiles()` its whole-list walk (`{ files }` or
 * `{ fail: { why } }`); `api`, `token` and `fetchImpl` feed the queue guard's own review and timeline readers. Answers
 * `{ fail }`, the sentence the row prints with nothing sent, or `{ note }`, what was read. Never throws on a status.
 */
export async function automergeApprovalPreflight({ repo, pull: number, api, token, fetchImpl = globalThis.fetch, get, readFiles }) {
  const refused = (fence, got, clear) => ({ fail: `REFUSED at the relay's fence on pull #${number}, nothing sent — fence \`${fence}\`: the relay read ${JSON.stringify(got)}, and it arms ${clear}` });
  const unjudged = (what) => ({ fail: `${what}, so its \`approval\` fence was not judged — nothing sent` });
  const p = await get(`/repos/${repo}/pulls/${number}`);
  if (p.status !== 200 || !p.json || typeof p.json !== 'object') return unjudged(`${p.call} -> HTTP ${p.status}${p.detail ? ` (${p.detail})` : ''}: pull #${number} could not be read`);
  if (!RELEASE_FENCE.holds({ pull: p.json })) return refused(RELEASE_FENCE.fence, RELEASE_FENCE.reads({ pull: p.json }), `only ${RELEASE_FENCE.wants}. No approval clears it: a release is the maintainer's own act`);
  const baseRepo = p.json.base?.repo?.full_name;
  if (typeof baseRepo !== 'string' || baseRepo === '') return unjudged(`pull #${number}'s base repository could not be read`);
  const repoId = repoIdForSlug(baseRepo);
  if (repoId === null) return { note: `approval fence not judged: ${baseRepo} is outside the governed register` };
  const read = await readFiles();
  if (read.fail) return unjudged(read.fail.why);
  const short = pullTruncationReason({ collected: read.files.length, changedFiles: p.json.changed_files, pages: read.pages });
  if (short) return unjudged(`pull #${number}'s file list is not proven whole: ${short}`);
  let matched = certainlyTierH({ files: read.files, pull: p.json, repoId });
  let kept = '';
  if (matched.length > 0) {
    const readJson = async (path) => {
      const r = await get(path);
      return r.status === 200 ? { ok: true, body: r.json } : { ok: false, reason: `HTTP ${r.status}` };
    };
    const copies = await readPublishedCopies({ repo: repoId, slug: baseRepo, pull: p.json, paths: matched.flatMap((s) => s.files), gone: goneAtHeadFrom(read.files), readJson, fetchImpl });
    matched = certainlyTierH({ files: read.files, pull: p.json, repoId, copies });
    if (matched.length === 0) return { expectedHeadSha: p.json.head.sha, note: `approval fence: the ${copies.size} skill file(s) of #${number} are in folders that are the published ones, byte for byte, at ${p.json.head.sha.slice(0, 10)} — no approval is owed` };
    const [path, first] = [...copies].find(([, c]) => !c.pureRegeneration) ?? [];
    if (first) kept = `; \`${path}\` is not a published copy: ${first.reason}`;
  }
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
  if (!gate.ok) return refused('approval', `${gate.tier}: ${gate.why}${kept}`, `a Tier H pull only on an authorized approval, or on an authorized enqueue that still stands. To clear: ${gate.clear}`);
  return { note: `approval fence: ${gate.tier}, ${gate.basis === 'approval' ? 'an authorized approval is on record' : 'an authorized enqueue stands'} (${gate.by.join(', ')})` };
}

// ---------------------------------------------------------------------------
// Self-test battery — run by `execute.mjs --self-test` on its own faked platform.
// ---------------------------------------------------------------------------

export const AUTOMERGE_APPROVAL_BATTERY = Object.freeze({
  name: "automerge_enable's release and approval fences: the Version Packages pull never armed, approved or not; the pull and its whole file list read before the ONE mutation; a Tier H pull with no authorized approval and no standing authorized enqueue refused with the mutation not sent, one with either record armed, an approval on an older head included; an ungoverned pull armed with no review read; a tier that rests on a fact the relay does not read let through with a note; an unread pull, file list, review list or timeline refused; a repository outside the register armed with a note; an application repository's sync of the published skills armed at the head that was read, and every planted case that is no copy refused by name",
  cases: 24,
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
  const pullOf = (body = '', changed_files = 1) => ({ number: PULL, node_id: 'PR_fixture', title: 'fix: a thing', changed_files, body, labels: [], head: { sha: HEAD, ref: 'claude/issue-1-x', repo: { full_name: repo } }, base: { repo: { full_name: repo } } });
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

  const RELEASE = [{ head: { ...pullOf().head, ref: 'changeset-release/main' } }, { title: 'chore: version packages (next)' }];
  const releases = [];
  for (const patch of RELEASE) for (const files of [modified('packages/x/a.ts'), modified('AGENTS.md')]) releases.push(await arm({ [GET]: ok({ ...pullOf(), ...patch }), [FILES]: ok(files), [REVIEWS]: ok([review(approver)]) }));
  t('⛔ the Version Packages pull, by its head or by its title, is never armed, an authorized approval or no', releases.map(read), releases.map(() => REFUSED));
  t('…refused by the fence `release`, before anything but the pull is read', releases.filter((r) => !r.rows[0]?.result.includes('nothing sent — fence `release`: the relay read') || r.seen.some((s) => s.call === FILES || s.call === REVIEWS)).map((r) => r.rows[0]?.result), []);
  const elsewhere = (full_name) => ({ ...pullOf(), base: { repo: { full_name } } });
  const OUTSIDE = 'objectstack-ai/not-a-governed-repo';
  const outside = await arm({ [GET]: ok(elsewhere(OUTSIDE)) });
  t('a pull of a repository outside the register is armed with no file or review read, and the log says why', [read(outside), outside.seen.some((s) => s.call === FILES || s.call === REVIEWS), outside.logs.some((l) => l.includes(`approval fence not judged: ${OUTSIDE} is outside the governed register`))], [ARMED, false, true]);
  t('⛔ …but never its Version Packages pull', read(await arm({ [GET]: ok({ ...elsewhere(OUTSIDE), ...RELEASE[0] }), [FILES]: ok(modified('packages/x/a.ts')) })), REFUSED);
  const asked = await run({ ...base([{ op: 'automerge_enable', pull: PULL }]), repo: OUTSIDE }, Object.fromEntries(Object.entries(tierH).map(([call, answer]) => [call.replace(`/repos/${repo}/`, `/repos/${OUTSIDE}/`), answer])));
  t("⛔ the register is asked about the base repository the pull's own answer names", read(asked), REFUSED);

  const plain = await arm({ [FILES]: ok(modified('packages/x/a.ts')) });
  t('an ungoverned pull is armed, and no review is read', [read(plain), plain.seen.some((s) => s.call === REVIEWS || s.call === TIMELINE)], [ARMED, false]);
  const unread = [];
  for (const [call, answer] of [[GET, { status: 502, json: {} }], [GET, ok({ ...pullOf(), base: {} })], [FILES, { status: 503, json: {} }], [FILES, ok({ message: 'no list' })], [FILES, ok([])], [REVIEWS, { status: 500, json: {} }], [REVIEWS, { throws: 'ECONNRESET' }], [TIMELINE, { status: 403, json: {} }]]) unread.push(await arm({ [call]: answer }));
  t('⛔ fail closed: an unread pull, file list, review list or timeline, a pull that names no base repository, and a file list shorter than the pull reports, send nothing', unread.map(read), unread.map(() => REFUSED));
  t('…and each says the fence was not judged', unread.filter((r) => !r.rows[0]?.result.includes('`approval` fence was not judged — nothing sent')).map((r) => r.rows[0]?.result), []);
  const HUGE = Array.from({ length: 100 }, (_, i) => ({ filename: `packages/x/${i}.ts`, status: 'modified' }));
  const capped = await arm({ [FILES]: ok(HUGE) });
  t('⛔ …and so does a file list with more pages than the walk reads, which the sentence names', [read(capped), capped.rows[0]?.result.includes('-page cap')], [REFUSED, true], capped.rows[0]?.result);
  const pair = await run(base([{ op: 'pr_ready', pull: PULL }, { op: 'automerge_enable', pull: PULL }]), { ...tierH, 'POST /graphql': ok({ data: { markPullRequestReadyForReview: { pullRequest: { number: PULL, isDraft: false } } } }) });
  t('⛔ in a landing pair the flip lands and the arming stops', pair.rows.map((r) => [r.op, r.status]), [['pr_ready', 200], ['automerge_enable', 'not sent']]);

  const tierOf = (files, body = '', repoId = 'objectstack') => certainlyTierH({ files, pull: pullOf(body), repoId }).map((s) => s.glob);
  const CLEAN = 'Clause-②: no\nMetadata-protocol: none\n';
  const seat = await arm({ [GET]: ok(pullOf('Rule-change: none\n')), [FILES]: ok(modified('.claude/skills/x/SKILL.md')) });
  t('⭐ a Tier S pull is armed with no approval, and the log says the queue guard judges the rest', [read(seat), seat.logs.some((l) => l.includes('the queue guard judges the rest'))], [ARMED, true]);
  t('let through: a tier that rests on a fact the relay does not read', [
    tierOf(modified('.claude/agents/x.md'), 'Rule-change: none\n'),
    tierOf(modified('.github/workflows/ci.yml')),
    tierOf([{ filename: '.github/workflows/ci.yml', status: 'changed' }]),
    tierOf(modified('docs/adr/0001-x.md'), CLEAN),
    tierOf([...modified('skills/x/SKILL.md'), { filename: '.changeset/a.md', status: 'added' }], CLEAN),
    tierOf(modified('packages/spec/src/a.ts', 'skills/x/references/_index.md')),
  ], [[], [], [], [], [], []]);
  t('⛔ Tier H whatever those facts say', [
    tierOf(modified('.claude/agents/x.md'), 'Rule-change: yes\n'),
    tierOf(modified('.claude/agents/x.md')),
    tierOf(modified('.claude/hooks/x.sh'), 'Rule-change: none\n'),
    tierOf(modified('.github/workflows/release.yml')),
    tierOf([{ filename: '.github/workflows/new.yml', status: 'added' }]),
    tierOf([{ filename: '.github/workflows/copy.yml', previous_filename: '.github/workflows/ci.yml', status: 'copied' }]),
    tierOf([{ filename: 'docs/adr/0002-new.md', status: 'added' }], CLEAN),
    tierOf(modified('docs/adr/0001-x.md', 'packages/x/a.ts'), CLEAN),
    tierOf([{ filename: 'docs/AGENTS.md', previous_filename: 'AGENTS.md', status: 'renamed' }]),
    tierOf(modified('.claude/agents/x.md'), 'Rule-change: none\n', 'hotcrm'),
  ], [['.claude/**'], ['.claude/**'], ['.claude/**'], ['.github/workflows/**'], ['.github/workflows/**'], ['.github/workflows/**'], ['docs/adr/**'], ['docs/adr/**'], ['AGENTS.md'], ['.claude/**']]);

  // The published copy (#46086): the table `check-governed-merges.mjs --self-test` holds `--pr` to, at this door.
  const copyArm = async (plant) => {
    const f = publishedCopyFixture(plant);
    const at = (call) => call.replace(`/repos/${repo}/`, `/repos/${f.slug}/`);
    const answers = Object.fromEntries(Object.entries({ ...tierH, ...f.answers, [`GET /repos/${f.slug}/pulls/${f.number}/reviews`]: ok([]), [`GET /repos/${f.slug}/issues/${f.number}/timeline`]: ok([]) }).map(([call, answer]) => [at(call), answer]));
    return { f, r: await run({ ...base([{ op: 'automerge_enable', pull: f.number }]), repo: f.slug }, answers) };
  };
  const sent = (r) => r.seen.find((s) => s.call === 'POST /graphql')?.body?.variables;
  const wrong = [];
  for (const [what, plant, reason] of PUBLISHED_COPY_CASES) {
    const { f, r } = await copyArm(plant);
    const said = r.rows[0]?.result ?? '';
    const held = reason === null
      ? JSON.stringify([read(r), sent(r)?.head]) === JSON.stringify([ARMED, f.headSha])
      : JSON.stringify(read(r)) === JSON.stringify(REFUSED) && said.includes('nothing sent — fence `approval`') && said.includes(JSON.stringify(reason).slice(1, -1)); // the fence quotes what it read
    if (!held) wrong.push([what, read(r), said]);
  }
  t("⭐ every planted case has the answer `--pr` gives it: a published copy is armed at the head that was read, anything else is refused with the file's own reason", wrong, []);
  const beside = [];
  for (const [what, file] of PUBLISHED_COPY_COMPANIONS) {
    const { r } = await copyArm((s) => s.files.push(file));
    if (JSON.stringify(read(r)) !== JSON.stringify(REFUSED)) beside.push([what, read(r)]);
  }
  t('⛔ another governed path beside an exact sync keeps the pull', beside, []);
  const synced = await copyArm(() => {});
  t('…a cleared pull is armed with no review read, and the registry is never shown the token', [synced.r.seen.some((s) => /\/(?:reviews|timeline)$/.test(s.call)), synced.r.seen.filter((s) => s.call.startsWith('GET /@objectstack')).map((s) => s.auth)], [false, ['', '']]);
  t('…and a pull cleared on no file reading names no head, as before', [Object.keys(sent(plain)), Object.keys(sent(approved))], [['id'], ['id']]);
}

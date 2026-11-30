// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * land-dogfood-lane — what `label-write.mjs --land` reads to judge a breaking or narrowing pull: the conclusion of the
 * opt-in dogfood lane on the pull's head, and whether the pull edits that lane. Nothing else lives here; the markers
 * that put a pull under the gate, the gate's place in the fold and its refusal line stay in `label-write.mjs`
 * (`landDogfoodGate`), which calls this file. It has no CLI: `node scripts/pm/label-write.mjs --self-test` drives every
 * function below against its fake board.
 *
 * ## The contract it reads (maintainer ruling 7269391948, letter D, 「云端流水线代跑」)
 *
 * A breaking change, once labelled, has the real-app regression run by a CI runner, and the landing door reads that
 * result. The runner is `.github/workflows/dogfood-optin.yml`, whose header is the authority on the lane; the three
 * literals below are that header's "What the door reads" table, and a rename there is a rename here, in one pull:
 *
 *   label    `needs:dogfood-battery` — the owning seat hangs it by hand on the head it means to land.
 *   check    `Dogfood battery (opt-in)` — the lane's aggregate job. `success` means all three shards ran on this head
 *            and each one attested that every step was green.
 *
 * ## Two questions, both fail-closed
 *
 *   edits    does the pull's own file list change the lane's workflow? A `pull_request` run takes its workflow from the
 *            pull's own merge commit, so a pull that edits the lane publishes whatever that edit says under the lane's
 *            name: it cannot certify itself. Asked FIRST, of every page of `GET /pulls/{n}/files`, by `filename` and
 *            by `previous_filename` (a rename away is a change). A listing shorter than the pull's own `changed_files`
 *            is TRUNCATED and refuses: a file the door has not seen is not known to be another file.
 *   success  is there a COMPLETED check run of that name, by GitHub Actions, with conclusion `success`, on the head
 *            sha? ⛔ Never "what does the newest run say": every `pull_request` event starts a run, and a run whose
 *            label guard says no (an unrelated label added later) publishes the same name as `skipped` on the same
 *            head. Any success on the head is the proof; no success on it — none at all, only skipped, a failure, a
 *            cancelled run, one still in progress, a success on an OLDER head — is a refusal that says to add the
 *            label and wait. `filter=all` is asked for, so a re-run's earlier attempts are listed too.
 *
 * A read the platform did not answer (`doCall`'s verdict other than `ok`) comes back `unread: true`: the fold exits 3
 * on it (PREREQUISITE, NOT MEASURED), never 2. Every other miss is a judged refusal.
 */

/** The label that starts the lane on a pull (the workflow's two-limb guard reads this literal). */
export const DOGFOOD_LANE_LABEL = 'needs:dogfood-battery';
/** The aggregate check run the door reads, by name, on the head sha. ⛔ Not a shard's name, and not the required `Dogfood Regression Gate`. */
export const DOGFOOD_LANE_CHECK = 'Dogfood battery (opt-in)';
/** The lane's workflow file: a pull whose file list changes it may not be certified by it. */
export const DOGFOOD_LANE_WORKFLOW = '.github/workflows/dogfood-optin.yml';
/** The app whose check runs are the lane's (measured on the lane's first labelled run: `app.slug`). */
export const DOGFOOD_LANE_APP = 'github-actions';
/** How many 100-row pages of check runs of that name the door reads on one head before it calls the listing TRUNCATED. */
export const DOGFOOD_LANE_CHECK_PAGE_CAP = 10;
/** How many 100-row pages of the pull's files the door reads: GitHub lists at most 3000 files of a pull. */
export const DOGFOOD_LANE_FILES_PAGE_CAP = 30;

/** What clears a missing proof, as the refusal prints it. Pure. */
export function dogfoodLaneClear(head) {
  return `add the label \`${DOGFOOD_LANE_LABEL}\` to the pull, wait for the check run \`${DOGFOOD_LANE_CHECK}\` to conclude \`success\` on head ${head ? `\`${head}\`` : '(the pull\'s current head)'}, then land again`;
}

/**
 * The file-list question, over rows shaped as `GET /pulls/{n}/files` answers them: the rows that change the lane's
 * workflow, by its current or its previous name. Pure.
 *
 * @returns {{ touched: boolean, rows: { filename: string, status: string|null }[] }}
 */
export function dogfoodLaneFilesVerdict(files) {
  const rows = (Array.isArray(files) ? files : [])
    .filter((f) => f?.filename === DOGFOOD_LANE_WORKFLOW || f?.previous_filename === DOGFOOD_LANE_WORKFLOW)
    .map((f) => ({ filename: String(f.filename), status: typeof f.status === 'string' ? f.status : null }));
  return { touched: rows.length > 0, rows };
}

/**
 * The check-run question, over rows shaped as `GET /commits/{sha}/check-runs` answers them: the FIRST row that is the
 * lane's own success on `head`, or none, with the conclusions of every row of that name on the head counted for the
 * refusal. A row on another sha, under another name or by another app is not the lane's and is not counted. Pure.
 *
 * @returns {{ success: { id: number|null, url: string|null }|null, seen: number, tally: string }}
 */
export function dogfoodLaneCheckVerdict(runs, head) {
  const sha = String(head ?? '').toLowerCase();
  const own = (Array.isArray(runs) ? runs : []).filter(
    (r) => r?.name === DOGFOOD_LANE_CHECK && String(r?.head_sha ?? '').toLowerCase() === sha && r?.app?.slug === DOGFOOD_LANE_APP,
  );
  const hit = own.find((r) => r.status === 'completed' && r.conclusion === 'success') ?? null;
  const counts = new Map();
  for (const r of own) {
    const word = r.status === 'completed' ? String(r.conclusion ?? 'no conclusion') : String(r.status ?? 'no status');
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return {
    success: hit === null ? null : { id: typeof hit.id === 'number' ? hit.id : null, url: typeof hit.html_url === 'string' ? hit.html_url : null },
    seen: own.length,
    tally: [...counts].map(([word, n]) => `${word} ×${n}`).join(', '),
  };
}

/**
 * Both questions, asked of the platform through the caller's `doCall` (`label-write.mjs`' counted, classified read).
 * `pull` is the `GET /pulls/{n}` answer the caller already holds: its `head.sha` and `changed_files` are read, nothing
 * is fetched twice.
 *
 * @returns {Promise<{ ok: true, head: string, check: { id: number|null, url: string|null }, seen: number, tally: string } | { ok: false, why: string, clear: string, head?: string, seen?: number, tally?: string, selfCertifying?: true, unread?: true }>}
 */
export async function readDogfoodLane({ repo, issue, pull, doCall }) {
  const head = String(pull?.head?.sha ?? '').toLowerCase();
  if (!/^[0-9a-f]{40}$/u.test(head)) return { ok: false, why: 'the pull read carries no full head sha', clear: 'land again once the pull reads whole' };
  const unread = (what, r) => ({ ok: false, head, why: `${what} did not read (${r.call} -> HTTP ${r.status}, ${r.verdict}) — NOT MEASURED`, clear: `land again once it reads; a missing proof is cleared this way: ${dogfoodLaneClear(head)}`, unread: true });

  // ── edits: the pull's own file list ──────────────────────────────────────
  const declared = Number.isInteger(pull?.changed_files) ? pull.changed_files : null;
  if (declared === null) return { ok: false, head, why: 'the pull read carries no `changed_files` count, so its file list cannot be known whole', clear: 'land again once the pull reads whole' };
  const files = [];
  for (let page = 1; page <= DOGFOOD_LANE_FILES_PAGE_CAP; page += 1) {
    const listed = await doCall('pull-files-list', `/repos/${repo}/pulls/${issue}/files?per_page=100&page=${page}`, {});
    if (listed.verdict !== 'ok') return unread('the pull\'s file list', listed);
    if (!Array.isArray(listed.json)) return { ok: false, head, why: `the pull's file list answered no list on page ${page}`, clear: 'land again once the pull\'s files read' };
    files.push(...listed.json);
    if (listed.json.length < 100) break;
  }
  const edits = dogfoodLaneFilesVerdict(files);
  if (edits.touched) {
    return {
      ok: false,
      head,
      selfCertifying: true,
      why: `this pull changes \`${DOGFOOD_LANE_WORKFLOW}\` (${edits.rows.map((r) => `${r.status ?? 'changed'}: \`${r.filename}\``).join(', ')}), the workflow that publishes \`${DOGFOOD_LANE_CHECK}\`, so a run on its head is a run of its own edit and proves nothing about the battery — a pull may not certify itself with a lane it edits`,
      clear: `land the change to \`${DOGFOOD_LANE_WORKFLOW}\` on its own, in a pull that is neither breaking nor narrowing, then bring this pull's head up to it and ${dogfoodLaneClear(null)}`,
    };
  }
  if (files.length < declared) {
    return { ok: false, head, why: `the pull's file list read ${files.length} of its ${declared} changed file(s) — a TRUNCATED listing, so whether it changes \`${DOGFOOD_LANE_WORKFLOW}\` is unknown`, clear: 'report it to the maintainer: this gate lands nothing whose file list it has not read whole' };
  }

  // ── success: a check run of the lane's name on the head ──────────────────
  const runs = [];
  let truncated = false;
  for (let page = 1; ; page += 1) {
    if (page > DOGFOOD_LANE_CHECK_PAGE_CAP) {
      truncated = true;
      break;
    }
    const listed = await doCall('check-runs-list', `/repos/${repo}/commits/${head}/check-runs?check_name=${encodeURIComponent(DOGFOOD_LANE_CHECK)}&filter=all&per_page=100&page=${page}`, {});
    if (listed.verdict !== 'ok') return unread(`the check runs on head \`${head}\``, listed);
    if (!Array.isArray(listed.json?.check_runs)) return { ok: false, head, why: `the check runs on head \`${head}\` answered no list on page ${page}`, clear: 'land again once the check runs read' };
    runs.push(...listed.json.check_runs);
    // Any success on the head is the proof: the later pages cannot take it back.
    if (dogfoodLaneCheckVerdict(runs, head).success !== null || listed.json.check_runs.length < 100) break;
  }
  const verdict = dogfoodLaneCheckVerdict(runs, head);
  if (verdict.success !== null) return { ok: true, head, check: verdict.success, seen: verdict.seen, tally: verdict.tally };
  const found = verdict.seen === 0 ? `no check run named \`${DOGFOOD_LANE_CHECK}\` by ${DOGFOOD_LANE_APP} is on head \`${head}\`` : `none of the ${verdict.seen} check run(s) named \`${DOGFOOD_LANE_CHECK}\` on head \`${head}\` concluded \`success\` (${verdict.tally})`;
  return {
    ok: false,
    head,
    seen: verdict.seen,
    tally: verdict.tally,
    why: `${found}${truncated ? `, and the listing is still full after ${DOGFOOD_LANE_CHECK_PAGE_CAP} pages of 100 (TRUNCATED)` : ''} — the battery is not proven on this head; a success on an older head, a skipped run and a run still in progress are not a proof`,
    clear: dogfoodLaneClear(head),
  };
}

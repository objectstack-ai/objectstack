// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-owed-reviews.release-bot — which open pull request is the release bot's Version Packages PR, and so owes
 * no contract review (#39863). A sibling module of `check-owed-reviews.mjs` (`.claude/agents/os-dev.md`: a new
 * concern in a file over 1,000 lines goes to a sibling module). That file reads the commits this predicate needs,
 * drops a skipped pull from its owed list, names the skip on its report, and pins this file in its self-test
 * battery `RELEASE_BOT_BATTERY`. Pure: no read, no entrypoint, nothing runs on import.
 *
 * ## Why the Version Packages PR is not owed
 *
 * `release.yml`'s version-pr job (changesets/action under the default token) opens the PR as
 * `github-actions[bot]` on `changeset-release/main` and commits the version bump as the same bot. The bump rewrites
 * the version line of every published skill file, so `reviewFace` reads the governed rules face on it; but the
 * maintainer releases by hand and the PR has nothing to review (the maintainer, as the card quotes him:
 * 「发版都是人工，而且发版pr没什么需要审核的内容吧？」). Each narrowing it ships was reviewed on the pull request
 * that wrote its changeset.
 *
 * ## The three conditions, all of them, fail closed
 *
 *   - the pull's author is `RELEASE_BOT_LOGIN`;
 *   - its head ref starts with `RELEASE_HEAD_PREFIX`;
 *   - EVERY commit on the head, as `GET /pulls/N/commits` lists it, is authored AND committed by
 *     `RELEASE_BOT_LOGIN` (the linked GitHub account, never the free-text git name). One commit by anyone else — a
 *     hand push onto the release branch, a commit the bot only committed — keeps the pull listed exactly as today,
 *     and the row says why. An unread or empty commit list, or one at the endpoint's 250-commit cap, proves nothing
 *     and keeps it listed too.
 *
 * `check-half-states.mjs` already leaves `changeset-release/*` heads out of H12 and H16 by the ref alone; this list
 * asks more because it is the one that would send a review seat to the pull.
 */

/** The release bot's login, as REST names the author of the PR and of each commit it made (measured on PR #40633). */
export const RELEASE_BOT_LOGIN = 'github-actions[bot]';
/** The head ref changesets/action pushes the version commit to. */
export const RELEASE_HEAD_PREFIX = 'changeset-release/';
/** The words a skipped pull is named with on the report (the card's own spelling). */
export const RELEASE_SKIP_NOTE = 'release bot Version Packages PR, not owed';
/** `GET /pulls/N/commits` lists at most this many commits: a list that long may not be the whole head. */
export const PULL_COMMITS_CAP = 250;

/** Is this pull opened by the release bot on a release head — the only pulls whose commits are read? Pure. */
export function releaseBotCandidate(pull) {
  return pull?.user?.login === RELEASE_BOT_LOGIN && String(pull?.head?.ref ?? '').startsWith(RELEASE_HEAD_PREFIX);
}

/** Is this REST commit row authored and committed by the release bot's account? Pure. */
export function commitByReleaseBot(commit) {
  return commit?.author?.login === RELEASE_BOT_LOGIN && commit?.committer?.login === RELEASE_BOT_LOGIN;
}

/**
 * The skip reading of one pull: null when it is no candidate; `{ skip: true, reason }` when all three conditions
 * hold; `{ skip: false, reason }` naming what kept a candidate listed. `pull.headCommits` is the REST commit list,
 * or null when it was not read. Pure.
 */
export function releaseBotSkip(pull) {
  if (!releaseBotCandidate(pull)) return null;
  const head = `author ${RELEASE_BOT_LOGIN}, head \`${pull.head.ref}\``;
  const commits = pull.headCommits;
  if (!Array.isArray(commits)) return { skip: false, reason: `release-bot head listed: its commits were not read (${head})` };
  if (commits.length === 0) return { skip: false, reason: `release-bot head listed: no commit was read on it (${head})` };
  if (commits.length >= PULL_COMMITS_CAP) return { skip: false, reason: `release-bot head listed: ${commits.length} commits reach the list's cap of ${PULL_COMMITS_CAP}, so not every commit was read (${head})` };
  const foreign = commits.filter((c) => !commitByReleaseBot(c));
  if (foreign.length > 0) {
    const who = foreign.slice(0, 3).map((c) => `${String(c?.sha ?? '?').slice(0, 12)} by ${c?.author?.login ?? c?.commit?.author?.name ?? '?'}${c?.committer?.login && c.committer.login !== c?.author?.login ? `, committed by ${c.committer.login}` : ''}`);
    return { skip: false, reason: `release-bot head listed: ${foreign.length} of ${commits.length} commit(s) not by the release bot (${who.join('; ')}${foreign.length > 3 ? '; …' : ''})` };
  }
  return { skip: true, reason: `${RELEASE_SKIP_NOTE} — ${head}, all ${commits.length} commit(s) by the release bot` };
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-owed-reviews.release-bot — which open pull request is the release bot's Version Packages PR, and so owes
 * no contract review (#39863). A sibling module of `check-owed-reviews.mjs` (`.claude/agents/os-dev.md`: a new
 * concern in a file over 1,000 lines goes to a sibling module). That file reads the commits this predicate needs,
 * drops a skipped pull from its owed list, names the skip on its report, and pins this file in its self-test
 * battery `RELEASE_BOT_BATTERY`. Pure: no read, no entrypoint, nothing runs on import.
 *
 * The predicate reads attribution alone. Who PUSHED the head is the guard's second reading, `releaseBotPushReading`:
 * `check-owed-reviews.mjs` imports it from the guard itself, because the guard's self-test pins the seven names below.
 *
 * ## ONE predicate, two readers (#41909)
 *
 * The predicate is DEFINED in `check-governed-queue-guard.mjs`, whose narrowed leg holds the same pull to the human
 * half alone by it, and this file re-exports it unchanged. It cannot live here: every module the queue guard
 * imports statically is a Tier H register row (the guard's S1 pin), so a guard predicate read from this ungoverned
 * file could be loosened without the maintainer. ⛔ Never redefine any of these names here: a second copy is two
 * predicates that drift, and the two readers disagree again. The guard's header ("The release bot's Version Packages
 * PR owes the human half alone") and the comment above `RELEASE_BOT_LOGIN` there carry the three conditions, why the
 * pull is not owed, and how each fails closed.
 *
 * `check-half-states.mjs` already leaves `changeset-release/*` heads out of H12 and H16 by the ref alone; this list
 * asks more because it is the one that would send a review seat to the pull.
 */

export {
  PULL_COMMITS_CAP,
  RELEASE_BOT_LOGIN,
  RELEASE_HEAD_PREFIX,
  RELEASE_SKIP_NOTE,
  commitByReleaseBot,
  releaseBotCandidate,
  releaseBotSkip,
} from './check-governed-queue-guard.mjs';

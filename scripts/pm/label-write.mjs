#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * label-write — the four-step label/assignee write, as ONE spelling (#18085).
 *
 *   node scripts/pm/label-write.mjs --repo owner/name --issue N --add pm:dispatched --remove pm:queue
 *   node scripts/pm/label-write.mjs --issue N --assign os-project-manager
 *   node scripts/pm/label-write.mjs --issue N --add skip-changeset --dry-run
 *   node scripts/pm/label-write.mjs --issue N --release --recheck-comment ID --comment-file release.md --resume-from BRANCH@SHA
 *   node scripts/pm/label-write.mjs --issue N --add pm:dispatched --remove pm:queue --assign LOGIN --comment-file claim.md
 *   node scripts/pm/label-write.mjs --issue PR --comment-file verdict.md --land
 *   node scripts/pm/label-write.mjs --issue PR --comment-file request.md --handoff
 *   node scripts/pm/label-write.mjs --issue PR --handoff --dry-run   # the per-round H43/H48 reading, zero writes
 *   node scripts/pm/label-write.mjs --preflight round-plan.txt   # a round's planned writes judged, zero writes
 *   node scripts/pm/label-write.mjs --self-test          # offline, no network at all
 *
 * ## `--preflight FILE` — `label-write.preflight.mjs`
 *
 * FILE holds a round's planned label-write, post-stamped and issue-create command lines, one per line; each is
 * judged by its act's own refusals, every refusal printed at once, and ⛔ nothing is sent. Exit 0 every row would
 * go out; 2 one or more refused; 3 none refused but a row was not judged. That module's header is the authority.
 *
 * ## The round's write ledger
 *
 * With `PM_WRITE_LEDGER` set, every invocation appends one line through `withWriteLedger` (`round-open.write-ledger.mjs`,
 * re-exported by `round-open.mjs`; that header is the authority); unset, nothing changes.
 *
 * ## Why this file exists
 *
 * `.claude/skills/pm-dispatch/SKILL.md` requires every label write to be four
 * steps — 取现集 → 只增删目标 → 写合并集 → 回读 diff 对 union(现集, 增删) — and
 * `references/rest-channel.md` named the channels. Its fallback for a seat whose
 * REST channel is shut named exactly one tool: MCP `issue_write`. Lock 1 added
 * that tool to `permissions.deny` in `.claude/settings.json`, so the documented
 * recovery path terminated in a denial and the four steps had no single spelling
 * at all — every seat retyped them, and the retyping is where a step gets
 * dropped.
 *
 * So the steps are a program, not a paragraph. Every invocation performs all
 * four and prints each with the UTC stamp the step was taken at.
 *
 * ## The channel order, and why the fallback is LAST
 *
 * Three verbs touch a label set and only one is destructive:
 *
 *   POST   /issues/{n}/labels          adds the named labels, touches nothing else
 *   DELETE /issues/{n}/labels/{name}   removes ONE label, BY NAME
 *   PATCH  /issues/{n}  {labels:[…]}   replaces the whole set — DESTRUCTIVE
 *
 * The first two are what this tool spends by default: neither can strip a label
 * a concurrent seat wrote between step ① and step ③, because neither names a
 * label it was not asked to touch. The third is a read-modify-write across a
 * network round trip and destroys anything that lands inside it — the measured
 * loss on PR #10698 is one second wide, and `scripts/check-whole-set-label-write.mjs`
 * bans its `PUT` sibling outright over this whole subtree.
 *
 * ⛔ This file therefore never issues `PUT /issues/{n}/labels`, in any spelling.
 * The `PATCH /issues/{n}` fallback is a DIFFERENT endpoint carrying the SAME
 * hazard, and it is reached only when the platform has refused the additive
 * verbs outright — a seat with no additive channel and a stale label is worse
 * off than one that spent a narrow race. Three things make it survivable, and
 * all three are the reason it is allowed at all:
 *
 *   1. it is tried ONCE, only after a refusal, never as a first choice;
 *   2. it echoes the CURRENT assignees back into the body. `issue_write`'s
 *      measured hazards (`references/readings-issue-fields.md`) are whole-set
 *      replacement AND the clearing of every field the write did not pass, so
 *      a body carrying `labels` alone silently un-assigns the card. The echo is
 *      what makes a label write a label write;
 *   3. step ④ reads the card back and diffs it against the target, which is the
 *      only detection a whole-set write has. A label in the target the read-back
 *      lacks was stripped underneath: it is re-added ONCE and REPORTED.
 *
 * ## ⚠️ What this tool CANNOT measure, and therefore does not claim
 *
 * The refusal that motivated this card was not GitHub's and not the egress
 * proxy's: a seat's own harness permission classifier refused a `curl -X DELETE`
 * command before any request was made. That classifier judges the COMMAND a
 * session is about to run. Whether it refuses `node scripts/pm/label-write.mjs`
 * the way it refused a raw `curl` is a property of the calling session, is not
 * observable from inside this process, and is ⛔ NOT asserted anywhere in this
 * file or its output. A seat that is refused at that layer never reaches step ①,
 * gets no exit code from here at all, and is in the exit-5 position by another
 * route: it hands the write to a seat that has a channel.
 *
 * ## The transport — `OS_FLEET_TRANSPORT` direct | dispatch | auto
 *
 * A cloud seat container cannot write as the fleet directly (its proxy
 * replaces the Authorization header), so step ③ has two transports and ONE
 * shape: `direct` issues the additive verbs above with the token this process
 * holds; `dispatch` packs the SAME verbs — the adds, the directed removes and
 * the assignee change of this one write — into ONE `repository_dispatch` and
 * `scripts/pm/fleet-write/dispatch.mjs` waits for the relay run that executes
 * them as `objectstack-fleet[bot]`. Steps ①, ② and ④ are the same on both:
 * reads are unaffected, and the read-back is what closes the write either
 * way. `auto` (the default) picks `dispatch` in a cloud seat container and
 * `direct` elsewhere, and prints which. The whole-set `PATCH` fallback below
 * belongs to `direct` alone: the relay only has additive verbs. ⛔ Once a
 * dispatch is ACCEPTED, or its answer is lost, its run is the only answer: no
 * run in the start window, or none completed, is exit 6 under `auto` exactly
 * as under `dispatch` — never a direct write after it. The relay may merely
 * be queued, and the direct write would book the stroke against the seat's
 * personal account instead of the fleet's and may land it twice
 * (`fleet-write/dispatch.mjs`'s no-run conformance pins every sender to this).
 *
 * ## `--release` — reclaiming a SILENT claim, in ONE relay stroke, RELAY-ONLY
 *
 * A claim with no PR, no commit and no word on the card used to sit for days,
 * because the lifecycle text said a silent seat "may be" recycled and named no
 * actor, no clock and no write. The protocol now has both halves, and this is
 * the write half (the text half is `RECLAIM_TEXT_PATH`, whose constant this
 * file's self-test pins equal to `RECLAIM_AFTER_HOURS`):
 *
 *   knock    triage posts the owned-24h re-check on the card — a comment whose
 *            first line, after any markdown heading marks, is
 *            `RECHECK_COMMENT_KEY`. ⛔ This tool never writes the knock and
 *            never releases without one: `--recheck-comment ID` names it.
 *   clock    the knock's `created_at` against the SERVER's clock — the `Date`
 *            header of the very response that returned the knock. ⛔ Never
 *            `Date.now()`: a container's clock is nobody's reading. Younger
 *            than `RECLAIM_AFTER_HOURS` ⇒ REFUSED, saying how long remains.
 *   silence  the knock must still be the newest comment on the card. Anything
 *            said after it — by the holder or anyone — is read by a seat, not
 *            by this tool: it refuses, and triage re-knocks if that was no
 *            answer. A pushed branch with an OPEN pull request is produce too,
 *            so `--resume-from BRANCH@SHA` is checked against the branch's tip
 *            AND against the open pulls on that head before anything is sent.
 *   stroke   ONE `repository_dispatch`, in this order: the `Release:` comment
 *            (the operator's provenance prose, with `Resume-from: BRANCH@SHA`
 *            and the clock reading appended by this tool), `pm:queue` on,
 *            `pm:dispatched` off, every assignee off. The holder's seat post
 *            is not an action here and cannot become one — every action
 *            names the card.
 *   judged   the composed comment — the operator's text, the resume line and
 *            the clock reading — by post-stamped's `judgeBody` in comment mode,
 *            the ONE path `--comment-file` and post-stamped's own `--comment`
 *            take (`composeReleaseBody`): the stamp contract, the signature
 *            first line, the comment-mode keyed-line readers. An unsigned text
 *            is exit 2 with zero writes, before the stroke, its refusal
 *            post-stamped's own text naming this tool.
 *   read-back the card's labels and assignees against the ② target, and the
 *            release comment located on the board by its stored bytes
 *            (post-stamped's `pickRelayComment`). A board that disagrees is
 *            exit 4 and is NOT repaired: a re-add under the relay is a second
 *            write.
 *
 * ⛔ RELAY-ONLY. A release lands as `objectstack-fleet[bot]` through the relay
 * or it does not land: a route that resolves to `direct` — a developer's
 * machine, `OS_FLEET_TRANSPORT=direct`, a relay the board has switched off —
 * is a PREREQUISITE refusal (exit 3) with zero writes, and a dispatch with no
 * run, accepted or its answer lost, is UNCONFIRMED (exit 6) exactly as above,
 * never a direct write after it. The seat whose silence is being reclaimed may
 * be the fleet's own account; a release booked under a personal login is the
 * half-state this mode exists to end, not a fallback.
 *
 * Why this file and not `close-cards.mjs`: a release IS a label/assignee
 * transition — `pm:dispatched` → `pm:queue`, assignee cleared — with a
 * provenance comment in front of it, so its arithmetic (`computeLabelTarget`,
 * `computeAssigneeTarget`, `relayActions`, `readBackVerdict`) is already this
 * file's, and the comment half is borrowed from post-stamped exactly the way
 * close-cards borrows it. close-cards' plan file, skip matrix and resume are
 * built to act on UNOWNED `pm:queue` cards and to CLOSE them; a release acts
 * on an OWNED `pm:dispatched` card and leaves it open — the inverse of every
 * skip row there. `--release` therefore owns its own plan: `--add`,
 * `--remove`, `--assign`, `--unassign`, `--clear-assignees` and
 * `--allow-two-states` are refused beside it.
 *
 * ## The first-touch existence test — a p3 nobody would miss is not queued
 *
 * A write whose TARGET leaves the card at `priority:p3` beside `pm:queue` or `pm:blocked`, folding a comment
 * with a line-initial `Triage:` (a first-touch audit), is REFUSED at step ② (exit 2, zero writes, dry run
 * included) unless that audit carries `If-never-done:` opening with a value of the closed vocabulary other than
 * `nothing`, or with a `nothing` naming a kept class of the first-touch order on the same line (`kept: CLASS`);
 * the refusal names the two legal routes (close it, or fold it as a sweep-card row). The predicate and
 * its reasons live in `label-write.first-touch.mjs`, which imports the key, the values and the reader from
 * `issue-create.filing-gate.mjs` — one vocabulary for the filing door and this one. A write folding no comment,
 * or a comment that is not a `Triage:` audit, is not asked.
 *
 * ## `--comment-file` — a claim, a release or a verdict as ONE relay stroke, RELAY-ONLY
 *
 * A seat's paired writes went out as two relay strokes because each tool sent its own: the `Claim:` or
 * `Release:` comment through post-stamped, the labels and assignee through here; a verdict comment, then
 * `pr_ready` + `automerge_enable` from a hand-written actions file. Each pair cost a second run and a second
 * round trip the seat waited out. `--comment-file PATH` beside an ordinary plan folds the comment into the
 * stroke this file already sends, in `--release`'s shape (`releaseActions`): the comment first, then the
 * additive verbs. `--land` appends `pr_ready`, then `automerge_enable` (`rest-channel.md`'s order), to a
 * stroke on a pull request — `automerge_enable` alone when the pull already reads ready (below); a stroke with
 * `--land` may carry no label or assignee change at all.
 *
 *   judged    by post-stamped's `judgeBody`, the ONE path its own `--comment` takes: the stamp contract with
 *             `{{NOW}}` read by this act, the signature first line, a claim's keyed lines, a record's line,
 *             a record's tier (a record or a decision analysis naming `CONTRACT_REVIEW_TIER` folds only with
 *             `--tier-evidence PATH`, the reviewing or analysing run's transcript `verify-review-tier.mjs` passes),
 *             the decision facets. A refusal
 *             is exit 2 with zero writes, its text post-stamped's own, naming this tool.
 *   paced     as every stroke: the dispatch POST behind `write-pace`, every write in it spaced by the executor.
 *   read back after a success run, each part on its own line: `④ labels` and `④ assignees` against the ②
 *             target; `④ comment` located on the board by its stored bytes (`pickRelayComment`) and judged by
 *             post-stamped's `readBackVerdict` (stamp drift, byte class); under `--land`, `④ pull` — `draft`
 *             false on the REST read, and the arming the executor's landed check on `automerge_enable`'s own
 *             answer (an `autoMergeRequest`, or `isInMergeQueue`): REST `auto_merge` is unstable and ⛔ never
 *             a reason to re-arm (`readings-queue.md`), so it is printed and not judged. A part that
 *             disagrees is exit 4 and is NOT repaired — under the relay a re-send is a second write.
 *
 * ⛔ RELAY-ONLY, as `--release`: a fold exists only where a stroke does, so a route that resolves to `direct`
 * is exit 3 with zero writes — send the comment through post-stamped and the labels here, as before. A comment
 * with nothing to fold beside it is refused (exit 2): that write is post-stamped's.
 *
 * ## `--comment-file`'s zone claim — the card checked against the zone's scope record
 *
 * A claim stroke (`--add pm:dispatched` with a folded `Claim:` comment) whose comment carries an `Area:` line is a
 * ZONE claim, and it is judged against the scope record its `Scope-record:` line cites — the maintainer's words for
 * that zone, written on the seat post when the zone opened (`area-lease.md` 〈开席〉). After the comment is judged and
 * before anything is packed, `zoneScopeGate` (`zone-scope.mjs`, whose header is the authority on the spellings) reads
 * the record by repository and comment id — the cloud seat post lives in another repository — and the seat post itself
 * (it must carry `pm:seat` and its title name the claim's own seat) and its later comments for a newer record, then
 * compares the record with step ①'s own read of the card's labels and `parent_issue_url` and with the claim's `Grade:`
 * line. A miss — no record line, not a record, another zone's or account's record, a record off the claim's own seat
 * post, a superseded record, a stale `Grade:`, a card the record does not cover — is exit 2 with zero writes, the
 * refusal naming the record, the card's labels and the maintainer's words; a read the platform did not answer is exit
 * 3, NOT MEASURED. A claim with no `Area:` line is not asked: it folds exactly as before.
 *
 * ## `--land` on a breaking or narrowing pull — the dogfood battery gate
 *
 * Pull-request CI skips the dogfood shards by design (two speeds), so a pull that breaks them is first seen by the
 * merge queue, which ejects it and rebuilds every entry behind it. A pull whose title carries `!` before its colon or
 * whose `Clause-②:` line carries a `(narrowing)` arm therefore owes the battery on its own head BEFORE it queues.
 * Maintainer ruling 7269391948 (letter D, 「云端流水线代跑」) moved that proof off the dev's box: a CI runner runs the
 * battery, sliced as the queue slices it, on a labelled pull (`.github/workflows/dogfood-optin.yml`, label `needs:dogfood-battery`) and this door
 * reads the result. ⛔ It reads NOTHING an agent typed: the os-dev report's old `dogfood_battery` field is gone, and no
 * report, card thread or commit walk is read here. So `--land` judges it BEFORE anything else in the fold
 * (`landDogfoodGate`), on step ①'s own read of the pull's title and body:
 *
 *   repo      only a pull in a repository that CARRIES the battery is judged: `LAND_DOGFOOD_BATTERY_REPOS`, today
 *             objectstack-ai/objectstack alone — the one repository with the `@objectstack/dogfood` battery, the
 *             queue's dogfood shards and the opt-in lane. Anywhere else (cloud, hotcrm, …) no lane can publish the
 *             check and no queue shard can eject the pull, so judging it would refuse every marked pull for good: it
 *             is NOT judged, zero reads, and the fold prints a ✓ line naming the repository. A `--repo` that does not
 *             read as `owner/name` is judged as before — the battery repository stays fail-closed. A repository that
 *             gains a battery joins the list in the same pull that adds its lane.
 *
 *   marker    the title's `!` (`titleBreakingMarker`): everything before the title's FIRST colon, ending in `!`
 *             (`fix(pm)!: …`, `feat!: …`) — on main's bang subjects it agrees with the changeset-side reader
 *             (`check-adr-0087-registration.mjs`'s type, optional scope, `!:`) — measured equal on all 1331 bang subjects
 *             among the 8521 commit subjects of objectstack-ai/objectstack `origin/main` at `22438726f`, 0 disagreeing;
 *             or a `(narrowing)` arm read by `clause2-line.mjs`'s ONE reader — a `malformed` or a `near-miss` line is
 *             unreadable and refuses, never an absent arm; a body with no `Clause-②:` line at all declares no arm and
 *             is not judged, as Check Changeset reads it; or ANY narrowing the body declares as the queue guard's
 *             narrowed leg reads a body (`narrowingDeclarationsIn`, line by line: a `Metadata-protocol: narrowed` line,
 *             an arm on a second `Clause-②:` line). The ruled-narrowing arm lands a narrowing with no human, and holds
 *             only for one the BODY declares (`ruledNarrowingArm`, `declared`): every pull it lands is marked here.
 *             ⛔ A narrowing only a committed changeset declares is not read here: a human lands that one.
 *             No marker ⇒ not judged, zero extra reads.
 *   lane      `land-dogfood-lane.mjs`, whose header is the authority on both questions and which this file only
 *             calls (`readDogfoodLane`), on the `GET /pulls/{n}` answer:
 *             edits    a marked pull whose own FILE LIST changes the lane's workflow is refused — a run on its head is
 *                      a run of its own edit, so it may not certify itself; the lane change lands on its own.
 *             success  a completed check run named `Dogfood battery (opt-in)` with conclusion `success` ON THE HEAD
 *                      SHA — any such run on that sha, ⛔ never the newest run of that name: an unrelated label event
 *                      on the same head publishes a `skipped` run of the same name. A success on an older head is not
 *                      this head's: a push, a merge of the base included, owes a new run (the label re-runs it).
 *
 * FAIL CLOSED: an unreadable marker, a pull read with no full head sha or no `changed_files`, a file list not read
 * whole, a pull that edits the lane, and a head with no `success` of that name (none at all, only `skipped`, a failure,
 * a run in progress, a truncated listing) are refusals — ⛔ zero writes, the line quoting the title and naming the
 * marker, the head, why, and what clears it (`landDogfoodRefusal`): add `needs:dogfood-battery` and wait for the run.
 * NOT MEASURED is never a pass here. A read the platform did not answer (`doCall`'s verdict other than `ok`: refused,
 * failed, rate-limited) is exit 3, PREREQUISITE, like every other unread in this file; a judged refusal is exit 2. The
 * ✓ line names the check run it passed on; what the battery covers is the lane's own contract, not this door's.
 *
 * ## `--land` on a Tier H pull — the approval gate, and a pull that is already ready
 *
 * A Tier H pull waits READY for its approval: ready is what makes `Test Core` and `Test UI` run, and a person is
 * handed only a pull on which both are green (`--handoff`, suites, below). On a ready pull `automerge_enable` IS
 * stored, so a `--land` sent before the approval would put the pull in the merge queue as soon as its required checks
 * are green; the queue guard refuses that entry, but only after it is built, and every entry behind it is rebuilt. So
 * `--land` asks first (`landApprovalGate`, `label-write.land-approval.mjs`, whose header is the authority), after
 * the dogfood gate and before the comment is judged:
 *
 *   tier      the reading `--handoff` spawns (`check-governed-merges.mjs --pr OWNER/NAME#N --json`). Only Tier H is
 *             judged; not governed and Tier S print one line and proceed. ⛔ The size limb and a declared narrowing
 *             are not read here: the queue guard is their fence, as before.
 *   approval  on Tier H: the pull's reviews, every page, through the queue guard's `authorizedApprovalVerdict`; only
 *             when that is not `approved`, its timeline through the guard's `standingEnqueueFromTimeline`. Either
 *             record is what the guard admits the queue entry on. Neither ⇒ REFUSED, exit 2, ZERO writes.
 *
 * FAIL CLOSED: a tier reading that did not answer, or a review or timeline read the platform did not answer, is exit
 * 3 — so every `--land` now waits on the tier tool. NOT MEASURED is never a pass here.
 *
 * Already ready: what the relay's `pr_ready` answers on a pull that is not a draft is NOT MEASURED (the recorded
 * reading is the inverse only: `pr_draft` on a draft answers no `pullRequest`, `rest-channel.md`), and the executor's
 * landed check fails an answer of that shape. The stroke does not depend on it: when step ①'s read says `draft: false`
 * (the issues endpoint carries the field for a pull; a read without it reads `GET /pulls/{n}`, and no answer is exit
 * 3), `pr_ready` is left out and the landing is `automerge_enable` alone. `④ pull` still judges `draft` false.
 *
 * ## `--handoff` — the seat's Tier H hand-off as ONE relay stroke, RELAY-ONLY
 *
 * pm-dispatch SKILL.md 〈路径分叉〉 ② and ③ make the hand-off three writes: the approval-request comment,
 * `pm:awaiting-merge` on the pull, and a review request to every `GOVERNED_APPROVERS` account. Made by hand from a
 * template that carried only the first, the other two were dropped and the pulls sat outside the maintainer's
 * inbox and review queue. `--issue PR --comment-file request.md --handoff` makes all three in one stroke, in this
 * order: the comment, `labels_add`, `assign` (the author), `pr_request_reviewers` (the rest).
 *
 *   tier      `check-governed-merges.mjs --pr OWNER/NAME#N --json`, spawned: the one reading that chains every
 *             split (workflows, the low-risk arm, `Rule-change:`) and the size limb. Three populations land by the
 *             maintainer and proceed: Tier H; the size limb firing (it lands the way Tier H does); and a declared
 *             narrowing — the queue guard's narrowed leg, which the tier tool asks too but answers in `narrowed` and on
 *             exit 3, ⛔ never in `tier` or `governed` — read here with that leg's own `narrowedReading` over the
 *             body and the committed changesets at the head (`readChangesetTexts`'
 *             rule: a changeset the head does not hold, deleted or renamed away, answers 404 and declares nothing),
 *             Tier S included. On Tier H the paths decide and ⛔ no changeset is read. Tier S (「Tier S 不交人」)
 *             and an ungoverned pull that declare no narrowing, and a fork (its own route:
 *             `references/external-contributions.md`), are refused. A reading that did not answer is exit 3.
 *   records   the ACCEPT on the pull's own thread, by check-half-states' H43 hand-off reading
 *             (`h43HandoffReading`): the NEWEST `## 席位核对` must read ACCEPT and be newer than the head's committer
 *             date (H69's comparison). The PASS the queue guard's way, with its own readers, ⛔ never re-spelled:
 *             `loadRecordRecognisers`, `readRecordThreads` over the pull AND the card it delivers
 *             (`REVIEW_OF_RECORD_LOCATION`), each cut to trusted authors, then `recordVerdict` and
 *             `recordPassVerdict` — the newest same-head record, signed, at the tier its FACE owes (`reviewFace`
 *             over every path the tier tool read, pre-lift — a path lifted as a pure regeneration included; off the
 *             tier route the narrowed leg's pair: the body and each changeset text, `narrowingDeclared` when a
 *             narrowing is declared on either line — so a code-only size-limb pull is on the declaration face at
 *             `TIER_DEFAULT` and a narrowing one on the narrowing face), one PASS line, no open grade. A PASS on an
 *             older head carried by a `Regen-provenance:` line is the guard's `regenCarry` to judge: the pair hands
 *             it this checkout's git (`handoffGitReader`, none for another repository) and the pull's `base.sha`.
 *             A `## 维护者速读` comment must be on the thread or be the request itself — H48's brief half.
 *   ruled     a pull admitted on the `narrowed` route ALONE (no Tier H path, the size limb clear) is then asked the
 *             queue guard's ruled-narrowing arm (`ruledNarrowingArm`, maintainer ruling 2026-12-15 on #41122, record
 *             7726769763), on the threads the records step read and the record it chose, the cards' labels and
 *             timelines read last (`handoffRuledArm`). Holding, nobody is owed a hand-off: REFUSED, zero writes, and the
 *             seat lands it with `--land`. Not holding, the reasons are printed and the hand-off proceeds — a pull that
 *             names no card, or more cards than the guard reads, was read and is handed over. A card read that did not
 *             answer is exit 3.
 *   plan      the approvers not requested, assigned or holding a submitted review (H43's union, over EVERY page of
 *             the pull's reviews — a thread still full on the last page is exit 3), each login matched EXACTLY, as
 *             H43 matches it, so the plan and the row read one coverage: a mis-cased `GOVERNED_APPROVERS` entry is
 *             uncovered in both, never covered here and ✗ there. The author among them is ASSIGNED, never requested
 *             (a request naming the author, in any case, is a 422). A covered approver and a label already on cost
 *             no action. This stroke makes the ONLY request: the relay's `pr_ready` requests nobody
 *             (`fleet-write/ops.mjs`), so marking a pull ready for its two suites asks no person to look.
 *   suites    the test side, judged LAST (`handoff-suites.mjs`, whose header is the authority; H43 and H48 read it
 *             too): the pull must be READY — a draft runs neither `Test Core` nor `Test UI`, so a draft is REFUSED
 *             with the next step (mark it ready; ⛔ ready is all that opens) — and the newest check run of EACH
 *             name on the head must be `completed` / `success`; a head short of either is REFUSED, naming which and
 *             why (no run yet, still going, the conclusion). The two names are the aggregate jobs, which conclude
 *             `success` when the path filter skips their shards, so a skipped suite counts as green. One page per
 *             name; a read that did not answer or a full page is exit 3. A draft costs no check-run read.
 *             Only a repository that CARRIES the two suites is judged: `HANDOFF_SUITES_REPOS` (`handoff-suites.mjs`),
 *             today objectstack-ai/objectstack alone, as `LAND_DOGFOOD_BATTERY_REPOS` is for the battery. Anywhere
 *             else (hotcrm, cloud, …) no check run of either name can exist, so judging them would refuse every
 *             hand-off for good: the test side is NOT judged, zero reads, the ✓ line names the repository, and a
 *             pull is handed over on its records, draft or ready, as before the suites were read.
 *   read-back besides the fold's labels, assignees and comment lines: `④ reviewers` against the pull's pending
 *             requests, then `④ H43` and `④ H48` — the patrol rows THEMSELVES (`h43GovernedReviewRequestGap`,
 *             `h48GovernedVerdictWithoutBrief`; H43 with its draft clause, `h43DueHandoffStillDraft`), asked of the
 *             pull as read back, on the tier reading's matched
 *             slice — plus one Tier H entry for the size limb or the declared narrowing when that is what admitted
 *             the pull (`handoffSlice`: otherwise both rows stand down and read ✓ with nobody asked) — and told the hand-off
 *             is DUE on the gate's own PASS. Any ✗ is exit 4, never repaired.
 *   bounce    a pull sent back for changes is REFUSED (exit 2, zero writes, under `--dry-run` too, so never exit 7):
 *             `h48BounceReading` (`bounce-reading.mjs`, wired in check-half-states) reads a red merge-queue build (the
 *             triage workflow's comment), a newest `## Contract review` reading FAIL or carrying an open must-fix or
 *             should-fix, or a trusted reviewer's CHANGES_REQUESTED, with no PASS on the current head newer than it. H43 and
 *             H48 ask the same reading and stay quiet on such a pull — the `now` rows are handed it as the patrol hands
 *             it — so the per-round reader and the patrol never ask for `pm:awaiting-merge` or an approver back before
 *             the re-review (「复审过再挂、入队,其间不补四件」).
 *   once      a pull already whole — the label on, every approver covered, a `## 维护者速读` brief on the thread —
 *             sends nothing and exits 0: ⛔ no second request comment. Short of the brief, the request is owed. A request whose signature names an uncovered approver is refused: a seat never
 *             requests its own account (「⛔ 永不请席位自身账号」).
 *
 * Every refusal is exit 2 with ZERO writes. `--dry-run` reads all of it, prints `now H43` / `now H48` for the
 * pull as it stands and the stroke it would send, and sends nothing — it may omit `--comment-file`, so it is the
 * per-round reading of a seat's own governed pulls (execution-duties' 四件读数器) without a full patrol run: exit 7
 * when a `now` row reads ✗ and the stroke can be sent (the hand-off is owed), 0 when both read ✓. A pull whose records
 * stand and which is still a draft, or short of a green suite, is the suites refusal: exit 2, never 7, the next step
 * in its line. On the draft `now H43` reads ✗ with the patrol's own sentence (H43's draft clause: mark it ready), which
 * is printed only past the gate's own records check — a refusal on a record never stands beside it; on a
 * ready pull short of green both rows are quiet, so the refusal is the per-round reader's whole signal for that one.
 * So the per-round reader acts on 7 (send the hand-off) AND on 2 (do what the refusal line says).
 * `--handoff` owns its plan: `--land`, `--release` and every label or assignee flag are refused beside it.
 *
 * ## The read-back judge is HANDED to `sendFleetWrite`, never loaded by it
 *
 * Every send from this file passes `judge` (`readBackJudge`: post-stamped's `classifyReadBack` and
 * `sentBodyLanded`). Without it `sendFleetWrite` loads the judge with a dynamic `import('../post-stamped.mjs')`
 * once a stroke that carries a body has run, and that import never settles here: this file, post-stamped and
 * `fleet-write/dispatch.mjs` import one another, so the three evaluate as ONE cycle whose completion waits on
 * this file's top-level `await main(…)` — the very await the import sits under. Node then drains its event loop
 * and exits 13 ("unsettled top-level await") after the relay run succeeded, with no `④` line printed, and a seat
 * that re-runs posts the comment twice. The self-test drives both comment strokes through the REAL
 * `sendFleetWrite` (`realTransport`: only fetch, clock, sleeps and throttle file are fake) to pin it.
 *
 * ## A retired lane alias is written as its lane
 *
 * An `--add` naming a retired lane spelling (`domain:engine`, `domain:services`,
 * `domain:cli`, `domain:rest`) is rewritten to `domain:server` when the options
 * are parsed — `rewriteRetiredLaneLabels` (`fleet-write/dispatch.mjs`) over the
 * one alias map — so step ② computes its target on the label that will really
 * land and step ④'s read-back diffs against it, on either transport; step ②
 * prints one line per rewrite. ⛔ A rewrite, never a refusal. `--remove` is
 * left literal: taking a retired label off a card has to name it.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0  the write landed AND the read-back matched the target.
 *   2  usage.
 *   3  PREREQUISITE NOT MET — no token, no route, or the credential is rate-limit
 *      exhausted. NOT MEASURED: nothing was written and nothing is claimed. A 403
 *      whose `x-ratelimit-remaining` is 0 lands here rather than in the fallback
 *      ON PURPOSE — rate-limit refusal binds the IDENTITY, so switching channels
 *      to keep writing is the same act as retrying, and every seat shares this one.
 *   4  the write was accepted and the READ-BACK DISAGREES with the target. The
 *      diff is printed. This is the one exit that means the board is now in a
 *      state nobody asked for.
 *   5  every channel refused. A seat in this position has no label channel: hand
 *      the write to a seat that has one by filing a card in the target lane.
 *      ⛔ Never MCP `issue_write` — lock 1 denies it, and it was the whole-set
 *      replace this tool exists to avoid in the first place.
 *   6  UNCONFIRMED — the dispatch was accepted, or its answer was lost, and its
 *      run did not appear, or did not complete, within the ceiling. The run URL
 *      is printed when there is one. Go READ the card; ⛔ never re-run blind: a
 *      second dispatch is a second write.
 *
 *   7  `--handoff --dry-run` only: a `now` row reads ✗ on a pull the gate admits — the hand-off is OWED. Nothing
 *      was written. A refusal stays 2 whatever the rows read (a due draft: `now H43 ✗`, the draft clause).
 *
 *  12  `--land` only: HELD BACK — runners are scarce and the pull is a draft that is not exempt
 *      (`fleet-write/ci-hold.mjs`). ⛔ Nothing of the stroke is written, the comment included: send the same command again at the time named.
 *
 *   Under `--land`, 2 is also the dogfood battery gate's and the Tier H approval gate's judged refusal and 3 a gate
 *   read the platform or the tier tool did not answer (header: those gates), ⛔ ZERO writes on both.
 *
 *   Under `--release`, 2 is also every REFUSAL before the write — a knock too
 *   young (the remaining time is printed), a knock that is not the newest
 *   comment, a card that is not an owned `pm:dispatched` card, a branch whose
 *   tip is not the sha named or that has an open pull — and 3 is also a route
 *   that is not the relay. ⛔ ZERO writes on every one of them.
 *
 *   `node scripts/pm/label-write.mjs … > /tmp/lw.log 2>&1; EXIT=$?; tail -40 /tmp/lw.log`
 *
 * ## The vocabularies are IMPORTED, never restated
 *
 * `PM_EXCLUSIVE_STATE_LABELS` (the ONE-OF states), `PM_STATE_CLAIM` (what each
 * one claims on its own) and `PM_RESIDUE_LABELS` (what claims work is in flight)
 * come from `check-half-states.mjs`, so the write side and the read-side patrol
 * cannot come to disagree about what a state is. A target carrying two states is
 * REFUSED — H29's finding written one layer earlier, at the act that would
 * create the pair — and `--allow-two-states` is the declared exception, which
 * still prints what it let through.
 *
 * ## The stateless write — an open card leaves a hand with a state, and a parked card with no holder
 *
 * `STATELESS_RULE_PATH` says 「开着的卡离手恒落一态」. The measured shape it closes: a seat landed `Part of`, or
 * went offline leaving a stay-behind, and took `pm:dispatched` off with nothing in its place — the card then sat in
 * no view (not the queue, not a lane, not the unlock scan, not the decision inbox) until triage happened on it by
 * hand. `refuseStatelessWrite` is the ONE predicate, asked of a card's target at every door that strips a state:
 *
 *   - this file, at step ② on step ①'s own read (the plain write, `--comment-file` and `--release` alike);
 *   - `fleet-write/dispatch.mjs`, for an actions file whose stroke takes a `pm:*` state off a card, parks one or
 *     assigns someone to one — the target READ once, before the dry-run exit, as the kind rule reads it;
 *   - `close-cards.mjs`, whose every pack closes the card it strips — pinned by asking the predicate of the pack;
 *     on its DIRECT transport the strip is this file's `runLabelWrite`, handed `closes: true` in-process (an
 *     option `parseOptions` never sets, so no command line can say it) because its `PATCH state: closed` follows.
 *
 * Two halves. The strip: a `pm:*` state the target drops on an OPEN issue while the target carries no state at all is
 * REFUSED (exit 2, zero writes) — the legal exits all leave a state: the same write adds another state, adds
 * `needs-user-decision`, or closes the card; a card with two states losing one keeps one. The holder: a target parked
 * in `PARKED_STATE_LABELS` that keeps an assignee is REFUSED when this write moved a state or an assignee; a write
 * that moved neither (a regrade) did not make the pair and passes. A `--release` (`pm:dispatched` → `pm:queue`, every
 * assignee cleared) is legal by both halves, and the self-test pins it. A pull request carries no card state, so it
 * is never judged. No flag lets either half through: every legal exit is a state.
 *
 * The one stateless shape the skill writes is the parent card (`TRACKING_PARENT_RULE`): a target carrying a parent
 * label (`PARENT_LABELS` in `card-pick.mjs`: `pm:epic`, `tracking`) passes the strip half, so a parent's last pm state
 * can come off it — a paused topic epic leaves `pm:on-hold` with no state, the same write adding the label included —
 * and a write that ADDS `pm:dispatched` to a `tracking` target is refused at the same door, because a parent is never
 * dispatched. The assignee half judges a parent like any card.
 *
 * ## The kind rule — no pm state on a pull request, no `pm:awaiting-merge` on an issue
 *
 * `.claude/skills/pm-dispatch/SKILL.md` keeps the two inboxes apart: the six
 * states are 「issue 上的信号」, `needs-user-decision` is 「只挂决策卡(issue)、⛔ 永不挂 PR」,
 * and 「`pm:awaiting-merge` 只挂 PR、不入六态」. A PR that took a state label left
 * the maintainer's awaiting-merge list for the decision box (cloud PR #3680,
 * 2026-11-06). This file is the seat's label write door, so it enforces the
 * rule for every write it makes — it is not the only door that can put a label
 * on the board, and it claims nothing about the others: an `--add` naming one
 * of the six states on a pull request,
 * or `pm:awaiting-merge` on an issue, is REFUSED at step ② (exit 2) with zero
 * writes — and so is a `--release` on a pull request, whose stroke adds
 * `pm:queue`. The kind is step ①'s own read, no extra call: the card object's
 * `pull_request` member and its `html_url` must AGREE on one kind; a read where
 * they do not is refused too, ⛔ never guessed. A `--remove` is never refused —
 * that is how a wrong label comes off — and both labels stay legal on their own
 * kind. The labels are the imported vocabulary (`PM_EXCLUSIVE_STATE_LABELS`,
 * `GOVERNED_PR_AWAITING_MERGE_LABEL`); the self-test pins each quoted rule as a
 * substring of SKILL.md, so a reworded rule reds here rather than drifting.
 *
 * Both refusals — this one and the ONE-OF one — compare pm labels the way GitHub
 * matches label names, case-insensitively (`labelKey`): `Needs-User-Decision`
 * applies the existing `needs-user-decision`, so it is refused like it. The
 * relay's own adding ops (`fleet-write/dispatch.mjs`: `labels_add`, `pr_create`,
 * `issue_create`) ask this same `refuseKindLabels` before they send.
 *
 * ## The hand-set grade — a `priority:*` a person set is not changed by this tool
 *
 * A maintainer changed a card's grade on GitHub and triage changed it back.
 * `references/filing-gate.md` now says 「人定的级 ⛔ 不改」, and tells a person's
 * hand from the fleet's by an ALLOW-LIST read off the label event itself: the
 * newest `labeled` event of the grade the card carries is the fleet's only when
 * it carries `performed_via_github_app` or its actor is a bot
 * (`objectstack-fleet[bot]` through the relay, `github-actions[bot]` from a
 * workflow). Every other event is a person's — and so is a grade with no
 * `labeled` event at all, or an events read the platform did not answer:
 * what cannot be shown to be the fleet's is not treated as the fleet's.
 *
 * So a write whose target changes the card's set of `priority:*` labels reads
 * the card's events first (one extra GET per 100 events, only on such a write;
 * a first grade on an ungraded card reads nothing), and a grade a person set
 * is REFUSED at step ② (exit 2) with zero writes. `unlabeled` events are not
 * read: GitHub drops the app field on them, so the removing half of a session's
 * own stroke reads like a hand. The one way through is the rule's own: the
 * maintainer has ruled, and the comment folded into the write (`--comment-file`)
 * carries a `Ruling-ref:` line citing his words. To disagree without a ruling,
 * leave one line with the reason on the card as a comment, and nothing else:
 * the grade and the card's state stay. ⛔ This is the seat's label door and claims nothing about the
 * others: a write that reaches the board another way is not judged here.
 *
 * A grade the fleet wrote ON the maintainer's word is his too (`filing-gate.md`: 「代维护者落的级 … 才算人定」):
 * the bot actor says who typed it, not whose grade it is. Such a write folds a comment whose line opens
 * `Ruling-ref: priority:pN` — the grade it writes — before his words (`GRADE_RULING_MARK`), so a fleet-set grade whose
 * `labeled` event has, within `RULING_COMMENT_WINDOW_MS` of it, a FLEET comment (the same allow-list as the event)
 * with a line opening `Ruling-ref:` and that same grade is refused like a hand. Any other `Ruling-ref:` is not a
 * grade he named and reads as nothing here: a lane seat's self-triage record citing the standing exception
 * (`triage-duties.md`), a claim or dispatch citing a ruling comment id (`dispatch-runbook.md`), a line naming
 * another grade, or one a person typed — so triage's 改判 of a self-triaged grade still lands. The marker is read
 * past backticks and a quote set tight after the grade. The write agrees with that read: a folded `Ruling-ref:` lets a
 * grade change past a person's (or his) grade only when it names every grade the write sets; one that names none is
 * asked as if absent — refused there with the exact line to write, and over a grade the fleet may change anyway
 * passed with a step ② line saying the new grade will read as the fleet's own. That costs one
 * comments read (from the oldest fleet grade event minus the window), only when a carried grade reads as the fleet's;
 * a read that does not answer is refused, never passed — the same rule as an unread events list.
 *
 * ## The open ask — `pm:dispatched` is not written under a question nobody has answered
 *
 * A question to the maintainer written in a topic's body held nothing: its execution card, already assigned, was
 * touched into `pm:dispatched` and its pull request merged before any ruling was on record. `ASK_RULE_PATH` now
 * holds every execution card under an open ask in `pm:blocked`, assigned or claimed alike. So a write that ADDS
 * `pm:dispatched` to an open issue is asked at step ② (`dispatchAskHold`, `check-pr-ruling-ref.mjs` — the phrase
 * roster, the mention rule and what a ruling on record is are that file's, CALLED here and ⛔ never re-spelled): the
 * card's own body from step ①'s read, and its parent topic (`parent_issue_url`, one extra GET, only when the card
 * names one). A card that asks, or sits in the decision box, with no ruling record on it — its thread read through
 * the record leg's trusted authors, one more read, only then — REFUSES the write (exit 2, zero writes), naming
 * `pm:blocked` with a `Blocked-by:` line as the legal route. A read that does not answer is refused, never passed.
 * The way through once the maintainer has answered is the rule's own: the ruling recorded on the card that asks, or
 * the claim folded into the write (`--comment-file`) with a `Ruling-ref:` line quoting him (a grade mark,
 * `Ruling-ref: priority:pN`, is about the grade and cites no answer). Every other write — `pm:blocked`, a regrade, a
 * release, anything on a pull request — is not asked and costs no read. ⛔ This is the seat's label door and claims
 * nothing about the others.
 */

import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The self-test's at-tier transcript fixture names the tier's value from the one place it is declared.
import { CONTRACT_REVIEW_TIER } from './dispatch-gates.mjs';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';
import { heldText } from './fleet-write/ci-hold.mjs';
import { EXIT_CI_HELD, EXIT_UNCONFIRMED, exitForResult, packRequest, resolveRoute, retiredLaneRewriteLine, rewriteRetiredLaneLabels, sendFleetWrite, unconfirmedText } from './fleet-write/dispatch.mjs';
import { refusalText as relayRefusalText } from './fleet-write/validate.mjs';
import { isProxyRefusal, isWriteMethod, noteResponse, paceWrite, releaseWriteLease } from './write-pace.mjs';
import {
  DECISION_INBOX_LABEL,
  EXIT_PREREQUISITE_NOT_MET,
  GOVERNED_PR_AWAITING_MERGE_LABEL,
  PM_EXCLUSIVE_STATE_LABELS,
  PM_RESIDUE_LABELS,
  PM_STATE_CLAIM,
  PROXY_FLAG,
  RELEASE_COMMENT_MARKER,
  latestMarkedComment,
  markerMatches,
  proxyRearmPlan,
  resolveSweepRepo,
  stripSignatureLine,
  // `--handoff` (header): the H43 hand-off reading and the two patrol rows its read-back asks, CALLED, never re-spelled.
  MAINTAINER_BRIEF_MARKER,
  h43HandoffReading,
  h43DueHandoffStillDraft,
  h43GovernedReviewRequestGap,
  readSignatureLine,
  h48GovernedVerdictWithoutBrief,
  // …and the ONE bounce reading H48 asks (`bounce-reading.mjs`, wired there): a pull sent back is no hand-off.
  h48BounceReading,
} from './check-half-states.mjs';
// The parent labels (`pm:epic`, `tracking`): the strip half of `refuseStatelessWrite` passes a target carrying one.
import { PARENT_LABELS } from './card-pick.mjs';
import { GOVERNED_TIER_H, GOVERNED_TIER_S, LOW_RISK_CHANGESET_PATH, RULED_NARROWING_RULING, sizeLimbFires, slugFromRemote } from './check-governed-merges.mjs';
// The `--land` dogfood gate's readers (header: `--land` on a breaking or narrowing pull), each CALLED from its owner:
// the one `Clause-②:` reader, and the lane's conclusion on the head (`land-dogfood-lane.mjs`).
import { quoteLine, readClause2Line } from './clause2-line.mjs';
import { DOGFOOD_LANE_APP, DOGFOOD_LANE_CHECK, DOGFOOD_LANE_CHECK_PAGE_CAP, DOGFOOD_LANE_LABEL, DOGFOOD_LANE_WORKFLOW, dogfoodLaneCheckVerdict, dogfoodLaneFilesVerdict, readDogfoodLane } from './land-dogfood-lane.mjs';
import { RELAY_COMMENT_AUTHOR } from './fleet-write/ops.mjs';
// The open ask (header): the hold, its phrase roster and its ruling-record reading, CALLED from their one file.
import { ASK_RULE_PATH, ASK_RULE_PHRASES, dispatchAskHold, foldedAskRuling } from './check-pr-ruling-ref.mjs';
import { ledgerDelegated, withWriteLedger } from './round-open.mjs';
import { SEAT_RECORD_MARKER } from './seat-record.mjs';
import { PREFLIGHT_TOOLS, PREFLIGHT_UNREAD, parsePreflightLine, preflightFor } from './label-write.preflight.mjs';
export { PREFLIGHT_TOOLS, PREFLIGHT_UNREAD, parsePreflightLine };
import { GOVERNED_APPROVERS, NARROWED_RULING, RECOGNISER_SOURCES, authorizedApprovalVerdict, loadRecordRecognisers, lowRiskRecordStage, namedCardsOf, narrowedReading, narrowingDeclarationsIn, readCardLabels, readRecordThreads, recordAuthorTrusted, recordPassVerdict, recordVerdict, ruledNarrowingArm, standingEnqueueFromTimeline } from './check-governed-queue-guard.mjs';
// The hand-off's test side (header: `--handoff`, suites): the ONE reading the door and the patrol rows share.
import { HANDOFF_SUITES, HANDOFF_SUITES_REPOS, handoffSuitesMet, handoffSuitesNextStep, handoffSuitesReading, repoCarriesHandoffSuites } from './handoff-suites.mjs';
// `--land`'s Tier H approval gate (header), its own module; the readers and the guard's two verdicts are handed in.
import { LAND_APPROVAL_RULE_PATH, landApprovalGate, landApprovalRefusal, landTierState } from './label-write.land-approval.mjs';
export { LAND_APPROVAL_RULE_PATH, landApprovalGate, landApprovalRefusal, landTierState };
// `--handoff`'s record reading loads the guard's recognisers through the guard's OWN loader, handed these two
// namespaces for the two specifiers it imports (`RECOGNISER_SOURCES`). ⛔ Never a dynamic import from here:
// `check-handover.mjs` imports post-stamped, which reaches this file through `fleet-write/dispatch.mjs`, so a dynamic
// import of it under this file's top-level `await main(…)` waits on that very await and node exits 13 (the same
// cycle the read-back judge section above describes). A static import evaluates with the cycle; neither namespace is
// touched at module scope.
import * as recordRecognisersModule from './record-recognisers.mjs';
import * as checkHandoverModule from './check-handover.mjs';
// The first-touch existence test (header): its own module, the vocabulary imported there from the filing door's.
import { FIRST_TOUCH_RULE_PATH, firstTouchExistenceRefusal } from './label-write.first-touch.mjs';
import { IF_NEVER_DONE_FLEET_KEPT, IF_NEVER_DONE_KEPT, IF_NEVER_DONE_KEPT_KEY, IF_NEVER_DONE_KEY, IF_NEVER_DONE_NOTHING, IF_NEVER_DONE_VALUES } from './issue-create.filing-gate.mjs';
// The first-touch existence test (header; `label-write.first-touch.mjs`), declared beside its import.
const FIRST_TOUCH_BATTERY = "the first-touch existence test: a `Triage:` audit that leaves a card at priority:p3 beside pm:queue or pm:blocked answers If-never-done with a real value of the imported vocabulary, or the write is refused naming the two legal routes — the five replayed audits among them — before the transport, zero writes";
// The comment half of a release, borrowed exactly as close-cards borrows it:
// the one `comment` op, the stamp render, and the board-side read-back of the
// stored bytes. ⛔ None of these is touched at module scope — post-stamped
// reaches this file through `fleet-write/dispatch.mjs`, so a module-scope use
// here would read a binding that has not been initialised yet when
// post-stamped is the entrypoint.
import {
  PLATFORM_COMMENT_FOOTER,
  classifyReadBack,
  judgeBody,
  openingClaimLine,
  pickRelayComment,
  readBackVerdict as commentReadBackVerdict,
  relayAction,
  sentBodyLanded,
  substitutionSummary,
} from './post-stamped.mjs';
// The zone claim's scope gate (header: `--comment-file`'s zone claim): its reads and verdicts live in their own module.
import { BLOCKER_GRADE_BATTERY, blockerGradeSelfTest, noteUnfoldedBlockers, raiseBlockerGrades } from './label-write.blocker-grade.mjs';
import { GRADE_KEY, SCOPE_GRADE_PREFIX, SCOPE_MATCH_KEY, SCOPE_SUPERSEDE_PAGE_CAP, SCOPE_SUPERSEDE_PAGE_SIZE, SCOPE_RECORD_KEY, SCOPE_RULE_PATH, SCOPE_WORDS_KEY, ZONE_KEY, ZONE_SCOPE_KEY, claimZoneReading, gradeLineMiss, parentRefOf, parseRecordRef, parseScopeMatch, scopeCovers, zoneScopeGate } from './zone-scope.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = new URL('../../', import.meta.url);
const API = 'https://api.github.com';
const TOKEN = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '';
const PROXY_REARM_GUARD = 'OS_LABEL_WRITE_PROXY_REARMED';

/**
 * The read-back judge every `sendFleetWrite` from this file is HANDED (header: the read-back judge). Built at
 * call time, ⛔ never at module scope — the bindings are post-stamped's, unread until its evaluation is done.
 */
const readBackJudge = () => ({ classifyReadBack, sentBodyLanded });

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_READ_BACK_MISMATCH = 4;
export const EXIT_PLATFORM_REFUSAL = 5;
/** `--handoff --dry-run` only: a `now` row reads ✗ — the hand-off is owed (header: exit codes). */
export const EXIT_HANDOFF_OWED = 7;

/**
 * Re-exported so a caller reads ONE name rather than remembering that 3 is
 * shared with the sweeper. `check-half-states.mjs` owns the value.
 */
export const EXIT_PREREQUISITE = EXIT_PREREQUISITE_NOT_MET;

// ---------------------------------------------------------------------------
// The pure core — every rule this tool has, as functions a self-test can drive
// with fixtures. The live path below is a thin fetch loop around them, so the
// arithmetic that decides what gets written is testable offline and the network
// leg has no judgement of its own.
// ---------------------------------------------------------------------------

/** Order-preserving de-duplication. A label named twice is one label. */
export function dedupe(values) {
  const seen = new Set();
  const out = [];
  for (const v of values ?? []) {
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

/** A repeatable comma list (`--add a,b --add c`), trimmed, de-duplicated, empties dropped. */
export function parseList(raw) {
  const parts = [];
  for (const chunk of Array.isArray(raw) ? raw : [raw]) {
    for (const piece of String(chunk ?? '').split(',')) {
      const value = piece.trim();
      if (value) parts.push(value);
    }
  }
  return dedupe(parts);
}

/**
 * Step ② for labels: target = (current ∪ add) − remove, plus the plan that
 * reaches it with the two NON-destructive verbs.
 *
 * The two `noop*` buckets are the idempotence this tool promises. Re-adding a
 * label the card already carries issues no call and is a success; removing one
 * it no longer carries issues no call and is a success. Neither is an error to
 * report — a seat that re-runs a write because it could not read the first run's
 * exit code must get the same answer, or the retry becomes its own hazard.
 */
export function computeLabelTarget({ current = [], add = [], remove = [] } = {}) {
  const cur = dedupe(current);
  const adds = dedupe(add);
  const removes = dedupe(remove);
  const removeSet = new Set(removes);
  const currentSet = new Set(cur);

  const target = [...cur.filter((l) => !removeSet.has(l)), ...adds.filter((l) => !currentSet.has(l) && !removeSet.has(l))];

  return {
    target,
    addCalls: adds.filter((l) => !currentSet.has(l)),
    removeCalls: removes.filter((l) => currentSet.has(l)),
    noopAdds: adds.filter((l) => currentSet.has(l)),
    noopRemoves: removes.filter((l) => !currentSet.has(l)),
  };
}

/** Step ② for assignees. Same shape, same idempotence, and `clearAll` wins over both lists. */
export function computeAssigneeTarget({ current = [], assign = [], unassign = [], clearAll = false } = {}) {
  const cur = dedupe(current);
  if (clearAll) {
    return { target: [], addCalls: [], removeCalls: cur, noopAdds: [], noopRemoves: [] };
  }
  const adds = dedupe(assign);
  const removes = dedupe(unassign);
  const removeSet = new Set(removes);
  const currentSet = new Set(cur);

  return {
    target: [...cur.filter((l) => !removeSet.has(l)), ...adds.filter((l) => !currentSet.has(l) && !removeSet.has(l))],
    addCalls: adds.filter((l) => !currentSet.has(l)),
    removeCalls: removes.filter((l) => currentSet.has(l)),
    noopAdds: adds.filter((l) => currentSet.has(l)),
    noopRemoves: removes.filter((l) => !currentSet.has(l)),
  };
}

/**
 * A label as GitHub MATCHES it: label names compare case-insensitively, so adding `Needs-User-Decision`
 * applies the existing `needs-user-decision`. Every pm-label refusal here (`refuseTwoStates`,
 * `refuseKindLabels`) asks the vocabulary through this key, never by exact spelling.
 */
export function labelKey(label) {
  return typeof label === 'string' ? label.toLowerCase() : label;
}

/**
 * H29's finding, asked of a TARGET rather than of a board: would this write
 * leave two ONE-OF state claims standing? Returns the sentence, or null.
 *
 * Reported at the act that would create the pair rather than by a patrol hours
 * later, because the measured origin of every pair is the same: a TRANSITION
 * written as an ADD instead of a REPLACE. That is exactly what `--add` without
 * the matching `--remove` spells here, so this is the one place the mistake is
 * still one keystroke from correct.
 */
export function refuseTwoStates(target = []) {
  const keys = new Set((target ?? []).map(labelKey));
  const present = PM_EXCLUSIVE_STATE_LABELS.filter((l) => keys.has(labelKey(l)));
  if (present.length < 2) return null;
  const named = present.map((l) => `\`${l}\` (${PM_STATE_CLAIM[l]})`).join(' + ');
  return (
    `the target carries ${present.length} pm STATE labels — ${named} — and the state labels are ONE-OF: ` +
    'each is a claim about where the card IS, so two of them leave the queue view, the lane view, the unlock ' +
    'scan and the decision inbox to pick which one they believe. A transition is a REPLACE: name the state ' +
    'being left in `--remove` in this same write. Pass `--allow-two-states` only if two claims really are true ' +
    'here, and say so on the card.'
  );
}

/**
 * The pm states a card is PARKED in — waiting in the queue, on an upstream, or behind a restart — and so held by
 * nobody (`PARKED_RULE`, quoted from `KIND_RULE_PATH`'s state table; header: the stateless write).
 */
export const PARKED_STATE_LABELS = Object.freeze(['pm:queue', 'pm:blocked', 'pm:on-hold']);
export const PARKED_RULE = '`pm:queue` 卡恒无 assignee,有即半态;`pm:blocked`/`pm:on-hold` 同';

/** Where the stateless-write rule is written, and the phrase this file quotes from it (header: the stateless write). */
export const STATELESS_RULE_PATH = '.claude/skills/pm-dispatch/references/state-machine.md';
export const STATELESS_RULE = '开着的卡离手恒落一态';

/**
 * The parent card — the one OPEN card the skill writes with NO pm state (header: the stateless write).
 * `TRACKING_PARENT_RULE_PATH` says a parent carries `tracking` + `area:*`, no pm state label, and is never
 * dispatched; patrol (`check-half-states.mjs`) and `close-cards.mjs --stateless` already read it that way, and an open
 * active topic epic (`pm:epic`) carries no state either. So the strip half passes a target carrying any of
 * `PARENT_LABELS`, and a write that ADDS `pm:dispatched` to a `TRACKING_LABEL` target is refused.
 */
export const TRACKING_LABEL = 'tracking';
export const TRACKING_PARENT_RULE_PATH = '.claude/skills/pm-dispatch/references/seat-lifecycle.md';
export const TRACKING_PARENT_RULE = '父单挂 `tracking`+`area:*`,无 pm 状态标签,永不派发';
const TRACKING_NEVER_DISPATCHED = 'pm:dispatched';

/**
 * The stateless write (header), asked of ONE card's TARGET: would this write take the last `pm:*` state off an OPEN
 * card, or leave an assignee on a card parked in `PARKED_STATE_LABELS`? Returns the refusal sentence, or null.
 *
 *   state     the card's state as read (`open` | `closed`); a closed card is never judged — closing is the third exit.
 *   closes    the same write closes the card (close-cards, a relay stroke carrying `issue_patch state: closed`).
 *   kind      the card's kind (`readTargetKind`); a pull request carries no card state, so taking one off it is the
 *             kind rule's cleanup and is never judged here.
 *   current / target                  the label sets before and after the write.
 *   currentAssignees / assigneeTarget the assignee sets before and after the write.
 *
 * The strip half: a `pm:*` state on the card (one of `PM_EXCLUSIVE_STATE_LABELS` other than the inbox label) that the
 * target drops, while the target carries NO state at all. The exits the rule names are all "the target still carries a
 * state": the same write adds another state, or adds `needs-user-decision`; a card that carried two states and loses
 * one (the ONE-OF repair) keeps one and passes too; a target carrying a parent label (`PARENT_LABELS`: `pm:epic`,
 * `tracking`, the same write adding it included) is the parent the skill writes stateless and passes as well, while
 * ADDING `pm:dispatched` to a `tracking` one is refused. The assignee half: the target is parked AND keeps an assignee, and
 * THIS write moved a state or an assignee — a write that touches neither (a priority, a domain) did not make the pair
 * and is not refused for it. Labels compare case-insensitively (`labelKey`), as GitHub matches them.
 */
export function refuseStatelessWrite({ state = 'open', closes = false, kind = KIND_ISSUE, current = [], target = [], currentAssignees = [], assigneeTarget = [] } = {}) {
  if (state === 'closed' || closes || kind === KIND_PULL) return null;
  const keysOf = (ls) => new Set((ls ?? []).map(labelKey));
  const cur = keysOf(current);
  const tgt = keysOf(target);
  const pmStates = PM_EXCLUSIVE_STATE_LABELS.filter((l) => l !== DECISION_INBOX_LABEL);
  const stripped = pmStates.filter((l) => cur.has(labelKey(l)) && !tgt.has(labelKey(l)));
  const kept = PM_EXCLUSIVE_STATE_LABELS.filter((l) => tgt.has(labelKey(l)));
  const tick = (ls) => ls.map((l) => `\`${l}\``).join(', ');
  const rule = `${STATELESS_RULE_PATH}: 「${STATELESS_RULE}」`;
  const tracking = tgt.has(labelKey(TRACKING_LABEL));
  const parent = PARENT_LABELS.some((l) => tgt.has(labelKey(l)));
  const dispatchKey = labelKey(TRACKING_NEVER_DISPATCHED);
  if (tracking && tgt.has(dispatchKey) && !cur.has(dispatchKey)) {
    return (
      `the write puts \`${TRACKING_NEVER_DISPATCHED}\` on a \`${TRACKING_LABEL}\` card — ${TRACKING_PARENT_RULE_PATH}: 「${TRACKING_PARENT_RULE}」. ` +
      'A tracking parent is worked through its children, so dispatch a child instead, or take `tracking` off in this ' +
      'same write if the card really is the work.'
    );
  }
  if (stripped.length && kept.length === 0 && !parent) {
    return (
      `the write takes ${tick(stripped)} off an OPEN card and leaves it with NO state — ${rule}. A card no state names is ` +
      'in no view: not the queue, not a lane, not the unlock scan, not the decision inbox, so nobody picks it up. Name ' +
      `where it goes in this same write: \`--add\` the next state (\`pm:queue\` with its lane's \`domain:*\`, \`pm:blocked\` ` +
      `with a \`Blocked-by:\` line, \`pm:on-hold\` with a \`Restart-when:\` line) or \`${DECISION_INBOX_LABEL}\` — or close the card.`
    );
  }
  const parked = PARKED_STATE_LABELS.filter((l) => tgt.has(labelKey(l)));
  const holders = dedupe(assigneeTarget ?? []);
  if (!parked.length || !holders.length) return null;
  const stateKeys = (set) => PM_EXCLUSIVE_STATE_LABELS.filter((l) => set.has(labelKey(l))).join(',');
  const before = dedupe(currentAssignees ?? []);
  const movedAssignees = before.length !== holders.length || holders.some((l) => !before.includes(l));
  if (stateKeys(cur) === stateKeys(tgt) && !movedAssignees) return null;
  return (
    `the target parks the card in ${tick(parked)} and still assigns it to ${tick(holders)} — ${KIND_RULE_PATH}: 「${PARKED_RULE}」. A parked card is ` +
    'held by nobody: the queue view reads an assigned card as claimed and skips it, so the work waits for a holder who ' +
    'has already let go. Clear the assignee in this same write (`--clear-assignees`), or keep the card in the state its ' +
    'holder is working it in.'
  );
}

/** Where the hand-set grade rule is written, and the phrase this file quotes from it (header: the hand-set grade). */
export const HAND_SET_RULE_PATH = '.claude/skills/pm-dispatch/references/filing-gate.md';
export const HAND_SET_RULE = '人定的级 ⛔ 不改';
export const GRADE_LABEL_PREFIX = 'priority:';
export const RULING_REF_KEY = 'Ruling-ref:';
/** The grade read walks at most this many pages of a card's events (100 a page); a card with more is an incomplete read. */
export const GRADE_EVENT_PAGE_CAP = 10;
/** A grade-ruling comment this close to a fleet `labeled` event is the write's own fold: the grade is the maintainer's (header). */
export const RULING_COMMENT_WINDOW_MS = 120_000;
/** The marker `filing-gate.md` spells for a grade written on the maintainer's word: the key, then the grade it writes (header). */
export const GRADE_RULING_MARK = `${RULING_REF_KEY} ${GRADE_LABEL_PREFIX}pN`;

const gradeKeys = (labels) => dedupe((labels ?? []).map(labelKey).filter((l) => typeof l === 'string' && l.startsWith(GRADE_LABEL_PREFIX))).sort();

/** The grades a write CHANGES: every `priority:*` the card carries, when the target's set of them differs. An ungraded card changes none. */
export function gradesChanged({ current = [], target = [] } = {}) {
  const carried = gradeKeys(current);
  return carried.length === 0 || carried.join() === gradeKeys(target).join() ? [] : carried;
}

/** The allow-list (header): a label event is the fleet's only with an app on it or a bot for an actor. */
export function isFleetLabelEvent(event) {
  return Boolean(event?.performed_via_github_app) || event?.actor?.type === 'Bot';
}

/** A `Ruling-ref:` line in the folded comment: at a line start, with something after the key. */
export function hasRulingRef(text) {
  return String(text ?? '').split(/\r?\n/u).some((line) => line.startsWith(RULING_REF_KEY) && line.slice(RULING_REF_KEY.length).trim() !== '');
}

/** The newest `labeled` event of one grade, or undefined. */
const newestGradeEvent = (events, grade) => events.filter((e) => e?.event === 'labeled' && labelKey(e?.label?.name) === grade).at(-1);

/** The grade a `Ruling-ref:` line opens with — backticks, quotes and a quote set tight after it tolerated — or undefined. */
const GRADE_AT_LINE_START = new RegExp(`^[\\s\`'"*]*(${GRADE_LABEL_PREFIX}[A-Za-z0-9_-]+)`, 'iu');

/** A line opening `Ruling-ref:` whose first cited word is `grade` (`GRADE_RULING_MARK`): his ruling on THAT grade, not any ruling. */
export function hasGradeRuling(text, grade) {
  return String(text ?? '').split(/\r?\n/u).some((line) => line.startsWith(RULING_REF_KEY) && labelKey(line.slice(RULING_REF_KEY.length).match(GRADE_AT_LINE_START)?.[1]) === grade);
}

/** The fleet's comment, within the window of a fleet label event, naming that event's grade after `Ruling-ref:`: the fold of a write on the maintainer's word. */
export function rulingCommentNear(event, comments = []) {
  const at = Date.parse(event?.created_at ?? '');
  const grade = labelKey(event?.label?.name);
  if (!Number.isFinite(at) || typeof grade !== 'string') return undefined;
  return (comments ?? []).find(
    (c) => isFleetLabelEvent({ performed_via_github_app: c?.performed_via_github_app, actor: c?.user }) && Math.abs(Date.parse(c?.created_at ?? '') - at) <= RULING_COMMENT_WINDOW_MS && hasGradeRuling(c?.body, grade),
  );
}

/** Where a fleet-set grade's ruling comments are read from: the oldest fleet event among the grades, minus the window; or null. */
export function rulingCommentsSince({ grades = [], events = null } = {}) {
  if (!Array.isArray(events)) return null;
  const times = grades
    .map((g) => newestGradeEvent(events, g))
    .filter((e) => e && isFleetLabelEvent(e))
    .map((e) => Date.parse(e.created_at ?? ''))
    .filter(Number.isFinite);
  return times.length ? new Date(Math.min(...times) - RULING_COMMENT_WINDOW_MS).toISOString() : null;
}

/**
 * The hand-set grade (header), asked of the grades ONE write changes. Returns the refusal sentence, or null.
 *
 *   grades     `gradesChanged`'s answer — the carried `priority:*` labels, as `labelKey` spells them.
 *   events     the card's issue events, oldest first as the platform lists them; null when the read did not answer or
 *              ran past `GRADE_EVENT_PAGE_CAP`. Only `labeled` events are read (header: why not `unlabeled`).
 *   comments   the card's comments around the fleet-set grades' events (`rulingCommentsSince`); null when that read did
 *              not answer. A fleet event with the fleet's `Ruling-ref: <that grade>` comment beside it is his grade (header).
 *   rulingRef  the folded comment carries a `Ruling-ref:` line — the maintainer's ruling, cited; nothing is refused.
 */
export function refuseHandSetGrade({ grades = [], events = null, comments = [], rulingRef = false, ref = 'the card' } = {}) {
  if (grades.length === 0 || rulingRef) return null;
  const rule = `${HAND_SET_RULE_PATH}: 「${HAND_SET_RULE}」`;
  const exits =
    'A grade a person set stays. To disagree, leave one line with the reason on the card as a comment, and nothing else: the grade ' +
    `and the card's state stay as they are; where the maintainer has already ruled, fold the comment into this write (\`--comment-file\`) with a line opening \`${GRADE_RULING_MARK}\` — the grade it writes — then his words.`;
  if (!Array.isArray(events)) {
    return (
      `the write changes the grade of ${ref} and the card's label events could not be read in full (${GRADE_EVENT_PAGE_CAP} pages at most), so ` +
      `nothing shows the fleet set ${grades.map((g) => `\`${g}\``).join(', ')} — ${rule}. ${exits}`
    );
  }
  const byHand = [];
  for (const grade of grades) {
    const set = newestGradeEvent(events, grade);
    if (set && isFleetLabelEvent(set)) {
      if (!Array.isArray(comments)) {
        byHand.push(`\`${grade}\` (set by the fleet at ${set.created_at ?? 'an unread time'}, and the comments beside it could not be read, so nothing shows it was not written on the maintainer's word)`);
        continue;
      }
      const ruling = rulingCommentNear(set, comments);
      if (!ruling) continue;
      byHand.push(`\`${grade}\` (set by the fleet at ${set.created_at} on the maintainer's word: the fleet's comment ${ruling.id ?? 'unread'} beside it opens a line \`${RULING_REF_KEY} ${grade}\`)`);
      continue;
    }
    byHand.push(
      set
        ? `\`${grade}\` (set by \`${set.actor?.login ?? 'an unread actor'}\` at ${set.created_at ?? 'an unread time'}: actor type ${set.actor?.type ?? 'unread'}, no \`performed_via_github_app\`)`
        : `\`${grade}\` (no \`labeled\` event for it on the card)`,
    );
  }
  if (byHand.length === 0) return null;
  return `the write changes the grade of ${ref}, and ${byHand.join(' and ')} is not the fleet's own grade — ${rule}. ${exits}`;
}

/** The hand-set refusal for a write whose folded `Ruling-ref:` would have let it through but names no grade it writes, with the exact fix. */
export function unnamedGradeRuling(handSet, written = []) {
  const fix = written.length ? written.map((g) => `\`${RULING_REF_KEY} ${g} 「his words」\``).join(' and ') : `a \`${RULING_REF_KEY}\` line`;
  return (
    `${handSet.replace(/ — .*$/su, '')}. The folded \`${RULING_REF_KEY}\` would let it through, so this is a grade written on the maintainer's word — and its line names no grade ` +
    `this write sets, so the new grade would read as the fleet's own and be changed again (${HAND_SET_RULE_PATH}: 「行首 \`${GRADE_RULING_MARK}\` 引原话才算人定」). Open the line ${fix} and send again.`
  );
}

/** The card's comments since `since`, for the ruling read beside a fleet-set grade; null on any unanswered page or past the cap. */
async function readRulingComments({ doCall, base, since }) {
  const all = [];
  for (let page = 1; page <= GRADE_EVENT_PAGE_CAP; page += 1) {
    const r = await doCall('comments-list', `${base}/comments?since=${encodeURIComponent(since)}&per_page=100&page=${page}`, {});
    if (r.verdict !== 'ok' || !Array.isArray(r.json)) return null;
    all.push(...r.json);
    if (r.json.length < 100) return all;
  }
  return null;
}

/** The card's issue events for the grade read, or null when a page did not answer or the cap was reached with more to come. */
async function readLabelEvents({ doCall, base }) {
  const all = [];
  for (let page = 1; page <= GRADE_EVENT_PAGE_CAP; page += 1) {
    const r = await doCall('events-list', `${base}/events?per_page=100&page=${page}`, {});
    if (r.verdict !== 'ok' || !Array.isArray(r.json)) return null;
    all.push(...r.json);
    if (r.json.length < 100) return all;
  }
  return null;
}

/** Where the kind rule is written, and the three phrases of it this file quotes (header: the kind rule). */
export const KIND_RULE_PATH = '.claude/skills/pm-dispatch/SKILL.md';
export const KIND_RULE_STATES_ON_ISSUES = 'issue 上的信号';
export const KIND_RULE_DECISION_NEVER_ON_PR = '只挂决策卡(issue)、⛔ 永不挂 PR';
export const KIND_RULE_AWAITING_MERGE_PR_ONLY = '`pm:awaiting-merge` 只挂 PR、不入六态';
export const KIND_PULL = 'pull request';
export const KIND_ISSUE = 'issue';

/**
 * Step ①'s card object, asked what it IS. Two members say it independently —
 * `pull_request` (present, an object, on a PR; absent on an issue) and
 * `html_url` (`/pull/N` or `/issues/N`) — and the answer is a kind only when
 * BOTH agree. Anything else is `{ kind: null, why }`: ⛔ never a guess.
 */
export function readTargetKind(card) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return { kind: null, why: 'the card read returned no object' };
  const url = typeof card.html_url === 'string' ? card.html_url : '';
  const byUrl = /\/pull\/\d+\/?$/.test(url) ? KIND_PULL : /\/issues\/\d+\/?$/.test(url) ? KIND_ISSUE : null;
  const hasKey = Object.hasOwn(card, 'pull_request');
  const byKey = !hasKey ? KIND_ISSUE : card.pull_request && typeof card.pull_request === 'object' ? KIND_PULL : null;
  if (byUrl !== null && byUrl === byKey) return { kind: byUrl, why: null };
  const keySaid = hasKey ? `\`pull_request\` is ${JSON.stringify(card.pull_request) ?? 'undefined'}` : '`pull_request` is absent';
  return { kind: null, why: `${keySaid} and \`html_url\` is \`${url || '(absent)'}\` — they do not name one kind` };
}

/**
 * The kind rule, asked of a write's ADDS (header: the kind rule). Returns the
 * one refusal sentence, or null. Removals are not an input: taking a label off
 * is never refused.
 */
export function refuseKindLabels({ kind, why = null, add = [], ref = 'the card' } = {}) {
  const adds = dedupe(add ?? []);
  const keys = new Set(adds.map(labelKey));
  const states = PM_EXCLUSIVE_STATE_LABELS.filter((l) => keys.has(labelKey(l)));
  const awaiting = keys.has(labelKey(GOVERNED_PR_AWAITING_MERGE_LABEL));
  if (!states.length && !awaiting) return null;
  const tick = (ls) => ls.map((l) => `\`${l}\``).join(', ');
  const said = refuseKindText({ kind, why, states, awaiting, ref, tick });
  if (said === null) return null;
  // An add the refusal names, spelled other than the vocabulary, is named as written: the seat sees why it matched.
  const named = kind === KIND_PULL ? states : kind === KIND_ISSUE ? [GOVERNED_PR_AWAITING_MERGE_LABEL] : [...states, ...(awaiting ? [GOVERNED_PR_AWAITING_MERGE_LABEL] : [])];
  const byKey = new Map(named.map((l) => [labelKey(l), l]));
  const respelt = adds.filter((l) => byKey.has(labelKey(l)) && byKey.get(labelKey(l)) !== l);
  if (!respelt.length) return said;
  return `${said} GitHub matches label names case-insensitively: ${respelt.map((l) => `\`${l}\` is \`${byKey.get(labelKey(l))}\``).join(', ')}.`;
}

function refuseKindText({ kind, why, states, awaiting, ref, tick }) {
  const statesRule = `its 状态模型 lists the six states as 「${KIND_RULE_STATES_ON_ISSUES}」 and says 「${KIND_RULE_AWAITING_MERGE_PR_ONLY}」`;
  const decisionRule = states.includes(DECISION_INBOX_LABEL) ? `, and of \`${DECISION_INBOX_LABEL}\` 「${KIND_RULE_DECISION_NEVER_ON_PR}」` : '';
  const never = 'removing a label is never refused.';
  if (kind === null || (kind !== KIND_PULL && kind !== KIND_ISSUE)) {
    const governed = [...states, ...(awaiting ? [GOVERNED_PR_AWAITING_MERGE_LABEL] : [])];
    return (
      `${ref}'s kind could not be read (${why ?? 'no kind'}), and ${tick(governed)} ${governed.length > 1 ? 'are' : 'is'} legal on only one kind — ${KIND_RULE_PATH}: ` +
      `${statesRule}${decisionRule} — so the write is refused rather than guessed; re-run once the card reads whole, and ${never}`
    );
  }
  if (kind === KIND_PULL && states.length) {
    return (
      `${tick(states)} ${states.length > 1 ? 'are pm card STATES' : 'is a pm card STATE'} and ${ref} is a pull request — ${KIND_RULE_PATH}: ` +
      `${statesRule}${decisionRule} — so a PR waiting on the maintainer carries \`${GOVERNED_PR_AWAITING_MERGE_LABEL}\` instead; ${never}`
    );
  }
  if (kind === KIND_ISSUE && awaiting) {
    return (
      `\`${GOVERNED_PR_AWAITING_MERGE_LABEL}\` is the pull-request inbox label and ${ref} is an issue — ${KIND_RULE_PATH}: ` +
      `「${KIND_RULE_AWAITING_MERGE_PR_ONLY}」 — so a card waiting on the maintainer's decision carries \`${DECISION_INBOX_LABEL}\` instead; ${never}`
    );
  }
  return null;
}

/**
 * A closed card whose target still claims work is in flight. Report-only: the
 * write is not blocked, because a seat re-labelling a closed card usually knows
 * why, and the standing `sweep-closed-cards.mjs --write` caller clears residue
 * on its own schedule with no seat channel involved.
 */
export function residueNote({ state, target = [] } = {}) {
  if (state !== 'closed') return null;
  const present = PM_RESIDUE_LABELS.filter((l) => (target ?? []).includes(l));
  if (present.length === 0) return null;
  return (
    `the card is CLOSED and the target still carries ${present.map((l) => `\`${l}\``).join(', ')} — residue that ` +
    'claims work is in flight. Not blocked, and not this tool\'s to decide: the half-state patrol\'s closed-card ' +
    'sweep clears it on its own schedule. Named here so the write is deliberate rather than accidental.'
  );
}

/**
 * Step ④'s verdict, in three buckets that mean three different things.
 *
 *   `missing`         — in the target, absent from the read-back. STRIPPED
 *                       UNDERNEATH by a concurrent whole-set writer (or the
 *                       write silently did not take). Re-add once, and REPORT.
 *   `survivedRemoval` — asked to be removed, still there. The directed DELETE
 *                       did not take; re-issuing it is not a repair, so this is
 *                       a mismatch.
 *   `concurrentAdds`  — present, never in the target, never asked to be removed.
 *                       ⛔ NOT a mismatch: an additive write by another seat is
 *                       precisely what additive-first exists to preserve. It is
 *                       printed because a seat should know the board moved.
 */
export function readBackVerdict({ target = [], removeCalls = [], readBack = [] } = {}) {
  const back = new Set(readBack);
  const targetSet = new Set(target);
  const removed = new Set(removeCalls);
  return {
    missing: target.filter((l) => !back.has(l)),
    survivedRemoval: removeCalls.filter((l) => back.has(l)),
    concurrentAdds: readBack.filter((l) => !targetSet.has(l) && !removed.has(l)),
  };
}

/** Is this verdict clean enough to exit 0? `concurrentAdds` deliberately does not count. */
export function verdictIsClean(verdict) {
  return (verdict?.missing?.length ?? 0) === 0 && (verdict?.survivedRemoval?.length ?? 0) === 0;
}

/**
 * The PATCH fallback body. `assignees` is ALWAYS present, even when no assignee
 * change was asked for — that is the echo, and it is the difference between a
 * label write and a label write that silently un-assigns the card.
 */
export function patchFallbackBody({ labelTarget = [], assigneeTarget = [] } = {}) {
  return { labels: [...labelTarget], assignees: [...assigneeTarget] };
}

/**
 * Step ③ as ONE relay stroke: the same additive verbs the direct plan issues,
 * in the same order, as the relay's actions. Pure. An empty plan packs to no
 * actions — and no dispatch leaves for it.
 */
export function relayActions({ issue, labels, assignees } = {}) {
  const out = [];
  if (labels?.addCalls?.length) out.push({ op: 'labels_add', issue, labels: [...labels.addCalls] });
  if (labels?.removeCalls?.length) out.push({ op: 'labels_remove', issue, labels: [...labels.removeCalls] });
  if (assignees?.addCalls?.length) out.push({ op: 'assign', issue, assignees: [...assignees.addCalls] });
  if (assignees?.removeCalls?.length) out.push({ op: 'unassign', issue, assignees: [...assignees.removeCalls] });
  return out;
}

/**
 * What an HTTP answer MEANS for the op that asked. Pure, because this is the
 * decision that routes between "try the fallback", "stop, nothing is measured"
 * and "that was a success spelled as a 404".
 *
 * Four answers a status alone cannot give:
 *
 *   - a `404` on a DELETE of ONE NAMED LABEL is the label already being gone.
 *     Idempotent success. On any other op a 404 is the egress refusing a path,
 *     because step ① already proved the card exists;
 *   - a `403`/`429` with `x-ratelimit-remaining: 0` is EXHAUSTION, not a shut
 *     channel. It must NOT reach the fallback: rate-limit refusal binds the
 *     identity, every seat on this board shares that identity, and continuing
 *     the same write through another channel is the same act as retrying;
 *   - `401`/`407` is the ROUTE or the credential — nothing about this card;
 *   - a thrown fetch (status 0) is the route too;
 *   - a 403 whose BODY is the egress proxy's ("not permitted through this
 *     proxy", a `documentation_url` that is not GitHub's) is the ROUTE as well
 *     — the request never reached the platform — so it is `prerequisite`,
 *     ⛔ never `ratelimit`: a proxy refusal carries no rate header, and an
 *     absent header is NOT a zero. Measured once as a zero, it wrote a
 *     30-minute STOP MARKER for the fleet's token key against a channel that
 *     was never spoken to.
 */
export function classifyHttp({ status, op, rateRemaining, body } = {}) {
  if (status === 200 || status === 201 || status === 204) return 'ok';
  if (status === 404 && op === 'label-delete') return 'idempotent';
  if (isProxyRefusal(body)) return 'prerequisite';
  // `x-ratelimit-remaining` must be PRESENT and zero; `Number(null)` is 0, which is how an absent header once read as exhaustion.
  const remaining = rateRemaining === null || rateRemaining === undefined || String(rateRemaining).trim() === '' ? null : Number(rateRemaining);
  if (status === 429) return 'ratelimit';
  if (status === 403 && remaining === 0) return 'ratelimit';
  if (status === 401 || status === 407 || status === 0) return 'prerequisite';
  if (status === 403 || status === 404 || status === 405) return 'refusal';
  return 'error';
}

/** A UTC stamp read by the act that prints it — never one carried from an earlier step. */
export function stampNow(now = new Date()) {
  return now.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const render = (values) => (values.length ? values.map((v) => `\`${v}\``).join(', ') : 'none');

// ---------------------------------------------------------------------------
// `--release` — the pure core of the silent-claim reclaim (header: `--release`).
// Every rule that decides whether a release happens is a function here, so the
// self-test drives the two fixture cards the protocol names — a knock older
// than the clock, and one younger — with zero network.
// ---------------------------------------------------------------------------

/**
 * The reclaim clock, in hours after an UNANSWERED knock. The protocol text
 * spells the same name and value (`RECLAIM_TEXT_PATH`), and the self-test
 * pins the two equal, so neither can move without the other.
 */
export const RECLAIM_AFTER_HOURS = 12;
export const RECLAIM_TEXT_PATH = '.claude/skills/pm-dispatch/references/triage-duties.md';

/**
 * The knock's first-line key — the owned-24h re-check as triage already
 * spells it on the board, read after any markdown heading marks. ONE
 * spelling: the protocol text names this one, and this tool recognises no
 * second.
 */
export const RECHECK_COMMENT_KEY = 'Owned-24h re-check:';

/** The transition a release writes. Both names are the imported ONE-OF vocabulary's; the self-test pins that. */
export const RELEASE_FROM = 'pm:dispatched';
export const RELEASE_TO = 'pm:queue';

/** The line this tool appends to the release comment, and the spelling of "no branch was ever pushed". */
export const RESUME_FROM_KEY = 'Resume-from:';
export const RESUME_FROM_NONE = 'none';
const RESUME_FROM_SHAPE = /^([^\s@]+)@([0-9a-fA-F]{7,40})$/;
/** Pages of 100 comments the silence read may walk before it refuses to judge an unexhausted thread. */
export const RELEASE_COMMENT_PAGE_CAP = 30;

/** The first line of a body — after one leading signature line (`stripSignatureLine`) — with its markdown heading marks and surrounding whitespace removed. Pure. */
export function firstLineKeyText(body) {
  const first = stripSignatureLine(body).split(/\r?\n/)[0] ?? '';
  return first.replace(/^\s*#+\s*/, '').trim();
}

/** Is this comment the knock — its first line, after heading marks, the re-check key? Pure. */
export function isRecheckComment(body) {
  return firstLineKeyText(body).startsWith(RECHECK_COMMENT_KEY);
}

/** `BRANCH@SHA` or `none`, parsed; `{ ok: false, error }` otherwise. Pure. */
export function parseResumeFrom(raw) {
  const value = String(raw ?? '').trim();
  if (value === RESUME_FROM_NONE) return { ok: true, none: true, branch: null, sha: null, line: `${RESUME_FROM_KEY} ${RESUME_FROM_NONE}` };
  const m = RESUME_FROM_SHAPE.exec(value);
  if (!m) {
    return {
      ok: false,
      error: `--resume-from must be \`BRANCH@SHA\` (7–40 hex) or \`${RESUME_FROM_NONE}\` when no branch was ever pushed, got \`${value || '(empty)'}\``,
    };
  }
  return { ok: true, none: false, branch: m[1], sha: m[2].toLowerCase(), line: `${RESUME_FROM_KEY} ${m[1]}@${m[2].toLowerCase()}` };
}

/** `13h 0m` — minutes, never seconds: the clock is hours and a reader schedules the next knock from it. */
export function formatHoursMinutes(ms) {
  const minutes = Math.max(0, Math.ceil(ms / 60_000));
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * The clock verdict: the knock's `created_at` against the SERVER's now, both
 * instants handed in — this function never reads a clock of its own. Pure.
 */
export function recheckAge({ createdAt, serverNow, hours = RECLAIM_AFTER_HOURS } = {}) {
  const created = Date.parse(createdAt);
  const now = Date.parse(serverNow);
  if (!Number.isFinite(created) || !Number.isFinite(now)) return { ok: false, error: `unreadable instant — knock \`${createdAt}\`, server \`${serverNow}\`` };
  const requiredMs = hours * 3_600_000;
  const ageMs = now - created;
  return { ok: true, ageMs, requiredMs, remainingMs: Math.max(0, requiredMs - ageMs), eligible: ageMs >= requiredMs };
}

/** The comments on the card that came AFTER the knock — anything here means the card was not silent. Pure. */
export function commentsAfter(comments, knock) {
  const at = Date.parse(knock?.created_at);
  // The same second is possible on a busy card: there the platform's id order is the order.
  return (Array.isArray(comments) ? comments : []).filter((c) => {
    if (c?.id === knock?.id) return false;
    const created = Date.parse(c?.created_at);
    return created > at || (created === at && Number(c?.id) > Number(knock?.id));
  });
}

/**
 * Why the operator's release text cannot be sent, or null. Judged by the
 * reader that OWNS the `Release:` line (`check-half-states`' marker, through
 * `markerMatches`), on the FIRST line alone — the state model's line-start key.
 * The `Resume-from:` line is this tool's to write, so a text carrying one is
 * refused rather than doubled. Pure.
 */
export function releaseTextRefusal(text) {
  const raw = String(text ?? '');
  if (raw.trim().length === 0) return 'the release comment is empty';
  // One leading signature line stands above the `Release:` line, never in its place (`stripSignatureLine`, #27113).
  const first = stripSignatureLine(raw).split(/\r?\n/)[0];
  if (!markerMatches(RELEASE_COMMENT_MARKER, first)) {
    return `the release comment's FIRST line must be the \`Release:\` line (session / reason / destination) — the state model's line-start key — got \`${first.slice(0, 80)}\``;
  }
  if (raw.split(/\r?\n/).some((line) => /^\s*>?\s*\**\s*Resume-from\s*:/i.test(line))) {
    return `the release comment already carries a \`${RESUME_FROM_KEY}\` line; that line is written by this tool from --resume-from, so remove it from the file`;
  }
  return null;
}

/**
 * The release comment as sent: the operator's text, then the resume line and
 * the clock reading this tool measured, judged by post-stamped's `judgeBody` in
 * comment mode — the ONE path `--comment-file` and post-stamped's own
 * `--comment` take: the stamp contract (`{{NOW}}` substituted, its refusals
 * applied), the signature first line, and the comment-mode keyed-line readers.
 * Returns `judgeBody`'s answer: `{ ok: true, rendered }` or `{ ok: false,
 * rendered, text }`. Pure given the instants.
 */
export function composeReleaseBody({ text, resume, knock, serverNow, age, nowMs, tierEvidence = null } = {}) {
  // Both instants are READINGS taken off the board by this act, so they are
  // declared as `{{WAS:…}}` — the stamp contract's spelling for a quoted
  // clock — at seconds grain, beside whatever `{{NOW}}` the operator stamped.
  const seconds = (instant) => `${new Date(Date.parse(instant)).toISOString().slice(0, 19)}Z`;
  const provenance =
    `Released by \`label-write.mjs --release\`: re-check ${knock.id} ({{WAS:${seconds(knock.created_at)}}}) unanswered for ` +
    `${formatHoursMinutes(age.ageMs)} on the server clock {{WAS:${seconds(serverNow)}}}, at or past \`RECLAIM_AFTER_HOURS = ${RECLAIM_AFTER_HOURS}\`.`;
  const raw = `${String(text).replace(/\s+$/, '')}\n\n${resume.line}\n${provenance}`;
  return judgeBody(raw, { mode: 'comment', tierEvidence }, nowMs, 'label-write');
}

/**
 * The ONE stroke: the comment first, then the same additive verbs the direct
 * plan would issue. Every action names the card — a seat post is not here and
 * cannot be. Pure.
 */
export function releaseActions({ issue, body, labels, assignees } = {}) {
  return [relayAction({ mode: 'comment', number: issue }, body), ...relayActions({ issue, labels, assignees })];
}

/** The landing ops `--land` appends, in `rest-channel.md`'s order: ready first — auto-merge on a draft stores nothing. */
/** The claim state a claim stroke adds; with a folded `Claim:` comment it is the stroke the zone scope gate asks. */
export const CLAIM_STATE_LABEL = 'pm:dispatched';

/** Is this fold a claim stroke — `--add pm:dispatched` beside a comment that opens `Claim:`? Pure. */
export function isClaimStroke(options, body) {
  return (options?.add ?? []).some((l) => labelKey(l) === labelKey(CLAIM_STATE_LABEL)) && openingClaimLine(body) !== null;
}

export const LAND_OPS = Object.freeze(['pr_ready', 'automerge_enable']);

/**
 * `--comment-file`'s ONE stroke (header): `--release`'s shape — the comment, then the additive verbs — and under
 * `--land` the landing ops after them: both on a draft, `automerge_enable` alone on a pull that already reads ready
 * (`ready`; header: `--land` on a pull that is already ready). Pure.
 */
export function foldActions({ issue, body, labels, assignees, land = false, ready = false } = {}) {
  const landing = land ? LAND_OPS.filter((op) => !(ready === true && op === 'pr_ready')) : [];
  return [...releaseActions({ issue, body, labels, assignees }), ...landing.map((op) => ({ op, pull: issue }))];
}

// ---------------------------------------------------------------------------
// Transport — one shape for every call, so `classifyHttp` sees the same fields
// whatever went wrong. ⛔ Nothing here throws on an HTTP status: a refusal is
// an observation this tool routes on, not an exception it unwinds through.
// ---------------------------------------------------------------------------

async function rest(path, { method = 'GET', body = null } = {}) {
  // ⏱ The throttle (#19572), on the write verbs only. `paceWrite` reserves
  // this write's slot and sleeps the minimum gap; a spent budget or a live stop
  // marker refuses here and the request is never made.
  const paced = isWriteMethod(method);
  if (paced) await paceWrite({ token: TOKEN, kind: `label-write ${method}` });
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    if (paced) releaseWriteLease(); // ⏱ rule ④: no response will come, so the fleet's turn ends here
    return { status: 0, rateRemaining: null, json: null, detail: e?.message ?? 'fetch threw', call: `${method} ${path}` };
  }
  const rateRemaining = res.headers.get('x-ratelimit-remaining');
  let json = null;
  if (res.status !== 204) {
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  }
  // ⏱ …and the other half: a back-off signal in this answer writes the stop
  // marker every later write by this token is refused against. `classifyHttp`'s
  // own verdict is handed over rather than re-derived there.
  if (paced) {
    noteResponse({
      token: TOKEN,
      status: res.status,
      headers: res.headers,
      body: json,
      verdict: classifyHttp({ status: res.status, rateRemaining: rateRemaining === null ? null : Number(rateRemaining) }),
    });
  }
  return {
    status: res.status,
    rateRemaining: rateRemaining === null ? null : Number(rateRemaining),
    json,
    detail: typeof json?.message === 'string' ? json.message : '',
    call: `${method} ${path}`,
    // The SERVER's clock, as this answer carried it — the only clock `--release` reads an age from.
    date: res.headers.get('date'),
  };
}

const enc = (s) => encodeURIComponent(s);

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function parseOptions(argv) {
  const opts = {
    repo: null,
    issue: null,
    add: [],
    remove: [],
    assign: [],
    unassign: [],
    clearAssignees: false,
    allowTwoStates: false,
    dryRun: false,
    json: false,
    release: false,
    land: false,
    handoff: false,
    recheckComment: null,
    commentFile: null,
    resumeFrom: null,
    tierEvidence: null,
  };
  const collect = { '--add': 'add', '--remove': 'remove', '--assign': 'assign', '--unassign': 'unassign' };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const inline = eq === -1 ? null : arg.slice(eq + 1);
    const value = () => (inline === null ? argv[++i] : inline);

    if (flag === '--repo') opts.repo = value();
    else if (flag === '--issue') opts.issue = value();
    else if (collect[flag]) opts[collect[flag]].push(value() ?? '');
    else if (flag === '--clear-assignees') opts.clearAssignees = true;
    else if (flag === '--allow-two-states') opts.allowTwoStates = true;
    else if (flag === '--dry-run') opts.dryRun = true;
    else if (flag === '--json') opts.json = true;
    else if (flag === '--release') opts.release = true;
    else if (flag === '--land') opts.land = true;
    else if (flag === '--handoff') opts.handoff = true;
    else if (flag === '--recheck-comment') opts.recheckComment = value();
    else if (flag === '--comment-file') opts.commentFile = value();
    else if (flag === '--resume-from') opts.resumeFrom = value();
    else if (flag === '--tier-evidence') opts.tierEvidence = value() ?? '';
    else return { ok: false, error: `unrecognised option \`${flag}\`` };
  }

  // A retired lane alias is written as its lane (header), before any target is computed; --remove stays literal.
  const lanes = rewriteRetiredLaneLabels(parseList(opts.add));
  opts.add = lanes.labels;
  opts.laneRewrites = lanes.rewrites;
  opts.remove = parseList(opts.remove);
  opts.assign = parseList(opts.assign);
  opts.unassign = parseList(opts.unassign);

  if (opts.issue === null || opts.issue === undefined) return { ok: false, error: '--issue N is required' };
  const issue = Number(opts.issue);
  if (!Number.isInteger(issue) || issue <= 0) return { ok: false, error: `--issue must be a positive integer, got \`${opts.issue}\`` };
  opts.issue = issue;

  if (!opts.repo) opts.repo = resolveSweepRepo(process.env).repo;
  if (!/^[\w.-]+\/[\w.-]+$/.test(opts.repo)) return { ok: false, error: `--repo must be owner/name, got \`${opts.repo}\`` };

  // ── `--release` owns its plan: the transition is fixed, so no label or assignee flag may ride beside it ──
  const releaseOnly = ['--recheck-comment', '--resume-from'].filter((f, k) => [opts.recheckComment, opts.resumeFrom][k] !== null);
  if (!opts.release && releaseOnly.length) return { ok: false, error: `${releaseOnly.join(', ')} belong to --release and mean nothing without it` };
  if (opts.release) {
    if (opts.handoff) return { ok: false, error: '--handoff hands a pull request to its approvers; a --release moves an issue out of a claim — the two never share a stroke' };
    if (opts.land) return { ok: false, error: '--land readies and arms a pull request; a --release moves an issue out of a claim — the two never share a stroke' };
    if (opts.add.length || opts.remove.length || opts.assign.length || opts.unassign.length || opts.clearAssignees || opts.allowTwoStates) {
      return { ok: false, error: `--release writes exactly \`${RELEASE_FROM}\` → \`${RELEASE_TO}\` and clears every assignee; --add/--remove/--assign/--unassign/--clear-assignees/--allow-two-states are refused beside it` };
    }
    const knock = Number(opts.recheckComment);
    if (opts.recheckComment === null || !Number.isInteger(knock) || knock <= 0) {
      return { ok: false, error: `--release needs --recheck-comment ID, the owned-24h re-check comment's id — ⛔ no release without the knock, got \`${opts.recheckComment ?? '(absent)'}\`` };
    }
    opts.recheckComment = knock;
    if (!opts.commentFile) return { ok: false, error: '--release needs --comment-file PATH, the `Release:` comment with its three provenance items' };
    const resume = parseResumeFrom(opts.resumeFrom);
    if (opts.resumeFrom === null) return { ok: false, error: `--release needs --resume-from BRANCH@SHA (the claim's branch at its last pushed sha) or \`${RESUME_FROM_NONE}\`` };
    if (!resume.ok) return { ok: false, error: resume.error };
    opts.resume = resume;
    return { ok: true, options: opts };
  }

  const bothLabels = opts.add.filter((l) => opts.remove.includes(l));
  if (bothLabels.length) return { ok: false, error: `${render(bothLabels)} is in both --add and --remove; a write cannot mean both` };
  const bothUsers = opts.assign.filter((l) => opts.unassign.includes(l));
  if (bothUsers.length) return { ok: false, error: `${render(bothUsers)} is in both --assign and --unassign` };
  if (opts.clearAssignees && (opts.assign.length || opts.unassign.length)) {
    return { ok: false, error: '--clear-assignees cannot be combined with --assign/--unassign' };
  }
  if (opts.tierEvidence !== null && !opts.commentFile) return { ok: false, error: '--tier-evidence PATH is the transcript behind a `## Contract review` record or a decision analysis naming CONTRACT_REVIEW_TIER, and travels with --comment-file PATH; alone it judges nothing' };
  if (opts.tierEvidence === '') return { ok: false, error: '--tier-evidence names no file: pass the reviewing or analysing run\'s transcript, --tier-evidence PATH' };
  // ── `--handoff` owns its plan (header): the label is fixed, the reviewers and the author's assignment are read ──
  if (opts.handoff) {
    if (opts.land) return { ok: false, error: '--handoff hands a pull to its approvers BEFORE the authorized approval and --land arms one AFTER it — the two never share a stroke' };
    if (opts.add.length || opts.remove.length || opts.assign.length || opts.unassign.length || opts.clearAssignees || opts.allowTwoStates) {
      return { ok: false, error: `--handoff writes its own plan — \`${GOVERNED_PR_AWAITING_MERGE_LABEL}\` on, every uncovered approver requested and an approver who is the author assigned — so --add/--remove/--assign/--unassign/--clear-assignees/--allow-two-states are refused beside it` };
    }
    if (!opts.commentFile && !opts.dryRun) return { ok: false, error: '--handoff needs --comment-file PATH, the signed approval-request comment; only --dry-run, which sends nothing, may omit it' };
    opts.add = [GOVERNED_PR_AWAITING_MERGE_LABEL];
    return { ok: true, options: opts };
  }
  if (opts.land && !opts.commentFile) return { ok: false, error: '--land folds the landing into a verdict comment\'s stroke and needs --comment-file PATH; a bare landing is the relay actions file `rest-channel.md` spells' };
  const planned = opts.add.length || opts.remove.length || opts.assign.length || opts.unassign.length || opts.clearAssignees;
  if (opts.commentFile && !planned && !opts.land) {
    return { ok: false, error: '--comment-file with nothing to fold beside it is a lone comment — post-stamped\'s write (`post-stamped.mjs --comment=N`); pass a label/assignee change or --land' };
  }
  if (!planned && !opts.commentFile) {
    return { ok: false, error: 'nothing to write — pass at least one of --add / --remove / --assign / --unassign / --clear-assignees' };
  }

  return { ok: true, options: opts };
}

const USAGE = [
  'label-write — the four-step label/assignee write (取现集 → 只增删目标 → 写合并集 → 回读 diff), as ONE spelling.',
  '',
  '  node scripts/pm/label-write.mjs --issue N [--repo OWNER/NAME] [--add a,b] [--remove c,d]',
  '                                  [--assign login] [--unassign login | --clear-assignees]',
  '                                  [--allow-two-states] [--dry-run] [--json]',
  '  node scripts/pm/label-write.mjs --issue N --release --recheck-comment ID --comment-file PATH',
  `                                  --resume-from BRANCH@SHA|${RESUME_FROM_NONE} [--repo OWNER/NAME] [--dry-run] [--json]`,
  '  node scripts/pm/label-write.mjs --issue N [label/assignee flags] --comment-file PATH [--tier-evidence PATH] [--land] [--dry-run] [--json]',
  '  node scripts/pm/label-write.mjs --issue PR --comment-file PATH --handoff [--dry-run] [--json]   (--dry-run may omit the file)',
  '  node scripts/pm/label-write.mjs --preflight FILE   (a round\'s planned label-write, post-stamped and issue-create rows judged, none sent; every refusal at once)',
  '  node scripts/pm/label-write.mjs --self-test',
  '',
  `  --release reclaims a SILENT claim: ${RELEASE_FROM} → ${RELEASE_TO}, every assignee cleared, behind the \`Release:\``,
  `  comment in PATH — in ONE relay stroke, RELAY-ONLY. It refuses unless the owned-24h re-check ID (first line`,
  `  \`${RECHECK_COMMENT_KEY}\`) is on this card, is its NEWEST comment, and is at least RECLAIM_AFTER_HOURS=${RECLAIM_AFTER_HOURS} h old on`,
  '  the SERVER clock; a younger knock prints how long remains. BRANCH@SHA is checked against the branch tip and',
  `  against open pulls on that head, and is written as \`${RESUME_FROM_KEY} BRANCH@SHA\` for the next claimant.`,
  '',
  '  --comment-file PATH beside a label/assignee change folds the comment (a Claim:, a Release:, a verdict) into the',
  '  SAME stroke, comment first, judged by post-stamped\'s own path (stamp, signature, keyed lines); --land appends',
  '  pr_ready then automerge_enable on a pull request. RELAY-ONLY; every part is read back on its own ④ line.',
  '  --land on a pull whose title carries `!` or whose body declares a narrowing (either line) first needs a `success` check run',
  '  named `Dogfood battery (opt-in)` on the head sha (label `needs:dogfood-battery`), and a diff that leaves that lane alone; else exit 2.',
  '  A `## Contract review` record or a decision analysis naming CONTRACT_REVIEW_TIER folds only with --tier-evidence PATH,',
  '  the reviewing or analysing run\'s transcript, passed by verify-review-tier.mjs (post-stamped\'s rule; the path stays local),',
  '  or, a record only, on its `--template --declared` line where the host keeps no session transcript (ruling 7463159328).',
  '  --handoff hands a Tier H pull to its approvers in ONE stroke: the request comment, `pm:awaiting-merge`, the',
  '  author-approver assigned, every other uncovered GOVERNED_APPROVERS account requested; read back with H43 and H48.',
  '  Refused (exit 2, zero writes) unless check-governed-merges --pr reads Tier H (or the size limb) and the thread holds',
  '  a seat ACCEPT newer than the head, a same-head trusted Contract review PASS at its Served-tier, and a brief.',
  '',
  '  Additive `POST .../labels` and directed `DELETE .../labels/{name}` first — neither can strip a',
  '  label a concurrent seat wrote. A platform refusal falls back ONCE to `PATCH .../issues/{n}` with',
  '  the full target set AND the current assignees echoed, then reads back either way.',
  '  ⛔ Never `PUT .../labels` and ⛔ never MCP `issue_write` (lock 1 denies it).',
  '',
  '  OS_FLEET_TRANSPORT=direct|dispatch|auto (default auto): dispatch packs step ③ into ONE repository_dispatch the',
  '  fleet-write relay executes as objectstack-fleet[bot]; auto takes it in a cloud seat container (the seat\'s session is',
  "  read from the container's CLAUDE_CODE_REMOTE_SESSION_ID; OS_FLEET_SESSION overrides it — a local checkout, a test)",
  '  and direct elsewhere. Steps ①, ② and ④ are the same either way.',
  '',
  '  Exits: 0 landed+read-back · 2 usage · 3 prerequisite (no token/route, or rate-limit exhausted)',
  '         4 read-back disagrees with the target · 5 every channel refused · 6 dispatched but UNCONFIRMED.',
].join('\n');

// ---------------------------------------------------------------------------
// The four steps. `call` is injected so `--self-test` drives every branch —
// including the ones a live board cannot be made to produce on demand (a label
// stripped underneath, a channel that refuses one verb and accepts another).
// ---------------------------------------------------------------------------

const labelNamesOf = (raw) => (Array.isArray(raw) ? raw : []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
const loginsOf = (raw) => (Array.isArray(raw) ? raw : []).map((a) => (typeof a === 'string' ? a : a?.login)).filter(Boolean);

export async function runLabelWrite(options, deps = {}) {
  const call = deps.call ?? rest;
  const send = deps.send ?? sendFleetWrite;
  const route = deps.route ?? (await resolveRoute(process.env));
  const clock = deps.now ?? (() => new Date());
  const emit = deps.log ?? ((line) => console.log(line));
  const lines = [];
  const stamp = () => stampNow(clock());
  const record = (line) => {
    lines.push(line);
    emit(line);
  };

  const { repo, issue } = options;
  const base = `/repos/${repo}/issues/${issue}`;
  const httpCalls = [];
  const result = (exit, extra = {}) => ({ exit, repo, issue, lines, httpCalls, ...extra });

  const doCall = async (op, path, init) => {
    const r = await call(path, init);
    const verdict = classifyHttp({ status: r.status, op, rateRemaining: r.rateRemaining });
    httpCalls.push({ op, call: r.call, status: r.status, verdict, detail: r.detail ?? '' });
    return { ...r, verdict };
  };

  // ── ① 取现集 ──────────────────────────────────────────────────────────────
  const read = await doCall('card-read', base, {});
  if (read.verdict !== 'ok') {
    record(`[${stamp()}] ① read — COULD NOT READ: ${read.call} -> HTTP ${read.status}${read.detail ? ` (${read.detail})` : ''}`);
    if (read.verdict === 'ratelimit' || read.verdict === 'prerequisite') {
      record(reportPrerequisite(read));
      return result(EXIT_PREREQUISITE, { stoppedAt: 1 });
    }
    record(
      `[${stamp()}] ⛔ NOTHING WAS WRITTEN. A ${read.status} on the card READ means this seat has no channel to ` +
        `${repo} at all (or the card number is wrong — the body above says which). ${HANDOFF}`,
    );
    return result(EXIT_PLATFORM_REFUSAL, { stoppedAt: 1 });
  }

  const currentLabels = labelNamesOf(read.json?.labels);
  const currentAssignees = loginsOf(read.json?.assignees);
  const state = read.json?.state ?? null;
  record(
    `[${stamp()}] ① 取现集 — ${repo}#${issue} (${state}) carries ${currentLabels.length} label(s): ${render(currentLabels)}` +
      ` · ${currentAssignees.length} assignee(s): ${render(currentAssignees)}`,
  );

  // ── ② 只增删目标 ──────────────────────────────────────────────────────────
  const labels = computeLabelTarget({ current: currentLabels, add: options.add, remove: options.remove });
  const assignees = computeAssigneeTarget({
    current: currentAssignees,
    assign: options.assign,
    unassign: options.unassign,
    clearAll: options.clearAssignees,
  });
  for (const r of options.laneRewrites ?? []) record(`[${stamp()}] ② rewritten — ${retiredLaneRewriteLine(r)}`);
  record(
    `[${stamp()}] ② 目标 labels — ${labels.target.length}: ${render(labels.target)}` +
      ` · POST ${render(labels.addCalls)} · DELETE ${render(labels.removeCalls)}` +
      ` · already present, no call ${render(labels.noopAdds)} · already absent, no call ${render(labels.noopRemoves)}`,
  );
  record(
    `[${stamp()}] ② 目标 assignees — ${assignees.target.length}: ${render(assignees.target)}` +
      ` · add ${render(assignees.addCalls)} · remove ${render(assignees.removeCalls)}`,
  );

  const residue = residueNote({ state, target: labels.target });
  if (residue) record(`[${stamp()}] ② note — ${residue}`);

  // The kind rule (header) — asked of what this write ADDS, on step ①'s own read; no flag lets it through.
  const targetKind = readTargetKind(read.json);
  const wrongKind = refuseKindLabels({ ...targetKind, add: options.add, ref: `${repo}#${issue}` });
  if (wrongKind) {
    record(`[${stamp()}] ② REFUSED — ${wrongKind}`);
    record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
    return result(EXIT_USAGE, { stoppedAt: 2, refusal: wrongKind, kind: targetKind.kind });
  }

  const twoStates = refuseTwoStates(labels.target);
  if (twoStates && !options.allowTwoStates) {
    record(`[${stamp()}] ② REFUSED — ${twoStates}`);
    record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
    return result(EXIT_USAGE, { stoppedAt: 2, refusal: twoStates });
  }
  if (twoStates) record(`[${stamp()}] ② --allow-two-states — letting it through, declared: ${twoStates}`);

  // The stateless write (header) — on step ①'s own read; no flag lets it through, because every legal exit is a state.
  // `options.closes` is the third exit declared IN-PROCESS by a caller whose same act closes the card (close-cards'
  // direct strip, its `PATCH state: closed` next) — ⛔ never a CLI flag: `parseOptions` has no spelling that sets it.
  const statelessAsked = { state, kind: targetKind.kind, current: currentLabels, target: labels.target, currentAssignees, assigneeTarget: assignees.target };
  const stateless = refuseStatelessWrite({ ...statelessAsked, closes: options.closes === true });
  if (stateless) {
    record(`[${stamp()}] ② REFUSED — ${stateless}`);
    record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
    return result(EXIT_USAGE, { stoppedAt: 2, refusal: stateless });
  }
  if (options.closes === true && refuseStatelessWrite(statelessAsked)) {
    record(
      `[${stamp()}] ② stateless — passes on the caller's in-process \`closes\`: the same act closes this card next, which is ` +
        `the rule's third exit (${STATELESS_RULE_PATH}). If that close does not land, the caller owns the HALF-WRITE it leaves.`,
    );
  }

  // The first-touch existence test (header) — asked only of a fold, on the target, before the transport.
  if (options.commentFile) {
    let audit = '';
    try {
      audit = (deps.readText ?? ((p) => readFileSync(p, 'utf8')))(options.commentFile);
    } catch {
      audit = ''; // an unreadable comment file is no audit here; the fold below reports the file itself
    }
    const existence = firstTouchExistenceRefusal({ target: labels.target, comment: audit, ref: `${repo}#${issue}` });
    if (existence) {
      record(`[${stamp()}] ② REFUSED — ${existence}`);
      record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
      return result(EXIT_USAGE, { stoppedAt: 2, refusal: existence });
    }
  }

  // The hand-set grade (header) — asked only of a write that changes a grade the card carries: one events read, then.
  const grades = gradesChanged({ current: currentLabels, target: labels.target });
  if (grades.length) {
    let folded = '';
    try {
      folded = options.commentFile ? (deps.readText ?? ((p) => readFileSync(p, 'utf8')))(options.commentFile) : '';
    } catch {
      folded = ''; // an unreadable comment file cites nothing here; the fold below reports the file itself
    }
    const rulingRef = hasRulingRef(folded);
    // The write and the read agree (header): a fold that names every grade it writes is read later as his; any other
    // `Ruling-ref:` is asked as if it were absent, and may pass only where the fleet may change the grade anyway.
    const written = gradeKeys(labels.target).filter((g) => !gradeKeys(currentLabels).includes(g));
    const named = rulingRef && written.every((g) => hasGradeRuling(folded, g));
    const events = named ? [] : await readLabelEvents({ doCall, base });
    const since = named ? null : rulingCommentsSince({ grades, events });
    const comments = since ? await readRulingComments({ doCall, base, since }) : [];
    const handSet = refuseHandSetGrade({ grades, events, comments, rulingRef: named, ref: `${repo}#${issue}` });
    if (handSet) {
      const refusal = rulingRef ? unnamedGradeRuling(handSet, written) : handSet;
      record(`[${stamp()}] ② REFUSED — ${refusal}`);
      record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
      return result(EXIT_USAGE, { stoppedAt: 2, refusal });
    }
    if (named) record(`[${stamp()}] ② grade — ${render(grades)} changes under the comment's \`${RULING_REF_KEY}\` line, which names ${render(written) || 'no new grade'}: from here it reads as the maintainer's (${HAND_SET_RULE_PATH}).`);
    else record(`[${stamp()}] ② grade — ${render(grades)} was set by the fleet (its newest \`labeled\` event carries an app or a bot actor)${rulingRef ? `; the comment's \`${RULING_REF_KEY}\` line names no grade this write sets, so ${render(written)} will read as the fleet's own — a grade on the maintainer's word opens it ${written.map((g) => `\`${RULING_REF_KEY} ${g}\``).join(' / ')}` : ''}.`);
  }

  // The open ask (header) — asked only of a write that puts `pm:dispatched` on an open issue; every read is the hold's.
  {
    let folded = '';
    try {
      folded = options.commentFile ? (deps.readText ?? ((p) => readFileSync(p, 'utf8')))(options.commentFile) : '';
    } catch {
      folded = ''; // an unreadable comment file cites nothing here; the fold below reports the file itself
    }
    const askGet = async (path) => {
      const r = await doCall(/\/comments\?/u.test(path) ? 'comments-list' : 'card-read', path, {});
      return { status: r.status, json: r.json };
    };
    const ask = await dispatchAskHold({ repo, issue, card: read.json, isPull: targetKind.kind === KIND_PULL, current: currentLabels, target: labels.target, foldedRuling: foldedAskRuling(folded), get: askGet });
    if (ask.refusal) {
      record(`[${stamp()}] ② REFUSED — ${ask.refusal}`);
      record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
      return result(EXIT_USAGE, { stoppedAt: 2, refusal: ask.refusal });
    }
    if (ask.asked) record(`[${stamp()}] ② ask — ${ask.note}`);
  }

  // ── `--comment-file`: the comment (and `--land`) folded into this ONE stroke, RELAY-ONLY (header) ──
  if (options.commentFile || options.handoff) {
    const readText = deps.readText ?? ((p) => readFileSync(p, 'utf8'));
    const handoffDeps = { tierReading: deps.tierReading, recognisers: deps.recognisers, approvers: deps.approvers, gitReader: deps.gitReader, ruledArm: deps.ruledArm };
    const folded = await foldStroke({ options, repo, issue, base, labels, assignees, kind: targetKind.kind, card: read.json, route, send, clock, readText, record, stamp, result, doCall, httpCalls, handoffDeps });
    // A landed `pm:blocked` fold raises each lower fleet-set blocker grade (`label-write.blocker-grade.mjs`).
    return raiseBlockerGrades({ folded, options, repo, issue, labels, card: read.json, read: (path) => doCall('blocker-read', path, {}), strokeDeps: { call, send, route, now: clock, readText }, lw: { runLabelWrite, parseOptions, EXIT_OK, EXIT_PREREQUISITE, HAND_SET_RULE_PATH }, record, stamp });
  }
  noteUnfoldedBlockers({ options, repo, issue, labels, card: read.json, record, stamp });

  const fallbackBody = patchFallbackBody({ labelTarget: labels.target, assigneeTarget: assignees.target });

  // ── the transport, said out loud before anything leaves ───────────────────
  if (route.error) {
    record(`[${stamp()}] ③ PREREQUISITE NOT MET — ${route.error}`);
    record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
    return result(EXIT_PREREQUISITE, { stoppedAt: 3, labels, assignees, transport: route.transport });
  }
  record(`[${stamp()}] ③ transport ${route.transport} — ${route.reason}`);

  if (options.dryRun) {
    record(`[${stamp()}] ③ DRY RUN — no request made. The one fallback body, if every additive verb is refused: ${JSON.stringify(fallbackBody)}`);
    record(`[${stamp()}] ④ read-back SKIPPED — ⛔ a dry run proves the PLAN and never the board.`);
    return result(EXIT_OK, { dryRun: true, labels, assignees, fallbackBody });
  }

  // ── ③ 写合并集 — additive POST and directed DELETE first ──────────────────
  const plan = [];
  if (labels.addCalls.length) plan.push(['label-add', `${base}/labels`, { method: 'POST', body: { labels: labels.addCalls } }]);
  for (const name of labels.removeCalls) plan.push(['label-delete', `${base}/labels/${enc(name)}`, { method: 'DELETE' }]);
  if (assignees.addCalls.length) plan.push(['assignee-add', `${base}/assignees`, { method: 'POST', body: { assignees: assignees.addCalls } }]);
  if (assignees.removeCalls.length) plan.push(['assignee-remove', `${base}/assignees`, { method: 'DELETE', body: { assignees: assignees.removeCalls } }]);

  if (plan.length === 0) {
    record(`[${stamp()}] ③ 写 — 0 calls: the target already equals the current set. An idempotent no-op is a success, not a skip.`);
  }

  // ── ③ via the relay: the SAME verbs, packed into one dispatch ─────────────
  let stopReason = null;
  let relay = null;
  if (route.transport === 'dispatch' && plan.length > 0) {
    const actions = relayActions({ issue, labels, assignees });
    const packed = packRequest({ repo, session: route.session, actions });
    if (!packed.ok) {
      record(relayRefusalText(packed.errors));
      record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
      return result(EXIT_USAGE, { stoppedAt: 3, labels, assignees, transport: route.transport });
    }
    record(`[${stamp()}] ③ 写 (relay) — ONE dispatch, request ${packed.payload.request_id}: ${actions.map((a) => a.op).join(' · ')}`);
    const sent = await send(packed.payload, { token: TOKEN, judge: readBackJudge(), log: (line) => record(`      ${line}`) });
    httpCalls.push({ op: 'relay', call: `dispatch ${packed.payload.request_id}`, status: sent.status, verdict: sent.state, detail: sent.run?.url ?? sent.detail ?? '' });
    if (sent.ok) {
      relay = sent;
    } else if (sent.state === 'no-run' || sent.state === 'timeout') {
      // ⛔ Under EVERY transport request, `auto` included: the dispatch was accepted, or its answer was lost, and it may
      // still run, so a direct write here would be the same stroke booked against the seat's personal account — and
      // possibly a second one.
      record(unconfirmedText(sent, 'label-write'));
      return result(EXIT_UNCONFIRMED, { stoppedAt: 3, labels, assignees, transport: route.transport, relay: sent });
    } else {
      record(`[${stamp()}] ③ relay ${sent.state === 'refused' ? 'REFUSED the dispatch' : 'run FAILED'} — ${sent.detail}${sent.run?.url ? ` ${sent.run.url}` : ''}. ⛔ Not retried and not fallen back: go READ the run and the card.`);
      return result(exitForResult(sent), { stoppedAt: 3, labels, assignees, transport: route.transport, relay: sent });
    }
  }

  // ── ③ direct: the additive verbs, one call each ───────────────────────────
  if (relay === null) {
    for (const [op, path, init] of plan) {
      const r = await doCall(op, path, init);
      record(`[${stamp()}] ③ 写 — ${r.call} -> HTTP ${r.status} (${r.verdict})${r.detail ? ` — ${r.detail}` : ''}`);
      if (r.verdict === 'ok') continue;
      if (r.verdict === 'idempotent') {
        record(`[${stamp()}] ③ …404 on a directed DELETE is the label already being gone. Idempotent success, ⛔ not a refusal.`);
        continue;
      }
      stopReason = r;
      break;
    }
  }

  if (stopReason?.verdict === 'ratelimit') {
    record(
      `[${stamp()}] ③ RATE-LIMIT EXHAUSTED (x-ratelimit-remaining 0). ⛔ NOT falling back: a rate-limit refusal binds ` +
        'the IDENTITY, every seat on this board shares it, and continuing the same write through another channel is ' +
        'the same act as retrying. Stop, let the window reset, and re-run this exact command.',
    );
    record(`[${stamp()}] ⛔ The board may be PARTIALLY written — the calls above say which landed. Re-running is safe: every step is idempotent.`);
    return result(EXIT_PREREQUISITE, { stoppedAt: 3, labels, assignees });
  }
  if (stopReason?.verdict === 'prerequisite') {
    record(reportPrerequisite(stopReason));
    return result(EXIT_PREREQUISITE, { stoppedAt: 3, labels, assignees });
  }

  let fallbackUsed = false;
  if (stopReason?.verdict === 'refusal') {
    fallbackUsed = true;
    record(
      `[${stamp()}] ③ fallback — the additive verb was REFUSED, so ONE whole-set \`PATCH ${base}\` with the full target ` +
        `AND the current assignees echoed back: ${JSON.stringify(fallbackBody)}`,
    );
    record(
      `[${stamp()}] ③ …the echo is not decoration: a whole-set card write CLEARS every field it does not pass, so a ` +
        'body carrying `labels` alone silently un-assigns the card. Step ④ below is the only detection this verb has.',
    );
    const patched = await doCall('card-patch', base, { method: 'PATCH', body: fallbackBody });
    record(`[${stamp()}] ③ fallback — ${patched.call} -> HTTP ${patched.status} (${patched.verdict})${patched.detail ? ` — ${patched.detail}` : ''}`);
    if (patched.verdict === 'ratelimit' || patched.verdict === 'prerequisite') {
      record(reportPrerequisite(patched));
      return result(EXIT_PREREQUISITE, { stoppedAt: 3, labels, assignees, fallbackUsed });
    }
    if (patched.verdict !== 'ok') {
      record(`[${stamp()}] ③ REFUSED ON EVERY CHANNEL — additive POST/DELETE and the whole-set PATCH both. ${HANDOFF}`);
      return result(EXIT_PLATFORM_REFUSAL, { stoppedAt: 3, labels, assignees, fallbackUsed });
    }
  } else if (stopReason) {
    record(
      `[${stamp()}] ③ stopped on an API error (HTTP ${stopReason.status}) — ⛔ not a channel refusal, so no fallback. ` +
        'Step ④ below reports what actually landed.',
    );
  }

  // ── ④ 回读 diff 对 union(现集, 增删) ───────────────────────────────────────
  const back = await doCall('card-read', base, {});
  if (back.verdict !== 'ok') {
    record(
      `[${stamp()}] ④ read-back — COULD NOT READ (${back.call} -> HTTP ${back.status}). ⛔ NOT MEASURED: the write above ` +
        'may or may not have landed, and a write nobody read back is exactly what the four steps exist to forbid. ' +
        'Re-run this command when the route is back — every step is idempotent.',
    );
    return result(EXIT_PREREQUISITE, { stoppedAt: 4, labels, assignees, fallbackUsed });
  }

  let backLabels = labelNamesOf(back.json?.labels);
  const backAssignees = loginsOf(back.json?.assignees);
  record(`[${stamp()}] ④ 回读 — ${backLabels.length} label(s): ${render(backLabels)} · ${backAssignees.length} assignee(s): ${render(backAssignees)}`);

  let verdict = readBackVerdict({ target: labels.target, removeCalls: labels.removeCalls, readBack: backLabels });
  let reAdded = [];
  if (verdict.missing.length) {
    reAdded = [...verdict.missing];
    record(
      `[${stamp()}] ④ STRIPPED UNDERNEATH — ${render(verdict.missing)} is in the target and missing from the read-back. ` +
        'A concurrent whole-set writer erased it inside this round trip (the measured window on PR #10698 was one second). ' +
        'Re-adding ONCE and REPORTING it — ⛔ this is a finding, not a retry loop.',
    );
    const again = await doCall('label-add', `${base}/labels`, { method: 'POST', body: { labels: verdict.missing } });
    record(`[${stamp()}] ④ re-add — ${again.call} -> HTTP ${again.status} (${again.verdict})`);
    const second = await doCall('card-read', base, {});
    if (second.verdict === 'ok') {
      backLabels = labelNamesOf(second.json?.labels);
      verdict = readBackVerdict({ target: labels.target, removeCalls: labels.removeCalls, readBack: backLabels });
      record(`[${stamp()}] ④ 回读 (2) — ${backLabels.length} label(s): ${render(backLabels)}`);
    } else {
      record(`[${stamp()}] ④ second read-back COULD NOT READ (HTTP ${second.status}) — the re-add is UNVERIFIED.`);
      return result(EXIT_READ_BACK_MISMATCH, { stoppedAt: 4, labels, assignees, fallbackUsed, reAdded, verdict });
    }
  }

  const assigneeVerdict = readBackVerdict({ target: assignees.target, removeCalls: assignees.removeCalls, readBack: backAssignees });
  if (verdict.concurrentAdds.length) {
    record(
      `[${stamp()}] ④ note — ${render(verdict.concurrentAdds)} is on the card and was never in this write's target. ` +
        '⛔ NOT a mismatch: preserving another seat\'s additive write is the entire reason POST/DELETE come first.',
    );
  }

  if (!verdictIsClean(verdict) || !verdictIsClean(assigneeVerdict)) {
    record(
      `[${stamp()}] ④ MISMATCH — labels missing ${render(verdict.missing)} · labels that survived removal ` +
        `${render(verdict.survivedRemoval)} · assignees missing ${render(assigneeVerdict.missing)} · assignees that ` +
        `survived removal ${render(assigneeVerdict.survivedRemoval)}. The board is in a state nobody asked for; ` +
        'fix it deliberately, ⛔ do not re-run this blind.',
    );
    return result(EXIT_READ_BACK_MISMATCH, { stoppedAt: 4, labels, assignees, fallbackUsed, reAdded, verdict, assigneeVerdict });
  }

  record(
    `[${stamp()}] ④ MATCHES the target — labels ${render(backLabels)} · assignees ${render(backAssignees)}` +
      `${fallbackUsed ? ' (via the whole-set PATCH fallback)' : ''}${relay ? ` (via the relay run ${relay.run?.url ?? relay.run?.id ?? ''})` : ''}${reAdded.length ? ` (after re-adding ${render(reAdded)})` : ''}.`,
  );
  return result(EXIT_OK, { labels, assignees, fallbackUsed, reAdded, verdict, assigneeVerdict, backLabels, backAssignees, transport: route.transport, relay });
}

// ---------------------------------------------------------------------------
// `--land` on a breaking or narrowing pull — the dogfood battery gate (header)
// ---------------------------------------------------------------------------

/** Where the rule this gate holds lives: a `!` or `(narrowing)` pull is labelled for the lane, and this door reads the lane. */
export const LAND_DOGFOOD_RULE_PATH = '.claude/agents/os-dev.md';
/**
 * The repositories that carry the dogfood battery and its merge-queue shards (header: `repo`), matched
 * case-insensitively. A pull in any other `owner/name` is not judged; ⛔ never add one that has no battery.
 */
export const LAND_DOGFOOD_BATTERY_REPOS = Object.freeze(['objectstack-ai/objectstack']);
/** How much of the title a refusal quotes, at `clause2-line.mjs`'s `quoteLine` cap. */
export const LAND_TITLE_QUOTE_CAP = 160;
const FULL_SHA = /^[0-9a-f]{40}$/u;

/**
 * Does `repo` carry the dogfood battery? `false` only for an `owner/name` outside `LAND_DOGFOOD_BATTERY_REPOS`; a
 * value that does not read as `owner/name` answers `true`, so the gate judges it — fail-closed. Pure.
 */
export function repoCarriesDogfoodBattery(repo) {
  const slug = typeof repo === 'string' ? repo.trim().toLowerCase() : '';
  if (!/^[^/\s]+\/[^/\s]+$/u.test(slug)) return true;
  return LAND_DOGFOOD_BATTERY_REPOS.some((r) => r.toLowerCase() === slug);
}

/**
 * Does a pull request's TITLE carry the conventional-commit breaking mark — `!` as the last character before its
 * first colon (`fix(pm)!: …`, `feat!: …`)? `null` when no title reads: the gate refuses an unreadable title.
 */
export function titleBreakingMarker(title) {
  if (typeof title !== 'string' || title.trim() === '') return null;
  const colon = title.indexOf(':');
  return colon > 0 && title.slice(0, colon).trimEnd().endsWith('!');
}

/**
 * The markers that put a pull under the gate, read off step ①'s own card read (the issues endpoint answers a pull's
 * `title` and `body`): the title's `!`, a `(narrowing)` arm on the body's `Clause-②:` line through the ONE reader
 * of that line (`readClause2Line`), and every narrowing the queue guard's narrowed leg reads off the same body
 * (`narrowingDeclarationsIn`, called, ⛔ never a second reading of what declares one). A `malformed` line and a
 * `near-miss` one are UNREADABLE, never an absent arm — `clause2-line.mjs`'s own fail-closed direction; a body with no
 * declaration at all declares no arm. Pure.
 *
 * @returns {{ markers: string[] } | { unreadable: string, clear: string }}
 */
export function landDogfoodMarkers({ title, body } = {}) {
  const bang = titleBreakingMarker(title);
  if (bang === null) return { unreadable: 'its title did not read on step ①', clear: 'make the title read, then land again' };
  const clause2 = readClause2Line(body);
  if (clause2?.kind === 'malformed' || clause2?.kind === 'near-miss') {
    const how = clause2.kind === 'malformed' ? 'reads malformed' : `reads as a near miss (${clause2.reason})`;
    return { unreadable: `its \`Clause-②:\` line ${how} (${clause2.line}), so whether it declares a \`(narrowing)\` arm is unknown`, clear: 'make the `Clause-②:` line read, then land again' };
  }
  const markers = [];
  if (bang) markers.push('`!` before the colon of the title');
  const arm = clause2?.kind === 'declared' && clause2.arm === 'narrowing' ? clause2.line : null;
  if (arm !== null) markers.push(`the \`(narrowing)\` arm on the body's line ${arm}`);
  // EVERY narrowing the body declares is a marker, read with the queue guard's own reader of a body: its ruled-narrowing
  // arm lands a body-declared narrowing with no human, so a declaration that reader finds and this gate missed — a
  // narrowed KIND, an arm on a `Clause-②:` line below the first — would land with the battery unread on its head.
  for (const d of narrowingDeclarationsIn(body)) {
    if (d.key === 'Clause-②' && d.line === arm) continue;
    const marker = d.key === 'Metadata-protocol' ? `the narrowed kind on the body's line ${d.line}` : `a narrowing on the body's further \`Clause-②:\` line ${d.line}`;
    if (!markers.includes(marker)) markers.push(marker);
  }
  return { markers };
}

/**
 * The gate itself (header): on a `--land` stroke, BEFORE anything is judged or sent. A pull in a repository with no
 * battery (`repoCarriesDogfoodBattery`) is not judged (`{ judged: false, noBattery: true }`, zero reads); nor is a
 * pull with no marker (`{ judged: false }`, zero extra reads). A marked pull lands only when `readDogfoodLane`
 * (`land-dogfood-lane.mjs`) answers `ok` on the `GET /pulls/{n}` read: the pull's file list leaves the lane's workflow
 * alone, and a completed `success` check run of the lane's name sits on the pull's CURRENT head sha.
 *
 * FAIL CLOSED: an unreadable marker, an unreadable pull, a pull that edits the lane, a file list not read whole and a
 * head with no such success all refuse — NOT MEASURED is a refusal here, never a pass. A read the platform did not
 * answer comes back `unread: true`, which the fold exits 3 on, not 2. ⛔ Nothing an agent typed is read: no report, no
 * card thread, no commit walk.
 *
 * @returns {Promise<{ judged: false, noBattery?: true } | { judged: true, ok: boolean, title: string|null, marker: string, why?: string, clear?: string, head?: string|null, check?: { id: number|null, url: string|null }, seen?: number, tally?: string, selfCertifying?: true, unread?: true }>}
 */
export async function landDogfoodGate({ repo, issue, card, doCall }) {
  if (!repoCarriesDogfoodBattery(repo)) return { judged: false, noBattery: true };
  const title = typeof card?.title === 'string' ? quoteLine(card.title, LAND_TITLE_QUOTE_CAP) : null;
  const read = landDogfoodMarkers({ title: card?.title, body: card?.body });
  if (read.unreadable) {
    return { judged: true, ok: false, title, marker: 'UNREAD', why: `whether this pull is breaking or narrowing cannot be read: ${read.unreadable}`, clear: read.clear, head: null };
  }
  if (read.markers.length === 0) return { judged: false };
  const marker = read.markers.join(' and ');

  const pull = await doCall('pull-read', `/repos/${repo}/pulls/${issue}`, {});
  if (pull.verdict !== 'ok') {
    // A read the platform did not answer is PREREQUISITE (exit 3), never a judged refusal (header: that gate).
    return { judged: true, ok: false, title, marker, head: null, why: `the pull did not read (${pull.call} -> HTTP ${pull.status}, ${pull.verdict}) — NOT MEASURED`, clear: 'land again once the pull reads', unread: true };
  }
  const lane = await readDogfoodLane({ repo, issue, pull: pull.json, doCall });
  return { judged: true, title, marker, head: null, ...lane };
}

/** The refusal line a failed gate prints: the title, the marker, the head the lane was read on, why, and what clears it. */
export function landDogfoodRefusal(gate) {
  return (
    `--land REFUSED by the dogfood battery gate (${LAND_DOGFOOD_RULE_PATH}) — title: ${gate.title === null || gate.title === undefined ? 'none read' : JSON.stringify(gate.title)} · marker: ${gate.marker} · ` +
    `head: ${gate.head ? `\`${gate.head}\`` : 'none read'} · why: ${gate.why} · to clear: ${gate.clear}.`
  );
}

/**
 * `--comment-file`'s stroke, from step ② on (header): judge the comment on post-stamped's path, send the ONE
 * dispatch, read every part back on its own line. `c` carries `runLabelWrite`'s steps ① and ② and its doors.
 */
// ---------------------------------------------------------------------------
// `--handoff` — the seat's Tier H hand-off as ONE relay stroke (header)
// ---------------------------------------------------------------------------

/** Where the hand-off this mode writes is defined: 〈路径分叉〉 ② (the label) and ③ (the request). */
export const HANDOFF_RULE_PATH = '.claude/skills/pm-dispatch/SKILL.md';
/** The tier instrument the hand-off asks, spawned so every split it chains is the one reading (header: `--handoff`). */
export const HANDOFF_TIER_TOOL = 'scripts/pm/check-governed-merges.mjs';
/** How many 100-row pages of the pull's own thread the hand-off reads; a thread still full on the last one is TRUNCATED. */
export const HANDOFF_COMMENT_PAGE_CAP = 30;
/** How many 100-row pages of the pull's submitted reviews the hand-off reads; still full on the last one is TRUNCATED. */
export const HANDOFF_REVIEW_PAGE_CAP = 30;
/** The spawned tier reading's wall-clock ceiling: it pages the changed files and may read the checkout. */
export const HANDOFF_TIER_TIMEOUT_MS = 180_000;

/**
 * The tier reading, spawned: `check-governed-merges.mjs --pr OWNER/NAME#N --json`. Answers `{ exit, json, detail }` —
 * `json` the tool's own verdict object when its exit is 0 or 3 (NOT governed / GOVERNED, over the size line, or a declared
 * narrowing the queue would refuse) and its stdout parses, else null with `detail` saying why. Never throws.
 */
export function readGovernedTier({ repo, issue }) {
  const tool = fileURLToPath(new URL('./check-governed-merges.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [tool, '--pr', `${repo}#${issue}`, '--json'], { encoding: 'utf8', env: process.env, maxBuffer: 64 * 1024 * 1024, timeout: HANDOFF_TIER_TIMEOUT_MS });
  const tail = String(r.stderr ?? '').trim().split('\n').slice(-2).join(' · ');
  if (r.error) return { exit: null, json: null, detail: `the spawn failed: ${r.error.message}` };
  if (r.status !== 0 && r.status !== 3) return { exit: r.status, json: null, detail: `exit ${r.status}${tail ? ` — ${tail}` : ''}` };
  try {
    return { exit: r.status, json: JSON.parse(r.stdout), detail: '' };
  } catch {
    return { exit: r.status, json: null, detail: `exit ${r.status} and its stdout is not the --json verdict` };
  }
}

/**
 * Does the verdict turn on the pull's narrowing declarations? Pure: a readable reading that is neither a fork nor
 * Tier H — there the paths decide, and ⛔ no changeset text is read at all (header: `--handoff`, tier).
 */
export function handoffOwesDeclarations(reading) {
  const v = reading?.json;
  return Boolean(v && typeof v === 'object' && v.fork?.isFork !== true && !(v.governed === true && v.tier === GOVERNED_TIER_H));
}

/** Where a fork pull's own route to the maintainer is written. */
const HANDOFF_FORK_RULE_PATH = '.claude/skills/pm-dispatch/references/external-contributions.md';

/**
 * Does the tier reading let the hand-off proceed? Pure. `{ ok, unread, why, route?, matched?, narrowing? }` —
 * `matched` the tool's own post-split slice on a pass, which the patrol rows are asked on. Three populations land
 * by the maintainer (SKILL.md 〈路径分叉〉 Tier H and the line after it) and proceed: Tier H (`tier`), the size limb
 * firing (`size`), and a declared narrowing — the queue guard's narrowed leg, read with its own
 * `narrowedReading` (`narrowed`), whatever the register says, Tier S included. `declarations` is that reading's
 * list, owed wherever `handoffOwesDeclarations` says so: null there is `unread`, never a pass. A fork, and a
 * Tier S or ungoverned pull that declares no narrowing, are refused; a reading with no verdict object is `unread` —
 * a PREREQUISITE, never a verdict.
 */
export function handoffTierVerdict(reading, declarations = null) {
  const v = reading?.json;
  const tool = `\`${HANDOFF_TIER_TOOL} --pr\``;
  if (!v || typeof v !== 'object') return { ok: false, unread: true, why: `${tool} gave no reading (${reading?.detail || 'no answer'}) — NOT MEASURED, so nothing is handed to anyone` };
  if (v.fork?.isFork === true) return { ok: false, unread: false, why: `${tool} reads a FORK pull request (head ${v.fork.headRepo ?? '?'}): this stroke hands off internal pulls only — where the fork may land itself, the seat asks for the maintainer's review on it; otherwise the owning seat adopts the diff onto an internal branch and hands THAT off (${HANDOFF_FORK_RULE_PATH})` };
  const matched = Array.isArray(v.matched) ? v.matched : [];
  if (v.governed === true && v.tier === GOVERNED_TIER_H) return { ok: true, unread: false, route: 'tier', json: v, matched, narrowing: false, why: `${tool} reads Tier H (${matched.map((s) => `\`${s.glob}\`×${s.files?.length ?? 0}`).join(', ')})` };
  if (!Array.isArray(declarations)) return { ok: false, unread: true, why: 'the narrowing declarations of the body and the committed changesets were not read, so whether the narrowed leg hands this pull to the maintainer is unknown — NOT MEASURED' };
  const narrowing = declarations.length > 0;
  const declared = narrowing ? `\`${declarations[0].key}:\` narrowing on ${declarations.map((d) => d.where).join(', ')}` : '';
  if (sizeLimbFires(v.size)) return { ok: true, unread: false, route: 'size', json: v, matched, narrowing, why: `${tool} reads the SIZE limb: ${v.size.changedLines} changed lines over ${v.size.threshold}, which lands the way Tier H does${narrowing ? `; it also declares a narrowing (${declared})` : ''}` };
  if (narrowing) return { ok: true, unread: false, route: 'narrowed', json: v, matched, narrowing, why: `the pull declares a narrowing (${declared}): the queue guard's narrowed leg lands it by the maintainer (${NARROWED_RULING}), whatever ${tool} reads (tier ${v.tier ?? 'none'})` };
  if (v.governed === true && v.tier === GOVERNED_TIER_S) return { ok: false, unread: false, why: `${tool} reads Tier S and no narrowing is declared: it lands on the owning seat's review of record and no human is handed it (「Tier S 不交人」, ${HANDOFF_RULE_PATH})` };
  return { ok: false, unread: false, why: `${tool} reads this pull as NOT governed (tier ${v.tier ?? 'none'}, size limb clear) and no narrowing is declared on the body or a committed changeset: nobody is owed a hand-off` };
}

/**
 * The hand-off's request plan: the approvers NOT requested, assigned or holding a submitted review (H43's union),
 * split into `toAssign` (an uncovered approver who is the pull's author — a request naming the author is a 422) and
 * `toRequest` (the rest). Coverage matches logins EXACTLY, H43's own comparison (`h43GovernedReviewRequestGap`), so
 * the plan never reads covered where the row reads ✗ (header: plan); the author test alone is case-insensitive, as
 * GitHub's 422 is. The answer keeps `approvers`' spelling and order. Pure.
 */
export function handoffReviewPlan({ approvers = GOVERNED_APPROVERS, author = null, requested = [], assigned = [], reviewed = [] } = {}) {
  const logins = (list) => (Array.isArray(list) ? list : []).map((l) => String(l));
  const have = new Set([...logins(requested), ...logins(assigned), ...logins(reviewed)]);
  const list = Array.isArray(approvers) ? approvers : [];
  const missing = list.filter((a) => !have.has(a));
  const isAuthor = (a) => typeof author === 'string' && a.toLowerCase() === author.toLowerCase();
  return { covered: list.filter((a) => have.has(a)), toRequest: missing.filter((a) => !isAuthor(a)), toAssign: missing.filter(isAuthor) };
}

/** The guard's `loadRecordRecognisers`, handed this file's static namespaces for its two sources (import note above). */
export function loadHandoffRecognisers() {
  const held = { [RECOGNISER_SOURCES.tier]: recordRecognisersModule, [RECOGNISER_SOURCES.author]: checkHandoverModule };
  return loadRecordRecognisers((specifier) => (specifier in held ? Promise.resolve(held[specifier]) : import(specifier)));
}

/** One thread, every page: `{ rows }`, or `{ unread }` naming the read that failed or the cap a full thread reached. */
async function readThreadRows(doCall, repo, number) {
  const rows = [];
  for (let page = 1; ; page++) {
    if (page > HANDOFF_COMMENT_PAGE_CAP) return { unread: `#${number}'s thread is still full after ${HANDOFF_COMMENT_PAGE_CAP} pages — a TRUNCATED thread can hide the newest record` };
    const r = await doCall('comments-list', `/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`, {});
    if (r.verdict !== 'ok' || !Array.isArray(r.json)) return { unread: `${r.call} -> HTTP ${r.status}: #${number}'s thread could not be read` };
    rows.push(...r.json);
    if (r.json.length < 100) return { rows };
  }
}

/**
 * The pull's submitted reviews, every page (header: plan): `{ rows }`, or `{ unread }` naming the read that failed or
 * the cap a full listing reached. One page alone read an approver whose review sits on a later page as uncovered, and
 * hid a later CHANGES_REQUESTED from the bounce reading.
 */
async function readReviewRows(doCall, repo, issue) {
  const rows = [];
  for (let page = 1; ; page++) {
    if (page > HANDOFF_REVIEW_PAGE_CAP) return { unread: `the pull's reviews are still full after ${HANDOFF_REVIEW_PAGE_CAP} pages — a TRUNCATED listing can hide a reviewer` };
    const r = await doCall('reviews-list', `/repos/${repo}/pulls/${issue}/reviews?per_page=100&page=${page}`, {});
    if (r.verdict !== 'ok' || !Array.isArray(r.json)) return { unread: `${r.call} -> HTTP ${r.status}: who has already reviewed is unknown` };
    rows.push(...r.json);
    if (r.json.length < 100) return { rows };
  }
}

/**
 * The committed changesets at the head, the queue guard's way (`readChangesetTexts`): the paths its
 * `LOW_RISK_CHANGESET_PATH` picks out of the tier tool's list, each read at the head. A path the head does not hold —
 * a changeset the pull DELETED, a rename's old name — answers 404 and is left out, declaring nothing; any other
 * failed read is NOT MEASURED. `{ measured, reason, files: [{ path, text }] }`.
 */
async function readHeadChangesets(doCall, repo, headSha, paths) {
  const files = [];
  for (const path of paths.filter((p) => LOW_RISK_CHANGESET_PATH.test(p))) {
    const read = await doCall('contents-read', `/repos/${repo}/contents/${path.split('/').map(enc).join('/')}?ref=${headSha}`, {});
    if (read.status === 404) continue;
    if (read.verdict !== 'ok' || typeof read.json?.content !== 'string') return { measured: false, reason: `${read.call} -> HTTP ${read.status}: \`${path}\` could not be read at the head`, files: [] };
    files.push({ path, text: Buffer.from(read.json.content, read.json.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8') });
  }
  return { measured: true, reason: null, files };
}

/**
 * The slice the two patrol rows are asked on (header: `--handoff`, read-back). A Tier H reading hands its own
 * post-split matched slice. A SIZE-limb reading hands that slice plus ONE Tier H entry for the size limb over every
 * path: on a code-only or Tier S pull the register's slice alone is empty or Tier S, and both rows would stand down
 * and read ✓ although nobody was asked. Pure.
 */
export function handoffSlice(tier, paths = []) {
  const matched = Array.isArray(tier?.matched) ? tier.matched : [];
  if (tier?.route === 'narrowed') return [...matched, { id: 'narrowed', glob: 'declared narrowing (the narrowed leg)', tier: GOVERNED_TIER_H, files: [...paths], what: 'a declared narrowing: lands by the maintainer' }];
  if (tier?.route !== 'size') return matched;
  const size = tier.json?.size ?? {};
  return [...matched, { id: 'size-limb', glob: `size limb (${size.changedLines ?? '?'} > ${size.threshold ?? '?'} changed lines)`, tier: GOVERNED_TIER_H, files: [...paths], what: 'the SIZE limb: lands the way Tier H does' }];
}

/** The pull as the two patrol rows read it: the pull answer, with the labels and assignees of the card read beside it. */
function handoffPullView(pull, labels, assignees) {
  return { ...pull, labels: labels.map((name) => ({ name })), assignees: assignees.map((login) => ({ login })) };
}

/**
 * The `now H43` / `④ H43` and `H48` lines: each row's own finding sentence, or ✓ when it has none. `bounce` is
 * `h48BounceReading`'s answer, handed to H43 AND H48 exactly as the patrol hands it (header: `--handoff`, bounce), so a
 * pull sent back for changes never prints the approver request the patrol stays quiet on. `authors` is the record-author
 * binding H48 reads the seat's verdict through, the one `handoff` was read with. `suites` is
 * `handoffSuitesReading`'s answer, handed to both the same way (header: `--handoff`, suites): H43, and H48's label
 * half, are owed only once the test side is met — a ready pull with both suites green on its head, or a repository
 * that carries neither suite. H43 is the request row or, on a due hand-off that is still a draft where the suites are
 * carried, its draft clause: the sweep files both under H43, and at most one of them speaks. The clause is asked only
 * with `recordsStand` — the gate's OWN records check has passed. Short of it the door refuses on a record (an ACCEPT
 * older than the head, a PASS below its tier or naming an open finding) that the patrol's reading still calls due, and
 * "mark it ready" beside that refusal would be advice the red line does not allow. Pure.
 */
export function handoffRowLines({ pull, matched, approvers, reviewed, handoff, rows, bounce, suites, authors, recordsStand = false }) {
  const h43 = h43GovernedReviewRequestGap(pull, matched, approvers, reviewed, handoff, bounce, suites) ?? (recordsStand === true ? h43DueHandoffStillDraft(pull, matched, approvers, handoff, bounce, suites, true) : null);
  const h48 = h48GovernedVerdictWithoutBrief(pull, matched, rows, bounce, suites, authors);
  return { h43, h48, clean: h43 === null && h48 === null };
}

/**
 * git in this checkout, in the shape the queue guard hands its readers (`runGit(args, input)`): the argv, an optional
 * STDIN (`check-attr --stdin` reads its paths there — dropped, git answers nothing and every moved path reads as a
 * regeneration), stdout back, and a THROW on any failure, so a tree this checkout does not hold is a gap, never a diff.
 */
export function checkoutGit(args, input) {
  const r = spawnSync('git', args, { cwd: fileURLToPath(REPO_ROOT), encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ${args[0]} exited ${r.status}: ${String(r.stderr ?? '').trim().split('\n')[0]}`);
  return r.stdout;
}

/**
 * The PASS reader's git for `repo` (header: records): this checkout's, when its `origin` IS that repository — or null,
 * as `check-governed-merges.mjs --pr` hands none outside its own checkout, and the guard's reader then reads a carried
 * record as a gap. ⛔ Never another repository's trees read as this one's. `run` is the self-test's seam.
 */
export function handoffGitReader(repo, run = checkoutGit) {
  let origin;
  try {
    origin = slugFromRemote(String(run(['remote', 'get-url', 'origin'])));
  } catch {
    return null;
  }
  return origin !== null && origin.toLowerCase() === String(repo ?? '').toLowerCase() ? run : null;
}

/**
 * Every read and refusal of `--handoff` before the comment is judged (header). Returns `{ ok: true, … }` with the
 * plan and the readings the read-back reuses, or `{ ok: false, exit, why }` — exit 2 a judged refusal, 3 a read the
 * platform or the tier tool did not answer. ⛔ Writes nothing.
 */
async function handoffGate(c) {
  const { repo, issue, doCall, record, stamp } = c;
  const deps = c.handoffDeps ?? {};
  const approvers = deps.approvers ?? GOVERNED_APPROVERS;
  const refuse = (why) => ({ ok: false, exit: EXIT_USAGE, why });
  const unread = (why) => ({ ok: false, exit: EXIT_PREREQUISITE, why });
  if (c.kind !== KIND_PULL) return refuse(`--handoff hands a PULL REQUEST to its approvers, and ${repo}#${issue} is ${c.kind === null ? 'of no kind step ① could read' : 'an issue'}`);
  if (c.card?.state !== 'open') return refuse(`${repo}#${issue} is ${c.card?.state ?? 'of no readable state'}: the hand-off is over once a pull is closed or merged`);

  const reading = await (deps.tierReading ?? readGovernedTier)({ repo, issue });
  const owes = handoffOwesDeclarations(reading);
  let tier = owes ? null : handoffTierVerdict(reading);
  if (tier && !tier.ok) return tier.unread ? unread(tier.why) : refuse(tier.why);

  const pull = await doCall('pull-read', `/repos/${repo}/pulls/${issue}`, {});
  if (pull.verdict !== 'ok' || !pull.json) return unread(`${pull.call} -> HTTP ${pull.status}: the pull's head, author and pending requests are unknown`);
  const headSha = String(pull.json.head?.sha ?? '');
  // Every changed path the tier tool read, pre-lift (`reviewFace` reads the register before a pure regeneration is
  // lifted): the post-lift hits, the paths off the register, and each path an exception lifted or tried.
  const paths = [...new Set([...(reading.json?.hitPaths ?? []), ...(reading.json?.clearPaths ?? []), ...(reading.json?.exceptions ?? []).map((e) => e?.path).filter((p) => typeof p === 'string' && p !== '')])];
  const body = typeof pull.json.body === 'string' ? pull.json.body : '';
  let changesets = null;
  if (owes) {
    // The narrowed leg's own reading (header: tier): the body and the committed changesets, its readers CALLED.
    changesets = await readHeadChangesets(doCall, repo, headSha, paths);
    if (!changesets.measured) return unread(`${changesets.reason} — whether the pull declares a narrowing is unknown`);
    tier = handoffTierVerdict(reading, narrowedReading({ pr: issue, body, changesets }).declarations);
    if (!tier.ok) return tier.unread ? unread(tier.why) : refuse(tier.why);
  }
  record(`[${stamp()}] ② hand-off tier ✓ — ${tier.why}`);
  const reviews = await readReviewRows(doCall, repo, issue);
  if (reviews.unread) return unread(reviews.unread);
  const reviewed = reviews.rows.filter((r) => r?.state !== 'PENDING').map((r) => r?.user?.login).filter(Boolean);
  const own = await readThreadRows(doCall, repo, issue);
  if (own.unread) return unread(own.unread);
  const rows = own.rows;
  const commit = await doCall('commit-read', `/repos/${repo}/commits/${headSha}`, {});
  const headMs = Date.parse(commit.json?.commit?.committer?.date ?? '');
  if (commit.verdict !== 'ok' || !Number.isFinite(headMs)) return unread(`${commit.call} -> HTTP ${commit.status}: the head's committer date is unknown, so no record can be dated against it`);
  // The queue guard's record recognisers (header): the ONE loader the guard, `--pr` and the relay read records with.
  const recognisers = await (deps.recognisers ?? loadHandoffRecognisers)();
  if (recognisers?.available !== true) return unread(`the queue guard's record recognisers did not load (${recognisers?.reason ?? 'no reason given'}), so no record can be read`);
  const authors = { available: true, admits: (row) => recordAuthorTrusted(row, recognisers.trustedAuthors), reason: null };

  const handoffPr = h43HandoffReading(rows, headSha, authors);
  // The bounce (header: `--handoff`, bounce): the ONE reading H48 asks, on the thread and every review page read above.
  const bounce = h48BounceReading({ rows, reviews: reviews.rows, headSha, authors });
  // The test side (header: `--handoff`, suites): read here so the `now` rows are told it on every exit, judged below.
  const suites = await readHandoffSuites(doCall, repo, pull.json.draft, headSha);
  const labels = labelNamesOf(c.card?.labels);
  const assigned = loginsOf(c.card?.assignees);
  const slice = handoffSlice(tier, paths);
  // `now H43` / `now H48` (header): the rows as the pull stands, printed on every exit past the reads. `recordsStand`
  // is true only past the gate's own records check, below: every `stop` short of it prints no draft clause.
  let nowClean = false;
  const printNow = (handoff, recordsStand = false) => {
    const now = handoffRowLines({ pull: handoffPullView(pull.json, labels, assigned), matched: slice, approvers, reviewed, handoff, rows, bounce, suites, authors, recordsStand });
    nowClean = now.clean;
    record(`[${stamp()}] ② now H43 ${now.h43 === null ? '✓' : '✗'} · now H48 ${now.h48 === null ? '✓' : '✗'} — ${repo}#${issue} as it stands, head \`${headSha.slice(0, 12)}\`${now.h43 ? `\n      H43: ${now.h43}` : ''}${now.h48 ? `\n      H48: ${now.h48}` : ''}`);
  };
  const stop = (res) => {
    printNow(handoffPr);
    return res;
  };

  const sha12 = headSha.slice(0, 12);
  if (!handoffPr.record) {
    // None by an author the binding admits. One by another account is on the thread to see, so the sentence says that it is not read.
    const ignored = latestMarkedComment(rows, SEAT_RECORD_MARKER);
    if (ignored === null) return stop(refuse(`no \`## 席位核对\` record is on the thread: the seat's review comes before the hand-off (〈路径分叉〉 ①)`));
    return stop(refuse(`no \`## 席位核对\` record by an author the queue guard trusts is on the thread: the newest one (${ignored.createdAt ?? 'undated'}) is by \`${rows[ignored.index]?.user?.login ?? 'an unnamed account'}\` and is not read. The seat's own review, posted through the relay, comes before the hand-off (〈路径分叉〉 ①)`));
  }
  if (!handoffPr.accepted) return stop(refuse(`the newest \`## 席位核对\` record (${handoffPr.record.createdAt ?? 'undated'}) does not read ACCEPT: only an accepted pull is handed to a human`));
  if (handoffPr.record.stamp === null || handoffPr.record.stamp <= headMs) {
    return stop(refuse(`the newest \`## 席位核对\` ACCEPT (${handoffPr.record.createdAt ?? 'undated'}) is not newer than the head \`${sha12}\` (committed ${commit.json.commit.committer.date}): the seat read a diff the approver will not be shown — re-make the record for this head`));
  }

  // The PASS, the guard's way (header): the pull's thread AND its card, cut to trusted authors, at the FACE's tier.
  // On the tier route the paths decide the face and no declaration is handed (the guard's governed entry); off it,
  // the narrowed leg's pair: the body and every changeset text, and `narrowingDeclared` when it declares one.
  const card = recognisers.deliveredCard(pull.json);
  const declared = changesets === null ? {} : { declaredOn: [body, ...changesets.files.map((f) => f.text)], narrowingDeclared: tier.narrowing === true };
  // A PASS carried from an older head by `Regen-provenance:` is re-tested by the guard's `regenCarry`, which needs a git
  // reader and the base ref: the pull's own `base.sha` (as `--pr` and the guard's `pull_request` leg hand it), never a
  // remote-tracking ref this checkout may hold stale. Without either it reads the carry as a gap, never as clean.
  const runGit = (deps.gitReader ?? handoffGitReader)(repo);
  const baseSha = String(pull.json.base?.sha ?? '');
  const pair = { pr: issue, card: card.card, headSha, paths, repo: tier.json?.repo, runGit, baseRef: FULL_SHA.test(baseSha) ? baseSha : null, ...declared };
  const fetchComments = async (n) => {
    if (n === issue) return rows;
    const thread = await readThreadRows(doCall, repo, n);
    if (thread.unread) throw new Error(thread.unread);
    return thread.rows;
  };
  const threads = await readRecordThreads({ pair, recognisers, fetchComments });
  if (threads.unreadable) return stop(unread(threads.unreadable));
  const pass = recordPassVerdict(recordVerdict({ pair, recognisers }), pair, recognisers);
  const where = recognisers.location;
  const cardWords = card.card === null ? ` (no card: ${card.reason})` : ` (card #${card.card} read)`;
  if (pass.state === 'unreadable') return stop(unread(pass.reason));
  if (pass.state === 'absent') return stop(refuse(`no trusted \`## Contract review\` record on ${where} names the head \`${sha12}\` (${pass.readSummary})${cardWords}: the hand-off waits for a same-head PASS (「审核通过才会推送给我审核」)`));
  if (pass.state === 'unsigned') return stop(refuse(`the newest same-head \`## Contract review\` (comment ${pass.id} on the ${pass.where}) carries no \`Reviewed-by:\` line, so it is no review of record`));
  if (pass.state === 'below-tier') {
    return stop(refuse(`the same-head \`## Contract review\` (comment ${pass.id} on the ${pass.where}) does not stand at its tier: the \`${pass.face}\` face owes \`Served-tier: ${pass.tierName}\` and its \`Served-tier:\` line reads ${pass.servedIsIdentifier ? 'a model-identifier token (not quoted)' : pass.served?.state === 'read' ? `\`${pass.served.value}\`` : pass.served?.state ?? 'nothing'}`));
  }
  if (pass.state !== 'stands' || pass.verdict !== 'PASS') return stop(refuse(`the same-head \`## Contract review\` (comment ${pass.id} on the ${pass.where}) is not PASS: ${pass.verdictReason ?? pass.state}`));
  // A pull sent back for changes gets no piece of the hand-off back until its re-review passes (header: bounce).
  if (bounce.state === 'unread') return stop(unread(`whether the pull was sent back for changes is unknown: ${bounce.reason}`));
  if (bounce.state === 'bounced') {
    const s = bounce.since;
    return stop(refuse(`the pull was sent back for changes — ${s.ref} (${s.trigger}, ${s.at ?? 'undated'}) — and no \`## Contract review\` PASS on the head \`${sha12}\` is newer than that: a bounced pull gets no piece of the hand-off back, \`${GOVERNED_PR_AWAITING_MERGE_LABEL}\` included, until its re-review passes (「复审过再挂、入队,其间不补四件」)`));
  }
  record(`[${stamp()}] ② hand-off records ✓ — ACCEPT ${handoffPr.record.createdAt} newer than head \`${sha12}\` · PASS comment ${pass.id} on the ${pass.where}, the \`${pass.face}\` face at \`Served-tier: ${pass.tierName}\``);
  // The ruled-narrowing arm (header: `--handoff`, ruled): a pull handed here for its declared narrowing ALONE is owed
  // to no human when the queue guard's own arm clears it — read with the guard's function on the threads just read.
  if (tier.route === 'narrowed') {
    const arm = await (deps.ruledArm ?? handoffRuledArm)({ doCall, repo, body, paths, pair, recognisers, pull: pull.json });
    if (arm.unread) return stop(unread(`whether the ruled-narrowing arm clears it is unknown: ${arm.reasons.join('; ')}`));
    if (arm.holds) {
      return stop(refuse(`the ruled-narrowing arm clears it with no human approval (${RULED_NARROWING_RULING}): its \`Ruling-ref:\` line, the narrowing its body declares, PASS comment ${pass.id} reading \`Ruling-ref-verified: yes\` and \`Security-touching: no\`, no governed path and no card ever labelled \`security\` — nobody is owed a hand-off; the seat lands it with --land once every check is green`));
    }
    record(`[${stamp()}] ② ruled-narrowing arm ✗ — ${arm.reasons.join('; ')}: the maintainer is handed it`);
  }

  // The gate's own verdict is what the rows are told: the hand-off is DUE, on the PASS the guard's reading chose.
  const handoff = { ...handoffPr, state: 'due', passed: true, review: { id: pass.id, sha: pass.sha, verdict: 'PASS', createdAt: pass.at } };
  // The test side (header: `--handoff`, suites): where the two suites are carried, a person is handed only a READY
  // pull with both green on this head. Judged last, so a pull short of its records is told that first; on a draft
  // `now H43` is the draft clause's ✗ (mark it ready), on a ready pull short of green both `now` rows are quiet.
  if (!handoffSuitesMet(suites)) {
    printNow(handoff, true);
    const next = handoffSuitesNextStep(suites);
    if (suites.state === 'unread') return unread(`whether \`${HANDOFF_SUITES.join('\` and \`')}\` are green on the head \`${sha12}\` is unknown — ${next}`);
    if (suites.state === 'draft') return refuse(`the pull is a DRAFT, and a draft runs neither \`${HANDOFF_SUITES.join('\` nor \`')}\`: nobody is handed a pull the two suites have not read (${HANDOFF_RULE_PATH} 〈路径分叉〉 ③) — ${next}`);
    return refuse(`\`${HANDOFF_SUITES.join('\` and \`')}\` are not both \`success\` on the head \`${sha12}\` (${suites.short.join('; ')}): a person is asked only once both are green on the head they will merge (${HANDOFF_RULE_PATH} 〈路径分叉〉 ③) — ${next}`);
  }
  record(
    suites.state === 'not-carried'
      ? `[${stamp()}] ② hand-off suites ✓ — not judged: ${repo} carries neither \`${HANDOFF_SUITES.join('\` nor \`')}\` (only ${HANDOFF_SUITES_REPOS.join(', ')} does), so the records time the hand-off, draft or ready`
      : `[${stamp()}] ② hand-off suites ✓ — the pull is ready and ${suites.suites.map((s) => `\`${s.name}\` concluded success (check run ${s.id ?? 'id not read'})`).join(' · ')} on head \`${sha12}\``,
  );
  printNow(handoff, true);
  const plan = handoffReviewPlan({ approvers, author: pull.json.user?.login ?? null, requested: (pull.json.requested_reviewers ?? []).map((u) => u?.login).filter(Boolean), assigned, reviewed });
  const named = (l) => (l.length ? l.map((x) => `\`${x}\``).join(', ') : 'none');
  record(`[${stamp()}] ② hand-off plan — covered ${named(plan.covered)} · request ${named(plan.toRequest)} · assign the author ${named(plan.toAssign)} · \`${GOVERNED_PR_AWAITING_MERGE_LABEL}\` ${labels.includes(GOVERNED_PR_AWAITING_MERGE_LABEL) ? 'already on' : 'to add'}`);
  return { ok: true, plan, tier, slice, pull: pull.json, reviewed, rows, handoff, headSha, approvers, nowClean, bounce, suites, authors, hasBrief: latestMarkedComment(rows, MAINTAINER_BRIEF_MARKER) !== null };
}

/** How many check runs of one suite name the hand-off reads on a head; a full page is TRUNCATED and reads as unread. */
export const HANDOFF_SUITE_RUNS_PAGE_SIZE = 100;

/**
 * The hand-off's test side, read (header: `--handoff`, suites): `handoffSuitesReading` over the pull's `draft` flag
 * and, on a ready pull, the check runs of each `HANDOFF_SUITES` name on its head — one page per name. A draft costs
 * no read, and neither does a repository that carries neither suite (`not-carried`). A read that did not answer, or
 * a full page, hands that name `null`: unread, never green. ⛔ Writes nothing.
 */
async function readHandoffSuites(doCall, repo, draft, headSha) {
  if (draft !== false || !repoCarriesHandoffSuites(repo)) return handoffSuitesReading({ repo, draft });
  const runs = {};
  for (const name of HANDOFF_SUITES) {
    const r = await doCall('check-runs-list', `/repos/${repo}/commits/${headSha}/check-runs?check_name=${encodeURIComponent(name)}&filter=all&per_page=${HANDOFF_SUITE_RUNS_PAGE_SIZE}`, {});
    const listed = r.verdict === 'ok' && Array.isArray(r.json?.check_runs) ? r.json.check_runs : null;
    runs[name] = listed !== null && listed.length < HANDOFF_SUITE_RUNS_PAGE_SIZE ? listed : null;
  }
  return handoffSuitesReading({ repo, draft, runs });
}

/** One issue's or pull's timeline, every page: `{ rows }`, or `{ unread }` naming the read that failed or the cap. */
async function readTimelineRows(doCall, repo, number) {
  const rows = [];
  for (let page = 1; ; page++) {
    if (page > HANDOFF_COMMENT_PAGE_CAP) return { unread: `#${number}'s timeline is still full after ${HANDOFF_COMMENT_PAGE_CAP} pages — a TRUNCATED timeline can hide a later review` };
    const r = await doCall('events-list', `/repos/${repo}/issues/${number}/timeline?per_page=100&page=${page}`, {});
    if (r.verdict !== 'ok' || !Array.isArray(r.json)) return { unread: `${r.call} -> HTTP ${r.status}: #${number}'s timeline could not be read` };
    rows.push(...r.json);
    if (r.json.length < 100) return { rows };
  }
}

/**
 * Is the pull `--land` is about to arm already READY (header: `--land` on a pull that is already ready)? Step ①'s own
 * read answers `draft` for a pull request (the issues endpoint carries it); when it does not, the pull is read.
 * `{ ready: boolean }`, or `{ unread }` — a PREREQUISITE, never a guess. ⛔ Writes nothing.
 */
async function readLandReady({ repo, issue, card, doCall }) {
  if (typeof card?.draft === 'boolean') return { ready: card.draft === false };
  const pull = await doCall('pull-read', `/repos/${repo}/pulls/${issue}`, {});
  if (pull.verdict !== 'ok' || typeof pull.json?.draft !== 'boolean') return { unread: `${pull.call} -> HTTP ${pull.status}: whether the pull is a draft is unknown, so whether \`pr_ready\` belongs in the stroke is NOT MEASURED` };
  return { ready: pull.json.draft === false };
}

/**
 * The queue guard's ruled-narrowing arm (`ruledNarrowingArm`), read for `--handoff` off the pair whose threads the gate
 * already read: the record stage (`lowRiskRecordStage`), the `Ruling-ref-verified:` line of the comment it chose, and —
 * only when every line holds — the labels and timeline of each card the pull names, through this file's own reads
 * (`card-read`, `events-list` on the timeline, every page). A read that does not answer throws into the guard's
 * reader, which reads it as NOT MEASURED. Returns `{ holds, reasons, unread }`. ⛔ Writes nothing.
 */
async function handoffRuledArm({ doCall, repo, body, paths, pair, recognisers, pull }) {
  const stage = lowRiskRecordStage({ pair, recognisers });
  const rows = (recognisers.threads ?? []).flatMap((thread) => (Array.isArray(pair[thread.rows]) ? pair[thread.rows] : []));
  const recordBody = stage.measured === true && stage.id !== null && stage.id !== undefined ? rows.find((r) => r?.id === stage.id)?.body ?? null : null;
  const fetchLabels = async (n) => {
    const r = await doCall('card-read', `/repos/${repo}/issues/${n}`, {});
    if (r.verdict !== 'ok' || !r.json) throw new Error(`${r.call} -> HTTP ${r.status}`);
    return (Array.isArray(r.json.labels) ? r.json.labels : []).map((l) => (typeof l === 'string' ? l : l?.name ?? ''));
  };
  const fetchTimeline = async (n) => {
    const all = [];
    for (let page = 1; page <= HANDOFF_COMMENT_PAGE_CAP; page += 1) {
      const r = await doCall('events-list', `/repos/${repo}/issues/${n}/timeline?per_page=100&page=${page}`, {});
      if (r.verdict !== 'ok' || !Array.isArray(r.json)) throw new Error(`${r.call} -> HTTP ${r.status}`);
      all.push(...r.json);
      if (r.json.length < 100) return all;
    }
    throw new Error(`#${n}'s timeline is still full after ${HANDOFF_COMMENT_PAGE_CAP} pages`);
  };
  const card = recognisers.deliveredCard(pull);
  return ruledNarrowingArm({
    body,
    paths,
    repo: pair.repo,
    stage,
    recordBody,
    readLabels: async () => (await readCardLabels({ card, named: namedCardsOf(recognisers, pull), fetchLabels, fetchTimeline })).reading,
  });
}

/** A dry run's exit: 0, or under `--handoff` `EXIT_HANDOFF_OWED` when a `now` row reads ✗ (header: exit codes). */
const dryRunExit = (gate) => (gate && gate.nowClean !== true ? EXIT_HANDOFF_OWED : EXIT_OK);

async function foldStroke(c) {
  const { options, repo, issue, base, labels, route, record, stamp, result, doCall } = c;
  let { assignees } = c;
  const nothing = () => record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN.`);
  const done = (exit, extra = {}) => result(exit, { mode: options.handoff ? 'handoff' : 'fold', labels, assignees, transport: route.transport, ...extra });
  const refuse = (why, extra = {}) => {
    record(`[${stamp()}] ② REFUSED — ${why}`);
    nothing();
    return done(EXIT_USAGE, { stoppedAt: 2, refusal: why, ...extra });
  };
  // `--handoff` (header): every read and refusal before the comment is judged, so a refusal sends nothing at all.
  let gate = null;
  if (options.handoff) {
    gate = await handoffGate(c);
    if (!gate.ok && gate.exit === EXIT_PREREQUISITE) {
      record(`[${stamp()}] ② PREREQUISITE NOT MET — ${gate.why}`);
      nothing();
      return done(EXIT_PREREQUISITE, { stoppedAt: 2, refusal: 'handoff-unread' });
    }
    if (!gate.ok) return refuse(gate.why);
    assignees = computeAssigneeTarget({ current: loginsOf(c.card?.assignees), assign: gate.plan.toAssign });
  }
  if (options.land && c.kind !== KIND_PULL) {
    return refuse(`--land readies and arms a PULL REQUEST, and ${repo}#${issue} is ${c.kind === null ? 'of no kind step ① could read' : 'an issue'}`);
  }
  // The dogfood battery gate (header) — before the comment is judged, so a refusal sends nothing at all.
  if (options.land) {
    const gate = await landDogfoodGate({ repo, issue, card: c.card, doCall });
    if (gate.judged && !gate.ok && gate.unread) {
      // A gate read the platform did not answer: PREREQUISITE, exit 3, as every other unread here — never a verdict.
      record(`[${stamp()}] ② PREREQUISITE NOT MET — ${landDogfoodRefusal(gate)}`);
      nothing();
      return done(EXIT_PREREQUISITE, { stoppedAt: 2, refusal: 'dogfood-gate-unread', gate });
    }
    if (gate.judged && !gate.ok) return refuse(landDogfoodRefusal(gate), { gate });
    record(
      gate.judged
        ? `[${stamp()}] ② dogfood gate ✓ — marker: ${gate.marker} · \`${DOGFOOD_LANE_CHECK}\` concluded success on head \`${gate.head}\` (check run ${gate.check.id ?? 'id not read'}; ${gate.seen} run(s) of that name on the head: ${gate.tally}) · the pull's file list leaves \`${DOGFOOD_LANE_WORKFLOW}\` alone`
        : gate.noBattery
          ? `[${stamp()}] ② dogfood gate ✓ — not judged: ${repo} has no dogfood battery (only ${LAND_DOGFOOD_BATTERY_REPOS.join(', ')} carries one)`
          : `[${stamp()}] ② dogfood gate — not judged: no \`!\` in the title and no narrowing declared on the body`,
    );
  }
  // The Tier H approval gate (header) and the ready reading — before the comment is judged, so a refusal sends nothing.
  let landReady = false;
  if (options.land) {
    const approval = await landApprovalGate({
      repo,
      issue,
      tierReading: c.handoffDeps?.tierReading ?? readGovernedTier,
      readReviews: () => readReviewRows(doCall, repo, issue),
      readTimeline: () => readTimelineRows(doCall, repo, issue),
      approvalVerdict: authorizedApprovalVerdict,
      standingVerdict: standingEnqueueFromTimeline,
      tiers: { tierH: GOVERNED_TIER_H, tierS: GOVERNED_TIER_S },
    });
    if (approval.judged && !approval.ok && approval.unread) {
      record(`[${stamp()}] ② PREREQUISITE NOT MET — ${landApprovalRefusal(approval)}`);
      nothing();
      return done(EXIT_PREREQUISITE, { stoppedAt: 2, refusal: 'land-approval-unread', landApproval: approval });
    }
    if (approval.judged && !approval.ok) return refuse(landApprovalRefusal(approval), { landApproval: approval });
    record(
      approval.judged
        ? `[${stamp()}] ② Tier H approval ✓ — ${approval.tier} · ${approval.basis === 'approval' ? 'an authorized approval is on record' : 'an authorized enqueue stands'} (${render(approval.by)})`
        : `[${stamp()}] ② Tier H approval — not judged: the tier reading says ${approval.tier}`,
    );
    const state = await readLandReady({ repo, issue, card: c.card, doCall });
    if (state.unread) {
      record(`[${stamp()}] ② PREREQUISITE NOT MET — ${state.unread}`);
      nothing();
      return done(EXIT_PREREQUISITE, { stoppedAt: 2, refusal: 'land-ready-unread' });
    }
    landReady = state.ready;
    if (landReady) record(`[${stamp()}] ② pull already ready — \`pr_ready\` is NOT sent (what the relay answers for it on a ready pull is not measured, so the stroke does not depend on it): the landing is \`automerge_enable\` alone`);
  }
  // A `--handoff --dry-run` may carry no comment (header): the per-round reading, which sends nothing.
  let rendered = null;
  let body = null;
  if (options.commentFile) {
    let text;
    try {
      text = c.readText(options.commentFile);
    } catch (e) {
      return refuse(`cannot read --comment-file ${options.commentFile}: ${e?.message ?? e}`);
    }
    const judged = judgeBody(text, { mode: 'comment', tierEvidence: options.tierEvidence }, c.clock().getTime(), 'label-write');
    if (!judged.ok) {
      record(judged.text);
      nothing();
      return done(EXIT_USAGE, { stoppedAt: 2, refusal: 'comment' });
    }
    rendered = judged.rendered;
    body = rendered.body;
    record(`[${stamp()}] ② comment — ${Buffer.byteLength(body, 'utf8')} byte(s) for ${repo}#${issue}, stamped \`${rendered.stamp}\` · ${substitutionSummary(rendered)}`);
    // The zone scope gate (header: `--comment-file`'s zone claim) — after the comment is judged, before any send.
    if (isClaimStroke(options, body)) {
      const zone = await zoneScopeGate({ body, repo, issue, card: c.card, read: (op, path) => doCall(op, path, {}) });
      if (zone.applies && zone.unread) {
        record(`[${stamp()}] ② PREREQUISITE NOT MET — ${zone.why}`);
        nothing();
        return done(EXIT_PREREQUISITE, { stoppedAt: 2, refusal: 'zone-scope-unread' });
      }
      if (zone.applies && !zone.ok) return refuse(zone.why, { zoneScope: 'refused' });
      if (zone.applies) record(`[${stamp()}] ② ${zone.line}`);
    }
  }
  // H48's brief half (header): a `## 维护者速读` comment on the thread, or the request itself.
  if (gate && !gate.hasBrief && !(body !== null && markerMatches(MAINTAINER_BRIEF_MARKER, body))) {
    if (body !== null) return refuse('no comment on the thread opens a `## 维护者速读` line and the request does not either: H48 reads an ACCEPT with no brief as half a hand-off — post the seat record (its brief first) or put the brief in the request');
    record(`[${stamp()}] ② note — no \`## 维护者速读\` comment on the thread: a hand-off from here needs the brief in its request comment`);
  }
  if (gate) {
    // ⛔ Never request the seat's own account (〈路径分叉〉 ③): the request comment's signature line names it.
    const seat = body === null ? null : readSignatureLine(body)?.account ?? null;
    if (seat && gate.plan.toRequest.some((a) => a.toLowerCase() === seat.toLowerCase())) {
      return refuse(`the seat's own account \`${seat}\` (the request's signature line) is an uncovered approver, and a seat never requests itself (「⛔ 永不请席位自身账号」) — the hand-off to that account is the maintainer's to arrange`);
    }
    // Idempotent (header): a pull already whole — label on, every approver covered, a brief on the thread — is not
    // handed off twice. With no brief on the thread the request comment is still owed (H48's brief half).
    if (labels.addCalls.length === 0 && assignees.addCalls.length === 0 && gate.plan.toRequest.length === 0 && gate.hasBrief) {
      record(`[${stamp()}] ③ already handed off — \`${GOVERNED_PR_AWAITING_MERGE_LABEL}\` is on, every approver is requested, assigned or has reviewed and a \`## 维护者速读\` brief is on the thread (the \`now\` line above): no stroke, ⛔ no second request comment.`);
      return done(EXIT_OK, { alreadyHandedOff: true, plan: gate.plan });
    }
  }

  if (route.error) {
    record(`[${stamp()}] ③ PREREQUISITE NOT MET — ${route.error}`);
    nothing();
    return done(EXIT_PREREQUISITE, { stoppedAt: 3 });
  }
  if (route.transport !== 'dispatch') {
    record(
      `[${stamp()}] ③ PREREQUISITE NOT MET — a folded stroke is RELAY-ONLY: it exists only as ONE repository_dispatch, and this route ` +
        `resolved to \`${route.transport}\` (${route.reason}). Send the comment through post-stamped and the rest without --comment-file, as two writes.`,
    );
    nothing();
    return done(EXIT_PREREQUISITE, { stoppedAt: 3, refusal: 'relay-only' });
  }
  record(`[${stamp()}] ③ transport ${route.transport} — ${route.reason}`);
  const reviewerOp = gate?.plan.toRequest.length ? [{ op: 'pr_request_reviewers', pull: issue, reviewers: [...gate.plan.toRequest] }] : [];
  const actions = body === null ? [...relayActions({ issue, labels, assignees }), ...reviewerOp] : [...foldActions({ issue, body, labels, assignees, land: options.land, ready: landReady }), ...reviewerOp];
  if (body === null) {
    record(`[${stamp()}] ③ DRY RUN — no comment file, so no stroke is packed; with the request comment first it would send: ${['comment', ...actions.map((a) => a.op)].join(' → ')}${reviewerOp.length ? ` (reviewers ${render(reviewerOp[0].reviewers)})` : ''}`);
    record(`[${stamp()}] ④ read-back SKIPPED — ⛔ a dry run proves the PLAN and never the board.`);
    return done(dryRunExit(gate), { dryRun: true, plan: gate?.plan ?? null });
  }
  const packed = packRequest({ repo, session: route.session, actions, now: () => c.clock().getTime() });
  if (!packed.ok) {
    record(relayRefusalText(packed.errors));
    nothing();
    return done(EXIT_USAGE, { stoppedAt: 3 });
  }
  record(`[${stamp()}] ③ 写 (relay) — ONE dispatch, request ${packed.payload.request_id}: ${actions.map((a) => a.op).join(' → ')}`);
  if (options.dryRun) {
    record(`[${stamp()}] ③ DRY RUN — nothing sent. Payload: ${JSON.stringify(packed.payload)}`);
    record(`[${stamp()}] ④ read-back SKIPPED — ⛔ a dry run proves the PLAN and never the board.`);
    return done(dryRunExit(gate), { dryRun: true, payload: packed.payload });
  }
  const sentAt = c.clock().getTime();
  const sent = await c.send(packed.payload, { token: TOKEN, judge: readBackJudge(), log: (line) => record(`      ${line}`) });
  c.httpCalls.push({ op: 'relay', call: `dispatch ${packed.payload.request_id}`, status: sent.status, verdict: sent.state, detail: sent.run?.url ?? sent.detail ?? '' });
  if (sent.state === 'no-run' || sent.state === 'timeout') {
    // ⛔ Under EVERY transport request: the stroke's first action is a comment, so a replay is a second comment.
    record(unconfirmedText(sent, 'label-write --comment-file'));
    return done(EXIT_UNCONFIRMED, { stoppedAt: 3, relay: sent });
  }
  if (sent.state === 'held') {
    record(heldText(sent.hold, 'label-write --comment-file', EXIT_CI_HELD));
    return done(EXIT_CI_HELD, { stoppedAt: 3, relay: sent });
  }
  if (!sent.ok) {
    record(
      `[${stamp()}] ③ relay ${sent.state === 'refused' ? 'REFUSED the dispatch' : 'run FAILED'} — ${sent.detail}${sent.run?.url ? ` ${sent.run.url}` : ''}. ` +
        '⛔ Not retried and not fallen back: go READ the run and the card — the executor stops at its first failing action, so a failed run may have left the comment with nothing behind it.',
    );
    return done(exitForResult(sent), { stoppedAt: 3, relay: sent });
  }

  // ── ④ 回读 — every part on its own line, the board's word and never the run's ──
  const dispatchedAt = Number.isFinite(sent.dispatchedAt) ? sent.dispatchedAt : sentAt;
  const runRef = sent.run?.url ?? sent.run?.id ?? '';
  const back = await doCall('card-read', base, {});
  const tailRead = back.verdict === 'ok' ? await doCall('comments-list', `${base}/comments?since=${encodeURIComponent(new Date(dispatchedAt - 60_000).toISOString())}&per_page=100`, {}) : null;
  const pullRead = (options.land || options.handoff) && tailRead?.verdict === 'ok' ? await doCall('pull-read', `/repos/${repo}/pulls/${issue}`, {}) : null;
  const unread = [back, tailRead, pullRead].filter((r) => r !== null).find((r) => r.verdict !== 'ok');
  if (unread) {
    record(
      `[${stamp()}] ④ read-back — COULD NOT READ (${unread.call} -> HTTP ${unread.status}). The relay run ${runRef} completed with success, and ⛔ that is NOT a read-back: ` +
        'the stroke is NOT MEASURED. Go READ the card; ⛔ do not re-run blind.',
    );
    return done(EXIT_PREREQUISITE, { stoppedAt: 4, relay: sent });
  }
  const backLabels = labelNamesOf(back.json?.labels);
  const backAssignees = loginsOf(back.json?.assignees);
  const labelVerdict = readBackVerdict({ target: labels.target, removeCalls: labels.removeCalls, readBack: backLabels });
  const assigneeVerdict = readBackVerdict({ target: assignees.target, removeCalls: assignees.removeCalls, readBack: backAssignees });
  const hit = pickRelayComment(Array.isArray(tailRead.json) ? tailRead.json : [], body, dispatchedAt);
  const mark = (clean) => (clean ? '✓' : '✗');
  record(`[${stamp()}] ④ labels ${mark(verdictIsClean(labelVerdict))} — ${backLabels.length}: ${render(backLabels)} · target ${render(labels.target)}`);
  if (labelVerdict.concurrentAdds.length) {
    record(`[${stamp()}] ④ note — ${render(labelVerdict.concurrentAdds)} is on the card and was never in this write's target. ⛔ NOT a mismatch: another seat's additive write.`);
  }
  record(`[${stamp()}] ④ assignees ${mark(verdictIsClean(assigneeVerdict))} — ${backAssignees.length}: ${render(backAssignees)} · target ${render(assignees.target)}`);
  record(`[${stamp()}] ④ comment ${mark(hit !== null)} — ${hit ? `${hit.id} stores the bytes this stroke sent` : 'NOT FOUND storing the body this run sent'}`);
  if (hit) {
    const said = commentReadBackVerdict({
      stamp: rendered.stamp,
      writtenAt: hit.created_at,
      sent: body,
      stored: hit.body,
      substituted: rendered.substituted,
      quoted: rendered.quoted,
      verbatim: rendered.verbatim,
      verbatimTokens: rendered.verbatimTokens,
    });
    for (const l of said.lines ?? []) record(`    ${String(l).trim()}`);
  }
  const pullReady = pullRead === null || !options.land ? true : pullRead.json?.draft === false;
  // `--handoff`'s own parts (header): the pending requests, then the two patrol rows asked of the pull as read back.
  let handoffClean = true;
  if (gate) {
    const pending = (pullRead.json?.requested_reviewers ?? []).map((u) => String(u?.login ?? '').toLowerCase());
    const unasked = gate.plan.toRequest.filter((a) => !pending.includes(a.toLowerCase()));
    record(`[${stamp()}] ④ reviewers ${mark(unasked.length === 0)} — pending ${render((pullRead.json?.requested_reviewers ?? []).map((u) => u?.login))} · requested by this stroke ${render(gate.plan.toRequest)}${unasked.length ? ` · NOT pending: ${render(unasked)}` : ''}`);
    const rows = handoffRowLines({ pull: handoffPullView(pullRead.json ?? {}, backLabels, backAssignees), matched: gate.slice, approvers: gate.approvers, reviewed: gate.reviewed, handoff: gate.handoff, rows: hit ? [...gate.rows, hit] : gate.rows, bounce: gate.bounce, suites: gate.suites, authors: gate.authors });
    record(`[${stamp()}] ④ H43 ${mark(rows.h43 === null)} — ${rows.h43 ?? 'every GOVERNED_APPROVERS account is requested, assigned or has reviewed'}`);
    record(`[${stamp()}] ④ H48 ${mark(rows.h48 === null)} — ${rows.h48 ?? `\`${GOVERNED_PR_AWAITING_MERGE_LABEL}\` and a \`## 维护者速读\` brief both on the pull`}`);
    handoffClean = unasked.length === 0 && rows.clean;
  }
  if (pullRead !== null && options.land) {
    const armed = pullRead.json?.auto_merge ? `auto_merge ${pullRead.json.auto_merge.merge_method ?? 'set'}` : 'auto_merge null on this read';
    record(
      `[${stamp()}] ④ pull ${mark(pullReady)} — draft ${pullRead.json?.draft} · ${armed}, printed and ⛔ not judged (unstable; never a reason to re-arm) — ` +
        `the arming is the executor's landed check on automerge_enable's own answer, which this success run passed`,
    );
  }
  if (!hit || !verdictIsClean(labelVerdict) || !verdictIsClean(assigneeVerdict) || !pullReady || !handoffClean) {
    record(
      `[${stamp()}] ④ MISMATCH — the relay run ${runRef} reported success and the board does not show the stroke whole (the ✗ lines above). ` +
        '⛔ Not repaired here — under the relay a re-send is a second write. Go READ the card and fix it deliberately.',
    );
    return done(EXIT_READ_BACK_MISMATCH, { stoppedAt: 4, relay: sent, comment: hit?.id ?? null, labelVerdict, assigneeVerdict, pullReady });
  }
  record(`[${stamp()}] ④ MATCHES — comment ${hit.id} · labels ${render(backLabels)} · assignees ${render(backAssignees)}${options.land ? ' · pull ready' : ''}${gate ? ' · reviewers pending · H43 ✓ · H48 ✓' : ''} (via the relay run ${runRef}).`);
  return done(EXIT_OK, { relay: sent, comment: hit.id, backLabels, backAssignees, labelVerdict, assigneeVerdict });
}

/**
 * `--release`, end to end (header: `--release`). `deps` is how the self-test
 * drives every branch: `call` (the shape `rest` answers, `date` included),
 * `send`, `route`, `now` — THIS process's clock, read for stamps and for the
 * dispatch instant only, ⛔ never for the age — `readText` and `log`.
 */
export async function runRelease(options, deps = {}) {
  const call = deps.call ?? rest;
  const send = deps.send ?? sendFleetWrite;
  const route = deps.route ?? (await resolveRoute(process.env));
  const clock = deps.now ?? (() => new Date());
  const readText = deps.readText ?? ((p) => readFileSync(p, 'utf8'));
  const emit = deps.log ?? ((line) => console.log(line));
  const lines = [];
  const stamp = () => stampNow(clock());
  const record = (line) => {
    lines.push(line);
    emit(line);
  };

  const { repo, issue, recheckComment, resume } = options;
  const owner = repo.split('/')[0];
  const base = `/repos/${repo}/issues/${issue}`;
  const httpCalls = [];
  const result = (exit, extra = {}) => ({ exit, repo, issue, mode: 'release', lines, httpCalls, ...extra });
  const nothing = () => `[${stamp()}] ⛔ NOTHING WAS WRITTEN.`;
  const refuse = (why, extra = {}) => {
    record(`[${stamp()}] REFUSED — ${why}`);
    record(nothing());
    return result(EXIT_USAGE, { stoppedAt: 1, refusal: why, ...extra });
  };
  const doCall = async (op, path, init) => {
    const r = await call(path, init);
    const verdict = classifyHttp({ status: r.status, op, rateRemaining: r.rateRemaining, body: r.json });
    httpCalls.push({ op, call: r.call, status: r.status, verdict, detail: r.detail ?? '' });
    return { ...r, verdict };
  };
  const couldNotRead = (r, what) => {
    record(`[${stamp()}] ① read — COULD NOT READ ${what}: ${r.call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}`);
    if (r.verdict === 'ratelimit' || r.verdict === 'prerequisite') {
      record(reportPrerequisite(r));
      return result(EXIT_PREREQUISITE, { stoppedAt: 1 });
    }
    record(`[${stamp()}] ⛔ NOTHING WAS WRITTEN. A ${r.status} on a READ means this seat has no channel to ${repo} at all (or an id is wrong — the body above says which). ${HANDOFF}`);
    return result(EXIT_PLATFORM_REFUSAL, { stoppedAt: 1 });
  };

  // ── ① the card: open, owned, dispatched ───────────────────────────────────
  const read = await doCall('card-read', base, {});
  if (read.verdict !== 'ok') return couldNotRead(read, 'the card');
  const card = read.json ?? {};
  const currentLabels = labelNamesOf(card.labels);
  const currentAssignees = loginsOf(card.assignees);
  record(
    `[${stamp()}] ① 取现集 — ${repo}#${issue} (${card.state ?? '?'}) carries ${currentLabels.length} label(s): ${render(currentLabels)}` +
      ` · ${currentAssignees.length} assignee(s): ${render(currentAssignees)}`,
  );
  if (card.state !== 'open') return refuse(`${repo}#${issue} is \`${card.state ?? 'not open'}\` — a release moves an OPEN card out of a claim`);
  if (!currentLabels.includes(RELEASE_FROM)) return refuse(`${repo}#${issue} does not carry \`${RELEASE_FROM}\` — there is no claim state to release`);
  if (currentAssignees.length === 0) {
    return refuse(`${repo}#${issue} has no assignee — nobody holds it; a bare \`${RELEASE_FROM}\` is the half-state patrol's row, not a silent claim`);
  }

  // ── ① the knock, read with the SERVER's clock ─────────────────────────────
  const knockRead = await doCall('comment-read', `/repos/${repo}/issues/comments/${recheckComment}`, {});
  if (knockRead.status === 404) return refuse(`comment ${recheckComment} is not on ${repo} — --recheck-comment must name the owned-24h re-check on this card`);
  if (knockRead.verdict !== 'ok') return couldNotRead(knockRead, `the re-check comment ${recheckComment}`);
  const knock = knockRead.json ?? {};
  const issueUrl = String(knock.issue_url ?? '');
  if (!issueUrl.endsWith(`/issues/${issue}`)) return refuse(`comment ${recheckComment} belongs to \`${issueUrl || '(no issue_url)'}\`, not to ${repo}#${issue}`);
  if (!isRecheckComment(knock.body)) {
    return refuse(
      `comment ${recheckComment}'s first line is not \`${RECHECK_COMMENT_KEY}\` (it reads \`${firstLineKeyText(knock.body).slice(0, 60)}\`) — ` +
        '⛔ no release without the knock: a silent seat gets its one re-check first',
    );
  }
  const serverNowMs = Date.parse(knockRead.date ?? '');
  if (!Number.isFinite(serverNowMs)) {
    record(
      `[${stamp()}] ① PREREQUISITE NOT MET — the answer carrying the knock has no readable \`Date\` header (\`${knockRead.date ?? '(absent)'}\`); ` +
        "the age is measured on the SERVER's clock, ⛔ never this process's. NOT MEASURED.",
    );
    record(nothing());
    return result(EXIT_PREREQUISITE, { stoppedAt: 1, refusal: 'no-server-clock' });
  }
  const serverNow = new Date(serverNowMs).toISOString();
  const age = recheckAge({ createdAt: knock.created_at, serverNow });
  if (!age.ok) return refuse(age.error);
  record(
    `[${stamp()}] ① knock ${recheckComment} — \`${RECHECK_COMMENT_KEY}\` posted ${knock.created_at} · server clock ${serverNow} · ` +
      `age ${formatHoursMinutes(age.ageMs)} against RECLAIM_AFTER_HOURS = ${RECLAIM_AFTER_HOURS}`,
  );
  if (!age.eligible) {
    record(
      `[${stamp()}] REFUSED — the knock is too young: ${formatHoursMinutes(age.remainingMs)} remain before ${repo}#${issue} may be released ` +
        `(RECLAIM_AFTER_HOURS = ${RECLAIM_AFTER_HOURS}, on the server clock). Come back then.`,
    );
    record(nothing());
    return result(EXIT_USAGE, { stoppedAt: 1, refusal: 'too-young', remainingMs: age.remainingMs, age });
  }

  // ── ① silence: the knock is still the newest comment ──────────────────────
  const since = encodeURIComponent(knock.created_at);
  const tail = [];
  for (let page = 1; ; page++) {
    if (page > RELEASE_COMMENT_PAGE_CAP) {
      return refuse(`the comments since the knock are still full pages at the ${RELEASE_COMMENT_PAGE_CAP}-page cap — a thread nobody finished reading cannot be called silent`);
    }
    const r = await doCall('comments-list', `${base}/comments?since=${since}&per_page=100&page=${page}`, {});
    if (r.verdict !== 'ok') return couldNotRead(r, 'the comments since the knock');
    const rows = Array.isArray(r.json) ? r.json : [];
    tail.push(...rows);
    if (rows.length < 100) break;
  }
  const later = commentsAfter(tail, knock);
  if (later.length) {
    return refuse(
      `${later.length} comment(s) came after the knock (${later.map((c) => `${c.id} at ${c.created_at}`).join(', ')}) — the card is not silent. ` +
        'A seat reads them; if none is an answer, re-knock and come back after RECLAIM_AFTER_HOURS.',
    );
  }
  record(`[${stamp()}] ① silence — the knock is the newest comment on the card (${tail.length} comment(s) read since it, none later)`);

  // ── ① the branch the next claimant inherits ───────────────────────────────
  if (!resume.none) {
    const branch = await doCall('branch-read', `/repos/${repo}/branches/${enc(resume.branch)}`, {});
    if (branch.status === 404) {
      return refuse(`branch \`${resume.branch}\` is not on ${repo} — name the pushed branch, or \`--resume-from ${RESUME_FROM_NONE}\` when none was ever pushed`);
    }
    if (branch.verdict !== 'ok') return couldNotRead(branch, `branch ${resume.branch}`);
    const tip = String(branch.json?.commit?.sha ?? '').toLowerCase();
    if (!tip.startsWith(resume.sha)) {
      return refuse(`branch \`${resume.branch}\` is at \`${tip.slice(0, 12) || '(unreadable)'}\`, not at \`${resume.sha}\` — the resume line must name the tip the next claimant really inherits`);
    }
    const pulls = await doCall('pulls-list', `/repos/${repo}/pulls?state=open&head=${enc(`${owner}:${resume.branch}`)}&per_page=10`, {});
    if (pulls.verdict !== 'ok') return couldNotRead(pulls, `the open pulls on ${resume.branch}`);
    const open = Array.isArray(pulls.json) ? pulls.json : [];
    if (open.length) {
      return refuse(`branch \`${resume.branch}\` has ${open.length} OPEN pull request(s) (${open.map((p) => `#${p.number}`).join(', ')}) — the seat produced; a release is for silence, not for a PR in review`);
    }
    record(`[${stamp()}] ① resume — \`${resume.branch}\` is at \`${tip.slice(0, 12)}\` (matches ${resume.sha}) · 0 open pulls on that head`);
  } else {
    record(`[${stamp()}] ① resume — declared \`${RESUME_FROM_NONE}\`: no branch to inherit, the next claimant starts from main`);
  }

  // ── ② the target, and the comment ─────────────────────────────────────────
  const labels = computeLabelTarget({ current: currentLabels, add: [RELEASE_TO], remove: [RELEASE_FROM] });
  const assignees = computeAssigneeTarget({ current: currentAssignees, clearAll: true });
  record(`[${stamp()}] ② 目标 labels — ${labels.target.length}: ${render(labels.target)} · on ${render(labels.addCalls)} · off ${render(labels.removeCalls)}`);
  record(`[${stamp()}] ② 目标 assignees — none · off ${render(assignees.removeCalls)}`);
  // Asked of the label the release ADDS, as runLabelWrite asks of `--add` — a PR already carrying it is refused too.
  const wrongKind = refuseKindLabels({ ...readTargetKind(card), add: [RELEASE_TO], ref: `${repo}#${issue}` });
  if (wrongKind) return refuse(`${wrongKind} A release puts \`${RELEASE_TO}\` on the card, so it is for issues only.`, { stoppedAt: 2 });
  const twoStates = refuseTwoStates(labels.target);
  if (twoStates) return refuse(`${twoStates} A release never takes --allow-two-states: fix the board first.`, { stoppedAt: 2 });
  // The stateless write, asked here as at every door that strips a state (header): a release leaves `pm:queue` and no holder, so it passes.
  const stateless = refuseStatelessWrite({ state: card.state, kind: readTargetKind(card).kind, current: currentLabels, target: labels.target, currentAssignees, assigneeTarget: assignees.target });
  if (stateless) return refuse(stateless, { stoppedAt: 2 });

  let text;
  try {
    text = readText(options.commentFile);
  } catch (e) {
    return refuse(`cannot read --comment-file ${options.commentFile}: ${e?.message ?? e}`, { stoppedAt: 2 });
  }
  const why = releaseTextRefusal(text);
  if (why) return refuse(why, { stoppedAt: 2 });
  // Judged on post-stamped's path, as `--comment-file` is (header): an unsigned body is exit 2 here, before the stroke.
  const judged = composeReleaseBody({ text, resume, knock: { id: knock.id, created_at: knock.created_at }, serverNow, age, nowMs: clock().getTime(), tierEvidence: options.tierEvidence });
  if (!judged.ok) {
    record(judged.text);
    record(nothing());
    return result(EXIT_USAGE, { stoppedAt: 2, refusal: judged.rendered.ok ? 'comment' : judged.rendered.kind });
  }
  const { rendered } = judged;
  const body = rendered.body;

  // ── ③ RELAY-ONLY: one dispatch, or nothing ────────────────────────────────
  if (route.error) {
    record(`[${stamp()}] ③ PREREQUISITE NOT MET — ${route.error}`);
    record(nothing());
    return result(EXIT_PREREQUISITE, { stoppedAt: 3, transport: route.transport });
  }
  if (route.transport !== 'dispatch') {
    record(
      `[${stamp()}] ③ PREREQUISITE NOT MET — a release is RELAY-ONLY: it lands as objectstack-fleet[bot] through ONE repository_dispatch or not at all, ` +
        `and this route resolved to \`${route.transport}\` (${route.reason}). ⛔ Never a direct write: a release booked under a personal login is the ` +
        'half-state this mode exists to end. Run it from a cloud seat container, or with OS_FLEET_TRANSPORT=dispatch against a live relay.',
    );
    record(nothing());
    return result(EXIT_PREREQUISITE, { stoppedAt: 3, transport: route.transport, refusal: 'relay-only' });
  }
  record(`[${stamp()}] ③ transport ${route.transport} — ${route.reason}`);
  const actions = releaseActions({ issue, body, labels, assignees });
  const packed = packRequest({ repo, session: route.session, actions, now: () => clock().getTime() });
  if (!packed.ok) {
    record(relayRefusalText(packed.errors));
    record(nothing());
    return result(EXIT_USAGE, { stoppedAt: 3, transport: route.transport });
  }
  record(`[${stamp()}] ③ 写 (relay) — ONE dispatch, request ${packed.payload.request_id}: ${actions.map((a) => a.op).join(' → ')}`);
  if (options.dryRun) {
    record(`[${stamp()}] ③ DRY RUN — nothing sent. Payload: ${JSON.stringify(packed.payload)}`);
    record(`[${stamp()}] ④ read-back SKIPPED — ⛔ a dry run proves the PLAN and never the board.`);
    return result(EXIT_OK, { dryRun: true, labels, assignees, payload: packed.payload, transport: route.transport });
  }
  const sentAt = clock().getTime();
  const sent = await send(packed.payload, { token: TOKEN, judge: readBackJudge(), log: (line) => record(`      ${line}`) });
  httpCalls.push({ op: 'relay', call: `dispatch ${packed.payload.request_id}`, status: sent.status, verdict: sent.state, detail: sent.run?.url ?? sent.detail ?? '' });
  if (sent.state === 'no-run' || sent.state === 'timeout') {
    // ⛔ Under EVERY transport request: the stroke's first action is the Release: comment, so a replay of a
    // dispatch that may still run is a second release comment — and a direct one would be the personal login.
    record(unconfirmedText(sent, 'label-write --release'));
    return result(EXIT_UNCONFIRMED, { stoppedAt: 3, labels, assignees, transport: route.transport, relay: sent });
  }
  if (!sent.ok) {
    record(
      `[${stamp()}] ③ relay ${sent.state === 'refused' ? 'REFUSED the dispatch' : 'run FAILED'} — ${sent.detail}${sent.run?.url ? ` ${sent.run.url}` : ''}. ` +
        '⛔ Not retried and not fallen back: go READ the run and the card — the executor stops at its first failing action, so a failed run may have left the comment with no transition behind it.',
    );
    return result(exitForResult(sent), { stoppedAt: 3, labels, assignees, transport: route.transport, relay: sent });
  }

  // ── ④ 回读 — the board, never the run's word ──────────────────────────────
  const dispatchedAt = Number.isFinite(sent.dispatchedAt) ? sent.dispatchedAt : sentAt;
  const runRef = sent.run?.url ?? sent.run?.id ?? '';
  const back = await doCall('card-read', base, {});
  const sinceIso = encodeURIComponent(new Date(dispatchedAt - 60_000).toISOString());
  const tailRead = back.verdict === 'ok' ? await doCall('comments-list', `${base}/comments?since=${sinceIso}&per_page=100`, {}) : null;
  if (back.verdict !== 'ok' || tailRead.verdict !== 'ok') {
    const what = back.verdict !== 'ok' ? `${back.call} -> HTTP ${back.status}` : `${tailRead.call} -> HTTP ${tailRead.status}`;
    record(
      `[${stamp()}] ④ read-back — COULD NOT READ (${what}). The relay run ${runRef} completed with success, and ⛔ that is NOT a read-back: ` +
        'the release is NOT MEASURED. Go READ the card; ⛔ do not re-run blind.',
    );
    return result(EXIT_PREREQUISITE, { stoppedAt: 4, labels, assignees, relay: sent });
  }
  const backLabels = labelNamesOf(back.json?.labels);
  const backAssignees = loginsOf(back.json?.assignees);
  const hit = pickRelayComment(Array.isArray(tailRead.json) ? tailRead.json : [], body, dispatchedAt);
  const labelVerdict = readBackVerdict({ target: labels.target, removeCalls: labels.removeCalls, readBack: backLabels });
  const assigneeVerdict = readBackVerdict({ target: assignees.target, removeCalls: assignees.removeCalls, readBack: backAssignees });
  record(
    `[${stamp()}] ④ 回读 — ${backLabels.length} label(s): ${render(backLabels)} · ${backAssignees.length} assignee(s): ${render(backAssignees)} · ` +
      `release comment ${hit ? hit.id : 'NOT FOUND storing the body this run sent'}`,
  );
  if (labelVerdict.concurrentAdds.length) {
    record(`[${stamp()}] ④ note — ${render(labelVerdict.concurrentAdds)} is on the card and was never in this write's target. ⛔ NOT a mismatch: another seat's additive write.`);
  }
  if (!hit || !verdictIsClean(labelVerdict) || !verdictIsClean(assigneeVerdict)) {
    record(
      `[${stamp()}] ④ MISMATCH — comment ${hit ? 'landed' : 'MISSING'} · labels missing ${render(labelVerdict.missing)} · labels that survived removal ` +
        `${render(labelVerdict.survivedRemoval)} · assignees that survived removal ${render(assigneeVerdict.survivedRemoval)}. The relay run ${runRef} ` +
        'reported success and the board does not show the release whole. ⛔ Not repaired here — under the relay a re-add is a second write. Go READ the card and fix it deliberately.',
    );
    return result(EXIT_READ_BACK_MISMATCH, { stoppedAt: 4, labels, assignees, relay: sent, comment: hit?.id ?? null, labelVerdict, assigneeVerdict });
  }
  const said = commentReadBackVerdict({
    stamp: rendered.stamp,
    writtenAt: hit.created_at,
    sent: body,
    stored: hit.body,
    substituted: rendered.substituted,
    quoted: rendered.quoted,
    verbatim: rendered.verbatim,
    verbatimTokens: rendered.verbatimTokens,
  });
  for (const l of said.lines ?? []) record(`    ${String(l).trim()}`);
  record(`[${stamp()}] ④ MATCHES — released: labels ${render(backLabels)} · assignees none · comment ${hit.id} (via the relay run ${runRef}) · ${resume.line}`);
  return result(EXIT_OK, { labels, assignees, relay: sent, comment: hit.id, resume: resume.line, backLabels, backAssignees, transport: route.transport });
}

const HANDOFF =
  'A seat with no mutate channel does NOT invent one: hand the write to a seat that has one by filing a card in ' +
  'the target lane that names this card, this exact command and what it should produce. ⛔ Never MCP `issue_write` ' +
  '— lock 1 denies it in `.claude/settings.json`, and it was the whole-set replace this tool exists to avoid.';

function reportPrerequisite(r) {
  return (
    `PREREQUISITE NOT MET — ${r.call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}.\n` +
    `  Fix:  run this where node's fetch reaches api.github.com with a token that can write issues (a GitHub\n` +
    `        Actions runner, or an agent container with ${PROXY_FLAG} — this script re-execs itself with that\n` +
    '        flag when HTTPS_PROXY is set).\n' +
    `  ⛔ NOT MEASURED. Exit ${EXIT_PREREQUISITE} is distinct from ${EXIT_PLATFORM_REFUSAL}'s "the platform refused\n` +
    '  every channel" and from 0. Capture it BEFORE any pipe.'
  );
}

// ---------------------------------------------------------------------------
// Self-test — offline, with a FAKE BOARD rather than a model of one.
//
// The fake implements the three verbs' real semantics, including the one that
// matters: `card-patch` REPLACES `labels` and `assignees` wholesale. A fake that
// merged instead would pass every assertion below while the echo this tool
// exists for went untested.
// ---------------------------------------------------------------------------

/** Which op a (method, path) pair is — the same routing the live path uses. */
export function classifyOp(method, path) {
  if (/\/issues\/\d+\/events(\?|$)/.test(path)) return 'events-list';
  if (/\/issues\/comments\/\d+$/.test(path)) return 'comment-read';
  if (/\/issues\/\d+\/comments(\?|$)/.test(path)) return 'comments-list';
  if (/\/branches\//.test(path)) return 'branch-read';
  if (/\/pulls(\?|$)/.test(path)) return 'pulls-list';
  if (/\/pulls\/\d+$/.test(path)) return 'pull-read';
  if (/\/pulls\/\d+\/reviews(\?|$)/.test(path)) return 'reviews-list';
  if (/\/pulls\/\d+\/files(\?|$)/.test(path)) return 'pull-files-list';
  if (/\/commits\/[0-9a-f]+\/check-runs(\?|$)/.test(path)) return 'check-runs-list';
  if (/\/commits\/[0-9a-f]+$/.test(path)) return 'commit-read';
  if (/\/contents\//.test(path)) return 'contents-read';
  if (/\/labels\/[^/]+$/.test(path) && method === 'DELETE') return 'label-delete';
  if (/\/labels$/.test(path)) return 'label-add';
  if (/\/assignees$/.test(path)) return method === 'DELETE' ? 'assignee-remove' : 'assignee-add';
  if (method === 'PATCH') return 'card-patch';
  return 'card-read';
}

/**
 * A board with the three verbs' real semantics.
 *
 * `hooks` maps an op to a queue of canned responses (shift per call, then the
 * real behaviour resumes) — that is how a refusal, an exhausted quota and a
 * dead route get exercised without a network. `before` runs on every call and
 * is where a CONCURRENT seat's write is injected, which is the only way to
 * produce "stripped underneath" deterministically.
 *
 * For `--release` the board also carries the card's `comments` (paged for
 * real, honouring `since`), its `branches` (name → tip sha), its open `pulls`
 * (head ref) and a `serverNow` instant that every answer's `Date` header
 * reports — the clock the release reads an age from, which is deliberately
 * not this process's.
 */
const path0 = (path) => path.slice(path.indexOf('/contents/') + '/contents/'.length).split('?')[0];
export function fakeBoard(initial = {}) {
  const board = {
    number: initial.number ?? 7,
    state: initial.state ?? 'open',
    labels: [...(initial.labels ?? [])],
    assignees: [...(initial.assignees ?? [])],
    comments: [...(initial.comments ?? [])],
    branches: { ...(initial.branches ?? {}) },
    pulls: [...(initial.pulls ?? [])],
    // The card's issue events (the hand-set grade read). A fixture that names none is a board the FLEET labelled:
    // one bot `labeled` event per label it carries, so only a fixture that says so has a grade set by hand.
    events: initial.events ?? null,
    // The card's timeline rows (`zone-scope.mjs`'s blocker route reads its `cross-referenced` events), paged as GitHub does.
    timeline: [...(initial.timeline ?? [])],
    timelineStatus: initial.timelineStatus ?? null,
    serverNow: initial.serverNow ?? null,
    // 'issue' (default) | 'pull' | 'unreadable' — what step ①'s card object says the target is.
    kind: initial.kind ?? 'issue',
    // A pull's two landing fields, as `GET /pulls/{n}` answers them (`--land`'s read-back).
    draft: initial.draft ?? true,
    cardDraft: initial.cardDraft ?? true,
    autoMerge: initial.autoMerge ?? null,
    // What step ① and `GET /pulls/{n}` answer for a pull's text, and what the `--land` dogfood gate reads beside it:
    // the head, the pull's changed files (`pullFiles`, as `GET /pulls/{n}/files` rows; `changedFiles` is the count
    // `GET /pulls/{n}` declares, the listing's length unless a fixture says otherwise) and the check runs on each
    // commit (`checkRuns`: sha → rows, as `GET /commits/{sha}/check-runs` lists them). `--handoff` reads OTHER cards'
    // threads (`cards`: number → comments) and each commit's parents (`commits`: sha → parent shas).
    title: initial.title ?? ((initial.kind ?? 'issue') === 'pull' ? 'fix(pm): a fixture pull' : 'A fixture card'),
    body: initial.body ?? null,
    head: { ...(initial.head ?? { sha: 'f'.repeat(40), ref: 'claude/issue-8-fixture' }) },
    baseRef: initial.baseRef ?? 'main',
    // The base branch's sha as `GET /pulls/{n}` answers it — what `--handoff` hands the PASS reader as its base ref.
    baseSha: initial.baseSha ?? null,
    cards: { ...(initial.cards ?? {}) },
    // The open ask's reads: the card's own `parent_issue_url`, and OTHER cards as `GET /issues/{n}` answers them
    // (`issues`: number → issue object). A number no fixture names is answered as before, with this board's card.
    parentIssueUrl: initial.parentIssueUrl ?? null,
    issues: { ...(initial.issues ?? {}) },
    commits: { ...(initial.commits ?? {}) },
    pullFiles: [...(initial.pullFiles ?? [{ filename: 'scripts/pm/fixture.mjs', status: 'modified' }])],
    changedFiles: initial.changedFiles ?? null,
    checkRuns: { ...(initial.checkRuns ?? {}) },
    // `--handoff`'s reads: the pull's author, its pending review requests, its submitted reviews, and each commit's
    // committer date (`commitDates`: sha → ISO), which `GET /commits/{sha}` answers beside the parents.
    author: initial.author ?? 'objectstack-fleet[bot]',
    requested: [...(initial.requested ?? [])],
    reviews: [...(initial.reviews ?? [])],
    commitDates: { ...(initial.commitDates ?? {}) },
    // Files at the head, as `GET /contents/{path}?ref=` answers them (base64): the changesets the review face reads.
    files: { ...(initial.files ?? {}) },
    // The zone scope gate's reads: seat-post comments in ANY repository (`repo` → rows carrying `issue`), each read by
    // repository and comment id and listed per seat post, `since` and paging honoured as the platform does.
    scopeRepos: { ...(initial.scopeRepos ?? {}) },
    // The threads those records sit on, keyed `OWNER/NAME#N` → `{ title, labels }`, read as the issues endpoint answers.
    scopePosts: { ...(initial.scopePosts ?? {}) },
  };
  const calls = [];
  const bodies = [];
  const hooks = new Map(Object.entries(initial.hooks ?? {}).map(([k, v]) => [k, [...v]]));
  const before = initial.before ?? (() => {});

  const call = async (path, init = {}) => {
    const method = init.method ?? 'GET';
    const op = classifyOp(method, path);
    calls.push({ op, method, path });
    if (init.body) bodies.push({ op, body: init.body });
    before(op, board, calls.length);

    const wrap = (status, json = null, rateRemaining = 5000) => ({
      status,
      json,
      rateRemaining,
      detail: typeof json?.message === 'string' ? json.message : '',
      call: `${method} ${path}`,
      date: board.serverNow === null ? null : new Date(board.serverNow).toUTCString(),
    });

    const queued = hooks.get(op);
    if (queued?.length) {
      const h = queued.shift();
      return wrap(h.status, h.json ?? { message: 'canned' }, h.rateRemaining ?? 5000);
    }

    const scoped = /^\/repos\/([^/]+\/[^/]+)\/issues\/(?:comments\/(\d+)$|(\d+)\/comments(?:\?|$)|(\d+)$)/u.exec(path);
    if (scoped && scoped[1] in board.scopeRepos && Number(scoped[3] ?? scoped[4]) !== board.number) {
      const rows = board.scopeRepos[scoped[1]];
      if (scoped[4]) {
        const p = board.scopePosts[`${scoped[1]}#${scoped[4]}`];
        return p ? wrap(200, { number: Number(scoped[4]), title: p.title, labels: (p.labels ?? []).map((name) => ({ name })) }) : wrap(404, { message: 'Not Found' });
      }
      if (scoped[2]) {
        const c = rows.find((x) => String(x.id) === scoped[2]);
        return c ? wrap(200, { ...c, issue_url: `https://api.github.com/repos/${scoped[1]}/issues/${c.issue}` }) : wrap(404, { message: 'Not Found' });
      }
      const query = new URLSearchParams(path.includes('?') ? path.slice(path.indexOf('?') + 1) : '');
      const since = query.get('since') ? Date.parse(query.get('since')) : -Infinity;
      const size = Number(query.get('per_page') ?? 30);
      const page = Number(query.get('page') ?? 1);
      const on = rows.filter((x) => String(x.issue) === scoped[3] && Date.parse(x.updated_at ?? x.created_at) >= since);
      return wrap(200, on.slice((page - 1) * size, page * size));
    }
    if (op === 'events-list') {
      const all = board.events ?? board.labels.map((name) => ({ event: 'labeled', label: { name }, actor: { login: RELAY_COMMENT_AUTHOR, type: 'Bot' }, performed_via_github_app: null, created_at: '2026-01-01T00:00:00Z' }));
      const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
      const size = Number(query.get('per_page') ?? 100);
      const page = Number(query.get('page') ?? 1);
      return wrap(200, all.slice((page - 1) * size, page * size));
    }
    const timelinePage = /\/issues\/\d+\/timeline\?per_page=(\d+)&page=(\d+)$/u.exec(path);
    // `timelineStatus`: a fixture whose timeline read the platform does not answer (the path classifies as no op of
    // its own, so no `hooks` queue can single it out).
    if (timelinePage && board.timelineStatus !== null) return wrap(board.timelineStatus, { message: 'fixture: a read the platform did not answer' });
    if (timelinePage) return wrap(200, board.timeline.slice((timelinePage[2] - 1) * timelinePage[1], timelinePage[2] * timelinePage[1]));
    if (op === 'comment-read') {
      const id = Number(path.slice(path.lastIndexOf('/') + 1));
      const c = board.comments.find((x) => x.id === id);
      if (!c) return wrap(404, { message: 'Not Found' });
      return wrap(200, { ...c, issue_url: `https://api.github.com/repos/o/r/issues/${c.issue ?? board.number}` });
    }
    if (op === 'comments-list' && Number(path.match(/\/issues\/(\d+)\/comments/)?.[1]) !== board.number) {
      const n = Number(path.match(/\/issues\/(\d+)\/comments/)[1]);
      if (!(n in board.cards)) return wrap(404, { message: 'Not Found' });
      const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
      const size = Number(query.get('per_page') ?? 100);
      const page = Number(query.get('page') ?? 1);
      return wrap(200, board.cards[n].slice((page - 1) * size, page * size));
    }
    if (op === 'commit-read') {
      const sha = path.slice(path.lastIndexOf('/') + 1);
      if (!(sha in board.commits) && !(sha in board.commitDates)) return wrap(404, { message: 'No commit found' });
      return wrap(200, { sha, parents: (board.commits[sha] ?? []).map((p) => ({ sha: p })), commit: { committer: { date: board.commitDates[sha] ?? null } } });
    }
    if (op === 'contents-read') {
      const file = decodeURIComponent(path0(path));
      if (!(file in board.files)) return wrap(404, { message: 'Not Found' });
      if (typeof board.files[file] === 'object') return wrap(board.files[file].status, { message: 'fixture: a read the platform did not answer' });
      return wrap(200, { path: file, encoding: 'base64', content: Buffer.from(board.files[file], 'utf8').toString('base64') });
    }
    if (op === 'reviews-list') {
      if (board.kind !== 'pull') return wrap(404, { message: 'Not Found' });
      return wrap(200, board.reviews);
    }
    if (op === 'pull-files-list' || op === 'check-runs-list') {
      if (board.kind !== 'pull') return wrap(404, { message: 'Not Found' });
      const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
      const size = Number(query.get('per_page') ?? 30);
      const page = Number(query.get('page') ?? 1);
      if (op === 'pull-files-list') return wrap(200, board.pullFiles.slice((page - 1) * size, page * size));
      // As GitHub lists them: the rows on THAT commit carrying the asked name, a page at a time, under a total.
      const sha = /\/commits\/([0-9a-f]+)\/check-runs/.exec(path)[1];
      const named = (board.checkRuns[sha] ?? []).filter((r) => r.name === query.get('check_name'));
      return wrap(200, { total_count: named.length, check_runs: named.slice((page - 1) * size, page * size) });
    }
    if (op === 'comments-list') {
      const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
      const size = Number(query.get('per_page') ?? 100);
      const page = Number(query.get('page') ?? 1);
      const since = query.get('since') ? Date.parse(query.get('since')) : Number.NEGATIVE_INFINITY;
      const all = board.comments.filter((c) => Date.parse(c.updated_at ?? c.created_at) >= since);
      return wrap(200, all.slice((page - 1) * size, page * size));
    }
    if (op === 'branch-read') {
      const name = decodeURIComponent(path.slice(path.indexOf('/branches/') + '/branches/'.length));
      if (!(name in board.branches)) return wrap(404, { message: 'Branch not found' });
      return wrap(200, { name, commit: { sha: board.branches[name] } });
    }
    if (op === 'pulls-list') {
      const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
      const head = String(query.get('head') ?? '').split(':').slice(1).join(':');
      return wrap(200, board.pulls.filter((p) => p.head?.ref === head && (p.state ?? 'open') === (query.get('state') ?? 'open')));
    }

    if (op === 'pull-read') {
      if (board.kind !== 'pull') return wrap(404, { message: 'Not Found' });
      // Both repositories, as GitHub answers them: H43's draft clause is quiet on a head it cannot place in its base.
      const slug = path.match(/^\/repos\/([^/]+\/[^/]+)\//u)?.[1] ?? null;
      return wrap(200, {
        number: board.number,
        state: board.state,
        draft: board.draft,
        auto_merge: board.autoMerge,
        title: board.title,
        body: board.body,
        head: { ...board.head, repo: { full_name: slug } },
        base: { ref: board.baseRef, ...(board.baseSha === null ? {} : { sha: board.baseSha }), repo: { full_name: slug } },
        ...(board.changedFiles === false ? {} : { changed_files: board.changedFiles ?? board.pullFiles.length }),
        user: { login: board.author },
        requested_reviewers: board.requested.map((login) => ({ login })),
        labels: board.labels.map((name) => ({ name })),
        assignees: board.assignees.map((login) => ({ login })),
      });
    }
    if (op === 'card-read' && Number(path.match(/\/issues\/(\d+)$/)?.[1]) in board.issues) {
      return wrap(200, board.issues[Number(path.match(/\/issues\/(\d+)$/)[1])]);
    }
    if (op === 'card-read') {
      // The two members `readTargetKind` reads, shaped as GitHub's issues endpoint answers them.
      const kindMembers =
        board.kind === 'pull'
          ? { html_url: `https://github.com/o/r/pull/${board.number}`, pull_request: { url: `https://api.github.com/repos/o/r/pulls/${board.number}` } }
          : board.kind === 'unreadable'
            ? {}
            : { html_url: `https://github.com/o/r/issues/${board.number}` };
      return wrap(200, {
        number: board.number,
        ...kindMembers,
        title: board.title,
        body: board.body,
        state: board.state,
        // The issues endpoint answers `draft` for a pull request (and for nothing else); `cardDraft: false` is a
        // fixture whose step ① read carries no such field, so `--land` reads the pull for it.
        ...(board.kind === 'pull' && board.cardDraft !== false ? { draft: board.draft } : {}),
        labels: board.labels.map((name) => ({ name })),
        assignees: board.assignees.map((login) => ({ login })),
        // The sub-issue parent, as the issues endpoint answers it (`null` on a card with none).
        parent_issue_url: board.parentIssueUrl,
      });
    }
    if (op === 'label-add') {
      board.labels = dedupe([...board.labels, ...(init.body?.labels ?? [])]);
      return wrap(200, board.labels.map((name) => ({ name })));
    }
    if (op === 'label-delete') {
      const name = decodeURIComponent(path.split('/labels/')[1]);
      if (!board.labels.includes(name)) return wrap(404, { message: 'Label does not exist' });
      board.labels = board.labels.filter((l) => l !== name);
      return wrap(200, board.labels.map((n) => ({ name: n })));
    }
    if (op === 'assignee-add') {
      board.assignees = dedupe([...board.assignees, ...(init.body?.assignees ?? [])]);
      return wrap(201, { assignees: board.assignees.map((login) => ({ login })) });
    }
    if (op === 'assignee-remove') {
      const drop = new Set(init.body?.assignees ?? []);
      board.assignees = board.assignees.filter((a) => !drop.has(a));
      return wrap(200, { assignees: board.assignees.map((login) => ({ login })) });
    }
    // card-patch — the DESTRUCTIVE one, modelled destructively on purpose.
    board.labels = dedupe(init.body?.labels ?? []);
    board.assignees = dedupe(init.body?.assignees ?? []);
    return wrap(200, {
      state: board.state,
      labels: board.labels.map((name) => ({ name })),
      assignees: board.assignees.map((login) => ({ login })),
    });
  };

  return { board, calls, bodies, call };
}

/** Drive the whole tool offline: parse, plan, write and read back against a fake board. */
const DIRECT_ROUTE = Object.freeze({ requested: 'direct', transport: 'direct', reason: 'self-test: direct', error: null, session: null });

/**
 * A fake relay: for `success` it applies the actions to THE SAME fake board
 * the run reads back from, the way the executor would on the real one, then
 * answers a completed run; the other outcomes answer the shapes
 * `sendFleetWrite` returns without touching the board.
 */
function fakeRelay(board, outcome = 'success', sent = []) {
  const RUN = { id: 42, url: 'https://github.test/run/42', status: 'completed', conclusion: 'success' };
  let nextCommentId = 9000;
  return async (payload) => {
    sent.push(payload);
    const dispatchedAt = board.serverNow ?? Date.now();
    const base = { requestId: payload.request_id, startMs: 1, ceilingMs: 2, status: 204, verdict: 'ok', detail: '', dispatchedAt };
    if (outcome === 'no-run') return { ...base, state: 'no-run', ok: false, run: null, detail: 'no run appeared' };
    if (outcome === 'timeout') return { ...base, state: 'timeout', ok: false, run: { ...RUN, status: 'in_progress', conclusion: null } };
    if (outcome === 'failure') return { ...base, state: 'failure', ok: false, run: { ...RUN, conclusion: 'failure' }, detail: 'conclusion failure' };
    if (outcome === 'refused') return { ...base, state: 'refused', ok: false, status: 404, verdict: 'refusal', run: null, detail: 'Not Found' };
    // `lie`: the run says success and applies nothing — the read-back must catch it. `lie-OP,OP`: it skips just
    // those ops; `mangle-comment`: the comment is stored with a byte the sanitizer ate — both caught the same way.
    const skipped = outcome.startsWith('lie-') ? outcome.slice(4).split(',') : [];
    for (const a of outcome === 'lie' ? [] : payload.actions.filter((x) => !skipped.includes(x.op))) {
      if (a.op === 'comment') {
        const at = new Date(dispatchedAt).toISOString();
        const stored = outcome === 'mangle-comment' ? a.body.replace('Claim:', 'Claim') : a.body;
        board.comments.push({ id: ++nextCommentId, body: `${stored}${PLATFORM_COMMENT_FOOTER}`, created_at: at, updated_at: at });
      }
      if (a.op === 'pr_ready') board.draft = false;
      if (a.op === 'automerge_enable') board.autoMerge = { merge_method: 'squash', enabled_by: { login: 'objectstack-fleet[bot]' } };
      if (a.op === 'labels_add') board.labels = dedupe([...board.labels, ...a.labels]);
      if (a.op === 'labels_remove') board.labels = board.labels.filter((l) => !a.labels.includes(l));
      if (a.op === 'assign') board.assignees = dedupe([...board.assignees, ...a.assignees]);
      if (a.op === 'unassign') board.assignees = board.assignees.filter((u) => !a.assignees.includes(u));
      if (a.op === 'pr_request_reviewers') board.requested = dedupe([...board.requested, ...a.reviewers]);
    }
    return { ...base, state: 'success', ok: true, run: RUN, detail: 'conclusion success' };
  };
}

/**
 * The REAL transport shape: fleet-write's own `sendFleetWrite` — its dispatch POST, its run poll, its body
 * read-back with whatever judge this file hands it — over a fake `fetch` that answers from THE SAME fake board
 * (the dispatch applies the stroke as the executor would, through `fakeRelay`). Only the network, the clock, the
 * sleeps and the throttle file are fake, so a read-back that cannot settle under the real send cannot settle
 * here either. Every send is raced against a wall-clock ceiling: an unsettled promise answers `never-settled`
 * instead of draining the event loop.
 */
const REAL_TRANSPORT_CEILING_MS = 15_000;
function realTransport(board, sent = []) {
  const apply = fakeRelay(board, 'success', []);
  const at = board.serverNow ?? Date.UTC(2026, 10, 8, 15, 0, 0);
  const dir = mkdtempSync(join(tmpdir(), 'label-write-real-transport-'));
  let requestId = null;
  const headers = new Headers({ 'x-ratelimit-remaining': '4999' });
  const answer = (status, json) => ({ status, headers, json: async () => json });
  const RUN = () => ({ id: 42, display_title: `fleet-write ${requestId}`, name: 'Fleet Write', html_url: 'https://github.test/run/42', status: 'completed', conclusion: 'success' });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    if (method === 'POST' && u.pathname.endsWith('/dispatches')) {
      const payload = JSON.parse(init.body).client_payload;
      requestId = payload.request_id;
      await apply(payload);
      return answer(204, null);
    }
    if (method !== 'GET') return answer(405, { message: 'self-test: the real transport writes nothing but the dispatch' });
    if (u.pathname.endsWith('/actions/runs')) return answer(200, { total_count: 1, workflow_runs: [RUN()] });
    if (/\/actions\/runs\/42$/u.test(u.pathname)) return answer(200, RUN());
    if (/\/issues\/\d+\/comments$/u.test(u.pathname)) return answer(200, Number(u.searchParams.get('page') ?? '1') > 1 ? [] : board.comments);
    return answer(404, { message: 'Not Found' });
  };
  const send = async (payload, opts = {}) => {
    sent.push(payload);
    let timer;
    const ceiling = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ state: 'never-settled', ok: false, requestId: payload.request_id, run: null, status: 204, verdict: 'ok', detail: `sendFleetWrite did not settle within ${REAL_TRANSPORT_CEILING_MS} ms` }), REAL_TRANSPORT_CEILING_MS);
    });
    const real = sendFleetWrite(payload, {
      ...opts,
      fetch: fetchImpl,
      now: () => at,
      sleep: async () => {},
      ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] },
      pace: { file: join(dir, 'pace.jsonl'), env: { OS_PM_WRITE_MIN_GAP_MS: '0' }, log: () => {}, exit: (code) => { throw new Error(`self-test: the throttle refused with exit ${code}`); } },
    });
    try {
      return await Promise.race([real, ceiling]);
    } finally {
      clearTimeout(timer);
    }
  };
  return { send, sent, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

async function driveOffline(argv, boardInit = {}, extra = {}) {
  const fake = fakeBoard(boardInit);
  const parsed = parseOptions(argv);
  if (!parsed.ok) return { parsed, exit: EXIT_USAGE, fake, out: [] };
  const out = [];
  const sent = [];
  const send = extra.send ?? (extra.relay ? fakeRelay(fake.board, extra.relay, sent) : undefined);
  const files = extra.files ?? {};
  const readText = (p) => {
    if (p in files) return files[p];
    throw new Error(`ENOENT: no such file, open '${p}'`);
  };
  const res = await runLabelWrite(parsed.options, { call: fake.call, log: (l) => out.push(l), route: extra.route ?? DIRECT_ROUTE, send, readText, now: extra.now, tierReading: extra.tierReading ?? OFFLINE_UNGOVERNED_TIER, recognisers: extra.recognisers, approvers: extra.approvers, gitReader: extra.gitReader ?? (() => null), ruledArm: extra.ruledArm });
  return { parsed, exit: res.exit, res, fake, out, sent, text: out.join('\n') };
}

/**
 * The tier reading an offline drive hands `--land` and `--handoff` when its fixture names none: NOT governed. ⛔ The
 * live default spawns `check-governed-merges.mjs --pr` against the network, which no self-test case may reach.
 */
const OFFLINE_UNGOVERNED_TIER = async () => ({ exit: 0, json: { repo: 'objectstack', governed: false, tier: null, matched: [], hitPaths: [], clearPaths: [], size: { exceeds: false, lifted: null }, fork: { isFork: false } }, detail: '' });

// ── the two fixture cards the protocol names, and the drive for `--release` ──
const KNOCK_AT = '2026-10-06T16:28:44Z';
const CLAIM_AT = '2026-10-05T16:25:00Z';
const hoursAfterKnock = (h) => Date.parse(KNOCK_AT) + h * 3_600_000;
const RELEASE_BRANCH = 'claude/issue-7-silent';
const RELEASE_TIP = 'abcdef1234567890abcdef1234567890abcdef12';
const RELEASE_FILE = '/tmp/self-test/release.md';
/** The operator's text WITHOUT its signature line — `judgeBody` refuses it before the stroke. */
const RELEASE_TEXT_UNSIGNED =
  'Release: session `session_01TRIAGE000000000000000000` · reason: a silent claim — the owned-24h re-check 200 has had no answer · destination `pm:queue`\n\n' +
  'Provenance, three items: the triage duties text (the reclaim clock); verbatim 「敲门后 `RECLAIM_AFTER_HOURS = 12` 小时无答复 ⇒ 兄弟席一笔中继释放」; said in `triage-duties.md`. Stamped {{NOW}}.';
/** The text a triage seat sends: its signature line, then the `Release:` line (#27113). */
const RELEASE_TEXT = `triage#1 · os-justin · session_01TRIAGE000000000000000000\n${RELEASE_TEXT_UNSIGNED}`;
/** A silent card: claimed, knocked ~24 h later, nothing since. `serverNow` is what the fixture varies. */
const silentCard = (serverNowHoursAfterKnock, extra = {}) => ({
  number: 7,
  labels: ['pm:dispatched', 'domain:skills', 'priority:p1', 'tooling'],
  assignees: ['os-tesla'],
  comments: [
    { id: 100, body: 'Claim: PM loop round 1\nSession: `session_01HOLDER00000000000000000`\nBranch: `claude/issue-7-silent`', created_at: CLAIM_AT, updated_at: CLAIM_AT },
    { id: 200, body: '## Owned-24h re-check: the claim is over 24 h old, the branch has had no commit for about 24 h, and no PR is open\n\nTriage seat · one line, please.', created_at: KNOCK_AT, updated_at: KNOCK_AT },
  ],
  branches: { [RELEASE_BRANCH]: RELEASE_TIP },
  pulls: [],
  serverNow: hoursAfterKnock(serverNowHoursAfterKnock),
  ...extra,
});
const RELEASE_ARGV = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--release', '--recheck-comment', '200', '--comment-file', RELEASE_FILE, '--resume-from', `${RELEASE_BRANCH}@abcdef1234`];

async function driveRelease(argv, boardInit, extra = {}) {
  const fake = extra.board ?? fakeBoard(boardInit);
  const parsed = parseOptions(argv);
  if (!parsed.ok) return { parsed, exit: EXIT_USAGE, fake, out: [], sent: [], text: '' };
  const out = [];
  const sent = [];
  const send = extra.send ?? fakeRelay(fake.board, extra.relay ?? 'success', sent);
  const files = { [RELEASE_FILE]: RELEASE_TEXT, ...(extra.files ?? {}) };
  const res = await runRelease(parsed.options, {
    call: fake.call,
    log: (l) => out.push(l),
    route: extra.route ?? { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ' },
    send,
    // THIS process's clock — deliberately far from the server's, so a release that read it would be caught.
    now: extra.now ?? (() => new Date(Date.UTC(2030, 0, 1))),
    readText: (p) => {
      if (p in files) return files[p];
      throw new Error(`ENOENT: no such file, open '${p}'`);
    },
  });
  const direct = fake.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
  return { parsed, exit: res.exit, res, fake, out, sent, direct, text: out.join('\n') };
}

/**
 * The no-run conformance probe — `fleet-write/dispatch.mjs`'s header names the
 * contract and its self-test drives it: ONE stroke (an add) through this tool's
 * real write path against the offline fake board, on the route and the sender
 * the conformance hands in. Answers the exit, every request that left this
 * process directly (`METHOD /path`), and what the tool printed.
 */
export async function relayMissProbe({ route, send }) {
  const run = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'x'], { labels: [] }, { route, send });
  return { exit: run.exit, calls: run.fake.calls.map((c) => `${c.method} ${c.path}`), text: run.text };
}

// The battery ledger this self-test's floor is evaluated against. A battery
// that stops registering cases is the bug; a pinned TOTAL would hide it the
// moment a sibling battery grows (#13489, the shape post-stamped.mjs carries).
const FOLD_BATTERY = "the fold: a claim (comment + labels + assignee) and a verdict (comment + pr_ready + automerge_enable) as ONE relay stroke, the comment judged on post-stamped's path, every part read back on its own line, a part that fails read-back exit 4 and never repaired, RELAY-ONLY";
const REAL_TRANSPORT_BATTERY = "the real transport: a comment-bearing stroke (a fold, a release) through fleet-write's own sendFleetWrite — fake fetch, real dispatch, real read-back — settles, exit 0, every ④ line printed";
const KIND_BATTERY = 'the kind rule: no pm state added to a pull request, no `pm:awaiting-merge` added to an issue, a removal never refused, an unreadable kind refused — on both write paths, before the transport';
const LAND_DOGFOOD_BATTERY = "the --land dogfood gate: a `!` title or a narrowing the body declares lands only on a completed `success` check run named `Dogfood battery (opt-in)` on the pull's head sha — any such run on that sha, never the newest of that name — and only when the pull's own file list leaves the lane's workflow alone; nothing an agent typed is read; every NOT MEASURED refuses before any send; an unmarked pull, or one in a repository with no battery, is not judged";
const STATELESS_BATTERY = 'the stateless write: an OPEN card never loses its last pm state unless the same write adds a state or needs-user-decision or closes it, a parked card never keeps an assignee a state or assignee move left there, a release stays legal — before the transport, zero writes';
const PREFLIGHT_BATTERY = 'the round\'s writes: `--preflight FILE` judges every planned row by its act\'s own refusals and sends nothing, and a run under PM_WRITE_LEDGER appends its ledger line';
const HAND_SET_BATTERY = "the hand-set grade: a `priority:*` whose newest `labeled` event is not the fleet's (no app, no bot actor), or is the fleet's with its own `Ruling-ref: <that grade>` fold beside it, is never changed — refused at step ② with zero writes unless the folded comment's `Ruling-ref:` names the grade it writes";
const HANDOFF_BATTERY = "--handoff: the Tier H hand-off — request comment, pm:awaiting-merge, the author-approver assigned and the rest requested — as ONE relay stroke, refused with zero writes off Tier H, the size limb or a declared narrowing (the narrowed leg), or without a seat ACCEPT newer than the head and a same-head trusted PASS on the PR or its card at the tier its face owes, read back with the H43 and H48 rows themselves on a slice that carries the size limb; idempotent only with the brief on the thread, never the seat's own account; --dry-run the per-round reading, exit 7 while owed";
const LAND_APPROVAL_BATTERY = "the --land Tier H approval gate: a Tier H pull is readied or armed only with an authorized approval or a standing authorized enqueue on record — refused with zero writes without one, exit 3 on a tier, review or timeline read that did not answer, not judged off Tier H — and `pr_ready` is left out of the stroke on a pull that already reads ready";
const OPEN_ASK_BATTERY = 'the open ask: `pm:dispatched` on a card whose own body or parent topic asks the maintainer, with no ruling on record, is refused at step ② with zero writes, naming `pm:blocked`; a recorded ruling, a folded `Ruling-ref:` and every other write pass';
const ZONE_SCOPE_BATTERY = "the zone claim's scope gate: a claim stroke carrying `Area:` folds only when the cited scope record — read by repository + comment id, the newest for its zone and account on its seat post, a `pm:seat` thread whose title names the claim's own seat — covers the card's live labels or parent or lists it, and the claim's `Grade:` is the card's live grade; a miss or a missing record line is exit 2 with zero writes naming the record, the labels and the maintainer's words; an unread record is exit 3; a claim with no `Area:` line is unchanged";
const SELF_TEST_BATTERIES = Object.freeze({
  'the re-exec guard: the name this tool sets, and the patrol name that must not silence it': 11,
  'the arithmetic: union, difference, and the two idempotent no-ops': 12,
  'the ONE-OF refusal, and the one declared exception': 8,
  'the read-back verdict: three buckets, three different meanings': 7,
  'the classifier: a 404 that is success, and a 403 that must not fall back': 12,
  'the four steps, end to end against a fake board': 10,
  'the fallback: one PATCH, and the assignee echo that makes it survivable': 7,
  'the remaining exits: refusal, mismatch, the ONE-OF block and the dry run': 5,
  [KIND_BATTERY]: 25,
  'the retired lane aliases: an --add of domain:engine / services / cli / rest is written as domain:server before the target, step ② says so, the read-back is clean on either transport; --remove and a live domain:* label pass untouched': 8,
  'the CLI: what a typo must never be allowed to mean': 8,
  'the relay transport: ONE dispatch carrying the whole stroke, the same read-back, and an accepted dispatch with no run UNCONFIRMED under auto too — never a direct write': 14,
  'the release: a silent claim reclaimed in ONE relay stroke — Release: comment → pm:queue on → pm:dispatched off → unassign — on the knock\'s SERVER-clock age, RELAY-ONLY, never a direct write': 34,
  [FOLD_BATTERY]: 29,
  [REAL_TRANSPORT_BATTERY]: 5,
  [FIRST_TOUCH_BATTERY]: 38,
  // Raised 23 → 38 with the parent-label exemption (#40896): the floor had lagged at 23 under 32 cases; six added, now exact.
  [STATELESS_BATTERY]: 38,
  // Re-pinned 70 → 64 by maintainer ruling 7269391948 (letter D): the door reads the opt-in lane's check run on the head
  // and nothing an agent typed, so the report, sibling-pull, tie and commit-walk cases left with the code they drove
  // (each flip is pre-registered in its case's name: "FLIPPED by ruling D (was …)"); the lane's own cases joined.
  [LAND_DOGFOOD_BATTERY]: 64,
  [HAND_SET_BATTERY]: 42,
  // Raised 59 → 68 with the carried PASS: the git reader and base ref handed to the guard's `regenCarry`, both directions.
  // Raised 68 → 81 with the bounce: each trigger refused, each trigger's exit, the unbounced control and the flake,
  // foreign-author and untrusted-reviewer controls that keep it a narrowing rather than a silencer.
  // Raised 81 → 82 with the tier tool answering the narrowed leg itself, on exit 3 beside `governed: false`.
  // Raised 82 → 97 with the test side: a draft refused, each suite short of `success` refused by name, the newest run
  // of a name deciding, an unread page exit 3, the records still judged first, and the pass.
  // Raised 97 → 131: the floor had lagged under 130 cases; the record by an untrusted author added, now exact.
  [HANDOFF_BATTERY]: 131,
  [LAND_APPROVAL_BATTERY]: 24,
  [OPEN_ASK_BATTERY]: 14,
  [PREFLIGHT_BATTERY]: 11,
  // Raised 30 → 35 with the seat-post check: a record off any seat post, on another seat's post, an unread post, a
  // later non-record that supersedes nothing, and the page cap's remedy.
  [ZONE_SCOPE_BATTERY]: 35,
  // Added with the blocker grade raise and the zone scope's blocker route (label-write.blocker-grade.mjs).
  [BLOCKER_GRADE_BATTERY]: 29,
});
// 21: each side of the merge raised 19 → 20 for its own battery (the zone scope on main, the preflight here).
const SELF_TEST_BATTERY_FLOOR = 22;
const UNATTRIBUTED_BATTERY = '(unattributed)';

const batteryCases = new Map();
let openBattery = null;
const battery = (name) => {
  openBattery = name;
};
let selfTestReachedVerdict = false;

export async function selfTest() {
  const cases = [];
  const t = (name, actual, expected = true, detail) => {
    const key = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(key, (batteryCases.get(key) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `${detail ? `${detail} — ` : ''}got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };

  // ── the arithmetic ────────────────────────────────────────────────────────
  // ── the re-exec guard (#18939) ────────────────────────────────────────────
  // The plan reads the guard name THIS file sets, never a shared one. A sibling
  // instrument's inherited guard used to answer 'already re-armed' here, and the
  // un-re-armed run then bypassed the proxy and answered 401 Bad credentials —
  // a false story about the credential, printed nowhere at all.
  battery('the re-exec guard: the name this tool sets, and the patrol name that must not silence it');
  {
    const PATROL_GUARD = 'OS_HALF_STATES_PROXY_REARMED';
    const proxied = { HTTPS_PROXY: 'http://127.0.0.1:40309' };
    const rearm = (env) => proxyRearmPlan({ env, guard: PROXY_REARM_GUARD, flagSupported: true });
    const own = { ...proxied, [PROXY_REARM_GUARD]: '1' };
    const ownSource = readFileSync(SELF_PATH, 'utf8');
    t('this tool\'s guard is its own name, never the patrol\'s', PROXY_REARM_GUARD !== PATROL_GUARD);
    t('…and the patrol name pinned here IS the plan\'s default, so a rename reds this battery', proxyRearmPlan({ env: { ...proxied, [PATROL_GUARD]: '1' } }).guarded === PATROL_GUARD);
    t('a proxied run with no guard set re-execs', rearm(proxied).rearm === true);
    t('…this tool\'s OWN guard is what stops the loop', rearm(own).rearm === false);
    t('…while the patrol\'s inherited guard does NOT suppress it', rearm({ ...proxied, [PATROL_GUARD]: '1' }).rearm === true);
    t('a suppressed run SPEAKS — silence is the whole cost of this chain', rearm(own).hint === true);
    t('…naming the variable a reader has to unset', rearm(own).reason.includes(PROXY_REARM_GUARD));
    t('…and naming the 401 the silence would otherwise be read as', rearm(own).reason.includes('401 Bad credentials'));
    t('the Actions-runner leg is unchanged: no proxy, no re-exec, no extra line', rearm({ [PROXY_REARM_GUARD]: '1' }).rearm === false && rearm({ [PROXY_REARM_GUARD]: '1' }).hint === false);
    t('structural: the dispatch really hands the plan THIS file\'s guard', /\n\s+guard: PROXY_REARM_GUARD,\n/.test(ownSource));
    t('structural: the plan is imported, not restated here', /\bproxyRearmPlan\b/.test(ownSource) && !/function\s+proxyRearmPlan\b/.test(ownSource));
  }

  battery('the arithmetic: union, difference, and the two idempotent no-ops');
  const a1 = computeLabelTarget({ current: ['x', 'pm:queue'], add: ['pm:dispatched'], remove: ['pm:queue'] });
  t('target = (current ∪ add) − remove', a1.target, ['x', 'pm:dispatched']);
  t('…one POST carries every add', a1.addCalls, ['pm:dispatched']);
  t('…one directed DELETE per removal actually present', a1.removeCalls, ['pm:queue']);
  const a2 = computeLabelTarget({ current: ['domain:skills'], add: ['domain:skills'] });
  t('re-adding a label the card already carries issues NO call', a2.addCalls, []);
  t('…is reported as an idempotent no-op, not dropped silently', a2.noopAdds, ['domain:skills']);
  t('…and leaves the target equal to the current set', a2.target, ['domain:skills']);
  const a3 = computeLabelTarget({ current: ['a'], remove: ['gone'] });
  t('removing a label the card no longer carries issues NO call', a3.removeCalls, []);
  t('…and is reported as an idempotent no-op', a3.noopRemoves, ['gone']);
  t('a label named twice is one label', computeLabelTarget({ current: ['a', 'a'], add: ['b', 'b'] }).target, ['a', 'b']);
  const as1 = computeAssigneeTarget({ current: ['pm'], assign: ['dev'], unassign: ['pm'] });
  t('assignees take the same arithmetic', as1.target, ['dev']);
  t('--clear-assignees empties the target', computeAssigneeTarget({ current: ['a', 'b'], clearAll: true }).target, []);
  t('…and removes every one of them by name', computeAssigneeTarget({ current: ['a', 'b'], clearAll: true }).removeCalls, ['a', 'b']);

  // ── the ONE-OF refusal ────────────────────────────────────────────────────
  battery('the ONE-OF refusal, and the one declared exception');
  t('one state label is a position, not a contradiction', refuseTwoStates(['pm:dispatched', 'domain:skills']), null);
  const two = refuseTwoStates(['pm:queue', 'pm:dispatched']);
  t('two ONE-OF states are REFUSED', typeof two === 'string' && two.length > 0);
  t('…and the refusal names what each one claims, not just that two are present', two.includes(PM_STATE_CLAIM['pm:queue']) && two.includes(PM_STATE_CLAIM['pm:dispatched']));
  t('…needs-user-decision is one of the states, not a side label', typeof refuseTwoStates(['needs-user-decision', 'pm:blocked']) === 'string');
  t('⭐ a state spelled in another case IS that state — GitHub matches label names case-insensitively — so two are still REFUSED', [typeof refuseTwoStates(['pm:queue', 'PM:Dispatched']) === 'string', typeof refuseTwoStates(['Needs-User-Decision', 'pm:blocked']) === 'string'], [true, true]);
  t('…while one state in two spellings is ONE state, not a pair', refuseTwoStates(['pm:queue', 'PM:QUEUE']), null);
  t('the vocabulary is IMPORTED, never restated here', PM_EXCLUSIVE_STATE_LABELS.length, 6);
  t('a closed card carrying in-flight residue is NOTED, never blocked', typeof residueNote({ state: 'closed', target: ['pm:dispatched'] }), 'string');

  // ── the stateless write ──────────────────────────────────────────────────
  battery(STATELESS_BATTERY);
  {
    const sw = (o) => refuseStatelessWrite(o);
    // Every door that strips a state asks the ONE predicate (header): the plain write and --release alike, read off the source.
    t('runLabelWrite and runRelease both ask refuseStatelessWrite', [runLabelWrite, runRelease].map((fn) => String(fn).includes('refuseStatelessWrite(')), [true, true]);
    const strip = sw({ current: ['pm:dispatched', 'domain:skills'], target: ['domain:skills'] });
    t('⭐ taking the last pm state off an OPEN card is REFUSED', typeof strip === 'string' && strip.includes('`pm:dispatched`'));
    t('…quoting the rule and where it lives, so a reworded rule reds the pin below', strip.includes(STATELESS_RULE) && strip.includes(STATELESS_RULE_PATH));
    t('the same write adding the next state passes', sw({ current: ['pm:dispatched'], target: ['pm:queue'] }), null);
    t('…adding needs-user-decision passes', sw({ current: ['pm:dispatched'], target: [DECISION_INBOX_LABEL] }), null);
    t('…closing the card passes, and a card already closed is never judged', [sw({ closes: true, current: ['pm:dispatched'], target: [] }), sw({ state: 'closed', current: ['pm:queue'], target: [] })], [null, null]);
    t('the ONE-OF repair passes: two states, one taken off, one kept', sw({ current: ['pm:queue', 'pm:blocked'], target: ['pm:blocked'] }), null);
    t('a pull request carries no card state: a state off a PR is the kind rule\'s cleanup, never judged', sw({ kind: KIND_PULL, current: ['pm:queue'], target: [] }), null);
    t('a state spelled in another case IS that state', typeof sw({ current: ['PM:Dispatched'], target: [] }), 'string');
    t('needs-user-decision alone coming off is not a `pm:*` strip', sw({ current: [DECISION_INBOX_LABEL], target: [] }), null);
    t('the vocabulary is IMPORTED and the parked states are three of it', PARKED_STATE_LABELS.every((l) => PM_EXCLUSIVE_STATE_LABELS.includes(l)) && PARKED_STATE_LABELS.length, 3);
    const rel = computeLabelTarget({ current: [RELEASE_FROM, 'domain:skills'], add: [RELEASE_TO], remove: [RELEASE_FROM] });
    t('⭐ a --release stays legal: pm:dispatched → pm:queue with every assignee cleared', sw({ current: [RELEASE_FROM, 'domain:skills'], target: rel.target, currentAssignees: ['os-x'], assigneeTarget: [] }), null);
    const parked = sw({ current: ['pm:dispatched'], target: ['pm:blocked'], currentAssignees: ['os-x'], assigneeTarget: ['os-x'] });
    t('⭐ parking a card while its holder stays assigned is REFUSED', typeof parked === 'string' && parked.includes('`pm:blocked`') && parked.includes('`os-x`'));
    t('…and assigning a card that sits in pm:queue is REFUSED too, quoting the state table', String(sw({ current: ['pm:queue'], target: ['pm:queue'], currentAssignees: [], assigneeTarget: ['os-x'] })).includes(PARKED_RULE));
    t('a write that moves neither a state nor an assignee (a regrade) did not make the pair and passes', sw({ current: ['pm:on-hold', 'priority:p1'], target: ['pm:on-hold', 'priority:p3'], currentAssignees: ['os-x'], assigneeTarget: ['os-x'] }), null);
    const lone = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', 'pm:dispatched'], { labels: ['pm:dispatched', 'domain:skills'], assignees: ['os-x'] });
    t('⭐ end to end: a lone --remove pm:dispatched is exit 2 at step ② with ZERO writes', [lone.exit, lone.res.stoppedAt, lone.fake.calls.filter((c) => c.method !== 'GET').length, lone.fake.board.labels], [EXIT_USAGE, 2, 0, ['pm:dispatched', 'domain:skills']]);
    const handed = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', 'pm:dispatched', '--add', 'pm:queue', '--clear-assignees'], { labels: ['pm:dispatched'], assignees: ['os-x'] });
    t('…the same strip naming pm:queue and clearing the holder lands and reads back', [handed.exit, handed.fake.board.labels, handed.fake.board.assignees], [EXIT_OK, ['pm:queue'], []]);
    const kept = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', 'pm:dispatched', '--add', 'pm:queue'], { labels: ['pm:dispatched'], assignees: ['os-x'] });
    t('…while keeping the holder is exit 2, zero writes', [kept.exit, kept.fake.calls.filter((c) => c.method !== 'GET').length], [EXIT_USAGE, 0]);
    const viaRelay = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', 'pm:dispatched'], { labels: ['pm:dispatched'] }, { route: { requested: 'dispatch', transport: 'dispatch', reason: 'self-test: relay', error: null, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ' }, relay: 'success' });
    t('…on the relay transport too: refused before the dispatch, nothing sent', [viaRelay.exit, viaRelay.sent.length], [EXIT_USAGE, 0]);
    // The in-process third exit (header): a caller whose same act closes the card — close-cards' direct strip — says
    // `closes: true` on the options object; no command line can, because `parseOptions` has no spelling for it.
    const closingArgv = ['--repo', 'o/r', '--issue', '7', '--remove', 'pm:queue'];
    const closingFake = fakeBoard({ labels: ['pm:queue', 'domain:skills'] });
    const closingOut = [];
    const closing = await runLabelWrite({ ...parseOptions(closingArgv).options, closes: true }, { call: closingFake.call, log: (l) => closingOut.push(l), route: DIRECT_ROUTE });
    t('⭐ `closes: true` in-process: the last pm state comes off an OPEN card, lands and reads back', [closing.exit, closingFake.board.labels], [EXIT_OK, ['domain:skills']]);
    t('…and step ② says it passed on the caller\'s declaration, naming the rule', closingOut.some((l) => l.includes("caller's in-process `closes`") && l.includes(STATELESS_RULE_PATH)));
    const plainQueue = await driveOffline(closingArgv, { labels: ['pm:queue', 'domain:skills'] });
    t('⭐ the same strip from the command line (`--remove pm:queue`) is still exit 2 at step ②, zero writes', [plainQueue.exit, plainQueue.res.stoppedAt, plainQueue.fake.calls.filter((c) => c.method !== 'GET').length], [EXIT_USAGE, 2, 0]);
    t('…because no flag spells it: `--closes` is unrecognised, and a parsed command line carries no `closes` key', [parseOptions([...closingArgv, '--closes']).ok, 'closes' in parseOptions(closingArgv).options], [false, false]);
    // The tracking parent: the one OPEN card the skill writes with no pm state, and never dispatches.
    t('⭐ the last pm state off an OPEN `tracking` parent passes — the shape the skill writes it in', sw({ current: ['tracking', 'area:fleet', 'pm:blocked'], target: ['tracking', 'area:fleet'] }), null);
    t('…and a write turning a card INTO a tracking parent passes the same way', sw({ current: ['pm:queue', 'area:fleet'], target: ['tracking', 'area:fleet'] }), null);
    t('…`tracking` spelled in another case is that label', sw({ current: ['Tracking', 'pm:blocked'], target: ['Tracking'] }), null);
    t('CONTROL: the same strip with no `tracking` on the target is still REFUSED', typeof sw({ current: ['tracking', 'pm:blocked'], target: [] }), 'string');
    const trackingDispatch = sw({ current: ['tracking', 'area:fleet'], target: ['tracking', 'area:fleet', 'pm:dispatched'] });
    t('⭐ ADDING `pm:dispatched` to a `tracking` card is REFUSED, quoting the rule and where it lives', typeof trackingDispatch === 'string' && trackingDispatch.includes(TRACKING_PARENT_RULE) && trackingDispatch.includes(TRACKING_PARENT_RULE_PATH));
    t('…a `tracking` card already carrying `pm:dispatched` is not refused for a write that only takes it off', sw({ current: ['tracking', 'pm:dispatched'], target: ['tracking', 'pm:blocked'] }), null);
    t('CONTROL: adding `pm:dispatched` to a card without `tracking` is not this refusal', sw({ current: ['pm:queue'], target: ['pm:dispatched'] }), null);
    const parentStrip = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', 'pm:blocked'], { labels: ['tracking', 'area:fleet', 'pm:blocked'] });
    t('⭐ end to end: a lone --remove pm:blocked on a tracking parent lands and reads back', [parentStrip.exit, parentStrip.fake.board.labels], [EXIT_OK, ['tracking', 'area:fleet']]);
    // The topic epic (#40896): an open active `pm:epic` carries no state, so a paused one leaves `pm:on-hold` with none.
    t('the parent labels are IMPORTED from card-pick, both of them', [...PARENT_LABELS].sort(), ['pm:epic', TRACKING_LABEL]);
    t('⭐ `pm:epic` + `pm:on-hold` → `pm:epic` passes: a paused topic epic restarts with no state', sw({ current: ['pm:epic', 'pm:on-hold', 'area:fleet'], target: ['pm:epic', 'area:fleet'] }), null);
    t('…and a write ADDING `pm:epic` as it takes the last state off passes the same way', sw({ current: ['pm:on-hold', 'area:fleet'], target: ['pm:epic', 'area:fleet'] }), null);
    t('CONTROL: a plain card losing its last state (`pm:on-hold`, no parent label) is still REFUSED', typeof sw({ current: ['pm:on-hold', 'area:fleet'], target: ['area:fleet'] }), 'string');
    t('…and the assignee half still judges a parent: parking an epic while its holder stays assigned is REFUSED', typeof sw({ current: ['pm:epic', 'pm:dispatched'], target: ['pm:epic', 'pm:on-hold'], currentAssignees: ['os-x'], assigneeTarget: ['os-x'] }), 'string');
    const epicRestart = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'pm:epic', '--remove', 'pm:on-hold'], { labels: ['pm:epic', 'pm:on-hold', 'area:fleet'] });
    t('⭐ end to end: the measured restart (`--add pm:epic --remove pm:on-hold` on a held epic) lands and reads back', [epicRestart.exit, epicRestart.fake.board.labels], [EXIT_OK, ['pm:epic', 'area:fleet']]);
    const ruleText = readFileSync(new URL(STATELESS_RULE_PATH, REPO_ROOT), 'utf8');
    t('the quoted rules are substrings of the files they name', [ruleText.includes(STATELESS_RULE), readFileSync(new URL(KIND_RULE_PATH, REPO_ROOT), 'utf8').includes(PARKED_RULE), readFileSync(new URL(TRACKING_PARENT_RULE_PATH, REPO_ROOT), 'utf8').includes(TRACKING_PARENT_RULE)], [true, true, true]);
  }

  // ── the read-back verdict ────────────────────────────────────────────────
  battery('the read-back verdict: three buckets, three different meanings');
  const v1 = readBackVerdict({ target: ['a', 'b'], removeCalls: ['c'], readBack: ['a', 'b'] });
  t('a read-back equal to the target is clean', verdictIsClean(v1));
  const v2 = readBackVerdict({ target: ['a', 'b'], removeCalls: [], readBack: ['a'] });
  t('a target label absent from the read-back was STRIPPED UNDERNEATH', v2.missing, ['b']);
  t('…and that is a mismatch', verdictIsClean(v2), false);
  const v3 = readBackVerdict({ target: ['a'], removeCalls: ['c'], readBack: ['a', 'c'] });
  t('a label asked to be removed that is still there is a mismatch', v3.survivedRemoval, ['c']);
  const v4 = readBackVerdict({ target: ['a'], removeCalls: [], readBack: ['a', 'size/l'] });
  t("another seat's additive label is REPORTED", v4.concurrentAdds, ['size/l']);
  t('…and is ⛔ NOT a mismatch — preserving it is why POST/DELETE come first', verdictIsClean(v4));
  t('the three buckets are disjoint', [v3.missing, v3.survivedRemoval, v3.concurrentAdds], [[], ['c'], []]);

  // ── the classifier ───────────────────────────────────────────────────────
  battery('the classifier: a 404 that is success, and a 403 that must not fall back');
  t('200/201/204 are success', [classifyHttp({ status: 200 }), classifyHttp({ status: 201 }), classifyHttp({ status: 204 })], ['ok', 'ok', 'ok']);
  t('a 404 on a DIRECTED DELETE is the label already being gone', classifyHttp({ status: 404, op: 'label-delete' }), 'idempotent');
  t('…the same 404 on any other op is a refused path', classifyHttp({ status: 404, op: 'label-add' }), 'refusal');
  t('403 and 405 are platform refusals', [classifyHttp({ status: 403, op: 'label-add', rateRemaining: 4000 }), classifyHttp({ status: 405, op: 'label-add' })], ['refusal', 'refusal']);
  t('a 403 with the quota EXHAUSTED is rate-limit, ⛔ not a shut channel', classifyHttp({ status: 403, op: 'label-add', rateRemaining: 0 }), 'ratelimit');
  t('…and so is a 429', classifyHttp({ status: 429, op: 'label-add', rateRemaining: 0 }), 'ratelimit');
  t('401/407 are the credential or the route', [classifyHttp({ status: 401 }), classifyHttp({ status: 407 })], ['prerequisite', 'prerequisite']);
  t('a thrown fetch (status 0) is the route', classifyHttp({ status: 0 }), 'prerequisite');
  t('a 422 is an API error, neither a refusal nor a success', classifyHttp({ status: 422, op: 'label-add' }), 'error');
  const PROXY_403 = { message: 'Access to this GitHub API path is not permitted through this proxy.', documentation_url: 'https://docs.anthropic.com/en/docs/claude-code/github-actions' };
  t("⭐ a 403 whose body is the egress PROXY's (measured shape) is the ROUTE — prerequisite — ⛔ never a rate limit, whatever the header says", [classifyHttp({ status: 403, op: 'label-add', body: PROXY_403 }), classifyHttp({ status: 403, op: 'label-add', rateRemaining: null, body: PROXY_403 })], ['prerequisite', 'prerequisite']);
  t('⛔ a 403 with NO rate header is a refusal, not exhaustion: an absent header is not a zero', [classifyHttp({ status: 403, op: 'label-add' }), classifyHttp({ status: 403, op: 'label-add', rateRemaining: null }), classifyHttp({ status: 403, op: 'label-add', rateRemaining: '' })], ['refusal', 'refusal', 'refusal']);
  t('…while a 429 is a rate limit with or without the header, and a 403 with the header at 0 still is', [classifyHttp({ status: 429 }), classifyHttp({ status: 403, rateRemaining: '0' })], ['ratelimit', 'ratelimit']);

  // ── the four steps, end to end ───────────────────────────────────────────
  battery('the four steps, end to end against a fake board');
  const clean = await driveOffline(
    ['--repo', 'o/r', '--issue', '7', '--add', 'pm:dispatched', '--remove', 'pm:queue'],
    { labels: ['pm:queue', 'domain:skills'], assignees: ['pm'] },
  );
  t('a transition written as a REPLACE lands and reads back', clean.exit, EXIT_OK);
  t('…through the two non-destructive verbs only', clean.fake.calls.map((c) => c.op), ['card-read', 'label-add', 'label-delete', 'card-read']);
  t('…leaving the board at the target', clean.fake.board.labels, ['domain:skills', 'pm:dispatched']);
  t('…and the assignees untouched', clean.fake.board.assignees, ['pm']);

  const noop = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'domain:skills'], { labels: ['domain:skills'] });
  t('an idempotent no-op makes ZERO write calls', noop.fake.calls.map((c) => c.op), ['card-read', 'card-read']);
  t('…and is a success, not a skip', noop.exit, EXIT_OK);

  // The label is there at step ① and gone by step ③ — the race the directed
  // DELETE is supposed to survive. It cannot be produced any other way.
  const raced = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', 'skip-changeset'], {
    labels: ['skip-changeset'],
    before: (op, board) => {
      if (op === 'label-delete') board.labels = board.labels.filter((l) => l !== 'skip-changeset');
    },
  });
  t('a DELETE of a label the card no longer carries reads as SUCCESS', raced.exit, EXIT_OK);
  t('…named as idempotent in the transcript, ⛔ never as a refusal', raced.text.includes('Idempotent success'));

  const stripped = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'skip-changeset'], {
    labels: ['size/l'],
    before: (op, board, n) => {
      // A size labeler's whole-set write, one call after ours — PR #10698's shape.
      if (op === 'card-read' && n === 3) board.labels = ['size/l'];
    },
  });
  t('a label stripped underneath is re-added ONCE and the run still passes', stripped.exit, EXIT_OK);
  t('…and the strip is REPORTED, never silently repaired', stripped.text.includes('STRIPPED UNDERNEATH'));

  // ── the fallback ─────────────────────────────────────────────────────────
  battery('the fallback: one PATCH, and the assignee echo that makes it survivable');
  const fell = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'pm:dispatched'], {
    labels: ['domain:skills'],
    assignees: ['os-project-manager'],
    hooks: { 'label-add': [{ status: 403, json: { message: 'Resource not accessible' } }] },
  });
  t('a refused additive verb falls back to the whole-set PATCH and lands', fell.exit, EXIT_OK);
  t('…exactly ONCE', fell.fake.calls.filter((c) => c.op === 'card-patch').length, 1);
  const patchBody = fell.fake.bodies.find((b) => b.op === 'card-patch')?.body;
  t('…carrying the FULL target label set', patchBody?.labels, ['domain:skills', 'pm:dispatched']);
  t('…and ECHOING the current assignees, which a labels-only body would clear', patchBody?.assignees, ['os-project-manager']);
  t('…so the assignee survives the destructive verb', fell.fake.board.assignees, ['os-project-manager']);
  t('the echo is in the pure body builder, so it cannot be forgotten at a call site', patchFallbackBody({ labelTarget: ['a'], assigneeTarget: ['b'] }), { labels: ['a'], assignees: ['b'] });

  const exhausted = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'x'], {
    labels: [],
    hooks: { 'label-add': [{ status: 403, rateRemaining: 0, json: { message: 'API rate limit exceeded' } }] },
  });
  t('a RATE-LIMIT refusal ⛔ never reaches the fallback', [exhausted.exit, exhausted.fake.calls.some((c) => c.op === 'card-patch')], [EXIT_PREREQUISITE, false]);

  // ── the remaining exits ──────────────────────────────────────────────────
  battery('the remaining exits: refusal, mismatch, the ONE-OF block and the dry run');
  const refusedEverywhere = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'x'], {
    hooks: { 'label-add': [{ status: 403 }], 'card-patch': [{ status: 403 }] },
  });
  t('every channel refused is exit 5, with the hand-off named', [refusedEverywhere.exit, refusedEverywhere.text.includes('Never MCP `issue_write`')], [EXIT_PLATFORM_REFUSAL, true]);

  const mismatch = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'x'], {
    labels: [],
    // The label never survives: stripped before the first read-back AND before the second.
    before: (op, board) => {
      if (op === 'card-read') board.labels = board.labels.filter((l) => l !== 'x');
    },
  });
  t('a read-back that still disagrees after the one re-add is exit 4', mismatch.exit, EXIT_READ_BACK_MISMATCH);

  const twoStateRun = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'pm:dispatched'], { labels: ['pm:queue'] });
  t('a write that would leave two ONE-OF states is refused BEFORE any write', [twoStateRun.exit, twoStateRun.fake.calls.map((c) => c.op)], [EXIT_USAGE, ['card-read']]);
  const allowed = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'pm:dispatched', '--allow-two-states'], { labels: ['pm:queue'] });
  t('…and --allow-two-states is the declared exception, which still says what it let through', [allowed.exit, allowed.text.includes('--allow-two-states')], [EXIT_OK, true]);

  const dry = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'x', '--dry-run'], { labels: [] });
  t('a dry run writes nothing and says the board was never read back', [dry.exit, dry.fake.calls.map((c) => c.op), dry.text.includes('never the board')], [EXIT_OK, ['card-read'], true]);

  // ── the kind rule ────────────────────────────────────────────────────────
  battery(KIND_BATTERY);
  {
    const writes = (run) => run.fake.calls.filter((c) => c.method !== 'GET').map((c) => c.op);
    const said = (run) => String(run.res?.refusal ?? '');
    const skill = readFileSync(new URL(KIND_RULE_PATH, REPO_ROOT), 'utf8');
    t('structural: every phrase the refusal quotes is in SKILL.md verbatim, so a reworded rule reds here', [KIND_RULE_STATES_ON_ISSUES, KIND_RULE_DECISION_NEVER_ON_PR, KIND_RULE_AWAITING_MERGE_PR_ONLY].map((q) => skill.includes(q)), [true, true, true]);
    t('the labels are the IMPORTED vocabulary: six states, and the PR label is not one of them', [PM_EXCLUSIVE_STATE_LABELS.length, PM_EXCLUSIVE_STATE_LABELS.includes(GOVERNED_PR_AWAITING_MERGE_LABEL), PM_EXCLUSIVE_STATE_LABELS.includes(DECISION_INBOX_LABEL)], [6, false, true]);

    const onPull = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'pm:blocked'], { kind: 'pull', labels: ['size/s'] });
    t('⛔ a state label --add on a PULL REQUEST is refused at step ② with ZERO writes, exit 2', [onPull.exit, onPull.res.stoppedAt, writes(onPull)], [EXIT_USAGE, 2, []]);
    t('…in one sentence naming the label, the kind and the rule', [said(onPull).includes('`pm:blocked` is a pm card STATE'), said(onPull).includes('o/r#7 is a pull request'), said(onPull).includes(KIND_RULE_AWAITING_MERGE_PR_ONLY), said(onPull).includes(KIND_RULE_PATH)], [true, true, true, true]);
    t('…and every one of the six states is refused there, not a hand-kept subset', (await Promise.all(PM_EXCLUSIVE_STATE_LABELS.map((l) => driveOffline(['--repo', 'o/r', '--issue', '7', '--add', l], { kind: 'pull' })))).map((r) => r.exit), PM_EXCLUSIVE_STATE_LABELS.map(() => EXIT_USAGE));
    const nud = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', DECISION_INBOX_LABEL], { kind: 'pull' });
    t('`needs-user-decision` on a PR quotes its own line too (cloud PR #3680\'s shape)', [nud.exit, said(nud).includes(KIND_RULE_DECISION_NEVER_ON_PR), writes(nud)], [EXIT_USAGE, true, []]);

    const onIssue = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', GOVERNED_PR_AWAITING_MERGE_LABEL], { labels: ['pm:dispatched'] });
    t('⛔ `pm:awaiting-merge` --add on an ISSUE is refused at step ② with ZERO writes, exit 2', [onIssue.exit, onIssue.res.stoppedAt, writes(onIssue)], [EXIT_USAGE, 2, []]);
    t('…naming the label, the kind and the rule', [said(onIssue).includes('`pm:awaiting-merge` is the pull-request inbox label'), said(onIssue).includes('o/r#7 is an issue'), said(onIssue).includes(KIND_RULE_AWAITING_MERGE_PR_ONLY)], [true, true, true]);

    const cleanup = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', DECISION_INBOX_LABEL, '--add', GOVERNED_PR_AWAITING_MERGE_LABEL], { kind: 'pull', labels: [DECISION_INBOX_LABEL] });
    t('the cleanup passes: a wrong state REMOVED from a PR and `pm:awaiting-merge` ADDED to it lands and reads back', [cleanup.exit, cleanup.fake.board.labels], [EXIT_OK, [GOVERNED_PR_AWAITING_MERGE_LABEL]]);
    const removeOnly = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', 'pm:queue'], { kind: 'pull', labels: ['pm:queue'] });
    const removeIssue = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', GOVERNED_PR_AWAITING_MERGE_LABEL], { labels: [GOVERNED_PR_AWAITING_MERGE_LABEL] });
    t('a removal is NEVER refused: a state off a PR, `pm:awaiting-merge` off an issue', [removeOnly.exit, removeOnly.fake.board.labels, removeIssue.exit, removeIssue.fake.board.labels], [EXIT_OK, [], EXIT_OK, []]);
    const awaitingPull = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', GOVERNED_PR_AWAITING_MERGE_LABEL], { kind: 'pull' });
    t('`pm:awaiting-merge` --add on a PULL REQUEST passes', [awaitingPull.exit, awaitingPull.fake.board.labels], [EXIT_OK, [GOVERNED_PR_AWAITING_MERGE_LABEL]]);
    const stateIssue = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', DECISION_INBOX_LABEL, '--remove', 'pm:queue'], { labels: ['pm:queue'] });
    t('a state --add on an ISSUE passes, `needs-user-decision` included', [stateIssue.exit, stateIssue.fake.board.labels], [EXIT_OK, [DECISION_INBOX_LABEL]]);
    const sideLabel = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'skip-changeset'], { kind: 'pull', labels: ['pm:blocked'] });
    t('a PR already carrying a state is not refused for an unrelated add — the rule asks what THIS write adds', sideLabel.exit, EXIT_OK);

    const blind = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'pm:queue'], { kind: 'unreadable' });
    t('⛔ a card read whose kind cannot be read is REFUSED for a kind-ruled add, zero writes, and says so', [blind.exit, writes(blind), said(blind).includes('kind could not be read'), said(blind).includes('refused rather than guessed')], [EXIT_USAGE, [], true, true]);
    const blindSide = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'skip-changeset'], { kind: 'unreadable' });
    t('…while an add the rule does not govern still lands on that card', blindSide.exit, EXIT_OK);
    t('the kind needs BOTH members to agree: a PR url with no `pull_request` member, or a null one, is no kind', [readTargetKind({ html_url: 'https://github.com/o/r/pull/7' }).kind, readTargetKind({ html_url: 'https://github.com/o/r/issues/7', pull_request: null }).kind, readTargetKind(null).kind, readTargetKind({ html_url: 'https://github.com/o/r/pull/7', pull_request: { url: 'u' } }).kind, readTargetKind({ html_url: 'https://github.com/o/r/issues/7' }).kind], [null, null, null, KIND_PULL, KIND_ISSUE]);

    const noBypass = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'pm:dispatched', '--allow-two-states'], { kind: 'pull' });
    const dryPull = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'pm:dispatched', '--dry-run'], { kind: 'pull' });
    t('no flag lets it through: --allow-two-states and --dry-run are both refused the same way', [noBypass.exit, dryPull.exit, dryPull.res.dryRun ?? false], [EXIT_USAGE, EXIT_USAGE, false]);
    const relayPull = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'pm:on-hold'], { kind: 'pull' }, { route: { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ' }, relay: 'success' });
    t('…and under the relay nothing is dispatched: the refusal comes before the transport', [relayPull.exit, relayPull.sent.length, writes(relayPull), said(relayPull).includes('is a pull request')], [EXIT_USAGE, 0, [], true]);
    const releasePull = await driveRelease(RELEASE_ARGV, silentCard(13, { kind: 'pull' }));
    t('⛔ a --release on a PULL REQUEST (its stroke adds `pm:queue`) is refused before the comment, zero sends, zero writes', [releasePull.exit, releasePull.sent.length, releasePull.direct, releasePull.text.includes('is a pull request'), releasePull.text.includes('for issues only')], [EXIT_USAGE, 0, [], true, true]);
    const releasePullQueued = await driveRelease(RELEASE_ARGV, silentCard(13, { kind: 'pull', labels: ['pm:dispatched', 'pm:queue', 'domain:skills'] }));
    t('…and so is one on a PR that ALREADY carries `pm:queue` — the rule asks what the release adds, not what it would newly POST', [releasePullQueued.exit, releasePullQueued.sent.length, releasePullQueued.direct, releasePullQueued.text.includes('`pm:queue` is a pm card STATE and objectstack-ai/objectstack#7 is a pull request')], [EXIT_USAGE, 0, [], true]);
    const mixedPull = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'Needs-User-Decision'], { kind: 'pull' });
    t('⭐ a state in MIXED CASE on a PULL REQUEST is refused like the lower-case name: exit 2, zero writes, its spelling named as written', [mixedPull.exit, writes(mixedPull), said(mixedPull).includes('`needs-user-decision` is a pm card STATE'), said(mixedPull).includes('`Needs-User-Decision` is `needs-user-decision`')], [EXIT_USAGE, [], true, true]);
    const mixedIssue = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'PM:Awaiting-Merge'], { labels: ['pm:dispatched'] });
    t('⭐ `pm:awaiting-merge` in MIXED CASE on an ISSUE is refused the same way', [mixedIssue.exit, writes(mixedIssue), said(mixedIssue).includes('o/r#7 is an issue'), said(mixedIssue).includes('`PM:Awaiting-Merge` is `pm:awaiting-merge`')], [EXIT_USAGE, [], true, true]);
    const mixedRemove = await driveOffline(['--repo', 'o/r', '--issue', '7', '--remove', 'Needs-User-Decision'], { kind: 'pull', labels: [DECISION_INBOX_LABEL] });
    t('a MIXED-CASE removal is never refused', [mixedRemove.exit, mixedRemove.res.refusal ?? null], [EXIT_OK, null]);
    t('control: mixed case does not widen the rule — `PM:Awaiting-Merge` on a PR and `PM:Queue` on an issue pass', [refuseKindLabels({ kind: KIND_PULL, add: ['PM:Awaiting-Merge'] }), refuseKindLabels({ kind: KIND_ISSUE, add: ['PM:Queue'] })], [null, null]);
    t('the unreadable-kind sentence agrees in number with the labels it names', [refuseKindLabels({ kind: null, why: 'x', add: ['pm:queue'] }).includes('`pm:queue` is legal'), refuseKindLabels({ kind: null, why: 'x', add: ['pm:queue', GOVERNED_PR_AWAITING_MERGE_LABEL] }).includes('`pm:queue`, `pm:awaiting-merge` are legal')], [true, true]);
  }

  // ── retired lane aliases ─────────────────────────────────────────────────
  battery('the retired lane aliases: an --add of domain:engine / services / cli / rest is written as domain:server before the target, step ② says so, the read-back is clean on either transport; --remove and a live domain:* label pass untouched');
  {
    t('each retired spelling parses to domain:server, one rewrite row each', ['domain:engine', 'domain:services', 'domain:cli', 'domain:rest'].map((l) => [parseOptions(['--issue', '7', '--add', l]).options.add.join(), parseOptions(['--issue', '7', '--add', l]).options.laneRewrites.length]), [['domain:server', 1], ['domain:server', 1], ['domain:server', 1], ['domain:server', 1]]);
    t('beside domain:server, or twice, it collapses to one', [parseOptions(['--issue', '7', '--add', 'domain:engine,domain:server']).options.add, parseOptions(['--issue', '7', '--add', 'domain:cli', '--add', 'domain:rest']).options.add], [['domain:server'], ['domain:server']]);
    t('control: a live domain:* label and a non-lane label pass untouched, no row', [parseOptions(['--issue', '7', '--add', 'domain:spec,pm:queue']).options.add, parseOptions(['--issue', '7', '--add', 'domain:spec,pm:queue']).options.laneRewrites], [['domain:spec', 'pm:queue'], []]);
    t('⛔ --remove keeps the retired name it must take off', parseOptions(['--issue', '7', '--add', 'domain:server', '--remove', 'domain:engine']).options.remove, ['domain:engine']);
    const direct = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'domain:engine,priority:p2'], { labels: ['pm:queue'] });
    t('direct: the POST carries domain:server, the read-back is clean, exit 0', [direct.exit, direct.fake.board.labels, direct.res.reAdded ?? []], [EXIT_OK, ['pm:queue', 'domain:server', 'priority:p2'], []], direct.text.slice(-400));
    t('…and step ② prints the rewrite', direct.out.some((l) => l.includes('② rewritten — label domain:engine → domain:server (retired alias)')), true);
    const relabel = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'domain:server', '--remove', 'domain:engine'], { labels: ['domain:engine', 'pm:queue'] });
    t("triage's relabel still works: domain:engine off, domain:server on, no rewrite line", [relabel.exit, relabel.fake.board.labels, relabel.text.includes('retired alias')], [EXIT_OK, ['pm:queue', 'domain:server'], false]);
    const viaRelay = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'domain:rest'], { labels: ['pm:queue'] }, {
      route: { requested: 'dispatch', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ' },
      relay: 'success',
    });
    t('relay: the ONE dispatch carries domain:server and reads back clean, exit 0', [viaRelay.exit, viaRelay.sent[0]?.actions?.[0]?.labels, viaRelay.fake.board.labels], [EXIT_OK, ['domain:server'], ['pm:queue', 'domain:server']], viaRelay.text.slice(-400));
  }

  // ── the CLI ──────────────────────────────────────────────────────────────
  battery('the CLI: what a typo must never be allowed to mean');
  t('a missing --issue is usage', parseOptions(['--add', 'x']).ok, false);
  t('a non-numeric --issue is usage, ⛔ never card 0', parseOptions(['--issue', 'eighteen', '--add', 'x']).ok, false);
  t('an unrecognised flag is usage, ⛔ never ignored', parseOptions(['--issue', '7', '--add', 'x', '--forse']).ok, false);
  t('a write with nothing to write is usage', parseOptions(['--issue', '7']).ok, false);
  t('one label in both --add and --remove is usage', parseOptions(['--issue', '7', '--add', 'x', '--remove', 'x']).ok, false);
  t('--clear-assignees with --assign is usage', parseOptions(['--issue', '7', '--clear-assignees', '--assign', 'me']).ok, false);
  t('--add is repeatable AND comma-separated', parseOptions(['--issue', '7', '--add', 'a,b', '--add=c']).options.add, ['a', 'b', 'c']);
  t('--repo defaults to this board, never to a sibling', parseOptions(['--issue', '7', '--add', 'x']).options.repo, resolveSweepRepo(process.env).repo);

  // ── the relay transport ──────────────────────────────────────────────────
  battery('the relay transport: ONE dispatch carrying the whole stroke, the same read-back, and an accepted dispatch with no run UNCONFIRMED under auto too — never a direct write');
  {
    const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const dispatchRoute = (requested = 'dispatch') => ({ requested, transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION });
    t('the stroke packs the SAME verbs in the SAME order as the direct plan', relayActions({ issue: 7, labels: computeLabelTarget({ current: ['pm:queue'], add: ['pm:dispatched'], remove: ['pm:queue'] }), assignees: computeAssigneeTarget({ current: [], assign: ['dev'] }) }), [
      { op: 'labels_add', issue: 7, labels: ['pm:dispatched'] },
      { op: 'labels_remove', issue: 7, labels: ['pm:queue'] },
      { op: 'assign', issue: 7, assignees: ['dev'] },
    ]);
    const init = { labels: ['pm:queue', 'domain:skills'], assignees: ['pm'] };
    const viaRelay = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'pm:dispatched', '--remove', 'pm:queue', '--assign', 'dev'], init, { route: dispatchRoute(), relay: 'success' });
    t('under dispatch the write lands through the relay and reads back at the target, exit 0', [viaRelay.exit, viaRelay.text.includes('via the relay run'), viaRelay.fake.board.labels, viaRelay.fake.board.assignees], [EXIT_OK, true, ['domain:skills', 'pm:dispatched'], ['pm', 'dev']]);
    t('…and the ONLY calls this process made were the two reads — no additive verb left directly', viaRelay.fake.calls.map((c) => c.op), ['card-read', 'card-read']);
    t('the payload carries the session, the target repo and the three actions of this ONE write', [viaRelay.sent.length, viaRelay.sent[0].session, viaRelay.sent[0].repo, viaRelay.sent[0].actions.map((a) => a.op)], [1, SESSION, 'objectstack-ai/objectstack', ['labels_add', 'labels_remove', 'assign']]);
    const noop = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'domain:skills'], { labels: ['domain:skills'] }, { route: dispatchRoute(), send: async () => { throw new Error('a no-op must not dispatch'); } });
    t('an idempotent no-op dispatches NOTHING under the relay either', [noop.exit, noop.fake.calls.map((c) => c.op)], [EXIT_OK, ['card-read', 'card-read']]);
    const timedOut = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'x'], { labels: [] }, { route: dispatchRoute(), relay: 'timeout' });
    t('a run that did not complete within the ceiling is exit 6 UNCONFIRMED with the run url, no read-back, no retry', [timedOut.exit, timedOut.text.includes('UNCONFIRMED') && timedOut.text.includes('https://github.test/run/42'), timedOut.fake.calls.length], [EXIT_UNCONFIRMED, true, 1]);
    const noRunExplicit = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'x'], { labels: [] }, { route: dispatchRoute('dispatch'), relay: 'no-run' });
    t('under an EXPLICIT dispatch, no run is exit 6 — no fall-back', [noRunExplicit.exit, noRunExplicit.fake.calls.map((c) => c.op)], [EXIT_UNCONFIRMED, ['card-read']]);
    const noRunAuto = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'x'], { labels: [] }, { route: dispatchRoute('auto'), relay: 'no-run' });
    t('⛔ under AUTO, an accepted dispatch with no run is exit 6 UNCONFIRMED too — ONE dispatch, and ZERO direct calls after it: the pre-read alone, no POST, no DELETE, no read-back', [noRunAuto.exit, noRunAuto.sent.length, noRunAuto.fake.calls.map((c) => `${c.method} ${c.path}`)], [EXIT_UNCONFIRMED, 1, ['GET /repos/objectstack-ai/objectstack/issues/7']]);
    t('…the answer an EXPLICIT dispatch gives, in the shared UNCONFIRMED sentence (go READ, never re-run blind)', [noRunAuto.exit === noRunExplicit.exit, noRunAuto.res.relay ? noRunAuto.text.includes(unconfirmedText(noRunAuto.res.relay, 'label-write')) : false], [true, true]);
    const failedRun = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'x'], { labels: [] }, { route: dispatchRoute('auto'), relay: 'failure' });
    t('⛔ a run that FAILED is never fallen back from, even under auto: exit 5, no direct write', [failedRun.exit, failedRun.fake.calls.map((c) => c.op)], [EXIT_PLATFORM_REFUSAL, ['card-read']]);
    const refusedDispatch = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'x'], { labels: [] }, { route: dispatchRoute('auto'), relay: 'refused' });
    t('a refused dispatch (404) is exit 5 — the platform refused, nothing ran', refusedDispatch.exit, EXIT_PLATFORM_REFUSAL);
    const badRoute = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'x'], { labels: [] }, { route: { requested: 'dispatch', transport: 'dispatch', reason: '', error: 'OS_FLEET_SESSION is absent', session: null } });
    t('a route with an error (no session in dispatch mode) is exit 3 before any write', [badRoute.exit, badRoute.fake.calls.map((c) => c.op)], [EXIT_PREREQUISITE, ['card-read']]);
    t('the transport is printed on every run, direct included', clean.text.includes('③ transport direct'));
    const dryRelay = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'x', '--dry-run'], { labels: [] }, { route: dispatchRoute(), send: async () => { throw new Error('a dry run must not dispatch'); } });
    t('a dry run under dispatch names the transport and sends nothing', [dryRelay.exit, dryRelay.text.includes('③ transport dispatch')], [EXIT_OK, true]);
  }

  // ── the release ──────────────────────────────────────────────────────────
  battery("the release: a silent claim reclaimed in ONE relay stroke — Release: comment → pm:queue on → pm:dispatched off → unassign — on the knock's SERVER-clock age, RELAY-ONLY, never a direct write");
  {
    const dispatchRoute = (requested = 'auto') => ({ requested, transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ' });
    // The text half: the constant's NAME and VALUE are spelled in the protocol text this tool implements.
    const protocol = readFileSync(new URL(RECLAIM_TEXT_PATH, REPO_ROOT), 'utf8');
    t(`the protocol text (${RECLAIM_TEXT_PATH}) spells \`RECLAIM_AFTER_HOURS = ${RECLAIM_AFTER_HOURS}\` — the clock has ONE value in two places, pinned equal`, protocol.includes(`\`RECLAIM_AFTER_HOURS = ${RECLAIM_AFTER_HOURS}\``));
    t('…and names the knock by the same first-line key this tool recognises', protocol.includes(`\`${RECHECK_COMMENT_KEY}\``));
    t('the transition is spelled from the imported ONE-OF vocabulary, both ends', [PM_EXCLUSIVE_STATE_LABELS.includes(RELEASE_FROM), PM_EXCLUSIVE_STATE_LABELS.includes(RELEASE_TO)], [true, true]);

    // The pure core.
    t('the knock is recognised by its first line after heading marks', [isRecheckComment('## Owned-24h re-check: over 24 h'), isRecheckComment('Owned-24h re-check: x'), isRecheckComment('> ## Owned-24h re-check: x')], [true, true, false]);
    t('…and nothing else is: a claim, a release, a knock buried on line two', [isRecheckComment('Claim: x'), isRecheckComment('Release: x'), isRecheckComment('Triage\nOwned-24h re-check: x')], [false, false, false]);
    const age = recheckAge({ createdAt: KNOCK_AT, serverNow: new Date(hoursAfterKnock(5)).toISOString() });
    t('the age is server-now minus the knock, and the remainder is what the clock still owes', [age.eligible, formatHoursMinutes(age.remainingMs)], [false, '7h 0m']);
    t('…at the clock it is eligible with nothing remaining', (() => { const a = recheckAge({ createdAt: KNOCK_AT, serverNow: new Date(hoursAfterKnock(RECLAIM_AFTER_HOURS)).toISOString() }); return [a.eligible, a.remainingMs]; })(), [true, 0]);
    t('--resume-from parses BRANCH@SHA (sha lower-cased) and the declared `none`', [parseResumeFrom('claude/issue-7-x@ABCDEF1').line, parseResumeFrom('none').line, parseResumeFrom('nonsense').ok, parseResumeFrom('x@123').ok], ['Resume-from: claude/issue-7-x@abcdef1', 'Resume-from: none', false, false]);
    t('the stroke is comment FIRST, then the same additive verbs, every action naming the card', releaseActions({ issue: 7, body: 'Release: x', labels: computeLabelTarget({ current: ['pm:dispatched', 'tooling'], add: ['pm:queue'], remove: ['pm:dispatched'] }), assignees: computeAssigneeTarget({ current: ['os-tesla'], clearAll: true }) }), [
      { op: 'comment', issue: 7, body: 'Release: x' },
      { op: 'labels_add', issue: 7, labels: ['pm:queue'] },
      { op: 'labels_remove', issue: 7, labels: ['pm:dispatched'] },
      { op: 'unassign', issue: 7, assignees: ['os-tesla'] },
    ]);
    t('the release text is judged by the owning `Release:` reader on its FIRST line, and may not pre-write the resume line', [releaseTextRefusal(RELEASE_TEXT), typeof releaseTextRefusal('Released: x'), typeof releaseTextRefusal('note\nRelease: x'), typeof releaseTextRefusal('Release: x\nResume-from: a@b'), typeof releaseTextRefusal('')], [null, 'string', 'string', 'string', 'string']);
    // One leading signature line (#27113) stands ABOVE the first-line key, never in its place.
    const SIG = 'domain:skills#2 · os-justin · session_01ABCDEFGHJKMNPQRSTVWXYZ';
    t('a signed knock reads by the key on the line after its signature; a key on a later line, or under a near-miss signature, still does not', [isRecheckComment(`${SIG}\nOwned-24h re-check: x`), isRecheckComment(`${SIG}\n\n## Owned-24h re-check: x`), isRecheckComment(`${SIG}\nTriage\nOwned-24h re-check: x`), isRecheckComment('domain:skills#2 - os-justin - session_01ABCDEFGHJKMNPQRSTVWXYZ\nOwned-24h re-check: x')], [true, true, false, false]);
    t('…and a signed release text is judged by its `Release:` line: accepted signed as unsigned, refused when no `Release:` line follows the signature', [releaseTextRefusal(`${SIG}\n${RELEASE_TEXT_UNSIGNED}`) === releaseTextRefusal(RELEASE_TEXT_UNSIGNED), typeof releaseTextRefusal(`${SIG}\nnote\nRelease: x`)], [true, 'string']);

    // The fixture card the protocol names, younger than the clock.
    const young = await driveRelease(RELEASE_ARGV, silentCard(5));
    t('⭐ a knock YOUNGER than RECLAIM_AFTER_HOURS is REFUSED, saying how long remains', [young.exit, young.text.includes('too young'), young.text.includes('7h 0m remain')], [EXIT_USAGE, true, true]);
    t('…with ZERO writes: no dispatch, no direct call', [young.sent.length, young.direct], [0, []]);
    t('…and the age was read off the SERVER clock, not this process\'s (whose clock sits in 2030)', young.res.remainingMs, 7 * 3_600_000);
    const localSaysOld = await driveRelease(RELEASE_ARGV, silentCard(5), { now: () => new Date(hoursAfterKnock(100)) });
    t('⛔ a local clock that says the knock is old changes nothing — the server said young', [localSaysOld.exit, localSaysOld.sent.length], [EXIT_USAGE, 0]);

    // The fixture card the protocol names, older than the clock.
    const old = await driveRelease(RELEASE_ARGV, silentCard(13));
    t('⭐ a knock OLDER than RECLAIM_AFTER_HOURS is released and reads back `pm:queue` with no assignee', [old.exit, old.fake.board.labels, old.fake.board.assignees], [EXIT_OK, ['domain:skills', 'priority:p1', 'tooling', 'pm:queue'], []]);
    t('…in ONE dispatch carrying comment → labels_add → labels_remove → unassign, every action on the card', [old.sent.length, old.sent[0].actions.map((a) => a.op), old.sent[0].actions.every((a) => a.issue === 7)], [1, ['comment', 'labels_add', 'labels_remove', 'unassign'], true]);
    t('…and this process made ZERO direct writes — reads only', old.direct, []);
    const landed = old.fake.board.comments.at(-1);
    t('…the Release: comment landed under its signature line, with the resume line and the measured clock appended', [landed.body.startsWith('triage#1 · os-justin · session_01TRIAGE000000000000000000\nRelease: session'), landed.body.includes(`\nResume-from: ${RELEASE_BRANCH}@abcdef1234\n`), landed.body.includes('unanswered for 13h 0m'), landed.body.includes(`RECLAIM_AFTER_HOURS = ${RECLAIM_AFTER_HOURS}`)], [true, true, true, true]);
    t('…{{NOW}} in the operator text was stamped, and the read-back found the comment by its stored bytes', [landed.body.includes('{{NOW}}'), old.res.comment, old.text.includes('④ MATCHES — released')], [false, landed.id, true]);
    // The comment is judged on post-stamped's path (`judgeBody`, comment mode), as `--comment-file`'s is.
    const unsignedRelease = await driveRelease(RELEASE_ARGV, silentCard(13), { files: { [RELEASE_FILE]: RELEASE_TEXT_UNSIGNED } });
    t('⭐ an UNSIGNED release text is refused by post-stamped\'s own judge BEFORE the stroke: exit 2, no dispatch, zero writes, the sender named', [unsignedRelease.exit, unsignedRelease.res.stoppedAt, unsignedRelease.sent.length, unsignedRelease.direct, unsignedRelease.text.includes('label-write: REFUSED'), unsignedRelease.text.includes('opens with no signature line'), unsignedRelease.text.includes('NOTHING WAS WRITTEN')], [EXIT_USAGE, 2, 0, [], true, true, true]);
    {
      const own = readFileSync(SELF_PATH, 'utf8');
      const composeSource = own.slice(own.indexOf('export function composeReleaseBody('), own.indexOf('export function releaseActions('));
      const releaseSource = own.slice(own.indexOf('export async function runRelease('), own.indexOf('function reportPrerequisite('));
      t('structural: --release judges its composed body with post-stamped\'s judgeBody before it packs the stroke, and label-write defines no reader of its own', [
        /return judgeBody\(raw, \{ mode: 'comment', tierEvidence \}, nowMs, 'label-write'\)/u.test(composeSource),
        releaseSource.indexOf('composeReleaseBody(') > 0 && releaseSource.indexOf('composeReleaseBody(') < releaseSource.indexOf('packRequest('),
        /\brenderBody\(/u.test(own),
        /function\s+(renderBody|signatureRefusal|claimKeyedLineRefusals|recordKeyedLineRefusals|decisionFacetRefusals|vacantLedgerRefusals)\b/u.test(own),
      ], [true, true, false, false]);
    }
    const none = await driveRelease([...RELEASE_ARGV.slice(0, -1), 'none'], silentCard(13));
    t('`--resume-from none` releases without a branch or pull read, writing `Resume-from: none`', [none.exit, none.fake.calls.some((c) => c.op === 'branch-read' || c.op === 'pulls-list'), none.fake.board.comments.at(-1).body.includes('\nResume-from: none\n')], [EXIT_OK, false, true]);

    // RELAY-ONLY — the pin the card names: a release never falls back to a direct write.
    const direct = await driveRelease(RELEASE_ARGV, silentCard(13), { route: DIRECT_ROUTE, send: async () => { throw new Error('direct must not dispatch'); } });
    t('⛔ a route that resolves to DIRECT is a PREREQUISITE refusal with ZERO writes — a release is RELAY-ONLY', [direct.exit, direct.res.refusal, direct.sent.length, direct.direct, direct.text.includes('RELAY-ONLY')], [EXIT_PREREQUISITE, 'relay-only', 0, [], true]);
    const noRun = await driveRelease(RELEASE_ARGV, silentCard(13), { relay: 'no-run' });
    t('⛔ an accepted dispatch with no run is exit 6 UNCONFIRMED under auto — ONE dispatch, ZERO direct writes, no read-back', [noRun.exit, noRun.sent.length, noRun.direct, noRun.fake.calls.filter((c) => c.op === 'card-read').length, noRun.text.includes(unconfirmedText(noRun.res.relay, 'label-write --release'))], [EXIT_UNCONFIRMED, 1, [], 1, true]);
    const timedOut = await driveRelease(RELEASE_ARGV, silentCard(13), { relay: 'timeout' });
    t('…and a run that never completes is the same answer', [timedOut.exit, timedOut.direct], [EXIT_UNCONFIRMED, []]);
    const failed = await driveRelease(RELEASE_ARGV, silentCard(13), { relay: 'failure' });
    t('⛔ a run that FAILED is exit 5, never fallen back from', [failed.exit, failed.direct], [EXIT_PLATFORM_REFUSAL, []]);
    const lied = await driveRelease(RELEASE_ARGV, silentCard(13), { relay: 'lie' });
    t('a run that says success and applied nothing is caught by the read-back: exit 4, not repaired', [lied.exit, lied.fake.board.labels.includes('pm:dispatched'), lied.direct], [EXIT_READ_BACK_MISMATCH, true, []]);

    // Every refusal before the write — zero writes on each.
    const refusals = [
      ['a knock on ANOTHER card', silentCard(13, { comments: [...silentCard(13).comments.slice(0, 1), { ...silentCard(13).comments[1], issue: 8 }] }), RELEASE_ARGV, 'not to objectstack-ai/objectstack#7'],
      ['a comment that is not the knock', silentCard(13, { comments: [silentCard(13).comments[0], { ...silentCard(13).comments[1], body: 'Triage grade: p1.' }] }), RELEASE_ARGV, 'no release without the knock'],
      ['a knock that is NOT the newest comment — someone spoke after it', silentCard(13, { comments: [...silentCard(13).comments, { id: 300, body: 'the PR is coming tomorrow', created_at: new Date(hoursAfterKnock(2)).toISOString(), updated_at: new Date(hoursAfterKnock(2)).toISOString() }] }), RELEASE_ARGV, 'not silent'],
      ['a card without `pm:dispatched`', silentCard(13, { labels: ['pm:queue', 'tooling'] }), RELEASE_ARGV, 'no claim state to release'],
      ['a card with no assignee', silentCard(13, { assignees: [] }), RELEASE_ARGV, 'nobody holds it'],
      ['a closed card', silentCard(13, { state: 'closed' }), RELEASE_ARGV, 'moves an OPEN card'],
      ['a branch tip that is not the sha named', silentCard(13, { branches: { [RELEASE_BRANCH]: '0000000000000000000000000000000000000000' } }), RELEASE_ARGV, 'not at `abcdef1234`'],
      ['a branch the board does not have', silentCard(13, { branches: {} }), RELEASE_ARGV, 'is not on objectstack-ai/objectstack'],
      ['a branch with an OPEN pull — the seat produced', silentCard(13, { pulls: [{ number: 77, state: 'open', head: { ref: RELEASE_BRANCH } }] }), RELEASE_ARGV, 'the seat produced'],
      ['a knock id the board does not have', silentCard(13), [...RELEASE_ARGV.slice(0, 6), '999', ...RELEASE_ARGV.slice(7)], 'must name the owned-24h re-check'],
    ];
    for (const [name, board, argv, phrase] of refusals) {
      const run = await driveRelease(argv, board);
      t(`REFUSED before any write: ${name}`, [run.exit, run.sent.length, run.direct, run.text.includes(phrase)], [EXIT_USAGE, 0, [], true], phrase);
    }
    const badText = await driveRelease(RELEASE_ARGV, silentCard(13), { files: { [RELEASE_FILE]: 'Released the claim.\nResume-from: x@y' } });
    t('REFUSED before any write: a comment file whose first line is not `Release:`', [badText.exit, badText.sent.length, badText.text.includes('FIRST line must be the `Release:` line')], [EXIT_USAGE, 0, true]);
    const preResume = await driveRelease(RELEASE_ARGV, silentCard(13), { files: { [RELEASE_FILE]: 'Release: x\nResume-from: a@b' } });
    t('REFUSED before any write: a comment file that pre-writes the resume line this tool owns', [preResume.exit, preResume.sent.length, preResume.text.includes('already carries a `Resume-from:` line')], [EXIT_USAGE, 0, true]);
    const noFile = await driveRelease([...RELEASE_ARGV.slice(0, 8), '/tmp/self-test/missing.md', ...RELEASE_ARGV.slice(9)], silentCard(13));
    t('REFUSED before any write: a comment file that cannot be read', [noFile.exit, noFile.sent.length], [EXIT_USAGE, 0]);
    const noClock = await driveRelease(RELEASE_ARGV, silentCard(13, { serverNow: null }));
    t('⛔ an answer with no `Date` header is PREREQUISITE NOT MET — the age is never taken from this process\'s clock', [noClock.exit, noClock.res.refusal, noClock.sent.length], [EXIT_PREREQUISITE, 'no-server-clock', 0]);
    const dry = await driveRelease([...RELEASE_ARGV, '--dry-run'], silentCard(13), { send: async () => { throw new Error('a dry run must not dispatch'); } });
    t('a dry run reads everything, packs the stroke, sends nothing and says the board was never read back', [dry.exit, dry.res.dryRun, dry.text.includes('never the board'), dry.fake.board.labels.includes('pm:dispatched')], [EXIT_OK, true, true, true]);
    t('the CLI refuses --release beside a label or assignee flag, and the release flags without --release', [parseOptions([...RELEASE_ARGV, '--add', 'x']).ok, parseOptions(['--issue', '7', '--recheck-comment', '200']).ok, parseOptions(RELEASE_ARGV).ok], [false, false, true]);
    t('…and refuses --release without the knock, the file or the resume line', [parseOptions(RELEASE_ARGV.filter((a, i) => !(i >= 5 && i <= 6))).ok, parseOptions(RELEASE_ARGV.filter((a, i) => !(i >= 7 && i <= 8))).ok, parseOptions(RELEASE_ARGV.slice(0, -2)).ok], [false, false, false]);
  }

  // ── the fold ─────────────────────────────────────────────────────────────
  battery(FOLD_BATTERY);
  {
    const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const route = (requested = 'auto') => ({ requested, transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION });
    const SIG = `domain:skills#2 · os-justin · ${SESSION}`;
    const CLAIM_FILE = '/tmp/self-test/claim.md';
    const VERDICT_FILE = '/tmp/self-test/verdict.md';
    const CLAIM = `${SIG}\nClaim: PM loop round 1 · {{NOW}}\nSession: \`${SESSION}\`\nBranch: \`claude/issue-7-fold\`\nSeat: \`domain:skills#2\`\nFile surface: \`scripts/pm/label-write.mjs\` (stop on breach; explain in the report)\nClause-②: no\nContainer & model: \`S\`, \`mode:subagent\`, \`model: opus\`, \`effort: medium\`\n`;
    const VERDICT = `${SIG}\nVerdict: ACCEPT at {{NOW}} — the landing rides this stroke.\n`;
    const files = { [CLAIM_FILE]: CLAIM, [VERDICT_FILE]: VERDICT };
    const NOW = () => new Date(Date.UTC(2026, 10, 8, 15, 0, 0));
    const at = Date.UTC(2026, 10, 8, 15, 0, 0);
    const claimArgv = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'pm:dispatched', '--remove', 'pm:queue', '--assign', 'dev', '--comment-file', CLAIM_FILE];
    const verdictArgv = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--comment-file', VERDICT_FILE, '--land'];
    const queued = { labels: ['pm:queue', 'domain:skills'], assignees: [], serverNow: at };
    const pull = { kind: 'pull', labels: ['domain:skills'], serverNow: at };
    const fold = (argv, board, relay = 'success', extra = {}) => driveOffline(argv, board, { route: route(), relay, files, now: NOW, ...extra });
    const writesOf = (run) => run.fake.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);

    t('the stroke is --release\'s shape — comment first, then the additive verbs — and --land appends ready then arm', [
      foldActions({ issue: 7, body: 'b', labels: computeLabelTarget({ current: ['pm:queue'], add: ['pm:dispatched'], remove: ['pm:queue'] }), assignees: computeAssigneeTarget({ current: [], assign: ['dev'] }) }).map((a) => a.op),
      foldActions({ issue: 7, body: 'b', labels: computeLabelTarget({}), assignees: computeAssigneeTarget({}), land: true }),
    ], [['comment', 'labels_add', 'labels_remove', 'assign'], [{ op: 'comment', issue: 7, body: 'b' }, { op: 'pr_ready', pull: 7 }, { op: 'automerge_enable', pull: 7 }]]);

    const claim = await fold(claimArgv, queued);
    t('⭐ a CLAIM folds into ONE dispatch: comment → labels_add → labels_remove → assign, and lands, exit 0', [claim.exit, claim.sent.length, claim.sent[0]?.actions.map((a) => a.op), claim.fake.board.labels, claim.fake.board.assignees], [EXIT_OK, 1, ['comment', 'labels_add', 'labels_remove', 'assign'], ['domain:skills', 'pm:dispatched'], ['dev']], claim.text.slice(-600));
    const stored = claim.fake.board.comments.at(-1)?.body ?? '';
    t('…the comment went out stamped by THIS act ({{NOW}} substituted) under its signature line', [stored.startsWith(`${SIG}\nClaim: PM loop round 1 · 2026-11-08T15:00Z`), stored.includes('{{NOW}}')], [true, false]);
    t('⭐ …and every part is read back on its OWN line: labels, assignees, comment — the comment with its stamp drift and byte class', ['④ labels ✓', '④ assignees ✓', '④ comment ✓', 'stamp: `2026-11-08T15:00Z`', 'drift 0', 'read-back: clean', '④ MATCHES'].map((l) => claim.text.includes(l)), [true, true, true, true, true, true, true]);
    t('…from reads alone: ZERO direct writes, the card and the tail read once each after the run', [writesOf(claim), claim.fake.calls.map((c) => c.op)], [[], ['card-read', 'card-read', 'comments-list']]);

    const verdict = await fold(verdictArgv, pull);
    t('⭐ a VERDICT folds its landing: comment → pr_ready → automerge_enable in ONE dispatch, the pull ready and armed, exit 0', [verdict.exit, verdict.sent.length, verdict.sent[0]?.actions.map((a) => a.op), verdict.fake.board.draft, verdict.fake.board.autoMerge !== null], [EXIT_OK, 1, ['comment', 'pr_ready', 'automerge_enable'], false, true], verdict.text.slice(-600));
    t('…read back on its own lines: the comment, and `④ pull` from the pull\'s own read — draft judged, auto_merge printed and not judged', [verdict.text.includes('④ comment ✓'), verdict.text.includes('④ pull ✓ — draft false'), verdict.text.includes('not judged'), verdict.fake.calls.map((c) => c.op)], [true, true, true, ['card-read', 'card-read', 'comments-list', 'pull-read']]);

    // A part that fails read-back: exit 4, its own line ✗, nothing repaired.
    const noLabels = await fold(claimArgv, queued, 'lie-labels_add,labels_remove');
    t('⭐ REFUSED at read-back: a run that skipped the labels is exit 4 — `④ labels ✗` beside `④ comment ✓` — and NOT repaired', [noLabels.exit, noLabels.text.includes('④ labels ✗'), noLabels.text.includes('④ comment ✓'), noLabels.text.includes('MISMATCH'), writesOf(noLabels), noLabels.sent.length], [EXIT_READ_BACK_MISMATCH, true, true, true, [], 1]);
    const noAssign = await fold(claimArgv, queued, 'lie-assign');
    t('…a run that skipped the assignee: `④ assignees ✗`, exit 4', [noAssign.exit, noAssign.text.includes('④ assignees ✗'), noAssign.text.includes('④ labels ✓')], [EXIT_READ_BACK_MISMATCH, true, true]);
    const mangled = await fold(claimArgv, queued, 'mangle-comment');
    t('…a comment stored with a byte the sanitizer ate is not found by its bytes: `④ comment ✗`, exit 4', [mangled.exit, mangled.text.includes('④ comment ✗'), mangled.text.includes('NOT FOUND')], [EXIT_READ_BACK_MISMATCH, true, true]);
    const notReady = await fold(verdictArgv, pull, 'lie-pr_ready');
    t('…a pull still draft after a success run: `④ pull ✗`, exit 4, never a second pr_ready', [notReady.exit, notReady.text.includes('④ pull ✗'), notReady.sent.length], [EXIT_READ_BACK_MISMATCH, true, 1]);

    const held = await fold(verdictArgv, pull, 'success', { send: async () => ({ state: 'held', ok: false, status: null, verdict: 'held', run: null, dispatchedAt: null, detail: 'busy', hold: { held: [{ op: 'pr_ready', pull: 7, until: Date.UTC(2026, 11, 25, 13, 23) }], why: 'a job waited 4.1 minutes' } }) });
    t('⭐ a landing held back while runners are scarce: exit 12, the time to send it again, no read-back and nothing written, the comment included', [held.exit, held.text.includes('HELD BACK') && held.text.includes('2026-12-25T13:23Z') && held.text.includes('Nothing of this stroke was written'), writesOf(held), held.fake.calls.map((c) => c.op)], [EXIT_CI_HELD, true, [], ['card-read']]);

    // The comment is judged on post-stamped's path, before anything is packed.
    const unsigned = await fold(claimArgv, queued, 'success', { files: { [CLAIM_FILE]: CLAIM.slice(SIG.length + 1) } });
    t('⭐ an UNSIGNED comment is refused by post-stamped\'s own judge: exit 2, zero sends, zero writes, the sender named', [unsigned.exit, unsigned.sent.length, writesOf(unsigned), unsigned.text.includes('label-write: REFUSED'), unsigned.text.includes('opens with no signature line')], [EXIT_USAGE, 0, [], true, true]);
    const typed = await fold(claimArgv, queued, 'success', { files: { [CLAIM_FILE]: CLAIM.replace('{{NOW}}', '2026-11-08T14:00Z') } });
    t('⭐ a stamp TYPED on the act\'s own line is refused — the one-clock rule rides the fold: exit 2, zero sends', [typed.exit, typed.sent.length], [EXIT_USAGE, 0]);
    const badKey = await fold(claimArgv, queued, 'success', { files: { [CLAIM_FILE]: CLAIM.replace('Clause-②: no', 'Clause-②: YES') } });
    t('a claim whose keyed line its owner cannot read is refused the same way', [badKey.exit, badKey.sent.length, badKey.text.includes('Clause-②')], [EXIT_USAGE, 0, true]);
    const missing = await fold(claimArgv, queued, 'success', { files: {} });
    t('a comment file that cannot be read is exit 2 before any send', [missing.exit, missing.sent.length], [EXIT_USAGE, 0]);
    const landIssue = await fold(verdictArgv, { labels: [], serverNow: at });
    t('--land on an ISSUE is refused before the comment is even read: exit 2, zero sends', [landIssue.exit, landIssue.sent.length, landIssue.text.includes('PULL REQUEST')], [EXIT_USAGE, 0, true]);
    const statePull = await fold(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'pm:dispatched', '--comment-file', CLAIM_FILE], pull);
    t('the kind rule still runs first: a pm state onto a PULL is refused, zero sends', [statePull.exit, statePull.sent.length], [EXIT_USAGE, 0]);

    // RELAY-ONLY, and the UNCONFIRMED answer, as --release.
    const direct = await fold(claimArgv, queued, 'success', { route: DIRECT_ROUTE, send: async () => { throw new Error('direct must not dispatch'); } });
    t('⛔ a route that resolves to DIRECT is exit 3 with ZERO writes — a fold is RELAY-ONLY', [direct.exit, direct.res.refusal, writesOf(direct), direct.text.includes('RELAY-ONLY')], [EXIT_PREREQUISITE, 'relay-only', [], true]);
    const noRun = await fold(claimArgv, queued, 'no-run');
    t('⛔ an accepted dispatch with no run is exit 6 under auto — ONE dispatch, no read-back, no direct write', [noRun.exit, noRun.sent.length, noRun.fake.calls.map((c) => c.op), noRun.text.includes(unconfirmedText(noRun.res.relay, 'label-write --comment-file'))], [EXIT_UNCONFIRMED, 1, ['card-read'], true]);
    const failed = await fold(claimArgv, queued, 'failure');
    t('⛔ a run that FAILED is exit 5, never fallen back from', [failed.exit, writesOf(failed)], [EXIT_PLATFORM_REFUSAL, []]);
    const dry = await fold([...claimArgv, '--dry-run'], queued, 'success', { send: async () => { throw new Error('a dry run must not dispatch'); } });
    t('a dry run judges and packs the stroke, sends nothing, and says the board was never read back', [dry.exit, dry.res.dryRun, dry.res.payload?.actions.map((a) => a.op), dry.text.includes('never the board')], [EXIT_OK, true, ['comment', 'labels_add', 'labels_remove', 'assign'], true]);

    // A `## Contract review` record naming the tier folds only on --tier-evidence that verify-review-tier passes.
    const RECORD_FILE = '/tmp/self-test/record.md';
    const RECORD = `${SIG}\n## Contract review\n\nServed-tier: \`CONTRACT_REVIEW_TIER\`\nHead-sha: \`${'0123456789abcdef'.repeat(2)}01234567\`\nLocal-runs: none\n\n**VERDICT: PASS**\n`;
    const recordArgv = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--remove', 'needs:contract-review', '--comment-file', RECORD_FILE];
    const tierDir = mkdtempSync(join(tmpdir(), 'label-write-tier-'));
    try {
      const turn = (model) => JSON.stringify({ type: 'assistant', requestedModel: model, message: { role: 'assistant', model, content: [] } });
      const atTier = join(tierDir, 'at-tier.output');
      const offTier = join(tierDir, 'off-tier.output');
      writeFileSync(atTier, [turn(CONTRACT_REVIEW_TIER), turn(CONTRACT_REVIEW_TIER)].join('\n'));
      writeFileSync(offTier, [turn(CONTRACT_REVIEW_TIER), turn('other-model-for-the-self-test')].join('\n'));
      const recBoard = { kind: 'pull', labels: ['needs:contract-review', 'domain:skills'], serverNow: at };
      const recFiles = { files: { ...files, [RECORD_FILE]: RECORD } };
      const bare = await fold(recordArgv, recBoard, 'success', recFiles);
      t('⛔ an at-tier RECORD folded with no --tier-evidence is refused by post-stamped\'s judge, naming THIS tool: exit 2, zero sends', [bare.exit, bare.sent.length, bare.text.includes('label-write: REFUSED'), bare.text.includes('--tier-evidence')], [EXIT_USAGE, 0, true, true]);
      const off = await fold([...recordArgv, '--tier-evidence', offTier], recBoard, 'success', recFiles);
      t('⛔ …and with a transcript one turn of which was served off the tier: exit 2, zero sends, no path in the refusal', [off.exit, off.sent.length, off.text.includes(tierDir)], [EXIT_USAGE, 0, false]);
      const good = await fold([...recordArgv, '--tier-evidence', atTier], recBoard, 'success', recFiles);
      t('⭐ …while the same record with an at-tier transcript folds: the record and the label removal in ONE dispatch, exit 0', [good.exit, good.sent.length, good.sent[0]?.actions.map((a) => a.op)], [EXIT_OK, 1, ['comment', 'labels_remove']], good.text.slice(-600));
    } finally {
      rmSync(tierDir, { recursive: true, force: true });
    }
    t('the CLI: --tier-evidence rides a --comment-file stroke; alone, or naming no file, it is refused', [parseOptions([...recordArgv, '--tier-evidence', 'x.output']).ok, parseOptions(['--issue', '7', '--add', 'x', '--tier-evidence', 'x.output']).ok, parseOptions([...recordArgv, '--tier-evidence=']).ok], [true, false, false]);
    t('the CLI: a lone --comment-file is post-stamped\'s write; --land needs --comment-file; --land never rides a --release', [parseOptions(['--issue', '7', '--comment-file', 'c.md']).ok, parseOptions(['--issue', '7', '--land']).ok, parseOptions([...RELEASE_ARGV, '--land']).ok], [false, false, false]);
    t('…while a claim fold, a verdict fold and a release all parse', [parseOptions(claimArgv).ok, parseOptions(verdictArgv).ok, parseOptions(RELEASE_ARGV).ok], [true, true, true]);
    const own = readFileSync(SELF_PATH, 'utf8');
    const foldSource = own.slice(own.indexOf('async function foldStroke('), own.indexOf('export async function runRelease('));
    t('structural: the fold judges its comment with post-stamped\'s judgeBody and sends exactly ONE dispatch', [/judgeBody\(text, \{ mode: 'comment', tierEvidence: options\.tierEvidence \}/u.test(foldSource), (foldSource.match(/c\.send\(/gu) ?? []).length, /\bdoCall\('(label-add|label-delete|assignee-add|assignee-remove|card-patch)'/u.test(foldSource)], [true, 1, false]);
    const duties = readFileSync(new URL('.claude/skills/pm-dispatch/references/execution-duties.md', REPO_ROOT), 'utf8');
    const landing = readFileSync(new URL('.claude/skills/pm-dispatch/references/landing-operations.md', REPO_ROOT), 'utf8');
    t('↔ the procedure text sends a claim and a landing through the fold, so a seat reads ONE stroke where it used to read two', [duties.includes('--comment-file'), landing.includes('--land')], [true, true]);
  }

  // ── the zone claim's scope gate (header: `--comment-file`'s zone claim) ───
  battery(ZONE_SCOPE_BATTERY);
  {
    const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const route = { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION };
    const SIG = `repo:objectstack@os-justin · os-justin · ${SESSION}`;
    const OTHER_SIG = `repo:cloud@os-warren · os-warren · ${SESSION}`;
    const CLAIM_FILE = '/tmp/self-test/zone-claim.md';
    const BASE_CLAIM = `${SIG}\nClaim: PM loop round 1 · {{NOW}}\nSession: \`${SESSION}\`\nBranch: \`claude/issue-7-zone\`\nSeat: \`repo:objectstack@os-justin\`\nFile surface: \`scripts/pm/label-write.mjs\` (stop on breach; explain in the report)\nClause-②: no\nContainer & model: \`S\`, \`mode:subagent\`, \`model: opus\`, \`effort: medium\`\n`;
    const zoneLines = ({ zone = 'osa-z', record = 'objectstack-ai/cloud#issuecomment-7001', grade = 'priority:p2' } = {}) =>
      `Area: ${zone}\n${record === null ? '' : `Scope-record: ${record}\n`}${grade === null ? '' : `Grade: ${grade}\n`}`;
    const CLAIM = `${BASE_CLAIM}${zoneLines()}`;
    const WORDS = '「area:fleet p1 p2」 — seat thread, 2026-11-08T09:58Z';
    const rec = ({ id = 7001, issue = 5000, at = '2026-11-08T10:00:00Z', sig = SIG, zone = 'osa-z', words = WORDS, match = 'priority:p1 priority:p2 area:fleet' } = {}) => ({
      id, issue, created_at: at, updated_at: at,
      body: `${sig}\n${zone === null ? '' : `Zone scope: ${zone}\n`}${words === null ? '' : `Scope-words: ${words}\n`}${match === null ? '' : `Scope-match: ${match}\n`}`,
    });
    const at = Date.UTC(2026, 10, 8, 15, 0, 0);
    const NOW = () => new Date(at);
    const argv = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'pm:dispatched', '--remove', 'pm:queue', '--assign', 'dev', '--comment-file', CLAIM_FILE];
    const SEAT_POST = { title: '[PM seat] repo:objectstack@os-justin — 🟢 os-justin · area:fleet', labels: ['pm:seat'] };
    const board = (extra = {}) => ({ labels: ['pm:queue', 'priority:p2', 'area:fleet'], assignees: [], serverNow: at, scopeRepos: { 'objectstack-ai/cloud': [rec()] }, scopePosts: { 'objectstack-ai/cloud#5000': SEAT_POST, 'objectstack-ai/objectstack#5000': SEAT_POST }, ...extra });
    const zoneFold = (claim = CLAIM, b = board(), extra = {}) => driveOffline(argv, b, { route, relay: 'success', files: { [CLAIM_FILE]: claim }, now: NOW, ...extra });
    const writesOf = (run) => run.fake.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
    const refused = (run) => [run.exit, run.sent.length, writesOf(run).length, run.text.includes('NOTHING WAS WRITTEN')];
    const REFUSED = [EXIT_USAGE, 0, 0, true];
    const UNREAD = [EXIT_PREREQUISITE, 0, 0, true];

    // the pure readers
    t('a `Scope-match:` groups labels by prefix — alternatives within a prefix, every prefix must hold — and keeps parents and cards apart', parseScopeMatch('`priority:p1 priority:p2` area:fleet parent:Objectstack-AI/cloud#5533 card:objectstack-ai/objectstack#9'), { groups: [['priority:', ['priority:p1', 'priority:p2']], ['area:', ['area:fleet']]], parents: ['objectstack-ai/cloud#5533'], cards: ['objectstack-ai/objectstack#9'], errors: [] });
    t('…a malformed parent and an empty line are errors, never an empty scope that covers nothing silently', [parseScopeMatch('parent:5533').errors.length, parseScopeMatch('  ').errors.length], [1, 1]);
    t('a `Scope-record:` reads the same in its short form and as the comment URL; anything else is no reference', [parseRecordRef('`objectstack-ai/cloud#issuecomment-7001`')?.text, parseRecordRef('https://github.com/objectstack-ai/cloud/issues/5000#issuecomment-7001')?.text, parseRecordRef('7001'), parseRecordRef('cloud comment 7001')], ['objectstack-ai/cloud#issuecomment-7001', 'objectstack-ai/cloud#issuecomment-7001', null, null]);
    t('the parent is read from step ①\'s own `parent_issue_url`, no extra read', [parentRefOf({ parent_issue_url: 'https://api.github.com/repos/objectstack-ai/cloud/issues/5533' }), parentRefOf({ parent_issue_url: null })], ['objectstack-ai/cloud#5533', null]);
    t('a listed card is in scope whatever its labels; a cards-only record covers no other card', [scopeCovers(parseScopeMatch('card:o/r#7'), { labels: [], card: 'o/r#7' }).ok, scopeCovers(parseScopeMatch('card:o/r#8'), { labels: ['priority:p1'], card: 'o/r#7' }).ok], [true, false]);
    t('`Grade:` must be the card\'s live grade: equal → null; stale, absent, or `none` on a graded card → a miss; `none` on an ungraded card → null', [gradeLineMiss('priority:p2', ['priority:p2', 'x']), gradeLineMiss('priority:p1', ['priority:p2']) !== null, gradeLineMiss(null, ['priority:p2']) !== null, gradeLineMiss('none', ['priority:p2']) !== null, gradeLineMiss('none', ['x'])], [null, true, true, true, null]);
    t('a claim with no `Area:` line is no zone claim: the reader answers null', [claimZoneReading(BASE_CLAIM), claimZoneReading(CLAIM)?.zone], [null, 'osa-z']);
    t('the claim stroke is `--add pm:dispatched` beside a comment opening `Claim:` — a verdict or a bare label move is not', [isClaimStroke({ add: ['PM:Dispatched'] }, CLAIM), isClaimStroke({ add: ['pm:queue'] }, CLAIM), isClaimStroke({ add: ['pm:dispatched'] }, `${SIG}\nVerdict: ACCEPT\nArea: osa-z\n`)], [true, false, false]);
    t('↔ the gate\'s grade family IS this file\'s hand-set grade family', SCOPE_GRADE_PREFIX, GRADE_LABEL_PREFIX);

    // end to end: match
    const ok = await zoneFold();
    t('⭐ MATCH, cross-repo: the record is read by repository + comment id in objectstack-ai/cloud, its seat post read once (`pm:seat`, the claim\'s own seat) and its later comments read for a newer one, and the claim folds as before — exit 0, ONE dispatch', [ok.exit, ok.sent.length, ok.text.includes('② zone scope ✓'), ok.fake.calls.map((c) => c.path).filter((p) => p.startsWith('/repos/objectstack-ai/cloud/')).map((p) => p.split('?')[0])], [EXIT_OK, 1, true, ['/repos/objectstack-ai/cloud/issues/comments/7001', '/repos/objectstack-ai/cloud/issues/5000', '/repos/objectstack-ai/cloud/issues/5000/comments']], ok.text.slice(-800));
    const same = await zoneFold(`${BASE_CLAIM}${zoneLines({ record: 'objectstack-ai/objectstack#issuecomment-7001' })}`, board({ scopeRepos: { 'objectstack-ai/objectstack': [rec()] } }));
    t('…a record on a seat post in the card\'s own repository reads the same way', [same.exit, same.sent.length], [EXIT_OK, 1]);

    // the non-zone claim is untouched
    const plain = await zoneFold(BASE_CLAIM, board({ labels: ['pm:queue', 'priority:p3'] }));
    t('⭐ a NON-ZONE claim (no `Area:` line) is unchanged: exit 0, no scope read at all, the fold\'s own reads alone', [plain.exit, plain.sent.length, plain.fake.calls.map((c) => c.op), plain.text.includes('zone scope')], [EXIT_OK, 1, ['card-read', 'card-read', 'comments-list'], false]);

    // mismatch: refused with zero writes, naming record, labels and words
    const p3 = await zoneFold(`${BASE_CLAIM}${zoneLines({ grade: 'priority:p3' })}`, board({ labels: ['pm:queue', 'priority:p3', 'area:fleet'] }));
    t('⭐ MISMATCH: a card of a grade the record does not name is refused at step ② — exit 2, zero sends, zero writes', refused(p3), REFUSED, p3.text.slice(-800));
    t('⭐ …and the refusal names the record, the card\'s labels and the maintainer\'s words in the record, and sends the card to his pick list', ['objectstack-ai/cloud#issuecomment-7001', '`priority:p3`', WORDS, 'pick list', SCOPE_RULE_PATH].map((s) => p3.text.includes(s)), [true, true, true, true, true]);
    const area = await zoneFold(CLAIM, board({ labels: ['pm:queue', 'priority:p2', 'area:data'] }));
    t('…a card of the right grade in another area is refused the same way: every prefix of the record must hold', [...refused(area), area.text.includes('none of `area:fleet`')], [...REFUSED, true]);

    // missing record line
    const none = await zoneFold(`${BASE_CLAIM}${zoneLines({ record: null })}`);
    t('⭐ a zone claim with NO `Scope-record:` line is refused the same way, naming the card\'s labels, before any read of a record', [...refused(none), none.text.includes('cites no scope record'), none.text.includes('`priority:p2`'), none.fake.calls.some((c) => c.op === 'comment-read')], [...REFUSED, true, true, false]);
    const bad = await zoneFold(`${BASE_CLAIM}${zoneLines({ record: 'the cloud seat post' })}`);
    t('…and one whose `Scope-record:` names no comment is refused too', [...refused(bad), bad.text.includes('is not `OWNER/NAME#issuecomment-ID`')], [...REFUSED, true]);

    // unreadable record
    const gone = await zoneFold(`${BASE_CLAIM}${zoneLines({ record: 'objectstack-ai/cloud#issuecomment-7999' })}`);
    t('⭐ an UNREADABLE record (404 — a wrong id, or no channel to that repository) is exit 3, NOT MEASURED, zero writes', [...refused(gone), gone.res.refusal, gone.text.includes('COULD NOT BE READ')], [...UNREAD, 'zone-scope-unread', true]);
    const flaky = await zoneFold(CLAIM, board({ hooks: { 'comment-read': [{ status: 502 }] } }));
    t('…a platform error on the record read is the same exit 3, never a verdict', [flaky.exit, flaky.sent.length], [EXIT_PREREQUISITE, 0]);
    const tail = await zoneFold(CLAIM, board({ hooks: { 'comments-list': [{ status: 502 }] } }));
    t('…and so is a seat post that cannot be read past the record: whether a newer record supersedes it is NOT MEASURED', [tail.exit, tail.sent.length, tail.text.includes('NOT MEASURED whether a newer record supersedes it')], [EXIT_PREREQUISITE, 0, true]);

    // parent match
    const PARENT = 'https://api.github.com/repos/objectstack-ai/cloud/issues/5533';
    const topic = { 'objectstack-ai/cloud': [rec({ match: 'parent:objectstack-ai/cloud#5533' })] };
    const child = await zoneFold(CLAIM, board({ scopeRepos: topic, parentIssueUrl: PARENT }));
    t('⭐ PARENT match: a record naming a parent topic covers a card whose `parent_issue_url` is that topic — exit 0', [child.exit, child.sent.length, child.text.includes('parent objectstack-ai/cloud#5533')], [EXIT_OK, 1, true]);
    const orphan = await zoneFold(CLAIM, board({ scopeRepos: topic }));
    t('…and refuses a card with no parent, or another parent, saying which', [...refused(orphan), orphan.text.includes('parent is none')], [...REFUSED, true]);
    const listed = await zoneFold(`${BASE_CLAIM}${zoneLines({ grade: 'priority:p3' })}`, board({ labels: ['pm:queue', 'priority:p3'], scopeRepos: { 'objectstack-ai/cloud': [rec({ match: 'card:objectstack-ai/objectstack#7' })] } }));
    t('a card the record LISTS is in scope whatever its grade — the maintainer named it', [listed.exit, listed.sent.length], [EXIT_OK, 1]);

    // the record itself
    const newer = { 'objectstack-ai/cloud': [rec(), rec({ id: 7002, at: '2026-11-08T12:00:00Z', match: 'priority:p1', words: '「only p1 now」 — seat thread' })] };
    const stale = await zoneFold(CLAIM, board({ scopeRepos: newer }));
    t('⭐ a SUPERSEDED record — a newer record for the zone by the same account on the seat post — is refused, naming the newer one and ITS words', [...refused(stale), stale.text.includes('SUPERSEDED'), stale.text.includes('issuecomment-7002'), stale.text.includes('「only p1 now」')], [...REFUSED, true, true, true]);
    const otherZone = await zoneFold(CLAIM, board({ scopeRepos: { 'objectstack-ai/cloud': [rec(), rec({ id: 7002, at: '2026-11-08T12:00:00Z', zone: 'osa-y', match: 'priority:p1' })] } }));
    const otherAcct = await zoneFold(CLAIM, board({ scopeRepos: { 'objectstack-ai/cloud': [rec(), rec({ id: 7002, at: '2026-11-08T12:00:00Z', sig: OTHER_SIG, match: 'priority:p1' })] } }));
    t('…a later record for ANOTHER zone, or by another account, supersedes nothing', [otherZone.exit, otherAcct.exit], [EXIT_OK, EXIT_OK]);
    const broken = await zoneFold(CLAIM, board({ scopeRepos: { 'objectstack-ai/cloud': [rec(), rec({ id: 7002, at: '2026-11-08T12:00:00Z', match: null })] } }));
    t('…a later comment for the zone that does not parse as a record (no `Scope-match:`) supersedes nothing', [broken.exit, broken.sent.length], [EXIT_OK, 1]);
    const chatter = Array.from({ length: SCOPE_SUPERSEDE_PAGE_CAP * SCOPE_SUPERSEDE_PAGE_SIZE }, (_, i) => ({ id: 8000 + i, issue: 5000, created_at: '2026-11-08T11:00:00Z', updated_at: '2026-11-08T11:00:00Z', body: `${SIG}\nround note ${i}\n` }));
    const crowded = await zoneFold(CLAIM, board({ scopeRepos: { 'objectstack-ai/cloud': [rec(), ...chatter] } }));
    t('…past the page cap of later comments the claim is exit 3, and the text names the remedy: the record posted again, the new id cited', [crowded.exit, crowded.sent.length, crowded.text.includes('posts the zone\'s record again')], [EXIT_PREREQUISITE, 0, true]);

    // the seat post the record sits on
    const offPost = await zoneFold(CLAIM, board({ scopePosts: { 'objectstack-ai/cloud#5000': { ...SEAT_POST, labels: ['pm:queue'] } } }));
    t('⭐ a record on a thread with no `pm:seat` label (a card, a mailbox) is refused: a newer record on the real seat post could never supersede it', [...refused(offPost), offPost.text.includes('carries no `pm:seat` label')], [...REFUSED, true]);
    const otherSeat = await zoneFold(CLAIM, board({ scopePosts: { 'objectstack-ai/cloud#5000': { title: '[PM seat] l2-review@os-justin — 🟢 os-justin · L2 contract review', labels: ['pm:seat'] } } }));
    t('⭐ a record on ANOTHER seat\'s post — the same account\'s L2 seat — is refused, naming both seats', [...refused(otherSeat), otherSeat.text.includes('the seat post of `l2-review@os-justin`'), otherSeat.text.includes('seat `repo:objectstack@os-justin`')], [...REFUSED, true, true]);
    const noPost = await zoneFold(CLAIM, board({ scopePosts: {} }));
    t('…and a seat post that cannot be read is exit 3, NOT MEASURED, never a pass', [...refused(noPost), noPost.res.refusal, noPost.text.includes("whether it is the claim's seat post")], [...UNREAD, 'zone-scope-unread', true]);

    const wrongZone = await zoneFold(`${BASE_CLAIM}${zoneLines({ zone: 'osa-y' })}`);
    t('a record for another zone is refused: a zone cites its own record', [...refused(wrongZone), wrongZone.text.includes("is zone `osa-z`'s")], [...REFUSED, true]);
    const foreign = await zoneFold(CLAIM, board({ scopeRepos: { 'objectstack-ai/cloud': [rec({ sig: OTHER_SIG })] } }));
    t('a record signed by another account is refused', [...refused(foreign), foreign.text.includes('signed by `os-warren`')], [...REFUSED, true]);
    const wordless = await zoneFold(CLAIM, board({ scopeRepos: { 'objectstack-ai/cloud': [rec({ words: 'p1 and p2, as asked' })] } }));
    const matchless = await zoneFold(CLAIM, board({ scopeRepos: { 'objectstack-ai/cloud': [rec({ match: null })] } }));
    t('a record quoting none of the maintainer\'s words, or carrying no `Scope-match:`, is no record', [...refused(wordless), wordless.text.includes('quotes no words'), ...refused(matchless), matchless.text.includes(`no \`${SCOPE_MATCH_KEY}:\` line`)], [...REFUSED, true, ...REFUSED, true]);

    // the claim's Grade line
    const staleGrade = await zoneFold(`${BASE_CLAIM}${zoneLines({ grade: 'priority:p1' })}`);
    const noGrade = await zoneFold(`${BASE_CLAIM}${zoneLines({ grade: null })}`);
    t('a zone claim whose `Grade:` is not the card\'s live grade, or that carries none, is refused even inside the scope', [...refused(staleGrade), ...refused(noGrade), noGrade.text.includes(`no \`${GRADE_KEY}:\` line`)], [...REFUSED, ...REFUSED, true]);

    // the procedure text carries the spellings this gate reads
    const lease = readFileSync(new URL(SCOPE_RULE_PATH, REPO_ROOT), 'utf8');
    t('↔ the zone procedure text names every key this gate reads, so a rename on either side reds here', [ZONE_KEY, SCOPE_RECORD_KEY, GRADE_KEY, ZONE_SCOPE_KEY, SCOPE_WORDS_KEY, SCOPE_MATCH_KEY].map((k) => lease.includes(`\`${k}:`)), [true, true, true, true, true, true]);
  }

  // ── the blocker grade on the `pm:blocked` stroke, and a blocker in the zone scope (`label-write.blocker-grade.mjs`) ──
  battery(BLOCKER_GRADE_BATTERY);
  await blockerGradeSelfTest(t, { runLabelWrite, parseOptions, refuseHandSetGrade, hasRulingRef, hasGradeRuling, EXIT_OK, EXIT_PREREQUISITE, EXIT_READ_BACK_MISMATCH, HAND_SET_RULE_PATH, HAND_SET_RULE });

  // ── the `--land` dogfood battery gate ────────────────────────────────────
  battery(HAND_SET_BATTERY);
  {
    const labeled = (name, actor, type, app = null, at = '2026-11-18T10:00:00Z', event = 'labeled') => ({ event, label: { name }, actor: { login: actor, type }, performed_via_github_app: app, created_at: at });
    const HAND = labeled('priority:p1', 'os-warren', 'User');
    const RELAY = labeled('priority:p1', RELAY_COMMENT_AUTHOR, 'Bot');
    const WORKFLOW = labeled('priority:p1', 'github-actions[bot]', 'Bot');
    const SESSION = labeled('priority:p1', 'os-warren', 'User', { slug: 'claude' });
    const hs = (events, extra = {}) => refuseHandSetGrade({ grades: ['priority:p1'], events, ref: 'o/r#7', ...extra });
    t('a regrade changes the carried grade; an added domain, an ungraded card and an unchanged set change none', [gradesChanged({ current: ['priority:p1', 'pm:queue'], target: ['priority:p3', 'pm:queue'] }), gradesChanged({ current: ['priority:p1'], target: ['priority:p1', 'domain:ui'] }), gradesChanged({ current: ['pm:queue'], target: ['pm:queue', 'priority:p2'] })], [['priority:p1'], [], []]);
    t('…a second grade beside the carried one, and the carried one taken off, are changes too', [gradesChanged({ current: ['priority:p2'], target: ['priority:p2', 'priority:p1'] }), gradesChanged({ current: ['Priority:P2'], target: [] })], [['priority:p2'], ['priority:p2']]);
    t('the allow-list: the relay bot, a workflow bot and a session writing through an app are the fleet', [RELAY, WORKFLOW, SESSION].map(isFleetLabelEvent), [true, true, true]);
    t('⭐ …and a user actor with no app is a person, whoever the login is', isFleetLabelEvent(HAND), false);
    const refused = hs([RELAY, { ...HAND, created_at: '2026-11-18T15:18:00Z' }]);
    t('⭐ a grade whose NEWEST labeled event is a person\'s is REFUSED, naming the label, the login and the time', typeof refused === 'string' && ['`priority:p1`', '`os-warren`', '2026-11-18T15:18:00Z', 'o/r#7'].every((s) => refused.includes(s)));
    t('…quoting the rule and where it lives, naming the one exit, and parking the card in no state', [HAND_SET_RULE, HAND_SET_RULE_PATH, RULING_REF_KEY, 'pm:awaiting-maintainer'].map((s) => String(refused).includes(s)), [true, true, true, false]);
    t('a grade the fleet set — by the relay, by a workflow, by a session through an app — passes', [hs([RELAY]), hs([WORKFLOW]), hs([SESSION])], [null, null, null]);
    t('the newest event decides: a person\'s grade the fleet later re-set is the fleet\'s', hs([HAND, { ...RELAY, created_at: '2026-11-18T16:00:00Z' }]), null);
    t('⭐ an `unlabeled` event is not read: a session\'s own removal carries no app and must not read as a hand', hs([RELAY, labeled('priority:p1', 'os-bill', 'User', null, '2026-11-18T16:00:00Z', 'unlabeled')]), null);
    t('another label\'s event says nothing about this grade', typeof hs([RELAY, labeled('priority:p2', 'os-warren', 'User')]), 'object');
    t('⭐ a grade with NO labeled event is not shown to be the fleet\'s: refused', String(hs([labeled('pm:queue', RELAY_COMMENT_AUTHOR, 'Bot')])).includes('no `labeled` event'));
    t('⭐ an events read that did not answer is refused too, never passed', String(hs(null)).includes('could not be read in full'));
    t('a `Ruling-ref:` line passes it, and the key must open a line and cite something', [hs([HAND], { rulingRef: true }), hasRulingRef('seat sig\nRuling-ref: 6982855148 「改回去」'), hasRulingRef('see Ruling-ref: x'), hasRulingRef('Ruling-ref:   ')], [null, true, false, false]);
    t('two carried grades are each asked: one by hand refuses the write', typeof refuseHandSetGrade({ grades: ['priority:p1', 'priority:p2'], events: [RELAY, labeled('priority:p2', 'hotlong', 'User')] }), 'string');
    const FLEET_USER = { login: RELAY_COMMENT_AUTHOR, type: 'Bot' };
    const ruled = (at, body = 'Grade on the maintainer\'s word.\nRuling-ref: priority:p1 project thread 「改到 p1」', user = FLEET_USER) => ({ id: 41, body, user, created_at: at });
    const onWord = hs([RELAY], { comments: [ruled('2026-11-18T10:00:20Z')] });
    t('⭐ a grade the fleet set ON the maintainer\'s word — its fold `Ruling-ref: priority:p1` beside the event — is his: REFUSED, naming the comment and the line', typeof onWord === 'string' && ['`priority:p1`', 'comment 41', `\`${RULING_REF_KEY} priority:p1\``, HAND_SET_RULE].every((s) => onWord.includes(s)), true, onWord);
    const BESIDE = '2026-11-18T10:00:20Z';
    const SELF_TRIAGE = 'Self-triage: p1 — blocks our in-flight claim, failing run named.\nRuling-ref: 「车道席自分诊 … 方可首触定 p1/p2」';
    t('⭐ a self-triage record beside a fleet grade cites the standing exception, not a grade he named: passes, so triage\'s 改判 lands', hs([RELAY], { comments: [ruled(BESIDE, SELF_TRIAGE)] }), null);
    t('⭐ …and so does a claim or dispatch citing a ruling comment id (`Ruling-ref: <id>`)', hs([RELAY], { comments: [ruled(BESIDE, 'Claim: seat 5\nRuling-ref: 7000373266')] }), null);
    t('…a `Ruling-ref:` naming ANOTHER grade, or naming this one only after other words, is not this grade\'s ruling', [hs([RELAY], { comments: [ruled(BESIDE, 'Ruling-ref: priority:p2 「改到 p2」')] }), hs([RELAY], { comments: [ruled(BESIDE, 'Ruling-ref: 「改到 p1」 priority:p1')] })], [null, null]);
    t('…the same line typed by a PERSON is not the fleet\'s fold: passes; through an app it is the fleet\'s, and the label is matched as GitHub does', [hs([RELAY], { comments: [ruled(BESIDE, undefined, { login: 'os-warren', type: 'User' })] }), typeof hs([RELAY], { comments: [{ ...ruled(BESIDE, 'Ruling-ref: Priority:P1 「改到 p1」', { login: 'os-warren', type: 'User' }), performed_via_github_app: { slug: 'claude' } }] })], [null, 'string']);
    t('the marker is read past backticks and a quote set tight after it: `Ruling-ref: `priority:p1`` and `Ruling-ref: priority:p1「…」` beside a fleet grade are his', [hs([RELAY], { comments: [ruled(BESIDE, 'Ruling-ref: `priority:p1` 「改到 p1」')] }), hs([RELAY], { comments: [ruled(BESIDE, 'Ruling-ref: priority:p1「改到 p1」')] })].map((r) => typeof r), ['string', 'string']);
    t('↔ the rule names the marker this check reads: filing-gate.md spells `Ruling-ref: priority:pN`, and coordinator.md\'s grade-only word points there', [readFileSync(new URL(HAND_SET_RULE_PATH, REPO_ROOT), 'utf8').includes(`行首 \`${GRADE_RULING_MARK}\` 引原话才算人定`), readFileSync(new URL('.claude/skills/pm-dispatch/references/coordinator.md', REPO_ROOT), 'utf8').includes('只落级,评论照 `filing-gate.md`')], [true, true]);
    t('…the window is both sides of the event, and only that window', [hs([RELAY], { comments: [ruled('2026-11-18T09:58:30Z')] }) === null, hs([RELAY], { comments: [ruled('2026-11-18T10:05:00Z')] }), hs([RELAY], { comments: [ruled('2026-11-18T09:50:00Z')] })], [false, null, null]);
    t('…a comment beside it WITHOUT a `Ruling-ref:` line is a plain fleet grade: passes', hs([RELAY], { comments: [ruled('2026-11-18T10:00:20Z', 'Triage audit: p2 by the grading table.')] }), null);
    t('⭐ …a comments read that did not answer, beside a fleet grade, is refused — never passed', String(hs([RELAY], { comments: null })).includes('could not be read'));
    t('…a person\'s grade needs no comments read at all: refused with comments unread', typeof hs([HAND], { comments: null }), 'string');
    t('the comments read starts at the oldest fleet grade event minus the window, and is skipped for a hand or unread events', [rulingCommentsSince({ grades: ['priority:p1'], events: [RELAY] }), rulingCommentsSince({ grades: ['priority:p1'], events: [HAND] }), rulingCommentsSince({ grades: ['priority:p1'], events: null })], ['2026-11-18T09:58:00.000Z', null, null]);

    const REGRADE = ['--repo', 'o/r', '--issue', '7', '--add', 'priority:p3', '--remove', 'priority:p1'];
    const CARD = { labels: ['pm:queue', 'priority:p1'] };
    const writes = (r) => r.fake.calls.filter((c) => c.method !== 'GET').length;
    const byHand = await driveOffline(REGRADE, { ...CARD, events: [HAND] });
    t('⭐ end to end: regrading a card whose grade a person set is exit 2 at step ② with ZERO writes', [byHand.exit, byHand.res.stoppedAt, writes(byHand), byHand.fake.board.labels], [EXIT_USAGE, 2, 0, ['pm:queue', 'priority:p1']], byHand.text);
    const byFleet = await driveOffline(REGRADE, CARD);
    t('…the same regrade of a grade the fleet set lands and reads back, after ONE events read', [byFleet.exit, byFleet.fake.board.labels, byFleet.fake.calls.filter((c) => c.op === 'events-list').length], [EXIT_OK, ['pm:queue', 'priority:p3'], 1], byFleet.text);
    const first = await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'priority:p2,domain:ui'], { labels: ['pm:queue'], events: [] });
    t('a first grade on an ungraded card, and a write that touches no grade, read no events', [first.exit, first.fake.calls.filter((c) => c.op === 'events-list').length, (await driveOffline(['--repo', 'o/r', '--issue', '7', '--add', 'domain:ui'], { ...CARD, events: [HAND] })).fake.calls.filter((c) => c.op === 'events-list').length], [EXIT_OK, 0, 0]);
    const long = Array.from({ length: 100 }, () => labeled('pm:queue', RELAY_COMMENT_AUTHOR, 'Bot'));
    const paged = await driveOffline(REGRADE, { ...CARD, events: [RELAY, ...long, HAND] });
    t('⭐ the newest event is found on a later page: 101 events before it, two reads, refused', [paged.exit, paged.fake.calls.filter((c) => c.op === 'events-list').length], [EXIT_USAGE, 2]);
    const onWordE2E = await driveOffline(REGRADE, { ...CARD, events: [RELAY], comments: [ruled('2026-11-18T10:00:20Z')] });
    t('⭐ end to end: regrading a grade the fleet wrote on the maintainer\'s word is exit 2 at step ② with ZERO writes, after one comments read', [onWordE2E.exit, onWordE2E.res.stoppedAt, writes(onWordE2E), onWordE2E.fake.calls.filter((c) => c.op === 'comments-list').length], [EXIT_USAGE, 2, 0, 1], onWordE2E.text);
    t('…and the maintainer can still regrade it: a folded `Ruling-ref:` passes over a ruled grade', hs([RELAY], { comments: [ruled('2026-11-18T10:00:20Z')], rulingRef: true }), null);
    const triaged = await driveOffline(REGRADE, { ...CARD, events: [RELAY], comments: [ruled('2026-11-18T10:00:20Z', SELF_TRIAGE)] });
    t('⭐ end to end: triage\'s 改判 of a self-triaged grade — its record\'s `Ruling-ref:` beside the event — lands and reads back, after one comments read', [triaged.exit, triaged.fake.board.labels, triaged.fake.calls.filter((c) => c.op === 'comments-list').length], [EXIT_OK, ['pm:queue', 'priority:p3'], 1], triaged.text);
    const FOLD_FILE = '/tmp/self-test/regrade.md';
    const foldRegrade = (line, board) => driveOffline([...REGRADE, '--comment-file', FOLD_FILE], board, { files: { [FOLD_FILE]: `seat sig\nRegrade on the maintainer's word.\n${line}` } });
    const unnamed = await foldRegrade('Ruling-ref: 6982855148 「改回去」', { ...CARD, events: [HAND] });
    t('⭐ the write agrees with the read: a folded `Ruling-ref:` naming no grade it writes is NOT let past a person\'s grade — exit 2 at step ②, zero writes, the exact line to write named', [unnamed.exit, unnamed.res.stoppedAt, writes(unnamed), String(unnamed.res.refusal).includes('`Ruling-ref: priority:p3 「his words」`'), String(unnamed.res.refusal).includes(GRADE_RULING_MARK)], [EXIT_USAGE, 2, 0, true, true], unnamed.text);
    const passedTwo = (r) => r.text.includes('② grade — `priority:p1` changes under the comment\'s `Ruling-ref:` line, which names `priority:p3`');
    const ticked = await foldRegrade('Ruling-ref: `priority:p3` 「改到 p3」', { ...CARD, events: [HAND] });
    const tight = await foldRegrade('Ruling-ref: priority:p3「改到 p3」', { ...CARD, events: [HAND] });
    t('…the grade in backticks, or set tight against his words, names it: past step ② with no events read, and said so', [passedTwo(ticked), passedTwo(tight), ticked.fake.calls.filter((c) => c.op === 'events-list').length], [true, true, 0], ticked.text);
    const plainFleet = await foldRegrade('Ruling-ref: 「车道席自分诊 … 方可首触定 p1/p2」', CARD);
    t('…over a grade the fleet may change anyway, an unnamed `Ruling-ref:` passes step ②, saying the new grade will read as the fleet\'s own and the line that would make it his', [plainFleet.text.includes('② REFUSED'), plainFleet.text.includes("will read as the fleet's own"), plainFleet.text.includes('`Ruling-ref: priority:p3`')], [false, true, true], plainFleet.text);
    const deadComments = await driveOffline(REGRADE, { ...CARD, events: [RELAY], hooks: { 'comments-list': [{ status: 502 }] } });
    t('a comments read answered 502 beside a fleet grade is exit 2 with zero writes', [deadComments.exit, writes(deadComments)], [EXIT_USAGE, 0]);
    const dead = await driveOffline(REGRADE, { ...CARD, hooks: { 'events-list': [{ status: 502 }] } });
    t('an events read answered 502 is exit 2 with zero writes — never a guess', [dead.exit, writes(dead)], [EXIT_USAGE, 0]);
    const relayRoute = { requested: 'dispatch', transport: 'dispatch', reason: 'self-test: relay', error: null, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ' };
    const RELAY_REGRADE = ['--repo', 'objectstack-ai/objectstack', ...REGRADE.slice(2)];
    const viaRelay = await driveOffline(RELAY_REGRADE, { ...CARD, events: [HAND] }, { route: relayRoute, relay: 'success' });
    t('…on the relay transport too: refused by THIS rule before the dispatch, nothing sent', [viaRelay.exit, viaRelay.sent.length, String(viaRelay.res.refusal).includes(HAND_SET_RULE)], [EXIT_USAGE, 0, true]);
    const relayed = await driveOffline(RELAY_REGRADE, CARD, { route: relayRoute, relay: 'success' });
    t('…control: the same relay regrade of a fleet-set grade is ONE dispatch, exit 0', [relayed.exit, relayed.sent.length], [EXIT_OK, 1], relayed.text);
    t('structural: the plain write and the fold both pass the one predicate — it sits before the fold in runLabelWrite', String(runLabelWrite).indexOf('refuseHandSetGrade(') > 0 && String(runLabelWrite).indexOf('refuseHandSetGrade(') < String(runLabelWrite).indexOf('foldStroke('));
    t('the quoted rule is a substring of the file it names', readFileSync(new URL(HAND_SET_RULE_PATH, REPO_ROOT), 'utf8').includes(HAND_SET_RULE));
  }

  battery(FIRST_TOUCH_BATTERY);
  {
    const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const SIG = `triage@hotlong · hotlong · ${SESSION}`;
    const audit = (line) => `${SIG}\n\nTriage: lands in area:fleet · Task · p3 · pm:queue · size XS; rationale: a stale comment in a guard.${line === null ? '' : `\n${line}`}`;
    const QUEUED = ['area:fleet', 'priority:p3', 'pm:queue'];
    const ask = (comment, target = QUEUED) => firstTouchExistenceRefusal({ target, comment, ref: 'o/r#7' });
    const ROUTES = ['close it `not_planned` with the reason', "fold it as one row of the area's weekly sweep card and close it"];
    const routed = (r) => typeof r === 'string' && ROUTES.every((s) => r.includes(s)) && r.includes(FIRST_TOUCH_RULE_PATH);
    const filed = IF_NEVER_DONE_VALUES.filter((v) => v !== IF_NEVER_DONE_NOTHING);
    // One row per value of the imported vocabulary: each real answer lands, written as the rule spells it.
    for (const v of filed) {
      const spelled = v === 'blocks #N' ? 'blocks #123' : v;
      t(`a real answer lands: \`${IF_NEVER_DONE_KEY}: ${spelled} — the entry point and what is seen\``, ask(audit(`${IF_NEVER_DONE_KEY}: ${spelled} — the entry point and what is seen`)), null);
    }
    const nothing = ask(audit(`${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING}`));
    t('⭐ `nothing` is REFUSED, naming the answer and the two legal routes, and asks for no other line', [routed(nothing), String(nothing).includes(`\`${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING}\``), String(nothing).includes('add one line')], [true, true, false], nothing);
    // A `nothing` the rule keeps (the first-touch order's kept classes): one row per class of the imported list.
    const keptLine = (cls) => `${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING} — ${IF_NEVER_DONE_KEPT_KEY}: ${cls} — the ground and its evidence`;
    const OTHER_AREA = ['area:ux', 'priority:p3', 'pm:queue'];
    for (const cls of IF_NEVER_DONE_KEPT) t(`a kept \`nothing\` lands on an \`area:fleet\` card: \`${keptLine(cls)}\``, ask(audit(keptLine(cls))), null);
    const offArea = ask(audit(keptLine(IF_NEVER_DONE_FLEET_KEPT)), OTHER_AREA);
    t('⭐ the fleet class holds only on an `area:fleet` target: on another area it is REFUSED, saying so, with the two routes — and every other class lands there', [routed(offArea), String(offArea).includes('holds only on an `area:fleet` card'), IF_NEVER_DONE_KEPT.filter((c) => c !== IF_NEVER_DONE_FLEET_KEPT).map((c) => ask(audit(keptLine(c)), OTHER_AREA))], [true, true, [null, null, null]], offArea);
    t('⭐ a `kept:` naming no class of the list, a word that only STARTS like a class, and a class on ANOTHER line are no keep: each REFUSED as `nothing`', [`${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING} — ${IF_NEVER_DONE_KEPT_KEY}: the filer's grade stands`, `${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING} — ${IF_NEVER_DONE_KEPT_KEY}: ${IF_NEVER_DONE_KEPT[0]}s`, `${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING}\n${IF_NEVER_DONE_KEPT_KEY}: ${IF_NEVER_DONE_KEPT[0]}`].map((line) => routed(ask(audit(line)))), [true, true, true]);
    t('…and the refused `nothing` is told the line a kept card writes, with every class of the list', [String(nothing).includes(`\`${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING} — ${IF_NEVER_DONE_KEPT_KEY}: CLASS — evidence\``), IF_NEVER_DONE_KEPT.filter((c) => !String(nothing).includes(c))], [true, []], nothing);
    t('a kept class rescues only `nothing`: beside a real value it changes nothing, and a missing or off-vocabulary answer is still REFUSED', [ask(audit(`${IF_NEVER_DONE_KEY}: eval — ${IF_NEVER_DONE_KEPT_KEY}: ${IF_NEVER_DONE_KEPT[0]}`)), routed(ask(audit(`${IF_NEVER_DONE_KEPT_KEY}: ${IF_NEVER_DONE_KEPT[0]}`))), routed(ask(audit(`${IF_NEVER_DONE_KEY}: tidy — ${IF_NEVER_DONE_KEPT_KEY}: ${IF_NEVER_DONE_KEPT[0]}`)))], [null, true, true]);
    const missing = ask(audit(null));
    t('⭐ an audit with no `If-never-done:` line is REFUSED, naming the key, every real value and the two legal routes', [routed(missing), String(missing).includes(`no line-initial \`${IF_NEVER_DONE_KEY}:\``), filed.every((v) => String(missing).includes(v))], [true, true, true], missing);
    const outside = ask(audit(`${IF_NEVER_DONE_KEY}: rare edge, retry works`));
    t('⭐ a value outside the closed vocabulary — and a word that only starts like one — is REFUSED, quoting what it reads', [routed(outside), String(outside).includes('`rare edge, retry works`'), routed(ask(audit(`${IF_NEVER_DONE_KEY}: evaluation of the copy`)))], [true, true, true], outside);
    t('`blocks` with no real card reference is no value: REFUSED', routed(ask(audit(`${IF_NEVER_DONE_KEY}: blocks the next PR`))), true);
    t('`pm:blocked` parks a card as `pm:queue` does: REFUSED the same, naming the state', [routed(ask(audit(null), ['priority:p3', 'pm:blocked'])), String(ask(audit(null), ['priority:p3', 'pm:blocked'])).includes('`pm:blocked`')], [true, true]);
    t('a label in another case is that label, as GitHub matches it: `Priority:P3` beside `PM:Queue` is REFUSED', routed(ask(audit(null), ['Priority:P3', 'PM:Queue'])), true);
    t('control: a p2 queued, a p3 dispatched and a p3 with no state are not asked', [ask(audit(null), ['priority:p2', 'pm:queue']), ask(audit(null), ['priority:p3', 'pm:dispatched']), ask(audit(null), ['priority:p3'])], [null, null, null]);
    t('control: a fold that is not a `Triage:` audit (a claim, a release, no comment) is not asked', [ask(`${SIG}\nClaim: PM loop round 1`), ask(`${SIG}\nRelease: session x`), ask('')], [null, null, null]);
    // The replay: the five first-touch audits that queued a p3 with no effect, verbatim, keyed by their comment ids.
    const REPLAY = [
      ["7197560651", "triage#1 · hotlong · session_01Q4EjjMnyLqJdzuktEmRPXH\n\nTriage: lands in area:ux · domain:spec · Task · priority:p3 · `pm:queue` · size XS; rationale: move the dataset schema file from spec's `ui/` to `data/` to match its registry domain (after #37564). An internal file move with no user-facing effect; the no-p3 rule covers user-facing UX defects, so it stays p3 as filed.\n"],
      ["7204484625", "triage#1 · hotlong · session_01Q4EjjMnyLqJdzuktEmRPXH\n\nTriage: lands in area:ux · domain:ui · Task · priority:p3 · `pm:queue` · size XS; rationale: pin the dashboard Default Period zh names to the period chip words. No wrong text ships today, so it is a test pin rather than a user-facing defect: p3 as filed.\n"],
      ["7210547550", "triage#1 · hotlong · session_01Q4EjjMnyLqJdzuktEmRPXH\n\nTriage: lands in area:ux · domain:spec · Task · priority:p3 · `pm:queue` · size XS; rationale: review follow-ups of PR #37786. Nothing misbuilds today: p3 as filed.\n"],
      ["7494021521", "triage@hotlong · hotlong · session_01Q4EjjMnyLqJdzuktEmRPXH\n\nTriage: lands in area:fleet · domain:devx · Task · p3 · pm:queue, touched 2026-12-07T19:45Z. These are review nits on two merged PRs, and none changes behaviour today, so p3. The one with a consequence is N6 (H43 hard-codes `tierDeclared: false`, so a PR that needs an approver can go unnamed). Folding it into the N2 listing in `check-owed-reviews`, as the L2 asked, is the core. The rest can be closed with a recorded reason where no fix is owed. It sits beside #40158, which touches the same script's `--decisions` read; whichever lands second rebases.\n"],
      ["7473187921", "triage@hotlong · hotlong · session_01Q4EjjMnyLqJdzuktEmRPXH\n\nTriage: lands in area:ux · domain:ui · Task · p3 · pm:queue, touched 2026-12-07T05:51Z. Three items, none user-facing: stale comments, a duplicate dev-only warning, and a preload that picks `en` over `fallbackLanguage` for packless languages. p3. Item 1 waits for #40050 to land, or runs overlap-check first, as the card says. Attached under epic #39925 beside #39937 (that card holds no sub-issues; the epic is the board row).\n"],
    ];
    for (const [id, body] of REPLAY) t(`⭐ replay: first-touch audit ${id} (p3 queued, no effect stated) is REFUSED with the two legal routes`, routed(ask(body, ['area:ux', 'priority:p3', 'pm:queue'])), true);
    t('…control: the same five audits, each given a real answer, land', REPLAY.map(([, body]) => ask(`${body}${IF_NEVER_DONE_KEY}: customer-visible — the entry point and what is seen`, ['area:ux', 'priority:p3', 'pm:queue'])), REPLAY.map(() => null));
    t('no prescription carries a tracker number beyond the card it names: the lesson is in the text', [nothing, missing, outside, offArea].some((r) => /#\d/u.test(String(r).replaceAll('o/r#7', ''))), false);

    const AUDIT_FILE = '/tmp/self-test/audit.md';
    const relayRoute = { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION };
    const at = Date.UTC(2026, 10, 8, 15, 0, 0);
    const FIRST_TOUCH = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'area:fleet,priority:p3,pm:queue', '--comment-file', AUDIT_FILE];
    const bare = { labels: ['finding'], assignees: [], serverNow: at };
    const touch = (line, argv = FIRST_TOUCH) => driveOffline(argv, bare, { route: relayRoute, relay: 'success', files: { [AUDIT_FILE]: audit(line) }, now: () => new Date(at) });
    const writesOf = (run) => run.fake.calls.filter((c) => c.method !== 'GET').length;
    const noField = await touch(null);
    t('⭐ end to end: a first touch writing p3 + `pm:queue` under an audit with no field is exit 2 at step ②, nothing sent, the board unchanged', [noField.exit, noField.res.stoppedAt, noField.sent.length, writesOf(noField), noField.fake.board.labels, routed(noField.res.refusal)], [EXIT_USAGE, 2, 0, 0, ['finding'], true], noField.text);
    const saidNothing = await touch(`${IF_NEVER_DONE_KEY}: ${IF_NEVER_DONE_NOTHING}`);
    t('⭐ …under an audit answering `nothing`, the same: exit 2, nothing sent', [saidNothing.exit, saidNothing.sent.length, saidNothing.fake.board.labels], [EXIT_USAGE, 0, ['finding']], saidNothing.text);
    const real = await touch(`${IF_NEVER_DONE_KEY}: wrong-data — the import door stores the row twice`);
    t('⭐ …under an audit with a real answer it lands: ONE dispatch, exit 0, the card at p3 in `pm:queue`', [real.exit, real.sent.length, real.fake.board.labels], [EXIT_OK, 1, ['finding', 'area:fleet', 'priority:p3', 'pm:queue']], real.text.slice(-600));
    const keptTouch = await touch(keptLine(IF_NEVER_DONE_FLEET_KEPT));
    t('⭐ …under an audit answering `nothing` with a kept class that holds on the target it lands: ONE dispatch, exit 0, the card at p3 in `pm:queue`', [keptTouch.exit, keptTouch.sent.length, keptTouch.fake.board.labels], [EXIT_OK, 1, ['finding', 'area:fleet', 'priority:p3', 'pm:queue']], keptTouch.text.slice(-600));
    const dry = await touch(null, [...FIRST_TOUCH, '--dry-run']);
    t('…a dry run is refused the same, before the transport', [dry.exit, dry.res.stoppedAt, dry.sent.length], [EXIT_USAGE, 2, 0]);
    t('structural: the vocabulary is imported, never restated — the sibling reads it from the filing door, and neither caller spells a value list', [readFileSync(new URL('./label-write.first-touch.mjs', import.meta.url), 'utf8').includes("from './issue-create.filing-gate.mjs'"), [readFileSync(new URL('./label-write.first-touch.mjs', import.meta.url), 'utf8'), readFileSync(SELF_PATH, 'utf8')].some((src) => /['"]shipped-text['"]/u.test(src) || /['"]fleet-decision['"]/u.test(src))], [true, false]);
    t('structural: the predicate sits before the fold in runLabelWrite', String(runLabelWrite).indexOf('firstTouchExistenceRefusal(') > 0 && String(runLabelWrite).indexOf('firstTouchExistenceRefusal(') < String(runLabelWrite).indexOf('foldStroke('));
    const rule = readFileSync(new URL(FIRST_TOUCH_RULE_PATH, REPO_ROOT), 'utf8');
    t('↔ the rule text spells the key and every value this check imports, and names this door', [rule.includes(`\`${IF_NEVER_DONE_KEY}:\``), IF_NEVER_DONE_VALUES.filter((v) => !rule.includes(`\`${v}\``)), rule.includes('label-write.mjs')], [true, [], true]);
    t('↔ …and it spells the kept line and every kept class, on the first-touch order line', [rule.split('\n').filter((l) => l.includes('首触序(唯此一处)') && l.includes(`\`${IF_NEVER_DONE_KEPT_KEY}: `)).length, IF_NEVER_DONE_KEPT.filter((c) => !rule.includes(`\`${c}\``))], [1, []]);
  }

  battery(LAND_DOGFOOD_BATTERY);
  {
    const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const route = { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION };
    const SIG = `domain:skills#2 · os-justin · ${SESSION}`;
    const VERDICT_FILE = '/tmp/self-test/verdict.md';
    const files = { [VERDICT_FILE]: `${SIG}\nVerdict: ACCEPT at {{NOW}} — the landing rides this stroke.\n` };
    const at = Date.UTC(2026, 10, 8, 15, 0, 0);
    const NOW = () => new Date(at);
    const landArgv = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--comment-file', VERDICT_FILE, '--land'];
    const HEAD = `abcdef1${'0'.repeat(33)}`;
    const BELOW = 'b'.repeat(40);
    const MAIN_SIDE = 'c'.repeat(40);
    const FLEET = 'objectstack-fleet[bot]';
    // The typed proof the door used to read: a trusted os-dev-report on the delivered card. It stays in these
    // fixtures ONLY to show the door no longer reads it, in either direction.
    const report = (dogfood, { id = 501 } = {}) => ({
      id,
      created_at: '2026-11-08T14:00:00Z',
      user: { login: FLEET },
      body: `${SIG}\nos-dev-report\n\n\`\`\`json\n${JSON.stringify({ issue: 8, status: 'done', pr: 'https://github.com/objectstack-ai/objectstack/pull/7', dogfood_battery: dogfood })}\n\`\`\`\n`,
    });
    const RAN_HEAD = `${HEAD} · VERDICT command-exit 0 · Test Files 212/212 · Tests 1904/1904 · no failures`;
    const NA = 'n/a — no `!` in the PR title and no (narrowing) arm';
    // One check run row, as `GET /commits/{sha}/check-runs` lists it.
    const run = (conclusion, { id = 9001, sha = HEAD, status = 'completed', name = DOGFOOD_LANE_CHECK, app = DOGFOOD_LANE_APP } = {}) => ({ id, name, head_sha: sha, status, conclusion, app: { slug: app }, html_url: `https://github.com/objectstack-ai/objectstack/runs/${id}` });
    const SUCCESS = run('success');
    const SKIPPED = (id) => run('skipped', { id });
    const LANE_FILE = { filename: DOGFOOD_LANE_WORKFLOW, status: 'modified' };
    const pull = (o = {}) => ({
      kind: 'pull',
      labels: ['domain:skills'],
      serverNow: at,
      title: o.title ?? 'fix(pm)!: a breaking fixture',
      body: o.body ?? 'Fixes #8\n\nClause-②: no\nMetadata-protocol: none\n',
      head: { sha: o.head ?? HEAD, ref: o.ref ?? 'claude/issue-8-fixture' },
      cards: o.cards ?? {},
      commits: o.commits ?? {},
      checkRuns: o.runs ?? { [HEAD]: [SUCCESS] },
      ...(o.files === undefined ? {} : { pullFiles: o.files }),
      ...(o.changedFiles === undefined ? {} : { changedFiles: o.changedFiles }),
    });
    const land = (board, extra = {}) => driveOffline(landArgv, board, { route, relay: 'success', files, now: NOW, ...extra });
    const writesOf = (r) => r.fake.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
    const refused = (r) => [r.exit, r.sent.length, writesOf(r), r.text.includes('--land REFUSED by the dogfood battery gate')];
    const REFUSED = [EXIT_USAGE, 0, [], true];
    const LANDED = ['comment', 'pr_ready', 'automerge_enable'];
    const opsOf = (r) => r.fake.calls.map((c) => c.op);
    const CLEAR = `to clear: add the label \`${DOGFOOD_LANE_LABEL}\` to the pull, wait for the check run \`${DOGFOOD_LANE_CHECK}\` to conclude \`success\` on head \`${HEAD}\`, then land again`;

    // The pure readers.
    t('the title marker: `!` as the last character before the first colon, with or without a scope; none in prose or after the colon; an empty title unreadable',
      ['feat!: x', 'fix(pm)!: x', 'fix(pm) !: x', 'fix(pm): x!', 'fix(pm): a!: b', 'Bump x', '', null].map(titleBreakingMarker), [true, true, true, false, false, false, null, null]);
    t('the markers (#41122): a `Metadata-protocol: narrowed` body line is one, beside the `(narrowing)` arm a second, and `added`/`none`/the unfilled menu none',
      [landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: no\nMetadata-protocol: narrowed' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: no (narrowing)\nMetadata-protocol: narrowed' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: no\nMetadata-protocol: added' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Metadata-protocol: none' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Metadata-protocol: added | narrowed | semantic | none' }).markers.length],
      [1, 2, 0, 0, 0]);
    t('the markers: a narrowing on a `Clause-②:` line BELOW the first — an arm, or a near-arm the guard reads fail-closed — is one, the queue guard\'s reader called; the first line\'s arm is counted once',
      [landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: no\nClause-②: no (narrowing)\nMetadata-protocol: none' }).markers, landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: yes\nClause-②: no (narrowed)' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: no (narrowing)\nClause-②: no (narrowing)' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: no\nClause-②: yes (widening)' }).markers.length],
      [['a narrowing on the body\'s further `Clause-②:` line Clause-②: no (narrowing)'], 1, 1, 0]);
    // ⭐ What the ruled-narrowing arm stands on (its `declared` conjunct): a body the queue guard reads a narrowing off
    // is never an unmarked pull here — marked, or unreadable and refused.
    t('⭐ every body the queue guard\'s narrowed leg reads a narrowing off is MARKED or UNREADABLE at this gate, never unjudged — and one it reads none off, with no `!`, carries no marker',
      [
        ['Clause-②: no\nMetadata-protocol: narrowed', 'Clause-②: no (narrowing)\nMetadata-protocol: none', 'Clause-②: yes (narrowing)', 'Clause-②: no\nClause-②: no (narrowing)', 'Clause-②: yes\nClause-②: no (narrowed)', 'Clause-②: no (narrowed)', 'Clause-②: no\nMetadata-protocol: none\nMetadata-protocol: narrowed', 'Clause-②: no\nMetadata-protocol: narrowing', 'Metadata-protocol: narrowed | none', '- Clause-②: no (narrowing)']
          .map((body) => { const m = landDogfoodMarkers({ title: 'fix: x', body }); return narrowingDeclarationsIn(body).length > 0 && (typeof m.unreadable === 'string' || m.markers.length > 0); }),
        ['Clause-②: no\nMetadata-protocol: none', 'Clause-②: yes (widening)\nMetadata-protocol: added', 'Metadata-protocol: added | narrowed | semantic | none', 'The line `Metadata-protocol: narrowed` is described here.', '']
          .map((body) => narrowingDeclarationsIn(body).length === 0 && landDogfoodMarkers({ title: 'fix: x', body }).markers?.length === 0),
      ],
      [Array(10).fill(true), Array(5).fill(true)]);
    t('the markers: the title\'s `!`, a `(narrowing)` arm on the body\'s Clause-② line (either value), neither, and a malformed line UNREADABLE',
      [landDogfoodMarkers({ title: 'fix!: x', body: 'Clause-②: no' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: yes (narrowing)' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: no (narrowing)' }).markers.length, landDogfoodMarkers({ title: 'fix!: x', body: 'Clause-②: no (narrowing)' }).markers.length, landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: yes (widening)' }).markers.length, typeof landDogfoodMarkers({ title: 'fix: x', body: 'Clause-②: maybe' }).unreadable, typeof landDogfoodMarkers({ title: 'fix: x', body: 'Clause-2: no (narrowing)' }).unreadable, landDogfoodMarkers({ title: 'fix: x', body: 'No declaration here.' }).markers.length],
      [1, 1, 1, 2, 0, 'string', 'string', 0]);
    t('the lane literals are the lane\'s contract: the label, the aggregate check (⛔ not a shard, not the required gate), the workflow file, the app',
      [DOGFOOD_LANE_LABEL, DOGFOOD_LANE_CHECK, DOGFOOD_LANE_WORKFLOW, DOGFOOD_LANE_APP, DOGFOOD_LANE_CHECK.includes('shard'), DOGFOOD_LANE_CHECK.startsWith('Dogfood Regression Gate')],
      ['needs:dogfood-battery', 'Dogfood battery (opt-in)', '.github/workflows/dogfood-optin.yml', 'github-actions', false, false]);
    const cv = (rows) => { const v = dogfoodLaneCheckVerdict(rows, HEAD); return [v.success?.id ?? null, v.seen, v.tally]; };
    t('⭐ the check verdict asks "is there a success of this name on this head", never "what does the newest say": skipped, skipped, success passes wherever the success sits',
      [cv([SKIPPED(1), SKIPPED(2), SUCCESS]), cv([SUCCESS, SKIPPED(1), SKIPPED(2)]), cv([SKIPPED(1), SUCCESS, SKIPPED(2)])].map((v) => v.slice(0, 2)), [[9001, 3], [9001, 3], [9001, 3]]);
    t('…only skipped, a failure, a cancelled run and no run at all are no success, each tallied in words',
      [cv([SKIPPED(1), SKIPPED(2)]), cv([run('failure'), SKIPPED(1)]), cv([run('cancelled')]), cv([]), cv(null)],
      [[null, 2, 'skipped ×2'], [null, 2, 'failure ×1, skipped ×1'], [null, 1, 'cancelled ×1'], [null, 0, ''], [null, 0, '']]);
    t('⛔ …a run still in progress is no success, whatever its conclusion field holds: `completed` is required',
      [cv([run(null, { status: 'in_progress' })]), cv([run('success', { status: 'queued' })])], [[null, 1, 'in_progress ×1'], [null, 1, 'queued ×1']]);
    t('⛔ …a success on ANOTHER sha, under a SHARD\'s name, under the required gate\'s name, or by another app is not the lane\'s on this head: not counted at all',
      [cv([run('success', { sha: BELOW })]), cv([run('success', { name: 'Dogfood battery shard (1/3, opt-in)' })]), cv([run('success', { name: 'Dogfood Regression Gate' })]), cv([run('success', { app: 'some-other-app' })]), cv([{ ...SUCCESS, app: null }])],
      [[null, 0, ''], [null, 0, ''], [null, 0, ''], [null, 0, ''], [null, 0, '']]);
    t('…the head is matched whatever its case, and a row with no numeric id still passes with a null id', [cv([{ ...SUCCESS, head_sha: HEAD.toUpperCase() }]).slice(0, 2), dogfoodLaneCheckVerdict([{ ...SUCCESS, id: 'x', html_url: null }], HEAD).success], [[9001, 1], { id: null, url: null }]);
    t('the file verdict: the lane\'s workflow by its current name or its PREVIOUS one (a rename away is a change); another workflow, a look-alike path and no list are not',
      [dogfoodLaneFilesVerdict([LANE_FILE]), dogfoodLaneFilesVerdict([{ filename: '.github/workflows/renamed.yml', previous_filename: DOGFOOD_LANE_WORKFLOW, status: 'renamed' }]).rows, dogfoodLaneFilesVerdict([{ filename: '.github/workflows/ci.yml', status: 'modified' }, { filename: `docs/${DOGFOOD_LANE_WORKFLOW}`, status: 'added' }]).touched, dogfoodLaneFilesVerdict(null).touched],
      [{ touched: true, rows: [{ filename: DOGFOOD_LANE_WORKFLOW, status: 'modified' }] }, [{ filename: '.github/workflows/renamed.yml', status: 'renamed' }], false, false]);

    // ⭐ The ruling's flip, both ways: the lane's check on the head decides, and the typed report decides nothing.
    const typedOnly = await land(pull({ cards: { 8: [report(RAN_HEAD)] }, runs: {} }));
    t('⭐ FLIPPED by ruling D (was PASSES: "a `!` title whose newest report ran on the head"): the SAME head-pinned typed report with NO lane check on the head now REFUSES — exit 2, ZERO sends, no pr_ready, nothing written', refused(typedOnly), REFUSED, typedOnly.text.slice(-700));
    t('…and the refusal quotes the title, names the marker and the head, says no check run of the lane\'s name is on it, and says to add the label and wait for the run', ['title: "fix(pm)!: a breaking fixture"', '`!` before the colon of the title', `head: \`${HEAD}\``, `why: no check run named \`${DOGFOOD_LANE_CHECK}\` by ${DOGFOOD_LANE_APP} is on head`, CLEAR].map((w) => typedOnly.text.includes(w)), [true, true, true, true, true], typedOnly.text.slice(-700));
    const laneOnly = await land(pull({ cards: { 8: [report(NA)] } }));
    t('⭐ FLIPPED by ruling D (was REFUSED: "a `!` title whose newest report says `n/a`"): the SAME `n/a` report over a lane success on the head now PASSES — ONE dispatch, comment → pr_ready → automerge_enable, ready and armed, exit 0', [laneOnly.exit, laneOnly.sent[0]?.actions.map((a) => a.op), laneOnly.fake.board.draft, laneOnly.text.includes('② dogfood gate ✓'), laneOnly.text.includes(`\`${DOGFOOD_LANE_CHECK}\` concluded success on head \`${HEAD}\` (check run 9001; 1 run(s) of that name on the head: success ×1)`)], [EXIT_OK, LANDED, false, true, true], laneOnly.text.slice(-700));
    t('⭐ FLIPPED by ruling D (was: "from the pull and the card thread alone"): the gate reads the pull, its file list and the head\'s check runs — ⛔ no card thread, no commit, nothing an agent typed', [opsOf(laneOnly), laneOnly.fake.calls.filter((c) => /\/issues\/8\//u.test(c.path)).length], [['card-read', 'pull-read', 'pull-files-list', 'check-runs-list', 'card-read', 'comments-list', 'pull-read'], 0]);
    t('…the check runs are asked by name, on the head sha, with every attempt listed (`filter=all`)', laneOnly.fake.calls.find((c) => c.op === 'check-runs-list')?.path, `/repos/objectstack-ai/objectstack/commits/${HEAD}/check-runs?check_name=Dogfood%20battery%20(opt-in)&filter=all&per_page=100&page=1`);
    const noCard = await land(pull({ body: 'A body naming nothing.\n\nClause-②: no\n', ref: 'feature/x' }));
    t('FLIPPED by ruling D (was FAIL CLOSED: "NO CARD — no closing keyword, no `Part of`, no dev branch"): the door reads no card, so a marked pull naming none lands on the lane\'s success', [noCard.exit, noCard.text.includes('② dogfood gate ✓')], [EXIT_OK, true], noCard.text.slice(-500));
    const fold = await land(pull({ body: 'Fixes #8\nFixes #9\n\nClause-②: no\nMetadata-protocol: none\n' }));
    t('FLIPPED by ruling D (was: a fold\'s tie read on every tied card): a `!` fold with two `Fixes` lines is judged on its ONE head like any pull — no thread of either card is read', [fold.exit, fold.fake.calls.filter((c) => /\/issues\/[89]\//u.test(c.path)).length], [EXIT_OK, 0], fold.text.slice(-500));

    // ⭐ Seat order 1: a success ON THE HEAD, any such run, never the newest of the name.
    const skippedThenSuccess = await land(pull({ runs: { [HEAD]: [SKIPPED(1), SKIPPED(2), SUCCESS] } }));
    const successThenSkipped = await land(pull({ runs: { [HEAD]: [SUCCESS, SKIPPED(1), SKIPPED(2)] } }));
    t('⭐ PASSES: skipped, skipped, then success on ONE sha — unrelated label events published the skips; the success is the proof, wherever it sits in the listing', [skippedThenSuccess.exit, successThenSkipped.exit, skippedThenSuccess.text.includes('3 run(s) of that name on the head: skipped ×2, success ×1'), successThenSkipped.sent[0]?.actions.map((a) => a.op)], [EXIT_OK, EXIT_OK, true, LANDED], skippedThenSuccess.text.slice(-600));
    const olderSha = await land(pull({ runs: { [BELOW]: [SUCCESS, run('success', { id: 9002, sha: BELOW })] }, commits: { [HEAD]: [BELOW] } }));
    t('⭐ REFUSED: a success only on an OLDER sha — the head carries none, and the check runs of another commit are never read', [...refused(olderSha), olderSha.text.includes('why: no check run named'), olderSha.text.includes(CLEAR), olderSha.fake.calls.filter((c) => c.op === 'check-runs-list').map((c) => c.path.includes(`/commits/${HEAD}/`))], [...REFUSED, true, true, [true]], olderSha.text.slice(-600));
    const mergedMain = await land(pull({ runs: { [BELOW]: [run('success', { sha: BELOW })] }, commits: { [HEAD]: [BELOW, MAIN_SIDE] } }));
    t('⭐ FLIPPED by ruling D (was PASSES: "a `!` title whose battery ran one merge of main below the head"): a success one merge of main BELOW the head now REFUSES — the lane proves a head, and a push owes a new run; no commit is walked', [...refused(mergedMain), opsOf(mergedMain).includes('commit-read')], [...REFUSED, false], mergedMain.text.slice(-600));
    const onlySkipped = await land(pull({ runs: { [HEAD]: [SKIPPED(1), SKIPPED(2)] } }));
    t('⭐ REFUSED: only `skipped` runs on the head (the label was never on it) — the refusal counts them and says to add the label and wait', [...refused(onlySkipped), onlySkipped.text.includes(`none of the 2 check run(s) named \`${DOGFOOD_LANE_CHECK}\` on head \`${HEAD}\` concluded \`success\` (skipped ×2)`), onlySkipped.text.includes(CLEAR)], [...REFUSED, true, true], onlySkipped.text.slice(-600));
    for (const [name, rows, tally] of [['a FAILED run', [run('failure')], 'failure ×1'], ['a CANCELLED run (a newer push superseded it)', [run('cancelled')], 'cancelled ×1'], ['a run still IN PROGRESS', [run(null, { status: 'in_progress' })], 'in_progress ×1'], ['a failure NEWER than a skip', [run('failure'), SKIPPED(1)], 'failure ×1, skipped ×1']]) {
      const r = await land(pull({ runs: { [HEAD]: rows } }));
      t(`⛔ REFUSED: ${name} on the head is not a proof — exit 2, zero sends, its tally printed`, [...refused(r), r.text.includes(`(${tally})`)], [...REFUSED, true], r.text.slice(-500));
    }
    const rerun = await land(pull({ runs: { [HEAD]: [run('failure', { id: 9003 }), SUCCESS] } }));
    t('…while a failed attempt beside a success on the same head passes: any success on the head is the proof (a re-run of the red shards)', [rerun.exit, rerun.text.includes('failure ×1, success ×1')], [EXIT_OK, true], rerun.text.slice(-500));
    const narrowLane = await land(pull({ title: 'fix(pm): narrowing fixture', body: 'Fixes #8\n\nClause-②: no (narrowing)\nMetadata-protocol: narrowed\n' }));
    const narrowNone = await land(pull({ title: 'fix(pm): narrowing fixture', body: 'Fixes #8\n\nClause-②: no (narrowing)\nMetadata-protocol: narrowed\n', runs: {} }));
    t('a `(narrowing)` arm is judged the same way, both ways: a lane success on the head lands it, none refuses it and names the arm', [narrowLane.exit, ...refused(narrowNone), narrowNone.text.includes('`(narrowing)` arm')], [EXIT_OK, ...REFUSED, true], narrowNone.text.slice(-600));

    const kindNone = await land(pull({ title: 'fix(pm): narrowing fixture', body: 'Fixes #8\n\nClause-②: no\nMetadata-protocol: narrowed\n', runs: {} }));
    const lowerNone = await land(pull({ title: 'fix(pm): narrowing fixture', body: 'Fixes #8\n\nClause-②: no\nClause-②: no (narrowing)\nMetadata-protocol: none\n', runs: {} }));
    const lowerLane = await land(pull({ title: 'fix(pm): narrowing fixture', body: 'Fixes #8\n\nClause-②: no\nClause-②: no (narrowing)\nMetadata-protocol: none\n' }));
    t('⭐ every narrowing the BODY declares is judged the same way — a narrowed kind beside a bare clause line, an arm on a second clause line: no lane success refuses and names the line, a success lands',
      [...refused(kindNone), kindNone.text.includes('marker: the narrowed kind on the body\'s line Metadata-protocol: narrowed'), ...refused(lowerNone), lowerNone.text.includes('marker: a narrowing on the body\'s further `Clause-②:` line Clause-②: no (narrowing)'), lowerLane.exit],
      [...REFUSED, true, ...REFUSED, true, EXIT_OK], lowerNone.text.slice(-600));

    // ⭐ Seat order 2: a pull may not certify itself with a lane it edits.
    const selfCert = await land(pull({ files: [{ filename: 'scripts/pm/fixture.mjs', status: 'modified' }, LANE_FILE] }));
    t('⭐ REFUSED: a marked pull whose file list changes the lane\'s workflow, EVEN WITH a success on its head — exit 2, zero sends; the refusal names the file and says the lane change lands on its own', [...refused(selfCert), selfCert.text.includes(`why: this pull changes \`${DOGFOOD_LANE_WORKFLOW}\` (modified: \`${DOGFOOD_LANE_WORKFLOW}\`)`), selfCert.text.includes('a pull may not certify itself with a lane it edits'), selfCert.text.includes(`to clear: land the change to \`${DOGFOOD_LANE_WORKFLOW}\` on its own`)], [...REFUSED, true, true, true], selfCert.text.slice(-800));
    t('…and it is refused BEFORE the check runs are read: a run of its own edit is not asked for', opsOf(selfCert), ['card-read', 'pull-read', 'pull-files-list']);
    const renamedAway = await land(pull({ files: [{ filename: '.github/workflows/renamed.yml', previous_filename: DOGFOOD_LANE_WORKFLOW, status: 'renamed' }] }));
    const added = await land(pull({ files: [{ filename: DOGFOOD_LANE_WORKFLOW, status: 'added' }] }));
    const removed = await land(pull({ files: [{ filename: DOGFOOD_LANE_WORKFLOW, status: 'removed' }] }));
    t('⛔ …renaming the workflow away, adding it and removing it are changes too, each named by its status', [renamedAway, added, removed].map((r) => [r.exit, r.sent.length]).concat([[renamedAway.text.includes('renamed: `.github/workflows/renamed.yml`'), added.text.includes(`added: \`${DOGFOOD_LANE_WORKFLOW}\``), removed.text.includes(`removed: \`${DOGFOOD_LANE_WORKFLOW}\``)]]), [[EXIT_USAGE, 0], [EXIT_USAGE, 0], [EXIT_USAGE, 0], [true, true, true]], renamedAway.text.slice(-500));
    const pageTwo = await land(pull({ files: [...Array.from({ length: 120 }, (_, i) => ({ filename: `packages/x/src/f${i}.ts`, status: 'modified' })), LANE_FILE] }));
    t('⭐ …the lane\'s workflow on the SECOND page of a long file list is still seen: two pages read, refused', [...refused(pageTwo), pageTwo.fake.calls.filter((c) => c.op === 'pull-files-list').length, pageTwo.text.includes('a pull may not certify itself')], [...REFUSED, 2, true], pageTwo.text.slice(-500));
    const otherWorkflow = await land(pull({ files: [{ filename: '.github/workflows/ci.yml', status: 'modified' }] }));
    t('…a marked pull editing ANOTHER workflow is not self-certifying: it lands on the lane\'s success (its tier is the queue guard\'s question, not this gate\'s)', otherWorkflow.exit, EXIT_OK, otherWorkflow.text.slice(-500));
    const laneOwnPull = await land(pull({ title: 'ci: a lane fixture', files: [LANE_FILE], runs: {} }));
    t('⭐ NOT JUDGED: an UNMARKED pull that edits the lane is the "lands on its own" pull — no gate read at all, so the lane can still be changed', [laneOwnPull.exit, laneOwnPull.text.includes('not judged'), opsOf(laneOwnPull)], [EXIT_OK, true, ['card-read', 'card-read', 'comments-list', 'pull-read']], laneOwnPull.text.slice(-500));

    // Not judged: no marker, or a repository with no battery.
    const plain = await land(pull({ title: 'fix(pm): an ordinary fixture', runs: {} }));
    t('⭐ NOT JUDGED: no `!` and no narrowing declared on the body lands as before — with no lane check anywhere — and no gate read at all', [plain.exit, plain.text.includes('② dogfood gate — not judged: no `!` in the title and no narrowing declared on the body'), opsOf(plain)], [EXIT_OK, true, ['card-read', 'card-read', 'comments-list', 'pull-read']]);
    const widening = await land(pull({ title: 'feat(pm): a widening fixture', body: 'Fixes #8\n\nClause-②: yes (widening)\n', runs: {} }));
    t('…a `(widening)` arm is not a marker either', [widening.exit, widening.text.includes('not judged')], [EXIT_OK, true]);
    const absent = await land(pull({ title: 'fix(pm): no declaration', body: 'Fixes #8\n\nNo declaration line at all.\n', runs: {} }));
    t('an ABSENT `Clause-②:` line on an unmarked title is not judged — as Check Changeset reads it', [absent.exit, absent.text.includes('not judged')], [EXIT_OK, true]);
    t('the battery repositories: objectstack (any case) carries one; cloud, hotcrm and gallery do not; a value that is no `owner/name` is judged — fail-closed',
      ['objectstack-ai/objectstack', ' ObjectStack-AI/ObjectStack ', 'objectstack-ai/cloud', 'objectstack-ai/hotcrm', 'objectstack-ai/gallery', '', null, undefined, 'objectstack', 'a/b/c', 'a /b'].map(repoCarriesDogfoodBattery),
      [true, true, false, false, false, true, true, true, true, true, true]);
    const gateCalls = [];
    const cloudGate = await landDogfoodGate({ repo: 'objectstack-ai/cloud', issue: 7, card: { title: 'fix(svc)!: x', body: 'Clause-②: no (narrowing)' }, doCall: async (...a) => { gateCalls.push(a); return { verdict: 'failed', status: 500, call: a[0] }; } });
    t('⭐ the gate on a cloud pull carrying both markers: not judged, `noBattery`, and ZERO reads', [cloudGate, gateCalls.length], [{ judged: false, noBattery: true }, 0]);
    const NARROW = { title: 'fix(service-cloud): a narrowing fixture', body: 'Fixes #8\n\nClause-②: no (narrowing)\nMetadata-protocol: none\n', runs: {} };
    const cloudArgv = ['--repo', 'objectstack-ai/cloud', ...landArgv.slice(2)];
    const cloud = await driveOffline(cloudArgv, pull(NARROW), { route, relay: 'success', files, now: NOW });
    t('⭐ NOT JUDGED: a cloud pull with a `(narrowing)` arm and no lane check lands — ONE dispatch, comment → pr_ready → automerge_enable, exit 0, no gate read, and the ✓ line names the repository',
      [cloud.exit, cloud.sent[0]?.actions.map((a) => a.op), cloud.fake.board.draft, cloud.text.includes('② dogfood gate ✓ — not judged: objectstack-ai/cloud has no dogfood battery (only objectstack-ai/objectstack carries one)'), cloud.text.includes('REFUSED'), opsOf(cloud)],
      [EXIT_OK, LANDED, false, true, false, ['card-read', 'card-read', 'comments-list', 'pull-read']], cloud.text.slice(-700));
    const cloudBang = await driveOffline(cloudArgv, pull({ ...NARROW, title: 'fix(service-cloud)!: a breaking fixture' }), { route, relay: 'success', files, now: NOW });
    t('…and a cloud `!` title with the same arm lands the same way', [cloudBang.exit, cloudBang.text.includes('not judged: objectstack-ai/cloud has no dogfood battery')], [EXIT_OK, true], cloudBang.text.slice(-600));
    const osNarrow = await land(pull(NARROW));
    t('⭐ REFUSED: the SAME `(narrowing)` pull with no lane check in objectstack still refuses — exit 2, zero sends, nothing written', [...refused(osNarrow), osNarrow.text.includes('why: no check run named'), osNarrow.text.includes('has no dogfood battery')], [...REFUSED, true, false], osNarrow.text.slice(-600));

    // FAIL CLOSED — every case NOT MEASURED is a refusal.
    // Each case: its board, and the fragment of the `why` only its own branch prints — so a branch ablated away
    // cannot hide behind a later refusal that happens to fire too. Every board here CARRIES a success on its head,
    // so none of these refusals is the missing-proof one.
    const full = (n, make) => Array.from({ length: n }, (_, i) => make(i));
    const cases = {
      'an UNREADABLE title': [pull({ title: '' }), 'its title did not read'],
      'a MALFORMED `Clause-②:` line on an unmarked title': [pull({ title: 'fix: x', body: 'Fixes #8\n\nClause-②: maybe\n' }), 'reads malformed'],
      'a NEAR-MISS `Clause-②:` line on an unmarked title': [pull({ title: 'fix: x', body: 'Fixes #8\n\nClause-2: no (narrowing)\n' }), 'reads as a near miss (spelling)'],
      'an INLINE-KEY `Clause-②:` near miss on an unmarked title': [pull({ title: 'fix: x', body: 'Fixes #8\n\nThe claim says Clause-②: no (narrowing) here.\n' }), 'reads as a near miss (inline-key)'],
      'a pull that does not read': [{ ...pull(), hooks: { 'pull-read': [{ status: 404 }] } }, 'the pull did not read', EXIT_PREREQUISITE],
      'a pull read with no full head sha': [pull({ head: 'abc' }), 'no full head sha'],
      'a pull read with no `changed_files` count': [pull({ changedFiles: false }), 'carries no `changed_files` count'],
      'a file list that does not read': [{ ...pull(), hooks: { 'pull-files-list': [{ status: 502 }] } }, "the pull's file list did not read", EXIT_PREREQUISITE],
      'a file list page that answers no list': [{ ...pull(), hooks: { 'pull-files-list': [{ status: 200, json: { message: 'not a list' } }] } }, "the pull's file list answered no list on page 1"],
      'a TRUNCATED file list (the pull declares more files than the listing holds)': [pull({ changedFiles: 3001 }), "the pull's file list read 1 of its 3001 changed file(s) — a TRUNCATED listing"],
      'check runs that do not read': [{ ...pull(), hooks: { 'check-runs-list': [{ status: 502 }] } }, `the check runs on head \`${HEAD}\` did not read`, EXIT_PREREQUISITE],
      'a RATE-LIMITED check-runs read': [{ ...pull(), hooks: { 'check-runs-list': [{ status: 403, rateRemaining: 0, json: { message: 'API rate limit exceeded' } }] } }, 'ratelimit) — NOT MEASURED', EXIT_PREREQUISITE],
      'a check-runs page that answers no list': [{ ...pull(), hooks: { 'check-runs-list': [{ status: 200, json: { message: 'not a list' } }] } }, 'answered no list on page 1'],
      'a TRUNCATED check-run listing with no success in what was read': [pull({ runs: { [HEAD]: [...full(DOGFOOD_LANE_CHECK_PAGE_CAP * 100, (i) => SKIPPED(i + 1)), SUCCESS] } }), `still full after ${DOGFOOD_LANE_CHECK_PAGE_CAP} pages of 100 (TRUNCATED)`],
    };
    for (const [name, [board, why, exit = EXIT_USAGE]] of Object.entries(cases)) {
      const r = await land(board);
      t(`⛔ FAIL CLOSED: ${name} refuses — exit ${exit} (${exit === EXIT_USAGE ? 'judged' : 'a read the platform did not answer'}), zero sends, nothing written, its own reason printed`, [...refused(r), r.text.includes(why)], [exit, 0, [], true, true], r.text.slice(-500));
    }
    const capRun = await land(cases['a TRUNCATED check-run listing with no success in what was read'][0]);
    t('…the truncated check-run listing read exactly the page cap and stopped', capRun.fake.calls.filter((c) => c.op === 'check-runs-list').length, DOGFOOD_LANE_CHECK_PAGE_CAP);
    const secondPage = await land(pull({ runs: { [HEAD]: [...full(100, (i) => SKIPPED(i + 1)), SUCCESS] } }));
    t('⭐ …while a success on the SECOND page, behind a hundred skipped runs, passes: the listing is read until a success or its end', [secondPage.exit, secondPage.fake.calls.filter((c) => c.op === 'check-runs-list').length, secondPage.text.includes('skipped ×100, success ×1')], [EXIT_OK, 2, true], secondPage.text.slice(-500));
    const firstPage = await land(pull({ runs: { [HEAD]: [SUCCESS, ...full(150, (i) => SKIPPED(i + 1))] } }));
    t('…and a success on the first full page stops the read there: the later pages cannot take it back', [firstPage.exit, firstPage.fake.calls.filter((c) => c.op === 'check-runs-list').length], [EXIT_OK, 1]);
    const unreadClear = await land(cases['check runs that do not read'][0]);
    t('…a read the platform did not answer still names what clears a missing proof, so exit 3 is not a dead end', [unreadClear.exit, unreadClear.text.includes('② PREREQUISITE NOT MET'), unreadClear.text.includes(`add the label \`${DOGFOOD_LANE_LABEL}\``)], [EXIT_PREREQUISITE, true, true], unreadClear.text.slice(-500));
    const longTitle = await land(pull({ title: `fix(pm)!: ${'x'.repeat(400)}`, runs: {} }));
    t('…a long title is quoted capped at quoteLine\'s cap, with its ellipsis', [longTitle.exit, longTitle.text.includes(`title: "fix(pm)!: ${'x'.repeat(LAND_TITLE_QUOTE_CAP - 10)}…"`), longTitle.text.includes('x'.repeat(LAND_TITLE_QUOTE_CAP))], [EXIT_USAGE, true, false]);

    // ↔ the rules text names this gate where `--land` is taught, and the gate's rule path is still the file that holds the rule.
    const landingText = readFileSync(new URL('.claude/skills/pm-dispatch/references/landing-operations.md', REPO_ROOT), 'utf8');
    const gateLine = landingText.split('\n').find((l) => l.includes('`--land`') && l.includes('`(narrowing)`')) ?? '';
    const ruleText = readFileSync(new URL(LAND_DOGFOOD_RULE_PATH, REPO_ROOT), 'utf8');
    const ruleLine = ruleText.split('\n').find((l) => l.includes('dogfood') && l.includes('`!`') && l.includes('`(narrowing)`')) ?? '';
    const TYPED_KEY = ['dogfood', 'battery'].join('_');
    t('↔ both ends name the same rule, one line each: landing-operations.md\'s `--land` line carries `!`, `(narrowing)`, dogfood and the lane\'s label, and the gate\'s rule path (os-dev.md) has ONE line carrying dogfood, `!`, `(narrowing)` and that label together',
      [gateLine.includes('`!`'), gateLine.includes('dogfood'), gateLine.includes(`\`${DOGFOOD_LANE_LABEL}\``), LAND_DOGFOOD_RULE_PATH, ruleLine.includes(`\`${DOGFOOD_LANE_LABEL}\``)],
      [true, true, true, '.claude/agents/os-dev.md', true], `rule line: ${JSON.stringify(ruleLine)} · gate line: ${JSON.stringify(gateLine)}`);
    t('⭐ FLIPPED by ruling D (was: the report template carries the typed key the door reads): os-dev.md carries the typed key NOWHERE — neither in its rules nor in its report template — and no `pnpm --filter @objectstack/dogfood test` order to a dev',
      [ruleText.includes(TYPED_KEY), ruleText.includes('pnpm --filter @objectstack/dogfood test')], [false, false]);
    t('↔ the label a refusal tells a seat to add is one `ensure-pm-labels.sh` creates', readFileSync(new URL('scripts/pm/ensure-pm-labels.sh', REPO_ROOT), 'utf8').includes(`gh label create ${DOGFOOD_LANE_LABEL} `), true);

    // Ordering and shape.
    const early = await land(pull({ runs: {} }));
    t('the gate refuses BEFORE the comment is judged and before any send — the comment file is never even read', [early.exit, early.sent.length, early.text.includes('② comment —')], [EXIT_USAGE, 0, false]);
    const own = readFileSync(SELF_PATH, 'utf8');
    const foldSource = own.slice(own.indexOf('async function foldStroke('), own.indexOf('export async function runRelease('));
    const gateSource = own.slice(own.indexOf('export async function landDogfoodGate('), own.indexOf('export function landDogfoodRefusal('));
    t('structural: in the fold the gate runs before judgeBody, and it CALLS the lane\'s reader — ⛔ no report, comment thread or commit is read in the gate',
      [foldSource.indexOf('landDogfoodGate(') > 0 && foldSource.indexOf('landDogfoodGate(') < foldSource.indexOf('judgeBody('), /readDogfoodLane\(\{ repo, issue, pull: pull\.json, doCall \}\)/u.test(gateSource), /comments-list|commit-read|os-dev-report|latestMarkedComment/u.test(gateSource)],
      [true, true, false]);
  }

  // ── the real transport ───────────────────────────────────────────────────
  battery(LAND_APPROVAL_BATTERY);
  {
    const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const route = { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION };
    const VERDICT_FILE = '/tmp/self-test/verdict.md';
    const VERDICT = `domain:skills#2 · os-justin · ${SESSION}\nVerdict: ACCEPT at {{NOW}} — the landing rides this stroke.\n`;
    const at = Date.UTC(2026, 10, 8, 15, 0, 0);
    const argv = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--comment-file', VERDICT_FILE, '--land'];
    const H_SLICE = [{ id: 'claude-tree', glob: '.claude/**', tier: GOVERNED_TIER_H, files: ['.claude/skills/pm-dispatch/SKILL.md'] }];
    const tierOf = (json) => async () => ({ exit: json.governed ? 3 : 0, json, detail: '' });
    const TIER_H = tierOf({ repo: 'objectstack', governed: true, tier: GOVERNED_TIER_H, matched: H_SLICE });
    const TIER_S = tierOf({ repo: 'objectstack', governed: true, tier: GOVERNED_TIER_S, matched: [{ ...H_SLICE[0], tier: GOVERNED_TIER_S }] });
    const pull = (over = {}) => ({ kind: 'pull', labels: ['domain:skills'], serverNow: at, ...over });
    const land = (board, extra = {}) => driveOffline(argv, board, { route, relay: 'success', files: { [VERDICT_FILE]: VERDICT }, now: () => new Date(at), ...extra });
    const review = (login, state, id = 1) => ({ id, user: { login }, state, commit_id: 'a'.repeat(40), submitted_at: '2026-11-08T14:30:00Z' });
    const opsOf = (run) => run.sent[0]?.actions.map((a) => a.op) ?? null;
    const readsOf = (run) => run.fake.calls.filter((c) => c.method === 'GET').map((c) => c.op);
    const writesOf = (run) => run.fake.calls.filter((c) => c.method !== 'GET').length;
    const APPROVER = GOVERNED_APPROVERS[0];

    // The refusal the gate exists for.
    const bare = await land(pull({ draft: false }), { tierReading: TIER_H });
    t('⭐ Tier H, READY, no review and no enqueue on record: REFUSED at step ② with zero writes — nothing sent, nothing armed, exit 2', [bare.exit, bare.sent.length, writesOf(bare), bare.fake.board.autoMerge, bare.text.includes('--land REFUSED by the Tier H approval gate'), bare.text.includes('NOTHING WAS WRITTEN')], [EXIT_USAGE, 0, 0, null, true, true], bare.text.slice(-700));
    t('…the refusal names the tier slice, both absent records and the way out: --handoff once both suites are green, the landing after the approval', [bare.text.includes('Tier H (`.claude/**`×1)'), bare.text.includes('no authorized approval is on record (0 review(s) read)'), bare.text.includes('no authorized enqueue stands'), bare.text.includes('label-write.mjs --handoff'), bare.res.landApproval?.ok], [true, true, true, true, false]);
    t('…and it read the reviews, then the timeline, before any send: the comment is not even judged', [readsOf(bare).includes('reviews-list'), bare.fake.calls.filter((c) => c.path.includes('/issues/7/timeline?')).length, bare.text.includes('② comment —')], [true, 1, false]);
    const draftBare = await land(pull(), { tierReading: TIER_H });
    t('the same on a Tier H DRAFT: refused, zero writes, still a draft — ready is not this door\'s to open before the approval either', [draftBare.exit, draftBare.sent.length, draftBare.fake.board.draft], [EXIT_USAGE, 0, true]);
    const stranger = await land(pull({ draft: false, reviews: [review('someone-else', 'APPROVED')] }), { tierReading: TIER_H });
    t('an APPROVED by an account outside GOVERNED_APPROVERS is no approval: refused, the account named', [stranger.exit, stranger.sent.length, stranger.text.includes('approved only by `someone-else`, outside GOVERNED_APPROVERS')], [EXIT_USAGE, 0, true]);
    const dismissed = await land(pull({ draft: false, reviews: [review(APPROVER, 'APPROVED', 1), review(APPROVER, 'DISMISSED', 2)] }), { tierReading: TIER_H });
    t('an authorized approval later DISMISSED is no approval (the guard\'s latest-decisive reduction): refused', [dismissed.exit, dismissed.sent.length], [EXIT_USAGE, 0]);

    // The two records the queue guard admits the entry on.
    const approved = await land(pull({ draft: false, reviews: [review(APPROVER, 'APPROVED')] }), { tierReading: TIER_H });
    t('⭐ Tier H, READY, an authorized approval on record: the gate passes and the landing is `automerge_enable` ALONE — `pr_ready` is not sent on a ready pull', [approved.exit, opsOf(approved), approved.text.includes('② Tier H approval ✓'), approved.text.includes('an authorized approval is on record'), approved.text.includes('② pull already ready'), approved.text.includes('④ pull ✓ — draft false')], [EXIT_OK, ['comment', 'automerge_enable'], true, true, true, true], approved.text.slice(-700));
    t('…and the pull is armed, still ready', [approved.fake.board.draft, approved.fake.board.autoMerge?.merge_method], [false, 'squash']);
    const approvedDraft = await land(pull({ reviews: [review(APPROVER, 'APPROVED')] }), { tierReading: TIER_H });
    t('Tier H, approved, still a DRAFT (a pull handed over the old way): comment → pr_ready → automerge_enable, as before', [approvedDraft.exit, opsOf(approvedDraft), approvedDraft.fake.board.draft], [EXIT_OK, ['comment', 'pr_ready', 'automerge_enable'], false]);
    const standing = await land(pull({ draft: false, timeline: [{ event: 'added_to_merge_queue', actor: { login: APPROVER }, created_at: '2026-11-08T14:00:00Z' }] }), { tierReading: TIER_H });
    t('⭐ no review, and an earlier enqueue by an authorized account that nothing voids: the standing enqueue passes it, as the queue guard reads it', [standing.exit, opsOf(standing), standing.text.includes('an authorized enqueue stands')], [EXIT_OK, ['comment', 'automerge_enable'], true]);
    const voided = await land(pull({ draft: false, timeline: [{ event: 'added_to_merge_queue', actor: { login: APPROVER }, created_at: '2026-11-08T14:00:00Z' }, { event: 'reviewed', user: { login: APPROVER }, state: 'changes_requested', submitted_at: '2026-11-08T14:30:00Z' }] }), { tierReading: TIER_H });
    t('…and one voided by that account\'s later request for changes does not: refused, the reason quoted', [voided.exit, voided.sent.length, voided.text.includes('is voided by a later review')], [EXIT_USAGE, 0, true]);

    // FAIL CLOSED: an unread is exit 3, never a pass and never a judged refusal.
    const noTier = await land(pull({ draft: false }), { tierReading: async () => ({ exit: 1, json: null, detail: 'exit 1' }) });
    t('⭐ a tier reading that did not answer: PREREQUISITE, exit 3, zero writes — NOT MEASURED is never a pass', [noTier.exit, noTier.sent.length, writesOf(noTier), noTier.res.refusal, noTier.text.includes('NOT MEASURED')], [EXIT_PREREQUISITE, 0, 0, 'land-approval-unread', true]);
    const noReviews = await land(pull({ draft: false, hooks: { 'reviews-list': [{ status: 502 }] } }), { tierReading: TIER_H });
    t('Tier H and the reviews did not read: exit 3, zero writes', [noReviews.exit, noReviews.sent.length, noReviews.res.refusal], [EXIT_PREREQUISITE, 0, 'land-approval-unread']);
    const noTimeline = await land(pull({ draft: false, timelineStatus: 502 }), { tierReading: TIER_H });
    t('Tier H, no approval, and the timeline did not read: exit 3, zero writes', [noTimeline.exit, noTimeline.sent.length, noTimeline.res.refusal], [EXIT_PREREQUISITE, 0, 'land-approval-unread']);
    t('the tier state, pure: H is judged; not governed and Tier S are not; no object, no boolean `governed`, a governed tier that is neither letter are UNREAD', [
      landTierState({ json: { governed: true, tier: 'H', matched: H_SLICE } }).state,
      landTierState({ json: { governed: false, tier: null } }).state,
      landTierState({ json: { governed: true, tier: 'S' } }).state,
      landTierState({ json: null, detail: 'exit 1' }).state,
      landTierState({ json: { tier: 'H' } }).state,
      landTierState({ json: { governed: true, tier: null } }).state,
    ], ['H', 'other', 'other', 'unread', 'unread', 'unread']);

    // Off Tier H the gate asks nothing more.
    const tierS = await land(pull(), { tierReading: TIER_S });
    t('Tier S is not judged: no review and no timeline is read, the stroke goes whole', [tierS.exit, opsOf(tierS), readsOf(tierS).includes('reviews-list'), tierS.text.includes('② Tier H approval — not judged: the tier reading says Tier S')], [EXIT_OK, ['comment', 'pr_ready', 'automerge_enable'], false, true]);
    const plain = await land(pull());
    t('a pull the tier reading calls not governed is not judged either: a draft is readied and armed as before', [plain.exit, opsOf(plain), readsOf(plain).includes('reviews-list'), plain.text.includes('not judged: the tier reading says not governed')], [EXIT_OK, ['comment', 'pr_ready', 'automerge_enable'], false, true]);

    // A pull that is already ready: the stroke does not depend on what `pr_ready` answers there.
    const ready = await land(pull({ draft: false }));
    t('⭐ ANY pull that already reads ready on step ①: `pr_ready` is left out, `automerge_enable` alone lands it, exit 0', [ready.exit, opsOf(ready), ready.text.includes('② pull already ready — `pr_ready` is NOT sent'), ready.fake.board.autoMerge?.merge_method], [EXIT_OK, ['comment', 'automerge_enable'], true, 'squash']);
    t('…read off step ①\'s own answer: no pull read before the send', readsOf(ready).slice(0, readsOf(ready).indexOf('comments-list')).includes('pull-read'), false);
    const blind = await land(pull({ draft: false, cardDraft: false }));
    t('a step ① read that carries no `draft` reads the pull for it: still `automerge_enable` alone', [blind.exit, opsOf(blind), readsOf(blind).slice(0, 2)], [EXIT_OK, ['comment', 'automerge_enable'], ['card-read', 'pull-read']]);
    const blindDead = await land(pull({ draft: false, cardDraft: false, hooks: { 'pull-read': [{ status: 502 }] } }));
    t('…and when that read does not answer either: exit 3, zero writes — whether `pr_ready` belongs in the stroke is never guessed', [blindDead.exit, blindDead.sent.length, blindDead.res.refusal], [EXIT_PREREQUISITE, 0, 'land-ready-unread']);
    t('the stroke, pure: `ready` drops `pr_ready` and nothing else; without `land` neither op is there', [
      foldActions({ issue: 7, body: 'b', labels: { addCalls: [], removeCalls: [] }, assignees: { addCalls: [], removeCalls: [] }, land: true, ready: true }).map((a) => a.op),
      foldActions({ issue: 7, body: 'b', labels: { addCalls: [], removeCalls: [] }, assignees: { addCalls: [], removeCalls: [] }, land: true }).map((a) => a.op),
      foldActions({ issue: 7, body: 'b', labels: { addCalls: [], removeCalls: [] }, assignees: { addCalls: [], removeCalls: [] }, ready: true }).map((a) => a.op),
    ], [['comment', 'automerge_enable'], ['comment', 'pr_ready', 'automerge_enable'], ['comment']]);

    // The module's own gate, driven directly: the order of its reads and the verdicts it is handed.
    const asked = [];
    const direct = await landApprovalGate({
      repo: 'o/r',
      issue: 7,
      tierReading: async () => { asked.push('tier'); return { exit: 3, json: { governed: true, tier: 'H', matched: H_SLICE }, detail: '' }; },
      readReviews: async () => { asked.push('reviews'); return { rows: [] }; },
      readTimeline: async () => { asked.push('timeline'); return { rows: [] }; },
      approvalVerdict: authorizedApprovalVerdict,
      standingVerdict: standingEnqueueFromTimeline,
    });
    t('the gate reads tier → reviews → timeline, each only when the one before did not settle it, and hands the guard\'s own two verdicts the rows', [asked, direct.judged, direct.ok, landApprovalRefusal(direct).includes(LAND_APPROVAL_RULE_PATH)], [['tier', 'reviews', 'timeline'], true, false, true]);
    const short = [];
    await landApprovalGate({ repo: 'o/r', issue: 7, tierReading: async () => { short.push('tier'); return { exit: 3, json: { governed: true, tier: 'H' }, detail: '' }; }, readReviews: async () => { short.push('reviews'); return { rows: [review(APPROVER, 'APPROVED')] }; }, readTimeline: async () => { short.push('timeline'); return { rows: [] }; }, approvalVerdict: authorizedApprovalVerdict, standingVerdict: standingEnqueueFromTimeline });
    t('…an approval on the reviews settles it: the timeline is not read', short, ['tier', 'reviews']);
  }

  battery(REAL_TRANSPORT_BATTERY);
  {
    const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const route = { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION };
    const SIG = `domain:skills#2 · os-justin · ${SESSION}`;
    const CLAIM_FILE = '/tmp/self-test/claim.md';
    const CLAIM = `${SIG}\nClaim: PM loop round 1 · {{NOW}}\nSession: \`${SESSION}\`\nBranch: \`claude/issue-7-fold\`\nSeat: \`domain:skills#2\`\nFile surface: \`scripts/pm/label-write.mjs\` (stop on breach; explain in the report)\nClause-②: no\nContainer & model: \`S\`, \`mode:subagent\`, \`model: opus\`, \`effort: medium\`\n`;
    const at = Date.UTC(2026, 10, 8, 15, 0, 0);
    const claimArgv = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'pm:dispatched', '--remove', 'pm:queue', '--assign', 'dev', '--comment-file', CLAIM_FILE];
    const board = fakeBoard({ labels: ['pm:queue', 'domain:skills'], assignees: [], serverNow: at });
    const wire = realTransport(board.board);
    const out = [];
    let fold;
    try {
      const parsed = parseOptions(claimArgv);
      fold = await runLabelWrite(parsed.options, { call: board.call, log: (l) => out.push(l), route, send: wire.send, readText: () => CLAIM, now: () => new Date(at) });
    } finally {
      wire.cleanup();
    }
    const text = out.join('\n');
    t('⭐ a FOLD through the real sendFleetWrite SETTLES: its read-back of the comment completes, ONE dispatch, exit 0', [fold.relay?.state, fold.exit, wire.sent.length], ['success', EXIT_OK, 1], text.slice(-600));
    t('…and label-write\'s own ④ lines print after it, the comment found by its stored bytes', ['④ labels ✓', '④ assignees ✓', '④ comment ✓', '④ MATCHES'].map((l) => text.includes(l)), [true, true, true, true]);

    const releaseBoard = fakeBoard(silentCard(13));
    const releaseWire = realTransport(releaseBoard.board);
    let rel;
    try {
      rel = await driveRelease(RELEASE_ARGV, silentCard(13), { send: releaseWire.send, board: releaseBoard });
    } finally {
      releaseWire.cleanup();
    }
    t('⭐ a RELEASE through the real sendFleetWrite SETTLES too: ONE dispatch, exit 0', [rel.res?.relay?.state, rel.exit, releaseWire.sent.length], ['success', EXIT_OK, 1], rel.text.slice(-600));
    const own = readFileSync(SELF_PATH, 'utf8');
    const sends = own.match(/\bsend\(packed\.payload, \{[^}]*\}/gu) ?? [];
    t('structural: every send from this file hands sendFleetWrite the read-back judge, so it never imports one under this file\'s top-level await', [sends.length, sends.every((call) => call.includes('judge: readBackJudge()'))], [3, true]);
    t('…and its ④ read-back prints after it, the release comment found by its stored bytes', [rel.text.includes('④ MATCHES — released'), rel.res?.comment === releaseBoard.board.comments.at(-1)?.id], [true, true], rel.text.slice(-600));
  }

  // ── the open ask ─────────────────────────────────────────────────────────
  battery(OPEN_ASK_BATTERY);
  {
    // The measured case: an execution card under a topic whose body asks the maintainer to confirm.
    const TOPIC_URL = 'https://api.github.com/repos/objectstack-ai/objectstack/issues/40244';
    const topic = (extra = {}) => ({ number: 40244, state: 'open', html_url: 'https://github.com/objectstack-ai/objectstack/issues/40244', labels: [{ name: 'pm:epic' }, { name: 'area:ai' }], body: '与原约定不同的一点:本专题让旁白在步骤里可见,请维护者在评审时确认。', ...extra });
    const RULING = { id: 7511929181, user: { login: RELAY_COMMENT_AUTHOR }, created_at: '2026-12-08T09:10:34Z', updated_at: '2026-12-08T09:10:34Z', body: 'triage@os-example · os-example · session_01EXAMPLE0000000000000000\n\n## Ruling: A\n\n> 选过了,就是 A' };
    const under = (extra = {}) => ({ number: 40245, labels: ['priority:p2', 'area:ai'], assignees: ['os-example'], body: 'Part of the topic.', parentIssueUrl: TOPIC_URL, issues: { 40244: topic() }, cards: { 40244: [] }, ...extra });
    const ARGV = ['--repo', 'objectstack-ai/objectstack', '--issue', '40245'];
    const writes = (run) => run.fake.calls.filter((c) => c.method !== 'GET').length;
    const refused = await driveOffline([...ARGV, '--add', 'pm:dispatched'], under());
    t('⭐ `pm:dispatched` on an assigned card whose parent topic asks, with no ruling on record, is REFUSED at step ② — exit 2, zero writes', [refused.exit, refused.res.stoppedAt, writes(refused), refused.text.includes('⛔ NOTHING WAS WRITTEN.')], [EXIT_USAGE, 2, 0, true]);
    t('⭐ …naming `pm:blocked` with its `Blocked-by:` line as the legal route, quoting the ask and the rule and where it lives', ['`pm:blocked`', '`Blocked-by: #N`', '请维护者在评审时确认', ASK_RULE_PATH, ASK_RULE_PHRASES[1], 'whether or not it is assigned or claimed'].filter((x) => !refused.text.includes(x)), []);
    t('…on two reads beyond step ①: the parent topic, then its thread', refused.fake.calls.map((c) => c.path.replace('/repos/objectstack-ai/objectstack', '')), ['/issues/40245', '/issues/40244', '/issues/40244/comments?per_page=100&page=1']);
    const blocked = await driveOffline([...ARGV, '--add', 'pm:blocked', '--clear-assignees'], under());
    t('⭐ the legal route lands: `pm:blocked` with the assignee cleared is not asked, reads nothing more, and matches on read-back', [blocked.exit, blocked.fake.board.labels.includes('pm:blocked'), blocked.fake.board.assignees, blocked.fake.calls.some((c) => c.path.includes('/issues/40244'))], [EXIT_OK, true, [], false]);
    const ruled = await driveOffline([...ARGV, '--add', 'pm:dispatched'], under({ cards: { 40244: [RULING] } }));
    t('⭐ once the ruling is recorded on the topic by the fleet, the same write lands', [ruled.exit, ruled.fake.board.labels.includes('pm:dispatched'), ruled.text.includes('② ask — no open ask')], [EXIT_OK, true, true]);
    const stranger = await driveOffline([...ARGV, '--add', 'pm:dispatched'], under({ cards: { 40244: [{ ...RULING, user: { login: 'someone-else' } }] } }));
    t('⛔ a `Ruling` comment from an account the record leg does not trust answers nothing: still refused', [stranger.exit, writes(stranger)], [EXIT_USAGE, 0]);
    const boxed = await driveOffline([...ARGV, '--add', 'pm:dispatched'], under({ issues: { 40244: topic({ labels: [{ name: 'pm:epic' }, { name: 'needs-user-decision' }], body: 'A topic whose body asks nothing.' }) } }));
    t('⭐ a parent topic in the decision box with no ruling holds the card with no phrase in its body at all', [boxed.exit, boxed.text.includes('is in the decision box (`needs-user-decision`)')], [EXIT_USAGE, true]);
    const ownAsk = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'pm:dispatched', '--remove', 'pm:queue', '--assign', 'os-example'], { labels: ['pm:queue', 'priority:p2'], body: '## Proposed (needs the maintainer\'s pick of values)\n\n`rotationInterval` 90 days.' });
    t('⭐ a card whose OWN body asks is refused too — the claim that would dispatch it', [ownAsk.exit, writes(ownAsk), ownAsk.text.includes('own body asks the maintainer')], [EXIT_USAGE, 0, true]);
    const mention = await driveOffline(['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--add', 'pm:dispatched', '--remove', 'pm:queue', '--assign', 'os-example'], { labels: ['pm:queue', 'priority:p2'], body: 'The sweep flags 「请维护者…确认」 and "please confirm" while no `needs-user-decision` is on the card.' });
    t('control: a card that only MENTIONS such phrases is dispatched, on no read beyond step ①', [mention.exit, mention.fake.board.labels.includes('pm:dispatched'), mention.fake.calls.filter((c) => c.method === 'GET' && !c.path.endsWith('/issues/7')).length], [EXIT_OK, true, 0]);
    const unread = await driveOffline([...ARGV, '--add', 'pm:dispatched'], under({ cards: {} }));
    t('⛔ a thread that cannot be read shows no ruling: refused, never passed', [unread.exit, unread.text.includes('its thread could not be read')], [EXIT_USAGE, true]);
    const regrade = await driveOffline([...ARGV, '--add', 'priority:p1', '--remove', 'priority:p2'], under({ labels: ['pm:dispatched', 'priority:p2', 'area:ai'] }));
    t('a write that leaves `pm:dispatched` where it was (a regrade) is not asked: the parent is never read', [regrade.exit, regrade.fake.calls.some((c) => c.path.includes('/issues/40244'))], [EXIT_OK, false]);
    const CLAIM = '/tmp/self-test/claim-ask.md';
    const foldedRun = await driveOffline([...ARGV, '--add', 'pm:dispatched', '--comment-file', CLAIM], under(), { files: { [CLAIM]: 'repo:objectstack@os-example · os-example · session_01EXAMPLE0000000000000000\n\nClaim: PM loop round 1\nRuling-ref: 「选过了,就是 A」 — the maintainer, the triage thread, 2026-12-08\n' } });
    t('a claim folded with a `Ruling-ref:` line quoting the answer is not refused by the hold, and the parent is not read', [foldedRun.text.includes('② ask — the folded comment carries a `Ruling-ref:` line'), foldedRun.text.includes('while an ask to the maintainer is open'), foldedRun.fake.calls.some((c) => c.path.includes('/issues/40244'))], [true, false, false]);
    t('⛔ …while a grade mark, `Ruling-ref: priority:pN`, cites no answer to the ask', [foldedAskRuling('sig\nRuling-ref: priority:p1 — the maintainer, 2026-12-08: 「这些都是 p1」'), foldedAskRuling('sig\nRuling-ref: 「就是 A」 — the maintainer, 2026-12-08'), foldedAskRuling('see Ruling-ref: x'), foldedAskRuling('')], [false, true, false, false]);
    t('the rule the refusal quotes is in the file it names (a reworded rule reds here)', ASK_RULE_PHRASES.filter((x) => !readFileSync(new URL(ASK_RULE_PATH, REPO_ROOT), 'utf8').includes(x)), []);
  }

  // ── `--handoff` ──────────────────────────────────────────────────────────
  battery(HANDOFF_BATTERY);
  {
    const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const route = { requested: 'auto', transport: 'dispatch', reason: 'self-test: dispatch', error: null, session: SESSION };
    const SIG = `domain:skills#2 · os-justin · ${SESSION}`;
    const REQ_FILE = '/tmp/self-test/request.md';
    const REQUEST = `${SIG}\nTier H approval request at {{NOW}} — the seat record and the PASS are above; the click is yours.\n`;
    const BRIEF_REQUEST = `${SIG}\n## 维护者速读\n\n- 用户能看到什么变化:用户无感。\n\nTier H approval request at {{NOW}}.\n`;
    const HEAD = '0123456789abcdef'.repeat(2) + '01234567';
    const OLD_HEAD = 'fedcba9876543210'.repeat(2) + 'fedcba98';
    const at = Date.UTC(2026, 10, 8, 15, 0, 0);
    const NOW = () => new Date(at);
    const PAIR = ['os-zhuang', 'os-second'];
    // The queue guard's REAL recognisers — loaded here, at self-test time, exactly as the live run loads them.
    const RECOGNISERS = await loadHandoffRecognisers();
    const recognisers = async () => RECOGNISERS;
    const H_SLICE = [{ id: 'claude-tree', glob: '.claude/**', tier: GOVERNED_TIER_H, files: ['.claude/skills/pm-dispatch/SKILL.md'] }];
    const reading = (json) => async () => ({ exit: json.governed ? 3 : 0, json, detail: '' });
    const TIER_H = reading({ repo: 'objectstack', governed: true, tier: GOVERNED_TIER_H, matched: H_SLICE, hitPaths: H_SLICE[0].files, clearPaths: [], size: { exceeds: false, lifted: null }, fork: { isFork: false } });
    const TIER_S = reading({ repo: 'objectstack', governed: true, tier: GOVERNED_TIER_S, matched: [{ ...H_SLICE[0], tier: GOVERNED_TIER_S }], hitPaths: H_SLICE[0].files, clearPaths: [], size: { exceeds: false, lifted: null }, fork: { isFork: false } });
    const row = (id, created, body) => ({ id, user: { login: RELAY_COMMENT_AUTHOR }, created_at: created, updated_at: created, body });
    const RECORD = (verdict = 'ACCEPT') => `${SIG}\n## 维护者速读\n\n- 用户能看到什么变化:用户无感。\n\n## 席位核对\n\n**${verdict}** · the six items read\n`;
    const PASS = (sha = HEAD, served = '`CONTRACT_REVIEW_TIER`', word = 'PASS') => `${SIG}\n## Contract review\n\nServed-tier: ${served}\nHead-sha: \`${sha}\`\nReviewed-by: an isolated reviewer session\nLocal-runs: none\n\nNo must-fix, no should-fix.\n\n**VERDICT: ${word}**\n`;
    const CODE_PATHS = ['packages/core/src/kernel.ts'];
    // The two aggregates' check runs on a head, as `GET /commits/{sha}/check-runs` lists them: `over` replaces one
    // name's rows (`{ 'Test UI': [] }` is a head with no run of that name).
    const suiteRun = (name, id, over = {}) => ({ id, name, status: 'completed', conclusion: 'success', started_at: '2026-11-08T14:20:00Z', ...over });
    const suiteRuns = (over = {}) => HANDOFF_SUITES.flatMap((name, i) => over[name] ?? [suiteRun(name, 9001 + i)]);
    const GREEN_SUITES = handoffSuitesReading({ draft: false, runs: Object.fromEntries(HANDOFF_SUITES.map((name) => [name, suiteRuns().filter((r) => r.name === name)])) });
    const SIZE = (paths = CODE_PATHS, matched = []) => reading({ repo: 'objectstack', governed: matched.length > 0, tier: matched.length ? GOVERNED_TIER_S : null, matched, hitPaths: matched.flatMap((m) => m.files), clearPaths: paths, size: { exceeds: true, lifted: null, changedLines: 3400, threshold: 3000 }, fork: { isFork: false } });
    const board = (over = {}) => ({
      kind: 'pull',
      number: 7,
      labels: ['domain:skills'],
      assignees: ['zhuangjianguo'],
      author: 'os-zhuang',
      body: 'Fixes #35\n\nClause-②: no\n',
      cards: { 35: [] },
      head: { sha: HEAD, ref: 'claude/issue-35-fixture' },
      commitDates: { [HEAD]: '2026-11-08T13:00:00Z' },
      comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', PASS())],
      serverNow: at,
      // The hand-off's test side met: the pull READY, and both aggregates `success` on its head (`suiteRuns`).
      draft: false,
      checkRuns: { [HEAD]: suiteRuns() },
      ...over,
    });
    const argv = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--comment-file', REQ_FILE, '--handoff'];
    const hand = (b, extra = {}) => driveOffline(extra.argv ?? argv, b, { route, relay: extra.relay ?? 'success', files: { [REQ_FILE]: extra.request ?? REQUEST }, now: NOW, tierReading: extra.tier ?? TIER_H, recognisers, approvers: extra.approvers ?? PAIR, ...(extra.send ? { send: extra.send } : {}), ...(extra.gitReader ? { gitReader: extra.gitReader } : {}), ...(extra.ruledArm ? { ruledArm: extra.ruledArm } : {}) });
    const writesOf = (run) => run.fake.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
    const RELAY_AUTHORS = { available: true, admits: (r) => r?.user?.login === RELAY_COMMENT_AUTHOR };
    const handoffOf = (b) => h43HandoffReading(b.comments, b.head.sha, RELAY_AUTHORS);
    // H48 asks the bounce exactly as the patrol does: `h48BounceReading` over the thread and the review page.
    const bounceOf = (b) => h48BounceReading({ rows: b.comments, reviews: b.reviews ?? [], headSha: b.head.sha, authors: RELAY_AUTHORS });
    const rowsOn = (b, slice = H_SLICE, handoff = handoffOf(b)) => {
      const pull = { number: b.number, state: b.state, user: { login: b.author }, requested_reviewers: b.requested.map((login) => ({ login })), assignees: b.assignees.map((login) => ({ login })), labels: b.labels.map((name) => ({ name })), head: b.head };
      const suites = handoffSuitesReading({ draft: b.draft, runs: Object.fromEntries(HANDOFF_SUITES.map((name) => [name, (b.checkRuns?.[b.head.sha] ?? []).filter((r) => r.name === name)])) });
      return { h43: h43GovernedReviewRequestGap(pull, slice, PAIR, [], handoff, undefined, suites), h48: h48GovernedVerdictWithoutBrief(pull, slice, b.comments, bounceOf(b), suites, RELAY_AUTHORS) };
    };

    // The CLI owns the plan.
    t('the CLI: --handoff beside --land, --release or any label/assignee flag is refused; without --comment-file only --dry-run parses', [
      parseOptions([...argv, '--land']).ok,
      parseOptions([...argv, '--add', 'x']).ok,
      parseOptions([...argv, '--assign', 'u']).ok,
      parseOptions(['--issue', '7', '--handoff']).ok,
      parseOptions(['--issue', '7', '--handoff', '--dry-run']).ok,
      parseOptions(argv).options?.add,
    ], [false, false, false, false, true, [GOVERNED_PR_AWAITING_MERGE_LABEL]]);

    // The tier reading, pure.
    const verdictOf = (json, declarations = []) => handoffTierVerdict({ exit: 3, json }, declarations);
    t('the tier: Tier H and the size limb proceed; Tier S, ungoverned and a fork refuse; no verdict object is UNREAD', [
      verdictOf({ governed: true, tier: 'H', matched: H_SLICE }).ok,
      verdictOf({ governed: false, tier: null, size: { exceeds: true, lifted: null, changedLines: 3100, threshold: 3000 } }).ok,
      verdictOf({ governed: true, tier: 'S', size: { exceeds: false } }).ok,
      verdictOf({ governed: false, tier: null, size: { exceeds: false } }).ok,
      verdictOf({ governed: true, tier: 'H', fork: { isFork: true, headRepo: 'x/y' } }).ok,
      handoffTierVerdict({ exit: 1, json: null, detail: 'exit 1' }).unread,
      verdictOf({ governed: true, tier: 'S', size: { exceeds: false } }).why.includes('Tier S 不交人'),
    ], [true, true, false, false, false, true, true]);

    // The plan, pure: H43's union, the author assigned.
    t('the plan: uncovered approvers requested, the author-approver ASSIGNED (the author in any case: the 422 is), covered ones (requested, assigned, reviewed) cost nothing', [
      handoffReviewPlan({ approvers: PAIR, author: 'OS-Zhuang' }),
      handoffReviewPlan({ approvers: PAIR, author: 'x', requested: ['os-second'], reviewed: ['os-zhuang'] }),
      handoffReviewPlan({ approvers: PAIR, author: 'x', assigned: ['os-zhuang'] }).toRequest,
    ], [{ covered: [], toRequest: ['os-second'], toAssign: ['os-zhuang'] }, { covered: ['os-zhuang', 'os-second'], toRequest: [], toAssign: [] }, ['os-second']]);
    // ⭐ One coverage rule for the plan and H43: logins match EXACTLY, so a mis-cased approver is uncovered in both.
    const MISCASED = ['os-zhuang', 'OS-Second'];
    t('⭐ the plan matches logins EXACTLY, as H43 does: a mis-cased approver entry is NOT covered by the canonical login GitHub answers (requested, assigned or reviewed)', [
      handoffReviewPlan({ approvers: MISCASED, author: 'x', requested: ['os-second'], assigned: ['os-zhuang'] }),
      handoffReviewPlan({ approvers: MISCASED, author: 'x', reviewed: ['os-second', 'os-zhuang'] }).toRequest,
      h43GovernedReviewRequestGap({ user: { login: 'x' }, requested_reviewers: [{ login: 'os-second' }], assignees: [{ login: 'os-zhuang' }] }, H_SLICE, MISCASED, [], { ...handoffOf(board()), state: 'due', passed: true }, undefined, GREEN_SUITES) !== null,
    ], [{ covered: ['os-zhuang'], toRequest: ['OS-Second'], toAssign: [] }, ['OS-Second'], true]);

    // ⭐ The acceptance: all three written in ONE stroke, the author assigned, H43 and H48 pass after.
    const before = board();
    const control = rowsOn(fakeBoard(before).board);
    t('⭐ control: the same pull BEFORE the hand-off fires BOTH patrol rows — H43 (nobody asked) and H48 (ACCEPT, no label)', [control.h43 !== null, control.h48 !== null, String(control.h43).includes('ASSIGN'), String(control.h48).includes(GOVERNED_PR_AWAITING_MERGE_LABEL)], [true, true, true, true]);
    const ok = await hand(before);
    t('⭐ --handoff writes all three in ONE dispatch: comment → labels_add pm:awaiting-merge → assign the author → pr_request_reviewers the rest, exit 0', [ok.exit, ok.sent.length, ok.sent[0]?.actions.map((a) => a.op), ok.sent[0]?.actions.find((a) => a.op === 'labels_add')?.labels, ok.sent[0]?.actions.find((a) => a.op === 'assign')?.assignees, ok.sent[0]?.actions.find((a) => a.op === 'pr_request_reviewers')?.reviewers], [EXIT_OK, 1, ['comment', 'labels_add', 'assign', 'pr_request_reviewers'], [GOVERNED_PR_AWAITING_MERGE_LABEL], ['os-zhuang'], ['os-second']], ok.text.slice(-900));
    t('⭐ …the author-approver is ASSIGNED and never requested (a request naming the author is a 422)', [ok.fake.board.assignees.includes('os-zhuang'), ok.fake.board.requested.includes('os-zhuang'), ok.fake.board.requested], [true, false, ['os-second']]);
    const after = rowsOn(ok.fake.board);
    t('⭐ a seat that ran ONLY --handoff leaves the pull passing H43 and H48 — the patrol rows themselves, asked of the board after', [after.h43, after.h48], [null, null]);
    t('…and the read-back says so on its own lines: reviewers, H43, H48, beside labels, assignees and comment', ['④ labels ✓', '④ assignees ✓', '④ comment ✓', '④ reviewers ✓', '④ H43 ✓', '④ H48 ✓', '④ MATCHES', '② now H43 ✗ · now H48 ✗'].map((l) => ok.text.includes(l)), [true, true, true, true, true, true, true, true]);
    t('…from reads alone: ZERO direct writes', writesOf(ok), []);

    // Refusals, each with zero sends and zero writes.
    const zero = (run) => [run.exit, run.sent.length, writesOf(run).length];
    const tierS = await hand(board(), { tier: TIER_S });
    t('⭐ REFUSED on a Tier S pull: exit 2, zero sends, zero writes, the rule named', [...zero(tierS), tierS.text.includes('Tier S 不交人')], [EXIT_USAGE, 0, 0, true]);
    const ungoverned = await hand(board(), { tier: reading({ governed: false, tier: null, matched: [], size: { exceeds: false }, fork: { isFork: false } }) });
    t('REFUSED on an ungoverned pull: exit 2, zero sends', zero(ungoverned), [EXIT_USAGE, 0, 0]);
    const unread = await hand(board(), { tier: async () => ({ exit: 1, json: null, detail: 'exit 1 — the API did not answer' }) });
    t('a tier reading that did not answer is PREREQUISITE NOT MET: exit 3, zero sends', [...zero(unread), unread.text.includes('NOT MEASURED')], [EXIT_PREREQUISITE, 0, 0, true]);
    const oldPass = await hand(board({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', PASS(OLD_HEAD))] }));
    t('⭐ REFUSED with no same-head PASS (the PASS names an older head): exit 2, zero sends', [...zero(oldPass), oldPass.text.includes('names the head')], [EXIT_USAGE, 0, 0, true]);
    const noPass = await hand(board({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD())] }));
    t('REFUSED with no contract review at all: exit 2, zero sends', zero(noPass), [EXIT_USAGE, 0, 0]);
    const fail = await hand(board({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', PASS(HEAD, '`CONTRACT_REVIEW_TIER`', 'FAIL'))] }));
    t('REFUSED on a same-head FAIL: exit 2, zero sends', [...zero(fail), fail.text.includes('is not PASS')], [EXIT_USAGE, 0, 0, true]);
    const wrongTier = await hand(board({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', PASS(HEAD, '`TIER_DEFAULT`'))] }));
    t('REFUSED on a PASS whose Served-tier does not stand at its face (`rules` owes CONTRACT_REVIEW_TIER): exit 2, zero sends', [...zero(wrongTier), wrongTier.text.includes('the `rules` face owes `Served-tier: CONTRACT_REVIEW_TIER`')], [EXIT_USAGE, 0, 0, true]);
    const untrusted = await hand(board({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), { ...row(502, '2026-11-08T14:10:00Z', PASS()), user: { login: 'someone' } }] }));
    t('REFUSED on a PASS by an author the queue guard does not trust: exit 2, zero sends', zero(untrusted), [EXIT_USAGE, 0, 0]);
    const foreignRecord = await hand(board({ comments: [{ ...row(501, '2026-11-08T14:00:00Z', RECORD()), user: { login: 'someone' } }, row(502, '2026-11-08T14:10:00Z', PASS())] }));
    t('⭐ REFUSED when the only seat record is by an author the queue guard does not trust, and the refusal says so and names the account — never that no record is on the thread: exit 2, zero sends', [...zero(foreignRecord), foreignRecord.text.includes('is by `someone` and is not read'), foreignRecord.text.includes('no `## 席位核对` record is on the thread')], [EXIT_USAGE, 0, 0, true, false], foreignRecord.text.slice(-600));
    const rework = await hand(board({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD('REWORK')), row(502, '2026-11-08T14:10:00Z', PASS())] }));
    t('REFUSED when the newest seat record reads REWORK: exit 2, zero sends', [...zero(rework), rework.text.includes('does not read ACCEPT')], [EXIT_USAGE, 0, 0, true]);
    const stale = await hand(board({ commitDates: { [HEAD]: '2026-11-08T14:05:00Z' } }));
    t('⭐ REFUSED when the ACCEPT is older than the head (H69\'s comparison): exit 2, zero sends', [...zero(stale), stale.text.includes('not newer than the head')], [EXIT_USAGE, 0, 0, true]);
    const noBrief = [row(501, '2026-11-08T14:00:00Z', `${SIG}\n## 席位核对\n\n**ACCEPT** · read\n`), row(502, '2026-11-08T14:10:00Z', PASS())];
    const briefless = await hand(board({ comments: noBrief }));
    t('REFUSED with no `## 维护者速读` on the thread or in the request (H48\'s brief half): exit 2, zero sends', [...zero(briefless), briefless.text.includes('维护者速读')], [EXIT_USAGE, 0, 0, true]);
    const briefInRequest = await hand(board({ comments: noBrief }), { request: BRIEF_REQUEST });
    t('…the brief carried by the request itself clears it, and H48 reads it back ✓', [briefInRequest.exit, briefInRequest.text.includes('④ H48 ✓'), rowsOn(briefInRequest.fake.board).h48], [EXIT_OK, true, null], briefInRequest.text.slice(-600));
    const issue = await hand(board({ kind: 'issue' }));
    t('REFUSED on an issue — the kind rule, before any read of the gate: exit 2, zero sends', zero(issue), [EXIT_USAGE, 0, 0]);
    const closed = await hand(board({ state: 'closed' }));
    t('REFUSED on a closed pull: exit 2, zero sends', zero(closed), [EXIT_USAGE, 0, 0]);
    const unsigned = await hand(board(), { request: REQUEST.slice(SIG.length + 1) });
    t('an unsigned request is refused by post-stamped\'s own judge: exit 2, zero sends', zero(unsigned), [EXIT_USAGE, 0, 0]);
    const direct = await driveOffline(argv, board(), { route: DIRECT_ROUTE, files: { [REQ_FILE]: REQUEST }, now: NOW, tierReading: TIER_H, recognisers, approvers: PAIR });
    t('RELAY-ONLY: a direct route is exit 3 with zero writes', [direct.exit, writesOf(direct).length], [EXIT_PREREQUISITE, 0]);

    // Idempotence: covered approvers and a label already on cost no action.
    const covered = await hand(board({ labels: ['domain:skills', GOVERNED_PR_AWAITING_MERGE_LABEL], assignees: ['os-zhuang'], requested: ['os-second'] }));
    t('⭐ idempotent: a pull already labelled, its author assigned and the other approver requested sends NOTHING — no second request comment — exit 0', [covered.exit, covered.sent.length, writesOf(covered).length, covered.res.alreadyHandedOff, covered.text.includes('already handed off')], [EXIT_OK, 0, 0, true, true]);
    const rerun = await hand(ok.fake.board);
    t('…and a re-run on the pull the first --handoff left whole is the same: zero sends, the comment count unchanged', [rerun.exit, rerun.sent.length, rerun.fake.board.comments.length], [EXIT_OK, 0, ok.fake.board.comments.length]);
    const selfSig = await hand(board(), { request: REQUEST.replace('os-justin', 'os-second') });
    t('⭐ never the seat\'s own account: a request signed by an uncovered approver (who is not the author) is refused, exit 2, zero sends', [...zero(selfSig), selfSig.text.includes('永不请席位自身账号')], [EXIT_USAGE, 0, 0, true]);
    const reviewedBy = await hand(board({ reviews: [{ state: 'COMMENTED', user: { login: 'os-second' } }] }));
    t('…an approver who has SUBMITTED a review is covered: only the author is assigned', [reviewedBy.exit, reviewedBy.sent[0]?.actions.map((a) => a.op)], [EXIT_OK, ['comment', 'labels_add', 'assign']]);
    const noDispatch = async () => { throw new Error('a dry run must not dispatch'); };
    const casedDry = await hand(board({ labels: ['domain:skills', GOVERNED_PR_AWAITING_MERGE_LABEL], assignees: ['os-zhuang'], requested: ['os-second'] }), { approvers: MISCASED, argv: ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--handoff', '--dry-run'], send: noDispatch });
    t('⭐ …so a dry run with a mis-cased approver entry never takes the "already handed off" exit 0 beside `now H43 ✗`: exit 7, zero writes', [casedDry.exit, casedDry.text.includes('already handed off'), casedDry.text.includes('now H43 ✗'), writesOf(casedDry).length], [EXIT_HANDOFF_OWED, false, true, 0], casedDry.text.slice(-600));

    // ⭐ Every page of the pull's reviews: an approver (or a CHANGES_REQUESTED) on page 2 is read, a failed or
    // still-full listing is NOT MEASURED. The pages are served in order by the fake's per-op hook queue.
    const FILLER = Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i, state: 'COMMENTED', user: { login: `someone-${i}` }, submitted_at: '2026-11-08T14:20:00Z', author_association: 'NONE' }));
    const pages = (...p) => ({ hooks: { 'reviews-list': p.map((json) => ({ status: 200, json })) } });
    const reviewPaths = (run) => run.fake.calls.filter((c) => c.op === 'reviews-list').map((c) => new URLSearchParams(c.path.slice(c.path.indexOf('?') + 1)).get('page'));
    const page2 = await hand(board(pages(FILLER, [{ id: 2001, state: 'COMMENTED', user: { login: 'os-second' }, submitted_at: '2026-11-08T14:25:00Z' }])));
    t('⭐ reviews, every page: an approver whose review sits on PAGE 2 is covered — only the author is assigned, both pages read, exit 0', [page2.exit, page2.sent[0]?.actions.map((a) => a.op), reviewPaths(page2)], [EXIT_OK, ['comment', 'labels_add', 'assign'], ['1', '2']], page2.text.slice(-600));
    const page2Bounce = await hand(board(pages(FILLER, [{ id: 2002, state: 'CHANGES_REQUESTED', user: { login: 'os-zhuang' }, submitted_at: '2026-11-08T14:30:00Z', author_association: 'CONTRIBUTOR' }])), { argv: ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--handoff', '--dry-run'], send: noDispatch });
    t('…and a CHANGES_REQUESTED on PAGE 2 reaches the bounce reading: REFUSED, exit 2, zero writes', [page2Bounce.exit, page2Bounce.text.includes('sent back for changes'), writesOf(page2Bounce).length], [EXIT_USAGE, true, 0]);
    const page2Failed = await hand(board({ hooks: { 'reviews-list': [{ status: 200, json: FILLER }, { status: 502, json: { message: 'bad gateway' } }] } }));
    t('…a page that fails is PREREQUISITE NOT MET, never a short listing: exit 3, zero sends', [page2Failed.exit, page2Failed.sent.length, page2Failed.text.includes('who has already reviewed is unknown')], [EXIT_PREREQUISITE, 0, true]);
    const fullToCap = await hand(board(pages(...Array.from({ length: HANDOFF_REVIEW_PAGE_CAP }, () => FILLER))));
    t('…and a listing still full on the last page it reads is TRUNCATED: exit 3, zero sends', [fullToCap.exit, fullToCap.sent.length, fullToCap.text.includes('TRUNCATED listing'), reviewPaths(fullToCap).length], [EXIT_PREREQUISITE, 0, true, HANDOFF_REVIEW_PAGE_CAP]);

    // Read-back: a run that skipped a part is exit 4, never repaired.
    const lied = await hand(board(), { relay: 'lie-pr_request_reviewers' });
    t('⭐ a run that skipped the request: `④ reviewers ✗` and `④ H43 ✗`, exit 4, one send', [lied.exit, lied.text.includes('④ reviewers ✗'), lied.text.includes('④ H43 ✗'), lied.sent.length], [EXIT_READ_BACK_MISMATCH, true, true, 1]);
    const noLabel = await hand(board(), { relay: 'lie-labels_add' });
    t('…a run that skipped the label: `④ labels ✗` and `④ H48 ✗`, exit 4', [noLabel.exit, noLabel.text.includes('④ labels ✗'), noLabel.text.includes('④ H48 ✗')], [EXIT_READ_BACK_MISMATCH, true, true]);

    // The per-round reading: --dry-run with no comment file, zero sends, the two rows printed.
    const neverSend = async () => { throw new Error('a dry run must not dispatch'); };
    const dry = await hand(board(), { argv: ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--handoff', '--dry-run'], send: neverSend });
    t('⭐ --handoff --dry-run with NO comment file reads the pull, prints now H43 / now H48 and the stroke, sends nothing, exit 7 — the hand-off is OWED', [dry.exit, dry.res.dryRun, dry.text.includes('② now H43 ✗ · now H48 ✗'), dry.text.includes('comment → labels_add → assign → pr_request_reviewers'), writesOf(dry).length], [EXIT_HANDOFF_OWED, true, true, true, 0], dry.text.slice(-600));
    const dryFile = await hand(board(), { argv: [...argv, '--dry-run'], send: neverSend });
    t('…and a dry run WITH the request file packs the stroke and exits 7 on the same ✗ rows, never 0', [dryFile.exit, dryFile.text.includes('Payload:'), writesOf(dryFile).length], [EXIT_HANDOFF_OWED, true, 0]);
    const dryDone = await hand(ok.fake.board, { argv: ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--handoff', '--dry-run'], send: neverSend });
    t('…and on the pull AFTER the hand-off it reads ✓ ✓ and plans nothing to request', [dryDone.exit, dryDone.text.includes('② now H43 ✓ · now H48 ✓'), dryDone.res.plan?.toRequest, dryDone.res.plan?.toAssign], [EXIT_OK, true, [], []], dryDone.text.slice(-600));

    // S2 — the PASS on the CARD, read the guard's way (REVIEW_OF_RECORD_LOCATION).
    const recordOnly = [row(501, '2026-11-08T14:00:00Z', RECORD())];
    const onCard = await hand(board({ comments: recordOnly, cards: { 35: [row(601, '2026-11-08T14:10:00Z', PASS())] } }));
    t('⭐ a same-head PASS on the CARD the pull delivers (`Fixes #35`) clears the gate, the guard\'s way: exit 0, all three written, H43 ✓', [onCard.exit, onCard.sent[0]?.actions.map((a) => a.op), onCard.text.includes('PASS comment 601 on the card'), onCard.text.includes('④ H43 ✓')], [EXIT_OK, ['comment', 'labels_add', 'assign', 'pr_request_reviewers'], true, true], onCard.text.slice(-700));
    const cardUntrusted = await hand(board({ comments: recordOnly, cards: { 35: [{ ...row(601, '2026-11-08T14:10:00Z', PASS()), user: { login: 'someone' } }] } }));
    t('…control: the same card PASS by an untrusted author is cut before any reader sees it — refused, exit 2, zero sends', [...zero(cardUntrusted), cardUntrusted.text.includes('on the PR or its card')], [EXIT_USAGE, 0, 0, true]);
    const noCard = await hand(board({ comments: recordOnly, body: 'No card named.\n', head: { sha: HEAD, ref: 'feature/x' }, cards: { 35: [row(601, '2026-11-08T14:10:00Z', PASS())] } }));
    t('…control: a pull that delivers no card reads only its own thread — the card PASS is not its record, refused', [...zero(noCard), noCard.text.includes('no card:')], [EXIT_USAGE, 0, 0, true]);

    // S1 — the SIZE limb carried through: the face's tier, and rows that do not stand down.
    const codeBoard = (over = {}) => board({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', PASS(HEAD, '`TIER_DEFAULT`'))], ...over });
    const sized = await hand(codeBoard(), { tier: SIZE() });
    t('⭐ a code-only SIZE-limb pull is on the declaration face: its TIER_DEFAULT PASS stands, the hand-off is written, exit 0', [sized.exit, sized.sent[0]?.actions.map((a) => a.op), sized.text.includes('the `declaration` face at `Served-tier: TIER_DEFAULT`')], [EXIT_OK, ['comment', 'labels_add', 'assign', 'pr_request_reviewers'], true], sized.text.slice(-700));
    const sizedAtContract = await hand(board(), { tier: SIZE() });
    t('…control: the same pull with a CONTRACT_REVIEW_TIER PASS is refused — the face\'s tier is EXACT, in either direction', [...zero(sizedAtContract), sizedAtContract.text.includes('the `declaration` face owes `Served-tier: TIER_DEFAULT`')], [EXIT_USAGE, 0, 0, true]);
    const narrowing = await hand(codeBoard({ files: { '.changeset/x.md': '---\n---\n\nClause-②: no (narrowing)\nMetadata-protocol: narrowed\n' } }), { tier: SIZE([...CODE_PATHS, '.changeset/x.md']) });
    t('…and a committed changeset declaring `(narrowing)` moves the face, read off the head: the TIER_DEFAULT PASS no longer stands', [...zero(narrowing), narrowing.text.includes('the `narrowing` face owes')], [EXIT_USAGE, 0, 0, true]);
    const SIZE_SLICE = handoffSlice(handoffTierVerdict(await SIZE()(), []), CODE_PATHS);
    const sizedDue = { ...handoffOf(codeBoard()), state: 'due', passed: true };
    t('⭐ control for the rows on the size limb: the register\'s own slice is EMPTY there, so both rows stand down and would read ✓ with nobody asked', [rowsOn(fakeBoard(codeBoard()).board, [], sizedDue)], [{ h43: null, h48: null }]);
    t('…the hand-off slice carries the size limb, so the same pull BEFORE the hand-off fires both rows, and the board AFTER reads null on both', [Object.values(rowsOn(fakeBoard(codeBoard()).board, SIZE_SLICE, sizedDue)).map((v) => v !== null), rowsOn(sized.fake.board, SIZE_SLICE, sizedDue)], [[true, true], { h43: null, h48: null }]);
    const sizedDry = await hand(codeBoard(), { tier: SIZE(), argv: ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--handoff', '--dry-run'], send: neverSend });
    t('…and the per-round dry run on that pull reads `now H43 ✗ · now H48 ✗` (exit 7), never a stand-down ✓', [sizedDry.exit, sizedDry.text.includes('② now H43 ✗ · now H48 ✗'), sized.text.includes('④ H43 ✓'), sized.text.includes('④ H48 ✓')], [EXIT_HANDOFF_OWED, true, true, true]);

    // M1 — the NARROWED leg: a declared narrowing, no governed path, under the size threshold, lands by the maintainer.
    const UNGOVERNED = (paths = CODE_PATHS, over = {}) => reading({ repo: 'objectstack', governed: false, tier: null, matched: [], hitPaths: [], clearPaths: paths, size: { exceeds: false, lifted: null, changedLines: 40, threshold: 3000 }, fork: { isFork: false }, ...over });
    const NARROW_BODY = 'Fixes #35\n\nClause-②: no\nMetadata-protocol: narrowed\n';
    const DECL = [{ key: 'Metadata-protocol', line: 'Metadata-protocol: narrowed', where: 'the PR body' }];
    t('the tier, narrowed: a declaration admits an ungoverned or Tier S pull on the `narrowed` route; none refuses; an unread list is UNREAD; Tier H needs none', [
      verdictOf({ governed: false, tier: null, size: { exceeds: false } }, DECL).route,
      verdictOf({ governed: true, tier: 'S', size: { exceeds: false } }, DECL).route,
      verdictOf({ governed: false, tier: null, size: { exceeds: true, changedLines: 3100, threshold: 3000 } }, DECL).narrowing,
      verdictOf({ governed: false, tier: null, size: { exceeds: false } }, []).ok,
      handoffTierVerdict({ exit: 0, json: { governed: false, tier: null, size: { exceeds: false } } }).unread,
      handoffOwesDeclarations({ json: { governed: true, tier: 'H' } }),
      handoffOwesDeclarations({ json: { governed: true, tier: 'S' } }),
    ], ['narrowed', 'narrowed', true, false, true, false, true]);
    const narrowed = await hand(board({ body: NARROW_BODY }), { tier: UNGOVERNED() });
    t('⭐ a narrowing declared on the `Metadata-protocol:` line beside a bare `Clause-②: no`, no governed path, 40 lines: HANDED OFF — all three written, exit 0', [narrowed.exit, narrowed.sent[0]?.actions.map((a) => a.op), narrowed.text.includes('narrowed leg'), narrowed.text.includes('the `narrowing` face at `Served-tier: CONTRACT_REVIEW_TIER`')], [EXIT_OK, ['comment', 'labels_add', 'assign', 'pr_request_reviewers'], true, true], narrowed.text.slice(-900));
    // The tier tool asks the narrowed leg itself: it answers exit 3 with `governed: false` and a `narrowed` object. Same hand-off.
    const askedLeg = async () => ({ exit: 3, detail: '', json: { ...(await UNGOVERNED()()).json, narrowed: { measured: true, refuses: true, state: 'refused', guardExit: 10, by: null, declarations: DECL, reasons: ['no authorized APPROVED review is on record'], report: '' } } });
    const narrowedAsked = await hand(board({ body: NARROW_BODY }), { tier: askedLeg });
    t('⭐ …and handed off the same way when the tier tool answers exit 3 with the narrowed leg\'s refusal beside `governed: false`', [narrowedAsked.exit, narrowedAsked.sent[0]?.actions.map((a) => a.op), handoffTierVerdict(await askedLeg(), DECL).route], [EXIT_OK, ['comment', 'labels_add', 'assign', 'pr_request_reviewers'], 'narrowed'], narrowedAsked.text.slice(-900));
    t('…and the board after passes H43 and H48 on the narrowed slice, read back on their own lines', [narrowed.text.includes('④ H43 ✓'), narrowed.text.includes('④ H48 ✓'), narrowed.text.includes('② now H43 ✗ · now H48 ✗')], [true, true, true]);
    const notNarrowed = await hand(board({ body: 'Fixes #35\n\nClause-②: no\nMetadata-protocol: none\n' }), { tier: UNGOVERNED() });
    t('⭐ control: the same pull declaring `none` is NOT governed and refused, exit 2, zero sends', [...zero(notNarrowed), notNarrowed.text.includes('no narrowing is declared')], [EXIT_USAGE, 0, 0, true]);
    const narrowedS = await hand(board({ body: NARROW_BODY }), { tier: TIER_S });
    t('…a Tier S pull that declares a narrowing is handed off too (the narrowed leg owes a human half whatever the register says)', [narrowedS.exit, narrowedS.sent.length], [EXIT_OK, 1], narrowedS.text.slice(-600));
    const narrowedLow = await hand(board({ body: NARROW_BODY, comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', PASS(HEAD, '`TIER_DEFAULT`'))] }), { tier: UNGOVERNED() });
    t('⭐ S3: the narrowing face is held from the `Metadata-protocol:` line, so a TIER_DEFAULT PASS is refused there — the guard\'s `narrowingDeclared`', [...zero(narrowedLow), narrowedLow.text.includes('the `narrowing` face owes `Served-tier: CONTRACT_REVIEW_TIER`')], [EXIT_USAGE, 0, 0, true]);
    const CS = '.changeset/narrow.md';
    const narrowedCs = await hand(board({ body: 'Fixes #35\n\nMetadata-protocol: none\n', files: { [CS]: '---\n---\n\nMetadata-protocol: narrowed\n' } }), { tier: UNGOVERNED([...CODE_PATHS, CS]) });
    t('…a narrowing declared only in a committed changeset, read at the head, is the same population: exit 0', [narrowedCs.exit, narrowedCs.text.includes(`\`${CS}\``)], [EXIT_OK, true], narrowedCs.text.slice(-600));
    // R — the RULED-NARROWING arm (#41122, ruling record 7726769763): the queue guard's own arm, read on the threads the
    // gate read. Holding, nobody is owed a hand-off (refused, zero writes); any conjunct missing, the maintainer is handed it.
    const RULED_BODY = `${NARROW_BODY}Ruling-ref: 「同意」 — the maintainer, the decision card's triage record, 2026-12-15T07:07Z\n`;
    const ARM_PASS = (lines = ['Security-touching: no', 'Ruling-ref-verified: yes']) => PASS().replace('Local-runs: none\n', `Local-runs: none\n${lines.join('\n')}\n`);
    const ruledBoard = (over = {}) => board({ body: RULED_BODY, comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', ARM_PASS())], issues: { 35: { number: 35, state: 'open', labels: [{ name: 'area:fleet' }] } }, ...over });
    const ruledArmRun = await hand(ruledBoard(), { tier: UNGOVERNED() });
    t('⭐ R1: a ruled narrowing the guard\'s arm clears — `Ruling-ref:`, `Ruling-ref-verified: yes`, `Security-touching: no`, no governed path, a clean card — is REFUSED a hand-off, zero writes: the seat lands it',
      [...zero(ruledArmRun), ruledArmRun.text.includes('the ruled-narrowing arm clears it with no human approval'), ruledArmRun.text.includes('7726769763')], [EXIT_USAGE, 0, 0, true, true], ruledArmRun.text.slice(-900));
    const armMisses = {
      'no `Ruling-ref:` line': [board({ body: NARROW_BODY, comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', ARM_PASS())] }), 'carries no `Ruling-ref:` line'],
      '`Ruling-ref-verified: no`': [ruledBoard({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', ARM_PASS(['Security-touching: no', 'Ruling-ref-verified: no']))] }), 'reads `Ruling-ref-verified: no`'],
      '`Security-touching: yes`': [ruledBoard({ comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', ARM_PASS(['Security-touching: yes', 'Ruling-ref-verified: yes']))] }), 'reads `Security-touching: yes`'],
      'a card labelled `security`': [ruledBoard({ issues: { 35: { number: 35, state: 'open', labels: [{ name: 'security' }] } } }), 'carries the `security` label'],
    };
    for (const [name, [b, why]] of Object.entries(armMisses)) {
      const run = await hand(b, { tier: UNGOVERNED() });
      t(`⛔ R2: ${name} — the arm does not hold, the maintainer is handed it (all three written, exit 0) and the log says why`, [run.exit, run.sent.length, run.text.includes('② ruled-narrowing arm ✗'), run.text.includes(why)], [EXIT_OK, 1, true, true], run.text.slice(-900));
    }
    const armUnread = await hand(ruledBoard(), { tier: UNGOVERNED(), ruledArm: async () => ({ holds: false, reasons: ['card #35\'s labels could not be read (HTTP 502)'], unread: true }) });
    t('⛔ R3: an arm whose card read did not answer is PREREQUISITE (exit 3), zero writes — never a hand-off on a guess, never a silent land', [armUnread.exit, armUnread.sent.length, armUnread.text.includes('whether the ruled-narrowing arm clears it is unknown')], [EXIT_PREREQUISITE, 0, true], armUnread.text.slice(-600));
    // R5 — what was READ is never "unknown": a pull naming no card, or more cards than the guard reads, is handed to the
    // maintainer (the arm cannot hold for it, and exit 3 on every attempt would leave it with no way to land at all).
    const manyCards = Array.from({ length: 9 }, (_, i) => `Part of #${36 + i}`).join('\n');
    const armOverLimit = await hand(ruledBoard({ body: `${RULED_BODY}${manyCards}\n` }), { tier: UNGOVERNED() });
    t('⛔ R5: a ruled narrowing that names more cards than the guard reads was READ — the arm does not hold, the maintainer is handed it (exit 0, one send), never exit 3',
      [armOverLimit.exit, armOverLimit.sent.length, armOverLimit.text.includes('② ruled-narrowing arm ✗'), armOverLimit.text.includes('it names 9 more cards'), armOverLimit.text.includes('whether the ruled-narrowing arm clears it is unknown')], [EXIT_OK, 1, true, true, false], armOverLimit.text.slice(-900));
    const armNoCard = await hand(ruledBoard({ body: RULED_BODY.replace('Fixes #35\n\n', ''), head: { sha: HEAD, ref: 'claude/wording-fixture' }, cards: {} }), { tier: UNGOVERNED() });
    t('⛔ R5: …and one that names no card at all the same way: handed over, the log saying no card could be derived, never exit 3',
      [armNoCard.exit, armNoCard.sent.length, armNoCard.text.includes('② ruled-narrowing arm ✗'), armNoCard.text.includes('no card could be derived for it'), armNoCard.text.includes('whether the ruled-narrowing arm clears it is unknown')], [EXIT_OK, 1, true, true, false], armNoCard.text.slice(-900));
    // R6 — the arm holds only for a narrowing the BODY declares: that is the text `--land` reads the battery marker off.
    const CS_ONLY_BODY = `Fixes #35\n\nClause-②: no\nMetadata-protocol: none\n${RULED_BODY.slice(NARROW_BODY.length)}`;
    const armCsOnly = await hand(ruledBoard({ body: CS_ONLY_BODY, files: { [CS]: '---\n---\n\nMetadata-protocol: narrowed\n' } }), { tier: UNGOVERNED([...CODE_PATHS, CS]) });
    t('⛔ R6: a ruled narrowing only a committed changeset declares — every other line holding — is handed to the maintainer: `--land` would read no battery marker off its body',
      [armCsOnly.exit, armCsOnly.sent.length, armCsOnly.text.includes('② ruled-narrowing arm ✗'), armCsOnly.text.includes('the PR body itself declares no narrowing — only a committed changeset does'), CS_ONLY_BODY.includes('Ruling-ref: '), landDogfoodMarkers({ title: 'fix: x', body: CS_ONLY_BODY }).markers?.length], [EXIT_OK, 1, true, true, true, 0], armCsOnly.text.slice(-900));
    const armOnH = await hand(ruledBoard(), { tier: TIER_H, ruledArm: async () => { throw new Error('the arm must not be read off the narrowed route'); } });
    t('R4: on the Tier H route the paths decide and the arm is never read — the hand-off proceeds as before', [armOnH.exit, armOnH.sent.length], [EXIT_OK, 1], armOnH.text.slice(-600));
    const NARROW_SLICE = handoffSlice(handoffTierVerdict(await UNGOVERNED()(), DECL), CODE_PATHS);
    const narrowDue = { ...handoffOf(board()), state: 'due', passed: true };
    t('⭐ control for the rows on the narrowed leg: the register\'s slice is empty, both rows stand down; the hand-off slice fires both before', [rowsOn(fakeBoard(board()).board, [], narrowDue), Object.values(rowsOn(fakeBoard(board()).board, NARROW_SLICE, narrowDue)).map((v) => v !== null)], [{ h43: null, h48: null }, [true, true]]);

    // S1 — a changeset the head does not hold declares nothing; the tier route reads none.
    const GONE = '.changeset/gone.md';
    const deleted = await hand(codeBoard(), { tier: SIZE([...CODE_PATHS, GONE]) });
    t('⭐ a size-limb pull that DELETES (or renames away) a changeset: the 404 at the head declares nothing, the hand-off proceeds, exit 0', [deleted.exit, deleted.sent.length], [EXIT_OK, 1], deleted.text.slice(-600));
    const brokenRead = await hand(codeBoard({ files: { [GONE]: { status: 502 } } }), { tier: SIZE([...CODE_PATHS, GONE]) });
    t('…control: any other failed read of a changeset is NOT MEASURED, exit 3, zero sends', [...zero(brokenRead), brokenRead.text.includes('PREREQUISITE NOT MET')], [EXIT_PREREQUISITE, 0, 0, true]);
    const tierWithCs = await hand(board(), { tier: reading({ repo: 'objectstack', governed: true, tier: GOVERNED_TIER_H, matched: H_SLICE, hitPaths: H_SLICE[0].files, clearPaths: [GONE], size: { exceeds: false }, fork: { isFork: false } }) });
    t('…and on the TIER route no changeset is read at all: exit 0, zero contents reads', [tierWithCs.exit, tierWithCs.fake.calls.filter((c) => c.path.includes('/contents/')).length], [EXIT_OK, 0]);

    // S3 — a path lifted as a pure regeneration is still on the face reviewFace reads.
    const REGEN = 'skills/objectstack-ui/references/react-blocks.md';
    const liftedRead = reading({ repo: 'objectstack', governed: false, tier: null, matched: [], hitPaths: [], clearPaths: CODE_PATHS, exceptions: [{ path: REGEN, pureRegeneration: true }], size: { exceeds: true, lifted: null, changedLines: 3400, threshold: 3000 }, fork: { isFork: false } });
    const regenLow = await hand(codeBoard(), { tier: liftedRead });
    t('⭐ S3: a size-limb pull whose only register hit was LIFTED as a pure regeneration is on the `rules` face, pre-lift, as the guard reads it: TIER_DEFAULT refused', [...zero(regenLow), regenLow.text.includes('the `rules` face owes `Served-tier: CONTRACT_REVIEW_TIER`')], [EXIT_USAGE, 0, 0, true], regenLow.text.slice(-600));
    const regenAt = await hand(board(), { tier: liftedRead });
    t('…control: the same pull with a CONTRACT_REVIEW_TIER PASS is handed off, exit 0', [regenAt.exit, regenAt.sent.length], [EXIT_OK, 1]);

    // R1 — a PASS on an OLDER head, carried to this one by a `Regen-provenance:` line (contract-review.md 「head 后移例外」):
    // the guard's own `regenCarry` re-runs the pure-regeneration test, so the gate hands it a git reader and the base ref.
    const BASE_SHA = 'ba5e0000'.repeat(5);
    const PROVENANCE = `${SIG}\nRegen-provenance: 502 · \`${OLD_HEAD}\` → \`${HEAD}\` · \`pnpm gen:all\` → (empty)\n`;
    const carryBoard = (over = {}) => board({ baseSha: BASE_SHA, comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T12:10:00Z', PASS(OLD_HEAD)), row(503, '2026-11-08T13:30:00Z', PROVENANCE)], ...over });
    const REGEN_PATH = 'packages/spec/api-surface/data.txt';
    // A fake git over committed trees, the guard's argv: `moved` is OLD..HEAD, `own` the pull's own delta at HEAD.
    // `check-attr` answers from the paths it is handed on STDIN, so a reader that drops stdin cannot pass.
    const carryGit = (moved, own = '') => {
      const seen = [];
      const git = (args, input) => {
        seen.push(args.join(' '));
        if (args[0] === 'merge-base') return `mb-${args[2]}\n`;
        if (args[0] === 'check-attr') return String(input).split('\0').flatMap((p) => [p, 'merge', p === REGEN_PATH ? 'os-regen' : 'unspecified']).join('\0') + '\0';
        if (args[0] === 'rev-parse') return `${OLD_HEAD}\n`;
        if (args.slice(0, 4).join(' ') !== 'diff -z --name-only --no-renames') return '';
        return args[4] === OLD_HEAD && args[5] === HEAD ? moved : args[5] === HEAD ? own : '';
      };
      return Object.assign(git, { seen });
    };
    // A merge of main: the regenerated artefact plus a hand-written path main brought, which the pull's own delta does not name.
    const cleanGit = carryGit(`${REGEN_PATH}\0AGENTS.md\0`);
    const carried = await hand(carryBoard(), { gitReader: () => cleanGit });
    t('⭐ R1: a PASS on an older head CARRIED to this head by a `Regen-provenance:` line, the trees clean: the records step passes on that PASS and the hand-off is written, exit 0', [carried.exit, carried.sent.length, carried.text.includes('hand-off records ✓'), carried.text.includes('PASS comment 502 on the PR')], [EXIT_OK, 1, true, true], carried.text.slice(-700));
    t('…and the base ref the guard\'s reader was handed is the pull\'s own `base.sha`, never a remote-tracking ref this checkout may hold stale', [cleanGit.seen.filter((a) => a.startsWith('merge-base ')).every((a) => a.startsWith(`merge-base ${BASE_SHA} `)), cleanGit.seen.some((a) => a.startsWith('merge-base '))], [true, true]);
    const handGit = carryGit(`${REGEN_PATH}\0scripts/pm/x.mjs\0`, 'scripts/pm/x.mjs\0');
    const handMoved = await hand(carryBoard(), { gitReader: () => handGit });
    t('⛔ R1: the same chain over a tree where the pull moved a HAND-WRITTEN path carries nothing — no same-head PASS, refused, exit 2, zero sends', [...zero(handMoved), handMoved.text.includes(`names the head \`${HEAD.slice(0, 12)}\``)], [EXIT_USAGE, 0, 0, true], handMoved.text.slice(-600));
    const blind = await hand(carryBoard(), { gitReader: () => () => { throw new Error(`fatal: bad object ${OLD_HEAD}`); } });
    t('⛔ R1: a git reader that cannot reach the trees is UNREAD — PREREQUISITE, exit 3, zero sends, with the guard\'s own fetch hint; never handed off', [...zero(blind), blind.text.includes('PREREQUISITE NOT MET'), blind.text.includes('git fetch origin pull/7/head')], [EXIT_PREREQUISITE, 0, 0, true, true], blind.text.slice(-600));
    const noReader = await hand(carryBoard());
    t('…control: a run holding NO reader (a pull outside this checkout\'s repository) reads the guard\'s gap, exit 3 — the line alone certifies nothing', [...zero(noReader), noReader.text.includes('holds no git reader')], [EXIT_PREREQUISITE, 0, 0, true]);
    const noBase = await hand(carryBoard({ baseSha: null }), { gitReader: () => carryGit(`${REGEN_PATH}\0AGENTS.md\0`) });
    t('…control: a pull read that carries no base sha names no base ref — UNREAD, exit 3, never clean', [...zero(noBase), noBase.text.includes('base ref')], [EXIT_PREREQUISITE, 0, 0, true]);
    const carriedDry = await hand(carryBoard(), { argv: ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--handoff', '--dry-run'], send: neverSend, gitReader: () => carryGit(`${REGEN_PATH}\0AGENTS.md\0`) });
    t('…and the per-round dry run reads the carried PASS through the same reader: records ✓, `now` rows ✗, exit 7, nothing sent', [carriedDry.exit, carriedDry.text.includes('hand-off records ✓'), writesOf(carriedDry).length], [EXIT_HANDOFF_OWED, true, 0], carriedDry.text.slice(-600));
    const originRun = (url) => (args) => (args.join(' ') === 'remote get-url origin' ? `${url}\n` : '');
    const own = originRun('https://github.com/objectstack-ai/objectstack.git');
    t('the reader: this checkout\'s git when its `origin` is the pull\'s repository (any remote spelling, any case); none for another repository or an unreadable remote', [handoffGitReader('objectstack-ai/objectstack', own) === own, handoffGitReader('ObjectStack-AI/objectstack', originRun('git@github.com:objectstack-ai/objectstack')) !== null, handoffGitReader('objectstack-ai/cloud', own), handoffGitReader('objectstack-ai/objectstack', () => { throw new Error('no remote'); })], [true, true, null, null]);
    const attrsText = readFileSync(new URL('.gitattributes', REPO_ROOT), 'utf8');
    const literal = attrsText.split('\n').map((l) => l.trim().split(/\s+/)).find((w) => w.length === 2 && w[1] === 'merge=os-regen' && !/[*?[]/.test(w[0]))?.[0] ?? null;
    t('⭐ the real reader hands git its STDIN: `check-attr --stdin` answers `os-regen` for a literal `.gitattributes` row (a reader that drops stdin answers nothing, and an empty answer reads every path as regenerated)', [literal !== null, literal === null ? null : String(checkoutGit(['check-attr', '-z', 'merge', '--stdin'], literal)).split('\0')[2]], [true, 'os-regen']);

    // S2 — "whole" includes the brief on the thread.
    const coveredNoBrief = { labels: ['domain:skills', GOVERNED_PR_AWAITING_MERGE_LABEL], assignees: ['os-zhuang'], requested: ['os-second'], comments: noBrief };
    const owed = await hand(board(coveredNoBrief), { request: BRIEF_REQUEST });
    t('⭐ S2: label on and every approver covered but NO brief on the thread — the request is still owed: ONE dispatch, the comment alone, H48 ✓ after, exit 0', [owed.exit, owed.sent.length, owed.sent[0]?.actions.map((a) => a.op), owed.text.includes('already handed off'), owed.text.includes('④ H48 ✓'), rowsOn(owed.fake.board).h48], [EXIT_OK, 1, ['comment'], false, true, null], owed.text.slice(-700));
    const owedDry = await hand(board(coveredNoBrief), { argv: ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--handoff', '--dry-run'], send: neverSend });
    t('…and the per-round dry run on that pull never says it is whole: `now H48 ✗`, exit 7', [owedDry.exit, owedDry.text.includes('already handed off'), owedDry.text.includes('now H48 ✗')], [EXIT_HANDOFF_OWED, false, true]);

    // ⭐ The bounce (header: `--handoff`, bounce): a pull sent back for changes — its ACCEPT and same-head PASS still on
    // the thread, the label taken off — is REFUSED, under --dry-run too, so the per-round reader never answers exit 7
    // and the real stroke never puts the label back; a NEWER PASS on the current head restores today's reading. One
    // cell per trigger and one exit cell per trigger, each red on `main` (exit 7, and the real stroke adds the label).
    const DRY = ['--repo', 'objectstack-ai/objectstack', '--issue', '7', '--handoff', '--dry-run'];
    const TRIAGE = (id, created, extra = '') => ({ id, user: { login: 'github-actions[bot]' }, created_at: created, updated_at: created, body: `### ⛔ merge queue 构建失败 — 先分诊，再决定要不要重排\n\n**分类：\`failure\`** —— 按下面的日志分诊。\n\n<!-- merge-queue-triage:4711 -->\n${extra}---\n_Generated by [Claude Code](https://claude.ai/code) · merge-queue-triage workflow_\n` });
    const RE_PASS = row(504, '2026-11-08T15:00:00Z', PASS());
    const CR = [{ id: 901, state: 'CHANGES_REQUESTED', user: { login: 'os-zhuang' }, submitted_at: '2026-11-08T14:30:00Z', author_association: 'CONTRIBUTOR' }];
    const bounced = (run) => [run.exit, run.sent.length, writesOf(run).length, run.text.includes('sent back for changes'), run.text.includes('now H48 ✓')];
    const BOUNCED = [EXIT_USAGE, 0, 0, true, true];
    // The `now H43` line on a bounced pull: quiet, as the patrol's H43 is (the bounce handed as its sixth argument).
    const quiet43 = (run) => [run.exit, run.text.includes('sent back for changes'), run.text.includes('② now H43 ✓ · now H48 ✓'), run.text.includes('H43: ')];
    const QUIET43 = [EXIT_USAGE, true, true, false];
    const owedAgain = (run) => [run.exit, run.text.includes('sent back for changes'), run.text.includes('now H48 ✗')];
    const OWED_AGAIN = [EXIT_HANDOFF_OWED, false, true];
    const unbounced = await hand(board(), { argv: DRY, send: neverSend });
    t('⭐ bounce control: an UNBOUNCED pull with ACCEPT, a same-head PASS and no label still reads `now H48 ✗`, exit 7', owedAgain(unbounced), OWED_AGAIN);
    const red = () => board({ comments: [...board().comments, TRIAGE(503, '2026-11-08T14:30:00Z')] });
    t('⭐ bounce ① a red merge-queue build on the same head (the triage comment): the dry run is REFUSED, `now H48 ✓`, exit 2, zero sends — never exit 7', bounced(await hand(red(), { argv: DRY, send: neverSend })), BOUNCED);
    t('⭐ …and the real stroke is refused too: the label is NOT put back, zero sends', bounced(await hand(red())), BOUNCED);
    t('⭐ bounce ① exit: a NEWER PASS on the current head clears it — exit 7 again, `now H48 ✗`', owedAgain(await hand(board({ comments: [...red().comments, RE_PASS] }), { argv: DRY, send: neverSend })), OWED_AGAIN);
    t('bounce ① control: a red whose triage comment carries the `infra:no-runner` marker is the flake class, no bounce — exit 7', owedAgain(await hand(board({ comments: [...board().comments, TRIAGE(503, '2026-11-08T14:30:00Z', `<!-- merge-queue-infra:no-runner|pr=7|head=${HEAD}|run=4711 -->\n`)] }), { argv: DRY, send: neverSend })), OWED_AGAIN);
    t('bounce ① control: the same comment from any author but the triage workflow is no bounce — exit 7', owedAgain(await hand(board({ comments: [...board().comments, { ...TRIAGE(503, '2026-11-08T14:30:00Z'), user: { login: 'someone' } }] }), { argv: DRY, send: neverSend })), OWED_AGAIN);
    const failNewest = () => board({ comments: [...board().comments, row(503, '2026-11-08T14:30:00Z', PASS(OLD_HEAD, '`CONTRACT_REVIEW_TIER`', 'FAIL'))] });
    t('⭐ bounce ② the NEWEST review record reads FAIL (here on another head, so the same-head PASS still stands): REFUSED, exit 2, zero sends', bounced(await hand(failNewest(), { argv: DRY, send: neverSend })), BOUNCED);
    t('⭐ bounce ② exit: a NEWER PASS on the current head clears it — exit 7 again', owedAgain(await hand(board({ comments: [...failNewest().comments, RE_PASS] }), { argv: DRY, send: neverSend })), OWED_AGAIN);
    const openNewest = () => board({ comments: [...board().comments, row(503, '2026-11-08T14:30:00Z', PASS(OLD_HEAD).replace('No must-fix, no should-fix.', 'S1 (should-fix) — the read-back skips the label.'))] });
    t('bounce ② an open should-fix in the newest record is a bounce too: REFUSED, exit 2', bounced(await hand(openNewest(), { argv: DRY, send: neverSend })), BOUNCED);
    t('⭐ bounce ③ the approver\'s CHANGES_REQUESTED review: REFUSED, exit 2, zero sends', bounced(await hand(board({ reviews: CR }), { argv: DRY, send: neverSend })), BOUNCED);
    t('⭐ bounce ③ exit: a NEWER PASS on the current head clears it — exit 7 again', owedAgain(await hand(board({ reviews: CR, comments: [...board().comments, RE_PASS] }), { argv: DRY, send: neverSend })), OWED_AGAIN);
    t('bounce ③ control: a later APPROVED by the same reviewer supersedes the request — exit 7', owedAgain(await hand(board({ reviews: [...CR, { ...CR[0], id: 902, state: 'APPROVED', submitted_at: '2026-11-08T14:40:00Z' }] }), { argv: DRY, send: neverSend })), OWED_AGAIN);
    t('⭐ bounce, the `now H43` line: a red build on the same head prints `now H43 ✓` — no approver request prescribed for a pull sent back for changes, as the patrol\'s H43 stays quiet', quiet43(await hand(red(), { argv: DRY, send: neverSend })), QUIET43);
    t('⭐ …a newest FAIL record: `now H43 ✓`, no request prescribed', quiet43(await hand(failNewest(), { argv: DRY, send: neverSend })), QUIET43);
    t('⭐ …the approver\'s CHANGES_REQUESTED: `now H43 ✓`, no request prescribed', quiet43(await hand(board({ reviews: CR }), { argv: DRY, send: neverSend })), QUIET43);
    const unbouncedH43 = await hand(board(), { argv: DRY, send: neverSend });
    t('bounce, the `now H43` control: the same pull UNBOUNCED still prints `now H43 ✗` with its request sentence', [unbouncedH43.text.includes('② now H43 ✗'), unbouncedH43.text.includes('H43: ')], [true, true]);
    t('…and the row function itself, handed the bounce, answers null where the same call with no bounce (the suites green in both) prescribes the request', [handoffRowLines({ pull: { user: { login: 'os-zhuang' } }, matched: H_SLICE, approvers: PAIR, reviewed: [], handoff: { ...handoffOf(board()), state: 'due' }, rows: [], bounce: { state: 'bounced' }, suites: GREEN_SUITES }).h43, typeof h43GovernedReviewRequestGap({ user: { login: 'os-zhuang' } }, H_SLICE, PAIR, [], { ...handoffOf(board()), state: 'due' }, undefined, GREEN_SUITES)], [null, 'string']);
    t('bounce ③ control: a CHANGES_REQUESTED by a reviewer the queue guard does not trust is no bounce — exit 7', owedAgain(await hand(board({ reviews: [{ ...CR[0], user: { login: 'someone' }, author_association: 'MEMBER' }] }), { argv: DRY, send: neverSend })), OWED_AGAIN);

    // ── the test side (header: `--handoff`, suites): a person is handed only a READY pull with both suites green ──
    const runsOf = (over) => ({ checkRuns: { [HEAD]: suiteRuns(over) } });
    const suiteReads = (run) => run.fake.calls.filter((c) => c.op === 'check-runs-list').length;
    const refusedShort = (run) => [run.exit, run.sent.length, writesOf(run).length, run.text.includes('NOTHING WAS WRITTEN')];
    const REFUSED_SHORT = [EXIT_USAGE, 0, 0, true];
    const draftPull = await hand(board({ draft: true }));
    t('⭐ suites: a DRAFT whose ACCEPT and PASS both stand is REFUSED — exit 2, zero writes, nobody requested, no label', [...refusedShort(draftPull), draftPull.fake.board.requested, draftPull.fake.board.labels.includes(GOVERNED_PR_AWAITING_MERGE_LABEL)], [...REFUSED_SHORT, [], false], draftPull.text.slice(-700));
    t('…the refusal says why (a draft runs neither suite) and the next step (mark it ready; ready is all that opens), and no check run was read for it', [draftPull.text.includes('the pull is a DRAFT, and a draft runs neither `Test Core` nor `Test UI`'), draftPull.text.includes('mark it ready (relay `pr_ready`)'), draftPull.text.includes('no queue and no auto-merge before the authorized approval'), suiteReads(draftPull)], [true, true, true, 0]);
    t('⭐ …and `now H43` NAMES it — the patrol\'s draft clause, remedy "mark it ready" — while `now H48` asks for no label on a draft', [draftPull.text.includes('② now H43 ✗ · now H48 ✓'), draftPull.text.includes('H43: open and GOVERNED on Tier H'), draftPull.text.includes('and it is still a DRAFT'), draftPull.text.includes('Remedy: mark it ready (relay `pr_ready`)'), draftPull.text.includes('It already carries')], [true, true, true, true, false], draftPull.text.slice(-1500));
    const draftDry = await hand(board({ draft: true }), { argv: DRY, send: neverSend });
    t('…under --dry-run too: exit 2, never 7 and never 0, with the same ✗ row — the refusal and its row are the per-round reader\'s signal for a draft', [draftDry.exit, draftDry.text.includes('the pull is a DRAFT'), draftDry.text.includes('② now H43 ✗ · now H48 ✓')], [EXIT_USAGE, true, true]);
    const draftHanded = await hand(board({ draft: true, labels: ['domain:skills', GOVERNED_PR_AWAITING_MERGE_LABEL], requested: ['os-second'] }), { argv: DRY, send: neverSend });
    t('⭐ a draft handed over under the old rule — the label on, the other approver requested — is refused and named the same way, the row saying what it already carries', [draftHanded.exit, draftHanded.text.includes('② now H43 ✗'), draftHanded.text.includes('It already carries the `pm:awaiting-merge` label and a pending review request to `os-second`'), draftHanded.text.includes('under the rule before this one'), writesOf(draftHanded).length], [EXIT_USAGE, true, true, true, 0], draftHanded.text.slice(-1500));
    const draftNoPass = await hand(board({ draft: true, comments: [row(501, '2026-11-08T14:00:00Z', RECORD())] }), { argv: DRY, send: neverSend });
    t('…a draft WITHOUT the PASS is told the record it is short of, and `now H43` is quiet: nobody is told to flip an unreviewed pull', [draftNoPass.exit, draftNoPass.text.includes('② now H43 ✓'), draftNoPass.text.includes('mark it ready')], [EXIT_USAGE, true, false], draftNoPass.text.slice(-900));
    // The clause is printed only past the gate's OWN records check: the patrol's reading (newest ACCEPT, newest same-head
    // PASS) calls these two DUE, the door refuses both, and a refusal never stands beside the advice to flip.
    const draftStale = await hand(board({ draft: true, commitDates: { [HEAD]: '2026-11-08T14:05:00Z' } }), { argv: DRY, send: neverSend });
    t('⭐ a draft whose ACCEPT is OLDER than its head (the PASS names the head) is told to re-make the record, and `now H43` is quiet: no "mark it ready" beside that refusal', [draftStale.exit, handoffOf(draftStale.fake.board).state, draftStale.text.includes('is not newer than the head'), draftStale.text.includes('re-make the record for this head'), draftStale.text.includes('② now H43 ✓'), draftStale.text.includes('mark it ready'), draftStale.text.includes('still a DRAFT')], [EXIT_USAGE, 'due', true, true, true, false, false], draftStale.text.slice(-1500));
    const OPEN_FINDING = PASS().replace('No must-fix, no should-fix.', 'S1 (should-fix) — the read-back skips the label.');
    const draftOpen = await hand(board({ draft: true, comments: [row(501, '2026-11-08T14:00:00Z', RECORD()), row(502, '2026-11-08T14:10:00Z', OPEN_FINDING)] }), { argv: DRY, send: neverSend });
    t('⭐ a draft whose same-head PASS names an OPEN finding is told the record is not PASS, and `now H43` is quiet: the fix moves the head, so the flip is not what is owed', [draftOpen.exit, handoffOf(draftOpen.fake.board).state, draftOpen.text.includes('is not PASS: it reads PASS but names 1 open must-fix/should-fix finding(s)'), draftOpen.text.includes('② now H43 ✓'), draftOpen.text.includes('mark it ready'), draftOpen.text.includes('still a DRAFT')], [EXIT_USAGE, 'due', true, true, false, false], draftOpen.text.slice(-1500));
    // There the bounce leg is quiet too (the newest record carries the open finding). With a clean record of an OLDER head
    // posted after it, the bounce reads clear and the gate's records check alone keeps the clause off the page.
    const draftOpenLate = await hand(board({ draft: true, comments: [...draftOpen.fake.board.comments, row(503, '2026-11-08T14:20:00Z', PASS(OLD_HEAD))] }), { argv: DRY, send: neverSend });
    t('⭐ …and with the bounce leg CLEAR (a later clean record of an older head): still "not PASS", still `now H43 ✓`, still no "mark it ready"', [draftOpenLate.exit, handoffOf(draftOpenLate.fake.board).state, bounceOf(draftOpenLate.fake.board).state, draftOpenLate.text.includes('is not PASS: it reads PASS but names 1 open must-fix/should-fix finding(s)'), draftOpenLate.text.includes('② now H43 ✓'), draftOpenLate.text.includes('mark it ready')], [EXIT_USAGE, 'due', 'clear', true, true, false], draftOpenLate.text.slice(-1500));
    // The two suites are objectstack's (`HANDOFF_SUITES_REPOS`): in any other repository the test side is not judged,
    // and the door and both rows behave as they did before the suites were read (origin/main: a draft is handed over).
    const HOTCRM = ['--repo', 'objectstack-ai/hotcrm', ...argv.slice(2)];
    const hotDraft = await hand(board({ draft: true, checkRuns: {} }), { argv: HOTCRM });
    t('⭐ repos: a hotcrm Tier H DRAFT whose records stand is HANDED OVER as on main — the whole stroke, exit 0, no check run read, the ✓ line naming the repository', [hotDraft.exit, hotDraft.sent[0]?.actions.map((a) => a.op), suiteReads(hotDraft), hotDraft.text.includes('② hand-off suites ✓ — not judged: objectstack-ai/hotcrm carries neither `Test Core` nor `Test UI` (only objectstack-ai/objectstack does)'), hotDraft.text.includes('④ H43 ✓'), hotDraft.text.includes('④ H48 ✓'), hotDraft.fake.board.labels.includes(GOVERNED_PR_AWAITING_MERGE_LABEL), hotDraft.fake.board.requested], [EXIT_OK, ['comment', 'labels_add', 'assign', 'pr_request_reviewers'], 0, true, true, true, true, ['os-second']], hotDraft.text.slice(-1500));
    t('⭐ …where the same draft in objectstack is REFUSED (the case above): exit 2, nothing sent', [draftPull.exit, draftPull.sent.length, argv[1]], [EXIT_USAGE, 0, 'objectstack-ai/objectstack']);
    const hotDry = await hand(board({ draft: true, checkRuns: {} }), { argv: ['--repo', 'objectstack-ai/hotcrm', '--issue', '7', '--handoff', '--dry-run'], send: neverSend });
    t('…and its per-round dry run reads the REQUEST row, as on main: `now H43 ✗ · now H48 ✗`, exit 7 — a missed request is still named there, draft or not', [hotDry.exit, hotDry.text.includes('② now H43 ✗ · now H48 ✗'), hotDry.text.includes('being a DRAFT is neither why this fires nor why it would go quiet'), hotDry.text.includes('and it is still a DRAFT')], [EXIT_HANDOFF_OWED, true, true, false], hotDry.text.slice(-1500));
    const hotReady = await hand(board({ checkRuns: {} }), { argv: HOTCRM });
    t('repos: …and a READY hotcrm pull with no check run of either name is handed over too: nothing is waited for', [hotReady.exit, hotReady.sent.length, suiteReads(hotReady)], [EXIT_OK, 1, 0]);
    t('repos: the door and the rows read ONE list (`handoff-suites.mjs`), objectstack alone, frozen', [Object.isFrozen(HANDOFF_SUITES_REPOS), HANDOFF_SUITES_REPOS.join(), repoCarriesHandoffSuites('objectstack-ai/hotcrm'), repoCarriesHandoffSuites('OBJECTSTACK-AI/objectstack'), repoCarriesHandoffSuites('')], [true, 'objectstack-ai/objectstack', false, true, true]);
    const coreRed = await hand(board(runsOf({ 'Test Core': [suiteRun('Test Core', 9101, { conclusion: 'failure' })] })));
    t('⭐ suites: ready, `Test Core` concluded `failure` — REFUSED, naming that suite and its word, and not the green one', [...refusedShort(coreRed), coreRed.text.includes('`Test Core`: failure'), coreRed.text.includes('`Test UI`:'), coreRed.text.includes('convert it back to draft BEFORE the fix is pushed')], [...REFUSED_SHORT, true, false, true], coreRed.text.slice(-700));
    t('…and on a READY pull short of green both `now` rows are quiet: the draft clause speaks for a draft alone', coreRed.text.includes('② now H43 ✓ · now H48 ✓'), true);
    const uiAbsent = await hand(board(runsOf({ 'Test UI': [] })));
    t('⭐ suites: ready, no `Test UI` run on the head yet — REFUSED, naming it; the seat waits for the ready run', [...refusedShort(uiAbsent), uiAbsent.text.includes('`Test UI`: no check run of that name on the head'), uiAbsent.text.includes('`Test Core`:'), uiAbsent.text.includes('wait for the ready run to finish')], [...REFUSED_SHORT, true, false, true]);
    const uiGoing = await hand(board(runsOf({ 'Test UI': [suiteRun('Test UI', 9102, { status: 'in_progress', conclusion: null })] })));
    t('suites: `Test UI` still in progress — REFUSED, naming it', [...refusedShort(uiGoing), uiGoing.text.includes('`Test UI`: in_progress')], [...REFUSED_SHORT, true]);
    const bothShort = await hand(board(runsOf({ 'Test Core': [], 'Test UI': [suiteRun('Test UI', 9103, { conclusion: 'cancelled' })] })));
    t('suites: both short — both named, each with its own word', [...refusedShort(bothShort), bothShort.text.includes('`Test Core`: no check run of that name on the head; `Test UI`: cancelled')], [...REFUSED_SHORT, true]);
    const uiSkipped = await hand(board(runsOf({ 'Test UI': [suiteRun('Test UI', 9104, { conclusion: 'skipped' })] })));
    t('suites: an aggregate that itself concluded `skipped` is NOT green — only `success` is (the aggregate answers `success` when its path filter skips the shards)', [...refusedShort(uiSkipped), uiSkipped.text.includes('`Test UI`: skipped')], [...REFUSED_SHORT, true]);
    const rerunGoing = await hand(board(runsOf({ 'Test Core': [suiteRun('Test Core', 9105), suiteRun('Test Core', 9106, { status: 'queued', conclusion: null, started_at: '2026-11-08T14:40:00Z' })] })));
    t('⭐ suites: the NEWEST run of a name decides — an older `success` under a newer run still queued is not green', [...refusedShort(rerunGoing), rerunGoing.text.includes('`Test Core`: queued')], [...REFUSED_SHORT, true]);
    const rerunGreen = await hand(board(runsOf({ 'Test Core': [suiteRun('Test Core', 9107, { conclusion: 'failure', started_at: '2026-11-08T14:05:00Z' }), suiteRun('Test Core', 9108, { started_at: '2026-11-08T14:40:00Z' })] })));
    t('…and an older `failure` under a newer `success` IS: the hand-off goes, exit 0', [rerunGreen.exit, rerunGreen.sent.length, rerunGreen.text.includes('`Test Core` concluded success (check run 9108)')], [EXIT_OK, 1, true]);
    const suitesDead = await hand(board({ hooks: { 'check-runs-list': [{ status: 502 }] } }));
    t('⭐ suites: a check-run read that did not answer is exit 3, zero writes — NOT MEASURED is never green', [suitesDead.exit, suitesDead.sent.length, writesOf(suitesDead).length, suitesDead.text.includes('`Test Core`: not read')], [EXIT_PREREQUISITE, 0, 0, true]);
    const fullPage = await hand(board(runsOf({ 'Test UI': Array.from({ length: HANDOFF_SUITE_RUNS_PAGE_SIZE }, (_, i) => suiteRun('Test UI', 9200 + i)) })));
    t('…and a FULL page of one name may hide the newest run: exit 3, never a pass on the rows it did list', [fullPage.exit, fullPage.sent.length, fullPage.text.includes('`Test UI`: not read')], [EXIT_PREREQUISITE, 0, true]);
    const green = await hand(board());
    t('⭐ suites, the PASS: ready, both names `success` on the head — the stroke is sent whole, exit 0, the ✓ line naming both check runs and the head', [green.exit, green.sent[0]?.actions.map((a) => a.op), green.text.includes(`② hand-off suites ✓ — the pull is ready and \`Test Core\` concluded success (check run 9001) · \`Test UI\` concluded success (check run 9002) on head \`${HEAD.slice(0, 12)}\``), suiteReads(green), green.text.includes('④ H43 ✓'), green.text.includes('④ H48 ✓')], [EXIT_OK, ['comment', 'labels_add', 'assign', 'pr_request_reviewers'], true, 2, true, true], green.text.slice(-900));
    const draftNoAccept = await hand(board({ draft: true, comments: [row(502, '2026-11-08T14:10:00Z', PASS())] }));
    t('suites are judged LAST: a draft with no `## 席位核对` record is told the record first, never to mark it ready', [draftNoAccept.exit, draftNoAccept.text.includes('no `## 席位核对` record is on the thread'), draftNoAccept.text.includes('mark it ready')], [EXIT_USAGE, true, false]);
    t('the row lines, pure: the same due hand-off prescribes the request on green suites, the FLIP on a draft once the gate\'s records stand (and nothing short of that), and is quiet on a red and an unread', [
      typeof handoffRowLines({ pull: { user: { login: 'x' } }, matched: H_SLICE, approvers: PAIR, reviewed: [], handoff: { ...handoffOf(board()), state: 'due' }, rows: [], suites: GREEN_SUITES }).h43,
      String(handoffRowLines({ pull: { user: { login: 'x' }, head: { repo: { full_name: 'o/r' } }, base: { repo: { full_name: 'o/r' } } }, matched: H_SLICE, approvers: PAIR, reviewed: [], handoff: { ...handoffOf(board()), state: 'due' }, rows: [], suites: handoffSuitesReading({ draft: true }), recordsStand: true }).h43).includes('Remedy: mark it ready'),
      handoffRowLines({ pull: { user: { login: 'x' }, head: { repo: { full_name: 'o/r' } }, base: { repo: { full_name: 'o/r' } } }, matched: H_SLICE, approvers: PAIR, reviewed: [], handoff: { ...handoffOf(board()), state: 'due' }, rows: [], suites: handoffSuitesReading({ draft: true }) }).h43,
      handoffRowLines({ pull: { user: { login: 'x' } }, matched: H_SLICE, approvers: PAIR, reviewed: [], handoff: { ...handoffOf(board()), state: 'due' }, rows: [], suites: handoffSuitesReading({ draft: false, runs: { 'Test Core': [suiteRun('Test Core', 1, { conclusion: 'failure' })], 'Test UI': [suiteRun('Test UI', 2)] } }) }).h43,
      handoffRowLines({ pull: { user: { login: 'x' } }, matched: H_SLICE, approvers: PAIR, reviewed: [], handoff: { ...handoffOf(board()), state: 'due' }, rows: [] }).h43,
    ], ['string', true, null, null, null]);

    // The rule this mode writes is the skill's, pinned as substrings so a reworded rule reds here.
    const skill = readFileSync(new URL(HANDOFF_RULE_PATH, REPO_ROOT), 'utf8');
    const perRound = readFileSync(new URL('.claude/skills/pm-dispatch/references/execution-duties.md', REPO_ROOT), 'utf8');
    t('the skill\'s hand-off line points at this ONE command, the per-round reader (execution-duties 四件读数器) at its dry run, and the author-assign rule it enforces is still the skill\'s', [skill.includes('label-write.mjs --handoff'), perRound.includes('四件读数器:每 PR 跑 `label-write.mjs --issue PR --handoff --dry-run`'), skill.includes('作者是审批人 ⇒ `assign` 它'), skill.includes('Tier S 不交人')], [true, true, true, true]);
  }

  // ── the round's write ledger and `--preflight FILE` ──────────────────────
  battery(PREFLIGHT_BATTERY);
  {
    const PSIG = 'triage@hotlong · hotlong · session_01QSeKYmhU5KEj1nukYhp1Tg';
    const files = {
      '/plan/stamp.md': `${PSIG}\nTriage: lands in area:fleet · touched 2026-12-08T01:10Z`,
      '/plan/clean.md': `${PSIG}\nTriage: lands in area:fleet · touched {{NOW}}`,
    };
    const readText = (p) => {
      if (p in files) return files[p];
      throw new Error(`ENOENT: no such file, open '${p}'`);
    };
    const HAND = [{ event: 'labeled', label: { name: 'priority:p3' }, actor: { login: 'hotlong', type: 'User' }, performed_via_github_app: null, created_at: '2026-12-01T00:00:00Z' }];
    const boards = () => ({
      40245: fakeBoard({ number: 40245, labels: ['pm:dispatched', 'area:ai'], assignees: ['os-bob'] }),
      35769: fakeBoard({ number: 35769, labels: ['pm:queue', 'priority:p3'], events: HAND }),
      7: fakeBoard({ number: 7, labels: ['pm:queue'] }),
    });
    const drive = async (plan) => {
      const b = boards();
      const call = (path, init) => b[Number(path.match(/\/issues\/(\d+)/u)?.[1])].call(path, init);
      const r = await runPreflight(plan, { call, route: DIRECT_ROUTE, readText, now: () => new Date('2026-12-08T09:00:00Z') });
      return { ...r, writes: Object.values(b).flatMap((x) => x.calls).filter((c) => c.method !== 'GET').length, text: r.lines.join('\n') };
    };
    const TONIGHT = [
      '# the three refusals of one night, planned before the round writes',
      'post-stamped --comment=40235 --file=/plan/stamp.md',
      'node scripts/pm/label-write.mjs --issue 40245 --add pm:queue --remove pm:dispatched',
      'label-write --issue 35769 --add priority:p2 --remove priority:p3',
      'label-write --issue 7 --add domain:skills',
      '',
    ].join('\n');
    const night = await drive(TONIGHT);
    t('⭐ the Done-when: a bare past stamp, `pm:queue` on an assigned card and a hand-set grade without `Ruling-ref:` are ALL refused in one run, exit 2, the clean row passing', [night.exit, night.rows.map((r) => r.verdict)], [EXIT_USAGE, ['refused', 'refused', 'refused', 'pass']]);
    t('…each refusal is the act\'s own text: the stamp contract, the parked-holder rule, the hand-set rule naming the grade marker', [(night.rows[0]?.lines ?? []).join(' ').includes('stamp-contract'), (night.rows[1]?.lines ?? []).join(' ').includes(PARKED_RULE), (night.rows[2]?.lines ?? []).join(' ').includes(HAND_SET_RULE) && (night.rows[2]?.lines ?? []).join(' ').includes(GRADE_RULING_MARK)], [true, true, true]);
    t('⛔ nothing is sent: zero non-GET calls on every board, and the summary says so with every refused row listed', [night.writes, night.text.includes('⛔ nothing sent'), night.text.includes('PREFLIGHT: 3 refused · 0 not judged · 1 pass, of 4.')], [0, true, true]);
    const mixed = await drive(['label-write --issue nope', 'close-cards --plan p.json', 'post-stamped --comment=1', 'label-write --issue 7 --add x --preflight q'].join('\n'));
    t('a row that does not parse, a post-stamped row with no --file and a nested --preflight are refused; a close-cards row is NOT judged and names its own dry run', [mixed.exit, mixed.rows.map((r) => r.verdict), String(mixed.rows[1]?.lines?.[0]).includes('close-cards.mjs --dry-run')], [EXIT_USAGE, ['refused', PREFLIGHT_UNREAD, 'refused', 'refused'], true]);
    const dirIc = mkdtempSync(join(tmpdir(), 'label-write-preflight-'));
    try {
      writeFileSync(join(dirIc, 't.md'), 'a title\n', 'utf8');
      writeFileSync(join(dirIc, 'b.md'), `${PSIG}\n\nA body.\n`, 'utf8');
      const ic = await drive([`issue-create --repo o/r --title-file ${join(dirIc, 't.md')} --body-file ${join(dirIc, 'b.md')}`, `issue-create --repo o/r --title-file ${join(dirIc, 't.md')}`].join('\n'));
      t('an issue-create row is judged by its own --dry-run in a child: a whole filing passes, one with no body is refused by its own words', [ic.rows.map((r) => r.verdict), (ic.rows[1]?.lines ?? []).join(' ').includes('a body is required')], [['pass', 'refused'], true]);
    } finally {
      rmSync(dirIc, { recursive: true, force: true });
    }
    const clean = await drive(['label-write --issue 7 --add domain:skills', 'post-stamped --comment=7 --file=/plan/clean.md'].join('\n'));
    const unread = await drive('close-cards --plan p.json');
    t('a plan where every row would go out is exit 0; one with an unjudged row and no refusal is exit 3, ⛔ never a pass', [clean.exit, clean.text.includes('Every row would go out as planned'), unread.exit], [EXIT_OK, true, EXIT_PREREQUISITE]);
    t('the plan grammar: `node`, a path and `.mjs` are dropped; blank and `#` lines are no row', [parsePreflightLine('node scripts/pm/post-stamped.mjs --comment=1')?.tool, parsePreflightLine('  # note'), parsePreflightLine('')], ['post-stamped', null, null]);
    const hushed = async (argv) => {
      const err = console.error;
      console.error = () => {};
      try {
        return await main(argv);
      } finally {
        console.error = err;
      }
    };
    t('the CLI: --preflight with no file, or beside another flag, is usage; it is never parsed as a label write', [await hushed(['--preflight']), await hushed(['--preflight', 'p.txt', '--issue', '7'])], [EXIT_USAGE, EXIT_USAGE]);

    const dir = mkdtempSync(join(tmpdir(), 'label-write-ledger-'));
    try {
      const ledger = join(dir, 'round.jsonl');
      const child = spawnSync(process.execPath, [SELF_PATH, '--repo', 'o/r', '--issue', '7', '--add', 'x'], { encoding: 'utf8', env: { ...process.env, PM_WRITE_LEDGER: ledger, GITHUB_TOKEN: '', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '' } });
      const row = (() => {
        try {
          return JSON.parse(readFileSync(ledger, 'utf8').trim());
        } catch {
          return {};
        }
      })();
      t('⭐ the ledger line: a run with PM_WRITE_LEDGER set appends tool, target, exit, class and the refusal\'s first line', [child.status, row.tool, row.target, row.exit, row.class, row.prescription], [EXIT_PREREQUISITE, 'label-write', 'o/r#7', EXIT_PREREQUISITE, 'prerequisite', 'label-write: PREREQUISITE NOT MET — no GITHUB_TOKEN / GH_TOKEN in the environment.']);
      t('…a dry run and a preflight are booked dry (not counted as writes); a usage line has no target', [ledgerSpec(['--issue', '7', '--add', 'x', '--dry-run']).dryRun, ledgerSpec(['--preflight', 'p']).dryRun, ledgerSpec(['--issue', 'x']).target], [true, true, null]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const own = readFileSync(SELF_PATH, 'utf8');
    // The re-execs: `main`'s here, and `--preflight`'s in its sibling module.
    const preflightSource = readFileSync(new URL('./label-write.preflight.mjs', import.meta.url), 'utf8');
    t('structural: the entrypoint runs main under the ONE writer (`round-open.mjs`), and every re-exec hands its line to the child', [/withWriteLedger\(ledgerSpec\(argv\), \(\) => main\(argv\)\)/u.test(own), [own, preflightSource].map((s) => (s.match(/return ledgerDelegated\(relayed\);/gu) ?? []).length), /function\s+withWriteLedger\b/u.test(own)], [true, [1, 1], false]);
  }

  // ── the floor, BEFORE the verdict ────────────────────────────────────────
  const declared = Object.keys(SELF_TEST_BATTERIES);
  const floor = [];
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    floor.push(`the battery ledger declares ${declared.length} batteries, below its floor of ${SELF_TEST_BATTERY_FLOOR} — a section that stopped being declared is a section nothing floors.`);
  }
  for (const [name, count] of batteryCases) {
    if (name in SELF_TEST_BATTERIES) continue;
    floor.push(`self-test battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.`);
  }
  for (const name of declared) {
    const count = batteryCases.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floor.push(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. The verdict below would have claimed those cases hold.`
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  for (const message of floor) cases.push({ name: message, ok: false, detail: '' });

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) console.error(`  ✗ ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  if (failed.length) {
    console.error(`✗ label-write self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    selfTestReachedVerdict = true;
    return 1;
  }
  console.log(
    `✓ label-write self-test: ${cases.length} cases pass across ${declared.length} batteries — the union/difference ` +
      'arithmetic, the ONE-OF refusal, the idempotent DELETE, the stripped-underneath re-add-and-report, the mismatch ' +
      'exit, the rate-limit non-fallback, the assignee echo on the whole-set PATCH, and the silent-claim release: the two ' +
      'fixture cards (a knock older and younger than RECLAIM_AFTER_HOURS on the SERVER clock), ONE relay stroke, RELAY-ONLY — never a direct write.',
  );
  selfTestReachedVerdict = true;
  return 0;
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Route node's `fetch` through the session proxy before the first request
 * (#13544). It has to be a re-exec: the flag is read at process START, so an
 * assignment after this point leaves every request on the bypassed route — and
 * a bypassed route answers 401 authenticated, which reads exactly like a
 * credential problem and is not one.
 */
function rearmThroughProxy(args) {
  // `guard` is THIS tool's own variable (#18939). Without it the plan read the
  // patrol's shared name straight out of `process.env`, so a sibling
  // instrument's inherited guard answered "already re-armed" here — silently —
  // and the un-re-armed run then bypassed the proxy and answered 401 Bad
  // credentials, a false story about the credential. The own-guard `if` that
  // used to sit below was never reached for that case; the plan's own branch
  // now covers it, and PRINTS the variable through `plan.hint`.
  const plan = proxyRearmPlan({
    env: process.env,
    execArgv: process.execArgv,
    flagSupported: process.allowedNodeEnvironmentFlags.has(PROXY_FLAG),
    guard: PROXY_REARM_GUARD,
  });
  if (plan.hint) {
    console.error(`ℹ️  ${plan.reason}. A refusal below may be about the route, not this container.`);
    return null;
  }
  if (!plan.rearm) return null;
  console.error(`ℹ️  re-exec with ${plan.flag}: ${plan.reason}.`);
  const quiet = process.allowedNodeEnvironmentFlags.has('--disable-warning') ? ['--disable-warning=UNDICI-EHPA'] : [];
  const child = spawnSync(process.execPath, [plan.flag, ...quiet, SELF_PATH, ...args], {
    stdio: 'inherit',
    env: { ...process.env, [PROXY_REARM_GUARD]: '1' },
  });
  if (typeof child.status === 'number') return child.status;
  console.error(`⚠️  could not re-exec with ${plan.flag} (${child.error?.message ?? 'no exit status'}); continuing in-process — every request will bypass the proxy.`);
  return null;
}

// ---------------------------------------------------------------------------
// `--preflight FILE` lives in `label-write.preflight.mjs`, handed what this file owns.
// ---------------------------------------------------------------------------

const preflight = preflightFor({ parseOptions, runLabelWrite, runRelease, rearmThroughProxy, USAGE, TOKEN, EXIT_OK, EXIT_USAGE, EXIT_PREREQUISITE, EXIT_HANDOFF_OWED });
export const { preflightRow, runPreflight } = preflight;
const { preflightMain } = preflight;

export async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return EXIT_OK;
  }
  if (argv.includes('--self-test')) return selfTest();
  const preflightAt = argv.findIndex((a) => a === '--preflight' || a.startsWith('--preflight='));
  if (preflightAt >= 0) return preflightMain(argv, preflightAt);

  const parsed = parseOptions(argv);
  if (!parsed.ok) {
    console.error(`label-write: ${parsed.error}\n`);
    console.error(USAGE);
    return EXIT_USAGE;
  }

  if (!TOKEN) {
    console.error(
      'label-write: PREREQUISITE NOT MET — no GITHUB_TOKEN / GH_TOKEN in the environment.\n' +
        '  ⛔ NOT MEASURED: nothing was read and nothing was written.',
    );
    return EXIT_PREREQUISITE;
  }

  const relayed = rearmThroughProxy(argv);
  if (relayed !== null) return ledgerDelegated(relayed);

  const result = parsed.options.release ? await runRelease(parsed.options, {}) : await runLabelWrite(parsed.options, {});
  if (parsed.options.json) {
    console.log(
      JSON.stringify(
        {
          repo: result.repo,
          issue: result.issue,
          mode: result.mode ?? 'labels',
          exit: result.exit,
          labels: result.labels?.target ?? null,
          assignees: result.assignees?.target ?? null,
          fallbackUsed: Boolean(result.fallbackUsed),
          reAdded: result.reAdded ?? [],
          transport: result.transport ?? null,
          relay: result.relay ? { state: result.relay.state, run: result.relay.run ?? null, request_id: result.relay.requestId ?? null } : null,
          ...(result.mode === 'release' ? { refusal: result.refusal ?? null, remainingMs: result.remainingMs ?? null, comment: result.comment ?? null, resume: result.resume ?? null } : {}),
          ...(result.mode === 'fold' ? { refusal: result.refusal ?? null, comment: result.comment ?? null, land: parsed.options.land } : {}),
          httpCalls: result.httpCalls,
        },
        null,
        2,
      ),
    );
  }
  return result.exit;
}

/** The class each exit is booked under in the round's write ledger (`round-open.mjs` `withWriteLedger`). A function, ⛔ never a
 * top-level constant: some exits are imported across the dispatch/post-stamped cycle and are not initialised at load. */
export const ledgerExits = () => ({ [EXIT_USAGE]: 'refused', [EXIT_PREREQUISITE]: 'prerequisite', [EXIT_READ_BACK_MISMATCH]: 'read-back-mismatch', [EXIT_PLATFORM_REFUSAL]: 'platform-refusal', [EXIT_UNCONFIRMED]: 'unconfirmed', [EXIT_HANDOFF_OWED]: 'handoff-owed' });

/** The ledger line's target and dry-run flag for one command line: `owner/name#N`, or null when it does not parse. */
export function ledgerSpec(argv) {
  const preflight = argv.some((a) => a === '--preflight' || a.startsWith('--preflight='));
  const parsed = preflight ? null : parseOptions(argv);
  return { tool: 'label-write', argv, exits: ledgerExits(), dryRun: preflight || Boolean(parsed?.options?.dryRun), target: parsed?.ok ? `${parsed.options.repo}#${parsed.options.issue}` : null };
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  const code = await withWriteLedger(ledgerSpec(argv), () => main(argv));
  if (process.argv.includes('--self-test') && !selfTestReachedVerdict) {
    console.error(
      '\n✗ label-write self-test: selfTest() returned without reaching its verdict, so no success line was\n' +
        'printed. Exiting 0 here would report a self-test that never finished as one that passed.\n',
    );
    process.exit(1);
  }
  process.exit(code);
}

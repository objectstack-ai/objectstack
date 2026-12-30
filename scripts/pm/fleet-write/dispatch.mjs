#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/dispatch — the seat side of the relay: pick the transport, pack
 * ONE stroke into ONE `repository_dispatch`, send it, and wait for its run.
 *
 *   node scripts/pm/fleet-write/dispatch.mjs --repo owner/name --actions-file actions.json [--session session_…] [--json]
 *   node scripts/pm/fleet-write/dispatch.mjs --repo owner/name --actions-file actions.json --dry-run   # pack and print, send nothing
 *   node scripts/pm/fleet-write/dispatch.mjs --self-test                                                # offline, no network
 *
 * ## Why a seat cannot write as the fleet directly, and what this does instead
 *
 * A cloud seat's egress proxy REPLACES every `Authorization` header with the
 * session's own token and refuses the `/app/**` path the token minter needs,
 * so `fleet-token.mjs` cannot mint there and a minted token could not be used
 * there. What the proxy does pass is `POST /repos/{board}/dispatches` with the
 * session token — measured 204 — and GitHub Actions is the broker a cloud seat
 * can reach. So a seat packs the SAME requests it would have sent directly
 * into one payload (`validate.mjs` judges it before it leaves), dispatches it
 * to the board repo, and `.github/workflows/fleet-write.yml` there, or the
 * always-on service, executes it as `objectstack-fleet[bot]` against
 * `payload.repo`.
 *
 * ## Two routes behind `dispatch`
 *
 * A stroke goes to the always-on service while that says it is writing and takes every op in it, and to the relay
 * otherwise; so do a stroke paced as a batch and, but for `TEXTLESS_OPS`, one for a private repository.
 * `service-route.mjs` owns the choice, the service's event type and where its answer is read;
 * `OS_FLEET_ROUTE=relay` keeps every stroke on the relay, and `OS_FLEET_ROUTE=service` takes the service while it is on
 * trial. What this file says of a run holds for the service's check run.
 *
 * ## The transport selector — `OS_FLEET_TRANSPORT` ∈ direct | dispatch | auto
 *
 * `direct` is today's path (the tool's own requests with the token it holds);
 * `dispatch` is the relay; `auto` (the default) is `dispatch` only when ALL
 * THREE hold, and `direct` otherwise:
 *
 *   ① the cloud discriminator — `CCR_AGENT_PROXY_ENABLED=1`, the variable that
 *      names the very proxy whose header replacement makes the direct path
 *      unusable, present in every cloud container measured and absent on a
 *      developer's machine and on a runner (⛔ not the proxy port: a port is a
 *      fact about one container's boot, and nothing about identity);
 *   ② the seat's session — the `session_…` id the envelope carries and the
 *      run's summary names. A cloud seat's is READ FROM THE CONTAINER: the
 *      harness sets `CLAUDE_CODE_REMOTE_SESSION_ID=cse_<id>`, and `session_<id>`
 *      is the seat's own id (`sessionSource`). `OS_FLEET_SESSION` OVERRIDES it
 *      (a local checkout, a test) — explicit wins, and an explicit value that
 *      is malformed is refused, never replaced by the container's. The route's
 *      reason names which source was read. ⛔ No documented spelling prefixes a
 *      write with `OS_FLEET_SESSION=…`: the seats' allow rules are literal
 *      command prefixes, and a leading assignment matches none of them;
 *   ③ the relay is LIVE on the board — BOTH the file and its Actions state:
 *      `GET /repos/{board}/contents/.github/workflows/fleet-write.yml?ref=main`
 *      answers 200, AND `GET /repos/{board}/actions/workflows/fleet-write.yml`
 *      answers 200 with `state === 'active'`. Read ONCE per process and cached,
 *      and only reached once ① and ② hold, so a seat outside the cloud never
 *      makes it. The read is judged in THREE buckets, not two:
 *        - LIVE: 200 + `active` ⇒ `dispatch`;
 *        - DEFINITELY NOT LIVE — exactly two signals: the file's GET answers
 *          404 (no relay on the board), or the state is `disabled_manually`
 *          (the maintainer's KILL SWITCH: disabling the workflow in the Actions
 *          UI turns every seat back to `direct` with no prompt or environment
 *          change) ⇒ `direct`, with ONE printed line naming the signal;
 *        - INDETERMINATE — any other status (401, 403, 5xx …), a 200 without a
 *          readable state, any other state, or no answer ⇒ a PREREQUISITE
 *          refusal (exit 3) naming the status and the read. ⛔ Never `direct`:
 *          an unreadable relay is not evidence the relay is gone, and falling
 *          back would exchange the fleet identity for the seat's personal
 *          account without its say-so — the shape that put two seat accounts
 *          on the platform's abuse ledger in one day. The seat re-runs or fixes
 *          its route; `OS_FLEET_TRANSPORT=direct` is the ONLY way to write as
 *          the personal account in a cloud container, and the tool prints it.
 *
 *      ⛔ The read runs only BEHIND the proxy: node's fetch does not read
 *      `HTTPS_PROXY`, and a read from a process that is not re-exec'd with
 *      `--use-env-proxy` leaves the container unproxied and answers 401 for a
 *      relay that is alive — the very reading that once turned a seat `direct`
 *      mid-session. `relayLive` therefore refuses to read at all from such a
 *      process (INDETERMINATE, naming the flag), and every tool re-execs before
 *      it resolves the route, `--dry-run` and `--route` included.
 *
 * ① or ② failing ⇒ `direct`, with ONE printed line naming the failed condition,
 * and ⛔ no 90 s wait on that path: a seat outside the cloud gets today's
 * behaviour at today's speed. Every selection PRINTS which transport it took
 * and why; a silent choice between two identities is the one thing this file
 * must never make.
 *
 * An explicit `OS_FLEET_TRANSPORT=dispatch` stays STRICT: a missing session or
 * a relay that is not live — definitely or indeterminately — is a PREREQUISITE
 * refusal (exit 3), never an invented value and never a silent fall-back to
 * `direct` — the operator asked for the relay, and the fall-back would change
 * the identity every write is booked against. `OS_FLEET_RELAY_LIVE=1|0`
 * overrides condition ③ FOR TESTS (the self-tests and with-fleet's), and says
 * so when it is read.
 *
 * ## The run-poller, and the two ceilings
 *
 * A dispatch answers 204 whether or not anything listens — measured on the
 * board repo with zero listeners: 204, zero runs. So acceptance proves
 * nothing; the run does. After the POST this file polls
 * `GET /repos/{board}/actions/runs?event=repository_dispatch` for the run whose
 * name carries the request id (`run-name: fleet-write <request_id>`), then
 * polls that run until it completes:
 *
 *   `OS_FLEET_DISPATCH_START_MS`    how long a run may take to APPEAR (default 390 s, `DECLARED_NEVER_STARTED_AFTER_MS`);
 *   `OS_FLEET_DISPATCH_TIMEOUT_MS`  how long, from the dispatch, it may take to COMPLETE (default 8 min);
 *   `OS_FLEET_DISPATCH_POLL_MS`     the poll interval (default 5 s).
 *
 * While it waits it prints one progress line a minute (`waitProgressText`), so
 * a runner backlog reads as a wait, not a hang. On either ceiling the answer is
 * `UNCONFIRMED` with the run URL when there is one, exit `EXIT_UNCONFIRMED`
 * (6): ⛔ never silent, ⛔ never auto-retried — a retry of a dispatch that may
 * still run is a double write.
 *
 * Unless the run can no longer run: the relay DEAD-LETTERS a run whose job
 * starts more than the payload's limit after the dispatch (zero writes) — the
 * `dead_letter_ms` `packRequest` declares (`DECLARED_DEAD_LETTER_MS`, 6 min),
 * or the legacy `DEAD_LETTER_MS` for a payload that declares none — judged on
 * the payload's `dispatched_at`, which `sendFleetWrite` stamps with the very
 * clock reading it measures from, after the pace turn is held and immediately
 * before the fetch. So a no-run on a run-list page that is not full
 * (`RUN_LIST_PAGE`), or a run still unstarted (`NOT_STARTED_RUN_STATUSES`), READ at least
 * the SENT payload's never-started point after the dispatch (its limit plus
 * `CLOCK_SKEW_MS`: 390 s declared, 150 s undeclared) is a run that will never write: the result carries `neverStarted: true` and
 * `unconfirmedText` says NEVER STARTED, a resend is safe. The exit stays 6 —
 * nothing was written, and a sender that reads exit codes reads one ladder. A
 * run that started is never covered, and an unreadable run list is no reading.
 * The default start window IS that reading point, so after a 204 a default
 * no-run read off a page that is not full is a never-started one; an override
 * below it gives the guarantee up, and so does a lost answer (below). The
 * ordering, the numbers and the measured margin live in `dead-letter.mjs`. ⛔ And never fallen back from,
 * under ANY transport request, `auto` included: a run that has not appeared
 * yet is evidence of the wait and of nothing else — the relay may be queued —
 * so a direct write after an accepted dispatch exchanges the fleet identity
 * for the seat's personal account without its say-so, and may land the same
 * write twice when the run does execute. Whether the board LISTENS is
 * condition ③'s question, answered before anything is sent (the workflow
 * file's 404 turns `auto` direct, said out loud); once a dispatch is accepted
 * the only answers are the run's. A run that appeared and FAILED is never
 * fallen back from either — the relay refused or half-wrote, and a direct
 * retry would write twice. Every sender is held to this in ONE place: the
 * no-run conformance below.
 *
 * ## A lost answer is not a refusal
 *
 * Only a 4xx says that GitHub did not take the dispatch: `refused`, nothing ran, no run list read. No HTTP answer at
 * all, or a 5xx, says nothing about it: GitHub may have taken the request and lost the answer on the way back, and a
 * resend would write twice. So the poller goes on to look for the run (or the service's check run) by request id, in
 * the same start window. A run that is found proves the dispatch was taken, and everything after it is as after a 204.
 * None is `no-run` with `unacknowledged` naming what came back: exit 6, "read the target before any resend". ⛔ It is
 * never NEVER STARTED, however late the reading: that sentence says a resend is safe, and it rests on a run list that
 * is right about a dispatch GitHub is known to hold. Here the same outage may be hiding a run that has written.
 *
 * `write-pace.mjs` counts the dispatch as THE write — one POST, paced and
 * leased like any other; the runner's executor paces its own writes there.
 *
 * ## The batch gap — rule ⑤ on the runner, and what one stroke may carry
 *
 * The runner paces on a log that is fresh every run, so a seat's
 * `write-pace.mjs --announce-batch` never reaches it: left alone, a stroke of
 * fifteen `issue_create` actions lands fifteen cards 3 s apart, one identity's
 * burst. So the executor announces rule ⑤ itself when a stroke carries
 * `DEFAULT_BATCH_THRESHOLD` or more content-creating actions —
 * `CONTENT_CREATING_OPS`, read off the op table by `createsContent` (an op
 * whose first request is a REST `POST` carrying prose, or one that creates or
 * moves a card), never listed — and `strokePacing` is the one spelling of what
 * that costs: the writes from the stroke's first through its last
 * content-creating one, each `DEFAULT_BATCH_GAP_MS` after the one before.
 *
 * That pause is the contract, so this side budgets for it:
 *
 *   - the run takes that much longer, so `sendFleetWrite` adds the stroke's
 *     pacing to its completion ceiling and prints one line saying so — a
 *     batched stroke is waited for, ⛔ never reported UNCONFIRMED for pausing
 *     as told;
 *   - the job cannot stretch: `RELAY_JOB_TIMEOUT_MS` (the relay job's
 *     `timeout-minutes`, pinned to the workflow by the self-test) less
 *     `ORDINARY_STROKE_RUN_MS`, the allowance an ordinary stroke has AFTER its
 *     job starts, is what pacing may spend. Both are job-runtime bounds that
 *     start with the job; the completion ceiling starts at the dispatch and
 *     carries the runner wait, so it is never subtracted here — raising it for
 *     a backlog leaves the batch budget where it was. `packRequest` REFUSES
 *     a stroke whose pacing is over it — every sender, before anything leaves
 *     — naming the per-op doors (`BATCH_DOORS`) that pace a batch one card per
 *     stroke behind one seat-side `--announce-batch`; the executor refuses it
 *     again, zero writes, for a sender that skipped the packer. ⛔ The gap is
 *     never shortened to make a stroke fit.
 *
 * A landing stroke (`pr_ready` + `automerge_enable`) and every per-op door's
 * one-card stroke carry fewer content-creating actions than the threshold, so
 * none of this changes them.
 *
 * ## The read-back — the run's `success` is the executor's, not the write's
 *
 * A run concluding `success` proves the executor's requests were ANSWERED 2xx.
 * It does not prove the board holds the bytes this seat sent: measured, a
 * 41,699-byte `issue_patch` body went through a `success` run and was stored
 * with two multi-byte characters replaced by U+FFFD, deterministically on a
 * re-send — and this file said exit 0 both times. The executor cannot catch
 * that from where it stands: whatever reached it is what it wrote and what the
 * platform echoed, so only the SEAT, which holds the bytes it meant, can.
 *
 * So after a `success` run `sendFleetWrite` reads back every action that
 * carried a `body` — `BODY_OPS`, derived from `ops.mjs`, so a new body op is
 * read back the day it lands (`READ_BACK_LOCATORS` must name it, pinned) — and
 * judges the stored bytes against the bytes sent with post-stamped's own
 * `classifyReadBack` / `sentBodyLanded`: the exact-bytes classifier whose
 * declared normalisations (the platform's footer block, a stripped trailing
 * newline) are the ones this fleet measured, ⛔ never a second copy here. It is
 * loaded with a dynamic import because post-stamped imports THIS file
 * statically; a static import back would be a cycle whose evaluation order
 * decides whether either file's constants exist yet. One cell is added, for
 * the one surface post-stamped never writes: a `pr_create` body the platform
 * stored as the bytes sent followed by exactly the session-URL footer block
 * (`PR_CREATE_FOOTER_TAIL`) — `readings-write-shapes.md`'s fourth shape, where the
 * sent body is a strict prefix of the stored one. It forgives an append after
 * EVERY byte sent and nothing inside them.
 *
 * Each action's verdict is one of three, and the locator decides which a
 * missing match may be:
 *
 *   landed        every byte sent is on the platform (identical, or a declared
 *                 normalisation).
 *   not-stored    the object the action wrote was READ and a byte sent is not
 *                 the byte stored at that offset — the result is `failure`
 *                 with `notStored: true`, exit `EXIT_NOT_STORED` (4), naming the
 *                 op, the object and the first differing byte.
 *   unverified    the stored body could not be read, or — for a `comment`,
 *                 which only its content can find — no comment created since
 *                 the dispatch holds the bytes sent. Result `unverified`,
 *                 exit `EXIT_UNCONFIRMED` (6): an object that was not found was
 *                 not measured, so ⛔ it is never called "not stored", and ⛔ never
 *                 success either.
 *
 * ⛔ No retry on a mismatch: a split that happened once happens again on an
 * identical re-send (measured), and a body edit retried writes the damage over
 * and over. `4` means what it means in every other fleet tool — the write
 * HAPPENED and the board disagrees: go READ it.
 *
 * ## The `issue_create` re-list — the repository issue list lags a create
 *
 * A new issue is found by LISTING the repository's issues, and that list lags
 * a create by seconds: measured over five relay filings in one shift, the three
 * whose issue was created 3–4 s before its run completed read back `unfound`
 * while the issue stood on the board with the title sent, byte for byte, and
 * the two created 5 s before read back IDENTICAL. (Not the query: `since` filters
 * on `updated_at`, which a brand-new issue always meets, and `sort=created`
 * puts it first.) So when an `issue_create`'s list ANSWERED and no issue
 * created since the dispatch carries the title sent, the read-back re-reads
 * that same list on the bounded schedule `ISSUE_CREATE_RELIST_DELAYS_MS` names,
 * one printed line per re-list and one when a re-list finds it, before it may
 * say `unfound`. A list that could not be read ends the wait as `unread`, as
 * on the first pass. Every re-list is a READ: ⛔ the create is never re-sent,
 * and an issue the last re-list still lacks is `unfound` — exit 6,
 * UNCONFIRMED, read the board — exactly what it meant before.
 *
 * The re-list is the FALLBACK. The run knows the number it created, and a
 * seat container reads neither the job log (its endpoint answers 302 to blob
 * storage the egress proxy refuses, CONNECT 403) nor the step summary (the
 * job's check run carries a null `output.summary`) — but it does read the
 * check run's ANNOTATIONS, so the run reports the number there (next section).
 * An `issue_create` whose action the run's annotation names is read back AT
 * that number: one GET, no list, no re-list. Only an action no annotation
 * names takes the re-list above.
 *
 * How the callers read the new outcomes — one exit vocabulary, no caller edited:
 *   - `failure` + `notStored` keeps the state every caller already reads as "the
 *     platform did not keep it whole — go READ, never fall back": post-stamped's
 *     `relayExitFor` maps `failure` to its own `EXIT_NOT_STORED` (4); the tools
 *     that call `exitForResult` (issue-create, label-write, issue-transfer,
 *     close-cards) get 4 from it — issue-create's `EXIT_READ_BACK_MISMATCH`.
 *   - `unverified` is a state no caller names, so each falls to its non-success
 *     branch: `exitForResult` answers 6, post-stamped's `relayExitFor` answers
 *     its default 6. Neither is ever a fall-back to direct — no outcome of an
 *     accepted dispatch is (the no-run conformance below) — and neither is 0.
 *   - a stroke carrying no body (labels, assignees, state, a transfer, the
 *     GraphQL ops) reads nothing back and its outcome is unchanged;
 *   - `pr_update_branch` carries no body and is confirmed INSIDE the run — the
 *     executor polls the pull's head off `expected_head_sha`, or measures a
 *     422 as a no-op, before it calls the action landed — so a `success` run
 *     IS that confirmation; the seat reads the new head with one
 *     `GET /repos/{repo}/pulls/{n}` after, and this file reads nothing back;
 *   - `version_pr_runs_approve` carries no body and names no workflow; it is
 *     judged HERE before anything is sent, a dry run included — the pull's
 *     own GET and its head's runs, by `version-pr-runs.mjs`'s fences, the
 *     ones the executor judges again — and confirmed INSIDE the run: every
 *     approved run read back off `action_required`. A refusal here is usage
 *     (2), an unread pull or listing a prerequisite (3), nothing sent;
 *   - `run_rerun_failed` carries no body, names no workflow and is
 *     confirmed INSIDE the run too: the executor judges the five fences on
 *     the run and its pull's current head before its POST, and lands the
 *     action only when the run reads
 *     back as attempt 2 with its failed jobs queued or in progress
 *     (`execute.mjs`, `confirmRerunFailed`). So a `success` run IS that
 *     confirmation and this file reads nothing back; the seat's wrapper
 *     (`scripts/pm/rerun-failed.mjs`) reads the new attempt's job ids after,
 *     as a reading for its note. A run that failed (a fence refused it, or
 *     the re-run did not read back) is exit 5 like any failed run;
 *   - `sub_issue_add` and `sub_issue_remove` carry no body and are confirmed
 *     INSIDE the run too: the executor judges the fences on the two cards
 *     before the write and lands the action only when the parent's own
 *     sub-issue list reads the child back, or no longer does
 *     (`execute.mjs`, `confirmSubIssue`). So a `success` run IS that
 *     confirmation and this file reads nothing back; a run that failed (a
 *     fence refused it, or the list did not settle) is exit 5 like any
 *     failed run. Neither creates content, so a stroke linking an epic's
 *     children is paced at rule ①'s gap, never batched;
 *   - a `pr_create` carrying `assignees` is read back at its body's locator
 *     as before, and its row ALSO carries the pull's `assignees` as the
 *     platform lists them (`assigneesReading`; `--json` carries them too) —
 *     a READING for the seat's report, never a verdict: the leg's landing
 *     was judged inside the run (the executor fails the action when the
 *     answer lists fewer than sent), so a login sent and absent here is
 *     another actor's later write, said on the row's line;
 *   - every `pr_create` row, and an `issue_create` row whose action sent
 *     `labels`, ALSO carries the labels as the platform lists them, the
 *     names sent and any sent name not among them (`labelsReading`;
 *     `--json` carries all three), and its line says them AFTER the
 *     assignees clause (`labelsText`): either "every label sent is among
 *     them", naming the sent set, or a ⚠️ naming each one missing — so a
 *     reader judges "every label sent is listed" from the line alone, which
 *     is the read-back `.claude/agents/os-dev.md` asks of a dev's
 *     `skip-changeset`. A READING, never a verdict, as the assignees are: a
 *     `pr_create`'s labels leg was judged inside the run against its answer
 *     (`labelled`), so a name sent and absent here was removed by a later
 *     write (a whole-set label PUT strips one); an `issue_create`'s labels
 *     ride the create body and no run judges them, so the line says the
 *     create may have dropped one;
 *   - the eight advisory rows that write are NOT read back here, by
 *     construction, and that is no missed case (`advisory_note` and
 *     `advisory_rewrite` have entries of their own below). `advisory_report` and `advisory_create` carry
 *     prose (`summary`, `description`, so each is content-creating for rule
 *     ⑤) but no `body`, and the relay's byte-for-byte read-back cannot apply
 *     to them: the seat cannot read an unpublished advisory, a report or a
 *     draft, until it is the advisory's collaborator, and the
 *     executor must not print the answer's text, which is the only other place
 *     the stored bytes could come back from (`ops.mjs`, the advisory rows). It
 *     is confirmed INSIDE the run — a 2xx carrying a `ghsa_id`, a draft's
 *     reading state `draft` — and the run
 *     names that id in an annotation this file reads and hands on as
 *     `result.annotations.advisories` (`--json`: `advisories`); the seat
 *     reads the advisory with `advisory_read`, and `advisory_collaborators_add`
 *     adds a collaborator only when a maintainer asks for it.
 *     `advisory_collaborators_add`, `advisory_versions`, `advisory_severity`
 *     and `advisory_state` carry no prose and are confirmed inside the run on
 *     their own PATCH answer (every login sent listed, the entries sent
 *     listed, the severity sent stored, the state asked for shown) after the
 *     executor's fences on the advisory. A landed publish also names its id in an advisory annotation,
 *     handed on the same way, and the seat records the run on its seat post.
 *     A run that failed (a fence refused it, or the answer did not show the
 *     result) is exit 5 like any failed run, ⛔ never re-sent;
 *   - `advisory_read` has NO byte read-back either, and needs none: it writes
 *     nothing. Its outcome is the sealed answer, and reading it back IS the
 *     outcome. This file makes the read's key pair (`armAdvisoryReads`: one
 *     X25519 pair per read action, the public half put in the action, the
 *     private half a `KeyObject` held in this process's memory alone — never
 *     exported, never written, never printed, and gone when the process exits;
 *     a `public_key` already in the actions file is refused, because it would
 *     mean a private key kept somewhere). After a `success` run it reads the
 *     read's notice parts off the run's annotations (`readRunAnnotations`),
 *     reassembles them (`assembleAdvisoryReads`: parts 1..n each exactly once)
 *     and opens them with that key (`openRunAdvisoryReads`, `ops.mjs`'s
 *     `openAdvisoryRead`) — ONE page of the answer (`ops.mjs`, "One page a
 *     stroke"). An answer over one page is read on by `pageAdvisoryRead`:
 *     pages 2..n, each its own stroke under a fresh key and request id, each
 *     opened under its own key, then joined only when every page names one
 *     size and digest and the joined bytes hold both; a page that does not
 *     land or open, or pages that do not join, leave the read `unverified`
 *     with nothing printed; a `page` in the actions file is refused, since the
 *     door pages the read itself — handed on as `result.reads`. A read whose parts are
 *     missing, ambiguous, tampered with or sealed for another key or read is
 *     `unverified`, exit 6, and nothing of it is printed. ⛔ The opened text is
 *     printed to THIS process's stdout and only with `--reveal`; never to
 *     stderr, a log, a file or `--json`, which carries its byte count and
 *     field names alone. A run that failed (a fence refused the read, the
 *     seal failed or did not fit) is exit 5; a read writes nothing, so it may
 *     be re-sent with a fresh key;
 *   - `advisory_list` is the same path end to end — the table derives it
 *     into `ADVISORY_READ_OPS` because it requires a `public_key` — and has
 *     NO byte read-back either: its key pair is armed, its parts read back,
 *     reassembled and opened exactly as a read's, under `advisorySealAad`,
 *     which binds the op in place of an advisory's id. Its plaintext is the
 *     padded listing (`ops.mjs`, "The one row that LISTS advisories"); the
 *     open stays byte for byte on it, and `--reveal` alone prints it with its
 *     padding trimmed (`advisoryListDisplay`), that op's display alone;
 *   - `dependabot_list` is the same path again, derived the same way: its
 *     plaintext is the padded listing of the repository's open Dependabot
 *     alerts (`dependabot.mjs`), sealed under its own op's associated data,
 *     and `--reveal` prints it with the listing's display, the pad trimmed;
 *   - `advisory_note` travels the other way and has NO byte read-back here
 *     either: the seat cannot read the advisory it appends to. This file reads
 *     the note from the file `note_file` names, composes its section — the
 *     file's first line, the seat's signature line, then this door's own UTC
 *     stamp (`advisoryNoteStamp`; a typed one is refused), a blank line and the
 *     rest (`advisoryNoteSection`, judged by `advisoryNoteSectionFailure`) —
 *     draws a one-time digest key and seals both to the relay's COMMITTED half
 *     (`ADVISORY_NOTE_RELAY_PUBLIC_KEY`) under the stroke's request id
 *     (`armAdvisoryNotes`, before the packer and the dry-run exit). The action
 *     leaves with `ghsa_id` and `sealed_note` alone; ⛔ the text never enters
 *     the actions file, the payload or a line this file prints. A `sealed_note`
 *     already in the file, a note file that resolves (`realpath`) inside any git
 *     repository or that git cannot place (`advisoryNoteFilePlace`: the
 *     plaintext never lives in a repository's files), or a missing, unreadable
 *     or unjudged note file, is refused (exit 2); a file that passes while the committed half is null is
 *     a prerequisite (exit 3), nothing sent. The executor reads the stored
 *     description back byte for byte and says so in ONE notice — the section's
 *     byte count and its HMAC-SHA256 under the digest key — which this file
 *     confirms against what it sealed (`confirmRunAdvisoryNotes`), handed on as
 *     `result.notes` and `--json`'s `advisory_notes`. Anything else — no
 *     notice, two, another seal's, or no seal in this process — is
 *     `unverified`, exit 6, ⛔ never re-sent: the run's PATCH was sent, so the
 *     seat reads the advisory (`advisory_read`) first;
 *   - `advisory_rewrite` is the note's path end to end, and ONE path — no
 *     second seal, key or confirm (`ops.mjs`, "The one row that REPLACES an
 *     advisory's text"). It requires `sealed_note`, so `ADVISORY_NOTE_OPS`
 *     derives it and `armAdvisoryNotes` seals it; what differs is what is
 *     sealed. The actions file names `summary_file` and/or `description_file`
 *     (`ADVISORY_REWRITE_FILE_KEYS`) — never `note_file` — and each is placed
 *     by `advisoryNoteFilePlace` before it is read, so neither text lives in a
 *     repository's files. `advisoryRewriteCompose` drops the summary's
 *     surrounding whitespace and the description's leading blank lines and
 *     trailing whitespace, adds NO signature line and no stamp — this is the
 *     advisory's public text — spells the fields as one JSON object
 *     (`advisoryRewriteText`) and judges it (`advisoryRewriteFailure`: an
 *     empty description, an empty or multi-line summary, a control character
 *     or the note's byte cap refused, exit 2). The seal is bound to the
 *     rewrite's own associated data (`advisorySealAad`, op
 *     `advisory_rewrite`), so it never opens as a note. The executor's ONE
 *     notice is the note's spelling with op `advisory_rewrite`, its keyed
 *     digest taken over the text the advisory STORES after the PATCH;
 *     `confirmRunAdvisoryNotes` holds it to the digest sealed here, and
 *     anything else is `unverified`, exit 6, ⛔ never re-sent.
 *
 * ## The started run — the one outcome only the seat can name
 *
 * A `workflow_dispatch` action's request is answered 204 with no body, so the
 * executor cannot report the run it started and no annotation carries it.
 * After a `success` run `sendFleetWrite` reads it back here, for every action
 * whose op names a `workflow` (`RUN_OPS`, derived from `ops.mjs`):
 * `GET /repos/{repo}/actions/workflows/{file}/runs?event=workflow_dispatch&branch={ref}`
 * — readable from a seat container as every `/actions/runs` read is — taking
 * the newest run created since the dispatch (`READ_BACK_SLACK_MS` before it,
 * the clock slack the body read-back allows). The platform creates that run
 * seconds after the POST and the relay run completes after the POST, so it is
 * usually listed on the first read; a list that does not carry it yet is
 * re-read every poll interval for `RUN_READ_BACK_WINDOW_MS` from the first
 * read — reads only, ⛔ never a re-send. The row names the run's id, url,
 * actor and how many runs created since the dispatch were candidates (more
 * than one is SAID, never chosen between silently). Found is `landed`, and
 * the result's `runs` carries it (`--json`: `runs`); a list that cannot be
 * read is `unverified` (`unread`); none within the window is `unverified`
 * (`unfound`) — exit `EXIT_UNCONFIRMED` (6) either way: the dispatch was
 * accepted and the run may exist, so go READ the workflow's runs, ⛔ never
 * dispatch again blind.
 *
 * The Version Packages refresh is such a stroke — an actions file of
 * `[{ "op": "workflow_dispatch", "workflow": "release.yml", "ref": "main",
 * "inputs": { "refresh_version_pr": true } }]`, the one inputs object the op
 * table admits for that file (`WORKFLOW_DISPATCH_BY_REPO`, `ops.mjs`): it
 * starts the bookkeeping lane alone, and its run is read back from
 * `release.yml`'s own run list the same way. Any other inputs are refused here
 * before anything is sent. cloud's staging deploy is the same stroke sent with
 * `--repo objectstack-ai/cloud` — `[{ "op": "workflow_dispatch", "workflow":
 * "deploy-staging.yml", "ref": "main", "inputs": { "apps": "affected" } }]` —
 * and its run is read back from CLOUD's run list, the stroke's own target; the
 * same file on any other repository is refused here. cloud's forced full battery
 * is that stroke with `"workflow": "test.yml"` and `"inputs": { "force_tests": true }`.
 *
 * ## The no-run conformance — every sender, one answer
 *
 * The rule above lives in each caller's own control flow, where a later edit
 * can quietly re-open a direct path after the dispatch, so it is pinned once,
 * for all of them, in this file's self-test:
 *
 *   - a SENDER is any file under `scripts/` other than this one that names
 *     `sendFleetWrite`, discovered from the source on every run — never a
 *     hand-kept list, so a tool added later is held to this the day it lands;
 *   - every sender exports `relayMissProbe({ route, send, pace })`: ONE write
 *     through its real write path against its own offline fake platform, on
 *     the route, the sender and the throttle the conformance hands in,
 *     answering `{ exit, calls, text }` — the exit, every request that left
 *     the process directly (`METHOD /path`), and what it printed;
 *   - the conformance drives each with a dispatch the platform ACCEPTS (204)
 *     and a run that never appears, under `auto` and under an explicit
 *     `dispatch`, with a run that never completes under `auto`, and with a
 *     dispatch whose answer was lost and no run under `auto`, through
 *     the real `sendFleetWrite` over a fake platform. Each must answer exit
 *     `EXIT_UNCONFIRMED`, after exactly ONE dispatch, with ZERO direct writes
 *     (any request but a GET), printing the shared `unconfirmedText` sentence;
 *   - the control drives each under `direct`: at least one direct write and no
 *     dispatch — so the empty list above is a measurement, never a recorder
 *     that sees nothing. A RELAY-ONLY sender — one exporting
 *     `relayOnly = true` because its op has no direct path at all
 *     (`rerun-failed.mjs`: the relay's executor is where its fences are
 *     authoritative) — answers the control the other way round: under
 *     `direct` it refuses with a PREREQUISITE exit, ZERO direct writes and
 *     no dispatch, and the recorder holds the reads it made first, so its
 *     empty write list is a measurement too;
 *   - a sender without the probe fails the pin until it carries one and gives
 *     the same answer. ⛔ There is no third, quieter answer to an accepted
 *     dispatch with no run. This file's own CLI (`with-fleet.sh --actions`
 *     execs it) has no direct path at all and is pinned beside them.
 *
 * ## The run's annotations — the numbers a seat CAN read
 *
 * (An `advisory_report` or `advisory_create` that landed is annotated too, and so is a landed publish — an
 * `advisory_state` to `published`, its other moves never — with its own message —
 * `fleet-write action=<i> op=<op> ghsa_id=<id>`, spelled by
 * `relayAdvisoryAnnotationMessage` and read by `parseRelayAdvisoryAnnotation`,
 * the id and nothing else — and `readRunAnnotations` hands those rows on as
 * `advisories`. Everything below is the card ops' half.)
 *
 * `execute.mjs` prints, for every action whose op is in `ANNOTATED_OPS` (the
 * ops that create or move a card) and whose request LANDED, ONE workflow
 * command — a `notice` titled `fleet-write <op>` whose message is
 * `fleet-write action=<i> op=<op> number=<n> url=<url>`, the number and url
 * taken from the platform's ANSWER to that request (the created issue's
 * `number` / `html_url`, the `transferIssue` answer's `issue.number` /
 * `issue.url`), never from the request. The runner turns it into an
 * annotation on the job's check run. After a success run carrying such an
 * op, `sendFleetWrite` reads them — `GET /repos/{board}/actions/runs/{id}/jobs`
 * (a job's id is its check run's id, measured) then
 * `GET /repos/{board}/check-runs/{id}/annotations`, both measured readable
 * from a seat container — and hands them on as `result.annotations`; a
 * caller that needs a card's number (`issue-create.mjs`, `issue-transfer.mjs`)
 * reads it there first. `relayAnnotationMessage` spells the message and
 * `parseRelayAnnotation` reads it — ONE spelling for the writer and every
 * reader; the executor emits only a message the parser reads back as what it
 * meant. A parsed row is used only when the stroke's action at its index has
 * its op and its url names the repository that op lands the card on
 * (`matchRunAnnotations`); two different rows for one action are neither.
 *
 * Absent is an ordinary state, never a failure, and always said: a relay
 * older than the emission, an annotation read that does not answer, or an
 * action past the platform's cap — 10 notice annotations per step and 50 per
 * job (actions/toolkit `docs/problem-matchers.md`), the rest dropped without
 * a word, so of a stroke carrying more than ten such ops only the first ten
 * are named. Each reader then takes its fallback: the re-list here, the
 * redirect or the title in `issue-transfer.mjs`, the title in
 * `issue-create.mjs`. ⛔ No second read path beyond that fallback, and ⛔ not
 * a gate: an annotation only ever replaces a search for a number.
 *
 * ## A seat's EDIT of its own artefact opens with its signature (#27113)
 *
 * The relay writes as one bot login, so the text is the only place a reader learns who wrote it. The
 * seat-authored writers refuse a body whose first non-empty line is not the seat's signature,
 * `LANE@ACCOUNT · ACCOUNT · SESSION` (`readSignatureLine`, `check-half-states.mjs`, whose banner carries the shape and
 * the ruling). This door owns the half no other writer covers: a `comment_edit` or an `issue_patch` carrying a
 * `body` in an actions file a seat hands it (`unsignedEditBodies`) — refused as usage (2) before anything is
 * packed or sent, a dry run included. Three things it deliberately leaves alone:
 *
 *   - a body a SCRIPT generates and rewrites whole, recognised by the marker line its generator writes first
 *     (`GENERATED_BODY_MARKERS`: the fleet roster's) — the ruling keeps generated cards out of scope;
 *   - `comment` and `issue_create`, whose seat doors (`post-stamped.mjs`, `issue-create.mjs`) refuse first, and an
 *     `issue_patch` that carries no body;
 *   - `pr_create`: a pull request body's first line is `Fixes #n`, a closing keyword the platform reads there, and
 *     the ruling is about posts, not pull request bodies.
 *
 * The library path (`packRequest`) is not judged here: its callers are the tools above, each of which judges
 * its own body first.
 *
 * ## A pull request's body, rewritten by the seat after round 1 — signed on its LAST line (#29145)
 *
 * The dev writes a PR body once, at `pr_create`; a later rewrite (a review's "bring the body to the new head") is
 * the seat's, through an `issue_patch` on the pull's number. Its line 1 belongs to the attribution comment and
 * the `Fixes #n` line, as at `pr_create`, so that body joins `pr_create` outside the first-line rule — the same
 * scope the ruling above draws, extended from the create to the edit — and carries the signature at its other
 * end instead: the LAST non-empty line is the trailer `<!-- signed: LANE@ACCOUNT · ACCOUNT · SESSION -->`
 * (`PR_BODY_TRAILER_SHAPE`), whose inside parses with the same `readSignatureLine` (`readPrBodyTrailer`). An
 * HTML comment because the body is rendered: a visible signature line would sit under the prose a maintainer
 * reads. Three rules, in the order `main` applies them:
 *
 *   - an `issue_patch` body that opens with the signature passes exactly as before, whatever it targets — no read;
 *   - one that carries neither the signature line nor the trailer is refused as usage (2) before anything is read,
 *     the refusal naming both shapes — it is wrong whether its target is an issue or a pull request;
 *   - one that carries only the trailer (`pullRequestBodyCandidates`) is judged by READING THE PLATFORM, never by
 *     its content: `GET /repos/{repo}/issues/{issue}` (the read-back's own locator for this op) answering 200 with
 *     a `pull_request` key passes; 200 without one is an ISSUE, whose body stays under the first-line rule —
 *     usage (2); any other answer, or none, is PREREQUISITE NOT MET (3): ⛔ an unread target is never a pass.
 *     The read runs after the packer and BEFORE the dry-run exit, so a dry run refuses what the send would; it
 *     needs the token and the proxy route the send needs, and the process re-execs for it the way the send does.
 *
 * `comment_edit` takes no trailer: a comment is a post, never a pull request body. Send no footer of your own: the
 * read-back reads a pull's edited body `identical`, stored === sent, nothing appended (`readings-write-shapes.md`, the
 * relay `issue_patch` line), and a footer after the trailer leaves a body the second rule above refuses.
 *
 * ## The kind rule — no pm state added to a pull request, no `pm:awaiting-merge` added to an issue (#31253)
 *
 * The rule is `.claude/skills/pm-dispatch/SKILL.md`'s, and its predicate and sentence are `label-write.mjs`'s
 * (`refuseKindLabels`, its header's section of the same name): this file asks them and ⛔ restates neither. It is asked
 * of the three adding ops (`RETIRED_LANE_REWRITE_OPS`), case-insensitively as GitHub matches label names, and a refusal
 * sends NOTHING for the whole file:
 *
 *   - `pr_create` / `issue_create` name their own kind, so they are judged on the file as handed, right after the
 *     lane rewrite and before the session — usage (2), no read;
 *   - a `labels_add` whose labels the rule governs is judged by READING its target — the same
 *     `GET /repos/{repo}/issues/{issue}`, in the same place (after the packer, BEFORE the dry-run exit) and with the
 *     same token and proxy route as the trailer read above — asked by label-write's `readTargetKind`, which needs
 *     `pull_request` and `html_url` to agree. The wrong kind, or a 200 whose two members name no one kind, is usage
 *     (2); no answer, or any other status, is PREREQUISITE NOT MET (3): ⛔ an unread kind is never a pass. A
 *     `labels_add` the rule does not govern reads nothing.
 *
 * `labels_remove` is never asked by the kind rule: taking a label off is how a wrong one comes off.
 *
 * ## The stateless write — no open card left with no state, no parked card left with a holder
 *
 * label-write's `refuseStatelessWrite` (its header's section of the same name) is asked here of an actions file, per
 * card, ⛔ never restated: `stateGuardRows` picks each card the stroke takes a `pm:*` state off (`labels_remove`),
 * parks (`labels_add` of `PARKED_STATE_LABELS`) or assigns someone to (`assign`, since only the read knows whether the
 * card already sits parked) without closing it (`issue_patch state: closed` in the same stroke is
 * the third legal exit), `readStateGuard` READS it once — the same `GET`, place and route as the kind rule, sharing its
 * answer when both read one card — and `judgeStateGuard` applies the stroke's steps in order and asks the predicate. A
 * refusal is usage (2) and an unread card PREREQUISITE NOT MET (3), nothing sent for the whole file, a dry run
 * included. A stroke that touches no card state and assigns no one reads nothing. Its last `issue_patch` with a
 * `state` decides the card's end: `closed` is the legal exit, `open` makes the card judged OPEN whatever its read says.
 *
 * ## A raw comment carrying a record's tier (#33715)
 *
 * `post-stamped.mjs` and `label-write.mjs` write a `## Contract review` record whose `Served-tier:` names
 * `CONTRACT_REVIEW_TIER` only on `--tier-evidence`, the reviewing run's transcript, that `verify-review-tier.mjs`
 * passes. A `comment` or `comment_edit` in an actions file a seat hands THIS door is held to the same rule
 * (`judgeRecordTierEvidence`): the action carries `"tier_evidence": "TRANSCRIPT"` (`TIER_EVIDENCE_KEY`), or the file
 * is refused as usage (2), nothing packed, a dry run included — and a `comment`'s refusal names post-stamped. The
 * reader is the stamped writers' own, post-stamped's `recordTierEvidenceRefusal` (`loadRecordTierJudge`: the record
 * recognised by `record-recognisers.mjs`, the transcript judged by `verify-review-tier.mjs`), so a body is refused
 * here exactly when post-stamped would refuse it; ⛔ no reader is restated in this file. Fail closed: a missing,
 * empty, unreadable or off-tier transcript refuses, and so does a reader that does not load (3). A body that is no
 * record, or a record naming another tier, passes unchanged with no evidence; `tier_evidence` on any other op is
 * refused. A record carrying `TIER_DECLARED_LINE` right under its `Served-tier:` passes with no key on a host that
 * keeps no session transcript (ruling record 7463159328); a key handed with it is refused (review 7463721907). A
 * decision analysis is judged by the same reader the same way (ruling record 7471244792): an at-tier one owes the key
 * or the declared line, and the line stands on no body the queue guard may read as a record (review 7471291322).
 *
 * The evidence is judged HERE, on the seat, and ⛔ never travels: the key is taken off every action before the
 * packer, so neither the path nor the transcript enters the payload. Two measured reasons, not a preference — the
 * runner reads no file on the seat's disk, and a transcript does not fit a dispatch (a session's own transcript
 * measured 882,560 bytes after 15 turns, against `CLIENT_PAYLOAD_MAX_BYTES`, 65,536 for the whole payload). A
 * transcript also names a model on every turn, and AGENTS.md keeps model identifiers off GitHub. The library path
 * (`packRequest`) is not judged, as for the signature above: its callers judge their own body first (post-stamped and
 * label-write through `judgeBody`), and a sender that builds its own dispatch bypasses every seat-side door alike.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0   the run completed with conclusion `success`, every body it wrote
 *       reads back as the bytes sent, and every run it started is listed.
 *   2   usage, the packed payload refused by the validator, a seat's edit body
 *       carrying no signature line, a trailer-signed `issue_patch` body whose
 *       target the platform answers is an issue, an adding op refused by the
 *       kind rule, or a stroke refused by the stateless write (nothing sent).
 *   3   PREREQUISITE NOT MET — no token, no session in dispatch mode, the
 *       dispatch route dead (401/407), the run list unreadable, or the target
 *       of a trailer-signed `issue_patch` body, of a governed `labels_add` or of
 *       a card the stateless write judges unreadable (nothing sent).
 *   4   NOT STORED — the run succeeded and the read-back shows a body the board
 *       does not hold as sent (op, object and first differing byte printed).
 *       Go READ it; ⛔ do not retry.
 *   5   the platform REFUSED the dispatch (403/404/422), or the run FAILED.
 *       A lost answer or a 5xx on the dispatch is no refusal: 6 without a run.
 *   6   UNCONFIRMED — no run in the start window, no completion within the
 *       ceiling, a body the read-back could not find or read, or a started
 *       run the workflow's run list did not carry within its window. The run
 *       URL (when any) is printed. Go READ it; ⛔ do not retry blind.
 *  10   the write throttle refused the dispatch.
 */

import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../../invoked-as.mjs';
import { DECISION_INBOX_LABEL, EXIT_PREREQUISITE_NOT_MET, LANE_LABEL_ALIASES, PM_EXCLUSIVE_STATE_LABELS, PROXY_FLAG, proxyRearmPlan, proxyRoute, readSignatureLine, SEAT_SIGNATURE_LINE, SEAT_SIGNATURE_SHAPE, signatureRefusal, signatureRefusalText } from '../check-half-states.mjs';
// The roster's generator marker, IMPORTED so the one generated body this door exempts is named by its own writer.
import { ROSTER_MARKER } from '../fleet-roster.mjs';
import { KIND_ISSUE, KIND_PULL, KIND_RULE_AWAITING_MERGE_PR_ONLY, KIND_RULE_PATH, KIND_RULE_STATES_ON_ISSUES, PARKED_RULE, PARKED_STATE_LABELS, STATELESS_RULE, classifyHttp, labelKey, readTargetKind, refuseKindLabels, refuseStatelessWrite } from '../label-write.mjs';
import { DEFAULT_BATCH_GAP_MS, DEFAULT_BATCH_THRESHOLD, EXIT_WRITE_PACE_REFUSED, fmtDuration, isWriteMethod, noteResponse, paceWrite, releaseWriteLease } from '../write-pace.mjs';
import {
  ADVISORY_NOTE_DIGEST_KEY_BYTES,
  ADVISORY_NOTE_KEY_SECRET,
  ADVISORY_NOTE_RELAY_PUBLIC_KEY,
  ADVISORY_READ_KEY_TYPE,
  ADVISORY_READ_MAX_PARTS,
  ADVISORY_READ_PART_CHARS,
  ADVISORY_PUBLISHED_STATE,
  CONTAINER_SESSION_ENV,
  CONTAINER_SESSION_SHAPE,
  FIELDS,
  MAX_REQUEST_ID_CHARS,
  OPS,
  OP_NAMES,
  RELAY_EVENT_TYPE,
  RELAY_REPO,
  SESSION_ENV,
  SESSION_SHAPE,
  TRANSPORTS,
  TRANSPORT_ENV,
  advisoryListDisplay,
  advisoryReadAad,
  advisoryReadAssemble,
  advisoryReadPageOf,
  advisorySealAad,
  advisoryNoteDigest,
  ADVISORY_NOTE_STAMP_SHAPE,
  advisoryRewriteFailure,
  advisoryRewriteText,
  ADVISORY_REWRITE_FIELDS,
  MAX_ADVISORY_NOTE_BYTES,
  openAdvisoryRead,
  sealAdvisoryNote,
} from './ops.mjs';
import { EVENT_PATH_ENV, main as validateMain, refusalText, validatePayload } from './validate.mjs';
import { VERSION_PR_RUNS_OP, VERSION_PR_RUNS_SEAT_BATTERY, versionPrRunsSeatBattery, versionPrRunsSeatRows } from './version-pr-runs.mjs';
import { DEAD_LETTER_MS_KEY, DEAD_LETTER_SEAT_BATTERY, DECLARED_DEAD_LETTER_MS, DECLARED_NEVER_STARTED_AFTER_MS, DISPATCHED_AT_KEY, deadLetterSeatBattery, dispatchStamp, neverStarted, neverStartedAfterMs, neverStartedText, relayLimitMs } from './dead-letter.mjs';
import { ciHold, heldText, markers } from './ci-hold.mjs';
import { ANSWER_APP, ROUTE_ENV, SAYS, SERVICE_EVENT_TYPE, SERVICE_LIMIT_MS, SERVICE_POLL_MS, STATUS_NAME, answerName, checkRunNamed, checkRunsPath, chooseRoute, statusId } from './service-route.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
const DEFAULT_API = 'https://api.github.com';
const PROXY_REARM_GUARD = 'OS_FLEET_DISPATCH_PROXY_REARMED';

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = EXIT_PREREQUISITE_NOT_MET;
/**
 * The run succeeded and the read-back READ a body the board does not hold as
 * sent — the value every fleet tool gives "written, and the board disagrees":
 * post-stamped's `EXIT_NOT_STORED`, issue-create's `EXIT_READ_BACK_MISMATCH`.
 */
export const EXIT_NOT_STORED = 4;
export const EXIT_PLATFORM_REFUSAL = 5;
/** The one exit that means "dispatched, outcome not confirmed" — shared by every tool that takes the relay. */
export const EXIT_UNCONFIRMED = 6;
/** Runners are scarce and the stroke would start a full test run: nothing of it is written, the same command again later (`ci-hold.mjs`). */
export const EXIT_CI_HELD = 12;
/** How long the held mark waits for its turn to write (`markHold`). */
const MARK_TURN_MS = 10_000;

/** The cloud-seat discriminator `auto` reads. */
export const CLOUD_DISCRIMINATOR = 'CCR_AGENT_PROXY_ENABLED';

/** The workflow whose presence on the board's default branch AND Actions state make condition ③, and the test-only override for it. */
export const RELAY_WORKFLOW_PATH = '.github/workflows/fleet-write.yml';
/** The `{workflow_id}` the Actions API takes for it — the file name is accepted in place of the numeric id. */
export const RELAY_WORKFLOW_FILE = RELAY_WORKFLOW_PATH.slice(RELAY_WORKFLOW_PATH.lastIndexOf('/') + 1);
/** The one Actions `state` that runs a `repository_dispatch`; `disabled_manually` is the maintainer's kill switch. */
export const RELAY_WORKFLOW_ACTIVE_STATE = 'active';
export const RELAY_LIVE_OVERRIDE_ENV = 'OS_FLEET_RELAY_LIVE';

/** The run list's page size; a page this full is no proof of a no-run (`sendFleetWrite`, `dead-letter.mjs`). */
export const RUN_LIST_PAGE = 100;
/** How long a run may take to appear: exactly the reading point from which a no-run of a declared payload is a never-started one (`dead-letter.mjs`). */
export const DEFAULT_START_MS = DECLARED_NEVER_STARTED_AFTER_MS;
/** Dispatch to completion: past the declared never-started point, and inside the foreground command's cap of about 10 minutes. */
export const DEFAULT_CEILING_MS = 8 * 60 * 1000;
export const DEFAULT_POLL_MS = 5_000;
/** The poller's progress line comes once per this, while it waits (`waitProgressText`). */
export const WAIT_PROGRESS_MS = 60_000;

/**
 * What an ordinary stroke's job may run for AFTER it starts — the job-runtime allowance the batch budget leaves it
 * (`strokePacing`). Its own number, never the completion ceiling: that one is measured from the dispatch and carries
 * the runner wait, which the job's `timeout-minutes` never sees.
 */
export const ORDINARY_STROKE_RUN_MS = 5 * 60 * 1000;

/**
 * The relay job's `timeout-minutes` (`RELAY_WORKFLOW_PATH`, job `relay`) in ms — the hard bound on a run: past it
 * the platform cancels the job mid-stroke, with no summary. Mirrored here because a batched stroke's pacing is
 * budgeted against it (`strokePacing`, the header's batch-gap section); `--self-test` reads the workflow on disk
 * and pins the two equal, so the workflow moving is this constant's red, never a silent budget.
 */
export const RELAY_JOB_TIMEOUT_MS = 10 * 60 * 1000;

/** The export every sender carries for the no-run conformance (the header's section of that name). */
const RELAY_MISS_PROBE = 'relayMissProbe';
/** The export a RELAY-ONLY sender sets to `true`: its op has no direct path, so its control refuses instead of writing (header). */
const RELAY_ONLY = 'relayOnly';

// ---------------------------------------------------------------------------
// Pure core
// ---------------------------------------------------------------------------

/**
 * Which transport this process takes, and why. Pure: the three conditions
 * `auto` needs are handed in (`relay` is the cached liveness reading, or
 * `null` when it was not read because an earlier condition already failed).
 *
 * @param {Record<string,string|undefined>} env
 * @param {{ relay?: { live: boolean, reason: string } | null }} [conditions]
 * @returns {{ requested: string, transport: 'direct'|'dispatch'|null, reason: string, error: string|null, failed: string|null }}
 */
export function selectTransport(env = process.env, { relay = null } = {}) {
  const raw = String(env[TRANSPORT_ENV] ?? '').trim();
  const requested = raw || 'auto';
  if (!TRANSPORTS.includes(requested)) {
    return { requested, transport: null, reason: '', error: `${TRANSPORT_ENV}=${JSON.stringify(raw)} is not one of ${TRANSPORTS.join(' | ')} — refusing to guess between two identities`, failed: null };
  }
  if (requested !== 'auto') return { requested, transport: requested, reason: `${TRANSPORT_ENV}=${requested}`, error: null, failed: null };
  const cloud = String(env[CLOUD_DISCRIMINATOR] ?? '') === '1';
  const direct = (failed, why) => ({ requested, transport: 'direct', reason: `${TRANSPORT_ENV} is auto → direct: ${why}`, error: null, failed });
  if (!cloud) return direct('cloud', `${CLOUD_DISCRIMINATOR} is not 1 — not a cloud seat container, so the tool's own requests go out directly`);
  const src = sessionSource(env);
  if (!src.session) return direct('session', `${CLOUD_DISCRIMINATOR}=1 but no session: ${src.reason} — the envelope cannot carry this seat's identity, so the tool's own requests go out directly (a cloud seat's session is read from the container's ${CONTAINER_SESSION_ENV}; ${SESSION_ENV}=session_… overrides it)`);
  // ③ read and INDETERMINATE: fail CLOSED. Only the two definite signals (no file, or the kill switch) may turn a
  // cloud seat with a session back to its personal account; anything else is a refusal the seat can see and act on.
  if (relay && !relay.live && relay.definite === false) {
    return {
      requested,
      transport: null,
      failed: 'relay',
      reason: `${TRANSPORT_ENV} is auto → REFUSED: ${relay.reason}`,
      error:
        `${TRANSPORT_ENV} is auto in a cloud seat container with a session, and ${relay.reason}. An indeterminate liveness reading is not evidence ` +
        `that the relay is gone, so this tool does NOT fall back to direct — that would write as the seat's personal account instead of ` +
        `objectstack-fleet[bot]. Re-run once the read answers (or fix the route it failed on); ${TRANSPORT_ENV}=direct is the only way to write as ` +
        'the personal account here, on purpose and printed.',
    };
  }
  if (!relay || !relay.live) return direct('relay', relay ? relay.reason : `the relay's liveness was not read`);
  return {
    requested,
    transport: 'dispatch',
    reason: `${TRANSPORT_ENV} is auto → dispatch: ${CLOUD_DISCRIMINATOR}=1 (a cloud seat container, whose proxy replaces the Authorization header), ${src.reason}, and ${relay.reason}`,
    error: null,
    failed: null,
  };
}

// ── condition ③, read once per process ───────────────────────────────────
let relayLiveCache = null;

/** For the self-test only: forget the cached liveness reading. */
export function resetRelayLiveCache() {
  relayLiveCache = null;
}

/** One GET against the board, never throwing: `{ status, json, detail }` with status 0 for no answer. */
async function boardGet(fetchImpl, api, token, path) {
  try {
    const res = await fetchImpl(`${api}${path}`, {
      method: 'GET',
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    let json = null;
    if (res.status === 200) {
      try {
        json = await res.json();
      } catch {
        json = null;
      }
    }
    return { status: res.status, json, detail: '' };
  } catch (e) {
    return { status: 0, json: null, detail: e?.message ?? 'fetch threw' };
  }
}

const answered = (r) => (r.status === 404 ? '404' : r.status === 0 ? `no answer — ${r.detail}` : `HTTP ${r.status}`);

/** The two states the kill switch can put the workflow in, spelled once; only the first is a DEFINITE not-live signal. */
export const RELAY_WORKFLOW_KILL_SWITCH_STATE = 'disabled_manually';

/**
 * Is the relay LIVE on the board — the workflow file on its default branch AND
 * the workflow's Actions state `active`? Read ONCE per process and cached
 * whatever it answered (the state read happens only once the file read
 * answered 200); `OS_FLEET_RELAY_LIVE=1|0` short-circuits both FOR TESTS and is
 * named in the reason. Never throws.
 *
 * `definite` is the third bucket's flag: `live: false, definite: true` is one
 * of the two signals that MEAN no relay (the file's 404, the kill switch's
 * `disabled_manually`); `live: false, definite: false` is an INDETERMINATE
 * reading — another status, a 200 without a readable state, another state, no
 * answer, or a read this process must not make because its fetch would bypass
 * `HTTPS_PROXY` (`source: 'unrouted'`, not cached: the re-exec'd child reads).
 * The selector refuses on it; it never turns a seat `direct`.
 * @returns {Promise<{ live: boolean, definite: boolean, status: number|null, state: string|null, reason: string, source: 'read'|'cache'|'override'|'unrouted' }>}
 */
export async function relayLive(deps = {}) {
  const env = deps.env ?? process.env;
  const override = String(env[RELAY_LIVE_OVERRIDE_ENV] ?? '').trim();
  if (override === '1' || override === '0') {
    const live = override === '1';
    return { live, definite: true, status: live ? 200 : 404, state: live ? RELAY_WORKFLOW_ACTIVE_STATE : null, reason: `${RELAY_LIVE_OVERRIDE_ENV}=${override} (a test override) says the relay is ${live ? 'live' : 'not live'}`, source: 'override' };
  }
  if (relayLiveCache) return { ...relayLiveCache, source: 'cache' };
  // ⛔ Never read from a process whose fetch would bypass the egress proxy: that read answers 401 for a live relay.
  const { proxy, routed } = proxyRoute({ env, execArgv: deps.execArgv ?? process.execArgv });
  if (proxy && !routed) {
    return {
      live: false,
      definite: false,
      status: null,
      state: null,
      reason: `the relay's liveness was NOT read — HTTPS_PROXY is set (${proxy}) and this process is not routed through it (no ${PROXY_FLAG}), so the read would bypass the egress proxy and answer 401 for a relay that is alive; re-exec with ${PROXY_FLAG} first`,
      source: 'unrouted',
    };
  }
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const api = deps.api ?? DEFAULT_API;
  const token = deps.token ?? env.GITHUB_TOKEN ?? env.GH_TOKEN ?? '';
  const filePath = `/repos/${RELAY_REPO}/contents/${RELAY_WORKFLOW_PATH}?ref=main`;
  const statePath = `/repos/${RELAY_REPO}/actions/workflows/${RELAY_WORKFLOW_FILE}`;
  const onMain = `the relay workflow ${RELAY_WORKFLOW_PATH} is on ${RELAY_REPO}@main (GET answered 200)`;
  const notLive = (why) => `the relay workflow ${RELAY_WORKFLOW_PATH} is NOT live on ${RELAY_REPO}@main: ${why}`;
  const indeterminate = (why) => `the relay's liveness is INDETERMINATE: ${why}`;
  const remember = (entry) => {
    relayLiveCache = entry;
    return { ...entry, source: 'read' };
  };

  const file = await boardGet(fetchImpl, api, token, filePath);
  if (file.status === 404) return remember({ live: false, definite: true, status: 404, state: null, reason: notLive(`the file's GET answered 404 — no relay workflow on the board`) });
  if (file.status !== 200) return remember({ live: false, definite: false, status: file.status, state: null, reason: indeterminate(`the file's GET ${filePath} answered ${answered(file)} — not the 404 that means no relay`) });
  // The file is there; is the workflow ENABLED? Only an `active` workflow runs a repository_dispatch.
  const wf = await boardGet(fetchImpl, api, token, statePath);
  if (wf.status !== 200) return remember({ live: false, definite: false, status: wf.status, state: null, reason: indeterminate(`${onMain} but its Actions state could not be read — GET ${statePath} answered ${answered(wf)}`) });
  const state = typeof wf.json?.state === 'string' ? wf.json.state : null;
  if (state === RELAY_WORKFLOW_ACTIVE_STATE) return remember({ live: true, definite: true, status: 200, state, reason: `${onMain} and its Actions state is ${state} (GET ${statePath} answered 200)` });
  if (state === RELAY_WORKFLOW_KILL_SWITCH_STATE) {
    return remember({ live: false, definite: true, status: 200, state, reason: notLive(`${onMain} but its Actions state is ${state}, not ${RELAY_WORKFLOW_ACTIVE_STATE} — the workflow was disabled in the Actions UI, the fleet's kill switch; every seat writes direct as its own user until it is re-enabled there`) });
  }
  const why = state === null ? `${onMain} but its Actions state is unknown — GET ${statePath} answered 200 without a state` : `${onMain} but its Actions state is ${state}, neither ${RELAY_WORKFLOW_ACTIVE_STATE} nor ${RELAY_WORKFLOW_KILL_SWITCH_STATE}`;
  return remember({ live: false, definite: false, status: 200, state, reason: indeterminate(why) });
}

/**
 * Where the seat's session id comes from, and what it is. Pure.
 *
 * `OS_FLEET_SESSION` first — explicit wins, its validation unchanged, and an
 * explicit value that is malformed is refused, never replaced by the
 * container's. Absent ⇒ the container's `CLAUDE_CODE_REMOTE_SESSION_ID`,
 * `cse_<id>` ⇒ `session_<id>`. Malformed or absent ⇒ `session: null`. The
 * `reason` is what the route prints, so it names the source that was read.
 * @returns {{ session: string|null, source: string|null, reason: string }}
 */
export function sessionSource(env = process.env) {
  const explicit = String(env[SESSION_ENV] ?? '').trim();
  if (explicit !== '') {
    if (SESSION_SHAPE.test(explicit)) return { session: explicit, source: SESSION_ENV, reason: `${SESSION_ENV} is set (it overrides the container's ${CONTAINER_SESSION_ENV})` };
    return { session: null, source: SESSION_ENV, reason: `${SESSION_ENV} is set but malformed (not session_<id>) — an explicit value is refused, never replaced by the container's ${CONTAINER_SESSION_ENV}` };
  }
  const container = String(env[CONTAINER_SESSION_ENV] ?? '').trim();
  if (container === '') return { session: null, source: null, reason: `${SESSION_ENV} is absent and the container sets no ${CONTAINER_SESSION_ENV}` };
  const m = CONTAINER_SESSION_SHAPE.exec(container);
  if (!m) return { session: null, source: CONTAINER_SESSION_ENV, reason: `${SESSION_ENV} is absent and the container's ${CONTAINER_SESSION_ENV} is malformed (not cse_<id>)` };
  return { session: `session_${m[1]}`, source: CONTAINER_SESSION_ENV, reason: `the session was derived from the container's ${CONTAINER_SESSION_ENV} (cse_<id> → session_<id>; ${SESSION_ENV} is absent)` };
}

/** The seat's session id — `OS_FLEET_SESSION`, else derived from the container — or null. */
export function sessionFrom(env = process.env) {
  return sessionSource(env).session;
}

/** A request id: `fw-<UTC instant>-<6 hex>` — under the cap, and unique enough to find its run by name. */
export function newRequestId(nowMs = Date.now(), random = () => randomBytes(3).toString('hex')) {
  const stamp = new Date(nowMs).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const id = `fw-${stamp}-${random()}`;
  if (id.length > MAX_REQUEST_ID_CHARS) throw new RangeError(`request id ${id} exceeds ${MAX_REQUEST_ID_CHARS} characters`);
  return id;
}

/**
 * Pack one stroke. The shared validator is the judge of the payload; nothing here restates a rule of it. The one
 * rule the packer adds is about the RUN, not the schema: a stroke whose rule ⑤ pacing the relay job cannot hold
 * (`strokePacing`) is refused here, before anything leaves, with the per-op doors named (the header's batch-gap
 * section). `pacing` rides along on both answers, for the caller that prints it.
 */
/** The ops whose `body` is a seat's EDIT of a seat-authored artefact — the signature's half at this door (header). */
export const SIGNED_EDIT_OPS = Object.freeze(['comment_edit', 'issue_patch']);

/** The opening marker lines of the bodies a SCRIPT generates and rewrites whole — out of the signature's scope (header). */
export const GENERATED_BODY_MARKERS = Object.freeze([ROSTER_MARKER]);

/** The one edit op whose target may be a pull request, and so whose body may be signed on its last line instead (header). */
export const PR_BODY_EDIT_OP = 'issue_patch';

/** The trailer a seat's pull request body ends with, as a refusal prints it — placeholders only (header). */
export const PR_BODY_TRAILER_SHAPE = '<!-- signed: LANE@ACCOUNT · ACCOUNT · SESSION -->';

/** ONE trimmed line is the trailer's comment; its inside is captured for `readSignatureLine`, never re-spelled here. */
const PR_BODY_TRAILER_LINE = /^<!--[ \t]*signed:[ \t]*(.*?)[ \t]*-->$/u;

/**
 * The trailer a body ends with, read off its LAST non-empty line: `{ line, shaped, signature }`, where `shaped`
 * says the line is the trailer's comment and `signature` is `readSignatureLine`'s reading of its inside (null for a
 * near miss); null for an empty body. Pure.
 *
 * @returns {{ line: string, shaped: boolean, signature: ReturnType<typeof readSignatureLine> } | null}
 */
export function readPrBodyTrailer(body) {
  const lines = String(body ?? '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line === '') continue;
    const m = PR_BODY_TRAILER_LINE.exec(line);
    return { line, shaped: m !== null, signature: m ? readSignatureLine(m[1]) : null };
  }
  return null;
}

/** Is this action an edit body the first-line rule judges — an edit op carrying a body, not a generated one? Pure. */
function judgedEditBody(a) {
  if (a === null || typeof a !== 'object' || !SIGNED_EDIT_OPS.includes(a.op) || typeof a.body !== 'string') return false;
  return !GENERATED_BODY_MARKERS.some((marker) => a.body.trimStart().startsWith(marker));
}

/** Does this `issue_patch` body defer to the platform: no signature line first, a parsing trailer last? Pure. */
function trailerSigned(a) {
  return a.op === PR_BODY_EDIT_OP && signatureRefusal(a.body) !== null && readPrBodyTrailer(a.body)?.signature != null;
}

/** Why an `issue_patch` body's last line is no trailer — printed beside the first-line refusal (header). Pure. */
function trailerWhy(body) {
  const read = readPrBodyTrailer(body);
  if (read === null) return { line: '(the body is empty)', why: 'there is no last line to carry the trailer' };
  const line = read.line.length > 160 ? `${read.line.slice(0, 160)}…` : read.line;
  return read.shaped
    ? { line, why: "the last non-empty line is the trailer's comment, but its inside is not a signature — check the lane, the `@ACCOUNT` seat mark (only that same account signs its seat; an old `#N` seat number still reads), the login, the full session id, and that each separator is exactly ` · `" }
    : { line, why: 'the last non-empty line is not the trailer' };
}

/**
 * The actions in a seat's stroke whose edit body opens with no signature line, each with `signatureRefusal`'s row —
 * empty when every `comment_edit` / `issue_patch` body is signed, generated, or absent. An `issue_patch` body
 * signed by its trailer instead is not a row: it waits for the platform read (`pullRequestBodyCandidates`); every
 * other `issue_patch` row also carries `trailer`, why its last line is no trailer either. Pure.
 *
 * @returns {{ action: number, op: string, line: string, why: string, trailer?: { line: string, why: string } }[]} — `action` is 1-based, as the read-back rows count.
 */
export function unsignedEditBodies(actions) {
  if (!Array.isArray(actions)) return [];
  const rows = [];
  actions.forEach((a, i) => {
    if (!judgedEditBody(a) || trailerSigned(a)) return;
    const row = signatureRefusal(a.body);
    if (row !== null) rows.push({ action: i + 1, op: a.op, ...row, ...(a.op === PR_BODY_EDIT_OP ? { trailer: trailerWhy(a.body) } : {}) });
  });
  return rows;
}

/**
 * The `issue_patch` actions whose body opens with no signature but ends with a parsing trailer — the ones only a
 * platform read can pass, because only a pull request's body may be signed that way (header). Pure.
 *
 * @returns {{ action: number, op: string, issue: number, signature: { lane: string, seat: number, account: string, session: string, line: string } }[]}
 */
export function pullRequestBodyCandidates(actions) {
  if (!Array.isArray(actions)) return [];
  const rows = [];
  actions.forEach((a, i) => {
    if (judgedEditBody(a) && trailerSigned(a)) rows.push({ action: i + 1, op: a.op, issue: a.issue, signature: readPrBodyTrailer(a.body).signature });
  });
  return rows;
}

/** The first-line refusal, plus — for an `issue_patch` — the pull request alternative and why it did not hold. Pure. */
export function editBodyRefusalText(row) {
  const text = signatureRefusalText(row, { tool: 'fleet-write/dispatch', where: `action ${row.action} (${row.op})'s body` });
  if (!row.trailer) return text;
  return (
    `${text}\n` +
    `  2. [pull request] when the target is a pull request, its body may instead END with the trailer — ${row.trailer.why}\n` +
    `      line:  ${row.trailer.line}\n` +
    `      write: ${PR_BODY_TRAILER_SHAPE} — as the LAST non-empty line, alone; line 1 stays the attribution comment or the closing keyword.\n` +
    '      The platform is read to confirm the target is a pull request; an issue body takes the first-line signature only.'
  );
}

/** The actions-file key naming the transcript behind a `## Contract review` record a raw comment carries (header). */
export const TIER_EVIDENCE_KEY = 'tier_evidence';

/** The ops whose body this door judges for a record's tier: the two that write a COMMENT, because a record IS one. */
export const TIER_EVIDENCE_OPS = Object.freeze(['comment', 'comment_edit']);

/**
 * The record tier's ONE reader and the tier's name, loaded the way the read-back's judge is (`loadReadBackJudge`):
 * post-stamped imports THIS file, so the import back waits until this module has settled. `refusalOf` is
 * post-stamped's `recordTierEvidenceRefusal` — the record recognised by `record-recognisers.mjs`, the evidence judged
 * by `verify-review-tier.mjs` — so this door refuses exactly what the stamped writers refuse; ⛔ never restated here.
 */
export async function loadRecordTierJudge() {
  const [{ recordTierClaim, recordTierEvidenceRefusal }, { CONTRACT_REVIEW_TIER_NAME }] = await Promise.all([import('../post-stamped.mjs'), import('../dispatch-gates.mjs')]);
  return { refusalOf: recordTierEvidenceRefusal, claimOf: recordTierClaim, tierName: CONTRACT_REVIEW_TIER_NAME };
}

/**
 * Judge every action of a seat's actions file for a record's tier (header: "A raw comment carrying a record's tier").
 * A `comment` or `comment_edit` whose body `refusalOf` reads as a record naming the tier must carry `tier_evidence`,
 * the path of the reviewing run's transcript, and `refusalOf` must pass on it; any other body passes unchanged with no
 * evidence. The key is read HERE and taken off every action, so the path never leaves this process. ⛔ The key on any
 * other op, or naming no file, is refused. Pure but for the one read `refusalOf` makes of the transcript.
 *
 * A record carrying `TIER_DECLARED_LINE` passes with NO key on a host that keeps no session transcript (ruling record
 * 7463159328) — `refusalOf` itself says so, and refuses it where the host keeps one. A key handed WITH it reaches
 * `refusalOf` too, because whether a body claims the tier is `claimOf`'s answer (post-stamped's `recordTierClaim`),
 * declared or not — and is refused there: the line says no transcript was judged (review 7463721907, S2).
 *
 * @param {unknown} actions the actions file as handed
 * @param {(body: string, evidence: string|null) => ({ why: string }|null)} refusalOf the stamped writers' reader
 * @param {(body: string) => ('record'|'analysis'|null)} claimOf which tier claim the body makes, declared or not
 * @returns {{ actions: unknown, refused: { action: number, op: string, why: string, kind: 'record'|'key' }[], read: { action: number, op: string, judged: boolean }[] }}
 *   `actions` without the key; `refused` empty when the file may go on; `read` one row per action that carried the key
 *   and passed — `judged: false` when its body names no tier, so the transcript was never opened.
 */
export function judgeRecordTierEvidence(actions, refusalOf, claimOf) {
  if (!Array.isArray(actions)) return { actions, refused: [], read: [] };
  const refused = [];
  const read = [];
  const out = actions.map((a, i) => {
    if (a === null || typeof a !== 'object' || Array.isArray(a)) return a;
    const action = i + 1;
    const op = String(a.op);
    const claimsTier = () => TIER_EVIDENCE_OPS.includes(a.op) && typeof a.body === 'string' && claimOf(a.body) !== null;
    if (!Object.hasOwn(a, TIER_EVIDENCE_KEY)) {
      const bare = TIER_EVIDENCE_OPS.includes(a.op) && typeof a.body === 'string' ? refusalOf(a.body, null) : null;
      if (bare !== null) refused.push({ action, op, kind: 'record', claim: bare.kind, why: bare.declared === 'host' || bare.declared === 'heading' ? bare.why : `the action carries no ${TIER_EVIDENCE_KEY}, so nothing shows the ${bare.kind === 'analysis' ? 'analysis' : 'review'} was served at the tier` });
      return a;
    }
    const { [TIER_EVIDENCE_KEY]: evidence, ...rest } = a;
    if (!TIER_EVIDENCE_OPS.includes(a.op)) {
      refused.push({ action, op, kind: 'key', why: `${TIER_EVIDENCE_KEY} rides a ${TIER_EVIDENCE_OPS.join(' or ')} whose body is a \`## Contract review\` record; a ${op} carries no record` });
    } else if (typeof evidence !== 'string' || evidence === '') {
      refused.push({ action, op, kind: 'key', why: `${TIER_EVIDENCE_KEY} names no file — it is the path of the reviewing run's transcript, a non-empty string` });
    } else if (!claimsTier()) {
      read.push({ action, op, judged: false });
    } else {
      const refusal = refusalOf(a.body, evidence);
      if (refusal === null) read.push({ action, op, judged: true });
      else refused.push({ action, op, kind: 'record', claim: refusal.kind, why: refusal.why });
    }
    return rest;
  });
  return { actions: out, refused, read };
}

/** The refusal a seat reads for one `judgeRecordTierEvidence` row. ⛔ No path and no model identifier in it. Pure. */
export function recordTierRefusalText(row, tierName) {
  if (row.kind === 'key') return `fleet-write/dispatch: REFUSED — action ${row.action} (${row.op}): ${row.why}.`;
  const analysis = row.claim === 'analysis';
  return (
    `fleet-write/dispatch: REFUSED — action ${row.action} (${row.op})'s body is ${analysis ? 'a decision analysis' : 'a `## Contract review` record'} declaring \`Served-tier: ${tierName}\` without evidence that passes: ${row.why}.\n` +
    (row.op === 'comment' ? '  Post it with the stamped writer, `node scripts/pm/post-stamped.mjs --comment=N --file=PATH --tier-evidence=TRANSCRIPT`,\n  or give' : '  Give') +
    ` this action "${TIER_EVIDENCE_KEY}": "TRANSCRIPT", the transcript of the run that ${analysis ? 'ANALYSED: an analysis' : 'REVIEWED: a review'} sub-agent's output file,\n` +
    `  or the ${analysis ? 'analysing' : 'reviewing'} session's own transcript under ~/.claude/projects/ (SESSION.jsonl, every turn of it). The file is read HERE, on\n` +
    '  the seat, and never enters the payload: the runner reads no local file, and a transcript does not fit a dispatch.\n' +
    `  \`node scripts/pm/verify-review-tier.mjs TRANSCRIPT\` reads the same verdict. A transcript that refuses means the ${analysis ? 'analysis' : 'review'}\n` +
    `  did not run at the tier: rerun it with the tier's model passed explicitly, ⛔ never send the ${analysis ? 'analysis' : 'record'} as at-tier and ⛔ never\n` +
    '  rename its tier to clear this.'
  );
}

/**
 * Is each trailer-signed `issue_patch` target a pull request? ONE `GET /repos/{repo}/issues/{issue}` per distinct
 * number — the read-back's locator for this op — judged in three buckets (header): `pull` (200 with a
 * `pull_request` key), `issue` (200 without one) and `unread` (any other answer, or none). Reads only, never
 * paced; never throws.
 *
 * @returns {Promise<{ action: number, issue: number, verdict: 'pull'|'issue'|'unread', why: string }[]>}
 */
export async function readPullRequestTargets(candidates, { repo, api = DEFAULT_API, fetch, token = '' } = {}) {
  const seen = new Map();
  const rows = [];
  for (const c of candidates) {
    const path = `/repos/${repo}/issues/${c.issue}`;
    if (!seen.has(c.issue)) seen.set(c.issue, await rest(api, path, {}, { fetch, token }));
    const r = seen.get(c.issue);
    const isObject = r.json !== null && typeof r.json === 'object' && !Array.isArray(r.json);
    let verdict = 'unread';
    let why = `GET ${path} answered ${r.status === 0 ? `nothing — ${r.detail}` : `HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}`}, so whether ${repo}#${c.issue} is a pull request was not read`;
    if (r.status === 200 && isObject && r.json.pull_request !== null && typeof r.json.pull_request === 'object') {
      verdict = 'pull';
      why = `GET ${path} answered 200 with a pull_request key: ${repo}#${c.issue} is a pull request`;
    } else if (r.status === 200 && isObject) {
      verdict = 'issue';
      why = `GET ${path} answered 200 with no pull_request key: ${repo}#${c.issue} is an issue, and an issue body opens with the signature line — the trailer signs a pull request body only`;
    } else if (r.status === 200) {
      why = `GET ${path} answered 200 without a readable issue object, so whether ${repo}#${c.issue} is a pull request was not read`;
    }
    rows.push({ action: c.action, issue: c.issue, verdict, why });
  }
  return rows;
}

/**
 * A retired lane alias is WRITTEN as the lane that absorbed it. The alias map is
 * `LANE_LABEL_ALIASES` (`check-half-states.mjs`, the one table every reader of a
 * card's lane already goes through), so the doors that put a label on a card —
 * this CLI's `labels_add` / `issue_create` / `pr_create`, `issue-create.mjs` and
 * `label-write.mjs` — read the same rows and never a copy. ⛔ It rewrites and
 * never refuses: it is no gate, and a write is never blocked on it.
 *
 * Applied at each door, ⛔ never inside `packRequest`: `label-write.mjs` diffs
 * its read-back against the target it computed, so a rewrite below that target
 * would read as a stripped label. A duplicate the rewrite itself made
 * (`domain:engine` beside `domain:server`) collapses to one; a duplicate the
 * caller wrote is left for the validator to refuse as before. A non-array is
 * handed back untouched, for the validator to judge.
 *
 * @param {unknown} labels
 * @returns {{ labels: unknown, rewrites: Array<{ from: string, to: string }> }}
 */
export function rewriteRetiredLaneLabels(labels) {
  if (!Array.isArray(labels)) return { labels, rewrites: [] };
  const out = [];
  const rewrites = [];
  const madeByRewrite = new Set();
  for (const label of labels) {
    const to = typeof label === 'string' && Object.hasOwn(LANE_LABEL_ALIASES, label) ? LANE_LABEL_ALIASES[label] : label;
    if (to !== label) rewrites.push({ from: label, to });
    if (out.includes(to) && (to !== label || madeByRewrite.has(to))) continue;
    if (to !== label) madeByRewrite.add(to);
    out.push(to);
  }
  return { labels: out, rewrites };
}

/** The read-back words for one rewrite — every door prints this one spelling. */
export function retiredLaneRewriteLine({ from, to }) {
  return `label ${from} → ${to} (retired alias)`;
}

/**
 * The ops whose `labels` PUT a label on a card — the adding doors both label rules here ask (the retired-lane rewrite and
 * `kindRuleRows`). ⛔ `labels_remove` is not one: taking a retired label off must name it, and a removal is never refused.
 */
export const RETIRED_LANE_REWRITE_OPS = Object.freeze(['labels_add', 'issue_create', 'pr_create']);

/** An actions file with every adding label list rewritten; each row names its 1-based action and op. */
export function rewriteRetiredLaneActions(actions) {
  if (!Array.isArray(actions)) return { actions, rewrites: [] };
  const rows = [];
  const out = actions.map((a, i) => {
    if (!a || typeof a !== 'object' || !RETIRED_LANE_REWRITE_OPS.includes(a.op) || !Array.isArray(a.labels)) return a;
    const r = rewriteRetiredLaneLabels(a.labels);
    if (r.rewrites.length === 0) return a;
    for (const w of r.rewrites) rows.push({ action: i + 1, op: a.op, ...w });
    return { ...a, labels: r.labels };
  });
  return { actions: out, rewrites: rows };
}

/**
 * The kind rule at the relay's adding doors (header: "The kind rule"), asked of an actions file. Its predicate and its
 * sentence are label-write's `refuseKindLabels`, ⛔ never restated here. A create names its own kind — `pr_create` a
 * pull request, `issue_create` an issue — so it is judged with no read (`refusals`). A `labels_add` names a number
 * that may be either, so one whose labels the rule governs — `refuseKindLabels` with no kind answers non-null exactly
 * then — waits for the platform read (`reads`, `readLabelTargetKinds`); any other `labels_add` reads nothing. Pure.
 *
 * @returns {{ refusals: { action: number, op: string, refusal: string }[], reads: { action: number, op: string, issue: unknown, labels: string[] }[] }}
 */
export function kindRuleRows(actions) {
  const refusals = [];
  const reads = [];
  if (!Array.isArray(actions)) return { refusals, reads };
  actions.forEach((a, i) => {
    if (!a || typeof a !== 'object' || !RETIRED_LANE_REWRITE_OPS.includes(a.op) || !Array.isArray(a.labels)) return;
    const action = i + 1;
    // Asked inside the call, never at module scope: label-write imports this file, so its constants may not exist yet there.
    const kind = a.op === 'pr_create' ? KIND_PULL : a.op === 'issue_create' ? KIND_ISSUE : null;
    if (kind !== null) {
      const refusal = refuseKindLabels({ kind, add: a.labels, ref: 'its target' });
      if (refusal !== null) refusals.push({ action, op: a.op, refusal });
    } else if (refuseKindLabels({ kind: null, add: a.labels }) !== null) {
      reads.push({ action, op: a.op, issue: a.issue, labels: a.labels });
    }
  });
  return { refusals, reads };
}

/**
 * Each governed `labels_add` target's kind, READ: ONE `GET /repos/{repo}/issues/{issue}` per distinct number, its
 * answer asked by label-write's own `readTargetKind` (`pull_request` and `html_url` must AGREE) and judged by
 * `refuseKindLabels`. Three verdicts: `pass` (a kind the labels are legal on), `refused` (the wrong kind, or a 200 whose
 * two members name no one kind — refused rather than guessed, as label-write refuses it), and `unread` (any other
 * answer, or none — ⛔ never a pass). Reads only, never paced; never throws.
 *
 * @returns {Promise<{ action: number, issue: unknown, verdict: 'pass'|'refused'|'unread', kind: string|null, refusal: string|null }[]>}
 */
export async function readLabelTargetKinds(reads, { repo, api = DEFAULT_API, fetch, token = '', cache = new Map() } = {}) {
  const seen = cache;
  const rows = [];
  for (const c of reads) {
    const path = `/repos/${repo}/issues/${c.issue}`;
    if (!seen.has(c.issue)) seen.set(c.issue, await rest(api, path, {}, { fetch, token }));
    const r = seen.get(c.issue);
    const ref = `${repo}#${c.issue}`;
    if (r.status === 200 && r.json !== null && typeof r.json === 'object' && !Array.isArray(r.json)) {
      const { kind, why } = readTargetKind(r.json);
      const refusal = refuseKindLabels({ kind, why, add: c.labels, ref });
      rows.push({ action: c.action, issue: c.issue, verdict: refusal === null ? 'pass' : 'refused', kind, refusal });
      continue;
    }
    const why = `GET ${path} answered ${r.status === 0 ? `nothing — ${r.detail}` : `HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}`}`;
    rows.push({ action: c.action, issue: c.issue, verdict: 'unread', kind: null, refusal: refuseKindLabels({ kind: null, why, add: c.labels, ref }) });
  }
  return rows;
}

/** The ops whose effect on ONE card the stateless write judges (header: "The stateless write"). */
export const STATE_GUARD_OPS = Object.freeze(['labels_add', 'labels_remove', 'assign', 'unassign', 'issue_patch']);

/**
 * The stateless write at the relay's door (header: "The stateless write"), asked of an actions file: per card, the
 * stroke's steps in order, whether the stroke closes it, and whether it must be READ — it takes a `pm:*` state off
 * (`labels_remove`), parks the card (`labels_add` of `PARKED_STATE_LABELS`) or assigns someone to it (`assign`: the
 * card may already be parked), and does not close it. Cards the stroke neither strips, parks nor assigns, and cards
 * it closes, read nothing. The judgement is label-write's `refuseStatelessWrite`,
 * ⛔ never restated here. Pure.
 *
 * The stroke's LAST `issue_patch` with a `state` decides the card's end state: `closed` closes it (`closes`), `open`
 * reopens it (`reopens`), and a reopened card is judged OPEN whatever its read says — a stroke that reopens a closed
 * card and strips its last state leaves an open card with none.
 *
 * @returns {{ action: number, issue: unknown, steps: { op: string, names: string[] }[], closes: boolean, reopens: boolean }[]}
 */
export function stateGuardRows(actions) {
  if (!Array.isArray(actions)) return [];
  // Asked inside the call, never at module scope: label-write imports this file, so its constants may not exist yet there.
  const pmStates = new Set(PM_EXCLUSIVE_STATE_LABELS.filter((l) => l !== DECISION_INBOX_LABEL).map(labelKey));
  const parked = new Set(PARKED_STATE_LABELS.map(labelKey));
  const byIssue = new Map();
  actions.forEach((a, i) => {
    if (!a || typeof a !== 'object' || !STATE_GUARD_OPS.includes(a.op)) return;
    if (!byIssue.has(a.issue)) byIssue.set(a.issue, { action: i + 1, issue: a.issue, steps: [], closes: false, reopens: false, judged: false });
    const row = byIssue.get(a.issue);
    if (a.op === 'issue_patch') {
      if ('state' in a) {
        row.closes = a.state === 'closed';
        row.reopens = a.state === 'open';
      }
      return;
    }
    const names = Array.isArray(a.labels) ? a.labels : Array.isArray(a.assignees) ? a.assignees : [];
    row.steps.push({ op: a.op, names: [...names] });
    if (a.op === 'labels_remove' && names.some((l) => pmStates.has(labelKey(l)))) row.judged = true;
    if (a.op === 'labels_add' && names.some((l) => parked.has(labelKey(l)))) row.judged = true;
    // An assign may land a holder on a card ALREADY parked: only the read can say, so any assign is read.
    if (a.op === 'assign' && names.length > 0) row.judged = true;
  });
  return [...byIssue.values()].filter((r) => r.judged && !r.closes).map(({ judged, ...r }) => r);
}

/**
 * One card's stroke applied to its READ: the label and assignee sets before and after, in the stroke's order, and the
 * stateless write's verdict on them. Labels union and drop case-insensitively, as GitHub matches them. Pure.
 */
export function judgeStateGuard(row, card) {
  const names = (raw, key) => (Array.isArray(raw) ? raw : []).map((x) => (typeof x === 'string' ? x : x?.[key])).filter(Boolean);
  const current = names(card?.labels, 'name');
  const currentAssignees = names(card?.assignees, 'login');
  let target = [...current];
  let assigneeTarget = [...currentAssignees];
  for (const { op, names: ns } of row.steps) {
    if (op === 'labels_add') for (const l of ns) if (!target.some((x) => labelKey(x) === labelKey(l))) target.push(l);
    if (op === 'labels_remove') target = target.filter((x) => !ns.some((l) => labelKey(l) === labelKey(x)));
    if (op === 'assign') for (const u of ns) if (!assigneeTarget.includes(u)) assigneeTarget.push(u);
    if (op === 'unassign') assigneeTarget = assigneeTarget.filter((u) => !ns.includes(u));
  }
  const { kind } = readTargetKind(card);
  // A stroke that reopens the card is judged on the card it leaves: OPEN, whatever the read said.
  const state = row.reopens ? 'open' : (card?.state ?? 'open');
  return refuseStatelessWrite({ state, closes: row.closes, kind, current, target, currentAssignees, assigneeTarget });
}

/**
 * Each judged card READ once (`GET /repos/{repo}/issues/{issue}`) and its stroke judged: `pass`, `refused` (the
 * sentence), or `unread` (any answer but a 200 object, or none — ⛔ never a pass). Reads only, never paced; never throws.
 */
export async function readStateGuard(rows, { repo, api = DEFAULT_API, fetch, token = '', cache = new Map() } = {}) {
  const out = [];
  for (const row of rows) {
    const path = `/repos/${repo}/issues/${row.issue}`;
    // `cache` is the kind rule's own read of the same card when it made one: ONE GET per number per stroke.
    if (!cache.has(row.issue)) cache.set(row.issue, await rest(api, path, {}, { fetch, token }));
    const r = cache.get(row.issue);
    if (r.status === 200 && r.json !== null && typeof r.json === 'object' && !Array.isArray(r.json)) {
      const refusal = judgeStateGuard(row, r.json);
      out.push({ action: row.action, issue: row.issue, verdict: refusal === null ? 'pass' : 'refused', refusal });
      continue;
    }
    const why = `GET ${path} answered ${r.status === 0 ? `nothing — ${r.detail}` : `HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}`}`;
    out.push({ action: row.action, issue: row.issue, verdict: 'unread', refusal: `the stroke takes a pm state off ${repo}#${row.issue}, parks it or assigns someone to it, and the card could not be read to judge it: ${why}` });
  }
  return out;
}

export function packRequest({ repo, session, actions, requestId = null, now = Date.now } = {}) {
  // `dispatched_at` is stamped here so the packed payload is whole; `sendFleetWrite` re-stamps it after the pace turn, just
  // before the fetch (header).
  const at = now();
  // The limit this checkout's poller is built on travels with the payload, so the relay judges it at that one (`dead-letter.mjs`).
  const payload = { request_id: requestId ?? newRequestId(at), repo, session, actions, [DISPATCHED_AT_KEY]: dispatchStamp(at), [DEAD_LETTER_MS_KEY]: DECLARED_DEAD_LETTER_MS };
  const judged = validatePayload(payload);
  if (!judged.ok) return { ok: false, payload: null, errors: judged.errors };
  const pacing = strokePacing(judged.payload);
  if (!pacing.fits) return { ok: false, payload: null, errors: [strokeBudgetRefusal(pacing)], pacing };
  return { ok: true, payload: judged.payload, errors: [], pacing };
}

/** Is this workflow run the one a request id names? `run-name` renders as `display_title`; the workflow's own `name` is the fallback. */
export function runMatches(run, requestId) {
  if (!run || typeof run !== 'object') return false;
  return [run.display_title, run.name].some((v) => typeof v === 'string' && v.includes(requestId));
}

/** The three ceilings, from the environment, with the same parse rule as write-pace: a malformed override is IGNORED and said. */
export function ceilingsFrom(env = process.env) {
  const notes = [];
  const read = (name, fallback) => {
    const raw = env[name];
    if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
    const n = Number(String(raw).trim());
    if (Number.isInteger(n) && n >= 0) return n;
    notes.push(`${name}=${JSON.stringify(String(raw))} is not a non-negative integer — IGNORED, using the default ${fallback}.`);
    return fallback;
  };
  return { startMs: read('OS_FLEET_DISPATCH_START_MS', DEFAULT_START_MS), ceilingMs: read('OS_FLEET_DISPATCH_TIMEOUT_MS', DEFAULT_CEILING_MS), pollMs: read('OS_FLEET_DISPATCH_POLL_MS', DEFAULT_POLL_MS), notes };
}

/** The UNCONFIRMED sentence a tool prints on either ceiling. */
export function unconfirmedText(result, tool = 'fleet-write') {
  const where = result.run?.url ? ` Run: ${result.run.url}` : ' No run carrying this request id appeared.';
  if (result.interrupted === true) {
    return (
      `${tool}: UNCONFIRMED, INTERRUPTED — ${result.detail}.${where}\n` +
      `  Some of its writes may have landed, and it is not run again. Go READ the target; ⛔ do not re-run this command\n` +
      `  blind — what landed would be written twice. Exit ${EXIT_UNCONFIRMED}.`
    );
  }
  const what = result.state === 'no-run' ? `no run named after request ${result.requestId} appeared within ${result.startMs} ms of the dispatch` : `run ${result.run?.id ?? '?'} had not completed ${result.ceilingMs} ms after the dispatch (last status: ${result.run?.status ?? '?'})`;
  if (result.state === 'no-run' && result.unacknowledged) {
    return (
      `${tool}: UNCONFIRMED — the dispatch ${result.unacknowledged}, and ${what}.\n` +
      `  GitHub may have taken it all the same, and nothing here proves that it did not. ⛔ Go read the target before any resend:\n` +
      `  if it was taken, a second dispatch is a second write. Exit ${EXIT_UNCONFIRMED}.`
    );
  }
  // A run read unstarted past the relay's dead-letter point will never write (`dead-letter.mjs`): say so, and that a
  // resend is safe — the one case the "do not re-run" sentence below does not cover.
  if (result.neverStarted === true) return `${tool}: UNCONFIRMED, NEVER STARTED — ${what}.${where}\n${neverStartedText(EXIT_UNCONFIRMED, result.deadLetterMs)}`;
  return (
    `${tool}: UNCONFIRMED — ${what}.${where}\n` +
    `  The dispatch was ACCEPTED (${result.unacknowledged ? 'its run is there' : `HTTP ${result.status}`}) and may still run. Go READ the run and the target; ⛔ do not re-run this\n` +
    `  command blind — a second dispatch is a second write. Exit ${EXIT_UNCONFIRMED}.`
  );
}

// ---------------------------------------------------------------------------
// The read-back — pure halves (the header's read-back section is the authority)
// ---------------------------------------------------------------------------

/** The clock slack a created object's timestamp may carry before the dispatch — post-stamped's relay read-back allows the same minute. */
export const READ_BACK_SLACK_MS = 60_000;

/**
 * The `issue_create` read-back's bounded re-list (header): the wait before each
 * re-read of the list, in order, taken only while the list answers and the
 * title sent is not on it. Why these values: the measured misses were issues
 * 3–4 s old when their run completed, the measured hits 5 s old, and the first
 * list is taken within one 5 s poll of that completion — so the first re-list,
 * 3 s later, already puts every measured miss past the measured hit age, and
 * 7 s then 15 s cover a list that lags harder under load. 25 s in all, under
 * 30 s: a genuine miss pays the window once and still reads `unfound`. ⛔ Never
 * unbounded and ⛔ never a re-send of the create; the self-test holds the sum.
 */
export const ISSUE_CREATE_RELIST_DELAYS_MS = Object.freeze([3_000, 7_000, 15_000]);

/** Every op the table lets carry a `body` — derived from `ops.mjs`, never listed, so a new body op is read back the day it lands. */
export const BODY_OPS = Object.freeze(OP_NAMES.filter((op) => [...OPS[op].required, ...OPS[op].optional].includes('body')));

/** Every op the table lets name a `workflow` — derived from `ops.mjs`, never listed — read back as the run it started (header). */
export const RUN_OPS = Object.freeze(OP_NAMES.filter((op) => OPS[op].required.includes('workflow')));
/** How long, from its first read, the started-run read-back re-reads a run list that does not carry the run yet. */
export const RUN_READ_BACK_WINDOW_MS = 60_000;

/**
 * Where each body op's stored body is read from, and how it is FOUND — which
 * decides what a missing match may mean. `address`: the action named the
 * object. `key`: the run created it and a key the action sent (the title, the
 * head) finds it. Found either way, the object is identified independently of
 * its body, so a difference is a measurement of THAT object: `not-stored`.
 * `content`: only the body can find it (a new comment), so a body that matches
 * nothing is `unverified` — an object that was not found was not measured.
 * The self-test pins that this table names exactly `BODY_OPS`.
 */
// ⛔ No locator for `advisory_read`: it has NO byte read-back, because it writes nothing — no body, no object. Its
// read-back is the seat opening the sealed answer the run's notices carry with the key only this process holds
// (`openRunAdvisoryReads`); an answer that does not open is `unverified` (header, "How the callers").
// ⛔ Nor for `advisory_list`, the same shape: it writes nothing; opening its sealed listing is its read-back.
// ⛔ Nor for `dependabot_list`, the same shape again: it writes nothing; opening its sealed listing is its read-back.
// ⛔ No locator for `advisory_report`, on purpose — nor for `advisory_create`, the same shape: its prose rides `summary`
// and `description`, never `body`, so it is not in `BODY_OPS`, and a byte-for-byte read-back cannot apply to it — the seat cannot read a private report before it
// is a collaborator, and the executor must not print the answer that holds the stored bytes. Its confirmation is the
// executor's (a 2xx carrying an id) and its id reaches the seat as an advisory annotation (header, "How the callers").
export const READ_BACK_LOCATORS = Object.freeze({
  issue_patch: Object.freeze({ found: 'address', where: 'GET /repos/{repo}/issues/{issue}' }),
  comment_edit: Object.freeze({ found: 'address', where: 'GET /repos/{repo}/issues/comments/{comment_id}' }),
  issue_create: Object.freeze({ found: 'key', where: "the issue at the number the run's annotation names; absent that, the newest issue created since the dispatch whose title is the title sent, the list re-read on ISSUE_CREATE_RELIST_DELAYS_MS before unfound" }),
  pr_create: Object.freeze({ found: 'key', where: 'the newest pull request on the head sent, created since the dispatch' }),
  comment: Object.freeze({ found: 'content', where: 'the newest comment on the issue, created since the dispatch, whose stored body holds the bytes sent' }),
});

/**
 * The tail the platform appends to a `pr_create` body that does not already
 * end in the block — `.claude/skills/pm-dispatch/references/readings-write-shapes.md`,
 * the fourth shape: a rule plus ONE session-URL footer, the sent body a strict
 * prefix of the stored one, 90/91 bytes (the session id's length). A pattern
 * only because the session id varies; everything around it is literal.
 */
export const PR_CREATE_FOOTER_TAIL = /^\n+---\n_Generated by \[Claude Code\]\(https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+\)_$/u;

/** The read-back's judge — post-stamped's exact-bytes classifier, loaded when a body is read back. ⛔ Never restated here (header). */
export async function loadReadBackJudge() {
  const judge = await import('../post-stamped.mjs');
  return { classifyReadBack: judge.classifyReadBack, sentBodyLanded: judge.sentBodyLanded };
}

/** Every action in a judged payload that carried a body, with the keys its locator needs. Pure. */
export function readBackTargets(payload) {
  const out = [];
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  actions.forEach((a, i) => {
    if (!BODY_OPS.includes(a?.op) || typeof a.body !== 'string') return;
    const target = { action: i + 1, op: a.op, sent: a.body };
    for (const key of ['issue', 'comment_id', 'title', 'head']) if (key in a) target[key] = a[key];
    if (Array.isArray(a.assignees)) target.assignees = [...a.assignees];
    if (Array.isArray(a.labels)) target.labels = [...a.labels];
    out.push(target);
  });
  return out;
}

/**
 * A `pr_create` row's assignees (header): what the pull lists, and which of
 * the logins the action sent are not among them — a reading, never a
 * verdict. Pure.
 */
export function assigneesReading(target, stored) {
  const assignees = Array.isArray(stored?.assignees) ? stored.assignees.map((u) => (typeof u?.login === 'string' ? u.login : null)).filter(Boolean) : [];
  const sent = Array.isArray(target?.assignees) ? target.assignees : [];
  const assigneesMissing = sent.filter((login) => !assignees.some((l) => l.toLowerCase() === login.toLowerCase()));
  return { assignees, assigneesMissing };
}

/**
 * A row's labels (header): what the pull or issue lists, the names the action
 * sent, and which of those are not among them — matched case-insensitively,
 * as GitHub matches a label name. A reading, never a verdict. Pure.
 */
export function labelsReading(target, stored) {
  const labels = Array.isArray(stored?.labels) ? stored.labels.map((l) => (typeof l === 'string' ? l : typeof l?.name === 'string' ? l.name : null)).filter(Boolean) : [];
  const labelsSent = Array.isArray(target?.labels) ? [...target.labels] : [];
  const labelsMissing = labelsSent.filter((name) => !labels.some((l) => l.toLowerCase() === String(name).toLowerCase()));
  return { labels, labelsSent, labelsMissing };
}

const replacementCount = (s) => (String(s ?? '').match(/\uFFFD/gu) ?? []).length;

/**
 * One stored body against the bytes sent. Pure: `judge` is post-stamped's pair
 * (`loadReadBackJudge`). Returns `{ verdict, cls, offset, sentBytes,
 * storedBytes, sentContext, storedContext, replacements }` — `verdict` is
 * `landed` or `not-stored` for a body that was read, `unverified` for one that
 * was not a string. `replacements` is how many MORE U+FFFD the stored body
 * carries than the sent one: the mark of a byte-level split upstream, printed
 * because the context window drops a replacement glyph at its edges.
 */
export function judgeStoredBody({ op, sent, stored }, judge) {
  const sentText = String(sent ?? '');
  const sentBytes = Buffer.byteLength(sentText, 'utf8');
  if (typeof stored !== 'string') return { verdict: 'unverified', cls: 'unreadable', offset: null, sentBytes, storedBytes: null, replacements: 0 };
  const storedBytes = Buffer.byteLength(stored, 'utf8');
  const rb = judge.classifyReadBack({ sent: sentText, stored });
  if (judge.sentBodyLanded(rb)) return { verdict: 'landed', cls: rb.class, offset: null, sentBytes, storedBytes, replacements: 0 };
  const content = sentText.replace(/\n+$/u, '');
  if (op === 'pr_create' && stored.startsWith(content) && PR_CREATE_FOOTER_TAIL.test(stored.slice(content.length))) {
    return { verdict: 'landed', cls: 'pr-create-footer-appended', offset: null, sentBytes, storedBytes, replacements: 0 };
  }
  return {
    verdict: 'not-stored',
    cls: rb.class,
    offset: rb.offset,
    sentBytes,
    storedBytes,
    sentContext: rb.sentContext,
    storedContext: rb.storedContext,
    replacements: Math.max(0, replacementCount(stored) - replacementCount(sentText)),
  };
}

/** The stroke's verdict from its rows: any `not-stored` wins, then any `unverified`; `none` when nothing carried a body. Pure. */
export function strokeReadBackState(rows) {
  if (!rows.length) return 'none';
  if (rows.some((r) => r.verdict === 'not-stored')) return 'not-stored';
  if (rows.some((r) => r.verdict === 'unverified')) return 'unverified';
  return 'landed';
}

/** The transcript line for one read-back row. Pure. */
export function readBackLine(row) {
  const head = `fleet-write: read-back action ${row.action} ${row.op}${row.where ? ` ${row.where}` : ''}`;
  if (row.verdict === 'landed') return `${head}: ${row.sentBytes} byte(s) sent, ${row.storedBytes} stored — ${row.cls}; every byte sent is on the platform.${assigneesText(row)}${labelsText(row)}`;
  if (row.verdict === 'unverified') return `${head}: ⚠️ UNVERIFIED — ${row.why ?? `the stored body could not be read (${row.cls})`}.`;
  const fffd = row.replacements > 0 ? ` The stored body carries ${row.replacements} U+FFFD replacement character(s) the sent one does not — the mark of a byte-level split upstream.` : '';
  return `${head}: ✗ NOT STORED — sent ${row.sentBytes} byte(s), stored ${row.storedBytes}; first difference at byte ${row.offset}: sent ${row.sentContext} | stored ${row.storedContext}.${fffd}${assigneesText(row)}${labelsText(row)}`;
}

/** The assignees clause of a pr_create row's line (header): what the pull lists, and any login sent that is not among them — said, never judged. Pure. */
export function assigneesText(row) {
  if (!Array.isArray(row.assignees)) return '';
  const listed = ` Assignees as the pull lists them: ${row.assignees.length ? row.assignees.join(', ') : 'none'}.`;
  const missing = Array.isArray(row.assigneesMissing) && row.assigneesMissing.length ? ` ⚠️ sent ${row.assigneesMissing.join(', ')} not among them — the leg landed inside the run, so read the pull's timeline for the later write.` : '';
  return `${listed}${missing}`;
}

/**
 * The labels clause of a row's line (header), after the assignees clause:
 * what the pull or issue lists, then either every name sent (all among them),
 * a ⚠️ naming each one sent and not among them, or that none was sent — so
 * "every label sent is listed" is judged from the line alone. Said, never
 * judged. Pure.
 */
export function labelsText(row) {
  if (!Array.isArray(row.labels)) return '';
  const isPr = row.op === 'pr_create';
  const listed = ` Labels as the ${isPr ? 'pull' : 'issue'} lists them: ${row.labels.length ? row.labels.join(', ') : 'none'}.`;
  const sent = Array.isArray(row.labelsSent) ? row.labelsSent : [];
  const missing = Array.isArray(row.labelsMissing) ? row.labelsMissing : [];
  if (!sent.length) return `${listed} None sent.`;
  if (!missing.length) return `${listed} Every label sent is among them: ${sent.join(', ')}.`;
  const why = isPr
    ? "the labels leg landed inside the run, so a later write removed it: read the pull's timeline"
    : "no run judges an issue_create's labels, so the create may have dropped it or a later write removed it: read the issue's timeline";
  return `${listed} ⚠️ sent ${missing.join(', ')} not among them — ${why}.`;
}

/** What the CLI prints on a `failure` the read-back measured. */
export function notStoredText(result, tool = 'fleet-write') {
  const bad = (result.readBack?.rows ?? []).filter((r) => r.verdict === 'not-stored');
  const which = bad.map((r) => `action ${r.action} (${r.op}${r.where ? ` ${r.where}` : ''}) first differs at byte ${r.offset}`).join('; ');
  return (
    `${tool}: NOT STORED — run ${result.run?.id ?? '?'} concluded success, and the read-back shows the board does NOT hold the bytes sent: ${which}.` +
    `${result.run?.url ? ` Run: ${result.run.url}` : ''}\n` +
    '  The write HAPPENED. Go READ what is stored and send a body that can land. ⛔ Do not re-run blind: an identical re-send\n' +
    `  reproduces a deterministic split, and a body edit retried writes the damage again. Exit ${EXIT_NOT_STORED}.`
  );
}

/** What the CLI prints when the run succeeded and a body, or a started run, could not be read back. */
export function unverifiedText(result, tool = 'fleet-write') {
  const open = [...(result.readBack?.rows ?? []), ...(result.runs?.rows ?? [])].filter((r) => r.verdict === 'unverified');
  return (
    `${tool}: UNCONFIRMED — run ${result.run?.id ?? '?'} concluded success, but ${open.length} outcome(s) — a body, or a started run — could not be read back: ` +
    `${open.map((r) => `action ${r.action} (${r.op}) — ${r.why ?? r.cls}`).join('; ')}.${result.run?.url ? ` Run: ${result.run.url}` : ''}\n` +
    `  Go READ the target; ⛔ do not re-run blind — a second dispatch is a second write. Exit ${EXIT_UNCONFIRMED}.`
  );
}

// ---------------------------------------------------------------------------
// The run's annotations — pure halves (the header's annotations section is the authority)
// ---------------------------------------------------------------------------

/**
 * The ops whose landing the executor reports as an annotation — every op that
 * creates or moves a card, and nothing else — each with the repository it
 * lands the card on, which a parsed row's url is held to. `execute.mjs` reads
 * a number and url out of each one's answer (`ANNOTATION_ANSWERS`, pinned to
 * these keys by its self-test).
 */
export const ANNOTATED_OPS = Object.freeze({
  issue_create: Object.freeze({ lands: (action, repo) => repo }),
  transfer: Object.freeze({ lands: (action) => action?.target_repo }),
});

/** The word a relay annotation's message starts with — and its title, before the op. */
export const RELAY_ANNOTATION_PREFIX = 'fleet-write';

const RELAY_ANNOTATION_SHAPE = new RegExp(`^${RELAY_ANNOTATION_PREFIX} action=([1-9][0-9]*) op=([a-z_]+) number=([1-9][0-9]*) url=(https://\\S+)$`);
/** An issue's web url — group 1 its repository, group 2 its number. */
const ISSUE_URL_SHAPE = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/issues\/([1-9][0-9]*)$/;

/** The message of the one annotation the executor emits for a landed annotated op. Pure. */
export function relayAnnotationMessage({ action, op, number, url }) {
  return `${RELAY_ANNOTATION_PREFIX} action=${action} op=${op} number=${number} url=${url}`;
}

/**
 * An annotation's `message` as `{ action, op, number, url, repo }`, or null —
 * for anything else on the check run (the runner's own notices, an action's
 * deprecation warnings), an op outside `ANNOTATED_OPS`, or a url that is not
 * an issue url carrying the same number. Pure; never throws.
 */
export function parseRelayAnnotation(message) {
  const m = RELAY_ANNOTATION_SHAPE.exec(typeof message === 'string' ? message : '');
  if (!m || !Object.hasOwn(ANNOTATED_OPS, m[2])) return null;
  const at = ISSUE_URL_SHAPE.exec(m[4]);
  if (!at || at[2] !== m[3]) return null;
  return { action: Number(m[1]), op: m[2], number: Number(m[3]), url: m[4], repo: at[1] };
}

/**
 * The ops whose landing the executor reports as an ADVISORY annotation — the
 * two that file a finding, a private report or a draft advisory, whose id the
 * seat needs for any later stroke on it (`advisory_read`, or `advisory_collaborators_add`
 * when a maintainer asks for it): the App files either, so the finding seat is no collaborator on it. The message is
 * `fleet-write action=<i> op=<op> ghsa_id=<id>` and names nothing else — an id
 * exposes no content, and the run log is public (`ops.mjs`, the advisory rows).
 */
export const ADVISORY_ANNOTATED_OPS = Object.freeze(['advisory_report', 'advisory_create']);
/**
 * The op whose landing is annotated in the same spelling only when it PUBLISHES (`ops.mjs`, the advisory rows): an
 * `advisory_state` to `published`, whose id is public once it lands — the run names it, which is the point. Its
 * other moves are not annotated; a row naming one is ignored (`matchRunAdvisories`).
 */
export const ADVISORY_PUBLISH_OP = 'advisory_state';
/** Does this action publish — the one `advisory_state` landing the run annotates? Pure. */
export const advisoryPublishes = (action) => action?.op === ADVISORY_PUBLISH_OP && action?.advisory_state === ADVISORY_PUBLISHED_STATE;

const RELAY_ADVISORY_ANNOTATION_SHAPE = new RegExp(`^${RELAY_ANNOTATION_PREFIX} action=([1-9][0-9]*) op=([a-z_]+) ghsa_id=(GHSA(?:-[0-9a-z]{4}){3})$`);

/** The message of the one annotation the executor emits for a landed advisory report, draft or publish. Pure. */
export function relayAdvisoryAnnotationMessage({ action, op, ghsaId }) {
  return `${RELAY_ANNOTATION_PREFIX} action=${action} op=${op} ghsa_id=${ghsaId}`;
}

/** An advisory annotation's `message` as `{ action, op, ghsaId }`, or null for anything else. Pure; never throws. */
export function parseRelayAdvisoryAnnotation(message) {
  const m = RELAY_ADVISORY_ANNOTATION_SHAPE.exec(typeof message === 'string' ? message : '');
  if (!m || !(ADVISORY_ANNOTATED_OPS.includes(m[2]) || m[2] === ADVISORY_PUBLISH_OP)) return null;
  return { action: Number(m[1]), op: m[2], ghsaId: m[3] };
}

/**
 * The ops whose answer comes back SEALED (`ops.mjs`, "The one row that READS an advisory") — derived from the table:
 * the rows that require a `public_key`. The executor emits a read's sealed answer as notice parts, each
 * `fleet-write action=<i> op=<op> part=<k>/<n> sealed=<chunk>` and nothing else — no id, no state, no field — and the
 * seat opens them with the key it holds (`openRunAdvisoryReads`).
 */
export const ADVISORY_READ_OPS = Object.freeze(OP_NAMES.filter((op) => OPS[op].required.includes('public_key')));

const RELAY_ADVISORY_READ_SHAPE = new RegExp(`^${RELAY_ANNOTATION_PREFIX} action=([1-9][0-9]*) op=([a-z_]+) part=([1-9][0-9]*)/([1-9][0-9]*) sealed=([A-Za-z0-9_-]{1,${ADVISORY_READ_PART_CHARS}})$`);

/** The message of one notice part of a read's sealed answer. Pure. */
export function relayAdvisoryReadAnnotationMessage({ action, op, part, of, sealed }) {
  return `${RELAY_ANNOTATION_PREFIX} action=${action} op=${op} part=${part}/${of} sealed=${sealed}`;
}

/** A read part's `message` as `{ action, op, part, of, sealed }`, or null for anything else. Pure; never throws. */
export function parseRelayAdvisoryReadAnnotation(message) {
  const m = RELAY_ADVISORY_READ_SHAPE.exec(typeof message === 'string' ? message : '');
  if (!m || !ADVISORY_READ_OPS.includes(m[2])) return null;
  const part = Number(m[3]);
  const of = Number(m[4]);
  if (part > of || of > ADVISORY_READ_MAX_PARTS) return null;
  return { action: Number(m[1]), op: m[2], part, of, sealed: m[5] };
}

/**
 * The ops that carry a note SEALED TO THE RELAY (`ops.mjs`, "The one row that APPENDS to an advisory") — derived from
 * the table: the rows that require a `sealed_note`. This door seals each one (`armAdvisoryNotes`) and reads its landing
 * back off the run's one notice for it (`confirmRunAdvisoryNotes`).
 */
export const ADVISORY_NOTE_OPS = Object.freeze(OP_NAMES.filter((op) => OPS[op].required.includes('sealed_note')));
/** The key of the ACTIONS FILE naming a note's file — never a payload key: this door replaces it with `sealed_note`. */
export const ADVISORY_NOTE_FILE_KEY = 'note_file';
/**
 * The keys of the ACTIONS FILE naming a rewrite's files (`ops.mjs`, "The one row that REPLACES an advisory's text"),
 * one per field it may replace — never payload keys: this door replaces them with `sealed_note`.
 */
export const ADVISORY_REWRITE_FILE_KEYS = Object.freeze({ summary: 'summary_file', description: 'description_file' });

/**
 * A rewrite's sealed text, from its files' texts (`texts`: `{ summary?, description? }`, each a file's whole text):
 * `{ text }` — the summary with its surrounding whitespace dropped, the description with its leading blank lines and
 * trailing whitespace dropped, spelled by `advisoryRewriteText` and judged by `advisoryRewriteFailure` — or
 * `{ refusal }`, naming what to fix. No signature line and no stamp: this is the advisory's public text. Pure.
 */
export function advisoryRewriteCompose(texts = {}) {
  const fields = {};
  for (const key of ADVISORY_REWRITE_FIELDS) {
    const raw = texts[key];
    if (raw === undefined) continue;
    if (typeof raw !== 'string') return { refusal: `the ${key} is not text` };
    if (raw.includes('\r')) return { refusal: `the ${key} file carries a carriage return — save it with LF line endings` };
    if (key === 'summary') fields.summary = raw.trim();
    else {
      const lines = raw.split('\n');
      while (lines.length && lines[0].trim() === '') lines.shift();
      fields.description = lines.join('\n').trimEnd();
    }
  }
  const text = advisoryRewriteText(fields);
  const why = advisoryRewriteFailure(text);
  return why ? { refusal: why } : { text };
}

const RELAY_ADVISORY_NOTE_SHAPE = new RegExp(`^${RELAY_ANNOTATION_PREFIX} action=([1-9][0-9]*) op=([a-z_]+) note_bytes=([1-9][0-9]*) note_digest=([0-9a-f]{64})$`);

/** The message of the one annotation the executor emits for a landed note: the action, the section's byte count and its keyed digest. Pure. */
export function relayAdvisoryNoteAnnotationMessage({ action, op, noteBytes, noteDigest }) {
  return `${RELAY_ANNOTATION_PREFIX} action=${action} op=${op} note_bytes=${noteBytes} note_digest=${noteDigest}`;
}

/** A note annotation's `message` as `{ action, op, noteBytes, noteDigest }`, or null for anything else. Pure; never throws. */
export function parseRelayAdvisoryNoteAnnotation(message) {
  const m = RELAY_ADVISORY_NOTE_SHAPE.exec(typeof message === 'string' ? message : '');
  if (!m || !ADVISORY_NOTE_OPS.includes(m[2])) return null;
  return { action: Number(m[1]), op: m[2], noteBytes: Number(m[3]), noteDigest: m[4] };
}

/** A note's stamp line: the UTC instant to the second, as `post-stamped`'s `{{NOW}}` renders it. Pure. */
export function advisoryNoteStamp(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
/** The stamp line's one spelling — the one this door writes. */
export { ADVISORY_NOTE_STAMP_SHAPE };
/** A stamp a seat TYPED, at either grain seat posts use — refused where the door's own goes. */
const TYPED_STAMP_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z$/;
/** The characters no note carries: every control character but the tab and the newline — the carriage return among them. */
const NOTE_CONTROL_SHAPE = /[\u0000-\u0008\u000b-\u001f\u007f]/u;
const strictNoteUtf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Why `section` is not a note's section, or null when it is (`ops.mjs`, "The one row that APPENDS"): line 1 the seat's
 * signature line (`SEAT_SIGNATURE_LINE`, exactly, and a signature to `readSignatureLine`: either seat mark), line 2 a stamp in `ADVISORY_NOTE_STAMP_SHAPE`, line 3 blank, then
 * a note that is not blank and ends in no whitespace; no control character but the tab and the newline; at most
 * `MAX_ADVISORY_NOTE_BYTES`. This door judges it before the seal and the executor again after the open — so ⛔ no
 * sentence carries a byte of it: the executor's lines reach a public log. Pure.
 */
export function advisoryNoteSectionFailure(section) {
  if (typeof section !== 'string' || section === '') return 'the section is empty';
  const bytes = Buffer.byteLength(section, 'utf8');
  if (bytes > MAX_ADVISORY_NOTE_BYTES) return `the section is ${bytes} bytes, over its cap of ${MAX_ADVISORY_NOTE_BYTES}`;
  if (NOTE_CONTROL_SHAPE.test(section)) return 'the section carries a control character other than a tab or a newline (a carriage return among them)';
  const lines = section.split('\n');
  if (!SEAT_SIGNATURE_LINE.test(lines[0]) || readSignatureLine(lines[0]) === null) return `its first line is not a seat signature line — ${SEAT_SIGNATURE_SHAPE}`;
  if (lines.length < 4 || !ADVISORY_NOTE_STAMP_SHAPE.test(lines[1])) return 'its second line is not the UTC stamp the door writes, YYYY-MM-DDThh:mm:ssZ';
  if (lines[2] !== '') return 'its third line is not blank';
  const note = lines.slice(3).join('\n');
  if (note.trim() === '') return 'it carries nothing past its signature line and stamp';
  return note === note.trimEnd() ? null : 'it ends in whitespace';
}

/**
 * A note's section, from its file's text and this door's `stamp` (header, "How the callers"): `{ section }` — the
 * file's first line, the seat's signature line, then the stamp, a blank line and the rest of the file, its leading
 * blank lines and trailing whitespace dropped — or `{ refusal }`, naming what to fix. The line after the signature
 * may not be a stamp already: the stamp is this door's clock read, ⛔ never a typed one (`post-stamped`'s rule). Pure.
 */
export function advisoryNoteSection(text, stamp) {
  if (typeof text !== 'string') return { refusal: 'it is not text' };
  if (text.includes('\r')) return { refusal: 'it carries a carriage return — save it with LF line endings' };
  const lines = text.split('\n');
  const signature = lines[0].trim();
  if (readSignatureLine(signature) === null) return { refusal: `its first line is not your signature line — write ${SEAT_SIGNATURE_SHAPE} as the FIRST line, alone` };
  const rest = lines.slice(1);
  while (rest.length && rest[0].trim() === '') rest.shift();
  if (rest.length && TYPED_STAMP_SHAPE.test(rest[0].trim())) return { refusal: 'the line after the signature is a typed stamp — delete it: this door writes the stamp from its own clock' };
  const note = rest.join('\n').trimEnd();
  if (note === '') return { refusal: 'it carries nothing past its signature line' };
  const section = `${signature}\n${stamp}\n\n${note}`;
  const why = advisoryNoteSectionFailure(section);
  return why ? { refusal: why } : { section };
}

/** The variables that would steer git's repository discovery away from the directory asked about. */
const GIT_DISCOVERY_STEERING = Object.freeze(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_CEILING_DIRECTORIES']);

/** git's own answer on `dir`: is it inside a repository's work tree or git dir? `spawnSync`'s result. */
function gitRevParseAt(dir) {
  const env = { ...process.env, GIT_DISCOVERY_ACROSS_FILESYSTEM: '1' };
  for (const k of GIT_DISCOVERY_STEERING) delete env[k];
  return spawnSync('git', ['rev-parse', '--is-inside-git-dir', '--is-inside-work-tree'], { cwd: dir, env, encoding: 'utf8' });
}

/**
 * Where a note's file lies (header, "How the callers"): `{ place, real }` — `place` is `outside` when git finds no
 * repository around the file's REAL path (`realpath`, so a symlink is judged where it points), `inside` when it finds
 * one (a work tree or a git dir — ANY repository, not only this checkout: a note in any clone is one `git add` from a
 * commit), `unknown` when git cannot answer (no git, or an answer this does not read), and `unreadable` (with `code`)
 * when the path does not resolve. Discovery runs with `GIT_DISCOVERY_STEERING` removed and across filesystems. The
 * door seals only from `outside`. Pure but for the two reads, which the self-test hands in.
 */
export function advisoryNoteFilePlace(path, { realpath = (p) => realpathSync(p), git = gitRevParseAt } = {}) {
  let real;
  try {
    real = realpath(path);
  } catch (e) {
    return { place: 'unreadable', code: e?.code ?? 'unresolved', real: null };
  }
  let r;
  try {
    r = git(dirname(real));
  } catch {
    return { place: 'unknown', real };
  }
  if (!r || r.error) return { place: 'unknown', real };
  if (r.status === 0) return { place: 'inside', real };
  return /not a git repository/i.test(String(r.stderr ?? '')) ? { place: 'outside', real } : { place: 'unknown', real };
}

/**
 * Seal each note in THIS process (header, "How the callers"): for every `advisory_note` action, the file its
 * `note_file` names is read as UTF-8, judged and composed into its section (`advisoryNoteSection`, this door's
 * clock), a fresh one-time digest key is drawn, and both are sealed to `relayPublicKey` — the committed relay half —
 * under the stroke's `requestId` (`sealAdvisoryNote`, `advisorySealAad`). The action leaves carrying `ghsa_id` and
 * `sealed_note` alone; the section's byte count and keyed digest stay in `notes` (action index → `{ bytes, digest }`)
 * for the read-back, and the text and the digest key die with the process. A `sealed_note` already in the file is
 * REFUSED (a seal made elsewhere), and so is a note file `advisoryNoteFilePlace` does not place outside every git
 * repository (`place` stands in for it), and a missing, unreadable or unjudged one. A file that passes while
 * `relayPublicKey` is null is a PREREQUISITE — nothing sealed. Returns `{ actions, notes, refused, prerequisite }`;
 * `actions` is a new array. ⛔ No line carries a byte of the note. Pure but for the file read, the clock and the digest
 * key, which the self-test hands in.
 */
export function armAdvisoryNotes(actions, { requestId, relayPublicKey = ADVISORY_NOTE_RELAY_PUBLIC_KEY, read = (path) => readFileSync(path), now = () => Date.now(), digestKey = () => randomBytes(ADVISORY_NOTE_DIGEST_KEY_BYTES), place = advisoryNoteFilePlace } = {}) {
  const notes = new Map();
  const refused = [];
  const prerequisite = [];
  if (!Array.isArray(actions)) return { actions, notes, refused, prerequisite };
  const armed = actions.map((a, i) => {
    if (a === null || typeof a !== 'object' || Array.isArray(a) || !ADVISORY_NOTE_OPS.includes(a.op)) return a;
    const said = (why) => `fleet-write/dispatch: REFUSED — actions[${i}] (${a.op}): ${why}`;
    if (Object.hasOwn(a, 'sealed_note')) {
      refused.push(said(`sealed_note is set in the actions file: ${a.op === 'advisory_rewrite' ? `a rewrite is sealed by this door, from the files ${Object.values(ADVISORY_REWRITE_FILE_KEYS).join(' and/or ')} name` : `a note is sealed by this door, from the file ${ADVISORY_NOTE_FILE_KEY} names`}, so a seal made elsewhere is refused, not sent. Drop it and name the file.`));
      return a;
    }
    // ⛔ The plaintext never lives in a repository's files: a file that resolves inside any git work tree, or one git
    // cannot place, is refused before it is read. One door for the note's file and the rewrite's files alike.
    const readOutside = (key, path) => {
      const where = place(path);
      if (where.place === 'unreadable') return { refusal: `${key} ${JSON.stringify(path)} cannot be read as UTF-8 text (${where.code})` };
      if (where.place !== 'outside') {
        return {
          refusal: `${key} ${JSON.stringify(path)} ${where.place === 'inside' ? 'resolves inside a git repository (its work tree or git dir, after symlinks)' : 'cannot be placed: git could not say whether it lies inside a repository'} — ⛔ ${a.op === 'advisory_rewrite' ? "a rewrite's" : "a note's"} plaintext never lives in a repository's files. Keep it outside every checkout (the session's scratchpad) and name that path.`,
        };
      }
      try {
        return { text: strictNoteUtf8.decode(read(where.real)) };
      } catch (e) {
        return { refusal: `${key} ${JSON.stringify(path)} cannot be read as UTF-8 text (${e?.code ?? 'not UTF-8'})` };
      }
    };
    let sealedText;
    let fileKeys;
    if (a.op === 'advisory_rewrite') {
      // The rewrite (`ops.mjs`, "The one row that REPLACES"): one file per field it replaces, at least one; a note's
      // file key is no rewrite's.
      fileKeys = Object.values(ADVISORY_REWRITE_FILE_KEYS);
      if (Object.hasOwn(a, ADVISORY_NOTE_FILE_KEY)) {
        refused.push(said(`${ADVISORY_NOTE_FILE_KEY} is a note's key — a rewrite names ${fileKeys.join(' and/or ')}, one file per field it replaces`));
        return a;
      }
      const texts = {};
      for (const [field, key] of Object.entries(ADVISORY_REWRITE_FILE_KEYS)) {
        if (!Object.hasOwn(a, key)) continue;
        const path = a[key];
        if (typeof path !== 'string' || path === '') {
          refused.push(said(`${key} must name the ${field}'s file — ⛔ the text itself never goes in the actions file, which the payload is packed from`));
          return a;
        }
        const got = readOutside(key, path);
        if (got.refusal) {
          refused.push(said(got.refusal));
          return a;
        }
        texts[field] = got.text;
      }
      if (Object.keys(texts).length === 0) {
        refused.push(said(`a rewrite names ${fileKeys.join(' and/or ')} — the file of each field it replaces; ⛔ the text itself never goes in the actions file, which the payload is packed from`));
        return a;
      }
      const composed = advisoryRewriteCompose(texts);
      if (composed.refusal) {
        refused.push(said(`the rewrite's files: ${composed.refusal}`));
        return a;
      }
      sealedText = composed.text;
    } else {
      fileKeys = [ADVISORY_NOTE_FILE_KEY];
      const path = a[ADVISORY_NOTE_FILE_KEY];
      if (typeof path !== 'string' || path === '') {
        refused.push(said(`${ADVISORY_NOTE_FILE_KEY} must name the note's file — ⛔ the note itself never goes in the actions file, which the payload is packed from`));
        return a;
      }
      const got = readOutside(ADVISORY_NOTE_FILE_KEY, path);
      if (got.refusal) {
        refused.push(said(got.refusal));
        return a;
      }
      const composed = advisoryNoteSection(got.text, advisoryNoteStamp(now()));
      if (composed.refusal) {
        refused.push(said(`the note file ${JSON.stringify(path)}: ${composed.refusal}`));
        return a;
      }
      sealedText = composed.section;
    }
    if (relayPublicKey === null) {
      prerequisite.push(
        `fleet-write/dispatch: PREREQUISITE NOT MET — actions[${i}] (${a.op}): the ${a.op === 'advisory_rewrite' ? "rewrite's files pass" : 'note file passes'}, but the relay's note key is not committed yet (ADVISORY_NOTE_RELAY_PUBLIC_KEY in scripts/pm/fleet-write/ops.mjs is null; the maintainer makes the pair, commits its public half and sets the repository secret ${ADVISORY_NOTE_KEY_SECRET}), so there is nothing to seal it to. ⛔ The key is never invented.`,
      );
      return a;
    }
    const key = digestKey();
    const rest = Object.fromEntries(Object.entries(a).filter(([k]) => !fileKeys.includes(k)));
    const sealed = sealAdvisoryNote({ section: sealedText, digestKey: key, publicKey: relayPublicKey, aad: advisorySealAad({ requestId, action: i + 1, op: a.op, ghsaId: a.ghsa_id }) });
    notes.set(i + 1, { bytes: Buffer.byteLength(sealedText, 'utf8'), digest: advisoryNoteDigest({ digestKey: key, section: sealedText }) });
    key.fill(0);
    return { ...rest, sealed_note: sealed };
  });
  return { actions: armed, notes, refused, prerequisite };
}

/**
 * Each note's read-back (header, "How the callers"): the run's ONE notice for the action — the section's byte count
 * and keyed digest — against what this process sealed (`notes`, from `armAdvisoryNotes`). `[{ action, op, state,
 * bytes, why }]` — `confirmed` when both match: the executor read the stored description back ending with exactly
 * this section; `unverified` naming why otherwise — no notice, two different ones, no seal in this process, or a count
 * or digest that differs. Pure.
 */
export function confirmRunAdvisoryNotes(payload, parsed, notes = new Map()) {
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  const out = [];
  for (const [i, a] of actions.entries()) {
    if (!ADVISORY_NOTE_OPS.includes(a?.op)) continue;
    const row = { action: i + 1, op: a.op, state: 'unverified', bytes: null, why: '' };
    const sealed = notes.get(i + 1);
    const mine = (Array.isArray(parsed) ? parsed : []).filter((p) => p.action === i + 1 && p.op === a.op);
    const distinct = [...new Map(mine.map((p) => [`${p.noteBytes}:${p.noteDigest}`, p])).values()];
    if (!sealed) out.push({ ...row, why: 'this process sealed no note for it — a note is confirmed only by the process that sealed it' });
    else if (distinct.length === 0) out.push({ ...row, why: 'no notice on the run names it' });
    else if (distinct.length > 1) out.push({ ...row, why: 'two different notices on the run name it' });
    else if (distinct[0].noteBytes !== sealed.bytes || distinct[0].noteDigest !== sealed.digest) {
      const what = a.op === 'advisory_rewrite' ? 'rewrite' : 'section';
      out.push({ ...row, why: `the run's notice names a ${distinct[0].noteBytes}-byte ${what} whose keyed digest is not this process's — what the executor read back is not the ${what} sealed here` });
    } else out.push({ ...row, state: 'confirmed', bytes: sealed.bytes });
  }
  return out;
}

/** The line a note's read-back earns on stderr — the byte count alone, ⛔ never the text. Pure. */
export function advisoryNoteLine(row, { runId = '?' } = {}) {
  if (row.state === 'confirmed') {
    if (row.op === 'advisory_rewrite') {
      return `fleet-write: run ${runId}'s notice confirms action ${row.action} ${row.op}: the advisory's stored text is the ${row.bytes}-byte rewrite this process sealed, byte for byte — its keyed digest matches.`;
    }
    return `fleet-write: run ${runId}'s notice confirms action ${row.action} ${row.op}: the advisory's stored description ends with the ${row.bytes}-byte section this process sealed, byte for byte — its keyed digest matches.`;
  }
  return `fleet-write: run ${runId}'s ${row.op === 'advisory_rewrite' ? 'rewrite' : 'note'} for action ${row.action} ${row.op} is UNVERIFIED — ${row.why}; ⛔ never re-send it: the run succeeded, so its PATCH was sent — read the advisory (advisory_read) first.`;
}

/**
 * Make each read's key pair, in THIS process (header, "How the callers"): one X25519 pair per `advisory_read`
 * action, its public half put in the action as `public_key`, its private half a `KeyObject` kept in the returned
 * `keys` map (action index → key) — ⛔ never exported, written or printed; it dies with the process. A `public_key`
 * already in an action is REFUSED, never used: a key made elsewhere means a private key kept elsewhere. The value is
 * never echoed. Returns `{ actions, keys, refused }`; `actions` is a new array, the file's own untouched. Pure but
 * for the key generation, which `generate` stands in for in the self-test.
 */
export function armAdvisoryReads(actions, { generate = () => generateKeyPairSync(ADVISORY_READ_KEY_TYPE) } = {}) {
  const keys = new Map();
  const refused = [];
  if (!Array.isArray(actions)) return { actions, keys, refused };
  const armed = actions.map((a, i) => {
    if (a === null || typeof a !== 'object' || Array.isArray(a) || !ADVISORY_READ_OPS.includes(a.op)) return a;
    if (Object.hasOwn(a, 'public_key')) {
      refused.push(
        `fleet-write/dispatch: REFUSED — actions[${i}].public_key is set in the actions file: an ${a.op}'s key pair is made by this door for that one read, and its private half never leaves this process, so a key from a file (which means a private key kept somewhere) is refused, not used. Drop the key; the door makes one.`,
      );
      return a;
    }
    if (Object.hasOwn(a, 'page')) {
      refused.push(
        `fleet-write/dispatch: REFUSED — actions[${i}].page is set in the actions file: this door reads an ${a.op} page by page itself, each page its own stroke with its own one-time key, and joins them before anything is printed, so a page from a file is refused, not used. Drop the key; the door pages the read.`,
      );
      return a;
    }
    const pair = generate();
    keys.set(i + 1, pair.privateKey);
    return { ...a, public_key: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
  });
  return { actions: armed, keys, refused };
}

/**
 * Each read action's sealed answer, reassembled from the run's parts: `[{ action, op, sealed, parts, why }]` in the
 * stroke's order — `sealed` the parts 1..n joined, when every one is there EXACTLY once under one n (a part repeated
 * with the same text is the same part); otherwise `sealed` null and `why` naming what is missing or ambiguous. A
 * reader never picks between two answers. Pure.
 */
export function assembleAdvisoryReads(payload, parts) {
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  const out = [];
  for (const [i, a] of actions.entries()) {
    if (!ADVISORY_READ_OPS.includes(a?.op)) continue;
    const mine = (Array.isArray(parts) ? parts : []).filter((p) => p.action === i + 1 && p.op === a.op);
    const row = { action: i + 1, op: a.op, sealed: null, parts: 0, why: '' };
    if (mine.length === 0) {
      out.push({ ...row, why: 'no part of its sealed answer is on the run' });
      continue;
    }
    const counts = new Set(mine.map((p) => p.of));
    if (counts.size > 1) {
      out.push({ ...row, why: `its parts disagree on their count (${[...counts].sort((x, y) => x - y).join(', ')})` });
      continue;
    }
    const of = mine[0].of;
    const byPart = new Map();
    let clash = false;
    for (const p of mine) {
      if (byPart.has(p.part) && byPart.get(p.part) !== p.sealed) clash = true;
      byPart.set(p.part, p.sealed);
    }
    const missing = Array.from({ length: of }, (_, k) => k + 1).filter((k) => !byPart.has(k));
    if (clash) out.push({ ...row, why: 'two different parts carry one part number' });
    else if (missing.length) out.push({ ...row, why: `part(s) ${missing.join(', ')} of ${of} are not on the run` });
    else out.push({ ...row, sealed: Array.from({ length: of }, (_, k) => byPart.get(k + 1)).join(''), parts: of });
  }
  return out;
}

/**
 * Open each read with the key this process made for it (`keys`, from `armAdvisoryReads`): `[{ action, op, state,
 * plaintext, bytes, fields, parts, why }]` — `state` `opened` with the plaintext, byte for byte what the executor
 * sealed, its UTF-8 byte count and its top-level field names; or `unverified`, `plaintext` null, `why` saying why
 * (no key in this process, parts missing, or an answer that does not open — tampered with, or sealed for another
 * key or read). ⛔ Nothing here prints; the caller prints the plaintext on `--reveal` alone. Never throws.
 */
export function openRunAdvisoryReads(payload, parts, keys = new Map()) {
  return assembleAdvisoryReads(payload, parts).map((r) => {
    const shut = (why) => ({ action: r.action, op: r.op, state: 'unverified', plaintext: null, bytes: null, fields: null, parts: r.parts, why });
    if (r.sealed === null) return shut(r.why);
    const privateKey = keys.get(r.action);
    if (!privateKey) return shut("this process holds no key for it — a read opens only in the process that made its key");
    let plaintext;
    try {
      plaintext = openAdvisoryRead({ sealed: r.sealed, privateKey, aad: advisorySealAad({ requestId: payload.request_id, action: r.action, op: r.op, ghsaId: payload.actions[r.action - 1].ghsa_id }) });
    } catch (e) {
      return shut(e.message);
    }
    if (r.op === 'advisory_read') {
      // ONE page of the answer (`ops.mjs`, "One page a stroke"): the page this read asked for, or nothing.
      const page = advisoryReadPageOf(plaintext);
      if (page === null) return shut('the opened answer is not one page of a read — the relay and this door disagree on the page');
      if (page.page !== (payload.actions[r.action - 1].page ?? 1)) return shut('the opened page is not the page this read asked for');
      if (page.page === 1 && page.pages === 1) {
        const whole = advisoryReadAssemble([page]);
        if (whole.why) return shut(whole.why);
        return { action: r.action, op: r.op, state: 'opened', plaintext: whole.plaintext, bytes: page.bytes, fields: advisoryReadFieldsOf(whole.plaintext), parts: r.parts, pages: 1, page, why: '' };
      }
      // A page of a longer answer: opened, and the door's paging (`pageAdvisoryRead`) joins it — no text here yet.
      return { action: r.action, op: r.op, state: 'opened', plaintext: null, bytes: page.bytes, fields: null, parts: r.parts, pages: page.pages, page, why: '' };
    }
    return { action: r.action, op: r.op, state: 'opened', plaintext, bytes: Buffer.byteLength(plaintext, 'utf8'), fields: advisoryReadFieldsOf(plaintext), parts: r.parts, why: '' };
  });
}

/** An opened answer's top-level field names, or null when it is no JSON object. Pure. */
function advisoryReadFieldsOf(plaintext) {
  try {
    const json = JSON.parse(plaintext);
    return json !== null && typeof json === 'object' && !Array.isArray(json) ? Object.keys(json) : null;
  } catch {
    return null;
  }
}

/**
 * The rest of a paged read (`ops.mjs`, "One page a stroke"), after its first stroke `first` (sent as `payload`) opened
 * page 1 of n > 1:
 * pages 2..n, each its OWN stroke — a fresh request id from `requestIdOf`, a fresh one-time key from `arm` (never the
 * first one's), the same advisory and `page: k` — sent through `send(payload, keys)` (`sendFleetWrite`'s answer), each
 * opened under its own key, then all joined by `advisoryReadAssemble` and checked against the size and digest every
 * page names. Returns the stroke result to report: `first` itself for any other stroke; on success `first` with its
 * read's row holding the WHOLE answer (`pages`, `parts` summed, `requests` every stroke's id); on a page that did not
 * land or open, that stroke's own result with the read UNVERIFIED and no text; on pages that do not join, `first`
 * UNVERIFIED with the fixed sentence. ⛔ Nothing here prints the text. Never throws on an answer.
 */
export async function pageAdvisoryRead(first, { payload, session, send, arm = (actions) => armAdvisoryReads(actions), requestIdOf = () => newRequestId(), log = () => {} }) {
  const row = (first?.reads ?? []).find((r) => r.op === 'advisory_read' && r.state === 'opened' && r.plaintext === null && r.page);
  if (!first?.ok || !row || !payload) return first;
  const n = row.page.pages;
  const action = payload.actions[row.action - 1];
  const pages = [row.page];
  const requests = [payload.request_id];
  const shut = (result, why) => {
    const read = { ...row, state: 'unverified', plaintext: null, fields: null, why };
    log(advisoryReadLine(read, { runId: result.run?.id ?? '?' }));
    return { ...result, state: result.ok ? 'unverified' : result.state, ok: false, reads: [read], detail: result.ok ? `conclusion success, but UNVERIFIED — action ${row.action} (advisory_read): ${why}` : result.detail };
  };
  for (let k = 2; k <= n; k++) {
    const armed = arm([{ op: 'advisory_read', ghsa_id: action.ghsa_id }]);
    const requestId = requestIdOf();
    const packed = packRequest({ repo: payload.repo, session, actions: [{ ...armed.actions[0], page: k }], requestId });
    if (!packed.ok) return shut(first, `page ${k} of ${n} could not be packed (${packed.errors.join('; ')})`);
    log(`fleet-write: action ${row.action} advisory_read — page ${k} of ${n}, its own stroke (request ${requestId}) under a fresh one-time key.`);
    const next = await send(packed.payload, armed.keys);
    requests.push(requestId);
    const got = (next?.reads ?? [])[0];
    // The page's own outcome over the first stroke's: `unacknowledged` is a word about ONE dispatch, so page 1's never rides on.
    if (!next?.ok || !got?.page) return shut({ ...first, unacknowledged: undefined, ...next }, `page ${k} of ${n} did not land and open (${got?.why || next?.detail || next?.state || 'no answer'}) — nothing of the read is printed; re-send the whole read`);
    pages.push(got.page);
  }
  const whole = advisoryReadAssemble(pages);
  if (whole.why) return shut(first, whole.why);
  const read = { ...row, plaintext: whole.plaintext, fields: advisoryReadFieldsOf(whole.plaintext), parts: row.parts * n, pages: n, requests };
  log(advisoryReadLine(read, { runId: 'each page' }));
  return { ...first, reads: (first.reads ?? []).map((r) => (r === row ? read : r)) };
}

/** The line a read's outcome earns on stderr — counts and field names, ⛔ never the text. Pure. */
export function advisoryReadLine(row, { runId = '?', reveal = false } = {}) {
  if (row.state === 'opened' && row.plaintext === null && row.page) {
    return `fleet-write: run ${runId}'s notices carry action ${row.action} ${row.op}'s page ${row.page.page} of ${row.page.pages} in ${row.parts} part(s) — opened with this process's one-time key: ${row.page.length} byte(s) of the answer's ${row.bytes}. The door reads the other page(s), each its own stroke, before anything is printed.`;
  }
  if (row.state === 'opened') {
    return `fleet-write: run ${runId}'s notices carry action ${row.action} ${row.op}'s sealed answer in ${row.parts} part(s)${row.pages > 1 ? `, ${row.pages} page(s) joined` : ''} — opened with this process's one-time key: ${row.bytes} byte(s), fields ${(row.fields ?? []).join(', ') || 'none'}. ${reveal ? 'The text follows on stdout.' : "Not printed: pass --reveal to print it to this process's stdout (never a file)."}`;
  }
  return `fleet-write: run ${runId}'s sealed answer for action ${row.action} ${row.op} is UNVERIFIED — ${row.why}; ⛔ nothing of it is printed. A read writes nothing, so it may be re-sent with a fresh key; a run whose parts do not open twice goes to the maintainer.`;
}

/**
 * The parsed advisory rows a stroke may use: a row whose action index holds an action of its op, one id per
 * action — two different ids for one action are neither, and both are `ignored`. Pure.
 */
export function matchRunAdvisories(payload, parsed) {
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  const ignored = [];
  const byAction = new Map();
  for (const row of Array.isArray(parsed) ? parsed : []) {
    const action = actions[row.action - 1];
    if (!action || action.op !== row.op) {
      ignored.push({ ...row, why: `the stroke's action ${row.action} is ${action ? action.op : 'absent'}, not ${row.op}` });
      continue;
    }
    if (row.op === ADVISORY_PUBLISH_OP && !advisoryPublishes(action)) {
      ignored.push({ ...row, why: `the stroke's action ${row.action} is no publish, and only a publish is annotated` });
      continue;
    }
    byAction.set(row.action, [...(byAction.get(row.action) ?? []), row]);
  }
  const rows = [];
  for (const [action, list] of byAction) {
    const distinct = new Set(list.map((r) => r.ghsaId));
    if (distinct.size > 1) ignored.push(...list.map((r) => ({ ...r, why: `${distinct.size} different advisory ids name action ${action}` })));
    else rows.push(list[0]);
  }
  rows.sort((a, b) => a.action - b.action);
  return { rows, ignored };
}

/**
 * The parsed rows a stroke may use: a row whose action index holds an action
 * of its op, and whose url names the repository that op lands the card on.
 * Anything else is `ignored`, with why — and so are BOTH rows of an action
 * two different rows name: a reader never picks between two answers. Pure.
 */
export function matchRunAnnotations(payload, parsed) {
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  const ignored = [];
  const byAction = new Map();
  for (const row of Array.isArray(parsed) ? parsed : []) {
    const action = actions[row.action - 1];
    if (!action || action.op !== row.op) {
      ignored.push({ ...row, why: `the stroke's action ${row.action} is ${action ? action.op : 'absent'}, not ${row.op}` });
      continue;
    }
    const lands = String(ANNOTATED_OPS[row.op].lands(action, payload.repo) ?? '');
    if (lands.toLowerCase() !== row.repo.toLowerCase()) {
      ignored.push({ ...row, why: `its url names ${row.repo}, and ${row.op} lands the card on ${lands || 'no repository'}` });
      continue;
    }
    byAction.set(row.action, [...(byAction.get(row.action) ?? []), row]);
  }
  const rows = [];
  for (const [action, list] of byAction) {
    const distinct = new Set(list.map((r) => `${r.number} ${r.url}`));
    if (distinct.size > 1) ignored.push(...list.map((r) => ({ ...r, why: `${distinct.size} different annotations name action ${action}` })));
    else rows.push(list[0]);
  }
  rows.sort((a, b) => a.action - b.action);
  return { rows, ignored };
}

/** A job's check run id — from its `check_run_url`, else its own id (measured equal). Pure. */
export function checkRunIdOf(job) {
  const m = /\/check-runs\/([1-9][0-9]*)$/.exec(String(job?.check_run_url ?? ''));
  if (m) return Number(m[1]);
  return Number.isInteger(job?.id) && job.id > 0 ? job.id : null;
}

// ---------------------------------------------------------------------------
// The batch gap — pure halves (the header's batch-gap section is the authority)
// ---------------------------------------------------------------------------

/** The `FIELDS` that carry authored prose — what a create of an issue, a pull, a comment or a private advisory report sends and a list or a flag does not. */
const PROSE_KEYS = Object.freeze(['title', 'body', 'summary', 'description']);

/** A value of a field's declared kind, for reading what an op's requests look like — never sent anywhere. */
function probeValue(spec) {
  if (spec?.kind === 'int') return 1;
  if (spec?.kind === 'list') return ['x'];
  if (spec?.kind === 'enum') return spec.values[0];
  if (spec?.kind === 'sha') return '0'.repeat(40);
  if (spec?.kind === 'inputs') return {};
  if (spec?.kind === 'versions') return [{ package: 'x', vulnerable_version_range: 'x', patched_versions: 'x' }];
  return 'x';
}

/**
 * Does this op's landing leave NEW content on the board — the burst rule ⑤ exists for? Read off the op table,
 * never listed: the op's FIRST request is a REST `POST` carrying prose (`title` or `body`) — the create of an
 * issue, a pull or a comment; an edit is a `PATCH`, and a label, assignee, reviewer or workflow `POST` carries a
 * list or a ref, not prose — or the op creates or moves a card (`ANNOTATED_OPS`: the transfer, which creates the
 * card on its target). `spec` defaults to the op's row; the self-test hands in rows of its own. Pure.
 */
export function createsContent(op, spec = OPS[op]) {
  if (!spec || typeof spec.requests !== 'function') return false;
  if (Object.hasOwn(ANNOTATED_OPS, op)) return true;
  const probe = { op };
  for (const key of [...(spec.required ?? []), ...(spec.optional ?? [])]) probe[key] = probeValue(FIELDS[key]);
  const first = spec.requests(probe, RELAY_REPO)[0];
  return Boolean(first && !first.graphql && first.verb === 'POST' && first.body && PROSE_KEYS.some((key) => Object.hasOwn(first.body, key)));
}

/** The content-creating ops — derived from the table by `createsContent`, so a new create is counted the day its row lands. */
export const CONTENT_CREATING_OPS = Object.freeze(OP_NAMES.filter((op) => createsContent(op)));

/**
 * What rule ⑤ costs ONE judged stroke on the runner, and whether the relay job can hold it — the one spelling
 * the packer, the run-poller and the executor all read. Pure; it reads the throttle's DEFAULTS, never this
 * process's test overrides, because the runner pays the defaults.
 *
 *   creating        the actions whose op creates content (`CONTENT_CREATING_OPS`);
 *   writes          every write request the stroke spells — a pull's assignee and label legs included;
 *   batched         `creating` at or above write-pace's `DEFAULT_BATCH_THRESHOLD`;
 *   batchWrites     when batched, the writes from the stroke's first through its last content-creating one — the
 *                   count the executor announces, so every content-creating write is a batch gap from its neighbour;
 *   pacingMs        what that adds: (batchWrites − 1) × `DEFAULT_BATCH_GAP_MS`, 0 when not batched;
 *   budgetMs        what pacing may spend: the job's `RELAY_JOB_TIMEOUT_MS` less `ORDINARY_STROKE_RUN_MS`, the
 *                   allowance an ordinary stroke's job has after it starts (never the completion ceiling, which
 *                   carries the runner wait);
 *   maxBatchWrites  the most batched writes that budget holds;
 *   fits            pacingMs ≤ budgetMs.
 */
export function strokePacing(payload) {
  let writes = 0;
  let creating = 0;
  let lastCreating = 0;
  for (const action of Array.isArray(payload?.actions) ? payload.actions : []) {
    const spec = OPS[action?.op];
    if (!spec) continue;
    for (const [i, req] of spec.requests(action, payload.repo).entries()) {
      if (!isWriteMethod(req.graphql ? 'POST' : req.verb)) continue;
      writes += 1;
      if (i === 0 && CONTENT_CREATING_OPS.includes(action.op)) {
        creating += 1;
        lastCreating = writes;
      }
    }
  }
  const threshold = DEFAULT_BATCH_THRESHOLD;
  const gapMs = DEFAULT_BATCH_GAP_MS;
  const batched = creating >= threshold;
  const batchWrites = batched ? lastCreating : 0;
  const pacingMs = batched ? (batchWrites - 1) * gapMs : 0;
  const budgetMs = RELAY_JOB_TIMEOUT_MS - ORDINARY_STROKE_RUN_MS;
  return { creating, writes, threshold, gapMs, batched, batchWrites, pacingMs, budgetMs, maxBatchWrites: Math.floor(budgetMs / gapMs) + 1, fits: pacingMs <= budgetMs };
}

/** The per-op doors that pace a batch across strokes, one card per call — what an over-budget stroke is sent to. */
export const BATCH_DOORS = Object.freeze(['issue-create.mjs', 'post-stamped.mjs', 'issue-transfer.mjs', 'close-cards.mjs', 'label-write.mjs']);

/** The refusal a stroke over the job's budget gets — at the packer, and again at the executor. Pure. */
export function strokeBudgetRefusal(p) {
  return (
    `this stroke carries ${p.creating} content-creating action(s) (${CONTENT_CREATING_OPS.join(', ')}), at or above write-pace's batch ` +
    `threshold of ${p.threshold}, so the runner paces its first ${p.batchWrites} write(s) ${fmtDuration(p.gapMs)} apart (rule ⑤): ` +
    `${fmtDuration(p.pacingMs)} of pacing, over the ${fmtDuration(p.budgetMs)} the relay job can spend on it (its ${fmtDuration(RELAY_JOB_TIMEOUT_MS)} ` +
    `timeout less the ${fmtDuration(ORDINARY_STROKE_RUN_MS)} an ordinary stroke's job is allowed) — one stroke holds at most ${p.maxBatchWrites} batched ` +
    `write(s). Send a batch through the per-op doors (${BATCH_DOORS.map((d) => `scripts/pm/${d}`).join(', ')}), one card per call, behind ONE ` +
    '`node scripts/pm/write-pace.mjs --announce-batch N`; a direct dispatch.mjs stroke is for landing. ⛔ Never a shorter gap to make it fit'
  );
}

/** The line a seat reads when its stroke is batched: the pause is the contract, and the wait covers it. Pure. */
export function batchedStrokeText(p, ceilingMs) {
  return (
    `this stroke carries ${p.creating} content-creating action(s), at or above write-pace's batch threshold of ${p.threshold} — the runner ` +
    `announces a rule ⑤ batch and paces its first ${p.batchWrites} write(s) ${fmtDuration(p.gapMs)} apart (${fmtDuration(p.pacingMs)} of ` +
    `pacing, the contract and not a hang), so the wait for its run is ${fmtDuration(ceilingMs)}.`
  );
}

// ---------------------------------------------------------------------------
// Transport — the one POST, paced; the reads around it are not.
// ---------------------------------------------------------------------------

async function rest(api, path, { method = 'GET', body = null } = {}, deps = {}) {
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const token = deps.token ?? '';
  const paceDeps = deps.pace ?? {};
  const paced = isWriteMethod(method);
  if (paced) await paceWrite({ token, kind: `fleet-write dispatch ${method}` }, paceDeps);
  // A body given as a function is built HERE, after the pace turn is held and immediately before the fetch — the
  // dispatch's `dispatched_at` is stamped this way, so no pace wait is spent out of the relay's age limit.
  body = typeof body === 'function' ? body() : body;
  let res;
  try {
    res = await fetchImpl(`${api}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    if (paced) releaseWriteLease(paceDeps.file);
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
  if (paced) {
    noteResponse(
      { token, status: res.status, headers: res.headers, body: json, verdict: classifyHttp({ status: res.status, rateRemaining: rateRemaining === null ? null : Number(rateRemaining), body: json }) },
      paceDeps,
    );
  }
  return { status: res.status, rateRemaining: rateRemaining === null ? null : Number(rateRemaining), json, detail: typeof json?.message === 'string' ? json.message : '', call: `${method} ${path}` };
}

/** Every page of a list endpoint (at most `maxPages`), or the first failing answer. Reads only — never paced. */
async function listAll(api, path, t, maxPages = 10) {
  const rows = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await rest(api, `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, {}, t);
    if (r.status !== 200 || !Array.isArray(r.json)) return { ok: false, rows, failed: r };
    rows.push(...r.json);
    if (r.json.length < 100) break;
  }
  return { ok: true, rows };
}

/**
 * The relay annotations on a run's check runs — its jobs, then each job's
 * check-run annotations, every message through `parseRelayAnnotation`,
 * `parseRelayAdvisoryAnnotation`, `parseRelayAdvisoryReadAnnotation` and
 * `parseRelayAdvisoryNoteAnnotation` (the rest of the check run's annotations
 * are ignored). Returns `{ state, parsed, advisories, reads, notes, why }`: `read`, or `unread` naming the call that did not answer, with
 * whatever was parsed before it. Reads only — never paced; never throws.
 */
export async function readRunAnnotations(runId, deps = {}) {
  const api = deps.api ?? DEFAULT_API;
  const t = { fetch: deps.fetch, token: deps.token };
  const said = (r) => `${r.call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}`;
  const jobs = await rest(api, `/repos/${RELAY_REPO}/actions/runs/${runId}/jobs?per_page=100`, {}, t);
  if (jobs.status !== 200 || !Array.isArray(jobs.json?.jobs)) return { state: 'unread', parsed: [], advisories: [], reads: [], notes: [], why: said(jobs) };
  const parsed = [];
  const advisories = [];
  const reads = [];
  const notes = [];
  for (const job of jobs.json.jobs) {
    const id = checkRunIdOf(job);
    if (id === null) continue;
    const r = await rest(api, `/repos/${RELAY_REPO}/check-runs/${id}/annotations?per_page=100`, {}, t);
    if (r.status !== 200 || !Array.isArray(r.json)) return { state: 'unread', parsed, advisories, reads, notes, why: said(r) };
    for (const a of r.json) {
      const row = parseRelayAnnotation(a?.message);
      if (row) parsed.push(row);
      const filed = parseRelayAdvisoryAnnotation(a?.message);
      if (filed) advisories.push(filed);
      const part = parseRelayAdvisoryReadAnnotation(a?.message);
      if (part) reads.push(part);
      const noted = parseRelayAdvisoryNoteAnnotation(a?.message);
      if (noted) notes.push(noted);
    }
  }
  return { state: 'read', parsed, advisories, reads, notes, why: '' };
}

/** The same messages from the service, which has no run to annotate: the first lines of its check run's summary, up to the first other one. */
export function serviceAnnotations(summary) {
  const rows = String(summary ?? '').split('\n').map(parseRelayAnnotation);
  const end = rows.indexOf(null);
  return end === -1 ? rows : rows.slice(0, end);
}

/**
 * The annotations a stroke's success run carries, matched to its actions and
 * said: one line per row, per ignored row, per annotated action no row names,
 * and one when the read did not answer. A stroke with no annotated op reads
 * nothing (`state: 'none'`). Returns `{ state, rows, ignored, advisories,
 * reads, why }` — `reads` the parsed parts of a read's sealed answer, never
 * logged here: `sendFleetWrite` opens them.
 */
async function runAnnotationsFor(payload, run, deps) {
  const annotated = payload.actions.map((a, i) => ({ action: i + 1, op: a.op })).filter((a) => Object.hasOwn(ANNOTATED_OPS, a.op));
  const filing = payload.actions.map((a, i) => ({ action: i + 1, op: a.op, publishes: advisoryPublishes(a) })).filter((a) => ADVISORY_ANNOTATED_OPS.includes(a.op) || a.publishes);
  const reading = payload.actions.some((a) => ADVISORY_READ_OPS.includes(a.op) || ADVISORY_NOTE_OPS.includes(a.op));
  if (!annotated.length && !filing.length && !reading) return { state: 'none', rows: [], ignored: [], advisories: [], reads: [], notes: [], why: '' };
  const read = deps.service ? { state: 'read', parsed: serviceAnnotations(run.summary) } : await readRunAnnotations(run.id, deps);
  const { rows, ignored } = matchRunAnnotations(payload, read.parsed);
  const filed = matchRunAdvisories(payload, read.advisories ?? []);
  const log = deps.log;
  for (const r of rows) log(`fleet-write: run ${run.id}'s annotation names action ${r.action} ${r.op} → ${r.repo}#${r.number} ${r.url} (the platform's own answer).`);
  for (const r of ignored) log(`fleet-write: run ${run.id}'s annotation for action ${r.action} ${r.op} (#${r.number}) is ignored — ${r.why}.`);
  for (const r of filed.rows) {
    log(
      r.op === ADVISORY_PUBLISH_OP
        ? `fleet-write: run ${run.id}'s annotation names action ${r.action} ${r.op} → advisory ${r.ghsaId} PUBLISHED, read back with its versions — record run ${run.id} on the seat post, the id alone.`
        : `fleet-write: run ${run.id}'s annotation names action ${r.action} ${r.op} → advisory ${r.ghsaId} (the platform's own answer).`,
    );
  }
  for (const r of filed.ignored) log(`fleet-write: run ${run.id}'s annotation for action ${r.action} ${r.op} is ignored — ${r.why}.`);
  if (read.state === 'unread') log(`fleet-write: run ${run.id}'s annotations could not be read — ${read.why}; a number no annotation above names is read from the board instead.`);
  for (const a of annotated) {
    if (!rows.some((r) => r.action === a.action)) log(`fleet-write: no annotation on run ${run.id} names action ${a.action} ${a.op} — its number is read from the board instead (the fallback).`);
  }
  // A report has no fallback a seat can read: until it is a collaborator, the advisory is invisible to it.
  for (const a of filing) {
    if (filed.rows.some((r) => r.action === a.action)) continue;
    // A publish's id is the one the seat sent; the run's success is the executor's read-back as published.
    if (a.publishes) log(`fleet-write: no annotation on run ${run.id} names action ${a.action} ${a.op}'s published id — the run succeeded, so the executor read the advisory back as published with its versions; record run ${run.id} on the seat post; ⛔ do not re-send the publish.`);
    else log(`fleet-write: no annotation on run ${run.id} names action ${a.action} ${a.op}'s advisory id — the run's summary row holds it, which a seat container cannot read, and the seat cannot list the repository's advisories: ask the maintainer for the id; ⛔ do not re-send the ${a.op === 'advisory_create' ? 'draft' : 'report'}.`);
  }
  return { state: read.state, rows, ignored, advisories: filed.rows, reads: read.reads ?? [], notes: read.notes ?? [], why: read.why };
}

/**
 * Read back every body a completed stroke wrote and judge it against the bytes
 * sent. Returns `{ state, rows }` — `state` from `strokeReadBackState`. Never
 * throws on a status: a read that fails makes its row `unverified`, with the
 * call and status in `why`. `taken` keeps two actions of one stroke from being
 * judged against the same created object. `annotations` are the run's matched
 * rows (`matchRunAnnotations`): an `issue_create` one of them names is read
 * at that number, never listed. `sleep` and `log` serve the `issue_create`
 * re-list alone (`ISSUE_CREATE_RELIST_DELAYS_MS`), which only an
 * `issue_create` no annotation names takes.
 */
export async function readBackStroke(payload, { dispatchedAt, annotations = [] }, deps = {}) {
  const targets = readBackTargets(payload);
  if (!targets.length) return { state: 'none', rows: [] };
  const api = deps.api ?? DEFAULT_API;
  const t = { fetch: deps.fetch, token: deps.token };
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = deps.log ?? ((line) => console.error(line));
  const judge = deps.judge ?? (await loadReadBackJudge());
  const since = dispatchedAt - READ_BACK_SLACK_MS;
  const sinceIso = encodeURIComponent(new Date(since).toISOString());
  const created = (row) => Date.parse(row?.created_at ?? '') >= since;
  const repo = payload.repo;
  const taken = new Set();
  const rows = [];
  const unread = (target, where, r) => ({ action: target.action, op: target.op, where, verdict: 'unverified', cls: 'unread', why: `${r.call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}` });
  for (const target of targets) {
    const judged = (where, stored) => ({ action: target.action, op: target.op, where, ...judgeStoredBody({ op: target.op, sent: target.sent, stored }, judge) });
    if (target.op === 'issue_patch' || target.op === 'comment_edit') {
      const path = target.op === 'issue_patch' ? `/repos/${repo}/issues/${target.issue}` : `/repos/${repo}/issues/comments/${target.comment_id}`;
      const where = target.op === 'issue_patch' ? `${repo}#${target.issue}` : `${repo} comment ${target.comment_id}`;
      const r = await rest(api, path, {}, t);
      rows.push(r.status === 200 && r.json ? judged(where, r.json.body) : unread(target, where, r));
      continue;
    }
    // An `issue_create` the run's annotation names is read AT that number — the platform's own answer to the create:
    // one GET, no list, no re-list (header). A read that fails is `unread`, as any addressed read is.
    const named = target.op === 'issue_create' ? annotations.find((a) => a.op === target.op && a.action === target.action) : undefined;
    if (named) {
      const where = `${repo}#${named.number}`;
      const r = await rest(api, `/repos/${repo}/issues/${named.number}`, {}, t);
      if (r.status === 200 && r.json) {
        if (r.json.id !== undefined) taken.add(r.json.id);
        rows.push({ ...judged(where, r.json.body), foundBy: 'annotation', ...(Array.isArray(target.labels) ? labelsReading(target, r.json) : {}) });
      } else rows.push({ ...unread(target, where, r), foundBy: 'annotation' });
      continue;
    }
    if (target.op === 'issue_create' || target.op === 'pr_create') {
      const isPr = target.op === 'pr_create';
      const head = isPr ? (String(target.head).includes(':') ? String(target.head) : `${repo.split('/')[0]}:${target.head}`) : null;
      const path = isPr
        ? `/repos/${repo}/pulls?state=all&head=${encodeURIComponent(head)}&sort=created&direction=desc`
        : `/repos/${repo}/issues?state=all&sort=created&direction=desc&since=${sinceIso}`;
      const where = isPr ? `${repo} head ${head}` : `${repo} (new issue)`;
      const find = (listedRows) => listedRows.find((o) => created(o) && !taken.has(o.id) && (isPr ? true : !o.pull_request && String(o.title ?? '').trim() === String(target.title ?? '').trim()));
      let listed = await listAll(api, path, t, isPr ? 1 : 3);
      let hit = find(listed.rows);
      // `issue_create` alone: the list lags a create (header), so a list that ANSWERED without the title sent is re-read
      // on the bounded schedule before `unfound`. Reads only — ⛔ the create is never re-sent.
      const relists = isPr ? [] : ISSUE_CREATE_RELIST_DELAYS_MS;
      let waited = 0;
      for (let i = 0; i < relists.length && listed.ok && !hit; i++) {
        log(`fleet-write: read-back action ${target.action} ${target.op} ${where}: no issue created since the dispatch carries the title sent yet — re-list ${i + 1}/${relists.length} in ${relists[i]} ms (the issue list lags a create; ⛔ the create is not re-sent).`);
        await sleep(relists[i]);
        waited += relists[i];
        listed = await listAll(api, path, t, 3);
        hit = find(listed.rows);
        if (hit) log(`fleet-write: read-back action ${target.action} ${target.op}: ${repo}#${hit.number} found on re-list ${i + 1}, ${waited} ms after the first list.`);
      }
      if (!listed.ok && !hit) {
        rows.push(unread(target, where, listed.failed));
        continue;
      }
      if (!hit) {
        const tried = relists.length ? ` (listed ${relists.length + 1} times over ${waited} ms)` : '';
        rows.push({ action: target.action, op: target.op, where, verdict: 'unverified', cls: 'unfound', why: isPr ? `no pull request on ${head} was created since the dispatch` : `no issue created on ${repo} since the dispatch carries the title sent${tried}` });
        continue;
      }
      taken.add(hit.id);
      rows.push({ ...judged(`${repo}#${hit.number}`, hit.body), ...(isPr ? assigneesReading(target, hit) : { foundBy: 'list' }), ...(isPr || Array.isArray(target.labels) ? labelsReading(target, hit) : {}) });
      continue;
    }
    // `comment`: only the body finds a new comment, so a body that matches nothing is unverified, never not-stored.
    const where = `${repo}#${target.issue} (new comment)`;
    const listed = await listAll(api, `/repos/${repo}/issues/${target.issue}/comments?since=${sinceIso}`, t);
    const candidates = listed.rows.filter((c) => created(c) && !taken.has(c.id));
    const hit = [...candidates].reverse().find((c) => judgeStoredBody({ op: target.op, sent: target.sent, stored: c.body }, judge).verdict === 'landed');
    if (hit) {
      taken.add(hit.id);
      rows.push(judged(`${repo}#${target.issue} comment ${hit.id}`, hit.body));
      continue;
    }
    if (!listed.ok) {
      rows.push(unread(target, where, listed.failed));
      continue;
    }
    // One candidate is named with its first difference as a LEAD, never as a verdict: it may be someone else's comment.
    const lone = candidates.length === 1 ? judgeStoredBody({ op: target.op, sent: target.sent, stored: candidates[0].body }, judge) : null;
    const lead = lone && lone.verdict === 'not-stored' ? `; the one comment created since then (${candidates[0].id}) first differs at byte ${lone.offset}${lone.replacements > 0 ? ` and carries ${lone.replacements} extra U+FFFD` : ''}` : '';
    rows.push({ action: target.action, op: target.op, where, verdict: 'unverified', cls: 'unfound', why: `${candidates.length} comment(s) created on #${target.issue} since the dispatch, none holding the bytes sent${lead}` });
  }
  return { state: strokeReadBackState(rows), rows };
}

/** Every action in a judged payload that starts a workflow run, with the file and ref it named. Pure. */
export function runReadBackTargets(payload) {
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  return actions.map((a, i) => ({ action: i + 1, op: a?.op, workflow: a?.workflow, ref: a?.ref })).filter((x) => RUN_OPS.includes(x.op) && typeof x.workflow === 'string');
}

/**
 * Read back the run each `RUN_OPS` action started (header). Returns `{ state,
 * rows }` — `state` is `none` when the stroke starts no run, else
 * `strokeReadBackState` over rows whose verdict is `landed` (the run found, in
 * `run`: id, url, status, conclusion, created_at, actor; `candidates` counts
 * the runs created since the dispatch) or `unverified` (`cls` `unread`: the
 * list did not answer, the call in `why`; `unfound`: no run created since the
 * dispatch within `windowMs`). Reads only; never throws on a status; ⛔ never
 * re-sends.
 */
export async function readBackRuns(payload, { dispatchedAt }, deps = {}) {
  const targets = runReadBackTargets(payload);
  if (!targets.length) return { state: 'none', rows: [] };
  const api = deps.api ?? DEFAULT_API;
  const t = { fetch: deps.fetch, token: deps.token };
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = deps.log ?? ((line) => console.error(line));
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS;
  const windowMs = deps.windowMs ?? RUN_READ_BACK_WINDOW_MS;
  const since = dispatchedAt - READ_BACK_SLACK_MS;
  const repo = payload.repo;
  const rows = [];
  for (const target of targets) {
    const path = `/repos/${repo}/actions/workflows/${encodeURIComponent(target.workflow)}/runs?event=workflow_dispatch&branch=${encodeURIComponent(String(target.ref))}&per_page=5`;
    const where = `${repo} ${target.workflow}@${target.ref}`;
    const base = { action: target.action, op: target.op, workflow: target.workflow, where };
    const first = now();
    let reads = 0;
    let row = null;
    while (row === null) {
      const r = await rest(api, path, {}, t);
      reads += 1;
      if (r.status !== 200 || !Array.isArray(r.json?.workflow_runs)) {
        row = { ...base, verdict: 'unverified', cls: 'unread', run: null, candidates: 0, reads, why: `${r.call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}` };
        break;
      }
      const candidates = r.json.workflow_runs.filter((run) => Date.parse(run?.created_at ?? '') >= since).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      if (candidates.length) {
        const hit = candidates[0];
        row = { ...base, verdict: 'landed', cls: 'found', candidates: candidates.length, reads, run: { id: hit.id, url: hit.html_url ?? null, status: hit.status ?? null, conclusion: hit.conclusion ?? null, created_at: hit.created_at ?? null, actor: hit.actor?.login ?? null } };
        break;
      }
      if (now() - first >= windowMs) {
        row = { ...base, verdict: 'unverified', cls: 'unfound', run: null, candidates: 0, reads, why: `no workflow_dispatch run of ${target.workflow} on ${target.ref} created since the dispatch was listed within ${windowMs} ms (${reads} read(s)); the dispatch was accepted, so the run may still appear — read ${repo}'s Actions, ⛔ do not dispatch again blind` };
        break;
      }
      log(`fleet-write: read-back action ${target.action} ${target.op} ${where}: no run created since the dispatch is listed yet — re-read in ${pollMs} ms (reads only; ⛔ the dispatch is not re-sent).`);
      await sleep(pollMs);
    }
    rows.push(row);
  }
  return { state: strokeReadBackState(rows), rows };
}

/** The transcript line for one started-run read-back row. Pure. */
export function runReadBackLine(row) {
  const head = `fleet-write: read-back action ${row.action} ${row.op} ${row.where}`;
  if (row.verdict === 'landed') {
    const more = row.candidates > 1 ? ` — ⚠️ ${row.candidates} runs were created since the dispatch; the newest is named, read the others before acting on it` : '';
    return `${head}: run ${row.run.id}${row.run.url ? ` ${row.run.url}` : ''} (${row.run.status ?? '?'}${row.run.conclusion ? `, ${row.run.conclusion}` : ''}) created ${row.run.created_at ?? '?'} by ${row.run.actor ?? '?'}${more}.`;
  }
  return `${head}: ⚠️ UNVERIFIED — ${row.why}.`;
}

/**
 * Send one packed payload and wait for its run.
 *
 * Returns `{ state, ok, status, verdict, run, requestId, dispatchedAt, startMs, ceilingMs, detail, readBack }` where `state` is one of
 * `held` (nothing was sent: runners are scarce, `hold` is `ciHold`'s answer, `dispatchedAt` null) ·
 * `success` (the run succeeded and every body reads back as sent) · `failure` (the run completed otherwise, or — `notStored:
 * true` — it succeeded and the read-back measured a body the board does not hold as sent) · `unverified` (it succeeded and a
 * body could not be read back) · `no-run` · `timeout` · `refused` (a 4xx on the dispatch itself). A dispatch GitHub never
 * acknowledged (no HTTP answer, a 5xx) is not `refused`: its run is looked for like any other's, and the result carries
 * `unacknowledged`, the words for what came back. `readBack` is `readBackStroke`'s
 * answer, present once the run succeeded, and so is `annotations` — `{ state, rows, ignored, why }`, the run's
 * annotations matched to the stroke (`state` `none` when it carries no annotated op). Never throws on an HTTP status.
 * `reads` is `openRunAdvisoryReads`' answer for an `advisory_read` stroke, opened with `deps.advisoryReadKeys` (the
 * keys `armAdvisoryReads` made in this process); a read that does not open makes the state `unverified`. The log
 * says a read's counts alone (`advisoryReadLine`); ⛔ the plaintext is in `reads` and nowhere else this prints.
 * `notes` is `confirmRunAdvisoryNotes`' answer for an `advisory_note` stroke, against `deps.advisoryNotes` (the counts
 * and keyed digests `armAdvisoryNotes` kept); a note not confirmed makes the state `unverified` — ⛔ never re-sent.
 */
export async function sendFleetWrite(payload, deps = {}) {
  const api = deps.api ?? DEFAULT_API;
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = deps.log ?? ((line) => console.error(line));
  const ceilings = deps.ceilings ?? ceilingsFrom(deps.env ?? process.env);
  for (const note of ceilings.notes ?? []) log(`fleet-write: ${note}`);
  // A batched stroke runs as long as the runner is told to pause (the header's batch-gap section): waited for, never
  // reported UNCONFIRMED for pausing as told.
  const pacing = strokePacing(payload);
  const ceilingMs = ceilings.ceilingMs + pacing.pacingMs;
  const t = { fetch: deps.fetch, token: deps.token, pace: deps.pace };
  const requestId = payload.request_id;
  // While runners are scarce a stroke that starts a full test run waits at the seat, whole (`ci-hold.mjs`).
  const hold = await ciHold(payload, { get: (path) => rest(api, path, {}, t), now });
  for (const line of hold.lines) log(`fleet-write: ${line}`);
  if (hold.held.length > 0) {
    await markHold(hold, payload, { api, t, now, log, env: deps.env ?? process.env });
    return { requestId, state: 'held', ok: false, status: null, verdict: 'held', run: null, dispatchedAt: null, hold, detail: hold.why };
  }
  // The always-on service or the relay's workflow, decided here and never after the dispatch (`service-route.mjs`).
  const route = await chooseRoute(payload, { batched: pacing.batched, get: (path) => rest(api, path, {}, t), now, env: deps.env ?? process.env });
  if (route.service) log(`fleet-write: this stroke goes to the service — ${route.why}.`);
  // The limit the SENT payload declared (`undefined`: none, the legacy one): the never-started point is its own (`dead-letter.mjs`).
  const deadLetterMs = route.service ? SERVICE_LIMIT_MS : payload[DEAD_LETTER_MS_KEY];
  const startMs = route.service ? Math.min(ceilings.startMs, neverStartedAfterMs(SERVICE_LIMIT_MS)) : ceilings.startMs;
  const pollMs = route.service ? Math.min(ceilings.pollMs, SERVICE_POLL_MS) : ceilings.pollMs;
  const base = { requestId, startMs, ceilingMs, run: null, deadLetterMs };

  // The age the relay dead-letters by is THIS reading, taken after the pace turn is held and immediately before the
  // fetch, and stamped into the payload: the relay and the poller below measure one interval from one instant
  // (`dead-letter.mjs`), and a pace wait is spent before it rather than out of the relay's limit.
  let dispatchedAt = null;
  const stampNow = () => {
    dispatchedAt = now();
    const stamped = { ...payload, [DISPATCHED_AT_KEY]: dispatchStamp(dispatchedAt) };
    return route.service ? { event_type: SERVICE_EVENT_TYPE, client_payload: { ...stamped, [DEAD_LETTER_MS_KEY]: SERVICE_LIMIT_MS } } : { event_type: RELAY_EVENT_TYPE, client_payload: stamped };
  };
  const sent = await rest(api, `/repos/${RELAY_REPO}/dispatches`, { method: 'POST', body: stampNow }, t);
  dispatchedAt ??= now();
  const verdict = classifyHttp({ status: sent.status, rateRemaining: sent.rateRemaining, body: sent.json });
  const why = sent.detail ? ` (${sent.detail})` : '';
  if (sent.status >= 400 && sent.status < 500) {
    log(`fleet-write: ${sent.call} -> HTTP ${sent.status}${why} — the dispatch was NOT accepted (${verdict}); nothing ran.`);
    return { ...base, state: 'refused', ok: false, status: sent.status, verdict, dispatchedAt, detail: sent.detail };
  }
  // Only a 4xx is a refusal. Anything else that is not the 204 leaves it open whether GitHub took the dispatch, so its
  // run is looked for like any other's (header: a lost answer is not a refusal). ⛔ The dispatch is never sent again.
  if (sent.status !== 204) {
    base.unacknowledged = sent.status === 0 ? `got no HTTP answer${why}` : `was answered HTTP ${sent.status}${why}`;
    log(`fleet-write: ${sent.call} -> HTTP ${sent.status}${why} — request ${requestId} may or may not have been taken; looking for its run (⛔ not sent again).`);
  } else {
    log(`fleet-write: dispatched request ${requestId} to ${RELAY_REPO} (HTTP 204) — ${payload.actions.length} action(s) for ${payload.repo}; waiting for its run.`);
  }
  const acceptance = { status: sent.status, verdict };
  if (pacing.batched) log(`fleet-write: ${batchedStrokeText(pacing, ceilingMs)}`);
  // One progress line a minute while the run is awaited, so a runner backlog reads as a wait and not a hang.
  let nextProgressAt = dispatchedAt + WAIT_PROGRESS_MS;
  const progress = (runNow) => {
    const at = now();
    if (at < nextProgressAt) return;
    while (nextProgressAt <= at) nextProgressAt += WAIT_PROGRESS_MS;
    log(waitProgressText({ elapsedMs: at - dispatchedAt, run: runNow, neverStartedAtMs: base.unacknowledged && !runNow ? null : neverStartedAfterMs(relayLimitMs(deadLetterMs)), startMs, ceilingMs }));
  };

  // ── find the run — the relay's workflow run, or the check run the service answers with ─────
  const since = new Date(dispatchedAt - 60_000).toISOString();
  const listPath = route.service
    ? checkRunsPath(answerName(requestId))
    : `/repos/${RELAY_REPO}/actions/runs?event=repository_dispatch&per_page=${RUN_LIST_PAGE}&created=%3E%3D${encodeURIComponent(since)}`;
  const runIn = (json) => {
    if (route.service) return { hit: checkRunNamed(answerName(requestId), json), full: false };
    const rows = json?.workflow_runs ?? [];
    return { hit: rows.find((r) => runMatches(r, requestId)), full: rows.length >= RUN_LIST_PAGE };
  };
  let run = null;
  let listFailure = null;
  // When the reading the poller acts on was REQUESTED: an answer reflects a moment after it (`neverStarted`).
  let readAt = dispatchedAt;
  // A page that came back FULL may hold the run on a later page: it is no proof that no run exists (`neverStarted`).
  let listFull = false;
  while (run === null) {
    readAt = now();
    const list = await rest(api, listPath, {}, t);
    const found = list.status === 200 ? runIn(list.json) : { hit: undefined };
    if (list.status !== 200 || (route.service && found.hit === undefined)) {
      listFailure = list;
    } else {
      listFailure = null;
      listFull = found.full;
      const { hit } = found;
      if (hit) run = { id: hit.id, url: hit.html_url ?? null, status: hit.status ?? null, conclusion: hit.conclusion ?? null, title: hit.output?.title ?? null, summary: hit.output?.summary ?? null };
    }
    if (run !== null) break;
    // The window closes on the reading's own time, so the last reading of a default window is the never-started one.
    if (readAt - dispatchedAt >= startMs) {
      if (listFailure) {
        log(`fleet-write: ${listFailure.call} -> HTTP ${listFailure.status}${listFailure.detail ? ` (${listFailure.detail})` : ''} — the run list could not be read, so the run cannot be found.`);
        return { ...base, state: 'no-run', ok: false, ...acceptance, dispatchedAt, detail: `run list HTTP ${listFailure.status}`, listUnreadable: true, neverStarted: false };
      }
      return { ...base, state: 'no-run', ok: false, ...acceptance, dispatchedAt, detail: listFull ? `no run appeared on a FULL page of ${RUN_LIST_PAGE}` : 'no run appeared', neverStarted: !base.unacknowledged && !listFull && neverStarted({ dispatchedAtMs: dispatchedAt, readAtMs: readAt, noRun: true, deadLetterMs }) };
    }
    progress(null);
    await sleep(pollMs);
  }
  log(`fleet-write: run ${run.id} found (${run.status})${run.url ? ` ${run.url}` : ''}.`);

  // ── wait for it ───────────────────────────────────────────────────────────
  while (run.status !== 'completed') {
    if (now() - dispatchedAt >= ceilingMs) return { ...base, run, state: 'timeout', ok: false, ...acceptance, dispatchedAt, detail: `run ${run.id} ${run.status}`, neverStarted: neverStarted({ dispatchedAtMs: dispatchedAt, readAtMs: readAt, runStatus: run.status, deadLetterMs }) };
    progress(run);
    await sleep(pollMs);
    const at = now();
    // The service's is read by name each time: should it have made two, the completed one is the answer.
    const one = await rest(api, route.service ? listPath : `/repos/${RELAY_REPO}/actions/runs/${run.id}`, {}, t);
    if (route.service) one.json = one.status === 200 ? runIn(one.json).hit : null;
    if (one.status === 200 && one.json) {
      run = { id: one.json.id ?? run.id, url: one.json.html_url ?? run.url, status: one.json.status ?? run.status, conclusion: one.json.conclusion ?? null, title: one.json.output?.title ?? null, summary: one.json.output?.summary ?? null };
      // Only an answer that NAMES a status is a reading of it: a status-less 200 keeps the old status, and dating that
      // old status to this later request would let a run read `queued` once count as unstarted at its never-started point (`neverStarted`).
      if (one.json.status != null) readAt = at;
    }
  }
  const ok = run.conclusion === 'success';
  // The service says why in its check run's title; a workflow run has none.
  const said = `conclusion ${run.conclusion}${run.title ? ` (${run.title})` : ''}`;
  log(`fleet-write: run ${run.id} completed — ${said}${run.url ? ` ${run.url}` : ''}.`);
  const done = { ...base, run, ...acceptance, dispatchedAt };
  // Cut off after it had started: it may have written, which is the ceiling's answer and not a failure's.
  if (route.service && run.conclusion === 'timed_out') return { ...done, state: 'timeout', ok: false, interrupted: true, neverStarted: false, detail: said };
  if (!ok) return { ...done, state: 'failure', ok: false, detail: said };

  // ── the run's annotations — the numbers it created or moved, where a seat CAN read them (header) ─────
  const annotations = await runAnnotationsFor(payload, run, { api, fetch: deps.fetch, token: deps.token, log, service: route.service });
  // ── a read's sealed answer — opened with the key only this process holds; its read-back, and its only one (header) ─────
  const reads = openRunAdvisoryReads(payload, annotations.reads ?? [], deps.advisoryReadKeys);
  for (const row of reads) log(advisoryReadLine(row, { runId: run.id, reveal: deps.reveal === true }));
  const unopened = reads.find((r) => r.state !== 'opened');
  if (unopened) return { ...done, state: 'unverified', ok: false, annotations, reads, detail: `conclusion success, but UNVERIFIED — action ${unopened.action} (${unopened.op}): ${unopened.why}` };
  // ── a note's read-back — the run's notice against the count and keyed digest only this process holds (header) ─────
  const noted = confirmRunAdvisoryNotes(payload, annotations.notes ?? [], deps.advisoryNotes);
  for (const row of noted) log(advisoryNoteLine(row, { runId: run.id }));
  const unconfirmed = noted.find((r) => r.state !== 'confirmed');
  if (unconfirmed) return { ...done, state: 'unverified', ok: false, annotations, reads, notes: noted, detail: `conclusion success, but UNVERIFIED — action ${unconfirmed.action} (${unconfirmed.op}): ${unconfirmed.why}` };

  // ── read it back — the run's success is the executor's, not the write's ─────
  const readBack = await readBackStroke(payload, { dispatchedAt, annotations: annotations.rows }, { api, fetch: deps.fetch, token: deps.token, judge: deps.judge, sleep, log });
  for (const row of readBack.rows) log(readBackLine(row));
  // ── the run(s) it started — the executor's answer carries none, so the seat lists them (header) ─────
  const runs = await readBackRuns(payload, { dispatchedAt }, { api, fetch: deps.fetch, token: deps.token, now, sleep, log, pollMs });
  for (const row of runs.rows) log(runReadBackLine(row));
  if (readBack.state === 'not-stored') {
    const first = readBack.rows.find((r) => r.verdict === 'not-stored');
    return { ...done, state: 'failure', ok: false, notStored: true, readBack, runs, annotations, reads, notes: noted, detail: `conclusion success, but NOT STORED — action ${first.action} (${first.op} ${first.where}) first differs from the bytes sent at byte ${first.offset}` };
  }
  if (readBack.state === 'unverified' || runs.state === 'unverified') {
    const first = [...readBack.rows, ...runs.rows].find((r) => r.verdict === 'unverified');
    return { ...done, state: 'unverified', ok: false, readBack, runs, annotations, reads, notes: noted, detail: `conclusion success, but UNVERIFIED — action ${first.action} (${first.op}): ${first.why ?? first.cls}` };
  }
  await markHold(hold, payload, { api, t, now, log, env: deps.env ?? process.env });
  return { ...done, state: 'success', ok: true, readBack, runs, annotations, reads, notes: noted, detail: `conclusion ${run.conclusion}` };
}

/**
 * Keep the held mark on its pulls (`ci-hold.mjs`, "The trace"): one dispatch, not waited for, and only on a route that
 * needs no runner. Whatever goes wrong is one line; the stroke's own answer never depends on it. ⛔ So the throttle's
 * refusal, which ends the process for any other write, is caught here: after a stroke that landed, its exit 10 would tell
 * the seat to send the stroke again. And the mark waits `MARK_TURN_MS` for its turn to write, not the throttle's minutes.
 */
async function markHold(hold, { repo, session }, { api, t, now, log, env }) {
  const actions = markers(hold);
  if (actions.length === 0) return;
  const refused = (code) => { throw new Error(`the write throttle refused it (${code})`); };
  const pace = { ...t.pace, env: { ...(t.pace?.env ?? process.env), OS_PM_WRITE_LEASE_WAIT_MS: String(MARK_TURN_MS) }, log: () => {}, exit: refused };
  const { payload } = packRequest({ repo, session, actions, now });
  const route = payload ? await chooseRoute(payload, { batched: false, get: (path) => rest(api, path, {}, t), now, env }) : { service: false, why: 'the mark did not pack' };
  if (!route.service) return void log(`fleet-write: the held mark was not updated — ${route.why}.`);
  const body = () => ({ event_type: SERVICE_EVENT_TYPE, client_payload: { ...payload, [DISPATCHED_AT_KEY]: dispatchStamp(now()), [DEAD_LETTER_MS_KEY]: SERVICE_LIMIT_MS } });
  try {
    const sent = await rest(api, `/repos/${RELAY_REPO}/dispatches`, { method: 'POST', body }, { ...t, pace });
    if (sent.status !== 204) log(`fleet-write: the held mark was not updated — HTTP ${sent.status}.`);
  } catch (e) {
    log(`fleet-write: the held mark was not updated — ${e?.message ?? e}.`);
  }
}

/**
 * The poller's once-a-minute line while it waits (`WAIT_PROGRESS_MS`): elapsed, what it sees, and when it stops. Pure.
 * `neverStartedAtMs` null: a dispatch GitHub never acknowledged, whose silence proves nothing — the window's end is named.
 */
export function waitProgressText({ elapsedMs, run, neverStartedAtMs, startMs, ceilingMs }) {
  const what = run ? `run ${run.id} ${run.status ?? '?'}` : 'no run listed yet';
  return `fleet-write: still waiting — ${Math.round(elapsedMs / 1000)} s since the dispatch, ${what}; ${neverStartedAtMs === null ? `the search for a run ends at ${Math.round(startMs / 1000)} s` : `NEVER STARTED reads at ${Math.round(neverStartedAtMs / 1000)} s`}, the ceiling ${Math.round(ceilingMs / 1000)} s (reads only; ⛔ the dispatch is not re-sent).`;
}

/** The exit a tool takes from a result that is not `success`. */
export function exitForResult(result) {
  if (result.state === 'held') return EXIT_CI_HELD;
  if (result.state === 'refused') return result.verdict === 'prerequisite' || result.verdict === 'ratelimit' ? EXIT_PREREQUISITE : EXIT_PLATFORM_REFUSAL;
  if (result.state === 'failure') return result.notStored ? EXIT_NOT_STORED : EXIT_PLATFORM_REFUSAL;
  if (result.state === 'no-run' || result.state === 'timeout' || result.state === 'unverified') return EXIT_UNCONFIRMED;
  return EXIT_OK;
}

/**
 * The route a tool takes for THIS write, resolved once: the transport, the
 * session the envelope needs, and the refusal an explicit `dispatch` gets
 * when its prerequisites fail. Async only for condition ③, which is read
 * once per process and only when the cheaper conditions already hold. Every
 * tool prints `reason` — the choice is never silent.
 */
export async function resolveRoute(env = process.env, deps = {}) {
  const first = selectTransport(env);
  if (first.error) return { ...first, session: null, sessionSource: null };
  if (first.requested === 'direct') return { ...first, session: null, sessionSource: null };
  // auto with ① or ② already failed: direct, said, and condition ③ is never read.
  if (first.requested === 'auto' && first.failed !== 'relay') return { ...first, session: null, sessionSource: null };
  const src = sessionSource(env);
  const session = src.session;
  if (first.requested === 'dispatch') {
    if (!session) {
      return {
        ...first,
        session: null,
        sessionSource: src.source,
        error: `${TRANSPORT_ENV}=dispatch needs this seat's own session_… id on the envelope, and there is none: ${src.reason}. A cloud seat's session is read from the container's ${CONTAINER_SESSION_ENV}; ${SESSION_ENV}=session_… overrides it (a local checkout, a test). ⛔ Not falling back to direct: that would change the identity the write is booked against.`,
      };
    }
    const relay = await relayLive({ ...deps, env });
    if (!relay.live) {
      return {
        ...first,
        session,
        sessionSource: src.source,
        error: `${TRANSPORT_ENV}=dispatch but ${relay.reason}. ⛔ Not falling back to direct: the operator asked for the relay${relay.definite ? `; use ${TRANSPORT_ENV}=auto to let a relay that is definitely gone or disabled fall back, or bring the relay back first (land the workflow, or re-enable it in the Actions UI)` : ' — and an indeterminate reading is not evidence the relay is gone; re-run once the read answers, or fix the route it failed on'}.`,
      };
    }
    return { ...first, session, sessionSource: src.source, reason: `${first.reason} — ${src.reason} — ${relay.reason}` };
  }
  // auto: ① and ② held (selectTransport would have answered direct otherwise), so ③ is read now. A definite
  // not-live reading is direct with its line; an INDETERMINATE one is a refusal the selector spells (fail closed).
  const relay = await relayLive({ ...deps, env });
  const sel = selectTransport(env, { relay });
  return { ...sel, session: sel.transport === 'dispatch' || sel.error ? session : null, sessionSource: sel.transport === 'dispatch' || sel.error ? src.source : null };
}

// ---------------------------------------------------------------------------
// Self-test — offline: a fake platform with a fake Actions run list, an
// injected clock, an injected throttle, no network.
// ---------------------------------------------------------------------------

const STATELESS_DOOR_BATTERY = "the stateless write at the relay's door: an actions file that takes a card's last pm state off, or parks it with a holder (an assign onto a parked card included), is refused before the dry-run exit with label-write's own sentence; the card read ONCE, shared with the kind rule; an unread card never a pass; a stroke closing its card reads nothing";
const RECORD_TIER_BATTERY = "a raw comment carrying a record's tier: a comment or comment_edit whose body is a record naming the tier is refused before anything is packed unless its tier_evidence passes post-stamped's own reader, the key taken off so no path leaves; an off-tier, missing or unreadable transcript and a reader that does not load fail closed; a body that is no record, or names another tier, passes unchanged";
const LOST_ANSWER_BATTERY = "the lost answer, on the relay's route and the service's alike: a dispatch with no HTTP answer, or a 5xx, is no refusal — its run is looked for by request id in the start window; found is what it is after a 204, none is UNCONFIRMED (6), never NEVER STARTED, after ONE dispatch; a 4xx stays refused with no run list read";
const CI_HOLD_BATTERY = "held back while runners are scarce: a stroke that would start a full test run waits whole, nothing of it written, exit 12; held at the upper number, let go after two readings under the lower one, in groups, and at once without a reading; every exempt pull passes, and one whose card or files cannot be read; the held mark never decides an answer";
const SELF_TEST_BATTERIES = Object.freeze({
  [RECORD_TIER_BATTERY]: 23,
  [STATELESS_DOOR_BATTERY]: 10,
  'the selector: OS_FLEET_TRANSPORT wins; auto is dispatch only under all three conditions and direct otherwise': 8,
  'the session: OS_FLEET_SESSION first, else derived from the container (cse_<id> → session_<id>), the reason naming the source; refused in dispatch mode when absent, never invented': 14,
  'the three conditions of auto: cloud, session and a live relay — each alone failing is direct with its line, all three is dispatch, explicit dispatch stays strict': 16,
  "condition ③'s second half — the workflow's Actions state: active is live; disabled_manually is the one other DEFINITE signal (direct with the line); any other state, a missing state, another status or no answer is indeterminate and refuses; read once after the file, cached; explicit dispatch refuses": 11,
  'fail closed: an indeterminate liveness read — 401, 403, 5xx, a malformed answer, no answer, or a read this process must not make — refuses naming the status, under auto and explicit dispatch alike; only 404 and disabled_manually turn a seat direct': 10,
  'the packer: one payload per stroke, a fresh request id under the cap, judged by the shared validator': 6,
  'the dispatch: one paced POST to the board repo with event_type and client_payload; 204 is acceptance, a 4xx a refusal': 7,
  [LOST_ANSWER_BATTERY]: 19,
  'the run-poller: the run named after the request id, its completion, its conclusion': 6,
  'the ceilings: no run in the start window, no completion in the ceiling — UNCONFIRMED, never retried': 7,
  'the read-back targets: every op the table lets carry a body — derived, each with a locator — and no other op is read back': 8,
  "the verdict: post-stamped's own classifier, imported — declared normalisations land, a split, lost or truncated byte is NOT STORED at its first differing byte, an unreadable body is unverified, the PR-create footer forgiven on pr_create alone": 13,
  "the round trip: the card's 41,699 bytes with a multi-byte character across every 16 KiB boundary of every stream, byte for byte through pack, the wire, the runner's event file, the validator and the executor; a per-chunk decode is NOT STORED": 8,
  'the read-back end to end: after a success run each body at its locator — a corrupted read-back exits 4 through the CLI, an unreadable or unfound one 6, a body-less stroke reads nothing, never a retry': 20,
  'the issue_create re-list: a list that lags the create reads back IDENTICAL on a bounded re-list; a real miss is still unfound (exit 6) after exactly the declared window; an unreadable re-list is unread; the create is never re-sent': 13,
  "the run's annotations: after a success run carrying an op that creates or moves a card its check-run annotations are read first — an issue_create they name read back AT that number with NO re-list; absent, unreadable, ignored or past the cap, the re-list as before; a stroke with no such op reads none": 14,
  'the wiring: the POST is paced and on the roster, the reads are not, the token never reaches the log': 5,
  'the CLI: a dry run sends nothing, usage, the exit ladder, the session derived from the container, a route read behind a dead proxy refuses': 11,
  'the no-run conformance: every sender — discovered from the source — answers an accepted dispatch with no run, or none completed, UNCONFIRMED (6) after ONE dispatch with ZERO direct writes, under auto and explicit dispatch alike, and so a dispatch whose answer was lost; under direct its write is seen': 27,
  "the started run: an action naming a workflow is read back as the newest workflow_dispatch run of that file created since the dispatch — the target repo's run list, read after the relay run completed and re-read within a bounded window; found is success naming id, url and actor; none in the window or an unreadable list is UNCONFIRMED (6) after ONE dispatch; a stroke naming no workflow reads none": 13,
  "the release.yml refresh at the seat: the stroke packs with inputs refresh_version_pr true and travels in ONE dispatch; its started run is read back from release.yml's own run list; force, false, absent or any other input is refused before anything is sent, exit 2": 6,
  "the batch gap at the seat: content creation read off the op table; a stroke at or above write-pace's threshold is batched through its last content-creating write and waited for exactly that much longer; a stroke whose pacing the relay job cannot hold is refused before anything is sent, naming the per-op doors; the job's timeout mirrors the workflow's": 13,
  "the signature at the seat's door: a comment_edit or issue_patch body opens with the seat's signature line or the file is usage (2), nothing packed; generated, body-less and the other doors' ops are left alone": 15,
  "the pull request body at the seat's door: an issue_patch body signed only by its LAST-line trailer passes when the platform answers its target is a pull request, before the dry-run exit; an issue, an unread target and a trailer-less body are refused; comment_edit takes no trailer": 21,
  "the kind rule at the relay's adding doors: a pm state on pr_create or on a labels_add whose target READS as a pull request, and pm:awaiting-merge on issue_create or on a labels_add whose target reads as an issue, are refused before the dry-run exit with label-write's own sentence, case-insensitively and for the whole file; an unread kind is never a pass; labels_remove and an ungoverned labels_add read nothing": 18,
  "the run_rerun_failed stroke at the seat: it packs as ONE action carrying run_id alone and travels in ONE dispatch; beside any other action, or with a key that widens it, it is refused before anything is sent; it creates no content, carries no body and names no workflow, so nothing is read back here — a success run is the executor's confirmation; a run that failed at the relay's fence is exit 5 after ONE dispatch, never re-sent": 6,
  "the hierarchy link at the seat: an epic's children pack as sub_issue_add actions carrying the parent and the child by number alone, beside other issue ops in ONE dispatch; a self-link, an id or a replace_parent is refused before anything is sent; neither row creates content, carries a body or names a workflow, so the stroke is paced at rule ①'s gap and nothing is read back here — a success run is the executor's confirmation; a run that failed at the relay's fence is exit 5 after ONE dispatch, never re-sent": 5,
  "the advisory rows at the seat: a report, a draft, an advisory's collaborators, its versions and its state each pack as ONE action in a stroke of its own and travel in ONE dispatch; beside another action, with a malformed id, package or versions entry, a state the relay names no move to or a key that carries content, refused before anything is sent and never echoing a value; the report and the draft create content but carry no body, so nothing is read back — by construction, said where the read-back is decided — and each one's id comes back as an advisory annotation the seat reads and hands on, as does a publish's; the id rows that never publish read nothing back; a run that failed is exit 5 after ONE dispatch, never re-sent": 17,
  "retired lane aliases at the seat's door: a domain:engine / services / cli / rest label on labels_add, issue_create or pr_create is written as domain:server and said on stderr, a dry run included; a live domain:* label, a non-lane label and labels_remove pass untouched; the rewrite never refuses": 13,
  "advisory_read at the seat: the key pair made in this process per read — its public half in the action, its private half a KeyObject never exported, written or printed, and a key from the file refused; no byte read-back, said where the read-back is decided; the run's notice parts read back exactly, reassembled 1..n once each and opened with that key byte for byte, end to end through the real executor; what does not open is UNVERIFIED (6) with nothing printed; the text reaches this process's stdout on --reveal alone, never stderr or --json": 17,
  "advisory_list at the seat: derived from the table into the sealed-read path, so its key pair is made here and a key from the file refused, with no byte read-back, said where the read-back is decided; the real executor's ten notice parts read back, reassembled and opened under the listing's own associated data — never a read's — byte for byte on the padded plaintext; what does not open is UNVERIFIED (6) with nothing printed; --reveal alone prints it, its pad trimmed for that op's display alone, never on stderr or --json": 9,
  "dependabot_list at the seat: derived from the table into the sealed-read path, so its key pair is made here and a key from the file refused, with no byte read-back, said where the read-back is decided; the real executor's ten notice parts read back, reassembled and opened under the listing's own associated data — never the advisory listing's — byte for byte on the padded plaintext; what does not open is UNVERIFIED (6) with nothing printed; --reveal alone prints it, its pad trimmed, never on stderr or --json": 8,
  "advisory_note at the seat: the note read from the file note_file names, composed under the seat's signature line and this door's own stamp, judged, then sealed HERE with a one-time digest key to the relay's committed half under the stroke's request id — the payload carrying the seal alone; a seal from the file, a file inside any git repository, and a missing, unreadable or unjudged one refused and a null committed half a prerequisite, all before anything is sent; the run's ONE notice confirmed against the byte count and keyed digest only this process holds, anything else UNVERIFIED, exit 6 — and no byte of the note on any line the seat prints": 23,
  "advisory_rewrite at the seat: the summary and/or description read from the files summary_file and description_file name, each placed outside every git repository by the note's own check, spelled as one JSON object with no signature or stamp and judged — an empty description refused — then sealed HERE through the note's path with a one-time digest key under the rewrite's own associated data, the payload carrying the seal alone; the real executor's ONE notice confirmed against that digest, a mismatch UNVERIFIED, exit 6 — and no byte of either text on any line the seat prints": 12,
  [VERSION_PR_RUNS_SEAT_BATTERY.name]: VERSION_PR_RUNS_SEAT_BATTERY.cases,
  [CI_HOLD_BATTERY]: 27,
  [DEAD_LETTER_SEAT_BATTERY.name]: DEAD_LETTER_SEAT_BATTERY.cases,
});
// Raised 21 → 22 with the run_rerun_failed seat battery, 22 → 23 with the signature battery, 23 → 24 with the
// hierarchy link seat battery, 24 → 25 with the pull request body battery, 25 → 26 with the advisory rows' seat
// battery, 26 → 27 with advisory_read's seat battery, 27 → 28 with the retired lane aliases battery, 29 → 30 with
// advisory_list's seat battery, 30 → 31 with advisory_note's seat battery, 32 → 33 with the record tier's seat
// battery: one battery, one row; 33 → 34 with advisory_rewrite's seat battery; 34 → 35 with dependabot_list's;
// 35 → 36 with version_pr_runs_approve's (`version-pr-runs.mjs`); 36 → 37 with the dead-letter's (`dead-letter.mjs`);
// 37 → 38 with the lost answer's.
const SELF_TEST_BATTERY_FLOOR = 38;
const UNATTRIBUTED_BATTERY = '(unattributed)';
const REWRITE_SEAT_BATTERY = "advisory_rewrite at the seat: the summary and/or description read from the files summary_file and description_file name, each placed outside every git repository by the note's own check, spelled as one JSON object with no signature or stamp and judged — an empty description refused — then sealed HERE through the note's path with a one-time digest key under the rewrite's own associated data, the payload carrying the seal alone; the real executor's ONE notice confirmed against that digest, a mismatch UNVERIFIED, exit 6 — and no byte of either text on any line the seat prints";

const batteryCases = new Map();
let openBattery = null;
const battery = (name) => {
  openBattery = name;
};
let selfTestReachedVerdict = false;

export async function selfTest() {
  const cases = [];
  const t = (name, actual, expected = true, detail) => {
    const bucket = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(bucket, (batteryCases.get(bucket) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `${detail ? `${detail} — ` : ''}got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };
  const { mkdtempSync, rmSync, existsSync, readFileSync: readReal, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const TOKEN = 'ghs_FixtureTokenNotRealAtAll0000000000000';
  const SESSION = 'session_01ABCDEFGHJKMNPQRSTVWXYZ';
  const ACTIONS = [{ op: 'comment', issue: 19701, body: 'Hello from the relay.' }];
  // The read-back's judge, loaded the way the live path loads it — so this self-test, run from this file's own entry,
  // is also the proof that the entry settles before the import back into it (the header's no-top-level-await note).
  const JUDGE = await loadReadBackJudge();
  const { PLATFORM_COMMENT_FOOTER, classifyReadBack: POST_STAMPED_CLASSIFIER } = await import('../post-stamped.mjs');

  // ── the selector ────────────────────────────────────────────────────────
  battery('the selector: OS_FLEET_TRANSPORT wins; auto is dispatch only under all three conditions and direct otherwise');
  {
    const LIVE = { live: true, reason: 'the relay workflow is on the board (fixture)' };
    t('no variables at all is auto → direct, naming the cloud condition', [selectTransport({}).requested, selectTransport({}).transport, selectTransport({}).failed], ['auto', 'direct', 'cloud']);
    t('the cloud discriminator alone is still direct — the session condition failed, and the line says how to opt in', [selectTransport({ [CLOUD_DISCRIMINATOR]: '1' }).transport, selectTransport({ [CLOUD_DISCRIMINATOR]: '1' }).failed, selectTransport({ [CLOUD_DISCRIMINATOR]: '1' }).reason.includes(SESSION_ENV)], ['direct', 'session', true]);
    t('all three conditions make auto → dispatch, and the reason names the variable and the proxy', [selectTransport({ [CLOUD_DISCRIMINATOR]: '1', [SESSION_ENV]: SESSION }, { relay: LIVE }).transport, selectTransport({ [CLOUD_DISCRIMINATOR]: '1', [SESSION_ENV]: SESSION }, { relay: LIVE }).reason.includes(CLOUD_DISCRIMINATOR) && selectTransport({ [CLOUD_DISCRIMINATOR]: '1', [SESSION_ENV]: SESSION }, { relay: LIVE }).reason.includes('Authorization')], ['dispatch', true]);
    t('the discriminator must be exactly 1 — an empty value is not a cloud container', selectTransport({ [CLOUD_DISCRIMINATOR]: '' }).transport, 'direct');
    t('an explicit direct wins over the discriminator', selectTransport({ [TRANSPORT_ENV]: 'direct', [CLOUD_DISCRIMINATOR]: '1' }).transport, 'direct');
    t('an explicit dispatch wins outside a cloud container', selectTransport({ [TRANSPORT_ENV]: 'dispatch' }).transport, 'dispatch');
    t('an unknown value is refused, never guessed', [selectTransport({ [TRANSPORT_ENV]: 'relay' }).transport, typeof selectTransport({ [TRANSPORT_ENV]: 'relay' }).error], [null, 'string']);
    t('⛔ the proxy port is not what the selector reads — its source names no proxy variable or port', /HTTPS_PROXY|https_proxy|34111|_PORT|proxy port/.test(selectTransport.toString()), false);
  }

  // ── the session ─────────────────────────────────────────────────────────
  battery('the session: OS_FLEET_SESSION first, else derived from the container (cse_<id> → session_<id>), the reason naming the source; refused in dispatch mode when absent, never invented');
  {
    const CONTAINER = 'cse_01ABCDEFGHJKMNPQRSTVWXYZ';
    const OTHER = 'session_01ZZZZZZZZZZZZZZZZZZZZZZZZ';
    t('a well-formed session id is read', sessionFrom({ [SESSION_ENV]: SESSION }), SESSION);
    t('a UUID is not a session id', sessionFrom({ [SESSION_ENV]: 'd589e4b7-cc75-54c6-a119-874fab8f21f8' }), null);
    const derived = sessionSource({ [CONTAINER_SESSION_ENV]: CONTAINER });
    t(`${SESSION_ENV} absent: the session is DERIVED from the container's ${CONTAINER_SESSION_ENV} — cse_<id> → session_<id>`, [derived.session, derived.source], [SESSION, CONTAINER_SESSION_ENV]);
    t('…and the reason names the source that was read', derived.reason.includes(CONTAINER_SESSION_ENV) && derived.reason.includes('derived'));
    const explicit = sessionSource({ [SESSION_ENV]: OTHER, [CONTAINER_SESSION_ENV]: CONTAINER });
    t('explicit wins: with both set, OS_FLEET_SESSION is the session and the reason says it overrides the container', [explicit.session, explicit.source, explicit.reason.includes('overrides')], [OTHER, SESSION_ENV, true]);
    const badExplicit = sessionSource({ [SESSION_ENV]: 'not-a-session', [CONTAINER_SESSION_ENV]: CONTAINER });
    t('⛔ an explicit value that is malformed is refused, NEVER replaced by the container\'s (validation unchanged)', [badExplicit.session, badExplicit.source, badExplicit.reason.includes('malformed')], [null, SESSION_ENV, true]);
    t('a malformed container value (a UUID, no cse_ prefix) derives nothing', sessionFrom({ [CONTAINER_SESSION_ENV]: 'd589e4b7-cc75-54c6-a119-874fab8f21f8' }), null);
    t('…nor does a tail shorter than six characters, nor a session_-spelled container value', [sessionFrom({ [CONTAINER_SESSION_ENV]: 'cse_abc' }), sessionFrom({ [CONTAINER_SESSION_ENV]: SESSION })], [null, null]);
    const none = sessionSource({});
    t('both absent: null, no source, and the reason names both variables', [none.session, none.source, none.reason.includes(SESSION_ENV) && none.reason.includes(CONTAINER_SESSION_ENV)], [null, null, true]);
    t('a blank OS_FLEET_SESSION counts as absent, so the container is read', sessionFrom({ [SESSION_ENV]: '  ', [CONTAINER_SESSION_ENV]: CONTAINER }), SESSION);
    const missing = await resolveRoute({ [TRANSPORT_ENV]: 'dispatch' });
    t('dispatch mode without a session is a refusal naming both variables and saying it will NOT fall back', [missing.transport, missing.error?.includes(SESSION_ENV) && missing.error?.includes(CONTAINER_SESSION_ENV), missing.error?.includes('Not falling back')], ['dispatch', true, true]);
    const derivedStrict = await resolveRoute({ [TRANSPORT_ENV]: 'dispatch', [CONTAINER_SESSION_ENV]: CONTAINER, [RELAY_LIVE_OVERRIDE_ENV]: '1' });
    t('dispatch mode with only the container variable carries the DERIVED session on the route, its source named', [derivedStrict.transport, derivedStrict.session, derivedStrict.sessionSource, derivedStrict.error], ['dispatch', SESSION, CONTAINER_SESSION_ENV, null]);
    const plain = await resolveRoute({});
    t('direct mode needs no session and carries no error', [plain.transport, plain.error, plain.session], ['direct', null, null]);
    t('⛔ no documented spelling prefixes a write with the variable: the usage text says never-as-a-prefix and names the container source', USAGE.includes('Never as a prefix') && USAGE.includes(CONTAINER_SESSION_ENV));
  }

  // ── the three conditions of auto ────────────────────────────────────────
  battery('the three conditions of auto: cloud, session and a live relay — each alone failing is direct with its line, all three is dispatch, explicit dispatch stays strict');
  {
    const CONTENTS = `GET /repos/${RELAY_REPO}/contents/${RELAY_WORKFLOW_PATH}`;
    const WORKFLOW = `GET /repos/${RELAY_REPO}/actions/workflows/${RELAY_WORKFLOW_FILE}`;
    /**
     * A fake board answering BOTH halves of condition ③: `contents` is the file
     * GET's status (or `{ throws }`), `workflow` the state GET's `{ status, json }`
     * (or `{ throws }`). A bare number is the file's status with an active workflow.
     */
    const ACTIVE = { status: 200, json: { id: 364389970, name: 'Fleet Write', state: 'active' } };
    const board = (spec, seen) => async (url, init) => {
      const u = new URL(url);
      const call = `${init?.method ?? 'GET'} ${u.pathname}`;
      seen.push({ call, ref: u.searchParams.get('ref'), auth: init?.headers?.authorization ?? '' });
      const s = typeof spec === 'number' ? { contents: spec } : spec;
      if (call === WORKFLOW) {
        const wf = s.workflow ?? ACTIVE;
        if (wf.throws) throw new Error(wf.throws);
        return { status: wf.status, headers: new Headers(), json: async () => wf.json ?? {} };
      }
      if (s.throws) throw new Error(s.throws);
      return { status: s.contents ?? 200, headers: new Headers(), json: async () => ({}) };
    };
    const route = async (env, spec = 200, throws = null) => {
      resetRelayLiveCache();
      const seen = [];
      const r = await resolveRoute(env, { fetch: board(throws ? { contents: spec, throws } : spec, seen), token: 'ghs_FixtureTokenNotRealAtAll0000000000000' });
      return { ...r, seen };
    };
    const CLOUD = { [CLOUD_DISCRIMINATOR]: '1' };
    const OPTED = { ...CLOUD, [SESSION_ENV]: SESSION };
    const noCloud = await route({ [SESSION_ENV]: SESSION });
    t('① missing (not a cloud container): direct, its line, and the relay is NOT read', [noCloud.transport, noCloud.failed, noCloud.seen.length], ['direct', 'cloud', 0]);
    const noSession = await route(CLOUD);
    t('② missing (no session from either source in a cloud container): direct, its line names both variables, and the relay is NOT read', [noSession.transport, noSession.failed, noSession.reason.includes(SESSION_ENV) && noSession.reason.includes(CONTAINER_SESSION_ENV), noSession.seen.length], ['direct', 'session', true, 0]);
    const dead = await route(OPTED, 404);
    t('③ failing (the relay workflow answers 404 on main): direct, its line names the workflow and the 404, ONE read, ⛔ no 90 s wait on this path', [dead.transport, dead.failed, dead.reason.includes(RELAY_WORKFLOW_PATH) && dead.reason.includes('404'), dead.seen.length], ['direct', 'relay', true, 1]);
    t('…the read is the contents endpoint on the board at ref=main, with the token', [dead.seen[0].call, dead.seen[0].ref, dead.seen[0].auth.startsWith('Bearer ')], [CONTENTS, 'main', true]);
    const live = await route(OPTED, 200);
    t('all three: dispatch, with the session on the route and the reason naming every condition', [live.transport, live.session, live.reason.includes(CLOUD_DISCRIMINATOR) && live.reason.includes(SESSION_ENV) && live.reason.includes('200')], ['dispatch', SESSION, true]);
    t('…after TWO reads — the file, then its Actions state — and the reason names the state', [live.seen.map((s) => s.call), live.reason.includes('active')], [[CONTENTS, WORKFLOW], true]);
    const derivedLive = await route({ ...CLOUD, [CONTAINER_SESSION_ENV]: 'cse_01ABCDEFGHJKMNPQRSTVWXYZ' }, 200);
    t('② from the CONTAINER alone (no OS_FLEET_SESSION): dispatch, the derived session on the route, the reason naming the container variable', [derivedLive.transport, derivedLive.session, derivedLive.sessionSource, derivedLive.reason.includes(CONTAINER_SESSION_ENV)], ['dispatch', SESSION, CONTAINER_SESSION_ENV, true]);
    const odd = await route(OPTED, 500);
    t('⛔ any other answer on the file (HTTP 500) is INDETERMINATE: a REFUSAL (exit-3 shaped, transport null), never direct, the error naming the status', [odd.transport, odd.failed, typeof odd.error, odd.error?.includes('HTTP 500') && odd.error?.includes('INDETERMINATE')], [null, 'relay', 'string', true]);
    const down = await route(OPTED, 200, 'ECONNRESET');
    t('no answer at all is INDETERMINATE too: a refusal naming no answer, never a throw, never direct', [down.transport, down.failed, down.error?.includes('no answer')], [null, 'relay', true]);
    // The cache: two routes in one process, one read of each half.
    resetRelayLiveCache();
    const seenOnce = [];
    const deps = { fetch: board(200, seenOnce), token: 'x' };
    const a = await resolveRoute(OPTED, deps);
    const b = await resolveRoute(OPTED, deps);
    t('condition ③ is read ONCE per process (both halves) and cached for the next route', [a.transport, b.transport, seenOnce.map((s) => s.call)], ['dispatch', 'dispatch', [CONTENTS, WORKFLOW]]);
    const strictNoSession = await route({ [TRANSPORT_ENV]: 'dispatch' }, 200);
    t('explicit dispatch without a session is exit-3 shaped (error), never direct, and the relay is not even read', [strictNoSession.transport, typeof strictNoSession.error, strictNoSession.seen.length], ['dispatch', 'string', 0]);
    const strictDead = await route({ [TRANSPORT_ENV]: 'dispatch', [SESSION_ENV]: SESSION }, 404);
    t('explicit dispatch with a dead relay is an error naming the relay and saying it will NOT fall back', [strictDead.transport, strictDead.error?.includes('NOT live') && strictDead.error?.includes('Not falling back')], ['dispatch', true]);
    const strictLive = await route({ [TRANSPORT_ENV]: 'dispatch', [SESSION_ENV]: SESSION }, 200);
    t('explicit dispatch with a session and a live relay is dispatch, outside any cloud container', [strictLive.transport, strictLive.error, strictLive.session], ['dispatch', null, SESSION]);
    const explicitDirect = await route({ ...OPTED, [TRANSPORT_ENV]: 'direct' }, 200);
    t('explicit direct never reads the relay', [explicitDirect.transport, explicitDirect.seen.length], ['direct', 0]);
    const overrideLive = await route({ ...OPTED, [RELAY_LIVE_OVERRIDE_ENV]: '1' }, 404);
    t(`${RELAY_LIVE_OVERRIDE_ENV}=1 (tests only) stands in for the read and is named in the reason`, [overrideLive.transport, overrideLive.seen.length, overrideLive.reason.includes(RELAY_LIVE_OVERRIDE_ENV)], ['dispatch', 0, true]);
    const overrideDead = await route({ ...OPTED, [RELAY_LIVE_OVERRIDE_ENV]: '0' }, 200);
    t(`…and ${RELAY_LIVE_OVERRIDE_ENV}=0 makes it direct without a read`, [overrideDead.transport, overrideDead.failed, overrideDead.seen.length], ['direct', 'relay', 0]);
    resetRelayLiveCache();

    // ── condition ③'s second half: the workflow's Actions state ─────────────
    battery("condition ③'s second half — the workflow's Actions state: active is live; disabled_manually is the one other DEFINITE signal (direct with the line); any other state, a missing state, another status or no answer is indeterminate and refuses; read once after the file, cached; explicit dispatch refuses");
    {
      const withState = (state) => ({ contents: 200, workflow: { status: 200, json: { id: 364389970, name: 'Fleet Write', state } } });
      const active = await route(OPTED, withState('active'));
      t('state active (the seat\'s own measured reading: 200, {"id":364389970,"state":"active"}): LIVE — dispatch', [active.transport, active.failed], ['dispatch', null]);
      t('…the state read is the Actions workflows endpoint keyed by the FILE NAME, with the token, and it is the SECOND read', [active.seen[1]?.call, active.seen[1]?.auth.startsWith('Bearer '), active.seen.length], [WORKFLOW, true, 2]);
      const killed = await route(OPTED, withState('disabled_manually'));
      t('⭐ state disabled_manually (the maintainer\'s kill switch): NOT live — direct, the line naming the state VERBATIM and the switch', [killed.transport, killed.failed, killed.reason.includes('disabled_manually'), killed.reason.includes('kill switch')], ['direct', 'relay', true, true]);
      t('…and it names the file as present: the file is on main, the workflow is what is off', killed.reason.includes('is on') && killed.reason.includes('NOT live'));
      const inactive = await route(OPTED, withState('disabled_inactivity'));
      t('⛔ any other state (disabled_inactivity) is INDETERMINATE — not the kill switch, not active: a refusal naming the state verbatim, never direct', [inactive.transport, inactive.failed, inactive.error?.includes('disabled_inactivity')], [null, 'relay', true]);
      const noState = await route(OPTED, { contents: 200, workflow: { status: 200, json: { id: 1 } } });
      t('a 200 that carries no state is NOT read as active nor as absent: a refusal saying the state is unknown', [noState.transport, noState.failed, noState.error?.includes('unknown')], [null, 'relay', true]);
      const gone = await route(OPTED, { contents: 200, workflow: { status: 404, json: { message: 'Not Found' } } });
      t('the state GET answering 404 (the file exists, so this 404 is not "no relay"): a refusal naming the endpoint and the 404', [gone.transport, gone.failed, gone.error?.includes('404') && gone.error?.includes('actions/workflows')], [null, 'relay', true]);
      const broken = await route(OPTED, { contents: 200, workflow: { status: 500, json: {} } });
      t('the state GET answering 500: a refusal saying HTTP 500', [broken.transport, broken.failed, broken.error?.includes('HTTP 500')], [null, 'relay', true]);
      const silent = await route(OPTED, { contents: 200, workflow: { throws: 'ECONNRESET' } });
      t('the state GET getting no answer: a refusal saying no answer, never a throw', [silent.transport, silent.failed, silent.error?.includes('no answer')], [null, 'relay', true]);
      // Cached once per process, whatever it answered — a disabled reading is not re-read on the next route either.
      resetRelayLiveCache();
      const seenKilled = [];
      const depsKilled = { fetch: board(withState('disabled_manually'), seenKilled), token: 'x' };
      const k1 = await resolveRoute(OPTED, depsKilled);
      const k2 = await resolveRoute(OPTED, depsKilled);
      t('the state reading is cached with the file reading: two routes, one read of each, both direct', [k1.transport, k2.transport, seenKilled.map((s) => s.call)], ['direct', 'direct', [CONTENTS, WORKFLOW]]);
      const strictKilled = await route({ [TRANSPORT_ENV]: 'dispatch', [SESSION_ENV]: SESSION }, withState('disabled_manually'));
      t('⛔ explicit dispatch with a disabled workflow is a PREREQUISITE refusal (exit-3 shaped) naming the state, never a silent fall-back', [strictKilled.transport, typeof strictKilled.error, strictKilled.error?.includes('disabled_manually') && strictKilled.error?.includes('Not falling back')], ['dispatch', 'string', true]);
      resetRelayLiveCache();

      // ── fail closed ─────────────────────────────────────────────────────────
      battery('fail closed: an indeterminate liveness read — 401, 403, 5xx, a malformed answer, no answer, or a read this process must not make — refuses naming the status, under auto and explicit dispatch alike; only 404 and disabled_manually turn a seat direct');
      {
        const unauth = await route(OPTED, 401);
        t("⭐ the file GET answering 401 (an unproxied read's signature) under auto is a REFUSAL naming HTTP 401 — never direct, never silent", [unauth.transport, unauth.failed, unauth.error?.includes('HTTP 401'), unauth.reason.includes('REFUSED')], [null, 'relay', true, true]);
        const forbidden = await route(OPTED, 403);
        t('403 likewise, and the error says why no fall-back: an indeterminate reading is not evidence the relay is gone', [forbidden.transport, forbidden.error?.includes('HTTP 403') && forbidden.error?.includes('not evidence')], [null, true]);
        const strict401 = await route({ [TRANSPORT_ENV]: 'dispatch', [SESSION_ENV]: SESSION }, 401);
        t('explicit dispatch on a 401: a refusal naming the status, saying the reading is indeterminate, transport kept at dispatch', [strict401.transport, strict401.error?.includes('HTTP 401') && strict401.error?.includes('not evidence')], ['dispatch', true]);
        const strict500 = await route({ [TRANSPORT_ENV]: 'dispatch', [SESSION_ENV]: SESSION }, { contents: 200, workflow: { status: 500, json: {} } });
        t('explicit dispatch on a 500 from the state read: a refusal naming HTTP 500', strict500.error?.includes('HTTP 500'));
        t('the two DEFINITE signals still turn auto direct — the file 404 and disabled_manually — and nothing else does', [(await route(OPTED, 404)).transport, (await route(OPTED, withState('disabled_manually'))).transport], ['direct', 'direct']);
        t('…while 200 + active is dispatch', (await route(OPTED, withState('active'))).transport, 'dispatch');
        t('a refusal under auto still carries the session it would have put on the envelope, so a tool can say who was refused', unauth.session, SESSION);
        // The read never leaves an unrouted process — and a reading it did not take is not cached.
        resetRelayLiveCache();
        let fetched = 0;
        const PROXIED = { ...OPTED, HTTPS_PROXY: 'http://127.0.0.1:9' };
        const unrouted = await relayLive({
          env: PROXIED,
          execArgv: [],
          token: 'x',
          fetch: async () => {
            fetched += 1;
            throw new Error('the read left an unrouted process');
          },
        });
        t(`⛔ with HTTPS_PROXY set and no ${PROXY_FLAG} on this process, relayLive makes NO request: indeterminate, source unrouted, the reason naming the flag`, [fetched, unrouted.live, unrouted.definite, unrouted.source, unrouted.reason.includes(PROXY_FLAG)], [0, false, false, 'unrouted', true]);
        t('…and the selector turns that reading into a refusal, not direct', [selectTransport(OPTED, { relay: unrouted }).transport, typeof selectTransport(OPTED, { relay: unrouted }).error], [null, 'string']);
        const routedSeen = [];
        const routed = await relayLive({ env: PROXIED, execArgv: [PROXY_FLAG], fetch: board(200, routedSeen), token: 'x' });
        t(`the same process carrying ${PROXY_FLAG} reads normally — two GETs, live — which also proves the unrouted reading was NOT cached`, [routed.live, routed.source, routedSeen.map((s) => s.call)], [true, 'read', [CONTENTS, WORKFLOW]]);
        resetRelayLiveCache();
      }
    }
  }

  // ── the packer ──────────────────────────────────────────────────────────
  battery('the packer: one payload per stroke, a fresh request id under the cap, judged by the shared validator');
  {
    const NOW = Date.UTC(2026, 8, 22, 9, 4, 0);
    const id = newRequestId(NOW, () => 'abc123');
    t('the request id carries the UTC instant and a random tail', id, 'fw-20260922T090400Z-abc123');
    t('…and is under the cap', id.length <= MAX_REQUEST_ID_CHARS);
    const packed = packRequest({ repo: 'objectstack-ai/objectstack', session: SESSION, actions: ACTIONS, now: () => NOW });
    t('a stroke packs to a valid payload with the six keys — the declared limit last', [packed.ok, Object.keys(packed.payload)], [true, ['request_id', 'repo', 'session', 'actions', 'dispatched_at', 'dead_letter_ms']]);
    t('a given request id is kept', packRequest({ repo: 'objectstack-ai/objectstack', session: SESSION, actions: ACTIONS, requestId: 'given-1' }).payload.request_id, 'given-1');
    const bad = packRequest({ repo: 'someone/else', session: SESSION, actions: [{ op: 'merge' }] });
    t('a bad stroke is refused by the SHARED validator with every reason', [bad.ok, bad.errors.length >= 2], [false, true]);
    t('…and nothing here restates a rule: the refusal comes from validate.mjs', bad.errors.some((e) => e.includes('objectstack-ai/<name>')));
  }

  const dir = mkdtempSync(join(tmpdir(), 'fleet-write-dispatch-'));
  try {
    let paceCase = 0;
    const paceFor = (file) => ({
      file,
      env: { OS_PM_WRITE_MIN_GAP_MS: '0' },
      log: () => {},
      exit: (code) => {
        throw Object.assign(new Error(`throttle refused with exit ${code}`), { throttleExit: code });
      },
    });
    const paceFile = join(dir, 'pace-shared.jsonl');
    const payload = packRequest({ repo: 'objectstack-ai/objectstack', session: SESSION, actions: ACTIONS, requestId: 'fw-test-1' }).payload;
    const DISPATCH = `POST /repos/${RELAY_REPO}/dispatches`;
    const RUNS = `GET /repos/${RELAY_REPO}/actions/runs`;
    /**
     * A fake platform whose run list is a SCRIPT over the clock: `runs` is a
     * function of the elapsed ms since the dispatch, so appearance latency and
     * completion are modelled as time, not as call counts.
     */
    /**
     * The BOARD the read-back reads: `store` maps a read call (`GET <path>`) to
     * `{ status, json }`, or to a function of the parsed query and the elapsed
     * ms since the dispatch — so a list that lags a create is time too. The default
     * holds the one comment the default stroke writes, created just after the
     * dispatch and stored as sent — so a stroke that succeeds reads back clean.
     */
    const T0 = Date.UTC(2026, 8, 22, 9, 4, 0);
    const at = (ms) => new Date(T0 + ms).toISOString();
    const DEFAULT_STORE = { [`GET /repos/objectstack-ai/objectstack/issues/19701/comments`]: { status: 200, json: [{ id: 501, created_at: at(8_000), body: ACTIONS[0].body }] } };
    /**
     * The run's one job and its check run's annotations: by default the job answers and its check run carries only the
     * runner's own notice (measured on a live relay run) — no relay annotation, so every stroke below that does not
     * script `notes` takes the fallback, as a run of a relay older than the emission does.
     */
    const JOB = { id: 4200, name: 'Fleet write relay', check_run_url: `https://api.github.test/repos/${RELAY_REPO}/check-runs/4200` };
    const RUNNER_NOTICE = { path: '.github', annotation_level: 'notice', title: '', message: '"The ubuntu-latest label will migrate to Ubuntu 26 beginning October 19, 2026."' };
    const platform = ({ dispatch = { status: 204 }, runs = () => [], one = () => null, store = DEFAULT_STORE, jobs = () => ({ status: 200, json: { total_count: 1, jobs: [JOB] } }), notes = () => ({ status: 200, json: [RUNNER_NOTICE] }) }, seen, clock) => async (url, init) => {
      const u = new URL(url);
      const call = `${init?.method ?? 'GET'} ${u.pathname}`;
      seen.push({ call, query: u.search, body: init?.body ? JSON.parse(init.body) : null, auth: init?.headers?.authorization ?? '' });
      const headers = new Headers({ 'x-ratelimit-remaining': '4999' });
      if (call === DISPATCH) {
        if (dispatch.throws) throw new Error(dispatch.throws);
        return { status: dispatch.status, headers: new Headers({ 'x-ratelimit-remaining': dispatch.rateRemaining ?? '4999' }), json: async () => dispatch.json ?? null };
      }
      if (call === RUNS) {
        const r = runs(clock.elapsed());
        if (r === 'down') return { status: 503, headers, json: async () => ({ message: 'down' }) };
        return { status: 200, headers, json: async () => ({ total_count: r.length, workflow_runs: r }) };
      }
      const jm = /\/actions\/runs\/(\d+)\/jobs$/.exec(u.pathname);
      if (jm) {
        const a = jobs(Number(jm[1]));
        return { status: a.status, headers, json: async () => a.json };
      }
      const am = /\/check-runs\/(\d+)\/annotations$/.exec(u.pathname);
      if (am) {
        const a = notes(Number(am[1]));
        return { status: a.status, headers, json: async () => a.json };
      }
      const m = /\/actions\/runs\/(\d+)$/.exec(u.pathname);
      if (m) {
        const r = one(Number(m[1]), clock.elapsed());
        return r ? { status: 200, headers, json: async () => r } : { status: 404, headers, json: async () => ({ message: 'Not Found' }) };
      }
      if (call in store) {
        const s = typeof store[call] === 'function' ? store[call](u.searchParams, clock.elapsed()) : store[call];
        // A list answers its rows on page 1 and nothing after, as the platform's pagination does.
        const page = Number(u.searchParams.get('page') ?? '1');
        const json = Array.isArray(s.json) && page > 1 ? [] : s.json;
        return { status: s.status, headers, json: async () => json };
      }
      return { status: 404, headers, json: async () => ({ message: 'Not Found' }) };
    };
    const drive = async (script, { file, ceilings, stroke = payload, keys, noted, paceWith, env = { [ROUTE_ENV]: 'relay' } } = {}) => {
      const seen = [];
      const logs = [];
      let nowMs = T0;
      const t0 = nowMs;
      const clock = { now: () => nowMs, elapsed: () => nowMs - t0, advance: (ms) => { nowMs += ms; } };
      const pace = paceWith ? paceWith(clock) : paceFor(file ?? join(dir, `pace-${paceCase++}.jsonl`));
      try {
        const r = await sendFleetWrite(stroke, {
          fetch: platform(script, seen, clock),
          token: TOKEN,
          pace,
          now: clock.now,
          sleep: async (ms) => {
            nowMs += ms;
          },
          log: (l) => logs.push(l),
          // The relay's route unless a case says otherwise: the service's is driven end to end in `fleet-write-service/self-test.mjs`.
          env,
          ceilings: ceilings ?? { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] },
          ...(keys ? { advisoryReadKeys: keys } : {}),
          ...(noted ? { advisoryNotes: noted } : {}),
        });
        return { ...r, seen, logs, pace };
      } catch (e) {
        if (e?.throttleExit === undefined) throw e;
        return { state: 'throttled', ok: false, exitCode: e.throttleExit, seen, logs, pace, throttled: true };
      }
    };
    const RUN = (status, conclusion = null) => ({ id: 42, display_title: 'fleet-write fw-test-1', name: 'Fleet Write', html_url: 'https://github.test/run/42', status, conclusion });

    // ── the dispatch ────────────────────────────────────────────────────────
    battery('the dispatch: one paced POST to the board repo with event_type and client_payload; 204 is acceptance, a 4xx a refusal');
    {
      const ok = await drive({ runs: (ms) => (ms >= 10_000 ? [RUN('completed', 'success')] : []) }, { file: paceFile });
      t('the POST goes to the BOARD repo, whatever the target', ok.seen[0].call, DISPATCH);
      t('…with event_type fleet-write and the payload as client_payload — re-stamped with the dispatch instant — under the session token', [ok.seen[0].body, ok.seen[0].auth], [{ event_type: RELAY_EVENT_TYPE, client_payload: { ...payload, [DISPATCHED_AT_KEY]: at(0) } }, `Bearer ${TOKEN}`]);
      t('…exactly ONE dispatch per stroke, however long the wait', ok.seen.filter((s) => s.call === DISPATCH).length, 1);
      const refused = await drive({ dispatch: { status: 404, json: { message: 'Not Found' } } });
      t('a 404 on the dispatch is refused — nothing ran, no run list read, exit 5', [refused.state, refused.seen.length, exitForResult(refused)], ['refused', 1, EXIT_PLATFORM_REFUSAL]);
      const dead = await drive({ dispatch: { status: 401, json: { message: 'Bad credentials' } } });
      t('a 401 is a prerequisite failure (exit 3)', [dead.state, exitForResult(dead)], ['refused', EXIT_PREREQUISITE]);
      const down = await drive({ dispatch: { throws: 'ECONNRESET' } });
      t('an unreachable platform is status 0, and the lease was released', [down.status, existsSync(`${down.pace.file}.lease`)], [0, false]);
      const exhausted = await drive({ dispatch: { status: 403, rateRemaining: '0', json: { message: 'API rate limit exceeded' } } });
      const after = await drive({ runs: () => [RUN('completed', 'success')] }, { file: exhausted.pace.file });
      t('a rate-limit refusal writes the stop marker and the NEXT dispatch on that log is refused before it leaves', [exitForResult(exhausted), after.throttled, after.seen.length], [EXIT_PREREQUISITE, true, 0]);
    }

    // ── the lost answer ─────────────────────────────────────────────────────
    battery(LOST_ANSWER_BATTERY);
    {
      const wide = { startMs: DEFAULT_START_MS, ceilingMs: DEFAULT_CEILING_MS, pollMs: 5_000, notes: [] };
      const ANSWERS = `GET ${checkRunsPath('x').split('?')[0]}`;
      const checkRun = (name, status, conclusion, more = {}) => ({ id: 43, name, app: { slug: ANSWER_APP }, html_url: 'https://github.test/run/43', status, conclusion, ...more });
      // One script on both routes: `runs(ms)` is `[status, conclusion]` of the request's run, or null while there is none.
      const ROUTES = {
        relay: (dispatch, runs) => drive({ dispatch, runs: (ms) => (runs(ms) ? [RUN(...runs(ms))] : []), one: (id, ms) => RUN(...runs(ms)) }, { ceilings: wide }),
        service: (dispatch, runs) =>
          drive(
            {
              dispatch,
              store: {
                ...DEFAULT_STORE,
                [`GET /repos/${RELAY_REPO}`]: { status: 200, json: { private: false } },
                [ANSWERS]: (query, ms) => {
                  const name = query.get('check_name');
                  const rows = name === STATUS_NAME ? [checkRun(name, 'completed', 'neutral', { external_id: statusId(SAYS.writing, T0 + ms) })] : runs(ms) ? [checkRun(name, ...runs(ms))] : [];
                  return { status: 200, json: { check_runs: rows } };
                },
              },
            },
            { ceilings: wide, env: {} },
          ),
      };
      const LOST = { 'no HTTP answer': [{ throws: 'ECONNRESET' }, 0, 'got no HTTP answer (ECONNRESET)'], 'a 502': [{ status: 502, json: { message: 'Bad Gateway' } }, 502, 'was answered HTTP 502 (Bad Gateway)'] };
      const later = (ms) => (ms < 20_000 ? null : ms < 60_000 ? ['in_progress', null] : ['completed', 'success']);
      for (const [route, send] of Object.entries(ROUTES)) {
        const event = route === 'service' ? SERVICE_EVENT_TYPE : RELAY_EVENT_TYPE;
        const sentTo = (r) => r.seen.filter((x) => x.call === DISPATCH).map((x) => x.body.event_type);
        for (const [what, [dispatch, status, words]] of Object.entries(LOST)) {
          const found = await send(dispatch, later);
          t(`⭐ ${route}: ${what} and a run that appears 20 s later is that run's answer — success, exit 0, after ONE dispatch`, [found.state, found.ok, exitForResult(found), sentTo(found)], ['success', true, EXIT_OK, [event]], found.logs.join(' | '));
          const none = await send(dispatch, () => null);
          const text = unconfirmedText(none);
          t(`⭐ ${route}: ${what} and no run in the whole start window is UNCONFIRMED — exit 6 after ONE dispatch, saying what came back and to read the target before any resend`, [none.state, exitForResult(none), none.status, sentTo(none), text.includes(words), text.includes('read the target before any resend')], ['no-run', EXIT_UNCONFIRMED, status, [event], true, true], text);
          t(`⛔ …and never NEVER STARTED: not in the result, not in the sentence, not in a line printed while it waited`, [none.neverStarted, [text, ...none.logs].some((l) => /NEVER|resend is safe|ACCEPTED/u.test(l)), none.logs.some((l) => l.includes('the search for a run ends at'))], [false, false, true], none.logs.join(' | '));
        }
        const accepted = await send({ status: 204 }, () => null);
        t(`…the control, ${route}: the same silence after a 204 IS never started — what differs is that GitHub is known to hold the dispatch`, [accepted.state, accepted.neverStarted, unconfirmedText(accepted).includes('A resend is safe')], ['no-run', true, true]);
        const refusals = [];
        for (const code of [401, 403, 404, 422, 429]) {
          const no = await send({ status: code, json: { message: 'no' } }, later);
          refusals.push([code, no.state, exitForResult(no), no.seen.length, no.logs.some((l) => l.includes('NOT accepted') && l.includes('nothing ran'))]);
        }
        const reads = route === 'service' ? 3 : 1; // the service's status and the target's visibility are read before the dispatch, on either outcome
        t(`⛔ ${route}: a real refusal is unchanged — refused, its own exit, "nothing ran", and no run looked for`, refusals, [[401, EXIT_PREREQUISITE], [403, EXIT_PLATFORM_REFUSAL], [404, EXIT_PLATFORM_REFUSAL], [422, EXIT_PLATFORM_REFUSAL], [429, EXIT_PREREQUISITE]].map(([code, exit]) => [code, 'refused', exit, reads, true]));
      }
      const stuck = await ROUTES.relay(LOST['a 502'][0], () => ['in_progress', null]);
      t('a run found after a 502 that never completes is the ordinary timeout, and its sentence says the run is there — no HTTP status it never got', [stuck.state, exitForResult(stuck), unconfirmedText(stuck).includes('ACCEPTED (its run is there)')], ['timeout', EXIT_UNCONFIRMED, true]);
      // A paged read is several dispatches: page 1's lost answer is a word about page 1's dispatch alone.
      const pageOne = { state: 'success', ok: true, status: 0, verdict: 'prerequisite', unacknowledged: 'got no HTTP answer (ECONNRESET)', run: { id: 41 }, reads: [{ action: 1, op: 'advisory_read', state: 'opened', plaintext: null, parts: 1, page: { page: 1, pages: 2 } }] };
      const pageTwo = (over) => pageAdvisoryRead(pageOne, { payload: { repo: 'objectstack-ai/objectstack', request_id: 'fw-test-1', actions: [{ op: 'advisory_read', ghsa_id: 'GHSA-abcd-2345-wxyz' }] }, session: SESSION, requestIdOf: () => 'fw-test-2', send: async (sent) => ({ state: 'no-run', ok: false, status: 204, verdict: 'ok', run: null, requestId: sent.request_id, startMs: 390_000, detail: 'no run appeared', neverStarted: true, ...over }) });
      const taken = await pageTwo({});
      t("⭐ a paged read whose page 1 lost its answer and whose page 2 GitHub took, with no run: page 2's own outcome — NEVER STARTED, exit 6 — and never page 1's lost answer", [taken.state, exitForResult(taken), unconfirmedText(taken).includes('NEVER STARTED'), unconfirmedText(taken).includes('ECONNRESET')], ['no-run', EXIT_UNCONFIRMED, true, false], unconfirmedText(taken));
      const lostToo = await pageTwo({ status: 502, verdict: 'error', unacknowledged: 'was answered HTTP 502 (Bad Gateway)', neverStarted: false });
      t("…the control: page 2's own lost answer is the one its sentence names", [unconfirmedText(lostToo).includes('was answered HTTP 502 (Bad Gateway)'), unconfirmedText(lostToo).includes('ECONNRESET')], [true, false], unconfirmedText(lostToo));
    }

    // ── the run-poller ──────────────────────────────────────────────────────
    battery('the run-poller: the run named after the request id, its completion, its conclusion');
    {
      t('a run is matched by its display_title carrying the request id', runMatches({ display_title: 'fleet-write fw-test-1' }, 'fw-test-1'));
      t('…or by its name, and never by a different id', [runMatches({ name: 'fleet-write fw-test-1' }, 'fw-test-1'), runMatches({ display_title: 'fleet-write fw-test-2' }, 'fw-test-1')], [true, false]);
      const slow = await drive({
        runs: (ms) => (ms >= 20_000 ? [{ ...RUN('queued'), id: 42 }] : []),
        one: (id, ms) => (id === 42 ? RUN(ms >= 60_000 ? 'completed' : 'in_progress', ms >= 60_000 ? 'success' : null) : null),
      }, { file: paceFile });
      t('a run that appears after 20 s and completes after 60 s is success, with its url', [slow.state, slow.ok, slow.run?.url], ['success', true, 'https://github.test/run/42']);
      t('…the list was polled until the run appeared, then the run itself until it completed', [slow.seen.filter((s) => s.call === RUNS).length >= 4, slow.seen.some((s) => s.call.endsWith('/actions/runs/42'))], [true, true]);
      t('…and the list is filtered to repository_dispatch runs created around the dispatch', slow.seen.find((s) => s.call === RUNS).query.includes('event=repository_dispatch') && slow.seen.find((s) => s.call === RUNS).query.includes('created='));
      const failed = await drive({ runs: () => [RUN('completed', 'failure')] });
      t('a run that completed with failure is `failure`, exit 5 — ⛔ never a fall-back candidate', [failed.state, failed.ok, exitForResult(failed)], ['failure', false, EXIT_PLATFORM_REFUSAL]);
    }

    // ── the ceilings ────────────────────────────────────────────────────────
    battery('the ceilings: no run in the start window, no completion in the ceiling — UNCONFIRMED, never retried');
    {
      const none = await drive({ runs: () => [] });
      t('no run within the start window is `no-run`, exit 6', [none.state, exitForResult(none)], ['no-run', EXIT_UNCONFIRMED]);
      t('…after ONE dispatch, and it says how long it waited', [none.seen.filter((s) => s.call === DISPATCH).length, unconfirmedText(none).includes('90000 ms')], [1, true]);
      t('…the dispatch WAS accepted (HTTP 204) and no run is known — the state every sender answers UNCONFIRMED and none falls back from (the no-run conformance)', [none.status, none.ok, none.run], [204, false, null]);
      const stuck = await drive({ runs: () => [RUN('in_progress')], one: () => RUN('in_progress') });
      t('a run that never completes within the ceiling is `timeout`, exit 6, with the run url', [stuck.state, exitForResult(stuck), unconfirmedText(stuck).includes('https://github.test/run/42')], ['timeout', EXIT_UNCONFIRMED, true]);
      t('…and the sentence says not to retry blind', unconfirmedText(stuck).includes('do not re-run'));
      const listDown = await drive({ runs: () => 'down' });
      t('a run list that cannot be read is `no-run` flagged unreadable, never a silent no', [listDown.state, listDown.listUnreadable, listDown.logs.some((l) => l.includes('could not be read'))], ['no-run', true, true]);
      t('the ceilings read the environment with malformed overrides ignored and said', [ceilingsFrom({ OS_FLEET_DISPATCH_START_MS: '10', OS_FLEET_DISPATCH_TIMEOUT_MS: 'soon' }).startMs, ceilingsFrom({ OS_FLEET_DISPATCH_TIMEOUT_MS: 'soon' }).ceilingMs, ceilingsFrom({ OS_FLEET_DISPATCH_TIMEOUT_MS: 'soon' }).notes.length], [10, DEFAULT_CEILING_MS, 1]);
    }

    // ── the batch gap at the seat ───────────────────────────────────────────
    battery("the batch gap at the seat: content creation read off the op table; a stroke at or above write-pace's threshold is batched through its last content-creating write and waited for exactly that much longer; a stroke whose pacing the relay job cannot hold is refused before anything is sent, naming the per-op doors; the job's timeout mirrors the workflow's");
    {
      const T = DEFAULT_BATCH_THRESHOLD;
      const GAP = DEFAULT_BATCH_GAP_MS;
      const stroke = (actions) => ({ request_id: 'fw-test-1', repo: 'objectstack-ai/objectstack', session: SESSION, actions });
      const comments = (n) => Array.from({ length: n }, (_, i) => ({ ...ACTIONS[0], body: `${ACTIONS[0].body} ${i + 1}` }));
      // The board after a batched stroke of comments: each one stored as sent, the batch gap apart — so it reads back clean.
      const board = (n) => ({ [`GET /repos/objectstack-ai/objectstack/issues/${ACTIONS[0].issue}/comments`]: { status: 200, json: comments(n).map((c, i) => ({ id: 501 + i, created_at: at(8_000 + i * GAP), body: c.body })) } });
      t(
        'the content-creating ops, derived from the table: the creates of a comment, an issue, a pull, a private advisory report and a draft advisory, and the transfer that creates the card on its target — no edit, label, assignee, reviewer, flag, base sync, workflow dispatch, collaborator or state change',
        [[...CONTENT_CREATING_OPS].sort(), OP_NAMES.filter((op) => !CONTENT_CREATING_OPS.includes(op)).sort()],
        [['advisory_create', 'advisory_report', 'comment', 'issue_create', 'pr_create', 'transfer'], OP_NAMES.filter((op) => !['advisory_create', 'advisory_report', 'comment', 'issue_create', 'pr_create', 'transfer'].includes(op)).sort()],
      );
      t('…every op that creates or moves a card (ANNOTATED_OPS) is among them', Object.keys(ANNOTATED_OPS).every((op) => CONTENT_CREATING_OPS.includes(op)));
      const row = (first) => ({ required: ['title'], optional: [], requests: () => [first] });
      t(
        "…by the predicate, on rows of this test's own: a REST POST carrying prose creates; a PATCH carrying prose, a POST carrying a list and a GraphQL POST do not",
        [
          createsContent('x_new', row({ verb: 'POST', path: '/repos/o/r/things', body: { title: 't' } })),
          createsContent('x_edit', row({ verb: 'PATCH', path: '/repos/o/r/things/1', body: { body: 'b' } })),
          createsContent('x_list', row({ verb: 'POST', path: '/repos/o/r/things/1/labels', body: { labels: ['a'] } })),
          createsContent('x_flip', row({ verb: 'POST', path: '/graphql', graphql: { mutation: 'm' } })),
        ],
        [true, false, false, false],
      );
      const atT = strokePacing(stroke(comments(T)));
      t(`${T} content-creating actions — write-pace's own threshold — are batched: all ${T} writes, (${T} − 1) × the batch gap of pacing, inside the budget`, [atT.creating, atT.batched, atT.batchWrites, atT.pacingMs, atT.fits], [T, true, T, (T - 1) * GAP, true]);
      const below = strokePacing(stroke(comments(T - 1)));
      t('one fewer is not batched: no batch writes, no pacing', [below.batched, below.batchWrites, below.pacingMs], [false, 0, 0]);
      const landing = strokePacing(stroke([{ op: 'pr_ready', pull: 12 }, { op: 'automerge_enable', pull: 12 }]));
      t('a landing stroke (pr_ready + automerge_enable) carries no content-creating action and is unchanged', [landing.creating, landing.writes, landing.batched, landing.pacingMs], [0, 2, false, 0]);
      const pulls = Array.from({ length: T }, (_, i) => ({ op: 'pr_create', title: `P${i}`, head: `h${i}`, base: 'main', labels: ['skip-changeset'] }));
      const mixed = strokePacing(stroke([...pulls, { op: 'labels_add', issue: 1, labels: ['x'] }, { op: 'labels_add', issue: 2, labels: ['x'] }]));
      t("every write request counts — a pull's label leg included — and the batch runs THROUGH the last content-creating write, not past it", [mixed.creating, mixed.writes, mixed.batchWrites, mixed.pacingMs], [T, 2 * T + 2, 2 * T - 1, (2 * T - 2) * GAP]);
      t(
        "the budget is the job's timeout less an ordinary stroke's AFTER-START allowance — its own number, never the completion ceiling, which carries the runner wait (raised past 5 minutes, the budget stays 5) — and it holds at least a threshold-sized batch, so rule ⑤ on the runner is reachable at all",
        [atT.budgetMs, RELAY_JOB_TIMEOUT_MS - ORDINARY_STROKE_RUN_MS, DEFAULT_CEILING_MS > ORDINARY_STROKE_RUN_MS, atT.maxBatchWrites >= T, strokePacing(stroke(comments(atT.maxBatchWrites))).fits, strokePacing(stroke(comments(atT.maxBatchWrites + 1))).fits],
        [5 * 60_000, 5 * 60_000, true, true, true, false],
      );
      const over = packRequest({ repo: 'objectstack-ai/objectstack', session: SESSION, actions: comments(atT.maxBatchWrites + 1), requestId: 'fw-test-1' });
      t(
        'the packer REFUSES a stroke the job cannot hold — nothing packed, ONE reason naming every per-op door, the announcement, the most one stroke holds, and never a shorter gap',
        [over.ok, over.payload, over.errors.length, BATCH_DOORS.every((d) => over.errors[0]?.includes(`scripts/pm/${d}`)), over.errors[0]?.includes('--announce-batch N'), over.errors[0]?.includes(`at most ${atT.maxBatchWrites} batched write(s)`), over.errors[0]?.includes('Never a shorter gap')],
        [false, null, 1, true, true, true, true],
      );
      const fits = packRequest({ repo: 'objectstack-ai/objectstack', session: SESSION, actions: comments(atT.maxBatchWrites), requestId: 'fw-test-1' });
      t('…and packs the largest stroke it can hold, its pacing riding along', [fits.ok, fits.pacing?.batched, fits.pacing?.pacingMs], [true, true, (atT.maxBatchWrites - 1) * GAP]);
      const { dirname: dirOf, resolve: resolvePath } = await import('node:path');
      const workflow = readReal(resolvePath(dirOf(SELF_PATH), '../../..', RELAY_WORKFLOW_PATH), 'utf8');
      const minutes = [...workflow.matchAll(/^\s*timeout-minutes:\s*(\d+)\s*$/gm)].map((m) => Number(m[1]));
      t(`RELAY_JOB_TIMEOUT_MS mirrors the relay job's timeout-minutes in ${RELAY_WORKFLOW_PATH} — the workflow's one`, [minutes.length, minutes[0] * 60_000], [1, RELAY_JOB_TIMEOUT_MS]);
      // The wait: a run that completes after the ordinary ceiling but before the ceiling plus the stroke's pacing.
      const late = 300_000 + atT.pacingMs / 2;
      const script = { runs: (ms) => (ms >= 10_000 ? [RUN(ms >= late ? 'completed' : 'in_progress', ms >= late ? 'success' : null)] : []), one: (id, ms) => RUN(ms >= late ? 'completed' : 'in_progress', ms >= late ? 'success' : null) };
      const batchedRun = await drive({ ...script, store: board(T) }, { stroke: stroke(comments(T)) });
      const plainRun = await drive(script, { stroke: stroke(comments(T - 1)) });
      t(
        "a batched stroke is WAITED for: its run, done after the ordinary ceiling but inside the ceiling plus its pacing, is success — the ceiling grew by exactly the pacing, and one line says why; the same run for an unbatched stroke is the ordinary timeout",
        [batchedRun.state, batchedRun.ceilingMs, batchedRun.logs.filter((l) => l === `fleet-write: ${batchedStrokeText(atT, 300_000 + atT.pacingMs)}`).length, plainRun.state, plainRun.ceilingMs, plainRun.logs.some((l) => l.includes('content-creating'))],
        ['success', 300_000 + atT.pacingMs, 1, 'timeout', 300_000, false],
        batchedRun.logs.join(' | '),
      );
      writeFileSync(join(dir, 'over.json'), JSON.stringify(comments(atT.maxBatchWrites + 1)), 'utf8');
      const cli = spawnSync(process.execPath, [SELF_PATH, '--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'over.json'), '--session', SESSION, '--dry-run'], {
        encoding: 'utf8',
        env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', OS_PM_WRITE_PACE_FILE: join(dir, 'over-pace.jsonl') },
      });
      t('through the CLI: the over-budget actions file is usage (2), REFUSED on stderr, no payload printed', [cli.status, cli.stderr.includes('REFUSED') && cli.stderr.includes('content-creating'), cli.stdout.includes('"event_type"')], [EXIT_USAGE, true, false], cli.stderr.slice(-300));
    }

    // ── the read-back: which actions are read, and where ─────────────────────
    battery('the read-back targets: every op the table lets carry a body — derived, each with a locator — and no other op is read back');
    {
      t('BODY_OPS is derived from the op table: exactly the five ops that can carry a body', [...BODY_OPS].sort(), ['comment', 'comment_edit', 'issue_create', 'issue_patch', 'pr_create']);
      t('⛔ READ_BACK_LOCATORS names exactly BODY_OPS — a body op without a locator reds here the day it lands in ops.mjs', Object.keys(READ_BACK_LOCATORS).sort(), [...BODY_OPS].sort());
      t('an addressed object and one found by a key are MEASURED; a new comment only its content can find', Object.fromEntries(Object.entries(READ_BACK_LOCATORS).map(([op, l]) => [op, l.found])), { issue_patch: 'address', comment_edit: 'address', issue_create: 'key', pr_create: 'key', comment: 'content' });
      const mixed = { repo: 'objectstack-ai/objectstack', actions: [{ op: 'labels_add', issue: 1, labels: ['a'] }, { op: 'issue_patch', issue: 2, state: 'closed' }, { op: 'issue_patch', issue: 3, body: 'B' }, { op: 'pr_create', title: 'T', head: 'h', base: 'main' }, { op: 'pr_create', title: 'T', head: 'h2', base: 'main', body: 'P' }] };
      t('only an action that SENT a body is a target, numbered as the stroke numbers it', readBackTargets(mixed).map((x) => [x.action, x.op]), [[3, 'issue_patch'], [5, 'pr_create']]);
      t('…carrying the keys its locator needs', [readBackTargets(mixed)[0].issue, readBackTargets(mixed)[1].head, readBackTargets(mixed)[1].sent], [3, 'h2', 'P']);
      t('a pr_create that sent assignees carries them on its target, for the row to compare against what the pull lists; one that sent none carries no such key', [readBackTargets({ repo: 'objectstack-ai/objectstack', actions: [{ op: 'pr_create', title: 'T', head: 'h', base: 'main', body: 'P', assignees: ['marchtian'] }] })[0].assignees, 'assignees' in readBackTargets(mixed)[1]], [['marchtian'], false]);
      t("pr_update_branch carries no body — not in BODY_OPS, no locator, no target: its confirmation is the executor's, inside the run", [BODY_OPS.includes('pr_update_branch'), 'pr_update_branch' in READ_BACK_LOCATORS, readBackTargets({ repo: 'objectstack-ai/objectstack', actions: [{ op: 'pr_update_branch', pull: 1, expected_head_sha: '1'.repeat(40) }] })], [false, false, []]);
      let fetched = 0;
      const none = await readBackStroke({ repo: 'objectstack-ai/objectstack', actions: [{ op: 'labels_add', issue: 1, labels: ['a'] }] }, { dispatchedAt: T0 }, {
        judge: JUDGE,
        fetch: async () => {
          fetched += 1;
          throw new Error('no read expected');
        },
      });
      t('a stroke with no body reads NOTHING back — state none, zero requests', [none.state, none.rows.length, fetched], ['none', 0, 0]);
    }

    // ── the verdict ─────────────────────────────────────────────────────────
    battery("the verdict: post-stamped's own classifier, imported — declared normalisations land, a split, lost or truncated byte is NOT STORED at its first differing byte, an unreadable body is unverified, the PR-create footer forgiven on pr_create alone");
    {
      const J = (op, sent, stored) => judgeStoredBody({ op, sent, stored }, JUDGE);
      const SENT = 'A census table:\n| card | title |\n|---|---|\n| #1 | no… 全部 |\n';
      const TRIMMED = SENT.replace(/\n+$/u, '');
      t('identical bytes land', [J('issue_patch', SENT, SENT).verdict, J('issue_patch', SENT, SENT).cls], ['landed', 'identical']);
      t("the platform's footer block appended lands (post-stamped's footer-appended)", [J('issue_patch', SENT, `${TRIMMED}${PLATFORM_COMMENT_FOOTER}`).verdict, J('issue_patch', SENT, `${TRIMMED}${PLATFORM_COMMENT_FOOTER}`).cls], ['landed', 'footer-appended']);
      t('a stripped trailing newline lands', J('comment', SENT, TRIMMED).verdict, 'landed');
      const ell = Buffer.byteLength(SENT.slice(0, SENT.indexOf('…')), 'utf8');
      const SPLIT_ELL = SENT.replace('…', '\uFFFD\uFFFD\uFFFD');
      const e1 = J('issue_patch', SENT, SPLIT_ELL);
      t("⭐ the card's first shape — '…' stored as three U+FFFD — is NOT STORED at the byte where '…' began, three extra replacement characters", [e1.verdict, e1.offset, e1.replacements], ['not-stored', ell, 3]);
      const quan = Buffer.byteLength(SENT.slice(0, SENT.indexOf('全')), 'utf8');
      const e2 = J('issue_patch', SENT, SENT.replace('全', '\uFFFD\uFFFD'));
      t("⭐ …and its second — '全' stored as two U+FFFD — at the byte where '全' began", [e2.verdict, e2.offset, e2.replacements], ['not-stored', quan, 2]);
      t('a truncation is NOT STORED at the first byte the stored body lacks', [J('comment_edit', SENT, SENT.slice(0, 10)).verdict, J('comment_edit', SENT, SENT.slice(0, 10)).offset], ['not-stored', 10]);
      t('a stored body that is not a string is unverified — never landed, never not-stored', [J('issue_patch', SENT, null).verdict, J('issue_patch', SENT, undefined).verdict], ['unverified', 'unverified']);
      const PR_TAIL = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code/session_01KTZmMfzVzjNvyaLyQ8mHvg)_';
      t("pr_create: the platform's rule + ONE session-URL footer after every byte sent lands as pr-create-footer-appended", [J('pr_create', SENT, `${TRIMMED}${PR_TAIL}`).verdict, J('pr_create', SENT, `${TRIMMED}${PR_TAIL}`).cls], ['landed', 'pr-create-footer-appended']);
      t("⛔ …that cell is pr_create's alone: the same tail on an issue body is NOT STORED", J('issue_patch', SENT, `${TRIMMED}${PR_TAIL}`).verdict, 'not-stored');
      t('⛔ …it forgives nothing INSIDE the bytes sent: a split character before that footer is still NOT STORED', J('pr_create', SENT, `${SPLIT_ELL.replace(/\n+$/u, '')}${PR_TAIL}`).verdict, 'not-stored');
      t('⛔ …nor an append that is not exactly that block', J('pr_create', SENT, `${SENT}\nextra`).verdict, 'not-stored');
      const line = readBackLine({ action: 1, op: 'issue_patch', where: 'objectstack-ai/objectui#11041', ...e1 });
      t('the NOT STORED line names the op, the object, the first differing byte and the replacement characters', line.includes('NOT STORED') && line.includes('issue_patch') && line.includes('#11041') && line.includes(`first difference at byte ${ell}`) && line.includes('3 U+FFFD'));
      const own = readReal(SELF_PATH, 'utf8');
      t("⛔ the judge is post-stamped's, imported — this file declares no classifier of its own", [JUDGE.classifyReadBack === POST_STAMPED_CLASSIFIER, /import\('\.\.\/post-stamped\.mjs'\)/u.test(own), new RegExp('function\\s+(classifyReadBack|footerReAnchoring|firstDifferingByte|sentBodyLanded)\\b').test(own)], [true, true, false]);
    }

    // ── the round trip ──────────────────────────────────────────────────────
    // The platform legs are MODELLED here, not measured: GitHub parses the wire, and the runner's event file is taken
    // as 2-space JSON of the event, its client_payload beside the event's own keys. Everything this repository
    // executes is the real code — the validator reads that file through GITHUB_EVENT_PATH, as on the runner.
    battery("the round trip: the card's 41,699 bytes with a multi-byte character across every 16 KiB boundary of every stream, byte for byte through pack, the wire, the runner's event file, the validator and the executor; a per-chunk decode is NOT STORED");
    {
      const { executeFleetWrite } = await import('./execute.mjs');
      const KIB16 = 16 * 1024;
      const CARD_BYTES = 41_699;
      const UNIT = '𠮷😀全😀…😀é\n"'; // 4-, 3- and 2-byte characters, and the newline and quote the JSON streams escape
      const UNIT_BYTES = Buffer.byteLength(UNIT, 'utf8');
      const build = (pad) => {
        let s = 'x'.repeat(pad);
        while (Buffer.byteLength(s, 'utf8') + UNIT_BYTES <= CARD_BYTES) s += UNIT;
        return s + 'x'.repeat(CARD_BYTES - Buffer.byteLength(s, 'utf8'));
      };
      const streamsOf = (body) => {
        const p = packRequest({ repo: 'objectstack-ai/objectui', session: SESSION, actions: [{ op: 'issue_patch', issue: 11041, body }], requestId: 'fw-20260929T061500Z-abc123' }).payload;
        const wire = JSON.stringify({ event_type: RELAY_EVENT_TYPE, client_payload: p });
        return { payload: p, wire, eventText: JSON.stringify({ action: RELAY_EVENT_TYPE, branch: 'main', client_payload: JSON.parse(wire).client_payload }, null, 2), exec: JSON.stringify({ body }) };
      };
      /** Every 16 KiB boundary of the stream falls on a UTF-8 continuation byte — inside a character, never between two. */
      const straddles = (text) => {
        const buf = Buffer.from(text, 'utf8');
        for (let k = KIB16; k < buf.length; k += KIB16) if ((buf[k] & 0xc0) !== 0x80) return false;
        return true;
      };
      let pad = -1;
      for (let p = 0; p < 2000 && pad < 0; p++) {
        const body = build(p);
        const s = streamsOf(body);
        if ([body, s.wire, s.eventText, s.exec].every(straddles)) pad = p;
      }
      const BODY = build(Math.max(pad, 0));
      const SENT_BYTES = Buffer.from(BODY, 'utf8');
      const S = streamsOf(BODY);
      t("a body of exactly the card's 41,699 bytes exists whose EVERY 16 KiB boundary — in the body, the dispatch wire, the runner's event file and the executor's request — falls inside a multi-byte character", [pad >= 0, SENT_BYTES.length, [BODY, S.wire, S.eventText, S.exec].every(straddles)], [true, CARD_BYTES, true]);
      t('…and every one of those streams crosses at least two such boundaries', [BODY, S.wire, S.eventText, S.exec].map((x) => Buffer.byteLength(x, 'utf8') > 2 * KIB16), [true, true, true, true]);
      t('① pack → the dispatch wire → the platform\'s parse: byte for byte', Buffer.compare(Buffer.from(JSON.parse(S.wire).client_payload.actions[0].body, 'utf8'), SENT_BYTES), 0);
      const eventFile = join(dir, 'event-roundtrip.json');
      writeFileSync(eventFile, S.eventText, 'utf8');
      const child = spawnSync(process.execPath, [fileURLToPath(new URL('./validate.mjs', import.meta.url)), '--from-event', '--json'], { encoding: 'utf8', env: { ...process.env, [EVENT_PATH_ENV]: eventFile, GITHUB_STEP_SUMMARY: '' }, maxBuffer: 1 << 24 });
      const judged = child.status === 0 ? JSON.parse(child.stdout.trim().split('\n')[1]) : null;
      t("② the runner's event file through GITHUB_EVENT_PATH into validate.mjs --from-event, in its own process: byte for byte", [child.status, judged ? Buffer.compare(Buffer.from(judged.actions[0].body, 'utf8'), SENT_BYTES) : null], [0, 0], child.stderr.slice(-300));
      let captured = null;
      const execRun = await executeFleetWrite({ payload: JSON.parse(S.eventText).client_payload, sender: 'os-support-ai', token: TOKEN }, {
        fetch: async (url, init) => {
          if (init?.method === 'PATCH') captured = init.body;
          const json = new URL(url).pathname.endsWith('/permission') ? { permission: 'write', role_name: 'write' } : { number: 11041 };
          return { status: 200, headers: new Headers({ 'x-ratelimit-remaining': '4999' }), json: async () => json };
        },
        pace: paceFor(join(dir, 'pace-roundtrip.jsonl')),
        log: () => {},
      });
      t("③ the executor's own PATCH is exactly the request the stream check straddled, carrying the bytes sent", [execRun.exit, captured === S.exec, captured ? Buffer.compare(Buffer.from(JSON.parse(captured).body, 'utf8'), SENT_BYTES) : null], [0, true, 0]);
      const answer = (body) => async () => ({ status: 200, headers: new Headers(), json: async () => ({ number: 11041, body }) });
      const back = await readBackStroke(S.payload, { dispatchedAt: T0 }, { judge: JUDGE, token: TOKEN, fetch: answer(`${BODY}${PLATFORM_COMMENT_FOOTER}`) });
      t("④ what that request stored, read back with the platform's footer, lands", [back.state, back.rows[0]?.cls], ['landed', 'footer-appended']);
      // The defect the card suspects: a reader that decodes each 16 KiB chunk of the wire on its own.
      const wireBuf = Buffer.from(S.wire, 'utf8');
      const chunked = Array.from({ length: Math.ceil(wireBuf.length / KIB16) }, (_, i) => wireBuf.subarray(i * KIB16, (i + 1) * KIB16).toString('utf8')).join('');
      const damaged = JSON.parse(chunked).client_payload.actions[0].body;
      // Where the first wire boundary falls in BODY coordinates: walk the body a character at a time, each one as wide
      // on the wire as its JSON escape, until the character that spans wire byte 16384.
      let predicted = null;
      {
        let wirePos = Buffer.byteLength(S.wire.slice(0, S.wire.indexOf('"body":"') + '"body":"'.length), 'utf8');
        let bodyPos = 0;
        for (const ch of BODY) {
          const w = Buffer.byteLength(JSON.stringify(ch).slice(1, -1), 'utf8');
          if (wirePos < KIB16 && KIB16 < wirePos + w) {
            predicted = bodyPos;
            break;
          }
          wirePos += w;
          bodyPos += Buffer.byteLength(ch, 'utf8');
        }
      }
      const broken = await readBackStroke(S.payload, { dispatchedAt: T0 }, { judge: JUDGE, token: TOKEN, fetch: answer(damaged) });
      t('⑤ that body decoded chunk by chunk — every boundary splitting a character — is NOT STORED, with the replacement characters counted', [broken.state, damaged === BODY, broken.rows[0]?.replacements > 0], ['not-stored', false, true]);
      t('…at exactly the body byte where the first 16 KiB wire boundary split a character', [predicted !== null, broken.rows[0]?.offset], [true, predicted]);
    }

    // ── the read-back, end to end ───────────────────────────────────────────
    battery('the read-back end to end: after a success run each body at its locator — a corrupted read-back exits 4 through the CLI, an unreadable or unfound one 6, a body-less stroke reads nothing, never a retry');
    {
      const UI = 'objectstack-ai/objectui';
      const strokeOf = (actions, repo = 'objectstack-ai/objectstack') => packRequest({ repo, session: SESSION, actions, requestId: 'fw-test-1' }).payload;
      const OK_RUN = { runs: () => [RUN('completed', 'success')] };
      const B = 'Body with a multi-byte tail: no… 全部\n';
      const SPLIT = B.replace('全', '\uFFFD\uFFFD');
      const AT = Buffer.byteLength(B.slice(0, B.indexOf('全')), 'utf8');
      const patch = strokeOf([{ op: 'issue_patch', issue: 11041, body: B }], UI);
      const ISSUE = `GET /repos/${UI}/issues/11041`;
      const good = await drive({ ...OK_RUN, store: { [ISSUE]: { status: 200, json: { number: 11041, body: `${B.replace(/\n+$/u, '')}${PLATFORM_COMMENT_FOOTER}` } } } }, { stroke: patch });
      t('a success run whose body reads back as sent (plus the footer) is success, its row landed, exit 0', [good.state, good.ok, good.readBack?.state, exitForResult(good)], ['success', true, 'landed', EXIT_OK]);
      t('…read at the address the action named, once, AFTER the run completed', [good.seen.filter((s) => s.call === ISSUE).length, good.seen.findIndex((s) => s.call === ISSUE) > good.seen.findIndex((s) => s.call === RUNS)], [1, true]);
      const bad = await drive({ ...OK_RUN, store: { [ISSUE]: { status: 200, json: { number: 11041, body: SPLIT } } } }, { stroke: patch });
      t('⭐ a deliberately corrupted read-back: failure + notStored, exit 4, naming the op, the object and the first differing byte', [bad.state, bad.ok, bad.notStored, exitForResult(bad), bad.detail.includes('issue_patch') && bad.detail.includes('#11041') && bad.detail.includes(`byte ${AT}`)], ['failure', false, true, EXIT_NOT_STORED, true], bad.detail);
      t('…the transcript says NOT STORED and counts the U+FFFD, and ⛔ there was exactly ONE dispatch — never a retry', [bad.logs.some((l) => l.includes('NOT STORED') && l.includes('U+FFFD')), bad.seen.filter((s) => s.call === DISPATCH).length], [true, 1]);
      t('…and the CLI text says the write HAPPENED, go READ, never re-run blind, exit 4', notStoredText(bad).includes('HAPPENED') && notStoredText(bad).includes('Do not re-run') && notStoredText(bad).includes(`Exit ${EXIT_NOT_STORED}`));
      const unread = await drive({ ...OK_RUN, store: { [ISSUE]: { status: 503, json: { message: 'down' } } } }, { stroke: patch });
      t('an object the read-back cannot read is unverified, exit 6 — ⛔ never success, ⛔ never not-stored — and says which call failed', [unread.state, unread.ok, unread.notStored ?? false, exitForResult(unread), unverifiedText(unread).includes('HTTP 503')], ['unverified', false, false, EXIT_UNCONFIRMED, true]);
      const EDIT = 'GET /repos/objectstack-ai/objectstack/issues/comments/77';
      const edit = await drive({ ...OK_RUN, store: { [EDIT]: { status: 200, json: { id: 77, body: SPLIT } } } }, { stroke: strokeOf([{ op: 'comment_edit', comment_id: 77, body: B }]) });
      t('comment_edit: read at its address; a split character is NOT STORED, exit 4', [edit.state, edit.notStored, exitForResult(edit)], ['failure', true, EXIT_NOT_STORED]);
      const CMTS = 'GET /repos/objectstack-ai/objectstack/issues/19701/comments';
      const two = await drive({ ...OK_RUN, store: { [CMTS]: { status: 200, json: [{ id: 601, created_at: at(5_000), body: B }, { id: 602, created_at: at(6_000), body: B }] } } }, { stroke: strokeOf([{ op: 'comment', issue: 19701, body: B }, { op: 'comment', issue: 19701, body: B }]) });
      t('comment: found by its content among those created since the dispatch; two identical comments match two DIFFERENT stored ones', [two.state, two.readBack?.rows?.map((r) => r.where)], ['success', ['objectstack-ai/objectstack#19701 comment 602', 'objectstack-ai/objectstack#19701 comment 601']]);
      const lost = await drive({ ...OK_RUN, store: { [CMTS]: { status: 200, json: [{ id: 603, created_at: at(5_000), body: SPLIT }] } } }, { stroke: strokeOf([{ op: 'comment', issue: 19701, body: B }]) });
      t("⛔ a comment only its content can find is UNVERIFIED when nothing matches — exit 6, never not-stored — the one candidate's first difference named as a LEAD", [lost.state, exitForResult(lost), lost.readBack?.rows?.[0]?.why?.includes(`first differs at byte ${AT}`) ?? false, lost.readBack?.rows?.[0]?.why?.includes('U+FFFD') ?? false], ['unverified', EXIT_UNCONFIRMED, true, true]);
      const stale = await drive({ ...OK_RUN, store: { [CMTS]: { status: 200, json: [{ id: 604, created_at: at(-120_000), body: B }] } } }, { stroke: strokeOf([{ op: 'comment', issue: 19701, body: B }]) });
      t('…and a comment created BEFORE the dispatch (outside the slack) is never taken for this write', [stale.state, exitForResult(stale)], ['unverified', EXIT_UNCONFIRMED]);
      const ISSUES = 'GET /repos/objectstack-ai/objectstack/issues';
      const created = await drive({ ...OK_RUN, store: { [ISSUES]: { status: 200, json: [{ id: 9, number: 20999, title: 'Other', created_at: at(4_000), body: B }, { id: 8, number: 20998, title: 'Card', created_at: at(3_000), body: SPLIT }] } } }, { stroke: strokeOf([{ op: 'issue_create', title: 'Card', body: B }]) });
      t('issue_create: the new issue found by the title sent and its body judged — a split character is NOT STORED on THAT issue, exit 4', [created.state, created.notStored, created.readBack?.rows?.[0]?.where, exitForResult(created)], ['failure', true, 'objectstack-ai/objectstack#20998', EXIT_NOT_STORED]);
      const PULLS = 'GET /repos/objectstack-ai/objectstack/pulls';
      const PR_TAIL = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code/session_01KTZmMfzVzjNvyaLyQ8mHvg)_';
      const prStroke = strokeOf([{ op: 'pr_create', title: 'T', head: 'claude/issue-1-x', base: 'main', body: B }]);
      const pr = await drive({ ...OK_RUN, store: { [PULLS]: (q) => ({ status: 200, json: q.get('head') === 'objectstack-ai:claude/issue-1-x' ? [{ id: 31, number: 20600, created_at: at(4_000), body: `${B.replace(/\n+$/u, '')}${PR_TAIL}` }] : [] }) } }, { stroke: prStroke });
      t("pr_create: found by owner:head; the platform's session-URL footer after every byte sent is success", [pr.state, pr.readBack?.rows?.[0]?.cls, pr.readBack?.rows?.[0]?.where], ['success', 'pr-create-footer-appended', 'objectstack-ai/objectstack#20600']);
      const noPr = await drive({ ...OK_RUN, store: { [PULLS]: { status: 200, json: [] } } }, { stroke: prStroke });
      t('…and a pull the head does not find is unverified, exit 6', [noPr.state, exitForResult(noPr)], ['unverified', EXIT_UNCONFIRMED]);
      const prAssigned = strokeOf([{ op: 'pr_create', title: 'T', head: 'claude/issue-1-x', base: 'main', body: B, assignees: ['marchtian'] }]);
      const pullListing = (assignees) => ({ [PULLS]: (q) => ({ status: 200, json: q.get('head') === 'objectstack-ai:claude/issue-1-x' ? [{ id: 31, number: 20600, created_at: at(4_000), body: `${B.replace(/\n+$/u, '')}${PR_TAIL}`, assignees }] : [] }) });
      const withAssignee = await drive({ ...OK_RUN, store: pullListing([{ login: 'marchtian' }]) }, { stroke: prAssigned });
      t("pr_create with assignees: the row carries the pull's assignees as the platform lists them, the line says so, and the verdict is the body's", [withAssignee.state, withAssignee.readBack?.rows?.[0]?.verdict, withAssignee.readBack?.rows?.[0]?.assignees, withAssignee.readBack?.rows?.[0]?.assigneesMissing, readBackLine(withAssignee.readBack.rows[0]).includes('lists them: marchtian')], ['success', 'landed', ['marchtian'], [], true]);
      const unassigned = await drive({ ...OK_RUN, store: pullListing([]) }, { stroke: prAssigned });
      t('…a login sent and absent on the pull is SAID on the line and in the row — the leg landed inside the run, so this is a reading, never a verdict', [unassigned.state, unassigned.readBack?.rows?.[0]?.verdict, unassigned.readBack?.rows?.[0]?.assigneesMissing, readBackLine(unassigned.readBack.rows[0]).includes('sent marchtian not among them')], ['success', 'landed', ['marchtian'], true]);
      t('…and a pr_create that sent none carries the list the pull shows and nothing missing; an issue row carries neither', [pr.readBack?.rows?.[0]?.assignees, pr.readBack?.rows?.[0]?.assigneesMissing, 'assignees' in (good.readBack?.rows?.[0] ?? {})], [[], [], false]);
      // The labels clause (header): the os-dev read-back of a dev's `skip-changeset` is THIS line, so it lists every label sent or names the one missing.
      const prLabelled = strokeOf([{ op: 'pr_create', title: 'T', head: 'claude/issue-1-x', base: 'main', body: B, assignees: ['marchtian'], labels: ['skip-changeset'] }]);
      const labelledListing = (labels) => ({ [PULLS]: (q) => ({ status: 200, json: q.get('head') === 'objectstack-ai:claude/issue-1-x' ? [{ id: 31, number: 20600, created_at: at(4_000), body: `${B.replace(/\n+$/u, '')}${PR_TAIL}`, assignees: [{ login: 'marchtian' }], labels }] : [] }) });
      t('readBackTargets carries the labels an action sent, as it carries its assignees', readBackTargets({ actions: [{ op: 'pr_create', title: 'T', head: 'h', base: 'main', body: 'b', labels: ['skip-changeset'] }] })[0]?.labels, ['skip-changeset']);
      const labelledOk = await drive({ ...OK_RUN, store: labelledListing([{ name: 'skip-changeset' }, { name: 'size/S' }]) }, { stroke: prLabelled });
      const okRow = labelledOk.readBack?.rows?.[0] ?? {};
      t("⭐ pr_create with labels: the row carries the pull's labels as listed, the names sent and none missing, and the verdict is the body's", [labelledOk.state, okRow.verdict, okRow.labels, okRow.labelsSent, okRow.labelsMissing], ['success', 'landed', ['skip-changeset', 'size/S'], ['skip-changeset'], []]);
      t("…the line lists every label sent, AFTER the assignees clause it leaves byte-for-byte as it was — the reader judges 'every label sent is listed' from the line alone", readBackLine(okRow).endsWith(`${assigneesText(okRow)} Labels as the pull lists them: skip-changeset, size/S. Every label sent is among them: skip-changeset.`) && assigneesText(okRow) === ' Assignees as the pull lists them: marchtian.', true, readBackLine(okRow));
      const stripped = await drive({ ...OK_RUN, store: labelledListing([{ name: 'size/S' }]) }, { stroke: prLabelled });
      const strippedRow = stripped.readBack?.rows?.[0] ?? {};
      t('⭐ …a label sent and absent from the pull is SAID on the line and in the row — the leg landed inside the run, so a later write removed it: a reading, never a verdict', [stripped.state, strippedRow.verdict, strippedRow.labelsMissing, readBackLine(strippedRow).includes('Labels as the pull lists them: size/S. ⚠️ sent skip-changeset not among them'), readBackLine(strippedRow).includes('Every label sent')], ['success', 'landed', ['skip-changeset'], true, false], readBackLine(strippedRow));
      t('…a name is matched as GitHub matches one, case-insensitively', labelsReading({ labels: ['Skip-Changeset'] }, { labels: [{ name: 'skip-changeset' }] }).labelsMissing, []);
      t('…a not-stored row says its labels too, after its first difference', readBackLine({ action: 1, op: 'pr_create', verdict: 'not-stored', sentBytes: 2, storedBytes: 1, offset: 1, sentContext: 'a', storedContext: 'b', replacements: 0, assignees: [], labels: [], labelsSent: ['skip-changeset'], labelsMissing: ['skip-changeset'] }).includes('stored b. Assignees as the pull lists them: none. Labels as the pull lists them: none. ⚠️ sent skip-changeset not among them'), true);
      t('…a pr_create that sent no labels says the list the pull shows and that none was sent', [pr.readBack?.rows?.[0]?.labels, pr.readBack?.rows?.[0]?.labelsSent, readBackLine(pr.readBack.rows[0]).endsWith('Labels as the pull lists them: none. None sent.')], [[], [], true], readBackLine(pr.readBack.rows[0]));
      const issueLabelled = await drive({ ...OK_RUN, store: { [ISSUES]: { status: 200, json: [{ id: 8, number: 20998, title: 'Card', created_at: at(3_000), body: B, labels: [{ name: 'finding' }] }] } } }, { stroke: strokeOf([{ op: 'issue_create', title: 'Card', body: B, labels: ['finding', 'pm:queue'] }]) });
      const issueRow = issueLabelled.readBack?.rows?.[0] ?? {};
      t("an issue_create that sent labels shares the clause — its line names the issue, and a missing one says no run judges an issue_create's labels", [issueLabelled.state, issueRow.labels, issueRow.labelsMissing, readBackLine(issueRow).includes('Labels as the issue lists them: finding. ⚠️ sent pm:queue not among them') && readBackLine(issueRow).includes("no run judges an issue_create's labels")], ['success', ['finding'], ['pm:queue'], true], readBackLine(issueRow));
      t('…and an issue row whose action sent no labels carries no labels clause — its line is unchanged', ['labels' in (created.readBack?.rows?.[0] ?? {}), 'labels' in (good.readBack?.rows?.[0] ?? {}), readBackLine(good.readBack.rows[0]).includes('Labels')], [false, false, false]);
      const labels = await drive(OK_RUN, { stroke: strokeOf([{ op: 'labels_add', issue: 1, labels: ['a'] }]) });
      t('a stroke carrying no body reads nothing back: success, read-back none, no request beyond the dispatch and the run', [labels.state, labels.readBack?.state, labels.seen.filter((s) => !s.call.includes('/actions/runs') && s.call !== DISPATCH).length], ['success', 'none', 0]);
      t("the callers' one vocabulary: failure + notStored → 4, failure → 5, unverified → 6", [exitForResult({ state: 'failure', notStored: true }), exitForResult({ state: 'failure' }), exitForResult({ state: 'unverified' })], [EXIT_NOT_STORED, EXIT_PLATFORM_REFUSAL, EXIT_UNCONFIRMED]);
      // The CLI, end to end: the exit code a seat actually reads, from the actions file the card's seat sent.
      // The seat's edit body opens with its signature (#27113), so the corrupted byte sits exactly that line's bytes further down.
      const SIGNED = `domain:skills#2 · os-justin · ${SESSION}\n${B}`;
      const SIGNED_AT = AT + Buffer.byteLength(SIGNED) - Buffer.byteLength(B);
      writeFileSync(join(dir, 'patch.json'), JSON.stringify([{ op: 'issue_patch', issue: 11041, body: SIGNED }]), 'utf8');
      const cli = async (stored) => {
        let nowMs = T0;
        const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
        const out = [];
        const [log, err] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = () => {};
        try {
          const code = await main(['--repo', UI, '--actions-file', join(dir, 'patch.json'), '--request-id', 'fw-test-1', '--json'], {
            env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
            send: { fetch: platform({ ...OK_RUN, store: { [ISSUE]: { status: 200, json: { number: 11041, body: stored } } } }, [], clock), pace: paceFor(join(dir, `pace-cli-${paceCase++}.jsonl`)), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: () => {}, ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
          });
          return { code, json: out.length ? JSON.parse(out[out.length - 1]) : null };
        } finally {
          [console.log, console.error] = [log, err];
        }
      };
      const cliBad = await cli(SIGNED.replace('全', '\uFFFD\uFFFD'));
      t("⭐ the CLI: the card's stroke with a deliberately corrupted read-back EXITS 4, and --json says not_stored with the first differing byte", [cliBad.code, cliBad.json?.not_stored, cliBad.json?.read_back?.[0]?.first_difference_byte], [EXIT_NOT_STORED, true, SIGNED_AT]);
      const cliGood = await cli(`${SIGNED.replace(/\n+$/u, '')}${PLATFORM_COMMENT_FOOTER}`);
      t('…and the same stroke read back intact exits 0, its row landed', [cliGood.code, cliGood.json?.read_back?.[0]?.verdict], [EXIT_OK, 'landed']);
    }

    // ── the started run ─────────────────────────────────────────────────────
    battery("the started run: an action naming a workflow is read back as the newest workflow_dispatch run of that file created since the dispatch — the target repo's run list, read after the relay run completed and re-read within a bounded window; found is success naming id, url and actor; none in the window or an unreadable list is UNCONFIRMED (6) after ONE dispatch; a stroke naming no workflow reads none");
    {
      const REPO = 'objectstack-ai/objectstack';
      const FILE = 'shard-timings-refresh.yml';
      const WF_RUNS = `GET /repos/${REPO}/actions/workflows/${FILE}/runs`;
      const OK_RUN = { runs: () => [RUN('completed', 'success')] };
      const started = packRequest({ repo: REPO, session: SESSION, actions: [{ op: 'workflow_dispatch', workflow: FILE, ref: 'main' }], requestId: 'fw-test-1' }).payload;
      const wfRun = (id, ms, extra = {}) => ({ id, html_url: `https://github.test/${REPO}/actions/runs/${id}`, status: 'queued', conclusion: null, event: 'workflow_dispatch', head_branch: 'main', created_at: at(ms), actor: { login: 'objectstack-fleet[bot]' }, ...extra });
      t('RUN_OPS is derived from the table: exactly the ops that name a workflow — workflow_dispatch', [...RUN_OPS], ['workflow_dispatch']);
      const found = await drive({ ...OK_RUN, store: { [WF_RUNS]: { status: 200, json: { total_count: 2, workflow_runs: [wfRun(9001, 12_000), wfRun(8000, -400_000, { status: 'completed', conclusion: 'success' })] } } } }, { stroke: started });
      t('a success run whose started run is listed is success: its row landed naming the run id, url and actor, exit 0', [found.state, found.ok, found.runs?.state, found.runs?.rows?.[0]?.verdict, found.runs?.rows?.[0]?.run?.id, found.runs?.rows?.[0]?.run?.url, found.runs?.rows?.[0]?.run?.actor, exitForResult(found)], ['success', true, 'landed', 'landed', 9001, `https://github.test/${REPO}/actions/runs/9001`, 'objectstack-fleet[bot]', EXIT_OK], found.logs.join(' | '));
      const listRead = found.seen.find((s) => s.call === WF_RUNS);
      t("…read from the TARGET repo's workflow run list, filtered to workflow_dispatch on the ref sent, once, AFTER the relay run completed", [listRead?.query.includes('event=workflow_dispatch') && listRead?.query.includes('branch=main'), found.seen.filter((s) => s.call === WF_RUNS).length, found.seen.findIndex((s) => s.call === WF_RUNS) > found.seen.findIndex((s) => s.call === RUNS)], [true, 1, true]);
      t('…a run created BEFORE the dispatch (outside the slack) is never taken for this one: ONE candidate, and the transcript names the run and its actor', [found.runs?.rows?.[0]?.candidates, found.logs.some((l) => l.includes('run 9001') && l.includes('objectstack-fleet[bot]'))], [1, true]);
      const late = await drive({ ...OK_RUN, store: { [WF_RUNS]: (q, ms) => ({ status: 200, json: { total_count: ms >= 40_000 ? 1 : 0, workflow_runs: ms >= 40_000 ? [wfRun(9002, 38_000)] : [] } }) } }, { stroke: started });
      t('a list that lags the start is re-read on the poll interval within the window and the run is found — reads only, ONE dispatch, each re-read said', [late.state, late.runs?.rows?.[0]?.run?.id, late.runs?.rows?.[0]?.reads > 1, late.seen.filter((s) => s.call === DISPATCH).length, late.logs.some((l) => l.includes('re-read in'))], ['success', 9002, true, 1, true]);
      const none = await drive({ ...OK_RUN, store: { [WF_RUNS]: { status: 200, json: { total_count: 1, workflow_runs: [wfRun(8000, -400_000)] } } } }, { stroke: started });
      t('⛔ no run created since the dispatch within the window is UNVERIFIED (unfound): exit 6, the sentence says UNCONFIRMED and never re-run blind, exactly ONE dispatch sent', [none.state, none.ok, none.runs?.rows?.[0]?.cls, exitForResult(none), unverifiedText(none).includes('UNCONFIRMED') && unverifiedText(none).includes('do not re-run blind') && unverifiedText(none).includes(`Exit ${EXIT_UNCONFIRMED}`), none.seen.filter((s) => s.call === DISPATCH).length], ['unverified', false, 'unfound', EXIT_UNCONFIRMED, true, 1]);
      t('…after exactly the window of re-reads, the reason naming the window and the workflow', [none.runs?.rows?.[0]?.reads, none.runs?.rows?.[0]?.why?.includes(`${RUN_READ_BACK_WINDOW_MS} ms`) && none.runs?.rows?.[0]?.why?.includes(FILE)], [RUN_READ_BACK_WINDOW_MS / 5_000 + 1, true]);
      const down = await drive({ ...OK_RUN, store: { [WF_RUNS]: { status: 503, json: { message: 'down' } } } }, { stroke: started });
      t('a run list that does not answer is UNVERIFIED (unread) naming the call, exit 6 — never success', [down.state, down.runs?.rows?.[0]?.cls, down.runs?.rows?.[0]?.why?.includes('HTTP 503'), exitForResult(down)], ['unverified', 'unread', true, EXIT_UNCONFIRMED]);
      const comment = await drive(OK_RUN, { file: paceFile });
      t('a stroke naming no workflow reads no run list: runs none, no such GET', [comment.runs?.state, comment.seen.some((s) => s.call.includes('/actions/workflows/'))], ['none', false]);
      // Another repository's workflow: cloud's staging deploy is read back from CLOUD's run list, the stroke's own target.
      const CLOUD = 'objectstack-ai/cloud';
      const STAGING = { op: 'workflow_dispatch', workflow: 'deploy-staging.yml', ref: 'main', inputs: { apps: 'affected' } };
      const CLOUD_RUNS = `GET /repos/${CLOUD}/actions/workflows/deploy-staging.yml/runs`;
      const staged = packRequest({ repo: CLOUD, session: SESSION, actions: [STAGING], requestId: 'fw-test-1' });
      const onCloud = await drive({ ...OK_RUN, store: { [CLOUD_RUNS]: { status: 200, json: { total_count: 1, workflow_runs: [wfRun(9201, 12_000, { html_url: `https://github.test/${CLOUD}/actions/runs/9201` })] } } } }, { stroke: staged.payload });
      t("a cloud staging deploy packs, and its started run is read from CLOUD's deploy-staging.yml run list — the stroke's target, never the board's", [staged.ok, onCloud.state, onCloud.runs?.rows?.[0]?.run?.id, onCloud.seen.some((s) => s.call === CLOUD_RUNS), onCloud.seen.some((s) => s.call.startsWith(`GET /repos/${REPO}/actions/workflows/`))], [true, 'success', 9201, true, false]);
      const misplaced = packRequest({ repo: REPO, session: SESSION, actions: [STAGING], requestId: 'fw-test-1' });
      t('…and the packer refuses the same action on the board repository before anything is sent, naming the repository', [misplaced.ok, misplaced.errors.some((e) => e.includes('is not a workflow the relay starts on "objectstack-ai/objectstack"'))], [false, true]);
      // The CLI, end to end: --json carries the started run, and the exit a seat reads.
      writeFileSync(join(dir, 'start.json'), JSON.stringify([{ op: 'workflow_dispatch', workflow: FILE, ref: 'main' }]), 'utf8');
      const cliStart = async (store) => {
        let nowMs = T0;
        const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
        const out = [];
        const [log, err] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = () => {};
        try {
          const code = await main(['--repo', REPO, '--actions-file', join(dir, 'start.json'), '--request-id', 'fw-test-1', '--json'], {
            env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
            send: { fetch: platform({ ...OK_RUN, store }, [], clock), pace: paceFor(join(dir, `pace-cli-run-${paceCase++}.jsonl`)), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: () => {}, ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
          });
          return { code, json: out.length ? JSON.parse(out[out.length - 1]) : null };
        } finally {
          [console.log, console.error] = [log, err];
        }
      };
      const cliFound = await cliStart({ [WF_RUNS]: { status: 200, json: { total_count: 1, workflow_runs: [wfRun(9003, 9_000)] } } });
      t("the CLI: --json carries runs with the started run's id and url, exit 0", [cliFound.code, cliFound.json?.runs?.[0]?.run?.id, cliFound.json?.runs?.[0]?.run?.url, cliFound.json?.runs?.[0]?.verdict], [EXIT_OK, 9003, `https://github.test/${REPO}/actions/runs/9003`, 'landed']);
      const cliNone = await cliStart({ [WF_RUNS]: { status: 200, json: { total_count: 0, workflow_runs: [] } } });
      t('…and a start whose run never lists exits 6 with runs unfound', [cliNone.code, cliNone.json?.state, cliNone.json?.runs?.[0]?.class], [EXIT_UNCONFIRMED, 'unverified', 'unfound']);
    }

    // ── the release.yml refresh at the seat ─────────────────────────────────
    battery("the release.yml refresh at the seat: the stroke packs with inputs refresh_version_pr true and travels in ONE dispatch; its started run is read back from release.yml's own run list; force, false, absent or any other input is refused before anything is sent, exit 2");
    {
      const REPO = 'objectstack-ai/objectstack';
      const FILE = 'release.yml';
      const WF_RUNS = `GET /repos/${REPO}/actions/workflows/${FILE}/runs`;
      const OK_RUN = { runs: () => [RUN('completed', 'success')] };
      const REFRESH = { op: 'workflow_dispatch', workflow: FILE, ref: 'main', inputs: { refresh_version_pr: true } };
      const packed = packRequest({ repo: REPO, session: SESSION, actions: [REFRESH], requestId: 'fw-test-1' });
      t('the refresh packs: one action, its inputs exactly refresh_version_pr true', [packed.ok, packed.payload?.actions], [true, [REFRESH]], packed.errors.join(' | '));
      const wfRun = (id, ms) => ({ id, html_url: `https://github.test/${REPO}/actions/runs/${id}`, status: 'queued', conclusion: null, event: 'workflow_dispatch', head_branch: 'main', created_at: at(ms), actor: { login: 'objectstack-fleet[bot]' } });
      const found = await drive({ ...OK_RUN, store: { [WF_RUNS]: { status: 200, json: { total_count: 1, workflow_runs: [wfRun(9101, 11_000)] } } } }, { stroke: packed.payload });
      const sent = found.seen.filter((s) => s.call === DISPATCH);
      t('ONE dispatch leaves, its client_payload carrying the refresh with its inputs as judged', [sent.length, sent[0]?.body?.client_payload?.actions], [1, [REFRESH]]);
      t("the started run is read back from release.yml's run list, filtered to workflow_dispatch on main, and the stroke is success naming the run, exit 0", [found.state, found.runs?.rows?.[0]?.workflow, found.runs?.rows?.[0]?.run?.id, found.seen.find((s) => s.call === WF_RUNS)?.query.includes('event=workflow_dispatch') && found.seen.find((s) => s.call === WF_RUNS)?.query.includes('branch=main'), exitForResult(found)], ['success', FILE, 9101, true, EXIT_OK], found.logs.join(' | '));
      // The CLI refuses an off-table stroke before anything leaves: zero requests of any kind, exit 2, the reason on stderr.
      const cliRefused = async (inputs) => {
        writeFileSync(join(dir, 'refresh.json'), JSON.stringify([{ op: 'workflow_dispatch', workflow: FILE, ref: 'main', ...(inputs === undefined ? {} : { inputs }) }]), 'utf8');
        const seen = [];
        const errs = [];
        const [log, err] = [console.log, console.error];
        console.log = () => {};
        console.error = (l) => errs.push(String(l));
        try {
          const code = await main(['--repo', REPO, '--actions-file', join(dir, 'refresh.json'), '--request-id', 'fw-test-1'], {
            env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
            send: { fetch: platform(OK_RUN, seen, { now: () => T0, elapsed: () => 0 }), pace: paceFor(join(dir, `pace-cli-refresh-${paceCase++}.jsonl`)), now: () => T0, sleep: async () => {}, log: () => {}, ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
          });
          return [code, seen.length, errs.some((l) => l.includes('REFUSED')) && errs.some((l) => l.includes('nothing was sent'))];
        } finally {
          [console.log, console.error] = [log, err];
        }
      };
      t('⛔ the CLI refuses absent inputs — the publish-repair lane — and refresh_version_pr false before anything is sent: exit 2, zero requests', [await cliRefused(undefined), await cliRefused({ refresh_version_pr: false })], [[EXIT_USAGE, 0, true], [EXIT_USAGE, 0, true]]);
      t('⛔ …and force (beside the refresh or alone) or any other input, the same way', [await cliRefused({ refresh_version_pr: true, force: false }), await cliRefused({ force: true }), await cliRefused({ refresh_version_pr: true, version: true })], [[EXIT_USAGE, 0, true], [EXIT_USAGE, 0, true], [EXIT_USAGE, 0, true]]);
      // --dry-run: the way to see the stroke without starting the run — it prints the request and sends nothing.
      const dry = await (async () => {
        writeFileSync(join(dir, 'refresh.json'), JSON.stringify([REFRESH]), 'utf8');
        const seen = [];
        const out = [];
        const [log, err] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = () => {};
        try {
          const code = await main(['--repo', REPO, '--actions-file', join(dir, 'refresh.json'), '--request-id', 'fw-test-1', '--dry-run'], {
            env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
            send: { fetch: platform(OK_RUN, seen, { now: () => T0, elapsed: () => 0 }), pace: paceFor(join(dir, `pace-cli-refresh-${paceCase++}.jsonl`)), now: () => T0, sleep: async () => {}, log: () => {}, ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
          });
          return { code, seen, json: out.length ? JSON.parse(out.join('\n')) : null };
        } finally {
          [console.log, console.error] = [log, err];
        }
      })();
      t('--dry-run prints the relay request carrying the refresh with its inputs and sends nothing, exit 0', [dry.code, dry.seen.length, dry.json?.event_type, dry.json?.client_payload?.actions], [EXIT_OK, 0, RELAY_EVENT_TYPE, [REFRESH]]);
    }

    // ── the failed-jobs re-run at the seat ──────────────────────────────────
    battery("the run_rerun_failed stroke at the seat: it packs as ONE action carrying run_id alone and travels in ONE dispatch; beside any other action, or with a key that widens it, it is refused before anything is sent; it creates no content, carries no body and names no workflow, so nothing is read back here — a success run is the executor's confirmation; a run that failed at the relay's fence is exit 5 after ONE dispatch, never re-sent");
    {
      const REPO = 'objectstack-ai/objectstack';
      const RERUN = { op: 'run_rerun_failed', run_id: 39713789453 };
      const pack = (actions) => packRequest({ repo: REPO, session: SESSION, actions, requestId: 'fw-test-1' });
      const packed = pack([RERUN]);
      t('the stroke packs: one action, op and run_id alone — no workflow, event or attempt travels, those are the run\'s to answer', [packed.ok, packed.payload?.actions, Object.keys(packed.payload?.actions?.[0] ?? {})], [true, [RERUN], ['op', 'run_id']], packed.errors.join(' | '));
      const refusedFor = (actions, needle) => {
        const p = pack(actions);
        return !p.ok && p.payload === null && p.errors.some((e) => e.includes(needle));
      };
      t('⛔ alone, at the packer: beside a comment or a workflow_dispatch it is refused before anything is sent, naming the action that does not belong', [refusedFor([RERUN, { op: 'comment', issue: 1, body: 'x' }], 'actions[1] is `comment` in a stroke that carries a `run_rerun_failed`'), refusedFor([RERUN, { op: 'workflow_dispatch', workflow: 'shard-timings-refresh.yml', ref: 'main' }], 'actions[1] is `workflow_dispatch` in a stroke that carries a `run_rerun_failed`')], [true, true]);
      t('⛔ nothing widens it, at the packer: a workflow or an attempt beside run_id is refused by name before anything is sent', [refusedFor([{ ...RERUN, workflow: '.github/workflows/ci.yml' }], 'actions[0].workflow is not a key `run_rerun_failed` takes'), refusedFor([{ ...RERUN, run_attempt: 1 }], 'actions[0].run_attempt is not a key `run_rerun_failed` takes')], [true, true]);
      const pacing = strokePacing(packed.payload);
      t('derived from the table: it is no body op, no run op, no content-creating op and no annotated op, and its stroke is ONE write, never batched', [BODY_OPS.includes(RERUN.op), RUN_OPS.includes(RERUN.op), CONTENT_CREATING_OPS.includes(RERUN.op), Object.hasOwn(ANNOTATED_OPS, RERUN.op), pacing.writes, pacing.batched], [false, false, false, false, 1, false]);
      const landed = await drive({ runs: () => [RUN('completed', 'success')] }, { stroke: packed.payload });
      const sent = landed.seen.filter((s) => s.call === DISPATCH);
      const beyondTheRelayRun = landed.seen.filter((s) => s.call !== DISPATCH && s.call !== RUNS && s.call !== `GET /repos/${RELAY_REPO}/actions/runs/42`);
      t('a success run: ONE dispatch carrying the action as judged, and no read beyond the relay run\'s own — nothing read back at the target, the executor\'s read-back landed it — exit 0', [sent.length, sent[0]?.body?.client_payload?.actions, landed.state, landed.readBack?.state, landed.runs?.state, beyondTheRelayRun.map((s) => s.call), exitForResult(landed)], [1, [RERUN], 'success', 'none', 'none', [], EXIT_OK], landed.logs.join(' | '));
      const fenced = await drive({ runs: () => [RUN('completed', 'failure')] }, { stroke: packed.payload });
      t('⛔ a run that failed — the relay refused at a fence, or the re-run did not read back — is exit 5 after ONE dispatch, never re-sent and never a direct write', [fenced.state, exitForResult(fenced), fenced.seen.filter((s) => s.call === DISPATCH).length, fenced.seen.filter((s) => s.call !== DISPATCH && !s.call.startsWith('GET ')).length], ['failure', EXIT_PLATFORM_REFUSAL, 1, 0]);
    }

    // ── the dead-letter at the seat — `dead-letter.mjs`'s battery ─────────────
    await deadLetterSeatBattery({ t, battery, packRequest, drive, RUN, DISPATCH, T0, unconfirmedText, exitForResult, DEFAULT_START_MS, DEFAULT_CEILING_MS, RUN_LIST_PAGE, EXIT_UNCONFIRMED, EXIT_OK, validateMain, REPO: 'objectstack-ai/objectstack', SESSION, ACTIONS, paceWrite, TOKEN, freshPaceFile: () => join(dir, `pace-dl-${paceCase++}.jsonl`) });

    // ── held back while runners are scarce — `ci-hold.mjs`'s battery ──────────
    battery(CI_HOLD_BATTERY);
    await (await import('./ci-hold.battery.mjs')).ciHoldBattery({ t, main, packRequest, send: sendFleetWrite, exitForResult, EXIT_CI_HELD, EXIT_OK, SESSION, SESSION_ENV, TOKEN, paceFor: () => paceFor(join(dir, `pace-hold-${paceCase++}.jsonl`)), writeActions: (actions) => { const file = join(dir, 'ci-hold-actions.json'); writeFileSync(file, JSON.stringify(actions)); return file; } });

    // ── the Version Packages runs approval at the seat — `version-pr-runs.mjs`'s battery ──
    await versionPrRunsSeatBattery({ t, battery, main, packRequest, writeFileSync, join, dir, TOKEN, SESSION, SESSION_ENV, EXIT_OK, EXIT_USAGE, EXIT_PREREQUISITE });

    // ── the advisory rows at the seat ───────────────────────────────────────
    battery("the advisory rows at the seat: a report, a draft, an advisory's collaborators, its versions and its state each pack as ONE action in a stroke of its own and travel in ONE dispatch; beside another action, with a malformed id, package or versions entry, a state the relay names no move to or a key that carries content, refused before anything is sent and never echoing a value; the report and the draft create content but carry no body, so nothing is read back — by construction, said where the read-back is decided — and each one's id comes back as an advisory annotation the seat reads and hands on, as does a publish's; the id rows that never publish read nothing back; a run that failed is exit 5 after ONE dispatch, never re-sent");
    {
      const REPO = 'objectstack-ai/objectstack';
      // A made-up id: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      const MARKER = 'ADVISORY MARKER: never in a seat line';
      const REPORT = { op: 'advisory_report', summary: `${MARKER} — summary`, description: `${MARKER} — description`, severity: 'low', cwe_ids: ['CWE-79'] };
      const DRAFT = { op: 'advisory_create', summary: `${MARKER} — summary`, description: `${MARKER} — description`, packages: ['@objectstack/rest'], severity: 'low', cwe_ids: ['CWE-863'] };
      const ADD = { op: 'advisory_collaborators_add', ghsa_id: GHSA, collaborators: ['os-dev-a'] };
      const MOVE = { op: 'advisory_state', ghsa_id: GHSA, advisory_state: 'draft' };
      // The versions and the publish — a made-up package line, naming no real advisory's versions.
      const ENTRY = { package: '@objectstack/rest', vulnerable_version_range: '<= 18.2.0', patched_versions: '18.3.0' };
      const VERSIONS = { op: 'advisory_versions', ghsa_id: GHSA, versions: [ENTRY] };
      const PUBLISH = { op: 'advisory_state', ghsa_id: GHSA, advisory_state: 'published' };
      const pack = (actions) => packRequest({ repo: REPO, session: SESSION, actions, requestId: 'fw-test-1' });
      const packed = [REPORT, ADD, MOVE, DRAFT, VERSIONS, PUBLISH].map((a) => pack([a]));
      t('each row packs as ONE action carrying exactly its keys, in a stroke of its own — the versions and the publish among them', packed.map((p) => [p.ok, p.payload?.actions]), [REPORT, ADD, MOVE, DRAFT, VERSIONS, PUBLISH].map((a) => [true, [a]]), packed.flatMap((p) => p.errors).join(' | '));
      const refused = (actions) => {
        const p = pack(actions);
        return { ok: p.ok, payload: p.payload, errors: p.errors };
      };
      const cases = [
        [[REPORT, { op: 'comment', issue: 1, body: 'x' }], 'actions[1] is `comment` in a stroke that carries a `advisory_report`'],
        [[ADD, MOVE], 'in a stroke that carries a `advisory_collaborators_add`'],
        [[{ ...ADD, ghsa_id: `${GHSA}/cve` }], "actions[0].ghsa_id must be one repository advisory's id"],
        [[{ ...MOVE, advisory_state: 'withdrawn' }], 'actions[0].advisory_state must be one of'],
        [[VERSIONS, PUBLISH], 'actions[1] is `advisory_state` in a stroke that carries a `advisory_versions`'],
        [[{ ...VERSIONS, versions: [{ ...ENTRY, package: MARKER }] }], 'actions[0].versions[0].package must be an npm package name'],
        [[{ ...VERSIONS, versions: [{ ...ENTRY, patched_versions: MARKER }] }], 'actions[0].versions[0].patched_versions must be'],
        [[{ ...VERSIONS, summary: MARKER }], 'actions[0].summary is not a key `advisory_versions` takes'],
        [[{ ...REPORT, vulnerabilities: [{ package: MARKER }] }], 'actions[0].vulnerabilities is not a key `advisory_report` takes'],
        [[{ ...REPORT, severity: MARKER }], 'actions[0].severity must be one of'],
        [[DRAFT, REPORT], 'actions[1] is `advisory_report` in a stroke that carries a `advisory_create`'],
        [[{ ...DRAFT, packages: [MARKER] }], 'actions[0].packages[0] must be an npm package name'],
        [[{ ...DRAFT, vulnerabilities: [{ package: { ecosystem: 'npm', name: MARKER } }] }], 'actions[0].vulnerabilities is not a key `advisory_create` takes'],
      ];
      const judged = cases.map(([actions, needle]) => {
        const p = refused(actions);
        return [!p.ok && p.payload === null, p.errors.some((e) => e.includes(needle)), p.errors.some((e) => e.includes('ADVISORY MARKER'))];
      });
      t('⛔ refused at the packer, before anything is sent: a report beside a comment, two advisory rows together, a malformed id, a state the relay names no move to, the versions beside the publish, a versions entry whose package or patched versions are prose, a summary beside the versions, a vulnerabilities key and a severity carrying prose, a draft beside a report, a package that is prose and a draft carrying its own vulnerabilities — each named, and ⛔ no refusal echoes the marker', judged, cases.map(() => [true, true, false]));
      const reportStroke = packed[0].payload;
      const pacing = strokePacing(reportStroke);
      const draftStroke = packed[3].payload;
      t('derived from the table: the report and the draft create content but are no body op, no run op and no card annotation — an advisory annotation instead — with no read-back locator and no read-back target; the three id rows are none of these — the versions carry no prose, so create no content — and each stroke is ONE write, never batched', [['advisory_report', 'advisory_create', 'advisory_collaborators_add', 'advisory_versions', 'advisory_state'].map((op) => [CONTENT_CREATING_OPS.includes(op), BODY_OPS.includes(op), RUN_OPS.includes(op), Object.hasOwn(ANNOTATED_OPS, op), ADVISORY_ANNOTATED_OPS.includes(op), op in READ_BACK_LOCATORS]), readBackTargets(reportStroke), readBackTargets(draftStroke), pacing.writes, pacing.batched, strokePacing(draftStroke).writes, strokePacing(draftStroke).batched, strokePacing(packed[4].payload).writes, strokePacing(packed[5].payload).writes], [[[true, false, false, false, true, false], [true, false, false, false, true, false], [false, false, false, false, false, false], [false, false, false, false, false, false], [false, false, false, false, false, false]], [], [], 1, false, 1, false, 1, 1]);
      const own = readReal(SELF_PATH, 'utf8');
      const at = own.indexOf('export const READ_BACK_LOCATORS');
      t('⛔ the read-back that cannot apply is said WHERE the read-back is decided: the lines above READ_BACK_LOCATORS name advisory_report and advisory_create and why', [at > 0, own.slice(Math.max(0, at - 700), at).includes('No locator for `advisory_report`, on purpose'), own.slice(Math.max(0, at - 700), at).includes('nor for `advisory_create`')], [true, true, true]);
      // The advisory annotation: one spelling, read back exactly.
      const NOTE = relayAdvisoryAnnotationMessage({ action: 1, op: 'advisory_report', ghsaId: GHSA });
      t('the advisory annotation is one spelling the reader reads back exactly — and nothing else: a card op\'s message, an id row that never publishes, a malformed id, trailing text or null', [NOTE, parseRelayAdvisoryAnnotation(NOTE), [relayAnnotationMessage({ action: 1, op: 'issue_create', number: 9, url: `https://github.test/${REPO}/issues/9` }), relayAdvisoryAnnotationMessage({ action: 1, op: 'advisory_collaborators_add', ghsaId: GHSA }), relayAdvisoryAnnotationMessage({ action: 1, op: 'advisory_versions', ghsaId: GHSA }), relayAdvisoryAnnotationMessage({ action: 1, op: 'advisory_report', ghsaId: 'GHSA-ABCD-2345-WXYZ' }), `${NOTE} ${MARKER}`, null].map(parseRelayAdvisoryAnnotation)], [`fleet-write action=1 op=advisory_report ghsa_id=${GHSA}`, { action: 1, op: 'advisory_report', ghsaId: GHSA }, [null, null, null, null, null, null]]);
      const PUBLISH_NOTE = relayAdvisoryAnnotationMessage({ action: 1, op: 'advisory_state', ghsaId: GHSA });
      t('⭐ the publish annotation is the same spelling under advisory_state, read back exactly — and used only where the action publishes: an advisory_state row under a close or an accept is ignored, saying so', [ADVISORY_PUBLISH_OP, parseRelayAdvisoryAnnotation(PUBLISH_NOTE), [PUBLISH, MOVE, { ...MOVE, advisory_state: 'closed' }, ADD].map(advisoryPublishes), matchRunAdvisories(packed[5].payload, [parseRelayAdvisoryAnnotation(PUBLISH_NOTE)]).rows, matchRunAdvisories(packed[2].payload, [parseRelayAdvisoryAnnotation(PUBLISH_NOTE)]).ignored.map((r) => r.why)], ['advisory_state', { action: 1, op: 'advisory_state', ghsaId: GHSA }, [true, false, false, false], [{ action: 1, op: 'advisory_state', ghsaId: GHSA }], ["the stroke's action 1 is no publish, and only a publish is annotated"]]);
      t('…and a row is used only when its action is that op, one id per action — another op at the index, or two different ids, ignored', [matchRunAdvisories(reportStroke, [{ action: 1, op: 'advisory_report', ghsaId: GHSA }]).rows.length, matchRunAdvisories(packed[1].payload, [{ action: 1, op: 'advisory_report', ghsaId: GHSA }]).ignored.length, matchRunAdvisories(reportStroke, [{ action: 1, op: 'advisory_report', ghsaId: GHSA }, { action: 1, op: 'advisory_report', ghsaId: 'GHSA-wxyz-2345-abcd' }]).rows.length], [1, 1, 0]);
      const withNote = { path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_report', message: NOTE };
      const filed = await drive({ runs: () => [RUN('completed', 'success')], notes: () => ({ status: 200, json: [RUNNER_NOTICE, withNote] }) }, { stroke: reportStroke });
      const sent = filed.seen.filter((s) => s.call === DISPATCH);
      const atTarget = filed.seen.filter((s) => !s.call.includes(`/repos/${RELAY_REPO}/`));
      t('⭐ a filed report: ONE dispatch carrying it as judged, nothing read back at the target, and the run\'s advisory annotation handed on as the id to follow with — said in one line — exit 0', [sent.length, sent[0]?.body?.client_payload?.actions, filed.state, filed.readBack?.state, atTarget.length, filed.annotations?.advisories, filed.logs.some((l) => l.endsWith(`→ advisory ${GHSA} (the platform's own answer).`)) && !filed.logs.some((l) => l.includes('advisory_collaborators_add')), exitForResult(filed)], [1, [REPORT], 'success', 'none', 0, [{ action: 1, op: 'advisory_report', ghsaId: GHSA }], true, EXIT_OK], filed.logs.join(' | '));
      const unnamed = await drive({ runs: () => [RUN('completed', 'success')] }, { stroke: reportStroke });
      t('a filed report no annotation names: still exit 0 — the run confirmed it — no id handed on, and one line saying where the id is and that the report is never re-sent', [unnamed.state, unnamed.annotations?.advisories, unnamed.logs.some((l) => l.includes("action 1 advisory_report's advisory id") && l.includes('do not re-send')), exitForResult(unnamed)], ['success', [], true, EXIT_OK], unnamed.logs.join(' | '));
      const DRAFT_NOTE = relayAdvisoryAnnotationMessage({ action: 1, op: 'advisory_create', ghsaId: GHSA });
      const drafted = await drive({ runs: () => [RUN('completed', 'success')], notes: () => ({ status: 200, json: [RUNNER_NOTICE, { ...withNote, title: 'fleet-write advisory_create', message: DRAFT_NOTE }] }) }, { stroke: draftStroke });
      t('⭐ a created draft: ONE dispatch carrying it as judged, nothing read back at the target, and the run\'s advisory annotation — its own spelling, read back exactly — handed on as the id to follow with; exit 0', [DRAFT_NOTE, parseRelayAdvisoryAnnotation(DRAFT_NOTE), drafted.seen.filter((s) => s.call === DISPATCH).map((s) => s.body?.client_payload?.actions), drafted.state, drafted.readBack?.state, drafted.seen.filter((s) => !s.call.includes(`/repos/${RELAY_REPO}/`)).length, drafted.annotations?.advisories, drafted.logs.some((l) => l.endsWith(`→ advisory ${GHSA} (the platform's own answer).`)) && !drafted.logs.some((l) => l.includes('advisory_collaborators_add')), exitForResult(drafted)], [`fleet-write action=1 op=advisory_create ghsa_id=${GHSA}`, { action: 1, op: 'advisory_create', ghsaId: GHSA }, [[DRAFT]], 'success', 'none', 0, [{ action: 1, op: 'advisory_create', ghsaId: GHSA }], true, EXIT_OK], drafted.logs.join(' | '));
      const draftUnnamed = await drive({ runs: () => [RUN('completed', 'success')] }, { stroke: draftStroke });
      t('a created draft no annotation names: still exit 0, no id handed on, and one line saying to ask the maintainer and never to re-send the draft', [draftUnnamed.annotations?.advisories, draftUnnamed.logs.some((l) => l.includes("action 1 advisory_create's advisory id") && l.includes('do not re-send the draft')), exitForResult(draftUnnamed)], [[], true, EXIT_OK], draftUnnamed.logs.join(' | '));
      const idRows = [];
      for (const p of [packed[1], packed[2], packed[4]]) {
        const r = await drive({ runs: () => [RUN('completed', 'success')] }, { stroke: p.payload });
        idRows.push([r.state, r.readBack?.state, r.annotations?.state, r.seen.filter((s) => s.call === DISPATCH).length, r.seen.filter((s) => !s.call.includes(`/repos/${RELAY_REPO}/`)).length, exitForResult(r)]);
      }
      t('the three id rows that never publish — the collaborators, an accept and the versions: ONE dispatch each, no annotation read and nothing read back — the executor\'s PATCH answer landed them — exit 0', idRows, [0, 1, 2].map(() => ['success', 'none', 'none', 1, 0, EXIT_OK]));
      const published = await drive({ runs: () => [RUN('completed', 'success')], notes: () => ({ status: 200, json: [RUNNER_NOTICE, { ...withNote, title: 'fleet-write advisory_state', message: PUBLISH_NOTE }] }) }, { stroke: packed[5].payload });
      t("⭐ a publish: ONE dispatch carrying it as judged, nothing read back at the target, and the run's annotation read — the published id handed on, said in one line that names the run to record on the seat post; exit 0", [published.seen.filter((s) => s.call === DISPATCH).map((s) => s.body?.client_payload?.actions), published.state, published.readBack?.state, published.seen.filter((s) => !s.call.includes(`/repos/${RELAY_REPO}/`)).length, published.annotations?.advisories, published.logs.some((l) => l.includes(`advisory ${GHSA} PUBLISHED`) && l.includes('record run') && l.includes('seat post')), exitForResult(published)], [[[PUBLISH]], 'success', 'none', 0, [{ action: 1, op: 'advisory_state', ghsaId: GHSA }], true, EXIT_OK], published.logs.join(' | '));
      const publishUnnamed = await drive({ runs: () => [RUN('completed', 'success')] }, { stroke: packed[5].payload });
      t('a publish no annotation names: still exit 0 — the run read it back as published — no id handed on, and one line naming the run to record and never to re-send the publish', [publishUnnamed.annotations?.advisories, publishUnnamed.logs.some((l) => l.includes("action 1 advisory_state's published id") && l.includes('do not re-send the publish')), exitForResult(publishUnnamed)], [[], true, EXIT_OK], publishUnnamed.logs.join(' | '));
      const failed = [];
      for (const p of packed) {
        const r = await drive({ runs: () => [RUN('completed', 'failure')] }, { stroke: p.payload });
        failed.push([r.state, exitForResult(r), r.seen.filter((s) => s.call === DISPATCH).length, r.seen.filter((s) => s.call !== DISPATCH && !s.call.startsWith('GET ')).length]);
      }
      t('⛔ a run that failed — a fence refused it, or the answer did not show the result — is exit 5 after ONE dispatch for each row, the publish among them, never re-sent and never a direct write', failed, [0, 1, 2, 3, 4, 5].map(() => ['failure', EXIT_PLATFORM_REFUSAL, 1, 0]));
      t('⛔ no seat line of those runs carries the report\'s or the draft\'s text', [filed, unnamed, drafted, draftUnnamed].some((r) => r.logs.some((l) => l.includes('ADVISORY MARKER'))), false);
      // The CLI hands the id on in --json, beside the card annotations.
      writeFileSync(join(dir, 'advisory-report.json'), JSON.stringify([REPORT]), 'utf8');
      let nowMs = T0;
      const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
      const out = [];
      const [log, err] = [console.log, console.error];
      console.log = (l) => out.push(String(l));
      console.error = () => {};
      let code;
      try {
        code = await main(['--repo', REPO, '--actions-file', join(dir, 'advisory-report.json'), '--request-id', 'fw-test-1', '--json'], {
          env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
          send: { fetch: platform({ runs: () => [RUN('completed', 'success')], notes: () => ({ status: 200, json: [withNote] }) }, [], clock), pace: paceFor(join(dir, `pace-cli-${paceCase++}.jsonl`)), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: () => {}, ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
        });
      } finally {
        [console.log, console.error] = [log, err];
      }
      const json = out.length ? JSON.parse(out[out.length - 1]) : null;
      t('the CLI: exit 0, and --json hands the advisory id on as advisories, the card annotations empty', [code, json?.advisories, json?.annotations], [EXIT_OK, [{ action: 1, op: 'advisory_report', ghsa_id: GHSA }], []]);
    }

    // ── advisory_read at the seat ───────────────────────────────────────────
    battery("advisory_read at the seat: the key pair made in this process per read — its public half in the action, its private half a KeyObject never exported, written or printed, and a key from the file refused; no byte read-back, said where the read-back is decided; the run's notice parts read back exactly, reassembled 1..n once each and opened with that key byte for byte, end to end through the real executor; what does not open is UNVERIFIED (6) with nothing printed; the text reaches this process's stdout on --reveal alone, never stderr or --json");
    {
      const REPO = 'objectstack-ai/objectstack';
      // A made-up id: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      const MARKER = 'ADVISORY MARKER: never in a seat line';
      const { createPublicKey } = await import('node:crypto');
      const { executeFleetWrite } = await import('./execute.mjs');
      const { ADVISORY_READ_FIELDS, ADVISORY_READ_OPEN_FAILED, ADVISORY_READ_PAGES_DISAGREE, advisoryReadPage, advisoryReadPageSpans, advisoryReadParts, sealAdvisoryRead } = await import('./ops.mjs');
      const READ = { op: 'advisory_read', ghsa_id: GHSA };
      const served = {
        ghsa_id: GHSA, cve_id: null, url: `https://api.github.test/repos/${REPO}/security-advisories/${GHSA}`, html_url: `https://github.test/${REPO}/security/advisories/${GHSA}`,
        summary: `${MARKER} — the summary, 漢字 and 🎉`, description: `${MARKER} — the description\nline two, a quote " and a backslash \\`, severity: 'high', state: 'draft',
        vulnerabilities: [{ package: { ecosystem: 'npm', name: '@objectstack/rest' }, vulnerable_version_range: `< 9.9.9 ${MARKER}`, patched_versions: null, vulnerable_functions: [] }],
        cwe_ids: ['CWE-79'], credits: [{ login: 'os-dev-z', type: 'finder' }], collaborating_users: [{ login: 'os-dev-a' }], collaborating_teams: [], private_fork: null,
      };
      const picked = JSON.stringify(Object.fromEntries(ADVISORY_READ_FIELDS.filter((f) => Object.hasOwn(served, f)).map((f) => [f, served[f]])));
      // The key pair: made here, its public half in the action, its private half a KeyObject the map holds.
      const armed = armAdvisoryReads([READ, { op: 'comment', issue: 1, body: 'x' }]);
      const key = armed.keys.get(1);
      t('the key pair is made HERE, per read: the read gains a public_key the validator accepts, the private half is a KeyObject held in memory by action index, other actions and the file\'s own array are untouched', [armed.refused, Object.keys(armed.actions[0]), armed.actions[0].public_key.length, validatePayload({ request_id: 'fw-test-1', repo: REPO, session: SESSION, actions: [armed.actions[0]], dispatched_at: '2026-09-22T09:00:00.000Z' }).ok, [...armed.keys.keys()], key?.type, key?.asymmetricKeyType, armed.actions[1], Object.hasOwn(READ, 'public_key')], [[], ['op', 'ghsa_id', 'public_key'], 60, true, [1], 'private', 'x25519', { op: 'comment', issue: 1, body: 'x' }, false]);
      const twice = [armAdvisoryReads([READ]), armAdvisoryReads([READ])];
      t('⛔ a fresh pair every time: two arms of one read never share a key, and the public half sent is the private half\'s own', [twice[0].actions[0].public_key === twice[1].actions[0].public_key, createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64') === armed.actions[0].public_key], [false, true]);
      const own = readReal(SELF_PATH, 'utf8');
      const body = own.slice(0, own.indexOf('export async function selfTest'));
      t("⛔ the private key is never exported, written or printed: this file's code (above its self-test) never exports a private key, its one static fs import reads and resolves a path alone — no write exists to reach a file — and the keys travel in a Map that is no module state", [/privateKey\s*\.\s*export\s*\(/.test(body), /^import \{ readFileSync, realpathSync \} from 'node:fs';$/m.test(body), /^import [^\n]*\b(writeFileSync|appendFileSync|createWriteStream)\b[^\n]*from 'node:fs'/m.test(body), /^(?:export )?(?:const|let) [A-Za-z]*[Kk]eys? = new Map/m.test(body)], [false, true, false, false]);
      const supplied = armAdvisoryReads([{ ...READ, public_key: MARKER }]);
      const paged = armAdvisoryReads([{ ...READ, page: 2 }]);
      t('⛔ a page already in the actions file is REFUSED, never used — the door pages a read itself, each page its own stroke and key — and no key is made for it', [paged.refused.length, paged.keys.size, paged.refused[0]?.includes('actions[0].page is set in the actions file')], [1, 0, true]);
      t("⛔ a public_key already in the actions file is REFUSED, never used — a key made elsewhere means a private key kept elsewhere — and the refusal never echoes it", [supplied.refused.length, supplied.keys.size, supplied.refused[0]?.includes('actions[0].public_key is set in the actions file'), supplied.refused.some((l) => l.includes('ADVISORY MARKER'))], [1, 0, true, false]);
      // Derived from the table.
      const stroke = packRequest({ repo: REPO, session: SESSION, actions: [armed.actions[0]], requestId: 'fw-test-1' }).payload;
      t('derived from the table: advisory_read, advisory_list and dependabot_list are the ops whose answer comes back sealed — the read no body op, no run op, no content, no card or advisory annotation, no read-back locator or target, and ZERO writes in its stroke', [ADVISORY_READ_OPS, [BODY_OPS, RUN_OPS, CONTENT_CREATING_OPS, ADVISORY_ANNOTATED_OPS].map((list) => list.includes('advisory_read')), Object.hasOwn(ANNOTATED_OPS, 'advisory_read'), 'advisory_read' in READ_BACK_LOCATORS, readBackTargets(stroke), strokePacing(stroke).writes], [['advisory_read', 'advisory_list', 'dependabot_list'], [false, false, false, false], false, false, [], 0]);
      const at = own.indexOf('export const READ_BACK_LOCATORS');
      t("⛔ that advisory_read has NO byte read-back is said WHERE the read-back is decided, and in the header's account of the callers", [own.slice(Math.max(0, at - 1200), at).includes('No locator for `advisory_read`: it has NO byte read-back, because it writes nothing'), own.includes('`advisory_read` has NO byte read-back either, and needs none: it writes')], [true, true]);
      // The parts: one spelling, read back exactly.
      const full = 'A'.repeat(4000);
      const PART = relayAdvisoryReadAnnotationMessage({ action: 1, op: 'advisory_read', part: 10, of: 10, sealed: full });
      t("a part is one spelling the reader reads back exactly, inside the runner's 4,096-character cut at its longest — and nothing else: another op, part 0, a part past its count, a count past ten, a chunk outside base64url or over 4,000 characters, trailing text, a filed advisory's message and null", [PART.length <= 4096, parseRelayAdvisoryReadAnnotation(PART), ['advisory_report', 'comment'].map((op) => parseRelayAdvisoryReadAnnotation(relayAdvisoryReadAnnotationMessage({ action: 1, op, part: 1, of: 1, sealed: 'AA' }))), ['part=0/1', 'part=2/1', 'part=1/11', 'part=11/11'].map((p) => parseRelayAdvisoryReadAnnotation(`fleet-write action=1 op=advisory_read ${p} sealed=AA`)), ['AA+', 'AA=', 'A A', `${full}A`].map((sealed) => parseRelayAdvisoryReadAnnotation(relayAdvisoryReadAnnotationMessage({ action: 1, op: 'advisory_read', part: 1, of: 1, sealed }))), parseRelayAdvisoryReadAnnotation(`${relayAdvisoryReadAnnotationMessage({ action: 1, op: 'advisory_read', part: 1, of: 1, sealed: 'AA' })} x`), parseRelayAdvisoryReadAnnotation(relayAdvisoryAnnotationMessage({ action: 1, op: 'advisory_report', ghsaId: GHSA })), parseRelayAdvisoryReadAnnotation(null)], [true, { action: 1, op: 'advisory_read', part: 10, of: 10, sealed: full }, [null, null], [null, null, null, null], [null, null, null, null], null, null, null]);
      const p = (part, of, sealed, action = 1, op = 'advisory_read') => ({ action, op, part, of, sealed });
      t('reassembly: parts 1..n each EXACTLY once under one n — out of order is joined in order, a part repeated with the same text is the same part; a missing part, two texts under one number, counts that disagree or no part at all are no answer, said; another action\'s or op\'s parts are not this one\'s', [assembleAdvisoryReads(stroke, [p(2, 2, 'CD'), p(1, 2, 'AB'), p(1, 2, 'AB')]), ...[[p(1, 3, 'AB'), p(3, 3, 'EF')], [p(1, 2, 'AB'), p(1, 2, 'XY'), p(2, 2, 'CD')], [p(1, 2, 'AB'), p(2, 3, 'CD')], [], [p(1, 1, 'AB', 2), p(1, 1, 'AB', 1, 'advisory_report')]].map((parts) => assembleAdvisoryReads(stroke, parts)[0].why)], [[{ action: 1, op: 'advisory_read', sealed: 'ABCD', parts: 2, why: '' }], 'part(s) 2 of 3 are not on the run', 'two different parts carry one part number', 'its parts disagree on their count (2, 3)', 'no part of its sealed answer is on the run', 'no part of its sealed answer is on the run']);
      // ⭐ End to end: the REAL executor reads and seals, its notice lines become the run's annotations, the seat opens them.
      const PERM_A = `GET /repos/${REPO}/collaborators/os-dev-a/permission`;
      const A_GET = `GET /repos/${REPO}/security-advisories/${GHSA}`;
      const executed = async (payload, answer = { status: 200, json: served }) => {
        const lines = [];
        const answers = { [PERM_A]: { status: 200, json: { permission: 'write', role_name: 'write' } }, [A_GET]: answer };
        const r = await executeFleetWrite({ payload, sender: 'os-dev-a', token: TOKEN }, {
          fetch: async (url, init) => {
            const a = answers[`${init?.method ?? 'GET'} ${new URL(url).pathname}`] ?? { status: 404, json: { message: 'Not Found' } };
            return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999' }), json: async () => a.json };
          },
          log: (l) => lines.push(l),
        });
        // What the runner turns each notice command into: an annotation whose message is the command's data.
        const notes = lines.filter((l) => l.startsWith('::notice ')).map((l) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_read', message: l.slice(l.indexOf('::', 2) + 2) }));
        return { ...r, notes };
      };
      const relayed = await executed(stroke);
      const runOf = (notes, keys = armed.keys, extra = {}) => drive({ runs: () => [RUN('completed', 'success')], notes: () => notes, ...extra }, { stroke, keys });
      const ok = await runOf({ status: 200, json: [RUNNER_NOTICE, ...relayed.notes] });
      const sentRead = ok.seen.filter((s) => s.call === DISPATCH);
      t("⭐ END TO END — the real executor's notices opened by the key this process made: ONE dispatch carrying the armed public key, nothing read at the target, success, exit 0, and the text opened BYTE FOR BYTE the GET's fields", [relayed.exit, relayed.notes.length, sentRead.length, sentRead[0]?.body?.client_payload?.actions?.[0]?.public_key === armed.actions[0].public_key, ok.seen.filter((s) => !s.call.includes(`/repos/${RELAY_REPO}/`)).length, ok.state, exitForResult(ok), ok.reads?.map((r) => [r.state, r.parts, r.fields]), ok.reads?.[0]?.plaintext === picked, Buffer.compare(Buffer.from(ok.reads?.[0]?.plaintext ?? '', 'utf8'), Buffer.from(picked, 'utf8'))], [0, 10, 1, true, 0, 'success', EXIT_OK, [['opened', 10, [...ADVISORY_READ_FIELDS.filter((f) => Object.hasOwn(served, f))]]], true, 0]);
      t('⛔ …and the seat\'s lines say the counts and the field names, and that --reveal prints the text — never the marker, never the id', [ok.logs.some((l) => /action 1 advisory_read's sealed answer in 10 part\(s\) — opened with this process's one-time key: \d+ byte\(s\), fields ghsa_id, cve_id, state/.test(l) && l.includes('pass --reveal')), ok.logs.some((l) => l.includes('ADVISORY MARKER') || l.includes(GHSA))], [true, false]);
      // ⛔ What does not open is UNVERIFIED, exit 6, and prints nothing of it.
      const stranger = armAdvisoryReads([READ]);
      const otherSeal = await executed(packRequest({ repo: REPO, session: SESSION, actions: stranger.actions, requestId: 'fw-test-1' }).payload);
      const tampered = relayed.notes.map((n) => ({ ...n, message: n.message.replace(/sealed=(.)/, (m, c) => `sealed=${c === 'A' ? 'B' : 'A'}`) }));
      const big = await executed(stroke, { status: 200, json: { ...served, description: `${MARKER} ${'y'.repeat(9_000)}` } });
      const unread = [
        await runOf({ status: 200, json: relayed.notes }, new Map()),
        await runOf({ status: 200, json: [RUNNER_NOTICE] }),
        await runOf({ status: 200, json: big.notes.slice(1) }),
        await runOf({ status: 200, json: tampered }),
        await runOf({ status: 200, json: otherSeal.notes }),
        await runOf({ status: 500, json: { message: 'down' } }),
      ];
      t('⛔ UNVERIFIED, exit 6, plaintext null and nothing of it printed: no key in this process (a re-run elsewhere cannot open it), no part on the run, a part missing, a part tampered with, parts sealed to another seat\'s key, and annotations that cannot be read', [big.notes.length > 1, unread.map((r) => [r.state, exitForResult(r), r.reads?.[0]?.state, r.reads?.[0]?.plaintext ?? null, r.logs.some((l) => l.includes('ADVISORY MARKER') || l.includes(GHSA))])], [true, unread.map(() => ['unverified', EXIT_UNCONFIRMED, 'unverified', null, false])]);
      t("…each saying why: no key, no part, the part missing, and the one sentence for an answer that does not open", [unread[0].reads[0].why.startsWith('this process holds no key for it'), unread[1].reads[0].why, unread[2].reads[0].why.startsWith('part(s) 1 of '), unread[3].reads[0].why, unread[4].reads[0].why, unread[5].reads[0].why], [true, 'no part of its sealed answer is on the run', true, ADVISORY_READ_OPEN_FAILED, ADVISORY_READ_OPEN_FAILED, 'no part of its sealed answer is on the run']);
      const refusedRun = await drive({ runs: () => [RUN('completed', 'failure')] }, { stroke, keys: armed.keys });
      t('⛔ a run that failed — a fence refused the read, the seal failed or did not fit — is exit 5 after ONE dispatch, nothing opened; a read writes nothing, so a fresh key may send it again', [refusedRun.state, exitForResult(refusedRun), refusedRun.seen.filter((s) => s.call === DISPATCH).length, refusedRun.reads ?? null], ['failure', EXIT_PLATFORM_REFUSAL, 1, null]);
      // The CLI: the plaintext on stdout, and only with --reveal.
      writeFileSync(join(dir, 'advisory-read.json'), JSON.stringify([READ]), 'utf8');
      writeFileSync(join(dir, 'advisory-read-keyed.json'), JSON.stringify([{ ...READ, public_key: MARKER }]), 'utf8');
      const cli = async (args, { answerOf = () => picked, runOf = () => RUN('completed', 'success') } = {}) => {
        let nowMs = T0;
        const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
        const seen = [];
        const latest = () => seen.filter((s) => s.call === DISPATCH).at(-1)?.body?.client_payload;
        // The run's notices as the executor would emit them: the page the action asks for, of the answer the case
        // serves for that stroke, sealed to whatever key the CLI made and dispatched — the run named by its request id.
        const runs = () => {
          const sent = latest();
          return sent ? [{ ...runOf(sent), display_title: `fleet-write ${sent.request_id}` }] : [];
        };
        const notes = () => {
          const sent = latest();
          const action = sent?.actions?.[0];
          if (!action?.public_key) return { status: 200, json: [] };
          const sealed = sealAdvisoryRead({ plaintext: advisoryReadPage(answerOf(sent), action.page ?? 1), publicKey: action.public_key, aad: advisoryReadAad({ requestId: sent.request_id, action: 1, ghsaId: action.ghsa_id }) });
          const parts = advisoryReadParts(sealed);
          return { status: 200, json: parts.map((chunk, k) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_read', message: relayAdvisoryReadAnnotationMessage({ action: 1, op: 'advisory_read', part: k + 1, of: parts.length, sealed: chunk }) })) };
        };
        const out = [];
        const errs = [];
        const [log, err] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = (l) => errs.push(String(l));
        let code;
        try {
          code = await main(args, {
            env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
            send: { fetch: platform({ runs, notes }, seen, clock), pace: paceFor(join(dir, `pace-cli-${paceCase++}.jsonl`)), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: (l) => errs.push(String(l)), ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
          });
        } finally {
          [console.log, console.error] = [log, err];
        }
        return { code, out, errs, seen };
      };
      const base = ['--repo', REPO, '--actions-file', join(dir, 'advisory-read.json'), '--request-id', 'fw-test-1'];
      const quiet = await cli([...base, '--json']);
      const quietJson = quiet.out.length ? JSON.parse(quiet.out[quiet.out.length - 1]) : null;
      t('⛔ the CLI without --reveal: exit 0, stdout ONE --json line whose advisory_reads carry the state, counts and field names alone — the text printed NOWHERE, stdout or stderr', [quiet.code, quiet.out.length, quietJson?.advisory_reads?.map((r) => [r.action, r.op, r.state, r.bytes === Buffer.byteLength(picked, 'utf8'), r.parts, r.pages, r.requests, r.why]), [...quiet.out, ...quiet.errs].some((l) => l.includes('ADVISORY MARKER'))], [EXIT_OK, 1, [[1, 'advisory_read', 'opened', true, 10, 1, ['fw-test-1'], null]], false]);
      const loud = await cli([...base, '--reveal']);
      t('⭐ the CLI with --reveal: exit 0, and the opened text is THIS process\'s stdout, byte for byte the GET\'s fields — and still never a stderr line', [loud.code, loud.out, loud.errs.some((l) => l.includes('ADVISORY MARKER'))], [EXIT_OK, [picked], false]);
      const loudJson = await cli([...base, '--reveal', '--json']);
      t('…with --json beside it, the text is its own stdout line and the --json line still carries none of it', [loudJson.code, loudJson.out.length, loudJson.out[0] === picked, loudJson.out[1]?.includes('ADVISORY MARKER'), JSON.parse(loudJson.out[1] ?? '{}').advisory_reads?.[0]?.state], [EXIT_OK, 2, true, false, 'opened']);
      const keyed = await cli(['--repo', REPO, '--actions-file', join(dir, 'advisory-read-keyed.json'), '--request-id', 'fw-test-1']);
      writeFileSync(join(dir, 'comment-reveal.json'), JSON.stringify([{ op: 'comment', issue: 19701, body: 'x' }]), 'utf8');
      const misplaced = await cli(['--repo', REPO, '--actions-file', join(dir, 'comment-reveal.json'), '--request-id', 'fw-test-1', '--reveal']);
      t('⛔ refused before anything is sent, exit 2: a public_key in the actions file (never echoed), and --reveal on a stroke carrying no advisory_read', [keyed.code, keyed.seen.length, keyed.errs.some((l) => l.includes('ADVISORY MARKER')), misplaced.code, misplaced.seen.length], [EXIT_USAGE, 0, false, EXIT_USAGE, 0]);
      // ⭐ One page a stroke, end to end at the CLI: an answer over 29,939 bytes is read whole, page by page.
      const longServed = { ...served, description: `${MARKER} 漢字 and 🎉 ${'a paged description, past one page of the channel — é\n'.repeat(1_400)}` };
      const longPicked = JSON.stringify(Object.fromEntries(ADVISORY_READ_FIELDS.filter((f) => Object.hasOwn(longServed, f)).map((f) => [f, longServed[f]])));
      const pagesOf = advisoryReadPageSpans(longPicked).length;
      const whole = await cli(['--repo', REPO, '--actions-file', join(dir, 'advisory-read.json'), '--reveal', '--json'], { answerOf: () => longPicked });
      const wholeJson = JSON.parse(whole.out.at(-1) ?? '{}');
      const strokes = whole.seen.filter((s) => s.call === DISPATCH).map((s) => s.body.client_payload);
      t("⭐ a read of MORE than 29,939 bytes lands WHOLE and opens BYTE-IDENTICAL: exit 0, one stroke per page — each its own request id and its own fresh key, page 1 unnamed then 2..n — and --reveal prints the joined answer, byte for byte, as ONE stdout line", [Buffer.byteLength(longPicked, 'utf8') > 29_939, pagesOf, whole.code, strokes.map((x) => x.actions[0].page ?? 1), new Set(strokes.map((x) => x.request_id)).size, new Set(strokes.map((x) => x.actions[0].public_key)).size, whole.out[0] === longPicked, Buffer.compare(Buffer.from(whole.out[0] ?? '', 'utf8'), Buffer.from(longPicked, 'utf8'))], [true, 3, EXIT_OK, [1, 2, 3], 3, 3, true, 0]);
      t("…its --json line names the pages, the parts summed and every stroke's request id — and carries none of the text; the seat's stderr says each page's stroke, never the marker or the id", [wholeJson.advisory_reads?.map((r) => [r.state, r.pages, r.parts, r.requests]), whole.out.at(-1)?.includes('ADVISORY MARKER'), whole.errs.filter((l) => /advisory_read — page \d of 3, its own stroke/.test(l)).length, whole.errs.some((l) => l.includes('ADVISORY MARKER') || l.includes(GHSA))], [[['opened', 3, 30, strokes.map((x) => x.request_id)]], false, 2, false]);
      const changed = await cli(['--repo', REPO, '--actions-file', join(dir, 'advisory-read.json'), '--reveal'], { answerOf: (sent) => ((sent.actions[0].page ?? 1) === 3 ? `${longPicked} ` : longPicked) });
      t('⛔ an advisory that changed between its pages is UNVERIFIED, exit 6, nothing printed — the pages disagree on the answer they cut', [changed.code, changed.out, changed.errs.some((l) => l.includes(ADVISORY_READ_PAGES_DISAGREE)), changed.errs.some((l) => l.includes('ADVISORY MARKER'))], [EXIT_UNCONFIRMED, [], true, false]);
      const failedPage = await cli(['--repo', REPO, '--actions-file', join(dir, 'advisory-read.json'), '--reveal'], { answerOf: () => longPicked, runOf: (sent) => RUN('completed', (sent.actions[0].page ?? 1) === 2 ? 'failure' : 'success') });
      t("⛔ a page whose run failed stops the read: exit 5 after that page's stroke, no later page sent, and nothing printed", [failedPage.code, failedPage.seen.filter((s) => s.call === DISPATCH).length, failedPage.out, failedPage.errs.some((l) => l.includes('ADVISORY MARKER'))], [EXIT_PLATFORM_REFUSAL, 2, [], false]);
    }

    // ── advisory_list at the seat ───────────────────────────────────────────
    battery("advisory_list at the seat: derived from the table into the sealed-read path, so its key pair is made here and a key from the file refused, with no byte read-back, said where the read-back is decided; the real executor's ten notice parts read back, reassembled and opened under the listing's own associated data — never a read's — byte for byte on the padded plaintext; what does not open is UNVERIFIED (6) with nothing printed; --reveal alone prints it, its pad trimmed for that op's display alone, never on stderr or --json");
    {
      const REPO = 'objectstack-ai/objectstack';
      const MARKER = 'ADVISORY MARKER: never in a seat line';
      const { executeFleetWrite } = await import('./execute.mjs');
      const { ADVISORY_LIST_PADDED_BYTES, ADVISORY_LIST_STATES, ADVISORY_READ_OPEN_FAILED, advisoryListPagePath, advisoryListPadded, advisoryListPlaintext, advisoryReadParts, sealAdvisoryRead } = await import('./ops.mjs');
      const LIST = { op: 'advisory_list' };
      // Made-up ids: the fixture names no real advisory.
      const idOf = (k) => `GHSA-${k.toString(36).padStart(4, '0')}-2345-wxyz`;
      const item = (k, state) => ({ ghsa_id: idOf(k), state, severity: 'low', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z', summary: MARKER, description: MARKER, vulnerabilities: [{ package: { ecosystem: 'npm', name: MARKER } }] });
      const pages = { triage: [item(1, 'triage')], draft: [item(2, 'draft'), item(3, 'draft')], closed: [] };
      const listed = advisoryListPlaintext([...pages.triage, ...pages.draft]);
      const armed = armAdvisoryReads([LIST]);
      t("the key pair is made HERE for a listing too — derived from the table, because the row requires a public_key: the listing gains a key the validator accepts, the private half a KeyObject in the map; a key from the file is refused", [ADVISORY_READ_OPS.includes('advisory_list'), Object.keys(armed.actions[0]), validatePayload({ request_id: 'fw-test-1', repo: REPO, session: SESSION, actions: armed.actions, dispatched_at: '2026-09-22T09:00:00.000Z' }).ok, [...armed.keys.keys()], armed.keys.get(1)?.asymmetricKeyType, armAdvisoryReads([{ ...LIST, public_key: MARKER }]).refused.length], [true, ['op', 'public_key'], true, [1], 'x25519', 1]);
      const stroke = packRequest({ repo: REPO, session: SESSION, actions: armed.actions, requestId: 'fw-test-1' }).payload;
      const own = readReal(SELF_PATH, 'utf8');
      const at = own.indexOf('export const READ_BACK_LOCATORS');
      t("no body op, no run op, no content, no annotation, no locator or read-back target, ZERO writes — and that it has no byte read-back is said WHERE the read-back is decided and in the header's account of the callers", [[BODY_OPS, RUN_OPS, CONTENT_CREATING_OPS, ADVISORY_ANNOTATED_OPS].map((l) => l.includes('advisory_list')), Object.hasOwn(ANNOTATED_OPS, 'advisory_list'), 'advisory_list' in READ_BACK_LOCATORS, readBackTargets(stroke), strokePacing(stroke).writes, own.slice(Math.max(0, at - 1400), at).includes('Nor for `advisory_list`, the same shape: it writes nothing'), own.includes('`advisory_list` is the same path end to end')], [[false, false, false, false], false, false, [], 0, true, true]);
      t("a listing's part is the read's one spelling under its own op, read back exactly — and the reader takes no op the table does not derive", [parseRelayAdvisoryReadAnnotation(relayAdvisoryReadAnnotationMessage({ action: 1, op: 'advisory_list', part: 3, of: 10, sealed: 'AA' })), parseRelayAdvisoryReadAnnotation(relayAdvisoryReadAnnotationMessage({ action: 1, op: 'advisory_lists', part: 1, of: 1, sealed: 'AA' }))], [{ action: 1, op: 'advisory_list', part: 3, of: 10, sealed: 'AA' }, null]);
      // ⭐ End to end: the REAL executor walks, projects, pads and seals; its notices become the run's annotations.
      const PERM_A = `GET /repos/${REPO}/collaborators/os-dev-a/permission`;
      const executed = async (payload) => {
        const lines = [];
        const answers = { [PERM_A]: { status: 200, json: { permission: 'write', role_name: 'write' } }, ...Object.fromEntries(ADVISORY_LIST_STATES.map((st) => [`GET ${advisoryListPagePath(REPO, st)}`, { status: 200, json: pages[st] }])) };
        const r = await executeFleetWrite({ payload, sender: 'os-dev-a', token: TOKEN }, {
          fetch: async (url, init) => {
            const u = new URL(url);
            const a = answers[`${init?.method ?? 'GET'} ${u.pathname}${u.search}`] ?? { status: 404, json: { message: 'Not Found' } };
            return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999' }), json: async () => a.json };
          },
          log: (l) => lines.push(l),
        });
        const notes = lines.filter((l) => l.startsWith('::notice ')).map((l) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_list', message: l.slice(l.indexOf('::', 2) + 2) }));
        return { ...r, notes };
      };
      const relayed = await executed(stroke);
      const runOf = (notes, keys = armed.keys) => drive({ runs: () => [RUN('completed', 'success')], notes: () => notes }, { stroke, keys });
      const ok = await runOf({ status: 200, json: [RUNNER_NOTICE, ...relayed.notes] });
      const padded = advisoryListPadded(listed);
      t("⭐ END TO END — the real executor's ten parts opened by the key this process made: success, exit 0, the plaintext BYTE FOR BYTE the padded listing, its fields count and advisories, and no marker in it", [relayed.exit, relayed.notes.length, ok.state, exitForResult(ok), ok.reads?.map((r) => [r.action, r.op, r.state, r.parts, r.bytes, r.fields]), ok.reads?.[0]?.plaintext === padded, ok.reads?.[0]?.plaintext.includes('ADVISORY MARKER')], [EXIT_OK, 10, 'success', EXIT_OK, [[1, 'advisory_list', 'opened', 10, ADVISORY_LIST_PADDED_BYTES, ['count', 'advisories']]], true, false]);
      t('⛔ …and the seat\'s lines say the counts and the field names — never the marker, never a listed id', [ok.logs.some((l) => l.includes("action 1 advisory_list's sealed answer in 10 part(s)") && l.includes('fields count, advisories')), ok.logs.some((l) => l.includes('ADVISORY MARKER') || [1, 2, 3].some((k) => l.includes(idOf(k))))], [true, false]);
      // ⛔ The listing's own associated data — never a read's.
      const asRead = (() => {
        const sealed = sealAdvisoryRead({ plaintext: padded, publicKey: armed.actions[0].public_key, aad: advisoryReadAad({ requestId: 'fw-test-1', action: 1 }) });
        return advisoryReadParts(sealed).map((chunk, k) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_list', message: relayAdvisoryReadAnnotationMessage({ action: 1, op: 'advisory_list', part: k + 1, of: 10, sealed: chunk }) }));
      })();
      const stranger = armAdvisoryReads([LIST]);
      const otherSeal = await executed(packRequest({ repo: REPO, session: SESSION, actions: stranger.actions, requestId: 'fw-test-1' }).payload);
      const tampered = relayed.notes.map((n, k) => (k === 4 ? { ...n, message: n.message.replace(/sealed=(.)/, (m, c) => `sealed=${c === 'A' ? 'B' : 'A'}`) } : n));
      const unread = [await runOf({ status: 200, json: asRead }), await runOf({ status: 200, json: tampered }), await runOf({ status: 200, json: otherSeal.notes }), await runOf({ status: 200, json: relayed.notes }, new Map()), await runOf({ status: 200, json: relayed.notes.slice(1) })];
      t("⛔ UNVERIFIED, exit 6, nothing printed: the padded listing sealed under a READ's associated data, a part tampered with, parts sealed to another seat's key, no key in this process, and a part missing", unread.map((r) => [r.state, exitForResult(r), r.reads?.[0]?.state, r.reads?.[0]?.plaintext ?? null, r.logs.some((l) => l.includes('ADVISORY MARKER'))]), unread.map(() => ['unverified', EXIT_UNCONFIRMED, 'unverified', null, false]));
      t('…the first three with the one sentence an answer that does not open earns', unread.slice(0, 3).map((r) => r.reads[0].why), [ADVISORY_READ_OPEN_FAILED, ADVISORY_READ_OPEN_FAILED, ADVISORY_READ_OPEN_FAILED]);
      // The CLI: --reveal alone prints it, the pad trimmed for this op's display alone.
      writeFileSync(join(dir, 'advisory-list.json'), JSON.stringify([LIST]), 'utf8');
      const cli = async (args) => {
        let nowMs = T0;
        const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
        const seen = [];
        const notes = () => {
          const sent = seen.find((s) => s.call === DISPATCH)?.body?.client_payload;
          const action = sent?.actions?.[0];
          if (!action?.public_key) return { status: 200, json: [] };
          const sealed = sealAdvisoryRead({ plaintext: padded, publicKey: action.public_key, aad: advisorySealAad({ requestId: sent.request_id, action: 1, op: 'advisory_list' }) });
          return { status: 200, json: advisoryReadParts(sealed).map((chunk, k) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_list', message: relayAdvisoryReadAnnotationMessage({ action: 1, op: 'advisory_list', part: k + 1, of: 10, sealed: chunk }) })) };
        };
        const out = [];
        const errs = [];
        const [log, err] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = (l) => errs.push(String(l));
        let code;
        try {
          code = await main(args, {
            env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
            send: { fetch: platform({ runs: () => [RUN('completed', 'success')], notes }, seen, clock), pace: paceFor(join(dir, `pace-cli-${paceCase++}.jsonl`)), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: (l) => errs.push(String(l)), ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
          });
        } finally {
          [console.log, console.error] = [log, err];
        }
        return { code, out, errs, seen };
      };
      const base = ['--repo', REPO, '--actions-file', join(dir, 'advisory-list.json'), '--request-id', 'fw-test-1'];
      const quiet = await cli([...base, '--json']);
      const quietJson = quiet.out.length ? JSON.parse(quiet.out[quiet.out.length - 1]) : null;
      t('⛔ the CLI without --reveal: exit 0, ONE --json line whose advisory_reads carry the op, the state, the padded byte count, ten parts and the field names alone — no listed id anywhere, stdout or stderr', [quiet.code, quiet.out.length, quietJson?.advisory_reads?.map((r) => [r.op, r.state, r.bytes, r.parts, r.fields]), [...quiet.out, ...quiet.errs].some((l) => [1, 2, 3].some((k) => l.includes(idOf(k))))], [EXIT_OK, 1, [['advisory_list', 'opened', ADVISORY_LIST_PADDED_BYTES, 10, ['count', 'advisories']]], false]);
      const loud = await cli([...base, '--reveal']);
      t("⭐ the CLI with --reveal: THIS process's stdout is the listing's JSON with its pad trimmed — exactly the projected listing, not one trailing space — and never a stderr line", [loud.code, loud.out, advisoryListDisplay(padded) === listed, loud.errs.some((l) => l.includes(idOf(2)))], [EXIT_OK, [listed], true, false]);
    }

    // ── dependabot_list at the seat ─────────────────────────────────────────
    battery("dependabot_list at the seat: derived from the table into the sealed-read path, so its key pair is made here and a key from the file refused, with no byte read-back, said where the read-back is decided; the real executor's ten notice parts read back, reassembled and opened under the listing's own associated data — never the advisory listing's — byte for byte on the padded plaintext; what does not open is UNVERIFIED (6) with nothing printed; --reveal alone prints it, its pad trimmed, never on stderr or --json");
    {
      const REPO = 'objectstack-ai/objectstack';
      const MARKER = 'DEPENDABOT MARKER: never in a seat line';
      const { executeFleetWrite } = await import('./execute.mjs');
      const { ADVISORY_READ_OPEN_FAILED, advisoryListPadded, advisoryReadParts, sealAdvisoryRead } = await import('./ops.mjs');
      const { DEPENDABOT_LIST_PADDED_BYTES, dependabotListPagePath, dependabotListPlaintext } = await import('./dependabot.mjs');
      const DL = { op: 'dependabot_list' };
      // Made-up alerts: an eight-digit number, a package and a GHSA id of their own, naming nothing real.
      const pkgOf = (k) => `seat-marker-pkg-${k}`;
      const alert = (k) => ({
        number: 81370000 + k, state: 'open', html_url: MARKER,
        dependency: { package: { ecosystem: 'npm', name: pkgOf(k) }, manifest_path: 'pnpm-lock.yaml', scope: 'runtime' },
        security_advisory: { ghsa_id: `GHSA-${k.toString(36).padStart(4, '0')}-2345-wxyz`, summary: MARKER, description: MARKER },
        security_vulnerability: { severity: 'medium', vulnerable_version_range: '< 2.0.0', first_patched_version: { identifier: '2.0.0' } },
      });
      const listedAlerts = [alert(1), alert(2), alert(3)];
      const listed = dependabotListPlaintext(listedAlerts);
      const padded = advisoryListPadded(listed);
      const armed = armAdvisoryReads([DL]);
      t('the key pair is made HERE for a Dependabot listing too — derived from the table, because the row requires a public_key: the listing gains a key the validator accepts, the private half a KeyObject in the map; a key from the file is refused', [ADVISORY_READ_OPS.includes('dependabot_list'), Object.keys(armed.actions[0]), validatePayload({ request_id: 'fw-test-1', repo: REPO, session: SESSION, actions: armed.actions, dispatched_at: '2026-09-22T09:00:00.000Z' }).ok, [...armed.keys.keys()], armed.keys.get(1)?.asymmetricKeyType, armAdvisoryReads([{ ...DL, public_key: MARKER }]).refused.length], [true, ['op', 'public_key'], true, [1], 'x25519', 1]);
      const stroke = packRequest({ repo: REPO, session: SESSION, actions: armed.actions, requestId: 'fw-test-1' }).payload;
      const own = readReal(SELF_PATH, 'utf8');
      const at = own.indexOf('export const READ_BACK_LOCATORS');
      t("no body op, no run op, no content, no annotation, no locator or read-back target, ZERO writes — and that it has no byte read-back is said WHERE the read-back is decided and in the header's account of the callers", [[BODY_OPS, RUN_OPS, CONTENT_CREATING_OPS, ADVISORY_ANNOTATED_OPS].map((l) => l.includes('dependabot_list')), Object.hasOwn(ANNOTATED_OPS, 'dependabot_list'), 'dependabot_list' in READ_BACK_LOCATORS, readBackTargets(stroke), strokePacing(stroke).writes, own.slice(Math.max(0, at - 1400), at).includes('Nor for `dependabot_list`, the same shape again: it writes nothing'), own.includes('`dependabot_list` is the same path again')], [[false, false, false, false], false, false, [], 0, true, true]);
      t("its part is the read's one spelling under its own op, read back exactly", parseRelayAdvisoryReadAnnotation(relayAdvisoryReadAnnotationMessage({ action: 1, op: 'dependabot_list', part: 7, of: 10, sealed: 'AA' })), { action: 1, op: 'dependabot_list', part: 7, of: 10, sealed: 'AA' });
      // ⭐ End to end: the REAL executor walks, projects, pads and seals; its notices become the run's annotations.
      const PERM_A = `GET /repos/${REPO}/collaborators/os-dev-a/permission`;
      const executed = async (payload) => {
        const lines = [];
        const answers = { [PERM_A]: { status: 200, json: { permission: 'write', role_name: 'write' } }, [`GET ${dependabotListPagePath(REPO)}`]: { status: 200, json: listedAlerts } };
        const r = await executeFleetWrite({ payload, sender: 'os-dev-a', token: TOKEN }, {
          fetch: async (url, init) => {
            const u = new URL(url);
            const a = answers[`${init?.method ?? 'GET'} ${u.pathname}${u.search}`] ?? { status: 404, json: { message: 'Not Found' } };
            return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999' }), json: async () => a.json };
          },
          log: (l) => lines.push(l),
        });
        const notes = lines.filter((l) => l.startsWith('::notice ')).map((l) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write dependabot_list', message: l.slice(l.indexOf('::', 2) + 2) }));
        return { ...r, notes, lines };
      };
      const relayed = await executed(stroke);
      const runOf = (notes, keys = armed.keys) => drive({ runs: () => [RUN('completed', 'success')], notes: () => notes }, { stroke, keys });
      const ok = await runOf({ status: 200, json: [RUNNER_NOTICE, ...relayed.notes] });
      const leaky = (l) => l.includes('DEPENDABOT MARKER') || l.includes('seat-marker-pkg-') || l.includes('8137000');
      t("⭐ END TO END — the real executor's ten parts opened by the key this process made: success, exit 0, the plaintext BYTE FOR BYTE the padded listing, its fields count and alerts, and no marker in it", [relayed.exit, relayed.notes.length, ok.state, exitForResult(ok), ok.reads?.map((r) => [r.action, r.op, r.state, r.parts, r.bytes, r.fields]), ok.reads?.[0]?.plaintext === padded, ok.reads?.[0]?.plaintext.includes('DEPENDABOT MARKER')], [EXIT_OK, 10, 'success', EXIT_OK, [[1, 'dependabot_list', 'opened', 10, DEPENDABOT_LIST_PADDED_BYTES, ['count', 'alerts']]], true, false]);
      t("⛔ …and no line either side prints an alert field: the relay's job log and the seat's lines say the counts and the field names — never the marker, a package or an alert number", [ok.logs.some((l) => l.includes("action 1 dependabot_list's sealed answer in 10 part(s)") && l.includes('fields count, alerts')), [...ok.logs, ...relayed.lines.filter((l) => !l.startsWith('::notice '))].some(leaky)], [true, false]);
      // ⛔ Its own associated data — never the advisory listing's.
      const asAdvisoryList = (() => {
        const sealed = sealAdvisoryRead({ plaintext: padded, publicKey: armed.actions[0].public_key, aad: advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_list' }) });
        return advisoryReadParts(sealed).map((chunk, k) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write dependabot_list', message: relayAdvisoryReadAnnotationMessage({ action: 1, op: 'dependabot_list', part: k + 1, of: 10, sealed: chunk }) }));
      })();
      const stranger = armAdvisoryReads([DL]);
      const otherSeal = await executed(packRequest({ repo: REPO, session: SESSION, actions: stranger.actions, requestId: 'fw-test-1' }).payload);
      const tampered = relayed.notes.map((n, k) => (k === 6 ? { ...n, message: n.message.replace(/sealed=(.)/, (m, c) => `sealed=${c === 'A' ? 'B' : 'A'}`) } : n));
      const unread = [await runOf({ status: 200, json: asAdvisoryList }), await runOf({ status: 200, json: tampered }), await runOf({ status: 200, json: otherSeal.notes }), await runOf({ status: 200, json: relayed.notes }, new Map()), await runOf({ status: 200, json: relayed.notes.slice(1) })];
      t("⛔ UNVERIFIED, exit 6, nothing printed: the listing sealed under the ADVISORY listing's associated data, a part tampered with, parts sealed to another seat's key, no key in this process, and a part missing — the first three with the one sentence an answer that does not open earns", [unread.map((r) => [r.state, exitForResult(r), r.reads?.[0]?.state, r.reads?.[0]?.plaintext ?? null, r.logs.some(leaky)]), unread.slice(0, 3).map((r) => r.reads[0].why)], [unread.map(() => ['unverified', EXIT_UNCONFIRMED, 'unverified', null, false]), [ADVISORY_READ_OPEN_FAILED, ADVISORY_READ_OPEN_FAILED, ADVISORY_READ_OPEN_FAILED]]);
      // The CLI: --reveal alone prints it, the pad trimmed.
      writeFileSync(join(dir, 'dependabot-list.json'), JSON.stringify([DL]), 'utf8');
      const cli = async (args) => {
        let nowMs = T0;
        const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
        const seen = [];
        const notes = () => {
          const sent = seen.find((x) => x.call === DISPATCH)?.body?.client_payload;
          const action = sent?.actions?.[0];
          if (!action?.public_key) return { status: 200, json: [] };
          const sealed = sealAdvisoryRead({ plaintext: padded, publicKey: action.public_key, aad: advisorySealAad({ requestId: sent.request_id, action: 1, op: 'dependabot_list' }) });
          return { status: 200, json: advisoryReadParts(sealed).map((chunk, k) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write dependabot_list', message: relayAdvisoryReadAnnotationMessage({ action: 1, op: 'dependabot_list', part: k + 1, of: 10, sealed: chunk }) })) };
        };
        const out = [];
        const errs = [];
        const [log, err] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = (l) => errs.push(String(l));
        let code;
        try {
          code = await main(args, {
            env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
            send: { fetch: platform({ runs: () => [RUN('completed', 'success')], notes }, seen, clock), pace: paceFor(join(dir, `pace-cli-${paceCase++}.jsonl`)), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: (l) => errs.push(String(l)), ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
          });
        } finally {
          [console.log, console.error] = [log, err];
        }
        return { code, out, errs, seen };
      };
      const base = ['--repo', REPO, '--actions-file', join(dir, 'dependabot-list.json'), '--request-id', 'fw-test-1'];
      const quiet = await cli([...base, '--json']);
      const quietJson = quiet.out.length ? JSON.parse(quiet.out[quiet.out.length - 1]) : null;
      t('⛔ the CLI without --reveal: exit 0, ONE --json line whose advisory_reads carry the op, the state, the padded byte count, ten parts and the field names alone — no alert field anywhere, stdout or stderr', [quiet.code, quiet.out.length, quietJson?.advisory_reads?.map((r) => [r.op, r.state, r.bytes, r.parts, r.fields]), [...quiet.out, ...quiet.errs].some(leaky)], [EXIT_OK, 1, [['dependabot_list', 'opened', DEPENDABOT_LIST_PADDED_BYTES, 10, ['count', 'alerts']]], false]);
      const loud = await cli([...base, '--reveal']);
      t("⭐ the CLI with --reveal: THIS process's stdout is the listing's JSON with its pad trimmed — exactly the projected listing, not one trailing space — and never a stderr line", [loud.code, loud.out, loud.errs.some(leaky)], [EXIT_OK, [listed], false]);
    }

    // ── advisory_note at the seat ───────────────────────────────────────────
    battery("advisory_note at the seat: the note read from the file note_file names, composed under the seat's signature line and this door's own stamp, judged, then sealed HERE with a one-time digest key to the relay's committed half under the stroke's request id — the payload carrying the seal alone; a seal from the file, a file inside any git repository, and a missing, unreadable or unjudged one refused and a null committed half a prerequisite, all before anything is sent; the run's ONE notice confirmed against the byte count and keyed digest only this process holds, anything else UNVERIFIED, exit 6 — and no byte of the note on any line the seat prints");
    {
      const REPO = 'objectstack-ai/objectstack';
      // A made-up id: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      const MARKER = 'NOTE MARKER: the private analysis, never in a seat line';
      const SIG = `domain:security#2 · os-dev-a · ${SESSION}`;
      const { generateKeyPairSync, createHmac } = await import('node:crypto');
      const { executeFleetWrite } = await import('./execute.mjs');
      const { advisoryNoteDescription, openAdvisoryNote, ADVISORY_NOTE_OPEN_FAILED } = await import('./ops.mjs');
      const k = generateKeyPairSync('x25519');
      const RELAY = { privateKey: k.privateKey, text: k.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), spki: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
      const NOW = Date.UTC(2026, 10, 12, 4, 0, 0, 789);
      const STAMP = '2026-11-12T04:00:00Z';
      const FILE_TEXT = `${SIG}  \n\n\n${MARKER}\nline two — 漢字 and 🎉, a quote " and a backslash \\  \n\n`;
      const SECTION = `${SIG}\n${STAMP}\n\n${MARKER}\nline two — 漢字 and 🎉, a quote " and a backslash \\`;
      const noteFile = join(dir, 'advisory-note.md');
      writeFileSync(noteFile, FILE_TEXT, 'utf8');
      const NOTE = { op: 'advisory_note', ghsa_id: GHSA, note_file: noteFile };
      const digestKeys = [];
      const keyed = () => {
        const key = Buffer.alloc(32, 3 + digestKeys.length);
        digestKeys.push(Buffer.from(key));
        return key;
      };
      const arm = (actions, extra = {}) => armAdvisoryNotes(actions, { requestId: 'fw-test-1', relayPublicKey: RELAY.spki, now: () => NOW, digestKey: keyed, ...extra });
      const quiet = (r) => !JSON.stringify([...r.refused, ...r.prerequisite]).includes('MARKER');
      // The section.
      t("the stamp is this door's clock read to the second in UTC, in the one spelling the section's check reads", [advisoryNoteStamp(NOW), ADVISORY_NOTE_STAMP_SHAPE.test(advisoryNoteStamp(NOW))], [STAMP, true]);
      t("⭐ the section: the file's first line — the seat's signature line, trimmed — then this door's stamp, a blank line and the rest of the file, its leading blank lines and trailing whitespace dropped; the check passes it", [advisoryNoteSection(FILE_TEXT, STAMP), advisoryNoteSectionFailure(SECTION)], [{ section: SECTION }, null]);
      t("⭐ both seat marks sign a note: a file opening `LANE@ACCOUNT` composes and passes the check as the `LANE#N` one does; ⛔ that seat under another account is no signature line, at the door and at the check", (() => { const ACC = `security@os-dev-a · os-dev-a · ${SESSION}`; const OTHER = `security@os-dev-a · os-dev-b · ${SESSION}`; const made = advisoryNoteSection(`${ACC}\n${MARKER}`, STAMP); return [made.section === `${ACC}\n${STAMP}\n\n${MARKER}`, advisoryNoteSectionFailure(made.section ?? ''), advisoryNoteSection(`${OTHER}\n${MARKER}`, STAMP).refusal?.includes('not your signature line'), advisoryNoteSectionFailure(`${OTHER}\n${STAMP}\n\n${MARKER}`)?.includes('not a seat signature line')]; })(), [true, null, true, true]);
      const sectionRefusals = [
        `${SIG}\r\n${MARKER}`,
        `${MARKER}\n${SIG}`,
        `${SIG}\n${STAMP}\n${MARKER}`,
        `${SIG}\n2026-11-12T04:00Z\n\n${MARKER}`,
        `${SIG}\n\n  \n`,
        `${SIG}\n${MARKER}\u0007`,
        `${SIG}\n${MARKER}${'x'.repeat(MAX_ADVISORY_NOTE_BYTES)}`,
      ].map((text) => advisoryNoteSection(text, STAMP).refusal ?? null);
      t('⛔ refused, naming what to fix and NEVER a byte of the note: a carriage return, no signature line first, a stamp the seat typed (to the second or the minute), nothing past the signature, a control character, and a note over its cap', [sectionRefusals.map((r) => typeof r === 'string'), sectionRefusals.some((r) => r?.includes('MARKER')), sectionRefusals[0].includes('carriage return'), sectionRefusals[2].includes('typed stamp'), sectionRefusals[3].includes('typed stamp'), sectionRefusals[6].includes(`over its cap of ${MAX_ADVISORY_NOTE_BYTES}`)], [[true, true, true, true, true, true, true], false, true, true, true, true]);
      // The arm.
      const before = JSON.stringify([NOTE]);
      const files = [NOTE];
      const armed = arm(files);
      const sealedNote = armed.actions[0]?.sealed_note;
      t('⭐ the arm: the note leaves carrying ghsa_id and sealed_note alone — note_file gone, the file\'s own array untouched — and this process keeps the byte count and the keyed digest under action 1', [armed.refused, armed.prerequisite, Object.keys(armed.actions[0]), JSON.stringify(files) === before, [...armed.notes.entries()]], [[], [], ['op', 'ghsa_id', 'sealed_note'], true, [[1, { bytes: Buffer.byteLength(SECTION, 'utf8'), digest: createHmac('sha256', digestKeys[0]).update(SECTION, 'utf8').digest('hex') }]]]);
      const opens = (sealed, aad) => {
        try {
          return openAdvisoryNote({ sealed, privateKey: RELAY.privateKey, aad });
        } catch (e) {
          return e.message === ADVISORY_NOTE_OPEN_FAILED ? 'refused' : `threw: ${e.message}`;
        }
      };
      const openedHere = opens(sealedNote, advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_note', ghsaId: GHSA }));
      t('⭐ the seal opens with the relay\'s key, for THIS request, action and advisory, to the section BYTE FOR BYTE and the digest key drawn here — and to nothing for another request', [openedHere?.section === SECTION, openedHere?.digestKey?.equals(digestKeys[0]), opens(sealedNote, advisorySealAad({ requestId: 'fw-test-2', action: 1, op: 'advisory_note', ghsaId: GHSA }))], [true, true, 'refused']);
      const packedNote = packRequest({ repo: REPO, session: SESSION, actions: armed.actions, requestId: 'fw-test-1' });
      const wire = JSON.stringify(packedNote.payload ?? {});
      t('⛔ the payload the dispatch carries passes the shared validator and holds the seal and NO byte of the note — not as text, not in the seal\'s decoded bytes — nor the file\'s path', [packedNote.ok, wire.includes('MARKER'), Buffer.from(sealedNote, 'base64url').includes(Buffer.from('NOTE MARKER')), wire.includes(noteFile)], [true, false, false, false]);
      const fresh = [armAdvisoryNotes([NOTE], { requestId: 'fw-test-1', relayPublicKey: RELAY.spki }), armAdvisoryNotes([NOTE], { requestId: 'fw-test-1', relayPublicKey: RELAY.spki })];
      t('⛔ a fresh digest key every arm: two arms of one note never share a digest or a seal', [fresh[0].notes.get(1).digest === fresh[1].notes.get(1).digest, fresh[0].actions[0].sealed_note === fresh[1].actions[0].sealed_note], [false, false]);
      t('…and every other action passes untouched, its index kept', arm([{ op: 'comment', issue: 1, body: 'x' }, NOTE]).actions.map((a) => Object.keys(a)), [['op', 'issue', 'body'], ['op', 'ghsa_id', 'sealed_note']]);
      // ⛔ Refused before anything is sent.
      writeFileSync(join(dir, 'advisory-note-latin1.md'), Buffer.from([0x64, 0xff, 0x0a]));
      writeFileSync(join(dir, 'advisory-note-unsigned.md'), `${MARKER}\nno signature line`, 'utf8');
      const refusedArms = [
        arm([{ ...NOTE, sealed_note: sealedNote }]),
        arm([{ op: 'advisory_note', ghsa_id: GHSA }]),
        arm([{ op: 'advisory_note', ghsa_id: GHSA, note_file: join(dir, 'no-such-note.md') }]),
        arm([{ op: 'advisory_note', ghsa_id: GHSA, note_file: join(dir, 'advisory-note-latin1.md') }]),
        arm([{ op: 'advisory_note', ghsa_id: GHSA, note_file: join(dir, 'advisory-note-unsigned.md') }]),
      ];
      t('⛔ REFUSED, nothing sealed: a sealed_note already in the actions file (a seal made elsewhere), no note_file, a file that does not exist, one that is not UTF-8, and one whose first line is no signature — each naming its action, none echoing the note', refusedArms.map((r) => [r.refused.length, r.notes.size, r.refused[0]?.startsWith('fleet-write/dispatch: REFUSED — actions[0] (advisory_note): '), quiet(r)]), refusedArms.map(() => [1, 0, true, true]));
      // ⛔ Where the file lives: never inside a repository — this checkout, a symlink into it, or any other clone.
      const { symlinkSync, mkdirSync } = await import('node:fs');
      const linked = join(dir, 'advisory-note-link.md');
      symlinkSync(SELF_PATH, linked);
      const clone = join(dir, 'some-clone');
      mkdirSync(clone);
      spawnSync('git', ['init', '-q', clone], { encoding: 'utf8' });
      writeFileSync(join(clone, 'note.md'), FILE_TEXT, 'utf8');
      const reads = [];
      const spied = (path) => {
        reads.push(path);
        return readReal(path);
      };
      const placed = [SELF_PATH, linked, join(clone, 'note.md')].map((f) => arm([{ op: 'advisory_note', ghsa_id: GHSA, note_file: f }], { read: spied }));
      t('⛔ a note file inside a git repository is REFUSED before it is read: this checkout, a symlink from outside into it (judged at its real path), and a file in any other clone — nothing sealed, naming the scratchpad as the place, never echoing the note', [placed.map((r) => [r.refused.length, r.notes.size, r.refused[0]?.includes('resolves inside a git repository (its work tree or git dir, after symlinks)'), r.refused[0]?.includes("the session's scratchpad"), quiet(r)]), reads], [placed.map(() => [1, 0, true, true, true]), []]);
      const unplaced = [advisoryNoteFilePlace(noteFile, { git: () => ({ error: Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }) }) }), advisoryNoteFilePlace(noteFile, { git: () => ({ status: 128, stderr: 'fatal: detected dubious ownership in repository' }) }), advisoryNoteFilePlace(noteFile, { git: () => { throw new Error('boom'); } })];
      const unknownArm = arm([NOTE], { place: () => ({ place: 'unknown', real: noteFile }) });
      t('⛔ …and one git cannot place fails CLOSED: no git, an answer this does not read, or a probe that throws is `unknown`, and the door refuses it; the note file here, in the temporary directory, is `outside` at its real path (the control every sealed case above rests on)', [unplaced.map((r) => r.place), unknownArm.refused.length, unknownArm.refused[0]?.includes('cannot be placed'), advisoryNoteFilePlace(noteFile).place, advisoryNoteFilePlace(join(dir, 'no-such-note.md')).place], [['unknown', 'unknown', 'unknown'], 1, true, 'outside', 'unreadable']);
      const unkeyed = arm([NOTE], { relayPublicKey: null });
      const unkeyedBad = arm([{ op: 'advisory_note', ghsa_id: GHSA, note_file: join(dir, 'advisory-note-unsigned.md') }], { relayPublicKey: null });
      t('⛔ a null committed half is a PREREQUISITE for a note that passes — nothing sealed — and the file is judged FIRST, so a note that fails says so while the key is still pending', [unkeyed.prerequisite.length, unkeyed.refused.length, unkeyed.notes.size, unkeyed.prerequisite[0]?.includes('ADVISORY_NOTE_RELAY_PUBLIC_KEY'), unkeyedBad.refused.length, unkeyedBad.prerequisite.length], [1, 0, 0, true, 1, 0]);
      t('⛔ the committed half is the maintainer\'s one X25519 public key in its one spelling — never null, so the null cases above inject it', typeof ADVISORY_NOTE_RELAY_PUBLIC_KEY === 'string' && /^MCowBQYDK2VuAyEA[A-Za-z0-9+/]{43}=$/.test(ADVISORY_NOTE_RELAY_PUBLIC_KEY), true);
      // The notice: one spelling, read back exactly.
      const DIGEST = 'a'.repeat(64);
      const NOTICE = relayAdvisoryNoteAnnotationMessage({ action: 1, op: 'advisory_note', noteBytes: 120, noteDigest: DIGEST });
      t('the notice is one spelling the seat reads back exactly — and nothing else: another op, a short or upper-case digest, a byte count that is no number, or trailing text', [NOTICE, parseRelayAdvisoryNoteAnnotation(NOTICE), [NOTICE.replace('advisory_note', 'advisory_read'), NOTICE.replace(DIGEST, DIGEST.slice(1)), NOTICE.replace(DIGEST, DIGEST.toUpperCase()), NOTICE.replace('note_bytes=120', 'note_bytes=x'), `${NOTICE} extra`].map(parseRelayAdvisoryNoteAnnotation)], [`fleet-write action=1 op=advisory_note note_bytes=120 note_digest=${DIGEST}`, { action: 1, op: 'advisory_note', noteBytes: 120, noteDigest: DIGEST }, [null, null, null, null, null]]);
      // The confirm.
      const mine = new Map([[1, { bytes: 120, digest: DIGEST }]]);
      const stroke = { actions: [{ op: 'advisory_note', ghsa_id: GHSA, sealed_note: 'x' }] };
      const said = (parsed, notes = mine) => confirmRunAdvisoryNotes(stroke, parsed, notes)[0];
      const n = (extra = {}) => ({ action: 1, op: 'advisory_note', noteBytes: 120, noteDigest: DIGEST, ...extra });
      t('the confirm: the one notice matching the count and keyed digest this process holds is confirmed — the same notice twice is one; none, two different ones, a count or digest that differs, another action\'s, and a note this process never sealed are UNVERIFIED', [said([n()]).state, said([n(), n()]).state, said([]).why, said([n(), n({ noteBytes: 121 })]).why, said([n({ noteBytes: 121 })]).state, said([n({ noteDigest: 'b'.repeat(64) })]).state, said([n({ action: 2 })]).why, said([n()], new Map()).why.startsWith('this process sealed no note for it')], ['confirmed', 'confirmed', 'no notice on the run names it', 'two different notices on the run name it', 'unverified', 'unverified', 'no notice on the run names it', true]);
      // ⭐ End to end: the REAL executor appends, its notice becomes the run's annotation, the seat confirms it.
      const PERM_A = `GET /repos/${REPO}/collaborators/os-dev-a/permission`;
      const ADV = `/repos/${REPO}/security-advisories/${GHSA}`;
      const EXISTING = 'the finder\'s report, as filed';
      const executed = async (payload, { key = RELAY.text } = {}) => {
        const lines = [];
        let description = EXISTING;
        const r = await executeFleetWrite({ payload, sender: 'os-dev-a', token: TOKEN }, {
          fetch: async (url, init) => {
            const call = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
            if (call === `PATCH ${ADV}`) description = JSON.parse(init.body).description;
            const a = call === PERM_A ? { status: 200, json: { permission: 'write', role_name: 'write' } } : call === `GET ${ADV}` || call === `PATCH ${ADV}` ? { status: 200, json: { ghsa_id: GHSA, state: 'draft', description } } : { status: 404, json: { message: 'Not Found' } };
            return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999' }), json: async () => a.json };
          },
          pace: paceFor(join(dir, `pace-note-exec-${paceCase++}.jsonl`)),
          log: (l) => lines.push(l),
          mask: () => {},
          advisoryNoteKey: key,
          advisoryNote: { relayPublicKey: RELAY.spki },
        });
        // What the runner turns each notice command into: an annotation whose message is the command's data.
        const notes = lines.filter((l) => l.startsWith('::notice ')).map((l) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_note', message: l.slice(l.indexOf('::', 2) + 2) }));
        return { ...r, notes, description, lines };
      };
      const relayed = await executed(packedNote.payload);
      const runOf = (notes, noted = armed.notes) => drive({ runs: () => [RUN('completed', 'success')], notes: () => notes }, { stroke: packedNote.payload, noted });
      const ok = await runOf({ status: 200, json: [RUNNER_NOTICE, ...relayed.notes] });
      t("⭐ END TO END — the real executor appended the section to the description read, its ONE notice read off the run and confirmed against what this process sealed: ONE dispatch, success, exit 0", [relayed.exit, relayed.description === advisoryNoteDescription(EXISTING, SECTION), relayed.notes.length, ok.seen.filter((s) => s.call === DISPATCH).length, ok.state, exitForResult(ok), ok.notes], [0, true, 1, 1, 'success', EXIT_OK, [{ action: 1, op: 'advisory_note', state: 'confirmed', bytes: Buffer.byteLength(SECTION, 'utf8'), why: '' }]]);
      t("…and the seat's line says the byte count and that the digest matched — never the note", [ok.logs.some((l) => l.includes(`confirms action 1 advisory_note: the advisory's stored description ends with the ${Buffer.byteLength(SECTION, 'utf8')}-byte section this process sealed, byte for byte`)), [...ok.logs, ...relayed.lines].some((l) => l.includes('MARKER'))], [true, false]);
      const stranger = arm([NOTE]);
      const otherSeal = await executed(packRequest({ repo: REPO, session: SESSION, actions: stranger.actions, requestId: 'fw-test-1' }).payload);
      const unconfirmed = [await runOf({ status: 200, json: otherSeal.notes }), await runOf({ status: 200, json: [RUNNER_NOTICE] }), await runOf({ status: 200, json: relayed.notes }, new Map()), await runOf({ status: 500, json: { message: 'down' } })];
      t("⛔ UNVERIFIED, exit 6, and NEVER re-sent: a notice for another seal of the same note (another digest key), no notice, no seal in this process (a re-run elsewhere), and annotations that cannot be read", unconfirmed.map((r) => [r.state, exitForResult(r), r.notes?.[0]?.state, r.seen.filter((s) => s.call === DISPATCH).length, r.logs.some((l) => l.includes('never re-send it'))]), unconfirmed.map(() => ['unverified', EXIT_UNCONFIRMED, 'unverified', 1, true]));
      // The CLI: the file read here, the seal the payload's alone.
      writeFileSync(join(dir, 'advisory-note.json'), JSON.stringify([NOTE]), 'utf8');
      writeFileSync(join(dir, 'advisory-note-sealed.json'), JSON.stringify([{ ...NOTE, sealed_note: sealedNote }]), 'utf8');
      const cli = async (args, note = {}) => {
        let nowMs = T0;
        const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
        const seen = [];
        // The run's notice as the executor would emit it on a landed append: the dispatched seal opened with the relay's key.
        const notes = () => {
          const sent = seen.find((s) => s.call === DISPATCH)?.body?.client_payload;
          const action = sent?.actions?.[0];
          if (!action?.sealed_note) return { status: 200, json: [] };
          const o = openAdvisoryNote({ sealed: action.sealed_note, privateKey: RELAY.privateKey, aad: advisorySealAad({ requestId: sent.request_id, action: 1, op: 'advisory_note', ghsaId: action.ghsa_id }) });
          const message = relayAdvisoryNoteAnnotationMessage({ action: 1, op: 'advisory_note', noteBytes: Buffer.byteLength(o.section, 'utf8'), noteDigest: createHmac('sha256', o.digestKey).update(o.section, 'utf8').digest('hex') });
          return { status: 200, json: [{ path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_note', message }] };
        };
        const out = [];
        const errs = [];
        const [log, err] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = (l) => errs.push(String(l));
        let code;
        try {
          code = await main(args, {
            env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
            note: { relayPublicKey: RELAY.spki, ...note },
            send: { fetch: platform({ runs: () => [RUN('completed', 'success')], notes }, seen, clock), pace: paceFor(join(dir, `pace-cli-note-${paceCase++}.jsonl`)), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: (l) => errs.push(String(l)), ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
          });
        } finally {
          [console.log, console.error] = [log, err];
        }
        return { code, out, errs, seen, text: [...out, ...errs, JSON.stringify(seen)].join('\n') };
      };
      const base = ['--repo', REPO, '--actions-file', join(dir, 'advisory-note.json'), '--request-id', 'fw-test-1'];
      const dry = await cli([...base, '--dry-run']);
      const dryJson = dry.out.length ? JSON.parse(dry.out.join('\n')) : null;
      t('⛔ --dry-run seals and prints the request it would send — ghsa_id and the seal alone — and sends nothing; no line carries the note', [dry.code, dry.seen.length, Object.keys(dryJson?.client_payload?.actions?.[0] ?? {}), dry.text.includes('MARKER')], [EXIT_OK, 0, ['op', 'ghsa_id', 'sealed_note'], false]);
      const sent = await cli([...base, '--json']);
      const sentJson = sent.out.length ? JSON.parse(sent.out[sent.out.length - 1]) : null;
      const dispatched = sent.seen.find((s) => s.call === DISPATCH)?.body?.client_payload;
      t('⭐ the CLI: exit 0, ONE dispatch whose payload holds the seal and no byte of the note, and the --json line\'s advisory_notes carrying the state and the byte count alone — the note printed NOWHERE, stdout, stderr or the wire', [sent.code, sent.seen.filter((s) => s.call === DISPATCH).length, Object.keys(dispatched?.actions?.[0] ?? {}), sentJson?.advisory_notes, sent.text.includes('MARKER')], [EXIT_OK, 1, ['op', 'ghsa_id', 'sealed_note'], [{ action: 1, op: 'advisory_note', state: 'confirmed', bytes: Buffer.byteLength(SECTION, 'utf8'), why: null }], false]);
      const pending = await cli(base, { relayPublicKey: null });
      const sealedFile = await cli(['--repo', REPO, '--actions-file', join(dir, 'advisory-note-sealed.json'), '--request-id', 'fw-test-1']);
      t('⛔ refused before anything is sent: a null committed half is a prerequisite (exit 3), a seal in the actions file usage (exit 2) — zero requests, and neither echoes the note', [pending.code, pending.seen.length, sealedFile.code, sealedFile.seen.length, [pending, sealedFile].some((r) => r.text.includes('MARKER'))], [EXIT_PREREQUISITE, 0, EXIT_USAGE, 0, false]);
      const own = readReal(SELF_PATH, 'utf8');
      const body = own.slice(own.lastIndexOf('export async function main('));
      t('structural: main seals the notes after the reads\' keys and BEFORE the packer and the dry-run exit, under the request id the payload carries', [body.indexOf('armAdvisoryNotes(actions, { requestId') > body.indexOf('armAdvisoryReads(actions)'), body.indexOf('armAdvisoryNotes(actions, { requestId') < body.indexOf('packRequest({ repo: opts.repo, session, actions, requestId })'), body.indexOf('armAdvisoryNotes(') < body.indexOf('if (opts.dryRun)')], [true, true, true]);
    }

    // ── advisory_rewrite at the seat ────────────────────────────────────────
    battery(REWRITE_SEAT_BATTERY);
    {
      const REPO = 'objectstack-ai/objectstack';
      // A made-up id: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      const MARKER = 'REWRITE MARKER: the public text, never in a seat line';
      const { generateKeyPairSync, createHmac } = await import('node:crypto');
      const { executeFleetWrite } = await import('./execute.mjs');
      const { openAdvisoryNote, ADVISORY_NOTE_OPEN_FAILED } = await import('./ops.mjs');
      const { mkdirSync } = await import('node:fs');
      const k = generateKeyPairSync('x25519');
      const RELAY = { privateKey: k.privateKey, text: k.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), spki: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
      const SUMMARY = `${MARKER} — 漢字`;
      const DESCRIPTION = `${MARKER}\n\n## Impact\nline two — 🎉, a quote " and a backslash \\`;
      const TEXT = advisoryRewriteText({ summary: SUMMARY, description: DESCRIPTION });
      const summaryFile = join(dir, 'advisory-rewrite-summary.md');
      const descriptionFile = join(dir, 'advisory-rewrite-description.md');
      writeFileSync(summaryFile, `  ${SUMMARY}  \n\n`, 'utf8');
      writeFileSync(descriptionFile, `\n\n${DESCRIPTION}  \n\n`, 'utf8');
      const REWRITE = { op: 'advisory_rewrite', ghsa_id: GHSA, summary_file: summaryFile, description_file: descriptionFile };
      const digestKeys = [];
      const keyed = () => {
        const key = Buffer.alloc(32, 9 + digestKeys.length);
        digestKeys.push(Buffer.from(key));
        return key;
      };
      const arm = (actions, extra = {}) => armAdvisoryNotes(actions, { requestId: 'fw-test-1', relayPublicKey: RELAY.spki, digestKey: keyed, ...extra });
      const quiet = (r) => !JSON.stringify([...r.refused, ...r.prerequisite]).includes('MARKER');
      // The text.
      t("⭐ the text: the summary's surrounding whitespace dropped, the description's leading blank lines and trailing whitespace dropped, spelled as one JSON object of the two in order — no signature line and no stamp, this is the public text — and the judge passes it", [advisoryRewriteCompose({ summary: `  ${SUMMARY}  \n`, description: `\n\n${DESCRIPTION}  \n` }), advisoryRewriteFailure(TEXT), ADVISORY_REWRITE_FILE_KEYS], [{ text: TEXT }, null, { summary: 'summary_file', description: 'description_file' }]);
      const composeRefusals = [{ description: `${MARKER}\r\nCRLF` }, { description: ' \n\n ' }, { summary: `${MARKER}\nsecond line` }, { summary: '' }, {}].map((texts) => advisoryRewriteCompose(texts).refusal ?? null);
      t('⛔ refused, naming what to fix and NEVER a byte of the text: a carriage return, an EMPTY description, a summary of two lines, an empty summary, and no field at all', [composeRefusals.map((r) => typeof r === 'string'), composeRefusals.some((r) => r?.includes('MARKER')), composeRefusals[1]], [[true, true, true, true, true], false, 'the description is empty']);
      // The arm: the note's path.
      const armed = arm([REWRITE]);
      const sealedRewrite = armed.actions[0]?.sealed_note;
      t("⭐ the arm: the rewrite leaves carrying ghsa_id and sealed_note alone — both file keys gone — and this process keeps the sealed text's byte count and keyed digest under action 1, as for a note", [armed.refused, armed.prerequisite, Object.keys(armed.actions[0]), [...armed.notes.entries()], ADVISORY_NOTE_OPS], [[], [], ['op', 'ghsa_id', 'sealed_note'], [[1, { bytes: Buffer.byteLength(TEXT, 'utf8'), digest: createHmac('sha256', digestKeys[0]).update(TEXT, 'utf8').digest('hex') }]], ['advisory_note', 'advisory_rewrite']]);
      const opens = (sealed, op) => {
        try {
          return openAdvisoryNote({ sealed, privateKey: RELAY.privateKey, aad: advisorySealAad({ requestId: 'fw-test-1', action: 1, op, ghsaId: GHSA }) }).section;
        } catch (e) {
          return e.message === ADVISORY_NOTE_OPEN_FAILED ? 'refused' : `threw: ${e.message}`;
        }
      };
      t("⭐ the seal opens with the relay's key under the REWRITE's associated data to the text BYTE FOR BYTE — and to nothing as a note", [opens(sealedRewrite, 'advisory_rewrite') === TEXT, opens(sealedRewrite, 'advisory_note')], [true, 'refused']);
      const packed = packRequest({ repo: REPO, session: SESSION, actions: armed.actions, requestId: 'fw-test-1' });
      const wire = JSON.stringify(packed.payload ?? {});
      t('⭐ a payload carrying NO plaintext: it passes the shared validator and holds the seal and no byte of the summary or the description — not as text, not in the seal\'s decoded bytes — nor either file\'s path', [packed.ok, wire.includes('MARKER'), Buffer.from(sealedRewrite, 'base64url').includes(Buffer.from('REWRITE MARKER')), wire.includes(summaryFile) || wire.includes(descriptionFile)], [true, false, false, false]);
      t('…a description alone seals the description alone', [opens(arm([{ op: 'advisory_rewrite', ghsa_id: GHSA, description_file: descriptionFile }]).actions[0].sealed_note, 'advisory_rewrite') === advisoryRewriteText({ description: DESCRIPTION })], [true]);
      // ⛔ Refused before anything is sent.
      writeFileSync(join(dir, 'advisory-rewrite-empty.md'), '\n  \n', 'utf8');
      writeFileSync(join(dir, 'advisory-rewrite-two-lines.md'), `${MARKER}\nand a second line`, 'utf8');
      const refusedArms = [
        arm([{ op: 'advisory_rewrite', ghsa_id: GHSA }]),
        arm([{ ...REWRITE, sealed_note: sealedRewrite }]),
        arm([{ op: 'advisory_rewrite', ghsa_id: GHSA, note_file: descriptionFile }]),
        arm([{ op: 'advisory_rewrite', ghsa_id: GHSA, description_file: join(dir, 'advisory-rewrite-empty.md') }]),
        arm([{ op: 'advisory_rewrite', ghsa_id: GHSA, summary_file: join(dir, 'advisory-rewrite-two-lines.md') }]),
        arm([{ op: 'advisory_rewrite', ghsa_id: GHSA, description_file: join(dir, 'no-such-rewrite.md') }]),
      ];
      t("⛔ REFUSED, nothing sealed: no file named, a seal already in the actions file, a note's file key, an EMPTY description, a summary of two lines and a file that does not exist — each naming its action, none echoing the text", [refusedArms.map((r) => [r.refused.length, r.notes.size, r.refused[0]?.startsWith('fleet-write/dispatch: REFUSED — actions[0] (advisory_rewrite): '), quiet(r)]), refusedArms[3].refused[0]?.endsWith('the description is empty')], [refusedArms.map(() => [1, 0, true, true]), true]);
      const clone = join(dir, 'rewrite-clone');
      mkdirSync(clone);
      spawnSync('git', ['init', '-q', clone], { encoding: 'utf8' });
      writeFileSync(join(clone, 'description.md'), DESCRIPTION, 'utf8');
      const reads = [];
      const spied = (path) => {
        reads.push(path);
        return readReal(path);
      };
      const placed = [{ description_file: SELF_PATH }, { description_file: join(clone, 'description.md') }, { summary_file: summaryFile, description_file: join(clone, 'description.md') }].map((files) => arm([{ op: 'advisory_rewrite', ghsa_id: GHSA, ...files }], { read: spied }));
      t("⛔ a text file inside a git repository is REFUSED before it is read — this checkout, any other clone, and one of the two files inside while the other lies outside — the note's own placement check, nothing sealed, never echoing the text", [placed.map((r) => [r.refused.length, r.notes.size, r.refused[0]?.includes('resolves inside a git repository (its work tree or git dir, after symlinks)'), r.refused[0]?.includes("a rewrite's plaintext never lives in a repository's files"), quiet(r)]), reads.filter((p) => p !== summaryFile)], [placed.map(() => [1, 0, true, true, true]), []]);
      // ⭐ End to end: the REAL executor replaces, its notice becomes the run's annotation, the seat confirms it.
      const PERM_A = `GET /repos/${REPO}/collaborators/os-dev-a/permission`;
      const ADV = `/repos/${REPO}/security-advisories/${GHSA}`;
      const executed = async (payload, { store = (body, now) => ({ ...now, ...body }) } = {}) => {
        const lines = [];
        let held = { summary: 'the working summary', description: 'the working text' };
        const r = await executeFleetWrite({ payload, sender: 'os-dev-a', token: TOKEN }, {
          fetch: async (url, init) => {
            const call = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
            if (call === `PATCH ${ADV}`) held = store(JSON.parse(init.body), held);
            const a = call === PERM_A ? { status: 200, json: { permission: 'write', role_name: 'write' } } : call === `GET ${ADV}` || call === `PATCH ${ADV}` ? { status: 200, json: { ghsa_id: GHSA, state: 'draft', ...held } } : { status: 404, json: { message: 'Not Found' } };
            return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999' }), json: async () => a.json };
          },
          pace: paceFor(join(dir, `pace-rewrite-exec-${paceCase++}.jsonl`)),
          log: (l) => lines.push(l),
          mask: () => {},
          advisoryNoteKey: RELAY.text,
          advisoryNote: { relayPublicKey: RELAY.spki },
        });
        const notes = lines.filter((l) => l.startsWith('::notice ')).map((l) => ({ path: '.github', annotation_level: 'notice', title: 'fleet-write advisory_rewrite', message: l.slice(l.indexOf('::', 2) + 2) }));
        return { ...r, notes, held, lines };
      };
      const relayed = await executed(packed.payload);
      const runOf = (notes, noted = armed.notes) => drive({ runs: () => [RUN('completed', 'success')], notes: () => notes }, { stroke: packed.payload, noted });
      const ok = await runOf({ status: 200, json: [RUNNER_NOTICE, ...relayed.notes] });
      t("⭐ END TO END, the round trip — the real executor replaced the summary and the description byte for byte, its ONE notice read off the run and confirmed against the digest this process sealed: ONE dispatch, success, exit 0", [relayed.exit, relayed.held, relayed.notes.length, ok.seen.filter((s) => s.call === DISPATCH).length, ok.state, exitForResult(ok), ok.notes], [0, { summary: SUMMARY, description: DESCRIPTION }, 1, 1, 'success', EXIT_OK, [{ action: 1, op: 'advisory_rewrite', state: 'confirmed', bytes: Buffer.byteLength(TEXT, 'utf8'), why: '' }]]);
      t("…and the seat's line says the byte count and that the digest matched — never the text", [ok.logs.some((l) => l.includes(`confirms action 1 advisory_rewrite: the advisory's stored text is the ${Buffer.byteLength(TEXT, 'utf8')}-byte rewrite this process sealed, byte for byte`)), [...ok.logs, ...relayed.lines].some((l) => l.includes('MARKER'))], [true, false]);
      const stranger = arm([REWRITE]);
      const otherSeal = await executed(packRequest({ repo: REPO, session: SESSION, actions: stranger.actions, requestId: 'fw-test-1' }).payload);
      const unconfirmed = [await runOf({ status: 200, json: otherSeal.notes }), await runOf({ status: 200, json: [RUNNER_NOTICE] })];
      t("⛔ UNVERIFIED, exit 6, and NEVER re-sent: a notice whose keyed digest is another seal's (another digest key), and no notice", unconfirmed.map((r) => [r.state, exitForResult(r), r.notes?.[0]?.state, r.seen.filter((s) => s.call === DISPATCH).length, r.logs.some((l) => l.includes('never re-send it'))]), unconfirmed.map(() => ['unverified', EXIT_UNCONFIRMED, 'unverified', 1, true]));
      const trimmed = await executed(packed.payload, { store: (body, now) => ({ ...now, ...body, description: `${body.description}.` }) });
      t("⛔ …and a platform that stores another description is FAILED in the run — the read-back, before any notice — so the seat has nothing to confirm", [trimmed.exit, trimmed.notes.length, trimmed.rows[0]?.result?.includes('NOT STORED as sent')], [5, 0, true]);
    }


    // ── the hierarchy link at the seat ──────────────────────────────────────
    battery("the hierarchy link at the seat: an epic's children pack as sub_issue_add actions carrying the parent and the child by number alone, beside other issue ops in ONE dispatch; a self-link, an id or a replace_parent is refused before anything is sent; neither row creates content, carries a body or names a workflow, so the stroke is paced at rule ①'s gap and nothing is read back here — a success run is the executor's confirmation; a run that failed at the relay's fence is exit 5 after ONE dispatch, never re-sent");
    {
      const REPO = 'objectstack-ai/objectstack';
      const PARENT = 27293;
      const children = [26702, 26709, 26710];
      const links = children.map((n) => ({ op: 'sub_issue_add', issue: PARENT, sub_issue: n }));
      const pack = (actions) => packRequest({ repo: REPO, session: SESSION, actions, requestId: 'fw-test-1' });
      const packed = pack([...links, { op: 'sub_issue_remove', issue: PARENT, sub_issue: 26711 }, { op: 'comment', issue: PARENT, body: 'linked' }]);
      t("an epic's links pack in ONE stroke beside a remove and a comment — no alone — each action op, issue and sub_issue alone", [packed.ok, packed.payload?.actions.slice(0, 4).map((a) => Object.keys(a)), packed.payload?.actions.length], [true, [['op', 'issue', 'sub_issue'], ['op', 'issue', 'sub_issue'], ['op', 'issue', 'sub_issue'], ['op', 'issue', 'sub_issue']], 5], packed.errors.join(' | '));
      const refusedFor = (actions, needle) => {
        const p = pack(actions);
        return !p.ok && p.payload === null && p.errors.some((e) => e.includes(needle));
      };
      t('⛔ refused at the packer, before anything is sent: a parent named as its own child, a sub_issue_id beside the numbers, and the replace_parent flag', [refusedFor([{ op: 'sub_issue_add', issue: PARENT, sub_issue: PARENT }], 'the same as issue'), refusedFor([{ ...links[0], sub_issue_id: 6060051871 }], 'actions[0].sub_issue_id is not a key `sub_issue_add` takes'), refusedFor([{ ...links[0], replace_parent: true }], 'actions[0].replace_parent is not a key `sub_issue_add` takes')], [true, true, true]);
      const pacing = strokePacing(pack(links).payload);
      t("derived from the table: neither row is a body op, a run op, a content-creating op or an annotated op, and three links are three writes at rule ①'s gap, never batched", [['sub_issue_add', 'sub_issue_remove'].map((op) => [BODY_OPS.includes(op), RUN_OPS.includes(op), CONTENT_CREATING_OPS.includes(op), Object.hasOwn(ANNOTATED_OPS, op), op in READ_BACK_LOCATORS]), pacing.writes, pacing.batched, pacing.pacingMs], [[[false, false, false, false, false], [false, false, false, false, false]], 3, false, 0]);
      const linkStroke = pack(links).payload;
      const landed = await drive({ runs: () => [RUN('completed', 'success')] }, { stroke: linkStroke });
      const sent = landed.seen.filter((s) => s.call === DISPATCH);
      const beyondTheRelayRun = landed.seen.filter((s) => s.call !== DISPATCH && s.call !== RUNS && s.call !== `GET /repos/${RELAY_REPO}/actions/runs/42`);
      t("a success run: ONE dispatch carrying the links as judged, and no read beyond the relay run's own — the executor's list read-back landed them — exit 0", [sent.length, sent[0]?.body?.client_payload?.actions, landed.state, landed.readBack?.state, beyondTheRelayRun.map((s) => s.call), exitForResult(landed)], [1, links, 'success', 'none', [], EXIT_OK], landed.logs.join(' | '));
      const fenced = await drive({ runs: () => [RUN('completed', 'failure')] }, { stroke: linkStroke });
      t('⛔ a run that failed — a fence refused a card, or the list did not settle — is exit 5 after ONE dispatch, never re-sent and never a direct write', [fenced.state, exitForResult(fenced), fenced.seen.filter((s) => s.call === DISPATCH).length, fenced.seen.filter((s) => s.call !== DISPATCH && !s.call.startsWith('GET ')).length], ['failure', EXIT_PLATFORM_REFUSAL, 1, 0]);
    }

    // ── the issue_create re-list ────────────────────────────────────────────
    battery('the issue_create re-list: a list that lags the create reads back IDENTICAL on a bounded re-list; a real miss is still unfound (exit 6) after exactly the declared window; an unreadable re-list is unread; the create is never re-sent');
    {
      const REPO = 'objectstack-ai/objectstack';
      const ISSUES = `GET /repos/${REPO}/issues`;
      const PULLS = `GET /repos/${REPO}/pulls`;
      const OK_RUN = { runs: () => [RUN('completed', 'success')] };
      const B = 'Body with a multi-byte tail: no… 全部\n';
      const strokeOf = (action) => packRequest({ repo: REPO, session: SESSION, actions: [action], requestId: 'fw-test-1' }).payload;
      const stroke = strokeOf({ op: 'issue_create', title: 'Card', body: B });
      const CARD = { id: 8, number: 20998, title: 'Card', created_at: at(3_000), body: B };
      const OTHER = { id: 9, number: 20999, title: 'Other', created_at: at(2_000), body: 'x' };
      const WINDOW = ISSUE_CREATE_RELIST_DELAYS_MS.reduce((a, b) => a + b, 0);
      const SCHEDULE = ISSUE_CREATE_RELIST_DELAYS_MS.reduce((acc, ms) => [...acc, acc[acc.length - 1] + ms], [0]);
      const writes = (r) => r.seen.filter((s) => !s.call.startsWith('GET ')).map((s) => s.call);
      /** The issue list as a function of time: CARD is on it from `visibleFromMs` on. Each first-page read is recorded at its elapsed ms. */
      const lagging = (visibleFromMs, rows, reads) => ({
        [ISSUES]: (q, ms) => {
          if ((q.get('page') ?? '1') === '1') reads.push(ms);
          return { status: 200, json: ms >= visibleFromMs ? [CARD, ...rows] : rows };
        },
      });
      t('the schedule is frozen and non-empty, every wait a positive integer that never shrinks, the whole window at most 30 s', [Object.isFrozen(ISSUE_CREATE_RELIST_DELAYS_MS), ISSUE_CREATE_RELIST_DELAYS_MS.length > 0, ISSUE_CREATE_RELIST_DELAYS_MS.every((ms, i, a) => Number.isInteger(ms) && ms > 0 && (i === 0 || ms >= a[i - 1])), WINDOW <= 30_000], [true, true, true, true]);
      const lagReads = [];
      const lag = await drive({ ...OK_RUN, store: lagging(8_000, [OTHER], lagReads) }, { stroke });
      t('⭐ the list lags the create — the new issue absent from it until 8 s after the dispatch — and the read-back is IDENTICAL on THAT issue, not unfound: success, exit 0', [lag.state, lag.readBack?.rows?.[0]?.verdict, lag.readBack?.rows?.[0]?.cls, lag.readBack?.rows?.[0]?.where, exitForResult(lag)], ['success', 'landed', 'identical', `${REPO}#20998`, EXIT_OK]);
      t('…found on the SECOND re-list: the list read at the declared cumulative waits, in order, and no further', lagReads, SCHEDULE.slice(0, 3));
      t('…one printed line per re-list, and one naming the issue and the re-list that found it', [lag.logs.filter((l) => l.includes('re-list') && l.includes('the create is not re-sent')).length, lag.logs.some((l) => l.includes(`${REPO}#20998 found on re-list 2`))], [2, true]);
      t('⛔ the create is never re-sent: ONE write across the whole stroke — the dispatch — however many re-lists', writes(lag), [DISPATCH]);
      const missReads = [];
      const miss = await drive({ ...OK_RUN, store: lagging(Infinity, [OTHER], missReads) }, { stroke });
      t('the control — a list that never carries the title sent — is still unfound: unverified, exit 6, ⛔ never success, ⛔ never not-stored', [miss.state, miss.readBack?.rows?.[0]?.cls, miss.notStored ?? false, exitForResult(miss)], ['unverified', 'unfound', false, EXIT_UNCONFIRMED]);
      t('…after exactly the declared window: one list read per step of the schedule, at its cumulative waits, and no more', missReads, SCHEDULE);
      t('…its reason names how often and over how long it listed, and the CLI sentence still says do not re-run blind, exit 6', [miss.readBack?.rows?.[0]?.why?.includes(`listed ${SCHEDULE.length} times over ${WINDOW} ms`), unverifiedText(miss).includes('do not re-run blind'), unverifiedText(miss).includes(`Exit ${EXIT_UNCONFIRMED}`)], [true, true, true]);
      t('⛔ …and still ONE write: a miss re-sends nothing', writes(miss), [DISPATCH]);
      const STALE = { id: 7, number: 20001, title: 'Card', created_at: at(-120_000), body: B };
      const stale = await drive({ ...OK_RUN, store: lagging(8_000, [STALE], []) }, { stroke });
      t('an issue carrying the same title but created BEFORE the dispatch is never taken while the new one lags — the re-list waits for the new one', [stale.state, stale.readBack?.rows?.[0]?.where], ['success', `${REPO}#20998`]);
      const flakyReads = [];
      const flaky = await drive({ ...OK_RUN, store: { [ISSUES]: (q, ms) => {
        if ((q.get('page') ?? '1') === '1') flakyReads.push(ms);
        return ms === 0 ? { status: 200, json: [OTHER] } : { status: 503, json: { message: 'down' } };
      } } }, { stroke });
      t('a re-list that cannot be read ends the wait as unread — the call and its status named, ⛔ not unfound, no further re-list', [flaky.state, flaky.readBack?.rows?.[0]?.cls, flaky.readBack?.rows?.[0]?.why?.includes('HTTP 503') ?? false, flakyReads.length, exitForResult(flaky)], ['unverified', 'unread', true, 2, EXIT_UNCONFIRMED]);
      const promptReads = [];
      const prompt = await drive({ ...OK_RUN, store: lagging(0, [OTHER], promptReads) }, { stroke });
      t('a list that already carries it is read ONCE — no wait, no re-list line', [prompt.state, promptReads.length, prompt.logs.some((l) => l.includes('re-list'))], ['success', 1, false]);
      let pulls = 0;
      const noPr = await drive({ ...OK_RUN, store: { [PULLS]: () => {
        pulls += 1;
        return { status: 200, json: [] };
      } } }, { stroke: strokeOf({ op: 'pr_create', title: 'T', head: 'claude/issue-1-x', base: 'main', body: B }) });
      t("the re-list is issue_create's alone: a pull its head does not find is read ONCE and unfound, as before", [noPr.state, noPr.readBack?.rows?.[0]?.cls, pulls], ['unverified', 'unfound', 1]);
    }

    // ── the run's annotations ───────────────────────────────────────────────
    battery("the run's annotations: after a success run carrying an op that creates or moves a card its check-run annotations are read first — an issue_create they name read back AT that number with NO re-list; absent, unreadable, ignored or past the cap, the re-list as before; a stroke with no such op reads none");
    {
      const REPO = 'objectstack-ai/objectstack';
      const UI = 'objectstack-ai/objectui';
      const ISSUES = `GET /repos/${REPO}/issues`;
      const ONE = `GET /repos/${REPO}/issues/20998`;
      const JOBS = `GET /repos/${RELAY_REPO}/actions/runs/42/jobs`;
      const NOTES = `GET /repos/${RELAY_REPO}/check-runs/4200/annotations`;
      const OK_RUN = { runs: () => [RUN('completed', 'success')] };
      const B = 'Body with a multi-byte tail: no… 全部\n';
      const SPLIT = B.replace('全', '\uFFFD\uFFFD');
      const strokeOf = (actions, repo = REPO) => packRequest({ repo, session: SESSION, actions, requestId: 'fw-test-1' }).payload;
      const create = strokeOf([{ op: 'issue_create', title: 'Card', body: B }]);
      const CARD = { id: 8, number: 20998, title: 'Card', created_at: at(3_000), body: B };
      const URL98 = `https://github.test/${REPO}/issues/20998`;
      /** One annotation as the runner stores the executor's notice: the message the relay's own speller writes. */
      const note = (action, op, number, repo = REPO) => ({ path: '.github', annotation_level: 'notice', title: `fleet-write ${op}`, message: relayAnnotationMessage({ action, op, number, url: `https://github.test/${repo}/issues/${number}` }) });
      const named = (...rows) => () => ({ status: 200, json: [RUNNER_NOTICE, ...rows] });
      const calls = (r, call) => r.seen.filter((x) => x.call === call).length;
      const writes = (r) => r.seen.filter((x) => !x.call.startsWith('GET ')).map((x) => x.call);
      // The issue list never shows the new card — the measured lag at its worst: only the annotation can find it.
      const blindList = { [ISSUES]: { status: 200, json: [] }, [ONE]: { status: 200, json: CARD } };

      const hit = await drive({ ...OK_RUN, notes: named(note(1, 'issue_create', 20998)), store: blindList }, { stroke: create });
      t(
        "⭐ the run's annotation names #20998: read back AT that number — IDENTICAL, success, exit 0 — with ZERO list reads and no wait, though the list never shows it",
        [hit.state, hit.readBack?.rows?.[0]?.where, hit.readBack?.rows?.[0]?.cls, hit.readBack?.rows?.[0]?.foundBy, calls(hit, ISSUES), calls(hit, ONE), hit.logs.some((l) => l.includes('re-list')), exitForResult(hit)],
        ['success', `${REPO}#20998`, 'identical', 'annotation', 0, 1, false, EXIT_OK],
        hit.logs.join(' | '),
      );
      const order = hit.seen.map((x) => x.call);
      t('…the jobs, then their check run\'s annotations, then the issue — all after the run completed — and ONE write, the dispatch', [order.indexOf(JOBS) > order.lastIndexOf(`GET /repos/${RELAY_REPO}/actions/runs`), order.indexOf(NOTES) > order.indexOf(JOBS), order.indexOf(ONE) > order.indexOf(NOTES), writes(hit)], [true, true, true, [DISPATCH]]);
      t("…and the result hands the matched row on for the callers, the runner's own notice passed over", [hit.annotations?.state, hit.annotations?.rows], ['read', [{ action: 1, op: 'issue_create', number: 20998, url: URL98, repo: REPO }]]);
      const split = await drive({ ...OK_RUN, notes: named(note(1, 'issue_create', 20998)), store: { ...blindList, [ONE]: { status: 200, json: { ...CARD, body: SPLIT } } } }, { stroke: create });
      t('a split character on the annotated issue is NOT STORED on THAT issue, exit 4', [split.state, split.notStored, split.readBack?.rows?.[0]?.where, exitForResult(split)], ['failure', true, `${REPO}#20998`, EXIT_NOT_STORED]);
      const gone = await drive({ ...OK_RUN, notes: named(note(1, 'issue_create', 20998)), store: { ...blindList, [ONE]: { status: 503, json: { message: 'down' } } } }, { stroke: create });
      t('⛔ an annotated number whose issue cannot be read is unverified (unread), exit 6 — and still NO list: the fallback is for an ABSENT annotation only', [gone.state, gone.readBack?.rows?.[0]?.cls, calls(gone, ISSUES), exitForResult(gone)], ['unverified', 'unread', 0, EXIT_UNCONFIRMED]);

      // The fallback, unchanged: absent, unreadable or ignored, the list is read and re-read as before.
      const lagReads = [];
      const lagging = { [ISSUES]: (q, ms) => {
        if ((q.get('page') ?? '1') === '1') lagReads.push(ms);
        return { status: 200, json: ms >= 8_000 ? [CARD] : [] };
      } };
      const absent = await drive({ ...OK_RUN, store: lagging }, { stroke: create });
      t('absent (the check run carries only the runner\'s notice): said, and the re-list finds the card as before — success via the list', [absent.state, absent.readBack?.rows?.[0]?.foundBy, lagReads.length, absent.logs.some((l) => l.includes('no annotation on run 42 names action 1 issue_create'))], ['success', 'list', 3, true], absent.logs.join(' | '));
      const unreadable = await drive({ ...OK_RUN, jobs: () => ({ status: 403, json: { message: 'Forbidden' } }), store: { ...blindList, [ISSUES]: { status: 200, json: [CARD] } } }, { stroke: create });
      t('unreadable (the jobs read answers 403): said, naming the call, and the list finds the card — never a failure', [unreadable.state, unreadable.annotations?.state, unreadable.readBack?.rows?.[0]?.foundBy, unreadable.logs.some((l) => l.includes('could not be read') && l.includes(JOBS) && l.includes('HTTP 403'))], ['success', 'unread', 'list', true], unreadable.logs.join(' | '));
      const foreign = await drive({ ...OK_RUN, notes: named(note(1, 'issue_create', 20998, UI)), store: { ...blindList, [ISSUES]: { status: 200, json: [CARD] } } }, { stroke: create });
      t('an annotation whose url names another repository than the create landed on is ignored — said — and the list finds the card', [foreign.state, foreign.annotations?.rows, foreign.readBack?.rows?.[0]?.foundBy, foreign.logs.some((l) => l.includes('is ignored') && l.includes(`names ${UI}`))], ['success', [], 'list', true]);

      // Past the cap: the platform keeps ten notices per step, so a later action may carry none — that one falls back alone.
      const CARD2 = { id: 9, number: 20999, title: 'Card', created_at: at(4_000), body: B };
      const two = await drive({ ...OK_RUN, notes: named(note(1, 'issue_create', 20998)), store: { [ONE]: { status: 200, json: CARD }, [ISSUES]: { status: 200, json: [CARD2, CARD] } } }, { stroke: strokeOf([{ op: 'issue_create', title: 'Card', body: B }, { op: 'issue_create', title: 'Card', body: B }]) });
      t('two creates, only the first annotated: the first read at its number, the second found by the list — never the first one\'s issue again', [two.state, two.readBack?.rows?.map((r) => [r.action, r.where, r.foundBy])], ['success', [[1, `${REPO}#20998`, 'annotation'], [2, `${REPO}#20999`, 'list']]]);

      const plain = await drive(OK_RUN, { stroke: strokeOf([{ op: 'labels_add', issue: 1, labels: ['a'] }]) });
      t('a stroke with no op that creates or moves a card reads NO jobs and NO annotations', [plain.state, plain.annotations?.state, calls(plain, JOBS), calls(plain, NOTES)], ['success', 'none', 0, 0]);
      const move = await drive({ ...OK_RUN, notes: named(note(1, 'transfer', 31, UI)) }, { stroke: strokeOf([{ op: 'transfer', issue: 7, target_repo: UI }]) });
      t('a transfer stroke reads them (it carries no body, so nothing is read back) and hands its row on for issue-transfer', [move.state, move.readBack?.state, move.annotations?.rows], ['success', 'none', [{ action: 1, op: 'transfer', number: 31, url: `https://github.test/${UI}/issues/31`, repo: UI }]]);

      const P = (action, op, number, repo = REPO) => parseRelayAnnotation(note(action, op, number, repo).message);
      const mixed = { repo: REPO, actions: [{ op: 'issue_create', title: 'a', body: 'b' }, { op: 'comment', issue: 1, body: 'c' }, { op: 'issue_create', title: 'd', body: 'e' }] };
      const matched = matchRunAnnotations(mixed, [P(1, 'issue_create', 5), P(1, 'issue_create', 5), P(2, 'issue_create', 6), P(4, 'issue_create', 7), P(3, 'issue_create', 8), P(3, 'issue_create', 9)]);
      t(
        'the matcher: an identical repeat is one row; an index holding another op, or no action, is ignored; two DIFFERENT rows for one action are both ignored — a reader never picks between two answers',
        [matched.rows.map((r) => [r.action, r.number]), matched.ignored.map((r) => [r.action, r.number])],
        [[[1, 5]], [[2, 6], [4, 7], [3, 8], [3, 9]]],
      );
      t('a job\'s check run id: from its check_run_url, else its own id, else none', [checkRunIdOf(JOB), checkRunIdOf({ id: 77 }), checkRunIdOf({})], [4200, 77, null]);

      // The CLI: --json carries the numbers a seat could not read before, and how each read-back found its object.
      writeFileSync(join(dir, 'create.json'), JSON.stringify([{ op: 'issue_create', title: 'Card', body: B }]), 'utf8');
      let nowMs = T0;
      const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
      const out = [];
      const [log, err] = [console.log, console.error];
      console.log = (l) => out.push(String(l));
      console.error = () => {};
      let code;
      try {
        code = await main(['--repo', REPO, '--actions-file', join(dir, 'create.json'), '--request-id', 'fw-test-1', '--json'], {
          env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
          send: { fetch: platform({ ...OK_RUN, notes: named(note(1, 'issue_create', 20998)), store: blindList }, [], clock), pace: paceFor(join(dir, `pace-cli-${paceCase++}.jsonl`)), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: () => {}, ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
        });
      } finally {
        [console.log, console.error] = [log, err];
      }
      const json = out.length ? JSON.parse(out[out.length - 1]) : null;
      t('the CLI: exit 0, and --json names the annotated number and url and that the read-back found it by the annotation', [code, json?.annotations, json?.read_back?.[0]?.found_by], [EXIT_OK, [{ action: 1, op: 'issue_create', number: 20998, url: URL98 }], 'annotation']);
    }

    // ── the wiring ──────────────────────────────────────────────────────────
    battery('the wiring: the POST is paced and on the roster, the reads are not, the token never reaches the log');
    {
      const { WIRED_WRITE_TOOLS } = await import('../write-pace.mjs');
      const own = readReal(SELF_PATH, 'utf8');
      t('write-pace lists this file among the wired write tools', WIRED_WRITE_TOOLS.includes('scripts/pm/fleet-write/dispatch.mjs'));
      t('this file calls both halves, guarded by the write-verb predicate', own.includes('paceWrite(') && own.includes('noteResponse(') && own.includes('isWriteMethod('));
      const records = readReal(paceFile, 'utf8');
      t('the dispatches above were paced; the run-list, run and read-back reads were not', [records.includes('fleet-write dispatch POST'), records.includes('fleet-write dispatch GET')], [true, false]);
      t('⛔ and the token never reached the throttle\'s log', records.includes(TOKEN), false);
      const entry = own.slice(own.lastIndexOf('if (isEntrypoint(import.meta.url))'));
      t('⛔ the entry settles before main runs — no top-level await on main — so the read-back\'s import of post-stamped (which imports this file) cannot wait on it', [/\bawait\s+main\(/u.test(entry), /main\(process\.argv\.slice\(2\)\)\.then\(/u.test(entry)], [false, true]);
    }

    // ── the CLI ─────────────────────────────────────────────────────────────
    battery('the CLI: a dry run sends nothing, usage, the exit ladder, the session derived from the container, a route read behind a dead proxy refuses');
    {
      writeFileSync(join(dir, 'actions.json'), JSON.stringify(ACTIONS), 'utf8');
      writeFileSync(join(dir, 'bad.json'), JSON.stringify([{ op: 'merge', pull: 1 }]), 'utf8');
      // The container variable is CLEARED in the base env: this self-test runs inside cloud containers too, and an inherited value would derive a session where a case expects none.
      const env = (extra) => ({ ...process.env, GITHUB_TOKEN: TOKEN, GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', OS_PM_WRITE_PACE_FILE: join(dir, 'cli-pace.jsonl'), [SESSION_ENV]: SESSION, [CONTAINER_SESSION_ENV]: '', ...extra });
      const spawn = (args, extra = {}) => spawnSync(process.execPath, [SELF_PATH, ...args], { encoding: 'utf8', env: env(extra) });
      const dry = spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'actions.json'), '--dry-run']);
      t('--dry-run packs, prints the payload and sends nothing (exit 0, no pace record)', [dry.status, dry.stdout.includes('"event_type"') && dry.stdout.includes('fw-'), existsSync(join(dir, 'cli-pace.jsonl'))], [EXIT_OK, true, false], dry.stderr.slice(-300));
      t('a refused actions file is usage (2) with the reasons, nothing sent', [spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'bad.json'), '--dry-run']).status, spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'bad.json'), '--dry-run']).stderr.includes('REFUSED')], [EXIT_USAGE, true]);
      t('no --actions-file is usage', spawn(['--repo', 'objectstack-ai/objectstack']).status, EXIT_USAGE);
      t('an unknown flag is usage', spawn(['--repo', 'o/r', '--actions-file', join(dir, 'actions.json'), '--dry-run', '--bogus']).status, EXIT_USAGE);
      const noSession = spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'actions.json'), '--dry-run'], { [SESSION_ENV]: '' });
      t('no session from either source is exit 3 naming both variables — even on a dry run, the envelope needs it', [noSession.status, noSession.stderr.includes(SESSION_ENV) && noSession.stderr.includes(CONTAINER_SESSION_ENV)], [EXIT_PREREQUISITE, true]);
      const derivedDry = spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'actions.json'), '--dry-run'], { [SESSION_ENV]: '', [CONTAINER_SESSION_ENV]: 'cse_01ABCDEFGHJKMNPQRSTVWXYZ' });
      t('⭐ no OS_FLEET_SESSION but the container variable: the dry run packs the DERIVED session onto the envelope, exit 0', [derivedDry.status, derivedDry.status === EXIT_OK ? JSON.parse(derivedDry.stdout).client_payload.session : derivedDry.stderr.slice(-200)], [EXIT_OK, SESSION]);
      const malformedContainer = spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'actions.json'), '--dry-run'], { [SESSION_ENV]: '', [CONTAINER_SESSION_ENV]: 'cse_' });
      t('a malformed container variable derives nothing: exit 3, the line saying it is malformed', [malformedContainer.status, malformedContainer.stderr.includes('malformed')], [EXIT_PREREQUISITE, true]);
      t('⛔ no spawned run printed the token', [dry, noSession, derivedDry, malformedContainer].some((r) => `${r.stdout}${r.stderr}`.includes(TOKEN)), false);
      const routeOut = spawn(['--route'], { [CLOUD_DISCRIMINATOR]: '', [TRANSPORT_ENV]: '' });
      t('--route prints ONE JSON line with the transport and its reason, exit 0 — outside a cloud container: direct', [routeOut.status, JSON.parse(routeOut.stdout.trim()).transport, JSON.parse(routeOut.stdout.trim()).failed], [EXIT_OK, 'direct', 'cloud']);
      const routeLive = spawn(['--route'], { [CLOUD_DISCRIMINATOR]: '1', [TRANSPORT_ENV]: '', [RELAY_LIVE_OVERRIDE_ENV]: '1' });
      t('…and under all three conditions (the relay stood in by the test override): dispatch, no network, the session and its source printed', [routeLive.status, JSON.parse(routeLive.stdout.trim()).transport, JSON.parse(routeLive.stdout.trim()).session, JSON.parse(routeLive.stdout.trim()).session_source], [EXIT_OK, 'dispatch', SESSION, SESSION_ENV]);
      const routeDerived = spawn(['--route'], { [CLOUD_DISCRIMINATOR]: '1', [TRANSPORT_ENV]: '', [RELAY_LIVE_OVERRIDE_ENV]: '1', [SESSION_ENV]: '', [CONTAINER_SESSION_ENV]: 'cse_01ABCDEFGHJKMNPQRSTVWXYZ' });
      t('⭐ --route with NO OS_FLEET_SESSION in a cloud container: "transport":"dispatch" with the DERIVED session, its source the container variable', [routeDerived.status, JSON.parse(routeDerived.stdout.trim()).transport, JSON.parse(routeDerived.stdout.trim()).session, JSON.parse(routeDerived.stdout.trim()).session_source], [EXIT_OK, 'dispatch', SESSION, CONTAINER_SESSION_ENV]);
      // End to end through the real re-exec: a proxy that answers nothing. The child carries the flag, the read gets no answer, the answer is a refusal.
      const routeDeadProxy = spawn(['--route'], { [CLOUD_DISCRIMINATOR]: '1', [TRANSPORT_ENV]: '', HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', OS_FLEET_DISPATCH_PROXY_REARMED: '' });
      const deadOut = routeDeadProxy.stdout.trim() ? JSON.parse(routeDeadProxy.stdout.trim()) : null;
      t(`⭐ --route behind a proxy that answers nothing: the process re-execs with ${PROXY_FLAG}, the read gets no answer, and the verdict is exit 3 with the error naming it — never direct`, [routeDeadProxy.status, deadOut?.transport ?? null, (deadOut?.error ?? '').includes('no answer'), routeDeadProxy.stderr.includes(PROXY_FLAG)], [EXIT_PREREQUISITE, null, true, true], routeDeadProxy.stderr.slice(-300));
    }

    // ── retired lane aliases at the seat's door ─────────────────────────────
    battery("retired lane aliases at the seat's door: a domain:engine / services / cli / rest label on labels_add, issue_create or pr_create is written as domain:server and said on stderr, a dry run included; a live domain:* label, a non-lane label and labels_remove pass untouched; the rewrite never refuses");
    {
      const RW = (labels) => rewriteRetiredLaneLabels(labels);
      t('each of the four retired spellings is written as domain:server, one rewrite row each', ['domain:engine', 'domain:services', 'domain:cli', 'domain:rest'].map((l) => [RW([l]).labels.join(), RW([l]).rewrites.length]), [['domain:server', 1], ['domain:server', 1], ['domain:server', 1], ['domain:server', 1]]);
      t('the rows read from the ONE alias map, never a copy: every key it names is rewritten to its value', Object.entries(LANE_LABEL_ALIASES).every(([from, to]) => RW([from]).labels[0] === to && RW([from]).rewrites[0].from === from), true);
      t('control: a live domain:* label passes untouched, no row', [RW(['domain:server', 'domain:spec', 'domain:skills']).labels, RW(['domain:server', 'domain:spec', 'domain:skills']).rewrites], [['domain:server', 'domain:spec', 'domain:skills'], []]);
      t('control: a non-lane label and a retired-looking prefix pass untouched', RW(['pm:queue', 'domain:engine-core', 'repo:cloud']).labels, ['pm:queue', 'domain:engine-core', 'repo:cloud']);
      t('a duplicate the rewrite made collapses to one, in either order — so the validator sees no "named twice"', [RW(['domain:engine', 'domain:server']).labels, RW(['domain:server', 'domain:cli', 'pm:queue']).labels, RW(['domain:engine', 'domain:cli']).labels], [['domain:server'], ['domain:server', 'pm:queue'], ['domain:server']]);
      t('…while a duplicate the caller wrote is left for the validator, as before', RW(['a', 'a']).labels, ['a', 'a']);
      t('the read-back words name both spellings and why', retiredLaneRewriteLine({ from: 'domain:engine', to: 'domain:server' }), 'label domain:engine → domain:server (retired alias)');
      const acts = rewriteRetiredLaneActions([
        { op: 'labels_add', issue: 1, labels: ['domain:engine', 'pm:queue'] },
        { op: 'labels_remove', issue: 1, labels: ['domain:engine'] },
        { op: 'issue_create', title: 't', body: 'b', labels: ['domain:rest'] },
        { op: 'pr_create', title: 't', head: 'h', base: 'main', labels: ['domain:cli'] },
        { op: 'comment', issue: 1, body: 'domain:engine' },
      ]);
      t('labels_add, issue_create and pr_create are rewritten; ⛔ labels_remove keeps the retired name it must take off; a body is never read', acts.actions.map((a) => a.labels ?? a.body), [['domain:server', 'pm:queue'], ['domain:engine'], ['domain:server'], ['domain:server'], 'domain:engine']);
      t('…each row naming its 1-based action and op', acts.rewrites.map((r) => `${r.action}:${r.op}:${r.from}`), ['1:labels_add:domain:engine', '3:issue_create:domain:rest', '4:pr_create:domain:cli']);
      t('…and the rewritten stroke still packs through the shared validator', packRequest({ repo: 'objectstack-ai/objectstack', session: SESSION, actions: rewriteRetiredLaneActions([{ op: 'labels_add', issue: 1, labels: ['domain:engine', 'domain:server'] }]).actions }).ok, true);
      t('a stroke with no alias is handed back as the same objects, nothing rewritten', (() => { const a = [{ op: 'labels_add', issue: 1, labels: ['x'] }]; const r = rewriteRetiredLaneActions(a); return [r.actions[0] === a[0], r.rewrites.length]; })(), [true, 0]);
      t('the adding ops are exactly three and each carries labels in the table; labels_remove is not one', [[...RETIRED_LANE_REWRITE_OPS], RETIRED_LANE_REWRITE_OPS.every((op) => [...OPS[op].required, ...OPS[op].optional].includes('labels')), RETIRED_LANE_REWRITE_OPS.includes('labels_remove')], [['labels_add', 'issue_create', 'pr_create'], true, false]);
      writeFileSync(join(dir, 'lane-alias.json'), JSON.stringify([{ op: 'labels_add', issue: 7, labels: ['domain:engine', 'tooling'] }]), 'utf8');
      const laneEnv = { ...process.env, GITHUB_TOKEN: TOKEN, GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', OS_PM_WRITE_PACE_FILE: join(dir, 'lane-pace.jsonl'), [SESSION_ENV]: SESSION, [CONTAINER_SESSION_ENV]: '' };
      const laneDry = spawnSync(process.execPath, [SELF_PATH, '--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'lane-alias.json'), '--dry-run'], { encoding: 'utf8', env: laneEnv });
      const laneSent = laneDry.status === EXIT_OK ? JSON.parse(laneDry.stdout).client_payload.actions[0].labels : laneDry.stderr.slice(-300);
      t('end to end through the CLI: the dry run exits 0, its payload carries domain:server, and stderr says the rewrite', [laneDry.status, laneSent, laneDry.stderr.includes('fleet-write/dispatch: action 1 (labels_add): label domain:engine → domain:server (retired alias)')], [EXIT_OK, ['domain:server', 'tooling'], true]);
    }

    // ── the signature at the seat's door ────────────────────────────────────
    battery("the signature at the seat's door: a comment_edit or issue_patch body opens with the seat's signature line or the file is usage (2), nothing packed; generated, body-less and the other doors' ops are left alone");
    {
      const SIG = `domain:skills#2 · os-justin · ${SESSION}`;
      const ROWS = (actions) => unsignedEditBodies(actions).map((r) => `${r.action}:${r.op}`);
      t('an unsigned comment_edit body and an unsigned issue_patch body are both named, by 1-based action and op', ROWS([{ op: 'comment_edit', comment_id: 7, body: 'Edited.' }, { op: 'issue_patch', issue: 3, body: 'Seat post\n' }]), ['1:comment_edit', '2:issue_patch']);
      t('…each row carries the line it read and why', unsignedEditBodies([{ op: 'comment_edit', comment_id: 7, body: '\n\nEdited.' }])[0]?.line, 'Edited.');
      t('signed bodies pass, blank lines above the signature included', ROWS([{ op: 'comment_edit', comment_id: 7, body: `${SIG}\nEdited.` }, { op: 'issue_patch', issue: 3, body: `\n${SIG}\n\nSeat post` }]), []);
      t('⛔ a signature on a LATER line is not one: the first non-empty line decides', ROWS([{ op: 'issue_patch', issue: 3, body: `Seat post\n${SIG}` }]), ['1:issue_patch']);
      // The seat mark (ruling record 7249169754): the refusal prints `LANE@ACCOUNT` as the shape to write; an old `LANE#N` body still reads.
      t('⭐ both seat marks open an edit body: one signed `LANE@ACCOUNT` passes as the `LANE#N` one does', ROWS([{ op: 'comment_edit', comment_id: 7, body: `repo:objectstack@os-justin · os-justin · ${SESSION}\nEdited.` }, { op: 'issue_patch', issue: 3, body: `repo:objectstack#5 · os-justin · ${SESSION}\nSeat post` }]), []);
      t('⛔ account X signing account Y\'s seat is refused, named a near miss — the body is never packed as Y\'s seat', (() => { const rows = unsignedEditBodies([{ op: 'issue_patch', issue: 3, body: `repo:objectstack@os-justin · os-elon · ${SESSION}\nSeat post` }]); return [rows.map((r) => `${r.action}:${r.op}`), rows[0]?.why.includes('only that same account signs')]; })(), [['1:issue_patch'], true]);
      t('an issue_patch that carries no body (a close) is not judged', ROWS([{ op: 'issue_patch', issue: 3, state: 'closed', state_reason: 'completed' }]), []);
      t("the other doors' ops are not judged here — comment and issue_create refuse at post-stamped and issue-create, pr_create's first line is `Fixes #n`", ROWS([{ op: 'comment', issue: 1, body: 'x' }, { op: 'issue_create', title: 't', body: 'x' }, { op: 'pr_create', title: 't', head: 'h', base: 'main', body: 'Fixes #1' }]), []);
      t('the roster body is generated, and exempt by the marker its generator writes — imported, never restated', [GENERATED_BODY_MARKERS.includes(ROSTER_MARKER), ROWS([{ op: 'issue_patch', issue: 9, body: `${ROSTER_MARKER}\n\n| seat | holder |` }])], [true, []]);
      t('…and a body that only MENTIONS the marker below its first line is not generated', ROWS([{ op: 'issue_patch', issue: 9, body: `Notes\n${ROSTER_MARKER}` }]), ['1:issue_patch']);
      t('the judged ops are exactly the two edit ops, and both are in the table with a body', [[...SIGNED_EDIT_OPS], SIGNED_EDIT_OPS.every((op) => OPS[op] && [...OPS[op].required, ...OPS[op].optional].includes('body'))], [['comment_edit', 'issue_patch'], true]);
      writeFileSync(join(dir, 'sig-unsigned.json'), JSON.stringify([{ op: 'labels_add', issue: 3, labels: ['a'] }, { op: 'issue_patch', issue: 3, body: 'Seat post\n' }]), 'utf8');
      writeFileSync(join(dir, 'sig-signed.json'), JSON.stringify([{ op: 'issue_patch', issue: 3, body: `${SIG}\nSeat post\n` }]), 'utf8');
      const env = (extra) => ({ ...process.env, GITHUB_TOKEN: TOKEN, GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', OS_PM_WRITE_PACE_FILE: join(dir, 'sig-pace.jsonl'), [SESSION_ENV]: SESSION, [CONTAINER_SESSION_ENV]: '', ...extra });
      const spawn = (args, extra = {}) => spawnSync(process.execPath, [SELF_PATH, ...args], { encoding: 'utf8', env: env(extra) });
      const refused = spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'sig-unsigned.json'), '--dry-run']);
      t('⭐ the CLI refuses the unsigned file on a DRY RUN: usage (2), the refusal names action 2 and the shape, and no payload is printed', [refused.status, refused.stderr.includes("action 2 (issue_patch)'s body opens with no signature line") && refused.stderr.includes('LANE@ACCOUNT · ACCOUNT · SESSION'), refused.stdout.includes('"event_type"')], [EXIT_USAGE, true, false], refused.stderr.slice(-300));
      const noSession = spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'sig-unsigned.json'), '--dry-run'], { [SESSION_ENV]: '' });
      t('…judged on the file as handed, before the session: the same refusal with no session in the environment', [noSession.status, noSession.stderr.includes('no signature line')], [EXIT_USAGE, true]);
      const signed = spawn(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'sig-signed.json'), '--dry-run']);
      t('the signed file packs as before: exit 0, the payload printed, the body sent exactly as written', [signed.status, signed.status === EXIT_OK ? JSON.parse(signed.stdout).client_payload.actions[0].body.split('\n')[0] : null], [EXIT_OK, SIG], signed.stderr.slice(-300));
      t('structural: the check runs in main right after the file is parsed, before the session and the packer', (() => {
        const src = readReal(SELF_PATH, 'utf8');
        // lastIndexOf: this very case spells the needle above `main`, so the first hit is the test, not the function.
        const body = src.slice(src.lastIndexOf('export async function main('));
        const at = body.indexOf('unsignedEditBodies(actions)');
        return at > body.indexOf('JSON.parse(readFileSync(opts.actionsFile') && at < body.indexOf('const session = opts.session') && at < body.indexOf('packRequest(');
      })());
    }

    // ── a raw comment carrying a record's tier (#33715) ──────────────────────
    battery(RECORD_TIER_BATTERY);
    {
      const { CONTRACT_REVIEW_TIER: TIER, CONTRACT_REVIEW_TIER_NAME: TIER_NAME, TIER_DEFAULT_NAME } = await import('../dispatch-gates.mjs');
      const judge = await loadRecordTierJudge();
      const SIG = `domain:skills#1 · os-project-manager · ${SESSION}`;
      const OTHER = 'other-model-for-the-self-test';
      const REC = (tierName) => [SIG, '', '## Contract review', '', `Served-tier: \`${tierName}\``, 'Head-sha: `0123456789abcdef0123456789abcdef01234567`', 'Local-runs: none', '', '**VERDICT: PASS**'].join('\n');
      const NOTE = `${SIG}\n\nA note: a record carries \`Served-tier: ${TIER_NAME}\` on its own line.`;
      const turn = (model) => JSON.stringify({ type: 'assistant', requestedModel: model, message: { role: 'assistant', model, content: [] } });
      const atTier = join(dir, 'tier-at.output');
      const offTier = join(dir, 'tier-off.output');
      const missing = join(dir, 'tier-missing.output');
      writeFileSync(atTier, [JSON.stringify({ type: 'user', message: { content: 'review' } }), turn(TIER), turn(TIER)].join('\n'), 'utf8');
      writeFileSync(offTier, [JSON.stringify({ type: 'user', message: { content: 'review' } }), turn(TIER), turn(OTHER)].join('\n'), 'utf8');
      const J = (actions) => judgeRecordTierEvidence(actions, judge.refusalOf, judge.claimOf);
      const rows = (r) => r.refused.map((x) => `${x.action}:${x.op}:${x.kind}`);
      const bare = J([{ op: 'comment', issue: 7, body: REC(TIER_NAME) }]);
      t('⛔ a comment whose body is a record naming the tier, with NO tier_evidence, is refused — action 1, a record row', [rows(bare), bare.refused[0]?.why.includes('tier_evidence')], [['1:comment:record'], true]);
      const good = J([{ op: 'comment', issue: 7, body: REC(TIER_NAME), tier_evidence: atTier }]);
      t('⭐ …and passes on a transcript served at the tier throughout — read, judged, and the key taken off: the action leaves as op, issue and body alone', [rows(good), good.read, Object.keys(good.actions[0])], [[], [{ action: 1, op: 'comment', judged: true }], ['op', 'issue', 'body']]);
      const off = J([{ op: 'comment', issue: 7, body: REC(TIER_NAME), tier_evidence: offTier }]);
      t("⛔ an OFF-TIER transcript is refused, on verify-review-tier's own verdict", [rows(off), off.refused[0]?.why.startsWith('verify-review-tier: REFUSED')], [['1:comment:record'], true]);
      t('⛔ fail closed: a transcript that cannot be read is refused (a record row), and one named by an empty string or a non-string is refused (a key row)', [rows(J([{ op: 'comment', issue: 7, body: REC(TIER_NAME), tier_evidence: missing }])), rows(J([{ op: 'comment', issue: 7, body: REC(TIER_NAME), tier_evidence: '' }, { op: 'comment', issue: 7, body: REC(TIER_NAME), tier_evidence: 17 }]))], [['1:comment:record'], ['1:comment:key', '2:comment:key']]);
      const { TIER_DECLARED_LINE } = await import('../record-recognisers.mjs');
      const { mkdirSync } = await import('node:fs');
      const DECLARED = REC(TIER_NAME).replace(/^(Served-tier: .*)$/mu, `$1\n${TIER_DECLARED_LINE}`);
      // The host probe reads HOME: a fake one with no session transcript, and one that keeps one (review 7463721907, S2).
      const bareHome = join(dir, 'home-bare');
      mkdirSync(join(bareHome, '.claude', 'projects', '-home-user'), { recursive: true });
      const keptHome = join(dir, 'home-kept');
      mkdirSync(join(keptHome, '.claude', 'projects', '-home-user'), { recursive: true });
      writeFileSync(join(keptHome, '.claude', 'projects', '-home-user', 'SESSION.jsonl'), '{}\n', 'utf8');
      const onHome = (home, fn) => {
        const saved = [process.env.HOME, process.env.CLAUDE_CONFIG_DIR];
        process.env.HOME = home;
        delete process.env.CLAUDE_CONFIG_DIR;
        try {
          return fn();
        } finally {
          if (saved[0] === undefined) delete process.env.HOME; else process.env.HOME = saved[0];
          if (saved[1] !== undefined) process.env.CLAUDE_CONFIG_DIR = saved[1];
        }
      };
      const declaredBare = onHome(bareHome, () => J([{ op: 'comment', issue: 7, body: DECLARED }]));
      t('⭐ DECLARED (ruling 7463159328): on a host keeping no session transcript, a record carrying the line passes with NO tier_evidence, the very object handed', [rows(declaredBare), declaredBare.read, DECLARED.includes(TIER_DECLARED_LINE)], [[], [], true]);
      const declaredKept = onHome(keptHome, () => J([{ op: 'comment', issue: 7, body: DECLARED }]));
      t('⛔ …and on a host that keeps one it is refused, a record row saying why', [rows(declaredKept), declaredKept.refused[0]?.why.includes('keeps a session transcript')], [['1:comment:record'], true]);
      t('⛔ a transcript handed WITH the line is opened and refused, whatever it reads — at tier, off tier or unreadable', onHome(bareHome, () => [rows(J([{ op: 'comment', issue: 7, body: DECLARED, tier_evidence: atTier }])), rows(J([{ op: 'comment', issue: 7, body: DECLARED, tier_evidence: offTier }])), rows(J([{ op: 'comment_edit', comment_id: 9, body: DECLARED, tier_evidence: missing }]))]), [['1:comment:record'], ['1:comment:record'], ['1:comment_edit:record']]);
      // The same ruling on the analysis half: a decision analysis (an `Analysed-by:` line) carrying the line directly
      // under its `Served-tier:` reaches this door as a comment, and is judged by the same reader the same three ways.
      const DECLARED_ANALYSIS = [SIG, '', `Served-tier: \`${TIER_NAME}\``, TIER_DECLARED_LINE, 'Analysed-by: `session_01AnalysisWriterFixture7Q`', '', 'Background prose.'].join('\n');
      const analysisBare = onHome(bareHome, () => J([{ op: 'comment', issue: 7, body: DECLARED_ANALYSIS }]));
      t('⭐ DECLARED analysis: on a host keeping no session transcript, a decision analysis carrying the line passes with NO tier_evidence', [judge.claimOf(DECLARED_ANALYSIS), rows(analysisBare), analysisBare.read], ['analysis', [], []]);
      const analysisKept = onHome(keptHome, () => J([{ op: 'comment', issue: 7, body: DECLARED_ANALYSIS }]));
      t('⛔ …and on a host that keeps one it is refused, a record row saying why', [rows(analysisKept), analysisKept.refused[0]?.why.includes('keeps a session transcript')], [['1:comment:record'], true]);
      t('⛔ a transcript handed WITH the analysis\'s line is refused, whatever it reads — at tier or off tier', onHome(bareHome, () => [rows(J([{ op: 'comment', issue: 7, body: DECLARED_ANALYSIS, tier_evidence: atTier }])), rows(J([{ op: 'comment_edit', comment_id: 9, body: DECLARED_ANALYSIS, tier_evidence: offTier }]))]), [['1:comment:record'], ['1:comment_edit:record']]);
      // Review 7471291322, M1 at this door: the door and the queue guard agree on what is a contract-review record. A
      // declared analysis with an on-head PASS record under a line only the analysis reading takes for a fence.
      const { latestContractReviewOnHead } = await import('../check-half-states.mjs');
      const { readsTierDeclared } = await import('../record-recognisers.mjs');
      const HEAD = '0123456789abcdef0123456789abcdef01234567';
      const SPLIT = (fence) => [DECLARED_ANALYSIS, '', fence, '## Contract review', '', `Served-tier: \`${TIER_NAME}\``, `Head-sha: \`${HEAD}\``, 'Local-runs: none', '', '**VERDICT: PASS**', fence].join('\n');
      const SPLITS = ['```a`b', '\t```'].map(SPLIT);
      t('M1 fixture: each split body is an analysis to this door, a PASS record on the head to the guard\'s locator, and undeclared to the guard\'s `readsTierDeclared(body)`', SPLITS.map((body) => [judge.claimOf(body), latestContractReviewOnHead([{ id: 1, body, created_at: '2026-12-07T04:00:00Z' }], HEAD)?.verdict, readsTierDeclared(body)]), [['analysis', 'PASS', false], ['analysis', 'PASS', false]]);
      const splitBare = onHome(bareHome, () => SPLITS.map((body) => J([{ op: 'comment', issue: 7, body }])));
      t('⛔ M1: on a host keeping no session transcript, neither split body passes on the declared line — a record row naming the heading', splitBare.map((r) => [rows(r), r.refused[0]?.why.includes('## Contract review` heading line')]), [[['1:comment:record'], true], [['1:comment:record'], true]]);
      t('⭐ M1: …each passes on a transcript at the tier and is refused off it; N2: the refusal names a decision analysis, not a record', onHome(bareHome, () => SPLITS.map((body) => [rows(J([{ op: 'comment_edit', comment_id: 9, body, tier_evidence: atTier }])), rows(J([{ op: 'comment', issue: 7, body, tier_evidence: offTier }]))])).concat([splitBare[0].refused.length > 0 && recordTierRefusalText(splitBare[0].refused[0], TIER_NAME).includes("'s body is a decision analysis declaring")]), [[[], ['1:comment:record']], [[], ['1:comment:record']], true]);
      t('structural: main hands the judge post-stamped\'s recordTierClaim as claimOf', [judge.claimOf === (await import('../post-stamped.mjs')).recordTierClaim, /judgeRecordTierEvidence\(actions, judge\.refusalOf, judge\.claimOf\)/u.test(readReal(SELF_PATH, 'utf8'))], [true, true]);
      const plain = [{ op: 'comment', issue: 7, body: NOTE }, { op: 'comment', issue: 7, body: REC(TIER_DEFAULT_NAME) }];
      const passed = J(plain);
      t('⭐ a body that is NOT a record (one that only mentions the line) and a record naming ANOTHER tier pass unchanged, with no evidence — the very objects handed', [rows(passed), passed.read, passed.actions[0] === plain[0] && passed.actions[1] === plain[1]], [[], [], true]);
      const unread = J([{ op: 'comment', issue: 7, body: NOTE, tier_evidence: missing }]);
      t('a key on a body that names no tier is NEVER opened (a missing file passes) and is taken off, said as not judged', [rows(unread), unread.read, Object.keys(unread.actions[0])], [[], [{ action: 1, op: 'comment', judged: false }], ['op', 'issue', 'body']]);
      t('⛔ comment_edit is held to the same rule both ways: refused bare and off-tier, passed at the tier', [rows(J([{ op: 'comment_edit', comment_id: 9, body: REC(TIER_NAME) }])), rows(J([{ op: 'comment_edit', comment_id: 9, body: REC(TIER_NAME), tier_evidence: offTier }])), rows(J([{ op: 'comment_edit', comment_id: 9, body: REC(TIER_NAME), tier_evidence: atTier }]))], [['1:comment_edit:record'], ['1:comment_edit:record'], []]);
      t("⛔ tier_evidence on any other op is refused; an issue_patch body carrying a record is a card body, untouched — post-stamped's own scope", [rows(J([{ op: 'labels_add', issue: 7, labels: ['x'], tier_evidence: atTier }])), rows(J([{ op: 'issue_patch', issue: 7, body: REC(TIER_NAME) }]))], [['1:labels_add:key'], []]);
      t('the judged ops are exactly the two that write a comment, both in the table with a body', [[...TIER_EVIDENCE_OPS], TIER_EVIDENCE_OPS.every((op) => OPS[op] && OPS[op].required.includes('body'))], [['comment', 'comment_edit'], true]);
      const texts = [...bare.refused, ...off.refused].map((r) => recordTierRefusalText(r, judge.tierName));
      t('⛔ no refusal carries a model identifier or the transcript path; a comment\'s names post-stamped and the key, and the tier by its NAME', [texts.some((x) => x.includes(TIER) || x.includes(OTHER) || x.includes(dir)), texts.every((x) => x.includes('post-stamped.mjs') && x.includes('"tier_evidence"') && x.includes(`Served-tier: ${TIER_NAME}`))], [false, true]);
      writeFileSync(join(dir, 'tier-bare.json'), JSON.stringify([{ op: 'comment', issue: 7, body: REC(TIER_NAME) }]), 'utf8');
      writeFileSync(join(dir, 'tier-good.json'), JSON.stringify([{ op: 'comment', issue: 7, body: REC(TIER_NAME), tier_evidence: atTier }]), 'utf8');
      writeFileSync(join(dir, 'tier-off.json'), JSON.stringify([{ op: 'comment', issue: 7, body: REC(TIER_NAME), tier_evidence: offTier }]), 'utf8');
      const env = (extra) => ({ ...process.env, GITHUB_TOKEN: TOKEN, GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', OS_PM_WRITE_PACE_FILE: join(dir, 'tier-pace.jsonl'), [SESSION_ENV]: SESSION, [CONTAINER_SESSION_ENV]: '', ...extra });
      const spawn = (file, extra = {}) => spawnSync(process.execPath, [SELF_PATH, '--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, file), '--dry-run'], { encoding: 'utf8', env: env(extra) });
      const cliBare = spawn('tier-bare.json');
      t('⭐ the CLI refuses the bare record on a DRY RUN: usage (2), the refusal names action 1, post-stamped and the key, and no payload is printed', [cliBare.status, cliBare.stderr.includes("action 1 (comment)'s body is a `## Contract review` record") && cliBare.stderr.includes('post-stamped.mjs') && cliBare.stderr.includes('"tier_evidence"'), cliBare.stdout.includes('"event_type"')], [EXIT_USAGE, true, false], cliBare.stderr.slice(-300));
      const cliNoSession = spawn('tier-bare.json', { [SESSION_ENV]: '' });
      t('…judged on the file as handed, before the session: the same refusal with no session in the environment', [cliNoSession.status, cliNoSession.stderr.includes('without evidence that passes')], [EXIT_USAGE, true]);
      const cliGood = spawn('tier-good.json');
      const goodPayload = cliGood.status === EXIT_OK ? JSON.parse(cliGood.stdout).client_payload.actions : null;
      t('⭐ with tier_evidence at the tier the dry run packs: exit 0, the action as op, issue and body, and NEITHER the path NOR the model anywhere in the payload', [cliGood.status, goodPayload?.map((a) => Object.keys(a)), cliGood.stdout.includes(atTier) || cliGood.stdout.includes(TIER), cliGood.stderr.includes('passes verify-review-tier')], [EXIT_OK, [['op', 'issue', 'body']], false, true], cliGood.stderr.slice(-300));
      const cliOff = spawn('tier-off.json');
      t('⛔ an off-tier transcript through the CLI: usage (2), nothing printed to stdout', [cliOff.status, cliOff.stdout], [EXIT_USAGE, ''], cliOff.stderr.slice(-300));
      const keepErr = console.error;
      const printed = [];
      console.error = (l) => printed.push(String(l));
      let unloaded;
      try {
        unloaded = await main(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'tier-good.json'), '--dry-run'], { env: { [SESSION_ENV]: SESSION }, recordTierJudge: async () => { throw new Error('fixture: no reader'); } });
      } finally {
        console.error = keepErr;
      }
      t('⛔ fail closed: a reader that does not load is PREREQUISITE NOT MET (3), never a pass', [unloaded, printed.some((l) => l.includes('PREREQUISITE NOT MET') && l.includes('record-tier reader'))], [EXIT_PREREQUISITE, true]);
      t("structural: the reader is post-stamped's recordTierEvidenceRefusal, loaded, and ⛔ no record or transcript reader is restated in this file", [judge.refusalOf === (await import('../post-stamped.mjs')).recordTierEvidenceRefusal, /function\s+(readServedTier|judgeReviewTranscript|verifyReviewTranscriptFile|recordTierEvidenceRefusal)\b/u.test(readReal(SELF_PATH, 'utf8'))], [true, false]);
      t('structural: the check runs in main after the file is parsed and BEFORE the session and the packer', (() => {
        const src = readReal(SELF_PATH, 'utf8');
        const body = src.slice(src.lastIndexOf('export async function main('));
        const at = body.indexOf('judgeRecordTierEvidence(actions');
        return at > body.indexOf('JSON.parse(readFileSync(opts.actionsFile') && at < body.indexOf('const session = opts.session') && at < body.indexOf('packRequest(');
      })());
    }

    // ── the pull request body at the seat's door ───────────────────────────
    battery("the pull request body at the seat's door: an issue_patch body signed only by its LAST-line trailer passes when the platform answers its target is a pull request, before the dry-run exit; an issue, an unread target and a trailer-less body are refused; comment_edit takes no trailer");
    {
      const REPO = 'objectstack-ai/objectstack';
      const SIG = `domain:devx#2 · marchtian · ${SESSION}`;
      const TRAILER = `<!-- signed: ${SIG} -->`;
      const ATTRIBUTION = '<!-- claude-projects-attribution: {"github_login":"marchtian"} -->';
      const PR_BODY = `${ATTRIBUTION}\nFixes #29145\n\n## What changes\n\nRewritten for the new head.\n\n${TRAILER}\n`;
      const ROWS = (actions) => unsignedEditBodies(actions).map((r) => `${r.action}:${r.op}`);
      const CANDS = (actions) => pullRequestBodyCandidates(actions).map((r) => `${r.action}:${r.issue}`);
      t('the trailer parses with the existing signature reader: the same four parts as the bare line', [readPrBodyTrailer(PR_BODY)?.shaped, readPrBodyTrailer(PR_BODY)?.signature], [true, readSignatureLine(SIG)]);
      t('…trailing blank lines are not the last line, and spaces inside the comment are trimmed', readPrBodyTrailer(`x\n<!--signed:   ${SIG}   -->\n\n\n`)?.signature?.session, SESSION);
      t('⭐ the trailer reads both seat marks: `LANE@ACCOUNT` names the landing seat by its account (`@account`), and under another account it is shaped but no signature', [readPrBodyTrailer(`x\n<!-- signed: repo:objectstack@marchtian · marchtian · ${SESSION} -->`)?.signature?.seat, readPrBodyTrailer(`x\n<!-- signed: repo:objectstack#5 · marchtian · ${SESSION} -->`)?.signature?.seat, readPrBodyTrailer(`x\n<!-- signed: repo:objectstack@marchtian · os-elon · ${SESSION} -->`)?.shaped, readPrBodyTrailer(`x\n<!-- signed: repo:objectstack@marchtian · os-elon · ${SESSION} -->`)?.signature], ['@marchtian', 5, true, null]);
      t('⛔ the trailer on an EARLIER line is not one: the last non-empty line decides', readPrBodyTrailer(`${TRAILER}\nMore prose`)?.signature ?? null, null);
      t('⛔ a bare signature on the last line, or the comment around a near miss, is no trailer — the near miss still reads as shaped', [readPrBodyTrailer(`x\n${SIG}`)?.shaped, readPrBodyTrailer(`x\n<!-- signed: domain:devx#2 · marchtian -->`)?.shaped, readPrBodyTrailer(`x\n<!-- signed: domain:devx#2 · marchtian -->`)?.signature], [false, true, null]);
      t('a trailer-only issue_patch body is a candidate for the platform read, and not a first-line refusal', [CANDS([{ op: 'issue_patch', issue: 29200, body: PR_BODY }]), ROWS([{ op: 'issue_patch', issue: 29200, body: PR_BODY }])], [['1:29200'], []]);
      t('⛔ comment_edit takes no trailer: still refused, never a candidate', [CANDS([{ op: 'comment_edit', comment_id: 7, body: `Edited.\n${TRAILER}` }]), ROWS([{ op: 'comment_edit', comment_id: 7, body: `Edited.\n${TRAILER}` }])], [[], ['1:comment_edit']]);
      t('a first-line-signed issue_patch body needs no read — the trailer beside it changes nothing', [CANDS([{ op: 'issue_patch', issue: 3, body: `${SIG}\nSeat post\n${TRAILER}` }]), ROWS([{ op: 'issue_patch', issue: 3, body: `${SIG}\nSeat post\n${TRAILER}` }])], [[], []]);
      const unsignedRow = unsignedEditBodies([{ op: 'issue_patch', issue: 29200, body: `${ATTRIBUTION}\nFixes #29145\n\nProse.\n` }])[0];
      t('a body with neither is refused without a read, and its refusal names BOTH shapes — the first line and the trailer', [unsignedRow?.trailer?.why, editBodyRefusalText(unsignedRow).includes('LANE@ACCOUNT · ACCOUNT · SESSION'), editBodyRefusalText(unsignedRow).includes(PR_BODY_TRAILER_SHAPE), editBodyRefusalText(unsignedRow).includes('as the LAST non-empty line')], ['the last non-empty line is not the trailer', true, true, true]);
      t('…and the near-miss reason names the `@ACCOUNT` seat mark as the one to write, with the old `#N` as a reading — for a numbered near miss and for another account\'s seat alike', [unsignedEditBodies([{ op: 'issue_patch', issue: 1, body: 'x\n<!-- signed: domain:devx#2 · marchtian -->' }])[0]?.trailer?.why, unsignedEditBodies([{ op: 'issue_patch', issue: 1, body: `x\n<!-- signed: repo:objectstack@marchtian · os-elon · ${SESSION} -->` }])[0]?.trailer?.why].map((why) => [why?.includes('the `@ACCOUNT` seat mark'), why?.includes('an old `#N` seat number still reads')]), [[true, true], [true, true]]);
      t("…a near-miss trailer is named as one; a comment_edit row carries no trailer alternative", [unsignedEditBodies([{ op: 'issue_patch', issue: 1, body: 'x\n<!-- signed: domain:devx#2 · marchtian -->' }])[0]?.trailer?.why.startsWith("the last non-empty line is the trailer's comment"), editBodyRefusalText(unsignedEditBodies([{ op: 'comment_edit', comment_id: 7, body: 'Edited.' }])[0]).includes(PR_BODY_TRAILER_SHAPE)], [true, false]);
      // The platform, faked at fetch: GET /repos/{repo}/issues/{n} answers from `store`, and every request is recorded.
      const readFake = (store) => {
        const seen = [];
        const fetch = async (url, init) => {
          const path = new URL(url).pathname;
          seen.push(`${init?.method ?? 'GET'} ${path}`);
          const answer = store[path];
          if (answer === undefined) throw new Error('connect ECONNREFUSED (fixture)');
          return { status: answer.status, headers: { get: () => null }, json: async () => answer.json };
        };
        return { fetch, seen, api: 'https://api.github.test' };
      };
      const PULL = { status: 200, json: { number: 29200, pull_request: { url: 'https://api.github.test/repos/x/pulls/29200' } } };
      const ISSUE = { status: 200, json: { number: 29145 } };
      const read = async (store, cands) => {
        const f = readFake(store);
        return { rows: await readPullRequestTargets(cands, { repo: REPO, api: f.api, fetch: f.fetch, token: TOKEN }), seen: f.seen };
      };
      const asPull = await read({ [`/repos/${REPO}/issues/29200`]: PULL }, [{ action: 1, issue: 29200 }, { action: 2, issue: 29200 }]);
      t('a pull request is READ: 200 with a pull_request key is pull — ONE GET per distinct number, no write method', [asPull.rows.map((r) => r.verdict), asPull.seen], [['pull', 'pull'], [`GET /repos/${REPO}/issues/29200`]]);
      const asIssue = await read({ [`/repos/${REPO}/issues/29145`]: ISSUE }, [{ action: 1, issue: 29145 }]);
      t('an issue is READ: 200 with no pull_request key is issue, the reason naming the first-line rule', [asIssue.rows[0].verdict, asIssue.rows[0].why.includes('no pull_request key')], ['issue', true]);
      const asUnread = await read({ [`/repos/${REPO}/issues/1`]: { status: 404, json: { message: 'Not Found' } }, [`/repos/${REPO}/issues/2`]: { status: 200, json: [] } }, [{ action: 1, issue: 1 }, { action: 2, issue: 2 }, { action: 3, issue: 3 }]);
      t('⛔ 404, a 200 that is no issue object, and no answer are all UNREAD — never pull, never issue', [asUnread.rows.map((r) => r.verdict), asUnread.rows[0].why.includes('HTTP 404'), asUnread.rows[2].why.includes('ECONNREFUSED')], [['unread', 'unread', 'unread'], true, true]);
      // The CLI, in process, on a DRY RUN: the read deps stand in for the platform.
      const cliRead = async (actions, store, envExtra = {}) => {
        const file = join(dir, `prbody-${paceCase++}.json`);
        writeFileSync(file, JSON.stringify(actions), 'utf8');
        const f = readFake(store);
        const out = [];
        const err = [];
        const [log, error] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = (l) => err.push(String(l));
        try {
          const code = await main(['--repo', REPO, '--actions-file', file, '--request-id', 'fw-test-1', '--dry-run'], { env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION, ...envExtra }, read: { api: f.api, fetch: f.fetch } });
          return { code, out: out.join('\n'), err: err.join('\n'), seen: f.seen };
        } finally {
          [console.log, console.error] = [log, error];
        }
      };
      const signedPr = await cliRead([{ op: 'issue_patch', issue: 29200, body: PR_BODY }], { [`/repos/${REPO}/issues/29200`]: PULL });
      t('⭐ a signed pull request body passes on a DRY RUN: the target read once, exit 0, the payload printed with the body exactly as written', [signedPr.code, signedPr.seen, signedPr.code === EXIT_OK ? JSON.parse(signedPr.out).client_payload.actions[0].body : null], [EXIT_OK, [`GET /repos/${REPO}/issues/29200`], PR_BODY], signedPr.err.slice(-300));
      const trailerIssue = await cliRead([{ op: 'issue_patch', issue: 29145, body: `Card prose\n${TRAILER}` }], { [`/repos/${REPO}/issues/29145`]: ISSUE });
      t('⭐ an ISSUE body with only the trailer is still refused: usage (2), the refusal naming the issue and the first-line shape, no payload', [trailerIssue.code, trailerIssue.err.includes('is an issue') && trailerIssue.err.includes('LANE@ACCOUNT · ACCOUNT · SESSION'), trailerIssue.out.includes('"event_type"')], [EXIT_USAGE, true, false], trailerIssue.err.slice(-300));
      const unreadable = await cliRead([{ op: 'issue_patch', issue: 29200, body: PR_BODY }], { [`/repos/${REPO}/issues/29200`]: { status: 503, json: { message: 'down' } } });
      t('⭐ an unreadable target refuses: PREREQUISITE NOT MET (3) naming the status, no payload — never a pass', [unreadable.code, unreadable.err.includes('HTTP 503') && unreadable.err.includes('PREREQUISITE NOT MET'), unreadable.out.includes('"event_type"')], [EXIT_PREREQUISITE, true, false], unreadable.err.slice(-300));
      const noToken = await cliRead([{ op: 'issue_patch', issue: 29200, body: PR_BODY }], { [`/repos/${REPO}/issues/29200`]: PULL }, { GITHUB_TOKEN: '', GH_TOKEN: '' });
      t('…and with no token the target cannot be read: exit 3 before any request', [noToken.code, noToken.seen], [EXIT_PREREQUISITE, []]);
      const unsignedPr = await cliRead([{ op: 'issue_patch', issue: 29200, body: `${ATTRIBUTION}\nFixes #29145\n\nProse.\n` }], { [`/repos/${REPO}/issues/29200`]: PULL });
      t('⭐ an unsigned pull request body is refused: usage (2), the refusal naming the trailer shape, ZERO reads', [unsignedPr.code, unsignedPr.err.includes(PR_BODY_TRAILER_SHAPE), unsignedPr.seen], [EXIT_USAGE, true, []], unsignedPr.err.slice(-300));
      const mixed = await cliRead([{ op: 'issue_patch', issue: 29200, body: PR_BODY }, { op: 'issue_patch', issue: 3, body: `${SIG}\nSeat post` }], { [`/repos/${REPO}/issues/29200`]: PULL });
      t('a stroke beside a first-line-signed issue body reads only the trailer-signed target and packs both', [mixed.code, mixed.seen, mixed.code === EXIT_OK ? JSON.parse(mixed.out).client_payload.actions.length : null], [EXIT_OK, [`GET /repos/${REPO}/issues/29200`], 2], mixed.err.slice(-300));
      t('structural: the platform read runs in main after the packer and BEFORE the dry-run exit', (() => {
        const src = readReal(SELF_PATH, 'utf8');
        const body = src.slice(src.lastIndexOf('export async function main('));
        const at = body.indexOf('readPullRequestTargets(candidates');
        return at > body.indexOf('packRequest(') && at < body.indexOf('if (opts.dryRun)');
      })());
    }

    // ── the kind rule at the relay's adding doors ──────────────────────────
    battery("the kind rule at the relay's adding doors: a pm state on pr_create or on a labels_add whose target READS as a pull request, and pm:awaiting-merge on issue_create or on a labels_add whose target reads as an issue, are refused before the dry-run exit with label-write's own sentence, case-insensitively and for the whole file; an unread kind is never a pass; labels_remove and an ungoverned labels_add read nothing");
    {
      const REPO = 'objectstack-ai/objectstack';
      const RULE = (text) => typeof text === 'string' && text.includes(KIND_RULE_PATH) && text.includes(KIND_RULE_STATES_ON_ISSUES) && text.includes(KIND_RULE_AWAITING_MERGE_PR_ONLY);
      const ROWS = (actions) => kindRuleRows(actions);
      const prState = ROWS([{ op: 'pr_create', title: 't', head: 'h', base: 'main', labels: ['skip-changeset', 'pm:queue'] }]);
      t('⭐ a pm state in pr_create\'s labels is refused with no read, quoting the rule from label-write\'s constants', [prState.refusals.map((r) => `${r.action}:${r.op}`), prState.reads, RULE(prState.refusals[0]?.refusal), prState.refusals[0]?.refusal.includes('`pm:queue` is a pm card STATE and its target is a pull request')], [['1:pr_create'], [], true, true]);
      const issueAwaiting = ROWS([{ op: 'issue_create', title: 't', body: 'b', labels: ['pm:awaiting-merge'] }]);
      t('⭐ pm:awaiting-merge in issue_create\'s labels is refused with no read', [issueAwaiting.refusals.map((r) => `${r.action}:${r.op}`), issueAwaiting.refusals[0]?.refusal.includes('its target is an issue'), [KIND_RULE_PATH, KIND_RULE_AWAITING_MERGE_PR_ONLY].every((q) => issueAwaiting.refusals[0]?.refusal.includes(q))], [['1:issue_create'], true, true]);
      const mixedCreates = ROWS([{ op: 'pr_create', title: 't', head: 'h', base: 'main', labels: ['Needs-User-Decision'] }, { op: 'issue_create', title: 't', body: 'b', labels: ['PM:Awaiting-Merge'] }]);
      t('⭐ MIXED CASE at each create is refused like the lower-case name, its spelling named as written', [mixedCreates.refusals.map((r) => `${r.action}:${r.op}`), mixedCreates.refusals[0]?.refusal.includes('`Needs-User-Decision` is `needs-user-decision`'), mixedCreates.refusals[1]?.refusal.includes('`PM:Awaiting-Merge` is `pm:awaiting-merge`')], [['1:pr_create', '2:issue_create'], true, true]);
      const legal = ROWS([{ op: 'pr_create', title: 't', head: 'h', base: 'main', labels: ['pm:awaiting-merge'] }, { op: 'issue_create', title: 't', body: 'b', labels: ['pm:queue', 'needs-user-decision'] }, { op: 'labels_remove', issue: 7, labels: ['pm:queue', 'pm:awaiting-merge'] }]);
      t('control: each label on its own kind passes, and ⛔ labels_remove is never a row — a removal is never refused or read', [legal.refusals, legal.reads], [[], []]);
      const adds = ROWS([{ op: 'labels_add', issue: 7, labels: ['tooling'] }, { op: 'labels_add', issue: 8, labels: ['PM:Queue'] }, { op: 'labels_add', issue: 9, labels: ['pm:awaiting-merge'] }]);
      t('a labels_add waits for the read only when the rule governs a label it adds — mixed case included; an ungoverned one reads nothing', [adds.refusals, adds.reads.map((r) => `${r.action}:${r.issue}`)], [[], ['2:8', '3:9']]);
      // The platform, faked at fetch: GET /repos/{repo}/issues/{n} answers from `store`, and every request is recorded.
      const readFake = (store) => {
        const seen = [];
        const fetch = async (url, init) => {
          const path = new URL(url).pathname;
          seen.push(`${init?.method ?? 'GET'} ${path}`);
          const answer = store[path];
          if (answer === undefined) throw new Error('connect ECONNREFUSED (fixture)');
          return { status: answer.status, headers: { get: () => null }, json: async () => answer.json };
        };
        return { fetch, seen, api: 'https://api.github.test' };
      };
      const PULL = (n) => ({ status: 200, json: { number: n, html_url: `https://github.com/${REPO}/pull/${n}`, pull_request: { url: `https://api.github.test/repos/${REPO}/pulls/${n}` } } });
      const ISSUE = (n) => ({ status: 200, json: { number: n, html_url: `https://github.com/${REPO}/issues/${n}` } });
      const at = (n) => `/repos/${REPO}/issues/${n}`;
      const read = async (store, reads) => {
        const f = readFake(store);
        return { rows: await readLabelTargetKinds(reads, { repo: REPO, api: f.api, fetch: f.fetch, token: TOKEN }), seen: f.seen };
      };
      const kinds = await read({ [at(1)]: PULL(1), [at(2)]: ISSUE(2) }, [{ action: 1, issue: 1, labels: ['pm:dispatched'] }, { action: 2, issue: 1, labels: ['pm:awaiting-merge'] }, { action: 3, issue: 2, labels: ['pm:awaiting-merge'] }, { action: 4, issue: 2, labels: ['pm:queue'] }]);
      t('the kind is READ by label-write\'s readTargetKind: a state on a PR and awaiting-merge on an issue refused, each on its own kind passing — ONE GET per number', [kinds.rows.map((r) => `${r.action}:${r.verdict}:${r.kind}`), kinds.seen], [['1:refused:pull request', '2:pass:pull request', '3:refused:issue', '4:pass:issue'], [`GET ${at(1)}`, `GET ${at(2)}`]]);
      const blind = await read({ [at(5)]: { status: 200, json: { number: 5, html_url: `https://github.com/${REPO}/pull/5` } }, [at(6)]: { status: 503, json: { message: 'down' } } }, [{ action: 1, issue: 5, labels: ['pm:queue'] }, { action: 2, issue: 6, labels: ['pm:queue'] }, { action: 3, issue: 7, labels: ['pm:queue'] }]);
      t('⛔ a 200 whose members disagree is REFUSED rather than guessed; a 503 and no answer are UNREAD — each says why, never a pass', [blind.rows.map((r) => r.verdict), blind.rows[0].refusal.includes('refused rather than guessed'), blind.rows[1].refusal.includes('HTTP 503'), blind.rows[2].refusal.includes('ECONNREFUSED')], [['refused', 'unread', 'unread'], true, true, true]);
      // The CLI, in process: the read deps stand in for the platform; a send dep records anything that would leave.
      const cli = async (actions, store, { envExtra = {}, dryRun = true } = {}) => {
        const file = join(dir, `kind-${paceCase++}.json`);
        writeFileSync(file, JSON.stringify(actions), 'utf8');
        const f = readFake(store);
        const sent = [];
        const out = [];
        const err = [];
        const [log, error] = [console.log, console.error];
        console.log = (l) => out.push(String(l));
        console.error = (l) => err.push(String(l));
        try {
          const argv = ['--repo', REPO, '--actions-file', file, '--request-id', 'fw-kind-1', ...(dryRun ? ['--dry-run'] : [])];
          const code = await main(argv, { env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION, ...envExtra }, read: { api: f.api, fetch: f.fetch }, send: { api: 'https://api.github.test', pace: paceFor(join(dir, `kind-pace-${paceCase++}.jsonl`)), fetch: async (url, init) => { sent.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`); throw new Error('fixture: nothing may be sent'); } } });
          return { code, out: out.join('\n'), err: err.join('\n'), seen: f.seen, sent };
        } finally {
          [console.log, console.error] = [log, error];
        }
      };
      const PR_ACT = (labels) => ({ op: 'pr_create', title: 't', head: 'h', base: 'main', body: 'Fixes #1', labels });
      const cliPr = await cli([PR_ACT(['pm:queue'])], {});
      t('⭐ CLI: pr_create with a state is usage (2) on a DRY RUN, zero reads, no payload, the refusal naming the action', [cliPr.code, cliPr.seen, cliPr.out.includes('"event_type"'), cliPr.err.includes('REFUSED — action 1 (pr_create)')], [EXIT_USAGE, [], false, true], cliPr.err.slice(-300));
      const cliIssue = await cli([{ op: 'issue_create', title: 't', body: 'b', labels: ['PM:Awaiting-Merge'] }], {});
      t('⭐ CLI: issue_create with pm:awaiting-merge in MIXED CASE is usage (2), zero reads, no payload', [cliIssue.code, cliIssue.seen, cliIssue.out.includes('"event_type"')], [EXIT_USAGE, [], false], cliIssue.err.slice(-300));
      const cliAddPull = await cli([{ op: 'labels_add', issue: 1, labels: ['pm:dispatched'] }], { [at(1)]: PULL(1) });
      t('⭐ CLI: labels_add of a state on a target that READS as a pull request is usage (2), one GET, no payload', [cliAddPull.code, cliAddPull.seen, cliAddPull.out.includes('"event_type"'), cliAddPull.err.includes(`${REPO}#1 is a pull request`)], [EXIT_USAGE, [`GET ${at(1)}`], false, true], cliAddPull.err.slice(-300));
      const cliAddMixed = await cli([{ op: 'labels_add', issue: 1, labels: ['Needs-User-Decision'] }], { [at(1)]: PULL(1) });
      t('⭐ CLI: labels_add of `Needs-User-Decision` on a pull request is refused like the lower-case name', [cliAddMixed.code, cliAddMixed.err.includes('`Needs-User-Decision` is `needs-user-decision`')], [EXIT_USAGE, true], cliAddMixed.err.slice(-300));
      const cliAddIssue = await cli([{ op: 'labels_add', issue: 2, labels: ['pm:awaiting-merge'] }], { [at(2)]: ISSUE(2) });
      t('⭐ CLI: labels_add of pm:awaiting-merge on a target that reads as an issue is usage (2), no payload', [cliAddIssue.code, cliAddIssue.out.includes('"event_type"'), cliAddIssue.err.includes(`${REPO}#2 is an issue`)], [EXIT_USAGE, false, true], cliAddIssue.err.slice(-300));
      const cliBlind = await cli([{ op: 'labels_add', issue: 6, labels: ['pm:queue'] }], { [at(6)]: { status: 503, json: { message: 'down' } } });
      t('⭐ CLI: an UNREADABLE kind on labels_add is PREREQUISITE NOT MET (3), the rule quoted, no payload — never a pass', [cliBlind.code, cliBlind.err.includes('PREREQUISITE NOT MET') && RULE(cliBlind.err), cliBlind.out.includes('"event_type"')], [EXIT_PREREQUISITE, true, false], cliBlind.err.slice(-300));
      const cliLegal = await cli([{ op: 'labels_add', issue: 2, labels: ['pm:queue'] }], { [at(2)]: ISSUE(2) });
      t('a state on an issue packs: exit 0, one GET, the payload printed with the labels as written', [cliLegal.code, cliLegal.seen, cliLegal.code === EXIT_OK ? JSON.parse(cliLegal.out).client_payload.actions[0].labels : null], [EXIT_OK, [`GET ${at(2)}`], ['pm:queue']], cliLegal.err.slice(-300));
      const cliQuiet = await cli([{ op: 'labels_add', issue: 1, labels: ['tooling'] }, { op: 'labels_remove', issue: 1, labels: ['pm:awaiting-merge', 'Needs-User-Decision'] }], {});
      t('⛔ a removal is never refused and an ungoverned labels_add reads nothing: exit 0, ZERO reads', [cliQuiet.code, cliQuiet.seen], [EXIT_OK, []], cliQuiet.err.slice(-300));
      const cliWhole = await cli([{ op: 'comment', issue: 2, body: 'domain:skills#3 · huangyiirene · ' + SESSION + '\nnote' }, { op: 'labels_add', issue: 1, labels: ['pm:blocked'] }], { [at(1)]: PULL(1) }, { dryRun: false });
      t('⭐ a refusal sends NOTHING for the whole file: a real (non-dry) run with a legal comment beside it is usage (2) with zero requests sent', [cliWhole.code, cliWhole.sent, cliWhole.err.includes('REFUSED — action 2 (labels_add)')], [EXIT_USAGE, [], true], cliWhole.err.slice(-300));
      const cliNoToken = await cli([{ op: 'labels_add', issue: 1, labels: ['pm:queue'] }], { [at(1)]: PULL(1) }, { envExtra: { GITHUB_TOKEN: '', GH_TOKEN: '' } });
      t('…and with no token a governed labels_add\'s kind cannot be read: exit 3 before any request', [cliNoToken.code, cliNoToken.seen, cliNoToken.err.includes('(labels_add) adds a label the kind rule allows on only one kind')], [EXIT_PREREQUISITE, [], true]);
      t('structural: the create refusal runs in main before the session; the labels_add read after the packer and BEFORE the dry-run exit', (() => {
        const src = readReal(SELF_PATH, 'utf8');
        const body = src.slice(src.lastIndexOf('export async function main('));
        const rows = body.indexOf('kindRuleRows(actions)');
        const read = body.indexOf('readLabelTargetKinds(labelReads');
        return rows > body.indexOf('rewriteRetiredLaneActions(actions)') && rows < body.indexOf('const session = opts.session') && read > body.indexOf('packRequest(') && read < body.indexOf('if (opts.dryRun)');
      })());

      // ── the stateless write at the relay's door (same fixtures: the kind rule's read is the guard's read) ──
      battery(STATELESS_DOOR_BATTERY);
      const CARD = (n, labels, assignees = []) => ({ status: 200, json: { number: n, state: 'open', html_url: `https://github.com/${REPO}/issues/${n}`, labels: labels.map((name) => ({ name })), assignees: assignees.map((login) => ({ login })) } });
      t('rows: a stroke taking a pm state off, parking, or assigning is judged; a stroke closing the card, or touching no state and assigning no one, is not', [
        stateGuardRows([{ op: 'labels_remove', issue: 3, labels: ['pm:dispatched'] }]).map((r) => r.issue),
        stateGuardRows([{ op: 'labels_remove', issue: 3, labels: ['pm:dispatched'] }, { op: 'issue_patch', issue: 3, state: 'closed', state_reason: 'completed' }]).length,
        stateGuardRows([{ op: 'labels_remove', issue: 3, labels: ['size/l', DECISION_INBOX_LABEL] }, { op: 'unassign', issue: 3, assignees: ['os-x'] }]).length,
        stateGuardRows([{ op: 'labels_add', issue: 4, labels: ['PM:Blocked'] }]).map((r) => r.issue),
        stateGuardRows([{ op: 'assign', issue: 5, assignees: ['os-x'] }]).map((r) => r.issue),
      ], [[3], 0, 0, [4], [5]]);
      t('judge: the stroke applied in order, label-write\'s own sentence', [
        typeof judgeStateGuard(stateGuardRows([{ op: 'labels_remove', issue: 3, labels: ['pm:dispatched'] }])[0], CARD(3, ['pm:dispatched']).json),
        judgeStateGuard(stateGuardRows([{ op: 'labels_add', issue: 3, labels: ['pm:queue'] }, { op: 'labels_remove', issue: 3, labels: ['pm:dispatched'] }, { op: 'unassign', issue: 3, assignees: ['os-x'] }])[0], CARD(3, ['pm:dispatched'], ['os-x']).json),
        typeof judgeStateGuard(stateGuardRows([{ op: 'labels_add', issue: 3, labels: ['pm:queue'] }, { op: 'labels_remove', issue: 3, labels: ['pm:dispatched'] }])[0], CARD(3, ['pm:dispatched'], ['os-x']).json),
      ], ['string', null, 'string']);
      const cliStrip = await cli([{ op: 'labels_remove', issue: 3, labels: ['pm:dispatched'] }], { [at(3)]: CARD(3, ['pm:dispatched', 'domain:skills']) }, { dryRun: false });
      t('⭐ CLI: a stroke leaving an open card with no state is usage (2), refused before the dry-run exit, ZERO requests sent', [cliStrip.code, cliStrip.sent, cliStrip.err.includes('REFUSED') && cliStrip.err.includes(STATELESS_RULE)], [EXIT_USAGE, [], true], cliStrip.err.slice(-300));
      const cliRelease = await cli([{ op: 'labels_add', issue: 3, labels: ['pm:queue'] }, { op: 'labels_remove', issue: 3, labels: ['pm:dispatched'] }, { op: 'unassign', issue: 3, assignees: ['os-x'] }], { [at(3)]: CARD(3, ['pm:dispatched'], ['os-x']) });
      t('…the release shape (pm:queue on, pm:dispatched off, holder off) packs: exit 0 on ONE GET, shared with the kind rule', [cliRelease.code, cliRelease.seen], [EXIT_OK, [`GET ${at(3)}`]], cliRelease.err.slice(-300));
      const cliUnread = await cli([{ op: 'labels_remove', issue: 8, labels: ['pm:on-hold'] }], { [at(8)]: { status: 503, json: { message: 'down' } } });
      t('…an UNREADABLE card is PREREQUISITE NOT MET (3), never a pass', [cliUnread.code, cliUnread.out.includes('"event_type"')], [EXIT_PREREQUISITE, false], cliUnread.err.slice(-300));
      const cliClose = await cli([{ op: 'labels_remove', issue: 9, labels: ['pm:queue'] }, { op: 'issue_patch', issue: 9, state: 'closed', state_reason: 'not_planned' }], {});
      t('…a stroke that closes the card it strips reads nothing and packs', [cliClose.code, cliClose.seen], [EXIT_OK, []], cliClose.err.slice(-300));
      // An assign-only stroke: label-write refuses a holder landed on a parked card on its own read, and so does this door.
      const cliAssignParked = await cli([{ op: 'assign', issue: 10, assignees: ['os-x'] }], { [at(10)]: CARD(10, ['pm:queue', 'domain:skills']) }, { dryRun: false });
      t('⭐ CLI: an assign-ONLY stroke onto a card sitting in pm:queue is usage (2), refused on ONE read, ZERO requests sent', [cliAssignParked.code, cliAssignParked.seen, cliAssignParked.sent, cliAssignParked.err.includes('REFUSED') && cliAssignParked.err.includes(PARKED_RULE)], [EXIT_USAGE, [`GET ${at(10)}`], [], true], cliAssignParked.err.slice(-300));
      const cliAssignFlight = await cli([{ op: 'assign', issue: 11, assignees: ['os-x'] }], { [at(11)]: CARD(11, ['pm:dispatched', 'domain:skills']) });
      t('…the same assign onto a pm:dispatched card packs: exit 0 on ONE GET', [cliAssignFlight.code, cliAssignFlight.seen], [EXIT_OK, [`GET ${at(11)}`]], cliAssignFlight.err.slice(-300));
      // A stroke that REOPENS a closed card is judged on the open card it leaves, never on the read's `closed`.
      const CLOSED = (n, labels) => ({ status: 200, json: { ...CARD(n, labels).json, state: 'closed' } });
      const REOPEN = (n) => ({ op: 'issue_patch', issue: n, state: 'open' });
      const cliReopenStrip = await cli([REOPEN(12), { op: 'labels_remove', issue: 12, labels: ['pm:dispatched'] }], { [at(12)]: CLOSED(12, ['pm:dispatched', 'domain:skills']) }, { dryRun: false });
      t('⭐ CLI: reopen + taking the last pm state off a CLOSED card is usage (2): the card it leaves is open with no state, ZERO sent', [cliReopenStrip.code, cliReopenStrip.sent, cliReopenStrip.err.includes(STATELESS_RULE)], [EXIT_USAGE, [], true], cliReopenStrip.err.slice(-300));
      const cliReopenState = await cli([REOPEN(13), { op: 'labels_add', issue: 13, labels: ['pm:queue'] }, { op: 'labels_remove', issue: 13, labels: ['pm:dispatched'] }], { [at(13)]: CLOSED(13, ['pm:dispatched', 'domain:skills']) });
      t('…reopen + a new state in the same stroke packs: exit 0 on ONE GET', [cliReopenState.code, cliReopenState.seen], [EXIT_OK, [`GET ${at(13)}`]], cliReopenState.err.slice(-300));
    }

    // ── the no-run conformance ──────────────────────────────────────────────
    battery('the no-run conformance: every sender — discovered from the source — answers an accepted dispatch with no run, or none completed, UNCONFIRMED (6) after ONE dispatch with ZERO direct writes, under auto and explicit dispatch alike, and so a dispatch whose answer was lost; under direct its write is seen');
    {
      const { readdirSync } = await import('node:fs');
      const { dirname, relative, resolve, sep } = await import('node:path');
      const { pathToFileURL } = await import('node:url');
      const REPO_ROOT = resolve(dirname(SELF_PATH), '../../..');
      const own = relative(REPO_ROOT, SELF_PATH).split(sep).join('/');
      // The senders, from the SOURCE: every code file under scripts/ but this one that names the sender function, and but
      // the service's battery, which is a test with a pretend GitHub and no command line, named here by its exact path.
      const TEST_ONLY = 'scripts/pm/fleet-write-service/writer.battery.mjs';
      const senders = readdirSync(join(REPO_ROOT, 'scripts'), { recursive: true })
        .map((f) => `scripts/${String(f).split(sep).join('/')}`)
        .filter((f) => /\.(?:mjs|cjs|js|mts|ts)$/u.test(f) && !f.split('/').includes('node_modules') && f !== own && f !== TEST_ONLY)
        .filter((f) => /\bsendFleetWrite\b/u.test(readReal(join(REPO_ROOT, f), 'utf8')))
        .sort();
      // The discovery's floor, BY NAME: a scan gone blind — a moved root, a renamed import — finds fewer and reds here.
      const KNOWN = ['scripts/pm/close-cards.mjs', 'scripts/pm/issue-create.mjs', 'scripts/pm/issue-transfer.mjs', 'scripts/pm/label-write.mjs', 'scripts/pm/post-stamped.mjs', 'scripts/pm/rerun-failed.mjs'];
      t('the discovery finds every sender known today — the scan is not blind', KNOWN.filter((k) => !senders.includes(k)), []);
      // Declaring `relayOnly` swaps a sender's control from "it writes directly" to "it refuses": named here, so no sender takes that swap unreviewed.
      const RELAY_ONLY_KNOWN = ['scripts/pm/fold-card.mjs', 'scripts/pm/rerun-failed.mjs'];
      const declaredRelayOnly = [];
      for (const sender of senders) if ((await import(pathToFileURL(join(REPO_ROOT, sender)).href))[RELAY_ONLY] === true) declaredRelayOnly.push(sender);
      t('the relay-only senders are exactly the ones named here — a sender declaring itself relay-only to skip the write control reds until it is named', declaredRelayOnly, RELAY_ONLY_KNOWN);

      const relayRoute = (requested) => ({ requested, transport: 'dispatch', reason: `conformance: ${requested} → dispatch`, error: null, session: SESSION });
      const DIRECT_ROUTE = { requested: 'direct', transport: 'direct', reason: 'conformance: direct', error: null, session: null };
      const isDirectWrite = (call) => !/^(?:GET|HEAD) /u.test(call);
      // The tool-independent lines of the ONE sentence every sender prints — computed, so a sender's own copy of it cannot pass.
      const shared = (result) => unconfirmedText(result, '').split('\n').slice(1).join('\n');
      const freshPace = () => paceFor(join(dir, `pace-conformance-${paceCase++}.jsonl`));
      // The REAL sender over a fake platform: the dispatch is accepted (204), or its answer is lost; its run never appears, or never completes.
      const relayAnswering = (state, counter, dispatch) => async (payload, opts = {}) => {
        counter.dispatches += 1;
        let nowMs = T0;
        const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
        const run = { id: 77, display_title: `fleet-write ${payload.request_id}`, name: 'Fleet Write', html_url: 'https://github.test/run/77', status: 'in_progress', conclusion: null };
        const script = state === 'no-run' ? { runs: () => [] } : { runs: () => [run], one: () => run };
        const r = await sendFleetWrite(payload, {
          fetch: platform({ ...script, dispatch }, [], clock),
          token: TOKEN,
          pace: freshPace(),
          now: clock.now,
          sleep: async (ms) => {
            nowMs += ms;
          },
          log: opts.log ?? (() => {}),
          ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] },
        });
        counter.results.push(r);
        return r;
      };
      const drive = async (probe, args) => {
        try {
          return await probe(args);
        } catch (e) {
          return { exit: `threw: ${e?.message ?? e}`, calls: [], text: '' };
        }
      };
      for (const sender of senders) {
        const mod = await import(pathToFileURL(join(REPO_ROOT, sender)).href);
        const probe = mod[RELAY_MISS_PROBE];
        t(`${sender} sends a relay dispatch and exports ${RELAY_MISS_PROBE} — a sender without it fails here until it answers like the rest`, typeof probe, 'function');
        if (typeof probe !== 'function') continue;
        for (const [requested, state, dispatch = { status: 204 }] of [['auto', 'no-run'], ['dispatch', 'no-run'], ['auto', 'timeout'], ['auto', 'no-run', { status: 502 }]]) {
          const counter = { dispatches: 0, results: [] };
          const r = await drive(probe, { route: relayRoute(requested), send: relayAnswering(state, counter, dispatch), pace: freshPace() });
          const answered = counter.results[0] ?? null;
          t(
            `⭐ ${sender}: ${requested} + ${dispatch.status === 204 ? 'an ACCEPTED dispatch' : 'a dispatch whose answer was lost'} + ${state} ⇒ exit ${EXIT_UNCONFIRMED} after ONE dispatch, ZERO direct writes, the shared UNCONFIRMED sentence printed`,
            [r.exit, counter.dispatches, answered?.status ?? null, answered?.state ?? null, r.calls.filter(isDirectWrite), answered ? r.text.includes(shared(answered)) : false],
            [EXIT_UNCONFIRMED, 1, dispatch.status, state, [], true],
            r.text.slice(-400),
          );
        }
        // The control: the same probe under direct WRITES, and the recorder sees it — so the empty lists above are a measurement.
        // A relay-only sender (`relayOnly`, header) has no direct write to see: under direct it REFUSES, and the recorder holds its reads.
        const control = { dispatches: 0 };
        const c = await drive(probe, {
          route: DIRECT_ROUTE,
          send: async (payload) => {
            control.dispatches += 1;
            return { state: 'refused', ok: false, status: 0, verdict: 'refusal', run: null, requestId: payload.request_id, startMs: 0, ceilingMs: 0, detail: 'the conformance control: a direct route dispatched' };
          },
          pace: freshPace(),
        });
        if (mod[RELAY_ONLY] === true) {
          t(`…the control: ${sender} is relay-only — under direct it refuses (exit ${EXIT_PREREQUISITE}) with ZERO direct writes and no dispatch, and the recorder holds the reads it made first`, [control.dispatches, c.exit, c.calls.filter(isDirectWrite), c.calls.length > 0], [0, EXIT_PREREQUISITE, [], true], `${c.exit} · ${c.calls.join(' | ')}`);
        } else {
          t(`…the control: ${sender} under direct issues its write directly — the recorder sees it — and never dispatches`, [control.dispatches, c.calls.filter(isDirectWrite).length > 0], [0, true], `${c.exit} · ${c.calls.join(' | ')}`);
        }
      }

      // This file's own CLI, the route `with-fleet.sh --actions` execs: it has no direct path, and it answers the same.
      writeFileSync(join(dir, 'conformance-actions.json'), JSON.stringify(ACTIONS), 'utf8');
      let nowMs = T0;
      const clock = { now: () => nowMs, elapsed: () => nowMs - T0 };
      const seen = [];
      const printed = [];
      const [keepLog, keepErr] = [console.log, console.error];
      console.log = () => {};
      console.error = (l) => printed.push(String(l));
      let code;
      try {
        code = await main(['--repo', 'objectstack-ai/objectstack', '--actions-file', join(dir, 'conformance-actions.json')], {
          env: { GITHUB_TOKEN: TOKEN, [SESSION_ENV]: SESSION },
          send: { fetch: platform({ runs: () => [] }, seen, clock), pace: freshPace(), now: clock.now, sleep: async (ms) => { nowMs += ms; }, log: () => {}, ceilings: { startMs: 90_000, ceilingMs: 300_000, pollMs: 5_000, notes: [] } },
        });
      } finally {
        [console.log, console.error] = [keepLog, keepErr];
      }
      t(
        "this file's own CLI answers the same: exit 6 after ONE dispatch, no other write, the shared UNCONFIRMED sentence printed",
        [code, seen.filter((x) => x.call === DISPATCH).length, seen.filter((x) => x.call !== DISPATCH && isDirectWrite(x.call)).length, printed.join('\n').includes(shared({ status: 204, state: 'no-run' }))],
        [EXIT_UNCONFIRMED, 1, 0, true],
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // ── the floor, BEFORE the verdict ─────────────────────────────────────────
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
    console.error(`✗ fleet-write/dispatch self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    selfTestReachedVerdict = true;
    return 1;
  }
  console.log(
    `✓ fleet-write/dispatch self-test: ${cases.length} cases pass across ${declared.length} batteries — the transport selector that never guesses, ` +
      'the session on the envelope, one paced dispatch per stroke, a run found by its request id and waited to its conclusion, both ceilings answered UNCONFIRMED and never retried, ' +
      'and every body read back after a success run — the card\'s 41,699 bytes byte-exact across every 16 KiB boundary, a corrupted read-back NOT STORED (exit 4), an unfound one UNCONFIRMED (6) ' +
      "only after a lagging issue list was re-read on its bounded schedule — unless the run's annotation named the new number, which is read at once and never listed — the create never re-sent; " +
      "a started workflow run read back from the target's run list within a bounded window, UNCONFIRMED (6) when it is not there; " +
      "a batched stroke waited for as long as the runner is told to pause, and one the relay job cannot hold refused before it leaves; " +
      "an advisory report or draft never read back, by construction, its id handed on from the run's advisory annotation, and a publish's id read off the same annotation; " +
      "an advisory read whose one-time key pair this process made and never let out, its sealed answer reassembled from the run's notices and opened byte for byte, " +
      'UNVERIFIED (6) when it does not open, and printed to stdout on --reveal alone; an advisory listing opened the same way under its own associated data, ' +
      'its pad trimmed for its --reveal display alone; ' +
      "an advisory note or rewrite read from a file outside every git repository, sealed here to the relay's committed key and confirmed by its run's keyed digest; " +
      'and every relay sender, discovered from the source, answering an accepted dispatch with no run, or none completed, UNCONFIRMED (6) with ZERO direct writes, under auto as under dispatch (the no-run conformance).',
  );
  selfTestReachedVerdict = true;
  return 0;
}

// ---------------------------------------------------------------------------
// Dispatch (the CLI)
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const opts = { repo: null, actionsFile: null, session: null, requestId: null, dryRun: false, json: false, reveal: false, selfTest: false, help: false, route: false, errors: [] };
  const args = [...argv];
  const value = (flag) => {
    const v = args.shift();
    if (v === undefined || v.startsWith('--')) {
      opts.errors.push(`${flag} needs a value`);
      return null;
    }
    return v;
  };
  while (args.length) {
    const a = args.shift();
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--route') opts.route = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--reveal') opts.reveal = true;
    else if (a === '--repo') opts.repo = value(a);
    else if (a === '--actions-file') opts.actionsFile = value(a);
    else if (a === '--session') opts.session = value(a);
    else if (a === '--request-id') opts.requestId = value(a);
    else if (a.startsWith('--') && a.includes('=')) {
      const [k, ...rest] = a.split('=');
      args.unshift(k, rest.join('='));
    } else opts.errors.push(`unrecognised argument ${JSON.stringify(a)}`);
  }
  if (!opts.selfTest && !opts.help && !opts.route) {
    if (!opts.repo) opts.errors.push('--repo owner/name is required (the TARGET repo)');
    if (!opts.actionsFile) opts.errors.push('--actions-file <path> is required — a JSON array of actions');
  }
  return opts;
}

const USAGE = [
  'usage:',
  '  node scripts/pm/fleet-write/dispatch.mjs --repo owner/name --actions-file actions.json [--session session_…] [--request-id id] [--json]',
  '  node scripts/pm/fleet-write/dispatch.mjs --repo owner/name --actions-file actions.json --dry-run',
  '  node scripts/pm/fleet-write/dispatch.mjs --repo owner/name --actions-file read.json [--reveal]   # one advisory_read: { op, ghsa_id }',
  '  node scripts/pm/fleet-write/dispatch.mjs --repo owner/name --actions-file list.json [--reveal]   # one advisory_list: { op }',
  '  node scripts/pm/fleet-write/dispatch.mjs --repo owner/name --actions-file alerts.json [--reveal] # one dependabot_list: { op }',
  '  node scripts/pm/fleet-write/dispatch.mjs --route        # ONE JSON line: the transport this environment resolves to, and why',
  '  node scripts/pm/fleet-write/dispatch.mjs --self-test',
  '',
  `  The session comes from --session, else ${SESSION_ENV}, else — in a cloud seat container — the container's own`,
  `  ${CONTAINER_SESSION_ENV} (cse_<id> → session_<id>); ${SESSION_ENV} overrides the container (a local checkout, a test).`,
  `  ⛔ Never as a prefix on the command line: the seats' allow rules are literal command prefixes. The dispatch always`,
  `  goes to ${RELAY_REPO}; --repo names the target.`,
  '  A comment_edit or issue_patch body opens with the seat\'s signature line, LANE@ACCOUNT · ACCOUNT · SESSION, or the file is',
  '  refused (2) before anything is packed; the fleet roster\'s generated body is the one exemption. A pull request\'s',
  `  issue_patch body may instead end with ${PR_BODY_TRAILER_SHAPE} on its last non-empty line: the target is then`,
  '  read from the platform, a dry run included — an issue refused (2), an unread target refused (3).',
  '  A comment or comment_edit whose body is a `## Contract review` record naming CONTRACT_REVIEW_TIER carries',
  '  "tier_evidence": "TRANSCRIPT", the reviewing run\'s transcript, which verify-review-tier.mjs must pass (post-stamped\'s',
  '  rule), or the file is refused (2); the path is read here and never enters the payload. A record carrying the',
  '  `--template --declared` line needs no key on a host keeping no session transcript (ruling 7463159328); never both.',
  '  An advisory_read names ghsa_id alone: this process makes its one-time key pair, sends the public half, and opens',
  '  the sealed answer with the private half, which never leaves memory. An answer over one page is read page by page,',
  '  each its own stroke and key, and joined before anything prints. --reveal prints the opened text to stdout, and',
  '  nothing else ever prints it; a public_key or a page in the actions file is refused (2). An advisory_list names nothing at all',
  '  and is sealed and opened the same way: the triage, draft and closed advisories, five fields each. A dependabot_list',
  '  names nothing either: the open Dependabot alerts, ten fields each, sealed, opened and printed the same way.',
  '  An advisory_note names ghsa_id and note_file: the file lies outside every git repository and opens with your',
  "  signature line; this process adds the UTC stamp and seals the section to the relay's committed key, so the note's",
  '  text never enters the payload. A sealed_note in the actions file, or a note file inside a repository, is refused',
  '  (2); no committed relay key is a prerequisite (3). The run\'s notice confirms it.',
  '  An advisory_rewrite names ghsa_id and summary_file and/or description_file, each outside every git repository:',
  "  the new public text, no signature line and no stamp. This process seals it to the relay's committed key the way",
  '  a note is sealed; the executor replaces those fields of an unpublished advisory and reads them back. An empty',
  '  description, a file inside a repository or a seal in the actions file is refused (2). The run\'s notice confirms it.',
  `  Exits: ${EXIT_OK} run succeeded, every body reads back as sent and every started run is listed · ${EXIT_USAGE} usage / payload refused · ${EXIT_PREREQUISITE} prerequisite ·`,
  `         ${EXIT_NOT_STORED} NOT STORED (the run succeeded, a body reads back otherwise — go READ, never retry) · ${EXIT_PLATFORM_REFUSAL} dispatch refused or run failed ·`,
  `         ${EXIT_UNCONFIRMED} UNCONFIRMED (no run, no completion within the ceiling, a body not read back, or a started run not listed) · ${EXIT_WRITE_PACE_REFUSED} throttle refused ·`,
  `         ${EXIT_CI_HELD} HELD BACK (runners are scarce: nothing of it written, send the same command again at the time named)`,
].join('\n');

function rearmThroughProxy(args) {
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
  console.error(`⚠️  could not re-exec with ${plan.flag} (${child.error?.message ?? 'no exit status'}); continuing in-process — the dispatch will bypass the proxy.`);
  return null;
}

/**
 * The CLI. `deps` is the self-test's door and nothing else's: `env` stands in
 * for `process.env` and `send` is handed to `sendFleetWrite` (a fake platform,
 * a throttle file, a clock), so a corrupted read-back can be driven end to end
 * through the exit code a seat actually reads.
 */
export async function main(argv, deps = {}) {
  const env = deps.env ?? process.env;
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  if (opts.selfTest) return selfTest();
  if (opts.errors.length) {
    for (const e of opts.errors) console.error(`fleet-write/dispatch: ${e}`);
    console.error(USAGE);
    return EXIT_USAGE;
  }
  if (opts.route) {
    // The liveness read is a GET to the board; in a cloud container it needs the proxy route like every other request.
    const rearmedForRoute = rearmThroughProxy(argv);
    if (rearmedForRoute !== null) return rearmedForRoute;
    const r = await resolveRoute(process.env);
    console.log(JSON.stringify({ requested: r.requested, transport: r.transport, failed: r.failed ?? null, session: r.session ?? null, session_source: r.sessionSource ?? null, reason: r.reason, error: r.error ?? null }));
    return r.error ? EXIT_PREREQUISITE : EXIT_OK;
  }
  let actions;
  try {
    actions = JSON.parse(readFileSync(opts.actionsFile, 'utf8'));
  } catch (e) {
    console.error(`fleet-write/dispatch: --actions-file ${opts.actionsFile} cannot be read as JSON (${e?.message ?? 'unreadable'}). Nothing was sent.`);
    return EXIT_USAGE;
  }
  // A seat's edit body opens with its signature (#27113) — judged on the file as handed, before the session, the
  // packer or a dry run, so the refusal does not depend on the environment.
  const unsigned = unsignedEditBodies(actions);
  if (unsigned.length > 0) {
    for (const row of unsigned) console.error(editBodyRefusalText(row));
    console.error('fleet-write/dispatch: nothing was sent.');
    return EXIT_USAGE;
  }
  // A record's tier (#33715): a comment or comment_edit whose body is a `## Contract review` record naming the tier
  // carries tier_evidence that the stamped writers' own reader passes — judged on the file as handed, before the
  // session, the packer or a dry run, and the key taken off so the path never leaves. ⛔ A reader that cannot load
  // is never a pass.
  if (Array.isArray(actions) && actions.some((a) => a !== null && typeof a === 'object' && (TIER_EVIDENCE_OPS.includes(a.op) || Object.hasOwn(a, TIER_EVIDENCE_KEY)))) {
    let judge;
    try {
      judge = await (deps.recordTierJudge ?? loadRecordTierJudge)();
    } catch (e) {
      console.error(`fleet-write/dispatch: PREREQUISITE NOT MET — the record-tier reader (post-stamped.mjs recordTierEvidenceRefusal) did not load (${e?.message ?? 'no reason'}), so no comment can be judged for a record's tier. Nothing was sent.`);
      return EXIT_PREREQUISITE;
    }
    const tier = judgeRecordTierEvidence(actions, judge.refusalOf, judge.claimOf);
    if (tier.refused.length > 0) {
      for (const row of tier.refused) console.error(recordTierRefusalText(row, judge.tierName));
      console.error('fleet-write/dispatch: nothing was sent.');
      return EXIT_USAGE;
    }
    for (const r of tier.read) {
      console.error(
        r.judged
          ? `fleet-write/dispatch: action ${r.action} (${r.op}) — its record's ${TIER_EVIDENCE_KEY} passes verify-review-tier; the path stays here and the payload carries the body alone.`
          : `fleet-write/dispatch: action ${r.action} (${r.op}) — its body names no ${judge.tierName} record, so ${TIER_EVIDENCE_KEY} was not read; the key is dropped.`,
      );
    }
    actions = tier.actions;
  }
  // A retired lane alias is written as its lane, said once per label on stderr — a dry run included (header of
  // `rewriteRetiredLaneLabels`): a rewrite, never a refusal.
  const lanes = rewriteRetiredLaneActions(actions);
  for (const r of lanes.rewrites) console.error(`fleet-write/dispatch: action ${r.action} (${r.op}): ${retiredLaneRewriteLine(r)}`);
  actions = lanes.actions;
  // The kind rule at a create, which names its own kind: judged on the file as handed, before the session — a dry run
  // included — and the whole file refused, nothing sent (header: "The kind rule"). A labels_add waits for its read below.
  const kindRule = kindRuleRows(actions);
  if (kindRule.refusals.length > 0) {
    for (const r of kindRule.refusals) console.error(`fleet-write/dispatch: REFUSED — action ${r.action} (${r.op}): ${r.refusal}`);
    console.error('fleet-write/dispatch: nothing was sent.');
    return EXIT_USAGE;
  }
  // A read's one-time key pair, made HERE, in memory (header, "How the callers"): the public half goes in the action;
  // the private half stays in `armed.keys` and dies with this process. A process re-executed through the proxy below
  // makes its own; this one's is discarded with it.
  const armed = armAdvisoryReads(actions);
  if (armed.refused.length > 0) {
    for (const line of armed.refused) console.error(line);
    console.error('fleet-write/dispatch: nothing was sent.');
    return EXIT_USAGE;
  }
  if (opts.reveal && armed.keys.size === 0) {
    console.error(`fleet-write/dispatch: --reveal prints a sealed read's opened answer (${ADVISORY_READ_OPS.join(', ')}), and this stroke carries none. Nothing was sent.`);
    return EXIT_USAGE;
  }
  actions = armed.actions;
  // A note is sealed HERE, to the relay's committed key, under the request id it will travel with (header, "How the
  // callers"): the file is read and judged first, so a refusal names the file; the text never enters `actions`.
  const requestId = opts.requestId ?? newRequestId();
  const noting = armAdvisoryNotes(actions, { requestId, ...(deps.note ?? {}) });
  if (noting.refused.length > 0 || noting.prerequisite.length > 0) {
    for (const line of [...noting.refused, ...noting.prerequisite]) console.error(line);
    console.error('fleet-write/dispatch: nothing was sent.');
    return noting.refused.length > 0 ? EXIT_USAGE : EXIT_PREREQUISITE;
  }
  for (const [action, n] of noting.notes) {
    const op = actions[action - 1]?.op;
    console.error(`fleet-write/dispatch: action ${action} (${op}): sealed a ${n.bytes}-byte ${op === 'advisory_rewrite' ? 'rewrite' : 'section'} to the relay's committed key — the text and its digest key stay in this process; the payload carries the ciphertext alone.`);
  }
  actions = noting.actions;
  const session = opts.session ?? sessionFrom(env);
  if (!session || !SESSION_SHAPE.test(session)) {
    console.error(
      `fleet-write/dispatch: PREREQUISITE NOT MET — no session id: ${sessionSource(env).reason}. Pass --session session_…, or set ${SESSION_ENV} (a cloud seat container supplies it as ${CONTAINER_SESSION_ENV}=cse_<id>; the explicit variable overrides it). The envelope carries the dispatching seat's identity; it is never invented. Nothing was sent.`,
    );
    return EXIT_PREREQUISITE;
  }
  const packed = packRequest({ repo: opts.repo, session, actions, requestId });
  if (!packed.ok) {
    console.error(refusalText(packed.errors));
    console.error('fleet-write/dispatch: nothing was sent.');
    return EXIT_USAGE;
  }
  // A trailer-signed issue_patch body passes only on a pull request — READ from the platform, never judged from the
  // body, and before the dry-run exit so a dry run refuses what the send would (header).
  // The same read, and the same place, decide a governed labels_add's target kind (header: "The kind rule").
  const candidates = pullRequestBodyCandidates(actions);
  const labelReads = kindRule.reads;
  const guardRows = stateGuardRows(actions);
  // The Version Packages runs approval (`version-pr-runs.mjs`): judged on the pull and its head's runs before anything is sent.
  const approvals = actions.filter((a) => a?.op === VERSION_PR_RUNS_OP);
  const cardReads = new Map();
  const readToken = env.GITHUB_TOKEN ?? env.GH_TOKEN ?? '';
  if (candidates.length > 0 || labelReads.length > 0 || guardRows.length > 0 || approvals.length > 0) {
    if (!readToken) {
      const needs = candidates.length > 0
        ? `action ${candidates[0].action} (issue_patch)'s body is signed by its trailer, which passes only on a pull request`
        : labelReads.length > 0
          ? `action ${labelReads[0].action} (labels_add) adds a label the kind rule allows on only one kind`
          : guardRows.length > 0
            ? `the stroke takes a pm state off card ${guardRows[0].issue} or parks it, which the stateless write judges on the card`
            : `the stroke releases pull #${approvals[0].pull}'s held runs, which are judged on the pull and its head's runs`;
      console.error(`fleet-write/dispatch: PREREQUISITE NOT MET — ${needs}, and with no GITHUB_TOKEN / GH_TOKEN in the environment the target cannot be read. Nothing was sent.`);
      return EXIT_PREREQUISITE;
    }
    if (!deps.read) {
      const rearmedForRead = rearmThroughProxy(argv);
      if (rearmedForRead !== null) return rearmedForRead;
    }
  }
  if (candidates.length > 0) {
    const targets = await readPullRequestTargets(candidates, { repo: opts.repo, token: readToken, ...(deps.read ?? {}) });
    const issues = targets.filter((r) => r.verdict === 'issue');
    const unread = targets.filter((r) => r.verdict === 'unread');
    for (const r of targets) {
      if (r.verdict === 'pull') console.error(`fleet-write/dispatch: action ${r.action} (issue_patch)'s body is signed by its trailer — ${r.why}.`);
      else console.error(`fleet-write/dispatch: ${r.verdict === 'issue' ? 'REFUSED' : 'PREREQUISITE NOT MET'} — action ${r.action} (issue_patch)'s body opens with no signature line and is signed only by its trailer: ${r.why}.`);
    }
    if (issues.length > 0 || unread.length > 0) {
      if (issues.length > 0) console.error(`  An issue body opens with the signature line: ${SEAT_SIGNATURE_SHAPE}.`);
      if (unread.length > 0) console.error('  ⛔ An unread target is never a pass: re-run once the read answers, or sign the body on its first line.');
      console.error('fleet-write/dispatch: nothing was sent.');
      return issues.length > 0 ? EXIT_USAGE : EXIT_PREREQUISITE;
    }
  }
  if (labelReads.length > 0) {
    const kinds = await readLabelTargetKinds(labelReads, { repo: opts.repo, token: readToken, cache: cardReads, ...(deps.read ?? {}) });
    for (const r of kinds) {
      if (r.verdict === 'pass') console.error(`fleet-write/dispatch: action ${r.action} (labels_add) — ${opts.repo}#${r.issue} reads as ${r.kind === KIND_ISSUE ? 'an' : 'a'} ${r.kind}, and its labels are legal there.`);
      else console.error(`fleet-write/dispatch: ${r.verdict === 'unread' ? 'PREREQUISITE NOT MET' : 'REFUSED'} — action ${r.action} (labels_add): ${r.refusal}`);
    }
    const refused = kinds.filter((r) => r.verdict === 'refused');
    if (refused.length > 0 || kinds.some((r) => r.verdict === 'unread')) {
      console.error('fleet-write/dispatch: nothing was sent.');
      return refused.length > 0 ? EXIT_USAGE : EXIT_PREREQUISITE;
    }
  }
  if (guardRows.length > 0) {
    const judged = await readStateGuard(guardRows, { repo: opts.repo, token: readToken, cache: cardReads, ...(deps.read ?? {}) });
    for (const r of judged) {
      if (r.verdict === 'pass') console.error(`fleet-write/dispatch: ${opts.repo}#${r.issue} — the stroke leaves it with a state and no holder on a parked state.`);
      else console.error(`fleet-write/dispatch: ${r.verdict === 'unread' ? 'PREREQUISITE NOT MET' : 'REFUSED'} — ${opts.repo}#${r.issue}: ${r.refusal}`);
    }
    if (judged.some((r) => r.verdict !== 'pass')) {
      console.error('fleet-write/dispatch: nothing was sent.');
      return judged.some((r) => r.verdict === 'refused') ? EXIT_USAGE : EXIT_PREREQUISITE;
    }
  }
  if (approvals.length > 0) {
    const api = deps.read?.api ?? DEFAULT_API;
    const judged = await versionPrRunsSeatRows(actions, { repo: opts.repo, read: (path) => rest(api, path, {}, { fetch: deps.read?.fetch, token: readToken }) });
    for (const r of judged) console.error(`fleet-write/dispatch: ${r.verdict === 'pass' ? '' : r.verdict === 'unread' ? 'PREREQUISITE NOT MET — ' : 'REFUSED — '}action ${r.action} (${VERSION_PR_RUNS_OP}): ${r.line}`);
    if (judged.some((r) => r.verdict !== 'pass')) {
      console.error('fleet-write/dispatch: nothing was sent.');
      return judged.some((r) => r.verdict === 'refused') ? EXIT_USAGE : EXIT_PREREQUISITE;
    }
  }
  if (opts.dryRun) {
    console.error(`fleet-write/dispatch: DRY RUN — nothing sent. This is the request POST /repos/${RELAY_REPO}/dispatches would carry:`);
    console.log(JSON.stringify({ event_type: RELAY_EVENT_TYPE, client_payload: packed.payload }, null, 2));
    return EXIT_OK;
  }
  const token = env.GITHUB_TOKEN ?? env.GH_TOKEN ?? '';
  if (!token) {
    console.error('fleet-write/dispatch: PREREQUISITE NOT MET — no GITHUB_TOKEN / GH_TOKEN in the environment. Nothing was sent.');
    return EXIT_PREREQUISITE;
  }
  if (!deps.send) {
    const rearmed = rearmThroughProxy(argv);
    if (rearmed !== null) return rearmed;
  }
  const tool = 'scripts/pm/fleet-write/dispatch.mjs';
  const sendOne = (payload, keys) => sendFleetWrite(payload, { token, advisoryReadKeys: keys, advisoryNotes: noting.notes, reveal: opts.reveal, ...(deps.send ?? {}) });
  // A read longer than one page: the door reads the rest, each page its own stroke and key, and joins them (header).
  const result = await pageAdvisoryRead(await sendOne(packed.payload, armed.keys), { payload: packed.payload, session, send: sendOne, log: (l) => console.error(l) });
  // ⛔ The opened text reaches THIS process's stdout, and only on --reveal — never stderr, a log, a file or --json.
  // A listing's opened text is padded to the channel's size: its display alone trims the pad (`advisoryListDisplay`).
  if (opts.reveal) for (const r of result.reads ?? []) if (r.state === 'opened' && typeof r.plaintext === 'string') console.log(r.op === 'advisory_list' || r.op === 'dependabot_list' ? advisoryListDisplay(r.plaintext) : r.plaintext);
  if (!result.ok && (result.state === 'no-run' || result.state === 'timeout')) console.error(unconfirmedText(result, tool));
  if (result.state === 'held') console.error(heldText(result.hold, tool, EXIT_CI_HELD));
  if (result.notStored) console.error(notStoredText(result, tool));
  if (result.state === 'unverified') console.error(unverifiedText(result, tool));
  if (opts.json) {
    console.log(
      JSON.stringify({
        request_id: packed.payload.request_id,
        state: result.state,
        ok: result.ok,
        not_stored: result.notStored === true,
        run: result.run,
        dispatched_at: result.dispatchedAt === null ? null : new Date(result.dispatchedAt).toISOString(),
        held: (result.hold?.held ?? []).map(({ op, pull, until }) => ({ op, pull, until: new Date(until).toISOString() })),
        read_back: (result.readBack?.rows ?? []).map((r) => ({ action: r.action, op: r.op, where: r.where, verdict: r.verdict, class: r.cls, first_difference_byte: r.offset ?? null, sent_bytes: r.sentBytes ?? null, stored_bytes: r.storedBytes ?? null, found_by: r.foundBy ?? null, assignees: r.assignees ?? null, assignees_missing: r.assigneesMissing ?? null, labels: r.labels ?? null, labels_sent: r.labelsSent ?? null, labels_missing: r.labelsMissing ?? null })),
        annotations: (result.annotations?.rows ?? []).map((a) => ({ action: a.action, op: a.op, number: a.number, url: a.url })),
        advisories: (result.annotations?.advisories ?? []).map((a) => ({ action: a.action, op: a.op, ghsa_id: a.ghsaId })),
        // A read's outcome, its counts and field names alone — ⛔ never its text, which --reveal alone prints, above.
        advisory_reads: (result.reads ?? []).map((r) => ({ action: r.action, op: r.op, state: r.state, bytes: r.bytes, fields: r.fields, parts: r.parts, ...(r.op === 'advisory_read' ? { pages: r.pages ?? null, requests: r.requests ?? [packed.payload.request_id] } : {}), why: r.why || null })),
        // A note's read-back, its byte count alone — ⛔ never its text, which never left the file it was read from.
        advisory_notes: (result.notes ?? []).map((r) => ({ action: r.action, op: r.op, state: r.state, bytes: r.bytes, why: r.why || null })),
        runs: (result.runs?.rows ?? []).map((r) => ({ action: r.action, op: r.op, workflow: r.workflow, verdict: r.verdict, class: r.cls, candidates: r.candidates ?? 0, run: r.run ? { id: r.run.id, url: r.run.url, status: r.run.status, conclusion: r.run.conclusion, created_at: r.run.created_at, actor: r.run.actor } : null })),
      }),
    );
  }
  return result.ok ? EXIT_OK : exitForResult(result);
}

// ⛔ No top-level await here. The read-back imports post-stamped, which imports THIS file: were this module's evaluation
// still pending on `await main(…)`, that import would wait on it while it waits on the import — a deadlock node reports
// as exit 13, "unsettled top-level await" (measured, the first time the read-back ran from this entry). Settling the
// evaluation first and running `main` after it is what makes the dynamic import in `loadReadBackJudge` safe.
if (isEntrypoint(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => {
    if (process.argv.includes('--self-test') && !selfTestReachedVerdict) {
      console.error(
        '\n✗ fleet-write/dispatch self-test: selfTest() returned without reaching its verdict, so no success line was\n' +
          'printed. Exiting 0 here would report a self-test that never finished as one that passed.\n',
      );
      process.exit(1);
    }
    process.exit(code);
  });
}

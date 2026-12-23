#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/execute — the relay's executor: the writes a validated payload
 * asked for, in order, as the fleet App, on a GitHub Actions runner.
 *
 *   GITHUB_EVENT_PATH=event.json FLEET_WRITE_SENDER=login GITHUB_TOKEN=… node scripts/pm/fleet-write/execute.mjs   # client_payload from the event file
 *   node scripts/pm/fleet-write/execute.mjs --payload-file payload.json      # the same, payload from disk
 *   node scripts/pm/fleet-write/execute.mjs --self-test                      # offline: a fake platform, no network
 *
 * ## Where this runs, and what it holds
 *
 * `.github/workflows/fleet-write.yml` runs this as its last step, after the
 * validator refused nothing and `actions/create-github-app-token` minted an
 * installation token narrowed to `payload.repo` — plus, for a `transfer`
 * stroke alone, the transfer's one target (`tokenRepositoriesOf` in
 * `validate.mjs`) — and to `PERMISSIONS` (`ops.mjs`). That token arrives in `GITHUB_TOKEN`, from the environment
 * only: it is never printed, never written to a file, never placed in an
 * argument; every string this file emits is scrubbed of it, and the runner's
 * own secret masking is the second net, not the first. The App's private key
 * never reaches this process at all — the mint is the action's.
 *
 * ## The sender gate — authorization comes from the TARGET repo
 *
 * `github.event.sender.login` is the login GitHub resolved from the token that
 * sent the dispatch. Before the first write this file asks the target repo
 * what that login may do there — `GET /repos/{repo}/collaborators/{login}/permission`
 * — and refuses unless the answer is `write`, `maintain` or `admin`
 * (GitHub folds `maintain` into `permission: write`; `role_name` carries the
 * exact role, and both are read). A refusal is a run failure with zero writes.
 * There is no sender allowlist: GitHub's write permission on the target IS
 * the authorization, so a seat that can push to a repo can write to it as the
 * fleet, and one that cannot, cannot — whichever repo the dispatch landed on.
 * The gate runs on EVERY repository the token reaches: a transfer stroke is
 * refused unless the sender holds write on the source AND the target, the
 * same pair GitHub itself requires of a person who transfers a card.
 *
 * ## The run
 *
 * Every action is validated AGAIN here (defence in depth: the executor trusts
 * the validator's rule, not the step that ran it), then its requests are
 * issued in order with the App token: REST calls straight from the op table;
 * the pull-request GraphQL ops resolve the pull's node id with one GET first,
 * and land only when the answer's `pullRequest` SHOWS the state the op table
 * declares for them (`PR_LANDED_STATE` in `ops.mjs`) — a 200 with `data` and
 * no `errors` whose pull is not in that state is a FAILED action naming what
 * the answer showed, exactly as a REST 4xx is; a `transfer` reads the issue (refusing a pull request, or a card that no
 * longer answers from the source — already moved) and the target repository,
 * then sends `transferIssue` with both node ids and accepts only an answer
 * that places the card on the target. A transfer that fails prints the
 * installation remedy `transferRemedy` spells, in the log and the summary.
 * A `workflow_dispatch` is one POST the platform answers 204 to with no body,
 * carrying the inputs the op table closes for that file and nothing else
 * on the stroke's own repository (`WORKFLOW_DISPATCH_BY_REPO`: none for the
 * shard-timings refresh, `refresh_version_pr: "true"` alone for `release.yml`,
 * its bookkeeping lane, `apps: "affected"` alone for cloud's
 * `deploy-staging.yml`)
 * — its row reads `accepted`; the run it started is read back by the SEAT
 * (`dispatch.mjs`), never here, because the answer carries no run id, and the
 * token that request spends `actions: write` on reaches that path and the
 * failed-jobs re-run below, and no other (`ops.mjs`, `REFUSED_PATH_FAMILIES`).
 * A `run_rerun_failed` is fenced on the run and read back HERE (the section
 * of that name below), a `pr_enqueue_front` on the pull and its queue, and a
 * `pr_dequeue` on the pull, its queue and its cause.
 * The FIRST failure stops the run — later actions are NOT attempted, and the
 * summary says which — because a seat that dispatched five related writes
 * must be able to read exactly where the board was left. A 404 on a directed
 * label DELETE is the label already being gone: idempotent success, the same
 * reading `label-write.mjs` takes.
 *
 * Every write goes through `write-pace.mjs` like every other fleet write: the
 * gap between two writes and the back-off marker a platform refusal writes
 * apply on the runner too (the runner's own home holds the log; nothing is
 * shared with a seat container, and the twenty-action cap bounds the run).
 * No egress proxy stands in front of the runner, so the throttle reads none
 * of its answers as the proxy's (`proxyAnswered`, `write-pace.mjs`): a 403
 * here is GitHub's and takes the platform back-off path.
 *
 * ## Rule ⑤ on the runner — the executor announces the batch
 *
 * That log is fresh on every run and nothing reaches it from the seat, so a
 * seat's `--announce-batch` never applies here: left to rule ① alone, a stroke
 * of fifteen `issue_create` actions landed fifteen cards 3 s apart — 42 s from
 * one identity, the burst rule ⑤ exists to prevent. This file holds the whole
 * stroke, so it announces the batch itself: after the sender gate and before
 * the first write, a stroke carrying `DEFAULT_BATCH_THRESHOLD` or more
 * content-creating actions (`CONTENT_CREATING_OPS`, read off the op table in
 * `dispatch.mjs`) gets ONE `announceBatch` (kind `BATCH_KIND`) for its writes
 * from the first through the last content-creating one (`strokePacing`), so
 * each of those leaves `DEFAULT_BATCH_GAP_MS` after the one before; below the
 * threshold rule ①'s gap is unchanged. The transcript and the summary say so
 * in one line (`batchAnnouncedText`). Two refusals guard it, both before the
 * first write:
 *
 *   - a stroke whose pacing the relay job cannot hold — its `timeout-minutes`
 *     less the allowance an ordinary stroke has — is REFUSED with zero writes
 *     (exit 2, `strokeBudgetRefusal`), exactly as the packer refuses it at the
 *     seat (`dispatch.mjs`, its batch-gap section): run anyway, it could
 *     outlive the job, which the platform cancels mid-stroke with no summary.
 *     ⛔ Never a shorter gap instead;
 *   - an announcement the pace log cannot record is REFUSED (exit 10), the way
 *     `paceWrite` refuses an unrecordable write: unpaced is the state the
 *     throttle exists to prevent.
 *
 * ## The base sync — `pr_update_branch`, confirmed by MEASURE
 *
 * `PUT /repos/{repo}/pulls/{n}/update-branch` answers 202 "Updating pull
 * request branch." and merges asynchronously, so the answer is an acceptance,
 * not a landing. `confirmUpdateBranch` therefore polls `GET /pulls/{n}` every
 * `UPDATE_BRANCH_POLL_MS` for up to `UPDATE_BRANCH_WINDOW_MS` until the head
 * is no longer `expected_head_sha`, then reads `GET /repos/{repo}/commits/{sha}`
 * and prints old → new head with the merge commit's author as the platform
 * names it — the fleet-identity reading this op exists for, in the row and the
 * summary, so every real sync measures it. A window that expires is a FAILED
 * action whose sentence says UNCONFIRMED (the merge may still land; read the
 * pull, ⛔ never re-send), and the stroke stops there: a `pr_ready` queued
 * behind the sync never runs on an unconfirmed head.
 *
 * A 422 is two different things, and its sentence is never the judge — the
 * executor MEASURES: it re-reads the pull (a head that is no longer the
 * expected sha is a FAILED action naming both — the platform's "expected head
 * sha didn't match"), then `GET /repos/{repo}/compare/{base}...{head}`:
 * `behind_by` 0 means there was nothing to merge and the action LANDED as a
 * no-op, the row saying so and quoting the platform; anything else — a head
 * still behind its base, so the platform refused (an enqueued pull's "cannot
 * update" answer is read here, as a FAILED row), or a measure that could not
 * be read — is FAILED with the platform's sentence, never a no-op by default.
 * Any other status is FAILED as every REST 4xx is. The PUT is paced like
 * every other write verb.
 *
 * ## The failed-jobs re-run — `run_rerun_failed`, fenced on the RUN and read back
 *
 * The five fences on the run and its pull (`RERUN_FAILED_FENCES` in
 * `ops.mjs`: the workflow, the event, once, failed, the head) are facts about
 * the run, so this file is where they are AUTHORITATIVE
 * (`rerunFailedPreflight`). It first reads the job list of the run's attempt
 * 1, which is the read-back's baseline: the names of the jobs that concluded
 * `failure`. It then reads `GET /repos/{repo}/actions/runs/{run_id}` and, for
 * the pull the run names (`pull_requests[0].number`), that pull's own
 * `GET /repos/{repo}/pulls/{n}` — the last two requests before the POST — and
 * judges the five fences on those answers. The head fence compares the run's
 * `head_sha` with the pull's CURRENT head from that GET, never with the copy
 * the run embeds, and a run naming no pull is refused by name without a pull
 * read. A run or pull that could not be read, a fence that fails (every
 * failing one named, with what was read), a baseline that could not be read
 * whole, or a baseline with no failed job stops the action with the POST NOT
 * SENT: its row says `not sent`, zero writes, exit 5. A run re-run, or a pull
 * pushed to, by anyone between the seat's request and these reads is refused
 * here. ⛔ The seat wrapper's earlier check is advisory and is never trusted
 * in place of this one.
 *
 * The POST answers 201 with an empty body, which is an acceptance, not a
 * landing. `confirmRerunFailed` re-reads the run every `RERUN_FAILED_POLL_MS`
 * for up to `RERUN_FAILED_WINDOW_MS` until it shows `run_attempt` 2, then
 * reads attempt 2's job list and lands only on `rerunFailedReadBack`
 * (`ops.mjs`): every baseline job listed there is `queued` or
 * `in_progress`, at least one is, and the row names the new attempt and
 * those job ids. A baseline job not listed yet is named on the row, because
 * a job is listed when its needs finish. A failed job listed `completed` in
 * attempt 2 is a FAILED action. A window that never shows attempt 2, or that
 * never settles, is a FAILED action whose sentence says UNCONFIRMED: the
 * re-run may still start, so read the run and ⛔ never re-send. A re-send
 * would meet attempt 2 at the `once` fence anyway, and be refused there with
 * zero writes. Every read is an unpaced GET, and the one write is paced like
 * every write verb.
 *
 * ## The front-of-queue enqueue — `pr_enqueue_front`, fenced on the PULL and its QUEUE and read back
 *
 * The fences (`ENQUEUE_FRONT_FENCES` in `ops.mjs`: open, ready, the head,
 * not Version Packages, no governed path, the human-merge line count, a
 * queue read whole, no entry already jumped) are facts about the pull and the
 * queue, so this file is where they are AUTHORITATIVE
 * (`enqueueFrontPreflight`): the pull's own `GET /repos/{repo}/pulls/{n}`,
 * its whole file list (every page, the governed slice through the register
 * as the governed-review follow-up reads it), then its base's queue by
 * GraphQL query (`MERGE_QUEUE_READ_QUERY`, unpaced: a query writes nothing)
 * — the last reads before the mutation. A read that fails or a fence that
 * fails stops the action with the mutation NOT SENT, zero writes, exit 5.
 * The mutation sends the node id and the expected head (`expectedHeadOid`).
 * GraphQL errors on it are a FAILED action naming the grant when the
 * platform says "not accessible by integration". A 200 is an acceptance:
 * `confirmEnqueueFront` re-reads the queue every `ENQUEUE_FRONT_POLL_MS` for
 * up to `ENQUEUE_FRONT_WINDOW_MS` and lands only on `enqueueFrontReadBack`
 * (the entry jumped, nothing ahead). Queued without the jump, or behind
 * another, is FAILED at once and says the pull IS queued — ⛔ never re-sent.
 *
 * Over the human-merge line the `size` fence asks for the SIZE lift
 * (`ops.mjs`, "The SIZE lift"): only then are the pull's reviews read, after
 * the queue (`GET …/pulls/{n}/reviews`, one page at the endpoint's maximum, a
 * full page read as unreadable) and reduced by the queue guard's
 * `authorizedApprovalVerdict`; an approval that is not on the head reads the
 * action's `approval_comment` by its own GET. Unread, unauthorised, elsewhere,
 * carried by nobody or by a comment holding a seat signature on any line
 * (`readSignatureLine`, passed in), the line holds and the mutation is NOT SENT.
 *
 * ## The dequeue — `pr_dequeue`, fenced on the PULL, its QUEUE and its CAUSE, audited, and read back
 *
 * One action, one function (`dequeueAction`): the fences (`DEQUEUE_FENCES` in
 * `ops.mjs`) are AUTHORITATIVE here (`dequeuePreflight`), judged on the
 * pull's own GET, its base's queue read with each entry's merge-group rollup
 * (`DEQUEUE_QUEUE_READ_QUERY`, unpaced) and — for `seat-asks` alone — the
 * landing seat its body's signed trailer names (`readPrBodyTrailer`; none
 * named is a refusal, the comments unread) and then its comments, every page
 * to a cap, a comment counting only when the relay wrote it and its first
 * line is a signature naming that seat, its account and the dispatching
 * session (`signedByLandingSeat`). A read or fence that fails writes NOTHING,
 * exit 5, and so does a pull whose read carries no node id. Then the ONE
 * audit comment, a paced POST, whose 201 with an id is required before
 * anything else is sent; then the mutation on the node id that same pull
 * read answered (no second read between the comment and the mutation); then
 * the queue re-read every `DEQUEUE_POLL_MS` for up to `DEQUEUE_WINDOW_MS`
 * until it no longer lists the pull, and the pull's own GET read open with
 * `merged` false (`dequeuePullAfter`) twice, one `DEQUEUE_POLL_MS` apart. GraphQL errors are FAILED naming the
 * grant when the platform says "not accessible by integration"; a pull that
 * merged, or closed, inside the window is FAILED naming it; a read-back that
 * still lists the pull after the window is FAILED, UNCONFIRMED. Every failure after the comment names the
 * comment, which stands: the run's row is the outcome it points to.
 *
 * ## The hierarchy link — `sub_issue_add` / `sub_issue_remove`, fenced on the CARDS and read back
 *
 * The fences on the two cards (`SUB_ISSUE_FENCES` in `ops.mjs`: parent,
 * child, and free for an add or listed for a remove) are facts about the
 * board, so this file is where they are AUTHORITATIVE (`subIssuePreflight`):
 * it reads the parent's and the child's own `GET /repos/{repo}/issues/{n}`,
 * then — only when both pass — the child's `GET …/issues/{child}/parent` for
 * an add, or the parent's sub-issue list (`readSubIssues`: every page at the
 * endpoint's maximum, to a cap; a walk past the cap is a truncated SUBSET and
 * never read as absent) for a remove, and judges every fence on those
 * answers. A fence that fails — every failing one named, with what was read —
 * stops the action with the write NOT SENT: its row says `not sent`, zero
 * writes, exit 5. The body the write carries is `{ sub_issue_id }`, the id
 * the CHILD's own answer gave, ⛔ never a number and never `replace_parent`.
 *
 * An add whose child already answers to THIS parent sends nothing: it is a
 * measured no-op, landed only when the parent's list reads the child back
 * (row status `not sent`, its result saying `no-op`). Every other write's
 * answer — 201 for the add, 200 for the remove — is an acceptance, not a
 * landing: `confirmSubIssue` re-reads the parent's list every
 * `SUB_ISSUE_POLL_MS` for up to `SUB_ISSUE_WINDOW_MS` and lands the action
 * only on `subIssueReadBack` (`ops.mjs`): the list lists the child's id
 * (add) or no longer does (remove). A non-2xx answer is a FAILED action with
 * the platform's sentence and nothing read back; a list that never settles,
 * or never reads whole, is a FAILED action whose sentence says UNCONFIRMED:
 * read the parent and ⛔ never re-send. Every read is an unpaced GET, and the
 * one write is paced like every write verb.
 *
 * ## The mailbox branch delete — `mailbox_branch_delete`
 *
 * Its fences and its landing are listed once, in `ops.mjs`'s header ("The one
 * row that deletes a ref"); they are AUTHORITATIVE here, each that fails named.
 *
 * ## The advisory rows that write — fenced on the ADVISORY, printing none of its text
 *
 * `ops.mjs`'s header section "The rows that write a security advisory"
 * is the authority, and its "The one row that READS an advisory" for the read
 * below; this is where their fences and landings are measured.
 *
 *   - `advisory_report` is ONE POST of the row's body to the private-report
 *     endpoint, and nothing is read first. It LANDS on a 2xx whose answer
 *     carries a `ghsa_id` in its shape (`advisoryReportReadBack`): the row
 *     names that id and the state, and a notice annotation names the id
 *     (`relayAdvisoryAnnotationMessage`, `dispatch.mjs`), and the seat is done
 *     (`advisory_collaborators_add` only when a maintainer asks for it). A 2xx without an id is a FAILED
 *     action whose sentence says UNCONFIRMED — a report may have been filed,
 *     so ⛔ never re-sent.
 *   - `advisory_create` is the same shape: ONE POST of the row's body to the
 *     bare collection, nothing read first, LANDED on a 2xx whose answer
 *     carries a `ghsa_id` and reads state `draft` (`advisoryCreateReadBack`),
 *     its row (`advisoryCreateLandedText`) and annotation naming the id. A 2xx
 *     without an id is UNCONFIRMED, one in another state FAILED: neither is
 *     ever re-sent.
 *   - `advisory_collaborators_add`, `advisory_versions` and `advisory_state`
 *     are fenced HERE, where the fences are AUTHORITATIVE
 *     (`advisoryPreflight`): the executor reads
 *     `GET /repos/{repo}/security-advisories/{ghsa_id}`, the last request
 *     before the PATCH, and judges `ADVISORY_FENCES` on that answer — a read
 *     that is not a 200 advisory, an answer naming another advisory, a state
 *     the action may not act in (`triage` / `draft` for the collaborators;
 *     `draft` for the versions; `ADVISORY_TRANSITIONS` for a state change:
 *     `draft` from `triage` or `closed`, `closed` from `triage` or `draft`,
 *     `published` from `draft` alone, a target the table does not name from
 *     nothing), a list the versions may not replace whole — a listed package
 *     neither set by `versions` nor removed by `drop`, or a `drop` naming a
 *     package the advisory does not list, by its position — a publish whose
 *     versions are not set (the `versions` fence), or a publish whose
 *     description still carries a seat signature line (the `notes` fence,
 *     `advisoryNoteSectionCount` — the count named, never the text), or one
 *     whose description is neither text nor none, stops the action with the
 *     PATCH NOT SENT: its row says `not sent`, zero writes, exit 5. A
 *     publish's residual window is its one read: a note landing between that
 *     GET and the PATCH is published, because the read-back judges the state
 *     and the versions, never the description.
 *     The collaborators' logins are merged case-insensitively
 *     (`advisoryCollaboratorPlan`): when every login asked for is already a
 *     collaborator nothing is sent, the row `not sent` and its result saying
 *     `no-op`, exit 0. Otherwise the ONE PATCH carries exactly
 *     `{ collaborating_users }` — the existing logins as the advisory listed
 *     them, then the missing ones — or exactly `{ state }`, the one asked for —
 *     or, for the versions, the table's `{ vulnerabilities }`, the entries alone.
 *     The action LANDS only on its own answer (`confirmAdvisory`): every login
 *     sent listed (`advisoryReadBack`), exactly the entries sent and no
 *     dropped package listed on a draft (`advisoryVersionsReadBack`), or the
 *     state asked for shown
 *     (`advisoryStateReadBack`) — a publish only when its answer also lists
 *     exactly the entries its GET read, and then, alone of this row's
 *     landings, with a notice annotation naming the id
 *     (`relayAdvisoryAnnotationMessage`, `dispatch.mjs`), public once
 *     published. A non-2xx is a FAILED action carrying its
 *     cause and then `ADVISORY_ACCESS_REMEDY`; a 2xx that does not show the
 *     result is a FAILED action naming what it shows.
 *   - `advisory_severity` is fenced HERE the same way (`advisoryPreflight`,
 *     `ADVISORY_SEVERITY_FENCES`): the advisory's own GET must read `triage`,
 *     `draft` or `closed` (`ADVISORY_SEVERITY_STATES`; `published` and
 *     `withdrawn` refused) and carry no CVSS vector — the platform refuses a
 *     severity while one is set (`ops.mjs`, the row's section) — or the
 *     PATCH is NOT SENT, exit 5. The ONE PATCH carries the table's
 *     `{ severity }` and nothing else, and the action LANDS only when its
 *     answer, still unpublished, stores the severity sent
 *     (`advisorySeverityReadBack`). Its row (`advisorySeverityLandedText`)
 *     names the id and the state and says the answer stores the one sent —
 *     ⛔ never the severity word, which `advisory_list` seals.
 *
 * ⛔ The payload reaches this file through the event file (`readEventPayload`,
 * `validate.mjs`), never through `env:`, and the text this path prints — row,
 * log line, step summary, annotation — is built from the advisory's id, its
 * state, its collaborators' logins and counts ALONE (`advisoryReportLandedText`, `advisoryCreateLandedText`,
 * `advisoryLandedText`, `advisoryVersionsLandedText`, `advisoryStateLandedText`, `advisorySeverityLandedText`, `advisoryFenceText`, each
 * value in its own shape through `advisoryPrintable`), plus, on a refusal,
 * its CAUSE (`advisoryRefusalCause`): the platform's `message` and
 * `documentation_url` from the refusal's own answer — each capped
 * (`ADVISORY_REFUSAL_MESSAGE_CAP`, `ADVISORY_REFUSAL_URL_CAP`) and flattened to
 * one table-safe line, never its `errors` or the rest of its body — so the
 * reading a seat puts to the maintainer carries the reason, whatever message
 * the platform chose. A message or a URL that reproduces any prose of the
 * payload or of the advisory the preflight read (`advisoryProseOf`, a
 * 16-character window) is WITHHELD and the row says so. `resultOf`,
 * which reads an answer's `html_url`, never sees an advisory's answer. The
 * self-test files a report and a draft and serves advisories carrying a marker in
 * their summary, description and vulnerabilities and in every other field, and finds
 * it in no line this file emits; its ablation is recorded in the PR that
 * landed this. The GET is an unpaced read; the POST and the PATCH are paced
 * like every write verb.
 *
 * ## The read — `advisory_read`, sealed before anything leaves (`advisoryReadAction`)
 *
 * ONE `GET /repos/{repo}/security-advisories/{ghsa_id}`, nothing written. A
 * GET that never reached the platform (the call threw: `rest`'s status 0) is a
 * FAILED action with `ADVISORY_READ_UNREACHED` and the row status
 * `not reached` — no HTTP status, no grant remedy, ⛔ never the exception's
 * message. On an answer, the executor judges `ADVISORY_READ_FENCES` on it — a 200 advisory, the
 * one the action names, and a row whose `senderGate` the table knows
 * (`target-write`, by the maintainer's ruling `ops.mjs` records: the sender
 * gate this stroke already passed before the GET; any other value closed) —
 * and on any failure seals nothing and emits nothing: a FAILED action, exit 5,
 * whose row names the fences and the status alone. Otherwise it seals
 * `ADVISORY_READ_FIELDS` of the answer to the action's `public_key`
 * (`advisoryReadPlaintext`, `sealAdvisoryRead`, bound to the request id, the
 * action's index and the id) — ONE page of it, the action's `page`, padded to
 * the channel's full size (`advisoryReadPage`, `ops.mjs` "One page a stroke"),
 * so every landed read is ten parts — and emits the sealed page as notice parts
 * (`advisoryReadParts`, `relayAdvisoryReadAnnotationMessage`) — the ONE
 * channel back, the one a seat container can read. A seal that throws is a
 * FAILED action with `ADVISORY_READ_SEAL_FAILED`, ⛔ never the exception's
 * message, and no part, and so is a seal that is not exactly the channel's
 * size; an answer over `ADVISORY_READ_MAX_PAGES` pages is a FAILED action
 * with the one sentence `ADVISORY_READ_OVER_CAP`, and no part. It LANDS only on a 200 whose fences
 * hold and whose seal succeeded and fit.
 *
 * ⛔ What this path prints — the row, the log line, the step summary — is the
 * HTTP status, one fixed sentence (`ADVISORY_READ_LANDED` or the failure's)
 * and `advisoryReadCall`, the call with the id left out — the same lines for
 * every size and every page, so no line but the ciphertext varies with it. Never the id, the state, the platform's message unless
 * `ADVISORY_PLATFORM_MESSAGES` names it, or any field of the answer; the
 * notices carry the ciphertext alone. The self-test serves the marker in the
 * summary, the description and the vulnerabilities and finds it in no line,
 * row, summary or annotation, nor in the sealed answer's bytes, and opens the
 * parts back to the GET's fields byte for byte; the ablation is recorded in
 * the pull request that landed this.
 *
 * ## The listing — `advisory_list`, projected, padded and sealed before anything leaves (`advisoryListAction`)
 *
 * The row's gate first: a `senderGate` other than `target-write` (the gate
 * this stroke already passed) is a FAILED action with ZERO requests. Then,
 * for each state of `ADVISORY_LIST_STATES` in order, one walk of the
 * collection's GETs (`advisoryListPagePath`), nothing written: a page fails
 * its fences (`advisoryListPageFailure`: 200, a list, every item an advisory
 * in the state asked for, its severity and dates in their declared shapes) ⇒
 * FAILED, naming the status alone, with
 * `ADVISORY_LIST_ACCESS_REMEDY` on a refusal; a page that never reached the
 * platform ⇒ FAILED with `ADVISORY_LIST_UNREACHED` and the row status
 * `not reached`; every page's `Link` is read through `advisoryListNextCursor`:
 * a link naming the collection by numeric id has the repository's own id read
 * once (`GET /repos/{repo}`, `advisoryListRepoIdOf`; unread ⇒ FAILED naming
 * its status), and a link it refuses ⇒ FAILED with the link's shape beside the
 * sentence (`advisoryListLinkShape`, ⛔ never a value); a short page whose link names no next page,
 * or a full one whose link names none, ends the walk, and a short page that
 * still names one ⇒ FAILED with `ADVISORY_LIST_SHORT_PAGE_NEXT`; a full page
 * with a next link is followed only on the cursor it admits, ⛔ never the link
 * itself; an advisory met twice ⇒ FAILED; a walk still pending
 * after `ADVISORY_LIST_PAGE_CAP` pages ⇒ FAILED, never a truncated answer.
 * Otherwise it projects each advisory to `ADVISORY_LIST_FIELDS`
 * (`advisoryListPlaintext`), pads the JSON to `ADVISORY_LIST_PADDED_BYTES`
 * (`advisoryListPadded`: over it ⇒ FAILED, nothing emitted), seals it to the
 * action's `public_key` under `advisorySealAad` and emits exactly
 * `ADVISORY_READ_MAX_PARTS` notice parts — a seal that throws, is not
 * base64url or is not exactly the channel's size ⇒ FAILED with
 * `ADVISORY_READ_SEAL_FAILED` and no part. Every failure seals and emits
 * nothing. `rest` hands the answer's `Link` header back for this walk.
 *
 * ⛔ What this path prints — the row, the log line, the step summary — is
 * `advisoryListCall`, the last page's HTTP status and one fixed sentence:
 * `ADVISORY_LIST_LANDED` or the failure's. Never an id, a count, a state, a
 * severity, a cursor, a page number, or a byte or part count. The self-test
 * serves items carrying a summary, a description, vulnerabilities and a
 * marker in each, and finds the marker in no line, row, summary or
 * annotation, nor in the opened plaintext.
 *
 * ## The Dependabot alerts listing — `dependabot_list`, the same path, its own module (`dependabotListAction`)
 *
 * `dependabot.mjs` spells the row's gate, its ONE walk of the open alerts on
 * the platform's cursor, the fences, the projection, the pad, the seal and
 * every sentence, and its header is the authority on them; this file hands it
 * `rest` and prints what it returns exactly as the listing's: the row's call
 * is `dependabotListCall` (its one state, never a cursor), its status the last
 * page's, its result `DEPENDABOT_LIST_LANDED` or one fixed failure, and its
 * notes the ten notice parts titled `fleet-write dependabot_list`. Its token
 * carries `vulnerability-alerts: read` for this stroke alone. ⛔ Never an
 * alert number, a package, a manifest, a severity, an advisory id, a count, a
 * cursor or a page number on any line; the self-test serves alerts carrying a
 * marker in every field that does not cross and finds it nowhere.
 *
 * ## The note — `advisory_note`, opened here, appended once and read back (`advisoryNoteAction`)
 *
 * The relay's key first: the private half (the repository secret the workflow
 * hands the execute step for a note's stroke alone, `ADVISORY_NOTE_KEY_ENV`,
 * read once and deleted from this process's environment) is judged against the
 * committed public half (`advisoryNoteKeyFailure`); none, a null committed half
 * or a pair made apart is a FAILED action before any request. Then the
 * advisory's GET and `ADVISORY_NOTE_FENCES` on it — a 2xx, the advisory named,
 * a state in `ADVISORY_NOTE_STATES` (never published or withdrawn), a
 * description that is text or null; the open (`openAdvisoryNote`, bound to the
 * request id, the action's index, the op and the id — anything else is
 * `ADVISORY_NOTE_OPEN_FAILED`); the section judged again
 * (`advisoryNoteSectionFailure` — the seat's check is never trusted alone);
 * every line of the judged section of at least `ADVISORY_NOTE_MASK_MIN_CHARS`
 * handed to the runner's `::add-mask::` (`maskCommand`; the runner never
 * echoes it), save one that occurs in the note's own notice
 * (`advisoryNoteMaskValues`: masked, it would star the line the seat reads); a
 * SECOND fenced GET immediately before the write, refused if the description
 * changed since the first — the platform offers no conditional write on it;
 * the cap, `ADVISORY_DESCRIPTION_MAX_CHARS` code points. Then ONE PATCH of
 * `{ description }` — the text read, byte for byte, `ADVISORY_NOTE_SEPARATOR`
 * and the section (`advisoryNoteDescription`) — and the read-back: the PATCH's
 * answer, then a GET after it, each exactly that text (`advisoryNoteReadBack`;
 * other text before the section is a raced write). A PATCH that threw is
 * UNCONFIRMED and a read-back that fails is FAILED, each saying
 * `ADVISORY_NOTE_NOT_RESENT`. Residual window: a write landing between the
 * second GET and the PATCH is overwritten undetected (about one round trip);
 * one after the PATCH is caught by the read-back.
 *
 * ⛔ What this path prints — the row, the log line, the step summary, the ONE
 * notice — is the call, the status, the id, the state, byte counts and the
 * section's HMAC-SHA256 under the seat's one-time digest key (never a bare
 * digest a reader could test a guess against); a refusal quotes the platform
 * only in `ADVISORY_PLATFORM_MESSAGES`. Never a byte of the note, the
 * description or the key. The self-test serves both texts with a marker and
 * finds it — as text, URI-encoded, hex or base64 — in no line, row, summary,
 * annotation, pace line or real process's output.
 *
 * ## The rewrite — `advisory_rewrite`, opened through the note's door, replaced once and read back (`advisoryRewriteAction`)
 *
 * The note's path, step for step, on the note's key and envelope (`ops.mjs`,
 * "The one row that REPLACES an advisory's text"): the key judged first; the
 * advisory's GET and `ADVISORY_REWRITE_FENCES` — the note's fences with
 * `ADVISORY_REWRITE_STATES` (`triage`, `draft`, `closed`; never published or
 * withdrawn) and a summary that is text or null; the open under the
 * REWRITE's associated data (a note's seal is `ADVISORY_NOTE_OPEN_FAILED`
 * here); the text judged again (`advisoryRewriteFailure`), then every line of
 * each field masked; a SECOND fenced GET immediately before the write,
 * refused if its state left the fence or the summary or the description
 * changed since the first. Then ONE PATCH of exactly the fields sealed and
 * the read-back (`advisoryRewriteReadBack`): the PATCH's answer, then a GET
 * after it, each holding every field sent byte for byte and the field not
 * sent as read. A PATCH that threw is UNCONFIRMED and a read-back that fails
 * is FAILED, each saying `ADVISORY_REWRITE_NOT_RESENT`. Its ONE notice is the
 * note's spelling, op `advisory_rewrite`: the sealed text's byte count and
 * the keyed digest of the text the GET after the PATCH STORES
 * (`advisoryRewriteStoredDigest`). Residual window, the note's: a write or a
 * state move landing between the second GET and the PATCH is not seen before
 * the write (about one round trip); the read-back judges the text, not the
 * state, so a publish inside that window lands the row and prints the state
 * it read. ⛔ It prints what the note prints — the call, the status, the id,
 * the state, byte counts and that digest — and never a byte of the summary
 * or the description, old or new.
 *
 * ## The assignees and labels legs — `pr_create` with `assignees` / `labels`, the requests that read an earlier answer
 *
 * The op table spells each leg's path with a placeholder and `fromAnswer:
 * 'number'` (`ops.mjs`, its header). Within one action the requests run in
 * order and the FIRST answer — the create's — is kept; a descriptor carrying
 * `fromAnswer` is filled from that answer, ⛔ never from a later leg's
 * (the assignee POST answers the issue object, which happens to carry a
 * number, and the label POST answers an array, which carries none; neither
 * is the create) — `fillFromAnswer`: the field must be a positive integer,
 * and the path is the placeholder replaced by it, so the pull the assignee
 * or label lands on is the one the platform answered, ⛔ never one the
 * request named. An answer without it is a FAILED action with the leg NOT
 * SENT — its row says so, status `not sent` — and the stroke stops there as
 * on any failure. Each leg's landing is judged by its answer against what
 * was sent (`requestLanded`): the assignee leg's `assignees` against
 * `assigned` — GitHub documents a login the caller cannot apply as "silently
 * ignored", the 201 still answered; the label leg's answer, the pull's whole
 * label set, against `labelled` — a name sent and not listed did not land.
 * An answer listing fewer than sent is a FAILED action naming the missing
 * login or name, never a quiet partial; MORE than sent is not judged (the
 * Auto Label workflow writes `documentation` and `size/*` on open, additively,
 * so both sets land). The row prints the assignees, or the labels, as the
 * platform lists them (`resultOf`). Both legs are paced like every other
 * write verb.
 *
 * ## The governed-review follow-up — after `pr_ready`, ⛔ never after `pr_create`
 *
 * Once a `governedReview` row's own requests have landed (`GOVERNED_REVIEW_OPS`
 * in `ops.mjs`, its header section of this name: `pr_ready` alone, at the pull
 * the action names — the draft open summons nobody, because a human is asked
 * only at the seat's hand-off, `pr_request_reviewers` after its `## 席位核对`
 * ACCEPT and a same-head `## Contract review` PASS, so a `pr_create` is the
 * create plus the legs the caller spelled and nothing reads the pull's files
 * there), `requestGovernedReview` reads the pull's file list in
 * full (`readPullFiles`: every page, a cap that reds as a truncated subset) and
 * hands the paths to `governedReviewPlan`, a pure function over the register:
 * `governedPathsIn` scoped to `payload.repo` through `repoIdForSlug`, then
 * `landingTierOf` over the matched slice — a Tier H hit is the only answer that
 * sends anything; a Tier S or ungoverned diff, or a target outside
 * `GOVERNED_REPOS`, is ONE row saying so and zero writes. On a Tier H hit it
 * reads the pull (its author, pending `requested_reviewers`, `assignees`) and
 * its submitted reviews, and the plan is the `GOVERNED_APPROVERS` accounts
 * NOT in that union — requested, assigned or reviewed, the coverage the H43
 * patrol reads — so a re-run, a `pr_ready` after the seat's hand-off, or the
 * platform's own CODEOWNERS request landing first costs no write. The pull's
 * own author is never requested (GitHub answers 422) — a missing approver
 * who IS the author is ASSIGNED instead, the documented fallback. The writes
 * are what `governedReviewRequests` spells, judged by `requestLanded` as the
 * legs above are (`requested` against the pull's pending requests, `assigned`
 * against its assignees), one row each, paced like every write verb. An
 * unreadable file list, pull or review list, a truncated walk, or a refused
 * write is a FAILED action — the pull is open or ready, the row says what was
 * not sent, and the stroke stops there as on any failure: silence here is the
 * defect this follow-up exists to close, so it is never a quiet skip.
 *
 * The `workflows` row's split: when EVERY governed hit is that row and the
 * target is in its `split.repos` (`workflowSplitReadable`), the follow-up
 * reads the queue guard's own measure — `readWorkflowDiff`, imported, merge
 * base → head (`workflowReadingFor`: the compare answers the merge base, the
 * checkout must be the target by its origin, the two commits are fetched by
 * sha at depth 1 when missing) — and a reading that says S requests nobody.
 * ⛔ Fail closed: no checkout, a commit missing, git throwing, an unread
 * compare, an H reading, a mixed pull or a repository outside `split.repos`
 * requests exactly as the path-only plan, and the verdict row says which.
 *
 * The low-risk skills arm (maintainer ruling 2026-11-14 on #33501,
 * 「同意 把低风险的 Tier H 放权给座位」): when EVERY governed hit is a catalog
 * row carrying `lowRisk` for the target (`lowRiskArmReadable`), the follow-up
 * reads the arm's own reading with the register's own readers
 * (`lowRiskReadingFor`: `pullLowRiskReading` over the pull answer,
 * `pullCatalogStatuses` over the file walk, `fetchTimelineOver` over the relay
 * token, and `pullChangesetReading` / `pullCatalogReading` from the checkout
 * once the compare answers the merge base and the head is fetched by sha at
 * depth `ahead_by + 1`), hands it to `governedReviewPlan`, and the arm's own
 * `lowRiskArmVerdict` decides: Tier S requests nobody. When that reading leaves
 * the arm's RECORD STAGE pending — every pull-read condition holds — the
 * follow-up reads the stage too, through the queue guard's one reader
 * (`readLowRiskRecordStage`: the card the pull delivers, both comment threads
 * cut to trusted authors, the labels and timeline of every card it names), and
 * asks the arm again. ⛔ Fail closed: a
 * condition broken (`Clause-②` not a bare `no`, a `security` label now or
 * removed, on the pull or on a card it names, a catalog path named for security, auth
 * or permission, a catalog file added, deleted, renamed or not regular, a
 * changeset releasing more than the skills catalog, a path off the allowlist,
 * a contract-review record on the head that lacks one bare
 * `Security-touching: no`), a reading not made (no checkout, an unread
 * timeline, a refused compare, a head past `LOW_RISK_FETCH_DEPTH_CAP`, another
 * repository, a failed fetch, an unread thread or label list, no derivable
 * card), a mixed pull or a repository outside `lowRisk.repos` requests exactly
 * as the path-only plan, and the verdict row says why.
 *
 * The `.claude/**` declaration split (maintainer ruling 2026-11-19 on #35321):
 * the plan chains `applyRuleChangeSplit` last, as the register's
 * `governedTierFor` does, so the path-only plan reads a `.claude/**` pull
 * Tier H — a path list cannot say what its body declares. When EVERY governed
 * hit is a row carrying `ruleChange` for the target and no path sits under
 * `.claude/settings*.json` or `.claude/hooks/` (`ruleChangeReadable`), the
 * follow-up reads the body off the pull answer (`pullLowRiskReading`) and,
 * when the body declares a seat value (`none`, or `ruled` with its
 * `Ruling-ref:` line), the record stage through the queue guard's one reader
 * (`readLowRiskRecordStage`, card labels left unread) — the record must stand
 * at its tier, read a clean PASS and carry the same `Rule-change-verified:`
 * value (`ruleChangeReadingFor`). Only then does it request nobody. ⛔ Fail
 * closed: `Rule-change: yes`, no line, a settings or hooks path, a record
 * absent, unread or not verifying, a mixed pull, or a repository outside
 * `ruleChange.repos` requests exactly as the path-only plan, and the verdict
 * row says why. A record carried from an older head is refused here (no
 * checkout diffs the hops), so it requests too.
 *
 * ## The step summary — what a person reads back
 *
 * `$GITHUB_STEP_SUMMARY` gets one table per run: request id · sender and its
 * role · session · target, then one row per request — op, endpoint, HTTP
 * status, and the resulting id / url — and a last line saying how many landed
 * or where it stopped. Text is passed through unchanged: attribution stays
 * the session id inside the text, per protocol.
 *
 * ## The annotations — the numbers a seat CAN read
 *
 * A seat container reads neither this job's log (the endpoint answers 302 to
 * blob storage its egress proxy refuses) nor its step summary (the check
 * run's `output.summary` is null), but it does read the check run's
 * annotations. So for every action whose op creates or moves a card
 * (`ANNOTATED_OPS` in `dispatch.mjs`) and whose request LANDED, this file
 * prints ONE workflow command to stdout — a `notice` titled
 * `fleet-write <op>` whose message `relayAnnotationMessage` spells as
 * `fleet-write action=<i> op=<op> number=<n> url=<url>` — and the runner turns
 * it into an annotation. The number and url are read from the platform's
 * ANSWER to that request (`ANNOTATION_ANSWERS`: the created issue's
 * `number` / `html_url`, the `transferIssue` answer's `issue.number` /
 * `issue.url`), ⛔ never from the request; an answer that carries neither, or
 * a message `parseRelayAnnotation` would not read back as exactly this
 * number, url and landing repository, emits nothing and says so — the
 * reader's fallback then finds the card. No other op emits one. The
 * platform keeps 10 notice annotations per step and 50 per job and drops the
 * rest without a word (actions/toolkit `docs/problem-matchers.md`), so a
 * stroke past ten such ops names only its first ten; `dispatch.mjs`'s header
 * section of the same name is the reader's half. The message is escaped the
 * way actions/toolkit `command.ts` escapes a command's data and properties.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0   every action landed.
 *   2   the payload was refused (the reasons are printed and summarised) — or the
 *       stroke's rule ⑤ pacing is over the relay job's budget; zero writes.
 *   3   PREREQUISITE NOT MET — no token, no sender, the permission read did
 *       not answer, or the platform was unreachable; zero writes.
 *   4   the sender is not authorized on the target repo; zero writes.
 *   5   an action FAILED; the summary names it and which earlier ones landed —
 *       a `run_rerun_failed` refused at a fence among them, its POST not sent,
 *       and an `advisory_collaborators_add`, `advisory_versions` or
 *       `advisory_state` refused at a fence, its PATCH not sent, and an `advisory_read` refused at a fence,
 *       whose seal failed or did not fit — nothing of it emitted.
 *  10   the write throttle refused (its prescription was printed), or a stroke's
 *       rule ⑤ batch could not be recorded; zero writes in that second case.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../../invoked-as.mjs';
// The register and the approver list, READ — never restated here (the ops.mjs header, "The governed-review follow-up").
import {
  applyLowRiskArm,
  applyRuleChangeSplit,
  applyWorkflowSplit,
  fetchTimelineOver,
  GOVERNED_TIER_H,
  GOVERNED_TIER_S,
  governedPathsIn,
  HUMAN_MERGE_LINE_THRESHOLD,
  landingTierOf,
  LOW_RISK_ARM_RULING,
  LOW_RISK_RECORD_LINE,
  LOW_RISK_RECORD_STAGE,
  pullCatalogReading,
  pullCatalogStatuses,
  pullChangesetReading,
  pullLowRiskReading,
  pullPathsFrom,
  readWorkflowDiff,
  repoIdForSlug,
  RULE_CHANGE_RULING,
  slugFromRemote,
} from '../check-governed-merges.mjs';
import {
  authorizedApprovalVerdict,
  GOVERNED_APPROVERS,
  loadRecordRecognisers,
  makeCommentReader,
  makeLabelReader,
  makeTimelineReader,
  readLowRiskRecordStage,
  unreadableApproval,
} from '../check-governed-queue-guard.mjs';
import { comparedSignature, readSignatureLine, signatureShapedLine, withSeatNumbers } from '../check-half-states.mjs';
import { scrub } from '../fleet-token.mjs';
import { classifyHttp } from '../label-write.mjs';
import { announceBatch, EXIT_WRITE_PACE_REFUSED, fmtDuration, isWriteMethod, noteResponse, paceFilePath, paceWrite, releaseWriteLease, unrecordableText } from '../write-pace.mjs';
import {
  ADVISORY_ANNOTATED_OPS,
  ADVISORY_PUBLISH_OP,
  ADVISORY_READ_OPS,
  ANNOTATED_OPS,
  advisoryNoteSectionFailure,
  parseRelayAdvisoryAnnotation,
  parseRelayAdvisoryNoteAnnotation,
  parseRelayAdvisoryReadAnnotation,
  parseRelayAnnotation,
  readPrBodyTrailer,
  RELAY_ANNOTATION_PREFIX,
  relayAdvisoryAnnotationMessage,
  relayAdvisoryNoteAnnotationMessage,
  relayAdvisoryReadAnnotationMessage,
  relayAnnotationMessage,
  strokeBudgetRefusal,
  strokePacing,
} from './dispatch.mjs';
import {
  ADVISORY_ACCESS_REMEDY,
  ADVISORY_OPEN_STATES,
  ADVISORY_READ_ACCESS_REMEDY,
  ADVISORY_READ_FIELDS,
  ADVISORY_READ_LANDED,
  ADVISORY_READ_MAX_PAGES,
  ADVISORY_READ_PAGE_CHUNK_BYTES,
  ADVISORY_READ_OVER_CAP,
  ADVISORY_READ_SEAL_FAILED,
  ADVISORY_READ_UNREACHED,
  ADVISORY_READ_UNREACHED_STATUS,
  advisoryReadAad,
  advisorySealAad,
  ADVISORY_DESCRIPTION_MAX_CHARS,
  ADVISORY_NOTE_KEY_ENV,
  ADVISORY_NOTE_MASK_MIN_CHARS,
  ADVISORY_NOTE_NOT_RESENT,
  ADVISORY_NOTE_OPEN_FAILED,
  ADVISORY_NOTE_RELAY_PUBLIC_KEY,
  ADVISORY_NOTE_SEPARATOR,
  ADVISORY_NOTE_STATES,
  advisoryDescriptionOf,
  advisoryNoteDescription,
  advisoryNoteDigest,
  advisoryNoteFenceFailures,
  advisoryNoteKeyFailure,
  advisoryNoteLandedText,
  advisoryNotePrivateKey,
  advisoryNoteReadBack,
  ADVISORY_REWRITE_FIELDS,
  ADVISORY_REWRITE_NOT_RESENT,
  ADVISORY_REWRITE_STATES,
  advisoryRewriteFailure,
  advisoryRewriteFenceFailures,
  advisoryRewriteLandedText,
  advisoryRewriteOf,
  advisoryRewriteReadBack,
  advisoryRewriteStoredDigest,
  advisoryRewriteText,
  advisorySummaryOf,
  codePoints,
  openAdvisoryNote,
  sealAdvisoryNote,
  ADVISORY_LIST_ACCESS_REMEDY,
  ADVISORY_LIST_CAP_HIT,
  ADVISORY_LIST_CURSOR_REFUSED,
  ADVISORY_LIST_FIELDS,
  ADVISORY_LIST_LANDED,
  ADVISORY_LIST_OVER_CAP,
  ADVISORY_LIST_PAGE_CAP,
  ADVISORY_LIST_PAGE_SIZE,
  ADVISORY_LIST_PADDED_BYTES,
  ADVISORY_LIST_REPEATED,
  ADVISORY_LIST_SHORT_PAGE_NEXT,
  ADVISORY_LIST_SENDER_REFUSED,
  ADVISORY_LIST_STATES,
  ADVISORY_LIST_UNREACHED,
  ADVISORY_READ_MAX_PARTS,
  ADVISORY_READ_MAX_SEALED_CHARS,
  ADVISORY_READ_SENDER_GATES,
  advisoryListCall,
  advisoryListDisplay,
  advisoryListLinkShape,
  advisoryListNextCursor,
  advisoryListPadded,
  advisoryListPageFailure,
  advisoryListPagePath,
  advisoryListPlaintext,
  advisoryListProjection,
  advisoryListRepoIdOf,
  advisoryListRepoIdUnreadText,
  advisoryReadCall,
  advisoryReadFenceFailures,
  advisoryReadFenceText,
  advisoryReadAssemble,
  advisoryReadPage,
  advisoryReadPageOf,
  advisoryReadParts,
  advisoryReadPlaintext,
  openAdvisoryRead,
  sealAdvisoryRead,
  ADVISORY_STATE_SHAPE,
  ADVISORY_TRANSITIONS,
  ADVISORY_PUBLISHED_STATE,
  ADVISORY_VERSIONS_STATES,
  advisoryVersionsLandedText,
  advisoryVersionsOf,
  advisoryVersionsOnTheWire,
  advisoryVersionsReadBack,
  GHSA_ID_SHAPE,
  advisoryCollaboratorLogins,
  advisoryCollaboratorPlan,
  advisoryCreateLandedText,
  advisoryCreateReadBack,
  advisoryFenceFailures,
  advisoryFenceText,
  advisoryLandedText,
  advisoryPlatformText,
  advisoryReadBack,
  advisoryReportLandedText,
  advisoryReportReadBack,
  advisoryStateLandedText,
  advisoryStateReadBack,
  ADVISORY_SEVERITY_STATES,
  advisorySeverityFenceFailures,
  advisorySeverityLandedText,
  advisorySeverityReadBack,
  GOVERNED_REVIEW_FILES_PAGE_CAP,
  GOVERNED_REVIEW_FILES_PAGE_SIZE,
  GOVERNED_REVIEW_OPS,
  LOGIN_SHAPE,
  MAILBOX_LABEL,
  OPS,
  PERMISSIONS,
  PR_LANDED_STATE,
  MERGE_QUEUE_READ_QUERY,
  RERUN_FAILED_ATTEMPT,
  answerPlaceholder,
  enqueueFrontFenceFailures,
  enqueueFrontFenceText,
  enqueueFrontLandedText,
  enqueueFrontReadBack,
  enqueueFrontSizeLift,
  ENQUEUE_FRONT_REVIEWS_PAGE_SIZE,
  DEQUEUE_QUEUE_READ_QUERY,
  RELAY_COMMENT_AUTHOR,
  signedByLandingSeat,
  dequeueAuditBody,
  dequeueCauseReading,
  dequeueFenceFailures,
  dequeueFenceText,
  dequeueLandedText,
  dequeuePullAfter,
  dequeueReadBack,
  mergeQueueOf,
  failedJobNames,
  governedReviewRequests,
  rerunFailedFenceFailures,
  rerunFailedFenceText,
  rerunFailedLandedText,
  rerunFailedPullNumber,
  rerunFailedReadBack,
  subIssueAlreadyHere,
  subIssueCardFailure,
  subIssueFenceFailures,
  subIssueFenceText,
  subIssueLandedText,
  subIssueReadBack,
  transferRemedy,
} from './ops.mjs';
import {
  DEPENDABOT_LIST_ACCESS_REMEDY,
  DEPENDABOT_LIST_CAP_HIT,
  DEPENDABOT_LIST_CURSOR_REFUSED,
  DEPENDABOT_LIST_FIELDS,
  DEPENDABOT_LIST_LANDED,
  DEPENDABOT_LIST_OVER_CAP,
  DEPENDABOT_LIST_PADDED_BYTES,
  DEPENDABOT_LIST_PAGE_CAP,
  DEPENDABOT_LIST_REPEATED,
  DEPENDABOT_LIST_SENDER_REFUSED,
  DEPENDABOT_LIST_SHORT_PAGE_NEXT,
  DEPENDABOT_LIST_UNREACHED,
  dependabotListAction,
  dependabotListCall,
  dependabotListPagePath,
} from './dependabot.mjs';
import { VERSION_PR_RUNS_EXECUTE_BATTERY, versionPrRunsAction, versionPrRunsExecuteBattery } from './version-pr-runs.mjs';
import { EVENT_PATH_ENV, readEventPayload, refusalText, tokenRepositoriesOf, validatePayload } from './validate.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);
const DEFAULT_API = 'https://api.github.com';

export const EXIT_OK = 0;
export const EXIT_REFUSED = 2;
export const EXIT_PREREQUISITE = 3;
export const EXIT_SENDER_REFUSED = 4;
export const EXIT_ACTION_FAILED = 5;

/** The environment variable the workflow hands `github.event.sender.login` through. */
export const SENDER_ENV = 'FLEET_WRITE_SENDER';

/** The `kind` a stroke's rule ⑤ announcement is recorded under in the runner's pace log (header). */
export const BATCH_KIND = 'fleet-write stroke';

/** The roles that carry write permission on the target — GitHub's legacy base roles plus the exact role names. */
export const ALLOWED_PERMISSIONS = Object.freeze(['admin', 'write']);
export const ALLOWED_ROLE_NAMES = Object.freeze(['admin', 'maintain', 'write']);

// ---------------------------------------------------------------------------
// Pure core
// ---------------------------------------------------------------------------

/**
 * What the permission read means. `verdict` is one of:
 *   `allowed`       — write, maintain or admin; `role` names it;
 *   `refused`       — a lesser role, or not a collaborator at all (404);
 *   `prerequisite`  — the read did not answer (route, credential, 5xx).
 */
export function senderVerdict({ status, json } = {}) {
  if (status === 200 && json && typeof json === 'object') {
    const permission = typeof json.permission === 'string' ? json.permission : '';
    const roleName = typeof json.role_name === 'string' ? json.role_name : '';
    const allowed = ALLOWED_PERMISSIONS.includes(permission) || ALLOWED_ROLE_NAMES.includes(roleName);
    return { verdict: allowed ? 'allowed' : 'refused', role: roleName || permission || 'none', permission, roleName };
  }
  if (status === 404) return { verdict: 'refused', role: 'not a collaborator', permission: '', roleName: '' };
  return { verdict: 'prerequisite', role: '', permission: '', roleName: '' };
}

/** `owner/name` from an issue's `repository_url`, or null — where the card answers from NOW. */
export function repoOfIssue(json) {
  const m = /\/repos\/([^/]+\/[^/]+)$/.exec(String(json?.repository_url ?? ''));
  return m ? m[1] : null;
}

/**
 * Did this answer land the request? A 404 on a directed label DELETE is the label already being gone.
 * A pull-request mutation lands only when its answer SHOWS the state the op table declares for it
 * (`PR_LANDED_STATE`, carried on the descriptor as `landed`) — a 200 with `data` and no `errors` is
 * the platform accepting the request, not the pull being in that state.
 * A refusal keeps its status; the platform's `message` is printed only when it reproduces no prose of the body sent
 * (`advisoryProseOf`, the `QUOTE_WINDOW` test `advisoryRefusalCause` applies), so a refusal that echoes an issue's
 * title or body cannot carry it into the row, the log line or the step summary.
 */
export function requestLanded(req, { status, json } = {}) {
  if (req.graphql) {
    if (status !== 200 || !json || typeof json !== 'object') return { ok: false, why: `HTTP ${status}` };
    if (Array.isArray(json.errors) && json.errors.length) return { ok: false, why: `GraphQL: ${json.errors.map((e) => e?.message ?? 'error').join('; ')}` };
    if (!json.data) return { ok: false, why: 'GraphQL: no data' };
    if (req.graphql.target_repo !== undefined) {
      // A transfer lands only when the answer places the card on the target.
      const moved = json.data[req.graphql.mutation]?.issue;
      const where = moved?.repository?.nameWithOwner;
      if (!moved || !Number.isInteger(moved.number)) return { ok: false, why: 'GraphQL: the answer carries no transferred issue' };
      if (String(where ?? '').toLowerCase() !== req.graphql.target_repo.toLowerCase()) return { ok: false, why: `GraphQL: the answer places the issue on ${where ?? 'no repository'}, not ${req.graphql.target_repo}` };
    }
    if (req.graphql.pull !== undefined) {
      const landed = req.graphql.landed;
      if (!landed || typeof landed.holds !== 'function') return { ok: false, why: `the op table declares no landed state for ${req.graphql.mutation}, so its answer cannot be judged — a 200 alone is not a landing` };
      const pr = json.data[req.graphql.mutation]?.pullRequest;
      if (!pr || typeof pr !== 'object') return { ok: false, why: 'GraphQL: the answer carries no pullRequest' };
      if (!landed.holds(pr)) return { ok: false, why: `GraphQL: HTTP 200 with no errors, but the answer shows ${pullStateText(pr)} — the op asked for ${landed.wants}` };
    }
    return { ok: true, why: '' };
  }
  if (status >= 200 && status < 300) {
    // The assignees leg (header): a 2xx whose answer lists fewer logins than sent is a FAILED action, never a quiet partial.
    if (Array.isArray(req.assigned)) {
      const listed = assigneeLogins(json);
      const missing = req.assigned.filter((login) => !listed.some((l) => l.toLowerCase() === login.toLowerCase()));
      if (missing.length) {
        return { ok: false, why: `HTTP ${status}, but the answer lists ${listed.length ? listed.join(', ') : 'no assignees'} — ${missing.join(', ')} not assigned (GitHub ignores a login the repository cannot assign without a word: it must be a collaborator the repository can assign)` };
      }
    }
    // The governed-review request (header): the answer is the pull with its PENDING requests; a login sent and not listed did not land.
    if (Array.isArray(req.requested)) {
      const listed = reviewerLogins(json);
      const missing = req.requested.filter((login) => !listed.some((l) => l.toLowerCase() === login.toLowerCase()));
      if (missing.length) {
        return { ok: false, why: `HTTP ${status}, but the answer lists ${listed.length ? listed.join(', ') : 'no requested reviewers'} — ${missing.join(', ')} not requested (the endpoint answers the pull with its pending review requests, so a login it lacks was not written; read the pull on the board before anything else)` };
      }
    }
    // The issue type (`issue_patch` with `type`): the answer is the issue; a type it does not name did not land.
    if (typeof req.typed === 'string') {
      const named = typeof json?.type?.name === 'string' ? json.type.name : null;
      if (named !== req.typed) {
        return { ok: false, why: `HTTP ${status}, but the answer names ${named === null ? 'no issue type' : `the issue type ${named}`} — ${req.typed} not set (the endpoint answers the issue itself, so a type it does not name was not written)` };
      }
    }
    // The labels leg (header): the answer is the pull's whole label set; a name sent and not listed did not land.
    if (Array.isArray(req.labelled)) {
      const listed = labelNames(json);
      const missing = req.labelled.filter((name) => !listed.some((l) => l.toLowerCase() === name.toLowerCase()));
      if (missing.length) {
        return { ok: false, why: `HTTP ${status}, but the answer lists ${listed.length ? listed.join(', ') : 'no labels'} — ${missing.join(', ')} not applied (the labels endpoint answers the pull's whole label set, so a name it lacks was not written; read the pull on the board before anything else)` };
      }
    }
    return { ok: true, why: '' };
  }
  if (status === 404 && req.idempotent404) return { ok: true, why: 'already absent', idempotent: true };
  if (typeof json?.message !== 'string') return { ok: false, why: `HTTP ${status}` };
  const known = advisoryProseOf(req?.body);
  if (quotesKnown(json.message, known) || quotesKnown(flattenRefusalText(json.message), [...known, ...known.map(flattenRefusalText)])) {
    return { ok: false, why: `HTTP ${status} — the platform's message is not printed: it quotes the body sent, and no row prints that` };
  }
  return { ok: false, why: `HTTP ${status} — ${json.message}` };
}

/** The logins an issue or pull answer lists as assigned, in the platform's order; `[]` when it lists none. Pure. */
export function assigneeLogins(json) {
  return Array.isArray(json?.assignees) ? json.assignees.map((u) => (typeof u?.login === 'string' ? u.login : null)).filter(Boolean) : [];
}

/** The names a labels answer (an array of label objects) lists, in the platform's order; `[]` when it lists none. Pure. */
export function labelNames(json) {
  return Array.isArray(json) ? json.map((l) => (typeof l?.name === 'string' ? l.name : null)).filter(Boolean) : [];
}

/** The logins a pull answer lists as PENDING review requests (`requested_reviewers`), in the platform's order; `[]` when none. Pure. */
export function reviewerLogins(json) {
  return Array.isArray(json?.requested_reviewers) ? json.requested_reviewers.map((u) => (typeof u?.login === 'string' ? u.login : null)).filter(Boolean) : [];
}

/** The logins that have SUBMITTED a review in a reviews answer — any state but `PENDING` (unsubmitted); `[]` when none. Pure. */
export function reviewedLogins(json) {
  return Array.isArray(json) ? json.filter((r) => r?.state !== 'PENDING').map((r) => (typeof r?.user?.login === 'string' ? r.user.login : null)).filter(Boolean) : [];
}

/**
 * The governed-review plan for ONE pull (header: "The governed-review follow-up"). Pure — the executor reads
 * the file list, the pull and its reviews, hands them in, and sends exactly what comes back:
 *
 *   repoId     the register id of `repo`, or null for a target outside `GOVERNED_REPOS` (no row governs it);
 *   matched    the governed slice of `paths` (`governedPathsIn`), for the row's wording;
 *   tier       `H` when the slice lands on an authorized approval, `S` when every hit is Tier S, null when no
 *              governed row is hit — read through `landingTierOf` over the MATCHED slice, never over nothing
 *              (an empty slice answers H there, fail-closed, which is the wrong answer for "send a request");
 *   covered    the approvers already requested, assigned or holding a submitted review — the H43 union;
 *   toRequest  on a Tier H hit, the approvers not covered and not the pull's author;
 *   toAssign   on a Tier H hit, the author when it is an uncovered approver (a request naming it is a 422).
 *
 * `workflowDiff` is the queue guard's own reading (`readWorkflowDiff`, see `workflowReadingFor`), handed to
 * `applyWorkflowSplit`: only a MEASURED reading can move the `workflows` row to S, and only in its `split.repos`;
 * null — every path-only call — keeps that row H, so the answer is byte-identical to the path-only plan.
 *
 * `lowRisk` is the low-risk skills arm's own reading (`pullLowRiskReading`, see `lowRiskReadingFor`), handed to
 * `applyLowRiskArm` after the split, exactly as the register's `governedTierFor` chains them: only a reading
 * `lowRiskArmVerdict` holds to every condition moves the catalog rows to S; null, or any reading it cannot hold,
 * keeps them H, so a path-only call answers as before. `lowRiskVerdict` is that verdict, or null when no arm row
 * was hit, for the row's words.
 *
 * The same reading is handed to `applyRuleChangeSplit` LAST (the `.claude/**` declaration split): with no reading the
 * split row is Tier H, so a path-only call requests the approvers for a `.claude/**` pull; only a reading whose body
 * declares a seat value and whose record verifies it moves that row to S. `ruleChangeVerdict` is the split's
 * verdict, or null when no split row was hit.
 *
 * Logins are matched as GitHub matches them, case-insensitively; the answer keeps `approvers`' own spelling and order.
 */
export function governedReviewPlan({ paths, repo, author = null, requested = [], assigned = [], reviewed = [], approvers = GOVERNED_APPROVERS, workflowDiff = null, lowRisk = null } = {}) {
  const repoId = repoIdForSlug(repo);
  const matched = repoId ? governedPathsIn(Array.isArray(paths) ? paths : [], repoId) : [];
  const read = matched.length === 0 ? [] : applyRuleChangeSplit(applyLowRiskArm(applyWorkflowSplit(matched, repoId, workflowDiff), repoId, lowRisk), repoId, lowRisk);
  const tier = matched.length === 0 ? null : landingTierOf(read);
  const lowRiskVerdict = read.find((s) => s?.lowRiskVerdict)?.lowRiskVerdict ?? null;
  const ruleChangeVerdict = read.find((s) => s?.ruleChangeVerdict)?.ruleChangeVerdict ?? null;
  const lower = (list) => (Array.isArray(list) ? list : []).map((l) => String(l).toLowerCase());
  const have = new Set([...lower(requested), ...lower(assigned), ...lower(reviewed)]);
  const list = Array.isArray(approvers) ? approvers : [];
  const covered = list.filter((a) => have.has(a.toLowerCase()));
  const missing = tier === GOVERNED_TIER_H ? list.filter((a) => !have.has(a.toLowerCase())) : [];
  const isAuthor = (a) => typeof author === 'string' && a.toLowerCase() === author.toLowerCase();
  return { repoId, matched, tier, lowRiskVerdict, ruleChangeVerdict, covered, toRequest: missing.filter((a) => !isAuthor(a)), toAssign: missing.filter(isAuthor) };
}

/** The words the follow-up's verdict row prints for a plan — what was hit, who is covered, what will be sent. Pure. */
export function governedReviewText(plan, { repo, files, approvers = GOVERNED_APPROVERS } = {}) {
  const hits = plan.matched.map((s) => `\`${s.glob}\`×${s.files.length}`).join(', ');
  if (plan.repoId === null) return `governed review: ${repo} is outside GOVERNED_REPOS, so no register row governs it — ${files} file(s), no review requested`;
  if (plan.tier === null) return `governed review: no governed row hit across ${files} file(s) — no review requested`;
  if (plan.tier === GOVERNED_TIER_S) return `governed review: Tier S (${hits}) lands on a seat's review of record — no review requested`;
  const named = (logins) => logins.map((l) => `\`${l}\``).join(', ');
  const sending = [plan.toRequest.length ? `requesting ${named(plan.toRequest)}` : '', plan.toAssign.length ? `assigning the author ${named(plan.toAssign)} (a request naming the author is a 422)` : ''].filter(Boolean).join(' and ');
  if (!sending) return `governed review: Tier H (${hits}) — ${named(approvers)} already requested, assigned or reviewed; nothing to send`;
  return `governed review: Tier H (${hits}) — ${plan.covered.length ? `${named(plan.covered)} already covered; ` : ''}${sending}`;
}

/**
 * Whether the `workflows` split may be READ for this plan (header: "The governed-review follow-up"): a Tier H plan
 * whose EVERY governed hit is a row with `split` naming this repository. Pure. `{ read: true }`, or `{ read: false,
 * why }` — the words the verdict row adds, so the log says which case kept the path-only H. ⛔ Any other governed
 * hit (Tier S or H) keeps the plan exactly as the path-only reading answers: a mixed pull is never split here.
 */
export function workflowSplitReadable(plan) {
  const hits = Array.isArray(plan?.matched) ? plan.matched : [];
  const splitRows = hits.filter((s) => s?.split);
  if (plan?.tier !== GOVERNED_TIER_H || splitRows.length === 0) return { read: false, why: null };
  const others = hits.filter((s) => !s?.split);
  if (others.length > 0) return { read: false, why: `another governed row is hit too (${others.map((s) => `\`${s.glob}\``).join(', ')}), so the path-only tier stands` };
  const outside = splitRows.filter((s) => !s.split.repos.includes(plan.repoId));
  if (outside.length > 0) return { read: false, why: `${plan.repoId} is not in the row's split.repos (${outside[0].split.repos.join(', ')}), so the path-only tier stands` };
  return { read: true, why: null };
}

/**
 * Whether the low-risk skills arm may be READ for this plan (header: "The governed-review follow-up"): a Tier H plan
 * whose EVERY governed hit is a row carrying `lowRisk` for this repository. Pure; the same `{ read, why }` shape as
 * `workflowSplitReadable`. A cost gate only — it can keep a plan H, never move one to S; the tier is the arm's
 * (`applyLowRiskArm` in `governedReviewPlan`), which reads any other row beside a catalog row as H anyway, so a
 * mixed pull or another repository costs no timeline walk, compare or fetch.
 */
export function lowRiskArmReadable(plan) {
  const hits = Array.isArray(plan?.matched) ? plan.matched : [];
  const armRows = hits.filter((s) => s?.lowRisk);
  if (plan?.tier !== GOVERNED_TIER_H || armRows.length === 0) return { read: false, why: null };
  const others = hits.filter((s) => !s?.lowRisk);
  if (others.length > 0) return { read: false, why: `another governed row is hit too (${others.map((s) => `\`${s.glob}\``).join(', ')}), so the path-only tier stands` };
  const outside = armRows.filter((s) => !(Array.isArray(s.lowRisk.repos) && s.lowRisk.repos.includes(plan.repoId)));
  if (outside.length > 0) return { read: false, why: `${plan.repoId} is not in the row's lowRisk.repos (${(outside[0].lowRisk.repos ?? []).join(', ')}), so the path-only tier stands` };
  return { read: true, why: null };
}

/**
 * Whether the `.claude/**` declaration split may be READ for this plan (header: "The governed-review follow-up"): a
 * Tier H plan whose EVERY governed hit is a row carrying `ruleChange` for this repository, and whose split did not
 * already decide by path (a settings or hooks file). Pure; the same `{ read, why }` shape as `lowRiskArmReadable`,
 * and a cost gate only — it can keep a plan H, never move one to S.
 */
export function ruleChangeReadable(plan) {
  const hits = Array.isArray(plan?.matched) ? plan.matched : [];
  const splitRows = hits.filter((s) => s?.ruleChange);
  if (plan?.tier !== GOVERNED_TIER_H || splitRows.length === 0) return { read: false, why: null };
  const others = hits.filter((s) => !s?.ruleChange);
  if (others.length > 0) return { read: false, why: `another governed row is hit too (${others.map((s) => `\`${s.glob}\``).join(', ')}), so the path-only tier stands` };
  const outside = splitRows.filter((s) => !(Array.isArray(s.ruleChange.repos) && s.ruleChange.repos.includes(plan.repoId)));
  if (outside.length > 0) return { read: false, why: `${plan.repoId} is not in the row's ruleChange.repos (${(outside[0].ruleChange.repos ?? []).join(', ')}), so the path-only tier stands` };
  if (plan.ruleChangeVerdict?.byPath === true) return { read: false, why: `${plan.ruleChangeVerdict.reasons.join('; ')}` };
  return { read: true, why: null };
}

/**
 * How far past its merge base a head may be for the relay to read its catalog files: the head is fetched at
 * depth `ahead_by + 1`, which holds the merge base (every commit on the shortest path from the head down to it
 * lies in the compare's ahead set), so `pullCatalogReading` computes the merge base in this checkout. Past it,
 * the reading is NOT MEASURED and the approvers are requested.
 */
export const LOW_RISK_FETCH_DEPTH_CAP = 200;

const FULL_SHA = /^[0-9a-f]{40}$/;
const GIT_FETCH_TIMEOUT_MS = 120_000;

/**
 * The workflow reading for ONE pull, merge base → head, the queue guard's `pull_request` leg (`readWorkflowDiff`
 * imported, ⛔ no second reader): `GET /repos/{repo}/compare/{base.sha}...{head.sha}` answers the merge base; the
 * checkout must be `repo` by its `origin` (`slugFromRemote`); the two commits are fetched by sha at depth 1 when the
 * checkout lacks them (the relay checks out `main` at depth 1, anonymously — the repository is public), then
 * verified present; the diff is read with the merge base as base AND inventory base. `git(argv)` returns stdout and
 * throws — the seam; null is "no checkout". ⛔ Fail closed: every failure answers `{ measured: false, reason }`,
 * which `applyWorkflowSplit` reads as Tier H. Never throws.
 */
export async function workflowReadingFor({ repo, paths, pr, api, t, git = null }) {
  const unmeasured = (reason, extra = {}) => ({ measured: false, reason, base: null, head: null, files: [], ...extra });
  if (typeof git !== 'function') return unmeasured('no checkout was handed to this run, so the workflow diff cannot be read');
  const head = pr?.head?.sha;
  const tip = pr?.base?.sha;
  if (!FULL_SHA.test(String(head)) || !FULL_SHA.test(String(tip))) return unmeasured("the pull's head or base sha could not be read off its answer");
  const cmp = await rest(api, `/repos/${repo}/compare/${tip}...${head}`, {}, t);
  const mergeBase = cmp.json?.merge_base_commit?.sha;
  if (cmp.status !== 200 || !FULL_SHA.test(String(mergeBase))) return unmeasured(`${cmp.call} -> HTTP ${cmp.status}${cmp.detail ? ` (${cmp.detail})` : ''}: the merge base could not be read`, { head });
  const first = (error) => String(error?.stderr || error?.message || error).trim().split('\n')[0];
  try {
    const origin = slugFromRemote(git(['remote', 'get-url', 'origin']));
    if (!origin || origin.toLowerCase() !== String(repo).toLowerCase()) return unmeasured(`the checkout is ${origin ?? 'an unparsed origin'}, not ${repo}, so it cannot vouch for this pull's commits`, { base: mergeBase, head });
  } catch (error) {
    return unmeasured(`git could not read the checkout's origin (${first(error)})`, { base: mergeBase, head });
  }
  const has = (sha) => {
    try {
      git(['cat-file', '-e', `${sha}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  };
  const missing = [...new Set([mergeBase, head])].filter((sha) => !has(sha));
  if (missing.length > 0) {
    try {
      git(['fetch', '--no-tags', '--depth=1', 'origin', ...missing]);
    } catch (error) {
      return unmeasured(`git could not fetch ${missing.map((s) => s.slice(0, 12)).join(', ')} (${first(error)})`, { base: mergeBase, head });
    }
    const still = missing.filter((sha) => !has(sha));
    if (still.length > 0) return unmeasured(`the checkout still lacks ${still.map((s) => s.slice(0, 12)).join(', ')} after the fetch`, { base: mergeBase, head });
  }
  return readWorkflowDiff({ paths, base: mergeBase, head, inventoryBase: mergeBase, git });
}

/**
 * The low-risk skills arm's reading for ONE pull (header: "The governed-review follow-up"), built from the
 * register's own readers — `pullLowRiskReading`, `pullCatalogStatuses`, `pullCatalogReading`,
 * `pullChangesetReading`, `fetchTimelineOver`, imported, ⛔ no second reader: the body, labels and fork predicate
 * off the pull answer `pr`; the status of each file off the file walk `files` (`paths` its `pullPathsFrom` list);
 * the timeline over the relay's token, every page; and the changesets and the catalog files' modes from the
 * relay's checkout. The checkout must be `repo` by its `origin`; `GET /compare/{base.sha}...{head.sha}` answers
 * the merge base and how far the head is past it, and the head is fetched by sha at depth `ahead_by + 1`, so the
 * merge base `pullCatalogReading` computes here is in it. ⛔ Fail closed: no checkout, a refused compare, a head too
 * far past its base, another repository or a failed fetch leaves the changesets and catalog files NOT MEASURED,
 * and an unread timeline is NOT MEASURED — each read by `lowRiskArmVerdict` as H.
 * The arm's RECORD STAGE is read SECOND, and only when that reading leaves it pending (every pull-read condition
 * holds), so no other pull pays for it: the queue guard's `readLowRiskRecordStage`, imported, ⛔ no second reader,
 * over the guard's own comment, label and timeline readers on the relay's token — the review of record's
 * `Security-touching:` line and the labels of every card `pr` names. `loadRecognisers` is the seam for the
 * contract-review recognisers; a load that fails, a thread or label list that does not read, or a pull that
 * names no card is NOT MEASURED, so H. Never throws.
 */
export async function lowRiskReadingFor({ repo, pull, paths, files, pr, api, t, git = null, loadRecognisers = loadRecordRecognisers }) {
  const token = t?.token ?? '';
  const timeline = await fetchTimelineOver({
    fetchImpl: t?.fetch ?? globalThis.fetch,
    url: `${api}/repos/${repo}/issues/${pull}/timeline`,
    channel: { name: 'the relay token', headers: token ? { authorization: `Bearer ${token}` } : {} },
  });
  const checkout = await lowRiskCheckoutFor({ repo, pull, pr, api, t, git });
  const unread = { measured: false, reason: checkout.reason, files: [] };
  const changesets = checkout.run ? pullChangesetReading({ derivation: checkout.derivation, paths, sameCheckout: true, run: checkout.run }) : unread;
  const catalogFiles = checkout.run ? pullCatalogReading({ derivation: checkout.derivation, statuses: pullCatalogStatuses(files), paths, sameCheckout: true, run: checkout.run }) : unread;
  const first = pullLowRiskReading(pr, paths, { timeline, changesets, catalogFiles });
  const plan = governedReviewPlan({ paths, repo, lowRisk: first });
  if (plan.lowRiskVerdict?.recordStage !== LOW_RISK_RECORD_STAGE.pending) return first;
  let recognisers;
  try {
    recognisers = await loadRecognisers();
  } catch (error) {
    recognisers = { available: false, reason: `the recogniser load threw: ${String(error?.message ?? error).split('\n')[0]}` };
  }
  const reader = { apiUrl: api, slug: repo, token, fetchImpl: t?.fetch ?? globalThis.fetch };
  const stage = await readLowRiskRecordStage({
    pr: pull,
    pull: pr,
    headSha: pr?.head?.sha ?? null,
    paths,
    repo: plan.repoId,
    // A pending stage means the checkout read the changesets, so it holds the head and the merge base: a record
    // carried from an older head is re-tested against them, and one the checkout cannot diff refuses the carry.
    runGit: typeof git === 'function' ? git : null,
    baseRef: checkout.derivation?.baseSha ?? null,
    recognisers,
    fetchComments: makeCommentReader(reader),
    fetchLabels: makeLabelReader(reader),
    fetchTimeline: makeTimelineReader(reader),
  });
  return pullLowRiskReading(pr, paths, { timeline, changesets, catalogFiles, record: stage.record, cardLabels: stage.cardLabels });
}

/**
 * The `.claude/**` declaration split's reading for ONE pull (header: "The governed-review follow-up"): the body off
 * the pull answer `pr` (`pullLowRiskReading`, the reading the register's split takes), and — only when that body
 * leaves the split's RECORD STAGE pending, so a `yes` or an absent line pays for nothing — the record stage through
 * the queue guard's `readLowRiskRecordStage`, imported, ⛔ no second reader, over the guard's own comment reader on
 * the relay's token, card labels left unread (they are the low-risk arm's conjunct, not this split's). No checkout is
 * handed to it, so a record carried from an older head is refused, never re-tested here. A recogniser load that
 * fails or a thread that does not read is NOT MEASURED, so Tier H. Never throws.
 */
export async function ruleChangeReadingFor({ repo, pull, paths, pr, api, t, loadRecognisers = loadRecordRecognisers }) {
  const first = pullLowRiskReading(pr, paths);
  const plan = governedReviewPlan({ paths, repo, lowRisk: first });
  if (plan.ruleChangeVerdict?.recordStage !== LOW_RISK_RECORD_STAGE.pending) return first;
  let recognisers;
  try {
    recognisers = await loadRecognisers();
  } catch (error) {
    recognisers = { available: false, reason: `the recogniser load threw: ${String(error?.message ?? error).split('\n')[0]}` };
  }
  const reader = { apiUrl: api, slug: repo, token: t?.token ?? '', fetchImpl: t?.fetch ?? globalThis.fetch };
  const stage = await readLowRiskRecordStage({
    pr: pull,
    pull: pr,
    headSha: pr?.head?.sha ?? null,
    paths,
    repo: plan.repoId,
    recognisers,
    fetchComments: makeCommentReader(reader),
    withCardLabels: false,
  });
  return pullLowRiskReading(pr, paths, { record: stage.record });
}

/** The words the split's verdict adds to the verdict row: Tier S and the ruling, or every reason it is H. Pure. */
export function ruleChangeReadingText(plan) {
  const v = plan?.ruleChangeVerdict;
  if (!v) return '';
  if (v.tier === GOVERNED_TIER_S) return ` · \`.claude/**\` declaration split read: Tier S on \`Rule-change: ${v.declared}\`, verified on the record (${RULE_CHANGE_RULING})`;
  const reasons = v.measured ? v.reasons : [v.reason];
  return ` · \`.claude/**\` declaration split read: Tier H, fail closed — ${reasons.join('; ')}`;
}

/**
 * The relay's checkout made ready for `lowRiskReadingFor`: `{ run, derivation }` — `run` the register's
 * `{ ok, out }` git seam over `git` (stdout trimmed, a throw read as `ok: false`), `derivation` the head, the merge
 * base standing as the base, the pull and its base ref — or `{ reason }`, the words the NOT MEASURED readings carry.
 * Never throws.
 */
async function lowRiskCheckoutFor({ repo, pull, pr, api, t, git }) {
  if (typeof git !== 'function') return { reason: 'no checkout was handed to this run, so the changesets and file modes cannot be read' };
  const head = pr?.head?.sha;
  const tip = pr?.base?.sha;
  if (!FULL_SHA.test(String(head)) || !FULL_SHA.test(String(tip))) return { reason: "the pull's head or base sha could not be read off its answer" };
  const cmp = await rest(api, `/repos/${repo}/compare/${tip}...${head}`, {}, t);
  const mergeBase = cmp.json?.merge_base_commit?.sha;
  const ahead = cmp.json?.ahead_by;
  if (cmp.status !== 200 || !FULL_SHA.test(String(mergeBase)) || !Number.isInteger(ahead) || ahead < 0) return { reason: `${cmp.call} -> HTTP ${cmp.status}${cmp.detail ? ` (${cmp.detail})` : ''}: the merge base and the head's distance from it could not be read` };
  if (ahead + 1 > LOW_RISK_FETCH_DEPTH_CAP) return { reason: `the head is ${ahead} commit(s) past its merge base, beyond the relay's ${LOW_RISK_FETCH_DEPTH_CAP}-commit fetch` };
  const first = (error) => String(error?.stderr || error?.message || error).trim().split('\n')[0];
  try {
    const origin = slugFromRemote(git(['remote', 'get-url', 'origin']));
    if (!origin || origin.toLowerCase() !== String(repo).toLowerCase()) return { reason: `the checkout is ${origin ?? 'an unparsed origin'}, not ${repo}, so it cannot vouch for this pull's commits` };
    git(['fetch', '--no-tags', `--depth=${ahead + 1}`, 'origin', head]);
  } catch (error) {
    return { reason: `git could not read the checkout's origin or fetch ${head.slice(0, 12)} (${first(error)})` };
  }
  const run = (argv) => {
    try {
      return { ok: true, out: String(git(argv)).trim() };
    } catch {
      return { ok: false, out: '' };
    }
  };
  return { run, derivation: { pull, headSha: head, baseSha: mergeBase, baseRef: typeof pr?.base?.ref === 'string' && pr.base.ref !== '' ? pr.base.ref : null } };
}

/** The words the arm's verdict adds to the verdict row: Tier S and the ruling, or every reason it is H. Pure. */
export function lowRiskReadingText(plan) {
  const v = plan?.lowRiskVerdict;
  if (!v) return '';
  if (v.tier === GOVERNED_TIER_S) return ` · low-risk skills arm read: Tier S (${LOW_RISK_ARM_RULING})`;
  const reasons = v.measured ? v.reasons : [v.reason];
  return ` · low-risk skills arm read: Tier H, fail closed — ${reasons.join('; ')}`;
}

/** The words a reading adds to the verdict row: what was read, or why nothing was — so the log says which happened. Pure. */
export function workflowReadingText(reading) {
  if (!reading) return '';
  const range = reading.base && reading.head ? ` (merge base ${String(reading.base).slice(0, 12)} → head ${String(reading.head).slice(0, 12)})` : '';
  if (reading.measured !== true) return ` · workflow split UNREAD${range}: ${reading.reason} — fail closed, the path-only tier H stands`;
  const files = (Array.isArray(reading.files) ? reading.files : []).map((f) => `\`${f.path}\` ${f.tier}${f.tier === GOVERNED_TIER_H && f.reasons?.[0] ? ` (${f.reasons[0]})` : ''}`);
  return ` · workflow split read${range}: ${files.join(', ')}`;
}

/** The CLI's git seam: argv against the relay's own checkout, stdout back, a throw on any failure (header). */
export function checkoutGit(root) {
  return (argv) => execFileSync('git', argv, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: argv[0] === 'fetch' ? GIT_FETCH_TIMEOUT_MS : 30_000 });
}

/**
 * A descriptor carrying `fromAnswer` filled from its action's FIRST request's
 * answer — the create's (header): `{ req }` with the placeholder replaced by
 * the positive integer that answer carries at the field, or `{ fail }` — the
 * sentence the row prints — when no answer carries it. Pure; never throws.
 */
export function fillFromAnswer(req, prev) {
  const field = req.fromAnswer;
  const placeholder = answerPlaceholder(field);
  if (typeof req.path !== 'string' || !req.path.includes(placeholder)) return { fail: `the op table spells a fromAnswer leg whose path ${req.path} carries no ${placeholder} placeholder — a bug in ops.mjs, not in the payload` };
  if (!prev) return { fail: `the op table spells a fromAnswer leg as the FIRST request of its action, so no answer carries ${field} yet — a bug in ops.mjs, not in the payload` };
  const value = prev.json?.[field];
  if (!Number.isInteger(value) || value < 1) return { fail: `${prev.call} answered HTTP ${prev.status} without a positive integer ${field} (got ${JSON.stringify(value ?? null)}), so the leg ${req.verb} ${req.path} was NOT SENT — read the pull on the board before anything else` };
  return { req: { ...req, path: req.path.replaceAll(placeholder, String(value)) } };
}

/**
 * A pull request's state as a mutation answered it — every field the row selected, so a failure names
 * what came back and a landing names how (armed, or already in the merge queue).
 */
export function pullStateText(pr) {
  const bits = [`#${pr.number}`];
  if (typeof pr.isDraft === 'boolean') bits.push(pr.isDraft ? 'draft' : 'ready');
  if ('autoMergeRequest' in pr) bits.push(pr.autoMergeRequest ? `auto-merge ${pr.autoMergeRequest.mergeMethod ?? ''}`.trim() : 'auto-merge off');
  if (typeof pr.isInMergeQueue === 'boolean') bits.push(pr.isInMergeQueue ? 'in the merge queue' : 'not in the merge queue');
  if (typeof pr.isMergeQueueEnabled === 'boolean') bits.push(pr.isMergeQueueEnabled ? 'its base has a merge queue' : 'its base has no merge queue');
  return bits.join(' · ');
}

/** The base sync's answer of acceptance, its confirmation window and its poll interval (header). */
export const UPDATE_BRANCH_ACCEPTED = 202;
export const UPDATE_BRANCH_WINDOW_MS = 60_000;
export const UPDATE_BRANCH_POLL_MS = 3_000;

const shortSha = (sha) => String(sha ?? '').slice(0, 7);
/** A compare ref (`owner:branch`) as a path segment — the branch's own slashes stay slashes. */
const refSegment = (label) => encodeURIComponent(label).replace(/%2F/g, '/');

/**
 * Did the base sync LAND? Judged by measure, never by the answer's sentence
 * (header): a 202 is confirmed by polling the pull's head off the expected sha
 * inside the window, then reading the merge commit's author; a 422 is a no-op
 * only when the head is still the expected sha AND the compare measures it not
 * behind its base. Returns `{ ok, why, result }` — `result` the row's text on
 * a landing. Never throws on a status.
 */
export async function confirmUpdateBranch(req, answer, payload, api, t, { sleep, now, windowMs = UPDATE_BRANCH_WINDOW_MS, pollMs = UPDATE_BRANCH_POLL_MS } = {}) {
  const { pull, expectedHeadSha } = req.updateBranch;
  const pullPath = `/repos/${payload.repo}/pulls/${pull}`;
  const said = (r) => `${r.call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}`;
  const platform = `HTTP ${answer.status}${answer.detail ? ` — ${answer.detail}` : ''}`;
  if (answer.status === 422) {
    const pr = await rest(api, pullPath, {}, t);
    if (pr.status !== 200 || typeof pr.json?.head?.sha !== 'string') return { ok: false, why: `${platform}; the pull could not be re-read to tell a no-op from a refusal (${said(pr)})` };
    if (pr.json.head.sha !== expectedHeadSha) return { ok: false, why: `${platform}; the head is ${shortSha(pr.json.head.sha)}, not the expected ${shortSha(expectedHeadSha)} — re-read the pull and send its current head` };
    const baseLabel = pr.json.base?.label;
    const headLabel = pr.json.head?.label;
    if (typeof baseLabel !== 'string' || typeof headLabel !== 'string') return { ok: false, why: `${platform}; the pull's base and head labels could not be read, so the compare that tells a no-op from a refusal was not taken` };
    const baseRef = typeof pr.json.base?.ref === 'string' ? pr.json.base.ref : baseLabel;
    const cmp = await rest(api, `/repos/${payload.repo}/compare/${refSegment(baseLabel)}...${refSegment(headLabel)}`, {}, t);
    if (cmp.status !== 200 || !Number.isInteger(cmp.json?.behind_by)) return { ok: false, why: `${platform}; the compare could not be read to tell a no-op from a refusal (${said(cmp)})` };
    if (cmp.json.behind_by === 0) return { ok: true, why: '', result: `no-op: head ${shortSha(expectedHeadSha)} is not behind ${baseRef} (behind_by 0), nothing to merge; the platform said "${answer.detail}"` };
    return { ok: false, why: `${platform}; the head is behind ${baseRef} by ${cmp.json.behind_by} commit(s), so the platform refused the sync — not a no-op` };
  }
  if (answer.status !== UPDATE_BRANCH_ACCEPTED) return { ok: false, why: platform };
  const started = now();
  let head = null;
  for (;;) {
    const pr = await rest(api, pullPath, {}, t);
    if (pr.status === 200 && typeof pr.json?.head?.sha === 'string') {
      head = pr.json.head.sha;
      if (head !== expectedHeadSha) {
        const commit = await rest(api, `/repos/${payload.repo}/commits/${head}`, {}, t);
        const author = commit.status === 200 && commit.json ? `${commit.json.author?.login ?? 'no login'} (${commit.json.commit?.author?.name ?? '?'})` : `unread (${said(commit)})`;
        return { ok: true, why: '', result: `head ${shortSha(expectedHeadSha)} → ${shortSha(head)} · merge commit author ${author}` };
      }
    }
    if (now() - started >= windowMs) break;
    await sleep(pollMs);
  }
  return { ok: false, why: `HTTP ${UPDATE_BRANCH_ACCEPTED} accepted, but the head ${head === null ? 'could not be read' : `is still ${shortSha(head)}`} ${windowMs} ms later — UNCONFIRMED: the merge may still land; read the pull before anything else, ⛔ do not re-send` };
}

/** The failed-jobs re-run's read-back window and poll interval (header): the run is re-read until it shows the new attempt. */
export const RERUN_FAILED_WINDOW_MS = 60_000;
export const RERUN_FAILED_POLL_MS = 3_000;
/** An attempt's job list is walked at the endpoint's page maximum, to a cap — a walk past it is a truncated SUBSET. */
export const RERUN_FAILED_JOBS_PAGE_SIZE = 100;
export const RERUN_FAILED_JOBS_PAGE_CAP = 10;

/**
 * One attempt's job list, every page: `{ jobs }`, or `{ fail: { call, status, why } }` for a page that did not
 * answer 200 with a `jobs` array, or a walk past `RERUN_FAILED_JOBS_PAGE_CAP` pages. Never throws.
 */
async function readAttemptJobs(repo, runId, attempt, api, t) {
  const jobs = [];
  const call = `GET /repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs`;
  for (let page = 1; page <= RERUN_FAILED_JOBS_PAGE_CAP; page++) {
    const r = await rest(api, `/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=${RERUN_FAILED_JOBS_PAGE_SIZE}&page=${page}`, {}, t);
    if (r.status !== 200 || !Array.isArray(r.json?.jobs)) return { fail: { call, status: r.status, why: `${call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}: attempt ${attempt}'s job list could not be read` } };
    jobs.push(...r.json.jobs);
    const total = Number.isInteger(r.json.total_count) ? r.json.total_count : null;
    if (r.json.jobs.length < RERUN_FAILED_JOBS_PAGE_SIZE || (total !== null && jobs.length >= total)) return { jobs };
  }
  return { fail: { call, status: 200, why: `attempt ${attempt}'s job list hit its ${RERUN_FAILED_JOBS_PAGE_CAP}-page cap with ${jobs.length} job(s) collected and more pending — a truncated list is a SUBSET` } };
}

/**
 * The fences, AUTHORITATIVE (header: "The failed-jobs re-run"): attempt 1's job list (the read-back's baseline),
 * then the run, then the pull it names — the last two reads before the POST — judged against
 * `RERUN_FAILED_FENCES`. The pull's head is the pull's OWN answer, never the run's embedded copy. Returns
 * `{ run, pull, failed }` to send, or `{ fail: why }` — the sentence the row prints, the POST NOT SENT. Never throws
 * on a status.
 */
export async function rerunFailedPreflight(req, payload, api, t) {
  const { runId } = req.rerunFailed;
  const baseline = await readAttemptJobs(payload.repo, runId, RERUN_FAILED_ATTEMPT, api, t);
  const run = await rest(api, `/repos/${payload.repo}/actions/runs/${runId}`, {}, t);
  if (run.status !== 200 || !run.json || typeof run.json !== 'object') {
    return { fail: `${run.call} -> HTTP ${run.status}${run.detail ? ` (${run.detail})` : ''}: the run could not be read, so its fences were not judged — nothing sent` };
  }
  // The head fence's read: the pull the run names, by its own GET. A run naming none is judged without it and refused by name.
  const number = rerunFailedPullNumber(run.json);
  let pull = null;
  if (number !== null) {
    const p = await rest(api, `/repos/${payload.repo}/pulls/${number}`, {}, t);
    if (p.status !== 200 || !p.json || typeof p.json !== 'object') {
      return { fail: `${p.call} -> HTTP ${p.status}${p.detail ? ` (${p.detail})` : ''}: pull #${number}, the run's pull request, could not be read, so the head fence was not judged — nothing sent` };
    }
    pull = p.json;
  }
  const failures = rerunFailedFenceFailures(run.json, pull, payload.repo);
  if (failures.length) return { fail: `REFUSED at the relay's fence on run ${runId}, nothing sent — ${rerunFailedFenceText(failures)}` };
  if (baseline.fail) return { fail: `${baseline.fail.why}, so the read-back has no baseline — nothing sent` };
  const failed = failedJobNames(baseline.jobs);
  if (!failed.length) return { fail: `attempt ${RERUN_FAILED_ATTEMPT} of run ${runId} lists ${baseline.jobs.length} job(s) and none concluded failure, so a re-run's read-back would have nothing to confirm — nothing sent` };
  return { run: run.json, pull, failed };
}

/**
 * Did the re-run LAND? Judged by reading the run back, never by the 201 (header): the run re-read until it shows
 * the new attempt, then that attempt's job list judged by `rerunFailedReadBack`. Returns `{ ok, why, result }` —
 * `result` the row's text on a landing, naming the new attempt's job ids. Never throws on a status.
 */
export async function confirmRerunFailed(req, answer, pre, payload, api, t, { sleep, now, windowMs = RERUN_FAILED_WINDOW_MS, pollMs = RERUN_FAILED_POLL_MS } = {}) {
  const platform = `HTTP ${answer.status}${answer.detail ? ` — ${answer.detail}` : ''}`;
  if (!(answer.status >= 200 && answer.status < 300)) return { ok: false, why: platform };
  const { runId } = req.rerunFailed;
  const want = RERUN_FAILED_ATTEMPT + 1;
  const started = now();
  let last = 'nothing was read back';
  for (;;) {
    const run = await rest(api, `/repos/${payload.repo}/actions/runs/${runId}`, {}, t);
    if (run.status !== 200 || !run.json || typeof run.json !== 'object') last = `${run.call} -> HTTP ${run.status}${run.detail ? ` (${run.detail})` : ''}: the run could not be re-read`;
    else if (run.json.run_attempt !== want) last = rerunFailedReadBack({ failed: pre.failed, run: run.json }).why;
    else {
      const listed = await readAttemptJobs(payload.repo, runId, want, api, t);
      if (listed.fail) last = listed.fail.why;
      else {
        const v = rerunFailedReadBack({ failed: pre.failed, run: run.json, jobs: listed.jobs });
        if (v.ok) return { ok: true, why: '', result: rerunFailedLandedText(v) };
        if (!v.pending) return { ok: false, why: `${platform} accepted, but ${v.why} — read the run before anything else, ⛔ do not re-send` };
        last = v.why;
      }
    }
    if (now() - started >= windowMs) break;
    await sleep(pollMs);
  }
  return { ok: false, why: `${platform} accepted, but ${last} ${windowMs} ms later — UNCONFIRMED: the re-run may still start; read the run before anything else, ⛔ do not re-send (a second send meets attempt ${want} at the once fence and is refused)` };
}

/** The front-of-queue enqueue's read-back window and poll interval (header): the queue is re-read until the entry shows. */
export const ENQUEUE_FRONT_WINDOW_MS = 30_000;
export const ENQUEUE_FRONT_POLL_MS = 3_000;

/** The base's merge queue, read by GraphQL query — unpaced (`read`). `{ queue }`, or `{ fail }` — the sentence. Never throws. */
async function readMergeQueue(repo, branch, api, t, query = MERGE_QUEUE_READ_QUERY) {
  const [owner, name] = repo.split('/');
  const r = await rest(api, '/graphql', { method: 'POST', body: { query, variables: { owner, name, branch } }, read: true }, t);
  const errors = Array.isArray(r.json?.errors) && r.json.errors.length ? `: GraphQL ${r.json.errors.map((e) => e?.message ?? 'error').join('; ')}` : '';
  const queue = r.status === 200 && !errors ? mergeQueueOf(r.json) : null;
  if (!queue) return { fail: `POST /graphql mergeQueue(branch: ${branch}) -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}${errors}: the merge queue could not be read` };
  return { queue };
}

/**
 * The fences, AUTHORITATIVE (header: "The front-of-queue enqueue"): the pull's own GET, its whole file list (the
 * governed slice through the register) and its base's queue — the last three reads before the mutation — judged
 * against `ENQUEUE_FRONT_FENCES`. Returns `{ pull, queue }` to send, or `{ fail: why }` — the sentence the row
 * prints, the mutation NOT SENT. Never throws on a status.
 */
export async function enqueueFrontPreflight(req, payload, api, t) {
  const { pull: number, expectedHeadSha } = req.enqueueFront;
  const p = await rest(api, `/repos/${payload.repo}/pulls/${number}`, {}, t);
  if (p.status !== 200 || !p.json || typeof p.json !== 'object') return { fail: `${p.call} -> HTTP ${p.status}${p.detail ? ` (${p.detail})` : ''}: pull #${number} could not be read, so its fences were not judged — nothing sent` };
  const read = await readPullFiles(payload.repo, number, api, t);
  if (read.fail) return { fail: `pull #${number}'s whole file list could not be read (HTTP ${read.fail.status}), so its governed fence was not judged — nothing sent` };
  const repoId = repoIdForSlug(payload.repo);
  const governed = repoId ? governedPathsIn(pullPathsFrom(read.files).paths, repoId).flatMap((surface) => surface.files) : [];
  const base = typeof p.json.base?.ref === 'string' ? p.json.base.ref : null;
  if (base === null) return { fail: `pull #${number}'s base ref could not be read, so its queue was not judged — nothing sent` };
  const q = await readMergeQueue(payload.repo, base, api, t);
  if (q.fail) return { fail: `${q.fail}, so its fences were not judged — nothing sent` };
  // The SIZE lift (header): read only for a pull over the line — its reviews, and the carrying comment when named.
  const lines = (p.json.additions ?? 0) + (p.json.deletions ?? 0);
  const approval = Number.isInteger(p.json.additions) && Number.isInteger(p.json.deletions) && lines > HUMAN_MERGE_LINE_THRESHOLD ? await readSizeLift(req, payload, p.json, api, t) : null;
  const failures = enqueueFrontFenceFailures({ pull: p.json, expectedHeadSha, governed, queue: q.queue, approval });
  if (failures.length) return { fail: `REFUSED at the relay's fence on pull #${number}, nothing sent — ${enqueueFrontFenceText(failures)}` };
  return { pull: p.json, base, queue: q.queue };
}

/**
 * The jump's SIZE lift, read (header: "The front-of-queue enqueue"): the pull's reviews, one page at the endpoint's
 * maximum — a full page is a truncated SUBSET, read as unreadable — reduced by the queue guard's
 * `authorizedApprovalVerdict`, then the `approval_comment`'s own GET when the action names one and the approval is
 * not on the head. Returns `enqueueFrontSizeLift`'s `{ lifts, way, reading }`. Never throws on a status.
 */
async function readSizeLift(req, payload, pull, api, t) {
  const number = req.enqueueFront.pull;
  const r = await rest(api, `/repos/${payload.repo}/pulls/${number}/reviews?per_page=${ENQUEUE_FRONT_REVIEWS_PAGE_SIZE}`, {}, t);
  const verdict =
    r.status !== 200 || !Array.isArray(r.json)
      ? unreadableApproval(`GET …/pulls/${number}/reviews answered HTTP ${r.status}`)
      : r.json.length >= ENQUEUE_FRONT_REVIEWS_PAGE_SIZE
        ? unreadableApproval(`a full page of ${r.json.length} reviews is a truncated list`)
        : authorizedApprovalVerdict(r.json, pull.head?.sha);
  const headSha = pull.head?.sha ?? null;
  const onHead = Array.isArray(verdict.approvals) && verdict.approvals.some((a) => typeof headSha === 'string' && a.commitId === headSha.toLowerCase());
  const id = req.enqueueFront.approvalComment;
  const comment = !onHead && Number.isInteger(id) ? await rest(api, `/repos/${payload.repo}/issues/comments/${id}`, {}, t) : null;
  return enqueueFrontSizeLift({ verdict, headSha, comment, pull: number, approvers: GOVERNED_APPROVERS, signatureOf: signatureShapedLine });
}

/**
 * Did the jump LAND? Judged by reading the queue back, never by the 200 (header): GraphQL errors are FAILED with
 * nothing changed; otherwise the queue is re-read until `enqueueFrontReadBack` settles. Returns `{ ok, why, result }`.
 * Never throws on a status.
 */
export async function confirmEnqueueFront(req, answer, pre, payload, api, t, { sleep, now, windowMs = ENQUEUE_FRONT_WINDOW_MS, pollMs = ENQUEUE_FRONT_POLL_MS } = {}) {
  const { pull } = req.enqueueFront;
  if (answer.status !== 200 || !answer.json || typeof answer.json !== 'object') return { ok: false, why: `HTTP ${answer.status}${answer.detail ? ` — ${answer.detail}` : ''}` };
  if (Array.isArray(answer.json.errors) && answer.json.errors.length) {
    const said = answer.json.errors.map((e) => e?.message ?? 'error').join('; ');
    const grant = /not accessible by integration/i.test(said) ? ' — the App token lacks the jump: the maintainer grants the objectstack-fleet App `Merge queues: write` (and accepts it on the installation)' : '';
    return { ok: false, why: `GraphQL: ${said}${grant}; nothing was enqueued by this answer — read the pull before anything else` };
  }
  const started = now();
  let last = 'nothing was read back';
  for (;;) {
    const q = await readMergeQueue(payload.repo, pre.base, api, t);
    if (q.fail) last = q.fail;
    else {
      const v = enqueueFrontReadBack({ pull, queue: q.queue });
      if (v.ok) return { ok: true, why: '', result: enqueueFrontLandedText(v, q.queue.entries.length) };
      if (!v.pending) return { ok: false, why: `HTTP 200 accepted, but ${v.why} — the pull stays queued where it is; ⛔ do not re-send (it rebuilds every group again), read the queue and ask the maintainer` };
      last = v.why;
    }
    if (now() - started >= windowMs) break;
    await sleep(pollMs);
  }
  return { ok: false, why: `HTTP 200 accepted, but ${last} ${windowMs} ms later — UNCONFIRMED: read the queue before anything else, ⛔ do not re-send` };
}

/** The dequeue's read-back window and poll interval (header): the queue is re-read until the entry is gone. */
export const DEQUEUE_WINDOW_MS = 30_000;
export const DEQUEUE_POLL_MS = 3_000;
/** The pull's comments the `seat-asks` cause walks, at the endpoint's page maximum, to a cap — past it is a SUBSET. */
export const DEQUEUE_COMMENTS_PAGE_SIZE = 100;
export const DEQUEUE_COMMENTS_PAGE_CAP = 5;

/**
 * Did the pull's LANDING seat sign a fleet comment on it under the dispatching session? `true`, `false`, or
 * `{ fail }` — the sentence — for a page that did not answer 200 with an array or a walk past the cap: an unread
 * list is never `false`. A comment counts only when its author is the relay itself (`RELAY_COMMENT_AUTHOR`) and
 * its first non-empty line is a seat signature naming `session` and `landing`'s seat and account
 * (`signedByLandingSeat`), both read as readers compare a seat (`comparedSignature`): a seat that signed the
 * trailer under its old number and asks under its account name is one seat. Never throws.
 */
async function landingSeatSignedOn(repo, pull, landing, session, api, t) {
  for (let page = 1; page <= DEQUEUE_COMMENTS_PAGE_CAP; page++) {
    const r = await rest(api, `/repos/${repo}/issues/${pull}/comments?per_page=${DEQUEUE_COMMENTS_PAGE_SIZE}&page=${page}`, {}, t);
    if (r.status !== 200 || !Array.isArray(r.json)) return { fail: `GET /repos/${repo}/issues/${pull}/comments -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}: #${pull}'s comments could not be read` };
    if (r.json.some((c) => c?.user?.login === RELAY_COMMENT_AUTHOR && signedByLandingSeat(comparedSignature(readSignatureLine(c?.body)), comparedSignature(landing), session))) return true;
    if (r.json.length < DEQUEUE_COMMENTS_PAGE_SIZE) return false;
  }
  return { fail: `#${pull}'s comments ran past the ${DEQUEUE_COMMENTS_PAGE_CAP}-page cap without a comment signed by ${session} — a truncated list is a SUBSET, never read as unsigned` };
}

/**
 * The dequeue's fences, AUTHORITATIVE (header: "The dequeue"): the pull's own GET, its base's queue with each
 * entry's merge-group rollup and — for `seat-asks` alone — its comments, the last reads before anything is written,
 * judged against `DEQUEUE_FENCES`. Returns `{ pull, base, ctx }` to proceed, or `{ fail }` — nothing written.
 * Never throws on a status.
 */
export async function dequeuePreflight(req, payload, api, t) {
  const { pull: number, expectedHeadSha, cause } = req.dequeue;
  const p = await rest(api, `/repos/${payload.repo}/pulls/${number}`, {}, t);
  if (p.status !== 200 || !p.json || typeof p.json !== 'object') return { fail: `${p.call} -> HTTP ${p.status}${p.detail ? ` (${p.detail})` : ''}: pull #${number} could not be read, so its fences were not judged — nothing written` };
  const base = typeof p.json.base?.ref === 'string' ? p.json.base.ref : null;
  if (base === null) return { fail: `pull #${number}'s base ref could not be read, so its queue was not judged — nothing written` };
  const q = await readMergeQueue(payload.repo, base, api, t, DEQUEUE_QUEUE_READ_QUERY);
  if (q.fail) return { fail: `${q.fail}, so its fences were not judged — nothing written` };
  let signed = null;
  let landing = null;
  if (cause === 'seat-asks') {
    // The landing seat is the one the pull's own body names in its signed trailer; a body naming none is refused.
    landing = readPrBodyTrailer(p.json.body)?.signature ?? null;
    if (landing) {
      const s = await landingSeatSignedOn(payload.repo, number, landing, payload.session, api, t);
      if (s?.fail) return { fail: `${s.fail}, so the seat-asks cause was not judged — nothing written` };
      signed = s;
    }
  }
  const ctx = { number, pull: p.json, expectedHeadSha, queue: q.queue, cause, session: payload.session, landing, signed };
  const failures = dequeueFenceFailures(ctx);
  if (failures.length) return { fail: `REFUSED at the relay's fence on pull #${number}, nothing written — ${dequeueFenceText(failures)}` };
  return { pull: p.json, base, ctx };
}

/**
 * ONE dequeue (header: "The dequeue"): the fences, then the ONE audit comment (paced; a comment that does not answer
 * 201 with an id stops the action, the mutation NOT SENT), then the mutation behind the node id the preflight's own
 * pull read answered, then the queue read back until the entry is gone and the pull's own GET reads it open and
 * unmerged TWICE, one `pollMs` apart — a second read that fails is no confirmation: the queue is read again and the
 * pair starts over. Returns `{ ok, call, status, result | why }` for the row. Never throws on a status.
 */
export async function dequeueAction(req, { payload, api, t, sleep, now, windowMs = DEQUEUE_WINDOW_MS, pollMs = DEQUEUE_POLL_MS }) {
  const { pull, reason, cause } = req.dequeue;
  const mutation = 'POST /graphql dequeuePullRequest';
  const pre = await dequeuePreflight(req, payload, api, t);
  if (pre.fail) return { ok: false, call: mutation, status: 'not sent', why: pre.fail };
  const nodeId = pre.pull.node_id;
  if (typeof nodeId !== 'string' || nodeId === '') return { ok: false, call: mutation, status: 'not sent', why: `pull #${pull}'s node id did not read on its own GET, so the dequeue could not be addressed — nothing written` };
  const reading = dequeueCauseReading(pre.ctx);
  const body = dequeueAuditBody({ session: payload.session, requestId: payload.request_id, number: pull, cause, reading, reason });
  const audit = await rest(api, `/repos/${payload.repo}/issues/${pull}/comments`, { method: 'POST', body: { body } }, t);
  if (audit.status !== 201 || !Number.isInteger(audit.json?.id)) {
    return { ok: false, call: audit.call, status: audit.status, why: `the audit comment did not land (HTTP ${audit.status}${audit.detail ? ` — ${audit.detail}` : ''}), so the dequeue was NOT SENT — a use with no audit comment never leaves` };
  }
  const auditId = audit.json.id;
  const r = await rest(api, '/graphql', { method: 'POST', body: { query: req.graphql.query, variables: { id: nodeId } } }, t);
  if (r.status !== 200 || !r.json || typeof r.json !== 'object') return { ok: false, call: mutation, status: r.status, why: `HTTP ${r.status}${r.detail ? ` — ${r.detail}` : ''}; audit comment ${auditId} stands — read the queue before anything else` };
  if (Array.isArray(r.json.errors) && r.json.errors.length) {
    const said = r.json.errors.map((e) => e?.message ?? 'error').join('; ');
    const grant = /not accessible by integration/i.test(said) ? ' — the App token lacks the dequeue: the maintainer grants the objectstack-fleet App `Merge queues: write` (and accepts it on the installation)' : '';
    return { ok: false, call: mutation, status: r.status, why: `GraphQL: ${said}${grant}; nothing was dequeued by this answer, audit comment ${auditId} stands — read the queue before anything else` };
  }
  const started = now();
  let last = 'nothing was read back';
  for (;;) {
    const q = await readMergeQueue(payload.repo, pre.base, api, t, DEQUEUE_QUEUE_READ_QUERY);
    if (q.fail) last = q.fail;
    else {
      const v = dequeueReadBack({ pull, queue: q.queue });
      if (!v.ok) last = v.why;
      else {
        // Out of the queue is half the landing: the pull's own GET must read it still open and unmerged, TWICE, one
        // poll apart — the queue's removal and `merged` arrive seconds apart in either order (header).
        const readPull = async () => dequeuePullAfter(await rest(api, `/repos/${payload.repo}/pulls/${pull}`, {}, t));
        const merged = (after) => ({ ok: false, call: mutation, status: r.status, why: `HTTP 200 accepted and the queue no longer lists #${pull}, but ${after.why}; audit comment ${auditId} stands — ⛔ do not re-send, read the pull and report to the maintainer` });
        let after = await readPull();
        if (after.ok) {
          await sleep(pollMs);
          after = await readPull();
          if (after.ok) return { ok: true, call: mutation, status: r.status, result: dequeueLandedText({ pull, total: q.queue.entries.length, auditId }) };
        }
        if (!after.pending) return merged(after);
        last = after.why;
      }
    }
    if (now() - started >= windowMs) break;
    await sleep(pollMs);
  }
  return { ok: false, call: mutation, status: r.status, why: `HTTP 200 accepted, but ${last} ${windowMs} ms later — UNCONFIRMED: a 200 is never trusted alone; read the queue before anything else, audit comment ${auditId} stands` };
}

/** The hierarchy link's read-back window and poll interval (header): the parent's list is re-read until it settles. */
export const SUB_ISSUE_WINDOW_MS = 30_000;
export const SUB_ISSUE_POLL_MS = 3_000;
/** A parent's sub-issue list is walked at the endpoint's page maximum, to a cap — a walk past it is a truncated SUBSET. */
export const SUB_ISSUE_LIST_PAGE_SIZE = 100;
export const SUB_ISSUE_LIST_PAGE_CAP = 10;

/**
 * A parent's sub-issue list, every page: `{ items }`, or `{ fail }` — the sentence — for a page that did not answer
 * 200 with an array, or a walk past `SUB_ISSUE_LIST_PAGE_CAP` pages. Never throws.
 */
async function readSubIssues(repo, parent, api, t) {
  const items = [];
  const call = `GET /repos/${repo}/issues/${parent}/sub_issues`;
  for (let page = 1; page <= SUB_ISSUE_LIST_PAGE_CAP; page++) {
    const r = await rest(api, `/repos/${repo}/issues/${parent}/sub_issues?per_page=${SUB_ISSUE_LIST_PAGE_SIZE}&page=${page}`, {}, t);
    if (r.status !== 200 || !Array.isArray(r.json)) return { fail: `${call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}: #${parent}'s sub-issue list could not be read` };
    items.push(...r.json);
    if (r.json.length < SUB_ISSUE_LIST_PAGE_SIZE) return { items };
  }
  return { fail: `#${parent}'s sub-issue list hit its ${SUB_ISSUE_LIST_PAGE_CAP}-page cap with ${items.length} entries collected and more pending — a truncated list is a SUBSET, never read as absent` };
}

/**
 * The fences, AUTHORITATIVE (header: "The hierarchy link"): the parent's and the child's own answers, then — only
 * when both pass — the child's parent read (add) or the parent's whole list (remove), judged against
 * `SUB_ISSUE_FENCES`. Returns `{ childId, already }` to proceed — `already` an add whose child answers to THIS
 * parent, the no-op — or `{ fail: why }`, the sentence the row prints, the write NOT SENT. Never throws on a status.
 */
export async function subIssuePreflight(req, payload, api, t) {
  const { mode, parent, child } = req.subIssue;
  const repo = payload.repo;
  const ctx = { mode, repo, parentNumber: parent, childNumber: child };
  ctx.parent = await rest(api, `/repos/${repo}/issues/${parent}`, {}, t);
  ctx.child = await rest(api, `/repos/${repo}/issues/${child}`, {}, t);
  if (subIssueCardFailure(ctx.parent, repo, parent) === null && subIssueCardFailure(ctx.child, repo, child) === null) {
    if (mode === 'add') ctx.childParent = await rest(api, `/repos/${repo}/issues/${child}/parent`, {}, t);
    else ctx.list = await readSubIssues(repo, parent, api, t);
  }
  const failures = subIssueFenceFailures(ctx);
  if (failures.length) return { fail: `REFUSED at the relay's fence on #${parent} ← #${child}, nothing sent — ${subIssueFenceText(failures)}` };
  return { childId: ctx.child.json.id, already: mode === 'add' && subIssueAlreadyHere(ctx) };
}

/**
 * Did the hierarchy link LAND? Judged by reading the parent's list back, never by the answer (header). `answer`
 * is the write's, or null for the no-op, which sent nothing. Returns `{ ok, why, result }`. Never throws on a status.
 */
export async function confirmSubIssue(req, answer, pre, payload, api, t, { sleep, now, windowMs = SUB_ISSUE_WINDOW_MS, pollMs = SUB_ISSUE_POLL_MS } = {}) {
  const { mode, parent, child } = req.subIssue;
  const platform = answer ? `HTTP ${answer.status}${answer.detail ? ` — ${answer.detail}` : ''}` : null;
  if (answer && !(answer.status >= 200 && answer.status < 300)) return { ok: false, why: platform };
  const started = now();
  let last = 'nothing was read back';
  for (;;) {
    const list = await readSubIssues(payload.repo, parent, api, t);
    if (list.fail) last = list.fail;
    else {
      const v = subIssueReadBack({ mode, childId: pre.childId, items: list.items });
      if (v.ok) return { ok: true, why: '', result: subIssueLandedText({ mode, parentNumber: parent, childNumber: child, childId: pre.childId, count: v.count, noop: !answer }) };
      last = v.why;
    }
    if (now() - started >= windowMs) break;
    await sleep(pollMs);
  }
  if (!answer) return { ok: false, why: `nothing sent — #${child}'s parent read named #${parent}, but ${last} ${windowMs} ms later: the two reads disagree; read #${parent}'s sub-issues before anything else` };
  return { ok: false, why: `${platform} accepted, but ${last} ${windowMs} ms later — UNCONFIRMED: read #${parent}'s sub-issues before anything else, ⛔ do not re-send` };
}

/**
 * The mailbox branch delete's fences on the reads (header): `[]` to send, else one sentence per fence that fails —
 * an unread pull is one, judged alone. `pull`, `open` and `ref` are `rest` answers; a 404 ref fences nothing. Pure.
 */
export function mailboxBranchFenceFailures({ repo, branch, pull, open, ref }) {
  if (pull?.status !== 200 || !pull.json || typeof pull.json !== 'object') return [`${pull?.call} -> HTTP ${pull?.status}: the pull could not be read`];
  const pr = pull.json;
  const out = [];
  if (pr.state !== 'closed') out.push(`the pull is ${pr.state}, not closed`);
  if (!labelNames(pr.labels).includes(MAILBOX_LABEL)) out.push(`the pull does not carry ${MAILBOX_LABEL}`);
  if (pr.head?.ref !== branch) out.push(`the pull's head is ${pr.head?.ref ?? 'unread'}, not ${branch}`);
  if (String(pr.head?.repo?.full_name ?? '').toLowerCase() !== repo.toLowerCase()) out.push(`the pull's head lives on ${pr.head?.repo?.full_name ?? 'no repository'}, not ${repo}`);
  if (open?.status !== 200 || !Array.isArray(open.json)) out.push(`${open?.call} -> HTTP ${open?.status}: the open pulls on ${branch} could not be read`);
  else if (open.json.length) out.push(`open pull(s) ${open.json.map((p) => `#${p?.number}`).join(', ')} have ${branch} as head — the DELETE would close them`);
  const at = ref?.status === 200 && ref.json?.ref === `refs/heads/${branch}` ? ref.json.object?.sha : undefined;
  if (ref?.status !== 404 && typeof at !== 'string') out.push(`${ref?.call} -> HTTP ${ref?.status}: the ref ${branch} could not be read`);
  else if (ref?.status !== 404 && at !== pr.head?.sha) out.push(`${branch} is at ${at.slice(0, 12)}, not the pull's head ${String(pr.head?.sha ?? 'unread').slice(0, 12)} — a commit pushed after the close is not the mailbox's`);
  return out;
}

/** The fences, AUTHORITATIVE (header): the three reads, then `{}` to send or `{ fail }`, the DELETE NOT SENT. Never throws. */
export async function mailboxBranchPreflight(req, payload, api, t) {
  const { pull, branch } = req.mailboxBranch;
  const repo = payload.repo;
  const pr = await rest(api, `/repos/${repo}/pulls/${pull}`, {}, t);
  const open = await rest(api, `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${repo.split('/')[0]}:${branch}`)}`, {}, t);
  const ref = await rest(api, `/repos/${repo}/git/ref/heads/${branch}`, {}, t);
  const failures = mailboxBranchFenceFailures({ repo, branch, pull: pr, open, ref });
  return failures.length ? { fail: `REFUSED at the relay's fence on #${pull}'s head ${branch}, nothing sent — ${failures.join('; ')}` } : {};
}

/** Did the delete LAND? The ref read back absent (header); a ref still there, or unread, is FAILED. Never throws. */
export async function confirmMailboxBranch(req, answer, payload, api, t) {
  const { branch } = req.mailboxBranch;
  const back = await rest(api, `/repos/${payload.repo}/git/ref/heads/${branch}`, {}, t);
  const platform = `HTTP ${answer.status}${answer.detail ? ` — ${answer.detail}` : ''}`;
  if (back.status !== 404) return { ok: false, why: `${platform}, but ${back.call} answered HTTP ${back.status}: the branch ${back.status === 200 ? 'is still there' : 'could not be read back'} — read it before anything else` };
  return { ok: true, why: '', idempotent: !(answer.status >= 200 && answer.status < 300), result: `deleted ${branch} (read back absent)` };
}

/**
 * The advisory's fences, AUTHORITATIVE (header: "The advisory rows that write"): its own GET, judged against
 * `ADVISORY_FENCES` — for `advisory_collaborators_add` an open advisory (`ADVISORY_OPEN_STATES`), for
 * `advisory_versions` a draft (`ADVISORY_VERSIONS_STATES`) whose whole list the entries may replace — every listed
 * package set or dropped by name, every `drop` a listed package — for
 * `advisory_state` a transition `ADVISORY_TRANSITIONS` allows — a target it does not name has no from-states and fails
 * closed — and for a publish the versions set first — then, for the collaborators, the merge. Returns
 * `{ plan, state, known, versions }` (`plan` null but for the collaborators, `plan.missing` empty the no-op; `known`
 * the advisory's own text, which a later refusal's cause may never quote; `versions` the entries a publish's GET read,
 * which its answer must list again) to proceed, or `{ fail }`, the sentence the row prints, the PATCH NOT SENT. ⛔ That
 * sentence carries nothing of the answer but what `advisoryFenceText` prints and, on a refused read, its cause
 * (`advisoryRefusalCause`). Never throws.
 */
export async function advisoryPreflight(req, payload, api, t) {
  const spec = req.advisoryCollaborators ?? req.advisoryVersions ?? req.advisoryState ?? req.advisorySeverity;
  const { ghsaId } = spec;
  const to = req.advisoryState ? req.advisoryState.to : null;
  const versions = req.advisoryVersions ? req.advisoryVersions.versions : null;
  const drop = req.advisoryVersions?.drop ?? [];
  const from = to ? (Object.hasOwn(ADVISORY_TRANSITIONS, to) ? ADVISORY_TRANSITIONS[to] : []) : versions ? ADVISORY_VERSIONS_STATES : req.advisorySeverity ? ADVISORY_SEVERITY_STATES : ADVISORY_OPEN_STATES;
  const read = await rest(api, `/repos/${payload.repo}/security-advisories/${ghsaId}`, {}, t);
  // The severity's fences are ADVISORY_FENCES and its `cvss` fence (`ADVISORY_SEVERITY_FENCES`); every other row's are ADVISORY_FENCES.
  const failures = req.advisorySeverity ? advisorySeverityFenceFailures({ ghsaId, answer: read, from }) : advisoryFenceFailures({ ghsaId, answer: read, from, to, ...(versions ? { versions, drop } : {}) });
  if (failures.length) {
    const refused = !(read.status >= 200 && read.status < 300);
    return { fail: `REFUSED at the relay's fence on ${ghsaId}, nothing sent — ${advisoryFenceText(failures)}${refused ? `; ${advisoryRefusalCause(read, advisoryProseOf(spec))}; ${ADVISORY_ACCESS_REMEDY}` : ''}` };
  }
  const known = advisoryProseOf(read.json);
  if (to) return { plan: null, state: read.json.state, known, versions: to === ADVISORY_PUBLISHED_STATE ? advisoryVersionsOf(read.json).entries : null };
  if (versions || req.advisorySeverity) return { plan: null, state: read.json.state, known, versions: null };
  return { plan: advisoryCollaboratorPlan({ existing: advisoryCollaboratorLogins(read.json), requested: spec.add }), state: read.json.state, known, versions: null };
}

// ---------------------------------------------------------------------------
// An advisory refusal's CAUSE — the platform's own `message` and `documentation_url`, capped, ⛔ never the payload.
// ---------------------------------------------------------------------------

/** The longest platform `message` an advisory refusal prints, in characters; a longer one is cut and says so. */
export const ADVISORY_REFUSAL_MESSAGE_CAP = 200;
/** The longest `documentation_url` an advisory refusal prints; a longer one is not printed at all (a cut URL misleads). */
export const ADVISORY_REFUSAL_URL_CAP = 200;
/** A `documentation_url` the row may print: https, a host, a path, and nothing that could break a row or a table. */
const REFUSAL_URL_SHAPE = /^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/[^\s"'`<>|\\]*$/;
/** How much of a known text has to reappear in the platform's answer before the answer is read as quoting it. */
const QUOTE_WINDOW = 16;
/** Known text shorter than this is not looked for — and nothing that short carries a finding. */
const QUOTE_MIN = 8;

/**
 * Every string the payload or an advisory's answer carries that a refusal's cause may never quote — the prose.
 * An id, a state or a login is left out: each is printable in its own shape anyway (`advisoryPrintable`). So is
 * every URL-shaped word: an advisory's own `url` shares its path with GitHub's documentation (both name
 * `security-advisories`), and a link carries no finding — the prose around it stays in. Pure.
 */
export function advisoryProseOf(value, out = []) {
  if (typeof value === 'string') {
    const prose = value.split(/\s+/).filter((w) => !/^[a-z][a-z0-9+.-]*:\/\//i.test(w)).join(' ');
    if (prose.length >= QUOTE_MIN && !GHSA_ID_SHAPE.test(prose) && !LOGIN_SHAPE.test(prose) && !ADVISORY_STATE_SHAPE.test(prose)) out.push(prose);
  } else if (Array.isArray(value)) {
    for (const v of value) advisoryProseOf(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) advisoryProseOf(v, out);
  }
  return out;
}

/** Does `text` reproduce any `QUOTE_WINDOW`-long run of a known string (case-insensitively)? Pure. */
function quotesKnown(text, known) {
  const hay = String(text).toLowerCase();
  for (const k of known) {
    const s = String(k).toLowerCase();
    const w = Math.min(QUOTE_WINDOW, s.length);
    for (let i = 0; i + w <= s.length; i++) if (hay.includes(s.slice(i, i + w))) return true;
  }
  return false;
}

/** One table-safe line: control characters and whitespace runs to one space, a pipe to a slash, a backtick or a double quote to a single quote. Pure. */
function flattenRefusalText(text) {
  return String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\|/g, '/').replace(/[`"]/g, "'");
}

function decodedOrSelf(url) {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/**
 * The cause of a refused advisory request, as the row prints it: the platform's `message` and
 * `documentation_url` from the refusal's own answer, each capped and on one line — never the answer's `errors`,
 * never its body — so the reading a seat puts to the maintainer carries the platform's reason. `known` is the
 * prose the row must never print (`advisoryProseOf` of the payload and of any advisory read this run): a
 * message or a URL that reproduces any of it is WITHHELD and the row says so, so a refusal that echoes a summary
 * or a description cannot carry it into a log. Pure.
 */
export function advisoryRefusalCause(answer, known = []) {
  const raw = typeof answer?.detail === 'string' ? answer.detail : typeof answer?.json?.message === 'string' ? answer.json.message : '';
  const oneLine = flattenRefusalText(raw);
  // Status 0 is `rest()`'s fetch that threw: the text is the transport's error, never the platform's answer.
  if (answer?.status === 0) {
    const said = oneLine === '' || quotesKnown(raw, known) ? '' : `: "${oneLine.length > ADVISORY_REFUSAL_MESSAGE_CAP ? `${oneLine.slice(0, ADVISORY_REFUSAL_MESSAGE_CAP)}…` : oneLine}"`;
    return `cause: the request did not reach the platform — the transport failed${said}, so the platform gave no reason`;
  }
  const doc = typeof answer?.json?.documentation_url === 'string' ? answer.json.documentation_url.trim() : '';
  const docQuotes = doc !== '' && (quotesKnown(doc, known) || quotesKnown(decodedOrSelf(doc), known));
  const docText =
    doc === '' ? '' : docQuotes ? ' (its documentation_url quotes the payload or the advisory and is not printed)' : doc.length <= ADVISORY_REFUSAL_URL_CAP && REFUSAL_URL_SHAPE.test(doc) ? ` (documentation: ${doc})` : ' (its documentation_url is not printable)';
  if (oneLine === '') return `cause unread: the platform answered with no message${docText}`;
  // Judged on the raw message AND the flattened one, against the known prose as given AND flattened the same way, so a
  // quoted run that straddles a pipe, a backtick, a quote or a line break is caught whichever side was rewritten.
  if (quotesKnown(raw, known) || quotesKnown(oneLine, [...known, ...known.map(flattenRefusalText)])) return `cause not printed: the platform's message quotes the payload or the advisory, and no row prints either${docText}`;
  const capped = oneLine.length > ADVISORY_REFUSAL_MESSAGE_CAP ? `${oneLine.slice(0, ADVISORY_REFUSAL_MESSAGE_CAP)}… (cut at ${ADVISORY_REFUSAL_MESSAGE_CAP} characters)` : oneLine;
  return `cause, as the platform gives it: "${capped}"${docText}`;
}

/**
 * Did an advisory action LAND? Judged on its own answer alone — `advisoryReportReadBack` (a 2xx carrying an id),
 * `advisoryCreateReadBack` (a 2xx carrying an id that reads state `draft`),
 * `advisoryReadBack` (every login sent listed), `advisoryVersionsReadBack` (still a draft, exactly the entries sent, no dropped package),
 * `advisorySeverityReadBack` (still unpublished, storing the severity sent)
 * or `advisoryStateReadBack` (the state asked for shown; a publish with the entries its GET read) — and spelled
 * by the row texts of `ops.mjs` alone. Returns `{ ok, why, result, ghsaId }`. ⛔ Never `resultOf`, never the
 * answer's body; a refusal names its cause (`advisoryRefusalCause`), which never quotes the body this request
 * sent or the advisory the preflight read. Never throws.
 */
export function confirmAdvisory(req, answer, pre) {
  const refused = !(answer?.status >= 200 && answer?.status < 300);
  const known = () => [...advisoryProseOf(req?.body), ...(pre?.known ?? [])];
  const failed = (why) => ({ ok: false, why: refused ? `${why}; ${advisoryRefusalCause(answer, known())}; ${ADVISORY_ACCESS_REMEDY}` : `${why} — read the advisory before anything else, ⛔ do not re-send` });
  if (req.advisoryReport) {
    const v = advisoryReportReadBack(answer);
    if (!v.ok) return refused ? failed(v.why) : { ok: false, why: v.why };
    return { ok: true, why: '', ghsaId: v.ghsaId, result: advisoryReportLandedText({ ghsaId: v.ghsaId, state: v.state }) };
  }
  if (req.advisoryCreate) {
    const v = advisoryCreateReadBack(answer);
    if (!v.ok) return refused ? failed(v.why) : { ok: false, why: v.why };
    return { ok: true, why: '', ghsaId: v.ghsaId, result: advisoryCreateLandedText({ ghsaId: v.ghsaId, state: v.state }) };
  }
  if (req.advisoryState) {
    const { ghsaId, to } = req.advisoryState;
    const v = advisoryStateReadBack({ ghsaId, to, answer, versions: pre.versions ?? [] });
    if (!v.ok) return failed(v.why);
    // A publish alone hands its id on — the annotation's — with the count of entries it was read back with.
    return { ok: true, why: '', ...(v.ghsaId ? { ghsaId: v.ghsaId } : {}), result: advisoryStateLandedText({ ghsaId, from: pre.state, to, entries: v.entries ?? null }) };
  }
  if (req.advisoryVersions) {
    const { ghsaId, versions, drop = [] } = req.advisoryVersions;
    const v = advisoryVersionsReadBack({ ghsaId, sent: versions, drop, answer });
    if (!v.ok) return failed(v.why);
    return { ok: true, why: '', result: advisoryVersionsLandedText({ ghsaId, state: answer.json.state, versions, drop }) };
  }
  if (req.advisorySeverity) {
    const { ghsaId, severity } = req.advisorySeverity;
    const v = advisorySeverityReadBack({ ghsaId, sent: severity, answer });
    if (!v.ok) return failed(v.why);
    return { ok: true, why: '', result: advisorySeverityLandedText({ ghsaId, state: answer.json.state }) };
  }
  const { ghsaId } = req.advisoryCollaborators;
  const v = advisoryReadBack({ existing: pre.plan.existing, missing: pre.plan.missing, answer });
  if (!v.ok) return failed(v.why);
  return { ok: true, why: '', result: advisoryLandedText({ ghsaId, state: answer.json.state ?? pre.state, logins: v.listed, added: pre.plan.missing }) };
}

/**
 * The read (header: "The read"): its GET, its fences, the seal and the parts. Returns `{ ok, status, result, why,
 * notes }` — `notes` the notice parts to emit, `{ action, op, part, of, sealed }` each, on a landing alone; `result`
 * the row's text; `why` the failure's. ⛔ No string it returns carries the id, the state or any field of the answer:
 * the fences speak through `advisoryReadFenceText`, a refusal's message through `advisoryPlatformText`, a failed seal
 * through `ADVISORY_READ_SEAL_FAILED` — never the exception. `seal` and `senderGate` are the self-test's doors (a seal
 * that throws, a gate the table does not know); the CLI passes neither. Never throws.
 */
export async function advisoryReadAction(req, { payload, index, api, t, seal = sealAdvisoryRead, senderGate = OPS.advisory_read.senderGate }) {
  const { ghsaId, publicKey, page = 1 } = req.advisoryRead;
  const r = await rest(api, req.path, { method: 'GET' }, t);
  // Status 0 is `rest`'s word for a call that threw before any answer: the platform judged nothing, so the row names no
  // HTTP status and no grant remedy — and ⛔ never the exception's message, which can carry the path and so the id.
  if (r.status === 0) return { ok: false, status: ADVISORY_READ_UNREACHED_STATUS, why: ADVISORY_READ_UNREACHED, notes: [] };
  const failures = advisoryReadFenceFailures({ ghsaId, answer: r, gate: senderGate });
  if (failures.length) {
    const refused = !(r.status >= 200 && r.status < 300);
    const why = `REFUSED at the relay's fence on the advisory the action names, nothing sealed or emitted — ${advisoryReadFenceText(failures)}${refused ? `${advisoryPlatformText(r.detail)}; ${ADVISORY_READ_ACCESS_REMEDY}` : ''}`;
    return { ok: false, status: r.status, why, notes: [] };
  }
  // ONE page of the answer (header: "One page a stroke"), padded to the channel's full size: every landed read is the
  // same ten parts and the same row, whatever the answer's size or the page asked for. Over the page cap: nothing sealed.
  const plaintext = advisoryReadPage(advisoryReadPlaintext(r.json), page);
  if (plaintext === null) return { ok: false, status: r.status, why: ADVISORY_READ_OVER_CAP, notes: [] };
  let sealed;
  try {
    sealed = seal({ plaintext, publicKey, aad: advisorySealAad({ requestId: payload.request_id, action: index, op: 'advisory_read', ghsaId }) });
  } catch {
    return { ok: false, status: r.status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  }
  // A sealed page is exactly the channel's size; anything else is no seal of one, and nothing of it is emitted.
  if (typeof sealed !== 'string' || !/^[A-Za-z0-9_-]+$/.test(sealed) || sealed.length !== ADVISORY_READ_MAX_SEALED_CHARS) return { ok: false, status: r.status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  const parts = advisoryReadParts(sealed);
  if (!parts || parts.length !== ADVISORY_READ_MAX_PARTS) return { ok: false, status: r.status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  const notes = parts.map((chunk, k) => ({ action: index, op: 'advisory_read', part: k + 1, of: parts.length, sealed: chunk }));
  return { ok: true, status: r.status, result: ADVISORY_READ_LANDED, notes };
}

/**
 * The listing (header: "The listing"): the gate, the walks, the projection, the pad, the seal and the parts. Returns
 * `{ ok, status, result, why, notes }` in `advisoryReadAction`'s shape. ⛔ No string it returns carries an id, a count,
 * a state, a severity, a cursor, a page number or a byte or part count: every sentence is a fixed one or names a status
 * alone. `seal` and `senderGate` are the self-test's doors; the CLI passes neither. Never throws.
 */
export async function advisoryListAction(req, { payload, index, api, t, seal = sealAdvisoryRead, senderGate = OPS.advisory_list.senderGate }) {
  const { publicKey } = req.advisoryList;
  // The gate is judged BEFORE the first GET: `target-write` was the stroke's, every other value is closed.
  if (!Object.hasOwn(ADVISORY_READ_SENDER_GATES, senderGate) || senderGate !== 'target-write') return { ok: false, status: 'not sent', why: ADVISORY_LIST_SENDER_REFUSED, notes: [] };
  const items = [];
  const seen = new Set();
  let status = null;
  // The repository's own numeric id, read at most once, and only when a next link names the collection by one.
  let repoId = null;
  for (const state of ADVISORY_LIST_STATES) {
    let after = null;
    let ended = false;
    for (let page = 1; page <= ADVISORY_LIST_PAGE_CAP && !ended; page++) {
      const r = await rest(api, advisoryListPagePath(payload.repo, state, after), { method: 'GET' }, t);
      // Status 0 is `rest`'s word for a call that threw: ⛔ never its message, which carries the path and so a cursor.
      if (r.status === 0) return { ok: false, status: ADVISORY_READ_UNREACHED_STATUS, why: ADVISORY_LIST_UNREACHED, notes: [] };
      status = r.status;
      const failed = advisoryListPageFailure(r, state);
      if (failed) {
        const refused = !(r.status >= 200 && r.status < 300);
        return { ok: false, status: r.status, why: `REFUSED at the relay's fence on the listing, nothing sealed or emitted — ${failed}${refused ? `${advisoryPlatformText(r.detail)}; ${ADVISORY_LIST_ACCESS_REMEDY}` : ''}`, notes: [] };
      }
      for (const item of r.json) {
        if (seen.has(item.ghsa_id)) return { ok: false, status: r.status, why: ADVISORY_LIST_REPEATED, notes: [] };
        seen.add(item.ghsa_id);
        items.push(item);
      }
      // Every page's Link is read, a short one's too: a short page that still names a next page is not the last.
      let next = advisoryListNextCursor(r.link ?? null, { api, repo: payload.repo, state, repoId });
      if (next.needsRepoId) {
        // The link names the collection by a numeric id: read the repository's own id ONCE, never trust the link's.
        const own = await rest(api, `/repos/${payload.repo}`, { method: 'GET' }, t);
        if (own.status === 0) return { ok: false, status: ADVISORY_READ_UNREACHED_STATUS, why: ADVISORY_LIST_UNREACHED, notes: [] };
        repoId = advisoryListRepoIdOf(own, payload.repo);
        if (repoId === null) return { ok: false, status: own.status, why: advisoryListRepoIdUnreadText(own.status), notes: [] };
        next = advisoryListNextCursor(r.link ?? null, { api, repo: payload.repo, state, repoId });
      }
      // A refusal prints the link's SHAPE beside the fixed sentence (`advisoryListLinkShape`): ⛔ never a value of it.
      if (next.fail) return { ok: false, status: r.status, why: `${next.fail}; ${advisoryListLinkShape(r.link ?? null, { api, repo: payload.repo, state, repoId })}`, notes: [] };
      if (r.json.length < ADVISORY_LIST_PAGE_SIZE) {
        if (next.after !== null) return { ok: false, status: r.status, why: ADVISORY_LIST_SHORT_PAGE_NEXT, notes: [] };
        ended = true;
        break;
      }
      if (next.after === null) ended = true;
      else after = next.after;
    }
    if (!ended) return { ok: false, status, why: ADVISORY_LIST_CAP_HIT, notes: [] };
  }
  const padded = advisoryListPadded(advisoryListPlaintext(items));
  if (padded === null) return { ok: false, status, why: ADVISORY_LIST_OVER_CAP, notes: [] };
  let sealed;
  try {
    sealed = seal({ plaintext: padded, publicKey, aad: advisorySealAad({ requestId: payload.request_id, action: index, op: 'advisory_list' }) });
  } catch {
    return { ok: false, status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  }
  // A sealed listing is exactly the channel's size, so its length says nothing; anything else is a seal that failed.
  if (typeof sealed !== 'string' || !/^[A-Za-z0-9_-]+$/.test(sealed) || sealed.length !== ADVISORY_READ_MAX_SEALED_CHARS) return { ok: false, status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  const parts = advisoryReadParts(sealed);
  if (!parts || parts.length !== ADVISORY_READ_MAX_PARTS) return { ok: false, status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  const notes = parts.map((chunk, k) => ({ action: index, op: 'advisory_list', part: k + 1, of: parts.length, sealed: chunk }));
  return { ok: true, status, result: ADVISORY_LIST_LANDED, notes };
}

/**
 * The values a note's mask registers with the runner (header: "The note"): each line of the judged section, trimmed,
 * of at least `ADVISORY_NOTE_MASK_MIN_CHARS`, once — but none that occurs in `notice`, the one command this note's
 * landing prints: that line is public by construction, and a masked value inside it would star the notice the seat
 * parses and turn a landed note `unverified`. Pure.
 */
export function advisoryNoteMaskValues(section, notice = '') {
  const values = new Set();
  for (const line of String(section).split('\n')) {
    const value = line.trim();
    if (value.length >= ADVISORY_NOTE_MASK_MIN_CHARS && !String(notice).includes(value)) values.add(value);
  }
  return [...values];
}

/** What a note whose GET never reached the platform prints — ⛔ never the exception's message, which carries the path. */
export const ADVISORY_NOTE_UNREACHED =
  "REFUSED, nothing sent: a read of the advisory did not reach the platform (the runner's call threw before any answer) — re-send the note, which reads it afresh";

/**
 * The note (header: "The note"): the key, the advisory's GET and its fences, the open, the section judged again, the
 * mask, the concurrency read, the cap, ONE PATCH and the read-back — `ops.mjs`'s eight steps, in order. Returns
 * `{ ok, status, call, result, why, note }` — `note` the notice a landing emits, its action, byte count and keyed
 * digest; `status` `not sent` for every refusal before the PATCH. `mask` receives each value of a judged section to
 * hide (`advisoryNoteMaskValues`; the CLI prints `::add-mask::` for it, before anything else). ⛔ No string it returns
 * carries a byte of the note or of the description: fences speak through `advisoryFenceText`, a refusal's cause
 * through `advisoryPlatformText` (a listed platform message or nothing), a failed open through
 * `ADVISORY_NOTE_OPEN_FAILED`, the section's own judgment through `advisoryNoteSectionFailure`. `privateKey` (the step's env, as text) and `relayPublicKey` are the
 * self-test's doors; the CLI passes the env's value and the committed constant. Never throws.
 */
export async function advisoryNoteAction(req, { payload, index, api, t, privateKey = '', relayPublicKey = ADVISORY_NOTE_RELAY_PUBLIC_KEY, mask = () => {} }) {
  const { ghsaId, sealedNote } = req.advisoryNote;
  const call = `${req.verb} ${req.path}`;
  const notSent = (why) => ({ ok: false, status: 'not sent', call, why, note: null });
  // 1. The key — before any request: a pair made apart, or none, is named with nothing read.
  const keyWhy = advisoryNoteKeyFailure(privateKey, relayPublicKey);
  if (keyWhy) return notSent(`REFUSED before any request: ${keyWhy}, so nothing was opened, read or sent`);
  // 2. The advisory's GET and its fences: the advisory named, unpublished, a description that is text.
  const fenced = async (which) => {
    const r = await rest(api, req.path, {}, t);
    if (r.status === 0) return { fail: ADVISORY_NOTE_UNREACHED };
    const failures = advisoryNoteFenceFailures({ ghsaId, answer: r, from: ADVISORY_NOTE_STATES });
    if (failures.length === 0) return { read: r };
    const refused = !(r.status >= 200 && r.status < 300);
    // ⛔ The platform's message only when it is a listed one (`advisoryPlatformText`): no other is printed.
    return { fail: `REFUSED at the relay's fence on ${ghsaId} (${which}), nothing sent — ${advisoryFenceText(failures)}${refused ? `${advisoryPlatformText(r.detail)}; ${ADVISORY_ACCESS_REMEDY}` : ''}` };
  };
  const first = await fenced('its read');
  if (first.fail) return notSent(first.fail);
  // 3. The open.
  let opened;
  try {
    opened = openAdvisoryNote({ sealed: sealedNote, privateKey: advisoryNotePrivateKey(privateKey), aad: advisorySealAad({ requestId: payload.request_id, action: index, op: 'advisory_note', ghsaId }) });
  } catch {
    return notSent(`FAILED, nothing sent: ${ADVISORY_NOTE_OPEN_FAILED}`);
  }
  const { section, digestKey } = opened;
  try {
    // 4. The section judged again: the seat's check is never trusted alone — before any of it reaches the runner.
    const unfit = advisoryNoteSectionFailure(section);
    if (unfit) return notSent(`REFUSED after the open, nothing sent: the note is not a seat's section — ${unfit}`);
    // The mask — the runner's net behind the first, that nothing below prints the text — spares what this note's own
    // notice prints, so the runner never stars the one line the seat confirms from.
    const noteBytes = Buffer.byteLength(section, 'utf8');
    const noteDigest = advisoryNoteDigest({ digestKey, section });
    const notice = annotationCommand({ action: index, op: 'advisory_note', noteBytes, noteDigest });
    for (const value of advisoryNoteMaskValues(section, notice)) mask(value);
    // 5. The concurrency read, immediately before the PATCH: the platform offers no conditional write on it.
    const second = await fenced('its second read, just before the write');
    if (second.fail) return notSent(second.fail);
    const existing = advisoryDescriptionOf(first.read.json);
    const now = advisoryDescriptionOf(second.read.json);
    if (now !== existing) {
      return notSent(`REFUSED, nothing sent: ${ghsaId}'s description changed between the relay's two reads (${Buffer.byteLength(existing, 'utf8')} → ${Buffer.byteLength(now, 'utf8')} bytes) — another write is at work; re-send the note, which reads it afresh`);
    }
    // 6. The cap.
    const description = advisoryNoteDescription(existing, section);
    if (codePoints(description) > ADVISORY_DESCRIPTION_MAX_CHARS) {
      return notSent(`REFUSED, nothing sent: the description would be ${codePoints(description)} characters, over the platform's ${ADVISORY_DESCRIPTION_MAX_CHARS} — the note does not fit; put the reading to the maintainer`);
    }
    // 7. ONE PATCH, `{ description }` and nothing else.
    const r = await rest(api, req.path, { method: 'PATCH', body: { description } }, t);
    if (r.status === 0) return { ok: false, status: ADVISORY_READ_UNREACHED_STATUS, call, why: `UNCONFIRMED: the PATCH's call threw before any answer — ${ADVISORY_NOTE_NOT_RESENT}`, note: null };
    if (!(r.status >= 200 && r.status < 300)) return { ok: false, status: r.status, call, why: `HTTP ${r.status}${advisoryPlatformText(r.detail)}; ${ADVISORY_ACCESS_REMEDY}`, note: null };
    // 8. The read-back: the PATCH's answer, then a GET after it — each exactly the text read, the separator and the section.
    const answered = advisoryNoteReadBack({ ghsaId, expected: description, section, answer: r, read: 'the PATCH answer' });
    if (!answered.ok) return { ok: false, status: r.status, call, why: `NOT STORED as sent: ${answered.why} — ${ADVISORY_NOTE_NOT_RESENT}`, note: null };
    const after = await rest(api, req.path, {}, t);
    const stored = advisoryNoteReadBack({ ghsaId, expected: description, section, answer: after, read: 'the GET after the PATCH' });
    if (!stored.ok) return { ok: false, status: r.status, call, why: `${stored.why} — ${ADVISORY_NOTE_NOT_RESENT}`, note: null };
    const result = advisoryNoteLandedText({ ghsaId, state: after.json.state, existingBytes: Buffer.byteLength(existing, 'utf8'), sectionBytes: noteBytes, storedBytes: Buffer.byteLength(description, 'utf8'), digest: noteDigest });
    return { ok: true, status: r.status, call, result, why: '', note: { action: index, op: 'advisory_note', noteBytes, noteDigest } };
  } finally {
    digestKey.fill(0);
  }
}

/** What a rewrite whose GET never reached the platform prints — ⛔ never the exception's message, which carries the path. */
export const ADVISORY_REWRITE_UNREACHED =
  "REFUSED, nothing sent: a read of the advisory did not reach the platform (the runner's call threw before any answer) — re-send the rewrite, which reads it afresh";

/**
 * The rewrite (header: "The rewrite"): the note's key, the advisory's GET and the rewrite's fences, the open under the
 * rewrite's associated data, the text judged again, the mask, the concurrency read, ONE PATCH of the fields sealed and
 * the read-back — `ops.mjs`'s seven steps, in order. Returns `advisoryNoteAction`'s shape, `{ ok, status, call, result,
 * why, note }` — `note` the ONE notice a landing emits: its action, the sealed text's byte count and the keyed digest
 * of what the advisory STORES (`advisoryRewriteStoredDigest`). ⛔ No string it returns carries a byte of the summary or
 * the description, old or new. Never throws.
 */
export async function advisoryRewriteAction(req, { payload, index, api, t, privateKey = '', relayPublicKey = ADVISORY_NOTE_RELAY_PUBLIC_KEY, mask = () => {} }) {
  const { ghsaId, sealedNote } = req.advisoryRewrite;
  const call = `${req.verb} ${req.path}`;
  const notSent = (why) => ({ ok: false, status: 'not sent', call, why, note: null });
  // 1. The note's key — before any request.
  const keyWhy = advisoryNoteKeyFailure(privateKey, relayPublicKey);
  if (keyWhy) return notSent(`REFUSED before any request: ${keyWhy}, so nothing was opened, read or sent`);
  // 2. The advisory's GET and the rewrite's fences: the advisory named, unpublished, a summary and a description that are text.
  const fenced = async (which) => {
    const r = await rest(api, req.path, {}, t);
    if (r.status === 0) return { fail: ADVISORY_REWRITE_UNREACHED };
    const failures = advisoryRewriteFenceFailures({ ghsaId, answer: r, from: ADVISORY_REWRITE_STATES });
    if (failures.length === 0) return { read: r };
    const refused = !(r.status >= 200 && r.status < 300);
    return { fail: `REFUSED at the relay's fence on ${ghsaId} (${which}), nothing sent — ${advisoryFenceText(failures)}${refused ? `${advisoryPlatformText(r.detail)}; ${ADVISORY_ACCESS_REMEDY}` : ''}` };
  };
  const first = await fenced('its read');
  if (first.fail) return notSent(first.fail);
  // 3. The open, under the rewrite's own associated data: a note's seal never opens here.
  let opened;
  try {
    opened = openAdvisoryNote({ sealed: sealedNote, privateKey: advisoryNotePrivateKey(privateKey), aad: advisorySealAad({ requestId: payload.request_id, action: index, op: 'advisory_rewrite', ghsaId }) });
  } catch {
    return notSent(`FAILED, nothing sent: ${ADVISORY_NOTE_OPEN_FAILED}`);
  }
  const { section: text, digestKey } = opened;
  try {
    // 4. The text judged again: the seat's check is never trusted alone — before any of it reaches the runner.
    const unfit = advisoryRewriteFailure(text);
    if (unfit) return notSent(`REFUSED after the open, nothing sent: the seal holds no rewrite this relay writes — ${unfit}`);
    const sent = advisoryRewriteOf(text);
    const fields = ADVISORY_REWRITE_FIELDS.filter((k) => sent[k] !== undefined);
    const noteBytes = Buffer.byteLength(text, 'utf8');
    // The mask — the runner's net behind the first, that nothing below prints the text — every line of each field,
    // sparing what the notice's fixed words print (`advisoryNoteMaskValues`), so the runner never stars the one line
    // the seat confirms from. The digest it will carry is the stored text's, known only after the read-back.
    const notice = annotationCommand({ action: index, op: 'advisory_rewrite', noteBytes, noteDigest: '' });
    for (const value of advisoryNoteMaskValues(fields.map((k) => sent[k]).join('\n'), notice)) mask(value);
    // 5. The concurrency read, immediately before the PATCH: the platform offers no conditional write on it.
    const second = await fenced('its second read, just before the write');
    if (second.fail) return notSent(second.fail);
    for (const read of [advisorySummaryOf, advisoryDescriptionOf]) {
      const was = read(first.read.json);
      const now = read(second.read.json);
      if (now !== was) {
        return notSent(`REFUSED, nothing sent: ${ghsaId}'s ${read === advisorySummaryOf ? 'summary' : 'description'} changed between the relay's two reads (${Buffer.byteLength(was, 'utf8')} → ${Buffer.byteLength(now, 'utf8')} bytes) — another write is at work; re-send the rewrite, which reads it afresh`);
      }
    }
    // 6. ONE PATCH of the fields sealed, and nothing else.
    const body = Object.fromEntries(fields.map((k) => [k, sent[k]]));
    const before = second.read.json;
    const r = await rest(api, req.path, { method: 'PATCH', body }, t);
    if (r.status === 0) return { ok: false, status: ADVISORY_READ_UNREACHED_STATUS, call, why: `UNCONFIRMED: the PATCH's call threw before any answer — ${ADVISORY_REWRITE_NOT_RESENT}`, note: null };
    if (!(r.status >= 200 && r.status < 300)) return { ok: false, status: r.status, call, why: `HTTP ${r.status}${advisoryPlatformText(r.detail)}; ${ADVISORY_ACCESS_REMEDY}`, note: null };
    // 7. The read-back: the PATCH's answer, then a GET after it — each field sent byte for byte, the other as read.
    const answered = advisoryRewriteReadBack({ ghsaId, sent: body, before, answer: r, read: 'the PATCH answer' });
    if (!answered.ok) return { ok: false, status: r.status, call, why: `NOT STORED as sent: ${answered.why} — ${ADVISORY_REWRITE_NOT_RESENT}`, note: null };
    const after = await rest(api, req.path, {}, t);
    const stored = advisoryRewriteReadBack({ ghsaId, sent: body, before, answer: after, read: 'the GET after the PATCH' });
    if (!stored.ok) return { ok: false, status: r.status, call, why: `${stored.why} — ${ADVISORY_REWRITE_NOT_RESENT}`, note: null };
    // The digest is the STORED text's, so the seat's match is a read-back of what the advisory holds.
    const noteDigest = advisoryRewriteStoredDigest({ digestKey, json: after.json, fields });
    const result = advisoryRewriteLandedText({
      ghsaId,
      state: after.json.state,
      fields: fields.map((k) => ({ key: k, beforeBytes: Buffer.byteLength(k === 'summary' ? advisorySummaryOf(before) : advisoryDescriptionOf(before), 'utf8'), afterBytes: Buffer.byteLength(body[k], 'utf8') })),
      digest: noteDigest,
    });
    return { ok: true, status: r.status, call, result, why: '', note: { action: index, op: 'advisory_rewrite', noteBytes, noteDigest } };
  } finally {
    digestKey.fill(0);
  }
}

/** The one thing a seat needs from an answer: the id / number / url of what was written — or that a bodiless 204 accepted it. */
export function resultOf(req, json, status = null) {
  if (status === 204 && (json === null || json === undefined)) return 'accepted (HTTP 204, no body)';
  if (req.graphql) {
    const moved = json?.data?.[req.graphql.mutation]?.issue;
    if (moved) return [`#${moved.number}`, moved.url, moved.repository?.nameWithOwner ? `(now on ${moved.repository.nameWithOwner})` : ''].filter(Boolean).join(' ');
    const pr = json?.data?.[req.graphql.mutation]?.pullRequest;
    if (!pr) return 'ok';
    return pullStateText(pr);
  }
  // The labels leg's row prints the labels as the platform lists them (header); a plain labels_add is counted.
  if (Array.isArray(json)) return Array.isArray(req.labelled) ? `${json.length} label(s) now on the pull · labels ${labelNames(json).join(', ') || 'none'}` : `${json.length} label(s) now on the issue`;
  if (!json || typeof json !== 'object') return 'ok';
  const bits = [];
  if (Number.isInteger(json.number)) bits.push(`#${json.number}`);
  else if (Number.isInteger(json.id)) bits.push(`id ${json.id}`);
  if (typeof json.html_url === 'string') bits.push(json.html_url);
  // An `issue_patch` that set the type prints it as the platform names it.
  if (typeof req.typed === 'string') bits.push(`· type ${json.type?.name ?? 'none'}`);
  // The assignees leg's row prints the assignees as the platform lists them (header).
  if (Array.isArray(req.assigned)) bits.push(`· assignees ${assigneeLogins(json).join(', ') || 'none'}`);
  // The governed-review request's row prints the pull's pending requests as the platform lists them (header).
  if (Array.isArray(req.requested)) bits.push(`· review requested from ${reviewerLogins(json).join(', ') || 'none'}`);
  return bits.join(' ') || 'ok';
}

/**
 * Where each annotated op's ANSWER carries the number and url of the card it
 * created or moved — keyed exactly as `ANNOTATED_OPS` (the self-test pins it).
 * ⛔ Never the request: an annotation reports what the platform answered.
 */
export const ANNOTATION_ANSWERS = Object.freeze({
  issue_create: (req, json) => ({ number: json?.number, url: json?.html_url }),
  transfer: (req, json) => {
    const moved = json?.data?.[req?.graphql?.mutation]?.issue;
    return { number: moved?.number, url: moved?.url };
  },
});

/** A workflow command's data, escaped as actions/toolkit `command.ts` `escapeData` does. */
export function escapeCommandData(s) {
  return String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** A workflow command's property value, escaped as actions/toolkit `command.ts` `escapeProperty` does. */
export function escapeCommandProperty(s) {
  return escapeCommandData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

/**
 * The annotation one landed request earns: `{ note }` — `{ action, op,
 * number, url, repo }`, exactly what `parseRelayAnnotation` reads back from
 * its message — or `{ note: null, why }`: `why` is empty for an op that is not
 * annotated, and names the reason for one whose answer cannot be reported
 * (no number and url, a url the reader would not parse as this number, or one
 * naming another repository than the op lands the card on). Pure.
 */
export function annotationFor({ action, op, req, json, payload, landed = null }) {
  // A filed report names its id — the confirmation's, read from the answer in its shape — and nothing else (header);
  // so does a landed publish, the one `advisory_state` landing annotated: the id is public once published.
  if (ADVISORY_ANNOTATED_OPS.includes(op) || (op === ADVISORY_PUBLISH_OP && req?.advisoryState?.to === ADVISORY_PUBLISHED_STATE)) {
    const ghsaId = typeof landed?.ghsaId === 'string' && GHSA_ID_SHAPE.test(landed.ghsaId) ? landed.ghsaId : null;
    if (!ghsaId) return { note: null, why: 'the answer carries no advisory id' };
    const back = parseRelayAdvisoryAnnotation(relayAdvisoryAnnotationMessage({ action, op, ghsaId }));
    if (!back || back.action !== action || back.op !== op || back.ghsaId !== ghsaId) return { note: null, why: 'the advisory id is not one the reader parses back' };
    return { note: back, why: '' };
  }
  if (!Object.hasOwn(ANNOTATION_ANSWERS, op) || !Object.hasOwn(ANNOTATED_OPS, op)) return { note: null, why: '' };
  const { number, url } = ANNOTATION_ANSWERS[op](req, json);
  if (!Number.isInteger(number) || number < 1 || typeof url !== 'string' || url === '') return { note: null, why: 'the answer carries no number and url' };
  const back = parseRelayAnnotation(relayAnnotationMessage({ action, op, number, url }));
  if (!back || back.action !== action || back.op !== op || back.number !== number || back.url !== url) return { note: null, why: `the answer's url ${url} is not one the reader parses as #${number}` };
  const lands = String(ANNOTATED_OPS[op].lands(payload?.actions?.[action - 1], payload?.repo) ?? '');
  if (back.repo.toLowerCase() !== lands.toLowerCase()) return { note: null, why: `the answer's url names ${back.repo}, not ${lands || 'the repository the op lands on'}` };
  return { note: back, why: '' };
}

/**
 * The workflow command that hides one line of an opened note from the rest of this job's log (header: "The note"). The
 * runner registers the value and never echoes the command (`AddMaskCommandExtension.OmitEcho`). Pure.
 */
export function maskCommand(value) {
  return `::add-mask::${escapeCommandData(value)}`;
}
/** The CLI's mask: the command on stdout, where the runner reads workflow commands — ⛔ never into the transcript. */
const maskLine = (value) => console.log(maskCommand(value));

/** The workflow command that turns a note into a `notice` annotation on this job's check run. Pure. */
export function annotationCommand(note) {
  // A read's part carries its sealed chunk and nothing else (header: "The read"); a note its byte count and keyed digest
  // (header: "The note"); a filed advisory its id; a card its number.
  const message =
    typeof note.sealed === 'string'
      ? relayAdvisoryReadAnnotationMessage(note)
      : typeof note.noteDigest === 'string'
        ? relayAdvisoryNoteAnnotationMessage(note)
        : typeof note.ghsaId === 'string'
          ? relayAdvisoryAnnotationMessage(note)
          : relayAnnotationMessage(note);
  return `::notice title=${escapeCommandProperty(`${RELAY_ANNOTATION_PREFIX} ${note.op}`)}::${escapeCommandData(message)}`;
}

/** The line a batched stroke's transcript and summary carry: rule ⑤ on the runner, said out loud. Pure. */
export function batchAnnouncedText(p) {
  return (
    `rule ⑤ — ${p.creating} content-creating action(s), at or above the batch threshold of ${p.threshold}: a batch of ${p.batchWrites} ` +
    `write(s) announced on the runner, each ${fmtDuration(p.gapMs)} after the one before (${fmtDuration(p.pacingMs)} of pacing) — the pauses are the contract, not a hang`
  );
}

/** The summary table, as markdown lines. */
export function summaryText({ payload, sender, role, rows, stoppedAt = null, notAttempted = 0, refusal = null, remedy = null, reaches = null, pacing = null }) {
  const lines = [`### fleet-write \`${payload?.request_id ?? '?'}\``, ''];
  const also = Array.isArray(reaches) && reaches.length > 1 ? ` · the token also reaches ${reaches.slice(1).map((r) => `\`${r}\``).join(', ')}` : '';
  lines.push(`- sender: \`${sender ?? '?'}\`${role ? ` (${role})` : ''} · session: \`${payload?.session ?? '?'}\` · target: \`${payload?.repo ?? '?'}\`${also} · ${payload?.actions?.length ?? 0} action(s)`);
  if (pacing?.batched) lines.push(`- pacing: ${batchAnnouncedText(pacing)}`);
  if (refusal) {
    lines.push('', `⛔ ${refusal} — zero writes.`);
    return `${lines.join('\n')}\n`;
  }
  lines.push('', '| # | op | request | HTTP | result |', '|---|---|---|---|---|');
  for (const r of rows) lines.push(`| ${r.action} | \`${r.op}\` | \`${r.call}\` | ${r.status} | ${r.result} |`);
  lines.push('');
  if (stoppedAt === null) lines.push(`✓ ${rows.length} request(s) landed, every action done.`);
  else lines.push(`✗ stopped at action ${stoppedAt.action} (\`${stoppedAt.op}\`): ${stoppedAt.why}. ${notAttempted} later action(s) NOT attempted.`);
  if (remedy) lines.push('', `Remedy: ${remedy}`);
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Transport — one shape, both halves of the throttle around every write verb.
// ⛔ Nothing here throws on an HTTP status; a refusal is an observation.
// ---------------------------------------------------------------------------

/** The throttle this file calls: `write-pace.mjs`'s own, on its log file. A caller that paces a whole fleet (`fleet-write-service/pace.mjs`) hands its own in `deps.pace.pacer`. */
const FILE_PACER = Object.freeze({ announceBatch, noteResponse, paceWrite, releaseWriteLease });

async function rest(api, path, { method = 'GET', body = null, read = false } = {}, deps = {}) {
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const token = deps.token ?? '';
  const paceDeps = deps.pace ?? {};
  const pacer = paceDeps.pacer ?? FILE_PACER;
  // `read`: a GraphQL QUERY (the merge-queue read) is a POST that writes nothing — unpaced, like every GET.
  const paced = !read && isWriteMethod(method);
  if (paced) await pacer.paceWrite({ token, kind: `fleet-write ${method}` }, paceDeps);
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
    if (paced) pacer.releaseWriteLease(paceDeps.file);
    return { status: 0, json: null, detail: scrub(e?.message ?? 'fetch threw', [token]), call: `${method} ${path}` };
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
    pacer.noteResponse(
      { token, status: res.status, headers: res.headers, body: json, verdict: classifyHttp({ status: res.status, rateRemaining: rateRemaining === null ? null : Number(rateRemaining) }) },
      paceDeps,
    );
  }
  // `link` is the answer's `Link` header, read by the listing's walk alone (header: "The listing"); ⛔ never printed.
  return { status: res.status, json, detail: scrub(typeof json?.message === 'string' ? json.message : '', [token]), call: `${method} ${path}`, link: res.headers.get('link') };
}

/**
 * The node ids a GraphQL request needs, read before the mutation. Returns
 * `{ variables }`, or `{ fail: { call, status, result, why } }`; never throws.
 */
async function graphqlVariables(req, payload, api, t) {
  const g = req.graphql;
  const unread = (r, what) => ({ fail: { call: r.call, status: r.status, result: 'no node id', why: `${r.call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}: ${what} could not be read` } });
  if (g.pull !== undefined) {
    const pr = await rest(api, `/repos/${payload.repo}/pulls/${g.pull}`, {}, t);
    if (pr.status !== 200 || typeof pr.json?.node_id !== 'string') return unread(pr, "the pull's node id");
    // The front-of-queue enqueue (header) sends the head its fences judged, so a push after them is the platform's refusal.
    if (req.enqueueFront) return { variables: { id: pr.json.node_id, head: req.enqueueFront.expectedHeadSha } };
    return { variables: { id: pr.json.node_id } };
  }
  // transferIssue: the card on THIS repository — never a pull request, never one already moved — then the target.
  const issue = await rest(api, `/repos/${payload.repo}/issues/${g.issue}`, {}, t);
  if (issue.status !== 200 || typeof issue.json?.node_id !== 'string') return unread(issue, "the issue's node id");
  if (issue.json.pull_request) return { fail: { call: issue.call, status: issue.status, result: 'a pull request', why: `#${g.issue} on ${payload.repo} is a pull request — only an issue transfers` } };
  const at = repoOfIssue(issue.json);
  if (!at || at.toLowerCase() !== payload.repo.toLowerCase()) {
    const there = at ? `it answers from ${at}${Number.isInteger(issue.json.number) ? ` as #${issue.json.number}` : ''} — already transferred` : 'its repository could not be read';
    return { fail: { call: issue.call, status: issue.status, result: 'not on the source', why: `#${g.issue} no longer answers from ${payload.repo}: ${there}` } };
  }
  const target = await rest(api, `/repos/${g.target_repo}`, {}, t);
  if (target.status !== 200 || typeof target.json?.node_id !== 'string') return unread(target, `the target repository ${g.target_repo}'s node id`);
  return { variables: { issueId: issue.json.node_id, repositoryId: target.json.node_id } };
}

/**
 * A pull's file list, every page (header: "The governed-review follow-up"). Returns `{ files, pages }`, or
 * `{ fail: { status, why } }` for a page that did not answer 200 with an array, or a walk that would need
 * more than `GOVERNED_REVIEW_FILES_PAGE_CAP` pages — a truncated list is a SUBSET and can hide a governed hit,
 * so it is never read as "nothing governed". Never throws.
 */
async function readPullFiles(repo, pull, api, t) {
  const files = [];
  for (let page = 1; page <= GOVERNED_REVIEW_FILES_PAGE_CAP; page++) {
    const r = await rest(api, `/repos/${repo}/pulls/${pull}/files?per_page=${GOVERNED_REVIEW_FILES_PAGE_SIZE}&page=${page}`, {}, t);
    if (r.status !== 200 || !Array.isArray(r.json)) {
      return { fail: { status: r.status, why: `${r.call} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}: the pull's file list could not be read, so its governed tier is unknown and no review was requested — read the pull on the board and request by hand if its diff touches a Tier H surface` } };
    }
    files.push(...r.json);
    if (r.json.length < GOVERNED_REVIEW_FILES_PAGE_SIZE) return { files, pages: page };
  }
  return { fail: { status: 200, why: `the file-list walk hit its ${GOVERNED_REVIEW_FILES_PAGE_CAP}-page cap with ${files.length} file(s) collected and more pending — a truncated list is a SUBSET that can hide a governed hit, so no review was requested; read the pull on the board and request by hand` } };
}

/**
 * The governed-review follow-up for ONE landed `governedReview` action (header): the reads, the plan, the writes
 * — one row per verdict and per write pushed onto `rows`. Returns `{ ok: true }` or `{ fail: why }`, the sentence
 * the caller records as the action's failure. Never throws on a status.
 */
async function requestGovernedReview({ index, op, pull, payload, api, t, log, rows, git = null, approvers = GOVERNED_APPROVERS }) {
  const repo = payload.repo;
  const token = t.token ?? '';
  const FILES = `GET /repos/${repo}/pulls/${pull}/files`;
  const failed = (call, status, why) => {
    const clean = scrub(why, [token]);
    rows.push({ action: index, op, call, status, result: `FAILED: ${clean}` });
    return { fail: clean };
  };
  const read = await readPullFiles(repo, pull, api, t);
  if (read.fail) return failed(FILES, read.fail.status, read.fail.why);
  const { paths, renames } = pullPathsFrom(read.files);
  let plan = governedReviewPlan({ approvers, paths, repo });
  const renamed = renames.length ? ` (${renames.length} rename(s): the old path counts too)` : '';
  if (plan.tier !== GOVERNED_TIER_H) {
    const text = governedReviewText(plan, { approvers, repo, files: read.files.length });
    rows.push({ action: index, op, call: FILES, status: 200, result: text });
    log(`  · action ${index} ${op}: ${text}${renamed}`);
    return { ok: true };
  }
  const pr = await rest(api, `/repos/${repo}/pulls/${pull}`, {}, t);
  if (pr.status !== 200 || !pr.json || typeof pr.json !== 'object') {
    return failed(pr.call, pr.status, `${pr.call} -> HTTP ${pr.status}${pr.detail ? ` (${pr.detail})` : ''}: the pull could not be re-read, so who is already requested, assigned or its author is unknown and no review was requested — its diff hits a Tier H surface; read it on the board and request by hand`);
  }
  // The `workflows` split (header): read only when every governed hit is that row in its split.repos; a reading
  // that says S sends nothing, and every other outcome — unread, H, not readable here — requests as the path-only plan.
  const readable = workflowSplitReadable(plan);
  let reading = null;
  let readingWords = readable.why ? ` · workflow split not read: ${readable.why}` : '';
  if (readable.read) {
    reading = await workflowReadingFor({ repo, paths, pr: pr.json, api, t, git });
    readingWords = scrub(workflowReadingText(reading), [token]);
    plan = governedReviewPlan({ approvers, paths, repo, workflowDiff: reading });
    if (plan.tier !== GOVERNED_TIER_H) {
      const text = `${governedReviewText(plan, { approvers, repo, files: read.files.length })}${readingWords}`;
      rows.push({ action: index, op, call: FILES, status: 200, result: text });
      log(`  · action ${index} ${op}: ${text}${renamed}`);
      return { ok: true };
    }
  }
  // The low-risk skills arm (header): read only when every governed hit is a catalog row carrying it in this
  // repository; a reading the arm holds to every condition sends nothing, and every other outcome — a condition
  // broken, a reading not made, not readable here — requests as the path-only plan.
  const armReadable = lowRiskArmReadable(plan);
  let lowRisk = null;
  if (armReadable.why) readingWords += ` · low-risk skills arm not read: ${armReadable.why}`;
  if (armReadable.read) {
    lowRisk = await lowRiskReadingFor({ repo, pull, paths, files: read.files, pr: pr.json, api, t, git });
    plan = governedReviewPlan({ approvers, paths, repo, workflowDiff: reading, lowRisk });
    readingWords += scrub(lowRiskReadingText(plan), [token]);
    if (plan.tier !== GOVERNED_TIER_H) {
      const text = `${governedReviewText(plan, { approvers, repo, files: read.files.length })}${readingWords}`;
      rows.push({ action: index, op, call: FILES, status: 200, result: text });
      log(`  · action ${index} ${op}: ${text}${renamed}`);
      return { ok: true };
    }
  }
  // The `.claude/**` declaration split (header): read only when every governed hit is that row in its ruleChange.repos
  // and no settings or hooks path decided it; a body declaring a seat value over a record that verifies it sends
  // nothing, and every other outcome — `yes`, no line, a record that does not verify, unread — requests as before.
  const splitReadable = ruleChangeReadable(plan);
  if (splitReadable.why) readingWords += ` · \`.claude/**\` declaration split not read: ${splitReadable.why}`;
  if (splitReadable.read) {
    lowRisk = await ruleChangeReadingFor({ repo, pull, paths, pr: pr.json, api, t });
    plan = governedReviewPlan({ approvers, paths, repo, workflowDiff: reading, lowRisk });
    readingWords += scrub(ruleChangeReadingText(plan), [token]);
    if (plan.tier !== GOVERNED_TIER_H) {
      const text = `${governedReviewText(plan, { approvers, repo, files: read.files.length })}${readingWords}`;
      rows.push({ action: index, op, call: FILES, status: 200, result: text });
      log(`  · action ${index} ${op}: ${text}${renamed}`);
      return { ok: true };
    }
  }
  const reviews = await rest(api, `/repos/${repo}/pulls/${pull}/reviews?per_page=100`, {}, t);
  if (reviews.status !== 200 || !Array.isArray(reviews.json)) {
    return failed(`GET /repos/${repo}/pulls/${pull}/reviews`, reviews.status, `${reviews.call} -> HTTP ${reviews.status}${reviews.detail ? ` (${reviews.detail})` : ''}: the pull's reviews could not be read, so who has already reviewed is unknown and no review was requested — its diff hits a Tier H surface; read it on the board and request by hand`);
  }
  plan = governedReviewPlan({ approvers, paths, repo, author: pr.json.user?.login ?? null, requested: reviewerLogins(pr.json), assigned: assigneeLogins(pr.json), reviewed: reviewedLogins(reviews.json), workflowDiff: reading, lowRisk });
  const verdict = `${governedReviewText(plan, { approvers, repo, files: read.files.length })}${readingWords}`;
  rows.push({ action: index, op, call: FILES, status: 200, result: verdict });
  log(`  · action ${index} ${op}: ${verdict}${renamed}`);
  for (const req of governedReviewRequests(repo, pull, { reviewers: plan.toRequest, assignees: plan.toAssign })) {
    const r = await rest(api, req.path, { method: req.verb, body: req.body }, t);
    const landed = requestLanded(req, r);
    if (!landed.ok) return failed(r.call, r.status, landed.why);
    const result = scrub(resultOf(req, r.json, r.status), [token]);
    rows.push({ action: index, op, call: r.call, status: r.status, result });
    log(`  ✓ action ${index} ${op}: ${r.call} -> HTTP ${r.status} · ${result}`);
  }
  return { ok: true };
}

/**
 * The run. Returns `{ exit, rows, summary, lines, annotations }` — `annotations`
 * the notes this run emitted, in order; never throws on a status.
 *
 * @param {{ payload: unknown, sender: string, token: string, api?: string }} input
 * @param {{ fetch?: Function, pace?: object, log?: Function, git?: Function, approvers?: readonly string[] }} [deps] — `git`
 *   the checkout seam the governed-review follow-up reads the `workflows` split through (`checkoutGit`; absent = no
 *   checkout, fail closed); `approvers` the account list that follow-up plans against, `GOVERNED_APPROVERS` when
 *   absent — a self-test seam only, so the two-account union and the author-identity branch stay exercised while the
 *   live set holds one account (2026-11-17: 「hotlong 从批准账户中去掉，只保留 os-zhuang」)
 */
export async function executeFleetWrite({ payload: raw, sender, token, api = DEFAULT_API } = {}, deps = {}) {
  const lines = [];
  const log = (line) => {
    lines.push(line);
    (deps.log ?? ((l) => console.log(l)))(line);
  };
  const t = { fetch: deps.fetch, token, pace: deps.pace };
  const ub = { sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), now: deps.now ?? (() => Date.now()), ...(deps.updateBranch ?? {}) };
  const rr = { sleep: ub.sleep, now: ub.now, ...(deps.rerunFailed ?? {}) };
  const si = { sleep: ub.sleep, now: ub.now, ...(deps.subIssue ?? {}) };
  const ef = { sleep: ub.sleep, now: ub.now, ...(deps.enqueueFront ?? {}) };
  const dq = { sleep: ub.sleep, now: ub.now, ...(deps.dequeue ?? {}) };
  const vr = { sleep: ub.sleep, now: ub.now, ...(deps.versionPrRuns ?? {}) };

  const judged = validatePayload(raw);
  if (!judged.ok) {
    log(refusalText(judged.errors));
    return { exit: EXIT_REFUSED, rows: [], summary: summaryText({ payload: raw && typeof raw === 'object' ? raw : null, sender, rows: [], refusal: `payload refused (${judged.errors.length} problem(s))` }), lines };
  }
  const payload = judged.payload;
  // Rule ⑤ on the runner (header): a stroke whose batch pacing the job cannot hold is refused before any request.
  const pacing = strokePacing(payload);
  if (!pacing.fits) {
    log(refusalText([strokeBudgetRefusal(pacing)]));
    return { exit: EXIT_REFUSED, rows: [], summary: summaryText({ payload, sender, rows: [], refusal: `the stroke's rule ⑤ pacing (${fmtDuration(pacing.pacingMs)}) is over the relay job's budget (${fmtDuration(pacing.budgetMs)})` }), lines, pacing };
  }
  if (!token) {
    log('fleet-write/execute: PREREQUISITE NOT MET — no GITHUB_TOKEN in the environment (the workflow passes the minted App token through it). ⛔ zero writes.');
    return { exit: EXIT_PREREQUISITE, rows: [], summary: summaryText({ payload, sender, rows: [], refusal: 'no token' }), lines };
  }
  if (typeof sender !== 'string' || !sender.trim()) {
    log(`fleet-write/execute: PREREQUISITE NOT MET — no ${SENDER_ENV} (the workflow passes github.event.sender.login through it). ⛔ zero writes.`);
    return { exit: EXIT_PREREQUISITE, rows: [], summary: summaryText({ payload, sender, rows: [], refusal: 'no sender' }), lines };
  }

  // ── the sender gate — on EVERY repository the token reaches ───────────────
  const reaches = tokenRepositoriesOf(payload);
  const roles = [];
  for (const repo of reaches) {
    const permPath = `/repos/${repo}/collaborators/${encodeURIComponent(sender)}/permission`;
    const perm = await rest(api, permPath, {}, t);
    const gate = senderVerdict(perm);
    if (gate.verdict === 'prerequisite') {
      log(`fleet-write/execute: PREREQUISITE NOT MET — ${perm.call} -> HTTP ${perm.status}${perm.detail ? ` (${perm.detail})` : ''}; the sender's permission on ${repo} could not be read. ⛔ zero writes.`);
      return { exit: EXIT_PREREQUISITE, rows: [], summary: summaryText({ payload, sender, rows: [], reaches, refusal: `the permission read on ${repo} answered HTTP ${perm.status}` }), lines };
    }
    if (gate.verdict === 'refused') {
      log(`fleet-write/execute: SENDER REFUSED — \`${sender}\` is ${gate.role} on ${repo}; the relay writes only for a sender with write, maintain or admin on every repository the stroke reaches. ⛔ zero writes.`);
      return { exit: EXIT_SENDER_REFUSED, rows: [], summary: summaryText({ payload, sender, role: gate.role, rows: [], reaches, refusal: `sender \`${sender}\` is ${gate.role} on ${repo === payload.repo ? 'the target' : repo}` }), lines };
    }
    roles.push({ repo, role: gate.role });
  }
  const role = roles.length === 1 ? roles[0].role : roles.map((r) => `${r.role} on ${r.repo}`).join(', ');
  log(`fleet-write/execute: request ${payload.request_id} · sender ${sender} (${role}) · session ${payload.session} · target ${payload.repo}${reaches.length > 1 ? ` · the token also reaches ${reaches.slice(1).join(', ')}` : ''} · ${payload.actions.length} action(s)`);

  // ── rule ⑤ on the runner — announced before the first write (header) ──────
  if (pacing.batched) {
    const pace = t.pace ?? {};
    try {
      (pace.pacer ?? FILE_PACER).announceBatch({ token, count: pacing.batchWrites, kind: BATCH_KIND }, pace);
    } catch (e) {
      // Unpaced is the state the throttle exists to prevent: refused before the first write, as `paceWrite` refuses an unrecordable one.
      log(scrub(unrecordableText(pace.file ?? paceFilePath(pace.env ?? process.env, pace.home), e), [token]));
      return { exit: EXIT_WRITE_PACE_REFUSED, rows: [], summary: summaryText({ payload, sender, role, rows: [], reaches, refusal: 'the rule ⑤ batch could not be recorded in the pace log' }), lines, role, pacing };
    }
    log(`fleet-write/execute: ${batchAnnouncedText(pacing)}.`);
  }

  // ── the actions, in order ─────────────────────────────────────────────────
  const rows = [];
  const annotations = [];
  let stoppedAt = null;
  for (let i = 0; i < payload.actions.length && stoppedAt === null; i++) {
    const action = payload.actions[i];
    const requests = OPS[action.op].requests(action, payload.repo);
    let opener = null;
    for (const spelled of requests) {
      // A leg that reads an earlier answer (header) is filled from the action's FIRST answer — the create's — or NOT SENT.
      const filled = spelled.fromAnswer === undefined ? { req: spelled } : fillFromAnswer(spelled, opener);
      if (filled.fail) {
        const why = scrub(filled.fail, [token]);
        rows.push({ action: i + 1, op: action.op, call: `${spelled.verb} ${spelled.path}`, status: 'not sent', result: `FAILED: ${why}` });
        stoppedAt = { action: i + 1, op: action.op, why };
        log(`  ✗ action ${i + 1} ${action.op}: ${why}`);
        break;
      }
      const req = filled.req;
      // The dequeue (header): its fences, its ONE audit comment, the mutation and the queue read back — one action.
      if (req.dequeue) {
        const out = await dequeueAction(req, { payload, api, t, ...dq });
        rows.push({ action: i + 1, op: action.op, call: out.call, status: out.status, result: out.ok ? scrub(out.result, [token]) : `FAILED: ${scrub(out.why, [token])}` });
        if (!out.ok) {
          stoppedAt = { action: i + 1, op: action.op, why: scrub(out.why, [token]) };
          log(`  ✗ action ${i + 1} ${action.op}: ${out.call} -> ${stoppedAt.why}`);
          break;
        }
        log(`  ✓ action ${i + 1} ${action.op}: ${out.call} -> HTTP ${out.status} · ${rows[rows.length - 1].result}`);
        continue;
      }
      // The Version Packages runs approval (header): `version-pr-runs.mjs`'s fences on the pull and each run, one POST
      // per fenced run and the read-back — one action, on this file's paced transport.
      if (req.versionPrRuns) {
        const out = await versionPrRunsAction(req, { payload, get: (path) => rest(api, path, {}, t), post: (path) => rest(api, path, { method: req.verb }, t), ...vr });
        rows.push({ action: i + 1, op: action.op, call: out.call, status: out.status, result: out.ok ? scrub(out.result, [token]) : `FAILED: ${scrub(out.why, [token])}` });
        if (!out.ok) {
          stoppedAt = { action: i + 1, op: action.op, why: scrub(out.why, [token]) };
          log(`  ✗ action ${i + 1} ${action.op}: ${out.call} -> ${stoppedAt.why}`);
          break;
        }
        log(`  ✓ action ${i + 1} ${action.op}: ${out.call} -> HTTP ${out.status} · ${rows[rows.length - 1].result}`);
        continue;
      }
      // The failed-jobs re-run and the mailbox branch delete (header): their fences, judged HERE on the reads before the write — refused, NOT SENT.
      const pre = req.rerunFailed
        ? await rerunFailedPreflight(req, payload, api, t)
        : req.enqueueFront
          ? await enqueueFrontPreflight(req, payload, api, t)
          : req.mailboxBranch
            ? await mailboxBranchPreflight(req, payload, api, t)
            : null;
      if (pre?.fail) {
        const why = scrub(pre.fail, [token]);
        rows.push({ action: i + 1, op: action.op, call: `${req.verb} ${req.path}`, status: 'not sent', result: `FAILED: ${why}` });
        stoppedAt = { action: i + 1, op: action.op, why };
        log(`  ✗ action ${i + 1} ${action.op}: ${why}`);
        break;
      }
      // The hierarchy link (header): its fences on the two cards, judged HERE on the reads before the write — refused, NOT SENT.
      const sub = req.subIssue ? await subIssuePreflight(req, payload, api, t) : null;
      if (sub?.fail) {
        const why = scrub(sub.fail, [token]);
        rows.push({ action: i + 1, op: action.op, call: `${req.verb} ${req.path}`, status: 'not sent', result: `FAILED: ${why}` });
        stoppedAt = { action: i + 1, op: action.op, why };
        log(`  ✗ action ${i + 1} ${action.op}: ${why}`);
        break;
      }
      if (sub?.already) {
        // The measured no-op: the child already answers to this parent, so nothing is sent — landed only on the list's read-back.
        const noop = await confirmSubIssue(req, null, sub, payload, api, t, si);
        const call = `${req.verb} ${req.path}`;
        rows.push({ action: i + 1, op: action.op, call, status: 'not sent', result: noop.ok ? scrub(noop.result, [token]) : `FAILED: ${scrub(noop.why, [token])}` });
        if (!noop.ok) {
          stoppedAt = { action: i + 1, op: action.op, why: scrub(noop.why, [token]) };
          log(`  ✗ action ${i + 1} ${action.op}: ${call} -> ${stoppedAt.why}`);
          break;
        }
        log(`  ✓ action ${i + 1} ${action.op}: ${call} -> not sent · ${rows[rows.length - 1].result}`);
        continue;
      }
      // The read (header): its GET fenced, its answer sealed to the seat's key and emitted as notice parts — nothing else
      // of it printed, the id included: its row's call is the path with the id left out.
      if (req.advisoryRead) {
        const call = advisoryReadCall(payload.repo);
        const read = await advisoryReadAction(req, { payload, index: i + 1, api, t, ...(deps.advisoryRead ?? {}) });
        rows.push({ action: i + 1, op: action.op, call, status: read.status, result: read.ok ? scrub(read.result, [token]) : `FAILED: ${scrub(read.why, [token])}` });
        if (!read.ok) {
          stoppedAt = { action: i + 1, op: action.op, why: scrub(read.why, [token]) };
          log(`  ✗ action ${i + 1} ${action.op}: ${call} -> ${stoppedAt.why}`);
          break;
        }
        log(`  ✓ action ${i + 1} ${action.op}: ${call} -> HTTP ${read.status} · ${rows[rows.length - 1].result}`);
        for (const note of read.notes) {
          annotations.push(note);
          log(annotationCommand(note));
        }
        continue;
      }
      // The listing (header): its gate, its walks, its projection, pad and seal — and nothing of it printed, not even a count.
      if (req.advisoryList) {
        const call = advisoryListCall(payload.repo);
        const listed = await advisoryListAction(req, { payload, index: i + 1, api, t, ...(deps.advisoryList ?? {}) });
        rows.push({ action: i + 1, op: action.op, call, status: listed.status, result: listed.ok ? scrub(listed.result, [token]) : `FAILED: ${scrub(listed.why, [token])}` });
        if (!listed.ok) {
          stoppedAt = { action: i + 1, op: action.op, why: scrub(listed.why, [token]) };
          log(`  ✗ action ${i + 1} ${action.op}: ${call} -> ${stoppedAt.why}`);
          break;
        }
        log(`  ✓ action ${i + 1} ${action.op}: ${call} -> HTTP ${listed.status} · ${rows[rows.length - 1].result}`);
        for (const note of listed.notes) {
          annotations.push(note);
          log(annotationCommand(note));
        }
        continue;
      }
      // The Dependabot alerts listing (header): `dependabot.mjs`'s gate, walk, projection, pad and seal on this file's
      // transport — and nothing of it printed, not even a count.
      if (req.dependabotList) {
        const call = dependabotListCall(payload.repo);
        const listed = await dependabotListAction(req, { payload, index: i + 1, api, t, rest, ...(deps.dependabotList ?? {}) });
        rows.push({ action: i + 1, op: action.op, call, status: listed.status, result: listed.ok ? scrub(listed.result, [token]) : `FAILED: ${scrub(listed.why, [token])}` });
        if (!listed.ok) {
          stoppedAt = { action: i + 1, op: action.op, why: scrub(listed.why, [token]) };
          log(`  ✗ action ${i + 1} ${action.op}: ${call} -> ${stoppedAt.why}`);
          break;
        }
        log(`  ✓ action ${i + 1} ${action.op}: ${call} -> HTTP ${listed.status} · ${rows[rows.length - 1].result}`);
        for (const note of listed.notes) {
          annotations.push(note);
          log(annotationCommand(note));
        }
        continue;
      }
      // The note (header): the key, two fenced reads, the open and the mask, ONE PATCH and its byte read-back — nothing of
      // the note or the description printed; its notice names the action, the section's byte count and a keyed digest.
      if (req.advisoryNote) {
        const noted = await advisoryNoteAction(req, { payload, index: i + 1, api, t, privateKey: deps.advisoryNoteKey ?? '', mask: deps.mask ?? maskLine, ...(deps.advisoryNote ?? {}) });
        rows.push({ action: i + 1, op: action.op, call: noted.call, status: noted.status, result: noted.ok ? scrub(noted.result, [token]) : `FAILED: ${scrub(noted.why, [token])}` });
        if (!noted.ok) {
          stoppedAt = { action: i + 1, op: action.op, why: scrub(noted.why, [token]) };
          log(`  ✗ action ${i + 1} ${action.op}: ${noted.call} -> ${stoppedAt.why}`);
          break;
        }
        log(`  ✓ action ${i + 1} ${action.op}: ${noted.call} -> HTTP ${noted.status} · ${rows[rows.length - 1].result}`);
        annotations.push(noted.note);
        log(annotationCommand(noted.note));
        continue;
      }
      // The rewrite (header): the note's door — the key, two fenced reads, the open and the mask, ONE PATCH of the
      // fields sealed and their byte read-back; its notice names the action, the sealed text's byte count and the keyed
      // digest of what the advisory stores.
      if (req.advisoryRewrite) {
        const rewritten = await advisoryRewriteAction(req, { payload, index: i + 1, api, t, privateKey: deps.advisoryNoteKey ?? '', mask: deps.mask ?? maskLine, ...(deps.advisoryNote ?? {}) });
        rows.push({ action: i + 1, op: action.op, call: rewritten.call, status: rewritten.status, result: rewritten.ok ? scrub(rewritten.result, [token]) : `FAILED: ${scrub(rewritten.why, [token])}` });
        if (!rewritten.ok) {
          stoppedAt = { action: i + 1, op: action.op, why: scrub(rewritten.why, [token]) };
          log(`  ✗ action ${i + 1} ${action.op}: ${rewritten.call} -> ${stoppedAt.why}`);
          break;
        }
        log(`  ✓ action ${i + 1} ${action.op}: ${rewritten.call} -> HTTP ${rewritten.status} · ${rows[rows.length - 1].result}`);
        annotations.push(rewritten.note);
        log(annotationCommand(rewritten.note));
        continue;
      }
      // The advisory PATCHes (header): the advisory's fences, judged HERE on its own GET before the PATCH — refused, NOT SENT.
      const adv = req.advisoryCollaborators || req.advisoryVersions || req.advisoryState || req.advisorySeverity ? await advisoryPreflight(req, payload, api, t) : null;
      if (adv?.fail) {
        const why = scrub(adv.fail, [token]);
        rows.push({ action: i + 1, op: action.op, call: `${req.verb} ${req.path}`, status: 'not sent', result: `FAILED: ${why}` });
        stoppedAt = { action: i + 1, op: action.op, why };
        log(`  ✗ action ${i + 1} ${action.op}: ${why}`);
        break;
      }
      if (adv?.plan && adv.plan.missing.length === 0) {
        // The no-op: every login asked for is already a collaborator, so nothing is sent.
        const call = `${req.verb} ${req.path}`;
        rows.push({ action: i + 1, op: action.op, call, status: 'not sent', result: scrub(advisoryLandedText({ ghsaId: req.advisoryCollaborators.ghsaId, state: adv.state, logins: adv.plan.existing, noop: true }), [token]) });
        log(`  ✓ action ${i + 1} ${action.op}: ${call} -> not sent · ${rows[rows.length - 1].result}`);
        continue;
      }
      // The body is the child's id from its own answer, the advisory's merged login list or the one state asked for —
      // the op table spells none of the three — or, for the versions and the severity, the table's own body, sent after the fences.
      let body = sub ? { sub_issue_id: sub.childId } : adv?.plan ? { collaborating_users: adv.plan.merged } : adv && req.advisoryState ? { state: req.advisoryState.to } : (req.body ?? null);
      if (req.graphql) {
        const resolved = await graphqlVariables(req, payload, api, t);
        if (resolved.fail) {
          const why = scrub(resolved.fail.why, [token]);
          rows.push({ action: i + 1, op: action.op, call: resolved.fail.call, status: resolved.fail.status, result: resolved.fail.result });
          stoppedAt = { action: i + 1, op: action.op, why };
          log(`  ✗ action ${i + 1} ${action.op}: ${why}`);
          break;
        }
        body = { query: req.graphql.query, variables: resolved.variables };
      }
      // The GraphQL leg is spelled with its literal verb: every mutation is a POST to one path.
      const r = req.graphql ? await rest(api, '/graphql', { method: 'POST', body }, t) : await rest(api, req.path, { method: req.verb, body }, t);
      if (opener === null) opener = r;
      // The base sync is confirmed by MEASURE (header): the head polled off the expected sha, or a 422 judged by the compare.
      // The failed-jobs re-run is confirmed by reading the run back (header): attempt 2, its failed jobs queued or in progress.
      // The hierarchy link is confirmed by reading the parent's list back (header): the child's id listed, or no longer.
      // The advisory rows are confirmed by their own answer (header): an id, every login sent, the state asked for — never by resultOf.
      // The mailbox branch delete is confirmed by reading the ref back (header): absent, or it is FAILED.
      const landed = req.updateBranch
        ? await confirmUpdateBranch(req, r, payload, api, t, ub)
        : req.rerunFailed
          ? await confirmRerunFailed(req, r, pre, payload, api, t, rr)
          : req.enqueueFront
            ? await confirmEnqueueFront(req, r, pre, payload, api, t, ef)
            : req.mailboxBranch
              ? await confirmMailboxBranch(req, r, payload, api, t)
              : sub
                ? await confirmSubIssue(req, r, sub, payload, api, t, si)
                : adv || req.advisoryReport || req.advisoryCreate
                  ? confirmAdvisory(req, r, adv)
                  : requestLanded(req, r);
      const call = req.graphql ? `POST /graphql ${req.graphql.mutation}` : r.call;
      rows.push({ action: i + 1, op: action.op, call, status: r.status, result: landed.ok ? (landed.idempotent ? 'already absent (idempotent)' : scrub(landed.result ?? resultOf(req, r.json, r.status), [token])) : `FAILED: ${scrub(landed.why, [token])}` });
      if (!landed.ok) {
        stoppedAt = { action: i + 1, op: action.op, why: scrub(landed.why, [token]) };
        log(`  ✗ action ${i + 1} ${action.op}: ${call} -> ${stoppedAt.why}`);
        break;
      }
      log(`  ✓ action ${i + 1} ${action.op}: ${call} -> HTTP ${r.status} · ${rows[rows.length - 1].result}`);
      // A landed op that creates or moves a card reports its number where a seat CAN read it (header).
      const { note, why } = annotationFor({ action: i + 1, op: action.op, req, json: r.json, payload, landed });
      if (note) {
        annotations.push(note);
        log(annotationCommand(note));
      } else if (why) {
        log(`  ⚠ action ${i + 1} ${action.op}: no annotation — ${scrub(why, [token])}; a seat reading this run finds the card on the board instead.`);
      }
    }
    // The governed-review follow-up (header): after the row's own requests landed, at the pull the action names
    // (`pr_ready`); a row without `pull` would fall back to the opener's ANSWERED number — never one the request
    // named — and no such row carries `governedReview` today: the draft open summons nobody.
    if (stoppedAt === null && GOVERNED_REVIEW_OPS.includes(action.op)) {
      const pull = Number.isInteger(action.pull) ? action.pull : opener?.json?.number;
      let followed;
      if (!Number.isInteger(pull) || pull < 1) {
        const why = `${opener?.call ?? 'the create'} answered HTTP ${opener?.status ?? '?'} without a positive integer number, so the governed-review follow-up could not run — read the pull on the board and request by hand if its diff touches a Tier H surface`;
        rows.push({ action: i + 1, op: action.op, call: 'GET …/pulls/{number}/files', status: 'not sent', result: `FAILED: ${scrub(why, [token])}` });
        followed = { fail: why };
      } else {
        followed = await requestGovernedReview({ index: i + 1, op: action.op, pull, payload, api, t, log, rows, git: deps.git ?? null, approvers: deps.approvers ?? GOVERNED_APPROVERS });
      }
      if (followed.fail) {
        stoppedAt = { action: i + 1, op: action.op, why: scrub(followed.fail, [token]) };
        log(`  ✗ action ${i + 1} ${action.op}: ${stoppedAt.why}`);
      }
    }
  }
  const notAttempted = stoppedAt ? payload.actions.length - stoppedAt.action : 0;
  const failedAction = stoppedAt ? payload.actions[stoppedAt.action - 1] : null;
  const remedy = failedAction && OPS[failedAction.op].secondRepo ? transferRemedy(payload.repo, failedAction[OPS[failedAction.op].secondRepo]) : null;
  const summary = summaryText({ payload, sender, role, rows, stoppedAt, notAttempted, remedy, reaches, pacing });
  if (stoppedAt) log(`fleet-write/execute: ✗ stopped at action ${stoppedAt.action} (${stoppedAt.op}); ${notAttempted} later action(s) NOT attempted. The board holds what the rows above say landed.`);
  else log(`fleet-write/execute: ✓ ${rows.length} request(s) landed, every action done.`);
  if (remedy) log(`fleet-write/execute: remedy — ${remedy}`);
  return { exit: stoppedAt ? EXIT_ACTION_FAILED : EXIT_OK, rows, summary, lines, role, annotations, pacing };
}

// ---------------------------------------------------------------------------
// Self-test — offline: a fake platform, an injected throttle, no network.
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({
  'the sender gate: write, maintain and admin pass; read, triage, none and a stranger are refused with zero writes': 9,
  'the requests: every op becomes the endpoint, verb and body the table declares, with the App token': 10,
  'the run: actions in order, stop at the first failure, later actions never attempted': 6,
  'the idempotent removal: a 404 on a directed label DELETE is success': 2,
  'the GraphQL ops: the node id first, then the mutation; an errors array is a failure': 5,
  'the PR-state landing: a 200 lands only when the answer SHOWS the state the op asked for — armed or queued for auto-merge, off for its disable, ready and draft for the flips': 12,
  "the base sync: the PUT carries the expected head; a 202 is confirmed by polling the head off that sha inside the window and reading the merge commit's author; a 422 is a no-op only when the compare measures the head not behind its base; a moved head, a head still behind, an unreadable measure or an expired window is FAILED with nothing after it attempted": 10,
  "the assignees and labels legs: pr_create with assignees is the create, then ONE POST to the created pull's issue-assignees endpoint at the number the create ANSWERED — never the request; the answer must list every login sent; no assignees, no second request; an answer without a number stops the stroke with the leg not sent; with labels, ONE POST to the issue-labels endpoint at that same number — the create's, never the assignee answer's — whose answer must list every name sent": 19,
  'the summary: request, sender and role, session, target, one row per request': 5,
  'redaction: the token reaches no summary line, log line or error': 3,
  'the wiring: both halves around every write verb, on the roster': 4,
  'the CLI: the event file, environment inputs, the payload refusal, the exit ladder': 8,
  "the annotations: ONE notice per landed op that creates or moves a card — op, number and url read from the platform's answer, never the request; none for any other op, a failed request or an answer that cannot be reported; the reader's own parser reads back exactly what was emitted": 12,
  'the transfer: the sender gated on BOTH repositories, both node ids first, a pull or a moved card refused before the mutation, landing only on the target, the remedy on failure': 11,
  'the workflow_dispatch: ONE POST to the dispatch endpoint of the allowlisted file with { ref: main } under the App token, a bodiless 204 lands as accepted, a 422 or 403 is a failed action, no other actions/* request leaves, no annotation': 7,
  'the release.yml refresh: ONE POST to its dispatch endpoint carrying { ref: main, inputs: { refresh_version_pr: "true" } } under the App token, landing as accepted; force, false, absent, a string or any other input refused with ZERO requests, exit 2': 9,
  'the cloud staging deploy: ONE POST to cloud\'s deploy-staging.yml dispatch endpoint carrying { ref: main, inputs: { apps: "affected" } } after the sender gate on cloud, landing as accepted; a 422 or 403 from cloud a FAILED action; a non-default input, another ref, a file cloud does not list, or the file on the wrong repository refused with ZERO requests, exit 2': 7,
  "the batch gap on the runner: a stroke carrying DEFAULT_BATCH_THRESHOLD or more content-creating actions is announced as ONE rule ⑤ batch before its first write — on an injected clock every write through the last content-creating one leaves a full DEFAULT_BATCH_GAP_MS after the one before, and the pacing is exactly what the seat budgets; below the threshold, after the batch and on a landing stroke rule ①'s gap; a stroke the job cannot hold refused with ZERO requests; an announcement the log cannot record refused before the first write": 10,
  // 29 → 30 as the follow-up left the draft open: three pr_create NEGATIVE pins (no read, no request, no assignee) replace the create-side runs.
  // 30 → 36 with the workflows split read on the relay: the plan with a reading, a Tier S workflow pull requesting no one, an H reading,
  // six unreadable readings in one case, a mixed pull and an objectui workflow pull — every one but S requesting as the path-only plan.
  // 36 → 45 with the low-risk skills arm read on the relay: the plan with the arm (S and unread), seven H variants in one case, the
  // words, the readable gate, a Tier S skills pull requesting no one, three H readings, eight unreadable readings, a mixed pull and objectui.
  // 45 → 50 with the arm's record stage on the relay: nine H variants of the stage in one plan case, twelve in one run case (the record
  // without its line first), the record on the card thread, the recogniser seam, and the stage's cost on a pull-read H.
  // 50 → 52 with every card the pull names: five H variants of a second card in one run case, and its clean control.
  // 52 → 62 (#35612): the `.claude/**` declaration split on the plan — `none` over a verifying record plans nobody, and
  // `yes`, no line, settings/hooks, an unread, non-verifying or FAIL record, a mixed pull each plan both; the readable
  // gate, the words, four runs, and hotcrm on the `workflows` row (its plan and its run).
  "the governed-review follow-up: after pr_ready alone — a pr_create summons NOBODY and never reads the pull's files, because a human is asked only at the seat's hand-off (pr_request_reviewers after ACCEPT + a same-head PASS); after pr_ready the pull's file list is read in full, a Tier H hit requests review from every GOVERNED_APPROVERS account not already requested, assigned or reviewed — the pull's own author assigned instead, never requested; a Tier S or ungoverned diff sends nothing and says so; a workflow-only pull in split.repos is judged by the queue guard's reading, merge base → head, and requests only when it says H or cannot be read; a skills-only pull in lowRisk.repos is judged by the low-risk arm's own reading — pull, file statuses, timeline, changesets and catalog modes, then the review record's `Security-touching:` line and the card's labels — and requests only when it says H or cannot be read; an unreadable or truncated list, an unreadable pull or review list, or a refused write is a FAILED action": 62,
  // 17 → 21 with the head fence: a stale head, the embedded copy never trusted, a run naming no pull, a pull unread.
  "the run_rerun_failed: the five fences judged HERE on the run and its pull, read immediately before ONE bodiless POST — the pull's current head by its own GET, never the run's embedded copy, and a run naming no pull refused by name; each refused with the POST not sent and accepted on the measured run; a run, pull, baseline or fence that fails is zero writes; the 201 confirmed only by reading attempt 2 back with its failed jobs queued or in progress, naming their job ids; attempt 2 never seen, a failed job completed, or a job list unread is FAILED; no annotation": 21,
  "the pr_enqueue_front: the pull's own GET, its whole file list and its base's queue read immediately before ONE enqueuePullRequest mutation with jump true and the expected head — open, ready, its head, not Version Packages, no governed path, at most the human-merge line count, a queue read whole with no jumped entry; each fence refused with the mutation not sent; GraphQL errors FAILED naming the missing grant; the 200 confirmed only by reading the queue back with the pull jumped and nothing ahead; queued without the jump or behind another is FAILED, never re-sent; the queue read unpaced; no annotation": 20,
  // 9 → 12 with a carrying comment that opens with a seat signature refused, its other way, and no reader carrying nothing;
  // the other way flipped (still 12) when a signature on ANY line refused the carry, not only the first.
  "the pr_enqueue_front SIZE lift: a pull over the human-merge line is jumped only on an authorised APPROVED review on its current head, or an earlier one carried to the head by an authorised comment on the pull naming it — the reviews read only over the line, a full page or an unread list lifting nothing, a non-approver, an approval elsewhere, a comment naming another head or pull or holding a seat signature on any line refused with the mutation not sent": 14,
  // 16 → 27 with seat-asks bound to the landing seat (another seat, the relay's own audit, no trailer, the pure match),
  // the pull read back open and unmerged (merged, closed, a late read, the pure reading) and the node id from the first read;
  // 27 → 28 with the second pull read one interval later, a merge that shows only there refused;
  // 28 → 29 with a failed second pull read starting the pair over.
  "the pr_dequeue: the pull's own GET, its base's queue with each entry's merge-group rollup and, for seat-asks alone, its comments read before ONE audit comment and ONE dequeuePullRequest mutation — open, its head, not Version Packages, a queue read whole that lists it, and the cause holding on those reads (conflict: dirty; own-failure: UNMERGEABLE or a failing rollup, never an unread one; seat-asks: a relay comment signed by the landing seat its body's trailer names, under the dispatching session — another seat's comment refused); each fence refused with nothing written; no audit comment, no mutation; GraphQL errors FAILED naming the grant; the 200 confirmed only by reading the queue back without the pull and the pull still open and unmerged on two reads one interval apart, a merge or close inside the window FAILED, UNCONFIRMED after the window": 32,
  "the hierarchy link: sub_issue_add and sub_issue_remove read the parent's and the child's own answers, then the child's parent (add) or the parent's whole list (remove), immediately before ONE write whose body is the child's REST id from its own answer — never its number, never replace_parent; a pull, a transferred or unread card, a child under another parent, one the parent does not list, or a read that is neither answer is zero writes; a child already under this parent is a no-op landed on the list; the answer confirmed only when the parent's list reads the child back (or no longer does) inside the window; a refused write, a list that never settles or never reads whole is FAILED; no annotation, and the rows ride a stroke beside other ops": 20,
  "the advisory rows: advisory_report and advisory_create are ONE POST of their body each, landed on a 2xx carrying an id — a draft's reading state draft — that the row and a notice annotation name; advisory_collaborators_add, advisory_versions and advisory_state read the advisory first and send ONE PATCH — every existing login kept with the missing ones added, an all-present list a no-op, the versions entries alone, or the one state a legal transition reaches, the reopen and the publish among them — or nothing at all on a fence: an unread, other or wrong-state advisory, an illegal move, a list the versions may not replace or a publish whose versions are not set; each lands only when its answer shows the result, a publish only read back as published with the versions it was sent, and a landed publish alone is annotated with its id; ⛔ the marker in a report's or a draft's summary, description and packages and in every advisory answer's summary, description and vulnerabilities reaches no log line, row, step summary or annotation": 46,
  "the mailbox branch delete: the pull's own answer, the open pulls on its head and the ref read immediately before ONE DELETE of the ref under the App token — an open, unlabelled, other-headed or forked pull, an open pull on that head, a ref moved off the pull's head, or a read that does not answer is zero writes with every failing fence named; the DELETE lands only when the ref reads back absent, a ref already gone an idempotent landing and one still there FAILED; and mailbox-open's close stroke — comment, close, delete — leaves no branch, while a head outside claude/mailbox-* sends no DELETE": 7,
  "an issue_create's title and body on a private repository: they reach no log line, row, step summary or annotation when the stroke lands, when the platform refuses it with a message quoting either — the row keeps the status, withholds that message and prints one that quotes nothing —, when the transport fails, or when the payload is refused for an over-cap or ill-typed body — the refusal names the key and the byte count alone": 8,
  "advisory_read: ONE GET after the sender gate and nothing written; the read, advisory and sender fences judged on that answer — target-write by the maintainer's ruling, a sender off the advisory's collaborators sealed for, one without write refused before the GET, any other gate closed — then the answer sealed to the seat's key and emitted as notice parts the reader parses back, opening byte for byte for that key and read alone; a failed or unsealed seal and an over-cap answer FAILED with nothing emitted; ⛔ the marker in the summary, description and vulnerabilities, and the advisory's id, reach no log line, row, step summary or annotation, and the sealed answer alone carries no marker": 18,
  "advisory_list: the row's gate before any request, then one walk per listed state on the platform's own cursor, nothing written; a short page or a full one with no next link ends a walk; a refused, unreached or off-shape page, a next link off this API's collection, a repeated advisory, the page cap and the channel's cap each FAILED with nothing emitted; each advisory projected to five fields, the JSON padded and sealed to the seat's key as exactly ten notice parts the reader parses back and opens; ⛔ the marker, every listed id, the cursor and the count reach no log line, row, step summary or annotation, and the row reads the same whatever the count": 27,
  "dependabot_list: the row's gate before any request, then ONE walk of the open alerts on the platform's own cursor, nothing written; a short page or a full one with no next link ends the walk; a refused, unreached or off-shape page, a next link off this API's alerts collection, a repeated alert, the page cap and the channel's cap each FAILED with nothing emitted; each alert projected to ten fields, the JSON padded and sealed to the seat's key as exactly ten notice parts the reader parses back and opens; ⛔ the marker, every alert number, package, manifest path and GHSA id, the cursor and the count reach no log line, row, step summary, annotation or pace line, and the row reads the same whatever the count": 21,
  "advisory_note: the relay's key judged against the committed half before any request; the advisory's GET and its fences, the open, the section judged again and the mask (sparing the note's own notice), a second GET immediately before ONE PATCH of { description } — the text read, byte for byte, the separator and the section — then that PATCH's answer and a GET after it read back byte for byte; a key, fence, open, section, race, cap, refusal or read-back failure each FAILED with no write or no second one, and no byte of the note, the description or the key on any line, row, summary, annotation, pace line or real process's output": 25,
  "advisory_rewrite: the note's key judged first; the advisory's GET and the rewrite's fences — a published or withdrawn advisory refused, triage, draft and closed landing; the open under the rewrite's own associated data, so a note's seal never opens as one; the text judged again and masked; a second GET immediately before ONE PATCH of exactly the fields sealed, byte for byte; the read-back of each field sent and of the one not sent; ONE notice whose keyed digest is of the text the advisory stores, read back by the seat's parser; and no byte of the new text or the old on any line, row, summary, annotation or pace line": 16,
  "advisory_severity: the advisory read first and its fences judged — a published or withdrawn advisory, another advisory, an unread one and one carrying a CVSS vector refused with nothing sent; triage, draft and closed landing on ONE PATCH of exactly { severity }; the read-back landing only on an answer storing the severity sent, still unpublished, and FAILED otherwise, never re-sent; a refusal naming its cause; the validator's gate before any request; and the marker on no channel and the severity word on no row, summary or annotation": 7,
  [VERSION_PR_RUNS_EXECUTE_BATTERY.name]: VERSION_PR_RUNS_EXECUTE_BATTERY.cases,
});
// Raised 17 → 18 with the governed-review follow-up battery, 18 → 19 with the run_rerun_failed battery, 19 → 20 with the
// hierarchy link battery, 20 → 21 with the advisory rows' battery, 21 → 22 with advisory_read's, 22 → 23 with the mailbox
// branch delete's, 23 → 24 with the private-repository issue body's, 24 → 25 with advisory_list's, 25 → 26 with
// pr_enqueue_front's, 26 → 27 with the cloud staging deploy's, 27 → 28 with advisory_note's: one battery, one row;
// 28 → 30 with the jump's SIZE lift and pr_dequeue's; 30 → 31 with advisory_rewrite's; 31 → 32 with advisory_severity's;
// 32 → 33 with dependabot_list's; 33 → 34 with version_pr_runs_approve's (`version-pr-runs.mjs`).
const SELF_TEST_BATTERY_FLOOR = 34;
const SEVERITY_BATTERY = "advisory_severity: the advisory read first and its fences judged — a published or withdrawn advisory, another advisory, an unread one and one carrying a CVSS vector refused with nothing sent; triage, draft and closed landing on ONE PATCH of exactly { severity }; the read-back landing only on an answer storing the severity sent, still unpublished, and FAILED otherwise, never re-sent; a refusal naming its cause; the validator's gate before any request; and the marker on no channel and the severity word on no row, summary or annotation";
const REWRITE_BATTERY = "advisory_rewrite: the note's key judged first; the advisory's GET and the rewrite's fences — a published or withdrawn advisory refused, triage, draft and closed landing; the open under the rewrite's own associated data, so a note's seal never opens as one; the text judged again and masked; a second GET immediately before ONE PATCH of exactly the fields sealed, byte for byte; the read-back of each field sent and of the one not sent; ONE notice whose keyed digest is of the text the advisory stores, read back by the seat's parser; and no byte of the new text or the old on any line, row, summary, annotation or pace line";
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
    const bucket = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(bucket, (batteryCases.get(bucket) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `${detail ? `${detail} — ` : ''}got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };
  const { mkdtempSync, rmSync, existsSync, readFileSync: readReal, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');

  const TOKEN = 'ghs_FixtureTokenNotRealAtAll0000000000000';
  const REPO = 'objectstack-ai/objectstack';
  const base = (actions) => ({ request_id: 'fw-test-1', repo: REPO, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ', actions, dispatched_at: '2026-09-22T09:00:00.000Z' });
  const PERM = `GET /repos/${REPO}/collaborators/os-support-ai/permission`;
  const allowed = { [PERM]: { status: 200, json: { permission: 'write', role_name: 'write', user: { login: 'os-support-ai' } } } };

  const dir = mkdtempSync(join(tmpdir(), 'fleet-write-execute-'));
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
    // An answer may be a LIST, served in order with the last entry repeating, so a poll can watch the platform change between reads.
    const platform = (answers, seen) => {
      const served = new Map();
      return async (url, init) => {
        const u = new URL(url);
        const call = `${init?.method ?? 'GET'} ${u.pathname}`;
        seen.push({ call, body: init?.body ? JSON.parse(init.body) : null, auth: init?.headers?.authorization ?? '' });
        const declared = answers[call];
        const nth = served.get(call) ?? 0;
        served.set(call, nth + 1);
        const a = (Array.isArray(declared) ? declared[Math.min(nth, declared.length - 1)] : declared) ?? { status: 404, json: { message: 'Not Found' } };
        if (a.throws) throw new Error(a.throws);
        // `ok` as a real Response carries it: the register's readers (`fetchTimelineOver`) read it; `rest` reads the status.
        return { ok: a.status >= 200 && a.status < 300, status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999', ...(a.headers ?? {}) }), json: async () => a.json };
      };
    };
    const paceFile = join(dir, 'pace-shared.jsonl');
    const run = async (payload, answers, { sender = 'os-support-ai', token = TOKEN, file, ...extra } = {}) => {
      const seen = [];
      const logs = [];
      const pace = paceFor(file ?? join(dir, `pace-${paceCase++}.jsonl`));
      try {
        const r = await executeFleetWrite({ payload, sender, token }, { fetch: platform(answers, seen), pace, log: (l) => logs.push(l), ...extra });
        return { ...r, seen, logs, pace };
      } catch (e) {
        if (e?.throttleExit === undefined) throw e;
        return { exit: e.throttleExit, rows: [], summary: '', lines: [], seen, logs, pace, throttled: true };
      }
    };
    const writes = (seen) => seen.filter((s) => !s.call.startsWith('GET '));

    // ── the sender gate ─────────────────────────────────────────────────────
    battery('the sender gate: write, maintain and admin pass; read, triage, none and a stranger are refused with zero writes');
    {
      t('permission write is allowed', senderVerdict({ status: 200, json: { permission: 'write', role_name: 'write' } }).verdict, 'allowed');
      t('maintain (folded into permission write) is allowed, and the exact role is read', senderVerdict({ status: 200, json: { permission: 'write', role_name: 'maintain' } }), { verdict: 'allowed', role: 'maintain', permission: 'write', roleName: 'maintain' });
      t('admin is allowed', senderVerdict({ status: 200, json: { permission: 'admin', role_name: 'admin' } }).verdict, 'allowed');
      t('read is refused', senderVerdict({ status: 200, json: { permission: 'read', role_name: 'read' } }).verdict, 'refused');
      t('triage (folded into read) is refused', senderVerdict({ status: 200, json: { permission: 'read', role_name: 'triage' } }).verdict, 'refused');
      t('none is refused', senderVerdict({ status: 200, json: { permission: 'none', role_name: 'none' } }).verdict, 'refused');
      t('a 404 — not a collaborator — is refused', senderVerdict({ status: 404, json: { message: 'Not Found' } }).verdict, 'refused');
      const refused = await run(base([{ op: 'comment', issue: 1, body: 'x' }]), { [PERM]: { status: 200, json: { permission: 'read', role_name: 'triage' } }, [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 5 } } });
      t('a refused sender is exit 4 with ZERO writes and the role named', [refused.exit, writes(refused.seen).length, refused.logs.some((l) => l.includes('triage'))], [EXIT_SENDER_REFUSED, 0, true]);
      const unreadable = await run(base([{ op: 'comment', issue: 1, body: 'x' }]), { [PERM]: { status: 503, json: { message: 'down' } } });
      t('a permission read that does not answer is exit 3, zero writes — never a pass', [unreadable.exit, writes(unreadable.seen).length], [EXIT_PREREQUISITE, 0]);
    }

    // ── the requests ────────────────────────────────────────────────────────
    battery('the requests: every op becomes the endpoint, verb and body the table declares, with the App token');
    {
      const comment = await run(base([{ op: 'comment', issue: 19701, body: 'Hello' }]), { ...allowed, [`POST /repos/${REPO}/issues/19701/comments`]: { status: 201, json: { id: 77, html_url: 'https://github.test/c/77' } } }, { file: paceFile });
      t('comment: POST …/issues/{n}/comments with the body, exit 0', [comment.exit, comment.seen[1].call, comment.seen[1].body], [EXIT_OK, `POST /repos/${REPO}/issues/19701/comments`, { body: 'Hello' }]);
      t('…with the App token as the bearer, on the permission read and the write alike', comment.seen.map((s) => s.auth), [`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
      t('…and the row carries the id and url', comment.rows[0].result, 'id 77 https://github.test/c/77');
      const labels = await run(base([{ op: 'labels_add', issue: 2, labels: ['a', 'b'] }, { op: 'assign', issue: 2, assignees: ['u'] }, { op: 'issue_patch', issue: 2, state: 'closed', state_reason: 'not_planned' }]), {
        ...allowed,
        [`POST /repos/${REPO}/issues/2/labels`]: { status: 200, json: [{ name: 'a' }, { name: 'b' }] },
        [`POST /repos/${REPO}/issues/2/assignees`]: { status: 201, json: { number: 2 } },
        [`PATCH /repos/${REPO}/issues/2`]: { status: 200, json: { number: 2, html_url: 'https://github.test/i/2' } },
      }, { file: paceFile });
      t('labels_add, assign and issue_patch become their verbs and bodies, in order', writes(labels.seen).map((s) => [s.call, s.body]), [
        [`POST /repos/${REPO}/issues/2/labels`, { labels: ['a', 'b'] }],
        [`POST /repos/${REPO}/issues/2/assignees`, { assignees: ['u'] }],
        [`PATCH /repos/${REPO}/issues/2`, { state: 'closed', state_reason: 'not_planned' }],
      ]);
      const TYPE_PATCH = `PATCH /repos/${REPO}/issues/3`;
      const typeAnswer = (name) => ({ status: 200, json: { number: 3, html_url: 'https://github.test/i/3', type: name === null ? null : { name } } });
      const setType = (answer, more = []) => run(base([{ op: 'issue_patch', issue: 3, type: 'Bug' }, ...more]), { ...allowed, [TYPE_PATCH]: answer, [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 78 } } }, { file: paceFile });
      const typed = await setType(typeAnswer('Bug'));
      t('issue_patch with a type is ONE PATCH of the issue carrying the name, and its row prints the type the platform answered', [typed.exit, writes(typed.seen).map((s) => [s.call, s.body]), typed.rows[0].result], [EXIT_OK, [[TYPE_PATCH, { type: 'Bug' }]], '#3 https://github.test/i/3 · type Bug']);
      const untyped = await setType(typeAnswer(null), [{ op: 'comment', issue: 1, body: 'after' }]);
      t('⛔ a 200 whose answer names no type, or another one, is a FAILED action naming the type not set — and the stroke stops there', [untyped.exit === EXIT_OK, untyped.rows[0]?.result.includes('Bug not set'), writes(untyped.seen).length, requestLanded({ verb: 'PATCH', path: '/x', typed: 'Bug' }, typeAnswer('Task')).why.includes('the issue type Task')], [false, true, 1, true]);
      t('…and an issue_patch that sends no type is not judged for one', requestLanded({ verb: 'PATCH', path: '/x' }, typeAnswer(null)).ok, true);
      const pr = await run(base([{ op: 'pr_create', title: 'T', head: 'h', base: 'main' }, { op: 'issue_create', title: 'I', body: 'B', labels: ['l'] }]), {
        ...allowed,
        [`POST /repos/${REPO}/pulls`]: { status: 201, json: { number: 9, html_url: 'https://github.test/p/9' } },
        // ⛔ No governed-review follow-up after a create (its own battery below): the pull's files are never read here.
        [`POST /repos/${REPO}/issues`]: { status: 201, json: { number: 10, html_url: 'https://github.test/i/10' } },
      }, { file: paceFile });
      t('pr_create sends draft: true whatever was asked', writes(pr.seen)[0].body, { title: 'T', head: 'h', base: 'main', draft: true });
      t('issue_create sends title, body and the optional lists it was given', writes(pr.seen)[1].body, { title: 'I', body: 'B', labels: ['l'] });
      t('…and the rows carry the numbers — and nothing between them: a create owes no governed-review row', pr.rows.map((r) => r.result), ['#9 https://github.test/p/9', '#10 https://github.test/i/10']);
    }

    // ── the run ─────────────────────────────────────────────────────────────
    battery('the run: actions in order, stop at the first failure, later actions never attempted');
    {
      const three = base([{ op: 'comment', issue: 1, body: 'a' }, { op: 'labels_add', issue: 1, labels: ['x'] }, { op: 'comment', issue: 1, body: 'c' }]);
      const stopped = await run(three, { ...allowed, [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } }, [`POST /repos/${REPO}/issues/1/labels`]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('the first failure is exit 5', stopped.exit, EXIT_ACTION_FAILED);
      t('…the actions before it landed, the failing one is recorded with the platform\'s sentence', stopped.rows.map((r) => [r.action, r.status]), [[1, 201], [2, 403]]);
      t('…and the action after it was NEVER attempted', writes(stopped.seen).length, 2);
      t('…which the summary says in numbers', stopped.summary.includes('stopped at action 2 (`labels_add`)') && stopped.summary.includes('1 later action(s) NOT attempted'));
      const down = await run(three, { ...allowed, [`POST /repos/${REPO}/issues/1/comments`]: { throws: 'ECONNRESET' } });
      t('an unreachable platform on a write is a failed action (status 0), and the lease was released', [down.exit, down.rows[0].status, existsSync(`${down.pace.file}.lease`)], [EXIT_ACTION_FAILED, 0, false]);
      const marker = await run(three, { ...allowed, [`POST /repos/${REPO}/issues/1/comments`]: { status: 403, headers: { 'x-ratelimit-remaining': '0' }, json: { message: 'API rate limit exceeded' } } });
      const after = await run(three, { ...allowed, [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } }, { file: marker.pace.file });
      t('a rate-limit refusal writes the stop marker, and the NEXT write on that log is refused before it leaves (exit 10)', [marker.exit, after.exit, after.throttled, writes(after.seen).length], [EXIT_ACTION_FAILED, EXIT_WRITE_PACE_REFUSED, true, 0]);
    }

    // ── the idempotent removal ──────────────────────────────────────────────
    battery('the idempotent removal: a 404 on a directed label DELETE is success');
    {
      const gone = await run(base([{ op: 'labels_remove', issue: 4, labels: ['gone', 'there'] }, { op: 'comment', issue: 4, body: 'after' }]), {
        ...allowed,
        [`DELETE /repos/${REPO}/issues/4/labels/gone`]: { status: 404, json: { message: 'Label does not exist' } },
        [`DELETE /repos/${REPO}/issues/4/labels/there`]: { status: 200, json: [] },
        [`POST /repos/${REPO}/issues/4/comments`]: { status: 201, json: { id: 3 } },
      }, { file: paceFile });
      t('a 404 on a directed DELETE is idempotent success and the run continues', [gone.exit, gone.rows.map((r) => r.result)], [EXIT_OK, ['already absent (idempotent)', '0 label(s) now on the issue', 'id 3']]);
      t('…but a 404 anywhere else is a failure', requestLanded({ verb: 'POST', path: '/x' }, { status: 404, json: { message: 'Not Found' } }).ok, false);
    }

    // ── the GraphQL ops ─────────────────────────────────────────────────────
    battery('the GraphQL ops: the node id first, then the mutation; an errors array is a failure');
    {
      const ready = await run(base([{ op: 'pr_ready', pull: 12 }]), {
        ...allowed,
        [`GET /repos/${REPO}/pulls/12`]: { status: 200, json: { number: 12, node_id: 'PR_kwDO' } },
        'POST /graphql': { status: 200, json: { data: { markPullRequestReadyForReview: { pullRequest: { number: 12, isDraft: false } } } } },
        // The governed-review follow-up reads the readied pull's files (its own battery below); an empty list is an ungoverned diff.
        [`GET /repos/${REPO}/pulls/12/files`]: { status: 200, json: [] },
      }, { file: paceFile });
      t('pr_ready reads the node id, then POSTs the mutation with it — then the governed-review follow-up reads the files', [ready.exit, ready.seen.map((s) => s.call), ready.seen[2].body.variables], [EXIT_OK, [PERM, `GET /repos/${REPO}/pulls/12`, 'POST /graphql', `GET /repos/${REPO}/pulls/12/files`], { id: 'PR_kwDO' }]);
      t('…the query names the mutation and the row reads the answer', [ready.seen[2].body.query.includes('markPullRequestReadyForReview'), ready.rows[0].result], [true, '#12 · ready']);
      const merge = await run(base([{ op: 'automerge_enable', pull: 12 }]), {
        ...allowed,
        [`GET /repos/${REPO}/pulls/12`]: { status: 200, json: { number: 12, node_id: 'PR_kwDO' } },
        'POST /graphql': { status: 200, json: { data: { enablePullRequestAutoMerge: { pullRequest: { number: 12, autoMergeRequest: { enabledAt: 'now', mergeMethod: 'SQUASH' } } } } } },
      }, { file: paceFile });
      t('automerge_enable arms SQUASH and the row says so', [merge.exit, merge.seen[2].body.query.includes('mergeMethod: SQUASH'), merge.rows[0].result], [EXIT_OK, true, '#12 · auto-merge SQUASH']);
      const errored = await run(base([{ op: 'pr_draft', pull: 12 }]), {
        ...allowed,
        [`GET /repos/${REPO}/pulls/12`]: { status: 200, json: { number: 12, node_id: 'PR_kwDO' } },
        'POST /graphql': { status: 200, json: { data: null, errors: [{ message: 'Pull request is already a draft' }] } },
      });
      t('a 200 carrying an errors array is a FAILED action naming the message', [errored.exit, errored.rows[0].result.includes('already a draft')], [EXIT_ACTION_FAILED, true]);
      const noNode = await run(base([{ op: 'pr_ready', pull: 13 }]), { ...allowed, [`GET /repos/${REPO}/pulls/13`]: { status: 404, json: { message: 'Not Found' } } });
      t('a pull whose node id cannot be read is a failed action with no mutation sent', [noNode.exit, noNode.seen.some((s) => s.call === 'POST /graphql')], [EXIT_ACTION_FAILED, false]);
    }

    // ── the PR-state landing ────────────────────────────────────────────────
    battery('the PR-state landing: a 200 lands only when the answer SHOWS the state the op asked for — armed or queued for auto-merge, off for its disable, ready and draft for the flips');
    {
      const pull = { [`GET /repos/${REPO}/pulls/21`]: { status: 200, json: { number: 21, node_id: 'PR_kwDO21' } } };
      const answer = (mutation, pr) => ({ ...allowed, ...pull, 'POST /graphql': { status: 200, json: { data: { [mutation]: { pullRequest: { number: 21, ...pr } } } } } });
      const enable = (pr, actions = [{ op: 'automerge_enable', pull: 21 }]) => run(base(actions), answer('enablePullRequestAutoMerge', pr), { file: paceFile });

      // The shape the card measured: 200, no errors, nothing armed, nothing queued — and a later action behind it.
      const unarmed = await run(base([{ op: 'automerge_enable', pull: 21 }, { op: 'comment', issue: 21, body: 'after' }]), {
        ...answer('enablePullRequestAutoMerge', { autoMergeRequest: null, isInMergeQueue: false, isMergeQueueEnabled: false }),
        [`POST /repos/${REPO}/issues/21/comments`]: { status: 201, json: { id: 9 } },
      });
      t('⛔ automerge_enable answered 200 with no errors, no autoMergeRequest and the pull not queued is a FAILED action (exit 5)', [unarmed.exit, unarmed.rows[0]?.status], [EXIT_ACTION_FAILED, 200]);
      t('…whose row names what the answer showed and what was asked for', [unarmed.rows[0]?.result.startsWith('FAILED'), ['auto-merge off', 'not in the merge queue', 'its base has no merge queue', 'auto-merge armed'].every((s) => unarmed.rows[0]?.result.includes(s))], [true, true], unarmed.rows[0]?.result);
      t('…and the stroke stops there: the later action is never attempted, and the summary says so', [writes(unarmed.seen).map((s) => s.call), unarmed.summary.includes('stopped at action 1 (`automerge_enable`)')], [['POST /graphql'], true]);

      const armed = await enable({ autoMergeRequest: { enabledAt: 'now', mergeMethod: 'SQUASH' }, isInMergeQueue: false, isMergeQueueEnabled: false });
      t('the happy path still lands: armed on a base with no merge queue', [armed.exit, armed.rows[0]?.result], [EXIT_OK, '#21 · auto-merge SQUASH · not in the merge queue · its base has no merge queue']);
      // Measured on this repository's queue: a pull whose checks are green is enqueued at once and the answer carries no autoMergeRequest.
      const queued = await enable({ autoMergeRequest: null, isInMergeQueue: true, isMergeQueueEnabled: true });
      t('a green pull enqueued at once on a merge-queue base lands, though the answer carries no autoMergeRequest', [queued.exit, queued.rows[0]?.result], [EXIT_OK, '#21 · auto-merge off · in the merge queue · its base has a merge queue']);
      const queueArmed = await enable({ autoMergeRequest: { enabledAt: 'now', mergeMethod: 'MERGE' }, isInMergeQueue: false, isMergeQueueEnabled: true });
      t('⛔ the merge method is never judged: a merge-queue base answers MERGE for a SQUASH request, and that arm lands', [queueArmed.exit, queueArmed.rows[0]?.result], [EXIT_OK, '#21 · auto-merge MERGE · not in the merge queue · its base has a merge queue']);

      const stillArmed = await run(base([{ op: 'automerge_disable', pull: 21 }]), answer('disablePullRequestAutoMerge', { autoMergeRequest: { enabledAt: 'then' }, isInMergeQueue: false, isMergeQueueEnabled: true }));
      t('automerge_disable whose answer still carries an autoMergeRequest is a FAILED action', [stillArmed.exit, stillArmed.rows[0]?.result.includes('auto-merge off (autoMergeRequest null)')], [EXIT_ACTION_FAILED, true], stillArmed.rows[0]?.result);
      const disarmedQueued = await run(base([{ op: 'automerge_disable', pull: 21 }]), answer('disablePullRequestAutoMerge', { autoMergeRequest: null, isInMergeQueue: true, isMergeQueueEnabled: true }), { file: paceFile });
      t('automerge_disable lands on auto-merge off even for a queued pull — the row says it is still in the merge queue', [disarmedQueued.exit, disarmedQueued.rows[0]?.result], [EXIT_OK, '#21 · auto-merge off · in the merge queue · its base has a merge queue']);

      const stillDraft = await run(base([{ op: 'pr_ready', pull: 21 }]), answer('markPullRequestReadyForReview', { isDraft: true }));
      const stillReady = await run(base([{ op: 'pr_draft', pull: 21 }]), answer('convertPullRequestToDraft', { isDraft: false }));
      t('pr_ready answered isDraft true, and pr_draft answered isDraft false, are FAILED actions naming the state', [stillDraft.exit, stillDraft.rows[0]?.result.includes('#21 · draft'), stillReady.exit, stillReady.rows[0]?.result.includes('#21 · ready')], [EXIT_ACTION_FAILED, true, EXIT_ACTION_FAILED, true]);
      const noPull = await run(base([{ op: 'automerge_enable', pull: 21 }]), { ...allowed, ...pull, 'POST /graphql': { status: 200, json: { data: { enablePullRequestAutoMerge: null } } } });
      t('an answer that carries no pullRequest is a FAILED action, never a landing', [noPull.exit, noPull.rows[0]?.result.includes('carries no pullRequest')], [EXIT_ACTION_FAILED, true]);

      const bare = { verb: 'POST', path: '/graphql', graphql: { mutation: 'enablePullRequestAutoMerge', query: 'q', pull: 21 } };
      t('⛔ a pull mutation whose descriptor declares no landed state is never judged landed', requestLanded(bare, { status: 200, json: { data: { enablePullRequestAutoMerge: { pullRequest: { number: 21, autoMergeRequest: { mergeMethod: 'SQUASH' } } } } } }).ok, false);
      // The table half: every pull mutation the op table can issue carries its entry, and selects every field that entry reads.
      const pullRows = Object.keys(OPS).flatMap((op) => OPS[op].requests({ op, pull: 21, issue: 21, comment_id: 1, target_repo: 'x', title: 't', body: 'b', head: 'h', base: 'main', labels: ['l'], assignees: ['u'], reviewers: ['r'], workflow: 'shard-timings-refresh.yml', ref: 'main', summary: 's', description: 'd', ghsa_id: 'GHSA-abcd-2345-wxyz', collaborators: ['u'], advisory_state: 'draft', packages: ['p'], versions: [{ package: 'p', vulnerable_version_range: '< 1.0.0', patched_versions: '1.0.0' }] }, REPO).filter((r) => r.graphql?.pull !== undefined && !r.enqueueFront && !r.dequeue).map((r) => [op, r.graphql]));
      // The one pull mutation judged by reading its QUEUE back (header: "The front-of-queue enqueue"): no landed entry.
      const queueRows = Object.keys(OPS).flatMap((op) => OPS[op].requests({ op, pull: 21, issue: 21, comment_id: 1, target_repo: 'x', title: 't', body: 'b', head: 'h', base: 'main', labels: ['l'], assignees: ['u'], reviewers: ['r'], workflow: 'shard-timings-refresh.yml', ref: 'main', summary: 's', description: 'd', ghsa_id: 'GHSA-abcd-2345-wxyz', collaborators: ['u'], advisory_state: 'draft', packages: ['p'], versions: [{ package: 'p', vulnerable_version_range: '< 1.0.0', patched_versions: '1.0.0' }], expected_head_sha: 'a'.repeat(40), cause: 'conflict', reason: 'r' }, REPO).filter((r) => r.enqueueFront || r.dequeue).map((r) => [op, r.graphql.landed ?? null]));
      t('…and the two pull mutations judged by their queue read back instead, pr_enqueue_front and pr_dequeue, carry no PR_LANDED_STATE entry', queueRows, [['pr_enqueue_front', null], ['pr_dequeue', null]]);
      const selects = (query, field) => new RegExp(`\\b${field}\\b`).test(query.slice(query.indexOf('pullRequest {')));
      t('every pull mutation in the op table carries its PR_LANDED_STATE entry, and its query selects every field that entry reads', [pullRows.map(([op]) => op).sort(), pullRows.every(([op, g]) => g.landed === PR_LANDED_STATE[op] && g.landed.fields.every((f) => selects(g.query, f)))], [Object.keys(PR_LANDED_STATE).sort(), true]);
    }

    // ── the base sync ───────────────────────────────────────────────────────
    battery("the base sync: the PUT carries the expected head; a 202 is confirmed by polling the head off that sha inside the window and reading the merge commit's author; a 422 is a no-op only when the compare measures the head not behind its base; a moved head, a head still behind, an unreadable measure or an expired window is FAILED with nothing after it attempted");
    {
      const OLD = '1111111111111111111111111111111111111111';
      const NEW = '2222222222222222222222222222222222222222';
      const UB = `PUT /repos/${REPO}/pulls/22002/update-branch`;
      const PULL = `GET /repos/${REPO}/pulls/22002`;
      const COMMIT = `GET /repos/${REPO}/commits/${NEW}`;
      const CMP = `GET /repos/${REPO}/compare/objectstack-ai%3Amain...objectstack-ai%3Aclaude/issue-1-x`;
      const pullAt = (sha) => ({ status: 200, json: { number: 22002, head: { sha, label: 'objectstack-ai:claude/issue-1-x' }, base: { ref: 'main', label: 'objectstack-ai:main' } } });
      const accepted = { status: 202, json: { message: 'Updating pull request branch.' } };
      const noNew = { status: 422, json: { message: 'There are no new commits on the base branch.' } };
      let clock = 0;
      const timing = { sleep: async (ms) => { clock += ms; }, now: () => clock };
      const sync = base([{ op: 'pr_update_branch', pull: 22002, expected_head_sha: OLD }]);
      const polls = (r) => r.seen.filter((s) => s.call === PULL).length;

      const req = OPS.pr_update_branch.requests({ op: 'pr_update_branch', pull: 22002, expected_head_sha: OLD }, REPO)[0];
      t('the table half: pr_update_branch spends pull-requests, requires pull and expected_head_sha, and its one request is the PUT carrying the sha with an updateBranch descriptor', [OPS.pr_update_branch.permission, OPS.pr_update_branch.required, req.verb, req.path, req.body, req.updateBranch], ['pull-requests', ['pull', 'expected_head_sha'], 'PUT', `/repos/${REPO}/pulls/22002/update-branch`, { expected_head_sha: OLD }, { pull: 22002, expectedHeadSha: OLD }]);
      t('the window and the interval: about a minute, polled every few seconds, behind a 202', [UPDATE_BRANCH_WINDOW_MS, UPDATE_BRANCH_POLL_MS, UPDATE_BRANCH_ACCEPTED], [60_000, 3_000, 202]);

      clock = 0;
      const moved = await run(sync, { ...allowed, [UB]: accepted, [PULL]: [pullAt(OLD), pullAt(OLD), pullAt(NEW)], [COMMIT]: { status: 200, json: { sha: NEW, author: { login: 'objectstack-fleet[bot]' }, commit: { author: { name: 'objectstack-fleet[bot]' } } } } }, { file: paceFile, ...timing });
      t("202: the pull is polled until its head leaves the expected sha — exit 0, the row prints old → new head and the merge commit's author as the platform names it", [moved.exit, moved.rows[0]?.status, moved.rows[0]?.result, polls(moved)], [EXIT_OK, 202, 'head 1111111 → 2222222 · merge commit author objectstack-fleet[bot] (objectstack-fleet[bot])', 3], moved.logs.join(' | '));
      t("…the polls were spaced by the interval, the author read from the platform's commit, and the PUT carrying the expected sha is the ONE write", [clock, moved.seen.some((s) => s.call === COMMIT), writes(moved.seen).map((s) => [s.call, s.body])], [6_000, true, [[UB, { expected_head_sha: OLD }]]]);

      const noop = await run(sync, { ...allowed, [UB]: noNew, [PULL]: pullAt(OLD), [CMP]: { status: 200, json: { behind_by: 0, ahead_by: 3 } } }, { file: paceFile, ...timing });
      t('422 with the head still the expected sha and the compare measuring behind_by 0 is a NO-OP landing: exit 0, the row says nothing to merge and quotes the platform', [noop.exit, noop.rows[0]?.status, noop.rows[0]?.result], [EXIT_OK, 422, 'no-op: head 1111111 is not behind main (behind_by 0), nothing to merge; the platform said "There are no new commits on the base branch."'], noop.logs.join(' | '));
      const queued = await run(sync, { ...allowed, [UB]: { status: 422, json: { message: 'Pull request is in the merge queue and cannot be updated' } }, [PULL]: pullAt(OLD), [CMP]: { status: 200, json: { behind_by: 2 } } }, timing);
      t("⛔ measured, never spelled: a 422 whose head IS behind its base is a FAILED action naming the count and the platform's sentence — an enqueued pull's \"cannot update\" is read here, through the row", [queued.exit, queued.rows[0]?.result.includes('behind main by 2 commit(s)'), queued.rows[0]?.result.includes('cannot be updated')], [EXIT_ACTION_FAILED, true, true], queued.rows[0]?.result);
      const stale = await run(sync, { ...allowed, [UB]: { status: 422, json: { message: 'expected head sha didn’t match current head ref.' } }, [PULL]: pullAt(NEW) }, timing);
      t('422 with the head no longer the expected sha is FAILED naming both shas, and the compare is never taken', [stale.exit, stale.rows[0]?.result.includes('the head is 2222222, not the expected 1111111'), stale.seen.some((s) => s.call === CMP)], [EXIT_ACTION_FAILED, true, false], stale.rows[0]?.result);
      const unread = await run(sync, { ...allowed, [UB]: noNew, [PULL]: { status: 503, json: { message: 'down' } } }, timing);
      const noCmp = await run(sync, { ...allowed, [UB]: noNew, [PULL]: pullAt(OLD), [CMP]: { status: 404, json: { message: 'Not Found' } } }, timing);
      t('a 422 whose measure cannot be read — the pull or the compare — is FAILED naming the read, never a no-op by default', [unread.exit, unread.rows[0]?.result.includes('could not be re-read'), noCmp.exit, noCmp.rows[0]?.result.includes('the compare could not be read')], [EXIT_ACTION_FAILED, true, EXIT_ACTION_FAILED, true]);

      clock = 0;
      const stuck = await run(base([{ op: 'pr_update_branch', pull: 22002, expected_head_sha: OLD }, { op: 'pr_ready', pull: 22002 }]), { ...allowed, [UB]: accepted, [PULL]: pullAt(OLD) }, timing);
      t('202 whose head never leaves the expected sha inside the window is FAILED, UNCONFIRMED in its sentence, after the whole window — and the pr_ready behind it is never attempted', [stuck.exit, stuck.rows[0]?.result.includes('UNCONFIRMED') && stuck.rows[0]?.result.includes('do not re-send'), clock, writes(stuck.seen).length, stuck.summary.includes('1 later action(s) NOT attempted')], [EXIT_ACTION_FAILED, true, 60_000, 1, true], stuck.rows[0]?.result);
      const denied = await run(sync, { ...allowed, [UB]: { status: 403, json: { message: 'Resource not accessible by integration' } } }, timing);
      t("any other answer is FAILED with the platform's sentence, nothing polled", [denied.exit, denied.rows[0]?.result.includes('Resource not accessible by integration'), polls(denied)], [EXIT_ACTION_FAILED, true, 0]);
    }

    // ── the assignees leg ───────────────────────────────────────────────────
    battery("the assignees and labels legs: pr_create with assignees is the create, then ONE POST to the created pull's issue-assignees endpoint at the number the create ANSWERED — never the request; the answer must list every login sent; no assignees, no second request; an answer without a number stops the stroke with the leg not sent; with labels, ONE POST to the issue-labels endpoint at that same number — the create's, never the assignee answer's — whose answer must list every name sent");
    {
      const PULLS = `POST /repos/${REPO}/pulls`;
      const ASSIGN = (n) => `POST /repos/${REPO}/issues/${n}/assignees`;
      const create = (assignees, extra = []) => base([{ op: 'pr_create', title: 'T', head: 'claude/issue-1-x', base: 'main', body: 'B', ...(assignees ? { assignees } : {}) }, ...extra]);
      const opened = { status: 201, json: { number: 22700, html_url: `https://github.test/${REPO}/pull/22700` } };
      // ⛔ No governed-review follow-up runs after a create (its own battery below): the pull's files are never read here.
      const FILES22700 = `GET /repos/${REPO}/pulls/22700/files`;
      const assignedTo = (logins, n = 22700) => ({ status: 201, json: { number: n, html_url: `https://github.test/${REPO}/pull/${n}`, assignees: logins.map((login) => ({ login })) } });

      const legs = OPS.pr_create.requests({ op: 'pr_create', title: 'T', head: 'h', base: 'main', assignees: ['marchtian'] }, REPO);
      t('the table half: with assignees the row is two requests — the draft create, then a POST to the issue-assignees path at the placeholder, carrying fromAnswer number and the logins as assigned', legs.map((r) => [r.verb, r.path, r.body, r.fromAnswer ?? null, r.assigned ?? null]), [['POST', `/repos/${REPO}/pulls`, { title: 'T', head: 'h', base: 'main', draft: true }, null, null], ['POST', `/repos/${REPO}/issues/${answerPlaceholder('number')}/assignees`, { assignees: ['marchtian'] }, 'number', ['marchtian']]]);
      t('the fill: the placeholder becomes the positive integer the previous answer carries at that field, and nothing else about the leg changes', fillFromAnswer(legs[1], { call: 'POST /x', status: 201, json: { number: 22700 } }).req, { ...legs[1], path: `/repos/${REPO}/issues/22700/assignees` });
      t('…a previous answer without it — absent, a numeric string, zero, a float — or no previous answer at all, is a refusal to send that names the field', [{ json: {} }, { json: { number: '22700' } }, { json: { number: 0 } }, { json: { number: 1.5 } }, null].map((prev) => { const f = fillFromAnswer(legs[1], prev ? { call: 'POST /x', status: 201, ...prev } : null).fail; return typeof f === 'string' && f.includes('number'); }), [true, true, true, true, true]);

      const ok = await run(create(['marchtian']), { ...allowed, [PULLS]: opened, [ASSIGN(22700)]: assignedTo(['marchtian']) }, { file: paceFile });
      t('the run: the create, then the assignee POST at the number the create ANSWERED, both under the App token — exit 0', [ok.exit, writes(ok.seen).map((s) => [s.call, s.body, s.auth === `Bearer ${TOKEN}`])], [EXIT_OK, [[PULLS, { title: 'T', head: 'claude/issue-1-x', base: 'main', body: 'B', draft: true }, true], [ASSIGN(22700), { assignees: ['marchtian'] }, true]]]);
      t("…and the leg's row prints the pull and the assignees as the platform lists them, with NO governed-review row behind it and the pull's files never read", [ok.rows.map((r) => [r.action, r.op, r.call, r.status, r.result]), ok.seen.some((s) => s.call === FILES22700)], [[[1, 'pr_create', PULLS, 201, `#22700 https://github.test/${REPO}/pull/22700`], [1, 'pr_create', ASSIGN(22700), 201, `#22700 https://github.test/${REPO}/pull/22700 · assignees marchtian`]], false]);
      const plain = await run(create(null), { ...allowed, [PULLS]: opened }, { file: paceFile });
      t('no assignees, no second request: the create alone, as before', [plain.exit, writes(plain.seen).map((s) => s.call)], [EXIT_OK, [PULLS]]);
      const dropped = await run(create(['marchtian', 'nobody-here'], [{ op: 'comment', issue: 1, body: 'after' }]), { ...allowed, [PULLS]: opened, [ASSIGN(22700)]: assignedTo(['marchtian']), [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } });
      t('⛔ a 201 whose answer lists fewer logins than sent is a FAILED action naming the one not assigned — never a quiet partial — and the stroke stops there', [dropped.exit, dropped.rows[1]?.result.includes('nobody-here not assigned'), dropped.rows[1]?.result.includes('lists marchtian'), writes(dropped.seen).length, dropped.summary.includes('1 later action(s) NOT attempted')], [EXIT_ACTION_FAILED, true, true, 2, true], dropped.rows[1]?.result);
      t('…a login is matched as GitHub matches one, case-insensitively', requestLanded({ verb: 'POST', path: '/x', assigned: ['MarchTian'] }, { status: 201, json: { assignees: [{ login: 'marchtian' }] } }).ok, true);
      const blank = await run(create(['marchtian'], [{ op: 'comment', issue: 1, body: 'after' }]), { ...allowed, [PULLS]: { status: 201, json: { html_url: 'https://github.test/x' } }, [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } });
      t('a create whose answer carries no number: the create landed, the leg was NOT SENT (its row says so, no assignee POST left), exit 5, the later action never attempted', [blank.exit, blank.rows.map((r) => [r.status, r.result.startsWith('FAILED') ? r.result.includes('NOT SENT') : r.result]), writes(blank.seen).map((s) => s.call)], [EXIT_ACTION_FAILED, [[201, 'https://github.test/x'], ['not sent', true]], [PULLS]]);
      const refused = await run(create(['marchtian']), { ...allowed, [PULLS]: opened, [ASSIGN(22700)]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t("a refused assignee POST is a FAILED action with the platform's sentence, the pull already open", [refused.exit, refused.rows.map((r) => r.status), refused.rows[1]?.result.includes('Resource not accessible by integration')], [EXIT_ACTION_FAILED, [201, 403], true]);
      t('no annotation is emitted for it — pr_create is not an annotated op, assignees or not', [ok.annotations, ok.logs.some((l) => l.startsWith('::notice'))], [[], false]);

      // The labels leg — the same shape, a dev's `skip-changeset` riding the create.
      const LABEL = (n) => `POST /repos/${REPO}/issues/${n}/labels`;
      const createWith = (fields, extra = []) => base([{ op: 'pr_create', title: 'T', head: 'claude/issue-1-x', base: 'main', body: 'B', ...fields }, ...extra]);
      const labelsOn = (names) => ({ status: 200, json: names.map((name) => ({ name })) });
      const both = OPS.pr_create.requests({ op: 'pr_create', title: 'T', head: 'h', base: 'main', assignees: ['marchtian'], labels: ['skip-changeset'] }, REPO);
      t('the table half: with labels the row carries a POST to the issue-labels path at the placeholder, fromAnswer number, the names as labelled — after the assignees leg when both are sent', both.map((r) => [r.verb, r.path, r.fromAnswer ?? null, r.assigned ?? null, r.labelled ?? null]), [['POST', `/repos/${REPO}/pulls`, null, null, null], ['POST', `/repos/${REPO}/issues/${answerPlaceholder('number')}/assignees`, 'number', ['marchtian'], null], ['POST', `/repos/${REPO}/issues/${answerPlaceholder('number')}/labels`, 'number', null, ['skip-changeset']]]);
      // The assignee answer here carries a DIFFERENT number: the label leg must still land on the pull the CREATE answered.
      const labelled = await run(createWith({ assignees: ['marchtian'], labels: ['skip-changeset'] }), { ...allowed, [PULLS]: opened, [ASSIGN(22700)]: assignedTo(['marchtian'], 99999), [LABEL(22700)]: labelsOn(['skip-changeset', 'documentation']) }, { file: paceFile });
      t("the run: the create, the assignee POST, then the label POST — at the number the CREATE answered, not the assignee answer's — exit 0", [labelled.exit, writes(labelled.seen).map((s) => [s.call, s.body])], [EXIT_OK, [[PULLS, { title: 'T', head: 'claude/issue-1-x', base: 'main', body: 'B', draft: true }], [ASSIGN(22700), { assignees: ['marchtian'] }], [LABEL(22700), { labels: ['skip-changeset'] }]]]);
      t("…and the leg's row prints the labels as the platform lists them — more than sent (the Auto Label workflow's additive writes) is a landing, never a failure", labelled.rows[2], { action: 1, op: 'pr_create', call: LABEL(22700), status: 200, result: '2 label(s) now on the pull · labels skip-changeset, documentation' });
      const labelsOnly = await run(createWith({ labels: ['skip-changeset'] }), { ...allowed, [PULLS]: opened, [LABEL(22700)]: labelsOn(['skip-changeset']) }, { file: paceFile });
      t('labels without assignees: the create, then the label POST alone', [labelsOnly.exit, writes(labelsOnly.seen).map((s) => s.call)], [EXIT_OK, [PULLS, LABEL(22700)]]);
      const unlabelled = await run(createWith({ labels: ['skip-changeset', 'no-such-label'] }, [{ op: 'comment', issue: 1, body: 'after' }]), { ...allowed, [PULLS]: opened, [LABEL(22700)]: labelsOn(['skip-changeset']), [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } });
      t('⛔ a 200 whose answer lacks a name sent is a FAILED action naming it — never a quiet partial — and the stroke stops there', [unlabelled.exit, unlabelled.rows[1]?.result.includes('no-such-label not applied'), unlabelled.rows[1]?.result.includes('lists skip-changeset'), writes(unlabelled.seen).length, unlabelled.summary.includes('1 later action(s) NOT attempted')], [EXIT_ACTION_FAILED, true, true, 2, true], unlabelled.rows[1]?.result);
      t('…a name is matched as GitHub matches one, case-insensitively', requestLanded({ verb: 'POST', path: '/x', labelled: ['Skip-Changeset'] }, { status: 200, json: [{ name: 'skip-changeset' }] }).ok, true);
      t("…and a plain labels_add answer is counted, not judged — labelled is the leg's alone", [requestLanded({ verb: 'POST', path: '/x' }, { status: 200, json: [] }).ok, resultOf({ verb: 'POST', path: '/x' }, [{ name: 'a' }], 200)], [true, '1 label(s) now on the issue']);
      const blankLabel = await run(createWith({ labels: ['skip-changeset'] }, [{ op: 'comment', issue: 1, body: 'after' }]), { ...allowed, [PULLS]: { status: 201, json: { html_url: 'https://github.test/x' } }, [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } });
      t('a create whose answer carries no number: the label leg is NOT SENT, exit 5, the later action never attempted', [blankLabel.exit, blankLabel.rows.map((r) => r.status), writes(blankLabel.seen).map((s) => s.call)], [EXIT_ACTION_FAILED, [201, 'not sent'], [PULLS]]);
    }

    // ── the governed-review follow-up ───────────────────────────────────────
    battery("the governed-review follow-up: after pr_ready alone — a pr_create summons NOBODY and never reads the pull's files, because a human is asked only at the seat's hand-off (pr_request_reviewers after ACCEPT + a same-head PASS); after pr_ready the pull's file list is read in full, a Tier H hit requests review from every GOVERNED_APPROVERS account not already requested, assigned or reviewed — the pull's own author assigned instead, never requested; a Tier S or ungoverned diff sends nothing and says so; a workflow-only pull in split.repos is judged by the queue guard's reading, merge base → head, and requests only when it says H or cannot be read; a skills-only pull in lowRisk.repos is judged by the low-risk arm's own reading — pull, file statuses, timeline, changesets and catalog modes, then the review record's `Security-touching:` line and the card's labels — and requests only when it says H or cannot be read; an unreadable or truncated list, an unreadable pull or review list, or a refused write is a FAILED action");
    {
      const PULLS = `POST /repos/${REPO}/pulls`;
      const N = 25050;
      const FILES = `GET /repos/${REPO}/pulls/${N}/files`;
      const PULL = `GET /repos/${REPO}/pulls/${N}`;
      const REVIEWS = `GET /repos/${REPO}/pulls/${N}/reviews`;
      const REQUEST = `POST /repos/${REPO}/pulls/${N}/requested_reviewers`;
      const ASSIGN = `POST /repos/${REPO}/issues/${N}/assignees`;
      const GRAPHQL = 'POST /graphql';
      // The approvers are READ from the constant, never restated: a change there moves every expectation here with it.
      // The union over two accounts and the author-identity branch need two approvers to be exercised at all, and
      // since 2026-11-17 the live set holds one (「hotlong 从批准账户中去掉，只保留 os-zhuang」). So this battery
      // plans against an INJECTED pair — the first member is the live constant's own first account — through the
      // pure functions' `approvers` argument and the run's `approvers` seam; the live wiring is pinned once below.
      const APPROVER_PAIR = Object.freeze([GOVERNED_APPROVERS[0], 'second-approver']);
      const [A1, A2] = APPROVER_PAIR;
      const planPair = (o) => governedReviewPlan({ approvers: APPROVER_PAIR, ...o });
      const textPair = (plan, o) => governedReviewText(plan, { approvers: APPROVER_PAIR, ...o });
      const runPair = (payload, answers, o = {}) => run(payload, answers, { approvers: APPROVER_PAIR, ...o });
      const URL = `https://github.test/${REPO}/pull/${N}`;
      const opened = { status: 201, json: { number: N, html_url: URL } };
      const files = (...names) => ({ status: 200, json: names.map((f) => (typeof f === 'string' ? { filename: f } : f)) });
      const pullOf = ({ author = 'objectstack-fleet[bot]', requested = [], assignees = [] } = {}) => ({ status: 200, json: { number: N, node_id: 'PR_kwDO25050', user: { login: author }, requested_reviewers: requested.map((login) => ({ login })), assignees: assignees.map((login) => ({ login })) } });
      const reviewsBy = (...logins) => ({ status: 200, json: logins.map((login) => ({ state: 'APPROVED', user: { login } })) });
      const requestedAnswer = (logins) => ({ status: 201, json: { number: N, html_url: URL, requested_reviewers: logins.map((login) => ({ login })) } });
      const assignedAnswer = (logins) => ({ status: 201, json: { number: N, html_url: URL, assignees: logins.map((login) => ({ login })) } });
      const create = (extra = []) => base([{ op: 'pr_create', title: 'T', head: 'claude/issue-1-x', base: 'main', body: 'B' }, ...extra]);
      const ready = (extra = []) => base([{ op: 'pr_ready', pull: N }, ...extra]);
      const readied = { [GRAPHQL]: { status: 200, json: { data: { markPullRequestReadyForReview: { pullRequest: { number: N, isDraft: false } } } } } };
      // A Tier H row OUTSIDE the low-risk arm, so these cases pin the path-only Tier H plan; `docs/adr/**` carries the
      // arm's add-only leg (#33539), and its own row below pins that the relay reads the arm for it.
      const tierHFiles = files('docs/NORTH-STAR.md', 'packages/core/src/a.ts');
      const tierH = { [PULL]: pullOf(), ...readied, [FILES]: tierHFiles, [REVIEWS]: reviewsBy() };
      const pick = (plan) => [plan.tier, plan.toRequest, plan.toAssign, plan.covered];

      // The table half.
      t("⭐ the table half: GOVERNED_REVIEW_OPS is exactly pr_ready — derived from the rows, never listed — pr_create is OFF it (the draft open summons nobody; the hand-off is the seat's pr_request_reviewers), and the row spends issues (the assignee fallback) as alsoSpends", [GOVERNED_REVIEW_OPS, OPS.pr_create.governedReview ?? null, GOVERNED_REVIEW_OPS.every((op) => (OPS[op].alsoSpends ?? []).includes('issues'))], [['pr_ready'], null, true]);
      t('…governedReviewRequests spells ONE requested_reviewers POST carrying the logins as requested and ONE issue-assignees POST carrying them as assigned; an empty list spells nothing', [governedReviewRequests(REPO, N, { reviewers: [A1, A2], assignees: [A2] }).map((r) => [r.verb, r.path, r.body, r.requested ?? null, r.assigned ?? null]), governedReviewRequests(REPO, N), governedReviewRequests(REPO, N, { reviewers: [], assignees: [] })], [[['POST', `/repos/${REPO}/pulls/${N}/requested_reviewers`, { reviewers: [A1, A2] }, [A1, A2], null], ['POST', `/repos/${REPO}/issues/${N}/assignees`, { assignees: [A2] }, null, [A2]]], [], []]);
      // The plan — pure, over the real register.
      t('the plan: a Tier H path with nobody covered requests every GOVERNED_APPROVERS account, in its order, and assigns nobody', pick(planPair({ paths: ['docs/adr/0140-x.md', 'README.md'], repo: REPO })), [GOVERNED_TIER_H, [A1, A2], [], []]);
      t("…the pull's own author, when it is an uncovered approver, is ASSIGNED and never requested — the other approver is requested as before", pick(planPair({ paths: ['AGENTS.md'], repo: REPO, author: A2 })), [GOVERNED_TIER_H, [A1], [A2], []]);
      t('…an approver already requested, assigned or holding a submitted review is covered — the H43 union — and matched case-insensitively', pick(planPair({ paths: ['skills/x/SKILL.md'], repo: REPO, author: A2, requested: [A1.toUpperCase()], assigned: [A2] })), [GOVERNED_TIER_H, [], [], [A1, A2]]);
      t("…a submitted review covers its author's slot; a pending (unsubmitted) one does not", [reviewedLogins([{ state: 'COMMENTED', user: { login: 'x' } }, { state: 'PENDING', user: { login: 'y' } }]), planPair({ paths: ['CLAUDE.md'], repo: REPO, reviewed: [A1] }).toRequest], [['x'], [A2]]);
      t('…a `.claude/**` diff on its path list alone is tier H and plans both (the declaration split, unread, fails closed — #35612); an ungoverned diff is tier null; a mixed diff is H', [planPair({ paths: ['.claude/skills/pm-dispatch/SKILL.md'], repo: REPO }), planPair({ paths: ['packages/core/src/a.ts'], repo: REPO }), planPair({ paths: ['.claude/agents/os-dev.md', 'docs/NORTH-STAR.md'], repo: REPO })].map((p) => [p.tier, p.toRequest.length + p.toAssign.length]), [[GOVERNED_TIER_H, 2], [null, 0], [GOVERNED_TIER_H, 2]]);
      t('…a target outside GOVERNED_REPOS has no governing row: repoId null, tier null, nothing to send', (({ repoId, tier, toRequest }) => [repoId, tier, toRequest])(planPair({ paths: ['docs/adr/0001-x.md'], repo: 'objectstack-ai/elsewhere' })), [null, null, []]);
      t('…the register is scoped per repository: a workflow path is Tier H on objectui and ungoverned on objectos', [planPair({ paths: ['.github/workflows/ci.yml'], repo: 'objectstack-ai/objectui' }).tier, planPair({ paths: ['.github/workflows/ci.yml'], repo: 'objectstack-ai/objectos' }).tier], [GOVERNED_TIER_H, null]);
      t('…a rename OUT of a governed path counts by its old name (pullPathsFrom reads previous_filename)', planPair({ paths: pullPathsFrom([{ filename: 'docs/agents.md', previous_filename: 'AGENTS.md' }]).paths, repo: REPO }).tier, GOVERNED_TIER_H);
      t('…the approver list is INJECTED from GOVERNED_APPROVERS, never baked in: another list is requested in its place', planPair({ paths: ['AGENTS.md'], repo: REPO, approvers: ['someone-else'] }).toRequest, ['someone-else']);
      t('⭐ the LIVE wiring, with no injected list: a Tier H plan requests exactly GOVERNED_APPROVERS — `os-zhuang` alone since 2026-11-17 — and never the removed `hotlong`', [governedReviewPlan({ paths: ['AGENTS.md'], repo: REPO }).toRequest, governedReviewPlan({ paths: ['AGENTS.md'], repo: REPO }).toRequest.includes('hotlong')], [['os-zhuang'], false]);
      t('…the verdict words name the tier, the rows hit, who is covered and what is sent', [textPair(planPair({ paths: ['docs/adr/0140-x.md'], repo: REPO, requested: [A1] }), { repo: REPO, files: 1 }), textPair(planPair({ paths: ['x.ts'], repo: REPO }), { repo: REPO, files: 1 })], [`governed review: Tier H (\`docs/adr/**\`×1) — \`${A1}\` already covered; requesting \`${A2}\``, 'governed review: no governed row hit across 1 file(s) — no review requested']);

      // The run — pr_create: NOTHING. The draft open summons nobody; the fake platform is primed with every answer the old follow-up would have asked for, and none is asked.
      const draft = await runPair(create([{ op: 'comment', issue: 1, body: 'after' }]), { ...allowed, [PULLS]: opened, [FILES]: tierHFiles, [PULL]: pullOf(), [REVIEWS]: reviewsBy(), [REQUEST]: requestedAnswer([A1, A2]), [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } });
      t('⭐ pr_create on a Tier H diff: the create and NOTHING else — no file list, pull or review read, no request, no assignee — and the later action runs, exit 0', [draft.exit, draft.seen.map((s) => s.call), writes(draft.seen).map((s) => s.call), draft.rows.length, draft.rows[0]], [EXIT_OK, [PERM, PULLS, `POST /repos/${REPO}/issues/1/comments`], [PULLS, `POST /repos/${REPO}/issues/1/comments`], 2, { action: 1, op: 'pr_create', call: PULLS, status: 201, result: `#${N} ${URL}` }], draft.logs.join(' | '));
      const draftAuthored = await runPair(create(), { ...allowed, [PULLS]: opened, [FILES]: tierHFiles, [PULL]: pullOf({ author: A2 }), [REVIEWS]: reviewsBy(), [ASSIGN]: assignedAnswer([A2]) });
      t("…an approver-authored pull is not assigned at the open either: the author-is-approver fallback is the seat's hand-off stroke (`assign`), never the create's", [draftAuthored.exit, writes(draftAuthored.seen).map((s) => s.call), draftAuthored.seen.some((s) => [ASSIGN, REQUEST, FILES, REVIEWS].includes(s.call))], [EXIT_OK, [PULLS], false]);
      const numberless = await runPair(create([{ op: 'comment', issue: 1, body: 'after' }]), { ...allowed, [PULLS]: { status: 201, json: { html_url: 'https://github.test/x' } }, [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } });
      t('a create whose answer carries no number owes no follow-up, so nothing fails on its account: the create row stands, no file list is read, the later action runs', [numberless.exit, numberless.rows.length, numberless.seen.some((s) => s.call.includes('/files'))], [EXIT_OK, 2, false], numberless.logs.join(' | '));

      // The run — pr_ready, the one follow-up left.
      const live = await run(ready(), { ...allowed, ...tierH, [REQUEST]: requestedAnswer(['os-zhuang']) });
      t('⭐ the LIVE wiring end to end, with no injected list: pr_ready on a Tier H pull requests `os-zhuang` alone (2026-11-17) — exit 0', [live.exit, writes(live.seen).map((s) => s.call), writes(live.seen)[1]?.body], [EXIT_OK, [GRAPHQL, REQUEST], { reviewers: ['os-zhuang'] }], live.logs.join(' | '));
      const both = await runPair(ready(), { ...allowed, ...tierH, [REQUEST]: requestedAnswer([A1, A2]) });
      t('⭐ pr_ready on a Tier H pull: the node id, the mutation, then ONE requested_reviewers POST naming BOTH approvers at the pull the action names, under the App token — exit 0', [both.exit, writes(both.seen).map((s) => [s.call, s.auth === `Bearer ${TOKEN}`]), writes(both.seen)[1]?.body], [EXIT_OK, [[GRAPHQL, true], [REQUEST, true]], { reviewers: [A1, A2] }], both.logs.join(' | '));
      t('…the file list, the pull and its reviews were read first, in that order, and the rows say the verdict and the landing', [both.seen.map((s) => s.call), both.rows.slice(1).map((r) => [r.action, r.op, r.call, r.status, r.result])], [[PERM, PULL, GRAPHQL, FILES, PULL, REVIEWS, REQUEST], [[1, 'pr_ready', FILES, 200, `governed review: Tier H (\`docs/NORTH-STAR.md\`×1) — requesting \`${A1}\`, \`${A2}\``], [1, 'pr_ready', REQUEST, 201, `#${N} ${URL} · review requested from ${A1}, ${A2}`]]]);
      const none = await runPair(ready([{ op: 'comment', issue: 1, body: 'after' }]), { ...allowed, [PULL]: pullOf(), ...readied, [FILES]: files('packages/core/src/a.ts', 'README.md'), [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } });
      t('a non-governed diff: the file list is read, NOTHING is requested, the row says so, and the later action runs', [none.exit, writes(none.seen).map((s) => s.call), none.rows[1]?.result, none.seen.filter((s) => s.call === PULL).length], [EXIT_OK, [GRAPHQL, `POST /repos/${REPO}/issues/1/comments`], 'governed review: no governed row hit across 2 file(s) — no review requested', 1]);
      const tierS = await runPair(ready(), { ...allowed, [PULL]: pullOf(), ...readied, [FILES]: files('.claude/skills/pm-dispatch/SKILL.md'), [REVIEWS]: reviewsBy(), [REQUEST]: requestedAnswer([A1, A2]) });
      t('⛔ a `.claude/**` pull whose body declares no `Rule-change:` line requests BOTH — the declaration split reads it Tier H, and the row says why (#35612)', [tierS.exit, writes(tierS.seen).map((s) => s.call), tierS.rows[1]?.result.includes('· `.claude/**` declaration split read: Tier H, fail closed — the PR body carries no `Rule-change:` line')], [EXIT_OK, [GRAPHQL, REQUEST], true], tierS.rows[1]?.result);
      const authored = await runPair(ready(), { ...allowed, ...tierH, [PULL]: pullOf({ author: A2 }), [REQUEST]: requestedAnswer([A1]), [ASSIGN]: assignedAnswer([A2]) });
      t('⭐ the author-identity branch: a pull authored by an approver requests the OTHER approver and ASSIGNS the author — never a request naming the author', [authored.exit, writes(authored.seen).slice(1).map((s) => [s.call, s.body]), authored.rows.map((r) => r.result).slice(1)], [EXIT_OK, [[REQUEST, { reviewers: [A1] }], [ASSIGN, { assignees: [A2] }]], [`governed review: Tier H (\`docs/NORTH-STAR.md\`×1) — requesting \`${A1}\` and assigning the author \`${A2}\` (a request naming the author is a 422)`, `#${N} ${URL} · review requested from ${A1}`, `#${N} ${URL} · assignees ${A2}`]]);
      const covered = await runPair(ready(), { ...allowed, ...tierH, [PULL]: pullOf({ requested: [A1] }), [REVIEWS]: reviewsBy(A2) });
      t("⭐ idempotent — the seat's hand-off already made: one approver requested and the other already reviewed — ZERO writes beyond the mutation, the row says nothing to send, exit 0", [covered.exit, writes(covered.seen).map((s) => s.call), covered.rows[1]?.result], [EXIT_OK, [GRAPHQL], `governed review: Tier H (\`docs/NORTH-STAR.md\`×1) — \`${A1}\`, \`${A2}\` already requested, assigned or reviewed; nothing to send`]);
      // ⚖️ The ADR leg (#33539): a `docs/adr/**` path now carries the low-risk arm, so the relay READS it (the timeline is
      // asked for) — and a diff beside published source still plans Tier H and requests both approvers.
      const adrArm = await runPair(ready(), { ...allowed, [PULL]: pullOf(), ...readied, [FILES]: files('docs/adr/0140-x.md', 'packages/core/src/a.ts'), [REVIEWS]: reviewsBy(), [REQUEST]: requestedAnswer([A1, A2]) });
      t('⚖️ a docs/adr path beside packages/core: the relay reads the arm (timeline GET), still plans Tier H and requests BOTH approvers', [adrArm.exit, adrArm.seen.map((s) => s.call), writes(adrArm.seen)[1]?.body, /^governed review: Tier H \(`docs\/adr\/\*\*`×1\) — requesting .* · low-risk skills arm read: Tier H, fail closed — a path outside skills wording and prose: packages\/core\/src\/a\.ts/.test(adrArm.rows[1]?.result ?? '')], [EXIT_OK, [PERM, PULL, GRAPHQL, FILES, PULL, `GET /repos/${REPO}/issues/${N}/timeline`, REVIEWS, REQUEST], { reviewers: [A1, A2] }, true], adrArm.rows.map((r) => r.result).join(' | '));
      const partial = await runPair(ready(), { ...allowed, ...tierH, [PULL]: pullOf({ assignees: [A2] }), [REQUEST]: requestedAnswer([A1]) });
      t('…an assigned approver counts as covered, and only the missing one is requested', [partial.exit, writes(partial.seen).map((s) => [s.call, s.body]).slice(1)], [EXIT_OK, [[REQUEST, { reviewers: [A1] }]]]);
      const readyFailed = await runPair(ready(), { ...allowed, [PULL]: pullOf(), [GRAPHQL]: { status: 200, json: { data: { markPullRequestReadyForReview: { pullRequest: { number: N, isDraft: true } } } } }, [FILES]: files('docs/adr/0140-x.md') });
      t('a pr_ready that did not land runs no follow-up: no file list read, no request', [readyFailed.exit, readyFailed.seen.some((s) => s.call === FILES)], [EXIT_ACTION_FAILED, false]);
      // The refusals.
      const unread = await runPair(ready([{ op: 'comment', issue: 1, body: 'after' }]), { ...allowed, [PULL]: pullOf(), ...readied, [FILES]: { status: 503, json: { message: 'down' } }, [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1 } } });
      t('⛔ an unreadable file list is a FAILED action — the pull is ready (its row landed), the follow-up row names the read, exit 5, the later action never attempted — never a quiet "not governed"', [unread.exit, unread.rows.map((r) => [r.status, r.result.startsWith('FAILED') ? r.result.includes('file list could not be read') : 'landed']), writes(unread.seen).map((s) => s.call), unread.summary.includes('1 later action(s) NOT attempted')], [EXIT_ACTION_FAILED, [[200, 'landed'], [503, true]], [GRAPHQL], true], unread.rows[1]?.result);
      const page = (n) => files(...Array.from({ length: n }, (_, i) => `packages/core/src/f${i}.ts`));
      const twoPages = await runPair(ready(), { ...allowed, [PULL]: pullOf(), ...readied, [FILES]: [page(100), files('docs/NORTH-STAR.md')], [REVIEWS]: reviewsBy(), [REQUEST]: requestedAnswer([A1, A2]) });
      t('the walk reads EVERY page: a governed path on the second page is found, and the pages were asked in order', [twoPages.exit, twoPages.seen.filter((s) => s.call === FILES).length, writes(twoPages.seen).map((s) => s.call)], [EXIT_OK, 2, [GRAPHQL, REQUEST]]);
      const truncated = await runPair(ready(), { ...allowed, [PULL]: pullOf(), ...readied, [FILES]: Array.from({ length: GOVERNED_REVIEW_FILES_PAGE_CAP }, () => page(100)) });
      t('⛔ a walk that would need more than the page cap is a FAILED action naming the cap — a truncated list is a subset, never "nothing governed"', [truncated.exit, truncated.seen.filter((s) => s.call === FILES).length, truncated.rows[1]?.result.includes(`${GOVERNED_REVIEW_FILES_PAGE_CAP}-page cap`)], [EXIT_ACTION_FAILED, GOVERNED_REVIEW_FILES_PAGE_CAP, true], truncated.rows[1]?.result);
      const short = await runPair(ready(), { ...allowed, ...tierH, [REQUEST]: requestedAnswer([A1]) });
      t('⛔ a 201 whose answer lists fewer reviewers than sent is a FAILED action naming the one not requested — never a quiet partial', [short.exit, short.rows[2]?.result.includes(`${A2} not requested`), short.rows[2]?.result.includes(`lists ${A1}`)], [EXIT_ACTION_FAILED, true, true], short.rows[2]?.result);
      const refused = await runPair(ready(), { ...allowed, ...tierH, [REQUEST]: { status: 422, json: { message: 'Reviews may only be requested from collaborators.' } } });
      t("a refused request is a FAILED action with the platform's sentence, the pull already ready", [refused.exit, refused.rows.map((r) => r.status), refused.rows[2]?.result.includes('Reviews may only be requested from collaborators')], [EXIT_ACTION_FAILED, [200, 200, 422], true]);
      const noPull = await runPair(ready(), { ...allowed, ...tierH, [PULL]: [pullOf(), { status: 503, json: { message: 'down' } }] });
      const noReviews = await runPair(ready(), { ...allowed, ...tierH, [REVIEWS]: { status: 503, json: { message: 'down' } } });
      t('an unreadable pull or review list on a Tier H hit is FAILED naming the read — never a request sent blind, never a quiet skip', [noPull.exit, noPull.rows[1]?.result.includes('could not be re-read'), noReviews.exit, noReviews.rows[1]?.result.includes('reviews could not be read'), [...noPull.seen, ...noReviews.seen].some((s) => s.call === REQUEST)], [EXIT_ACTION_FAILED, true, EXIT_ACTION_FAILED, true, false]);
      // The `workflows` split (#31538's ruling C on the relay): the queue guard's own reading, merge base → head, through an injected git seam.
      const WF = '.github/workflows/ci.yml';
      const WF_BASE = ['name: CI', 'on:', '  pull_request:', 'jobs:', '  build:', '    name: Build Core', '    runs-on: ubuntu-latest', '    timeout-minutes: 20', '    steps:', '      - uses: actions/checkout@v4', '      - run: pnpm build', ''].join('\n');
      const [MB, TIP, HEAD_S, HEAD_H] = ['d', 'e', '5', '6'].map((c) => c.repeat(40));
      const wfTrees = new Map([[MB, { [WF]: WF_BASE }], [TIP, { [WF]: WF_BASE }], [HEAD_S, { [WF]: WF_BASE.replace('timeout-minutes: 20', 'timeout-minutes: 30') }], [HEAD_H, { [WF]: WF_BASE.replace('jobs:\n', 'permissions:\n  contents: write\njobs:\n') }]]);
      const COMPARE = (head) => `GET /repos/${REPO}/compare/${TIP}...${head}`;
      const wfPull = (head) => ({ status: 200, json: { ...pullOf().json, head: { sha: head }, base: { sha: TIP } } });
      const wfAnswers = (head, extra = {}) => ({ ...allowed, ...readied, [PULL]: wfPull(head), [FILES]: files(WF), [REVIEWS]: reviewsBy(), [REQUEST]: requestedAnswer([A1, A2]), [COMPARE(head)]: { status: 200, json: { merge_base_commit: { sha: MB } } }, ...extra });
      // The checkout: `present` the commits it holds, `fetchable` what a fetch brings; `throwOn` an argv[0] that throws.
      const fakeGit = (calls, { present = [], fetchable = [...wfTrees.keys()], remote = `https://github.com/${REPO}`, throwOn = null } = {}) => {
        const held = new Set(present);
        return (argv) => {
          calls.push(argv.join(' '));
          if (argv[0] === throwOn) throw new Error(`fatal: ${throwOn} refused`);
          if (argv[0] === 'remote') return `${remote}\n`;
          if (argv[0] === 'cat-file') {
            if (!held.has(argv[2].replace('^{commit}', ''))) throw new Error('fatal: Not a valid object name');
            return '';
          }
          if (argv[0] === 'fetch') {
            for (const sha of argv.slice(4)) if (fetchable.includes(sha)) held.add(sha);
            return '';
          }
          if (argv[0] === 'ls-tree') {
            // `ls-tree -r -z --name-only REV -- DIRS`: names NUL-separated, as readWorkflowDiff asks for them.
            const tree = held.has(argv[4]) ? wfTrees.get(argv[4]) : null;
            if (!tree) throw new Error(`fatal: not a tree object: ${argv[4]}`);
            const dirs = argv.slice(6).map((d) => (d.endsWith('/') ? d : `${d}/`));
            return Object.keys(tree).filter((p) => dirs.some((d) => p.startsWith(d))).join('\0');
          }
          if (argv[0] === 'show') {
            const at = argv[1].indexOf(':');
            const text = wfTrees.get(argv[1].slice(0, at))?.[argv[1].slice(at + 1)];
            if (text === undefined) throw new Error(`fatal: path does not exist: ${argv[1]}`);
            return text;
          }
          throw new Error(`unexpected git ${argv.join(' ')}`);
        };
      };
      const sRead = { measured: true, reason: null, base: MB, head: HEAD_S, files: [{ path: WF, tier: GOVERNED_TIER_S, reasons: [] }] };
      t('the plan with a reading: a MEASURED S reading moves the workflows row to S; no reading, or an unmeasured one, keeps the path-only H', [planPair({ paths: [WF], repo: REPO, workflowDiff: sRead }).tier, planPair({ paths: [WF], repo: REPO }).tier, planPair({ paths: [WF], repo: REPO, workflowDiff: { measured: false, reason: 'x', files: [] } }).tier], [GOVERNED_TIER_S, GOVERNED_TIER_H, GOVERNED_TIER_H]);
      const sCalls = [];
      const wfS = await runPair(ready(), wfAnswers(HEAD_S), { git: fakeGit(sCalls, { present: [TIP] }) });
      t('⭐ tier-s-workflow-pull-requests-no-one: a workflow-only pull whose reading (merge base → head) says S — the compare read, the two missing commits fetched by sha at depth 1, NO reviews read, NO request, exit 0, the row naming the reading', [wfS.exit, writes(wfS.seen).map((s) => s.call), wfS.seen.some((s) => s.call === REVIEWS), wfS.seen.filter((s) => s.call === COMPARE(HEAD_S)).length, sCalls.filter((c) => c.startsWith('fetch')), wfS.rows[1]?.result], [EXIT_OK, [GRAPHQL], false, 1, [`fetch --no-tags --depth=1 origin ${MB} ${HEAD_S}`], `governed review: Tier S (\`.github/workflows/**\`×1) lands on a seat's review of record — no review requested · workflow split read (merge base ${MB.slice(0, 12)} → head ${HEAD_S.slice(0, 12)}): \`${WF}\` S`], wfS.logs.join(' | '));
      const wfH = await runPair(ready(), wfAnswers(HEAD_H), { git: fakeGit([], { present: [MB, HEAD_H] }) });
      t('⭐ h-reading-workflow-pull-requests: a reading that says H (a permissions block added) requests both approvers, and the row names the reason', [wfH.exit, writes(wfH.seen).slice(1).map((s) => [s.call, s.body]), wfH.rows[1]?.result.includes(`\`${WF}\` H (a \`permissions:\` block added, changed or removed)`)], [EXIT_OK, [[REQUEST, { reviewers: [A1, A2] }]], true], wfH.rows[1]?.result);
      const unreadable = {
        'no checkout': await runPair(ready(), wfAnswers(HEAD_S)),
        'a commit the fetch cannot bring': await runPair(ready(), wfAnswers(HEAD_S), { git: fakeGit([], { fetchable: [MB] }) }),
        'git throwing': await runPair(ready(), wfAnswers(HEAD_S), { git: fakeGit([], { throwOn: 'remote' }) }),
        'a fetch that throws': await runPair(ready(), wfAnswers(HEAD_S), { git: fakeGit([], { throwOn: 'fetch' }) }),
        'a checkout of another repository': await runPair(ready(), wfAnswers(HEAD_S), { git: fakeGit([], { remote: 'https://github.com/objectstack-ai/objectui.git' }) }),
        'a refused compare': await runPair(ready(), wfAnswers(HEAD_S, { [COMPARE(HEAD_S)]: { status: 404, json: { message: 'Not Found' } } }), { git: fakeGit([], { present: [MB, HEAD_S] }) }),
      };
      t('⛔ unreadable-workflow-pull-requests: no checkout, a commit missing after the fetch, git throwing, a fetch that throws, a checkout of another repository or a refused compare — each requests BOTH approvers exactly as today, and its row says UNREAD with the fail-closed words', Object.entries(unreadable).map(([k, r]) => [k, r.exit, writes(r.seen).map((s) => s.call), r.rows[1]?.result.includes('workflow split UNREAD') && r.rows[1]?.result.includes('fail closed, the path-only tier H stands')]), Object.keys(unreadable).map((k) => [k, EXIT_OK, [GRAPHQL, REQUEST], true]), Object.values(unreadable).map((r) => r.rows[1]?.result).join(' | '));
      const mixedCalls = [];
      const mixed = await runPair(ready(), wfAnswers(HEAD_S, { [FILES]: files(WF, '.claude/agents/os-dev.md') }), { git: fakeGit(mixedCalls, { present: [MB, HEAD_S] }) });
      t('⛔ mixed-workflow-pull-requests: a workflow edit beside another governed row (.claude/**) is never split — no compare, no git, both requested, the row naming the other row', [mixed.exit, mixed.seen.some((s) => s.call.includes('/compare/')), mixedCalls.length, writes(mixed.seen).map((s) => s.call), mixed.rows[1]?.result.includes('· workflow split not read: another governed row is hit too (`.claude/**`), so the path-only tier stands')], [EXIT_OK, false, 0, [GRAPHQL, REQUEST], true], mixed.rows[1]?.result);
      const UI = 'objectstack-ai/objectui';
      const uiN = (p) => p.replace(REPO, UI);
      const uiCalls = [];
      const ui = await runPair({ ...ready(), repo: UI }, { [uiN(PERM)]: allowed[PERM], ...readied, [uiN(PULL)]: wfPull(HEAD_S), [uiN(FILES)]: files(WF), [uiN(REVIEWS)]: reviewsBy(), [uiN(REQUEST)]: requestedAnswer([A1, A2]) }, { git: fakeGit(uiCalls, { present: [MB, HEAD_S] }) });
      t('⛔ objectui-workflow-pull-requests: a workflow pull on a repository outside split.repos (objectui; cloud alike) is not read — no compare, no git, both requested, the row naming split.repos', [ui.exit, ui.seen.some((s) => s.call.includes('/compare/')), uiCalls.length, writes(ui.seen).map((s) => s.call), ui.rows[1]?.result.endsWith('· workflow split not read: objectui is not in the row\'s split.repos (objectstack), so the path-only tier stands')], [EXIT_OK, false, 0, [GRAPHQL, uiN(REQUEST)], true], ui.rows[1]?.result);
      const UI_REPO = 'objectstack-ai/objectui';
      const uiRepo = (p) => p.replace(REPO, UI_REPO);
      // The low-risk skills arm (#33501's ruling on the relay): the arm's own reading — the pull answer, the file walk's statuses,
      // the timeline, the changesets and the catalog modes from the checkout — and the arm's own verdict; no approver on Tier S.
      const SK = 'skills/objectstack-data/SKILL.md';
      const CS = '.changeset/33540-skills-wording.md';
      const CS_TEXT = "---\n'@objectstack/skills': patch\n---\n\nskills: wording\n\nClause-②: no\nMetadata-protocol: none\n";
      const LOW_BODY = 'Fixes #1\n\nClause-②: no\nMetadata-protocol: none\n';
      const [ARM_TIP, ARM_HEAD] = ['a', 'b'].map((c) => c.repeat(40));
      const sameRepo = { repo: { full_name: REPO } };
      const armPullJson = (over = {}) => ({ ...pullOf().json, body: LOW_BODY, labels: [], head: { sha: ARM_HEAD, ...sameRepo }, base: { sha: ARM_TIP, ref: 'main', ...sameRepo }, ...over });
      // The arm's record stage, read and favourable — a record on the head whose line reads `no`, a card never
      // labelled `security` — unless a case overrides a half (`null` hands that half in unread: the arm's `pending`).
      const stageRecord = (over = {}) => ({ measured: true, reason: null, located: 'found', where: 'PR', id: 900, carried: null, securityTouching: { state: 'read', value: 'no' }, tierDeclared: false, recordLeg: { state: 'stands', reason: null }, ...over });
      const stageCard = (over = {}) => ({ measured: true, reason: null, card: 1, labels: [], timeline: { measured: true, reason: null, events: [] }, others: { measured: true, reason: null, cards: [] }, ...over });
      const lowRead = (paths, over = {}) => pullLowRiskReading(armPullJson(over.pull ?? {}), paths, {
        timeline: { measured: true, reason: null, events: over.events ?? [] },
        changesets: { measured: true, reason: null, files: paths.filter((p) => p.startsWith('.changeset/')).map((path) => ({ path, text: over.csText ?? CS_TEXT })) },
        catalogFiles: { measured: true, reason: null, files: paths.filter((p) => p.startsWith('skills/')).map((path) => ({ path, status: over.status ?? 'modified', oldMode: '100644', mode: '100644' })) },
        record: over.record === undefined ? stageRecord() : over.record,
        cardLabels: over.cardLabels === undefined ? stageCard() : over.cardLabels,
      });
      const armPlan = (paths, reading) => planPair({ paths, repo: REPO, lowRisk: reading });
      t('⭐ the plan with the arm: a low-risk skills-wording pull read by the arm is Tier S and plans NO approver; no reading, or one not measured, keeps the path-only H and plans both', [armPlan([SK, CS], lowRead([SK, CS])), armPlan([SK, CS], null), armPlan([SK, CS], { measured: false, reason: 'x' }), armPlan([SK, CS], pullLowRiskReading(armPullJson(), [SK, CS]))].map((p) => [p.tier, p.toRequest]), [[GOVERNED_TIER_S, []], [GOVERNED_TIER_H, [A1, A2]], [GOVERNED_TIER_H, [A1, A2]], [GOVERNED_TIER_H, [A1, A2]]]);
      const SEC = 'skills/objectstack-security/SKILL.md';
      const variants = {
        'Clause-②: yes': armPlan([SK, CS], lowRead([SK, CS], { pull: { body: LOW_BODY.replace('Clause-②: no', 'Clause-②: yes') } })),
        'a security label': armPlan([SK, CS], lowRead([SK, CS], { pull: { labels: [{ name: 'security' }] } })),
        'a security label removed': armPlan([SK, CS], lowRead([SK, CS], { events: [{ event: 'unlabeled', label: { name: 'security' } }] })),
        'a security-named catalog path': armPlan([SEC, CS], lowRead([SEC, CS])),
        'an added catalog file': armPlan([SK, CS], lowRead([SK, CS], { status: 'added' })),
        'a non-skills changeset': armPlan([SK, CS], lowRead([SK, CS], { csText: CS_TEXT.replace("'@objectstack/skills': patch", "'@objectstack/skills': patch\n'@objectstack/spec': patch") })),
        'a package path beside it': armPlan([SK, CS, 'packages/core/src/a.ts'], lowRead([SK, CS, 'packages/core/src/a.ts'])),
      };
      t('⛔ the same pull with Clause-② yes, a security label (now or removed), a security-named catalog path, an added catalog file, a changeset releasing more than the skills catalog, or a package path beside it plans BOTH approvers', Object.entries(variants).map(([k, p]) => [k, p.tier, p.toRequest]), Object.keys(variants).map((k) => [k, GOVERNED_TIER_H, [A1, A2]]), Object.values(variants).map((p) => lowRiskReadingText(p)).join(' | '));
      const stageVariants = {
        'a record without the line': [armPlan([SK, CS], lowRead([SK, CS], { record: stageRecord({ securityTouching: { state: 'missing' } }) })), 'its contract-review record (PR comment 900) carries no `Security-touching:` line'],
        'a record reading yes': [armPlan([SK, CS], lowRead([SK, CS], { record: stageRecord({ securityTouching: { state: 'read', value: 'yes' } }) })), 'reads `Security-touching: yes`'],
        'a doubled line': [armPlan([SK, CS], lowRead([SK, CS], { record: stageRecord({ securityTouching: { state: 'unreadable', reason: 'it carries 2 `Security-touching:` lines, and a record states exactly one' } }) })), 'is unreadable: it carries 2'],
        'no record on the head': [armPlan([SK, CS], lowRead([SK, CS], { record: stageRecord({ located: 'absent', securityTouching: null }) })), 'no contract-review record names this head'],
        'a record not read': [armPlan([SK, CS], lowRead([SK, CS], { record: { measured: false, reason: 'HTTP 502' } })), 'its contract-review record was not read (HTTP 502)'],
        // #35612: the record leg on the same comment, as the queue reads it — a FAIL or a record below its tier.
        'a FAIL record reading no': [armPlan([SK, CS], lowRead([SK, CS], { record: stageRecord({ recordLeg: { state: 'not-pass', reason: 'it reads FAIL' } }) })), 'does not read a clean PASS: it reads FAIL'],
        'a record below its tier': [armPlan([SK, CS], lowRead([SK, CS], { record: stageRecord({ recordLeg: { state: 'below-tier', reason: null } }) })), "does not stand at its face's tier"],
        'a security label on the card': [armPlan([SK, CS], lowRead([SK, CS], { cardLabels: stageCard({ labels: ['security'] }) })), 'its card #1 carries the `security` label'],
        'a security label removed from the card': [armPlan([SK, CS], lowRead([SK, CS], { cardLabels: stageCard({ timeline: { measured: true, reason: null, events: [{ event: 'unlabeled', label: { name: 'security' } }] } }) })), 'the timeline of its card #1 shows the `security` label removed'],
        'a card nobody could name': [armPlan([SK, CS], lowRead([SK, CS], { cardLabels: { measured: false, reason: 'no card could be derived for it — its body names no card' } })), 'the labels of its card were not read (no card could be derived for it'],
        'the record stage not read at all': [armPlan([SK, CS], lowRead([SK, CS], { record: null, cardLabels: null })), 'its contract-review record and the labels of its card were not read'],
      };
      t('⛔ the plan with the arm\'s record stage: a record that lacks the line, reads yes, doubles it, is absent or unread, a card carrying `security` or stripped of it, a card nobody could name, or a stage not read at all plans BOTH approvers, and the words name the reason', Object.entries(stageVariants).map(([k, [plan, why]]) => [k, plan.tier, plan.toRequest, lowRiskReadingText(plan).includes(why)]), Object.keys(stageVariants).map((k) => [k, GOVERNED_TIER_H, [A1, A2], true]), Object.values(stageVariants).map(([plan]) => lowRiskReadingText(plan)).join(' | '));
      t('the arm words: Tier S names the ruling; Tier H lists every reason; no arm row adds nothing', [lowRiskReadingText(armPlan([SK, CS], lowRead([SK, CS]))), lowRiskReadingText(variants['a security label']).includes('the PR carries the `security` label'), lowRiskReadingText(planPair({ paths: ['AGENTS.md'], repo: REPO }))], [` · low-risk skills arm read: Tier S (${LOW_RISK_ARM_RULING})`, true, '']);
      t('lowRiskArmReadable: catalog rows alone in objectstack are read; another row beside them, or a repository outside lowRisk.repos, is not — with the words why; a non-arm plan says nothing', [lowRiskArmReadable(planPair({ paths: [SK, 'ui/skills/x/SKILL.md'], repo: REPO })), lowRiskArmReadable(planPair({ paths: [SK, 'AGENTS.md'], repo: REPO })).read, lowRiskArmReadable(planPair({ paths: [SK], repo: 'objectstack-ai/objectui' })).why, lowRiskArmReadable(planPair({ paths: ['AGENTS.md'], repo: REPO }))], [{ read: true, why: null }, false, "objectui is not in the row's lowRisk.repos (objectstack), so the path-only tier stands", { read: false, why: null }]);

      // The run: pr_ready on the pull through a fake platform and a fake checkout.
      const ARM_COMPARE = `GET /repos/${REPO}/compare/${ARM_TIP}...${ARM_HEAD}`;
      const TIMELINE = `GET /repos/${REPO}/issues/${N}/timeline`;
      const armFiles = (...rows) => files(...rows.map((r) => (typeof r === 'string' ? { filename: r, status: 'modified' } : r)));
      // The arm's record stage on the platform: the review of record on the pull's thread, by the relay's own login,
      // and card #1 (the body's `Fixes #1`) with its thread, its labels and its timeline.
      const armRecognisers = await loadRecordRecognisers();
      const { CONTRACT_REVIEW_TIER_NAME: AT_TIER } = await import('../record-recognisers.mjs');
      const reviewOfRecord = (line = LOW_RISK_RECORD_LINE, over = {}) => ({
        id: 900, created_at: '2026-11-15T04:00:00Z', user: { login: armRecognisers.trustedAuthors?.[0] ?? '(relay unread)' },
        body: ['## Contract review', '', `Served-tier: \`${AT_TIER}\``, `Head-sha: \`${ARM_HEAD}\``, 'Reviewed-by: `session_01SEAT`', ...(line === null ? [] : [line]), '', '**VERDICT: PASS**'].join('\n'), ...over,
      });
      const THREAD = (n) => `GET /repos/${REPO}/issues/${n}/comments`;
      const CARD_LABELS = `GET /repos/${REPO}/issues/1/labels`;
      const CARD_TIMELINE = `GET /repos/${REPO}/issues/1/timeline`;
      const STAGE_READS = [THREAD(N), THREAD(1), CARD_LABELS, CARD_TIMELINE];
      const stageAnswers = ({ rows = [reviewOfRecord()], cardRows = [], labels = [], events = [] } = {}) => ({ [THREAD(N)]: { status: 200, json: rows }, [THREAD(1)]: { status: 200, json: cardRows }, [CARD_LABELS]: { status: 200, json: labels.map((name) => ({ name })) }, [CARD_TIMELINE]: { status: 200, json: events } });
      const armAnswers = (extra = {}) => ({ ...allowed, ...readied, [PULL]: { status: 200, json: armPullJson() }, [FILES]: armFiles(SK, CS), [TIMELINE]: { status: 200, json: [] }, [ARM_COMPARE]: { status: 200, json: { merge_base_commit: { sha: ARM_TIP }, ahead_by: 2 } }, [REVIEWS]: reviewsBy(), [REQUEST]: requestedAnswer([A1, A2]), ...stageAnswers(), ...extra });
      // The checkout: `fetched` once the fetch ran (or `present` from the start); the merge base answers ARM_TIP; modes and texts per commit.
      const armGit = (calls, { present = [ARM_TIP], fetchable = true, remote = `https://github.com/${REPO}`, throwOn = null, modes = {} } = {}) => {
        const held = new Set(present);
        const trees = { [ARM_TIP]: { [SK]: '100644' }, [ARM_HEAD]: { [SK]: modes[SK] ?? '100644', [CS]: '100644' } };
        return (argv) => {
          calls.push(argv.join(' '));
          if (argv[0] === throwOn) throw new Error(`fatal: ${throwOn} refused`);
          if (argv[0] === 'remote') return `${remote}\n`;
          if (argv[0] === 'fetch') {
            if (fetchable) held.add(argv.at(-1));
            return '';
          }
          if (argv[0] === 'cat-file') {
            if (!held.has(argv[2].replace('^{commit}', ''))) throw new Error('fatal: Not a valid object name');
            return '';
          }
          if (argv[0] === 'merge-base') {
            if (!held.has(argv[1]) || !held.has(argv[2])) throw new Error('fatal: no merge base');
            return `${ARM_TIP}\n`;
          }
          if (argv[0] === 'ls-tree') {
            const mode = trees[argv[1]]?.[argv[3]];
            return mode ? `${mode} blob ${'c'.repeat(40)}\t${argv[3]}\n` : '';
          }
          if (argv[0] === 'show') {
            const [sha, path] = [argv[1].slice(0, 40), argv[1].slice(41)];
            if (sha !== ARM_HEAD || path !== CS || !held.has(sha)) throw new Error(`fatal: path does not exist: ${argv[1]}`);
            return CS_TEXT;
          }
          throw new Error(`unexpected git ${argv.join(' ')}`);
        };
      };
      const lowCalls = [];
      const low = await runPair(ready(), armAnswers(), { git: armGit(lowCalls) });
      t('⭐ low-risk-skills-pull-requests-no-one: a skills-wording pull the arm reads as Tier S — the timeline and the compare read, the head fetched by sha at depth ahead_by + 1, then the record stage read once (the pull\'s thread, the card\'s thread, its labels and its timeline, on the relay token), NO reviews read, NO request, exit 0, the row naming the arm and its ruling', [low.exit, writes(low.seen).map((s) => s.call), low.seen.some((s) => s.call === REVIEWS), low.seen.filter((s) => s.call === TIMELINE).length, low.seen.map((s) => s.call).filter((c) => STAGE_READS.includes(c)), low.seen.filter((s) => STAGE_READS.includes(s.call)).every((s) => s.auth === `Bearer ${TOKEN}`), lowCalls.filter((c) => c.startsWith('fetch')), low.rows[1]?.result], [EXIT_OK, [GRAPHQL], false, 1, STAGE_READS, true, [`fetch --no-tags --depth=3 origin ${ARM_HEAD}`], `governed review: Tier S (\`skills/**\`×1) lands on a seat's review of record — no review requested · low-risk skills arm read: Tier S (${LOW_RISK_ARM_RULING})`], low.logs.join(' | '));
      // ⛔ The record stage on the relay: an arm pull whose record lacks the line reads Tier H, and so does each other
      // way the stage can fail — both approvers requested, as the path-only plan, the row naming the reason.
      const stageRun = (stage, extra = {}) => runPair(ready(), armAnswers({ ...stageAnswers(stage), ...extra }), { git: armGit([]) });
      const stageH = {
        'a record that LACKS the line': [await stageRun({ rows: [reviewOfRecord(null)] }), 'its contract-review record (PR comment 900) carries no `Security-touching:` line'],
        'a record reading yes': [await stageRun({ rows: [reviewOfRecord('Security-touching: yes')] }), '(PR comment 900) reads `Security-touching: yes`'],
        'a record with the line twice': [await stageRun({ rows: [reviewOfRecord(`${LOW_RISK_RECORD_LINE}\n${LOW_RISK_RECORD_LINE}`)] }), 'is unreadable: it carries 2 `Security-touching:` lines'],
        'no record on the head': [await stageRun({ rows: [] }), 'no contract-review record names this head'],
        'a record by an author the leg does not trust': [await stageRun({ rows: [reviewOfRecord(LOW_RISK_RECORD_LINE, { user: { login: 'some-commenter' } })] }), 'no contract-review record names this head'],
        'a newer record on the head without the line': [await stageRun({ rows: [reviewOfRecord(), reviewOfRecord(null, { id: 901, created_at: '2026-11-15T04:30:00Z' })] }), '(PR comment 901) carries no `Security-touching:` line'],
        'a security label on the card': [await stageRun({ labels: ['tooling', 'security'] }), 'its card #1 carries the `security` label'],
        'a security label removed from the card': [await stageRun({ events: [{ event: 'labeled', label: { name: 'security' } }, { event: 'unlabeled', label: { name: 'security' } }] }), 'the timeline of its card #1 shows the `security` label removed'],
        'a pull that names no card': [await stageRun({}, { [PULL]: { status: 200, json: armPullJson({ body: 'Clause-②: no\nMetadata-protocol: none\n' }) } }), 'the labels of its card were not read (no card could be derived for it'],
        'a thread that does not read': [await stageRun({}, { [THREAD(N)]: { status: 502, json: { message: 'bad gateway' } } }), `its contract-review record was not read (PR #${N}'s comment thread could not be read`],
        'card labels that do not read': [await stageRun({}, { [CARD_LABELS]: { status: 403, json: { message: 'forbidden' } } }), "card #1's labels could not be read"],
        'a card timeline that does not read': [await stageRun({}, { [CARD_TIMELINE]: { status: 502, json: { message: 'bad gateway' } } }), 'the timeline of its card #1 was not read'],
      };
      t('⛔ record-stage-skills-pull-requests: an arm pull whose record LACKS the `Security-touching:` line, reads yes, doubles it, is absent, is by an untrusted author or is shadowed by a newer one without it, whose card carries `security` or had it removed, that names no card, or whose thread, labels or card timeline do not read — each requests BOTH approvers, and its row says Tier H, fail closed, with the reason', Object.entries(stageH).map(([k, [r, why]]) => [k, r.exit, writes(r.seen).map((s) => s.call), r.rows[1]?.result.includes('low-risk skills arm read: Tier H, fail closed') && r.rows[1]?.result.includes(why)]), Object.keys(stageH).map((k) => [k, EXIT_OK, [GRAPHQL, REQUEST], true]), Object.values(stageH).map(([r]) => r.rows[1]?.result).join(' | '));
      // ⛔ Every card the pull NAMES is read on the relay too — a `Part of` beside the `Fixes`, the card the branch is
      // named for — not only the one whose thread may carry its record.
      const ALSO = 7;
      const [ALSO_LABELS, ALSO_TIMELINE] = ['labels', 'timeline'].map((leaf) => `GET /repos/${REPO}/issues/${ALSO}/${leaf}`);
      const alsoCard = (labels = [], events = []) => ({ [ALSO_LABELS]: { status: 200, json: labels.map((name) => ({ name })) }, [ALSO_TIMELINE]: { status: 200, json: events } });
      const partOfPull = { [PULL]: { status: 200, json: armPullJson({ body: `Fixes #1\n\nPart of #${ALSO}\n\nClause-②: no\nMetadata-protocol: none\n` }) } };
      const branchPull = { [PULL]: { status: 200, json: armPullJson({ head: { sha: ARM_HEAD, ref: `claude/issue-${ALSO}-x`, ...sameRepo } }) } };
      const alsoCarries = `card #${ALSO}, which it also names, carries the \`security\` label`;
      const namedH = {
        'a security label on the card a Part of names': [await stageRun({}, { ...partOfPull, ...alsoCard(['security']) }), alsoCarries],
        'a security label on the card the branch is named for': [await stageRun({}, { ...branchPull, ...alsoCard(['tooling', 'Security']) }), alsoCarries],
        'a security label removed from that card': [await stageRun({}, { ...partOfPull, ...alsoCard([], [{ event: 'labeled', label: { name: 'security' } }, { event: 'unlabeled', label: { name: 'security' } }]) }), `the timeline of card #${ALSO}, which it also names, shows the \`security\` label removed`],
        'labels of that card that do not read': [await stageRun({}, { ...partOfPull, ...alsoCard(), [ALSO_LABELS]: { status: 403, json: { message: 'forbidden' } } }), `the labels of card #${ALSO}, which it also names, were not read (card #${ALSO}'s labels could not be read`],
        'a timeline of that card that does not read': [await stageRun({}, { ...branchPull, ...alsoCard(), [ALSO_TIMELINE]: { status: 502, json: { message: 'bad gateway' } } }), `the timeline of card #${ALSO}, which it also names, was not read`],
      };
      t('⛔ named-cards-skills-pull-requests: an arm pull that ALSO names a card — by a `Part of` or by its branch — which carries `security`, had it removed, or whose labels or timeline do not read, requests BOTH approvers, and its row says Tier H, fail closed, naming that card', Object.entries(namedH).map(([k, [r, why]]) => [k, r.exit, writes(r.seen).map((s) => s.call), r.rows[1]?.result.includes('low-risk skills arm read: Tier H, fail closed') && r.rows[1]?.result.includes(why)]), Object.keys(namedH).map((k) => [k, EXIT_OK, [GRAPHQL, REQUEST], true]), Object.values(namedH).map(([r]) => r.rows[1]?.result).join(' | '));
      const twoClean = [await stageRun({}, { ...partOfPull, ...alsoCard() }), await stageRun({}, { ...branchPull, ...alsoCard() })];
      t('⭐ CONTROL: the same two pulls with BOTH cards clean are Tier S with no request, and the second card cost its labels and its timeline after the first', twoClean.map((r) => [r.exit, writes(r.seen).map((s) => s.call), r.rows[1]?.result.endsWith(`low-risk skills arm read: Tier S (${LOW_RISK_ARM_RULING})`), r.seen.map((s) => s.call).filter((c) => [...STAGE_READS, ALSO_LABELS, ALSO_TIMELINE].includes(c))]), twoClean.map(() => [EXIT_OK, [GRAPHQL], true, [...STAGE_READS, ALSO_LABELS, ALSO_TIMELINE]]), twoClean.map((r) => r.rows[1]?.result).join(' | '));
      const onCard = await stageRun({ rows: [], cardRows: [reviewOfRecord(LOW_RISK_RECORD_LINE, { id: 902 })] });
      t('⭐ the record on the CARD thread carries the line as well as one on the pull: Tier S, no request', [onCard.exit, writes(onCard.seen).map((s) => s.call), onCard.rows[1]?.result.endsWith(`low-risk skills arm read: Tier S (${LOW_RISK_ARM_RULING})`)], [EXIT_OK, [GRAPHQL], true], onCard.rows[1]?.result);
      const stageFor = (loadRecognisers) => lowRiskReadingFor({ repo: REPO, pull: N, paths: [SK, CS], files: armFiles(SK, CS).json, pr: armPullJson(), api: 'https://api.github.test', t: { fetch: platform(armAnswers(), []), token: TOKEN }, git: armGit([]), ...(loadRecognisers ? { loadRecognisers } : {}) });
      const [stageLoaded, stageThrew, stageUnavailable] = [await stageFor(), await stageFor(async () => { throw new Error('ERR_MODULE_NOT_FOUND'); }), await stageFor(async () => ({ available: false, reason: 'the recognisers would not load' }))];
      t('⛔ lowRiskReadingFor: recognisers that load give the stage its two readings; a load that throws or answers unavailable is NOT MEASURED on both halves, never a pass', [[stageLoaded.record?.located, stageLoaded.record?.securityTouching, stageLoaded.cardLabels?.card, armPlan([SK, CS], stageLoaded).tier], [stageThrew.record, stageThrew.cardLabels?.measured, armPlan([SK, CS], stageThrew).tier], [stageUnavailable.record, armPlan([SK, CS], stageUnavailable).tier]],
        [['found', { state: 'read', value: 'no' }, 1, GOVERNED_TIER_S], [{ measured: false, reason: 'the recogniser load threw: ERR_MODULE_NOT_FOUND' }, false, GOVERNED_TIER_H], [{ measured: false, reason: 'the recognisers would not load' }, GOVERNED_TIER_H]]);
      const secLabel = await runPair(ready(), armAnswers({ [PULL]: { status: 200, json: armPullJson({ labels: [{ name: 'security' }] }) } }), { git: armGit([]) });
      const added = await runPair(ready(), armAnswers({ [FILES]: armFiles({ filename: SK, status: 'added' }, CS) }), { git: armGit([]) });
      const symlinked = await runPair(ready(), armAnswers(), { git: armGit([], { modes: { [SK]: '120000' } }) });
      t('the record stage is read only when every pull-read condition holds: a pull the arm reads H on its own label, an added file or a symlink reads no thread and no card label', [secLabel, added, symlinked].map((r) => r.seen.filter((s) => STAGE_READS.includes(s.call)).length), [0, 0, 0]);
      t('⭐ h-reading-skills-pull-requests: the same pull with a security label, an added catalog file, or a catalog path turned symlink requests BOTH approvers, and its row names the reason', [[secLabel, 'the `security` label'], [added, 'added, deleted or renamed'], [symlinked, 'not a regular file at both ends']].map(([r, why]) => [r.exit, writes(r.seen).map((s) => s.call), r.rows[1]?.result.includes('low-risk skills arm read: Tier H, fail closed') && r.rows[1]?.result.includes(why)]), [0, 1, 2].map(() => [EXIT_OK, [GRAPHQL, REQUEST], true]), [secLabel, added, symlinked].map((r) => r.rows[1]?.result).join(' | '));
      const armUnread = {
        'no checkout': [await runPair(ready(), armAnswers()), 'no checkout was handed to this run'],
        'an unread timeline': [await runPair(ready(), armAnswers({ [TIMELINE]: { status: 502, json: { message: 'bad gateway' } } }), { git: armGit([]) }), 'its timeline was not read'],
        'a refused compare': [await runPair(ready(), armAnswers({ [ARM_COMPARE]: { status: 404, json: { message: 'Not Found' } } }), { git: armGit([]) }), 'the merge base and the head'],
        'a head past the fetch cap': [await runPair(ready(), armAnswers({ [ARM_COMPARE]: { status: 200, json: { merge_base_commit: { sha: ARM_TIP }, ahead_by: LOW_RISK_FETCH_DEPTH_CAP } } }), { git: armGit([]) }), `beyond the relay's ${LOW_RISK_FETCH_DEPTH_CAP}-commit fetch`],
        'a checkout of another repository': [await runPair(ready(), armAnswers(), { git: armGit([], { remote: 'https://github.com/objectstack-ai/objectui.git' }) }), 'not objectstack-ai/objectstack'],
        'a fetch that throws': [await runPair(ready(), armAnswers(), { git: armGit([], { throwOn: 'fetch' }) }), 'git could not read'],
        'a head the fetch cannot bring': [await runPair(ready(), armAnswers(), { git: armGit([], { fetchable: false }) }), 'not in this checkout'],
        'a pull answer with no head sha': [await runPair(ready(), armAnswers({ [PULL]: { status: 200, json: armPullJson({ head: { ...sameRepo } }) } }), { git: armGit([]) }), "head or base sha could not be read"],
      };
      t('⛔ unreadable-skills-pull-requests: no checkout, an unread timeline, a refused compare, a head past the fetch cap, a checkout of another repository, a fetch that throws, a head the fetch cannot bring, or no head sha — each requests BOTH approvers exactly as today, and its row says Tier H, fail closed, with the reason', Object.entries(armUnread).map(([k, [r, why]]) => [k, r.exit, writes(r.seen).map((s) => s.call), r.rows[1]?.result.includes('low-risk skills arm read: Tier H, fail closed') && r.rows[1]?.result.includes(why)]), Object.keys(armUnread).map((k) => [k, EXIT_OK, [GRAPHQL, REQUEST], true]), Object.values(armUnread).map(([r]) => r.rows[1]?.result).join(' | '));
      const armMixedCalls = [];
      const armMixed = await runPair(ready(), armAnswers({ [FILES]: armFiles(SK, CS, '.claude/agents/os-dev.md') }), { git: armGit(armMixedCalls) });
      t('⛔ mixed-skills-pull-requests: a skills edit beside another governed row (.claude/**) is not read — no timeline, no compare, no git, both requested, the row naming the other row', [armMixed.exit, armMixed.seen.some((s) => s.call === TIMELINE || s.call === ARM_COMPARE), armMixedCalls.length, writes(armMixed.seen).map((s) => s.call), armMixed.rows[1]?.result.includes('· low-risk skills arm not read: another governed row is hit too (`.claude/**`), so the path-only tier stands')], [EXIT_OK, false, 0, [GRAPHQL, REQUEST], true], armMixed.rows[1]?.result);
      const armUiCalls = [];
      const armUi = await runPair({ ...ready(), repo: UI_REPO }, { [uiRepo(PERM)]: allowed[PERM], ...readied, [uiRepo(PULL)]: { status: 200, json: armPullJson() }, [uiRepo(FILES)]: armFiles(SK, CS), [uiRepo(REVIEWS)]: reviewsBy(), [uiRepo(REQUEST)]: requestedAnswer([A1, A2]) }, { git: armGit(armUiCalls) });
      t('⛔ objectui-skills-pull-requests: a skills pull on a repository outside lowRisk.repos is not read — no timeline, no compare, no git, both requested, the row naming lowRisk.repos', [armUi.exit, armUi.seen.some((s) => s.call.includes('/timeline') || s.call.includes('/compare/')), armUiCalls.length, writes(armUi.seen).map((s) => s.call), armUi.rows[1]?.result.endsWith("· low-risk skills arm not read: objectui is not in the row's lowRisk.repos (objectstack), so the path-only tier stands")], [EXIT_OK, false, 0, [GRAPHQL, uiRepo(REQUEST)], true], armUi.rows[1]?.result);
      t('no annotation is emitted for the follow-up — pr_ready is not an annotated op', [both.annotations, authored.logs.some((l) => l.startsWith('::notice'))], [[], false]);

      // ⚖️ The `.claude/**` declaration split on the relay (#35612): the plan chains `applyRuleChangeSplit` on the same
      // reading, so a body declaring `yes`, nothing, or a settings/hooks path plans both approvers, and a declared `none`
      // over a record that verifies it plans nobody. Each pinned with the control one step away.
      const CL = '.claude/skills/pm-dispatch/SKILL.md';
      const RC_BODY = (line) => `Fixes #1\n\nClause-②: no\nMetadata-protocol: none\n${line === null ? '' : `${line}\n`}`;
      const rcRecord = (value = 'none', over = {}) => ({ measured: true, reason: null, located: 'found', where: 'PR', id: 900, carried: null, securityTouching: null, tierDeclared: false, ruleChangeVerified: value === null ? { state: 'missing' } : { state: 'read', value }, ruleChangeCarried: null, recordLeg: { state: 'stands', reason: null }, ...over });
      const rcRead = (line, record = rcRecord()) => pullLowRiskReading(armPullJson({ body: RC_BODY(line) }), [CL], record === null ? {} : { record });
      const rcPlan = (paths, reading) => planPair({ paths, repo: REPO, lowRisk: reading });
      t('⭐ split plan: `Rule-change: none` over a record that verifies it is Tier S and plans NOBODY; the control — the same pull read on its path list alone — plans both', [rcPlan([CL], rcRead('Rule-change: none')), rcPlan([CL], null)].map((p) => [p.tier, p.toRequest, p.ruleChangeVerdict?.declared ?? null]), [[GOVERNED_TIER_S, [], 'none'], [GOVERNED_TIER_H, [A1, A2], null]]);
      const rcVariants = {
        'Rule-change: yes': [rcPlan([CL], rcRead('Rule-change: yes')), 'declares `Rule-change: yes`'],
        'no Rule-change line': [rcPlan([CL], rcRead(null)), 'carries no `Rule-change:` line'],
        'a settings path': [rcPlan(['.claude/settings.json'], rcRead('Rule-change: none')), 'the harness permission set'],
        'a hooks path beside the wording': [rcPlan([CL, '.claude/hooks/guard-main-checkout.sh'], rcRead('Rule-change: none')), 'a harness hook'],
        'none, the record not read yet': [rcPlan([CL], rcRead('Rule-change: none', null)), 'its contract-review record was not read'],
        'none, the record verifying yes': [rcPlan([CL], rcRead('Rule-change: none', rcRecord('yes'))), 'reads `Rule-change-verified: yes`'],
        'none, the record a FAIL': [rcPlan([CL], rcRead('Rule-change: none', rcRecord('none', { recordLeg: { state: 'not-pass', reason: 'it reads FAIL' } }))), 'does not read a clean PASS'],
        'none, AGENTS.md beside it': [rcPlan([CL, 'AGENTS.md'], rcRead('Rule-change: none')), null],
      };
      t('⛔ split plan: `yes`, no line, a settings or hooks path, a record unread, verifying another value or a FAIL, or another Tier H row beside it plans BOTH, and the words name the reason', Object.entries(rcVariants).map(([k, [plan, why]]) => [k, plan.tier, plan.toRequest, why === null || ruleChangeReadingText(plan).includes(why)]), Object.keys(rcVariants).map((k) => [k, GOVERNED_TIER_H, [A1, A2], true]), Object.values(rcVariants).map(([plan]) => ruleChangeReadingText(plan)).join(' | '));
      t('ruleChangeReadable: the split row alone in objectstack is read; another row beside it, a settings/hooks path, or a non-split plan is not — with the words why', [ruleChangeReadable(planPair({ paths: [CL], repo: REPO })), ruleChangeReadable(planPair({ paths: [CL, 'AGENTS.md'], repo: REPO })).why, ruleChangeReadable(planPair({ paths: ['.claude/hooks/x.sh'], repo: REPO })).why?.includes('a harness hook'), ruleChangeReadable(planPair({ paths: ['AGENTS.md'], repo: REPO })), ruleChangeReadable(planPair({ paths: ['ui/.claude/x.md'], repo: REPO }))], [{ read: true, why: null }, 'another governed row is hit too (`AGENTS.md`), so the path-only tier stands', true, { read: false, why: null }, { read: false, why: null }]);
      t('the split words: Tier S names the declared value and the ruling; no split row adds nothing', [ruleChangeReadingText(rcPlan([CL], rcRead('Rule-change: none'))), ruleChangeReadingText(planPair({ paths: ['AGENTS.md'], repo: REPO }))], [` · \`.claude/**\` declaration split read: Tier S on \`Rule-change: none\`, verified on the record (${RULE_CHANGE_RULING})`, '']);

      // The run: pr_ready on a `.claude/**` pull through the fake platform — the body off the pull answer, then the record
      // off the pull's thread (and the card's) through the guard's own reader.
      const rcAnswers = (line, rows, extra = {}) => ({ ...allowed, ...readied, [PULL]: { status: 200, json: armPullJson({ body: RC_BODY(line) }) }, [FILES]: files(CL), [REVIEWS]: reviewsBy(), [REQUEST]: requestedAnswer([A1, A2]), [THREAD(N)]: { status: 200, json: rows }, [THREAD(1)]: { status: 200, json: [] }, ...extra });
      const rcNone = await runPair(ready(), rcAnswers('Rule-change: none', [reviewOfRecord('Rule-change-verified: none')]));
      t('⭐ pr_ready on a `.claude/**` pull declaring `Rule-change: none`, its record on the head verifying it: NO request, both threads read, no card label, the row says Tier S on the declaration', [rcNone.exit, writes(rcNone.seen).map((s) => s.call), [THREAD(N), THREAD(1)].every((c) => rcNone.seen.some((s) => s.call === c)), rcNone.seen.some((s) => s.call === CARD_LABELS || s.call === REVIEWS), rcNone.rows[1]?.result.startsWith('governed review: Tier S (`.claude/**`×1)') && rcNone.rows[1]?.result.includes('declaration split read: Tier S on `Rule-change: none`')], [EXIT_OK, [GRAPHQL], true, false, true], rcNone.rows[1]?.result);
      const rcYes = await runPair(ready(), rcAnswers('Rule-change: yes', [reviewOfRecord('Rule-change-verified: yes')]));
      t('⛔ the control: the same pull declaring `Rule-change: yes` requests BOTH and reads no thread — the body alone decides it', [rcYes.exit, writes(rcYes.seen).map((s) => s.call), writes(rcYes.seen)[1]?.body, rcYes.seen.some((s) => s.call === THREAD(N)), rcYes.rows[1]?.result.includes('declares `Rule-change: yes`')], [EXIT_OK, [GRAPHQL, REQUEST], { reviewers: [A1, A2] }, false, true], rcYes.rows[1]?.result);
      const rcUnverified = await runPair(ready(), rcAnswers('Rule-change: none', [reviewOfRecord('Rule-change-verified: yes')]));
      t('⛔ `Rule-change: none` over a record that verifies `yes` requests BOTH, the row naming the record', [rcUnverified.exit, writes(rcUnverified.seen).map((s) => s.call), rcUnverified.rows[1]?.result.includes('reads `Rule-change-verified: yes`')], [EXIT_OK, [GRAPHQL, REQUEST], true], rcUnverified.rows[1]?.result);
      const rcNoRecord = await runPair(ready(), rcAnswers('Rule-change: none', []));
      t('⛔ `Rule-change: none` with no record on the head yet requests BOTH — the record is what lands it', [rcNoRecord.exit, writes(rcNoRecord.seen).map((s) => s.call), rcNoRecord.rows[1]?.result.includes('no contract-review record names this head')], [EXIT_OK, [GRAPHQL, REQUEST], true], rcNoRecord.rows[1]?.result);

      // ⚖️ hotcrm on the `workflows` row (2026-11-19, card #35321 item 4): a hotcrm workflow pull is Tier H and outside
      // split.repos, so the relay requests the approver there — the row naming split.repos — and the control: an
      // ungoverned hotcrm path requests nobody (#35612 item 5).
      const HOT = 'objectstack-ai/hotcrm';
      const hot = (p) => p.replace(REPO, HOT);
      const HOT_WF = '.github/workflows/ci.yml';
      t('hotcrm plan: a workflow path is Tier H and plans both; an ungoverned path plans nobody', [planPair({ paths: [HOT_WF], repo: HOT }), planPair({ paths: ['packages/crm/src/a.ts'], repo: HOT })].map((p) => [p.repoId, p.tier, p.toRequest]), [['hotcrm', GOVERNED_TIER_H, [A1, A2]], ['hotcrm', null, []]]);
      const hotRun = await runPair({ ...ready(), repo: HOT }, { [hot(PERM)]: allowed[PERM], ...readied, [hot(PULL)]: pullOf(), [hot(FILES)]: files(HOT_WF), [hot(REVIEWS)]: reviewsBy(), [hot(REQUEST)]: requestedAnswer([A1, A2]) });
      t('⭐ hotcrm-workflow-pull-requests: pr_ready on a hotcrm workflow pull requests BOTH at the hotcrm pull, no compare read, the row naming split.repos', [hotRun.exit, writes(hotRun.seen).map((s) => s.call), writes(hotRun.seen)[1]?.body, hotRun.seen.some((s) => s.call.includes('/compare/')), hotRun.rows[1]?.result.endsWith("· workflow split not read: hotcrm is not in the row's split.repos (objectstack), so the path-only tier stands")], [EXIT_OK, [GRAPHQL, hot(REQUEST)], { reviewers: [A1, A2] }, false, true], hotRun.rows[1]?.result);
    }

    // ── the transfer ────────────────────────────────────────────────────────
    battery('the transfer: the sender gated on BOTH repositories, both node ids first, a pull or a moved card refused before the mutation, landing only on the target, the remedy on failure');
    {
      const UI = 'objectstack-ai/objectui';
      const PERM_UI = `GET /repos/${UI}/collaborators/os-support-ai/permission`;
      const issueAt = (repo, extra = {}) => ({ status: 200, json: { number: 7, node_id: 'I_kwDO7', repository_url: `https://api.github.test/repos/${repo}`, ...extra } });
      const landedOn = (where) => ({ data: { transferIssue: { issue: { number: 31, url: `https://github.test/${where}/issues/31`, repository: { nameWithOwner: where } } } } });
      const happyT = {
        ...allowed,
        [PERM_UI]: { status: 200, json: { permission: 'write', role_name: 'maintain' } },
        [`GET /repos/${REPO}/issues/7`]: issueAt(REPO),
        [`GET /repos/${UI}`]: { status: 200, json: { node_id: 'R_kgDOui', full_name: UI } },
        'POST /graphql': { status: 200, json: landedOn(UI) },
      };
      const move = base([{ op: 'transfer', issue: 7, target_repo: UI }]);
      const ok = await run(move, happyT, { file: paceFile });
      t('a transfer gates the sender on the source AND the target, reads the issue and the target, then sends ONE mutation', [ok.exit, ok.seen.map((s) => s.call)], [EXIT_OK, [PERM, PERM_UI, `GET /repos/${REPO}/issues/7`, `GET /repos/${UI}`, 'POST /graphql']], ok.logs.join(' | '));
      t('…with both node ids as its variables, under the transferIssue query', [ok.seen[4]?.body?.variables, ok.seen[4]?.body?.query.includes('transferIssue(')], [{ issueId: 'I_kwDO7', repositoryId: 'R_kgDOui' }, true]);
      t('…and the row reads the new number, url and repository; the summary names both repositories and both roles', [ok.rows[0]?.result, ok.summary.includes(`the token also reaches \`${UI}\``), ok.summary.includes(`write on ${REPO}, maintain on ${UI}`)], [`#31 https://github.test/${UI}/issues/31 (now on ${UI})`, true, true]);
      const noTarget = await run(move, { ...happyT, [PERM_UI]: { status: 200, json: { permission: 'read', role_name: 'read' } } });
      t('⛔ a sender with write on the source but not on the target is refused: exit 4, zero writes, the target named', [noTarget.exit, writes(noTarget.seen).length, noTarget.logs.some((l) => l.includes(`is read on ${UI}`))], [EXIT_SENDER_REFUSED, 0, true]);
      const pullT = await run(move, { ...happyT, [`GET /repos/${REPO}/issues/7`]: issueAt(REPO, { pull_request: { url: 'https://api.github.test/pulls/7' } }) });
      t('a number that is a pull request is refused before the mutation', [pullT.exit, pullT.seen.some((s) => s.call === 'POST /graphql'), pullT.rows[0]?.result], [EXIT_ACTION_FAILED, false, 'a pull request']);
      const already = await run(move, { ...happyT, [`GET /repos/${REPO}/issues/7`]: issueAt(UI, { number: 31 }) });
      t('a card that already answers from another repository (the platform followed its redirect) is refused before the mutation', [already.exit, already.seen.some((s) => s.call === 'POST /graphql'), already.logs.some((l) => l.includes(`it answers from ${UI} as #31 — already transferred`))], [EXIT_ACTION_FAILED, false, true]);
      const uncovered = await run(move, { ...happyT, [`GET /repos/${UI}`]: { status: 404, json: { message: 'Not Found' } } });
      t('a target whose node id cannot be read stops before the mutation, and the summary names the installation remedy', [uncovered.exit, uncovered.seen.some((s) => s.call === 'POST /graphql'), uncovered.summary.includes('Remedy:') && uncovered.summary.includes("objectstack-fleet App's repository access")], [EXIT_ACTION_FAILED, false, true]);
      const denied = await run(move, { ...happyT, 'POST /graphql': { status: 200, json: { data: { transferIssue: null }, errors: [{ message: 'Resource not accessible by integration' }] } } });
      t('a mutation the platform refuses is exit 5 with its sentence, and the remedy in the log and the summary', [denied.exit, denied.rows[0]?.result.includes('Resource not accessible by integration'), denied.logs.some((l) => l.includes('remedy —')), denied.summary.includes('Remedy:')], [EXIT_ACTION_FAILED, true, true, true]);
      const req = OPS.transfer.requests({ op: 'transfer', issue: 7, target_repo: UI })[0];
      t('⛔ an answer that places the card anywhere but the target is not a landing', requestLanded(req, { status: 200, json: landedOn('objectstack-ai/cloud') }).ok, false);
      t('…nor is one that carries no issue', requestLanded(req, { status: 200, json: { data: { transferIssue: { issue: null } } } }).ok, false);
      const plain = await run(base([{ op: 'comment', issue: 1, body: 'x' }]), { ...allowed, [`POST /repos/${REPO}/issues/1/comments`]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('a failure that is not a transfer carries no transfer remedy, and its token reached one repository only', [plain.exit, plain.summary.includes('Remedy:'), plain.summary.includes('the token also reaches')], [EXIT_ACTION_FAILED, false, false]);
    }

    // ── the workflow_dispatch ───────────────────────────────────────────────
    battery('the workflow_dispatch: ONE POST to the dispatch endpoint of the allowlisted file with { ref: main } under the App token, a bodiless 204 lands as accepted, a 422 or 403 is a failed action, no other actions/* request leaves, no annotation');
    {
      const FILE = 'shard-timings-refresh.yml';
      const DISPATCHES = `POST /repos/${REPO}/actions/workflows/${FILE}/dispatches`;
      const start = base([{ op: 'workflow_dispatch', workflow: FILE, ref: 'main' }]);
      const ok = await run(start, { ...allowed, [DISPATCHES]: { status: 204, json: null } }, { file: paceFile });
      t('the one write is POST …/actions/workflows/{file}/dispatches with { ref: main } and nothing else in the body, exit 0', [ok.exit, writes(ok.seen).map((s) => [s.call, s.body])], [EXIT_OK, [[DISPATCHES, { ref: 'main' }]]]);
      t('…under the App token, after the sender gate on the ONE repository the stroke names', [ok.seen.map((s) => s.call), ok.seen.every((s) => s.auth === `Bearer ${TOKEN}`)], [[PERM, DISPATCHES], true]);
      t('a bodiless 204 lands: the row says accepted, the summary row carries 204, and the log counts one request landed', [ok.rows[0]?.status, ok.rows[0]?.result, ok.summary.includes(`| 1 | \`workflow_dispatch\` | \`${DISPATCHES}\` | 204 | accepted (HTTP 204, no body) |`), ok.logs.some((l) => l.includes('1 request(s) landed'))], [204, 'accepted (HTTP 204, no body)', true, true], ok.summary);
      t('⛔ no other actions/* request leaves — no cancel, re-run, delete, cache or artifact call — and no annotation is emitted (the answer carries no run)', [ok.seen.filter((s) => s.call.includes('/actions/') && s.call !== DISPATCHES), ok.annotations, ok.logs.filter((l) => l.startsWith('::'))], [[], [], []]);
      const noTrigger = await run(start, { ...allowed, [DISPATCHES]: { status: 422, json: { message: 'Workflow does not have \'workflow_dispatch\' trigger' } } });
      t('a 422 (the workflow declares no workflow_dispatch trigger, or refuses the ref) is a FAILED action, exit 5, with the platform\'s sentence', [noTrigger.exit, noTrigger.rows[0]?.status, noTrigger.rows[0]?.result.includes('workflow_dispatch\' trigger')], [EXIT_ACTION_FAILED, 422, true]);
      const noGrant = await run(start, { ...allowed, [DISPATCHES]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('a 403 (the token was minted without actions write) is a FAILED action, exit 5, naming the platform\'s sentence', [noGrant.exit, noGrant.rows[0]?.result.includes('Resource not accessible by integration')], [EXIT_ACTION_FAILED, true]);
      const offList = await run(base([{ op: 'workflow_dispatch', workflow: 'release.yml', ref: 'main' }]), allowed);
      t('the validator is the executor\'s gate too: an off-list workflow is refused here with ZERO writes, exit 2', [offList.exit, writes(offList.seen).length], [EXIT_REFUSED, 0]);
    }

    // ── the release.yml refresh ─────────────────────────────────────────────
    battery('the release.yml refresh: ONE POST to its dispatch endpoint carrying { ref: main, inputs: { refresh_version_pr: "true" } } under the App token, landing as accepted; force, false, absent, a string or any other input refused with ZERO requests, exit 2');
    {
      const FILE = 'release.yml';
      const DISPATCHES = `POST /repos/${REPO}/actions/workflows/${FILE}/dispatches`;
      const refresh = (inputs) => base([{ op: 'workflow_dispatch', workflow: FILE, ref: 'main', ...(inputs === undefined ? {} : { inputs }) }]);
      const ok = await run(refresh({ refresh_version_pr: true }), { ...allowed, [DISPATCHES]: { status: 204, json: null } }, { file: paceFile });
      t('the one write is the dispatch call on release.yml with { ref: main, inputs: { refresh_version_pr: "true" } } — the string the platform was measured to take — exit 0', [ok.exit, writes(ok.seen).map((s) => [s.call, s.body])], [EXIT_OK, [[DISPATCHES, { ref: 'main', inputs: { refresh_version_pr: 'true' } }]]]);
      t('…under the App token, after the sender gate on the ONE repository the stroke names', [ok.seen.map((s) => s.call), ok.seen.every((s) => s.auth === `Bearer ${TOKEN}`)], [[PERM, DISPATCHES], true]);
      t('…a bodiless 204 lands as accepted, its summary row naming release.yml\'s dispatch endpoint', [ok.rows[0]?.status, ok.rows[0]?.result, ok.summary.includes(`| 1 | \`workflow_dispatch\` | \`${DISPATCHES}\` | 204 | accepted (HTTP 204, no body) |`)], [204, 'accepted (HTTP 204, no body)', true], ok.summary);
      t('⛔ no other actions/* request leaves and no annotation is emitted', [ok.seen.filter((s) => s.call.includes('/actions/') && s.call !== DISPATCHES), ok.annotations], [[], []]);
      // Every refusal: exit 2 before the sender gate, so ZERO requests of any kind — and the log names the input.
      const refused = async (inputs, needle) => {
        const r = await run(refresh(inputs), { ...allowed, [DISPATCHES]: { status: 204, json: null } });
        return [r.exit, r.seen.length, r.logs.some((l) => l.includes('REFUSED') && l.includes(needle))];
      };
      t('⛔ absent inputs — the publish-repair lane — are refused with zero requests, exit 2, the log naming the one object the relay sends', await refused(undefined, 'actions[0].inputs is required when workflow is "release.yml"'), [EXIT_REFUSED, 0, true]);
      t('⛔ refresh_version_pr false is refused with zero requests, exit 2', await refused({ refresh_version_pr: false }, 'actions[0].inputs.refresh_version_pr must be true'), [EXIT_REFUSED, 0, true]);
      t('⛔ force beside the refresh — true or false — is refused with zero requests, exit 2', [await refused({ refresh_version_pr: true, force: true }, 'actions[0].inputs.force is not an input'), await refused({ refresh_version_pr: true, force: false }, 'actions[0].inputs.force is not an input')], [[EXIT_REFUSED, 0, true], [EXIT_REFUSED, 0, true]]);
      t('⛔ force alone, any other input, and the string "true" are each refused with zero requests, exit 2', [await refused({ force: true }, 'actions[0].inputs.force is not an input'), await refused({ refresh_version_pr: true, dry_run: true }, 'actions[0].inputs.dry_run is not an input'), await refused({ refresh_version_pr: 'true' }, 'must be a JSON boolean')], [[EXIT_REFUSED, 0, true], [EXIT_REFUSED, 0, true], [EXIT_REFUSED, 0, true]]);
      const shard = await run(base([{ op: 'workflow_dispatch', workflow: 'shard-timings-refresh.yml', ref: 'main', inputs: { refresh_version_pr: true } }]), allowed);
      t('⛔ the release entry\'s inputs on the shard-timings refresh — a file whose entry is null — are refused with zero requests, exit 2', [shard.exit, shard.seen.length], [EXIT_REFUSED, 0]);
    }

    // ── the cloud staging deploy ────────────────────────────────────────────
    battery('the cloud staging deploy: ONE POST to cloud\'s deploy-staging.yml dispatch endpoint carrying { ref: main, inputs: { apps: "affected" } } after the sender gate on cloud, landing as accepted; a 422 or 403 from cloud a FAILED action; a non-default input, another ref, a file cloud does not list, or the file on the wrong repository refused with ZERO requests, exit 2');
    {
      const CLOUD = 'objectstack-ai/cloud';
      const FILE = 'deploy-staging.yml';
      const DISPATCHES = `POST /repos/${CLOUD}/actions/workflows/${FILE}/dispatches`;
      const CLOUD_PERM = `GET /repos/${CLOUD}/collaborators/os-support-ai/permission`;
      const onCloud = { [CLOUD_PERM]: allowed[PERM] };
      const deploy = (extra = {}, repo = CLOUD) => ({ ...base([{ op: 'workflow_dispatch', workflow: FILE, ref: 'main', inputs: { apps: 'affected' }, ...extra }]), repo });
      const ok = await run(deploy(), { ...onCloud, [DISPATCHES]: { status: 204, json: null } }, { file: paceFile });
      t('the one write is the dispatch call on CLOUD\'s deploy-staging.yml with { ref: main, inputs: { apps: "affected" } }, exit 0', [ok.exit, writes(ok.seen).map((s) => [s.call, s.body])], [EXIT_OK, [[DISPATCHES, { ref: 'main', inputs: { apps: 'affected' } }]]]);
      t('…under the App token, after the sender gate on cloud — the ONE repository the stroke names', [ok.seen.map((s) => s.call), ok.seen.every((s) => s.auth === `Bearer ${TOKEN}`)], [[CLOUD_PERM, DISPATCHES], true]);
      t('…a bodiless 204 lands as accepted, its summary row naming cloud\'s dispatch endpoint, no other actions/* request and no annotation', [ok.rows[0]?.status, ok.rows[0]?.result, ok.summary.includes(`| 1 | \`workflow_dispatch\` | \`${DISPATCHES}\` | 204 | accepted (HTTP 204, no body) |`), ok.seen.filter((s) => s.call.includes('/actions/') && s.call !== DISPATCHES), ok.annotations], [204, 'accepted (HTTP 204, no body)', true, [], []], ok.summary);
      const undeclared = await run(deploy(), { ...onCloud, [DISPATCHES]: { status: 422, json: { message: 'Unexpected inputs provided: ["apps"]' } } });
      t('a 422 — cloud\'s file declaring no such input, the unverified reading wrong — is a FAILED action, exit 5, with the platform\'s sentence', [undeclared.exit, undeclared.rows[0]?.status, undeclared.rows[0]?.result.includes('Unexpected inputs')], [EXIT_ACTION_FAILED, 422, true]);
      const noGrant = await run(deploy(), { ...onCloud, [DISPATCHES]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('a 403 — the installation not covering cloud with actions write — is a FAILED action, exit 5', [noGrant.exit, noGrant.rows[0]?.result.includes('Resource not accessible by integration')], [EXIT_ACTION_FAILED, true]);
      const refused = async (payload, needle) => {
        const r = await run(payload, { ...allowed, ...onCloud, [DISPATCHES]: { status: 204, json: null } });
        return [r.exit, r.seen.length, r.logs.some((l) => l.includes('REFUSED') && l.includes(needle))];
      };
      t('⛔ apps all, and another ref, are refused with zero requests, exit 2', [await refused(deploy({ inputs: { apps: 'all' } }), 'actions[0].inputs.apps must be "affected"'), await refused(deploy({ ref: 'develop' }), 'actions[0].ref must be one of "main"')], [[EXIT_REFUSED, 0, true], [EXIT_REFUSED, 0, true]]);
      t('⛔ deploy-staging.yml on THIS repository, and release.yml\'s refresh on cloud, are refused with zero requests, exit 2 — the file judged against the stroke\'s own repository', [await refused(deploy({}, REPO), 'is not a workflow the relay starts on "objectstack-ai/objectstack"'), await refused(deploy({ workflow: 'release.yml', inputs: { refresh_version_pr: true } }), 'is not a workflow the relay starts on "objectstack-ai/cloud"')], [[EXIT_REFUSED, 0, true], [EXIT_REFUSED, 0, true]]);
    }

    // ── the failed-jobs re-run ──────────────────────────────────────────────
    battery("the run_rerun_failed: the five fences judged HERE on the run and its pull, read immediately before ONE bodiless POST — the pull's current head by its own GET, never the run's embedded copy, and a run naming no pull refused by name; each refused with the POST not sent and accepted on the measured run; a run, pull, baseline or fence that fails is zero writes; the 201 confirmed only by reading attempt 2 back with its failed jobs queued or in progress, naming their job ids; attempt 2 never seen, a failed job completed, or a job list unread is FAILED; no annotation");
    {
      const RUN = 39713789453;
      const PULL = 25155;
      const HEAD = '25b3a6c4bff905d462d4ff44030e5465c342254a';
      const MOVED = '9f0e1d2c3b4a59687766554433221100ffeeddcc';
      const RUN_GET = `GET /repos/${REPO}/actions/runs/${RUN}`;
      const PULL_GET = `GET /repos/${REPO}/pulls/${PULL}`;
      const A1 = `GET /repos/${REPO}/actions/runs/${RUN}/attempts/1/jobs`;
      const A2 = `GET /repos/${REPO}/actions/runs/${RUN}/attempts/2/jobs`;
      const RERUN = `POST /repos/${REPO}/actions/runs/${RUN}/rerun-failed-jobs`;
      // The measured run (39713789453): attempt 1 failed in one shard and the aggregate that needs it; attempt 2 listed the
      // shard queued at once, the passed shards completed (carried over), and the aggregate only when its need finished.
      // It ran on pull #25155's head, and the run EMBEDS a copy of that pull — which the head fence never reads.
      const runAt = (patch = {}) => ({ status: 200, json: { id: RUN, name: 'CI', path: '.github/workflows/ci.yml', event: 'pull_request', run_attempt: 1, status: 'completed', conclusion: 'failure', head_sha: HEAD, pull_requests: [{ number: PULL, head: { sha: HEAD } }], ...patch } });
      const pullAt = (sha = HEAD) => ({ status: 200, json: { number: PULL, state: 'open', head: { sha } } });
      const attempt2Run = runAt({ run_attempt: 2, status: 'queued', conclusion: null });
      const attempt1 = { status: 200, json: { total_count: 3, jobs: [
        { id: 119611140808, name: 'Test Core (3/6)', run_attempt: 1, status: 'completed', conclusion: 'failure' },
        { id: 119611140839, name: 'Test Core (1/6)', run_attempt: 1, status: 'completed', conclusion: 'success' },
        { id: 119617410962, name: 'Test Core', run_attempt: 1, status: 'completed', conclusion: 'failure' },
      ] } };
      const attempt2 = (status = 'queued') => ({ status: 200, json: { total_count: 2, jobs: [
        { id: 119642047246, name: 'Test Core (3/6)', run_attempt: 2, status, conclusion: status === 'completed' ? 'failure' : null },
        { id: 119642048282, name: 'Test Core (1/6)', run_attempt: 2, status: 'completed', conclusion: 'success' },
      ] } });
      let clock = 0;
      const timing = { sleep: async (ms) => { clock += ms; }, now: () => clock };
      const stroke = base([{ op: 'run_rerun_failed', run_id: RUN }]);
      const happy = { ...allowed, [A1]: attempt1, [RUN_GET]: [runAt(), attempt2Run], [PULL_GET]: pullAt(), [RERUN]: { status: 201, json: {} }, [A2]: attempt2() };
      const LANDED = 'attempt 2 · re-run: `Test Core (3/6)` job 119642047246 queued · not listed yet: `Test Core` (a job is listed when its needs finish)';

      clock = 0;
      // Its own pace log, never the shared one: the shared log's later cases spend write-pace's hourly budget for the
      // fixture token exactly (measured: one more write there refuses the annotations battery's third write, exit 10).
      const ok = await run(stroke, happy, timing);
      t('⭐ the measured run passes every fence: the sender gate, attempt 1\'s jobs (the baseline), the run and then its pull — by the pull\'s own GET, the two reads immediately before the POST — then ONE POST, then the run and attempt 2\'s jobs read back; exit 0', [ok.exit, ok.seen.map((s) => s.call)], [EXIT_OK, [PERM, A1, RUN_GET, PULL_GET, RERUN, RUN_GET, A2]], ok.logs.join(' | '));
      t('…the one write is that POST with NO body, under the App token like every request', [writes(ok.seen).map((s) => [s.call, s.body]), ok.seen.every((s) => s.auth === `Bearer ${TOKEN}`)], [[[RERUN, null]], true]);
      t('…the 201 is confirmed by the read-back: the row names attempt 2, the failed shard\'s new job id queued, and the aggregate not listed yet', [ok.rows[0]?.status, ok.rows[0]?.result, ok.summary.includes(`| 1 | \`run_rerun_failed\` | \`${RERUN}\` | 201 | ${LANDED} |`)], [201, LANDED, true], ok.summary);
      t('…no other actions/* write leaves, and no annotation is emitted', [ok.seen.filter((s) => s.call.includes('/actions/') && !s.call.startsWith('GET ') && s.call !== RERUN), ok.annotations, ok.logs.filter((l) => l.startsWith('::'))], [[], [], []]);
      // Each fence, refused at execute time: the run (or its pull) changed between the seat's request and this run — the POST is NOT SENT.
      const fenced = async (patch, answers = {}) => {
        const r = await run(stroke, { ...happy, [RUN_GET]: runAt(patch), ...answers });
        return [r.exit, writes(r.seen).length, r.seen.at(-1)?.call, r.rows[0]?.call, r.rows[0]?.status, /REFUSED at the relay's fence/.test(r.rows[0]?.result ?? '')];
      };
      const refusedRow = [EXIT_ACTION_FAILED, 0, PULL_GET, RERUN, 'not sent', true];
      t('⛔ fence workflow, refused HERE: a run of another workflow — zero writes, the POST row not sent, the pull read the last request', [await fenced({ path: '.github/workflows/lint.yml' }), (await run(stroke, { ...happy, [RUN_GET]: runAt({ path: '.github/workflows/lint.yml' }) })).rows[0]?.result.includes('fence `workflow`: the run reads ".github/workflows/lint.yml on objectstack-ai/objectstack"')], [refusedRow, true]);
      t('⛔ fence event, refused HERE: a push run — zero writes, the POST not sent, the event fence named', [await fenced({ event: 'push' }), (await run(stroke, { ...happy, [RUN_GET]: runAt({ event: 'push' }) })).rows[0]?.result.includes('fence `event`: the run reads "push"')], [refusedRow, true]);
      t('⛔ fence once, refused HERE: a run a person re-ran meanwhile (attempt 2) — zero writes, the POST not sent, the once fence named', [await fenced({ run_attempt: 2 }), (await run(stroke, { ...happy, [RUN_GET]: runAt({ run_attempt: 2 }) })).rows[0]?.result.includes('fence `once`: the run reads 2')], [refusedRow, true]);
      t('⛔ fence failed, refused HERE: a run that concluded success, and one still in progress — zero writes, the POST not sent, the failed fence named', [await fenced({ conclusion: 'success' }), await fenced({ status: 'in_progress', conclusion: null })], [refusedRow, refusedRow]);
      // The head fence: the pull's CURRENT head, by the pull's own GET — accepted on the happy path above (head_sha equal to it).
      const stale = await run(stroke, { ...happy, [PULL_GET]: pullAt(MOVED) });
      t('⛔ fence head, refused HERE: the pull was pushed to since the run (a stale head) — zero writes, the POST not sent, the pull read the last request, the head fence naming both heads', [await fenced({}, { [PULL_GET]: pullAt(MOVED) }), stale.rows[0]?.result.includes('fence `head`: the run reads "head_sha 25b3a6c4bf, and pull #25155\'s own GET answers #25155 at head 9f0e1d2c3b"')], [refusedRow, true], stale.rows[0]?.result);
      t("⛔ …the run's embedded copy of the pull is never trusted: it agrees with the run's head_sha, and the pull's own answer still refuses", [stale.seen.filter((s) => s.call === PULL_GET).length, runAt().json.pull_requests[0].head.sha === HEAD, writes(stale.seen).length], [1, true, 0]);
      const fork = [];
      for (const r of [runAt({ pull_requests: [] }), runAt({ pull_requests: undefined })]) fork.push(await run(stroke, { ...happy, [RUN_GET]: r }));
      t("⛔ fence head, refused HERE: a run naming no pull request — pull_requests empty (a fork pull request's run) or absent — zero writes, NO pull read, the POST not sent, the head fence named", fork.map((r) => [r.exit, writes(r.seen).length, r.seen.some((s) => s.call.startsWith(`GET /repos/${REPO}/pulls/`)), r.rows[0]?.status, r.rows[0]?.result.includes('fence `head`: the run reads "no pull_requests entry')]), [[EXIT_ACTION_FAILED, 0, false, 'not sent', true], [EXIT_ACTION_FAILED, 0, false, 'not sent', true]]);
      const pullUnread = await run(stroke, { ...happy, [PULL_GET]: { status: 404, json: { message: 'Not Found' } } });
      t('⛔ a pull that cannot be read leaves the head fence unjudged: zero writes, the POST not sent, the read named', [pullUnread.exit, writes(pullUnread.seen).length, pullUnread.rows[0]?.status, pullUnread.rows[0]?.result.includes('pull #25155, the run\'s pull request, could not be read, so the head fence was not judged')], [EXIT_ACTION_FAILED, 0, 'not sent', true], pullUnread.rows[0]?.result);
      const unread = await run(stroke, { ...happy, [RUN_GET]: { status: 404, json: { message: 'Not Found' } } });
      t('⛔ a run that cannot be read is never judged: zero writes, the POST not sent, the read named', [unread.exit, writes(unread.seen).length, unread.rows[0]?.status, unread.rows[0]?.result.includes('the run could not be read')], [EXIT_ACTION_FAILED, 0, 'not sent', true]);
      const noBase = await run(stroke, { ...happy, [A1]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('⛔ a baseline that cannot be read: zero writes — a POST whose read-back has nothing to confirm is never sent', [noBase.exit, writes(noBase.seen).length, noBase.rows[0]?.result.includes("attempt 1's job list could not be read")], [EXIT_ACTION_FAILED, 0, true]);
      const allPassed = await run(stroke, { ...happy, [A1]: { status: 200, json: { total_count: 1, jobs: [{ id: 1, name: 'Test Core (1/6)', run_attempt: 1, status: 'completed', conclusion: 'success' }] } } });
      t('⛔ a baseline with no failed job: zero writes, the row saying the read-back would have nothing to confirm', [allPassed.exit, writes(allPassed.seen).length, allPassed.rows[0]?.result.includes('none concluded failure')], [EXIT_ACTION_FAILED, 0, true]);
      const denied = await run(stroke, { ...happy, [RERUN]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('a 403 on the POST (the token minted without actions write) is a FAILED action with the platform\'s sentence, and nothing is read back after it', [denied.exit, denied.rows[0]?.status, denied.rows[0]?.result.includes('Resource not accessible by integration'), denied.seen.some((s) => s.call === A2)], [EXIT_ACTION_FAILED, 403, true, false]);
      clock = 0;
      const never = await run(stroke, { ...happy, [RUN_GET]: [runAt(), runAt()] }, timing);
      t('⛔ a read-back that never sees attempt 2 is a FAILED action — UNCONFIRMED, naming the attempt it read and never to re-send — after the window, polled at the interval', [never.exit, never.rows[0]?.status, ['UNCONFIRMED', 'run_attempt 1, not 2', 'do not re-send', 'once fence'].every((s) => never.rows[0]?.result.includes(s)), clock, never.seen.filter((s) => s.call === RUN_GET).length], [EXIT_ACTION_FAILED, 201, true, RERUN_FAILED_WINDOW_MS, 1 + RERUN_FAILED_WINDOW_MS / RERUN_FAILED_POLL_MS + 1], never.rows[0]?.result);
      clock = 0;
      const late = await run(stroke, { ...happy, [RUN_GET]: [runAt(), runAt(), runAt(), attempt2Run] }, timing);
      t('a new attempt the platform shows on a later read lands, read again at the interval until it does', [late.exit, late.rows[0]?.result, clock], [EXIT_OK, LANDED, 2 * RERUN_FAILED_POLL_MS]);
      const completed = await run(stroke, { ...happy, [A2]: attempt2('completed') }, timing);
      t('⛔ a failed job listed completed in attempt 2 was not re-run as asked: a FAILED action at once, naming the job', [completed.exit, completed.rows[0]?.result.includes('`Test Core (3/6)` (job 119642047246) completed failure'), completed.seen.filter((s) => s.call === A2).length], [EXIT_ACTION_FAILED, true, 1]);
      clock = 0;
      const blind = await run(stroke, { ...happy, [A2]: { status: 502, json: { message: 'Bad Gateway' } } }, timing);
      t('⛔ an attempt-2 job list that never answers is a FAILED action, UNCONFIRMED, naming the read', [blind.exit, blind.rows[0]?.result.includes("attempt 2's job list could not be read"), blind.rows[0]?.result.includes('UNCONFIRMED')], [EXIT_ACTION_FAILED, true, true]);
      const beside = await run(base([{ op: 'run_rerun_failed', run_id: RUN }, { op: 'comment', issue: 1, body: 'x' }]), happy);
      const stringId = await run(base([{ op: 'run_rerun_failed', run_id: String(RUN) }]), happy);
      t('⛔ the validator is the executor\'s gate too: beside another action, or with run_id a string, refused with ZERO requests, exit 2', [[beside.exit, beside.seen.length], [stringId.exit, stringId.seen.length]], [[EXIT_REFUSED, 0], [EXIT_REFUSED, 0]]);
    }

    // ── the Version Packages runs approval — `version-pr-runs.mjs`'s battery, on this file's harness ──────────
    await versionPrRunsExecuteBattery({ t, battery, run, writes, base, allowed, EXIT_OK, EXIT_REFUSED, EXIT_ACTION_FAILED });

    // ── the front-of-queue enqueue ──────────────────────────────────────────
    battery("the pr_enqueue_front: the pull's own GET, its whole file list and its base's queue read immediately before ONE enqueuePullRequest mutation with jump true and the expected head — open, ready, its head, not Version Packages, no governed path, at most the human-merge line count, a queue read whole with no jumped entry; each fence refused with the mutation not sent; GraphQL errors FAILED naming the missing grant; the 200 confirmed only by reading the queue back with the pull jumped and nothing ahead; queued without the jump or behind another is FAILED, never re-sent; the queue read unpaced; no annotation");
    {
      const PULL = 3686;
      const HEAD = '6f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c';
      const MOVED = '0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3';
      const PULL_GET = `GET /repos/${REPO}/pulls/${PULL}`;
      const FILES = `GET /repos/${REPO}/pulls/${PULL}/files`;
      const GQL = 'POST /graphql';
      const pullAt = (patch = {}) => ({ status: 200, json: { number: PULL, node_id: 'PR_kwDOjump', state: 'open', draft: false, title: 'fix(objectos): case timeout', additions: 40, deletions: 6, head: { sha: HEAD, ref: 'claude/issue-3656-pin' }, base: { ref: 'main' }, ...patch } });
      const filesOf = (...names) => ({ status: 200, json: names.map((filename) => ({ filename })) });
      const entry = (number, position, jump = false) => ({ position, jump, state: 'AWAITING_CHECKS', pullRequest: { number } });
      const queueOf = (nodes, hasNextPage = false) => ({ status: 200, json: { data: { repository: { mergeQueue: { entries: { totalCount: nodes.length, pageInfo: { hasNextPage }, nodes } } } } } });
      const before = queueOf([entry(3730, 1), entry(3732, 2), entry(PULL, 3)]);
      const after = queueOf([entry(PULL, 1, true), entry(3730, 2), entry(3732, 3)]);
      const enqueued = { status: 200, json: { data: { enqueuePullRequest: { mergeQueueEntry: entry(PULL, 1, true) } } } };
      const stroke = base([{ op: 'pr_enqueue_front', pull: PULL, expected_head_sha: HEAD }]);
      const happy = { ...allowed, [PULL_GET]: pullAt(), [FILES]: filesOf('apps/objectos/test/mcp-build-sample-cleanup.e2e.test.ts'), [GQL]: [before, enqueued, after] };
      let clock = 0;
      const timing = { sleep: async (ms) => { clock += ms; }, now: () => clock };
      const mutations = (seen) => seen.filter((s) => s.call === GQL && s.body?.query?.startsWith('mutation'));

      const ok = await run(stroke, happy, timing);
      t('⭐ every fence holds: the sender gate, the pull, its files and its base queue — then the node id, ONE mutation, the queue read back; exit 0', [ok.exit, ok.seen.map((s) => s.call)], [EXIT_OK, [PERM, PULL_GET, FILES, GQL, PULL_GET, GQL, GQL]], ok.logs.join(' | '));
      t('…the queue read names the pull\'s base, and the mutation sends jump true, the node id and the expected head', [ok.seen[3].body.variables, mutations(ok.seen).map((m) => [m.body.query.includes('jump: true'), m.body.query.includes('expectedHeadOid: $head'), m.body.variables])], [{ owner: REPO.split('/')[0], name: REPO.split('/')[1], branch: 'main' }, [[true, true, { id: 'PR_kwDOjump', head: HEAD }]]]);
      t('…the row lands on the read-back: the pull at the front, jumped, with the queue it read', [ok.rows[0]?.call, ok.rows[0]?.result], [`${GQL} enqueuePullRequest`, `#${PULL} at the front of the merge queue · position 1 · jump true · AWAITING_CHECKS · 3 entr(ies) queued`]);
      t('…no annotation, and only the mutation was paced as a write: the two queue reads are unpaced', [ok.annotations, ok.pace ? readFileSync(ok.pace.file, 'utf8').trim().split('\n').filter(Boolean).length : null], [[], 1]);
      // Each fence, refused HERE: the mutation is NOT SENT.
      const fenced = async (answers) => {
        const r = await run(stroke, { ...happy, ...answers });
        return [r.exit, mutations(r.seen).length, r.rows[0]?.status, /REFUSED at the relay's fence/.test(r.rows[0]?.result ?? '')];
      };
      const refused = [EXIT_ACTION_FAILED, 0, 'not sent', true];
      const named = async (answers, words) => (await run(stroke, { ...happy, ...answers })).rows[0]?.result.includes(words);
      t('⛔ fence open, ready and head, refused HERE: a closed pull, a draft, a head pushed since the ACCEPT — the mutation never sent, the fence named', [await fenced({ [PULL_GET]: pullAt({ state: 'closed' }) }), await fenced({ [PULL_GET]: pullAt({ draft: true }) }), await fenced({ [PULL_GET]: pullAt({ head: { sha: MOVED, ref: 'claude/issue-3656-pin' } }) }), await named({ [PULL_GET]: pullAt({ head: { sha: MOVED, ref: 'x' } }) }, 'fence `head`: the relay read "head 0a1b2c3d4e, expected 6f1e2d3c4b"')], [refused, refused, refused, true]);
      t('⛔ fence release, refused HERE: the Version Packages pull, by its changeset-release head and by its title', [await fenced({ [PULL_GET]: pullAt({ head: { sha: HEAD, ref: 'changeset-release/main' } }) }), await fenced({ [PULL_GET]: pullAt({ title: 'chore: version packages' }) })], [refused, refused]);
      t('⛔ fence governed, refused HERE: a workflow file and AGENTS.md (Tier H), a .claude/** file (Tier S) — the path named', [await fenced({ [FILES]: filesOf('src/a.ts', '.github/workflows/ci.yml') }), await fenced({ [FILES]: filesOf('AGENTS.md') }), await fenced({ [FILES]: filesOf('.claude/agents/os-dev.md') }), await named({ [FILES]: filesOf('.github/workflows/ci.yml') }, '1 governed path(s): .github/workflows/ci.yml')], [refused, refused, refused, true]);
      t('⛔ fence size, refused HERE: one line over the human-merge threshold; exactly at it passes', [await fenced({ [PULL_GET]: pullAt({ additions: 2990, deletions: 11 }) }), (await run(stroke, { ...happy, [PULL_GET]: pullAt({ additions: 2990, deletions: 10 }) }, timing)).exit], [refused, EXIT_OK]);
      t('⛔ fence queue, refused HERE: a base with no merge queue, and an entry list read truncated', [await fenced({ [GQL]: { status: 200, json: { data: { repository: { mergeQueue: null } } } } }), await fenced({ [GQL]: queueOf([entry(3730, 1)], true) })], [refused, refused]);
      t('⛔ fence one-jump, refused HERE: another pull already jumped and still queued, and this pull already jumped — one per repository', [await fenced({ [GQL]: queueOf([entry(3730, 1, true), entry(PULL, 2)]) }), await fenced({ [GQL]: queueOf([entry(PULL, 1, true)]) }), await named({ [GQL]: queueOf([entry(3730, 1, true)]) }, 'jumped: #3730')], [refused, refused, true]);
      t('…a pull not yet queued may be jumped: an empty queue passes the fences', (await run(stroke, { ...happy, [GQL]: [queueOf([]), enqueued, queueOf([entry(PULL, 1, true)])] }, timing)).exit, EXIT_OK);
      const unread = await run(stroke, { ...happy, [FILES]: { status: 502, json: { message: 'Bad Gateway' } } });
      const qUnread = await run(stroke, { ...happy, [GQL]: { status: 200, json: { data: null, errors: [{ message: 'Something went wrong' }] } } });
      t('⛔ an unread file list or queue leaves the fences unjudged: the mutation never sent, the read named', [[unread.exit, mutations(unread.seen).length, unread.rows[0]?.result.includes('whole file list could not be read')], [qUnread.exit, mutations(qUnread.seen).length, qUnread.rows[0]?.result.includes('the merge queue could not be read')]], [[EXIT_ACTION_FAILED, 0, true], [EXIT_ACTION_FAILED, 0, true]]);
      // The answer and the read-back.
      const denied = await run(stroke, { ...happy, [GQL]: [before, { status: 200, json: { data: { enqueuePullRequest: null }, errors: [{ message: 'Resource not accessible by integration' }] } }] });
      t('⛔ GraphQL errors on the mutation (the grant missing) are a FAILED action naming the remedy, and nothing is read back after it', [denied.exit, denied.rows[0]?.result.includes('Merge queues: write'), denied.seen.filter((s) => s.call === GQL).length], [EXIT_ACTION_FAILED, true, 2]);
      clock = 0;
      const unjumped = await run(stroke, { ...happy, [GQL]: [before, enqueued, before] }, timing);
      t('⛔ an answer that leaves the pull queued without the jump is FAILED at once — it IS queued, ⛔ never re-sent', [unjumped.exit, ['IS in the merge queue at position 3', 'jump false', 'do not re-send'].every((w) => unjumped.rows[0]?.result.includes(w)), mutations(unjumped.seen).length], [EXIT_ACTION_FAILED, true, 1]);
      const behind = await run(stroke, { ...happy, [GQL]: [before, enqueued, queueOf([entry(3730, 1, true), entry(PULL, 2, true)])] }, timing);
      t('⛔ an entry jumped but behind another is FAILED, naming the pull ahead', [behind.exit, behind.rows[0]?.result.includes('behind #3730')], [EXIT_ACTION_FAILED, true]);
      clock = 0;
      const late = await run(stroke, { ...happy, [GQL]: [before, enqueued, queueOf([entry(3730, 1), entry(3732, 2)]), after] }, timing);
      t('an entry the queue lists on a later read lands, read again at the interval', [late.exit, clock], [EXIT_OK, ENQUEUE_FRONT_POLL_MS]);
      clock = 0;
      const never = await run(stroke, { ...happy, [GQL]: [before, enqueued, queueOf([entry(3730, 1)])] }, timing);
      t('⛔ a read-back that never lists the pull is FAILED, UNCONFIRMED, after the window', [never.exit, never.rows[0]?.result.includes('UNCONFIRMED'), clock], [EXIT_ACTION_FAILED, true, ENQUEUE_FRONT_WINDOW_MS]);
      // The pure pieces.
      t('mergeQueueOf: no repository is null, no queue is present false, a truncated list is complete false', [mergeQueueOf({ data: {} }), mergeQueueOf({ data: { repository: { mergeQueue: null } } }), mergeQueueOf(queueOf([entry(1, 1)], true).json).complete], [null, { present: false, complete: true, entries: [] }, false]);
      t('enqueueFrontReadBack reads the lowest position as the front, whatever the numbering base', [enqueueFrontReadBack({ pull: 5, queue: { present: true, entries: [{ number: 5, position: 0, jump: true }, { number: 6, position: 1, jump: false }] } }).ok, enqueueFrontReadBack({ pull: 5, queue: { present: true, entries: [{ number: 6, position: 0, jump: false }, { number: 5, position: 1, jump: true }] } }).ahead], [true, [6]]);
      const beside = await run(base([{ op: 'pr_enqueue_front', pull: PULL, expected_head_sha: HEAD }, { op: 'comment', issue: 1, body: 'x' }]), happy);
      const short = await run(base([{ op: 'pr_enqueue_front', pull: PULL, expected_head_sha: HEAD.slice(0, 7) }]), happy);
      t('⛔ the validator is the executor\'s gate too: beside another action, or with a short head, refused with ZERO requests, exit 2', [[beside.exit, beside.seen.length], [short.exit, short.seen.length]], [[EXIT_REFUSED, 0], [EXIT_REFUSED, 0]]);
    }

    // ── the jump's SIZE lift ────────────────────────────────────────────────
    battery("the pr_enqueue_front SIZE lift: a pull over the human-merge line is jumped only on an authorised APPROVED review on its current head, or an earlier one carried to the head by an authorised comment on the pull naming it — the reviews read only over the line, a full page or an unread list lifting nothing, a non-approver, an approval elsewhere, a comment naming another head or pull or holding a seat signature on any line refused with the mutation not sent");
    {
      const PULL = 3227;
      const HEAD = '7a1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c';
      const EARLIER = '1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4';
      const APPROVER = GOVERNED_APPROVERS[0];
      const PULL_GET = `GET /repos/${REPO}/pulls/${PULL}`;
      const FILES = `GET /repos/${REPO}/pulls/${PULL}/files`;
      const REVIEWS = `GET /repos/${REPO}/pulls/${PULL}/reviews`;
      const COMMENT = `GET /repos/${REPO}/issues/comments/71`;
      const GQL = 'POST /graphql';
      const big = { status: 200, json: { number: PULL, node_id: 'PR_kwDObig', state: 'open', draft: false, title: 'feat(ui): large', additions: 3300, deletions: 93, head: { sha: HEAD, ref: 'claude/issue-33181-x' }, base: { ref: 'main' } } };
      const entry = (number, position, jump = false) => ({ position, jump, state: 'AWAITING_CHECKS', pullRequest: { number } });
      const queueOf = (nodes) => ({ status: 200, json: { data: { repository: { mergeQueue: { entries: { totalCount: nodes.length, pageInfo: { hasNextPage: false }, nodes } } } } } });
      const enqueued = { status: 200, json: { data: { enqueuePullRequest: { mergeQueueEntry: entry(PULL, 1, true) } } } };
      const review = (login, commit, state = 'APPROVED') => ({ id: 1, state, commit_id: commit, user: { login } });
      const reviewsOf = (...list) => ({ status: 200, json: list });
      const commentOf = (patch = {}) => ({ status: 200, json: { id: 71, user: { login: APPROVER }, issue_url: `https://api.github.com/repos/${REPO}/issues/${PULL}`, body: `The approval carries to ${HEAD.slice(0, 9)}.`, ...patch } });
      const happy = { ...allowed, [PULL_GET]: big, [FILES]: { status: 200, json: [{ filename: 'ui/src/a.ts' }] }, [REVIEWS]: reviewsOf(review(APPROVER, HEAD)), [GQL]: [queueOf([entry(3730, 1)]), enqueued, queueOf([entry(PULL, 1, true), entry(3730, 2)])] };
      const stroke = (extra = {}) => base([{ op: 'pr_enqueue_front', pull: PULL, expected_head_sha: HEAD, ...extra }]);
      let clock = 0;
      const timing = { sleep: async (ms) => { clock += ms; }, now: () => clock };
      const sent = (seen) => seen.filter((x) => x.call === GQL && x.body?.query?.startsWith('mutation')).length;
      const verdict = async (answers, extra) => {
        const r = await run(stroke(extra), { ...happy, ...answers }, timing);
        return [r.exit, sent(r.seen), r.rows[0]?.status];
      };
      const landed = [EXIT_OK, 1, 200];
      const refused = [EXIT_ACTION_FAILED, 0, 'not sent'];
      const ok = await run(stroke(), happy, timing);
      t('⭐ ON THE HEAD: an authorised APPROVED review whose commit is the current head lifts the line — the reviews read after the queue, the jump sent and read back', [ok.exit, ok.seen.map((x) => x.call)], [EXIT_OK, [PERM, PULL_GET, FILES, GQL, REVIEWS, PULL_GET, GQL, GQL]], ok.logs.join(' | '));
      t('⛔ an authorised approval on an EARLIER commit with no approval_comment lifts nothing — refused naming the missing carry', [await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)) }), (await run(stroke(), { ...happy, [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)) })).rows[0]?.result.includes('no `approval_comment` carries it')], [refused, true]);
      t('⭐ CARRIED: an earlier authorised approval plus the approver\'s comment on this pull naming the head\'s prefix lifts it; the comment read by its own GET', [await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: commentOf() }, { approval_comment: 71 }), (await run(stroke({ approval_comment: 71 }), { ...happy, [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: commentOf() }, timing)).seen.some((x) => x.call === COMMENT)], [landed, true]);
      t('⛔ CARRIED, refused: a comment by a non-approver, on another pull, naming another head or too short a prefix, or unreadable', [
        await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: commentOf({ user: { login: 'os-support-ai' } }) }, { approval_comment: 71 }),
        await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: commentOf({ issue_url: `https://api.github.com/repos/${REPO}/issues/3228` }) }, { approval_comment: 71 }),
        await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: commentOf({ body: `carries to ${EARLIER.slice(0, 9)}` }) }, { approval_comment: 71 }),
        await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: commentOf({ body: `carries to ${HEAD.slice(0, 6)}` }) }, { approval_comment: 71 }),
        await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: { status: 404, json: { message: 'Not Found' } } }, { approval_comment: 71 }),
      ], [refused, refused, refused, refused, refused]);
      const seatSigned = commentOf({ body: `triage#1 · ${APPROVER} · session_01ABCDEFGHJKMNPQRSTVWXYZ\n\nHead-sha: ${HEAD.slice(0, 9)}` });
      t('⛔ CARRIED, refused: the approver\'s comment naming the head but opening with a SEAT signature (an agent-operated account\'s knock or record) carries nothing, the reading naming the seat', [await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: seatSigned }, { approval_comment: 71 }), (await run(stroke({ approval_comment: 71 }), { ...happy, [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: seatSigned })).rows[0]?.result.includes('a seat\'s comment is no carried approval')], [refused, true]);
      const signedLower = commentOf({ body: `The approval carries to ${HEAD.slice(0, 9)}.\n\ntriage#1 · ${APPROVER} · session_01ABCDEFGHJKMNPQRSTVWXYZ` });
      t('⛔ CARRIED, refused on ANY line: the same approver\'s comment with the seat signature further down, not first, carries nothing either — the reading naming the seat', [await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: signedLower }, { approval_comment: 71 }), (await run(stroke({ approval_comment: 71 }), { ...happy, [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: signedLower })).rows[0]?.result.includes('holds the seat signature triage#1')], [refused, true]);
      const signedNamed = commentOf({ body: `The approval carries to ${HEAD.slice(0, 9)}.\n\nrepo:objectstack@${APPROVER} · ${APPROVER} · session_01ABCDEFGHJKMNPQRSTVWXYZ` });
      t('⛔ CARRIED, refused under the second seat mark too: a comment holding a `LANE@ACCOUNT` signature is a seat\'s comment — the reading naming that seat', [await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: signedNamed }, { approval_comment: 71 }), (await run(stroke({ approval_comment: 71 }), { ...happy, [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: signedNamed })).rows[0]?.result.includes(`holds the seat signature repo:objectstack@${APPROVER.toLowerCase()} · ${APPROVER}`)], [refused, true]);
      const nearMiss = commentOf({ body: `The approval carries to ${HEAD.slice(0, 9)}.\n\nrepo:objectstack@os-someone · ${APPROVER} · session_01ABCDEFGHJKMNPQRSTVWXYZ` });
      t('⛔ CARRIED, refused on the NEAR MISS too (N6): a line shaped like a signature whose `LANE@X` seat another account signs is still a seat\'s line — it carries nothing, though `readSignatureLine` reads no signature there', [await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, EARLIER)), [COMMENT]: nearMiss }, { approval_comment: 71 }), readSignatureLine(`repo:objectstack@os-someone · ${APPROVER} · session_01ABCDEFGHJKMNPQRSTVWXYZ`)], [refused, null]);
      const pastApproval = { state: 'approved', approvals: [{ login: APPROVER, commitId: EARLIER }] };
      t('enqueueFrontSizeLift with no signature reader carries nothing — the opening line unjudged is never a pass', [enqueueFrontSizeLift({ verdict: pastApproval, headSha: HEAD, comment: commentOf(), pull: PULL, approvers: GOVERNED_APPROVERS }).lifts, enqueueFrontSizeLift({ verdict: pastApproval, headSha: HEAD, comment: commentOf(), pull: PULL, approvers: GOVERNED_APPROVERS, signatureOf: () => null }).lifts], [false, true]);
      t('⛔ an approval by an account outside GOVERNED_APPROVERS, or one the approver later dismissed, lifts nothing even on the head', [await verdict({ [REVIEWS]: reviewsOf(review('os-support-ai', HEAD)) }), await verdict({ [REVIEWS]: reviewsOf(review(APPROVER, HEAD), review(APPROVER, HEAD, 'DISMISSED')) })], [refused, refused]);
      t('⛔ reviews unread, or a full page of them (a truncated list), lift nothing — never a pass', [await verdict({ [REVIEWS]: { status: 502, json: { message: 'Bad Gateway' } } }), await verdict({ [REVIEWS]: { status: 200, json: Array.from({ length: ENQUEUE_FRONT_REVIEWS_PAGE_SIZE }, () => review(APPROVER, HEAD)) } })], [refused, refused]);
      const under = await run(stroke(), { ...happy, [PULL_GET]: { ...big, json: { ...big.json, additions: 2000, deletions: 0 } } }, timing);
      t('a pull at or under the line reads no reviews at all — the lift is asked only over it', [under.exit, under.seen.some((x) => x.call === REVIEWS)], [EXIT_OK, false]);
      t('the governed and one-jump fences are untouched by the lift: an approved large pull touching a governed path, or behind a jumped entry, is still refused', [await verdict({ [FILES]: { status: 200, json: [{ filename: 'AGENTS.md' }] } }), await verdict({ [GQL]: queueOf([entry(3730, 1, true)]) })], [refused, refused]);
      t('enqueueFrontSizeLift is pure: no verdict reads unread, an empty approval list lifts nothing', [enqueueFrontSizeLift({}).lifts, enqueueFrontSizeLift({ verdict: { state: 'unapproved', approvals: [] }, headSha: HEAD }).reading], [false, 'no authorised APPROVED review']);
    }

    // ── the dequeue ─────────────────────────────────────────────────────────
    battery("the pr_dequeue: the pull's own GET, its base's queue with each entry's merge-group rollup and, for seat-asks alone, its comments read before ONE audit comment and ONE dequeuePullRequest mutation — open, its head, not Version Packages, a queue read whole that lists it, and the cause holding on those reads (conflict: dirty; own-failure: UNMERGEABLE or a failing rollup, never an unread one; seat-asks: a relay comment signed by the landing seat its body's trailer names, under the dispatching session — another seat's comment refused); each fence refused with nothing written; no audit comment, no mutation; GraphQL errors FAILED naming the grant; the 200 confirmed only by reading the queue back without the pull and the pull still open and unmerged on two reads one interval apart, a merge or close inside the window FAILED, UNCONFIRMED after the window");
    {
      const PULL = 3591;
      const HEAD = '5c1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c';
      const MOVED = '0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3';
      const SESSION = base([]).session;
      const PULL_GET = `GET /repos/${REPO}/pulls/${PULL}`;
      const COMMENTS = `GET /repos/${REPO}/issues/${PULL}/comments`;
      const AUDIT = `POST /repos/${REPO}/issues/${PULL}/comments`;
      const GQL = 'POST /graphql';
      const LANDING = 'domain:server#5 · os-project-manager';
      const prBody = `<!-- claude-projects-attribution: {} -->\nFixes #33590\n\n${LANDING} · ${SESSION}\n\nWhat changes.\n\n<!-- signed: ${LANDING} · ${SESSION} -->\n`;
      const pullAt = (patch = {}) => ({ status: 200, json: { number: PULL, node_id: 'PR_kwDOout', state: 'open', merged: false, merged_at: null, draft: false, title: 'fix(server): x', body: prBody, mergeable: false, mergeable_state: 'dirty', additions: 40, deletions: 6, head: { sha: HEAD, ref: 'claude/issue-33591-x' }, base: { ref: 'main' }, ...patch } });
      const entry = (number, position, state = 'AWAITING_CHECKS', rollup = 'PENDING') => ({ position, jump: false, state, pullRequest: { number }, headCommit: rollup === undefined ? null : { statusCheckRollup: rollup === null ? null : { state: rollup } } });
      const queueOf = (nodes, hasNextPage = false) => ({ status: 200, json: { data: { repository: { mergeQueue: { entries: { totalCount: nodes.length, pageInfo: { hasNextPage }, nodes } } } } } });
      const before = queueOf([entry(3730, 1), entry(PULL, 2), entry(3732, 3)]);
      const after = queueOf([entry(3730, 1), entry(3732, 2)]);
      const dequeued = { status: 200, json: { data: { dequeuePullRequest: { mergeQueueEntry: entry(PULL, 2) } } } };
      const audited = { status: 201, json: { id: 6899 } };
      const stroke = (extra = {}) => base([{ op: 'pr_dequeue', pull: PULL, expected_head_sha: HEAD, cause: 'conflict', reason: 'conflicts with main at the shared changeset', ...extra }]);
      const happy = { ...allowed, [PULL_GET]: pullAt(), [AUDIT]: audited, [GQL]: [before, dequeued, after] };
      let clock = 0;
      const timing = { sleep: async (ms) => { clock += ms; }, now: () => clock };
      const mutations = (seen) => seen.filter((x) => x.call === GQL && x.body?.query?.startsWith('mutation'));
      const audits = (seen) => seen.filter((x) => x.call === AUDIT);
      const ok = await run(stroke(), happy, timing);
      t('⭐ conflict: the sender gate, the pull, its queue — then ONE audit comment, ONE mutation on the node id the first pull read answered (no second read between the comment and the mutation), the queue read back, the pull read back twice; exit 0', [ok.exit, ok.seen.map((x) => x.call)], [EXIT_OK, [PERM, PULL_GET, GQL, AUDIT, GQL, GQL, PULL_GET, PULL_GET]], ok.logs.join(' | '));
      t('…the queue read selects each entry\'s merge-group rollup, the mutation sends the pull\'s node id to dequeuePullRequest', [ok.seen[2].body.query.includes('statusCheckRollup { state }'), mutations(ok.seen).map((m) => [m.body.query.includes('dequeuePullRequest(input: { id: $id })'), m.body.variables])], [true, [[true, { id: 'PR_kwDOout' }]]]);
      const body = audits(ok.seen)[0]?.body?.body ?? '';
      t('…the ONE audit comment names the session, the request, the cause, what the relay read and the seat\'s reason', [SESSION, 'fw-test-1', 'cause `conflict`', 'mergeable_state dirty', 'conflicts with main at the shared changeset'].map((w) => body.includes(w)), [true, true, true, true, true]);
      t('…the row lands on the read-back, naming the audit comment; the comment and the mutation were paced as writes, the reads were not', [ok.rows[0]?.call, ok.rows[0]?.result, ok.pace ? readReal(ok.pace.file, 'utf8').trim().split('\n').filter(Boolean).length : null], [`${GQL} dequeuePullRequest`, `#${PULL} out of the merge queue and still open, unmerged · read back 2 entr(ies), none is #${PULL} · audit comment 6899`, 2]);
      const fenced = async (answers, extra) => {
        const r = await run(stroke(extra), { ...happy, ...answers });
        return [r.exit, mutations(r.seen).length, audits(r.seen).length, r.rows[0]?.status, /REFUSED at the relay's fence/.test(r.rows[0]?.result ?? '')];
      };
      const refused = [EXIT_ACTION_FAILED, 0, 0, 'not sent', true];
      t('⛔ conflict, refused: a pull that is clean, or whose mergeability is not computed yet — nothing written', [await fenced({ [PULL_GET]: pullAt({ mergeable: true, mergeable_state: 'clean' }) }), await fenced({ [PULL_GET]: pullAt({ mergeable: null, mergeable_state: 'unknown' }) })], [refused, refused]);
      t('⛔ a pull whose own read carries no node id: nothing written — the audit comment never stands without a mutation it can address', (await fenced({ [PULL_GET]: pullAt({ node_id: null }) })).slice(0, 4), refused.slice(0, 4));
      t('⛔ open, head and release, refused: a closed pull, a head pushed since the seat read the cause, the Version Packages pull', [await fenced({ [PULL_GET]: pullAt({ state: 'closed' }) }), await fenced({ [PULL_GET]: pullAt({ head: { sha: MOVED, ref: 'x' } }) }), await fenced({ [PULL_GET]: pullAt({ head: { sha: HEAD, ref: 'changeset-release/main' } }) })], [refused, refused, refused]);
      t('⛔ queue and queued, refused: no queue on the base, a truncated list, a pull the queue does not list', [await fenced({ [GQL]: { status: 200, json: { data: { repository: { mergeQueue: null } } } } }), await fenced({ [GQL]: queueOf([entry(PULL, 1)], true) }), await fenced({ [GQL]: after })], [refused, refused, refused]);
      const own = (node) => ({ [PULL_GET]: pullAt({ mergeable: true, mergeable_state: 'blocked' }), [GQL]: [queueOf([entry(3730, 1), node]), dequeued, after] });
      t('own-failure: an entry reading UNMERGEABLE, or a merge-group rollup reading FAILURE or ERROR, holds', [(await run(stroke({ cause: 'own-failure' }), { ...happy, ...own(entry(PULL, 2, 'UNMERGEABLE')) }, timing)).exit, (await run(stroke({ cause: 'own-failure' }), { ...happy, ...own(entry(PULL, 2, 'AWAITING_CHECKS', 'FAILURE')) }, timing)).exit, (await run(stroke({ cause: 'own-failure' }), { ...happy, ...own(entry(PULL, 2, 'AWAITING_CHECKS', 'ERROR')) }, timing)).exit], [EXIT_OK, EXIT_OK, EXIT_OK]);
      t('⛔ own-failure, refused: a build still pending, a green one, and a rollup the token could not read — null is never a pass', [await fenced(own(entry(PULL, 2, 'AWAITING_CHECKS', 'PENDING')), { cause: 'own-failure' }), await fenced(own(entry(PULL, 2, 'MERGEABLE', 'SUCCESS')), { cause: 'own-failure' }), await fenced(own(entry(PULL, 2, 'AWAITING_CHECKS', null)), { cause: 'own-failure' })], [refused, refused, refused]);
      const signed = (login, session, seat = LANDING) => ({ status: 200, json: [{ id: 1, user: { login }, body: `${seat} · ${session}\n\nLanded.` }] });
      const asks = (comments) => ({ [PULL_GET]: pullAt({ mergeable: true, mergeable_state: 'blocked' }), [COMMENTS]: comments });
      const seat = await run(stroke({ cause: 'seat-asks' }), { ...happy, ...asks(signed(RELAY_COMMENT_AUTHOR, SESSION)) }, timing);
      t('seat-asks: a relay comment on the pull signed by the LANDING seat (the seat and account its body\'s signed trailer names) under the dispatching session holds — the comments read only for this cause', [seat.exit, seat.seen.filter((x) => x.call === COMMENTS).length, ok.seen.filter((x) => x.call === COMMENTS).length], [EXIT_OK, 1, 0]);
      t('⛔ seat-asks, refused: a signature naming another session, the same signature typed by a non-relay account, no comment at all', [await fenced(asks(signed(RELAY_COMMENT_AUTHOR, 'session_01ZZZZZZZZZZZZZZZZZZZZZZZZ')), { cause: 'seat-asks' }), await fenced(asks(signed('a-stranger', SESSION)), { cause: 'seat-asks' }), await fenced(asks({ status: 200, json: [] }), { cause: 'seat-asks' })], [refused, refused, refused]);
      const queueSeatJump = { status: 200, json: [{ id: 2, user: { login: RELAY_COMMENT_AUTHOR }, body: `queue#1 · os-project-manager · ${SESSION}\n\nJump (a): carries the fix for the ejection signature.` }] };
      const ownAudit = { status: 200, json: [{ id: 3, user: { login: RELAY_COMMENT_AUTHOR }, body: dequeueAuditBody({ session: SESSION, requestId: 'fw-earlier', number: PULL, cause: 'conflict', reading: 'mergeable_state dirty', reason: 'x' }) }] };
      t('⛔ seat-asks, refused: ANOTHER seat\'s signed comment under the dispatching session (the queue seat\'s jump comment, a seat of another lane, the landing lane#N under another account), and the relay\'s own earlier audit comment', [await fenced(asks(queueSeatJump), { cause: 'seat-asks' }), await fenced(asks(signed(RELAY_COMMENT_AUTHOR, SESSION, 'review#2 · os-project-manager')), { cause: 'seat-asks' }), await fenced(asks(signed(RELAY_COMMENT_AUTHOR, SESSION, 'domain:server#5 · os-someone-else')), { cause: 'seat-asks' }), await fenced(asks(ownAudit), { cause: 'seat-asks' })], [refused, refused, refused, refused]);
      const noTrailer = await run(stroke({ cause: 'seat-asks' }), { ...happy, ...asks(signed(RELAY_COMMENT_AUTHOR, SESSION)), [PULL_GET]: pullAt({ mergeable: true, mergeable_state: 'blocked', body: prBody.replace(/<!-- signed:[^\n]*-->/u, '') }) });
      t('⛔ seat-asks, refused: a pull body whose last line is no signed trailer names no landing seat — refused unread, its comments never walked, the sentence naming the trailer', [noTrailer.exit, writes(noTrailer.seen).filter((x) => x.call !== GQL).length, noTrailer.seen.filter((x) => x.call === COMMENTS).length, noTrailer.rows[0]?.result.includes("signed trailer names no seat")], [EXIT_ACTION_FAILED, 0, 0, true]);
      t('signedByLandingSeat: one seat, account and session holds; any one of the four parts different, or either reading missing, does not', [signedByLandingSeat({ lane: 'domain:server', seat: 5, account: 'a', session: 's' }, { lane: 'domain:server', seat: 5, account: 'a', session: 'other' }, 's'), ...[{ lane: 'queue' }, { seat: 6 }, { account: 'b' }, { session: 't' }].map((d) => signedByLandingSeat({ lane: 'domain:server', seat: 5, account: 'a', session: 's', ...d }, { lane: 'domain:server', seat: 5, account: 'a' }, 's')), signedByLandingSeat(null, { lane: 'x', seat: 1, account: 'a' }, 's'), signedByLandingSeat({ lane: 'x', seat: 1, account: 'a', session: 's' }, null, 's')], [true, false, false, false, false, false, false]);
      t('⭐ signedByLandingSeat reads both seat marks, by lane AND mark: an account seat\'s signature is its own landing seat\'s; ⛔ never a numbered seat\'s of the lane (CONTROL: a `#5` signature stays seat 5\'s, whoever signed it), nor another account\'s', (() => { const acct = readSignatureLine('repo:objectstack@os-a · os-a · session_01ABCDEF'); const num = readSignatureLine('repo:objectstack#5 · os-a · session_01ABCDEF'); const other = readSignatureLine('repo:objectstack@os-b · os-b · session_01ABCDEF'); return [signedByLandingSeat(acct, acct, 'session_01ABCDEF'), signedByLandingSeat(num, num, 'session_01ABCDEF'), signedByLandingSeat(num, acct, 'session_01ABCDEF'), signedByLandingSeat(acct, num, 'session_01ABCDEF'), signedByLandingSeat(other, acct, 'session_01ABCDEF'), readSignatureLine('repo:objectstack@os-a · os-b · session_01ABCDEF')]; })(), [true, true, false, false, false, null]);
      // A retired number and the account seat it became (`seat-numbers.mjs`): the pull's trailer was signed as seat 5,
      // and the seat, renamed since, asks under its account name. One seat — the table joins the two spellings.
      const T5 = [{ lane: 'domain:server', number: 5, account: 'os-project-manager' }];
      const RENAMED = 'domain:server@os-project-manager · os-project-manager';
      const askRenamed = (comment, trailer = LANDING) => () => fenced({ ...asks(comment), [PULL_GET]: pullAt({ mergeable: true, mergeable_state: 'blocked', body: prBody.replaceAll(LANDING, trailer) }) }, { cause: 'seat-asks' });
      const heldRenamed = await withSeatNumbers(T5, async () => (await run(stroke({ cause: 'seat-asks' }), { ...happy, ...asks(signed(RELAY_COMMENT_AUTHOR, SESSION, RENAMED)) }, timing)).exit);
      t('⭐ seat-asks after a rename: the trailer signed `LANE#5`, the ask signed `LANE@ACCOUNT` by the same account — ONE seat once the table carries the number, and the other way round; with no row the two spellings are two seats and the ask is refused', [heldRenamed, (await withSeatNumbers(T5, askRenamed(signed(RELAY_COMMENT_AUTHOR, SESSION), RENAMED))).slice(0, 2), await withSeatNumbers([], askRenamed(signed(RELAY_COMMENT_AUTHOR, SESSION, RENAMED)))], [EXIT_OK, [EXIT_OK, 1], refused]);
      t('⛔ seat-asks after a rename, refused: a trailer an EARLIER holder signed as seat 5 is not the renamed account\'s, and a vacant seat\'s `#1` trailer is no account\'s', [await withSeatNumbers(T5, askRenamed(signed(RELAY_COMMENT_AUTHOR, SESSION, RENAMED), 'domain:server#5 · os-earlier')), await withSeatNumbers(T5, askRenamed(signed(RELAY_COMMENT_AUTHOR, SESSION, RENAMED), 'domain:server#1 · os-project-manager'))], [refused, refused]);
      const unreadComments = await run(stroke({ cause: 'seat-asks' }), { ...happy, ...asks({ status: 502, json: { message: 'Bad Gateway' } }) });
      t('⛔ seat-asks with the comments unread: nothing written, the read named — an unread list is never unsigned', [unreadComments.exit, writes(unreadComments.seen).filter((x) => x.call !== GQL).length, mutations(unreadComments.seen).length, unreadComments.rows[0]?.result.includes('comments could not be read')], [EXIT_ACTION_FAILED, 0, 0, true]);
      const noAudit = await run(stroke(), { ...happy, [AUDIT]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('⛔ an audit comment that does not land stops the action: the mutation NOT SENT, the row says so', [noAudit.exit, mutations(noAudit.seen).length, noAudit.rows[0]?.result.includes('NOT SENT')], [EXIT_ACTION_FAILED, 0, true]);
      const denied = await run(stroke(), { ...happy, [GQL]: [before, { status: 200, json: { data: { dequeuePullRequest: null }, errors: [{ message: 'Resource not accessible by integration' }] } }] });
      t('⛔ GraphQL errors on the mutation (the grant missing) are FAILED naming `Merge queues: write`; the audit comment stands and nothing is read back', [denied.exit, denied.rows[0]?.result.includes('Merge queues: write'), denied.rows[0]?.result.includes('audit comment 6899 stands'), denied.seen.filter((x) => x.call === GQL).length], [EXIT_ACTION_FAILED, true, true, 2]);
      clock = 0;
      const still = await run(stroke(), { ...happy, [GQL]: [before, dequeued, before] }, timing);
      t('⛔ a read-back that still lists the pull is FAILED, UNCONFIRMED, after the window — a 200 is never trusted alone', [still.exit, still.rows[0]?.result.includes('UNCONFIRMED'), still.rows[0]?.result.includes('still lists'), clock], [EXIT_ACTION_FAILED, true, true, DEQUEUE_WINDOW_MS]);
      clock = 0;
      const late = await run(stroke(), { ...happy, [GQL]: [before, dequeued, before, after] }, timing);
      t('an entry gone on a later read lands, read again at the interval, then the pull read twice one interval apart', [late.exit, clock], [EXIT_OK, 2 * DEQUEUE_POLL_MS]);
      clock = 0;
      const merged = await run(stroke({ cause: 'seat-asks' }), { ...happy, ...asks(signed(RELAY_COMMENT_AUTHOR, SESSION)), [PULL_GET]: [pullAt({ mergeable: true, mergeable_state: 'clean' }), pullAt({ state: 'closed', merged: true, merged_at: '2026-11-15T08:40:12Z' })] }, timing);
      t('⛔ a pull that MERGES inside the window left the queue by landing: FAILED naming the merge, never a landed dequeue, never UNCONFIRMED or re-read', [merged.exit, merged.rows[0]?.result.includes('MERGED at 2026-11-15T08:40:12Z'), merged.rows[0]?.result.includes('UNCONFIRMED'), clock], [EXIT_ACTION_FAILED, true, false, 0]);
      const closed = await run(stroke(), { ...happy, [PULL_GET]: [pullAt(), pullAt({ state: 'closed' })] }, timing);
      t('⛔ a pull read back closed unmerged is FAILED too — out of the queue and not open is no dequeue landing', [closed.exit, closed.rows[0]?.result.includes('state closed')], [EXIT_ACTION_FAILED, true]);
      clock = 0;
      const pullLate = await run(stroke(), { ...happy, [PULL_GET]: [pullAt(), { status: 502, json: { message: 'Bad Gateway' } }, pullAt()] }, timing);
      t('a pull read that fails after the queue reads it gone is read again at the interval, and lands when it reads open and unmerged', [pullLate.exit, clock], [EXIT_OK, 2 * DEQUEUE_POLL_MS]);
      clock = 0;
      const secondFails = await run(stroke(), { ...happy, [PULL_GET]: [pullAt(), pullAt(), { status: 502, json: { message: 'Bad Gateway' } }, pullAt()] }, timing);
      t('a SECOND pull read that fails (ok, 502) confirms nothing: the queue is read again at the interval and the pair starts over (ok, ok), landing at three polls', [secondFails.exit, clock, secondFails.seen.filter((x) => x.call === PULL_GET).length, secondFails.seen.filter((x) => x.call === GQL).length], [EXIT_OK, 3 * DEQUEUE_POLL_MS, 5, 4]);
      clock = 0;
      const mergedLate = await run(stroke(), { ...happy, [PULL_GET]: [pullAt(), pullAt(), pullAt({ state: 'closed', merged: true, merged_at: '2026-11-15T08:40:15Z' })] }, timing);
      const mergedLateClock = clock;
      const mergedAtOnly = await run(stroke(), { ...happy, [PULL_GET]: [pullAt(), pullAt(), pullAt({ merged: false, merged_at: '2026-11-15T08:40:15Z' })] }, timing);
      t('⛔ a merge that shows only on the SECOND pull read, one interval after the first read it open and unmerged, is FAILED naming the merge — the queue\'s removal and `merged` arrive in either order; `merged_at` beside a false `merged` reads as merged too', [mergedLate.exit, mergedLate.rows[0]?.result.includes('MERGED at 2026-11-15T08:40:15Z'), mergedLateClock, mergedAtOnly.exit, mergedAtOnly.rows[0]?.result.includes('MERGED')], [EXIT_ACTION_FAILED, true, DEQUEUE_POLL_MS, EXIT_ACTION_FAILED, true]);
      t('dequeuePullAfter: open and merged false lands; merged, closed or an unread merged flag does not', [dequeuePullAfter({ status: 200, json: { state: 'open', merged: false } }).ok, dequeuePullAfter({ status: 200, json: { state: 'closed', merged: true } }).pending, dequeuePullAfter({ status: 200, json: { state: 'closed', merged: false } }).pending, dequeuePullAfter({ status: 200, json: { state: 'open' } }).pending, dequeuePullAfter({ status: 404, json: {} }).pending], [true, false, false, true, true]);
      t('dequeueReadBack: a truncated list is pending, a base with no queue lists nothing', [dequeueReadBack({ pull: 1, queue: { present: true, complete: false, entries: [] } }).pending, dequeueReadBack({ pull: 1, queue: { present: false, complete: true, entries: [] } }).ok], [true, true]);
      const beside = await run(base([stroke().actions[0], { op: 'comment', issue: 1, body: 'x' }]), happy);
      const flake = await run(stroke({ cause: 'flake' }), happy);
      t('⛔ the validator is the executor\'s gate too: beside another action, or a cause outside the three, refused with ZERO requests, exit 2', [[beside.exit, beside.seen.length], [flake.exit, flake.seen.length]], [[EXIT_REFUSED, 0], [EXIT_REFUSED, 0]]);
      const handover = readReal(fileURLToPath(new URL('../check-handover.mjs', import.meta.url)), 'utf8');
      t('RELAY_COMMENT_AUTHOR is check-handover.mjs\'s FLEET_BOT_LOGIN, spelled once each and held equal here', /export const FLEET_BOT_LOGIN = '([^']+)'/.exec(handover)?.[1], RELAY_COMMENT_AUTHOR);
    }

    // ── the hierarchy link ──────────────────────────────────────────────────
    battery("the hierarchy link: sub_issue_add and sub_issue_remove read the parent's and the child's own answers, then the child's parent (add) or the parent's whole list (remove), immediately before ONE write whose body is the child's REST id from its own answer — never its number, never replace_parent; a pull, a transferred or unread card, a child under another parent, one the parent does not list, or a read that is neither answer is zero writes; a child already under this parent is a no-op landed on the list; the answer confirmed only when the parent's list reads the child back (or no longer does) inside the window; a refused write, a list that never settles or never reads whole is FAILED; no annotation, and the rows ride a stroke beside other ops");
    {
      // The measured shapes (2026-10-29, read-only): #26709 answered to #27293 by REST id 6060227467; #26702 is a sibling.
      const PARENT = 27293;
      const CHILD = 26709;
      const CHILD_ID = 6060227467;
      const SIBLING_ID = 6060051871;
      const at = (repo = REPO) => `https://api.github.com/repos/${repo}`;
      const cardOf = (number, id, extra = {}) => ({ status: 200, json: { id, number, repository_url: at(), ...extra } });
      const P_GET = `GET /repos/${REPO}/issues/${PARENT}`;
      const C_GET = `GET /repos/${REPO}/issues/${CHILD}`;
      const C_PARENT = `GET /repos/${REPO}/issues/${CHILD}/parent`;
      const LIST = `GET /repos/${REPO}/issues/${PARENT}/sub_issues`;
      const ADD = `POST /repos/${REPO}/issues/${PARENT}/sub_issues`;
      const REMOVE = `DELETE /repos/${REPO}/issues/${PARENT}/sub_issue`;
      const NO_PARENT = { status: 404, json: { message: 'No parent issue found' } };
      const listOf = (...ids) => ({ status: 200, json: ids.map((id) => ({ id, number: id === CHILD_ID ? CHILD : 1 })) });
      const parentAnswer = { status: 201, json: { id: 6081407279, number: PARENT, html_url: `https://github.test/${REPO}/issues/${PARENT}` } };
      const cards = { ...allowed, [P_GET]: cardOf(PARENT, 6081407279), [C_GET]: cardOf(CHILD, CHILD_ID) };
      const addHappy = { ...cards, [C_PARENT]: NO_PARENT, [ADD]: parentAnswer, [LIST]: listOf(SIBLING_ID, CHILD_ID) };
      const removeHappy = { ...cards, [LIST]: [listOf(SIBLING_ID, CHILD_ID), listOf(SIBLING_ID)], [REMOVE]: { status: 200, json: { id: 6081407279, number: PARENT } } };
      const addStroke = base([{ op: 'sub_issue_add', issue: PARENT, sub_issue: CHILD }]);
      const removeStroke = base([{ op: 'sub_issue_remove', issue: PARENT, sub_issue: CHILD }]);
      let clock = 0;
      const timing = { sleep: async (ms) => { clock += ms; }, now: () => clock };
      const notSent = (r) => [r.exit, writes(r.seen).length, r.rows[0]?.call, r.rows[0]?.status, /REFUSED at the relay's fence/.test(r.rows[0]?.result ?? '')];
      const refusedRow = (write) => [EXIT_ACTION_FAILED, 0, write, 'not sent', true];

      const added = await run(addStroke, addHappy, timing);
      t("⭐ add: the sender gate, the parent's and the child's own answers, the child's parent read, then ONE POST, then the parent's list read back — exit 0", [added.exit, added.seen.map((s) => s.call)], [EXIT_OK, [PERM, P_GET, C_GET, C_PARENT, ADD, LIST]], added.logs.join(' | '));
      t("…the one write's body is exactly { sub_issue_id } — the child's REST id from its own answer, never its number, never replace_parent — under the App token like every request", [writes(added.seen).map((s) => [s.call, s.body]), added.seen.every((s) => s.auth === `Bearer ${TOKEN}`)], [[[ADD, { sub_issue_id: CHILD_ID }]], true]);
      const ADDED = `#${CHILD} (id ${CHILD_ID}) is a sub-issue of #${PARENT} · its list reads 2 sub-issue(s)`;
      t('…the 201 is confirmed by the read-back: the row names the link as the list reads it, the summary row carries it, and no annotation is emitted', [added.rows[0]?.status, added.rows[0]?.result, added.summary.includes(`| 1 | \`sub_issue_add\` | \`${ADD}\` | 201 | ${ADDED} |`), added.annotations, added.logs.filter((l) => l.startsWith('::'))], [201, ADDED, true, [], []], added.summary);
      const removed = await run(removeStroke, removeHappy, timing);
      t("⭐ remove: the two answers, the parent's whole list (the fence), ONE DELETE carrying { sub_issue_id }, then the list read back without the child — exit 0", [removed.exit, removed.seen.map((s) => s.call), writes(removed.seen).map((s) => s.body), removed.rows[0]?.result], [EXIT_OK, [PERM, P_GET, C_GET, LIST, REMOVE, LIST], [{ sub_issue_id: CHILD_ID }], `#${CHILD} (id ${CHILD_ID}) is no longer a sub-issue of #${PARENT} · its list reads 1 sub-issue(s)`], removed.logs.join(' | '));
      // The fences, refused at execute time: the board changed between the seat's request and this run — the write is NOT SENT.
      const ELSEWHERE = { status: 200, json: { id: 1, number: 27000, repository_url: at() } };
      const other = await run(addStroke, { ...addHappy, [C_PARENT]: ELSEWHERE });
      t('⛔ fence free, refused HERE: a child already under ANOTHER parent — zero writes, the POST row not sent, the other parent named and the move refused', [notSent(other), other.rows[0]?.result.includes(`#${CHILD} is already a sub-issue of ${REPO}#27000`) && other.rows[0]?.result.includes('never moves it')], [refusedRow(ADD), true], other.rows[0]?.result);
      const unlisted = await run(removeStroke, { ...removeHappy, [LIST]: listOf(SIBLING_ID) });
      t('⛔ fence listed, refused HERE: a remove of a child the parent does not list — zero writes, the DELETE row not sent, never a blind DELETE', [notSent(unlisted), unlisted.rows[0]?.result.includes(`does not list #${CHILD} (id ${CHILD_ID})`)], [refusedRow(REMOVE), true], unlisted.rows[0]?.result);
      const pullParent = await run(addStroke, { ...addHappy, [P_GET]: cardOf(PARENT, 6081407279, { pull_request: { url: 'x' } }) });
      const movedChild = await run(addStroke, { ...addHappy, [C_GET]: cardOf(CHILD, CHILD_ID, { repository_url: at('objectstack-ai/cloud') }) });
      t("⛔ fence parent and child, refused HERE: a parent that is a pull request, a child transferred away — zero writes, and the link's own read (the child's parent) never taken", [notSent(pullParent), notSent(movedChild), [...pullParent.seen, ...movedChild.seen].some((s) => s.call === C_PARENT), pullParent.rows[0]?.result.includes('is a pull request'), movedChild.rows[0]?.result.includes('— transferred')], [refusedRow(ADD), refusedRow(ADD), false, true, true]);
      const unreadChild = await run(removeStroke, { ...removeHappy, [C_GET]: { status: 404, json: { message: 'Not Found' } } });
      t("⛔ an unread child is never judged: zero writes, the parent's list never read, both the child and the unjudged listing named", [notSent(unreadChild), unreadChild.seen.some((s) => s.call === LIST), ['fence `child`', 'fence `listed`'].every((n) => unreadChild.rows[0]?.result.includes(n))], [refusedRow(REMOVE), false, true], unreadChild.rows[0]?.result);
      const blindParent = await run(addStroke, { ...addHappy, [C_PARENT]: { status: 503, json: { message: 'down' } } });
      t("⛔ a child's parent read that answers neither a parent nor 404 is never read as free: zero writes, the status named", [notSent(blindParent), blindParent.rows[0]?.result.includes('answered HTTP 503 (down), neither a parent nor 404')], [refusedRow(ADD), true]);
      const truncated = await run(removeStroke, { ...removeHappy, [LIST]: { status: 200, json: Array.from({ length: SUB_ISSUE_LIST_PAGE_SIZE }, (_, k) => ({ id: CHILD_ID + 1 + k })) } });
      t("⛔ a parent's list past its page cap is a SUBSET, never read as listed or absent: the remove is refused, zero writes, every page walked", [notSent(truncated), truncated.rows[0]?.result.includes('a truncated list is a SUBSET'), truncated.seen.filter((s) => s.call === LIST).length], [refusedRow(REMOVE), true, SUB_ISSUE_LIST_PAGE_CAP]);
      // The no-op: the child already answers to THIS parent.
      const HERE = { status: 200, json: { id: 6081407279, number: PARENT, repository_url: at() } };
      const noop = await run(addStroke, { ...addHappy, [C_PARENT]: HERE }, timing);
      t('an add whose child already answers to THIS parent sends NOTHING: zero writes, exit 0, the row not sent and saying no-op — landed only because the list read it back', [noop.exit, writes(noop.seen).length, noop.seen.at(-1)?.call, noop.rows[0]?.status, noop.rows[0]?.result.startsWith('no-op, nothing sent: ')], [EXIT_OK, 0, LIST, 'not sent', true], noop.rows[0]?.result);
      clock = 0;
      const split = await run(addStroke, { ...addHappy, [C_PARENT]: HERE, [LIST]: listOf(SIBLING_ID) }, timing);
      t("⛔ …but a no-op the list does not read back is FAILED after the window — the two reads disagree — still with zero writes", [split.exit, writes(split.seen).length, split.rows[0]?.result.includes('the two reads disagree'), clock], [EXIT_ACTION_FAILED, 0, true, SUB_ISSUE_WINDOW_MS]);
      // The write's answer, and the read-back that confirms it.
      const refused = await run(addStroke, { ...addHappy, [ADD]: { status: 422, json: { message: 'Validation Failed' } } });
      t("a 422 on the POST is a FAILED action with the platform's sentence, and nothing is read back after it", [refused.exit, refused.rows[0]?.status, refused.rows[0]?.result.includes('Validation Failed'), refused.seen.some((s) => s.call === LIST)], [EXIT_ACTION_FAILED, 422, true, false]);
      clock = 0;
      const never = await run(addStroke, { ...addHappy, [LIST]: listOf(SIBLING_ID) }, timing);
      t("⛔ a read-back that never lists the child is a FAILED action — UNCONFIRMED, naming the id and never to re-send — after the window, polled at the interval", [never.exit, never.rows[0]?.status, ['UNCONFIRMED', `does not list the child's id ${CHILD_ID}`, 'do not re-send'].every((s) => never.rows[0]?.result.includes(s)), clock, never.seen.filter((s) => s.call === LIST).length], [EXIT_ACTION_FAILED, 201, true, SUB_ISSUE_WINDOW_MS, SUB_ISSUE_WINDOW_MS / SUB_ISSUE_POLL_MS + 1], never.rows[0]?.result);
      clock = 0;
      const late = await run(addStroke, { ...addHappy, [LIST]: [listOf(SIBLING_ID), listOf(SIBLING_ID), listOf(SIBLING_ID, CHILD_ID)] }, timing);
      t('a link the list shows on a later read lands, read again at the interval until it does', [late.exit, late.rows[0]?.result, clock], [EXIT_OK, ADDED, 2 * SUB_ISSUE_POLL_MS]);
      clock = 0;
      const stuck = await run(removeStroke, { ...removeHappy, [LIST]: listOf(SIBLING_ID, CHILD_ID) }, timing);
      t('⛔ a remove whose list still lists the child after the window is FAILED, UNCONFIRMED, naming the id', [stuck.exit, stuck.rows[0]?.result.includes(`still lists the child's id ${CHILD_ID}`), stuck.rows[0]?.result.includes('UNCONFIRMED')], [EXIT_ACTION_FAILED, true, true]);
      clock = 0;
      const blind = await run(addStroke, { ...addHappy, [LIST]: [listOf(SIBLING_ID), { status: 502, json: { message: 'Bad Gateway' } }] }, timing);
      t("⛔ a read-back list that stops answering is FAILED, UNCONFIRMED, naming the read", [blind.exit, blind.rows[0]?.result.includes("sub-issue list could not be read"), blind.rows[0]?.result.includes('UNCONFIRMED')], [EXIT_ACTION_FAILED, true, true]);
      const paged = await run(addStroke, { ...addHappy, [LIST]: [{ status: 200, json: Array.from({ length: SUB_ISSUE_LIST_PAGE_SIZE }, (_, k) => ({ id: k + 1 })) }, listOf(CHILD_ID)] }, timing);
      t("the list is walked page by page: a child on page 2 of a full page 1 is read back, the row counting every entry", [paged.exit, paged.seen.filter((s) => s.call === LIST).length, paged.rows[0]?.result], [EXIT_OK, 2, `#${CHILD} (id ${CHILD_ID}) is a sub-issue of #${PARENT} · its list reads ${SUB_ISSUE_LIST_PAGE_SIZE + 1} sub-issue(s)`]);
      // The stroke: the rows ride beside other issue ops — no alone — and the validator is the executor's gate too.
      const mixed = await run(base([{ op: 'comment', issue: PARENT, body: 'x' }, { op: 'sub_issue_add', issue: PARENT, sub_issue: CHILD }]), { ...addHappy, [`POST /repos/${REPO}/issues/${PARENT}/comments`]: { status: 201, json: { id: 9 } } }, timing);
      t('beside a comment in one stroke both land, in order — the rows spend the literal issues grant and travel with the other issue ops', [mixed.exit, writes(mixed.seen).map((s) => s.call)], [EXIT_OK, [`POST /repos/${REPO}/issues/${PARENT}/comments`, ADD]]);
      const self = await run(base([{ op: 'sub_issue_add', issue: PARENT, sub_issue: PARENT }]), addHappy);
      const widened = await run(base([{ op: 'sub_issue_add', issue: PARENT, sub_issue: CHILD, replace_parent: true }]), addHappy);
      const byId = await run(base([{ op: 'sub_issue_remove', issue: PARENT, sub_issue: String(CHILD) }]), removeHappy);
      t("⛔ the validator is the executor's gate too: an issue as its own sub-issue, a replace_parent flag, or the child as a string — refused with ZERO requests, exit 2", [[self.exit, self.seen.length], [widened.exit, widened.seen.length], [byId.exit, byId.seen.length]], [[EXIT_REFUSED, 0], [EXIT_REFUSED, 0], [EXIT_REFUSED, 0]]);
    }

    // ── the summary ─────────────────────────────────────────────────────────
    battery('the summary: request, sender and role, session, target, one row per request');
    {
      const ok = await run(base([{ op: 'comment', issue: 1, body: 'a' }, { op: 'labels_remove', issue: 1, labels: ['x', 'y'] }]), {
        ...allowed,
        [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1, html_url: 'https://github.test/c/1' } },
        [`DELETE /repos/${REPO}/issues/1/labels/x`]: { status: 200, json: [] },
        [`DELETE /repos/${REPO}/issues/1/labels/y`]: { status: 200, json: [] },
      }, { file: paceFile });
      t('the header names the request id, sender with role, session and target', ok.summary.includes('fleet-write `fw-test-1`') && ok.summary.includes('`os-support-ai` (write)') && ok.summary.includes('session_01ABCDEFGHJKMNPQRSTVWXYZ') && ok.summary.includes(`\`${REPO}\``));
      t('one row per REQUEST — two labels are two rows under one action', ok.summary.split('\n').filter((l) => l.startsWith('| 2 |')).length, 2);
      t('each row carries op, endpoint, status and result', ok.summary.includes(`| 1 | \`comment\` | \`POST /repos/${REPO}/issues/1/comments\` | 201 | id 1 https://github.test/c/1 |`));
      t('the last line counts what landed', ok.summary.trim().endsWith('✓ 3 request(s) landed, every action done.'));
      t('a refusal summary says zero writes', summaryText({ payload: base([]), sender: 's', rows: [], refusal: 'x' }).includes('zero writes'));
    }

    // ── redaction ───────────────────────────────────────────────────────────
    battery('redaction: the token reaches no summary line, log line or error');
    {
      const echo = await run(base([{ op: 'comment', issue: 1, body: 'a' }]), {
        ...allowed,
        [`POST /repos/${REPO}/issues/1/comments`]: { status: 401, json: { message: `Bad credentials for ${TOKEN}` } },
      });
      const everything = [echo.summary, ...echo.logs, ...echo.rows.map((r) => r.result)].join('\n');
      t('⛔ a platform sentence that echoed the token is scrubbed everywhere it lands', everything.includes(TOKEN), false, everything.slice(0, 300));
      t('…and the scrubbed spelling is what appears instead', everything.includes('<redacted>'));
      const thrown = await run(base([{ op: 'comment', issue: 1, body: 'a' }]), { ...allowed, [`POST /repos/${REPO}/issues/1/comments`]: { throws: `socket hung up sending ${TOKEN}` } });
      t('a transport error that echoed the token is scrubbed too', [thrown.summary, ...thrown.logs].join('\n').includes(TOKEN), false);
    }

    // ── an issue body on a private repository ───────────────────────────────
    // This run's log is public while the issue it files may sit on a private repository and hold a security
    // mechanism (pm-dispatch `references/security-findings.md`). The battery pins the four channels where the
    // title and body never surface; on a refusal `requestLanded` withholds a platform message that quotes the body
    // sent, as the advisory rows do (`advisoryRefusalCause`), and keeps the status and a message that quotes nothing.
    battery("an issue_create's title and body on a private repository: they reach no log line, row, step summary or annotation when the stroke lands, when the platform refuses it with a message quoting either — the row keeps the status, withholds that message and prints one that quotes nothing —, when the transport fails, or when the payload is refused for an over-cap or ill-typed body — the refusal names the key and the byte count alone");
    {
      // Spaces and punctuation: prose, never an id's, a label's or a login's shape.
      const MARKER = 'ISSUE MARKER: how the flaw is reached, never to be logged';
      const PRIVATE = 'objectstack-ai/cloud';
      const privatePerm = `GET /repos/${PRIVATE}/collaborators/os-support-ai/permission`;
      const privateAllowed = { [privatePerm]: allowed[PERM] };
      const filed = (extra = {}) => ({ request_id: 'fw-test-1', repo: PRIVATE, session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ', actions: [{ op: 'issue_create', title: `${MARKER} — the title`, body: `${MARKER} — the body`, labels: ['security'], ...extra }], dispatched_at: '2026-09-22T09:00:00.000Z' });
      const CREATE = `POST /repos/${PRIVATE}/issues`;
      const issueUrl = (repo, n) => `https://github.test/${repo}/issues/${n}`;
      const surfaced = (r) => [r.summary ?? '', ...(r.logs ?? []), ...(r.rows ?? []).map((row) => JSON.stringify(row)), ...(r.annotations ?? []).map((a) => JSON.stringify(a))].join('\n');
      // The platform's answer echoes the title and body back, as GitHub's does.
      const landed = await run(filed(), { ...privateAllowed, [CREATE]: { status: 201, json: { number: 41, html_url: issueUrl(PRIVATE, 41), title: MARKER, body: MARKER } } });
      t('positive control: the marker rides the request the platform receives, so the sweep below looks for text that is there', [landed.exit, writes(landed.seen)[0]?.body?.body?.includes(MARKER), writes(landed.seen)[0]?.body?.title?.includes(MARKER)], [EXIT_OK, true, true]);
      t('⛔ a landed issue_create — its answer echoing the title and body — prints neither in any log line, row, step summary or annotation: the row and the notice carry the number and the url alone', [surfaced(landed).includes('ISSUE MARKER'), landed.rows.map((r) => r.result), landed.annotations], [false, [`#41 ${issueUrl(PRIVATE, 41)}`], [{ action: 1, op: 'issue_create', number: 41, url: issueUrl(PRIVATE, 41), repo: PRIVATE }]], surfaced(landed).slice(0, 300));
      // A refusal whose message quotes the title or the body, the case a 422 on a malformed issue can answer.
      const quoting = await run(filed(), { ...privateAllowed, [CREATE]: { status: 422, json: { message: `Validation Failed: body "${MARKER} — the body" is invalid`, errors: [{ message: MARKER }] } } });
      t('⛔ a refusal whose message quotes the body is a FAILED action that keeps the status and prints neither the title nor the body in any log line, row, step summary or annotation', [quoting.exit, surfaced(quoting).includes('ISSUE MARKER'), quoting.rows.map((r) => [r.status, r.result])], [EXIT_ACTION_FAILED, false, [[422, "FAILED: HTTP 422 — the platform's message is not printed: it quotes the body sent, and no row prints that"]]], surfaced(quoting).slice(0, 300));
      // Every 16-character run of this title holds a pipe, so only the flattened comparison can find it in the slashed message.
      const flattened = await run(filed({ title: 'one | two | three | four | five | six' }), { ...privateAllowed, [CREATE]: { status: 422, json: { message: 'title: one / two / three / four / five / six' } } });
      t('⛔ …and a quoted run that straddles a pipe flattened to a slash is caught whichever side was rewritten', [flattened.exit, surfaced(flattened).includes('three / four'), flattened.rows[0]?.result], [EXIT_ACTION_FAILED, false, "FAILED: HTTP 422 — the platform's message is not printed: it quotes the body sent, and no row prints that"], surfaced(flattened).slice(0, 300));
      const plain = await run(filed(), { ...privateAllowed, [CREATE]: { status: 410, json: { message: 'Issues are disabled for this repo' } } });
      t('…a refusal whose message quotes nothing of the body is printed as the platform gives it, beside its status', [plain.exit, plain.rows[0]?.result, surfaced(plain).includes('ISSUE MARKER')], [EXIT_ACTION_FAILED, 'FAILED: HTTP 410 — Issues are disabled for this repo', false]);
      const severed = await run(filed(), { ...privateAllowed, [CREATE]: { throws: `socket hung up sending ${MARKER}` } });
      t('⛔ a transport failure whose text quotes the body is a FAILED action that prints neither the title nor the body', [severed.exit, surfaced(severed).includes('ISSUE MARKER')], [EXIT_ACTION_FAILED, false], surfaced(severed).slice(0, 300));
      const overCap = await run(filed({ body: `${MARKER} ${'x'.repeat(60_000)}` }), privateAllowed);
      t('⛔ an over-cap body is refused before any write, naming the key and the byte count — never the text', [overCap.exit, writes(overCap.seen).length, surfaced(overCap).includes('ISSUE MARKER'), surfaced(overCap).includes('actions[0].body is 60058 bytes, over its cap of 60000')], [EXIT_REFUSED, 0, false, true], surfaced(overCap).slice(0, 300));
      const illTyped = await run(filed({ body: [MARKER] }), privateAllowed);
      t('⛔ an ill-typed body is refused before any write, naming the key and the shape — never the text', [illTyped.exit, writes(illTyped.seen).length, surfaced(illTyped).includes('ISSUE MARKER'), surfaced(illTyped).includes('actions[0].body')], [EXIT_REFUSED, 0, false, true], surfaced(illTyped).slice(0, 300));
    }

    // ── the batch gap on the runner ─────────────────────────────────────────
    battery("the batch gap on the runner: a stroke carrying DEFAULT_BATCH_THRESHOLD or more content-creating actions is announced as ONE rule ⑤ batch before its first write — on an injected clock every write through the last content-creating one leaves a full DEFAULT_BATCH_GAP_MS after the one before, and the pacing is exactly what the seat budgets; below the threshold, after the batch and on a landing stroke rule ①'s gap; a stroke the job cannot hold refused with ZERO requests; an announcement the log cannot record refused before the first write");
    {
      const { DEFAULT_BATCH_GAP_MS, DEFAULT_BATCH_THRESHOLD, DEFAULT_MIN_GAP_MS } = await import('../write-pace.mjs');
      const UI = 'objectstack-ai/objectui';
      const PERM_UI = `GET /repos/${UI}/collaborators/os-support-ai/permission`;
      const created = { [PERM_UI]: allowed[PERM], [`POST /repos/${UI}/issues`]: { status: 201, json: { number: 13122, html_url: `https://github.test/${UI}/issues/13122` } }, [`POST /repos/${UI}/issues/13122/labels`]: { status: 200, json: [{ name: 'x' }] } };
      const cards = (n) => Array.from({ length: n }, (_, i) => ({ op: 'issue_create', title: `Card ${i + 1}`, body: 'B' }));
      // The runner's throttle at its DEFAULTS, on a clock that moves only when the throttle sleeps — every request is stamped with it.
      const clocked = async (actions, { file = join(dir, `batch-${paceCase++}.jsonl`), repo = UI, answers = created } = {}) => {
        let nowMs = Date.UTC(2026, 9, 20, 4, 27, 43);
        const paceLines = [];
        const stamps = [];
        const inner = platform(answers, []);
        const logs = [];
        const pace = {
          file,
          env: {},
          now: () => nowMs,
          sleep: async (ms) => {
            nowMs += ms;
          },
          sleepSync: (ms) => {
            nowMs += ms;
          },
          log: (l) => paceLines.push(l),
          exit: (code) => {
            throw Object.assign(new Error(`throttle refused with exit ${code}`), { throttleExit: code });
          },
        };
        const fetchImpl = async (url, init) => {
          stamps.push({ call: `${init?.method ?? 'GET'} ${new URL(url).pathname}`, at: nowMs });
          return inner(url, init);
        };
        let r;
        try {
          r = await executeFleetWrite({ payload: { ...base(actions), repo }, sender: 'os-support-ai', token: TOKEN }, { fetch: fetchImpl, pace, log: (l) => logs.push(l) });
        } catch (e) {
          if (e?.throttleExit === undefined) throw e;
          r = { exit: e.throttleExit, rows: [], summary: '', lines: [], throttled: true };
        }
        const w = stamps.filter((s) => !s.call.startsWith('GET '));
        return { ...r, stamps, writes: w, gaps: w.slice(1).map((s, i) => s.at - w[i].at), logs, paceLines, file };
      };

      const five = await clocked(cards(DEFAULT_BATCH_THRESHOLD));
      t(
        `⛔ THE PIN: ${DEFAULT_BATCH_THRESHOLD} issue_create actions in one stroke — every write leaves at least ${DEFAULT_BATCH_GAP_MS} ms after the one before (injected clock)`,
        [five.exit, five.writes.length, five.gaps.length, five.gaps.every((g) => g >= DEFAULT_BATCH_GAP_MS)],
        [EXIT_OK, DEFAULT_BATCH_THRESHOLD, DEFAULT_BATCH_THRESHOLD - 1, true],
        `gaps ${JSON.stringify(five.gaps)}`,
      );
      t("…and the pacing the runner pays is exactly the pacing the seat budgets for (strokePacing — the packer's refusal and the run-poller's wait)", five.gaps.reduce((a, b) => a + b, 0), strokePacing(base(cards(DEFAULT_BATCH_THRESHOLD))).pacingMs);
      const announced = five.paceLines.findIndex((l) => l.includes(`batch of ${DEFAULT_BATCH_THRESHOLD} ${BATCH_KIND} item(s) announced`));
      const firstLanded = five.logs.findIndex((l) => l.startsWith('  ✓ action 1 '));
      const said = five.logs.findIndex((l) => l.includes('rule ⑤ —'));
      t('ONE announcement, recorded by write-pace itself under this kind, before the first write — and the transcript says it before the first landing', [five.paceLines.filter((l) => l.includes('announced for token key')).length, announced >= 0, said >= 0 && said < firstLanded, firstLanded > 0], [1, true, true, true]);
      t('…the summary names the pacing in one line, and the token reached neither the summary nor the pace log', [five.summary.includes(`- pacing: rule ⑤ — ${DEFAULT_BATCH_THRESHOLD} content-creating action(s)`), five.summary.includes(TOKEN), readReal(five.file, 'utf8').includes(TOKEN)], [true, false, false]);

      const four = await clocked(cards(DEFAULT_BATCH_THRESHOLD - 1));
      t(`one below the threshold: no announcement, rule ①'s ${DEFAULT_MIN_GAP_MS} ms gap — unchanged`, [four.exit, four.paceLines.some((l) => l.includes('announced')), four.gaps.every((g) => g === DEFAULT_MIN_GAP_MS), four.summary.includes('- pacing:')], [EXIT_OK, false, true, false], `gaps ${JSON.stringify(four.gaps)}`);

      const trailing = await clocked([...cards(DEFAULT_BATCH_THRESHOLD), { op: 'labels_add', issue: 13122, labels: ['x'] }, { op: 'labels_add', issue: 13122, labels: ['x'] }]);
      t(
        'the batch covers the writes THROUGH the last content-creating one; the writes after it keep rule ①\'s gap',
        [trailing.exit, trailing.gaps.slice(0, DEFAULT_BATCH_THRESHOLD - 1).every((g) => g >= DEFAULT_BATCH_GAP_MS), trailing.gaps.slice(DEFAULT_BATCH_THRESHOLD - 1)],
        [EXIT_OK, true, [DEFAULT_MIN_GAP_MS, DEFAULT_MIN_GAP_MS]],
        `gaps ${JSON.stringify(trailing.gaps)}`,
      );

      const landing = await clocked([{ op: 'pr_ready', pull: 12 }, { op: 'automerge_enable', pull: 12 }], {
        repo: REPO,
        answers: {
          ...allowed,
          [`GET /repos/${REPO}/pulls/12`]: { status: 200, json: { number: 12, node_id: 'PR_kwDO' } },
          // The governed-review follow-up after pr_ready reads the pull's files (its own battery); an ungoverned diff adds no write, so the gap reading is unchanged.
          [`GET /repos/${REPO}/pulls/12/files`]: { status: 200, json: [] },
          'POST /graphql': [
            { status: 200, json: { data: { markPullRequestReadyForReview: { pullRequest: { number: 12, isDraft: false } } } } },
            { status: 200, json: { data: { enablePullRequestAutoMerge: { pullRequest: { number: 12, autoMergeRequest: { enabledAt: 'now', mergeMethod: 'SQUASH' } } } } } },
          ],
        },
      });
      t('a landing stroke (pr_ready + automerge_enable) carries no content-creating action — no announcement, rule ①\'s gap', [landing.exit, landing.paceLines.some((l) => l.includes('announced')), landing.gaps], [EXIT_OK, false, [DEFAULT_MIN_GAP_MS]]);

      const over = strokePacing(base(cards(1))).maxBatchWrites + 1;
      const refused = await clocked(cards(over));
      t(
        `a stroke of ${over} content-creating actions — one batched write past what the job can hold — is exit 2 with ZERO requests, not even the permission read`,
        [refused.exit, refused.stamps.length, refused.summary.includes("over the relay job's budget") && refused.summary.includes('zero writes')],
        [EXIT_REFUSED, 0, true],
      );
      t('…and the refusal names the per-op doors and the announcement, never a shorter gap', refused.logs.some((l) => l.includes('REFUSED') && l.includes('scripts/pm/issue-create.mjs') && l.includes('--announce-batch N') && l.includes('Never a shorter gap')));

      writeFileSync(join(dir, 'not-a-directory'), 'x', 'utf8');
      const unrecordable = await clocked(cards(DEFAULT_BATCH_THRESHOLD), { file: join(dir, 'not-a-directory', 'pace.jsonl') });
      t('an announcement the pace log cannot record is exit 10 before the first write — the sender gate read, ZERO writes, the throttle\'s own refusal printed', [unrecordable.exit, unrecordable.stamps.map((s) => s.call), unrecordable.logs.some((l) => l.includes('REFUSED — the throttle cannot write its log'))], [EXIT_WRITE_PACE_REFUSED, [PERM_UI], true]);
    }

    // ── the wiring ──────────────────────────────────────────────────────────
    battery('the wiring: both halves around every write verb, on the roster');
    {
      const { WIRED_WRITE_TOOLS } = await import('../write-pace.mjs');
      const own = readReal(SELF_PATH, 'utf8');
      t('write-pace lists this file among the wired write tools', WIRED_WRITE_TOOLS.includes('scripts/pm/fleet-write/execute.mjs'));
      t('this file calls both halves, guarded by the write-verb predicate', own.includes('paceWrite(') && own.includes('noteResponse(') && own.includes('isWriteMethod('));
      const records = readReal(paceFile, 'utf8');
      t("the writes above were paced under their verbs — the base sync's PUT among them; the reads were not", [records.includes('fleet-write POST'), records.includes('fleet-write DELETE'), records.includes('fleet-write PATCH'), records.includes('fleet-write PUT'), records.includes('fleet-write GET')], [true, true, true, true, false]);
      t('⛔ and the token never reached the throttle\'s log', records.includes(TOKEN), false);
    }

    // ── the annotations ─────────────────────────────────────────────────────
    battery("the annotations: ONE notice per landed op that creates or moves a card — op, number and url read from the platform's answer, never the request; none for any other op, a failed request or an answer that cannot be reported; the reader's own parser reads back exactly what was emitted");
    {
      const UI = 'objectstack-ai/objectui';
      const notices = (r) => r.logs.filter((l) => l.startsWith('::'));
      /** The data half of a workflow command, unescaped the way the runner stores it as the annotation's message. */
      const messageOf = (line) => line.slice(line.indexOf('::', 2) + 2).replace(/%0A/g, '\n').replace(/%0D/g, '\r').replace(/%25/g, '%');
      const issueUrl = (repo, n) => `https://github.test/${repo}/issues/${n}`;
      t('the two tables name exactly the ops that create or move a card: issue_create and transfer', [Object.keys(ANNOTATION_ANSWERS).sort(), Object.keys(ANNOTATED_OPS).sort()], [['issue_create', 'transfer'], ['issue_create', 'transfer']]);

      const created = await run(base([{ op: 'issue_create', title: 'I', body: 'B' }]), { ...allowed, [`POST /repos/${REPO}/issues`]: { status: 201, json: { number: 10, html_url: issueUrl(REPO, 10) } } }, { file: paceFile });
      t(
        'a landed issue_create prints exactly ONE workflow command: a notice titled `fleet-write issue_create` whose message names the action, op, number and url',
        [created.exit, notices(created)],
        [EXIT_OK, [`::notice title=fleet-write issue_create::fleet-write action=1 op=issue_create number=10 url=${issueUrl(REPO, 10)}`]],
        created.logs.join(' | '),
      );
      const back = parseRelayAnnotation(messageOf(notices(created)[0] ?? ''));
      t("…which the reader's own parser reads back as exactly what the run returns as emitted", [back, created.annotations], [{ action: 1, op: 'issue_create', number: 10, url: issueUrl(REPO, 10), repo: REPO }, [{ action: 1, op: 'issue_create', number: 10, url: issueUrl(REPO, 10), repo: REPO }]]);

      const moved = await run(base([{ op: 'transfer', issue: 7, target_repo: UI }]), {
        ...allowed,
        [`GET /repos/${UI}/collaborators/os-support-ai/permission`]: { status: 200, json: { permission: 'write', role_name: 'write' } },
        [`GET /repos/${REPO}/issues/7`]: { status: 200, json: { number: 7, node_id: 'I_7', repository_url: `https://api.github.test/repos/${REPO}` } },
        [`GET /repos/${UI}`]: { status: 200, json: { node_id: 'R_ui' } },
        'POST /graphql': { status: 200, json: { data: { transferIssue: { issue: { number: 31, url: issueUrl(UI, 31), repository: { nameWithOwner: UI } } } } } },
      }, { file: paceFile });
      t("⛔ a transfer's notice carries the number and url the transferIssue ANSWER placed on the target — #31 on the target, never the request's #7", [moved.exit, moved.annotations, notices(moved).length], [EXIT_OK, [{ action: 1, op: 'transfer', number: 31, url: issueUrl(UI, 31), repo: UI }], 1], moved.logs.join(' | '));

      const quiet = await run(base([
        { op: 'comment', issue: 1, body: 'a' },
        { op: 'labels_add', issue: 1, labels: ['x'] },
        { op: 'issue_patch', issue: 1, state: 'closed' },
        { op: 'pr_create', title: 'T', head: 'h', base: 'main' },
      ]), {
        ...allowed,
        [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 1, html_url: issueUrl(REPO, 1) } },
        [`POST /repos/${REPO}/issues/1/labels`]: { status: 200, json: [{ name: 'x' }] },
        [`PATCH /repos/${REPO}/issues/1`]: { status: 200, json: { number: 1, html_url: issueUrl(REPO, 1) } },
        [`POST /repos/${REPO}/pulls`]: { status: 201, json: { number: 9, html_url: `https://github.test/${REPO}/pull/9` } },
        // ⛔ No governed-review follow-up after a create (its own battery): the pull's files are never read, and no note is emitted.
      }, { file: paceFile });
      t('no other op emits one — a comment, labels, a patch and a NEW PULL REQUEST all landed, zero workflow commands, zero notes', [quiet.exit, notices(quiet), quiet.annotations], [EXIT_OK, [], []]);

      const mixed = await run(base([{ op: 'issue_create', title: 'A', body: 'a' }, { op: 'comment', issue: 1, body: 'c' }, { op: 'issue_create', title: 'B', body: 'b' }]), {
        ...allowed,
        [`POST /repos/${REPO}/issues`]: { status: 201, json: { number: 11, html_url: issueUrl(REPO, 11) } },
        [`POST /repos/${REPO}/issues/1/comments`]: { status: 201, json: { id: 2 } },
      }, { file: paceFile });
      t('one per annotated action, in order, each naming its OWN action index — 1 and 3 around the comment', mixed.annotations.map((a) => [a.action, a.op]), [[1, 'issue_create'], [3, 'issue_create']]);

      const refused = await run(base([{ op: 'issue_create', title: 'I', body: 'B' }]), { ...allowed, [`POST /repos/${REPO}/issues`]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      t('a create the platform refused emits nothing', [refused.exit, notices(refused), refused.annotations], [EXIT_ACTION_FAILED, [], []]);
      const blank = await run(base([{ op: 'issue_create', title: 'I', body: 'B' }]), { ...allowed, [`POST /repos/${REPO}/issues`]: { status: 201, json: {} } });
      t('an answer that carries no number and url emits nothing, says so, and the action still landed', [blank.exit, notices(blank), blank.logs.some((l) => l.includes('no annotation — the answer carries no number and url'))], [EXIT_OK, [], true]);
      const elsewhere = await run(base([{ op: 'issue_create', title: 'I', body: 'B' }]), { ...allowed, [`POST /repos/${REPO}/issues`]: { status: 201, json: { number: 12, html_url: issueUrl(UI, 12) } } });
      t('⛔ an answer whose url names another repository than the op lands on emits nothing, naming it', [notices(elsewhere), elsewhere.logs.some((l) => l.includes(`names ${UI}, not ${REPO}`))], [[], true]);

      t(
        "the command's escapes are actions/toolkit's: data escapes %, CR and LF; a property also : and ,",
        [escapeCommandData('a%b\r\nc'), escapeCommandProperty('t: a,b%'), annotationCommand({ action: 2, op: 'transfer', number: 5, url: 'https://github.test/o/r/issues/5?x=%41' })],
        ['a%25b%0D%0Ac', 't%3A a%2Cb%25', '::notice title=fleet-write transfer::fleet-write action=2 op=transfer number=5 url=https://github.test/o/r/issues/5?x=%2541'],
      );
      // The other annotations a relay run carries, measured on a live run's check run: the runner's image notice and an action's deprecation warning.
      t(
        "the parser reads ONLY the relay's own message: the runner's notices, a deprecation warning, an op outside the table, or a url that disagrees with its number are null",
        [
          parseRelayAnnotation('"The ubuntu-latest label will migrate to Ubuntu 26 beginning October 19, 2026."'),
          parseRelayAnnotation("Input 'app-id' has been deprecated with message: Use 'client-id' instead."),
          parseRelayAnnotation(relayAnnotationMessage({ action: 1, op: 'pr_create', number: 9, url: issueUrl(REPO, 9) })),
          parseRelayAnnotation(relayAnnotationMessage({ action: 1, op: 'issue_create', number: 9, url: issueUrl(REPO, 8) })),
          parseRelayAnnotation(`${relayAnnotationMessage({ action: 1, op: 'issue_create', number: 9, url: issueUrl(REPO, 9) })} trailing`),
          parseRelayAnnotation(null),
        ],
        [null, null, null, null, null, null],
      );
      // The needle is assembled so this line does not match itself: a pattern for the message would spell its number group.
      t('⛔ the parser is the reader\'s, imported — this file spells no pattern for the message of its own', [readReal(SELF_PATH, 'utf8').includes(['number=', '(['].join('')), typeof parseRelayAnnotation], [false, 'function']);
    }

    // ── the mailbox branch delete ───────────────────────────────────────────
    battery("the mailbox branch delete: the pull's own answer, the open pulls on its head and the ref read immediately before ONE DELETE of the ref under the App token — an open, unlabelled, other-headed or forked pull, an open pull on that head, a ref moved off the pull's head, or a read that does not answer is zero writes with every failing fence named; the DELETE lands only when the ref reads back absent, a ref already gone an idempotent landing and one still there FAILED; and mailbox-open's close stroke — comment, close, delete — leaves no branch, while a head outside claude/mailbox-* sends no DELETE");
    {
      const PR = 30141;
      const BR = 'claude/mailbox-ui-3';
      const PULL = `GET /repos/${REPO}/pulls/${PR}`;
      const OPEN = `GET /repos/${REPO}/pulls`;
      const DEL = `DELETE /repos/${REPO}/git/refs/heads/${BR}`;
      const BACK = `GET /repos/${REPO}/git/ref/heads/${BR}`;
      const HEAD = 'a'.repeat(40);
      const at = (sha) => ({ status: 200, json: { ref: `refs/heads/${BR}`, object: { sha, type: 'commit' } } });
      const box = (o = {}) => ({ number: PR, state: 'closed', labels: [{ name: 'pm:mailbox' }, { name: 'pinned' }], head: { ref: BR, sha: HEAD, repo: { full_name: REPO } }, ...o });
      const good = { ...allowed, [PULL]: { status: 200, json: box() }, [OPEN]: { status: 200, json: [] }, [DEL]: { status: 204, json: null }, [BACK]: [at(HEAD), { status: 404, json: { message: 'Not Found' } }] };
      const drop = base([{ op: 'mailbox_branch_delete', pull: PR, branch: BR }]);
      const ok = await run(drop, good);
      t("the good case: the pull, the open pulls on its head, the ref at the pull's head, then ONE DELETE of the ref under the App token, then the ref read back absent — exit 0, the row naming it deleted", [ok.exit, ok.seen.slice(1).map((s) => s.call), writes(ok.seen).map((s) => [s.call, s.body, s.auth]), ok.rows[0].result, ok.annotations], [EXIT_OK, [PULL, OPEN, BACK, DEL, BACK], [[DEL, null, `Bearer ${TOKEN}`]], `deleted ${BR} (read back absent)`, []]);
      const urls = [];
      await mailboxBranchPreflight(OPS.mailbox_branch_delete.requests({ op: 'mailbox_branch_delete', pull: PR, branch: BR }, REPO)[0], { repo: REPO }, 'https://api.test', { token: TOKEN, fetch: async (url) => (urls.push(url), { status: 200, headers: new Headers(), json: async () => [] }) });
      t("the open-pulls read is filtered to this repository's owner and the branch — an unfiltered or mis-owned read would answer for other heads", urls[1], `https://api.test/repos/${REPO}/pulls?state=open&head=objectstack-ai%3Aclaude%2Fmailbox-ui-3`);
      const fences = [
        [{ [PULL]: { status: 200, json: box({ state: 'open' }) } }, 'the pull is open, not closed'],
        [{ [PULL]: { status: 200, json: box({ labels: [{ name: 'pinned' }] }) } }, 'does not carry pm:mailbox'],
        [{ [PULL]: { status: 200, json: box({ head: { ref: 'claude/mailbox-ui-2', sha: HEAD, repo: { full_name: REPO } } }) } }, "the pull's head is claude/mailbox-ui-2, not claude/mailbox-ui-3"],
        [{ [PULL]: { status: 200, json: box({ head: { ref: BR, sha: HEAD, repo: { full_name: 'someone/objectstack' } } }) } }, "head lives on someone/objectstack, not objectstack-ai/objectstack"],
        [{ [BACK]: at('b'.repeat(40)) }, `${BR} is at bbbbbbbbbbbb, not the pull's head aaaaaaaaaaaa — a commit pushed after the close is not the mailbox's`],
        [{ [BACK]: { status: 503, json: { message: 'down' } } }, 'the ref claude/mailbox-ui-3 could not be read'],
        [{ [OPEN]: { status: 200, json: [{ number: 30999 }] } }, 'open pull(s) #30999 have claude/mailbox-ui-3 as head — the DELETE would close them'],
        [{ [PULL]: { status: 404, json: { message: 'Not Found' } } }, 'the pull could not be read'],
        [{ [OPEN]: { status: 503, json: { message: 'down' } } }, 'the open pulls on claude/mailbox-ui-3 could not be read'],
      ];
      const fenced = await Promise.all(fences.map(async ([over, phrase]) => { const r = await run(drop, { ...good, ...over }); return [r.exit, writes(r.seen).length, r.rows[0]?.status, r.rows[0]?.result.includes(phrase)]; }));
      t('⛔ each fence refuses with the DELETE NOT SENT and names itself: an open pull, no pm:mailbox, another head, a forked head, an open pull on the head, a ref moved past the head, an unread ref, an unread pull, an unread open-pulls list', fenced, fences.map(() => [EXIT_ACTION_FAILED, 0, 'not sent', true]));
      const kept = await run(drop, { ...good, [BACK]: at(HEAD) });
      t('⛔ a 204 whose ref still reads back is a FAILED action, never a landing', [kept.exit, kept.rows[0].status, kept.rows[0].result.includes('the branch is still there')], [EXIT_ACTION_FAILED, 204, true]);
      const gone = await run(drop, { ...good, [BACK]: { status: 404, json: { message: 'Not Found' } }, [DEL]: { status: 422, json: { message: 'Reference does not exist' } } });
      t('a ref already gone — absent before (no sha to fence), the DELETE answering 422, absent after — is an idempotent landing', [gone.exit, gone.rows[0].result], [EXIT_OK, 'already absent (idempotent)']);
      const { planClose } = await import('../mailbox-open.mjs');
      const closing = { ...good, [`POST /repos/${REPO}/issues/${PR}/comments`]: { status: 201, json: { id: 9 } }, [`PATCH /repos/${REPO}/issues/${PR}`]: { status: 200, json: { number: PR, state: 'closed' } } };
      const closed = await run(base(planClose({ repo: REPO, pull: PR, head: BR }).actions), closing);
      t("⭐ after close, no branch: mailbox-open's close stroke sends the comment, the close and then the DELETE, reads the pull only after closing it, and ends on the ref read back absent — exit 0", [closed.exit, writes(closed.seen).map((s) => s.call), closed.seen.map((s) => s.call).indexOf(PULL) > closed.seen.map((s) => s.call).indexOf(`PATCH /repos/${REPO}/issues/${PR}`), closed.seen.at(-1).call, closed.rows.at(-1).result], [EXIT_OK, [`POST /repos/${REPO}/issues/${PR}/comments`, `PATCH /repos/${REPO}/issues/${PR}`, DEL], true, BACK, `deleted ${BR} (read back absent)`]);
      const other = await run(base(planClose({ repo: REPO, pull: PR, head: 'claude/project-thread-mvsts5' }).actions), closing);
      t('…while a head outside claude/mailbox-* — a thread branch the seat still works on — is closed and left: no DELETE, nothing under /git/', [other.exit, writes(other.seen).map((s) => s.call), other.seen.some((s) => s.call.includes('/git/'))], [EXIT_OK, [`POST /repos/${REPO}/issues/${PR}/comments`, `PATCH /repos/${REPO}/issues/${PR}`], false]);
    }

    // ── the advisory rows that write ────────────────────────────────────────
    battery("the advisory rows: advisory_report and advisory_create are ONE POST of their body each, landed on a 2xx carrying an id — a draft's reading state draft — that the row and a notice annotation name; advisory_collaborators_add, advisory_versions and advisory_state read the advisory first and send ONE PATCH — every existing login kept with the missing ones added, an all-present list a no-op, the versions entries alone, or the one state a legal transition reaches, the reopen and the publish among them — or nothing at all on a fence: an unread, other or wrong-state advisory, an illegal move, a list the versions may not replace or a publish whose versions are not set; each lands only when its answer shows the result, a publish only read back as published with the versions it was sent, and a landed publish alone is annotated with its id; ⛔ the marker in a report's or a draft's summary, description and packages and in every advisory answer's summary, description and vulnerabilities reaches no log line, row, step summary or annotation");
    {
      // A made-up id: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      const OTHER = 'GHSA-wxyz-2345-abcd';
      // Spaces and punctuation: prose, never an id's, a state's or a login's shape.
      const MARKER = 'ADVISORY MARKER: how the flaw is reached, never to be logged';
      const ADV = `/repos/${REPO}/security-advisories/${GHSA}`;
      const A_GET = `GET ${ADV}`;
      const A_PATCH = `PATCH ${ADV}`;
      const REPORTS = `POST /repos/${REPO}/security-advisories/reports`;
      const logins = (...ls) => ls.map((login) => ({ login, name: MARKER, bio: MARKER }));
      // An advisory answer carrying the marker in every field but its id, its state and its collaborators' logins —
      // the platform's message on a 2xx among them.
      const advisory = (extra = {}, status = 200) => ({
        status,
        json: {
          ghsa_id: GHSA, cve_id: MARKER, url: `https://api.github.test${ADV}?q=${MARKER}`, html_url: `https://github.test/${REPO}/security/advisories/${GHSA}#${MARKER}`,
          summary: MARKER, description: MARKER, severity: 'high', state: 'draft', message: MARKER,
          author: { login: 'os-dev-z', name: MARKER }, identifiers: [{ type: 'GHSA', value: GHSA }, { type: 'CVE', value: MARKER }],
          vulnerabilities: [{ package: { ecosystem: 'npm', name: MARKER }, vulnerable_version_range: MARKER, patched_versions: MARKER, vulnerable_functions: [MARKER] }],
          cvss: { vector_string: MARKER, score: 9.8 }, cwes: [{ cwe_id: 'CWE-79', name: MARKER }], credits_detailed: [{ user: { login: 'os-dev-z', name: MARKER }, type: MARKER }],
          collaborating_users: logins('os-dev-a'), collaborating_teams: [{ name: MARKER, slug: MARKER }], private_fork: { full_name: MARKER },
          ...extra,
        },
      });
      // A refusal: GitHub's message and documentation_url — the two a row prints, its cause — beside an errors array
      // carrying the marker, which no row prints. `doc` defaults to a clean URL; the cases below also serve one that
      // quotes the marker.
      const DOC = 'https://docs.github.test/rest/security-advisories';
      const refusal = (status, message, doc = DOC) => ({ status, json: { ...(message === undefined ? {} : { message }), errors: [{ message: MARKER, value: MARKER }], documentation_url: doc } });
      const cause = (message) => `cause, as the platform gives it: "${message}" (documentation: ${DOC})`;
      const WITHHELD = `cause not printed: the platform's message quotes the payload or the advisory, and no row prints either (documentation: ${DOC})`;
      const report = (extra = {}) => ({ op: 'advisory_report', summary: `${MARKER} — the summary`, description: `${MARKER} — the description`, ...extra });
      // A package NAME cannot carry the marker (its shape refuses spaces), so the draft's marker rides its prose alone.
      const draft = (extra = {}) => ({ op: 'advisory_create', summary: `${MARKER} — the summary`, description: `${MARKER} — the description`, packages: ['@objectstack/rest'], ...extra });
      const CREATE = `POST /repos/${REPO}/security-advisories`;
      const add = (collaborators = ['os-dev-b'], extra = {}) => ({ op: 'advisory_collaborators_add', ghsa_id: GHSA, collaborators, ...extra });
      const move = (to, extra = {}) => ({ op: 'advisory_state', ghsa_id: GHSA, advisory_state: to, ...extra });
      // Every run of this battery feeds the marker sweep at its end, with its pace log captured.
      const swept = [];
      const advRun = async (actions, answers) => {
        const paceLines = [];
        const file = join(dir, `pace-adv-${paceCase++}.jsonl`);
        const r = await run(base(actions), answers, { file, pace: { ...paceFor(file), log: (l) => paceLines.push(l) } });
        swept.push({ r, paceLines, answers });
        return r;
      };
      const notSent = (r) => [r.exit, writes(r.seen).length, r.rows[0]?.status, /REFUSED at the relay's fence/.test(r.rows[0]?.result ?? '')];

      // ── advisory_report
      const filed = await advRun([report({ severity: 'high', cwe_ids: ['CWE-79'] })], { ...allowed, [REPORTS]: advisory({ state: 'triage' }, 201) });
      t('⭐ report: the sender gate, then ONE POST to the reports endpoint — nothing read first — whose body is exactly the summary, description, severity and cwe_ids sent; exit 0', [filed.exit, filed.seen.map((s) => s.call), writes(filed.seen)[0]?.body], [EXIT_OK, [PERM, REPORTS], { summary: `${MARKER} — the summary`, description: `${MARKER} — the description`, severity: 'high', cwe_ids: ['CWE-79'] }], filed.logs.join(' | '));
      const REPORTED = `reported ${GHSA} · state triage`;
      t('…its row names the id the platform gave and the state, and nothing else of the answer; the summary row carries it', [filed.rows.map((r) => [r.call, r.status, r.result]), filed.summary.includes(`| 1 | \`advisory_report\` | \`${REPORTS}\` | 201 | ${REPORTED} |`)], [[[REPORTS, 201, REPORTED]], true], filed.summary);
      t('…and ONE notice annotation names that id for the seat, which the reader\'s own parser reads back', [filed.annotations, filed.logs.filter((l) => l.startsWith('::')), parseRelayAdvisoryAnnotation(relayAdvisoryAnnotationMessage(filed.annotations[0] ?? {}))], [[{ action: 1, op: 'advisory_report', ghsaId: GHSA }], [`::notice title=fleet-write advisory_report::fleet-write action=1 op=advisory_report ghsa_id=${GHSA}`], { action: 1, op: 'advisory_report', ghsaId: GHSA }]);
      const noId = await advRun([report()], { ...allowed, [REPORTS]: advisory({ ghsa_id: MARKER }, 201) });
      t('⛔ a 2xx carrying no id in its shape is UNCONFIRMED, never landed: exit 5, ONE write, no annotation, and the sentence says do not re-send', [noId.exit, writes(noId.seen).length, noId.annotations, /UNCONFIRMED: a report may have been filed; ⛔ do not re-send/.test(noId.rows[0]?.result ?? '')], [EXIT_ACTION_FAILED, 1, [], true], noId.rows[0]?.result);
      const reportRefused = await advRun([report()], { ...allowed, [REPORTS]: refusal(422, 'Validation Failed') });
      const reportForbidden = await advRun([report()], { ...allowed, [REPORTS]: refusal(403, MARKER) });
      t('⛔ a refused report is a FAILED action: its status, its cause — the platform\'s message and documentation_url, withheld when the message quotes the payload — and the remedy, never a wider token', [reportRefused.exit, reportRefused.rows[0]?.result, reportForbidden.rows[0]?.result], [EXIT_ACTION_FAILED, `FAILED: HTTP 422; ${cause('Validation Failed')}; ${ADVISORY_ACCESS_REMEDY}`, `FAILED: HTTP 403; ${WITHHELD}; ${ADVISORY_ACCESS_REMEDY}`]);
      // ⭐ The relay's measured defect: a 403 on a report whose message is none of the six strings the row used to
      // know printed NO cause. A made-up message and short link stand in for the platform's; the row now carries both.
      const UNLISTED = 'New private vulnerability reports from this account are limited for today';
      const SHORT_LINK = 'https://gh.test/pvr-limit';
      const limited = await advRun([report()], { ...allowed, [REPORTS]: refusal(403, UNLISTED, SHORT_LINK) });
      t('⭐ a refused report whose message the relay never listed names that message and its documentation_url as the cause, in the row, the summary and the log — the reading put to the maintainer carries the reason', [limited.exit, limited.rows[0]?.result, limited.summary.includes(`cause, as the platform gives it: "${UNLISTED}" (documentation: ${SHORT_LINK})`), limited.logs.some((l) => l.includes(UNLISTED) && l.includes(SHORT_LINK))], [EXIT_ACTION_FAILED, `FAILED: HTTP 403; cause, as the platform gives it: "${UNLISTED}" (documentation: ${SHORT_LINK}); ${ADVISORY_ACCESS_REMEDY}`, true, true]);
      const encodedDoc = `https://docs.github.test/${encodeURIComponent(MARKER)}`;
      const quotingUrl = await advRun([report()], { ...allowed, [REPORTS]: refusal(403, 'Forbidden', encodedDoc) });
      const bareRefusal = await advRun([report()], { ...allowed, [REPORTS]: refusal(403, undefined, '') });
      t('⛔ a documentation_url that quotes the payload — percent-encoded included — is dropped and the message still printed; an answer with no message says the cause is unread', [quotingUrl.rows[0]?.result, bareRefusal.rows[0]?.result], [`FAILED: HTTP 403; cause, as the platform gives it: "Forbidden" (its documentation_url quotes the payload or the advisory and is not printed); ${ADVISORY_ACCESS_REMEDY}`, `FAILED: HTTP 403; cause unread: the platform answered with no message; ${ADVISORY_ACCESS_REMEDY}`]);
      const LONG = `${'a limit '.repeat(40)}`.trim();
      const longRefusal = await advRun([report()], { ...allowed, [REPORTS]: refusal(403, `two\nlines | a pipe \`tick\` "quote"`, `${DOC}/${'x'.repeat(ADVISORY_REFUSAL_URL_CAP)}`) });
      t('⛔ the cause is capped and kept to one table-safe line: a long message cut at the cap and saying so, a newline, a pipe, a backtick and a double quote flattened, an over-long or ill-shaped documentation_url not printed', [advisoryRefusalCause({ status: 403, detail: LONG, json: { message: LONG } }), longRefusal.rows[0]?.result, advisoryRefusalCause({ status: 403, json: { message: 'Forbidden', documentation_url: 'javascript:alert(1)' } })], [`cause, as the platform gives it: "${LONG.slice(0, ADVISORY_REFUSAL_MESSAGE_CAP)}… (cut at ${ADVISORY_REFUSAL_MESSAGE_CAP} characters)"`, `FAILED: HTTP 403; cause, as the platform gives it: "two lines / a pipe 'tick' 'quote'" (its documentation_url is not printable); ${ADVISORY_ACCESS_REMEDY}`, `cause, as the platform gives it: "Forbidden" (its documentation_url is not printable)`]);
      // A quoted run that straddles a pipe: flattened alone, "|ADVISORY MARKER|" reads "/ADVISORY MARKER/", which no
      // 16-character window of the known prose matches — only the raw message reproduces it.
      const straddle = await advRun([report({ summary: `the |ADVISORY MARKER| summary` })], { ...allowed, [REPORTS]: refusal(403, 'Field |ADVISORY MARKER| refused') });
      t('⛔ a message is judged raw as well as flattened: a run of the payload that straddles a pipe is withheld, not printed rewritten', straddle.rows[0]?.result, `FAILED: HTTP 403; ${WITHHELD}; ${ADVISORY_ACCESS_REMEDY}`);
      t('⛔ status 0 — the fetch threw — never reads as the platform\'s reason: the row says the request did not reach it, and a transport text quoting the payload is dropped', [advisoryRefusalCause({ status: 0, json: null, detail: 'fetch failed' }), advisoryRefusalCause({ status: 0, json: null, detail: `failed on ${MARKER}` }, [MARKER]), advisoryRefusalCause({ status: 0, json: null, detail: '' })], ['cause: the request did not reach the platform — the transport failed: "fetch failed", so the platform gave no reason', 'cause: the request did not reach the platform — the transport failed, so the platform gave no reason', 'cause: the request did not reach the platform — the transport failed, so the platform gave no reason']);

      // ── advisory_create
      const drafted = await advRun([draft({ severity: 'high', cwe_ids: ['CWE-863'] })], { ...allowed, [CREATE]: advisory({}, 201) });
      t('⭐ draft: the sender gate, then ONE POST to the bare collection — nothing read first — whose body is exactly the summary, description, one npm vulnerabilities entry per package, severity and cwe_ids sent; exit 0', [drafted.exit, drafted.seen.map((s) => s.call), writes(drafted.seen)[0]?.body], [EXIT_OK, [PERM, CREATE], { summary: `${MARKER} — the summary`, description: `${MARKER} — the description`, vulnerabilities: [{ package: { ecosystem: 'npm', name: '@objectstack/rest' } }], severity: 'high', cwe_ids: ['CWE-863'] }], drafted.logs.join(' | '));
      const CREATED = `created ${GHSA} · state draft`;
      t('…its row names the id the platform gave and the state, and nothing else of the answer; the summary row carries it', [drafted.rows.map((r) => [r.call, r.status, r.result]), drafted.summary.includes(`| 1 | \`advisory_create\` | \`${CREATE}\` | 201 | ${CREATED} |`)], [[[CREATE, 201, CREATED]], true], drafted.summary);
      t('…and ONE notice annotation names that id for the seat, which the reader\'s own parser reads back', [drafted.annotations, drafted.logs.filter((l) => l.startsWith('::')), parseRelayAdvisoryAnnotation(relayAdvisoryAnnotationMessage(drafted.annotations[0] ?? {}))], [[{ action: 1, op: 'advisory_create', ghsaId: GHSA }], [`::notice title=fleet-write advisory_create::fleet-write action=1 op=advisory_create ghsa_id=${GHSA}`], { action: 1, op: 'advisory_create', ghsaId: GHSA }]);
      const draftNoId = await advRun([draft()], { ...allowed, [CREATE]: advisory({ ghsa_id: MARKER }, 201) });
      const draftTriage = await advRun([draft()], { ...allowed, [CREATE]: advisory({ state: 'triage' }, 201) });
      t('⛔ a 2xx carrying no id in its shape is UNCONFIRMED, and one whose id reads another state than draft FAILED — never landed: exit 5, ONE write, no annotation, and each sentence says do not re-send', [draftNoId.exit, writes(draftNoId.seen).length, draftNoId.annotations, /UNCONFIRMED: a draft advisory may have been created; ⛔ do not re-send/.test(draftNoId.rows[0]?.result ?? ''), draftTriage.exit, writes(draftTriage.seen).length, draftTriage.annotations, draftTriage.rows[0]?.result], [EXIT_ACTION_FAILED, 1, [], true, EXIT_ACTION_FAILED, 1, [], `FAILED: HTTP 201, but ${GHSA} reads state triage, not draft — ⛔ do not re-send, put the id to the maintainer`], draftNoId.rows[0]?.result);
      const draftRefused = await advRun([draft()], { ...allowed, [CREATE]: refusal(403, 'Resource not accessible by integration') });
      const draftInvalid = await advRun([draft()], { ...allowed, [CREATE]: refusal(422, MARKER) });
      t('⛔ a refused draft is a FAILED action: its status, its cause — withheld when the message quotes the payload — and the remedy, never a wider token', [draftRefused.exit, draftRefused.rows[0]?.result, draftInvalid.rows[0]?.result], [EXIT_ACTION_FAILED, `FAILED: HTTP 403; ${cause('Resource not accessible by integration')}; ${ADVISORY_ACCESS_REMEDY}`, `FAILED: HTTP 422; ${WITHHELD}; ${ADVISORY_ACCESS_REMEDY}`]);

      // ── advisory_collaborators_add
      const added = await advRun([add(['OS-DEV-A', 'os-dev-b'])], { ...allowed, [A_GET]: advisory(), [A_PATCH]: advisory({ collaborating_users: logins('os-dev-a', 'os-dev-b') }) });
      t('⭐ collaborators: the advisory read first, then ONE PATCH whose body is exactly { collaborating_users } — the existing login kept, the one already there not added twice (case-insensitively), the missing one added; exit 0', [added.exit, added.seen.map((s) => s.call), writes(added.seen).map((s) => s.body)], [EXIT_OK, [PERM, A_GET, A_PATCH], [{ collaborating_users: ['os-dev-a', 'os-dev-b'] }]], added.logs.join(' | '));
      t('…the row names the id, the state and the logins as the answer lists them, and no annotation is emitted', [added.rows[0]?.result, added.annotations, added.logs.filter((l) => l.startsWith('::'))], [`${GHSA} · state draft · collaborators os-dev-a, os-dev-b · added os-dev-b`, [], []]);
      const kept = await advRun([add(['os-dev-c'])], { ...allowed, [A_GET]: advisory({ collaborating_users: logins('os-dev-a', 'Os-Dev-B') }), [A_PATCH]: advisory({ collaborating_users: logins('os-dev-a', 'Os-Dev-B', 'os-dev-c') }) });
      t('⭐ existing collaborators survive the PATCH: the body sends every one of them, as the advisory spells them, before the new one', [kept.exit, writes(kept.seen).map((s) => s.body)], [EXIT_OK, [{ collaborating_users: ['os-dev-a', 'Os-Dev-B', 'os-dev-c'] }]]);
      const present = await advRun([add(['OS-DEV-A'])], { ...allowed, [A_GET]: advisory() });
      t('⭐ an all-present list sends NO PATCH: the read, then a not-sent no-op row, exit 0', [present.exit, present.seen.map((s) => s.call), present.rows[0]?.status, present.rows[0]?.result], [EXIT_OK, [PERM, A_GET], 'not sent', `no-op, nothing sent: ${GHSA} · state draft · collaborators os-dev-a — every login asked for is already a collaborator`]);
      const shut = [];
      for (const state of ['published', 'closed', 'withdrawn']) shut.push(notSent(await advRun([add()], { ...allowed, [A_GET]: advisory({ state }) })));
      t('⛔ a published, closed or withdrawn advisory sends NO PATCH: each refused at the state fence, not sent, exit 5', shut, [0, 1, 2].map(() => [EXIT_ACTION_FAILED, 0, 'not sent', true]));
      const other = await advRun([add()], { ...allowed, [A_GET]: advisory({ ghsa_id: OTHER }) });
      const unread = await advRun([add()], { ...allowed, [A_GET]: refusal(404, 'Not Found') });
      t('⛔ an answer naming another advisory, or a read the platform refuses, sends NO PATCH — the refusal naming its cause, with the remedy', [notSent(other), notSent(unread), unread.rows[0]?.result.includes(`; ${cause('Not Found')}; ${ADVISORY_ACCESS_REMEDY}`)], [[EXIT_ACTION_FAILED, 0, 'not sent', true], [EXIT_ACTION_FAILED, 0, 'not sent', true], true]);
      const lacking = await advRun([add(['os-dev-b'])], { ...allowed, [A_GET]: advisory(), [A_PATCH]: advisory() });
      const dropping = await advRun([add(['os-dev-b'])], { ...allowed, [A_GET]: advisory(), [A_PATCH]: advisory({ collaborating_users: logins('os-dev-b') }) });
      t('⛔ a PATCH answer that does not list a login fails the action: a requested one not added, an existing one dropped — each named, ⛔ never re-sent', [lacking.exit, lacking.rows[0]?.result, dropping.exit, dropping.rows[0]?.result], [EXIT_ACTION_FAILED, 'FAILED: HTTP 200, but the answer lists os-dev-a — os-dev-b not added — read the advisory before anything else, ⛔ do not re-send', EXIT_ACTION_FAILED, 'FAILED: HTTP 200, but the answer lists os-dev-b — os-dev-a dropped — a collaborator before this PATCH and missing from its answer — read the advisory before anything else, ⛔ do not re-send']);
      const patchRefused = await advRun([add()], { ...allowed, [A_GET]: advisory(), [A_PATCH]: refusal(403, 'Resource not accessible by integration') });
      t('⛔ a refused PATCH is a FAILED action naming its cause, with the remedy', [patchRefused.exit, writes(patchRefused.seen).length, patchRefused.rows[0]?.result], [EXIT_ACTION_FAILED, 1, `FAILED: HTTP 403; ${cause('Resource not accessible by integration')}; ${ADVISORY_ACCESS_REMEDY}`]);

      // ── advisory_state
      const accepted = await advRun([move('draft')], { ...allowed, [A_GET]: advisory({ state: 'triage' }), [A_PATCH]: advisory({ state: 'draft' }) });
      t('⭐ accept: the advisory read in triage, then ONE PATCH whose body is exactly { state: draft }; the row names the move; exit 0, no annotation', [accepted.exit, accepted.seen.map((s) => s.call), writes(accepted.seen).map((s) => s.body), accepted.rows[0]?.result, accepted.annotations], [EXIT_OK, [PERM, A_GET, A_PATCH], [{ state: 'draft' }], `${GHSA} · state triage → draft`, []], accepted.logs.join(' | '));
      const closes = [];
      for (const from of ['triage', 'draft']) {
        const r = await advRun([move('closed')], { ...allowed, [A_GET]: advisory({ state: from }), [A_PATCH]: advisory({ state: 'closed' }) });
        closes.push([r.exit, writes(r.seen).map((s) => s.body), r.rows[0]?.result, r.annotations]);
      }
      t('⭐ close: from triage and from draft, ONE PATCH of { state: closed } each — and no annotation: only a publish names its id', closes, [[EXIT_OK, [{ state: 'closed' }], `${GHSA} · state triage → closed`, []], [EXIT_OK, [{ state: 'closed' }], `${GHSA} · state draft → closed`, []]]);
      const reopened = await advRun([move('draft')], { ...allowed, [A_GET]: advisory({ state: 'closed' }), [A_PATCH]: advisory({ state: 'draft' }) });
      t("⭐ reopen — a publish's first stroke: a closed advisory read, then ONE PATCH whose body is exactly { state: draft }; the row names the move; exit 0, no annotation", [reopened.exit, reopened.seen.map((s) => s.call), writes(reopened.seen).map((s) => s.body), reopened.rows[0]?.result, reopened.annotations], [EXIT_OK, [PERM, A_GET, A_PATCH], [{ state: 'draft' }], `${GHSA} · state closed → draft`, []], reopened.logs.join(' | '));
      // An entry as the platform answers one, in the versions row's spelling — the advisory's prose stays in its marker.
      const WIRE = Object.freeze({ package: { ecosystem: 'npm', name: '@objectstack/rest' }, vulnerable_version_range: '<= 18.2.0', patched_versions: '18.3.0', vulnerable_functions: [] });
      const ready = (extra = {}) => advisory({ vulnerabilities: [WIRE], ...extra });
      const illegal = [];
      for (const [to, from] of [['draft', 'draft'], ['draft', 'published'], ['draft', 'withdrawn'], ['closed', 'closed'], ['closed', 'published'], ['closed', 'withdrawn'], ['published', 'triage'], ['published', 'closed'], ['published', 'published'], ['published', 'withdrawn']]) {
        const r = await advRun([move(to)], { ...allowed, [A_GET]: ready({ state: from }) });
        illegal.push([`${from}→${to}`, ...notSent(r), /fence `state`/.test(r.rows[0]?.result ?? '')]);
      }
      t('⛔ each illegal transition sends NO PATCH: draft from draft, published or withdrawn; closed from closed, published or withdrawn; published from anything but draft — refused at the state fence, its versions set or not, not sent, exit 5', illegal, illegal.map(([m]) => [m, EXIT_ACTION_FAILED, 0, 'not sent', true, true]));

      // ── the publish: draft → published, through the versions fence, read back with the versions it was sent
      const pub = await advRun([move('published')], { ...allowed, [A_GET]: ready(), [A_PATCH]: ready({ state: 'published' }) });
      t('⭐ publish: a draft whose versions are set read first, then ONE PATCH whose body is exactly { state: published }; the row names the move and the count of entries read back; exit 0', [pub.exit, pub.seen.map((s) => s.call), writes(pub.seen).map((s) => s.body), pub.rows[0]?.result], [EXIT_OK, [PERM, A_GET, A_PATCH], [{ state: 'published' }], `${GHSA} · state draft → published · 1 entry, each with its versions`], pub.logs.join(' | '));
      t("…and ONE notice annotation names the published id — public once published, which is the point — which the reader's own parser reads back", [pub.annotations, pub.logs.filter((l) => l.startsWith('::')), parseRelayAdvisoryAnnotation(relayAdvisoryAnnotationMessage(pub.annotations[0] ?? {}))], [[{ action: 1, op: 'advisory_state', ghsaId: GHSA }], [`::notice title=fleet-write advisory_state::fleet-write action=1 op=advisory_state ghsa_id=${GHSA}`], { action: 1, op: 'advisory_state', ghsaId: GHSA }]);
      const unversioned = [];
      for (const vulnerabilities of [[], [{ ...WIRE, vulnerable_version_range: null, patched_versions: null }], [{ ...WIRE, vulnerable_version_range: MARKER }], [{ ...WIRE, patched_versions: '18.2.0' }]]) {
        const r = await advRun([move('published')], { ...allowed, [A_GET]: advisory({ vulnerabilities }) });
        unversioned.push([...notSent(r), /fence `versions`/.test(r.rows[0]?.result ?? ''), r.annotations]);
      }
      t('⛔ a publish of a draft whose versions are not set sends NO PATCH: none listed, none set (a draft as created), one spelled otherwise, a patched version inside its range — refused at the versions fence, not sent, exit 5, no annotation', unversioned, [0, 1, 2, 3].map(() => [EXIT_ACTION_FAILED, 0, 'not sent', true, true, []]));
      const publishLost = await advRun([move('published')], { ...allowed, [A_GET]: ready(), [A_PATCH]: ready({ state: 'published', vulnerabilities: [] }) });
      const publishStill = await advRun([move('published')], { ...allowed, [A_GET]: ready(), [A_PATCH]: ready() });
      t('⛔ a publish answer that lost the versions, or still reads draft, fails the action — ONE write, no annotation, ⛔ never re-sent', [publishLost.exit, writes(publishLost.seen).length, publishLost.rows[0]?.result, publishLost.annotations, publishStill.exit, publishStill.rows[0]?.result, publishStill.annotations], [EXIT_ACTION_FAILED, 1, 'FAILED: HTTP 200, the answer reads state published, but it lists 0 entries — 1 of the 1 entry read before the publish missing, 0 other — read the advisory before anything else, ⛔ do not re-send', [], EXIT_ACTION_FAILED, 'FAILED: HTTP 200, but the answer reads state draft, not published — read the advisory before anything else, ⛔ do not re-send', []]);
      // ⛔ The notes fence: a publish makes the whole description public, so a seat note's signature line still in it refuses it.
      const NOTED = `${MARKER} the working text\n\n---\n\ndomain:security#2 · os-dev-a · session_01ABCDEFGHJKMNPQRSTVWXYZ\n2026-11-12T04:00:00Z\n\n${MARKER} a seat's analysis`;
      const notedPublish = await advRun([move('published')], { ...allowed, [A_GET]: ready({ description: NOTED }), [A_PATCH]: ready({ state: 'published', description: NOTED }) });
      const rewrittenPublish = await advRun([move('published')], { ...allowed, [A_GET]: ready({ description: `${MARKER} the public text` }), [A_PATCH]: ready({ state: 'published', description: `${MARKER} the public text` }) });
      t("⛔ a publish of a draft whose description still carries a seat note's signature line sends NO PATCH — refused at the notes fence on the executor's own GET just before it, ONE GET, zero writes, no annotation, the count named and no byte of the text — while the same draft with its text rewritten publishes", [notedPublish.exit, writes(notedPublish.seen).length, notedPublish.seen.map((x) => x.call), notedPublish.rows[0]?.status, /fence `notes`: the advisory's description still carries 1 seat signature line\(s\)/.test(notedPublish.rows[0]?.result ?? ''), notedPublish.rows[0]?.result?.includes('MARKER'), notedPublish.annotations, rewrittenPublish.exit, writes(rewrittenPublish.seen).map((x) => x.body)], [EXIT_ACTION_FAILED, 0, [PERM, A_GET], 'not sent', true, false, [], EXIT_OK, [{ state: 'published' }]]);
      const publishRefused = await advRun([move('published')], { ...allowed, [A_GET]: ready(), [A_PATCH]: refusal(403, 'Resource not accessible by integration') });
      const publishInvalid = await advRun([move('published')], { ...allowed, [A_GET]: ready(), [A_PATCH]: refusal(422, 'Invalid state transition from `closed` to `published`.') });
      t('⛔ a refused publish is a FAILED action naming its cause and the remedy — a token that cannot publish goes to the maintainer, never a wider grant — and earns no annotation', [publishRefused.exit, publishRefused.rows[0]?.result, publishRefused.annotations, publishInvalid.rows[0]?.result], [EXIT_ACTION_FAILED, `FAILED: HTTP 403; ${cause('Resource not accessible by integration')}; ${ADVISORY_ACCESS_REMEDY}`, [], `FAILED: HTTP 422; ${cause("Invalid state transition from 'closed' to 'published'.")}; ${ADVISORY_ACCESS_REMEDY}`]);

      // ── advisory_versions
      const VERSION = Object.freeze({ package: '@objectstack/rest', vulnerable_version_range: '<= 18.2.0', patched_versions: '18.3.0' });
      const LINE_17 = Object.freeze({ package: '@objectstack/rest', vulnerable_version_range: '>= 17.0.0, < 17.9.4', patched_versions: '17.9.4' });
      const setv = (versions = [VERSION], extra = {}) => ({ op: 'advisory_versions', ghsa_id: GHSA, versions, ...extra });
      const asCreated = [{ package: { ecosystem: 'npm', name: '@objectstack/rest' }, vulnerable_version_range: null, patched_versions: null, vulnerable_functions: [] }];
      const both = advisoryVersionsOnTheWire([VERSION, LINE_17]);
      const set = await advRun([setv([VERSION, LINE_17])], { ...allowed, [A_GET]: advisory({ vulnerabilities: asCreated }), [A_PATCH]: advisory({ vulnerabilities: [both[1], both[0]].map((v) => ({ ...v, vulnerable_functions: [] })) }) });
      t('⭐ versions: the draft read first, then ONE PATCH whose body is exactly { vulnerabilities } — per entry the npm ecosystem, the name and the two strings, nothing else; landed on an answer listing the same entries in another order; the row names the id, the state and counts alone; exit 0, no annotation', [set.exit, set.seen.map((s) => s.call), writes(set.seen).map((s) => s.body), set.rows[0]?.result, set.annotations], [EXIT_OK, [PERM, A_GET, A_PATCH], [{ vulnerabilities: both }], `${GHSA} · state draft · versions set: 2 entries across 1 package`, []], set.logs.join(' | '));
      const vFenced = [];
      for (const [state, vulnerabilities] of [['closed', asCreated], ['published', [WIRE]], ['triage', asCreated], ['draft', [...asCreated, { ...asCreated[0], package: { ecosystem: 'npm', name: 'hotcrm' } }]], ['draft', [{ ...WIRE, vulnerable_functions: [MARKER] }]], ['draft', [{ package: { ecosystem: 'pip', name: MARKER } }]]]) {
        vFenced.push(notSent(await advRun([setv()], { ...allowed, [A_GET]: advisory({ state, vulnerabilities }) })));
      }
      t('⛔ versions send NO PATCH unless the advisory is a draft whose whole list they may replace: closed (reopen first), published and triage refused at the state fence; a listed package the action does not name, an entry carrying vulnerable_functions and one of another ecosystem at the versions fence — not sent, exit 5', vFenced, [0, 1, 2, 3, 4, 5].map(() => [EXIT_ACTION_FAILED, 0, 'not sent', true]));
      const vLost = await advRun([setv([VERSION, LINE_17])], { ...allowed, [A_GET]: advisory({ vulnerabilities: asCreated }), [A_PATCH]: ready() });
      const vRefused = await advRun([setv()], { ...allowed, [A_GET]: advisory({ vulnerabilities: asCreated }), [A_PATCH]: refusal(422, MARKER) });
      const vQuoted = await advRun([setv()], { ...allowed, [A_GET]: advisory({ vulnerabilities: asCreated }), [A_PATCH]: refusal(422, 'Invalid range <= 18.2.0 for the package @objectstack/rest') });
      t('⛔ a versions answer lacking an entry sent fails the action in counts alone, ⛔ never re-sent; a refused one names its cause — withheld when it quotes the advisory or the entries sent — with the remedy', [vLost.exit, vLost.rows[0]?.result, vRefused.rows[0]?.result, vQuoted.rows[0]?.result], [EXIT_ACTION_FAILED, 'FAILED: HTTP 200, but the answer lists 1 entry — 1 of the 2 entries sent missing or answered in another spelling, 0 other — read the advisory before anything else, ⛔ do not re-send', `FAILED: HTTP 422; ${WITHHELD}; ${ADVISORY_ACCESS_REMEDY}`, `FAILED: HTTP 422; ${WITHHELD}; ${ADVISORY_ACCESS_REMEDY}`]);
      // ── advisory_versions with a drop: a listed package removed by name, fenced and read back by position alone
      const HOTCRM_WIRE = Object.freeze({ package: { ecosystem: 'npm', name: 'hotcrm' }, vulnerable_version_range: '< 2.1.0', patched_versions: '2.1.0', vulnerable_functions: [] });
      const CLIENT_WIRE = Object.freeze({ ...HOTCRM_WIRE, package: { ecosystem: 'npm', name: '@objectstack/client' } });
      const dropped = await advRun([setv([VERSION], { drop: ['hotcrm'] })], { ...allowed, [A_GET]: advisory({ vulnerabilities: [WIRE, HOTCRM_WIRE] }), [A_PATCH]: advisory({ vulnerabilities: [WIRE] }) });
      t('⭐ versions with a drop: the draft read first, then ONE PATCH whose body is still exactly { vulnerabilities } of the entries alone — the drop never sent; landed on an answer listing the entries sent and no dropped package; the row counts the drop and names no package; exit 0, no annotation', [dropped.exit, dropped.seen.map((s) => s.call), writes(dropped.seen).map((s) => s.body), dropped.rows[0]?.result, dropped.annotations], [EXIT_OK, [PERM, A_GET, A_PATCH], [{ vulnerabilities: advisoryVersionsOnTheWire([VERSION]) }], `${GHSA} · state draft · versions set: 1 entry across 1 package · dropped 1 package`, []], dropped.logs.join(' | '));
      const PRE = Object.freeze({ ...VERSION, vulnerable_version_range: '>= 17.0.0-rc.6, < 18.6.0', patched_versions: '18.6.0' });
      const preSet = await advRun([setv([PRE])], { ...allowed, [A_GET]: advisory({ vulnerabilities: asCreated }), [A_PATCH]: advisory({ vulnerabilities: advisoryVersionsOnTheWire([PRE]).map((v) => ({ ...v, vulnerable_functions: [] })) }) });
      t('⭐ versions with a pre-release lower bound: sent as spelled, landed on an answer listing it back; exit 0', [preSet.exit, writes(preSet.seen).map((s) => s.body.vulnerabilities[0].vulnerable_version_range), preSet.rows[0]?.result], [EXIT_OK, ['>= 17.0.0-rc.6, < 18.6.0'], `${GHSA} · state draft · versions set: 1 entry across 1 package`]);
      const dFenced = [];
      for (const [vulnerabilities, drop] of [[[WIRE], ['hotcrm']], [[WIRE, HOTCRM_WIRE, CLIENT_WIRE], ['hotcrm']]]) {
        const r = await advRun([setv([VERSION], { drop })], { ...allowed, [A_GET]: advisory({ vulnerabilities }) });
        dFenced.push([...notSent(r), /fence `versions`/.test(r.rows[0]?.result ?? ''), /drop\[0\] not a package it lists|1 listed package\(s\) the action does not name/.exec(r.rows[0]?.result ?? '')?.[0] ?? null, /hotcrm|objectstack\/client/.test((r.rows[0]?.result ?? '').split(', and the relay')[0])]);
      }
      t('⛔ versions with a drop send NO PATCH at the versions fence: a drop naming a package the advisory does not list, named by its position; and a listed package neither set nor dropped, beside a drop of another — the silent drop stays impossible; not sent, exit 5, no package name in what was read', dFenced, [[EXIT_ACTION_FAILED, 0, 'not sent', true, true, 'drop[0] not a package it lists', false], [EXIT_ACTION_FAILED, 0, 'not sent', true, true, '1 listed package(s) the action does not name', false]]);
      const dKept = await advRun([setv([VERSION], { drop: ['hotcrm'] })], { ...allowed, [A_GET]: advisory({ vulnerabilities: [WIRE, HOTCRM_WIRE] }), [A_PATCH]: advisory({ vulnerabilities: [WIRE, HOTCRM_WIRE] }) });
      t('⛔ a versions answer still listing a dropped package fails the action, naming the drop by its position alone — ONE write, ⛔ never re-sent', [dKept.exit, writes(dKept.seen).length, dKept.rows[0]?.result], [EXIT_ACTION_FAILED, 1, 'FAILED: HTTP 200, but the answer lists 2 entries — 0 of the 1 entry sent missing or answered in another spelling, 1 other; drop[0] still listed — a package the action dropped — read the advisory before anything else, ⛔ do not re-send']);
      const wrongState = await advRun([move('draft')], { ...allowed, [A_GET]: advisory({ state: 'triage' }), [A_PATCH]: advisory({ state: 'triage' }) });
      const stateRefused = await advRun([move('closed')], { ...allowed, [A_GET]: advisory(), [A_PATCH]: refusal(422, MARKER) });
      t('⛔ a PATCH answer that does not show the state asked for fails the action, naming what it shows; a refused one whose message quotes the ADVISORY the preflight read is withheld, with the remedy', [wrongState.exit, wrongState.rows[0]?.result, stateRefused.exit, stateRefused.rows[0]?.result], [EXIT_ACTION_FAILED, 'FAILED: HTTP 200, but the answer reads state triage, not draft — read the advisory before anything else, ⛔ do not re-send', EXIT_ACTION_FAILED, `FAILED: HTTP 422; ${WITHHELD}; ${ADVISORY_ACCESS_REMEDY}`]);

      // ── the validator's gate, inside the executor: zero requests
      const gated = [];
      for (const actions of [[add(['os-dev-b'], { ghsa_id: `${GHSA}/cve` })], [move('withdrawn')], [setv([{ ...VERSION, package: MARKER }])], [setv([{ ...VERSION, vulnerable_version_range: MARKER }])], [setv([VERSION], { summary: MARKER })], [setv([VERSION], { drop: ['@objectstack/rest'] })], [setv([VERSION], { drop: [MARKER] })], [setv(), move('published')], [report(), { op: 'comment', issue: 1, body: 'x' }], [report({ vulnerabilities: [MARKER] })], [report({ description: `${MARKER} ${'x'.repeat(60_000)}` })], [draft({ packages: [MARKER] })], [draft({ vulnerabilities: [{ package: { ecosystem: 'npm', name: MARKER } }] })], [draft({ state: 'published' })], [draft(), report()]]) {
        const r = await advRun(actions, { ...allowed });
        gated.push([r.exit, r.seen.length]);
      }
      t('⛔ refused before ANY request, the sender gate included: a malformed id, a state the relay names no move to, a versions entry whose package or range is prose, a summary beside the versions, a drop naming a package the versions set or carrying prose, the versions beside the publish, a report beside another action, an unknown vulnerabilities key, an over-cap description, a package that is no npm name, a draft carrying its own vulnerabilities or a state, and a draft beside a report — exit 2', gated, Array.from({ length: 15 }, () => [EXIT_REFUSED, 0]));

      // ── ⛔ the marker sweep: every run above, every channel this file emits on
      const emitted = swept.map(({ r, paceLines }) => [...(r.logs ?? []), ...(r.lines ?? []), r.summary ?? '', JSON.stringify(r.rows ?? []), JSON.stringify(r.annotations ?? []), ...paceLines].join('\n'));
      const leaks = emitted.map((text, i) => (text.includes('ADVISORY MARKER') ? i : null)).filter((i) => i !== null);
      t('⛔ THE MARKER TEST: across every run of this battery — filed, unconfirmed and refused reports, created, unconfirmed, wrong-state and refused drafts, landed, no-op, fenced, lacking and refused PATCHes, legal and illegal moves, landed, unversioned, noted, rewritten, lost and refused publishes, set, fenced, lost and refused versions, dropped, pre-release, drop-fenced and drop-kept versions, refused payloads — the marker reaches NO log line, row, step summary, annotation or pace-log line', [swept.length, leaks], [82, []], leaks.map((i) => emitted[i].split('\n').find((l) => l.includes('ADVISORY MARKER'))).join(' | '));
      // Positive controls: the marker was there to leak, and the needle finds it where it is.
      t('…positive control: every answer served carried the marker, the report\'s and the draft\'s POST carried it to the platform — where it belongs — and the fenced runs made their GET', [swept.every(({ answers }) => JSON.stringify(answers).includes('ADVISORY MARKER') || Object.keys(answers).length === 1), JSON.stringify(writes(filed.seen)[0]?.body).includes('ADVISORY MARKER') && JSON.stringify(writes(drafted.seen)[0]?.body).includes('ADVISORY MARKER'), [other, unread, ...[added, kept, present]].every((r) => r.seen.some((s) => s.call === A_GET))], [true, true, true]);
      t('…positive control: the generic row printer, given the same answer, WOULD print it — the advisory rows never reach it', resultOf({}, advisory().json).includes('ADVISORY MARKER'), true);
      // The CLI: the real processes, the payload from an event file, every byte of their output read.
      const markerEvent = (name, payload) => {
        const f = join(dir, name);
        writeFileSync(f, JSON.stringify({ action: 'fleet-write', client_payload: { ...payload, dispatched_at: new Date().toISOString() } }), 'utf8'); // fresh on the real clock the spawned validator reads
        return f;
      };
      const VALID = markerEvent('event-marker.json', base([report({ severity: 'low' })]));
      const REFUSED = markerEvent('event-marker-refused.json', base([report({ vulnerabilities: [{ package: MARKER }], credits: MARKER })]));
      const cli = (script, args, extra) => {
        const out = join(dir, `cli-out-${paceCase++}.txt`);
        const summary = join(dir, `cli-summary-${paceCase++}.md`);
        writeFileSync(out, '', 'utf8');
        writeFileSync(summary, '', 'utf8');
        const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary, OS_PM_WRITE_PACE_FILE: join(dir, 'cli-marker-pace.jsonl'), ...extra } });
        return { status: r.status, text: `${r.stdout}${r.stderr}${readReal(out, 'utf8')}${readReal(summary, 'utf8')}` };
      };
      const VALIDATE = fileURLToPath(new URL('./validate.mjs', import.meta.url));
      const cliRuns = [
        cli(VALIDATE, ['--from-event', '--github-output'], { [EVENT_PATH_ENV]: VALID }),
        cli(VALIDATE, ['--from-event', '--github-output'], { [EVENT_PATH_ENV]: REFUSED }),
        cli(SELF_PATH, [], { [EVENT_PATH_ENV]: VALID, [SENDER_ENV]: 'os-dev-a' }),
        cli(SELF_PATH, [], { [EVENT_PATH_ENV]: REFUSED, [SENDER_ENV]: 'os-dev-a' }),
      ];
      t('⛔ …and the real processes, reading the payload from an event file as the runner does: the validator accepting and refusing a report and the executor stopping at its prerequisite and its refusal print the marker NOWHERE — stdout, stderr, GITHUB_OUTPUT or the step summary', cliRuns.map((r) => [r.status, r.text.includes('ADVISORY MARKER')]), [[EXIT_OK, false], [EXIT_REFUSED, false], [EXIT_PREREQUISITE, false], [EXIT_REFUSED, false]], cliRuns.map((r) => r.text.slice(0, 200)).join(' | '));
    }

    // ── advisory_severity ───────────────────────────────────────────────────
    battery(SEVERITY_BATTERY);
    {
      // A made-up id: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      // Spaces and punctuation: prose, never an id's, a state's or a severity's shape.
      const MARKER = 'ADVISORY MARKER: how the flaw is reached, never to be logged';
      const ADV = `/repos/${REPO}/security-advisories/${GHSA}`;
      const A_GET = `GET ${ADV}`;
      const A_PATCH = `PATCH ${ADV}`;
      const WORD = /\b(?:critical|high|medium|low)\b/;
      // An advisory carrying the marker in its prose and its CVSS score's neighbours, and NO vector unless asked.
      const advisory = (extra = {}, status = 200) => ({
        status,
        json: { ghsa_id: GHSA, state: 'draft', severity: 'low', summary: MARKER, description: MARKER, cve_id: MARKER, vulnerabilities: [{ package: { ecosystem: 'npm', name: MARKER } }], cvss: null, cvss_severities: null, ...extra },
      });
      const DOC = 'https://docs.github.test/rest/security-advisories';
      const refusal = (status, message) => ({ status, json: { message, errors: [{ message: MARKER }], documentation_url: DOC } });
      const grade = (severity = 'critical', extra = {}) => ({ op: 'advisory_severity', ghsa_id: GHSA, severity, ...extra });
      const swept = [];
      const sevRun = async (actions, answers) => {
        const paceLines = [];
        const file = join(dir, `pace-sev-${paceCase++}.jsonl`);
        const r = await run(base(actions), answers, { file, pace: { ...paceFor(file), log: (l) => paceLines.push(l) } });
        swept.push({ r, paceLines });
        return r;
      };
      const LANDED = (state) => `${GHSA} · state ${state} · severity set: the answer stores the one sent`;
      const landed = await sevRun([grade('critical')], { ...allowed, [A_GET]: advisory(), [A_PATCH]: advisory({ severity: 'critical' }) });
      t('⭐ severity: the sender gate, the advisory read first, then ONE PATCH whose body is exactly { severity } — the value sent and nothing else; landed on an answer storing it; the row names the id and the state alone; exit 0, no annotation', [landed.exit, landed.seen.map((s) => s.call), writes(landed.seen).map((s) => s.body), landed.rows.map((r) => [r.call, r.status, r.result]), landed.annotations], [EXIT_OK, [PERM, A_GET, A_PATCH], [{ severity: 'critical' }], [[A_PATCH, 200, LANDED('draft')]], []], landed.logs.join(' | '));
      const inStates = [];
      for (const state of ['triage', 'closed']) {
        const r = await sevRun([grade('medium')], { ...allowed, [A_GET]: advisory({ state }), [A_PATCH]: advisory({ state, severity: 'medium' }) });
        inStates.push([r.exit, writes(r.seen).map((s) => s.body), r.rows[0]?.result]);
      }
      t('⭐ …and so in triage and in closed — every unpublished state', inStates, [[EXIT_OK, [{ severity: 'medium' }], LANDED('triage')], [EXIT_OK, [{ severity: 'medium' }], LANDED('closed')]]);
      // ⛔ Refused, NOT SENT: the fences on the executor's own GET.
      const VECTOR = `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H ${MARKER}`;
      const fencedCases = [
        [advisory({ state: 'published' }), 'state'],
        [advisory({ state: 'withdrawn' }), 'state'],
        [advisory({ cvss: { vector_string: VECTOR, score: 9.8 } }), 'cvss'],
        [advisory({ cvss_severities: { cvss_v3: null, cvss_v4: { vector_string: VECTOR, score: 9.3 } } }), 'cvss'],
        [advisory({ cvss: MARKER }), 'cvss'],
        [advisory({ ghsa_id: 'GHSA-wxyz-2345-abcd' }), 'advisory'],
        [refusal(404, 'Not Found'), 'read'],
      ];
      const fenced = [];
      for (const [answer, fence] of fencedCases) {
        const r = await sevRun([grade()], { ...allowed, [A_GET]: answer });
        fenced.push([r.exit, writes(r.seen).length, r.rows[0]?.status, r.rows[0]?.result.startsWith(`FAILED: REFUSED at the relay's fence on ${GHSA}, nothing sent — fence \`${fence}\``)]);
      }
      t('⛔ refused, NOT SENT, at the fence on the advisory\'s own GET: a published and a withdrawn advisory at the state fence; a vector at cvss, at cvss_severities.cvss_v4 and a cvss of no declared shape at the cvss fence; another advisory at the advisory fence; a 404 at the read — zero writes, exit 5', fenced, fencedCases.map(() => [EXIT_ACTION_FAILED, 0, 'not sent', true]));
      // ⛔ The read-back: the PATCH answer must store the severity sent.
      const other = await sevRun([grade('critical')], { ...allowed, [A_GET]: advisory(), [A_PATCH]: advisory({ severity: 'high' }) });
      const none = await sevRun([grade('critical')], { ...allowed, [A_GET]: advisory(), [A_PATCH]: advisory({ severity: null }) });
      const published = await sevRun([grade('critical')], { ...allowed, [A_GET]: advisory(), [A_PATCH]: advisory({ state: 'published', severity: 'critical' }) });
      t('⛔ the read-back FAILED: an answer storing another severity, none, or reading published — ONE write each, exit 5, ⛔ never re-sent, and the sentence names no severity word', [other, none, published].map((r) => [r.exit, writes(r.seen).length, r.rows[0]?.result]), [[EXIT_ACTION_FAILED, 1, 'FAILED: HTTP 200, but the answer stores another severity than the one sent — read the advisory before anything else, ⛔ do not re-send'], [EXIT_ACTION_FAILED, 1, 'FAILED: HTTP 200, but the answer stores no severity — read the advisory before anything else, ⛔ do not re-send'], [EXIT_ACTION_FAILED, 1, 'FAILED: HTTP 200, but the answer reads state published, not triage, draft or closed — read the advisory before anything else, ⛔ do not re-send']]);
      // The platform's documented refusal while a vector is set: should one slip past the fence, its cause is printed.
      const CVSS_SET = 'Cannot update severity value when CVSS is set.';
      const refused = await sevRun([grade('low')], { ...allowed, [A_GET]: advisory(), [A_PATCH]: refusal(422, CVSS_SET) });
      const quoted = await sevRun([grade('low')], { ...allowed, [A_GET]: advisory(), [A_PATCH]: refusal(422, MARKER) });
      t("⛔ a refused PATCH is a FAILED action naming the platform's cause and the remedy — the documented 'CVSS is set' refusal printed as given, one quoting the advisory withheld", [refused.exit, refused.rows[0]?.result, quoted.rows[0]?.result], [EXIT_ACTION_FAILED, `FAILED: HTTP 422; cause, as the platform gives it: "${CVSS_SET}" (documentation: ${DOC}); ${ADVISORY_ACCESS_REMEDY}`, `FAILED: HTTP 422; cause not printed: the platform's message quotes the payload or the advisory, and no row prints either (documentation: ${DOC}); ${ADVISORY_ACCESS_REMEDY}`]);
      // ⛔ The validator's gate, inside the executor: zero requests.
      const gated = [];
      for (const actions of [[grade(MARKER)], [grade('HIGH')], [{ op: 'advisory_severity', ghsa_id: GHSA }], [grade('high', { ghsa_id: `${GHSA}/cve` })], [grade('high', { cvss_vector_string: VECTOR })], [grade('high', { state: 'published' })], [grade(), { op: 'comment', issue: 1, body: 'x' }]]) {
        const r = await sevRun(actions, { ...allowed });
        gated.push([r.exit, r.seen.length]);
      }
      t('⛔ refused before ANY request, the sender gate included: prose and an upper-case word as the severity, no severity, a malformed id, a CVSS vector key, a state key, and a severity beside another action — exit 2', gated, Array.from({ length: 7 }, () => [EXIT_REFUSED, 0]));
      // ⛔ The sweep: the marker on no channel; the severity word on no row, summary or annotation.
      const emitted = swept.map(({ r, paceLines }) => [...(r.logs ?? []), ...(r.lines ?? []), r.summary ?? '', JSON.stringify(r.rows ?? []), JSON.stringify(r.annotations ?? []), ...paceLines].join('\n'));
      const rowsAndSummaries = swept.map(({ r }) => [r.summary ?? '', ...(r.rows ?? []).map((row) => row.result), JSON.stringify(r.annotations ?? [])].join('\n'));
      t('⛔ THE MARKER TEST: across every run of this battery — landed, fenced, read back wrong, refused and gated — the marker and the vector reach NO log line, row, step summary, annotation or pace-log line, and the severity word reaches no row, summary or annotation', [swept.length, emitted.filter((x) => x.includes('ADVISORY MARKER') || x.includes('CVSS:3.1')).length, rowsAndSummaries.filter((x) => WORD.test(x)).length], [22, 0, 0], rowsAndSummaries.filter((x) => WORD.test(x)).join(' | ').slice(0, 400));
    }

    // ── advisory_read ───────────────────────────────────────────────────────
    battery("advisory_read: ONE GET after the sender gate and nothing written; the read, advisory and sender fences judged on that answer — target-write by the maintainer's ruling, a sender off the advisory's collaborators sealed for, one without write refused before the GET, any other gate closed — then the answer sealed to the seat's key and emitted as notice parts the reader parses back, opening byte for byte for that key and read alone; a failed or unsealed seal and an over-cap answer FAILED with nothing emitted; ⛔ the marker in the summary, description and vulnerabilities, and the advisory's id, reach no log line, row, step summary or annotation, and the sealed answer alone carries no marker");
    {
      const { generateKeyPairSync } = await import('node:crypto');
      // Made-up ids: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      const OTHER = 'GHSA-wxyz-2345-abcd';
      // Spaces and punctuation: prose, never an id's, a state's or a login's shape.
      const MARKER = 'ADVISORY MARKER: how the flaw is reached, never to be logged';
      const ADV = `/repos/${REPO}/security-advisories/${GHSA}`;
      const A_GET = `GET ${ADV}`;
      const CALL = `GET /repos/${REPO}/security-advisories/{ghsa_id}`;
      const pair = () => {
        const k = generateKeyPairSync('x25519');
        return { privateKey: k.privateKey, spki: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
      };
      const SEAT = pair();
      const read = (extra = {}) => ({ op: 'advisory_read', ghsa_id: GHSA, public_key: SEAT.spki, ...extra });
      // An advisory answer carrying the marker in its summary, description and vulnerabilities and in every other field
      // but its id and its state — the default sender on its collaborators, which the gate (target-write) never reads.
      const advisory = (extra = {}, status = 200) => ({
        status,
        json: {
          ghsa_id: GHSA, cve_id: MARKER, url: `https://api.github.test${ADV}?q=${MARKER}`, html_url: `https://github.test/${REPO}/security/advisories/${GHSA}#${MARKER}`,
          summary: `${MARKER} — the summary, 漢字 and 🎉`, description: `${MARKER} — the description\nline two, a quote " and a backslash \\`, severity: 'high', state: 'draft', message: MARKER,
          author: { login: 'os-dev-z', name: MARKER }, identifiers: [{ type: 'GHSA', value: GHSA }, { type: 'CVE', value: MARKER }],
          vulnerabilities: [{ package: { ecosystem: 'npm', name: MARKER }, vulnerable_version_range: MARKER, patched_versions: MARKER, vulnerable_functions: [MARKER] }],
          cvss: { vector_string: MARKER, score: 9.8 }, cwes: [{ cwe_id: 'CWE-79', name: MARKER }], cwe_ids: ['CWE-79'], credits: [{ login: 'os-dev-z', type: MARKER }], credits_detailed: [{ user: { login: 'os-dev-z', name: MARKER }, type: MARKER }],
          collaborating_users: [{ login: 'OS-Support-AI', name: MARKER, bio: MARKER }], collaborating_teams: [{ name: MARKER, slug: MARKER }], private_fork: { full_name: MARKER },
          ...extra,
        },
      });
      const sealedOf = (r) => (r.annotations ?? []).filter((n) => n.op === 'advisory_read').sort((a, b) => a.part - b.part).map((n) => n.sealed).join('');
      // The page the parts open to, as the seat reads it (`advisoryReadPageOf`) — or the refusal's sentence.
      const pageOf = (r, { key = SEAT.privateKey, action = 1, ghsaId = GHSA } = {}) => {
        try {
          return advisoryReadPageOf(openAdvisoryRead({ sealed: sealedOf(r), privateKey: key, aad: advisoryReadAad({ requestId: 'fw-test-1', action, ghsaId }) })) ?? 'refused: not a page';
        } catch (e) {
          return `refused: ${e.message}`;
        }
      };
      // A one-page answer, opened and joined back — byte for byte what was sealed, or the refusal's sentence.
      const opens = (r, opts) => {
        const page = pageOf(r, opts);
        return typeof page === 'string' ? page : (advisoryReadAssemble([page]).plaintext ?? `refused: ${advisoryReadAssemble([page]).why}`);
      };
      const picked = (json) => JSON.stringify(Object.fromEntries(ADVISORY_READ_FIELDS.filter((f) => Object.hasOwn(json, f)).map((f) => [f, json[f]])));
      const notices = (r) => r.logs.filter((l) => l.startsWith('::notice '));
      // Every run of this battery feeds the sweep at its end, with its pace log captured.
      const swept = [];
      const readRun = async (actions, answers, { sender, ...extra } = {}) => {
        const paceLines = [];
        const file = join(dir, `pace-read-${paceCase++}.jsonl`);
        const r = await run(base(actions), answers, { file, pace: { ...paceFor(file), log: (l) => paceLines.push(l) }, ...(sender ? { sender } : {}), ...extra });
        swept.push({ r, paceLines, answers });
        return r;
      };
      // ⭐ Landed.
      const served = advisory();
      const landed = await readRun([read()], { ...allowed, [A_GET]: served });
      t('⭐ a read is ONE GET of the advisory under the App token after the sender gate, ZERO writes, exit 0 — and its row prints the call with the id LEFT OUT, the status and the ONE landed sentence, no count of the answer', [landed.exit, landed.seen.map((s) => s.call), landed.seen.map((s) => s.auth), writes(landed.seen).length, landed.rows.map((x) => [x.op, x.call, x.status]), landed.rows[0]?.result === ADVISORY_READ_LANDED], [EXIT_OK, [PERM, A_GET], [`Bearer ${TOKEN}`, `Bearer ${TOKEN}`], 0, [['advisory_read', CALL, 200]], true]);
      const opened = opens(landed);
      const openedJson = (() => {
        try {
          return JSON.parse(opened);
        } catch {
          return null;
        }
      })();
      t('⭐ the seat\'s key opens the parts to the GET answer BYTE FOR BYTE — the summary, the description and the vulnerabilities as the platform answered them, CJK, an emoji, a newline, a quote and a backslash among them', [opened === picked(served.json), Buffer.compare(Buffer.from(opened, 'utf8'), Buffer.from(picked(served.json), 'utf8')), ['summary', 'description', 'vulnerabilities'].map((f) => JSON.stringify(openedJson?.[f]) === JSON.stringify(served.json[f])), Object.keys(openedJson ?? {})], [true, 0, [true, true, true], [...ADVISORY_READ_FIELDS]]);
      const parsedBack = notices(landed).map((l) => parseRelayAdvisoryReadAnnotation(l.slice(l.indexOf('::', 2) + 2)));
      t("the parts are notice commands titled `fleet-write advisory_read`, the reader's own parser reads back exactly what was emitted, and each message is inside the runner's 4,096-character cut", [notices(landed).map((l) => l.slice(0, l.indexOf('::', 2) + 2)), parsedBack, notices(landed).every((l) => l.length - l.indexOf('::', 2) - 2 <= 4096), ADVISORY_READ_OPS], [Array(10).fill('::notice title=fleet-write advisory_read::'), landed.annotations, true, ['advisory_read', 'advisory_list', 'dependabot_list']]);
      const sealedText = sealedOf(landed);
      t('⛔ the sealed answer ALONE carries none of the marker — not in its characters, not in its decoded bytes — though the text it opens to does (the positive control)', [sealedText.includes('ADVISORY'), Buffer.from(sealedText, 'base64url').includes(Buffer.from('ADVISORY MARKER')), opened.includes('ADVISORY MARKER')], [false, false, true]);
      t("⛔ it opens for the seat's key and THIS read alone: another key pair, another action index and another advisory id are each refused", [opens(landed, { key: pair().privateKey }), opens(landed, { action: 2 }), opens(landed, { ghsaId: OTHER })].map((x) => x.startsWith('refused: ')), [true, true, true]);
      // Many parts — every read is ten, whatever its size.
      const long = advisory({ description: `${MARKER} ${'the long description, line by line.\n'.repeat(600)}` });
      const many = await readRun([read()], { ...allowed, [A_GET]: long });
      t('a long answer that fits one page is the same ten parts, in order, each numbered k/10, every message inside the cut, and still opens byte for byte', [many.exit, many.annotations.length, many.annotations.map((n) => `${n.part}/${n.of}`).join(' ') === many.annotations.map((_, k) => `${k + 1}/10`).join(' '), notices(many).every((l) => l.length - l.indexOf('::', 2) - 2 <= 4096), opens(many) === picked(long.json)], [EXIT_OK, 10, true, true, true]);
      // ⭐ One page a stroke: an answer over 29,939 bytes, read page by page, lands whole and opens byte-identical.
      const paged = advisory({ description: `${MARKER} 漢字 and 🎉 ${'a paged description, past one page of the channel — é\n'.repeat(1_400)}` });
      const pagedText = picked(paged.json);
      const firstPage = await readRun([read()], { ...allowed, [A_GET]: paged });
      const n = pageOf(firstPage).pages;
      const rest = [];
      for (let k = 2; k <= n; k++) rest.push(await readRun([read({ page: k })], { ...allowed, [A_GET]: paged }));
      const joined = advisoryReadAssemble([firstPage, ...rest].map((r) => pageOf(r)));
      t('⭐ a read of MORE than 29,939 bytes of answer lands WHOLE: each page its own stroke (one GET, exit 0, ten parts), and the pages joined open to the GET\'s fields BYTE FOR BYTE — CJK, an emoji and a newline among them', [Buffer.byteLength(pagedText, 'utf8') > 29_939, n, [firstPage, ...rest].map((r) => [r.exit, r.seen.length, r.annotations.length]), joined.plaintext === pagedText, Buffer.compare(Buffer.from(joined.plaintext ?? '', 'utf8'), Buffer.from(pagedText, 'utf8'))], [true, 3, [firstPage, ...rest].map(() => [EXIT_OK, 2, 10]), true, 0]);
      const small = await readRun([read()], { ...allowed, [A_GET]: advisory() });
      const pastEnd = await readRun([read({ page: 5 })], { ...allowed, [A_GET]: paged });
      // Every line of a run with the ciphertext blanked: the same text, whatever the size and whichever page.
      const publicOf = (r) => [...r.logs, ...(r.lines ?? []), r.summary ?? '', JSON.stringify(r.rows)].join('\n').replace(/sealed=[A-Za-z0-9_-]+/g, 'sealed=CIPHERTEXT');
      t('⭐ NO line but the ciphertext varies with the size: a one-page answer, each page of a three-page one and a page past its end print the SAME log lines, rows and step summary once the ciphertext is blanked — and the same ten parts', [[firstPage, ...rest, pastEnd].map((r) => publicOf(r) === publicOf(small)), [small, firstPage, ...rest, pastEnd].map((r) => [r.annotations.length, r.annotations.map((x) => x.sealed.length).join(',')])], [[true, true, true, true], [small, firstPage, ...rest, pastEnd].map(() => [10, Array(10).fill(4000).join(',')])], publicOf(firstPage).split('\n').find((l, i) => l !== publicOf(small).split('\n')[i]));
      t('…positive control: the blanking hides only the ciphertext — the runs\' raw notices DO differ, and a page past the end opens to its header and pad alone', [notices(small).join('') === notices(firstPage).join(''), pageOf(pastEnd).length, pageOf(pastEnd).pages], [false, 0, 3]);
      // ⚖ The sender gate: target-write, by the maintainer's ruling — judged on the stroke before the GET, nothing more after it.
      const PERM_B = `GET /repos/${REPO}/collaborators/os-dev-b/permission`;
      const writerB = { [PERM_B]: { status: 200, json: { permission: 'write', role_name: 'write', user: { login: 'os-dev-b' } } } };
      const outsider = await readRun([read()], { ...writerB, [A_GET]: advisory() }, { sender: 'os-dev-b' });
      t("⚖ the gate is target-write, by the maintainer's ruling: a sender with write on the target who is NOT on the advisory's collaborating_users is sealed for — the ONE GET after the sender gate, exit 0, and the parts open byte for byte for the seat's key", [OPS.advisory_read.senderGate, advisory().json.collaborating_users.some((u) => u.login.toLowerCase() === 'os-dev-b'), outsider.exit, outsider.seen.map((s) => s.call), outsider.annotations.length > 0, outsider.rows[0]?.status, opens(outsider) === picked(advisory().json)], ['target-write', false, EXIT_OK, [PERM_B, A_GET], true, 200, true]);
      const triageB = { [PERM_B]: { status: 200, json: { permission: 'read', role_name: 'triage', user: { login: 'os-dev-b' } } } };
      const reader = await readRun([read()], { ...triageB, [A_GET]: advisory({ collaborating_users: [{ login: 'os-dev-b' }] }) }, { sender: 'os-dev-b' });
      t("⛔ …so the stroke's gate is the read's whole gate: a sender with triage on the target is refused BEFORE the advisory's GET, even one the advisory lists as a collaborator — exit 4, the permission read alone, no row, nothing sealed, no part", [reader.exit, reader.seen.map((s) => s.call), reader.rows.length, (reader.annotations ?? []).length, notices(reader).length], [EXIT_SENDER_REFUSED, [PERM_B], 0, 0, 0]);
      const unknown = await readRun([read()], { ...allowed, [A_GET]: advisory() }, { advisoryRead: { senderGate: 'anyone' } });
      const retired = await readRun([read()], { ...allowed, [A_GET]: advisory() }, { advisoryRead: { senderGate: 'collaborator' } });
      t('⛔ any other setting fails CLOSED after the GET, a made-up one and the retired collaborator alike, refusing even a sender with write whom the advisory lists — exit 5, nothing sealed, no part, the row naming the sender fence', [unknown, retired].map((r) => [r.exit, r.annotations.length, notices(r).length, r.rows[0]?.result.includes('fence `sender`: the row names no sender gate the table knows')]), [unknown, retired].map(() => [EXIT_ACTION_FAILED, 0, 0, true]));
      // ⛔ The read and advisory fences.
      const forbidden = await readRun([read()], { ...allowed, [A_GET]: { status: 403, json: { message: 'Resource not accessible by integration', documentation_url: MARKER } } });
      const missing = await readRun([read()], { ...allowed, [A_GET]: { status: 404, json: { message: MARKER } } });
      const elsewhere = await readRun([read()], { ...allowed, [A_GET]: advisory({ ghsa_id: OTHER }) });
      t('⛔ fence read and advisory: a 403 quoting the one message the relay knows plus the read remedy, a 404 whose message is prose (not quoted), and an answer naming another advisory — each FAILED with nothing sealed, no part, and neither id in its row', [[forbidden, missing, elsewhere].map((r) => [r.exit, r.annotations.length, r.rows[0]?.status, [GHSA, OTHER].some((id) => JSON.stringify(r.rows).includes(id))]), forbidden.rows[0]?.result.includes('(the platform: Resource not accessible by integration); the relay token carries repository-advisories READ for this stroke alone'), missing.rows[0]?.result.includes('the platform'), elsewhere.rows[0]?.result.includes('fence `advisory`: the answer names another advisory')], [[[EXIT_ACTION_FAILED, 0, 403, false], [EXIT_ACTION_FAILED, 0, 404, false], [EXIT_ACTION_FAILED, 0, 200, false]], true, false, true]);
      // ⛔ A GET that never reached the platform: the call threw, so `rest` answers status 0 — its message carrying the id and the marker.
      const unreached = await readRun([read()], { ...allowed, [A_GET]: { throws: `fetch failed for ${ADV} holding ${MARKER}` } });
      const unreachedText = [...unreached.logs, ...(unreached.lines ?? []), unreached.summary ?? '', JSON.stringify(unreached.rows)].join('\n');
      t("⛔ a GET that never reached the platform (the call threw) is FAILED saying so: its row names no HTTP status and no grant remedy — no grant was judged — nothing sealed, no part, and the exception's message printed nowhere", [unreached.exit, unreached.seen.map((s) => s.call), unreached.annotations.length, notices(unreached).length, unreached.rows.map((x) => [x.status, x.result]), /HTTP 0\b/u.test(unreachedText), unreachedText.includes(ADVISORY_READ_ACCESS_REMEDY), unreachedText.includes('fetch failed')], [EXIT_ACTION_FAILED, [PERM, A_GET], 0, 0, [[ADVISORY_READ_UNREACHED_STATUS, `FAILED: ${ADVISORY_READ_UNREACHED}`]], false, false, false], unreachedText);
      // ⛔ A failed seal, and one too large.
      const thrown = await readRun([read()], { ...allowed, [A_GET]: advisory() }, { advisoryRead: { seal: () => { throw new Error(`seal blew up holding ${MARKER}`); } } });
      const unsealed = await readRun([read()], { ...allowed, [A_GET]: advisory() }, { advisoryRead: { seal: ({ plaintext }) => plaintext } });
      t("⛔ a failed encryption sends NOTHING back and fails: a seal that throws — its message carrying the marker — and one that hands back the plaintext unsealed are each FAILED with the one fixed sentence, no part and no notice, the exception's message printed nowhere", [thrown, unsealed].map((r) => [r.exit, r.annotations.length, notices(r).length, r.rows[0]?.result]), [thrown, unsealed].map(() => [EXIT_ACTION_FAILED, 0, 0, `FAILED: ${ADVISORY_READ_SEAL_FAILED}`]));
      const huge = advisory({ description: `${MARKER} ${'x'.repeat(ADVISORY_READ_MAX_PAGES * ADVISORY_READ_PAGE_CHUNK_BYTES)}` });
      const over = await readRun([read()], { ...allowed, [A_GET]: huge });
      const overLast = await readRun([read({ page: ADVISORY_READ_MAX_PAGES })], { ...allowed, [A_GET]: huge });
      t('⛔ the over-cap refusal still fires ABOVE the new limit: an answer needing more than 64 pages is FAILED on its first page and its last alike with the ONE fixed sentence — no count — nothing sealed, nothing emitted', [over, overLast].map((r) => [r.exit, r.annotations.length, notices(r).length, r.rows[0]?.result]), [over, overLast].map(() => [EXIT_ACTION_FAILED, 0, 0, `FAILED: ${ADVISORY_READ_OVER_CAP}`]));
      // ⛔ Refused before any request.
      const gated = [];
      for (const actions of [[read({ public_key: MARKER })], [read({ public_key: `${SEAT.spki.slice(0, 59)}A` })], [read({ ghsa_id: `${GHSA}/cve` })], [read({ summary: MARKER })], [read(), { op: 'comment', issue: 1, body: 'x' }], [read(), read({ public_key: pair().spki })], [{ op: 'advisory_read', ghsa_id: GHSA }], [read({ page: 0 })], [read({ page: ADVISORY_READ_MAX_PAGES + 1 })]]) {
        const r = await readRun(actions, { ...allowed, [A_GET]: advisory() });
        gated.push([r.exit, r.seen.length]);
      }
      t('⛔ refused before ANY request, the sender gate included: a key that is prose or one character off, a malformed id, a field it would read, a read beside a comment, two reads, a read with no key, and a page of 0 or past the cap — exit 2', gated, gated.map(() => [EXIT_REFUSED, 0]));
      // ⛔ The sweep: every run above, every channel this file emits on — no marker, and no advisory id.
      const emitted = swept.map(({ r, paceLines }) => [...(r.logs ?? []), ...(r.lines ?? []), r.summary ?? '', JSON.stringify(r.rows ?? []), ...(r.annotations ?? []).map((n) => relayAdvisoryReadAnnotationMessage(n)), ...paceLines].join('\n'));
      const leaks = emitted.map((text, i) => (text.includes('ADVISORY MARKER') ? i : null)).filter((i) => i !== null);
      t('⛔ THE MARKER TEST: across every run of this battery — landed, long, every page of a paged read and a page past its end, a sender outside the collaborators, one refused at the stroke\'s sender gate, the unknown and retired gates, read and advisory fences, a GET that never reached the platform, a seal that throws, one that does not seal, one too large on its first and last page, refused payloads — the marker served in the summary, the description and the vulnerabilities (and every other field) reaches NO log line, row, step summary, annotation or pace-log line', [swept.length, leaks], [28, []], leaks.map((i) => emitted[i].split('\n').find((l) => l.includes('ADVISORY MARKER'))).join(' | '));
      const named = emitted.map((text, i) => ([GHSA, OTHER].some((id) => text.includes(id)) ? i : null)).filter((i) => i !== null);
      t("⛔ …and NO advisory id: neither the one asked for nor the one answered appears on any line, row, summary or annotation of any run — the call's placeholder stands where every other row prints its path", named, [], named.map((i) => emitted[i].split('\n').find((l) => l.includes(GHSA) || l.includes(OTHER))).join(' | '));
      t('…positive control: every answer served carried the marker and the id, the request carried the id to the platform — where it belongs — and the generic row printer, given the same answer, WOULD print both', [swept.every(({ answers }) => JSON.stringify(answers).includes('ADVISORY MARKER') && JSON.stringify(answers).includes(GHSA)), landed.seen.some((s) => s.call === A_GET), resultOf({}, served.json).includes('ADVISORY MARKER') && resultOf({}, served.json).includes(GHSA)], [true, true, true]);
      // The real processes, the payload from an event file as the runner reads it, every byte of their output read.
      const readEvent = (name, payload) => {
        const f = join(dir, name);
        writeFileSync(f, JSON.stringify({ action: 'fleet-write', client_payload: { ...payload, dispatched_at: new Date().toISOString() } }), 'utf8'); // fresh on the real clock the spawned validator reads
        return f;
      };
      const VALID = readEvent('event-read.json', base([read()]));
      const REFUSED = readEvent('event-read-refused.json', base([read({ summary: MARKER, public_key: MARKER })]));
      const cli = (script, args, extra) => {
        const out = join(dir, `cli-read-out-${paceCase++}.txt`);
        const summary = join(dir, `cli-read-summary-${paceCase++}.md`);
        writeFileSync(out, '', 'utf8');
        writeFileSync(summary, '', 'utf8');
        const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary, OS_PM_WRITE_PACE_FILE: join(dir, 'cli-read-pace.jsonl'), ...extra } });
        return { status: r.status, output: readReal(out, 'utf8'), text: `${r.stdout}${r.stderr}${readReal(out, 'utf8')}${readReal(summary, 'utf8')}` };
      };
      const VALIDATE = fileURLToPath(new URL('./validate.mjs', import.meta.url));
      const cliRuns = [
        cli(VALIDATE, ['--from-event', '--github-output'], { [EVENT_PATH_ENV]: VALID }),
        cli(VALIDATE, ['--from-event', '--github-output'], { [EVENT_PATH_ENV]: REFUSED }),
        cli(SELF_PATH, [], { [EVENT_PATH_ENV]: VALID, [SENDER_ENV]: 'os-dev-a' }),
        cli(SELF_PATH, [], { [EVENT_PATH_ENV]: REFUSED, [SENDER_ENV]: 'os-dev-a' }),
      ];
      t("⛔ …and the real processes: the validator accepting a read — its output minting repository-advisories READ, actions nothing — and refusing one, and the executor stopping at its prerequisite and its refusal, print neither the marker nor the id NOWHERE — stdout, stderr, GITHUB_OUTPUT or the step summary", [cliRuns.map((r) => [r.status, r.text.includes('ADVISORY MARKER'), r.text.includes(GHSA)]), cliRuns[0].output.includes('permission_repository_advisories=read\n'), cliRuns[0].output.includes('permission_actions=\n')], [[[EXIT_OK, false, false], [EXIT_REFUSED, false, false], [EXIT_PREREQUISITE, false, false], [EXIT_REFUSED, false, false]], true, true], cliRuns.map((r) => r.text.slice(0, 200)).join(' | '));
    }

    // ── advisory_list ───────────────────────────────────────────────────────
    battery("advisory_list: the row's gate before any request, then one walk per listed state on the platform's own cursor, nothing written; a short page or a full one with no next link ends a walk; a refused, unreached or off-shape page, a next link off this API's collection, a repeated advisory, the page cap and the channel's cap each FAILED with nothing emitted; each advisory projected to five fields, the JSON padded and sealed to the seat's key as exactly ten notice parts the reader parses back and opens; ⛔ the marker, every listed id, the cursor and the count reach no log line, row, step summary or annotation, and the row reads the same whatever the count");
    {
      const { generateKeyPairSync } = await import('node:crypto');
      // Spaces and punctuation: prose, never an id's, a state's or a cursor's shape.
      const MARKER = 'ADVISORY MARKER: how the flaw is reached, never to be logged';
      // A made-up cursor, in the base64 alphabet a platform cursor may use: it must reach no output.
      const CURSOR = 'Y3Vyc29yOnYyOpK0+Zm9v/YmFy==';
      const API = 'https://api.test';
      const CALL = advisoryListCall(REPO);
      const pair = () => {
        const k = generateKeyPairSync('x25519');
        return { privateKey: k.privateKey, spki: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
      };
      const SEAT = pair();
      const list = (extra = {}) => ({ op: 'advisory_list', public_key: SEAT.spki, ...extra });
      const pageKey = (state, after = null) => `GET ${advisoryListPagePath(REPO, state, after)}`;
      // A made-up repository id, answered by the repository's own read; the walk reads it only for a numeric next link.
      const REPO_ID_NUMBER = 4242;
      const REPO_ID = String(REPO_ID_NUMBER);
      const REPO_READ = `GET /repos/${REPO}`;
      const ownRepo = { [REPO_READ]: { status: 200, json: { id: REPO_ID_NUMBER, full_name: REPO, description: MARKER } } };
      // Made-up ids: `GHSA-<k in base 36>-2345-wxyz`, naming no real advisory.
      const idOf = (k) => `GHSA-${k.toString(36).padStart(4, '0')}-2345-wxyz`;
      // A listed advisory carrying the marker in every field but the five that cross.
      const item = (k, state, extra = {}) => ({
        ghsa_id: idOf(k), state, severity: 'high', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z',
        cve_id: MARKER, summary: `${MARKER} — the summary`, description: `${MARKER} — the description`, html_url: `https://github.test/${REPO}/security/advisories/${idOf(k)}#${MARKER}`,
        vulnerabilities: [{ package: { ecosystem: 'npm', name: MARKER }, vulnerable_version_range: MARKER }], credits: [{ login: 'os-dev-z', type: MARKER }],
        collaborating_users: [{ login: 'os-dev-z', name: MARKER }], private_fork: { full_name: MARKER },
        ...extra,
      });
      const items = (from, n, state) => Array.from({ length: n }, (_, j) => item(from + j, state));
      const pageOf = (json, link = null) => ({ status: 200, json, ...(link ? { headers: { link } } : {}) });
      const nextLink = (state, after) => `<${API}/repos/${REPO}/security-advisories?state=${state}&per_page=100&after=${encodeURIComponent(after)}>; rel="next"`;
      const empty = Object.fromEntries(ADVISORY_LIST_STATES.map((st) => [pageKey(st), pageOf([])]));
      const sealedOf = (r) => (r.annotations ?? []).filter((n) => n.op === 'advisory_list').sort((a, b) => a.part - b.part).map((n) => n.sealed).join('');
      const opens = (r, { key = SEAT.privateKey, aad = advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_list' }) } = {}) => {
        try {
          return openAdvisoryRead({ sealed: sealedOf(r), privateKey: key, aad });
        } catch (e) {
          return `refused: ${e.message}`;
        }
      };
      const notices = (r) => r.logs.filter((l) => l.startsWith('::notice '));
      // This battery's platform keys an answer by its path AND query: the listing's pages differ by query alone.
      const queried = (answers, seen) => {
        const served = new Map();
        return async (url, init) => {
          const u = new URL(url);
          const call = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`;
          seen.push({ call, body: init?.body ? JSON.parse(init.body) : null, auth: init?.headers?.authorization ?? '' });
          const declared = answers[call];
          const nth = served.get(call) ?? 0;
          served.set(call, nth + 1);
          const a = (Array.isArray(declared) ? declared[Math.min(nth, declared.length - 1)] : declared) ?? { status: 404, json: { message: 'Not Found' } };
          if (a.throws) throw new Error(a.throws);
          return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999', ...(a.headers ?? {}) }), json: async () => a.json };
        };
      };
      const swept = [];
      const listRun = async (actions, answers, { sender = 'os-support-ai', ...extra } = {}) => {
        const seen = [];
        const logs = [];
        const paceLines = [];
        const file = join(dir, `pace-list-${paceCase++}.jsonl`);
        const r = await executeFleetWrite({ payload: base(actions), sender, token: TOKEN, api: API }, { fetch: queried(answers, seen), pace: { ...paceFor(file), log: (l) => paceLines.push(l) }, log: (l) => logs.push(l), ...extra });
        const out = { ...r, seen, logs };
        swept.push({ r: out, paceLines, answers });
        return out;
      };
      // ⭐ Landed: three walks, one short page each.
      const served = { ...allowed, [pageKey('triage')]: pageOf(items(1, 2, 'triage')), [pageKey('draft')]: pageOf(items(3, 3, 'draft')), [pageKey('closed')]: pageOf([]) };
      const landed = await listRun([list()], served);
      t("⭐ a listing is the sender gate, then ONE GET per listed state under the App token — triage, draft, closed, each its own page path — ZERO writes, exit 0; its row prints the call with the states in braces, status 200 and the one fixed landed sentence", [landed.exit, landed.seen.map((s) => s.call), landed.seen.every((s) => s.auth === `Bearer ${TOKEN}`), writes(landed.seen).length, landed.rows.map((x) => [x.op, x.call, x.status, x.result])], [EXIT_OK, [PERM, pageKey('triage'), pageKey('draft'), pageKey('closed')], true, 0, [['advisory_list', CALL, 200, ADVISORY_LIST_LANDED]]]);
      const opened = opens(landed);
      const openedJson = (() => {
        try {
          return JSON.parse(opened);
        } catch {
          return null;
        }
      })();
      t("⭐ the seat's key opens the parts to the padded listing, exactly the channel's size: the count beside every advisory in walk order, each exactly the five fields as the platform answered them — and the marker NOWHERE in it; the display alone trims the pad", [Buffer.byteLength(opened, 'utf8'), openedJson?.count, openedJson?.advisories?.map((a) => Object.keys(a).join(',')), openedJson?.advisories?.map((a) => a.ghsa_id), opened.includes('ADVISORY MARKER'), JSON.stringify(openedJson) === advisoryListDisplay(opened)], [ADVISORY_LIST_PADDED_BYTES, 5, Array.from({ length: 5 }, () => ADVISORY_LIST_FIELDS.join(',')), [1, 2, 3, 4, 5].map(idOf), false, true]);
      const parsedBack = notices(landed).map((l) => parseRelayAdvisoryReadAnnotation(l.slice(l.indexOf('::', 2) + 2)));
      t("the parts are exactly ten notice commands titled `fleet-write advisory_list`, each 4,000 characters, numbered 1..10 of 10, read back exactly by the reader's own parser", [notices(landed).length, [...new Set(notices(landed).map((l) => l.slice(0, l.indexOf('::', 2) + 2)))], landed.annotations.map((n) => n.sealed.length), landed.annotations.map((n) => `${n.part}/${n.of}`), parsedBack], [ADVISORY_READ_MAX_PARTS, ['::notice title=fleet-write advisory_list::'], Array.from({ length: 10 }, () => 4000), Array.from({ length: 10 }, (_, k) => `${k + 1}/10`), landed.annotations]);
      t("⛔ it opens for the seat's key and THIS listing alone: another key pair, another action index, and a read's associated data are each refused", [opens(landed, { key: pair().privateKey }), opens(landed, { aad: advisorySealAad({ requestId: 'fw-test-1', action: 2, op: 'advisory_list' }) }), opens(landed, { aad: advisoryReadAad({ requestId: 'fw-test-1', action: 1, ghsaId: idOf(1) }) })].map((x) => x.startsWith('refused: ')), [true, true, true]);
      // The walk on the platform's cursor.
      const paged = await listRun([list()], { ...allowed, ...empty, [pageKey('draft')]: pageOf(items(10, 100, 'draft'), nextLink('draft', CURSOR)), [pageKey('draft', CURSOR)]: pageOf(items(110, 5, 'draft')) });
      t("⭐ a full page whose Link names this collection's next page is followed on its cursor alone, re-spelled on the relay's own path — and the walk ends on the short page: 105 listed", [paged.exit, paged.seen.map((s) => s.call), JSON.parse(opens(paged)).count], [EXIT_OK, [PERM, pageKey('triage'), pageKey('draft'), pageKey('draft', CURSOR), pageKey('closed')], 105]);
      const exact = await listRun([list()], { ...allowed, ...empty, [pageKey('closed')]: pageOf(items(10, 100, 'closed')) });
      t('a full page whose Link names no next page ends its walk too: 100 listed, no second GET', [exact.exit, exact.seen.map((s) => s.call), JSON.parse(opens(exact)).count], [EXIT_OK, [PERM, pageKey('triage'), pageKey('draft'), pageKey('closed')], 100]);
      const shortNext = await listRun([list()], { ...allowed, ...empty, [pageKey('draft')]: pageOf(items(10, 5, 'draft'), nextLink('draft', CURSOR)), [pageKey('draft', CURSOR)]: pageOf(items(15, 5, 'draft')) });
      t('⛔ a SHORT page whose Link still names a next page is FAILED — the walk cannot end on a page the platform says is not the last — no second page asked, the next state never asked, nothing sealed, no part', [shortNext.exit, shortNext.seen.filter((s) => s.call.includes('state=draft')).length, shortNext.seen.some((s) => s.call.includes('state=closed')), shortNext.annotations.length, notices(shortNext).length, shortNext.rows[0]?.result], [EXIT_ACTION_FAILED, 1, false, 0, 0, `FAILED: ${ADVISORY_LIST_SHORT_PAGE_NEXT}`]);
      const upper = await listRun([list()], { ...allowed, ...empty, [pageKey('draft')]: pageOf(items(10, 100, 'draft'), nextLink('draft', CURSOR).replace('rel="next"', 'REL="Next"')), [pageKey('draft', CURSOR)]: pageOf(items(110, 5, 'draft')) });
      t('a next relation in another case is the same relation (RFC 8288): REL="Next" is followed on its cursor — 105 listed', [upper.exit, upper.seen.map((s) => s.call), JSON.parse(opens(upper)).count], [EXIT_OK, [PERM, pageKey('triage'), pageKey('draft'), pageKey('draft', CURSOR), pageKey('closed')], 105]);
      // ⛔ A field that crosses is only ever its declared value: a nested severity carrying the marker, a number for a date.
      const fieldExtras = [{ severity: { level: MARKER } }, { severity: 'catastrophic' }, { created_at: 1730000000 }, { updated_at: `${MARKER}` }, { created_at: ['2026-11-01T00:00:00Z'] }];
      const fieldRuns = [];
      for (const extra of fieldExtras) {
        const r = await listRun([list()], { ...allowed, ...empty, [pageKey('draft')]: pageOf([item(1, 'draft'), item(2, 'draft', extra)]) });
        fieldRuns.push(r);
      }
      t("⛔ an advisory whose severity is not one of the platform's four or null (a nested object carrying the marker, a made-up word), or whose created_at or updated_at is neither null nor an ISO-8601 string (a number, prose carrying the marker, a list), is FAILED at the page fence — status 200, nothing sealed, no part — naming the failing field, and the value is echoed nowhere", [fieldRuns.map((r) => [r.exit, r.annotations.length, notices(r).length, r.rows[0]?.status, r.rows[0]?.result]), fieldRuns.some((r) => [...r.logs, r.summary ?? '', JSON.stringify(r.rows)].join('\n').match(/ADVISORY MARKER|catastrophic|1730000000|2026-11-01T/))], [fieldExtras.map((extra, k) => [EXIT_ACTION_FAILED, 0, 0, 200, `FAILED: REFUSED at the relay's fence on the listing, nothing sealed or emitted — a page of the listing lists an advisory whose ${['severity', 'severity', 'created_at', 'updated_at', 'created_at'][k]} is not of the field's declared shape`]), false]);
      // ⭐ The platform declares created_at and updated_at nullable: an advisory carrying null there lands, crossing as null.
      const nulled = await listRun([list()], { ...allowed, ...empty, [pageKey('triage')]: pageOf([item(1, 'triage', { created_at: null, updated_at: null, severity: null })]), [pageKey('draft')]: pageOf([item(2, 'draft', { updated_at: null })]) });
      const nulledJson = (() => {
        try {
          return JSON.parse(opens(nulled));
        } catch {
          return null;
        }
      })();
      t("⭐ an advisory whose severity, created_at and updated_at are null — each nullable in the platform's repository-advisory schema — LANDS: exit 0, the landed sentence, ten parts, and the seat opens the nulls exactly as the platform answered them", [nulled.exit, nulled.rows.map((x) => [x.status, x.result]), nulled.annotations.length, nulledJson?.count, nulledJson?.advisories?.map((a) => [a.ghsa_id, a.severity, a.created_at, a.updated_at])], [EXIT_OK, [[200, ADVISORY_LIST_LANDED]], ADVISORY_READ_MAX_PARTS, 2, [[idOf(1), null, null, null], [idOf(2), 'high', '2026-11-01T00:00:00Z', null]]]);
      // ⭐ One sealed size whatever the count — the row and the log read the same.
      const none = await listRun([list()], { ...allowed, ...empty });
      const many = await listRun([list()], { ...allowed, ...empty, [pageKey('triage')]: pageOf(items(10, 100, 'triage'), nextLink('triage', CURSOR)), [pageKey('triage', CURSOR)]: pageOf(items(110, 50, 'triage')) });
      const unnoticed = (r) => [...r.logs.filter((l) => !l.startsWith('::notice ')), JSON.stringify(r.rows), r.summary].join('\n');
      t("⭐ zero, five and 150 advisories seal to ONE length in ten parts each — and every line, row and summary but the ciphertext is byte-identical across the three: nothing on the run says how many", [[none, landed, many].map((r) => [r.exit, sealedOf(r).length, r.annotations.length, JSON.parse(opens(r)).count]), unnoticed(none) === unnoticed(landed) && unnoticed(none) === unnoticed(many)], [[[EXIT_OK, 40000, 10, 0], [EXIT_OK, 40000, 10, 5], [EXIT_OK, 40000, 10, 150]], true]);
      // ⛔ The page cap, the cursor's fences, a repeated advisory, the channel's cap.
      const capped = await listRun([list()], { ...allowed, ...empty, [pageKey('draft')]: pageOf(items(10, 100, 'draft'), nextLink('draft', 'AAAA')), [pageKey('draft', 'AAAA')]: pageOf(items(110, 100, 'draft'), nextLink('draft', 'BBBB')), [pageKey('draft', 'BBBB')]: pageOf(items(210, 100, 'draft'), nextLink('draft', 'CCCC')), [pageKey('draft', 'CCCC')]: pageOf(items(310, 1, 'draft')) });
      t('⛔ a walk still pending after its 3-page cap is FAILED — exactly 3 pages of that state read, the next state never asked, nothing sealed, no part — never a truncated listing', [capped.exit, capped.seen.filter((s) => s.call.includes('state=draft')).length, capped.seen.some((s) => s.call.includes('state=closed')), capped.annotations.length, notices(capped).length, capped.rows[0]?.result], [EXIT_ACTION_FAILED, ADVISORY_LIST_PAGE_CAP, false, 0, 0, `FAILED: ${ADVISORY_LIST_CAP_HIT}`]);
      const offLinks = [`<https://evil.test/repos/${REPO}/security-advisories?state=draft&per_page=100&after=${encodeURIComponent(CURSOR)}>; rel="next"`, `<${API}/repositories/1/security-advisories?state=draft&per_page=100&after=${encodeURIComponent(CURSOR)}>; rel="next"`, nextLink('closed', CURSOR), nextLink('draft', `${CURSOR} ${MARKER}`)];
      const off = [];
      for (const link of offLinks) {
        const r = await listRun([list()], { ...allowed, ...ownRepo, ...empty, [pageKey('draft')]: pageOf(items(10, 100, 'draft'), link) });
        off.push([r.exit, r.seen.filter((s) => s.call.includes('state=draft')).length, r.annotations.length, r.rows[0]?.result?.startsWith(`FAILED: ${ADVISORY_LIST_CURSOR_REFUSED}; link shape: 1 rel="next" link(s); `), r.logs.some((l) => l.includes('link shape: '))]);
      }
      t("⛔ a next link off this API's collection — another host, the numeric path of another repository's id, another state, a cursor outside its shape — is FAILED with the one sentence and the link's shape beside it, in the row and the job log: no second page asked, nothing sealed, no part", off, offLinks.map(() => [EXIT_ACTION_FAILED, 1, 0, true, true]));
      // ⭐ The REAL next-link shape: the collection by the repository's numeric id, per_page, state, the cursor and a page.
      const realLink = (state, after, id = REPO_ID) => `<${API}/repositories/${id}/security-advisories?per_page=100&state=${state}&after=${encodeURIComponent(after)}&page=2>; rel="next"`;
      const real = await listRun([list()], { ...allowed, ...ownRepo, ...empty, [pageKey('triage')]: pageOf(items(10, 100, 'triage'), realLink('triage', CURSOR)), [pageKey('triage', CURSOR)]: pageOf(items(110, 5, 'triage')), [pageKey('draft')]: pageOf(items(200, 100, 'draft'), realLink('draft', 'AAAA')), [pageKey('draft', 'AAAA')]: pageOf(items(300, 7, 'draft')) });
      t("⭐ the REAL next-link shape — the collection named by the repository's numeric id — is followed on its cursor once the repository's own id, read ONCE for the whole listing, equals the link's: two states walk a second page each on the relay's own path, the listing lands sealed and emitted as ten parts, 212 listed", [real.exit, real.seen.map((s) => s.call), real.rows.map((x) => [x.call, x.status, x.result]), real.annotations.length, (() => {
        try {
          return JSON.parse(opens(real)).count;
        } catch {
          return null;
        }
      })(), writes(real.seen).length], [EXIT_OK, [PERM, pageKey('triage'), REPO_READ, pageKey('triage', CURSOR), pageKey('draft'), pageKey('draft', 'AAAA'), pageKey('closed')], [[CALL, 200, ADVISORY_LIST_LANDED]], ADVISORY_READ_MAX_PARTS, 212, 0]);
      const otherId = await listRun([list()], { ...allowed, ...ownRepo, ...empty, [pageKey('draft')]: pageOf(items(10, 100, 'draft'), realLink('draft', CURSOR, '4243')) });
      t("⛔ …and a numeric link naming ANY other id is FAILED with the one sentence and its shape saying the id is another repository's — the id read, no second page, nothing sealed — ⛔ the link's id is never taken", [otherId.exit, otherId.seen.map((s) => s.call), otherId.annotations.length, otherId.rows[0]?.result], [EXIT_ACTION_FAILED, [PERM, pageKey('triage'), pageKey('draft'), REPO_READ], 0, `FAILED: ${ADVISORY_LIST_CURSOR_REFUSED}; link shape: 1 rel="next" link(s); on the relay's API origin; path /repositories/ID/security-advisories (ID another repository's); query names [per_page,state,after,page]; state the walk's; after in its shape`]);
      const idUnread = [];
      for (const answer of [{ status: 403, json: { message: MARKER } }, { status: 200, json: { id: REPO_ID_NUMBER, full_name: 'someone/else' } }, { status: 200, json: { id: String(REPO_ID_NUMBER), full_name: REPO } }]) {
        const r = await listRun([list()], { ...allowed, ...empty, [REPO_READ]: answer, [pageKey('draft')]: pageOf(items(10, 100, 'draft'), realLink('draft', CURSOR)) });
        idUnread.push([r.exit, r.seen.map((s) => s.call), r.annotations.length, r.rows[0]?.result]);
      }
      const idThrown = await listRun([list()], { ...allowed, ...empty, [REPO_READ]: { throws: `fetch failed holding ${MARKER}` }, [pageKey('draft')]: pageOf(items(10, 100, 'draft'), realLink('draft', CURSOR)) });
      t("⛔ a repository read that refuses, names another repository or carries no numeric id is FAILED naming its status alone, and one that never reached the platform is FAILED as unreached — no second page, nothing sealed, the answer's message printed nowhere", [idUnread, [idThrown.exit, idThrown.rows.map((x) => [x.status, x.result]), idThrown.annotations.length]], [[[EXIT_ACTION_FAILED, [PERM, pageKey('triage'), pageKey('draft'), REPO_READ], 0, `FAILED: ${advisoryListRepoIdUnreadText(403)}`], [EXIT_ACTION_FAILED, [PERM, pageKey('triage'), pageKey('draft'), REPO_READ], 0, `FAILED: ${advisoryListRepoIdUnreadText(200)}`], [EXIT_ACTION_FAILED, [PERM, pageKey('triage'), pageKey('draft'), REPO_READ], 0, `FAILED: ${advisoryListRepoIdUnreadText(200)}`]], [EXIT_ACTION_FAILED, [[ADVISORY_READ_UNREACHED_STATUS, `FAILED: ${ADVISORY_LIST_UNREACHED}`]], 0]]);
      t("…the paged walk on the /repos/ spelling never reads the repository: the id is read only for a link that names the collection by one", [paged.seen.some((s) => s.call === REPO_READ), real.seen.filter((s) => s.call === REPO_READ).length], [false, 1]);
      const twice = await listRun([list()], { ...allowed, ...empty, [pageKey('draft')]: pageOf(items(10, 100, 'draft'), nextLink('draft', CURSOR)), [pageKey('draft', CURSOR)]: pageOf(items(109, 5, 'draft')) });
      t('⛔ an advisory listed twice across the pages is FAILED — the walk is not one listing — nothing sealed, no part', [twice.exit, twice.annotations.length, twice.rows[0]?.result], [EXIT_ACTION_FAILED, 0, `FAILED: ${ADVISORY_LIST_REPEATED}`]);
      const huge = await listRun([list()], { ...allowed, ...empty, [pageKey('triage')]: pageOf(items(10, 100, 'triage'), nextLink('triage', 'AAAA')), [pageKey('triage', 'AAAA')]: pageOf(items(110, 100, 'triage'), nextLink('triage', 'BBBB')), [pageKey('triage', 'BBBB')]: pageOf(items(210, 50, 'triage')) });
      t("⛔ a listing over the channel's cap (250 advisories) is FAILED with the cap sentence alone — every page read, nothing sealed, no part, ⛔ never a cut list", [huge.exit, huge.seen.length, huge.annotations.length, notices(huge).length, huge.rows[0]?.result], [EXIT_ACTION_FAILED, 6, 0, 0, `FAILED: ${ADVISORY_LIST_OVER_CAP}`]);
      // ⛔ A page's fences, and a GET that never reached the platform.
      const forbidden = await listRun([list()], { ...allowed, ...empty, [pageKey('triage')]: { status: 403, json: { message: 'Resource not accessible by integration', documentation_url: MARKER } } });
      const stranger = await listRun([list()], { ...allowed, ...empty, [pageKey('draft')]: pageOf([item(1, 'draft'), item(2, 'published')]) });
      const notList = await listRun([list()], { ...allowed, ...empty, [pageKey('closed')]: pageOf({ message: MARKER }) });
      t('⛔ fence page: a 403 (the platform\'s known message and the read remedy, no further page), an advisory in another state, and an answer that is no list — each FAILED, naming the status alone, nothing sealed, no part', [[forbidden, stranger, notList].map((r) => [r.exit, r.annotations.length, r.rows[0]?.status]), forbidden.seen.length, forbidden.rows[0]?.result, stranger.rows[0]?.result, notList.rows[0]?.result], [[[EXIT_ACTION_FAILED, 0, 403], [EXIT_ACTION_FAILED, 0, 200], [EXIT_ACTION_FAILED, 0, 200]], 2, `FAILED: REFUSED at the relay's fence on the listing, nothing sealed or emitted — a page of the listing answered HTTP 403 (the platform: Resource not accessible by integration); ${ADVISORY_LIST_ACCESS_REMEDY}`, "FAILED: REFUSED at the relay's fence on the listing, nothing sealed or emitted — a page of the listing lists an item that is not an advisory in the state the page asked for", "FAILED: REFUSED at the relay's fence on the listing, nothing sealed or emitted — a page of the listing answered HTTP 200 with no list"]);
      const unreached = await listRun([list()], { ...allowed, ...empty, [pageKey('draft')]: { throws: `fetch failed for ${advisoryListPagePath(REPO, 'draft', CURSOR)} holding ${MARKER}` } });
      const unreachedText = [...unreached.logs, unreached.summary ?? '', JSON.stringify(unreached.rows)].join('\n');
      t("⛔ a page that never reached the platform is FAILED saying so — status `not reached`, no grant remedy, nothing sealed, and the exception's message (its path, its cursor, the marker) printed nowhere", [unreached.exit, unreached.rows.map((x) => [x.status, x.result]), unreached.annotations.length, unreachedText.includes('fetch failed'), unreachedText.includes(ADVISORY_LIST_ACCESS_REMEDY)], [EXIT_ACTION_FAILED, [[ADVISORY_READ_UNREACHED_STATUS, `FAILED: ${ADVISORY_LIST_UNREACHED}`]], 0, false, false]);
      // ⛔ The row's gate: judged before the first GET.
      const gates = [];
      for (const senderGate of ['anyone', 'collaborator', 'toString', '']) {
        const r = await listRun([list()], { ...allowed, ...empty }, { advisoryList: { senderGate } });
        gates.push([r.exit, r.seen.map((s) => s.call), r.annotations.length, r.rows[0]?.result]);
      }
      t('⛔ any gate but target-write is refused BEFORE the first GET — a made-up one, the retired collaborator, a prototype key, empty: the permission read alone, nothing sealed, no part', gates, gates.map(() => [EXIT_ACTION_FAILED, [PERM], 0, `FAILED: ${ADVISORY_LIST_SENDER_REFUSED}`]));
      const PERM_B = `GET /repos/${REPO}/collaborators/os-dev-b/permission`;
      const triageB = await listRun([list()], { [PERM_B]: { status: 200, json: { permission: 'read', role_name: 'triage', user: { login: 'os-dev-b' } } }, ...empty }, { sender: 'os-dev-b' });
      t("⛔ …and the stroke's own gate first: a sender with triage on the target is refused before any listing GET — exit 4, no row, no part", [triageB.exit, triageB.seen.map((s) => s.call), triageB.rows.length, (triageB.annotations ?? []).length], [EXIT_SENDER_REFUSED, [PERM_B], 0, 0]);
      // ⛔ A failed seal.
      const seals = [];
      for (const seal of [() => { throw new Error(`seal blew up holding ${MARKER}`); }, ({ plaintext }) => plaintext, () => 'A'.repeat(4000), () => 'A'.repeat(40_001)]) {
        const r = await listRun([list()], served, { advisoryList: { seal } });
        seals.push([r.exit, r.annotations.length, notices(r).length, r.rows[0]?.result]);
      }
      t("⛔ a seal that throws, hands back the plaintext, or returns ciphertext of any length but the channel's is FAILED with the one fixed sentence — no part, no notice, the exception's message printed nowhere", seals, seals.map(() => [EXIT_ACTION_FAILED, 0, 0, `FAILED: ${ADVISORY_READ_SEAL_FAILED}`]));
      // ⛔ Refused before any request.
      const gated = [];
      for (const actions of [[list({ state: 'published' })], [list({ ghsa_id: idOf(1) })], [list({ after: CURSOR })], [list({ public_key: MARKER })], [list(), { op: 'comment', issue: 1, body: 'x' }], [list(), list({ public_key: pair().spki })], [{ op: 'advisory_list' }]]) {
        const r = await listRun(actions, served);
        gated.push([r.exit, r.seen.length]);
      }
      t('⛔ refused before ANY request, the sender gate included: a state, an advisory id, a cursor, a key that is prose, a listing beside a comment, two listings, and a listing with no key — exit 2', gated, gated.map(() => [EXIT_REFUSED, 0]));
      // ⛔ The sweep: every run above, every channel this file emits on.
      const emitted = swept.map(({ r, paceLines }) => [...(r.logs ?? []), ...(r.lines ?? []), r.summary ?? '', JSON.stringify(r.rows ?? []), ...(r.annotations ?? []).map((n) => relayAdvisoryReadAnnotationMessage(n)), ...paceLines].join('\n'));
      const ids = Array.from({ length: 400 }, (_, k) => idOf(k));
      const leaks = emitted.map((text, i) => (text.includes('ADVISORY MARKER') || ids.some((id) => text.includes(id)) || text.includes(CURSOR) || text.includes(encodeURIComponent(CURSOR)) ? i : null)).filter((i) => i !== null);
      t("⛔ THE MARKER TEST: across every run of this battery — landed, paged, exact, short-with-next, any-case relation, field-fenced, null-dated, empty and large, capped, off-link with its shape, the real numeric shape, another id, an unread or unreached repository id, repeated, over-cap, fenced, unreached, gated, unsealed, refused — the marker, every listed advisory's id and the cursor reach NO log line, row, step summary, annotation or pace-log line", [swept.length, leaks], [46, []], leaks.map((i) => emitted[i].split('\n').find((l) => l.includes('ADVISORY MARKER') || ids.some((id) => l.includes(id)) || l.includes(CURSOR))).join(' | '));
      t('…positive control: the answers served carried the marker, the ids and the cursor, the cursor reached the platform on the second page — where it belongs — and the generic row printer, given a served item, WOULD print the marker and its id', [JSON.stringify(served).includes('ADVISORY MARKER') && JSON.stringify(served).includes(idOf(1)), paged.seen.some((s) => s.call.includes(encodeURIComponent(CURSOR))), resultOf({}, item(1, 'draft')).includes('ADVISORY MARKER') && resultOf({}, item(1, 'draft')).includes(idOf(1))], [true, true, true]);
    }

    // ── dependabot_list ────────────────────────────────────────────────────
    battery("dependabot_list: the row's gate before any request, then ONE walk of the open alerts on the platform's own cursor, nothing written; a short page or a full one with no next link ends the walk; a refused, unreached or off-shape page, a next link off this API's alerts collection, a repeated alert, the page cap and the channel's cap each FAILED with nothing emitted; each alert projected to ten fields, the JSON padded and sealed to the seat's key as exactly ten notice parts the reader parses back and opens; ⛔ the marker, every alert number, package, manifest path and GHSA id, the cursor and the count reach no log line, row, step summary, annotation or pace line, and the row reads the same whatever the count");
    {
      const { generateKeyPairSync } = await import('node:crypto');
      // Spaces and punctuation: prose, never a number's, a package's or a cursor's shape.
      const MARKER = 'DEPENDABOT MARKER: how the alert was dismissed, never to be logged';
      const CURSOR = 'Y3Vyc29yOnYyOpK0+Zm9v/YmFy==';
      const API = 'https://api.test';
      const CALL = dependabotListCall(REPO);
      const pair = () => {
        const k = generateKeyPairSync('x25519');
        return { privateKey: k.privateKey, spki: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
      };
      const SEAT = pair();
      const dl = (extra = {}) => ({ op: 'dependabot_list', public_key: SEAT.spki, ...extra });
      const pageKey = (after = null) => `GET ${dependabotListPagePath(REPO, after)}`;
      const REPO_ID_NUMBER = 4242;
      const REPO_READ = `GET /repos/${REPO}`;
      const ownRepo = { [REPO_READ]: { status: 200, json: { id: REPO_ID_NUMBER, full_name: REPO, description: MARKER } } };
      // Made-up alerts: an eight-digit number no other line carries, a package and manifest path of their own, a made-up GHSA id.
      const numberOf = (k) => 91370000 + k;
      const packageOf = (k) => `dep-marker-pkg-${k}`;
      const manifestOf = (k) => `apps/dep-marker-app-${k}/package.json`;
      const idOf = (k) => `GHSA-${k.toString(36).padStart(4, '0')}-2345-wxyz`;
      const alert = (k, extra = {}) => ({
        number: numberOf(k), state: 'open', url: `${API}/repos/${REPO}/dependabot/alerts/${numberOf(k)}`, html_url: `https://github.test/${REPO}/security/dependabot/${numberOf(k)}#${MARKER}`,
        dependency: { package: { ecosystem: 'npm', name: packageOf(k) }, manifest_path: manifestOf(k), scope: 'runtime' },
        security_advisory: { ghsa_id: idOf(k), cve_id: MARKER, summary: `${MARKER} — the summary`, description: `${MARKER} — the description`, severity: 'high', references: [{ url: MARKER }] },
        security_vulnerability: { package: { ecosystem: 'npm', name: packageOf(k) }, severity: 'high', vulnerable_version_range: '< 9.9.9', first_patched_version: { identifier: '9.9.9' } },
        created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z', dismissed_by: null, dismissed_reason: null, dismissed_comment: MARKER, auto_dismissed_at: null,
        ...extra,
      });
      const alerts = (from, n) => Array.from({ length: n }, (_, j) => alert(from + j));
      const pageOf = (json, link = null) => ({ status: 200, json, ...(link ? { headers: { link } } : {}) });
      const nextLink = (after) => `<${API}/repos/${REPO}/dependabot/alerts?state=open&per_page=100&after=${encodeURIComponent(after)}>; rel="next"`;
      const realLink = (after, id = String(REPO_ID_NUMBER)) => `<${API}/repositories/${id}/dependabot/alerts?per_page=100&state=open&after=${encodeURIComponent(after)}&page=2>; rel="next"`;
      const sealedOf = (r) => (r.annotations ?? []).filter((n) => n.op === 'dependabot_list').sort((a, b) => a.part - b.part).map((n) => n.sealed).join('');
      const opens = (r, { key = SEAT.privateKey, aad = advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'dependabot_list' }) } = {}) => {
        try {
          return openAdvisoryRead({ sealed: sealedOf(r), privateKey: key, aad });
        } catch (e) {
          return `refused: ${e.message}`;
        }
      };
      const countOf = (r) => {
        try {
          return JSON.parse(opens(r)).count;
        } catch {
          return null;
        }
      };
      const notices = (r) => r.logs.filter((l) => l.startsWith('::notice '));
      const queried = (answers, seen) => {
        const served = new Map();
        return async (url, init) => {
          const u = new URL(url);
          const call = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`;
          seen.push({ call, body: init?.body ? JSON.parse(init.body) : null, auth: init?.headers?.authorization ?? '' });
          const declared = answers[call];
          const nth = served.get(call) ?? 0;
          served.set(call, nth + 1);
          const a = (Array.isArray(declared) ? declared[Math.min(nth, declared.length - 1)] : declared) ?? { status: 404, json: { message: 'Not Found' } };
          if (a.throws) throw new Error(a.throws);
          return { status: a.status, headers: new Headers({ 'x-ratelimit-remaining': '4999', ...(a.headers ?? {}) }), json: async () => a.json };
        };
      };
      const swept = [];
      const dlRun = async (actions, answers, { sender = 'os-support-ai', ...extra } = {}) => {
        const seen = [];
        const logs = [];
        const paceLines = [];
        const file = join(dir, `pace-dependabot-${paceCase++}.jsonl`);
        const r = await executeFleetWrite({ payload: base(actions), sender, token: TOKEN, api: API }, { fetch: queried(answers, seen), pace: { ...paceFor(file), log: (l) => paceLines.push(l) }, log: (l) => logs.push(l), ...extra });
        const out = { ...r, seen, logs };
        swept.push({ r: out, paceLines });
        return out;
      };
      // ⭐ Landed: one walk, one short page.
      const served = { ...allowed, [pageKey()]: pageOf(alerts(1, 4)) };
      const landed = await dlRun([dl()], served);
      t("⭐ a listing is the sender gate, then ONE GET of the open alerts under the App token — ZERO writes, exit 0; its row prints the call with the state, status 200 and the one fixed landed sentence", [landed.exit, landed.seen.map((x) => x.call), landed.seen.every((x) => x.auth === `Bearer ${TOKEN}`), writes(landed.seen).length, landed.rows.map((x) => [x.op, x.call, x.status, x.result])], [EXIT_OK, [PERM, pageKey()], true, 0, [['dependabot_list', CALL, 200, DEPENDABOT_LIST_LANDED]]]);
      const opened = opens(landed);
      const openedJson = (() => {
        try {
          return JSON.parse(opened);
        } catch {
          return null;
        }
      })();
      t("⭐ the seat's key opens the parts to the padded listing, exactly the channel's size: the count beside every alert in walk order, each exactly the ten fields as the platform answered them, the patched version as its identifier — and the marker NOWHERE in it; the display alone trims the pad", [Buffer.byteLength(opened, 'utf8'), openedJson?.count, openedJson?.alerts?.map((a) => Object.keys(a).join(',')), openedJson?.alerts?.[0], opened.includes('DEPENDABOT MARKER'), JSON.stringify(openedJson) === advisoryListDisplay(opened)], [DEPENDABOT_LIST_PADDED_BYTES, 4, Array.from({ length: 4 }, () => DEPENDABOT_LIST_FIELDS.join(',')), { number: numberOf(1), state: 'open', severity: 'high', ecosystem: 'npm', package: packageOf(1), manifest_path: manifestOf(1), scope: 'runtime', vulnerable_version_range: '< 9.9.9', first_patched_version: '9.9.9', ghsa_id: idOf(1) }, false, true]);
      const parsedBack = notices(landed).map((l) => parseRelayAdvisoryReadAnnotation(l.slice(l.indexOf('::', 2) + 2)));
      t("the parts are exactly ten notice commands titled `fleet-write dependabot_list`, each 4,000 characters, numbered 1..10 of 10, read back exactly by the reader's own parser", [notices(landed).length, [...new Set(notices(landed).map((l) => l.slice(0, l.indexOf('::', 2) + 2)))], landed.annotations.map((n) => n.sealed.length), landed.annotations.map((n) => `${n.part}/${n.of}`), parsedBack], [ADVISORY_READ_MAX_PARTS, ['::notice title=fleet-write dependabot_list::'], Array.from({ length: 10 }, () => 4000), Array.from({ length: 10 }, (_, k) => `${k + 1}/10`), landed.annotations]);
      t("⛔ it opens for the seat's key and THIS listing alone: another key pair, another action index, and the advisory listing's associated data are each refused", [opens(landed, { key: pair().privateKey }), opens(landed, { aad: advisorySealAad({ requestId: 'fw-test-1', action: 2, op: 'dependabot_list' }) }), opens(landed, { aad: advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_list' }) })].map((x) => x.startsWith('refused: ')), [true, true, true]);
      // The walk on the platform's cursor.
      const paged = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf(alerts(10, 100), nextLink(CURSOR)), [pageKey(CURSOR)]: pageOf(alerts(110, 5)) });
      t("⭐ a full page whose Link names this collection's next page is followed on its cursor alone, re-spelled on the relay's own path — and the walk ends on the short page: 105 listed, the repository never read", [paged.exit, paged.seen.map((x) => x.call), countOf(paged)], [EXIT_OK, [PERM, pageKey(), pageKey(CURSOR)], 105]);
      const exact = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf(alerts(10, 100)) });
      t('a full page whose Link names no next page ends the walk too: 100 listed, no second GET', [exact.exit, exact.seen.map((x) => x.call), countOf(exact)], [EXIT_OK, [PERM, pageKey()], 100]);
      const real = await dlRun([dl()], { ...allowed, ...ownRepo, [pageKey()]: pageOf(alerts(10, 100), realLink(CURSOR)), [pageKey(CURSOR)]: pageOf(alerts(110, 7)) });
      t("⭐ the numeric next-link shape is followed once the repository's own id, read ONCE, equals the link's: a second page on the relay's own path, 107 listed, zero writes", [real.exit, real.seen.map((x) => x.call), countOf(real), writes(real.seen).length], [EXIT_OK, [PERM, pageKey(), REPO_READ, pageKey(CURSOR)], 107, 0]);
      const shortNext = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf(alerts(10, 5), nextLink(CURSOR)), [pageKey(CURSOR)]: pageOf(alerts(15, 5)) });
      t('⛔ a SHORT page whose Link still names a next page is FAILED — no second page asked, nothing sealed, no part', [shortNext.exit, shortNext.seen.map((x) => x.call), shortNext.annotations.length, notices(shortNext).length, shortNext.rows[0]?.result], [EXIT_ACTION_FAILED, [PERM, pageKey()], 0, 0, `FAILED: ${DEPENDABOT_LIST_SHORT_PAGE_NEXT}`]);
      // ⭐ One sealed size whatever the count — the row and the log read the same.
      const none = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf([]) });
      const unnoticed = (r) => [...r.logs.filter((l) => !l.startsWith('::notice ')), JSON.stringify(r.rows), r.summary].join('\n');
      t("⭐ zero, four and 105 alerts seal to ONE length in ten parts each — and every line, row and summary but the ciphertext is byte-identical across the three: nothing on the run says how many", [[none, landed, paged].map((r) => [r.exit, sealedOf(r).length, r.annotations.length, countOf(r)]), unnoticed(none) === unnoticed(landed) && unnoticed(none) === unnoticed(paged)], [[[EXIT_OK, 40000, 10, 0], [EXIT_OK, 40000, 10, 4], [EXIT_OK, 40000, 10, 105]], true]);
      // ⛔ The page cap, the cursor's fences, a repeated alert, the channel's cap.
      const capped = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf(alerts(10, 100), nextLink('AAAA')), [pageKey('AAAA')]: pageOf(alerts(110, 100), nextLink('BBBB')), [pageKey('BBBB')]: pageOf(alerts(210, 100), nextLink('CCCC')), [pageKey('CCCC')]: pageOf(alerts(310, 1)) });
      t('⛔ a walk still pending after its 3-page cap is FAILED — exactly 3 pages read, nothing sealed, no part — never a truncated listing', [capped.exit, capped.seen.filter((x) => x.call.includes('/dependabot/alerts')).length, capped.annotations.length, notices(capped).length, capped.rows[0]?.result], [EXIT_ACTION_FAILED, DEPENDABOT_LIST_PAGE_CAP, 0, 0, `FAILED: ${DEPENDABOT_LIST_CAP_HIT}`]);
      const offLinks = [`<https://evil.test/repos/${REPO}/dependabot/alerts?state=open&per_page=100&after=${encodeURIComponent(CURSOR)}>; rel="next"`, realLink(CURSOR, '4243'), nextLink(CURSOR).replace('state=open', 'state=dismissed'), nextLink(`${CURSOR} ${MARKER}`), nextLink(CURSOR).replace('/dependabot/alerts?', `/dependabot/alerts/${numberOf(1)}?`)];
      const off = [];
      for (const link of offLinks) {
        const r = await dlRun([dl()], { ...allowed, ...ownRepo, [pageKey()]: pageOf(alerts(10, 100), link) });
        off.push([r.exit, r.seen.filter((x) => x.call.includes('/dependabot/alerts')).length, r.annotations.length, r.rows[0]?.result?.startsWith(`FAILED: ${DEPENDABOT_LIST_CURSOR_REFUSED}; link shape: 1 rel="next" link(s); `)]);
      }
      t("⛔ a next link off this API's alerts collection — another host, another repository's numeric id, another state, a cursor outside its shape, one alert's path — is FAILED with the one sentence and the link's shape: no second page asked, nothing sealed, no part", off, offLinks.map(() => [EXIT_ACTION_FAILED, 1, 0, true]));
      const twice = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf(alerts(10, 100), nextLink(CURSOR)), [pageKey(CURSOR)]: pageOf(alerts(109, 5)) });
      t('⛔ an alert listed twice across the pages is FAILED — the walk is not one listing — nothing sealed, no part', [twice.exit, twice.annotations.length, twice.rows[0]?.result], [EXIT_ACTION_FAILED, 0, `FAILED: ${DEPENDABOT_LIST_REPEATED}`]);
      const longAlert = (k) => alert(k, { dependency: { package: { ecosystem: 'npm', name: `${packageOf(k)}-${'p'.repeat(200)}` }, manifest_path: `${manifestOf(k)}/${'m'.repeat(300)}`, scope: 'development' } });
      const huge = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf(Array.from({ length: 100 }, (_, j) => longAlert(10 + j)), nextLink('AAAA')), [pageKey('AAAA')]: pageOf(Array.from({ length: 5 }, (_, j) => longAlert(110 + j))) });
      t("⛔ a listing over the channel's cap (105 alerts carrying long package names and manifest paths) is FAILED with the cap sentence alone — every page read, nothing sealed, no part, ⛔ never a cut list", [huge.exit, huge.seen.length, huge.annotations.length, notices(huge).length, huge.rows[0]?.result], [EXIT_ACTION_FAILED, 3, 0, 0, `FAILED: ${DEPENDABOT_LIST_OVER_CAP}`]);
      // ⛔ A page's fences, and a GET that never reached the platform.
      const forbidden = await dlRun([dl()], { ...allowed, [pageKey()]: { status: 403, json: { message: 'Resource not accessible by integration', documentation_url: MARKER } } });
      const dismissed = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf([alert(1), alert(2, { state: 'dismissed' })]) });
      const offField = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf([alert(1), alert(2, { security_vulnerability: { ...alert(2).security_vulnerability, severity: MARKER, vulnerable_version_range: null } })]) });
      t("⛔ fence page: a 403 (the platform's known message and the grant remedy, no further page), a dismissed alert, and a field off its shape — each FAILED, naming the status or the field alone, nothing sealed, no part", [[forbidden, dismissed, offField].map((r) => [r.exit, r.annotations.length, r.rows[0]?.status]), forbidden.seen.length, forbidden.rows[0]?.result, dismissed.rows[0]?.result, offField.rows[0]?.result], [[[EXIT_ACTION_FAILED, 0, 403], [EXIT_ACTION_FAILED, 0, 200], [EXIT_ACTION_FAILED, 0, 200]], 2, `FAILED: REFUSED at the relay's fence on the listing, nothing sealed or emitted — a page of the listing answered HTTP 403 (the platform: Resource not accessible by integration); ${DEPENDABOT_LIST_ACCESS_REMEDY}`, "FAILED: REFUSED at the relay's fence on the listing, nothing sealed or emitted — a page of the listing lists an item that is not an alert in the state the page asked for", "FAILED: REFUSED at the relay's fence on the listing, nothing sealed or emitted — a page of the listing lists an alert whose severity and vulnerable_version_range are not of the fields' declared shapes"]);
      const unreached = await dlRun([dl()], { ...allowed, [pageKey()]: { throws: `fetch failed for ${dependabotListPagePath(REPO, CURSOR)} holding ${MARKER}` } });
      const unreachedText = [...unreached.logs, unreached.summary ?? '', JSON.stringify(unreached.rows)].join('\n');
      t("⛔ a page that never reached the platform is FAILED saying so — status `not reached`, no grant remedy, nothing sealed, and the exception's message printed nowhere", [unreached.exit, unreached.rows.map((x) => [x.status, x.result]), unreached.annotations.length, unreachedText.includes('fetch failed'), unreachedText.includes(DEPENDABOT_LIST_ACCESS_REMEDY)], [EXIT_ACTION_FAILED, [[ADVISORY_READ_UNREACHED_STATUS, `FAILED: ${DEPENDABOT_LIST_UNREACHED}`]], 0, false, false]);
      // ⛔ The row's gate: judged before the first GET; and the stroke's own gate first.
      const gates = [];
      for (const senderGate of ['anyone', 'collaborator', 'toString', '']) {
        const r = await dlRun([dl()], { ...allowed, [pageKey()]: pageOf(alerts(1, 2)) }, { dependabotList: { senderGate } });
        gates.push([r.exit, r.seen.map((x) => x.call), r.annotations.length, r.rows[0]?.result]);
      }
      t('⛔ any gate but target-write is refused BEFORE the first GET — a made-up one, the retired collaborator, a prototype key, empty: the permission read alone, nothing sealed, no part', gates, gates.map(() => [EXIT_ACTION_FAILED, [PERM], 0, `FAILED: ${DEPENDABOT_LIST_SENDER_REFUSED}`]));
      const PERM_B = `GET /repos/${REPO}/collaborators/os-dev-b/permission`;
      const triageB = await dlRun([dl()], { [PERM_B]: { status: 200, json: { permission: 'read', role_name: 'triage', user: { login: 'os-dev-b' } } }, [pageKey()]: pageOf(alerts(1, 2)) }, { sender: 'os-dev-b' });
      t("⛔ …and the stroke's own gate first: a sender with triage on the target is refused before any listing GET — exit 4, no row, no part", [triageB.exit, triageB.seen.map((x) => x.call), triageB.rows.length, (triageB.annotations ?? []).length], [EXIT_SENDER_REFUSED, [PERM_B], 0, 0]);
      // ⛔ A failed seal.
      const seals = [];
      for (const seal of [() => { throw new Error(`seal blew up holding ${MARKER}`); }, ({ plaintext }) => plaintext, () => 'A'.repeat(4000), () => 'A'.repeat(40_001)]) {
        const r = await dlRun([dl()], served, { dependabotList: { seal } });
        seals.push([r.exit, r.annotations.length, notices(r).length, r.rows[0]?.result]);
      }
      t("⛔ a seal that throws, hands back the plaintext, or returns ciphertext of any length but the channel's is FAILED with the one fixed sentence — no part, no notice", seals, seals.map(() => [EXIT_ACTION_FAILED, 0, 0, `FAILED: ${ADVISORY_READ_SEAL_FAILED}`]));
      // ⛔ Refused before any request.
      const gated = [];
      for (const actions of [[dl({ state: 'dismissed' })], [dl({ after: CURSOR })], [dl({ public_key: MARKER })], [dl(), { op: 'comment', issue: 1, body: 'x' }], [dl(), dl({ public_key: pair().spki })], [dl(), { op: 'advisory_list', public_key: SEAT.spki }], [{ op: 'dependabot_list' }]]) {
        const r = await dlRun(actions, served);
        gated.push([r.exit, r.seen.length]);
      }
      t('⛔ refused before ANY request, the sender gate included: a state, a cursor, a key that is prose, a listing beside a comment, two listings, one beside the advisory listing, and a listing with no key — exit 2', gated, gated.map(() => [EXIT_REFUSED, 0]));
      // ⛔ The sweep: every run above, every channel this file emits on.
      const emitted = swept.map(({ r, paceLines }) => [...(r.logs ?? []), ...(r.lines ?? []), r.summary ?? '', JSON.stringify(r.rows ?? []), ...(r.annotations ?? []).map((n) => relayAdvisoryReadAnnotationMessage(n)), ...paceLines].join('\n'));
      const values = Array.from({ length: 420 }, (_, k) => [String(numberOf(k)), packageOf(k), manifestOf(k), idOf(k)]).flat();
      const leakOf = (text) => text.includes('DEPENDABOT MARKER') || text.includes('dep-marker-') || text.includes(CURSOR) || text.includes(encodeURIComponent(CURSOR)) || text.includes('9.9.9') || values.some((v) => text.includes(v));
      const leaks = emitted.map((text, i) => (leakOf(text) ? i : null)).filter((i) => i !== null);
      t("⛔ THE MARKER TEST — no alert field reaches any log line: across every run of this battery — landed, paged, exact, numeric, short-with-next, empty, capped, off-link, repeated, over-cap, fenced, unreached, gated, unsealed, refused — the marker, every alert's number, package, manifest path, GHSA id and patched version, and the cursor reach NO log line, row, step summary, annotation or pace-log line", [swept.length, leaks], [34, []], leaks.map((i) => emitted[i].split('\n').find((l) => leakOf(l))).join(' | '));
      t('…positive control: the answers served carried the marker and every field, the cursor reached the platform on the second page — where it belongs — and the generic row printer, given a served alert, WOULD print the marker and its package', [JSON.stringify(served).includes('DEPENDABOT MARKER') && JSON.stringify(served).includes(packageOf(1)) && JSON.stringify(served).includes(String(numberOf(1))), paged.seen.some((x) => x.call.includes(encodeURIComponent(CURSOR))), resultOf({}, alert(1)).includes('DEPENDABOT MARKER') || resultOf({}, alert(1)).includes(String(numberOf(1)))], [true, true, true]);
    }

    // ── advisory_note ───────────────────────────────────────────────────────
    battery("advisory_note: the relay's key judged against the committed half before any request; the advisory's GET and its fences, the open, the section judged again and the mask (sparing the note's own notice), a second GET immediately before ONE PATCH of { description } — the text read, byte for byte, the separator and the section — then that PATCH's answer and a GET after it read back byte for byte; a key, fence, open, section, race, cap, refusal or read-back failure each FAILED with no write or no second one, and no byte of the note, the description or the key on any line, row, summary, annotation, pace line or real process's output");
    {
      const { generateKeyPairSync } = await import('node:crypto');
      // Made-up ids: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      const OTHER = 'GHSA-wxyz-2345-abcd';
      // Spaces and punctuation: prose, never an id's, a state's or a login's shape.
      const MARKER = 'NOTE MARKER: the private analysis, never to be logged';
      const FINDER = 'FINDER MARKER: the reporter text, never to be logged';
      const ADV = `/repos/${REPO}/security-advisories/${GHSA}`;
      const A_GET = `GET ${ADV}`;
      const A_PATCH = `PATCH ${ADV}`;
      const pair = () => {
        const k = generateKeyPairSync('x25519');
        return { text: k.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), spki: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
      };
      // A synthetic relay pair, made here and injected: ⛔ never the committed half, whose private half the secret alone holds.
      const RELAY = pair();
      const SECTION = `domain:security#2 · os-dev-a · session_01ABCDEFGHJKMNPQRSTVWXYZ\n2026-11-12T04:00:00Z\n\n${MARKER}\nline two — 漢字 and 🎉, a quote " and a backslash \\`;
      const DIGEST_KEY = Buffer.alloc(32, 5);
      const seal = (section = SECTION, { requestId = 'fw-test-1', action = 1, ghsaId = GHSA, publicKey = RELAY.spki } = {}) =>
        sealAdvisoryNote({ section, digestKey: Buffer.from(DIGEST_KEY), publicKey, aad: advisorySealAad({ requestId, action, op: 'advisory_note', ghsaId }) });
      const note = (extra = {}) => ({ op: 'advisory_note', ghsa_id: GHSA, sealed_note: seal(), ...extra });
      const EXISTING = `${FINDER}\nthe finder's second line`;
      const SENT = advisoryNoteDescription(EXISTING, SECTION);
      const bytes = (s) => Buffer.byteLength(s, 'utf8');
      const advisory = (extra = {}, status = 200) => ({ status, json: { ghsa_id: GHSA, state: 'draft', summary: FINDER, description: EXISTING, ...extra } });
      const notices = (r) => r.logs.filter((l) => l.startsWith('::notice '));
      const swept = [];
      const noteRun = async (actions, answers, { key = RELAY.text, relayPublicKey = RELAY.spki, ...extra } = {}) => {
        const paceLines = [];
        const masked = [];
        const file = join(dir, `pace-note-${paceCase++}.jsonl`);
        const r = await run(base(actions), answers, { file, pace: { ...paceFor(file), log: (l) => paceLines.push(l) }, advisoryNoteKey: key, advisoryNote: { relayPublicKey }, mask: (v) => masked.push(v), ...extra });
        swept.push({ r, paceLines, answers });
        return { ...r, masked };
      };
      const lands = (description = EXISTING, sent = advisoryNoteDescription(description ?? '', SECTION)) => ({ ...allowed, [A_GET]: [advisory({ description }), advisory({ description }), advisory({ description: sent })], [A_PATCH]: advisory({ description: sent }) });
      const failed = (r) => [r.exit, r.rows.length, r.rows[0]?.status, r.annotations?.length ?? 0, notices(r).length];
      // ⭐ Landed.
      const landed = await noteRun([note()], lands());
      const patch = landed.seen.find((s) => s.call === A_PATCH);
      t('⭐ a note is the sender gate, the advisory\'s GET, a second GET, ONE PATCH and a GET after it, under the App token — exit 0, one write', [landed.exit, landed.seen.map((s) => s.call), landed.seen.every((s) => s.auth === `Bearer ${TOKEN}`), writes(landed.seen).length], [EXIT_OK, [PERM, A_GET, A_GET, A_PATCH, A_GET], true, 1]);
      t('⭐ APPEND ONLY: the PATCH carries { description } and nothing else — the text read, BYTE FOR BYTE, then the separator and the section as the seat sealed it (CJK, an emoji, a quote and a backslash among them)', [Object.keys(patch?.body ?? {}), Buffer.compare(Buffer.from(patch?.body?.description ?? '', 'utf8'), Buffer.from(`${EXISTING}${ADVISORY_NOTE_SEPARATOR}${SECTION}`, 'utf8')), patch?.body?.description?.startsWith(EXISTING)], [['description'], 0, true]);
      const digest = advisoryNoteDigest({ digestKey: DIGEST_KEY, section: SECTION });
      t('⭐ its row: the PATCH call, its status and the landed text — the id, the state, three byte counts and the keyed digest under the seat\'s digest key', landed.rows, [{ action: 1, op: 'advisory_note', call: A_PATCH, status: 200, result: advisoryNoteLandedText({ ghsaId: GHSA, state: 'draft', existingBytes: bytes(EXISTING), sectionBytes: bytes(SECTION), storedBytes: bytes(SENT), digest }) }]);
      const parsedBack = notices(landed).map((l) => parseRelayAdvisoryNoteAnnotation(l.slice(l.indexOf('::', 2) + 2)));
      t("⭐ ONE notice titled `fleet-write advisory_note`, the seat's parser reading back the action, the section's byte count and the keyed digest — what the seat confirms against its own", [notices(landed).map((l) => l.slice(0, l.indexOf('::', 2) + 2)), landed.annotations, parsedBack], [['::notice title=fleet-write advisory_note::'], [{ action: 1, op: 'advisory_note', noteBytes: bytes(SECTION), noteDigest: digest }], [{ action: 1, op: 'advisory_note', noteBytes: bytes(SECTION), noteDigest: digest }]]);
      t('the mask: every line of the opened section of six characters or more, trimmed, is handed to the runner\'s mask — the net behind the first — and the command escapes as the toolkit does', [landed.masked, maskCommand('50% off\r\nnext')], [SECTION.split('\n').map((l) => l.trim()).filter((l) => l.length >= ADVISORY_NOTE_MASK_MIN_CHARS), '::add-mask::50%25 off%0D%0Anext']);
      // A note whose own lines are words of its notice: masked, the runner would star the notice the seat parses.
      const NOTICE_WORDS = ['fleet-write advisory_note', 'op=advisory_note', 'action=1', 'note_bytes='];
      const WORDY = `${SECTION}\n${NOTICE_WORDS.join('\n')}`;
      const wordy = await noteRun([note({ sealed_note: seal(WORDY) })], lands(EXISTING, advisoryNoteDescription(EXISTING, WORDY)));
      const wordyLine = notices(wordy).find((l) => l.startsWith('::notice title=fleet-write advisory_note::')) ?? '';
      const starred = (line, values) => values.reduce((l, v) => l.split(v).join('***'), line);
      const parsedAs = (line) => parseRelayAdvisoryNoteAnnotation(line.slice(line.indexOf('::', 2) + 2));
      t("⛔ the mask spares the note's own notice: a note whose lines are words of its notice lands, those lines are not masked, and the notice with every registered mask applied as the runner would still parses to the action, count and digest — where masking every line (the positive control) leaves nothing the seat can read", [wordy.exit, NOTICE_WORDS.filter((w) => w.length >= ADVISORY_NOTE_MASK_MIN_CHARS).some((w) => wordy.masked.includes(w)), wordy.masked.includes(MARKER), parsedAs(starred(wordyLine, wordy.masked)), parsedAs(starred(wordyLine, WORDY.split('\n').map((l) => l.trim()).filter((l) => l.length >= ADVISORY_NOTE_MASK_MIN_CHARS)))], [EXIT_OK, false, true, wordy.annotations[0] ?? 'no notice', null]);
      t('…advisoryNoteMaskValues: each judged line of six characters or more, trimmed, once — none that occurs in the notice', [advisoryNoteMaskValues(`  ${MARKER}  \n${MARKER}\nshort\nop=advisory_note`, '::notice title=fleet-write advisory_note::fleet-write action=1 op=advisory_note'), advisoryNoteMaskValues('abcdef', '')], [[MARKER], ['abcdef']]);
      const empty = await noteRun([note()], lands(null));
      const emptyPatch = empty.seen.find((s) => s.call === A_PATCH);
      t('an advisory with no description takes the section alone — no separator in front of it — and lands from a 0-byte description', [empty.exit, emptyPatch?.body, empty.rows[0]?.result?.includes(`a ${bytes(SECTION)}-byte note to a 0-byte description`)], [EXIT_OK, { description: SECTION }, true]);
      // ⛔ The key, before any request after the sender gate.
      const keyRuns = [await noteRun([note()], lands(), { key: '' }), await noteRun([note()], lands(), { relayPublicKey: null }), await noteRun([note()], lands(), { key: pair().text }), await noteRun([note()], lands(), { key: `${MARKER} not a key` })];
      t('⛔ no secret, a null committed half, a pair made apart and prose for a key: each FAILED before the advisory is read — the sender gate alone, ZERO writes, nothing masked, no notice', keyRuns.map((r) => [...failed(r), r.seen.map((s) => s.call), r.masked.length, r.rows[0]?.result?.startsWith('FAILED: REFUSED before any request: ')]), keyRuns.map(() => [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM], 0, true]));
      t('…and the reasons name what is missing: the committed half not committed, the secret not set, the halves not one pair', [keyRuns[1].rows[0].result.includes('is not committed'), keyRuns[0].rows[0].result.includes(ADVISORY_NOTE_KEY_ENV), keyRuns[2].rows[0].result.includes('public half is not the committed ADVISORY_NOTE_RELAY_PUBLIC_KEY')], [true, true, true]);
      // ⛔ The fences, on the first read.
      const fenceRuns = [
        await noteRun([note()], { ...allowed, [A_GET]: advisory({ state: 'published' }) }),
        await noteRun([note()], { ...allowed, [A_GET]: advisory({ state: 'withdrawn' }) }),
        await noteRun([note()], { ...allowed, [A_GET]: advisory({ ghsa_id: OTHER }) }),
        await noteRun([note()], { ...allowed, [A_GET]: { status: 404, json: { message: MARKER } } }),
        await noteRun([note()], { ...allowed, [A_GET]: { status: 403, json: { message: 'Resource not accessible by integration' } } }),
        await noteRun([note()], { ...allowed, [A_GET]: advisory({ description: { text: FINDER } }) }),
        await noteRun([note()], { ...allowed, [A_GET]: { throws: `fetch failed for ${ADV} holding ${MARKER}` } }),
      ];
      t('⛔ the fences on the first read: published, withdrawn, another advisory, a 404, a 403 (the platform\'s listed message and the remedy named), a description that is not text, and a read that never reached the platform — each FAILED with ONE GET, ZERO writes, nothing opened or masked', fenceRuns.map((r) => [...failed(r), r.seen.map((s) => s.call), r.masked.length]), fenceRuns.map(() => [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM, A_GET], 0]));
      t('…each naming its fence: state for published and withdrawn, advisory for another, read for a refusal with the advisory remedy, description for an object, and the unreached read in its own fixed sentence', [fenceRuns[0].rows[0].result.includes('fence `state`'), fenceRuns[1].rows[0].result.includes('never published or withdrawn'), fenceRuns[2].rows[0].result.includes('fence `advisory`'), fenceRuns[4].rows[0].result.includes(ADVISORY_ACCESS_REMEDY), fenceRuns[5].rows[0].result.includes('fence `description`'), fenceRuns[6].rows[0].result === `FAILED: ${ADVISORY_NOTE_UNREACHED}`], [true, true, true, true, true, true]);
      t('…and triage and closed pass the state fence as draft does — each lands', [(await noteRun([note()], { ...lands(), [A_GET]: [advisory({ state: 'triage' }), advisory({ state: 'triage' }), advisory({ state: 'triage', description: SENT })] })).exit, (await noteRun([note()], { ...lands(), [A_GET]: [advisory({ state: 'closed' }), advisory({ state: 'closed' }), advisory({ state: 'closed', description: SENT })] })).exit], [EXIT_OK, EXIT_OK]);
      // ⛔ The open: another key, request, action or advisory.
      const opened = [];
      for (const sealed of [seal(SECTION, { publicKey: pair().spki }), seal(SECTION, { requestId: 'fw-test-2' }), seal(SECTION, { action: 2 }), seal(SECTION, { ghsaId: OTHER })]) opened.push(await noteRun([note({ sealed_note: sealed })], lands()));
      t("⛔ the open: a note sealed to another key, or for another request, action or advisory, is FAILED after the one read with the fixed sentence — ZERO writes, nothing masked", opened.map((r) => [...failed(r), r.seen.map((s) => s.call), r.masked.length, r.rows[0]?.result]), opened.map(() => [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM, A_GET], 0, `FAILED: FAILED, nothing sent: ${ADVISORY_NOTE_OPEN_FAILED}`]));
      // ⛔ The section, judged again after the open.
      const unsigned = await noteRun([note({ sealed_note: seal(`${MARKER}\nno signature line above`) })], lands());
      const unstamped = await noteRun([note({ sealed_note: seal(`domain:security#2 · os-dev-a · session_01ABCDEFGHJKMNPQRSTVWXYZ\n\n${MARKER}`) })], lands());
      const carriage = await noteRun([note({ sealed_note: seal(`${SECTION}\r\n${MARKER}`) })], lands());
      t("⛔ the section judged AGAIN after the open — the seat's check is never trusted alone: no signature line, no stamp, a carriage return — each FAILED with ZERO writes, and nothing of it handed to the runner's mask", [unsigned, unstamped, carriage].map((r) => [...failed(r), writes(r.seen).length, r.masked.length === 0, r.rows[0]?.result?.startsWith("FAILED: REFUSED after the open, nothing sent: the note is not a seat's section — ")]), [unsigned, unstamped, carriage].map(() => [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, 0, true, true]));
      // ⛔ The concurrency read.
      const raced = await noteRun([note()], { ...lands(), [A_GET]: [advisory(), advisory({ description: `${EXISTING} — edited between the reads` })] });
      const moved = await noteRun([note()], { ...lands(), [A_GET]: [advisory(), advisory({ state: 'published' })] });
      t('⛔ the second read, immediately before the PATCH: a description changed since the first, or a state moved to published, is FAILED with TWO GETs and ZERO writes — the race refused, never overwritten', [raced, moved].map((r) => [...failed(r), r.seen.map((s) => s.call)]), [raced, moved].map(() => [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM, A_GET, A_GET]]));
      t('…the race named by its two byte counts alone', raced.rows[0].result, `FAILED: REFUSED, nothing sent: ${GHSA}'s description changed between the relay's two reads (${bytes(EXISTING)} → ${bytes(`${EXISTING} — edited between the reads`)} bytes) — another write is at work; re-send the note, which reads it afresh`);
      // ⛔ The cap, in characters as the platform counts them.
      const room = ADVISORY_DESCRIPTION_MAX_CHARS - codePoints(`${ADVISORY_NOTE_SEPARATOR}${SECTION}`);
      const full = `${FINDER}${'x'.repeat(room - codePoints(FINDER))}`;
      const atCap = await noteRun([note()], lands(full));
      const overCap = await noteRun([note()], lands(`${full}x`));
      t('⛔ the cap: a description that reaches 65,535 characters exactly — the emoji one character, not two — lands; one character more is FAILED with TWO GETs and ZERO writes, naming the counts', [atCap.exit, codePoints(advisoryNoteDescription(full, SECTION)), overCap.exit, writes(overCap.seen).length, overCap.rows[0]?.result], [EXIT_OK, ADVISORY_DESCRIPTION_MAX_CHARS, EXIT_ACTION_FAILED, 0, `FAILED: REFUSED, nothing sent: the description would be ${ADVISORY_DESCRIPTION_MAX_CHARS + 1} characters, over the platform's ${ADVISORY_DESCRIPTION_MAX_CHARS} — the note does not fit; put the reading to the maintainer`]);
      // ⛔ The PATCH refused, or never answered.
      const forbidden = await noteRun([note()], { ...lands(), [A_PATCH]: { status: 403, json: { message: 'Resource not accessible by integration' } } });
      const quoting = await noteRun([note()], { ...lands(), [A_PATCH]: { status: 422, json: { message: `description is invalid: ${MARKER}` } } });
      const unanswered = await noteRun([note()], { ...lands(), [A_PATCH]: { throws: `socket hang up sending ${MARKER}` } });
      t('⛔ a PATCH refused — 403, or 422 quoting the note — is FAILED at its status with the advisory remedy and no read after it; one that threw is UNCONFIRMED, never re-sent by the relay', [[forbidden, quoting].map((r) => [...failed(r), r.seen.map((s) => s.call).slice(-1)[0], r.rows[0]?.result?.endsWith(ADVISORY_ACCESS_REMEDY)]), [unanswered.exit, unanswered.rows[0]?.status, unanswered.rows[0]?.result?.includes('UNCONFIRMED') && unanswered.rows[0]?.result?.includes(ADVISORY_NOTE_NOT_RESENT)]], [[[EXIT_ACTION_FAILED, 1, 403, 0, 0, A_PATCH, true], [EXIT_ACTION_FAILED, 1, 422, 0, 0, A_PATCH, true]], [EXIT_ACTION_FAILED, ADVISORY_READ_UNREACHED_STATUS, true]]);
      // ⛔ The read-back.
      const trailing = await noteRun([note()], { ...lands(), [A_PATCH]: advisory({ description: `${SENT} ` }) });
      const overtaken = await noteRun([note()], { ...lands(), [A_GET]: [advisory(), advisory(), advisory({ description: `${EXISTING}x${ADVISORY_NOTE_SEPARATOR}${SECTION}` })] });
      const vanished = await noteRun([note()], { ...lands(), [A_GET]: [advisory(), advisory(), { status: 404, json: { message: 'Not Found' } }] });
      t('⛔ the read-back: a PATCH answer with a byte after the section is NOT STORED as sent, with no GET after it; a GET after the PATCH showing other text before the section is a raced write; one that no longer reads is no read-back — each FAILED at the PATCH\'s 200, no notice, never re-sent', [trailing, overtaken, vanished].map((r) => [...failed(r), r.seen.map((s) => s.call).slice(3), r.rows[0]?.result?.includes(ADVISORY_NOTE_NOT_RESENT)]), [[EXIT_ACTION_FAILED, 1, 200, 0, 0, [A_PATCH], true], [EXIT_ACTION_FAILED, 1, 200, 0, 0, [A_PATCH, A_GET], true], [EXIT_ACTION_FAILED, 1, 200, 0, 0, [A_PATCH, A_GET], true]]);
      t('…the raced write named as one', overtaken.rows[0].result.includes('another write raced this one'), true);
      // ⛔ Refused before any request — the validator's, run here first.
      const gated = [];
      for (const actions of [[note({ sealed_note: MARKER })], [note({ note: MARKER })], [note(), { op: 'comment', issue: 1, body: 'x' }], [note(), note()], [{ op: 'advisory_note', ghsa_id: GHSA }]]) {
        const r = await noteRun(actions, lands());
        gated.push([r.exit, r.seen.length]);
      }
      t('⛔ refused before ANY request, the sender gate included: plaintext in the seal\'s key, a note key beside it, a note beside a comment, two notes, and a note with no seal — exit 2', gated, gated.map(() => [EXIT_REFUSED, 0]));
      // ⛔ The sweep: every run above, every channel this file emits on.
      const emitted = swept.map(({ r, paceLines }) => [...(r.logs ?? []), ...(r.lines ?? []), r.summary ?? '', JSON.stringify(r.rows ?? []), ...(r.annotations ?? []).map((n) => (n?.noteDigest ? relayAdvisoryNoteAnnotationMessage(n) : JSON.stringify(n))), ...paceLines].join('\n'));
      const decodes = (text) => [...text.matchAll(/[A-Za-z0-9+/_-]{16,}={0,2}/g)].some(([m]) => ['base64', 'base64url'].some((enc) => Buffer.from(m, enc).toString('latin1').includes('MARKER')));
      const hexOf = (s) => Buffer.from(s, 'utf8').toString('hex');
      const leaks = emitted
        .map((text, i) => (['NOTE MARKER', 'FINDER MARKER', encodeURIComponent(MARKER).slice(0, 20), hexOf('NOTE MARKER'), hexOf('FINDER MARKER'), RELAY.text, RELAY.text.slice(21)].some((m) => text.toLowerCase().includes(m.toLowerCase())) || decodes(text) ? i : null))
        .filter((i) => i !== null);
      t("⛔ THE MARKER TEST: across every run of this battery — landed, empty, each key, fence, open, section, race, cap, refusal and read-back failure and the payload refusals — no log line, transcript line, step summary, row, annotation or pace line carries a byte of the note or of the description, as text, URI-encoded, hex or base64, nor the relay's key", leaks, [], leaks.map((i) => emitted[i].split('\n').find((l) => l.includes('MARKER'))).join(' | '));
      t('…positive control: the landed run\'s answers carried both markers, the PATCH carried the note to the platform — where it belongs — the mask was handed it, and the decoder finds the marker in base64', [['FINDER MARKER', 'NOTE MARKER'].every((m) => JSON.stringify(swept[0].answers).includes(m)), patch?.body?.description?.includes('NOTE MARKER'), landed.masked.includes(MARKER), decodes(Buffer.from(`xx${MARKER}`).toString('base64'))], [true, true, true, true]);
      // The real processes, the payload from an event file as the runner reads it, every byte of their output read.
      const noteEvent = (name, payload) => {
        const f = join(dir, name);
        writeFileSync(f, JSON.stringify({ action: 'fleet-write', client_payload: { ...payload, dispatched_at: new Date().toISOString() } }), 'utf8'); // fresh on the real clock the spawned validator reads
        return f;
      };
      const VALID = noteEvent('event-note.json', base([note()]));
      const REFUSED = noteEvent('event-note-refused.json', base([note({ sealed_note: MARKER, note: MARKER })]));
      const cli = (script, args, extra) => {
        const out = join(dir, `cli-note-out-${paceCase++}.txt`);
        const summary = join(dir, `cli-note-summary-${paceCase++}.md`);
        writeFileSync(out, '', 'utf8');
        writeFileSync(summary, '', 'utf8');
        const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary, OS_PM_WRITE_PACE_FILE: join(dir, 'cli-note-pace.jsonl'), ...extra } });
        return { status: r.status, output: readReal(out, 'utf8'), text: `${r.stdout}${r.stderr}${readReal(out, 'utf8')}${readReal(summary, 'utf8')}` };
      };
      const VALIDATE = fileURLToPath(new URL('./validate.mjs', import.meta.url));
      const cliRuns = [
        cli(VALIDATE, ['--from-event', '--github-output'], { [EVENT_PATH_ENV]: VALID }),
        cli(VALIDATE, ['--from-event', '--github-output'], { [EVENT_PATH_ENV]: REFUSED }),
        cli(SELF_PATH, [], { [EVENT_PATH_ENV]: VALID, [SENDER_ENV]: 'os-dev-a', [ADVISORY_NOTE_KEY_ENV]: RELAY.text }),
      ];
      t("⛔ …and the real processes: the validator accepting a note — its output minting repository-advisories WRITE and marking advisory_note=yes — and refusing one, and the executor stopping at its prerequisite with the relay's key in its environment, print neither marker nor the key — stdout, stderr, GITHUB_OUTPUT or the step summary", [cliRuns.map((r) => r.status), cliRuns[0].output.split('\n').filter((l) => /^(permission_repository_advisories|advisory_note)=/.test(l)), cliRuns.map((r) => ['MARKER', RELAY.text, RELAY.text.slice(21)].some((m) => r.text.includes(m)))], [[0, EXIT_REFUSED, EXIT_PREREQUISITE], ['permission_repository_advisories=write', 'advisory_note=yes'], [false, false, false]]);
    }

    // ── advisory_rewrite ────────────────────────────────────────────────────
    battery(REWRITE_BATTERY);
    {
      const { generateKeyPairSync } = await import('node:crypto');
      // Made-up ids: the fixture names no real advisory.
      const GHSA = 'GHSA-abcd-2345-wxyz';
      const MARKER = 'REWRITE MARKER: the public text, never to be logged';
      const WORKING = 'WORKING MARKER: the working text, never to be logged';
      const ADV = `/repos/${REPO}/security-advisories/${GHSA}`;
      const A_GET = `GET ${ADV}`;
      const A_PATCH = `PATCH ${ADV}`;
      const pair = () => {
        const k = generateKeyPairSync('x25519');
        return { text: k.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), spki: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
      };
      const RELAY = pair();
      const SUMMARY = `${MARKER} — the summary, 漢字`;
      const DESCRIPTION = `${MARKER}\n\n## Impact\nline two — 🎉, a quote " and a backslash \\`;
      const DIGEST_KEY = Buffer.alloc(32, 3);
      const sealFor = (text, { op = 'advisory_rewrite' } = {}) => sealAdvisoryNote({ section: text, digestKey: Buffer.from(DIGEST_KEY), publicKey: RELAY.spki, aad: advisorySealAad({ requestId: 'fw-test-1', action: 1, op, ghsaId: GHSA }) });
      const BOTH = advisoryRewriteText({ summary: SUMMARY, description: DESCRIPTION });
      const rewrite = (text = BOTH, extra = {}) => ({ op: 'advisory_rewrite', ghsa_id: GHSA, sealed_note: sealFor(text), ...extra });
      const bytes = (s) => Buffer.byteLength(s, 'utf8');
      const advisory = (extra = {}, status = 200) => ({ status, json: { ghsa_id: GHSA, state: 'draft', summary: WORKING, description: `${WORKING}\nmore`, ...extra } });
      const notices = (r) => r.logs.filter((l) => l.startsWith('::notice '));
      const swept = [];
      const rewriteRun = async (actions, answers, { key = RELAY.text, relayPublicKey = RELAY.spki } = {}) => {
        const paceLines = [];
        const masked = [];
        const file = join(dir, `pace-rewrite-${paceCase++}.jsonl`);
        const r = await run(base(actions), answers, { file, pace: { ...paceFor(file), log: (l) => paceLines.push(l) }, advisoryNoteKey: key, advisoryNote: { relayPublicKey }, mask: (v) => masked.push(v) });
        swept.push({ r, paceLines, answers });
        return { ...r, masked };
      };
      const stored = (fields = { summary: SUMMARY, description: DESCRIPTION }, extra = {}) => advisory({ ...fields, ...extra });
      const lands = (fields, extra = {}) => ({ ...allowed, [A_GET]: [advisory(extra), advisory(extra), stored(fields, extra)], [A_PATCH]: stored(fields, extra) });
      const failed = (r) => [r.exit, r.rows.length, r.rows[0]?.status, r.annotations?.length ?? 0, notices(r).length];
      // ⭐ Landed: both fields.
      const landed = await rewriteRun([rewrite()], lands());
      const patch = landed.seen.find((s) => s.call === A_PATCH);
      t("⭐ a rewrite is the sender gate, the advisory's GET, a second GET, ONE PATCH and a GET after it, under the App token — exit 0, one write", [landed.exit, landed.seen.map((s) => s.call), landed.seen.every((s) => s.auth === `Bearer ${TOKEN}`), writes(landed.seen).length], [EXIT_OK, [PERM, A_GET, A_GET, A_PATCH, A_GET], true, 1]);
      t('⭐ REPLACE: the PATCH carries { summary, description } and nothing else, each BYTE FOR BYTE as the seat sealed it (CJK, an emoji, a quote and a backslash among them) — the working text nowhere in it', [Object.keys(patch?.body ?? {}), Buffer.compare(Buffer.from(patch?.body?.summary ?? '', 'utf8'), Buffer.from(SUMMARY, 'utf8')), Buffer.compare(Buffer.from(patch?.body?.description ?? '', 'utf8'), Buffer.from(DESCRIPTION, 'utf8')), JSON.stringify(patch?.body ?? {}).includes('WORKING')], [['summary', 'description'], 0, 0, false]);
      const digest = advisoryNoteDigest({ digestKey: DIGEST_KEY, section: BOTH });
      t("⭐ its row: the PATCH call, its status and the landed text — the id, the state, each field's byte counts and the keyed digest", landed.rows, [{ action: 1, op: 'advisory_rewrite', call: A_PATCH, status: 200, result: advisoryRewriteLandedText({ ghsaId: GHSA, state: 'draft', fields: [{ key: 'summary', beforeBytes: bytes(WORKING), afterBytes: bytes(SUMMARY) }, { key: 'description', beforeBytes: bytes(`${WORKING}\nmore`), afterBytes: bytes(DESCRIPTION) }], digest }) }]);
      const parsedBack = notices(landed).map((l) => parseRelayAdvisoryNoteAnnotation(l.slice(l.indexOf('::', 2) + 2)));
      t("⭐ the round trip: ONE notice titled `fleet-write advisory_rewrite`, in the note's spelling, that the seat's own parser reads back as the action, the sealed text's byte count and a keyed digest of what the advisory STORES — equal to the seat's digest of what it sealed", [notices(landed).map((l) => l.slice(0, l.indexOf('::', 2) + 2)), parsedBack, parsedBack[0]?.noteDigest === digest], [['::notice title=fleet-write advisory_rewrite::'], [{ action: 1, op: 'advisory_rewrite', noteBytes: bytes(BOTH), noteDigest: digest }], true]);
      t('the mask: every line of each field of six characters or more, trimmed, handed to the runner before the PATCH', [landed.masked], [[...new Set(`${SUMMARY}\n${DESCRIPTION}`.split('\n').map((l) => l.trim()).filter((l) => l.length >= ADVISORY_NOTE_MASK_MIN_CHARS))]]);
      // A description alone: the summary left as read, and held to it.
      const ALONE = advisoryRewriteText({ description: DESCRIPTION });
      const alone = await rewriteRun([rewrite(ALONE)], lands({ summary: WORKING, description: DESCRIPTION }));
      t('a description alone: the PATCH carries { description } alone, the summary left as read, and the notice digests the description stored', [alone.exit, Object.keys(alone.seen.find((s) => s.call === A_PATCH)?.body ?? {}), alone.annotations[0]?.noteDigest === advisoryNoteDigest({ digestKey: DIGEST_KEY, section: ALONE })], [EXIT_OK, ['description'], true]);
      t('…and triage and closed pass the state fence as draft does — each lands', [(await rewriteRun([rewrite()], lands(undefined, { state: 'triage' }))).exit, (await rewriteRun([rewrite()], lands(undefined, { state: 'closed' }))).exit], [EXIT_OK, EXIT_OK]);
      // ⛔ A published advisory, and the other fences.
      const fenceRuns = [
        await rewriteRun([rewrite()], { ...allowed, [A_GET]: advisory({ state: 'published' }) }),
        await rewriteRun([rewrite()], { ...allowed, [A_GET]: advisory({ state: 'withdrawn' }) }),
        await rewriteRun([rewrite()], { ...allowed, [A_GET]: advisory({ summary: { text: WORKING } }) }),
        await rewriteRun([rewrite()], { ...allowed, [A_GET]: { status: 404, json: { message: MARKER } } }),
      ];
      t("⛔ a PUBLISHED advisory, a withdrawn one, a summary that is not text and a 404 — each FAILED with ONE GET, ZERO writes, nothing opened or masked, the published one naming the state fence", [fenceRuns.map((r) => [...failed(r), r.seen.map((s) => s.call), r.masked.length]), fenceRuns[0].rows[0].result.includes('fence `state`: the advisory reads state published'), fenceRuns[2].rows[0].result.includes('fence `summary`')], [fenceRuns.map(() => [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM, A_GET], 0]), true, true]);
      // ⛔ A note's seal never opens as a rewrite; the key first.
      const asNote = await rewriteRun([rewrite(BOTH, { sealed_note: sealFor(BOTH, { op: 'advisory_note' }) })], lands());
      const keyless = await rewriteRun([rewrite()], lands(), { key: '' });
      t("⛔ a seal made for a note — the same key, request, action and advisory — does not open as a rewrite: FAILED after the one read with the fixed sentence, ZERO writes; and no relay key is FAILED before any read", [[...failed(asNote), asNote.seen.map((s) => s.call), asNote.rows[0]?.result], [...failed(keyless), keyless.seen.map((s) => s.call)]], [[EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM, A_GET], `FAILED: FAILED, nothing sent: ${ADVISORY_NOTE_OPEN_FAILED}`], [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM]]]);
      // ⛔ The text, judged again after the open.
      const judged = [];
      for (const text of [advisoryRewriteText({ description: '' }), advisoryRewriteText({ summary: `${MARKER}\ntwo lines` }), advisoryRewriteText({}), `${MARKER} not JSON`]) judged.push(await rewriteRun([rewrite(text)], lands()));
      t("⛔ the text judged AGAIN after the open — an EMPTY description, a summary of two lines, no field and prose — each FAILED with ZERO writes and nothing masked", judged.map((r) => [...failed(r), writes(r.seen).length, r.masked.length, r.rows[0]?.result?.startsWith('FAILED: REFUSED after the open, nothing sent: the seal holds no rewrite this relay writes — ')]), judged.map(() => [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, 0, 0, true]));
      t('…the empty description named as such', judged[0].rows[0].result.endsWith('the description is empty'), true);
      // ⛔ The concurrency read.
      const raced = await rewriteRun([rewrite()], { ...lands(), [A_GET]: [advisory(), advisory({ summary: `${WORKING} — edited between the reads` })] });
      const racedText = await rewriteRun([rewrite()], { ...lands(), [A_GET]: [advisory(), advisory({ description: `${WORKING}\nmore — edited between the reads` })] });
      t("⛔ the second read: a summary changed since the first, and a description changed since the first, are each FAILED with TWO GETs and ZERO writes, named by the field and its byte counts", [raced, racedText].map((r) => [...failed(r), r.seen.map((s) => s.call)]).concat([[raced.rows[0]?.result?.includes("summary changed between the relay's two reads"), racedText.rows[0]?.result?.includes("description changed between the relay's two reads")]]), [[EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM, A_GET, A_GET]], [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM, A_GET, A_GET]], [true, true]]);
      // ⛔ The fence on the second read: the guard that makes "never published" true at the moment of the write.
      const moved = [];
      for (const state of ['published', 'withdrawn']) moved.push(await rewriteRun([rewrite()], { ...lands(), [A_GET]: [advisory(), advisory({ state })] }));
      t("⛔ the second read, immediately before the PATCH, is fenced as the first: an advisory read as draft that reads published, or withdrawn, on the second GET is FAILED with TWO GETs and ZERO writes, naming the state fence on that read", moved.map((r) => [...failed(r), r.seen.map((s) => s.call), r.rows[0]?.result?.includes('(its second read, just before the write)') && r.rows[0]?.result?.includes('fence `state`')]), moved.map(() => [EXIT_ACTION_FAILED, 1, 'not sent', 0, 0, [PERM, A_GET, A_GET], true]));
      // ⛔ The read-back.
      const notStored = await rewriteRun([rewrite()], { ...lands(), [A_PATCH]: stored({ summary: SUMMARY, description: `${DESCRIPTION} ` }) });
      const overtaken = await rewriteRun([rewrite(ALONE)], { ...lands({ summary: WORKING, description: DESCRIPTION }), [A_GET]: [advisory(), advisory(), stored({ summary: `${WORKING}x`, description: DESCRIPTION })] });
      t('⛔ the read-back: a PATCH answer whose description is not the one sent is NOT STORED, with no GET after it; a GET after the PATCH whose summary — not sent — moved is a raced write; each FAILED at the 200, no notice, never re-sent', [notStored, overtaken].map((r) => [...failed(r), r.seen.map((s) => s.call).slice(3), r.rows[0]?.result?.includes(ADVISORY_REWRITE_NOT_RESENT)]), [[EXIT_ACTION_FAILED, 1, 200, 0, 0, [A_PATCH], true], [EXIT_ACTION_FAILED, 1, 200, 0, 0, [A_PATCH, A_GET], true]]);
      // ⛔ The sweep.
      const emitted = swept.map(({ r, paceLines }) => [...(r.logs ?? []), ...(r.lines ?? []), r.summary ?? '', JSON.stringify(r.rows ?? []), ...(r.annotations ?? []).map((n) => (n?.noteDigest ? relayAdvisoryNoteAnnotationMessage(n) : JSON.stringify(n))), ...paceLines].join('\n'));
      const decodes = (text) => [...text.matchAll(/[A-Za-z0-9+/_-]{16,}={0,2}/g)].some(([m]) => ['base64', 'base64url'].some((enc) => Buffer.from(m, enc).toString('latin1').includes('MARKER')));
      const hexOf = (s) => Buffer.from(s, 'utf8').toString('hex');
      const leaks = emitted.map((text, i) => (['REWRITE MARKER', 'WORKING MARKER', encodeURIComponent(MARKER).slice(0, 20), hexOf('REWRITE MARKER'), hexOf('WORKING MARKER'), RELAY.text].some((m) => text.toLowerCase().includes(m.toLowerCase())) || decodes(text) ? i : null)).filter((i) => i !== null);
      t("⛔ THE MARKER TEST: across every run of this battery — landed, alone, each state, fence, open, judgment, race and read-back failure — no log line, transcript line, step summary, row, annotation or pace line carries a byte of the new text or the old, as text, URI-encoded, hex or base64, nor the relay's key", leaks, [], leaks.map((i) => emitted[i].split('\n').find((l) => l.includes('MARKER'))).join(' | '));
      t("…positive control: the answers served carried both markers, the PATCH carried the new text to the platform — where it belongs — and the mask was handed it", [['REWRITE MARKER', 'WORKING MARKER'].every((m) => JSON.stringify(swept[0].answers).includes(m)), patch?.body?.description?.includes('REWRITE MARKER'), landed.masked.some((v) => v.includes('REWRITE MARKER'))], [true, true, true]);
    }

    // ── the CLI ─────────────────────────────────────────────────────────────
    battery('the CLI: the event file, environment inputs, the payload refusal, the exit ladder');
    {
      const env = (extra) => ({ ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', HTTPS_PROXY: '', https_proxy: '', [EVENT_PATH_ENV]: '', OS_PM_WRITE_PACE_FILE: join(dir, 'cli-pace.jsonl'), GITHUB_STEP_SUMMARY: join(dir, 'summary.md'), ...extra });
      const spawn = (args, extra) => spawnSync(process.execPath, [SELF_PATH, ...args], { encoding: 'utf8', env: env(extra) });
      const good = JSON.stringify(base([{ op: 'comment', issue: 1, body: 'a' }]));
      // The runner's event file: the payload is its client_payload (header) — never a step's env.
      const eventFile = (name, payload) => {
        const f = join(dir, name);
        writeFileSync(f, JSON.stringify({ action: 'fleet-write', client_payload: payload, sender: { login: 'os-dev-a' } }), 'utf8');
        return f;
      };
      const GOOD_EVENT = eventFile('event-good.json', JSON.parse(good));
      const noPayload = spawn([], { [SENDER_ENV]: 'x', GITHUB_TOKEN: TOKEN });
      t('no event file is exit 3 naming GITHUB_EVENT_PATH', [noPayload.status, noPayload.stderr.includes(EVENT_PATH_ENV)], [EXIT_PREREQUISITE, true]);
      const oldRoute = spawn([], { FLEET_WRITE_PAYLOAD: good, [SENDER_ENV]: 'x', GITHUB_TOKEN: TOKEN });
      t('⛔ the old route through a step\'s logged env reads nothing: a payload in FLEET_WRITE_PAYLOAD and no event file is exit 3', [oldRoute.status, oldRoute.stderr.includes(EVENT_PATH_ENV)], [EXIT_PREREQUISITE, true]);
      const refused = spawn([], { [EVENT_PATH_ENV]: eventFile('event-refused.json', { request_id: 'x' }), [SENDER_ENV]: 'x', GITHUB_TOKEN: TOKEN });
      t('a refused payload is exit 2, the reasons on stderr, the summary written', [refused.status, refused.stderr.includes('REFUSED'), readReal(join(dir, 'summary.md'), 'utf8').includes('zero writes')], [EXIT_REFUSED, true, true]);
      writeFileSync(join(dir, 'summary.md'), '', 'utf8');
      const noToken = spawn([], { [EVENT_PATH_ENV]: GOOD_EVENT, [SENDER_ENV]: 'x' });
      t('no token is exit 3 before any request — the event file read first', [noToken.status, noToken.stderr.includes('no GITHUB_TOKEN')], [EXIT_PREREQUISITE, true]);
      const noSender = spawn([], { [EVENT_PATH_ENV]: GOOD_EVENT, GITHUB_TOKEN: TOKEN });
      t('no sender is exit 3 before any request', [noSender.status, noSender.stderr.includes(SENDER_ENV)], [EXIT_PREREQUISITE, true]);
      writeFileSync(join(dir, 'p.json'), good, 'utf8');
      const fromFile = spawn(['--payload-file', join(dir, 'p.json')], { GITHUB_TOKEN: TOKEN });
      t('--payload-file reads the payload from disk (and still needs a sender)', [fromFile.status, fromFile.stderr.includes(SENDER_ENV)], [EXIT_PREREQUISITE, true]);
      t('an unknown flag is usage (2)', spawn(['--bogus']).status, EXIT_REFUSED);
      t('⛔ no spawned run printed the token', [noPayload, oldRoute, refused, noToken, noSender, fromFile].some((r) => `${r.stdout}${r.stderr}`.includes(TOKEN)), false);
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
    console.error(`✗ fleet-write/execute self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    selfTestReachedVerdict = true;
    return 1;
  }
  console.log(
    `✓ fleet-write/execute self-test: ${cases.length} cases pass across ${declared.length} batteries — the sender gate from the target repo's answer, ` +
      'every op as the request the table declares, stop at the first failure with later actions untouched, the idempotent label DELETE, the GraphQL ' +
      'ops behind a node-id read, a pull mutation landing only when its answer shows the state it asked for (armed or queued, off, ready, draft), a base sync confirmed by the head leaving its expected sha or measured as a no-op, an assignees leg sent to the number the create answered and landing only when its answer lists every login sent, ' +
      'a governed-review follow-up after pr_ready alone (the draft open summons nobody — a human is asked at the seat\'s hand-off) that reads the pull\'s whole file list and, on a Tier H hit alone, requests every GOVERNED_APPROVERS account not already covered (the author assigned instead), zero writes when covered and a FAILED action when the list cannot be read whole, a transfer gated on both repositories and landing only on its target, ' +
      "a failed-jobs re-run fenced on the run and its pull's own current head, read just before its one POST (zero writes on any fence), and landing only when attempt 2 reads back with its failed jobs queued or in progress, " +
      "a front-of-queue enqueue fenced on the pull, its whole file list and its base's queue (one jumped pull per repository), read just before its one mutation, and landing only when the queue reads the pull back jumped with nothing ahead, " +
      "an issue-hierarchy link fenced on its two cards, sent as the child's REST id and landing only when the parent's list reads it back, " +
      "the payload read from the event file, five advisory rows — a report landed on the id it was given, a draft on its id reading state draft, collaborators, versions and a state fenced on the advisory's own read and landed on the PATCH answer, a publish only through the versions fence, read back with its versions and annotated with its id — " +
      'whose marker in a summary, a description and a vulnerability reached no log line, row, summary or annotation, ' +
      "an advisory read fenced on its GET — its sender held to write on the target, by the maintainer's ruling — and sealed to the seat's one-time key, its notice parts opening byte for byte " +
      'for that key and read alone, no part on a failed seal, the marker and the id on no public surface and the marker not in the sealed answer, ' +
      "an advisory listing gated before its first GET, walked per state on the platform's own cursor under a page cap, projected to five fields, padded and sealed as exactly ten parts, " +
      "an advisory note opened with the relay's own key judged first, appended after two fenced reads by ONE PATCH and read back byte for byte, its text masked and printed nowhere, " +
      "an advisory rewrite opened through the note's door under its own associated data, refused on a published advisory, its fields replaced by ONE PATCH and read back byte for byte, its notice digesting the stored text, " +
      'every failure emitting nothing and no id, count or cursor on any public surface, one summary row per request, ' +
      "one annotation per created or moved card carrying the number the platform answered, read back by the reader's own parser, a stroke at or " +
      'above the batch threshold announced as ONE rule ⑤ batch and paced at the batch gap (one the job cannot hold refused with zero requests), and a known ' +
      'token that came back out of NO summary, log or error.',
  );
  selfTestReachedVerdict = true;
  return 0;
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

export const KNOWN_FLAGS = Object.freeze(['--payload-file', '--self-test', '--help', '-h']);

const USAGE = [
  'usage:',
  `  ${EVENT_PATH_ENV}=<event.json> ${SENDER_ENV}=<login> GITHUB_TOKEN=<App token> node scripts/pm/fleet-write/execute.mjs   # client_payload from the event file`,
  '  node scripts/pm/fleet-write/execute.mjs --payload-file <payload.json>     # the same, payload from disk',
  '  node scripts/pm/fleet-write/execute.mjs --self-test',
  `  Exits: ${EXIT_OK} every action landed · ${EXIT_REFUSED} payload refused or usage · ${EXIT_PREREQUISITE} prerequisite not met ·`,
  `         ${EXIT_SENDER_REFUSED} sender not authorized on the target · ${EXIT_ACTION_FAILED} an action failed (later ones not attempted) · ${EXIT_WRITE_PACE_REFUSED} throttle refused`,
].join('\n');

export function parseArgs(argv) {
  const opts = { payloadFile: null, selfTest: false, help: false, errors: [] };
  const args = [...argv];
  while (args.length) {
    const a = args.shift();
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--payload-file') {
      const v = args.shift();
      if (v === undefined || v.startsWith('--')) opts.errors.push('--payload-file needs a path');
      else opts.payloadFile = v;
    } else if (a.startsWith('--payload-file=')) opts.payloadFile = a.slice('--payload-file='.length);
    else opts.errors.push(`unrecognised argument ${JSON.stringify(a)}`);
  }
  return opts;
}

export async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  if (opts.selfTest) return selfTest();
  if (opts.errors.length) {
    for (const e of opts.errors) console.error(`fleet-write/execute: ${e}`);
    console.error(USAGE);
    return EXIT_REFUSED;
  }
  let payload;
  if (opts.payloadFile !== null) {
    let text;
    try {
      text = readFileSync(opts.payloadFile, 'utf8');
    } catch (e) {
      console.error(`fleet-write/execute: PREREQUISITE NOT MET — --payload-file ${opts.payloadFile} cannot be read (${e?.code ?? 'unreadable'}). ⛔ zero writes.`);
      return EXIT_PREREQUISITE;
    }
    try {
      payload = JSON.parse(text);
    } catch {
      // ⛔ Never the parser's message: it quotes the text, which may be a report's.
      console.error('fleet-write/execute: PREREQUISITE NOT MET — the payload is not JSON. ⛔ zero writes.');
      return EXIT_PREREQUISITE;
    }
  } else {
    // The runner's event file, never a step's env: GitHub prints a step's env into the public log (header).
    try {
      payload = readEventPayload(process.env);
    } catch (e) {
      console.error(`fleet-write/execute: PREREQUISITE NOT MET — ${e.message}. ⛔ zero writes.`);
      return EXIT_PREREQUISITE;
    }
  }
  // The relay's note key (header: "The note"): read once, then dropped from this process's environment, so no child —
  // the checkout's git — inherits it. The workflow sets it for a note's stroke alone; ⛔ it is never printed.
  const advisoryNoteKey = process.env[ADVISORY_NOTE_KEY_ENV] ?? '';
  delete process.env[ADVISORY_NOTE_KEY_ENV];
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '';
  const sender = process.env[SENDER_ENV] ?? '';
  const api = String(process.env.OS_FLEET_API_URL ?? '').trim().replace(/\/+$/, '') || DEFAULT_API;
  const git = checkoutGit(fileURLToPath(new URL('../../..', import.meta.url)));
  const result = await executeFleetWrite({ payload, sender, token, api }, { git, advisoryNoteKey, log: (l) => (isRefusalLine(l) ? console.error(l) : console.log(l)) });
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    try {
      appendFileSync(summaryFile, result.summary, 'utf8');
    } catch (e) {
      console.error(`fleet-write/execute: could not append the step summary (${scrub(e?.message ?? '', [token])}); the rows above are the record.`);
    }
  }
  return result.exit;
}

/** Refusals and prerequisite lines go to stderr; the per-action transcript to stdout. */
function isRefusalLine(line) {
  return /REFUSED|PREREQUISITE NOT MET/.test(line);
}

if (isEntrypoint(import.meta.url)) {
  const code = await main(process.argv.slice(2));
  if (process.argv.includes('--self-test') && !selfTestReachedVerdict) {
    console.error(
      '\n✗ fleet-write/execute self-test: selfTest() returned without reaching its verdict, so no success line was\n' +
        'printed. Exiting 0 here would report a self-test that never finished as one that passed.\n',
    );
    process.exit(1);
  }
  process.exit(code);
}

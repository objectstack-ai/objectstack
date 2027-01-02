// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/ops — the ONE frozen table of what a fleet-write relay may do.
 *
 * A cloud seat cannot hold the fleet App's identity (its egress proxy replaces
 * every `Authorization` header and refuses the `/app/**` mint path), so a seat
 * that must write as `objectstack-fleet[bot]` sends ONE `repository_dispatch`
 * to the board repo and a workflow there executes the writes with a token the
 * runner minted. Everything that crosses that boundary is spelled here, once:
 *
 *   - `PAYLOAD_KEYS`      the closed envelope a seat sends (`client_payload`),
 *                         its `dispatched_at` and optional `dead_letter_ms`
 *                         judged by `dead-letter.mjs`;
 *   - `OPS`               the closed op list, each with its REQUIRED keys, its
 *                         OPTIONAL keys, the endpoint(s) it becomes and the App
 *                         permission it spends;
 *   - `FIELDS`            the typed vocabulary those keys draw from — integer
 *                         numbers, byte-capped strings, capped string lists,
 *                         closed enums;
 *   - the LIMITS          the seat-side packer, the validator and the
 *                         executor all read: action count, caps, and the
 *                         platform's own `client_payload` ceilings.
 *
 * `validate.mjs` reads this table to REFUSE a payload; `execute.mjs` reads it
 * to ISSUE the requests; `dispatch.mjs` reads it to PACK a stroke. None of the
 * three restates a key, a cap or an endpoint, so the whitelist has exactly one
 * spelling and a fourth op is one row here — reviewed as one row, with its
 * permission beside it.
 *
 * ## What is refused BY CONSTRUCTION
 *
 * An op is only what this table names. There is no row for a merge of a pull,
 * a review submission, a direct branch or ref write (`/git/**`, `/branches/**`,
 * `/contents/**`) but one mailbox branch's DELETE (below), a workflow-file write, a run cancel or delete, a whole-run
 * or single-job re-run, a cache or artifact write, a release, or any
 * organization / administration endpoint, so a payload naming one is refused
 * at the validator with zero writes — the `--self-test` of `validate.mjs` pins
 * that every path spelled here stays clear of those families and that the
 * table's one `PUT` (`pr_update_branch`, below) reaches no whole-set replace
 * of labels or assignees. The one re-run the table has re-runs a run's FAILED
 * jobs alone, once, on a closed list of workflows (`run_rerun_failed`, below).
 * The one run approval it has releases the Version Packages pull's own held
 * `pull_request` runs on its current head (`version_pr_runs_approve`, below);
 * a deployment review (`pending_deployments`) is reached by no row.
 * Nor is there a row that locks or unlocks a conversation: a locked mailbox
 * refuses the relay's own comment, so it would hear no knock (measured;
 * `mailbox-open.mjs` 〈Never locked — measured〉).
 *
 * ## The one row that moves a branch — `pr_update_branch`
 *
 * `PUT /repos/{o}/{r}/pulls/{n}/update-branch` is GitHub's own base sync: the
 * PLATFORM merges the pull's base into its head and authors that merge commit
 * as the identity that asked — through the relay, `objectstack-fleet[bot]`;
 * as bare REST under a seat's session token, the seat's personal account, the
 * identity exchange every other relay write already refuses. The relay sends
 * no ref write of its own. GitHub's permission ledger (the file cited below)
 * lists the endpoint under `pull_requests: write`, server-to-server, with no
 * additional permission, so the row spends `pull-requests` and the mint step
 * widens nothing. `expected_head_sha` is REQUIRED and full-length (`FIELDS`,
 * kind `sha`): a short or malformed sha is refused by the validator before the
 * dispatch, never left to the platform's 422; a stale one IS the platform's
 * 422. How the executor tells that 422 from the "nothing to merge" one, and
 * how it confirms a 202, is `execute.mjs`'s (`confirmUpdateBranch`).
 *
 * ## The one row that deletes a ref — `mailbox_branch_delete`
 *
 * A cloud seat opens its mailbox on a branch it pushed (`mailbox-open.mjs
 * --head`) and cannot delete it, so the relay does, by the maintainer's ruling
 * (comment 6674408912, letter A), which opens this ONE row and nothing else.
 * `DELETE /repos/{o}/{r}/git/refs/heads/{branch}` is `contents: write`,
 * server-to-server, no additional permission (the ledger cited below): a
 * grant every stroke already carries for the auto-merge rows, so the mint
 * widens nothing. The row creates no ref and writes no content: the `/git/`
 * family of `REFUSED_PATH_FAMILIES` refuses every path but exactly one
 * `refs/heads/` ref of `MAILBOX_BRANCH_SHAPE` (`claude/mailbox-*`), held there
 * before the dispatch too. The fences, listed HERE only, are facts about the
 * pull and the ref, judged by the executor on the pull's own `GET`, the open
 * pulls on that head and the ref, the last three reads before the DELETE
 * (`mailboxBranchPreflight`): the pull is closed, carries `pm:mailbox`, its
 * head is `branch` on this repository, no OPEN pull has that head (the DELETE
 * would close it), and the ref points at the pull's `head.sha` (a commit pushed
 * after the close is not the mailbox's; a ref already absent fences nothing).
 * Anything else is refused, the DELETE not sent. It lands only when the ref
 * reads back absent (`confirmMailboxBranch`): a ref already gone (the DELETE's
 * 422) is an idempotent landing, one still there FAILED.
 *
 * ## The rows whose LATER requests read the FIRST's answer — `pr_create` with `assignees` or `labels`
 *
 * A pull request's assignees and labels are written on its issue endpoints,
 * `POST /repos/{o}/{r}/issues/{n}/assignees` and `POST /repos/{o}/{r}/issues/{n}/labels`,
 * and `{n}` exists only once the create has answered. So a `pr_create`
 * carrying `assignees` or `labels` is TWO or THREE requests in one action:
 * the draft create, then the assignee POST, then the label POST — each later
 * leg's path spelled with the placeholder `answerPlaceholder('number')` and
 * carrying `fromAnswer: 'number'`. The executor fills the placeholder from
 * the CREATE's answer, the action's first (a positive integer at that field;
 * ⛔ never from the request, never from a later leg's answer) and refuses to
 * send the leg at all when that answer carries none, a FAILED action that
 * says the leg was NOT SENT. Each leg also carries what its answer must
 * list: `assigned`, the logins — GitHub's documentation of the endpoint says
 * an assignee the caller cannot apply is "silently ignored", with the 201
 * still answered; `labelled`, the names — the labels endpoint answers the
 * pull's whole label set, so a name sent and not listed is a write that did
 * not land. Either way a 2xx whose answer lacks one sent is a FAILED action
 * naming it, never a quiet partial. Both legs are `issues: write`
 * (`alsoSpends`), a grant every stroke's token carries as a literal mint
 * input, so the row stays `pull-requests` and the mint widens nothing. Why
 * the assignee and the label ride the create's stroke rather than a second
 * write: a seat's second write is a second permission verdict in its own
 * session, measured to vary on an identical command, and both are part of
 * opening the pull, not a later act — a dev's `skip-changeset` is a
 * declaration about the diff the pull opens with. `validate.mjs --self-test`
 * pins that these are the TWO descriptors carrying `fromAnswer` and that
 * neither is the first request of its action; `execute.mjs --self-test` pins
 * the fill, the refusal to send and the landing.
 *
 * ## `pr_ready` requests nobody — the hand-off stroke makes the only request
 *
 * A Tier H governed surface (`GOVERNED_SURFACES` rows with tier `H` in
 * `check-governed-merges.mjs`: `docs/adr/**`, `skills/**`, `AGENTS.md`,
 * `CLAUDE.md`, `docs/NORTH-STAR.md`, `.github/workflows/**`) lands only on an
 * APPROVED review by an account in `GOVERNED_APPROVERS`
 * (`check-governed-queue-guard.mjs`, the ONE list of those accounts). WHEN a
 * human is asked to look is the owning seat's act, never the relay's: a pull
 * reaches an approver only once the seat's `## 席位核对` ACCEPT and a
 * `## Contract review` PASS on the pull's CURRENT head are both on its thread,
 * and — in a repository that carries the two suites (`handoff-suites.mjs`,
 * `HANDOFF_SUITES_REPOS`; elsewhere the two records alone time it) — the pull
 * is READY, and `Test Core` and `Test UI` are both green on that head
 * — and then as the seat's own hand-off stroke (`label-write.mjs --handoff`):
 * `pr_request_reviewers` below, naming the approvers it owes, and `assign` for
 * an approver who is the pull's author (pm-dispatch SKILL.md, ACCEPT
 * 之后的路径分叉 ③). The maintainer, verbatim:
 * 「应该是开发完了你审核通过才会推送给我审核」. So the draft open summons
 * nobody: a `pr_create` is the create plus the legs the caller spelled,
 * nothing reads the pull's files there, and a dev's `pr_create` carries the
 * claim's `Account:` as its `assignees` (ruling A on #29828, os-dev.md rule 2;
 * hand-over is the seat's) — the seat's own account is never requested on a
 * pull as a reviewer.
 *
 * And `pr_ready` summons nobody either. A draft runs neither `Test Core` nor
 * `Test UI`, so the owning seat marks a Tier H pull ready BEFORE its approval,
 * for one purpose: that the two suites run on the head a person will be asked
 * to merge. The flip is therefore not the moment a person is asked, and the
 * row is its mutation alone: no file list read, no tier asked, no request, no
 * assignee, no grant beside `pull-requests`. Until this premise changed the
 * row carried a governed-review follow-up that, on a Tier H diff, requested
 * every `GOVERNED_APPROVERS` account not yet covered; it rested on "a Tier H
 * pull is readied only after an approver has already approved it", which is no
 * longer true, and it would now ask the approver at the flip — before either
 * suite has read the head. It is gone, with its row key, its request speller
 * and its executor half. What its gap-filling caught — a hand-off that is due
 * with nobody asked — is read by the H43 row in `check-half-states.mjs`, which
 * is due only on a ready pull with both suites green.
 *
 * ⛔ One summons at the flip is NOT the relay's and still arrives: the
 * platform itself requests a code owner when a pull is marked ready for
 * review — measured on this repository's own Tier H pulls, the CODEOWNERS
 * request arrived at `ready_for_review` and never at the draft create — for
 * the rows `.github/CODEOWNERS` names. No row here can hold that back.
 * `execute.mjs --self-test` pins that nothing is read or sent after the flip
 * or the create, on a Tier H diff too; `validate.mjs --self-test` pins that
 * no row carries a follow-up.
 *
 * ## The permissions the relay's token is narrowed to
 *
 * Read from GitHub's own permission ledger for server-to-server tokens
 * (`github/docs`, `src/github-apps/data/fpt-2022-11-28/server-to-server-permissions.json`):
 * every `/issues/**` write here is `issues: write` — `pr_create`'s assignees
 * and labels legs spend it as `alsoSpends`; a comment on a pull request was
 * refused with that grant and `pull-requests: read` (#48086); `/pulls/**` and the
 * ready / draft GraphQL mutations are `pull-requests: write`; the two
 * auto-merge mutations (`enablePullRequestAutoMerge` /
 * `disablePullRequestAutoMerge`) additionally require `contents: write` —
 * measured on the first live use, where a token without it answered
 * "Resource not accessible by integration" — and beside those two rows only
 * `mailbox_branch_delete`'s one ref DELETE (above) spends it: no row writes a
 * file or creates or moves a ref (`pr_update_branch` is the platform's own
 * merge, `pull_requests: write` in that ledger); arming auto-merge on a pull that changes
 * `.github/workflows/**` also requires `workflows: write` — measured: the
 * relay's `automerge_enable` on such a pull answered "refusing to allow a
 * GitHub App to create or update workflow … without `workflows` permission" —
 * so that row spends it (`alsoSpends`), the one row that does; it is a
 * literal grant on every stroke, and a seat may enqueue a pull that changes a
 * workflow file. The human floor of pm-dispatch `SKILL.md` (security and
 * permission boundaries stay a human's) is lowered for this ONE boundary by
 * the maintainer's own ruling, comment 6104822731 (「22708 A」), so this grant
 * is not a drift. The grant also reaches workflow-file writes through
 * `/contents/**` and `/git/**`; `REFUSED_PATH_FAMILIES` refuses both for every
 * row, the one mailbox ref DELETE aside (above). The workflow-run dispatch (`workflow_dispatch`), the failed-jobs
 * re-run (`run_rerun_failed`) and the Version Packages runs approval
 * (`version_pr_runs_approve`), all below, are `actions: write`, the three rows
 * spending it; the eight advisory rows that write (`advisory_report`,
 * `advisory_create`, `advisory_collaborators_add`, `advisory_versions`,
 * `advisory_state`, `advisory_note`, `advisory_rewrite` and
 * `advisory_severity`, below) are
 * `repository-advisories: write`, and the two that read (`advisory_read` and
 * `advisory_list`, below) spend the same grant at `read` alone (each row's
 * `grant`), the ten rows spending it; the Dependabot alerts listing
 * (`dependabot_list`, below) is `vulnerability-alerts: read`, the ONE row
 * spending it, read from that ledger (`list-dependabot-alerts-for-a-repository`,
 * read, server-to-server, no additional permission); the
 * front-of-queue enqueue (`pr_enqueue_front`, below) and the dequeue
 * (`pr_dequeue`, below) are `merge-queues: write`, the two rows spending it —
 * GitHub's GraphQL mutations are outside that ledger,
 * so this one is the App-permission vocabulary's (`permission-merge-queues` on
 * `actions/create-github-app-token`), NOT MEASURED until its first stroke; the sender gate's
 * `GET /repos/{o}/{r}/collaborators/{login}/permission` is `metadata: read`.
 * `PERMISSIONS` is that set and nothing wider. The workflow declares the five
 * grants every stroke gets as literal `permission-*` inputs on
 * `actions/create-github-app-token`, and the four grants a stroke gets only
 * when it spends one (`STROKE_SCOPED_PERMISSIONS`) as inputs read from the
 * validator's output; `validate.mjs --self-test` pins both spellings equal to
 * this table.
 *
 * ## The one row whose token carries `actions: write` — `workflow_dispatch`
 *
 * `POST /repos/{repo}/actions/workflows/{file}/dispatches` starts a run of a
 * workflow file at a ref and needs `actions: write` on the token — a grant that
 * also reaches cancelling, re-running and deleting runs, and the cache,
 * artifact, secret and variable endpoints. So the row is fenced six ways:
 * `workflow` is a closed enum — `WORKFLOW_DISPATCH_ALLOWLIST`, one file name
 * per entry, matched whole, joined only by a PR that adds the entry here and
 * never at request time; the file is judged against the stroke's OWN
 * repository (`WORKFLOW_DISPATCH_BY_REPO`), so a name one repository lists is
 * refused on every other; its `inputs` are closed per file (below); `ref` is a
 * closed enum of exactly `WORKFLOW_DISPATCH_REF`; a stroke carrying this op
 * carries exactly that one action (`alone`), so the wider token serves one
 * request and nothing beside it; and the grant is minted only for such a
 * stroke — the validator writes `permission_actions=write` for it and an empty
 * value for every other stroke, and the mint action skips an empty
 * `permission-*` input, so every other stroke's token is what it was before
 * this row. `REFUSED_PATH_FAMILIES` refuses every other `actions/*` path, and
 * `validate.mjs --self-test` pins that the dispatch call,
 * `run_rerun_failed`'s re-run call and `version_pr_runs_approve`'s approve
 * call (below) are the only three the table reaches.
 * The dispatch answers 204 with no body, so the run it starts
 * is read back by the SEAT (`dispatch.mjs`): the newest `workflow_dispatch`
 * run of that file created since the dispatch.
 *
 * ## The second row whose token carries `actions: write` — `run_rerun_failed`
 *
 * `POST /repos/{repo}/actions/runs/{run_id}/rerun-failed-jobs` starts a new
 * ATTEMPT of a completed run in which the jobs that failed or were cancelled,
 * and the jobs that need them, run again, and the jobs that passed are carried
 * over as they were. Measured on run 39713789453's attempt 2: the passed jobs
 * were listed at once as `completed`, keeping attempt 1's start times; the failed
 * shard was listed at once and started two seconds later; and the aggregate
 * job that needs every shard was listed only when its need finished, 16
 * minutes later. It spends the `actions: write` `workflow_dispatch` spends, so
 * it is fenced the same way. These are the seven fences:
 *
 *   - the WORKFLOW: the run's `path` is one the stroke's REPOSITORY lists in
 *     `RERUN_FAILED_WORKFLOWS_BY_REPO`, a reviewed allowlist keyed by
 *     repository, matched whole and joined only by a PR that adds the path
 *     here. A path one repository lists is refused on every other, and a
 *     repository with no entry re-runs nothing. Each entry but objectstack's
 *     `ci.yml` is a READ-ONLY check workflow (the definition sits on the
 *     list) — never a request-time input, since the payload carries no key
 *     that names a workflow;
 *   - the EVENT: the run's `event` is `pull_request` — a push, merge-group,
 *     schedule, release or `workflow_dispatch` run is refused;
 *   - ONCE: the run's `run_attempt` is 1. A second failure is real, and a
 *     re-send after a landing meets attempt 2 here and is refused;
 *   - FAILED: the run is `completed` with `conclusion` `failure`, or
 *     `cancelled` where EVERY cancelled job was ended by its own time limit, and
 *     in either case no later run of the workflow stands on the same head.
 *     GitHub gives a run the word `cancelled` for both, so the proof is what it
 *     wrote on that job's check run (`rerunCancelCauses`): never a duration,
 *     never a step that still reads `in_progress`. A job that a person or a
 *     newer run stopped is a refusal by name, beside a job at its limit too.
 *     A cancel can also leave NO mark on any job: run 53212721342 was replaced
 *     while only its aggregate job ran, and that job ended `success`. So the
 *     later run is looked for itself (`rerunLaterRuns`), for a run that reads
 *     `failure` too, since a re-run would
 *     cancel it through the concurrency group: `ready_for_review` and
 *     `reopened` start one on the same head, where the head fence holds.
 *     ⚠️ A PERSON's cancel in that same window cannot be proven from the jobs:
 *     such a run, with a job at its limit before it, is re-run.
 *     Measured on nine runs of `ci.yml` whose attempt 1 read `cancelled` (run
 *     48169793335 the first): every job at its limit ran again, and a job that
 *     needed one read `skipped` or `failure`, never `cancelled`;
 *   - the HEAD: the run's `head_sha` is its pull request's CURRENT head. The
 *     pull is the run's `pull_requests[0].number`, and its head is read with
 *     the pull's own `GET /repos/{repo}/pulls/{n}`, never from the copy the
 *     run embeds. A stale head's re-run checks a head the pull no longer
 *     has, and where the workflow's concurrency group is keyed by the pull
 *     number and cancels in progress on `pull_request` (objectstack's
 *     `ci.yml` and `check-links.yml`), it cancels the current head's run. A run with no
 *     `pull_requests` entry (a fork pull request's run, or the field empty)
 *     is refused by name;
 *   - ALONE: a stroke carrying it carries exactly that one action (`alone`),
 *     so the wider token serves one request;
 *   - the GRANT: `actions: write` is minted for that stroke alone, through the
 *     `STROKE_SCOPED_PERMISSIONS` output `workflow_dispatch` already uses — the
 *     validator writes `permission_actions=write` for either op's stroke and an
 *     empty value for every other, so the workflow names neither op.
 *
 * The payload is `run_id` and nothing else: no workflow, attempt, job or
 * debug-logging key exists for it, and the POST carries no body. The first
 * five fences are facts about the RUN and its pull, not the request, so the
 * EXECUTOR judges them (`RERUN_FAILED_FENCES`) on
 * `GET /repos/{repo}/actions/runs/{run_id}` and then the pull's
 * `GET /repos/{repo}/pulls/{n}`, the last two reads before the POST. A run
 * that changed between the seat's request and the relay's run, for example
 * re-run by a person meanwhile, or a pull that a push moved on, is refused
 * THERE with zero writes. The seat's wrapper (`scripts/pm/rerun-failed.mjs`)
 * reads the same five before it dispatches. That is an early refusal naming
 * the fence that fails, and it never replaces the executor's.
 *
 * The 201 the POST answers is an acceptance, not a landing. The executor reads
 * the run again until it shows `run_attempt` 2, then that attempt's job list,
 * and the action LANDS only on what `rerunFailedReadBack` judges there. Every
 * job that failed or met its time limit in attempt 1 and is listed in attempt 2 must be
 * `queued` or `in_progress`, and at least one must be. A failed job not yet
 * listed is NAMED, not failed: a job is created when its needs finish
 * (measured above). A read-back that never sees attempt 2 inside its window is
 * a FAILED action, never a success. `REFUSED_PATH_FAMILIES` carves out exactly
 * `runs/{digits}/rerun-failed-jobs`; the whole-run `rerun`, a job's `rerun`,
 * cancel, delete, logs, caches, artifacts, secrets and variables all stay
 * refused, and `validate.mjs --self-test` pins each.
 *
 * ## The third row whose token carries `actions: write` — `version_pr_runs_approve`
 *
 * `POST /repos/{repo}/actions/runs/{run_id}/approve` releases a run GitHub
 * holds at `action_required` (GitHub's permission ledger: `actions` write,
 * server-to-server, no additional permission). The Version Packages pull is
 * opened and force-pushed by `release.yml`'s `version-pr` job as
 * `github-actions[bot]`, and each fresh head's `pull_request` runs are held
 * there until someone with write releases them (measured on the open pull's
 * head: 13 runs, each `status` completed with `conclusion` action_required).
 * The maintainer's ruling, quoted in the card that added the row:
 * 「座席加一个只能用在版本 PR 上的"批准检查"工具。合并和发布仍然只能由您操作。」
 * So the row releases those runs and nothing else, and it decides nothing
 * about a release: merge, queue, auto-merge, the `release` environment's
 * deployment review and every publish stay AGENTS.md Prime Directive #15's.
 *
 * The payload is `pull` and nothing else. The fences, the request builder,
 * the read-back judge and the batteries live in `version-pr-runs.mjs`, whose
 * header is the authority; in short:
 *
 *   - the PULL, read with its own `GET /repos/{repo}/pulls/{n}`: open, head ref
 *     `changeset-release/main` on the target repository itself (never a fork),
 *     title opening `chore: version packages`, authored by `github-actions[bot]`;
 *   - each RUN, listed by the pull's current head: held at `action_required`,
 *     `event` `pull_request`, `head_sha` that head;
 *   - every other pull, run, event and approval is refused by name, with zero
 *     requests sent — at the seat (`dispatch.mjs`) and again at the executor;
 *   - ALONE, and the GRANT: `actions: write`, minted for that stroke alone
 *     through `STROKE_SCOPED_PERMISSIONS` as for the two rows above, so the
 *     workflow names no op;
 *   - LANDED: every approved run reads back off `action_required`.
 *
 * The row's descriptor spells the approve path with `VERSION_PR_RUNS_RUN_SLOT`
 * where the run id goes; the executor fills it once per run it fenced, and
 * `REFUSED_PATH_FAMILIES` carves out exactly `runs/{digits}/approve` (and that
 * slot), so the whole-run `rerun`, cancel, delete and `pending_deployments`
 * stay refused.
 *
 * ## The one row that reorders the merge queue — `pr_enqueue_front`
 *
 * `enqueuePullRequest(input: { pullRequestId, jump: true, expectedHeadOid })`
 * puts a pull at the FRONT of its base's merge queue. It does not move a pull
 * that is ALREADY queued: GitHub answers "Pull request is already in the
 * queue", nothing changes and the row reads FAILED (read on #48385 in relay run
 * 53286353205, 2027-01-02). So the front is asked for with the enqueue
 * itself, while the pull is not queued. Jumping rebuilds every merge group behind it (GitHub's
 * own documentation of the option), and it is an ADDITIONAL repository
 * permission above write ("Jump to the front of the queue", a custom-role
 * permission an admin holds by default), so the row is fenced like
 * `run_rerun_failed` and spends a grant only it and `pr_dequeue` spend:
 *
 *   - the GRANT: `merge-queues: write`, minted for that stroke alone through
 *     `STROKE_SCOPED_PERMISSIONS`, as `actions` is; `contents` and
 *     `workflows` are its `alsoSpends`, the literal grants `automerge_enable`
 *     already spends to enqueue (a pull changing `.github/workflows/**` is
 *     enqueued only by a token carrying `workflows`). Whether the App
 *     installation holds the grant, and whether GitHub honours `jump` for an
 *     App token holding it, is NOT MEASURED until the first live stroke: an
 *     installation without it fails the mint with zero writes, and an answer
 *     that queues the pull without the jump is a FAILED action (below);
 *   - ALONE: a stroke carrying it carries exactly that one action;
 *   - the HEAD: `expected_head_sha` is REQUIRED and full-length, judged
 *     against the pull's own GET and sent as `expectedHeadOid`, so a push
 *     between the seat's ACCEPT and the relay's run is refused twice — by the
 *     fence, then by the platform;
 *   - the PULL (`ENQUEUE_FRONT_FENCES`, judged by the executor on its own
 *     reads immediately before the mutation): open, not a draft, its head the
 *     expected one, not the Version Packages pull (`changeset-release/*`
 *     head or a `chore: version packages` title, AGENTS.md Prime Directive
 *     #15), no governed path in its whole file list (`governedPathsIn`: a
 *     governed pull's place in the queue stays a human's), and at most
 *     `HUMAN_MERGE_LINE_THRESHOLD` changed lines (AGENTS.md §7's third class)
 *     unless an authorised approval lifts that line (`enqueueFrontSizeLift`,
 *     below);
 *   - the QUEUE (`MERGE_QUEUE_READ_QUERY`, the pull's base): the base has a
 *     queue, the entry list is read whole, and no entry is already jumped — one
 *     jumped pull per repository at a time, a second refused while the first is
 *     still queued, the pull itself included.
 *
 * The 200 is an acceptance, not a landing: the executor re-reads the queue
 * and the action LANDS only on `enqueueFrontReadBack` — the pull's entry
 * listed with `jump` true and no entry ahead of it. An entry listed without
 * the jump, or behind another, is a FAILED action whose sentence says the
 * pull IS queued and was not jumped (⛔ never re-sent: GitHub refuses a pull
 * that is already queued, above). GraphQL
 * errors — "Resource not accessible by integration" is the grant missing —
 * are a FAILED action with nothing changed. The queue read is a GraphQL
 * query, a read: unpaced, like every GET. WHEN a seat may send the stroke is
 * pm-dispatch's rule (`references/landing-operations.md`), never this table's.
 *
 * The SIZE lift (`enqueueFrontSizeLift`; the queue card's item 2): a pull
 * over the line may be jumped only when the approval that lets it land at all
 * already stands, read by the executor immediately before the mutation from
 * the pull's own reviews (`GET /repos/{repo}/pulls/{n}/reviews`, one page at
 * the endpoint's maximum — a full page is a truncated SUBSET and lifts
 * nothing) through the queue guard's `authorizedApprovalVerdict` (latest
 * decisive review per reviewer, an account in `GOVERNED_APPROVERS`, not
 * dismissed). Two ways and no third:
 *
 *   - ON THE HEAD: one such APPROVED review's `commit_id` is the pull's
 *     current head;
 *   - CARRIED: such an approval stands on an EARLIER commit, and the action
 *     names `approval_comment`, a comment on THIS pull whose author is in
 *     `GOVERNED_APPROVERS` and whose text carries the current head (seven or
 *     more leading hex characters of it) — the maintainer's confirmation that
 *     the approval carries to this head. The comment is read by its own GET
 *     (`/repos/{repo}/issues/comments/{id}`); a comment on another pull, by
 *     another author, or naming another head lifts nothing. Nor does one with
 *     a seat signature (`LANE@ACCOUNT · ACCOUNT · SESSION`, or an old `LANE#N` one) on ANY line, not only the first:
 *     an authorised account is agent-operated too (AGENTS.md Prime Directive
 *     #14), and a seat's knock or record quoting the head is no confirmation
 *     by the maintainer's own hand.
 *
 * The approval stays the maintainer's: the relay reads it and never gives
 * one. The governed fence, the one-jump fence and the jump reasons are
 * untouched by the lift.
 *
 * ## The one row that takes a pull OUT of the merge queue — `pr_dequeue`
 *
 * `dequeuePullRequest(input: { id })` removes a pull's entry from its base's
 * merge queue; every group behind it rebuilds. `automerge_disable` does not
 * do this (its own section above), so before this row only the maintainer's
 * hand could. The queue card (item 1) fences it to three CAUSES, named by the
 * action's `cause` and judged by the executor on its own reads immediately
 * before anything is written (`DEQUEUE_FENCES`). A fourth, `stopped-job`, is no
 * stroke's to name; it stands after the three:
 *
 *   - `conflict`: the pull's own GET reads `mergeable_state` `dirty` — the
 *     entry conflicts with its base (`unknown` or a null `mergeable` is not
 *     judged: re-read the pull and send again);
 *   - `own-failure`: the entry's queue build failed — its entry reads
 *     `UNMERGEABLE`, or its merge-group commit's check rollup reads `FAILURE`
 *     or `ERROR` (`DEQUEUE_QUEUE_READ_QUERY` reads both); a rollup the token
 *     cannot read is null, and null is refused, never a pass. WHOSE change
 *     failed is the three-fact test of `landing-operations.md`, which no read
 *     here can run: the seat states it in `reason`, and the audit comment
 *     carries it;
 *   - `seat-asks`: the pull's LANDING seat asks. The landing seat is the one
 *     the pull's own body names in its signed trailer (`<!-- signed: LANE@ACCOUNT ·
 *     ACCOUNT · SESSION -->` on its last non-empty line, `readPrBodyTrailer`);
 *     a body whose trailer names no seat is refused. The proof is a fleet
 *     comment on the pull whose first non-empty line is a seat signature
 *     naming `payload.session` AND that same seat and account. Another seat's
 *     signed comment — a review record, a triage knock, the queue seat's own
 *     jump or ejection comment — answers nothing, and the relay's own audit
 *     comments open with no signature. `payload.session` is still the
 *     sender's own word: the fence binds it to the seat the pull names, it
 *     does not prove who typed it.
 *
 *   - `stopped-job` (`STOPPED_JOB_CAUSE`): a job of the entry's own merge group
 *     stands still in one step. Only `scripts/ci/end-lost-machine-group.mjs`
 *     names it, by calling `dequeueAction` itself: the validator refuses it in a
 *     payload, and a request without `dequeue.stopped` is refused here. The
 *     relay reads that job again, last before the comment: it is still in
 *     progress, on the same step with the same start, for at least
 *     `STOPPED_STEP_FLOOR_MS`, in the group whose head is the entry's
 *     `headCommit`. The floor alone cannot tell a stopped step from a slow one:
 *     that proof is the script's, from the step's usual times or its time
 *     limit, and `reason` carries it.
 *
 * Beside the cause, the pull is open, its head is `expected_head_sha` (a push
 * after the seat's reading may have fixed what it read), it is not the
 * Version Packages pull, its base has a queue read whole, and the queue lists
 * it. A fence that fails is refused with nothing written, exit 5.
 *
 * ONE audit comment per use, and before the mutation: once the fences hold,
 * the executor posts `dequeueAuditBody` on the pull — the session, the cause,
 * what the relay read for it and the seat's `reason` — and sends the mutation
 * only when that comment answered 201. A use with no audit comment never
 * leaves; a comment whose mutation then fails says so on the run's row.
 *
 * The grant: `merge-queues: write`, minted for this stroke alone through
 * `STROKE_SCOPED_PERMISSIONS`, as for the jump; `contents`, `issues` and
 * `pull-requests` are its literal `alsoSpends`, the last two for the audit
 * comment: on a pull request a token with `issues: write` and
 * `pull-requests: read` answered it 403 (#48086). The two workflows that take a
 * pull out by themselves (`merge-queue-eject.yml`, `merge-queue-lost-machine.yml`)
 * mint what this row spends, and their self-tests pin it. Whether `dequeuePullRequest`
 * needs the merge-queue grant at all, or what an App token without it
 * answers, is NOT MEASURED until the first live stroke — nor is the reading
 * that an entry's `headCommit { statusCheckRollup }` is its merge-group
 * commit's rollup (the `own-failure` cause's second half; the audit comment
 * prints the rollup it read, so the first such stroke measures it): the row mints it so
 * that the door works once the maintainer grants it, an installation without
 * it fails the mint with zero writes, and GraphQL errors on the mutation are
 * a FAILED action naming the grant. Travels alone.
 *
 * The 200 is an acceptance, not a landing: the executor re-reads the queue
 * every `DEQUEUE_POLL_MS` for up to `DEQUEUE_WINDOW_MS` and lands only when
 * the pull is no longer listed (`dequeueReadBack`) AND its own GET reads it
 * still open with `merged` false (`dequeuePullAfter`) on two reads one poll
 * apart — out of the queue and not landed, the two readings
 * `readings-queue.md` asks for, whose removal and `merged` arrive seconds
 * apart in either order. A pull that
 * left by MERGING inside the window is a FAILED action naming the merge; one
 * closed unmerged is FAILED too. A read-back that still lists it after the
 * window is a FAILED action, UNCONFIRMED — ⛔ a 200 is never trusted alone. WHEN a seat may send it is pm-dispatch's rule
 * (`landing-operations.md`), never this table's.
 *
 * ## A workflow's inputs are CLOSED per file — `WORKFLOW_DISPATCH_INPUTS`
 *
 * An input picks which of a workflow's lanes the run takes, so the inputs are
 * part of the allowlist, never a value a seat chooses: each allowlisted file
 * carries its ONE inputs object beside its name, and a file joins the list by
 * the PR that spells both here. `null` is a workflow that declares no inputs —
 * the platform refuses inputs on such a workflow, so an action naming it
 * carries no `inputs` key. An object is the exact `inputs` an action naming
 * that file must carry: every key, every value, nothing beside it — a missing
 * key, another value or any other key is refused by name with zero writes.
 * The seat SPELLS the inputs rather than having them filled in, so a payload
 * says which lane it starts and a stroke that does not say so is refused; the
 * request body is built from this table, never from the action, so what
 * leaves is this spelling even where the two would differ.
 *
 * `release.yml` is on the list for its bookkeeping lane alone (the maintainer's
 * ruling, comment 6139629628, item 5: a seat refreshes the Version Packages PR
 * through the relay after each fix lands on `main`). Its entry is
 * `{ refresh_version_pr: true }`: the `version-pr` job runs on a dispatch
 * carrying it, and `release-integrity`, `stale-prompts`, `full-battery` and
 * `publish` refuse such a dispatch in their own `if:` (`docker` runs only on a
 * publish `release-integrity` or `publish` reports). `force` is not in the
 * entry and `refresh_version_pr: false` is not its value, so the
 * publish-repair lane — a dispatch WITHOUT `refresh_version_pr` — is
 * unreachable from the relay. `validate.mjs --self-test` reads the workflow
 * from disk: it pins every input here declared there, and evaluates every
 * job's `if:` for the relay's dispatch, so a guard edited there, or a job
 * added there, that the dispatch would start reds that self-test.
 *
 * On the wire every value is a STRING (`dispatchInputsOnTheWire`): `"true"`
 * is the spelling measured to start the bookkeeping lane alone (runs
 * 38351525685 and 38357219168, each answering `Version PR maintenance` success
 * and the other five jobs skipped). A JSON boolean on that endpoint is not
 * measured, so it is never sent.
 *
 * ## The two workflows the relay starts on ANOTHER repository — cloud's `deploy-staging.yml` and `test.yml`
 *
 * cloud's staging is deployed by hand only (the cost ruling in the head
 * comment of cloud's `.github/workflows/deploy-staging.yml`), so a card whose
 * acceptance needs a staging reading after its merge waited on the maintainer
 * to start that run. The account owner's word on the seat's proposal to list
 * the file, verbatim as the body of issue 32409 records it: 「同意立卡」. Its
 * entry is `{ apps: 'affected' }` — the file's default, the lane whose `decide`
 * job deploys only the apps changed since the last successful deploy, so a run
 * with nothing changed is one short job. A named app list and every other
 * value or input are refused by name, as for `release.yml`. Production is not
 * reachable from it: cloud rebuilds production from `v*` tags alone
 * (`deploy-cloud-prod.yml`).
 *
 * `test.yml` is cloud's own test workflow. Its entry is `{ force_tests: true }`
 * — the forced full battery that cloud's release gate wants on the exact commit
 * a production tag names. The maintainer's choice on issue 44506, verbatim:
 * 「以后允许，限主干最新版」. So the ref stays `main`, and a seat sends it only
 * for a production candidate that is main's head; any other candidate is
 * started by a person. It deploys nothing: the tag, the production deploy and
 * the environment approval stay the maintainer's.
 *
 * The entries are keyed by repository (`WORKFLOW_DISPATCH_BY_REPO`): the stroke
 * names `repo: objectstack-ai/cloud`, so its token is minted for that ONE
 * repository with `actions: write`, exactly as an objectstack dispatch is for
 * objectstack — no second repository, `transfer` stays the only widening of
 * reach. The installation must cover cloud with that grant; a gap fails the
 * mint, or answers the POST 403, with zero runs started. Before this table
 * was keyed, a file name was judged with no repository, so a name this
 * repository lists was dispatchable on any repository that had a file of
 * that name — the key closes it both ways.
 *
 * READING UNVERIFIED: this checkout cannot read cloud, so an input's name and
 * default are its card's stated facts, not a reading of the file, and the
 * self-test pins the table, never cloud's file. The platform answers an input
 * the file does not declare with a 422 — a FAILED action, nothing started —
 * and the seat's read-back of the run (`dispatch.mjs`) is the first
 * measurement. WHEN a seat may send it is pm-dispatch's rule
 * (`references/landing-operations.md`), never this table's.
 *
 * ## The one row whose token reaches a SECOND repository — `transfer`
 *
 * GitHub's `transferIssue` mutation (GraphQL only; REST has no transfer
 * endpoint) needs `issues: write` on the repository the card is in AND on the
 * one it moves to, so a transfer stroke's token is minted for both. That is
 * the only widening of the token's repository reach the relay makes (the one
 * per-stroke widening of its permissions is the `actions` grant of
 * `workflow_dispatch` and `run_rerun_failed`, above), and it is fenced four ways: the target is
 * a closed enum — `TRANSFER_TARGETS`, the fleet's governed-repository roster
 * reused from `check-governed-merges.mjs`, never a second roster and never
 * free text; the target is never the source; a stroke carrying a transfer
 * carries transfers alone, to ONE target; and the executor gates the sender on
 * BOTH repositories before the first write. Every other op keeps the
 * single-repository token — `validate.mjs` computes the list the workflow
 * mints for (`tokenRepositoriesOf`) and its `--self-test` pins both halves.
 * The mutation never sets `createLabelsIfMissing` (GitHub's default is false):
 * a label with no same-named label on the target is dropped, never created
 * there. Comments and assignees travel with the card and the old URL
 * redirects — GitHub's documented transfer semantics.
 *
 * ## The two rows that write an issue's hierarchy — `sub_issue_add` and `sub_issue_remove`
 *
 * An epic's queue is its parent's open sub-issues, and the half-state patrol
 * reads a parent's `sub_issues_summary`; the link both reads see is written by
 * `POST /repos/{o}/{r}/issues/{parent}/sub_issues` and taken back by
 * `DELETE /repos/{o}/{r}/issues/{parent}/sub_issue`, each with the body
 * `{ sub_issue_id }` — the child's REST `id`, never its number (GitHub's REST
 * OpenAPI description, operations `issues/add-sub-issue` and
 * `issues/remove-sub-issue`, read 2026-10-29). GitHub's permission ledger (the
 * file cited below) lists both under `issues: write`, server-to-server, with
 * no additional permission, so both rows spend `issues`, a literal grant on
 * every stroke: the mint widens nothing, and neither row travels `alone`.
 *
 * The payload carries two issue NUMBERS — `issue` the parent, `sub_issue` the
 * child — and never an id: the executor resolves the child's `id` from the
 * child's own `GET /repos/{o}/{r}/issues/{child}`, the read its fences need
 * anyway, so the action speaks the vocabulary every other row speaks and a
 * seat never hand-copies an opaque id. An action naming one issue as both is
 * refused by the validator (`distinct`). `replace_parent`, the add endpoint's
 * flag that moves a child off its current parent, is never sent: a move is a
 * remove from the old parent and an add to the new one, two actions a seat
 * names.
 *
 * The fences (`SUB_ISSUE_FENCES`) are facts about the two cards, so the
 * EXECUTOR judges them on its own reads immediately before the write
 * (`subIssuePreflight`, `execute.mjs`) — a card moved, or a link another actor
 * wrote, between the seat's request and the run is refused there with zero
 * writes:
 *
 *   - PARENT and CHILD: each number answers `GET /repos/{o}/{r}/issues/{n}`
 *     as an issue — never a pull request — on the stroke's own repository (a
 *     transferred card answers from its new home and is refused by name), the
 *     child with an integer `id`;
 *   - FREE (`sub_issue_add`): the child's own
 *     `GET /repos/{o}/{r}/issues/{child}/parent` answers 404 (no parent —
 *     measured 2026-10-29: "No parent issue found"; the issue's own answer
 *     omits `parent_issue_url` then, so absence is read on this endpoint,
 *     never inferred from a missing field) or this parent. A child under
 *     ANOTHER parent is refused naming it; one under THIS parent is a measured
 *     no-op — nothing sent, landed only when the parent's list reads it back;
 *   - LISTED (`sub_issue_remove`): the parent's own sub-issue list
 *     (`GET /repos/{o}/{r}/issues/{parent}/sub_issues`, every page) lists the
 *     child's `id`. A child it does not list is refused, never sent as a
 *     DELETE the platform might answer either way.
 *
 * The write's answer is an acceptance, not a landing: the action LANDS only
 * on `subIssueReadBack` — the parent's list, read whole after the write,
 * lists the child's `id` (add) or no longer does (remove), re-read inside a
 * bounded window. A list that never settles is a FAILED action saying
 * UNCONFIRMED: read the parent, ⛔ never re-send. Neither row carries prose or
 * creates or moves a card, so neither is content-creating for rule ⑤ nor
 * annotated, and neither carries a `body` the seat reads back — the
 * executor's read-back IS the confirmation, as for `pr_update_branch`.
 * `validate.mjs --self-test` pins both rows, the fences and the read-back's
 * judgment; `execute.mjs --self-test` pins the reads, the one write, every
 * refusal and the landing.
 *
 * ## The rows that write a security advisory — no advisory text on a public surface
 *
 * Private vulnerability reporting is on for this repository, and GitHub lets
 * only an administrator, a security manager or an advisory's own
 * collaborators see an unpublished advisory. A seat account must not write to
 * GitHub itself (the suspension `fleet-token.mjs` records), so a seat files a
 * finding and moves its state through the relay, and reads the advisory under
 * its own account once it is a collaborator — a read a cloud seat turned out
 * unable to make, so it reads through the relay too, sealed (`advisory_read`,
 * the next section). The maintainer's scope, verbatim
 * as the body of issue 29160 (the card that filed these rows) records it:
 * 「按这个范围更新 #29160：上报正文经中继并读事件文件，加人、接受、关闭只改状态，读取用席位自己的账号，发布留给我。先测令牌。」
 * Its clause 「发布留给我」 is SUPERSEDED. Told that the relay did not let an
 * advisory be set to published, so the seat had handed over a list to publish
 * by hand, the maintainer ruled, verbatim as the body of issue 30110 records it:
 * 「中继不允许把公告设为已发布 ，立卡解决」. WHAT is published is unchanged and
 * stays the maintainer's, by the standing rule 「哪些高危要发布应该在我版本发布前决策吧」:
 * the maintainer decides the list before each release, and the relay only
 * carries out a list the maintainer approved — the seat's half of that lives
 * in pm-dispatch's `references/security-findings.md`, never here.
 *
 *   row                          request                                         the payload carries
 *   `advisory_report`            `POST …/security-advisories/reports`            `summary`, `description`; optional `severity`, `cwe_ids`
 *   `advisory_create`            `POST …/security-advisories`                    the report's keys, and `packages`
 *   `advisory_collaborators_add` `GET`, then `PATCH …/security-advisories/{id}`  `ghsa_id` and logins
 *   `advisory_versions`          `GET`, then `PATCH …/security-advisories/{id}`  `ghsa_id` and `versions`: package, range, patched versions; optional `drop`: packages
 *   `advisory_state`             `GET`, then `PATCH …/security-advisories/{id}`  `ghsa_id` and `draft`, `closed` or `published`
 *   `advisory_severity`          `GET`, then `PATCH …/security-advisories/{id}`  `ghsa_id` and `severity`: `critical`, `high`, `medium` or `low`
 *
 * `advisory_create` is the maintainer's naming of a second way in, verbatim
 * as the body of issue 29410 records it: 「立一张 skills 卡，我现在就派发，然后你再试」.
 * GitHub caps the NEW private reports an account files per day, and every
 * relay report is filed as the one App, so the whole fleet's reports share
 * one quota. Creating an advisory is the repository's own act, not a report:
 * the endpoint takes the same `repository-advisories: write` grant and
 * creates the advisory in `draft` directly — the state a report reaches only
 * once accepted. That the App's token may create one, and that the cap on
 * reports does not reach it, are documentation readings the first live run
 * confirms (below).
 *
 * Publishing a fixed advisory is three strokes, each alone. A fixed advisory
 * here is `closed` once its fix merges, so `advisory_state` first moves it back
 * to `draft` (the reopen); `advisory_versions` then sets each affected
 * package's vulnerable range and patched versions; and `advisory_state` last
 * moves it to `published`. The versions row carries NO prose: its keys
 * beside the id are `versions`, a capped list of closed entries, each exactly
 * `package` (`NPM_PACKAGE_SHAPE`), `vulnerable_version_range`
 * (`ADVISORY_VERSION_RANGE_SHAPE`: one comparator, or a lower bound then an
 * upper bound, each an operator, one space and a release version or a
 * pre-release of one, `17.0.0-rc.6` — GitHub's guide to affected versions
 * admits one and orders it before its release — never a build tag) and
 * `patched_versions` (`ADVISORY_PATCHED_VERSIONS_SHAPE`: one to
 * `MAX_ADVISORY_PATCHED_VERSIONS` release versions, a comma and a space
 * between), and an optional `drop`, a capped list of npm names the action
 * removes from the advisory. `advisoryVersionEntryFailure` judges each entry,
 * and also refuses a pair whose bounds do not rise and a patched version
 * inside its own range, both by semver precedence (`compareAdvisoryVersions`);
 * the validator refuses a `drop` name that is no npm name, named twice, or
 * also set by `versions` (`advisoryDropOverlap`) — by its position, ⛔ never
 * its name. A drop never empties the list: `versions` names at least one
 * entry, and the list the PATCH leaves is exactly those entries. Its
 * PATCH body is `{ vulnerabilities }` alone: per entry the npm ecosystem, the
 * name and the two version strings, never a vulnerable function, and never
 * the `drop`, which is the fence's and the read-back's.
 *
 * `published` is reached by ONE row and ONE transition: `advisory_state`, from
 * `draft` alone, and only once the executor's own GET reads at least one
 * `vulnerabilities` entry, every one in the versions row's spelling (the
 * `versions` fence, `ADVISORY_FENCES`) — the versions are set first — and a
 * description that is text or none and carries no seat signature line (the
 * `notes` fence, `advisoryNoteSectionCount`: every `advisory_note` section
 * opens with one, and none belongs in public text, so a section whose stamp
 * or body was edited away is still seen). A publish makes the whole
 * description public, so the working text is replaced first
 * (`advisory_rewrite`); the refusal names the count and no byte of the text.
 * The fence proves the description holds no seat note, not that a rewrite
 * happened. Its window is the row's one read: a note landing between that GET
 * and the PATCH is published, because `advisoryStateReadBack` judges the state
 * and the versions, never the description. No other
 * field takes it as a value, and no body but the executor's `{ state }` can
 * carry it: the report's and the draft's bodies are the row's, holding no state
 * (the endpoint creates a draft and takes none), the versions row's is its
 * entries alone, and the other two PATCH bodies are the executor's
 * (`validate.mjs --self-test` pins every one). Editing a PUBLISHED or withdrawn
 * advisory's text, removing a collaborator, the CVE request and the temporary
 * fork are out of reach of every row; APPENDING a note to an unpublished
 * advisory's description is one row's alone, sealed inbound (`advisory_note`),
 * and REPLACING an unpublished advisory's summary and/or description is one
 * row's alone, sealed the same way (`advisory_rewrite`, the last of these
 * sections); reading an advisory's text is one row's alone,
 * which seals it (`advisory_read`, the next section); and listing advisories is
 * one row's alone too, narrowed to the two open states and five fields per advisory
 * and sealed the same way (`advisory_list`, the section after it):
 * `REFUSED_PATH_FAMILIES` refuses each `security-advisories` path but one
 * advisory's (`ADVISORY_PATH_SHAPE`), the reports endpoint
 * (`ADVISORY_REPORTS_PATH_SHAPE`), the bare collection
 * (`ADVISORY_CREATE_PATH_SHAPE`) and the listing's own page of it
 * (`ADVISORY_LIST_PAGE_PATH_SHAPE`), and the self-test pins that the
 * collection is reached by `advisory_create`'s `POST` and `advisory_list`'s
 * `GET` alone.
 * A draft names its affected packages and nothing else of them: each is one
 * `vulnerabilities` entry, the npm ecosystem and the name
 * (`ADVISORY_CREATE_ECOSYSTEM`, `NPM_PACKAGE_SHAPE`), with no version range,
 * vulnerable function, credit, CVSS vector, CVE id or private fork.
 *
 * What may NOT cross. The relay's run log and step summary are public, so:
 *
 *   - the payload never rides a step's `env:` — GitHub prints a step's
 *     environment into the log — and `validate.mjs` and `execute.mjs` read
 *     `client_payload` from the event file (`$GITHUB_EVENT_PATH`) for EVERY
 *     op, so a report's or a draft's `summary` and `description` travel in the
 *     payload and are printed nowhere;
 *   - a refusal names the key and the byte count and ⛔ never echoes a value:
 *     `summary` and `description` are `str` fields, which never echo, and the
 *     other advisory fields are `quiet` (`FIELDS`), so a value that fails is
 *     described by its type and size alone — a value in the wrong key may be
 *     prose;
 *   - the executor prints no field of an advisory's answer but its id, its
 *     `state` and the logins `collaborating_users` names, each only in its own
 *     shape (`advisoryPrintable`), and the platform's `message` only when it
 *     is one the relay knows (`ADVISORY_PLATFORM_MESSAGES`) — never a
 *     summary, a description, a vulnerability, a credit, a CVE or CWE, a URL
 *     or the answer's body. Of the versions it prints COUNTS alone — entries
 *     and packages, never a name or a version, which are the unpublished
 *     advisory's until the publish. `advisoryReportLandedText`,
 *     `advisoryCreateLandedText`, `advisoryLandedText`,
 *     `advisoryVersionsLandedText`, `advisoryStateLandedText`,
 *     `advisorySeverityLandedText` and `advisoryFenceText` are the only
 *     spellings of an advisory row. Of a severity it prints that the answer
 *     stores the one sent, ⛔ never the word (`advisory_severity`, below). An id
 *     exposes no content, but it is public in the log. A draft's package names
 *     and the versions row's entries and `drop` names are `quiet` too: a
 *     refusal never echoes one, and a `drop` name is spoken of by its position
 *     in the action (`drop[1]`) alone.
 *
 * The executor's six paths (`execute.mjs`, in the shape of the hierarchy rows'):
 *
 *   - `advisory_report` is one POST of the row's body. It LANDS on a 2xx
 *     whose answer carries a `ghsa_id` (`advisoryReportReadBack`); the row and
 *     a notice annotation name that id, and the seat is done — the App is the
 *     submitter, so the finding seat is not a collaborator on its own, and
 *     `advisory_collaborators_add` adds one only when a maintainer asks for it;
 *   - `advisory_create` is one POST of the row's body to the collection, and
 *     nothing is read first. It LANDS on a 2xx whose answer carries a
 *     `ghsa_id` and reads state `draft` (`advisoryCreateReadBack`); a 2xx
 *     without an id is UNCONFIRMED and one in another state FAILED, neither
 *     ever re-sent. The row and a notice annotation name the id, and the seat
 *     is done, exactly as after a report;
 *   - `advisory_collaborators_add` reads the advisory first (`ADVISORY_FENCES`,
 *     judged by `advisoryPreflight` on the executor's own `GET`) and refuses
 *     with nothing sent unless the read answers 200 with the advisory the
 *     action names in `triage` or `draft` (`ADVISORY_OPEN_STATES`). The logins
 *     are compared case-insensitively (`advisoryCollaboratorPlan`): nothing
 *     missing is a no-op with nothing sent; otherwise the PATCH sends the
 *     EXISTING logins plus the missing ones, so the merge holds whether the
 *     platform replaces the list or merges it. It LANDS only when the answer
 *     lists every login sent (`advisoryReadBack`);
 *   - `advisory_versions` reads the advisory the same way and refuses with
 *     nothing sent unless it reads `draft` (`ADVISORY_VERSIONS_STATES`) and the
 *     `versions` fence holds. The PATCH REPLACES the whole list — GitHub's own
 *     example of the call: "To add vulnerable versions, include existing
 *     versions in the array" — so every package the advisory already lists
 *     must be one the action names, set by `versions` or removed by name in
 *     `drop`, so a silent drop stays impossible; every `drop` name must be a
 *     package the advisory lists; and no listed entry may be another
 *     ecosystem's, nameless, or carry `vulnerable_functions`, which this row
 *     does not write and the PATCH would drop. It LANDS only when the answer,
 *     still `draft`, lists exactly the entries sent and no dropped package
 *     (`advisoryVersionsReadBack`);
 *   - `advisory_state` reads the advisory the same way and refuses an illegal
 *     transition with nothing sent (`ADVISORY_TRANSITIONS`: `draft` from
 *     `triage` — the accept — or from `closed` — the reopen; `closed` from
 *     `triage` or `draft`; `published` from `draft` alone, through the
 *     `versions` and `notes` fences; nothing from `published` or `withdrawn`, and a state
 *     the table does not name fails closed). Its PATCH body is `{ state }` and
 *     nothing else, and it LANDS only when the answer shows that state
 *     (`advisoryStateReadBack`) — a publish only when the published answer
 *     also lists exactly the entries the preflight read: the advisory read back
 *     as `published`, with the versions it was sent. A landed publish alone
 *     earns a notice annotation naming the id (`relayAdvisoryAnnotationMessage`,
 *     `dispatch.mjs`): it is public once published, which is the point.
 *   - `advisory_severity` reads the advisory the same way and refuses with
 *     nothing sent unless it reads `triage`, `draft` or `closed`
 *     (`ADVISORY_SEVERITY_STATES`) and carries no CVSS vector (the `cvss`
 *     fence of `ADVISORY_SEVERITY_FENCES`). Its PATCH body is the table's
 *     `{ severity }` and nothing else, and it LANDS only when the answer,
 *     still unpublished, stores the severity sent (`advisorySeverityReadBack`;
 *     its own section, below).
 *
 * Each row travels `alone` and spends `repository-advisories: write`, a grant
 * minted only for its stroke (`STROKE_SCOPED_PERMISSIONS`), so every other
 * stroke's token stays as it was. Measured on 2026-11-02 with the relay's own
 * mint action against a control token minted without the grant (run
 * 41415522766, recorded in the card's body): the narrowed mint succeeds, and
 * the grant is what opens an advisory's read and its PATCH (200 with it, 403
 * without). The action warns `Unexpected input(s)
 * 'permission-repository-advisories'` on such a run, because its `action.yml`
 * does not declare the input, and it still passes it to the mint
 * (`lib/get-permissions-from-inputs.js`): the warning is expected, and not one
 * to "fix" by removing the input. The first live run after merge decides the
 * rest: a valid report filed by the App and whom it records as the reporter,
 * a real account added and whether the PATCH replaces the list, the two
 * transitions by the App, and whether a report needs the grant at all (both
 * tokens reached the reports endpoint's 422); for `advisory_create`, whether
 * the App's token creates a draft at all, whether one `vulnerabilities` entry
 * of an ecosystem and a name is the least the endpoint accepts, and whether
 * three drafts land in one hour where reports stop at one a day. A refusal
 * on any of them is a FAILED action carrying `ADVISORY_ACCESS_REMEDY`, and ⛔
 * never a retry under an un-narrowed token: the reading goes to the maintainer.
 *
 * What a publish needs on the platform, read 2026-11-04 from GitHub's REST
 * description (`github/rest-api-description`, operation
 * `security-advisories/update-repository-advisory`) and the permission ledger
 * cited above: the one PATCH takes `state` (`published`, `closed` or `draft`)
 * and `vulnerabilities` (per entry `package`, `vulnerable_version_range`,
 * `patched_versions`, `vulnerable_functions`), under `repository_advisories:
 * write` alone, server-to-server, with no additional permission; the
 * description's own refused move is `published` → `draft` (422, "Invalid state
 * transition"). The App's PATCH of `state` is measured: `triage` → `draft` and
 * `draft` → `closed` landed on the live runs after these rows merged (runs
 * 41443030055 and 41443112178). NOT measured, so the first live publish after
 * merge confirms each: that the platform takes `closed` → `draft` (the
 * description names that move neither way), that it takes `draft` →
 * `published` and the versions from the App, that it answers the versions in
 * the spelling sent, and whether it needs them before it publishes — the relay
 * needs them either way. A refusal is a FAILED action carrying
 * `ADVISORY_ACCESS_REMEDY`; a token that cannot reopen or publish is a fork for
 * the maintainer, ⛔ never a widened grant.
 *
 * The sender gate does NOT change for these rows: write, maintain or admin on
 * the target passes, by the maintainer's ruling, verbatim as the body of issue
 * 29160 records it: 「所有车队账户都能发这个操作」. It is recorded here because
 * of what it admits: any fleet account with write on the target can add
 * itself to an advisory whose id it holds.
 *
 * ## The one row that READS an advisory — `advisory_read`, sealed to a key the seat alone holds
 *
 * The scope above has a seat read an advisory under its own account. The live
 * run after 29160 merged showed a cloud seat cannot: its `gh` speaks with a
 * token holding no repository-advisories permission (403, "Resource not
 * accessible by integration"), and its egress proxy replaces every
 * `Authorization` header. The App can read one, but only inside the relay's
 * run, whose log, annotations and step summary anyone may read. So the read
 * leaves the run as ciphertext alone, by the maintainer's naming, verbatim as
 * the body of issue 29420 records it: 「按一次性密钥立卡」.
 *
 *   row             request                                          the payload carries
 *   `advisory_read` `GET …/security-advisories/{id}`, and nothing else  `ghsa_id` and `public_key`
 *
 * The seat (`dispatch.mjs`) generates an X25519 key pair in its own process
 * for each read, puts the public half in the action, and keeps the private
 * half in memory — never exported, never written, gone when the process
 * exits. No key is stored anywhere: not in the repository, not as a secret.
 * `public_key` is its own closed kind (`FIELDS`, kind `x25519`): base64 SPKI
 * DER of exactly `ADVISORY_READ_PUBLIC_KEY_CHARS` characters in its one
 * spelling, a key a shared secret can be derived with — judged by
 * `advisoryReadKeyFailure` before any request, a refusal naming the key and
 * the byte count alone.
 *
 * The executor reads the advisory, judges `ADVISORY_READ_FENCES` on that
 * answer, and seals `ADVISORY_READ_FIELDS` of it as the platform answered
 * them (`advisoryReadPlaintext`) with `sealAdvisoryRead`: a fresh X25519 key
 * of its own, HKDF-SHA256 over the shared secret, AES-256-GCM under a random
 * nonce, with the request id, the action's index and the id as associated
 * data, so a sealed answer opens for the read that asked for it and no other.
 * Node's own `crypto`, and nothing else. The sealed answer leaves the run on
 * ONE channel, the one a seat container can read: notice annotations on the
 * job's check run, exactly `ADVISORY_READ_MAX_PARTS` of
 * `ADVISORY_READ_PART_CHARS` characters (`advisoryReadParts`), inside the
 * runner's measured caps — ten notices a step and a message cut at 4,096
 * characters (`actions/runner`, `ExecutionContext.cs`) — carrying ONE page of
 * the answer (below). The seat reassembles the parts, opens them with its
 * private key (`openAdvisoryRead`), joins the pages, and prints the text to
 * its own stdout, and only on `--reveal`.
 *
 * ### One page a stroke — an answer of any size, in one length class
 *
 * Every read seals ONE page (`advisoryReadPage`): a fixed-width header — the
 * page's number and the count, its span of the answer's UTF-8 bytes, the
 * answer's size and SHA-256 — then that span, cut on a character's boundary
 * (`advisoryReadPageSpans`), then spaces to exactly `ADVISORY_READ_PAGE_BYTES`,
 * the listing's 29,939 bytes. So every sealed page of every answer, and the
 * listing, is `ADVISORY_READ_MAX_SEALED_CHARS` characters in
 * `ADVISORY_READ_MAX_PARTS` parts: ONE sealed length class. The payload's
 * optional `page` (1 to `ADVISORY_READ_MAX_PAGES`, absent is 1) names the
 * page; a page past the last is the header and the pad alone and lands
 * exactly as any other. The seat's door (`dispatch.mjs`, `pageAdvisoryRead`)
 * reads page 1, learns the count inside the ciphertext, then sends pages
 * 2..n, each its own stroke under its own one-time key and request id, opens
 * each, and joins them (`advisoryReadAssemble`) only when every page names one
 * size and one digest and the joined bytes hold both — an advisory changed
 * between its pages is UNVERIFIED, never a spliced answer. An answer over
 * `ADVISORY_READ_MAX_PAGES` pages is a FAILED action on every page with the
 * one sentence `ADVISORY_READ_OVER_CAP`, nothing emitted.
 *
 * Why pages and not more parts in one run, measured against the runner's
 * source (`actions/runner` main at 4812b901, `src/Runner.Worker/ExecutionContext.cs`:
 * `_maxCountPerIssueType = 10` notices, warnings and errors each per step, a
 * message cut at `_maxIssueMessageLength = 4096`) and the toolkit's
 * documented limits (`actions/toolkit` main at 0c3a9c33,
 * `docs/problem-matchers.md`: 50 annotations a job, summed over its steps,
 * enforced by the service, not measured here). Ten parts are the one
 * emitting step's notice cap. More parts in one run needs more emitting
 * steps — a workflow change — and still stops at 50 a job, of which the mint
 * step's own warning spends one on every advisory stroke: about 49 parts,
 * under 150 KB, never "any size". Pages need no workflow change and no new
 * grant. The page cap of 64 (about 1.9 MB of answer) is this row's own
 * bound: the platform's largest advisory answer is UNVERIFIED.
 *
 * ⛔ The length class holds on every LINE, not on the run list: each page is
 * its own run, so how many reads a seat sends in a row is public, and a reader
 * of the run list can count an answer's pages — its size to within one page.
 * That cannot hold without a fixed number of strokes per read, which would
 * cap the size again; it is stated here and pinned (`validate.mjs` and
 * `execute.mjs` self-tests: the same lines for every size and every page,
 * past-the-end included, so nothing BUT the stroke count tells pages apart).
 *
 * ⛔ What crosses the public run: the HTTP status, the one landed sentence
 * `ADVISORY_READ_LANDED` (the channel's fixed counts, the same on every read)
 * or one refusal, and the ciphertext. NO count of the answer, NO page number,
 * and NOT the id — the row's call is `ADVISORY_READ_CALL`, a
 * placeholder where every other row prints its path — nor the state, the
 * platform's `message` unless `ADVISORY_PLATFORM_MESSAGES` names it, or any
 * field of the answer. A seal that fails is a FAILED action that prints
 * nothing of the answer and emits no part. The action LANDS only on a 200
 * whose answer passes every fence and whose seal succeeded and fit. It writes
 * nothing, so `dispatch.mjs` has no byte read-back for it: opening the parts
 * IS its read-back.
 *
 * The grant: the row's `grant` is `read`, so its stroke's token carries
 * `repository-advisories: read` and never write. GitHub documents this GET
 * under a read grant; what was measured is the write grant's read (run
 * 41415522766, above), so the first live read is the measurement of record.
 * A refusal there is a FAILED action carrying `ADVISORY_READ_ACCESS_REMEDY`:
 * raising the row to write is the maintainer's ruling, ⛔ never a retry under
 * a wider token.
 *
 * The sender gate is `target-write`, by the maintainer's ruling, verbatim as
 * the body of issue 29644 records it: 「同意改成对仓库有写权限,立卡派发修复」.
 * Every stroke passes the target-write gate before its first request
 * (`execute.mjs`, the sender gate), and the executor then holds a read to the
 * row's `senderGate`, a key of `ADVISORY_READ_SENDER_GATES`; `target-write`
 * asks nothing more: write, maintain or admin on the target, the gate the
 * five rows above keep. The ruling settles the question this row landed
 * with, whether a read should instead need the sender on the advisory's own
 * `collaborating_users`. That gate excluded no one, since a sender with write
 * on the target can add itself to any advisory whose id it holds (above), and
 * the first live reads were each refused at it (runs 41545143476,
 * 41545259848 and 41546082963) for a sender the advisory's write-grant GET
 * already listed (run 41546190167). Why the fence refused them is
 * unmeasured; one hypothesis is that the read-grant answer omits
 * `collaborating_users`. The table holds that one value, and any other, the
 * retired `collaborator` among them, fails closed with nothing sealed.
 *
 * ## The one row that LISTS advisories — `advisory_list`, sealed the same way
 *
 * Without it a seat learns an advisory's id only from the maintainer, a
 * finder's doorbell or a relay run, and a draft no one rang for never reaches
 * the seat's ledger. The maintainer's words, verbatim as the body of issue
 * 31368 records them: 「你应该能自主读到所有的安全问题才是合理的」.
 *
 *   row             request                                                                    the payload carries
 *   `advisory_list` `GET …/security-advisories?state=S&per_page=100[&after=C]`, and at most one `GET /repos/{repo}`  `public_key` alone
 *
 * The caller names NO state and NO query parameter: the row lists every state
 * in `ADVISORY_LIST_STATES` (`triage` and `draft`, the two OPEN states the
 * endpoint filters by) on every run, one walk each. ⛔ Closed advisories are
 * left out, and never asked for: they only grow in number, and with them the
 * listing passed the size one run can carry, so every run was refused whole.
 * An id the seat holds and the listing lacks is therefore no longer open, and
 * the seat reads that one by its id, with `advisory_read`. The executor
 * spells every page's path (`advisoryListPagePath`, in
 * `ADVISORY_LIST_PAGE_PATH_SHAPE`). The endpoint pages by CURSOR, not by page
 * number: GitHub's REST description gives it `before`, `after`, `per_page` (at
 * most 100), `state`, `sort` and `direction`, and no `page` (read 2026-11-08,
 * operation `security-advisories/list-repository-advisories`). A walk asks
 * `ADVISORY_LIST_PAGE_SIZE` a page and ends on a short page, or on a full page
 * whose `Link` header names no `rel="next"` (matched without regard to case, as
 * RFC 8288 has it); a short page whose `Link` still names a next page is FAILED,
 * since the walk would end on a page the platform says is not the last. On a full page that names one it
 * takes that link's `after` cursor and nothing else, and only when the link's
 * origin and path are the relay's own API and this collection, its `state` the
 * walk's own, and the cursor one value in `ADVISORY_LIST_CURSOR_SHAPE`
 * (`advisoryListNextCursor`); the next path is the relay's own spelling with
 * that cursor, never the link. The collection is this one under either
 * spelling: `/repos/{repo}/security-advisories`, or the numeric
 * `/repositories/{id}/security-advisories` GitHub's `Link` headers use for a
 * request made on the named path (its pagination guide's example; this
 * repository's own pull-files links, `scripts/pm/check-governed-merges.mjs`)
 * — the numeric one only when `{id}` equals the repository's own id, which the
 * walk reads ONCE, with one `GET /repos/{repo}`, the first time a link names
 * one (`advisoryListRepoIdOf`: 200, its own full name, a positive integer),
 * ⛔ never an id taken from the link; a read that fails is a FAILED action
 * naming its status alone (`advisoryListRepoIdUnreadText`). Other query
 * parameters of the link (`per_page`, a `page` beside the cursor) are never
 * read. A refused link prints its SHAPE beside the fixed sentence
 * (`advisoryListLinkShape`): the next-link count, the origin as the relay's or
 * another, the path with the owner, the name and every id replaced by a
 * placeholder, the query parameter NAMES, and whether `state` and `after`
 * stand as the walk needs — ⛔ never a host, id, state, cursor or any other
 * value, so the next mismatch reads from the job log. A link that is none of these, a page that is not
 * a list of advisories in the state asked for, an advisory whose `severity` is
 * not one of `ADVISORY_LIST_SEVERITIES` or null or whose `created_at` or
 * `updated_at` is neither null nor an ISO-8601 string
 * (`ADVISORY_LIST_TIMESTAMP_SHAPE`) — the platform's `repository-advisory`
 * schema declares all three nullable, so null is a value the platform answers
 * and the fence admits it — so nothing but those values is ever sealed, and
 * the refusal names the field that failed and never its value
 * (`advisoryListFieldSentence`), and an advisory listed twice are
 * each a FAILED action. A walk still pending after `ADVISORY_LIST_PAGE_CAP`
 * pages is FAILED too: a truncated listing is a SUBSET, never an answer. In
 * each, nothing is sealed or emitted.
 *
 * Projected BEFORE the seal: each advisory crosses as `ADVISORY_LIST_FIELDS`
 * (`ghsa_id`, `state`, `severity`, `created_at`, `updated_at`) as the platform
 * answered them, and nothing else — no summary, description, vulnerability or
 * credit, not even as ciphertext (`advisoryListPlaintext`: `{ count,
 * advisories }`, in state order, then the platform's). The JSON is then padded
 * with trailing spaces to exactly `ADVISORY_LIST_PADDED_BYTES`
 * (`advisoryListPadded`), so every sealed listing is exactly
 * `ADVISORY_READ_MAX_SEALED_CHARS` characters in `ADVISORY_READ_MAX_PARTS`
 * parts, and the public ciphertext's length and part count say nothing of the
 * count. The cap that binds first is that one: 29,939 bytes of JSON, measured
 * with fake items at 206 advisories of `critical` severity (144 bytes each) up
 * to 215 with no severity (138 bytes each; the self-test pins the edge), far under `ADVISORY_LIST_PAGE_CAP` pages of 100 for each of two
 * states. A listing over it is FAILED with nothing emitted, ⛔ never a cut list.
 *
 * Sealed and emitted exactly as `advisory_read`'s answer: `sealAdvisoryRead` to
 * the action's one-time `public_key`, notice parts the seat reassembles, opens
 * (`openAdvisoryRead`) and prints on `--reveal` alone, its padding trimmed for
 * that display only. The associated data is `advisorySealAad`'s, binding the
 * request id, the action's index and the op; `advisory_read`'s is unchanged
 * under that helper, byte for byte. It writes nothing, so `dispatch.mjs` has
 * no byte read-back for it: opening the parts IS its read-back.
 *
 * ⛔ What crosses the public run: that the listing landed or failed, the HTTP
 * status, `advisoryListCall` (the call, its states in braces), the padded
 * ciphertext and, on a refused next link, that link's shape. NEVER an id, a
 * count, a state, a severity, a cursor, a page number, or a byte or part count
 * of the listing.
 *
 * The grant and the gate are `advisory_read`'s. Its `grant` is `read` on the
 * stroke-scoped `repository-advisories`, so the validator writes
 * `permission_repository_advisories=read` for its stroke through the
 * workflow's existing input; it travels `alone`; and its `senderGate` is
 * `target-write` from `ADVISORY_READ_SENDER_GATES`: write, maintain or admin on
 * the target, which every stroke passes before its first request. A row naming
 * any other gate is refused before the first GET. The repository read rides
 * the stroke's literal `metadata: read`. A refusal there
 * is a FAILED action carrying `ADVISORY_LIST_ACCESS_REMEDY`, ⛔ never a retry
 * under a wider token.
 *
 * ## The one row that LISTS Dependabot alerts — `dependabot_list`, sealed the same way
 *
 * The repository's Dependabot alerts name unfixed weaknesses in a public repository, and a seat's session token is
 * refused them (403), so the relay reads them and they get the advisory listing's treatment. The maintainer's word,
 * verbatim as the body of issue 39686 records it: 「立卡派发处理 长期办法：让车队中继能读。」
 *
 *   row               request                                                                   the payload carries
 *   `dependabot_list` `GET …/dependabot/alerts?state=open&per_page=100[&after=C]`, and at most one `GET /repos/{repo}`  `public_key` alone
 *
 * The table holds the one page path the row reaches (`DEPENDABOT_LIST_PAGE_PATH_SHAPE`: the open state, the page
 * size, at most one cursor) and the family refusing every other `dependabot` path (`REFUSED_PATH_FAMILIES`); the walk,
 * the cursor, the fences, the projection, the pad and every sentence are `dependabot.mjs`'s, whose header is the
 * authority on them. Sealed and emitted exactly as `advisory_list`'s listing, under `advisorySealAad`'s own spelling
 * for this op, so neither listing opens as the other; `--reveal` alone prints it at the seat.
 *
 * The grant is its OWN: `vulnerability-alerts` (the App permission "Dependabot alerts") at `read`, stroke-scoped, so
 * the validator writes `permission_vulnerability_alerts=read` for its stroke and an EMPTY value for every other, and the
 * workflow's one new input reads that output — every other stroke's token is exactly what it was. It travels `alone`,
 * and its `senderGate` is `target-write` (`ADVISORY_READ_SENDER_GATES`), the gate of the advisory read rows by the
 * maintainer's ruling quoted in the section above.
 *
 * ## The one row that APPENDS to an advisory — `advisory_note`, sealed to the relay's own key
 *
 * A security seat records a ruling at rule level on its public seat post, because no mechanism of an unfixed
 * finding may appear in public text; the analysis behind it — the reach, the options weighed, the measurements —
 * then survives nowhere a later seat or the maintainer can read. An advisory has no comment thread, so its
 * `description` is the one private place: the maintainers and its collaborators read it until it is published. The
 * maintainer's words, verbatim as the body of issue 32424 records them:
 * 「立卡处理 给 relay 加一个"改 advisory 正文"的操作（长期办法）」. How the note reaches the relay's step was the
 * maintainer's ruling on that card (comment 6813624778), verbatim: 「B」 — the relay's private key a repository secret.
 *
 *   row             request                                                              the payload carries
 *   `advisory_note` `GET`, `GET`, then `PATCH …/security-advisories/{id}`, then `GET`      `ghsa_id` and `sealed_note`
 *
 * APPEND ONLY. The PATCH sends `{ description }` and nothing else: the text already there, byte for byte as read,
 * then `ADVISORY_NOTE_SEPARATOR` and the section (`advisoryNoteDescription`; the section alone on an empty one). No
 * row edits or removes a byte of an existing description, the finder's or an earlier note's.
 *
 * SEALED END TO END — the same envelope as `advisory_read`'s answer, the other way. The seat (`dispatch.mjs`,
 * `armAdvisoryNotes`) reads the note from a file the actions file names (`note_file`, a key of that file and never of
 * the payload), judges it and composes the section: the seat's signature line, a UTC stamp its own clock reads, a
 * blank line, the note (`advisoryNoteSection`). It draws a one-time digest key and seals the key and the section to
 * `ADVISORY_NOTE_RELAY_PUBLIC_KEY`, the committed public half, with `sealAdvisoryNote`, under `advisorySealAad`
 * (the request id, the action's index, the op and the id) and the note's own HKDF label, so a sealed note opens for
 * that request, action and advisory alone and never as a read. The payload carries the ciphertext alone
 * (`sealed_note`, its own kind `sealed`, judged by `advisoryNoteSealedFailure`); the plaintext never enters the
 * actions file, the payload, a dry run, the run's log, its summary, an annotation or a step output. The private half
 * is the repository secret `ADVISORY_NOTE_KEY_SECRET`; the validator writes `ADVISORY_NOTE_OUTPUT`=`yes` for a note's
 * or an `advisory_rewrite`'s stroke alone, and the workflow hands the secret to the execute step's env as
 * `ADVISORY_NOTE_KEY_ENV` for that stroke and an empty value for every other (`validate.mjs --self-test` pins both).
 *
 * The executor (`advisoryNoteAction`, `execute.mjs`), in this order, nothing sent before the PATCH:
 *
 *   1. the key: `advisoryNoteKeyFailure` — the secret parses as an X25519 private key whose public half IS the
 *      committed constant; a null constant, an unset secret or a pair made apart is FAILED with no request;
 *   2. the advisory's GET, judged by `ADVISORY_NOTE_FENCES`: the advisory the action names, in `triage`, `draft` or
 *      `closed` (`ADVISORY_NOTE_STATES`) — `published` and `withdrawn` refused, since a note there is public — and a
 *      description that is text or none;
 *   3. the open (`openAdvisoryNote`), then `::add-mask::` for every line of the section of at least
 *      `ADVISORY_NOTE_MASK_MIN_CHARS` characters — the runner's own net behind the first, that nothing prints the
 *      text; the runner never echoes that command (`AddMaskCommandExtension.OmitEcho`, `actions/runner`
 *      `ActionCommandManager.cs`);
 *   4. the section judged again (`advisoryNoteSectionFailure`, `dispatch.mjs`): the seat's check is never trusted
 *      alone — its signature line, its stamp, its cap;
 *   5. the CONCURRENCY read: a second GET immediately before the PATCH, refused unless it passes the fences and its
 *      description is exactly the first's. The platform documents no conditional write on this PATCH (no `If-Match`
 *      or `If-Unmodified-Since` anywhere in its REST description, read 2026-11-12), so this re-read is the guard;
 *   6. the cap: the new description at most `ADVISORY_DESCRIPTION_MAX_CHARS` characters, or nothing is sent;
 *   7. ONE PATCH `{ description }`;
 *   8. the READ-BACK (`advisoryNoteReadBack`): the PATCH's answer, then a GET after it, each holding exactly the text
 *      read, the separator and the section, byte for byte.
 *
 * The residual window is one round trip: a write landing between step 5's read and the PATCH is overwritten
 * undetected; a write after the PATCH fails the read-back. A read-back that fails is FAILED carrying
 * `ADVISORY_NOTE_NOT_RESENT` — the PATCH was sent, so ⛔ the note is never re-sent; the advisory is read first.
 *
 * ⛔ What crosses the public run: the id, the state, the HTTP statuses, three byte counts (the description read, the
 * section, the description stored) and the section's KEYED digest (`advisoryNoteDigest`: HMAC-SHA256 under the
 * seat's one-time digest key, sealed in front of the section) — never a byte of the note or of the description. An
 * unkeyed digest of a short note would let any reader of the log test a guess; the keyed one confirms the section to
 * the seat that holds the key and to no one else. A landed note earns ONE notice annotation naming its action, its
 * byte count and that digest (`relayAdvisoryNoteAnnotationMessage`, `dispatch.mjs`); the seat recomputes both from
 * what it sealed, and a match is its read-back (`confirmRunAdvisoryNotes`).
 *
 * The grant and the gate are `advisory_state`'s: `repository-advisories: write`, minted for the stroke alone; it
 * travels `alone`; and the stroke's target-write sender gate, write, maintain or admin on the target.
 *
 * ## The one row that REPLACES an advisory's text — `advisory_rewrite`, sealed like a note
 *
 * Publishing makes an advisory's whole description public, every appended seat note included, so a seat preparing a
 * publish replaces the working text with the public one first: the summary, the impact, the affected packages and
 * versions, the fix and the credits. The maintainer's words, verbatim as the body of issue 36662 records them:
 * 「中继改不了正文，立卡现在派发处理」 and 「先解决这个问题」. A publish is then three strokes, each alone:
 * `advisory_rewrite`, then `advisory_versions`, then `advisory_state` to `published` — a closed advisory reopened to
 * `draft` by `advisory_state` before the versions, as before (the rewrite itself takes `closed` too).
 *
 *   row                request                                                              the payload carries
 *   `advisory_rewrite` `GET`, `GET`, then `PATCH …/security-advisories/{id}`, then `GET`      `ghsa_id` and `sealed_note`
 *
 * REPLACE, NEVER APPEND. The PATCH sends the fields the rewrite names — `{ summary }`, `{ description }` or both — and
 * nothing else: the text sent is the text sealed, byte for byte. The field it does not name is left as it is, and the
 * read-back holds it to that.
 *
 * THE NOTE'S SEALING PATH, NOT A SECOND ONE. The field is the note's `sealed_note` (kind `sealed`), so
 * `ADVISORY_NOTE_OPS` derives this row too; the envelope is `sealAdvisoryNote` / `openAdvisoryNote` to
 * `ADVISORY_NOTE_RELAY_PUBLIC_KEY`, under the relay's secret `ADVISORY_NOTE_KEY_SECRET`, the seat's one-time digest key
 * sealed in front; the validator marks the stroke `ADVISORY_NOTE_OUTPUT`=`yes` exactly as a note's, so the workflow
 * hands the key over for it with no change of its own. What differs is the associated data: `advisorySealAad` binds
 * the op, under the rewrite's own prefix, so a note never opens as a rewrite and a rewrite never as a note. The seat
 * (`dispatch.mjs`, `armAdvisoryNotes`) reads the text from the files the actions file names — `summary_file` and/or
 * `description_file`, keys of that file and never of the payload — each placed outside every git repository by
 * `advisoryNoteFilePlace` before it is read; it drops a summary's surrounding whitespace and a description's leading
 * blank lines and trailing whitespace, carries NO signature line or stamp (this is the public text), spells the
 * fields as `advisoryRewriteText` (a JSON object, the fields in `ADVISORY_REWRITE_FIELDS` order) and judges it with
 * `advisoryRewriteFailure`: an empty or blank field refused, a summary of more than one line or over the platform's
 * `ADVISORY_SUMMARY_MAX_CHARS`, a control character, the whole over the note's `MAX_ADVISORY_NOTE_BYTES`.
 *
 * The executor (`advisoryRewriteAction`, `execute.mjs`), in the note's order, nothing sent before the PATCH:
 *
 *   1. the key, `advisoryNoteKeyFailure`;
 *   2. the advisory's GET, judged by `ADVISORY_REWRITE_FENCES`: `ADVISORY_NOTE_FENCES` with `from`
 *      `ADVISORY_REWRITE_STATES` — `triage`, `draft` or `closed`, `published` and `withdrawn` refused — and a summary
 *      that is text or none;
 *   3. the open, under the rewrite's associated data;
 *   4. the text judged again (`advisoryRewriteFailure`), then `::add-mask::` for every line of each field;
 *   5. the CONCURRENCY read: a second GET immediately before the PATCH, refused unless it passes the fences and its
 *      summary and description are exactly the first's;
 *   6. ONE PATCH of the fields sealed;
 *   7. the READ-BACK (`advisoryRewriteReadBack`): the PATCH's answer, then a GET after it, each holding exactly the
 *      fields sent and the other one as read — a mismatch FAILED, carrying `ADVISORY_REWRITE_NOT_RESENT`.
 *
 * The residual window is the note's: a write or a state move landing between step 5's read and the PATCH is not
 * seen before the write (about one round trip). The read-back judges the text, not the state, so a publish inside
 * that window lands the row and prints the state it read; a text write after the PATCH fails the read-back.
 *
 * Which states the platform takes the PATCH in is the platform's REST description's answer (read 2026-11-23, operation
 * `security-advisories/update-repository-advisory`): none is excluded for `summary` or `description` (`maxLength`
 * 1024 and 65535), and its one documented refusal is a state move, `published` → `draft`. NOT measured against a live
 * advisory: the first live rewrite after merge, on a draft the security seat chooses, confirms it, and `triage` and
 * `closed` stay readings until a rewrite lands in each. The fence is narrower than the platform either way.
 *
 * ⛔ What crosses the public run is the note's: the id, the state, the statuses, each field's byte counts before and
 * after, and ONE notice — the note's spelling (`relayAdvisoryNoteAnnotationMessage`, op `advisory_rewrite`) carrying
 * the sealed text's byte count and its keyed digest, taken over `advisoryRewriteText` of the fields the GET after the
 * PATCH STORES (`advisoryRewriteStoredDigest`). The seat recomputes both from what it sealed, and a match is its
 * read-back (`confirmRunAdvisoryNotes`). Never a byte of the summary or the description, the old or the new.
 *
 * The grant and the gate are the note's: `repository-advisories: write`, minted for the stroke alone; it travels
 * `alone`; and the stroke's target-write sender gate.
 *
 * ## The one row that sets an advisory's severity — `advisory_severity`
 *
 * The field orders the list the maintainer decides publishing from, and a published advisory shows it to the public,
 * so a seat that grades an advisory, or takes one over graded differently, makes the field agree. The maintainer's
 * words, verbatim as the body of issue 36805 records them: 「级别也你修改」 and 「先立卡处理，支持车队改级别」.
 *
 *   row                 request                                         the payload carries
 *   `advisory_severity` `GET`, then `PATCH …/security-advisories/{id}`  `ghsa_id` and `severity`, one of `ADVISORY_SEVERITIES`
 *
 * NO PROSE, SO NOTHING SEALED. `severity` is the report's and the draft's own field (`FIELDS`): a quiet closed enum of
 * GitHub's four, `ADVISORY_SEVERITIES`, so a value outside it is refused by the key's name and never echoed, and any
 * other key is refused by its name. The PATCH body is the table's, `{ severity }` and nothing else.
 *
 * The executor (`execute.mjs`, `advisoryPreflight` and `confirmAdvisory`) reads the advisory first and judges
 * `ADVISORY_SEVERITY_FENCES`: `ADVISORY_FENCES` with `from` `ADVISORY_SEVERITY_STATES` — `triage`, `draft` or `closed`,
 * the note's and the rewrite's three; `published` and `withdrawn` refused, because a published severity is public —
 * then the `cvss` fence (below). A fence that fails sends nothing. The action LANDS only when the PATCH answer names the
 * advisory, still in one of those states, and stores the severity sent (`advisorySeverityReadBack`); the seat confirms
 * it afterwards in a sealed `severity` field: `advisory_list`'s for a `triage` or `draft` advisory, `advisory_read`'s for
 * a `closed` one, which the listing leaves out. ⛔ The public run carries the id, the state and the sentence that the
 * answer stores the one sent (`advisorySeverityLandedText`), never the severity word: both of those rows seal it, so no
 * row prints one.
 *
 * THE CVSS VECTOR — measured against the REST description, not a live advisory. GitHub's description
 * (`github/rest-api-description`, `descriptions/api.github.com/api.github.com.json` at c9c95fe3, read 2026-11-24,
 * operation `security-advisories/update-repository-advisory`) says of `severity` "You must choose between setting this
 * field or `cvss_vector_string`", calls the vector what "calculates the severity of the advisory", and documents a 422,
 * "Cannot update severity value when CVSS is set." (example `update_severity_with_cvss_set`). So the row takes no
 * vector, and the `cvss` fence refuses, nothing sent, an advisory whose `cvss` or `cvss_severities` (`cvss_v3`,
 * `cvss_v4`) carries a vector, or answers either in a shape it cannot judge (`advisoryCvssVectorOf`). The severity of
 * such an advisory stays the maintainer's to set in the GitHub UI. NOT measured: the App's PATCH of `severity` in each
 * of the three states; the first live run after merge confirms it, and a refusal is a FAILED action carrying
 * `ADVISORY_ACCESS_REMEDY`.
 *
 * The grant and the gate are `advisory_state`'s: `repository-advisories: write`, minted for the stroke alone; it
 * travels `alone`; and the stroke's target-write sender gate. The security lane's write list (pm-dispatch
 * `references/lanes/security.md` and `references/security-findings.md` §3) does not name this row yet. Adding it there
 * is a governed skills edit of its own, and until then this section documents the row.
 *
 * ## The platform's `client_payload` ceilings — pinned, with their source
 *
 * "The maximum number of top-level properties is 10. The total size of the
 * JSON payload must be less than 64KB." — the `client_payload` parameter of
 * `POST /repos/{owner}/{repo}/dispatches` in GitHub's REST OpenAPI description
 * (`github/rest-api-description`, `descriptions/api.github.com/api.github.com.json`,
 * read 2026-09-22; the rendered page is
 * https://docs.github.com/en/rest/repos/repos#create-a-repository-dispatch-event).
 * `event_type` is capped at 100 characters there too. The validator refuses at
 * these ceilings BEFORE the dispatch leaves, so a payload the platform would
 * reject with a 422 is refused locally with the reason.
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';

import { CANCEL_CAUSE_SUPERSEDED, classifyCancelAnnotations } from '../../check-shard-attestation.mjs';
import { GOVERNED_REPOS, HUMAN_MERGE_LINE_THRESHOLD } from '../check-governed-merges.mjs';

/**
 * The relay's seven files, repo-relative — the population a card touching any
 * of them implicates (the dispatch derivation reads these literals as path
 * leads, so a bare `fleet-write/…` spelling would name nothing from the repo
 * root). `validate.mjs --self-test` checks each one is on disk. The fifth,
 * `dependabot.mjs`, is the Dependabot alerts listing's own module (header:
 * "The one row that LISTS Dependabot alerts"), imported by the executor and
 * the seat and tested by their self-tests and the validator's; the sixth,
 * `version-pr-runs.mjs`, is the Version Packages runs approval's (header:
 * "The third row whose token carries `actions: write`"), wired the same way;
 * the seventh, `dead-letter.mjs`, is the envelope's `dispatched_at` and the
 * late-start dead-letter (its header), read by the validator on the runner and
 * by the seat's poller, and tested by both self-tests.
 */
export const RELAY_FILES = Object.freeze([
  'scripts/pm/fleet-write/ops.mjs',
  'scripts/pm/fleet-write/validate.mjs',
  'scripts/pm/fleet-write/execute.mjs',
  'scripts/pm/fleet-write/dispatch.mjs',
  'scripts/pm/fleet-write/dependabot.mjs',
  'scripts/pm/fleet-write/version-pr-runs.mjs',
  'scripts/pm/fleet-write/dead-letter.mjs',
]);

/** The board repository every relay lands on; `payload.repo` names the TARGET. */
export const RELAY_REPO = 'objectstack-ai/objectstack';

/** The `event_type` the relay workflow listens for — and nothing else. */
export const RELAY_EVENT_TYPE = 'fleet-write';

/** The one organization the App is installed on; a target outside it is refused. */
export const TARGET_OWNER = 'objectstack-ai';

/**
 * The repositories a `transfer` may move a card to — the fleet's governed
 * roster, reused, so a repository joins the fleet in ONE place and becomes a
 * transfer target there. `validate.mjs --self-test` pins that every entry is
 * in `TARGET_OWNER`.
 */
export const TRANSFER_TARGETS = Object.freeze(GOVERNED_REPOS.map((r) => r.slug));

/**
 * The workflow files a `workflow_dispatch` may start on THIS repository
 * (`RELAY_REPO`), each with the ONE inputs object an action naming it carries
 * (header: "A workflow's inputs are CLOSED per file"). `null`: the workflow
 * declares no inputs, and the action carries no `inputs` key. An object: the
 * action's `inputs`, spelled exactly. `validate.mjs --self-test` pins every key
 * here to an input the file declares under its `workflow_dispatch` trigger,
 * with the type the value has — the files are on disk in this checkout.
 */
export const WORKFLOW_DISPATCH_INPUTS = Object.freeze({
  'shard-timings-refresh.yml': null,
  // The bookkeeping lane alone — never `force`, never `refresh_version_pr: false` (the publish-repair lane).
  'release.yml': Object.freeze({ refresh_version_pr: true }),
});
/**
 * The workflow files a `workflow_dispatch` may start on the cloud repository
 * (header: "The two workflows the relay starts on ANOTHER repository"). Not on
 * disk here, so its inputs are a reading of cloud's file, recorded in that
 * header; the platform refuses an input the file does not declare with a 422,
 * a FAILED action that starts nothing.
 */
export const CLOUD_WORKFLOW_DISPATCH_INPUTS = Object.freeze({
  // Staging's change-detecting lane alone — never a named app list, never `all`.
  'deploy-staging.yml': Object.freeze({ apps: 'affected' }),
  // The forced full battery alone — an ordinary run (`force_tests: false`) is never the relay's to start.
  'test.yml': Object.freeze({ force_tests: true }),
});
/**
 * The closed table, keyed by the stroke's REPOSITORY and then by file: a file
 * is dispatchable only on the repository whose entry lists it, and a stroke
 * naming any other repository starts nothing. A repository joins only by a PR
 * that adds its entry here. `validate.mjs --self-test` pins the keys and that
 * every repository is in the fleet's governed roster.
 */
export const WORKFLOW_DISPATCH_BY_REPO = Object.freeze({
  [RELAY_REPO]: WORKFLOW_DISPATCH_INPUTS,
  [`${TARGET_OWNER}/cloud`]: CLOUD_WORKFLOW_DISPATCH_INPUTS,
});
/**
 * The entry for one file on one repository: `{ listed, inputs }` — `listed`
 * false when that repository does not list that file (or lists nothing). Pure.
 */
export function workflowDispatchEntry(repo, workflow) {
  const table = typeof repo === 'string' && Object.hasOwn(WORKFLOW_DISPATCH_BY_REPO, repo) ? WORKFLOW_DISPATCH_BY_REPO[repo] : null;
  if (table === null || typeof workflow !== 'string' || !Object.hasOwn(table, workflow)) return { listed: false, inputs: null };
  return { listed: true, inputs: table[workflow] };
}
/**
 * The workflow file names a `workflow_dispatch` may carry at all — every file
 * any repository's entry lists, one name per entry, matched whole (never a
 * path, never a glob). This is the `workflow` field's enum; which repository a
 * name is dispatchable on is `WORKFLOW_DISPATCH_BY_REPO`'s, judged against the
 * stroke's own `repo`. `validate.mjs --self-test` pins that every name this
 * repository lists is a file under `.github/workflows/` declaring a
 * `workflow_dispatch` trigger.
 */
export const WORKFLOW_DISPATCH_ALLOWLIST = Object.freeze([...new Set(Object.values(WORKFLOW_DISPATCH_BY_REPO).flatMap((table) => Object.keys(table)))]);
/**
 * The `inputs` object the dispatch request sends for a closed entry — every
 * value as a string, the spelling measured on the dispatch endpoint (header).
 * Pure; `null` for an entry that declares none.
 */
export function dispatchInputsOnTheWire(declared) {
  if (declared === null || declared === undefined) return null;
  return Object.fromEntries(Object.entries(declared).map(([name, value]) => [name, String(value)]));
}
/** The one ref a `workflow_dispatch` may start a run at. ⛔ Never a free string. */
export const WORKFLOW_DISPATCH_REF = 'main';
/** The shape of the dispatch call — one of the two `actions/*` paths the table reaches. */
export const WORKFLOW_DISPATCH_PATH_SHAPE = /\/actions\/workflows\/[^/]+\/dispatches$/;

/**
 * The workflows a `run_rerun_failed` may re-run the failed jobs of, keyed by
 * the stroke's REPOSITORY — the run's own `path`, as `GET /actions/runs/{id}`
 * answers it, matched WHOLE (measured on run 39713789453: `.github/workflows/ci.yml`,
 * no ref suffix). A path is accepted only on the repository whose entry lists
 * it: the same path on another repository is another file, read and admitted
 * by nobody. A repository with no entry re-runs nothing. Joined only by a PR
 * that adds the path here; ⛔ never a key of the payload.
 *
 * A reviewed allowlist. objectstack's `ci.yml` is the entry the op was made
 * for. Every other entry is a READ-ONLY check workflow: it uses no `secrets.*` but
 * `GITHUB_TOKEN`, deploys nothing (no `environment:`), and its token is read-only (a
 * `permissions:` block covering every job, no `write` scope). A re-run of such a run
 * can change nothing but its own check, so re-running it once costs only runner time.
 * Each entry, and the reading that admitted it:
 *
 *   - objectstack `.github/workflows/ci.yml` — the op's own workflow (the measured run above).
 *   - objectstack `.github/workflows/check-links.yml` — `Check Documentation Links`, advisory;
 *     `contents: read` on its one job, no secret, offline lychee. Its setup step
 *     can fail having checked ZERO links, and its log says so ("No links were
 *     checked"); that red is the one a seat re-runs once.
 *   - hotcrm `.github/workflows/link-check.yml` — `Link Check`, the markdown
 *     link checker (hotcrm run 45600157624, a `pull_request` attempt 1, was
 *     refused at this fence before the entry existed). Read at blob
 *     `f1e13112314af2d768ac9918915bf355a483704e` (hotcrm main 9b3a9ba9):
 *     top-level `contents: read` covering its one job, no secret, no
 *     environment, no write scope. Its links are external, so a red can be
 *     the network's.
 *
 * `validate.mjs --self-test` pins the table exactly. Every objectstack entry
 * is pinned to a workflow on THIS repository's disk that runs on
 * `pull_request`, and every entry after `ci.yml` to the read-only definition
 * read from the file itself. Another repository's file is not on this disk:
 * its entry is pinned to a recorded copy of the file whose git blob id must
 * equal the one named above, judged by the same definition. That proves the
 * file AS ADMITTED; a later edit there is not seen here.
 */
export const RERUN_FAILED_WORKFLOWS_BY_REPO = Object.freeze({
  [RELAY_REPO]: Object.freeze(['.github/workflows/ci.yml', '.github/workflows/check-links.yml']),
  [`${TARGET_OWNER}/hotcrm`]: Object.freeze(['.github/workflows/link-check.yml']),
});
/** The workflows one repository's runs may be re-run on: its entry, or `[]` for a repository with none. Pure. */
export function rerunFailedWorkflows(repo) {
  return typeof repo === 'string' && Object.hasOwn(RERUN_FAILED_WORKFLOWS_BY_REPO, repo) ? RERUN_FAILED_WORKFLOWS_BY_REPO[repo] : Object.freeze([]);
}
const rerunFailedWorkflowsText = () =>
  Object.entries(RERUN_FAILED_WORKFLOWS_BY_REPO)
    .map(([repo, paths]) => `${repo}: ${paths.join(', ')}`)
    .join(' | ');
/** The one event whose run a `run_rerun_failed` may re-run: a pull request's. */
export const RERUN_FAILED_EVENT = 'pull_request';
/** The one attempt it may re-run — once: a second failure is real. The read-back wants the attempt after it. */
export const RERUN_FAILED_ATTEMPT = 1;
/** The state the run must be in: completed, and failed — or cancelled where its jobs name nothing but their own time limits (`RERUN_CANCEL_KINDS`). */
export const RERUN_FAILED_STATUS = 'completed';
export const RERUN_FAILED_CONCLUSION = 'failure';
export const RERUN_CANCELLED_CONCLUSION = 'cancelled';
/** The two conclusions for which the failed fence needs `rerunCancelReading`; any other fails it unread. */
export const RERUN_JUDGED_CONCLUSIONS = Object.freeze([RERUN_FAILED_CONCLUSION, RERUN_CANCELLED_CONCLUSION]);
/** What ended a cancelled job, and how a refusal says it. `limit` alone is re-run. */
export const RERUN_CANCEL_KINDS = Object.freeze({
  limit: 'ended by its own time limit',
  replaced: 'replaced by a newer run',
  person: 'cancelled by a person',
  unexplained: 'cancelled with no reason on record',
});
/** What GitHub writes on a job when a person, or a token acting for one, cancels its run. */
const CANCELLED_BY_SOMEONE = 'The run was canceled by';
/** The page size of one check run's annotations. A job carries 50 at most, so a full page is not a whole reading. */
const RERUN_ANNOTATIONS_PAGE_SIZE = 100;
/** The page size of the runs on one head. A head carries a handful per workflow, so a list that says it has more is not a whole reading. */
const RERUN_HEAD_RUNS_PAGE_SIZE = 100;
/** The job states the read-back accepts for a job attempt 1 failed — the ruling's two, nothing beside them. */
export const RERUN_FAILED_RERUN_STATES = Object.freeze(['queued', 'in_progress']);
/** The shape of the re-run call — the other `actions/*` path the table reaches; the run id is digits alone. */
export const RERUN_FAILED_PATH_SHAPE = /\/actions\/runs\/\d+\/rerun-failed-jobs$/;

/**
 * Where `version_pr_runs_approve`'s descriptor spells the run id (header: "The third row whose token carries
 * `actions: write`") — the executor fills it once per run `version-pr-runs.mjs` fenced, ⛔ never from the payload.
 */
export const VERSION_PR_RUNS_RUN_SLOT = '{run_id}';
/** The approve call's path, filled (`runs/{digits}/approve`) or as the row spells it (the run slot). */
export const VERSION_PR_RUNS_APPROVE_PATH_SHAPE = /\/actions\/runs\/(?:\d+|\{run_id\})\/approve$/;

/**
 * The pull request a run's `head` fence reads: the run's `pull_requests[0].number`, or `null` when the run names
 * none (a fork pull request's run, whose `pull_requests` the platform leaves empty, or a missing field). Pure.
 */
export function rerunFailedPullNumber(run) {
  const n = Array.isArray(run?.pull_requests) ? run.pull_requests[0]?.number : undefined;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** What one cancelled job's annotations name as its end: a key of `RERUN_CANCEL_KINDS`. A job that names two is not `limit`. Pure. */
export function rerunCancelKind(annotations) {
  const says = (text) => annotations.some((a) => String(a?.message ?? '').trim().startsWith(text));
  if (says(CANCEL_CAUSE_SUPERSEDED)) return 'replaced';
  if (says(CANCELLED_BY_SOMEONE)) return 'person';
  return classifyCancelAnnotations(annotations).kind === 'timeout' ? 'limit' : 'unexplained';
}

/**
 * Why each cancelled job of attempt 1 ended: `{ causes: [{ id, name, kind }] }`, or `{ fail }` — the sentence — when one
 * job's annotations could not be read whole, which is a refusal, ⛔ never a pass. A job's id is its check run's id.
 * `read(path)` is the caller's own GET, answering `{ status, json, detail, call }`: the executor's and the seat's.
 * ⚠️ NOT PROVEN: whether the relay's token may read it. It carries no `checks` grant; the endpoint's page asks none for a
 * public repository, and `check-shard-attestation.mjs` holds that its own gates need one. A refused read is a refusal here.
 */
export async function rerunCancelCauses(repo, jobs, read) {
  const causes = [];
  for (const job of jobs.filter((j) => j?.conclusion === RERUN_CANCELLED_CONCLUSION)) {
    const r = await read(`/repos/${repo}/check-runs/${job.id}/annotations?per_page=${RERUN_ANNOTATIONS_PAGE_SIZE}`);
    if (r.status !== 200 || !Array.isArray(r.json) || r.json.length >= RERUN_ANNOTATIONS_PAGE_SIZE) {
      return { fail: `GET /repos/${repo}/check-runs/${job.id}/annotations -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}: why \`${job.name}\` was cancelled could not be read` };
    }
    causes.push({ id: job.id, name: job.name, kind: rerunCancelKind(r.json) });
  }
  return { causes };
}

/**
 * The OTHER runs of this run's workflow for a pull request on its head that started no earlier than it did: `{ later: [id] }`,
 * or `{ fail }` — the sentence — when the list could not be read whole, does not hold the run itself, or gives no start time.
 * By the start time and not the number: an older run that was re-run later holds the concurrency group just the same.
 */
export async function rerunLaterRuns(repo, run, read) {
  const path = `/repos/${repo}/actions/workflows/${run?.workflow_id}/runs`;
  const r = await read(`${path}?event=${RERUN_FAILED_EVENT}&head_sha=${run?.head_sha}&per_page=${RERUN_HEAD_RUNS_PAGE_SIZE}`);
  const runs = r.status === 200 && Array.isArray(r.json?.workflow_runs) ? r.json.workflow_runs : [];
  const startOf = (x) => Date.parse(x?.run_started_at ?? '');
  const whole = r.json?.total_count === runs.length && runs.some((x) => x?.id === run?.id) && [run, ...runs].every((x) => Number.isFinite(startOf(x)));
  if (!whole) return { fail: `GET ${path} -> HTTP ${r.status}${r.detail ? ` (${r.detail})` : ''}: whether a later run stands on head ${shortHead(run?.head_sha)} could not be read` };
  return { later: runs.filter((x) => x.id !== run.id && startOf(x) >= startOf(run)).map((x) => x.id) };
}

/**
 * What the failed fence needs beside the run, read AFTER a run that reads `completed`, so that no job can still change:
 * `{ causes, later }`, or `{ fail }`. The later runs are asked for whatever the run reads: a re-run of one that reads
 * `failure` takes the concurrency group from them just the same.
 */
export async function rerunCancelReading(repo, run, jobs, read) {
  const why = await rerunCancelCauses(repo, jobs, read);
  if (why.fail) return why;
  const on = await rerunLaterRuns(repo, run, read);
  return on.fail ? on : { causes: why.causes, later: on.later };
}

/** The kinds of cancel a run's jobs carry, each with its jobs: the part of a refusal that says what was seen. Pure. */
export function rerunCancelText(causes) {
  if (!causes) return 'why was not read';
  if (!causes.length) return 'no cancelled job listed';
  return Object.entries(RERUN_CANCEL_KINDS)
    .map(([kind, words]) => [words, causes.filter((c) => c.kind === kind).map((c) => c.name)])
    .filter(([, names]) => names.length)
    .map(([words, names]) => `${names.length} job(s) ${words} (${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''})`)
    .join(' and ');
}

const shortHead = (sha) => (typeof sha === 'string' ? sha.slice(0, 10) : null);

/**
 * The five fences on the RUN and its pull (the header's `run_rerun_failed`
 * section): `fence` its name, `wants` what the relay re-runs, `reads` the
 * field(s) the failure sentence quotes, `holds` the predicate. Each takes
 * `(run, pull, repo, cancel)`: `run` the run's own answer, `pull` the answer of
 * `GET /repos/{repo}/pulls/{n}` for the pull `rerunFailedPullNumber` names,
 * or `null` when the run names none, and `repo` the repository both were read
 * from (the stroke's), which only the workflow fence reads, and `cancel` what
 * `rerunCancelReading` answered, which only the failed fence reads:
 * `null` when it was not read, and every run then fails it. ⛔ The `head` fence never reads the copy
 * of the pull the run embeds. The other two fences — alone in its stroke, the
 * stroke-scoped grant — are the validator's. The executor judges these on the
 * two reads taken immediately before the POST; the seat's wrapper judges them
 * earlier, as an advisory refusal.
 */
export const RERUN_FAILED_FENCES = Object.freeze([
  Object.freeze({
    fence: 'workflow',
    wants: `a run whose path is one its repository lists (${rerunFailedWorkflowsText()}) — a closed list per repository, matched whole`,
    reads: (run, pull, repo) => `${run?.path ?? null} on ${repo ?? null}`,
    holds: (run, pull, repo) => typeof run?.path === 'string' && rerunFailedWorkflows(repo).includes(run.path),
  }),
  Object.freeze({
    fence: 'event',
    wants: `a ${RERUN_FAILED_EVENT} run — never a push, merge_group, schedule, release or workflow_dispatch one`,
    reads: (run) => run?.event,
    holds: (run) => run?.event === RERUN_FAILED_EVENT,
  }),
  Object.freeze({
    fence: 'once',
    wants: `run_attempt ${RERUN_FAILED_ATTEMPT} — a run is re-run at most once, and a second failure is real`,
    reads: (run) => run?.run_attempt,
    holds: (run) => run?.run_attempt === RERUN_FAILED_ATTEMPT,
  }),
  Object.freeze({
    fence: 'failed',
    wants: `status ${RERUN_FAILED_STATUS} with conclusion ${RERUN_FAILED_CONCLUSION}, or ${RERUN_CANCELLED_CONCLUSION} where every cancelled job was ${RERUN_CANCEL_KINDS.limit}, and in either case no later run of the workflow on its head`,
    reads: (run, pull, repo, cancel) =>
      `status ${run?.status ?? null}, conclusion ${run?.conclusion ?? null}` +
      (run?.conclusion === RERUN_CANCELLED_CONCLUSION ? `: ${rerunCancelText(cancel?.causes)}` : '') +
      (cancel?.later?.length ? `, and a later run on its head (${cancel.later.join(', ')})` : RERUN_JUDGED_CONCLUSIONS.includes(run?.conclusion) && !cancel?.later ? ', and whether a later run stands on its head was not read' : ''),
    holds: (run, pull, repo, cancel) =>
      run?.status === RERUN_FAILED_STATUS &&
      (run?.conclusion === RERUN_FAILED_CONCLUSION || (run?.conclusion === RERUN_CANCELLED_CONCLUSION && cancel?.causes?.length > 0 && cancel.causes.every((c) => c.kind === 'limit'))) &&
      cancel?.later?.length === 0,
  }),
  Object.freeze({
    fence: 'head',
    wants:
      "a run whose head_sha is its pull request's CURRENT head (the pull named by pull_requests[0], read with its own GET, " +
      "never the run's embedded copy), since a stale head's re-run checks a head the pull no longer has, and where the workflow's concurrency group is keyed by the pull number " +
      "(objectstack's ci.yml and check-links.yml) it cancels the current head's run",
    reads: (run, pull) => {
      const n = rerunFailedPullNumber(run);
      if (n === null) return "no pull_requests entry — a fork pull request's run, or none";
      return `head_sha ${shortHead(run?.head_sha)}, and pull #${n}'s own GET answers #${pull?.number ?? null} at head ${shortHead(pull?.head?.sha)}`;
    },
    holds: (run, pull) => {
      const n = rerunFailedPullNumber(run);
      return n !== null && typeof run?.head_sha === 'string' && run.head_sha !== '' && pull?.number === n && pull?.head?.sha === run.head_sha;
    },
  }),
]);

/**
 * The fences a run's answer and its pull's fail: `[{ fence, wants, got }]`, in `RERUN_FAILED_FENCES` order; `[]`
 * when all five hold. `pull` is the pull's own answer, or `null` when the run names no pull; `repo` is the
 * repository both were read from — absent, the workflow fence fails, since no repository lists anything; `cancel` is
 * `rerunCancelReading`'s, or `null`. Pure.
 */
export function rerunFailedFenceFailures(run, pull = null, repo = null, cancel = null) {
  return RERUN_FAILED_FENCES.filter((f) => !f.holds(run, pull, repo, cancel)).map((f) => ({ fence: f.fence, wants: f.wants, got: f.reads(run, pull, repo, cancel) ?? null }));
}

/** The sentence a fence refusal prints — every failing fence by name, what the run read and what the relay re-runs. Pure. */
export function rerunFailedFenceText(failures) {
  return failures.map((f) => `fence \`${f.fence}\`: the run reads ${JSON.stringify(f.got)}, and the relay re-runs only ${f.wants}`).join('; ');
}

/** The names of the jobs that concluded `failure` or ended at their time limit (`causes`) in one attempt's job list — the jobs the read-back looks for. Pure. */
export function failedJobNames(jobs, causes = []) {
  const out = [];
  const atLimit = new Set(causes.filter((c) => c.kind === 'limit').map((c) => c.id));
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if ((j?.conclusion === RERUN_FAILED_CONCLUSION || atLimit.has(j?.id)) && typeof j.name === 'string' && !out.includes(j.name)) out.push(j.name);
  }
  return out;
}

/**
 * What LANDED means for a `run_rerun_failed` (the header's section): `failed`
 * the job names attempt 1 failed or ended at their time limit, `run` the run read again after the POST,
 * `jobs` its attempt-2 job list. Answers `{ ok, pending, attempt, rerun,
 * notListed, other, why }`:
 *
 *   rerun      `[{ name, id, status }]` — each failed job listed in attempt 2 `queued` or `in_progress`;
 *   notListed  the failed names attempt 2 does not list yet — NAMED, never failed: a job is created when
 *              its needs finish (measured, header), so an aggregate job behind a re-running shard is absent;
 *   other      `[{ name, id, status, conclusion }]` — a failed job listed in any other state;
 *   ok         attempt 2, at least one `rerun`, and no `other`;
 *   pending    not landed YET — attempt 2 not seen, nothing re-running listed, or a job still in a pre-queue
 *              state (`waiting`, `requested`, `pending`) — the executor re-reads inside its window;
 *   neither    a FAILED action: a failed job listed `completed` in attempt 2 was not re-run as asked.
 *
 * Pure.
 */
export function rerunFailedReadBack({ failed = [], run = null, jobs = [] } = {}) {
  const want = RERUN_FAILED_ATTEMPT + 1;
  const attempt = run?.run_attempt ?? null;
  if (attempt !== want) {
    return { ok: false, pending: true, attempt, rerun: [], notListed: [...failed], other: [], why: `the run reads run_attempt ${JSON.stringify(attempt)}, not ${want} — the re-run has not shown as a new attempt` };
  }
  const listed = (Array.isArray(jobs) ? jobs : []).filter((j) => j && typeof j.name === 'string' && (j.run_attempt === undefined || j.run_attempt === want));
  const rerun = [];
  const notListed = [];
  const other = [];
  for (const name of failed) {
    const named = listed.filter((j) => j.name === name);
    if (named.length === 0) {
      notListed.push(name);
      continue;
    }
    const live = named.find((j) => RERUN_FAILED_RERUN_STATES.includes(j.status));
    if (live) rerun.push({ name, id: live.id ?? null, status: live.status });
    else other.push({ name, id: named[0].id ?? null, status: named[0].status ?? null, conclusion: named[0].conclusion ?? null });
  }
  const settled = other.filter((j) => j.status === RERUN_FAILED_STATUS);
  if (settled.length) {
    return { ok: false, pending: false, attempt, rerun, notListed, other, why: `attempt ${want} lists ${settled.map((j) => `\`${j.name}\` (job ${j.id}) ${j.status}${j.conclusion ? ` ${j.conclusion}` : ''}`).join(', ')} — a job attempt ${RERUN_FAILED_ATTEMPT} failed, not ${RERUN_FAILED_RERUN_STATES.join(' or ')}, so it was not re-run as asked` };
  }
  if (other.length) return { ok: false, pending: true, attempt, rerun, notListed, other, why: `attempt ${want} lists ${other.map((j) => `\`${j.name}\` (job ${j.id}) ${j.status}`).join(', ')} — not ${RERUN_FAILED_RERUN_STATES.join(' or ')} yet` };
  if (rerun.length === 0) return { ok: false, pending: true, attempt, rerun, notListed, other, why: `attempt ${want} lists none of the ${failed.length} job(s) attempt ${RERUN_FAILED_ATTEMPT} failed yet` };
  return { ok: true, pending: false, attempt, rerun, notListed, other, why: '' };
}

/** The read-back line a landing prints: the new attempt and its job ids, then what is not listed yet. Pure. */
export function rerunFailedLandedText(v) {
  const jobs = v.rerun.map((j) => `\`${j.name}\` job ${j.id} ${j.status}`).join(', ');
  const later = v.notListed.length ? ` · not listed yet: ${v.notListed.map((n) => `\`${n}\``).join(', ')} (a job is listed when its needs finish)` : '';
  return `attempt ${v.attempt} · re-run: ${jobs}${later}`;
}

/**
 * The front-of-queue enqueue (header: "The one row that reorders the merge
 * queue"). The mutation sends the pull's node id and the expected head; the
 * answer selects the entry the read-back judges. The queue read names the
 * pull's base by name and reads the entry list at the connection's page
 * maximum — `hasNextPage` true is a truncated SUBSET and is refused, since it
 * can hide a jumped entry.
 */
export const ENQUEUE_FRONT_MUTATION = 'mutation($id: ID!, $head: GitObjectID!) { enqueuePullRequest(input: { pullRequestId: $id, jump: true, expectedHeadOid: $head }) { mergeQueueEntry { position jump state pullRequest { number } } } }';
export const MERGE_QUEUE_PAGE_SIZE = 100;
export const MERGE_QUEUE_READ_QUERY = `query($owner: String!, $name: String!, $branch: String!) { repository(owner: $owner, name: $name) { mergeQueue(branch: $branch) { entries(first: ${MERGE_QUEUE_PAGE_SIZE}) { totalCount pageInfo { hasNextPage } nodes { position jump state pullRequest { number } } } } } }`;
/** The Version Packages pull, as the release workflow opens it (AGENTS.md Prime Directive #15) — never jumped, dequeued or armed. */
export const VERSION_PACKAGES_HEAD_PREFIX = 'changeset-release/';
export const VERSION_PACKAGES_TITLE = /^chore: version packages\b/i;
const NOT_VERSION_PACKAGES = `a pull that is not the Version Packages pull (head ${VERSION_PACKAGES_HEAD_PREFIX}*, or a "chore: version packages" title)`;
/**
 * The one check that keeps the relay off the Version Packages pull: `ENQUEUE_FRONT_FENCES`, `DEQUEUE_FENCES` and the
 * arming (`automerge-approval.mjs`) all ask it. A pull whose head ref was not read does not hold.
 */
export const RELEASE_FENCE = Object.freeze({
  fence: 'release',
  wants: `${NOT_VERSION_PACKAGES} — its merge is the release trigger`,
  reads: (c) => `head ref ${c.pull?.head?.ref ?? null}, title ${JSON.stringify(c.pull?.title ?? null)}`,
  holds: (c) => typeof c.pull?.head?.ref === 'string' && !c.pull.head.ref.startsWith(VERSION_PACKAGES_HEAD_PREFIX) && !VERSION_PACKAGES_TITLE.test(c.pull?.title ?? ''),
});

/**
 * A queue read's answer as the fences and the read-back see it: `{ present, complete, entries }` —
 * `present` the base has a merge queue, `complete` the list was read whole, `entries` `[{ number, jump, position, state }]`.
 * `null` when the answer carries no repository. Pure.
 */
export function mergeQueueOf(json) {
  const repo = json?.data?.repository;
  if (!repo || typeof repo !== 'object') return null;
  const queue = repo.mergeQueue;
  if (!queue) return { present: false, complete: true, entries: [] };
  const nodes = Array.isArray(queue.entries?.nodes) ? queue.entries.nodes : null;
  const complete = nodes !== null && queue.entries?.pageInfo?.hasNextPage === false;
  // `rollup` and `head` only when the query selected the entry's merge-group commit (`DEQUEUE_QUEUE_READ_QUERY`): null is unread, never a pass.
  const entries = (nodes ?? []).filter((e) => e && typeof e === 'object').map((e) => ({
    number: e.pullRequest?.number ?? null,
    jump: e.jump === true,
    position: Number.isInteger(e.position) ? e.position : null,
    state: e.state ?? null,
    ...('headCommit' in e ? { rollup: typeof e.headCommit?.statusCheckRollup?.state === 'string' ? e.headCommit.statusCheckRollup.state : null, head: e.headCommit?.oid ?? null } : {}),
  }));
  return { present: true, complete, entries };
}

/**
 * The fences on the PULL and its QUEUE (header): `fence` its name, `wants` what the relay jumps, `reads` what the
 * failure sentence quotes, `holds` the predicate. Each takes one context `{ pull, expectedHeadSha, governed, queue }`:
 * `pull` the pull's own GET, `governed` the governed slice of its whole file list (`governedPathsIn`), `queue`
 * `mergeQueueOf`'s reading of its base's queue. The two other fences — alone in its stroke, the stroke-scoped grant —
 * are the validator's. The executor judges these on the reads taken immediately before the mutation.
 */
export const ENQUEUE_FRONT_FENCES = Object.freeze([
  Object.freeze({ fence: 'open', wants: 'an open pull', reads: (c) => `state ${c.pull?.state ?? null}`, holds: (c) => c.pull?.state === 'open' }),
  Object.freeze({ fence: 'ready', wants: 'a pull out of draft', reads: (c) => `draft ${c.pull?.draft ?? null}`, holds: (c) => c.pull?.draft === false }),
  Object.freeze({
    fence: 'head',
    wants: 'a pull whose current head is expected_head_sha, the head the seat accepted',
    reads: (c) => `head ${shortHead(c.pull?.head?.sha)}, expected ${shortHead(c.expectedHeadSha)}`,
    holds: (c) => typeof c.pull?.head?.sha === 'string' && c.pull.head.sha === c.expectedHeadSha,
  }),
  RELEASE_FENCE,
  Object.freeze({
    fence: 'governed',
    wants: "a pull whose whole file list touches no governed surface — a governed pull's place in the queue stays a human's",
    reads: (c) => (Array.isArray(c.governed) ? `${c.governed.length} governed path(s)${c.governed.length ? `: ${c.governed.slice(0, 3).join(', ')}` : ''}` : 'the file list unread'),
    holds: (c) => Array.isArray(c.governed) && c.governed.length === 0,
  }),
  Object.freeze({
    fence: 'size',
    wants: `at most ${HUMAN_MERGE_LINE_THRESHOLD} changed lines (additions + deletions), or a larger pull whose authorised approval stands on its current head or is carried to it by an authorised comment (\`approval_comment\`) — a larger pull lands the way a Tier H one does`,
    reads: (c) => `${(c.pull?.additions ?? 0) + (c.pull?.deletions ?? 0)} changed line(s)${c.approval ? `, ${c.approval.reading}` : ''}`,
    holds: (c) => Number.isInteger(c.pull?.additions) && Number.isInteger(c.pull?.deletions) && (c.pull.additions + c.pull.deletions <= HUMAN_MERGE_LINE_THRESHOLD || c.approval?.lifts === true),
  }),
  Object.freeze({
    fence: 'queue',
    wants: "a base with a merge queue whose entry list was read whole",
    reads: (c) => (!c.queue ? 'the queue unread' : !c.queue.present ? 'no merge queue on the base' : `${c.queue.entries.length} entr(ies), ${c.queue.complete ? 'read whole' : 'a truncated list'}`),
    holds: (c) => Boolean(c.queue?.present && c.queue.complete),
  }),
  Object.freeze({
    fence: 'one-jump',
    wants: 'a queue with no entry already jumped — one jumped pull per repository at a time, this pull included',
    reads: (c) => {
      const jumped = (c.queue?.entries ?? []).filter((e) => e.jump).map((e) => `#${e.number}`);
      return jumped.length ? `jumped: ${jumped.join(', ')}` : 'none jumped';
    },
    holds: (c) => Boolean(c.queue) && !c.queue.entries.some((e) => e.jump),
  }),
]);

/** The fences a context fails: `[{ fence, wants, got }]`, in `ENQUEUE_FRONT_FENCES` order; `[]` when all hold. Pure. */
export function enqueueFrontFenceFailures(ctx) {
  return ENQUEUE_FRONT_FENCES.filter((f) => !f.holds(ctx)).map((f) => ({ fence: f.fence, wants: f.wants, got: f.reads(ctx) ?? null }));
}

/** The sentence a fence refusal prints — every failing fence by name, what was read and what the relay jumps. Pure. */
export function enqueueFrontFenceText(failures) {
  return failures.map((f) => `fence \`${f.fence}\`: the relay read ${JSON.stringify(f.got)}, and it jumps only ${f.wants}`).join('; ');
}

/**
 * What LANDED means for a `pr_enqueue_front` (header): the queue read back after the mutation shows the pull's entry
 * with `jump` true and no entry ahead of it (the lowest position — the platform's numbering base is not assumed).
 * Answers `{ ok, pending, entry, ahead, why }`: `pending` the entry not listed yet (the executor re-reads inside its
 * window); neither `ok` nor `pending` a FAILED action — the pull queued without the jump, or behind another. Pure.
 */
export function enqueueFrontReadBack({ pull, queue } = {}) {
  if (!queue?.present) return { ok: false, pending: true, entry: null, ahead: [], why: 'the queue read back shows no merge queue on the base' };
  const entry = queue.entries.find((e) => e.number === pull) ?? null;
  if (!entry) return { ok: false, pending: true, entry, ahead: [], why: `the queue read back lists no entry for #${pull}` };
  const ahead = queue.entries.filter((e) => e.number !== pull && Number.isInteger(e.position) && Number.isInteger(entry.position) && e.position < entry.position).map((e) => e.number);
  if (!entry.jump) return { ok: false, pending: false, entry, ahead, why: `#${pull} IS in the merge queue at position ${entry.position} but its entry reads jump false — queued at its place, not jumped` };
  if (!Number.isInteger(entry.position)) return { ok: false, pending: true, entry, ahead, why: `#${pull}'s entry reads no position yet` };
  if (ahead.length) return { ok: false, pending: false, entry, ahead, why: `#${pull} IS in the merge queue, jumped, at position ${entry.position}, behind ${ahead.map((n) => `#${n}`).join(', ')}` };
  return { ok: true, pending: false, entry, ahead, why: '' };
}

/** The read-back line a landing prints. Pure. */
export function enqueueFrontLandedText(v, total) {
  return `#${v.entry.number} at the front of the merge queue · position ${v.entry.position} · jump true · ${v.entry.state ?? 'state unread'} · ${total} entr(ies) queued`;
}

/** The jump's SIZE lift (header: "The SIZE lift"): one page of reviews at this size; a full page is a truncated SUBSET. */
export const ENQUEUE_FRONT_REVIEWS_PAGE_SIZE = 100;
/** The fewest leading hex characters of the head a carrying comment must spell (git's own default abbreviation). */
export const CARRIED_HEAD_MIN_CHARS = 7;

/**
 * The jump's SIZE lift (header: "The SIZE lift"), judged on reads the executor took. `verdict` is the queue guard's
 * `authorizedApprovalVerdict` over the pull's reviews (null: not read whole), `headSha` the pull's current head,
 * `comment` the `approval_comment`'s own GET answer `{ status, json }` (null: the action names none), `pull` the
 * pull's number, `approvers` the authorised logins (`GOVERNED_APPROVERS`) and `signatureOf` the seat-signature
 * reader (`readSignatureLine`) — both passed in so this file imports no guard; a reader missing carries nothing.
 * Answers `{ lifts, way, reading }`: `way` is `head`, `carried` or null; `reading` is what the size fence's
 * sentence quotes. Pure.
 */
export function enqueueFrontSizeLift({ verdict = null, headSha = null, comment = null, pull = null, approvers = [], signatureOf = null } = {}) {
  if (!verdict || verdict.state === 'unreadable' || !Array.isArray(verdict.approvals)) return { lifts: false, way: null, reading: `the reviews unread${verdict?.reason ? ` (${verdict.reason})` : ''}` };
  const head = typeof headSha === 'string' ? headSha.toLowerCase() : '';
  const approvals = verdict.approvals.filter((a) => typeof a?.login === 'string' && a.login !== '');
  if (approvals.length === 0) return { lifts: false, way: null, reading: 'no authorised APPROVED review' };
  const onHead = approvals.filter((a) => head !== '' && a.commitId === head);
  if (onHead.length) return { lifts: true, way: 'head', reading: `authorised approval by ${onHead.map((a) => a.login).join(', ')} on the current head` };
  const earlier = `authorised approval by ${approvals.map((a) => `${a.login} on ${shortHead(a.commitId) || 'an unread commit'}`).join(', ')}, not on the current head ${shortHead(head)}`;
  if (comment === null) return { lifts: false, way: null, reading: `${earlier}, and no \`approval_comment\` carries it` };
  const c = comment.json;
  if (comment.status !== 200 || !isObject(c)) return { lifts: false, way: null, reading: `${earlier}; the approval_comment could not be read (HTTP ${comment.status ?? 'none'})` };
  const author = c.user?.login ?? null;
  if (!approvers.includes(author)) return { lifts: false, way: null, reading: `${earlier}; the approval_comment's author ${author ?? 'unread'} is not an authorised approver` };
  if (!new RegExp(`/issues/${pull}$`).test(String(c.issue_url ?? ''))) return { lifts: false, way: null, reading: `${earlier}; the approval_comment is not on #${pull}` };
  if (typeof signatureOf !== 'function') return { lifts: false, way: null, reading: `${earlier}; the approval_comment's lines were not judged for a seat signature` };
  // Every line is read, not only the first: a signature lower down is a seat's record all the same (header).
  const seat = String(c.body ?? '').split(/\r?\n/u).map((line) => signatureOf(line)).find(Boolean) ?? null;
  if (seat) return { lifts: false, way: null, reading: `${earlier}; the approval_comment by ${author} holds the seat signature ${seatOf(seat)} — a seat's comment is no carried approval` };
  const tokens = String(c.body ?? '').match(/\b[0-9a-f]{7,40}\b/giu) ?? [];
  const carries = head !== '' && tokens.some((tok) => tok.length >= CARRIED_HEAD_MIN_CHARS && head.startsWith(tok.toLowerCase()));
  if (!carries) return { lifts: false, way: null, reading: `${earlier}; the approval_comment by ${author} names no prefix of the current head` };
  return { lifts: true, way: 'carried', reading: `authorised approval by ${approvals.map((a) => a.login).join(', ')} carried to the current head by ${author}'s comment ${c.id ?? ''}`.trimEnd() };
}

/**
 * The dequeue (header: "The one row that takes a pull OUT of the merge queue"). The mutation sends the pull's node
 * id; the queue read is the jump's plus each entry's merge-group commit rollup, the `own-failure` cause's reading.
 */
export const DEQUEUE_MUTATION = 'mutation($id: ID!) { dequeuePullRequest(input: { id: $id }) { mergeQueueEntry { position state pullRequest { number } } } }';
export const DEQUEUE_QUEUE_READ_QUERY = `query($owner: String!, $name: String!, $branch: String!) { repository(owner: $owner, name: $name) { mergeQueue(branch: $branch) { entries(first: ${MERGE_QUEUE_PAGE_SIZE}) { totalCount pageInfo { hasNextPage } nodes { position jump state pullRequest { number } headCommit { oid statusCheckRollup { state } } } } } } }`;
/**
 * The relay's own comment author — the only author whose signed comment answers the `seat-asks` cause, since any
 * account may comment on a public pull. `check-handover.mjs`'s `FLEET_BOT_LOGIN`, spelled here so the relay imports
 * no seat tool; `execute.mjs --self-test` holds the two equal.
 */
export const RELAY_COMMENT_AUTHOR = 'objectstack-fleet[bot]';
/** The three causes the queue card fences the dequeue to (header) — `cause`, a closed enum. */
export const DEQUEUE_CAUSES = Object.freeze(['conflict', 'own-failure', 'seat-asks']);
/** The cause no payload may name (header): a job of the entry's merge group stands still in one step. */
export const STOPPED_JOB_CAUSE = 'stopped-job';
/** The least time that step has been running. The script's own rule asks for more. */
export const STOPPED_STEP_FLOOR_MS = 10 * 60_000;
/** The `own-failure` readings: the entry's own state, or its merge-group commit's rollup. */
export const DEQUEUE_FAILED_ENTRY_STATES = Object.freeze(['UNMERGEABLE']);
export const DEQUEUE_FAILED_ROLLUPS = Object.freeze(['FAILURE', 'ERROR']);
/** The seat's `reason`, carried into the audit comment — bounded: it is the cause's evidence, not a report. */
export const MAX_DEQUEUE_REASON_BYTES = 1000;

const entryOf = (c) => (c.queue?.entries ?? []).find((e) => e.number === c.number) ?? null;
/** A signature reading's seat and account as text; `seat` is the reader's seat mark — a number (`#N`) or `@account`. */
function seatOf(sig) {
  return `${sig.lane}${typeof sig.seat === 'string' ? sig.seat : `#${sig.seat}`} · ${sig.account}`;
}

/**
 * Is `signature` (a `readSignatureLine` reading) the pull's landing seat — the same lane, seat mark (the number, or
 * `@account` for a seat named by its account: the two never match each other) and account as `landing`, the
 * reading of the pull body's signed trailer — under `session`? The `seat-asks` proof (header). The executor hands
 * in both readings as readers compare them (`comparedSignature`, `check-half-states.mjs`), so a seat renamed
 * after it signed the trailer under its old number is still that pull's landing seat. Pure.
 */
export function signedByLandingSeat(signature, landing, session) {
  return Boolean(signature && landing) && signature.session === session && signature.lane === landing.lane && signature.seat === landing.seat && signature.account === landing.account;
}

/** The step `stopped-job` is about, on the relay's own read of the job: still in progress, with the start the caller read. */
const stoppedStepOf = (c) => (c.job?.steps ?? []).find((s) => s?.status === 'in_progress' && s.name === c.stopped?.step && s.started_at === c.stopped?.startedAt) ?? null;

/** What each cause reads and whether it holds — the `cause` fence's two halves, keyed by cause. Pure. */
const DEQUEUE_CAUSE_JUDGES = Object.freeze({
  conflict: Object.freeze({
    wants: 'a pull whose mergeable_state reads dirty — its entry conflicts with its base',
    reads: (c) => `mergeable_state ${c.pull?.mergeable_state ?? null}, mergeable ${c.pull?.mergeable ?? null}`,
    holds: (c) => c.pull?.mergeable_state === 'dirty',
  }),
  'own-failure': Object.freeze({
    wants: `an entry whose queue build failed — its state ${DEQUEUE_FAILED_ENTRY_STATES.join('/')} or its merge-group rollup ${DEQUEUE_FAILED_ROLLUPS.join('/')}`,
    reads: (c) => {
      const e = entryOf(c);
      return e ? `entry state ${e.state ?? null}, merge-group rollup ${e.rollup ?? null}` : 'no entry read';
    },
    holds: (c) => {
      const e = entryOf(c);
      return Boolean(e) && (DEQUEUE_FAILED_ENTRY_STATES.includes(e.state) || DEQUEUE_FAILED_ROLLUPS.includes(e.rollup));
    },
  }),
  'seat-asks': Object.freeze({
    wants: "a pull whose body's signed trailer names its landing seat, carrying a fleet comment signed by that seat and account under the dispatching session — its landing seat asks",
    reads: (c) => {
      if (!c.landing) return "the pull body's signed trailer names no seat";
      const seat = seatOf(c.landing);
      return c.signed === true ? `landing seat ${seat}, signed by ${seat} · ${c.session}` : c.signed === false ? `landing seat ${seat}, no fleet comment on it signed by ${seat} · ${c.session}` : `landing seat ${seat}, its comments unread`;
    },
    holds: (c) => Boolean(c.landing) && c.signed === true,
  }),
  [STOPPED_JOB_CAUSE]: Object.freeze({
    wants: `an entry whose own merge group has a job in progress, on the step the caller read and with the same start, for at least ${STOPPED_STEP_FLOOR_MS / 60_000} minutes`,
    reads: (c) => {
      if (!c.job) return 'no job read';
      const step = stoppedStepOf(c);
      const on = step ? `on one step since ${step.started_at}, ${Math.floor((c.now - Date.parse(step.started_at)) / 1000)} s` : 'no longer on that step';
      return `job ${c.job.id} ${c.job.status ?? null} ${on}, on ${shortHead(c.job.head_sha)} of ${c.job.head_branch ?? null}, the entry's merge group at ${shortHead(entryOf(c)?.head)}`;
    },
    holds: (c) => {
      const step = stoppedStepOf(c);
      return Boolean(step) && c.job.status === 'in_progress'
        && typeof c.job.head_sha === 'string' && c.job.head_sha === entryOf(c)?.head
        && String(c.job.head_branch).startsWith(`gh-readonly-queue/${c.pull?.base?.ref}/pr-${c.number}-`)
        && c.now - Date.parse(step.started_at) >= STOPPED_STEP_FLOOR_MS;
    },
  }),
});

/**
 * The fences on the PULL, its QUEUE and the CAUSE (header). Each takes one context
 * `{ number, pull, expectedHeadSha, queue, cause, session, landing, signed, stopped, job, now }`: `pull` the pull's own GET, `queue`
 * `mergeQueueOf`'s reading of `DEQUEUE_QUEUE_READ_QUERY`, `landing` the seat the pull body's signed trailer names
 * (a `readSignatureLine` reading, or null), `signed` whether that seat signed a fleet comment on it under the
 * dispatching session (null: not read — read only for `seat-asks`, and only when `landing` is read), `stopped` the `{ job, step, startedAt }` the caller of
 * `stopped-job` read and `job` the relay's own read of that job at `now`. Alone in its stroke and the grant are the validator's.
 */
export const DEQUEUE_FENCES = Object.freeze([
  Object.freeze({ fence: 'open', wants: 'an open pull', reads: (c) => `state ${c.pull?.state ?? null}`, holds: (c) => c.pull?.state === 'open' }),
  Object.freeze({
    fence: 'head',
    wants: 'a pull whose current head is expected_head_sha, the head the seat read its cause on',
    reads: (c) => `head ${shortHead(c.pull?.head?.sha)}, expected ${shortHead(c.expectedHeadSha)}`,
    holds: (c) => typeof c.pull?.head?.sha === 'string' && c.pull.head.sha === c.expectedHeadSha,
  }),
  Object.freeze({ ...RELEASE_FENCE, wants: `${NOT_VERSION_PACKAGES} — its queue place is the maintainer's` }),
  Object.freeze({
    fence: 'queue',
    wants: 'a base with a merge queue whose entry list was read whole',
    reads: (c) => (!c.queue ? 'the queue unread' : !c.queue.present ? 'no merge queue on the base' : `${c.queue.entries.length} entr(ies), ${c.queue.complete ? 'read whole' : 'a truncated list'}`),
    holds: (c) => Boolean(c.queue?.present && c.queue.complete),
  }),
  Object.freeze({
    fence: 'queued',
    wants: 'a pull the queue lists',
    reads: (c) => (entryOf(c) ? `listed at position ${entryOf(c).position}` : `#${c.number} not listed`),
    holds: (c) => entryOf(c) !== null,
  }),
  Object.freeze({
    fence: 'cause',
    wants: `one of ${DEQUEUE_CAUSES.join(', ')}, holding on what the relay reads`,
    reads: (c) => (DEQUEUE_CAUSE_JUDGES[c.cause] ? `cause ${c.cause}: ${DEQUEUE_CAUSE_JUDGES[c.cause].reads(c)}` : `cause ${JSON.stringify(c.cause ?? null)}`),
    holds: (c) => Boolean(DEQUEUE_CAUSE_JUDGES[c.cause]?.holds(c)),
  }),
]);

/** The fences a context fails: `[{ fence, wants, got }]`, in `DEQUEUE_FENCES` order; `[]` when all hold. Pure. */
export function dequeueFenceFailures(ctx) {
  return DEQUEUE_FENCES.filter((f) => !f.holds(ctx)).map((f) => ({ fence: f.fence, wants: f.fence === 'cause' && DEQUEUE_CAUSE_JUDGES[ctx.cause] ? DEQUEUE_CAUSE_JUDGES[ctx.cause].wants : f.wants, got: f.reads(ctx) ?? null }));
}

/** The sentence a fence refusal prints. Pure. */
export function dequeueFenceText(failures) {
  return failures.map((f) => `fence \`${f.fence}\`: the relay read ${JSON.stringify(f.got)}, and it dequeues only ${f.wants}`).join('; ');
}

/** What the relay read for the cause, as the audit comment and the landed row quote it. Pure. */
export function dequeueCauseReading(ctx) {
  return DEQUEUE_CAUSE_JUDGES[ctx.cause]?.reads(ctx) ?? 'unread';
}

/**
 * The ONE audit comment a dequeue leaves on the pull, before the mutation (header). It opens with the dispatching
 * session and the request, names the cause, what the relay read for it and the seat's reason. Pure.
 */
export function dequeueAuditBody({ session, requestId, number, cause, reading, reason }) {
  return [
    `Relay \`pr_dequeue\` · ${session} · request \`${requestId}\``,
    '',
    `**Merge-queue dequeue of #${number} — cause \`${cause}\`.**`,
    '',
    `- Relay read: ${reading}.`,
    `- Seat's reason: ${String(reason ?? '').trim()}`,
    '',
    'The relay sends `dequeuePullRequest` after this comment and confirms the removal by reading the queue back; the run row of this request carries the outcome. ' + (cause === STOPPED_JOB_CAUSE ? 'Nothing queues it again by itself: the reason says when to.' : 'Re-queue once the cause is fixed (`landing-operations.md`, the landing seat\'s queue duty).'),
  ].join('\n');
}

/**
 * What LANDED means for a `pr_dequeue` (header): the queue read back no longer lists the pull. Answers
 * `{ ok, pending, why }`: `pending` the entry still listed, or the list not read whole (the executor re-reads inside
 * its window). A base that reads no merge queue lists nothing — the pull is out of it. Pure.
 */
export function dequeueReadBack({ pull, queue } = {}) {
  if (!queue) return { ok: false, pending: true, why: 'the queue was not read back' };
  if (!queue.present) return { ok: true, pending: false, why: '' };
  if (!queue.complete) return { ok: false, pending: true, why: 'the queue read back is a truncated list, which cannot show the entry gone' };
  const entry = queue.entries.find((e) => e.number === pull) ?? null;
  if (entry) return { ok: false, pending: true, why: `the queue read back still lists #${pull} at position ${entry.position}` };
  return { ok: true, pending: false, why: '' };
}

/**
 * The second half of a dequeue's landing (header): ONE of the pull's own GETs once the queue no longer lists it —
 * still open and `merged` false, so it left the queue without landing. The executor takes TWO such reads, one poll
 * apart, and lands only when both are `ok`. `{ ok, pending, why }` for each read: a read that is not a 200 object
 * is `pending` (read again inside the window); a merged pull, or one closed unmerged, is a terminal failure. Pure.
 */
export function dequeuePullAfter(answer) {
  const p = answer?.json;
  if (answer?.status !== 200 || !isObject(p)) return { ok: false, pending: true, why: `the pull's own read answered HTTP ${answer?.status ?? 'none'}, so "not landed" was not read` };
  if (p.merged === true || p.merged_at) return { ok: false, pending: false, why: `the pull MERGED${p.merged_at ? ` at ${p.merged_at}` : ''} — it left the queue by landing, not by this dequeue` };
  if (p.state !== 'open') return { ok: false, pending: false, why: `the pull reads state ${p.state ?? null}, not open — it left the queue closed, not by this dequeue alone` };
  if (p.merged !== false) return { ok: false, pending: true, why: `the pull's merged reads ${p.merged ?? null}, not false` };
  return { ok: true, pending: false, why: '' };
}

/** The read-back line a landing prints. Pure. */
export function dequeueLandedText({ pull, total, auditId }) {
  return `#${pull} out of the merge queue and still open, unmerged · read back ${total} entr(ies), none is #${pull} · audit comment ${auditId}`;
}

/** The two modes of the hierarchy rows (header: "The two rows that write an issue's hierarchy") — the descriptor's `subIssue.mode`. */
export const SUB_ISSUE_MODES = Object.freeze(['add', 'remove']);

const sameRepo = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
/** `owner/name` an issue answer says it is on NOW (its `repository_url`), or null. Pure. */
const answeredRepo = (json) => /\/repos\/([^/]+\/[^/]+)$/.exec(String(json?.repository_url ?? ''))?.[1] ?? null;

/**
 * Why one `GET /repos/{repo}/issues/{n}` answer is NOT a card a hierarchy link may name — or null when it is an
 * issue on `repo` answering as #`number` with an integer `id`. `answer` is `{ status, json }`. Pure.
 */
export function subIssueCardFailure(answer, repo, number) {
  if (!answer || answer.status !== 200 || !isObject(answer.json)) return `#${number} could not be read (HTTP ${answer?.status ?? 'none'})`;
  const card = answer.json;
  if (card.pull_request) return `#${number} is a pull request — only an issue is a parent or a sub-issue`;
  const at = answeredRepo(card);
  if (!sameRepo(at, repo)) return `#${number} no longer answers from ${repo}: ${at ? `it answers from ${at}${Number.isInteger(card.number) ? ` as #${card.number}` : ''} — transferred` : 'its repository could not be read'}`;
  if (!Number.isSafeInteger(card.id) || card.id < 1) return `#${number} answers with no integer id, so no sub_issue_id can be sent for it`;
  return null;
}

/**
 * Does the child's own parent read (`GET /repos/{repo}/issues/{child}/parent`, `{ status, json }`) name THIS
 * parent — the add's measured no-op? Pure.
 */
export function subIssueAlreadyHere({ repo, parentNumber, childParent } = {}) {
  return childParent?.status === 200 && isObject(childParent.json) && childParent.json.number === parentNumber && sameRepo(answeredRepo(childParent.json), repo);
}

/**
 * The fences on the two cards (the header's hierarchy section), each judged on what the executor READ —
 * `ctx` is `{ mode, repo, parentNumber, childNumber, parent, child, childParent, list }`: `parent` and `child`
 * the two issue answers, `childParent` the child's parent read (add), `list` the parent's sub-issue list read
 * whole (remove) as `{ items }` or `{ fail }`. A read the executor did not take is `undefined`, and a fence
 * whose read is missing FAILS, naming that — an unread fact is never a pass. `modes` the rows a fence binds.
 */
export const SUB_ISSUE_FENCES = Object.freeze([
  Object.freeze({
    fence: 'parent',
    modes: SUB_ISSUE_MODES,
    wants: "the parent number answering as an issue — never a pull request — on the stroke's own repository",
    fails: (c) => subIssueCardFailure(c.parent, c.repo, c.parentNumber),
  }),
  Object.freeze({
    fence: 'child',
    modes: SUB_ISSUE_MODES,
    wants: "the child number answering as an issue with an integer id — never a pull request — on the stroke's own repository",
    fails: (c) => subIssueCardFailure(c.child, c.repo, c.childNumber),
  }),
  Object.freeze({
    fence: 'free',
    modes: Object.freeze(['add']),
    wants: "a child with no parent (its parent read answers 404) or this parent already — the relay never sends replace_parent",
    fails: (c) => {
      const r = c.childParent;
      if (r === undefined) return "the child's parent was not read, because the cards above did not pass";
      if (r?.status === 404) return null;
      if (r?.status === 200 && isObject(r.json)) {
        if (subIssueAlreadyHere(c)) return null;
        const at = answeredRepo(r.json) ?? 'an unknown repository';
        return `#${c.childNumber} is already a sub-issue of ${at}#${r.json.number ?? '?'} — remove it there first (a sub_issue_remove), the relay never moves it`;
      }
      return `the child's parent read answered HTTP ${r?.status ?? 'none'}${typeof r?.json?.message === 'string' ? ` (${r.json.message})` : ''}, neither a parent nor 404`;
    },
  }),
  Object.freeze({
    fence: 'listed',
    modes: Object.freeze(['remove']),
    wants: "a child the parent's own sub-issue list lists, by its id",
    fails: (c) => {
      if (c.list === undefined) return "the parent's sub-issue list was not read, because the cards above did not pass";
      if (c.list?.fail) return c.list.fail;
      const id = c.child?.json?.id;
      const items = Array.isArray(c.list?.items) ? c.list.items : [];
      return items.some((i) => i?.id === id) ? null : `#${c.parentNumber}'s sub-issue list (${items.length}) does not list #${c.childNumber} (id ${id ?? '?'})`;
    },
  }),
]);

/** The fences `ctx` fails for its mode: `[{ fence, wants, got }]` in `SUB_ISSUE_FENCES` order; `[]` when all hold. Pure. */
export function subIssueFenceFailures(ctx = {}) {
  return SUB_ISSUE_FENCES.filter((f) => f.modes.includes(ctx.mode)).map((f) => ({ fence: f.fence, wants: f.wants, got: f.fails(ctx) })).filter((f) => f.got !== null);
}

/** The sentence a hierarchy fence refusal prints — every failing fence by name, what was read, what the relay links. Pure. */
export function subIssueFenceText(failures) {
  return failures.map((f) => `fence \`${f.fence}\`: ${f.got}, and the relay links only ${f.wants}`).join('; ');
}

/**
 * What LANDED means for a hierarchy row (the header's section): the parent's sub-issue list, read whole after
 * the write, lists the child's `id` (add) or does not (remove). `items` the list's entries. Answers
 * `{ ok, listed, count, why }`. Pure.
 */
export function subIssueReadBack({ mode, childId, items = [] } = {}) {
  const list = Array.isArray(items) ? items : [];
  const listed = list.some((i) => i?.id === childId);
  const ok = mode === 'add' ? listed : mode === 'remove' ? !listed : false;
  const why = ok ? '' : mode === 'add' ? `the parent's sub-issue list (${list.length}) does not list the child's id ${childId}` : mode === 'remove' ? `the parent's sub-issue list (${list.length}) still lists the child's id ${childId}` : `no hierarchy mode ${JSON.stringify(mode)}`;
  return { ok, listed, count: list.length, why };
}

/** The row a landed hierarchy action prints: the link as the parent's list reads it back. Pure. */
export function subIssueLandedText({ mode, parentNumber, childNumber, childId, count, noop = false }) {
  if (mode === 'add') return `${noop ? 'no-op, nothing sent: ' : ''}#${childNumber} (id ${childId}) is a sub-issue of #${parentNumber} · its list reads ${count} sub-issue(s)${noop ? ' — the child already answered to this parent' : ''}`;
  return `#${childNumber} (id ${childId}) is no longer a sub-issue of #${parentNumber} · its list reads ${count} sub-issue(s)`;
}

/**
 * One repository advisory's id (header: "The rows that write a security advisory"): `GHSA` and three groups
 * of four lowercase letters or digits. It is spelled into a path, so the field kind `ghsa` admits this and nothing else.
 */
export const GHSA_ID_SHAPE = /^GHSA(-[0-9a-z]{4}){3}$/;
/** The path of ONE advisory — one of the three `security-advisories` paths a row reaches (`REFUSED_PATH_FAMILIES`). */
export const ADVISORY_PATH_SHAPE = /\/security-advisories\/GHSA(-[0-9a-z]{4}){3}$/;
/** The private-report endpoint — the second, `advisory_report`'s POST. */
export const ADVISORY_REPORTS_PATH_SHAPE = /\/security-advisories\/reports$/;
/**
 * The collection itself — the third, `advisory_create`'s POST, which creates a DRAFT. The same path answers the list
 * to a `GET`, which `advisory_list` alone sends, on its own page of it (`ADVISORY_LIST_PAGE_PATH_SHAPE`;
 * `validate.mjs --self-test` pins the verbs every row sends here).
 */
export const ADVISORY_CREATE_PATH_SHAPE = /^\/repos\/[^/]+\/[^/]+\/security-advisories$/;
/** The one ecosystem a draft's `vulnerabilities` entry names: every package this fleet ships is an npm package. */
export const ADVISORY_CREATE_ECOSYSTEM = 'npm';
/** An npm package name, scoped or not, as the registry spells one — the only shape a draft's package takes. */
export const NPM_PACKAGE_SHAPE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
/** The states an advisory takes a collaborator in through the relay: an unpublished, open advisory's. */
export const ADVISORY_OPEN_STATES = Object.freeze(['triage', 'draft']);
/** The state a publish lands in — reached by `advisory_state` from `draft` alone, through the `versions` fence (header). */
export const ADVISORY_PUBLISHED_STATE = 'published';
/**
 * The transitions `advisory_state` may make, as target → the states it may leave (header): accepting a report is
 * `triage` → `draft` and reopening a closed advisory `closed` → `draft`; closing is `triage` or `draft` → `closed`;
 * publishing is `draft` → `published`, once the versions are set (the `versions` fence of `ADVISORY_FENCES`). Nothing
 * leaves `published` or `withdrawn`. Its keys are the field's closed enum; a state it does not name fails closed.
 */
export const ADVISORY_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['triage', 'closed']),
  closed: Object.freeze(['triage', 'draft']),
  [ADVISORY_PUBLISHED_STATE]: Object.freeze(['draft']),
});
/** The states `advisory_state` may ask for — exactly `ADVISORY_TRANSITIONS`' keys. */
export const ADVISORY_SETTABLE_STATES = Object.freeze(Object.keys(ADVISORY_TRANSITIONS));
/**
 * A state refused BY NAME as a value, with why — none since the maintainer's ruling that the relay publishes
 * (header): `published` left this table for `ADVISORY_TRANSITIONS`. Kept as the field's `named` refusals.
 */
export const ADVISORY_REFUSED_STATES = Object.freeze({});
/** The states `advisory_versions` writes in: a draft — a closed advisory is reopened to one first (header). */
export const ADVISORY_VERSIONS_STATES = Object.freeze(['draft']);

/** One release version as the versions row spells one: MAJOR.MINOR.PATCH, no leading zero, no pre-release or build tag. */
const RELEASE_VERSION = '(?:0|[1-9][0-9]{0,5})\\.(?:0|[1-9][0-9]{0,5})\\.(?:0|[1-9][0-9]{0,5})';
/**
 * One pre-release identifier as semver 2.0.0 spells one: a number with no leading zero, or letters, digits and hyphens
 * carrying at least one non-digit — each capped, like a release version's parts.
 */
const PRERELEASE_IDENTIFIER = '(?:0|[1-9][0-9]{0,5}|(?=[0-9]*[A-Za-z-])[0-9A-Za-z-]{1,20})';
/**
 * A range bound (header): a release version, or a pre-release of one — a hyphen and one to four dot-separated
 * identifiers, as in `17.0.0-rc.6` or `19.0.0-next.1` — and never a build tag. GitHub's own guide to an advisory's
 * affected versions admits one ("The version must begin with a number followed by any number of numbers, letters,
 * dots, dashes, or underscores", its example `>= 3.4.0-rc.0, <= 3.4.9`), and orders a pre-release before its release.
 */
const BOUND_VERSION = `${RELEASE_VERSION}(?:-${PRERELEASE_IDENTIFIER}(?:\\.${PRERELEASE_IDENTIFIER}){0,3})?`;
/** A release version, whole — what `patched_versions` names. */
export const ADVISORY_VERSION_SHAPE = new RegExp(`^${RELEASE_VERSION}$`);
/** A range bound, whole: a release version or a pre-release of one. */
export const ADVISORY_BOUND_VERSION_SHAPE = new RegExp(`^${BOUND_VERSION}$`);
/**
 * A `vulnerable_version_range` in the spelling of GitHub's own example (`>= 1.0.0, < 1.0.1`): ONE comparator — an
 * operator, one space, a release version or a pre-release of one — or a lower bound (`>`, `>=`) then an upper bound
 * (`<`, `<=`), a comma and a space between. `advisoryVersionEntryFailure` also requires a pair's bounds to rise.
 */
export const ADVISORY_VERSION_RANGE_SHAPE = new RegExp(`^(?:(?:<|<=|>|>=|=) ${BOUND_VERSION}|(?:>|>=) ${BOUND_VERSION}, (?:<|<=) ${BOUND_VERSION})$`);
/** Release versions one `patched_versions` names, at most. */
export const MAX_ADVISORY_PATCHED_VERSIONS = 5;
/** A `patched_versions`: one release version (GitHub's example: `1.0.1`) or a few, a comma and a space between. */
export const ADVISORY_PATCHED_VERSIONS_SHAPE = new RegExp(`^${RELEASE_VERSION}(?:, ${RELEASE_VERSION}){0,${MAX_ADVISORY_PATCHED_VERSIONS - 1}}$`);
/** The keys one `versions` entry carries — exactly these three, each required (header). */
export const ADVISORY_VERSION_KEYS = Object.freeze(['package', 'vulnerable_version_range', 'patched_versions']);

const NUMERIC_IDENTIFIER = /^[0-9]+$/;
/** Two pre-release identifiers by semver precedence: numbers numerically, below any word; words in ASCII order. */
const compareIdentifiers = (a, b) => {
  const [na, nb] = [NUMERIC_IDENTIFIER.test(a), NUMERIC_IDENTIFIER.test(b)];
  if (na && nb) return Number(a) - Number(b);
  if (na !== nb) return na ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Two versions in `ADVISORY_BOUND_VERSION_SHAPE` compared by semver precedence: negative, zero or positive. The
 * release part by number, part by part; on a tie a pre-release sorts BELOW its release (`18.0.0-rc.1` < `18.0.0`), and
 * two pre-releases compare identifier by identifier, the longer list above when one is a prefix of the other. Pure.
 */
export function compareAdvisoryVersions(a, b) {
  const [ra, ...pa] = a.split('-');
  const [rb, ...pb] = b.split('-');
  const [x, y] = [ra.split('.').map(Number), rb.split('.').map(Number)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  const [ta, tb] = [pa.join('-'), pb.join('-')];
  if (ta === tb) return 0;
  if (ta === '' || tb === '') return ta === '' ? 1 : -1;
  const [ia, ib] = [ta.split('.'), tb.split('.')];
  for (let i = 0; i < Math.min(ia.length, ib.length); i++) {
    const d = compareIdentifiers(ia[i], ib[i]);
    if (d !== 0) return d;
  }
  return ia.length - ib.length;
}

const COMPARATOR = /^(<=|>=|<|>|=) (\S+)$/;
const COMPARATOR_HOLDS = Object.freeze({ '<': (d) => d < 0, '<=': (d) => d <= 0, '>': (d) => d > 0, '>=': (d) => d >= 0, '=': (d) => d === 0 });

/** A range in `ADVISORY_VERSION_RANGE_SHAPE` as its comparators, `[{ op, version }]`; null for any other value. Pure. */
export function advisoryRangeComparators(range) {
  if (typeof range !== 'string' || !ADVISORY_VERSION_RANGE_SHAPE.test(range)) return null;
  return range.split(', ').map((c) => {
    const [, op, version] = COMPARATOR.exec(c);
    return { op, version };
  });
}

/** Does a version lie inside a range — every one of its comparators holding, by semver precedence? Pure. */
export function inAdvisoryRange(version, comparators) {
  return comparators.every((c) => COMPARATOR_HOLDS[c.op](compareAdvisoryVersions(version, c.version)));
}

const describedQuietly = (v) =>
  typeof v === 'string' ? `a string of ${Buffer.byteLength(v, 'utf8')} byte(s)` : Array.isArray(v) ? `an array of ${v.length} item(s)` : v === null ? 'null' : isObject(v) ? 'an object' : typeof v;
const KEY_NAME_SHAPE = /^[a-z_]{1,40}$/;

/**
 * Why one `versions` entry is not one the relay sends, as a sentence whose subject is `where`, or null when it is
 * one (header): exactly `ADVISORY_VERSION_KEYS`; `package` an npm name (`NPM_PACKAGE_SHAPE`, at most
 * `MAX_NPM_PACKAGE_CHARS`); `vulnerable_version_range` in `ADVISORY_VERSION_RANGE_SHAPE`, each bound a release version
 * or a pre-release of one, a pair's lower bound below its upper by semver precedence (`compareAdvisoryVersions`);
 * `patched_versions` in `ADVISORY_PATCHED_VERSIONS_SHAPE`, release versions alone, each once and none inside the
 * entry's own range. ⛔ The sentence never carries a value — a refusal reaches the public run log, and before the publish a
 * package and its versions are the unpublished advisory's; a key is named only in a key's shape. Pure; never throws.
 */
export function advisoryVersionEntryFailure(entry, where = 'the entry') {
  if (!isObject(entry) || Array.isArray(entry)) return `${where} must be an object of ${ADVISORY_VERSION_KEYS.join(', ')}, got ${describedQuietly(entry)}`;
  const extra = Object.keys(entry).filter((k) => !ADVISORY_VERSION_KEYS.includes(k));
  if (extra.length) return `${where} carries ${extra.map((k) => (KEY_NAME_SHAPE.test(k) ? k : '(a key not echoed)')).join(', ')} — an entry is exactly ${ADVISORY_VERSION_KEYS.join(', ')}`;
  const missing = ADVISORY_VERSION_KEYS.filter((k) => !Object.hasOwn(entry, k));
  if (missing.length) return `${where} has no ${missing.join(' or ')} — an entry carries all three`;
  const name = entry.package;
  if (typeof name !== 'string' || Buffer.byteLength(name, 'utf8') > MAX_NPM_PACKAGE_CHARS || !NPM_PACKAGE_SHAPE.test(name)) return `${where}.package must be an npm package name, got ${describedQuietly(name)} that is not one — not echoed`;
  const range = advisoryRangeComparators(entry.vulnerable_version_range);
  if (!range) {
    return `${where}.vulnerable_version_range must be one comparator, or a lower bound then an upper bound — an operator, one space and a release version each, as in ">= 1.0.0, < 1.0.1", or a pre-release of one, as in ">= 17.0.0-rc.6, < 18.6.0", never a build tag — got ${describedQuietly(entry.vulnerable_version_range)} that is not one — not echoed`;
  }
  if (range.length === 2 && compareAdvisoryVersions(range[0].version, range[1].version) >= 0) return `${where}.vulnerable_version_range has a lower bound that is not below its upper bound`;
  const patched = entry.patched_versions;
  if (typeof patched !== 'string' || !ADVISORY_PATCHED_VERSIONS_SHAPE.test(patched)) {
    return `${where}.patched_versions must be one to ${MAX_ADVISORY_PATCHED_VERSIONS} release versions, a comma and a space between, as in "1.0.1" — a pre-release is a range bound only, never a patched version — got ${describedQuietly(patched)} that is not one — not echoed`;
  }
  const versions = patched.split(', ');
  if (new Set(versions).size !== versions.length) return `${where}.patched_versions names a version twice`;
  const inside = versions.filter((v) => inAdvisoryRange(v, range)).length;
  if (inside) return `${where}.patched_versions names ${inside} version(s) inside the entry's own vulnerable_version_range — a patched version is never a vulnerable one`;
  return null;
}

/** The `vulnerabilities` a versions PATCH sends for the action's entries: per entry the npm ecosystem, the name and the two strings. Pure. */
export function advisoryVersionsOnTheWire(versions) {
  return versions.map((v) => ({ package: { ecosystem: ADVISORY_CREATE_ECOSYSTEM, name: v.package }, vulnerable_version_range: v.vulnerable_version_range, patched_versions: v.patched_versions }));
}

/**
 * An advisory answer's `vulnerabilities`, as the versions row spells an entry: `{ total, entries, foreign, functions }`
 * — `entries` the npm entries naming a package, as `{ package, vulnerable_version_range, patched_versions }` exactly as
 * the platform answered them; `foreign` the count of entries of another ecosystem or naming no package; `functions` the
 * count carrying a non-empty `vulnerable_functions`. Pure; an answer with no list reads as none.
 */
export function advisoryVersionsOf(json) {
  const list = Array.isArray(json?.vulnerabilities) ? json.vulnerabilities : [];
  const entries = [];
  let foreign = 0;
  let functions = 0;
  for (const v of list) {
    if (Array.isArray(v?.vulnerable_functions) && v.vulnerable_functions.length > 0) functions++;
    if (v?.package?.ecosystem !== ADVISORY_CREATE_ECOSYSTEM || typeof v.package.name !== 'string' || v.package.name === '') {
      foreign++;
      continue;
    }
    entries.push({ package: v.package.name, vulnerable_version_range: v.vulnerable_version_range ?? null, patched_versions: v.patched_versions ?? null });
  }
  return { total: list.length, entries, foreign, functions };
}

const versionKey = (v) => JSON.stringify([v?.package ?? null, v?.vulnerable_version_range ?? null, v?.patched_versions ?? null]);

/**
 * How two lists of entries differ, as a multiset — order is the platform's, never judged: `{ same, missing, extra }`,
 * `missing` the count of `want`'s entries `got` does not list, `extra` the count `got` lists beyond them. Pure.
 */
export function advisoryVersionsDiff(want = [], got = []) {
  const pool = new Map();
  for (const v of got) pool.set(versionKey(v), (pool.get(versionKey(v)) ?? 0) + 1);
  let missing = 0;
  for (const v of want) {
    const n = pool.get(versionKey(v)) ?? 0;
    if (n > 0) pool.set(versionKey(v), n - 1);
    else missing++;
  }
  const extra = [...pool.values()].reduce((a, b) => a + b, 0);
  return { same: missing === 0 && extra === 0, missing, extra };
}

/**
 * Where a versions row's `drop` names a package its `versions` also sets (header): the positions in `drop`, ascending —
 * `[]` when the two never meet. A position, ⛔ never the name: before the publish a package is the unpublished
 * advisory's, and a refusal reaches the public run log. Pure; `versions` entries that are no object name nothing.
 */
export function advisoryDropOverlap(drop = [], versions = []) {
  const set = new Set(versions.map((v) => (isObject(v) ? v.package : undefined)));
  return drop.map((name, i) => (set.has(name) ? i : null)).filter((i) => i !== null);
}

/** Positions in a versions row's `drop`, as a sentence spells them: `drop[0], drop[2]`. Pure. */
export const dropPositionsText = (positions) => positions.map((i) => `drop[${i}]`).join(', ');

const entriesText = (n) => `${n} entr${n === 1 ? 'y' : 'ies'}`;
const packagesText = (entries) => {
  const n = new Set(entries.map((v) => v.package)).size;
  return `${n} package${n === 1 ? '' : 's'}`;
};
/** The severities a report or a draft may carry, and the one `advisory_severity` sets — GitHub's own enum for all three. */
export const ADVISORY_SEVERITIES = Object.freeze(['critical', 'high', 'medium', 'low']);
/** A weakness id as a report or a draft carries one, `CWE-` and a number. */
export const CWE_ID_SHAPE = /^CWE-[1-9][0-9]{0,4}$/;
/** GitHub's own login shape: what an advisory row prints of a login, and the only shape it prints one in. */
export const LOGIN_SHAPE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
/** An advisory state as the platform spells one: what an advisory row prints of a state. */
export const ADVISORY_STATE_SHAPE = /^[a-z_]{1,20}$/;
/**
 * The platform `message`s an advisory row may quote on a refusal — a closed list, matched whole, because a
 * message is part of the answer's body, and the row prints nothing of that body it has not named (header).
 */
export const ADVISORY_PLATFORM_MESSAGES = Object.freeze(['Not Found', 'Resource not accessible by integration', 'Validation Failed', 'Forbidden', 'Bad credentials', 'Requires authentication']);

/**
 * What an advisory row may print of a value: the value when it has `shape` — the id's, a state's or a login's —
 * and otherwise a placeholder that names what the value failed to be, ⛔ never the value. So a field of an
 * advisory's answer reaches a row only in the shape of one of the three it may print. Pure.
 */
export function advisoryPrintable(value, shape, what) {
  return typeof value === 'string' && shape.test(value) ? value : `(not a${/^[aeiou]/.test(what) ? 'n' : ''} ${what})`;
}

/** The platform's `message` as an advisory row may quote it: ` (the platform: …)` for a listed one, else nothing. Pure. */
export function advisoryPlatformText(message) {
  return typeof message === 'string' && ADVISORY_PLATFORM_MESSAGES.includes(message) ? ` (the platform: ${message})` : '';
}

const printLogins = (logins) => (logins.length ? logins.map((l) => advisoryPrintable(l, LOGIN_SHAPE, 'login')).join(', ') : 'none');
const twoXX = (answer) => Number.isInteger(answer?.status) && answer.status >= 200 && answer.status < 300;
const advisoryShaped = (json) => isObject(json) && !Array.isArray(json);

/** The logins an advisory answer's `collaborating_users` lists, in the platform's order; `[]` for none or `null`. Pure. */
export function advisoryCollaboratorLogins(json) {
  return Array.isArray(json?.collaborating_users) ? json.collaborating_users.map((u) => (typeof u?.login === 'string' ? u.login : null)).filter(Boolean) : [];
}

/** What a refused advisory request prints after its status (header): the reading goes to the maintainer, ⛔ never a wider token. */
export const ADVISORY_ACCESS_REMEDY =
  'the relay token carries repository-advisories write for this stroke alone, and what the App may do to a report, ' +
  'a draft, its collaborators, its versions and its state is decided by the first live run — put this reading to the maintainer; ⛔ never ' +
  're-send it under a wider or un-narrowed token';

/**
 * The fences on the advisory (the header's section), each judged on the executor's own `GET` of it — `ctx` is
 * `{ ghsaId, answer, from, to, versions }`: `answer` that read's `{ status, json }`, `from` the states the action may
 * act in (`ADVISORY_OPEN_STATES` for the collaborators, `ADVISORY_VERSIONS_STATES` for the versions,
 * `ADVISORY_TRANSITIONS[to]` for a state change), `to` the state asked for, if any, and `versions` the versions row's
 * entries, if any. A target the transitions do not name has no `from` and fails closed. A fence whose read did not
 * answer an advisory FAILS, naming that — an unread fact is never a pass. `got` is built by `advisoryPrintable` and
 * counts alone: a fence sentence carries the id, the state, numbers and nothing else of the answer.
 */
const advisoryRead = (c) => c.answer?.status === 200 && advisoryShaped(c.answer.json);
const fromOf = (c) => (Array.isArray(c.from) ? c.from : c.to ? [] : ADVISORY_OPEN_STATES);
const setsVersions = (c) => Array.isArray(c.versions);
const orList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}` : xs.join(''));
const publishes = (c) => c.to === ADVISORY_PUBLISHED_STATE;

/** A note section's stamp line — the one spelling the seat's door writes under the signature (`advisoryNoteSection`, `dispatch.mjs`). */
export const ADVISORY_NOTE_STAMP_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * A seat signature line in ANY lane — `LANE@ACCOUNT · ACCOUNT · SESSION`, or the old seat mark `LANE#N` as its
 * seat, the lane any word without a space. A superset of
 * `SEAT_SIGNATURE_LINE` (`check-half-states.mjs`): every line that check accepts, this one does too
 * (`validate.mjs --self-test` pins it). Looser on purpose: retiring a lane word from that list would let notes already
 * signed under it pass a fence that read the live list, so lane words are only ever added there, and this shape does
 * not depend on them. Public text carries no signature line (the rewrite's contract), so the extra reach refuses no
 * legitimate publish.
 */
export const ADVISORY_SEAT_SIGNATURE_SHAPE = /^\S+(?:#[1-9][0-9]*|@[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}) · [A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38} · session_[A-Za-z0-9]{6,}$/u;

/**
 * How many seat signature lines `description` carries (header: "The rows that write a security advisory", the
 * `notes` fence): each line, trimmed — so a CRLF line end, a padded line or a tab does not hide one — that is
 * `ADVISORY_SEAT_SIGNATURE_SHAPE`. Every `advisory_note` section opens with one, and a signature line has no place in
 * an advisory's public text, so the count is taken on the signature alone: a section whose stamp, blank line or body
 * was edited away still counts. A count and nothing else: ⛔ never a byte of the text. Pure.
 */
export function advisoryNoteSectionCount(description) {
  if (typeof description !== 'string' || description === '') return 0;
  return description.split('\n').filter((line) => ADVISORY_SEAT_SIGNATURE_SHAPE.test(line.trim())).length;
}

export const ADVISORY_FENCES = Object.freeze([
  Object.freeze({
    fence: 'read',
    wants: () => "the advisory's own GET answering 200 with an advisory",
    fails: (c) => (advisoryRead(c) ? null : `the advisory's GET answered HTTP ${c.answer?.status ?? 'none'}${c.answer?.status === 200 ? ' with no advisory' : ''}`),
  }),
  Object.freeze({
    fence: 'advisory',
    wants: () => 'the advisory the action names, by its ghsa_id',
    fails: (c) => {
      if (!advisoryRead(c)) return 'not judged, because the advisory was not read';
      return c.answer.json.ghsa_id === c.ghsaId ? null : `the answer names ${advisoryPrintable(c.answer.json.ghsa_id, GHSA_ID_SHAPE, 'advisory id')}`;
    },
  }),
  Object.freeze({
    fence: 'state',
    wants: (c) => {
      if (!c.to) return `an unpublished advisory — state ${fromOf(c).join(' or ')}; never ${orList(['published', 'closed', 'withdrawn'].filter((s) => !fromOf(c).includes(s)))}`;
      const to = advisoryPrintable(c.to, ADVISORY_STATE_SHAPE, 'advisory state');
      return fromOf(c).length ? `a move to ${to} from ${fromOf(c).join(' or ')} alone` : `no move to ${to} — the relay's transitions name none, so it fails closed`;
    },
    fails: (c) => {
      if (!advisoryRead(c)) return 'not judged, because the advisory was not read';
      return fromOf(c).includes(c.answer.json.state) ? null : `the advisory reads state ${advisoryPrintable(c.answer.json.state, ADVISORY_STATE_SHAPE, 'advisory state')}`;
    },
  }),
  // The versions (header): judged for the versions row, whose PATCH replaces the whole list, and for a publish, which
  // needs them set first; any other action passes it untouched. Counts alone — never a package name or a version.
  Object.freeze({
    fence: 'versions',
    wants: (c) =>
      setsVersions(c)
        ? 'a list the action may replace whole — every package the advisory lists named by the action, set by versions or removed by drop, every drop a package the advisory lists, every listed entry an npm package with a name and no vulnerable_functions, which this row does not write and the PATCH would drop'
        : "versions set first — at least one vulnerabilities entry, every one an npm package with a vulnerable_version_range and patched_versions in the versions row's spelling",
    fails: (c) => {
      if (!setsVersions(c) && !publishes(c)) return null;
      if (!advisoryRead(c)) return 'not judged, because the advisory was not read';
      const listed = advisoryVersionsOf(c.answer.json);
      if (setsVersions(c)) {
        // A listed package is named by the action when versions sets it or drop removes it by name (header); a drop that
        // names no listed package is refused by its position alone, ⛔ never its name.
        const drop = Array.isArray(c.drop) ? c.drop : [];
        const named = new Set([...c.versions.map((v) => v?.package), ...drop]);
        const listedNames = new Set(listed.entries.map((v) => v.package));
        const dropped = [...listedNames].filter((name) => !named.has(name)).length;
        const unlisted = drop.map((name, i) => (listedNames.has(name) ? null : i)).filter((i) => i !== null);
        const lacks = [
          ...(listed.foreign ? [`${entriesText(listed.foreign)} of another ecosystem or naming no package`] : []),
          ...(listed.functions ? [`${entriesText(listed.functions)} carrying vulnerable_functions`] : []),
          ...(dropped ? [`${dropped} listed package(s) the action does not name`] : []),
          ...(unlisted.length ? [`${dropPositionsText(unlisted)} not a package it lists — a drop removes a listed package by name`] : []),
        ];
        return lacks.length ? `the advisory lists ${entriesText(listed.total)}: ${lacks.join('; ')}` : null;
      }
      if (listed.total === 0) return 'the advisory lists no vulnerabilities entry';
      const unspelled = listed.foreign + listed.entries.filter((v) => advisoryVersionEntryFailure(v) !== null).length;
      return unspelled ? `${unspelled} of the advisory's ${entriesText(listed.total)} carry no npm package, version range or patched versions in the versions row's spelling` : null;
    },
  }),
  // The notes (header): judged for a publish alone, on the executor's own GET just before its PATCH. A publish makes
  // the whole description public, so it is refused while a seat note's signature line is still in it — the rewrite replaces
  // the working text first. A count alone, ⛔ never a byte of the description.
  Object.freeze({
    fence: 'notes',
    wants: () => 'a description that is text or none and carries no seat signature line, the head of every seat note — advisory_rewrite replaces the working text before the publish',
    fails: (c) => {
      if (!publishes(c)) return null;
      if (!advisoryRead(c)) return 'not judged, because the advisory was not read';
      const d = c.answer.json.description;
      if (d !== undefined && d !== null && typeof d !== 'string') return `the advisory's description is ${Array.isArray(d) ? 'an array' : typeof d}, so it cannot be judged free of seat notes`;
      const n = advisoryNoteSectionCount(d ?? '');
      return n === 0 ? null : `the advisory's description still carries ${n} seat signature line(s), the head of a seat note`;
    },
  }),
]);

/** The fences `ctx` fails: `[{ fence, wants, got }]` in `ADVISORY_FENCES` order; `[]` when all hold. Pure. */
export function advisoryFenceFailures(ctx = {}) {
  return ADVISORY_FENCES.map((f) => ({ fence: f.fence, wants: f.wants(ctx), got: f.fails(ctx) })).filter((f) => f.got !== null);
}

/** The sentence an advisory fence refusal prints — every failing fence by name, what was read, what the relay writes to. Pure. */
export function advisoryFenceText(failures) {
  return failures.map((f) => `fence \`${f.fence}\`: ${f.got}, and the relay writes only to ${f.wants}`).join('; ');
}

/**
 * The PATCH's list (the header's section): `existing` the logins `collaborating_users` reads, `requested` the
 * action's. Answers `{ existing, missing, merged }` — `missing` the requested logins not already there, compared
 * case-insensitively and each once, in the action's order and spelling; `merged` the existing logins as the
 * platform lists them, then the missing ones: the whole list the PATCH sends, so an existing collaborator is
 * never dropped by omission. `missing` empty is the no-op. Pure.
 */
export function advisoryCollaboratorPlan({ existing = [], requested = [] } = {}) {
  const have = new Set(existing.map((l) => l.toLowerCase()));
  const missing = [];
  for (const login of requested) {
    if (have.has(login.toLowerCase())) continue;
    have.add(login.toLowerCase());
    missing.push(login);
  }
  return { existing: [...existing], missing, merged: [...existing, ...missing] };
}

/**
 * What LANDED means for `advisory_collaborators_add` (the header's section): the PATCH answered 2xx with an
 * advisory whose `collaborating_users` lists every login sent — each `missing` one added, and each `existing` one
 * kept. `answer` is the PATCH's `{ status, json }`. Answers `{ ok, listed, notAdded, dropped, why }`; `why` names
 * logins alone. Pure.
 */
export function advisoryReadBack({ existing = [], missing = [], answer } = {}) {
  const listed = advisoryCollaboratorLogins(answer?.json);
  const has = (login) => listed.some((l) => l.toLowerCase() === login.toLowerCase());
  const notAdded = missing.filter((l) => !has(l));
  const dropped = existing.filter((l) => !has(l));
  if (!twoXX(answer)) return { ok: false, listed, notAdded, dropped, why: `HTTP ${answer?.status ?? 'none'}` };
  if (!advisoryShaped(answer.json)) return { ok: false, listed, notAdded, dropped, why: `HTTP ${answer.status}, but the answer is not an advisory, so no collaborator can be read back` };
  const lacks = [
    ...(notAdded.length ? [`${printLogins(notAdded)} not added`] : []),
    ...(dropped.length ? [`${printLogins(dropped)} dropped — a collaborator before this PATCH and missing from its answer`] : []),
  ];
  if (lacks.length) return { ok: false, listed, notAdded, dropped, why: `HTTP ${answer.status}, but the answer lists ${printLogins(listed)} — ${lacks.join('; ')}` };
  return { ok: true, listed, notAdded, dropped, why: '' };
}

/**
 * The row a landed `advisory_collaborators_add` prints — the id, the state and the logins, and nothing else of
 * the answer, each in its own shape (`advisoryPrintable`). `noop` an action that sent nothing: every login was
 * already there. Pure.
 */
export function advisoryLandedText({ ghsaId, state, logins = [], added = [], noop = false }) {
  const head = `${advisoryPrintable(ghsaId, GHSA_ID_SHAPE, 'advisory id')} · state ${advisoryPrintable(state, ADVISORY_STATE_SHAPE, 'advisory state')} · collaborators ${printLogins(logins)}`;
  return noop ? `no-op, nothing sent: ${head} — every login asked for is already a collaborator` : `${head} · added ${printLogins(added)}`;
}

/**
 * What LANDED means for `advisory_state` (the header's section): the PATCH answered 2xx with the advisory the
 * action names, in the state it asked for — and, for a publish, listing exactly `versions`, the entries the
 * preflight's GET read: the advisory read back as `published`, with the versions it was sent. Answers
 * `{ ok, why, ghsaId?, entries? }` — `ghsaId` and `entries` (the count) on a landed publish alone, for its row and
 * its annotation; `why` carries the id, the state and counts alone. Pure.
 */
export function advisoryStateReadBack({ ghsaId, to, answer, versions = [] } = {}) {
  if (!twoXX(answer)) return { ok: false, why: `HTTP ${answer?.status ?? 'none'}` };
  if (!advisoryShaped(answer.json)) return { ok: false, why: `HTTP ${answer.status}, but the answer is not an advisory, so its state cannot be read back` };
  if (answer.json.ghsa_id !== ghsaId) return { ok: false, why: `HTTP ${answer.status}, but the answer names ${advisoryPrintable(answer.json.ghsa_id, GHSA_ID_SHAPE, 'advisory id')}` };
  if (answer.json.state !== to) return { ok: false, why: `HTTP ${answer.status}, but the answer reads state ${advisoryPrintable(answer.json.state, ADVISORY_STATE_SHAPE, 'advisory state')}, not ${to}` };
  if (to !== ADVISORY_PUBLISHED_STATE) return { ok: true, why: '' };
  const listed = advisoryVersionsOf(answer.json);
  const diff = advisoryVersionsDiff(versions, listed.entries);
  if (listed.foreign || !diff.same) {
    return { ok: false, why: `HTTP ${answer.status}, the answer reads state ${to}, but it lists ${entriesText(listed.total)} — ${diff.missing} of the ${entriesText(versions.length)} read before the publish missing, ${diff.extra + listed.foreign} other` };
  }
  return { ok: true, why: '', ghsaId, entries: listed.total };
}

/** The row a landed `advisory_state` prints: the id and the move, and for a publish the count of entries — nothing else. Pure. */
export function advisoryStateLandedText({ ghsaId, from, to, entries = null }) {
  const head = `${advisoryPrintable(ghsaId, GHSA_ID_SHAPE, 'advisory id')} · state ${advisoryPrintable(from, ADVISORY_STATE_SHAPE, 'advisory state')} → ${advisoryPrintable(to, ADVISORY_STATE_SHAPE, 'advisory state')}`;
  return Number.isInteger(entries) ? `${head} · ${entriesText(entries)}, each with its versions` : head;
}

/**
 * What LANDED means for `advisory_versions` (the header's section): the PATCH answered 2xx with the advisory the
 * action names, still `draft`, listing exactly the entries sent — order is the platform's — and no package the action
 * dropped. Answers `{ ok, why, entries }`; `why` carries the id, the state, counts and `drop` positions alone, ⛔ never
 * a name or a version. Pure.
 */
export function advisoryVersionsReadBack({ ghsaId, sent = [], drop = [], answer } = {}) {
  if (!twoXX(answer)) return { ok: false, why: `HTTP ${answer?.status ?? 'none'}` };
  if (!advisoryShaped(answer.json)) return { ok: false, why: `HTTP ${answer.status}, but the answer is not an advisory, so its versions cannot be read back` };
  if (answer.json.ghsa_id !== ghsaId) return { ok: false, why: `HTTP ${answer.status}, but the answer names ${advisoryPrintable(answer.json.ghsa_id, GHSA_ID_SHAPE, 'advisory id')}` };
  if (!ADVISORY_VERSIONS_STATES.includes(answer.json.state)) {
    return { ok: false, why: `HTTP ${answer.status}, but the answer reads state ${advisoryPrintable(answer.json.state, ADVISORY_STATE_SHAPE, 'advisory state')}, not ${ADVISORY_VERSIONS_STATES.join(' or ')}` };
  }
  const listed = advisoryVersionsOf(answer.json);
  const diff = advisoryVersionsDiff(sent, listed.entries);
  const kept = drop.map((name, i) => (listed.entries.some((v) => v.package === name) ? i : null)).filter((i) => i !== null);
  if (listed.foreign || !diff.same || kept.length) {
    const still = kept.length ? `; ${dropPositionsText(kept)} still listed — a package the action dropped` : '';
    return { ok: false, why: `HTTP ${answer.status}, but the answer lists ${entriesText(listed.total)} — ${diff.missing} of the ${entriesText(sent.length)} sent missing or answered in another spelling, ${diff.extra + listed.foreign} other${still}` };
  }
  return { ok: true, why: '', entries: listed.total };
}

/** The row a landed `advisory_versions` prints: the id, the state and counts — never a package name or a version. Pure. */
export function advisoryVersionsLandedText({ ghsaId, state, versions = [], drop = [] }) {
  const dropped = drop.length ? ` · dropped ${drop.length} package${drop.length === 1 ? '' : 's'}` : '';
  return `${advisoryPrintable(ghsaId, GHSA_ID_SHAPE, 'advisory id')} · state ${advisoryPrintable(state, ADVISORY_STATE_SHAPE, 'advisory state')} · versions set: ${entriesText(versions.length)} across ${packagesText(versions)}${dropped}`;
}

// ---------------------------------------------------------------------------
// `advisory_severity` (header: "The one row that sets an advisory's severity") — the states, the fences, the read-back.
// ---------------------------------------------------------------------------

/**
 * The states `advisory_severity` sets a severity in — the note's and the rewrite's three, every unpublished state.
 * `published` and `withdrawn` are refused: a published advisory shows its severity to the public (header).
 */
export const ADVISORY_SEVERITY_STATES = Object.freeze(['triage', 'draft', 'closed']);

/** One CVSS slot of an advisory answer — `{ vector_string, score }` or null — as `none`, `set` or `unreadable`. Pure. */
const cvssSlotOf = (slot) => {
  if (slot === undefined || slot === null) return 'none';
  if (!advisoryShaped(slot)) return 'unreadable';
  const v = slot.vector_string;
  if (v === undefined || v === null) return 'none';
  return typeof v === 'string' ? 'set' : 'unreadable';
};

/**
 * Does an advisory answer carry a CVSS vector (header: the `cvss` fence)? `set` when `cvss.vector_string`, or
 * `cvss_severities.cvss_v3` / `.cvss_v4`'s, is a string — any string, so a blank one fails closed too; `unreadable`
 * when none is set but one of those is answered in a shape the platform's `repository-advisory` schema does not
 * declare (an object or null each); `none` otherwise — every slot absent, null, or null at its `vector_string`.
 * ⛔ A verdict word alone: never the vector or the score. Pure.
 */
export function advisoryCvssVectorOf(json) {
  const sev = json?.cvss_severities;
  const severities = sev === undefined || sev === null ? [] : advisoryShaped(sev) ? [cvssSlotOf(sev.cvss_v3), cvssSlotOf(sev.cvss_v4)] : ['unreadable'];
  const verdicts = [cvssSlotOf(json?.cvss), ...severities];
  return verdicts.includes('set') ? 'set' : verdicts.includes('unreadable') ? 'unreadable' : 'none';
}

/**
 * The fences on a severity's advisory, judged on the executor's own GET — `ADVISORY_FENCES` with `from`
 * `ADVISORY_SEVERITY_STATES` (its `versions` and `notes` fences pass a row that sets no versions and publishes
 * nothing), then the `cvss` fence: the platform refuses a severity while a vector is set (header), so the row never
 * sends one there. `ctx` is `ADVISORY_FENCES`' `{ ghsaId, answer, from }`.
 */
export const ADVISORY_SEVERITY_FENCES = Object.freeze([
  ...ADVISORY_FENCES,
  Object.freeze({
    fence: 'cvss',
    wants: () => 'an advisory carrying no CVSS vector — the platform refuses a severity while one is set, and the severity of such an advisory stays the maintainer\'s to set',
    fails: (c) => {
      if (!advisoryRead(c)) return 'not judged, because the advisory was not read';
      const v = advisoryCvssVectorOf(c.answer.json);
      if (v === 'none') return null;
      return v === 'set' ? 'the advisory carries a CVSS vector, which calculates its severity' : "the advisory's cvss or cvss_severities is not of the platform's declared shape, so it cannot be judged free of a vector";
    },
  }),
]);

/** The severity fences `ctx` fails: `[{ fence, wants, got }]`, `[]` when all hold — spoken through `advisoryFenceText`. Pure. */
export function advisorySeverityFenceFailures(ctx = {}) {
  return ADVISORY_SEVERITY_FENCES.map((f) => ({ fence: f.fence, wants: f.wants(ctx), got: f.fails(ctx) })).filter((f) => f.got !== null);
}

/**
 * What LANDED means for `advisory_severity` (the header's section): the PATCH answered 2xx with the advisory the
 * action names, still in `ADVISORY_SEVERITY_STATES`, storing exactly `sent`. Answers `{ ok, why }`; `why` carries the
 * status, the id and the state alone — of the severity only whether it is none, another of the four or of no
 * declared shape, ⛔ never the word. Pure.
 */
export function advisorySeverityReadBack({ ghsaId, sent, answer } = {}) {
  if (!twoXX(answer)) return { ok: false, why: `HTTP ${answer?.status ?? 'none'}` };
  if (!advisoryShaped(answer.json)) return { ok: false, why: `HTTP ${answer.status}, but the answer is not an advisory, so its severity cannot be read back` };
  if (answer.json.ghsa_id !== ghsaId) return { ok: false, why: `HTTP ${answer.status}, but the answer names ${advisoryPrintable(answer.json.ghsa_id, GHSA_ID_SHAPE, 'advisory id')}` };
  if (!ADVISORY_SEVERITY_STATES.includes(answer.json.state)) {
    return { ok: false, why: `HTTP ${answer.status}, but the answer reads state ${advisoryPrintable(answer.json.state, ADVISORY_STATE_SHAPE, 'advisory state')}, not ${orList(ADVISORY_SEVERITY_STATES)}` };
  }
  const stored = answer.json.severity;
  if (stored === sent) return { ok: true, why: '' };
  const what = stored === undefined || stored === null ? 'no severity' : ADVISORY_SEVERITIES.includes(stored) ? 'another severity than the one sent' : 'a severity of no declared shape';
  return { ok: false, why: `HTTP ${answer.status}, but the answer stores ${what}` };
}

/** The row a landed `advisory_severity` prints: the id, the state and that the answer stores the one sent — ⛔ never the word. Pure. */
export function advisorySeverityLandedText({ ghsaId, state }) {
  return `${advisoryPrintable(ghsaId, GHSA_ID_SHAPE, 'advisory id')} · state ${advisoryPrintable(state, ADVISORY_STATE_SHAPE, 'advisory state')} · severity set: the answer stores the one sent`;
}

/**
 * What LANDED means for `advisory_report` (the header's section): a 2xx whose answer carries a `ghsa_id` in its
 * shape. Answers `{ ok, ghsaId, state, why }` — `ghsaId` null unless it has that shape; `why` carries the status
 * alone. A 2xx without an id is NOT a landing and NOT a refusal: a report may have been filed, so ⛔ never re-sent.
 * Pure.
 */
export function advisoryReportReadBack(answer) {
  const json = answer?.json;
  const ghsaId = advisoryShaped(json) && typeof json.ghsa_id === 'string' && GHSA_ID_SHAPE.test(json.ghsa_id) ? json.ghsa_id : null;
  const state = advisoryShaped(json) ? json.state : null;
  if (!twoXX(answer)) return { ok: false, ghsaId: null, state: null, why: `HTTP ${answer?.status ?? 'none'}` };
  if (!ghsaId) return { ok: false, ghsaId, state, why: `HTTP ${answer.status}, but the answer carries no advisory id — UNCONFIRMED: a report may have been filed; ⛔ do not re-send, ask the maintainer to read the repository's reports` };
  return { ok: true, ghsaId, state, why: '' };
}

/** The row a landed `advisory_report` prints: the id the platform gave it and its state. Pure. */
export function advisoryReportLandedText({ ghsaId, state }) {
  return `reported ${advisoryPrintable(ghsaId, GHSA_ID_SHAPE, 'advisory id')} · state ${advisoryPrintable(state, ADVISORY_STATE_SHAPE, 'advisory state')}`;
}

/** The one state a created advisory may answer in — the endpoint's default, and the only one a draft has. */
export const ADVISORY_CREATED_STATE = 'draft';

/**
 * What LANDED means for `advisory_create` (the header's section): a 2xx whose answer carries a `ghsa_id` in its shape
 * AND reads state `draft`. Answers `{ ok, ghsaId, state, why }`. A 2xx without an id is UNCONFIRMED — a draft may
 * have been created, so ⛔ never re-sent; a 2xx whose id reads any other state is a FAILED action naming the id and
 * that state, in their shapes alone. Pure.
 */
export function advisoryCreateReadBack(answer) {
  const json = answer?.json;
  const ghsaId = advisoryShaped(json) && typeof json.ghsa_id === 'string' && GHSA_ID_SHAPE.test(json.ghsa_id) ? json.ghsa_id : null;
  const state = advisoryShaped(json) ? json.state : null;
  if (!twoXX(answer)) return { ok: false, ghsaId: null, state: null, why: `HTTP ${answer?.status ?? 'none'}` };
  if (!ghsaId) return { ok: false, ghsaId, state, why: `HTTP ${answer.status}, but the answer carries no advisory id — UNCONFIRMED: a draft advisory may have been created; ⛔ do not re-send, ask the maintainer to read the repository's draft advisories` };
  if (state !== ADVISORY_CREATED_STATE) return { ok: false, ghsaId, state, why: `HTTP ${answer.status}, but ${ghsaId} reads state ${advisoryPrintable(state, ADVISORY_STATE_SHAPE, 'advisory state')}, not ${ADVISORY_CREATED_STATE} — ⛔ do not re-send, put the id to the maintainer` };
  return { ok: true, ghsaId, state, why: '' };
}

/** The row a landed `advisory_create` prints: the id the platform gave it and its state. Pure. */
export function advisoryCreateLandedText({ ghsaId, state }) {
  return `created ${advisoryPrintable(ghsaId, GHSA_ID_SHAPE, 'advisory id')} · state ${advisoryPrintable(state, ADVISORY_STATE_SHAPE, 'advisory state')}`;
}

// ---------------------------------------------------------------------------
// `advisory_read` (header: "The one row that READS an advisory") — the key, the seal, the parts, the fences.
// ---------------------------------------------------------------------------

/** The one key type `public_key` names: X25519, as base64 SPKI DER. */
export const ADVISORY_READ_KEY_TYPE = 'x25519';
/** X25519's SPKI DER header: the 12 bytes before the 32-byte key, `MCowBQYDK2VuAyEA` in base64. */
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_RAW_BYTES = 32;
/** `public_key`'s length: 44 bytes of DER, 60 base64 characters with their one pad. */
export const ADVISORY_READ_PUBLIC_KEY_CHARS = 60;
/** `public_key`'s one spelling: the header, then the key, its last character's two spare bits clear, then the pad. */
export const ADVISORY_READ_PUBLIC_KEY_SHAPE = /^MCowBQYDK2VuAyEA[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

const allZero = (buf) => buf.every((b) => b === 0);

/**
 * Why `value` is not a `public_key`, or null when it is one: a string of exactly
 * `ADVISORY_READ_PUBLIC_KEY_CHARS` characters in `ADVISORY_READ_PUBLIC_KEY_SHAPE`, parsed as an X25519 key, with
 * which a trial derivation yields a non-zero secret — a low-order point, the all-zero key among them, is refused
 * here. ⛔ The reason never carries the value: the validator prints it into a public log. Never throws.
 */
export function advisoryReadKeyFailure(value) {
  if (typeof value !== 'string') return 'is not a string';
  if (value.length !== ADVISORY_READ_PUBLIC_KEY_CHARS) return `is not ${ADVISORY_READ_PUBLIC_KEY_CHARS} characters long`;
  if (!ADVISORY_READ_PUBLIC_KEY_SHAPE.test(value)) return 'is not an X25519 public key in base64 SPKI DER, its one spelling';
  let key;
  try {
    key = createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' });
  } catch {
    return 'does not parse as a public key';
  }
  if (key.asymmetricKeyType !== ADVISORY_READ_KEY_TYPE) return 'is not an X25519 key';
  let shared = null;
  try {
    shared = diffieHellman({ privateKey: generateKeyPairSync(ADVISORY_READ_KEY_TYPE).privateKey, publicKey: key });
    return allZero(shared) ? 'is a key no secret can be derived with (a low-order point)' : null;
  } catch {
    return 'is a key no secret can be derived with (a low-order point)';
  } finally {
    shared?.fill(0);
  }
}

/** The sealed answer's format version — its first byte. */
export const ADVISORY_READ_SEAL_VERSION = 1;
/** The scheme, named once for a reader: what `sealAdvisoryRead` does and `openAdvisoryRead` undoes. */
export const ADVISORY_READ_SCHEME = 'X25519 key agreement · HKDF-SHA256 · AES-256-GCM, a fresh ephemeral key and nonce per seal';
const ADVISORY_READ_INFO = 'fleet-write:advisory_read:v1';
const ADVISORY_READ_NONCE_BYTES = 12;
const ADVISORY_READ_TAG_BYTES = 16;
/** What a seal adds to the plaintext: the version byte, the ephemeral key, the nonce and the tag — 61 bytes. */
export const ADVISORY_READ_SEAL_OVERHEAD = 1 + X25519_RAW_BYTES + ADVISORY_READ_NONCE_BYTES + ADVISORY_READ_TAG_BYTES;

const rawX25519 = (key) => key.export({ format: 'der', type: 'spki' }).subarray(X25519_SPKI_PREFIX.length);
const x25519FromRaw = (raw) => createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
/**
 * The AES key, from the shared secret and both public keys; an all-zero secret is refused, never used. `label` is the
 * row's HKDF info — `advisory_read`'s for a read or a listing, `advisory_note`'s for a note — so a seal made for one
 * direction never opens as the other.
 */
function advisoryReadAesKey(shared, ephemeralRaw, recipientRaw, label = ADVISORY_READ_INFO) {
  if (allZero(shared)) throw new Error('the shared secret is all zeros');
  const info = Buffer.concat([Buffer.from(label, 'utf8'), ephemeralRaw, recipientRaw]);
  return Buffer.from(hkdfSync('sha256', shared, Buffer.alloc(0), info, 32));
}

/**
 * The associated data a sealed answer is bound to: the request id, the action's index and the advisory's id. The
 * seat knows all three, so it opens the answer to ITS read and no other; none of them is sent. Pure.
 */
export function advisoryReadAad({ requestId, action, ghsaId }) {
  return Buffer.from(`${ADVISORY_READ_INFO} request=${requestId} action=${action} ghsa_id=${ghsaId}`, 'utf8');
}

/**
 * Seal `bytes` to `publicKey` (a `public_key` value) under `aad` and the HKDF `label`: version ‖ ephemeral X25519 key ‖
 * nonce ‖ ciphertext ‖ tag, as base64url without padding — the one envelope both directions share. The shared secret
 * and the AES key are zeroed after use. Throws on any failure, with a message that carries nothing of the bytes.
 */
function sealX25519({ bytes, publicKey, aad, label }) {
  const recipient = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  const ephemeral = generateKeyPairSync(ADVISORY_READ_KEY_TYPE);
  const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
  const ephemeralRaw = rawX25519(ephemeral.publicKey);
  let key = null;
  try {
    key = advisoryReadAesKey(shared, ephemeralRaw, rawX25519(recipient), label);
    const nonce = randomBytes(ADVISORY_READ_NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: ADVISORY_READ_TAG_BYTES });
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([Buffer.from([ADVISORY_READ_SEAL_VERSION]), ephemeralRaw, nonce, body, cipher.getAuthTag()]).toString('base64url');
  } finally {
    shared.fill(0);
    key?.fill(0);
  }
}

/**
 * Seal `plaintext` (a string, sealed as its UTF-8 bytes) to `publicKey` (a `public_key` value) under `aad`:
 * version ‖ ephemeral X25519 key ‖ nonce ‖ ciphertext ‖ tag, as base64url without padding. The shared secret
 * and the AES key are zeroed after use. Throws on any failure, with a message that carries nothing of the
 * plaintext — and the executor prints its own fixed sentence, never the message.
 */
export function sealAdvisoryRead({ plaintext, publicKey, aad }) {
  return sealX25519({ bytes: Buffer.from(plaintext, 'utf8'), publicKey, aad, label: ADVISORY_READ_INFO });
}

/** Why a sealed answer did not open — the one sentence, which carries nothing of what was sealed. */
export const ADVISORY_READ_OPEN_FAILED = 'the sealed answer does not open with this key — tampered, truncated, or sealed for another read';
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Open an envelope `sealX25519` made, with `privateKey` (a `KeyObject`) under `aad` and `label`: the sealed bytes, or
 * null for anything else — not canonical base64url, another version, too short, tampered with, sealed to another key,
 * bound to another request or made for the other direction. The private key is read, never exported. Never throws.
 */
function openX25519({ sealed, privateKey, aad, label }) {
  const box = typeof sealed === 'string' && /^[A-Za-z0-9_-]+$/.test(sealed) ? Buffer.from(sealed, 'base64url') : null;
  if (!box || box.toString('base64url') !== sealed || box.length < ADVISORY_READ_SEAL_OVERHEAD || box[0] !== ADVISORY_READ_SEAL_VERSION) return null;
  const ephemeralRaw = box.subarray(1, 1 + X25519_RAW_BYTES);
  const nonce = box.subarray(1 + X25519_RAW_BYTES, 1 + X25519_RAW_BYTES + ADVISORY_READ_NONCE_BYTES);
  const body = box.subarray(1 + X25519_RAW_BYTES + ADVISORY_READ_NONCE_BYTES, box.length - ADVISORY_READ_TAG_BYTES);
  const tag = box.subarray(box.length - ADVISORY_READ_TAG_BYTES);
  let shared = null;
  let key = null;
  try {
    shared = diffieHellman({ privateKey, publicKey: x25519FromRaw(ephemeralRaw) });
    key = advisoryReadAesKey(shared, ephemeralRaw, rawX25519(createPublicKey(privateKey)), label);
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: ADVISORY_READ_TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    return null;
  } finally {
    shared?.fill(0);
    key?.fill(0);
  }
}

/**
 * Open a sealed answer with `privateKey` (the seat's in-memory `KeyObject`) under `aad`: the plaintext string,
 * byte for byte what was sealed. Throws `ADVISORY_READ_OPEN_FAILED` for anything else — a sealed answer that is
 * not canonical base64url, of another version, too short, tampered with, sealed to another key or bound to
 * another read. The private key is read, never exported.
 */
export function openAdvisoryRead({ sealed, privateKey, aad }) {
  const bytes = openX25519({ sealed, privateKey, aad, label: ADVISORY_READ_INFO });
  let opened = null;
  try {
    opened = bytes === null ? null : strictUtf8.decode(bytes);
  } catch {
    opened = null;
  } finally {
    bytes?.fill(0);
  }
  if (opened === null) throw new Error(ADVISORY_READ_OPEN_FAILED);
  return opened;
}

/**
 * The fields of an advisory's answer `advisory_read` seals, copied as the platform answered them — the text the
 * card names (summary, description, vulnerabilities) and what places it (the ids, the state, the severity, the
 * weakness ids, the credits). Not `collaborating_users`, whose user objects are kilobytes of URLs each, nor any
 * URL, timestamp or private fork.
 */
export const ADVISORY_READ_FIELDS = Object.freeze(['ghsa_id', 'cve_id', 'state', 'severity', 'summary', 'description', 'vulnerabilities', 'cwe_ids', 'credits']);

/** What is sealed: `ADVISORY_READ_FIELDS` of the answer that it carries, in that order, as one JSON text. Pure. */
export function advisoryReadPlaintext(json) {
  const picked = {};
  for (const field of ADVISORY_READ_FIELDS) if (Object.hasOwn(json, field)) picked[field] = json[field];
  return JSON.stringify(picked);
}

/** The characters one notice part carries — under the runner's 4,096-character cut, with room for its prefix. */
export const ADVISORY_READ_PART_CHARS = 4000;
/** The most parts a read emits — the runner keeps ten notices a step, and a read's stroke emits no other. */
export const ADVISORY_READ_MAX_PARTS = 10;
/** The most sealed characters a read can return, and so the largest answer: 40,000 characters, 29,939 bytes of plaintext. */
export const ADVISORY_READ_MAX_SEALED_CHARS = ADVISORY_READ_PART_CHARS * ADVISORY_READ_MAX_PARTS;

/** A sealed answer cut into its parts, in order; null when it is empty or over `ADVISORY_READ_MAX_SEALED_CHARS`. Pure. */
export function advisoryReadParts(sealed) {
  if (typeof sealed !== 'string' || sealed.length === 0 || sealed.length > ADVISORY_READ_MAX_SEALED_CHARS) return null;
  const parts = [];
  for (let at = 0; at < sealed.length; at += ADVISORY_READ_PART_CHARS) parts.push(sealed.slice(at, at + ADVISORY_READ_PART_CHARS));
  return parts;
}

// The paged read (header: "One page a stroke") — every read seals ONE page of exactly the channel's size.

/** The exact plaintext size of every sealed page: the largest the run's notices carry, 29,939 bytes — the listing's size. */
export const ADVISORY_READ_PAGE_BYTES = (ADVISORY_READ_MAX_SEALED_CHARS * 3) / 4 - ADVISORY_READ_SEAL_OVERHEAD;
/** The most pages one answer is read in — over it the read is REFUSED, nothing emitted (header: the limit is unverified). */
export const ADVISORY_READ_MAX_PAGES = 64;
const PAGE_DIGITS = 3;
const OFFSET_DIGITS = 9;
const LENGTH_DIGITS = 5;
const pageHeader = ({ page, pages, offset, length, bytes, sha256 }) =>
  `fleet-write advisory_read page=${String(page).padStart(PAGE_DIGITS, '0')}/${String(pages).padStart(PAGE_DIGITS, '0')} ` +
  `offset=${String(offset).padStart(OFFSET_DIGITS, '0')} length=${String(length).padStart(LENGTH_DIGITS, '0')} ` +
  `bytes=${String(bytes).padStart(OFFSET_DIGITS, '0')} sha256=${sha256}\n`;
/** A page's first line, fixed-width: its number and the count, its span of the answer, the answer's size and digest. */
export const ADVISORY_READ_PAGE_HEADER_SHAPE = new RegExp(
  `^fleet-write advisory_read page=(\\d{${PAGE_DIGITS}})/(\\d{${PAGE_DIGITS}}) offset=(\\d{${OFFSET_DIGITS}}) length=(\\d{${LENGTH_DIGITS}}) ` +
    `bytes=(\\d{${OFFSET_DIGITS}}) sha256=([0-9a-f]{64})\\n`,
);
/** The header's size — one size, whatever its numbers. */
export const ADVISORY_READ_PAGE_HEADER_BYTES = Buffer.byteLength(pageHeader({ page: 0, pages: 0, offset: 0, length: 0, bytes: 0, sha256: '0'.repeat(64) }), 'utf8');
/** The most bytes of the answer one page carries: the page less its header — fewer when a character would straddle its end. */
export const ADVISORY_READ_PAGE_CHUNK_BYTES = ADVISORY_READ_PAGE_BYTES - ADVISORY_READ_PAGE_HEADER_BYTES;

/**
 * The answer's pages, as spans of its UTF-8 bytes: `[{ offset, length }]`, contiguous from 0 to its end, each at most
 * `ADVISORY_READ_PAGE_CHUNK_BYTES` and ending on a character's boundary, so every page is UTF-8 on its own. Pure.
 */
export function advisoryReadPageSpans(answer) {
  const bytes = Buffer.isBuffer(answer) ? answer : Buffer.from(String(answer), 'utf8');
  const spans = [];
  let offset = 0;
  do {
    let end = Math.min(offset + ADVISORY_READ_PAGE_CHUNK_BYTES, bytes.length);
    // A continuation byte (10xxxxxx) starts no character: step back to the character it belongs to.
    while (end < bytes.length && end > offset && (bytes[end] & 0xc0) === 0x80) end -= 1;
    spans.push({ offset, length: end - offset });
    offset = end;
  } while (offset < bytes.length);
  return spans;
}

/**
 * Page `page` (from 1) of `answer` (`advisoryReadPlaintext`'s text), as the relay seals it: the header, that span of the
 * answer, then trailing spaces to exactly `ADVISORY_READ_PAGE_BYTES`. A page past the last is the header and the pad
 * alone (`length=0`), so a read past the end lands exactly as any other. Null when the answer needs more than
 * `ADVISORY_READ_MAX_PAGES` pages, or `page` is not one of 1..`ADVISORY_READ_MAX_PAGES`. Pure.
 */
export function advisoryReadPage(answer, page) {
  if (!Number.isInteger(page) || page < 1 || page > ADVISORY_READ_MAX_PAGES) return null;
  const bytes = Buffer.from(String(answer), 'utf8');
  const spans = advisoryReadPageSpans(bytes);
  if (spans.length > ADVISORY_READ_MAX_PAGES) return null;
  const span = spans[page - 1] ?? { offset: bytes.length, length: 0 };
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const head = pageHeader({ page, pages: spans.length, offset: span.offset, length: span.length, bytes: bytes.length, sha256 });
  return head + bytes.subarray(span.offset, span.offset + span.length).toString('utf8') + ' '.repeat(ADVISORY_READ_PAGE_CHUNK_BYTES - span.length);
}

/**
 * An opened page as `{ page, pages, offset, length, bytes, sha256, chunk }` — `chunk` its span's bytes — or null for
 * anything that is not exactly one page `advisoryReadPage` writes: another size, a header out of shape or out of
 * range, a span past the answer, a page past the last that carries bytes, or a pad that is not spaces. Pure.
 */
export function advisoryReadPageOf(text) {
  if (typeof text !== 'string') return null;
  const buf = Buffer.from(text, 'utf8');
  if (buf.length !== ADVISORY_READ_PAGE_BYTES) return null;
  const m = ADVISORY_READ_PAGE_HEADER_SHAPE.exec(text);
  if (!m) return null;
  const [page, pages, offset, length, bytes] = m.slice(1, 6).map(Number);
  const sha256 = m[6];
  if (page < 1 || page > ADVISORY_READ_MAX_PAGES || pages < 1 || pages > ADVISORY_READ_MAX_PAGES) return null;
  if (length > ADVISORY_READ_PAGE_CHUNK_BYTES || offset + length > bytes) return null;
  if (page > pages && (length !== 0 || offset !== bytes)) return null;
  const at = ADVISORY_READ_PAGE_HEADER_BYTES;
  if (!buf.subarray(at + length).every((b) => b === 0x20)) return null;
  return { page, pages, offset, length, bytes, sha256, chunk: Buffer.from(buf.subarray(at, at + length)) };
}

/** Why a set of opened pages is not one answer — the fixed sentences, which carry nothing of it. */
export const ADVISORY_READ_PAGES_DISAGREE = 'its pages disagree on the answer they cut — the advisory changed between them, so re-send the read';
export const ADVISORY_READ_PAGES_MISSING = 'its pages are not each of 1..n exactly once';
export const ADVISORY_READ_PAGES_TORN = 'its pages do not join end to end into the answer they name — its size or digest does not hold';

/**
 * Pages 1..n of one answer (`advisoryReadPageOf`'s, any order) joined back into it: `{ plaintext }` — byte for byte the
 * answer the relay cut, its size and SHA-256 checked — or `{ why }`, one of the fixed sentences above. Pure.
 */
export function advisoryReadAssemble(pages) {
  const list = Array.isArray(pages) ? pages.filter((p) => p && typeof p === 'object') : [];
  if (list.length === 0 || list.length !== pages.length) return { why: ADVISORY_READ_PAGES_MISSING };
  const [{ pages: n, bytes, sha256 }] = list;
  if (list.some((p) => p.pages !== n || p.bytes !== bytes || p.sha256 !== sha256)) return { why: ADVISORY_READ_PAGES_DISAGREE };
  const byPage = new Map(list.map((p) => [p.page, p]));
  if (list.length !== n || byPage.size !== n || !Array.from({ length: n }, (_, k) => byPage.has(k + 1)).every(Boolean)) return { why: ADVISORY_READ_PAGES_MISSING };
  const ordered = Array.from({ length: n }, (_, k) => byPage.get(k + 1));
  let at = 0;
  for (const p of ordered) {
    if (p.offset !== at || p.chunk.length !== p.length || (p.length === 0 && bytes !== 0)) return { why: ADVISORY_READ_PAGES_TORN };
    at += p.length;
  }
  const joined = Buffer.concat(ordered.map((p) => p.chunk));
  if (at !== bytes || createHash('sha256').update(joined).digest('hex') !== sha256) return { why: ADVISORY_READ_PAGES_TORN };
  try {
    return { plaintext: new TextDecoder('utf-8', { fatal: true }).decode(joined) };
  } catch {
    return { why: ADVISORY_READ_PAGES_TORN };
  } finally {
    joined.fill(0);
  }
}

/**
 * The sender gates a read may be held to (header) — the row's `senderGate` is a key of this table. One, by the
 * maintainer's ruling: `target-write`, the gate every stroke already passed, write, maintain or admin on the
 * target, and nothing more. The table stays so that a row naming any other value fails closed.
 */
export const ADVISORY_READ_SENDER_GATES = Object.freeze({
  'target-write': 'a sender with write, maintain or admin on the target',
});

/**
 * The fences on a read, each judged on the executor's own GET — `ctx` is `{ ghsaId, answer, gate }`. A fence
 * whose read did not answer an advisory FAILS, naming that. ⛔ No sentence carries the answer's id, its state,
 * any field of it or the gate's value: an answer naming another advisory is said to, and no more.
 */
const readGateOf = (c) => (Object.hasOwn(ADVISORY_READ_SENDER_GATES, c.gate) ? c.gate : null);
export const ADVISORY_READ_FENCES = Object.freeze([
  Object.freeze({
    fence: 'read',
    wants: () => "the advisory's own GET answering 200 with an advisory",
    fails: (c) => (advisoryRead(c) ? null : `the advisory's GET answered HTTP ${c.answer?.status ?? 'none'}${c.answer?.status === 200 ? ' with no advisory' : ''}`),
  }),
  Object.freeze({
    fence: 'advisory',
    wants: () => 'the advisory the action names, by its ghsa_id',
    fails: (c) => {
      if (!advisoryRead(c)) return 'not judged, because the advisory was not read';
      return c.answer.json.ghsa_id === c.ghsaId ? null : 'the answer names another advisory';
    },
  }),
  Object.freeze({
    fence: 'sender',
    wants: (c) => ADVISORY_READ_SENDER_GATES[readGateOf(c)] ?? 'a sender gate the table names',
    // `target-write` was judged before this GET, on the stroke (header), so it asks nothing of the answer; any other value is closed.
    fails: (c) => (readGateOf(c) === 'target-write' ? null : 'the row names no sender gate the table knows, so no read is sealed'),
  }),
]);

/** The read fences `ctx` fails: `[{ fence, wants, got }]` in `ADVISORY_READ_FENCES` order; `[]` when all hold. Pure. */
export function advisoryReadFenceFailures(ctx = {}) {
  return ADVISORY_READ_FENCES.map((f) => ({ fence: f.fence, wants: f.wants(ctx), got: f.fails(ctx) })).filter((f) => f.got !== null);
}

/** The sentence a read fence refusal prints — every failing fence, what was read, what the relay seals for. Pure. */
export function advisoryReadFenceText(failures) {
  return failures.map((f) => `fence \`${f.fence}\`: ${f.got}, and the relay seals only for ${f.wants}`).join('; ');
}

/** The call a read's row and log print — the path with the id left out, ⛔ never the path itself (header). Pure. */
export function advisoryReadCall(repo) {
  return `GET /repos/${repo}/security-advisories/{ghsa_id}`;
}

/** What a refused read prints after its status: the grant is the first live read's to measure, ⛔ never widened by hand. */
export const ADVISORY_READ_ACCESS_REMEDY =
  'the relay token carries repository-advisories READ for this stroke alone — GitHub documents this read under it, and the ' +
  'first live read measures it; put this reading to the maintainer, whose ruling it is to raise the row to write — ⛔ never ' +
  're-send it under a wider or un-narrowed token';

/** What a read whose seal failed prints: nothing of the answer, and no part emitted. */
export const ADVISORY_READ_SEAL_FAILED = 'the seal failed, so nothing of the answer was emitted — ⛔ the text never leaves another way; re-send the read with a fresh key';

/**
 * What a read whose GET never reached the platform prints — `rest` answers status 0 when the call threw before any
 * answer — and the status its row carries in place of a number. The platform judged nothing, so there is no HTTP
 * status to print and no grant to remedy (`ADVISORY_READ_ACCESS_REMEDY` is a refusal's, and none came); ⛔ nor the
 * exception's message, which can carry the request's path and so the id.
 */
export const ADVISORY_READ_UNREACHED =
  "REFUSED before any fence: the advisory's GET did not reach the platform (the runner's call threw before any answer), so no grant, " +
  'advisory or sender was judged and nothing was sealed or emitted — re-send the read with a fresh key';
export const ADVISORY_READ_UNREACHED_STATUS = 'not reached';

/**
 * What a read too large for its pages prints — the limit alone, ⛔ never a count: no line but the ciphertext varies with
 * the answer's size (header), so the refusal is one sentence for every answer over it.
 */
export const ADVISORY_READ_OVER_CAP =
  `the answer needs more than the ${ADVISORY_READ_MAX_PAGES} pages a read is cut into (${ADVISORY_READ_PAGE_CHUNK_BYTES} bytes of it a page) — nothing was ` +
  'emitted; ⛔ the text never leaves another way, put the reading to the maintainer';

/**
 * The row a landed read prints — one sentence for every page of every answer: ⛔ no id, no state, no field, no page
 * number and no count but the channel's own, which is the same on every read.
 */
export const ADVISORY_READ_LANDED =
  `sealed one page of the answer to the seat's one-time key — ${ADVISORY_READ_MAX_SEALED_CHARS} character(s) in ${ADVISORY_READ_MAX_PARTS} notice part(s), ` +
  "which only that seat's process opens";

// ---------------------------------------------------------------------------
// `advisory_list` (header: "The one row that LISTS advisories") — the states, the walk, the cursor, the projection,
// the pad, the associated data.
// ---------------------------------------------------------------------------

/** The states `advisory_list` lists — the two open ones, both on every run; ⛔ never `closed` (header: why, and how one is read). */
export const ADVISORY_LIST_STATES = Object.freeze(['triage', 'draft']);
/** The page size a walk asks for — the endpoint's maximum `per_page`. A page shorter than this ends the walk. */
export const ADVISORY_LIST_PAGE_SIZE = 100;
/** The most pages one state's walk reads: a walk still pending after this is FAILED, never a truncated answer. */
export const ADVISORY_LIST_PAGE_CAP = 3;
/** The fields of each listed advisory that cross, projected BEFORE the seal — nothing else, not even as ciphertext. */
export const ADVISORY_LIST_FIELDS = Object.freeze(['ghsa_id', 'state', 'severity', 'created_at', 'updated_at']);
/** The longest `after` cursor a walk follows, in characters, decoded. */
export const ADVISORY_LIST_CURSOR_MAX_CHARS = 256;
/** An `after` cursor a walk follows, decoded: the base64 and base64url alphabets and their pad, one to the cap. */
export const ADVISORY_LIST_CURSOR_SHAPE = new RegExp(`^[A-Za-z0-9+/=_-]{1,${ADVISORY_LIST_CURSOR_MAX_CHARS}}$`);
/** The query of a listing page, as a regex source: one listed state, the page size, and optionally one encoded cursor. */
const ADVISORY_LIST_QUERY_SOURCE = `\\?state=(?:${ADVISORY_LIST_STATES.join('|')})&per_page=${ADVISORY_LIST_PAGE_SIZE}(?:&after=(?:[A-Za-z0-9_-]|%2B|%2F|%3D){1,${ADVISORY_LIST_CURSOR_MAX_CHARS}})?`;
/** A listing page's path — the collection, then exactly that query. The one `security-advisories` query any row reaches. */
export const ADVISORY_LIST_PAGE_PATH_SHAPE = new RegExp(`^/repos/[^/?]+/[^/?]+/security-advisories${ADVISORY_LIST_QUERY_SOURCE}$`);

/** The path of one listing page: the state, the page size and, after the first page, the cursor. Pure. */
export function advisoryListPagePath(repo, state, after = null) {
  return `/repos/${repo}/security-advisories?state=${state}&per_page=${ADVISORY_LIST_PAGE_SIZE}${after === null ? '' : `&after=${encodeURIComponent(after)}`}`;
}

/** The call a listing's row and log print — its states in braces, ⛔ never a cursor. Pure. */
export function advisoryListCall(repo) {
  return `GET /repos/${repo}/security-advisories?state={${ADVISORY_LIST_STATES.join(',')}}&per_page=${ADVISORY_LIST_PAGE_SIZE}`;
}

/** Why a `Link` header gives a walk no cursor it may follow — one sentence, ⛔ never the link or the cursor. */
export const ADVISORY_LIST_CURSOR_REFUSED =
  "a full page's Link header names a next page the relay does not follow — not exactly one rel=\"next\" link, or one off this API's " +
  'collection or this state, or a cursor that is not exactly one value in its declared shape — so nothing was sealed or emitted';

/**
 * The collection a next link may name by the repository's NUMERIC id (header: "The one row that LISTS advisories"):
 * `/repositories/{id}/security-advisories`, the spelling GitHub's `Link` headers use for the collection the request
 * named as `/repos/{owner}/{name}/…`. The id is decimal digits with no sign and no leading zero, at most 20. It is
 * followed only when it equals the repository's own id, read once by the walk (`advisoryListRepoIdOf`).
 */
export const ADVISORY_LIST_NUMERIC_COLLECTION_SHAPE = /^\/repositories\/([1-9][0-9]{0,19})\/security-advisories$/;

/**
 * The repository's own numeric id from the answer of `GET /repos/{repo}`: a positive safe integer, as a decimal string,
 * when the answer is 200 with an `id` of that shape and a `full_name` equal to `repo` (case-insensitively, as the
 * platform names a repository); otherwise `null`. Pure; never throws.
 */
export function advisoryListRepoIdOf(answer, repo) {
  const json = answer?.json;
  if (answer?.status !== 200 || json === null || typeof json !== 'object' || Array.isArray(json)) return null;
  if (typeof json.full_name !== 'string' || json.full_name.toLowerCase() !== String(repo).toLowerCase()) return null;
  return Number.isSafeInteger(json.id) && json.id > 0 ? String(json.id) : null;
}

/** What a walk prints when the repository's own id, needed to judge a numeric next link, could not be read: the status alone. */
export function advisoryListRepoIdUnreadText(status) {
  return `a full page's Link header names the collection by a repository id, and the repository's own id could not be read (GET of the repository answered HTTP ${status}) to compare it with — nothing was sealed or emitted`;
}

/**
 * The next cursor of a full page (header): `{ after }` — `null` when the `Link` header names no `rel="next"`, which ends
 * the walk — or `{ fail }` with `ADVISORY_LIST_CURSOR_REFUSED`, or `{ needsRepoId: true }` when the one next link
 * names the collection by a numeric id and `repoId` was not given (the walk reads the repository's own id once and
 * asks again). A next link is followed only when there is exactly one, its origin is `api`'s, its path is exactly
 * `repo`'s collection — as `/repos/{repo}/security-advisories`, or as `/repositories/{id}/security-advisories` with
 * `{id}` exactly `repoId`, the repository's own (`ADVISORY_LIST_NUMERIC_COLLECTION_SHAPE`) — its `state` is exactly
 * the walk's, and it carries exactly one `after` in `ADVISORY_LIST_CURSOR_SHAPE`. Other query parameters (`per_page`,
 * a `page` beside the cursor, an empty `before`) are never read: the next path is the relay's own spelling. Pure;
 * never throws.
 */
export function advisoryListNextCursor(link, { api, repo, state, repoId = null }) {
  const nexts = advisoryListNextLinks(link);
  if (nexts === null) return { fail: ADVISORY_LIST_CURSOR_REFUSED };
  if (nexts.length === 0) return { after: null };
  if (nexts.length > 1) return { fail: ADVISORY_LIST_CURSOR_REFUSED };
  let url;
  let base;
  try {
    url = new URL(nexts[0]);
    base = new URL(api);
  } catch {
    return { fail: ADVISORY_LIST_CURSOR_REFUSED };
  }
  if (url.origin !== base.origin) return { fail: ADVISORY_LIST_CURSOR_REFUSED };
  const states = url.searchParams.getAll('state');
  const afters = url.searchParams.getAll('after');
  if (states.length !== 1 || states[0] !== state || afters.length !== 1 || !ADVISORY_LIST_CURSOR_SHAPE.test(afters[0])) return { fail: ADVISORY_LIST_CURSOR_REFUSED };
  if (url.pathname === `/repos/${repo}/security-advisories`) return { after: afters[0] };
  const numeric = ADVISORY_LIST_NUMERIC_COLLECTION_SHAPE.exec(url.pathname);
  if (!numeric) return { fail: ADVISORY_LIST_CURSOR_REFUSED };
  if (repoId === null || repoId === undefined) return { needsRepoId: true };
  return String(repoId) === numeric[1] ? { after: afters[0] } : { fail: ADVISORY_LIST_CURSOR_REFUSED };
}

/**
 * The targets of a `Link` header's `rel="next"` links — `[]` for none or an empty header, `null` for one that is no string.
 * Exported for the Dependabot alerts listing's walk (`dependabot.mjs`), which reads its next links the same way.
 */
export function advisoryListNextLinks(link) {
  if (link === null || link === undefined || link === '') return [];
  if (typeof link !== 'string') return null;
  const nexts = [];
  for (const m of link.matchAll(/<([^>]*)>((?:\s*;\s*[^;,]*)*)/g)) {
    const rel = /;\s*rel\s*=\s*"?([^";]*)"?/i.exec(m[2]);
    // RFC 8288 §3.3: a relation type compares case-insensitively.
    if (rel && rel[1].trim().toLowerCase().split(/\s+/).includes('next')) nexts.push(m[1]);
  }
  return nexts;
}

/** The path segments a refused link's shape prints as they are; every other segment prints as a placeholder. */
const ADVISORY_LIST_SHAPE_WORDS = Object.freeze(['repos', 'repositories', 'security-advisories']);

/**
 * The diagnostic a refused next link prints in the job log (header): the link's SHAPE, ⛔ never a value — how many
 * next links, whether the first is on the relay's API origin, its path with the owner, the name and every id or other
 * segment replaced by a placeholder (and whether they are this repository's), its query parameter NAMES, and of its
 * `state` and `after` only whether each is the walk's, how many there are and whether a cursor is in its shape.
 * No host, owner, name, id, state, cursor or other value is ever printed. Pure; never throws.
 */
export function advisoryListLinkShape(link, { api, repo, state, repoId = null }) {
  const nexts = advisoryListNextLinks(link);
  if (nexts === null) return 'link shape: the Link header is no string';
  if (nexts.length === 0) return 'link shape: no rel="next" link';
  const parts = [`${nexts.length} rel="next" link(s)`];
  let url;
  let base;
  try {
    url = new URL(nexts[0]);
    base = new URL(api);
  } catch {
    return `link shape: ${parts[0]}; the first is no absolute URL`;
  }
  parts.push(url.origin === base.origin ? "on the relay's API origin" : 'on another origin');
  const segs = url.pathname.split('/').slice(1);
  const [own0, own1] = String(repo).split('/');
  const shown = [];
  let note = '';
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    if (k === 1 && segs[0] === 'repos' && segs.length > 2) {
      shown.push('OWNER', 'NAME');
      const same = seg === own0 && segs[2] === own1;
      const folded = !same && seg.toLowerCase() === String(own0).toLowerCase() && segs[2].toLowerCase() === String(own1).toLowerCase();
      note = same ? ' (OWNER/NAME this repository)' : folded ? ' (OWNER/NAME this repository in another letter case)' : ' (OWNER/NAME another repository)';
      k++;
    } else if (k === 1 && segs[0] === 'repositories') {
      shown.push('ID');
      note = !/^[1-9][0-9]{0,19}$/.test(seg) ? ' (ID not a repository id)' : repoId === null || repoId === undefined ? ' (ID not compared: the repository id was not read)' : String(repoId) === seg ? " (ID this repository's)" : ' (ID another repository\'s)';
    } else if (ADVISORY_LIST_SHAPE_WORDS.includes(seg) || seg === '') shown.push(seg);
    else shown.push(/^[0-9]+$/.test(seg) ? 'N' : 'SEG');
  }
  parts.push(`path /${shown.join('/')}${note}`);
  const names = [...url.searchParams.keys()].map((n) => (/^[a-z_]{1,32}$/.test(n) ? n : 'NAME'));
  parts.push(`query names [${names.join(',')}]`);
  const states = url.searchParams.getAll('state');
  parts.push(`state ${states.length === 0 ? 'absent' : states.length > 1 ? `${states.length} values` : states[0] === state ? "the walk's" : 'not the walk\'s'}`);
  const afters = url.searchParams.getAll('after');
  const cursor = (c) => (ADVISORY_LIST_CURSOR_SHAPE.test(c) ? 'in its shape' : c.length > ADVISORY_LIST_CURSOR_MAX_CHARS ? 'over its length cap' : c.length === 0 ? 'empty' : 'with a character outside its alphabet');
  parts.push(`after ${afters.length === 0 ? 'absent' : afters.length > 1 ? `${afters.length} values` : cursor(afters[0])}`);
  return `link shape: ${parts.join('; ')}`;
}

/** The severities a listed advisory may carry, beside null (the platform's own enum for the field). */
export const ADVISORY_LIST_SEVERITIES = Object.freeze(['critical', 'high', 'medium', 'low']);

/** A listed advisory's `created_at` and `updated_at` when not null: one ISO-8601 date-time string, as the platform answers it. */
export const ADVISORY_LIST_TIMESTAMP_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const advisoryListStamp = (v) => v === null || (typeof v === 'string' && ADVISORY_LIST_TIMESTAMP_SHAPE.test(v));

/**
 * The fields the page fence judges past the id and the state, in the order a refusal names them, each with its
 * declared shape. The platform's `repository-advisory` schema (github/rest-api-description) declares all three
 * required and nullable: `severity` one of its four or null, `created_at` and `updated_at` a date-time or null. A
 * field the item lacks is no value of its shape and fails. Frozen.
 */
export const ADVISORY_LIST_FIELD_SHAPES = Object.freeze([
  Object.freeze({ field: 'severity', holds: (v) => v === null || ADVISORY_LIST_SEVERITIES.includes(v) }),
  Object.freeze({ field: 'created_at', holds: advisoryListStamp }),
  Object.freeze({ field: 'updated_at', holds: advisoryListStamp }),
]);

/**
 * The refusal of a page whose advisories carry a field off its declared shape: the fields that failed, by NAME, in
 * `ADVISORY_LIST_FIELD_SHAPES` order — so the run says which field to measure — and ⛔ never a value, an id, a state
 * or a count. Pure.
 */
export function advisoryListFieldSentence(fields) {
  const names = fields.length > 1 ? `${fields.slice(0, -1).join(', ')} and ${fields[fields.length - 1]}` : fields[0];
  return `a page of the listing lists an advisory whose ${names} ${fields.length > 1 ? "are not of the fields' declared shapes" : "is not of the field's declared shape"}`;
}

/**
 * Why one listing page fails its fences, or null when it holds (header): the page answered 200 with a list, and every
 * item is an advisory — an object whose `ghsa_id` is in `GHSA_ID_SHAPE` — in the state the walk asked for, whose
 * `severity`, `created_at` and `updated_at` each hold their `ADVISORY_LIST_FIELD_SHAPES` shape: the five fields that
 * cross are only ever those values. ⛔ The sentence carries the status, or the failing fields' names, alone: no id, no
 * state, no count, no field's value. Pure.
 */
export function advisoryListPageFailure(answer, state) {
  if (answer?.status !== 200) return `a page of the listing answered HTTP ${answer?.status ?? 'none'}`;
  if (!Array.isArray(answer.json)) return 'a page of the listing answered HTTP 200 with no list';
  const ok = answer.json.every((item) => advisoryShaped(item) && typeof item.ghsa_id === 'string' && GHSA_ID_SHAPE.test(item.ghsa_id) && item.state === state);
  if (!ok) return 'a page of the listing lists an item that is not an advisory in the state the page asked for';
  const failed = ADVISORY_LIST_FIELD_SHAPES.filter(({ field, holds }) => !answer.json.every((item) => Object.hasOwn(item, field) && holds(item[field]))).map(({ field }) => field);
  return failed.length === 0 ? null : advisoryListFieldSentence(failed);
}

/** One listed advisory as it crosses: `ADVISORY_LIST_FIELDS` it carries, in that order, as the platform answered them. Pure. */
export function advisoryListProjection(item) {
  const picked = {};
  for (const field of ADVISORY_LIST_FIELDS) if (Object.hasOwn(item, field)) picked[field] = item[field];
  return picked;
}

/** What is sealed, before its pad: `{ count, advisories }` — each advisory projected, in the order walked. Pure. */
export function advisoryListPlaintext(items) {
  return JSON.stringify({ count: items.length, advisories: items.map(advisoryListProjection) });
}

/** The exact plaintext size of every sealed listing: the largest answer the run's notices carry, 29,939 bytes. */
export const ADVISORY_LIST_PADDED_BYTES = (ADVISORY_READ_MAX_SEALED_CHARS * 3) / 4 - ADVISORY_READ_SEAL_OVERHEAD;

/**
 * The listing's JSON padded with trailing spaces to exactly `ADVISORY_LIST_PADDED_BYTES` (header), so its sealed form
 * is always `ADVISORY_READ_MAX_SEALED_CHARS` characters in `ADVISORY_READ_MAX_PARTS` parts and says nothing of the
 * count; null when the JSON alone is over that size. JSON reads the same with trailing whitespace. Pure.
 */
export function advisoryListPadded(json) {
  const bytes = Buffer.byteLength(json, 'utf8');
  return bytes > ADVISORY_LIST_PADDED_BYTES ? null : json + ' '.repeat(ADVISORY_LIST_PADDED_BYTES - bytes);
}

/** What the seat prints of an opened listing on `--reveal`: the JSON, its pad trimmed. Display only — the open stays byte for byte. Pure. */
export function advisoryListDisplay(plaintext) {
  return plaintext.trimEnd();
}

/**
 * The associated data a sealed answer is bound to, for each row that seals one — the ONE spelling the executor
 * seals under and the seat opens under: `advisory_read`'s is `advisoryReadAad`, byte for byte (the request id, the
 * action's index and the advisory's id); `advisory_list`'s and `dependabot_list`'s bind the request id, the action's
 * index and the op.
 * `advisory_note`'s runs the other way — the seat seals, the executor opens — under the note's own label, binding the
 * request id, the action's index, the op and the advisory's id. Throws for any other op, with a message naming no
 * value. Pure.
 */
export function advisorySealAad({ requestId, action, op, ghsaId }) {
  if (op === 'advisory_read') return advisoryReadAad({ requestId, action, ghsaId });
  if (op === 'advisory_list') return Buffer.from(`${ADVISORY_READ_INFO} request=${requestId} action=${action} op=advisory_list`, 'utf8');
  // The Dependabot alerts listing (header: "The one row that LISTS Dependabot alerts"): the listing's spelling under its
  // own op, so neither listing ever opens as the other.
  if (op === 'dependabot_list') return Buffer.from(`${ADVISORY_READ_INFO} request=${requestId} action=${action} op=dependabot_list`, 'utf8');
  // The one INBOUND seal (header: "The one row that APPENDS"): the note's own label, the op and the advisory's id.
  if (op === 'advisory_note') return Buffer.from(`fleet-write:advisory_note:v1 request=${requestId} action=${action} op=advisory_note ghsa_id=${ghsaId}`, 'utf8');
  // The same seal, the rewrite's (header: "The one row that REPLACES"): its own prefix and op, so a note never opens as
  // a rewrite and a rewrite never as a note.
  if (op === 'advisory_rewrite') return Buffer.from(`fleet-write:advisory_rewrite:v1 request=${requestId} action=${action} op=advisory_rewrite ghsa_id=${ghsaId}`, 'utf8');
  throw new Error('no sealed answer is bound for this op');
}

/** What a refused listing prints after its status: the grant is the first live run's to measure, ⛔ never widened by hand. */
export const ADVISORY_LIST_ACCESS_REMEDY =
  "the relay token carries repository-advisories READ for this stroke alone, and what it lists is the first live run's to " +
  'measure; put this reading to the maintainer — ⛔ never re-send it under a wider or un-narrowed token';

/** What a listing whose row names an unknown sender gate prints: refused before any request. */
export const ADVISORY_LIST_SENDER_REFUSED =
  'REFUSED before any request: the row names no sender gate the table knows, so nothing was read, sealed or emitted';

/** What a listing whose GET never reached the platform prints — ⛔ never the exception's message, which carries the path. */
export const ADVISORY_LIST_UNREACHED =
  "REFUSED: a page of the listing did not reach the platform (the runner's call threw before any answer), so nothing was sealed or " +
  'emitted — re-send the listing with a fresh key';

/** What a walk that hit its page cap prints: no count, no state. */
export const ADVISORY_LIST_CAP_HIT =
  `a walk reached its ${ADVISORY_LIST_PAGE_CAP}-page cap with more pending — a truncated listing is a SUBSET, so nothing was sealed or ` +
  'emitted; put the reading to the maintainer';

/** What a walk prints when a short page still names a next page: ending there would be a SUBSET, never an answer. */
export const ADVISORY_LIST_SHORT_PAGE_NEXT =
  'a short page of the listing still names a next page, so the walk cannot end there — nothing was sealed or emitted';

/** What a walk that met one advisory twice prints: the cursor did not advance cleanly. */
export const ADVISORY_LIST_REPEATED = 'one advisory appears twice across the pages, so the walk is not one listing — nothing was sealed or emitted';

/** What a listing too large for the channel prints: the cap, and ⛔ nothing of the listing — no count, no byte count. */
export const ADVISORY_LIST_OVER_CAP =
  `the projected listing is over the ${ADVISORY_LIST_PADDED_BYTES} bytes the run's ${ADVISORY_READ_MAX_PARTS} notices carry — nothing was ` +
  'emitted; ⛔ the listing never leaves cut or another way, put the reading to the maintainer';

/** The row a landed listing prints — ⛔ no id, no count, no state, no byte or part count. */
export const ADVISORY_LIST_LANDED =
  "sealed the listing to the seat's one-time key, padded to the run's full notice size so its length says nothing — only that seat's process opens it";

// ---------------------------------------------------------------------------
// `dependabot_list` (header: "The one row that LISTS Dependabot alerts") — the one page path the table reaches. The
// walk, the cursor, the fences, the projection and the sentences are `dependabot.mjs`'s.
// ---------------------------------------------------------------------------

/** The one alert state `dependabot_list` lists — the open alerts; the caller names no state. */
export const DEPENDABOT_LIST_STATE = 'open';
/** The page size its walk asks for — the endpoint's maximum `per_page`. A page shorter than this ends the walk. */
export const DEPENDABOT_LIST_PAGE_SIZE = 100;
/** The query of a Dependabot alerts page, as a regex source: the one state, the page size and optionally one encoded cursor. */
export const DEPENDABOT_LIST_QUERY_SOURCE = `\\?state=${DEPENDABOT_LIST_STATE}&per_page=${DEPENDABOT_LIST_PAGE_SIZE}(?:&after=(?:[A-Za-z0-9_-]|%2B|%2F|%3D){1,${ADVISORY_LIST_CURSOR_MAX_CHARS}})?`;
/** A Dependabot alerts page's path — the collection, then exactly that query. The one `dependabot` query any row reaches. */
export const DEPENDABOT_LIST_PAGE_PATH_SHAPE = new RegExp(`^/repos/[^/?]+/[^/?]+/dependabot/alerts${DEPENDABOT_LIST_QUERY_SOURCE}$`);

// ---------------------------------------------------------------------------
// `advisory_note` (header: "The one row that APPENDS to an advisory") — the relay's key, the seal, the digest, the
// fences, the description and the read-back.
// ---------------------------------------------------------------------------

/**
 * The PUBLIC half of the relay's note key, committed here — base64 SPKI DER in `public_key`'s one spelling
 * (`ADVISORY_READ_PUBLIC_KEY_SHAPE`). The maintainer made the pair and handed over this half (header); the private half
 * is the repository secret `ADVISORY_NOTE_KEY_SECRET` alone. A rotation changes both as one, or the executor refuses
 * before any request (`advisoryNoteKeyFailure`). Were it ever null again, the seat would seal no note (a prerequisite,
 * exit 3, nothing sent) and the executor would open none (FAILED before its first GET). ⛔ Never invented here.
 */
export const ADVISORY_NOTE_RELAY_PUBLIC_KEY = 'MCowBQYDK2VuAyEATb8KEpCy9BkGdbYXst7rafDRXylL96RBAt+7l5gpmFQ=';
/** The repository secret that holds the private half — set by the maintainer, by the ruling in the header. */
export const ADVISORY_NOTE_KEY_SECRET = 'OS_FLEET_ADVISORY_NOTE_KEY';
/** The variable the execute step hands the private half through — for a note's or a rewrite's stroke alone. */
export const ADVISORY_NOTE_KEY_ENV = 'FLEET_WRITE_ADVISORY_NOTE_KEY';
/** The validator's `$GITHUB_OUTPUT` name that marks a note's stroke: `yes` for it, EMPTY for every other. */
export const ADVISORY_NOTE_OUTPUT = 'advisory_note';
/** The private half's one spelling: base64 PKCS#8 DER of an X25519 key — 48 bytes, 64 characters, no pad. */
export const ADVISORY_NOTE_PRIVATE_KEY_SHAPE = /^MC4CAQAwBQYDK2VuBCIEI[A-P][A-Za-z0-9+/]{42}$/;

/**
 * Why `text` is not the relay's note key for `relayPublicKey`, or null when it is: a string in
 * `ADVISORY_NOTE_PRIVATE_KEY_SHAPE`, parsed as an X25519 private key whose public half is exactly `relayPublicKey` —
 * so a secret rotated without the committed half, or the other way round, is named before any request. ⛔ The reason
 * never carries the value. Never throws.
 */
export function advisoryNoteKeyFailure(text, relayPublicKey = ADVISORY_NOTE_RELAY_PUBLIC_KEY) {
  if (relayPublicKey === null) return `the relay's note key is not committed — ADVISORY_NOTE_RELAY_PUBLIC_KEY is null; the maintainer makes the pair, sets the repository secret ${ADVISORY_NOTE_KEY_SECRET} and commits its public half`;
  if (advisoryReadKeyFailure(relayPublicKey) !== null) return 'the committed ADVISORY_NOTE_RELAY_PUBLIC_KEY is not an X25519 public key in its one spelling';
  if (typeof text !== 'string' || text === '') return `the execute step carries no ${ADVISORY_NOTE_KEY_ENV} — the repository secret ${ADVISORY_NOTE_KEY_SECRET} is unset, or the stroke was not marked as sealed to the relay's note key (a note's or a rewrite's)`;
  if (!ADVISORY_NOTE_PRIVATE_KEY_SHAPE.test(text)) return `${ADVISORY_NOTE_KEY_ENV} is not an X25519 private key in base64 PKCS#8 DER, its one spelling`;
  let key;
  try {
    key = createPrivateKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'pkcs8' });
  } catch {
    return `${ADVISORY_NOTE_KEY_ENV} does not parse as a private key`;
  }
  if (key.asymmetricKeyType !== ADVISORY_READ_KEY_TYPE) return `${ADVISORY_NOTE_KEY_ENV} is not an X25519 key`;
  const half = createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64');
  return half === relayPublicKey ? null : `${ADVISORY_NOTE_KEY_ENV}'s public half is not the committed ADVISORY_NOTE_RELAY_PUBLIC_KEY — the secret and the constant were not made as one pair`;
}

/** The relay's note key as a `KeyObject`, from the secret's text — called only after `advisoryNoteKeyFailure` passed it. */
export function advisoryNotePrivateKey(text) {
  return createPrivateKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'pkcs8' });
}

/** The note's HKDF label and associated-data prefix: its own, so a note never opens as a read and a read never as a note. */
const ADVISORY_NOTE_INFO = 'fleet-write:advisory_note:v1';
/** The bytes of the seat's one-time digest key, sealed in front of the section. */
export const ADVISORY_NOTE_DIGEST_KEY_BYTES = 32;
/** The longest section a note carries, in UTF-8 bytes: its seal stays near 40,000 characters, far under the payload's 64 KiB. */
export const MAX_ADVISORY_NOTE_BYTES = 30_000;
/** `sealed_note`'s shortest and longest length, in characters: a one-byte section and a `MAX_ADVISORY_NOTE_BYTES` one, sealed. */
export const ADVISORY_NOTE_MIN_SEALED_CHARS = Math.ceil(((ADVISORY_READ_SEAL_OVERHEAD + ADVISORY_NOTE_DIGEST_KEY_BYTES + 1) * 4) / 3);
export const ADVISORY_NOTE_MAX_SEALED_CHARS = Math.ceil(((ADVISORY_READ_SEAL_OVERHEAD + ADVISORY_NOTE_DIGEST_KEY_BYTES + MAX_ADVISORY_NOTE_BYTES) * 4) / 3);

/**
 * Why `value` is not a `sealed_note`, or null when it is one in shape: a string of `ADVISORY_NOTE_MIN_SEALED_CHARS` to
 * `ADVISORY_NOTE_MAX_SEALED_CHARS` characters, canonical base64url without padding, whose first byte is the seal's
 * version. Only the relay's private key tells more — the validator holds none. ⛔ Never carries the value. Pure.
 */
export function advisoryNoteSealedFailure(value) {
  if (typeof value !== 'string') return 'is not a string';
  if (value.length < ADVISORY_NOTE_MIN_SEALED_CHARS || value.length > ADVISORY_NOTE_MAX_SEALED_CHARS) return `is not ${ADVISORY_NOTE_MIN_SEALED_CHARS} to ${ADVISORY_NOTE_MAX_SEALED_CHARS} characters long`;
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return 'is not base64url';
  const box = Buffer.from(value, 'base64url');
  if (box.toString('base64url') !== value) return 'is not canonical base64url';
  return box[0] === ADVISORY_READ_SEAL_VERSION ? null : 'does not open with the seal version';
}

/**
 * Seal a note: `digestKey` (`ADVISORY_NOTE_DIGEST_KEY_BYTES` random bytes the seat keeps) ‖ the section's UTF-8 bytes,
 * to `publicKey` — the committed relay half — under `aad` (`advisorySealAad`, op `advisory_note`) and the note's own
 * HKDF label. The envelope is `advisory_read`'s. Throws on any failure, carrying nothing of the section.
 */
export function sealAdvisoryNote({ section, digestKey, publicKey, aad }) {
  if (!Buffer.isBuffer(digestKey) || digestKey.length !== ADVISORY_NOTE_DIGEST_KEY_BYTES) throw new Error('the digest key is not 32 bytes');
  const bytes = Buffer.concat([digestKey, Buffer.from(section, 'utf8')]);
  try {
    return sealX25519({ bytes, publicKey, aad, label: ADVISORY_NOTE_INFO });
  } finally {
    bytes.fill(0);
  }
}

/** Why a sealed note did not open — the one sentence, which carries nothing of what was sealed. */
export const ADVISORY_NOTE_OPEN_FAILED = "the sealed note does not open with the relay's key — tampered, truncated, sealed to another key or for another request, action or advisory";

/**
 * Open a sealed note with the relay's `privateKey` under `aad`: `{ digestKey, section }`, the section byte for byte
 * what the seat sealed. Throws `ADVISORY_NOTE_OPEN_FAILED` for anything else, a section that is not UTF-8 included.
 */
export function openAdvisoryNote({ sealed, privateKey, aad }) {
  const bytes = openX25519({ sealed, privateKey, aad, label: ADVISORY_NOTE_INFO });
  let opened = null;
  try {
    if (bytes !== null && bytes.length > ADVISORY_NOTE_DIGEST_KEY_BYTES) {
      opened = { digestKey: Buffer.from(bytes.subarray(0, ADVISORY_NOTE_DIGEST_KEY_BYTES)), section: strictUtf8.decode(bytes.subarray(ADVISORY_NOTE_DIGEST_KEY_BYTES)) };
    }
  } catch {
    opened = null;
  } finally {
    bytes?.fill(0);
  }
  if (opened === null) throw new Error(ADVISORY_NOTE_OPEN_FAILED);
  return opened;
}

/**
 * The digest a note's row and annotation print: HMAC-SHA256 of the section's UTF-8 bytes under the seat's one-time
 * digest key, as 64 hex characters. Keyed, so it confirms the section to the seat that holds the key and to no one
 * else — a bare SHA-256 of a short, guessable note would let any reader of the public log test a guess. Pure.
 */
export function advisoryNoteDigest({ digestKey, section }) {
  return createHmac('sha256', digestKey).update(Buffer.from(section, 'utf8')).digest('hex');
}

/** The states a note is appended in — every unpublished state a description is private in. `published` and `withdrawn` are refused. */
export const ADVISORY_NOTE_STATES = Object.freeze(['triage', 'draft', 'closed']);
/** The platform's cap on an advisory's `description`, in characters (its REST description's `maxLength`). */
export const ADVISORY_DESCRIPTION_MAX_CHARS = 65_535;
/** What stands between the text already there and a note: a blank line, a rule, a blank line — never inside the text. */
export const ADVISORY_NOTE_SEPARATOR = '\n\n---\n\n';
/** The shortest line of an opened note the executor masks: a shorter one is punctuation or a word, which would mask the log's own text. */
export const ADVISORY_NOTE_MASK_MIN_CHARS = 6;

/** The description as read: the text, or '' for the null an advisory with none answers. Pure. */
export const advisoryDescriptionOf = (json) => (typeof json?.description === 'string' ? json.description : '');

/**
 * The fences on a note's advisory, judged on each of the executor's GETs — `ADVISORY_FENCES` with `from` the note's
 * states, then the description: a string, or null. `ctx` is `ADVISORY_FENCES`' `{ ghsaId, answer, from }`.
 */
export const ADVISORY_NOTE_FENCES = Object.freeze([
  ...ADVISORY_FENCES,
  Object.freeze({
    fence: 'description',
    wants: () => 'a description that is text, or none at all',
    fails: (c) => {
      if (!advisoryRead(c)) return 'not judged, because the advisory was not read';
      const d = c.answer.json.description;
      return d === undefined || d === null || typeof d === 'string' ? null : `the advisory's description is ${Array.isArray(d) ? 'an array' : typeof d}`;
    },
  }),
]);

/** The note fences `ctx` fails: `[{ fence, wants, got }]`, `[]` when all hold — spoken through `advisoryFenceText`. Pure. */
export function advisoryNoteFenceFailures(ctx = {}) {
  return ADVISORY_NOTE_FENCES.map((f) => ({ fence: f.fence, wants: f.wants(ctx), got: f.fails(ctx) })).filter((f) => f.got !== null);
}

/** The description a note's PATCH sends: the text already there, unchanged, then the separator and the section — or the section alone. Pure. */
export function advisoryNoteDescription(existing, section) {
  return existing === '' ? section : `${existing}${ADVISORY_NOTE_SEPARATOR}${section}`;
}

/** A text's length as the platform's `maxLength` counts it: code points. Pure. */
export const codePoints = (text) => [...text].length;

/**
 * What LANDED means for a note (header): the stored description — the PATCH's answer, then a GET after it — is EXACTLY
 * `expected`, the text read before the PATCH, the separator and the section, byte for byte. `answer` is one of the two
 * reads. Answers `{ ok, why }`; `why` carries the id, a status and byte counts alone — ⛔ never a byte of either text.
 * A stored text that still ends with the section but holds other text before it is a write that raced the PATCH;
 * either way the note may be there, so ⛔ never re-sent. Pure.
 */
export function advisoryNoteReadBack({ ghsaId, expected, section, answer, read = 'the PATCH answer' } = {}) {
  if (!twoXX(answer)) return { ok: false, why: `${read} is HTTP ${answer?.status ?? 'none'}` };
  if (!advisoryShaped(answer.json)) return { ok: false, why: `${read} is HTTP ${answer.status}, but not an advisory, so its description cannot be read back` };
  if (answer.json.ghsa_id !== ghsaId) return { ok: false, why: `${read} is HTTP ${answer.status}, but names ${advisoryPrintable(answer.json.ghsa_id, GHSA_ID_SHAPE, 'advisory id')}` };
  const stored = advisoryDescriptionOf(answer.json);
  if (stored === expected) return { ok: true, why: '' };
  const bytes = Buffer.byteLength(stored, 'utf8');
  const tail = `${ADVISORY_NOTE_SEPARATOR}${section}`;
  const raced = stored.endsWith(tail) || stored === section;
  return {
    ok: false,
    why: raced
      ? `${read} holds a ${bytes}-byte description that ends with the section, but the text before it is not the text read before the PATCH — another write raced this one`
      : `${read} holds a ${bytes}-byte description that does not end with the section byte for byte (${Buffer.byteLength(expected, 'utf8')} bytes were sent)`,
  };
}

/** What a note whose read-back failed adds: the PATCH was sent, so the note may be there. */
export const ADVISORY_NOTE_NOT_RESENT = 'the PATCH was sent, so the note may be on the advisory — read it (advisory_read) before anything else, ⛔ never re-send the note';

/** The row a landed note prints: the id, the state, byte counts and the keyed digest — ⛔ never a byte of either text. Pure. */
export function advisoryNoteLandedText({ ghsaId, state, existingBytes, sectionBytes, storedBytes, digest }) {
  return (
    `${advisoryPrintable(ghsaId, GHSA_ID_SHAPE, 'advisory id')} · state ${advisoryPrintable(state, ADVISORY_STATE_SHAPE, 'advisory state')} · ` +
    `appended a ${sectionBytes}-byte note to a ${existingBytes}-byte description — ${storedBytes} bytes stored, read back byte for byte · keyed digest ${digest}`
  );
}

// ---------------------------------------------------------------------------
// `advisory_rewrite` (header: "The one row that REPLACES an advisory's text") — the note's seal, key, digest and
// fences, with the text, its judgment, the fence on the summary and the read-back of its own.
// ---------------------------------------------------------------------------

/**
 * The states a rewrite replaces the text in — the note's three, every unpublished state the text is private in.
 * The platform's own REST description (`github/rest-api-description`, operation
 * `security-advisories/update-repository-advisory`, read 2026-11-23) sets NO state limit on a `summary` or
 * `description` PATCH; its one refused move is a state one (`published` → `draft`, 422). The fence is the relay's:
 * `published` and `withdrawn` are refused, because a rewrite there edits public text (header).
 */
export const ADVISORY_REWRITE_STATES = Object.freeze(['triage', 'draft', 'closed']);
/** The fields a rewrite may replace, in the one order its text spells them. */
export const ADVISORY_REWRITE_FIELDS = Object.freeze(['summary', 'description']);
/** The platform's cap on an advisory's `summary`, in characters (its REST description's `maxLength`). */
export const ADVISORY_SUMMARY_MAX_CHARS = 1024;
/** The characters no rewritten description carries: every control character but the tab and the newline. */
const REWRITE_DESCRIPTION_CONTROL_SHAPE = /[\u0000-\u0008\u000b-\u001f\u007f]/u;
/** The characters no rewritten summary carries: every control character, the tab and the newline among them — one line. */
const REWRITE_SUMMARY_CONTROL_SHAPE = /[\u0000-\u001f\u007f]/u;

/**
 * The text a rewrite seals, and the text its digest is taken over: a JSON object of the fields given, in
 * `ADVISORY_REWRITE_FIELDS` order and nothing else. The seat seals it; the executor rebuilds it from what the advisory
 * STORES after the PATCH, so equal digests are a read-back of the stored fields. Pure.
 */
export function advisoryRewriteText(fields = {}) {
  const out = {};
  for (const key of ADVISORY_REWRITE_FIELDS) if (fields[key] !== undefined) out[key] = fields[key];
  return JSON.stringify(out);
}

/**
 * Why `text` is not a rewrite's sealed text, or null when it is (header: "The one row that REPLACES"): a JSON object
 * whose keys are `ADVISORY_REWRITE_FIELDS` alone, in that order, at least one; a `summary` that is one line, not
 * blank, with no surrounding whitespace and at most `ADVISORY_SUMMARY_MAX_CHARS` characters and
 * `MAX_ADVISORY_SUMMARY_BYTES` bytes; a `description` that is not blank, ends in no whitespace and carries no control
 * character but the tab and the newline; the whole at most `MAX_ADVISORY_NOTE_BYTES`, the note's cap, so its seal is a
 * `sealed_note` in shape. The seat judges it before the seal and the executor again after the open — so ⛔ no sentence
 * carries a byte of it: the executor's lines reach a public log. Pure.
 */
export function advisoryRewriteFailure(text) {
  if (typeof text !== 'string' || text === '') return 'the rewrite is empty';
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_ADVISORY_NOTE_BYTES) return `the rewrite is ${bytes} bytes as sealed, over its cap of ${MAX_ADVISORY_NOTE_BYTES}`;
  let fields;
  try {
    fields = JSON.parse(text);
  } catch {
    return 'the rewrite is not the JSON object this door seals';
  }
  if (!isObject(fields) || Array.isArray(fields)) return 'the rewrite is not the JSON object this door seals';
  const keys = Object.keys(fields);
  if (keys.length === 0) return 'the rewrite names neither a summary nor a description';
  if (keys.some((k) => !ADVISORY_REWRITE_FIELDS.includes(k))) return 'the rewrite carries a field other than summary and description';
  if (advisoryRewriteText(fields) !== text) return 'the rewrite is not in the one spelling this door seals';
  if (fields.summary !== undefined) {
    const s = fields.summary;
    if (typeof s !== 'string' || s.trim() === '') return 'the summary is empty';
    if (REWRITE_SUMMARY_CONTROL_SHAPE.test(s)) return 'the summary is not one line — it carries a newline, a tab or another control character';
    if (s !== s.trim()) return 'the summary begins or ends in whitespace';
    if (codePoints(s) > ADVISORY_SUMMARY_MAX_CHARS) return `the summary is ${codePoints(s)} characters, over the platform's ${ADVISORY_SUMMARY_MAX_CHARS}`;
    if (Buffer.byteLength(s, 'utf8') > MAX_ADVISORY_SUMMARY_BYTES) return `the summary is ${Buffer.byteLength(s, 'utf8')} bytes, over its cap of ${MAX_ADVISORY_SUMMARY_BYTES}`;
  }
  if (fields.description !== undefined) {
    const d = fields.description;
    if (typeof d !== 'string' || d.trim() === '') return 'the description is empty';
    if (REWRITE_DESCRIPTION_CONTROL_SHAPE.test(d)) return 'the description carries a control character other than a tab or a newline (a carriage return among them)';
    if (d !== d.trimEnd()) return 'the description ends in whitespace';
    if (codePoints(d) > ADVISORY_DESCRIPTION_MAX_CHARS) return `the description is ${codePoints(d)} characters, over the platform's ${ADVISORY_DESCRIPTION_MAX_CHARS}`;
  }
  return null;
}

/** A judged rewrite's fields — called only after `advisoryRewriteFailure` passed `text`. Pure. */
export function advisoryRewriteOf(text) {
  return JSON.parse(text);
}

/** The summary as read: the text, or '' for the null an advisory with none answers. Pure. */
export const advisorySummaryOf = (json) => (typeof json?.summary === 'string' ? json.summary : '');
/** One field of an advisory's answer as a rewrite compares it. Pure. */
const rewriteFieldOf = (json, key) => (key === 'summary' ? advisorySummaryOf(json) : advisoryDescriptionOf(json));

/**
 * The fences on a rewrite's advisory, judged on each of the executor's GETs — the note's (`ADVISORY_NOTE_FENCES`:
 * `ADVISORY_FENCES` and the description), with `from` the rewrite's states, then the summary: a string, or null.
 */
export const ADVISORY_REWRITE_FENCES = Object.freeze([
  ...ADVISORY_NOTE_FENCES,
  Object.freeze({
    fence: 'summary',
    wants: () => 'a summary that is text, or none at all',
    fails: (c) => {
      if (!advisoryRead(c)) return 'not judged, because the advisory was not read';
      const s = c.answer.json.summary;
      return s === undefined || s === null || typeof s === 'string' ? null : `the advisory's summary is ${Array.isArray(s) ? 'an array' : typeof s}`;
    },
  }),
]);

/** The rewrite fences `ctx` fails: `[{ fence, wants, got }]`, `[]` when all hold — spoken through `advisoryFenceText`. Pure. */
export function advisoryRewriteFenceFailures(ctx = {}) {
  return ADVISORY_REWRITE_FENCES.map((f) => ({ fence: f.fence, wants: f.wants(ctx), got: f.fails(ctx) })).filter((f) => f.got !== null);
}

/**
 * The digest a landed rewrite's notice carries: `advisoryNoteDigest` over `advisoryRewriteText` of the fields the
 * advisory STORES, for the fields the rewrite sent — never over the text opened, so a match at the seat is a read-back
 * of the stored bytes. Pure.
 */
export function advisoryRewriteStoredDigest({ digestKey, json, fields }) {
  const stored = {};
  for (const key of ADVISORY_REWRITE_FIELDS) if (fields.includes(key)) stored[key] = rewriteFieldOf(json, key);
  return advisoryNoteDigest({ digestKey, section: advisoryRewriteText(stored) });
}

/**
 * What LANDED means for a rewrite (header): the stored advisory — the PATCH's answer, then a GET after it — holds
 * EXACTLY each field sent, byte for byte, and the field NOT sent exactly as read before the PATCH. `sent` is the
 * rewrite's fields, `before` the advisory read just before the PATCH, `answer` one of the two reads. Answers
 * `{ ok, why }`; `why` carries the id, a status, a field's name and byte counts alone — ⛔ never a byte of any text.
 * Either way the PATCH was sent, so ⛔ a failed read-back is never re-sent. Pure.
 */
export function advisoryRewriteReadBack({ ghsaId, sent, before, answer, read = 'the PATCH answer' } = {}) {
  if (!twoXX(answer)) return { ok: false, why: `${read} is HTTP ${answer?.status ?? 'none'}` };
  if (!advisoryShaped(answer.json)) return { ok: false, why: `${read} is HTTP ${answer.status}, but not an advisory, so its text cannot be read back` };
  if (answer.json.ghsa_id !== ghsaId) return { ok: false, why: `${read} is HTTP ${answer.status}, but names ${advisoryPrintable(answer.json.ghsa_id, GHSA_ID_SHAPE, 'advisory id')}` };
  for (const key of ADVISORY_REWRITE_FIELDS) {
    const want = sent[key] !== undefined ? sent[key] : rewriteFieldOf(before, key);
    const got = rewriteFieldOf(answer.json, key);
    if (got === want) continue;
    return {
      ok: false,
      why:
        sent[key] !== undefined
          ? `${read} holds a ${Buffer.byteLength(got, 'utf8')}-byte ${key} that is not the ${Buffer.byteLength(want, 'utf8')}-byte ${key} sent, byte for byte`
          : `${read} holds a ${Buffer.byteLength(got, 'utf8')}-byte ${key}, not the ${Buffer.byteLength(want, 'utf8')} bytes read before the PATCH, which this rewrite did not send — another write raced this one`,
    };
  }
  return { ok: true, why: '' };
}

/** What a rewrite whose read-back failed adds: the PATCH was sent, so the new text may be there. */
export const ADVISORY_REWRITE_NOT_RESENT = 'the PATCH was sent, so the new text may be on the advisory — read it (advisory_read) before anything else, ⛔ never re-send the rewrite';

/**
 * The row a landed rewrite prints: the id, the state, each field replaced with its byte counts before and after, and
 * the keyed digest — ⛔ never a byte of any text. `fields` is `[{ key, beforeBytes, afterBytes }]`. Pure.
 */
export function advisoryRewriteLandedText({ ghsaId, state, fields, digest }) {
  const replaced = fields.map((f) => `the ${f.key} (${f.beforeBytes} → ${f.afterBytes} bytes)`).join(' and ');
  return (
    `${advisoryPrintable(ghsaId, GHSA_ID_SHAPE, 'advisory id')} · state ${advisoryPrintable(state, ADVISORY_STATE_SHAPE, 'advisory state')} · ` +
    `replaced ${replaced}, read back byte for byte · keyed digest ${digest}`
  );
}

/** The seat-side transport selector and its three values. */
export const TRANSPORT_ENV = 'OS_FLEET_TRANSPORT';
export const TRANSPORTS = Object.freeze(['direct', 'dispatch', 'auto']);

/**
 * The session id a dispatch carries. A cloud seat's is READ FROM THE CONTAINER
 * (`CONTAINER_SESSION_ENV` below); this variable OVERRIDES it — for a local
 * checkout, or a test — and an explicit value that is malformed is refused,
 * never replaced by the container's.
 */
export const SESSION_ENV = 'OS_FLEET_SESSION';
/**
 * The container's own name for the seat's session: the cloud harness sets
 * `CLAUDE_CODE_REMOTE_SESSION_ID=cse_<id>` in every cloud seat container
 * measured, and `session_<id>` — the same tail — is the seat's id in the shape
 * `SESSION_SHAPE` takes. Read only when `SESSION_ENV` is absent; a subagent
 * dev runs in its PM's container and so inherits the DISPATCHING seat's id,
 * which is the identity the envelope should carry.
 */
export const CONTAINER_SESSION_ENV = 'CLAUDE_CODE_REMOTE_SESSION_ID';

/** The merge method the auto-merge op arms. ⛔ Never a free string. */
export const MERGE_METHOD = 'SQUASH';

export const MAX_ACTIONS = 20;
export const MAX_REQUEST_ID_CHARS = 64;
export const MAX_TITLE_BYTES = 256;
export const MAX_BODY_BYTES = 60_000;
/** GitHub's own cap on a label name. */
export const MAX_LABEL_BYTES = 50;
/** GitHub's own cap on a login. */
export const MAX_LOGIN_CHARS = 39;
export const MAX_REF_BYTES = 255;
/** The one branch name `mailbox_branch_delete` takes — `claude/mailbox-` and a lower-case slug, no `/` (header). */
export const MAILBOX_BRANCH_SHAPE = /^claude\/mailbox-[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
/** The label a mailbox PR carries — `mailbox-open.mjs` re-exports it, so it has one spelling. */
export const MAILBOX_LABEL = 'pm:mailbox';
/** Names per list-valued key; ten assignees is the platform's own cap, twenty labels is ours. */
export const MAX_LABELS_PER_ACTION = 20;
export const MAX_LOGINS_PER_ACTION = 10;
/** A private report's `summary` — GitHub's own cap of 1,024 characters, held in bytes, which is never more. */
export const MAX_ADVISORY_SUMMARY_BYTES = 1024;
/** A private report's `description` — the body cap; GitHub's own is 65,535 characters, past the payload's ceiling. */
export const MAX_ADVISORY_DESCRIPTION_BYTES = MAX_BODY_BYTES;
/** Weakness ids per report, and the longest one (`CWE-` and five digits). */
export const MAX_CWE_IDS = 10;
export const MAX_CWE_ID_CHARS = 9;
/** Packages per draft advisory — one `vulnerabilities` entry each — and the registry's own cap on a name. */
export const MAX_ADVISORY_PACKAGES = 10;
export const MAX_NPM_PACKAGE_CHARS = 214;
/** Entries per `advisory_versions` — a package may take more than one, one per release line it was fixed on. */
export const MAX_ADVISORY_VERSION_ENTRIES = 10;

/** The platform's ceilings on `client_payload`, quoted in the header. */
export const CLIENT_PAYLOAD_MAX_TOP_LEVEL = 10;
export const CLIENT_PAYLOAD_MAX_BYTES = 64 * 1024;
export const EVENT_TYPE_MAX_CHARS = 100;

/**
 * The envelope. Every key required but the last, nothing else admitted. `dispatched_at` is the seat's clock after the pace turn,
 * immediately before the POST: the age the relay dead-letters a late-starting run by. `dead_letter_ms` is OPTIONAL, forever: the
 * limit the sender's poller was built on, bounded by the relay's cap; an envelope without it is judged at the legacy limit, so a
 * seat on an older checkout keeps the guarantee it was built on (`dead-letter.mjs`, which owns both shapes and every limit).
 */
export const PAYLOAD_KEYS = Object.freeze(['request_id', 'repo', 'session', 'actions', 'dispatched_at', 'dead_letter_ms']);

export const REQUEST_ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const SESSION_SHAPE = /^session_[A-Za-z0-9]{6,}$/;
/** A full commit sha, as GitHub spells one — the only shape `expected_head_sha` takes. */
export const SHA_SHAPE = /^[0-9a-f]{40}$/;
/** The container variable's shape; group 1 is the tail `session_` is prefixed to. */
export const CONTAINER_SESSION_SHAPE = /^cse_([A-Za-z0-9]{6,})$/;
export const TARGET_REPO_SHAPE = new RegExp(`^${TARGET_OWNER}/[A-Za-z0-9_.-]+$`);

/**
 * The typed vocabulary. `kind` is one of:
 *   `int`   a positive integer (never a numeric string);
 *   `str`   a non-empty string of at most `max` UTF-8 bytes;
 *   `list`  an array of 1..`max` non-empty strings, each at most `itemMax` bytes;
 *   `enum`  one of `values`;
 *   `sha`   a full commit sha — exactly 40 lowercase hex characters, never a
 *           short one (that is refused here, not by the platform's 422);
 *   `inputs` a JSON object naming at least one input, each value a JSON
 *           boolean (the one type an allowlisted input has) — its keys and
 *           values are then judged against the row's `closedInputs` entry;
 *   `ghsa`  one repository advisory's id, `GHSA_ID_SHAPE` exactly — it is
 *           spelled into a path; a refusal names the shape and never echoes
 *           the value, which a public run log would otherwise carry;
 *   `x25519` one X25519 public key, base64 SPKI DER in its one spelling,
 *           judged by `advisoryReadKeyFailure` (header: "The one row that
 *           READS an advisory") — a refusal names the key, the byte count and
 *           what the value failed to be, and never echoes it;
 *   `sealed` one note sealed to the relay's committed key, judged by
 *           `advisoryNoteSealedFailure` (header: "The one row that APPENDS to
 *           an advisory"): canonical base64url of a capped length opening with
 *           the seal's version — ciphertext alone; a refusal names the key and
 *           what the value failed to be, and never echoes it;
 *   `versions` an array of 1..`max` closed entries — exactly `package`,
 *           `vulnerable_version_range` and `patched_versions` — each judged by
 *           `advisoryVersionEntryFailure` (header: "The rows that write a
 *           security advisory"), no entry twice; a refusal names the entry and
 *           the key, ⛔ never a value.
 *
 * Two modifiers, both for the advisory rows (header: "The rows that write
 * a security advisory"): `shape` holds each item of a `list` to a
 * pattern, named by `itemWhat`; `quiet` makes an `enum` or `list` refusal
 * describe a failing value by its type and size, ⛔ never echo it — a value in
 * the wrong key may be an advisory's prose, and a refusal reaches the public
 * run log. `named` is an `enum`'s values refused BY NAME, each with its
 * reason. A `str` refusal never echoes, so `summary` and `description` need
 * neither; `shape` on a `str` holds it to a pattern, named by `what`
 * (`branch`, `mailbox_branch_delete`'s, alone).
 */
/**
 * The native issue types a seat may set — the three `docs/NORTH-STAR.md` "Priority" rule 2 grades by. The organization's
 * issue-types endpoint answers this integration 403, so the names are a closed list here and never read from it; a
 * name the organization does not define is the platform's 422, a FAILED action.
 */
export const ISSUE_TYPES = Object.freeze(['Bug', 'Feature', 'Task']);

export const FIELDS = Object.freeze({
  issue: Object.freeze({ kind: 'int' }),
  pull: Object.freeze({ kind: 'int' }),
  comment_id: Object.freeze({ kind: 'int' }),
  body: Object.freeze({ kind: 'str', max: MAX_BODY_BYTES }),
  title: Object.freeze({ kind: 'str', max: MAX_TITLE_BYTES }),
  head: Object.freeze({ kind: 'str', max: MAX_REF_BYTES }),
  base: Object.freeze({ kind: 'str', max: MAX_REF_BYTES }),
  branch: Object.freeze({ kind: 'str', max: MAX_REF_BYTES, shape: MAILBOX_BRANCH_SHAPE, what: 'a claude/mailbox-* branch — claude/mailbox- and a lower-case slug' }),
  expected_head_sha: Object.freeze({ kind: 'sha' }),
  labels: Object.freeze({ kind: 'list', max: MAX_LABELS_PER_ACTION, itemMax: MAX_LABEL_BYTES }),
  assignees: Object.freeze({ kind: 'list', max: MAX_LOGINS_PER_ACTION, itemMax: MAX_LOGIN_CHARS }),
  reviewers: Object.freeze({ kind: 'list', max: MAX_LOGINS_PER_ACTION, itemMax: MAX_LOGIN_CHARS }),
  team_reviewers: Object.freeze({ kind: 'list', max: MAX_LOGINS_PER_ACTION, itemMax: MAX_LOGIN_CHARS }),
  state: Object.freeze({ kind: 'enum', values: Object.freeze(['open', 'closed']) }),
  state_reason: Object.freeze({ kind: 'enum', values: Object.freeze(['completed', 'not_planned', 'duplicate', 'reopened']) }),
  // The native issue type, by NAME (`issue_patch` alone): the three the grading rules name, and nothing else.
  type: Object.freeze({ kind: 'enum', values: ISSUE_TYPES }),
  target_repo: Object.freeze({ kind: 'enum', values: TRANSFER_TARGETS }),
  run_id: Object.freeze({ kind: 'int' }),
  workflow: Object.freeze({ kind: 'enum', values: WORKFLOW_DISPATCH_ALLOWLIST }),
  ref: Object.freeze({ kind: 'enum', values: Object.freeze([WORKFLOW_DISPATCH_REF]) }),
  inputs: Object.freeze({ kind: 'inputs' }),
  // The child of a hierarchy link, by NUMBER — the executor resolves its REST id (header: "The two rows that write an issue's hierarchy").
  sub_issue: Object.freeze({ kind: 'int' }),
  // The advisory rows' keys (header: "The rows that write a security advisory"). A report's or a draft's prose is
  // `summary` and `description`, read from the event file and printed nowhere; every other key is quiet.
  summary: Object.freeze({ kind: 'str', max: MAX_ADVISORY_SUMMARY_BYTES }),
  description: Object.freeze({ kind: 'str', max: MAX_ADVISORY_DESCRIPTION_BYTES }),
  severity: Object.freeze({ kind: 'enum', values: ADVISORY_SEVERITIES, quiet: true }),
  cwe_ids: Object.freeze({ kind: 'list', max: MAX_CWE_IDS, itemMax: MAX_CWE_ID_CHARS, shape: CWE_ID_SHAPE, itemWhat: 'a weakness id, CWE- and a number', quiet: true }),
  // A draft's affected packages, by npm name alone — each one `vulnerabilities` entry, never a version range.
  packages: Object.freeze({ kind: 'list', max: MAX_ADVISORY_PACKAGES, itemMax: MAX_NPM_PACKAGE_CHARS, shape: NPM_PACKAGE_SHAPE, itemWhat: 'an npm package name', quiet: true }),
  ghsa_id: Object.freeze({ kind: 'ghsa' }),
  collaborators: Object.freeze({ kind: 'list', max: MAX_LOGINS_PER_ACTION, itemMax: MAX_LOGIN_CHARS, shape: LOGIN_SHAPE, itemWhat: 'a GitHub login', quiet: true }),
  // The versions row's entries — a package and its two version strings each, no prose; quiet like every advisory key.
  versions: Object.freeze({ kind: 'versions', max: MAX_ADVISORY_VERSION_ENTRIES, quiet: true }),
  // The packages the versions row removes from the advisory by name — npm names alone, quiet like every advisory key.
  drop: Object.freeze({ kind: 'list', max: MAX_ADVISORY_PACKAGES, itemMax: MAX_NPM_PACKAGE_CHARS, shape: NPM_PACKAGE_SHAPE, itemWhat: 'an npm package name', quiet: true }),
  advisory_state: Object.freeze({ kind: 'enum', values: ADVISORY_SETTABLE_STATES, quiet: true, named: ADVISORY_REFUSED_STATES }),
  // The seat's one-time public key for ONE read (header: "The one row that READS an advisory") — its own kind.
  public_key: Object.freeze({ kind: 'x25519' }),
  // The page of ONE read's answer (header: "One page a stroke") — 1..ADVISORY_READ_MAX_PAGES, quiet like every advisory key.
  page: Object.freeze({ kind: 'int', max: ADVISORY_READ_MAX_PAGES, quiet: true }),
  // A note sealed to the relay's committed key (header: "The one row that APPENDS to an advisory") — its own kind, ciphertext alone.
  sealed_note: Object.freeze({ kind: 'sealed' }),
  // The dequeue's cause and the seat's evidence for it (header: "The one row that takes a pull OUT of the merge queue").
  cause: Object.freeze({ kind: 'enum', values: DEQUEUE_CAUSES }),
  reason: Object.freeze({ kind: 'str', max: MAX_DEQUEUE_REASON_BYTES }),
  // The comment that carries an earlier authorised approval to the head (header: "The SIZE lift"), by its id.
  approval_comment: Object.freeze({ kind: 'int' }),
});

/**
 * The App permissions the relay token is narrowed to — the union of every
 * row's `permission` and `alsoSpends`, plus the sender gate's read.
 * `contents: write` is spent by the two auto-merge rows (GitHub's
 * requirement for those mutations) and `mailbox_branch_delete`'s one ref
 * DELETE (header); no row writes a file or creates or moves a ref —
 * `pr_update_branch`'s merge is the platform's, under `pull-requests`. `workflows: write` is spent by the `automerge_enable` row
 * alone (`alsoSpends`: a pull changing `.github/workflows/**` is enqueued only
 * by a token carrying it), a literal grant on every stroke by the
 * maintainer's ruling, comment 6104822731 (header). `actions: write` is spent
 * by the `workflow_dispatch`, `run_rerun_failed` and `version_pr_runs_approve`
 * rows alone, and minted only for a stroke carrying one of them
 * (`STROKE_SCOPED_PERMISSIONS`).
 * `repository-advisories: write` is spent by the eight advisory rows that
 * write alone, and minted only for a stroke carrying one of them, the same
 * way; `advisory_read` and `advisory_list` spend that grant at `read` (each
 * row's `grant`), so a read's stroke is minted the lower level and never write.
 * `vulnerability-alerts: read` is spent by the `dependabot_list` row alone, and
 * minted only for a stroke carrying it, the same way (header: "The one row that
 * LISTS Dependabot alerts") — read is the level the table holds, and its grant.
 * `merge-queues: write` is spent by the `pr_enqueue_front` and `pr_dequeue`
 * rows alone, and minted only for a stroke carrying one of them, the same way
 * (header: "The one row that reorders the merge queue", "The one row that
 * takes a pull OUT of the merge queue").
 */
export const PERMISSIONS = Object.freeze({ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', actions: 'write', 'repository-advisories': 'write', 'merge-queues': 'write', 'vulnerability-alerts': 'read' });

/**
 * The permissions minted ONLY for a stroke carrying an op that spends them —
 * `actions: write`, the `workflow_dispatch`, `run_rerun_failed` and
 * `version_pr_runs_approve` rows' alone, `repository-advisories`, the eight advisory rows' alone,
 * `merge-queues`, the `pr_enqueue_front` and `pr_dequeue` rows' alone, and
 * `vulnerability-alerts`, the `dependabot_list` row's alone — at
 * write, or at the row's `grant` (`advisory_read`'s, `advisory_list`'s and `dependabot_list`'s `read`); each of those
 * rows travels alone in its stroke. `validate.mjs`
 * computes a stroke's permission set (`tokenPermissionsOf`) and writes each of
 * these to `$GITHUB_OUTPUT` as `permission_<name>=<level>` or empty (a hyphen
 * in the name spelled `_`); the workflow's mint step reads that output for
 * exactly these inputs, and `actions/create-github-app-token` skips an empty
 * `permission-*` input (`lib/get-permissions-from-inputs.js`: an empty value
 * returns the set unchanged), so every other stroke's token carries the
 * literal grants alone.
 */
export const STROKE_SCOPED_PERMISSIONS = Object.freeze(['actions', 'repository-advisories', 'merge-queues', 'vulnerability-alerts']);

const issues = (repo, n) => `/repos/${repo}/issues/${n}`;
const pulls = (repo, n) => `/repos/${repo}/pulls/${n}`;
const enc = (s) => encodeURIComponent(s);
/**
 * The placeholder a `fromAnswer` descriptor's path carries for the field the
 * executor fills from the previous request's answer (header) — spelled here
 * once, read by the table below and by `execute.mjs`'s `fillFromAnswer`.
 */
export const answerPlaceholder = (field) => `{${field}}`;

/**
 * A GraphQL mutation on a pull request, keyed by the op. The executor resolves
 * the pull's node id with `GET /repos/{repo}/pulls/{n}` and sends
 * `POST /graphql` with `{ query, variables: { id } }`.
 *
 * The two auto-merge rows also select `isInMergeQueue` and
 * `isMergeQueueEnabled` (`PullRequest`, both `Boolean!`): on a branch behind a
 * merge queue, arming a pull whose checks are already green enqueues it at
 * once and the answer carries NO `autoMergeRequest` — the relay's own landings
 * on this repository read `auto-merge off` while GitHub recorded
 * `added_to_merge_queue` in the same second — so the queue half is what lets
 * `PR_LANDED_STATE` judge that answer as landed. They are the fields
 * `gh pr merge` reads to take its merge-queue path, which it does under a
 * workflow token holding only `contents` and `pull-requests`. `mergeMethod`
 * is never judged: GitHub ignores it on a merge-queue branch (the input's
 * documentation) and the answer there names `MERGE` for a `SQUASH` request.
 */
const PR_MUTATIONS = Object.freeze({
  pr_ready: 'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { number isDraft } } }',
  pr_draft: 'mutation($id: ID!) { convertPullRequestToDraft(input: { pullRequestId: $id }) { pullRequest { number isDraft } } }',
  automerge_enable: `mutation($id: ID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: ${MERGE_METHOD} }) { pullRequest { number autoMergeRequest { enabledAt mergeMethod } isInMergeQueue isMergeQueueEnabled } } }`,
  automerge_disable: 'mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { pullRequest { number autoMergeRequest { enabledAt } isInMergeQueue isMergeQueueEnabled } } }',
});

const isObject = (v) => v !== null && typeof v === 'object';

/**
 * What LANDED means for each pull-request mutation: the state the answer's
 * `pullRequest` must show. A 200 carrying `data` and no `errors` says only
 * that GitHub accepted the request — `enablePullRequestAutoMerge` has answered
 * exactly that with `autoMergeRequest: null` on a pull it never armed nor
 * queued — so the executor judges every one of these rows against its entry
 * here and reports a FAILED action, naming what the answer showed, when the
 * state is not there. Each entry:
 *
 *   `wants`   the requested state, in the words the failure prints;
 *   `fields`  the `pullRequest` fields `holds` reads — each one must be in the
 *             row's selection set (`execute.mjs --self-test` pins it), since
 *             a field the query never asked for is absent, not false;
 *   `holds`   the predicate over the answer's `pullRequest`.
 *
 * `automerge_disable` asks for auto-merge off and nothing more: disabling does
 * not dequeue a queued pull, and its row prints `in the merge queue` when the
 * answer says so — failing there would stop a stroke's later `pr_draft`, the
 * second half of the disarm AGENTS.md prescribes.
 */
export const PR_LANDED_STATE = Object.freeze({
  pr_ready: Object.freeze({ wants: 'ready for review (isDraft false)', fields: Object.freeze(['isDraft']), holds: (pr) => pr.isDraft === false }),
  pr_draft: Object.freeze({ wants: 'a draft (isDraft true)', fields: Object.freeze(['isDraft']), holds: (pr) => pr.isDraft === true }),
  automerge_enable: Object.freeze({
    wants: 'auto-merge armed (an autoMergeRequest) or the pull in the merge queue (isInMergeQueue true)',
    fields: Object.freeze(['autoMergeRequest', 'isInMergeQueue']),
    holds: (pr) => isObject(pr.autoMergeRequest) || pr.isInMergeQueue === true,
  }),
  automerge_disable: Object.freeze({ wants: 'auto-merge off (autoMergeRequest null)', fields: Object.freeze(['autoMergeRequest']), holds: (pr) => pr.autoMergeRequest === null }),
});

/**
 * The transfer mutation. The executor resolves both node ids first —
 * `GET /repos/{repo}/issues/{n}` (refusing a pull request, or a card no longer
 * on `repo`) and `GET /repos/{target}` — then sends
 * `{ query, variables: { issueId, repositoryId } }`. `createLabelsIfMissing`
 * is deliberately absent: GitHub's default (false) drops a label the target
 * does not carry instead of creating it there.
 */
const TRANSFER_MUTATION = 'mutation($issueId: ID!, $repositoryId: ID!) { transferIssue(input: { issueId: $issueId, repositoryId: $repositoryId }) { issue { number url repository { nameWithOwner } } } }';

/**
 * What a seat reads when a transfer fails at the mint or at the mutation —
 * spelled once, printed by the executor's summary and by the door.
 */
export function transferRemedy(source, target) {
  return (
    `a transfer needs the fleet App installed on BOTH ${source} and ${target} with issues write on each: a failed mint, a target whose ` +
    `node id cannot be read, or "Resource not accessible by integration" / "Could not resolve to a Repository" on the mutation means ` +
    `the installation does not cover ${target} — the maintainer adds it to the objectstack-fleet App's repository access. ` +
    '⛔ Not rebuilt by hand meanwhile — an installation gap is a setting to fix, not a refusal; the rebuild recipe is for a target ' +
    'outside TRANSFER_TARGETS or a move GitHub refuses outright (another organization, a private card into a public repository).'
  );
}

/**
 * The closed op list. Each row:
 *   `permission`  the App permission the row spends (a key of `PERMISSIONS`);
 *   `grant`       (optional) the level the row spends it at, when lower than
 *                 `PERMISSIONS` holds — `advisory_read`'s and `advisory_list`'s `read`, on a
 *                 stroke-scoped permission (header above);
 *   `senderGate`  (optional) the sender gate a read is held to —
 *                 `advisory_read`'s and `advisory_list`'s, a key of `ADVISORY_READ_SENDER_GATES`
 *                 (header above); any other value fails closed;
 *   `required`    keys that must be present;
 *   `optional`    keys that may be; anything else on the action is refused;
 *   `atLeastOne`  (optional) of these keys, at least one must be present;
 *   `secondRepo`  (optional) the key naming a SECOND repository the token
 *                 must reach — `transfer`'s alone (header above);
 *   `alone`       (optional) true for a row whose stroke carries exactly that
 *                 one action — `workflow_dispatch`'s, `run_rerun_failed`'s and
 *                 `version_pr_runs_approve`'s, the three rows spending
 *                 `actions: write`, and
 *                 the eight advisory rows', the ones spending
 *                 `repository-advisories`, and `pr_enqueue_front`'s and
 *                 `pr_dequeue`'s, the two spending `merge-queues` (header above);
 *   `closedInputs` (optional) the per-repository, per-workflow closed inputs —
 *                 `WORKFLOW_DISPATCH_BY_REPO`, `workflow_dispatch`'s alone: the
 *                 stroke's repository must list the action's `workflow`, and the
 *                 action's `inputs` must be exactly that entry, absent where
 *                 the entry is `null` (header above);
 *   `alsoSpends`  (optional) grants the row spends beside `permission` —
 *                 each a literal mint input, never a stroke-scoped one
 *                 (`validate.mjs --self-test` pins it): `pr_create`'s
 *                 assignees and labels legs, LATER requests, and
 *                 `automerge_enable` on a pull that changes `.github/workflows/**`
 *                 (header above);
 *   `distinct`    (optional) two keys the action must give different values —
 *                 the hierarchy rows' `issue` and `sub_issue`: an issue is
 *                 never its own sub-issue (header above);
 *   `disjointPackages` (optional) a list of package names and a key of
 *                 versions entries that never name one package — the versions
 *                 row's `drop` and `versions`: a package is dropped or set,
 *                 never both (`advisoryDropOverlap`, header above);
 *   `requests`    the request descriptors the executor issues, in order:
 *                 `{ verb, path, body?, idempotent404?, graphql?, updateBranch?, rerunFailed?, versionPrRuns?, enqueueFront?, subIssue?, advisoryRead?, advisoryNote?, advisoryRewrite?, fromAnswer?, assigned?, labelled? }`
 *                 — a `graphql` descriptor names the mutation and the pull (or
 *                 the issue and target) whose node ids it needs; a pull's
 *                 descriptor also carries `landed`, its `PR_LANDED_STATE`
 *                 entry, which is how the executor tells a landing from a
 *                 bare 200; an `updateBranch` descriptor carries the pull and
 *                 the expected head `confirmUpdateBranch` (execute.mjs) judges
 *                 the answer against; a `rerunFailed` descriptor carries the
 *                 run whose fences the executor reads before the POST and
 *                 whose new attempt it reads back after it
 *                 (`confirmRerunFailed`, execute.mjs); a `subIssue` descriptor
 *                 carries the mode, the parent and the child whose fences the
 *                 executor reads before the write, whose `id` is the body it
 *                 sends, and whose listing it reads back after it
 *                 (`subIssuePreflight` / `confirmSubIssue`, execute.mjs) — it
 *                 carries no `body`, the id is the child's answer's; an
 *                 `advisoryCollaborators` descriptor carries the advisory's id
 *                 and the logins to add, whose fences the executor reads
 *                 before the PATCH, whose merged list is the body it sends,
 *                 and whose answer it reads back (`advisoryPreflight` /
 *                 `confirmAdvisory`, execute.mjs) — it carries no
 *                 `body` either; an `advisoryVersions` descriptor carries the
 *                 advisory's id, the entries and any `drop`, whose fences the
 *                 executor reads before the PATCH and whose answer it reads
 *                 back — its `body` is the table's, the entries on the wire; an
 *                 `advisoryState` descriptor carries the id and the state
 *                 asked for, the executor's `{ state }` its body; an
 *                 `advisoryRead` descriptor carries the
 *                 advisory's id and the seat's public key, whose GET the
 *                 executor fences, seals and emits as notice parts and prints
 *                 nothing else of (`advisoryReadAction`, execute.mjs); an
 *                 `advisoryNote` descriptor carries the advisory's id and the
 *                 sealed note, which the executor opens, fences, sends as the
 *                 description and reads back (`advisoryNoteAction`,
 *                 execute.mjs) — it carries no `body`, the description is the
 *                 executor's; an `advisoryRewrite` descriptor carries the same
 *                 two, the seal a rewrite's, which the executor opens, fences,
 *                 sends as the summary and/or the description and reads back
 *                 (`advisoryRewriteAction`) — no `body` either; a `fromAnswer` descriptor names the
 *                 field of its action's FIRST request's answer that fills the
 *                 `answerPlaceholder` in its path (`fillFromAnswer`,
 *                 execute.mjs); an `assigned` descriptor lists the logins its
 *                 answer's `assignees` must carry, and a `labelled` one the
 *                 names its answer (the label set) must carry, for the request
 *                 to have landed (`requestLanded`, execute.mjs); a
 *                 `mailboxBranch` descriptor carries the pull and the branch
 *                 the executor fences before the DELETE and reads back after
 *                 it (`mailboxBranchPreflight`, execute.mjs); an
 *                 `enqueueFront` descriptor carries the pull and the expected
 *                 head the executor fences, sends as `expectedHeadOid`, and
 *                 judges the queue read back against
 *                 (`enqueueFrontPreflight` / `confirmEnqueueFront`,
 *                 execute.mjs) — its graphql descriptor carries no `landed`,
 *                 since the answer is a queue entry, not a pull; a `dequeue`
 *                 descriptor carries the pull, the expected head, the cause and
 *                 the reason the executor fences, writes into the ONE audit
 *                 comment before the mutation, and judges the queue read back
 *                 against (`dequeueAction`, execute.mjs) — no `landed` either.
 */
export const OPS = Object.freeze({
  comment: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue', 'body']),
    optional: Object.freeze([]),
    requests: (a, repo) => [{ verb: 'POST', path: `${issues(repo, a.issue)}/comments`, body: { body: a.body } }],
  }),
  comment_edit: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['comment_id', 'body']),
    optional: Object.freeze([]),
    requests: (a, repo) => [{ verb: 'PATCH', path: `/repos/${repo}/issues/comments/${a.comment_id}`, body: { body: a.body } }],
  }),
  labels_add: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue', 'labels']),
    optional: Object.freeze([]),
    requests: (a, repo) => [{ verb: 'POST', path: `${issues(repo, a.issue)}/labels`, body: { labels: [...a.labels] } }],
  }),
  labels_remove: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue', 'labels']),
    optional: Object.freeze([]),
    // One directed DELETE per name — the additive verb, never the whole-set
    // replace. A 404 here is the label already being gone: idempotent success.
    requests: (a, repo) => a.labels.map((name) => ({ verb: 'DELETE', path: `${issues(repo, a.issue)}/labels/${enc(name)}`, idempotent404: true })),
  }),
  assign: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue', 'assignees']),
    optional: Object.freeze([]),
    requests: (a, repo) => [{ verb: 'POST', path: `${issues(repo, a.issue)}/assignees`, body: { assignees: [...a.assignees] } }],
  }),
  unassign: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue', 'assignees']),
    optional: Object.freeze([]),
    requests: (a, repo) => [{ verb: 'DELETE', path: `${issues(repo, a.issue)}/assignees`, body: { assignees: [...a.assignees] } }],
  }),
  issue_patch: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue']),
    optional: Object.freeze(['title', 'body', 'state', 'state_reason', 'type']),
    atLeastOne: Object.freeze(['title', 'body', 'state', 'state_reason', 'type']),
    // `type` is the native issue type by name (`ISSUE_TYPES`), PATCHed on the issue with the rest. The answer is the
    // issue, so the request carries `typed`: a 2xx whose answer names another type, or none, is a FAILED action.
    requests: (a, repo) => {
      const body = {};
      for (const k of ['title', 'body', 'state', 'state_reason', 'type']) if (k in a) body[k] = a[k];
      return [{ verb: 'PATCH', path: issues(repo, a.issue), body, ...('type' in a ? { typed: a.type } : {}) }];
    },
  }),
  issue_create: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['title', 'body']),
    optional: Object.freeze(['labels', 'assignees']),
    requests: (a, repo) => {
      const body = { title: a.title, body: a.body };
      if ('labels' in a) body.labels = [...a.labels];
      if ('assignees' in a) body.assignees = [...a.assignees];
      return [{ verb: 'POST', path: `/repos/${repo}/issues`, body }];
    },
  }),
  // With `assignees` or `labels`, two or three requests in one action (header): the create, then the assignee
  // POST and the label POST at the number the create ANSWERED — the executor fills `answerPlaceholder('number')`
  // from that first answer and judges each leg's answer against `assigned` / `labelled`. Both legs are
  // `issues: write`, a literal grant on every stroke's token. A dev's `skip-changeset` rides here.
  pr_create: Object.freeze({
    permission: 'pull-requests',
    alsoSpends: Object.freeze(['issues']),
    required: Object.freeze(['title', 'head', 'base']),
    optional: Object.freeze(['body', 'assignees', 'labels']),
    // ⛔ Nothing follows the create (header: "`pr_ready` requests nobody"): the draft open summons nobody. A human
    // sees the pull at the seat's hand-off — `pr_request_reviewers` after ACCEPT + a same-head PASS — and a dev's
    // create carries the claim's `Account:` as `assignees` (ruling A on #29828); never a reviewer request on the seat.
    // `draft: true` is FORCED — a seat cannot open a ready PR through the relay.
    requests: (a, repo) => [
      { verb: 'POST', path: `/repos/${repo}/pulls`, body: { title: a.title, head: a.head, base: a.base, ...('body' in a ? { body: a.body } : {}), draft: true } },
      ...('assignees' in a ? [{ verb: 'POST', path: `${issues(repo, answerPlaceholder('number'))}/assignees`, body: { assignees: [...a.assignees] }, fromAnswer: 'number', assigned: [...a.assignees] }] : []),
      ...('labels' in a ? [{ verb: 'POST', path: `${issues(repo, answerPlaceholder('number'))}/labels`, body: { labels: [...a.labels] }, fromAnswer: 'number', labelled: [...a.labels] }] : []),
    ],
  }),
  pr_request_reviewers: Object.freeze({
    permission: 'pull-requests',
    required: Object.freeze(['pull']),
    optional: Object.freeze(['reviewers', 'team_reviewers']),
    atLeastOne: Object.freeze(['reviewers', 'team_reviewers']),
    requests: (a, repo) => {
      const body = {};
      if ('reviewers' in a) body.reviewers = [...a.reviewers];
      if ('team_reviewers' in a) body.team_reviewers = [...a.team_reviewers];
      return [{ verb: 'POST', path: `${pulls(repo, a.pull)}/requested_reviewers`, body }];
    },
  }),
  // The base sync — GitHub's own update-branch action (header): the platform merges the pull's base into
  // its head and authors the merge commit as the App, so the relay writes no ref itself. `expected_head_sha`
  // is REQUIRED and full-length; the validator refuses a short one before the dispatch. The executor confirms
  // a 202 by polling the head off that sha and measures a 422 as a no-op only when the compare says the head
  // is not behind its base (`confirmUpdateBranch`, execute.mjs) — never by the answer's spelling.
  pr_update_branch: Object.freeze({
    permission: 'pull-requests',
    required: Object.freeze(['pull', 'expected_head_sha']),
    optional: Object.freeze([]),
    requests: (a, repo) => [{ verb: 'PUT', path: `${pulls(repo, a.pull)}/update-branch`, body: { expected_head_sha: a.expected_head_sha }, updateBranch: { pull: a.pull, expectedHeadSha: a.expected_head_sha } }],
  }),
  // The mutation alone (header: "`pr_ready` requests nobody"): ⛔ no follow-up, no request, no assignee.
  pr_ready: Object.freeze({
    permission: 'pull-requests',
    required: Object.freeze(['pull']),
    optional: Object.freeze([]),
    requests: (a) => [{ verb: 'POST', path: '/graphql', graphql: { mutation: 'markPullRequestReadyForReview', query: PR_MUTATIONS.pr_ready, pull: a.pull, landed: PR_LANDED_STATE.pr_ready } }],
  }),
  pr_draft: Object.freeze({
    permission: 'pull-requests',
    required: Object.freeze(['pull']),
    optional: Object.freeze([]),
    requests: (a) => [{ verb: 'POST', path: '/graphql', graphql: { mutation: 'convertPullRequestToDraft', query: PR_MUTATIONS.pr_draft, pull: a.pull, landed: PR_LANDED_STATE.pr_draft } }],
  }),
  // The two auto-merge mutations spend `contents` — GitHub requires `contents: write`
  // on the token for enable/disablePullRequestAutoMerge, over and above `pull-requests`.
  // A pull changing `.github/workflows/**` needs `workflows: write` on the enqueuing token
  // too — a literal grant on every stroke, by the maintainer's ruling (comment 6104822731).
  // `approvalFence` (`automerge-approval.mjs`, judged by the executor): the Version Packages pull is never armed. A pull
  // that is Tier H on what the relay itself reads is armed only on an authorized approval, or an authorized enqueue that
  // still stands. A tier that rests on a fact the relay does not read is let through, and the queue guard judges it.
  automerge_enable: Object.freeze({
    permission: 'contents',
    alsoSpends: Object.freeze(['workflows']),
    required: Object.freeze(['pull']),
    optional: Object.freeze([]),
    requests: (a) => [{ verb: 'POST', path: '/graphql', approvalFence: { pull: a.pull }, graphql: { mutation: 'enablePullRequestAutoMerge', query: PR_MUTATIONS.automerge_enable, pull: a.pull, landed: PR_LANDED_STATE.automerge_enable } }],
  }),
  automerge_disable: Object.freeze({
    permission: 'contents',
    required: Object.freeze(['pull']),
    optional: Object.freeze([]),
    requests: (a) => [{ verb: 'POST', path: '/graphql', graphql: { mutation: 'disablePullRequestAutoMerge', query: PR_MUTATIONS.automerge_disable, pull: a.pull, landed: PR_LANDED_STATE.automerge_disable } }],
  }),
  // The one row that reorders the merge queue — see the header. `merge-queues` is minted for its stroke alone;
  // `contents` and `workflows` are the literal grants `automerge_enable` already spends to enqueue. The fences on the
  // pull and its queue are the executor's, on its own reads immediately before the mutation; the queue is read back.
  pr_enqueue_front: Object.freeze({
    permission: 'merge-queues',
    alsoSpends: Object.freeze(['contents', 'workflows']),
    alone: true,
    required: Object.freeze(['pull', 'expected_head_sha']),
    optional: Object.freeze(['approval_comment']),
    requests: (a) => [{ verb: 'POST', path: '/graphql', graphql: { mutation: 'enqueuePullRequest', query: ENQUEUE_FRONT_MUTATION, pull: a.pull }, enqueueFront: { pull: a.pull, expectedHeadSha: a.expected_head_sha, approvalComment: a.approval_comment ?? null } }],
  }),
  // The one row that takes a pull out of the merge queue — see the header. `merge-queues` is minted for its stroke
  // alone; `contents` as the two auto-merge rows spend it, `issues` and `pull-requests` for the ONE audit comment, which
  // stands on a pull request. The fences on the pull, its queue and the cause are the executor's, on its own reads
  // before the comment; the queue is read back.
  pr_dequeue: Object.freeze({
    permission: 'merge-queues',
    alsoSpends: Object.freeze(['contents', 'issues', 'pull-requests']),
    alone: true,
    required: Object.freeze(['pull', 'expected_head_sha', 'cause', 'reason']),
    optional: Object.freeze([]),
    requests: (a) => [{ verb: 'POST', path: '/graphql', graphql: { mutation: 'dequeuePullRequest', query: DEQUEUE_MUTATION, pull: a.pull }, dequeue: { pull: a.pull, expectedHeadSha: a.expected_head_sha, cause: a.cause, reason: a.reason } }],
  }),
  // The one row that deletes a ref — see the header. `branch` is held to `MAILBOX_BRANCH_SHAPE` before the dispatch;
  // the pull's fences are the executor's, on its own answers immediately before the DELETE; the ref is read back absent.
  mailbox_branch_delete: Object.freeze({
    permission: 'contents',
    required: Object.freeze(['pull', 'branch']),
    optional: Object.freeze([]),
    requests: (a, repo) => [{ verb: 'DELETE', path: `/repos/${repo}/git/refs/heads/${a.branch}`, mailboxBranch: { pull: a.pull, branch: a.branch } }],
  }),
  // The one row whose token reaches a second repository — see the header.
  // `issue`, never `pull`: a pull request does not transfer.
  transfer: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue', 'target_repo']),
    optional: Object.freeze([]),
    secondRepo: 'target_repo',
    requests: (a) => [{ verb: 'POST', path: '/graphql', graphql: { mutation: 'transferIssue', query: TRANSFER_MUTATION, issue: a.issue, target_repo: a.target_repo } }],
  }),
  // The two hierarchy rows — see the header. `issue` the parent, `sub_issue` the child, both NUMBERS; the body
  // `{ sub_issue_id }` is built by the executor from the child's own answer, after the fences, and never carries
  // `replace_parent`. Both spend `issues: write` (GitHub's ledger), a literal grant: no `alone`, no scoped mint.
  sub_issue_add: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue', 'sub_issue']),
    optional: Object.freeze([]),
    distinct: Object.freeze(['issue', 'sub_issue']),
    requests: (a, repo) => [{ verb: 'POST', path: `${issues(repo, a.issue)}/sub_issues`, subIssue: { mode: 'add', parent: a.issue, child: a.sub_issue } }],
  }),
  sub_issue_remove: Object.freeze({
    permission: 'issues',
    required: Object.freeze(['issue', 'sub_issue']),
    optional: Object.freeze([]),
    distinct: Object.freeze(['issue', 'sub_issue']),
    // `sub_issue`, singular: the platform's remove path, not a typo of the add's.
    requests: (a, repo) => [{ verb: 'DELETE', path: `${issues(repo, a.issue)}/sub_issue`, subIssue: { mode: 'remove', parent: a.issue, child: a.sub_issue } }],
  }),
  // The one row whose token carries `actions: write`, minted for a stroke carrying this op alone — see the header.
  // `workflow` and `ref` are closed enums, and so are a workflow's `inputs`: exactly its entry in the stroke's own
  // repository's table (`WORKFLOW_DISPATCH_BY_REPO`), absent where that is null; a file that repository does not list
  // is refused. The body's `inputs` is built from the TABLE's entry, never from the action.
  workflow_dispatch: Object.freeze({
    permission: 'actions',
    required: Object.freeze(['workflow', 'ref']),
    optional: Object.freeze(['inputs']),
    alone: true,
    closedInputs: WORKFLOW_DISPATCH_BY_REPO,
    requests: (a, repo) => {
      const inputs = dispatchInputsOnTheWire(workflowDispatchEntry(repo, a.workflow).inputs);
      return [{ verb: 'POST', path: `/repos/${repo}/actions/workflows/${enc(a.workflow)}/dispatches`, body: { ref: a.ref, ...(inputs ? { inputs } : {}) } }];
    },
  }),
  // The second row whose token carries `actions: write`, minted for a stroke carrying this op alone — see the header.
  // `run_id` is its one key. The five fences on the run and its pull (`RERUN_FAILED_FENCES`) are judged by the executor
  // on their own answers, read immediately before this POST, and the POST carries NO body: the platform's optional
  // debug-logging flag is never sent.
  run_rerun_failed: Object.freeze({
    permission: 'actions',
    required: Object.freeze(['run_id']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [{ verb: 'POST', path: `/repos/${repo}/actions/runs/${a.run_id}/rerun-failed-jobs`, rerunFailed: { runId: a.run_id } }],
  }),
  // The third row whose token carries `actions: write`, minted for a stroke carrying this op alone — see the header.
  // `pull` is its one key. The pull's fences and each run's are judged by `version-pr-runs.mjs` on their own answers,
  // at the seat and again at the executor, which fills the run slot once per fenced run; each POST carries NO body.
  version_pr_runs_approve: Object.freeze({
    permission: 'actions',
    required: Object.freeze(['pull']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [{ verb: 'POST', path: `/repos/${repo}/actions/runs/${VERSION_PR_RUNS_RUN_SLOT}/approve`, versionPrRuns: { pull: a.pull } }],
  }),
  // The five rows that write a security advisory — see the header. Each travels alone, and its token alone carries
  // `repository-advisories: write`, minted for that stroke only. The sender gate is unchanged, by the maintainer's
  // ruling (the body of issue 29160): 「所有车队账户都能发这个操作」 — so any fleet account with write on the target
  // can add itself to an advisory whose id it holds; an id exposes no content, but it is in the public run log.
  // The report: ONE POST of its body, which names no state, so never `published`. Its
  // prose reaches the runner through the event file and is printed nowhere; the row and the annotation name the id.
  advisory_report: Object.freeze({
    permission: 'repository-advisories',
    required: Object.freeze(['summary', 'description']),
    optional: Object.freeze(['severity', 'cwe_ids']),
    alone: true,
    requests: (a, repo) => [
      {
        verb: 'POST',
        path: `/repos/${repo}/security-advisories/reports`,
        body: { summary: a.summary, description: a.description, ...(a.severity !== undefined ? { severity: a.severity } : {}), ...(a.cwe_ids !== undefined ? { cwe_ids: [...a.cwe_ids] } : {}) },
        advisoryReport: true,
      },
    ],
  }),
  // The draft: ONE POST of its body to the collection, which creates an advisory in `draft` — the endpoint's default
  // and the only state it creates in, so the body names no state. Its prose rides the event file like a report's;
  // each package is one `vulnerabilities` entry naming the npm ecosystem and the name, with no version range, credit,
  // CVSS vector, CVE id or private fork. The row and the annotation name the id the platform gave it.
  advisory_create: Object.freeze({
    permission: 'repository-advisories',
    required: Object.freeze(['summary', 'description', 'packages']),
    optional: Object.freeze(['severity', 'cwe_ids']),
    alone: true,
    requests: (a, repo) => [
      {
        verb: 'POST',
        path: `/repos/${repo}/security-advisories`,
        body: {
          summary: a.summary,
          description: a.description,
          vulnerabilities: a.packages.map((name) => ({ package: { ecosystem: ADVISORY_CREATE_ECOSYSTEM, name } })),
          ...(a.severity !== undefined ? { severity: a.severity } : {}),
          ...(a.cwe_ids !== undefined ? { cwe_ids: [...a.cwe_ids] } : {}),
        },
        advisoryCreate: true,
      },
    ],
  }),
  // The collaborators: the id and the logins, no prose. The body `{ collaborating_users }` is the executor's — the
  // existing logins plus the missing ones, after its fences on the advisory's own GET — never the action's.
  advisory_collaborators_add: Object.freeze({
    permission: 'repository-advisories',
    required: Object.freeze(['ghsa_id', 'collaborators']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [{ verb: 'PATCH', path: `/repos/${repo}/security-advisories/${a.ghsa_id}`, advisoryCollaborators: { ghsaId: a.ghsa_id, add: [...a.collaborators] } }],
  }),
  // The versions: the id and closed entries — `package`, `vulnerable_version_range`, `patched_versions` — and no prose.
  // The body `{ vulnerabilities }` is the table's, from the action's entries alone: per entry the npm ecosystem, the name
  // and the two version strings, never a vulnerable function, a summary or a description. The executor sends it only
  // after its own GET reads a draft whose whole list the action may replace (the `versions` fence), and it lands only
  // when the answer lists exactly the entries sent.
  // `drop` names listed packages the list leaves out on purpose: it never reaches the body — the PATCH replaces the list
  // with the entries alone — and is the fence's and the read-back's, each name listed before and gone after.
  advisory_versions: Object.freeze({
    permission: 'repository-advisories',
    required: Object.freeze(['ghsa_id', 'versions']),
    optional: Object.freeze(['drop']),
    disjointPackages: Object.freeze(['drop', 'versions']),
    alone: true,
    requests: (a, repo) => [
      {
        verb: 'PATCH',
        path: `/repos/${repo}/security-advisories/${a.ghsa_id}`,
        body: { vulnerabilities: advisoryVersionsOnTheWire(a.versions) },
        advisoryVersions: { ghsaId: a.ghsa_id, versions: a.versions.map((v) => ({ ...v })), ...(a.drop ? { drop: [...a.drop] } : {}) },
      },
    ],
  }),
  // The state: accept a report or reopen a closed advisory (`draft`), close (`closed`) or publish (`published`), each
  // from the states `ADVISORY_TRANSITIONS` names and nothing else. The body `{ state }` is the executor's, sent only
  // after its own GET shows a transition the table allows — a publish only through the `versions` fence too — and a
  // landed publish is the one landing of this row the run annotates, naming the id: it is public once published.
  advisory_state: Object.freeze({
    permission: 'repository-advisories',
    required: Object.freeze(['ghsa_id', 'advisory_state']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [{ verb: 'PATCH', path: `/repos/${repo}/security-advisories/${a.ghsa_id}`, advisoryState: { ghsaId: a.ghsa_id, to: a.advisory_state } }],
  }),
  // The one row that READS an advisory — see the header. ONE GET, nothing written; the executor seals the answer to the
  // seat's one-time key and prints nothing of it, not even the id. It spends repository-advisories at READ alone and
  // travels alone. ⚖ The sender gate is `target-write`, the gate the five rows above keep (`ADVISORY_READ_SENDER_GATES`),
  // by the maintainer's ruling, verbatim: 「同意改成对仓库有写权限,立卡派发修复」 (the header says why). ⛔ The grant stays
  // `read`: a read refused under it is the maintainer's to rule on, never a raise to write.
  advisory_read: Object.freeze({
    permission: 'repository-advisories',
    grant: 'read',
    senderGate: 'target-write',
    required: Object.freeze(['ghsa_id', 'public_key']),
    // The page this stroke seals (header: "One page a stroke"), from 1; absent is page 1. The seat's door sets it.
    optional: Object.freeze(['page']),
    alone: true,
    requests: (a, repo) => [{ verb: 'GET', path: `/repos/${repo}/security-advisories/${a.ghsa_id}`, advisoryRead: { ghsaId: a.ghsa_id, publicKey: a.public_key, page: a.page ?? 1 } }],
  }),
  // The one row that LISTS advisories — see the header. The collection's GET for each of ADVISORY_LIST_STATES, walked
  // by the executor page by page on the platform's own cursor, nothing written; each advisory projected to
  // ADVISORY_LIST_FIELDS, the listing padded to the channel's full size and sealed to the seat's one-time key, and
  // nothing of it printed, not even a count. The caller names no state and no query: `public_key` alone. Its grant
  // and its gate are advisory_read's: `read`, alone, `target-write` — any other gate refused before the first GET.
  advisory_list: Object.freeze({
    permission: 'repository-advisories',
    grant: 'read',
    senderGate: 'target-write',
    required: Object.freeze(['public_key']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [{ verb: 'GET', path: `/repos/${repo}/security-advisories`, advisoryList: { publicKey: a.public_key } }],
  }),
  // The one row that LISTS Dependabot alerts — see the header and `dependabot.mjs`. The collection's GET for the open
  // alerts, walked by the executor page by page on the platform's own cursor, nothing written; each alert projected to
  // DEPENDABOT_LIST_FIELDS, the listing padded to the channel's full size and sealed to the seat's one-time key, and
  // nothing of it printed, not even a count. The caller names no state and no query: `public_key` alone. Its grant is
  // its own permission at READ — `vulnerability-alerts`, minted for its stroke alone — and its gate advisory_list's,
  // by the same ruling: `target-write`, any other gate refused before the first GET.
  dependabot_list: Object.freeze({
    permission: 'vulnerability-alerts',
    grant: 'read',
    senderGate: 'target-write',
    required: Object.freeze(['public_key']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [{ verb: 'GET', path: `/repos/${repo}/dependabot/alerts`, dependabotList: { publicKey: a.public_key } }],
  }),
  // The one row that APPENDS to an advisory — see the header. The id and the note SEALED to the relay's committed key,
  // and no plaintext: the executor opens it inside its own step, reads the advisory twice (the fences, then the
  // description just before the write), sends ONE PATCH `{ description }` — the text already there unchanged, then the
  // section — and lands only when a GET after it reads that description back byte for byte. repository-advisories
  // write, alone, the stroke's target-write gate — `advisory_state`'s grant and gate.
  advisory_note: Object.freeze({
    permission: 'repository-advisories',
    required: Object.freeze(['ghsa_id', 'sealed_note']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [{ verb: 'PATCH', path: `/repos/${repo}/security-advisories/${a.ghsa_id}`, advisoryNote: { ghsaId: a.ghsa_id, sealedNote: a.sealed_note } }],
  }),
  // The one row that REPLACES an advisory's text — see the header. The note's field, seal, key and gate: the id and the
  // new summary and/or description SEALED to the relay's committed key, and no plaintext. The executor opens it, reads
  // the advisory twice (the fences, then the text just before the write), sends ONE PATCH of the fields sealed and
  // nothing else, and lands only when a GET after it reads each of them back byte for byte. repository-advisories
  // write, alone, the stroke's target-write gate.
  advisory_rewrite: Object.freeze({
    permission: 'repository-advisories',
    required: Object.freeze(['ghsa_id', 'sealed_note']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [{ verb: 'PATCH', path: `/repos/${repo}/security-advisories/${a.ghsa_id}`, advisoryRewrite: { ghsaId: a.ghsa_id, sealedNote: a.sealed_note } }],
  }),
  // The one row that sets an advisory's severity — see the header. The id and one of GitHub's four severities, no prose,
  // so nothing is sealed. The body `{ severity }` is the table's, from the action alone; the executor sends it only after
  // its own GET reads an unpublished advisory carrying no CVSS vector (`ADVISORY_SEVERITY_FENCES`), and it lands only
  // when the answer stores the severity sent. repository-advisories write, alone, the stroke's target-write gate.
  advisory_severity: Object.freeze({
    permission: 'repository-advisories',
    required: Object.freeze(['ghsa_id', 'severity']),
    optional: Object.freeze([]),
    alone: true,
    requests: (a, repo) => [
      {
        verb: 'PATCH',
        path: `/repos/${repo}/security-advisories/${a.ghsa_id}`,
        body: { severity: a.severity },
        advisorySeverity: { ghsaId: a.ghsa_id, severity: a.severity },
      },
    ],
  }),
});

export const OP_NAMES = Object.freeze(Object.keys(OPS));

/** The page size a pull's file list is walked at (the front-of-queue fence) — GitHub's maximum for `/pulls/{n}/files`. */
export const GOVERNED_REVIEW_FILES_PAGE_SIZE = 100;
/** The most pages it walks: the endpoint lists at most 3,000 files, so a walk past this cap is a truncated SUBSET. */
export const GOVERNED_REVIEW_FILES_PAGE_CAP = 30;

/**
 * The families no row may ever reach — pinned by `validate.mjs --self-test`
 * over every path every op can spell. A future row that reaches one reds
 * there, which is what "refused by construction" means mechanically.
 */
export const REFUSED_PATH_FAMILIES = Object.freeze([
  /\/merge$/,
  /\/pulls\/[^/]+\/reviews/,
  // Every `/git/` path but ONE `refs/heads/` ref of `MAILBOX_BRANCH_SHAPE` — `mailbox_branch_delete`'s DELETE (header).
  new RegExp(`/git/(?!refs/heads/${MAILBOX_BRANCH_SHAPE.source.slice(1, -1)}$)`),
  /\/branches\//,
  /\/contents\//,
  // Every `actions/*` path but the dispatch call (`WORKFLOW_DISPATCH_PATH_SHAPE`), the failed-jobs
  // re-run (`RERUN_FAILED_PATH_SHAPE`) and the Version Packages runs approval
  // (`VERSION_PR_RUNS_APPROVE_PATH_SHAPE`), then the run, job, cache, artifact, secret / variable / runner
  // and workflow enable / disable endpoints `actions: write` would otherwise reach, each named — a
  // loosened catch-all still reds on them. The run family refuses every run path but exactly
  // `runs/{digits}/rerun-failed-jobs` and `runs/{digits}/approve` (or the approve row's run slot): the whole-run
  // `rerun`, cancel, delete, logs, attempts and `pending_deployments` stay refused.
  /\/actions\/(?!workflows\/[^/]+\/dispatches$|runs\/\d+\/rerun-failed-jobs$|runs\/(?:\d+|\{run_id\})\/approve$)/,
  /\/actions\/runs\/(?!\d+\/rerun-failed-jobs$|(?:\d+|\{run_id\})\/approve$)/,
  /\/actions\/jobs\//,
  /\/actions\/caches/,
  /\/actions\/artifacts/,
  /\/actions\/workflows\/[^/]+\/(enable|disable)$/,
  /\/actions\/(secrets|variables|permissions|runners|oidc)/,
  /\/releases/,
  // Every `security-advisories` path but exactly ONE advisory's (`ADVISORY_PATH_SHAPE`), the private-report endpoint
  // (`ADVISORY_REPORTS_PATH_SHAPE`), the bare collection (`ADVISORY_CREATE_PATH_SHAPE`, the create of a draft) and the
  // listing's own page of it (`ADVISORY_LIST_PAGE_PATH_SHAPE`: one listed state, the page size, at most one cursor):
  // anything after the collection but those two, any other query on it, an advisory's CVE request and its temporary
  // fork stay out of reach of any row. The GETs a row sends are `advisory_read`'s, of one advisory's path, and
  // `advisory_list`'s, of the collection's listing pages (the self-test pins the verbs).
  new RegExp(`/security-advisories(?!/(?:GHSA(-[0-9a-z]{4}){3}|reports)$|$|${ADVISORY_LIST_QUERY_SOURCE}$)`),
  // Every `dependabot` path but the alerts collection (`dependabot_list`'s spelled request) and its listing page
  // (`DEPENDABOT_LIST_PAGE_PATH_SHAPE`: the open state, the page size, at most one cursor): one alert's GET or PATCH,
  // any other query on the collection, the secrets and every other Dependabot endpoint stay out of reach of any row.
  new RegExp(`/dependabot(?!/alerts(?:${DEPENDABOT_LIST_QUERY_SOURCE})?$)`),
  /^\/orgs\//,
  /^\/admin\//,
  /\/collaborators\//,
  /\/keys/,
  /\/hooks/,
]);

/** The GraphQL mutations the table may name — anything else in a `graphql` descriptor is a bug this pins. */
export const ALLOWED_MUTATIONS = Object.freeze(['markPullRequestReadyForReview', 'convertPullRequestToDraft', 'enablePullRequestAutoMerge', 'disablePullRequestAutoMerge', 'enqueuePullRequest', 'dequeuePullRequest', 'transferIssue']);

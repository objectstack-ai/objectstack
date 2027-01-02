# ADR-0125: The human act that authorises a release is the environment approval, not a typed version string

**Status**: Accepted (2026-08-20) — accepted by the merge that landed it on `main` ([#10150](https://github.com/objectstack-ai/objectstack/pull/10150), commit `81d1fa11d`), which is itself the acceptance act for a governed surface (Prime Directive #14). Implementation shipped in the same PR: `.github/workflows/release.yml`. · **Amended** (2026-09-29, [#20613](https://github.com/objectstack-ai/objectstack/issues/20613) — accepted by the merge that lands it. **D1's premise did not hold**: "not on npm" stayed true from the version-PR merge until the publish *finished*, so every landing in between queued its own publish of its own head, and 17.5.0 shipped eight PRs past its version commit. The predicate is now "this push carries the version commit", the publish job builds that commit, and a push-lane prompt for a version already on npm is cancelled. The decision itself — merging the Version Packages PR decides, approving `release` authorises — is unchanged; see **"Amendment (2026-09-29, #20613): the push that carries the version commit, and only that commit"** at the end.) · **Amended** (2026-11-05, [#29466](https://github.com/objectstack-ai/objectstack/issues/29466) letter B, ruling record [`6663894403`](https://github.com/objectstack-ai/objectstack/issues/29466#issuecomment-6663894403); drafted on [#30590](https://github.com/objectstack-ai/objectstack/issues/30590), accepted by the merge that lands it — **a second publish path is admitted beside D1**: a dispatch-only, maintainer-approved `next` snapshot cut from `main`, proposed daily, held at `environment: release` exactly as the stable publish is, publishing under the `next` dist-tag alone, debuting no package, pushing no tag, cutting no Release, never touching the Version Packages PR and ⛔ never moving `latest`. The stable release is unchanged, and D1 now reads "the version commit is the only **stable** publish". See **"Amendment (2026-11-05, #29466): a maintainer-approved `next` snapshot lane beside D1"** at the end.) · **Amended** (2026-11-06, [#30832](https://github.com/objectstack-ai/objectstack/issues/30832), the [#29466](https://github.com/objectstack-ai/objectstack/issues/29466) follow-up, ruling record [`6677910954`](https://github.com/objectstack-ai/objectstack/issues/29466#issuecomment-6677910954); drafted on [#30832](https://github.com/objectstack-ai/objectstack/issues/30832), accepted by the merge that lands it — **the daily proposal is a `schedule` trigger**: once a day a scheduled run starts the snapshot lane's preflight, exactly the dispatch preflight, and on a pass the snapshot job waits at `environment: release` for the maintainer's approval as before; a run nobody approves is the system working and the next day's run supersedes it; the stable prompt sweep is untouched. The one sentence of the 2026-11-05 amendment that forbade a `schedule` start is replaced — it now reads "no `schedule` can publish" — everything else in it stands, and option B — a daily publish with no approval — was not chosen. The five landing details the maintainer confirmed on 2026-11-06 11:32Z are stated in the same amendment: the hour, the supersede, the five quiet skips on the schedule (nothing queued, no card, a green run), the one card for an unexpected refusal or a publish failure after the approval, and the text. See **"Amendment (2026-11-06, #30832): the daily proposal is a scheduled start of the snapshot preflight"** at the end.) · **Amended** (2026-12-28, [#46417](https://github.com/objectstack-ai/objectstack/issues/46417); accepted by the merge that lands it — **the daily `next` snapshot may publish with no approval**, through an environment of its own that `main` alone may use, once an administrator has set it up and turned its switch on; until then, and whenever the switch is off, every snapshot waits at `release` as before. This is option B of 2026-11-06, which was not chosen then. ⛔ The stable release is unchanged: every one waits for the approval. See **"Amendment (2026-12-28, #46417): the daily `next` snapshot publishes through an environment of its own"** at the end.) · **Amended** (2026-12-28, [#46435](https://github.com/objectstack-ai/objectstack/issues/46435); accepted by the merge that lands it — **a snapshot is versioned `X.Y.Z-next.YYYYMMDD.N` and the daily run starts at 13:17 UTC**. Nothing about who publishes, or what is checked first, changes. See **"Amendment (2026-12-28, #46435): the snapshot's version and hour"** at the end.) · **Amended** (2026-12-28, [#46481](https://github.com/objectstack-ai/objectstack/issues/46481); accepted by the merge that lands it — **the automatic `next` publishes with GitHub's identity of its job, npm's trusted publishing, and no npm token**. When it publishes, and the stable release with its token, do not change. See **"Amendment (2026-12-28, #46481): the automatic `next` publishes with no npm token"** at the end.) · **Amended** (2027-01-02, [#48232](https://github.com/objectstack-ai/objectstack/issues/48232); accepted by the merge that lands it — **the stable release and an approved `next` snapshot publish with GitHub's identity of the job, and no workflow reads an npm token**. ⛔ The stable release keeps its approval. A package's first version is published by a person, by hand. [#46514](https://github.com/objectstack-ai/objectstack/issues/46514) implements it and lands later; until then both publish with the token. See **"Amendment (2027-01-02, #48232): the stable release and the approved `next` publish with no npm token"** at the end.) · **Amended** (2027-01-02, [#47890](https://github.com/objectstack-ai/objectstack/issues/47890); accepted by the merge that lands it — **the daily snapshot skips quietly on seven expected refusals, not five**: the two new ones are a snapshot that is running, and a candidate from before the stable release that `next` names, or that `latest` names where `next` is below it. Who publishes does not change, and no check is removed. [#47023](https://github.com/objectstack-ai/objectstack/issues/47023) implements it and lands later, the comparison with `latest` apart, which [#46514](https://github.com/objectstack-ai/objectstack/issues/46514) builds. See **"Amendment (2027-01-02, #47890): two more quiet skips of the daily snapshot"** at the end.)
**Deciders**: ObjectStack Protocol Architects (maintainer ruling, 2026-08-20, on the back of the [#10146](https://github.com/objectstack-ai/objectstack/issues/10146) release failure)
**Builds on**: the 2026-08-07 maintainer ruling recorded in **AGENTS.md Prime Directive #15** (「版本发布必须是人工的」) and its implementation in [#6170](https://github.com/objectstack-ai/objectstack/issues/6170) (the two-lane split of `release.yml`)
**Supersedes**: nothing. It **re-implements** Prime Directive #15's requirement; the requirement itself is untouched and is quoted again below so no later reader has to reconstruct it.
**Consumers**: `.github/workflows/release.yml`, `AGENTS.md` (Prime Directive #15), every seat that reads either

---

## TL;DR

The 2026-08-07 ruling stands, verbatim and undiluted:

> **刚才我也没提出要求,是哪个ai自己替我发了 rc.4,版本发布必须是人工的。这个要写入规范。**

What changes is **which human act carries it**.

| | Before | After |
|:--|:--|:--|
| What starts the release | maintainer opens Actions → Run workflow | merging the **Version Packages** PR |
| The human confirmation | maintainer **types the exact version**; a mismatch against `packages/cli/package.json` fails the run | maintainer **approves the `release` environment deployment**; nothing runs until they do |
| What the machine may do unattended | nothing | queue a deployment and wait |
| Where the barrier lives | the `workflow_dispatch` **event**, which no push can synthesise | the environment's **required reviewers**, a repo-Settings fact |

That last row is the whole risk of this record, and it is why the next section exists.

## Context

### The typed version was carrying two jobs, and only one of them well

Typing `17.1.0` into the dispatch form did two things:

1. **Proved a human was there.** This was its point, and it worked.
2. **Cross-checked the intent.** The guard refused to run when the typed string did not equal `packages/cli/package.json` at the selected ref.

Job 2 sounds valuable and is nearly vacuous: the only version the lane can publish is the one the checked-out tree declares, because `changeset publish` publishes what `package.json` says. Typing a *different* version never publishes that version — it aborts the run. So the cross-check catches exactly one class of mistake: a maintainer who believes main carries a version it does not. Real, but narrow — and it is fully covered by *showing* them the version instead of asking them to recite it.

Job 1 is the load-bearing one, and typing is not what made it work. **The `workflow_dispatch` event** is what made it work: no push, no merge-queue landing, no bot token, no schedule can synthesise it.

### Why the maintainer asked for this

Verbatim, 2026-08-20:

> **release workflow 我觉得,合并 changeset 后,发版本前只需要有人工批准就可以,没必要现在这样一定需要我去手工输入版本号。**

The observation behind it: by the time the **Version Packages** PR is merged, the decision to release has *already been taken by a human* — that merge is not bookkeeping, it is the act of saying "ship this set of changesets at this version." Prime Directive #15 already reserved that merge to the maintainer for exactly this reason. Asking the same person to then go find the version number and retype it is a second confirmation of a decision they already made, and it is the step that made a release feel like a chore.

### What the version number is *not*

Worth stating because #10146 turned on it: the version in the failing run's log was **17.5.0**, which is `@object-ui/console@17.5.0` — the vendored objectui build. This repo was publishing **17.1.0**. A maintainer retyping a version read off a release log had a live chance of typing the wrong one and stopping their own release. The approval screen naming the version, computed from the object database at `github.sha`, removes that failure mode rather than relying on care.

## Decision

### D1 — The release is triggered by the push that lands the Version Packages PR, not by a dispatch

`release.yml`'s publish job runs on `push: branches: [main]`, gated on a single predicate computed by the existing `release-integrity` audit: **main's `@objectstack/cli` version is not on npm**. That is true only just after a version PR merges, and false on all ~18 other daily landings, so no ordinary merge queues a deployment.

The predicate is computed the hardened way #6170 established and this record does not relax: the version is read from the **object database at `github.sha`**, never off disk, with the tripwire that fails the run if the checked-out workspace disagrees. That tripwire is the assertion the 2026-08-03 `recover-publish` step lacked when it shipped rc.3 off a re-versioned tree.

> **⚠️ Amended 2026-09-29 ([#20613](https://github.com/objectstack-ai/objectstack/issues/20613)).** "True only just after a version PR merges, and false on all ~18 other daily landings" was wrong: the predicate stays true until the publish finishes, so every landing in that window queued a publish of its own `github.sha`. The predicate and the commit the publish job builds are replaced by D1′ and D1″ in the amendment at the end; the text above is kept as the record of what was decided.

> **⚠️ Amended 2026-11-05 ([#29466](https://github.com/objectstack-ai/objectstack/issues/29466), ruling record `6663894403`).** The version commit is now the only **stable** publish — the only path that writes `latest`. A second, dispatch-only publish path is admitted beside this decision: a `next` snapshot cut from `main`, held at the same `release` environment, publishing under the `next` dist-tag alone and debuting no package. It never consults or alters this decision's predicate, and a snapshot dispatch runs none of this lane's publishing jobs. The text above is unchanged; see **"Amendment (2026-11-05, #29466): a maintainer-approved `next` snapshot lane beside D1"** at the end.

> **⚠️ Amended 2026-11-06 ([#30832](https://github.com/objectstack-ai/objectstack/issues/30832), ruling record `6677910954`).** "Dispatch-only" in the callout above is no longer the whole of it: the snapshot lane's preflight is also started once a day by a `schedule` trigger, and the snapshot behind it still waits for the `release` approval. This decision is unchanged — the version commit is still the only stable publish, and no scheduled run reaches this lane's publish job. See **"Amendment (2026-11-06, #30832): the daily proposal is a scheduled start of the snapshot preflight"** at the end.

> **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** One more path writes `latest`: a package's first version, which a person publishes by hand. The version commit stays the only stable publish of a release. See the amendment for #48232 at the end, which #46514 implements.

### D2 — The human act is approving the `release` environment; the approval screen names the version

`environment: release` gates the publish job. GitHub holds the **entire job** — no checkout, no build, no `changeset publish` — until a required reviewer approves. The job's `name:` is computed from the audited version, so the approval screen reads

> Publish **17.1.0** to npm (awaiting approval)

and the reviewer confirms a version they are *shown*, computed from the commit, rather than one they recall.

### D3 — ⛔ This decision is void if the `release` environment has no required reviewers

An environment with no protection rules **passes automatically and silently**, and a run that passes it looks identical in the log to one a human approved. Under D1+D2 that is not a degraded gate, it is **no gate at all**: the push lane would publish end to end with nobody deciding — which is precisely the rc.3 / rc.4 incident (69 packages, tags, GitHub Releases, runtime image; twice in one week, no human anywhere in the trigger chain).

The maintainer confirmed on 2026-08-20 that `Settings → Environments → release → Required reviewers` is configured. **This record is conditional on that remaining true.** If the reviewers are ever removed, D1 must be reverted to a `workflow_dispatch` trigger in the same change — not left running.

⚠️ This is a repo-Settings fact and **no file in this repository can assert it**. `release.yml` cannot check it; CI cannot check it; this ADR cannot check it. It is verified by a human opening the settings page, and that is the only way it is ever verified. A future reader who needs to know whether the gate is real must go look — not grep.

### D4 — `workflow_dispatch` survives as the repair lane, with no version input

Kept for the case D1's predicate cannot see: a publish that died partway, having shipped `@objectstack/cli` but not every package in the fixed group. There the canary is on npm, D1's predicate is false, and the push lane will not re-run. Dispatch takes no `version` — it audits the same way the push lane does — plus one boolean `force`, dispatch-only by construction, that bypasses the pending-check for exactly that repair. The environment approval applies to the dispatch lane identically, so `force` widens what may be *attempted*, never what may be published unattended.

> **⚠️ Amended 2026-11-05 ([#29466](https://github.com/objectstack-ai/objectstack/issues/29466), ruling record `6663894403`).** `workflow_dispatch` now carries two human acts: the repair lane this decision describes, unchanged — `force` keeps its one meaning and never reaches a snapshot — and the `next` snapshot lane, which runs on no other dispatch and runs none of this lane's publishing jobs. The text above is unchanged; see the amendment at the end.

> **⚠️ Amended 2026-11-06 ([#30832](https://github.com/objectstack-ai/objectstack/issues/30832), ruling record `6677910954`).** The snapshot lane now has a second start beside the dispatch — a daily `schedule`, which starts its preflight alone and reaches none of this decision's lanes: a scheduled run never starts the repair lane, and `force` still never reaches a snapshot. The text above is unchanged; see the 2026-11-06 amendment at the end.

### D5 — Per-job concurrency, so a waiting approval cannot starve the bookkeeping lane

The workflow-level concurrency group is removed and replaced with per-job groups.

Why it must change: a job waiting on an approval keeps its run **in progress**. Under one workflow-level group, every later push run queues behind it as *pending*, and GitHub keeps at most **one** pending run per group — so a maintainer who takes an hour to approve would have the intervening main pushes evict each other, and the Version Packages PR would stop being regenerated for the duration. The old group was keyed on `github.event_name`, which separated the lanes only while the lanes *were* different events. D1 makes them the same event, so the key stops separating anything.

Per-job groups restore the property the old comment was protecting — "the two lanes can never displace each other" — now that the event name no longer carries it.

> **⚠️ Amended 2026-09-29 ([#20613](https://github.com/objectstack-ai/objectstack/issues/20613)).** The same eviction applies to the publish job's own group, and D5 did not consider it: the job holding the group waits at the environment while holding it, and every later publish job pends behind it, evicting the one before. See the amendment at the end.

> **⚠️ Amended 2026-11-06 ([#30832](https://github.com/objectstack-ai/objectstack/issues/30832), ruling record `6677910954`).** The same holding now meets a daily newcomer in the snapshot lane's own group: a scheduled proposal nobody approved holds that group when the next day's arrives. The ruling's answer is that the next day's run supersedes it, which the lane reads narrowly — only an older **scheduled** proposal still waiting at the environment is cancelled, never a job that has started, never a dispatch, never a stable prompt. The stable publish group, `stale-prompts` and the text above are unchanged; see the 2026-11-06 amendment at the end.

### D6 — What an AI seat may still not do is unchanged, and one item is added

Prime Directive #15's prohibitions stand as written. This record adds the new act to the list: ⛔ **approving the `release` environment deployment**. It is now the release act, and it is reserved exactly as `workflow_dispatch` was.

Note the shape of what D1 does to the existing prohibition on merging the Version Packages PR: that merge is no longer *adjacent* to the release, it **is** the release trigger. The prohibition does not change, but its cost of violation rises from "a version number moved on main" to "a deployment is queued in the maintainer's name." It is now the single most load-bearing line in #15.

> **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** Three more acts are reserved for a person: registering a package at npm so that a job of `release.yml` may publish it, publishing a package's first version, and removing the stored npm token. The amendment of 2026-12-28 for #46481 reserved the first for `npm-next`; it holds for `release` too. See **"Amendment (2027-01-02, #48232): the stable release and the approved `next` publish with no npm token"** at the end.

## Consequences

**Good.** The release becomes: merge the Version Packages PR, then click Approve on a screen that tells you what you are approving. Two acts, both already the maintainer's, neither requiring a value to be recalled or transcribed. The approval is recorded in the run's deployment history with an actor and a timestamp — a stronger audit trail than a typed string, which records only that *something* typed it.

**Bad, and accepted.** The barrier moves from a property of the *event* (unforgeable by construction — a push cannot become a dispatch) to a property of *repo settings* (true today, unverifiable from here, removable by anyone with admin). Prime Directive #15 already made this observation about the previous design's environment gate and concluded "the YAML stops the machine; this directive is the part that stops you." After this record the YAML stops less, so the directive carries more. D3 is the mitigation and it is a procedural one.

**Neutral.** A dispatched release and a merge-triggered one now converge on one predicate and one guard, so there is one code path to reason about rather than two.

## Alternatives considered

**Keep `workflow_dispatch`, drop only the `version` input.** Strictly safer — the unforgeable-event property survives intact — and it removes the typing the maintainer objected to. Rejected because it keeps the second confirmation the maintainer identified as redundant: they have already said "ship it" by merging the version PR, and this would still make them go and click Run workflow to say it again.

**Publish automatically on the version-PR merge, no approval.** Rejected without discussion: it is the rc.3 / rc.4 incident by design rather than by accident, and it contradicts the 2026-08-07 ruling rather than re-implementing it.

**Split the build out of the gated job so the approval comes last.** Would let CI build while the maintainer decides, cutting the wall-clock after approval. Rejected for now: it puts a full release build *before* the human act, which is the shape that trained everyone to treat a running release job as normal. Approval-first means nothing at all moves until a human moves it, and ~10 minutes of build after the click is a price worth paying for that.

## Amendment (2026-09-29, #20613): the push that carries the version commit, and only that commit

**Status of this amendment**: proposed in the PR that implements it, [#20613](https://github.com/objectstack-ai/objectstack/issues/20613); accepted by the merge that lands it, which is the acceptance act for a governed surface (Prime Directive #14). **Change**: D1's predicate, and the commit the publish job builds. D2's approval act, D3's condition, D4's repair lane and D6's prohibitions stand as written. This is a correction of the record, not a reversal: the decision — merging the Version Packages PR decides, approving `release` authorises — is unchanged. What was false is the premise that made D1's predicate implement it.

### What was wrong

D1 said "main's `@objectstack/cli` version is not on npm" is "true only just after a version PR merges, and false on all ~18 other daily landings". It is true from the version-PR merge until the publish **finishes**: through the approval wait and the ~30-minute publish after it. Every landing in that window ran `release-integrity`, found the version absent, and queued its own `Publish <version> to npm` job, and every one of those jobs checked out `github.sha` of **its own** push.

Measured on the 17.5.0 release (2026-09-29, times UTC, read from the Actions API):

| Release run | pushed head | its publish job |
|:--|:--|:--|
| 36533007563 | `3a89d459` — a merge-queue batch carrying the version commit `8c87d26a` and four PRs | queued 06:48:38, evicted 06:52:43 |
| 36533376091 | `7001918e` | queued 06:52:42, evicted 06:58:41 |
| 36533921490 | `c96beb27` | queued 06:58:40, evicted 07:12:45 |
| 36535264066 | `ba4648da` | queued 07:12:44, evicted 07:21:13 |
| 36536081716 | `0f6dcac5` | queued 07:21:13, approved and started 07:40:26 — **shipped 17.5.0** |

`git log --first-parent 8c87d26a..0f6dcac5` lists eight PRs, one of them `feat(spec)!`. They ship inside 17.5.0 while their changesets stay unconsumed in `.changeset/`, so the 17.5.0 CHANGELOG omits them and the next version will announce them as new. The Version Packages PR decided one tree and the approval shipped another. D2's "the reviewer confirms a version they are *shown*" could not catch it: the version on the screen was right, the tree behind it was not.

### The concurrency mechanics, measured rather than assumed

D5 reasoned about eviction for the bookkeeping lane. The publish job's own group, `release-publish-<ref>`, behaves like this on the runs above:

- the job that takes the group then waits at the `release` environment **while holding it**;
- every later publish job pends behind it, and each new one evicts the pending one before it — at the second it is created.

Two consequences. While every landing queued a publish, the prompt moved under the maintainer, and whichever job was pending last is the one that shipped. And a prompt left waiting after its version shipped **holds the group and hides the next real prompt**: the 17.4.0 prompt of run 34308599522 waited from 2026-09-09 to 2026-09-29, was the only visible prompt while 17.5.0's jobs pended behind it, and was approved by mistake in place of 17.5.0 (it was cancelled during Build at 07:39:36 and published nothing; 36536081716 then took the group and was approved at 07:40:26). 17.5.0 left another of the same shape: run 36539819278's `Publish 17.5.0` job took the group at 08:11:15 and began waiting, after `@objectstack/cli@17.5.0` had reached npm at 07:58:57.

### What changes

**D1′ — the predicate.** The *version commit* is the newest commit on main's first-parent chain at which `packages/cli/package.json`'s version differs from its first parent's: the landing that brought main to the version it carries. On a push, a publish is pending exactly when **this push carries the version commit** — it is not an ancestor of `github.event.before` — **and** that version is absent from npm. A later landing carries no version commit, so it queues nothing and evicts nothing. A push whose range cannot be read (a branch creation, a force-push) queues nothing and says why; the repair dispatch covers it. The repair dispatch (D4) keeps "absent from npm" alone, because it is one human act and not one per landing.

**D1″ — the commit that is built.** The publish job checks out the version commit, never `github.sha`. Its guard asserts that the checkout is the selected commit, that the commit is on `main` as fetched after the approval, and that its parent carries a different version; the #6170 tripwire (object database against workspace) now runs against the version commit. The tags `changeset publish` creates therefore point at it.

**D2, re-grounded.** The approval screen still names the version. What the approval *does* is now the thing D2 promised: it publishes the tree the Version Packages PR decided — the version commit — and nothing that landed after it, however long the approval takes.

**D5, extended to the publish group.** With one publish job per version the group holds one job and nothing evicts it. A **push-lane** prompt still waiting for a version that is already on npm is **cancelled** by a push-lane job holding `actions: write` — never by `cancel-in-progress`, and never a job that has started: GitHub holds the whole job at the environment, so a waiting job has run no step. Dispatch runs are never cancelled: a dispatch is a human's own act, and the D4 `force` repair waits, by design, for a version whose CLI is already on npm. Rejecting instead was considered and is not available to a workflow: the pending-deployment review answers only a required reviewer of the environment, which the workflow token is not and must not become. As a second line, a prompt approved after its version shipped refuses in its own guard and publishes nothing.

### What does not change

- Merging the Version Packages PR is the decision to release, and approving `release` is the authorisation (D2). Nothing in this amendment approves anything, and D6 stands.
- D3: this record is void if the `release` environment has no required reviewers.
- D4: the repair lane and its `force` input.
- Not decided here: what to do about 17.5.0 as published — annotating its notes, or a follow-up release that consumes the eight changesets. That is the maintainer's call.

### Implementation

`.github/workflows/release.yml` — `release-integrity` names the `version-commit` and computes the amended `publish-pending`; `publish` checks out the version commit and guards it; the new `stale-prompts` job cancels stale push-lane prompts — and `scripts/release-pending-publish.mjs`, which holds all three decisions. Its `--self-test`, run by `lint.yml`, builds throwaway repositories for a version commit followed by two landings, a merge-queue batch, a published version, a dependency-only edit of the CLI manifest, a non-linear landing, a force-push and a shallow clone, and asserts the selected sha. Replayed against main's real 2026-09-29 pushes with npm answering "absent", it selects `8c87d26a` on the batch push `3a89d459` and queues nothing on the five pushes after it.

### Known edges, stated

- The version push's own audit can still be evicted while pending in `release-integrity`'s group — the residual race `release.yml` documents. The next landing no longer re-queues the publish by accident (that accident was the defect); the repair dispatch does, on the same version commit, and every later push's audit says in a notice that main's version is unpublished and was not queued there.
- From the checkout on, the publish job's steps are the workflow file at `github.sha` while the scripts they run are the version commit's. On the version push they are the same commit or one merge-queue batch apart; a repair dispatch can put them further apart.

## Amendment (2026-11-05, #29466): a maintainer-approved `next` snapshot lane beside D1

**Status of this amendment**: ruled on [#29466](https://github.com/objectstack-ai/objectstack/issues/29466), letter B — maintainer 「29029  29425 29918 30461 29466 同意」 (2026-11-05T16:47:09Z), recorded as ruling record [`6663894403`](https://github.com/objectstack-ai/objectstack/issues/29466#issuecomment-6663894403); drafted on [#30590](https://github.com/objectstack-ai/objectstack/issues/30590), the first of the two Tier H PRs the ruling names; accepted by the merge that lands it, which is the acceptance act for a governed surface (Prime Directive #14). **Change**: a second publish path is admitted beside D1 — a `next` snapshot cut from `main`. **Not changed**: D1 as amended on 2026-09-29, D2's approval act, D3's condition, D4's repair lane, D5's groups and D6's prohibitions all stand as written, and so does the 2026-09-29 amendment. This is an addition to the record, not a reversal and not a correction: nothing the stable release does, and nothing it may not do, moves. The ruling's lines are binding and are not re-argued here; the workflow that implements the lane is the second PR, [#30591](https://github.com/objectstack-ai/objectstack/issues/30591), and this record states what that lane must satisfy without writing its text.

### Why

The stable release is QA-gated and, under D1, carries whatever the Version Packages PR had accumulated when the maintainer merged it. Measured on the ruling card: about 1,700 PRs merge a week; 18.3.0 published 2026-11-03T15:16Z, seven days after 18.2.0 (2026-10-27T06:20Z); 214 changesets were pending on `main` at `b17dbcf2` when the ruling was written. An app repository whose fix has landed on `main` waits for the next sweep to install it. The ruling weighed three options and took B. **A** — a fixed stable cadence, with the QA checklist run continuously on `main` — was not taken: it trades the delta's size for a cadence and still chooses between speed and the full sweep. **C** — keep today's process — was not taken: the delta keeps growing with the merge rate. B keeps the stable channel exactly as it is and adds an installable pre-release channel beside it.

The maintainer's three questions were answered before the letter, and the answers are part of what binds: every publish stays the maintainer's own act (Prime Directive #15), each snapshot included; the stable channel is unchanged and the `next` channel is added on top; and today's `release.yml` does not support it — its only publish paths are the version-commit push and the repair dispatch, and D1 publishes the version commit only. That last answer is why this amendment exists: until the record admits a second publish path, the lane cannot be built.

Precedent for the channel, none for the mechanism: the `next` dist-tag carried 18.0.0-next.0 through next.5 under Changesets pre mode, exited by #24528; this repository has never published a snapshot. The registry, read again at 2026-11-05T22:53Z while this amendment was drafted: `next` resolves to 18.2.0 — a stable version, which the stable lane's post-publish dist-tag step leaves alone by its own rule — while `latest` is 18.3.0.

### What the ruling binds

Each line below is one bound line of ruling record `6663894403`, restated as the sentence this record now carries.

1. **The stable release is unchanged.** The QA sweep, the Version Packages PR, the maintainer's approval at `environment: release` and the publish to the `latest` dist-tag are exactly what D1 (as amended), D2 and D3 describe. Nothing in this amendment touches that path.
2. **A second publish path is added: a `next` snapshot of `main`, maintainer-approved, proposed daily, dispatch-only.** The lane runs on `workflow_dispatch` alone — a human act, since Prime Directive #15 reserves dispatching `release.yml` from every seat, the fleet-write relay's refresh stroke excepted — and publishes only after the maintainer approves its `release` deployment. "Proposed daily" is a cadence of proposals to the maintainer, not a trigger: no `schedule` and no `push` can start it.

   > **⚠️ Amended 2026-11-06 ([#30832](https://github.com/objectstack-ai/objectstack/issues/30832), ruling record `6677910954`).** The last sentence is replaced: the daily proposal **is** a `schedule` trigger of the lane's preflight, which may queue the prompt at `environment: release`, and "no `schedule` and no `push` can start it" now reads "no `schedule` can publish; `push` cannot start it". "Dispatch-only" reads "by dispatch or by the daily schedule, exclusive on both". The approval is still the only publish act. The text above is kept as the record of what was decided on 2026-11-05; see **"Amendment (2026-11-06, #30832): the daily proposal is a scheduled start of the snapshot preflight"** at the end.

3. **It requires the full battery green at that commit.** The commit a snapshot is cut from is one the full battery has itself passed on — the head commit of the newest green full-battery run on `main`, not a later landing the battery has not seen. A snapshot of any other commit is refused before any deployment is queued, so no approval prompt ever appears for a tree the battery has not passed.
4. **It versions in the workspace only and publishes under `next`.** The lane runs `changeset version --snapshot next` against its checkout and never commits what that writes, then `changeset publish --tag next --no-git-tag`. The snapshot version exists on npm and nowhere in git.
5. **It is held at `environment: release`, like the stable publish.** GitHub holds the whole snapshot job until a required reviewer approves, so every snapshot stays the maintainer's own act (AGENTS.md Prime Directive #15). D2 and D3 apply to it unchanged.

   > **⚠️ Amended 2026-12-28 ([#46417](https://github.com/objectstack-ai/objectstack/issues/46417)).** Outside the automatic mode. A scheduled run with the switch on is held at no approval; it runs in `npm-next`. See the 2026-12-28 amendment at the end.

6. **It pushes no tag, creates no GitHub Release, never touches the Version Packages PR, and ⛔ never moves `latest`.** The stable lane's post-publish acts — the atomic tag push, the GitHub Releases, the ADR-0087 D4 asset, the dist-tag move up to `latest` — belong to a stable publish and do not run for a snapshot. And a package's **first** publish takes `latest` whatever dist-tag the client sends — the registry's rule, and the one changesets' own pre mode is built on — so a snapshot never debuts a package: a member of the fixed group with no version on npm is refused before any deployment is queued, and the stable lane debuts it (the requirement below).

   > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** "The stable lane debuts it" is replaced. The holder of the npm account publishes a package's first version by hand, and no lane debuts one. A snapshot still debuts none. See the amendment for #48232 at the end, which #46514 implements.

7. **App repositories pin `next` when they need a fix now.** `latest` users see no change; a consumer that wants a fix the day it lands opts into the snapshot channel by pinning it. Between a stable release and the snapshot that follows it, `next` resolves to the stable version: at each stable publish the stable lane's dist-tag step moves `next` up to the new stable, because a snapshot version is a pre-release below every stable — intended since #25581, and consistent with "never moves `latest`".

   > **⚠️ Amended 2026-12-28 ([#46435](https://github.com/objectstack-ai/objectstack/issues/46435)).** "A snapshot version is a pre-release below every stable" no longer holds: it is below the stable version it leads up to. The dist-tag step moves `next` up when that version ships, and leaves a snapshot of a later version where it is. See the second 2026-12-28 amendment at the end.

   > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** Once the stable release publishes with no token, the step moves `next` only where the registration for `release` allows dist-tags, or when the holder of the npm account runs the script. Otherwise `next` stays where it is, which can be below the new stable version, until a later snapshot is published. See the amendment for #48232 at the end, which #46514 implements.

8. **A trial of two weeks, then the director reports usage on #29466.** Where the trial starts is this record's reading, not the ruling's: at the first snapshot the lane publishes, as the seat's note on #29466 (comment 6664069140) sets the card's restart condition. The report is the director's, on the ruling card.

### How D1 to D6 read with it

- **D1 (as amended 2026-09-29) — the version commit is the only *stable* publish.** D1′ and D1″ are untouched: the push that carries the version commit is the one push that queues a stable publish, the publish job builds that commit, and a later landing queues nothing. What changes is one word in how D1 is read. Before this amendment the version commit was the only publish; now it is the only **stable** publish — the only path that writes `latest`. The snapshot lane publishes no stable version, never consults D1′'s `publish-pending`, never alters it, and cannot queue D1's publish job — the exclusivity requirement below is what makes that last clause hold. It is a second publish path under its own dist-tag, not a second trigger of the first.

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** One more path writes `latest`: a package's first version, which a person publishes by hand. The version commit stays the only stable publish of a release. See the amendment for #48232 at the end, which #46514 implements.

- **D2 and D3 — the environment gate.** D2's approval act gates the snapshot job identically: `environment: release` holds the entire job — no checkout, no build, no `changeset version`, no `changeset publish` — until a required reviewer approves, and the approval screen names what is being approved — a `next` snapshot, and the `main` commit it is cut from — so the maintainer confirms a thing they are shown rather than one they recall. D3's condition covers the lane: if the `release` environment ever has no required reviewers, the snapshot lane is as void as the push lane — the dispatch is one human act, and without the approval nobody has authorised the publish (D2). What then becomes of a dispatch-only lane is this record's reading, not the ruling's: it is removed in the same change that reverts D1 to a dispatch trigger, because the `workflow_dispatch` event alone is no longer the barrier it was before the fleet-write relay's refresh stroke could dispatch `release.yml` (Prime Directive #15), so the event cannot stand in for the approval.
- **D4 — dispatch survives as the repair lane.** D4 stands, `force` included. The snapshot is a second use of the `workflow_dispatch` event, not a change to the repair: a dispatch that does not ask for a snapshot runs exactly as today, and a dispatch that asks for one runs none of the stable lane's jobs (the exclusivity requirement below); `force` keeps its one meaning — finish a partially published *stable* version — and never reaches the snapshot lane; the snapshot lane never reads `force`. Both are human acts on one event, and both wait at the same environment.
- **D5 — per-job concurrency.** D5's property — the lanes never displace each other — now has a third lane to hold for. A snapshot job waiting at the environment holds its group while it waits, and the eviction the 2026-09-29 amendment measured applies to it: a waiting snapshot neither displaces a stable publish nor is displaced by one. The group spelling is the lane's; the property is this record's.
- **D6 — what an AI seat may still not do.** D6 stands and gains nothing, because both acts the lane adds are already on its list and on Prime Directive #15's: dispatching `release.yml` in any lane but the relay's refresh stroke, and approving a `release` environment deployment. A snapshot's approval is that act under another dist-tag.

### What the lane must satisfy — requirements on #30591, not workflow text

The ruling fixes what the lane does; the workflow that does it is [#30591](https://github.com/objectstack-ai/objectstack/issues/30591)'s, and this record does not write it. What #30591 owes this record:

- **The guard, and the debut rule.** Any publish from the snapshot lane that would carry a dist-tag other than `next` fails the job before anything reaches the registry. And the lane never debuts a package: a member of the fixed group with no version on npm is refused before any deployment is queued, because a package's first publish takes `latest` whatever tag the client sends, and the guard cannot see it — that publish *does* carry `next`. The stable lane debuts packages. With both, bound line 6's ⛔ is executable: `latest` is written by the stable lane and by nothing else. The case is live, not hypothetical: `@objectstack/service-push` is in the fixed group at 18.2.0 in the tree and has never been published, so the first snapshot cut from today's `main` would be its first publish.

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** "The stable lane debuts packages" is replaced: the holder of the npm account publishes a package's first version by hand. That publish takes `latest` too, so `latest` is written by the stable lane and by a first publish by hand, and still by no snapshot. See the amendment for #48232 at the end, which #46514 implements.

- **Dispatch-only, and exclusive.** The snapshot's publish job is reachable from `workflow_dispatch` alone — never from `push`, which is D1's event, and never from `schedule`, which `release.yml` already refuses as a publishing trigger because a scheduled run is queued rather than guaranteed and is disabled by inactivity. A dispatch that does not ask for a snapshot behaves exactly as today. A dispatch that asks for one runs none of the stable lane's publishing jobs — `release-integrity`, the stable `full-battery` gate and `publish` read the snapshot input exactly as they read `refresh_version_pr` today, strictly subtractive — and the snapshot job runs on no other dispatch. The hazard this closes: today every non-refresh dispatch runs the stable audit and, while `main`'s version is absent from npm, queues a stable publish prompt; a snapshot dispatched between a Version Packages merge and its approval would queue a second such prompt in the publish group, which `stale-prompts` never cancels (a dispatch is a human's act), so after the push-lane prompt ships it would hold the group and hide the next real prompt — the 17.4.0 shape the 2026-09-29 amendment measured, this time beyond the sweep's reach.

  > **⚠️ Amended 2026-11-06 ([#30832](https://github.com/objectstack-ai/objectstack/issues/30832), ruling record `6677910954`).** "Dispatch-only" is replaced by "two starts, exclusive on both": the preflight is also started by a daily `schedule`, on its own cron, and on that cron no stable job runs. The reason `schedule` was refused as a *publishing* trigger — queued, not guaranteed, disabled by inactivity — still holds and is not contradicted: the schedule starts a preflight, and the publish behind it waits for the approval. The exclusivity requirement, and the hazard it closes, are unchanged. See the 2026-11-06 amendment at the end.

- **The commit.** The lane snapshots the head commit of the newest green full-battery run on `main`. The reader is `scripts/ci/scheduled-full-run.mjs --release-gate`, which `release.yml`'s `full-battery` job already runs and which reports how many first-parent commits lie between the commit asked about and the run that answers; the lane requires that distance to be zero, so "green at that commit" holds literally, and refuses before any deployment is queued when it is not.
- **Not during a major's RC cycle.** While `.changeset/pre.json` says `mode: pre`, the lane refuses before any deployment is queued: under ADR-0087 a major is published to `next` for at least one RC cycle before it goes `latest`, so the cycle owns the channel, and changesets itself refuses both `changeset version --snapshot` and `changeset publish --tag` in pre mode — an approval granted then would fail after the click and publish nothing. `next` thereby gains a second publisher and a second version shape, so the release-channels table in `docs/releases-maintenance.md` is a consumer #30591 updates.
- **Workspace only.** The lane runs the bare `changeset version --snapshot next`, never `pnpm run version`, whose chain aborts at `sync-protocol-version.mjs` on a major below 1 (the snapshots' major when this was written; since the amendment of 2026-12-28, #46435, the reason is that the chain renders the stable release's files, and a snapshot is not one). What it writes — the bumped manifests, and also the changeset files it consumes and the `CHANGELOG.md` entries it renders in the checkout — is never committed, pushed, tagged or carried into the Version Packages PR; `changeset publish --tag next --no-git-tag` creates no tag; no Release is created; no dist-tag but `next` is written.
- **The approval screen.** The job's name says it is a `next` snapshot and names the `main` commit it is cut from — D2's rule, the reviewer confirms what they are shown. It must not match the stable prompt's shape, which `scripts/release-pending-publish.mjs` reads as the word `Publish`, one token, then `to npm (awaiting approval)`: a snapshot prompt that matched would be read as a stable prompt.
- **The dry run.** Before the first real snapshot, a dry run shows that `changeset version --snapshot next` versions the whole fixed group (`.changeset/config.json`: 109 names at this writing — the ruling's 69 is the rc.3 / rc.4 count) and that the manifests as published carry concrete versions where the workspace has `workspace:*` ranges. Changesets does not rewrite `workspace:*`, `^` or `~` ranges; `pnpm publish` substitutes them at pack time, so the dry run reads packed manifests, not the workspace's `package.json` files. Its output is recorded on #30591.

### What stays forbidden

Prime Directive #15 and D6, in this lane's words:

- ⛔ No AI seat dispatches the snapshot lane or approves its `release` deployment. A daily proposal is a reminder to a human, and a deployment waiting for a day is the system working, not a state to clear.
- ⛔ No seat runs `changeset version --snapshot` against a tree it then commits or pushes, and none runs `changeset publish` under any dist-tag, `next` included — "release-adjacent work stays open" does not reach the publish act under another tag.
- ⛔ A snapshot never writes `latest`, never pushes a tag, never cuts a Release, never touches the Version Packages PR and never lands a version bump on `main`.
- ⛔ The snapshot lane is never reachable from `push` or `schedule`, and no input of the repair lane — `force`, `refresh_version_pr` — widens it; a snapshot dispatch runs none of the stable lane's publishing jobs.

  > **⚠️ Amended 2026-11-06 ([#30832](https://github.com/objectstack-ai/objectstack/issues/30832), ruling record `6677910954`).** "or `schedule`" is replaced: the lane is reachable from `schedule` on its own daily cron alone, which starts the preflight and no stable job. `push` and the repair lane's inputs stand as written. See the 2026-11-06 amendment at the end.

- ⛔ A snapshot never debuts a package, and none is cut while `.changeset/pre.json` says `mode: pre`.
- ⛔ A snapshot that appeared with no human dispatch and no human approval behind it is an incident for the maintainer, never repaired with a counter-publish (Prime Directive #15).

### What does not change

- Merging the Version Packages PR is the decision to release, and approving `release` is the authorisation (D2). Nothing in this amendment approves anything, and D6 stands.
- D3: this record is void if the `release` environment has no required reviewers — the snapshot lane included.
- D4: the repair lane and its `force` input.
- The 2026-09-29 amendment: D1′, D1″, the `stale-prompts` job and `scripts/release-pending-publish.mjs` are untouched.
- Not decided here: whether a snapshot builds the runtime image (the ruling names npm alone); the form the daily proposal takes; and what becomes of the `next` channel when the trial ends — the director's report on #29466 is the input to that call, and the call is the maintainer's.

  > **⚠️ Amended 2026-11-06 ([#30832](https://github.com/objectstack-ai/objectstack/issues/30832), ruling record `6677910954`).** The form the daily proposal takes is now decided: a `schedule` trigger that starts the preflight once a day and stops at the approval. The other two items stay open.

## Amendment (2026-11-06, #30832): the daily proposal is a scheduled start of the snapshot preflight

**Status of this amendment**: ruled as the follow-up to [#29466](https://github.com/objectstack-ai/objectstack/issues/29466) — the maintainer chose option A on a decision card in the project thread at 2026-11-06T05:41Z; the card asked 「next 快照要不要改成每天定时发？」 and offered (A) 每天定时预检，停在批准, (B) 每天全自动发布, (C) 先手动试用两周再定 — recorded as ruling record [`6677910954`](https://github.com/objectstack-ai/objectstack/issues/29466#issuecomment-6677910954) (2026-11-06T05:42Z). The five details of how the lane lands were put to the maintainer as one five-point list on the review thread and confirmed as written at 2026-11-06T11:32Z (「同意」); this record states them below as ruled, and none of them changes a bound line. Drafted on [#30832](https://github.com/objectstack-ai/objectstack/issues/30832), the Tier H PR that carries this amendment and the `release.yml` trigger together, as the 2026-09-29 amendment shipped with its implementation; accepted by the merge that lands it, which is the acceptance act for a governed surface (Prime Directive #14). **Change**: one sentence of the 2026-11-05 amendment and the two requirement lines that restate it — the daily proposal is a `schedule` trigger of the snapshot lane's preflight, which may queue the prompt at the approval, not only a cadence of human dispatches; "no `schedule` … can start it" becomes "no `schedule` can publish". With it, the five confirmed landing details: the hour, the supersede, the quiet skips, the card, and the text. **Not changed**: D1 as amended on 2026-09-29, D2's approval act, D3's condition, D4's repair lane, D5's groups and D6's prohibitions all stand as written, and so do the 2026-09-29 amendment and everything else in the 2026-11-05 amendment. ⛔ Prime Directive #15 is unchanged. Option B — a daily publish with no approval — was not chosen. This is a change of one mechanism in the record, not a reversal: the publish act is still the maintainer's approval, and nothing publishes without it. The ruling's lines are binding and are not re-argued here.

### Why

The 2026-11-05 amendment admitted the snapshot lane and read "proposed daily" as a cadence of proposals a human makes by dispatch. The maintainer's reason for the follow-up: `main` lands about a hundred PRs a day, so every day has something an app repository could install, and a lane that waits for a human to dispatch it leaves the human two acts where only one is a decision — the proposal is mechanical, the approval is not. With a scheduled start the one human act left is the one that matters, the approval at `environment: release`.

### What it replaces

Three sentences of the 2026-11-05 amendment, each kept above as the record of what was decided then and each now carrying a dated pointer:

- Bound line 2's last sentence — *"Proposed daily" is a cadence of proposals to the maintainer, not a trigger: no `schedule` and no `push` can start it* — is replaced by: the daily proposal is a `schedule` trigger of the preflight, which on a pass queues the snapshot job at `environment: release`; **no `schedule` can publish** — publishing stays the maintainer's approval; `push` still cannot start the lane. The old proposal (a human's daily dispatch) is replaced by the new (the clock's daily start), not kept beside it: a dispatch remains the same proposal made by hand.
- The requirement *Dispatch-only, and exclusive. The snapshot's publish job is reachable from `workflow_dispatch` alone — never from `push`, which is D1's event, and never from `schedule`, which `release.yml` already refuses as a publishing trigger because a scheduled run is queued rather than guaranteed and is disabled by inactivity* — is replaced by: the lane is reachable from the daily schedule and from a dispatch carrying the snapshot input, exclusive on both. The reason `schedule` was refused as a *publishing* trigger still holds and is not contradicted, because the schedule starts a preflight and the publish behind it waits for the approval: a proposal that arrives late or not at all costs a day's reminder, never a publish.
- The ⛔ *The snapshot lane is never reachable from `push` or `schedule`* — is replaced by: never reachable from `push`; reachable from `schedule` on its own cron alone, which starts no stable job.

Bound line 2's reading of Prime Directive #15 is untouched: the daily start is the lane's own clock, not a seat's dispatch, and no seat dispatches the lane or approves its deployment.

### What the ruling binds

Each line below is one bound line of ruling record `6677910954`, restated as the sentence this record now carries.

1. **A `schedule` trigger starts the snapshot lane's preflight once a day, and it is exactly the dispatch preflight.** The same job, the same steps, the same refusals: the commit at distance zero, the RC-cycle read at that commit and at `main`'s tip, the debut rule, the dry run — and, since the landing details below, the same two further checks on both starts, the same-commit check and the stable-lane check. A scheduled run checks out `main` as the dispatch does, because `schedule` runs on the default branch alone. Nothing is special-cased on the event but what the run's summary says about who started it, and how an expected refusal concludes (landing detail 3: quietly on the schedule, loudly on a dispatch).
2. **On a pass the snapshot job waits at `environment: release` and publishes only on the maintainer's approval.** D2 and D3 apply unchanged; the approval stays a human act. ⛔ Prime Directive #15 is unchanged: no seat dispatches the lane or approves its deployment, and the daily clock is not a seat.

   > **⚠️ Amended 2026-12-28 ([#46417](https://github.com/objectstack-ai/objectstack/issues/46417)).** Outside the automatic mode, as above. See the 2026-12-28 amendment at the end.

3. **A run nobody approves is the system working, not a state to clear; the next day's run supersedes it; the stable prompt sweep stays untouched.** A waiting proposal is not swept and is not an error. "Supersedes" is read in the lane as: once the next day's preflight has passed, the older *scheduled* proposal still waiting at the environment is cancelled, so one snapshot prompt is ever waiting and it is the newest. A proposal somebody has approved has started and is never touched; a dispatched proposal is a human's own act and is never touched; `stale-prompts` and `scripts/release-pending-publish.mjs` are untouched, and no stable prompt is ever cancelled by the snapshot lane.
4. **Everything else in the 2026-11-05 amendment stands.** `next` only, never `latest`; no debut; workspace only; no tag, no Release, no Version Packages PR touch; the full battery green at the commit; every refusal before any deployment is queued; the approval screen's shape. Option B was not chosen: there is no publish without the approval.

   > **⚠️ Amended 2026-12-28 ([#46417](https://github.com/objectstack-ai/objectstack/issues/46417)).** "There is no publish without the approval" now holds for a stable version, and for a snapshot outside the automatic mode. See the 2026-12-28 amendment at the end.

### How the 2026-11-05 text reads with it

- **Bound line 2 of 2026-11-05** reads "maintainer-approved, proposed daily by `schedule` or by dispatch, exclusive on both". Its reading of Prime Directive #15 — dispatching `release.yml` is reserved from every seat — is unchanged, and the schedule gives it nothing to reserve: a cron is not a seat.
- **D1 to D6 as the 2026-11-05 amendment reads them** are unchanged. D1: a scheduled run never reaches D1's publish job — the stable jobs read the snapshot's schedule as they read the snapshot input, strictly subtractive. D4: a scheduled run never starts the repair lane, and `force` never reaches a snapshot. D5: the snapshot lane's own group now meets a daily newcomer, and bound line 3 above says what happens. D6: gains nothing, for the reason the 2026-11-05 amendment gave.
- **"A daily proposal is a reminder to a human, and a deployment waiting for a day is the system working, not a state to clear"** stands word for word, and is now bound line 3's first clause.

### What the lane must satisfy — requirements on #30832, not workflow text

- **Two starts, exclusive on both.** The preflight starts on the daily schedule and on a dispatch carrying the snapshot input, and on neither does any stable job run: `release-integrity`, the stable `full-battery` gate, `publish`, `docker`, `stale-prompts` and `version-pr` are all skipped on the snapshot's schedule, by strictly subtractive edits. `release.yml` already carried a schedule for the bookkeeping refresh, so the file fires two crons on one `schedule:` and tells them apart by the cron the event carries; each scheduled job names its own, and the two clocks never start each other's jobs. A pin refuses a cron no job names, a job naming a cron the schedule does not fire, and the snapshot jobs disagreeing with each other.
- **The lane's checks run from the workflow's own commit.** The selected commit is older than `main`'s tip by construction, and the lane's preflight and snapshot jobs run its build and publish from that commit's tree — but the checks themselves (`scripts/ci/snapshot-next.mjs` and what it imports) are taken off the workflow's commit before the tree moves, so a day whose candidate predates a change to the checks is still read by the current checks, and the first daily runs after a change to them land neither red nor on a false card. The stable lane reads otherwise (the 2026-09-29 amendment's "Known edges": a release is built by the version commit's own tooling), and that reading is untouched: this one concerns the snapshot lane's pre-queue checks alone.
- **The hour.** `17 1 * * *` — 01:17Z, 09:17 Beijing — every day of the week (landing detail 1), chosen after the nightly full battery normally finishes, measured on recent runs and argued in the workflow, so the morning's proposal reads a battery that is green on `main`'s tip. The manual dispatch path is unchanged.

  > **⚠️ Amended 2026-12-28 ([#46435](https://github.com/objectstack-ai/objectstack/issues/46435)).** The hour is `17 13 * * *`, 13:17 UTC. See the second 2026-12-28 amendment at the end.
- **Supersede, narrowly** (landing detail 2, as built). Bound line 3's mechanism cancels only an older **scheduled** snapshot proposal still waiting at the environment, before the new run queues — never anything that has started, never a run a human dispatched, never a stable prompt — and `cancel-in-progress` stays `false` on the snapshot group: a snapshot approved minutes before the next day's tick must not be cancelled mid-publish.
- **The quiet skip** (landing detail 3). On the schedule, five refusals are expected of a daily proposal and say nothing is wrong, so each is a **quiet skip**: nothing queued, no card, a `::notice` and a step-summary section only, and the run is green. They are: (a) the candidate commit equals the commit the current `next` was published from — every snapshot the lane publishes records its commit as `gitHead` in the manifests it publishes, the way TypeScript's nightly records its commit, and the preflight reads it back from npm; before the first snapshot exists nothing of that shape is on `next`, so the check passes through; (b) an RC cycle, `.changeset/pre.json` `mode: pre` at the commit or at `main`'s tip; (c) a fixed-group member not yet on npm — the debut rule, bound line 6 of 2026-11-05, expected daily until `@objectstack/service-push` debuts through the stable lane; (d) `main` has no fully green commit to pick — the red full battery already has its own `scheduled-full-run-card`; (e) a stable release prompt is waiting at approval, or a stable publish is running — a new check, read the way `stale-prompts` and `scripts/release-pending-publish.mjs` read release runs, so the maintainer is shown one prompt at a time and no snapshot is cut beside a stable publish. The quiet skip replaces the red-run reading of the lane's first draft on #30832 and of that card's acceptance line, which read every scheduled refusal as a red run; the merged 2026-11-05 amendment was dispatch-only and carried no reading of a scheduled refusal, so nothing in the record above is replaced by it. It applies on `schedule` only: a human dispatch keeps the loud refusal — a red run with the reason — because a human asked and is watching. Everything else that stops the preflight — a read that could not complete (NOT MEASURED), a fixed group that is not the publishable set, a dry run that fails, a step that died — is an **unexpected** refusal, red on either start. Nobody "fixes" a quiet skip by loosening the preflight: each clears when its condition does.

  > **⚠️ Amended 2027-01-02 ([#47890](https://github.com/objectstack-ai/objectstack/issues/47890)).** Seven expected refusals, not five. The two new ones are (f) `snapshot-running`, another run's snapshot job has started and has not completed, and (g) `behind-stable`, the candidate is from before the version commit of the stable version that `next` names, or of `latest` where `next` is below it. This amendment changes none of (a) to (e). See **"Amendment (2027-01-02, #47890): two more quiet skips of the daily snapshot"** at the end, which #47023 implements, the comparison with `latest` apart (#46514).

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** (a) is judged by `latest` where `next` is below the stable `latest`: the candidate is then compared with the version commit of `latest`. (c) no longer clears by itself: it clears when the holder of the npm account has published the member's first version by hand. It stays a quiet skip, so no card tells them, and no snapshot is published until they have. See the amendment for #48232 at the end, which #46514 implements.

- **The card** (landing detail 4). A pass needs nothing: GitHub sends the approval request. Two cases open, or refresh in place, **one** fixed-title card in the `scheduled-full-run-card` shape, through that card's own filer and de-dup (`scripts/ci/scheduled-full-run.mjs`, `scripts/ci/scheduled-full-run-card.mjs`), never a second filer: an **unexpected** refusal (a NOT MEASURED read, or any refusal that is none of the five above), and a **publish failure after the approval**, a half-finished publish included. The card's body gives the reason, the run link and the candidate commit, and says that a partial publish is fixed by a fresh, complete snapshot with a new version (a timestamp when this was written; the day's next number since the amendment of 2026-12-28, #46435) — ⛔ never a republish into the half-published version, ⛔ never a touch of `latest`. A success files nothing; a quiet skip files nothing. GitHub mails a scheduled run's failure only to the cron's author, so nothing relies on that mail.

  > **⚠️ Amended 2026-12-28 ([#46432](https://github.com/objectstack-ai/objectstack/issues/46432)).** Three cases. The third is a snapshot job **cancelled after its version step**, by a person or by its own time limit, which GitHub also reports as cancelled: part of the group may be on npm, and the card names the version. Cancelled before that step, it files nothing. In the automatic mode, a first attempt whose switch no longer reads `true` files as a failure, and a refused re-run files nothing.

  > **⚠️ Amended 2027-01-02 ([#47890](https://github.com/objectstack-ai/objectstack/issues/47890)).** For "none of the five above" read "none of the seven". See the amendment for #47890 at the end, which #47023 implements.

- **The text** (landing detail 5). This amendment states the ruled behaviour in one place; `release.yml`'s header keeps "the stable publish is never reachable from `schedule`" and adds the preflight exception; the fleet-write relay's reader of `release.yml`'s job guards (`scripts/pm/fleet-write/validate.mjs`, `jobsStartedBy`) is re-pinned to the lane's jobs; the channels table in `docs/releases-maintenance.md` says the snapshot is proposed daily by schedule, skips quietly on the five expected days, and is published on approval.

  > **⚠️ Amended 2027-01-02 ([#47890](https://github.com/objectstack-ai/objectstack/issues/47890)).** For "the five expected days" read "the seven", once [#47023](https://github.com/objectstack-ai/objectstack/issues/47023) has changed that table.

### Trial readings for the #29466 report — this record's reading, not the ruling's

Bound line 8 of the 2026-11-05 amendment gives the director a report on #29466 after two weeks of trial. What the report counts is this record's reading, not the ruling's: neither ruling record binds a metric, and the five confirmed landing details say nothing of the report, so nothing below is a decision the maintainer confirmed, and the director may count otherwise. With a scheduled start the trial's readings are the lane's own records, read off `release.yml`'s runs and off npm, and this record names them so the report can count what the lane counts:

- **Proposals**: scheduled runs of `release.yml` on the snapshot cron whose preflight passed and queued a `Snapshot next of main <commit> (awaiting approval)` prompt, plus any dispatch carrying `snapshot_next` that did the same.
- **Approvals**: those prompts whose `release` deployment a required reviewer approved, and of them the publishes `verify` read back complete (every member's `next` on the snapshot, no `latest` moved).
- **Refusals by reason**: scheduled runs that skipped quietly, counted per kind — `same-commit`, `rc-cycle`, `debut`, `no-green-commit`, `stable-lane` — from the `refusal` output each run records, beside the unexpected refusals the card filed.

  > **⚠️ Amended 2027-01-02 ([#47890](https://github.com/objectstack-ai/objectstack/issues/47890)).** Two more kinds: `snapshot-running` and `behind-stable`.

- **Merge-to-installable latency**: for each published snapshot, the time from the candidate commit's landing on `main` to the moment `next` named the snapshot on npm — the `gitHead` the snapshot records is the commit, and npm's `time` field for the version is the publish.
- **Which app repositories pin `next`**: the repositories whose manifests resolve an `@objectstack/*` dependency to the `next` dist-tag or to a snapshot version (`0.0.0-next-*`, and `X.Y.Z-next.YYYYMMDD.N` since 2026-12-28), read from their lockfiles.

### What stays forbidden

- ⛔ No AI seat dispatches the snapshot lane or approves its `release` deployment (Prime Directive #15, D6). The daily clock proposes; it approves nothing.
- ⛔ No `schedule` can publish. The snapshot lane is never reachable from `push`, and the schedule that starts it starts the preflight and no stable job; the publish behind it waits for the approval.

  > **⚠️ Amended 2026-12-28 ([#46417](https://github.com/objectstack-ai/objectstack/issues/46417)).** "No `schedule` can publish" now reads "no `schedule` can publish a **stable** version". See the 2026-12-28 amendment at the end.

- ⛔ Nothing in the snapshot lane cancels a stable publish prompt; `stale-prompts` is the only sweep of those, unchanged.
- ⛔ A partial snapshot publish is never completed by a republish into its version, and `latest` is never touched to repair it; a fresh, complete snapshot with a new version (a timestamp when this was written; the day's next number since the amendment of 2026-12-28, #46435) is the fix.
- ⛔ A snapshot that appeared with no human approval behind it is an incident for the maintainer, never repaired with a counter-publish (Prime Directive #15).

  > **⚠️ Amended 2026-12-28 ([#46417](https://github.com/objectstack-ai/objectstack/issues/46417)).** A snapshot with neither the scheduled run in the automatic mode nor an approval behind it is the incident. See the 2026-12-28 amendment at the end.


### What does not change

- Merging the Version Packages PR is the decision to release, and approving `release` is the authorisation (D2). Nothing in this amendment approves anything.
- D3: this record is void if the `release` environment has no required reviewers — the scheduled snapshot included. A scheduled start with no approval behind it would be option B, which was not chosen, so the lane is removed in the same change that reverts D1 to a dispatch trigger, as the 2026-11-05 amendment already reads it.

  > **⚠️ Amended 2026-12-28 ([#46417](https://github.com/objectstack-ai/objectstack/issues/46417)).** Option B is now chosen for the scheduled snapshot in the automatic mode. D3 still holds: with no reviewer on `release`, that mode refuses too. See the 2026-12-28 amendment at the end.

- D4, D5's groups and D6; the 2026-09-29 amendment; and every bound line of the 2026-11-05 amendment but the sentence replaced above.
- Not decided here: whether a snapshot builds the runtime image, and what becomes of the `next` channel when the trial ends — both still the maintainer's call, as the 2026-11-05 amendment left them.

## Amendment (2026-12-28, #46417): the daily `next` snapshot publishes through an environment of its own

**Status of this amendment**: asked for by Yibo Wang in the project thread at 2026-12-28T01:21Z: 「给 next 单独建一个不需要批准、只允许主分支使用的发布环境，正式版照旧要人批准。」 Drafted on [#46417](https://github.com/objectstack-ai/objectstack/issues/46417) together with its implementation; accepted by the merge that lands it, which is the acceptance act for a governed surface (Prime Directive #14). **Change**: a scheduled snapshot may publish with no approval, in the environment `npm-next`. This reverses one point of ruling record [`6677910954`](https://github.com/objectstack-ai/objectstack/issues/29466#issuecomment-6677910954), whose fifth line left option B, a daily publish with no approval, not chosen. **Not changed**: D1 as amended, D2, D3 and D4 for the stable release, and every check a snapshot passes before it is published.

### Why

A snapshot nobody approves is superseded the next day, and an app that waits for a fix waits with it. Of the twelve daily scheduled runs from 2026-12-16 to 2026-12-27, ten ended `cancelled`, which is how a superseded proposal ends (read from the Actions API; the reason was not read run by run). The approval cannot simply be removed where it is: the snapshot and the stable publish shared `environment: release`, so taking the reviewers away there would release stable versions by themselves (D3).

### What is decided

1. **An environment of its own.** `npm-next` has no required reviewer and admits the branch `main` alone. The daily scheduled snapshot runs in it.
2. **The stable release keeps its approval.** `publish` stays at the literal `environment: release`. No input, variable or output chooses its gate.

Three details are this record's own proposals, not the requester's words, and are accepted or struck with it:

3. **A switch.** The repository variable `OS_RELEASE_NEXT_AUTOPUBLISH_ENABLED` turns the automatic publish on, and only the exact value `true` does. Unset, the lane is the lane of 2026-11-06. So the merge changes nothing until the settings exist, and turning it off brings the approval back.
4. **A token of its own.** `NPM_NEXT_TOKEN` is a secret of `npm-next`. An automatic run never falls back to the stable token.

   > **⚠️ Amended 2026-12-28 ([#46481](https://github.com/objectstack-ai/objectstack/issues/46481)).** No token at all: the automatic run publishes with GitHub's identity of the job. The second sentence stands. See the third 2026-12-28 amendment at the end.

   > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** No workflow is to read the stable token either, so there is none to fall back to. A person removes the stored secret later. See the amendment for #48232 at the end, which #46514 implements.

5. **The first attempt of the scheduled run alone.** A dispatched snapshot still waits at `release`. So does a scheduled run somebody runs again in full; one whose first attempt was automatic, and of which only the failed jobs are run again, is refused. A re-run is a person's act, and an old run could put older code on `next`. Dispatching stays reserved from every seat, and the approval is what holds one that happens anyway. It also keeps the automatic publish to one a day.

### What must hold

- **The settings are read, not trusted.** D3 says that no file can assert a repository setting. A job can read one: with the switch on, the preflight asks the API for both environments and refuses when `npm-next` is missing or admits anything but `main`, or when `release` has no required reviewer. "Missing" matters: a job that names an environment that does not exist creates it with no protection. The refusal is an unexpected one: red, the card, nothing published. It never falls back to the approval in silence. The snapshot job reads the switch once more before it does anything, because it can queue after the mode was named. D3's condition stands for a stable release, which reads no setting.
- **One job at `npm-next`.** `scripts/ci/snapshot-next.mjs --self-test`, which `lint.yml` runs, parses every workflow and fails when another job names `npm-next` or its token, picks its environment by an expression, calls a workflow of another repository, or runs one of the publishing commands it knows (it does not follow a script or a local action), and when `publish` leaves the literal `environment: release`.

  > **⚠️ Amended 2026-12-28 ([#46481](https://github.com/objectstack-ai/objectstack/issues/46481)).** For "its token" read "an npm token", and the check also fails when another job may ask GitHub for an identity. See the third 2026-12-28 amendment at the end.

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** `publish` may ask GitHub for an identity too. The check then fails on a third job that may, and on an npm token in any job. See the amendment for #48232 at the end, which #46514 implements.

- **Every check stays.** The full battery green on the commit, `next` alone, no debut, no RC cycle, no stable prompt or publish in the way, nothing when the commit is already on `next`, the guard over the packed manifests, the read-back after the publish.

### How the earlier text reads with it

- "No `schedule` can publish" reads "no `schedule` can publish a **stable** version".
- D6 and Prime Directive #15 keep every prohibition and gain one: ⛔ no seat turns the switch on, edits either environment, or points another job at `npm-next` or its token. The directive names the first two; the check over the workflows holds the third.

  > **⚠️ Amended 2026-12-28 ([#46481](https://github.com/objectstack-ai/objectstack/issues/46481)).** There is no such token; the third is another job at `npm-next`, or one that may ask GitHub for an identity. See the third 2026-12-28 amendment at the end.

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** For "one that may ask GitHub for an identity" read "a third one that may": `publish` and `snapshot-next` both may. See the amendment for #48232 at the end, which #46514 implements.

- A snapshot with neither the scheduled run in the automatic mode nor an approval behind it is an incident. One the automatic mode published is not.
- The supersede still runs. In the automatic mode it clears a scheduled prompt left from before the switch was turned on.

### Accepted costs, stated

- **No person looks at a snapshot before it is on npm.** Code that is merged and passes the battery is public within about a day, and npm all but forbids taking a version back. What guards `next` is now the review of what lands on `main`.
- **The token is wider than its use.** npm cannot hold a token to one dist-tag, so `NPM_NEXT_TOKEN` could write `latest`. The guard, the branch rule and the review of workflow changes hold it, not npm. npm's trusted publishing needs no stored token; it is set package by package, and stays open as a later step.

  > **⚠️ Amended 2026-12-28 ([#46481](https://github.com/objectstack-ai/objectstack/issues/46481)).** The later step is taken; there is no `NPM_NEXT_TOKEN`. That npm holds a publisher to no dist-tag is as true without a token. See the third 2026-12-28 amendment at the end.

- **The switch is a repository variable**, not a protected setting: turning it on takes less than the administrator right the environments take. With the settings unmade, turning it on publishes nothing.
- **A dispatched snapshot left waiting holds the automatic one back**: they share a concurrency group, so that two snapshots never publish at once and leave `next` on the older.

## Amendment (2026-12-28, #46435): the snapshot's version and hour

**Status of this amendment**: asked for by Yibo Wang in the project thread on 2026-12-28. On the version: 「既然计划每天发一个，是否建议标准化这个版本号格式」, then 「这种呢 7.2.0-dev.20261217」. On the hour: 「开始制作时间可以换，防止UTC 换天」. Then 「同意」 to `19.1.0-next.20261228.1` and a start a little after 05:00 in Los Angeles. Drafted on [#46435](https://github.com/objectstack-ai/objectstack/issues/46435) with its implementation; accepted by the merge that lands it (Prime Directive #14). **Change**: the version a snapshot carries, and the hour of the daily run. **Not changed**: who publishes, in which environment and under which dist-tag. No check is removed: the guard gains one (the version must be new to npm), and its range check becomes stricter.

### Why

`0.0.0-next-20261228021641`, the default of Changesets, does not say which stable version it comes before, and it sorts below every version ever released. And 01:17 UTC is the evening before in Los Angeles, so a date in the version would name a different day there.

### What is decided

1. **The version is `X.Y.Z-next.YYYYMMDD.N`.** `X.Y.Z` is the stable version that the pending changesets add up to, the number the Version Packages PR shows. `YYYYMMDD` is the UTC date on which the job names the version, just before the version step and after any approval. `N` counts that day's snapshots from 1.
2. **`N` is one more than the highest number any member of the fixed group has on npm for that date.** npm takes a version once, and `changeset publish` skips a version npm already has. So the number of a publish that stopped half way is used up, and the snapshot that repairs it takes the next one. The guard asks npm again just before the publish and refuses a version that any member already has.
3. **The daily run starts at `17 13 * * *`.** 13:17 UTC is 05:17 in Los Angeles (06:17 in summer) and 21:17 in Beijing: one date in all three. It follows the full battery's 12:00 UTC run, which finished by 13:05 UTC on each of the ten days read.

### What follows

- **`next` after a stable release.** A snapshot of the version that ships is below it, so `scripts/release-dist-tags.mjs` moves `next` up, as before. A snapshot of a later version is above it and stays: it was cut from newer code, and the old format moved it back.

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** Once the stable release publishes with no token, the script moves `next` up only where the registration for `release` allows dist-tags, or when the holder of the npm account runs it. See the amendment for #48232 at the end, which #46514 implements.

- **The stable release's change section.** `scripts/release-spec-changes.sh` compares a stable version with the last release on npm. The snapshots now sort after that release in npm's list, so the script leaves them out.
- **Stable users.** `^19.0.0` still does not resolve to a snapshot, by npm's rule for pre-releases.
- **A new app from `create-objectstack@next`.** The scaffolder leaves its template's stable pins alone when its own version starts with `0.`, as the old format did. From the first snapshot in the new format it writes that exact snapshot version into every `@objectstack` dependency, and, after an install, into the `FROM` line of the app's Dockerfile. The snapshot lane builds no runtime image, so that image tag does not exist: [#46504](https://github.com/objectstack-ai/objectstack/issues/46504).
- **An app with a caret on an old snapshot** (`^0.0.0-next-20261228021641`) gets no newer one, because the new versions are outside that range. An app that follows `next` pins the exact version and moves that pin itself, as before.
- **The first run.** The check that the candidate is not already on `next` does not read the old format, so the first run after the change may publish one commit a second time, under the new format.

### Accepted costs, stated

- **A release-candidate cycle's versions sort below the snapshots of the same version**: `20.0.0-next.0` is below `20.0.0-next.20261228.1`. The cycle's publish still takes the `next` tag, but a caret range on a candidate can resolve to an older snapshot. An app need not write that caret itself: 27 of our published packages, `@objectstack/cli`, `@objectstack/runtime`, `@objectstack/service-datasource` and 24 `@object-ui` packages, name other members as `workspace:^`, which is packed as a caret, and the scaffolds of `@object-ui/cli` write one. It takes a daily snapshot of the version the cycle is for. A major has none before its cycle, because a `major` changeset is admitted only in pre mode, where this lane refuses; a cycle for a minor can have one, and so can the days between `pre exit` and the stable publish.
- **A snapshot does not hold all of its own dependencies still.** Through the same carets, a package of `19.1.0-next.20261228.1` admits later snapshots of 19.1.0, and then every stable 19 release from 19.1.0 on. The old format's carets admitted later snapshots only. An app that needs one exact build keeps its lockfile, or pins those members too.
- **`next` can wait behind when the pending changes get smaller.** If a major change is snapshotted and then withdrawn, the stable version that ships is below that snapshot, so `next` stays on it until the next snapshot is published.

## Amendment (2026-12-28, #46481): the automatic `next` publishes with no npm token

**Status of this amendment**: chosen by Yibo Wang in the project thread on 2026-12-28: 「直接改用可信发布」. Drafted on [#46481](https://github.com/objectstack-ai/objectstack/issues/46481) with its implementation; accepted by the merge that lands it (Prime Directive #14). **Change**: how the automatic mode proves itself to npm. **Not changed**: when a snapshot publishes by itself, the environment `npm-next`, the switch, every check before the publish, an approved snapshot, and the stable release with its token.

### Why

An unattended publish with a stored token needs one that bypasses two-factor authentication, and [npm ends direct publishing with such tokens in January 2027](https://docs.npmjs.com/about-access-tokens) (read 2026-12-28). The lane had not been switched on, so nothing is taken back.

> **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** [npm's notice of 2026-12-14](https://github.blog/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/) gives another date: it targets 2027-02-28. The page linked above still said January 2027 when it was read on 2027-01-02.

### What is decided

1. **The job's identity in place of a token.** npm's [trusted publishing](https://docs.npmjs.com/trusted-publishers) accepts GitHub's identity of a job for a package that names this repository, this workflow file and the environment `npm-next` as its publisher. No secret exists for the automatic mode, so none can leak or expire.
2. **One registration per package, always with the environment.** npm keeps them on its side, package by package. `scripts/ci/npm-trust-next.mjs` registers the fixed group and builds the command in one place. A registration without the environment would accept any job of `release.yml` that may ask for an identity.

   > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** Replaced: two registrations per package, one for `npm-next` and one for `release`, each with its environment. See the amendment for #48232 at the end, which #46514 implements.

3. **An approved snapshot keeps the stable token.** It runs at `release`, which is another identity to npm and would need a registration of its own. Its publish step gives the identity up, so it publishes as it did.

   > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** Replaced: an approved snapshot publishes with the job's identity at `release`, which gets a registration of its own, and no workflow reads the stable token. See the amendment for #48232 at the end, which #46514 implements.

4. **An automatic snapshot is published with provenance.** npm adds the statement by itself where a public package is published with a job's identity, and it is kept: it proves that the package came from this workflow and not from a person's machine. What it says about the commit is an accepted cost, below.

### What must hold

- **npm is asked before anything is published.** When npm refuses an identity, its command says nothing and tries a token instead. So the job asks for the credential of every package before it names a version, and refuses with the names of all that npm refused. So a registration that is missing, or has lapsed by then, never leaves a group half on npm; one that lapses during the build still can. An npm token anywhere in the job, an npm or a Node too old for this, a runner that is not GitHub's own, and a manifest that names another repository are refused there too.
- **One job may ask for an identity.** `scripts/ci/snapshot-next.mjs --self-test` fails when any other job, or a whole workflow, holds `id-token: write` (or `write-all`), when the snapshot job loses it or holds more, and when that job reads any secret but the stable token of an approved run.

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** Replaced: two jobs may ask, `publish` and `snapshot-next`, and neither reads an npm token, an approved run included. See the amendment for #48232 at the end, which #46514 implements.

- **While a package is registered, `npm-next` exists and admits `main` alone.** So the environment is set up before the first registration and deleted after the last one is revoked, and never widened between. The registration script reads the two settings and registers nothing when they do not hold. It registers nothing either when GitHub does not answer, unless the person says with a flag that somebody looked at them.
- **Registering is a person's act.** ⛔ No seat runs the registration; this record adds it to what D6 reserves. It takes the npm account and its second factor.

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** The same holds for the registration for `release`, for a package's first publish, and for removing the stored token. See the amendment for #48232 at the end, which #46514 implements.

### Accepted costs, stated

- **Every step of the snapshot job can ask for the identity**, the build and its dependencies included; GitHub gives the permission to a job, not to a step. The token it replaces was held by the publish step alone. What limits it: npm accepts the identity only from this file in `npm-next`, which admits `main` alone, and the credential npm gives for it is short-lived and good for one package.

  > **⚠️ Amended 2027-01-02 ([#48232](https://github.com/objectstack-ai/objectstack/issues/48232)).** Once the packages are registered for `release`, npm accepts the identity from this file there as well. A required reviewer approves that job before any step runs. See the amendment for #48232 at the end, which #46514 implements.

- **A registration lapses when the first publish after it does not follow within two days**, a day with nothing to publish included, so registering and turning the switch on belong to one day. One that lapsed must be deleted and made again; the registration script does both with `--renew`. A package that joins the group later is refused by name until it is registered, and the whole group waits for it.
- **A registration outlives the environment.** `NPM_NEXT_TOKEN` would have gone with `npm-next`; a registration stays at npm. If the environment is missing, not made yet or deleted, or admits more than `main`, while the packages are registered, a `release.yml` changed on any branch can publish all of them, under `latest` too, since a job that names a missing environment creates it with no protection. The preflight reads the settings for its own run and cannot stop another one. That is why the rule above has no exception. To end the lane, revoke the registrations first; `docs/releases-maintenance.md` says how.
- **The provenance statement can name another commit than the one that was built.** It names the workflow's commit, the head of `main` when the run started. The lane builds the newest commit whose full battery is green, which can be an older one on `main`. The commit of the code is the package's `gitHead`, which the guard reads in every packed manifest. The statement is not altered to match: it is signed for the run, and the run did start from that commit.
- **The publish depends on one service more.** npm signs the statement through a public signing service for each package. If that fails half way through the group, the group is half on npm. The card names the version, and the next snapshot, with a number of its own, repairs it.
- **`npm-next` can still write `latest`.** Trusted publishing is held to no dist-tag, as the token was not. The guard, the branch rule and the review of workflow changes hold it.

## Amendment (2027-01-02, #48232): the stable release and the approved `next` publish with no npm token

**Status of this amendment**: directed by Yibo Wang at 2026-12-28T11:00Z on a decision card, as [#46514](https://github.com/objectstack-ai/objectstack/issues/46514) records it: 「立卡,等 next 成功后再改」. The option chosen read 「next 用可信发布成功一次后,正式版照同样的做法改」 and 「正式版仍然保留人工批准」. An automatic `next` was published with npm's trusted publishing on 2026-12-30 (run [52758644060](https://github.com/objectstack-ai/objectstack/actions/runs/52758644060), read 2027-01-02). At 2027-01-02T03:20Z the maintainer of the project whose seat builds #46514 started the work: 「46514 开工」, as claim [`8297854826`](https://github.com/objectstack-ai/objectstack/issues/46514#issuecomment-8297854826) on #46514 records it. Everything beyond those words is this record's own proposal, drafted on [#48232](https://github.com/objectstack-ai/objectstack/issues/48232), and is accepted or struck by the maintainer's approval and the merge that lands it (Prime Directive #14). **Change**: how the stable release and an approved snapshot prove themselves to npm, and who publishes a package's first version: a person, by hand, and no lane. **Not changed**: the approval at `release` (D2, D3), and what each lane publishes and when, a first version apart. **Not built yet**: #46514 implements this and lands later. Until then `main` publishes both with the token.

### Why

npm [targets 2027-02-28](https://github.blog/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/) to end direct publishing with access tokens that bypass two-factor authentication, and will then expire them by itself (read 2027-01-02). The stable release and an approved snapshot publish with the stored token `NPM_TOKEN`, whose kind no seat can read (#46514). If it is of that kind, a stable release then stops at the publish.

### What is decided

1. **The stable `publish` job proves itself with GitHub's identity of the job.** npm accepts it for a package whose registration names this repository, this workflow file and the environment `release`, and allows `npm publish`. The job stays at the literal `environment: release`, held for the approval (D2, D3).

Decisions 2 to 6 are this record's own proposals:

2. **An approved snapshot does the same.** It runs at `release` too, so one registration serves both, and no workflow reads an npm token. npm drops a registration that has no successful publish [after two days](https://github.blog/changelog/2026-10-02-unvalidated-npm-trusted-publishing-configurations-now-expire) (read 2027-01-02). So on the day of the registration a person starts a snapshot and approves it. That publish proves every registration before a stable release depends on it.
3. **Two registrations per package**, `npm-next` and `release`, each always with its environment. npm allows [up to ten](https://docs.npmjs.com/trusted-publishers) and accepts a publish that [matches any one](https://github.blog/changelog/2026-09-03-multiple-trusted-publishing-configurations-for-npm) (both read 2027-01-02). `scripts/ci/npm-trust-next.mjs` makes both. ⚠️ Nobody has tried a second one: the [page of `npm trust`](https://docs.npmjs.com/cli/v12/commands/npm-trust) for npm 12.2.3 still says one per package. If npm refuses it, the script stops at the first package and names its page at npm, where a person adds the second registration. A registration made there allows staging alone unless `npm publish` is chosen too (npm's trusted publishers page).
4. **npm is asked for every package first**: in `publish` before the build, in the snapshot job before the version step. If npm refuses one, the job stops with the names of all it refused, and nothing is published. ⚠️ A registration that allows staging alone may pass here and fail at the publish (NOT MEASURED); the approved snapshot of decision 2 would show it, under `next`.
5. **A package's first version is published by a person.** npm registers a publisher only for a package that exists (the `npm trust` page). So the holder of the npm account, any person who may publish these packages at npm with a second factor, publishes an empty `0.0.0` of it by hand and registers it for both environments the same day. It is empty so that no build from a person's machine is on npm. An approved snapshot on that day keeps the registration for `release` (decision 2), and the next automatic snapshot keeps the one for `npm-next`, if published within two days. #46514 adds a script for it. By default it only names the members that npm does not have. With `--run` a person publishes the empty version with it, and it then prints the two registration commands. The stable release then publishes the real version under `latest`; until then `latest` is the empty one. No token comes back for a debut.
6. **The step that moves `next` up after a stable publish stays non-blocking, and the snapshot lane does not depend on it.** npm lets a registration move dist-tags only where that is [allowed on the package's page](https://github.blog/changelog/2026-09-30-opt-in-dist-tag-permissions-for-npm-trusted-publishing/); it is off by default, and `npm trust` has no flag for it (that notice and the `npm trust` page, read 2027-01-02). Without it the step warns, the release goes on, and `next` can stay on a snapshot below `latest`. So where `next` is below the stable `latest`, the preflight judges the candidate by `latest`. The version commit is then `same-commit`, (a) of the quiet skip, and an older commit is `behind-stable`, (g) in the amendment for #47890. The snapshot of a later commit puts `next` above `latest` again. To move the tags at once, the holder of the npm account runs `scripts/release-dist-tags.mjs --apply`. A retired tag, which the same step removes, waits in the same way. Only the registration for `release` may be allowed dist-tags, ⛔ never the one for `npm-next`, because no person approves that job.

### What must hold

- **While a package is registered for `release`, that environment has a required reviewer and admits `main` alone.** npm compares the repository, the workflow file and the environment, and no branch, so a `release.yml` changed on any branch can name `release` and ask for the identity; only these two settings stop it. The registration script reads both and registers nothing when one does not hold.
- **Two jobs may ask for an identity**, `publish` and `snapshot-next`. The self-test over every workflow, today `scripts/ci/snapshot-next.mjs --self-test`, fails when any other job or a whole workflow may, and when a workflow reads an npm token.
- **The step that installs another repository's packages gives the identity up first.** The downstream smoke of `publish` installs HotCRM's latest release, and that install runs scripts of packages this repository does not choose. Before it, the step unsets the two variables with which a step asks GitHub for an identity. That stops a script that reads its own environment. It is not a barrier against code that looks for them (measured on Linux on 2027-01-02, not on a hosted runner).

  > **⚠️ Amended 2027-01-02 ([#48396](https://github.com/objectstack-ai/objectstack/issues/48396), PR [#48437](https://github.com/objectstack-ai/objectstack/pull/48437)).** There is no such step any more. PR #48437 deleted the downstream smoke, the step of `publish` and its script. It records the maintainer's choice on a decision card at 2027-01-02T12:55Z: 「删掉试跑」, for the question 「发版时的 HotCRM 试跑，还要不要留？」. No step of `publish` or `snapshot-next` installs another repository's packages now, so this rule has nothing to apply to, and the self-test's check of it went with the script. The ruling is the deletion alone. It does not strike this rule, and it adds none. That reading is this record's own, proposed on [#48447](https://github.com/objectstack-ai/objectstack/issues/48447) and accepted or struck by the maintainer's approval and the merge that lands it (Prime Directive #14). What is given up: no step of a release runs a real, separately written app any more. See the 2027-01-02 note under §3 of [ADR-0059](./0059-third-party-backward-compatibility-gates.md).

- **The stored token is removed by a person.** The stored secret `NPM_TOKEN` stays until one stable release has been published without it; until then a revert of #46514 is the way back. If it is a secret of the repository, a workflow on any branch that names it can still read it, with no approval (its scope is NOT MEASURED). Then a person deletes the secret and revokes the token at npm.
- **Registering, a first publish and removing the token are a person's acts.** ⛔ No seat does any of them; this record adds them to what D6 reserves.

### How the earlier text reads with it

In the amendment for #46481, decisions 2 and 3 and "one job may ask for an identity" are replaced. Its provenance (decision 4), and what it says of `npm-next` about the order, the lapse and a registration that outlives its environment, hold for `release` too.

### Accepted costs, stated

- **Every step of `publish` can ask for the identity**, the build and its dependencies included, and the packages of the downstream smoke if they look for it; the token reached only the publish step and the steps after it. What limits it: no step runs before a reviewer has approved the job at `release` (D2).

  > **⚠️ Amended 2027-01-02 ([#48396](https://github.com/objectstack-ai/objectstack/issues/48396), PR [#48437](https://github.com/objectstack-ai/objectstack/pull/48437)).** "and the packages of the downstream smoke if they look for it" no longer holds: the smoke is deleted. See the note on #48396 under "What must hold" above. The rest of this cost stands.

- **The provenance statement can name another commit than the one that was built.** It names the workflow's commit; `publish` builds the version commit (D1″). They are the same or one merge-queue batch apart on the version push, and can be further apart on a repair dispatch (2026-09-29, "Known edges"). The version's tag points at the commit that was built.
- **The publish depends on the public signing service that npm uses (Sigstore)** for the [provenance statement](https://docs.npmjs.com/generating-provenance-statements) of each package (read 2027-01-02). If it fails part way, the group is half on npm, and the repair dispatch of D4 finishes a stable release.
- **A new member of the fixed group keeps both lanes closed until a person has published its first version and registered it.** Before, the stable release published it by itself. Until the first publish, the stable release refuses with the package's name and the daily snapshot skips quietly: that skip no longer clears by itself, and no card tells anybody. From then until the registration, both lanes refuse with its name (decision 4). The stable release refuses only after its approval. So before the Version Packages PR is merged, the holder of the npm account runs the script of #46514, which names a member that npm does not have, then publishes its first version and registers it.
- **From the merge of #46514 until the packages are registered for `release`, no stable release and no approved snapshot can be published**: npm refuses every package, and no workflow holds a token. The automatic `next` goes on. So that merge and the registration belong to one day.

## Amendment (2027-01-02, #47890): two more quiet skips of the daily snapshot

**Status of this amendment**: proposed by the developer of [#47023](https://github.com/objectstack-ai/objectstack/issues/47023), on [#47890](https://github.com/objectstack-ai/objectstack/issues/47890). It is this record's proposal, accepted or struck by the maintainer's approval and the merge that lands it (Prime Directive #14). **Change**: landing detail 3 of 2026-11-06, which the maintainer confirmed with five expected refusals, names seven. **Not changed**: who publishes, and the loud refusal on a dispatch; no check is removed. **Not built yet**: #47023 implements this and lands later, the comparison with `latest` apart, which #46514 builds. Until then `main` does what the 2026-11-06 text says.

### Why

Two refusals that need nobody are loud today, and each opens, or would open, the lane's card on a day on which nothing is wrong. Then a real failure is easy to overlook. A scheduled preflight that starts while another run is publishing a snapshot can find that run's version on npm in part, and the guard refuses it, as on 2026-12-29 (runs [52520299327](https://github.com/objectstack-ai/objectstack/actions/runs/52520299327) and [52529462831](https://github.com/objectstack-ai/objectstack/actions/runs/52529462831), read 2027-01-02). And since PR [#47879](https://github.com/objectstack-ai/objectstack/pull/47879) a candidate from before the version commit of the stable version on `next` is refused as `behind-stable`, which is none of the five: red on either start, and the card. On the replay that #47890 records, no stable release since 2026-11-13 would have met it.

### What is decided

The quiet skip of 2026-11-06 names seven expected refusals. The two new ones:

- (f) **`snapshot-running`**, in the words of #47890: another run's `next` snapshot job has started and has not completed. That run publishes the day's snapshot. A snapshot job that is still waiting for its approval is not running, and does not refuse.
- (g) **`behind-stable`**: the candidate is from before the version commit of the stable version that `next` names, or of `latest` where `next` is below it. Its snapshot would sort below that version. It clears when a commit from that version commit on has the full battery green.

(g) differs from the words of #47890, which read "`next` is a stable version" and "would sort below `next`, so `next` would move backwards". By decision 6 of the amendment for #48232, a stable release can leave `next` on a snapshot below `latest`, and the candidate is then judged by `latest`. #46514 builds that comparison. #47023 builds the rest: the check for (f), and the quiet skip for both.

Each needs nobody and clears by itself. So on the schedule each is a quiet skip: nothing queued, no card, a green run. A dispatch keeps the loud refusal, a red run with the reason, as for the other five. Everything else stays an unexpected refusal, red on either start. A version that is on npm in part while no snapshot job is running is one of those.

### What must hold

- **The guard stays as strict as it is**: it still refuses a version that a member already has on npm.
- **A read that cannot be completed is not a skip**: it stays an unexpected refusal (NOT MEASURED), as the 2026-11-06 text has it.

### How the earlier text reads with it

- **"The quiet skip" and "The card" of 2026-11-06** read "seven" for "five". This amendment changes none of (a) to (e).
- **Bound line 1 of 2026-11-06** stands: the two new checks run on either start too, and only the way a refusal concludes differs.
- **The trial readings** count two more kinds, `snapshot-running` and `behind-stable`.

### Accepted costs, stated

- **On a dispatch, (f) is a new refusal.** A preflight that a person starts while a snapshot is running goes red. Before, it could pass and wait for its approval.
- **A day can end without its automatic snapshot.** If the running snapshot fails after the scheduled run has skipped, nothing else publishes that day. The failed run files the lane's card.

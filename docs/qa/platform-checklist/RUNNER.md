# Runner protocol — executing the checklist accurately

How an AI agent runs [the platform checklist](./README.md) so that its verdicts can be
trusted. Every rule here was paid for: the #3358 sweeps produced three showcase-defect
discoveries, two real regressions — and also one self-inflicted false alarm and several
"ticked on a label" temptations. The protocol turns those lessons into mechanics.

Prerequisite reading: the **dogfood-verification** skill
(`.claude/skills/dogfood-verification/SKILL.md`) — environment isolation (§0), the
build/runtime model incl. the vendored-console staleness trap (§2), and the
anti-false-positive rule (§3). This file assumes it and adds the checklist-specific
contract.

**Who sees a red gate.** `pnpm check:platform-checklist` is not wired into per-PR CI (a
standing maintainer decision — see the README's "Operating cadence"), so the channel that
sees its red is
the `platform-checklist-watchdog` job of [`.github/workflows/fleet-patrols.yml`](../../../.github/workflows/fleet-patrols.yml):
it runs the gate on `main` daily, files or refreshes exactly one issue when the gate is red,
and does nothing at all when it is green.

## Verdicts

Per **clause** (each acceptance entry gets exactly one):

| verdict | meaning |
|---|---|
| `pass` | oracle consulted, expectation held, evidence captured |
| `fail` | oracle consulted, expectation violated, evidence captured, issue filed |
| `blocked` | could not consult the oracle — carries `{by: fixture\|environment\|dependency\|product-bug, ref}` |
| `skipped` | deliberately not attempted this run (out of scope) |

Per **item**, derived — never hand-assigned:

- `pass` — every clause passed;
- `partial` — some passed, none failed (the "proved half, left it unticked" state from
  #3358, now first-class instead of a prose apology);
- `fail` — any clause failed;
- `blocked` / `not-run` — nothing consulted;
- `planned` — the item's `status` is `planned`: the definition requires the capability
  and the platform does not verify it yet. Read off the item, never derived from a run.

**No verdict without evidence.** A clause with no captured artifact is `not-run`, not
`pass`. Evidence means: the API/network trace, the screenshot, the log excerpt, or the
test-run output the clause's `evidence` field names.

**A `planned` item is never driven, and never scores.** `scripts/checklist-select.mjs`
returns it in no selector's runnable set — it prints the matches under a separate
PLANNED heading and hands the runner only what can run. Carry each one into the run
record as `planned`, with no clause table: there are no `steps` to follow and no
`acceptance` to consult, so ⛔ it is never `pass`, never `fail`, never `blocked` and
never `not-run`. The distinction that matters is against `blocked`: a blocked item is a
**real test** the environment cannot run today, so its gap is a fixture debt and the
right answer is to provision it; a planned item has **nothing to run at all**, so its
gap is a platform debt and the right answer is to build the capability. Scoring one as
the other sends the next sweep to fix the wrong thing. A planned item earns `active`
only through a run record in which it passed — see the README's "Implementation status".
The completion criterion is unchanged by them: an area is run when every item the
selector handed you has a verdict; planned ids are listed, not chased.

## The accuracy rules

1. **Oracle hierarchy** — server truth (`api`, `network`, `build`, `test`) outranks
   `screenshot`, which outranks `dom`. A `dom` oracle may only be consulted **after** a
   screenshot (or equivalent) confirms the surface rendered — post-navigation DOM dumps
   return transitional emptiness and are the #1 source of fake "P0: feature missing"
   findings (dogfood skill §3).
2. **`fail` is expensive, on purpose.** Before recording one:
   - reproduce it **twice**, on fresh loads;
   - run the *automation self-check*: could your own driving have caused this?
     Coordinate-based clicks, React controlled-input fills, and shared browser tabs
     have each produced convincing fake bugs (#3358 had to retract a "dead approve
     button" that was a coordinate-click artifact — a ref-targeted click worked);
   - check the `traps` field and rule each listed trap out;
   - for console UI failures, confirm against current objectui source or a fresh build
     — the vendored `/_console` bundle may be stale (skill §2);
   - then capture the **reproduction rule** — ordered steps / API calls (method · path ·
     body) / the ref-targeted selector path + expected-vs-actual — into the run's result
     issue. A `fail` with no reproduction rule in its issue is not a completed verdict.
     (The screenshot that convinced you is a live judgment aid, not report content —
     describe what it showed in one line; never attach it.)
   - **Carve-out — security findings.** A security finding is an authentication or
     authorization hole, or any finding whose reproduction is an exploit recipe. ⛔ It gets
     **no GitHub card at all**: no withheld-detail card, no tracking or extracted card, and
     no line about it on the wave's anchor. A card that withholds the recipe still announces,
     in a public repository, that a named item carries a hole before its fix lands. ⛔ Its
     reproduction appears nowhere on GitHub: not the run issue, not a card, not a comment,
     not a PR. The run record carries one row,
     `area.item · clause · security finding — detail withheld, reported to PM`; that row
     **is a completed verdict**, and the title counts it as a `FAIL`. The runner reports the
     reproduction **privately** to the session that dispatched it, in a session-to-session
     message, and keeps it nowhere else; a runner with no such channel keeps it in its own
     session and reports the hand-off as blocked, without the reproduction. **That
     dispatching PM session hands the finding to the seat that owns it**, by the private card
     that `.claude/skills/pm-dispatch/references/security-findings.md`, section 9, describes:
     the repository that holds the root cause decides which seat that is. ⛔ The
     dispatching session does not fix the finding, and does not dispatch the repair itself;
     the owning seat does, by the rules of that same file.
   - **The runner only tests.** Its record, its defect cards, its comments, and every issue
     or PR handling step of the run (extraction, dedupe, close-out) go through the
     `pm-dispatch` write doors (`scripts/pm/`). ⛔ It never spawns `os-dev` and never drives
     a PR: the dispatching PM session owns every PR the run produces (the repair of a
     security finding is not one of them: its owning seat holds it), through review,
     contract review where it is owed, readiness and landing. When the runner's own
     permission check refuses a write door, it does not route around it: it stages the
     writes in a file and hands off to the dispatching session with the path **and the
     staged text itself**, in its final report or by session-to-session message, because
     the dispatching session cannot read a file in a cloud runner's container. That session
     posts them through the same doors in the staged order. ⛔ The staged text never carries
     a security reproduction; that travels only in the private report. (Maintainer
     disclosure ruling, 2026-08-18, recorded on #9387; fix-dispatch ruling, 2026-10-27,
     recorded on #25807; no-card, runner-only-tests and PM-dispatches-the-fix rulings,
     2026-10-29, recorded on #27377; the repair of a security finding follows section 9 of
     `security-findings.md` since then; the `checklist-test` skill states the same guardrail
     in the same terms — one rule written in both places, not a precedence claim by either.)
     **No other failure class is softened by this**: everything else owes its reproduction
     rule in full.
3. **Classify blockers honestly.** Missing seed/persona/fixture → `blocked(fixture)`,
   and *record the gap on the item* (`fixtures.knownGaps` or `blocked`) so the next
   sweep doesn't rediscover it. A defect in the fixture itself (seed silently failing,
   as in #3408/#3415) is a **`fail` against the seed**, not a block — "nothing reports
   this" was the actual bug.
4. **Both sides of every gate.** For any permission/visibility/feature gate, verify
   presence for the entitled persona AND absence (or server-side rejection) for the
   unentitled one. UI absence alone is a client courtesy; the server is the authority.
   (That rule is `ADR-0124 D1`, and this rule is its verification half — `ADR-0124 D5`
   states it directly: a test that asserts only that the interface hides something has
   tested the courtesy layer and left the enforcement point unobserved.)
   Where feasible, prove denial with a direct forged request.
5. **Severe findings are hypotheses.** "The whole surface is unreachable" gets
   disproven-or-confirmed via screenshot + the server's own metadata before it is
   written down (the golden rule of the dogfood skill).
6. **Don't re-prove what automation pins.** If `automated.ref` is set, run that test
   and cite its output as the evidence; drive the browser only for what the pin doesn't
   cover. The reverse also holds: when a sweep hand-proves something repeatedly,
   propose promoting it to a permanent test and set `automated` in a revision.

   **A pin scores only the layer it drives.** Before a pin scores a clause whose oracle
   is a public door's answer (an HTTP status, an error envelope, a row the door left
   behind), name the layer the pin reaches — a **plugin unit** (one plugin's hooks or
   middleware over a stub), the **engine** (a real ObjectQL engine and driver, no HTTP),
   or **HTTP** (a booted server answering the door) — and write that layer in the
   clause's evidence. Read it off the pin's own harness, never off its file name or its
   `automated.ref` prose: a stub terminal standing in for the engine means "lands" is
   "the middleware called `next()`", and nothing below it ran. A pin that stops above
   the layer the clause's oracle sits at scores that clause **`partial`**, naming the
   missing layer, and the live leg is driven, or recorded `blocked` with its fixture
   cited. It never scores `pass`. The instance that made this a rule is
   `access-security.no-active-org-session-semantics`: the `group` CONTROL of
   `no-active-organization-write-refusal.test.ts` "lands" a write by a member with no
   active organization at the plugin-security layer, two rounds scored the walled legs
   from it while a walled boot was refused, and on a full walled `group` boot the engine
   answers that same write with a 500 (#24784).

   **At a release-candidate rerun, a `unit` pin is cited from CI, not run again.** For an
   item whose `automated.kind` is `unit`, the pin's evidence is the log of the
   **full-battery** `ci.yml` run on the run's own subject sha: event `schedule` or
   `workflow_dispatch`, `head_sha` equal to the subject, conclusion `success`. So the
   subject is chosen first: the `head_sha` of the newest such run
   (`gh api 'repos/OWNER/REPO/actions/workflows/ci.yml/runs?event=schedule&status=success&per_page=5'`),
   and the live boot is built on that sha. Save each shard job's log once
   (`gh api repos/OWNER/REPO/actions/jobs/JOB_ID/logs`), strip the ANSI colour codes, and
   find the pass line of the pin file itself (its package or project tag, the file's
   path, `N tests`). Write the run id, the job name and that count in the clause's
   evidence. ⛔ Three readings do not count:
   - a `pull_request`, `merge_group` or `push` run: its Test Core tests the packages its
     diff reached, so its green says nothing about any other package;
   - a green job or aggregate with no line for the file: a file the job never collected
     (a nightly-tier file, a spec another workflow owns) leaves it just as green;
   - a line under `cache hit, replaying logs`, or one that counts `skipped` tests: the
     first is an older run's output, the second may hold the test the clause rests on.

   Any of the three, or no such run on the subject ⇒ run the pin as above and say so in
   the record. A cited pin scores exactly what the same pin scores when run: the layer
   rule is unchanged. The time this frees is owed to the item's live clauses: each
   acceptance or negative clause the pin does not reach is driven on a live boot of the
   same sha, or recorded `blocked` with its fixture cited. ⛔ It is never left `not-run`
   because the pin was green.
7. **Verify pass for high-stakes claims.** For P0 `fail`s and any finding that would
   ship or block a release: a second, independent agent re-derives the verdict from the
   captured evidence alone (not from the first agent's narrative) before it is acted
   on. Disagreement → re-run the item.
8. **Keep an off-clause probe budget.** Clauses only ask what someone already thought
   to ask. Every run keeps time AFTER its clauses have verdicts for probing the doors its
   selector covers past those clauses — on the same boot, as the same personas. Probe
   where a clause stops:
   - **boundary values** on the inputs the clauses drive: the empty string, a missing
     id, an unknown id;
   - **the opposite severity or posture** of a path a clause asserts: the `warning`
     twin of an `error` rule, `group` beside `isolated`;
   - **recipients or readers outside the asserted scope**: who else a notification,
     share or read reaches.

   A probe is not a clause, so it scores nothing and no item verdict moves on it. A
   finding that passes the filing gate is extracted like any other product defect (see
   "Extraction obligation" below), and its card carries
   `QA-source: #<run record> · <area.item> · observed beside the clauses`, naming the
   item whose doors were probed. A probe that finds a gap the ledger should have asked
   about is also a checklist-accuracy finding for the wave's anchor card: the clause it
   was missing. The run record states how long the probes took and what they covered
   (doors, personas, the boundary classes tried), and says so when the budget was
   spent on nothing. A record that omits the probe line reads as a run that skipped it.
   Round 3 of the 18.0 sweep (QA run #24779) found #24781 and #24782 this way, beside
   items whose clauses all passed.

### Environment facts the runner should not re-derive

Standing facts about the stock showcase environment that have each cost a run a
detour. They are briefing material, not verdicts — re-confirm one only when a run
contradicts it, and correct it here when it does.

- **Customizing a view, dashboard, report, translation or email template the stock
  showcase ships goes into its pair, `com.example.showcase.custom`; a package-less
  write onto a shipped name is refused.** The five overlay types are derived from the
  metadata-type registry, not a hand-written list: **`view`, `dashboard`, `report`,
  `translation`, `email_template`** (`packages/spec/src/kernel/metadata-plugin.zod.ts`,
  the `allowEnvironmentOverlay: true` entries; pinned by
  `protocol.org-scoped-write-refused.test.ts` G5). Since ADR-0146 D11 a write naming no
  package onto an item of one of them that the read-only showcase ships, such as
  `PUT /api/v1/meta/view/showcase_task.done` with no `?package=`, answers **403
  `NOT_OVERRIDABLE`**, whose sentence names the pair to save into
  (`packagelessOverlayWriteRefusal`,
  `packages/metadata-protocol/src/protocol-packaged-base-refusal.ts`; QA run #29890
  met it on a view and on an email template). The working recipe:
  `POST /api/v1/packages/com.example.showcase/ensure-customization` (201 the first
  time, 200 after), then `PUT /api/v1/meta/<type>/<name>?package=com.example.showcase.custom`
  with the item's body plus `overrides: { package: 'com.example.showcase', basedOn: '0.1.0' }`;
  revert with `DELETE /api/v1/meta/<type>/<name>?package=com.example.showcase.custom`.
  The same shape on `object`, `field`, `hook`, `seed`, `mapping` or `flow` stays
  refused as before. A NEW name needs a package too: see the next entry.
  ⛔ Do not record such a step as `blocked(environment)` on a "the showcase package is
  read-only" assumption: the pair is the door, and the read-only-package lock the
  console renders is a *different* gate (see `access-security.readonly-package-locks-studio`).

- **A metadata save of a new name names a package, always; and `POST /api/v1/automation`
  is retired.** Without `?package=`, an otherwise valid `PUT /api/v1/meta/TYPE/NAME` that
  would create an item answers **422 `WRITABLE_PACKAGE_REQUIRED`** (ADR-0070 D1, #38174;
  `packages/metadata-protocol/src/protocol-packageless-create.ts`). It is asked after the
  schema check, the authoring rules and the authoring gate
  (`packages/metadata-protocol/src/protocol-save.ts`), so a body one of those refuses answers
  with that refusal, package or not. Two packages serve a
  run: the showcase's pair, after `POST
  /api/v1/packages/com.example.showcase/ensure-customization`, with
  `?package=com.example.showcase.custom` (a new OBJECT there is named
  `showcase_custom_…`, or `NAMESPACE_PREFIX` refuses it); or a scratch package of the run's
  own, whose namespace no other package holds. A flow is created the same way, `PUT
  /api/v1/meta/flow/NAME?package=PKG`; a flow triggered on an app's object needs a package
  that declares the app's package as a dependency, which the pair does. `POST
  /api/v1/automation` answers `404 ENDPOINT_NOT_FOUND`, and a step that still names it is
  stale text, not a product fault.

- **A form is an item of its own type** (ADR-0159, protocol 19): `/api/v1/meta/form/NAME`,
  its name qualified by its object (`showcase_task.wizard`). A view container's `form` and
  `formViews` are refused 422 by name. An object's own New and Edit forms are laid out by
  its field groups; a named form opens where an action or `/forms/NAME` asks for it.

- **The console from 768 px up draws no top bar inside an app** (#36112), except while the
  design mode is on: its own bar then takes the top slot, on every route of the app (#36362,
  `ui/packages/app-shell/src/layout/DesignModeBar.tsx`). Search and the account menu are in
  the sidebar, whose top left is the home key (`data-testid="home-key"`) from 1024 px up and the
  bell from 768 to 1023 px or where the workbench is not served (#46560), a collapsed sidebar is
  hidden rather than an icon rail, and header crumbs exist only from 640 to 767 px. From 1024 px
  up no bell is drawn: the key's red dot says that something waits, its tooltip how many, and
  the inbox is the home's Notifications entry. The narrower window's bell opens the inbox as a
  page;
  the inbox panel is the narrow screen's (#36741). A list row's actions are its right-click
  menu (`data-testid="row-context-menu"`, #35554), with no `⋯` button at rest.

- **A fresh organization's Home carries a first-run checklist for the administrator; no
  dialog opens over any page.** Until objectstack#30206 a one-time "Set the default
  currency" / system timezone dialog sat over the first page an administrator opened. It
  is gone: the same questions are rows of a card at the top of `/home`
  (`ui/apps/console/src/pages/settings/FirstRunChecklist.tsx`,
  `data-testid="first-run-checklist"`), shown only to a session that may write
  `localization`, and it writes nothing until a row's own Confirm. Studio, Setup and app
  pages open with nothing in front of them. A screenshot of Home on a fresh DB shows the
  card above the page's sections; its close button
  (`data-testid="first-run-checklist-dismiss"`) hides it for that organization and user in
  that browser's `localStorage` (`os:first-run-checklist:<org>:<user>`). ⛔ Do not score a
  Home clause FAIL because the card pushes the page's sections down.

- **`objectstack verify --rls` is a separate invocation — bare `verify` prints no RLS
  section at all.** `runRlsProofs` runs only behind the flag
  (`packages/cli/src/commands/verify.ts`: `rls: Flags.boolean({ default: false })`, the
  proofs sit inside `if (flags.rls)`, and the report prints `if (rls)`). **Check:** the
  last block of a bare run is the CRUD summary — `── 15 verified, 0 gaps, 0 FAILED, 1
  needs-fixture, 8 skipped` on stock showcase — with no `PROVEN`/`HOLES` line anywhere.
  Adding `--rls` appends the RLS block. ⛔ Do not cite plain `verify` output as the
  oracle for an RLS clause — that run never consulted one.

  **The discriminator is the PRESENCE of a `PROVEN`/`HOLES` line, never its digits.**
  The counts move with the seed set and are recorded here only as the shape to expect:
  the CRUD tail read `15 verified` through 2026-08-18 and `16` on 17.1.0 because
  the showcase gained one object (`client-brief.object.ts`, added between the two sweep
  subjects), and reads `15 verified … 1 needs-fixture, 8 skipped` again by 2026-10-01
  (QA run #21056, re-measured for #21060): one object moved from verified to skipped,
  the 24-object total unchanged. A run whose digits differ has a different seed, not a
  regression. Re-derive the number, do not file it.

  ⚠️ **The `--rls` block prints TWO summary lines in DIFFERENT units — do not compare
  them.** `formatRlsReport` (`packages/verify/src/rls.ts`) emits a per-persona
  `── <n> PROVEN (<n> consistent, <n> HOLES) · <n> NOT PROVEN (…)` for the probe
  persona, then — once position personas have run — a total line
  `══ all personas: … [unit: one object × persona probe]`. The first counts OBJECTS for
  one persona; the second counts object × persona PAIRS across all of them, and the
  source stamps that unit into the line precisely so the two are not read as one number
  moving. Measured on 17.1.0: the total line reads
  `all personas: 38 PROVEN (38 consistent, 0 HOLES) · 226 NOT PROVEN`, alongside
  `9 of 9 declared position(s) probed`; re-measured 2026-10-01 (#21060), the total line is
  unchanged and the positions read `10 of 10` — the showcase declares ten positions
  now (digits only, as above). An older note here recorded
  `20 PROVEN … over 23 objects` — that was the per-persona line, so it is **not
  comparable** to the total rather than merely stale. Name which of the two lines you
  are quoting whenever you cite either.

- **Playwright's chromium build must match the one the container installed — today it
  does, and the `/opt/pw-browsers/chromium` alias is the launch path that survives when it
  stops.** `@playwright/test` 1.63.0 (the `^1.63.0` `examples/app-showcase/package.json`
  declares, the only version in the store) resolves chromium build **1243**, and
  `/opt/pw-browsers` now holds `chromium-1243` / `chromium_headless_shell-1243`, with the
  `chromium` alias resolving into `chromium-1243` (QA run #25812 at `6679644a`; re-read at
  `cc378e93`). Earlier images held only build 1194, and every launch died until the run
  passed the alias explicitly. `playwright-core` sits only in the pnpm store (there is no
  root `node_modules/playwright-core`), so the check reads it there.
  **Check:**
  `grep -A2 '"name": "chromium"' node_modules/.pnpm/playwright-core@*/node_modules/playwright-core/browsers.json`
  against `ls $PLAYWRIGHT_BROWSERS_PATH`. While the builds agree, the stock
  `examples/app-showcase/playwright.config.ts` (no `executablePath`) launches as it is.
  When they disagree, every test dies at browser launch and the error names the
  **headless-shell** variant it wanted (`Executable doesn't exist at
  .../chromium_headless_shell-NNNN/...`), which is the signature to recognise. Then pass
  `launchOptions.executablePath=/opt/pw-browsers/chromium` (for the smoke,
  `OS_TEST_CHROMIUM_EXECUTABLE_PATH=/opt/pw-browsers/chromium`, which the config reads since
  #21060) and the same specs pass. ⚠️ Use that **alias**, never a versioned
  `chromium-NNNN/...` path beneath it: `/opt/pw-browsers/chromium` is a symlink maintained
  by the image build, so it follows the image from one build to the next, while a
  versioned literal stops existing the moment the image moves — and a dead path copied
  out of this section is the `absence-inference` trap one level up.
  **The discriminator is uniformity:** a launch/environment failure
  takes down the whole run at once (`showcase-smoke.spec.ts` generates one test per
  `SURFACES` entry — 50 today, so "50 failed" means all of them), while a product defect
  fails selectively. ⛔ Do not file a whole-run red as a product defect before checking
  the browser resolved.

- **`?id=` on `/api/v1/meta/app` keys on the app NAME, never the package id.** The filter
  matches `a.name === id` against the App document's identity (`packages/rest/src/rest-server.ts`),
  and App declares no `id` of its own. `?id=com.example.showcase` (the package id, from
  `objectstack.config.ts`) returns `{"items":[]}` — which reads exactly like "the app
  metadata is gone", the highest-value false P0 shape there is. Real names: `showcase_app`
  (showcase), `setup` / `account` (the platform built-ins a stock boot registers). ⚠️
  **An empty `items` has two distinct causes** — a wrong spelling, or an app that is
  genuinely not registered. `studio` is the standing instance of the second cause: the
  App document is defined (`packages/platform-objects/src/apps/studio.app.ts`) and
  packaged (`packages/apps/studio`, `com.objectstack.studio`), but **no stock boot loads
  it, by design** — both boot paths skip it with the identical note, "`@objectstack/studio`
  is intentionally NOT default-loaded — the console ships a dedicated Studio surface at
  `/_console/studio/<pkg>`, so Studio no longer needs to exist as a navigable
  app tile" (`packages/plugins/plugin-dev/src/dev-plugin.ts`, the ADR-0048 app-package
  loop; `packages/cli/src/commands/serve.ts`, same loop — both register only
  `@objectstack/setup` and `@objectstack/account`). The bare package address lands on
  its 概览 Overview; the old pillar segments only redirect (`studioPillarRedirectModel.ts`). So `?id=studio` is legitimately empty
  on every stock boot, not just on the showcase, and a stock admin list is
  `["showcase_app","setup","account"]`. ⛔ Do not file the absence as a missing built-in,
  and do not install the package to "restore" it — that changes what the boot ships.
  **Check:** fetch `/api/v1/meta/app` with no query first and read the names it actually
  returns, then filter.

- **The showcase's self-pinging connectors dial the self-URL the artifact was COMPILED
  with — on a `--no-compile` boot an exported `OS_PORT` does not move it, and the symptom
  impersonates an egress block.** The showcase's REST/OpenAPI connector instances point at
  the running server itself, resolved by `resolveShowcaseSelfUrl()`
  (`examples/app-showcase/src/system/self-url.ts`) in this order: `SHOWCASE_SELF_URL` →
  `OS_PORT` → `PORT` → the literal `http://127.0.0.1:3000`. Those are environment reads
  made when the config is evaluated, which for the served connectors is the compile into
  `dist/objectstack.json`. A default `os dev` compiles under the boot's own environment
  first (#26130; the `compile` flag of `packages/cli/src/commands/dev.ts`, default on), and
  exports its `-p` for that compile (`portFlagEnv`, `packages/cli/src/utils/port-contract.ts`),
  so a default boot dials its own port. A `--no-compile` boot serves the artifact as last
  built, which is the behaviour `self-url.ts`'s header documents: its connectors dial the
  port that compile saw — `3000` when it saw none, another runner's when another runner
  compiled last. Measured at `e0ce1b52`: an artifact compiled with no `OS_PORT`, booted
  `--no-compile -p 41781` with `OS_PORT=41781` exported, failed the
  `showcase_declarative_connector_ping` run with
  `connector_action(showcase_status_api.request) failed: fetch failed`, and
  `GET /api/v1/meta/connector/showcase_status_api` answered `baseUrl`
  `http://127.0.0.1:3000` (QA runs #33048 and #33093 met the same).
  ⚠️ **That string is not evidence of a sandbox network restriction**, and reading it as
  one is the expensive mistake: the module's own header records that #7516 burned a run
  proving it was an address problem by putting a TCP forwarder on 3000.

  **Two routes work, each measured at `e0ce1b52`; only the first is safe on a shared
  checkout.**
  1. **Compile in a private copy.** Make the scratch copy the `rsync` entry below
     describes, and boot the COPY without `--no-compile`, with `OS_PORT=<port>` exported
     beside `-p <port>` and `--no-watch`: `os dev` compiles into the copy's own
     `dist/objectstack.json`. With `-p 41782` the ping run completed, the
     metadata read answered `http://127.0.0.1:41782`, and the tree's
     `dist/objectstack.json` was byte-identical before and after (`-p 41786` with
     `OS_PORT` unset measured the same).
  2. **The default compile on the tree**, the canonical line without `--no-compile`: with
     `-p 41785` the ping completed and the metadata read answered `41785`, but the boot
     rewrote the tree's `dist/objectstack.json` with that port baked in, so every later
     `--no-compile` boot on the tree dials it. ⛔ Only on a checkout no other runner boots.

  ⛔ Exporting `OS_PORT` or `SHOWCASE_SELF_URL` for a `--no-compile` boot is not a fix:
  neither is read until the next compile.

  **A held port moves the boot, not your shell's `OS_PORT`.** When the requested port is
  in use, `os dev` takes the next free one before it compiles and says so twice:
  `⚠ Port <port> is in use — serving on <next> instead.` at the top of its log, and
  `↪ server bound to port <next> (requested <port>)` once it listens
  (`formatDevPortShiftNotice()` in `packages/cli/src/commands/serve.ts`, then
  `packages/cli/src/commands/dev.ts`'s listening handler). The compile
  follows the shifted port, so the connectors still reach the boot (41783 held: served on
  41784, metadata `41784`, ping completed, at `e0ce1b52`), but the runner's shell keeps
  the `OS_PORT` it exported, and that port answers whatever holds it. **So:** read the
  port from the boot log's `server bound to port` line, or confirm no shift was printed,
  before the first request.
  ⚠️ **A restart issued while the old server still listens is a second server, not a
  restart.** The shift does not refuse a boot whose `-d` names the file DB the holder
  serves: measured at `895783a1`, a second `os dev -p 41900 -d file:RUN/data.db` beside a
  live boot on 41900 with the same DB printed both shift lines, served 41901, and read
  the SSO provider the first boot had registered, so two servers wrote one database. Only
  the log says so; the runner who did not read it drives the old one on the old port.
  **So:** stop the old group and confirm `lsof -ti tcp:PORT` prints nothing (the
  container has `lsof`, not `ss`: the `ss` entry below) before the next boot on that port.

  **Check:** before scoring any connector clause, prove where the live dispatch lands:
  create a `showcase_task`, read the `showcase_declarative_connector_ping` run it fires
  (`GET /api/v1/automation/showcase_declarative_connector_ping/runs`), and confirm it
  completed with a `ping.body` whose uptime matches THIS boot, not another server's. On
  every boot measured at `e0ce1b52` the metadata read above agreed with the dispatch, but
  the dispatch stays the proof. ⛔ Nor `GET /api/v1/automation/connectors`: that route
  lists registry descriptors — `name`, `label`, `type`, `description`, `icon`, `origin`,
  `state`, `degradedReason`, `actions` (`getConnectorDescriptors()`,
  `packages/services/service-automation/src/engine.ts`) — and carries no `baseUrl` at all.
  An older reading does not hold: QA run #25817 at `6679644a`, before #26130 made the
  compile the `os dev` default, measured an exported `OS_PORT=41302` reaching the live
  dispatch while the metadata read answered `3000`; at `87330e89` and `e0ce1b52` a
  `--no-compile` boot fails the dispatch instead. If the ping does not complete, or its
  uptime belongs to another server, the fixture is misconfigured, not blocked. ⛔ Do not
  record a connector clause as `blocked(environment)` on the strength of `fetch failed`
  alone.

- **Package-authored scheduled work runs on a stock boot: `schedule` and `time_relative`
  flows bind and packaged `defineJob`s are scheduled unless you export
  `OS_AUTOMATION_SCHEDULED_WORK_ENABLED=false`.** The switch is an environment read,
  `readScheduledWorkSwitch()` / `resolveScheduledWorkPolicy()` in
  `packages/types/src/env.ts`: unset is on, in every tenancy posture; `false` / `0` / `off` /
  `no` (case-insensitive) is off; any other value, empty included, is off too and is
  reported with the value quoted. Every binder reads that one answer — the automation
  engine's trigger bind and its `/_status` row
  (`packages/services/service-automation/src/engine.ts`), the schedule trigger
  (`packages/triggers/trigger-schedule/src/schedule-trigger.ts`), and AppPlugin's
  declarative-job loop, which logs `declarative jobs NOT scheduled — …` when it is off
  (`packages/runtime/src/app-artifact-handlers.ts`). It does not gate platform-internal
  jobs (approvals escalation, the lifecycle Reaper, the messaging dispatch loop).
  **What it changes for a run:** on the showcase, `showcase_scheduled_digest` runs once a
  minute, so inbox and run rows arrive while you work. **Fix:** a run whose clauses count
  rows or runs exports `OS_AUTOMATION_SCHEDULED_WORK_ENABLED=false` before the boot, beside
  `OS_PORT`, and its record says so. **Check:** the boot banner. With the switch off it
  prints `1 flow declares a 'schedule' trigger but is NOT bound — disabled by deployment
  policy …: showcase_scheduled_digest` (the same line for `time_relative`:
  `showcase_task_due_reminder`), and `GET /api/v1/automation/_status` answers
  `bound: false` with that reason. ⛔ Do not score a clock-driven clause on such a boot,
  and do not file the unbound flow: it is the deployment policy working, not a trigger
  defect. Records from before this default changed read the other way round.

- **A package install lands in the install ledger of the boot's `OS_HOME` — and the
  canonical boot sets none, so it writes into the shared tree; boot every item that
  installs a package with its own `OS_HOME`, or from a scratch copy of the app.**
  install-local (the door `os package install` calls, `POST /api/v1/marketplace/install-local`)
  caches each installed manifest in `<OS_HOME>/installed-packages/` when `OS_HOME` is set,
  and otherwise in the server's **working directory**, `.objectstack/installed-packages/`
  (`resolveInstalledPackagesDir()` in `packages/cloud-connection/src/local-manifest-source.ts`;
  the CLI mounts the plugin with no `storageDir`). So a boot started in
  `examples/app-showcase` with no `OS_HOME` writes into the checked-out tree, and every
  later such boot from that tree re-registers the package (QA run #33025 met it through
  `os package install`). A boot with `OS_HOME` set copies the tree ledger's entries into its
  own once on first boot unless it is an `os dev --fresh` run, so check the tree ledger is
  empty before relying on the home. `OS_STORAGE_LOCAL_ROOT` moves nothing here.
  `DELETE /api/v1/marketplace/install-local/<id>` deletes the entry's ledger file (#23163
  removed a CRM manifest from the tree that way). **Check:** `ls
  examples/app-showcase/.objectstack/installed-packages/` after the install leg — any
  file there means the install escaped. ⚠️ `git status` cannot see it: `.objectstack` is
  in the root `.gitignore`, so a clean status is no evidence either way. Items this applies to:
  `platform-core.marketplace-install-local-lifecycle` and
  `platform-core.marketplace-console-honesty`.

  **An installed-local package leaves through its own door, not `/packages`.**
  `DELETE /api/v1/packages/<id>` treats it as read-only, shipped by the deployment, and
  answers **422 `WRITABLE_PACKAGE_REQUIRED`** with nothing removed;
  `DELETE /api/v1/marketplace/install-local/<manifestId>` removes the cached manifest and
  withdraws the package from the running kernel at once (header of
  `packages/cloud-connection/src/marketplace-install-local-plugin.ts`). Measured at
  `895783a1` on one scratch package installed through `POST /api/v1/marketplace/install-local`:
  the `/packages` delete answered 422, the install-local delete answered 200 with its
  `cleanups`, `GET /api/v1/packages/<id>` then answered 404 and the ledger directory was
  empty, with no restart. That door refuses with **409 `RESOURCE_CONFLICT`**, removing
  nothing, while the package's paired `<id>.custom` is installed or another package extends
  an object it owns (read from the same header, not driven): remove the pair or the
  extending package first. ⛔ Do not restart with the cached manifest moved aside to drop a
  package: that edits the ledger behind the runtime, and the door does it.

- **A per-boot `-d file:…` database does NOT isolate the showcase's upload root or its
  external datasource either — the same class as the install-local entry above.** Two
  more paths resolve against the server's working directory: the local storage root,
  whose settings-manifest default is `./.objectstack/data/uploads` unless
  `OS_STORAGE_LOCAL_ROOT` is exported (only `--fresh` sets it, to its own temp home:
  `packages/cli/src/commands/dev.ts`), and the showcase's external datasource file
  `.objectstack/data/showcase_external.db`
  (`examples/app-showcase/src/system/datasources/showcase-external.datasource.ts`). So a
  tree boot with only `-d` writes uploads into `examples/app-showcase/.objectstack/data/uploads/`
  and creates `showcase_external.db` beside it, and even a boot that writes neither leaves
  `.objectstack/data/` behind, empty. All of it is git-ignored, so a clean `git status` is
  no evidence (QA runs #26456, #26476 and #26481 met all three). **Fix:** export
  `OS_STORAGE_LOCAL_ROOT=/tmp/RUN/uploads` beside `OS_PORT` for any item that uploads, and
  boot from a scratch copy of the app for any item that writes the external datasource.
  An empty `.objectstack/data/` left by a tree boot is harmless and is not the
  installed-packages trap.

- **On a shared checkout, boot with `--no-compile`: a default `os dev` rewrites the app's
  `dist/objectstack.json` that every other runner on the tree serves — `--fresh` does not
  isolate it either.** Since #26130 `os dev` compiles `objectstack.config.ts` into
  `<cwd>/dist/objectstack.json` before it starts whenever a config exists (the `compile`
  flag, default on; `devCompilesAtBoot()` in `packages/cli/src/utils/dev-compile-at-boot.ts`),
  under that boot's own environment, and its watch loop recompiles into the same file on a
  source save (`startWatchRecompile()` in `packages/cli/src/commands/dev.ts`). The path
  resolves against the server's working directory, not `OS_HOME`, so the boot line many
  items carry in `fixtures.requires`, `pnpm dev -- --fresh -p PORT --seed-admin`, writes
  `examples/app-showcase/dist/objectstack.json` on every boot, and two runners booting it
  concurrently rewrite the artifact under each other. **So:** when other runners share the
  tree, boot once with the compile beforehand to bring the artifact current, then boot every
  run with `--no-compile` added to that line (the root `pnpm dev` forwards its arguments to
  the showcase's `objectstack dev`), or as
  `pnpm -C examples/app-showcase exec objectstack dev --fresh --no-compile -p PORT`.
  `--no-compile` serves the existing artifact as built; it still compiles when the artifact
  is missing, and warns at boot when the artifact is older than the sources. "As built"
  means under the environment of whichever run compiled it last, not this boot's: every
  value the config reads from the environment at compile time is that run's, which is how
  a `--no-compile` boot in QA run #33025 sent the showcase's self-pinging connector to
  another runner's port (the connector entry above names the routes that work). Add
  `--no-watch` too while anyone may edit the app's sources: `--no-compile` stops only the
  boot compile, not the watch loop's recompiles. This one rule covers every item whose
  `fixtures.requires` carries that boot line; an item need not repeat it (QA run #27481).

- **`ss` is not installed in these containers — read liveness with `curl`, never a socket
  table.** `ss` and `netstat` are both absent (`command not found`); `lsof` and `fuser`
  are present. The trap is that the usual spelling hides the cause: `ss -ltn | grep`
  sends the error to stderr and prints nothing, so a **live** server is indistinguishable
  from a dead one — empty stdout, exit 1, no clue why. **Check instead:**
  `curl -s -o /dev/null -w '%{http_code}' http://localhost:PORT/api/v1/health` (substitute
  the real port). This is "zero hits needs a positive control" applied to one tool: a
  negative from a command that never ran is not evidence.

- **`rsync` is not installed in these containers — copy a scratch app with `tar` or `cp -a`.** QA run #24841 met it.
  ⚠️ A plain copy of `examples/app-showcase` outside the tree does not boot: pnpm links the
  app's workspace dependencies relatively (`node_modules/@objectstack/cli` →
  `../../../../packages/cli`), so in the copy they point at nothing and the binary dies
  with `Cannot find module …/@objectstack/cli/bin/run.js` (QA runs #33048 and #33096).
  **So:** copy the app into `WS/examples/<app>` and symlink `WS/packages` and
  `WS/node_modules` to the tree's, or replace the copy's `node_modules` with an absolute
  symlink to the tree's `examples/app-showcase/node_modules`.

- **A SIGTERM to the `pnpm` wrapper does not stop the server under it — start a
  backgrounded boot with `setsid` and stop its process group.** The canonical boot (in the
  `--no-ui` entry below) is `pnpm -C … exec objectstack dev …`: pnpm spawns `os dev`, which
  spawns `serve --dev` (`packages/cli/src/commands/dev.ts`). `os dev` forwards a SIGINT or
  SIGTERM sent to its own pid to that child (its `process.on('SIGTERM', …)` handler calls
  `beginShutdown()` of `ServeRestartCoordinator`, `packages/cli/src/utils/dev-restart.ts`),
  but nothing forwards one sent to pnpm, so `kill` on the pnpm pid leaves the `serve`
  grandchild listening. Both runners of the 18.0 sweep's round 3 met it (wave anchor
  #24579 §6). Measured at
  `46bb5e3e54` with a stand-in tree, `pnpm -C examples/app-showcase exec node parent.js`
  where `parent.js` forwards SIGTERM to an HTTP child as `os dev` does: two seconds after a
  SIGTERM to the pnpm pid the child still answered 200, and a SIGTERM to the process group
  stopped all four processes. ⚠️ `$!` is not the group id: a backgrounded `setsid` forks
  when the shell made it a group leader, so `$!` names a process that has already exited,
  and `cd APP && setsid … &` backgrounds the whole list, so its `$!` names a subshell
  (QA run #33092 met the second).
  **So:** `setsid pnpm -C … exec objectstack dev … > LOG 2>&1 &`; once the port answers,
  read the group from the listener, `PGID=$(ps -o pgid= -p "$(lsof -ti tcp:PORT)" | tr -d ' ')`;
  stop it with `kill -TERM -- -$PGID`, and confirm `lsof -ti tcp:PORT` then prints nothing.
  ⛔ Never stop a server by name (`pkill`), and never a group you did not start.
  ⚠️ Run that stop as a command of its own: the repo's PreToolUse hook
  `.claude/hooks/guard-process-kill.sh` refuses any one Bash command that runs `ps` and
  `grep` and also kills, judged over the whole command rather than per pipeline (its
  header says why), so a stop chained after a `ps … | grep` look at the process table is
  refused although its `kill` is group-scoped (QA run #26476 met it).

- **Address a boot as `http://localhost:PORT`, never `http://127.0.0.1:PORT` — the auth
  doors refuse that origin.** `POST /api/v1/auth/sign-in/email` sent to `127.0.0.1`, or
  carrying `Origin: http://127.0.0.1:PORT` to either host, answers **403
  `INVALID_ORIGIN`**, while the same request with `localhost` as host and origin answers
  200 (QA run #33081). A browser opened on `127.0.0.1` sends that origin on every sign-in.
  With curl, an empty request header takes a `;`: `-H 'If-Match:'` sends no `If-Match` at
  all, and `-H 'If-Match;'` sends it empty (curl 8.5.0, QA run #33081).

- **Console session auth is a bearer token in `localStorage`, and a form sign-in ALSO
  sets a cookie — you need both halves.** The console's auth client stores the session
  under `auth-session-token` (objectui `packages/auth/src/createAuthClient.ts`:
  `TOKEN_STORAGE_KEY = 'auth-session-token'`) and sends it as an `Authorization` header;
  its own metadata-client note says outright that *"there is no session cookie"* for that
  path. Two consequences, and each has already misled a round on its own:
  1. **A `clearCookies()` gesture expires nothing.** The bearer token survives it, so the
     shell keeps rendering fully authed data — which reads exactly like the "dead shell
     serving stale data as if authed" failure the console-login item warns about, and
     nearly produced a false P0. **Check:** after the gesture, an in-page
     `fetch('/api/v1/meta/app?id=showcase_app')` still answers **200**. True expiry is
     server-side: `POST /api/v1/auth/sign-out` (clearing `localStorage` is the
     client-side equivalent); after either, the same fetch answers **401**.
  2. **The cookie is not decorative — some routes need it.** `better-auth.session_token`
     is set by a real form sign-in, and the storage family resolves its caller through
     better-auth's own `getSession` (`resolveSessionData` in
     `packages/runtime/src/security/resolve-session-principal.ts`) rather than the REST
     bearer seam. So a session driven with the localStorage token alone gets **401
     `AUTH_REQUIRED`** from `POST /api/v1/storage/upload/presigned` while
     `GET /auth/get-session` on the same page returns 200 — a convincing fake "avatar
     upload is broken". Studio's packaged-action switch (`action-ledger-switch`, on a
     read-only app's vendor action) is built the same way: its
     `GET /api/v1/data/sys_metadata_activation` load and its
     `POST /api/v1/actions/_activation/<object>/<action>` toggle are bare `fetch`es with
     `credentials: 'include'` and no `Authorization` header
     (`ui/packages/app-shell/src/views/setup/packagedActionLedger.ts`), so a token-only
     session should expect no switch and a `role="alert"` line ending
     `activation ledger HTTP 401` instead. That is read from source; QA run #27409 measured
     the shape on the Packaged Automation page (`automation:packaged`), which retired with
     ADR-0146 D11, and Setup's Packaged Actions page (`automation:packaged-actions`) retired
     with objectstack#34724: a bookmark of either now opens Studio
     (`packagedAutomationStudioPath` / `packagedActionsStudioPath`,
     `ui/packages/app-shell/src/views/studio-design/setupMetadataRedirect.ts`), where each
     packaged item's switch is. ⛔ Do not drive any storage/upload surface or the action
     switch from an injected token: **sign in through the form** so both halves exist.

- **A stock showcase boot refuses self-registration — no item can mint a member by
  "fresh sign-up".** The showcase declares no `auth.audience`, so its posture is the
  `invite_only` default (`packages/plugins/plugin-auth/src/audience-posture.ts`:
  `resolveAudience` — undeclared ⇒ `invite_only`; the migration entry
  `audience-posture-default-invite-only` records the flip), and
  `POST /api/v1/auth/sign-up/email` that presents no pending invitation — an address alone
  included — answers **`403 SELF_REGISTRATION_CLOSED`** (`decideAudienceAdmission` in the same file; the code
  is in the ADR-0112 ledger, `error-code-ledger.zod.ts`). QA run #21056 met it on every
  member persona it needed. Two doors mint one instead:
  1. **Invite, then sign up presenting the invitation.** As admin,
     `POST /api/v1/auth/organization/invite-member` with `{"email": "EMAIL", "role": "member"}`,
     and keep the `id` it answers: the following `sign-up/email` sends it as `invitationId`
     beside the email (`{"email": "EMAIL", "password": "…", "name": "…", "invitationId": "ID"}`).
     Under `invite_only` a sign-up is admitted only by the invitation it presents, pending,
     unexpired and addressed to that email
     (`packages/plugins/plugin-auth/src/presented-invitation.ts`); the address alone answers
     the same 403.
     ⚠️ **The sign-up joins no organization.** A sign-up admitted by the invitation it
     presents is not bound to the Default Organization while its address is unverified
     (`settleMembership` in `packages/plugins/plugin-auth/src/auth-manager-membership-admission.ts`),
     and the invitation stays `pending`. The persona joins by accepting it, and accepting,
     declining and listing need a verified address on every deployment
     (`packages/plugins/plugin-auth/src/invitation-accept-verified-email.ts`): an unverified
     persona's accept and decline answer `403
     EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION`, its
     `list-user-invitations` answers `403 EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION`, and
     `get-invitation` answers. So verify the persona first through the verification mail
     (`POST /api/v1/auth/send-verification-email`, then open its link; the mail transport has to
     be live), then, signed in as itself, send
     `POST /api/v1/auth/organization/accept-invitation` with `{"invitationId": "ID"}` (the `id`
     the invite-member call answered). Acceptance writes the membership with the invitation's
     role and the invitation reads `accepted`. Without a live mail transport this door mints no
     member: use door 2. **Check:** read the persona's `sys_member` row (`role`) before scoring a
     role-gated clause, never the invitation you sent.
  2. **Admin create.** `POST /api/v1/auth/admin/create-user`, which answers
     `mustChangePassword: true` by default
     (`packages/plugins/plugin-auth/src/admin-user-endpoints.ts`, `runAdminCreateUser`);
     have the persona `POST /api/v1/auth/change-password` before driving it.

  The worked example is the shared recipe `search:qa-contributor-bound-member`
  (`areas/search.json`), whose `requires` carries the invite ahead of its step-1 sign-up;
  `node scripts/qa/qa-fixture.mjs contributor-member` replays it in one command, and
  `--position NAME` binds one more position through the same `sys_user_position` write
  after the subset proof (`--position showcase_finance` mints the approvals persona, a
  pending approver on the invoice sign-off).
  Wherever an item still says "fresh sign-up", read it as an identity minted one of these
  two ways. ⛔ Do not record a member clause `blocked(fixture)` on the strength of the 403,
  and do not file it: the refusal is the posture working. The seeded demo personas
  (`examples/app-showcase/src/security/demo-personas.ts`, password `showcase123`) are
  loginable already, but they hold fixed positions, so they fit only where an item names
  them.

- **A cold tree cannot boot the app from the console-build recipe alone.**
  `pnpm console:build` builds the **console** and the packages it depends on, not the
  framework CLI. On a fresh tree `packages/cli` has no `dist`, and the bare binary
  then answers `Error: command dev not found` (exit 2) — a message that names neither the
  cause nor the fix. **Check:** `node scripts/check-dev-prereqs.mjs`; it reports every
  package whose declared `dist/` entry point is missing, and exits non-zero. **Fix:
  `pnpm build`** — that is what the guard itself prescribes, and it is what turns the
  guard green. ⛔ A targeted `turbo run build --filter=@objectstack/cli...
  --filter=@objectstack/example-showcase...` is **not** enough: it makes the `objectstack`
  binary resolve `dev`, but measured here it still left 8 of 67 packages unbuilt, so
  `check:dev-prereqs` stays red and `pnpm dev` still refuses to boot. Note the root
  `pnpm dev` script runs that guard **before** booting, so a runner who uses `pnpm dev`
  gets the diagnostic and the fix; the cryptic `command dev not found` only appears when
  the bare binary is invoked directly.

- **`--no-ui` is a flag of `serve` and `start`, NOT of `dev` — boot flags are not portable
  between the three, in either direction.** Measured on `main` at `736cfb14` by reading
  each command's own `--help` FLAGS block:

  | boot command | console flag | `--artifact` |
  |---|---|---|
  | `os dev` | `--ui` — **no negation**, so `--no-ui` is a parse error | `-a, --artifact` |
  | `os serve` | `--[no-]ui` | ⛔ not a flag here |
  | `os start` | `--[no-]ui` | `-a, --artifact` |

  `dev` is the odd one out on `ui`, which is why the flag gets carried across to it:
  `objectstack dev --no-ui` never runs — `Error: Nonexistent flag: --no-ui`, exit **2**.
  The absence is real and not a help-rendering artifact: `dev` *does* render
  `--[no-]compile`, `--[no-]restart` and `--[no-]seed-admin`, and in a single
  `dev --no-restart --no-ui` run the parser names only `--no-ui`. It cuts the other way
  too — `serve --no-ui --artifact <path>` rejects only **`--artifact`**. **Check:**
  `<cmd> --help`; the `--[no-]x` spelling in FLAGS is the only proof that `--no-x`
  parses. ⛔ Never copy a flag from a sibling command's line.

  **The canonical checklist boot is one invocation, and it makes no `ui` decision to get
  wrong** (the same line dogfood skill §0 prescribes — a checklist run wants the console):

  ```
  pnpm -C <abs>/examples/app-showcase exec objectstack dev --ui --seed-admin -p <port> -d file:/tmp/<run>/data.db
  ```

  `--ui` on `dev` is a no-op forwarder onto `serve`'s `default: true` (`dev` forwards
  `--ui` only when set, and never forwards a negation), so it is written out for intent,
  not effect. Use the line as-is and the off switch never comes up. On a shared checkout a
  run adds what the entries above name: `OS_PORT=<port>` and
  `OS_STORAGE_LOCAL_ROOT=/tmp/<run>/uploads` exported, and `--no-compile --no-watch` after
  `dev` (a boot without the uploads root wrote nine files into the tree's
  `.objectstack/data/uploads/`, QA run #33081). A run that scores a self-pinging connector
  boots a private copy that compiles instead (the connector entry).

  ⚠️ **Why this is briefed rather than left to the error message: backgrounded — which is
  how a runner boots a server — a rejected flag looks exactly like a server that booted
  and died.** The process is gone, nothing is listening, and the usage dump scrolls past
  in a log nobody reads until the first request times out — at which point the reader
  starts debugging the **application**, which was never started. Since #10181 the CLI
  says so in its own first line, ahead of the usage dump:

  ```
  objectstack: INVOCATION ERROR — Nonexistent flag: --no-ui. The command never ran: nothing was started and nothing is listening. Invoked as: objectstack dev --no-ui
  ```

  **So: when a backgrounded boot never answers, read the FIRST line of its log before
  touching the app** — `INVOCATION ERROR` means the parse failed and no application code
  ran. The same commit gave the other boot-lookalike a voice:
  `node packages/cli/dist/index.js` (the package `main`, a re-export barrel) now refuses
  by name and exits **1**, where it used to exit **0** in silence — the entry point is
  `packages/cli/bin/run.js`.

- **An `automated.ref` that names an `objectui` path resolves under `ui/` in this
  checkout.** objectui was imported into this repository: its specs and unit suites live at
  `ui/<path>` (`ui/e2e/live/*.spec.ts`, `ui/e2e/import-console/*`,
  and unit suites under `ui/packages/plugin-grid`, `plugin-gantt`, `plugin-calendar`,
  `plugin-form`, `fields`, `core`, `app-shell`; the import harness twin was retired on
  #25921), and the console builds from this tree with `pnpm console:build`.
  There is no pinned objectui revision any more. Some refs and
  `fixtures.knownGaps` written before the import still spell the path without `ui/`, or
  still say such a pin is not runnable from this checkout; read the first as `ui/<path>`
  and the second as stale. A jsdom unit suite runs from `ui/`, the objectui root, with
  `cd ui && pnpm exec vitest run --maxWorkers=2 packages/<pkg>/src/<file>.test.ts`. ⛔ Not
  `pnpm --filter @object-ui/<pkg> exec vitest run <file>`: that runs in the package
  directory, and the objectui vitest guard (`ui/scripts/vitest-invocation-guard.mjs`,
  which `ui/vitest.config.mts` calls) refuses any run whose Vitest root is not `ui/` (QA
  run #27409 met it). A live e2e spec
  runs from `ui/` with `pnpm test:e2e:live <spec>` against a live backend and the console
  dev server (`ui/playwright.live.config.ts` names both). Start that dev server with
  `DEV_PROXY_TARGET=http://localhost:<port>` so it proxies `/api` to your boot
  (`ui/apps/console/vite.config.ts`; the default is `http://localhost:3000`), never with
  `VITE_SERVER_URL`: that sends the console's calls cross-origin, and QA run #33096 saw an
  action-door POST answer 401 `UNAUTHENTICATED` that way and 200 through the proxy. The
  config sets no test timeout, so Playwright's 30 s default applies, and
  `studio-customize-journey.spec.ts` alone took 41 s on a loaded 4-CPU box: pass
  `--timeout=120000` (QA runs #33048 and #33096). Items whose `automated.ref`
  names an objectui spec **alongside** a framework pin (`packages/qa/dogfood/**`,
  `packages/objectql/**`) still score the two halves separately, never one for the other.

  **Two honest options, and the run record must say which it took:** (a) drive the item
  **by hand** in the browser against a live boot and score it as a manual browser run —
  the `automated` field does not make it exempt; or (b) run the pin from this checkout and
  cite that output, **naming the commit**. ⛔ Never record such an item as covered on the
  strength of the `automated` field alone: an unrun pin is a claim, not evidence — which
  is the same "ticking on a label" failure clause-grained acceptance exists to prevent.

- **The `group` posture is closed to deployments (ADR-0105 D1, amended 2026-12-23).**
  `OS_TENANCY_POSTURE=group` refuses the boot, so a leg an item names for a `group` boot cannot
  be run: record it as not applicable, and run its `isolated` twin where the item has one.

- **A walled boot is a fixture of its own: `os serve` boots `isolated` once the
  walled prerequisites are provisioned, and the stock showcase provisions only the first —
  the other two are environment variables the run sets.**
  18.0.0 boots a walled posture: under ruling record 6282882793 on the v18 epic it is
  published only after 18.x step 4 (#24580) has merged, and step 4 deleted the boot refusal
  (`walledPostureRefusal()` in `packages/cli/src/commands/serve.ts`). Of the builds published
  so far, only the `18.0.0-next.5` prerelease carries that refusal, as `main` did from
  `ae6bd1a6` until step 4: `next.0` to `next.3` predate it, and no `next.4` was published.
  So on 18.0.0
  `OS_TENANCY_POSTURE=isolated` (or the legacy `OS_MULTI_ORG_ENABLED=true`, which
  `resolveTenancyPosture()` in `packages/types/src/env.ts` reads as `isolated`) boots through
  `os serve`, and so `os dev` and `os start`. Through `os dev`, each prerequisite below
  refuses the boot with a FATAL naming itself when absent (QA run #24783 measured all three),
  so a refusal tells the runner what is missing, never that the posture is unsupported:
  1. the multi-org runtime **declared by the app**: `@objectstack/organizations` in the app's
     own `package.json` and installed there. Reachable only through `NODE_PATH` or a hoisted
     store is refused on purpose (ADR-0093 D5). `examples/app-showcase/package.json` now
     declares it (`workspace:*`), so a walled run boots the showcase from the tree with the
     posture and the two variables below exported — `OS_TENANCY_POSTURE`,
     `OS_PLATFORM_OWNER_EMAIL`, `OS_AUTH_MEMBERSHIP_POLICY` — and needs no scratch copy (QA
     run #25812 at `6679644a`). Before that, QA run #24783 booted a full scratch copy whose
     own `package.json` linked the runtime in; a copy that only re-exports the showcase's
     `objectstack.config.ts` still does not boot, because a package-file reference such as
     the OpenAPI connector's `spec: './src/system/connectors/status-openapi.json'` resolves
     against the root being served;
  2. `OS_PLATFORM_OWNER_EMAIL`, the deployment's platform administrators: first-registrant
     promotion is off under a wall;
  3. a declared membership policy, `OS_AUTH_MEMBERSHIP_POLICY` (for example `invite-only`).

  ⚠️ **A bare `os serve` in production mode judges none of the three until it has an auth
  secret.** Without `--dev`, and with `NODE_ENV` anything but `development`, `serve` composes
  the auth family only when `OS_AUTH_SECRET` (or a legacy spelling) resolves —
  `resolvePlatformAuthComposition()` in `packages/core/src/stack-auth.ts`, reason
  `no-secret` — and all three checks sit behind it: the multi-org runtime is loaded inside
  `serve.ts`'s auth-composition branch, the owner-email check runs in `AuthPlugin`'s `init()`
  (`packages/plugins/plugin-auth/src/auth-plugin.ts`), and the membership-policy gate skips a
  kernel with no `auth` service (`assertWalledMembershipPolicyDeclared()` in
  `packages/plugins/organizations/src/membership-policy-gate.ts`). With the secret unset the
  boot prints `⚠ AuthPlugin skipped — set OS_AUTH_SECRET …` and comes up
  `⚠ Server is ready — DEGRADED: missing core services: auth` (`printServerReady()` in
  `packages/cli/src/utils/format.ts`), not a FATAL: QA run #24783 measured it with
  `os serve --no-ui` from a scratch app, once with prerequisite 2 absent and once with
  prerequisite 3 absent. A production `serve` also needs a stable encryption key,
  `OS_SECRET_KEY` or a key file an earlier boot persisted; without one `LocalCryptoProvider`
  refuses the boot naming `OS_SECRET_KEY`
  (`packages/services/service-settings/src/local-crypto-provider.ts`). `os dev` needs
  neither: it spawns `serve --dev`, whose development boot falls back to
  `DEV_AUTH_SECRET_FALLBACK` (`resolveAuthSecret()`, same `stack-auth.ts`) and persists a key.
  `os start` hands its `serve` child an auth secret (its `--auth-secret` flag, the
  environment, or the `auth-secret` file it persists in its home directory) and opts the
  provider into a persisted key (`OS_CRYPTO_AUTOKEY`), in `packages/cli/src/commands/start.ts`
  — read from the code, not booted. **So:** boot a walled run through `os dev`, or give a bare
  `serve` `OS_AUTH_SECRET` and a stable key first. ⛔ Never read a DEGRADED walled boot as
  "the prerequisites are met", and never score a walled clause on it.

  **Walled personas come from the admin door.** The walled boot keeps self-registration
  closed: the showcase declares no `auth.audience`, so `POST /api/v1/auth/sign-up/email`
  answers **`403 SELF_REGISTRATION_CLOSED`** exactly as on a stock boot
  (`decideAudienceAdmission()` in `packages/plugins/plugin-auth/src/audience-posture.ts`; the
  entry "A stock showcase boot refuses self-registration" above). The operator (the seeded
  admin, the address `OS_PLATFORM_OWNER_EMAIL` names) mints every walled persona with
  `POST /api/v1/auth/admin/create-user` (`runAdminCreateUser()` in
  `packages/plugins/plugin-auth/src/admin-user-endpoints.ts`), then has each persona
  `POST /api/v1/auth/change-password` — but **first creates an organization and makes it
  current**: `POST /api/v1/auth/organization/create`, then `set-active` (the next entry).
  Under a wall Create User joins the new user to the operator's CURRENT organization as
  `member`, `invite-only` included, and an operator with no current organization is refused
  `400 NO_ACTIVE_ORGANIZATION` with no account created (PR #25626; QA run #25823 met it at
  `17f8217b`). To place personas in two organizations, switch the operator between them
  before each create. A persona that needs an organization of its own still creates one
  with `POST /api/v1/auth/organization/create` and switches to it with `set-active`. QA
  run #24783's reading — each persona landing with `membershipCreated: false` in no
  organization — predates that change.

  Measured at `45898dbf6`: a scratch app declaring the real runtime, booted by the built CLI
  under `isolated` with the other two set, mounted `Organizations`, answered
  `GET /api/v1/discovery` 200 and logged no system-write refusal. The seven walled
  e2e cases in `packages/cli/test/serve-organizations-*.e2e.test.ts` spawn that boot.
  **So:** score a walled clause's live leg on such a boot, and its pins as its item says.
  A run that does not provision the walled boot records the leg `blocked(fixture)`, naming
  this entry and the missing prerequisite — never `fail`, and never on a faked posture.
  Each item that carries such a leg names it in its own `fixtures.knownGaps`.

  **One command provisions it:** `node scripts/qa/qa-fixture.mjs walled-boot` (`--posture
  group` for the other wall; default `isolated`). It boots the showcase from this tree
  through `os dev --no-compile --no-watch` (so it serves an existing artifact as last
  compiled and writes nothing into it: the `--no-compile` entry above) on a free port and its own file DB
  under `/tmp`, with the three variables
  above exported (the operator is the `--seed-admin` address, the policy `invite-only`),
  waits for the ready banner, and proves the wall took rather than assuming it: it fails on a
  DEGRADED banner, and unless `GET /api/v1/auth/config` answers
  `features.multiOrgEnabled: true`, the posture asked for, and `degradedTenancy: false`. Then
  the operator creates an organization and makes it current (`--no-organization` skips
  that, for a clause about the no-organization state), so the operator token it prints mints
  walled personas through `admin/create-user` at once, each landing in that organization with
  `membershipCreated: true`. It prints one JSON object (port, operator token, organization,
  log path, the `Seeds:` row, which reads `not run this boot (multi-tenant-replay)` on a
  walled boot); `node scripts/qa/qa-fixture.mjs teardown --dir DIR` stops the boot it
  recorded and removes the directory. Proved on both postures at `8523ef9a` (#32168, after
  QA run #32135 listed the walled boot among the recurring fixture debt). The items that
  carry a walled leg reach the command through this entry, which they already cite.

- **An SSO item brings its own OIDC identity provider, and one command serves it.** No stock
  boot ships one, so a clause that needs a registered OIDC provider (the
  `identity-auth.sso-*` family) needs a local one. `@better-auth/sso` reads only a discovery
  document (`issuer`, `authorization_endpoint`, `token_endpoint`, `jwks_uri`) and the JWKS to
  register a provider. `node scripts/qa/qa-fixture.mjs oidc-stub` serves both on `localhost`
  from a detached process, with a per-run RSA key, and prints the register body; with
  `--register` (and `--base-url`) it registers the stub as the admin through
  `POST /api/v1/auth/admin/sso/register` and reads it back through
  `POST /api/v1/auth/admin/sso/get-groups-claim` (`--groups-claim CLAIM` sets the claim);
  `teardown --dir DIR` stops it. The boot needs `OS_SSO_ENABLED=true` exported: without it
  the register door answers **404 `SSO_REGISTER_FAILED`**. An `os dev` boot trusts
  `http://localhost:*` already (the `isDev` default in `packages/cli/src/commands/serve.ts`),
  so the stub's origin needs no `OS_TRUSTED_ORIGINS` there; a `serve` or `start` boot does
  need it, or the vendor refuses the loopback discovery URL (`discovery_private_host`, 400
  `SSO_REGISTER_FAILED` "not publicly routable"; read from source, not booted). Measured at
  `895783a1`: `--register` answered 200 and read the provider back on an `os dev` boot with
  `OS_TRUSTED_ORIGINS` naming another port and on one with none, and a boot without
  `OS_SSO_ENABLED` answered the register 404. ⚠️ The stub serves no sign-in: its authorize,
  token and userinfo endpoints answer 501, so a clause that needs a federated sign-in is
  still not driven by it, and its record says so.

- **A stock `single` boot holds exactly one organization, and no door mints a second; a
  walled boot mints them through the auth API.**
  `POST /api/v1/auth/organization/create` answers **`403 ORGANIZATION_CREATION_DISABLED`**
  wherever the effective posture enforces no organization wall (`beforeCreateOrganization`
  in `packages/plugins/plugin-auth/src/auth-manager.ts`, the same derivation `/auth/config`
  publishes as `features.multiOrgEnabled: false`; pinned by
  `packages/plugins/plugin-auth/src/org-create-posture-gate.test.ts`), which is every stock
  boot: the stock showcase boots `single`. `sys_organization` offers no create over the
  data API (`apiMethods: ['get', 'list', 'update']`,
  `packages/platform-objects/src/identity/sys-organization.object.ts`). On a stock boot
  `POST /api/v1/auth/organization/set-active` therefore has the Default Organization, or
  null, to switch between. On a walled boot (the entry above) a signed-in user creates an
  organization with that same `POST /api/v1/auth/organization/create` and switches to it
  with `set-active`; the walled dogfood suites
  (`packages/qa/dogfood/test/wall-*.dogfood.test.ts`) create two that way. **So:** a clause
  that needs a second organization (an org switch mid-flow, organization A against B) is
  scored on a walled boot. On a stock boot record its live leg `blocked(fixture)` with this
  entry cited, and score what its pins prove. A run that stages the second organization
  with a system write (QA run #24560 did) scores a fixture of its own making, not a stock
  boot, and its record says so. QA runs #24560 and #24558 met the 403; the pin reports 25
  passed at `bfc1539fe0`.

- **One container builds one tree at a time: never run `pnpm build` and
  `pnpm console:build` together, and give the heavy steps a concurrency the shell's memory
  can hold.** `pnpm console:build` (`turbo run build:dist --filter=@objectstack/console`)
  runs `turbo run build` for `@object-ui/console` and everything it depends on in THIS
  checkout — `@objectstack/spec` and `@objectstack/client` among them, declarations
  included — so a `pnpm build` beside it writes the same `packages/spec/dist` from a second
  turbo process nothing serialises, and the spec's DTS pass races (the 18.0 sweep, #24579 §6,
  met it with the retired pin script, which built the same packages). The shell's cgroup is
  capped near 13.4 GiB (`memory.limit_in_bytes` read `14343688192` on the cgroup
  `/proc/self/cgroup` names, at `bfc1539fe0`), and the console build runs at turbo's default
  concurrency unless overridden. The 18.0 sweep's runner held both under that cap
  only at `--concurrency=2`, and the Tier 1 vitest pins only at `--maxWorkers=1`, and was
  killed with exit **137** otherwise (#24579 §6; QA run #24598's environment fingerprint
  records the settings that held; the OOM itself is not re-run here). **Fix:**
  `pnpm build --concurrency=2` first (it builds the console too); then
  `pnpm console:build --concurrency=2` (pnpm appends it to the turbo command), which after that
  build is a cache hit plus a copy; vitest one package at a time with
  `--maxWorkers=1`, and `packages/qa/dogfood` one file per invocation (QA runs #33081 and
  #33092: no OOM kill with four runners that way, repeated kills with eight at
  `--maxWorkers=2`). The worker cap is `--maxWorkers`: vitest 4 has no `--poolOptions`
  option and refuses it (`CACError: Unknown option --poolOptions`, vitest 4.1.12). ⛔ An
  exit 137 is the container's memory limit, not a failing test or a broken build — re-run
  narrower before reading anything into it.

  ⚠️ **A pin that type-checks against `@objectstack/spec` needs the spec built WITH
  declarations.** `OS_SKIP_DTS=1` skips the spec's `.d.ts` pass (`packages/spec`'s `build`
  script), and a pin that spawns `tsc` over a fixture importing `@objectstack/spec/api` then
  fails every case, control included, with `TS7016`: the `tsc` block of
  `packages/qa/dogfood/test/rest-route-generation-tombstones.test.ts` and the draft
  typecheck of `integration-system.external-schema-introspection` A2 (QA run #33081). Build
  the spec without `OS_SKIP_DTS` before scoring either, and read a `TS7016` there as the
  build, not the item.

- **`OS_TEST_TIERS` narrows `packages/cli`'s vitest population, and only that package's —
  a cli pin named under the wrong setting runs no test at all.** `scripts/nightly-tiers.mjs`
  is the one reader of the switch: unset (or `queue`) collects every test file EXCEPT the
  nightly tiers, `*.e2e.test.*` and `*.live.test.*`; `nightly` collects exactly those
  (`testFilesOnDisk()` in `packages/cli/vitest-tiers.ts`). `packages/cli` owns every tier
  file in the tree (`node scripts/nightly-tiers.mjs --packages`: 1 package, 83 files, at
  `bfc1539fe0`), so the switch moves nothing anywhere else. The 18.0 sweep met both
  directions: a `*.e2e.test.ts` pin (`serve-organization-record-page.e2e.test.ts`) collects
  nothing without `OS_TEST_TIERS=nightly` (QA runs #24556 / #24558), and with it set, 28 of
  the 29 cli files the Tier 1 rerun named ran 0 tests (QA run #24598, #24579 round 2).
  **Fix:** run a cli `*.e2e.test.*` pin in an invocation of its own with
  `OS_TEST_TIERS=nightly`, and every other cli pin without it. ⛔ A named file that collects
  no test is not a pass, and here it is not a stale ref either — re-run it under the other
  setting before fixing the item.

- **A pin run from a shell prints no line per file — a clause that asks for "the summary
  line per pin file" needs `--reporter=tree`.** A runner's shell is not a TTY, and there
  vitest's default reporter prints only the run's totals. Measured at `895783a1` (vitest
  4.1.12) on two `packages/types` pins, `env.test.ts` and `actions-door-answer.test.ts`,
  with stdin from `/dev/null`: the default run printed `Test Files  2 passed (2)` and
  `Tests  73 passed (73)` and no file line; `--reporter=verbose` printed one line per TEST
  (`✓ |local| src/env.test.ts > readEnvWithDeprecation > …`) and still no file line;
  `--reporter=tree` printed one per FILE, `✓ |local| src/env.test.ts (63 tests) 24ms` and
  `✓ |local| src/actions-door-answer.test.ts (10 tests) 9ms`, with its tests under each.
  **So:** add `--reporter=tree` to a pin run whose clause is scored per file, and quote
  those lines. A clause scored from the totals alone records that it was (all files
  passed, 0 failed), never a per-file reading it does not have.

- **`pnpm --dir APP exec CMD` runs CMD in APP, so a relative path you hand it resolves
  there, not in your shell's directory.** `os test`'s glob resolves against the process's
  working directory (`resolveGlob()` in `packages/cli/src/commands/test.ts`), so a
  scratch suite staged in `SCRATCH/qa/` and run as
  `pnpm --dir examples/app-showcase exec objectstack test 'qa/*.test.json'` from SCRATCH
  runs the showcase's own `qa/platform-smoke.test.json` instead. Measured at `895783a1`:
  that line printed `Running suite: Showcase platform smoke (Quality Protocol)`, while the
  app's binary by full path from SCRATCH,
  `<abs>/examples/app-showcase/node_modules/.bin/objectstack test 'qa/*.test.json'`, and
  the pnpm line with an absolute glob, `'SCRATCH/qa/*.test.json'`, both ran the scratch
  suite. **So:** run a staged suite with either of the last two, and read the
  `Running suite:` line before scoring. ⛔ A green run of the repo's suite is not a reading
  of the staged one.

- **A pre-release localhost npm registry (the `cli.scaffold-*` pre-release variant): three
  facts the recipe meets.** Measured at `895783a1` with verdaccio 6.11.2 installed into a
  scratch directory with `npm install verdaccio@6`:
  1. **Its npmjs uplink trusts this container's egress proxy only through the
     environment the shell already has.** The shell exports `NODE_OPTIONS` carrying
     `--use-openssl-ca` and `SSL_CERT_FILE`, which together make Node trust the proxy's
     certificate; a verdaccio started from that shell with only `NODE_EXTRA_CA_CERTS`
     removed proxied `GET /is-number` 200. Started with all three removed, the
     same request answered **404 `{"error": "no such package available"}`** and logged
     nothing at the default `warn` level: a failed uplink reads as a package that does not
     exist. **So:** start it from the shell as it is, never from a launcher that clears
     the environment.
  2. **A user comes from the registry's own door, and its token is the publish
     credential.** With the `htpasswd` auth plugin configured,
     `PUT /-/user/org.couchdb.user:NAME` with `{"name": NAME, "password": …}` answered
     `{"ok": "user 'NAME' created", "token": …}`; an `.npmrc` holding
     `//localhost:PORT/:_authToken=TOKEN` beside `registry=http://localhost:PORT/` then
     publishes. Pass it with `npm publish … --userconfig FILE`.
  3. **The default request-body limit refuses the large tarballs.** A 12 MB tarball
     answered **`E413 Payload Too Large`** at the default `max_body_size`, and published
     once `max_body_size: 100mb` was in the config. `cli.scaffold-first-run`
     fixtures.requires[1] records the `@objectstack/spec` and `@objectstack/console`
     tarballs answering 413 at the default.

  ⚠️ **And `npm publish` reads a bare relative tarball path as a GitHub shorthand.**
  `npm publish tarballs/x.tgz` (npm 10.9.9) ran
  `git ls-remote ssh://git@github.com/tarballs/x.tgz.git` and failed with exit 128;
  `npm publish ./tarballs/x.tgz` published (both measured with `--dry-run`). **So:** give
  every tarball path a leading `./`, or an absolute one.

- **`scripts/qa/qa-rollup.mjs` has a blind spot a runner meets at close-out.** Only a
  BARE area name classifies as an area: `classifySelector('platform-core')` answers `area`,
  while `area:platform-core` — the selector spelling `checklist-select.mjs` takes — answers
  `other`, so a record titled with it rolls up outside its area (16 records of 2026-10-16,
  #23926 among them, do). Title an area run with the bare name, `QA run · platform-core (…)`,
  as this sweep's records do. Its second page is read on the named `repos/OWNER/REPO` path
  (`onPathOf`), never the numeric `repositories/<id>` path GitHub's next link names, which
  this container's egress proxy refuses 403 — a 403 there says nothing about repository access.

- **A map view shows its records as a list under a "Map failed to load" banner here, because
  the default base style is unreachable — an environment fact, not a product defect.** The
  console's map uses `https://demotiles.maplibre.org/style.json` unless the view declares a
  style or the deployment sets `OS_CONSOLE_MAP_STYLE_URL`
  (`ui/packages/plugin-map/src/ObjectMap.tsx`, `DEFAULT_MAP_STYLE` and `drawnMapStyle`), and
  this container's egress proxy refuses that host
  (`curl https://demotiles.maplibre.org/style.json` → `CONNECT tunnel failed, response 403`,
  at `bfc1539fe0`). Since #25889 the map's `error` event unmounts the map and swaps it for
  the record list a browser without WebGL2 gets (`data-testid="map-style-fallback"`): an
  amber `role="alert"` banner, "Map failed to load (…). The records are listed below; …",
  with a "Try the map again" button, above a list labelled "Locations" holding one row per
  marker the search box leaves (`filteredMarkers`). There is no canvas and no marker
  element. QA run #24616 (`records-forms.view-type-gallery`) saw the older shape, a banner
  over a canvas that still carried the markers; QA run #27438 met the list.
  **So:** score the listed rows against the records that carry a location, and the search
  box against the list. ⛔ Do not file the missing tiles, do not read the banner as the map
  failing, and do not wait for markers on a canvas that is never drawn.

### Trap vocabulary (`traps` field)

| trap | what it fakes | counter |
|---|---|---|
| `hydration-race` | empty nav/list right after navigation | screenshot first; settle; then read DOM |
| `stale-console-bundle` | UI bug already fixed upstream in objectui | check against objectui HMR console / fresh build (skill §2). `packages/console/dist` is a gitignored copy that `pnpm build` never refreshes, so a console older than the tree, or a `/_console/` that answers 503 with "The ObjectStack Console is not built" and that remedy, reads "rebuild with `pnpm console:build`", never "console broken" |
| `stale-dist` | src edits with no runtime effect | rebuild package + restart before judging |
| `automation-input` | dead buttons / empty submits caused by the driver | ref-targeted clicks; native setter + input/change events |
| `shared-browser-tab` | drifting origin, foreign drafts | pin absolute origin; own port/DB (skill §0) |
| `seed-data-thin` | features with nothing to show; silent seed rejections | check row counts vs built artifact; read boot log |
| `single-datapoint` | charts "render" but prove little | prefer multi-bucket fixtures; note weakness in evidence |
| `dispatcher-vs-hono-route` | route exists in unit tests, 404s on the real server | oracle = live server trace, never simulated dispatch |
| `wrong-panel` | feature looks missing on a sibling surface | item's `steps` name the exact surface; check it |
| `wrong-persona` | admin privileges mask a guard | run guard checks as the non-privileged persona |
| `absence-inference` | a missing flag/key/script read as a missing capability | follow the forwarding chain to where the default is actually decided, before writing the finding down. A scaffold's bare `objectstack dev` still serves the console: `dev` forwards `--ui` only when set and never forwards a negation, and the default is decided one hop downstream by `serve`'s own `ui` flag (`default: true, allowNo: true`) — so absence means ON. ⛔ The off switch `--no-ui` is `serve`'s and `start`'s; `dev` has no such flag and rejects it (environment facts above) |
| `auth-state-leak` | a per-persona matrix scored against ONE identity — the previous persona's credentials survived the switch, so a gate reads as holding (or as fallen open) for a caller that never made the request | prove the identity server-side before each cell (the session row, or `GET /auth/get-session`), never from the gesture that was supposed to switch it; give each persona its own session. ⚠️ Both halves have to go: the console's `localStorage` bearer token survives a `clearCookies()` gesture and a form sign-in ALSO sets `better-auth.session_token` (environment facts above), so an "anonymous" or "non-admin" cell can silently still be the admin's |
| `cache-staleness` | a read answered from a cache instead of re-resolved: the row this run just planted or edited reads back unchanged, or one persona's body is replayed for the next | before scoring, confirm the response carries something this run set (the planted spelling, the new `audience`); re-fetch with a client of its own per persona rather than reusing a response. ⚠️ Two independent read doors disagreeing may be one door's cache rather than the drift the item is hunting |
| `eventual-consistency` | a deferred write read before it settles — an effect that has not landed yet reads as a refusal, and a state the reconciler is about to fill reads as durable | prove the state from its own record (the session row / session payload), never from the symptom you are about to test; prefer the durable producer over the racy one and record which the verdict rests on; re-read after a settle window before writing an absence down |
| `clock-skew` | a relative window resolved against a different instant than the expectation was computed from — a run that spans a rollover, or a server clock that is not the runner's | record the wall clock BEFORE the first request and derive every expectation from that one instant; reconcile each preset against a literal-window query computed from the same clock, and re-run any window whose boundary the run crossed |
| `timezone-boundary` | rows near midnight or a period edge landing on the other side of a calendar window, because the window is anchored in a different zone than the runner assumed | record the zone alongside the clock and compute the expected window in the zone the door resolves in; score against the literal-window query, never against an intuition about "today" |
| `silent-coercion` | a 200 that reads as the contract holding while the input was converted across types — or the predicate dropped entirely, so the request succeeds meaning something other than what was authored | never score on status alone: compare what came back against what was sent, and the returned row count against the UNFILTERED count — a dropped predicate answers over the full table, which is the dangerous direction |
| `destructive-in-place` | a clean re-run — the first run already rewrote the input it is judged against, so the second observation describes a different tree | run against a scratch copy / a database you own; checksum (or snapshot) the input before and after and cite the pair; check which arm actually writes before replaying — a preview arm is read-only only until `--apply` |
| `first-boot-cold-start` | a 404 / empty body / white screen from a first boot still doing its one-time work, read as the first-run-only defect the item exists to hunt | read the boot log and wait for the server's own serving line before the first probe: a never-built tree compiles on the way up (`dev` spawns `os compile` when no `dist/objectstack.json` exists) and seeds admin on a zero-user DB, neither of which a warm re-boot repeats. ⛔ Do not write a first-run defect down before re-probing a warm boot |
| `native-dialog-hang` | a browser session that stops answering mid-item (every later command times out), read as a hung page or a product freeze, or a clause scored on what happened after a dialog nobody answered | a native `window.confirm` / `alert` / `prompt` (an unsaved-changes guard, for one) blocks agent-browser until the session is unusable. Before the step that opens one, stub it in the page (`window.confirm = (m) => { window.__lastConfirm = m; return false; }`), read the captured text, then decide the answer; a session already wedged is replaced, not retried (run-1221) |

## Run records — the GitHub issue is the report

Every completed sweep run (a release candidate, an area or `all` run, or a maintainer-named
target) — **pass or fail alike** — files **one GitHub issue** as its durable record, labeled
`qa-run` and nothing else (extraction obligation below). **A verification re-run files
none** — a run whose trigger is the same PR's ledger edit of that item. Its per-item verdict
table goes in the PR body and the item's `history` row carries the PR as its `ref`; a
`partial` or `blocked` gap goes in the PR body and the item's `fixtures.knownGaps`; a
product-defect `fail` is still extracted as its own card, pointing at the PR; a stale clause
is fixed in the same diff (`.claude/skills/checklist-test/SKILL.md` §5, 「验证重测」).
**Nothing lands in the repo** — not the JSON, not screenshots; `runs/` is git-ignored except
its README.

**The issue is text only.** Screenshots and DOM dumps are oracles you consult *live* to
reach a verdict — never report artifacts. What the report carries for a defect is the
**reproduction rule**: ordered steps / API calls (method · path · body) / the
ref-targeted selector path + expected-vs-actual from the oracle, enough to re-hit it on a
fresh boot with no picture — **except under rule 2's security-finding carve-out**, where
the report carries the one row
`area.item · clause · security finding — detail withheld, reported to PM` and nothing else.
A clause whose oracle was a screenshot is recorded as a one-line text description of what it
showed, not a link.

The in-environment JSON scratch (RUNNER shape, never committed). Write it item by item as
each verdict lands, never once at the end: a container restart kills every process in it
and keeps only what is on disk (QA runs #32953 and #33096 each lost in-flight runners to
one).

```jsonc
{
  "run": "2026-08-07-v17-release-sweep",
  "date": "2026-08-07",
  "scope": "since:v17 + P0",            // the filter that selected items
  "app": "showcase",
  "env": {
    "framework": "<commit sha>",        // also the console's source: it builds from ui/ in this tree
    "port": 3456, "db": "file:/tmp/<run>/data.db"
  },
  "runner": "<agent/session identifier>",
  "results": [
    {
      "id": "approvals.per-group-signoff",
      "revision": 1,                     // ← the revision this verdict is valid for
      "verdict": "pass",
      "clauses": [
        { "clause": 0, "verdict": "pass", "evidence": "…text: what the oracle returned — no image links…" }
      ],
      "issues": [],                      // filed failures / fixture gaps
      "notes": "…"
    }
  ]
}
```

The issue body is: env fingerprint · scope (selector + per-item `revision`) · the
per-clause verdict table (text oracle evidence) · a reproduction rule per `fail` (rule 2's
carve-out excepted) · derived item verdicts + fixture gaps · the off-clause probe line
(rule 8: how long, which doors and boundary classes, what it found). The durable,
version-controlled truth is still the checklist under `areas/`; a run is a dated assertion
about one build, and it lives in its issue, not the tree.

### The record title — one canonical shape

Maintainer ruling 2026-08-20: the title is a **contract**, not prose, and it has exactly
one shape. `scripts/qa/qa-rollup.mjs` parses it **strictly** — a title that deviates is
printed in the roll-up's "Not parsed" section instead of being absorbed, so a mistake is
visible the first time rather than degrading the view silently.

```text
QA run · <selector> (<judged>/<total>) · <framework-sha8> · <YYYY-MM-DD> · <counts>
```

| field | rule |
|---|---|
| separator | `·` (MIDDLE DOT), **exactly five fields**, never more or fewer. A selector that would contain the separator cannot be spelled — rename it. |
| `QA run` | the literal prefix, unchanged |
| `<selector>` | what this run selected; carries no parentheses of its own |
| `(<judged>/<total>)` | **mandatory**, bare digits only, `judged` not greater than `total`. Not decoration — it is the coverage claim the record is read on. |
| `<framework-sha8>` | exactly 8 lowercase hex characters |
| `<YYYY-MM-DD>` | a real calendar date |
| `<counts>` | ` / `-separated `<n> <VERDICT>` segments; verdicts **uppercase**, in the order `PASS / PARTIAL / FAIL / BLOCKED / NOT-RUN`, each bucket at most once |

**An omitted bucket means "not declared", never zero** — the roll-up renders the two
differently, so write `0 FAIL` when you mean zero.

**⛔ `planned` items appear nowhere in this title** — not inside `<total>`, and not as a
sixth bucket. The counts vocabulary is closed at the five verdicts above, and a planned
item was never a judgeable unit of this run: putting one in `<total>` deflates the
coverage claim the record is read on, and inventing a `PLANNED` segment is a deviation
the roll-up refuses to parse. They are named in the body, under the scope section that
already records the selector.

**Retired phrasings — ⛔ none of these may be written again:** `(FULL area)`, `(N items)`,
`(N of M items)`, `(N/M items consulted)`, omitting the parenthetical entirely, and the
trailing `(11 not-run)` spelling of NOT-RUN. `(FULL area)` is why the ruling exists: it
declares no total, and a record wearing it judged 13 of its area's 33 items while reading
as complete coverage. A run that reached 1 of 12 items writes
`(1/12) · … · 0 PASS / 1 PARTIAL / 11 NOT-RUN` — `not-run` is an honest verdict and the
title has to show it.

Existing records are **not migrated**; the ruling is new-records-only. Records written
before the contract keep their shapes, and the roll-up lists them separately, labelled as
predating it rather than as defects. Run `node scripts/qa/qa-rollup.mjs` after filing —
that is this step's self-check.

### Extraction obligation — the run record is a protocol carrier, not work

Run issues are excluded from the PM's backlog sweep, same class as the `pm:seat` post
(maintainer ruling, 2026-08-17: 「把 qa-run 加进 sweep 排除清单 —— run 记录和 pm:seat
贴同类:协议载体,不是工作」). Nobody fishes a run record for dispatchable work — so
closing out the report includes the extraction, owed by the runner:

- **The run issue carries run evidence only.** It is ⛔ not a dispatchable unit, and it
  ⛔ never carries work labels (`bug`, priority, …) — work labels ride the extracted
  cards.
- **Product defects found during the run**: at close-out, extract each one into its own
  standalone issue — self-contained title, reproduction and mechanism itemized in the
  card, a pointer back to the run record for the full evidence chain. A defect card does
  not carry `qa-run`; it enters triage first-touch normally. ⛔ A security finding is never
  extracted: it gets no card at all, and its reproduction goes privately to the dispatching
  session, which dispatches the fix (rule 2's carve-out). Every other product defect the
  run meets, a clause `fail` or an off-clause probe finding alike, is extracted in the same
  run — ⛔ never left only in the run record or the chat.
- **Checklist-accuracy findings and fixture gaps** close out through the wave's anchor
  card (the sweep's tracking issue) — ⛔ not extracted.
- **Environment blockers**: recorded in the run record is enough.

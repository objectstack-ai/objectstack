# Platform test checklist — standing ledger

A durable, machine-readable checklist of platform capabilities that an **AI agent
executes** against a running app (browser + API + CLI + build gates). It replaces the
one-off shapes release verification used before — a hand-written table per release
([docs/plans/release-15.1-test-plan.md](https://github.com/objectstack-ai/objectstack/blob/df8aac41f2d9d14db04afdfe48511216419dafc0/docs/plans/release-15.1-test-plan.md)) and a
checkbox issue per release (#3358) — with one ledger that **accumulates across
releases**, supports append/change without losing history, and pins every tick to an
acceptance oracle and captured evidence.

Validated by `pnpm check:platform-checklist` (`scripts/check-platform-checklist.mjs`) —
a zero-dependency structural + coverage check. **By maintainer decision it runs on a
periodic MANUAL cadence, not in CI**: run it before a release, after a large platform
surface lands, or alongside a `checklist-author` / `checklist-test`. It is a QA ledger, not
a per-PR code gate, so an unrelated PR is never blocked by checklist drift. Execution
protocol for agents: [RUNNER.md](./RUNNER.md). Run records: [runs/](./runs/README.md).

**Two internal skills drive this ledger** (`.claude/skills/`, never published):
`checklist-author` **authors** items (find gaps → write them, per
[SWEEP.md](./SWEEP.md)); `checklist-test` **executes** them (pick items by selector →
drive them → emit a run record, per [RUNNER.md](./RUNNER.md)). The runner resolves what
to test with `scripts/checklist-select.mjs <selector>` — an item id, an `area:`, a
`capability:`, a `priority:`, a `since:vN` release, or a **`file:<path>`** that maps a
framework source file to the items whose `source` cites it ("test whatever covers this
file").

## Layout

```
docs/qa/platform-checklist/
  README.md        ← this file: what an item is, how to append / change / retire
  RUNNER.md        ← how an AI runs the checklist accurately (verdicts, oracles, evidence)
  areas/*.json     ← the ledger, sharded by feature area (append here)
  coverage.json    ← capability-coverage ratchet: every governed metadata kind → items or waiver
  runs/            ← run-record FORMAT contract only; results are git-ignored, never committed
```

Sharding by area keeps parallel edits conflict-free: two agents appending to different
areas never touch the same file, and slug ids (below) never collide the way
next-sequential numbers do.

## Item anatomy

```jsonc
{
  "id": "approvals.per-group-signoff",   // "<area>.<slug>" — immutable, globally unique, never reused
  "title": "Per-group sign-off (会签) needs one approval from EACH group",
  "since": "v16",                        // release that introduced the capability
  "status": "active",                    // active | draft | planned | retired  (see "Implementation status")
  "revision": 1,                         // bumps on any semantic edit
  "priority": "P1",                      // P0 = release-gating smoke · P1 = core · P2 = extended
  "surface": "browser",                  // browser | api | cli | build | mixed  (the 15.1 plan's 🖥/🔌 lanes)
  "personas": ["…"],                     // who the runner signs in as
  "fixtures": {                          // what the environment must provide — the #1 cause of
    "app": "showcase",                   // blocked runs in #3358 was missing fixtures, so they are
    "requires": ["…"],                   // declared up front, and known gaps are recorded, not
    "knownGaps": ["…"],                  // rediscovered every sweep
    "provisioning": {                    // OPT INTO an area-level recipe (next section) instead of
      "use": "qa-scratch-authz",         // copying its call sequence into this item
      "why": "which clauses it unblocks, and what they would score without it"
    }
  },
  "steps": ["…"],                        // how to exercise it
  "acceptance": [                        // ★ the acceptance criteria — one clause per assertable fact
    { "clause": "what must hold",
      "oracle": "api",                   // api | network | screenshot | dom | log | test | build
      "verify": "how to consult the oracle, concretely",
      "evidence": "what artifact the run must capture" }
  ],
  "negative": ["…"],                     // the other side of every gate (deny/absence cases)
  "variants": ["…"],                     // enumerable-surface matrix (field types, chart types, flow
                                         // nodes, operators…) — derived from the spec's own Zod enums,
                                         // source cited; one clause requires per-variant verification
  "traps": ["hydration-race"],           // known false-positive risks — CLOSED vocabulary,
                                         // enforced against RUNNER.md's trap table
  "automated": { "kind": "e2e", "ref": "path/to/pinning.test.ts" },  // set when a permanent test pins it
  "blocked": { "by": "fixture", "ref": "#NNNN" },  // standing blocker, waive-with-a-reference
  "source": ["#3358 §1"],                // where the expectation comes from
  "history": [ { "revision": 1, "date": "…", "change": "…", "ref": "#PR" } ]
}
```

Design notes:

- **Acceptance is clause-grained**, because runs are clause-grained: the #3358 sweeps
  repeatedly proved half an item and honestly left the box unchecked ("upload guard —
  not ticking on the strength of a label"). Clause verdicts let a run record *which*
  half passed instead of collapsing to one checkbox.
- **Every clause names its oracle.** The oracle hierarchy and the anti-false-positive
  rules live in [RUNNER.md](./RUNNER.md); the validator only enforces that an oracle is
  declared — an oracle-free clause is an invitation to tick on vibes.
- **`traps` is a closed vocabulary, and RUNNER.md is where it is defined.** The
  validator extracts the trap names from [RUNNER.md](./RUNNER.md)'s
  `### Trap vocabulary` table and rejects any `traps` entry that table does not define,
  in both directions (used-but-undocumented, documented-but-unused). Document a new trap
  in that table *first* — name, what it fakes, the counter — then use it. The check that
  matters most here is the one against a **typo** in a documented trap: `hydration-races`
  reads as a real trap right up until someone greps the table for it, and RUNNER.md rule
  3 asks a runner to rule each listed trap out. If that table cannot be parsed, the
  validator **refuses** rather than validating against an empty allow-list.
- **`automated` is the 🤖 lane** of the 15.1 plan: once a permanent test pins an item,
  runs may satisfy it by executing that test and citing its output as evidence, instead
  of re-driving the browser.

### Area-level `fixtures` — one named provisioning recipe, many items

When several items in an area need the *same* environment that stock seeds do not
provide, the recipe is written **once at the area level** and items **reference** it. Two
halves, both required — a recipe nobody references is dead text, and a reference to a
recipe that isn't there is a dangling pointer. The worked instance is `qa-scratch-authz`
in [`areas/attachments-storage.json`](./areas/attachments-storage.json) (#7716/#7670);
copy its shape rather than inventing a second one.

**Half 1 — the recipe**, a keyed block beside the area's `area`/`title`/`items` keys:

```jsonc
"fixtures": {                            // AREA level — a sibling of "items", not inside one
  "$comment": "…",                       // what this block is, and the replay rule for runners
  "qa-scratch-authz": {                  // the recipe KEY — what items name in `provisioning.use`
    "title": "Scratch authz parents (qa_vault / qa_shared / qa_nofiles) + two member personas",
    "why": "what is missing from stock seeds, and which clauses block(fixture) without it",
    "provenance": "run #7635 (framework 92f26f75) → #7670",   // where the recipe was proven
    "app": "showcase",
    "command": "node scripts/qa/qa-fixture.mjs … — optional: ONE command that replays the sequence",
    "requires": ["capabilities/sessions the recipe itself needs before step 1"],
    "sequence": [                        // the calls, in order — replayable literally
      { "step": 1,
        "call": "POST /api/v1/packages",
        "body": { "…": "…" },            // optional; omit for a non-body step
        "expect": "what a correct response looks like — and the re-run/409 caveat",
        "source": "framework file + symbol that grounds the call and its shape" }
    ],
    "teardown": "the one call (or the cheaper discard-the-DB path) that undoes it",
    "knownGaps": ["where the recipe is known to be sharp — e.g. an SDK helper that drops ?package="]
  }
}
```

**Half 2 — the reference**, on each item that needs it:

```jsonc
"fixtures": {
  "app": "showcase",
  "requires": ["…"],                     // item-specific needs stay here
  "provisioning": {
    "use": "qa-scratch-authz",           // a key in THIS area's fixtures block — or
                                         // "<area>:<recipe>" for one another area owns
                                         // (see "the qualified `use`" below)
    "why": "which of THIS item's clauses the recipe unblocks, and what they'd score without it"
  },
  "knownGaps": ["CLOSED by the qa-scratch-authz recipe (#7670): … ; fall back to <pin> only if …"]
}
```

Why this shape:

- **Recipes are runtime-provisioned.** No repo file is touched and nothing is seeded, so
  the only cleanup is the `teardown` line. That is what makes a recipe safe to replay on
  a live boot — and why `requires` must name the capability the recipe itself needs
  (e.g. a session holding `manage_metadata`) rather than assuming a bare admin session.
- **Every call cites framework source as `file` plus the symbol it lands in.** Replay
  them literally; if one 4xxs, re-read the citation before assuming the recipe rotted.
  ⛔ **Never pin a source LINE NUMBER** (`file.ts:NNN`, or a bare `:NNN` continuing an
  earlier citation — both spellings are refused). A line number is the only part of a
  citation that rots on an edit the citation has nothing to do with, and nothing can
  tell a rotted one from a fresh one — so it keeps reading as "verified against source"
  while pointing somewhere else. The file plus the symbol name is already the
  load-bearing half. `check:platform-checklist` fails on any that reappear.
- **Write the symbol as an ANCHOR where the gate can resolve one** — the file path, a
  `#`, and the symbol, with the prose beside it unchanged:

  ```text
  packages/core/src/security/platform-admin.ts#parsePlatformAdminEmails (whole-variable refusal)
  ```

  `check:platform-checklist` resolves every anchor: the file must be in this repo and the
  symbol must still be **declared** in it. ⭐ The rule is **not this gate's** and not this
  paragraph's — it is the one shared resolver every anchor corpus in this tree uses
  (`scripts/symbol-anchors.mjs#symbolResolutionClass`), and that module's own
  `THE RESOLUTION RULE` block is the authority. What an author needs from it:

  - **comments are stripped first** — a symbol surviving only in a docblock is ABSENT,
    because prose about a symbol is not a symbol;
  - a **declaration site** resolves (a `function` / `class` / `interface` / `type` /
    `const` / `let` / `var`, a member or object-literal key written **at the start of a
    line**, a named re-export). For a `.json` target that means a **key**, never a value;
  - a **complete quoted string token** resolves — `'sys_metadata'` — which is what keeps
    the machine names this ledger is full of anchorable (capability names, error codes,
    `sys_*` object and field names);
  - ⚠️ and nothing else does. A **call site**, an **import**, a **member access on some
    other object**, a **local parameter**, or the symbol appearing only as a **substring
    of a longer string** (`saveItem` inside `'meta.saveItem'`, `:shareId` inside a route
    pattern) is **NOT** resolution. If that is all the cited file has, the citation is
    naming the file that *uses* the symbol, not the file that *declares* it — re-point
    it, or cite the file bare.

  Dotted anchors resolve segment by segment. ⛔ An anchor the shared resolver refuses is
  either a bad citation or a case for widening that shared core, and the second is its
  own card against that module — ⛔ never a local rule here: the core is shared with the
  ADR, `scripts/**`, spec-docblock and system-context corpora, and widening it to suit
  this ledger would export the looser reading to all four (#16898).
- **A citation the gate cannot resolve stays BARE — that is honest, not a gap.** Anchors
  are only for extensions the gate reads symbols out of (`.ts .tsx .mts .cts .js .mjs
  .cjs .json`); an anchor on a `.md` or a `.yml` is an ERROR rather than a silent skip,
  since a spelling that resolves nowhere is the false pointer all over again. Same for a
  sibling-repo citation (`objectui …`) and for a file with no symbol worth naming: cite
  the path, put the detail in prose.
- **Anchors are shrink-never.** Deleting a `#symbol` is the silent way past any red the
  resolver prints, so the count per family file is floored in
  [`scripts/checklist-symbol-anchor-baseline.json`](../../../scripts/checklist-symbol-anchor-baseline.json)
  (authored from `node scripts/check-platform-checklist.mjs --anchor-census`, which is a
  census and not a verdict). Adding anchors never reds; ⛔ lowering a floor is
  MAINTAINER-ONLY. ⚠️ Note what a red here reaches: `check:platform-checklist` is not
  CI-wired (see "Operating cadence"), so it reaches whoever runs the gate — **not every
  PR** — plus the daily `platform-checklist-watchdog` job of `fleet-patrols.yml`, which files or refreshes
  one issue when the gate is red.
- **`command` is optional, and the sequence stays the authority.** A recipe a run keeps
  re-deriving can name one command that replays it (`scripts/qa/qa-fixture.mjs`, #32168):
  the script follows the sequence step by step, proves the recipe's own premise before it
  reports success, and prints what the items need (credentials, ids) as one JSON object. A
  call the sequence changes is changed in the script in the same PR; when the two disagree,
  the sequence is right and the script is the bug. The same script provisions the fixtures
  that are not area recipes — the walled boot (RUNNER.md, "A walled boot is a fixture of its
  own"), the credentialed external database and the broken-upstream scratch app (named in
  the `fixtures` of the items that need them) — and refuses with exit 2, naming the input,
  where one needs something the container may lack. ⛔ No credential is ever committed: a
  recipe that needs one takes it from the environment or generates it per run.
- **`why` is the debt marker.** A recipe exists because stock fixtures cannot demonstrate
  something — the same discipline as a coverage waiver. Landing the fixture in the
  showcase seeds proper retires the recipe; until then `why` says what is missing and
  which clauses would go `blocked(fixture)` without it.
- **Opting in does not delete the item's `knownGaps`** — it rewrites them as
  *CLOSED-by-recipe*, naming any pinned fallback and asking the run to record **which**
  of the two its verdict rests on. Deleting the gap loses the reason the recipe exists.

#### Referencing a recipe another area owns — the qualified `use`

A recipe is proved by one area and sometimes needed by a second. `use` therefore has
**two spellings**, and the validator resolves both:

```jsonc
"use": "qa-scratch-authz"                    // a recipe of THIS item's own area
"use": "search:qa-contributor-bound-member"  // "<area>:<recipe>" — one another area owns
```

The area half is the **filename stem** (`search` → `areas/search.json`). Prefer the bare
key when the recipe is your area's; reach for the qualifier when it is not — and **never
fork a second copy** of a recipe into your area, which is the drift this spelling exists
to prevent. `records-forms.crud-roundtrip` clause 7 is the worked instance: it needs
`qa-contributor-bound-member`, which `areas/search.json` owns.

This is option A on #10593's second gap, ruled by the maintainer on 2026-08-22 over a
shared `areas/_fixtures.json` (which would move a recipe away from the area that proved
it, and make a hot shared file out of one the area sharding deliberately keeps cold) and
over "recipes stay area-local, duplicate with a back-reference" (which accepts the drift).
Every reference already written keeps working: the qualifier is an addition, not a
migration.

The validator **resolves `provisioning.use` to a real recipe** — its own area's key, or
the named area's — and a reference that resolves to nothing fails `check:platform-checklist`,
naming the item and distinguishing the three ways it can fail: the named area does not
exist, the area exists but does not define that recipe, or the reference is malformed
(`a:b:c`, `search:`, a padded half). A bare key that some *other* area defines is told
the exact qualified spelling to write. This is option C on #7716's open question,
deferred at #7720 while the recipe shape lived in a single area and landed at #10593
once it had spread to three areas and six references.

The resolve runs in **both directions** (#11506). As well as every `use` naming a real
recipe, **every recipe must be named by some `use`** — a recipe nobody opts into is dead
text a runner may still replay, and it fails the gate against the area file that owns it.
The reverse direction was deferred while cross-area reuse had no spelling (redding it
then would have answered that question by accident, in the direction of "recipes are
area-local"); the 2026-08-22 ruling above discharged that reason, because every
legitimate consumer can now express itself as a `use` from any area.

Three things worth knowing before you meet it:

- **A reference from a `retired` item still counts.** "Referenced" means referenced by
  any item, not by an active one — a retired item's `use` must still resolve, so its
  recipe must still exist. The two directions would otherwise be mutually unsatisfiable
  the moment a recipe's last consumer retired.
- **It stays quiet while any `use` dangles.** A misspelt reference means the consumer
  graph is incomplete, so the run reports the dangling reference only — a typo must not
  also accuse the correct recipe it was aiming at.
- **There is no waiver.** The two answers are: give the recipe a consumer (from this area
  or, qualified, from any other), or delete it. If you ever have a recipe that genuinely
  should be kept with no consumer, that case is the moment to decide the spelling — file
  it rather than working around the gate (#10885 may answer it as a retired recipe).

⚠️ Remember the cadence: this gate is **not** CI-wired (above), so it catches a typo'd
`use` at the next manual run, not on the PR that introduced it. Copy the key, don't retype it.

## Lifecycle — append, change, retire (never delete)

- **Append** — add an item to its area file (or add a new area file). Pick an
  `<area>.<slug>` id that will still make sense in two years; ids are immutable and
  never reused. New-capability items land with `since: v<current>` in the same PR as
  the capability, or from the release notes at release time.
- **Change** — edit the fields, bump `revision`, append a `history` entry saying what
  changed and why. The revision matters because run records pin the revision they ran
  against: a semantic edit silently re-validating old results is exactly what the
  validator's revision/history check exists to stop.
- **Retire** — set `status: "retired"` + `retiredReason` (and `supersededBy` when a
  successor exists). The row stays in the file; deleting rows destroys the history that
  makes old run records interpretable. Retire when the capability is removed
  (ADR-0049 enforce-or-remove) or the item is folded into a successor.
- **Blocked is not a lifecycle state** — it's a standing annotation (`blocked: {by,
  ref}`) meaning "not runnable on stock fixtures today, tracked at <ref>". The
  showcase-side fixture gaps #3358 uncovered (#3408, #3409, #3415) each cost a sweep to
  rediscover; recording the gap on the item is what stops that.

## Implementation status — `planned` is how the ledger holds a capability gap

The ledger used to record only capabilities that already work, so a missing piece of a
listed capability had nowhere to live: the backlog sweep had nothing to point a `Path:`
at, and the platform's implementation status lived in nobody's head. The North Star's
definition line ("What gets built" … "missing any one of these, it is not this application") makes such a piece a
**requirement**, so it belongs on the ledger — as a fourth status, not as a second
document. A separate feature list drifts against this one the moment either is edited,
and nothing can then say which of the two is wrong: there is no ratchet between two
hand-maintained documents, only a pair of disagreeing readings. Hence one ledger, one id
space, one more status — and a reading entry that carries numbers only because a command
produces them.

**`status: "planned"`** — the definition requires this capability and the platform does
not yet implement or verify it. What a planned item carries, and what it deliberately
does not:

| field | on a planned item |
|:---|:---|
| `id` · `title` · `priority` · `surface` · `revision` · `history` | as for any item — an id is picked once and is immutable, so it can be pointed at from the day the gap is found |
| `personas` | **required** — who the capability is for is knowable the day the gap is found, and is what makes the gap readable to the next sweep |
| `since` | `null` (no target release chosen) **or a TARGET release**. ⛔ Only the SHAPE is checked: this ledger holds no release timeline, so a target naming a release that already shipped is an authoring error no gate here can see |
| `steps` | **none.** There is nothing to drive. Steps arrive in the PR that implements the capability, in the same edit that promotes the item |
| `acceptance` | not required — no oracle can be consulted yet. Clauses drafted early are still validated |

Three consequences, all mechanical:

- **A planned item never runs.** `scripts/checklist-select.mjs` resolves it in no
  selector's runnable set, and there is no flag that makes it one. The selector reports
  it separately and the run record carries the verdict `planned` — ⛔ never `pass`,
  `fail` or `blocked` ([RUNNER.md](./RUNNER.md) "Verdicts"). A blocked item is a real
  test the environment cannot run today; a planned item has nothing to run at all.
- **A planned item is not coverage.** It is a legal `coverage.json` map target — that is
  where a capability-gap card points — and it contributes zero: a kind whose *only*
  items are planned is reported **UNMAPPED**, exactly as if the entry were empty.
  Otherwise `planned` would be the cheapest way to green an untested kind, and the
  ratchet would measure intentions instead of tests.
- **Promotion `planned → active` is earned, not declared.** It takes a run record in
  which the item **passed**: steps and acceptance arrive with the implementation, the
  item is run, and only then does the status flip (bumping `revision` and appending to
  `history` like any other semantic edit). ⛔ Flipping the status because the code
  landed is how a ledger starts reporting coverage it does not have.

**Reading the status** — one command, and the human entry point it publishes:

```bash
pnpm gen:checklist-status              # per-area active/planned counts + every planned id
pnpm gen:checklist-status --out <dir>  # also render the wiki pages into <dir>
```

The wiki index **[Platform-Checklist](https://github.com/objectstack-ai/objectstack/wiki/Platform-Checklist)**
is the 「平台功能清单 + 实现状态」 reading entry: one row per area with its active and
planned counts, linking to one `Checklist-<area>` page per area that lists every item
(`id · title · priority · status · personas`) with the planned ones in their own section
first. It is regenerated on a schedule by
[`.github/workflows/checklist-status.yml`](../../../.github/workflows/checklist-status.yml)
and is never committed here — ⛔ there is no `STATUS.md` in this tree and no gate paired
with one, by maintainer ruling: staleness is tolerated, and a generated page in the tree
is a third artifact to keep fresh whose stale copy reads exactly as authoritative as a
current one.

## Capability coverage — every capability the platform has gets tested

`coverage.json` makes "凡是有的能力, 都要测试" mechanical instead of aspirational. The
universe of capabilities is **derived, not hand-kept**: every metadata kind with a
`packages/spec/liveness/<kind>.json` ledger (the ADR-0049 governed set) must be mapped
to at least one checklist item, or waived with a written reason. The validator
(`pnpm check:platform-checklist`, run on the manual cadence below — **not** wired into
CI) reports both directions — an unmapped kind is flagged (the platform grew a
capability the checklist doesn't test), and a mapped kind whose liveness ledger
disappeared is flagged too (the entry outlived the capability). This is the
`examples/app-showcase/src/coverage.ts` demonstrated-or-waived ratchet, applied to
testing instead of demonstration.

Enumerable surfaces *inside* a capability (field types, chart types, flow node
types, query operators, decision actions, …) are covered by `variants` matrices on the
items themselves, each derived from the spec's own Zod enums with the source cited.

**Variants stay fresh automatically.** A matrix item may pin the spec enum it was
authored against with an `enumSource` field:

```jsonc
"enumSource": {
  "file": "packages/spec/src/data/field.zod.ts",  // repo-root-relative spec source
  "export": "FieldType",                           // the exported z.enum(...) const
  "expect": 49                                     // member count the variants match
}
```

The validator extracts the enum's *current* member count from that source (comment-
stripped, deduped) and fails when it no longer equals `expect`. So when the platform
grows a 50th field type or a 21st chart type, the next `check:platform-checklist` run
goes red with a precise instruction: revise the variants matrix, bump the item revision,
set `expect` to the new count. This closes the gap the coverage ratchet alone left — the
kind-level ratchet catches a *new metadata kind*, `enumSource` catches a *new value in
an existing kind's enum* — so "spec grew a variant" is caught by the manual check
instead of drifting silently (the showcase `coverage.test.ts` only catches it
indirectly). Items currently pinned: field types, chart types, action locations, webhook
triggers, flow node types. Pin more as matrices are added.

A waiver is a debt marker, not an exemption: it names what fixture or surface is
missing, so paying it down is a matter of adding the fixture and flipping the entry to
`items`.

### Variants freshness — spec enum drift is caught on the item itself

Matrix items may pin the spec enum their `variants` were authored against:

```jsonc
"enumSource": { "file": "packages/spec/src/data/field-types.ts", "export": "FIELD_TYPES", "expect": 49 }
```

The validator extracts the enum's CURRENT member count from the spec source at check
time (comment-stripped, deduped) and fails with `VARIANTS STALE` when it no longer
equals `expect` — so the next `check:platform-checklist` run after a 50th field type
lands flags the matrix as stale (revise it, or consciously bump `expect` with a
revision). This closes the loop the kind-level ratchet leaves open: new *kinds* are
caught by the liveness-derived universe, new *members of an existing kind* by these pins.
Enums declared inline (anonymous `z.enum` inside an object literal) cannot be pinned by
export name — those matrices still rely on the showcase `coverage.test.ts`
demonstrability gate.

### Operating cadence — when to run this (it is NOT in CI)

By maintainer decision `check:platform-checklist` is **not** wired into per-PR CI: the
checklist is a QA ledger, not a code gate, so an unrelated PR is never blocked by
checklist drift. It runs on a **manual / periodic cadence** instead. Run
`pnpm check:platform-checklist` (zero-dependency, ~1s, no tokens):

- **before a release** — part of the release sweep below;
- **after a large platform surface lands** — a new metadata kind, a new enum, a new area;
- **whenever you touch the checklist** — the structural + coverage check catches a
  dangling id or a forgotten `revision` bump in your own edit;
- **alongside a `checklist-author`** (find gaps) **or `checklist-test`** (execute items).

A red gate does have a reporting channel, and it is not this cadence:
the `platform-checklist-watchdog` job of [`.github/workflows/fleet-patrols.yml`](../../../.github/workflows/fleet-patrols.yml)
runs `pnpm check:platform-checklist` on `main` daily and files or refreshes one issue when
it is red (⛔ and does nothing when it is green). That closes the visibility half only —
the cadence above is still how the gate gets run *before* a red can matter.

The trade-off of staying out of CI: a new capability kind or enum value that lands on
`main` between runs is caught at the **next** manual run, not the moment it merged. The
ratchets still detect it — they just aren't a blocking gate. If drift-catching latency
ever matters more than PR independence, re-adding the one-line CI step
(`run: pnpm check:platform-checklist`) restores the automatic posture.

### How the checklist keeps itself current

1. **New capability kind** → a `packages/spec/liveness/<kind>.json` ledger appears →
   the coverage ratchet flags it the next time `check:platform-checklist` runs.
2. **New member of an enumerable surface** → the `enumSource` pin flags the matrix as
   stale the next time the check runs (for pinned enums).
3. **New feature inside an existing kind** → process: the feature PR lands a `since:
   v<current>` item (same discipline as changesets); the release sweep filter catches
   stragglers.
4. **Periodic re-sweep** → [SWEEP.md](./SWEEP.md) is a runbook any AI session can
   execute on request ("run a coverage sweep") — six independent gap-hunt angles,
   dedupe, author, validate. The 2026-08 sweep it encodes found 3 stale waivers and
   ~55 missing items; re-running it is how drift that slips past 1–3 gets caught.

## How a release sweep works

A release no longer gets a hand-written checklist. The sweep for `vN` is a **filter
over this ledger**: `since == vN` (the new capabilities) ∪ all `P0` (the standing
smoke) ∪ any item whose `source` cites a PR in the release. The tracking issue for the
sweep links here and hosts discussion; results stay OUT of the repo — every sweep run files
one `qa-run` GitHub issue as its record (text only: the verdict table + a reproduction
rule per failure — RUNNER.md rule 2's authentication/authorization carve-out excepted,
and it binds the extracted card too — never screenshots; `runs/` is git-ignored), and a
run that finds a real regression extracts it into its own standalone card at close-out
(RUNNER.md, extraction obligation — the run issue itself stays `qa-run`-only, excluded
from triage). A verification re-run — one triggered by the same PR's ledger edit of that
item — files no record: its evidence is the PR body and the item's `history` row (RUNNER.md,
Run records). Item text, fixtures learned, and new traps discovered flow **back into the
ledger** as revisions — that is the accumulation the one-off checklists never had.

After the publish, the npm smoke (one `qa-run` record, `smoke:npm-X.Y.Z`) installs the
release from the registry. It carries
`platform-core.marketplace-multi-package-app-install-upgrade` as a cell of its own, on
SQLite and on one server database: a marketplace app of several packages, new and upgraded.

## Relationship to what already exists

| System | Relationship |
|---|---|
| `.claude/skills/dogfood-verification` | **How** to boot/drive/verify without lying to yourself. RUNNER.md builds on it; the skill is not restated here. |
| `packages/verify` (`objectstack verify`) | Headless auto-derived proof engine (CRUD fidelity, RLS). Items delegate to it via `automated`/`oracle: "test"` rather than re-proving by hand. |
| `packages/qa/dogfood` golden tests | Permanent pins for historical regressions — the `automated.ref` target for API-lane items. |
| `examples/app-showcase/src/coverage.ts` | The ratchet that every spec variant is *demonstrable*. This ledger asserts the demonstrations *work when driven*. Fixture gaps found here should often be fixed there. |
| objectui `e2e/live/*` + ADR-0054 | The browser-lane automation and the UI-testability contract (stable locators, machine-readable async state) that makes browser oracles trustworthy. |
| `docs/plans/release-15.1-test-plan.md` (deleted; read it at commit `df8aac41`), #3358 | The predecessors this generalizes. Their vocabulary (方式 lanes, 验证要点, 来源) maps to `surface`, `acceptance`, `source`. Item `source` rows that cite its sections (`§A13`, …) resolve at that commit. |

**Deliberately not reused:** `packages/spec/src/qa/testing.zod.ts`
(`TestScenarioSchema`). Its action vocabulary is headless-API-only
(`create_record`/`api_call`/…) and cannot express browser clauses, visual oracles,
fixtures, or evidence requirements — and it currently has no runtime consumer (a
declared-but-inert surface under ADR-0049/0078, `qa` has no liveness ledger entry).
Adopting it here would have silently changed its meaning; if it gains a real executor
some day, `oracle: "test"` items can point at scenarios expressed in it.

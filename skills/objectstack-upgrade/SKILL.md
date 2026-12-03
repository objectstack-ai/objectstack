---
name: objectstack-upgrade
description: >
  Upgrade an ObjectStack metadata project across a protocol major — run the
  deterministic conversion chain, then work the semantic residue the chain
  cannot express (intent choices, custom code on retired APIs, stale prose) to
  a decision with the project's owner, and finish with a green `validate` plus
  a human-readable upgrade report. Use when a project is on an older protocol
  major and must move to the current one, when `@objectstack/spec` was bumped
  across a major and metadata or code stopped parsing, when a parse or `tsc`
  error quotes a `[REMOVED]` prescription, or when asked to "upgrade to v17" /
  "升级到 v17" / "一键升级元数据项目". Do not use to author new metadata (the
  domain skills cover that), or to reconcile physical database drift (that is
  objectstack-platform's `os migrate plan` / `os migrate apply`).
license: Apache-2.0
compatibility: Requires `@objectstack/spec` and `@objectstack/cli` at the TARGET major; the chain replays from the spec's `MIGRATION_SUPPORT_FLOOR`. No network access required.
metadata:
  author: objectstack-ai
  version: "19.0.0"
  domain: process
  tags: upgrade, migration, protocol, major, retired-keys, tombstone, conversions, validate, report
---

# Upgrading an ObjectStack metadata project across a protocol major

## ⛔ The boundary

- **Never hand-write a rewrite the chain already applies.** The conversion table
  knows the rename; the chain attributes each rewrite to a hop and proves the
  result schema-valid. A hand-edit does neither, and silently diverges the
  moment the chain gains an entry.
- **Never add a tolerant read to make old metadata load**: no `??` alias, no
  "accept both spellings" branch, no coercion in the project's own code. It
  brings the defect the retirement closed back inside the customer's repo, where
  no gate can see it.
- **Never resolve a residue item by guessing the owner's intent** — it is a
  business decision. [Decide alone, or ask](#decide-alone-or-ask) is this
  skill's most important paragraph.
- **Never report "upgraded" without the acceptance artifacts.** `validate` green
  plus the report is the machine criterion; absent either, the status is
  *in progress*.
- **One `conversionId` per commit**, where the project's review culture allows
  it: the id is the commit's subject line and its justification.

## First checks

1. **`--from` is the release the metadata was authored against, not the one
   installed.** Read `manifest.engines.protocol` and take its floor, minor
   included: `'^18.2.0'` → `--from 18.2`, `'^18'` → `--from 18`,
   `'>=16 <19'` → `--from 16`, never the upper bound. Else read the lockfile's
   history. If the two disagree, ask — ⛔ never default to the lower one. A
   bare `--from 18` skips step 18: when the run says entries `may have been
   missed`, rerun with the app's last 18.x release, `--from 18.2`.
2. **Keep a control**: `os validate` on the un-upgraded source, in
   `.upgrade/`, taken before the pins move. A rule finding already in it is
   pre-existing, not upgrade residue.
3. **Read the prescriptions from the install, never from memory**: the chain's
   `--json` result, and the `spec-changes.json`, tombstone `[REMOVED] …` text
   and `CHANGELOG.md` inside `@objectstack/spec`. ⛔ Every count you report is a
   reading of *this* install.
4. **Re-install the skills**: the sync skips a `skills add` install, exit 0,
   and the agent keeps the old major's skill text.

## Quickstart

```bash
# 0 · preflight
grep -rn "protocol" objectstack.config.ts package.json | head
mkdir -p .upgrade
os validate > .upgrade/validate-before.txt 2>&1 || true  # before the pins move

# 1 · mechanical — the pins moved (trap 1); 18 → 19 shown
node -p "require('@objectstack/spec/package.json').version"
os migrate meta --from 18 --step
os migrate meta --from 18 --json > .upgrade/migrate.json
os migrate meta --from 18 --out .upgrade/migrated.stack.json

# 2 · semantic residue — harvest the prescriptions
cp node_modules/@objectstack/spec/spec-changes.json .upgrade/

# 3 · acceptance — all four, then the reverse check (3.5)
os validate   # green (compare against validate-before.txt)
tsc --noEmit  # tombstones type the retired keys as `never`
os migrate meta --from 18 --to 19 --json  # `applied` [] and no `replayedNothing` (trap 2)
# → write .upgrade/REPORT.md (3.4)

# 4 · 18 → 19 also owes (the last three per deployment)
os build  # on "Access matrix drift": --update-access-matrix; the owner reviews the diff
os migrate plan  # then os migrate apply --yes
os migrate protocol --to 19  # before a 19 `os serve`; then --apply --yes
os migrate meta --stored  # then --stored --apply --yes
```

## Traps

1. **By default `os migrate meta` rewrites no source file.** It prints each edit
   as `path: from → to (conversionId)` and writes only `--out`. `--write`
   rewrites an edit it can trace to one literal in one project file, lists every
   other with the reason, and never writes a semantic change. Port by hand
   the edits it prints, or only lists.
2. **A green `validate` does not mean the chain has nothing left.** A
   migration-chain-only conversion (a default flip) has no tombstone, so the old
   shape validates. Replay the range you ported, `--from <floor> --to <target>`.
   `--from <target>` names an empty range and proves nothing.
3. **Stored `sys_metadata` rows are rewritten only at read**, by
   `applyConversionsToStoredItem`, and only while the installed release carries
   their conversions: 18.3 drops those retired at or below 16.x. ⛔ Before you
   move (on 18.2 or earlier for such a row) run `os migrate meta --stored`, a
   preview, then `--stored --apply --yes` (without `--yes` any non-TTY
   exits 1; `--json` says `confirmation_required`) until `--stored --json`
   exits 0. A release that dropped the conversions answers 0 whatever the row
   holds. Never hand-edit `sys_metadata`.
4. **Data migrations are not metadata migrations.** The run names each
   per-deployment gate, what leaving it un-run costs, and its only writing
   mode, `--apply`: read that output, do not re-derive it. Nothing in the
   upgrade observes whether a gate ran. ⛔ Carry every gate it printed into
   the report as `pending`, by name.
5. **R2, code on a retired API, can keep compiling while it reads `undefined`.**
   Grep the project for each `--json` `todos[].surface`, and read the entry's
   `reason` before its `replacement`: if the old read was wrong, a rename
   migrates the defect.
6. **R3, prose that still teaches the old shape, fails nothing**: the next agent
   re-authors it from a README, a comment, a seed fixture or the AI conventions
   file. Sweep the whole repo last.

## Decide alone, or ask

**R1, an intent choice**: a key retired with no single lossless target. The
conversion drops it so the project parses; where its purpose goes is a business
statement.

**Decide yourself when all three hold:** the prescription names exactly one
FROM → TO with the value unchanged; a grep in the project settles the evidence;
being wrong breaks `tsc` or `validate` rather than changing behaviour quietly.

**Ask the owner when any one holds:** two or more real targets; the change is
observable with no test failing (an authentication default, row visibility,
retry counts, retention); a capability must be re-declared somewhere new, so a
wrong choice removes it; the source is dead or undocumented — say so, do not
invent a rationale.

Ask in one message per item: the site, the prescription verbatim, the options
and what each costs, your recommendation, what you will verify. Park it in the
report as `AWAITING DECISION` and keep the mechanical layer moving.

## Where to go

| Section | For |
|:--|:--|
| [0 · Preflight](./references/examples-upgrade.md#0--preflight) | the FROM major's sources, `.upgrade/`, the skills re-install |
| [1 · Mechanical layer](./references/examples-upgrade.md#1--mechanical-layer) | what a run does and prints, stored rows |
| [The 18 → 19 run](./references/examples-upgrade.md#the-18--19-run-as-it-ships) | each step this crossing adds, as it ships |
| [2 · Semantic residue](./references/examples-upgrade.md#2--semantic-residue) | where the prescriptions ship, a worked R1 (`transform`), the R2 and R3 searches |
| [3 · Acceptance](./references/examples-upgrade.md#3--acceptance) | the four artifacts, the `REPORT.md` template |
| [Failure modes](./references/examples-upgrade.md#failure-modes) | symptom → cause → fix, the `--json` error codes |
| [The v17-canonical shapes](./references/examples-upgrade.md#the-v17-canonical-shapes-compiled) | the examples after the upgrade, type-checked |

## Cross-skill routing

Authoring the corrected metadata: load the domain skill for the shape you fix
(**data**, **ui**, **automation**, **ai**, **api**, **i18n**); each routes on to
**formula** for any CEL you rewrite. Runtime, plugin and CLI questions: **platform**.

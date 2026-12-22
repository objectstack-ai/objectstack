# Upgrade — the layers in detail, worked examples and templates

## 0 · Preflight

### Establish the FROM major — do not guess it

Three sources, in order of authority:

1. **`manifest.engines.protocol`** in the stack config — the declared answer,
   checked by the boot handshake. Every scaffold and example writes the caret
   form (`engines: { protocol: '^19' }`), and an exact `'16.0.0'` is only a
   range of one.
2. **The last `@objectstack/spec` release the project installed** — read the
   lockfile history (`git log -p pnpm-lock.yaml | grep -m5 '@objectstack/spec'`)
   when the manifest is absent, stale, or names no minor.
3. **Ask.** A manifest that says 16 on a project last touched two years ago is a
   claim, not a measurement. The lower major is never the default because a
   default flip ([3.3](#33-validate)) stamps its constraint onto a source
   already past that major.

`--from` takes `N`, `N.m` or `N.m.p`. A bare `N` reads as N's latest release
and skips step N. `N.m` also replays the step-N entries first shipped after
that release, then every later step: an app on 18.2 passes `--from 18.2`.
The scaffold's `'^18'` names no minor; source 2 does. A bare-major run that
skipped such entries counts them in one line, `… first shipped after 18.0
may have been missed`, and names the rerun: run it unless the app was on the
latest 18.x. `--json` omits the line.

Several majors late is the designed-for case: `os migrate meta --from 16`
replays every later step in one run, down to the chain's support floor, 16
today.

### Make the work reviewable before you change anything

```bash
git checkout -b upgrade/protocol-19
mkdir -p .upgrade
```

Keeping `.upgrade/` in the repo for the review and deleting it on merge is
usual; decide it with the owner.

### Re-install the skills from the moved catalog

A 17.x project's skills came from `skills add`; their `skills-lock.json`
entries are the ones the sync skips. Remove them (a missing name is
skipped), add `@objectstack/skills` at the installed spec's version with
the manager that installed the project, copy it:

```bash
npx skills remove objectstack-ai objectstack-api objectstack-automation \
  objectstack-data objectstack-formula objectstack-i18n objectstack-platform \
  objectstack-pm-dispatch objectstack-query objectstack-ui objectstack-upgrade objectui -y
pnpm add -D "@objectstack/skills@$(node -p "require('@objectstack/spec/package.json').version")"
#   npm: npm install --save-dev "@objectstack/skills@…"   ·   yarn: yarn add -D "@objectstack/skills@…"
npx skills@1.7.2 experimental_sync --agent claude-code --copy -y
```

## 1 · Mechanical layer

### What `os migrate meta` actually does

It loads the stack config, normalizes it **without** applying the load-time
conversion pass, replays each major's conversions as a chain hop, and then
parses the result against the current schema to prove the output is valid. What
it prints:

- **`Applied N mechanical change(s)`** — one line per rewritten site.
- **`N manual change(s) require your judgment`** — the chain's semantic entries
  for the majors you crossed, each with a `why` and a `verify` line: Layer
  2's input.
- **`Migrated stack is schema-valid`** — or the warning that it is not yet,
  which means a residue item is still blocking the parse.

### The 18 → 19 run, as it ships

"After `next.3`" is the cut that follows `19.0.0-next.3`. In full:
[Coming from 18.x](https://objectstack.ai/docs/releases/v19#coming-from-18x).

- **The handshake.** A 19 runtime refuses `engines: { protocol: '^18' }` before
  it loads anything, `OS_PROTOCOL_INCOMPATIBLE`. After `next.3`, `os validate`
  and `os build` refuse it too, so a control taken with the 19 CLI is that one
  refusal: take it with the 18 CLI, before the pins move. Move the range with
  the pins (an 18.x runtime refuses `'^19'`): `--write` rewrites a root
  `defineStack` manifest's; in a `composeStacks` project, change each package
  manifest by hand.
- **`--write`.** On `19.0.0-next.3` it does not follow the `exportsOf(…)` call
  a `create-objectstack` project wires its collections through: it writes none
  of that project's edits, lists each `not written [helper]`, and exits `0`.
  After `next.3` it follows that wiring, keeps each edit that stands on its
  own, says `Wrote N of M mechanical change(s)`, and exits `1` while it leaves
  an edit or the range to you; a disagreement its re-run cannot tie to one
  edit still restores every file.
- **The access matrix.** `os build` and `os compile` run this gate;
  `os validate` does not. The protocol-19 edits add `viewAllFields: true`
  beside View All and Modify All, so a project that commits
  `access-matrix.json` stops on "Access matrix drift". Run
  `os build --update-access-matrix`; the owner reviews and commits the matrix
  diff, the review of who can do what.
- **`os migrate apply --yes`**, per deployment, after `os migrate plan`:
  without `--yes` a non-interactive shell applies nothing and exits `1`.
- **`os migrate protocol --to 19`**, per deployment: a preview, then
  `--apply --yes`. Until that switch is recorded, a 19 `os serve`, `os dev` or
  `os start` refuses to start on a database an earlier release created.
- **Stored rows**, per deployment, with the 19 CLI: the stored pass below, a
  dry run, then `--apply --yes`. After `next.3` it exits `1` while a row would
  be served invalid, naming each row's fix.
- **Stored permission sets are never rewritten.** The stored pass only lists,
  under `viewAllFieldsReview`, each entry holding View All or Modify All and
  no `viewAllFields`, and still exits `0`: on 19 its holders already read no
  field another set hides. The owner decides each entry; to keep the reads,
  add `viewAllFields: true` to it through the metadata API.

### Stored rows: rehydration replays what the release carries

A deployment's `sys_metadata` rows are the other subject. At read time the
metadata loader and the ObjectQL plugin pass each stored row through
`applyConversionsToStoredItem`, which replays every conversion the release still
carries, **including entries retired from the load path**.

The rows on disk keep their old shape. The stored pass is read-only by default:

```bash
os migrate meta --stored                     # preview, writes nothing
os migrate meta --stored --type view --type object   # narrow the pass
os migrate meta --stored --apply --yes       # rewrite the rows
```

`--stored` takes no `--from`: a stored row carries its own history, so the
pass replays the whole chain.

## 2 · Semantic residue

A conversion can rename a key, drop a dead one, or lift a value onto its
declared block. It cannot make a decision. Everything it cannot do lands here.

### 2.1 Harvest the instruction sources — all of them ship

The prescriptions ship inside the installed package, offline. **Measured**
against the published `@objectstack/spec` file list:

| Source | Where, in a consumer project | Carries |
|:--|:--|:--|
| **Chain result** | `os migrate meta --from N --json` → `.specChanges` | The conversions + semantic entries for exactly the majors you cross. **Start here**: computed from the installed spec, so never stale. |
| **D4 projection** | `node_modules/@objectstack/spec/spec-changes.json` | The same data for every major, offline: `perMajor[].converted` and `perMajor[].migrated`. |
| **Tombstone prescriptions** | `node_modules/@objectstack/spec/json-schema/**` and `src/**/*.zod.ts` | Every retired key's `[REMOVED] …` fix-it text, greppable. |
| **FROM → TO tables** | `node_modules/@objectstack/spec/CHANGELOG.md` | The per-retirement narrative, including the "what to write instead" table. |
| **The error itself** | Your parse / `tsc` output | The same prescription string, when you hit it. |

```bash
# every tombstone prescription the installed spec carries, deduped (`| wc -l` sizes it)
grep -rho '\[REMOVED\][^"]*' node_modules/@objectstack/spec/json-schema/ | sort -u

# protocol version, support floor, and this crossing's conversion / semantic counts
node -e "
  const p = require.resolve('@objectstack/spec/package.json');
  const j = require(p.replace('package.json','spec-changes.json'));
  const to = parseInt(j.protocolVersion, 10);
  const e = j.perMajor.find(x => x.to === to);
  console.log(j.protocolVersion, 'floor', j.supportFloor, '| →', to + ':',
              e.converted.length, 'converted,', e.migrated.length, 'semantic');
"

# the FROM → TO table for one retired key
grep -n -B4 -A20 'transform' node_modules/@objectstack/spec/CHANGELOG.md | less
```

> **Not reachable from a consumer project**, so do not send anyone there: the
> conversion and migration registries (`src/conversions/registry.ts`,
> `src/migrations/registry.ts`) and the platform repo's generated upgrade guide
> are **not** in the published package — only `src/**/*.zod.ts` is.

### 2.2 The residue classes

**R1 · Intent choice.** Where it matters, the conversion that drops the key
also emits a notice naming the site.

**R2 · Custom code calling a retired API.** The chain's semantic entries name
these: a service slot that no longer exists, an engine method that was removed,
a context field that was renamed. Metadata parses fine; the project's own
TypeScript is what breaks.

### 2.3 A worked R1 — the retired field-mapping `transform`

The shape in a protocol-16 project:

```jsonc
{
  "connectors": [{
    "name": "sap_erp",
    "fieldMappings": [
      { "source": "order_value", "target": "order_total",
        "transform": { "type": "javascript", "expression": "value / 100" } }
    ]
  }]
}
```

The chain deletes the key (`field-mapping-transform-removed`), then all of
`fieldMappings` (`connector-sync-keys-removed`), whose tombstone *is* the
prescription: **nothing ever ran any connector field mapping**.

The prescription names one live target; the rest is a business decision:

| If the intent was… | The v17 home is… |
|:--|:--|
| per-row value shaping on import | **Import mapping** `mapping.fieldMapping[].transform`: string enum, settings in `params`; REST import runs `none`/`constant`/`map`/`split`/`join`/`trim`/`uppercase`/`lowercase`, resolves `lookup` references, rejects `javascript` (400). |
| multi-source, multi-stage transformation | **nothing** — the L2 ETL layer retired at 17, unexecuted. Do it where it runs: warehouse ELT, a `flow`, a job. |
| nothing — the value was already correct | delete the key and record that the transformation never ran. |

That third row is frequently the truth: no connector sync ever ran, so no value
ever passed through this mapping. Where the data really comes from, and whether
it is right, only the owner can answer.

### 2.4 Decide alone, or ask the owner

The rule is in `SKILL.md`. What each condition looks like:

- **Evidence in the project**: the skill that already owns the tool, the import
  that already exists, the field the predicate already references.
- **Capability re-declared somewhere new**: agent tooling that has to move
  inside a specific skill is the canonical shape.

### 2.5 Working an R2 — retired APIs in the project's own code

Grep the project's own source for each surface the chain's semantic entries name:

```bash
# from the chain's own output — the surfaces it says it cannot fix for you
os migrate meta --from 18 --json | node -e "
  let s=''; process.stdin.on('data',d=>s+=d).on('end',()=>{
    for (const t of JSON.parse(s).todos) console.log(t.surface);
  })"
# then, for each surface, search the project (not node_modules)
grep -rn "<surface-token>" src/ app/ --include='*.ts' --include='*.tsx'
```

### 2.6 Working an R3 — the prose sweep

Run it once the shapes are settled:

```bash
# every retired key name the installed spec knows, as a search list
grep -rho '\[REMOVED\] `[^`]*`' node_modules/@objectstack/spec/json-schema/ \
  | sed 's/.*`\(.*\)`.*/\1/' | sort -u > .upgrade/retired-names.txt
```

Then sweep the project's `*.md` (READMEs, ADRs), comments, seed fixtures, and
its AI conventions file, which the next agent loads before it writes anything.

## 3 · Acceptance

### 3.1 Typed

A retired key is a tombstone whose input type is `never`: assigning to it fails
to compile at the authoring site. A green `tsc --noEmit` is therefore positive
evidence that no retired key survives in typed sources.

### 3.2 Parse-gated

The same tombstone rejects at parse time, and the rejection carries the
prescription rather than a generic "unrecognized key". This is the channel that
catches metadata `tsc` cannot see: JSON files, database rows, anything built at
runtime. You do not have to do anything to enable it — but you **do** have to
prove it is live for this project, because a schema that silently strips is
indistinguishable from one that accepts. See
[the reverse check](#reverse-check).

### 3.3 Validate

```bash
os validate            # green is the criterion
os validate --strict   # warnings become errors — agree with the owner whether this is the bar
```

`os validate` runs two passes: the protocol schema (where tombstones reject) and
the author-time rule set. Read the two separately — a rule finding about a
missing sharing model or an options-less choice field is a project-quality
issue the control already shows.

Some conversions are **migration-chain-only**: the loader does not apply them
and no tombstone rejects the old shape, because the change is a default flip,
not a rename: auto-applying it would stamp a constraint onto sources that
deliberately omit it. Protocol 19 ships such a flip,
`permission-view-all-fields-beside-record-bypass`: View All with no
`viewAllFields` still parses, and no longer reads every field. The chain, not
the parse, knows.

Why `--from <target-major>` proves nothing: `--to` defaults to the highest major
this build carries a step for, so the range is empty — no step runs, `applied`
is `[]` whatever the metadata holds, and the JSON says so with
`replayedNothing` (its `widestRange` is `null` there: no wider range exists
from that `--from`) — or it holds only the next major's step. `todos` is
semantic residue, Layer 2's business, not a failure.

### 3.4 The report — the human half

Write `.upgrade/REPORT.md`, a document a maintainer can read in five minutes
and a year from now:

```markdown
# Protocol <from> → <to> upgrade — <project>

**Status:** complete | complete with N open decisions
**Spec:** <installed @objectstack/spec version>  ·  **Chain:** <from> → <to>
**Verified:** `os validate` green · `tsc --noEmit` green · replay <from> → <to> applies 0 mechanical changes

## 1 · Mechanical (applied by the chain)

| Site | Change | Conversion |
|:--|:--|:--|
| `sharingRules[0].accessLevel` | `'full'` → `'edit'` | `sharing-rule-access-level-full-to-edit` |
| … | | |

_N sites, M conversions. Ported into sources from `os migrate meta --out`._

## 2 · Semantic residue (decided)

### `connector.fieldMappings[].transform` — RESOLVED
- **Site:** `src/connectors/sap.ts:24`
- **Prescription:** <verbatim from the tombstone>
- **Options:** import-mapping `transform` · ETL step · delete
- **Decision:** delete — owner confirmed the values arrive pre-scaled.
  _Decided by: <who>, <date>._
- **Verified:** `os validate` green; nothing ever read the key, so no data changes.

## 3 · Open decisions

| Item | Site | Options | Recommendation | Blocking? |
|:--|:--|:--|:--|:--|
| `agent.tools` → which skill | `src/ai/support-bot.ts:12` | `crm_case_management` · new skill | `crm_case_management` | no — parses without it |

## 4 · Pending, per deployment

- [ ] `os migrate files-to-references` — media values only warn until it passes.
- [ ] `os migrate value-shapes` — stored reference/JSON values unchecked until it passes.
- [ ] `os migrate meta --stored --apply` — before any release that drops their conversions.

## 5 · Not changed, and why

- <retired surface the project never used>  — no occurrences.
```

<a id="reverse-check"></a>

### 3.5 Prove the gate is real, do not assume it

Make the parse gate fire once before you report it as evidence: take a value the
chain *would* have converted, put it back after migrating, and parse it.

```bash
# a stack that still carries a retired key, fed straight to the schema
os validate .upgrade/residue-probe.config.mjs
```

The probe is a plain data literal because `os validate` loads the config
without authored-source mode, and every `define*` helper is a `Schema.parse()`:
a probe written the way a real config is written throws *inside the load*.

Predict the outcome **before** you run it, then record which one you actually
got — "it passed" is a different fact in every row:

| Outcome | What it means | Your acceptance evidence |
|:--|:--|:--|
| Rejected, error carries the fix-it text | A tombstoned key. Not "unrecognized key", not a deprecation label — the prescription *is* the error. | The refusal itself, quoted. |
| Accepted, and the chain rewrites it | A conversion with a live load-path acceptance window. | The chain's diff — not the parse gate. |
| Accepted, and `validate` stays green | A migration-chain-only conversion ([3.3](#33-validate)). | Only the acceptance replay sees this class. |

### 3.6 Stored rows: assert them, do not believe them

For a **deployment**, the stored pass is the assertion: run it read-only and
branch on the exit code:

```bash
os migrate meta --stored --json    # 0 = nothing left to rewrite, 1 = work left
```

That is what makes "this deployment is on protocol N" a CI check. Nothing gates
on it having run, and `0` does not cover the permission sets it only lists.

## The v17-canonical shapes, compiled

What the protocol-16 shapes in this skill's examples look like after the
upgrade. This block is type-checked against the published spec:

<!-- os:check -->
```typescript
import { ObjectSchema } from '@objectstack/spec/data';
import { defineAgent } from '@objectstack/spec/ai';

// `conditionalRequired` → `requiredWhen`; `required` now also states the
// physical constraint explicitly via `storage.notNull`.
export const Lead = ObjectSchema.create({
  name: 'crm_lead',
  sharingModel: 'public_read_write',
  label: 'Lead',
  fields: {
    name: { type: 'text', required: true, storage: { notNull: true } },
    status: { type: 'select', required: true, storage: { notNull: true },
      options: [{ label: 'New', value: 'new' }, { label: 'Qualified', value: 'qualified' }] },
    due_date: { type: 'date', requiredWhen: 'record.stage == "closed"' },
    notes: { type: 'textarea' },
  },
});

// Agent capability is reached through skills — there is no inline tool list.
export const SupportBot = defineAgent({
  name: 'crm_support_bot',
  label: 'Support Bot',
  role: 'Front-line support triage',
  instructions: 'Answer support questions and open cases when needed.',
  skills: ['crm_case_management'],
});
```

## Failure modes

| Symptom | What it actually is | Fix |
|:--|:--|:--|
| The acceptance replay still applies changes | The port is incomplete, or a source builds metadata at runtime from a shape the chain never saw. | Diff against `--out`; grep for the `conversionId`'s surface in code that constructs metadata dynamically. |
| A retired key round-trips without error | The schema carrying it is not strict and the key is being stripped, or the key still has a live load-path window. | Determine which — the two need different acceptance evidence. See [the reverse check](#reverse-check). |
| `--apply` refused / stored-only flag rejected | `--apply`, `--yes`, `--force`, `--type`, `--database-url` mean something only with `--stored`. | Add `--stored`, or drop the flag; the authored-source chain writes only `--out` and, with `--write`, the sources. |
| `MigrationFloorError` | `--from` is older than the chain's support floor. | Upgrade to the floor by an older route first; the floor is a release-policy boundary, not an oversight. |

Every `--json` failure above carries a stable `error` code to branch on:
`stored_only_flag`, `missing_from_major`, `invalid_from` (a `--from` such as
`^18` or `18.x`), `unsupported_from_major`, `confirmation_required`,
`database_busy`.

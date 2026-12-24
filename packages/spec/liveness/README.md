# Spec liveness ledger

For a metadata-driven platform, **the spec is the product surface**: authors write
metadata against these schemas. A property that is parsed but has no runtime consumer
is a silent no-op — and for a *security* property, a silent no-op is **false
compliance** (e.g. `forceMfa: true` accepted and ignored). The metadata-liveness audits
(`docs/audits/archive/2026-06/2026-06-*-property-liveness.md`, with the three still cited
from an ADR or a changelog left in `docs/audits/`) found that large swaths of the declared
surface are DEAD.

This ledger makes that classification **explicit and regression-proof**: every property
of a governed metadata type must declare a liveness status with evidence, or CI fails
(the ratchet — you can't add new undeclared surface).

The gate checks **both directions**, and it took a while to notice the second one was
missing. Schema → ledger catches a property with no row (`UNCLASSIFIED`). Ledger →
schema catches a **row that outlived its property** (`ORPHAN`): when a key is removed
from a `.strict()` schema it leaves the walked shape, so the forward pass simply stops
asking about it and a stale `dead`/`live` claim rots in place — which is exactly what
the report `aria`/`performance` rows did for a full release, deleted by hand only
because someone happened to read the file. Note the asymmetry that makes this
error-prone: a `retiredKey()` tombstone **keeps** the key in the walked shape, so a
tombstoned key's row must **stay**, while a strict-removed key's row must **go**. The
route decides the disposition — see `scripts/liveness/orphans.mts` and
`.claude/skills/spec-property-retirement/SKILL.md` §2.

## Source of truth = the metadata-type registry

The gate reads `BUILTIN_METADATA_TYPE_SCHEMAS` (`packages/spec/src/kernel/metadata-type-schemas.ts`)
via `listMetadataTypeSchemaTypes()` / `getMetadataTypeSchema()` — **the same registry the
runtime `/api/v1/meta/types/:type` endpoint and the Studio metadata-admin forms use**,
i.e. the set of *registered* metadata KINDS. It walks each type's Zod schema
directly (not `z.toJSONSchema`, which throws on `object`/`action`).

This matters: the older gate read the generated `json-schema/` directory, which omits
most top-level authorable types (object/field/flow/action/...) — so it was blind to the
core surface. The registry is complete *as a registry*.

⛔ **Registered is not the same set as authorable, and this page used to say it was** —
"i.e. exactly the set of *authorable* metadata types" was the sentence #17356 measured
false for the reachability gate and #18133 for this one. `listMetadataTypeSchemaTypes()`
deliberately does not enumerate `UNREGISTERED_KIND_SCHEMAS` (#6245: enrolling those
entries there "would claim a status this change is careful not to grant"), yet the kinds
bound in that map are authored on every boot through their stack collections
(`connectors:` / `sharingRules:` / `analyticsCubes:` / `webhooks:`) and on every write
through `PUT /api/v1/meta/:type/:name`. So the WALK is registry-rooted, as above, while
the **governance denominator** — whom a ledger must exist for — is the registered kinds
UNION `listUnregisteredKindSchemaTypes()` (#6931), computed by `authorableTypes()` in
`check-liveness.mts`. Every run prints that denominator and how it is composed, because
a type in no bucket produces no row anywhere: without the printed count, "nothing
ungoverned here" and "never looked" are the same output.

**Spec-only exception (`SPEC_ONLY_SCHEMAS`).** A type can be authorable yet deliberately
*not* registered — `webhook` is the case: its schema is authored on a Stack/connector but
registering it as a metadata type would switch on Studio webhook CRUD, `saveMetaItem`
overlay acceptance, and diagnostics sweeping, which is wrong while the surface is still
disconnected from the `sys_webhook` dispatcher (#3461). Since being off the registry is
*itself* how such a drift hides, the gate resolves these through a small
`SPEC_ONLY_SCHEMAS` override in `check-liveness.mts` (consulted before
`getMetadataTypeSchema`) — it only needs to **walk** the schema, not register it. When a
disconnect like `webhook`'s is resolved (materializer built or surface retired), fold the
type back onto the registry and drop the override.

`query` is the second override, and a permanent one (#4286): `QuerySchema` is not
metadata at all but the **request surface** — the client SDK QueryBuilder's output and
the `POST /data/:object/query` body. It is authorable by every API caller yet never
stored as stack metadata, which is exactly why 12 declared-but-inert members survived
every other gate: this ledger governed what authors write into metadata files, and
nothing governed what callers write into a query. Unlike `webhook`, there is no
registry to fold it back onto — the override *is* its governance.

## Status vocabulary

| Status | Meaning |
|---|---|
| `live` | Has a runtime consumer. Cite it in `evidence`, preferably anchored to the consuming symbol — `file#symbol` — with `file:line` as an optional convenience; the renderer is in this repo, cited `ui/packages/app-shell/…#Symbol`; for another repo's path, prefix the realm — `cloud: packages/…` (see below). |
| `experimental` / `planned` | Declared, intentionally not enforced yet. Also read from a spec `.describe()` marker like `[EXPERIMENTAL — not enforced]`. |
| `dead` | Parsed, no consumer **anywhere the census looked**. Tracked for **enforce-or-remove** (ADR-0049). A key that is dead here but enforced in a sibling repo is NOT `dead` — it is `live-elsewhere`, below. |
| `live-elsewhere` | Dead here by measurement, **genuinely enforced in a sibling repo** (#13483). Not deletable. The worked example is `manifest.runtime` as it was graded until #27123, "ENFORCED AT THE CLOUD PUBLISH GATE, NOT ENFORCED AT LOAD": its load side belonged to this repo's loader, and when #27123 wired that loader (the boot-time tier dispatch for plugins `os plugin install` installed) the row flipped to `live`. No row is `live-elsewhere` today; the status and its criteria stand for the next key that fits. A key whose consumer is the closed cloud runtime is `live` with a `cloud`-attributed pointer instead (`agent.json`'s `_note`). Carries its own gate-executable criteria — see the section below. Ledger-entry-only (no `.describe()` marker). |

Resolution per property: **ledger entry → spec `.describe()` marker → UNCLASSIFIED**.
Framework provenance/lock fields (`_lock*`, `_provenance`, `_packageId/Version`,
`protection` — ADR-0010) are auto-classified `live`.

### Writing `evidence` so the gate can check it

The gate extracts every **repo-rooted** path from an `evidence` string (one
starting with `packages/`, `apps/`, `content/`, …) and resolves it against this
checkout. Prose around the paths is fine and encouraged — `packages/spec/src/stack.zod.ts
(mergeActionsIntoObjects stable-sorts each group)` resolves the path and ignores
the parenthetical.

**Anchor the consuming symbol, not (only) a line** (#12516). A citation may be
written `packages/…/file.ts#dispatchFlowAction` — the proof-ref `#` convention
applied to the citation grammar — and the gate then verifies the symbol is
still in the cited file (`✗`, exit 1 when it is not; a malformed anchor — not
one identifier — also fails, the `verifiedAt` bad-date asymmetry one field
over). Prefer this form. A **line number rots in range**: the file exists, the
line is inside it, the file names the key, and the consumer has simply moved to
a different line of the same file — every check passes and the pointer is
wrong. Measured: the two `action.json` entries repointed with fresh line
numbers on 2026-08-25 had both drifted that way by 2026-08-26, because their
1670-line file is actively edited — the more precisely a line is cited, the
faster it rots. A symbol moves *with* the consumer, so the anchor survives
exactly that movement, and when the consumer is renamed or deleted the gate
goes red — a direction a stale line can never produce. A line may still ride
along (`file.ts#symbol:150`, either order): it stays a human convenience,
bounded by the past-EOF check, and the symbol is the load-bearing half.

**A repo-local path that does not resolve FAILS CI** (`✗`, exit 1 — since #5623;
it was a non-failing `⚠` before, calibrated for the parser bug described in the
note below rather than for the parser we have). A `live` verdict *is* its
evidence pointer, so a pointer into thin air is a claim nothing can falsify — and
a directory move or a rename is the whole cost of getting there. Repair it, or,
if the consumer is genuinely gone, re-classify the property under ADR-0049
enforce-or-remove instead of repointing at a plausible survivor.

**A path in another repo must say so**, or the gate will report it as rot —
attributed paths are counted and never resolved, so they cannot fail this check
(that boundary is deliberate: the closed cloud runtime's files are legitimately
absent here):

```jsonc
"evidence": "cloud @cb8ee7ff: packages/service-ai/src/tools/action-tools.ts#buildParametersSchema"
"evidence": "carried onto the tool definition (cloud packages/service-ai/…/action-tools.ts) but no runtime here"
```

A realm marker (`cloud`, `ee`) attributes the paths that follow it, up to the
next clause boundary (`;` or `)`), so a string can cite both repos —
`framework` switches back explicitly. `packages/services/service-ai/…` is always
treated as foreign: that is the closed cloud runtime, and `packages/services/`
here ships every sibling service except it. A path that is not repo-rooted
(`app-shell/MetadataProvider.tsx`, `action-button/-group`) reads as prose and is
neither resolved nor reported.

**The renderer is not another repo.** objectui merged into this one as `ui/`
(#25677), so its files are cited like any other path — `ui/packages/app-shell/src/views/RecordDetailView.tsx#RecordDetailView`
— and held to the same standard: the file exists, a cited line is inside it, an
anchored symbol is in it, and the file names the key. `objectui` is a **retired**
realm marker (`RETIRED_REALMS` in `scripts/liveness/evidence.mts`): a path still
attributed to it FAILS, with its `ui/` spelling printed as the remedy. It cannot
stay foreign (counted, never resolved, it would never fail) and it cannot be read
as local either: both trees have a `packages/core/`, so `objectui: packages/core/…`
could pass on a file that never was the reader. A path already spelled `ui/…` is
local whatever prose precedes it, so a dated reading may keep naming the old repo —
`ui/packages/layout/src/NavigationRenderer.tsx (:961 at objectui @940ba24)` — and
that is exactly how #25712 re-rooted the 164 renderer rows: a `path:NNN` whose cited
block is byte-identical at one offset of today's file was relocated there; any other
line left the pointer and stayed behind as that dated prose, because a line read at
an old objectui commit is not a line of this checkout.

> This replaces the old advice to write objectui paths "as prose to avoid false
> stale-flags." That was a workaround for a parser bug — the check took
> `evidence.split(':')[0]` as the filename, so any prose made it fail. It flagged
> **48 of 227 entries and every one was a false positive**, which buried the one
> real rotted pointer in the list (`object.enable.clone`, whose consumer had
> moved from `@objectstack/objectql` to `@objectstack/metadata-protocol`). A
> permanently-noisy check is a check nobody reads — the same way a stale ledger
> entry is a claim nobody re-tests.

### `verifiedAt` — the re-verification clock

An entry may carry `"verifiedAt": "YYYY-MM-DD"`: the date a human last closed the
call graph for that property. It exists because **twice** an entry has been
falsified by code moving under it — `flow.status` (#3711) and `action.undoable`
(#3714), both *understated*, both found only because a sweep aimed at the
opposite failure happened to walk past them. Nothing in the gate previously
asked how old a claim was, so a stale entry stayed invisible until someone
tripped over it.

```jsonc
"undoable": {
  "status": "live",
  "verifiedAt": "2026-07-28",
  "evidence": "objectui @732b1bf — CALL GRAPH CLOSED BY HAND: …"
}
```

Two rules, and the asymmetry between them is the point:

- **Age never fails CI.** Re-verification is a worklist, not a merge gate. Every
  run prints one summary line; `pnpm check:liveness --stale-verification[=days]`
  prints the worklist (stale oldest-first, then the undated ones). Default
  threshold 180 days.
- **A malformed or future-dated `verifiedAt` DOES fail CI.** A date the parser
  can't read would silently exempt that entry from every staleness window —
  which is the same silent-no-op shape this whole ledger exists to catch. Fail
  loudly instead.

Most entries predate the field and are simply undated; date them as you
re-verify rather than back-filling guesses. **For cloud-side evidence, pin the
commit** (`cloud @15f55df`) — `action.undoable`'s objectui reader line numbers had
already drifted by 28 lines one day after the issue citing them was filed.
Renderer evidence needs no pin since the merge (#25712): `ui/` is this checkout,
and the gate bounds its lines and anchors on every run.

### `producer` — a consumer is only HALF the call graph (#4837)

`live` means **authoring the property changes runtime behaviour**. A cited
consumer proves something *reads* the key. It does not prove the read has an
effect, because a read can depend on a second input that nobody supplies.

`seed.json` marked `Seed.env` **live**, evidence `seed-loader.ts` line 91, note
*"filterByEnv drops datasets whose env list excludes the running
environment."* Every word of that was checkable against the file, and the
verdict was still false:

> Line 91 really did call `filterByEnv(request.seeds, config.env)`. But none of
> the **six** call sites that build a `SeedLoaderRequest` — app boot, per-org
> replay, hot reload, package apply, draft publish, marketplace install — ever
> passed `env`. So `config.env` was permanently `undefined`, `filterByEnv`
> returned its input on its first line, and `dataset.env` was **never read at
> all**. The evidence pointed at the consumer; the property was dead at the
> **producer**.

The unit test made it worse rather than better: `seed-loader.test.ts` has always
had a passing `should handle environment filtering` case — because the test
supplies `config.env` itself. The mechanism was correct throughout; only the
wiring was missing, and the ledger and the test both looked exclusively at the
mechanism. This is the shape Prime Directive #10 already names in another
context: **a `case` label is not enforcement; check the call site** (#3106).

Hence the criterion:

> When a property's runtime effect depends on a **second input that some
> producer must supply**, a `live` verdict requires evidence on the producer
> side too. Cite it in `producer`.

```jsonc
"env": {
  "status": "live",
  "evidence": "packages/metadata-protocol/src/seed-loader.ts:191 (filterByEnv drops …)",
  "producer": "packages/metadata-protocol/src/seed-loader.ts:174 — load() resolves the comparison environment itself (resolveEnvConfig), rather than trusting a caller to pass it"
}
```

`producer` resolves through **the same resolver as `evidence`** — repo-rooted
paths must exist or CI fails; cross-repo paths are attributed and counted. A
call-site claim nothing can falsify is precisely what this field exists to
remove, so it does not get a weaker standard than the pointer it completes.

Which entries need one. The risk is highest for **optional config with a
default**: those always "have a value" in the type system and can still be
`undefined` at runtime.

| Shape | Needs `producer`? |
|---|---|
| The consumer reads the authored value directly (`hook.priority` orders hooks) | no — the author IS the producer |
| The consumer compares the authored value against something a caller supplies (`seed.env`) | **yes** — cite who supplies it |
| The consumer reads it out of an options/config object built elsewhere (`job.timeout`) | **yes** — cite the threading site |
| The property is `dead` | no — there is nothing to produce |

Absence never fails CI (most of the ledger predates the field, and back-filling
guesses is the sin this records). `pnpm check:liveness --producer-gap` prints
every `live` entry citing a consumer only — an upper bound on the debt, to be
triaged with the table above rather than read as a defect list. A **malformed**
value does fail.

### `evidenceScope` — how wide the last look actually was (#4895)

Four measured verdicts were reached by searching **this repo only**, and
published as though they covered every consumer:

| # | Verdict | What the search missed |
|---|---|---|
| 1 | `app.homePageId` tombstoned "no shell ever read it" | objectui's `AppContent.resolveLandingRoute()` had been reading it all along (corrected in #4709) |
| 2 | `flow.nodes.children.position` marked live, "designer canvas layout" | the designer wrote its own `ui:{x,y}` and **nothing** read `position` — a false *live*, the opposite direction |
| 3 | `HttpMethod` reported unused | the scan matched only `import … from` |
| 4 | `Notification` / `NotificationConfig` removed on "zero importers" | objectui re-exported them with `export … from`, and the real consumers imported from `@object-ui/types` — **two hops**, so even a scan covering `export … from` misses it while it matches on the spec specifier |

Case 4 is the one that decides the method: **no amount of text or specifier
matching is sufficient**. A negative cross-repo claim has to follow the resolved
symbol graph through re-export chains, or it is a guess with a citation. Every
barrel package adds a blind spot, and the renderer repo is all barrels.

`evidenceScope` records what was actually done, as data:

| Value | Means |
|---|---|
| `in-repo` | the call graph was closed inside this repo only |
| `cross-repo` | a named foreign realm was walked too — say **which**, in the evidence, and **pin the commit** (`cloud @15f55df`): `action.undoable`'s reader line numbers drifted 28 lines in one day (#3714) |

`in-repo` covers `ui/` — the renderer is this repo since #25712, which moved the
scope of every re-rooted renderer row from `cross-repo` to `in-repo` (a row that
also cites `cloud` kept `cross-repo`; an undeclared scope stayed undeclared).

Absent = scope undeclared, a worklist row rather than a failure; the field is
younger than nearly every entry. A value outside the vocabulary FAILS, the same
asymmetry as `verifiedAt` — a value the parser cannot read would silently exempt
that entry from every future sweep.

⚠️ A `cross-repo` claim means "the realms named in the evidence", never
"everywhere". The **`cloud`** realm is the hard case: the closed runtime is not
reachable from an open-source checkout, and reachability is seat-dependent even
for agents (`add_repo` on cloud is denied from some seats while the 2026-08-24 reading
recorded in commit be21955ba and the #12400 reading prove cloud-capable seats exist) — which is exactly the
constraint the `live-elsewhere` discipline below is built around.

### `live-elsewhere` — dead here, enforced in a sibling repo (#13483)

The verdict for a key with **zero local dispatch and a real foreign enforcer**.
No row holds it today. The account below is the worked example, kept as it was
measured: the template was `manifest.runtime` until #27123 flipped that row to
`live` (see the end of this account): two CLI echo lines here, and the
cloud marketplace publish gate hard-rejecting (HTTP 422) an unverified
publisher requesting the `node` tier (#12400). `dead` lies about that key — read
alone it licenses deleting the marketplace's trust-gate input, which the
maintainer ruling of 2026-08-30 (executed by commit a9ee98992) explicitly ruled out — and `live`
overstates it, because the key's load side belongs to this repo's loader, and the row's own
note records it "ENFORCED AT THE CLOUD PUBLISH GATE, NOT ENFORCED AT LOAD". The gate itself
does not refuse `live` on cloud-only evidence: a cloud-attributed pointer is counted and
never resolved, because failing on one "would make the gate unsatisfiable for every
property whose consumer is the renderer or the closed cloud runtime" (the boundary pin in
`scripts/liveness/check-liveness.test.ts`). So a key consumed only by the closed AI runtime
stays `live` — `agent.json`'s `_note`: "These props are `live` because that cloud runtime
consumes them; the OPEN framework edition does not". Until #13483 the truth lived in a
qualifying sentence inside the row's `note`; prose is the weakest protection this ledger
knows. **#27123 flipped the row to `live`** on local evidence: the boot-time loader for
plugins `os plugin install` installed dispatches on the tier
(`packages/runtime/src/installed-plugin-loader.ts#dispatchPluginRuntime`: `node` loads in
process, `sandbox` / `worker` are refused by name), which is the load side the verdict
waited on. The criteria below, and the gate's checks of them, stand for the next key that
is dead here and enforced only in a sibling repo.

The gate cannot resolve another repo's file (deliberate — see the realm-marker
boundary above), so a `live-elsewhere` row is held to criteria the gate CAN
execute, all four enforced by `scripts/liveness/elsewhere.mts` (`✗`, exit 1):

1. **A foreign pointer.** `evidence` must attribute at least one path to a
   foreign realm — `cloud: packages/…/plugin-permission-audit.ts#auditPluginPermissions`
   — and should pin the foreign commit in the prose (`@15f55df`, house style
   since `action.undoable`). The verdict IS this pointer; without it the status
   is an unverified label.
2. **`"evidenceScope": "cross-repo"`.** The claim is cross-repo by definition;
   an `in-repo` or absent scope asserts elsewhere-ness no look ever covered.
3. **A dated attestation.** `verifiedAt` is REQUIRED — the date someone with
   access to the named repo actually read the enforcer. Absent is legal on
   every other status because the file/line/symbol/key-mention checks keep
   watching local citations between re-verifications; nothing can watch a
   foreign enforcer from here, so an undated elsewhere-claim would be
   unfalsifiable forever.
4. **Expiry.** Past 180 days (the ledger-wide freshness threshold — one policy,
   one place; what differs is the consequence) the gate fails demanding
   re-attestation. Expiry is the only mechanical event this repo can generate
   about a claim it cannot re-measure, so here — and only here — age is a merge
   gate rather than a worklist.

**Re-attestation means re-reading, never re-stamping.** Someone with access to
the named repo reads the enforcer at its current head, repairs the pointer if
it moved, re-pins the commit, and stamps `verifiedAt` with that reading's date.
⛔ Re-stamping the date without the reading is the "trust the prose" downgrade
this status exists to end. If the window closes and no seat with access can be
found, the red build **is** the escalation: the row goes back to the maintainer
(needs-user-decision) to rule whether an unverifiable pointer still counts as
evidence. Trust is time-boxed, never institutional.

A local read that appears alongside (e.g. the CLI echo lines) belongs in the
`note` — the `evidence` field carries the foreign enforcer. Any repo-local path
a `live-elsewhere` entry does cite is held to the full scanned-status standard
(existence, line bound, symbol anchor, key mention), same as everyone else's.

### ⚠️ An authoring/preview renderer is NOT a runtime consumer

> **Scope narrowed 2026-08-10 (#7131) — read the next section with this one.** What
> follows holds for a property that claims to **do** something: gate, bind, route,
> filter, enforce. It does *not* settle a property whose declared effect is simply
> to **be shown**, where the render is not a stand-in for the behaviour but *is* the
> behaviour. None of the thirteen re-verifications below is reopened by that split —
> all thirteen are behavioural keys.

`live` means **authoring the property changes runtime behaviour**. A Studio
`*.metadata-form.ts` input or a `metadata-admin/previews/*Preview.tsx` panel merely
*echoes back what the author typed* — it proves the property round-trips, never
that anything acts on it. A 2026-06 sweep that "missed objectui" over-corrected
and marked **13 properties `live` citing only a preview renderer**; of those,
three were re-verified in 2026-07 and **all three were wrong or misleading**:

- `skill.permissions` — no gate anywhere (corrected → `dead` + `authorWarn`)
- `agent.knowledge` — retrieval scope comes from the LLM's tool args (corrected → `dead`)
- `action.disabled` — enforced on **one of six** rendering surfaces at the time;
  the verdict was right for the wrong reason and hid a five-surface silent
  no-op (evidence corrected; the gap itself fixed in objectui#2863)

**All thirteen have now been re-verified (2026-07, #3686). Final tally: 3 stand
as `live`, 10 were wrong** — a 77% error rate for the preview-renderer standard:

| Verdict | Properties |
|---|---|
| `live`, evidence corrected to the real reader | `action.execute`† (the spec transform's parse-time lowering — the second reader, objectui's ActionRunner, resolved the `target`/`execute` pair in the *opposite* direction; aligned and the alias dropped from the parsed output in #3713), `action.disabled` (six render surfaces), `flow.status` (engine gates binding + execution since `497bda853`) |
| corrected to `dead` + `authorWarn` | `action.shortcut`, `action.bulkEnabled`, `flow.active`, `skill.triggerPhrases`, `tool.category`, `tool.requiresConfirmation`, `tool.active`, `tool.builtIn`, `skill.permissions`*, `agent.knowledge` |

\* `skill.permissions` was subsequently pruned outright — it was never enforced.

† `action.execute` did not survive the correction either: the parse-time lowering
this row credits was removed with the alias in protocol 17 (#3855), and the entry
is `dead` since commit cae2169cf. The tally above stands as the record of what the 2026-07
sweep found; it is not a current-state claim, which is why this row gets a
footnote rather than a rewrite.

Note the two failure directions the sweep exposed. Most entries **overstated**
liveness. But `flow.status` was *understated*: the file-level note still said
"status/active gate nothing", true when written and falsified a month later by
`497bda853`. `action.undoable` was the same shape (#3714): marked `experimental`
on a #1992-era "no runtime reader yet" note that objectui falsified with two
readers. **A ledger entry is a claim with a timestamp; code moves under it
in both directions.** An entry is worth re-verifying, not trusting indefinitely
— see the methodology below.

When in doubt, the honest status is `dead`, which warns its authors with no
`authorWarn` marker (see *Author warnings* below): an author who gets a
warning for a property that turns out to work loses nothing *at runtime*; an
author who gets silence for a property that does nothing ships a bug. But the
ledger is also read as a capability catalogue — by authors and by AI — so an
understated entry does have a cost: `undoable` sat behind a "declared but NOT
enforced" warning for a month while it worked, which is an invitation to skip a
shipped feature. Erring toward `dead` is the right default *and* a debt to
re-verify.

### Designer previews count as consumers (maintainer ruling, 2026-08-10, #7131)

The section above is the *over-claim* guard. It also produced an under-claim, and
the maintainer settled it directly:

> **Maintainer ruling (2026-08-10, directed in session `session_01BPWqbmEFU8gJepBJTHESXd`): previews count as consumers.**
>
> A designer preview that renders a key to a human is a runtime consumer — the ledger's "no runtime consumer" verdict must include metadata-admin preview read points. The affected docs-shaped rows (`job.label`/`job.description`, `translation.label`/`.name`) re-grade from dead to live, and the ledger methodology note records the principle so the next sweep asks the question mechanically.

**The mechanical rule, for the next sweep.** Before writing `"no runtime
consumer"` — or any wording that means it — **enumerate the metadata-admin preview
read points** for the type, under `ui/`, and say what you found. The population is
small, enumerable, and registered by type name, so this is a lookup and not a
search:

```bash
# 1. does this type have a preview at all?
git grep -n "registerMetadataPreview('<type>'" -- ui/
# 2. what does that preview read off the draft?
grep -n 'd\.<key>' ui/packages/app-shell/src/views/metadata-admin/previews/<X>Preview.tsx
```

An absent preview is a finding to record, not a step to skip — "the type has no
registered preview" is exactly the sentence a later sweep needs, and it is the one
`translation.label`'s superseded *"no runtime consumer **in this repo**"* was
missing. That hedge was never false; the cross-repo look simply was not taken,
which is the blind spot `evidenceScope` (#4895) exists to expose.

**Why this does not contradict the section above.** The two rules divide on what
the property claims, not on what the surface is:

| The property's declared effect | Does a preview render settle it? |
|---|---|
| **Display** — docs-shaped annotation, `label` / `description` / a title fallback | **Yes.** Being shown to a human is the whole of the claimed effect. There is no second layer where the "real" consumer would live, so the preview is not standing in for anything. |
| **Behaviour** — gates, bindings, routes, filters, permissions | **No.** The 2026-07 sweep's verdict stands unchanged: 10 of 13 preview-cited entries were wrong. A panel echoing `shortcut` back is not a keybinding, and echoing `permissions` back is not a gate. |

So the failure the section above records — a preview citation used as evidence
that *something acts on* the value — is untouched. What is corrected is the
opposite move: taking a preview's **absence from the search** as proof that
*nothing reads* the value, for a key whose only job was ever to be read by a
person.

**What `live` does and does not mean on a re-graded row.** `job.label` is `live`
because a human sees it in the designer; the scheduler still stores name/schedule
only, and the row says so. A re-grade is **not** an ADR-0033 change: these four
rows are docs-shaped, deliberately KEPT, and still not `authorWarn`'d — nothing
about enforce-or-remove moves. Cite the preview the way any in-repo evidence is
cited — `ui/…#Symbol` — with a `producer` naming the `registerMetadataPreview`
call plus the surface that resolves it: a preview no registry hands a draft to is
a read point that never runs.

### How to verify a claim without fooling yourself

Three false conclusions were published during this sweep, all from the same
mistake: **a strong negative claim ("nothing reads X") resting on a search whose
result set was silently truncated or filtered.** Concretely:

1. `… | head -3` hid the real hit further down the list.
2. A pathspec glob `packages/*/src` never matched the nested
   `packages/app-shell/src/layout/…`.
3. **On macOS, `git grep -E` silently does not honour `\b`** — `git grep -cE
   "\.active\b" flow.zod.ts` returns *nothing* on a file that provably contains
   three `.active` occurrences (`git grep -cw active` finds them). Any absence
   conclusion drawn from a `\b` pattern on this platform is a false negative.

So: a grep can only prove **presence**. To prove absence, either close the call
graph by hand (declaration → registration → accessor → *caller*, which is how
`action.shortcut` and `tool.active` were settled) or — cheapest and most
decisive for this ledger — **author the property, boot the app and look**. That
is how the `app.badge`/`separator` question was finally settled after two wrong
grep-based rounds.

## Runtime proofs — prove-it-runs (ADR-0054)

`live` today means only *a static pointer to a consumer* — proof that something
*reads* the property. That is necessary but not sufficient: a property can be live
at every layer yet **broken end-to-end** (the break lives in the integration —
engine ↔ driver ↔ service ↔ HTTP). [ADR-0054](../../../docs/adr/0054-runtime-proof-for-authorable-surface.md)
adds the third leg: for a defined class of **high-risk** authorable properties, a
`live` entry must carry a **`proof`** — a reference to a `@objectstack/dogfood` test
that authors the property against the real in-process stack and asserts the runtime
outcome.

```jsonc
"type": {
  "status": "live",
  "evidence": "packages/objectql/src/engine.ts",
  "proof": "packages/qa/dogfood/test/field-zoo-roundtrip.dogfood.test.ts#field-type-roundtrip"
}
```

**The contract.** A `proof` is `"<repo-relative-file>#<proof-id>"`. The dogfood test
self-declares the id with a greppable tag near its top:

```ts
// @proof: field-type-roundtrip
```

The gate validates **statically** (it never runs the test — that's the dogfood
gate's job, keeping this gate seconds-cheap): the file must exist **and** declare the
`@proof: <id>` tag. A bound entry must point at *its own class's* proof. The reverse
is also checked: a `@proof:` tag under `packages/qa/dogfood/test/**` that isn't
registered in `../scripts/liveness/proof-registry.mts` is flagged (warning) so a new
proof gets wired in.

**The ratchet (the authoritative high-risk-class list).** Defined in
`../scripts/liveness/proof-registry.mts`. A class is **CI-enforced** (`bound`) only
once it has *both* a runtime proof *and* a governed ledger entry to carry it — the
binding lands one class at a time (ADR-0054 §3), never as a big-bang backfill.

`proof-registry.mts` is the source of truth; the tables below mirror it.

**Bound — a `live` classification on these entries REQUIRES its proof:**

| High-risk class | Ledger binding | Proof (`packages/qa/dogfood/test/…`) |
|---|---|---|
| Field types | `field.type` | `field-zoo-roundtrip#field-type-roundtrip` |
| RLS / sharing (pre-image) | `permission.rowLevelSecurity.using` | `rls-fixture#rls-by-id-write` |
| RLS `check` (post-image) | `permission.rowLevelSecurity.check` | `showcase-d3-d4-capabilities` |
| Master-detail controlled-by-parent | `object.sharingModel` | `controlled-by-parent#cbp-controlled-by-parent` |
| Scope-depth read grants | `permission.objects.readScope` | `showcase-scope-depth` |
| Scope-depth write grants | `permission.objects.writeScope` | `showcase-scope-depth-write#showcase-scope-depth-write` |
| Ownership anchor + bulk writes | `permission.objects.modifyAllRecords` | `owner-anchor-and-bulk-writes` |
| Delegation of duty | `position.delegatable` | `delegation-of-duty#delegation-of-duty` |
| Static readonly write | `field.readonly` | `showcase-static-readonly#readonly-static-write` |
| Attachments capability gate | `object.enable.files` | `attachments-permission-matrix` |
| Analytics dims/measures | `dataset.dimensions.dateGranularity` | `analytics-timezone#analytics-tz-bucketing` |
| Flow nodes | `flow.nodes.type` | `flow-node#flow-node-execution` |
| Flow runAs identity | `flow.runAs` | `flow-runas#flow-runas-identity` |
| Data lifecycle (ADR-0057) | `object.lifecycle` | `storage-growth#adr0057-lifecycle-bounded-growth` |
| Webhook materialization | `webhook.object` | `webhook-materialization#webhook-materialization` |
| Object semantic roles (ADR-0085) | `object.highlightFields`, `.stageField`, `.fieldGroups` | `semantic-roles#semantic-roles-served` |
| Tab visibility | `permission.tabPermissions` | `me-apps-and-everyone-baseline#me-apps-and-everyone-baseline` |

**Registered but unbound.** A proof with no authorable property to ratchet is
still registered — otherwise its `@proof:` tag reads as an orphan — and records
*why* rather than faking a binding:

| Proof | Why unbound |
|---|---|
| `form-widget-resolution` | no proof written yet (ADR-0054 Phase 2); `view.form.*` is governed and can carry it |
| `flow-runas-schedule` | guards `flow.runAs`, already bound to `flow-runas-identity` — one entry carries one `proof` |
| `showcase-scope-depth-fallback` | guards `permission.objects.readScope`, already bound — this is the CLI-wiring sibling |
| `showcase-agent-intersection` | a runtime principal-resolution invariant (`onBehalfOf`), not authorable |
| `showcase-agent-scope-ceiling` | the OAuth-scope → ceiling-set mapping lives in the runtime resolver |
| `showcase-bu-hierarchy-sharing` | stack-level `sharingRules`, not a governed per-type property |
| `showcase-declarative-rbac-seeding` | stack-level `roles`/`sharingRules` seeding, same shape |
| `showcase-permission-zoo` | a breadth guard over the whole ADR-0090 surface, not a single-property gate |

Two habits this table is meant to enforce. **Register every proof**, so the
orphan warning stays empty and means something. **Bind only what the proof
actually authors** — `owner-anchor-and-bulk-writes` binds `modifyAllRecords`,
which it exercises in both directions, and *not* the sibling `allowTransfer`,
which it only mentions in a comment. Binding a property a proof does not
exercise is the same false comfort as a preview renderer standing in for a
runtime consumer.

To bind a pending class: add its dogfood proof + `@proof:` tag, set `bound: true` and
its `ledgerBindings` in `proof-registry.mts`, add the `proof` to the ledger entry, and
confirm the gate is green. Because the gate also triggers on `packages/qa/dogfood/**`,
deleting or renaming a proof re-runs this check and the dangling reference is caught.

## Author warnings — closing the loop (verdicts, and `authorWarn`)

Classification is also fed back to the *author*. The liveness lint
(`packages/lint/src/lint-liveness-properties.ts`) reads these ledgers and emits a
**warning** when an authored item sets a property whose row warns — "you set this
expecting it to do something; at runtime it does nothing / isn't enforced / isn't
read yet" — under a rule id per verdict, with a corrective hint. `os lint`,
`os validate` and `os build` / `os compile` run it, and so does the runtime metadata
write door for `email_template`, `mapping` and `datasource` items. It is never an
error and never fails `os build`, but `os lint --strict` and `os validate --strict`
turn every warning into exit 1.

**The verdict decides which rows warn.** `authorWarn` only opts in a row whose
verdict does not warn on its own:

| Row | Warns when its property is authored | Rule id |
|---|---|---|
| `dead` | always — no marker needed | `liveness-dead-property` |
| `live-elsewhere` | always — no marker needed | `liveness-live-elsewhere-property` |
| `experimental` | always — no marker needed | `liveness-experimental-property` |
| `planned` | only with `"authorWarn": true` | `liveness-planned-property` |
| `live` | never — `authorWarn` on it is refused (below) | — |

| Field | Effect |
|---|---|
| `"authorWarn": true` | makes a `planned` row warn. On a `dead`, `live-elsewhere` or `experimental` row it changes nothing, because the verdict already warns. So leaving it off never keeps such a row quiet. |
| `"authorHint": "…"` | the corrective one-liner shown under the warning, on every row that warns. Without one, the verdict's default hint is shown: `dead`'s says "Remove it", `planned`'s and `live-elsewhere`'s say "Keep it", and `experimental`'s says the guarantee is not yet enforced. The row's `note` is never shown to an author, on any row: it is written for this ledger's maintainers. |

Two rules keep the warnings truthful. **Both bind whoever grades a row, not only
whoever marks one**:

1. **Grading a row `dead`, `live-elsewhere` or `experimental` is an author-facing act.**
   The verdict warns every author who sets the key, and fails their `--strict` run. No
   marker keeps it quiet. That includes benign display or doc metadata with no runtime
   reader (`description`, `tags`, `icon`): graded `dead`, it warns "Remove it" like any
   other dead key. So:
   - measure a display key against *Designer previews count as consumers* (above)
     before writing `dead`. A key that something shows to a person is `live`, and that
     measurement, not a missing marker, is what keeps it quiet;
   - a display key that is still `dead` after that warns, and the warning is the
     measurement speaking. ⛔ Never grade a row `live` or `planned` to silence it;
   - when the verdict's default hint is the wrong corrective for that key, give the row
     an `authorHint` that says the right one. The `note` cannot do that job.
2. **Booleans and materialized defaults.** The lint warns on a boolean only when it is
   `true`, and on any other value when it is present at all. Where the stack it reads
   has been parsed (`os validate`, `os build`, any `defineStack` config), schema
   defaults have already filled in, so it cannot tell an authored value from a default.
   A `default(true)` flag, or any key whose default materializes, would warn on every
   item that carries the default, whoever wrote it. So `authorWarn` stays off such a
   row, and a warning verdict on one warns every such item. `enable.searchable`
   (`default(true)`) is the shape; it is graded `live`, so the question does not arise
   for it. `mapping.errorPolicy` and `batchSize` were dead keys of this kind, and no
   warning could reach their authors truthfully, so they were retired instead (the
   `mapping` row below).

And one the gate enforces for you: **never on a `live` row.** `live` says authoring the key
changes runtime behaviour, so there is nothing to warn about — and the lint has no verdict
for it: its `describe()` throws a ledger-integrity error on a warned `live` row, which makes
`os validate` and `os lint` exit 1 on every stack that authors the key. `check:liveness`
refuses the combination at every depth and prints the warned-row census on every run. A
caveat an author still needs about a live key (a cadence nothing schedules yet) goes in the
key's `.describe()`.

The lint is ledger-driven: coverage grows with the ledger's verdicts (grading a row
`dead`, `live-elsewhere` or `experimental`) and with `authorWarn` opt-ins on `planned`
rows, not by touching the lint code. That holds only inside the types its walk visits:
objects (incl. `enable.*`) and their fields walk bespoke nesting, translation bundles
walk their locale entries, and every type listed in the lint's `TYPE_COLLECTIONS` is
checked as a flat stack collection, with container properties fanning out over arrays
(each flow node, each dataset measure). It reads a row and its direct `children`, no
deeper. A governed type the walk does not visit (`manifest`, `connector` and
`realtime_subscription` are three) warns no author through this lint, whatever its
rows say.

## Granularity — drill as deep as the ledger declares

A property is classified at the top level by default. A **container** property (object /
record / array-of-object) may be drilled via `"children"` to keep sub-properties
distinguishable — e.g. `permission.objects.allowCreate` (live) vs `allowTransfer` (experimental),
or `flow.errorHandling.fallbackNodeId` (dead) vs the rest (live). Drill where the
audit gives divergent sub-statuses; otherwise the entry covers the whole subtree —
but that inheritance must now be **declared**, not assumed (below).

A child that is **itself** a container may be drilled again, by nesting a `children` map
inside it, to whatever depth the ledger actually declares. The depth limit is therefore the
ledger's own nesting, which is a bound the author can read — not a constant in the gate.

> **This used to stop after one level, in silence (#17424).** A `children` map written at
> depth two parsed, was accepted by the file format, and was then ignored: no evidence path
> resolved, no key reported unclassified, no container reconcile, and **no line of output
> saying any of it was missing**. Because the enforce-or-remove channel acts on this gate's
> `dead` verdicts, a silently skipped subtree could retire a key that was alive. Two fixes
> landed together, and the second matters as much as the first — the walk recurses, *and*
> its boundary can no longer be quiet: `MAX_DRILL_DEPTH` in `check-liveness.mts` is a
> tripwire rather than the working limit, and every key below it is reported
> **UNCLASSIFIED**, which fails the gate. A depth limit the instrument does not announce is
> prose wearing the shape of data — #4956, at the one place a check can least afford it.

```jsonc
// packages/spec/liveness/permission.json
{ "type": "permission", "props": {
  "name":  { "status": "live", "evidence": "packages/plugins/plugin-security/src/permission-evaluator.ts" },
  "objects": { "children": {
    "allowCreate": { "status": "live", "evidence": "permission-evaluator.ts:8" }
    // allowTransfer/Restore/Purge omitted → resolved 'experimental' via spec marker
  } }
} }
```

### Undrilled containers must be DECLARED (#4956)

"The top-level entry covers the whole subtree" is a real granularity, and forcing every
container to drill would mean inventing hundreds of per-key verdicts with no evidence —
worse than an honest coarse one. What is *not* acceptable is inheriting that coverage
**silently**, because silence is indistinguishable from having looked:

> `dashboard.widgets` carried `{"status": "live"}` and a `note` saying the per-widget
> props were *"classified in the DashboardWidgetSchema subtree"*. **No such subtree has
> ever existed** — `DashboardWidget` appeared in exactly two files, this README and that
> claim. The walk drilled one level, and only through an explicit `children`, so all 22 keys
> of the strict `DashboardWidgetSchema` were never asked about, the `unclassified` count
> never mentioned them, and the run printed *"all governed-type properties are
> classified"*. That is how `widgets[].responsive` survived the #3896 sweep that removed
> its own sibling `widgets[].performance` **and its literal namesake `view.responsive`** —
> `view` is drilled through `children`, so `list.responsive` got a verdict and went out.
> The ledger could not say why it kept the key, because it had never had an opinion.
> Retired four days late in #4876 / PR #4995, by hand.

So the gate now asks a **third** question, alongside schema → ledger and ledger → schema:
*is every blanket container verdict a declared one?* Exactly three dispositions are legal,
all of them data:

| Disposition | Meaning |
|---|---|
| **drilled** — `children` on the entry | per-key verdicts, as before |
| **deferred** — a `{ container, to }` row in `../scripts/liveness/undrilled-containers.baseline.json` | the subtree is classified at another coordinate, and the gate **resolves** the reference |
| **recorded** — a coordinate in that file's `containers` list | genuinely classified nowhere; a counted, shrink-only debt |

A container in **none** of the three fails, printing the child keys its verdict silently
covers. A baseline row whose container **now drills** also fails — the same rot as an orphan
row, opposite direction (an overstated debt misleads as much as an unrecorded one). Every
run prints both populations, the success line no longer claims a completeness it does not
have, and `check:liveness --undrilled` prints the worklist.

**Why `deferred` exists, and why it is resolved rather than believed.** "Classified
elsewhere" is the exact sentence that caused #4956 — but it is sometimes *true*:
`object.fields[]` really is `FieldSchema`, which the `field` ledger classifies in full, and
`object.listViews[]` is the same ListView surface `view.list` already drills. Six containers
(248 child keys, nearly half the population) are in that position, so recording them as
"classified nowhere" would have been this file's own false claim. What separates a legal
deferral from the #4956 defect is not the claim but **who checks it**: a deferral names its
target as data, and the gate requires that target to exist (a governed type root, or a
drilled `type/prop` coordinate) and to classify **exactly** this container's child keys.
A dangling target fails; so does a drifted one — equality, not subset, because a container
that grows a key its target never classifies is #4956 one level down. Pointing a deferral at
`DashboardWidgetSchema` today produces:

```
✗ 1 broken deferral(s) — a "classified elsewhere" claim that does not resolve:
    object/fields defers to 'DashboardWidgetSchema', which does not exist — no governed
    type and no drilled ledger coordinate of that name
```

At landing: **58 containers / 292 child keys classified nowhere**, plus 6 resolved
deferrals covering 248. Since #17424 taught the walk to recurse, the same census reads
**109 containers / 555 child keys**, plus 10 resolved deferrals covering 331 — and the jump
is not new debt. Every one of the 54 coordinates it added was already riding on a blanket
verdict *below a drilled container*, where a one-level walk could not see it and therefore
never counted it. The denominator grew to match the surface it had always covered; three of
the 54 turned out to be genuinely classified elsewhere (`app/navigation`'s NavigationItem
keys) and became resolved deferrals rather than recorded debt, because recording them would
have been this file's own false claim in the other direction. Adding a row is a visible edit to a file named for the debt it
records — the point, since the thing it replaced (a reassuring sentence in a `note`) cost
nothing to write and could not be checked. Logic and rationale live in
`../scripts/liveness/drill.mts`; it is pure and unit-tested, because a tree that is fully
reconciled by construction would otherwise prove only that the check is quiet.

**Drilling a container is EVIDENCE work, not bookkeeping.** The 22 widget keys took a
call-graph pass across both repos and produced six dead verdicts and one one-path-only
`live` — and `requiresService`, which every objectui measurement calls dead, is enforced
server-side (`filterDashboardForUser`, ADR-0057 D10). Do not drill by fanning a parent's
status out over its children; that manufactures verdicts, which is worse than the gap.

## Empty-state semantics — the sibling gate (#3896)

This ledger asks **"does the property do anything?"** A second, smaller gate asks
the question it does not: **"what does its EMPTY value mean?"**

`sys_sharing_rule.criteria_json` was live by any standard — parsed, stored, read
by an evaluator. It was also optional, and its absence evaluated to
`find(object, { filter: {} })`: every record of the object, granted to the
recipient. The field description said so out loud — *"leave empty to share every
record"* — and that sentence sat in the spec being read as the contract, because
for an agent-authored platform **a field description is not documentation about
the contract, it is the contract**.

Three properties, same syntactic shape (an optional list or predicate that
"restricts" something), opposite meanings when empty:

| Property | Empty means |
|---|---|
| `object.apiMethods` | `undefined` = unrestricted, **`[]` = deny-all** |
| `sys_user_permission_set.organization_id` | NULL = the grant applies in **every** org — and is what derives `platform_admin` |
| `plugin-runtime.allowedSources` | was *"empty = all allowed"* — schema since removed (#3950) |
| sharing `condition` | nothing is shared (#3929) |

Nothing marked which was which. A maintainer knows by memory; a model authoring
metadata cannot, and guessing wrong is silent and permissive. So the gate scans
the authorable surface for statements declaring an empty state to be permissive,
and requires each to be classified in
`../scripts/liveness/empty-state-registry.mts`:

| `semantics` | Meaning |
|---|---|
| `scope` | Selects a range of work (which objects to replicate, which events to replay). Empty = all is correct, often the safe direction. Not an access decision. |
| `closed` | An access gate whose empty state DENIES — the required posture for new gates. Carries no permissive prose to scan, so it is exempt from the staleness check and exists as the catalogue answer. |
| `open` | An access gate default-OPEN on purpose. Legitimate — an object with no API whitelist is exposed, because exposure is the CRUD default — but mandatory rationale, since it is the shape that produced #3896. |
| `output` | Not authorable: a computed projection (an explain trace, a server-resolved effective set). Its empty-state prose describes a result, not a policy. |

`closed` and `open` must cite where the posture is enforced; the path resolves
like `evidence` above, so a pointer that rots is reported rather than trusted.

**The lesson `apiMethods` already encodes**, and the one worth copying: the empty
ARRAY is closed, only ABSENCE is open. Collapsing the two produces a *vacuous
allow-list* — where the one value an author reaches by mistake is also the widest
grant. Better still is the shape `storage.zod.ts` uses: an explicit
`mode: 'whitelist'` discriminator plus `.min(1)`, which makes an empty whitelist
unrepresentable.

```bash
pnpm --filter @objectstack/spec check:empty-state              # run the gate
tsx packages/spec/scripts/liveness/check-empty-state.mts --dump  # inventory (seeding aid)
```

Detection matches the **statement**, not field names. Names would be a guess, and
this README is blunt about where a guessy check ends up: a permanently-noisy
check is a check nobody reads. A statement that resolves to no property is
narrative — a file header explaining a past bug — and is reported as a
non-failing note.

### What it scans, and why it is not just `packages/spec`

Two surfaces:

- `packages/spec/src/**/*.zod.ts` — the schema surface.
- `**/*.object.ts` anywhere under `packages/` — platform-object definitions, in
  plugins, `platform-objects`, `metadata-core`, and the `create-objectstack`
  templates (a starter file is the highest-leverage thing a model copies from).

**The second one is the point.** The sentence that shipped #3896 — *"leave empty
to share every record"* — was the `description` of
`sys_sharing_rule.criteria_json`, which lives in `plugin-sharing`. A gate scoped
to `packages/spec` could not see the crime scene. Extending the scan immediately
surfaced one unclassified access-control default-open that no sweep of the schema
surface would ever have reached (`sys_user_permission_set.organization_id`).

Two things the two surfaces do NOT share, both learned by getting them wrong:

- **The property-search window.** A `.zod.ts` statement sits on or beside its
  property; a platform-object field is a nested call whose `description:` can be
  15+ lines below the name. The window is therefore per-surface — widening it
  globally would let `.zod.ts` narrative be mis-attributed to a distant property,
  turning a correct note into a wrong failure.
- **How the owning property is found.** Not by a list of key names. Skipping
  `description:` is not enough — the next key up from it is `required:`, equally
  not the field. What separates a field from its own config is *nesting*, so the
  resolver takes the nearest key at a **shallower indent**.

Finally, a match whose permissive claim is **negated or explicitly disowned** is
dropped, in both directions: `[]` = `deny-all` is the opposite of the hazard, and
so is #3929's own comment saying *Deliberately NOT "leave empty to share
everything"*. The escape is narrow on purpose — the negator has to be attached to
the phrase, not merely nearby, because a false negative here is a missed
over-share.

## Files & usage

- `<type>.json` — the ledger for a governed metadata type.
- `../scripts/liveness/check-liveness.mts` — the gate (tsx; imports the registry).
- `../scripts/liveness/orphans.mts` — the reverse (ledger → schema) scan: rows whose
  property is gone. Pure + unit-tested, because the tree was orphan-free when it
  landed, so a green gate proves nothing about whether the scan can fire.
- `../scripts/liveness/drill.mts` + `undrilled-containers.baseline.json` — the third
  direction (#4956): a container entry may not inherit coverage for its subtree
  silently. Same "pure + unit-tested" reasoning as `orphans.mts`, for the same reason.
- `../scripts/liveness/check-empty-state.mts` — the empty-state gate (above);
  `empty-state-registry.mts` is its source of truth.
- `../scripts/liveness/producer.mts` — the `producer` / `evidenceScope` fold
  (#4837 / #4895). Pure + unit-tested for the same reason as `orphans.mts`: on
  the shipped ledgers these checks are almost entirely quiet, so a green gate
  proves nothing about whether they can fire.

```bash
pnpm --filter @objectstack/spec check:liveness               # run the gate
tsx packages/spec/scripts/liveness/check-liveness.mts --dump field   # inventory a type (seeding aid)
tsx packages/spec/scripts/liveness/check-liveness.mts --producer-gap # live entries citing a consumer only
```

CI: `.github/workflows/spec-liveness-check.yml` runs on PRs touching `packages/spec/**`.

## Adding a type

The governed set is `GOVERNED` at the top of `check-liveness.mts`. To add a type:

1. `--dump <type>` to inventory its properties (containers auto-expand so you can see
   drill-down candidates).
2. Seed `<type>.json` from that type's liveness audit (file:line evidence) + targeted
   greps. **Classify only with evidence** — `live` needs a cited consumer; `dead` needs a
   confirmed absence.
3. **Confirmed absence includes the renderer.** The renderer layer is a legitimate
   consumer (`live` with `ui/…` evidence), so grep `ui/` before writing `dead`.
   Precedent: `enable.trackHistory` was misclassified dead for a month while
   RecordDetailView had been gating the History tab on it the whole time (#2707).
4. Add the type to `GOVERNED`; confirm the gate is green.

## Current state — 47 governed types (complete registry coverage)

> **This heading is now checked** (#7257). `check:liveness` reconciles the table
> against `GOVERNED` in both directions — a governed type with no row fails, a row
> no `GOVERNED` entry backs fails, and `N` must equal both the row count *and*
> `GOVERNED.length`. Until that landed the number was the count of ROWS, not of
> governed types, and the two agreed only by coincidence: `api` and `capability`
> were governed, ledgered and counted by the gate for days with no row here, under
> a heading that still said coverage was complete. Prose cannot fail a build — the
> same sentence this file spends 500 lines making true one level down (#4956), and
> the last claim in it that was still riding on a human reading the file.
>
> The two missing rows were back-filled in the same change, from the seeding PRs'
> own measurements rather than from the counts — see `api` and `capability` at the
> foot of the table. What the gate deliberately does **not** check is the part
> that made #7257 worth filing rather than fixing on the spot: the Notes cell is
> hand-written measurement, and a manufactured one is worse than a missing row.
>
> **The count columns are gone from this table** (#7377). #7257 scoped them out
> because 9 of 30 rows disagreed with the gate and reconciling each one meant
> re-reading the Note beside it; that reconciliation is done, and the numbers now
> live in the generated [`state-counts/`](./state-counts/), one shard per type.
> `check:liveness` proves every shard fresh, holds their row set to this table's
> in both directions, and fails a count column reappearing here.

**The counts are no longer in this table** (#7377). They live in
[`state-counts/`](./state-counts/) — one GENERATED `<type>.md` shard per
governed type, carrying `merge=os-regen`; this table holds the **Notes prose
only**, which is hand-written measurement and must never be regenerated. **No
total is committed anywhere** (#20361): `check:liveness` sums the shards when it
reads them and prints the sum on its success line (`--json` carries it as
`countsTotal`). A committed total was the one line every liveness PR rewrote, so
in GitHub's server-side merge — which runs no custom driver — any two of them
conflicted on it; with one file per type, PRs that move different types touch
disjoint files. Regenerate the numbers with:

```bash
pnpm --filter @objectstack/spec gen:liveness-counts
```

**The counting method is unchanged and is still the gate's own report** —
`check-liveness.mts --json`, `types.<type>.byStatus` — decided in #4488 after
two methods spent a release disagreeing. The alternative (a python snippet that
counted ledger JSON rows) systematically undercounted: it missed statuses
resolved from `describe()` markers, the ADR-0010 framework overlay fields the
gate auto-classifies `live`, and `childrenDefault` fan-outs — and a mechanical
rewrite with it produced two regressions while #4487 was being written. The
gate's numbers are what CI actually enforces, so they are what the artifact
mirrors. Three corollaries:

- Counts are at **the granularity this ledger drills**, which since #17424 is
  whatever depth its `children` maps declare rather than a fixed one level. A
  Notes cell may annotate finer detail — `query`'s marker-experimental search
  sub-keys, `view`'s level-2 dead residue — without the counts reflecting it:
  those sit below what their ledgers declare, and deepening the WALK does not
  deepen a ledger that was never nested.
- Counts **include the ADR-0010 protection envelope** (`protection`, `_lock*`,
  `_provenance`, `_packageId`, `_packageVersion`), which the gate
  auto-classifies `live` on every type that spreads `MetadataProtectionFields`.
  Six rows moved by 7 or 8 `live` for that reason alone during the #4001
  strictness campaign, as each schema closed and picked the envelope up. It is
  a real part of the walked shape, so it is counted; it is never a Notes-cell
  subject, because no author writes it.
- The Notes cell is **not** a place to restate a number. A sentence that
  enumerates a dead set is a claim about *which keys*, and the day it disagrees
  with the count beside it the prose is what a reader believes — see the
  `translation` row for this table's own worked example of that failing.

**Why the split, and not a check in place** (#5107's precedent, adopted here):
hand-maintained counts merge clean and wrong. Two PRs each move a different
row's number by their own correct delta, git merges the rows without complaint
because they do not overlap, and nothing in the result was ever written down by
anyone. The strictness ledger measured seven such cases in one day, and its
resolution was always the same three words — recompute from the merged tree —
so its numbers moved into an artifact the `merge=os-regen` driver owns and the
prose stayed hand-written. This table is the same shape one file over. What the
split must not lose is the re-read the hand-edit used to force: `check:liveness`
goes red on a stale artifact and its failure says so in those words.

The generator prints a **skeleton row for any governed type with no row here**,
which is the #7257 behaviour preserved (it used to live in the python snippet
this replaces). That is the omission made visible at REGENERATION time; the gate
above makes it visible at CI time. Both were needed: `api` and `capability`
survived because the only reader who could have noticed was a human comparing
two lists by eye, and the numbers get regenerated far more often than the row
set gets audited. The skeleton stops at the type name on purpose — it prints a
marker where the Notes cell goes, never a guess at what belongs there.

| Type | Notes |
|---|---|
| object | aspirational tier (versioning/softDelete/search/recordName/keyPrefix) + tags/active/abstract REMOVED (#2377) — tombstoned in UNKNOWN_KEY_GUIDANCE; `enable.trash`/`mru` REMOVED (#2377 close-out) — tombstoned in the now-`.strict()` ObjectCapabilities; `isSystem` + `enable.searchable` CORRECTED to live (#2377 — sharing default-model + global-search opt-out; 2026-06 audit missed both readers); `tenancy.strategy`/`crossTenantAccess` REMOVED post-15.0 (#2763). **#19054** REMOVES `tenancy.organizationField` at protocol 18 (ADR-0049 enforce-or-remove) — the STRICT-deletion route, so the row leaves this ledger with the key rather than staying as a tombstone: the `tenancy` block is a `strictObject`, the key is gone from the walked shape, and a surviving row would read as an ORPHAN. It was classified `live` on one real consumer (`resolveRecordOrganizationField`'s limb 0) and one real declaration, both of them ours — the key was authorable by every application and declared, repo-wide, only on `sys_api_key`. ⛔ Not a correction of that `live` verdict: the consumer still reads the same column for the same table, now from `PLATFORM_STAMP_ORGANIZATION_COLUMNS` in `@objectstack/metadata-core`, which is not an authorable surface and therefore has no row here. **#23268** REMOVES `externalSharingModel` at protocol 18 (ADR-0049 enforce-or-remove, ruling of record 6159300530) — the TOMBSTONE route, so its row stays as `dead` (retiredKey keeps the key in the walked shape); it was `planned` against a consumer (#2696) that closed unbuilt, and the authorization kernel's `EXTERNAL` rung is explicitly shared rows only |
| field | full dead set (vectorConfig/fileAttachmentConfig/dependencies, then referenceFilters/columnName/index) REMOVED (#2377); columnName also dropped the ADR-0062 D7 lint + StorageNameMapping column helpers. **Commit e25e8397a** ends the empty dead column this type had carried since that sweep — the reason the cell said "healthy" until 2026-08-29: `conditionalRequired` is re-classified `live` → `dead` with no key added or removed. It has been a `retiredKey` tombstone since 2026-07-28 (protocol 17, #3855), so the row stays (the `rls.priority` precedent) while the verdict does not. BOTH halves of its evidence were falsified, not just the citation: the `.transform` lowering `conditionalRequired` → `requiredWhen` that the row credited does not exist (field.zod.ts has zero `.transform` calls), and the objectql rule-validator `requiredWhen ?? conditionalRequired` fallback its note leaned on was retired by #3903, which replays the ADR-0087 conversion chain at rehydration instead — so a stored pre-17 row reaches the validator already lowered. The rot was invisible to every citation check (pointer in range, right file, file names the key) and the entry carried no `verifiedAt`, so nothing ever re-asked — the #12516 class, the same shape `action.execute` turned out to have. It was also the ledger's LAST `path:NNN` citation, so retiring it took the gate's line-citation counter to zero **#19187** flips `relatedListFilter` `planned` → `live` 2026-09-20, the fourth member of the related-list family joining its three siblings. ⛔ NOT this type's first flip of that direction, which is what an earlier draft of this cell claimed: `valueDomain` went `planned` → `live` in `fa125f3bfe` (#15316) once the record validator's call into `isValueDomainMember` landed, and it stands `live` with `verifiedAt` 2026-09-04. The correction is kept rather than quietly deleted because the false clause was the same species as the row it was describing — a confident sentence in the file whose job is to say true things about the ledger, falsified by one `git log -p` over this file. The row is the clean case the `app.navigation.runAction` (#10068) and `list.map` (#11442) flips established: #8704 seeded it contract-first with `authorWarn` and wrote the flip condition into its own note, objectui#4664 satisfied that condition, and the flip was taken by re-measuring at the `.objectui-sha` pin rather than on objectui main — `deriveRelatedLists` puts the authored value on the derived descriptor and `RecordDetailView` writes it onto the synthesized `record:related_list` node, so the rows and the tab badge answer one composed question. What makes it a DEFECT rather than bookkeeping is the direction a stale `planned` row fails in: its `authorHint` was a sentence `packages/lint` repeated at every compile — 「the auto-derived related list does not apply this filter yet」 — about a key the pinned console applies, so the ledger was steering authors off a working key rather than merely lagging it. It is also the direction no citation check can see: a `planned` row cites nothing, so nothing rots, and only the consumer landing falsifies it. With it, `field` carries NO `authorWarn` row at any depth, which gates the lint's field walk off entirely (`if (fieldWarn.size > 0)`) — recorded because the next warned field row re-opens that walk, and the #11385 field-walk pin in `packages/lint` is narrowed until one does. **#26727** flips `settledWhen` `planned` → `live` 2026-10-27 (planned 6 → 5, live 99 → 100): the same stale-`planned` shape, found by a Studio QA run rather than by the gate. Its consumer, objectui#11815's `isDeadlineSettled`, had landed under `ui/` and is asked by every surface that draws a date cell, while the row still said no reader existed in either repo. It carried no `authorWarn`, so nothing had been steering authors off it; the cost was agents reading the ledger and treating a working key as inert **#30885** flips `renamedFrom` `planned` → `live` 2026-11-08 (planned 6 → 5, live 105 → 106), on the condition its own note set: the executor landed — the driver's schema sync carries the old column to the declaring field (or refuses by name before any DDL), and the install door carries it before the new version registers, lifting #30884's interim 501 |
| flow | dead count = **5 tombstone entries**: `active`/`template`/nodes.`outputSchema`/errorHandling.`fallbackNodeId` REMOVED 2026-07-30 (#3896 close-out sweep — `active: false` never stopped a flow, `status` is the enforced lifecycle; faults route via per-node fault edges), plus errorHandling.`retryDelayMs` RENAMED to `backoffMs` 2026-08-04 (#4964). The rename is why the dead column moved while live did not: a rename is a removal on this ledger, so the old spelling is tombstoned (`retiredKey` keeps it in the walked shape) and the new spelling enters as its own `live` row. Read it beside the four above as the one entry here that cost an author nothing — the block was a THIRD encoding of the retry policy #4661 converged, invisible to that pass because it is an anonymous inline block with no exported name, and #4964 spelled its base delay `backoffMs` to match `job.retryPolicy` and a `try_catch` node's `retry`. `description` is the kept docs field — KEPT deliberately, docs-shaped, exempt from enforce-or-remove — and it left the dead set in #20299: the Studio metadata list's default columns and the metadata quick-find draw it for every flow, which for a display key is the whole of the claimed effect (the #7131 ruling above). Still not authorWarn'd |
| action | `type:'form'` CORRECTED to live (objectui ActionRunner.executeForm, #2377); dead `timeout` REMOVED (#2377); `disabled` live since objectui#2863; `undoable` CORRECTED to live (#3714); `shortcut` + `bulkEnabled` REMOVED 2026-07-30 (#3896 close-out sweep — no keydown path dispatches shortcuts; the multi-select toolbar reads the view's bulkActions). **#7367** (PR #7430) adds `description` as an authorable key, `live` on arrival — the only row this type has gained since that sweep. **Commit cae2169cf** makes the dead set three: `execute` joins it, re-classified `live` → `dead` 2026-08-29 with no key added or removed. Its `live` verdict rested on a `.transform` lowering `execute` → `target` that protocol 17 (#3855) removed along with the alias; the key has been a `retiredKey` tombstone since 2026-07-28, so the row stays (the `rls.priority` precedent) while the verdict does not. The rot was invisible to every citation check — the pointer was in range, in the right file, and the file names the key — and the entry carried no `verifiedAt`, so nothing ever re-asked. **#20323** makes the dead set four: `aria` re-classified `live` → `dead` 2026-09-28 and tombstoned (the `rls.priority` precedent again). Its `live` verdict rested on an uncited 「PARTIAL — honored by a few objectui renderers」 note; re-measured at the `.objectui-sha` pin, no surface that renders an action reads an action's `aria`, and each takes the accessible name from the required `label` |
| hook | model-healthy; label/description KEPT deliberately (2026-07-30 sweep) — docs-shaped annotation fields, exempt from enforce-or-remove — and **`live` since #20299**: `hook` has no registered preview, but the Studio metadata list's default columns and the metadata quick-find draw both keys for every hook, which for a display key is the whole of the claimed effect (the #7131 ruling above). Still not authorWarn'd |
| permission | CRUD/FLS/RLS live; dead `contextVariables` REMOVED (ADR-0105 D11 — RLS resolves only the `current_user.*` built-ins plus runtime-staged `rlsMembership` sets). 2026-07-30 security-subset re-verification (all 33 entries `verifiedAt`-stamped): `rowLevelSecurity.enabled` was live-with-wrong-evidence and UNREAD — a disabled policy kept contributing its OR-branch grant; ENFORCED same day in rls-compiler (`getApplicablePolicies`), the `positions` ADR-0049 resolution repeated. `rowLevelSecurity.priority` CORRECTED to dead+authorWarn — semantically void under OR-combination (no conflict exists to order), a REMOVE candidate. `rls.label`/`description`/`tags` CORRECTED to dead (benign display, no consumer in either repo). `tabPermissions` was UNDERSTATED ("only hidden read" → the rank merge reads all four values; me-apps dogfood test exercises it). `allowExport` re-verified TRUE end-to-end (server-side 403 gate, not just the /me projection). `objects.allowRestore`/`allowPurge` REMOVED 2026-08-26 (#12497, ADR-0049 — the `restore`/`purge` ops never existed; the 2026-07-30 'live' verdict cited only the evaluator pre-mapping, retired in the same batch; `retiredKey` tombstones, keys return with M2 per the #1883 ruling). `rowLevelSecurity.tags` REMOVED 2026-09-27 (#20321, ADR-0049 — graded RETIRE by the maintainer's criterion: no mainstream platform tags a row-level policy; a `retiredKey` tombstone, so the row stays `dead` beside `priority`'s). `rowLevelSecurity.label` / `description` RE-GRADED `live` 2026-10-03 (#20299 — the permission editor's Row-Level Security section draws both on each policy card, read at the `.objectui-sha` pin 89cad75d557; still benign display, KEPT, not authorWarn'd), so the dead set is now `priority` and `tags` beside the two `objects.allowRestore` / `allowPurge` tombstones |
| position | (role's ADR-0090 successor) fully live; all 4 `verifiedAt`-stamped 2026-07-30 |
| agent | dead `tenantId` + `planning.strategy`/`allowReplan` REMOVED (#2377); the autonomy tier is experimental no longer — `structuredOutput` (#21277) and `memory` (#20274) flipped `live` on the cloud AI runtime's reading, and `lifecycle` REMOVED 2026-10-02 (#21320; ruled D on objectstack-ai/cloud#2569 — the conversation state machine was parsed and never read; phases are skills with `triggerConditions`, orchestration is Flow, record transitions are the `state_machine` validation rule; the XState `StateMachineSchema` family, which only it still reached, left with it), so no `agent` row is experimental; `access` and `permissions` REMOVED 2026-12-13 (#40906; ruled void on objectstack-ai/cloud#5023 — an agent carries no gate of its own: it acts as the person who runs it, under that person's permission sets, and whether a person may use AI is the deployment's setting; `access` was `live` on cloud's chat door until cloud#5690 stopped reading it, and cloud's `evaluateAgentAccess` still reads `permissions` at cloud @bacd3e2 — unreachable, since no authored or converted agent can carry the key, and its removal is cloud's follow-up, not a live consumer); `knowledge` REMOVED 2026-07-30 (#3896 close-out sweep — declaring sources never scoped retrieval; AIKnowledgeSchema removed with it, the topics→sources rename absorbed pre-release); **#18304** re-classifies `tools` `live` -> `dead` with no key added or removed — the row asserted `live` on a key `agent.zod.ts` had tombstoned in protocol 17 (#3894), and it sat that way from the 2026-06 audit because its citation was EXEMPT from resolution rather than resolved (`packages/services/service-ai/...` matched `FOREIGN_PATH_PREFIXES`; the `cloud` realm marker that replaced it in #13309 is equally unresolvable, so no gate could ever fail on it). The load-bearing evidence is local and re-measurable — the `retiredKey` tombstone plus the `agent-tools-to-skills` strip cover authored and stored input respectively, so nothing can carry a value for any consumer to read; the cloud zero-consumer census (cloud @cb8ee7ff, #13272, 2026-09-15) is attributed, not re-taken. `live-elsewhere` is refused for want of a foreign enforcer, not left undeclared |
| tool | the inert authoring surface is now REMOVED, not merely marked: `category`/`permissions`/`active`/`builtIn` retired 2026-07-30 (#3896 close-out) after `requiresConfirmation` set the precedent (#3715, ADR-0033 §2). `permissions` promised an invocation gate nothing enforced and `active:false` withdrew nothing — false compliance, same shape as rls.enabled. The `.strict()` ToolSchema rejects each retired key with its prescription; the `tool-inert-authoring-keys-removed` conversion strips them from authored sources |
| skill | `permissions` REMOVED 2026-07 (#3704); `triggerPhrases` REMOVED 2026-07-30 (#3896 close-out sweep — phrases were never matched; activation is `triggerConditions` + the agent's `skills[]` + /skill-name pinning) |
| dataset | `measures.certified` (declared-but-unenforced governance flag) REMOVED in 16.0 (#2377) |
| page | live, plus the one dead tombstone below. The `print` declaration (#22158, 2026-10-08: the container, its eight keys and the four `margins` sides) was declared spec-first by card ① of the #8346 ruling (B′) — its REFUSALS live (the parse's `checkPagePrintComposition`, lint's `validatePrintPageBlocks`), its keys `planned` with `authorWarn` on the container — and flipped `live` 2026-10-16 (#23710) once card ②, the console's print rendering, reached the `.objectui-sha` pin: `PageRenderer` mounts objectui's `buildPagePrintStylesheet`, which reads every key. `authorWarn` went with the flip, so an author who writes `print` is no longer told the layout is not applied. Its earlier `planned` row, `requires`, flipped `live` 2026-10-02 (#20871): the save door refuses an html page whose written list disagrees with its source and stores the derived one, and boot hydration reports a stored page whose list names a plugin the deployment's SDUI manifest does not carry. Dead `assignedProfiles` REMOVED 2026-09-12 (ADR-0090 D2 + ADR-0049 — a per-page audience list named for the concept D2 deleted, with zero readers in either repo, so the page was open to everyone who could reach it). The row stays because `retiredKey` keeps the key in the walked shape (the `rls.priority` precedent). Its prior `live` verdict is the #12516 class twice over: the objectui bridge it cited never existed (lit control — two sibling objectui citations in the same file resolve), and the entry carried no `verifiedAt`, so nothing ever re-asked |
| view | list drilled via `children` (#2998 Track B; `form` was drilled the same way until its tombstone, the last note of this row); list.{responsive,performance} + form.{defaultSort,aria} REMOVED 2026-07-30 (#3896 close-out sweep — list aria/data stay live); **form.data was that sweep's one CORRECTION** — the removal attempt broke the build (`defineMetadataForm` writes `data.provider='schema'` onto every metadata form, `metadata-protocol` serves it), so it stands `live` with re-verified evidence; form.{buttons,defaults} live (framework#1894 / #2998); audit-era DEAD lines superseded by re-verification. **The dead set is six, not the four removals above**: #4534 (the last #4001 batch, batch 6e) declared three CONTAINER-level keys this row had never classified — `name` and `label`, both `dead`, and `object`, `live`. All three are properties of the `views: [...]` *container*, not of a view: `name` is dead because authoring it changes nothing — an authored value restates the key the container already registers under or contradicts it — and `label` is container display metadata with no reader. Neither is `authorWarn`'d and both are deliberately KEPT — the metadata door itself stamps the save name into every saved view body (`normalizeViewMetadata`) and its overlay paths key on that copy, so tombstoning `name` would reject the platform's own saves (re-measured 2026-10-02, #20301 stage 2: the earlier attribution to artifact-shipped containers and the metadata-validation sweep was the door's stamp misread; neither carries one). `object` is the container's object binding, and it was *stripped on every parse* until #4534 declared it. Separately, the level-2 dead residue (userActions.buttons, tabs[].order; addRecord.mode/formView until their #24692 removal) is noted on parents and is **not** in the counts — one drill level only **#9340**: `list.map` declared — the eighth visualization block (`ListMapConfigSchema`), keys mirroring objectui plugin-map's documented read set. FLIPPED `planned` → `live` 2026-08-24 (#11442): objectui#5908 landed `resolveListMapConfig`, which merges the view-level `map` block over the legacy `options.map` bag before `ListView.tsx`'s `case 'map'` forwards it into `ObjectMap`, with the same merged config also feeding the visualization-switcher's capability gate so a view binding coordinates only in the spec block is no longer filtered out of `allowedVisualizations` either (objectui#5042) **#22611** (2026-10-10): `list.requiredPermissions` is this type's only `planned` row (the `list.map` precedent above flipped `live`) — the audience gate (a list of capabilities, all required), declared spec-first under the ruling of record 6095014058, letter A, with `authorWarn` and an `authorHint` because no server reads it until the `/meta` read gate applies it (#22639, the carrier). The warning reaches a container's `list` only: the lint flattens one level of `children`, so a named `listViews` entry is not walked, and the key's describe carries the not-enforced clause for that door **ADR-0159 D7** (2026-12-01): `form` and `formViews` are tombstones in protocol 19, because a form is its own metadata type (`form`, under the stack's `forms:`) and a `view` holds lists only. Both rows are `dead` and stay, since `retiredKey` keeps each key in the walked shape; `form`'s drilled `children` left this ledger with the container (the walk does not drill a tombstone), so every `form.*` sentence above is the record of what those rows said and no longer names a row here. A form's keys are classified in the `form` row's ledger, which was seeded from those rows. `viewKind: 'form'` left as a VALUE (`enumWithRetiredValues`), so it adds no row and no `RETIRED_KEYS_BY_MAJOR` entry |
| report | dataset-bound (ADR-0021); the aria/performance LEDGER entries were stale — the keys left the schema in the report-liveness close-out; deleted 2026-07-30 as hygiene. Audit-era `chart` DEAD superseded (framework#1890 / #3441) — live on non-joined reports only: a `joined` report's container `chart` is refused and `blocks[].chart` was removed (#20161, 2026-09-27; nothing drew either) |
| dashboard | ADR-0021 dataset widgets (#3251; DashboardWidgetSchema `.strict()`); `aria`/`performance` (and widget `performance` + PerformanceConfigSchema) REMOVED 2026-07-30 (#3896 close-out sweep — no renderer applied any of them); audit-era `globalFilters`/`dateRange` DEAD superseded (framework#2501) **#4956**: `widgets` DRILLED — the row jumps 20 → 41 classified because all 22 widget-level keys enter the count at once. They had never been classified at all: the entry carried one blanket `live` plus a `note` asserting they were classified "in the DashboardWidgetSchema subtree", and no such subtree existed in any of the 28 ledger files. That gap, not any evidence, is what carried `widgets[].responsive` through the #3896 sweep that removed both its sibling `widgets[].performance` and its literal namesake `view.responsive` — `view` is drilled, so `list.responsive` got asked and went out. New dead 6 = `responsive` (retired #4876/#4995, tombstone keeps the row) + `colorVariant` + `actionUrl`/`actionType`/`actionIcon` + `aria`. The action trio is the sharpest: no renderer draws a per-widget action button at all (every `actionUrl` read in DashboardRenderer is scoped to `header.actions[]`), yet `validate-dashboard-action-refs.ts` enforces reference integrity on it and its docblock calls it "the per-widget button" — a lint guarding an affordance that does not exist. `requiresService` is the counter-example worth remembering: dead by every objectui measurement, and LIVE server-side (`filterDashboardForUser`, ADR-0057 D10) — judging a widget key from the renderer repo alone would have retired an enforced gate. `compareTo` is `live` on ONE path only (inline object-provider charts); on the ADR-0021 dataset path the string arms are dropped and `{ offset }` throws in the executor. **#6774** moves the row 33/8 → 34/7: `colorVariant` CORRECTED dead → live 2026-08-09, the enforce leg of #5010 ruling B landing from the renderer side (objectui#3359 / PR objectui#3799, absorbed by pin `09987b68`). Worth reading beside `requiresService` above, because it is the same lesson from the other end — that row warns against judging a widget key from the renderer repo alone, and this one is a `dead` verdict that was correct in this repo AND correct in the renderer repo on the day it was measured, and stopped being either when a cross-repo decision was implemented. A ledger row is a claim with a timestamp; `verifiedAt` is what makes the claim re-askable. It also empties the dashboard warn set, so the author-side lint now says nothing about any widget key — `dashboard` stays in the lint's TYPE_COLLECTIONS all the same (the `webhook`/`email_template` resolved state). **#17385** DRILLS `widgets.chartConfig` — 14 per-key verdicts where the row had carried one blanket `live`, re-measured against `.objectui-sha` pin `53ded82bf7a4`: 12 live (the nine chrome keys `chartConfigPresentation` lowers, plus `xAxis`/`yAxis`/`series`, whose PRESENTATION merges onto the derived bindings while `ChartAxis.field` and `ChartSeries.name` are dropped so membership stays with the dataset) and dead 2 — `type`, which parses and does nothing because the widget's own `type` owns the chart family, and `aria`, which has no reader on either face. Both are pinned as NEGATIVES in objectui, which is what makes them re-askable rather than merely asserted. ⚠️ The drill made SIX containers one level further down visible for the first time (`xAxis`/`yAxis`/`series`/`annotations`/`interaction`/`aria`, 39 child keys); they are RECORDED, not drilled — fanning this row's verdicts down over them would manufacture verdicts, and the evidence work is a separate measurement. Note the cell's previous last stated position (`34/7`) had already drifted one `dead` behind the generated artifact before this change; the counts columns are generated and are the authority **#22611** (2026-10-10): `requiredPermissions` is this type's only `planned` row — the audience gate (a list of capabilities, all required) shared word for word with the list view's, declared spec-first under the ruling of record 6095014058, letter A, with `authorWarn` and an `authorHint` because no server reads it until the `/meta` read gate applies it (#22639, the carrier) |
| query | **not a metadata type** — the REQUEST surface (`QuerySchema`: client SDK QueryBuilder output; the `POST /data/:object/query` body), governed via `SPEC_ONLY_SCHEMAS` (#4286). The gate resolves 1 experimental at the depth this ledger drills; the 7 marker-experimental search affordances sit one level deeper, below what this ledger declares (the walk recurses since #17424, but only where a `children` map is written, and none is written here) — resolved from `[EXPERIMENTAL — not enforced]` describe markers, not ledger entries (search `fuzzy`/`operator`/`boost`/`minScore`/`language`/`highlight` + `aggregations[].filter` — declared engine affordances no executor receives). The #4286 sweep closed out same-release: `having` ENFORCED 2026-07-31 (engine-side post-aggregation filter, both paths; was finding 1); dead 4 = the tombstoned removals `joins`/`windowFunctions`/`cursor`/`distinct` — REMOVED 2026-07-31 (retiredKey keeps each in the walked shape so the rows stay; protocol-17 semantic migrations; the JoinNode + WindowFunctionNode clusters and the `QueryBuilder.cursor()`/`.distinct()` producers deleted with their keys; `distinct`'s mis-wired REST count suppression deleted too — finding 2). **#6815** adds the 5th dead: `aggregations[].distinct` REMOVED 2026-08-09 (live → dead, `-1` live). It is the one member of this ledger the #4286 sweep could not have caught with the question it asked — that sweep looked for keys NO executor reads, and this one had a reader: the objectql in-memory fallback deduplicated before applying the function while all five other faces (driver-sql, driver-turso, driver-mongodb, driver-memory, service-analytics' `AGGREGATE_SQL`) ignored it, so one query answered two plausible NUMBERS depending on which backend served it. The lesson for the next audit is the question, not the key: a per-key `live` verdict is only as good as the count of faces it was measured across, and this row's 2026-07-31 evidence (`in-memory-aggregation.ts:167,204-206`) was TRUE and still the wrong verdict. `count_distinct` is the surviving spelling (enforce leg, #6409) |
| datasource | seeded 2026-08-01 (#4487) — the **highest dead ratio of any governed type** (20 of 43), and it was ungoverned until now, which is not a coincidence: #4410/#4465/#4481 found six inert keys here by hand, two security-shaped (`schemaMode` left an external DB constructible as `managed` with DDL ungated; `ssl` configured nothing while looking configured). Dead set = `capabilities.*` (all 11 — the engine gates pushdown on the runtime driver's `supports.*` object, a non-overlapping vocabulary), `healthCheck.*` (3 — nothing schedules a datasource probe; the 20 `healthCheck` hits in the repo all belong to the PLUGIN health monitor and other surfaces), `retryPolicy.*` (4 — `retryPolicy` IS enforced on `hook` and `job`, which is what makes this one read alive; the shapes differ), `external.label`, `external.requirePermission`. **`capabilities.readOnly` is the one to know**: it reads as a safety switch, gates nothing, and two shipped prescriptions pointed authors at it until #4487 — `external.allowWrites: false` is the enforced write gate. `config` is a `z.record`, so its per-driver keys sit outside the walk (recorded in the entry's note, not silently skipped) **批 A CLOSED 2026-08-02 (#4583)**: the `capabilities` block — 11 flags, every one dead and authorWarn'd — was REMOVED rather than bridged; pushdown comes from the runtime driver's own `supports.*`, so there was nothing to connect it to. Its rows are deleted (strict-removal route), which is why dead falls 20 → 9. `readOnly` was the reason the audit was worth doing: it read as a safety switch, gated nothing, and had already been MOVED twice toward somewhere it might be enforced (#4410, #4465) — the shipped CRM example called a datasource a read replica on the strength of it while the datasource took writes. Removing it does NOT hand the author a working alternative: `external.allowWrites` only gates FEDERATED datasources, so a managed one has no read-only gate at all (#4584). Remaining 9 = healthCheck ×3 + retryPolicy ×4 + external ×2, batches B/C/D of #4583 **BATCHES B/C/D CLOSED 2026-08-02 — datasource now has ZERO dead properties**, down from the 20 it was seeded with (the highest dead ratio of any governed type). `retryPolicy` ×4 and `healthCheck` ×3 went as whole blocks, `external.label` / `external.requirePermission` as keys. None was bridgeable: each already had a different LIVE mechanism doing the job — the boot policy, the driver handle's on-demand `ping()`/`checkHealth()`, the top-level `label`, and ordinary permission sets + RLS. The `retryPolicy` rejection deliberately refuses to offer a rename: `hook`/`job` retryPolicy ARE enforced but spell the delay `backoffMs`, and that inconsistency is itself the evidence nothing read the datasource one (#4488's sharpest trap) |
| webhook | **not a registered metadata type** — governed via the gate's spec-only schema override (`SPEC_ONLY_SCHEMAS`), not `getMetadataTypeSchema`; folding it onto the registry is the #3490 reassessment. This row once read 0/1/16 ("the ENTIRE authoring surface is dead", #3461) and both halves of that were CLOSED same-quarter: #3489 built the materializer bridge (authored `webhooks:` entries now land as `sys_webhook` dispatcher rows) and #3494 pruned the aspirational props outright — so the surviving surface is fully live. Kept in the table as the worked example that a dead verdict is a worklist entry, not a tombstone: enforce-or-remove resolved this one by ENFORCING |
| app | seeded 2026-08-01 (#4488). Dead 8 = the seven #4142 `retiredKey` tombstones (version/aria/objects/apis/sharing/embed/mobileNavigation — rows stay while the tombstones hold the keys in the walked shape) + `homePageId` (#4667 tombstone — the landing IS the first nav item; root landing follows `isDefault` routing). `areas.description` left that set on 2026-09-30 (#20299): the Studio app preview draws it (objectui#11027). RETIRED 17.0.0 (#4509, rows deleted — the selector schema is strict): selector `includeAll` (deliberately DISOBEYED, not merely unread — selectors are mandatory-scope and an "All" row would clear the scope, leaking system metadata through Studio's package filter; STUDIO_APP authored it against a renderer that ignored it) and `placement` (no renderer read it; "topbar" placed nothing). Nav walk covers the union's `object` variant; other variants hand-verified live, and the `actionDef` dispatch gap closed in #4509 **#4651**: the **fail-open area gates** `areas.visible` / `areas.requiredPermissions` — this ledger's most important app finding — are REMOVED, rows DELETED (strict removal; retained rows would report ORPHAN). They were not merely unread: `filterAppForUser` never reads `item.areas` at all and the shell renders every area, so a "hidden" or permission-gated area was served to everyone, while the identically named per-ITEM and per-APP keys ARE enforced. Route B (remove) over route A (enforce): enforcing needs semantics decided first (does filtering an area remove its items everywhere? does the server bind `user` for area CEL?), which the 17.0.0 window could not hold. Boundary unchanged and still recorded on `areas.navigation`: per-item gating inside an area is shell-side only. **#4667**: `homePageId` TOMBSTONED (row stays — retiredKey keeps it in the walked shape) and `areas.order` row DELETED (strict removal); `areas.order` read alive because the per-ITEM `order` really is sorted (NavigationRenderer.tsx:1154) while no renderer ever sorted areas. **The dead eight above reconcile exactly** — only `areas.description` has left that set since #4667, and nothing has joined it; what moved after it are two additions on the other side of the ledger. **#4829** (PR #6942) declares `_unpublished`, `live`: a MACHINE-MANAGED publish gate, never authored, written by the AI additive-materialization path and cleared by `POST /packages/:id/publish-drafts`, and server-enforced in `filterAppForUser`. It is declared on AppSchema rather than omitted because the write path validates against that schema, so the flip itself would otherwise be unwritable — a `live` row for a key no author may set, which is the inverse of every dead row here. **#4848** (PR #7253) gave this type its **first `planned`**: `navigation.runAction`, the contract-first half of the SDUI deep-link promotion. `planned` and not `dead` was load-bearing, the same distinction `api`'s two mapping transforms draw — the reference IS validated at authoring (framework `validateCrossReferences`, the lint's nav `runAction` arm), and it carried `authorWarn` saying the shell did not read the declared slot yet, while auto-run fired only via the transitional `?runAction=` query param. **#10068 FLIPS it `live` 2026-08-20** (objectui#5216 via objectui PR #5354, absorbed by the `.objectui-sha` pin `9a3daf8`, which postdates that merge — both pointers were read AT THE PIN this repo builds against). It is this table's clearest worked example of **why one pointer is not a call graph**: the work-list anticipated a single `NavigationRenderer` pointer, and that would have overstated one half and understated the other. The renderer is the **`producer`** (`NAV_RUN_ACTION_PARAM`, the wire name's one definition, and `withRunAction` applied in `resolveHref`'s object branch — list landings only, never the `recordId` branch): it WRITES the deep link and runs nothing. What makes authoring the key change runtime behaviour is the **`evidence`** side, `app-shell`'s `useNavRunAction` read-once/consume-once hook, wired at every object list plus the entitlement-gated environment toolbar — so a renderer-only pointer would have said the slot is live because something *emits* it. Read it beside `seed.env` in the `producer` section above: same shape, opposite outcome, because here the second input really is supplied. ⚠️ It also records an **enforcement ≠ consumption** measurement worth carrying: the published `@objectstack/spec@17.0.0` does not enforce the `runAction` × `recordId` exclusivity (the `objectNavTargetExclusivity` superRefine is on this repo's `main` but outside the GA build) and accepts `runAction: ''` — the merged-but-unpublished window, not a defect — which makes objectui's list-surface-only precedence load-bearing rather than defensive. **merged upstream ≠ published ≠ pinned downstream**, and unlike a missing key a missing *refinement* fails silent (objectui#5328). |
| book | seeded 2026-08-01 (#4488). ADR-0046 §6 spine; `audience` is ENFORCED and fail-closed (tree 401/403 + per-doc effective-audience union on both list and tree). Dead 2 = BOTH inline `translations` maps (book-level and per-group): no resolver reads them and the bundle translator doesn't cover `book` — the trap is that `doc.translations` two files over works on every read path. Also recorded: the `include: { tag }` rule variant is live — `tags` was DECLARED on DocSchema in 17.0.0 (#4509, ADR-0049); see the `doc` row below for the fix's full history. **#4667**: both inline translation maps retired — book-level row DELETED (BookSchema is strictObject), group-level row KEPT as a tombstone (BookGroupSchema is a plain z.object with no .strict(), so a bare delete would have zod silently strip it). No resolver read either; the trap was proximity to `doc.translations`, which is live on every doc render path. |
| doc | seeded 2026-08-01 (#4488). Fully live: the kernel stores `content` unparsed, but the REST read layer localizes (resolveDocLocale), audience-gates, list-strips `content`, and the book resolver consumes name/label/description/order/group — plus the objectui console portal renders it all. The schema's own "docs are inert data" header describes the kernel, not the type. **`tags` DECLARED in 17.0.0 (#4509)** — the enforce half of enforce-or-remove: the book resolver's `include: { tag }` matcher, the REST transport and `ResolverDoc.tags` all already existed, but DocSchema is strict and had no `tags` key, so authoring one was a parse error and the variant could never match. Live on arrival |
| email_template | this row read 8/–/13/– for one day (seeded 2026-08-01, #4488: "every authorable property is dead", the webhook shape on AUTH mail) and #4509 CLOSED it by ENFORCING — the second worked example, after `webhook`, that a dead verdict is a worklist entry rather than a tombstone. `bootstrapDeclaredEmailTemplates` materializes declared items into the `sys_email_template` rows `sendTemplate` reads, sharing `mapTemplateToRow` with the built-in seeder so the two doors cannot drift, and re-materializes on live metadata writes (`email_template` is `allowRuntimeCreate: true`, so boot-only would have left Studio saves inert). Three breaks had to close, not one: the engine never registered `emailTemplates:` into the registry, built-in seeds masqueraded as `managed_by: admin` and outranked declared templates, and nothing materialized. ADR-0054 proof bound on `subject` (`email-template-materialization`) **#15205** (2026-10-11, ADR-0131 D6/D10, ruling C on §6 Q1): the row path above RETIRED — the built-in seed, `bootstrapDeclaredEmailTemplates`, `mapTemplateToRow` and the live projector are gone, and `createRegistryEmailTemplateLoader` reads `email_template` from the registry by (name, locale) at every send, the built-in auth templates code-declared under the email plugin's own package. Every live citation was re-anchored by hand to the loader's `toRenderInput` and the service's reads; the proof now asserts the authored override, the built-in fallback locale and a Studio save live without a restart. Two keys re-grade `live` → `dead`, because the row projection was their only consumer: `category` (a Setup column; objectui reads it only as an editor input, never as the list facet the schema promises) and `isSystem` (the built-in seeder's stand-down). `label` and `description` stay `live` on the Studio metadata list's default columns (objectui pin 0df67f23). ⚠️ `category` was schema-DEFAULTED, so its dead verdict warned on every template — the unwarnable-default shape the `mapping` row retired keys over. **#22876** (2026-10-12, ADR-0049 enforce-or-remove) RETIRED both: `retiredKey()` tombstones on the `strictObject`, stripped from sources, stored rows and built artifacts by the protocol-18 conversion `email-template-category-is-system-removed`, the `category` enum leaving with its key. Both rows STAY `dead` (the tombstone keeps the key in the walked shape), so the count does not move; the advisory left every template because a parsed template no longer carries `category` |
| job | seeded 2026-08-01 (#4488). The file-authored path is fully enforced: all three schedule shapes honored by the adapters, `retryPolicy`/`timeout` enforced since #3494 (this is the retryPolicy the datasource ledger warns about confusing with its dead namesake), `enabled: false` skips scheduling. Dead 3 = `id` (authorWarn — `name` is the identity everywhere) + label/description (docs-kept). The type-level gap CLOSED 2026-08-02 (#4509) by closing the door rather than bridging it: `handler` names a function in the compiled bundle's function table, which a runtime writer cannot name, so `allowRuntimeCreate` **and** `allowEnvironmentOverlay` are now false and `*.job.ts` / `defineStack({ jobs })` are the supported doors. The kind stays registered — its file loader is genuinely consumed (ADR-0088 admission test). **#32063** (ADR-0153 D11) reopened runtime creation for the `pull` run form alone, with the bridge that schedules it (`StoredPullJobsPlugin`) **#4667**: `id` REMOVED (row deleted, strict removal) — nothing read it and its own describe() ("defaults to `name` when omitted") advertised an identity override that never existed; `name` is the scheduling key, the sys_job row key and the JobExecution.jobId stamp, so two jobs differing only in `id` were one job. **#7131** (PR #7425) takes the remaining two: `label` and `description` re-grade `dead` → `live` under the 2026-08-10 maintainer ruling that **designer previews count as consumers** — objectui's `JobPreview` had been reading `d.label` and `d.description` and rendering them as the preview card's title and subtitle the whole time, so the old "no runtime consumer" was a true statement about the *scheduler* and a false one about the system. **This row now has zero dead and the ADR-0033 exemption is still in force**, which is worth saying out loud because it is the first row in this table where those two facts hold together: the keys are still docs-shaped, still deliberately KEPT, still not `authorWarn`'d, and enforce-or-remove still has nothing to chase here. What changed is only that the exemption no longer has to carry the verdict — the measurement does. |
| mapping | seeded 2026-08-01 (#4488) at 8/11 live; **0 dead since #4509** retired the three that were not. The import half (#2611) is loudly enforced — unsupported transforms/formats are 400s, `mode`/`upsertKey` default the request, the wizard picker renders `label`. RETIRED 17.0.0: `extractQuery` (authorWarn — "for export only" promised an export path no exporter implements) + `errorPolicy`/`batchSize`, which were dead AND **unwarnable** (schema defaults materialize at parse, so presence ≠ authored — `_authorWarnSkipped`, the non-boolean instance of the default(true) rule). That unwarnability is why they went out in the 17.0.0 window rather than after a deprecation cycle: removal was the only channel that could ever reach the author. Rows DELETED, not tombstoned — MappingSchema is strict, so the keys left the walked shape. `connectorSource` (2026-09-30) is this type's first `planned` row: the pull binding the connector-attached sync family MOVED here when the connector's `syncConfig` / `fieldMappings` retired to tombstones, seeded contract-first with `authorWarn` (its seven drilled rows — five children and `watermark`'s two — `planned` with it) because the pull executor is the next stage. **Live since 2026-10-01 (#20919)**: the connector sync executor reads every key. The container's `authorWarn` left with that re-grade (#21127) — kept at first, it made the author-side lint throw, so `os validate` / `os lint` exited 1 on every stack that authored the binding; the caveat it carried (nothing schedules a pull until the `job` stage lands) is on the key's description |
| picklist | seeded 2026-09-30 (#19518) with every key `planned`, ahead of its runtime reader by ruling; **live since the runtime layer (#19519)**: the ObjectQL registry merges `picklistExtensions` into the list (additive only, a repeated value refused) and resolves it onto every field that names it, the write door judges against that set, and a field naming an undeclared list fails the boot. `field.picklist` left `authorWarn` with it. Display keys (`label`, `description`, `options.color`) are graded by their served form. |
| seed | seeded 2026-08-01 (#4488). Fully live via SeedLoaderService on both doors (boot/per-org replay + runtime-draft publish). `records` is the z.record walk boundary: the keys an author writes are the target object's fields, governed by that object's own definitions — recorded in the entry, not silently skipped |
| translation | seeded 2026-08-01 (#4488) — after fixing the walker: the registered schema is a z.preprocess pipe (#3778 retired-dialect guard) whose transform side the unwrap always took, so the type was literally unwalkable. 11 of 12 groups live across spec resolvers, REST localization, objectui client resolvers and plugin-audit (whose composed-key `t()` calls make `messages` easy to mis-verify as dead) — `flows` was the one that was not, and was `planned` at seeding. **#14253** added the twelfth, `datasets`, seeded LIVE and DRILLED (label / description / dimensions / measures) with its reader in the same change: `translateDataset` in the dispatch table, which is what `TRANSLATABLE_METADATA_TYPES` is derived from, so the REST boundary followed with nothing else to remember. The same change gave `objects.<o>._views.<v>.bulkActions` and `objects.<o>._validations.<rule>.message` their first keys — both beneath the walk boundary, so neither adds a row here. Dead 1 = `validationMessages` (authorWarn) at seeding: nothing resolved it, and #3778's own legacy-key migration table steered `errors:` authors into it — a shipped false signpost, the capabilities.readOnly shape. **#4667**: `validationMessages` REMOVED (row deleted) — removed from the shared translationDataShape(), so it retired at BOTH doors at once, closing the item-only asymmetry #3778's original guard had. #3778's own `errors` guidance was rewritten in the same change: it had been steering authors INTO this dead group. ⚠️ **What that left behind is this table's own worked example of the defect it warns about** (#7377): the same commit that deleted the `validationMessages` row wrote a count column of `dead 2` beside a sentence that named exactly one dead key — and that one was the key it had just removed. The real two were `name` and `label`, which the cell never mentioned. Measured at that commit, not inferred: the ledger's dead set there is `{name, label}` and `validationMessages` is absent from `props`. The number was right and the prose was false, in the same cell, on the day it was written — which is why the counts are now generated and this cell holds prose only. **#7131** (PR #7425) resolves it: `name` and `label` re-grade `dead` → `live` under the designer-previews-count-as-consumers ruling (objectui `TranslationPreview.tsx:67` reads `label` first and falls back to `name`, both rendering at `:100`), so the dead set is empty and there is no dead-set sentence left to keep true. As on `job`, the ADR-0033 docs-shaped exemption is untouched — nothing about enforce-or-remove moved. **#19620** (ruling batch #210 item 2 letter B): `settings` row DELETED — the strict-delete route, because `TranslationItemSchema` no longer declares the key and refuses it by name (the item door now takes the per-app face, as the file door has since #15178). ⚠️ The deleted row read `live`, and that verdict was TRUE and stays true of the platform: its evidence read the SERVED tree, which the platform bundle feeds, so the deletion retires the key from the application-authored item and nothing else — the capability lives on `PlatformTranslationDataSchema`, outside this ledger. **#20296**: `flows` is now half-read. `flows.screens` re-graded `planned` → `live`: objectui's FlowRunner reads each screen's `title` and each field's `label` / `placeholder` at the `.objectui-sha` pin f8a9d0fb. `flows.label` stays `planned` because nothing reads it yet (#20318), and so does the container's `authorWarn`, whose `authorHint` now names the read half and the unread one. **#23710**: the terminal toasts `flows.successMessage` / `flows.errorMessage` (child rows added `planned` by #22507) re-graded `live`: objectui's `translatedFlowMessage` asks `translateFlow` for both at the `.objectui-sha` pin daeb77fc84dd. **#24979**: `flows.approvals` and its one drilled key `label` (added `planned` as the spec half of #24863) re-graded `live`: plugin-approvals' `reader-locale-labels.ts` (commit ba69b168be) serves an approval request's step label from `flows.<flow>.approvals.<node_id>.label` in the reader's locale, falling back to the stored snapshot, so the type's planned set is empty. **ADR-0159 D8** (2026-12-01): the two form tails under a view's translations, `objects.<o>._views.<v>.title` and `.submitBehavior`, are tombstones in protocol 19 (a form's heading and thank-you panel are `forms.<name>.title` / `.submitBehavior`, and the translator's fallback read of the tails left with them). Both sit beneath the walk boundary, like the `_views` keys #14253 added, so neither adds a row here; the `forms` row carries the record |
| qa | seeded 2026-08-10 (#6247) — **not a metadata type**: `TestSuiteSchema` is the FILE surface of the shipped `os test` command (`qa/*.test.json`), governed through the same `SPEC_ONLY_SCHEMAS` override as `query`/`webhook`/`validation`. It is in the table as the clearest worked example of a **false `dead` measurement**: #6247 reported the whole domain declared-but-inert on a grep that scanned only `*Schema` identifiers, and every consumer here reads the **type** names (`QA.TestSuite`, `QA.TestStep`, `QA.TestAction`) — so an entire execution chain (core's `TestRunner` + `HttpTestAdapter`, published via `export * as QA`, driven by a documented CLI command) read as zero consumers, and a retire ruling was issued on it before being withdrawn. The `evidenceScope` table one section up says no amount of specifier matching is sufficient for a negative claim; this is the same lesson for **identifier** matching. What was really wrong was narrower and real: the type was the contract and the schema had no `parse` site, so the CLI's `JSON.parse(content) as QA.TestSuite` cast admitted anything — ENFORCED in the same change (`TestSuiteSchema.safeParse` at the load site, pinned). The seeding recorded Dead 5 — `name`, `scenarios.name`, `scenarios.description`, `scenarios.tags` and `scenarios.requires` — and #20289 (family `qa-runner`, verdict ENFORCE) made all FIVE live: the suite `name` heads the suite in `os test`'s report and is stamped as `suiteName` on every TestResult the suite produces; `scenarios.name` is printed beside the id and carried as `scenarioName`; `scenarios.description` is carried and printed under a failed scenario; `scenarios.tags` is read by `os test --tags` (any-of, exact; deselected scenarios are counted and never passed); and `scenarios.requires` is judged by the TestRunner before a scenario's first step — `params` against the environment of the process running `os test`, `services` against the target's discovery `services` (enabled and `available`) — so an unmet entry SKIPS the scenario with its reason, counted apart and never passed. `requires` was put to the maintainer first rather than guessed (ruled B): over HTTP no server surface lists the loaded plugins, so `requires.plugins` is a `retiredKey()` tombstone inside the block whose prescription names `requires.services`. It does not carry `authorWarn` and the omission is deliberate (`_authorWarnSkipped`): the lint walks stack **collections**, a QA suite is a loose file in no stack, so a warn flag here would emit nothing — a silent no-op inside the mechanism built to catch silent no-ops |
| validation | seeded 2026-08-01 (#4488). The ADR-0020 carrier: the evaluator honors active/events/priority/severity/type/condition/message (the zod header's "only reads type/condition/…" prose is STALE — trust the ledger). Dead 3 = label/description/tags, declared governance metadata, kept unmarked. Union walk boundary recorded: only base + `script` keys walked; per-variant keys are governed by the evaluator's tests, not ledger rows. **No longer a registered metadata kind** — #4509 retired it under ADR-0088 (a standalone rule had no object-binding key and every variant is `.strict()`, so it bound to nothing and gated no write; a state machine authored that way saved cleanly and did nothing). The rule VOCABULARY is untouched and fully live via `object.validations[]`, so the ledger keeps governing it through the gate's spec-only override, alongside `webhook` and `query`. The contrast with the two bridges in the same batch is the point: enforce-or-remove picked ENFORCE where the feature existed and only the wiring was missing, and REMOVE where the shape itself could not carry the feature |
| api | seeded 2026-08-04 (#5271, part of #5206; PR #5312) — **not a metadata type until that same change made it one**, which is the row's point: governance and registration landed together, the treatment `datasource` did not get (#4487) and paid for with six inert keys found by hand. What #5206 measured before the fix: `api` was in neither `DEFAULT_METADATA_TYPE_REGISTRY` nor `BUILTIN_METADATA_TYPE_SCHEMAS`, so `saveMetaItem`'s `resolveOverlaySchema('api', …)` → `getMetadataTypeSchema('api')` returned `undefined` and took its own documented branch — an unregistered type is stored **unvalidated** — while `getMetaTypes()` could not enumerate the type at all, so Studio rendered neither list nor form. That issue names the shape precisely and it is the inverse of this ledger's usual one: **enforced but undeclared** (the matcher was already indexing these entries, #5089), where `dead` is declared-but-unenforced. The seeding pass classified 27 keys — live 25 / planned 2 / dead 0 — each cited `file:line` at the consumer layer that reads it: the MATCHER (`packages/metadata/src/endpoint-matcher.ts`) indexes `name`/`path`/`method`; the EXECUTOR (`packages/runtime/src/endpoint-executor.ts`) dispatches on `type` and reads `target`/`objectParams`; the POLICY chain (`packages/runtime/src/endpoint-policy.ts` + `security/inbound-rate-limit.ts`) enforces `authRequired`/`rateLimit`/`cacheTtl`; the MAPPING layer (`packages/runtime/src/api-mapping.ts`) applies `inputMapping`/`outputMapping`; and OpenAPI enrichment (`packages/rest/src/openapi-endpoints.ts`) emits `summary`/`description`. Timing was the reason it was cheap: #5040's E-series had built every one of those consumers and all of it was on main, so each key had a real evidence path rather than a promise. **Planned 2 = `inputMapping.transform` + `outputMapping.transform`, and `planned` rather than `dead` is load-bearing**: `dead` here means parsed with no consumer — a silent no-op — and these are the opposite, parsed and then LOUDLY REFUSED at publish (`endpoint-publish-gate.ts` mappingGate) and again at runtime, because no transformation-function registry exists anywhere in the platform. An author who writes one is told so and told what to do instead, so there is nothing for enforce-or-remove to chase; they stay in the vocabulary because admitting them needs a function registry **and** a sandbox ruling (#5040 §3.4), which is a design decision, not a key to quietly delete. Zero dead |
| capability | seeded 2026-08-08 (#5961; commit ae31a1912) — `CapabilityDeclarationSchema`, the DECLARATION side of ADR-0066 D1's three-way separation: packages DEFINE a capability, permission sets GRANT it via `systemPermissions`, resources REQUIRE it via `requiredPermissions`. **The gate's 12 and the seeding PR's 5 are the same measurement at two granularities** — commit ae31a1912 call-graph-closed **5 authorable properties**, every one to a real reader in `packages/plugins/plugin-security/src/bootstrap-declared-capabilities.ts` (the one consumer that turns a declaration into a `sys_capability` row), all `live`, with no `PENDING_GOVERNANCE` debt recorded; the other 7 are the ADR-0010 protection-envelope keys the gate auto-classifies `live` and which carry `null` verdicts in the file, exactly as on `permission`/`position`. The same worked example as `api` above and commit ae31a1912 says so in those words — **enforced but undeclared**, the mirror of the hole #5271 closed. What #5961 measured: absent from `DEFAULT_METADATA_TYPE_REGISTRY`, `BUILTIN_METADATA_TYPE_SCHEMAS` and `HAND_CRAFTED_SCHEMAS`, so `isRuntimeCreateAllowed()` took its no-static-entry fallback (permanently true) and `saveMetaItem` its no-schema branch — `PUT /api/v1/meta/capability/:name` accepted **arbitrary JSON** onto an authorization surface whose names `systemPermissions`/`requiredPermissions` resolve by string, while `/meta/types` synthesised a false `allowRuntimeCreate: true` descriptor Studio drew a raw-JSON create form from. #5870 did not open that path (the write gate reads the registry, not the item store); it only made the type visible in `getMetaTypes()`, and both the issue and this row say so to stop the next reader filing it as a regression. Landed as ruling A on ADR-0066 D1's own authority: `allowRuntimeCreate: false` **and** `allowEnvironmentOverlay: false`, the second self-judged inside the ruling's rationale and flagged for veto — a tenant overlay of a package declaration would lift `scope` from `org` to `platform`, which is the one field on this type that is an escalation rather than display. Its reverse verification is worth copying: deleting the registry entry gave 7 red / 3 green and measured something **sharper than predicted** — a garbage payload turned 422 rather than resolving, i.e. the schema binding is a real second line of defence behind the registry row, not a restatement of it; deleting the schema binding alone gave exactly 3 red. `packageId` is the one key that reads oddly: deliberately a FALLBACK, not the primary, since #5870 added `capabilities` to the ObjectQL stamped-collection list so `_packageId` now reaches a declaration and wins — it stays `live` because the fallback branch still decides materialization for any declaration arriving unstamped. Zero dead |
| manifest | seeded 2026-08-23 (commit 3fc606687) — **not a metadata type and not a stack collection either**, which is the row's whole point. `ManifestSchema` (`packages/spec/src/kernel/manifest.zod.ts:132`) is what an author writes as `objectstack.config.ts` or a packaged manifest; it is parsed at `packages/objectql/src/registry.ts:2950` and by `os plugin build`, and it sat outside the ratchet's universe entirely — `GOVERNED` listed no `plugin`/`manifest`/`package`, `SPEC_ONLY_SCHEMAS` covered only webhook/query/validation/qa, `PENDING_GOVERNANCE` was empty so the gate reported itself **complete**, and `liveness/` had no file for it. A ratchet extended only to unregistered KINDS would not have reached it either: the retired-key entry `17.kernel__Manifest__loading.ts` records that `PLURAL_TO_SINGULAR` has no `packages`/`plugins` entry, so a manifest is never walked as a stack collection member. That blind spot was paid for twice, by hand and after the fact — `loading`'s ten inert keys (#4914, one of them `sandboxing`, which isolated nothing while looking like isolation) and the `contributes` census (recorded in commit be21955ba), which found exactly ONE reader of the 11-member block monorepo-wide. The dead set, partitioned so every row is counted exactly once: the ten dead `contributes` members (`kinds` is the sole live one — `engine.ts:4504` → `registerKind`), plus the three retired containers `capabilities`, `configuration` and `extensions`, ONE tombstone row each — the containers had ZERO reads of the container itself, so no key beneath one could be read, and the per-child rows (five under `capabilities`, two under `configuration`) left the ledger with the drilled shape when `retiredKey()` replaced it. That sums to 13, the dead count the generated `state-counts/manifest.md` shard carries. ⚠️ This cell used to say "Dead 19": that number counted the seven per-child rows instead of their two container rows, and `loading`, whose row LEFT the ledger when its retirement kit aged out (#26599: the key is no longer in the walked shape, so a surviving row would read as an ORPHAN) — a hand-typed count that outlived both moves, which is why the count is the shard's and never this cell's. **`packaging` is this type's only `planned` row (#27679, ADR-0025 v2 §3.3)**: `bundled` is the one strategy and the only value an author may write, the retired `manifest-deps` is refused BY NAME with its migration prescription at every `ManifestSchema` door, and `os plugin build` reads the key only to echo it on its `Loaded` line — the artifact is the same with the key or without it. Not `live`, because nothing dispatches on the value any more; not `dead`, because the refusal is real; and it flips back to `live` the day `PluginPackagingSchema` gains a second member the build branches on. **`integrity`, the security-shaped key that stood `dead` beside them, is `live` since #27123**: the publisher computes the map at build and self-checks it at the `os plugin publish` preflight (#13464), and `os plugin install` re-verifies it at unpack (ADR-0025 §3.5 step 5), refusing the install by name before it writes anything. `runtime` — the ADR-0025 §3.6 trust tier, the other security-shaped key, read locally only by two CLI lines that ECHO the value with no `runtime === 'sandbox'` branch anywhere, while `loading`'s own tombstone used to redirect upgrading authors to it as something "which [is] enforced" — was the family's SPLIT verdict and the ledger's first `live-elsewhere` row (#13483): #12400 measured the cloud leg (cloud @15f55df, 2026-08-29) and found a real consumer — the marketplace publish gate hard-rejects (HTTP 422) an unverified publisher requesting the `node` tier — so the maintainer ruling of 2026-08-30 (executed by commit a9ee98992) took "say it truthfully" over retirement, and retirement is ruled OUT because deleting the key would tear out that gate's input. The tombstone, both `runtime` describes and the D3 entry state the split (publish-gate enforced; load-side NOT implemented); the row's verdict now says it as data rather than as a qualifying note, under the elsewhere criteria (foreign pointer + cross-repo scope + attestation with a 180d expiry), and load-side enforcement is a v18 direction rather than a removal. **#27123 flipped it to `live`**: the boot-time loader for plugins `os plugin install` installed dispatches on the tier before it imports anything (`node` loads in process and is not isolation; `sandbox` / `worker` are refused by name until ADR-0025 M3; an undeclared tier is refused), both `runtime` describes say so, and the row cites that consumer. The account above is kept as the worked example of `live-elsewhere`, which no row holds today. The `contributes` dispositions have since MOVED: the cloud leg was measured CLEAN 2026-08-24 (recorded in commit be21955ba; cloud `origin/main` @ 5b5925a, zero `manifest.contributes` reads, controls held), and commit be21955ba then executed the retirement — the nine mechanically-dead members are `retiredKey()` tombstones (D3 `plugin-manifest-contributes-dead-members-retired`), their rows staying because a tombstone keeps the key in the walked shape. Commit bc56e1881 then executed the second retirement too (ruled B 2026-08-22; D3 `plugin-manifest-contributes-routes-retired`), tombstoning `routes` and leaving `kinds` the block's sole live member. The remaining non-`contributes` `dead` rows keep their three-repo census verdicts as an enforce-or-remove worklist, not a licence to delete. `permissions` stays `live` on corrected evidence after its legacy flat-list arm was retired (ADR-0049, conversion `manifest-permissions-string-list-removed`): the block is the structured ADR-0025 one alone, its measured consumer is objectui's install-consent disclosure (it refuses nothing at load), and the `collectDeclaredSuggestions` evidence it used to cite was the assembled-stage `PermissionSet[]` reader, which only reports an authoring-stage value as skipped |
| crud_endpoints | seeded 2026-09-02 (commit a3d5724c8) — one of the FOUR `RestServerConfig` sub-objects, and the family that made the `SPEC_ONLY_SCHEMAS` boundary explicit: SERVER CONFIGURATION. An author writes `RestServerConfigSchema` (`packages/spec/src/api/rest-server.zod.ts`) as the REST server's construction argument — not a metadata item, not a request body, not a manifest — so no registry has ever held it and no ratchet rooted in one could ask who reads it. Rooted on the four sub-schemas rather than on the whole config on purpose: the walk drilled exactly ONE level when this was rooted (it recurses as of #17424; the rooting stands), so with `RestServerConfigSchema` as the root the sub-objects would BE the drilled level and `metadata.endpoints.schema` / `batch.operations.upsertMany` would have no row of their own, their container's blanket `live` silently covering a dead key — #4956's shape, in the ledger written to end it. `RestApiConfigSchema` (the fifth sub-object, `api`) is now enrolled SEPARATELY as `rest_api` (#14640, 2026-09-21): when these four landed its consumption seam was still validate-only, so a census of it would have recorded a half that was about to move — that half has moved (`normalizeConfig` builds the `api` block from its parsed output, released), so the fence expired and the fifth sub-object was measured on the settled seam. ⛔ Its ledger is `rest_api.json`, never `api.json`, which is a different surface entirely. **What #11984 settled and what it did not**: that PR made `RestServer.normalizeConfig` PARSE and CONSUME these four instead of casting them, so an out-of-enum or out-of-range value is now refused at construction — accept/reject. Executing a declared contract does not give a key a consumer, and this family is that distinction's worked example. Dead 5 = `objectParamStyle` (every CRUD route takes the object name as a PATH segment; `'query'` is validated against the enum and mounts exactly what `'path'` mounts) and the four members of `patterns` (custom URL patterns are normalized and never read — every route is mounted from hard-coded method/path pairs in `registerCrudEndpoints`). Live 6 = the five `operations.*` switches, each gating a route mount, and `dataPrefix`, which has five independent consumers and moves the mounted paths and the advertised discovery document together. A different question was open about `patterns` (its `z.record` input type demands all five operations) — a declaration defect, not a liveness one, not re-derived here **Commit b3a63d32c RETIRED the dead set (2026-09-03, ADR-0049 enforce-or-remove)**: `patterns` and `objectParamStyle` are `retiredKey()` tombstones (the schema is a non-strict `z.object`, so the rows STAY `dead` with a REMOVED note — the rls.priority precedent) and the four `patterns.*` child rows collapse into the one `patterns` row because the value def `CrudEndpointPattern` left the shape with its key (RETIRED_DEFS_BY_MAJOR[18]). REMOVE, not ENFORCE, because the mounted CRUD paths are the contract the client SDK, the discovery document and /openapi.json all describe — a per-operation pattern knob could only make them lie — and an endpoint on a custom path is a declarative `api` endpoint. `evidenceScope` widened to `cross-repo` on the cloud reading (#14796 @9b6abe0f2fd5: zero, structural). The `z.partialRecord` question closes with the record |
| metadata_endpoints | seeded 2026-09-02 (commit a3d5724c8) — one of the FOUR `RestServerConfig` sub-objects, and the family that made the `SPEC_ONLY_SCHEMAS` boundary explicit: SERVER CONFIGURATION. An author writes `RestServerConfigSchema` (`packages/spec/src/api/rest-server.zod.ts`) as the REST server's construction argument — not a metadata item, not a request body, not a manifest — so no registry has ever held it and no ratchet rooted in one could ask who reads it. Rooted on the four sub-schemas rather than on the whole config on purpose: the walk drilled exactly ONE level when this was rooted (it recurses as of #17424; the rooting stands), so with `RestServerConfigSchema` as the root the sub-objects would BE the drilled level and `metadata.endpoints.schema` / `batch.operations.upsertMany` would have no row of their own, their container's blanket `live` silently covering a dead key — #4956's shape, in the ledger written to end it. `RestApiConfigSchema` (the fifth sub-object, `api`) is now enrolled SEPARATELY as `rest_api` (#14640, 2026-09-21): when these four landed its consumption seam was still validate-only, so a census of it would have recorded a half that was about to move — that half has moved (`normalizeConfig` builds the `api` block from its parsed output, released), so the fence expired and the fifth sub-object was measured on the settled seam. ⛔ Its ledger is `rest_api.json`, never `api.json`, which is a different surface entirely. **What #11984 settled and what it did not**: that PR made `RestServer.normalizeConfig` PARSE and CONSUME these four instead of casting them, so an out-of-enum or out-of-range value is now refused at construction — accept/reject. Executing a declared contract does not give a key a consumer, and this family is that distinction's worked example. Dead 2 = `cacheTtl` and `endpoints.schema`. `enableCache` is live and `cacheTtl` is not, which is the pair worth reading together: the cached branch delegates to the protocol's `getMetaItemCached`, whose signature takes no TTL, and no cache header anywhere is built from this value. Its negative-bound observation travels in that row by triage ruling rather than as a separate defect — the schema declares `z.number().int()` with no lower bound, so `-1` is accepted, and #11984 pins it as accepted because that is what the contract says. `endpoints.schema` is the sharpest case in the family for per-key rows: its three siblings each gate a route mount and it gates nothing, because `GET /meta/:type/:name/schema` does not exist — `packages/rest/src` mounts no path ending in `/schema` at all **Commit b3a63d32c RETIRED both (2026-09-03, ADR-0049)**: `cacheTtl` and `endpoints.schema` are `retiredKey()` tombstones, rows kept `dead` with a REMOVED note. The negative-bound observation dies with `cacheTtl` (its #11984 acceptance pin is reversed to a refusal pin); `endpoints.schema` had no route to gate, so there was nothing to enforce. `evidenceScope` widened to `cross-repo` (#14796) |
| batch_endpoints | seeded 2026-09-02 (commit a3d5724c8) — one of the FOUR `RestServerConfig` sub-objects, and the family that made the `SPEC_ONLY_SCHEMAS` boundary explicit: SERVER CONFIGURATION. An author writes `RestServerConfigSchema` (`packages/spec/src/api/rest-server.zod.ts`) as the REST server's construction argument — not a metadata item, not a request body, not a manifest — so no registry has ever held it and no ratchet rooted in one could ask who reads it. Rooted on the four sub-schemas rather than on the whole config on purpose: the walk drilled exactly ONE level when this was rooted (it recurses as of #17424; the rooting stands), so with `RestServerConfigSchema` as the root the sub-objects would BE the drilled level and `metadata.endpoints.schema` / `batch.operations.upsertMany` would have no row of their own, their container's blanket `live` silently covering a dead key — #4956's shape, in the ledger written to end it. `RestApiConfigSchema` (the fifth sub-object, `api`) is now enrolled SEPARATELY as `rest_api` (#14640, 2026-09-21): when these four landed its consumption seam was still validate-only, so a census of it would have recorded a half that was about to move — that half has moved (`normalizeConfig` builds the `api` block from its parsed output, released), so the fence expired and the fifth sub-object was measured on the settled seam. ⛔ Its ledger is `rest_api.json`, never `api.json`, which is a different surface entirely. **What #11984 settled and what it did not**: that PR made `RestServer.normalizeConfig` PARSE and CONSUME these four instead of casting them, so an out-of-enum or out-of-range value is now refused at construction — accept/reject. Executing a declared contract does not give a key a consumer, and this family is that distinction's worked example. Dead 2 = `operations.upsertMany` and `defaultAtomic`. `upsertMany` is `endpoints.schema`'s twin — a switch declared for a route that was never built (`this.protocol` carries `createManyData` / `updateManyData` / `deleteManyData` and no upsert counterpart), so `false` disables nothing. `defaultAtomic` promises a transaction default that no batch handler consults. Live 5 = `maxBatchSize` (load-bearing since #11984 gave it a real parse — before that a configured `0` was the live cap, because `0` is not nullish), `enableBatchEndpoint`, and the three `operations.*` switches that do gate a mount **Commit b3a63d32c RETIRED both (2026-09-03, ADR-0049)**: `operations.upsertMany` and `defaultAtomic` are `retiredKey()` tombstones, rows kept `dead` with a REMOVED note. `defaultAtomic` is the family's worked enforce-or-remove call: the per-request `options.atomic` (ADR-0119 D4, opt-in) IS the contract, and a server default that flipped it silently is the move that ADR refused, so the key was removed rather than wired; upsert lives on as an operation type of the generic batch endpoint. `evidenceScope` widened to `cross-repo` (#14796) |
| route_generation | seeded 2026-09-02 (commit a3d5724c8) — one of the FOUR `RestServerConfig` sub-objects, and the family that made the `SPEC_ONLY_SCHEMAS` boundary explicit: SERVER CONFIGURATION. An author writes `RestServerConfigSchema` (`packages/spec/src/api/rest-server.zod.ts`) as the REST server's construction argument — not a metadata item, not a request body, not a manifest — so no registry has ever held it and no ratchet rooted in one could ask who reads it. Rooted on the four sub-schemas rather than on the whole config on purpose: the walk drilled exactly ONE level when this was rooted (it recurses as of #17424; the rooting stands), so with `RestServerConfigSchema` as the root the sub-objects would BE the drilled level and `metadata.endpoints.schema` / `batch.operations.upsertMany` would have no row of their own, their container's blanket `live` silently covering a dead key — #4956's shape, in the ledger written to end it. `RestApiConfigSchema` (the fifth sub-object, `api`) is now enrolled SEPARATELY as `rest_api` (#14640, 2026-09-21): when these four landed its consumption seam was still validate-only, so a census of it would have recorded a half that was about to move — that half has moved (`normalizeConfig` builds the `api` block from its parsed output, released), so the fence expired and the fifth sub-object was measured on the settled seam. ⛔ Its ledger is `rest_api.json`, never `api.json`, which is a different surface entirely. **What #11984 settled and what it did not**: that PR made `RestServer.normalizeConfig` PARSE and CONSUME these four instead of casting them, so an out-of-enum or out-of-range value is now refused at construction — accept/reject. Executing a declared contract does not give a key a consumer, and this family is that distinction's worked example. Dead 6 = every key it has, and that is the finding: `routes` is parsed, defaulted and normalized into `this.config.routes`, and nothing ever reads it back. `excludeObjects: ['sys_log']` excludes nothing, `nameTransform: 'plural'` still mounts every route under the raw object name, and the per-object `overrides` record (drilled to `enabled` / `basePath` / `operations`) turns nothing on or off. ⚠️ The `overrides` hits in `packages/rest/src` are a REQUEST BODY and a test builder — different keys with the same name. This is the one member of the family with a customer-visible limb: `RestServerConfigSchema`'s own `@example` advertises `routes: { excludeObjects: ['system_log'] }`, so the published prose promises a capability the runtime does not deliver (Prime Directive #10). Fixing that example belongs to whichever enforce-or-remove limb the key lands on — `routes.*` reads as designed-but-never-wired, so enforcing it is real work in route generation that changes the mounted surface, and no dev agent decides that **Commit b3a63d32c RETIRED all six (2026-09-03, ADR-0049)**: every key is now a `retiredKey()` tombstone and the sub-object is tombstones-only; the rows stay `dead` with a REMOVED note (non-strict schema) and the three `overrides.*` child rows collapse into the one `overrides` row. Triage held `overrides` open as an ENFORCE candidate; the measurement closed it as REMOVE because the capability already exists at its proper seat — per-object exposure is the object's own `enable.apiEnabled` / `enable.apiMethods`, enforced by rest-server.ts#enforceApiAccess (404 / 405) — and `basePath` / `nameTransform` would contradict the one deployment-wide data base and Prime Directive #6 (the object name IS the REST path segment). The `@example` limb is corrected in the same change. `evidenceScope` widened to `cross-repo` (#14796) |
| rest_api | seeded 2026-09-21 (#14640) — the FIFTH `RestServerConfig` sub-object, enrolled a round after the four above and deliberately so. Commit a3d5724c8 left `RestApiConfigSchema` out because the `api` block's consumption seam was then still VALIDATE-ONLY (#11637 ran the declared contract and discarded its output), so a census would have recorded a half that was about to move; the gate source and four rows of this table said as much. That fence was re-tested before a line of this ledger was written and it has EXPIRED: `RestServer.normalizeConfig` now BUILDS the `api` block from `parseDeclaredApiConfig`'s output — “the asymmetry is gone and all five now build from their parsed output” — and the change is RELEASED, not in flight, with `packages/rest/CHANGELOG.md` re-stating the same zero this file records. ⛔ **The ledger is `rest_api.json`, NOT `api.json`**: that name was already taken by `ApiEndpointSchema`, the registered `api` metadata type with real consumers in the matcher, executor, policy chain and mapping layer — one spelling, two unrelated meanings inside `packages/spec`, and filing here would have published one file's measurement under the other's name. Live 20 = `version` / `basePath` / `apiPath`, which `getApiBasePath` splices into the prefix of EVERY mounted route (read through a whole-block destructure, which is why the dead-key census below had to sweep destructuring shapes and not a property-access pattern alone), the eight `enable*` switches, each gating a mount and most of them also the discovery document's capability block, and `projectResolution` — plus, since #20294 (ENFORCED 2026-09-28, ruling B on #20359), the eight identity members of `documentation` (`title`, `description`, `termsOfService`, `contact.name` / `url` / `email`, `license.name` / `url`), which `RestServer.overlayDocumentationInfo` lays over the served OpenAPI `info` on both `/openapi.json` doors (`contact` / `license` replaced whole; nothing authored serves the artifact's `info` unchanged). Dead 4 = the `requireAuth` tombstone (#3963, still `.omit()`ed by this seam because #3963 chose warn-and-ignore and converting that to a boot failure is that decision's to make), the `responseFormat` and `documentation.enabled` tombstones (RETIRED 2026-09-27, #20295, ADR-0049 enforce-or-remove — refused at `RestServer` construction with their prescription; `responseFormat` retired whole, so its three child rows collapsed into one), and the `documentation.version` tombstone (RETIRED 2026-09-28, #20294 — the served `info.version` is the protocol version, #11646; an app's own release number goes into `description`). Until #20294 the nine non-`enabled` members of `documentation` (drilled, including its nested `contact` / `license`) were all dead too — normalized into `this.config.api` and read back by nothing, so `documentation.title` retitled no served document. Every zero carries a lit control on the same instrument (twelve sibling keys on the same block return 1-2 reads), each of the three shapes a spelling sweep is blind to was swept with its own control, and the backstop is structural rather than textual: `NormalizedRestServerConfig` is module-local with no `export` and `RestServer.config` is `private`, so the normalized block cannot be reached from outside that one class. ⛔ **The two dead containers do NOT share one verdict**: `documentation`'s members are OpenAPI `info` fields whose enforce route collides with a recorded ownership decision (`info` is written by `build-openapi.ts` and was passed through untouched by #11646 — settled by ruling B on #20359, which split the block by field owner: identity overlaid, `version` retired), while `responseFormat`'s enforce route means making the response envelope configurable — a larger claim. This file records status; the enforce-or-remove call per key is a follow-up on the human floor — made for `responseFormat` and `documentation.enabled` (retired, #20295), and for `documentation`'s other members (#20294: the identity members enforced, `version` retired). `evidenceScope` stays `in-repo`: objectui was measured clean at the pinned sha and at head against a lit control, but the closed cloud runtime was not reachable from the measuring container, so #14796's structural reading is cited as a standing reading rather than re-claimed as a sweep |
| realtime_subscription | seeded 2026-09-04 (#14446) — a TRANSPORT-PROTOCOL surface, the fifth category the `SPEC_ONLY_SCHEMAS` override has had to reach. `SubscriptionSchema` (`packages/spec/src/api/realtime.zod.ts`) is what a client declares to open a realtime subscription: the item type of `RealtimeConfigSchema.subscriptions` and the `Subscription` the generated API reference publishes. Like `query` it is a request surface rather than stored metadata, and like `query` that is exactly why it went unasked — no registry holds it, `RealtimeConfigSchema` is `.passthrough()` so nothing downstream even refuses an unknown key, and the whole vocabulary sat outside the denominator while the reference kept publishing it. Rooted on `SubscriptionSchema` rather than on `RealtimeConfigSchema` for the reason the four `RestServerConfig` sub-objects document one row up: the walk drilled exactly ONE level when this was rooted (it recurses as of #17424; the rooting stands), so with the config as the root `events[].type` and `events[].filters` would inherit a container verdict instead of carrying rows of their own — #4956's shape. **Dead 6 = every key it has, and the CONTAINER is the finding**: nothing outside `packages/spec` imports `SubscriptionSchema`, `SubscriptionEventSchema` or `RealtimeConfigSchema` at all, so no key beneath them can be read (the `manifest.contributes` reasoning). The two keys the card measured are the sharp ones. `events[].type` accepts `RealtimeEventType`, whose four members (`record.created` / `record.updated` / `record.deleted` / `field.changed`), as measured at `5f5511f0` before #20288 repointed the enum at the emitted `DataEventType` + `BulkDataEventType` names, are DISJOINT from what the engine publishes (`DataEventType`'s `data.record.*`, live emitter in `service-knowledge`), so an author who writes the enum's own `record.created` gets a subscription that silently never fires — and the enum is what the API reference shows them. Its direction is settled by the 2026-09-02 triage and quoted verbatim in the row: enforce means REPOINTING THE ENUM, never changing what the runtime publishes. `field.changed` is the same spelling the sibling `DataEventType` REMOVED in 17.0.0 (#4673, PR #4685) for having no producer; it survives here only because this enum was never in a ratchet's denominator. `events[].filters` is `z.unknown().optional()` — the textbook ADR-0049 fourth state, no shape and no reader, failing in the permissive direction (a subscriber who filters receives every event). ⚠️ Three spellings of a realtime subscription exist and only the third is executed: this one, `websocket.zod.ts#EventSubscriptionSchema`, and the plain interface `contracts/realtime-service.ts#RealtimeSubscriptionOptions` that `in-memory-realtime-adapter.ts#matchesSubscription` actually reads. The file note names the same-name-different-shape traps so the next census does not mistake one for a consumer. Zero live |
| sharing_rule | seeded 2026-09-17 (#18582) — the second of the three `PENDING_GOVERNANCE` debts #18133 declared, and the first one PAID (`connector` and `analytics_cube` are still owed on that card). Not a registered kind: it is bound in `UNREGISTERED_KIND_SCHEMAS` (#6245) and reaches the walk through `getMetadataTypeSchema`'s unregistered-kind fallback, so this ledger governs a type `listMetadataTypeSchemaTypes()` still does not enumerate. One shape fact decides every row: the AUTHORING shape is not the ENFORCED shape. ADR-0057 D6 makes the `sys_sharing_rule` row canonical (`object_name` + `criteria_json` + `recipient_type`/`recipient_id` + `access_level`) and `bootstrapDeclaredSharingRules` translates each authored key into it at boot — nothing re-parses `SharingRuleSchema` at enforcement time — so every consumer cited reads a COLUMN and every row carries the `producer` (#4837) that populates it, which is the `seed.env` lesson applied to a whole type rather than to one key. Preview read points ENUMERATED per the #7131 rule and the answer recorded rather than skipped: `registerBuiltinPreviews()` (objectui @dda8f381) registers twenty types and `sharing_rule` is not one of them; what objectui does consume is the whole shape, on the CREATE door only (`AUTHOR_SHAPE_ONLY_TYPES` — the EDIT door is deliberately ungated because a served body carries the `_diagnostics` decoration this `.strict()` schema rejects). The single non-`live` row is `type`, the `SharingRuleType` discriminator: one member, `criteria`, whose only reader is a defensive `=== 'owner'` comparison that is unreachable for every value the schema admits. `planned` on the `action.operation` precedent (a one-member discriminator held `planned` until a runtime half dispatched on it, #15080), and deliberately NOT an enforce-or-remove candidate: the key is required, so removing it would break every authored rule to delete nothing. |
| connector | seeded 2026-09-17 (#18582) — the second of the three `PENDING_GOVERNANCE` debts #18133 declared, paid in the same diff as `analytics_cube`, which empties that map. Not a registered kind: bound in `UNREGISTERED_KIND_SCHEMAS` (#6245) and reached through `getMetadataTypeSchema`'s unregistered-kind fallback. **What the walk actually resolves, measured:** the binding names `DeclarativeConnectorEntrySchema`. ⚠️ The MECHANISM changed with the `connectionTimeoutMs` retirement and the prior sentence here is corrected rather than carried: that schema USED TO BE `ConnectorSchema.superRefine(...)`, a Zod 4 check attached to the same object def, and the key-set conclusion used to rest on that attachment. It is now a `z.preprocess` PIPE — both published carriers wrap one shared private `ConnectorBaseSchema` in the ADR-0049 retired-default residue stage, the entry schema adding the ADR-0097 cross-field rules on the base before wrapping, so the two are SIBLINGS rather than parent and child, and what preserves the walked shape is the pipe's read-through `shape`, NOT a `superRefine` attachment. The CONCLUSION is unchanged and re-measured on the built entry rather than inherited: both carriers expose 30 keys and the key sets are byte-identical, with no entry-only and no base-only key. The gate cannot tell the two schemas apart; what the entry schema buys is REFUSALS, invisible to the walk and visible only in the two rows where they are the whole verdict (`authentication` and `actions`; `triggers` was the third until its retirement made it a tombstone both carriers refuse). **ONE SCHEMA, TWO DOORS** is the shape fact behind the 31/1/10 split (live/planned/dead; counts read from the generated `state-counts/connector.md` shard, never hand-kept here): the ledger's denominator entry exists for the AUTHORING doors (`defineStack({ connectors })`, `PUT /meta/connector/:name`), while the same `ConnectorSchema` is what `AutomationEngine.registerConnector` parses for a def a PLUGIN or an ADR-0097 provider factory builds in code — so a key can have a real consumer and still do nothing when a metadata author writes it. The keys an authored entry can reach are exactly the author-supplied `ConnectorProviderContext` fields plus `provider` and `enabled` — `name` is itself one of those fields (the former "plus `name`" tail double-counted it), `loadPackageFile` is host-injected rather than authored, and `provider` selects the factory without ever reaching the context; `type` and `icon` reach that context and are dropped by all three shipped factories, and each says so on its own row. `authentication` is the ledger's `planned`, and ⛔ NOT "refused outright" — the former tail here said exactly that and all three instruments contradict it, including the one it cites: the KEY is ACCEPTED (`connector.zod.ts` declares `authentication: ConnectorAuthConfigSchema.optional().default({ type: 'none' })`, and the accepted value does nothing); what #7990 refuses is a non-`none` VALUE (`if (entry.authentication && entry.authentication.type !== 'none')`, whose own message prescribes "drop `authentication` (or set `{ type: 'none' }`)"); and ADR-0097 §3, titled "Credentials are references", rejects **inline secrets** in stack metadata, not the key. Accepted-and-ignored, plus a loud refusal of every value but `{ type: 'none' }`, is exactly the basis of the `planned` verdict — which the row itself already stated ("the accepted value does nothing"), so the summary, not the row, was the wrong half. The 10 `dead`, partitioned so every row is counted exactly once: `metadata` plus the nine top-level `retiredKey` tombstones `rateLimitConfig`, `errorMapping`, `connectionTimeoutMs`, `health`, `status`, `webhooks`, `triggers`, `syncConfig` and `fieldMappings`. That sums to 10, the dead count the generated `state-counts/connector.md` shard carries. ⚠️ It was 23 until connector-attached sync left the connector (ADR-0049, ruled ENFORCE with the definition MOVED to the target side — `mapping.connectorSource`, `planned` in mapping.json): `syncConfig` counted 8 drilled rows and `fieldMappings` 7 (its `transform` tombstone among them), and each is now ONE leaf tombstone row, by the same gate rule as `health` below. ⚠️ It was 25 until `actions.description` and `actions.outputSchema` went `live` (#20287: the flow designer reads both, objectui#11028). ⚠️ It was 30 until the connector `triggers` array was retired (ADR-0049; ADR-0041 unchanged): `triggers` counted 6 drilled rows (`key`, `label`, `description`, `type`, `intervalSeconds` and the `interval` rename tombstone — dead because nothing read a connector trigger, which the schema's own docblock said: #3197) and is now ONE leaf tombstone row, by the same gate rule as `health` below. ⚠️ It was 44 until the connector resilience family was retired (ADR-0049): `health` counted 15 drilled rows (both sub-blocks plus the `monitoringWindow` tombstone) and is now ONE leaf tombstone row — the gate refuses `children` under a property that is no longer a container — and `webhooks` left the undrilled baseline for the same reason; `status` and `webhooks` stayed one row each and changed only from dead-awaiting-a-decision to dead-and-tombstoned. ⚠️ `retryConfig` IS NO LONGER IN THIS LIST: all eight of its sub-keys went `live` when #18975 made the declared policy execute at the one platform fetch site, which is the same measurement the falsification note at the end of this row records — so a reader who still finds "`retryConfig` (8)" among the dead is reading a stale copy. ⚠️ Nor is it "the two timeouts" any more: `requestTimeoutMs` is `live` (it becomes `resilientFetch`'s per-attempt deadline) and `connectionTimeoutMs` is the retired tombstone named above. ⭐ NINE rows in this ledger are `retiredKey` tombstones that keep their rows because the key stays in the walked shape (the `rls.priority` precedent) — `rateLimitConfig`, `errorMapping`, `connectionTimeoutMs`, `health`, `status`, `webhooks`, `triggers`, `syncConfig` and `fieldMappings` — but ⛔ that nine is NOT a separate addend: they ARE the top-level tombstones counted above, which is exactly the double-count that made the previous "and four `retiredKey` tombstones" tail drift. (`fieldMappings.transform` was one of them until its subtree left whole with `fieldMappings`, whose own leaf row took its place.) (`triggers.interval` was one of the eight until its array left whole with `triggers`, whose own leaf row took its place — the count held at eight by a swap, not by standing still.) (`health.circuitBreaker.monitoringWindow` was the ninth until its block left whole with `health`.) Count them by name, never by adding the tail. **A prior in-repo claim is recorded here with its DIRECTION measured rather than remembered, because this row's job is the history of how the type got here**: the conversion registry's note inside `connector-rate-limit-config-removed`'s fixture reads "`retryConfig` and the timeouts beside it are untouched by THIS conversion — a statement about its scope, not a liveness verdict. They are not live: declared, defaulted and documented, and read by nothing." ⚠️ It asserts they are NOT live, and it scopes "untouched" to that one conversion. The former tail here quoted it as asserting the OPPOSITE ("they are live") and called it false when seeded — an inversion that turned this whole passage upside down, and it is corrected rather than carried. Measured direction: the note was TRUE when this ledger was seeded (2026-09-17) and is STALE now, #18975 having made the declared policy execute at the one platform fetch site (`connectorFetchOptions` → `resilientFetch`), so `retryConfig`'s eight sub-keys are `live` on their own rows and `requestTimeoutMs` is `live` beside them; only `connectionTimeoutMs` still answers to it, as the retired tombstone. ⛔ The stale comment is not rewritten from here — it is #19729's, as a dated note beside it — and it is not a line this PR's diff touches. ⚠️ The seeding note's supporting census — "the word does not occur outside `packages/spec` at all" — is FALSE at this head and is corrected rather than carried: `git grep -n retryConfig 14fdebd766 -- . ':!packages/spec'` returns 67 **matching lines** over 15 files — `git grep -o` on the same tree and pathspec returns 77 **occurrences**, and a line is not an occurrence, which is the trap a re-measurer falls into next (26 matching lines in the materializer `packages/services/service-automation/src/plugin.ts` and its materialization test, 22 across `connector-rest` and `connector-openapi` — providers, connectors and their tests — 13 in five `.changeset` fragments, and 6 on two `content/docs` pages). ⛔ Re-read that as the standing lesson of this row: a census is a count plus the tree it was taken against, and a bare "does not occur" with no commit behind it is the shape that rots first. The timeouts half is settled on its own rows: `requestTimeoutMs` is `live`, `connectionTimeoutMs` is retired |
| analytics_cube | seeded 2026-09-17 (#18582) — the third debt, paid in the same diff as `connector`. Not a registered kind either: bound in `UNREGISTERED_KIND_SCHEMAS` by commit 2306a765c and reached through the same unregistered-kind fallback. **ONE Cube shape, THREE producers, one registry** is what decides every row: `cube-registry.ts` names them itself — authored cubes (`analyticsCubes[]` / `defineCube()`, threaded by the CLI into `AnalyticsServiceConfig.cubes`), COMPILED DATASETS (ADR-0021, where `dataset-compiler` mints a Cube), and ad-hoc query inference. Only the first is the authoring door governed here, so a key whose only reader sits on the compiled-dataset path is not live for an authored cube however busy that reader is — the #4837 producer rule on a shape with three producers. That kept `dimensions.granularities` (read only by `dataset-executor#granularityOf`, whose argument is a `CompiledDataset` an authored cube never becomes) and `measures.format` (written by the compiler, threaded to the wire from the DATASET measure instead) `dead` until **#20282**'s second stage (2026-09-29) read both on the query doors off whichever cube answers the name: `analytics-service#withDeclaredMeasureFormats` describes each measure column's `fields[].format`, and `#withDeclaredGranularityDefaults` buckets a grouped time dimension at the default `dataset-executor#declaredDefaultGranularity` reads — the one reading (a single-entry list) the dataset path's `granularityOf` now shares. The query path is genuinely live: `sql` is the FROM table AND the object whose RLS read scope is injected, `measures.type` picks the aggregate, `measures.sql`/`dimensions.sql` the column, `joins[].name` the joined table. The 3 `dead` are the `refreshKey` tombstone and the inner `name` on each of `measures`/`dimensions`, where the record KEY is the identity — RETIRED by #20300 (ADR-0049 enforce-or-remove) as `retiredKey()` tombstones on the member `strictObject`s, so those two rows STAY `dead` (the tombstone keeps the key in the walked shape) and the count does not move. It was 6 until **#20282**'s third stage (2026-09-29) published the three `description`s on discovery: `analytics-service#getMeta` copies each onto its `CubeMeta` entry, the read point the `title`/`label` rows already cite (display-shaped, the #7131 split). It was 7 until #20637 RETIRED `refreshKey` whole (ADR-0049 enforce-or-remove, maintainer letter C): the caching block's `every` and `sql` were two drilled `dead` rows — no refresh scheduler, pre-aggregation or analytics result cache exists anywhere, re-measured 2026-09-29 — and the `retiredKey()` tombstone that replaced the block is ONE leaf row, because the gate refuses `children` on a property that is no longer a container (the connector `health` precedent). **#20282** flips the tenth, the visibility flag `public`, `dead` → `live` 2026-09-27: seeded as a knob that was never wired (three internal mints wrote `false`, nothing read it), it is now read by `service-analytics`' `cube-visibility.ts#isCubePublic` — `getMeta` omits a hidden cube and `query()` / `generateSql()` refuse it — in the same change that moved its default from `false` to the Cube.dev `true`, since enforcing the old default would have hidden every authored cube. It was 12 until #18612 RETIRED `joins[].relationship` and the REQUIRED `joins[].sql` (ADR-0049 enforce-or-remove, maintainer-ruled batch #154): the ON clause is SYNTHESISED as an FK equality and the authored one was never consulted, so a declared join condition came back REPLACED under a 200. `CubeJoinSchema` is a `strictObject`, so the route was strict deletion plus a `guidance` prescription and the two rows left this ledger with the keys — not the `retiredKey()` route, which keeps the row. **The end-to-end measurement is not prejudged**: whether cube authoring is live end to end is still its own measurement — this ledger answers the per-key question only |
| queue | seeded 2026-10-26 with the type itself (#25769, ADR-0142 phase 2): registered governed, never a `PENDING_GOVERNANCE` debt. A declared ownership queue is never copied into a row (ADR-0131 D6, regime C): every consumer reads the registry item through the one reader they share, plugin-sharing's `OwnershipQueueService` (`resolveQueue`, `expandMembers`, `isMember`, `queuesOf`), and each row's producer is `registerMetadataCollections` loading the stack's `queues`. All rows `live`: `name` is the one reference the `queue` column, an assignment target, a queue approver and a sharing recipient carry, and the namespace an authored `sys_queue` row may not take; `members.type` is a one-member literal (`position`) that `expandSpec` still dispatches on beside the authored member kinds; `label` is served as the resolved queue's label; `label`/`description` are shown in the Studio metadata list's default columns (the `webhook` precedent). An organization's authored queues are `sys_queue`/`sys_queue_member` rows, governed by their object definitions, not here. |
| assignment_rule | seeded 2026-10-26 with the type itself (#25769, ADR-0142 D5): registered governed. Declared only — organization-authored rules are deferred (ADR-0142 merge question 11) — and read on every insert by the engine's `AssignmentRuleEvaluator`, after every `beforeInsert` hook, for a row whose `owner_id` and `queue` are both still empty. All rows `live`, and `entries.assignTo` is drilled (`type`, `value`) rather than inherited. `name` and `entries.name` key the round-robin cursor (`sys_assignment_cursor`, per rule, entry and organization), so a rename restarts a rotation; `object` gates evaluation to objects carrying the platform `queue` column; `entries.load` is the `least_loaded` count predicate, required with that strategy and refused otherwise. `kernel:ready` refuses a stack that declares rules or queues with no `ownership-queue` service registered, so no row is inert by a missing service. |
| template_manifest | seeded 2026-11-06 with the marketplace taxonomy, through `SPEC_ONLY_SCHEMAS` (the sixth category: a package-listing file surface — `objectstack.manifest.json`, read by `os package publish` and create-objectstack, never by a boot). The facet keys `businessFunctions` / `industries` / `maturity` are `planned`: the CLI judges and forwards them, and their consumers are the cloud catalog (objectstack-ai/cloud#3661, which drops them until it lands) and the console marketplace card. `solutionType` is `live` through the publish cross-check. `category` is the tombstone. The other `dead` rows are what entering the denominator measured: `name`, `specVersion`, `skills`, `scaffold` and the warned-and-unsent `visibility` were then retired as tombstones (ADR-0049); `publisher` / `isStarter`, which publish named in a warning and did not send but a first-party publish script did, were then retired too (maintainer ruling: a trust claim does not belong in an author-editable file). |
| ai_context | seeded 2026-11-25 with the type itself (#37140, ADR-0160 D1): registered governed, never a `PENDING_GOVERNANCE` debt. Every key is read by the one `get_record_context` executor (`@objectstack/service-record-context`), served over the MCP door on HTTP and stdio; `name`, `object`, `fields`, `related.*` and `body.field` are `live` there, and `label` is the answer's pack header. |
| form | seeded 2026-11-26 with the type itself (#37086, ADR-0159 card ②): registered governed, never a `PENDING_GOVERNANCE` debt. `name`, `object` and `label` are the item's own rows, each `live` on the effective `form` read and the anonymous doors. The body rows were seeded with view.json `form.*`'s verdicts, because the body IS `FormViewSchema`'s shape by reference and the doors serve it to the public renderer an old-shape form reached until protocol 19; each row says so and names card ③ (#37087) as the re-verification, the card that lets the console open a `form` item from an action. **ADR-0159 D7** (2026-12-01): view.json's `form.*` rows left with the container's tombstone, so these rows are the one classification of a form's keys; `columns` and `sections`, which view.json had re-cited after the seed, were brought level before its rows left. `overrides` is the planned ADR-0146 row every overridable type carries. The ADR-0010 envelope is auto-live (`null`). **#38140** (2026-12-02): `subforms` re-classified `live` → `dead` and tombstoned (ADR-0049 enforce-or-remove, maintainer ruling 7303122859: retire), so the row stays (the `rls.priority` precedent). Its `live` verdict was true of the renderers it cited and stopped being true of the KEY when #36425 took the form view out of the record create and edit surfaces: `ObjectForm`, `ModalForm` and `DrawerForm` still read a `subforms` off the schema they are handed, but what hands it over is the React `ObjectForm` block's own prop or the list the host derives from the object's field groups (`fieldGroups[].relatedList`), never a form's key, and the page a named or public form opens on never read it. A reader of the NAME is not a reader of the key: the question that found it was which caller supplies the value |
| knowledge_source | seeded 2026-11-26 with the type itself (#37304, ADR-0161 K4): registered governed, never a `PENDING_GOVERNANCE` debt. Every key that parses is read by the knowledge service (`@objectstack/service-knowledge`), whose loader registers the published items: `name` is the source's slot and index key, `label` / `description` / `aiExposed` are read by `search_knowledge`, `adapter`, `source.*` and `refresh.onRecordChange` by the build, the event sync and the reap guard. The 6 `dead` keys are ADR-0161 K6's tombstones, removed in the same PR: `id`, `source.contentFields`, `adapterConfig`, `embedding`, `vectorStore`, `refresh.cron`. |

The `dead` set across types is the enforce-or-remove worklist (ADR-0049); a `dead`
row warns its authors at compile time by its verdict alone, with no `authorWarn`
marker (see *Author warnings* above). That reaches an author only in a type the lint
walks: a governed type's warning rows are heard only once the lint visits the type,
which for a flat stack collection means registering it in the lint's
`TYPE_COLLECTIONS` (see lint-liveness-properties.ts).

**Every registered type has been governed since #4488**, which emptied
`PENDING_GOVERNANCE` of all nine debts the map opened with. The map itself stays,
because the ratchet is the point — registering a new type without a ledger fails
CI with instructions to govern it or record the debt (reason + issue number). The
paragraph that used to sit here, listing nine ungoverned types as prose, is
precisely how the gap survived for a year: prose cannot fail a build. Now the gate
compares `GOVERNED` against the denominator in both directions (an ungoverned
authorable type fails; so does a stale pending row whose debt is already paid).

⚠️ **The map went from empty to three rows and back to empty, and neither move was
a regression.** Widening the denominator from the registered kinds to the authorable
set (see the ⛔ note under *Source of truth* above) made three types visible that
had been in **neither** `GOVERNED` **nor** `PENDING_GOVERNANCE` — `connector`,
`sharing_rule` and `analytics_cube` — and therefore produced no row in any of the
gate's lists while the report read complete (#18133). Declaring them as debts with a
reason and an issue number apiece is what a ratchet is for; paying them is the
direction of travel, exactly as it was for the nine. **All three are now paid**:
`sharing_rule` (PR #18587), then `connector` and `analytics_cube` together, each with
a ledger beside this file — so `PENDING_GOVERNANCE` is empty again, this time with
nothing hidden behind the emptiness. ⛔ The map stays in the gate: it is how the next
authorable type that arrives ungoverned gets a declared debt instead of silence, and
an entry added to it is a debt with an issue number, never a way to silence the gate
on a type somebody has just registered.

# ADR-0109: The AI tool authoring model — the default third-party path needs no tool records

**Status**: **Accepted — implemented (Phase 1)** (2026-07-28; revised same day before acceptance — see Revision note) · **Amended** (2026-12-08, [#38951](https://github.com/objectstack-ai/objectstack/issues/38951) M1, ruling record `7506563293`, the maintainer's 「M1 照推荐」) — the tool record, carrying a `binding`, becomes the **recommended entry** and `ai.exposed` stays as its shorthand; Decision 1 and Decision 4 are superseded in the parts the amendment names, and each carries a pointer. The amendment is the contract for Phase 2 (#38951 M2 to M5) and implements nothing: every rule in it is enforced from the milestone that ships it. See **"Amendment (2026-12-08, #38951 M1)"** at the end.
Evidence: `packages/spec/src/system/constants/platform-tool-names.ts` (registry + `platform-tool-names.test.ts`); `packages/lint/src/validate-ai-tool-references.ts` (+ `.test.ts`, wired into `REFERENCE_INTEGRITY_RULES`); conformance in `../cloud` `service-ai`/`service-ai-studio` (`platform-tool-names-conformance.test.ts`, cloud#908). First app on the model: `../hotcrm` skills — 22 tool references, 0 findings, down from 16 references with 10 dead (hotcrm#512). Phase 2 (the optional refinement layer) remains open and is gated on a real refinement need.
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0063](./0063-two-kernel-agents-skills-are-the-extension-primitive.md) (skills + tools are the third-party extension primitive), [ADR-0064](./0064-tool-scoping-to-agent.md) (an agent's tools are its skills' tools), [ADR-0078](./0078-no-silently-inert-metadata.md) (no silently inert metadata), [ADR-0049](./0049-no-unenforced-security-properties.md) (enforce-or-remove); the 2026-12-08 amendment also builds on [ADR-0011](./0011-actions-as-ai-tools.md) (the `ai.exposed` opt-in it keeps as the shorthand, and `ai.requiresConfirmation`)
**Consumers**: `@objectstack/spec` (`system/constants/platform-tool-names.ts`, `ai/tool.zod.ts`, `stack.zod.ts`), `@objectstack/lint` (`validate-ai-tool-references`), `../cloud/service-ai` + `service-ai-studio` (registry conformance)
**Cloud record**: cloud ADR-0118, "App-package skills load on `ask`; their tools are intersected with an allow-set" ([`cloud/docs/adr/0118-app-package-skills-on-ask-tool-allow-set`](https://github.com/objectstack-ai/cloud/blob/main/docs/adr/0118-app-package-skills-on-ask-tool-allow-set.md)), separates a package skill from a platform skill (D2) and names the active package (D1); the 2026-12-08 amendment's rulings 2 and 3 are built against it, and its D2 "trailing wildcards" clause is amended in that repository.

> **Revision note.** The first draft framed third-party tools as *bindings to
> actions/flows that authors declare as tool records*. Review surfaced the
> stronger conclusion: the runtime **already materialises** a tool per
> declarative action (`action_<name>`, the family `actions_executor`
> subscribes to with `action_*`), so in the default path a third party needs
> **no tool record at all** — the binding the draft proposed already exists
> implicitly for every action. The tool record is thereby demoted from "the
> authoring artifact" to an *optional refinement layer*, and Phase 1 shrinks
> to what today's mechanisms already support.

> **Amendment note (2026-12-08).** The record's standing changes once more.
> By the maintainer's ruling on #38951 the tool record, now carrying a
> `binding`, is the **recommended entry**, and the path this ADR calls the
> default stays as its shorthand. Nothing below is deleted: the sentences the
> ruling supersedes carry a dated pointer, and the amendment at the end says
> what each one gives way to. Until #38951's M2 ships, what runs is still
> Phase 1 as written here.

---

## TL;DR

**Third parties extend AI by authoring skills — and only skills.** A skill's
`tools[]` names either a platform-registered tool (curated in
`PLATFORM_PROVIDED_TOOL_NAMES`) or a tool the runtime materialises from the
app's own declarative actions (`action_<name>`). The executable, its authz,
and its audit trail are the action/flow the app already ships for its UI —
the AI can do exactly what the application can already do, under the same
permissions, and nothing else.

`stack.tools` records are an **optional AI-presentation refinement layer**
(Phase 2): needed only when the AI-facing surface must differ from the raw
executable. They are never required, and never a place business logic lives.

*(2026-12-08: superseded in part. A record with a `binding` is the
recommended entry and the skills-only path above is its shorthand; no action
needs a record, and no logic lives on one. See the Amendment at the end, A1
and A2.)*

## Context

`stack.tools` before this ADR was the ADR-0078 prohibited state: a
declaration with no executable half and no reader. `ToolSchema` carries no
handler binding; the metadata `tool` type is written once at boot (Studio
visibility mirror) and read by nothing; `'tools'` was missing from
`composeStacks`' concat list; the executable tool set lives exclusively in
the runtime-registered in-process `ToolRegistry`. Meanwhile ADR-0063 §2
promised "skills **and tools**" as the third-party primitive — only the
skills half was real. On the HotCRM corpus, 16/16 `skill.tools` references
missed `stack.tools` while 6 of them resolved against the runtime registry
lint could not see: no reference rule could be correct in either direction
(#3820 D0/D2).

## Decision

1. **The default path is skills-only.** A third party gives the AI a new
   capability by (a) declaring the executable as a normal action/flow — which
   the app needs for its UI anyway — and (b) authoring a skill whose
   `tools[]` names the materialised `action_<name>` tool or a platform tool.
   Zero tool records; permissions and audit are inherited from the executable
   by construction. This is also one less namespace an AI author can
   hallucinate into.

   *(2026-12-08: superseded in part by the Amendment at the end. This path
   is no longer "the default": it is the shorthand, and the recommended entry
   is a tool record bound to the executable (A1). In (b), a package skill
   names its tools one by one, never by wildcard (A2).)*

2. **Platform tool names are facts, not guesses.**
   `PLATFORM_PROVIDED_TOOL_NAMES` in `@objectstack/spec`
   (`system/constants/platform-tool-names.ts`, the
   `PLATFORM_PROVIDED_OBJECT_NAMES` precedent) curates every statically-named
   tool the cloud AI runtime registers, grouped by owning package;
   `PLATFORM_TOOL_FAMILY_PREFIXES` names the dynamically-materialised
   families (today exactly `action_`). The owning cloud packages carry
   conformance tests — the same split as `CLOUD_PROVIDED_OBJECT_NAMES`,
   whose conformance half also lives outside this repo.

3. **`skill.tools[]` reference integrity is decidable and linted** —
   `validate-ai-tool-references` in `@objectstack/lint`, a member of
   `REFERENCE_INTEGRITY_RULES`. Resolution universe: `stack.tools` names ∪
   the platform registry ∪ the materialised `action_<name>` family (from
   `stack.actions` and every object's `actions`), wildcard-aware. Severity
   **warning** first (ADR-0078 ratchet): a runtime plugin outside the
   registry remains statically invisible, and the runtime deliberately
   tolerates unresolved names. On the HotCRM corpus the rule yields exactly
   the 10 fictional references and 0 false positives.

   *(2026-12-08: amended by A2 of the Amendment at the end. A wildcard entry
   in a package skill is refused, not resolved; "wildcard-aware" stands for
   platform skills. The warning-first ratchet for a name that resolves to
   nothing is untouched.)*

4. **Tool records become the optional refinement layer (Phase 2).** A tool
   record earns its place only when the AI-facing surface must differ from
   the raw executable: LLM-directed description, parameter narrowing (expose
   3 of 20 params, tighten enums), exposing a *flow* (no materialised family
   yet), a stable AI-facing name decoupled from the action's, or execution
   policy (a confirm-before-run flag — note `requiresConfirmation` was
   *removed* in #3715/#3876 as unenforced per ADR-0049; it returns only
   together with its enforcement, as part of this layer). When Phase 2
   lands, a third-party tool record MUST carry a `binding`
   (`{ type: 'action' | 'flow', name }`) to the executable it refines —
   handlers never live on the tool. Until Phase 2 lands, third-party tool
   records remain inert-and-documented (the `stack.tools` doc says so), and
   the refinement needs above are the acceptance trigger.

   *(2026-12-08: superseded in part by the Amendment at the end. The record
   is the recommended entry, not an optional layer (A1). The `binding` shape
   gains `input` and a `connector` type ("The `binding` shape"). The trigger
   "a real refinement need" is replaced: the maintainer started Phase 2 as
   #38951, and the binding requirement has a date (A4, A6). What stands:
   handlers never live on the tool, and `requiresConfirmation` returns only
   with its enforcement.)*

5. **The inert-surface holes close.** `'tools'` joins `composeStacks`'
   concat list (this revision — a declared record must at least survive
   composition). Phase 2 adds provenance to the boot-time metadata mirror so
   a stack-declared record cannot shadow a platform tool's entry (today
   `if (exists) skip` lets it), and revisits the `tool` metadata-type flags
   (`allowRuntimeCreate`/`allowOrgOverride`) which currently advertise an
   authoring surface with no reader.

   *(2026-12-08: A4 of the Amendment at the end gives the mirror a deadline.
   Its records bind nothing, so the change that makes `binding` required
   either exempts them by provenance or changes the mirror.)*

## Rejected alternatives

- **Tools as first-class executables** (a `handler` on ToolSchema):
  re-invents actions/flows inside the AI layer, splits authz/audit across two
  systems, and turns every tool into a second place to define business logic.
  The platform's ontology is already executable; the AI layer needs a *view*
  of it, not a rival.
- **A required tool record per exposed action** (the first draft's implicit
  shape): the materialised `action_<name>` family already provides the
  binding implicitly, so a mandatory record would add a second authoring
  step, a second namespace to keep consistent, and a second surface for AI
  authors to hallucinate into — for zero added capability.

## Consequences

- "Third-party AI extension = write a skill" becomes the whole story — one
  concept to document, teach, and generate. ADR-0063 §2's "skills and tools"
  reads as: skills are the primitive, tools are its optional refinement.
  *(2026-12-08: superseded in part. From #38951's M2 the story taught first
  is a skill that names tool records; "write a skill" alone is the
  shorthand. See the Amendment at the end, A1.)*
- AI capability ≡ application capability: same executables, same
  permissions, same audit. There is no second security system to review and
  no way for the AI to do what the app cannot.
- A hallucinated tool name fails lint at draft time (advisory now, gating
  after the ratchet) instead of shipping as a copilot that claims abilities
  it does not have — the HotCRM failure, 10 fictional tools across 6 skills.
- Cost honestly stated: the registry is a curated list that can go stale;
  the conformance tests in the owning packages are the mechanism that keeps
  it true, and they live in a different repository than the list.

## Follow-up

- [x] `PLATFORM_PROVIDED_TOOL_NAMES` + `PLATFORM_TOOL_FAMILY_PREFIXES` + invariant tests (spec — this change).
- [x] `validate-ai-tool-references`, advisory, in `REFERENCE_INTEGRITY_RULES` (lint — this change).
- [x] `'tools'` into `composeStacks`' concat list (spec — this change).
- [x] Registry conformance tests in `../cloud` `service-ai` / `service-ai-studio` (cloud#908; feature-detected, activates when the `.objectstack-sha` pin advances past Phase 1).
- [x] The lint rule resolves `action_<name>` only for actions that ACTUALLY materialise — `ai.exposed` + `ai.description` + a headless type (ADR-0011). Resolving against every declared action blessed references the agent could never call; caught while porting HotCRM, where 3 of 5 referenced actions are `type:'modal'` (UI-only).
- [x] First app ported: `../hotcrm` (hotcrm#512) — 10 fictional tools removed, the two withdrawn agents deleted, state changes routed through `action_<name>`.
- [ ] **Phase 2 (on acceptance + a real refinement need):** `binding` on `ToolSchema`; flow exposure; boot-mirror provenance guard; revisit `tool` metadata-type flags; ratchet the lint rule to error per ADR-0078 once the registry has soaked a release. *(2026-12-08: the gate "a real refinement need" is replaced. Phase 2 is #38951; its milestones schedule `binding`, flow exposure and the mirror guard, and the Amendment below says where each rule is enforced. The two other items, the metadata-type flags and the ratchet to error, are not rescheduled by it.)*

---

## Amendment (2026-12-08, #38951 M1): the tool record with a `binding` is the recommended entry — the contract for Phase 2

**Ruling.** objectstack-ai/objectstack#38951, ruling record `7506563293` (2026-12-08T05:01Z). The
maintainer's words, said in the project thread and recorded on the card because that session is not
on GitHub: 「M1 照推荐」 (M1: as recommended), answering a brief of six items that put its recommended
option first on each. The record writes the six rulings out, with the points ruled in the same
stroke, and each is quoted below exactly as it stands there. The sentences around a quotation are
this amendment's reading and placement; they are not part of the ruling, and where the two can be
read apart the quotation governs.

**What this amendment is.** The contract Phase 2 is built to, decided once, so that the cards of
#38951's milestones M2 to M5 build to it instead of each reopening it. It changes no schema, no lint
rule and no runtime. On `main` (objectstack-ai/objectstack at `45d1ec45`)
`packages/spec/src/ai/tool.zod.ts#ToolSchema` has no `binding`, and an authored tool record still
becomes no runtime tool. Each rule below is enforced from the milestone that ships it (ADR-0049),
and until M2's runtime ships the published docs and the `objectstack-ai` skill keep teaching Phase 1
(ruling 1).

**Terms.** A *tool record* is a `tool` metadata record: an entry of `stack.tools`, a `*.tool.ts`
file. The *shorthand* is an action's own `ai.exposed` opt-in (ADR-0011), from which the runtime
materialises one tool per action, named by `packages/spec/src/ai/action-tool-name.ts#actionToolName`:
`action_<object>__<action>`, or `action_<action>` for a top-level action. A *package skill* and a
*platform skill* are the two kinds cloud ADR-0118 D2 tells apart by the record's origin and never by
its name: a skill that a package ships or that is authored in an environment into an app, against a
definition the cloud runtime ships in its own code.

### What it supersedes

Nothing in the record above is deleted. Each row's text carries a dated pointer to this section.

| Where | The text as written | After this amendment |
|:---|:---|:---|
| Title, TL;DR | "the default third-party path needs no tool records"; "Third parties extend AI by authoring skills — and only skills." | True of the shorthand only. The recommended path is a skill that names tool records (A1). The title is left as it is: it names the path Phase 1 shipped. |
| TL;DR | "`stack.tools` records are an **optional AI-presentation refinement layer** … They are never required, and never a place business logic lives." | "Optional refinement layer" gives way to "recommended entry" (A1). "Never required" stands: the shorthand stays, so no action needs a record. "Never a place business logic lives" stands unchanged. |
| Decision 1 | "**The default path is skills-only.** … Zero tool records" | Superseded as the default; kept as the shorthand (A1). Its step (b), a skill naming "the materialised `action_<name>` tool or a platform tool", is narrowed for a package skill: one by one, never by wildcard (A2). |
| Decision 3 | "wildcard-aware" | Superseded for a package skill, where a wildcard entry is refused (A2). Stands for a platform skill. The resolution universe and the warning-first severity for an unresolved name stand. |
| Decision 4 | "Tool records become the optional refinement layer (Phase 2)"; "a `binding` (`{ type: 'action' \| 'flow', name }`)"; "the refinement needs above are the acceptance trigger" | The record is the recommended entry (A1). The shape gains `input` and a `connector` type ("The `binding` shape"). The trigger is replaced: the maintainer started Phase 2 on 2026-12-01 (「专题卡启动 p2」, recorded on #38951), and "MUST carry a `binding`" has a date (A4, A6). |
| Decision 5 | "Phase 2 adds provenance to the boot-time metadata mirror" | Stands, and gets a deadline: the change that makes `binding` required (A4). |
| Rejected alternatives | "Tools as first-class executables"; "A required tool record per exposed action" | Both stand. A binding is not a handler, and the shorthand means no exposed action needs a record. |
| Consequences | "tools are its optional refinement" | Superseded in part, as the TL;DR row. |
| Follow-up | "**Phase 2 (on acceptance + a real refinement need)**" | The gate is replaced by #38951's milestones ("Who enforces what, by milestone"). |

### The decisions

A1 to A6 are the record's rulings 1 to 6, in its order. A7 is the sentence the same record orders
for availability.

**A1. The tool record is the recommended entry; `ai.exposed` stays as the shorthand.**

> 1. **Tool record is the recommended entry; `ai.exposed` stays as shorthand.** Ruled in the same stroke: the record is the AI opt-in for its target; a record bound to an action replaces that action's shorthand tool; the binding target must be in the record's own package (no record can reach a platform action). The docs and the objectstack-ai skill flip with M2's runtime, not before.

- **Recommended, not required.** From M2 the path taught first is: declare the executable (an
  action or a flow, and from M3 a connector action), write a tool record bound to it, and name that
  record in a skill. The shorthand stays whole: an action that declares `ai.exposed` and
  `ai.description` and has a headless type still becomes a tool with no record.
- **The record is the opt-in.** A bound record is its author's declaration that the target may be
  run for an AI caller, so the target needs no `ai.exposed` of its own. That opt-in is asked in this
  repository: the action door asks it under its `ai` posture
  (`packages/runtime/src/action-dispatch.ts#dispatchAction`), through one reader that answers from
  `ai.exposed` alone (`packages/runtime/src/action-execution.ts#actionIsAiExposed`), and the cloud
  runtime's action tools run through that door (read at cloud `4b7f441`). The clause therefore has
  a framework half beside the cloud one, and M2 ships both halves with `binding`: a record that
  parses while its target is still refused for want of `ai.exposed` would be the inert declaration
  this ADR was written to end (ADR-0078).
- **One tool per bound action.** Where a record binds an action that also declares `ai.exposed`, a
  turn is offered the record's tool in place of that action's `action_<object>__<action>` tool,
  never beside it.
- **Own package only.** A binding names a target the record's own package declares. No package
  exposes another package's executable, and no record reaches a platform action. Reach across
  packages is M5's and is not decided here.
- **Docs follow the runtime.** `content/docs/**`, the `objectstack-ai` skill and the schema's own
  describe text keep saying what is true on `main`, that an authored record does not run, until M2's
  runtime ships.

**A2. A package skill names its tools one by one.**

> 2. **No wildcard in app (package) skills, refused at once** with a prescription; platform skills keep it. "One by one" means the qualified `action_<object>__<action>` spelling or a tool record's name. hotcrm's 9 old-spelling claims are ported in M2's hotcrm card. Cloud ADR-0118 D2's "trailing wildcards" clause is amended in cloud.

- **What is refused.** A `tools[]` entry that ends in a wildcard (`action_*`, or any other prefix)
  in a package skill. It is a refusal that names what to write instead, not the advisory warning
  Decision 3 starts an unresolved name at.
- **Where.** At authoring, by `@objectstack/lint` in this repository, as its own card, landing now
  (A6). At load, by the cloud runtime's package-skill loader, on the cloud card filed with the
  ruling.
- **The qualified spelling** is `actionToolName`'s answer. A top-level action has no object, so its
  one-by-one name is `action_<action>`.
- **The legacy spelling.** `action_<action>` written for an object-bound action names every action
  of that name, whatever object declares it, so it is not a one-by-one claim. The ruling has
  hotcrm's claims in that spelling ported by M2's hotcrm card; what it refuses at once is the
  wildcard (see "Not decided by this amendment").
- **An exact platform tool name** in a package skill is not a wildcard and is not touched: the
  ruling amends one clause of cloud ADR-0118 D2, and what such a name yields on `ask` stays that
  record's intersection.

**A3. Action tools are offered by package.**

> 3. **Action tools scoped to the active app's package plus its declared dependencies.** Ruled in the same stroke: platform packages' actions are always in scope (keeps the cloud#5402 ruling, comment 7494285488); an app's `.custom` pair counts as the app (ADR-0118 D1); the scope binds at the offer and at dispatch; a turn with no active app keeps today's offer (seat's reading of "not decided otherwise"; corrected if the ADR amendment review says otherwise). Cross-app reach on demand stays M5.

- **A citation to read with care.** "ADR-0118 D1" in the ruling's words, like "Cloud ADR-0118 D2" in
  ruling 2, is cloud ADR-0118. This registry's ADR-0118 is an unrelated record.
- **Before.** An `ask` turn inside one app is offered the action tools of every app in the
  environment: the platform skill's `action_*` claim is matched against the whole registry with no
  package test (the reading on #38954, taken in the cloud runtime).
- **In scope for a turn.** The actions declared by the active app's package (the active package of
  cloud ADR-0118 D1); by the packages its manifest declares as dependencies
  (`manifest.dependencies`); by its `<app id>.custom` pair (ADR-0146); and by platform packages,
  always.
- **It binds twice,** at the two points cloud ADR-0118 D2 binds its allow-set: the offer lists only
  the action tools in scope, and a call that names one outside it is refused at dispatch and not
  executed.
- **One reading for the review to confirm.** "A turn with no active app keeps today's offer" is the
  seat's reading of a point the ruling left open, and the ruling says so. Merging this amendment
  adopts it; a different answer in review replaces this bullet.
- **Where.** The cloud `ask` runtime, on the cloud card filed with the ruling. Nothing in this
  repository offers `action_*` tools: the MCP door reaches actions through `list_actions` and
  `run_action`, which this ruling does not narrow.

**A4. A tool record without `binding` is refused.**

> 4. **A tool record without `binding` is refused at once** (no warn release). Carry into the schema card: the boot-time platform-tool mirror is exempt by provenance or changed; a bindingless record is upgrade residue with the prescription "delete it or add `binding`".

- **Where and when.** At parse, in `@objectstack/spec`, in the same change that adds `binding`
  (A6). No release carries `binding` as an optional key.
- **The mirror.** At boot the cloud runtime writes one `tool` record for each platform tool it
  registers, so Studio can list them (Decision 5; read in cloud `service-ai-studio`'s plugin at
  cloud `4b7f441`). Those records bind nothing. The schema card either exempts them by provenance,
  which is also the guard Decision 5 asked for against a stack-declared record shadowing a platform
  tool's entry, or changes the mirror. It does not leave them to fail the parse.
- **Upgrade residue.** A bindingless record in a package's source or stored in an environment is
  refused with the ruled prescription, "delete it or add `binding`". The schema card's changeset
  states the ADR-0087 disposition of that break.

**A5. No per-package cap.**

> 5. **No per-package cap** on shorthand actions; the offer per turn is bounded by item 3 and M5. One line in the amendment; no card.

No count of shorthand actions in a package is capped or linted: what is bounded is a turn's offer,
by A3 now and by M5 later.

**A6. Both narrowing rules ride protocol 19.**

> 6. **Both narrowing rules (2 and 4) ride protocol 19.** The wildcard refusal lands now as its own card; the binding requirement lands in the same PR as `binding`, scheduled first in M2. If 19 goes GA first, the binding requirement waits for 20 and `binding` does not ship optional in between.

Protocol 19 is in pre-release as this is written. `binding` and the refusal of a bindingless record
are one change: if 19 reaches general availability before that change lands, the whole of it waits
for 20, and no release in between carries an optional `binding`.

**A7. Availability has one reading.** Whether a deployment can run an action at all is answered in
one place, `packages/spec/src/kernel/action-availability.ts#resolveActionAvailability` (landed for
#40235, PR #40257), which every AI door reads and which M4's unified list reads for its availability
column, so that no door and no list keeps a second copy of that answer.

### The `binding` shape

One key on `ToolSchema`, in two forms: `{ type: 'action' | 'flow', name, input? }` and
`{ type: 'connector', connector, action, input? }`.

| `binding.type` | Other keys | The target | Ships in |
|:---|:---|:---|:---|
| `'action'` | `name`, `input?` | an action the record's own package declares | M2 |
| `'flow'` | `name`, `input?` | a flow the record's own package declares | M2 |
| `'connector'` | `connector`, `action`, `input?` | one action of a connector the record's own package declares | M3 |

- **A binding points; it does not run.** The executable, its authorization and its audit stay on
  the target. This is the first draft's binding, which Decision 4 already required for Phase 2, and
  it is not the handler this ADR rejects.
- **The own-package rule** is ruling 1's, written for "the binding target", and so covers all three
  rows.
- **`input`** is optional. Its keys are inputs of the target, and each value says where that input
  comes from. A value is exactly one of three things:
  1. a constant, fixed by the author;
  2. `{ param: '<name>' }`, the value the model supplied for the record's own parameter of that
     name;
  3. the current user, meaning the caller the turn runs as (ADR-0068's `current_user`).
- **Nothing conditional.** `input` holds no expression, template or condition. A mapping that needs
  one binds a flow, and the flow does it.
- **A `rest` connector** exposes one generic action, `request`. A record bound to it fixes `method`
  and `path` in the binding, so the model never receives a free-form request capability.

The key names above are the contract. Their Zod spelling, and the points listed under "Not decided
by this amendment", belong to the schema card of the milestone that ships each row.

### Policy fields, and the day each is enforced

ADR-0049 decides the order: a policy key joins `ToolSchema` in the same change as the code that
enforces it, and not before. Until that change the key is absent and the strict parse refuses it.
`requiresConfirmation` and `permissions` are refused that way on `main` today, each with a
prescription that says why it was removed.

| Key | What it declares | Enforced from |
|:---|:---|:---|
| `effect: 'read' \| 'write'` | whether a call can change anything | M2 |
| `requiresConfirmation` | a person confirms before the call runs | M2 |
| `requiredPermissions` | the permission points the caller must hold | M3 |
| `maxCallsPerTurn` | a ceiling on calls to this tool within one turn | M4 |

- **`effect`** arrives with `binding`. M2's confirmation of flow-bound write tools reads it. M3
  admits connector bindings read-only first, and connector-backed write tools only behind
  confirmation, once `effect` is derived for MCP and OpenAPI connector actions (a connector action
  already carries an optional `effect` of its own:
  `packages/spec/src/integration/connector.zod.ts#ConnectorActionEffectSchema`).
- **`requiresConfirmation`** returns to the tool record with its enforcement, as Decision 4 said it
  would. A record bound to an action inherits the action's own `ai.requiresConfirmation`. That
  inheritance is enforced where the action runs: the action door asks the action's own flag on
  every call under its `ai` posture, whatever a record says. A flow-bound write tool is confirmed on
  the confirmation seams that exist (#33689; their merge is #33806), not on a new queue, and the run
  is the asker's.
- **`requiredPermissions`** is M3's because M3 cannot ship safely without it: a tool that reads
  another in-house system with a system credential carries a permission point on the platform's
  side. `tool.permissions` was removed in 17.0.0 for promising a gate that nothing enforced; this
  key ships only with the gate.
- **`maxCallsPerTurn`** is M4's, beside the single cap on tool result size and the audit queries by
  tool.

### Who enforces what, by milestone

#38951's body holds the milestone table and is the authority on cards, their order and their lanes.
This table records one thing only: where each rule of this contract is enforced. The split follows
from where the code lives. The in-product `ask` runtime, which registers, offers and dispatches
tools, is the cloud repository's (cloud ADR-0025; the banners on ADR-0063 and ADR-0064). The schema,
the authoring lint, the action door and the connector dispatch are this repository's.

| When | Rule of this contract | Enforced by |
|:---|:---|:---|
| Now, as its own card (A6) | A2 at authoring: a wildcard entry in a package skill is refused | `@objectstack/lint` (this repository) |
| M2's row "App skills name tools one by one; wildcard expansion scoped by package"; its cloud cards were filed with the ruling | A2 at load, and A3: action tools are offered by package | the package-skill loader, and the `ask` runtime at the offer and at dispatch (cloud) |
| M2 | `binding` of type `action` and `flow`, `effect`, `requiresConfirmation`; A4's refusal in the same change | `@objectstack/spec`, at parse (this repository) |
| M2 | A1: a bound record registers as a tool whose handler forwards by binding type; the record replaces its action's shorthand tool | the `ask` runtime registers and dispatches (cloud); the action door admits the call, reading the opt-in, `ai.requiresConfirmation` and A7 (`@objectstack/runtime`, this repository) |
| M2 | A1: the binding target exists and is in the record's package; reserved names; the `input` rules; every required input has a source | `@objectstack/lint` (this repository) |
| M2 | confirmation of a flow-bound write tool | the `ask` runtime, on the existing confirmation seams (cloud) |
| M2 | the docs, the `objectstack-ai` skill and the QA checklist teach the record; HotCRM is the first app and ports its legacy-spelling claims (A2) | this repository's `content/docs/**` and `skills/**`; hotcrm |
| M3 | one connector-action invocation entry, shared by the `connector_action` flow node and the tool layer, so authorization, input judging and effect metrics stay in one place | `@objectstack/service-automation` (this repository) |
| M3 | the `connector` binding, read-only first; `requiredPermissions`; derived `effect`, then write tools behind confirmation; per-user outside credentials last | as #38951's M3 rows place them |
| M4 | the unified tool list, reading A7 for availability; `maxCallsPerTurn`; one cap on tool result size; audit by tool | as #38951's M4 rows place them |
| M5 | lazy loading when tools are many; cross-package tool sharing; tool records served to outside agents over MCP; a knowledge source as a binding type | named in #38951, not part of this contract |

### What is unchanged

- **What runs today.** Phase 1 as this ADR shipped it. No tool record runs, no key is added and no
  refusal starts by this amendment's merge.
- **Decision 2.** Platform tool names are facts; the registry and its conformance tests stand.
- **Decision 3,** apart from A2: the resolution universe, and the warning-first severity for a name
  that resolves to nothing.
- **Both rejected alternatives.** No handler on a tool, and no record required per exposed action.
- **"AI capability ≡ application capability"** (Consequences) for an action or flow binding: the
  tool runs its target through the target's own door, as the caller, under the target's own
  permissions and audit. A connector binding is the case this amendment adds: in its first form it
  reaches an outside system on one shared credential and not as the caller, which is why
  `requiredPermissions` sits in M3.

### Not decided by this amendment

Named here so that a milestone card does not read silence as a decision. Each is answered by a
ruling or by the contract-tier card that ships the row it belongs to.

1. **How a binding names an object-bound action.** An action is addressed by its object and its
   name (ADR-0110 D1; `actionToolName` qualifies by object), and the ruled shape carries one `name`.
2. **The `.custom` pair as a record's package.** Ruling 1 says "the record's own package"; ruling 3
   counts the pair as the app, and says so of the offer scope. Whether a record in
   `<app id>.custom` may bind a target the base app declares is open.
3. **The spelling of the current-user value** in `input`.
4. **When the legacy `action_<action>` spelling of an object-bound action stops resolving** in a
   package skill. The ruling ports hotcrm's claims in M2 and names no refusal for the spelling.
5. **A claim on a replaced shorthand name.** What a skill's `action_<object>__<action>` entry
   answers, at authoring and at load, once a record has replaced that tool.
6. **The MCP door.** Whether a record's opt-in opens its target to `list_actions` and `run_action`,
   and whether an action whose shorthand tool a record replaced is still listed there under its own
   name. That door asks the same reader as the action door (A1), so M2's runtime card states the
   answer before the reader changes. Serving tool records over MCP is M5's.
7. **What a flow-bound tool returns.** A flow's output variables reach a tool result whole, inside
   the run envelope, and no return contract is declared (the reading on #38955). M2's flow binding
   defines one.
8. **A record's own `requiresConfirmation` on an action binding.** The action's flag is inherited
   and cannot be lowered. Whether a record may raise it for an action that declares none is the
   schema card's.
9. **How a fixed `path` of a `rest` binding carries a value** in one of its segments, if it may at
   all.
10. **M5 as a whole.**

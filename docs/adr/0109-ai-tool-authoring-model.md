# ADR-0109: The AI tool authoring model — the default third-party path needs no tool records

**Status**: **Accepted — implemented (Phase 1)** (2026-07-28; revised same day before acceptance — see Revision note) · **Amended** (2026-12-08, [#38951](https://github.com/objectstack-ai/objectstack/issues/38951) M1, two ruling records of that day: `7506563293`, the maintainer's 「M1 照推荐」, and `7518395239`, 「其他我都同意，没问题就执行」 on the five points the first left open) — the tool record, carrying a `binding`, becomes the **recommended entry** and `ai.exposed` stays as its shorthand; a record in an app's `.custom` pair may bind the base app's actions and flows, under the guards the amendment lists; Decision 1 and Decision 4 are superseded, and Decision 3 amended, in the parts the amendment names, and each carries a pointer. The amendment is the contract for Phase 2 (#38951 M2 to M5) and implements nothing: every rule in it is enforced from the card that ships it. Where it goes beyond what the two records rule (the `binding` shape, the policy keys, the seat's guards on a pair's record and each rule marked *Amendment's own*) the text is #38951's proposal or the seat's, and the maintainer's merge is what decides it. See **"Amendment (2026-12-08, #38951 M1)"** at the end.
Evidence: `packages/spec/src/system/constants/platform-tool-names.ts` (registry + `platform-tool-names.test.ts`); `packages/lint/src/validate-ai-tool-references.ts` (+ `.test.ts`, wired into `REFERENCE_INTEGRITY_RULES`); conformance in `../cloud` `service-ai`/`service-ai-studio` (`platform-tool-names-conformance.test.ts`, cloud#908). First app on the model: `../hotcrm` skills — 22 tool references, 0 findings, down from 16 references with 10 dead (hotcrm#512). Phase 2 (the optional refinement layer) remains open and is gated on a real refinement need. *(2026-12-08: superseded. Phase 2 is #38951, started by the maintainer, and the record is the recommended entry. See the Amendment at the end.)*
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0063](./0063-two-kernel-agents-skills-are-the-extension-primitive.md) (skills + tools are the third-party extension primitive), [ADR-0064](./0064-tool-scoping-to-agent.md) (an agent's tools are its skills' tools), [ADR-0078](./0078-no-silently-inert-metadata.md) (no silently inert metadata), [ADR-0049](./0049-no-unenforced-security-properties.md) (enforce-or-remove); the 2026-12-08 amendment also builds on [ADR-0011](./0011-actions-as-ai-tools.md) (the `ai.exposed` opt-in it keeps as the shorthand, and `ai.requiresConfirmation`) and on [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md) (an app's `<app id>.custom` pair, D3, whose records may bind the base app's targets)
**Consumers**: `@objectstack/spec` (`system/constants/platform-tool-names.ts`, `ai/tool.zod.ts`, `stack.zod.ts`), `@objectstack/lint` (`validate-ai-tool-references`), `../cloud/service-ai` + `service-ai-studio` (registry conformance)
**Cloud record**: cloud ADR-0118, "App-package skills load on `ask`; their tools are intersected with an allow-set" ([`cloud/docs/adr/0118-app-package-skills-on-ask-tool-allow-set`](https://github.com/objectstack-ai/cloud/blob/main/docs/adr/0118-app-package-skills-on-ask-tool-allow-set.md)), separates a package skill from a platform skill (D2) and names the active package (D1); the 2026-12-08 amendment's rulings 2 and 3 are built against it. Its D2 is amended in that repository: by two cards that are open as this is written, objectstack-ai/cloud#5595 (the "trailing wildcards" clause, for a package skill) and objectstack-ai/cloud#5594 (which action tools a turn is offered), and by a third amendment the M2 cloud registration needs, for which neither ruling record names a card, on how a tool record's tool enters a package skill's allow-set (see "Not decided by this amendment", point 15).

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
> By the maintainer's rulings on #38951 the tool record, now carrying a
> `binding`, is the **recommended entry**, and the path this ADR calls the
> default stays as its shorthand. Nothing below is deleted: the sentences the
> rulings supersede carry a dated pointer, and the amendment at the end says
> what each one gives way to. Until #38951's M2 ships, what runs is still
> Phase 1 as written here, less one thing that has landed on its own card: a
> wildcard entry in a package skill is refused at authoring (A2).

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
   names its tools one by one, never by wildcard (A2), and an object-bound
   action's tool by its qualified name (A11).)*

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

   *(2026-12-08: amended by A2 and A11 of the Amendment at the end. A
   wildcard entry in a package skill is refused, not resolved; "wildcard-aware"
   stands for platform skills. The legacy `action_<action>` spelling of an
   object-bound action leaves the resolution universe of a package skill in
   the stroke that ports hotcrm's claims (A11). The warning-first ratchet for
   a name that resolves to nothing is untouched.)*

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
   gains `input` and a `connector` type, and an `action` binding names its
   object (A8, "The `binding` shape"). The trigger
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

**Rulings.** Two records on objectstack-ai/objectstack#38951, both of 2026-12-08. Each writes down
the maintainer's words, said in the project thread and recorded on the card because that session is
not on GitHub.

- Ruling record [`7506563293`](https://github.com/objectstack-ai/objectstack/issues/38951#issuecomment-7506563293)
  (05:01Z): 「M1 照推荐」 (M1: as recommended), answering a brief of six items that put its
  recommended option first on each. The record writes the six rulings out, with the points ruled in
  the same stroke.
- Ruling record [`7518395239`](https://github.com/objectstack-ai/objectstack/issues/38951#issuecomment-7518395239)
  (13:25Z), on the five points an earlier draft of this amendment listed as not decided:
  「其他我都同意，没问题就执行」 (I agree with all the rest; carry it out if nothing is wrong), said
  at 13:19Z, after 「但这是基本的业务需求吧」 (but this is a basic business need) at 13:14Z on the
  second of the five. The record writes the five rulings out.

Each ruling is quoted below exactly as it stands in its record. The sentences around a quotation are
this amendment's reading and placement; they are not part of the ruling, and where the two can be
read apart the quotation governs.

**Three kinds of text.** A block quotation is a ruling record's own text: the ruling, and in A9 the
seat's guards that the record carries with it, which that passage tells apart. A sentence that says
what a quotation means, or where it lands in the code, is this amendment's reading of it. The third
kind is in neither record: a rule this amendment adds so that the cards of M2 to M5 build to one
answer instead of each picking its own. Such a rule is marked *Amendment's own* where it stands,
and two sections are of that kind throughout, "The `binding` shape" and "Policy fields", apart
from what a ruling quoted above them fixes. A rule of the third kind is #38951's proposal or the
seat's. It is not the maintainer's ruling: what makes it contract is his merge of this amendment,
and the points that are his alone to answer are listed first under "Not decided by this
amendment".

**What this amendment is.** The contract Phase 2 is built to, decided once, so that the cards of
#38951's milestones M2 to M5 build to it instead of each reopening it. It changes no schema, no lint
rule and no runtime. On `main` (objectstack-ai/objectstack at `db0748f9`)
`packages/spec/src/ai/tool.zod.ts#ToolSchema` has no `binding`, and an authored tool record still
becomes no runtime tool. Each rule below is enforced from the card that ships it (ADR-0049). One has
landed, on its own card: A2's refusal at authoring. The rest ship with #38951's milestones, and
until M2's runtime ships the published docs and the `objectstack-ai` skill keep teaching Phase 1
(ruling 1).

**Terms.** A *tool record* is a `tool` metadata record: an entry of `stack.tools`, a `*.tool.ts`
file. The *shorthand* is an action's own `ai.exposed` opt-in (ADR-0011), from which the runtime
materialises one tool per action, named by `packages/spec/src/ai/action-tool-name.ts#actionToolName`:
`action_<object>__<action>`, or `action_<action>` for a top-level action. A *package skill* and a
*platform skill* are the two kinds cloud ADR-0118 D2 tells apart by the record's origin and never by
its name: a skill that a package ships or that is authored in an environment into an app, against a
definition the cloud runtime ships in its own code. An app's *pair* is its `<app id>.custom` package
(ADR-0146 D3), which holds what an environment customizes of that app; the app is the pair's *base
app*, and the second record also calls it the vendor's. The *tool-record door* is the framework
entry A10 orders.

### What it supersedes

Nothing in the record above is deleted. Each superseded passage carries a dated pointer to this
section.

| Where | The text as written | After this amendment |
|:---|:---|:---|
| Title, TL;DR | "the default third-party path needs no tool records"; "Third parties extend AI by authoring skills — and only skills." | True of the shorthand only. The recommended path is a skill that names tool records (A1). The title is left as it is: it names the path Phase 1 shipped. |
| TL;DR | "`stack.tools` records are an **optional AI-presentation refinement layer** … They are never required, and never a place business logic lives." | "Optional refinement layer" gives way to "recommended entry" (A1). "Never required" stands: the shorthand stays, so no action needs a record. "Never a place business logic lives" stands unchanged. |
| Evidence line | "Phase 2 (the optional refinement layer) remains open and is gated on a real refinement need." | Superseded, as the Decision 4 and Follow-up rows are: the record is the recommended entry, and Phase 2 is #38951. |
| Decision 1 | "**The default path is skills-only.** … Zero tool records" | Superseded as the default; kept as the shorthand (A1). Its step (b), a skill naming "the materialised `action_<name>` tool or a platform tool", is narrowed for a package skill: one by one, never by wildcard (A2), and an object-bound action's tool by its qualified name, from the stroke that ports hotcrm's claims (A11). |
| Decision 3 | "wildcard-aware"; "the materialised `action_<name>` family" | Amended for a package skill, where a wildcard entry is refused (A2). "Wildcard-aware" stands for a platform skill. From the stroke that ports hotcrm's claims, the family is resolved for a package skill by the qualified name only (A11). The rest of the resolution universe and the warning-first severity for an unresolved name stand. |
| Decision 4 | "Tool records become the optional refinement layer (Phase 2)"; "a `binding` (`{ type: 'action' \| 'flow', name }`)"; "the refinement needs above are the acceptance trigger" | The record is the recommended entry (A1). The shape gains `input` and a `connector` type, and an `action` binding names its object (A8, "The `binding` shape"). Of these the `action` binding's `objectName` and `name` are ruled; `input`, the `connector` form and the policy keys are #38951's proposed shape, which the maintainer's merge of this amendment decides. The trigger is replaced: the maintainer started the topic card that carries Phase 2, #38951, on 2026-12-01 (「专题卡启动 p2」, start the topic card, at priority p2; recorded on that card), and "MUST carry a `binding`" has a date (A4, A6). |
| Decision 5 | "Phase 2 adds provenance to the boot-time metadata mirror" | Stands, and gets a deadline: the change that makes `binding` required (A4). |
| Rejected alternatives | "Tools as first-class executables"; "A required tool record per exposed action" | Both stand. A binding is not a handler, and the shorthand means no exposed action needs a record. |
| Consequences | "tools are its optional refinement" | Superseded in part, as the TL;DR row. |
| Follow-up | "**Phase 2 (on acceptance + a real refinement need)**" | The gate is replaced by #38951's milestones ("Who enforces what, by milestone"). |

### The decisions

A1 to A6 are the first record's rulings 1 to 6, in its order, and A7 is the sentence the same record
orders for availability. A8 to A12 are the second record's rulings 1 to 5, in its order. Each of
those five completes something the first seven left open, and the passage it completes says so.

**A1. The tool record is the recommended entry; `ai.exposed` stays as the shorthand.**

> 1. **Tool record is the recommended entry; `ai.exposed` stays as shorthand.** Ruled in the same stroke: the record is the AI opt-in for its target; a record bound to an action replaces that action's shorthand tool; the binding target must be in the record's own package (no record can reach a platform action). The docs and the objectstack-ai skill flip with M2's runtime, not before.

- **Recommended, not required.** From M2 the path taught first is: declare the executable (an
  action or a flow, and from M3 a connector action), write a tool record bound to it, and name that
  record in a skill. The shorthand stays whole: an action that declares `ai.exposed` and
  `ai.description` and has a headless type still becomes a tool with no record.
- **The record is the opt-in.** A bound record is its author's declaration that the target may be
  run for an AI caller, so the target needs no `ai.exposed` of its own. The record does not make
  that declaration by changing what the existing doors read:
  `packages/runtime/src/action-execution.ts#actionIsAiExposed` answers from `ai.exposed` alone and
  goes on doing so (A9, G-c), for the action door's `ai` posture
  (`packages/runtime/src/action-dispatch.ts#dispatchAction`) and for the MCP action tools (A12). A
  record's opt-in is honoured at a door of its own, the tool-record door, which this repository
  ships in M2 ahead of the cloud registration that calls it (A10).
- **One tool per bound action.** Where a record binds an action of its own package that also
  declares `ai.exposed`, a turn is offered the record's tool in place of that action's shorthand
  tool, never beside it. A record in an app's pair is the exception the second record makes: it
  never replaces a tool of the base app, and is offered under a name of its own (A9, G-e). At the
  MCP action tools nothing is replaced (A12). The ruling says what is replaced, and not how the
  record's tool reaches a turn: under cloud ADR-0118 D2 as it stands a record's tool is in no
  source of a package skill's allow-set, and the platform skill's `action_*` claim matches no
  record's name. That is open ("Not decided by this amendment", point 15, which also carries
  the rule this amendment adds for the meantime: a record does not remove a shorthand tool it
  does not stand in for). Nor does the ruling say under which name the record's tool is offered:
  ADR-0150 D6 derives a tool's name on the AI face, and how that applies to a record is open too
  (point 18).
- **Own package only.** A binding names a target the record's own package declares, and no record
  reaches a platform action. One relation widens "own package", by the second record: a record in
  an app's pair may bind what the base app declares (A9). No other package exposes another
  package's executable. Reach across packages is M5's and is not decided here.
- **Docs follow the runtime.** `content/docs/**`, the `objectstack-ai` skill and the schema's own
  describe text keep saying what is true on `main`, that an authored record does not run, until M2's
  runtime ships. When they change, they say that a tool record serves the in-product assistant only
  (A12).

**A2. A package skill names its tools one by one.**

> 2. **No wildcard in app (package) skills, refused at once** with a prescription; platform skills keep it. "One by one" means the qualified `action_<object>__<action>` spelling or a tool record's name. hotcrm's 9 old-spelling claims are ported in M2's hotcrm card. Cloud ADR-0118 D2's "trailing wildcards" clause is amended in cloud.

- **What is refused.** A `tools[]` entry that ends in a wildcard (`action_*`, or any other prefix)
  in a package skill. It is a refusal that names what to write instead, not the advisory warning
  Decision 3 starts an unresolved name at.
- **Where.** At authoring, by `@objectstack/lint` in this repository. That half has landed on its
  own card (#40321, PR #40363): rule `ai-skill-tool-wildcard`
  (`packages/lint/src/validate-ai-tool-references.ts#AI_SKILL_TOOL_WILDCARD`), at `error`. At load,
  by the cloud runtime's package-skill loader: objectstack-ai/cloud#5595, "Ask: refuse a trailing
  wildcard in a package skill at load (M1 ruling 2, cloud half)", open as this is written. Its
  acceptance is that the loader does not expand the entry, the skill keeps the tools it names, and a
  diagnostic names the fix.
- **The qualified spelling** is `actionToolName`'s answer. A top-level action has no object, so its
  one-by-one name is `action_<action>`.
- **The legacy spelling.** `action_<action>` written for an object-bound action
  (`packages/spec/src/ai/action-tool-name.ts#legacyActionToolName`) names every action of that name,
  whatever object declares it, so it is not a one-by-one claim. It is refused in the stroke that
  ports hotcrm's claims in that spelling (A11), and resolves until then.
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
  always. The ruling gives no predicate for two of these, "declared dependencies" and "platform
  packages"; both are listed under "Not decided by this amendment".
- **It binds twice,** at the two points cloud ADR-0118 D2 binds its allow-set: the offer lists only
  the action tools in scope, and a call that names one outside it is refused at dispatch and not
  executed.
- **One reading for the maintainer to confirm.** "A turn with no active app keeps today's offer" is
  the seat's reading of a point the ruling left open, and the ruling says so. Its effect is the
  "Before" above: such a turn is offered the action tools of every app in the environment, the
  widest offer where the turn carries the least context. Merging this amendment adopts it; his
  word otherwise replaces this bullet.
- **Where.** The cloud `ask` runtime: objectstack-ai/cloud#5594, "Ask: scope action tools to the
  active app package plus its declared dependencies (M1 ruling 3)", open as this is written, which
  names this amendment's card (#40320) as what it waits for. Nothing in this repository offers
  `action_*` tools: the MCP door reaches actions through `list_actions` and `run_action`, which this
  ruling does not narrow and which A12 keeps on the action's own `ai.exposed`.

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

Protocol 19 is in pre-release as this is written. The wildcard refusal has landed on `main`, with
its protocol 19 entry
`packages/spec/src/migrations/entries/semantic/19.package-skill-tool-wildcard-refused.ts`
(PR #40363). `binding` and the refusal of a bindingless record are one change: if 19 reaches general
availability before that change lands, the whole of it waits for 20, and no release in between
carries an optional `binding`. The second record places one more narrowing rule on the same
protocol, with the same fallback: the refusal of the legacy spelling (A11).

**A7. Availability has one reading.** Whether a deployment can run an action at all is answered in
one place, `packages/spec/src/kernel/action-availability.ts#resolveActionAvailability` (landed for
#40235, PR #40257), which every AI door reads and which M4's unified list reads for its availability
column, so that no door and no list keeps a second copy of that answer. In this repository the doors
ask it through one function, `packages/runtime/src/action-deployment-gate.ts#actionDeploymentGateRefusal`:
the action door asks it under its `ai` posture, in
`packages/runtime/src/action-dispatch.ts#admitResolvedAction`, and MCP `list_actions` marks an
action the deployment withholds. The tool-record door (A10) is an AI door and reads it as they do.

**A8. An `action` binding names its target by object and name.**

> 1. **An `action` binding names its target by `objectName` + `name`** on the binding; absent `objectName` means a top-level action only; no inference by uniqueness.

- **The shape.** `{ type: 'action', objectName?, name, input? }`. The two keys are the two members
  `actionToolName` takes, so a binding addresses an action the way its shorthand tool name does:
  `objectName` with `name` for an object-bound action (`action_<object>__<action>`), `name` alone
  for a top-level one (`action_<action>`).
- **Absent means top-level.** A binding with no `objectName` names a top-level action and nothing
  else. Where only an object-bound action bears that name the binding names no target: it is never
  resolved because one action happens to bear the name.
- **On the binding.** The object is a key of the binding. `ToolSchema` carries a record-level
  `objectName` of its own today, which this ruling does not make part of the target's name; what
  becomes of that key is listed under "Not decided by this amendment".
- **The other bindings** are as they were: the ruling is about the `action` binding.

**A9. A record in an app's pair may bind what the base app declares.**

> 2. **A record in an app's `.custom` pair may bind a target the base (vendor) app declares, including one the vendor did not expose.** The maintainer chose the opposite of the analysis's recommendation (B) on business grounds; the guards below are the seat's, checked by an independent analysis, and stand unless the maintainer says otherwise:
>    - G-a. Non-exposure is a default, not a vendor rule. The override door's refusal of `ai.exposed: true` on a `.custom` override of a base action (`declared_action_widens_access`, `packages/metadata-protocol/src/protocol-packaged-base-refusal.ts`, a seat ruling under #30065) stays, and its prescription points at the pair's tool record as the one customer route. `requiredPermissions` and a declared `ai.requiresConfirmation` remain vendor rules that cannot be dropped.
>    - G-b. A customer-opened tool (a pair record on a target the vendor did not expose) always requires the asking person's confirmation; AI service accounts cannot use it (the existing rule that an account never confirms for itself). On a vendor-exposed target the effective confirmation is inherited and may only be tightened.
>    - G-c. A record never makes the opt-in predicate (`actionIsAiExposed`) true: the record door resolves the opener from the stored row's package and the pair relation, fails closed, and checks at dispatch on the live declaration. Package-less records open nothing.
>    - G-d. A flow binding goes through the existing flow-start check with the vendor action declarations passed, so a vendor action's confirmation travels to its flow.
>    - G-e. A pair record never replaces a vendor tool: it takes its own customer-suffixed name and is refused under a base tool's name; a later vendor upgrade exposing the same action yields an advisory upgrade finding.
>    - G-f. The publish verdict lists the vendor actions and flows the publish opens to AI.
>    - G-g. Platform actions, platform flows and any future platform pair open nothing through a record.
>    - Deferred: a vendor "never open" veto (until a named vendor asks); server-side evaluation of the action's `visible`/`disabled` for customer-opened calls (needs its own ruling).

- **Whose words these are.** The ruling is the first sentence, and it goes against the analysis's
  recommendation; the maintainer's reason is 「但这是基本的业务需求吧」. The guards G-a to G-g and the
  two deferrals are the seat's, as the record says: they "stand unless the maintainer says
  otherwise", and this amendment writes them down as the conditions M2 builds the ruling under. The
  record's summary for the maintainer puts them in one line:
  「客户开放的工具一律先确认，AI 服务账号不能用；不顶替厂商工具；绑流程同样确认；发布时列出开放了什么；平台动作除外。」
  Merging this amendment is the moment the guards become contract. G-b is the one that limits the
  business need the ruling rests on: every call of a customer-opened tool waits for the person who
  asked, and no AI service account can use one.
- **What it changes in A1.** "The record's own package" reads, for a record held in an app's pair,
  as the pair together with its base app (the relation
  `packages/metadata-core/src/customization-pair-lookup.ts#isPairOf` answers), which is how ruling 3
  of the first record already reads the pair for the offer (A3). It is the only widening: a package
  that depends on an app binds nothing of it, and no record is given a platform target (G-g).
- **A customer-opened tool** is G-b's term for a pair record on a target the base app did not
  expose to AI. Every call of one is confirmed by the person who asked, whatever the target
  declares, and an AI service account cannot use one. On a target the base app did expose, the
  confirmation is the inherited one, which a pair record may only tighten.
- **A base app's flow is never "exposed".** *Amendment's own,* resting on the summary line above,
  「绑流程同样确认」. A flow declares no AI opt-in
  (`packages/runtime/src/flow-start-admission.ts#FlowStartDoor`: "neither a flow nor an endpoint
  declares an AI opt-in"), so every pair record on a base app's flow is a customer-opened tool:
  each call is confirmed by the asking person and an AI service account cannot use it. G-d does
  not do this by itself: the confirmation rule of the flow-start check it names judges an AI
  service account only. G-d adds, for an account, the refusal that check already makes.
- **What the guards stand on today** (objectstack-ai/objectstack at `db0748f9`), and what is M2's to
  build:
  - G-a. The refusal exists: rule `declared_action_widens_access`, judged by
    `packages/metadata-protocol/src/protocol-packaged-base-refusal.ts#actionOverrideWidening`
    (ADR-0146 D9, ADR-0066 D4). It refuses a declared action override that sets `ai.exposed: true`
    where the base keeps the action off the AI surface, that drops an entry of the base's
    `requiredPermissions`, or that drops the base's `ai.requiresConfirmation: true`. Its
    prescription today is to keep the base's gates or to add an action of the pair's own under a
    new name; pointing it at the pair's tool record is M2's change, made when that route runs.
  - G-b. The account rule exists (ADR-0151 D3 rule 3), in
    `packages/runtime/src/action-execution.ts#actionConfirmationRefusal`, which today refuses only
    on an action that declares `ai.requiresConfirmation: true`. Confirming every customer-opened
    call is M2's.
  - G-c. `packages/runtime/src/action-execution.ts#actionIsAiExposed` answers from `ai.exposed`
    alone today, and the guard keeps it so. The record door is A10's.
  - G-d. The check exists: `packages/runtime/src/flow-start-admission.ts#flowStartRefusal`. Its rule
    for a confirmation that an action declares reads the action declarations a door states
    (`FlowStartDoor.actionDeclarations`) and, as it stands, judges an AI service account only.
    Stating the base app's declarations from the record door is M2's.
  - G-e, G-f and G-g: nothing enforces them today, when no record runs. They are M2's.
- **A record that opens nothing is told so.** *Amendment's own.* By G-c a record bound to no
  package opens nothing. It still parses, which is the inert state ADR-0078 names, so it is
  reported where it is saved or published (the publish verdict of G-f) and not left to fail at its
  first call.
- **What the guards do not cover.** They speak of actions and flows. A pair record on a base app's
  connector is listed under "Not decided by this amendment", with the record's two deferrals, and
  is refused until it is ruled (point 8).

**A10. M2 has a framework half: the tool-record door.**

> 3. **M2 gets a framework card: a tool-record door** that resolves the record, checks own package (pair included per 2), maps `input`, forwards by binding type, and derives "opened by record" itself (never caller-supplied). The cloud ask registration calls it; M5's MCP serving reuses it. #38951's M2 runtime row is split: framework door first, then cloud registration.

- **What the door does,** in the ruling's order: it resolves the record; it checks that the target
  is in the record's own package, the pair's reach included (A9); it maps `input` ("The `binding`
  shape"); it forwards by binding type, to the target's own door; and it derives "opened by record"
  itself, never from a value its caller passes.
- **Why a door of its own.** The AI opt-in is asked in this repository: the action door asks it
  under its `ai` posture (`packages/runtime/src/action-dispatch.ts#dispatchAction`), through the one
  reading G-c keeps as it is, and the cloud runtime's action tools run through that door (read at
  cloud `4b7f441`). So the cloud runtime cannot honour a record's opt-in alone, and the opt-in is
  honoured neither by changing that reading nor by a flag a caller sets: it is the door's own
  answer.
- **How it forwards an action.** *Amendment's own.* The door admits the call through the action
  door's own admission (`packages/runtime/src/action-dispatch.ts#admitResolvedAction`) with the
  `ai` posture's rules in force, all but one: the exposure question is answered by the door's own
  derivation in place of `actionAiExposureError`. Every other rule of that admission runs
  unchanged, among them the `sys_*` gate, the capability gate, the deployment gate (A7), the
  activation consult, the type and invokability checks and the confirmation gate for the action's
  own flag. So an action on a `sys_*` object still needs its own `ai.exposed`, whoever's record
  binds it. The derivation is an argument only this repository's door can set; no request member
  carries it. A plain call of the action door would not do: under `ai` it refuses every action
  without `ai.exposed`, and a record-only action is one; under `rest` the deployment gate and the
  invokability check do not run, and the confirmation gate is asked of an AI service account
  alone.
- **Who calls it.** The cloud `ask` runtime's registration of a bound record as a tool (M2's cloud
  half). M5's serving of tool records over MCP reuses it (A12).
- **Order.** The framework door first, then the cloud registration. #38951's milestone table
  carries one runtime row for M2, in the cloud lane; the ruling splits that row in two, and where
  the table has not been redrawn the ruling governs. The ruling records no card number for either
  half, and this amendment names none.

**A11. The legacy spelling is refused with the hotcrm port.**

> 4. **The legacy unqualified `action_<action>` spelling is refused** in the same stroke that ports hotcrm's nine claims, as part of ruling 2, riding 19 (or 20 if 19 goes GA first).

- **What is refused.** In a package skill, `action_<action>` written for an object-bound action
  (A2, "The legacy spelling"). That action's one-by-one name is its qualified
  `action_<object>__<action>`. For a top-level action `action_<action>` is the qualified name, and
  it is untouched.
- **When.** In the stroke that ports hotcrm's claims in that spelling, which ruling 2 of the first
  record gave to M2's hotcrm card.
- **"Ruling 2"** is read here as the first record's (A2), whose rule this completes: a package skill
  names its tools one by one, and an entry that does not is "refused at once". On that reading no
  release warns first. The second record's own ruling 2 is about the pair (A9).
- **Where.** On that reading, at both of A2's doors. At authoring, `@objectstack/lint` in this
  repository, in the port stroke. At load, the cloud runtime's package-skill loader: once the port
  has landed, a legacy-spelling claim in a package skill is not resolved, and a diagnostic names
  the qualified name. A skill saved in an environment passes no authoring lint (the readings on
  objectstack-ai/cloud#5595), so without the loader's half the refusal does not hold for it. The
  record names no cloud card for that half, and this amendment names none.
- **Where it stands today** (objectstack-ai/objectstack at `db0748f9`). The authoring rule admits the
  spelling: `packages/lint/src/validate-ai-tool-references.ts` resolves a claim through
  `legacyActionToolName`, offers the qualified name where it suggests one, and says in its header
  that the legacy claim is not refused there. The same file's header records that the cloud runtime
  still resolves such a claim, and it does: where an exact entry names no registered tool, its
  skill registry falls back to every action tool whose action bears that name (`flattenToTools`
  in cloud `service-ai`, read at cloud `a8fb503`).
- **Protocol.** It rides protocol 19, or 20 if 19 reaches general availability first (A6). The
  entry that landed for the wildcard covers the wildcard alone, so the ADR-0087 accounting of this
  refusal is the port stroke's to state.

**A12. The MCP action tools answer from `ai.exposed` alone.**

> 5. **MCP `list_actions` / `run_action` answer from the action's own `ai.exposed` only, permanently.** A record-only action is not on MCP until M5 serves records as their own tools. M2 docs say records serve the in-product assistant only until then.

- **As today, and kept.** Both tools ask one reading,
  `packages/runtime/src/action-execution.ts#actionAiExposureError`, which answers from
  `actionIsAiExposed`. No record changes that answer (A9, G-c), in M2 or after it.
- **A record-only action,** one that a record opens and whose own declaration carries no
  `ai.exposed`, is neither listed by `list_actions` nor run by `run_action`.
- **A replaced shorthand.** An action that declares `ai.exposed` stays listed and runnable at MCP
  under its own name when a record has replaced its shorthand tool in the in-product offer (A1).
  That call runs the action itself, so the record's fixed `input` values and its policy keys do not
  apply to it. An author who narrows an action with a record will read it as narrowed for AI, and
  over MCP it is not; the M2 authoring checks say so ("Who enforces what, by milestone"). For a
  pair record the base app's `ai.exposed` is the vendor's to remove, so there the advisory says
  only that MCP is not narrowed.
- **Records over MCP** are M5's: served as tools of their own, through the tool-record door (A10).
- **Docs.** M2's docs say that a tool record serves the in-product assistant only, until then.

### The `binding` shape

**Whose text this is.** Five things here are fixed by rulings quoted above: that a record carries a
`binding` and is refused without one (A4), the own-package rule (A1), the `objectName` and `name` of
an `action` binding (A8), the pair's reach (A9), and that the door "maps `input`" (A10). The rest of
this section, and "Policy fields" after it, are in neither ruling record. They are #38951's
proposed shape, of which that card says "every new field below is a proposal" and "Field names and
shapes are proposals", and which its M1 row gives this amendment to fix; the maintainer's merge of
this amendment is what decides them. Where #38951's summary and its M1 row differ on `input` (two
value kinds or three), this amendment takes the row. A rule here that goes past #38951's own text
is marked *Amendment's own*.

One key on `ToolSchema`, in three forms: `{ type: 'action', objectName?, name, input? }`,
`{ type: 'flow', name, input? }` and `{ type: 'connector', connector, action, input? }`.

| `binding.type` | Other keys | The target | Ships in |
|:---|:---|:---|:---|
| `'action'` | `objectName?`, `name`, `input?` | an action the record's own package declares: the object-bound action of that object and name, or with no `objectName` a top-level one (A8) | M2 |
| `'flow'` | `name`, `input?` | a flow the record's own package declares | M2 |
| `'connector'` | `connector`, `action`, `input?` | one action of a connector the record's own package declares | M3 |

- **A binding points; it does not run.** The executable, its authorization and its audit stay on
  the target. This is the first draft's binding, which Decision 4 already required for Phase 2, and
  it is not the handler this ADR rejects.
- **The own-package rule** is ruling 1's, written for "the binding target", and so covers all three
  rows. For a record in an app's pair, an action or a flow of the base app is in reach as well
  (A9). A base app's connector is not, until that is ruled ("Not decided by this amendment",
  point 8).
- **`input`** is optional. Its keys are inputs of the target, and each value says where that input
  comes from. A value is exactly one of three things:
  1. a constant, fixed by the author;
  2. `{ param: '<name>' }`, the value the model supplied for the record's own parameter of that
     name;
  3. the current user, meaning the caller the turn runs as (ADR-0068's `current_user`).
- **A constant is a scalar.** *Amendment's own.* A constant is a string, number, boolean or null.
  An object or array value is not a constant: it is one of the two reference forms or it is
  refused. So no constant can be read as a reference, whichever key comes to spell the current
  user. A structured constant has no spelling yet ("Not decided by this amendment", point 16).
- **What `input` does not name.** *Amendment's own.* A target input with no entry in `input` takes
  the record's parameter of the same name when the record declares one, and no value otherwise;
  an argument the record's `parameters` do not declare is refused by the door, never forwarded.
  The `method` and `path` of a `rest` binding are the one exception, two bullets below.
  > **Note (2026-12-15, card [#41067](https://github.com/objectstack-ai/objectstack/issues/41067); built by
  > PR [#41238](https://github.com/objectstack-ai/objectstack/pull/41238) for
  > [#40658](https://github.com/objectstack-ai/objectstack/issues/40658), merge `ce61bd056`) — the
  > pass-through takes only a parameter that no `{ param }` entry maps.** The sentence above gives a
  > target input with no entry in `input` "the record's parameter of the same name when the record
  > declares one". The door does that only for a parameter no `{ param }` entry already maps: a
  > mapped parameter is forwarded under that entry's key and not a second time under its own name
  > (`packages/runtime/src/tool-record-binding.ts#mapToolRecordInput`). PR #41238 does not change
  > the door. It makes the authoring check agree with it: a required input of the bound action
  > whose only source would be the same-named parameter, when a `{ param }` entry maps that
  > parameter under another key, is refused as `ai-tool-binding-input-unsourced`, at author time
  > and at publish (`packages/lint/src/validate-ai-tool-records.ts#passThroughParameters`). The
  > ADR-0087 ledger carries the step-19 semantic entry
  > `tool-record-binding-param-consumed-not-a-source`
  > (`packages/spec/src/migrations/entries/semantic/19.tool-record-binding-param-consumed-not-a-source.ts`).
  > The sentence above is left as written; read its "parameter of the same name" as a parameter no
  > `{ param }` entry maps.
- **Nothing conditional.** `input` holds no expression, template or condition. A mapping that needs
  one binds a flow, and the flow does it.
- **A `rest` connector** exposes one generic action, `request`. A record bound to it fixes `method`
  and `path` in the binding, so the model never receives a free-form request capability.
  *Amendment's own,* for how the two are fixed: on a `rest` binding `method` and `path` each have a
  constant entry in `input`; a record without both is refused, and neither is taken from a
  parameter, by name or by `{ param }`. Both are inputs of `request`
  (`packages/connectors/connector-rest/src/rest-connector.ts#RestRequestInput`), so the
  pass-through above would otherwise hand the model whichever of the two a record left out of
  `input` and declared as a parameter. A segment of `path` varies only as point 6 under "Not
  decided by this amendment" comes to allow, if it does.
- **Reserved names.** *Amendment's own.* A tool record's name is not a name in
  `PLATFORM_PROVIDED_TOOL_NAMES` or in `MCP_DOOR_TOOL_NAMES`, and does not start with a prefix in
  `PLATFORM_TOOL_FAMILY_PREFIXES` (`action_`), the three lists of
  `packages/spec/src/system/constants/platform-tool-names.ts`; such a record is refused at
  authoring and opens nothing at the door. By ADR-0150 a tool is addressed by (package, name)
  (D1), a bare name is resolved from the referring item's own package first (D3), and its name on
  the AI face is derived, `NS-NAME` for a package's record and the bare name for an environment's
  (D6, `packages/spec/src/ai/face-name.ts#deriveAiFaceName`); the "globally unique" of the
  schema's own comment on `name` predates that. So a package's record under one of those names
  would answer that package's own skill before the platform's tool does, and an environment's
  record would bear the name on the face itself. What else ADR-0150 means for a record's tool is
  listed under "Not decided by this amendment" (point 18). The records the boot mirror writes for
  the platform's own tools are not authored records and stand outside this rule, by the
  provenance A4 asks for. G-e's refusal of a base tool's name for a pair record stands beside it.

Once this amendment is merged, the key names above are the contract. Their Zod spelling, and the
points listed under "Not decided by this amendment", belong to the schema card of the milestone
that ships each row.

### Policy fields, and the day each is enforced

ADR-0049 decides the order: a policy key ships with the code that enforces it, and not before. What
it prohibits is a key that is parsed, unmarked and unenforced. A key that has not joined
`ToolSchema` is absent, and the strict parse refuses it: `requiresConfirmation` and `permissions`
are refused that way on `main` today, each with a prescription that says why it was removed. The
table gives the milestone each key is enforced from.

**Who enforces.** *Amendment's own.* The refusal of a call that lacks a person's confirmation is the
tool-record door's, for every record (G-b, a record's own `requiresConfirmation`, a flow-bound
`write`); asking the person and resuming the call is the cloud runtime's, on the existing seams. It
is the split the action door already has for an action's own flag: the door refuses
(`packages/runtime/src/action-execution.ts#actionConfirmationRefusal`) and the runtime that drives
it asks. Only the door can refuse here, because only the door derives "opened by record" (A10).
`requiredPermissions` and `maxCallsPerTurn` are placed by #38951's M3 and M4 rows, in the cloud
lane. How a key lands with its enforcement where the two are separate cards is listed under "Not
decided by this amendment" (point 12).

| Key | What it declares | Enforced from |
|:---|:---|:---|
| `effect: 'read' \| 'write'` | whether a call can change anything | M2 |
| `requiresConfirmation` | a person confirms before the call runs | M2 |
| `requiredPermissions` | the permission points the caller must hold | M3 |
| `maxCallsPerTurn` | a ceiling on calls to this tool within one turn | M4 |

- **`effect`** is named for the schema card, beside `binding`, by #38951's row and by the first
  record's list of cards. M2's confirmation of flow-bound write tools reads it, and a flow declares
  neither an AI opt-in nor an effect of its own, so the record's key is that rule's only input.
  *Amendment's own:* `effect` is required on a record whose binding is of type `flow` or
  `connector`, and where a reader meets a record without it, the call is treated as `write`. On an
  `action` binding no rule of this amendment reads it in M2: the action door asks the action's own
  flag, and G-b confirms a customer-opened call whatever the key says. The one reader it could be
  given there is the confirmation of a call that neither the record nor its action asks to be
  confirmed; if the schema card finds no reader for it there, the key is refused on an `action`
  binding until M4's list reads it. M3 admits connector bindings read-only first, and
  connector-backed write tools only behind confirmation, once `effect` is derived for MCP and
  OpenAPI connector actions (a connector action already carries an optional `effect` of its own:
  `packages/spec/src/integration/connector.zod.ts#ConnectorActionEffectSchema`).
- **`requiresConfirmation`** returns to the tool record with its enforcement, as Decision 4 said it
  would. A record bound to an action inherits the action's own `ai.requiresConfirmation`. That
  inheritance is enforced where the action runs: the action door asks the action's own flag on
  every call under its `ai` posture, whatever a record says, and the tool-record door forwards with
  that gate in force (A10). A flow-bound write tool is confirmed on the confirmation seams that
  exist (#33689; their merge is #33806), not on a new queue, and the run is the asker's: the door
  refuses the call that carries no confirmation, and the cloud runtime asks the person and resumes
  it. A customer-opened tool is confirmed on every call, whether or not a key asks for it (A9,
  G-b). A record's own key on an `action` binding tightens or is refused; it is never parsed and
  ignored ("Not decided by this amendment", point 5).
- **`requiredPermissions`** is M3's because M3 cannot ship safely without it: a tool that reads
  another in-house system with a system credential carries a permission point on the platform's
  side. `tool.permissions` was removed in 17.0.0 for promising a gate that nothing enforced; this
  key ships only with the gate.
- **`maxCallsPerTurn`** is M4's, beside the single cap on tool result size and the audit queries by
  tool.

### Who enforces what, by milestone

#38951's body holds the milestone table and is the authority on cards, their order and their lanes,
with one correction the second record makes to it: M2's runtime row is two rows, the framework door
and then the cloud registration (A10). This table records one thing only: where each rule of this
contract is enforced. The split follows from where the code lives. The in-product `ask` runtime,
which registers, offers and dispatches tools, is the cloud repository's (cloud ADR-0025; the banners
on ADR-0063 and ADR-0064). The schema, the authoring lint, the publish gate, the action door, the
tool-record door and the connector dispatch are this repository's.

| When | Rule of this contract | Enforced by |
|:---|:---|:---|
| Landed, on its own card (#40321, PR #40363; A6) | A2 at authoring: a wildcard entry in a package skill is refused | `@objectstack/lint`, rule `ai-skill-tool-wildcard` (this repository) |
| M2's row "App skills name tools one by one; wildcard expansion scoped by package" | A2 at load (cloud#5595), and A3: action tools are offered by package (cloud#5594) | the package-skill loader, and the `ask` runtime at the offer and at dispatch (cloud) |
| M2, first | `binding` of type `action` (with its `objectName`, A8) and `flow`, and A4's refusal in the same change (ruling 6). #38951's row for this card also names `effect` and `requiresConfirmation`; each is held to "Policy fields" | `@objectstack/spec`, at parse (this repository) |
| M2, the framework half of the runtime row (A10) | the tool-record door: it resolves the record, checks its package (the pair's reach included, A9), maps `input` and refuses an argument the record does not declare, forwards by binding type and derives "opened by record"; it refuses a call that lacks a person's confirmation (G-b, a record's own `requiresConfirmation`, a flow-bound `write`; "Policy fields"); a record under a reserved name opens nothing; A9's guards, with the report of a record bound to no package | this repository: the tool-record door, and the doors the guards name (the override write gate, G-a; the flow start check, G-d; the publish verdict, G-f). The action door a call is forwarded to still asks the target's own gates, `ai.requiresConfirmation` and A7 among them (`@objectstack/runtime`) |
| M2, the cloud half of the runtime row (A10), after the door | A1: a bound record registers as a tool whose handler calls the door; a record of the action's own package replaces that action's shorthand tool in the offer, once how a record's tool reaches a turn is answered ("Not decided by this amendment", point 15); where the door refuses a call for want of a person's confirmation, the person is asked and the call resumed, on the existing confirmation seams | the `ask` runtime (cloud) |
| M2 | A1, A8, A9: the binding target exists and is in the record's reach; an `action` target has a headless invocation path; reserved names; the `input` rules; every required input has a source; and an advisory where a record that fixes an `input` value or declares a policy key binds an action that also declares `ai.exposed`: the action still runs un-narrowed over MCP; remove `ai.exposed` to make the record the only AI route; and an advisory where a record declares `effect: 'read'` on a flow that holds a node the lint already walks as a record write (`packages/lint/src/validate-flow-node-writes.ts#FLOW_WRITE_NODE_TYPES`) | `@objectstack/lint` for a project's files, and the same checks in the publish verdict for a record saved in an environment (this repository; see the paragraph under this table) |
| M2 | confirmation of a flow-bound write tool | the tool-record door refuses the call that carries no confirmation (this repository); the `ask` runtime asks the person and resumes it, on the existing confirmation seams (cloud) |
| M2 | the docs, the `objectstack-ai` skill and the QA checklist teach the record, and say that it serves the in-product assistant only (A12); HotCRM is the first app and ports its legacy-spelling claims, and that stroke refuses the spelling at authoring (A11) | this repository's `content/docs/**`, `skills/**` and `@objectstack/lint`; hotcrm |
| M2, with the hotcrm port | A11 at load: a legacy-spelling claim in a package skill is not resolved, and a diagnostic names the qualified name | the package-skill loader (cloud); the record names no card for it, and this amendment names none |
| M3 | one connector-action invocation entry, shared by the `connector_action` flow node and the tool layer, so authorization, input judging and effect metrics stay in one place | `@objectstack/service-automation` (this repository) |
| M3 | the `connector` binding, read-only first, and a `rest` binding's constant `method` and `path`; `requiredPermissions`; derived `effect`, then write tools behind confirmation; per-user outside credentials last | as #38951's M3 rows place them |
| M4 | the unified tool list, reading A7 for availability; `maxCallsPerTurn`; one cap on tool result size; audit by tool | as #38951's M4 rows place them |
| M5 | lazy loading when tools are many; cross-package tool sharing; tool records served to outside agents over MCP, through the tool-record door (A10, A12); a knowledge source as a binding type | named in #38951, not part of this contract |

**The authoring checks have two doors,** because a record has two origins. *Amendment's own,* as are
three checks of that row that #38951's lint row does not list: the headless path of an `action`
target, the advisory about MCP, and the advisory about a flow declared `read`. `os validate`,
`os lint` and `os build` run `@objectstack/lint` over a project's files. A record in an app's pair
is saved in an environment, through Studio, REST
or the MCP draft door, where those commands never run; left to lint alone, the checks would never
reach the records A9 is about. There the same checks are owed at publish, by this repository's
publish gate (`packages/metadata-protocol/src/runtime-authoring-gate.ts`), whose answer the publish
verdict reports. That half is M2's to build: no rule runs on a `tool` write at that gate today
(objectstack-ai/objectstack at `db0748f9`:
`packages/lint/src/runtime-gate.ts#runtimeAuthoringRulesFor` answers none for the type), and its
per-write snapshot carries neither `actions` nor `tools`, which an earlier ruling, made for `skill`
writes, kept out of it (the note on the `validateAiToolReferences` member of
`packages/lint/src/reference-integrity-suite.ts`). How the checks read a record's target there is
the framework card's to build; if that needs the earlier ruling revisited, it is the maintainer's to
rule. G-f needs the same read, to list what a publish opens. Where the publish gate cannot yet judge
a target, the door still does, at dispatch and on the live declaration, and fails closed (G-c).

### What is unchanged

- **What runs today.** Phase 1 as this ADR shipped it, and the one rule that has landed since on its
  own card, the wildcard refusal at authoring (A2). No tool record runs, no key is added and no
  refusal starts by this amendment's merge.
- **Decision 2.** Platform tool names are facts; the registry and its conformance tests stand.
- **Decision 3,** apart from A2 and A11: the rest of the resolution universe, and the warning-first
  severity for a name that resolves to nothing.
- **Both rejected alternatives.** No handler on a tool, and no record required per exposed action.
- **"AI capability ≡ application capability"** (Consequences) for an action or flow binding: the
  tool runs its target through the target's own door, as the caller, under the target's own
  permissions and audit. A9 changes who may make the AI opt-in for a base app's action or flow, the
  customer's pair behind a person's confirmation, and not the door the target runs through or the
  permissions it is judged under (G-a). A connector binding is the case this amendment adds: in its
  first form it reaches an outside system on one shared credential and not as the caller, which is
  why `requiredPermissions` sits in M3.

### Not decided by this amendment

Named here so that a milestone card does not read silence as a decision. Each is answered by a
ruling or by the contract-tier card that ships the row it belongs to. The five points the second
record ruled are no longer here: they are A8 to A12. Where a point carries a sentence marked
*Amendment's own*, that sentence closes one outcome and leaves the choice open.

**For the maintainer.** Four things in this amendment are his to decide, and no card decides them
for him. Two are the seat's text, which his merge adopts as written unless he says otherwise: the
reading that a turn with no active app keeps today's offer (A3), and the guards G-a to G-g, with
their reach to every flow of a base app (A9). Two are open and wait for his answer: the name a
pair record takes (point 7), which the schema card needs first in M2 and which may come down to
whether the name ADR-0150 D6 already derives from the pair's namespace is the one G-e means; and
whether a record that no skill names is offered at all (point 15).

1. **The record's own `objectName` key.** `ToolSchema` carries an optional record-level `objectName`
   today. A8 puts the target's object on the binding and says nothing of the older key: whether it
   stays, is retired or must agree with the binding is the schema card's. *Amendment's own:* it
   does not stay as a second place to write the object with no rule between the two. The liveness
   ledger records one reader of it (`packages/spec/liveness/tool.json`, at `db0748f9`): Studio's
   tool preview, which shows it and binds nothing
   (`ui/packages/app-shell/src/views/metadata-admin/previews/ToolPreview.tsx#ToolPreview`). Left as
   it is beside `binding.objectName`, an author who writes it and omits the binding's key binds a
   top-level action of the same name, without a word. The schema card retires it or refuses a
   record where the two disagree. The same ledger row warns against retiring the key as a dead one
   under ADR-0049: the preview renders it on purpose and its test pins the render
   (`ui/packages/app-shell/src/views/metadata-admin/previews/ToolPreview.test.tsx`), so a
   retirement has the preview and that test to change with it.
2. **The spelling of the current-user value** in `input`. *Amendment's own:* it is an object, as
   `{ param }` is, and never a string: a string sentinel could not be told from a string constant
   ("The `binding` shape", "A constant is a scalar"). Which key the object carries is the schema
   card's.
3. **A claim on a replaced shorthand name.** What a skill's `action_<object>__<action>` entry
   answers, at authoring and at load, once a record of the action's own package has replaced that
   tool (A1). *Amendment's own:* the answer is a refusal or a resolution that names the record; the
   entry is never dropped in silence, and authoring and load give the same answer.
4. **What a flow-bound tool returns.** A flow's output variables reach a tool result whole, inside
   the run envelope, and no return contract is declared (the reading on #38955). M2's flow binding
   defines one. `ToolSchema` carries an `outputSchema` key today, marked as not enforced: the
   return contract either uses that key, and then enforces it, or leaves it marked.
5. **A record's own `requiresConfirmation` on an action binding.** The action's flag is inherited
   and cannot be lowered, and G-b says of a pair record that the confirmation "may only be
   tightened". Whether a record of the action's own package may raise it for an action that declares
   none is the schema card's. *Amendment's own:* the key is not parsed and ignored on an `action`
   binding: it tightens, or it is refused there.
6. **How a fixed `path` of a `rest` binding carries a value** in one of its segments, if it may at
   all. Until it is answered `path` is one constant, whole ("The `binding` shape").
7. **The name a pair record takes.** G-e says "its own customer-suffixed name" and names no suffix.
   ADR-0146 has two customer spellings, the `__c` suffix it reserves to the pair for an extension
   field (D10) and the pair's own namespace, `<app namespace>_custom` (D3). ADR-0150 D6 already
   derives a tool's name on the AI face from its package's namespace (`NS-NAME`), and a pair's
   namespace is the second of those spellings; the question may come down to whether that derived
   name is the "customer-suffixed name" G-e means. Which one a pair's tool record takes is the
   maintainer's to say: it is a name the customer sees, and the schema card, which ships first in
   M2, needs it before the door card does. At which door a base tool's name is refused is the
   framework card's.
8. **A pair record on a base app's connector.** A9's ruling says "a target"; its guards name
   actions and flows, and the connector binding ships in M3. Whether the pair may bind a base app's
   connector, and under which guards, is M3's. *Amendment's own:* until it is ruled, a pair record
   with a `connector` binding on a base app's connector is refused.
9. **The words of the loader's diagnostic for a legacy-spelling claim.** That the loader refuses
   the claim is ruled (A11) and has its row under "Who enforces what, by milestone". What the
   diagnostic says, beyond naming the qualified name, is the cloud lane's.
10. **"Declared dependencies" in A3.** The ruling does not say whether the scope takes the packages
    a manifest lists or their closure. The framework computes the transitive closure of
    `manifest.dependencies` in one place
    (`packages/metadata-core/src/package-closure.ts#packageDependencyClosure`, ADR-0141), and the
    resolution closure of ADR-0150 D3 adds every `sys` package to it
    (`packages/metadata-core/src/package-closure.ts#packageResolutionClosure`). The cloud card
    (cloud#5594) states which one it builds.
11. **"Platform packages" in A3, and "platform" in G-g.** The rulings name the class and give no
    test for it. One reading exists in this registry: ADR-0146 D3's kernel packages, a manifest
    `scope` of `system` or `cloud`
    (`packages/metadata-protocol/src/package-writability.ts#READ_ONLY_PACKAGE_SCOPES`). Whether that
    is the test for an action tool's scope and for a record's reach is the card's that ships each.
    *Amendment's own,* for G-g: where the test cannot tell, the record opens nothing.
12. **How a policy key lands with its enforcement.** For M2's two keys the enforcing code is this
    repository's tool-record door ("Policy fields"), on the card after the schema's, so the question
    is the interval between those two cards. No record runs in it: nothing calls a record before
    the door and the cloud registration ship. Which of ADR-0049's two states `effect` and
    `requiresConfirmation` are in meanwhile, absent or marked as not enforced, is the schema card's
    to state: #38951's schema row names both keys for the card scheduled first, and the first
    record's own list of cards gives that card `binding`, `effect` and the bindingless refusal. For
    `requiredPermissions` and `maxCallsPerTurn`, which #38951 places in the cloud lane on cards of
    M3 and M4, the same question is those cards'.
13. **Two things the second record defers,** in its words: "a vendor "never open" veto (until a
    named vendor asks); server-side evaluation of the action's `visible`/`disabled` for
    customer-opened calls (needs its own ruling)".
14. **M5 as a whole.**
15. **How a record's tool reaches a turn.** Cloud ADR-0118 D2 (read on cloud main at `a8fb503`)
    gives a package skill its declared tools intersected with an allow-set of three sources: the
    platform grant, the `action_*` tools of the active package's own actions, and a read-only
    constant. A record's tool is in none of the three, so a package skill that names a record does
    not receive it; and the platform skill that offers the shorthand tools claims `action_*`,
    which matches no record's name. Two questions follow. Whether a record's tool is in a package
    skill's allow-set (the second source widened to the tool records of the active package and
    its pair) is the M2 cloud registration card's, with a third amendment of cloud ADR-0118 D2.
    Whether a record that no skill names is offered where its replaced shorthand was is the
    maintainer's: #38951's summary says
    「技能逐条点名工具，助手只拿到被点名的」 (skills name tools one by one, and the assistant gets
    only the named ones), ruling 1 says a record replaces its action's shorthand tool, and for an
    app with no package skill the two give different answers. *Amendment's own:* until both are
    answered, a record does not remove a shorthand tool it does not stand in for.
16. **A structured constant, and a value inside a structured input.** A constant is a scalar
    ("The `binding` shape"), and a target input can be an object: a `rest` connector's `request`
    takes `headers`, `query` and `body`
    (`packages/connectors/connector-rest/src/rest-connector.ts`). Whether a fixed object or array
    has a spelling of its own (a wrapper key), and whether one member of such an input can take a
    mapped value, is the schema card's of the milestone that needs it. Until then an object or
    array that is not a reference form is refused.
17. **Which inputs an `action` target has.** `input` names "inputs of the target". An action's
    declared params are inputs. The action door also takes a record key beside them (`recordId`),
    which is how an object-bound action is told its record. Whether `input` may name that key,
    fixed or mapped, and whether a record's parameter of that name passes through as it, is the
    schema card's.
18. **How ADR-0150 applies to a record's tool.** ADR-0150 addresses a `tool` by (package, name)
    (D1), resolves a bare name from the referring item's own package first, then from its declared
    dependency closure (D3), and derives the name on the AI face (D6). Three things follow that
    this amendment does not state: which name a turn is offered for a record's tool; what a
    skill's claim of "a tool record's name" (A2) resolves by; and the precondition on the first
    reader of a package's tool record, which the liveness ledger sets on the first change that
    makes such a record live (`packages/spec/liveness/tool.json`, at `db0748f9`, its `_note`): a
    red-line read of its own, a name resolved from the referring item's own package as a
    (package, name) key, and a name with two holders refused with `409`, naming every candidate.
    This amendment changes none of the three; the door card, which ships the first reader of a
    record (A10), states them.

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

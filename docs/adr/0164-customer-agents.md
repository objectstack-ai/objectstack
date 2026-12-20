# ADR-0164: A customer builds agents in its own package — authored by an administrator, never overridden, run from the Studio test panel as the current user; the platform writes the reply to the declared fields of one record

**Status**: Proposed (2026-12-11) — draft. `docs/adr/**` is a Tier H governed surface: the maintainer's merge is the acceptance act, and the record is in force from that merge. Until then every decision below is a proposal. **Amended 2026-12-16** by card [#41534](https://github.com/objectstack-ai/objectstack/issues/41534): [D6](#d6) gains a dated Note (a run writes a declared set of up to five fields), and the title, TL;DR item 7, the Context sentence, the D5 bullet, the D6 heading, point 6, the #40907 row and the Consequences line are reworded to match it. The Note is decided, not yet built: card [#41535](https://github.com/objectstack-ai/objectstack/issues/41535) and objectstack-ai/cloud#5805 build it. **Amended 2026-12-17** by card [#41499](https://github.com/objectstack-ai/objectstack/issues/41499): [point 6](#decided-here) and [D6](#d6) each gain a dated Note (once an agent sets `webSearch`, a run has one more outbound channel, the search queries the model provider runs as web searches; and what record content and web text can then do), and the #40907 row and the Consequences line on what a run sends to a model provider each gain one sentence. Nothing else changes, and no sentence is reworded. No run searches yet: card #41499 carries the spec key and objectstack-ai/cloud#5791 the runtime.
- **Date**: 2026-12-11
- **Card**: [#40901](https://github.com/objectstack-ai/objectstack/issues/40901) (p2, `area:ai`), the first card of slice 1 of topic [objectstack-ai/cloud#5023](https://github.com/objectstack-ai/cloud/issues/5023), customer-built agents.
- **Decided by**: the maintainer, 2026-12-11, on topic objectstack-ai/cloud#5023, verbatim and untranslated as card #40901 records the words: 「都同意」 at 14:39Z, on the plan for slices 0 to 2 (the card gives the record as comment 7623946130 of that topic), and the assignment of slice 1 at 14:49Z, quoted in [Provenance](#provenance). The ruling of 2026-11-27 on page buttons stands and is quoted where it binds ([D4](#d4)).
- **Ruled since the first draft**: three of the points this draft had left open ([Decided here](#decided-here)) were ruled on 2026-12-11 by the lane owner, to whom the assignment of 14:49Z gave slice 1. Point 4, verbatim: 「现在就做统一停用开关」 at 22:13:54Z ([ruling record 7636660212](https://github.com/objectstack-ai/objectstack/issues/40901#issuecomment-7636660212) on card #40901). Point 2, verbatim: 「如果第二片反正要开发，还不如一步开发到位」 at 22:15:18Z ([ruling record 7636681861](https://github.com/objectstack-ai/objectstack/issues/40901#issuecomment-7636681861) on the same card, which replaces the point 2 entry of the first record). Point 1, verbatim: 「三处都拦」 at 22:32:30Z ([ruling record 7637148428](https://github.com/objectstack-ai/objectstack/issues/40901#issuecomment-7637148428) on the same card, which replaces the point 1 entry of the first record). The records say that the rulings answer direction and are not the approval of the merge.
- **Builds on**: [ADR-0033](./0033-ai-assisted-metadata-authoring.md) (draft, then publish), [ADR-0070](./0070-package-first-authoring.md) (every authored item has a package), [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D10 (the principal taxonomy, and its note of 2026-11-20: the in-product AI path writes as the signed-in person and is attributed through `performedBy`), [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md) (the AI service account), [ADR-0160](./0160-record-scoped-ai-inquiry.md) D6 and D7 (the shell's 「问 AI」 button is the one entry to the assistant, and no page has an AI button of its own), [ADR-0049](./0049-no-unenforced-security-properties.md) (a declared key is enforced or removed) and [ADR-0078](./0078-no-silently-inert-metadata.md) (no silently inert metadata).
- **Amends**: [ADR-0063](./0063-two-kernel-agents-skills-are-the-extension-primitive.md) §2; [ADR-0126](./0126-packaged-metadata-customization-model.md) §1.1, §2, §3 and §9; [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md) D2. Each carries a dated note and a pointer on its Status line. No sentence of any of the three is rewritten.
- **Leaves unchanged**: ADR-0063 §1, §3, §4 and §5 (two chat products bound by surface, no roster, skills extend them); ADR-0126 §6 wall 1 (no environment overlay of a behavioural type); what ADR-0146 D6 refuses (no override channel for the type); ADR-0151 in every respect, its D5 included, which is slice 2's to amend and not this record's; ADR-0160 in every respect.
- **Consumers**: `@objectstack/spec` (the `agent` registry row, the agent schema, the override classification, the attribution keys, the contract of the run routes), `@objectstack/metadata-protocol` (the publish refusals and the history path), `@objectstack/lint` (the authoring rule), Studio in `ui/` (the test panel), and in `objectstack-ai/cloud` the run executor, the run store and the AI employee list.
- **Inputs**: code and records read on `objectstack-ai/objectstack` `main` at `3018e1d8`. Positions are in [As built](#as-built).

---

## Provenance

Four kinds of statement appear below, and they are kept apart.

1. **The card's words.** [Decision](#decision) carries what card #40901 states under the maintainer's words: its scope items 1 to 4 and the outcome it gives for slice 1. The card is the only statement of the approved plan this lane could read. Where a D-item quotes Chinese, the words are the card's, copied whole.
2. **Carried by the slice's other cards.** The assignment of 14:49Z ordered a breakdown of slice 1, and cards [#40902](https://github.com/objectstack-ai/objectstack/issues/40902) to [#40907](https://github.com/objectstack-ai/objectstack/issues/40907) copy its points. No ruling this lane could read approves the breakdown's text, so a point taken from one of those cards (a key's name, a refusal, a route) is the breakdown's and not the maintainer's word. Where this record repeats such a point it names the card, and that card is the authority for the contract's shape.
3. **Readings.** [As built](#as-built) says what the code on `main` does at `3018e1d8`, cited by symbol anchor (`path#symbol`).
4. **Decided here where the rulings were silent.** Points the card does not state, or states without the mechanism, are numbered in [their own section](#decided-here). Points 1, 2 and 4 have since been ruled by the lane owner. Each now cites its ruling record on card #40901 and quotes the lane owner's words. What a record adds beyond those words is its reading of them, and the point gives it as the record's. For point 2 the typed words are 「如果第二片反正要开发，还不如一步开发到位」. The preview-only shape, and the rule that a run which writes is a run of the published definition, are the decision thread's reading of the option the question had offered, told to the lane owner in the same thread (record 7636681861). Points 2 and 4 are changed by their rulings, and point 1 is adopted as drafted. Points 3, 5, 6 and 7 each give the reading this draft recommends. The maintainer's merge adopts them or strikes them; none of those four is presented as ruled.

**The cloud record.** The decision was taken on topic objectstack-ai/cloud#5023, and card #40901 names comment 7623946130 of that topic, dated 2026-12-11, as its record. The lane that drafted this record cannot read the cloud repository, so nothing below is quoted from the topic itself: every word attributed to it is the word card #40901 carries. The card says of its own text, verbatim: 「本卡要点已抄入，以本卡为准」.

The maintainer's words of 2026-12-11, as the card records them, at 14:39Z and at 14:49Z:

> 「都同意」
>
> 「第 1 片 用fable 分解任务，交给 elon 开发」

The lane owner's rulings of 2026-12-11 on points 4, 2 and 1 of [Decided here](#decided-here), as ruling records 7636660212, 7636681861 and 7637148428 on card #40901 carry them, at 22:13:54Z, at 22:15:18Z and at 22:32:30Z:

> 「现在就做统一停用开关」
>
> 「如果第二片反正要开发，还不如一步开发到位」
>
> 「三处都拦」

The first record notes that each question put to the lane owner also offered 「交给 Jack 裁」, and that it was not taken. Each record says of itself that it answers direction only. The merge stays the acceptance act for the whole record, these three points included.

**What is this repository's half, and what stays in cloud.** The in-product AI runtime is cloud's (cloud ADR-0025; the banner at the top of ADR-0063 says so). The mechanism half of this decision governs open code, so it is recorded here: whether the `agent` type can be authored and overridden, what an authored agent may declare, who may author one, whose authority a run carries, how a run's write is attributed, the contract of the run routes, and the Studio panel that calls them. The commercial half stays in cloud and is not decided here: the run executor (prompt assembly, the model call, the tool loop), the run store, the AI employee list and its console, the chat catalog and its filter, and what the licence layer counts.

## TL;DR

1. **A customer's administrator can build an agent in a package the customer writes.** The `agent` type stops being code-only. What a customer agent may not declare is refused wherever it enters: at publish, at package build and at install ([D1](#d1)).
2. **An agent is still never overridden.** No environment overlay, no declared override in a `.custom` package. A packaged agent is not changed in place, and the platform's own agents stay closed ([D2](#d2)).
3. **A customer agent is not a chat agent.** ADR-0063's two chat products stand as written: the surface binds the agent and the user picks none from a roster ([D1](#d1)).
4. **Only an administrator builds one**, through the metadata authoring door every other type uses ([D3](#d3)).
5. **It is run from the test panel on its own page in Studio**, synchronously, on one record. A draft that is not yet published can be tried there too, preview only. No page gets an AI button ([D4](#d4)).
6. **The run acts as the person who pressed Run.** The agent has no authority of its own ([D5](#d5)).
7. **The platform writes, not the model.** The reply goes to the declared fields of the record the run was given, attributed to the person and to the agent and the run. Every run is recorded, the agent appears in the AI employee list, and a disabled agent does not run ([D6](#d6)).
8. **A background run, which is slice 2's, takes the AI service account and nothing else.** No agent names a user to run as ([D5](#d5)).
9. **Not here:** record triggers, the background executor, the service account's wiring, picking an agent in chat, an AI step in a flow ([Not decided here](#not-decided-here)).

## Context

### What a customer cannot do today

The card's example is an administrator who wants AI to work a record by a fixed instruction: classify a ticket, or write a summary into a field. The platform has no place for that.

- **An agent is defined only in platform code.** The kernel ships two, `ask` and `build`, and ADR-0063 §2 closed `*.agent.ts` to third parties. A package can still declare an agent; nothing runs it, and the lint rule says so.
- **A skill does not fill the gap.** A skill is loaded into a conversation a person opened, with `ask` or with `build`. It has no run of its own, no record it is given, no field it answers into, and no run record. That is ADR-0063 §2's model, and it stays the right one for conversation.

So the gap is not the custom chat persona ADR-0063 refused, and this record does not bring that back. It is a job: a fixed instruction, one record in, its declared fields out, with a name on the write and a record of the run.

### As built {#as-built}

Read on `main` at `3018e1d8`.

- **The registry row.** `packages/spec/src/kernel/metadata-plugin.zod.ts#DEFAULT_METADATA_TYPE_REGISTRY` declares `agent` with `allowRuntimeCreate: false`, `allowEnvironmentOverlay: false`, `supportsOverlay: false`, `supportsVersioning: true` and `executionPinned: true`. The comment above the row says that for agents the code is the record, that no `sys_metadata_history` row is written for one, and ends: "If `agent` is ever OPENED to tenant authoring, this note stops applying: an author-owned definition has no git to fall back on, so opening the type and giving it a real history path are the same piece of work."
- **The flag's name.** `packages/spec/src/kernel/metadata-plugin.zod.ts#allowEnvironmentOverlay` is the flag ADR-0063's follow-up list, and card #40901, call `allowOrgOverride`. It was renamed in protocol 18, when ADR-0131 D6 retired the per-organization axis. One flag, two names; this record uses the current one.
- **The override classification.** `packages/spec/src/kernel/customization-package.ts#OVERRIDE_TYPE_CLASSIFICATION` classifies `agent` as `excluded` on the basis `adr_0126_code_only`. `skill` and `tool` are `excluded` too, on the basis `behavioural_switch_first`.
- **The schema.** `packages/spec/src/ai/agent.zod.ts#AgentSchema` carries, among others, `instructions`, `model`, `surface` (`ask` or `build`), `skills`, `active`, `access` and `permissions`. No key names a record's field to answer into.
- **The lint rule.** `packages/lint/src/validate-ai-agent-authoring.ts#AGENT_AUTHORING_WITHDRAWN` warns on every stack that declares an agent, because the runtime would not run it.
- **Attribution.** `packages/spec/src/kernel/execution-context.zod.ts#performedBy` carries `clientId`, `agentId`, `conversationId` and `confirmationId`, each set by the server and none granting anything. It has no key for a run. ADR-0090 D10's status note of 2026-09-20 reserved room for one.
- **The agent routes.** `packages/spec/src/api/protocol.zod.ts#AiAgentsResponseSchema` and `#AiAgentChatRequestSchema` describe the chat catalog and the chat call. No route runs an agent on a record. The AI service is cloud's. With none mounted, the open edition still answers under `/api/v1/ai/**`: a signed-in caller gets 501, and the agent list answers empty. The catalog's filter and the executor are cloud's and were not read.
- **The agent's page in Studio.** `AgentPreview` (that file was retired by #41899, which made the run surfaces this record adds tabs of the agent's page; see ADR-0146 D1's note of 2026-12-19) was a read-only summary of the draft with a "Try in chat" link. Its header said why it wired in no live call: the draft may name skills the runtime cannot resolve yet, and a call costs money. A flow's page has both a simulator and a list of past runs (`ui/packages/app-shell/src/views/metadata-admin/previews/FlowSimulatorPanel.tsx#FlowSimulatorPanel`, `ui/packages/app-shell/src/views/metadata-admin/previews/FlowRunsPanel.tsx#FlowRunsPanel`).

## Decision

### D1 — An agent may be authored in a customer's own package {#d1}

The card, scope item 1, verbatim: 「agent 不再只走代码，仍不可覆盖（`allowOrgOverride`/环境覆盖保持关）」. This item is the first half; [D2](#d2) is the second.

- **The type opens to authoring.** A package the customer can write may hold items of type `agent`. They are authored as every runtime-creatable item is: saved as a draft and published through the metadata door (ADR-0033), stored with the package, exported and installed with it (ADR-0070). The registry row's `allowRuntimeCreate` becomes `true`. The change is card #40903's.
- **Opening the type and giving it a history are one piece of work.** The registry's own comment set that condition, and it is met in the same change: a publish of an agent writes `sys_metadata_history`, and the History page can roll one back (card #40903, item 2). The comment's "the code is the record" stays true of the platform's agents and stops being true of a customer's.
- **The platform's agents stay platform-owned.** `ask` and `build` are not writable from an environment, and no customer agent takes a name the platform reserves (card #40903, item 3).
- **A customer agent is not a chat agent.** ADR-0063 §1 stands as written: two chat products, each bound by its surface, and no roster a user picks from. A customer agent is not listed in the chat catalog and is not what `app.defaultAgent` names. Skills stay the way a third party extends `ask` and `build`. What changes is that a skill is no longer the only thing a third party authors in the AI domain: an agent is a second one, for a different job.
- **What a customer agent may declare is narrower than the schema.** Card #40903, item 3, has an agent of a non-platform package refused at publish when it takes a platform-reserved name, declares `surface: 'build'`, sets `access` or `permissions`, or names a skill that does not exist or is not an `ask`-surface skill. The reasons are this record's to give. `build` is the authoring product, which changes metadata under its own governance, and a customer-defined author is not what was asked for. `access` says who may chat with an agent and `permissions` names the permission-set capabilities it requires. Card [#40906](https://github.com/objectstack-ai/objectstack/issues/40906) names the one reader of each, both in cloud: the chat door reads `access` and the seat gate reads `permissions`. Both reads are being removed, and this slice gives neither key a reader on the path of a run, so on a customer agent they would be keys that look like permissions and decide nothing. ADR-0049 does not let such a key ride along, and card #40906 retires both. An agent's authority is never a property of the definition that travels in a package ([D5](#d5)).
  > **Note (2026-12-15, card [#41067](https://github.com/objectstack-ai/objectstack/issues/41067); built by PR [#41161](https://github.com/objectstack-ai/objectstack/pull/41161) for [#40906](https://github.com/objectstack-ai/objectstack/issues/40906), merge `d312da972`).** `access` and `permissions` are no longer bounds of a customer agent: card #40906 has retired both keys from the agent schema, as this bullet says it would. The ruling is the maintainer's, on topic objectstack-ai/cloud#5023, dated 2026-11-26. Its words, as PR #41161 records them: 「agent 的 `access`、`permissions`、`surface` 作废」. The cloud topic was not read for this note. `surface` is not touched by that PR and is still a live key. On `main` since PR #41161:
  >
  > - **Both keys are tombstones** (ADR-0049). The strict agent parse refuses each with its own prescription (`packages/spec/src/ai/agent.zod.ts#AgentSchema`), at package build and at publish.
  > - **The bounds judgement no longer names them.** `packages/lint/src/validate-ai-agent-authoring.ts#customerAgentBoundViolations` judges a platform-reserved name, `surface: 'build'` and the skills, and nothing else.
  > - **At install, an older package's agent is converted.** The ADR-0087 D2 entry `agent-access-permissions-removed` deletes both keys from each `agents[]` entry of an artifact whose declared `engines.protocol` floor is below the running spec version, or at or below `19.0.0`, the entry's `retiredAfter` (`packages/spec/src/conversions/entries/19/agent-access-permissions-removed.ts`, `packages/metadata-core/src/artifact-forward-conversion.ts#applyArtifactForwardConversions`). The converted agent is judged like any other. An agent that still carries either key after the conversion is refused in the tombstone's words (`packages/cloud-connection/src/marketplace-install-local-agent-bounds.ts#retiredAgentKeyInstallRefusals`).
  >
  > So an agent that sets either key is still refused at build and at publish, and at install unless the conversion above takes the keys off first. The refusal is the schema's and holds for every agent; it is no longer one of the bounds of [D1](#d1). The schema reading under [As built](#as-built) is of `3018e1d8` and predates the retirement. This bullet and "The bounds hold at every door" below are left as written.
- **The bounds hold at every door.** By the ruling on [point 1](#decided-here), the refusals above hold at publish, at package build and at package install. An agent that publish refuses does not arrive by a package file.
- **New keys.** Card #40902 adds the keys this slice needs to the schema, `description` and `writeBack` among them, and decides each one's shape.

### D2 — An agent is never overridden {#d2}

The second half of scope item 1: 「仍不可覆盖」.

- **No environment overlay.** `allowEnvironmentOverlay` stays `false` on the `agent` row, and so does `supportsOverlay`. ADR-0126 §6 wall 1 is untouched: no behavioural type is forked per environment.
- **No declared override.** ADR-0146's declared override does not apply to an agent. The classification row keeps the disposition `excluded`, and no item in a paired `.custom` package replaces an agent at its name.
- **So a packaged agent is not changed in place.** An agent the platform ships, or one that arrives sealed in an installed package (ADR-0131 D6), is read-only where it is installed. A customer who wants a different one builds a new agent under a new name in a package of their own. An agent in a package the customer writes is edited there directly, which is authoring and not an override.
- **What moved, exactly.** `agent` leaves the code-only class of ADR-0126 and takes the posture ADR-0126 §1.1's table calls tier B, runtime-create only: a brand-new item can be authored, and a packaged one is not customized at all. This record assigns it no customization regime.

### D3 — Only an administrator builds one {#d3}

The card, scope item 2, first clause: 「只有管理员能建」. Card #40903 gives the reading: 「只有管理员（metadata 创作权限）能建」.

- Creating, editing, publishing, rolling back and deleting an agent go through the metadata authoring door, behind the capability that door already asks for (`manage_metadata`, as `packages/spec/src/security/capabilities.ts` declares it). This record adds no capability, no lighter "agent builder" grant and no end-user authoring.
- The door judges the person. The agent being authored grants its author nothing, and an author can give an agent nothing the author does not hold: under [D5](#d5) the agent has no authority at all.

### D4 — It is run from the test panel on its page in Studio, synchronously, on one record {#d4}

The card, scope item 2, second clause: 「运行入口是 Studio agent 编辑页里的测试面板，不是 ADR-0160 D6 所说的页面 AI 按钮（11-27「页面不设自己的 AI 按钮」照旧成立）」.

- **One entry in this slice.** The agent's page in Studio gains a test panel. The administrator picks one record and runs the agent on it. The panel shows the reply and whether it was written. A list of the agent's past runs sits beside it (card [#40905](https://github.com/objectstack-ai/objectstack/issues/40905), which models both on the flow's simulator and runs list).
- **Synchronous.** The call returns when the run has ended. Nothing is queued, and nothing runs after the person has gone. A background executor is slice 2's.
- **No page AI button.** The ruling of 2026-11-27 is untouched. ADR-0160 D7 records it verbatim, 「"页面里加按钮"的需求 作废」, and ADR-0160 D6 states its effect: the shell's 「问 AI」 button is the one entry to the assistant, and no page declares an AI button of its own. This record adds no button to a record page, no action type that runs an agent, and no second entry to the assistant. The test panel is an authoring tool on the agent's own page. It is not a way for the people who work the records to reach the agent.
- **Administrators only.** The panel and the routes behind it are for the people [D3](#d3) lets author the agent (card #40905). In this slice nobody else runs a customer agent.
- **The contract.** Card #40905 declares the two routes in `@objectstack/spec`: a run (`POST /api/v1/ai/agents/:agentName/run`, taking the record's id and a preview-only flag) and the list of runs (`GET /api/v1/ai/agents/:agentName/runs`). The implementation is cloud's. An edition with no AI service answers that the feature is not there (501), and the panel says so in words. An agent can be authored and published on such an edition, and the panel is where its author learns that nothing there will run it, which is the loud signal ADR-0078 asks for.
- **Preview only.** The panel carries a switch, 「只预览不写入」 on card #40905. A run with it on reads, calls the model and shows the reply, and writes nothing. By the ruling on [point 2](#decided-here), a draft that is not yet published can be run this way, and only this way: the administrator sees what the edited agent answers without publishing it, and nothing is written to the record. A run that writes is a run of the published definition.

### D5 — A synchronous run acts as the current user; a background run takes the AI service account only {#d5}

The card, scope item 3, verbatim: 「运行身份：测试面板与同步运行按当前用户；后台运行（第 2 片）只用 AI 服务账号（ADR-0151），不设「指定用户」」.

- **A synchronous run is the person's own act.** The run reads and writes as the signed-in person who started it. Their id is the subject. Their grants, their record rules and their field permissions decide every read and the write. The principal stays a person, nothing is widened for the run, and the agent holds no grant of its own. This is the shape ADR-0090 D10's note of 2026-11-20 records for the in-product AI path: the person writes, and `performedBy` names what acted for them. Card [#40904](https://github.com/objectstack-ai/objectstack/issues/40904) widens the contract text of `performedBy.agentId` so that it covers a run that is not a conversation.
- **Inside the run, the model reads and does not write.** Card #40907 checks both sides: a tool outside the read-only set is refused, and nothing outside the declared fields is written. The one write of a run is the platform's ([D6](#d6)).
- **A background run takes the AI service account, and only that.** A run no signed-in person started, which is slice 2's, acts as an AI service account as ADR-0151 defines it: a registered principal with its own grants under the agent ceiling and its own name on the row. This record fixes that rule and nothing of the wiring. The wiring, and the amendment of ADR-0151 D5 it needs, are slice 2's.
- **No designated user.** No agent names a user to run as. There is no such key on the definition (card #40902: 「不加指定用户字段」), no such parameter on the run route, and no such setting anywhere else. The reasons are this record's:
  - Whoever can edit the agent's instructions would act with the named person's authority. Authoring would become a grant of someone else's rights, and the door of [D3](#d3) does not judge that.
  - The authority would outlive the person's presence. They change position or leave, and the platform would have to rule on what a stored name still means.
  - The row would carry the name of a person who did nothing. Attribution exists to prevent exactly that (ADR-0151 D5: the account is the subject, so its id is the name on the row).

### D6 — The platform writes the reply to the declared fields of one record, attributed; every run is recorded; a disabled agent does not run {#d6}

The card's outcome for slice 1, verbatim: 「管理员在自己的软件包里建 agent，在详情页测试面板对一条记录同步运行（按当前用户权限），平台把结果写回指定字段并署名，每次运行有记录，出现在 AI 员工清单、可一键停用」.

- **One target, declared on the agent.** `writeBack` names one object and one field (card #40902). Publish refuses a target that does not exist or is not a text field (text, textarea or markdown) and says why (card #40902, item 2). A target that cannot be honoured is refused where it is authored and not discovered at the first run (ADR-0078).
- **The platform writes.** When the model has replied, the run door writes the reply into that field of the record the run was given. The model is handed no tool that writes. A run writes one field of one record, or nothing. Text hidden in a record can change what the reply says. It cannot change where the reply is written, and it cannot touch anything else.
  > **Note (2026-12-16, #41534).** This replaces "one object and one field", "not a text field" and "A run writes one field of one record, or nothing" above.
  > - A declared set of targets. `writeBack` names one object and at most five of its fields, each of type
  >   text, textarea, markdown, number, boolean or single-value select. Once built, publish refuses a select that is
  >   multi-value or that declares no inline options, and a number that does not declare both a min and a max.
  >   A select target may narrow the values a run may write.
  > - The platform writes. The model answers with one value per declared field and is handed no tool that
  >   writes. A run writes the declared fields of one record in one write, or nothing: a value the field or
  >   the narrowing refuses fails the run and nothing is written. A text value longer than the field's
  >   maxLength is cut to fit, which this Note decides; no other value is altered.
  > - Who builds it. Card #41535 (spec, lint, trigger, panel) and objectstack-ai/cloud#5805 (runtime).
  >   Until they merge, `main` still refuses all but the three text types.
  > - What record content can do. Text hidden in a record can choose any value the definition allows. It
  >   cannot add a field, write a value outside the allowed set, or touch another record.
  >
  > **Note (2026-12-17, #41499).** For an agent that sets `webSearch`, this adds to "Text hidden in a record can change what the reply says" above and qualifies "it cannot touch anything else": text the run read can leave in a search query. It replaces nothing.
  > - What record content can do. Text hidden in a record, or in anything the run's skills read, can choose
  >   what is searched, and a query can carry text the run read.
  > - What web text can do. A search result is text from the public web. It enters the run and can change
  >   what the reply says, as text hidden in a record can.
  > - What neither can do. Neither can change where the reply is written. The platform writes, and the model
  >   is still handed no tool that writes: the search is the model provider's own tool and reads the web.
  >   The bounds in the Note of 2026-12-16 hold for web text as for record content.
  > - What bounds it, and who builds it. The Note of the same date under [point 6](#decided-here) says both.
  >   No run searches until card #41499 and objectstack-ai/cloud#5791 have merged.
- **Through the ordinary write path, as the person.** By [D5](#d5) the write is the person's own. Field permissions, validation rules and hooks apply to it as to any write of theirs. A refused write is a failed run, and the panel shows the refusal. Nothing is bypassed to make a run succeed.
- **Attributed.** The write carries `performedBy` with the agent's name and the run's id. Card #40904 adds the run id (`performedBy.runId`, in the room ADR-0090 D10 reserved) and carries both to hooks and to the audit row, so an audit reader can tell an agent's run from the person's own edit. The person stays the name on the row. The agent and the run are provenance, and they grant nothing.
- **Every run is recorded.** A run leaves a record of who started it, on which agent and which record, when, how it ended and whether it wrote. The store is cloud's. The contract for reading it is the runs route of card #40905.
- **On the AI employee list, and disabled in one action.** A customer agent appears in the AI employee list of cloud's console and can be disabled there. A disabled agent refuses to run from every entry, the test panel included (card #40907 checks the refusal). This holds for every customer agent, an agent sealed in an installed package included: by the ruling on [point 4](#decided-here), slice 1 builds one disable switch that works for all of them, so 「可一键停用」 has no exception. Where the switch is stored is not ruled, and this record does not choose.

## Not decided here {#not-decided-here}

The card, scope item 4, verbatim: 「写明不在本 ADR：记录触发、后台执行器、服务账号接线、聊天选 agent、流程 AI 步骤」.

- **Record triggers.** Running an agent because a record was created or changed is slice 2's (card [#40913](https://github.com/objectstack-ai/objectstack/issues/40913) and the record it drafts).
- **The background executor.** Queueing, retries and loop guards are slice 2's. In this record nothing runs unless a person is waiting for the answer.
- **The service account's wiring.** Which account a background run takes, how it is provisioned and keyed, and the amendment of ADR-0151 D5 are slice 2's. [D5](#d5) fixes the rule only.
- **Picking an agent in chat.** ADR-0063 §1 governs, and until a record says otherwise no customer agent is offered in chat. Card #40903 carries the sequencing that keeps it so: cloud does not move its pin of this repository past that card's merge until objectstack-ai/cloud#5683 has merged.
- **An AI step in a flow.** A flow node that calls a model is its own decision.

Also outside this record:

- The executor's internals: how the prompt is assembled, which read tools the model gets, which model runs, and what quota or licence a run consumes. They are cloud's.
- The run store's shape and retention. They are cloud's, bound by [point 7](#decided-here).
- Whether `writeBack` is required, and what a run does for an agent that declares none. The key's shape is card #40902's.
  > **Note (2026-12-15, card [#41067](https://github.com/objectstack-ai/objectstack/issues/41067); built by PR [#41063](https://github.com/objectstack-ai/objectstack/pull/41063) for [#40905](https://github.com/objectstack-ai/objectstack/issues/40905), merge `bd0b8543`).** This item is answered. The lane owner ruled fork F6 of card #40905 on 2026-12-12 at 14:03:39Z, on the decision card 「AI 员工还没设「写回字段」时，管理员能不能先试跑？」, verbatim: 「不能，提示先设写回字段」 (ruling record [`7652931504`](https://github.com/objectstack-ai/objectstack/issues/40905#issuecomment-7652931504)). `writeBack` stays optional on the agent (`packages/spec/src/ai/agent.zod.ts#AgentSchema`). What a run does for an agent that declares none is in the contract of the run route: when the definition the run executes, the published one or the saved draft, declares no `writeBack`, the run is refused before the model is called, 409 `RESOURCE_CONFLICT` with the reason `agent_has_no_write_back`, and a preview-only run is refused too. So every run record names a `field` (`packages/spec/src/api/ai-agent-run.zod.ts#AiAgentRunRefusalReasonSchema`, `#AiAgentRunSchema`). The contract is this repository's. The route's producer is cloud's and was not read for this note. The item above is left as written.
- The future of the `surface` key. Card #40906 leaves it to the line that retires `build`.
- Where the disable switch is stored. [Point 4](#decided-here) rules that slice 1 builds the switch for every customer agent. The store is not ruled.
- A button on the record page. It was ruled out on 2026-11-27 and is not deferred.

## Decided here where the rulings were silent (for the maintainer's merge) {#decided-here}

Card #40901 does not state the points below, or states the outcome without the mechanism. The independent review of this draft read points 1, 2 and 4 as going past the rulings and the records cited, and they were put to a ruling before the merge. All three have been ruled by the lane owner, to whom the assignment of 14:49Z gave slice 1. Each now cites its ruling record on card #40901 and quotes the lane owner's words apart from the record's reading of them. Points 2 and 4 are changed by their rulings, and point 1 is adopted as drafted. The review read points 3, 5, 6 and 7 as inside the rulings and the records cited. Each of those gives the reading this draft recommends and why, and the merge adopts it or strikes it.

1. **One rule at every door.** *Ruled 2026-12-11 by the lane owner ([ruling record 7637148428](https://github.com/objectstack-ai/objectstack/issues/40901#issuecomment-7637148428) on card #40901, which replaces the point 1 entry of [record 7636660212](https://github.com/objectstack-ai/objectstack/issues/40901#issuecomment-7636660212)).* The lane owner's words, typed in order at 22:16:07Z and at 22:32:30Z: 「不考虑历史数据，打包也拦是不是更合理」, then 「三处都拦」. They replace the choice made at 22:12:53Z, 「发布和安装拦，打包只提醒」. The text of the option named 「三处都拦」, verbatim: 「最严。但今天能正常打包的旧包只要带了违规 AI 员工就打包失败，等于推翻此前「打包只提醒」的裁定。」 The point is adopted as drafted. The bounds of [D1](#d1) are judged on the agent, however it was authored: built in Studio and published, written in a package's source and built, or arriving in an installed package. Card #40903 words its refusal as happening at publish. By the ruling the same refusal holds where a package is built and where one is installed, and the lint rule reports the refused cases at authoring time and stops warning on every declared agent. Otherwise an agent Studio refuses, a `build`-surface one for instance, would still load from a package file. A package that builds today with a refused agent stops building. The ruling sets existing packages aside in its own words, 「不考虑历史数据」. The record states two things the build door owes. First, the platform's own packages legitimately declare `ask` and `build`, so the build check must tell a platform package from a customer package. The lint rule's header says it cannot do that today by reading the stack alone, and gives that as its reason for warning where it could fail (`packages/lint/src/validate-ai-agent-authoring.ts`). Second, the ruling overturns the warning tier ruled on issues #6041 and #14461 for one limb only, the declaration of an agent: a declared agent that [D1](#d1) refuses fails the build. The other limb of those rulings, the value of `app.defaultAgent`, was not asked about and is not touched. It stays a warning.
2. **A draft can be tried, preview only; a run that writes is of the published definition.** *Ruled 2026-12-11 by the lane owner ([ruling record 7636681861](https://github.com/objectstack-ai/objectstack/issues/40901#issuecomment-7636681861) on card #40901, which replaces the point 2 entry of [record 7636660212](https://github.com/objectstack-ai/objectstack/issues/40901#issuecomment-7636660212)).* The lane owner's words, typed at 22:15:18Z: 「如果第二片反正要开发，还不如一步开发到位」. They replace the choice made two minutes earlier, at 22:13:12Z, 「只试已发布，第二片补草稿」, which would have left draft testing to slice 2. What follows is the decision thread's reading of those words, as the record labels it, told to the lane owner in the same thread. Testing a draft is built in slice 1 and not deferred. Its shape is the one the question had offered, verbatim: 「草稿可试，但只预览不写入」, 「管理员改完不发布就能看 AI 的回答，不写进记录。Jack 那边的运行接口要多做读草稿，第 1 片工期变长。」 A run that writes is still a run of the published definition, so every write points at a definition History holds. This point as first drafted said that a draft which is not yet published is not run. That sentence is struck to the extent of the ruling. The ruling adds to the slice: the contract of the run route (card #40905) and its cloud half gain the draft run. Four things about a draft run are not ruled. This record decides none of them, and they are the contract's to state:
   - How the route is asked for the draft.
   - What a draft run answers when the draft names a skill the runtime cannot resolve yet, which is the reason the page gives for wiring in no live call today.
   - Which of the bounds of [D1](#d1) hold a draft run. A draft has passed none of the three doors of point 1: it was not published, built or installed. By this ruling it can still be run, and the run reads a record and calls the model with whatever the draft declares, a `build`-surface skill for instance.
   - Whether the record of a draft run shows that the draft, and not the published definition, was run.
3. **A test is a run.** There is no separate simulation path. The panel calls the one run route, and a test appears in the runs list like any other run. A preview-only run is recorded too, marked as having written nothing: the model was called, record content went to the model's provider, and cost was spent.
4. **One disable switch for every customer agent, built in this slice.** *Ruled 2026-12-11 by the lane owner ([ruling record 7636660212](https://github.com/objectstack-ai/objectstack/issues/40901#issuecomment-7636660212) on card #40901).* The lane owner's words, at 22:13:54Z: 「现在就做统一停用开关」. The text of the option so named, verbatim: 「所有 AI 员工含安装包带来的都能在清单里一键停用，兑现卡面承诺。框架和 Jack 那边各要加开关，第 1 片变大。」 Slice 1 builds one disable switch that works for every customer agent, an agent sealed in an installed package included, so 「可一键停用」 in [D6](#d6) holds without exception. This point as first drafted recommended disabling through the definition's own `active: false`, which left a sealed agent with no switch until slice 2. It is struck. Where the switch is stored is not ruled, and this record does not choose. Whatever store is chosen, [D2](#d2) stands beside it: no overlay of the `agent` type is opened to carry the switch. The ruling adds work in this repository and in cloud. No card of slice 1 carried that work when the ruling was recorded, and card [#41034](https://github.com/objectstack-ai/objectstack/issues/41034) carries it since.
5. **The classification's basis promises no override door.** Card #40903 aligns the agent's classification row with the skill's. This record decides the disposition, `excluded`, and charters no override door. The skill's basis, `behavioural_switch_first`, says that a ledger switch lands first and an override door opens later. If the agent's row takes that basis, neither half of the sentence is a promise of this record.
6. **An AI author may draft an agent; a person publishes it.** Once the type is runtime-creatable, the draft door takes an agent draft from an AI author as it does for any type, whether the in-console `build` assistant or an external AI over the MCP draft door. This record adds no lock for it. The MCP draft door already asks that the person behind the AI hold the authoring capability (`packages/runtime/src/domains/mcp-authoring.ts`), a draft is not a publish, and the person who publishes is judged by [D3](#d3). An agent is no more dangerous to draft than a flow: under [D6](#d6) a run writes the declared fields of one record.
   > **Note (2026-12-17, card [#41499](https://github.com/objectstack-ai/objectstack/issues/41499)).** Once an agent sets `webSearch`, a run has one more outbound channel: the model writes search queries from what the run reads, the record and whatever its skills read, and the model provider runs them as web searches, so that text leaves the model call. `webSearch` is the per-agent switch for the model provider's own web search. Card #41499 carries the spec key and objectstack-ai/cloud#5791 the runtime, and no run searches until both have merged. The switch is off by default. An AI author can draft an agent with it on, and the person who publishes the agent decides whether it stays on, judged by [D3](#d3). Until it is published, the draft runs only when an administrator tries it in the test panel ([D4](#d4)). The run record keeps a count of searches (`webSearches`) and never the queries or the results. That is this record's reading of [point 7](#decided-here), not its letter: point 7 names record content and a reply made from it, and names no query. A query is made from record content, and a result answers a query, so neither is kept. Whether a run can search is decided at run time, by the deployment's AI settings and the provider of the model. By card #41499 a run the environment cannot give a search is refused (`web_search_unavailable`), not run without one, and by card [#41708](https://github.com/objectstack-ai/objectstack/issues/41708) a background run is skipped with the same reason. What record content and web text can then do is in the Note of the same date under [D6](#d6). The point above is left as written.
7. **A run record is not a second read path.** What the run store keeps is cloud's. One rule binds it: reading a run, in the runs list or anywhere else, never shows record content, or a reply made from it, to a reader the record's own permissions would refuse. The list can always say who ran which agent on which record, when, how it ended and whether it wrote. The reply is read in the field it was written to, under that field's permissions.

## Alternatives considered

- **Keep the type closed and deliver the job as a skill.** A skill is the right tool for a conversation and has no run of its own: no record it is handed, no field it answers into, no run record, no line in the AI employee list. Stretching it to carry those would make a second kind of skill under the first one's name.
- **A new metadata type beside `agent`.** It would leave ADR-0063 §2 untouched. It would also repeat the agent's schema (instructions, model, skills), and the AI employee list would have to join two types. The card names the type: 「agent 不再只走代码」.
- **Let the customer adjust `ask` by overlay.** This is the fork ADR-0126 §6 wall 1 refuses for every behavioural type, and [D2](#d2) keeps the refusal. An upgrade of the platform's agent would then meet a customer's edit of it.
- **A button on the record page.** Ruled out on 2026-11-27 (ADR-0160 D7). Slice 2 reaches the records people work through a trigger, not through a button.
- **A designated user on the agent.** Refused by the ruling; [D5](#d5) gives the reasons. Twenty, the open-source CRM read as a design reference, admits a run "as" a named member when an application's token asks for it, and then has to state who may ask and what happens to a run whose member has left. With no such setting, neither question arises here.
- **Authority on the definition.** Twenty gives an agent a role of its own for runs nobody attends. Here an agent's own authority exists only for a background run, and it sits on a registered principal (ADR-0151), never on a definition that travels in a package. A synchronous run has a person present, and that person's authority is the right bound.
- **A simulator separate from the run door.** A flow's simulator walks the graph in the browser with its side effects mocked, which is right for a deterministic graph. An agent's behaviour is the model's reply, so a simulation that does not make the call tests something else. Twenty runs a test through its ordinary run path and lists it with the other runs; [point 3](#decided-here) takes the same shape.
- **Let the model write with a tool.** The model could be handed an update tool and trusted to write the right field. Then where a run writes would be a property of the prompt, and record content can argue with a prompt. One platform write to a declared field can be checked without reading the reply.

## What builds on this

Slice 1, in this repository. Cards #40902, #40903 and #40904 wait on this record, and card #40905 waits on #40902.

| Card | What it carries |
|:--|:--|
| [#40902](https://github.com/objectstack-ai/objectstack/issues/40902) | The schema: `description`, `writeBack`, a default for `role`; the publish refusal of a bad write-back target; the form loses its `surface`, `access` and `permissions` controls. |
| [#40903](https://github.com/objectstack-ai/objectstack/issues/40903) | The registry row opens (`allowRuntimeCreate: true`, overlay flags unchanged); the classification row; history on publish and rollback; the publish refusals of [D1](#d1); administrators only; the lint rule and the text of `skills/objectstack-ai`. |
| [#40904](https://github.com/objectstack-ai/objectstack/issues/40904) | Attribution: `performedBy.runId`, the hook and audit carriers, the widened contract text of `performedBy.agentId`. |
| [#40905](https://github.com/objectstack-ai/objectstack/issues/40905) | The contract of the run route and the runs route; the test panel and the runs list in Studio. |
| [#40906](https://github.com/objectstack-ai/objectstack/issues/40906) | Retiring `access` and `permissions` from the agent schema under ADR-0087. |
| [#40907](https://github.com/objectstack-ai/objectstack/issues/40907) | The security checklist: a tool outside the read-only set, a write outside the declared fields, instructions injected through record content, a field the runner cannot read, a run after disabling, a run by someone who is not an administrator. Item 7 of card #41499 adds the entries for an agent that sets `webSearch`. |
| [#41535](https://github.com/objectstack-ai/objectstack/issues/41535) | The [D6](#d6) Note of 2026-12-16 (card #41534): `writeBack` as a set of up to five fields, the publish refusals, the lint rule, the trigger and the test panel. The runtime write is objectstack-ai/cloud#5805. |

In `objectstack-ai/cloud`, as the cards above name them and not read by this lane: the implementation of the run route and the runs route, the write-back included (cloud#5687, cloud#5688), the change that keeps a customer agent out of the chat catalog (cloud#5683), the two reads card #40906 waits for (cloud#5682, cloud#5690), and the acceptance script for the whole slice (cloud#5691).

Added by the rulings on [points 1, 2 and 4](#decided-here):

- The refusals of [D1](#d1) at package build and at package install, beside publish. Card #40903 carries the lint rule, which has to tell a platform package from a customer package before it can fail a build.
- The draft run, which the contract of card #40905 and its cloud half gain, with the four things [point 2](#decided-here) leaves to that contract.
- The disable switch for every customer agent, which needs work in this repository and in cloud. Card [#41034](https://github.com/objectstack-ai/objectstack/issues/41034) carries it; where the switch is stored is that card's first question.

Slice 2: card #40913 drafts the record for triggers, dispatch and the loop guard, and amends ADR-0151 D5 for the background identity [D5](#d5) names.

## Consequences

**What this gives**

- A customer's administrator can build the job the card describes, and slice 2 has something to trigger.
- One authoring door and one history for agents, as for every other authored type. An agent exports and installs with its package.
- No new principal and no new capability in this slice. A run is a person's own act with a name for what helped.
- The write is narrow enough to check: a declared set of fields, one record, written by the platform.
- An administrator can see what an edited agent answers before publishing it, and every customer agent can be disabled in one action, an agent that arrived in an installed package included ([points 2 and 4](#decided-here)).

**What it costs, and what to watch**

- ADR-0063's sentence that skills are the only third-party extension primitive is now read with a note. The text of `skills/objectstack-ai`, the registry comment and the lint rule's header say the old thing until card #40903 rewrites them.
- The two repositories must land in order. If cloud picks up the opened type before its chat catalog change, a customer agent shows up in chat, which nothing here decided. Card #40903 carries the constraint.
- On an edition with no AI service an agent can be authored and cannot be run. The test panel is where that is said.
- An administrator's test writes real data to a real record unless the preview-only switch is on. The panel has to make the switch's state hard to miss (card #40905 owes a mock-up before code).
- Every run, a preview included, sends record content to a model provider. What the model can see is bounded by what the person running it can read ([D5](#d5)), and card #40907 checks that a field they cannot read does not leak. When the agent sets `webSearch`, the model also writes search queries from what it sees, and the provider runs them as web searches ([D6](#d6), Note of 2026-12-17).
- The rulings on [points 2 and 4](#decided-here) make the slice larger. The run route and its cloud half also run a draft, preview only. One disable switch for every customer agent, an agent sealed in an installed package included, is built in this slice, in this repository and in cloud (card #41034). Where the switch is stored is still open.
- By the ruling on [point 1](#decided-here), a package that builds today with an agent [D1](#d1) refuses stops building. Before the build check can fail anything it has to tell a platform package from a customer package, because the platform's own packages declare `ask` and `build`. The warning on a value of `app.defaultAgent` is not changed.

## References

- Card [#40901](https://github.com/objectstack-ai/objectstack/issues/40901); topic objectstack-ai/cloud#5023 and its comment 7623946130, as the card names them.
- [ADR-0063](./0063-two-kernel-agents-skills-are-the-extension-primitive.md), [ADR-0126](./0126-packaged-metadata-customization-model.md) and [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md), each amended by a dated note.
- [ADR-0005](./0005-metadata-customization-overlay.md), [ADR-0033](./0033-ai-assisted-metadata-authoring.md), [ADR-0049](./0049-no-unenforced-security-properties.md), [ADR-0064](./0064-tool-scoping-to-agent.md), [ADR-0070](./0070-package-first-authoring.md), [ADR-0078](./0078-no-silently-inert-metadata.md), [ADR-0087](./0087-metadata-protocol-upgrade-contract.md), [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D10, [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6, [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md), [ADR-0160](./0160-record-scoped-ai-inquiry.md) D6 and D7.
- Design reference: twentyhq/twenty, read at commit `949a75a3` for how it models customer-built agents (the definition, the run record, the test form, the run-as rule and the agent's role). It is licensed AGPL-3.0. No code and no text is taken from it; ideas only, restated in this repository's contracts. The pull request that adds this record lists the files read and what was taken from each.

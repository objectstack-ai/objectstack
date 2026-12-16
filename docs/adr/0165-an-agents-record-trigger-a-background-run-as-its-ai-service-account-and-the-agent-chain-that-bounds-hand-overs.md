# ADR-0165: An agent's record trigger — what fires it, what the dispatch promises, a background run as its AI service account and as no one else, and the agent chain that lets one agent's write start another inside three bounds

**Status**: Proposed (2026-12-11) — draft. `docs/adr/**` is a Tier H governed surface: the maintainer's merge adopts this record, and until then every decision below is a proposal. **This record declares; it implements nothing**: no schema, no code, no changeset. Each mechanism is a card of slice 2 ([Implementation split](#implementation-split)). It follows the slice-1 record of the same topic, [ADR-0164](./0164-customer-agents.md), which merged on 2026-12-12, and it takes the next number after that record's.

- **Date**: 2026-12-11
- **Card**: [#40913](https://github.com/objectstack-ai/objectstack/issues/40913) (p2, `area:ai`), slice 2 of the customer-defined agent topic objectstack-ai/cloud#5023.
- **Decided by**: two people, and this text keeps their words apart. "The maintainer" is the person the card quotes as Jack, on the cloud#5023 thread. "The lane owner" is the person the ruling records name as os-elon-musk, to whom the maintainer gave slice 1, and the framework half of slice 2 with it, as the slice's cards record. The lane owner's rulings answer direction. As each ruling record says, they are not the approval of the merge. The scope is the maintainer's, in the words card #40913 records from the cloud#5023 thread: on 2026-12-11 at 14:39Z 「都同意」, on the proposal and the scope of slice 2 (comment 7623946130); at 15:02Z, on a decision card, 「只给付费套餐」 (comment 7624592833); at 15:06Z 「第 2 片 也应该拆卡吧」. The cloud thread could not be read from where this draft was written, so the quotations are the card's. Those words fix the scope: a record trigger, a background run as an AI service account with no designated user, a guard against loops, and a paid-plan gate. The key names and the rules below are this record's proposals inside that scope. [Points that go past the card's words](#points-that-go-past-the-cards-words) lists every place the text settles something the card does not say. The rulings recorded on the card itself are all the lane owner's; each decision card also offered to hand the question to the maintainer, and that option was not taken. Two were recorded on 2026-12-11: record 7636830308, 「人审批后可以触发」, and record 7636852166, 「允许，加接力上限和限速」. They replace the first draft's loop rule and put an agent that starts an agent inside this slice. A correction record on the card, 7638803221, says how the two read together: the chain's count restarts at a person's decision. It records no new word of the lane owner. A third ruling by the lane owner, record 7640870663 on 2026-12-12, 「登录和邮件链接算，密钥不算」, says which decisions are a person's. [D6](#d6) carries all of them.
- **Builds on**: [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md) (the AI service account); [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D10 (agent rules 1–5, and the 2026-09-20 status note that reserves `performedBy` room for a run id); [ADR-0118](./0118-non-user-actor-contract.md) D5 and D6 (no actor-kind column, no polymorphic actor); [ADR-0041](./0041-flow-trigger-family.md) (the trigger family whose record-change trigger this reuses); [ADR-0043](./0043-actionable-approval-links.md) (the action link, which the third ruling counts as a person's decision); [ADR-0073](./0073-automation-execution-identity.md) (the identity of a flow run, unchanged); [ADR-0032](./0032-unified-expression-layer.md) §1c (a predicate that cannot be evaluated is a fault, never a pass); [ADR-0049](./0049-no-unenforced-security-properties.md) (a declared key lands with the code that enforces it); and the slice-1 record of this topic, [ADR-0164](./0164-customer-agents.md) (card objectstack#40901). Three of [ADR-0164](./0164-customer-agents.md#decided-here)'s points were ruled on its card on 2026-12-11, and this text reads all three: point 1 (ruling record 7637148428, 「三处都拦」), point 2 (ruling record 7636681861) and point 4 (ruling record 7636660212, 「现在就做统一停用开关」).
- **Amends**: ADR-0151 D5 and its Non-goals, by two notes dated 2026-12-11 in that record. See [D5](#d5) and [D4](#d4).
- **Leaves unchanged**: the rest of ADR-0151 (the account row, no session ever, its own grants under the agent ceiling, keys minted by a person, the lifecycle, what the licence layer counts); ADR-0090 D10's rules; ADR-0073's automation principal; the meaning of `performedBy` as a performer who is not the subject of the write.
- **Inputs**: the tree was read on `main` at `3018e1d8`. The slice-1 record was read as its draft stood at `1882e328`, and it merged with that text as [ADR-0164](./0164-customer-agents.md) (merge `823adbde`). At the merge of `main` at `e460caf0` into this branch the 25 cited files were compared with what was read: one changed, in a function this record does not cite.
- **Consumers**: `@objectstack/spec` (the agent's `trigger` key, the dispatcher contract, one envelope key and its hook face); `@objectstack/trigger-record-change` (the hook registration the agent trigger reuses); `@objectstack/objectql` (the provenance copy); `@objectstack/service-automation` (carrying the marker through a flow run); `@objectstack/core` (the in-process entrance); `@objectstack/plugin-audit` (no new column); and in `objectstack-ai/cloud` the dispatcher's host: the queue, the run, the model calls, the plan gate and the budget.

---

## Provenance

- **The requirement** is cloud#5023, the customer-defined agent topic. Slice 1 lets an administrator write an agent and run it by hand in a test panel. Slice 2 lets a record start it. The card's own example: a support ticket is created, and within a minute the agent has written its summary and its category into the ticket.
- **Which half lives here** (Prime Directive #13). This record is the mechanism half, in the repository whose code it governs: the key an author writes, when a save fires it, what the hand-over to a runner promises, which identity a background run has, how its writes are signed, and how a loop is stopped. The commercial half stays in cloud#5023 and its cards: the runner itself, the model calls, the budget a background run spends (kept apart from people's conversation quota), and the plan gate. 「只给付费套餐」 is a commercial rule. Open code enforces none of it. Open code only makes it enforceable: with no runner registered, no trigger is bound ([D3](#d3)).
- **Acceptance of the slice as a whole** is the script on objectstack-ai/cloud#5701, as the card names it.

## TL;DR

1. **An agent gains `trigger: { on, condition? }`.** `on` is `create`, `update` or `write`. The object is not a key: it is the object the agent writes its answer back to. See [D1](#d1).
2. **A save fires the trigger only after seven checks**, and an edit that changed nothing but the agent's own write-back field set never fires it. An agent that slice 1's disable switch has turned off fires nothing, an agent sealed in an installed package included. See [D2](#d2).
3. **The save never waits for the model.** The hook hands a small message to a dispatcher after the save commits, and returns. The message carries ids, not the row. A dispatcher that fails or refuses never fails the save. With no dispatcher, which is the open edition, nothing is bound and the server says so once. See [D3](#d3).
4. **A background run is an AI service account, and only that.** No key names a person to run as, and the entrance refuses a person's id. The platform enters the account's identity in process: no session, no key, no HTTP route. A suspended or retired account runs nothing. See [D4](#d4).
5. **The account's write names the agent and the run**: `performedBy: { agentId, runId }`. ADR-0151 D5 refused a `performedBy` that names the account, and that refusal stands. See [D5](#d5).
6. **One agent's write may start another agent, inside three bounds.** An agent does not start itself again; a chain of agent runs stops at a cap; runs on one record are rate-limited. A refused run is recorded with its reason. One envelope key, `agentChain`, travels with the write through hooks and flows, and the bounds read it. A person's decision in a paused flow ends the chain, and the count restarts: that is ruling record 7636830308, as correction record 7638803221 reads it. The cap (5), the rate (5 runs of one agent on one record in 15 minutes) and where a refusal is shown are this draft's proposals. A decision made in a signed-in session or through an action link is a person's. One made with a person's API key is not, and keeps the chain (ruling record 7640870663). No bound limits a chain that spreads across records: the host's budget is the only stop there. See [D6](#d6) and [Consequences](#consequences).
7. **Not in this slice**: scheduled triggers, a flow step that runs an agent, a record-page button, picking a customer agent in chat. An agent that starts an agent was on the card's list of what is out, and is in by ruling. See [D7](#d7).

## Context

### What exists, as measured

Read on `main` at `3018e1d8`.

- **An agent definition has no trigger and no write-back.** `packages/spec/src/ai/agent.zod.ts#AgentSchema` is a strict object with `name`, `role`, `instructions`, `skills`, `active` and a few more keys. Slice 1 adds `writeBack: { object, field }` (objectstack#40902) and lets an administrator create an agent at run time (objectstack#40903). Neither is on `main` yet.
- **The record-change trigger already does the hook half.** `packages/triggers/trigger-record-change/src/record-change-trigger.ts#RecordChangeTrigger` registers engine hooks for a flow, one package id per flow so they are removed together. Its handler returns early when the write carries `skipTriggers`, returns early when the written object's package is disabled, builds `record` and `previous` snapshots, and runs the flow inline. A flow failure is logged and swallowed: it never breaks the save. Its event words are `packages/spec/src/automation/record-change-trigger-events.ts#recordChangeTriggerHookEvents`.
- **An `after*` hook runs inside the unit of work, before the commit.** The engine states it as a rule: the handler may rely on "the write has been requested and will happen unless this unit of work is undone", not on "the write happened" (`packages/objectql/src/engine-top-level.ts#HookHandler`). The engine also holds the opposite arrangement, for a hook declared `async: true`: its body starts once the unit commits, and does not run when the unit rolls back (`packages/objectql/src/unit-detach.ts#runOutsideOpenUnitsOnCommit`).
- **A flow's start condition is evaluated by the automation engine**, over the `record` and `previous` roots, and a condition that cannot be evaluated throws (`packages/services/service-automation/src/dag-traversal.ts#startConditionHolds`, `#evaluateCondition`).
- **`performedBy` has two producers, and neither is an agent run.** `packages/spec/src/kernel/execution-context.zod.ts#performedBy` holds `clientId`, `agentId`, `conversationId` and `confirmationId`, and requires `clientId` or `agentId`. The `/mcp` OAuth door sets `clientId`; the in-product chat sets `agentId` beside the conversation. The room for a run id is reserved and not named. Slice 1 names it `runId` (objectstack#40904).
- **An AI service account carries no `performedBy`.** ADR-0151 D5 refuses one that names the account, for three reasons, and says an agent that is its own subject "records itself as `user_id`, and nothing else".
- **The audit writer has one rule for a performer.** `packages/plugins/plugin-audit/src/audit-writers.ts#auditPerformerMetadata` writes `performed_by` from `clientId`, else from `agentId`, and writes `on_behalf_of` from the row's own `user_id`.
- **A flow does not carry a performer onto its writes.** `packages/services/service-automation/src/runtime-identity.ts#runPerformedBy` answers only beside a delegation, and only with an OAuth `clientId`. So a record a flow writes because an agent's write started that flow says nothing about the agent.
- **The envelope already has a causal key for flows.** `packages/spec/src/kernel/execution-context.zod.ts#flowRunId` and `#flowRootRunId` are flat, server-constructed and provenance only. The engine copies them to hooks through a closed list (`packages/objectql/src/engine-execution-plumbing.ts#buildProvenance`, `packages/spec/src/data/hook.zod.ts#provenance`). The automation engine carries them through a pause and into `subflow` and `map` children (`packages/services/service-automation/src/runtime-identity.ts#SeededRunContext`, `#resolveRunDataContext`). The platform's own system api takes both off (`packages/objectql/src/engine-scoped-context.ts#platformSystemApi`), because a row the platform writes for itself is not the run's row.
- **A paused flow already tells a person's decision from a timer.** The engine moves a run to a decider only when the service that authenticated and recorded a decision names one. An SLA auto-decision, a wait timer, a screen's continuation and every engine-built continuation name none, and leave the run's context as it was (`packages/services/service-automation/src/run-resume.ts#resolveDecisionSegmentContext`).
- **A decision arrives through two doors, and the envelope does not say which credential admitted it.** The approve and reject routes resolve their caller through the shared request identity, which admits an API key as it admits a session (`packages/rest/src/approvals-routes.ts#registerApprovalsEndpoints`, `packages/core/src/security/request-execution-context.ts#resolveRequestExecutionContext`). A key resolves to the person who holds it: a human principal, with no delegation. The admission knows which credential it was (`packages/core/src/security/request-execution-context.ts#RequestAdmission`), and the envelope does not carry it. One door that needs the fact is told at admission, and refuses a key on it (`packages/core/src/security/api-key-management-credential.ts#apiKeyManagementCredentialRefusal`). The other door is the action link of [ADR-0043](./0043-actionable-approval-links.md): the token is the only credential, opening the link only shows a page, and the page's `POST` decides as the approver the token is bound to (`packages/runtime/src/domains/approvals.ts#handleApprovalsActRequest`).
- **An account's authority is resolved from its row on every request.** `packages/core/src/security/resolve-authz-context.ts#resolveUserAuthzGrants` reads the user row, reports the kind, and raises `AuthzStoreUnavailableError` when a store cannot be read. `packages/core/src/security/user-ban.ts#isUserBanInForce` is the one suspension predicate. The ceiling is applied at evaluation (`packages/plugins/plugin-security/src/agent-ceiling-clamp.ts#clampPermissionSetToAgentCeiling`). Today the only way in for an account is one of its keys.
- **A service that open code declares and another host implements has a precedent.** `packages/spec/src/contracts/cloud-binding-service.ts#ICloudBindingService` is a named slot (`#CLOUD_BINDING_SERVICE`), and a reader treats an absent service as "not bound".

### What is missing

Four things, and each is a decision below: a key that says when an agent runs by itself; a hand-over that keeps the model out of the save; an identity for a run nobody is signed in for; and a way to know that a write came, directly or through a flow, from an agent run.

## Decision

### D1 — The `trigger` key {#d1}

```ts
// Illustration only. The schema is objectstack#40914's.
trigger: {
  on: 'create' | 'update' | 'write',
  condition: "record.status == 'open' && previous.status != 'open'",  // optional
}
```

- **One optional trigger per agent.** An agent without it never runs in the background.
- **The object is not a key.** The trigger watches the agent's write-back object, the one slice 1's `writeBack: { object, field }` names. A `trigger` on an agent with no `writeBack` is refused at the three doors where [ADR-0164](./0164-customer-agents.md#decided-here)'s point 1 holds a definition's bounds: publish, package build and package install. The product of this slice is one sentence: a record is saved, and the agent writes its answer into a field of that same record. Watching one object and writing to another is not in this slice.
- **`on` has three words.** `create` fires after an insert, `update` after an update, `write` after either. They are the record-change trigger's own words without the phase. An agent trigger is after-phase only: a model call never sits in front of a save. There is no `delete`: a deleted record has no field to write back to.
- **`condition` is CEL over `record` and `previous`**, the two roots a record-change flow's start condition reads, with the same meaning.
- **The key lands with its reader** (ADR-0049). Until objectstack#40914 ships both in one change, `AgentSchema` stays strict and refuses the key.
- **A trigger grants nothing.** What a run may read and write is its account's ([D4](#d4)).

### D2 — When a save fires the trigger {#d2}

A save of a record of the agent's object fires the trigger when every line below holds. Line 1 and the definition's part of line 2 are settled when the trigger is bound. The rest are asked on each save, in this order.

1. **A dispatcher is registered** ([D3](#d3)). Without one the trigger was never bound.
2. **The agent is published, active and not disabled.**
   - *Published.* Only a published definition's trigger is bound. By [ADR-0164](./0164-customer-agents.md#decided-here)'s point 2 a draft can be tried in the test panel in preview only, and a draft binds nothing.
   - *Active.* `active: false` in the definition unbinds its trigger. That key is the author's, and an agent sealed in an installed package cannot have it changed.
   - *Not disabled.* [ADR-0164](./0164-customer-agents.md#decided-here)'s point 4 builds one disable switch for every customer agent, an agent sealed in an installed package included, and a disabled agent refuses to run from every entry. A trigger is an entry, so a disabled agent's trigger fires nothing. This is the stop an administrator has for the trigger of a sealed agent. The switch is not the definition's `active` key, and no overlay of the definition carries it: it is stored outside the definition, and where is not ruled. Card objectstack#41034 builds it. Whether turning it off unbinds the trigger or the hook asks on each save follows from that store, and is objectstack#40914's to settle with that card. Either way the host asks again at the start of a run ([D3](#d3)).
3. **The write does not ask for suppression.** `skipTriggers` or `skipAutomations` on the envelope silences it, as each silences a flow (`packages/spec/src/kernel/execution-context.zod.ts#skipTriggers`, `#skipAutomations`). A seed replay and an import with automations switched off start no agent.
4. **The object's package is not disabled**: the question the record-change trigger already asks.
5. **For an update, something outside the write-back field set changed.** A field has changed when its value in the written record differs from its value in the pre-image the hook is handed. Fields the platform stamps are not counted: a field declared `readonly` and `system` together, which covers the audit stamps (`packages/spec/src/data/injected-system-column-provenance.ts#AUDIT_FIELD_DEFS`). So an edit that touched only fields of the write-back field set starts no run, whoever made it. A person who corrects the agent's answer is not answered back.
   > **Note (2026-12-16, #41534).** This line, TL;DR item 2 and D6's "What follows" say "write-back field set" where they said "write-back field", after [ADR-0164 D6](./0164-customer-agents.md#d6)'s Note of the same card. A set of one reads as before.
6. **The condition holds**, when there is one. A condition that cannot be evaluated is a fault and never a pass: nothing is dispatched, and the fault is logged with its source.
7. **The bounds of [D6](#d6) allow it.** They are asked last. A save they stop is not dropped: the hook hands over a refusal, and it is recorded.

A save that fails any of lines 1 to 6 dispatches nothing, and no row is written for it: these checks run on every save of the object. Line 7 is different. A save that passes the first six would have started a run, so when a bound stops it, the refusal is handed over and recorded ([D6](#d6)). Everything else that is recorded happens after a dispatch, as a run or a skipped run ([D3](#d3)).

The condition is evaluated on the row as the hook sees it, as a flow's start condition is. It may read a field the account cannot. That tells a run one thing about the field, that the condition held, and no more: the run reads the record for itself ([D3](#d3)).

### D3 — The dispatch contract {#d3}

- **A named service slot, declared in the spec's contracts beside the cloud-binding one.** Open code declares the interface and calls it. The host implements it. An absent service means "not bound": no hook is registered for any agent, and the server says so once in its log, not once per save. This is the open edition's state.
- **The hook hands over and returns.** It does not wait for the run. Handing over is a bounded act, an enqueue, and never a model call.
- **A refusal is handed over the same way.** When a bound of [D6](#d6) stops a save that passed every other line of [D2](#d2), the hook hands over a refusal in place of a dispatch, after the commit, so that the host can record it.
- **After the commit, and never for a unit that rolled back.** A dispatch leaves the engine, and an `after*` hook runs before the commit. A run started early would read the old row, or no row. So the hand-over is made once the unit of work the write ran in commits, and a rolled-back unit hands over nothing. The engine already holds that arrangement for `async: true` hooks. How the agent trigger's registration reaches it is objectstack#40914's.
- **The message carries ids and the chain**: the agent's name, the object, the record's id, the event (`create` or `update`), the organization, and the chain the triggering write carried, when it carried one ([D6](#d6)). It carries no row, no pre-image, no grants and nothing else of the writer's envelope. A row in the message would show the model fields the account may not read, and would be stale by the time the run starts.
- **A dispatch that throws or is refused never fails the save.** It is logged. This is the record-change trigger's rule for a flow, kept.
- **At most once, and no replay.** One committed save hands over at most one message per agent. A process that dies between the commit and the hand-over loses that message. Saves made while no dispatcher was registered, while the agent was disabled, or while its background switch was off, are not replayed later.
- **What the host owes at the start of a run.** It checks again, because time has passed since the save: the agent still exists, is active and still has this trigger; slice 1's disable switch has not turned it off ([D2](#d2), line 2); its background switch, the one objectstack#40917's route carries, is on; it is bound to an account; the entrance admits that account ([D4](#d4)); the rate allows the run ([D6](#d6), bound 3); and the host's own commercial checks pass. Any "no" is a skipped run, recorded with its reason. It is never a run under some other identity. A host that cannot establish a "yes", because a store or a quota cannot be read, refuses: it fails closed.
- **Two switches, and a background run needs both.** Slice 1's disable switch stops the agent at every entry: the test panel, the trigger, and any entry a later slice adds. The background switch of this slice stops background runs only, and leaves the test panel working. They are two stored values, and neither writes the other. An agent runs in the background when it is not disabled and its background switch is on. A message handed over before either was turned off does not run after.
- **The run reads the record itself, as the account.** A record that is gone, or that the account may not read, is a skipped run with that reason.
- **The cases a skipped run can name** follow from the rules here: no account bound, the account suspended, the account retired, the agent disabled, the agent inactive or changed, the record not readable; and the three bounds of [D6](#d6): the same agent, the chain's cap, the rate. The plan and the budget add the host's own. The list and its spelling are objectstack#40917's.

### D4 — A background run is the agent's AI service account {#d4}

- **Only an AI service account** (ADR-0151). No key on an agent names a person to run as, and none is added later under another name. This is the maintainer's ruling, and the entrance enforces it: it refuses a `human` row whatever calls it.
- **Which account is runtime data, not metadata.** A definition travels between environments in a package, and an account id does not. An author must also not be able to point an agent at an account they do not administer. So the binding is written by an administrator of the organization, through the route objectstack#40917 declares, and it is the host's to keep.
- **One in-process entrance.** It takes an account's id and answers that account's envelope: `userId` is the account, `principalKind` is `'agent'`, there is no `onBehalfOf`, and the grants are the account's own, resolved by the resolver a key's admission uses, with the ceiling applied at evaluation as for any agent principal. It never answers `isSystem`.
- **It refuses** a row that is not of kind `agent`; an account whose ban is in force, which is suspension; an account with no membership, which is retirement; and any read of the stores that fails. A refusal is a refusal: there is no default identity behind it.
- **It is asked at the start of a run and again for each call the run makes into the data engine.** That is the cadence a key has. So suspending an account stops a run in flight at its next call, as it stops a key.
- **It is the platform's own seam.** It is not an HTTP route, not an MCP tool, and not a member of the api handed to a hook, a flow or any app-authored code. ADR-0151 D2 and D4 hold as written: the account still has no session, and the run uses no key.
- **The platform adds no grant.** The run can read the record and fill the write-back field only if the account's own grants allow it. A refused write-back is a failed run with the permission error, and it is recorded. An administrator who binds an account also grants it what the agent needs.
- **Nobody is there to confirm.** ADR-0151 D3's rule 3 already refuses a confirmation-gated action for an account (`packages/runtime/src/action-execution.ts#isAiServiceAccountCaller`). A background run therefore cannot take one. It does not wait for a person.
- **This is the one case of "run as an account" that is decided.** ADR-0151's Non-goals left "a flow or job `runAs` naming an account" undecided, and for a flow it stays undecided. What is decided here is narrower: the platform, in process, runs a named agent definition as the account an administrator bound to it.
- **"Last used" does not see these runs.** ADR-0151 D6 derives it from the account's keys. A background run uses none. Its trace is the run list.

### D5 — Attribution: the account's run names the agent and the run {#d5}

- **The envelope of a background run** has the account in `userId` and `performedBy: { agentId, runId }`. `agentId` is the agent definition's name. `runId` is the id of the run, under the key [ADR-0164](./0164-customer-agents.md#d6) names (built by objectstack#40904). Neither is the account.
- **ADR-0151 D5's refusal stands.** That record refused a `performedBy` key that names the account. This one adds no such key. It read D5's three reasons again:
  1. *The audit row would say the agent acted on behalf of itself.* Here `performed_by` holds the definition's name and `on_behalf_of` holds the account. They are two things, and the row's sentence is true: this definition ran, under that account's authority.
  2. *`performed_by` would hold two id namespaces.* That was settled after D5 was written, by the ruling ADR-0151's note of 2026-11-20 records: the column holds an OAuth client's id or an agent's. A background run puts the same kind of agent id there. It adds no third kind.
  3. *The only way to give `performedBy` a meaning is to make the owner the subject.* Untouched. The subject is still the account. Its accountable owner's grants still do not flow to it, and nothing here is delegated.
- **Rule 4, read for this producer.** ADR-0151 D5 reads: an agent that is its own subject records itself as `user_id`, and nothing else. With this record: when the platform ran a named agent definition as that account, the row also names the definition and the run.
- **A write an account makes with one of its keys is unchanged.** It carries no `performedBy`. The platform does not know what sits behind a key.
- **The third producer of `performedBy` is an agent run, and it arrives with slice 1.** In the test panel the run is the signed-in person's (objectstack#40904). This record adds the account as a subject of that producer: in the background the run is the account's. Both stamp `agentId` and `runId`, and neither stamps a conversation.
- **No audit column is added** (ADR-0118 D5). The row reads: `user_id` is the account; `performed_by` is the agent; `on_behalf_of` is the account, written from the row's own `user_id` as always; and the run id sits where objectstack#40904 puts it.
- **What it buys.** A write joins to its run row. Two runs of one account are told apart. And a reader who asks "which AI wrote this field" gets the agent an administrator named, not only an account.

### D6 — The agent chain: one agent's write may start another, inside three bounds {#d6}

**Ruled, on the card.** Ruling record 7636852166 (2026-12-11): 「允许，加接力上限和限速」. The option it chose, in its own words: 「和 Twenty、ServiceNow、Salesforce 一样，AI 可以直接交接给 AI。只拦自己触发自己，再限制连续接力的次数和每条记录的频率，超了就停并记录原因。」 Ruling record 7636830308 (the same day): 「人审批后可以触发」. Ruling record 7640870663 (2026-12-12): 「登录和邮件链接算，密钥不算」. All three are the lane owner's. The first draft of this section refused every start from an agent's write. That rule is struck.

What the rulings fix, and this text does not reopen:

- A write that descends from an agent run may start another agent.
- **Bound 1.** An agent's run does not start that same agent again.
- **Bound 2.** A chain of agent runs stops at a cap on its length.
- **Bound 3.** Runs on one record are rate-limited.
- A run a bound refuses is recorded with its reason.
- The marker stays. It is the carrier the bounds read.
- After a person's decision in a paused flow, the approved write starts agents again, as the first run of a new chain. The second ruling record listed the restart of the count as not ruled. Correction record 7638803221 withdraws that line: the first ruling drops the marker at a person's decision, and the chain is counted on the marker.
- A decision made in a signed-in session or through an action link is a person's. A decision made with a person's API key is not.

The rulings leave three things to this draft: the cap's number, the rate's window, and where a refusal is shown. Those, and the shape the carrier needs, are below. Each is marked **Proposal**. A proposal is this record's own, for the review to judge, and [Points that go past the card's words](#points-that-go-past-the-cards-words) lists them.

#### The carrier

```ts
// Illustration only. The schema is objectstack#40915's.
agentChain: {
  rootRunId: 'run_…',  // the first agent run of the chain
  runId: 'run_…',      // the agent run this write descends from most directly
  agentId: 'triage',   // the agent that run ran
  length: 2,           // agent runs in the chain so far, that run included
}
```

- **Proposal: one envelope key, `agentChain`, with those four members.** Its hook face is `provenance.agentChain`, with the same members. The first draft named a single id, `originAgentRunId`. One id cannot say which agent ran last or how long the chain is, and the bounds read both.
- **It is provenance, never an authorization input**, and it is server-constructed. No door reads it from a request: it joins the envelope keys no entry door sets (`packages/core/src/security/assemble-execution-context.ts#NonEntryExecutionContextField`). The engine's copy list to hooks gains it.
- **An agent run stamps the chain on every write it makes**, in the background and in the test panel alike. `runId` and `agentId` are its own, the same values as `performedBy.runId` and `performedBy.agentId`. A run that a trigger started from a write carrying a chain continues that chain: it keeps `rootRunId` and adds one to `length`. Any other run starts a chain: `rootRunId` is its own id and `length` is 1.
- **Whatever carries a write's cause forward copies the chain unchanged.**
  - *A hook's own writes.* An api derived from the envelope keeps it. That includes `sudo()` and the platform's own system api. The system api takes the two flow run ids off, and it keeps this key. The flow ids say which run owns a row. This key says what a write descends from, and a row the platform writes because of an agent's write descends from that write.
  - *A flow.* The record-change trigger copies the chain from the triggering write into the run's context. It is persisted with the run through a pause, inherited by `subflow` and `map` children, and carried by every data operation of the run under either `runAs`.
- **What carries no chain.**
  - *A person's write, and a chat write.* The in-product chat acts for a signed-in person who asked for that write. It has a conversation and no run.
  - *A cause that leaves the envelope.* A job a hook queues, an outbound call that comes back through a door, a scheduled flow that later reads what an agent wrote. The chain does not follow these. An agent they start begins a new chain. Bound 3 does not read the chain, so it still holds there.

#### The three bounds

1. **Not the same agent.** A write whose chain names agent X in `agentId` does not start X. This covers an agent's own write however it arrives: directly, through a hook, through a flow.
   - **Proposal: the bound reads the nearest run only.** Agent A, then agent B, then A again is a hand-over back, not A starting itself. It is allowed, and bound 2 counts it. The wider reading is in [Alternatives considered](#alternatives-considered).
2. **The cap.** A write whose chain already holds the cap's number of runs starts no agent.
   - **Proposal: the cap is 5.** A chain holds at most five agent runs: the first, and four hand-overs. No system this draft read has a cap on a chain, so the number has no measurement behind it. It is large enough for a relay a customer would design on purpose (classify, enrich, draft, check), and small enough that a chain between two agents that watch each other ends after five model calls.
3. **The rate.** An agent whose runs on one record have reached the rate starts no further run on that record until the window has moved on.
   - **Proposal: 5 runs of one agent on one record in any 15 minutes.** It is the one figure the rulings were made on: ruling record 7636852166 reports ServiceNow's documented default as 5 runs per agent per record in 15 minutes. This draft did not read that documentation; it cites the figure from the ruling record. Twenty, read at `949a75a3`, limits an agent to 100 runs an hour across a workspace and has no limit per record.
   - **Proposal: the count is per agent and per record, over background runs.** A count per record across all agents would let one busy agent keep the others off the record. A run a person starts in the test panel is not counted and not limited.
- **Proposal: the cap and the rate are constants in the first cut**, not settings. A setting is added when a customer meets one of them.

#### Who judges, and what is recorded

- **Proposal: the hook judges bounds 1 and 2.** Both are a reading of the envelope and need no store. They are asked last, after every other line of [D2](#d2) holds, so a refusal is recorded only for a save that would otherwise have started a run. The hook then hands the dispatcher a refusal in place of a dispatch: the same ids, the chain, and the bound that refused.
- **Proposal: the host judges bound 3**, at the start of the run, because the run rows it counts are the host's. A host that cannot read them refuses, as [D3](#d3) says of every check it owes.
- **A refusal is recorded** as a skipped run with its reason: the same agent, the chain's cap, or the rate.
- **Proposal: a refusal is shown in two places**, both on objectstack#40917's surfaces. It is a row in the agent's run list, with the reason and the chain's root run, so an administrator can open the chain it belongs to. And the agent's background status shows the most recent refusal by the cap or by the rate, and when it happened. A refusal by bound 1 is a row in the list, and it is not what the status shows. It is the guard at its ordinary work: an agent whose write starts a flow that edits the same record is refused once for every run, and that refusal would hold the status line for good. A refusal is not a notification, and it is not shown on the record's page in this slice.

#### A person's decision ends the chain

- **Ruled** (record 7636830308, read with correction record 7638803221): after a person's decision in a paused flow, the approved write starts agents again, and the count restarts. The option the lane owner took says of a relay of agents and people: 「每一轮都要人点一次才继续」.
- **What that means here: the decision ends the chain.** From the step the decision resumes, the run's writes carry no chain. An agent they start is the first run of a new chain, and bound 1 does not reach back across the decision: a person who sends a draft back may start the agent that wrote it. Bound 3 is unchanged, because it counts runs and not chains.
  - The price: a relay that has people in it has no limit on its length. Each decision allows five more runs. It is the one place where the count starts again, so which decisions are a person's is what the third ruling settles.
- **Which decisions are a person's: ruled.** Ruling record 7640870663 (2026-12-12): 「登录和邮件链接算，密钥不算」. The option it chose, in its own words: 「经理在系统里或在邮件里点批准都算，AI 接力重新计数。用 API 密钥的脚本批准不算，所以没人在场时脚本无法让 AI 无限接力下去。」 A decision can name a person as its decider in three ways, and the ruling answers each.
  - **In a signed-in session: it counts.** The chain ends and the count restarts. It ends whether or not the decider is already the run's acting user. An administrator who decides while impersonating the decider is in a session, and counts; the ruling does not name that case, and it is this record's reading (point 23).
  - **Through an action link: it counts.** The link of [ADR-0043](./0043-actionable-approval-links.md) is sent to one approver, opening it only shows a page, and the decision is the press of that page's button. So an approval given from an email restarts the count as one given in the product does. Had the link not counted, a relay whose people approve by email would end at five runs in all.
  - **With a person's API key: it does not count.** The run goes on, and its writes keep the chain they had. They may start agents while the chain is under the cap, so a relay that a script approves ends at five runs in all, with a recorded refusal by the cap. A key is how a script acts, whoever holds it. Had a key counted, a script that holds an approver's key would restart the count on every round, with only the rate and the host's budget behind it.
  - **What the ruling costs: one carried fact.** The decision routes admit a key as they admit a session, a key resolves to the person who holds it, and the envelope does not say which credential it was ([What exists, as measured](#what-exists-as-measured)). So the decision seam cannot tell a key from a session today. The door that admitted a decision tells the approvals service which admission it was, a session, an action link or an API key, and the service passes that on with the decider. objectstack#40915 builds it. It is set by the server and never read from a request. Where the seam is not told, the chain is kept.
  - **Nothing else counts.** The engine already draws that part of the line. Its decision seam tells a decision that names a decider, vouched for by the service that authenticated and recorded it, from a continuation that names none (`packages/services/service-automation/src/run-resume.ts#resolveDecisionSegmentContext`, `packages/services/service-automation/src/run-parent-delegation.ts#decidingSignalOf`). An SLA auto-decision, a wait timer, a screen's continuation and every engine-built continuation name none, and the chain does not end there. It does not end at a decision an OAuth client makes for a person, or at one an AI service account makes: an agent that approves an agent's work does not clear the chain. The ruling names the two ways that count. That these others do not is this record's reading of it (point 23).
  - How a decision inside a `subflow` child reaches its parent's later writes follows what the seam already does for the decider's identity. objectstack#40915 pins it.

#### What follows

- **A relay runs.** One agent classifies a ticket, a second drafts the reply, with no person between them.
- **A chain between two agents that watch each other stops at the cap**, after five runs, with a recorded refusal. Where both watch one object with no condition, one edit starts both of them, and the cost is ten runs and then the rate ([Consequences](#consequences)).
- **The bounds limit a chain's length and a record's rate. They do not limit how many records a chain spreads to.** The host's budget is the only stop there ([Consequences](#consequences)).
- **Agent, then flow, then record, then the same agent: refused** by bound 1, when no other agent ran in between.
- **An agent's own write-back never starts it again.** [D2](#d2)'s line 5 drops an edit of the write-back field set alone, silently, whoever made it. Bound 1 covers the rest of what its run wrote, and records the refusal.
- **Why the bounds read the envelope and not the row.** A stamp on the row names only the last writer, and does not see a write a flow made. The repository has measured a loop of this shape without a model in it: the docblock of `skipTriggers` records the seeded case of 2026-07-06, whose escalation flow started itself until it wedged the kernel build. With a model in the loop every round also spends the customer's budget.

### D7 — What this slice does not contain {#d7}

- **A scheduled trigger.** `on` has no word for time. In this registry a flow's scheduled trigger is [ADR-0041](./0041-flow-trigger-family.md)'s, and the identity of a run nobody started is [ADR-0073](./0073-automation-execution-identity.md)'s. A scheduled agent run would build on those two and on [D4](#d4). The card names another number for this; see point 12 below.
- **A flow step that runs an agent.** No node type does. When one is built, its run stamps the chain as any agent run does, and [D6](#d6)'s bounds cover its writes with no change.
- **A button on a record page, and choosing a customer's agent in chat.** Both are entrances for a person, and both belong to later slices of cloud#5023.

The card's own list of what is out also names an agent that starts an agent. That is in this slice now, by ruling record 7636852166, inside [D6](#d6)'s bounds.

## Not decided here

- **Whether one account may serve several agents**, and whether the licence layer counts or caps that. It is cloud's. [D5](#d5) keeps the writes apart either way.
- **Whether a save that lines 1 to 6 of [D2](#d2) turned away is shown to an administrator.** Today it is a log line. A count on the agent's background status would be the cheap form.
- **Whether the cap and the rate become settings**, for an environment or for one agent, and whether a plan may change them.
- **A total for one agent across records**, in a window. It is what would bound a chain that spreads across records ([Consequences](#consequences)). The ruling names three bounds, and this is not one of them. Twenty has one: 100 runs an hour for an agent across a workspace.
- **Whether an author is warned** when a trigger that includes updates has no `condition` and another agent already watches the object ([Consequences](#consequences)).
- **Durable delivery.** [D3](#d3) promises at most once. See [Alternatives considered](#alternatives-considered).
- **A list of watched fields on the trigger.** A `condition` over `previous` says it today.
- **Whether the audit row of a flow's write records the agent run it descends from.**
- **A trigger on an object other than the write-back object, and more than one trigger per agent.**
- **Retries of a failed run, and what a bulk save does to the queue.** Both are the host's, under its budget.
- **Every name this record does not give**: the dispatcher's interface and slot, the entrance, the spelling of the skip reasons, the shape of the routes. Each is its card's.

## Points that go past the card's words

The card says: fix the agent's `trigger`, the dispatch contract and the loop marker's key name and rules; the background identity is an AI service account only; amend ADR-0151; say what is out. Three rulings on the card then changed the loop rule and settled what it left open ([D6](#d6)). Each point below is something this text settles that neither the card nor a ruling spells out. The maintainer's merge accepts them with the rest, and any of them can be struck in review. Points 16 to 22 are what the second ruling record left to this draft: point 19 is ruled since, and the others remain proposals. Points 23 and 24 came out of the review of the second draft (contract review record 7637675546).

The third draft asked for a ruling on points 19 and 23 apart from the merge, because they decide where a chain's count starts again, and that is the one way past the cap. The lane owner has ruled both since: point 19 by record 7636830308 as correction record 7638803221 reads it, and point 23 by record 7640870663.

1. **The carrier's name and shape**, `agentChain` with four members, and its hook face ([D6](#d6)). The card asks for a name and gives none. The first draft named `originAgentRunId`.
2. **The test panel's run stamps the chain too**, and the chain's `runId` and `agentId` always equal `performedBy`'s where both are present ([D6](#d6)).
3. **The platform's own system api keeps the chain**, though it drops the flow run ids ([D6](#d6)). Without this, a row the platform writes would hide the chain from the bounds.
4. **Ruled; no longer a point.** The first draft kept the marker after a person's decision in a paused flow. Ruling record 7636830308 struck that reading: 「人审批后可以触发」. [D6](#d6) carries the ruling, and point 19 says how the count is ruled.
5. **The hand-over happens after the commit** and never for a rolled-back unit ([D3](#d3)).
6. **The message carries ids and the chain, and no row**, and the run reads the record as the account ([D3](#d3)).
7. **What "changed" means** for an update: the pre-image against the written record, with `readonly` and `system` fields left out ([D2](#d2)).
8. **`trigger` needs `writeBack`**, there is no `delete`, and the trigger is after-phase only ([D1](#d1)). The rule is held at [ADR-0164](./0164-customer-agents.md#decided-here)'s three doors, and only a published definition's trigger is bound ([D2](#d2)).
9. **The agent-to-account binding is runtime data**, written by an administrator, and not a key on the definition ([D4](#d4)).
10. **The entrance is asked on every call into the data engine**, and it fails closed ([D4](#d4)).
11. **A condition that faults dispatches nothing**, and the condition is evaluated on the hook's view of the row ([D2](#d2)).
12. **The card's "ADR-0113" does not resolve in this registry.** The card says a scheduled trigger "需 ADR-0113". Here [ADR-0113](./0113-required-write-contract-vs-column-constraint.md) is the `required` write contract, and no record in this repository cites a cloud record of that number. This text points at ADR-0041 and ADR-0073 instead ([D7](#d7)). If the card meant a cloud record, the citation is owed in the form `cloud ADR-NNNN`, and it is the maintainer's to supply.
13. **Closed at the rebase.** The slice-1 record was cited by its card, objectstack#40901, while it had no file on `main`. It merged as [ADR-0164](./0164-customer-agents.md) on 2026-12-12, and the citations are links to it since.
14. **Delivery is at most once**, with no outbox ([D3](#d3)).
15. **The amendment to ADR-0151 D5 is narrow.** Only a run the platform makes for a named agent definition carries `performedBy`. A key-admitted write still carries none ([D5](#d5)).
16. **Bound 1 reads the nearest run only.** Agent A, then B, then A again is allowed and counted by the cap ([D6](#d6)).
17. **The cap is 5 runs in a chain** ([D6](#d6)).
18. **The rate is 5 runs of one agent on one record in 15 minutes**, counted over background runs, with test-panel runs outside it ([D6](#d6)).
19. **Ruled; no longer a point.** The third draft asked for a ruling on the restart of the count. Correction record 7638803221 on the card says record 7636830308 already rules it: the marker is dropped at a person's decision and the chain is counted on the marker, so the write a person approved starts a new chain. Ruling record 7640870663 states the restart in the option the lane owner took, so it rests on the lane owner's own choice as well. [D6](#d6) carries it. Which decisions are a person's is point 23.
20. **A refusal is shown in the agent's run list, and a refusal by the cap or the rate also on its background status**, and nowhere else in this slice ([D6](#d6)).
21. **The hook judges bounds 1 and 2 and hands over a refusal; the host judges bound 3** ([D6](#d6), [D3](#d3)).
22. **The cap and the rate are constants**, not settings ([D6](#d6)).
23. **Ruled, with one reading left.** Ruling record 7640870663: 「登录和邮件链接算，密钥不算」. A decision made in a signed-in session or through an action link is a person's, and restarts the count. One admitted by a person's API key is not, and keeps the chain ([D6](#d6)). The third draft proposed exactly this and asked for a ruling, and the lane owner gave it. What the ruling does not name is still this record's reading: an automatic or timed-out decision, a decision an OAuth client makes for a person and a decision an AI service account makes do not count, and an administrator who decides while impersonating the decider is in a session and counts. The cost, one fact carried from the admitting door to the decision seam, is objectstack#40915's.
24. **A disabled agent's trigger fires nothing, and the disable switch and the background switch are two values** that a background run needs both of ([D2](#d2), [D3](#d3)). [ADR-0164](./0164-customer-agents.md#decided-here)'s point 4 says a disabled agent refuses to run from every entry. Reading the trigger as an entry, and keeping the two switches apart, are this record's.

## Prior art read: Twenty

The requester asked that this work read Twenty's source. It was read at twentyhq/twenty commit `949a75a3` (2026-12-11), in its server's agent-trigger module. Twenty is licensed AGPL-3.0, with some files under a commercial licence; none of the files read carries that mark. Ideas were taken. No code was copied, and none of its names is used here.

**Taken.**

- **The model never runs in the write path.** A job matches database events against the agents' triggers and queues a second job, on a separate queue, that runs the agent (`CallAgentDatabaseEventTriggersJob`, `RunAgentTriggerJob`). This is [D3](#d3)'s hand-over.
- **Check again when the run starts.** Its runner confirms the agent and the trigger are still active, and drops the run when the agent's role changed after it was queued (`AgentTriggerRunnerService`). This is what [D3](#d3) says the host owes.
- **The agent sees an event only under its own authority.** Events are filtered to the records the agent's role can read before a run is queued. Here the message carries no row and the run reads as the account ([D3](#d3), [D4](#d4)).
- **A background run cannot ask a person.** Twenty starts it with `canAskHumans: false`. Here ADR-0151 D3's rule 3 already gives that answer ([D4](#d4)).
- **Only an agent's own write is stopped outright, and one agent may start another.** Twenty skips an event the same agent caused and lets any other agent's write through (`isDatabaseEventCausedByAgent`). The rulings on the card choose the same, and it is [D6](#d6)'s bound 1.
- **A limit on runs stands behind that.** `AGENT_TRIGGER_RUN_LIMITS` allows an agent 100 runs an hour across a workspace, and says it bounds both runaway loops between agents and the credits a trigger can spend. [D6](#d6)'s bound 3 is the limit here, counted per record.

**Not taken, and why.**

- **Reading the cause off the row.** Twenty's test reads the record's created-by or updated-by stamp. A stamp names only the last writer, and it does not see a write a flow made. ADR-0118 D5 and D6 also refuse an actor kind on the row here. [D6](#d6) puts the chain on the envelope, where it travels with the write.
- **A rate as the only bound between two agents, and a log line when it is met.** Twenty has no cap on a chain, and a run past its limit is skipped with a warning in the log. [D6](#d6) adds the cap, and the ruling requires that a refusal is recorded where an administrator can see it.
- **A total for an agent across a workspace.** Twenty's limit is that total, and it would bound a chain that spreads across records. The ruling chose a rate per record. The total is listed under [Not decided here](#not-decided-here).
- **Authority on the agent definition.** Twenty gives an agent a role. Here the authority is an account's (ADR-0151), which brings an accountable owner, a stop switch and a count.
- **Several triggers per agent, a cron type, an app-event type and a watched-field list.** Each is outside the ruled scope ([D7](#d7), [Not decided here](#not-decided-here)).

Two other systems are named in the rulings. ServiceNow's default of 5 runs per agent per record in 15 minutes, and Salesforce's entry conditions and governor limits, are as the ruling records on the card report them. This draft read neither.

## Implementation split

The slice is already cut into cards. This table says which decision each card builds. Nothing here is built by this record.

| Card | Builds | Decision |
|:--|:--|:--|
| objectstack#40914 | The `trigger` key with its reader, its rules at the three doors, the checks of D2 with the read of slice 1's disable switch, the dispatcher contract, the hand-over after commit, the refusal handed over when a bound stops a save | [D1](#d1), [D2](#d2), [D3](#d3) |
| objectstack#40915 | The chain: the envelope key, its hook face, the carry through hooks and flows, bounds 1 and 2, the end of the chain at a person's decision made in a session or through an action link, and the admission a decision carries to the seam, so that one made with an API key keeps the chain | [D6](#d6) |
| objectstack#40916 | The in-process entrance and its refusals; the audit row of an account's run | [D4](#d4), [D5](#d5) |
| objectstack#40904 (slice 1) | `performedBy.runId`, which D5 reuses | [D5](#d5) |
| objectstack#41034 (slice 1) | The one disable switch for every customer agent, which D2 and D3 read | [D2](#d2), [D3](#d3) |
| objectstack#40917 | The background routes: the bound account, the switch, the status reason; the run list's trigger kind and skip reason, a disabled agent among the reasons; a bound's refusal in the run list, and the cap's or the rate's on the status | [D3](#d3), [D4](#d4), [D6](#d6) |
| objectstack#40918 | The scenario runner for background runs | — |
| objectstack#40919 | The checklist items: the three bounds, the account's ceiling, a suspended account, a quota error refuses, no field the account cannot read reaches the model, the free plan refuses; a disabled agent's trigger starts nothing, a sealed agent's included; two agents with no condition on one object cost ten runs for one edit, and then the rate refuses the next edit; a chain that spreads across records ends at the budget; a decision made with a person's API key does not restart a chain | [D2](#d2)–[D6](#d6) |
| cloud#5023's cards | The dispatcher's host: queue, run, model calls, plan gate, budget, and bound 3. The run's envelope: the host stamps `performedBy` and the chain the run continues. The test-panel run stamps its chain too (point 2). The cloud half of the disable switch | [D2](#d2)–[D6](#d6) |

## Consequences

- **The open edition declares the key and runs nothing.** An agent with a `trigger` is valid there and idle, and the server says so in its log. That is the price of keeping the runner commercial, and it is the same shape the slice-1 run route has.
- **An administrator has two things to do, not one.** Writing a trigger is not enough: an account must be registered, granted what the agent needs, and bound. The panel that shows why an agent is idle (objectstack#40917) is what makes that bearable.
- **A background run can do less than the same agent in the test panel.** In the panel it runs as the administrator testing it. In the background it runs as an account under the agent ceiling, with no confirmation-gated action. An agent that works in the panel can fail in the background for a missing grant. The failed run says which.
- **A customer can build a relay of agents, and a relay of agents and people.** That is what the rulings ask for. The price is that a mistake costs model calls before it stops. The next two lines are the two mistakes this record can name.
- **Two agents on one object need a `condition`, or they answer each other.** Take the card's own example as two agents on the ticket, one that writes the summary and one that writes the category, each with a trigger that includes updates and no condition. A person edits the ticket once. Both agents start, so two chains run: summary, category, summary, category, summary; and category, summary, category, summary, category. Each agent's write is an edit of a field other than the other agent's write-back field, so line 5 of [D2](#d2) lets it through. Bound 1 does not apply, because the nearest run is always the other agent's. That is ten runs for one edit, five of each agent, as long as each run changes what it wrote, which a model's rewording does. Each chain ends in a recorded refusal by the cap. Five is also the rate. So for the rest of the 15 minutes every edit of that ticket starts neither agent: bound 3 refuses the run that a person's real edit should have started, and records it. With `on: 'create'` alone the two never meet. With a condition that names what each one answers to, the summary agent on a change of the description and the category agent on a change of the summary, one edit is two runs. Nothing in this slice warns an author who leaves the condition out ([Not decided here](#not-decided-here)).
- **No bound limits a chain that spreads across records.** The cap counts a chain's length, and the rate counts one record. Put a flow between two agents that inserts k records each time one of them writes. Each new record starts the other agent, one step further along the chain. A chain of five then holds about k⁴ runs: with ten records a step, more than eleven thousand runs from one save. Each of them is on a fresh record, so the rate never meets it, and bound 1 does not apply because the agents alternate. The only stop is the budget the host gives background runs, which is cloud's ([D3](#d3)). A host that sets no budget has no stop. A total for one agent across records would bound it in open code. It is not one of the three bounds the ruling names ([Not decided here](#not-decided-here)).
- **An integration that approves with a person's API key does not restart a relay.** The write it approved still starts agents, inside what is left of the cap. A customer whose approvals arrive through such an integration sees the relay end at five runs, with a refusal by the cap in the run list. The same approval pressed in the product or in an email starts a new chain. That is the ruling, and it is the price of a script not being able to keep a relay going with nobody there.
- **A run in the test panel can start other agents in the background.** Its write carries a chain of length 1, and another agent's trigger may fire on it. An administrator who tests on a live record should know that.
- **A message can be lost** when a process dies between the commit and the hand-over. Nothing detects it. If it is measured, the outbox alternative below is the answer.
- **A bulk save with automations on hands over one message per record.** The host's budget is what bounds it.
- **Every envelope gains one optional key**, and every writer of a flow's run context must carry it. A place that drops it resets the count silently, so objectstack#40915's pins are the ones that matter: an agent's own write through a flow does not start it; a chain stops at its sixth run; a person's decision starts a new chain, and an automatic one does not; one edit of a record that two agents watch with no condition hands over ten runs and two refusals by the cap; and a decision admitted by an API key keeps the chain, where one made in a session or through an action link ends it.

## Alternatives considered

- **A designated user as the background identity.** Ruled out by the maintainer. It would also give a model a person's whole authority while that person is away, and tie the agent to one employee's account.
- **The automation principal or the system as the identity.** A model's output would be written with authority nobody granted to that agent, with no accountable owner, no ceiling and no stop for one agent.
- **A `performedBy` that names the account.** ADR-0151 D5 refused it, and [D5](#d5) keeps the refusal.
- **No agent starts from an agent's write.** The first draft of [D6](#d6). Struck by ruling record 7636852166: the systems customers compare this with allow a hand-over, and that they do shows customers need it.
- **Keeping the first draft's marker through a person's decision, so that the approved write starts no agent.** The first draft's point 4. Struck by ruling record 7636830308.
- **Letting the approved write start agents and keeping the count.** A relay of agents and people would end at five runs in all, and a person who sends a draft back would not restart the agent that wrote it. Not taken: record 7636830308, as correction record 7638803221 reads it, rules the restart.
- **A decision made with an API key counts as the person's.** Nothing would be carried to the seam, and only the rate and the host's budget would stand behind a script that approves in a loop. Not taken: ruling record 7640870663.
- **Only a signed-in session counts.** The strict reading of the words the lane owner read before the first ruling, an explicit act by a signed-in person. An approval given from an email would keep the chain, so a relay whose people approve by email would end at five runs in all. Not taken: the same ruling counts the action link, which is sent to one approver and decides only on the press of its page's button.
- **Refusing any agent that already ran in the chain**, the wider reading of bound 1. A chain between two agents that watch each other would stop after two runs and not five, so one edit of a record that two agents watch with no condition would cost four runs and not ten. It would also refuse a hand-over back (classify, enrich, classify again), which the ruled systems allow, and it needs the chain to carry every agent's name. The cap already bounds what it would prevent.
- **Counting every agent's write-back field in line 5 of [D2](#d2)**, so that an edit of any agent's field starts no agent. It would end the ping-pong of two agents on one object. It would also end the relay on one record that the ruling allows, where the second agent runs because the first one filled its field. A `condition` says which of the two an author means.
- **A total for one agent across records as a fourth bound.** It would bound a chain that spreads across records. The ruling names three bounds, so the total is listed under [Not decided here](#not-decided-here) and is not added here.
- **A loop guard read off the row's last writer.** See [Prior art read: Twenty](#prior-art-read-twenty).
- **A rate alone.** It stops two agents only after the window's allowance is spent. The cap ends a chain by its length, whatever the clock says.
- **The rate counted per record across all agents.** One busy agent would keep the others off the record.
- **The rate judged in the hook.** Open code has no store of runs to count.
- **Reusing `flowRootRunId`.** It names a flow run, it is absent when no flow is involved, and the platform's system api takes it off.
- **Stamping `skipTriggers` on an agent's writes.** It would also silence the flows a customer expects to fire when an agent fills a field.
- **Running the agent inline in the hook, as a flow is run.** The save would wait for a model and fail with it.
- **Putting the row in the message.** It would show the model fields the account cannot read, and it would be stale.
- **An outbox row written inside the unit of work.** It makes delivery durable. It also puts a platform write into every matching save and gives the open edition a table nothing reads. Not now; it is the answer if lost messages are measured.

## Related

- Cards: objectstack#40913 (this record, with its ruling records 7636830308 7636852166 and 7640870663, and the correction record 7638803221); objectstack#40901 (the card of ADR-0164); objectstack#40902–#40907 and objectstack#41034 (slice 1; the last builds the disable switch); objectstack#40914–#40919 (slice 2); objectstack-ai/cloud#5023 (the topic); objectstack-ai/cloud#5701 (the slice's acceptance script).
- Records: [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md) (amended by this one); [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D10; [ADR-0118](./0118-non-user-actor-contract.md); [ADR-0041](./0041-flow-trigger-family.md); [ADR-0043](./0043-actionable-approval-links.md); [ADR-0073](./0073-automation-execution-identity.md); [ADR-0032](./0032-unified-expression-layer.md); [ADR-0049](./0049-no-unenforced-security-properties.md); [ADR-0063](./0063-two-kernel-agents-skills-are-the-extension-primitive.md) (which ADR-0164 amends); [ADR-0164](./0164-customer-agents.md) (the slice-1 record of this topic, which this one builds on).

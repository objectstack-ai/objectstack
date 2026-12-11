# ADR-0165: An agent's record trigger — what fires it, what the dispatch promises, a background run as its AI service account and as no one else, and the agent chain that lets one agent's write start another inside three bounds

**Status**: Proposed (2026-12-11) — draft. `docs/adr/**` is a Tier H governed surface: the maintainer's merge adopts this record, and until then every decision below is a proposal. **This record declares; it implements nothing**: no schema, no code, no changeset. Each mechanism is a card of slice 2 ([Implementation split](#implementation-split)). It is drafted before the slice-1 record of the same topic ([objectstack#40901](https://github.com/objectstack-ai/objectstack/issues/40901)) is on `main`. It goes to review only after that record merges, and its number, the next free one after that record's, is settled at that rebase.

- **Date**: 2026-12-11
- **Card**: [#40913](https://github.com/objectstack-ai/objectstack/issues/40913) (p2, `area:ai`), slice 2 of the customer-defined agent topic objectstack-ai/cloud#5023.
- **Decided by**: the maintainer, in the words card #40913 records from the cloud#5023 thread: on 2026-12-11 at 14:39Z 「都同意」, on the proposal and the scope of slice 2 (comment 7623946130); at 15:02Z, on a decision card, 「只给付费套餐」 (comment 7624592833); at 15:06Z 「第 2 片 也应该拆卡吧」. The cloud thread could not be read from where this draft was written, so the quotations are the card's. Those words fix the scope: a record trigger, a background run as an AI service account with no designated user, a guard against loops, and a paid-plan gate. The key names and the rules below are this record's proposals inside that scope. [Points that go past the card's words](#points-that-go-past-the-cards-words) lists every place the text settles something the card does not say. Two rulings were then recorded on the card itself, by the lane owner, on 2026-12-11: record 7636830308, 「人审批后可以触发」, and record 7636852166, 「允许，加接力上限和限速」. They replace the first draft's loop rule and put an agent that starts an agent inside this slice. [D6](#d6) carries both.
- **Builds on**: [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md) (the AI service account); [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D10 (agent rules 1–5, and the 2026-09-20 status note that reserves `performedBy` room for a run id); [ADR-0118](./0118-non-user-actor-contract.md) D5 and D6 (no actor-kind column, no polymorphic actor); [ADR-0041](./0041-flow-trigger-family.md) (the trigger family whose record-change trigger this reuses); [ADR-0073](./0073-automation-execution-identity.md) (the identity of a flow run, unchanged); [ADR-0032](./0032-unified-expression-layer.md) §1c (a predicate that cannot be evaluated is a fault, never a pass); [ADR-0049](./0049-no-unenforced-security-properties.md) (a declared key lands with the code that enforces it); and the slice-1 record of this topic, which is not on `main` yet and is cited here by its card, objectstack#40901.
- **Amends**: ADR-0151 D5 and its Non-goals, by two notes dated 2026-12-11 in that record. See [D5](#d5) and [D4](#d4).
- **Leaves unchanged**: the rest of ADR-0151 (the account row, no session ever, its own grants under the agent ceiling, keys minted by a person, the lifecycle, what the licence layer counts); ADR-0090 D10's rules; ADR-0073's automation principal; the meaning of `performedBy` as a performer who is not the subject of the write.
- **Inputs**: the tree was read on `main` at `3018e1d8`.
- **Consumers**: `@objectstack/spec` (the agent's `trigger` key, the dispatcher contract, one envelope key and its hook face); `@objectstack/trigger-record-change` (the hook registration the agent trigger reuses); `@objectstack/objectql` (the provenance copy); `@objectstack/service-automation` (carrying the marker through a flow run); `@objectstack/core` (the in-process entrance); `@objectstack/plugin-audit` (no new column); and in `objectstack-ai/cloud` the dispatcher's host: the queue, the run, the model calls, the plan gate and the budget.

---

## Provenance

- **The requirement** is cloud#5023, the customer-defined agent topic. Slice 1 lets an administrator write an agent and run it by hand in a test panel. Slice 2 lets a record start it. The card's own example: a support ticket is created, and within a minute the agent has written its summary and its category into the ticket.
- **Which half lives here** (Prime Directive #13). This record is the mechanism half, in the repository whose code it governs: the key an author writes, when a save fires it, what the hand-over to a runner promises, which identity a background run has, how its writes are signed, and how a loop is stopped. The commercial half stays in cloud#5023 and its cards: the runner itself, the model calls, the budget a background run spends (kept apart from people's conversation quota), and the plan gate. 「只给付费套餐」 is a commercial rule. Open code enforces none of it. Open code only makes it enforceable: with no runner registered, no trigger is bound ([D3](#d3)).
- **Acceptance of the slice as a whole** is the script on objectstack-ai/cloud#5701, as the card names it.

## TL;DR

1. **An agent gains `trigger: { on, condition? }`.** `on` is `create`, `update` or `write`. The object is not a key: it is the object the agent writes its answer back to. See [D1](#d1).
2. **A save fires the trigger only after seven checks**, and an edit that changed nothing but the agent's own write-back field never fires it. See [D2](#d2).
3. **The save never waits for the model.** The hook hands a small message to a dispatcher after the save commits, and returns. The message carries ids, not the row. A dispatcher that fails or refuses never fails the save. With no dispatcher, which is the open edition, nothing is bound and the server says so once. See [D3](#d3).
4. **A background run is an AI service account, and only that.** No key names a person to run as, and the entrance refuses a person's id. The platform enters the account's identity in process: no session, no key, no HTTP route. A suspended or retired account runs nothing. See [D4](#d4).
5. **The account's write names the agent and the run**: `performedBy: { agentId, runId }`. ADR-0151 D5 refused a `performedBy` that names the account, and that refusal stands. See [D5](#d5).
6. **One agent's write may start another agent, inside three bounds.** An agent does not start itself again; a chain of agent runs stops at a cap; runs on one record are rate-limited. A refused run is recorded with its reason. One envelope key, `agentChain`, travels with the write through hooks and flows, and the bounds read it. A person's decision in a paused flow ends the chain. The cap (5), the rate (5 runs of one agent on one record in 15 minutes) and where a refusal is shown are this draft's proposals. See [D6](#d6).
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
- **The object is not a key.** The trigger watches the agent's write-back object, the one slice 1's `writeBack: { object, field }` names. A `trigger` on an agent with no `writeBack` is refused where the definition is validated. The product of this slice is one sentence: a record is saved, and the agent writes its answer into a field of that same record. Watching one object and writing to another is not in this slice.
- **`on` has three words.** `create` fires after an insert, `update` after an update, `write` after either. They are the record-change trigger's own words without the phase. An agent trigger is after-phase only: a model call never sits in front of a save. There is no `delete`: a deleted record has no field to write back to.
- **`condition` is CEL over `record` and `previous`**, the two roots a record-change flow's start condition reads, with the same meaning.
- **The key lands with its reader** (ADR-0049). Until objectstack#40914 ships both in one change, `AgentSchema` stays strict and refuses the key.
- **A trigger grants nothing.** What a run may read and write is its account's ([D4](#d4)).

### D2 — When a save fires the trigger {#d2}

A save of a record of the agent's object fires the trigger when every line below holds. Lines 1 and 2 are settled when the trigger is bound. The rest are asked on each save, in this order.

1. **A dispatcher is registered** ([D3](#d3)). Without one the trigger was never bound.
2. **The agent is active.** `active: false` unbinds its trigger.
3. **The write does not ask for suppression.** `skipTriggers` or `skipAutomations` on the envelope silences it, as each silences a flow (`packages/spec/src/kernel/execution-context.zod.ts#skipTriggers`, `#skipAutomations`). A seed replay and an import with automations switched off start no agent.
4. **The object's package is not disabled**: the question the record-change trigger already asks.
5. **For an update, something other than the write-back field changed.** A field has changed when its value in the written record differs from its value in the pre-image the hook is handed. Fields the platform stamps are not counted: a field declared `readonly` and `system` together, which covers the audit stamps (`packages/spec/src/data/injected-system-column-provenance.ts#AUDIT_FIELD_DEFS`). So an edit that touched only the write-back field starts no run, whoever made it. A person who corrects the agent's answer is not answered back.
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
- **At most once, and no replay.** One committed save hands over at most one message per agent. A process that dies between the commit and the hand-over loses that message. Saves made while no dispatcher was registered, or while the agent's background switch was off, are not replayed later.
- **What the host owes at the start of a run.** It checks again, because time has passed since the save: the agent still exists, is active and still has this trigger; its background switch, the one objectstack#40917's route carries, is on; it is bound to an account; the entrance admits that account ([D4](#d4)); the rate allows the run ([D6](#d6), bound 3); and the host's own commercial checks pass. Any "no" is a skipped run, recorded with its reason. It is never a run under some other identity. A host that cannot establish a "yes", because a store or a quota cannot be read, refuses: it fails closed.
- **The run reads the record itself, as the account.** A record that is gone, or that the account may not read, is a skipped run with that reason.
- **The cases a skipped run can name** follow from the rules here: no account bound, the account suspended, the account retired, the agent inactive or changed, the record not readable; and the three bounds of [D6](#d6): the same agent, the chain's cap, the rate. The plan and the budget add the host's own. The list and its spelling are objectstack#40917's.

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

- **The envelope of a background run** has the account in `userId` and `performedBy: { agentId, runId }`. `agentId` is the agent definition's name. `runId` is the id of the run, under the key slice 1 names (objectstack#40904). Neither is the account.
- **ADR-0151 D5's refusal stands.** That record refused a `performedBy` key that names the account. This one adds no such key. It read D5's three reasons again:
  1. *The audit row would say the agent acted on behalf of itself.* Here `performed_by` holds the definition's name and `on_behalf_of` holds the account. They are two things, and the row's sentence is true: this definition ran, under that account's authority.
  2. *`performed_by` would hold two id namespaces.* That was settled after D5 was written, by the ruling ADR-0151's note of 2026-11-20 records: the column holds an OAuth client's id or an agent's. A background run puts the same kind of agent id there. It adds no third kind.
  3. *The only way to give `performedBy` a meaning is to make the owner the subject.* Untouched. The subject is still the account. Its accountable owner's grants still do not flow to it, and nothing here is delegated.
- **Rule 4, read for this producer.** ADR-0151 D5 reads: an agent that is its own subject records itself as `user_id`, and nothing else. With this record: when the platform ran a named agent definition as that account, the row also names the definition and the run.
- **A write an account makes with one of its keys is unchanged.** It carries no `performedBy`. The platform does not know what sits behind a key.
- **`performedBy` gains its third producer: an agent run.** In the test panel the run is the signed-in person's (slice 1). In the background it is the account's. Both stamp `agentId` and `runId`, and neither stamps a conversation.
- **No audit column is added** (ADR-0118 D5). The row reads: `user_id` is the account; `performed_by` is the agent; `on_behalf_of` is the account, written from the row's own `user_id` as always; and the run id sits where objectstack#40904 puts it.
- **What it buys.** A write joins to its run row. Two runs of one account are told apart. And a reader who asks "which AI wrote this field" gets the agent an administrator named, not only an account.

### D6 — The agent chain: one agent's write may start another, inside three bounds {#d6}

**Ruled, on the card.** Ruling record 7636852166 (2026-12-11): 「允许，加接力上限和限速」. The option it chose, in its own words: 「和 Twenty、ServiceNow、Salesforce 一样，AI 可以直接交接给 AI。只拦自己触发自己，再限制连续接力的次数和每条记录的频率，超了就停并记录原因。」 Ruling record 7636830308 (the same day): 「人审批后可以触发」. The first draft of this section refused every start from an agent's write. That rule is struck.

What the two rulings fix, and this text does not reopen:

- A write that descends from an agent run may start another agent.
- **Bound 1.** An agent's run does not start that same agent again.
- **Bound 2.** A chain of agent runs stops at a cap on its length.
- **Bound 3.** Runs on one record are rate-limited.
- A run a bound refuses is recorded with its reason.
- The marker stays. It is the carrier the bounds read.
- After a person's decision in a paused flow, the approved write starts agents again.

The rulings leave four things to this draft: the cap's number, the rate's window, whether the count restarts at a person's decision, and where a refusal is shown. Those, and the shape the carrier needs, are below. Each is marked **Proposal**. A proposal is this record's own, for the review to judge, and [Points that go past the card's words](#points-that-go-past-the-cards-words) lists them.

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
   - **Proposal: the cap is 5.** A chain holds at most five agent runs: the first, and four hand-overs. No system this draft read has a cap on a chain, so the number has no measurement behind it. It is large enough for a relay a customer would design on purpose (classify, enrich, draft, check), and small enough that two agents that watch each other stop after five model calls.
3. **The rate.** An agent whose runs on one record have reached the rate starts no further run on that record until the window has moved on.
   - **Proposal: 5 runs of one agent on one record in any 15 minutes.** It is the one figure the rulings were made on: ruling record 7636852166 reports ServiceNow's documented default as 5 runs per agent per record in 15 minutes. This draft did not read that documentation; it cites the figure from the ruling record. Twenty, read at `949a75a3`, limits an agent to 100 runs an hour across a workspace and has no limit per record.
   - **Proposal: the count is per agent and per record, over background runs.** A count per record across all agents would let one busy agent keep the others off the record. A run a person starts in the test panel is not counted and not limited.
- **Proposal: the cap and the rate are constants in the first cut**, not settings. A setting is added when a customer meets one of them.

#### Who judges, and what is recorded

- **Proposal: the hook judges bounds 1 and 2.** Both are a reading of the envelope and need no store. They are asked last, after every other line of [D2](#d2) holds, so a refusal is recorded only for a save that would otherwise have started a run. The hook then hands the dispatcher a refusal in place of a dispatch: the same ids, the chain, and the bound that refused.
- **Proposal: the host judges bound 3**, at the start of the run, because the run rows it counts are the host's. A host that cannot read them refuses, as [D3](#d3) says of every check it owes.
- **A refusal is recorded** as a skipped run with its reason: the same agent, the chain's cap, or the rate.
- **Proposal: a refusal is shown in two places**, both on objectstack#40917's surfaces. It is a row in the agent's run list, with the reason and the chain's root run, so an administrator can open the chain it belongs to. And the agent's background status shows the most recent refusal and when it happened. It is not a notification, and it is not shown on the record's page in this slice.

#### A person's decision ends the chain

- **Ruled** (record 7636830308): after a person's decision in a paused flow, the approved write starts agents again.
- **Proposal: the decision ends the chain, and the count restarts.** From the step the decision resumes, the run's writes carry no chain. An agent they start is the first run of a new chain, and bound 1 does not reach back across the decision: a person who sends a draft back may start the agent that wrote it. Bound 3 is unchanged, because it counts runs and not chains.
- **Which decisions count.** The ruling record asks this draft to state its reading. Only an explicit act of a signed-in person counts.
  - The engine already draws the line. Its decision seam tells a decision that names a decider, vouched for by the service that authenticated and recorded it, from a continuation that names none (`packages/services/service-automation/src/run-resume.ts#resolveDecisionSegmentContext`, `packages/services/service-automation/src/run-parent-delegation.ts#decidingSignalOf`). An SLA auto-decision, a wait timer, a screen's continuation and every engine-built continuation name none.
  - **Proposal: the chain ends at that seam, when the decider is a person acting for themselves.** It ends whether or not the decider is already the run's acting user. An administrator who decides while impersonating the decider is a signed-in person, and counts.
  - It does not end at an automatic or timed-out decision; at a decision an OAuth client makes for a person; at a decision an AI service account makes; or at any continuation with no decider. An agent that approves an agent's work does not clear the chain.
  - How a decision inside a `subflow` child reaches its parent's later writes follows what the seam already does for the decider's identity. objectstack#40915 pins it.

#### What follows

- **A relay runs.** One agent classifies a ticket, a second drafts the reply, with no person between them.
- **Two agents that watch each other stop at the cap**, after five runs, with a recorded refusal. The next edit of that record starts a new chain, and the rate meets it.
- **Agent, then flow, then record, then the same agent: refused** by bound 1, when no other agent ran in between.
- **An agent's own write-back never starts it again.** [D2](#d2)'s line 5 drops an edit of the write-back field alone, silently, whoever made it. Bound 1 covers the rest of what its run wrote, and records the refusal.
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
- **Durable delivery.** [D3](#d3) promises at most once. See [Alternatives considered](#alternatives-considered).
- **A list of watched fields on the trigger.** A `condition` over `previous` says it today.
- **Whether the audit row of a flow's write records the agent run it descends from.**
- **A trigger on an object other than the write-back object, and more than one trigger per agent.**
- **Retries of a failed run, and what a bulk save does to the queue.** Both are the host's, under its budget.
- **Every name this record does not give**: the dispatcher's interface and slot, the entrance, the spelling of the skip reasons, the shape of the routes. Each is its card's.

## Points that go past the card's words

The card says: fix the agent's `trigger`, the dispatch contract and the loop marker's key name and rules; the background identity is an AI service account only; amend ADR-0151; say what is out. Two rulings on the card then changed the loop rule ([D6](#d6)). Each point below is something this text settles that neither the card nor a ruling spells out. The maintainer's merge accepts them with the rest, and any of them can be struck in review. Points 16 to 22 are the proposals the second ruling record left to this draft.

1. **The carrier's name and shape**, `agentChain` with four members, and its hook face ([D6](#d6)). The card asks for a name and gives none. The first draft named `originAgentRunId`.
2. **The test panel's run stamps the chain too**, and the chain's `runId` and `agentId` always equal `performedBy`'s where both are present ([D6](#d6)).
3. **The platform's own system api keeps the chain**, though it drops the flow run ids ([D6](#d6)). Without this, a row the platform writes would hide the chain from the bounds.
4. **Ruled; no longer a point.** The first draft kept the marker after a person's decision in a paused flow. Ruling record 7636830308 struck that reading: 「人审批后可以触发」. [D6](#d6) carries the ruling, and point 19 is what this draft proposes about the count.
5. **The hand-over happens after the commit** and never for a rolled-back unit ([D3](#d3)).
6. **The message carries ids and the chain, and no row**, and the run reads the record as the account ([D3](#d3)).
7. **What "changed" means** for an update: the pre-image against the written record, with `readonly` and `system` fields left out ([D2](#d2)).
8. **`trigger` needs `writeBack`**, there is no `delete`, and the trigger is after-phase only ([D1](#d1)).
9. **The agent-to-account binding is runtime data**, written by an administrator, and not a key on the definition ([D4](#d4)).
10. **The entrance is asked on every call into the data engine**, and it fails closed ([D4](#d4)).
11. **A condition that faults dispatches nothing**, and the condition is evaluated on the hook's view of the row ([D2](#d2)).
12. **The card's "ADR-0113" does not resolve in this registry.** The card says a scheduled trigger "需 ADR-0113". Here [ADR-0113](./0113-required-write-contract-vs-column-constraint.md) is the `required` write contract, and no record in this repository cites a cloud record of that number. This text points at ADR-0041 and ADR-0073 instead ([D7](#d7)). If the card meant a cloud record, the citation is owed in the form `cloud ADR-NNNN`, and it is the maintainer's to supply.
13. **The slice-1 record is cited by its card**, objectstack#40901, because it has no file on `main` yet. The citations become a record number at the rebase.
14. **Delivery is at most once**, with no outbox ([D3](#d3)).
15. **The amendment to ADR-0151 D5 is narrow.** Only a run the platform makes for a named agent definition carries `performedBy`. A key-admitted write still carries none ([D5](#d5)).
16. **Bound 1 reads the nearest run only.** Agent A, then B, then A again is allowed and counted by the cap ([D6](#d6)).
17. **The cap is 5 runs in a chain** ([D6](#d6)).
18. **The rate is 5 runs of one agent on one record in 15 minutes**, counted over background runs, with test-panel runs outside it ([D6](#d6)).
19. **A person's decision ends the chain and the count restarts**, and only a decision whose decider is a person acting for themselves counts ([D6](#d6)).
20. **A refusal is shown in the agent's run list and on its background status**, and nowhere else in this slice ([D6](#d6)).
21. **The hook judges bounds 1 and 2 and hands over a refusal; the host judges bound 3** ([D6](#d6), [D3](#d3)).
22. **The cap and the rate are constants**, not settings ([D6](#d6)).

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
- **Authority on the agent definition.** Twenty gives an agent a role. Here the authority is an account's (ADR-0151), which brings an accountable owner, a stop switch and a count.
- **Several triggers per agent, a cron type, an app-event type and a watched-field list.** Each is outside the ruled scope ([D7](#d7), [Not decided here](#not-decided-here)).

Two other systems are named in the rulings. ServiceNow's default of 5 runs per agent per record in 15 minutes, and Salesforce's entry conditions and governor limits, are as the ruling records on the card report them. This draft read neither.

## Implementation split

The slice is already cut into cards. This table says which decision each card builds. Nothing here is built by this record.

| Card | Builds | Decision |
|:--|:--|:--|
| objectstack#40914 | The `trigger` key with its reader, the checks of D2, the dispatcher contract, the hand-over after commit, the refusal handed over when a bound stops a save | [D1](#d1), [D2](#d2), [D3](#d3) |
| objectstack#40915 | The chain: the envelope key, its hook face, the carry through hooks and flows, bounds 1 and 2, the end of the chain at a person's decision | [D6](#d6) |
| objectstack#40916 | The in-process entrance and its refusals; the audit row of an account's run | [D4](#d4), [D5](#d5) |
| objectstack#40904 (slice 1) | `performedBy.runId`, which D5 reuses | [D5](#d5) |
| objectstack#40917 | The background routes: the bound account, the switch, the status reason; the run list's trigger kind and skip reason; a bound's refusal in the run list and on the status | [D3](#d3), [D4](#d4), [D6](#d6) |
| objectstack#40918 | The scenario runner for background runs | — |
| objectstack#40919 | The checklist items: the three bounds, the account's ceiling, a suspended account, a quota error refuses, no field the account cannot read reaches the model, the free plan refuses | [D2](#d2)–[D6](#d6) |
| cloud#5023's cards | The dispatcher's host: queue, run, model calls, plan gate, budget, and bound 3 | [D3](#d3), [D6](#d6) |

## Consequences

- **The open edition declares the key and runs nothing.** An agent with a `trigger` is valid there and idle, and the server says so in its log. That is the price of keeping the runner commercial, and it is the same shape the slice-1 run route has.
- **An administrator has two things to do, not one.** Writing a trigger is not enough: an account must be registered, granted what the agent needs, and bound. The panel that shows why an agent is idle (objectstack#40917) is what makes that bearable.
- **A background run can do less than the same agent in the test panel.** In the panel it runs as the administrator testing it. In the background it runs as an account under the agent ceiling, with no confirmation-gated action. An agent that works in the panel can fail in the background for a missing grant. The failed run says which.
- **A customer can build a relay of agents, and a relay of agents and people.** That is what the rulings ask for. The price is that a mistake costs model calls before it stops: two agents that watch each other spend five runs on every edit of the record until the rate meets them, where the first draft would have spent one.
- **A run in the test panel can start other agents in the background.** Its write carries a chain of length 1, and another agent's trigger may fire on it. An administrator who tests on a live record should know that.
- **A message can be lost** when a process dies between the commit and the hand-over. Nothing detects it. If it is measured, the outbox alternative below is the answer.
- **A bulk save with automations on hands over one message per record.** The host's budget is what bounds it.
- **Every envelope gains one optional key**, and every writer of a flow's run context must carry it. A place that drops it resets the count silently, so objectstack#40915's pins are the ones that matter: an agent's own write through a flow does not start it; a chain stops at its sixth run; a person's decision starts a new chain, and an automatic one does not.

## Alternatives considered

- **A designated user as the background identity.** Ruled out by the maintainer. It would also give a model a person's whole authority while that person is away, and tie the agent to one employee's account.
- **The automation principal or the system as the identity.** A model's output would be written with authority nobody granted to that agent, with no accountable owner, no ceiling and no stop for one agent.
- **A `performedBy` that names the account.** ADR-0151 D5 refused it, and [D5](#d5) keeps the refusal.
- **No agent starts from an agent's write.** The first draft of [D6](#d6). Struck by ruling record 7636852166: the systems customers compare this with allow a hand-over, and that they do shows customers need it.
- **Keeping the chain through a person's decision.** The first draft's point 4. Struck by ruling record 7636830308.
- **Refusing any agent that already ran in the chain**, the wider reading of bound 1. Two agents that watch each other would stop after two runs and not five. It would also refuse a hand-over back (classify, enrich, classify again), which the ruled systems allow, and it needs the chain to carry every agent's name. The cap already bounds what it would prevent.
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

- Cards: objectstack#40913 (this record, with its ruling records 7636830308 and 7636852166); objectstack#40901 (the slice-1 record); objectstack#40902–#40907 (slice 1); objectstack#40914–#40919 (slice 2); objectstack-ai/cloud#5023 (the topic); objectstack-ai/cloud#5701 (the slice's acceptance script).
- Records: [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md) (amended by this one); [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D10; [ADR-0118](./0118-non-user-actor-contract.md); [ADR-0041](./0041-flow-trigger-family.md); [ADR-0073](./0073-automation-execution-identity.md); [ADR-0032](./0032-unified-expression-layer.md); [ADR-0049](./0049-no-unenforced-security-properties.md); [ADR-0063](./0063-two-kernel-agents-skills-are-the-extension-primitive.md) (which the slice-1 record amends).

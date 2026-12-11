# ADR-0165: An agent's record trigger — what fires it, what the dispatch promises, a background run as its AI service account and as no one else, and the origin marker that stops one agent's write from starting another

**Status**: Proposed (2026-12-11) — draft. `docs/adr/**` is a Tier H governed surface: the maintainer's merge adopts this record, and until then every decision below is a proposal. **This record declares; it implements nothing**: no schema, no code, no changeset. Each mechanism is a card of slice 2 ([Implementation split](#implementation-split)). It is drafted before the slice-1 record of the same topic ([objectstack#40901](https://github.com/objectstack-ai/objectstack/issues/40901)) is on `main`. It goes to review only after that record merges, and its number, the next free one after that record's, is settled at that rebase.

- **Date**: 2026-12-11
- **Card**: [#40913](https://github.com/objectstack-ai/objectstack/issues/40913) (p2, `area:ai`), slice 2 of the customer-defined agent topic objectstack-ai/cloud#5023.
- **Decided by**: the maintainer, in the words card #40913 records from the cloud#5023 thread: on 2026-12-11 at 14:39Z 「都同意」, on the proposal and the scope of slice 2 (comment 7623946130); at 15:02Z, on a decision card, 「只给付费套餐」 (comment 7624592833); at 15:06Z 「第 2 片 也应该拆卡吧」. The cloud thread could not be read from where this draft was written, so the quotations are the card's. Those words fix the scope: a record trigger, a background run as an AI service account with no designated user, a guard against loops, and a paid-plan gate. The key names and the rules below are this record's proposals inside that scope. [Points that go past the card's words](#points-that-go-past-the-cards-words) lists every place the text settles something the card does not say.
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
6. **A write that descends from an agent run starts no agent.** One envelope key, `originAgentRunId`, travels with the write through hooks and flows. So an agent cannot start another agent, and a loop through a flow stops after one round. See [D6](#d6).
7. **Not in this slice**: scheduled triggers, an agent that starts an agent, a flow step that runs an agent, a record-page button, picking a customer agent in chat. See [D7](#d7).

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

A save of a record of the agent's object fires the trigger when every line below holds. Lines 1 and 2 are settled when the trigger is bound. The rest are asked on each save, in this order, cheapest first.

1. **A dispatcher is registered** ([D3](#d3)). Without one the trigger was never bound.
2. **The agent is active.** `active: false` unbinds its trigger.
3. **The write does not ask for suppression.** `skipTriggers` or `skipAutomations` on the envelope silences it, as each silences a flow (`packages/spec/src/kernel/execution-context.zod.ts#skipTriggers`, `#skipAutomations`). A seed replay and an import with automations switched off start no agent.
4. **The object's package is not disabled**: the question the record-change trigger already asks.
5. **The write does not descend from an agent run** ([D6](#d6)).
6. **For an update, something other than the write-back field changed.** A field has changed when its value in the written record differs from its value in the pre-image the hook is handed. Fields the platform stamps are not counted: a field declared `readonly` and `system` together, which covers the audit stamps (`packages/spec/src/data/injected-system-column-provenance.ts#AUDIT_FIELD_DEFS`). So an edit that touched only the write-back field starts no run, whoever made it. A person who corrects the agent's answer is not answered back.
7. **The condition holds**, when there is one. A condition that cannot be evaluated is a fault and never a pass: nothing is dispatched, and the fault is logged with its source.

A save that fails any line dispatches nothing, and no row is written for it: these checks run on every save of the object. Only what happens after a dispatch is recorded as a run or a skipped run ([D3](#d3)).

The condition is evaluated on the row as the hook sees it, as a flow's start condition is. It may read a field the account cannot. That tells a run one thing about the field, that the condition held, and no more: the run reads the record for itself ([D3](#d3)).

### D3 — The dispatch contract {#d3}

- **A named service slot, declared in the spec's contracts beside the cloud-binding one.** Open code declares the interface and calls it. The host implements it. An absent service means "not bound": no hook is registered for any agent, and the server says so once in its log, not once per save. This is the open edition's state.
- **The hook hands over and returns.** It does not wait for the run. Handing over is a bounded act, an enqueue, and never a model call.
- **After the commit, and never for a unit that rolled back.** A dispatch leaves the engine, and an `after*` hook runs before the commit. A run started early would read the old row, or no row. So the hand-over is made once the unit of work the write ran in commits, and a rolled-back unit hands over nothing. The engine already holds that arrangement for `async: true` hooks. How the agent trigger's registration reaches it is objectstack#40914's.
- **The message carries ids only**: the agent's name, the object, the record's id, the event (`create` or `update`) and the organization. It carries no row, no pre-image, no grants and nothing of the writer's envelope. A row in the message would show the model fields the account may not read, and would be stale by the time the run starts.
- **A dispatch that throws or is refused never fails the save.** It is logged. This is the record-change trigger's rule for a flow, kept.
- **At most once, and no replay.** One committed save hands over at most one message per agent. A process that dies between the commit and the hand-over loses that message. Saves made while no dispatcher was registered, or while the agent's background switch was off, are not replayed later.
- **What the host owes at the start of a run.** It checks again, because time has passed since the save: the agent still exists, is active and still has this trigger; its background switch, the one objectstack#40917's route carries, is on; it is bound to an account; the entrance admits that account ([D4](#d4)); and the host's own commercial checks pass. Any "no" is a skipped run, recorded with its reason. It is never a run under some other identity. A host that cannot establish a "yes", because a store or a quota cannot be read, refuses: it fails closed.
- **The run reads the record itself, as the account.** A record that is gone, or that the account may not read, is a skipped run with that reason.
- **The cases a skipped run can name** follow from the rules here: no account bound, the account suspended, the account retired, the agent inactive or changed, the record not readable. The plan and the budget add the host's own. The list and its spelling are objectstack#40917's.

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

### D6 — The origin marker: a write that descends from an agent run starts no agent {#d6}

- **One flat key on the envelope, `originAgentRunId`**, beside `flowRunId` and `flowRootRunId`. Its hook face is `provenance.originAgentRunId`. Its value is the id of the agent run the write descends from.
- **It is provenance, never an authorization input**, and it is server-constructed. No door reads it from a request: it joins the envelope keys no entry door sets (`packages/core/src/security/assemble-execution-context.ts#NonEntryExecutionContextField`). The engine's copy list to hooks gains it.
- **An agent run stamps its own id on every write it makes**, in the background and in the test panel alike. So an envelope that carries `performedBy.runId` carries the same id here.
- **Whatever carries a write's cause forward copies the marker unchanged.**
  - *A hook's own writes.* An api derived from the envelope keeps it. That includes `sudo()` and the platform's own system api. The system api takes the two flow run ids off, and it keeps this key. The flow ids say which run owns a row. This key says what a write descends from, and a row the platform writes because of an agent's write descends from that write.
  - *A flow.* The record-change trigger copies the marker from the triggering write into the run's context. It is persisted with the run through a pause, inherited by `subflow` and `map` children, and carried by every data operation of the run under either `runAs`. It stays when a person's decision resumes a paused run.
- **The rule.** A write whose envelope carries the marker fires no agent trigger: not the agent whose run it names, and not any other agent. Everything else fires as before: hooks, flows, validation, audit.
- **What follows from the rule.**
  - An agent cannot start an agent. The card puts that outside this slice, and here it is refused rather than merely not built.
  - Agent, then flow, then record, then agent: the chain stops after one round. Two agents that watch each other's objects run one round.
  - An agent's own write-back never starts it again. [D2](#d2)'s line 6 says the same for another reason, and the overlap is deliberate: line 6 also covers a person's edit of the write-back field.
- **What does not carry the marker.**
  - *A chat write.* The in-product chat acts for a signed-in person who asked for that write. It has a conversation and no run. It fires agent triggers as any person's write does.
  - *A cause that leaves the envelope.* A job a hook queues, an outbound call that comes back through a door, a scheduled flow that later reads what an agent wrote. The marker does not follow these. The host's budget per agent bounds them. A budget bounds a loop; it does not prevent one. This limit is stated here so that nobody reads the rule as wider than it is.
- **Why prevention, and not only a bound.** The repository has measured a loop of this shape without a model in it: the docblock of `skipTriggers` records the seeded case of 2026-07-06, whose escalation flow started itself until it wedged the kernel build. With a model in the loop every round also spends the customer's budget.

### D7 — What this slice does not contain {#d7}

- **A scheduled trigger.** `on` has no word for time. In this registry a flow's scheduled trigger is [ADR-0041](./0041-flow-trigger-family.md)'s, and the identity of a run nobody started is [ADR-0073](./0073-automation-execution-identity.md)'s. A scheduled agent run would build on those two and on [D4](#d4). The card names another number for this; see point 12 below.
- **An agent that starts an agent.** [D6](#d6) refuses it.
- **A flow step that runs an agent.** No node type does. When one is built, its run stamps the marker as any agent run does, and D6 covers its writes with no change.
- **A button on a record page, and choosing a customer's agent in chat.** Both are entrances for a person, and both belong to later slices of cloud#5023.

## Not decided here

- **Whether one account may serve several agents**, and whether the licence layer counts or caps that. It is cloud's. [D5](#d5) keeps the writes apart either way.
- **Whether a save that [D2](#d2) turned away is shown to an administrator.** Today it is a log line. A count on the agent's background status would be the cheap form.
- **Durable delivery.** [D3](#d3) promises at most once. See [Alternatives considered](#alternatives-considered).
- **A list of watched fields on the trigger.** A `condition` over `previous` says it today.
- **Dropping the marker at a person's decision.** [D6](#d6) keeps it. See point 4 below.
- **Whether the audit row of a flow's write records the agent run it descends from.**
- **A trigger on an object other than the write-back object, and more than one trigger per agent.**
- **Retries of a failed run, and what a bulk save does to the queue.** Both are the host's, under its budget.
- **Every name this record does not give**: the dispatcher's interface and slot, the entrance, the spelling of the skip reasons, the shape of the routes. Each is its card's.

## Points that go past the card's words

The card says: fix the agent's `trigger`, the dispatch contract and the loop marker's key name and rules; the background identity is an AI service account only; amend ADR-0151; say what is out. Each point below is something this text settles that the card does not spell out. The maintainer's merge accepts them with the rest, and any of them can be struck in review.

1. **The marker's name**, `originAgentRunId`, and its hook face ([D6](#d6)). The card asks for a name and gives none.
2. **The test panel's run stamps the marker too**, and the marker always equals `performedBy.runId` where both are present ([D6](#d6)).
3. **The platform's own system api keeps the marker**, though it drops the flow run ids ([D6](#d6)). Without this, an agent's write could reach another agent through a row the platform writes.
4. **The marker stays after a person's decision in a paused flow** ([D6](#d6)). This is the strict reading. The other reading is fair: a person's approval is a new cause, and a loop that needs a person each round is not a runaway. Example: an agent scores a lead, a flow asks a manager to approve, the manager approves, the flow marks the lead qualified. Under this text the agent that drafts a follow-up for qualified leads does not start. Relaxing later is a widening, and tightening later would take a behaviour away, so the strict rule comes first.
5. **The hand-over happens after the commit** and never for a rolled-back unit ([D3](#d3)).
6. **The message carries ids only**, and the run reads the record as the account ([D3](#d3)).
7. **What "changed" means** for an update: the pre-image against the written record, with `readonly` and `system` fields left out ([D2](#d2)).
8. **`trigger` needs `writeBack`**, there is no `delete`, and the trigger is after-phase only ([D1](#d1)).
9. **The agent-to-account binding is runtime data**, written by an administrator, and not a key on the definition ([D4](#d4)).
10. **The entrance is asked on every call into the data engine**, and it fails closed ([D4](#d4)).
11. **A condition that faults dispatches nothing**, and the condition is evaluated on the hook's view of the row ([D2](#d2)).
12. **The card's "ADR-0113" does not resolve in this registry.** The card says a scheduled trigger "需 ADR-0113". Here [ADR-0113](./0113-required-write-contract-vs-column-constraint.md) is the `required` write contract, and no record in this repository cites a cloud record of that number. This text points at ADR-0041 and ADR-0073 instead ([D7](#d7)). If the card meant a cloud record, the citation is owed in the form `cloud ADR-NNNN`, and it is the maintainer's to supply.
13. **The slice-1 record is cited by its card**, objectstack#40901, because it has no file on `main` yet. The citations become a record number at the rebase.
14. **Delivery is at most once**, with no outbox ([D3](#d3)).
15. **The amendment to ADR-0151 D5 is narrow.** Only a run the platform makes for a named agent definition carries `performedBy`. A key-admitted write still carries none ([D5](#d5)).

## Prior art read: Twenty

The requester asked that this work read Twenty's source. It was read at twentyhq/twenty commit `949a75a3` (2026-12-11), in its server's agent-trigger module. Twenty is licensed AGPL-3.0, with some files under a commercial licence; none of the files read carries that mark. Ideas were taken. No code was copied, and none of its names is used here.

**Taken.**

- **The model never runs in the write path.** A job matches database events against the agents' triggers and queues a second job, on a separate queue, that runs the agent (`CallAgentDatabaseEventTriggersJob`, `RunAgentTriggerJob`). This is [D3](#d3)'s hand-over.
- **Check again when the run starts.** Its runner confirms the agent and the trigger are still active, and drops the run when the agent's role changed after it was queued (`AgentTriggerRunnerService`). This is what [D3](#d3) says the host owes.
- **The agent sees an event only under its own authority.** Events are filtered to the records the agent's role can read before a run is queued. Here the message carries ids only and the run reads as the account ([D3](#d3), [D4](#d4)).
- **A background run cannot ask a person.** Twenty starts it with `canAskHumans: false`. Here ADR-0151 D3's rule 3 already gives that answer ([D4](#d4)).
- **One budget for loops and for spend.** `AGENT_TRIGGER_RUN_LIMITS` allows 100 runs per agent per hour and says it bounds both runaway loops between agents and the credits a trigger can spend. Here it is the second line behind [D6](#d6), and the number is the host's.

**Not taken, and why.**

- **A loop guard read off the row.** Twenty skips an event when the record's created-by or updated-by stamp names the same agent (`isDatabaseEventCausedByAgent`). A stamp names only the last writer and only that agent, and it does not see a write a flow made. Two agents that watch each other are bounded there by the rate limit alone. ADR-0118 D5 and D6 also refuse an actor kind on the row here. [D6](#d6) puts the cause on the envelope, where it travels with the write.
- **Authority on the agent definition.** Twenty gives an agent a role. Here the authority is an account's (ADR-0151), which brings an accountable owner, a stop switch and a count.
- **Several triggers per agent, a cron type, an app-event type and a watched-field list.** Each is outside the ruled scope ([D7](#d7), [Not decided here](#not-decided-here)).

## Implementation split

The slice is already cut into cards. This table says which decision each card builds. Nothing here is built by this record.

| Card | Builds | Decision |
|:--|:--|:--|
| objectstack#40914 | The `trigger` key with its reader, the checks of D2, the dispatcher contract, the hand-over after commit | [D1](#d1), [D2](#d2), [D3](#d3) |
| objectstack#40915 | The marker: the envelope key, its hook face, the carry through hooks and flows, the rule | [D6](#d6) |
| objectstack#40916 | The in-process entrance and its refusals; the audit row of an account's run | [D4](#d4), [D5](#d5) |
| objectstack#40904 (slice 1) | `performedBy.runId`, which D5 reuses | [D5](#d5) |
| objectstack#40917 | The background routes: the bound account, the switch, the status reason; the run list's trigger kind and skip reason | [D3](#d3), [D4](#d4) |
| objectstack#40918 | The scenario runner for background runs | — |
| objectstack#40919 | The checklist items: the loop, the account's ceiling, a suspended account, a quota error refuses, no field the account cannot read reaches the model, the free plan refuses | [D2](#d2)–[D6](#d6) |
| cloud#5023's cards | The dispatcher's host: queue, run, model calls, plan gate, budget | [D3](#d3) |

## Consequences

- **The open edition declares the key and runs nothing.** An agent with a `trigger` is valid there and idle, and the server says so in its log. That is the price of keeping the runner commercial, and it is the same shape the slice-1 run route has.
- **An administrator has two things to do, not one.** Writing a trigger is not enough: an account must be registered, granted what the agent needs, and bound. The panel that shows why an agent is idle (objectstack#40917) is what makes that bearable.
- **A background run can do less than the same agent in the test panel.** In the panel it runs as the administrator testing it. In the background it runs as an account under the agent ceiling, with no confirmation-gated action. An agent that works in the panel can fail in the background for a missing grant. The failed run says which.
- **Some chains a customer may want do not run.** An agent cannot hand work to another agent, even through a flow, and point 4 names the case with a person in the middle. The rule can be widened later by a ruling. It cannot leak a loop meanwhile.
- **A message can be lost** when a process dies between the commit and the hand-over. Nothing detects it. If it is measured, the outbox alternative below is the answer.
- **A bulk save with automations on hands over one message per record.** The host's budget is what bounds it.
- **Every envelope gains one optional key**, and every writer of a flow's run context must carry it. A place that drops it reopens the loop silently, so objectstack#40915's pins are the ones that matter: the two chains in [D6](#d6), each run to exactly one round.

## Alternatives considered

- **A designated user as the background identity.** Ruled out by the maintainer. It would also give a model a person's whole authority while that person is away, and tie the agent to one employee's account.
- **The automation principal or the system as the identity.** A model's output would be written with authority nobody granted to that agent, with no accountable owner, no ceiling and no stop for one agent.
- **A `performedBy` that names the account.** ADR-0151 D5 refused it, and [D5](#d5) keeps the refusal.
- **A loop guard read off the row's last writer.** See [Prior art read: Twenty](#prior-art-read-twenty).
- **A rate limit alone.** It bounds a loop after the money is spent. It is kept as the host's second line.
- **A hop counter that allows N rounds.** It needs a number nobody can defend, and it makes agent-to-agent a feature by accident, in a slice ruled not to have it.
- **Reusing `flowRootRunId`.** It names a flow run, it is absent when no flow is involved, and the platform's system api takes it off.
- **Stamping `skipTriggers` on an agent's writes.** It would also silence the flows a customer expects to fire when an agent fills a field.
- **Running the agent inline in the hook, as a flow is run.** The save would wait for a model and fail with it.
- **Putting the row in the message.** It would show the model fields the account cannot read, and it would be stale.
- **An outbox row written inside the unit of work.** It makes delivery durable. It also puts a platform write into every matching save and gives the open edition a table nothing reads. Not now; it is the answer if lost messages are measured.

## Related

- Cards: objectstack#40913 (this record); objectstack#40901 (the slice-1 record); objectstack#40902–#40907 (slice 1); objectstack#40914–#40919 (slice 2); objectstack-ai/cloud#5023 (the topic); objectstack-ai/cloud#5701 (the slice's acceptance script).
- Records: [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md) (amended by this one); [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D10; [ADR-0118](./0118-non-user-actor-contract.md); [ADR-0041](./0041-flow-trigger-family.md); [ADR-0073](./0073-automation-execution-identity.md); [ADR-0032](./0032-unified-expression-layer.md); [ADR-0049](./0049-no-unenforced-security-properties.md); [ADR-0063](./0063-two-kernel-agents-skills-are-the-extension-primitive.md) (which the slice-1 record amends).

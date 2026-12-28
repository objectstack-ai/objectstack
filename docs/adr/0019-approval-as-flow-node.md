# ADR-0019: Collapse Approval into Flow — one engine, approval as a durable-pause node

**Status**: Accepted (2026-05-31) — fully implemented (A1–A5) · **Amended** (2026-12-11, #40399 — the approval node restores the pre-submission values when a request is rejected or recalled; in force from the maintainer's merge of the PR that carries it, and built since, by PRs #41023, #41079 and #41111: see the 2026-12-11 amendment below) · **Amended** (2026-12-27, #46263) — two dated notes carried by this record. Under [R8](#r8--beside-adr-0044-the-revise-window): where an object closes on a status field an approval mirrors onto, a newer approval closes an older one — a newer approval decided on the record refuses a further request of the older one; a newer request opened on the same field since the older approval's outcome was written there, decided or not, stops the older approval's own later flow (built by #44682, #44915 and #45271; the maintainer's answers of 2026-12-24 「不再走,平台拦下(推荐)」 and 2026-12-25 「不能,以新审批为准」). Under the 2026-07-28 resume-seam addendum (#3801): whoever continues a paused run supplies only what the waiting step asks for, in data and in route. R8 and the addendum are left as written.
**Shares its number with**: [`0019-app-as-consumer-unit`](./0019-app-as-consumer-unit.md) (App as the Consumer-Facing Unit) — an unrelated decision under the same number. Numbers are never reassigned (AGENTS.md Prime Directive 13); cite this record unambiguously as `ADR-0019-approval-as-flow-node`.
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0018](./0018-unified-node-action-registry.md) (open action registry — approval becomes a consumer), [ADR-0009](./0009-execution-pinned-metadata.md) (execution pinning — reconcile to one mechanism), [ADR-0012](./0012-notification-platform.md) (outbox / `notify`), [ADR-0010](./0010-nl-to-flow-authoring.md) + [ADR-0011](./0011-actions-as-ai-tools.md) (AI authoring — the design center)
**Revises**: ADR-0018's premise that Approval stays a separate paradigm with its own closed `ApprovalActionType` enum, and the "Workflow-Rule → Flow compiler" (M5) — both dropped here (greenfield, no legacy).
**Consumers**: `@objectstack/spec` (`automation/approval.*`, `automation/flow.zod.ts`), `@objectstack/services/service-automation`, `@objectstack/plugins/plugin-approvals`, `@objectstack/platform-objects` (`audit/sys-approval-*`), `../objectui` (`plugin-workflow` designer)

---

## TL;DR

Approval is currently a **second execution engine** (`@objectstack/plugin-approvals`, ~1500 LOC) that runs *beside* Flow with its own action executor, its own execution pinning, and its own lifecycle. Its declarative `ApprovalProcessSchema` cannot express a graphical branch and cannot place an ordinary Flow node (e.g. an HTTP connector) between two approval steps, so admins must choose which tool to model in.

ADR-0018 opened the node/action registry; this ADR uses it to **collapse approval onto the one Flow engine**. Approval becomes a **first-class durable-pause node** contributed through the open registry (like the existing `screen` node), not a parallel engine and not engine core. The standalone `ApprovalProcessSchema` is **deprecated as an authoring type** — its step-sequencing dissolves into Flow graph edges, its per-step actions into downstream Flow nodes (over the ADR-0018 registry), and its approver/escalation/lock model into **node config**. The approval *runtime state* (`sys_approval_request` / `sys_approval_action`, lock, status mirror, approver resolution) is **kept** — it just stops carrying a second execution loop.

Because the future authoring path is **AI generates the Flow, the human previews the diagram and confirms**, a single composable IR (one Flow graph with rich nodes) beats a constrained side DSL: the human reviews one picture, and the AI targets one representation instead of choosing among DSLs with escape hatches.

## Context

### Greenfield — no migration constraint

The platform is not launched; there is no production approval data and no legacy automation to translate. This removes the usual reason to keep a deprecated model alive for compatibility, and it removes the reason for a Workflow-Rule → Flow compiler entirely (Workflow Rules were already removed in #1398, and `workflow` was reclaimed for state machines). **Migration is a code refactor, not a data migration.**

### Today: approval is a separate engine (the Salesforce pit, in our codebase)

ADR-0018 §Context argued — correctly — that *multiple authoring paradigms are fine; multiple execution vocabularies are not*. Approval is where that line is currently crossed at the **engine** level, not just the vocabulary level:

- `@objectstack/plugin-approvals` is ~1500 LOC of runtime: an 816-line `approval-service.ts` state machine, a **313-line parallel `action-executor.ts`**, 250-line lifecycle hooks, and a 128-line plugin.
- The contract is explicit that this is a separate engine: [`packages/spec/src/contracts/approval-service.ts`](../../packages/spec/src/contracts/approval-service.ts) — *"Sits on top of (but does not depend on) `IWorkflowService` … driven by humans rather than transition rules."*
- The parallel `action-executor.ts` re-implements `field_update` / `inbox_notify` / `webhook` and carries the **same** `connector_action` / `script` / `email_alert` "unimplemented, logged + skipped" stubs that ADR-0018 set out to retire.
- It has its **own** ADR-0009 execution pinning (`process_hash` → `getByHash`), parallel to Flow's.
- It registers its own lifecycle hooks: `afterInsert` auto-trigger, `beforeUpdate` record-lock ([`plugin-approvals/src/lifecycle-hooks.ts`](../../packages/plugins/plugin-approvals/src/lifecycle-hooks.ts)).

This is precisely the failure mode Salesforce lived for years: Approval Process as a separate engine from Flow, never cleanly folded in, leaving admins to pick a tool and the platform to maintain two of everything.

### Why the declarative `ApprovalProcessSchema` hits a wall

[`automation/approval.zod.ts`](../../packages/spec/src/automation/approval.zod.ts) is a *linear* model: `steps[]`, per-step `approvers` / `behavior` / `rejectionBehavior`, and per-step `onApprove` / `onReject` actions drawn from a **closed** `ApprovalActionType` enum. Two concrete things it cannot do:

1. **No graphical branch.** A reviewer cannot see, or author, an arbitrary branch — only a step list plus `rejectionBehavior: back_to_previous`.
2. **No mid-process Flow step.** You cannot place a connector / HTTP / decision node *between* approval step 2 and step 3; the only "between" available is the limited per-step action enum. Any real integration forces an escape out of the model.

The result is exactly the tool-choice tax: simple approvals go in the approval model, anything composite has to be rebuilt as a Flow.

### The design-center shift: AI generates, humans preview

The intended authoring path (ADR-0010 / ADR-0011) is **AI generates the automation; the human previews the design diagram and confirms it matches intent**. This changes what the representation must optimize for:

- The "fill a 30-second form vs. wire a 30-node graph" authoring-ergonomics argument for a constrained DSL **evaporates** — the human is not authoring either way; the AI is, and the human *reviews a diagram*.
- Reviewing **one** unified Flow graph is easier than reviewing "a linear approval config *and* a Flow graph" side by side.
- An AI targets **one composable IR** more reliably than it chooses among several constrained DSLs and their escape hatches.

So the design center now favors a single expressive Flow representation with a rich Approval node, not a separate approval DSL.

## Decision

Collapse approval onto the one Flow engine. The four sub-decisions:

### D1 — One execution engine; approval rides it as a durable-pause node

There is **one** execution loop: the Flow engine. The engine core owns a generic **durable-pause-and-resume** primitive — a node may suspend the run and resume on an external signal (timer, event, or a human decision). The `screen` node already uses this (`supportsPause` / `isAsync`); we formalize "resume on external signal" as the shared mechanism. Approval is a node that uses it. The parallel approval execution loop (`approval-service.ts`'s stepping + `action-executor.ts`) is removed.

> The "one engine" property — not "one state table" — is what avoids the Salesforce pit. The pit was two *execution loops*. Approval keeping its own state objects is correct and necessary (see "What must NOT be lost"); a second execution loop is not.

### D2 — Approval is a plugin that contributes a node, not engine core

The Approval node is registered through the **ADR-0018 open registry** (`registerNodeExecutor`), by a slimmed-down approval plugin — **not** baked into `service-automation` core. Rationale:

- It is the ADR-0018 thesis applied to ourselves: the engine is the substrate, capabilities are contributed nodes.
- **Layering.** Approver resolution depends on the org / sharing model — `sys_team`, `sys_department` (recursive BFS), `sys_user.manager_id`, `sys_department_member` ([`packages/plugins/plugin-approvals/src/approval-service/approver-holders.ts#sys_team`](../../packages/plugins/plugin-approvals/src/approval-service/approver-holders.ts)). The Flow engine core must **not** depend on the org model; the approval plugin may. So approval cannot live in core.
- `service-automation` stays lean; approval becomes a well-behaved node provider that rides the engine instead of a parallel engine.

### D3 — Deprecate `ApprovalProcessSchema` as a top-level authoring type; re-home its concepts

`ApprovalProcessSchema` / `approval.form.ts` are deprecated as a standalone *authoring* metadata type. Nothing is thrown away — each concept moves:

| In `approval.zod.ts` today | Re-homed to |
|:---|:---|
| `steps[]` (sequence) | Multiple Approval nodes connected by Flow edges (sequence becomes a graph) |
| `rejectionBehavior: back_to_previous` | A back-edge in the Flow graph (the branch is now visible) |
| `onApprove` / `onReject` + `ApprovalActionType` enum | Downstream Flow nodes on the node's approve/reject outputs, over the ADR-0018 registry (**enum deleted**) |
| `ApproverType` (user/role/team/department/manager/field/queue), `behavior` (unanimous/first_response), `escalation`, `lockRecord`, `approvalStatusField` | **Approval node config schema** (`configSchemaRef` per the descriptor) |

### D4 — Delete the parallel pieces

- `plugin-approvals/src/action-executor.ts` (313 LOC) — replaced by downstream Flow nodes + the ADR-0018 action registry.
- `ApprovalActionType` enum and the dangling `connector_action` it still carries.
- The Workflow-Rule → Flow compiler (ADR-0018 M5) and the `connector_action` remnants in `flow.zod.ts` — no legacy to migrate.
- Reconcile to **one** ADR-0009 execution-pinning mechanism: the Flow definition is pinned; approval's separate `process_hash` pinning is retired.

### What must NOT be lost

The normalized **approval runtime state** is kept as first-class state owned by the approval plugin:

- `sys_approval_request` (current step, current approver, status, history pointer) and `sys_approval_action` (immutable audit) — a Flow-run log **cannot** answer "approvals pending on Alice > 3 days", drive a "my approvals" inbox, or serve recall / delegate. These need the normalized shape.
- Record lock (`beforeUpdate` hook) + status mirror field; approver resolution (team / department BFS / manager / role / queue, ~200 LOC) — moved nearly verbatim under the node, not rewritten.
- Approve / reject / **recall**, `unanimous` / `first_response`, and SLA escalation remain required capabilities of the Approval node — enumerated here so a naive "just use a pause node" refactor cannot silently drop them.

## Consequences

**Positive**
- One execution engine — the Salesforce two-engine pit is closed in our own codebase.
- One authoring surface — no admin tool-choice; approvals and integrations live in the same Flow.
- Graphical branching and a connector node *between* approval steps both become trivial — the two concrete walls of `ApprovalProcessSchema` are gone.
- One IR for AI to emit and a human to review; one action vocabulary (ADR-0018 registry) instead of a parallel enum.
- Net deletion: the 313-LOC parallel `action-executor.ts`, `ApprovalActionType`, the M5 compiler, and the `connector_action` remnants.

**Cost / risk**
- ~1500-LOC plugin refactor — but roughly half is *keep-and-re-home* (approver resolution ~200 LOC, state objects, lock hooks ~250 LOC), not rewrite. No data migration (greenfield).
- The engine core must generalize durable-pause into "resume on external human decision"; today only `screen` exercises the pause path.
- **Primary risk:** a refactor that degrades approval into a bare pause node and drops approver richness / escalation / recall / audit. Mitigated by enumerating these as required node capabilities (above) and by keeping the existing `approval-service.test.ts` / `phase-b.test.ts` behavioral suites green against the new node.

## Phased plan

Tracked separately from the ADR-0018 PR. The first three phases land **additively** — the
node path is built and proven green *beside* the standalone engine, so the destructive
removal (A4/A5) can be reviewed and sequenced on its own once consumers move over.

1. **A1 — this ADR.** ✅ **Done.** Fix the boundary before code.
2. **A2 — engine durable pause + node config schema.** ✅ **Done.** Generalized the engine's
   durable-pause into a real **suspend/resume** primitive (`AutomationResult.status: 'paused'`
   + `runId`, `IAutomationService.resume` / `listSuspendedRuns`, in-memory `suspendedRuns`;
   the `screen` node opts in via `config.waitForInput`). Added the canonical Approval **node**
   config (`ApprovalNodeConfigSchema`, `APPROVAL_NODE_TYPE`, `ApprovalDecision`,
   `APPROVAL_BRANCH_LABELS`) lowering `ApproverType` / `behavior` / `escalation` /
   `lockRecord` / `approvalStatusField` to node config; deprecated `ApprovalProcessSchema`
   (JSDoc) without removing it yet.
3. **A3 — node provider (additive).** ✅ **Done.** `plugin-approvals` now contributes the
   `approval` node via the ADR-0018 registry (`approval-node.ts`): on entry it opens a
   `sys_approval_request` (reusing approver resolution / audit / lock / status mirror verbatim)
   and **suspends**; `decideApprovalNode` finalizes and **resumes** the run down the matching
   `approve` / `reject` edge. New correlation fields on `sys_approval_request`
   (`flow_run_id` / `flow_node_id` / `node_config_json`). The standalone process engine is left
   intact for the migration window.
4. **A4 — delete parallel pieces.** ✅ **Done (this PR, destructive).** Removed
   `action-executor.ts`, `ApprovalActionType`, `ApprovalProcessSchema` / `ApprovalStepSchema` /
   `ApprovalActionSchema` (top-level) + `approval.form.ts`, the `sys_approval_process` object,
   the `approvals` stack collection, the lifecycle auto-trigger, the REST `/approvals/processes`
   + submit/recall routes, and the app-plugin process seeder; retired `process_hash` pinning in
   favor of Flow pinning. All actions now route through the ADR-0018 registry. Consumers (CRM /
   showcase examples, API routes, app seeders, `metadata-type-schemas.ts` /
   `metadata-form-registry.ts`, CLI / metadata stats) migrated off the process model.
5. **A5 — cleanup.** ✅ **Done (this PR).** The M5 compiler was already removed in #1398; the
   `workflow_rule` paradigm remnants are gone with the process engine. `connector_action` is
   **retained** — it is a deliberate open extension point on the ADR-0018 registry, not a process
   remnant. `approval-service.test.ts` rewritten to drive the Approval node; `phase-b.test.ts`
   deleted.

> **Landed across two PRs:** A1–A3 (additive foundation) shipped first — the engine gained real
> durable suspend/resume (P1), spec gained the Approval node contract (P2), and `plugin-approvals`
> gained the working node bridge (P3). **This PR lands A4–A5**: the destructive removal of the
> now-superseded standalone process engine. Approval exists *only* as a flow node. Green across
> spec / platform-objects / plugin-approvals / runtime / rest / cli / metadata and both example apps.

## Migration map

| Asset | Disposition |
|:---|:---|
| `plugin-approvals` execution loop + `action-executor.ts` | **Delete** (engine + actions now Flow's) |
| `ApprovalActionType`, M5 compiler (`workflow_rule`) | **Delete** |
| `connector_action` | **Keep** — deliberate open extension point (ADR-0018), not a process remnant |
| `ApprovalProcessSchema`, `approval.form.ts` (top-level authoring type) | **Deprecate / remove** — concepts → Approval node config + Flow graph |
| `ApproverType`, `behavior`, `escalation`, `lockRecord`, `approvalStatusField` | **Re-home** → Approval node config schema |
| Approver resolution (team/dept BFS/manager/role/queue) | **Keep** (move under node, ~verbatim) |
| `sys_approval_request` / `sys_approval_action`, lock hook, status mirror | **Keep** (first-class approval state, owned by the plugin) |
| `approval-service.test.ts` / `phase-b.test.ts` | **Migrate** to drive the Approval node |

## Tiering (open-source vs enterprise)

The open-source / enterprise split is **not** an architectural concern and is **out of scope for this ADR** — the open registry (ADR-0018) plus the node-config shape make the tier line a *packaging* decision (which approver types / orchestration features ship in which package), not an engine boundary. The split is maintained privately in `cloud/docs/design/approval-tiering.md`. This ADR keeps the engine and the node contract tier-neutral.


## Addendum (2026-06-10) — Nested durable pause: subflow chains (linked-runs model)

A pausing node inside a **subflow** now suspends the whole chain instead of failing the parent.
Model: **linked runs** (the inter-flow half of the long-term execution-state architecture —
cf. Step Functions nested executions / Temporal child workflows; the intra-flow half, a
token/scope tree replacing the single-program-counter continuation, is [ADR-0039](./0039-token-scope-tree-execution.md)).

- The child's continuation persists under its **own run id** (run identity keeps per-flow version
  pinning, run logs, and `$runId`-based approval/wait correlation intact). The parent suspends at
  the `subflow` node with `correlation: 'subflow:<childRunId>'`; linkage metadata
  (`$parentRunId` / `$parentNodeId` / `$parentOutputVariable`) rides on the child's persisted
  `context` — **no schema change** to `sys_automation_run`.
- `resume()` completes the chain in both directions, recursively: resuming the **child** directly
  (approval service, wait timer) **bubbles up** — the parent auto-resumes with the child's output,
  mapped exactly like the synchronous path (`${nodeId}.output` + bare `outputVariable`); resuming
  the **parent** (a UI holding the original run id, incl. multi-screen wizards) **delegates down**
  to the suspended child. A child failing terminally after the pause **fails every waiting
  ancestor** (bounded walk), so no run is stranded as resumable-forever.

**v1 boundaries (deliberate):** the subflow node's `fault` out-edges / enclosing `try_catch` do
not catch a *post-pause* child failure (the parent run fails terminally instead); `timeoutMs`
does not count across a suspension; a crash exactly between child completion and the parent
bubble leaves the parent paused — an operator can compensate with a manual
`resume(parentRunId, { output })` (outbox-grade exactly-once chaining is future work).

## Addendum (2026-07-28, #3801) — the resume seam is a trust boundary: `resumeAuthority`

Collapsing approval onto the flow engine made `AutomationEngine.resume` the **one** way any pause
continues — including an approval decision. That is the right execution model, but it left the
authorization model behind: `POST /api/v1/automation/:name/runs/:runId/resume` forwards a
caller-supplied `{ inputs, output, branchLabel }` straight through, and `resumeInternal` validated
**machine state only** (the concurrent-resume latch, the run exists, the flow exists, the suspended
node still exists). Nothing asked *who*. A raw resume with `branchLabel: 'approve'` therefore walked
the approve edge with **no approver check, no `sys_approval_action` row and no status mirror** —
leaving the `sys_approval_request` row and the run permanently disagreeing. The only thing standing
between the route and the approvals rules was convention, spelled out in a showcase comment. A
comment in an example is not an access control.

Deleting the route was never an option: it is load-bearing for **screen flows** — the UI flow-runner
posts `{ inputs }` to advance a paused `screen` node, which is its whole reason to exist. So the gate
discriminates by **what the run is parked on**, not by the route:

- **`ActionDescriptor.resumeAuthority`** (ADR-0018 registry, `'any'` | `'service'`, default `'any'`).
  A pausing node declares who may continue it. `approval` declares `'service'`; `screen` / `wait`
  keep the default and behave exactly as before.
- **The suspension carries its own node type.** `SuspendedRun.nodeType` (column
  `sys_automation_run.node_type`) is captured at suspend time rather than re-derived from the live
  flow, so a flow republished mid-pause cannot re-type the node out from under the gate. Rows
  written before this shipped fall back to the flow definition.
- **The marker is a symbol.** `RESUME_AUTHORITY_SERVICE` (`@objectstack/spec/contracts`) is stamped
  on the `ResumeSignal` by the owning service — `ApprovalService` does it in one place
  (`serviceResume`), on the tail of a decision it already authorized and recorded. The transport
  builds its signal out of a JSON body, and no JSON body can produce a symbol-keyed property, so the
  route cannot forge it; the gate does not need to trust the caller's claims about itself.
- **The gate follows the linked-run chain.** A parent parked on a `subflow` node *delegates* the
  signal to its suspended child (see the 2026-06-10 addendum), so the gate resolves the effective
  suspension first and judges the node the signal actually lands on. Resuming the parent is not a way
  around it. *(As shipped this covered `subflow:` only; `map:` was added in #3853 — see the addendum
  below.)*
- **Refusal is an authorization answer.** `resume` returns `{ success: false, code: 'forbidden' }`
  and the route answers **403** — not a 200 carrying `success: false`, which reads as "your resume
  ran and the flow failed". Nothing is consumed: the request stays pending and the run stays parked,
  so the real decision still lands.

Engine-internal continuations (subflow delegation and up-bubble, `map` re-entry, the wait-timer wake)
go through the private `resumeInternal` and are **not** re-gated — they continue work an
already-authorized call started.

**Known gap, tracked separately:** ADR-0044's revise window parks the run on an ordinary `wait` node
(signal flavor) placed by the flow author, which the type-keyed gate cannot distinguish from any
other wait. A raw resume there still forces a resubmit without a `sys_approval_action` row. Filed as
a follow-up — closing it needs a per-suspension owner claim rather than a node-type one.

> **Note (2026-12-25, #45057), on the maintainer's four answers of 2026-12-24T16:12Z and
> 2026-12-25T01:57Z — what a resume may supply.** Whoever continues a paused run supplies what the
> waiting step asks for, in data and in route, and nothing else, at a step with a form and without one
> alike; a record a resume names is one the caller can read; a timed wait ends at its time, or by an
> operator. A refused resume applies nothing and leaves the run paused. The engine's own continuations
> and the approvals service's decisions are not a caller's resume. *(#46144.)* A resume's data is kept
> under the waiting step's id and takes only a place the run holds nothing in; what an earlier resume
> of that step sent may be sent again, and a list is sent whole.

## Addendum (2026-07-28, #3853) — the chain walk covers `map:` too, and the transport owns the `$` namespace

Two defects in the gate the addendum above describes, both demonstrated with a repro rather than
reasoned:

**1. `map:` was not walked.** `resumeInternal` handles the two linked-run correlations *oppositely*:
a `subflow:` pause DELEGATES the signal down to the child, while a `map:` pause RE-RUNS the map node.
The gate's chain walk followed only the first, so a run parked on a `map` node was judged on `map`
itself — `resumeAuthority: 'any'` — and let through even while the item it was waiting on sat on an
`approval`. Since `$mapState.started` is advanced past the in-flight item *before* the suspend, and
the re-entry records a result only when `$mapItemDone` is set, an empty-body resume of the map parent
**skipped that item's approval outright**, orphaning its still-pending request; a later real decision
then bubbled into a parent already waiting on the *next* item, cascading the misalignment. The map
parent's run id is the one a launcher holds, which is what made it reachable.

The walk now follows both prefixes. The unifying rule is that a linked-run pause is waiting on a
CHILD, so the child's node carries the authority — the gate reads *the item, not the loop*. The two
differ only in what continuing would mean: for `subflow` the signal lands on the child, for `map` it
advances past it. Both are refusals for the same reason.

**2. The transport could write the engine's variable namespace.** `signal.variables` are applied as
BARE flow variables, so a caller could set the exact handoff keys `bubbleToParent` uses
(`<nodeId>.$mapItemDone` / `$mapItemOutput`) and have the map record a per-item result for a decision
nobody made — with the node id readable from `GET /automation/:name`. The same hole reaches `$runId`,
which `approval` / `wait` nodes use to correlate external state back to a run. `$` is the engine's
namespace (`$runId`, `$flowName`, `$flowLabel`, `$record`, `$error`, `$parentRunId`, `$parentMapNode`,
`$parentOutputVariable`, `<nodeId>.$mapState`); authors never write there.

The **route** now refuses a resume whose `inputs` name anything in that namespace (`$…` or a `.$`
segment) with a 400. Deliberately at the transport and not in the engine: `bubbleToParent` legitimately
writes those keys in-process, and this is the same trust split the gate itself uses — strict at the
untrusted boundary, unrestricted for the code that already holds the authority. Refuse rather than
silently strip, so a mis-authored screen input fails at the door instead of many nodes downstream.

> **Half of this was wrong — see the addendum below (#3879).** Guarding `inputs` at the transport left
> `output` untouched, and `output` keys land under `${nodeId}.${key}`, which for a map-parked run is
> the map node itself — the identical reserved key, forgeable through the other field. The *placement*
> argument above was the error: "strict at the untrusted boundary" is right about where the rule
> BINDS, not about where it LIVES. The rule moved into the engine, at the one place a signal touches
> the variable map.

## Addendum (2026-07-28, #3879) — one chokepoint for the resume signal, because guarding a field at a time failed twice

The addendum above guarded `signal.variables` **at the route**. That closed one of two equivalent
paths into the same variable map and left the other open: `signal.output` keys are merged under
`${run.nodeId}.${key}`, and for a run parked on a `map` node `run.nodeId` **is** the map node — so
`{ "output": { "$mapItemDone": true, "$mapItemOutput": … } }` writes exactly the
`<mapNodeId>.$mapItemDone` the `inputs` guard had just refused. Demonstrated, then fixed.

Note what the map gate (#3853) still bought: a batch whose pending item sits on an `approval` is
refused before any of this, so the **approval bypass stayed closed**. The residual was forging the
recorded result of an item on an *ungated* pause — map-state corruption, not a decision bypass.

Two escapes with one shape is a design signal, not two bugs. The seam had **three** open-coded writers
into one variable map (`output` prefixed, `variables` bare, and the engine's own map handoff), so
"guard the field that was exploited" was always going to invite the next field. The fix is structural:

- **`applyResumeSignal` is the one place a resume signal reaches the variable map.** Both fields are
  collected into a single write list — already in final, prefixed form — checked, then applied. A new
  signal field is covered by construction rather than by remembering.
- **All-or-nothing.** A rejected signal applies nothing, not even legitimate keys sent alongside, and
  the check runs *before* the suspension is consumed, so the run stays parked and the real
  continuation still lands.
- **The engine owns the rule; the transport maps the verdict.** `resume` returns
  `{ success: false, code: 'invalid_signal' }` and the route answers 400. This corrects the placement
  argument in the previous addendum: "strict at the untrusted boundary" is right about where a rule
  BINDS, not where it LIVES — implemented in the transport it protected exactly one transport and one
  field of it, and the SDK, any future adapter, and `output` all sat outside it.
- **Engine-built signals are exempt via a module-private symbol** (`ENGINE_BUILT_SIGNAL`), stamped by
  `bubbleToParent` and the subflow output mapping — the only writers that legitimately set the handoff
  keys, and unreachable from a transport. Deliberately *not* `RESUME_AUTHORITY_SERVICE`: that marker
  answers "the owning service authorized this decision", and a service still has no business writing
  engine internals. Two different questions, two different markers.

## Amendment (2026-12-11, #40399) — the approval node restores the pre-submission values when a request is rejected or recalled

**Standing.** Proposed 2026-12-11, written for
[#40399](https://github.com/objectstack-ai/objectstack/issues/40399) (p2, `area:workflow`) on the
maintainer's order of 2026-12-08. The order was made in the owner walkthrough (segment 7,
approvals), on a comparison of mainstream platforms, verbatim and untranslated: 「A」. The card
carries the order and the comparison, and its triage record repeats both
([`7515131337`](https://github.com/objectstack-ai/objectstack/issues/40399#issuecomment-7515131337)).
`docs/adr/**` is Tier H (AGENTS.md Prime Directive 14): this amendment is accepted by the
maintainer's merge of the PR that carries it, and is in force from that merge. **It declares; it
implements nothing**: no schema key, no field, no engine code, no changeset. The card's items 2 to
4 build it after the merge ([Execution](#execution-after-the-merge)).

**What the merge confirms.** The order settles the direction: the platform puts the values back,
and no author has to draw it. Everything narrower is a proposal. The card proposes five defaults;
[The card's five defaults](#the-cards-five-defaults) restates them and says where each stands.
This amendment chose eleven further points where the card's words stop. Each is marked ▲ where it
stands, and all eleven are listed in
[Points the card's words do not settle](#points-the-cards-words-do-not-settle). A point that is
struck in review is rewritten before the merge.

### The gap

Take a record-triggered approval of a discount. The flow starts when `discount` is saved above a
threshold, and its approval node locks the record and mirrors the request's status onto a field. An
employee saves 25%. The owner rejects. The record keeps **25%**, and the only trace of the
rejection is the status field. A recall leaves the saved value in the same way. Reports, other
flows and every reader of the record then see a rejected value as if it were in force.

Today the only remedy is the flow author's: draw a revert on the `reject` edge. An owner who is not
a developer does not draw it. And it cannot cover a recall inside the revise window, which cancels
the run and runs nothing on the `reject` edge.

The platform cannot do it either, as it is built. A request stores the record as it was submitted,
in `payload_json`. The values the record held before the save exist in one place only: the
`previous` variable of the run, which the record-change trigger builds from the row the engine read
ahead of the write. The one precedent is narrow: on a recall, the status mirror puts its own field
back to the value it held at submit. [Readings](#readings-for-the-restore) has
the positions.

### R1 — The rule, and the transitions it acts on

**A request that ends without its approval puts the record back.** Where a request holds prior
values ([R3](#r3--what-a-request-holds-the-prior-values)) and its node has not switched the restore
off ([R6](#r6--the-node-key-and-what-validate-says)), the approvals plugin writes the fields the
triggering save changed ([R2](#r2--which-values-the-fields-the-triggering-save-changed)) back to
the values they held before that save ([R4](#r4--the-restore-write)).

It acts on three kinds of transition (*proposed*, the card's default ③).

- **A reject**: every reject that ends a request, at any approval node of the flow. In an approval
  of several steps, a reject at a later step puts the record back to the original values, the ones
  before the triggering save, and not to what an earlier step left. Who or what rejected does not
  matter: an approver, the revision limit's automatic reject
  ([ADR-0044](./0044-approval-send-back-for-revision.md) D2), or an escalation whose action is
  `auto_reject` ([ADR-0042](./0042-approval-sla-escalation.md)).
- **A recall**: the submitter's recall of a pending request, an administrator's override recall of
  a pending request, and the recall of a returned request inside the revise window (ADR-0044 D6).
- **An approval the platform abandons.** The card names one case: the sweep that releases a record
  held by a dead run. It closes the request as `recalled`, with no actor. ▲11 This amendment
  proposes two more that the card does not name, because the platform abandons an approval in them
  as it does in the sweep.
  - **The close of a request whose run the engine ended.** When the engine fails or cancels a run
    under a pending request, the plugin closes that request at once, with the close the sweep
    makes. The sweep remains the recovery for a run that dies where no release is told.
  - **An approval abandoned between two steps**, on an object that declares `closedStates`
    ([ADR-0162](./0162-an-object-declares-its-closed-states-the-record-and-its-lines-are-closed-to-change.md)
    D5): its run ended where a step could still follow. No request is open then. The plugin writes
    what a recall would have written, and the restore is part of that, read off the approval's
    latest request.

It does not act on an **approve**. It does not act on a **send-back for revision**: the request is
`returned`, the run is alive in the revise window, and the submitted values are what the submitter
revises there. And it does not act on a request that is **`cancelled`**: the record was deleted, or
the opening was voided.

▲1 **The restore is written at the transition.** It is written with the status mirror's write of
the same transition, and before the run, where it still lives, is resumed or cancelled. A node on
the `reject` branch that reads the record from the store therefore reads the restored values. The
run's own `record` variable is the copy taken when the run started, and it still carries the
submitted ones. The restore does not wait for the approval to be over, also where the `reject` edge
leads on to further nodes ([R6](#r6--the-node-key-and-what-validate-says) has the finding for an
edge that leads to more approval).

### R2 — Which values: the fields the triggering save changed

*Proposed*, the card's default ②: the scope is every field the triggering save changed.

**The triggering save** is the one update of the record that started the approval's run. **The
fields it changed** are the record's own stored fields whose value in the row as saved differs from
the value in the row as it stood before. A run already holds both rows: the record-change trigger
hands it the record and its pre-image.

▲2 Four things follow from reading the scope off those two rows. They are this amendment's reading
of the card's words.

- **The save as it landed.** A value the object's own hooks derived inside that write is part of
  the save. Where saving `discount` made a hook recompute `net_price`, both go back.
- **Not the status mirror field.** The field the request's node mirrors onto
  (`approvalStatusField`) is never in the set. The mirror owns it at every transition
  ([R7](#r7--beside-adr-0162-a-restore-never-writes-a-closed-value)).
- **Not what the platform computes or stamps.** A formula, a summary and the stamps the engine
  writes on every update are not put back. No write sets the first two, and the restore is itself
  an update that is stamped as one.
- **Not what the run does not hold.** A credential-class field and an `internal` field are never in
  the set. The trigger hands the run both rows with the first masked and the second left out
  ([ADR-0100](./0100-credential-field-channels.md)), so the run holds neither value and cannot tell
  that one changed. And the unit is the one record the request is about: a `master_detail` line, a
  parent, or any record the same user action changed in another write is not put back. A line's
  edit is its own save with its own pre-image, and this run holds only the record's.

> **Note (2026-12-22, PR [#43386](https://github.com/objectstack-ai/objectstack/pull/43386)).** What
> an approval's own save replaced stays its set. Where another approval overlapped it on the
> record, its restore is decided over both: see the Note at the end of
> [R8](#r8--beside-adr-0044-the-revise-window).

### R3 — What a request holds: the prior values

The card's item 2. **When a request opens, it stores the prior values of the set**: for each field
of [R2](#r2--which-values-the-fields-the-triggering-save-changed), the value before the triggering
save. They are one new field of `sys_approval_request`, beside the submit snapshot `payload_json`
(proposed name `prior_values_json`, ▲10). The restore reads them. So does the approver's view,
which can then show what stood before beside what was submitted.

- **Every request of the approval on the record carries the same originals.** A later step's
  request and a later round's request hold what the first held, and not a comparison with the
  record as it stands when they open. That is what makes a reject at any step a return to the
  original values. The revise window adds to the set
  ([R8](#r8--beside-adr-0044-the-revise-window)).
- ▲4 **A request also holds a reading of the record as it opens.** The tests of
  [R4](#r4--the-restore-write) and [R8](#r8--beside-adr-0044-the-revise-window) ask what the
  record held when a request opened. The submit snapshot does not answer that at a later step or a
  later round. At every opening it is drawn from the run's own copy of the record, which is taken
  when the run starts and is not read again. So as each request opens, the plugin reads the stored
  record, and keeps that reading on the request with the prior values: the fields of
  [R2](#r2--which-values-the-fields-the-triggering-save-changed)'s kind. A request that is sent
  back takes one more reading, as the revise window opens
  ([R8](#r8--beside-adr-0044-the-revise-window)). `payload_json` stays as it is, and so does
  everything that reads it, the status mirror's "value at submit" above all. The approver's view
  can read the opening reading too: at a later round it is what was submitted then, which the
  snapshot is not.
- **They are stored whatever the node's key says.** The key decides whether a transition restores
  ([R6](#r6--the-node-key-and-what-validate-says)). The approver reads the prior values either
  way.
- **They are served as the snapshot is.** The values come from the pre-image the run holds, which
  is masked and trimmed as [R2](#r2--which-values-the-fields-the-triggering-save-changed) says, and
  a reader is served them under the same field-level redaction as the snapshot.
- **Holding none is a recorded fact.** A request tells "no prior values" apart from "a set that is
  empty", which is an update that changed nothing the restore could put back. The approver's view
  and the answers of [R5](#r5--what-is-told-and-to-whom) read that difference.

*Proposed*, the card's defaults ① and ⑤: a request holds prior values only where **an update of
the record the request is about started the approval's run**, through a record-change trigger that
fired on an update. A run that a create started has none. Neither has a manual submit: a screen
flow, an action, an API or a schedule start. Neither has a request about another record than the
one whose update started the run, such as an item of a `map` over other records. They restore
nothing.

▲3 **The run the update started, and the runs under it.** An approval node may sit in a flow that
the triggered flow calls through a `subflow` node. Its request is about the same record, and it
holds the prior values as a request of the triggered run itself does. The automation service
already hands the approval node its tree's root run and the run that carries its record; it hands
the pre-image of the triggering save in the same way. A request opened before this is released
holds none, and an approval in flight is not judged again.

### R4 — The restore write

The card's item 3.

**Which fields a transition writes.** Every field of the stored set, with three exceptions. Each
is recorded on the request ([R5](#r5--what-is-told-and-to-whom)).

- **A value that moved** (*proposed*, the card's default ④). When a request is closed while it is
  `pending`, a field whose value no longer equals what the record held as that request opened is
  skipped. Someone changed it after the request opened, the approval did not judge that change,
  and the restore does not discard it. ▲4 Two things here are this amendment's.
  - **The comparison is with the reading taken as the request opened**
    ([R3](#r3--what-a-request-holds-the-prior-values)), and not with the request's submit
    snapshot. At a later step or round the snapshot is still the run's copy from its start, and
    against it every field a revision changed would read as moved.
  - **The test is on the value, and not on the node's `lockRecord`.** Under `lockRecord: false`
    any caller who may edit the record can have moved a value, and that is the case the card
    names. Under a node that locks, only a write the lock lets through can have, a system
    context's above all, and that write is not discarded either.

  Where the platform abandons an approval with no request open
  ([R1](#r1--the-rule-and-the-transitions-it-acts-on)), the test is made against the reading of
  the approval's latest request.
- **A closed value** ([R7](#r7--beside-adr-0162-a-restore-never-writes-a-closed-value)).
- **A value already there.** A field that holds its prior value is not written.

**How it is written.** One update of the record, made by the approvals plugin in a system context
and attributed as the status mirror's write of the same transition is attributed. As for the
mirror's write, the pending-approval lock and a closed state do not bind it, and **no rule or hook
of the app is set aside for it**. A validation rule, a `state_machine` rule that does not allow the
move back, or a hook of the app can refuse it.

**It is marked as the approval's own write.** The context of the write carries, as provenance, that
it is the restore of this approval. Only server code can set the mark, and it grants nothing, as
the run id a flow's write carries grants nothing. ▲5 The record-change trigger reads it for one
thing: **the write does not start a run of the approval's own flow**, the flow the triggering save
started. Without the mark, an approved 30% that was raised to 40% and rejected would be written
back to 30% and meet `discount > 20` again. Every other flow bound to the object, every hook, the
audit log and every recompute see an ordinary update of the record. That is deliberate, and it is
why the restore does not use `skipTriggers`: a flow that carried the submitted value somewhere
else, a sync or a notice of the new price, has to see it go back.

**A refusal is not lost, and it undoes nothing.** ▲6 The engine refuses the update whole, so a
refused restore puts back no field. The transition stands: the request keeps its status, the record
is released, the mirror writes and the run moves on. The record keeps the submitted values, and
[R5](#r5--what-is-told-and-to-whom) says who is told. A value that does not land without a refusal
is caught as well. A `readonlyWhen` that holds on a field drops the field's value from a system
context's write and does not refuse the write. One whose predicate faults does refuse it, and is
then a refusal like any other. So the plugin compares the record after the write with the prior
values, and records a field that does not hold its prior value as not restored. No verb runs a
restore again.
After a refused restore the way on is the app's own: change the rule or the hook, and edit the
record.

> **Amendment (2026-12-27, card
> [#46056](https://github.com/objectstack-ai/objectstack/issues/46056), PR
> [#46136](https://github.com/objectstack-ai/objectstack/pull/46136)) — a number goes back with its
> unit.** In force from the maintainer's merge of that PR. The rules above decide each field by
> itself. A number whose unit or currency stands in another field is not a value without that
> field: a load saved from 500 to 600 gram, which the approval's own flow then writes as 0.6
> kilogram, came back as 500 kilogram, because the save had not changed the unit and the unit was
> not in the set. This happened with no send-back too. The text above is left as written; for these
> fields this amendment stands before it.
>
> **The rule.** A number, the fields that say what it is in, and the other numbers in them are one
> **group**. Where the set holds a member of a group, and the unit no longer holds its value from
> before the triggering save (the moment of [R8](#r8--beside-adr-0044-the-revise-window)'s
> amendment of the same date) or somebody changed it after the request opened, **the whole group
> goes back, or the whole group stays as it is.** The unit goes back to that moment. A number goes
> back to **the last value the approvals read of it in that unit**. Otherwise each number is
> decided by itself, as before, with one difference, and the points below speak of the first case.
> The difference holds for every number, also for an amount whose currency stands on its parent
> record: a unit or a currency that the engine refuses (the list in point 4) counts as a closed
> value there too. The refused number stays, and so does every other field of the set in the same
> unit that would have to be written. Each is recorded as a closed value, and the other fields of
> the set go back. Before this amendment such a refusal refused the whole restore, as the text
> above says of any refusal.
>
> 1. **What a group is.** A number that names the field of its unit or currency on the same record
>    (`unitConfig` with `unitMode: 'record'` and its `unitField`, or `currencyConfig` with
>    `currencyMode: 'record'` and its `currencyField`); that field; the app's factor of the unit
>    (`unitConfig.baseQuantity.factorField`); the field of the base unit, where the base quantity
>    names its unit in a field; and every other number that names one of these fields. "The unit"
>    in this amendment is the unit or currency with the factor and the base unit. All members are
>    of [R2](#r2--which-values-the-fields-the-triggering-save-changed)'s kind, so the status mirror
>    field is never one. What the engine computes from a number (the base quantity, the factor
>    used, the home amount, the rate used) is no member: where the set holds one, it is recorded
>    with its number and decides nothing. A currency that stands on the parent record is not
>    reached, as no other record is. Fields that belong together and do not declare it are decided
>    one by one.
> 2. **The value a number goes back to.** The readings are those the requests already hold: the
>    record before the triggering save, as each request opened, and as each was sent back. Where
>    other approvals stand or stood on the record, theirs count too, with the record as each
>    approval's save left it ([R8](#r8--beside-adr-0044-the-revise-window)'s amendment, point 3). A
>    number of the set goes back to the last reading that holds it in the unit that goes back and
>    is not later than the one its prior value was read at: before the save, or, for a number first
>    changed in a revise window, that window's send-back. A number outside the set goes back to the
>    last reading that holds it in that unit. So a value that somebody else set of such a number in
>    the old unit, and that a request read, is not lost. Where no reading holds a number of the
>    group in that unit, the group stays.
> 3. **One of them moved.** Where the moved-value test above finds that somebody changed a member
>    after the request opened, the group stays. That holds also for a member that reads its old
>    value, and for one that is not in the set: half of that person's change would not be their
>    value any more. What the approval's own flow wrote before the request opened is in the opening
>    reading, and is not a move. A recall from the revise window makes no such test
>    ([R8](#r8--beside-adr-0044-the-revise-window)). The write is conditional on the record as it
>    was read: on its `updated_at`, or, on an object without one, on the values of the fields it
>    writes and of every member of the group. So a change to one member that lands in between is
>    not written over.
> 4. **One of them cannot be written.** The group stays, and the other fields of the set go back,
>    where a member would have to be written to a closed value
>    ([R7](#r7--beside-adr-0162-a-restore-never-writes-a-closed-value)); where the engine refuses
>    the unit or the currency (a unit retired since, an unknown or empty one, one of another
>    dimension, one with no factor; no currency, one with no exchange rate, no home currency set),
>    which counts as a closed value; and where a `readonlyWhen` holds on a member that would be
>    written, or on a factor that is sent beside its unit and holds its value. The restore asks for
>    that lock with the write itself: the engine then refuses the write before anything is written,
>    and the restore writes again without the group. For a member this replaces the drop that the
>    text above describes. A field outside a group is dropped and recorded as before.
> 5. **A member holds its value already.** It is not written, the others are, and all count as put
>    back.
> 6. **A rule or a hook of the app refuses the write.** The engine refuses it whole, so no field
>    goes back, and the refusal is told as above.
> 7. **What is recorded.** The restore's row ([R5](#r5--what-is-told-and-to-whom)) names each
>    member that is in the set, and each other member that somebody changed, that has no value to
>    go back to, or that does not hold that value. All carry the one outcome of the group: put
>    back, a closed value (point 4), not landed (a lock), or moved. Moved is also the reason for a
>    group that stays by point 2, or by points 3 and 5 of
>    [R8](#r8--beside-adr-0044-the-revise-window)'s amendment; of such a group by point 5 only the
>    members of the set are named.
> 8. **The limit.** A value that no request read is not known. Somebody changes another number of
>    the group while the first step is pending, and the approval's flow converts the record to
>    another unit before the next step opens: no reading holds that person's value in the old unit,
>    and the number goes back to the older one that the first step's request read as it opened.
>
> **Nothing more is stored.** The unit's value from before the save is the set's where the save
> changed the unit. Otherwise it is read off the submitted record that the approval's first request
> keeps (`payload_json`); where that record does not hold it, the group stays. The set of a request
> does not grow by the other members. A request that was open when this is released is put back by
> this rule too; the one exception is in [R8](#r8--beside-adr-0044-the-revise-window)'s amendment
> of the same date.
>
> **Where the code is.**
> `packages/plugins/plugin-approvals/src/approval-service/values-before-save.ts#withUnits`,
> `packages/plugins/plugin-approvals/src/approval-service/prior-values-restore.ts#decide`, and the
> pins in `packages/plugins/plugin-approvals/src/restore-prior-values-40399.integration.test.ts` and
> `packages/plugins/plugin-approvals/src/approval-service/prior-values-restore-40399.test.ts`.

### R5 — What is told, and to whom

The card's items 3 and 4.

- **One line on the request's trail.** A transition that had prior values to put back leaves one
  row on the request's audit trail, with no actor: the platform wrote it, and the row above it
  carries the person who rejected or recalled. It is a new audit kind (proposed name `restore`,
  ▲10). It names the fields that were put back and the fields that were skipped, each with its
  reason: the value moved, the prior value is a closed value, or the value did not land. Where the
  write was refused, it carries the refusal, with the refusing rule's own message. A request that
  holds no prior values, or an empty set, leaves no such row.
- **One entry on the record's activity.** The record's activity stream draws that row as one
  entry, 「已恢复为提交前的值」, naming the fields by their labels in the reader's language, as the
  stream draws the other approval steps from the same trail. A reader is named only the fields they
  may read. Where the restore was refused, the entry says that the values were not put back.
- **The person at the door.** The answer to a decision or a recall carries the outcome as fields:
  what was put back, what was skipped, and a refusal with its message. The console can then tell an
  approver in one message that the request is rejected and that the values could not be put back.
- **Where nobody is at the door**: the sweep, an ended run, a reject made by the platform's clock.
  A refused restore is then told to the organization's administrators, as a refused write of the
  status mirror is told on a field the object closes on.

### R6 — The node key, and what `validate` says

*Proposed*, the card's default ①. **The approval node's config gains one key, a boolean that is on
by default** (proposed name `restorePriorValues`, ▲10). It is declared on the node, beside
`lockRecord`, and it is judged on the node whose request ends: in an approval of several steps,
each node says for its own requests whether a reject, a recall or an abandonment of them restores.
Where the platform abandons an approval with no request open
([R1](#r1--the-rule-and-the-transitions-it-acts-on)), the key is judged on the node of the
approval's latest request. `false` switches the restore off for that node. Its requests still
store the prior values ([R3](#r3--what-a-request-holds-the-prior-values)).

"On by default for record-update-triggered approvals" is met by two halves together. The key is on
wherever it is not written, and it acts only where a request holds prior values. An author who
wants what the platform does today, a rejected proposal that keeps its proposed values so that it
can be edited and submitted again, writes `false`.

*Proposed*, the card's default ⑤, "`validate` says so". ▲7 The flow lint that `os validate`,
`os build`, `os lint` and the publish gate run reports two things. Both are findings that refuse
nothing.

- **A key that cannot act where it is written.** An approval node that writes the key as `true`, in
  a flow whose own start is not a record update. The flow restores nothing when it is started that
  way, and the finding says which start it has. A node that leaves the key out is not reported:
  every create-triggered approval would otherwise carry a finding its author can do nothing about.
- **A reject that leads to more approval.** An approval node whose restore is on and whose `reject`
  edge reaches an approval node, itself included. The next request would be asked to approve the
  values the reject has just put back. The finding names the two ways out: send the record back for
  revision through the `revise` edge (ADR-0044), or switch the restore off on that node.

### R7 — Beside ADR-0162: a restore never writes a closed value

The card asks this amendment to settle its rule against
[ADR-0162](./0162-an-object-declares-its-closed-states-the-record-and-its-lines-are-closed-to-change.md)
D5, which carries the maintainer's ruling of 2026-11-26, verbatim and untranslated:
「平台堵住：撤回不恢复关闭值」 (ruling record
[`7201405662`](https://github.com/objectstack-ai/objectstack/issues/36253#issuecomment-7201405662)).
**That rule stands as written, and this amendment re-reads none of its words.** The two are settled
as follows.

- **They put back different fields.** ADR-0162's rule is about the approval's status field: what
  the mirror writes there when a request is abandoned, in the order that record gives, and never a
  closed value. The restore puts back the fields the triggering save changed, and the status mirror
  field is never one of them
  ([R2](#r2--which-values-the-fields-the-triggering-save-changed)). So that order remains the only
  thing that chooses the status field's value, and the two writes never contend for a field.
- ▲8 **The restore keeps the same rule on its own fields.** A triggering save can itself have
  moved a state field out of a closed value: an elevated action that reopens a signed contract and
  changes its amount in one write is such a save. Putting that field back would close the record
  again. The restore does not do that: **it never writes a value the object declares closed for
  that field** (`closedStates`). The field is skipped, the skip is recorded
  ([R5](#r5--what-is-told-and-to-whom)), every other field of the set is put back, and the record
  stays open, as a document an approval opened stays open under ADR-0162. The app's own action
  closes it again. The reason is that record's own. The restore puts back the set, and not every
  edit, so a record that was edited in a revise window, or under a node that does not lock, would
  be closed over edits no approval has seen. The ruling's words name a recall. This amendment
  applies the rule to every transition of [R1](#r1--the-rule-and-the-transitions-it-acts-on), a
  reject included, for that same reason. The extension is this amendment's, and not the ruling's.
- **Nothing here waits for the approval to be over.** On a field an object closes on, ADR-0162
  holds each step's decision back until the approval is over for the record. That concerns the
  mirror's write of the outcome. The restore is written at the transition
  ([R1](#r1--the-rule-and-the-transitions-it-acts-on)) on such an object as on any other, in a
  system context, which neither the hold nor a closed state binds.

### R8 — Beside ADR-0044: the revise window

[ADR-0044](./0044-approval-send-back-for-revision.md) is unchanged: its statuses, its verbs, its
lock table (D6) and its `maxRevisions` guard stand. This amendment adds what the restore does
around the window.

- **A send-back restores nothing** ([R1](#r1--the-rule-and-the-transitions-it-acts-on)).
- ▲9 **A revision joins the set.** In the window the submitter may change fields the triggering
  save did not touch. The plugin takes a reading of the record when a request is sent back, as the
  window opens ([R3](#r3--what-a-request-holds-the-prior-values)). When the returned request is
  resubmitted, or recalled from the window, every field of
  [R2](#r2--which-values-the-fields-the-triggering-save-changed)'s kind that **is not yet in the
  set**, and whose value differs from that reading, joins the set. Its prior value is the
  reading's value: what the field held when the window opened. **A prior value the set already
  holds never changes.** A field the triggering save changed keeps its original through every
  round, however often it is revised. The next round's request carries the grown set. A reject of
  any round therefore puts back what the submission changed across its rounds, to the originals,
  and the record does not keep a revision no approval approved.
  - **Only the window counts.** A change made while the round was pending, under a node that does
    not lock or by a system context, is already in the send-back reading. On a field outside the
    set it does not join, so no restore puts it back, after a send-back as before one. On a field
    of the set, the test of [R4](#r4--the-restore-write) decides, for each request against its own
    opening reading.
    *(Amended 2026-12-27, #46056: "no restore puts it back" does not hold for a unit and the
    numbers in it. Where the set holds a number of that unit and the unit has to go back, the
    restore can write them too, as the amendment in [R4](#r4--the-restore-write) says.)*
  - **Inside the window, writers are not told apart.** ADR-0044 D6 opens the record to every
    editor there, and two readings name no writer. A change another writer makes inside the
    window, an integration's sync or another flow's write, joins as the submitter's revision
    does. The resubmission opens the next round on the record with that change in it, and a
    reject of that round puts it back with the rest. A recall from the window puts it back too.
    The restore's row names every field it put back ([R5](#r5--what-is-told-and-to-whom)), and
    that writer's own flows see the restore as an update ([R4](#r4--the-restore-write)).
    [Consequences](#consequences-of-the-restore) says what an app with such writers does.
- ▲9 **A recall inside the window restores without the moved-value test.** The request is
  `returned`, not `pending`, and nothing tells a revision of a field of the set from another
  writer's change to it inside the window: what the window holds is taken as the revision. The
  recall cancels the run, as today, and the restore is written before it does.
- **The revision limit's automatic reject is a reject**
  ([R1](#r1--the-rule-and-the-transitions-it-acts-on)).

> **Note (2026-12-22, PR [#43386](https://github.com/objectstack-ai/objectstack/pull/43386)) —
> approvals that overlap on one record.** The rules above speak of one approval. A returned request
> does not hold its record, and neither does an approval that stands between two steps, so another
> approval can open on the record before the first one ends. This Note adds what the restore does
> then. It rewrites no sentence above, and where no other approval overlaps, every rule stands as
> written. *Another approval* is one of another root run.
>
> **The rule.** When an approval ends without approving, each field it changed goes back to the
> value of the last approval on the record that was approved, or, where none was, to the earliest
> value. A value that somebody else changed meanwhile, outside any approval, stays.
>
> 1. **The approval that ends last puts the fields back.** While another approval that opened a
>    request on the record after this one's first request still has a request open, `pending` or
>    `returned`, no value is put back. When that one ends without approving too, its restore puts
>    back what both changed, and so on over every approval that overlapped. The rule holds for a
>    reject, the revision limit's reject, a recall, and the close of a request whose run ended.
> 2. **The value of an approved approval** is what the record held as its last request opened: its
>    `opening_reading` ([R3](#r3--what-a-request-holds-the-prior-values)). Changes made before it
>    was approved are not undone. An approval that stands between two steps counts with the step
>    that was approved. If it ends without approving later, it no longer counts, and point 1
>    applies. One that was rejected, recalled or abandoned between two steps approved nothing.
> 3. **The earliest value** goes by the time a value was read, not by which approval opened first:
>    a prior value of the triggering save was read as the approval opened, one that joined the set
>    in a revise window as the request was sent back.
> 4. **What an approval changed** is what R2 and this section say: the fields of its triggering
>    save, and those that hold another value as one of its revise windows closes than as it opened,
>    whoever changed them. A window during which another approval was approved counts from the
>    approved values, and only once the request was submitted again: until then nothing in it was
>    put to an approver, and it stays.
> 5. **Nothing more is stored.** The restore reads the readings that every request on the record
>    already holds, each with its time. The set of a request never changes for another approval's
>    sake, and the approver's view shows what that approval's own save replaced, as before.
>    [R4](#r4--the-restore-write)'s moved-value test and the closed values of
>    [R7](#r7--beside-adr-0162-a-restore-never-writes-a-closed-value) apply to the request that
>    ends last.
> 6. **The switch and the unrecorded set are an approval's own.** A node that switches the restore
>    off ([R6](#r6--the-node-key-and-what-validate-says)) keeps the changes of its own approval on
>    the record, and an approval whose set is not recorded has none to put back. Where such an
>    approval ends last, the fields that others left are put back all the same. The answer and the
>    trail row then name those fields; that the approval's own set is not recorded is in the server
>    log. Where no other approval left a field, both stay as R5 and R6 say.
> 7. **The status field.** A `returned` request that is closed writes it only where no approval
>    opened after it mirrors onto the same field, an abandoned one not counted. A `pending`
>    request writes its own. No restore puts back a field that one of the overlapping approvals
>    mirrors onto.
>
>    *(Added 2026-12-25 on card
>    [#42883](https://github.com/objectstack-ai/objectstack/issues/42883); built by PR
>    [#43797](https://github.com/objectstack-ai/objectstack/pull/43797), merge `6fe2a343b`. The
>    point above is left as written.)* An approval that ended with no decision in another way is not
>    counted either: one that was recalled, by a person or by the sweep, and one whose opening was
>    cancelled. It stops counting once what it changed was put back. And an outcome that is held
>    back ([ADR-0162
>    D5](./0162-an-object-declares-its-closed-states-the-record-and-its-lines-are-closed-to-change.md))
>    reads this point as a `returned` request does: it writes the field only where no approval that
>    opened after it was decided, and it waits while one is not over, with no timer. Where a newer
>    approval ended without approving and the record still holds a value it brought that the older
>    one was not decided on, the outcome is not written, and the field is left as an abandoned
>    approval leaves it. An approval that stopped between two steps has no outcome and does not
>    wait. Code: `packages/plugins/plugin-approvals/src/approval-service/late-outcome.ts`; the
>    customer's words are in `content/docs/automation/approvals.mdx`.
>
> [What this amendment does not reach](#what-this-amendment-does-not-reach) says of a second
> approval started from inside the revise window that its prior values are the first submission's
> and not the originals. That stays true of its prior values. By the rule above the record goes
> back to the originals all the same where neither approval approves. ADR-0044's advice, to gate
> the start condition on the mirrored status field, stands.
>
> **Limits.** Point 4 takes every change in a revise window as the approval's own, as this section
> does for one approval. So a value that somebody else, or the other approval's flow, writes after
> that approval was approved goes back to the approved value if the returned request is then
> submitted again and rejected. The readings do not say who wrote it. An approval that opens
> between the reading and the writes that follow it is not seen. A request opened before requests
> recorded their readings adds nothing to the restore of another approval.
>
> **Where the code is.**
> `packages/plugins/plugin-approvals/src/approval-service/overlapping-approvals.ts#overlappingApprovals`,
> `packages/plugins/plugin-approvals/src/approval-service.ts#leftToOtherApprovals`,
> and the pins in
> `packages/plugins/plugin-approvals/src/approval-overlapping-restore.integration.test.ts`, which
> run random orders of up to three approvals against the rule.

> **Amendment (2026-12-27, card
> [#46056](https://github.com/objectstack-ai/objectstack/issues/46056), PR
> [#46136](https://github.com/objectstack-ai/objectstack/pull/46136)) — every field goes back to
> one moment.** In force from the maintainer's merge of that PR. ▲9 above puts a field that joined
> the set in a revise window back to what the send-back read. The other fields go back to before
> the save that started the approval. The record then held values of two moments. The text above is
> left as written; the last value it names for such a field is replaced by this one.
>
> **The rule.** The moment is **before the save that started the approval, for every field of the
> set**, also for one that was first changed in a revise window. The save left such a field alone,
> so its value then is the one in the submitted record that the approval's first request keeps
> (`payload_json`). Where that record does not hold the field, it goes back to what the send-back
> read, as before. A number whose unit has to go back follows [R4](#r4--the-restore-write)'s
> amendment of the same date: its unit goes back to this moment, and the number to the last value
> read in that unit.
>
> 1. **What joins the set does not change.** A field joins where its value differs from the
>    send-back's reading, as ▲9 says, and only the value it goes back to is another one. The two
>    differ where something wrote the field between the save and the send-back: the approval's own
>    flow, or another writer.
> 2. **What it costs.** Where another writer set a field while the request was pending, and the
>    same field is then changed in the window, a reject, or a recall from the window, puts back the
>    value from before the save and not that writer's. A field that nobody changes in the window is
>    not in the set, and that writer's value stays, as before. Two things differ for a group of
>    [R4](#r4--the-restore-write)'s amendment. A unit that such a writer changed goes back with a
>    number of the set once the request was sent back, at a recall from the window or a reject of
>    the next round: that round's opening reading holds that writer's unit, so it does not read as
>    moved. And a number that was first changed in the window, and whose unit has to go back, goes
>    back to the last value read in that unit. Where somebody else changed it between the save and
>    the send-back, and the send-back read it in the old unit, it goes back to that reading and not
>    to the value from before the save. The approver's page names the value from before the save
>    for a field that the request records as joined at a send-back, which is then the older one.
> 3. **Where approvals overlap**, the earliest value (point 3 of the Note above) of a field that
>    joined in a window is the one from before its approval's own save, and it counts from that
>    approval's opening, as the save's own fields do. Where another approval was approved after
>    that opening, the approved values are the moment, as point 2 of the Note says. Where an
>    approval that keeps its changes (point 6 of the Note) opened a request in between, and the
>    field is in its set or its set is not recorded, the send-back's reading stands, so that what
>    it keeps is not undone. For a group, the unit is taken from the earliest moment of its members
>    in the set, and the numbers follow [R4](#r4--the-restore-write)'s amendment. The readings are
>    those of every approval on the record, with the record as each one's save left it. Where an
>    approval ended and put its own changes back, a reading taken while those changes stood, after
>    its save and up to its end, counts without the fields of its set and with all the others, and
>    the record just before its save counts whole. Where several such approvals overlapped, that
>    time runs to the end of the last. So a value that such an approval had set and put back is not
>    taken, and one that somebody else set, and that it read, is. Where the unit holds its value
>    and a number's own moment had another unit, the number goes back to the last value read in the
>    unit that stands, and stays where none was. Where an approval that keeps its changes opened a
>    request after the moment, and the unit is in its set or its set is not recorded, the group
>    stays.
> 4. **A held-back rejection** (point 7 of the Note) is written also where the record holds what
>    this restore puts back, and not only the values of the request's set: a field of the set at
>    its value from before the save, and a member of a group at any value this approval read of it,
>    or that any approval read or saved before this request opened. What the first newer approval
>    found is, for the members of a group, the record before that approval's save, where its set is
>    recorded. For every held-back outcome a number counts only where the same reading holds the
>    unit that the record holds now: a number beside another unit is a change that nobody approved,
>    and the outcome is not written.
> 5. **An older request.** The set is stored as before, and the value to put back is decided as the
>    restore is written, so a request that was open when this is released is put back by this rule
>    too. One exception: an approval with a request opened before requests recorded which fields
>    joined at a send-back, and that was sent back since, does not tell a value of the save from
>    one of the window where the send-back read the same value. Such a value is put back as it is
>    held. Where it is a number of a group, that holds only where the record before the save, every
>    reading since and the record now hold one and the same unit. Otherwise, and where it is the
>    unit itself, the members of that group that are in the set stay. The same goes for a field
>    first changed in a window that the submitted record does not hold. Such an approval that was
>    never sent back follows the rule in full. A field that a server of an earlier release let join
>    without recording it is taken for the save's, and goes back to the value held.
>
> **Where the code is.**
> `packages/plugins/plugin-approvals/src/approval-service/values-before-save.ts#heldBeforeSave`,
> `packages/plugins/plugin-approvals/src/approval-service/overlapping-approvals.ts#overlappingApprovals`,
> `packages/plugins/plugin-approvals/src/approval-service/late-outcome.ts#unapprovedChange`, and the
> pins that [R4](#r4--the-restore-write)'s amendment names, with those in
> `packages/plugins/plugin-approvals/src/approval-overlapping-restore.integration.test.ts` and
> `packages/plugins/plugin-approvals/src/approval-late-outcome.integration.test.ts`.

> **Note (2026-12-27, #46263; built by #44682, #44915 and #45271), on the maintainer's answers of 2026-12-24T03:11Z
> 「不再走,平台拦下(推荐)」 and 2026-12-25T00:10Z 「不能,以新审批为准」 — a newer approval closes an older
> one.** Where an object closes on a status field an approval mirrors onto, a newer approval settles
> what an older one may still do. *Newer* is the approval whose first request opened later. Two rules
> follow, each with its own test.
>
> - **An approval opens no further request** once a newer approval was *decided* on the record — it
>   ended in a value the object closes on, and the field reads a closed value now. A resubmission of the
>   older approval's returned request is refused, with nothing recorded; the request can still be
>   recalled. Where the app moved the field to an open value since, the older approval goes on.
> - **A later step of such an older approval opens nothing** and follows none of its out-edges: its run
>   is cancelled, a batch goes on to its next item, the submitter and the administrators are told, the
>   status field is not written, and the values the approval changed follow
>   [R1](#r1--the-rule-and-the-transitions-it-acts-on) (seat, 2026-12-24).
> - **The flow after an approval goes no further** from a pause once a newer approval *opened* a request
>   on the same field since the older approval's own outcome was written on the record as a value the
>   object closes on, whatever became of that request. This reads the approvals only; what the record
>   holds now does not count. The run
>   is cancelled, a batch goes on to its next item, the submitter and the administrators are told, and
>   the record is not written.
> - **Where the object closes on `rejected` alone**, the flow after an approval that was approved goes
>   no further once a newer one was rejected and the field reads a closed value; where the app moved the
>   field to an open value since, the older approval goes on (seat, 2026-12-25T00:30Z). The mirror case,
>   an object that closes on `approved`, is the one above.

### The card's five defaults

The card proposes them "for the maintainer to confirm in that PR". Each is quoted as the card words
it.

| | The card's words | Where it stands |
|---|---|---|
| ① | "on by default for record-update-triggered approvals, with a node key to switch it off" | [R6](#r6--the-node-key-and-what-validate-says), [R3](#r3--what-a-request-holds-the-prior-values) |
| ② | "scope: every field the triggering save changed" | [R2](#r2--which-values-the-fields-the-triggering-save-changed) |
| ③ | "restore on reject (any step of a multi-step approval, back to the original values) and on recall (including recall inside the revise window) and on the dead-run sweep; no restore on approve or on send-back for revision" | [R1](#r1--the-rule-and-the-transitions-it-acts-on), [R8](#r8--beside-adr-0044-the-revise-window) |
| ④ | "with `lockRecord: false`, a field whose current value no longer equals the submitted value is skipped and the skip is recorded" | [R4](#r4--the-restore-write), [R5](#r5--what-is-told-and-to-whom) |
| ⑤ | "create-triggered and manual submits have no prior values: no restore, and `validate` says so" | [R3](#r3--what-a-request-holds-the-prior-values), [R6](#r6--the-node-key-and-what-validate-says) |

### Points the card's words do not settle

Each is this amendment's choice inside the order. Where another reading was weighed, it is in
[Alternatives considered](#alternatives-considered-for-the-restore), under the same mark.

| | Where | What this amendment chose |
|---|---|---|
| ▲1 | R1 | The restore is written at the transition, before the run moves on. It does not wait for the approval to be over. |
| ▲2 | R2 | The scope is read off the saved row and its pre-image. Values a hook derived in the save are in. The status mirror field, computed and stamped fields, credential-class and internal fields, and other records are out. |
| ▲3 | R3 | A request opened in a `subflow` under the triggered run holds the prior values too. |
| ▲4 | R3, R4 | The moved-value test is on the value, for every request closed while `pending`, whatever `lockRecord` says. It compares with a reading of the record taken as that request opens, which the request keeps, and not with the submit snapshot. |
| ▲5 | R4 | "The same flow" is the flow the triggering save started. Every other flow, hook and log sees the restore as an ordinary update. |
| ▲6 | R4, R5 | A refused restore puts back nothing and undoes nothing. No verb runs it again. It is told to the person at the door, or to the administrators where nobody is. |
| ▲7 | R6 | `validate` reports a `true` that cannot act, and a `reject` edge that leads to more approval. Both findings refuse nothing. |
| ▲8 | R7 | The restore never writes a closed value, at a reject as at a recall. |
| ▲9 | R8 | Fields first changed inside the revise window join the set, measured from a reading taken at the send-back. A prior value the set already holds never changes. Writers are not told apart inside the window, so another writer's change there joins and is put back too. A recall inside the window restores without the moved-value test. *(Amended 2026-12-27, #46056: such a field joins as before, and goes back to its value from before the triggering save. A number whose unit has to go back goes back with it, to the last value read in that unit. See the amendments in R8 and R4.)* |
| ▲10 | R3, R5, R6 | Three names: the request field `prior_values_json`, the audit kind `restore`, the node key `restorePriorValues`. The build's PRs carry them, with their declarations. |
| ▲11 | R1 | Beside the dead-run sweep the card names, the restore acts on two more abandonments: the close of a request whose run the engine ended, and an approval abandoned between two steps on an object that declares `closedStates`. |

### What this amendment does not reach

- **Lines and other records** ([R2](#r2--which-values-the-fields-the-triggering-save-changed)). An
  approval that gates a document through its lines, in a flow that starts on a summary of them,
  has no stored field of the record to put back.
- **An approval that opens no request.** Where the first step fails to open, on a policy of `fail`
  with no approver or on a refused `pending` that voids the opening, the saved values stay, as
  today. The run's failure is what tells.
- **A run that ends while its request is `returned`.** The sweep and the ended-run close act on
  `pending` requests, and the revise window's node pairs no release with its pause. A run that
  ends while it stands in the window therefore leaves the returned request, and the record's
  values, as they are. This amendment adds no writer for that case. A card that adds one restores
  as a recall from the window does ([R8](#r8--beside-adr-0044-the-revise-window)).
- **A second approval started from inside the revise window.** ADR-0044's Consequences warn that an
  edit in the window can fire the flow's trigger again and open a parallel run. That run's prior
  values are what the record held before that edit: the first submission's values, and not the
  originals. ADR-0044's advice stands and matters more now: gate the start condition on the
  mirrored status field.
- **A run that ends between two steps on an object that declares no `closedStates`.** Nothing
  judges there whether an approval is over, so nothing abandons it. The record keeps the
  submitted values and the earlier step's outcome.
- **What the approval's own flow writes between two steps.** A node that updates the record after
  one step and before the next changes it outside the triggering save and outside a revise
  window. Those fields do not join the set, and a reject at the later step leaves them. Where
  such a write touched a field of the set, the next request's opening reading has it, and the
  reject puts that field back to its original.
  *(Amended 2026-12-27, #46056: where the set holds a number of that unit, a unit or currency such a
  write changed goes back, and the other numbers in it with it, as the amendment in
  [R4](#r4--the-restore-write) says.)*
- **What other automation already did with the submitted values.** A message that was sent stays
  sent. A flow that pushed the value elsewhere sees the restore as an update and can push it back
  ([R4](#r4--the-restore-write)). Nothing here does that for it.
- **An approved request.** Its prior values stay on the request as its history. No verb undoes an
  approval.

### Consequences of the restore

- **Published flows change behaviour when the build is released.** From then on, every approval
  that a record update starts restores on a reject or a recall, with no edit to the flow. The
  release says so, with the one-key way out. The build's PR declares what kind of protocol change
  it is under [ADR-0087](./0087-metadata-protocol-upgrade-contract.md); this amendment expects a
  change of meaning, since a default now acts on metadata that is already published, and not only
  an added key.
- **An author's own revert on the `reject` edge becomes redundant.** It writes the values the
  restore has already written, and it can be removed. The skill text that teaches a rollback
  through a back-edge on `reject` is rewritten with the build: with the restore on, that back-edge
  is the second finding of [R6](#r6--the-node-key-and-what-validate-says).
- **Flows bound to the object see two updates**, the save and the restore, where they saw one.
- **A change another writer makes inside a revise window is put back with the revision**
  ([R8](#r8--beside-adr-0044-the-revise-window)), by a later reject or by a recall from the
  window, also on a field the submission did not concern. The request's trail and the record's
  activity name the field. An app whose integrations or flows write a record while it is sent
  back either gates those writes on the mirrored status field or switches the restore off on the
  node. A change made while a request is pending never joins the set.
  *(Amended 2026-12-27, #46056: it still never joins. It can be put back all the same: on a field
  that is then changed in a revise window, and on a unit and the numbers in it. See the amendments
  in [R8](#r8--beside-adr-0044-the-revise-window) and
  [R4](#r4--the-restore-write).)*
- **Each request stores one more JSON value**: the prior values, and the reading of the record at
  its opening. The approver's view can show before and after.
- **Under a node that does not lock, a skipped field keeps a value no approval approved.** That is
  `lockRecord: false` as it is today. The difference is that the request and the activity now say
  which field.
- **Two published vocabularies grow**: the node's config by one key, and the audit kinds by one
  value. The second has two sources that move together, the trap ADR-0044's Consequences name.
- **The console follows**: the key in the node inspector, the prior values in the approver's view,
  and the restore's outcome in the answer to a decision. Each is a card of the build.

### Alternatives considered for the restore

The card compares three families of platform. None of them leaves a rejected value stored, ungated
and unrestored, which is what ObjectStack does today.

- **Leave the revert to the flow's author**, as rejection field updates the author configures
  (Salesforce, Zoho, ServiceNow). Not chosen, by the order. It is today's remedy: an owner who is
  not a developer does not draw it, and no edge runs on a recall inside the revise window.
- **Gate the stored value on a status** (Odoo, HubSpot, Dynamics Business Central, SAP). The value
  stays stored and every reader has to honour the gate: each report, each flow, each integration.
  One reader that does not is the present defect again.
- **Apply the change only when it is approved** (Workday, 飞书项目). The save would not land until
  the approval does. That is a second write path beside the record, with a store for pending
  changes and a reading of "the current value" for every surface. The order chose the restore.
- **Put the whole pre-image back.** Not chosen: it would overwrite every edit made since, on fields
  the approval never concerned.
- **Restore when the approval is over, and not at the transition** (▲1). Nodes on the `reject`
  branch would read the rejected values, and "over" is judged today only on objects that declare
  `closedStates`. The card's words are a reject at "any step".
- **Hold prior values only in the triggered run itself** (▲3). An approval kept in a shared flow
  and called from several triggered flows, a common way to reuse one, would restore nothing, and
  nothing in its definition would say why.
- **Run the moved-value test only under `lockRecord: false`** (▲4), as the card words it. Under a
  node that locks, a value a system context moved would be overwritten with nothing said.
- **Compare with the request's submit snapshot** (▲4), which is already stored. At a later step or
  round it is the run's copy from the run's start. A reject of round two would find every revised
  field moved and skip it, and the record would keep the revision. Taking the snapshot from a read
  at each opening instead was not chosen either: the status mirror reads its "value at submit"
  from the snapshot, and at a later step that read would return a status the mirror itself wrote.
- **Restore on the dead-run sweep alone** (▲11), as the card words it. The ended-run close is the
  sweep's close made at once, for a run whose end the engine tells. Which of the two closes a
  request depends on how the run died, and the record would keep or lose the rejected value by
  that. Between two steps the approval is abandoned as surely, with no request left to close.
- **Mark the restore with `skipTriggers`** (▲5). It withholds every flow, and a flow that carried
  the submitted value elsewhere would never see it go back.
- **Refuse the reject or the recall when the restore is refused** (▲6). A submitter must be able
  to withdraw, the sweep cannot be refused at all, and a rule of the app would then decide who may
  reject.
- **Report every approval that cannot restore** (▲7). Every create-triggered approval would carry
  a finding with nothing to fix.
- **Put a closed value back as well** (▲8), on the reasoning that the restore undoes the change
  that opened the record. It does not undo the edits of a revise window or of a node that does not
  lock, and the option the maintainer chose on 2026-11-26 reads
  「ADR 加一条：撤回永远不把状态写回关闭值」.
- **Measure the revision from the round's opening** (▲9), with the reading the request already
  holds. The span would take in the round's pending time. A change another writer made then would
  join and be put back after a send-back, where a reject of the same round would have kept it.
- **Join only what the submitter wrote inside the window** (▲9). The plugin would have to follow
  every update of a record while its request is returned, and note the writer. A colleague's fix
  made for the submitter would stay after a reject. And the submitter of a record-triggered
  approval is whoever made the triggering save, which can be an integration's account and not the
  person who revises. Two readings need no follower, and they take in every revision.
- **Keep the scope to the triggering save through every round** (▲9). A record rejected at round
  two would keep what the revision changed, which no approval approved.

### Execution (after the merge)

Nothing below is claimed before the merge. Each item is a build card under the card this amendment
was written for, with its own claim, and none publishes a key ahead of its enforcement
([ADR-0078](./0078-no-silently-inert-metadata.md)).

1. **Prior values on the request** (the card's item 2). The automation service hands the pre-image
   to the approval node. The plugin computes the set and stores it as each request opens, with a
   reading of the record at that opening and one more at a send-back, carries it across steps and
   rounds, and grows it at a resubmission or a recall from the window
   ([R2](#r2--which-values-the-fields-the-triggering-save-changed),
   [R3](#r3--what-a-request-holds-the-prior-values), [R8](#r8--beside-adr-0044-the-revise-window)).
   The approver's read serves the prior values and the opening reading under the snapshot's
   redaction.
2. **The restore** (item 3). The node key, with its form row, its reference docs and its runtime
   proof ([ADR-0054](./0054-runtime-proof-for-authorable-surface.md)). The write at each transition
   of [R1](#r1--the-rule-and-the-transitions-it-acts-on), with the exceptions of
   [R4](#r4--the-restore-write) and
   [R7](#r7--beside-adr-0162-a-restore-never-writes-a-closed-value). The moved-value read and
   the update are made so that no edit lands between them unseen: in one unit of work, or as an
   update conditional on the values read, and the build's PR says which. The own-write mark, and the
   record-change trigger's reading of it. The outcome on the answer, on the trail and in the
   administrators' notice ([R5](#r5--what-is-told-and-to-whom)). The two lint findings
   ([R6](#r6--the-node-key-and-what-validate-says)).
3. **The activity entry** (item 4). The audit kind in both of its sources, the stream's entry, and
   its sentence in every locale the plugin ships.
4. **The words.** The automation skill's approval reference, the approval docs, and the release's
   note on the changed default.

The tests are the cost, as in ADR-0044: a reject at the first and at a later step × a recall while
pending, by override and inside the revise window × the dead-run sweep, an ended run and an
abandonment between two steps × a revision that touches new fields and one that revises a field of
the set, rejected at the next round × another writer's change while a round is pending (kept) and
inside the window (put back) × `lockRecord` on and off with a moved value × a closed prior
value × a refused restore and a dropped value × a start that is not an update × a request in a
`subflow` × the restore write starting no run of its own flow while it still starts another
flow's.

### Readings for the restore

Read on `objectstack-ai/objectstack` `main` at `a0a6aea859`, the commit this amendment's branch
starts from. They read the same at `ae81901a07`, the commit of `main` the branch carries: no file
named below moved between the two.

- A request stores the submitted record and nothing of what stood before:
  `packages/plugins/plugin-approvals/src/approval-service.ts#openNodeRequest`,
  `packages/plugins/plugin-approvals/src/approval-service.ts#snapshotRecord`,
  `packages/plugins/plugin-approvals/src/sys-approval-request.object.ts#payload_json`. At every
  step and round the node hands the request the run's own copy of the record, `$record`:
  `packages/plugins/plugin-approvals/src/approval-node.ts#registerApprovalNode`. A reader is served
  the snapshot under field-level redaction:
  `packages/plugins/plugin-approvals/src/payload-redaction.ts`.
- The pre-image reaches a run as its `previous` variable, masked and trimmed as the record is:
  `packages/triggers/trigger-record-change/src/record-change-trigger.ts#buildContext`,
  `packages/services/service-automation/src/dag-traversal.ts#seedRunVariables`.
- Which trigger tokens start a flow on an update:
  `packages/spec/src/automation/record-change-trigger-events.ts#recordChangeTriggerFiresOnUpdate`.
- The transitions. A decision: `packages/plugins/plugin-approvals/src/approval-service.ts#decide`.
  A recall, which inside the revise window cancels the run:
  `packages/plugins/plugin-approvals/src/approval-service.ts#recall`,
  `packages/services/service-automation/src/run-resume.ts#cancelRun`. A request the platform
  abandons: `packages/plugins/plugin-approvals/src/approval-service.ts#abandonForDeadRun`, reached
  from `packages/plugins/plugin-approvals/src/approval-service.ts#releaseDeadRunRequests` and from
  `packages/plugins/plugin-approvals/src/approval-ended-run-close.ts#closeRequestForEndedRun`. A
  send-back and a resubmission:
  `packages/plugins/plugin-approvals/src/approval-service.ts#sendBack`,
  `packages/plugins/plugin-approvals/src/approval-service.ts#resubmit`. The revise window's
  pause, which arms nothing and pairs no release:
  `packages/plugins/plugin-approvals/src/approval-revise-node.ts`.
- The status mirror, what it puts back when a request is abandoned, how its write is attributed and
  how a refused write is told:
  `packages/plugins/plugin-approvals/src/approval-service.ts#mirrorStatusField`,
  `packages/plugins/plugin-approvals/src/approval-service.ts#mirroredStatusValue`,
  `packages/plugins/plugin-approvals/src/approval-service.ts#abandonedValueOnClosingField`,
  `packages/plugins/plugin-approvals/src/approval-service.ts#attributedMirrorContext`,
  `packages/plugins/plugin-approvals/src/approval-service.ts#reportRefusedMirror`.
- What the automation service hands the approval node today:
  `packages/plugins/plugin-approvals/src/approval-node.ts#rootRunOf`,
  `packages/plugins/plugin-approvals/src/approval-node.ts#recordRunOf`.
- The node's config: `packages/spec/src/automation/approval.zod.ts#lockRecord`,
  `packages/spec/src/automation/approval.zod.ts#approvalStatusField`,
  `packages/spec/src/automation/approval.zod.ts#maxRevisions`.
- Provenance on a write, and the flag that withholds every flow:
  `packages/spec/src/kernel/execution-context.zod.ts#flowRunId`,
  `packages/spec/src/kernel/execution-context.zod.ts#skipTriggers`.
- A `readonlyWhen` that holds drops the value from a system context's write without refusing it,
  and one whose predicate faults refuses the write:
  `packages/objectql/src/validation/rule-validator.ts#stripReadonlyWhenFields`.
- The audit kinds and the activity stream that draws them:
  `packages/spec/src/contracts/approval-service.ts#APPROVAL_ACTION_KINDS`,
  `packages/plugins/plugin-approvals/src/approval-activity-feed.ts#bindApprovalActivityFeed`.
- The flow lint: `packages/lint/src/lint-flow-patterns.ts#lintFlowPatterns`.
- The author's remedy today, as the automation skill teaches it:
  `skills/objectstack-automation/references/state-machines-and-approvals.md`.

## Addendum (2026-12-20, #42172) — the decision-admission seam: the owning flow's service judges a decision, and a recall, before it is recorded

Written for [#42172](https://github.com/objectstack-ai/objectstack/issues/42172), the addendum
ruling record [`7447207335`](https://github.com/objectstack-ai/objectstack/issues/39145#issuecomment-7447207335)
(#39145, letter A, 2026-12-05) owes beside its framework PR. It describes code already on `main`:
the seam from PR [#39143](https://github.com/objectstack-ai/objectstack/pull/39143) (merge
`08255e06`, ruling record
[`7344644972`](https://github.com/objectstack-ai/objectstack/issues/39126#issuecomment-7344644972),
#39126, option A, 2026-12-02) and its widening to the recall door by PR
[#42169](https://github.com/objectstack-ai/objectstack/pull/42169) (merge `be766418`). It
decides nothing new and changes no rule above. Like the #3801 addendum it records a seam on the
approval trust boundary: there the question was who may *continue* a parked approval; here it is
who, besides the approvals service's own rules, may *refuse* an ending before it is written.

**The gap it closes.** The approvals service records a decision (the `sys_approval_action` row,
the request's terminal status, the approver index, the status mirror) and only then resumes the
owning flow. A rule the owning flow enforces in a node after the approval therefore met a decision
already recorded: it could only fail the resume (`500 RESUME_FAILED`), which left the request
reading decided and told the submitter nothing. The first such owner was the cloud marketplace
review, whose `marketplace.finalize` refused an administrator's override approval after the record.

**The seam.** A service that owns a flow's approval steps registers a check for that flow:
`IApprovalService.registerDecisionAdmission({ flow, check })` (the contract is
`ApprovalDecisionAdmission` in `@objectstack/spec/contracts`). Its rules, as built:

- **Keyed by flow name, one owner per flow.** Every request an approval node of that flow opened
  is asked; the check narrows by `packageId` / `nodeId` itself. A second registration for a flow
  already held throws and replaces nothing. A flow with no registration is asked nothing, and its
  doors behave as before the seam.
- **What it is asked.** One decision, as the verb it records (`ApprovalDecisionVerb`): `approve`,
  `reject`, `revise` (an ADR-0044 send-back), and `recall`. A send-back past the step's revision
  budget records a `reject` and resumes the reject edge, so it is asked as `reject`, never as
  `revise`. Every fact in the input is read off the stored request and the decider's resolved
  context, never off the caller's claim; `viaOverride` reports the arm the decision took (the
  #3424 administrator override), not the decider's standing.
- **Where it is asked.** In `decideNode`, `sendBack` and `recall`, after each door's own refusals
  and before its first write. Every route that decides goes through one of them: the REST routes,
  the action door, the action link and the SLA sweep's auto-decision, for a slot holder and the
  override alike.
- **Refusal.** The check answers a refusal (`userMessage`, optional English `message`): the door
  answers `403 FORBIDDEN` with that `userMessage`. The door itself records nothing: the request
  stays as it was (pending, or `returned` for a recall from the revise window), its approvers and
  the approver index are unchanged, the run stays parked and the door notifies no one. Only
  `undefined` / `null` admits; any other answer refuses. A check that throws fails closed: its
  throw reaches the caller as thrown and the door records nothing.
- **What the routes leave behind.** The holds above are the door's. Two routes write to the
  request's own trail or token before or after it. The action link consumes its single-use token
  before it asks the door. When the decision fails (a refusal, or a check that throws) and the
  request still waits on the link's slot, the link gives the token back and can be used again; a
  recorded decision keeps it spent (#42847). The SLA sweep writes its `escalate` row
  before it asks; when the check refuses its auto-decision, the sweep writes a `comment` row that
  says the automatic decision was not applied and carries the refusal's sentence (when the check
  throws, the thrown error's own message instead), then takes the `notify` action: the pending
  approvers and any `escalateTo` holders are told the SLA lapsed, and so is the submitter unless
  the step sets `notifySubmitter: false`. The request stays pending. Apart from the request, the
  action door's invocation audit records a refused decision or recall as it records any action
  call that ran and failed: one `action_invocation` row with the caller, the action, the record
  and the 403, where the host runs the audit plugin.
- **Optional, and its absence is loud.** `registerDecisionAdmission` is an optional member of
  `IApprovalService`; the one implementation always has it, but the contract leaves it to the
  registering service to probe for it and refuse to start its flow without it, rather than assume
  the check ran. That is a duty on the registrant, not something the platform enforces.

**A recall is asked too** (ruling record `7447207335`, letter A). A withdrawal ends the step as
surely as a rejection does, so the service that owns the flow decides whether it may be withdrawn,
and by whom. Every recall the door admits is asked as the verb `recall`, after recall's own refusals
and before its audit row, for every caller the door admits: on a `pending` request the submitter, a
system context and the administrator override alike; on a `returned` request (a recall from the
ADR-0044 revise window) the submitter alone, because neither the override nor the system arm reaches
`returned` (#12775). A system call that names the submitter as its actor does reach it: the door's
gate admits it as the submitter. The check receives `submitterId` as stored, `actorId` as the user
the context vouches for (`null` for a bare system context), `viaOverride: false` (on a recall,
`false` exactly when the actor the caller acts as is the stored `submitter_id`) and the context with
`isSystem`.
A rule that compares `actorId` with `submitterId` refuses a bare system call and admits one whose
context vouches for the submitter; a rule about system callers reads `context.isSystem`. A refused
recall writes nothing, so no value the 2026-12-11 amendment puts back on a recall is written either.
A check written for the other verbs reads `decision` and admits a `recall` it does not mean to
judge; a verb-blind check judges recalls by the same rule. This narrows one reason the 2026-12-11
amendment gives ("A submitter must be able to withdraw", under ▲6): the service that owns the flow
may now refuse a submitter's recall. The rule ▲6 keeps, that a refused restore never refuses a
recall, is unchanged.

**Not every ending of an open request is asked.** The seam is asked only at the doors a caller
uses: approve, reject, send-back and recall. The platform's own endings call no door and ask no
check. Among them: deleting the record cancels its pending requests (audit kind `cancel`) and
cancels their run; a request whose run is already over is abandoned as `recalled`, with an audit
row of kind `recall` and no actor; and an approval's first request is voided as `cancelled` when
the app's own rule or hook refuses its opening, failing the run at that step. None of them runs an
owning node, so none can leave a request recorded and then refused by its flow. An owner who must
also govern those endings cannot do it through this seam.

**Where the code is.**

- The contract: `packages/spec/src/contracts/approval-service.ts#ApprovalDecisionAdmission`,
  `#ApprovalDecisionAdmissionInput`, `#ApprovalDecisionRefusal`, `#ApprovalDecisionVerb` (its ⛔
  paragraph names the endings that are not asked), and
  `#IApprovalService.registerDecisionAdmission` / `#IApprovalService.recall`.
- The registry and the refusal:
  `packages/plugins/plugin-approvals/src/decision-admission.ts#DecisionAdmissions`,
  `packages/plugins/plugin-approvals/src/decision-admission.ts#decisionAdmissionRefusal`.
- The three call sites:
  `packages/plugins/plugin-approvals/src/approval-service.ts#decideNode`,
  `packages/plugins/plugin-approvals/src/approval-service.ts#sendBack`,
  `packages/plugins/plugin-approvals/src/approval-service.ts#recall`.
- The pins: `packages/plugins/plugin-approvals/src/decision-admission.test.ts`, including the
  control case (no admission: the owning node can only refuse after the record), the send-back
  past its budget asked as `reject`, and a recall asked as `recall` whoever recalls.

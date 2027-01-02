## State Machines & Approvals

### State Machine — a `state_machine` validation rule (ADR-0020)

There is **no `workflow` metadata type** and no
`object.stateMachines` map. A record state machine is **one `state_machine`
validation rule** in the object's `validations` array: a flat `field` +
`{ from: [allowedTo] }` transition table. It is **enforced on the write path**:
an update moving `field` to a state not listed for the current one is
rejected with the rule's `message`.

<!-- os:check -->
```typescript
import type { StateMachineValidation } from '@objectstack/spec/data';
const rule: StateMachineValidation = {
  type: 'state_machine',
  name: 'case_lifecycle',
  label: 'Case Lifecycle',
  field: 'status',
  message: 'Invalid status transition.',
  initialStates: ['new'],
  transitions: {
    new:       ['open'],
    open:      ['escalated', 'resolved'],
    escalated: ['open', 'resolved'],
    resolved:  ['open', 'closed'],
    closed:    [],                 // final
  },
};
```

- **One rule per field.** Parallel lifecycles (`status` + `payment_status`)
  are separate `state_machine` rules.
- **`initialStates`** gates INSERT: a record created in a state outside
  this list is rejected. `transitions` only governs updates, so a
  machine running on insert without it is refused at publish
  (`state-machine-no-initial-states`); an update-only machine
  (`events: ['update']`) needs none.
- **Conditional transitions / side effects are NOT part of the machine.** A
  guard is a sibling `script` / `conditional` rule; a reaction to
  a state change is a `record_change` flow whose start-node
  condition gates on the transition.
- **Introspection:** `GET /api/v1/meta/object/:name/state/:field?from=:state`
  returns the legal next states for UIs/agents to read (`next: null` = no
  FSM governs the field, **or** `?from=` was omitted — always pass `from`).
- **An unlisted `from` state is NOT guarded.** An update whose current state
  is not a key of `transitions` passes — list every state to guard.
- **Clearing the field is a transition to `''`.** An update to `null` or `''`
  is judged from the stored state: a clearable state lists `''` in its
  targets, e.g. `paused: ['open', '']`; from any other listed state it is
  refused (`invalid_transition`, `constraint.to: ''`).
- Sibling-rule predicates read the merged record in the **`record.<field>`**
  CEL scope (bare field names do not resolve).
- **An AI-gated irreversible transition** pairs this rule with a lock on
  `field`: **objectstack-ai** → Common Pitfalls.

### Approvals (Flow Nodes)

There is no standalone approval-process type and no `approvals: [...]` stack
collection: an approval is an
**Approval node** (`type: 'approval'`) on an ordinary flow — the
run **suspends** at the node until a decision is recorded (*Branching* below).

A record-triggered flow, as JSON: high-value opportunities need manager
sign-off, and director sign-off too when the amount clears 500k.

- A `decision` takes the FIRST out-edge whose `condition` holds. One with none runs AFTER
  it, every pass, or never if that branch parks the run (refused at save).
  Guard every branch with a condition — `e4` / `e5`.
- Start on a change (`record.amount != previous.amount`): the status
  mirror's writes are updates, and a bare threshold opens a request on each
  decision.

```json
{
  "name": "crm_opportunity_discount_approval",
  "label": "Opportunity Discount Approval",
  "type": "record_change",
  "nodes": [
    { "id": "start", "type": "start", "label": "On Opportunity Update", "config": {
        "objectName": "opportunity", "triggerType": "record-after-update",
        "condition": { "dialect": "cel", "source": "record.amount != null && record.amount > 100000 && record.amount != previous.amount" } } },
    { "id": "manager_review", "type": "approval", "label": "Sales Manager Review", "config": {
        "approvers": [{ "type": "position", "value": "crm_sales_manager" }],
        "lockRecord": true, "approvalStatusField": "approval_status" } },
    { "id": "needs_director", "type": "decision", "label": "Needs Director?" },
    { "id": "director_signoff", "type": "approval", "label": "Sales Director Sign-off", "config": {
        "approvers": [{ "type": "position", "value": "crm_sales_director" }],
        "behavior": "unanimous", "approvalStatusField": "approval_status" } },
    { "id": "mark_won", "type": "update_record", "label": "Mark Won", "config": {
        "objectName": "opportunity", "filter": { "id": { "dialect": "cel", "source": "record.id" } },
        "fields": { "stage": "closed_won" } } },
    { "id": "approved", "type": "end", "label": "Approved" },
    { "id": "rejected", "type": "end", "label": "Rejected" }
  ],
  "edges": [
    { "id": "e1", "source": "start", "target": "manager_review" },
    { "id": "e2", "source": "manager_review", "target": "needs_director", "label": "approve" },
    { "id": "e3", "source": "manager_review", "target": "rejected", "label": "reject" },
    { "id": "e4", "source": "needs_director", "target": "director_signoff", "label": "true",
      "condition": { "dialect": "cel", "source": "record.amount > 500000" } },
    { "id": "e5", "source": "needs_director", "target": "mark_won", "label": "false",
      "condition": { "dialect": "cel", "source": "record.amount <= 500000" } },
    { "id": "e6", "source": "director_signoff", "target": "mark_won", "label": "approve" },
    { "id": "e7", "source": "director_signoff", "target": "rejected", "label": "reject" },
    { "id": "e8", "source": "mark_won", "target": "approved" }
  ]
}
```

### Send-back for revision (ADR-0044)

The request finalizes as `returned`, the run
walks a **`revise`** out-edge to an **`approval_revise`** node (the *revise
window*) where the record unlocks and the submitter reworks it, and an explicit
*resubmit* re-enters the approval node over a **declared back-edge**, opening
round N+1 with a fresh approver slate.

1. **`revise` out-edge** — targets an **`approval_revise`** node: the window
   is a *service-owned* pause (`resumeAuthority: 'service'`), ended only by
   `POST /api/v1/approvals/requests/:id/resubmit`. The node takes **no config**.
2. **`type: 'back'` resubmit edge** — the type
   legalizes the cycle: `registerFlow` validates the graph **minus `back` edges**
   as a DAG, so an **unmarked** cycle is rejected.
3. **`maxRevisions`** on the approval `config` (default `3`) — the budget of
   send-backs per run; exceeding it **auto-rejects** (resumes down the `reject`
   edge). `maxRevisions: 0` disables send-back, so never pair `0` with a `revise`
   edge.

<!-- os:check -->
```typescript
import type { FlowEdge, FlowNode } from '@objectstack/spec/automation';
const nodes: FlowNode[] = [
  { id: 'manager_review', type: 'approval', label: 'Manager Review',
    config: { approvers: [{ type: 'position', value: 'crm_manager' }], lockRecord: true, maxRevisions: 2 } },
  { id: 'wait_revision', type: 'approval_revise', label: 'Awaiting Revision' },
];
// …among the approval's edges…
const edges: FlowEdge[] = [
  { id: 'rev', source: 'manager_review', target: 'wait_revision', label: 'revise' },
  { id: 'back', source: 'wait_revision', target: 'manager_review', label: 'resubmit', type: 'back' },
];
```

> Lint flags a `revise` edge into anything but `approval_revise`
> (error `flow-approval-revise-target-not-service-owned`), a window that never
> loops back (a dead end `registerFlow` accepts), and a resubmit edge without
> `type: 'back'`. Resubmit is never a record-save.
> The window's out-edge back carries the label `resubmit`, never translated,
> or no label: publish refuses (`flow-approval-decision-unrouted`) a window
> whose out-edges carry labels and not that one.

### Recording a decision

A decision is recorded through `ApprovalService.decide()` (or the REST routes
`POST /api/v1/approvals/requests/:id/approve` | `/reject`), a reject always
with a non-blank `comment`, its reason (else `400 VALIDATION_ERROR`). That
finalizes the `sys_approval_request` and resumes the run — you *cannot* resume
the flow by hand: the `approval` node declares `resumeAuthority: 'service'`, so
`POST /api/v1/automation/:name/runs/:runId/resume` answers **403** for a run
parked on one (including via a `subflow` pause) and changes nothing.

A decision may also carry **structured outputs** (`{ outputs: { … } }` in the
decide body) when the node declares the keys in `decisionOutputs`. Accepted
outputs resume the run as
`<nodeId>.<key>` flow variables, so a LATER node reads them as
`vars.<nodeId>.<key>` (Dynamic approvers ③ below). A decision carrying an
undeclared key is rejected; `decision` / `requestId` are reserved. A declaration marked
`required: true` must carry a non-blank value to **approve** (never to
reject) — enforced before any write, with no elevation bypass.

A typed entry renders the matching picker in the decision dialog, and `type`
and `multiple` are also enforced at the decision, on approve and reject alike,
before any write. A picker value must resolve through the `expression`
approver's resolvers: `user` by any account's record id, `department` by record
id in the request's organization, `team` by record id (not another
organization's), `position` by the machine name of a position someone in that
organization holds. `multiple: true` takes a list of distinct values (every
kind, bare keys included); without it, one value. Any other non-blank value is
`400 VALIDATION_FAILED` naming `outputs.KEY`. The Console sends a list for a
`multiple: true` text output.

### Reassigning a waiting approval

The approvers are fixed when the request opens. When the record names another
later, hand over with an `approval_reassign` step (the console's *Reassign*; it
never pauses) in a `runAs: 'system'` flow started on
`record.approver != previous.approver`:

```json
{ "id": "hand_over", "type": "approval_reassign", "label": "Hand Over", "config": {
    "to": { "dialect": "cel", "source": "record.approver" },
    "from": { "dialect": "cel", "source": "previous.approver" } } }
```

- `to` (required), `from`: a user id, an email or `position:NAME`. Several
  people waiting and no `from`: the step fails.
- Another record: `objectName` + `recordId`. `comment` goes in the history.
- Nothing to move is no failure: `vars.hand_over.reassigned` is `false`, with a
  `reason`. A refused `to` fails the step (`fault`-routable).
- The pending record is locked: keep the lock and write the approver from
  an action or flow that runs as the system, or set `lockRecord: false`. ⛔ Never write `pending_approvers`.

### Reading the lock

A page must not offer an edit the server then refuses with
`409 RECORD_LOCKED`, nor read the request row, served only to a participant,
or to any reader once the object declares `enable.approvalsVisibleToReaders`.
Ask the data layer's lock read, which answers both locks to anyone
who can read the record:
`client.data.getRecordLock(object, id)` (`GET /api/v1/data/:object/:id/lock`)
answers `{ locked, lockReason?, lockSource? }`. `lockReason` is `closed_state`
or `approval` (`closed_state` when both hold);
`lockSource` is `record` or `master` (a `master_detail` master holds it).
Hide Edit while `locked`; hide Delete under `closed_state`, or under
`approval` from `master`. A list asks `client.data.getRecordLocks(object,
ids)` (≤ 200 ids; an unreadable one answers `locked: null`); a record page
sets `dataLock: true` on `client.data.recordPage` and reads its `dataLock`
part. An unreadable record answers `404 RECORD_NOT_FOUND`, as a missing one
does. The approvals read (`client.approvals.getRecordLock`) answers for a
pending request only and calls a closed record unlocked.

### Approver Types

| `type` | Resolves to |
|:-|:-|
| `user` | `value` = the user's id |
| `position` | Holders of a position — `value` = the position machine name |
| `org_membership_level` | The **org-membership tier** — `value` is one of `owner`/`admin`/`delegated_admin`/`member`. **NOT** a position: `{ type: 'org_membership_level', value: 'crm_sales_manager' }` matches nobody; use `position`. `role` is its deprecated spelling |
| `team` | Members of a flat `sys_team` |
| `department` | A department + all descendant departments |
| `manager` | The submitter's manager (`sys_user.manager_id`) |
| `field` | User id read from a record field (`value` = field name). Resolved against the record's **live** state at node entry, so a field written mid-flow routes correctly; a multi-select user field fans out into one approver per user |
| `queue` | Members of ownership queue `value` at node entry; an empty queue adds nobody |
| `expression` | A **CEL expression** resolved at node entry (`value` = the expression string; *Dynamic approvers* below). The optional `resolveAs: 'user'(default) \| 'department' \| 'position' \| 'team'` re-expands each resolved id through the graph |

**From an organization's second company on, a `position`** goes to the
holders nearest the record's company (`owning_company_id`): in it, else in
the next company above, one by one, last at the group's top.
A record with no company goes to the top at once; no holder at any of these
is an empty slate (`onEmptyApprovers`).

**A packaged flow's `queue` approver** resolves `value` as a
packaged assignment rule does (examples-flows.md § Assignment rules), from the package
whose flow body runs; a disabled package holds none. `acme.deals` naming
`acme.crm`'s `crm_finance` declares `dependencies: { 'acme.crm': '^1.0.0' }`.
Refused (`outside-closure`, `ambiguous-in-closure`), the node opens no request:
`APPROVER_DIRECTORY_UNREADABLE: … its name was refused (ADR-0150 D3, <reason>)`
naming every candidate, `retryable: false`, no `fallbackApprovers` /
`onEmptyApprovers`. A deployment-authored flow or `.custom` override reads
environment-wide (`ambiguous-in-environment`).

### Dynamic approvers (`type: 'expression'`)

An `expression` approver's CEL source sees exactly **three roots**:

| Root | Meaning |
|:-|:-|
| `current.*` | The record's **live** state at node entry — fields written by earlier steps/approvers are visible |
| `trigger.*` | The **submit-time snapshot** (what flow conditions call `record`) |
| `vars.*` | Flow variables — node outputs (`vars.<nodeId>.<key>`), `get_record` results, `vars.previous` (the pre-update row) |

**`record` and bare field names are NOT available and fail the node loudly:**
say which time you mean, `current.x` or `trigger.x`.

Result contract: a user-id string, a CSV string, or an array of ids. An **empty**
result (present-but-empty field/variable) triggers `onEmptyApprovers`. A
**missing** key (`vars.never_written`) is a loud error, never a silent empty
slate — guard optional inputs, e.g.
`has(vars.picked) ? vars.picked : []`.

<!-- os:check -->
```typescript
import type { ApprovalNodeApprover, ApprovalNodeConfig } from '@objectstack/spec/automation';
// ① Route on a field an EARLIER approver filled in mid-flow (live value):
const live: ApprovalNodeApprover = { type: 'expression', value: 'current.co_review_departments', resolveAs: 'department' };

// ② Dynamic co-sign: expression yields department ids; resolveAs expands
//    each into its members, and with behavior: 'per_group' EACH department is
//    its own sign-off group:
const coSign: ApprovalNodeConfig = {
  approvers: [{ type: 'expression', value: 'current.picked_departments', resolveAs: 'department' }],
  behavior: 'per_group',
  onEmptyApprovers: 'fail',
};
```

③ The previous approval node's decision outputs pick the approvers:

<!-- os:check -->
```typescript
import { defineFlow } from '@objectstack/spec';

export const DynamicApprovalFlow = defineFlow({
  name: 'crm_dynamic_approval',
  label: 'Dynamic Approval',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start', type: 'start', label: 'On Submit',
      config: { objectName: 'expense', triggerType: 'record-after-update', condition: "record.status == 'submitted'" },
    },
    {
      // The lead approves with outputs:
      //   POST …/approve { outputs: { next_reviewers: ['u2', 'u3'] } }
      id: 'lead_review', type: 'approval', label: 'Lead Review',
      config: {
        approvers: [{ type: 'org_membership_level', value: 'owner' }],
        decisionOutputs: [{ key: 'next_reviewers', label: 'Next Reviewers', type: 'user', multiple: true, required: true }],
      },
    },
    {
      id: 'co_sign', type: 'approval', label: 'Co-sign',
      config: {
        approvers: [{ type: 'expression', value: 'vars.lead_review.next_reviewers' }],
        behavior: 'unanimous',
        onEmptyApprovers: 'fail',
      },
    },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'lead_review' },
    { id: 'e2', source: 'lead_review', target: 'co_sign', label: 'approve' },
    { id: 'e3', source: 'lead_review', target: 'rejected', label: 'reject' },
    { id: 'e4', source: 'co_sign', target: 'approved', label: 'approve' },
    { id: 'e5', source: 'co_sign', target: 'rejected', label: 'reject' },
  ],
});
```

### Node Config (`ApprovalNodeConfigSchema`)

| Field | Purpose |
|:-|:-|
| `approvers` | Who may act. Each approver may carry a **`group`** label (`{ type: 'position', value: 'crm_auditor', group: 'finance' }`) — with `behavior: 'per_group'`, approvers sharing a label form one group; unlabelled approvers each form their own |
| `behavior` | `first_response`, `unanimous`, `quorum` (`minApprovals` of N), or `per_group` (EACH approver `group` must reach `minApprovals`). In every mode a single rejection finalizes the node as `rejected`. Default `first_response` |
| `minApprovals` | Approvals required — total for `quorum`, per group for `per_group`. Omitted ⇒ ALL resolvable approvers under `quorum`, `1` per group; clamped to the resolvable approvers |
| `lockRecord` | Lock the record from edits while pending. Default `true` |
| `restorePriorValues` | Restore the record when a request ends unapproved (*Branching* below). Default `true` |
| `recallBy` | Who, beside an administrator, may recall a pending (not a sent-back) request: `submitter` (default), or `record_editors`: also whoever may edit the record, for a submitter who is away. It restores fields they may not edit too |
| `approvalStatusField` | Field to mirror `pending`/`approved`/`rejected`/`returned`/`recalled` onto (should be readonly) |
| `onEmptyApprovers` | What an EMPTY resolved slate does: `admin_rescue` (default — request opens on the organization's administrators; never waves through, never kills the run), `fail` (node fails — treat an empty slate as a config bug), `auto_approve` (skip the request, continue down `approve` with `output.autoApproved = true`), `fallback` (request opens on the sibling `fallbackApprovers` instead — same shape as `approvers`, required by this policy and refused under any other; a fallback that itself resolves to nobody degrades to `admin_rescue`). Declare it explicitly on any node with an `expression` approver (linted) |
| `excludeSubmitter` | `true` drops the run's submitter (`submitter_id`) from the resolved slate, whatever approver type produced them; a slate it empties takes the `onEmptyApprovers` route, never a silent pass. `onEmptyApprovers: 'auto_approve'` is **refused** beside it. Default `false` |
| `excludeUsersInFields` | User fields of the record (`['created_by', 'design_engineer']`; plain names, no dotted path) whose people may not approve this step, whoever submits and however they reach it (a position, a substitute, a reassignment). Read once, when the request opens; `onEmptyApprovers` decides who stands in, for a `minApprovals` place too, and `'auto_approve'` is **refused** beside it. Make the fields read-only for those people |
| `outcomeNotice` | Who tells the submitter how the request ended: `platform` (default: inbox and e-mail), `flow`, `flow_on_approve` or `flow_on_reject`. A flow whose own `notify` tells the submitter on an outcome edge names that outcome here, or they are told twice; the platform then sends nothing for it, whether or not the flow does |
| `decisionOutputs` | What a decision may carry: bare keys (free text) **or typed declarations** `{ key, label?, type: 'text'\|'user'\|'department'\|'position'\|'team', multiple?, required? }` — see *Recording a decision* |
| `escalation` | SLA — `{ enabled, timeoutHours, clock, calendar?, action: reassign\|auto_approve\|auto_reject\|notify, escalateTo?, notifySubmitter }`. `clock` sets how `timeoutHours` counts: `'wall_clock'` (default) counts nights, weekends and holidays; `'working_time'` counts working hours on a working calendar (`sys_work_calendar`, maintained per organization in Setup): the `calendar` code, else the organization's default, else refused — never wall-clock. While the calendar cannot count the deadline (none resolves, or not maintained that far) the request does not escalate: its row carries `sla_due_refusal` instead of `sla_due_at`, the inbox shows why, and each sweep retries. `calendar` without `clock: 'working_time'` is lint error `approval-escalation-calendar-without-working-time`. `escalateTo` is a **position machine name** or a specific user id — never a membership tier. `reassign` without `escalateTo` degrades to notify (linted) |
| `maxRevisions` | Send-backs per run before auto-reject |

### Branching, side-effects & rejection

- **On approve / on reject** — an approval step has one out-edge labelled
  exactly `approve` and one labelled `reject`, and a decision goes on along the edge
  that carries its label: wire downstream nodes (`update_record`, `http`, a
  `notify` node, …) there. With only one, or another spelling (`Approved`),
  publish refuses the flow (`flow-approval-decision-unrouted`).
- **A write on that branch that may be refused** (a record hook, a validation
  rule, a permission) — draw a `fault` edge from that step to a handler
  (SKILL.md § Failure routing): the refusal takes it and the decision answers
  normally. Without one, `POST …/approve` (or `/reject`) answers
  `500 RESUME_FAILED`: the decision stands (`finalized: true`), the run is
  stranded, and the body may carry `innerRefusal` (`{ code, message }`) and
  `userMessage`, the hook's declared sentence for the approver.
- **What a reject leaves on the record.** When an update started the run, a
  reject (any step, revision limit and `auto_reject` included), a recall
  (revise window included) or a platform abandonment puts back the fields that
  save changed, and those first changed in a revise window, unless the node
  sets `restorePriorValues: false`. A field changed since the request opened
  (`moved`) or a closed value (`closed_value`) is skipped, one that did not
  take is `not_landed`, and a number and its unit or currency go back, or stay,
  together; the `restore` trail row and the answer's `restored`
  and `skipped` name each field. The reject or recall answer's
  `restore.status` reads `restored` (a field holds its value from before the
  triggering save), `unchanged`, `not_recorded` or `refused` (a rule or hook
  refused it: nothing goes back, the transition stands, `refusal` says why);
  `restore` is absent where nothing is restored, the key off included. It
  starts no run of the approval's own flow; other flows and hooks see an
  update. Approve and send-back restore nothing; a create-started or manual
  approval has nothing to restore: undo with an `update_record` on `reject`.
  ⛔ To let the submitter revise, send back (§ Send-back), never route
  `reject` into the approval.
- **A value reports must not count while pending** — the submitter edits
  `requested_discount`. Start on a change,
  `record.requested_discount != null && record.requested_discount !=
  previous.requested_discount`, and a mirrored status `!= 'returned'` (the
  field must declare it), or revise-window edits open more requests. On
  `approve`, a `get_record` reads the live value (`record` is the run's start
  copy) and an `update_record` copies it to `discount` and clears it; a
  reject's restore clears it. Deny submitters edit on `discount`: the approve
  branch writes as the decider, who needs edit on both; after an
  `auto_approve` escalation it writes as the submitter: declare
  `runAs: 'system'`.

### Approval Best Practices

1. **Keep `lockRecord: true`**, or approvers chase a moving target. It locks
   the record and its `master_detail` child rows only: a `lookup` child shown
   in the record's details stays editable; `master_detail` locks it (warning
   `approval-detail-editable-while-pending`). Deleting the pending record
   still lands, cancelling the request and its parked run — neither `approve`
   nor `reject` runs, so a delete-time action goes in the record's delete
   hook — and cascading its `master_detail` rows; it is refused
   (`409 RECORD_LOCKED`) where the cascade lacks one transaction or the child
   declares a second cascading relation.
2. **⛔ No `notify` to approvers at opening**: it already tells each resolved
   approver (`approval.requested`).
3. **A flow reacting to the mirrored status runs as the person who acted.**
   The `approvalStatusField` write is elevated but attributed — submit carries
   the submitter, approve / reject / recall / send-back the decider — so a
   `record_change` flow on that field stays `runAs: 'user'`, with that person's
   grants. Only two machine-driven transitions carry no user — an SLA
   `escalation` auto-decision and the release of a record whose run died —
   and refuse a `runAs: 'user'` flow's data steps: to react to those too,
   declare `runAs: 'system'`.

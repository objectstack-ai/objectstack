// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineFlow } from '@objectstack/spec';
import { DynamicApprovalFlow } from './dynamic-approval.flow';
import { ApproverBindingsFlow } from './approver-bindings.flow';
import { RecalcEstimatesFlow, RecalcTaskEstimateFlow } from './recalc-estimate.flow';
import { ExchangeRateSyncFlow } from './exchange-rate-sync.flow';

/**
 * Task Completed → Notify — an autolaunched, record-triggered flow that fires
 * when a task transitions to Done, composes a one-line summary in a registered
 * function, and notifies the assignee (the organization's owners when it has none).
 *
 * It also carries the two node types #4343 sorted out from each other:
 *
 *  - **`script`** calls a registered function (`defineStack({ functions })`) and
 *    binds its RETURN value to a flow variable. That is the whole of what the
 *    node does now — the `actionType` side effects it used to offer were
 *    logger-backed stubs that delivered nothing.
 *  - **`notify`** is the real delivery mechanism: it hands the messaging service
 *    the notification (the in-app inbox by default, email once
 *    `@objectstack/plugin-email` is installed). *  - **`save_notice`** tells the person who marked the task done what the save
 *    set in motion; the update answer carries it as `notice`.
 */
export const TaskCompletedFlow = defineFlow({
  name: 'showcase_task_completed',
  label: 'Notify on Task Completed',
  description: 'Summarizes a completed task in a registered function, then notifies its assignee.',
  type: 'autolaunched',
  status: 'active',
  variables: [
    { name: 'summary', type: 'string', isInput: false, isOutput: false },
  ],
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Update',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-update',
        condition: 'status == "done" && previous.status != "done"',
      },
    },
    {
      id: 'summarize',
      type: 'script',
      label: 'Compose Summary',
      config: {
        // Registered in `defineStack({ functions })` — see objectstack.config.ts.
        // A flow function is PURE: it takes `inputs`, RETURNS a value, and a
        // later declarative node uses or persists it (#4396).
        function: 'summarizeCompletedTask',
        // Each input is a CEL value envelope (the `{…}` template dialect is
        // retired from value slots). `priority` is optional and a task that
        // never set it has no such key, which CEL refuses, so it is guarded;
        // the function reads the `null` as "normal".
        inputs: {
          title: { dialect: 'cel', source: 'record.title' },
          priority: { dialect: 'cel', source: 'has(record.priority) ? record.priority : null' },
        },
        outputVariable: 'summary',
      },
    },
    {
      // The sentence the person who marked the task done reads with the save
      // (the update answer's `notice`). It runs inside that write, so it stands
      // before any node that could suspend the run; translated under
      // `flows.showcase_task_completed.notices.tell_saver.message`.
      id: 'tell_saver',
      type: 'save_notice',
      label: 'Tell the saver',
      config: { message: 'Marked {{ record.title }} done; its assignee is being notified' },
    },
    {
      id: 'notify',
      type: 'notify',
      label: 'Notify the assignee',
      config: {
        // A field ON the record — deliberately, so this flow stays the simple
        // specimen. The flow record carries `project` as a scalar id, so
        // `record.project.owner` would not resolve unless the start node
        // declared `expand: ['project']`; the sibling
        // `showcase_task_done_notify_owner` is where that hop is demonstrated.
        // A CEL value envelope, evaluated per run. `assignee` is optional, and
        // the trigger record carries it as `null` when unset (`has()` is true
        // on a null column, so it guards nothing here). A task with no
        // assignee tells the organization's owners instead, because a notify
        // left with no recipient fails the run.
        recipients: { dialect: 'cel', source: "isBlank(record.assignee) ? 'role:owner' : record.assignee" },
        title: '✅ Task done: {{ record.title }}',
        message: '{{ summary }}',
        sourceObject: 'showcase_task',
        sourceId: { dialect: 'cel', source: 'record.id' },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'summarize' },
    { id: 'e2', source: 'summarize', target: 'tell_saver' },
    { id: 'e2b', source: 'tell_saver', target: 'notify' },
    { id: 'e3', source: 'notify', target: 'end' },
  ],
});

/**
 * Reassign Wizard — a screen flow launched from the Tasks toolbar action
 * (`showcase_bulk_reassign`). Collects a new assignee and writes it back.
 */
export const ReassignWizardFlow = defineFlow({
  name: 'showcase_reassign_wizard',
  label: 'Reassign Task',
  description: 'Screen flow that reassigns a task to a new owner.',
  type: 'screen',
  status: 'active',
  runAs: 'user',
  variables: [
    { name: 'recordId', type: 'text', isInput: true, isOutput: false },
    { name: 'new_assignee', type: 'text', isInput: true, isOutput: false },
  ],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'collect',
      type: 'screen',
      label: 'New Assignee',
      config: {
        fields: [
          { name: 'new_assignee', label: 'New Assignee', type: 'text', required: true },
        ],
      },
    },
    {
      id: 'apply',
      type: 'update_record',
      label: 'Apply Reassignment',
      config: {
        objectName: 'showcase_task',
        filter: { id: { dialect: 'cel', source: 'recordId' } },
        // A CEL value envelope — the `{…}` template dialect is retired from
        // value slots. `new_assignee` is a required screen field, so it is
        // always bound here.
        fields: { assignee: { dialect: 'cel', source: 'new_assignee' } },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'collect' },
    { id: 'e2', source: 'collect', target: 'apply' },
    { id: 'e3', source: 'apply', target: 'end' },
  ],
});

/**
 * Task Assigned → Notify Assignee — the worked `notify` example (ADR-0012).
 *
 * Where {@link TaskCompletedFlow} hand-waves notification through a `script`
 * node, this flow uses the baseline `notify` node: it hands a topic +
 * recipient + message to the messaging service, which fans out to the user's
 * channels (inbox by default). The `notify` node ships in every automation
 * engine; delivery is backed by `@objectstack/service-messaging`
 * (`MessagingServicePlugin`), always-on: every boot mounts it unless
 * `--preset minimal` drops it. Without that plugin the node degrades to a
 * logged no-op instead of failing the flow.
 */
export const TaskAssignedNotifyFlow = defineFlow({
  name: 'showcase_task_assigned_notify',
  label: 'Notify Assignee on Task Assignment',
  description: 'Notifies the new assignee (inbox channel) when a task is reassigned.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Assignee Change',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-update',
        condition: 'assignee != previous.assignee',
      },
    },
    // Unassigning a task also changes `assignee`, to `null`. There is nobody
    // to tell "you have been assigned", so the run ends there.
    { id: 'has_assignee', type: 'decision', label: 'Assigned to someone?' },
    {
      id: 'notify_assignee',
      type: 'notify',
      label: 'Notify Assignee',
      config: {
        topic: 'task.assigned',
        recipients: [{ dialect: 'cel', source: 'record.assignee' }],
        channels: ['inbox'],
        severity: 'info',
        title: 'New task assigned: {{ record.title }}',
        message: 'You have been assigned "{{ record.title }}".',
        actionUrl: '/showcase_task/{{ record.id }}',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'has_assignee' },
    { id: 'e1a', source: 'has_assignee', target: 'notify_assignee', label: 'assigned', condition: '!isBlank(record.assignee)' },
    { id: 'e1b', source: 'has_assignee', target: 'end', label: 'unassigned', isDefault: true },
    { id: 'e2', source: 'notify_assignee', target: 'end' },
  ],
});

/**
 * Project Budget Approval — ADR-0019 approval-as-flow-node.
 *
 * What used to be a standalone two-step approval *process* is now an ordinary
 * autolaunched flow with two `approval` nodes. The flow suspends on each
 * approval and resumes down the matching `approve` / `reject` edge. The
 * executive step only runs for budgets above $500k — that gate is a decision
 * node on the manager step's approve edge.
 *
 * The manager step also demos ADR-0044 **send back for revision**: its
 * `revise` edge walks to a signal `wait` node where the record unlocks for
 * rework, and the submitter's resubmit re-enters the approval node over the
 * declared back-edge (round 2, fresh approver slate). `maxRevisions: 2` keeps
 * the loop guarded — a third send-back auto-rejects. The executive step has
 * NO revise edge on purpose: send-back there is rejected with a clear error.
 */
export const BudgetApprovalFlow = defineFlow({
  name: 'showcase_budget_approval',
  label: 'Project Budget Approval',
  description: 'Two-step approval for projects above budget thresholds.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Large Budget',
      config: {
        objectName: 'showcase_project',
        triggerType: 'record-after-update',
        // Gate on the budget CHANGING, not on every update of a large-budget
        // project — otherwise any unrelated edit (status, health, …) re-opens
        // an approval and collides with other approval flows on the same
        // record (the approvals service dedupes pending requests per record).
        // `budget` is optional, and clearing it hands the trigger `null`,
        // which CEL cannot compare: `!= null` first, so a cleared budget
        // starts nothing instead of faulting the condition.
        condition: 'budget != null && budget > 100000 && budget != previous.budget',
      },
    },
    {
      id: 'manager_review',
      type: 'approval',
      label: 'Manager Review',
      config: {
        approvers: [{ type: 'position', value: 'showcase_manager' }],
        behavior: 'first_response',
        // Deliberately UNLOCKED, and the counterpart to `exec_review` below —
        // together they dogfood both record-lock policies in one flow
        // (objectui#2902). A single-approver step like this is the case the
        // flag exists for: the manager is expected to correct the budget
        // narrative in place rather than send the whole thing back. It also
        // matches this node's own revise loop, which assumes the record is
        // reworkable. The console must show "in approval · editable" here and
        // keep inline editing live; on `exec_review` it must show the lock.
        lockRecord: false,
        // ADR-0044: at most two send-backs; the third auto-rejects.
        maxRevisions: 2,
      },
    },
    {
      // ADR-0044 revise window: the run parks here while the submitter reworks
      // the (now unlocked) record; their resubmit resumes it over the back-edge.
      //
      // `approval_revise`, not `wait` — the shape D3 originally prescribed and
      // its 2026-07-28 amendment reversed (#3823). This pause is service-owned:
      // `POST /api/v1/approvals/requests/:id/resubmit` is the only thing that
      // may end it (submitter-only, audited, refusing a colliding pending
      // request), and the descriptor says so with `resumeAuthority: 'service'`
      // so the generic run-resume route refuses it. A `wait` here was
      // raw-resumable by anyone holding the run id — hence no `waitEventConfig`
      // either: the window has no signal to wait on.
      id: 'wait_revision',
      type: 'approval_revise',
      label: 'Awaiting Revision',
    },
    // A plain exclusive gateway: the predicate is on the out-edges (e4/e5).
    // It also carried `config.condition` — inert on every node but `start`, and
    // the comment on those edges already said so. Keeping a copy that nothing
    // reads is the shape #4414 is about, so it is gone; `os validate` reports
    // it as `flow-inert-node-condition`.
    { id: 'needs_exec', type: 'decision', label: 'Budget Above $500k?' },
    {
      id: 'exec_review',
      type: 'approval',
      label: 'Executive Review',
      config: {
        approvers: [{ type: 'position', value: 'showcase_exec' }],
        behavior: 'unanimous',
        // Locked, unlike `manager_review` — a multi-approver sign-off must
        // decide on a stable record, so edits are refused until it completes.
        lockRecord: true,
      },
    },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'manager_review' },
    { id: 'e2', source: 'manager_review', target: 'needs_exec', label: 'approve' },
    { id: 'e3', source: 'manager_review', target: 'rejected', label: 'reject' },
    // Decision branching is edge-condition driven: the engine routes a decision
    // by evaluating each out-edge's `condition`, so the predicate lives here and
    // budgets ≤ $500k skip the executive step. These two are complementary, so
    // exactly one runs; the other correct spelling is one `condition` plus
    // `isDefault: true` on the fallback edge (#4414).
    { id: 'e4', source: 'needs_exec', target: 'exec_review', label: 'true', condition: 'budget > 500000' },
    { id: 'e5', source: 'needs_exec', target: 'approved', label: 'false', condition: 'budget <= 500000' },
    { id: 'e6', source: 'exec_review', target: 'approved', label: 'approve' },
    { id: 'e7', source: 'exec_review', target: 'rejected', label: 'reject' },
    // ADR-0044 send-back-for-revision loop on the manager step: revise walks
    // to the revise-window node; the resubmit edge is the declared back-edge
    // closing the cycle (type 'back' — excluded from DAG validation, traversed
    // normally), re-entering the approval node as round 2.
    { id: 'e8', source: 'manager_review', target: 'wait_revision', label: 'revise' },
    { id: 'e9', source: 'wait_revision', target: 'manager_review', label: 'resubmit', type: 'back' },
  ],
});

/**
 * Task Completed → Post to Slack — the worked `connector_action` example
 * (ADR-0018 §Addendum, ADR-0022).
 *
 * Unlike {@link TaskCompletedFlow}, which hand-waves notification via a `script`
 * node, this flow takes the "raw API call" path: a baseline `connector_action`
 * node dispatches to the `slack` connector's `chat.postMessage` action. The
 * `connector_action` node type is built into every automation engine; the
 * `slack` connector itself is contributed at runtime by the
 * `@objectstack/connector-slack` plugin (static bot-token auth). Load that
 * plugin in your stack and the node resolves; omit it and the step fails with a
 * clear "connector slack not registered" error rather than silently no-op'ing.
 *
 * The connector → action → input pickers the designer shows for this node are
 * fed by `GET /api/v1/automation/connectors`, which enumerates the live
 * registry (see `getConnectorDescriptors`).
 */
export const TaskCompletedSlackFlow = defineFlow({
  name: 'showcase_task_completed_slack',
  label: 'Post to Slack on Task Completed',
  description: 'Posts to a Slack channel via the slack connector when a task is marked Done.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Update',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-update',
        condition: 'status == "done" && previous.status != "done"',
      },
    },
    {
      id: 'post_to_slack',
      type: 'connector_action',
      label: 'Post to #wins',
      connectorConfig: {
        connectorId: 'slack',
        actionId: 'chat.postMessage',
        input: {
          channel: 'C0WINS000',
          // Each input value is a literal or a CEL value envelope evaluated
          // before dispatch (#27968); a `{…}` token in a string is refused.
          // `title` is a required field, so it is read unguarded.
          text: { dialect: 'cel', source: "'✅ Task done: ' + record.title" },
        },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'post_to_slack' },
    { id: 'e2', source: 'post_to_slack', target: 'end' },
  ],
});

/**
 * Scheduled Digest — the worked `schedule` trigger example.
 *
 * A `type: 'schedule'` flow whose start node carries an interval descriptor.
 * The automation engine parses that into a schedule binding; the schedule
 * trigger plugin (`@objectstack/trigger-schedule`, paired with the job
 * service) registers a job that fires this flow every interval, and each tick
 * runs the `notify` node.
 *
 * ⚠️ WHETHER THIS FLOW FIRES IS A DEPLOYMENT DECISION, not something this file
 * can settle — and it declares no organization on purpose. #17396 ruled how a
 * package-shipped time-triggered flow works; the two facts that decide it are
 * both read from the environment at boot, and neither is metadata:
 *
 *  1. `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` — package-authored scheduled work
 *     is OFF by default in every tenancy posture. Unset, this flow is not
 *     armed, and the startup summary lists it as *disabled by deployment
 *     policy* — ⛔ not as a binding failure, and nothing here needs fixing.
 *  2. The tenancy posture, once the switch is ON. Under `single` this flow
 *     binds and runs exactly as written: the run carries NO organization, and
 *     every tenant-scoped write beneath it resolves the deployment's one
 *     organization. Under a wall (`group` / `isolated`) it declares
 *     `config.organization` or it is not armed (#16659, unchanged).
 *
 * ⛔ So this example deliberately declares none, and a placeholder id must NOT
 * be invented for the walled case: organization ids are minted at runtime, per
 * install, and a value matching no row is silently authoritative — strictly
 * worse than the refusal. To run this flow on a walled deployment, register it
 * at runtime with an `organization` that install actually holds.
 *
 * `os lint` / `os validate` / `objectstack build` say NOTHING about the missing
 * key, and that is the ruling rather than an omission: lint cannot see the
 * switch or the posture, so a finding here would be false for the default
 * deployment.
 *
 * Install `requires: ['automation', 'triggers']` for the binding machinery
 * this example demonstrates (`job` and `messaging` are always-on; list them
 * too only under `--preset minimal`).
 */
export const ScheduledDigestFlow = defineFlow({
  name: 'showcase_scheduled_digest',
  label: 'Scheduled Project Digest (interval)',
  description: 'Fires on a fixed interval and posts a digest to an inbox — demonstrates the schedule trigger.',
  type: 'schedule',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'Every 60s (demo)',
      config: {
        // DEMO-ONLY interval. Each tick fans out into job_run + notification +
        // delivery + receipt + inbox rows (all append-only, ADR-0057). At 20s
        // this filled dev.db to 260MB+ over a multi-day `pnpm dev`. 60s keeps
        // the schedule trigger observable within a minute while cutting the
        // write rate 3x. Production digests use a cron expression instead,
        // e.g. { type: 'cron', expression: '0 8 * * *', timezone: 'UTC' }. Real
        // bounding comes from the lifecycle/retention work (ADR-0057), not this number.
        schedule: { type: 'interval', intervalMs: 60000 },
      },
    },
    {
      id: 'digest',
      type: 'notify',
      label: 'Post Digest to Inbox',
      config: {
        topic: 'project.digest',
        recipients: ['admin@objectos.ai'],
        channels: ['inbox'],
        severity: 'info',
        title: 'Scheduled project digest',
        message: 'Your periodic project digest is ready — open Projects for the latest health.',
        actionUrl: '/showcase_project',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'digest' },
    { id: 'e2', source: 'digest', target: 'end' },
  ],
});

/**
 * Task Completed → REST Ping (self) — the worked `connector_action` example on
 * the generic `rest` connector.
 *
 * Where {@link TaskCompletedSlackFlow} targets the `slack` connector (which
 * needs a real bot token + channel), this flow dispatches to the `rest`
 * connector contributed by `@objectstack/connector-rest`, configured to point
 * at the running server itself. On task completion it issues
 * `GET /api/v1/health`; the response body is captured on the flow run as the
 * declared output variable `ping.body` (`{ status: 'ok' }`), so the connector
 * dispatch is fully observable without any external service or credentials.
 */
export const TaskCompletedRestPingFlow = defineFlow({
  name: 'showcase_task_completed_rest_ping',
  label: 'REST Ping on Task Completed',
  description: 'Calls the local server health endpoint via the rest connector when a task is marked Done.',
  type: 'autolaunched',
  status: 'active',
  // Surface the health response on the run output. Nothing is captured on a run
  // unless the flow ASKS for it: the engine collects `run.output` from the
  // declared `isOutput` variables only (#7542). The `request` action of the
  // `rest` connector returns `{ status, ok, body }`, written back under
  // `${nodeId}.${key}` — so `ping.body` is the parsed `{ status: 'ok' }` payload.
  variables: [{ name: 'ping.body', type: 'json', isOutput: true }],
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Update',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-update',
        condition: 'status == "done" && previous.status != "done"',
      },
    },
    {
      id: 'ping',
      type: 'connector_action',
      label: 'GET /api/v1/health',
      connectorConfig: {
        connectorId: 'rest',
        actionId: 'request',
        input: {
          method: 'GET',
          path: '/api/v1/health',
        },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ping' },
    { id: 'e2', source: 'ping', target: 'end' },
  ],
});

/**
 * Declarative Connector Ping — the worked ADR-0097 example: a `connector_action`
 * dispatching a **provider-bound declarative connector instance**.
 *
 * Where {@link TaskCompletedRestPingFlow} targets the `rest` connector a *plugin*
 * registered (ConnectorRestPlugin, ADR-0018 §Addendum), this flow targets
 * `showcase_status_api` — a connector declared as pure metadata in
 * src/system/connectors/ and *materialized* into the registry at boot by the
 * `rest` generic executor (ADR-0097). Nothing registered it in code: the
 * `connectors:` entry named `provider: 'rest'`, and the automation service turned
 * it into a live connector. On task creation the flow issues `GET /api/v1/health`
 * through it; the response body is captured on the flow run as the declared
 * output variable `ping.body` (`{ status: 'ok' }`), proving the declarative path
 * dispatches end-to-end.
 */
export const ShowcaseDeclarativeConnectorPingFlow = defineFlow({
  name: 'showcase_declarative_connector_ping',
  label: 'Declarative Connector Ping (ADR-0097)',
  description:
    'Dispatches GET /api/v1/health through showcase_status_api — a provider-bound connector instance materialized from pure metadata at boot.',
  type: 'autolaunched',
  status: 'active',
  // Same as TaskCompletedRestPingFlow above: the materialized `showcase_status_api`
  // instance is built by the same `rest` factory, so its `request` action returns
  // `{ status, ok, body }` and `ping.body` carries the `{ status: 'ok' }` payload
  // onto `run.output` (#7542).
  variables: [{ name: 'ping.body', type: 'json', isOutput: true }],
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Created',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-create',
      },
    },
    {
      id: 'ping',
      type: 'connector_action',
      label: 'GET /api/v1/health (declarative)',
      connectorConfig: {
        connectorId: 'showcase_status_api',
        actionId: 'request',
        input: {
          method: 'GET',
          path: '/api/v1/health',
        },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ping' },
    { id: 'e2', source: 'ping', target: 'end' },
  ],
});

/**
 * MCP Connector Echo (ADR-0097 / #3056) — dispatches through the DECLARATIVE
 * MCP instance `showcase_mcp_tools` (src/system/connectors/index.ts), which the
 * `mcp` provider materialized at boot from the in-repo stdio fixture server:
 * its `tools/list` became the action list, and this `connector_action` invokes
 * the `echo_upper` tool via `tools/call`. The run's captured output
 * (`structuredContent.upper === 'OBJECTSTACK'`) proves the full chain —
 * metadata entry → provider factory → MCP handshake → flow dispatch — with no
 * external dependency. Completes the `provider: 'mcp'` acceptance demo from
 * ADR-0097 §6, deferred at #3017.
 */
export const ShowcaseMcpConnectorEchoFlow = defineFlow({
  name: 'showcase_mcp_connector_echo',
  label: 'MCP Connector Echo (ADR-0097)',
  description:
    'Dispatches the echo_upper tool of showcase_mcp_tools — a declarative MCP connector instance materialized ' +
    'at boot from the in-repo stdio fixture (scripts/mcp-fixture.mjs).',
  type: 'autolaunched',
  status: 'active',
  // Surface the tool result on the run output, so the flow run view (and the
  // dogfood proof) can assert the MCP round-trip observably.
  variables: [{ name: 'echo.structuredContent', type: 'json', isOutput: true }],
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Created',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-create',
      },
    },
    {
      id: 'echo',
      type: 'connector_action',
      label: 'echo_upper via MCP (declarative)',
      connectorConfig: {
        connectorId: 'showcase_mcp_tools',
        actionId: 'echo_upper',
        input: { text: 'objectstack' },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'echo' },
    { id: 'e2', source: 'echo', target: 'end' },
  ],
});

/**
 * Task Follow-up Reminder — the worked `wait` (durable timer) example.
 *
 * When a task is created, the flow pauses at a `wait` node for a fixed delay,
 * then reminds the assignee to update it. The `wait` node *suspends* the run
 * (ADR-0019 durable pause, like `screen`/`approval`); a one-shot job scheduled
 * via the job service (`{ type: 'once', at }`) resumes it when the timer
 * elapses — so the delayed reminder fires end-to-end with no manual
 * `engine.resume()`. The wait ends when its time comes; before that only an
 * operator may continue the run, which is also the way on without a job service
 * (the run still suspends, it never silently no-ops).
 *
 * A short demo delay keeps it observable in-session; a production reminder would
 * use e.g. `timerDuration: 'P3D'`. Install `requires: ['automation', 'triggers']`
 * (`job` and `messaging` are always-on; list them too only under `--preset minimal`).
 */
export const TaskFollowUpFlow = defineFlow({
  name: 'showcase_task_follow_up',
  label: 'Task Follow-up Reminder (wait)',
  description: 'Waits a fixed delay after a task is created, then reminds the assignee — demonstrates the durable wait node.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Created',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-create',
      },
    },
    {
      id: 'hold',
      type: 'wait',
      label: 'Wait 1 min',
      // Timer wait: suspends the run, then a one-shot job resumes it after the
      // duration. ISO-8601 duration; production reminders would use e.g. 'P3D'.
      // No `onTimeout`: it was retired in #4158 because nothing ever read it —
      // `wait` has no timeout, and this run resumes when the timer elapses.
      waitEventConfig: { eventType: 'timer', timerDuration: 'PT1M' },
    },
    // The reminder asks the assignee to update the task. A task created with
    // no assignee has nobody to ask, so the run ends there.
    { id: 'has_assignee', type: 'decision', label: 'Assigned to someone?' },
    {
      id: 'remind',
      type: 'notify',
      label: 'Remind Assignee',
      config: {
        topic: 'task.followup',
        recipients: [{ dialect: 'cel', source: 'record.assignee' }],
        channels: ['inbox'],
        severity: 'info',
        title: 'Follow up on: {{ record.title }}',
        message: 'This task has been open for a while — please update its status.',
        actionUrl: '/showcase_task/{{ record.id }}',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'hold' },
    { id: 'e2', source: 'hold', target: 'has_assignee' },
    { id: 'e2a', source: 'has_assignee', target: 'remind', label: 'assigned', condition: '!isBlank(record.assignee)' },
    { id: 'e2b', source: 'has_assignee', target: 'end', label: 'unassigned', isDefault: true },
    { id: 'e3', source: 'remind', target: 'end' },
  ],
});

/**
 * Notify Owner — a reusable **subflow** (`template: true`). Other flows invoke
 * it through a `subflow` node, passing `ownerId` + `message`; it fans a
 * notification to the owner. Centralising "how we notify an owner" here means
 * callers don't duplicate the notify wiring.
 */
export const NotifyOwnerSubflow = defineFlow({
  name: 'showcase_notify_owner',
  label: 'Notify Owner (reusable subflow)',
  description: 'Reusable subflow: notifies a record owner. Invoked by other flows via a subflow node.',
  type: 'autolaunched',
  variables: [
    { name: 'ownerId', type: 'text', isInput: true },
    { name: 'message', type: 'text', isInput: true },
  ],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'notify',
      type: 'notify',
      label: 'Notify Owner',
      config: {
        topic: 'project.notice',
        recipients: [{ dialect: 'cel', source: 'ownerId' }],
        channels: ['inbox'],
        severity: 'info',
        title: 'Project update',
        message: '{{ message }}',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'notify' },
    { id: 'e2', source: 'notify', target: 'end' },
  ],
});

/**
 * Task Done → Notify Owner (subflow) — the worked `subflow` example. On task
 * completion it invokes {@link NotifyOwnerSubflow} via a `subflow` node, mapping
 * the task's owner + a message into the subflow's input variables.
 */
export const TaskDoneNotifyOwnerFlow = defineFlow({
  name: 'showcase_task_done_notify_owner',
  label: 'Task Done → Notify Owner (subflow)',
  description: 'On task completion, invokes the reusable notify-owner subflow — demonstrates subflow reuse.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Done',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-update',
        condition: 'status == "done" && previous.status != "done"',
        // The SAME resume-time trap this flow's sibling hit (#7381): the node
        // below hops `record.project.owner`, and a flow record carries
        // `project` as a scalar FK. Un-hydrated it resolved to nothing, the
        // subflow's `notify` refused for want of a recipient, and every
        // completion of a task ran this flow to a failure. Unlike the invoice
        // case the hop is sound — `showcase_project.owner` is a real, seeded
        // field — so the relation only needed declaring.
        expand: ['project'],
      },
    },
    {
      id: 'call_notify',
      type: 'subflow',
      label: 'Notify Owner',
      config: {
        flowName: 'showcase_notify_owner',
        // CEL value envelopes, evaluated in this flow's scope and handed to the
        // subflow's input variables. A project with no owner hands `null`, as
        // the template's empty value did, and the subflow's notify then has
        // no recipient — guarded, because CEL refuses the absent key.
        input: {
          ownerId: { dialect: 'cel', source: 'has(record.project.owner) ? record.project.owner : null' },
          message: { dialect: 'cel', source: `'Task "' + record.title + '" is done.'` },
        },
        outputVariable: 'notifyResult',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'call_notify' },
    { id: 'e2', source: 'call_notify', target: 'end' },
  ],
});

/**
 * Closure Sign-off — a reusable **approval subflow**: pauses on a manager
 * approval and reports the decision as its output. Together with
 * {@link ProjectClosureFlow} this is the worked example of **nested durable
 * pause** (linked-runs model): a pausing node (`approval`) inside a `subflow`
 * suspends BOTH runs — the child at the approval, the parent at its subflow
 * node (`correlation: subflow:<childRunId>`) — and the eventual decision
 * bubbles back up through the chain.
 */
export const ClosureSignoffSubflow = defineFlow({
  name: 'showcase_closure_signoff',
  label: 'Closure Sign-off (approval subflow)',
  description: 'Reusable subflow: requests a manager sign-off and outputs the decision. Demonstrates approval inside a subflow (nested durable pause).',
  type: 'autolaunched',
  variables: [
    { name: 'reason', type: 'text', isInput: true },
    { name: 'decision', type: 'text', isOutput: true },
  ],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'ask_signoff',
      type: 'approval',
      label: 'Manager Sign-off',
      config: {
        approvers: [{ type: 'position', value: 'showcase_manager' }],
        behavior: 'first_response',
        // The parent project just hit a terminal status — no point locking it.
        lockRecord: false,
      },
    },
    {
      id: 'mark_approved',
      type: 'assignment',
      label: 'Record Approval',
      config: { assignments: { decision: 'approved' } },
    },
    {
      id: 'mark_rejected',
      type: 'assignment',
      label: 'Record Rejection',
      config: { assignments: { decision: 'rejected' } },
    },
    { id: 'end_ok', type: 'end', label: 'Signed Off' },
    { id: 'end_no', type: 'end', label: 'Declined' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ask_signoff' },
    { id: 'e2', source: 'ask_signoff', target: 'mark_approved', label: 'approve' },
    { id: 'e3', source: 'ask_signoff', target: 'mark_rejected', label: 'reject' },
    { id: 'e4', source: 'mark_approved', target: 'end_ok' },
    { id: 'e5', source: 'mark_rejected', target: 'end_no' },
  ],
});

/**
 * Project Closure with Sign-off — the worked **nested durable pause** example.
 *
 * When a project is marked Completed, the flow invokes
 * {@link ClosureSignoffSubflow} through a `subflow` node. The child suspends on
 * its `approval` node, which suspends THIS run too — both continuations are
 * persisted as linked runs (`sys_automation_run`), surviving restarts. When a
 * manager decides (approvals API / inbox), the child resumes down the matching
 * branch, completes, and **bubbles** its `decision` output back into this run
 * (`signoffResult`), which continues to notify the project owner.
 *
 * Observe it end-to-end: complete a project → both runs show `paused` in the
 * Runs panel (parent at `signoff`, child at `ask_signoff`) → approve via
 * `POST /api/v1/approvals/requests/:id/approve` → both runs complete and the
 * owner's inbox gets the decision.
 */
export const ProjectClosureFlow = defineFlow({
  name: 'showcase_project_closure',
  label: 'Project Closure with Sign-off (nested pause)',
  description: 'On project completion, requests sign-off via an approval-inside-subflow, then notifies the owner — demonstrates nested durable pause.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Project Completed',
      config: {
        objectName: 'showcase_project',
        triggerType: 'record-after-update',
        condition: 'status == "completed" && previous.status != "completed"',
      },
    },
    {
      id: 'signoff',
      type: 'subflow',
      label: 'Request Sign-off',
      config: {
        flowName: 'showcase_closure_signoff',
        input: {
          // A CEL concatenation — `name` is required on a project.
          reason: { dialect: 'cel', source: `'Project "' + record.name + '" was marked completed — please sign off the closure.'` },
        },
        outputVariable: 'signoffResult',
      },
    },
    {
      id: 'notify_owner',
      type: 'notify',
      label: 'Notify Owner of Decision',
      config: {
        topic: 'project.closure',
        // A project with no owner tells the organization's owners: the
        // decision still needs a reader, and a notify left with no recipient
        // fails the run after the sign-off already happened.
        recipients: [{ dialect: 'cel', source: "isBlank(record.owner) ? 'role:owner' : record.owner" }],
        channels: ['inbox'],
        severity: 'info',
        title: 'Closure sign-off: {{ record.name }}',
        message: 'Closure sign-off decision for "{{ record.name }}": {{ signoffResult.decision }}.',
        actionUrl: '/showcase_project/{{ record.id }}',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'signoff' },
    { id: 'e2', source: 'signoff', target: 'notify_owner' },
    { id: 'e3', source: 'notify_owner', target: 'end' },
  ],
});

/**
 * Batch Reminders — demonstrates the ADR-0031 **structured loop container**.
 *
 * The `loop` node owns a bounded **body region** (`config.body`, a
 * single-entry/single-exit sub-graph) and iterates it over a collection: each
 * task is bound to `task` (and its index to `taskIndex`) in the enclosing
 * variable scope, and the body sends a reminder. A hard `maxIterations` guard
 * keeps iteration bounded. The loop node's ordinary out-edge (`→ end`) is the
 * after-loop continuation — the DAG invariant for ordinary edges is preserved.
 *
 * The body also demonstrates **per-iteration containment**: the reminder runs
 * inside a `try_catch` whose `catch` is one bare `assignment`. A `loop` body has
 * no error handling of its own, so without that guard the first task with an
 * empty `owner` would end the whole run — later tasks never reminded, and the
 * run summary reporting `acted: 0` for work that did happen. With it, every
 * iteration is attempted and the sweep completes. See
 * content/docs/automation/flows.mdx §"Per-iteration containment".
 */
export const BatchRemindersFlow = defineFlow({
  name: 'showcase_batch_reminders',
  label: 'Batch Task Reminders (Loop)',
  description: 'Iterates a collection of tasks and sends a reminder for each, each iteration contained by a try_catch so one bad task cannot end the sweep (structured loop container, ADR-0031).',
  type: 'autolaunched',
  variables: [
    { name: 'tasks', type: 'list', isInput: true, isOutput: false },
  ],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'loop_tasks',
      type: 'loop',
      label: 'For each task',
      config: {
        collection: { dialect: 'cel', source: 'tasks' },
        iteratorVariable: 'task',
        indexVariable: 'taskIndex',
        maxIterations: 500,
        body: {
          nodes: [
            // Per-iteration containment (#13681 / #14394) — a `loop` body has NO
            // error handling of its own: the container iterates with a bare
            // `await`, so a body node that returns `success: false` propagates
            // straight out and ends the WHOLE run. `notify` fails on an empty
            // resolved recipient set, so one task with a blank `owner` would
            // leave every later task unreminded while the run summary reports
            // `acted: 0` for work that did happen. The guard is a `try_catch`
            // INSIDE the body, one per iteration.
            {
              id: 'guard_reminder',
              type: 'try_catch',
              label: 'Guarded iteration',
              config: {
                try: {
                  nodes: [
                    {
                      id: 'send_reminder',
                      type: 'notify',
                      label: 'Send Reminder',
                      config: {
                        recipients: { dialect: 'cel', source: 'has(task.owner) ? task.owner : null' },
                        title: 'Reminder ({{ taskIndex }}): {{ task.title }}',
                        sourceObject: 'showcase_task',
                        sourceId: { dialect: 'cel', source: 'task.id' },
                      },
                    },
                  ],
                  edges: [],
                },
                // The shortest handler that works: ONE bare `assignment` node
                // with no `config` at all. A `catch` region cannot be empty —
                // `FlowRegionSchema.nodes` is `.min(1)`, so `catch: {}` and
                // `catch: { nodes: [] }` are both refused by the parse, and
                // omitting `catch` entirely parses while containing NOTHING.
                // `edges` omitted; `errorVariable` omitted (defaults to
                // `$error`). See content/docs/automation/flows.mdx
                // §"Per-iteration containment".
                catch: {
                  nodes: [
                    { id: 'reminder_failed', type: 'assignment', label: 'Reminder Failed (contained)' },
                  ],
                },
              },
            },
          ],
          edges: [],
        },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'loop_tasks' },
    { id: 'e2', source: 'loop_tasks', target: 'end' },
  ],
});

/**
 * Fan-out Notify — demonstrates the ADR-0031 **structured parallel block**.
 *
 * The `parallel` node declares two branch regions in `config.branches[]`; both
 * run concurrently in the enclosing variable scope and **join implicitly** at
 * block end (the engine continues once both complete). There is no
 * author-visible split/join gateway. The node's ordinary out-edge (`→ end`) is
 * the after-block continuation.
 */
export const FanOutNotifyFlow = defineFlow({
  name: 'showcase_fan_out_notify',
  label: 'Fan-out Notify (Parallel)',
  description: 'Notifies owner and watchers concurrently via a parallel block, joining before completion (ADR-0031).',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Completed',
      config: {
        objectName: 'showcase_task',
        triggerType: 'record-after-update',
        condition: 'status == "done" && previous.status != "done"',
      },
    },
    {
      id: 'fan_out',
      type: 'parallel',
      label: 'Notify in parallel',
      config: {
        branches: [
          {
            name: 'Notify the owner',
            nodes: [
              {
                id: 'notify_owner',
                type: 'notify',
                label: 'Notify Owner',
                config: {
                  // A failed branch fails the whole block, the Slack post
                  // with it, so a task with no assignee tells the
                  // organization's owners instead.
                  recipients: { dialect: 'cel', source: "isBlank(record.assignee) ? 'role:owner' : record.assignee" },
                  title: '✅ Done: {{ record.title }}',
                  sourceObject: 'showcase_task',
                  sourceId: { dialect: 'cel', source: 'record.id' },
                },
              },
            ],
            edges: [],
          },
          {
            // Slack is a CONNECTOR, not a notify channel (#4343). The retired
            // `script` + `actionType: 'slack'` shape logged a line and
            // delivered nothing. A real post goes through a connector, as
            // `TaskCompletedSlackFlow` above does. This branch stays an `http`
            // node because it is the showcase's `parallel` + `http` fixture
            // (docs/qa/platform-checklist/areas/automation.json).
            name: 'Post to Slack',
            nodes: [
              {
                id: 'slack_post',
                type: 'http',
                label: 'Slack Notify',
                config: {
                  // A placeholder, and it must stay one. This url is served with
                  // the flow definition to every member who can read flows, and
                  // an incoming-webhook url's path IS its secret, so a real one
                  // never goes here. A credentialed call goes through a
                  // connector whose credential lives outside the definition:
                  // a declarative instance's `auth.credentialRef`
                  // (src/system/connectors/index.ts), or the `slack` connector
                  // `TaskCompletedSlackFlow` uses.
                  url: 'https://hooks.slack.com/services/T000/B000/XXXX',
                  method: 'POST',
                  // The node arms no timer without one: an endpoint that never
                  // answers would hold the run open.
                  timeoutMs: 10000,
                  // The body is a value slot (#19939): one CEL envelope builds
                  // the whole payload. `title` is a required field, so it is
                  // read unguarded.
                  body: { dialect: 'cel', source: "{'channel': '#tasks', 'text': 'Task done: ' + record.title}" },
                },
              },
            ],
            edges: [],
          },
        ],
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'fan_out' },
    { id: 'e2', source: 'fan_out', target: 'end' },
  ],
});

/**
 * Nested Fan-out Reminders — demonstrates the ADR-0031 **parallel block nested
 * inside a loop body**, the one composition the flows above do not show:
 * `BatchRemindersFlow` loops, `FanOutNotifyFlow` fans out, and neither sits
 * inside the other.
 *
 * Why the nesting earns its own flow rather than a comment: it is the only
 * shape in which a single execution step carries BOTH region indices. The
 * maintainer ruling of 2026-09-03 made `ExecutionStepLog.iteration`
 * single-valued — always the enclosing loop's row, carried through any nesting
 * — and gave the parallel branch position its own `branch` key. A step inside
 * a parallel branch that is itself inside a loop body therefore records
 * `iteration` (which row) and `branch` (which audience) at once, so a per-row
 * failure inside one branch stays attributable to the row. In every other
 * composition one of the two keys is absent by construction.
 *
 * Shape: the `loop` body holds exactly one node — the `parallel` — so each row
 * fans out to both audiences concurrently and the block joins before the next
 * row starts. ⛔ Deliberately NO `try_catch` between the two: a containment
 * region would retag the leaf steps `try` / `catch`, and the branch position
 * would no longer be readable off them. Per-iteration containment is
 * demonstrated by `BatchRemindersFlow` instead.
 *
 * Input rows are task-shaped — `{ id, title, owner, watcher }`. `owner` and
 * `watcher` are the two recipients. A row is caller data, so either key may be
 * absent as well as null or blank; such a branch tells the organization's
 * owners instead, because `notify` refuses an empty resolved recipient set and
 * one failed branch would end the sweep. Drive it with at least two rows so the
 * `(iteration, branch)` pairs have something to distinguish.
 *
 * Fixture for `docs/qa/platform-checklist/areas/automation.json`
 * → `automation.flow-run-step-nesting`, the `loop { parallel }` clause.
 */
export const NestedFanOutRemindersFlow = defineFlow({
  name: 'showcase_nested_fan_out_reminders',
  label: 'Nested Fan-out Reminders (Loop of Parallel)',
  description: 'Iterates a collection of tasks and notifies each task\'s owner and watcher concurrently — a parallel block nested in a loop body, the only shape that carries both region indices on one step (ADR-0031).',
  type: 'autolaunched',
  status: 'active',
  variables: [
    { name: 'tasks', type: 'list', isInput: true, isOutput: false },
  ],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'each_task',
      type: 'loop',
      label: 'For each task',
      config: {
        collection: { dialect: 'cel', source: 'tasks' },
        iteratorVariable: 'task',
        indexVariable: 'taskIndex',
        maxIterations: 500,
        body: {
          nodes: [
            {
              // The whole body is this one `parallel` node. Its branch steps are
              // the records the `loop { parallel }` clause reads: each carries
              // `regionKind: 'parallel-branch'`, its own `branch` (0 or 1) and
              // the enclosing loop's `iteration`. The container step itself is a
              // loop-body step — the row on `iteration`, no `branch` of its own.
              id: 'fan_out_audiences',
              type: 'parallel',
              label: 'Notify both audiences',
              config: {
                branches: [
                  {
                    name: 'Notify the owner',
                    nodes: [
                      {
                        id: 'notify_owner',
                        type: 'notify',
                        label: 'Notify Owner',
                        config: {
                          recipients: { dialect: 'cel', source: "has(task.owner) && !isBlank(task.owner) ? task.owner : 'role:owner'" },
                          title: 'Overdue ({{ taskIndex }}): {{ task.title }}',
                          sourceObject: 'showcase_task',
                          sourceId: { dialect: 'cel', source: 'task.id' },
                        },
                      },
                    ],
                    edges: [],
                  },
                  {
                    name: 'Notify the watcher',
                    nodes: [
                      {
                        id: 'notify_watcher',
                        type: 'notify',
                        label: 'Notify Watcher',
                        config: {
                          recipients: { dialect: 'cel', source: "has(task.watcher) && !isBlank(task.watcher) ? task.watcher : 'role:owner'" },
                          title: 'Watching ({{ taskIndex }}): {{ task.title }}',
                          sourceObject: 'showcase_task',
                          sourceId: { dialect: 'cel', source: 'task.id' },
                        },
                      },
                    ],
                    edges: [],
                  },
                ],
              },
            },
          ],
          edges: [],
        },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'each_task' },
    { id: 'e2', source: 'each_task', target: 'end' },
  ],
});

/**
 * Resilient Sync — demonstrates the ADR-0031 **try/catch/retry** construct.
 *
 * The `try_catch` node runs a protected `try` region (an outbound HTTP push);
 * on failure it retries with exponential backoff, and if it still fails the
 * `catch` region records the failure with the caught error bound to `$error`.
 * Both regions are single-entry/single-exit and run in the enclosing scope; the
 * node's ordinary out-edge (`→ end`) is the after-block continuation.
 *
 * Run on demand (`POST /api/v1/automation/showcase_resilient_sync/trigger`
 * with `params: { taskId, title }`), never from a record save. An inline push
 * retried on a save's path would hold the save through every backoff delay,
 * and the platform refuses that shape (`flow-after-save-inline-retry`). A push
 * that must follow a save goes through the outbox instead: see the
 * `push_incident` step of {@link ProjectEscalationFlow}.
 */
export const ResilientSyncFlow = defineFlow({
  name: 'showcase_resilient_sync',
  label: 'Resilient Sync (Try/Catch/Retry)',
  description: 'On demand, pushes a task to an external system, retrying on failure and recording errors via try/catch (ADR-0031).',
  type: 'autolaunched',
  status: 'active',
  variables: [
    { name: 'taskId', type: 'text', isInput: true, isOutput: false },
    { name: 'title', type: 'text', isInput: true, isOutput: false },
  ],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'guarded_push',
      type: 'try_catch',
      label: 'Push with retry',
      config: {
        // Canonical retry policy (`@objectstack/spec` 17.0.0, #4661): the base
        // delay is `backoffMs` on BOTH `try_catch.retry` and `job.retryPolicy`.
        // The pre-17 automation-side spelling `retryDelayMs` is tombstoned and
        // only survives via the `retry-policy-converged` conversion, which
        // retires in protocol 18 — never author it. `maxRetryDelayMs` is NOT
        // part of that rename: it is a canonical key of `RetryPolicySchema`
        // (the ceiling for a single backoff delay).
        retry: { maxRetries: 3, backoffMs: 1000, backoffMultiplier: 2, maxRetryDelayMs: 10000 },
        errorVariable: '$error',
        try: {
          nodes: [
            {
              id: 'push',
              type: 'http',
              label: 'Push to CRM',
              config: {
                url: 'https://api.example.com/v1/tasks',
                method: 'POST',
                timeoutMs: 10000,
                // CEL holds a map's values to one type: the literal beside the
                // field reads is wrapped in `dyn(…)`.
                body: { dialect: 'cel', source: "{'id': taskId, 'title': title, 'status': dyn('done')}" },
              },
            },
          ],
          edges: [],
        },
        catch: {
          nodes: [
            {
              id: 'record_failure',
              type: 'update_record',
              label: 'Flag Sync Failure',
              config: {
                objectName: 'showcase_task',
                filter: { id: { dialect: 'cel', source: 'taskId' } },
                // `$error` (this try_catch's `errorVariable`) is not a CEL
                // identifier, so the envelope reads it through `vars`.
                fields: { sync_status: 'failed', sync_error: { dialect: 'cel', source: 'vars["$error"].message' } },
              },
            },
          ],
          edges: [],
        },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'guarded_push' },
    { id: 'e2', source: 'guarded_push', target: 'end' },
  ],
});

/**
 * Invoice Dual Sign-off — the worked **parallel-approval** example (ADR-0039
 * Track A: aggregating approval node, no engine-core change).
 *
 * "Finance AND legal must both sign off before an invoice is sent" is expressed
 * as a **single `approval` node** with two approver groups and
 * `behavior: 'unanimous'`. On entry the node opens ONE `sys_approval_request`
 * whose `pending_approvers` holds *both* groups — they are notified
 * concurrently (parallel). The node stays suspended until **every** group has
 * approved (the aggregation / AND), then resumes down the `approve` edge; any
 * rejection resumes down `reject`. One node, one suspend/resume, no token tree —
 * the multi-instance pattern Camunda and Step Functions use for exactly this.
 *
 * Decide via the approvals API — a raw engine `resume` is refused, not merely
 * discouraged: the `approval` node declares `resumeAuthority: 'service'`, so
 * the generic run-resume route answers 403 for a run parked on one (#3801).
 *   POST /api/v1/automation/showcase_invoice_signoff/runs/{runId}/resume  ← 403
 *   POST /api/v1/approvals/requests/{id}/approve  { actorId: 'position:showcase_finance' }
 *   POST /api/v1/approvals/requests/{id}/approve  { actorId: 'position:showcase_legal' }   ← now it continues
 */
export const InvoiceDualSignoffFlow = defineFlow({
  name: 'showcase_invoice_signoff',
  label: 'Invoice Dual Sign-off (parallel approval)',
  description: 'On send, requires finance AND legal to both approve via one aggregating approval node — demonstrates parallel approvals without a token tree (ADR-0039 Track A).',
  type: 'autolaunched',
  status: 'active',
  // The revert-on-reject write is an approval-process outcome, not an act of the
  // submitter — run it as the system principal so it lands regardless of whether
  // the submitter still has edit rights on a "sent" invoice (#1888 runAs enforced).
  runAs: 'system',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Invoice Sent',
      config: {
        objectName: 'showcase_invoice',
        triggerType: 'record-after-update',
        condition: 'status == "sent" && previous.status != "sent"',
        // #3475 opt-in single-hop hydration. A flow record carries `account` as
        // a scalar FK, so `{record.account.*}` reads nothing unless the relation
        // is declared here; the engine re-reads it once, before the run starts,
        // and the expanded object is part of the run state that survives the
        // approval pause — which is why `notify_cleared` can still read it at
        // RESUME time, hours or days later (#7381).
        expand: ['account'],
      },
    },
    {
      id: 'dual_signoff',
      type: 'approval',
      label: 'Finance + Legal Sign-off',
      config: {
        // Two approver groups, notified in parallel; `unanimous` waits for both.
        approvers: [
          { type: 'position', value: 'showcase_finance' },
          { type: 'position', value: 'showcase_legal' },
        ],
        behavior: 'unanimous',
        // The invoice keeps flowing through other automations while it waits.
        lockRecord: false,
      },
    },
    {
      id: 'notify_cleared',
      type: 'notify',
      label: 'Notify: Cleared',
      config: {
        topic: 'invoice.signoff',
        // [#25758] The organization's owners (`sys_member.role` `owner`), the
        // Default Organization's admin on a dev boot, who also holds the
        // finance and legal positions that clear the seeded request.
        //
        // Not `record.owner`: the seeded invoices' owners (ada@, linus@,
        // grace@example.com) are deliberately NOT users — they are the
        // fixture of the ADR-0055 isolation demo, where an operator signs UP
        // as one of them (`demo-personas.ts`, `inert-wirings.test.ts` §5) —
        // and an inbox-only node fails on an address no user holds, so
        // approving the seeded invoice stranded the run here. Not
        // `record.account.owner` either (#7381): `showcase_account` has no
        // `owner` field, so that hop resolved to nothing.
        recipients: 'role:owner',
        channels: ['inbox'],
        severity: 'info',
        // The expanded relation is read HERE — `{{ record.account.name }}` is what
        // makes the start node's `expand: ['account']` live rather than inert,
        // and it is the hydration path this kitchen-sink flow exists to teach.
        title: 'Invoice cleared: {{ record.name }}',
        message: 'Invoice "{{ record.name }}" for {{ record.account.name }} passed finance + legal sign-off and is on its way.',
        actionUrl: '/showcase_invoice/{{ record.id }}',
      },
    },
    {
      id: 'flag_held',
      type: 'update_record',
      label: 'Flag: Held',
      config: {
        objectName: 'showcase_invoice',
        filter: { id: { dialect: 'cel', source: 'record.id' } },
        fields: { status: 'draft' },
      },
    },
    { id: 'end_ok', type: 'end', label: 'Sent' },
    { id: 'end_held', type: 'end', label: 'Held' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'dual_signoff' },
    { id: 'e2', source: 'dual_signoff', target: 'notify_cleared', label: 'approve' },
    { id: 'e3', source: 'dual_signoff', target: 'flag_held', label: 'reject' },
    { id: 'e4', source: 'notify_cleared', target: 'end_ok' },
    { id: 'e5', source: 'flag_held', target: 'end_held' },
  ],
});

/**
 * Project Escalation — the worked **composite** example: several constructs
 * nested in one realistic flow, where every other showcase flow demos one
 * construct in isolation. When a project's health turns red:
 *
 *   decision (critical budget?)
 *     ├─ critical → parallel { alert owner ∥ alert exec }  →  try/catch {
 *     │     push to the incident system, catch → log the failure }
 *     └─ normal  → a single owner notification
 *   → converge → end
 *
 * It exercises construct **interactions** (parallel + try/catch under a decision
 * branch, converging edges) that single-construct flows don't — and runs
 * synchronously (no pause), so it completes in one pass and is fully visible in
 * the Runs panel with nested step folding.
 *
 * `budget` and `owner` are both optional on `showcase_project`, and the run's
 * `record` carries every declared field, so a project with neither reads
 * `budget: null, owner: null`. `has(record.budget)` is true on that row, so it
 * guards nothing. The flow handles both fields itself:
 *
 *  - `critical` (e2) tests `record.budget != null` before it compares, because
 *    CEL has no `null > int` and the run would fail at the decision. `normal`
 *    (e3) is the decision's `isDefault` edge, the "otherwise" that also takes
 *    a project with no budget.
 *  - The owner alert in the critical branch sits behind its own `decision`, so
 *    a project with no owner skips it: the Exec branch beside it already
 *    alerts the organization's owners. The normal-path and converge notifies
 *    fall back to those owners (`role:owner`), so the escalation still reaches
 *    someone. A notify whose every recipient evaluates to nothing fails the
 *    run, and is meant to.
 */
export const ProjectEscalationFlow = defineFlow({
  name: 'showcase_project_escalation',
  label: 'Project Escalation (composite)',
  description: 'On health → red, branches on severity then alerts in parallel and pushes to an incident system with try/catch — demonstrates nested construct composition.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Health Red',
      config: {
        objectName: 'showcase_project',
        triggerType: 'record-after-update',
        condition: 'health == "red" && previous.health != "red"',
      },
    },
    { id: 'triage', type: 'decision', label: 'Critical budget?' },
    {
      id: 'alert',
      type: 'parallel',
      label: 'Alert in parallel',
      config: {
        branches: [
          {
            name: 'Owner',
            // No owner, no owner alert: the Exec branch beside this one
            // already alerts the organization's owners.
            nodes: [
              { id: 'has_owner', type: 'decision', label: 'Has an owner?' },
              { id: 'alert_owner', type: 'notify', label: 'Alert Owner', config: { recipients: { dialect: 'cel', source: 'record.owner' }, title: '🔴 Critical: {{ record.name }}', severity: 'critical', sourceObject: 'showcase_project', sourceId: { dialect: 'cel', source: 'record.id' } } },
            ],
            edges: [{ id: 'owner_e1', source: 'has_owner', target: 'alert_owner', label: 'has owner', condition: '!isBlank(record.owner)' }],
          },
          {
            name: 'Exec',
            // [#25758] The organization's owners (`sys_member.role` `owner`):
            // the Default Organization's is its admin. This inbox-only node
            // wrote out `exec@example.com`, which no user holds, so the branch
            // reached nobody; such a node now fails, and only `channels: 'email'`
            // sends to an address itself.
            nodes: [{ id: 'alert_exec', type: 'notify', label: 'Alert Exec', config: { recipients: 'role:owner', title: '🔴 Critical project: {{ record.name }}', severity: 'critical', sourceObject: 'showcase_project', sourceId: { dialect: 'cel', source: 'record.id' } } }],
            edges: [],
          },
        ],
      },
    },
    {
      id: 'push_incident',
      type: 'try_catch',
      label: 'Push to incident system',
      config: {
        // `durable: true` — this flow runs after a record save, and the save
        // waits for the run, so the push is queued on the messaging HTTP
        // outbox where one is wired (without one the node falls back to the
        // inline call), which retries it in the background; an inline push retried
        // here would hold the save through every backoff delay
        // (`flow-after-save-inline-retry`). The try region now fails only when
        // the request cannot be queued, and the catch region reports that.
        errorVariable: '$error',
        try: {
          nodes: [{ id: 'push', type: 'http', label: 'POST incident', config: { url: 'https://api.example.com/v1/incidents', method: 'POST', durable: true, timeoutMs: 10000, body: { dialect: 'cel', source: "{'project': record.id, 'severity': dyn('critical')}" } } }],
          edges: [],
        },
        catch: {
          nodes: [{ id: 'log_fail', type: 'notify', label: 'Log push failure', config: { topic: 'project.escalation', recipients: ['admin@objectos.ai'], channels: ['inbox'], severity: 'warning', title: 'Incident push failed: {{ record.name }}', message: 'Could not reach the incident system: {{ $error.message }}' } }],
          edges: [],
        },
      },
    },
    {
      id: 'notify_normal',
      type: 'notify',
      label: 'Notify Owner',
      config: { topic: 'project.escalation', recipients: [{ dialect: 'cel', source: "isBlank(record.owner) ? 'role:owner' : record.owner" }], channels: ['inbox'], severity: 'info', title: 'Project needs attention: {{ record.name }}', message: 'Health dropped to red — please review.' },
    },
    {
      id: 'converge',
      type: 'notify',
      label: 'Escalation Handled',
      config: { topic: 'project.escalation', recipients: [{ dialect: 'cel', source: "isBlank(record.owner) ? 'role:owner' : record.owner" }], channels: ['inbox'], severity: 'info', title: 'Escalation handled: {{ record.name }}', message: 'The red-health escalation has been processed.' },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'triage' },
    { id: 'e2', source: 'triage', target: 'alert', label: 'critical', condition: 'record.budget != null && record.budget > 200000' },
    { id: 'e3', source: 'triage', target: 'notify_normal', label: 'normal', isDefault: true },
    { id: 'e4', source: 'alert', target: 'push_incident' },
    { id: 'e5', source: 'push_incident', target: 'converge' },
    { id: 'e6', source: 'notify_normal', target: 'converge' },
    { id: 'e7', source: 'converge', target: 'end' },
  ],
});

/**
 * One Task Sign-off — a reusable per-item **approval subflow**, invoked once
 * per task by {@link ReleaseSignoffFlow}'s `map` node. The mapped task is
 * exposed to this subflow as its record, so the `approval` node opens against
 * *that* task.
 */
export const OneTaskSignoffSubflow = defineFlow({
  name: 'showcase_one_task_signoff',
  label: 'One Task Sign-off (per-item subflow)',
  description: 'Reusable subflow: requests sign-off on a single task. Invoked per item by the batch sign-off map.',
  type: 'autolaunched',
  variables: [{ name: 'decision', type: 'text', isOutput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'review',
      type: 'approval',
      label: 'Task Sign-off',
      config: {
        approvers: [{ type: 'position', value: 'showcase_manager' }],
        behavior: 'first_response',
        lockRecord: false,
      },
    },
    { id: 'mark_ok', type: 'assignment', label: 'Approved', config: { assignments: { decision: 'approved' } } },
    { id: 'mark_no', type: 'assignment', label: 'Rejected', config: { assignments: { decision: 'rejected' } } },
    { id: 'end_ok', type: 'end', label: 'Signed Off' },
    { id: 'end_no', type: 'end', label: 'Declined' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'mark_ok', label: 'approve' },
    { id: 'e3', source: 'review', target: 'mark_no', label: 'reject' },
    { id: 'e4', source: 'mark_ok', target: 'end_ok' },
    { id: 'e5', source: 'mark_no', target: 'end_no' },
  ],
});

/**
 * Release Sign-off — the worked **batch-approval** example (ADR-0039 Track A2:
 * the sequential `map` / multi-instance node).
 *
 * "Every task in the release must be signed off, one at a time" is a **single
 * `map` node** over the task list. For each task it runs the
 * {@link OneTaskSignoffSubflow}, which **pauses** on its `approval`; when that
 * task is decided, the map **re-enters** and moves to the next task — the run
 * holds a single program counter throughout (no token tree). The per-task
 * decisions are collected into `signoffResults`, then the owner is notified.
 *
 * Trigger it with the tasks to sign off, e.g.:
 *   POST /api/v1/automation/showcase_release_signoff/trigger
 *   { "params": { "items": [ {task record}, {task record} ] } }
 * then decide each task's approval in turn via /api/v1/approvals.
 */
export const ReleaseSignoffFlow = defineFlow({
  name: 'showcase_release_signoff',
  label: 'Release Sign-off (batch approval / map)',
  description: 'Signs off every task in a release one at a time via a map node — demonstrates batch approval (ADR-0039 Track A2).',
  type: 'autolaunched',
  variables: [
    { name: 'items', type: 'list', isInput: true },
    { name: 'signoffResults', type: 'list', isOutput: true },
  ],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'signoffs',
      type: 'map',
      label: 'Sign off each task',
      config: {
        collection: { dialect: 'cel', source: 'items' },
        iteratorVariable: 'task',
        flowName: 'showcase_one_task_signoff',
        itemObject: 'showcase_task',
        outputVariable: 'signoffResults',
      },
    },
    {
      id: 'notify_done',
      type: 'notify',
      label: 'Notify: Release Cleared',
      config: {
        topic: 'release.signoff',
        recipients: ['admin@objectos.ai'],
        channels: ['inbox'],
        severity: 'info',
        title: 'Release sign-off complete',
        message: 'Every task in the release has been signed off.',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'signoffs' },
    { id: 'e2', source: 'signoffs', target: 'notify_done' },
    { id: 'e3', source: 'notify_done', target: 'end' },
  ],
});


/**
 * Inbound Webhook → Task — the worked `trigger-api` example (ADR-0041 Tier 1).
 *
 * A `type: 'api'` flow waits for an external POST instead of a record change
 * or a schedule. The start node's config arms the hook:
 *
 *   POST /api/v1/automation/hooks/showcase_inbound_task_webhook/intake
 *   x-objectstack-signature: t=<unix seconds>,v1=<hmac-sha256 of "<t>.<raw body>", key = $SHOWCASE_WEBHOOK_SECRET>
 *   { "title": "...", "assignee": "...", "project": "<showcase_project id>" }
 *
 * `signHttpBodyAt(rawBody, secret, Math.floor(Date.now() / 1000))` from
 * `@objectstack/core` writes that header value. The trigger validates the HMAC
 * (constant-time) and refuses a `t` more than 300 s from its own clock, then
 * enqueues and ACKs 202; a queue consumer runs the flow with the JSON payload
 * as the trigger record — so `{record.title}` here reads straight from the
 * webhook body, exactly like a record-change flow reads its record.
 */
export const InboundTaskWebhookFlow = defineFlow({
  name: 'showcase_inbound_task_webhook',
  label: 'Inbound Task Webhook',
  description: 'Creates a task from an external system via the HMAC-verified inbound hook.',
  type: 'api',
  status: 'active',
  // An inbound webhook has no authenticated user, so the create must run as the
  // system principal (#1888 runAs is now enforced). Without this the run is
  // user-less under the default `runAs:'user'`, so its create is refused
  // (`AUTOMATION_UNSCOPED_RUN_DATA_ACCESS`); the "no identity → security-skipped"
  // fall-through it once relied on is gone (ADR-0096 D5 refuses a principal-less
  // context in the security middleware too).
  runAs: 'system',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Webhook',
      config: {
        triggerType: 'api',
        hookId: 'intake',
        // The secret is NAMED, never written here: the deployment sets the
        // SHOWCASE_WEBHOOK_SECRET environment variable (or serves that name
        // from its credential resolver), and the engine reads it at every
        // post. Until it is set, every post is refused 503.
        secretRef: 'SHOWCASE_WEBHOOK_SECRET',
      },
    },
    {
      id: 'create_task',
      type: 'create_record',
      label: 'Create Task',
      config: {
        objectName: 'showcase_task',
        // CEL value envelopes — the `{…}` template dialect is retired from
        // value slots. A webhook body may leave `assignee` / `project` out, and
        // CEL refuses an absent key where the template wrote nothing, so those
        // two are guarded with `has()` and write `null` instead.
        fields: {
          title: { dialect: 'cel', source: 'record.title' },
          assignee: { dialect: 'cel', source: 'has(record.assignee) ? record.assignee : null' },
          project: { dialect: 'cel', source: 'has(record.project) ? record.project : null' },
          status: 'todo',
        },
        outputVariable: 'taskId',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'create_task' },
    { id: 'e2', source: 'create_task', target: 'end' },
  ],
});

/**
 * Inquiry Purge — the worked `get_record` + `delete_record` example, closing
 * the CRUD node quartet (create: InboundTaskWebhookFlow · update:
 * ReassignWizardFlow · get + delete: here). A janitor flow: fetch the
 * already-closed inquiries (records mode), gate on whether any exist, delete
 * by the same filter, and report. Config keys follow the executor contract
 * exactly — `objectName` + `filter` + the declared bulk intent `multi`
 * (Prime Directive #12: no `object`/`filters` aliases). `runAs: 'system'`
 * because a janitor acts across owners.
 *
 * `type: 'screen'` because it IS an entry: a signed-in caller starts it on
 * demand through `InquiryPurgeEndpoint` (`src/system/apis/index.ts`), with no
 * record trigger and no cadence. An elevated flow of a self-triggered type
 * (`autolaunched`, `record_change`, `schedule`) runs on its own trigger or as a
 * `subflow` from a parent, and every door that starts a flow by name — the
 * trigger route, a `type: 'flow'` action, a declared `type: 'flow'` endpoint —
 * refuses it to any caller but the system principal (`403 PERMISSION_DENIED`).
 * Declaring the type an entry is the explicit, reviewable statement that
 * signed-in callers may start this elevated work.
 */
export const InquiryPurgeFlow = defineFlow({
  name: 'showcase_inquiry_purge',
  label: 'Purge Closed Inquiries',
  description: 'Deletes inquiries already marked closed — demonstrates get_record + delete_record.',
  type: 'screen',
  runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'purge_check',
      type: 'get_record',
      label: 'Find closed inquiries',
      // `limit > 1` is what makes this a LIST read (`find`, not `findOne`) — the
      // executor has no `mode` key, so a `mode: 'records'` used to sit here doing
      // nothing while the comment credited it for the behaviour `limit` actually
      // produced (found by the #4045 unknown-config-key check). `outputVariable`
      // then lands the array in the variable context, where the out-edge CEL below
      // reads it — the engine routes on EDGE conditions, same contract as
      // BudgetApprovalFlow's gate.
      config: {
        objectName: 'showcase_inquiry',
        filter: { status: 'closed' },
        limit: 200,
        outputVariable: 'closedInquiries',
      },
    },
    { id: 'any_found', type: 'decision', label: 'Anything to purge?' },
    {
      id: 'purge',
      type: 'delete_record',
      label: 'Delete them',
      // `multi: true` is what makes this a PREDICATE delete — and without it the
      // node had never deleted anything: the data engine accepts a delete only
      // when `filter` names one row by scalar `id`, so every run of this flow
      // failed here with `Delete requires an ID or options.multi=true` and
      // reported `acted: 0` (#5225, found by the #5112 boot probes). No bulk
      // spelling existed on this node's config at all until #5393/PR #5485
      // declared one; the engine's refusal was the contract working, not a bug
      // to route around — which is why the fix is this declaration and not a
      // get→loop→delete-by-id rewrite (PD #5).
      //
      // ⚠️ `filter` is NOT optional decoration here: `multi: true` with an
      // absent or empty `filter` is a declared WHOLE-OBJECT delete. This node is
      // the reference for "bulk intent, bounded by a predicate" — the shape the
      // #5482 lint rule must leave at zero warnings.
      config: { objectName: 'showcase_inquiry', filter: { status: 'closed' }, multi: true },
    },
    {
      id: 'report',
      type: 'notify',
      label: 'Report cleanup',
      // `recipients` + `title` are the notify contract's required pair — this
      // node used to omit both, so every purge run FAILED here at execute time
      // (found when the executors started parsing their config, #4277).
      config: { topic: 'inquiry_purge', recipients: ['admin@objectos.ai'], title: 'Closed inquiries purged', message: 'Closed inquiries purged.' },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'purge_check' },
    { id: 'e2', source: 'purge_check', target: 'any_found' },
    { id: 'e3', source: 'any_found', target: 'purge', label: 'yes', condition: 'size(closedInquiries) > 0' },
    { id: 'e4', source: 'any_found', target: 'end', label: 'no', condition: 'size(closedInquiries) == 0' },
    { id: 'e5', source: 'purge', target: 'report' },
    { id: 'e6', source: 'report', target: 'end' },
  ],
});

/**
 * Expense Sign-off (#3266) — a `per_group` approval demonstrating 会签: a
 * MANAGER **and** a FINANCE/audit approver must EACH sign off (one from each
 * group) before a submitted expense report is approved; either rejection
 * vetoes. Where {@link BudgetApprovalFlow} chains position steps in series,
 * this gates a SINGLE node on two groups at once — the node-internal parallel
 * pattern (钉钉/Salesforce style) that needs no parallel branches. Set
 * `minApprovals` > 1 for "two from each group"; use `behavior: 'quorum'` +
 * `minApprovals` for M-of-N collective sign-off.
 *
 * **The decision is written back onto the report** — an explicit
 * `update_record` on each outcome branch: approve → `status: 'approved'`,
 * reject → `status: 'draft'` (back to the submitter, who can rework and
 * resubmit — the same revert-on-reject {@link InvoiceDualSignoffFlow} does).
 * Without these two nodes both outcomes were bare `end`s, so an expense report
 * both groups had approved kept reading "Submitted" forever.
 *
 * Why not the approval node's `approvalStatusField` mirror instead: the mirror
 * writes the REQUEST's status vocabulary verbatim (`pending` on open,
 * `approved` / `rejected` on decide, `recalled`, `returned`), has no value
 * mapping, and writes only values the target field declares among its options
 * (anything else is skipped with a warn). `status` here is the report's own
 * lifecycle select (`draft` / `submitted` / `approved` / `reimbursed`) — it
 * declares neither `pending` nor `rejected`, so a mirror onto it would warn on
 * every submit and leave a REJECTED report reading "Submitted", the very
 * defect being fixed. The spec also advises a mirror target be readonly, and
 * this one is the field the submitter edits. A business-lifecycle field
 * driven by the decision is what `update_record` per branch is for.
 *
 * `runAs: 'system'` for the same reason as the invoice flow: the write-back is
 * an outcome of the approval process, not an act of the submitter, so it must
 * land whatever the submitter's edit rights on a submitted report are.
 */
export const ExpenseSignoffFlow = defineFlow({
  name: 'showcase_expense_signoff',
  label: 'Expense Report Sign-off',
  description: 'Manager + finance per-group sign-off (会签) on a submitted expense report (#3266).',
  type: 'autolaunched',
  status: 'active',
  runAs: 'system',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Submitted',
      config: {
        objectName: 'showcase_expense_report',
        triggerType: 'record-after-update',
        condition: 'status == "submitted" && previous.status != "submitted"',
      },
    },
    {
      id: 'dual_signoff',
      type: 'approval',
      label: 'Manager + Finance Sign-off',
      config: {
        approvers: [
          { type: 'position', value: 'showcase_manager', group: 'manager' },
          { type: 'position', value: 'showcase_auditor', group: 'finance' },
        ],
        behavior: 'per_group',
        minApprovals: 1,
        lockRecord: true,
        // [#35067] Segregation of duties: nobody signs off their own expenses.
        // The submitter is taken off the slate at open, and their own approve
        // is refused 403 even through the admin override (approval.zod.ts
        // `excludeSubmitter`; default off, so every other showcase approval
        // still allows self-approval by design). The seeded demo still works:
        // EXP-2001 is submitted by Mei Phone, who holds no approver position,
        // so the admin (manager) and Ada (finance) decide it as before. When
        // the dev admin submits a report themselves, the manager group, whose
        // only holder they are, drops off the slate and Ada alone decides it;
        // the request never passes on its own. No `onEmptyApprovers: 'auto_approve'`
        // here: the spec refuses it beside this key (#25635).
        excludeSubmitter: true,
      },
    },
    {
      id: 'mark_approved',
      type: 'update_record',
      label: 'Mark Report Approved',
      config: {
        objectName: 'showcase_expense_report',
        filter: { id: { dialect: 'cel', source: 'record.id' } },
        fields: { status: 'approved' },
      },
    },
    {
      id: 'return_to_draft',
      type: 'update_record',
      label: 'Return Report to Draft',
      config: {
        objectName: 'showcase_expense_report',
        filter: { id: { dialect: 'cel', source: 'record.id' } },
        fields: { status: 'draft' },
      },
    },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'dual_signoff' },
    { id: 'e2', source: 'dual_signoff', target: 'mark_approved', label: 'approve' },
    { id: 'e3', source: 'dual_signoff', target: 'return_to_draft', label: 'reject' },
    { id: 'e4', source: 'mark_approved', target: 'approved' },
    { id: 'e5', source: 'return_to_draft', target: 'rejected' },
  ],
});

/**
 * Committee Quorum (#3266) — a `quorum` (M-of-N) approval, the collective
 * sign-off complement to {@link ExpenseSignoffFlow}'s per-group 会签. A
 * high-value expense report needs **any 2 of 3** committee members (manager /
 * finance / legal) to approve; a single rejection still vetoes, and
 * `minApprovals` clamps to the approver count so a misconfiguration can never
 * deadlock. Where `per_group` requires one from EACH group, `quorum` counts a
 * flat tally across all approvers.
 *
 * The decision is written back onto the report exactly as in
 * {@link ExpenseSignoffFlow} (approve → `approved`, reject → `draft`), and for
 * the same reasons — see that flow's docblock for why this is an
 * `update_record` per branch and not an `approvalStatusField` mirror.
 */
export const CommitteeQuorumFlow = defineFlow({
  name: 'showcase_committee_quorum',
  label: 'High-Value Expense — Committee Quorum',
  description: 'Any 2-of-3 committee members approve a high-value expense report (#3266 quorum / M-of-N).',
  type: 'autolaunched',
  status: 'active',
  runAs: 'system',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On High-Value Submitted',
      config: {
        objectName: 'showcase_expense_report',
        triggerType: 'record-after-update',
        condition: 'status == "submitted" && previous.status != "submitted" && total_amount >= 5000',
      },
    },
    {
      id: 'committee',
      type: 'approval',
      label: 'Committee Sign-off (2 of 3)',
      config: {
        approvers: [
          { type: 'position', value: 'showcase_manager' },
          { type: 'position', value: 'showcase_finance' },
          { type: 'position', value: 'showcase_legal' },
        ],
        behavior: 'quorum',
        minApprovals: 2,
        lockRecord: true,
      },
    },
    {
      id: 'mark_approved',
      type: 'update_record',
      label: 'Mark Report Approved',
      config: {
        objectName: 'showcase_expense_report',
        filter: { id: { dialect: 'cel', source: 'record.id' } },
        fields: { status: 'approved' },
      },
    },
    {
      id: 'return_to_draft',
      type: 'update_record',
      label: 'Return Report to Draft',
      config: {
        objectName: 'showcase_expense_report',
        filter: { id: { dialect: 'cel', source: 'record.id' } },
        fields: { status: 'draft' },
      },
    },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'committee' },
    { id: 'e2', source: 'committee', target: 'mark_approved', label: 'approve' },
    { id: 'e3', source: 'committee', target: 'return_to_draft', label: 'reject' },
    { id: 'e4', source: 'mark_approved', target: 'approved' },
    { id: 'e5', source: 'return_to_draft', target: 'rejected' },
  ],
});

/**
 * Task Due Reminder (#1874) — a declarative `timeRelative` sweep, far more
 * robust than a `record_change` flow gated on `due_date == daysFromNow(n)`
 * (which fires only if the task happens to be edited on the exact threshold
 * day). A daily sweep launches this flow **once per matching task** at T-minus
 * 3 and 1 days before its `due_date`, with the task on the flow context. Swap
 * `offsetDays` for `withinDays: 7` to nudge everything due within a week
 * (negative = overdue lookback).
 *
 * ⚠️ WHETHER THIS SWEEP FIRES IS THE SAME DEPLOYMENT DECISION described on
 * {@link ScheduledDigestFlow} — the switch first, then the posture — and it is
 * worth stating separately because a sweep is the case where the consequence is
 * largest. For a `time_relative` flow the declaration is not only the run's
 * identity: it is the SWEEP QUERY's scope.
 *
 *  - Switch OFF (the default): no sweep, no query, nothing armed. Listed as
 *    *disabled by deployment policy*.
 *  - Switch ON under `single`: the sweep runs UNSCOPED and its runs carry no
 *    organization. That is the shape a one-organization install always had —
 *    there is no second organization for an unscoped read to reach.
 *  - Switch ON under a wall: `config.organization` or not armed (#16659). The
 *    declaration bounds the query and the run together.
 *
 * ⛔ A placeholder id must not be invented for the walled case — a value
 * matching no row is silently authoritative. Register this sweep at runtime
 * with an `organization` your install holds to see the walled shape work.
 */
export const TaskDueReminderFlow = defineFlow({
  name: 'showcase_task_due_reminder',
  label: 'Task Due Reminder',
  description: 'Daily sweep: remind the owner 3 and 1 days before an open task is due (#1874 time-relative).',
  type: 'schedule',
  status: 'active',
  runAs: 'system', // a sweep has no trigger user — elevate explicitly
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'Daily Sweep',
      config: {
        timeRelative: {
          object: 'showcase_task',
          dateField: 'due_date',
          offsetDays: [3, 1], // — or — withinDays: 7 (negative = overdue lookback)
          filter: { status: { $ne: 'done' } }, // optional, ANDed with the date window
        },
        // schedule defaults to daily 08:00 UTC; override with
        // schedule: { type: 'cron', expression: '0 8 * * *', timezone: 'UTC' }
      },
    },
    // "Your task is due" has nobody to address on a task with no assignee, so
    // that task's run ends here.
    { id: 'has_assignee', type: 'decision', label: 'Assigned to someone?' },
    {
      id: 'remind_owner',
      type: 'notify',
      label: 'Remind Owner',
      config: {
        topic: 'task.due_soon',
        // The contract's required audience — this node used to omit it, so
        // every sweep run FAILED here ("at least one recipient is required")
        // and the #1874 demo never delivered (surfaced by #4277's parse).
        recipients: [{ dialect: 'cel', source: 'record.assignee' }],
        channels: ['inbox'],
        severity: 'warning',
        title: 'Task due soon: {{ record.title }}',
        message: 'Your task "{{ record.title }}" is due on {{ record.due_date }}.',
        actionUrl: '/showcase_task',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'has_assignee' },
    { id: 'e1a', source: 'has_assignee', target: 'remind_owner', label: 'assigned', condition: '!isBlank(record.assignee)' },
    { id: 'e1b', source: 'has_assignee', target: 'end', label: 'unassigned', isDefault: true },
    { id: 'e2', source: 'remind_owner', target: 'end' },
  ],
});

/**
 * Urgent Task Alert — a single `record-after-write` flow that fires on BOTH
 * create and update (#3427), so "a task was created urgent OR just escalated to
 * urgent" is one flow, not two near-identical copies.
 *
 * `record-after-write` binds afterInsert + afterUpdate; exactly one fires per
 * mutation. The start condition uses the create/update discrimination the write
 * trigger enables: `previous == null` is the create leg (no prior row), so the
 * `||` also matches a brand-new urgent task; on the update leg it fires only when
 * priority actually crosses INTO 'urgent' (not on every later save while urgent).
 */
export const UrgentTaskAlertFlow = defineFlow({
  name: 'showcase_urgent_task_alert',
  label: 'Alert on Urgent Task (created or escalated)',
  description:
    'One record-after-write flow: notifies when a task is created as Urgent or its priority is raised to Urgent.',
  type: 'record_change',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On Task Created or Updated',
      config: {
        objectName: 'showcase_task',
        // create OR update in one flow (#3427)
        triggerType: 'record-after-write',
        // Fire on the transition into 'urgent': a freshly-created urgent task
        // (previous == null) OR an escalation (previous.priority != 'urgent').
        condition: "priority == 'urgent' && (previous == null || previous.priority != 'urgent')",
      },
    },
    {
      id: 'alert',
      type: 'notify',
      label: 'Notify Assignee',
      config: {
        topic: 'task.urgent',
        // Notify the assignee and whoever raised the priority (`current_user`,
        // the triggering user) so an as-yet-unassigned urgent task still pings
        // someone. Each entry is a CEL value envelope; one that evaluates to
        // `null` is dropped. A system write has no user, so an unassigned
        // urgent task written by one tells the organization's owners instead
        // of leaving the node with no recipient.
        recipients: [
          { dialect: 'cel', source: "!isBlank(record.assignee) ? record.assignee : current_user == null ? 'role:owner' : null" },
          { dialect: 'cel', source: 'current_user != null ? current_user.id : null' },
        ],
        channels: ['inbox'],
        severity: 'warning',
        title: 'Urgent task: {{ record.title }}',
        message: 'Task "{{ record.title }}" is now Urgent — it needs attention.',
        actionUrl: '/showcase_task',
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'alert' },
    { id: 'e2', source: 'alert', target: 'end' },
  ],
});

export const allFlows = [
  TaskCompletedFlow,
  UrgentTaskAlertFlow,
  ExpenseSignoffFlow,
  CommitteeQuorumFlow,
  TaskDueReminderFlow,
  ReassignWizardFlow,
  InquiryPurgeFlow,
  BudgetApprovalFlow,
  InvoiceDualSignoffFlow,
  OneTaskSignoffSubflow,
  ReleaseSignoffFlow,
  TaskCompletedSlackFlow,
  TaskAssignedNotifyFlow,
  ScheduledDigestFlow,
  TaskCompletedRestPingFlow,
  ShowcaseDeclarativeConnectorPingFlow,
  ShowcaseMcpConnectorEchoFlow,
  TaskFollowUpFlow,
  NotifyOwnerSubflow,
  TaskDoneNotifyOwnerFlow,
  ClosureSignoffSubflow,
  ProjectClosureFlow,
  BatchRemindersFlow,
  FanOutNotifyFlow,
  NestedFanOutRemindersFlow,
  ResilientSyncFlow,
  ProjectEscalationFlow,
  InboundTaskWebhookFlow,
  // #3447 P2 dogfood: expression approvers + decision outputs, end to end.
  DynamicApprovalFlow,
  // #3508 dogfood: one approval node per record-backed approver kind, so the
  // designer's Value control has a specimen for each. Obsolete on purpose
  // (loaded, never armed) — see the module docstring.
  ApproverBindingsFlow,
  // The recalc behind the two `api` actions, served by the declared
  // `showcase_recalc_estimates_api` endpoint (src/system/apis/).
  RecalcEstimatesFlow,
  RecalcTaskEstimateFlow,
  // Multi-currency: the rates-feed template (loaded, switched off).
  ExchangeRateSyncFlow,
];

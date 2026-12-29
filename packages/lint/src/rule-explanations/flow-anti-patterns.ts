// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Flow anti-patterns (`lint-flow-patterns.ts`) ─────────────────────────────

/** The minimal `catch` region, shared by the two containment entries; its `fix:` lines spell the same region. */
const FLOW_MINIMAL_CATCH =
  'A `catch` region cannot be empty: its `nodes` is `.min(1)`, so `catch: {}` and `catch: { nodes: [] }` are ' +
  'both refused by the parse. The shortest handler that works is one bare `assignment` node with no `config`, ' +
  '`catch: { nodes: [ { id: \'handled\', type: \'assignment\', label: \'Handled\' } ] }`; the region\'s `edges` ' +
  'may be omitted, and so may the `try_catch` node\'s `errorVariable`, which defaults to `$error`.';

/** Where the containment pattern is written out, shared by the two containment entries. */
const FLOW_CONTAINMENT_DOCS =
  'The pattern is written out in content/docs/automation/flows.mdx §"Per-iteration containment".';

export const FLOW_LOOP_BODY_UNCONTAINED_EXPLANATION: RuleExplanation = {
  rule: 'flow-loop-body-uncontained',
  covers: 'why a loop body needs its own `try_catch`',
  paragraphs: [
    'A node counts as one that can fail when its executor can end a run for a reason not knowable at ' +
      'authoring time (an absent row, a refused write, a 500, a connector outage, a child flow that died): ' +
      '`get_record`, `create_record`, `update_record`, `delete_record`, `http`, `notify`, ' +
      '`connector_action`, `script`, `subflow`, `map` and `approval`. A node type outside that list, a ' +
      'plugin\'s included, is not judged.',
    'Containment is judged by ancestry, not depth: a `try_catch` anywhere between the loop and the node ' +
      'contains it, a `parallel` branch is walked through, and a nested `loop` is judged on its own, so each ' +
      'node is reported once, against its innermost loop. A `try_catch` with no `catch` counts as containment ' +
      'here, because `flow-try-catch-without-catch` reports it and names the missing key. A `loop` with no ' +
      '`body` (the legacy flat-graph form) is not judged.',
    FLOW_MINIMAL_CATCH + ' Measured with that handler, a 5-item sweep whose 3rd item fails processes all 5 ' +
      'items and the run completes.',
    'A loop that is meant to stop at its first failure is a legitimate reading, so this is a warning and ' +
      'never fails a build. ' + FLOW_CONTAINMENT_DOCS,
  ],
};

export const FLOW_TRY_CATCH_WITHOUT_CATCH_EXPLANATION: RuleExplanation = {
  rule: 'flow-try-catch-without-catch',
  covers: 'why a `try_catch` with no `catch` contains nothing',
  paragraphs: [
    'Reported wherever the node sits, at any depth of the flow. A `catch` that is present but malformed is ' +
      'refused by the parse itself, with the schema\'s own message, so it is not reported here. Inside a ' +
      '`loop` body, `flow-loop-body-uncontained` counts any enclosing `try_catch` as containment, so a ' +
      'catch-less one is reported once, here, where the missing key can be named.',
    FLOW_MINIMAL_CATCH,
    'If failing loudly is the intent, a `try_catch` with only `try` (and optionally `retry`) is a legitimate ' +
      'retry-then-fail shape, so this is a warning and never fails a build. ' + FLOW_CONTAINMENT_DOCS,
  ],
};

export const FLOW_MULTI_WRITE_UNFILTERED_EXPLANATION: RuleExplanation = {
  rule: 'flow-multi-write-unfiltered',
  covers: 'when a bulk write is bounded by nothing',
  paragraphs: [
    'A filter carries no condition when the key is absent, when it is `{}`, or when the Filter Protocol\'s ' +
      'identity reduction (the one the SQL, MongoDB and memory drivers execute) resolves it to true, such as ' +
      '`{ $and: [] }`; a filter the reduction cannot resolve is not reported. Only `multi: true` itself ' +
      'declares bulk intent: a `multi: \'true\'` string is refused by the parse.',
    'The worked example is examples/app-showcase `showcase_inquiry_purge`, whose bulk delete is bounded by ' +
      'a predicate. If emptying or rewriting the whole object really is the intent, keep the node: ' +
      '`multi: true` is how a flow declares bulk intent, and the engine admits a whole-object write declared ' +
      'that way, so this is a warning, not a gate, and the run-time path stays open.',
    'Distinct from the run-time erased-condition guard, which REFUSES this node at run time when a condition ' +
      'you WROTE evaluated to nothing: that guard is keyed on "a written condition is gone" and deliberately ' +
      'not on "the filter is empty", which is the fact this rule judges at authoring time.',
  ],
};

export const FLOW_MULTI_UPDATE_MOVES_STORED_INPUT_EXPLANATION: RuleExplanation = {
  rule: 'flow-multi-update-moves-stored-input',
  covers: 'a multi update that moves a stored expression input',
  paragraphs: [
    'A stored computed field is any field but a `formula` that declares an `expression`: the engine computes it ' +
      'from the row each write stores. A predicate update (`multi: true`) is one statement that writes one patch ' +
      'to every matched row, and it is never split into single-row writes, so the computed value can be stored ' +
      'only when it is the same on every matched row. When the patch moves an input to values that compute ' +
      'differently on different rows, the whole update is refused with `VALIDATION_FAILED` and nothing is written.',
    'The shape that always works reads the rows, loops and updates each by id: a `get_record` with the same ' +
      'filter and a `limit` above 1 bound to an `outputVariable`, a `loop` over that list, and inside the loop ' +
      'an `update_record` with `filter: { id: item.id }` (the loop\'s `iteratorVariable`) and no `multi`. Each row ' +
      'is then computed from its own stored row. Wrap the loop body in a `try_catch` if one refused row should ' +
      'not end the sweep.',
    'An input is a field the `expression` reads as `record.FIELD`, or through a reference field, or through ' +
      'another stored field that reads it. Setting a stored field itself is not reported: its value is computed, ' +
      'never taken from the patch. This is a warning, not a gate: a patch that sets the inputs to values that ' +
      'compute the same result on every matched row is stored when that result also keeps the limits the computed ' +
      'field declares itself (`required`, `min`, `max`, a length), and which case a run meets depends on its rows.',
    'A filter that pins `id` by equality (`id: V` or `id: { $eq: V }`, at the top level or in an `$and` member) ' +
      'matches at most one row, so it is not reported: that is the compare-and-set form, one row written only ' +
      'while it still holds the values the filter reads. An `id` under `$or` or `$not`, or an `$in`, is still judged.',
  ],
};

export const FLOW_DECISION_INCLUSIVE_OVERLAP_EXPLANATION: RuleExplanation = {
  rule: 'flow-decision-inclusive-overlap',
  covers: 'when an inclusive decision runs more than one branch',
  paragraphs: [
    'An edge-branched decision is exclusive by default: with `mode` omitted, the first out-edge whose ' +
      'condition holds, in declaration order, wins, and an `isDefault: true` edge runs only when none did. ' +
      'Keep `mode: \'inclusive\'` only where running every matching branch is the intent. The rule cannot ' +
      'prove the conditions disjoint over CEL, so it is a warning and never fails a build.',
    'Counted over conditioned out-edges only: a `fault` edge is error routing, and an `isDefault` edge opens ' +
      'only when nothing else did, so one conditioned edge beside a default is not reported (there the two ' +
      'modes cannot differ).',
    // Named as the bare command, the way descriptive prose names it: a quoted
    // `--from N` marker is judged as a prescription by the spec class pin
    // `shared/retired-key-migrate-sentence.test.ts`, and this is not one.
    'A flow authored against protocol major 17 and converted by `os migrate meta` carries ' +
      '`mode: \'inclusive\'` wherever two or more conditioned out-edges left a decision (the ' +
      '`flow-decision-mode-inclusive-explicit` conversion writes it so the run does not change ' +
      'silently): delete it where the branches partition.',
  ],
};

export const FLOW_APPROVAL_REVISE_TARGET_NOT_SERVICE_OWNED_EXPLANATION: RuleExplanation = {
  rule: 'flow-approval-revise-target-not-service-owned',
  covers: 'why the revise window is an `approval_revise` node',
  paragraphs: [
    'The revise window is ended by `POST /api/v1/approvals/requests/:id/resubmit`, not by a signal, so a ' +
      '`waitEventConfig` on it has nothing to wait for: drop it when retyping the node.',
    'ADR-0044 D3 originally said `wait` here; its 2026-07-28 amendment reversed that, because a `wait` is ' +
      'resumable by anyone with the run id, while the run-resume route continues a pause on a service-owned ' +
      'node type only through the service that owns it. `sendBack` refuses any other target before it ' +
      'changes anything, which is why this fails the build.',
    'The whole loop: the `revise` edge reaches the `approval_revise` node, whose resubmit edge returns to ' +
      'the approval marked `type: \'back\'`, and `maxRevisions` bounds it. examples/app-showcase ' +
      '`showcase_budget_approval` is the reference shape.',
  ],
};

export const FLOW_TIME_RELATIVE_ANTIPATTERN_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-antipattern',
  covers: 'why a date equality on a record trigger misfires',
  paragraphs: [
    'Reported on a `record-*` trigger whose start condition puts a time function (`daysFromNow`, `daysAgo`, ' +
      '`today`, `now`, `date`, `datetime`) beside `==` or `!=`, on either side. Range comparisons (`>=`, ' +
      '`<=`) are not reported: they are the building block of the correct shape. A `schedule` trigger is not ' +
      'judged.',
    'The robust shape is a daily sweep. Declared, it is a `schedule` flow whose start node carries a ' +
      '`config.timeRelative` descriptor (the object, the date field, and `withinDays` or `offsetDays`): it is ' +
      'swept daily and runs once per record whose date falls in the window. Hand-written, it is a daily ' +
      '`schedule` flow whose `get_record` filters the date field with a range (`$gte` / `$lt`), never an ' +
      'equality (`os explain flow-date-equality-filter`).',
    'Either way the run has no trigger user, so a sweep that reads or writes records declares ' +
      '`runAs: \'system\'` (`os explain flow-runas-unscoped`).',
  ],
};

export const FLOW_DATE_EQUALITY_FILTER_EXPLANATION: RuleExplanation = {
  rule: 'flow-date-equality-filter',
  covers: 'why a date filter needs a window, not an equality',
  paragraphs: [
    'Reported for a field bound directly to a time-function value (an implicit equality), or through `$eq` ' +
      'or `$in`, inside `$and` / `$or` too. Range operators (`$gte`, `$gt`, `$lte`, `$lt`) and `$ne` are the ' +
      'correct shape and are never reported.',
    'A one-day window, `{ $gte: daysFromNow(N), $lt: daysFromNow(N+1) }`, matches the whole day, and ' +
      'abutting windows tile the timeline, so with several tiers wrapped in `$or` each row matches exactly ' +
      'once.',
    'A T-minus rule can declare the sweep instead: a `schedule` flow whose start node carries a ' +
      '`config.timeRelative` descriptor with `offsetDays` runs once per record on each offset day.',
  ],
};

export const FLOW_RUNAS_UNSCOPED_EXPLANATION: RuleExplanation = {
  rule: 'flow-runas-unscoped',
  covers: 'why a flow with no trigger user runs as `system`',
  paragraphs: [
    '`runAs` is enforced (ADR-0049, ADR-0073 D5): `\'user\'`, the default when none is declared, scopes each ' +
      'data operation to the triggering user\'s grants, and with no trigger user the runtime refuses the ' +
      'operation rather than run it unscoped. A schedule, time-relative or api trigger provably resolves no ' +
      'user, so a flow with a data node anywhere in it, a `loop` body included, can never complete; that is ' +
      'why this fails the build. A flow with no data node is not reported.',
    '`runAs: \'system\'` makes the elevation explicit: the run reads and writes every record. Except behind an ' +
      'anonymous door: publish refuses `system` on a flow that an `authRequired: false` endpoint of type ' +
      '`flow` triggers (ADR-0138 D2b); serve that caller through an authenticated endpoint, the flow\'s ' +
      'signed inbound hook, or a public form.',
    'A record-change flow fired by a write that carried no user meets the same refusal, but whether a write ' +
      'carries a user is not knowable at authoring time, so that case is refused at run time only.',
  ],
};

export const FLOW_DECISION_MODE_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'flow-decision-mode-invalid',
  covers: 'which `mode` a decision takes',
  paragraphs: [
    'With `mode` omitted, an edge-branched decision is exclusive: the first out-edge whose condition holds, ' +
      'in declaration order, wins. `mode: \'inclusive\'` takes every out-edge whose condition holds. A ' +
      '`conditions` list is first-match on its own and takes no `mode`, so a legal `mode` beside a non-empty ' +
      '`conditions` list is refused as well: it would be accepted and never read.',
    'The finding is the spec\'s own `DecisionConfigSchema` issue, and `registerFlow` refuses this flow with ' +
      'the same sentence, so it can never arm; that is why this fails the build. Fix the node in the flow ' +
      'definition.',
  ],
};

export const FLOW_DECISION_UNCONDITIONAL_BRANCH_EXPLANATION: RuleExplanation = {
  rule: 'flow-decision-unconditional-branch',
  covers: 'how a decision gates its out-edges',
  paragraphs: [
    'An out-edge is gated by a `condition`, by `isDefault: true` (taken only when no sibling condition ' +
      'matched, the BPMN default flow), or by a `label` the decision selects through a matching ' +
      '`config.conditions[].label`. Declare the branching one way and one way only.',
    'If the unconditional fan-out is what you meant, drop `type: \'decision\'` and use the node it already ' +
      'behaves as. Both shapes stay warnings: one guarded and one unconditional out-edge is a legal "maybe ' +
      'notify, always continue" fan-out, and an all-unconditional decision is that same fan-out under a ' +
      'mis-chosen node type.',
    'Not reported here: a decision routing by `config.conditions[]` labels alone has declared its branching ' +
      'on the node, and a declared label no out-edge carries is `flow-branch-label-unmatched`. A `fault` edge ' +
      'is error routing and never counts as a branch.',
  ],
};

export const FLOW_ERROR_LABEL_NOT_FAULT_EXPLANATION: RuleExplanation = {
  rule: 'flow-error-label-not-fault',
  covers: 'which failures a `fault` edge routes',
  paragraphs: [
    'Only runtime failures route through a `fault` edge. A guard refusal (a filter token that resolved to ' +
      'nothing, a missing required config key, an unscoped run) stays fatal by design and must be fixed in ' +
      'the metadata, not handled.',
    'The labels read as an error path are `error`, `fault`, `failure`, `failed`, `catch`, `on_error`, ' +
      '`onerror` and `on error`, compared trimmed and case-insensitively. Not reported: an edge that is ' +
      'already `type: \'fault\'`, an edge with a `condition`, and an edge out of a `decision`, `approval`, ' +
      '`screen` or `try_catch` node, which picks its out-edge by label, so the label is load-bearing there.',
  ],
};

export const FLOW_BRANCH_LABEL_UNMATCHED_EXPLANATION: RuleExplanation = {
  rule: 'flow-branch-label-unmatched',
  covers: 'how a decision label selects its out-edge',
  paragraphs: [
    'Labels are compared trimmed and case-insensitively. Use one mechanism per decision, never both: ' +
      '`config.conditions[]` with an out-edge whose `label` matches each declared branch, or branching on the ' +
      'out-edges themselves (a `condition` per branch plus `isDefault: true` on the fallback).',
    'No reading of this metadata routes what it says, on any run, and the run completes green having taken ' +
      'the wrong path, so this fails the build. A stored flow authored before the rule still reaches run ' +
      'time, where the engine warns when it meets the shape.',
  ],
};

export const FLOW_APPROVAL_RESTORE_CANNOT_ACT_EXPLANATION: RuleExplanation = {
  rule: 'flow-approval-restore-cannot-act',
  covers: 'where `restorePriorValues: true` can act',
  paragraphs: [
    'An approval request holds the values its record had before the save that started the approval, and the ' +
      'restore puts those back when the request is rejected, recalled or abandoned. Only an update of the record ' +
      'has such values: a create, a delete, a schedule, an API call, a screen or a manual start hands the ' +
      'approval none, so the request records that it holds none and the restore puts nothing back.',
    'Reported only where the node WRITES `restorePriorValues: true`. The key is on wherever it is not written, ' +
      'and a node that leaves it out is not reported: every create-started approval would otherwise carry a ' +
      'finding its author can do nothing about. A start is a record update when its `triggerType` binds an ' +
      'update (`record-after-update`, `record-before-update`, or `record-after-write` and `record-before-write`, ' +
      'which bind a create and an update).',
    'One reading this finding cannot see: a flow run as a `subflow` of an update-started flow inherits that ' +
      'run\'s values from before the save, so an approval in it can restore. Where the flow is only ever run ' +
      'that way, the written key does act, and the finding can be read as a note. It never fails a build.',
  ],
};

export const FLOW_APPROVAL_RESTORE_REJECT_REAPPROVES_EXPLANATION: RuleExplanation = {
  rule: 'flow-approval-restore-reject-reapproves',
  covers: 'why a restoring reject should not lead to an approval',
  paragraphs: [
    'With the restore on, a reject puts the record back to its values before the save that started the ' +
      'approval, before the `reject` edge runs. An approval node further down that edge, or the same node ' +
      'reached again, then opens a request on the values the reject has just put back: the approver is asked ' +
      'to approve what the record held before anyone proposed a change.',
    'Two ways out. To let the submitter rework the proposal and submit it again, send the record back ' +
      'through a `revise` edge into an `approval_revise` node, whose resubmit edge returns to the approval ' +
      'marked `type: \'back\'` (ADR-0044): a send-back restores nothing. Or, where the rejected values should ' +
      'stay on the record for the next approval to judge, write `restorePriorValues: false` on that node.',
    'Judged on every approval node whose restore is on, written `true` or left out, in a flow whose start is ' +
      'a record update; a node that writes `false` is not reported, and neither is a flow with another start ' +
      '(`flow-approval-restore-cannot-act` covers a written `true` there). The edge is followed through every ' +
      'node it reaches in its own graph, back edges included. A warning: it never fails a build.',
  ],
};

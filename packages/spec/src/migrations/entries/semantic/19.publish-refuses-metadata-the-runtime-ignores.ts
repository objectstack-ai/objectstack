// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of five author-time rules (#34776) that refuse, at
// publish and in `os validate` / `build`, metadata the schema still accepts but
// the runtime ignores or turns against its author. Notice only: no key is
// removed and no D2 conversion exists, because each fix is a choice only the
// author can make (which state a record starts in, how long a call may wait).
export const entry: SemanticMigration = {
  id: 'publish-refuses-metadata-the-runtime-ignores',
  surface:
    'Five author-time rules, run by the runtime publish gate and by `os validate` / `lint` / `compile` / `build`: '
    + 'a flow node whose `type` no executor in the deployment runs (`flow-node-type-no-executor`, judged at publish '
    + 'against the automation engine\'s sealed node-type vocabulary); an `approval` node whose decision out-edges are '
    + 'not labelled `approve` and `reject` (`flow-approval-decision-unrouted`); an `http` node with no `timeoutMs` '
    + '(`flow-http-timeout-missing`, a warning); an active `state_machine` validation that runs on insert (its `events` '
    + 'include `insert`, the default) with no or an empty `initialStates` (`state-machine-no-initial-states`); a standalone action that declares `locations` but no `objectName` '
    + '(`action-no-object-binding`)',
  replacement:
    'Give the node a type the deployment runs (or install the plugin that contributes it); label the approval node\'s '
    + 'two decision edges `approve` and `reject`; set a positive `config.timeoutMs` (or node-level `timeoutMs`) on the '
    + 'http node; list the states a record may be created in under `initialStates`; set the action\'s `objectName`, or write `locations: []` '
    + 'for an action that is headless (REST / MCP / AI only)',
  reason:
    'Each declaration parses and publishes, then does nothing or works against its author at run time: a node no '
    + 'executor runs fails every run with NO_EXECUTOR; an approval decision goes on along the out-edge that '
    + 'carries its label, so it is refused where the out-edges carry other labels, and where they carry none an '
    + 'approval and a rejection both take every out-edge, and a step with `onEmptyApprovers: \'auto_approve\'` and no '
    + 'approver makes no request and goes on as approved, so with no `approve` edge it takes every out-edge, the '
    + 'rejecting one too; an http call with no timeout waits as long as the '
    + 'connection stays open; a state machine without `initialStates` lets a record be created already in its last '
    + 'state; an action bound to no object never renders. Stored items are not rewritten or refused at boot. The next '
    + 'publish or write of an item that carries one of the four errors is refused with the fix named, and the http timeout is reported as a warning, '
    + 'which makes `os validate --strict` exit 1 as any warning does.',
  acceptanceCriteria:
    'os validate reports none of the four errors (`flow-node-type-no-executor` is judged only at publish, against the '
    + 'deployment\'s sealed vocabulary) and no `flow-http-timeout-missing` warning; a publish of every flow, object and '
    + 'action the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows', 'objects', 'objectExtensions', 'actions'] },
};

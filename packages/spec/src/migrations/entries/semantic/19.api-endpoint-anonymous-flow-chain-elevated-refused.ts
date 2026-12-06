// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0138 D2b, the call chain (the maintainer's ruling): an anonymous flow
// endpoint cannot reach a `runAs: 'system'` flow through `subflow` or `map`
// steps at any depth either, and a step on such a chain that publish cannot
// resolve is refused rather than assumed safe. The refusal narrows the accept
// set and no conversion can choose a posture for the author, so it registers
// this semantic entry beside protocol 18's `api-endpoint-anonymous-elevated-flow-refused`.
export const entry: SemanticMigration = {
  id: 'api-endpoint-anonymous-flow-chain-elevated-refused',
  surface:
    'A CHAIN of declarations: an `apis[]` endpoint with `authRequired: false` and `type: \'flow\'`, the flow '
    + 'its `target` names, and every flow that flow reaches through the `config.flowName` of a `subflow` or `map` '
    + 'step, at any depth and inside any structured region (a `loop` body, a `parallel` branch, a `try_catch` '
    + 'region). Refused when a flow on the chain declares `runAs: \'system\'`, and when a step on the chain names '
    + 'a flow the publish cannot read. Every item on the chain can be the last one edited, so each door refuses '
    + 'the item it publishes: the stack parse (`defineStack`, `os validate`, `os build`, the artifact load) at '
    + '`apis[i].authRequired`; a package publish through the metadata layer at the package\'s endpoint, or at '
    + 'each package flow on the chain of an anonymous endpoint outside it; and a flow published through the '
    + 'metadata API (`PUT /meta/flow/:name` in publish mode, a draft\'s publish, a package\'s publish-drafts), '
    + 'refused `422 INVALID_METADATA` with the issue at `runAs` when the flow is the elevated end and at `nodes` '
    + 'when it is a link. The endpoint\'s own `target` naming no readable flow is unchanged.',
  replacement:
    'Require authentication on the endpoint (`authRequired: true`, the default) for a caller that can hold a '
    + 'credential; or remove `runAs: \'system\'` from the reachable flow when its data steps can run as the '
    + 'calling user; or move the elevated work behind an authenticated entry: the flow\'s signed inbound hook '
    + '(ADR-0041) for a partner webhook, a public form for anonymous intake. For an unresolved step, declare or '
    + 'publish the called flow first, or point `config.flowName` at a flow the deployment holds.',
  reason:
    'A flow started by a `subflow` or `map` step runs under its own `runAs`, not its caller\'s. The rule that no '
    + 'anonymous endpoint may start a system-elevated flow (ADR-0138 D2b) therefore covers every flow the '
    + 'endpoint\'s target reaches through such steps, and a step whose target publish cannot read is refused, '
    + 'because what it reaches cannot be shown. ⛔ NOT convertible: whether the endpoint needs a credential, '
    + 'whether the reached flow needs elevation, and which entry serves the caller are judgments about the caller '
    + 'and the flow\'s data steps; a transform would choose a posture for the author, which the record forbids.',
  acceptanceCriteria:
    'No `apis[]` endpoint with `authRequired: false` and `type: \'flow\'` reaches, through its target\'s '
    + '`subflow` / `map` steps at any depth, a flow that declares `runAs: \'system\'` or a step naming a flow the '
    + 'deployment does not hold. `os validate` passes the stack, a package publish reports no validation error '
    + 'for the chain, and publishing each flow of a formerly refused chain through the metadata API answers 2xx. '
    + '⚠️ A stored flow already on such a chain keeps its bytes until its next publish, which is refused; list such '
    + 'chains and change the endpoint or the flows before that publish.',
  relevantWhen: { kind: 'stack-declares', keys: ['apis', 'flows'] },
};

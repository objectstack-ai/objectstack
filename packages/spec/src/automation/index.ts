// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.


export * from './flow.zod';
// [#23543 F5-http] The reserved retired callout names — the engine's
// registration refusal reads the same table the flow parse refuses with.
export { FLOW_RESERVED_NODE_TYPES, reservedFlowNodeTypeRefusal } from './flow-reserved-node-types';
export * from './region-slots';
// [ADR-0051 §3.4] The node types a business-altitude flow drawing folds away,
// read by the docs viewer and by the i18n walk that demands the drawn labels;
// and which out-edges of a decision that viewer lists as its branches.
export {
  FLOW_TECHNICAL_NODE_TYPES,
  isFlowTechnicalNodeType,
  FLOW_DECISION_DEFAULT_BRANCH_LABEL,
  flowDecisionEdgeBranch,
  type FlowDecisionEdgeBranch,
} from './flow-altitude';
export * from './control-flow.zod';
export * from './io-node-config.zod';
export * from './builtin-node-config.zod';
export * from './schemaless-node-config.zod';
export type { FlowScriptContext } from './flow-script-context';
export * from './flow-function.zod';
export { flowForm } from './flow.metadata-form';
export * from './execution.zod';
export * from './webhook.zod';
export * from './approval.zod';
export * from './approval-reassign.zod';
// [ADR-0142 D5] Declared routing of an inserted row to a queue or a user.
export * from './assignment-rule.zod';
// `etl.zod.ts` (L2 "ETL Pipeline": ETLPipeline, ETLPipelineRun, their
// source/destination/transformation vocabulary, the ETLEndpointType /
// ETLTransformationType / ETLSyncMode / ETLRunStatus enums and the `ETL`
// factory) was removed here (#6414, ADR-0049 enforce-or-remove, protocol 17).
// The reading is the one #4738 used to retire L1 one layer up, re-measured on
// L2 and identical: narrative-only. No engine ever parsed, scheduled or ran an
// ETLPipeline; the schema had zero importers across objectstack, objectui and
// cloud outside spec's own tests, no `liveness/` ledger row (the neighbouring
// `mapping.json` exists precisely because import mapping's `transform` IS
// executed row by row), and no def reachable from a metadata-type root.
// Layer-by-layer, that leaves ONE surviving sync layer rather than a gap:
// connector-attached sync is `ConnectorSchema.syncConfig`
// (integration/connector.zod.ts), the live parse path. Per-field value
// transformation at import is `shared/mapping.zod.ts`. Multi-source, multi-stage
// movement has no protocol surface at all now — deliberately, because it had no
// executor: it returns through the ENFORCE route, engine first, vocabulary
// second. `packages/spec/docs/SYNC_ARCHITECTURE.md` was rewritten in the same
// change; a doc that still recommended L2 as L1's destination would have made
// the retirement self-contradictory.
// `trigger-registry.zod` was removed here (#4499). Despite the filename it
// contained no trigger registry — all 630 lines were a third declaration of
// the connector vocabulary (ConnectorSchema, Authentication*, Operation*,
// ConnectorInstance…), self-contained and read by nothing: the automation
// engine registers connectors against `integration/connector.zod.ts`
// (ADR-0097), and the stack `connectors:` collection parses
// DeclarativeConnectorEntrySchema. One capability, one contract
// (Prime Directive #12); the #4480 template cluster fell the same way.
export * from './time-relative-trigger.zod';
export * from './flow-trigger-kind';
// An `api` flow's hook secret named by reference — the deployment fills it.
export * from './api-trigger-secret-ref.zod';
export * from './flow-start-config-refusals';
// A third-party sender's signature scheme on an `api` hook, keyed by `secretRef`.
export * from './api-trigger-signature.zod';
// The acting-organization declaration a time-triggered flow carries, and the
// one refusal sentence the schedule trigger and the time-relative sweep both
// say it with (commit ecdfc9411). ⛔ `FlowSchema` does NOT emit that sentence: the key is
// enforced at BIND, not at parse, because the start node's `config` is an open
// record and a parse-time requirement would make every package-shipped
// scheduled flow unparseable. Named beside `flow-trigger-kind` because the two
// kinds that owe an organization are exactly the two that flow-trigger-kind
// resolves to a clock rather than to a session.
export * from './schedule-organization.zod';
// `sync.zod.ts` (L1 "Simple Sync": DataSyncConfig, its ConflictResolution enum
// and the Sync factory) was removed here (#4738, ledger #4535 C13+C15). The L1
// layer was narrative-only — zero importers across objectstack / cloud /
// objectui, no engine ever parsed or executed a DataSyncConfig, and the def was
// unreachable from the metadata-type roots (#4650 gate). Connector-attached
// sync config (`ConnectorSchema.syncConfig`) was retired the same way under
// ADR-0049; a sync is defined on its target `mapping` (`connectorSource`, with
// a `job` for the cadence). ⚠️ This note used to send readers on to `etl.zod.ts`
// for multi-step transformation; L2 was retired for the same narrative-only
// reason at #6414, so that pointer is gone rather than re-aimed — there is no
// third layer to forward to. The bare
// `ConflictResolution` name went to `@objectstack/spec/ui` (offline sync) at
// #4738 — and left the package entirely at #4988, which retired
// `ui/offline.zod.ts` under ADR-0049. The connector's
// `ConnectorConflictResolution` left with `syncConfig`; no domain may re-adopt
// the bare name (pinned in `sync-retirement.test.ts`).
// `./state-machine.zod` REMOVED (#21320, ADR-0049): the XState-style
// `StateMachineSchema` family (`StateNodeSchema`, `TransitionSchema`,
// `ActionRefSchema`, `GuardRefSchema` and their types) left with its last
// authorable door, the tombstoned `agent.lifecycle`. ADR-0020 had already
// retired it as a record-lifecycle declaration — a record's legal transitions
// are the `state_machine` validation rule (`data/validation.zod.ts`), and
// orchestration is Flow (ADR-0019).
export * from './node-executor.zod';
export * from './flow-node-expression-paths';
export * from './flow-node-config-refusals';
// [#19939] The `{…}` template dialect retired from flow value slots — the one
// judge `FlowValueSlotSchema`, `registerFlow`, `objectstack validate` and the
// executors share.
export * from './flow-value-slot-template';
// [#22110] ADR-0032 §3's `{{ }}` delimiter in the flow TEXT slots — the one
// judge of the single-brace `{…}` tokens they still carry, shared by the three
// node contracts, `registerFlow` and `objectstack validate`.
export * from './flow-text-slot-template';
// The one key a screen field's option is addressed by as text — read by the
// option-collision parse refusal, `translateFlow`, the reference lint and the
// i18n extractor alike.
export * from './flow-screen-option-key';
// The closed set of types a screen field renders: the parse, the `screen`
// descriptor's designer form and the Studio's Type column read this one list.
export * from './screen-field-types';
// [#38876] The fan-out / sequential pause readings, over a type list or a node
// predicate: the flow parse judges the always-pausing types, and the engine's
// arming gate the same traversal with a `subflow` / `map` whose child suspends.
export * from './flow-concurrent-pause';
export * from './at-rest-tolerance';
// [#35928] The record-change trigger's token grammar — the one reading of a
// `triggerType` the trigger binds by and the record-update preview asks.
export * from './record-change-trigger-events';
export * from './bpmn-interop.zod';
export * from './bpmn-mapping';

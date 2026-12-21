// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

export { RecordChangeTriggerPlugin } from './plugin.js';
export {
    RecordChangeTrigger,
    triggerTypeToHookEvent,
    triggerTypeToHookEvents,
} from './record-change-trigger.js';
export type {
    FlowTrigger,
    FlowTriggerBinding,
    RecordChangeDataEngine,
    TriggerLogger,
} from './record-change-trigger.js';
// [ADR-0165 D1–D3] The agent record trigger, the reader of an agent's `trigger`.
export {
    AgentRecordTrigger,
    agentTriggerBindingOf,
    agentTriggerBindingFields,
    agentTriggerConditionSource,
    agentTriggerHookEvents,
    changedBeyondWriteBack,
} from './agent-record-trigger.js';
export type {
    AgentConditionEvaluator,
    AgentConditionRoots,
    AgentRecordTriggerOptions,
    AgentTriggerBinding,
    AgentTriggerDataEngine,
    AgentTriggerOn,
} from './agent-record-trigger.js';

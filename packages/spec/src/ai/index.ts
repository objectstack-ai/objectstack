// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AI Protocol Exports
 *
 * Platform AI primitives. Scope is deliberately narrow — these are
 * the schemas the runtime directly consumes. Application-level
 * concerns (DevOps agents, predictive pipelines, AIOps, orchestration
 * plans, NLQ services, RAG pipeline DSLs, budget enforcement, etc.)
 * were removed in v1 because they can be built on top of these
 * primitives and do not need a platform-blessed shape.
 *
 * Primitives:
 * - Agent           — persona + skill/tool bindings
 * - Skill           — capability bundle with context-driven activation
 * - Tool            — Zod-typed callable surface
 * - Conversation    — message persistence + short/long-term memory
 * - Model Registry  — multi-provider LLM configuration
 * - Knowledge source — the `knowledge_source` kind the knowledge service indexes from (ADR-0161 K4)
 * - Usage           — token accounting + per-call cost
 * - MCP             — references and bindings to external MCP servers
 * - App skill text — the cap on one app's `ask` skill text and the one measure of it (cloud ADR-0118 D5)
 * - AI face name    — the derived flat name an item is listed under (ADR-0150 D6)
 * - Dataset tools   — `list_datasets` / `query_dataset` inputs and outputs (ADR-0149 D2)
 * - Context pack    — the `ai_context` kind and the `get_record_context` tool's input and output (ADR-0160)
 * - Record citation — the citation shape an answer carries, and the body anchor it names (ADR-0160 D9)
 * - Object-query source — the `source` block the Ask data tools answer beside their result
 * - Ask question    — the envelope a question tool's result carries, from which the console draws a question card
 * - Draft review    — the `data-draft-review` part listing the drafts an ask turn saved, drawn as a review card
 * - Turn end        — the `data-turn-end` part saying why an ask turn ended and whether it may be resumed
 * - Conversation window — the `data-conversation-window` part naming the first message the assistant sees directly
 * - Round narration — the mark on streamed text whose round went on to call tools, so the chat takes it back
 */

export * from './agent.zod';
export { agentForm } from './agent.metadata-form';
export * from './tool.zod';
export { toolForm } from './tool.metadata-form';
export * from './skill.zod';
export { skillForm } from './skill.metadata-form';
export { aiContextForm } from './ai-context.metadata-form';
export { knowledgeSourceForm } from './knowledge-source.metadata-form';
export * from './conversation.zod';
export * from './model-registry.zod';
export * from './usage.zod';
export * from './mcp.zod';
export * from './face-name';
export * from './package-skill-text';
export * from './dataset-tools.zod';
export * from './ai-context.zod';
export * from './record-context-tools.zod';
export * from './record-citation.zod';
export * from './record-body-anchor';
export * from './object-query-source.zod';
export * from './knowledge-source.zod';
export * from './knowledge-document.zod';
export * from './solution-blueprint.zod';
export * from './ask-question.zod';
export * from './draft-review.zod';
export * from './turn-end.zod';
export * from './conversation-window.zod';
export * from './round-narration';
export * from './action-tool-name';

// [#12414] entry-nameability: these factories' return types expand to mention
// `/data`'s `FilterCondition` — public on its own subpath but not nameable
// from `/ai`. Same invariant (maintainer ruling recorded in commit ece4dad31),
// same repair: re-export from the declaring module. The second name this
// carried, `/automation`'s `StateNodeConfig`, left the package with the
// `StateMachineSchema` family (#21320): `defineAgent`'s return type mentioned
// it only through the tombstoned `agent.lifecycle`.
export type { FilterCondition } from '../data/filter.zod';

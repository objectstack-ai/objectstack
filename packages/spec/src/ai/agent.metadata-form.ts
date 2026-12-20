// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';
import { AGENT_WRITE_BACK_FIELD_TYPES } from './agent.zod';

/**
 * Agent Metadata Form
 * 
 * Form layout for creating/editing AI agent metadata definitions.
 */
export const agentForm = defineMetadataForm({
  schemaId: 'agent',
  type: 'simple',
  sections: [
    {
      name: 'identity',
      label: 'Identity',
      description: 'How users see and reference this agent.',
      columns: 2,
      fields: [
        { field: 'name', required: true, colSpan: 1, helpText: 'Unique identifier (snake_case)' },
        { field: 'label', required: true, colSpan: 1, helpText: 'Display name (e.g., "Sales Assistant")' },
        // `required: false`: the key carries a default (`AGENT_DEFAULT_ROLE`),
        // so the served JSON Schema lists it as required, and the row would
        // draw a required star beside help text that says it is optional.
        { field: 'role', required: false, colSpan: 2, helpText: 'Agent persona shown in the agent picker (e.g., "Customer Support Specialist"). Optional; defaults to "A helpful assistant."' },
        { field: 'description', widget: 'textarea', colSpan: 2, helpText: 'What this agent does, for the administrators who choose, review or switch it off' },
        { field: 'avatar', colSpan: 1, helpText: 'Avatar image URL' },
        { field: 'active', colSpan: 1, helpText: 'Enable/disable this agent' },
        // `surface` is no longer offered (cloud#5023 slice 1): the key stays
        // declared and defaults to 'ask'.
      ],
    },
    {
      name: 'ai_configuration',
      label: 'AI Configuration',
      description: 'Model selection, instructions, planning, and memory.',
      fields: [
        // The placeholder is an example, never a value: a new agent's create
        // form starts with this row empty (Studio leaves the create seed's
        // stand-in text out of the draft), so the author writes the prompt.
        {
          field: 'instructions',
          required: true,
          widget: 'textarea',
          placeholder: 'For example: You triage new support tickets. Read each ticket, set its priority and write a short summary for the person who picks it up.',
          helpText: 'System prompt — tell the agent how to behave and what it can do',
        },
        { field: 'model', type: 'composite', helpText: 'AI model configuration (model name, temperature, etc.)' },
        { field: 'planning', type: 'composite', helpText: 'Autonomous reasoning configuration: a runaway fuse counted in model calls, each one model call plus its tool batch, after which the agent stops (1–1000, default 10).' },
        { field: 'memory', type: 'composite', helpText: 'Long-term memory: distilled notes kept per user, recalled before each conversation and written by a reflection every reflectionInterval delivered interactions. When long-term memory is enabled, maxEntries and reflectionInterval are required. Enforced by the cloud AI runtime.' },
        // `lifecycle` input removed with the key (#21320): the conversation state
        // machine was parsed and never read — a form for it was false compliance.
        { field: 'structuredOutput', type: 'composite', helpText: "Output contract for the agent's final answer: JSON format, the JSON Schema it is checked against, retries, fallback format and transform steps. Enforced by the cloud AI runtime." },
      ],
    },
    {
      name: 'capabilities',
      label: 'Capabilities',
      description: 'Skills and knowledge sources the agent can use.',
      fields: [
        { field: 'skills', widget: 'ref-multi:skill', helpText: 'Skills this agent uses. Only skills its app can use are offered; a skill flagged with a reason would fail its runs. Tools come from the attached skills; grounding is described in the instructions.' },
        { field: 'webSearch', helpText: "Let a run search the web through the model provider's own search tool. Off by default. The model writes the search queries from what the run reads, the record and whatever its skills read, and the provider runs them as web searches, so that text leaves the model call. Search results are text from the public web: they enter the run and can change the reply. Not in effect yet: until the hosted runtime that reads this setting ships, a run neither searches nor is refused. Once it ships, a run is refused when this environment's AI settings or the model's provider do not allow web search." },
        // `knowledge` input removed with the block (#3896 close-out): the RAG
        // path never read the agent record — a form for it was false compliance.
      ],
    },
    {
      name: 'write_back',
      label: 'Write-back',
      description: "Where a run writes its answer on the record it ran against.",
      fields: [
        // The rows are declared, not left to the composite's schema walk:
        // the `field` picker's `dependsOn` is what binds Studio's field
        // catalog to `writeBack.object` (the knowledge source's
        // `source.object` precedent, `formBoundObject.ts`). Bare, the picker
        // had no object and offered nothing. `acceptedFieldTypes` makes it
        // offer only the fields a run can write into (#41517, #41697);
        // publish still refuses a type outside AGENT_WRITE_BACK_FIELD_TYPES
        // with the reason, whatever wrote the value.
        {
          field: 'writeBack',
          type: 'composite',
          helpText: "The object and the text, textarea or markdown field a run's answer is written into. Publish refuses an object or field that does not exist, and a field of any other type.",
          fields: [
            { field: 'object', label: 'Object', widget: 'ref:object', helpText: 'The object whose records a run writes its answer to.' },
            { field: 'field', label: 'Field', widget: 'field-ref', dependsOn: 'object', acceptedFieldTypes: [...AGENT_WRITE_BACK_FIELD_TYPES], helpText: 'The field of that object the answer is written into: a text, textarea or markdown field. Choose the object first; the list offers its fields.' },
          ],
        },
      ],
    },
    {
      // [ADR-0165 D1] The background trigger. Offered after the write-back
      // section because it watches the write-back object and is refused
      // without one.
      name: 'trigger',
      label: 'Background trigger',
      description: 'Run the agent by itself when a record of its write-back object is created or updated.',
      fields: [
        { field: 'trigger', type: 'composite', helpText: "When the agent runs in the background: on create, update or write (either) of a record of the write-back object, when the optional CEL condition over record and previous holds. Needs a write-back target. An edit that changes only the write-back field never starts a run. Runs only where the deployment provides a background runner." },
      ],
    },
    {
      // The section kept its `access` name, which keys its translations; its
      // title no longer advertises who may use the agent, a control that left
      // with the retired `access` / `permissions` keys (#40906). An agent acts
      // as the person who runs it; this section holds its safeguards only.
      name: 'access',
      label: 'Safety',
      description: 'Safeguards and content policies the agent applies on every run.',
      collapsible: true,
      collapsed: true,
      fields: [
        // `access` / `permissions` are not offered: both keys are retired
        // (#40906, ADR-0049) — an agent acts as the person who runs it.
        { field: 'guardrails', type: 'composite', helpText: 'Safety rules and content policies' },
      ],
    },
  ],
});

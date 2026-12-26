// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';
import { AGENT_WRITE_BACK_FIELD_TYPES, AGENT_WRITE_BACK_MAX_FIELDS } from './agent.zod';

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
        // The display name first: Studio's create form derives the identifier from it.
        { field: 'label', required: true, colSpan: 1, helpText: 'Display name (e.g., "Sales Assistant")' },
        { field: 'name', required: true, colSpan: 1, helpText: 'Unique identifier (snake_case)' },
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
        {
          field: 'model',
          type: 'composite',
          helpText: 'AI model configuration (model name, temperature, etc.)',
          fields: [
            { field: 'model', label: 'Model', helpText: 'The AI model this agent uses. Left empty, it uses the default model of this environment.' },
            { field: 'temperature', label: 'Temperature', helpText: 'How much the answers vary, 0 to 2. Lower is steadier, higher is freer. Left empty, it is 0.7.' },
            { field: 'maxTokens', label: 'Longest answer (tokens)', helpText: 'The longest answer the model may write, in tokens.' },
            { field: 'topP', label: 'Top P', helpText: 'Another way to say how much the answers vary, above 0 up to 1. Set this or the temperature, not both; some models take neither.' },
          ],
        },
        { field: 'planning', type: 'composite', helpText: 'Autonomous reasoning configuration: a runaway fuse counted in model calls, each one model call plus its tool batch, after which the agent stops (1–1000, default 10).', fields: [
          { field: 'maxIterations', label: 'Step limit', helpText: 'How many times one run may call the model before it stops, 1 to 1000. Left empty, it is 10.' },
        ] },
        { field: 'memory', type: 'composite', helpText: 'Long-term memory: distilled notes kept per user, recalled before each conversation and written by a reflection every reflectionInterval delivered interactions. When long-term memory is enabled, maxEntries and reflectionInterval are required. Enforced by the cloud AI runtime.', fields: [
          {
            field: 'longTerm',
            label: 'Long-term memory',
            type: 'composite',
            helpText: 'Notes kept for each person and recalled at the start of a conversation.',
            fields: [
              { field: 'enabled', label: 'Enabled', helpText: 'Keep notes from one conversation to the next. When this is on, fill in the two numbers below.' },
              { field: 'maxEntries', label: 'Notes kept', helpText: 'How many notes are kept for each person. The oldest are dropped first.' },
            ],
          },
          { field: 'reflectionInterval', label: 'Replies between notes', helpText: 'A new note is written each time the agent has given this many replies. Leave it empty while long-term memory is off.' },
        ] },
        // `lifecycle` input removed with the key (#21320): the conversation state
        // machine was parsed and never read — a form for it was false compliance.
        { field: 'structuredOutput', type: 'composite', helpText: "Output contract for the agent's final answer: JSON format, the JSON Schema it is checked against, retries, fallback format and transform steps. Enforced by the cloud AI runtime.", fields: [
          { field: 'format', label: 'Format', helpText: 'What the final answer must be. Fill this in whenever you set anything else here.', options: [
            { label: 'JSON object', value: 'json_object' },
            { label: 'JSON that follows a schema', value: 'json_schema' },
          ] },
          { field: 'schema', label: 'JSON schema', helpText: 'The shape the answer must have, written as a JSON Schema.' },
          { field: 'strict', label: 'Strict', helpText: 'The answer must match the schema exactly.' },
          { field: 'retryOnValidationFailure', label: 'Try again when the check fails', helpText: 'Ask the model again when its answer does not pass the check.' },
          { field: 'maxRetries', label: 'Number of retries', helpText: 'How many times to ask the model again. Left empty, it is 3.' },
          { field: 'fallbackFormat', label: 'Fallback format', helpText: 'When the retries are used up, the last answer is checked against this format instead.', options: [
            { label: 'JSON object', value: 'json_object' },
            { label: 'JSON that follows a schema', value: 'json_schema' },
          ] },
          { field: 'transformPipeline', label: 'Steps on the answer', widget: 'multiselect', helpText: 'What is done to the answer before it is used.', options: [
            { label: 'Trim spaces', value: 'trim' },
            { label: 'Read as JSON', value: 'parse_json' },
            { label: 'Check against the schema', value: 'validate' },
          ] },
        ] },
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
      description: "Where a run writes its answer on the record it ran against: one object, and up to five of its fields.",
      fields: [
        // The rows are declared, not left to the composite's schema walk:
        // a field picker's `dependsOn` is what binds Studio's field catalog
        // to `writeBack.object` (the knowledge source's `source.object`
        // precedent, `formBoundObject.ts`), and the composite's own `field`
        // row is the one that names it, since a repeater's rows are not
        // walked for the binding. The pickers inside the `fields` repeater
        // draw the same bound catalog. `acceptedFieldTypes` makes them
        // offer only the fields a run can write into (#41517, #41697);
        // publish still refuses a type outside AGENT_WRITE_BACK_FIELD_TYPES,
        // and the other refusals of `validateAgentWriteBack`, with the
        // reason, whatever wrote the value.
        {
          field: 'writeBack',
          type: 'composite',
          helpText: `The object, and the fields of it (1 to ${AGENT_WRITE_BACK_MAX_FIELDS}) a run writes one value into each: text, textarea, markdown, number, boolean or single-value select. Publish refuses an object or field that does not exist, a field of any other type or named twice, a multi-value select, a select without its own options, and a number without both a minimum and a maximum.`,
          fields: [
            { field: 'object', label: 'Object', widget: 'ref:object', helpText: 'The object whose records a run writes to.' },
            {
              field: 'fields',
              label: 'Fields',
              type: 'repeater',
              dependsOn: 'object',
              helpText: `The fields a run writes, 1 to ${AGENT_WRITE_BACK_MAX_FIELDS}, each once. Choose the object first; each row offers its fields.`,
              fields: [
                { field: 'field', label: 'Field', widget: 'field-ref', dependsOn: 'object', acceptedFieldTypes: [...AGENT_WRITE_BACK_FIELD_TYPES], helpText: 'A text, textarea, markdown, number, boolean or single-value select field of that object.' },
                { field: 'allowedValues', label: 'Allowed values', helpText: "Select fields only: the option values a run may write, by their stored value. Leave empty to allow every option." },
              ],
            },
            // The older single-field spelling (`field`, read as
            // `fields: [{ field }]`). Drawn only on an agent that holds it, so
            // its author can see it and move it into Fields: a target names
            // its fields one way, never both.
            { field: 'field', label: 'Field (older single-field form)', widget: 'field-ref', dependsOn: 'object', acceptedFieldTypes: [...AGENT_WRITE_BACK_FIELD_TYPES], visibleWhen: 'data.field != null', helpText: 'This agent names its one write-back field the older way. It still works. To write more fields, clear this and list every field under Fields: a target cannot use both.' },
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
        // The rows are declared, not left to the composite's schema walk: an
        // undeclared row reads its raw key and its zod describe text, which no
        // translation catalog names. The options are AGENT_TRIGGER_EVENTS.
        {
          field: 'trigger',
          type: 'composite',
          helpText: 'When the agent runs in the background. Needs a write-back target. An edit that changes only write-back fields never starts a run. Runs only where the deployment provides a background runner.',
          fields: [
            {
              field: 'on',
              label: 'Run when',
              options: [
                { value: 'create', label: 'A record is created' },
                { value: 'update', label: 'A record is updated' },
                { value: 'write', label: 'A record is created or updated' },
              ],
              helpText: 'The change to a record of the write-back object that starts a run.',
            },
            {
              field: 'condition',
              label: 'Condition',
              helpText: "Optional. A CEL expression that must be true for a run to start: record is the record as saved, previous is the record before the change (e.g., record.status == 'open'). A new record has no previous: a condition that reads one of its fields starts no run for it. Leave empty to run on every such change.",
            },
          ],
        },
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
        {
          field: 'guardrails',
          type: 'composite',
          helpText: 'Safety rules and content policies',
          fields: [
            { field: 'maxTokensPerInvocation', label: 'Token limit', helpText: 'The most tokens one turn may use. The turn stops when it is reached.' },
            { field: 'maxExecutionTimeSec', label: 'Time limit (seconds)', helpText: 'The longest one turn may take, in seconds.' },
            { field: 'blockedTopics', label: 'Blocked tools and actions', helpText: 'What the agent may not use. Enter the exact name of a tool, a tool category, or action_ followed by the kind of action.' },
          ],
        },
      ],
    },
  ],
});

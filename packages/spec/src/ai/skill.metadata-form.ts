// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Skill Metadata Form
 * 
 * Form layout for creating/editing AI skill metadata definitions.
 */
export const skillForm = defineMetadataForm({
  schemaId: 'skill',
  type: 'simple',
  sections: [
    {
      label: 'Basics',
      description: 'Skill identity and human-readable description.',
      columns: 2,
      fields: [
        { field: 'name', required: true, colSpan: 1, helpText: 'Unique identifier (snake_case)' },
        { field: 'label', required: true, colSpan: 1, helpText: 'Display name (e.g., "Case Management")' },
        { field: 'description', widget: 'textarea', colSpan: 2, helpText: 'What this skill does' },
        { field: 'active', colSpan: 1, helpText: 'Enable/disable this skill' },
        // #19331 — `surface` is declared by SkillSchema and was offered by no
        // control. Three members here, not the agent's two: a skill may bind to
        // both surfaces, and that third member is the whole reason the key is
        // separately authorable.
        { field: 'surface', type: 'select', colSpan: 1, helpText: 'Which agent can use this skill: Ask answers questions in conversation, Build creates and changes the app, or choose Both. Defaults to Ask.', options: [
          { label: 'Ask (conversational surfaces)', value: 'ask' },
          { label: 'Build (authoring surfaces)', value: 'build' },
          { label: 'Both', value: 'both' },
        ] },
      ],
    },
    {
      label: 'AI Instructions',
      description: 'How the agent should reason with this skill.',
      fields: [
        { field: 'instructions', widget: 'textarea', helpText: 'Instructions for AI — tell it how to use these tools together' },
        { field: 'tools', widget: 'string-tags', required: true, helpText: 'Tool names, one per entry (an action on an object as action_<object>__<action>)' },
        { field: 'optionalTools', widget: 'string-tags', helpText: 'Entries of the list above that this skill can do without. An MCP connection that lacks one is still offered the skill, so the instructions should say what to do without it' },
        // [ADR-0160 D8] `context` names the context pack the skill works from
        // (#19331's precedent: a declared key gets its control).
        { field: 'context', helpText: 'Context pack this skill works from (its name). Requires get_record_context in Tools. Over MCP the prompt then takes an optional record id' },
        {
          field: 'answersFrom',
          type: 'repeater',
          helpText: 'Objects and fields that hold the text the answers must rest on. The in-product assistant then gives no answer before it has searched or read that text. Requires search_knowledge in Tools',
          // Row-property names as on `triggerConditions` below: `label` equals
          // the item schema's `.meta({ title })`.
          fields: [
            { field: 'object', label: 'Object', widget: 'ref:object' },
            // Typed, not picked: a field picker draws the form's one bound object,
            // never a row's.
            { field: 'fields', label: 'Text Fields', widget: 'string-tags' },
          ],
        },
      ],
    },
    {
      label: 'Triggers',
      description: 'When this skill should activate.',
      collapsible: true,
      collapsed: true,
      fields: [
        // `triggerPhrases` input removed with the key (#3896 close-out): phrases
        // were never matched; routing is triggerConditions + the agent allowlist.
        {
          field: 'triggerConditions',
          type: 'repeater',
          helpText: 'Programmatic conditions (e.g., objectName == "case")',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'field', label: 'Context Field' },
            { field: 'operator', label: 'Operator' },
            { field: 'value', label: 'Value' },
          ],
        },
      ],
    },
  ],
});

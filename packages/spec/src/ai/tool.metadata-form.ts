// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Tool Metadata Form
 *
 * Form layout for creating/editing AI tool metadata definitions.
 *
 * The former "Declarative metadata (not enforced)" section is gone with the
 * keys it declared: `category`, `permissions`, `active` and `builtIn` were
 * removed from ToolSchema (#3896 close-out, after `requiresConfirmation` set
 * the precedent in #3715). A form input for a rejected key would author
 * parse errors; a form input for an unenforced gate is the UI half of false
 * compliance — the same "advertising the failure mode" objectui#2962 removed
 * from the sharing-criteria builder.
 *
 * `parameters` and `binding` name their own Studio widgets (`tool-parameters`,
 * `tool-binding`; objectstack#40519, ADR-0109 M2). As `type: 'composite'` rows
 * they drew an empty box: the served schema of a record and of a
 * discriminated union gives a composite no sub-fields to derive.
 *
 * `effect` is drawn only under a flow binding (objectstack#40564): it is
 * required there and refused on an action binding, so offering it under an
 * action would author a parse error. A value left behind by a switch from a
 * flow to an action is not dropped: the form keeps the row drawn, marked as
 * not in effect, with a one-click clear (the retained-row rule).
 */
export const toolForm = defineMetadataForm({
  schemaId: 'tool',
  type: 'simple',
  sections: [
    {
      label: 'Basics',
      description: 'Tool identity and AI-facing description.',
      columns: 2,
      fields: [
        { field: 'name', required: true, colSpan: 1, helpText: 'Unique identifier (snake_case)' },
        { field: 'label', required: true, colSpan: 1, helpText: 'Display name shown in App Studio' },
        { field: 'description', required: true, widget: 'textarea', colSpan: 2, helpText: 'Tell AI when to use this tool — be specific!' },
        { field: 'objectName', widget: 'ref:object', colSpan: 1, helpText: 'Related object (if this tool operates on a specific object)' },
      ],
    },
    {
      label: 'Schemas',
      description: 'Inputs the tool accepts and the shape of its output.',
      fields: [
        { field: 'parameters', widget: 'tool-parameters', required: true, helpText: 'What the model supplies when it calls the tool: one row per parameter, with its type, description and whether it is required' },
        { field: 'outputSchema', type: 'composite', helpText: 'Output schema for validation (optional)' },
      ],
    },
    {
      label: 'Binding',
      description: 'The action or flow the tool runs (required): one this package declares, or, for a tool in an app\'s customization package, one that app declares.',
      fields: [
        { field: 'binding', widget: 'tool-binding', required: true, helpText: 'Pick an action (object-bound or top-level) or a flow of this package (or of the app a customization package customizes), then map each of its inputs to a constant, one of the parameters above, or the current user.' },
        { field: 'effect', colSpan: 2, visibleWhen: "data.binding.type == 'flow'", helpText: 'Required on a flow binding, refused on an action binding. read: a call changes nothing, so a flow of this package runs without asking. write: every call waits for the person\'s confirmation.' },
      ],
    },
  ],
});

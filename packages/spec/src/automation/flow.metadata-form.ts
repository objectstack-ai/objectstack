// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Flow Metadata Form
 * 
 * Form layout for creating/editing visual flow metadata definitions.
 */
export const flowForm = defineMetadataForm({
  schemaId: 'flow',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'What the flow is called and what it is for.',
      columns: 2,
      fields: [
        { field: 'name', required: true, colSpan: 1, helpText: 'Unique identifier (snake_case)' },
        { field: 'label', required: true, colSpan: 1, helpText: 'Display name for users' },
        { field: 'type', required: true, colSpan: 1, helpText: 'How the flow starts (autolaunched, record_change, schedule, screen, api)' },
        // `template` input removed with the key (#3896 close-out): no designer or
        // engine path read it — subflows are invoked via a subflow NODE by name.
        { field: 'description', widget: 'textarea', colSpan: 2, helpText: 'What this flow does' },
      ],
    },
    {
      name: 'canvas',
      label: 'Canvas',
      description: 'Nodes, edges, and flow variables — consider the visual designer for complex flows.',
      fields: [
        {
          field: 'nodes',
          type: 'repeater',
          required: true,
          helpText: '⚠️ Consider using Flow Designer visual editor instead of JSON',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'id', label: 'ID' },
            { field: 'type', label: 'Node Type' },
            { field: 'label', label: 'Label' },
            { field: 'config', label: 'Configuration' },
            { field: 'connectorConfig', label: 'Connector Action' },
            { field: 'position', label: 'Canvas Position' },
            { field: 'timeoutMs', label: 'Timeout (ms)', helpText: 'Stop this step if it runs longer than this many milliseconds.' },
            { field: 'inputSchema', label: 'Input Schema' },
            { field: 'waitEventConfig', label: 'Wait Event', helpText: 'What resumes a wait step: an event or a timer. Required on a wait step.' },
            { field: 'boundaryConfig', label: 'Boundary Event', helpText: 'The step this event watches and what fires it. Required on a boundary event.' },
          ],
        },
        {
          field: 'edges',
          type: 'repeater',
          required: true,
          helpText: 'Connections between nodes — use Flow Designer for easier editing',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'id', label: 'ID' },
            { field: 'source', label: 'From Node' },
            { field: 'target', label: 'To Node' },
            { field: 'condition', label: 'Condition', helpText: 'Take this path only when the condition is true.' },
            { field: 'type', label: 'Connection Type', helpText: 'A normal path, an error path, a conditional path, or a loop back to an earlier step.' },
            { field: 'label', label: 'Label' },
            { field: 'isDefault', label: 'Default Path', helpText: 'Take this path only when no conditional path from the same step matches.' },
          ],
        },
        {
          field: 'variables',
          type: 'repeater',
          helpText: 'Flow variables (inputs/outputs)',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'name', label: 'Name' },
            { field: 'type', label: 'Type' },
            { field: 'isInput', label: 'Input', helpText: 'Callers can pass a value for this variable when they start the flow.' },
            { field: 'isOutput', label: 'Output', helpText: 'The flow hands this variable\'s value back when it ends.' },
            { field: 'defaultValue', label: 'Default Value', helpText: 'The value used when the flow starts without one for this variable.' },
            { field: 'objectName', label: 'Record Object', helpText: 'Makes this input a record: its value is the ID of one record of this object. Inputs only.' },
          ],
        },
      ],
    },
    {
      name: 'execution',
      label: 'Execution',
      description: 'Deployment status, identity, and error handling.',
      collapsible: true,
      collapsed: true,
      columns: 2,
      fields: [
        { field: 'status', required: true, colSpan: 1, helpText: 'Deployment status: draft → active → obsolete' },
        { field: 'version', colSpan: 1, helpText: 'Version number (auto-incremented)' },
        { field: 'runAs', colSpan: 1, helpText: 'Execute as system (admin) or user (current user permissions)' },
        // Who may START the flow — the action form's `requiredPermissions` face
        // (`string-tags`), since it is the same key and the same check.
        { field: 'requiredPermissions', widget: 'string-tags', colSpan: 2, helpText: 'Capabilities (permission-set systemPermissions) a caller must hold — every one listed — to start this flow. Every start door (the trigger route, a flow action over REST and MCP, a flow endpoint) refuses anyone else with 403, and an action that starts this flow inherits the list. A parent flow\'s subflow or map step that starts this flow checks the same list against the user the run acts for. A run with no user starts it as the system does only when a schedule, a time-relative sweep or the system itself at a start door began it; every other run with no user, a record-change run among them, is treated as holding none of these capabilities, so the step fails.' },
        {
          field: 'errorHandling',
          type: 'composite',
          colSpan: 2,
          helpText: 'What to do when a node fails (fail, retry, continue_on_error)',
          // The retry rows carry the job form's words: it is the same retry policy.
          fields: [
            { field: 'strategy', label: 'When a step fails', helpText: 'Stop ends the run with an error. Try again starts the whole flow over from its first step; a failure after a wait, an approval or a screen is not tried again. Continue marks the step as failed and goes on with the next one; a decision, an approval, a screen or a wait that fails still ends the run.', options: [
              { label: 'Stop', value: 'fail' },
              { label: 'Try again', value: 'retry' },
              { label: 'Continue', value: 'continue_on_error' },
            ] },
            { field: 'maxRetries', label: 'Number of retries', helpText: 'How many times to try again, 1 to 10. Fill this in when the flow tries again.' },
            { field: 'backoffMs', label: 'First wait (ms)', helpText: 'How long to wait before the first retry, in milliseconds.' },
            { field: 'backoffMultiplier', label: 'Wait multiplier', helpText: 'Each later wait is the one before it times this number. 1 keeps every wait the same.' },
            { field: 'maxRetryDelayMs', label: 'Longest wait (ms)', helpText: 'No wait between two retries is longer than this, in milliseconds.' },
            { field: 'jitter', label: 'Vary the wait', helpText: 'Shorten each wait by a random amount, so that runs that failed together do not all retry at the same moment.' },
          ],
        },
        // #19331 — both messages are declared by FlowSchema and were offered by
        // no control. The copy states the reach the runtime actually gives them:
        // they ride AutomationResult for EVERY terminal run, not only screen
        // flows, and the screen-flow UI is the surface that renders them.
        { field: 'successMessage', type: 'text', colSpan: 2, helpText: 'Message carried on the run result when the flow completes; the screen-flow UI shows it as a toast instead of a generic "Done".' },
        { field: 'errorMessage', type: 'text', colSpan: 2, helpText: 'Message carried on the run result when the flow fails; the screen-flow UI shows it as a toast instead of the raw error.' },
      ],
    },
  ],
});

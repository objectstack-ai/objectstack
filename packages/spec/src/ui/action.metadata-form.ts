// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from './view.zod';

/**
 * Action Metadata Form
 * 
 * Form layout for creating/editing action metadata definitions.
 */
export const actionForm = defineMetadataForm({
  schemaId: 'action',
  type: 'simple',
  sections: [
    {
      label: 'Basics',
      description: 'Action identity and presentation.',
      columns: 2,
      fields: [
        { field: 'name', required: true, colSpan: 1, helpText: 'Unique identifier (snake_case)' },
        { field: 'label', required: true, colSpan: 1, helpText: 'Button text shown to users' },
        { field: 'objectName', widget: 'ref:object', colSpan: 1, helpText: 'Object this action belongs to (optional)' },
        { field: 'icon', colSpan: 1, helpText: 'Lucide icon name (e.g., "check", "x-circle")' },
        { field: 'type', required: true, colSpan: 1, helpText: 'What happens when clicked' },
        { field: 'variant', colSpan: 1, helpText: 'Button style (primary=blue, danger=red, ghost=transparent)' },
        // #19331 — six of this form's nine additions are scalars ActionSchema
        // declares and no control offered, so the Source tab's free-text JSON
        // was the only door. Each `options` list below exists because the raw
        // enum member would read as a word rather than as the contract it names;
        // where the member IS the contract the enum is left to derive.
        { field: 'mode', type: 'select', colSpan: 1, helpText: 'Semantic mode of the action. Read today by the AI human-in-the-loop heuristic only — no renderer branches on it.', options: [
          { label: 'Create', value: 'create' },
          { label: 'Edit', value: 'edit' },
          { label: 'Delete', value: 'delete' },
          { label: 'Custom', value: 'custom' },
        ] },
        { field: 'order', type: 'number', colSpan: 1, helpText: 'Sort order within a location group — lower sorts higher, and the record header takes the first as its primary button. Unset keeps registration order.' },
      ],
    },
    {
      label: 'Behavior',
      description: 'Configure what happens when the action is triggered.',
      fields: [
        { field: 'target', visibleWhen: "data.type != 'script'", helpText: 'URL, flow name, or API endpoint to call' },
        { field: 'method', visibleWhen: "data.type == 'api'", helpText: 'HTTP method (GET, POST, PUT, DELETE)' },
        {
          field: 'body',
          type: 'composite',
          visibleWhen: "data.type == 'script'",
          helpText: 'Either an L1 expression or an L2 sandboxed JS body',
          // Mirrors hook.metadata-form.ts: `body` is a discriminated union
          // (HookBodySchema) on `language`, not a bare string. A flat
          // `widget: 'code'` fed the whole object to the editor and rendered
          // "[object Object]". Render the union as language + source (+ the
          // L2-only capability/timeout knobs).
          fields: [
            { field: 'language', type: 'select', required: true, helpText: 'expression = pure formula; js = sandboxed JavaScript', options: [
              { label: 'Expression (L1)', value: 'expression' },
              { label: 'JavaScript (L2 sandboxed)', value: 'js' },
            ] },
            { field: 'source', type: 'code', language: 'javascript', required: true, helpText: 'Function body source — no top-level imports' },
            { field: 'capabilities', type: 'tags', helpText: 'Allowed ctx APIs (api.read, api.write, crypto.uuid, log, …)' },
            { field: 'timeoutMs', type: 'number', helpText: 'Per-invocation timeout (ms)' },
            { field: 'memoryMb', type: 'number', helpText: 'Per-invocation memory cap (MB, max 256)' },
          ],
        },
        // The action's refusal catalogue sits beside the body that throws its
        // codes, as on the hook form, and takes that form's row: a record keyed
        // by the code, an entry with no member that echoes its key, so the
        // key-only record control; an entry's `reasons` is the same shape one
        // level down. The entry is the hook entry, built by the one factory
        // (`declaredRefusalEntrySchema`), so its four controls are the hook
        // row's. Gated like `body`: the parse refuses `refusals` on every
        // action but a `script` one (and on its `expression` body, which the
        // help text says).
        {
          field: 'refusals',
          type: 'record',
          widget: 'key-only-record',
          visibleWhen: "data.type == 'script'",
          helpText: "Refusal catalogue, keyed by the SCREAMING_SNAKE code the action's body throws (e.g. SIGN_IN_REQUIRED). The caller reads the declared message, translated into their language, with the declared status. For a script action's JavaScript (L2) body; refused on an expression body",
          fields: [
            { field: 'message', type: 'textarea', required: true, helpText: 'The sentence the user reads when the body throws this code. Plain text, unless the entry declares params: then a {{ name }} hole fills a declared param' },
            { field: 'status', type: 'number', helpText: 'HTTP status of the refusal (400–499). Absent: 400' },
            {
              field: 'reasons',
              type: 'record',
              widget: 'key-only-record',
              helpText: 'Further sentences under this same code, keyed by the snake_case reason the body throws beside the code ({ code, reason }). The wire code and status stay this entry\'s; a reason not declared here is refused. Absent: a thrown reason is not read',
              fields: [
                { field: 'message', type: 'textarea', required: true, helpText: 'The sentence the user reads when the body throws this reason under the code. Its {{ }} holes follow the entry\'s params' },
              ],
            },
            { field: 'params', type: 'tags', helpText: 'Names the sentences may fill (e.g. state): the body throws { code, params: { state } }, and a {{ state }} hole renders it. Absent: the sentences are plain text' },
          ],
        },
        // The action's declared texts sit beside the body that asks for them,
        // as on the hook form, and take its row: a record keyed by the
        // snake_case key the code asks for, an entry `{ message, params?, locale? }`
        // with no member that echoes its key, so the key-only record control.
        // Gated like `body`: the parse refuses `texts` on every action but a
        // `script` one (and on its `expression` body, which the help text says).
        {
          field: 'texts',
          type: 'record',
          widget: 'key-only-record',
          visibleWhen: "data.type == 'script'",
          helpText: "Sentences the action writes into records or shows, keyed by the snake_case key its body asks for with ctx.text (e.g. email_subject). The body gets the sentence translated into the organization's language, or the caller's when the entry says so, with the declared message as the fallback. For a script action's JavaScript (L2) body; refused on an expression body",
          fields: [
            { field: 'message', type: 'textarea', required: true, helpText: 'The sentence the action gets when its body asks for this key. Plain text, unless the entry declares params: then a {{ name }} hole fills a declared param' },
            { field: 'params', type: 'tags', helpText: 'Names the sentence may fill (e.g. subject): the body asks for ctx.text(key, { subject }), and a {{ subject }} hole renders it. Absent: the sentence is plain text' },
            { field: 'locale', type: 'select', helpText: "Whose language the sentence is in. Empty: the organization's, for a sentence written into a record. The person who asked: only for a sentence that is shown and never stored", options: [
              { label: 'The person who asked', value: 'caller' },
            ] },
          ],
        },
        {
          field: 'params',
          type: 'repeater',
          helpText: 'User input parameters (show form before executing)',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'name', label: 'Name' },
            { field: 'field', label: 'Field', helpText: 'Take this input from a field of the object: its label, type and options come from that field.' },
            { field: 'objectOverride', label: 'Object Override', helpText: 'The object that holds the field above, when it is not the action\'s own object.' },
            { field: 'label', label: 'Label' },
            { field: 'type', label: 'Type' },
            { field: 'widget', label: 'Widget', helpText: 'Show this input with another registered input, e.g. a permission set picker on a text param. Its type stays the same.' },
            { field: 'required', label: 'Required' },
            { field: 'options', label: 'Options' },
            { field: 'placeholder', label: 'Placeholder' },
            { field: 'helpText', label: 'Help Text' },
            { field: 'defaultValue', label: 'Default Value' },
            { field: 'multiple', label: 'Multiple' },
            { field: 'accept', label: 'Accepted Types', helpText: 'File types an upload accepts, as MIME types or extensions (e.g. image/png, .pdf). File and image params only.' },
            { field: 'maxSize', label: 'Max Size (bytes)', helpText: 'The largest file an upload accepts, in bytes. File and image params only.' },
            { field: 'reference', label: 'Reference Object', helpText: 'The object a lookup param picks its record from.' },
            // Absent means on (#40212), so not the two-state boolean cell: that
            // draws an absent key as off and stores `false`, the exemption, after
            // one toggle. `caller-check` has a Default state that removes the key.
            // Offered only on a param typed as a reference. A param not typed as
            // a reference can only have the setting removed.
            // `label` is the sentence the locales carry, not the schema's title.
            {
              field: 'checkAsCaller',
              label: 'The person must be able to see the record',
              widget: 'caller-check',
              visibleWhen: "data.type in ['lookup', 'master_detail', 'user', 'tree'] || (data.type == null && data.checkAsCaller != null)",
              helpText: 'On: the action is refused when the person running it cannot see the record picked here. Off: any record is accepted, and the action\'s own code must check it.',
            },
            { field: 'defaultFromRow', label: 'Default From Row', helpText: 'Prefill this input from the same field of the record the action runs on.' },
            { field: 'carryOver', label: 'Carry Over', helpText: 'Send the record\'s value as it is: shown read-only, never edited, always sent. Needs Default From Row.' },
            { field: 'visibleWhen', label: 'Visible When', helpText: 'Ask for this input only while the condition holds over what is entered in the dialog, e.g. record.reason == \'duplicate\'. While hidden it is not required and its value is not sent.' },
            { field: 'requiredWhen', label: 'Required When', helpText: 'Require a value while the condition holds over what is entered in the dialog, e.g. record.reason == \'duplicate\'.' },
            { field: 'visible', label: 'Who Sees It', helpText: 'Offer this input only when the condition holds for the person or the page, e.g. \'admin\' in current_user.positions. It cannot read the other inputs.' },
            { field: 'requiresFeature', label: 'Requires Feature', helpText: 'Show this input only when the named sign-in feature is turned on.' },
          ],
        },
        { field: 'operation', type: 'select', helpText: "Declarative single-record field write: 'update' applies `patch`, merged under the collected `params`, to the current record AS THE CALLER — never system-elevated, so the caller's permissions, the object's hooks and its validations all fire as for a user edit.", options: [
          { label: 'Update the current record', value: 'update' },
        ] },
        // #19332 G1b (ruling 5861442317, G1) — `patch` is a string-keyed record of
        // values, so it takes `json`, the hint every structured row carries
        // (`object.metadata-form.ts` `validations`); the renderer opens the raw JSON
        // editor for a record node. Its gate is `undoable`'s: the parse refuses
        // `patch` on an action without `operation: 'update'`, so the control is
        // shown exactly where the value is accepted.
        { field: 'patch', widget: 'json', visibleWhen: "data.operation == 'update'", helpText: "Static field values the update writes to the current record, e.g. {\"status\": \"done\"} — merged UNDER the values `params` collects, so a param of the same name wins. Written as the caller: the object's permissions, hooks and validations apply as for a user edit." },
        { field: 'undoable', type: 'boolean', visibleWhen: "data.operation == 'update'", helpText: 'Offer an Undo affordance after this update succeeds. The undo captures the prior value of every field the action writes — the merged bag, `patch` under the collected `params`. An action with no `operation` declares no write set, so there is nothing to capture.' },
        // `perRecord` carries an uppercase letter and `FormSelectOptionSchema`
        // values are system identifiers (`^[a-z][a-z0-9_.]*$`), so this enum
        // cannot be written as an inline option list — it derives from the
        // served schema and the contract rides the help text.
        { field: 'execution', helpText: "The bulk dispatch contract this action's body is written for: 'perRecord' sends one dispatch per selected row carrying that row's recordId; 'aggregate' sends ONE dispatch for the whole selection, with every id in params._selectedIds. Omitted, the action is dispatched per record." },
        // #19332 G1b — `description` is an I18nLabel (a string, or an inline
        // locale map), the node `page.metadata-form.ts` `description` carries, so it copies
        // that row: `widget: 'textarea'`. A passthrough hint, so a stored locale
        // map resolves to its own branch and opens the raw JSON editor rather
        // than being read as text.
        { field: 'description', widget: 'textarea', helpText: "Explanatory line under the title of this action's param dialog. On an action that collects params, the confirm question goes here rather than in confirmText — one dialog, not two. Not ai.description, which is the text an AI agent reads." },
        // `submitText` is an I18nLabel too, the same node as `description` above,
        // so it takes the same plain row and the renderer derives the same face.
        // Not gated on `params`: the parse refuses the key beside an empty
        // `params` by name, so a misplaced label is refused, never kept unshown.
        { field: 'submitText', label: 'Submit button label', helpText: 'Label of the submit button in this action\'s param dialog, the verb the button performs (e.g. "Send", "Log Call"). Only for an action that collects params. Leave empty to show "Confirm".' },
        // `cancelText` is the dismiss twin of the row above, the same I18nLabel
        // node. Not gated on `confirmText` / `params` either: the parse refuses
        // the key on an action that opens neither dialog, by name.
        { field: 'cancelText', label: 'Cancel button label', helpText: 'Label of the dismiss button on the dialog this action opens before it runs, its confirm dialog or its param dialog. Name what dismissing keeps where the action\'s own verb is "Cancel …" (e.g. "Keep invitation"). Only for an action that asks for confirmation or collects params. Leave empty to show "Cancel".' },
        { field: 'confirmText', helpText: 'Confirmation message (e.g., "Are you sure?")' },
        { field: 'successMessage', helpText: 'Success message after completion' },
        // `errorMessage` is the twin of the row above: same node (I18nLabel), same
        // plain row, so the renderer derives the same face for both.
        { field: 'errorMessage', helpText: 'Error message shown when the action fails, in place of the raw error.' },
        // #21863 (ruling 5995552118, 1A) — the two post-success keys, each with
        // the control ruling 5861442317 already gave its shape, so no designed
        // control. Each is gated on the types the parse admits it on
        // (`refuseInertOutcomeMessages` and the `onSuccess` type refinement in
        // `action.zod.ts`): `outcomeMessages` on `api` and `script`, whose
        // server response names an outcome; `onSuccess` on those two and on
        // `flow`, whose completed run answers with its `isOutput` variables.
        //
        // `outcomeMessages` is a record keyed by outcome name, so G1's `json`,
        // the face `patch` and `bodyExtra` carry.
        { field: 'outcomeMessages', widget: 'json', visibleWhen: "data.type == 'api' || data.type == 'script'", helpText: "Success message per handler outcome, as JSON: each key is a snake_case `outcome` value the handler returns in its success payload, and each value is the label shown for that outcome, e.g. {\"archived\": \"Archived\", \"already_archived\": \"Already archived\"}. A label may hold {{ result.* }} holes. An outcome with no entry shows the success message; a key the handler never returns is never shown. Not allowed beside a result dialog or `operation: 'update'`." },
        // #40960 (ruling B, record 7636978050) — the toast tone per outcome, a
        // sibling record of the row above, so the same `json` face and gate.
        { field: 'outcomeSeverity', widget: 'json', visibleWhen: "data.type == 'api' || data.type == 'script'", helpText: 'Toast tone per handler outcome, as JSON: each key is an outcome the map above declares, each value one of info, success, warning, error. An outcome left out is shown as success. Style only: the action still succeeded.' },
        // `onSuccess` is an object of two keys, so G2's `composite`, the `body`
        // row's face above, one sub-row per key.
        {
          field: 'onSuccess',
          type: 'composite',
          visibleWhen: "data.type in ['api','script','flow']",
          helpText: 'Navigation after the action succeeds: the route to open, and where to open it.',
          fields: [
            { field: 'navigate', type: 'text', required: true, helpText: 'Route or URL template opened after the action succeeds. It may interpolate ${param.*} (the values the params dialog collected), ${ctx.*} (origin, apiBase, user, org, recordId, selection) and ${result.*} (the server response, e.g. ${result.id}). A relative value is an in-app route.' },
            // `newTab` carries a capital, which `FormSelectOptionSchema.value`
            // cannot spell, so no inline option list: the select reads its two
            // members off the served schema, and their meanings ride the help text.
            { field: 'openIn', type: 'select', helpText: "Where the navigation opens: 'self' (the default) navigates in place; 'newTab' opens a new browser tab." },
          ],
        },
        { field: 'refreshAfter', helpText: 'Refresh the list/page after action completes' },
        // `new-tab` is hyphenated, so the same system-identifier bound on
        // `FormSelectOptionSchema.value` applies: the enum derives.
        { field: 'openIn', visibleWhen: "data.type == 'url'", helpText: "Where to open a static `target` URL — 'self' navigates in place, 'new-tab' opens a new browser tab. Omitted, an absolute or external URL opens in a new tab and a relative one navigates in place." },
        { field: 'opensInNewTab', type: 'boolean', helpText: "Open the action RESULT in a new tab: the renderer pre-opens the tab synchronously on click (popup-blocker-safe) and navigates it to the handler's redirectUrl. Distinct from `openIn`, which routes a static URL target." },
        { field: 'newTabUrl', label: 'New-tab path', type: 'text', visibleWhen: "data.opensInNewTab == true", helpText: 'Path on this backend, starting with / (e.g. /sso-open/{recordId}), with a {recordId} placeholder. Set together with `opensInNewTab` the renderer navigates the pre-opened tab to the backend origin + this path immediately and posts nothing — so the endpoint must enforce auth itself. An absolute URL is refused; for an external page use a url action with Open In set to new-tab.' },
      ],
    },
    {
      label: 'Placement',
      description: 'Where and when the action button appears.',
      collapsible: true,
      collapsed: true,
      fields: [
        { field: 'locations', type: 'repeater', helpText: 'Where to show this action (toolbar, row menu, etc.)' },
        { field: 'component', helpText: 'How to render (button, icon, menu item)' },
        { field: 'visible', widget: 'textarea', helpText: 'CEL expression: show only when condition is true' },
        { field: 'disabled', widget: 'textarea', helpText: 'CEL expression: disable when condition is true' },
        // #26619 — an I18nLabel, the node `errorMessage` carries, so it copies
        // that plain row and the renderer derives the same face.
        { field: 'disabledReason', helpText: 'Why the action is greyed, shown on hover and read by screen readers while Disabled is true (e.g. "An approved legal review is required first."). Display only: the server still refuses the call on its own rules. Leave empty to show "Not available for this record".' },
        // The enum derives: every member IS the public auth feature flag it
        // names, so an inline list would only restate them and could drift from
        // the registry the parse step resolves against.
        { field: 'requiresFeature', helpText: 'Public auth feature flag gating this action. It is lowered into the `visible` predicate at parse time and stripped from the output, so no downstream consumer ever sees the key.' },
        // The grade twin of the row above, and its enum derives the same way:
        // every member IS a row of the reach table the parse step lowers from.
        { field: 'requiresMembershipReach', helpText: 'The organization endpoint this action calls, so it is offered only to members whose grade reaches that endpoint. It is lowered into the `visible` predicate at parse time and stripped from the output, so no downstream consumer ever sees the key.' },
        // #19332 G1b — the RBAC gate, beside the feature gate. `string[]`, so the
        // `app.metadata-form.ts` `requiredPermissions` face (`string-tags`).
        { field: 'requiredPermissions', widget: 'string-tags', helpText: 'Capabilities (permission-set systemPermissions) a caller must hold — every one listed — to invoke this action (ADR-0066 D4). The platform action door refuses anyone else with 403 on every call it dispatches, the MCP/AI path included, and the button is hidden from them. A type api action\'s endpoint stays directly reachable, so it must still check these capabilities itself; for an api action with an off-origin target the platform checks nothing server-side.' },
        // `shortcut` input removed with the key (#3896 close-out) — a form
        // input for an unenforced capability is the UI half of false compliance.
      ],
    },
    {
      label: 'Advanced',
      description: 'AI exposure and API request shape.',
      collapsible: true,
      collapsed: true,
      columns: 2,
      fields: [
        // `bulkEnabled` input removed with the key (#3896 close-out): the
        // selection bar draws the actions placed at `selection`, never this.
        { field: 'ai', colSpan: 2, helpText: 'AI exposure (opt-in): set ai.exposed=true and write ai.description (≥40 chars) to make this callable by agents.' },
        { field: 'recordIdParam', visibleWhen: "data.type == 'api'", colSpan: 1, helpText: 'Body parameter name for record ID' },
        { field: 'recordIdField', visibleWhen: "data.type == 'api' && data.recordIdParam", colSpan: 1, helpText: 'Field to use as record ID (default: "id")' },
        { field: 'bodyShape', visibleWhen: "data.type == 'api'", colSpan: 2, helpText: 'Request body structure (flat or nested)' },
        // #19332 G1b — `bodyExtra` is a string-keyed record, so `json`, the same
        // face as `patch`; gated like its request-shape siblings above, since it
        // is the static body of a `type: 'api'` request and is refused beside
        // `operation: 'update'`.
        { field: 'bodyExtra', widget: 'json', visibleWhen: "data.type == 'api'", colSpan: 2, helpText: 'Static request-body fields for this api action, merged last so they override the collected params (e.g. {"resend": true}). Page-variable tokens (page.NAME in double braces) are resolved by the runtime. The payload goes here, never in params.' },
      ],
    },
  ],
});

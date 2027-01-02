// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Publish-time refusals of metadata that parses and does nothing ──────────
// (`validate-flow-node-executors.ts`, `validate-flow-notify-channels.ts`, `lint-flow-patterns.ts`,
// `validate-inert-object-declarations.ts`, `validate-action-object-binding.ts`)

export const FLOW_NODE_TYPE_NO_EXECUTOR_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-type-no-executor',
  covers: 'which node types a flow may use',
  paragraphs: [
    'A flow node\'s `type` is an open name: plugins contribute node types, so the schema cannot list them and ' +
      'refuses only the retired callout names. A node typed after anything the deployment does not run — most ' +
      'often an AI author\'s own tool name, such as `query_records` for a read — parses and publishes, and then ' +
      'every run that reaches it fails with NO_EXECUTOR.',
    'The rule judges against the node types the deployment\'s automation engine runs, and only once the engine ' +
      'has declared that vocabulary closed, at the end of boot. Before that a plugin can still add a type, so ' +
      '"no executor" would be a verdict the boot can contradict. The CLI commands therefore judge nothing here: ' +
      'which plugins a deployment loads is not part of the stack. The publish door of a running server judges ' +
      'every node, region bodies included, and its message lists the types that deployment runs.',
  ],
};

export const FLOW_NOTIFY_CHANNEL_UNREGISTERED_EXPLANATION: RuleExplanation = {
  rule: 'flow-notify-channel-unregistered',
  covers: 'which channels a notify node may name',
  paragraphs: [
    'A `notify` node\'s `channels` names the messaging channels it delivers on. A channel is code a plugin ' +
      'registers, never data an administrator adds later, so a name no plugin registers is a typo or a missing ' +
      'plugin: the flow publishes and arms, and every delivery on that channel fails at run time.',
    'The rule judges against the channels the deployment\'s messaging service knows, and only once the boot has ' +
      'settled, because plugins register channels while it runs. A channel whose transport is not configured yet ' +
      '(`email` with no email service) is known and is never refused for it. The CLI commands judge nothing here: ' +
      'which plugins a deployment loads is not part of the stack. Every flow write door of a running server asks ' +
      'the same question, region bodies included, and its message lists the channels that deployment registers.',
  ],
};

export const FLOW_APPROVAL_DECISION_UNROUTED_EXPLANATION: RuleExplanation = {
  rule: 'flow-approval-decision-unrouted',
  covers: 'how an approval decision, and a resubmit, picks its branch',
  paragraphs: [
    'An approval step has one out-edge labelled `approve` and one labelled `reject`, and a decision goes on along ' +
      'the edge that carries its label. Where the out-edges carry other labels, the decision is refused before ' +
      'anything is recorded and the request stays pending. Where no out-edge carries a label, there are no ' +
      'branches to choose from, so an approval and a rejection both take every out-edge. A step that sets ' +
      '`onEmptyApprovers: \'auto_approve\'` and has no approver makes no request and goes on as approved: with no ' +
      '`approve` edge it takes every out-edge, the rejecting one too, whatever their labels.',
    'The labels are matched exactly: `Approve`, `approved` or a translated label is another label. An approval with ' +
      'no out-edge at all simply ends the flow and is not reported, and a `fault` edge routes failures rather ' +
      'than decisions, so it is not counted. A `revise` edge (send back for revision) is checked by ' +
      'the `flow-approval-revise-*` rules.',
    'The way out of a revise window (`approval_revise`) is read the same way: a resubmit continues down the ' +
      'out-edge labelled `resubmit`. When the window\'s out-edges carry other labels and not that one, the ' +
      'resubmit is refused and the returned request cannot be submitted again. A window whose out-edges carry ' +
      'no label at all takes the resubmit and is not reported.',
  ],
};

// #35143 — the second batch of publish-time flow checks.

export const FLOW_TRIGGER_OBJECT_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-trigger-object-missing',
  covers: 'what a record-change start with no object watches',
  paragraphs: [
    'A record-change start (`triggerType: \'record-…\'`) names the object it watches in `config.objectName`. ' +
      'With none, the trigger registers its hook with no object target, and the data engine reads an absent ' +
      'target as every object. So the flow is not idle: it starts on a write to any object, with that row as ' +
      '`record`, and its conditions and steps read fields that row usually does not have.',
    'A blank name (`\'\'` or spaces) is refused too, for the opposite reason: the data engine refuses to ' +
      'register a hook on an empty object name, so the trigger is never bound and the flow never starts.',
    'An error: the start node alone settles it. Name the object whose records should start the flow.',
  ],
};

export const FLOW_CONDITION_OPTION_LABEL_EXPLANATION: RuleExplanation = {
  rule: 'flow-condition-option-label',
  covers: 'why flow conditions and filters use option values',
  paragraphs: [
    'A select field stores the option\'s `value`, never its `label`. A flow that compares the field with a ' +
      'quoted label (`record.stage == \'Closed Lost\'` where the option is ' +
      '`{ value: \'closed_lost\', label: \'Closed Lost\' }`) never matches a record, or matches every record ' +
      'for `!=`, and the run still reports success.',
    'The rule reads every place a flow compares the field: the start condition of a record-change or ' +
      'time-relative flow, an edge `condition`, a `decision` branch\'s `expression`, and the `filter` of a ' +
      '`get_record`, `update_record` or `delete_record` step or of a time-relative sweep. A flow filter ' +
      'reaches the data engine as written and is never translated from label to value, so the read finds ' +
      'nothing, the update or delete changes nothing, and the branch is never taken.',
    'In a condition, reported only when the label is the comparand of that field: `F == \'L\'`, ' +
      '`F != \'L\'`, `\'L\' == F`, or a member of `F in [...]`. `F` is the trigger record\'s field, read bare or ' +
      'as `record.F` / `previous.F`, or a field of the row a single-row `get_record` step bound to its ' +
      '`outputVariable` (`deal.F`). A variable that something else in the flow also binds is not judged: ' +
      'which row it holds is decided by the run.',
    'In a filter, reported when the label is the field\'s plain equality, its `$eq` / `$ne` operand or a ' +
      'member of its `$in` / `$nin` list, at the top level or under `$and` / `$or` / `$not`. A related ' +
      'object\'s field, an ordering or text operator, and a string carrying a brace (a template such as ' +
      '`{current_user_id}`) are not judged. To find rows that still hold a label on purpose, for a clean-up ' +
      'after the options changed, write the operand as a CEL value envelope (`{ dialect: \'cel\', source }`): ' +
      'it is not judged.',
    'Everywhere, a label quoted elsewhere, such as the comparand of another field, is not reported, and a ' +
      'label that is also some option\'s value never is. Fields whose options come from a shared picklist are ' +
      'not judged: the stack does not hold that list.',
  ],
};

export const VALIDATION_CONDITION_OPTION_LABEL_EXPLANATION: RuleExplanation = {
  rule: 'validation-condition-option-label',
  covers: 'why validation rule conditions use option values',
  paragraphs: [
    'A select, radio, multiselect or checkboxes field stores the option\'s `value`, never its `label`, and a ' +
      'validation rule\'s condition is evaluated against the stored record as written. A rule that compares the ' +
      'field with a quoted label (`record.priority == \'Urgent\'` where the option is ' +
      '`{ value: \'urgent\', label: \'Urgent\' }`) is false on every record, so the rule never refuses a write. ' +
      'Written with `!=` or a negated `in`, it is true on every record, so the rule refuses every write.',
    'Reported in a rule\'s `condition` and in a conditional rule\'s `when`, its `then` and `otherwise` branches ' +
      'included, on the object\'s own rules and on the rules an object extension adds. Only when the label is ' +
      'the comparand of that field: `F == \'L\'`, `F != \'L\'`, `\'L\' == F`, `\'L\' != F`, or a member of ' +
      '`F in [...]`, with `F` read as `record.F` or `previous.F`. The membership spelling `\'L\' in F` on a ' +
      'multiselect or checkboxes field is not read.',
    'Not reported: a label that is also some option\'s value, a literal that is neither a label nor a value ' +
      '(a stored value may lie outside the options), a readonly field, a field whose options come from a shared ' +
      'picklist or that two object extensions both declare, a label holding a quote or a backslash, a predicate ' +
      'in a dialect other than CEL, and a rule switched off with `active: false`. Write the option\'s value in ' +
      'place of the label.',
  ],
};

export const FIELD_RULE_OPTION_LABEL_EXPLANATION: RuleExplanation = {
  rule: 'field-rule-option-label',
  covers: 'why field rules use option values',
  paragraphs: [
    'A select, radio, multiselect or checkboxes field stores the option\'s `value`, never its `label`, and a ' +
      'field\'s rules are evaluated against the record as stored (the server on every write, the form against ' +
      'the values it holds). A rule that compares the field with a quoted label (`record.priority == \'Urgent\'` ' +
      'where the option is `{ value: \'urgent\', label: \'Urgent\' }`) is false on every record: a ' +
      '`requiredWhen` never requires the field, a `readonlyWhen` never locks it, a `visibleWhen` never shows it ' +
      '(and so, on a required field, never requires it), and an option\'s `visibleWhen` never offers the option, ' +
      'so every write that picks it is refused. Written with `!=` or a negated `in`, it is true on every record.',
    'Reported in a field\'s `requiredWhen`, `readonlyWhen` and `visibleWhen` and in each option\'s ' +
      '`visibleWhen`, on the object\'s own fields and on the fields an object extension adds. Only when the label ' +
      'is the comparand of that field: `F == \'L\'`, `F != \'L\'`, `\'L\' == F`, `\'L\' != F`, or a member ' +
      'of `F in [...]`, with `F` read as `record.F` or `previous.F` against the object\'s own options, or as ' +
      '`parent.F` against the options of the master-detail header (the one object a `master_detail` field ' +
      'references; an object with none or with two has no single header, and its `parent.F` reads are not ' +
      'judged). The membership spelling `\'L\' in F` on a multiselect or checkboxes field is not read.',
    'Not reported: a label that is also some option\'s value, a literal that is neither a label nor a value (a ' +
      'stored value may lie outside the options), a readonly field, a field whose options come from a shared ' +
      'picklist or that two object extensions both declare, a label holding a quote or a backslash, and a ' +
      'predicate in a dialect other than CEL. Write the option\'s value in place of the label.',
  ],
};

export const DISPLAY_RULE_OPTION_LABEL_EXPLANATION: RuleExplanation = {
  rule: 'display-rule-option-label',
  covers: 'why display rules use option values',
  paragraphs: [
    'A select, radio, multiselect or checkboxes field stores the option\'s `value`, never its `label`, and the ' +
      'console evaluates the rules that draw a record against the record as stored. A rule that compares the ' +
      'field with a quoted label (`record.status == \'Confirmed\'` where the option is ' +
      '`{ value: \'confirmed\', label: \'Confirmed\' }`) is false on every record: an object\'s or a field\'s ' +
      '`uiReadonlyWhen` never locks anything by hand, a `settledWhen` never settles the deadline (its overdue ' +
      'colour never clears), a field group\'s `visibleWhen` never shows the group, and a line-grid column\'s ' +
      '`readonlyWhen` or `requiredWhen` never makes the cell read-only or required, and a row CRUD override\'s ' +
      '`visibleWhen` never shows the Edit, Delete or Change Owner button (its `disabledWhen` never disables it); ' +
      'on a form, a section or field `visibleWhen` never shows it (and a custom field\'s `readonlyWhen` or ' +
      '`requiredWhen` never applies), and a page component\'s `visibleWhen` never shows the component. ' +
      'Written with `!=` or a negated `in`, it is true on every record: every record is locked, settled, shown, ' +
      'flagged or disabled.',
    'Reported in an object\'s `uiReadonlyWhen`, a field\'s `uiReadonlyWhen` and `settledWhen`, each ' +
      '`fieldGroups[].visibleWhen` on an object or an object extension, the `readonlyWhen` and `requiredWhen` ' +
      'of each `formColumns` entry of the field group that places a `master_detail` or `lookup` list on the parent ' +
      '(`fieldGroups[].relatedList`, in the groups the parent is served with: its own, one an extension ' +
      'places, or its `.custom` arrangement), and the ' +
      '`visibleWhen` and `disabledWhen` of the object\'s `userActions.edit`, `.delete` and `.transfer` overrides; ' +
      'and, against the one object each binds, a `form` item\'s section and field `visibleWhen` (its `object`), a ' +
      'page component\'s `visibleWhen` (the page\'s row: a record page\'s `object`, an app page\'s `record` ' +
      'binding) and an `object-form` block\'s `customFields[]` `visibleWhen`, `readonlyWhen` and `requiredWhen` ' +
      '(its `dataSource.object`, then its `objectName`), and the `sections[]` of the same block or of an ' +
      '`object-master-detail-form` block (bound the same way): a section\'s and a ' +
      '`{ field }` entry\'s `visibleWhen`, and an inline field\'s three predicates. Only when the label is the comparand of that field: `F == \'L\'`, `F != \'L\'`, `\'L\' == F`, ' +
      '`\'L\' != F`, or a member of `F in [...]`, with `F` read as `record.F` against the object\'s own options ' +
      '(also `previous.F` in a `uiReadonlyWhen`, in a form\'s section and field `visibleWhen` and in the ' +
      'predicates of an `object-form` or `object-master-detail-form` block; in a line-grid column, against the column\'s own options when ' +
      'the column declares `type: \'select\'` or `\'multiselect\'` with `options`), or as `parent.F` against the ' +
      'header object\'s options: in a line-grid column, the object whose field group places it; in a ' +
      'field\'s `uiReadonlyWhen`, or the object\'s own, which the line grid evaluates with the header bound, the one object every ' +
      'grid-drawing relationship of the line references. The membership spelling `\'L\' in F` on a multiselect ' +
      'or checkboxes field is not read.',
    'Not reported: a list view\'s `conditionalFormatting` (`conditional-formatting-option-label`), a field\'s own ' +
      '`conditionalFormatting`, a `userActions.create` or `.import` override (it reads the host record of a ' +
      'related list, another object\'s row), a group\'s `formColumns` over a relationship no group may place ' +
      '(it draws no grid), a ' +
      '`parent.F` where the line\'s grids name no single header, a `parent.F` or `previous.F` in a `settledWhen` (neither is ' +
      'bound there, so `expression-invalid` refuses it whatever it is compared with), a page with no row (a `home`, `utility` or list page, an app page with no `record` ' +
      'binding, a page drawn through `interfaceConfig.source`), a component nested under one that binds a row of ' +
      'its own, a form block bound to no object, a field the form re-declares (a form field entry\'s own ' +
      '`options` or `type`, a `customFields` member, an inline field in a section), the `visibleWhen` of a wizard\'s step (the wizard never reads it), a bare form view in `views[]`, a label that ' +
      'is also some option\'s value, a literal that is neither a label nor a value (a stored value may lie ' +
      'outside the options), a readonly field, a field whose options come from a shared picklist or that two ' +
      'object extensions both declare, a label holding a quote or a backslash, and a predicate in a dialect other ' +
      'than CEL. Write the option\'s value in place of the label.',
  ],
};

export const CONDITIONAL_FORMATTING_OPTION_LABEL_EXPLANATION: RuleExplanation = {
  rule: 'conditional-formatting-option-label',
  covers: 'why row formatting rules use option values',
  paragraphs: [
    'A select, radio, multiselect or checkboxes field stores the option\'s `value`, never its `label`, and the ' +
      'grid, the list and the board evaluate a list view\'s `conditionalFormatting` rules against each row as ' +
      'stored, the first rule that holds styling the row or card. A rule that compares the field with a quoted ' +
      'label (`record.status == \'Confirmed\'` where the option is `{ value: \'confirmed\', label: ' +
      '\'Confirmed\' }`) is false on every row, so it never styles one. Written with `!=` or a negated `in`, it ' +
      'is true on every row: it styles every row and no rule after it is ever reached.',
    'Reported in each `conditionalFormatting[].condition` of a view\'s list views (`list`, each `listViews` entry, ' +
      'and a flattened list view), of an object\'s own `listViews` and of an `object-grid`, `object-kanban` or `list-view` page block, against the ' +
      'options of the object the list view or block binds: a list view by its `data.object`, then the view\'s ' +
      '`objectName` or `object` (in an object\'s `listViews`, the object itself); a block by its ' +
      '`dataSource.object`, then its `objectName` (a `list-view` block: its `data.object`), and an `object-grid` ' +
      'by its own `data.object` before either. Only when the label is the comparand of that field: `F == \'L\'`, ' +
      '`F != \'L\'`, `\'L\' == F`, `\'L\' != F`, or a member of `F in [...]`, with `F` read as `record.F`. The ' +
      'membership spelling `\'L\' in F` on a multiselect or checkboxes field is not read.',
    'Not reported: a list view or block handed rows of its own, which are not the object\'s stored records (a ' +
      '`data.provider` of `value`, an `object-grid`\'s `staticData`, an `object-kanban`\'s `data` cards), a list ' +
      'view on any other provider that is not `object` (such as `schema`), which is simply not judged, ' +
      'a block bound to no object of its own, a label that is also some ' +
      'option\'s value, a literal that is neither a label nor a value (a stored value may lie outside the ' +
      'options), a readonly field, a field whose options come from a shared picklist or that two object ' +
      'extensions both declare, a label holding a quote or a backslash, and a predicate in a dialect other than ' +
      'CEL. Write the option\'s value in place of the label.',
  ],
};

export const FLOW_TIME_RELATIVE_SHADOWED_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-shadowed',
  covers: 'which trigger wins on a start with both',
  paragraphs: [
    'The engine picks one trigger per flow, in a fixed order: a `record-*` `triggerType` first, then a ' +
      '`config.timeRelative` descriptor, then a schedule. A start node carrying both a `record-*` token and a ' +
      'descriptor is therefore a record-change flow: the date sweep is never installed, and the flow runs only ' +
      'when someone writes a record.',
    'Keep the one you mean: remove `triggerType` for the date sweep, or remove `timeRelative` for the ' +
      'record-change trigger.',
  ],
};

export const FLOW_TIME_RELATIVE_KEY_MISPLACED_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-key-misplaced',
  covers: 'where a sweep reads its filter and cap',
  paragraphs: [
    'A time-relative sweep reads `filter` and `maxRecords` from inside its descriptor ' +
      '(`config.timeRelative.filter`, `config.timeRelative.maxRecords`). The start node\'s own `config` ' +
      'hands the sweep only its `schedule` and `condition`, so a `filter` written beside the descriptor ' +
      'narrows nothing (the flow runs for every record in the window, including those the filter meant to ' +
      'skip), and a `maxRecords` there caps nothing.',
    'Reported only when the descriptor does not carry the same key itself. Move the key inside the descriptor.',
  ],
};

export const FLOW_TIME_RELATIVE_DATE_FIELD_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-date-field-invalid',
  covers: 'what field a sweep can run on',
  paragraphs: [
    'A sweep selects the records whose `dateField` falls in a window of days, as a range query on that ' +
      'column. A field the swept object does not have, or one that is not a `date` or `datetime` field, ' +
      'matches no record, so the flow never runs.',
    'Judged only when this stack declares the swept object; an object it does not declare is ' +
      '`flow-trigger-unknown-object`\'s. The platform\'s own timestamp columns (`created_at`, `updated_at`) ' +
      'count as datetime fields.',
  ],
};

export const FLOW_SCHEDULE_TIMEZONE_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-schedule-timezone-missing',
  covers: 'which zone a cron hour runs in',
  paragraphs: [
    'A cron schedule fires at its hour in the zone `timezone` names, and with none it fires in UTC. An ' +
      'author who wants "every day at 9" for a team in another zone, and writes `0 9 * * *` with no zone, gets ' +
      '09:00 UTC; one who converts the hour to UTC by hand records the conversion nowhere, so the next reader ' +
      'takes the converted hour for the intended one.',
    'A warning: UTC may be the intent. Name the zone the hour is meant in, ' +
      '`{ type: \'cron\', expression: \'0 9 * * *\', timezone: \'Asia/Shanghai\' }`, or write `timezone: \'UTC\'` ' +
      'to say so. Read on schedule flows and on a time-relative sweep\'s cadence.',
  ],
};

export const FLOW_SUBFLOW_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'flow-subflow-unknown',
  covers: 'how a subflow step finds the flow it calls',
  paragraphs: [
    'A `subflow` or `map` step runs another flow by the name in `config.flowName`. When no flow has that ' +
      'name, the step fails on every run, and every run of the calling flow fails with it.',
    'On the CLI it is a warning: another installed package may ship the called flow, which this stack ' +
      'cannot see. At publish it is an error, judged against every flow the deployment holds: every ' +
      'installed package\'s flows (a disabled package\'s too), the stored flows in every state (a draft ' +
      'counts), the flows published in the same batch or installed in the same package, and the flows the ' +
      'automation engine holds. Save the called flow first, then publish the one that calls it.',
  ],
};

export const FLOW_NODE_WRITE_UNKNOWN_OPTION_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-write-unknown-option',
  covers: 'what a flow may write to a select field',
  paragraphs: [
    'A select field stores one of its options\' values. The record validator refuses a write of anything ' +
      'else (`invalid_option`), and a flow\'s create or update step hands its `fields` to that validator like ' +
      'any caller, so the step fails the run. The usual cause is the option\'s label written where its value ' +
      'belongs (`stage: \'Closed Lost\'` for `closed_lost`).',
    'Only literal values are judged; a CEL value envelope is evaluated at run time. Fields whose options come ' +
      'from a shared picklist, and `readonly` fields, are not judged.',
  ],
};

export const FLOW_NODE_WRITE_DATE_HELPER_TEXT_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-write-date-helper-text',
  covers: 'how a flow computes a date it writes',
  paragraphs: [
    'A plain string in a flow\'s `fields` is written as the text it spells. `due: \'today()\'` writes the ' +
      'seven characters `today()` to a date field, which the record validator refuses (`invalid_date`), so the ' +
      'step fails the run. A date helper is evaluated only inside a CEL value envelope: ' +
      '`{ dialect: \'cel\', source: \'isoDate(today())\' }` for a date, `isoDatetime(now())` for a datetime, ' +
      '`isoDate(daysFromNow(7))` for a day offset.',
  ],
};

export const FLOW_CREATE_UPDATE_PAIR_EXPLANATION: RuleExplanation = {
  rule: 'flow-create-update-pair',
  covers: 'one rule written as two flows',
  paragraphs: [
    'Two record-change flows on the same object, one started after create and one after update, that run ' +
      'the same steps are one rule written twice. The copies drift the first time only one of them is edited. ' +
      'One flow with `triggerType: \'record-after-write\'` runs on both events; on the create run `previous` ' +
      'is null, so its condition must allow that.',
    'A warning: both copies run as written. Judged on the CLI, where the stack holds both flows.',
  ],
};

export const FLOW_HTTP_TIMEOUT_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-http-timeout-missing',
  covers: 'why an http node needs a timeout',
  paragraphs: [
    'The `http` node arms a timer only when `config.timeoutMs` is a positive number (`0` arms none), and the ' +
      'engine races a node against its node-level `timeoutMs` only when that is positive. With neither, the call ' +
      'waits for as long as the transport does: an endpoint that never answers holds the run, and a flow ' +
      'triggered by a record save holds that save with it. A `durable: true` node is not reported: it hands the ' +
      'request to the HTTP outbox and does not wait on the endpoint.',
    'A warning, not an error: the run is held, not lost, and a slow endpoint may be expected. Set `timeoutMs` to ' +
      'the longest answer the flow should wait for, in milliseconds.',
  ],
};

export const STATE_MACHINE_NO_INITIAL_STATES_EXPLANATION: RuleExplanation = {
  rule: 'state-machine-no-initial-states',
  covers: 'why a state machine needs an entry guard',
  paragraphs: [
    'A `state_machine` validation\'s `transitions` judge UPDATES: from this state, a record may move to those. ' +
      'Nothing in them judges an insert, and a select field accepts any of its options on create, so without ' +
      '`initialStates` a record can be created already `approved` or `done` and skip the whole process. An ' +
      'empty `initialStates` list is the same as none: the engine reads it as no entry contract.',
    '`initialStates` lists the states a record may be created in, and the server refuses an insert in any ' +
      'other. Seed rows are exempt from the machine on purpose, so curated sample data can start mid-process. ' +
      'A machine with `active: false` is not run, so it is not reported.',
    'On an update, a state written onto an empty one is judged against `initialStates` too. A machine without ' +
      'them has nothing to judge that write by, so the server refuses emptying a set state: a transition to the ' +
      'empty value `\'\'` can never land. A machine that lists `\'\'` as a target is therefore reported whatever ' +
      'its `events`, an update-only machine included. An update-only machine with no `\'\'` target is not ' +
      'reported, because it never meets either case.',
  ],
};

export const ACTION_NO_OBJECT_BINDING_EXPLANATION: RuleExplanation = {
  rule: 'action-no-object-binding',
  covers: 'which actions need an objectName',
  paragraphs: [
    'Every action location is a surface of an object: its list toolbar, a list row, a record\'s header, menu, ' +
      'related list or section. A standalone action reaches them only through `objectName`, which folds it into ' +
      'that object\'s actions and keys its dispatch. Without it the action registers under the global scope and ' +
      'the button it declares renders nowhere. The handler itself still runs when called: an object-less action ' +
      'answers every object\'s action route, so only the placement is lost.',
    'An action written inside an object\'s own `actions` is bound by that object and is never reported. An ' +
      'action with no UI surface at all declares `locations: []`; one that omits `locations` is ' +
      '`action-no-placement`\'s question.',
  ],
};

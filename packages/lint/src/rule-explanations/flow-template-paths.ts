// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { UNPROVISIONED_ANCHOR_CAUSE, UNPROVISIONED_ANCHOR_REMEDY } from './shared.js';

// ── Flow template paths (`validate-flow-template-paths.ts`) ───────────────────

export const FLOW_TEMPLATE_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'flow-template-field-unprovisioned',
  covers: 'why a template hole on an unprovisioned anchor is empty',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A `{{ record.<anchor> }}` hole in a flow node\'s text — a notify title or body, an http body — on ' +
      'a flow triggered by such an object renders from the flow record, where the anchor carries no ' +
      'value: the hole renders an empty string on every run, and nothing reports it.',
    'Only the trigger root is judged: the injected columns are read off the start node\'s object, and ' +
      'a flow variable a `get_record` node binds has no counterpart. A CRUD node\'s `filter` operand is ' +
      'a value slot, not a template, and is not scanned. The rule is a warning because it cannot see ' +
      'the remote table, only that the platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

export const FLOW_TEMPLATE_LOOKUP_TRAVERSAL_EXPLANATION: RuleExplanation = {
  rule: 'flow-template-lookup-traversal',
  covers: 'why a lookup hop in a template renders empty',
  paragraphs: [
    'A flow record carries a relationship field (`lookup`, `master_detail`, `user` or `tree`) as its ' +
      'foreign-key id, a scalar, not as the related record, so a `{{ record.<lookup>.<field> }}` hole ' +
      'walks `.<field>` on a string id and renders an empty string at run time, with no error. The same ' +
      'holds for a record a `get_record` node reads into a flow variable. A trailing numeric segment ' +
      '(`{{ record.target_channels.0 }}`) indexes a `multiple` lookup and is not a hop, and a sub-path ' +
      'on any other field type is left alone.',
    'On the trigger root the start node can opt in: `config.expand` names relations (a string or a ' +
      'list), and the engine re-reads the triggering record with those relations expanded, one hop ' +
      'deep, as the run\'s identity, so the related object\'s record and field access rules apply as ' +
      'the run. A hop through a relation named there resolves and is not reported.',
    '`config.expand` is the start node\'s opt-in and covers the trigger record alone: a record read ' +
      'into a flow variable is never expanded, so the `fix:` line on a variable root does not ' +
      'prescribe it.',
    'To fix it, reference the foreign-key id itself (`{{ record.<lookup> }}`), project the related ' +
      'value onto this object with a formula field and reference that, read the related record with a ' +
      '`get_record` node and reference its fields, or — on the trigger root — add the relation to the ' +
      'start node\'s `config.expand`. The rule is a warning: the run completes, with a blank where the ' +
      'value should be.',
  ],
};

export const FLOW_TEMPLATE_LIST_CREATE_RECORD_EXPLANATION: RuleExplanation = {
  rule: 'flow-template-list-create-record',
  covers: 'why a list create has no `id` or `record` to read',
  paragraphs: [
    'A `create_record` node with a `collection` creates one record per item, so it answers how the list ' +
      'went and no single record: `total`, `created` and `refused` under its node id, and those with ' +
      '`ids` and `refusals` in its `outputVariable`. A `{{ <node>.id }}` or `{{ <node>.record.<field> }}` ' +
      'hole, right for the form that creates one record, reads nothing there and renders an empty string.',
    'To fix it, read one of the three counts, or name an `outputVariable` and read `ids`. A step that ' +
      'needs each created record goes over `ids` in a `loop`. The rule is an error: the presence of ' +
      '`collection` decides the answer, so the hole is empty on every run.',
  ],
};

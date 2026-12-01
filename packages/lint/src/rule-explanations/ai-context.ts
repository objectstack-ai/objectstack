// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { UNPROVISIONED_ANCHOR_CAUSE, UNPROVISIONED_ANCHOR_REMEDY } from './shared.js';

// ── Context packs (`validate-ai-context.ts`) ──

const AI_CONTEXT_PACK_SILENCE =
  'A warning, not a refusal: the pack loads and reads what resolves. `get_record_context` takes a name ' +
  'the published definition lacks out of its plan and says nothing about it (ADR-0160 D3), so a caller ' +
  'never learns what the author got wrong — which is why the author hears it here.';

export const AI_CONTEXT_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-object-unknown',
  covers: 'why a context pack must name objects the stack defines',
  paragraphs: [
    'A context pack (`aiContexts`, ADR-0160) names a root `object` and the child objects of its `related` ' +
      'lists. An object this stack does not define is read by nobody: a pack rooted on it is never selected ' +
      'for a record the app has, and a related list on it is never read.',
    'Name an object the stack defines (check the spelling), or remove the entry. A `sys_*` object is the ' +
      'platform\'s and is not judged here.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

export const AI_CONTEXT_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-field-unknown',
  covers: 'why each field a context pack lists must exist on its object',
  paragraphs: [
    'A pack lists the root\'s `fields`, each related list\'s `fields`, and a `body.field`; a related list\'s ' +
      '`where` and `orderBy` name fields too. A name the object does not define is left out of every answer: ' +
      'the assistant reads less about the record than the pack says. In a `where` or `orderBy` the whole list ' +
      'is left out, since a filter or an order is never read with one of its fields removed.',
    'Defined means declared in the object\'s `fields` or injected by the platform: the system columns it ' +
      'adds without the author declaring them (`owner_id`, `created_at`, `created_by` and the rest) are ' +
      'fields of the published definition `get_record_context` reads, so a pack naming one is not reported. ' +
      'A column the platform does not inject on that object is still unknown: for example `owner_id` ' +
      'under `ownership: \'org\'`, or any of them under `systemFields: false`. On an ' +
      '`external` object an injected column resolves but has no storage; that is ' +
      '`ai-context-field-unprovisioned`.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

export const AI_CONTEXT_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-field-unprovisioned',
  covers: 'why a context pack reads nothing of an external anchor',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A context pack naming such an anchor reads a column that holds nothing, at the cost the message ' +
      'names for its position: in the root\'s or a related list\'s `fields` the answer carries it empty on ' +
      'every record; as `body.field` the answer carries no body; in a related list\'s `where`, or as the ' +
      'reference field that links the list to its root, the condition can never match a real value (on ' +
      'SQLite it degrades to constant-false) and the list reads no rows; in its `orderBy` the order finds ' +
      'no column, so the list is read in an arbitrary order and its row cap keeps an arbitrary slice.',
    'Only a name that resolved BECAUSE it is injected is judged: an author-declared column of the same ' +
      'name is one the author vouches for. A name the object does not define at all is ' +
      '`ai-context-field-unknown`. A warning, because the rule cannot see the remote table, only that the ' +
      'platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
    AI_CONTEXT_PACK_SILENCE,
  ],
};

export const AI_CONTEXT_RELATED_LINK_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-related-link-unknown',
  covers: 'how a related list of a context pack finds its rows',
  paragraphs: [
    'A related list reads the child records whose reference field points at the root record, one level ' +
      'deep. `field` names that reference field; omitted, the child\'s one reference field to the root is ' +
      'used. A `field` that is not such a reference, a child with none, or a child with several and no ' +
      '`field`, leaves the list unread.',
    'Name the child\'s reference field to the root in `field`.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

export const AI_CONTEXT_BODY_NOT_LONG_TEXT_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-body-not-long-text',
  covers: 'which fields a context pack may read as a body',
  paragraphs: [
    'A pack\'s `body` is the one long-text field read whole, as an outline of its headings, or one section by ' +
      'anchor. Only `textarea`, `markdown`, `html` and `richtext` fields are read as a body; any other field ' +
      'named there is not read, and the answer carries no body.',
    'Name a long-text field as the body, or list the field in `fields` instead.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

export const AI_CONTEXT_SORT_FIELD_UNSORTABLE_EXPLANATION: RuleExplanation = {
  rule: 'ai-context-sort-field-unsortable',
  covers: 'which fields may order a related list of a context pack',
  paragraphs: [
    'A related list\'s `orderBy` runs in the one query that reads the list. A field the object does not offer as ' +
      'a sort, a formula (computed on read, no column to order by) or a field whose author declared ' +
      '`sortable: false`, is refused by the record doors (`INVALID_SORT`), so `get_record_context` leaves the whole ' +
      'list out of every answer rather than read it in another order.',
    'Order the list by a field that is offered as a sort, or remove the field from `orderBy`.',
    AI_CONTEXT_PACK_SILENCE,
  ],
};

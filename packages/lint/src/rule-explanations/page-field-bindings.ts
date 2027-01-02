// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { UNPROVISIONED_ANCHOR_CAUSE, UNPROVISIONED_ANCHOR_REMEDY } from './shared.js';

// ── Page field bindings (`validate-page-field-bindings.ts`) ──────────────────

export const PAGE_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'page-field-unknown',
  covers: 'how a page binding names a field',
  paragraphs: [
    'A page component binds fields by name, and each name must match one of the bound object\'s ' +
      'declared fields (declared includes fields an `objectExtensions` entry of the same artifact ' +
      'adds), or a system field, exactly: a misspelt or renamed field resolves to nothing, ' +
      'at the cost the message names.',
    'It is an error where the block\'s own read names the field: a grid, list or related-list column, ' +
      'any `filter` (the block\'s, its `dataSource.filter`, a list page\'s `filterBy`), a grid\'s grouping, ' +
      'group totals, column footer and `searchableFields`, a metric\'s aggregate, the tab ' +
      'filters of a kanban, calendar, gantt, timeline, gallery, map, timesheet or tree list, and of a list page, whose ' +
      '`userFilters.element` is `tabs`, the same filters and the `searchableFields` of a grid list on a page that groups its rows ' +
      '(a warning for both in one that does not group, which shows no tabs and no search box, and for the `searchableFields` ' +
      'of one with `userActions.search: false`), and the relationship field a related list, line panel, reference rail or ' +
      'editing master-detail form reads by. The server answers an unknown name there with ' +
      '`400 INVALID_FIELD`, so the block shows an error and no records, and the page save is refused. It is a ' +
      'warning where only the renderer looks the name up (a card title, a lane, a calendar or map binding, a ' +
      'form field, a highlight): the block still draws, with nothing in that place. It is also a warning on the ' +
      'fields a master-detail form or a line panel only saves its lines by (`relationshipField` of the ' +
      '`details` entry of a form that creates, `totalField`): the block opens, but a save with lines in it fails. The field a section ' +
      'heading counts (`count.field`) is an error in the command line checks and a warning at the page save.',
    'To fix it, correct the name (the `fix:` line names the nearest declared field when one is ' +
      'close) or add the field to the object. Not judged here: a dotted relationship path ' +
      '(`account.name`), which the query engine resolves, an object this stack does not define, rows ' +
      'written into the page itself, and a control a form defines inline by `name`.',
  ],
};

export const PAGE_SECTION_COUNT_NOT_MULTI_VALUE_EXPLANATION: RuleExplanation = {
  rule: 'page-section-count-not-multi-value',
  covers: 'which fields a section heading can count',
  paragraphs: [
    'A section heading\'s `{{ count }}` counts the values of the field the section is bound to. On a ' +
      'single-value field it can only ever read 0 or 1: a number that looks like a count and is not one. ' +
      '`os validate`, `os lint` and `os build` report it as an error; a page save returns it as a warning, ' +
      'because the section still draws.',
    'A multi-value field is `multiselect`, `checkboxes` or `tags`, or a `select`, `lookup`, `user`, ' +
      '`file` or `image` field declared with `multiple: true`. Count one of those; to show a single ' +
      'value, list the field in the section\'s `fields` instead. Not reported: a dotted relationship ' +
      'path, or a field whose type this stack cannot resolve.',
  ],
};

export const PAGE_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'page-field-unprovisioned',
  covers: 'why a page binding on an unprovisioned anchor is blank',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A page component that binds such an anchor reads a column that holds nothing, at the cost the ' +
      'message names for its position: a display binding renders blank on every record, a query ' +
      'predicate can never match a real value (on SQLite it degrades to constant-false and the ' +
      'surface reads as "there is no data"), and a field a section heading counts reads 0 on every ' +
      'record. A `kind: \'react\'` page\'s blocks are judged the same way, under the same id.',
    'Only a name that resolved BECAUSE it is injected is judged — an author-declared column of the ' +
      'same name is one the author vouches for — and a dotted relationship path is not judged. The rule ' +
      'is a warning in every position, the query one included, where a genuinely missing field is an ' +
      'error: it cannot see the remote table, only that the platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

/**
 * What a section's `group` reference is, the half the two section-group ids
 * (`page-section-group-unknown`, `form-section-group-unknown`) share. Their
 * one-line `fix:` comes from one helper, `checkSectionGroupRefs()`.
 */
const SECTION_GROUP_REFERENCE: readonly string[] = [
  'A layout section may name one of its object\'s declared field groups instead of listing its ' +
    'members: `{ group: \'contact_info\' }`. The section then inherits its members and presentation ' +
    'from the object\'s `fieldGroups` entry with that key (ADR-0085 §5). A section either names a ' +
    'group or enumerates `fields`, never both, so a key that matches no declared group leaves it with ' +
    'no members, and the whole section silently does not render.',
  'The key is judged against the groups the bound object DECLARES (`fieldGroups[].key`), not the ' +
    'ones the layout derives: a declared group no visible field joins is a different question. An ' +
    'object this stack does not define is not judged. The rule is a warning: the section is missing ' +
    'on screen, and no query reads the key.',
  'To fix it, correct the key (the `fix:` line names the nearest declared group when one is close), ' +
    'or declare the group on the object — `fieldGroups: [{ key, label }]` — and set `group` to that ' +
    'key on each field that belongs in it: membership is declared on the FIELD, never on the group. ' +
    'An object with no field groups yet can take the members as the section\'s `fields` list instead.',
];

export const PAGE_SECTION_GROUP_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'page-section-group-unknown',
  covers: 'how a page section inherits a field group',
  paragraphs: [
    ...SECTION_GROUP_REFERENCE,
    'On a page the reference is a `record:details` section\'s `group`, resolved against the object ' +
      'the component binds (its `dataSource.object`, then `properties.object`, then the binding it ' +
      'inherits from its container, then the page\'s `object`).',
    'A `record:details` section `{ group: \'*\' }` names no group: it draws the groups no other ' +
      'section names, then the ungrouped fields, so it is never reported.',
  ],
};

export const FORM_SECTION_GROUP_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'form-section-group-unknown',
  covers: 'how a form section inherits a field group',
  paragraphs: [
    ...SECTION_GROUP_REFERENCE,
    'On a form the reference is a section\'s `group`, in `sections` and in the legacy `groups` ' +
      'alias alike, resolved against the object the form binds: a `forms:` item\'s own `object` ' +
      '(or `objectName` / `data.object`).',
  ],
};

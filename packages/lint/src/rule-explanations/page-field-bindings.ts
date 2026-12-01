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
    'To fix it, correct the name (the `fix:` line names the nearest declared field when one is ' +
      'close) or add the field to the object. Not judged here: a dotted relationship path ' +
      '(`account.name`), which the query engine resolves, and an object this stack does not define.',
  ],
};

export const PAGE_SECTION_COUNT_NOT_MULTI_VALUE_EXPLANATION: RuleExplanation = {
  rule: 'page-section-count-not-multi-value',
  covers: 'which fields a section heading can count',
  paragraphs: [
    'A section heading\'s `{{ count }}` counts the values of the field the section is bound to. On a ' +
      'single-value field it can only ever read 0 or 1: a number that looks like a count and is not one.',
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
  ],
};

export const FORM_SECTION_GROUP_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'form-section-group-unknown',
  covers: 'how a form section inherits a field group',
  paragraphs: [
    ...SECTION_GROUP_REFERENCE,
    'On a form view the reference is a section\'s `group`, in `sections` and in the legacy `groups` ' +
      'alias alike, resolved against the object the form binds (its own `objectName`, `object` or ' +
      '`data.object`, else its container\'s, else the container\'s list binding).',
  ],
};

export const FORM_VIEW_INTERNAL_NOT_LOADED_EXPLANATION: RuleExplanation = {
  rule: 'form-view-internal-not-loaded',
  covers: 'why an internal create or edit form no longer loads',
  paragraphs: [
    'The Console\'s record create and edit surfaces — the create dialog, the full-page create, a create ' +
      'or edit an action opens, and the edit dialog — lay a record out by its object\'s field groups ' +
      '(`fieldGroups`) and follow the rules declared on its fields: `required`, `requiredWhen`, ' +
      '`visibleWhen`, `readonlyWhen`, and `showOnCreate` for a field a create should not ask for. They no ' +
      'longer load an object\'s internal form view, so its sections, tabs, wizard steps, subforms, ' +
      '`modalSize`, `buttons`, `layout` and `defaults` steer nothing.',
    'The forms reported are the ones those surfaces used to load: a view container\'s default `form`, ' +
      'its `formViews.default` and `formViews.create`, and a stored form view item that is the default ' +
      '(`isDefault`) or is named `<object>.create`. A form shared publicly (`sharing.enabled: true`) keeps ' +
      'loading at its own link and is never reported; neither is a form view under any other name, which ' +
      'an action of type `form` opens by that name. Nor is a default or create form that an action of type ' +
      '`form` opens by name: its `target` equals the name the form is served under (`<object>.form` for a ' +
      'container\'s default form, `<object>.create` for its `formViews.create`), so it keeps loading there.',
    'The rule is a warning: the declared form still parses, installs and runs, and changes nothing. To ' +
      'clear it, move the sections into the object\'s field groups, put each required and show/hide rule ' +
      'on its field (a create-time default goes on the field\'s `defaultValue`), and delete the form.',
  ],
};

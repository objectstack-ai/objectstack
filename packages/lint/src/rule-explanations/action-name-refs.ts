// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Name-bound action references (`validate-action-name-refs.ts`) ──────────

export const ACTION_NAME_UNDEFINED_EXPLANATION: RuleExplanation = {
  rule: 'action-name-undefined',
  covers: 'which surfaces bind an action by name, and how it resolves',
  paragraphs: [
    // The surfaces are held to the rule by its test, each fired.
    'These surfaces bind an action by NAME rather than by its `locations`, each through a plain ' +
      'string the schema cannot check: a list view\'s `rowActions` and each ' +
      '`bulkActionDefs` entry with `execution: \'aggregate\'` (on a view\'s default `list`, each ' +
      '`listViews` entry, and an object\'s own `listViews`); a `record:quick_actions` component\'s ' +
      '`actionNames`; a `record:alert` call-to-action (`action.actionName`); a `page:header`\'s ' +
      '`actions`; a `record:related_list`\'s `actions`; the `action` of a `row-table` `rowActions` ' +
      'entry with `type: \'object_action\'`; an `action` nav entry\'s ' +
      '`actionDef.actionName`; and an `object` nav entry\'s deep-link `runAction`.',
    'A name resolves when any action in the stack carries it: a `stack.actions` entry or an entry ' +
      'of any object\'s `actions`. The runtime ships no built-in action names (`list` and ' +
      '`record_row` are locations, not actions), so a name that resolves nowhere is dead: most ' +
      'surfaces draw a button that does nothing when clicked, the alert drops its call-to-action ' +
      'without a word, and the header draws no button, with only a browser-console warning. An ' +
      'error: there is no cross-package escape to soften it with, and an action another installed ' +
      'package contributes is the one legitimate miss.',
    'To fix a miss, define the action — a `stack.actions` entry or an entry of the object\'s `actions` — ' +
      'placed where the surface looks for it, or remove the reference. A `page:header` draws only actions ' +
      'placed at `record` or `record_page`, so a header action needs one of the two in its ' +
      '`locations`; an aggregate `bulkActionDefs` entry and an alert\'s call-to-action place an action ' +
      'by name, with no `locations` entry.',
    // The drawn locations are held to the rule by its test, over every location.
    'A `record:related_list` is the exception, and resolves the way its renderer does: against the ' +
      'RELATED object\'s own actions (written on it, or a `stack.actions` entry bound to it by ' +
      '`objectName`), never the page\'s object or a global action, and only an action placed at a ' +
      'location the list draws (`list` as a header button, `record`, `record_row` and `record_related` ' +
      'as a row-menu item): naming it in `actions` is not a placement. An id that misses either test ' +
      'draws no button, only a refusal notice above the list. So define the action on the related ' +
      'object (in its `actions`, or in `stack.actions` with `objectName` naming it) with one of those ' +
      'locations, or name one of the related object\'s own actions; ignore the error only if another ' +
      'installed package binds the action to that object. A related object this stack does not ' +
      'define is not judged: its actions live in another package.',
    'A `row-table` row action of `type: \'object_action\'` resolves against the object it names in ' +
      '`object`, in the same way: its own actions, or a `stack.actions` entry bound to it by ' +
      '`objectName`, whatever their `locations`. A miss means no row offers the entry. On a ' +
      'platform object the stack does not define, such as `sys_invitation`, the name resolves ' +
      'against the actions the platform declares on it and those the stack binds to it; a miss is a ' +
      'warning, because another installed package may bind an action to that object too. For any ' +
      'other object this stack does not define, one the cloud runtime provides included, an ' +
      'information line says the name was not checked: its actions live in a package this run ' +
      'cannot see. That line fails no run, `--strict` ' +
      'included. Saving a page over the metadata API checks this name too, against the objects the ' +
      'server holds, and reports a miss as a warning: the action may be published in the same batch ' +
      'as the page.',
    'Not judged elsewhere: whether a view\'s action belongs to the view\'s own object, and whether ' +
      'it declares the location the surface filters on. Both are real but distinct questions: only ' +
      'the related list answers both, and a `row-table` row action the first.',
  ],
};

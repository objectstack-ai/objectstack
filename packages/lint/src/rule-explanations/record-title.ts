// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Record titles (`validate-record-title.ts`) ──────────────────────────────

export const TITLE_FORMAT_RETIRED_EXPLANATION: RuleExplanation = {
  rule: 'title-format-retired',
  covers: 'why titleFormat is retired, and what replaces it',
  paragraphs: [
    'ADR-0079 makes a record\'s title a structural invariant: every object resolves one primary ' +
      'title from a real field, the one `nameField` points at (`displayNameField` is its deprecated ' +
      'alias), or one derived from the object\'s fields. `titleFormat` is a render-only template: the ' +
      'server can neither return the title it draws nor query by it, the shared title predicate ' +
      '(`objectTitleCompleteness`) never reads it, and an explicit `nameField` takes precedence over it.',
    'For a single-field title, set `nameField` to that field. A composite title that must be queried ' +
      '(matched by an import, sorted, searched) is a stored computed field: a non-formula field, such as ' +
      'a `text` field, that declares an `expression`, which the engine computes and stores on every ' +
      'write; point `nameField` at it. A formula with `returnType: \'text\'` is title-eligible too and ' +
      'stays legal for a title shown for display only: its value is computed on read and stored nowhere, ' +
      'so a sort by it is refused, search never reaches it, and an import cannot match a lookup cell ' +
      'against it. Then drop `titleFormat`: an object definition that declares it is refused at the ' +
      'metadata save gate (an active save, a draft promotion, a restore) and by `os validate`, ' +
      '`os build` and `os lint`.',
    'An error, not a warning, though the schema still parses the key: a stored object that carries it ' +
      'keeps loading and reading, and is refused only when it is next saved or validated. A draft ' +
      'save passes; its publish is refused.',
  ],
};

export const TITLE_UNRESOLVABLE_EXPLANATION: RuleExplanation = {
  rule: 'title-unresolvable',
  covers: 'how a record title resolves, and its fallback',
  paragraphs: [
    // The eligible types are held to the spec's `TITLE_ELIGIBLE_TYPES` by the rule's test.
    'A record\'s title resolves from the object\'s `nameField` pointer (or the deprecated ' +
      '`displayNameField`), else by derivation from a title-eligible field: a `text`, `textarea`, ' +
      '`email`, `url`, `markdown`, `html` or `richtext` field, or a `formula` whose `returnType` is ' +
      '`text`, a field named like a title (`name`, `title`, `subject`, …) first. This finding means ' +
      'neither exists: no pointer and nothing to derive one from (`objectTitleCompleteness` answers ' +
      '`none`), so records have no meaningful name.',
    'A warning, not an error: the runtime still auto-provisions a primary and falls back to a stable ' +
      '`Record #ID` floor, so a green build never ships a title-less object. An explicit title is far ' +
      'more useful to every surface that names the record.',
  ],
};

/** What `validate-record-page-header.ts` cannot read (both of its entries write it out). */
const RECORD_PAGE_HEADER_LIMITS =
  'What it cannot see: an action\'s `visible` / `enabled` predicates and the user\'s permissions, which can ' +
  'hide the first action on one record and not another; actions another installed package attaches to the ' +
  'object, which the standard page draws and this stack does not declare; and the served declaration order ' +
  'itself, estimated as the object\'s own `actions` and then the stack\'s `actions` bound to it by ' +
  '`objectName`, in source order. So it can miss a disagreement, and can name one the runtime would hide. A ' +
  'header naming an action this stack does not declare on the object is not judged. Print pages, slotted ' +
  'pages, html and react pages, and record pages bound to no declared object are not judged either.';

export const RECORD_PAGE_HEADER_TITLE_DIFFERS_EXPLANATION: RuleExplanation = {
  rule: 'record-page-header-title-differs',
  covers: 'why one record shows two titles',
  paragraphs: [
    'An object\'s hand-written full record page (`type: \'record\'`, `kind: \'full\'`) is drawn on the ' +
      'desktop full page only. On a phone, in the side drawer a list opens, in a split pane and in an ' +
      'interface page\'s preview the record draws the platform\'s standard page, built from the object, and ' +
      'that page titles the record by the object\'s name field (`nameField`, else the derived title field), ' +
      'the name every list, search result and lookup shows too. A `page:header` `title` that is anything but ' +
      'exactly that field\'s `{field}` token titles the same record differently on the full page.',
    'The title has one declaration point, the object. Delete the header\'s `title` (it then derives from ' +
      'the record), or change `nameField` to rename the record everywhere. A header that should read ' +
      'differently on every surface belongs in a `kind: \'slotted\'` page\'s `header` slot, which the ' +
      'standard page draws everywhere. A warning: the page renders as written.',
    RECORD_PAGE_HEADER_LIMITS,
  ],
};

export const RECORD_PAGE_HEADER_ACTIONS_DIFFER_EXPLANATION: RuleExplanation = {
  rule: 'record-page-header-actions-differ',
  covers: 'why one record shows two primary buttons',
  paragraphs: [
    'Both record headers sort their actions with one rule: `order` ascending (unset is 0), then ' +
      '`variant: \'primary\'`, then their incoming order; the primary button is the first action declaring ' +
      '`variant: \'primary\'`, else the first button. The incoming order is where the two pages differ: the ' +
      'full page takes it from the header\'s `actions` list, the standard page (phone, drawer, preview) from ' +
      'the object\'s action declaration order, and the standard page draws every action placed at ' +
      '`record` or `record_page`, listed or not. This finding means the two give a different primary ' +
      'button, or the listed actions in a different order.',
    'The order has one declaration point, the actions. Give each an `order` (lower first) and the main one ' +
      '`variant: \'primary\'`, and both pages sort alike; the header\'s list then only chooses which actions ' +
      'the full page draws. A warning: the page renders as written.',
    RECORD_PAGE_HEADER_LIMITS,
  ],
};

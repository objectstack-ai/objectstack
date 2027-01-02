// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Visibility predicates (`validate-visibility-predicates.ts`) ────────────
// When a predicate cannot evaluate, the console renders a form section or field
// as if it had none (it falls OPEN) and hides a page component from every viewer
// (it falls CLOSED); every entry below is a way to reach that outcome.

export const VISIBILITY_ROOT_MISLAYERED_EXPLANATION: RuleExplanation = {
  rule: 'visibility-root-mislayered',
  covers: 'which root each surface binds',
  paragraphs: [
    'ADR-0089 D3 binds a different root on each layer. A runtime view or page surface binds the live ' +
      'record as `record`, plus `current_user` (and page state as `page.VAR` on a page component); a ' +
      'metadata-editing form — a `*.metadata-form.ts` module or a schema-bound form view — binds the row under ' +
      'edit as `data`.',
    'A predicate rooted at the other layer\'s namespace never matches: a form section or field ' +
      'then renders unconditionally, and a page component is hidden from every viewer. The rule is a warning rather than an error because the root is at least a ' +
      'namespace some surface binds.',
  ],
};

export const VISIBILITY_PREDICATE_OVER_BUDGET_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-over-budget',
  covers: 'why an oversized predicate never evaluates',
  paragraphs: [
    'The canonical CEL front end enforces the platform\'s parse budgets (`maxAstNodes`, ' +
      '`maxListElements` and the rest). A predicate that is valid CEL but overruns one is refused, so it ' +
      'can never evaluate. On a form section or field the console falls OPEN: the element renders ' +
      'unconditionally and looks exactly like one with no predicate at all. A page component falls ' +
      'CLOSED: it is hidden from every viewer. Both are the console\'s settled behaviour, so ' +
      'this error is the only signal.',
    'It is a SIZE fault, not a dialect mistake, so re-spelling the predicate will not fix it. Collapse ' +
      'a long `record.f == \'a\' || record.f == \'b\'` chain into one `record.f in [\'a\', \'b\']`, which is ' +
      'far fewer AST nodes (`maxListElements` is 64, so a very large set needs the next option), or ' +
      'precompute the heavy part into a formula or roll-up field and test that one field. The finding ' +
      'does not echo the predicate; its `path` locates it. A metadata-editing form edits no record, so there ' +
      'the one rewrite is the shorter predicate, `data.f in [\'a\', \'b\']`.',
    'Logic genuinely this large is not element visibility: compute it once on the record rather than ' +
      're-deriving it in every predicate that needs it.',
    'An app navigation entry\'s `visible` is judged the same way, and there the cost is the opposite ' +
      'one: the console\'s navigation gate falls CLOSED, so an entry whose predicate is over budget is ' +
      'hidden from every viewer, its author included. A navigation entry binds no `record`, so the ' +
      'rewrite is a smaller predicate over the viewer: collapse a chain of `\'a\' in current_user.positions` ' +
      'tests into one `current_user.positions.exists(p, p in [\'a\', \'b\'])`, or gate the entry on one ' +
      'permission check such as `current_user.can(\'OBJECT\', \'read\')`.',
  ],
};

export const VISIBILITY_PREDICATE_SYNTAX_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-syntax',
  covers: 'why a predicate that does not parse is an error',
  paragraphs: [
    'Visibility predicates are bare CEL. A predicate the canonical front end does not parse can never ' +
      'evaluate. On a form section or field the console falls OPEN: the element renders unconditionally ' +
      'and looks exactly like one with no predicate at all. A page component falls CLOSED: it is hidden ' +
      'from every viewer. Both are the console\'s settled behaviour. Every other ' +
      'predicate surface already gates a syntax fault (ADR-0032), so this one does too.',
    'An app navigation entry\'s `visible` is judged the same way, and there the cost is the opposite ' +
      'one: the console\'s navigation gate falls CLOSED, so an entry whose predicate does not parse is ' +
      'hidden from every viewer, its author included. A size overrun there is ' +
      '`visibility-predicate-over-budget`, and a condition that parses but can never evaluate is ' +
      '`visibility-predicate-type-fault`, `visibility-predicate-unknown-function` or ' +
      '`visibility-predicate-has-argument`. A navigation entry binds `current_user`, `user`, ' +
      '`features` and the rest of the shell\'s roots rather than `record`, so the reference checks a page ' +
      'predicate gets do not apply to it.',
    'The `visibleWhen` of one tab of a `page:tabs` is judged too: the console hides that tab from every viewer. ' +
      'A tab over the size limit is `page-predicate-over-budget`. The names a tab reads are not judged, because a ' +
      'tab also reads the record\'s fields without a prefix.',
    'Spellings from other languages do not parse: write `==` (not `===`), `!=` (not `!==` or `<>`), ' +
      '`&&` (not `and`), `||` (not `or`), `!` (not `not`). A predicate that is flawless CEL but too ' +
      'large is `visibility-predicate-over-budget` instead.',
  ],
};

export const VISIBILITY_PREDICATE_UNKNOWN_FUNCTION_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-unknown-function',
  covers: 'what a call to an unregistered function does',
  paragraphs: [
    'The predicate parses, so nothing else reports it, and it faults the moment it is evaluated. On a ' +
      'form section or field the console falls OPEN and the element renders unconditionally, exactly ' +
      'like one carrying no predicate at all. A page component falls CLOSED: it is hidden from every ' +
      'viewer. On an action surface — evaluated with ' +
      '`throwOnError: true` — it falls CLOSED and the action disappears for EVERY user, including one ' +
      'who holds the grant, leaving one deduped `console.warn` as the only signal.',
    'The finding quotes the engine\'s own wording and offers no "did you mean": the nearest name is ' +
      'often an unrelated function. It is a NAME fault, so re-spelling the predicate will not fix it. ' +
      'The callable names advertised for authoring are the `functions` list `introspectScope` returns ' +
      '(`CEL_STDLIB_FUNCTIONS`); pick one of those, or precompute the value into a formula field on the ' +
      'object and test that field. A metadata-editing form reads no function at all: compare a field with a ' +
      'literal there, `data.type == \'grid\'` or `data.type in [\'grid\', \'list\']`.',
    'An app navigation entry\'s `visible` is judged the same way. Its gate falls CLOSED too: the entry is ' +
      'hidden from every viewer. So is one tab of a `page:tabs`.',
  ],
};

export const VISIBILITY_PREDICATE_HAS_ARGUMENT_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-has-argument',
  covers: 'what `has()` accepts as its argument',
  paragraphs: [
    'CEL defines the macro in one form, `has(e.f)`: a presence test on field `f` of whatever `e` ' +
      'evaluates to, where `f` is a plain field name written after a dot. Any other argument — a name ' +
      'alone (`has(status)`), an index as the last step (`has(record.items[0])`), a call, a literal or ' +
      'an operator — is refused by the engine as `has() invalid argument` on every evaluation, whatever ' +
      'the record holds. On a form section or field the console then falls OPEN and the element ' +
      'renders unconditionally, exactly like one carrying no predicate at all. A page component falls ' +
      'CLOSED: it is hidden from every viewer.',
    'Write the test the definition admits: `has(record.status)` or `\'status\' in record` for a field, ' +
      'and `size(record.items) > 0` to ask whether a list has a first element. `has()` over a selection whose receiver is indexed or called, such as ' +
      '`has(record.items[0].name)`, is accepted.',
    'A metadata-editing form is the exception. The console reads its conditions with a small reader of its ' +
      'own, which knows no `has()`, no `size()`, no index and no `\'status\' in data`, and shows the element ' +
      'when it meets one. Write `data.status != null` there: it is false while the field is missing or null.',
    'An app navigation entry\'s `visible` is judged the same way, and there the entry is hidden from every ' +
      'viewer. It binds no `record`: `has(data.total)` tests a field of what its `dataSource` reads. One tab of a ' +
      '`page:tabs` is judged as the component is, and that tab is hidden from every viewer.',
  ],
};

export const VISIBILITY_PREDICATE_TYPE_FAULT_EXPLANATION: RuleExplanation = {
  rule: 'visibility-predicate-type-fault',
  covers: 'a display condition whose value types do not fit together',
  paragraphs: [
    'The condition parses, but the engine refuses it on every evaluation because two kinds of value in it ' +
      'do not fit together: a number added to a text (`1 + "x" > 2`), a list with mixed members, two ' +
      'outcomes of a `? :` of different types, a bare field name that is also a type name ' +
      '(`type == \'grid\'`), or an optional read used as a value (`record.?total > 1`). No record and no ' +
      'viewer make it evaluate.',
    'It is judged on a page component\'s, a form section\'s and a form field\'s `visibleWhen` on a form ' +
      'bound to an object, on one tab of a `page:tabs`, and on an app navigation entry\'s `visible`. The console hides a page component, ' +
      'a tab or a navigation entry whose condition cannot be evaluated from everyone, and shows a form section or field to everyone.',
    'The finding quotes the engine\'s own words. Compare values of one type. For a field that may be missing, ' +
      'write a plain read behind a guard: `has(record.total) && record.total != null && record.total > 1` ' +
      '(`data` in place of `record` for what a navigation entry\'s `dataSource` reads).',
    'Only what is certain from the text is reported. A fault that depends on a value, such as a field that ' +
      'is null on one record, is not.',
    'A function handed an optional read with no default is reported too: `isBlank(record.?a)`. The call fails ' +
      'wherever it is reached. The condition around it may still answer for some records, as ' +
      '`has(record.a) || isBlank(record.?a)` does where the field is there, and it is refused all the same. Give ' +
      'the read a default, `isBlank(record.?a.orValue(null))`, or write the plain read, `isBlank(record.a)`, where ' +
      'the record always carries the key.',
  ],
};

export const VISIBILITY_PAGE_VARIABLE_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'visibility-page-variable-undeclared',
  covers: 'which page variables a page predicate can read',
  paragraphs: [
    'On a page component `page` holds the page\'s own variables and nothing else: the console seeds it ' +
      'from the page\'s `variables` declarations, and the only things that write it — an element bound ' +
      'by a declaration\'s `source`, and a dashboard\'s filter bar — write declared names. So ' +
      '`page.NAME` for a `NAME` no declaration carries is never there: the predicate cannot evaluate and ' +
      'the component is hidden from every viewer.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Declare the variable ' +
      'in the page\'s `variables`, or correct the name to one the page declares (names are compared ' +
      'exactly, case included). A predicate that reads through an index (`page[\'x\']`) is not judged.',
  ],
};

export const VISIBILITY_BARE_IDENTIFIER_EXPLANATION: RuleExplanation = {
  rule: 'visibility-bare-identifier',
  covers: 'why every value is read through a namespace',
  paragraphs: [
    'On a visibility surface values are bound under a namespace — `record` and `current_user` on a ' +
      'runtime view or page (plus `page.VAR` on a page component), `data` on a metadata-editing form — ' +
      'and never flattened to top level. A bare identifier, or a path through a namespace no binding ' +
      'provides, resolves to nothing, so the predicate can never evaluate. On a form section or field ' +
      'the console falls OPEN: the element renders unconditionally and looks exactly like one with no predicate at all, ' +
      'and a page component falls CLOSED: it is hidden from every viewer ' +
      '(both are the console\'s settled behaviour).',
    'There is no reading of the metadata under which it was going to work, so the rule is an error. ' +
      'One position is exempt: a bare word on the right of `==` or `!=` on a metadata-editing form, ' +
      'which the console parses as a literal (a path there is `predicate-rhs-path-shaped`\'s finding).',
  ],
};

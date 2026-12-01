// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Page variables (`validate-page-variables.ts`) ───────────────────────────

export const PAGE_VARIABLE_NAME_DUPLICATE_EXPLANATION: RuleExplanation = {
  rule: 'page-variable-name-duplicate',
  covers: 'why a page variable name may be declared only once',
  paragraphs: [
    'A page variable is page-local state that predicates read as `page.NAME` and an element writes ' +
      'through its `source` binding. The console seeds the page\'s variable store from the declarations ' +
      'in order, so a second declaration of the same name silently replaces the first: the first one\'s ' +
      '`type` and `defaultValue` are gone, and nothing says so.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Rename one of the two ' +
      'or remove the duplicate. A stored page keeps loading and serving; only its next save is judged.',
  ],
};

export const PAGE_VARIABLE_NAME_EMPTY_EXPLANATION: RuleExplanation = {
  rule: 'page-variable-name-empty',
  covers: 'why a page variable needs a name',
  paragraphs: [
    'A page variable is reached only by its name: predicates read it as `page.NAME`, and an element ' +
      'writes it through its `source` binding. A declaration whose name is empty or blank can be neither ' +
      'read nor written, so it is a declaration that does nothing while looking like one that works.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Name the variable or ' +
      'remove the entry.',
  ],
};

export const PAGE_VARIABLE_DEFAULT_TYPE_EXPLANATION: RuleExplanation = {
  rule: 'page-variable-default-type',
  covers: 'which `defaultValue` each page variable type admits',
  paragraphs: [
    'A page variable starts with its `defaultValue`, or with its type\'s empty value when the default ' +
      'is omitted: `\'\'` for `string` and `record_id`, `0` for `number`, `false` for `boolean`, `{}` ' +
      'for `object`, `[]` for `array`. A default of another kind — `defaultValue: "abc"` on a `number` ' +
      'variable — is seeded as written, so every predicate that reads it compares the wrong kind of ' +
      'value while the declaration claims otherwise.',
    'Admitted: a string for `string` and `record_id`, a finite number for `number`, `true` or `false` ' +
      'for `boolean`, a plain object for `object`, an array for `array`, and `null` for any type ' +
      '("no value yet"). A variable with no `type` is a `string` variable, as the schema defaults it.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Fix the default, omit ' +
      'it, or declare the type the default really has.',
  ],
};

export const PAGE_VARIABLE_SOURCE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'page-variable-source-unknown',
  covers: 'what a page variable `source` must name',
  paragraphs: [
    'A page variable\'s `source` is the `id` of the component that writes it — a record picker or a ' +
      'text input on the same page. The console binds the writer by comparing that `id` exactly, so a ' +
      '`source` no component on the page carries binds nothing: no element ever writes the variable, ' +
      'and it keeps its default for as long as the page is open while the author believes it is fed.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the page save ' +
      'door (Studio, REST, MCP), including a draft\'s diagnostics and its publish. Set `source` to the ' +
      'writer\'s `id` (components nested inside a container count), give the writer that `id`, or drop ' +
      '`source` when nothing on the page writes the variable. A page authored as `source` code ' +
      '(`kind: \'react\'` or `\'html\'`) is not judged, because its components live in the code.',
  ],
};

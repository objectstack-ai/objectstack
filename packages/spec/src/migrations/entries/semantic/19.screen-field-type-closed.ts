// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #43580 — the D3 entry of the `screen-field-type-outside-set-removed` family.
// The conversion keeps each field drawing what it drew; which type its author
// meant is not in the metadata.
export const entry: SemanticMigration = {
  id: 'screen-field-type-closed',
  surface:
    "The `type` of a field on a `screen` node (`flows[].nodes[].config.fields[].type`) — closed to the types a "
    + 'screen can render',
  replacement:
    'one of `text`, `textarea`, `email`, `url`, `phone`, `number`, `currency`, `percent`, `date`, `datetime`, '
    + '`boolean`, `select`, `lookup`, `file`, `record_link` (`checkbox` and `markdown` stay accepted, as second '
    + 'names of `boolean` and `textarea`), or no `type` for a plain text input. Pick by the answer the screen '
    + "collects: a rating is `number` with `min` and `max`, a fixed list is `select` with `options`. A client of "
    + 'your own that drew a control for a word outside the set (`signature`, say) keeps the control and finds its '
    + "field another way: key it on the field's `name`, and leave `type` at the listed type of the value it submits",
  reason:
    'The key was an open string, so a display label, a typo and an object field type no screen draws all saved and '
    + 'published, and each drew a plain text input with nothing said (ADR-0078: no silently inert metadata). The D2 '
    + 'conversion `screen-field-type-outside-set-removed` makes each stored or existing flow parse: it lowercases a '
    + 'case variant of a member where the field drew that control and deletes any other word, so the platform console '
    + 'draws the field as before. A lowercased type brings its value check on resume: a `defaultValue` of the wrong '
    + "kind (`'5'` on a `number`, `5` on a `text`) that nobody touches is refused when the screen is submitted. "
    + 'What it cannot decide is which type the author meant, and it cannot see a client outside the platform that '
    + 'read the word it deletes',
  acceptanceCriteria:
    'No screen field names a type outside the set: `os validate` reports none, and each is refused at parse with '
    + "the list. Every field the conversion's notices name (each gives the word, the field, the screen and the "
    + 'flow) either has the type its author meant, or is left a plain text input by decision. A client of your own '
    + 'draws every screen it is served without reading a type outside the set.',
  conversionIds: ['screen-field-type-outside-set-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};

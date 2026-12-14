// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [Ruling C on objectstack#39852; ADR-0113 "Not in scope"] The author-time
// fence ADR-0113 names for a required field in a gated form section, moved off
// the retired `view` inspector (unreachable since protocol 19) into
// `@objectstack/lint` as the gating rule `form-required-in-gated-section`, run
// by `os validate`, `os build`, `os lint` and the `form` publish door. A
// narrowing of what publishes, not of any key: `FormSchema` is unchanged, so
// no tombstone and no D2 conversion. A form that published before keeps being
// served; only its next publish, and the next CLI run over its source, judge it.
//
// Who it reaches: a `forms[]` item whose section `visibleWhen` reads the acting
// user and holds an object-required field with no default. This repo's
// examples and the hotcrm checkout author none (measured on the card).
export const entry: SemanticMigration = {
  id: 'form-required-in-gated-section',
  surface:
    'forms[] section visibleWhen reading the acting user (current_user, user, ctx, os) over a field the bound '
    + 'object requires with no default: os validate, os build, os lint and a form publish (Studio, REST /meta, '
    + 'MCP) now refuse it with form-required-in-gated-section (422 INVALID_METADATA at the publish door)',
  replacement:
    'Pick one: move the field to a section with no predicate on the user; drop the section\'s visibleWhen '
    + '(withhold data from some users with field-level security on a permission set); give the field a value every '
    + 'submission carries (a defaultValue, or an entry in the form\'s defaults); or remove required from the field. '
    + 'A requiredWhen is no fix: it cannot read the user. os explain form-required-in-gated-section prints the rule.',
  reason:
    'The record save reads no form, so a signed-in user the predicate hides the section from could not create a '
    + 'record with the form: the insert was refused naming a field not on their screen. The Studio check that '
    + 'used to catch this stopped running when forms became their own metadata type, and nothing replaced it.',
  acceptanceCriteria:
    'A form on object lead whose section { visibleWhen: "current_user.role == \'manager\'", fields: [\'budget\'] } '
    + 'holds budget (required: true, no defaultValue) fails os validate with form-required-in-gated-section at '
    + 'forms[0].sections[N].fields[0], and its publish answers 422 INVALID_METADATA; with visibleWhen '
    + '"record.stage == \'won\'", or with budget moved to an ungated section, both pass.',
  relevantWhen: { kind: 'stack-declares', keys: ['forms'] },
};

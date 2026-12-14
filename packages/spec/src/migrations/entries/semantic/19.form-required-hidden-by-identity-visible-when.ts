// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [Ruling C on objectstack#39852, extended by objectstack#40816 item 1] The
// gating rule `form-required-in-gated-section` refused an object-required
// field inside a form SECTION whose `visibleWhen` reads the acting user; the
// same field behind its own form-field ENTRY's `visibleWhen` over the acting
// user hides it the same way (the console evaluates both with the host's
// scope) and now draws the same refusal. A narrowing of what publishes, not of
// any key: `FormSchema` is unchanged, so no tombstone and no D2 conversion. A
// form that published before keeps being served; only its next publish, and
// the next CLI run over its source, judge it.
//
// Who it reaches: a `forms[]` item with a `{ field, visibleWhen }` member whose
// predicate reads `current_user`, `user`, `ctx` or `os`, naming a field the
// bound object requires with no default, and placed nowhere else without such
// a predicate.
export const entry: SemanticMigration = {
  id: 'form-required-hidden-by-identity-visible-when',
  surface:
    'forms[] section member { field, visibleWhen } whose visibleWhen reads the acting user (current_user, user, '
    + 'ctx, os) over a field the bound object requires with no default: os validate, os build, os lint and a form '
    + 'publish (Studio, REST /meta, MCP) now refuse it with form-required-in-gated-section (422 INVALID_METADATA '
    + 'at the publish door), as they already refused the same field in a section gated on the user. Such an '
    + 'entry also no longer clears the same field placed in a gated section.',
  replacement:
    'Pick one: drop the entry\'s visibleWhen (withhold data from some users with field-level security on a '
    + 'permission set); give the field a value every submission carries (a defaultValue, or an entry in the '
    + 'form\'s defaults); or remove required from the field. A requiredWhen is no fix: it cannot read the user. '
    + 'os explain form-required-in-gated-section prints the rule.',
  reason:
    'The record save reads no form, so a signed-in user the entry\'s predicate hides the field from could not '
    + 'create a record with the form: the insert was refused naming a field not on their screen, exactly as for a '
    + 'gated section.',
  acceptanceCriteria:
    'A form on object lead whose ungated section lists { field: \'budget\', visibleWhen: "current_user.role == '
    + '\'manager\'" } with budget required: true and no defaultValue fails os validate with '
    + 'form-required-in-gated-section at forms[0].sections[N].fields[M], and its publish answers 422 '
    + 'INVALID_METADATA; with visibleWhen "record.stage == \'won\'", or with no visibleWhen on the entry, both pass.',
  relevantWhen: { kind: 'stack-declares', keys: ['forms'] },
};

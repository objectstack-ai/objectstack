// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// `field-label-duplicate` compares a field's label with the platform columns'
// labels in every language the platform translates those columns into. That
// list grew from four to eleven, so a label written in one of the seven new
// languages can clash where it did not before. No key changes and no D2
// conversion exists: which of the two fields gives up the label is the
// author's choice.
export const entry: SemanticMigration = {
  id: 'platform-column-label-duplicate-in-platform-languages',
  surface:
    'objects[].fields[].label, objectExtensions[].fields[].label and objectExtensions[].fieldPatches.FIELD.label: a '
    + 'visible field whose label is the platform\'s own name for `owner_id` or for one of the `created_*` / `updated_*` '
    + 'columns in Traditional Chinese, Arabic, French, Brazilian Portuguese, Russian, German or Korean, '
    + 'e.g. `account_manager: Field.text({ label: \'Eigentümer\' })` beside `owner_id`',
  replacement:
    'Any one of: give the field another label; give the field a label of its own in that language in a translation '
    + 'bundle; give the platform column another label in that language in a translation bundle '
    + '(`objects.OBJECT.fields.owner_id.label`); or set `hidden: true` on the field readers should not see. For either '
    + 'translation, also list the language in `i18n.supportedLocales`: a translation in a language left out passes the '
    + 'check but is not served, so the reader still sees two columns of one name. When the '
    + 'field only repeats the platform column, drop it and use the column. The refusal is `field-label-duplicate`, and '
    + 'it names both fields, the label and the language.',
  reason:
    'The platform\'s columns had a name in English, Simplified Chinese, Japanese and Spanish only, and read in English '
    + 'everywhere else. They now read in all eleven platform languages, whether or not the project declares the '
    + 'language, so a German reader of the example sees two columns called Eigentümer and cannot tell which one they '
    + 'edit. The rule already compared every language those columns are translated into; the seven new ones join it. '
    + 'The save of an object compares in the same eleven languages: a label equal to the translation of its source text '
    + 'goes back to that source at the next save or in the stored-row migration, so an `owner_id` renamed to '
    + '`Eigentümer` in Studio reads `Owner` again. A label that is not the translation of its source is kept. '
    + 'Measured at the change: none of the example apps of this repository and no object of HotCRM is newly refused. '
    + 'ADR-0087.',
  acceptanceCriteria:
    '`os validate` and `os build` report no `field-label-duplicate`. An app already installed or stored in the shape '
    + 'keeps being served; its next build or publish is refused until one of the two labels changes.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};

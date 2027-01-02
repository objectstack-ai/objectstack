// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a public form that names a field group (#48067).
// Notice only: no key is removed and no D2 conversion exists, because which of
// the group's fields a stranger may fill in is the author's choice. A form that
// is live keeps being served; its next publish and the next CLI run judge it.
export const entry: SemanticMigration = {
  id: 'public-form-section-group-refused',
  surface:
    'A `forms[]` item open to anonymous visitors (`sharing` with `enabled: true`, `allowAnonymous: true` and a '
    + '`publicLink`) with a section that names a field group (`{ group: \'request\' }`). `os validate`, `os lint`, '
    + '`os build` and a form publish now refuse it with `public-form-section-group` (422 INVALID_METADATA at the '
    + 'publish)',
  replacement:
    'List the fields in the section: `{ label: \'Request\', fields: [\'company\', \'message\'] }`. The error lists the '
    + 'fields of the group that a visitor can fill in. Leave out those a stranger should not write. A form that only '
    + 'signed-in people open may still name a group',
  reason:
    'The public form page and its submit read `fields` only. Such a section was served empty, and with a required '
    + 'field in the group every visitor was refused for a field that was not on the page. Nothing told the author.',
  acceptanceCriteria:
    'os validate reports no public-form-section-group error, and each public form shows its fields when its link is '
    + 'opened signed out.',
  relevantWhen: { kind: 'stack-declares', keys: ['forms'] },
};

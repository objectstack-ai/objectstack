// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [#44447] One more case of `object-extension-stops-sign-up-refused`: the rules
// an extension adds, beside its fields and indexes. A narrowing of the same
// three doors, not of any key: no tombstone and no D2 conversion.
export const entry: SemanticMigration = {
  id: 'object-extension-rule-stops-sign-up-refused',
  surface:
    'an `objectExtensions` entry whose target the sign-in library writes (`managedBy: \'better-auth\'`: sys_user, '
    + 'sys_account, sys_session, sys_member and the rest) that adds a validation rule which refuses every row the '
    + 'library creates, e.g. `{ type: \'script\', condition: \'record.acme_code == null\' }` over a field the entry adds '
    + 'with no default. Refused when the rule runs on an insert with severity `error` and all it reads is the same on '
    + 'every new row: fields the package adds, with a fixed default or none. Judged by `os validate`, `os build` and '
    + 'the package install door (`POST /api/v1/marketplace/install-local`). A server that starts with such a package '
    + 'is unchanged. On the four objects a sign-up writes (sys_user, sys_account, sys_session, sys_member) it ignores '
    + 'the rule and logs an error on every start, or keeps the rule with a warning where a `beforeInsert` hook other '
    + 'than the platform\'s own runs for the object. On any other of these objects, such as sys_organization, the rule '
    + 'stays in force until the package is fixed.',
  replacement:
    'Change the rule so that it accepts a row with only the defaults of your fields, such as '
    + '`record.acme_code != null && size(record.acme_code) < 3`; or make it an update rule with `events: [\'update\']`; '
    + 'or give the field a default the rule accepts. A rule that also reads what differs from one person to the next, '
    + 'such as `email`, is not refused: it may be there to decide who can sign up, and it is a warning. So is a rule '
    + 'over a field that a `beforeInsert` hook the package declares may fill. A hook registered in code is on no '
    + 'declaration, so a rule that only such a hook satisfies is refused too, and so is one that only a hook another '
    + 'package declares satisfies: give the field a default. The install door answers '
    + '`422 VALIDATION_ERROR` with every finding in `details.refusals`.',
  reason:
    'The library writes its own columns only, so a rule that asks for a value of an added field refuses every row it '
    + 'creates. These doors read an extension\'s fields and indexes and not its rules, so the app validated, built and '
    + 'installed. The rule was then in force on the running server, and the library could create no row of that object: '
    + 'on sys_user, nobody could sign up. A restart lifted it on the four objects a sign-up writes and on '
    + 'no other. There is no mechanical rewrite: what the rule should ask of a new row is the author\'s to say.',
  acceptanceCriteria:
    '`os validate` reports no refusal at `objectExtensions[N].validations[N]` for an object the sign-in library writes, '
    + 'and a new person can sign up on a server that runs the app.',
  relevantWhen: { kind: 'stack-declares', keys: ['objectExtensions'] },
};

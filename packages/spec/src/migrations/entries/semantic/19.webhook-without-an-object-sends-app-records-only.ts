// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A declared webhook that leaves `object` out means every app object, where it
// meant every object. No key is removed and no D2 conversion exists: whether a
// receiver wants the changes of a platform object, and of which, only its
// author knows.
export const entry: SemanticMigration = {
  id: 'webhook-without-an-object-sends-app-records-only',
  surface:
    'A webhook declared in `webhooks` with no `object`, and one whose `object` is a platform object: a name that '
    + 'begins with sys_, cloud_ or ai_, or a definition that says `isSystem: true`',
  replacement:
    'Nothing to rewrite where the receiver wants app records. To go on receiving the changes of a platform object, '
    + 'declare a webhook that names it in `object`, one for each object. A value the platform restricts is read over '
    + 'the data API as a user who holds the permission',
  reason:
    'A webhook without an object sends the changes of app objects only, bulk events included. A webhook that names a '
    + 'platform object sends its records without the fields that declare `requiredPermissions`, and without any '
    + 'record part (`after`, `changes`) where the object itself declares them for a read. The records of app objects '
    + 'are sent as before. A stored `sys_webhook` row follows the same rules and is not changed.',
  acceptanceCriteria:
    'List the declared webhooks with no `object`: for each, the receiver uses no object whose name begins with '
    + '`sys_`, `cloud_` or `ai_` (an app\'s own object included) or whose definition says `isSystem: true`, or a '
    + 'webhook that names that object is declared beside it. List those that name such an object: the receiver works '
    + 'without the restricted fields, and without `after` and `changes` where the object itself asks a permission to '
    + 'be read, or reads them over the data API.',
  relevantWhen: { kind: 'stack-declares', keys: ['webhooks'] },
};

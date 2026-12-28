// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of one runtime door, not of any key: a share-link request whose
// `emailAllowlist` is an object, a number or a boolean is refused 400
// VALIDATION_FAILED, where the value was dropped and the link was created with
// no list. No key is added, removed or re-shaped and no stored row changes, so
// no tombstone and no D2 conversion. No relevance question: the door takes
// runtime requests, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'share-link-email-allowlist-object-refused',
  surface:
    'A share-link request (POST /api/v1/share-links and the in-process ShareLinkService.createLink) whose '
    + 'emailAllowlist is present and is not a list: an object, a number or a boolean. A string with content and a '
    + 'list holding something other than strings were refused before',
  replacement:
    'Send emailAllowlist as a list of email addresses, each a string, or leave it out. null, an empty string and an '
    + 'empty list still mean no list.',
  reason:
    'The value was dropped in silence. A link with audience email passed the check that requires a list, was stored '
    + 'with none, and then opened for nobody, the addresses its creator sent included.',
  acceptanceCriteria:
    'POST /api/v1/share-links with emailAllowlist sent as an object answers 400 VALIDATION_FAILED naming '
    + 'emailAllowlist and creates no link; the same request with a list of addresses creates the link and stores '
    + 'them. To find links stored without the list they were meant to have, list sys_share_link rows with audience '
    + 'email and an empty email_allowlist, and revoke and create them again.',
};

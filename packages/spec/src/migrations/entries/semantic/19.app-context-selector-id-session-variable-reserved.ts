// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of two values of one key. No D2 conversion: the new id is the
// author's to choose, and only the author knows which navigation entries were
// meant to read the selector rather than the session.
export const entry: SemanticMigration = {
  id: 'app-context-selector-id-session-variable-reserved',
  surface: 'app.contextSelectors[].id — a context selector whose `id` is `current_user_id` or `current_org_id`',
  replacement:
    'Give the selector another snake_case id, such as `active_user` or `active_org`, and write the new id in each '
    + 'navigation entry that was meant to read the selector. ⛔ Leave `{current_user_id}` and `{current_org_id}` where the '
    + 'signed-in user or the active organization is meant. A page that reads the selector\'s choice from its own address '
    + '(`persist: \'query\'`) reads it under the new id.',
  reason:
    'In a navigation entry `{current_user_id}` and `{current_org_id}` are filled from the session before any context '
    + 'selector is asked. A selector of that name parsed and was shown in the sidebar, and no navigation entry ever read '
    + 'what was picked in it, with the author told nothing.',
  acceptanceCriteria:
    'No app declares a context selector with the id `current_user_id` or `current_org_id`, and `os validate` reports no '
    + 'issue at `apps[].contextSelectors[].id`. Every other selector id parses byte-identically to before. Census at the '
    + 'time of the change: no app in this repository or in HotCRM declares a selector with either id.',
  relevantWhen: { kind: 'stack-declares', keys: ['apps'] },
};

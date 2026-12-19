// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [#39210] A narrowing of one value, not of a key: an empty `keywords` list on
// a navigation item, or on a translation bundle's navigation node, is refused
// where 19.0.0-next.4 accepted it. The key stays; only `[]` goes. No stored
// row has a meaning to carry over (an empty list matched no search and
// translated nothing), so no D2 conversion: the fix is to drop the key.
export const entry: SemanticMigration = {
  id: 'nav-keywords-empty-list-refused',
  surface:
    'An empty keywords list (keywords: []) on a navigation item in an app\'s navigation, or on a translation '
    + 'bundle\'s navigation node apps.APP.navigation.ID (the file bundle, a registered translation item, the '
    + 'platform translations and the served GET /i18n/translations/:locale body). Each keywords array now takes '
    + 'at least 1 and at most 20 words',
  replacement:
    'Leave the keywords key out. A translation node whose only key was keywords: [] translates nothing: delete '
    + 'the node, or give it its translated label.',
  reason:
    'An empty list matched no search and translated nothing, yet a translation node carrying only keywords: [] '
    + 'passed the rule that a node owes a label or keywords. Refusing it keeps that rule true and keeps the nav '
    + 'item and the translation node to one accept set. No writer in the platform produces an empty list.',
  acceptanceCriteria:
    'AppSchema refuses a navigation item with keywords: [] and TranslationDataSchema refuses '
    + 'apps.APP.navigation.ID with keywords: [], each with a message that says to leave the key out; the same '
    + 'documents without the key, or with one keyword, parse.',
  // No `relevantWhen`: a navigation item can sit in a package's
  // `manifest.navigationContributions[].items`, a carrier the `stack-declares`
  // vocabulary cannot name, so naming `apps` and `translations` alone would
  // prove a contributing stack absent. The entry stays listed for every stack.
};

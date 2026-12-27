// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of one value, not of a key: `LookupFilterEntrySchema.field`
// refuses a name that is empty or only whitespace, on every holder of the
// entry: a field's `lookupFilters`, an action param's, and those of the action
// a page's `element:button` carries inline (`InlineActionSchema` picks
// `params`). No key is removed, so there is no tombstone. Not converted: which
// column the author meant is theirs to say, and deleting the entry would make
// the picker offer records nobody decided to offer. Not one of
// `AT_REST_TOLERATED_RULES`, so an artifact built earlier that carries one on a
// field or a declared action is refused at load, as every such narrowing is. A
// page's component `properties` are not parsed at load, so on a page button the
// refusal is at the authoring doors only.
// Measured first-party exposure at this change: zero.
export const entry: SemanticMigration = {
  id: 'lookup-filter-empty-field-refused',
  surface:
    'A `lookupFilters` entry whose `field` is empty or only whitespace, on a lookup, master_detail, user or tree field '
    + '(objects[].fields.NAME.lookupFilters[], objectExtensions[].fields.NAME.lookupFilters[]) or on an action\'s '
    + 'parameter (actions[].params[].lookupFilters[] and objects[].actions[].params[].lookupFilters[]), the inline '
    + 'action of a page\'s `element:button` included (its properties.action.params[].lookupFilters[])',
  replacement:
    'Write in `field` the name of the column to filter on, a field of the object the picker lists, or delete the '
    + 'entry when no filter was meant. The refusal\'s path names the lookup field, or the action and parameter by '
    + 'position (for a page button, the button by its position in the page), and the entry.',
  reason:
    'The record picker sends the entry\'s `field` as the filtered column, and the server refuses a filter on a '
    + 'column the object does not have (400 `INVALID_FIELD`). A blank name is no column, so the picker of that field '
    + 'answered 400 for every user, after a save that answered 200 and an `os validate` that passed. A name written '
    + 'but unknown was already refused where the referenced object is at hand (`object-field-ref-unknown`). There is '
    + 'no mechanical rewrite: only the author knows which column was meant, or that none was.',
  acceptanceCriteria:
    'Every `lookupFilters` entry names a field and `os validate` passes. On a field or on a declared action\'s '
    + 'parameter, an entry with a blank `field` is refused by '
    + '`defineStack`, `os validate`, `os build` and the metadata save and publish (422 `INVALID_METADATA`) at '
    + '`fields.NAME.lookupFilters.INDEX.field` or `actions.INDEX.params.INDEX.lookupFilters.INDEX.field`. A stored '
    + 'object or object extension row carrying one still registers at boot with every field it adds, is served as '
    + 'stored, and is refused at its next save or publish until the entry is fixed. An artifact built before this '
    + 'release that carries one there is refused at load and the server does not start on it: fix the source and build '
    + 'again before the host moves. On a page\'s `element:button` inline action, `os validate`, `os build` and the '
    + 'page\'s save and publish (422 `INVALID_METADATA`) refuse it at '
    + '`properties.action.params.INDEX.lookupFilters.INDEX.field` under the component\'s own path; a draft of the page '
    + 'saves and is refused when it is published. Page properties are not parsed at load, so a stored page or an '
    + 'earlier artifact with such a button still loads.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'actions', 'pages'] },
};

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A change of answer of the metadata list door, not of any key: the list's
// closed query set admitted `object` and `id` on every type, and the list read
// `id` only on the app list and `object` only on the view and form lists, so
// every other list answered 200 with every item for either. A type whose items
// bind one object now narrows by it; a type whose items reach no object, at
// any key or through the items they name (and the object list, whose items are
// objects), and `id` on any list but the app list, are refused 400
// VALIDATION_ERROR; a type whose items reach objects but not one at one key
// answers as before. The
// request is a REST query, never stored in stack metadata, so there is no
// source for the chain to rewrite and no stored row changes.
export const entry: SemanticMigration = {
  id: 'meta-list-object-and-id-filter-ruled-per-type',
  surface:
    'GET /api/v1/meta/TYPE?object=NAME and GET /api/v1/meta/TYPE?id=NAME (and the environment-scoped list), on the '
    + 'REST server and the runtime dispatcher: `object` on a list other than view and form, and `id` on a list other '
    + 'than app',
  replacement:
    'On the lists whose items bind one object (action, ai_context, assignment_rule, data, dataset, knowledge_source, '
    + 'mapping, object_extension, page, seed, sharing_rule, tool, webhook) ?object=NAME now lists the items bound to '
    + 'that object; to keep listing every item, leave the parameter out. On a list that refuses ?object= (capability, '
    + 'connector, datasource, doc, email_template, external_catalog, picklist, picklist_extension: its items reach no '
    + 'object; or the object list, each of whose items is an object), drop it. Drop ?id= on every list but '
    + 'app; to narrow a list by item name, send ?names=NAME (several, comma-separated), which every list but package '
    + 'reads. The agent, analytics_cube, api, app, book, dashboard, field, flow, hook, job, package, permission, position, '
    + 'queue, report, skill and translation lists answer ?object= as before: their items reach objects, but not one '
    + 'at one key of the item.',
  reason:
    'The parameters were admitted and never read, so a caller that asked for the items of one object, or for one '
    + 'item, was answered every item it may see with 200, and nothing told it the filter was dropped. A filter that '
    + 'is read narrows; one no step reads is refused 400 VALIDATION_ERROR before the list is read, naming the '
    + 'parameter, the lists that read it, and what to send instead.',
  acceptanceCriteria:
    'Every metadata list call the deployment\'s clients and scripts make sends ?object= only to a list that reads '
    + 'it and ?id= only to the app list, and answers 200; none answers 400 VALIDATION_ERROR naming a parameter that '
    + 'is not served on that list, and none that sent ?object= to a list that now narrows by it relies on reading '
    + 'every item.',
};

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A change of answer of the metadata list door, not of any key: the list's
// closed query set admitted `object` and `id` on every type, and the list read
// `id` only on the app list and `object` only on the view and form lists, so
// every other list answered 200 with every item for either. A type whose items
// bind one object now narrows by it; nine named types refuse `object` (their
// items reach no object, at any key or through the items they name, or, on the
// object list, are objects), and every type the platform ships but app refuses
// `id`, 400 VALIDATION_ERROR; the ten types ruled forks (their items reach
// objects only through other items, or carry the object on the stored row)
// answer `object` as before, seven types whose items state their objects in
// keys of their own narrow it under the entry
// meta-list-object-filter-read-on-own-key-types, and a type the platform does
// not ship (a plugin-registered type) answers both as before. Every spelling of
// a type the list is read under answers as the type. The request is a REST
// query, never stored in stack metadata, so there is no source for the chain to
// rewrite and no stored row changes.
export const entry: SemanticMigration = {
  id: 'meta-list-object-and-id-filter-ruled-per-type',
  surface:
    'GET /api/v1/meta/TYPE?object=NAME and GET /api/v1/meta/TYPE?id=NAME (and the environment-scoped list), on the '
    + 'REST server and the runtime dispatcher, under every spelling of TYPE the list accepts (plural, snake_case or '
    + 'camelCase): `object` on a list other than view and form, and `id` on a list other than app',
  replacement:
    'On the lists whose items bind one object (action, ai_context, assignment_rule, data, dataset, knowledge_source, '
    + 'mapping, object_extension, page, seed, sharing_rule, tool, webhook) ?object=NAME now lists the items bound to '
    + 'that object, and an empty ?object= is refused as on the view list; to keep listing every item, leave the '
    + 'parameter out. On a list that refuses ?object= (capability, connector, datasource, doc, email_template, '
    + 'external_catalog, picklist, picklist_extension: its items reach no object; or the object list, each of whose '
    + 'items is an object), drop it. Drop ?id= on every list of a type the platform ships but app; to narrow a list '
    + 'by item name, send ?names=NAME (several, comma-separated), which every list but package reads. The agent, '
    + 'book, dashboard, field, job, package, position, queue, report and skill lists answer ?object= as before: '
    + 'their items reach objects only through other items, or carry the object on the stored row. The hook, flow, '
    + 'api, app, permission, translation and analytics_cube lists narrow ?object= by the objects their items state '
    + 'in keys of their own, as the entry meta-list-object-filter-read-on-own-key-types sets out. A '
    + 'plugin-registered type\'s list answers both parameters as before. Each plural, snake_case '
    + 'or camelCase spelling of a type answers as the type.',
  reason:
    'The parameters were admitted and never read, so a caller that asked for the items of one object, or for one '
    + 'item, was answered every item it may see with 200, and nothing told it the filter was dropped. Where the '
    + 'items bind one object the filter is now read; where no value of it could narrow the list (?object= on the '
    + 'nine types above, ?id= on every shipped type but app) it is refused 400 VALIDATION_ERROR before the list is '
    + 'read, naming the parameter, the lists that read it, and what to send instead. On the ten types ruled forks, '
    + 'and on a type the platform does not ship, it is still answered as before.',
  acceptanceCriteria:
    'Every metadata list call the deployment\'s clients and scripts make, under any spelling of its type, sends a '
    + 'non-empty ?object= only to a list that reads it or answers it as before, and ?id= only to the app list or a '
    + 'plugin-registered type\'s list, and answers 200; none answers 400 VALIDATION_ERROR naming a parameter that is '
    + 'not served on that list, and none that sent ?object= to a list that now narrows by it relies on reading '
    + 'every item.',
};

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A change of answer of the metadata list door, not of any key: seven list
// types whose items state the objects they are for in keys of their own (a
// hook's target, a flow's trigger object, an object-operation endpoint's
// object, an app's object navigation items, a permission set's and a
// translation bundle's object entries, a cube's bare-name base) admitted
// `object` and never read it, so they answered 200 with every item. They now
// keep the items that state the object, a `'*'` on a hook's target or in a
// permission set's objects matching every object. The ten types whose items
// reach objects only through other items, or whose object is not on the
// listed item, answer as before. [#40385] On the action list a placeholder
// owner (`global`, `*`) is no object. The request is a REST query, never
// stored in stack metadata, so there is no source for the chain to rewrite
// and no stored row changes.
export const entry: SemanticMigration = {
  id: 'meta-list-object-filter-read-on-own-key-types',
  surface:
    'GET /api/v1/meta/TYPE?object=NAME (and the environment-scoped list), on the REST server and the runtime '
    + 'dispatcher, under every spelling of TYPE the list accepts, where TYPE is hook, flow, api, app, permission, '
    + 'translation or analytics_cube; and GET /api/v1/meta/action?object=global or ?object=*',
  replacement:
    'On the hook, flow, api, app, permission, translation and analytics_cube lists ?object=NAME now lists the items '
    + 'that state NAME in their own keys: a hook whose target is NAME, a list naming it, or \'*\'; a flow whose '
    + 'trigger object is NAME (a record-triggered flow\'s start-node objectName, a time-relative sweep\'s '
    + 'timeRelative.object), not a flow that only reads or writes NAME in later nodes; an object_operation endpoint '
    + 'whose objectParams.object is NAME, not a flow endpoint; an app with an object navigation item for NAME; a '
    + 'permission set with an objects entry for NAME or \'*\'; a translation bundle with an objects entry for NAME; '
    + 'a cube whose sql is the bare name NAME, not a statement and not a joined cube. An empty ?object= is refused '
    + 'as on the view list. To keep listing every item, leave the parameter out. The agent, book, dashboard, field, '
    + 'job, package, position, queue, report and skill lists still answer ?object= with every item. On the action '
    + 'list, an action whose owner is the placeholder global or * is no object\'s, so ?object=global answers the '
    + 'empty list; list the object-less actions by leaving the parameter out.',
  reason:
    'The parameter was admitted and never read on these seven lists, so a caller that asked for the items of one '
    + 'object was answered every item it may see with 200, and nothing told it the filter was dropped. Each item '
    + 'states the objects it is for in its own keys, so the filter is now read there, from the listed item alone. '
    + 'An item that states the wildcard is listed for every object, a name no item states included. The other ten '
    + 'types reach objects only through other items or carry the object on the stored row, and are not filtered.',
  acceptanceCriteria:
    'Every metadata list call the deployment\'s clients and scripts make to the hook, flow, api, app, permission, '
    + 'translation or analytics_cube list with ?object= expects only the items that state that object (or the '
    + 'wildcard), and none relies on reading every item; none sends ?object=global or ?object=* to the action list '
    + 'expecting the object-less actions.',
};

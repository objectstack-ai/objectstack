---
'@objectstack/rest': patch
'@objectstack/spec': patch
---

fix(rest): the metadata list reads `?object=` on the hook, flow, api, app, permission, translation and analytics_cube lists, by the objects each item states in its own keys

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered meta-list-object-filter-read-on-own-key-types -->

Who sees it: a script, integration or AI agent listing metadata with `GET /api/v1/meta/TYPE?object=NAME` (and the environment-scoped list) on the hook, flow, api, app, permission, translation or analytics_cube list, or with `GET /api/v1/meta/action?object=global`, on the REST server and the runtime dispatcher. No client, CLI command or MCP tool of the platform sends it.

**BREAKING** for a caller that sends `?object=NAME` to one of these seven lists and relies on reading every item: it answered `200` with every item; it answers `200` with the items that state that object. An empty `?object=` there is now refused with `400 VALIDATION_ERROR`, as on the view list.

- **Before:** the seven lists admitted `object` and never read it, so `GET /api/v1/meta/hook?object=lead` listed every hook with `200`.
- **Now narrows**, read from the listed item alone:
  - `hook`: a hook whose target is NAME, a list naming NAME, or `'*'` (a wildcard hook is listed for every object);
  - `flow`: a flow whose trigger object is NAME (a record-triggered flow's start-node `objectName`, a time-relative sweep's `timeRelative.object`); a flow that only reads or writes NAME in later nodes, and a screen, schedule or api flow, is not listed;
  - `api`: an `object_operation` endpoint whose `objectParams.object` is NAME; a flow endpoint is not listed;
  - `app`: an app with an object navigation item for NAME, at any depth, in `navigation` or an area's `navigation`;
  - `permission`: a permission set with an `objects` entry for NAME, or for `'*'`;
  - `translation`: a bundle with an `objects` entry for NAME;
  - `analytics_cube`: a cube whose `sql` is the bare name NAME; a statement base and joined cubes are not read.
- **Action placeholder owners:** on the action list, an action whose owner is `global` or `*` (an object-less action) is no object's, as the platform's other readers of an action's owner read it, so `?object=global` and `?object=*` answer the empty list.
- **Unchanged:** the `agent`, `book`, `dashboard`, `field`, `job`, `package`, `position`, `queue`, `report` and `skill` lists still answer `?object=` with every item: their items reach objects only through other items (a dataset, a mapping, a context pack, skills, permission sets, positions), a field row's object is on its stored name, and a package's only object key is its seed data. Every list without the parameter, and `?id=` (read on the app list, refused elsewhere), are unchanged.
- **New exports:** `@objectstack/rest` exports `META_LIST_OBJECT_STATEMENTS` (each of the seven types and the reader of the objects its items state) and its `MetaListObjectStatement` type; `META_LIST_OBJECT_FILTER_UNRULED` now holds the ten types above.

Migration: a caller that sent `?object=` to one of the seven lists and relied on reading every item leaves the parameter out. To list the object-less actions, list actions without `?object=` and keep those that state no owner, or the owner `global`.

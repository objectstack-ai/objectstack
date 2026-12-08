---
'@objectstack/rest': patch
'@objectstack/spec': patch
---

fix(rest): the metadata list reads `?object=` on every type whose items bind one object, and refuses `?object=` and `?id=` where no step reads them

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered meta-list-object-and-id-filter-ruled-per-type -->

Who sees it: a script, integration or AI agent listing metadata with `GET /api/v1/meta/TYPE?object=NAME` or `?id=NAME` (and the environment-scoped list), on the REST server and the runtime dispatcher.

**BREAKING** for a caller that sends `?object=` to a list whose items reach no object (for example `doc`, `email_template`, `picklist`), or to the `object` list, whose items are objects themselves, or `?id=` to any list but `app`: it answered `200` with every item; it answers `400 VALIDATION_ERROR` naming the parameter, and serves no list.

- **Before:** the list admitted `object` and `id` on every type and read `id` only on `app` and `object` only on `view` and `form`. Everywhere else both were dropped, so `GET /api/v1/meta/page?object=lead` listed every page and `GET /api/v1/meta/view?id=x` listed every view, with `200`.
- **Now narrows:** on `action`, `ai_context`, `assignment_rule`, `data`, `dataset`, `knowledge_source`, `mapping`, `object_extension`, `page`, `seed`, `sharing_rule`, `tool` and `webhook`, `?object=NAME` lists the items bound to that object, read from the key each type binds it by (`objectName` on an action and a tool, `targetObject` on a mapping, `extend` on an object extension, `source.object` on a knowledge source, `object` on the rest). An item that binds no object is in no object's list. An empty `?object=` or a bracketed `?object[]=` is refused, as on the view list.
- **Now refused:** `?object=` on a list whose items reach no object, at any key or through the items they name (`capability`, `connector`, `datasource`, `doc`, `email_template`, `external_catalog`, `picklist`, `picklist_extension`), and on the `object` list, and `?id=` on every list but `app`, answer `400 VALIDATION_ERROR` before the list is read. The sentence names the parameter, why no value of it could narrow that list, the lists that read it and what to send instead.
- **Unchanged:** `?id=` on the app list, `?object=` on the view and form lists, and every list without these parameters. The `agent`, `analytics_cube`, `api`, `app`, `book`, `dashboard`, `field`, `flow`, `hook`, `job`, `package`, `permission`, `position`, `queue`, `report`, `skill` and `translation` lists answer `?object=` as before: their items reach objects, but not one at one key of the listed item (an app names one per navigation item; a field row's object is on its stored name, which a row whose body states its column name is not listed under; a cube names its base in `sql`, a table or a statement, and its joins reach other cubes; a package's manifest carries seed datasets bound to objects; a pull job reaches one through its mapping, a skill through its context pack, an agent through its skills, a position through its permission sets, a queue through its positions and a book through its audience's permission set).

Migration: leave `?object=` out on a list that refuses it, and drop `?id=` on every list but `app`. To narrow a list by item name, send `?names=NAME` (several, comma-separated), which every list but `package` reads. A caller that sent `?object=` to a list that now narrows by it, and relied on reading every item, leaves the parameter out.

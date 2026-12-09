---
'@objectstack/rest': patch
'@objectstack/spec': patch
---

fix(rest): the metadata list reads `?object=` on every type whose items bind one object, and refuses `?object=` and `?id=` where no value of them could narrow the list

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered meta-list-object-and-id-filter-ruled-per-type -->

Who sees it: a script, integration or AI agent listing metadata with `GET /api/v1/meta/TYPE?object=NAME` or `?id=NAME` (and the environment-scoped list), on the REST server and the runtime dispatcher.

**BREAKING** for a caller that sends `?object=` to a list whose items reach no object (`capability`, `connector`, `datasource`, `doc`, `email_template`, `external_catalog`, `picklist`, `picklist_extension`), or to the `object` list, whose items are objects themselves, or `?id=` to the list of any type the platform ships but `app`: it answered `200` with every item; it answers `400 VALIDATION_ERROR` naming the parameter, and serves no list. Also for a caller that sends an empty `?object=` to one of the thirteen lists that now narrow by it.

- **Before:** the list admitted `object` and `id` on every type and read `id` only on `app` and `object` only on `view` and `form`. Everywhere else both were dropped, so `GET /api/v1/meta/page?object=lead` listed every page and `GET /api/v1/meta/view?id=x` listed every view, with `200`.
- **Now narrows:** on `action`, `ai_context`, `assignment_rule`, `data`, `dataset`, `knowledge_source`, `mapping`, `object_extension`, `page`, `seed`, `sharing_rule`, `tool` and `webhook`, `?object=NAME` lists the items bound to that object, read from the key each type binds it by (`objectName` on an action and a tool, `targetObject` on a mapping, `extend` on an object extension, `source.object` on a knowledge source, `object` on the rest; an action that states no `objectName` is read at `object`, as the platform's other readers of an action's owner read it). An item that binds no object is in no object's list. An empty `?object=` (it answered every item with `200`) or a bracketed `?object[]=` is refused, as on the view list.
- **Now refused:** `?object=` on the nine lists named above, and `?id=` on every list of a type the platform ships but `app`, answer `400 VALIDATION_ERROR` before the list is read. The sentence names the parameter, why no value of it could narrow that list, the lists that read it and what to send instead.
- **Every spelling of a type answers as the type:** `/meta/sharing_rules`, `/meta/sharingRules` and `/meta/sharing_rule` narrow alike; `/meta/fields` and `/meta/translations` answer `?object=` as `/meta/field` and `/meta/translation` do.
- **Unchanged:** `?id=` on the app list, `?object=` on the view and form lists, and every list without these parameters. The `agent`, `book`, `dashboard`, `field`, `job`, `package`, `position`, `queue`, `report` and `skill` lists answer `?object=` as before: their items reach objects, but not one at one key of the listed item (a field row's object is on its stored name, which a row whose body states its column name is not listed under; a package's manifest carries seed datasets bound to objects; a pull job reaches one through its mapping, a skill through its context pack, an agent through its skills, a position through its permission sets, a queue through its positions and a book through its audience's permission set). The `analytics_cube`, `api`, `app`, `flow`, `hook`, `permission` and `translation` lists narrow by `?object=` too, by the objects each item states in its own keys: see `.changeset/40386-meta-list-object-filter-own-key-types.md`. The list of a plugin-registered type, which the platform does not ship, answers both parameters as before, and a segment that names no type is refused as before (`400 INVALID_REQUEST`).
- **New exports:** `@objectstack/rest` exports `META_LIST_OBJECT_BINDINGS` (each type whose items bind one object, and the key path that binds it) and `META_LIST_OBJECT_FILTER_UNRULED` (the types whose `?object=` is answered as before), and the list's refusal rule `MetaItemQueryRefusal.rule` gains `'filter-not-served'`.

Migration: leave `?object=` out on a list that refuses it, and drop `?id=` on every list but `app`. To narrow a list by item name, send `?names=NAME` (several, comma-separated), which every list but `package` reads. A caller that sent `?object=` to a list that now narrows by it, and relied on reading every item, leaves the parameter out; one that sent it empty there leaves it out too.

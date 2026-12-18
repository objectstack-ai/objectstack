---
'@object-ui/app-shell': patch
'@object-ui/fields': patch
---

fix(console): list and record pages no longer read the app's whole package object list, and the account menu reads its objects only when reached for

Clause-②: no
Metadata-protocol: none

An app's list and record pages, its sidebar, its navigation menu block and its view picker read the definitions of the objects they name, in one batched `?names=` request, instead of the whole `GET /api/v1/meta/object?package=ID` list of the app's package (314 KB on a large CRM). The account menu no longer reads its rows' objects (an extra package list and a `?names=` read of four platform objects, 46 KB) on every page: it reads them the first time the pointer or focus reaches its button. The check for an optional platform object (the bell's activity feed, a record's comment reactions) asks for that one object by name, with no views and not batched with the others: a name not already in a served batch goes out as its own `GET /api/v1/meta/object/NAME` request. An object route also asks the children its field groups place (`fieldGroups[].relatedList`, one level), without views, so a create or edit form draws a placed child as a line grid. A lookup cell and its hover card take the target object's definition from what the page has already read, instead of a `GET /api/v1/meta/object/NAME` request of their own. On the dev CRM app a list page's full reload sends 1 object-metadata request instead of 4 (42 KB instead of 123 KB), and a record page 1 instead of 5 (55 KB instead of 179 KB). Owner names and hover cards show as before. No metadata changed. Nothing to migrate.

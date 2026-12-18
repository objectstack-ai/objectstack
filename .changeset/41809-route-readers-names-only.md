---
'@object-ui/app-shell': patch
'@object-ui/fields': patch
---

fix(console): list and record pages no longer read the app's whole package object list, and the account menu reads its objects only when reached for

Clause-②: no
Metadata-protocol: none

An app's list and record pages, its sidebar, its navigation menu block and its view picker read the definitions of the objects they name, in one batched `?names=` request, instead of the whole `GET /api/v1/meta/object?package=ID` list of the app's package (314 KB on a large CRM). The account menu no longer reads its rows' objects (an extra package list and a `?names=` read of four platform objects, 46 KB) on every page: it reads them the first time the pointer or focus reaches its button. A lookup cell and its hover card take the target object's definition from what the page has already read, instead of a `GET /api/v1/meta/object/NAME` request of their own. On the dev CRM app a list page's full reload sends 2 object-metadata requests instead of 4, and a record page 2 instead of 5. Owner names and hover cards show as before. No metadata changed. Nothing to migrate.

---
'@object-ui/app-shell': patch
---

fix(console): an object's create page, edit page and bare data list no longer download every object's metadata

Clause-②: no
Metadata-protocol: none

Opening `OBJECT/new`, `OBJECT/record/ID/edit` or `OBJECT/data` in an app used to read the whole object registry (`GET /api/v1/meta/object`, 741 KB on the dev CRM app) to draw one object's form or list. These routes now read what the object's list route reads: the app's package objects (the route's object straight from the app bundle when it holds it) and the object's lookup targets in one batched `?names=` read. On the dev CRM app the create page's object metadata fell from 741 KB in one request to 122 KB.

`RecordFormPage` takes an optional `objects` prop, which the console passes; a host that mounts it without one reads the registry as before. No metadata changed. Nothing to migrate.

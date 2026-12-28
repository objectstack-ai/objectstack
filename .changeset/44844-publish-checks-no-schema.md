---
'@objectstack/objectql': patch
'@objectstack/core': patch
---

perf(objectql): publishing a dashboard, a page or a view no longer checks every table

Clause-②: no
Metadata-protocol: none

On a remote database every wait is a network round trip. Publishing an empty dashboard goes from 41 waits to 24.

A publish that changes only dashboards, datasets, forms, pages, reports or views no longer reads the authored hooks and actions again, and no longer compares every table with its object. Every other publish still does, and so does a package that is installed, upgraded, enabled, disabled or removed.

Such a publish used to repair, by accident, a table that an earlier publish could not create or change. Publish that object again, or restart. The log lines that said to trigger a metadata reload now say to publish an object.

`DISPLAY_METADATA_TYPES` in `@objectstack/core` is marked `@internal`: the list holds for the platform's own subscribers. `reloadChangesOnlyDisplayMetadata` is unchanged.

Nothing to migrate.

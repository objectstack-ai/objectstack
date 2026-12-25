---
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-audit': patch
'@objectstack/service-automation': patch
---

perf(metadata): saving or publishing a dashboard, a page or a view waits for the database fewer times

Clause-②: yes (widening)
Metadata-protocol: none

On a remote database every wait is a network round trip. Publishing an empty dashboard went from 53 waits to 41, and saving a draft of one that exists from 23 to 20.

- **Publish.** A publish that changes only dashboards, datasets, forms, pages, reports or views no longer reads the authored translations, flows and connectors again. Every other publish still does, and so does a package that is installed, removed, enabled or disabled.
- **Activity rows.** On a deployment with one organization, the organization of an activity row whose record names none is no longer read from the database for every row. The row carries the same organization as before.
- **Checks on a publish.** The stored rows of a type are asked for under both spellings of its name at the same time, not one after the other.

`@objectstack/core` exports three names for this: `reloadChangesOnlyDisplayMetadata` and `DISPLAY_METADATA_TYPES`, which tell a `metadata:reloaded` subscriber that a reload changed nothing but display metadata, and `memoisedDefaultOrganizationId`, the default organization the grants resolver keeps in memory.

Nothing to migrate.

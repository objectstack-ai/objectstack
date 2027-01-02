---
"@objectstack/metadata-protocol": minor
"@objectstack/cloud-connection": patch
"@objectstack/lint": minor
"@objectstack/spec": minor
---

**BREAKING**: publishing a dashboard, a report or a list-view chart on a dataset its package cannot reach is refused

A package could publish a dashboard or a report on a dataset of an app it does not declare as a dependency. The save and the publish answered `200`, and everybody who opened the item got `409 RESOURCE_CONFLICT`. A live save and a publish now ask the question the read asks. They refuse the item with `422 INVALID_METADATA`, under `widget-dataset-unknown` or `chart-dataset-unknown`, and the message names the package that holds the dataset and the dependency to declare. A name that two declared packages hold is refused too.

An override of an installed app's item is read as that app's item, so it is judged on what that app reaches.

A draft still saves. A dataset the live item already binds is not refused, so an item published before this change can still be edited. Copying a package and moving an item into one carry the binding as it is. `os validate`, `os lint` and `os build` answer as before.

FROM a dashboard, report or view on a dataset of an app that its package does not declare, TO the same item with that app under `dependencies` in the package's manifest.

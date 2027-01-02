---
"@objectstack/metadata-protocol": minor
"@objectstack/cloud-connection": patch
"@objectstack/lint": minor
"@objectstack/spec": minor
---

fix(metadata-protocol)!: publishing a dashboard, a report or a list-view chart on a dataset its package cannot reach is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill says which package's dataset a chart may bind

<!-- adr-0087: registered dataset-outside-closure-refused-at-publish -->

**BREAKING** accept-set narrowing at the metadata doors of a running system (Studio, REST `PUT /api/v1/meta/TYPE/NAME`, MCP).

A package could publish a dashboard or a report on a dataset of an app it does not declare as a dependency. The save and the publish answered `200`, and everybody who opened the item got `409 RESOURCE_CONFLICT`. A live save and a publish now ask the question the read asks. An install that writes through the save door, a package file's or a customization package's, asks it too. They refuse the item with `422 INVALID_METADATA`, under `widget-dataset-unknown` or `chart-dataset-unknown`, and the message names the package that holds the dataset and the dependency to declare. A name that two declared packages hold is refused too: only a user who may query exactly one of the two was ever answered with data. A user who may query both got the `409`, and one who may query neither was told that the dataset is not found.

An override of an installed app's item is read as that app's item, so it is judged on what that app reaches.

A draft still saves. A dataset the live item already binds is not refused, so an item published before this change can still be edited. A dataset that the same package publish writes resolves. Copying a package and moving an item into one carry the binding as it is. `os validate`, `os lint` and `os build` answer as before.

FROM a dashboard, report or view on a dataset of an app that its package does not declare, TO the same item with that app under `dependencies` in the package's manifest.

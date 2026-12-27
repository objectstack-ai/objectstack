---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): beside a disabled package's stored row, the reads serve the item an enabled package ships

Clause-②: no
Metadata-protocol: none

A disabled package holds no name (ADR-0150 D3). Where an enabled package ships an item in code and a disabled package has a published row of the same type and name, the reads answered the disabled package's content, labelled as the enabled package's item. It happened for `position`, `capability`, `translation`, `seed`, `datasource`, `external_catalog`, `theme` and `validation`, and for any type with no declaration of its own that the registry keeps one entry per name for. `view`, `action`, `doc` and `form` already served the enabled package's item.

- **By name (`GET /api/v1/meta/TYPE/NAME`, and through `_env`), in the type's list, in the draft preview where no draft is stored, and in the reads the runtime takes.** FROM the disabled package's body TO what the read answers with that row not stored: the enabled package's item, or a row stored under the enabled package, a third package or no package where one of those is the row the read serves. The same where the request names the enabled package (`?package=`), and where the disabled package's paired `.custom` package stores a row too.
- **`GET /api/v1/meta/TYPE/NAME/layers` of any type**, naming no package, where a second row stands beside the disabled package's: the enabled package's own, a third package's, or one in the disabled package's paired `.custom` package. FROM `409 RESOURCE_CONFLICT` naming the disabled package TO the layers. Where the rows of two or more enabled packages are refused there, they still are, and the message names those alone.

A save sent with a body such a read served no longer stores the disabled package's content for the enabled package (a `translation` takes that save; a `position`, a `capability` and the other sealed types are refused `403 NOT_OVERRIDABLE`, as before).

A server whose packages come from their manifests refuses to start while a stored `position` or `capability` row stands beside a package that ships the name, and refuses that package's install. That is unchanged, so for these two types the fix shows where items are registered another way.

Unchanged: the stored rows; every read while the disabled package is enabled, which is the case again once it is enabled, with no restart; a request that names the disabled package; every answer where no enabled package ships the item in code; and the per-package export list.

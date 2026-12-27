---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): beside a disabled package's stored row, the reads serve the item an enabled package ships

Clause-②: no
Metadata-protocol: none

A disabled package holds no name (ADR-0150 D3). Where an enabled package ships an item in code and a disabled package has a published row of the same type and name, the reads answered the disabled package's content, labelled as the enabled package's item. It happened for `position`, `capability`, `translation`, `seed`, `datasource`, `external_catalog`, `theme` and `validation`, and for any type with no declaration of its own that the registry keeps one entry per name for. `view`, `action`, `doc` and `form` already served the enabled package's item where one enabled package ships it.

- **By name (`GET /api/v1/meta/TYPE/NAME`, and through `_env`), in the type's list, in the draft preview where no draft is stored, and in the protocol's two execution reads (`getMetaItemForExecution`, `getMetaItemsForExecution`).** Code that reads the registry or the `sys_metadata` table itself is not covered. FROM the disabled package's body TO what the read answers with that row not stored: the enabled package's item, or a row stored under the enabled package, a third package or no package where one of those is the row the read serves. The same where two or more enabled packages ship the item (a `translation` through `/published` too), where the request names the enabled package (`?package=`), and where the disabled package's paired `.custom` package stores a row too.
- **`GET /api/v1/meta/TYPE/NAME/layers` of any type**, naming no package, where a second row stands beside the disabled package's: the enabled package's own, a third package's, or one in the disabled package's paired `.custom` package. FROM `409 RESOURCE_CONFLICT` naming the disabled package TO the layers, whose `overlay` is never the disabled package's row. Where the rows of two or more enabled packages are refused there, they still are, and the message names those alone.
- **Two or more enabled packages ship a `view`.** By name, through `_env`, `/published`, `/layers` and the preview: FROM `404`, when the disabled package's row was loaded first, TO what the read answers with that row not stored.
- **Two or more enabled packages ship a `dashboard`, an `email_template` or a `report`, and a row of it is stored under no package.** Beside a disabled package's row, by name, through `_env`, `/published`, `/layers`, the preview and the execution read: FROM `409 RESOURCE_CONFLICT` TO the row stored under no package, which is what these reads serve without the disabled package's row.
- **The disabled package depends on the enabled package that ships the item.** Its row was the `overlay` of `/layers`, with or without `?package=` naming the enabled package, and for a `view`, `translation`, `dashboard`, `email_template`, `report` or `permission` the document of `/published`. FROM that row TO the shipped item, with no overlay.
- **The type's list** shows no row of the disabled package's paired `.custom` package while an enabled package holds the name. FROM one more item: for a `view`; for a `translation`, `dashboard`, `email_template` or `report` two or more enabled packages ship; and for any type where an enabled package holds the item only as a stored row.
- **The disabled package ships the item in code too.** Beside two or more enabled packages that ship it, by name and through `_env`, `/published`, `/layers` and the preview: FROM `404`, for the types the registry keeps one entry per name for, TO what the read answers with that row not stored. In the list, where a stored row that counts was loaded before the disabled package's: FROM the shipped item TO that row, as by name.

No request that was answered is refused.

A save sent with a body such a read served no longer stores the disabled package's content for the enabled package (a `translation` takes that save; a `position`, a `capability` and the other sealed types are refused `403 NOT_OVERRIDABLE`, as before). The `version` of the by-name read and of `/layers` is now that of the row the save writes, where one is stored under an enabled package or no package, so a save that sends it back is stored. FROM `409 METADATA_CONFLICT`, which a new read did not cure.

A server whose packages come from their manifests refuses to start while a stored `position` or `capability` row stands beside a package that ships the name, and refuses that package's install. That is unchanged, so for these two types the fix shows where items are registered another way.

These answers still differ from what the same request gets with the disabled package's row not stored, as before this change:

- An `action` two or more enabled packages ship is refused `409` either way and names the same packages, but the message beside the disabled package's row is shorter.
- `/layers` of an `action` or a `permission` that one enabled package ships answers beside the disabled package's row and the rows of two enabled packages (an enabled package and its paired `.custom` package count as two), where it is refused `409` without the first. For an `action`, `overlay` there leaves out a row stored under no package.
- While a disabled package has a published row of an item one enabled package ships, the draft read, the preview and the `draft` of `/layers` take the shipping package's draft alone. Without that row they also read a third package's draft where it is the only one, take a draft of no package first, and refuse `409` between two packages' drafts.
- Where the disabled package ships the item in code too: a `hook`, `page`, `app` or `book` answers the enabled package's shipped item where that package's stored row is answered without the disabled package's; and a `doc` two or more enabled packages ship is refused `409` by name, and its list leaves out a stored row, where the row is answered without it.
- Where an enabled package that ships the item was installed on a running server after the rows were loaded, a read can answer the shipped item where a stored row is answered after a restart, or the other way round.
- A `_lock` in the disabled package's row is still reported as the item's: the write gate counts every stored row.

Unchanged: the stored rows; every read while the disabled package is enabled, which is the case again once it is enabled, with no restart; a request that names the disabled package; every answer where no enabled package ships the item in code, except the list bullet above and that a `/layers` refusal no longer names the disabled package; and the per-package export list.

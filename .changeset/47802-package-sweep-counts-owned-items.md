---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(metadata-protocol,app-shell): a package shows one item count in Studio's menu, its type tiles, its lists and its Issues page

Clause-②: yes
Metadata-protocol: none

`GET /api/v1/meta/diagnostics?package=<id>` counted items of other packages in `stats[type].count` and `stats[type].locked`: an object the package only extends, and, for a `<base>.custom` package, the base's item it overrides. With `package`, both now cover only the items that package owns. `scannedItems`, `total`, `entries` and `stats[type].packages` keep their meaning, and a sweep with no `package` answers what it did. A caller that needs the earlier number, with the extended and overridden items in it, reads `scannedItems` of a sweep with both `type` and `package`, or counts the rows of `GET /api/v1/meta/<type>?package=<id>`.

- In Studio, a package's count of a type is its own items plus the ones its `<base>.custom` package adds, which is what the type's list shows. The menu, the tiles on All Metadata Types and the Issues page read it the same way. The menu counted extended objects, and the tiles left the `.custom` package's items out.
- The Issues page of a package also lists what is wrong with the items its `.custom` package adds. When that package cannot be read, the page says so instead of "All clear".

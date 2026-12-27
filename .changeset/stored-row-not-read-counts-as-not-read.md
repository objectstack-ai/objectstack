---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

Clause-②: yes (widening) — `@objectstack/objectql`'s exported `SchemaRegistry` gains the public method `markObjectExtensionUnread(name, packageId)`; nothing accepted before is refused
Metadata-protocol: none

When the registry refuses a customization package's `object_extension` row, the access adjustment findings read that row as not read. Deleting a package's `object_extension` row withdraws the layer the row registered, also where another object's short name is the same.

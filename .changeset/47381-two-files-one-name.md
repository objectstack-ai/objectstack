---
'@objectstack/metadata': patch
'@objectstack/objectql': patch
---

fix(metadata,objectql)!: two metadata files that carry one name are refused, and a server with such a pair does not start

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape is removed or renamed, and no stored row is read or rewritten by an upgrade. What narrows is which set of files on disk the file loader accepts; the fix is to delete or rename one file, which no conversion can choose. -->

**BREAKING** for a host that reads its metadata from files (`filesystemLoader: true`, off by default, or `NodeMetadataManager` used directly). Two things that were accepted are refused, and one reload behaviour changes. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

- **Two files that carry one `name`.** With `object/sales/one.object.json` and `object/crm/two.object.json` both named `account`, one of them won by the speed of the disk, and the next start could pick the other. `loadMany`, `loadManyKeyed` and `list` now throw `AmbiguousMetadataStemError` (`AMBIGUOUS_METADATA_STEM`, `500`), and the message names both files.
- **The start, for that pair and for two files with one stem** (`twin.object.json` beside `twin.object.yml`). `MetadataManager.loadMany` and `loadManyKeyed` swallowed the refusal of one stem, so a server with such a pair started with no item of that type at all. Both now throw it, as `list` and `listNames` do, and a server that loads its files at start stops and names them. The engine's own reads of objects, views, apps, flows, hooks and actions at start let it through too, so this also holds with `bootstrap: 'lazy'`; a type the engine does not read at start is refused at its first read there.
- **On a running server nothing stops.** When a reload or a save makes the engine read its hooks or actions again and finds such a pair, it keeps the ones it has bound and logs an error that names both files. Nothing of that type saved since takes effect until the files are corrected.

Fix: delete all but one of the files the message names, or give each its own `name` (its own file name, for one stem).

Still accepted: one action or field name on two objects, one email template in two locales, two bodies that declare two locales, one name in two packages for a type stored per package, and files without a `name`. A file seen in two places while it is being moved is not refused: the loader looks again after 250 ms. Files are now read in path order, so a pair that is accepted is answered the same way every time. `limit` still bounds the items answered, but every matched file is read first.

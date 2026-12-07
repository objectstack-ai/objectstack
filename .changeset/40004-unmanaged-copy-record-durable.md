---
'@objectstack/cloud-connection': patch
'@objectstack/spec': patch
'@objectstack/cli': patch
---

fix(cloud-connection): an unmanaged copy stays "installed as a copy" after a redeploy and on every replica — the install-local door keeps its copy record in the environment's database (`sys_unmanaged_copy`)

Clause-②: yes (widening: sys_unmanaged_copy in PLATFORM_OBJECTS_BY_PACKAGE)
Metadata-protocol: none

- The install-local door's record of the unmanaged copies it made used to be one JSON file per base under its ledger
  directory. On a hosted environment that directory is the container's temporary directory, so after a redeploy, or on
  a replica that did not make the copy, the marketplace listing offered Install for a package the environment holds as
  a copy, and that install was refused with 409. The record is now one row per copy base in a new system object,
  `sys_unmanaged_copy`, which the door registers on the environment's data engine at `init` and writes under a system
  context in the same act as the copy. The listing's installed-as-copy answer, the purge, the reseed and the sample-data
  count read the same row on every replica and after every redeploy.
- Unchanged: the record is tied to the base's package-store row (`version` + `created_at`), so a later base under the
  same id is not the copy; a copy whose stored row the import did not state writes no record (fails closed); the
  uninstall cleanup removes the row; a passing package-store error still reads as "no row" (404, nothing deleted). A
  read of the record table that fails answers 503 and deletes nothing, as an unreadable record file did.
- Records already on disk are kept: a read that finds no row reads the file, moves its record into the table, then
  removes the file (on the first read that names the base, and on the listing's scan). A file that does not read as a
  record, or whose move fails, stays and answers as before.
- Limit: a copy made on a hosted environment before this release has no record, because its file was lost with the
  container that made it. For such a copy the listing still offers Install, and that install still answers 409; its
  sample data is not reachable by the purge. A copy made from this release on is recorded.
- A runtime whose kernel has no `manifest` service keeps the record under the ledger directory, as before; a data engine
  that refuses to register the object is logged at `error` with the consequence.
- `@objectstack/spec`: `PLATFORM_OBJECTS_BY_PACKAGE['cloud-connection']` (and so `PLATFORM_PROVIDED_OBJECT_NAMES`) lists
  `sys_unmanaged_copy`.
- `@objectstack/cli`: `os migrate plan` / `apply` compose the install-local door that `os serve` mounts (under
  `serve`'s own wiring rule, `OS_CLOUD_URL=off` included) for its declarations, so `sys_unmanaged_copy` is a table the
  plan examines and creates, as the serving boot does.

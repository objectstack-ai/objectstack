---
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-audit': patch
---

perf(metadata-protocol): installing an app as an editable copy asks a remote database less

Clause-②: no
Metadata-protocol: none

An unmanaged install saves every item of the package through the save door, one after another. On a hosted environment each request is a round trip, and three parts of the install sent one or more for every item where one answers for all:

- **Audit rows.** The `sys_audit_log` and `sys_activity` rows of the saves are now written together, at the latest one second after the write they record or after 100 writes. They are the same rows, with the time of the write, in the same order, also when the install is refused and rolled back. While an install runs, a reader of the audit log can find its newest rows up to a second later than before. If the server process stops in the middle of an install, the audit rows of about its last second are lost while the items they record are stored; before, at most those of the write in progress were.
- **Stored objects.** The objects of the package are read back in one request before they are judged together.
- **Tables.** Each object's own save brings its table to the definition. The install no longer asks for every table a second time at the end, only for one whose save could not register the object or make its table, or whose definition has changed since.

What an install writes, answers and refuses is unchanged. A managed install and a duplicated package are not affected.

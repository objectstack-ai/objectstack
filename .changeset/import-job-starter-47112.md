---
'@objectstack/rest': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

fix(rest,ui): the person who starts a background import can follow, cancel and undo it

Clause-②: yes (widening)
Metadata-protocol: none

A person who may import into an object, but holds no read permission on `sys_import_job`, was told that a background import had failed with 0 rows although every row was saved, and could not undo it. An app no longer has to grant anything on `sys_import_job`:

- **Your own jobs are open to you.** Progress, results, cancel and undo work for the person who started the job, in the organization they work in, and `GET /data/import/jobs` lists their own jobs to a person who may not read the job object.
- **Other people's jobs stay as they were**: refused without a read permission on `sys_import_job`, open with one.
- **An undo keeps to your permissions on the records.** A record you may not delete or change is reported and stays.

When the import wizard cannot read a job it started, it now says that the result is unknown and asks to check the records first. It said "Import failed, 0 imported", and importing the file again created duplicates.

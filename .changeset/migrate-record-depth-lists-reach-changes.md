---
'@objectstack/plugin-security': patch
'@objectstack/cli': patch
---

feat(cli): `os migrate record-depth` lists the people whose record reach changes when a record depth is read post by post

Clause-②: yes (widening)
Metadata-protocol: none

**The rule it measures.** A record depth (`readScope` / `writeScope`) is read post by post: a unit depth applies in the unit the post is anchored to, and for a post without a unit in every unit the person belongs to; `own_and_reports` stands beside another post's unit depth; and a write depth counts when the post's sets, together with the person's direct grants and the `everyone` baseline, grant a write on the object.

Run `os migrate record-depth` against a deployment's database before upgrading. It writes nothing: no row, no table, no file.

For each person, object and read/write it compares two reaches, `unit_and_below` expanded to the units below:

- **reach before**: one depth, the widest the person holds, over all of the person's units (every unit their valid assignments name or, when none names one, the units they are a member of);
- **reach after**: what each post's depth reaches, added up.

Everyone whose two reaches differ is listed. What is gained is counted and shown apart from what is lost, and first. Each change comes with the object, the units by name and what to do about it: set the unit on the assignment, anchor it at a common parent unit, use a second position (one person holds a position once in an organization), replace a direct grant with a position, or add the write grant a write depth needs, to the post's position or directly.

A section of its own names every assignment without a unit that brings a unit depth to a person who belongs to several units, whether or not their reach changes: the depth applies in each of them. Another one, for information, names the people whose posts bring different depths in different units.

**Unaffected**: a deployment where no assignment names a unit and nobody holds the sets that name one object through more than one post, counting the direct grants, the `everyone` baseline and a membership role as posts. The list is then empty.

The list states what it does not cover. `--json` prints one document. `--preset` and `--dev` mean what they mean to `os serve`; run it with the environment the deployment boots with, since the permission sets are read from the same composition. It exits `0` when the list was made, whoever it names, and `1` when it could not be made.

`@objectstack/plugin-security` exports the comparison as `buildRecordReachReport`.

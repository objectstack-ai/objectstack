---
'@objectstack/plugin-security': patch
'@objectstack/cli': patch
---

feat(cli): `os migrate record-depth` lists the people whose record reach changes when each post's record depth applies in the post's own unit

Clause-②: yes (widening)
Metadata-protocol: none

Run it against a deployment's database before upgrading. It writes nothing: no row, no table, no file.

For each person, object and read/write it compares two sets of business units, `unit_and_below` expanded to the units below:

- **reach before**: one depth, the widest the person holds, over all of the person's units (every unit their valid assignments name or, when none names one, the units they are a member of);
- **reach after**: each depth in the unit it is held at; a post without a unit, a direct permission set grant, the `everyone` baseline and a membership role apply in the person's own units.

Everyone whose two sets differ is listed, in either direction, with the object, the units by name and what to do about it: give the assignment its unit, assign the same position in the other unit, or replace a direct grant with a position. The list states what it does not cover.

`--json` prints one document. `--preset` and `--dev` mean what they mean to `os serve`; run it with the environment the deployment boots with, since the permission sets are read from the same composition. It exits `0` when the list was made, whoever it names, and `1` when it could not be made.

`@objectstack/plugin-security` exports the comparison as `buildRecordReachReport`.

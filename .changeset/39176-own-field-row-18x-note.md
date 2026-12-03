---
'@objectstack/spec': patch
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --from 18` says which 18.x release its own-field-row answer describes, and what differs for a source last run on an earlier 18.x

Clause-②: no
Metadata-protocol: none

Who sees it: a developer running `os migrate meta --from 18` (with or without `--write`) or `os migrate meta --stored` to move a project or deployment to protocol 19.

- **The own-field-row list names its releases.** The list of own field rows beside Modify All that protocol 19 narrows printed a "protocol 18" answer that is the one 18.3.0 to 18.6.0 give. Its header and each row's protocol-18 line now say so.
- **The View All and Modify All manual change carries a note for an earlier 18.x.** `--from` names a major, so the tool cannot tell which 18.x a source last ran on. The note, printed in every run that crosses into 19 whether the list is empty or not, says what differs:
  - from 18.3.0 to 18.5.0 View All also read a field over the set's own `readable: false` row, so beside View All without Modify All that row now hides its field and is not listed: delete it where the set's holders should still read the field;
  - before 18.3.0 neither bit cast a field vote, so a listed row already answered as it does on 19, and the `viewAllFields: true` the command writes opens a field another set hides, which that source never did: delete it where the set should not read such fields.
- The entry's "fewer fields seen, never a field opened" now holds only for a source last run on 18.3.0 or later, and says so.

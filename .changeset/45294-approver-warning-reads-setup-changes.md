---
"@objectstack/lint": patch
"@objectstack/metadata-protocol": patch
---

fix(metadata-protocol): the approver warning reads an app's rights as they were changed in Setup

Saving a flow warns when a step after an approval writes something the approver may not write (`flow-decider-write-ungranted`). It read an installed app's permission sets and positions as the app ships them, and not the changes an administrator made to them in Setup, which a run does read. So after a right was added in Setup the warning still asked for it, and after one was taken away the save said nothing although the flow would fail.

- Saving a flow or a permission set now judges the rights in force: the app's own set or position with the changes made to it in Setup, the app's default set included. A position from which Setup removed the only permission set gives its holders nothing more than everybody has.
- A change that cannot be read counts as it does in a run: the set or the position then grants nothing.
- Changing a set or a position in Setup does not warn yet. Save the flow again after such a change.
- In an app of several packages, `os validate`, `os build` and `os lint` report a step once, judged by the whole app and its first permission set marked `isDefault`. They judged it by the flow's own package alone as well, and so could ask for a right the app's default set already gives.

It stays a warning: no save, build or publish is refused. A save reads the database no more often than before. `os validate` judges the app as it ships.

Clause-②: no
Metadata-protocol: none

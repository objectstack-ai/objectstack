---
'@objectstack/cli': patch
---

fix(cli): `os migrate protocol` says when a refused run is on a deployment that has already switched, and `--json` says when a run is still owed

Clause-②: yes (widening)
Metadata-protocol: none

A run of `os migrate protocol --to 19 --apply` that switches while an installed app cannot be read leaves the forms it could not place without the app, and says to run it again once the app loads. Two things change for that second run:

- **A refused run on a switched deployment says so.** It can be refused for a cause the first run could not see. Its words no longer tell the operator to act "on the release you are running now, before the upgrade": they say the deployment has already switched and stays switched, and that each action is taken on the release it runs now. A deployment that has not switched yet is refused with the same words as before.
- **`--json` names the run that is owed.** The answer of a run that switched carries `runAgainOnceLoaded`: each installed app the run could not read (`package`, `version`, `file`), and an empty list once every installed app was read. A script tells a finished switch from one that owes a run by that list alone. The member is new; nothing else in the answer changes.

---
'@object-ui/app-shell': patch
---

fix(setup): the "check a person's access" object picker lists the apps first and the platform's internal objects last

Clause-②: no
Metadata-protocol: none

In Setup → Access Overview → "Check if someone can access", the object picker now groups its objects the way the overview table classifies them. The apps come first, ordered by app name. Next comes a "Platform" group (平台) with only the platform objects the table lists among the others: those a position other than every member's baseline reads, or someone reads through a personal exception. Last comes "Other system objects (N)" (其他系统对象（N）) with exactly the platform objects the table folds under "N more system objects". Objects are sorted by label inside each group, and the group order no longer depends on the order the server lists objects in.

Before, the platform group (well over a hundred objects on a typical deployment) could sit between the app groups. Every object is still offered, and nothing about who may access what, or about the explain answer, changed. No prop or metadata changed. Nothing to migrate.

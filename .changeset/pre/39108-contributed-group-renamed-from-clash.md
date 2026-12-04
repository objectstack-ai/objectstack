---
'@objectstack/objectql': patch
---

fix(objectql): a contributed navigation group's `renamedFrom` that clashes with the target app is announced

Clause-②: no
Metadata-protocol: none

A navigation group that a package contributes through `navigationContributions[]` may carry `renamedFrom`, but the app-level rule that refuses two groups claiming one retired id never saw it: the contribution fold merges the group in after the app is parsed. When the contributed group's `renamedFrom` listed an old id that a group of the app (or an earlier contributed group) already claims, a contribution naming that id landed in whichever claimant came first in the navigation tree; when it listed an id that is a live group id of the app, the entry was never read. Neither said anything.

The fold now prints one warning per clash, once per registry, naming the contributing package, its group, the old id and the other side (the app's own group, or the other package and its group). Two contributed groups from different packages claiming one old id are reported the same way. Nothing is refused and nothing moves: the items land exactly where they did before. The warning is a registry log line at `warn`; it carries no new diagnostics code and does not enter `getAppNavDiagnostics()`, which still lists relocations only.

What to do when you see it: remove the old id from the contributed group's `renamedFrom`, unless that group really took the id over, in which case the other claimant drops it.

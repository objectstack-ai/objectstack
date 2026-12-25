---
'@objectstack/runtime': patch
---

fix(runtime): an app whose content lives only in `packages[]` loads without a top-level `manifest`

Clause-②: no
Metadata-protocol: none

A stack may carry `packages[]` and no top-level `manifest`. `os validate` and `os build` accept it, but the server took it for an empty environment: none of its packages was registered, the log said nothing, and every record request answered `404 OBJECT_NOT_FOUND`. `os dev`, `os serve` and `os verify` all met it, so `os verify` ended with exit 1 on an app without a fault.

- **Every package of such a stack now loads**: its objects, hooks, permission sets, seed data and the rest, as they do under a project `manifest`.
- **The app takes its name from one of the packages**, for the log and the plugin's name (`plugin.app.<id>`): of the packages with `type: 'app'`, or of all of them when none is, the one whose `id` sorts first. The order of the list does not count. To choose the name yourself, declare a top-level `manifest`.
- **Each package's `engines.protocol` is checked** at boot, because there is no project `manifest` to declare one.

A stack with a `manifest` boots as before. One that has neither a `manifest` nor `packages[]` content is still an empty environment, and top-level items beside `packages[]` without a `manifest` are still refused.

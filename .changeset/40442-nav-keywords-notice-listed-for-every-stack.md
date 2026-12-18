---
"@objectstack/spec": patch
---

Clause-②: no
Metadata-protocol: none

`os migrate meta` now lists the `nav-keywords-empty-list-refused` upgrade note for every stack. It used to leave the note off a stack that declares no `apps` and no `translations`, but a package can also author navigation items in `manifest.navigationContributions[].items`, where an empty `keywords: []` is refused too, and the relevance question cannot read that carrier. A stack that contributes navigation through its manifest therefore no longer reads as unaffected. What is refused, and how, is unchanged. (objectstack#40442)

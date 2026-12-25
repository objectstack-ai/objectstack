---
'@object-ui/app-shell': patch
---

fix(app-shell): the flow page's header in Studio keeps the run status in view

Clause-②: no
Metadata-protocol: none

- With the Properties panel open (as a flow opens), the header of a flow left out everything it says about it, the run status first of all. A flow that is switched on but does not run on this deployment showed only the "Switched on" switch. The header now shows the status first and always keeps its room; the trigger, the run identity and the version follow while they fit, and the hover text names the ones left out.
- Where that leaves the flow's name too little room, the header's tools move to its ⋯ menu and the action labels fold to icons, as they already did for a long name. A name longer than its room is cut and whole in its tooltip. On a title row under 640 px the header still shows no such text.

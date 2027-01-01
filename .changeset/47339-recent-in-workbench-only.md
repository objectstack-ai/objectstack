---
"@object-ui/app-shell": patch
---

feat(app-shell): an app's sidebar drops Recent on a desktop, and the workbench home's Recent leaves objects out

Clause-②: no
Metadata-protocol: none

From 768 px up, the sidebar of every app except the workbench no longer draws the Recent section. The workbench lists what was opened in every app. The phone drawer keeps its Recent section.

The workbench home's Recent no longer lists objects and their list views, which an app's menu opens in one click, so the records a person goes back to are no longer pushed down. Records, dashboards and pages stay. The workbench sidebar's Recent, drawn between 768 and 1023 px, still lists every kind.

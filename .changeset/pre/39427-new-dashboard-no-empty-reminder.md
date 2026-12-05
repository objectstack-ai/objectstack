---
'@object-ui/app-shell': patch
---

fix(app-shell): naming a new dashboard in the design mode no longer toasts that the dashboard is empty

Clause-②: no
Metadata-protocol: none

The design mode's 「Add menu item → New dashboard」 creates the dashboard empty, publishes it and opens it in edit. Its publish answered the runtime authoring gate's `dashboard-without-widgets` reminder, and the console toasted it right away: 「Published — the authoring check raised 1 advisory finding(s)」 over the rule's English text, for a dashboard the admin had only just named. The create now declares that one finding of that one write, and the advisory toast leaves it out. Everything else is unchanged: any other finding on the same publish still toasts, the menu's own write still toasts its findings, the door's response still carries the finding, and a later publish of a dashboard that is still empty (the on-page editor's Save, an API, CLI or AI publish) still reports it.

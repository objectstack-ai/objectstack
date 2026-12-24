---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

fix(app-shell): "Check if someone can access" says that a row rule still applies beside View All

In Setup, Access Overview, the answer for a person who holds a View All set and a set with a row rule said they can
view "all of them (View All)", also when the row rule leaves them no record. It now says that they see only the
records the row rules let them see, and names the permission set where the server's answer names one. For an edit or a
delete the server does not say what narrows the records, so the answer adds that row rules may leave fewer and points
to checking one record. Answers with no row rule read as before.

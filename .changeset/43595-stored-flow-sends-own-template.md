---
'@objectstack/service-automation': patch
'@objectstack/plugin-email': patch
'@object-ui/app-shell': patch
---

fix(service-automation,app-shell): a package's emails keep going out after the package is duplicated

Clause-②: no
Metadata-protocol: none

Duplicating a package in Studio keeps the names of its email templates, so two packages then hold one template name. From that moment the flows of the original, and those of the copy, could not send it: the delivery failed with `409`, "held by 2 packages". The template's preview in Studio failed the same way.

- **Sending.** A flow made in Studio now sends its own package's template when more than one package holds the name. This also covers a notification that was already waiting when the copy was made, if it was sent by this version. A notification that an earlier version put in the queue still carries no package: while two packages hold the name its delivery stays refused, so run the flow again for those.
- **Previewing.** The template page in Studio asks for the template of the package it is open on, its unpublished draft included.

Nothing else changes: a flow that sends a template from another package, or one that belongs to no package, still sends it, and a flow that belongs to no package is still refused a name that two packages hold.

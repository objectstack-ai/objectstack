---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Studio's metadata form now draws a composite field's sub-field issue on that sub-field's own row. Saving an agent with a write-back object but no field showed "Write-back → field: A name is required." on the Write-back row, the sub-field's internal key in the message; the required hint now sits under the Field picker itself, as its plain message. A composite shown behind a settings popover keeps the hint on its row, because its sub-fields are not on screen until the popover opens. Nested forms, repeaters and the page's issue banner are unchanged.

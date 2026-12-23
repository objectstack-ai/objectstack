---
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
---

fix(plugin-detail, fields): on a phone the record's stage tag and the remaining form controls are 44 px tap targets

Clause-②: no
Metadata-protocol: none

Below the `sm` width, the stage tag in the record header, the checkbox and the switch, the location field's two boxes and its "Use my location" button, the image field's upload button and the tag input can each be tapped in an area of at least 44 by 44 px. The stage tag, the checkbox and the switch are drawn at the same size as before; only the area around them that answers a tap is larger. From `sm` up nothing changes size.

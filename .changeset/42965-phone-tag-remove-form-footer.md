---
'@object-ui/components': patch
'@object-ui/fields': patch
---

fix(fields, components): on a phone a tag's remove button and the form's own buttons are 44 px tap targets

Clause-②: no
Metadata-protocol: none

Below the `sm` width, the button that removes a tag in a `tags` field can be tapped in an area of 44 by 44 px that is part of the tag and lies over no other control. A tag is drawn 32 px high there, and a tag longer than the line wraps, so its remove button stays on the screen and the page no longer scrolls sideways. The Cancel, Reset and Submit buttons the form renderer draws are 44 px high at that width. From `sm` up nothing changes.

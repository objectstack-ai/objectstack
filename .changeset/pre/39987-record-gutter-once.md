---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
---

fix(app-shell, plugin-detail): the record page pads its sides once, and its body lines up with the header row

Clause-②: no
Metadata-protocol: none

Who sees it: anyone opening a record, on the full page or in the side preview, at any width.

- **Before:** the record page's scroller and the page drawn in it each padded the sides (12 px below 640 px, 16 px from 640/768 px, 24 px from 1024 px), so the body sat 24, 32 or 48 px in from the main column while the header row above it sits 12 px in.
- **Now:** the scroller pads no sides and the page pads its own. A record page laid out from the object's fields pads 12 px at every width, the header row's own padding, so its body lines up with the header row on the full page and in the side preview. An authored page keeps its own padding (12, 16 or 24 px by width), once. What else the scroller draws beside the page (a print page's on-screen Print row, the approval band, the appended approvals and attachments panels, the provenance footer and the inline-edit Save bar) takes the page's own side inset, so it lines up with the page's cards. Printed paper is unchanged: only the page is printed.

---
'@object-ui/app-shell': patch
---

fix(app-shell): the record page pads its sides once, so the body is one padding in from the main column instead of two

Clause-②: no
Metadata-protocol: none

Who sees it: anyone opening a record, on the full page or in the side preview, at any width.

- **Before:** the record page's scroller and the page drawn in it each padded the sides (12 px below 640 px, 16 px from 640/768 px, 24 px from 1024 px), so the body sat 24, 32 or 48 px in from the main column while the header row above it sits 12 px in.
- **Now:** the page pads its own sides (the laid-out record page and an authored page alike, as each already padded its own top), and the scroller pads none. What else the scroller draws beside the page (a print page's on-screen Print row, the approval band, the appended approvals and attachments panels, the provenance footer and the inline-edit Save bar) takes the page's own side inset, so it lines up with the page's cards. Printed paper is unchanged: only the page is printed.

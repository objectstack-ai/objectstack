---
'@object-ui/app-shell': patch
---

fix(console): the record panel beside a list keeps a value typed in it when it closes or shows another record

Clause-②: no
Metadata-protocol: none

- A value typed in place in the record panel is saved when the panel is closed with ✕ or by the list's name, and when the record is opened as a full page. It was dropped without a word. The panel that a related record opens over a record page does the same.
- When something in the panel is still unsaved after that press, the page's own question comes first: on Cancel the panel stays on its record with the value. This covers another row's "Open in side panel", a lookup value of the list, Previous and Next, and a record opened inside the panel.
- With nothing unsaved, each of these works at once, as before.

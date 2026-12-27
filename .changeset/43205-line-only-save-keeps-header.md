---
'@object-ui/plugin-form': patch
---

fix(plugin-form): saving only the lines of a record leaves its header as stored

Clause-②: no
Metadata-protocol: none

Editing a record together with its child rows (an invoice and its lines) and saving only a line also wrote every header field as the form first read it. A header value another person had changed in the meantime went back to the old one. Such a save now writes the lines alone.

- A header field is written only when the user changed it.
- A `totalField` total is written only when it differs from the stored total.
- A save with nothing changed sends no request and closes as saved.
- `onSuccess` always receives the header record. When a save that closes the record wrote its header last, it used to receive the first line's result.
- A save that did change the header is still checked against the version the form read, and a stale one still opens the Save conflict dialog.

---
"@object-ui/plugin-form": patch
---

fix(ui): Save on a line-items block waits for a file that is still uploading

Clause-②: no
Metadata-protocol: none

A `record:line_items` block on a record page has its own Save. It stayed on while a file in a line was still
uploading, so the line was saved without the file and no message said so. Save on the block now waits for the
upload, as the record forms and the page's own Save already do: it is off, reads "Uploading…", and the block says
"Wait for the upload to finish before saving." When the upload ends or fails, Save is on again.

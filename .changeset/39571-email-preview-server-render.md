---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): the email-template preview shows the server's real rendering of the saved template, with the sample values you type

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator previewing an email template in Studio.

- **Before:** the pane substituted `{{var}}` and `${var}` in the browser with its own two regular expressions. It left formatter holes (`{{ amount | currency:EUR }}`) raw, wrapped triple-brace link holes in stray braces, did not escape values, substituted `${name}` (which the mail leaves as text), and showed a dash in From and To rows read off keys the template schema does not declare.
- **Now:** the pane asks the render door (`POST /api/v1/email/render`) to render the saved template, its pending draft included, with the typed sample values, and shows the subject and body exactly as a send would produce them, or the refusal a send would raise (a missing required variable, a refused hole). It labels whether it rendered the pending draft or the published version, and in which language. For a draft it shows the publish verdict: passes, would be refused (with the reasons), or not checked (the draft may have been published or discarded since), never "passes" without a verdict. The sample inputs are the holes the mail grammar reads. The From and To rows are removed. Edits show after they are saved and the preview is refreshed.

---
'@object-ui/console': patch
---

fix(console): the first-run checklist shows a default currency that is in use as locked

Clause-②: no
Metadata-protocol: none

The organization basics form in the first-run checklist drew Default currency as an ordinary editable field while the Setup → Localization page said it was locked, so an administrator learned only at Save that the change is refused.

While the server says the currency is in use, the field in this form is now disabled, carries the same "Locked while in use" badge as the Localization page, and shows the server's sentence about what uses it and when it can change again. The other fields in the form still save. The field stays editable while nothing uses the currency, and while it is in use but not set yet.

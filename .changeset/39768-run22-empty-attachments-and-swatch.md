---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(ui): an empty Attachments panel asks for no upload from a person who cannot make one, and Studio shows a colour with transparency

Clause-②: no
Metadata-protocol: none

- An empty Attachments panel told a person without the right to upload "No attachments yet. Upload a file to get started.", with no upload control beside it. It says "No attachments yet" now, in all 11 languages. A person who can upload sees the drop line, as before. The text key `detail.noAttachments` keeps its name.
- In Studio, the swatch of a hex colour with transparency (`#1574`, `#1155dd44`) shows that colour. It was grey.

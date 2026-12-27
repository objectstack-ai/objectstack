---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

fix(fields,i18n): a refused picture or file is announced, names the accepted kinds in words, and leaves the avatar button its own width

Clause-②: yes (widening)
Metadata-protocol: none

- The avatar field's upload button keeps its own width when a message shows under it. It stretched to the width of the message.
- When a picked file is not of an accepted type, the avatar, image and file fields say "images" where they printed the pattern `image/*`, in every shipped language. File endings and other patterns are shown as the field declares them.
- The image and file fields, and the file cell of an editable grid, announce a refused pick or a failed upload to a screen reader, as the avatar field already did.
- Language packs gain one key, `fields.file.acceptImages`.

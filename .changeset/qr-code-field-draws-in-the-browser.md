---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

fix(fields): a QR code field draws its code in the browser

Clause-②: yes (widening) — widened face: three new `fields.qrCode` keys in @object-ui/i18n (its TranslationKeys and all eleven locale packs)
Metadata-protocol: none

- A QR code field draws its code in the browser. The encoder loads when a code is first shown.
- "Show QR" on a read-only field shows the code under the value, as the editable field does.
- A value too long for a QR code says so in place of the picture, and so does a code that could not be drawn. While a new code is being drawn, the previous value's code is not shown.
- Language packs gain three keys: `fields.qrCode.alt`, `fields.qrCode.tooLong` and `fields.qrCode.failed`.

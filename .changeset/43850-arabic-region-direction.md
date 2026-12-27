---
'@object-ui/i18n': patch
---

fix(i18n): Arabic with a region in its tag is laid out right to left

Clause-②: no
Metadata-protocol: none

- `isRTL` and `getDirection` read the language of a tag, so `ar-SA`, `ar-EG`, `fa-IR` and `he-IL` are right to left, in any letter case. Before, only the bare codes `ar`, `he`, `fa` and `ur` were, and a console whose workspace language named a country showed Arabic texts in a page laid out left to right.
- A script named in the tag decides alone: `az-Arab` is right to left, `ur-Latn` is left to right.

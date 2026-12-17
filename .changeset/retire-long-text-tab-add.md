---
'@object-ui/i18n': patch
---

chore(i18n): retire the unused `detail.longTextTabAdd` key from all 11 locale packs

Clause-②: no (narrowing)
Metadata-protocol: none

Nothing reads `detail.longTextTabAdd` since the long-text tab add control was removed. The key is deleted from the `ar`, `de`, `en`, `es`, `fr`, `ja`, `ko`, `pt-BR`, `ru`, `zh-Hans` and `zh-Hant` packs. A host that overrides this key in its own pack keeps working; the override is simply never looked up.

<!-- adr-0087: not-required (no-migration-prescription) a console translation key, unused since #41519; no metadata author writes or reads it -->

---
'@object-ui/i18n': patch
---

chore(i18n): remove the unused `view.savedOutsideApp` and `report.builder.savedOutsideApp` messages from all eleven bundled locales

Clause-②: no
Metadata-protocol: none

Nothing reads them any more: #38149 replaced the package-less save with an ask to pick or create a package, or a refusal, so the notice saying a view or report was saved outside the app is never shown.

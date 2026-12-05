---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(app-shell): a custom page selected in design mode offers "Design this page in Studio"

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator who may author metadata, in an app's design mode, on a custom app page.

- **The page shows a strip with 「Design this page in Studio」.** It opens the page's item in Studio; Studio's back button returns to the page. The page itself stays read-only: custom pages are designed in Studio, not in place (objectstack#39378, epic objectstack#39368).
- **With changes staged it asks first.** It uses the mode's own question, 「Leave Design mode? Your unsaved changes will be lost.」; with nothing staged it opens at once.
- **Absent** outside design mode, for a caller the Studio design gate refuses, and for a package Studio cannot write.

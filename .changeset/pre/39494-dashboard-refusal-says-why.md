---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): in design mode, a dashboard that cannot be edited says why, including when the check itself fails

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator who selects a dashboard in design mode that the mode will not let them change.

- **The refusal's detail is shown under its line.** A dashboard refused because its app has no package to customize, or because it could not be read, now shows the reason the read gave beneath the refusal line.
- **A check that fails now says so.** If the check of whether the dashboard can be edited itself throws, the page stays read-only and reads "Could not check whether this dashboard can be edited", with the error's message beneath it, instead of showing nothing.
- The new line is translated in all eleven language packs.

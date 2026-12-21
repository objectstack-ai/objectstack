---
'@object-ui/app-shell': patch
---

fix(app-shell): the marketplace names an organization's own packages and the suggested permission set in the reader's language

Clause-②: no
Metadata-protocol: none

Two places in the marketplace read a package's default language even when the package ships the reader's. The cards under "Your organization" now show the name and description from the listing's `translations`, as the public cards do, and so do the messages and the confirm of an install started there. The install confirm now names a permission set it suggests for everyone by the label the package's own translation bundles give it (「CRM 用户」), the name the set carries once the package is installed. A package that ships no translation for the reader's language reads as before.

The organization cards need a control plane that serves `translations` on its organization catalog; an older one leaves the default language in place.

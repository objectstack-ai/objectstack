---
'@objectstack/metadata-protocol': patch
'@object-ui/app-shell': patch
---

fix(studio): extension types appear in the Studio menu and All types

Clause-②: no
Metadata-protocol: none

Studio's menu and its All types page list a package's types from the metadata diagnostics sweep (`GET /api/v1/meta/diagnostics`). That sweep skipped every type with no type schema: the four extension types (object, picklist, position and permission set extensions) and external catalogs. So a package's position adjustments, permission set adjustments, object extensions and picklist extensions never had a menu row, and All types read "None yet", although their lists showed the items.

The sweep now counts every registered type. Types with no schema still add no validation findings; only their counts are new. On a base package, a type only its customization package holds is listed too, as its count already was.

Position extensions and permission set extensions are written only in Setup. Studio lists them read-only: their menu row opens the Setup page that changes them (Positions, or Permission sets) for whoever may open Setup, and their Studio list and items offer no New, edit or delete, their All types tiles read Read-only, with a "Read-only · Open in Setup" line above them. Object and picklist extensions keep their Studio list as before. Nothing to migrate.

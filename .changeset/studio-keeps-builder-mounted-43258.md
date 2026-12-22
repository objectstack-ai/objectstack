---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

Studio keeps its builder mounted while you move between a package's pages

Clause-②: yes (widening)
Metadata-protocol: none

Moving between a Studio section page (`/studio/<package>/overview`) and a type
list (`/studio/<package>/metadata/<type>`) used to tear the whole builder down
and build it again, and every move read the packages, the metadata types and the
diagnostics again. The builder now stays mounted for as long as the package is
the same: it sends those reads once, and the left menu keeps its scroll position
and its search text. A page that reads the package list for itself still does.

- Opening another package still starts clean: the builder is new for each
  package. A base package and its customization package count as one.
- The Pending changes sheet closes when the section changes.
- The create form of one metadata type is never reused for another type.
- What a page writes shows around it at once: deleting or resetting an item,
  copying a flow or a permission set, and adding a picklist option update the
  menu's counts and the Overview without a reload.
- On a phone, a properties panel left open closes when the section changes.
- `StudioPillarRedirect` takes a new optional `area` prop, for the addresses
  under `metadata/`, where there is no old pillar to redirect.

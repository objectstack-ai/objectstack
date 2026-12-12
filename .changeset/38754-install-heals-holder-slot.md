---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: installing a second holder of an overlay name takes back the package-less row the read-side hydrator laid into the first holder's registry slot

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered package-less-overlay-row-holder-slot-on-install -->

**BREAKING** for a reader of a holder's registry item, shipped as `patch`: no key an author writes changes (`Metadata-protocol: none`). A package-less `email_template`, `dashboard` or `report` row of a name one installed package holds is that package's customization, and the read-side hydrator lays it into its registry slot. When a second package that holds the name is installed after that hydration, FROM the first holder's registry item, its scoped list (`GET /api/v1/meta/TYPE?package=ID`) and the registry list scoped to it answering the environment's row as the holder's own until the next unscoped hydration, TO each holder answering its own item at once, inside the install, as the hydrator lays it with both installed. The heal that does this at a re-enable (`package-less-overlay-row-holder-slot-on-reenable`) now also runs at every install, on every install door. The same heal moves one more state: where every holder of the name is disabled and the row wears no package's envelope, a new enabled holder that arrives by install now takes the row as its customization inside the install, where before only an enable or the next unscoped hydration did. An install refused by a later member of its artifact puts the first holder's customization back. The protocol's reads naming no package are not moved: beside two holders that ship the name they serve the environment's row and state no package, and `?package=ID` answers `409` while that row is stored.

The fix for a caller that relied on the old answer: move the customization into the declared override of the holder it customizes. `os migrate meta --from 18` lists the entry.

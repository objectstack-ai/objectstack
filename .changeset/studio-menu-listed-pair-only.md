---
"@object-ui/app-shell": patch
---

Opening Studio on a package nobody customized no longer logs a failed request. Studio's left menu read the diagnostics of the package's customization pair (`<package>.custom`) on every open, whether or not that pair existed; without one, the server swept every metadata type and then answered 400. The menu now asks the package list first and reads the pair, and the package's customizations, only when the pair is listed. A pair made while Studio is open is picked up as before, and the menu's own counts wait for none of this.

Clause-②: no
Metadata-protocol: none

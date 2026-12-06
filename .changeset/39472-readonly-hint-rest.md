---
'@object-ui/app-shell': patch
---

fix(app-shell): the flow designer and the permission-set matrix say an edit on a customizable read-only package is saved as a customization

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator opening a flow or a permission set of an installed (read-only) package under Studio's All metadata.

- On a read-only package that Studio customizes (listed, not a kernel package, the customization door open to this caller), the flow designer's read-only mark and its inspector's lock reason, and every locked control of the permission-set matrix, now give the same reason the package switcher gives: changes are saved as this environment's customization and the package stays as installed. They used to tell the administrator to switch to or create a writable package.
- A kernel package, a package whose customization door is walled off for the caller, and the permission matrix outside Studio keep the read-only reason. The verdict is the one the All metadata area already computes for creating items in the customization package; nothing new is read.
- The flow's on/off switch keeps the read-only reason: customizing a flow does not unlock that switch.

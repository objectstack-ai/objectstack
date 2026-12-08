---
'@object-ui/app-shell': patch
---

fix(studio): on a read-only package, the permission matrix's disabled controls and the package menu's greyed items say why

Clause-②: no
Metadata-protocol: none

Who sees it: every Studio user opening a permission set or the package menu on a read-only (installed or code) package. What is disabled is unchanged; each disabled control now gives its reason.

- **Permission-set matrix.** Every control the matrix locks (object CRUD and the other permission boxes, the record-scope pickers, the row bulk buttons and the folded Bulk menu, the field Read and Edit boxes, an empty field condition) opens the reason in a tooltip on hover and is described by it for assistive technology. The matrix is one keyboard tab stop while locked, a group described by the reason whose tooltip opens on focus, so Tab no longer skips the locked grid silently and a read-only grid does not cost a tab stop per box. The reason is the read-only badge's own hint, so it names the gate that closed: a read-only package, the wall, a set a package ships, a type with no runtime write channel, or a caller without `manage_metadata`.
- **Package menu.** Edit package info and Duplicate as a new package, greyed on a read-only package, show the reason as a visible second line, the item's accessible description. The reason used to sit in a `title` the menu never shows: a disabled item takes no pointer and is skipped by the arrow keys.

---
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-view': patch
---

fix(ui): every panel that rises from the bottom of a phone takes the keyboard focus when it opens

Clause-②: yes (widening)
Metadata-protocol: none

On a phone or in a narrow window these panels opened with the focus still on the button behind them, so Tab walked the covered page and a screen reader stayed there: the lookup field's list, a list's sort, filter and view panels, the comment actions, the `filter-ui` drawer and the record form of an object view.

- **Opening:** the panel itself takes the focus. No field does, so no on-screen keyboard comes up by itself; Tab goes to the first control and stays inside.
- **Closing:** the focus goes back to the button that opened the panel, unless the chosen action opened something that takes it, as Edit on a comment does. This holds for a panel opened from an entry of a menu, and for one in which a field focused itself. A button that is gone is replaced by its nearest neighbour.

New export of `@object-ui/components`: `FocusedDrawerContent`, drawn in a `Drawer` in place of `DrawerContent`. It takes the same props but `onOpenAutoFocus` and `onCloseAutoFocus`, which it answers itself. `DrawerContent` is unchanged.

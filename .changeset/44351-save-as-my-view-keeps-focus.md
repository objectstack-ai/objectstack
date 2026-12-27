---
'@object-ui/app-shell': patch
---

fix(app-shell): saving a list as a view of your own keeps keyboard focus on the list

Clause-②: no
Metadata-protocol: none

- **"Save as my view"** opened the new view and left keyboard focus on the page, so the next Tab started at the top. Focus now goes to the Filter control of the new view's toolbar, on a desktop and on a phone. Creating a view from the view switcher, renaming one of your own views and deleting the one that is open do the same.
- **Reset on an object's data page**, on a list opened from a record, lost focus in the same way and now gives it to the Filter control.
- Focus that a person has put somewhere else in the meantime stays there, and a save that fails leaves focus on the name.

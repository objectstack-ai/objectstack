---
"@object-ui/app-shell": patch
"@object-ui/plugin-list": patch
---

"Add record" on a list page, and Edit in its record drawer, now work. On a page of type List whose settings switch "Add record" on, the button was drawn and a click did nothing; it now opens the create form of the page's object, the one the object's own list opens. Edit in the drawer a row opens did nothing either, on a list page and on an object's data page; it now opens the record's edit form over the drawer. An object whose `editMode` is `page` goes to its full-page form in both cases. After a save the list and the open record show the new values.

On a phone, where the list draws one row of chips in place of its toolbar, "Add record" (top position) was missing; it is now a "+" chip after Search. An object's own list draws no such chip: its page already has a round "+" button on a phone.

"Add record" is drawn only for a reader who may create a record of that object, and is withheld when the object's `userActions.create` hides or disables its New.

`ListView` (`@object-ui/plugin-list`) no longer draws an Add record button, in the toolbar, under the list or in the empty state, when its host passes no `onAddRecord`. A host that renders `ListView` itself with `addRecord: { enabled: true }` and no handler loses a button that did nothing: pass `onAddRecord` to keep it.

Clause-②: no
Metadata-protocol: none

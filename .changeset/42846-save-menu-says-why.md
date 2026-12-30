---
'@object-ui/app-shell': patch
---

fix(app-shell): in design mode, a list's save menu says why a shared view takes no change

Clause-②: no
Metadata-protocol: none

- In design mode, a change made on a list could not be saved into a shared view that has unpublished changes in App Studio: the menu left the entry out without a word. It now says why, with the sentence the view's settings already give: publish or discard those changes in App Studio, then change the view here. "Save as my view" is offered as before.
- A shared view refused for another reason (it comes from a read-only package the reader may not customize, or it could not be read) says that reason in the same place.

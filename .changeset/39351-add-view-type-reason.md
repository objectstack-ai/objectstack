---
'@object-ui/app-shell': patch
---

fix(console): the view switcher's add-view card says why a view type is greyed out

Clause-②: no
Metadata-protocol: none

Who sees it: anyone adding a view from a list's view switcher (添加视图 → 视图类型). Gallery, map and chart were disabled in the type list with no hint about what the object lacks. Each greyed type now carries the sentence the create-view dialog's type card already gives (the missing image field, latitude field, or dataset), and a blocked type the card opens on gives it under the select.

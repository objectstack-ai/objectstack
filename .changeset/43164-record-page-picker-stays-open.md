---
"@object-ui/app-shell": patch
---

fix(app-shell): the page editor's open "Add block" picker no longer closes by itself when the sample records arrive

Clause-②: no
Metadata-protocol: none

In Studio's page editor, a record page's canvas was drawn before its sample records answered and mounted again once they did. An "Add block" picker opened in between closed by itself, and what was typed in it was lost. The canvas now stays mounted, and only each block's own preview changes when a sample record is there to draw. A page whose object has no rows draws as before.

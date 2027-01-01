---
'@object-ui/app-shell': patch
---

fix(app-shell): Studio holds an unfinished field added to an installed app's object

Clause-②: no
Metadata-protocol: none

- A Lookup with no related object, or a Picklist with no options, added to an installed app's object now shows the line "Not ready to save" with the field's label, as it already does on an object of your own package. Save sends nothing until the field is filled in, and the edit stays on the page. Before, Save sent it and showed the server's message written for developers.
- Only the fields you add are judged. A formula with no formula yet, or a roll-up that is not set up, is still saved on an installed app's object as before.

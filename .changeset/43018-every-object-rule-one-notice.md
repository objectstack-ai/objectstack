---
'@objectstack/core': patch
'@object-ui/app-shell': patch
---

fix(setup): the access preview says a row-level rule for every object in one notice, and keeps the app's own objects named

Before saving a permission change, Setup shows who it really affects. A row-level rule written for every object also takes the place of the default row scope that platform objects declare, and the preview listed each of them with a warning of its own: about fifteen, with the app's own objects lost among them. The rule is now one notice. It counts the system objects whose own rules it replaces, and opens to name each one with how many people it reaches. Every object of an app whose own rule or scope is involved keeps its own notice, placed first, and the person's line reads the same way: "may see different records of Site visit, 15 system objects than today; may see fewer records of every other object". A long preview now scrolls inside the dialog, so Save and Cancel stay on the screen.

`POST /api/v1/security/access-impact` names more in one case. When a rule written for every object is taken off, or arrives beside others, an object with a rule or a default row scope of its own is now named in `recordRules` and in the `record_rules_changed` notice. Before, it was folded into `*`, so an object of the app where people may see fewer records went unnamed. `*` stands where only rules written for every object limit the person, before and after the change. How rules are enforced is unchanged.

Clause-②: no
Metadata-protocol: none
